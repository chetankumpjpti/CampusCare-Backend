// Faculty resolution remarks validation - regression suite.
//
// Contract derived from src/modules/complaints/complaint.controller.js
// (updateFacultyComplaintStatus):
//   - only "in_progress" and "resolved" are accepted from the faculty route
//   - "resolved" requires a non-empty string that survives trim()
//   - the trimmed value must be 1000 characters or fewer
// Every rejected request must leave the complaint and the notification store
// exactly as they were.
//
// The suite drives the real HTTP surface against the in-memory database; no
// SMTP, AI or external call is involved.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "@jest/globals";

import Complaint from "../src/modules/complaints/complaint.model.js";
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

// The maximum remark length enforced by the controller
// (resolutionRemarks.trim().length > 1000).
const MAX_REMARKS_LENGTH = 1000;

const REQUIRED_MESSAGE = "Resolution remarks are required to resolve a complaint.";
const TOO_LONG_MESSAGE = "Resolution remarks cannot exceed 1000 characters.";

const seedWorld = async () => {
  const college = await createCollege({ name: "Resolution College" });
  const department = await createDepartment({
    collegeId: college._id,
    name: "Computer Science",
    code: "CS",
  });

  const hod = await createUser({
    role: "hod",
    collegeId: college._id,
    departmentId: department._id,
    name: "CS HOD",
  });
  await Department.updateOne(
    { _id: department._id },
    { $set: { hodId: hod._id } }
  );

  const faculty = await createUser({
    role: "faculty",
    collegeId: college._id,
    departmentId: department._id,
    name: "CS Faculty",
  });
  const admin = await createUser({
    role: "college_admin",
    collegeId: college._id,
    name: "College Admin",
  });
  const student = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: department._id,
    name: "Reporting Student",
    isEmailVerified: true,
  });

  return { college, department, hod, faculty, admin, student };
};

// Submits a complaint as the student and assigns it to the faculty member, so
// the faculty status route has a complaint it is allowed to act on.
const submitAndAssign = async (world) => {
  const studentSession = await loginWithCsrf(app, world.student.email);
  const submitted = await createComplaint(
    studentSession.agent,
    studentSession.csrfToken
  );
  expect(submitted.status).toBe(201);
  const complaintId = submitted.body.complaint._id;

  const adminSession = await loginWithCsrf(app, world.admin.email);
  const assigned = await adminSession.agent
    .post(`/api/complaints/admin/${complaintId}/assign`)
    .set("x-csrf-token", adminSession.csrfToken)
    .send({ facultyId: String(world.faculty._id) });
  expect(assigned.status).toBe(200);

  const facultySession = await loginWithCsrf(app, world.faculty.email);

  // Submission notifies the HOD, assignment notifies the faculty member.
  expect(await Notification.countDocuments({})).toBe(2);

  return { complaintId, facultySession };
};

const resolveAs = (session, complaintId, payload) =>
  session.agent
    .patch(`/api/complaints/faculty/${complaintId}/status`)
    .set("x-csrf-token", session.csrfToken)
    .send(payload);

beforeAll(async () => {
  dbContext = await startTestDb();
  app = await bootApp();
  await Notification.init();
});

beforeEach(async () => {
  await resetTestDb();
});

afterAll(async () => {
  await stopTestDb(dbContext);
});

