// Fixture factories shared by the backend test suites.
//
// All users are created directly through the models with a locally computed
// bcrypt hash; no real accounts, .env values or seed scripts are involved.

import { randomUUID } from "node:crypto";

import request from "supertest";

import AuditLog from "../../src/modules/audit/audit.model.js";
import College from "../../src/modules/colleges/college.model.js";
import Department from "../../src/modules/departments/department.model.js";
import User from "../../src/modules/users/user.model.js";
import { hashPassword } from "../../src/modules/auth/password.utils.js";

export const TEST_PASSWORD = "CampusTest!2026";

let passwordHashPromise;
const getPasswordHash = () => {
  passwordHashPromise ??= hashPassword(TEST_PASSWORD);
  return passwordHashPromise;
};

const uniqueEmail = () => `user-${randomUUID()}@test.local`;

export const createCollege = async ({ name = "Test College", code } = {}) =>
  College.create({
    name,
    code: code || `T${randomUUID().slice(0, 8).toUpperCase()}`,
  });

export const createDepartment = async ({
  collegeId,
  name = "Computer Science",
  code = "CS",
} = {}) => Department.create({ name, code, collegeId });

export const createUser = async ({
  role,
  collegeId = null,
  departmentId = null,
  email = uniqueEmail(),
  password = TEST_PASSWORD,
  isEmailVerified = role !== "student",
  status = "active",
  name = "Test User",
} = {}) =>
  User.create({
    name,
    email,
    passwordHash: await getPasswordHash(),
    role,
    collegeId,
    departmentId,
    isEmailVerified,
    status,
  });

export const login = async (app, email, password = TEST_PASSWORD) => {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/login").send({ email, password });
  return { agent, res };
};

export const csrfTokenFor = async (agent) => {
  const res = await agent.get("/api/auth/csrf-token");

  if (res.status !== 200 || !res.body.csrfToken) {
    throw new Error(
      `Unable to obtain a CSRF token (status ${res.status}): ${JSON.stringify(res.body)}`
    );
  }

  return res.body.csrfToken;
};

// Logs in and primes a CSRF token on the same cookie-holding agent.
export const loginWithCsrf = async (app, email, password = TEST_PASSWORD) => {
  const { agent, res } = await login(app, email, password);

  if (res.status !== 200) {
    throw new Error(
      `Login failed for ${email} (status ${res.status}): ${JSON.stringify(res.body)}`
    );
  }

  return { agent, res, csrfToken: await csrfTokenFor(agent) };
};

export const registerStudent = async (app, {
  email = uniqueEmail(),
  password = TEST_PASSWORD,
  name = "New Student",
  collegeId,
} = {}) =>
  request(app)
    .post("/api/auth/register")
    .send({ name, email, password, collegeId: String(collegeId) });

export const createComplaint = async (agent, csrfToken, overrides = {}, idempotencyKey = null) => {
  const req = agent
    .post("/api/complaints")
    .set("x-csrf-token", csrfToken);

  // Send the header whenever the caller passes any non-null value, including
  // empty string (so the empty-string rejection test can reach the server).
  if (idempotencyKey !== null) {
    req.set("x-idempotency-key", idempotencyKey);
  }

  return req.send({
    title: "Broken projector",
    description: "The projector in room 4 stopped working this morning.",
    category: "classroom",
    ...overrides,
  });
};

export const createAuditLog = async (collegeId, actorId, overrides = {}) =>
  AuditLog.create({
    actorId,
    actorName: "Seed Actor",
    actorRole: "college_admin",
    action: "notice.create",
    targetType: "notice",
    description: "Seeded audit entry for isolation tests",
    collegeId,
    ...overrides,
  });
