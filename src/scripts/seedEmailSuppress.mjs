/**
 * Seeding-only SMTP suppression preload.
 *
 *   SEED_EMAIL_SUPPRESS=true node --import ./src/scripts/seedEmailSuppress.mjs src/server.js
 *
 * Why a preload instead of an edit to email.utils.js:
 *   • Zero application code changes — `src/utils/email.utils.js` and every caller
 *     stay byte-identical, so production email behaviour cannot regress.
 *   • Process-scoped — the guard exists only in the process launched with the flag.
 *     The deployed backend is never started with this flag, so it is unaffected.
 *   • Fail-closed — if the patch cannot be applied the process refuses to start
 *     rather than silently running with live SMTP.
 *
 * When SEED_EMAIL_SUPPRESS is not exactly "true" this module does nothing at all.
 *
 * When active it wraps nodemailer's transport factory for this process only: every
 * sendMail() resolves with a stub result and no socket is ever opened, so no mail
 * can leave the machine even if real EMAIL_USER / EMAIL_APP_PASSWORD are present
 * in the environment.
 *
 * Return-value contract, preserved so callers behave normally:
 *   • sendVerificationEmail  → resolves (truthy) instead of throwing  → creation succeeds
 *   • sendComplaintAcknowledgementEmail → resolves truthy            → stays fire-safe
 */

const enabled = process.env.SEED_EMAIL_SUPPRESS === "true";

if (!enabled) {
  if (process.env.SEED_EMAIL_SUPPRESS) {
    console.warn('[seed-email-suppress] flag present but not "true" — preload is inert.');
  }
} else {
  const mod = await import("nodemailer");
  const nodemailer = mod.default ?? mod;

  if (typeof nodemailer.createTransport !== "function") {
    console.error("[seed-email-suppress] REFUSED: nodemailer.createTransport not found.");
    process.exit(1);
  }

  const original = nodemailer.createTransport;

  const patched = function patchedCreateTransport(...args) {
    const transport = original.apply(nodemailer, args);

    // Replace before returning, so no sendMail can ever reach the socket layer.
    transport.sendMail = async (mail) => {
      const to = Array.isArray(mail?.to) ? mail.to.join(",") : String(mail?.to ?? "");
      globalThis.__seedSuppressedMailCount = (globalThis.__seedSuppressedMailCount || 0) + 1;
      console.warn(
        `[seed-email-suppress] blocked mail #${globalThis.__seedSuppressedMailCount} -> ${to} | subject="${mail?.subject ?? ""}"`,
      );
      return {
        accepted: [],
        rejected: [to],
        pending: [],
        suppressed: true,
        messageId: "suppressed-by-seed-guard",
        response: "suppressed-by-seed-guard",
      };
    };

    return transport;
  };

  Object.defineProperty(nodemailer, "createTransport", {
    value: patched,
    writable: true,
    configurable: true,
    enumerable: true,
  });

  console.warn("[seed-email-suppress] ACTIVE — every outbound email is blocked in this process.");
  console.warn("[seed-email-suppress] application code and SMTP configuration are unchanged.");
}
