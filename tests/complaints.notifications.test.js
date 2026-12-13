// Complaint lifecycle notifications.
//
// Every test drives a real complaint operation through HTTP with the in-memory
// database and inspects the resulting college-scoped notifications. Nothing
// here touches a real college, student or production record.

import {
  afterAll,
  beforeEach,
  beforeAll,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";

import Complaint from "../src/modules/complaints/complaint.model.js";
import Department from "../src/modules/departments/department.model.js";
import Notification from "../src/modules/notifications/notification.model.js";
import { createCollegeNotification } from "../src/modules/notifications/notification.service.js";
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

const rowsFor = (recipientId) =>
  Notification.find({ recipientId }).sort({ createdAt: 1 });

const allRows = () => Notification.find({}).sort({ createdAt: 1 });

const submit = async (studentEmail) => {
  const { agent, csrfToken } = await loginWithCsrf(app, studentEmail);
  const response = await createComplaint(agent, csrfToken);
  return { response, agent, csrfToken };
};

// Builds one college with a department, its HOD, a faculty member and an admin.
const seedCollege = async () => {
  const college = await createCollege({ name: "Complaint College" });
  const department = await createDepartment({
    collegeId: college._id,
    name: "Computer Science",
    code: "CS",
  });
  const hod = await createUser({
    role: "hod",
    collegeId: college._id,
    departmentId: department._id,
    name: "Dept HOD",
  });
  await Department.updateOne(
    { _id: department._id },
    { $set: { hodId: hod._id } }
  );

  const faculty = await createUser({
    role: "faculty",
    collegeId: college._id,
    departmentId: department._id,
    name: "Assigned Faculty",
  });
  const otherFaculty = await createUser({
    role: "faculty",
    collegeId: college._id,
    departmentId: department._id,
    name: "Other Faculty",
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

  return {
    college,
    department,
    hod,
    faculty,
    otherFaculty,
    admin,
    student,
  };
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

describe("complaint submitted", () => {
  test("notifies the department HOD and leaks no complaint content", async () => {
    const { college, department, hod, faculty, admin, student } =
      await seedCollege();

    const { response } = await submit(student.email);
    expect(response.status).toBe(201);

    const rows = await allRows();
    expect(rows).toHaveLength(1);

    const [notification] = rows;
    expect(notification.recipientId.toString()).toBe(hod._id.toString());
    expect(notification.scope).toBe("college");
    expect(notification.collegeId.toString()).toBe(college._id.toString());
    expect(notification.type).toBe("complaint");
    expect(notification.isRead).toBe(false);
    expect(notification.noticeId).toBeNull();

    // Category only: no title, description or personal data.
    expect(notification.message).toContain("classroom");
    expect(notification.message).not.toMatch(/projector|room 4|this morning/i);
    expect(notification.message).not.toContain(student.name);
    expect(notification.message).not.toContain(student.email);
    expect(notification.title).toBe("New complaint in your department");

    expect(await rowsFor(student._id)).toHaveLength(0);
    expect(await rowsFor(faculty._id)).toHaveLength(0);
    expect(await rowsFor(admin._id)).toHaveLength(0);
    expect(department._id).toBeTruthy();
  });

  test("sends nothing when the student has no department", async () => {
    const college = await createCollege({ name: "No Dept College" });
    const student = await createUser({
      role: "student",
      collegeId: college._id,
      isEmailVerified: true,
    });

    const { response } = await submit(student.email);

    expect(response.status).toBe(201);
    expect(await allRows()).toHaveLength(0);
  });

  test("sends nothing when the department has no HOD", async () => {
    const college = await createCollege({ name: "HOD-less College" });
    const department = await createDepartment({
      collegeId: college._id,
      code: "ME",
    });
    const student = await createUser({
      role: "student",
      collegeId: college._id,
      departmentId: department._id,
      isEmailVerified: true,
    });

    const { response } = await submit(student.email);

    expect(response.status).toBe(201);
    expect(await allRows()).toHaveLength(0);
  });

  test("never notifies a HOD from another department or another college", async () => {
    const { student } = await seedCollege();

    // Another department in the same college, and a department in another college.
    const college = await createCollege({ name: "Foreign College" });
    const foreignDepartment = await createDepartment({
      collegeId: college._id,
      code: "EE",
    });
    const foreignHod = await createUser({
      role: "hod",
      collegeId: college._id,
      departmentId: foreignDepartment._id,
    });
    await Department.updateOne(
      { _id: foreignDepartment._id },
      { $set: { hodId: foreignHod._id } }
    );

    const { response } = await submit(student.email);
    expect(response.status).toBe(201);

    expect(await rowsFor(foreignHod._id)).toHaveLength(0);
    expect(await allRows()).toHaveLength(1);
  });
});

describe("complaint assignment", () => {
  test("notifies the assigned faculty only, without duplicating on repeat", async () => {
    const { college, hod, faculty, otherFaculty, admin, student } =
      await seedCollege();

    const { response: submitResponse } = await submit(student.email);
    const complaintId = submitResponse.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);

    const first = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(faculty._id) });
    expect(first.status).toBe(200);

    const facultyRows = await rowsFor(faculty._id);
    expect(facultyRows).toHaveLength(1);
    expect(facultyRows[0].scope).toBe("college");
    expect(facultyRows[0].collegeId.toString()).toBe(college._id.toString());
    expect(facultyRows[0].type).toBe("complaint");
    expect(facultyRows[0].title).toBe("Complaint assigned to you");
    expect(facultyRows[0].message).not.toMatch(/projector|room 4/i);

    // Same faculty again: the assignment did not change.
    const second = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(faculty._id) });
    expect(second.status).toBe(200);

    expect(await rowsFor(faculty._id)).toHaveLength(1);
    expect(await rowsFor(otherFaculty._id)).toHaveLength(0);
    expect(await rowsFor(admin._id)).toHaveLength(0);
    expect(await rowsFor(student._id)).toHaveLength(0);
    expect(await rowsFor(hod._id)).toHaveLength(1); // submission only
  });

  test("notifies the new faculty on reassignment", async () => {
    const { faculty, otherFaculty, admin, student } = await seedCollege();

    const { response: submitResponse } = await submit(student.email);
    const complaintId = submitResponse.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);

    await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(faculty._id) });

    const reassign = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(otherFaculty._id) });
    expect(reassign.status).toBe(200);

    expect(await rowsFor(faculty._id)).toHaveLength(1);
    expect(await rowsFor(otherFaculty._id)).toHaveLength(1);
  });

  test("denies cross-college assignment and notifies nobody", async () => {
    const { admin, student } = await seedCollege();

    const foreignCollege = await createCollege({ name: "Other College" });
    const foreignDepartment = await createDepartment({
      collegeId: foreignCollege._id,
      code: "CV",
    });
    const foreignFaculty = await createUser({
      role: "faculty",
      collegeId: foreignCollege._id,
      departmentId: foreignDepartment._id,
    });

    const { response: submitResponse } = await submit(student.email);
    const complaintId = submitResponse.body.complaint._id;
    const rowsBefore = (await allRows()).length;

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);
    const response = await agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", csrfToken)
      .send({ facultyId: String(foreignFaculty._id) });

    expect(response.status).toBe(400);
    expect((await allRows()).length).toBe(rowsBefore);
    expect(await rowsFor(foreignFaculty._id)).toHaveLength(0);
  });
});

