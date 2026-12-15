// Idempotency key tests for POST /api/complaints.
//
// Contract:
//   • A request that carries x-idempotency-key (a UUID) and succeeds stores
//     the key on the complaint document.
//   • A second POST with the same key from the same student returns HTTP 200
//     and the original complaint — without creating a duplicate row.
//   • A second POST with a *different* key creates a second complaint (200 is
//     a legitimate status because a previous session may have succeeded).
//   • Requests without the header continue to work exactly as before.
//   • Notifications and audit logs produced by the original submission are not
//     duplicated on the idempotent replay.
//   • Invalid key values (empty string, too long) are rejected with 400 before
//     any database interaction.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "@jest/globals";

import { randomUUID } from "node:crypto";

import AuditLog from "../src/modules/audit/audit.model.js";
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

// ---- helpers ---------------------------------------------------------------

const submitWithKey = (agent, csrfToken, key, overrides = {}) =>
  createComplaint(agent, csrfToken, overrides, key);

const submitWithoutKey = (agent, csrfToken, overrides = {}) =>
  createComplaint(agent, csrfToken, overrides, null);

const seedWorld = async () => {
  const college = await createCollege({ name: "Idempotency College" });
  const department = await createDepartment({
    collegeId: college._id,
    code: "IP",
    name: "Idempotency Dept",
  });
  const hod = await createUser({
    role: "hod",
    collegeId: college._id,
    departmentId: department._id,
  });
  await Department.updateOne(
    { _id: department._id },
    { $set: { hodId: hod._id } }
  );
  const student = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: department._id,
    isEmailVerified: true,
  });
  const otherStudent = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: department._id,
    isEmailVerified: true,
  });
  return { college, department, hod, student, otherStudent };
};

// ---- lifecycle -------------------------------------------------------------

beforeAll(async () => {
  dbContext = await startTestDb();
  app = await bootApp();
  await Complaint.init();
  await ComplaintIdempotency.init(); // ensure unique index is built in the in-memory db
  await Notification.init();
});

beforeEach(async () => {
  await resetTestDb();
});

afterAll(async () => {
  await stopTestDb(dbContext);
});

// ---- tests -----------------------------------------------------------------

describe("idempotency key — same key submitted twice", () => {
  test("second POST returns 200 with the original complaint and creates no duplicate", async () => {
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    const first = await submitWithKey(agent, csrfToken, key);
    expect(first.status).toBe(201);
    const originalId = first.body.complaint._id;

    // Simulate a network-induced retry with the same key.
    const second = await submitWithKey(agent, csrfToken, key);
    expect(second.status).toBe(200);
    expect(second.body.success).toBe(true);
    expect(second.body.complaint._id).toBe(originalId);
    expect(second.body.message).toMatch(/idempotent/i);

    // Exactly one complaint document in the database.
    expect(await Complaint.countDocuments({})).toBe(1);
  });

  test("idempotent replay does not add duplicate notification or audit log", async () => {
    const { student, hod } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    const first = await submitWithKey(agent, csrfToken, key);
    expect(first.status).toBe(201);

    // Count side-effects from the first submission.
    const notificationsAfterFirst = await Notification.countDocuments({});
    const auditLogsAfterFirst = await AuditLog.countDocuments({});

    // Idempotent replay.
    const second = await submitWithKey(agent, csrfToken, key);
    expect(second.status).toBe(200);

    // Side-effect counts must not have changed.
    expect(await Notification.countDocuments({})).toBe(notificationsAfterFirst);
    expect(await AuditLog.countDocuments({})).toBe(auditLogsAfterFirst);
  });

  test("returned complaint on replay has correct fields (tenant isolation intact)", async () => {
    const { student, college } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    const first = await submitWithKey(agent, csrfToken, key, {
      title: "Idempotency test complaint",
      description: "Verifying fields are preserved on idempotent replay.",
      category: "library",
    });
    expect(first.status).toBe(201);

    const second = await submitWithKey(agent, csrfToken, key);
    expect(second.status).toBe(200);
    expect(second.body.complaint.title).toBe("Idempotency test complaint");
    expect(second.body.complaint.category).toBe("library");
    expect(second.body.complaint.studentId).toBe(String(student._id));
    expect(second.body.complaint.collegeId).toBe(String(college._id));
  });
});

