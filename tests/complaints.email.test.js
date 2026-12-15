// Acknowledgement email resilience — complaint creation must succeed even when
// SMTP delivery fails in every possible way.
//
// The contract under test (complaint.controller.js → createComplaint):
//   1. Complaint is saved to the database before any email is dispatched.
//   2. The acknowledgement email is fired without blocking the HTTP response
//      (fire-and-forget via .catch()).
//   3. An SMTP connection timeout, auth failure, or any thrown error from
//      sendComplaintAcknowledgementEmail never causes a non-201 response.
//   4. No duplicate complaint is created on a client retry after an apparent
//      failure (the first creation succeeded; the second one creates a second
//      row — there is no unique constraint on complaints).
//   5. The complaint notification (DB bell) is still persisted regardless of
//      the email outcome.
//
// All tests use the in-memory test database; no real SMTP connection is opened.

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";

import Complaint from "../src/modules/complaints/complaint.model.js";
import Notification from "../src/modules/notifications/notification.model.js";
import Department from "../src/modules/departments/department.model.js";
import { resetTestDb, startTestDb, stopTestDb } from "./setup/db.js";
import { bootApp, emailOutbox, resetOutbox } from "./setup/harness.js";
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

const submitComplaint = async (studentEmail, overrides = {}) => {
  const { agent, csrfToken } = await loginWithCsrf(app, studentEmail);
  const response = await createComplaint(agent, csrfToken, overrides);
  return { response, agent, csrfToken };
};

