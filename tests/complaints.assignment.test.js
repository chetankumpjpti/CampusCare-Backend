// Complaint assignment regression tests.
//
// Regression for: POST /api/complaints/admin/:id/assign returning 400
// "Faculty must belong to the complaint department." when a college_admin
// assigns a faculty member from a different department than the complaint.
//
// Root cause: the department-mismatch guard applied to ALL roles including
// college_admin. College admins have full visibility across all departments
// and must be able to assign any same-college faculty to any complaint.
// The fix restricts the department-mismatch guard to the HOD role only.
//
// HOD behaviour is verified unchanged: a HOD is still blocked from assigning
// a faculty member from a different department.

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

// Two-department college: complaint filed in dept A, faculty belongs to dept B.
const seedTwoDeptCollege = async () => {
  const college = await createCollege({ name: "Assignment Test College" });

  const deptA = await createDepartment({
    collegeId: college._id,
    name: "Department A",
    code: "DA",
  });
  const deptB = await createDepartment({
    collegeId: college._id,
    name: "Department B",
    code: "DB",
  });

  const hodA = await createUser({
    role: "hod",
    collegeId: college._id,
    departmentId: deptA._id,
    name: "HOD A",
  });
  await Department.updateOne({ _id: deptA._id }, { $set: { hodId: hodA._id } });

  const facultyA = await createUser({
    role: "faculty",
    collegeId: college._id,
    departmentId: deptA._id,
    name: "Faculty A",
  });
  const facultyB = await createUser({
    role: "faculty",
    collegeId: college._id,
    departmentId: deptB._id,
    name: "Faculty B",
  });

  const admin = await createUser({
    role: "college_admin",
    collegeId: college._id,
    name: "College Admin",
  });

  const studentA = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: deptA._id,
    isEmailVerified: true,
    name: "Student A",
  });

  return { college, deptA, deptB, hodA, facultyA, facultyB, admin, studentA };
};

beforeAll(async () => {
  dbContext = await startTestDb();
  app = await bootApp();
});

beforeEach(async () => {
  await resetTestDb();
});

afterAll(async () => {
  await stopTestDb(dbContext);
});

// ---------------------------------------------------------------------------
// REGRESSION: college_admin cross-department assignment
// ---------------------------------------------------------------------------

describe("college_admin — cross-department assignment (regression fix)", () => {
  test("college_admin can assign a complaint to faculty from the SAME department", async () => {
    const { admin, facultyA, studentA } = await seedTwoDeptCollege();

    const { agent: sAgent, csrfToken: sToken } = await loginWithCsrf(app, studentA.email);
    const submitRes = await createComplaint(sAgent, sToken);
    expect(submitRes.status).toBe(201);
    const complaintId = submitRes.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);
    const response = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(facultyA._id) });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.complaint.assignedTo).toBe(String(facultyA._id));
    expect(response.body.complaint.assignedBy).toBe(String(admin._id));
  });

  test("college_admin can assign a complaint to faculty from a DIFFERENT department — regression fix", async () => {
    // This was the failing scenario: complaint filed by a student in dept A,
    // admin assigns faculty B (from dept B).  Before the fix this returned
    // HTTP 400 'Faculty must belong to the complaint department.'
    const { admin, facultyB, studentA, deptB } = await seedTwoDeptCollege();

    const { agent: sAgent, csrfToken: sToken } = await loginWithCsrf(app, studentA.email);
    const submitRes = await createComplaint(sAgent, sToken);
    expect(submitRes.status).toBe(201);
    const complaintId = submitRes.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);
    const response = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(facultyB._id) });

    // Must succeed (200) — not 400.
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.complaint.assignedTo).toBe(String(facultyB._id));

    // The complaint's departmentId is updated to match the assigned faculty.
    const updated = await Complaint.findById(complaintId);
    expect(updated.departmentId.toString()).toBe(String(deptB._id));
  });

  test("college_admin can assign a complaint that has NO departmentId to any same-college faculty", async () => {
    // A student who registered without a department files a complaint.
    // The complaint has departmentId = null.  Assigning any faculty must succeed.
    const { college, admin, facultyA } = await seedTwoDeptCollege();

    const studentNoDept = await createUser({
      role: "student",
      collegeId: college._id,
      departmentId: null,
      isEmailVerified: true,
      name: "Student No Dept",
    });

    const { agent: sAgent, csrfToken: sToken } = await loginWithCsrf(app, studentNoDept.email);
    const submitRes = await createComplaint(sAgent, sToken);
    expect(submitRes.status).toBe(201);
    expect(submitRes.body.complaint.departmentId).toBeNull();
    const complaintId = submitRes.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);
    const response = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(facultyA._id) });

    expect(response.status).toBe(200);
    expect(response.body.complaint.assignedTo).toBe(String(facultyA._id));
  });

  test("college_admin cannot assign a faculty from another college", async () => {
    const { admin, studentA } = await seedTwoDeptCollege();

    const foreignCollege = await createCollege({ name: "Foreign College" });
    const foreignDept = await createDepartment({ collegeId: foreignCollege._id, code: "FC" });
    const foreignFaculty = await createUser({
      role: "faculty",
      collegeId: foreignCollege._id,
      departmentId: foreignDept._id,
    });

    const { agent: sAgent, csrfToken: sToken } = await loginWithCsrf(app, studentA.email);
    const submitRes = await createComplaint(sAgent, sToken);
    const complaintId = submitRes.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);
    const response = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(foreignFaculty._id) });

    // Cross-college faculty is rejected (tenant isolation check: faculty.collegeId !== tenantId)
    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toMatch(/faculty/i);
  });
});

