// Shared test harness: environment pinning, outbound side-effect stubs and
// application loading.
//
// Safety guarantees enforced here, before src/ is imported:
//   - NODE_ENV is always "test" (never "production")
//   - MONGO_URI is deleted, so no code path can pick up the Atlas URI
//   - nodemailer's transport factory is replaced by an in-memory object, so a
//     real SMTP connection cannot be opened even if the module mock below
//     were bypassed
//   - the email and AI modules are replaced with deterministic fakes
//
// All stubs must be installed before the Express app is imported dynamically;
// the test files call bootApp() after starting the database.

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import { jest } from "@jest/globals";

// Pin the environment on import so even a shell-level NODE_ENV (for example
// NODE_ENV=production) can never reach the application or the DB guard.
process.env.NODE_ENV = "test";

const require = createRequire(import.meta.url);
const setupDir = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(setupDir, "../../src");
const srcModuleUrl = (relativePath) =>
  pathToFileURL(path.join(srcRoot, relativePath)).href;

// Structured capture from the module fakes.
export const emailOutbox = {
  verification: [],
  passwordReset: [],
  acknowledgements: [],
};

// Raw messages that reached the transport stub (safety net / fallback capture).
export const rawTransportMessages = [];

export const resetOutbox = () => {
  emailOutbox.verification.length = 0;
  emailOutbox.passwordReset.length = 0;
  emailOutbox.acknowledgements.length = 0;
  rawTransportMessages.length = 0;
};

// --- Transport safety net -------------------------------------------------
// Installed on import, i.e. before any src/ module can create a transporter.
const fakeTransport = {
  sendMail: async (options = {}) => {
    rawTransportMessages.push(options);

    const recipients = Array.isArray(options.to) ? options.to : [options.to];

    return { accepted: recipients.filter(Boolean), rejected: [] };
  },
  verify: async () => true,
  close: () => {},
};

const nodemailer = require("nodemailer");
nodemailer.createTransport = () => fakeTransport;

// --- Module fakes ---------------------------------------------------------
const installEmailMock = () => {
  jest.unstable_mockModule(srcModuleUrl("utils/email.utils.js"), () => ({
    sendVerificationEmail: jest.fn(async (email, name, otp) => {
      emailOutbox.verification.push({ email, name, otp: String(otp) });
      return { accepted: [email], rejected: [] };
    }),
    sendPasswordResetEmail: jest.fn(async (email, name, token) => {
      emailOutbox.passwordReset.push({ email, name, token });
      return { accepted: [email], rejected: [] };
    }),
    sendComplaintAcknowledgementEmail: jest.fn(async (email, name, complaint) => {
      emailOutbox.acknowledgements.push({
        email,
        complaintId: complaint?._id ? String(complaint._id) : "",
      });
      return { accepted: [email], rejected: [] };
    }),
  }));
};

const installAiMock = () => {
  jest.unstable_mockModule(srcModuleUrl("modules/ai/ai.service.js"), () => ({
    generateAIResponse: jest.fn(async () => ({
      response: "Mocked AI response.",
      model: "mock-model",
    })),
  }));

  jest.unstable_mockModule(
    srcModuleUrl("modules/ai/ai.embedding.service.js"),
    () => ({
      generateEmbedding: jest.fn(async () => []),
    })
  );

  jest.unstable_mockModule(
    srcModuleUrl("modules/ai/ai.research.service.js"),
    () => ({
      searchResearchSources: jest.fn(async () => []),
    })
  );
};

let appPromise;

export const bootApp = async () => {
  if (!appPromise) {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "campuscare-test-only-jwt-secret-0123456789";
    process.env.CSRF_SECRET = "campuscare-test-only-csrf-secret-0123456789";
    process.env.FRONTEND_URL = "http://localhost:3000";

    // Point anything AI-related at a closed local port and clear paid keys so
    // an accidental external call fails locally instead of leaving the host.
    process.env.OLLAMA_URL = "http://127.0.0.1:9";
    process.env.TAVILY_API_KEY = "";

    // The test database is the in-memory server started in tests/setup/db.js.
    delete process.env.MONGO_URI;

    installEmailMock();
    installAiMock();

    appPromise = import(srcModuleUrl("app.js")).then((module) => module.default);
  }

  return appPromise;
};

// --- Outbox readers -------------------------------------------------------
const readOtpFromHtml = (html = "") => {
  const match = /letter-spacing: 8px;">\s*(\d{6})\s*</.exec(html);
  return match ? match[1] : null;
};

const readTokenFromHtml = (html = "") => {
  const match = /reset-password\?token=([A-Za-z0-9]+)/.exec(html);
  return match ? match[1] : null;
};

export const latestVerificationOtp = (email) => {
  const captured = emailOutbox.verification
    .filter((entry) => entry.email === email)
    .pop();

  if (captured) return captured.otp;

  const raw = [...rawTransportMessages]
    .reverse()
    .find((message) => message.to === email);

  const extracted = readOtpFromHtml(raw?.html);
  if (!extracted) {
    throw new Error(`No verification OTP was captured for ${email}.`);
  }

  return extracted;
};

export const latestResetToken = (email) => {
  const captured = emailOutbox.passwordReset
    .filter((entry) => entry.email === email)
    .pop();

  if (captured) return captured.token;

  const raw = [...rawTransportMessages]
    .reverse()
    .find((message) => message.to === email);

  const extracted = readTokenFromHtml(raw?.html);
  if (!extracted) {
    throw new Error(`No password reset token was captured for ${email}.`);
  }

  return extracted;
};
