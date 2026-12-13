// Role-based access control and multi-tenant isolation.
//
// Every role is authenticated through the real login endpoint; fixture users
// are created directly in the isolated test database.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "@jest/globals";
import request from "supertest";

import { resetTestDb, startTestDb, stopTestDb } from "./setup/db.js";
import {
  bootApp,
  emailOutbox,
  resetOutbox,
} from "./setup/harness.js";
import {
  createAuditLog,
  createCollege,
  createComplaint,
  createDepartment,
  createUser,
  loginWithCsrf,
} from "./setup/factories.js";

let app;
let dbContext;

const buildWorld = async () => {
  const collegeA = await createCollege({ code: "TSTA" });
  const collegeB = await createCollege({ code: "TSTB" });
  const departmentA = await createDepartment({ collegeId: collegeA._id });

  const adminA = await createUser({
    role: "college_admin",
    collegeId: collegeA._id,
    email: "rbac.admin.a@test.local",
    name: "Admin A",
  });

  const adminB = await createUser({
    role: "college_admin",
    collegeId: collegeB._id,
    email: "rbac.admin.b@test.local",
    name: "Admin B",
  });

  const facultyA = await createUser({
    role: "faculty",
    collegeId: collegeA._id,
    departmentId: departmentA._id,
    email: "rbac.faculty.a@test.local",
  });

  const studentA = await createUser({
    role: "student",
    collegeId: collegeA._id,
    departmentId: departmentA._id,
    email: "rbac.student.a@test.local",
    isEmailVerified: true,
  });

  const auditorA = await createUser({
    role: "auditor",
    collegeId: collegeA._id,
    email: "rbac.auditor.a@test.local",
  });

  const superAdmin = await createUser({
    role: "platform_super_admin",
    email: "rbac.super@test.local",
  });

  const sessions = {
    adminA: await loginWithCsrf(app, adminA.email),
    adminB: await loginWithCsrf(app, adminB.email),
    facultyA: await loginWithCsrf(app, facultyA.email),
    studentA: await loginWithCsrf(app, studentA.email),
    auditorA: await loginWithCsrf(app, auditorA.email),
    superAdmin: await loginWithCsrf(app, superAdmin.email),
  };

  return {
    collegeA,
    collegeB,
    departmentA,
    adminA,
    adminB,
    facultyA,
    studentA,
    auditorA,
    superAdmin,
    sessions,
  };
};

beforeAll(async () => {
  dbContext = await startTestDb();
  app = await bootApp();
});

afterAll(async () => {
  await stopTestDb(dbContext);
});

beforeEach(async () => {
  await resetTestDb();
  resetOutbox();
});

describe("Role-based access control", () => {
  test("only a college admin can read the college-wide complaint list", async () => {
    const { sessions } = await buildWorld();

    const anonymous = await request(app).get("/api/complaints/admin");
    expect(anonymous.status).toBe(401);

    const asStudent = await sessions.studentA.agent.get("/api/complaints/admin");
    expect(asStudent.status).toBe(403);

    const asFaculty = await sessions.facultyA.agent.get("/api/complaints/admin");
    expect(asFaculty.status).toBe(403);

    const asAdmin = await sessions.adminA.agent.get("/api/complaints/admin");
    expect(asAdmin.status).toBe(200);
    expect(asAdmin.body.success).toBe(true);

    const asSuperAdmin = await sessions.superAdmin.agent.get(
      "/api/complaints/admin"
    );
    expect(asSuperAdmin.status).toBe(403);
  });

  test("audit logs are limited to college admins and auditors", async () => {
    const { sessions } = await buildWorld();

    const asStudent = await sessions.studentA.agent.get("/api/audit");
    expect(asStudent.status).toBe(403);

    const asFaculty = await sessions.facultyA.agent.get("/api/audit");
    expect(asFaculty.status).toBe(403);

    const asAdmin = await sessions.adminA.agent.get("/api/audit");
    expect(asAdmin.status).toBe(200);

    const asAuditor = await sessions.auditorA.agent.get("/api/audit");
    expect(asAuditor.status).toBe(200);

    const asSuperAdmin = await sessions.superAdmin.agent.get("/api/audit");
    expect(asSuperAdmin.status).toBe(403);
  });

  test("the student directory is restricted to the college admin", async () => {
    const { sessions } = await buildWorld();

    const asStudent = await sessions.studentA.agent.get("/api/students");
    expect(asStudent.status).toBe(403);

    const asFaculty = await sessions.facultyA.agent.get("/api/students");
    expect(asFaculty.status).toBe(403);

    const asSuperAdmin = await sessions.superAdmin.agent.get("/api/students");
    expect(asSuperAdmin.status).toBe(403);

    const asAdmin = await sessions.adminA.agent.get("/api/students");
    expect(asAdmin.status).toBe(200);
  });
});

