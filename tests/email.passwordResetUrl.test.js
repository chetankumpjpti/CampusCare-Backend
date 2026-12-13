// Password-reset link origin handling (P0).
//
// FRONTEND_URL doubles as the CORS allowlist and may contain several
// comma-separated origins. A reset link must use exactly one of them, and a
// configuration without any usable origin must fail loudly instead of producing
// a link nobody can open.
//
// Only the pure URL helpers are imported here: the nodemailer-backed module is
// deliberately not loaded, so no test in this file can open an SMTP connection.

import { afterAll, describe, expect, test } from "@jest/globals";

import {
  parseConfiguredOrigins,
  resolveFrontendOrigin,
  selectFrontendOrigin,
} from "../src/utils/frontendOrigin.utils.js";
import { buildPasswordResetLink } from "../src/utils/passwordResetLink.utils.js";

// Same shape as the token the API generates: 64 lowercase hex characters.
const TOKEN = "0123456789abcdef".repeat(4);

const originalFrontendUrl = process.env.FRONTEND_URL;

afterAll(() => {
  if (originalFrontendUrl === undefined) {
    delete process.env.FRONTEND_URL;
  } else {
    process.env.FRONTEND_URL = originalFrontendUrl;
  }
});

describe("parseConfiguredOrigins", () => {
  test("splits a comma-separated allowlist, trims and strips trailing slashes", () => {
    expect(
      parseConfiguredOrigins(" https://a.example/ ,\n  https://b.example/  ")
    ).toEqual(["https://a.example", "https://b.example"]);
  });

  test("drops empty entries and tolerates a missing value", () => {
    expect(parseConfiguredOrigins(", ,")).toEqual([]);
    expect(parseConfiguredOrigins(undefined)).toEqual([]);
  });
});

describe("selectFrontendOrigin", () => {
  test("uses a single configured origin", () => {
    expect(selectFrontendOrigin("https://campus.example")).toBe(
      "https://campus.example"
    );
    expect(selectFrontendOrigin("https://campus.example/")).toBe(
      "https://campus.example"
    );
  });

  test("uses exactly one origin from a comma-separated list", () => {
    expect(
      selectFrontendOrigin(
        "https://student.example,https://admin.example,https://auditor.example"
      )
    ).toBe("https://student.example");
  });

  test("ignores whitespace around origins", () => {
    expect(
      selectFrontendOrigin(
        "   https://student.example/  ,  https://admin.example  "
      )
    ).toBe("https://student.example");
  });

  test("skips unusable entries and keeps the first valid origin", () => {
    expect(
      selectFrontendOrigin(
        "not-a-url, ftp://files.example , https://real.example"
      )
    ).toBe("https://real.example");
  });

  test("returns null when nothing usable is configured", () => {
    const unusable = [
      "",
      "   ",
      ",",
      "not-a-url",
      "ftp://files.example",
      "javascript:alert(1)",
      "https://user:pass@campus.example",
      "*",
    ];

    for (const value of unusable) {
      expect(selectFrontendOrigin(value)).toBeNull();
    }
  });
});

describe("resolveFrontendOrigin", () => {
  test("returns the selected origin", () => {
    expect(
      resolveFrontendOrigin("https://a.example,https://b.example")
    ).toBe("https://a.example");
  });

  test("fails clearly when no origin is configured", () => {
    expect(() => resolveFrontendOrigin("")).toThrow(
      /FRONTEND_URL must contain at least one valid http\(s\) frontend origin/
    );
    expect(() =>
      resolveFrontendOrigin("   ", { allowLocalFallback: false })
    ).toThrow(/FRONTEND_URL/);
  });

  test("falls back to localhost only for a blank value outside production", () => {
    expect(resolveFrontendOrigin("", { allowLocalFallback: true })).toBe(
      "http://localhost:3000"
    );
  });

  test("a malformed configuration is rejected even with the fallback enabled", () => {
    expect(() =>
      resolveFrontendOrigin("not-a-url", { allowLocalFallback: true })
    ).toThrow(/FRONTEND_URL/);
  });
});

describe("buildPasswordResetLink", () => {
  test("uses a single configured origin verbatim", () => {
    expect(buildPasswordResetLink(TOKEN, "https://campus.example")).toBe(
      `https://campus.example/reset-password?token=${TOKEN}`
    );
  });

  test("uses exactly one origin from a comma-separated list and keeps the token", () => {
    const link = buildPasswordResetLink(
      TOKEN,
      " https://student.example/ , https://admin.example "
    );

    expect(link).toBe(`https://student.example/reset-password?token=${TOKEN}`);

    const url = new URL(link);

    expect(url.origin).toBe("https://student.example");
    expect(url.pathname).toBe("/reset-password");
    expect(url.searchParams.get("token")).toBe(TOKEN);
    expect(link).not.toContain(",");
    expect(link.match(/https?:\/\//g)).toHaveLength(1);
  });

  test("defaults to FRONTEND_URL, still using a single origin", () => {
    process.env.FRONTEND_URL =
      "https://student.example,https://admin.example";

    const url = new URL(buildPasswordResetLink(TOKEN));

    expect(url.origin).toBe("https://student.example");
    expect(url.searchParams.get("token")).toBe(TOKEN);
  });

  test("refuses to build a link when no usable origin is configured", () => {
    expect(() =>
      buildPasswordResetLink(TOKEN, "", { allowLocalFallback: false })
    ).toThrow(/password reset link/);
    expect(() =>
      buildPasswordResetLink(TOKEN, "broken-entry,,not-a-url")
    ).toThrow(/FRONTEND_URL/);
  });
});
