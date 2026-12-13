// Forgot / reset password: anti-enumeration response, single-use token,
// weak-password rejection and the password actually changing. The reset token
// is read from the mocked email, never from an API response.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "@jest/globals";
import request from "supertest";

import User from "../src/modules/users/user.model.js";
import { resetTestDb, startTestDb, stopTestDb } from "./setup/db.js";
import {
  bootApp,
  emailOutbox,
  latestResetToken,
  resetOutbox,
} from "./setup/harness.js";
import {
  createCollege,
  createUser,
  login,
  TEST_PASSWORD,
} from "./setup/factories.js";

let app;
let dbContext;

const GENERIC_MESSAGE =
  "If an account exists with that email, we have sent password reset instructions.";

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

describe("Forgot / reset password", () => {
  test("gives the same generic answer for unknown and known emails, but only emails a token for a real account", async () => {
    const college = await createCollege();
    const email = "reset.flow@test.local";

    await createUser({
      role: "student",
      collegeId: college._id,
      email,
      isEmailVerified: true,
    });

    const unknown = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: "reset.unknown@test.local" });

    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual({ success: true, message: GENERIC_MESSAGE });
    expect(emailOutbox.passwordReset).toHaveLength(0);

    const known = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email });

    expect(known.status).toBe(200);
    expect(known.body).toEqual({ success: true, message: GENERIC_MESSAGE });

    const token = latestResetToken(email);
    expect(token).toMatch(/^[a-f0-9]{64}$/i);
    expect(JSON.stringify(known.body)).not.toContain(token);
    expect(emailOutbox.passwordReset).toHaveLength(1);
  });

  test("rejects malformed emails before any lookup", async () => {
    const response = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: "not-an-email" });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Please provide a valid email address.");
  });

  test("reset rejects a weak password, an invalid token and then consumes a valid token once", async () => {
    const college = await createCollege();
    const email = "reset.token@test.local";
    const newPassword = "BrandNewPass!2026";

    await createUser({
      role: "student",
      collegeId: college._id,
      email,
      isEmailVerified: true,
    });

    await request(app).post("/api/auth/forgot-password").send({ email });
    const token = latestResetToken(email);

    const weak = await request(app)
      .post("/api/auth/reset-password")
      .send({ token, password: "short" });

    expect(weak.status).toBe(400);
    expect(weak.body.code).toBe("WEAK_PASSWORD");

    const invalidToken = await request(app)
      .post("/api/auth/reset-password")
      .send({ token: "obviously-not-a-real-token", password: newPassword });

    expect(invalidToken.status).toBe(400);
    expect(invalidToken.body.message).toMatch(/invalid or has expired/i);

    const success = await request(app)
      .post("/api/auth/reset-password")
      .send({ token, password: newPassword });

    expect(success.status).toBe(200);
    expect(success.body.success).toBe(true);
    expect(JSON.stringify(success.body)).not.toContain(token);

    // Single use: replaying the same token fails.
    const replay = await request(app)
      .post("/api/auth/reset-password")
      .send({ token, password: "AnotherPass!2026" });

    expect(replay.status).toBe(400);
    expect(replay.body.message).toMatch(/invalid or has expired/i);

    const stored = await User.findOne({ email }).select(
      "+passwordResetTokenHash +passwordResetExpiresAt"
    );

    expect(stored.passwordResetTokenHash).toBeNull();
    expect(stored.passwordResetExpiresAt).toBeNull();
  });

  test("the old password stops working and the new one signs in", async () => {
    const college = await createCollege();
    const email = "reset.signin@test.local";
    const newPassword = "AfterReset!2026";

    await createUser({
      role: "student",
      collegeId: college._id,
      email,
      isEmailVerified: true,
    });

    await request(app).post("/api/auth/forgot-password").send({ email });
    const token = latestResetToken(email);

    const reset = await request(app)
      .post("/api/auth/reset-password")
      .send({ token, password: newPassword });

    expect(reset.status).toBe(200);

    const oldLogin = await login(app, email, TEST_PASSWORD);
    expect(oldLogin.res.status).toBe(401);

    const newLogin = await login(app, email, newPassword);
    expect(newLogin.res.status).toBe(200);
    expect(newLogin.res.body.user.email).toBe(email);
  });
});
