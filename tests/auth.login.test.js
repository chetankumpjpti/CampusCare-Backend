// Login: success, failure paths, email-verification gate and brute-force limit.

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
import { bootApp, resetOutbox } from "./setup/harness.js";
import { createCollege, createUser, login } from "./setup/factories.js";

let app;
let dbContext;

const cookiesOf = (res) =>
  [].concat(res.headers["set-cookie"] || []).join("; ");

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

describe("POST /api/auth/login", () => {
  test("logs in a verified student and sets an httpOnly session cookie", async () => {
    const college = await createCollege();
    const email = "login.student@test.local";

    await createUser({
      role: "student",
      collegeId: college._id,
      email,
      name: "Login Student",
      isEmailVerified: true,
    });

    const { res } = await login(app, email);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.user).toMatchObject({
      email,
      role: "student",
      isEmailVerified: true,
    });
    expect(res.body.user).not.toHaveProperty("passwordHash");

    const cookies = cookiesOf(res);
    expect(cookies).toMatch(/(^|; )token=[^;]+/);
    expect(cookies).toMatch(/HttpOnly/i);
  });

  test("rejects a wrong password without issuing a session", async () => {
    const college = await createCollege();
    const email = "login.wrong-password@test.local";

    await createUser({ role: "student", collegeId: college._id, email });

    const { res } = await login(app, email, "DefinitelyWrong!1");

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe("Invalid email or password.");
    expect(cookiesOf(res)).not.toMatch(/(^|; )token=[^;]+/);
  });

  test("rejects an email that is not registered", async () => {
    const { res } = await login(app, "login.unknown@test.local");

    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Invalid email or password.");
  });

  test("rejects an inactive account with 403", async () => {
    const college = await createCollege();
    const email = "login.suspended@test.local";

    await createUser({
      role: "faculty",
      collegeId: college._id,
      email,
      status: "suspended",
    });

    const { res } = await login(app, email);

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe("Your account is not active.");
  });

  test("blocks an unverified student, issues only the pending verification cookie and denies /me", async () => {
    const college = await createCollege();
    const email = "login.unverified@test.local";

    await createUser({
      role: "student",
      collegeId: college._id,
      email,
      isEmailVerified: false,
    });

    const { agent, res } = await login(app, email);

    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({
      success: false,
      code: "EMAIL_NOT_VERIFIED",
      requiresEmailVerification: true,
      email,
    });

    const cookies = cookiesOf(res);
    expect(cookies).toMatch(/verify_token=[^;]+/);
    expect(cookies).not.toMatch(/(^|; )token=[^;]+/);

    // The pending verification credential is not a session.
    const me = await agent.get("/api/auth/me");
    expect(me.status).toBe(401);
  });

  test("rate-limits repeated failed logins for the same account", async () => {
    const college = await createCollege();
    const email = "login.bruteforce@test.local";

    await createUser({
      role: "student",
      collegeId: college._id,
      email,
      isEmailVerified: true,
    });

    const statuses = [];
    let limitedResponse;

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { res } = await login(app, email, "WrongPassword!1");
      statuses.push(res.status);

      if (res.status === 429) {
        limitedResponse = res;
        break;
      }
    }

    expect(limitedResponse).toBeDefined();
    expect(statuses.filter((status) => status === 401).length).toBeGreaterThan(0);
    expect(limitedResponse.body.message).toMatch(/Too many failed login attempts/i);
    expect(limitedResponse.headers["retry-after"]).toBeDefined();
  });

  test("requires a valid body", async () => {
    const res = await request(app).post("/api/auth/login").send({});

    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Email and password are required.");
  });
});
