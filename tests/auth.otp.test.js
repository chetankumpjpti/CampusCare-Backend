// Student email OTP: registration email, successful verification and the
// five-attempt budget that disables a code. Email delivery is fully mocked;
// the OTP plaintext is read from the captured outbound message.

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
  latestVerificationOtp,
  resetOutbox,
} from "./setup/harness.js";
import {
  createCollege,
  csrfTokenFor,
  login,
  registerStudent,
} from "./setup/factories.js";

let app;
let dbContext;

const registerAndStartVerification = async (college, email) => {
  const registration = await registerStudent(app, {
    collegeId: college._id,
    email,
  });

  expect(registration.status).toBe(201);
  expect(registration.body.emailSent).toBe(true);

  const otp = latestVerificationOtp(email);

  // Login with correct credentials on an unverified student issues only the
  // pending verification cookie; that agent can reach the OTP endpoints.
  const { agent, res } = await login(app, email);
  expect(res.status).toBe(403);
  expect(res.body.code).toBe("EMAIL_NOT_VERIFIED");

  const csrfToken = await csrfTokenFor(agent);

  return { registration, otp, agent, csrfToken };
};

const verifyOtp = (agent, csrfToken, otp) =>
  agent
    .post("/api/auth/verify-email")
    .set("x-csrf-token", csrfToken)
    .send({ otp });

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

describe("Student email OTP verification", () => {
  test("registration emails a 6-digit OTP and the code verifies the account", async () => {
    const college = await createCollege();
    const email = "otp.success@test.local";

    const { otp, agent, csrfToken } = await registerAndStartVerification(
      college,
      email
    );

    expect(otp).toMatch(/^\d{6}$/);
    expect(emailOutbox.verification).toHaveLength(1);
    expect(emailOutbox.verification[0]).toMatchObject({ email });

    const verification = await verifyOtp(agent, csrfToken, otp);

    expect(verification.status).toBe(200);
    expect(verification.body).toMatchObject({
      success: true,
      isEmailVerified: true,
    });

    const stored = await User.findOne({ email }).select(
      "+emailVerificationOtpHash +emailVerificationOtpAttempts"
    );

    expect(stored.isEmailVerified).toBe(true);
    expect(stored.emailVerificationOtpHash).toBeNull();
    expect(stored.emailVerificationOtpAttempts).toBe(0);

    // Only now does a normal session become available.
    const relogin = await agent
      .post("/api/auth/login")
      .send({ email, password: "CampusTest!2026" });

    expect(relogin.status).toBe(200);
    expect(relogin.body.user.isEmailVerified).toBe(true);
  });

  test("disables the OTP after five incorrect attempts", async () => {
    const college = await createCollege();
    const email = "otp.attempts@test.local";

    const { otp, agent, csrfToken } = await registerAndStartVerification(
      college,
      email
    );

    const wrongOtp = otp === "000000" ? "111111" : "000000";

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await verifyOtp(agent, csrfToken, wrongOtp);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe("OTP_INCORRECT");
      expect(response.body.remainingAttempts).toBe(4 - attempt);
    }

    // The fifth failure spends the budget and disables the code.
    const exhausted = await verifyOtp(agent, csrfToken, wrongOtp);
    expect(exhausted.status).toBe(429);
    expect(exhausted.body.code).toBe("OTP_ATTEMPTS_EXCEEDED");

    // The disabled code cannot be used afterwards, not even with the real OTP.
    const afterDisable = await verifyOtp(agent, csrfToken, wrongOtp);
    expect(afterDisable.status).toBe(400);
    expect(afterDisable.body.code).toBe("OTP_NOT_ACTIVE");

    const correctAfterDisable = await verifyOtp(agent, csrfToken, otp);
    expect(correctAfterDisable.status).toBe(400);
    expect(correctAfterDisable.body.code).toBe("OTP_NOT_ACTIVE");

    const stored = await User.findOne({ email }).select(
      "+emailVerificationOtpHash +emailVerificationOtpExpiresAt +emailVerificationOtpAttempts"
    );

    expect(stored.isEmailVerified).toBe(false);
    expect(stored.emailVerificationOtpHash).toBeNull();
    expect(stored.emailVerificationOtpExpiresAt).toBeNull();
    expect(stored.emailVerificationOtpAttempts).toBe(5);
  });

  test("rejects a malformed OTP without spending an attempt", async () => {
    const college = await createCollege();
    const email = "otp.malformed@test.local";

    const { agent, csrfToken } = await registerAndStartVerification(
      college,
      email
    );

    const response = await verifyOtp(agent, csrfToken, "12ab");

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Please provide a valid 6-digit OTP.");

    const stored = await User.findOne({ email }).select(
      "+emailVerificationOtpAttempts"
    );

    expect(stored.emailVerificationOtpAttempts).toBe(0);
    expect(stored.isEmailVerified).toBe(false);
  });

  test("requires a pending verification session to reach the OTP endpoint", async () => {
    const response = await request(app)
      .post("/api/auth/verify-email")
      .send({ otp: "123456" });

    expect(response.status).toBe(401);
  });
});
