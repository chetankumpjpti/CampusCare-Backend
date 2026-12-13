// HOD complaint management: audit of the existing capabilities plus the
// authorization boundaries that protect them.
//
// Each test drives the real HTTP surface with the in-memory database. The suite
// proves what HOD may do, and - more importantly - what HOD may never do:
// reach another department, reach another college, or act on complaint state
// that belongs to the admin or faculty workflows.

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

// One college with two departments (CS and ME), a second college (ZZ), plus the
// staff and students each department needs.
const seedWorld = async () => {
  const college = await createCollege({ name: "Main College" });
  const foreignCollege = await createCollege({ name: "Foreign College" });

  const cs = await createDepartment({
    collegeId: college._id,
    name: "Computer Science",
    code: "CS",
  });
  const me = await createDepartment({
    collegeId: college._id,
    name: "Mechanical",
    code: "ME",
  });
  const zz = await createDepartment({
    collegeId: foreignCollege._id,
    name: "Civil",
    code: "CV",
  });

  const csHod = await createUser({
    role: "hod",
    collegeId: college._id,
    departmentId: cs._id,
    name: "CS HOD",
  });
  const meHod = await createUser({
    role: "hod",
    collegeId: college._id,
    departmentId: me._id,
    name: "ME HOD",
  });
  const zzHod = await createUser({
    role: "hod",
    collegeId: foreignCollege._id,
    departmentId: zz._id,
    name: "Foreign HOD",
  });

  await Department.updateOne({ _id: cs._id }, { $set: { hodId: csHod._id } });
  await Department.updateOne({ _id: me._id }, { $set: { hodId: meHod._id } });
  await Department.updateOne({ _id: zz._id }, { $set: { hodId: zzHod._id } });

  const csFaculty = await createUser({
    role: "faculty",
    collegeId: college._id,
    departmentId: cs._id,
    name: "CS Faculty",
  });
  const csFacultyTwo = await createUser({
    role: "faculty",
    collegeId: college._id,
    departmentId: cs._id,
    name: "Second CS Faculty",
  });
  const meFaculty = await createUser({
    role: "faculty",
    collegeId: college._id,
    departmentId: me._id,
    name: "ME Faculty",
  });
  const foreignFaculty = await createUser({
    role: "faculty",
    collegeId: foreignCollege._id,
    departmentId: zz._id,
    name: "Foreign Faculty",
  });

  const admin = await createUser({
    role: "college_admin",
    collegeId: college._id,
    name: "Main Admin",
  });

  const csStudent = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: cs._id,
    name: "CS Student",
    isEmailVerified: true,
  });
  const meStudent = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: me._id,
    name: "ME Student",
    isEmailVerified: true,
  });
  const foreignStudent = await createUser({
    role: "student",
    collegeId: foreignCollege._id,
    departmentId: zz._id,
    name: "Foreign Student",
    isEmailVerified: true,
  });

  return {
    college,
    foreignCollege,
    cs,
    me,
    zz,
    csHod,
    meHod,
    zzHod,
    csFaculty,
    csFacultyTwo,
    meFaculty,
    foreignFaculty,
    admin,
    csStudent,
    meStudent,
    foreignStudent,
  };
};