describe("complaint status changes", () => {
  test("notifies the student once per real transition", async () => {
    const { college, admin, student } = await seedCollege();

    const { response: submitResponse } = await submit(student.email);
    const complaintId = submitResponse.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);
    const setStatus = (status) =>
      agent
        .patch(`/api/complaints/admin/${complaintId}/status`)
        .set("x-csrf-token", csrfToken)
        .send({ status });

    expect((await setStatus("in_progress")).status).toBe(200);

    const firstRows = await rowsFor(student._id);
    expect(firstRows).toHaveLength(1);
    expect(firstRows[0].title).toBe("Complaint status updated");
    expect(firstRows[0].message).toContain("in progress");
    expect(firstRows[0].scope).toBe("college");
    expect(firstRows[0].collegeId.toString()).toBe(college._id.toString());

    // Repeated update with the same status is not a change.
    expect((await setStatus("in_progress")).status).toBe(200);
    expect(await rowsFor(student._id)).toHaveLength(1);

    // A different transition does notify.
    expect((await setStatus("rejected")).status).toBe(200);
    expect(await rowsFor(student._id)).toHaveLength(2);
  });

  test("sends a resolution message when resolved by an admin", async () => {
    const { admin, student } = await seedCollege();

    const { response: submitResponse } = await submit(student.email);
    const complaintId = submitResponse.body.complaint._id;

    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);
    const response = await agent
      .patch(`/api/complaints/admin/${complaintId}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "resolved" });
    expect(response.status).toBe(200);

    const rows = await rowsFor(student._id);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe("Complaint resolved");
    // Admin/HOD resolutions never collect remarks, so the message must point at
    // the status only and must not promise resolution details.
    expect(rows[0].message).toBe(
      "Your classroom complaint has been resolved. You can check its updated status in the app."
    );
    expect(rows[0].message).not.toMatch(/resolution details/i);
    expect(rows[0].message).not.toMatch(/projector|room 4|stopped working/i);
  });

  test("faculty resolution notifies the student without leaking remarks", async () => {
    const { admin, faculty, student } = await seedCollege();

    const { response: submitResponse } = await submit(student.email);
    const complaintId = submitResponse.body.complaint._id;

    const adminSession = await loginWithCsrf(app, admin.email);
    await adminSession.agent
      .post(`/api/complaints/admin/${complaintId}/assign`)
      .set("x-csrf-token", adminSession.csrfToken)
      .send({ facultyId: String(faculty._id) });

    const { agent, csrfToken } = await loginWithCsrf(app, faculty.email);
    const setStatus = (status, resolutionRemarks) =>
      agent
        .patch(`/api/complaints/faculty/${complaintId}/status`)
        .set("x-csrf-token", csrfToken)
        .send({ status, resolutionRemarks });

    expect((await setStatus("in_progress")).status).toBe(200);
    expect(await rowsFor(student._id)).toHaveLength(1);

    const remarks = "Replaced the faulty projector bulb in room 4.";
    expect((await setStatus("resolved", remarks)).status).toBe(200);

    const rows = await rowsFor(student._id);
    expect(rows).toHaveLength(2);
    expect(rows[1].title).toBe("Complaint resolved");
    expect(rows[1].message).toBe(
      "Your classroom complaint has been resolved. You can check its updated status in the app."
    );
    expect(rows[1].message).not.toContain(remarks);
    expect(rows[1].message).not.toMatch(/projector|room 4/i);

    // A resolved complaint cannot be updated again: no extra notification.
    expect((await setStatus("resolved", remarks)).status).toBe(400);
    expect(await rowsFor(student._id)).toHaveLength(2);
  });

  test("does not notify a student of another college", async () => {
    const { student } = await seedCollege();

    // Complaint owned by another college.
    const otherCollege = await createCollege({ name: "Other College" });
    const otherStudent = await createUser({
      role: "student",
      collegeId: otherCollege._id,
      isEmailVerified: true,
    });
    const foreignComplaint = await Complaint.create({
      title: "Foreign complaint",
      description: "Belongs to another tenant.",
      category: "hostel",
      studentId: otherStudent._id,
      collegeId: otherCollege._id,
    });

    const { admin } = await seedCollege();
    const { agent, csrfToken } = await loginWithCsrf(app, admin.email);

    const response = await agent
      .patch(`/api/complaints/admin/${foreignComplaint._id}/status`)
      .set("x-csrf-token", csrfToken)
      .send({ status: "resolved" });

    expect(response.status).toBe(404);
    expect(await rowsFor(otherStudent._id)).toHaveLength(0);
    expect(await rowsFor(student._id)).toHaveLength(0);
    expect(await allRows()).toHaveLength(0);
  });
});

describe("notification failures", () => {
  test("never fail or roll back a successful complaint operation", async () => {
    const { faculty, admin, student } = await seedCollege();

    const originalCreate = Notification.create;
    Notification.create = async () => {
      throw new Error("notification store unavailable");
    };

    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    try {
      const { response: submitResponse } = await submit(student.email);
      expect(submitResponse.status).toBe(201);
      expect(await Complaint.countDocuments({})).toBe(1);

      const complaintId = submitResponse.body.complaint._id;
      const { agent, csrfToken } = await loginWithCsrf(app, admin.email);

      const assignResponse = await agent
        .post(`/api/complaints/admin/${complaintId}/assign`)
        .set("x-csrf-token", csrfToken)
        .send({ facultyId: String(faculty._id) });
      expect(assignResponse.status).toBe(200);
      expect(assignResponse.body.complaint.assignedTo).toBe(
        String(faculty._id)
      );

      const statusResponse = await agent
        .patch(`/api/complaints/admin/${complaintId}/status`)
        .set("x-csrf-token", csrfToken)
        .send({ status: "in_progress" });
      expect(statusResponse.status).toBe(200);
      expect(statusResponse.body.complaint.status).toBe("in_progress");

      expect(await Notification.countDocuments({})).toBe(0);

      const logged = errorSpy.mock.calls.flat().join(" ");
      expect(logged).toContain("Complaint notification failed");
    } finally {
      Notification.create = originalCreate;
      errorSpy.mockRestore();
    }
  });
});

describe("college notification service guards", () => {
  test("refuses a recipient from another college", async () => {
    const college = await createCollege({ name: "Owning College" });
    const otherCollege = await createCollege({ name: "Different College" });
    const outsider = await createUser({
      role: "faculty",
      collegeId: otherCollege._id,
    });

    await expect(
      createCollegeNotification({
        collegeId: college._id,
        recipientId: outsider._id,
        title: "Should not exist",
        message: "Cross-tenant delivery must be impossible.",
      })
    ).rejects.toThrow(/does not belong to this college/);

    expect(await Notification.countDocuments({})).toBe(0);
  });

  test("refuses an inactive recipient", async () => {
    const { college, faculty } = await seedCollege();
    await faculty.updateOne({ $set: { status: "inactive" } });

    await expect(
      createCollegeNotification({
        collegeId: college._id,
        recipientId: faculty._id,
        title: "Should not exist",
        message: "Inactive users must not receive notifications.",
      })
    ).rejects.toThrow(/not found or inactive/);

    expect(await Notification.countDocuments({})).toBe(0);
  });
});
