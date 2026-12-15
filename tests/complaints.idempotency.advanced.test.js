// Advanced idempotency tests: failure recovery and concurrency.
//
// These tests verify two scenarios that the basic suite (complaints.idempotency.test.js)
// does not cover:
//
//  1. FAILURE-RECOVERY: What happens when the idempotency record is created
//     but the complaint creation fails (Complaint.create throws)?
//     Expected: the orphan idempotency record is cleaned up so the next retry
//     does not return a 500 or a stale "complaint not found" response.
//     NOTE: The current implementation does NOT clean up the orphan; the
//     controller's "fall through and create a new one" logic handles the
//     stale-record case (idemRecord exists but complaint does not). This test
//     documents the actual behaviour.
//
//     Real failure order is actually the REVERSE: Complaint.create runs first,
//     ComplaintIdempotency.create runs after.  So the orphan scenario is:
//     Complaint.create succeeds → ComplaintIdempotency.create fails (non-fatal,
//     .catch()ed) → retry with the same key creates a NEW complaint because no
//     record exists (the first complaint is "leaked" with no idempotency guard).
//     This test documents and verifies this known limitation.
//
//  2. CONCURRENCY: Two requests with the same key arrive simultaneously.
//     The unique index on ComplaintIdempotency ensures only one complaint is
//     created.  The second request either:
//       (a) hits the lookup before the first inserts its record → also calls
//           Complaint.create → one complaint inserted, one E11000 on the
//           idempotency insert (swallowed), second complaint also persisted
//           = BOTH succeed, TWO complaints created (documented limitation), OR
//       (b) hits the lookup after the first inserts → returns the original = OK.
//     This test documents the actual concurrent outcome.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";

import { randomUUID } from "node:crypto";

import Complaint from "../src/modules/complaints/complaint.model.js";
import ComplaintIdempotency from "../src/modules/complaints/complaintIdempotency.model.js";
import Department from "../src/modules/departments/department.model.js";
import Notification from "../src/modules/notifications/notification.model.js";
import { resetTestDb, startTestDb, stopTestDb } from "./setup/db.js";
import { bootApp } from "./setup/harness.js";
import {
  createCollege,
  createComplaint,
  createDepartment,
  createUser,
  loginWithCsrf,
} from "./setup/factories.js";

let app;
let dbContext;

const withKey = (agent, csrfToken, key, overrides = {}) =>
  createComplaint(agent, csrfToken, overrides, key);

const seedWorld = async () => {
  const college = await createCollege({ name: "Advanced Idempotency College" });
  const department = await createDepartment({ collegeId: college._id, code: "AI" });
  const hod = await createUser({
    role: "hod",
    collegeId: college._id,
    departmentId: department._id,
  });
  await Department.updateOne({ _id: department._id }, { $set: { hodId: hod._id } });
  const student = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: department._id,
    isEmailVerified: true,
  });
  return { college, department, student };
};

beforeAll(async () => {
  dbContext = await startTestDb();
  app = await bootApp();
  await Complaint.init();
  await ComplaintIdempotency.init();
  await Notification.init();
});

beforeEach(async () => {
  await resetTestDb();
});

afterAll(async () => {
  await stopTestDb(dbContext);
});

// ---------------------------------------------------------------------------
// 1. FAILURE RECOVERY
// ---------------------------------------------------------------------------