const submitAs = async (email, overrides = {}) => {
  const { agent, csrfToken } = await loginWithCsrf(app, email);
  const response = await createComplaint(agent, csrfToken, overrides);
  expect(response.status).toBe(201);
  return response.body.complaint;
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

describe("department complaint listing", () => {
  test("returns only the HOD's own department complaints", async () => {
    const world = await seedWorld();

    const csComplaint = await submitAs(world.csStudent.email);
    const meComplaint = await submitAs(world.meStudent.email, {
      title: "Machine shop leak",
      description: "Coolant is leaking near the milling machine.",
      category: "other",
    });
    const foreignComplaint = await submitAs(world.foreignStudent.email);

    const { agent } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent.get("/api/complaints/hod/department");

    expect(response.status).toBe(200);
    expect(response.body.department._id).toBe(String(world.cs._id));
    expect(response.body.complaints).toHaveLength(1);

    const [only] = response.body.complaints;
    expect(only._id).toBe(String(csComplaint._id));
    expect(only.departmentId._id).toBe(String(world.cs._id));

    const ids = response.body.complaints.map((row) => row._id);
    expect(ids).not.toContain(String(meComplaint._id));
    expect(ids).not.toContain(String(foreignComplaint._id));
  });

  test("exposes the full detail needed to review a complaint, including the resolution", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    const facultySession = await loginWithCsrf(app, world.csFaculty.email);
    const adminSession = await loginWithCsrf(app, world.admin.email);

    await adminSession.agent
      .post(`/api/complaints/admin/${complaint._id}/assign`)
      .set("x-csrf-token", adminSession.csrfToken)
      .send({ facultyId: String(world.csFaculty._id) });

    const resolve = await facultySession.agent
      .patch(`/api/complaints/faculty/${complaint._id}/status`)
      .set("x-csrf-token", facultySession.csrfToken)
      .send({ status: "resolved", resolutionRemarks: "Replaced the projector." });
    expect(resolve.status).toBe(200);

    const { agent } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent.get("/api/complaints/hod/department");

    const [row] = response.body.complaints;
    expect(row.title).toBe("Broken projector");
    expect(row.description).toBe(
      "The projector in room 4 stopped working this morning."
    );
    expect(row.studentId.name).toBe("CS Student");
    expect(row.assignedTo.name).toBe("CS Faculty");
    expect(row.status).toBe("resolved");
    expect(row.resolutionRemarks).toBe("Replaced the projector.");
  });

  test("denies the department listing to every other role", async () => {
    const world = await seedWorld();

    for (const actor of [world.csStudent, world.csFaculty, world.admin]) {
      const { agent } = await loginWithCsrf(app, actor.email);
      const response = await agent.get("/api/complaints/hod/department");
      expect(response.status).toBe(403);
    }
  });
});

describe("individual complaint detail access", () => {
  test("HOD cannot use the admin detail endpoint", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    const { agent } = await loginWithCsrf(app, world.csHod.email);

    const adminDetail = await agent.get(
      `/api/complaints/admin/${complaint._id}`
    );
    expect(adminDetail.status).toBe(403);

    const studentDetail = await agent.get(`/api/complaints/${complaint._id}`);
    expect(studentDetail.status).toBe(403);
  });

  test("HOD never sees another department's or another college's complaint", async () => {
    const world = await seedWorld();

    const meComplaint = await submitAs(world.meStudent.email);
    const foreignComplaint = await submitAs(world.foreignStudent.email);

    const { agent } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent.get("/api/complaints/hod/department");

    const ids = response.body.complaints.map((row) => String(row._id));
    expect(ids).not.toContain(String(meComplaint._id));
    expect(ids).not.toContain(String(foreignComplaint._id));
  });
});