describe("faculty resolution remarks validation", () => {
  test("rejects a resolution with empty remarks and changes nothing", async () => {
    const world = await seedWorld();
    const { complaintId, facultySession } = await submitAndAssign(world);
    const rowsBefore = await Notification.countDocuments({});

    const response = await resolveAs(facultySession, complaintId, {
      status: "resolved",
      resolutionRemarks: "",
    });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe(REQUIRED_MESSAGE);

    const stored = await Complaint.findById(complaintId);
    expect(stored.status).toBe("pending");
    expect(stored.resolutionRemarks).toBe("");

    expect(await Notification.countDocuments({})).toBe(rowsBefore);
  });

  test("rejects a resolution that omits the remarks field entirely", async () => {
    const world = await seedWorld();
    const { complaintId, facultySession } = await submitAndAssign(world);
    const rowsBefore = await Notification.countDocuments({});

    const response = await resolveAs(facultySession, complaintId, {
      status: "resolved",
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(REQUIRED_MESSAGE);

    const stored = await Complaint.findById(complaintId);
    expect(stored.status).toBe("pending");
    expect(stored.resolutionRemarks).toBe("");

    expect(await Notification.countDocuments({})).toBe(rowsBefore);
  });

  test("rejects whitespace-only remarks", async () => {
    const world = await seedWorld();
    const { complaintId, facultySession } = await submitAndAssign(world);
    const rowsBefore = await Notification.countDocuments({});

    const response = await resolveAs(facultySession, complaintId, {
      status: "resolved",
      resolutionRemarks: "   \n\t   ",
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(REQUIRED_MESSAGE);

    const stored = await Complaint.findById(complaintId);
    expect(stored.status).toBe("pending");
    expect(stored.resolutionRemarks).toBe("");

    expect(await Notification.countDocuments({})).toBe(rowsBefore);
  });

  test("rejects remarks that are not a string", async () => {
    const world = await seedWorld();
    const { complaintId, facultySession } = await submitAndAssign(world);
    const rowsBefore = await Notification.countDocuments({});

    for (const resolutionRemarks of [null, 12345, { text: "done" }]) {
      const response = await resolveAs(facultySession, complaintId, {
        status: "resolved",
        resolutionRemarks,
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe(REQUIRED_MESSAGE);
    }

    const stored = await Complaint.findById(complaintId);
    expect(stored.status).toBe("pending");
    expect(stored.resolutionRemarks).toBe("");

    expect(await Notification.countDocuments({})).toBe(rowsBefore);
  });

  test("rejects remarks longer than the configured maximum of 1000 characters", async () => {
    const world = await seedWorld();
    const { complaintId, facultySession } = await submitAndAssign(world);
    const rowsBefore = await Notification.countDocuments({});

    const response = await resolveAs(facultySession, complaintId, {
      status: "resolved",
      resolutionRemarks: "a".repeat(MAX_REMARKS_LENGTH + 1),
    });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe(TOO_LONG_MESSAGE);

    const stored = await Complaint.findById(complaintId);
    expect(stored.status).toBe("pending");
    expect(stored.resolutionRemarks).toBe("");

    expect(await Notification.countDocuments({})).toBe(rowsBefore);
  });

  test("accepts remarks of exactly the configured maximum length", async () => {
    const world = await seedWorld();
    const { complaintId, facultySession } = await submitAndAssign(world);

    const remarks = "a".repeat(MAX_REMARKS_LENGTH);
    const response = await resolveAs(facultySession, complaintId, {
      status: "resolved",
      resolutionRemarks: remarks,
    });

    expect(response.status).toBe(200);
    expect(response.body.complaint.status).toBe("resolved");

    const stored = await Complaint.findById(complaintId);
    expect(stored.status).toBe("resolved");
    expect(stored.resolutionRemarks).toHaveLength(MAX_REMARKS_LENGTH);
  });

  test("a valid resolution still succeeds, stores trimmed remarks and notifies the student once", async () => {
    const world = await seedWorld();
    const { complaintId, facultySession } = await submitAndAssign(world);

    const response = await resolveAs(facultySession, complaintId, {
      status: "resolved",
      resolutionRemarks: "   Replaced the faulty projector bulb.   ",
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe(
      "Complaint resolved successfully with remarks."
    );
    expect(response.body.complaint.resolutionRemarks).toBe(
      "Replaced the faulty projector bulb."
    );

    const stored = await Complaint.findById(complaintId);
    expect(stored.status).toBe("resolved");
    expect(stored.resolutionRemarks).toBe("Replaced the faulty projector bulb.");

    const studentRows = await Notification.find({
      recipientId: world.student._id,
    });
    expect(studentRows).toHaveLength(1);
    expect(studentRows[0].title).toBe("Complaint resolved");
    expect(studentRows[0].scope).toBe("college");
    expect(studentRows[0].collegeId.toString()).toBe(
      String(world.college._id)
    );
  });
});