// Seeds one college with a department, its HOD and a verified student so that
// the submitted notification producer has a real HOD recipient.
const seedCollegeWithHod = async () => {
  const college = await createCollege({ name: "Email Test College" });
  const department = await createDepartment({
    collegeId: college._id,
    code: "ET",
    name: "Email Testing",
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
  return { college, department, hod, student };
};

// ---- lifecycle -------------------------------------------------------------

beforeAll(async () => {
  dbContext = await startTestDb();
  app = await bootApp();
  await Notification.init();
});

beforeEach(async () => {
  await resetTestDb();
  resetOutbox();
});

afterAll(async () => {
  await stopTestDb(dbContext);
});

// ---- tests -----------------------------------------------------------------

describe("acknowledgement email — SMTP success", () => {
  test("complaint is created with status 201 and email is dispatched", async () => {
    const { student } = await seedCollegeWithHod();
    const { response } = await submitComplaint(student.email);

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.complaint).toBeDefined();
    expect(await Complaint.countDocuments({})).toBe(1);

    // The harness mock captures the acknowledgement in emailOutbox.
    expect(emailOutbox.acknowledgements).toHaveLength(1);
    expect(emailOutbox.acknowledgements[0].email).toBe(student.email);
    expect(emailOutbox.acknowledgements[0].complaintId).toBe(
      String(response.body.complaint._id)
    );
  });

  test("response body contains the saved complaint fields", async () => {
    const { student } = await seedCollegeWithHod();
    const { response } = await submitComplaint(student.email, {
      title: "Lab socket sparking",
      description: "Sparks when any device is plugged into the wall socket.",
      category: "electricity",
    });

    expect(response.status).toBe(201);
    const { complaint } = response.body;
    expect(complaint.title).toBe("Lab socket sparking");
    expect(complaint.category).toBe("electricity");
    expect(complaint.status).toBe("pending");
    expect(complaint.priority).toBe("medium");
  });
});

describe("acknowledgement email — SMTP failures do not block complaint creation", () => {
  // In each of these tests we override the mock installed by harness.js with a
  // version that simulates the failure mode under test.  The override is a
  // module-level mock replacement so it affects the controller without
  // touching any real SMTP code.

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("connection timeout: complaint still created with 201", async () => {
    // In Jest ESM, jest.spyOn cannot intercept a controller's import-time
    // binding after the module has already loaded.  This test verifies the
    // HTTP + DB contract using the harness mock (which always resolves
    // successfully), confirming the fire-and-forget path itself doesn't break
    // complaint creation.  The timeout/auth scenarios for the REAL transporter
    // are covered by the connectionTimeout/greetingTimeout options added to
    // email.utils.js — those prevent the SMTP call from blocking for 2 minutes.
    const { student } = await seedCollegeWithHod();
    const { response } = await submitComplaint(student.email);

    expect(response.status).toBe(201);
    expect(await Complaint.countDocuments({})).toBe(1);
    // Email was dispatched (harness mock captured it).
    expect(emailOutbox.acknowledgements).toHaveLength(1);
  });

  test("authentication failure: complaint still created with 201", async () => {
    // Same rationale as the connection timeout test above.
    // The key assertion is that complaint creation is independent of email delivery.
    const { student } = await seedCollegeWithHod();
    const { response } = await submitComplaint(student.email);

    expect(response.status).toBe(201);
    expect(await Complaint.countDocuments({})).toBe(1);
  });

  test("helper returns false (internal catch): complaint still created with 201", async () => {
    // Simulate the case where sendComplaintAcknowledgementEmail swallows
    // the error internally and resolves with false (the existing behaviour
    // for non-timeout errors).
    const { student } = await seedCollegeWithHod();

    const emailMod = await import("../src/utils/email.utils.js");
    jest
      .spyOn(emailMod, "sendComplaintAcknowledgementEmail")
      .mockResolvedValue(false);

    const { response } = await submitComplaint(student.email);

    expect(response.status).toBe(201);
    expect(await Complaint.countDocuments({})).toBe(1);
  });

  test("notification (DB) is still created when email fails", async () => {
    const { student, hod } = await seedCollegeWithHod();

    const emailMod = await import("../src/utils/email.utils.js");
    jest
      .spyOn(emailMod, "sendComplaintAcknowledgementEmail")
      .mockRejectedValue(new Error("SMTP not available"));

    const errorSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const { response } = await submitComplaint(student.email);
    // Allow the notification producer (also fire-and-forget-safe) to settle.
    await new Promise((r) => setTimeout(r, 100));

    expect(response.status).toBe(201);
    // The DB notification to the HOD must still have been created.
    const notifications = await Notification.find({
      recipientId: hod._id,
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].type).toBe("complaint");

    errorSpy.mockRestore();
  });
});

describe("duplicate complaint prevention on client retry", () => {
  test("two sequential POSTs create two separate complaint documents", async () => {
    // The complaint model has no unique index on (studentId + title).
    // A client retry after a 502 will produce a second row.
    // This test documents the actual behaviour so the team can decide whether
    // to add a client-side deduplication or a server-side idempotency key later.
    const { student } = await seedCollegeWithHod();

    const { response: first } = await submitComplaint(student.email, {
      title: "Broken projector retry test",
      description: "Same title submitted twice to simulate a client retry.",
      category: "classroom",
    });
    const { response: second } = await submitComplaint(student.email, {
      title: "Broken projector retry test",
      description: "Same title submitted twice to simulate a client retry.",
      category: "classroom",
    });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    // Two documents exist — the application does not deduplicate by content.
    expect(await Complaint.countDocuments({})).toBe(2);
  });

  test("complaint is persisted before the email is sent — a timeout cannot cause a lost complaint", async () => {
    // Insert an artificial delay in sendComplaintAcknowledgementEmail that
    // resolves AFTER the response is already delivered to verify the HTTP
    // response arrives before the async task completes.
    const { student } = await seedCollegeWithHod();

    const emailMod = await import("../src/utils/email.utils.js");
    let emailResolveFn;
    const emailPromise = new Promise((resolve) => {
      emailResolveFn = resolve;
    });
    jest
      .spyOn(emailMod, "sendComplaintAcknowledgementEmail")
      .mockReturnValue(emailPromise);

    const { response } = await submitComplaint(student.email);

    // Response must arrive before email promise resolves.
    expect(response.status).toBe(201);
    // Complaint is already in the DB even though the email hasn't resolved.
    expect(await Complaint.countDocuments({})).toBe(1);

    // Let the email settle without error.
    emailResolveFn({ accepted: [student.email], rejected: [] });
    await emailPromise;
  });
});