describe("assignment authorization", () => {
  test("HOD assigns a department complaint to a department faculty member", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    const { agent, csrfToken } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent
      .post(`/api/complaints/admin/${complaint._id}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(world.csFaculty._id) });

    expect(response.status).toBe(200);
    expect(response.body.complaint.assignedTo).toBe(String(world.csFaculty._id));
    expect(response.body.complaint.assignedBy).toBe(String(world.csHod._id));
    expect(response.body.complaint.departmentId).toBe(String(world.cs._id));
  });

  test("HOD cannot assign another department's complaint", async () => {
    const world = await seedWorld();
    const meComplaint = await submitAs(world.meStudent.email);

    const { agent, csrfToken } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent
      .post(`/api/complaints/admin/${meComplaint._id}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(world.csFaculty._id) });

    expect(response.status).toBe(403);
    expect(response.body.message).toMatch(/only from your department/i);

    const untouched = await Complaint.findById(meComplaint._id);
    expect(untouched.assignedTo).toBeNull();
  });

  test("HOD cannot assign a complaint from another college", async () => {
    const world = await seedWorld();
    const foreignComplaint = await submitAs(world.foreignStudent.email);

    const { agent, csrfToken } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent
      .post(`/api/complaints/admin/${foreignComplaint._id}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(world.csFaculty._id) });

    expect(response.status).toBe(404);

    const untouched = await Complaint.findById(foreignComplaint._id);
    expect(untouched.assignedTo).toBeNull();
  });

  test("HOD cannot assign a faculty member outside the department or college", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);
    const { agent, csrfToken } = await loginWithCsrf(app, world.csHod.email);

    const otherDepartment = await agent
      .post(`/api/complaints/admin/${complaint._id}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(world.meFaculty._id) });
    expect(otherDepartment.status).toBe(400);
    expect(otherDepartment.body.message).toMatch(/complaint department/i);

    const otherCollege = await agent
      .post(`/api/complaints/admin/${complaint._id}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(world.foreignFaculty._id) });
    expect(otherCollege.status).toBe(400);

    const untouched = await Complaint.findById(complaint._id);
    expect(untouched.assignedTo).toBeNull();
  });

  test("students cannot assign complaints", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    const { agent, csrfToken } = await loginWithCsrf(
      app,
      world.csStudent.email
    );
    const response = await agent
      .post(`/api/complaints/admin/${complaint._id}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(world.csFaculty._id) });

    expect(response.status).toBe(403);

    const untouched = await Complaint.findById(complaint._id);
    expect(untouched.assignedTo).toBeNull();
  });

  test("the college admin assignment workflow is unchanged", async () => {
    const world = await seedWorld();
    const meComplaint = await submitAs(world.meStudent.email);

    const { agent, csrfToken } = await loginWithCsrf(app, world.admin.email);
    const response = await agent
      .post(`/api/complaints/admin/${meComplaint._id}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(world.meFaculty._id) });

    expect(response.status).toBe(200);
    expect(response.body.complaint.assignedTo).toBe(
      String(world.meFaculty._id)
    );
  });
});

describe("status transition authorization", () => {
  test("HOD updates a complaint of their own department", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    const { agent, csrfToken } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent
      .patch(`/api/complaints/admin/${complaint._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "in_progress" });

    expect(response.status).toBe(200);
    expect(response.body.complaint.status).toBe("in_progress");

    const stored = await Complaint.findById(complaint._id);
    expect(stored.status).toBe("in_progress");

    const studentRows = await Notification.find({
      recipientId: world.csStudent._id,
    });
    expect(studentRows).toHaveLength(1);
    expect(studentRows[0].scope).toBe("college");
    expect(studentRows[0].collegeId.toString()).toBe(
      String(world.college._id)
    );
  });

  test("HOD resolution notifies the student once per real transition", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    const { agent, csrfToken } = await loginWithCsrf(app, world.csHod.email);
    const resolve = () =>
      agent
        .patch(`/api/complaints/admin/${complaint._id}/status`)
        .set("x-csrf-token", csrfToken)
        .send({ status: "resolved" });

    expect((await resolve()).status).toBe(200);

    const studentRows = await Notification.find({
      recipientId: world.csStudent._id,
    });
    expect(studentRows).toHaveLength(1);
    expect(studentRows[0].title).toBe("Complaint resolved");
    expect(studentRows[0].message).not.toMatch(/projector|room 4/i);

    // Same status again: the request still succeeds, but nothing changed and
    // no new notification is produced.
    expect((await resolve()).status).toBe(200);
    expect(
      await Notification.countDocuments({ recipientId: world.csStudent._id })
    ).toBe(1);
  });

  test("HOD cannot update a sibling department's complaint", async () => {
    const world = await seedWorld();
    const meComplaint = await submitAs(world.meStudent.email);
    const rowsBefore = await Notification.countDocuments({});

    const { agent, csrfToken } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent
      .patch(`/api/complaints/admin/${meComplaint._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "rejected" });

    expect(response.status).toBe(403);
    expect(response.body.message).toMatch(/only from your department/i);

    const stored = await Complaint.findById(meComplaint._id);
    expect(stored.status).toBe("pending");
    expect(await Notification.countDocuments({})).toBe(rowsBefore);
  });

  test("HOD cannot update another college's complaint", async () => {
    const world = await seedWorld();
    const foreignComplaint = await submitAs(world.foreignStudent.email);
    const rowsBefore = await Notification.countDocuments({});

    const { agent, csrfToken } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent
      .patch(`/api/complaints/admin/${foreignComplaint._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "rejected" });

    expect(response.status).toBe(404);

    const stored = await Complaint.findById(foreignComplaint._id);
    expect(stored.status).toBe("pending");
    expect(await Notification.countDocuments({})).toBe(rowsBefore);
  });

  test("HOD still cannot use the faculty status route", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    const { agent, csrfToken } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent
      .patch(`/api/complaints/faculty/${complaint._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "resolved", resolutionRemarks: "Done." });

    expect(response.status).toBe(403);

    const untouched = await Complaint.findById(complaint._id);
    expect(untouched.status).toBe("pending");
  });

  test("students and faculty cannot use the admin status route", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    for (const actor of [world.csStudent, world.csFaculty]) {
      const { agent, csrfToken } = await loginWithCsrf(app, actor.email);
      const response = await agent
        .patch(`/api/complaints/admin/${complaint._id}/status`)
        .set("x-csrf-token", csrfToken)
        .send({ status: "resolved" });
      expect(response.status).toBe(403);
    }

    const untouched = await Complaint.findById(complaint._id);
    expect(untouched.status).toBe("pending");
  });

  test("faculty can only act on complaints assigned to them", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    const session = await loginWithCsrf(app, world.csFacultyTwo.email);
    const response = await session.agent
      .patch(`/api/complaints/faculty/${complaint._id}/status`)
      .set("x-csrf-token", session.csrfToken)
      .send({ status: "in_progress" });
    expect(response.status).toBe(404);

    const untouched = await Complaint.findById(complaint._id);
    expect(untouched.status).toBe("pending");
  });

  test("admin status control is unchanged", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    const { agent, csrfToken } = await loginWithCsrf(app, world.admin.email);
    const response = await agent
      .patch(`/api/complaints/admin/${complaint._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "in_progress" });

    expect(response.status).toBe(200);
    expect(response.body.complaint.status).toBe("in_progress");
  });
});

