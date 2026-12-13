// Student complaint detail ownership - regression suite.
//
// Contract derived from src/modules/complaints/complaint.controller.js
// (getComplaintById) and complaint.routes.js:
//   GET /api/complaints/:id  (student only, tenant guard)
// The query is filtered by both the caller's college and the caller's own
// studentId, so a complaint belonging to another student is indistinguishable
// from a missing one: the controller answers 404 "Complaint not found".
//
// The suite also proves that a rejected read leaves the document untouched and
// that the tenant boundary still applies on top of the ownership check.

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

const seedWorld = async () => {
  const college = await createCollege({ name: "Ownership College" });
  const foreignCollege = await createCollege({ name: "Foreign College" });

  const department = await createDepartment({
    collegeId: college._id,
    name: "Computer Science",
    code: "CS",
  });
  const foreignDepartment = await createDepartment({
    collegeId: foreignCollege._id,
    name: "Civil",
    code: "CV",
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

  const studentA = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: department._id,
    name: "Student A",
    isEmailVerified: true,
  });
  const studentB = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: department._id,
    name: "Student B",
    isEmailVerified: true,
  });
  const foreignStudent = await createUser({
    role: "student",
    collegeId: foreignCollege._id,
    departmentId: foreignDepartment._id,
    name: "Foreign Student",
    isEmailVerified: true,
  });

  return { college, foreignCollege, department, hod, studentA, studentB, foreignStudent };
};

// Submits a complaint as the given student and returns its id plus the session.
const submitAs = async (email, overrides = {}) => {
  const session = await loginWithCsrf(app, email);
  const response = await createComplaint(
    session.agent,
    session.csrfToken,
    overrides
  );
  expect(response.status).toBe(201);

  return { complaint: response.body.complaint, session };
};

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

describe("GET /api/complaints/:id ownership", () => {
  test("a student can read their own complaint", async () => {
    const world = await seedWorld();
    const { complaint, session } = await submitAs(world.studentA.email);

    const response = await session.agent.get(`/api/complaints/${complaint._id}`);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.complaint._id).toBe(String(complaint._id));
    expect(response.body.complaint.title).toBe("Broken projector");
    expect(response.body.complaint.studentId).toBe(String(world.studentA._id));
    expect(response.body.complaint.collegeId).toBe(String(world.college._id));
  });

  test("another student of the same college gets 404 and no complaint content", async () => {
    const world = await seedWorld();
    const { complaint } = await submitAs(world.studentA.email);

    const studentBSession = await loginWithCsrf(app, world.studentB.email);
    const response = await studentBSession.agent.get(
      `/api/complaints/${complaint._id}`
    );

    // The controller filters on studentId as well as the tenant, so a foreign
    // complaint is reported exactly like a missing one.
    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe("Complaint not found");
    expect(response.body).not.toHaveProperty("complaint");

    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain("Broken projector");
    expect(serialized).not.toContain(
      "The projector in room 4 stopped working this morning."
    );
    expect(serialized).not.toContain(String(world.studentA._id));
  });

  test("the complaint is unchanged after a rejected cross-student read", async () => {
    const world = await seedWorld();
    const { complaint } = await submitAs(world.studentA.email);

    const before = await Complaint.findById(complaint._id).lean();

    const studentBSession = await loginWithCsrf(app, world.studentB.email);
    const response = await studentBSession.agent.get(
      `/api/complaints/${complaint._id}`
    );
    expect(response.status).toBe(404);

    const after = await Complaint.findById(complaint._id).lean();
    expect(after).toEqual(before);
    expect(after.status).toBe("pending");
    expect(after.resolutionRemarks).toBe("");
  });

  test("a student of another college cannot read the complaint either", async () => {
    const world = await seedWorld();
    const { complaint } = await submitAs(world.studentA.email);

    const foreignSession = await loginWithCsrf(app, world.foreignStudent.email);
    const response = await foreignSession.agent.get(
      `/api/complaints/${complaint._id}`
    );

    expect(response.status).toBe(404);
    expect(response.body.message).toBe("Complaint not found");
    expect(response.body).not.toHaveProperty("complaint");
  });

  test("each student keeps access to their own complaint only", async () => {
    const world = await seedWorld();

    const { complaint: complaintA } = await submitAs(world.studentA.email);
    const { complaint: complaintB, session: studentBSession } = await submitAs(
      world.studentB.email,
      {
        title: "Broken window",
        description: "The window in the corridor is cracked.",
        category: "other",
      }
    );

    expect(complaintA._id).not.toBe(complaintB._id);

    const ownB = await studentBSession.agent.get(
      `/api/complaints/${complaintB._id}`
    );
    expect(ownB.status).toBe(200);
    expect(ownB.body.complaint.title).toBe("Broken window");

    const foreignA = await studentBSession.agent.get(
      `/api/complaints/${complaintA._id}`
    );
    expect(foreignA.status).toBe(404);
    expect(foreignA.body.message).toBe("Complaint not found");

    // The student list endpoint applies the same ownership filter.
    const myList = await studentBSession.agent.get("/api/complaints/my");
    expect(myList.status).toBe(200);
    expect(myList.body.complaints.map((row) => row._id)).toEqual([
      String(complaintB._id),
    ]);
  });
});
