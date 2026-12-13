// CSRF protection on an authenticated mutation - regression suite.
//
// Contract derived from src/middlewares/csrf.middleware.js, the csrf-csrf
// double-submit configuration and complaint.routes.js:
//   POST /api/complaints  (authenticate -> role -> tenant -> doubleCsrfProtection)
// A state-mutating request must carry the same token in the x-csrf-token header
// as the one held in the CSRF cookie, and that token is HMAC-bound to the
// caller's session cookie. A failure is raised by the middleware as an
// http-errors 403 ("invalid csrf token") and rendered by the global error
// handler, so it never reaches the controller.
//
// The middleware is exercised exactly as shipped: no test overrides, no
// disabled protection, no helper that fakes a token.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "@jest/globals";

import Complaint from "../src/modules/complaints/complaint.model.js";
import Notification from "../src/modules/notifications/notification.model.js";
import { resetTestDb, startTestDb, stopTestDb } from "./setup/db.js";
import { bootApp } from "./setup/harness.js";
import {
  createCollege,
  createDepartment,
  createUser,
  login,
  loginWithCsrf,
} from "./setup/factories.js";

let app;
let dbContext;

const VALID_PAYLOAD = {
  title: "Broken projector",
  description: "The projector in room 4 stopped working this morning.",
  category: "classroom",
};

const seedCollege = async () => {
  const college = await createCollege({ name: "CSRF College" });
  const department = await createDepartment({
    collegeId: college._id,
    name: "Computer Science",
    code: "CS",
  });
  const student = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: department._id,
    name: "CSRF Student",
    isEmailVerified: true,
  });
  const otherStudent = await createUser({
    role: "student",
    collegeId: college._id,
    departmentId: department._id,
    name: "Other CSRF Student",
    isEmailVerified: true,
  });

  return { college, department, student, otherStudent };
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

describe("POST /api/complaints CSRF protection", () => {
  test("rejects an authenticated request with no CSRF token and creates nothing", async () => {
    const world = await seedCollege();

    // A real session (JWT cookie) without ever requesting a CSRF token.
    const { agent } = await login(app, world.student.email);

    const response = await agent.post("/api/complaints").send(VALID_PAYLOAD);

    expect(response.status).toBe(403);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toMatch(/invalid csrf token/i);
    expect(await Complaint.countDocuments({})).toBe(0);
  });

  test("rejects an invalid CSRF token value and creates nothing", async () => {
    const world = await seedCollege();
    const { agent } = await loginWithCsrf(app, world.student.email);

    const response = await agent
      .post("/api/complaints")
      .set("x-csrf-token", "definitely-not-a-valid-csrf-token")
      .send(VALID_PAYLOAD);

    expect(response.status).toBe(403);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toMatch(/invalid csrf token/i);
    expect(await Complaint.countDocuments({})).toBe(0);
  });

  test("rejects a CSRF token that belongs to another session", async () => {
    const world = await seedCollege();

    const studentSession = await loginWithCsrf(app, world.student.email);
    const otherSession = await loginWithCsrf(app, world.otherStudent.email);

    // Session binding: the token of another signed-in student is valid for
    // that session only, so re-using it with this agent must fail.
    expect(otherSession.csrfToken).not.toBe(studentSession.csrfToken);

    const response = await studentSession.agent
      .post("/api/complaints")
      .set("x-csrf-token", otherSession.csrfToken)
      .send(VALID_PAYLOAD);

    expect(response.status).toBe(403);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toMatch(/invalid csrf token/i);
    expect(await Complaint.countDocuments({})).toBe(0);
  });

  test("a valid session-bound token reaches normal controller validation", async () => {
    const world = await seedCollege();
    const { agent, csrfToken } = await loginWithCsrf(app, world.student.email);

    // The body is deliberately invalid: a 400 from the controller (instead of a
    // 403 from the middleware) proves CSRF validation passed.
    const response = await agent
      .post("/api/complaints")
      .set("x-csrf-token", csrfToken)
      .send({ title: "Only a title" });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe(
      "Title, description and category are required"
    );
    expect(await Complaint.countDocuments({})).toBe(0);
  });

  test("a valid session-bound token still creates the complaint", async () => {
    const world = await seedCollege();
    const { agent, csrfToken } = await loginWithCsrf(app, world.student.email);

    const response = await agent
      .post("/api/complaints")
      .set("x-csrf-token", csrfToken)
      .send(VALID_PAYLOAD);

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.complaint.collegeId).toBe(String(world.college._id));
    expect(response.body.complaint.studentId).toBe(String(world.student._id));
    expect(await Complaint.countDocuments({})).toBe(1);
  });
});