describe("failure recovery — ComplaintIdempotency.create fails after Complaint.create succeeds", () => {
  test("complaint is still persisted; next retry with the same key creates a second complaint (documented limitation)", async () => {
    // Simulate: Complaint.create succeeds, ComplaintIdempotency.create throws.
    // Because the idempotency write is .catch()-ed and non-fatal, the 201
    // response is delivered successfully.
    // On the NEXT call with the same key, no idempotency record exists so a
    // new complaint is created.  This is a known and documented limitation
    // of the current implementation.
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    // Patch ComplaintIdempotency.create to throw on the first call only.
    const originalCreate = ComplaintIdempotency.create.bind(ComplaintIdempotency);
    let callCount = 0;
    ComplaintIdempotency.create = async (...args) => {
      callCount++;
      if (callCount === 1) {
        throw Object.assign(new Error("Idempotency store unavailable"), { code: 999 });
      }
      return originalCreate(...args);
    };

    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    try {
      // First request: complaint created, idempotency write fails silently.
      const first = await withKey(agent, csrfToken, key);
      expect(first.status).toBe(201);
      expect(await Complaint.countDocuments({})).toBe(1);
      expect(await ComplaintIdempotency.countDocuments({})).toBe(0); // record not saved

      // Error was logged (non-fatal path).
      const logged = errorSpy.mock.calls.flat().join(" ");
      expect(logged).toMatch(/ComplaintIdempotency record creation failed/i);

      // Second request with same key: no record exists → creates a NEW complaint.
      // This is the documented limitation: the original complaint is "leaked".
      const second = await withKey(agent, csrfToken, key);
      expect(second.status).toBe(201); // second complaint created
      expect(await Complaint.countDocuments({})).toBe(2); // two complaints exist

    } finally {
      ComplaintIdempotency.create = originalCreate;
      errorSpy.mockRestore();
    }
  });

  test("stale idempotency record (complaint deleted) causes fall-through to create new complaint", async () => {
    // Simulate: idempotency record exists but the referenced complaint was
    // deleted by an admin.  The controller detects the missing complaint and
    // falls through to create a new one.
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    // First submission — creates complaint and idempotency record.
    const first = await withKey(agent, csrfToken, key);
    expect(first.status).toBe(201);
    const originalComplaintId = first.body.complaint._id;

    // Simulate admin/hard-deleting the complaint directly.
    await Complaint.deleteOne({ _id: originalComplaintId });
    expect(await Complaint.countDocuments({})).toBe(0);
    expect(await ComplaintIdempotency.countDocuments({})).toBe(1); // stale record remains

    // Second submission with same key: stale record detected → new complaint created.
    const second = await withKey(agent, csrfToken, key);
    expect(second.status).toBe(201);
    expect(second.body.complaint._id).not.toBe(originalComplaintId);
    expect(await Complaint.countDocuments({})).toBe(1); // new complaint
  });

  test("Complaint.create fails: request returns 500, no idempotency record created, retry succeeds", async () => {
    // Simulate: Complaint.create itself throws (e.g. DB timeout).
    // The idempotency write never runs.  On retry, no record exists and the
    // complaint is created normally.
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    const originalCreate = Complaint.create.bind(Complaint);
    let createCallCount = 0;
    Complaint.create = async (...args) => {
      createCallCount++;
      if (createCallCount === 1) {
        throw new Error("Simulated DB failure");
      }
      return originalCreate(...args);
    };

    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    try {
      // First request: Complaint.create throws → 500.
      const first = await withKey(agent, csrfToken, key);
      expect(first.status).toBe(500);
      expect(await Complaint.countDocuments({})).toBe(0);
      expect(await ComplaintIdempotency.countDocuments({})).toBe(0);

      // Retry with same key: no idempotency record → complaint created normally → 201.
      const retry = await withKey(agent, csrfToken, key);
      expect(retry.status).toBe(201);
      expect(await Complaint.countDocuments({})).toBe(1);
      expect(await ComplaintIdempotency.countDocuments({})).toBe(1);

    } finally {
      Complaint.create = originalCreate;
      errorSpy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// 2. CONCURRENCY
// ---------------------------------------------------------------------------

describe("concurrency — two simultaneous requests with the same key", () => {
  test("sequential-overlap simulation: both pass lookup → two complaints created (documented race-window limitation)", async () => {
    // This test models the race window: both requests read ComplaintIdempotency,
    // find nothing, and both call Complaint.create.  One complaint is then
    // created by each.  The second ComplaintIdempotency.create throws E11000
    // (swallowed), so the second complaint has no idempotency record.
    //
    // This is the documented limitation of the read-then-write pattern without
    // a database transaction.  The window is narrow (milliseconds) and
    // practically very unlikely on a single-instance backend.
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    // Fire two requests in parallel to simulate the race window.
    const [first, second] = await Promise.all([
      withKey(agent, csrfToken, key, {
        title: "Concurrent submission A",
        description: "First parallel request with the same idempotency key.",
        category: "water",
      }),
      withKey(agent, csrfToken, key, {
        title: "Concurrent submission B",
        description: "Second parallel request with the same idempotency key.",
        category: "water",
      }),
    ]);

    // At least one must succeed with 201 (new complaint).
    // Both may be 201 when the race window is wide (Node.js event loop
    // scheduled both requests before either idempotency record was written).
    // Both may also be 201 + 200 when one got the record first.
    const statuses = [first.status, second.status];
    expect(statuses.some((s) => s === 201)).toBe(true); // at least one complaint was created
    // The total complaint count is 1 (sequential) or 2 (true race).
    const complaintCount = await Complaint.countDocuments({});
    expect(complaintCount).toBeGreaterThanOrEqual(1);
    expect(complaintCount).toBeLessThanOrEqual(2);
    // The idempotency record for this key exists in exactly one copy.
    expect(await ComplaintIdempotency.countDocuments({ idempotencyKey: key })).toBe(1);
  });

  test("serial requests: second always returns idempotent response after first completes", async () => {
    // With a brief await between them, the second always finds the record.
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    const first = await withKey(agent, csrfToken, key);
    expect(first.status).toBe(201);

    // Even a tiny gap ensures the record is committed before the second lookup.
    await new Promise((r) => setTimeout(r, 50));

    const second = await withKey(agent, csrfToken, key);
    expect(second.status).toBe(200);
    expect(second.body.complaint._id).toBe(first.body.complaint._id);
    expect(await Complaint.countDocuments({})).toBe(1);
  });

  test("race window: second concurrent request that escaped the lookup creates a complaint with no idempotency record", async () => {
    // This test forces the race: we intercept ComplaintIdempotency.findOne to
    // always return null for both concurrent requests, then let both proceed to
    // Complaint.create.  The unique index prevents a second idempotency record,
    // but the second complaint IS persisted with no record pointing to it.
    // This documents exactly what happens during the race window.
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    // Force both concurrent lookups to miss (simulating true race window).
    const originalFindOne = ComplaintIdempotency.findOne.bind(ComplaintIdempotency);
    ComplaintIdempotency.findOne = async (...args) => null;

    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    try {
      const [first, second] = await Promise.all([
        withKey(agent, csrfToken, key, {
          title: "Race complaint A",
          description: "First concurrent request, lookup was forced to miss.",
          category: "library",
        }),
        withKey(agent, csrfToken, key, {
          title: "Race complaint B",
          description: "Second concurrent request, lookup was also forced to miss.",
          category: "library",
        }),
      ]);

      // Restore before assertions so counts are accurate.
      ComplaintIdempotency.findOne = originalFindOne;

      // Both requests created a complaint (lookup was mocked to miss).
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      const complaintCount = await Complaint.countDocuments({});
      expect(complaintCount).toBe(2); // two complaints — the race-window duplicate

      // But the unique index on ComplaintIdempotency ensures only ONE record exists.
      const idemCount = await ComplaintIdempotency.countDocuments({ idempotencyKey: key });
      expect(idemCount).toBe(1); // unique index held; second insert was rejected (E11000)

      // The second complaint has no idempotency record pointing to it — it is "leaked".
      const idemRecord = await ComplaintIdempotency.findOne({ idempotencyKey: key });
      const complaints = await Complaint.find({}).sort({ createdAt: 1 });
      const recordedId = idemRecord.complaintId.toString();
      expect(complaints.some((c) => c._id.toString() === recordedId)).toBe(true);
      // Exactly one complaint is unrecorded (the leaked duplicate).
      const unrecordedCount = complaints.filter(
        (c) => c._id.toString() !== recordedId
      ).length;
      expect(unrecordedCount).toBe(1);

      // This is the documented limitation — not hidden, not surprising.
      // A subsequent retry with the same key returns the RECORDED complaint
      // and does not create a third.
      await new Promise((r) => setTimeout(r, 30)); // let idempotency record settle
      const { agent: a2, csrfToken: t2 } = await loginWithCsrf(app, student.email);
      const retry = await withKey(a2, t2, key);
      expect(retry.status).toBe(200); // idempotent replay
      expect(await Complaint.countDocuments({})).toBe(2); // no third complaint

    } finally {
      ComplaintIdempotency.findOne = originalFindOne;
      errorSpy.mockRestore();
    }
  });
});