describe("Tenant isolation", () => {
  test("complaints created in one college are invisible and immutable in another", async () => {
    const { collegeA, sessions } = await buildWorld();

    const created = await createComplaint(
      sessions.studentA.agent,
      sessions.studentA.csrfToken
    );

    expect(created.status).toBe(201);
    expect(created.body.complaint.collegeId).toBe(String(collegeA._id));
    // The acknowledgement email went through the mocked delivery path only.
    expect(emailOutbox.acknowledgements).toHaveLength(1);

    const complaintId = created.body.complaint._id;

    const ownList = await sessions.adminA.agent.get("/api/complaints/admin");
    expect(ownList.status).toBe(200);
    expect(ownList.body.pagination.totalComplaints).toBe(1);
    expect(ownList.body.complaints).toHaveLength(1);

    const otherList = await sessions.adminB.agent.get("/api/complaints/admin");
    expect(otherList.status).toBe(200);
    expect(otherList.body.pagination.totalComplaints).toBe(0);
    expect(otherList.body.complaints).toHaveLength(0);

    const otherDetail = await sessions.adminB.agent.get(
      `/api/complaints/admin/${complaintId}`
    );
    expect(otherDetail.status).toBe(404);

    const otherStatusUpdate = await sessions.adminB.agent
      .patch(`/api/complaints/admin/${complaintId}/status`)
      .set("x-csrf-token", sessions.adminB.csrfToken)
      .send({ status: "resolved" });
    expect(otherStatusUpdate.status).toBe(404);

    const ownStatusUpdate = await sessions.adminA.agent
      .patch(`/api/complaints/admin/${complaintId}/status`)
      .set("x-csrf-token", sessions.adminA.csrfToken)
      .send({ status: "in_progress" });
    expect(ownStatusUpdate.status).toBe(200);
    expect(ownStatusUpdate.body.complaint.status).toBe("in_progress");
  });

  test("the student directory only returns students of the caller's college", async () => {
    const { studentA, sessions } = await buildWorld();

    const collegeAStudents = await sessions.adminA.agent.get("/api/students");
    expect(collegeAStudents.status).toBe(200);
    expect(collegeAStudents.body.students).toHaveLength(1);
    expect(collegeAStudents.body.students[0].email).toBe(studentA.email);

    const collegeBStudents = await sessions.adminB.agent.get("/api/students");
    expect(collegeBStudents.status).toBe(200);
    expect(collegeBStudents.body.students).toHaveLength(0);
  });

  test("audit log queries are scoped to the caller's college", async () => {
    const { collegeA, collegeB, adminA, adminB, sessions } = await buildWorld();

    await createAuditLog(collegeA._id, adminA._id, { targetName: "A only" });
    await createAuditLog(collegeB._id, adminB._id, { targetName: "B only" });

    const logsA = await sessions.adminA.agent.get(
      "/api/audit?action=notice.create"
    );
    expect(logsA.status).toBe(200);
    expect(logsA.body.logs).toHaveLength(1);
    expect(String(logsA.body.logs[0].collegeId)).toBe(String(collegeA._id));
    expect(logsA.body.logs[0].targetName).toBe("A only");

    const logsB = await sessions.adminB.agent.get(
      "/api/audit?action=notice.create"
    );
    expect(logsB.status).toBe(200);
    expect(logsB.body.logs).toHaveLength(1);
    expect(String(logsB.body.logs[0].collegeId)).toBe(String(collegeB._id));
    expect(logsB.body.logs[0].targetName).toBe("B only");

    const logsAuditor = await sessions.auditorA.agent.get(
      "/api/audit?action=notice.create"
    );
    expect(logsAuditor.status).toBe(200);
    expect(logsAuditor.body.logs).toHaveLength(1);
    expect(String(logsAuditor.body.logs[0].collegeId)).toBe(
      String(collegeA._id)
    );
  });
});