describe("idempotency key — different keys allow separate complaints", () => {
  test("two POSTs with different keys create two distinct complaints", async () => {
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);

    const first = await submitWithKey(agent, csrfToken, randomUUID(), {
      title: "First complaint",
      description: "First distinct complaint from this student.",
      category: "water",
    });
    const second = await submitWithKey(agent, csrfToken, randomUUID(), {
      title: "Second complaint",
      description: "Second distinct complaint from this student.",
      category: "hostel",
    });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.complaint._id).not.toBe(second.body.complaint._id);
    expect(await Complaint.countDocuments({})).toBe(2);
  });

  test("same key used by two different students creates two complaints (no cross-student conflict)", async () => {
    const { student, otherStudent } = await seedWorld();
    const sharedKey = randomUUID(); // intentionally the same value

    const session1 = await loginWithCsrf(app, student.email);
    const session2 = await loginWithCsrf(app, otherStudent.email);

    const first = await submitWithKey(session1.agent, session1.csrfToken, sharedKey, {
      title: "Student A complaint",
      description: "Complaint from the first student.",
      category: "electricity",
    });
    const second = await submitWithKey(session2.agent, session2.csrfToken, sharedKey, {
      title: "Student B complaint",
      description: "Complaint from the second student, same key value.",
      category: "washroom",
    });

    // Both must succeed because the unique index is scoped to (studentId, key).
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(await Complaint.countDocuments({})).toBe(2);
  });
});

describe("requests without the idempotency key (backwards-compatibility)", () => {
  test("complaint is created normally without the header", async () => {
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);

    const response = await submitWithoutKey(agent, csrfToken);
    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(await Complaint.countDocuments({})).toBe(1);
  });

  test("two POSTs without keys from the same student create two rows", async () => {
    // Without a key there is no server-side deduplication — this is the
    // documented behaviour that the idempotency feature is designed to
    // prevent when the client opts in.
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);

    const first = await submitWithoutKey(agent, csrfToken);
    const second = await submitWithoutKey(agent, csrfToken);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.complaint._id).not.toBe(second.body.complaint._id);
    expect(await Complaint.countDocuments({})).toBe(2);
  });

  test("notifications are still produced for keyless submissions", async () => {
    const { hod } = await seedWorld();
    const { student } = await seedWorld();
    const freshStudent = await createUser({
      role: "student",
      collegeId: hod.collegeId,
      isEmailVerified: true,
    });
    // Use a college that has an HOD so a notification is produced.
    const college = await createCollege({ name: "Notif College" });
    const dept = await createDepartment({ collegeId: college._id, code: "NC" });
    const hodUser = await createUser({ role: "hod", collegeId: college._id, departmentId: dept._id });
    await Department.updateOne({ _id: dept._id }, { $set: { hodId: hodUser._id } });
    const stu = await createUser({
      role: "student",
      collegeId: college._id,
      departmentId: dept._id,
      isEmailVerified: true,
    });

    const { agent, csrfToken } = await loginWithCsrf(app, stu.email);
    const response = await submitWithoutKey(agent, csrfToken);
    expect(response.status).toBe(201);

    const notifications = await Notification.find({ recipientId: hodUser._id });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].type).toBe("complaint");
  });
});

describe("invalid idempotency key values", () => {
  test("empty string is rejected with 400 before any DB interaction", async () => {
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);

    const response = await submitWithKey(agent, csrfToken, "");
    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toMatch(/invalid idempotency key/i);
    expect(await Complaint.countDocuments({})).toBe(0);
  });

  test("key longer than 128 characters is rejected with 400", async () => {
    const { student } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);

    const longKey = "a".repeat(129);
    const response = await submitWithKey(agent, csrfToken, longKey);
    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toMatch(/invalid idempotency key/i);
    expect(await Complaint.countDocuments({})).toBe(0);
  });
});

describe("existing complaint workflow with idempotency key (regression)", () => {
  test("complaint fields are correct on a keyed submission", async () => {
    const { student, college, department } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    const response = await submitWithKey(agent, csrfToken, key, {
      title: "Lab lights flickering",
      description: "Tube lights in the main lab have been flickering since morning.",
      category: "electricity",
    });

    expect(response.status).toBe(201);
    const { complaint } = response.body;
    expect(complaint.title).toBe("Lab lights flickering");
    expect(complaint.category).toBe("electricity");
    expect(complaint.status).toBe("pending");
    expect(complaint.priority).toBe("medium");
    expect(complaint.studentId).toBe(String(student._id));
    expect(complaint.collegeId).toBe(String(college._id));
    expect(complaint.departmentId).toBe(String(department._id));
  });

  test("notification to department HOD is created on a keyed submission", async () => {
    const { student, hod } = await seedWorld();
    const { agent, csrfToken } = await loginWithCsrf(app, student.email);
    const key = randomUUID();

    const response = await submitWithKey(agent, csrfToken, key);
    expect(response.status).toBe(201);

    const notifications = await Notification.find({ recipientId: hod._id });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].type).toBe("complaint");
    expect(notifications[0].title).toBe("New complaint in your department");
  });
});