// ---------------------------------------------------------------------------
// HOD — department-mismatch guard must remain intact
// ---------------------------------------------------------------------------

describe("hod — department-mismatch guard unchanged after fix", () => {
  test("HOD can assign a complaint to a faculty member in their own department", async () => {
    const { hodA, facultyA, studentA } = await seedTwoDeptCollege();

    const { agent: sAgent, csrfToken: sToken } = await loginWithCsrf(app, studentA.email);
    const submitRes = await createComplaint(sAgent, sToken);
    const complaintId = submitRes.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, hodA.email);
    const response = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(facultyA._id) });

    expect(response.status).toBe(200);
    expect(response.body.complaint.assignedTo).toBe(String(facultyA._id));
  });

  test("HOD cannot assign a complaint to faculty from a different department", async () => {
    // HOD of dept A tries to assign to faculty B — must still be rejected.
    const { hodA, facultyB, studentA } = await seedTwoDeptCollege();

    const { agent: sAgent, csrfToken: sToken } = await loginWithCsrf(app, studentA.email);
    const submitRes = await createComplaint(sAgent, sToken);
    const complaintId = submitRes.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, hodA.email);
    const response = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(facultyB._id) });

    // HOD cross-department assignment is still forbidden.
    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toMatch(/Faculty must belong to the complaint department/i);
  });

  test("HOD cannot assign a complaint from another department (HOD ownership guard)", async () => {
    // HOD A tries to assign a complaint filed in dept B.
    const { college, hodA, deptB, studentA } = await seedTwoDeptCollege();

    const studentB = await createUser({
      role: "student",
      collegeId: college._id,
      departmentId: deptB._id,
      isEmailVerified: true,
    });

    const { agent: sAgent, csrfToken: sToken } = await loginWithCsrf(app, studentB.email);
    const submitRes = await createComplaint(sAgent, sToken);
    const complaintId = submitRes.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, hodA.email);
    const facultyA = await createUser({
      role: "faculty",
      collegeId: college._id,
      departmentId: (await Department.findOne({ code: "DA" }))._id,
    });

    const response = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(facultyA._id) });

    // HOD ownership guard fires before the dept-mismatch guard.
    expect(response.status).toBe(403);
    expect(response.body.message).toMatch(/assign complaints only from your department/i);
  });
});