describe("HOD complaint notifications", () => {
  test("notifies only the HOD of the complaint's own department", async () => {
    const world = await seedWorld();
    const complaint = await submitAs(world.csStudent.email);

    const rows = await Notification.find({ type: "complaint" });
    expect(rows).toHaveLength(1);

    const [notification] = rows;
    expect(notification.recipientId.toString()).toBe(
      world.csHod._id.toString()
    );
    expect(notification.scope).toBe("college");
    expect(notification.collegeId.toString()).toBe(world.college._id.toString());
    expect(notification.message).not.toMatch(/projector|room 4/i);
    expect(notification.noticeId).toBeNull();

    expect(
      await Notification.countDocuments({ recipientId: world.meHod._id })
    ).toBe(0);
    expect(
      await Notification.countDocuments({ recipientId: world.zzHod._id })
    ).toBe(0);
    expect(
      await Notification.countDocuments({ recipientId: world.admin._id })
    ).toBe(0);
    expect(complaint.departmentId).toBe(String(world.cs._id));
  });

  test("the HOD can read the department notification through the API", async () => {
    const world = await seedWorld();
    await submitAs(world.csStudent.email);

    const { agent } = await loginWithCsrf(app, world.csHod.email);
    const response = await agent.get("/api/notifications");

    expect(response.status).toBe(200);
    expect(response.body.notifications).toHaveLength(1);
    expect(response.body.notifications[0].recipientId).toBe(
      String(world.csHod._id)
    );
  });

  test("denies the department faculty list to non-HOD roles", async () => {
    const world = await seedWorld();

    for (const actor of [world.csStudent, world.csFaculty, world.admin]) {
      const { agent } = await loginWithCsrf(app, actor.email);
      const response = await agent.get("/api/complaints/hod/faculty");
      expect(response.status).toBe(403);
    }
  });
});
