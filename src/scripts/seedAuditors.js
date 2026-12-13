/**
 * CampusCare — one-off AUDITOR creation (LOCAL REHEARSAL).
 *
 * WHY THIS SCRIPT EXISTS
 *   The application has no auditor creation path at all:
 *     • POST /auth/register hardcodes role "student"
 *     • POST /admins hardcodes role "college_admin"
 *     • POST /users/admin/faculty and /users/faculty hardcode "faculty"
 *     • POST /departments/:id/hod hardcodes "hod"
 *     • POST /students hardcodes "student"
 *     • the AuditLog action enum has no auditor action
 *   So an auditor can only be produced by writing the User document directly.
 *
 * WHAT IT DOES
 *   Creates exactly one auditor per college in the rehearsal database using the
 *   existing schema and the existing bcrypt helper (hashPassword, cost 12).
 *   Idempotent: an account that already exists is left untouched.
 *
 * KNOWN AND ACCEPTED LIMITATIONS
 *   • Bypasses the HTTP workflow (no authenticateUser / authorizeRoles / CSRF).
 *   • Produces NO auditor-creation audit event — the enum has no such action and
 *     adding one would be a new application feature.
 *   • Sets isEmailVerified: true directly, because no OTP can ever reach a
 *     .test inbox. This is a field value, not a new feature.
 *
 * The account shape satisfies RBAC + tenant isolation:
 *   role "auditor" · status "active" · isDeleted false · collegeId set
 *   → authenticateUser accepts it, requireCollegeTenant scopes it to its college,
 *     GET /api/audit allows ("college_admin", "auditor").
 *
 * Run (from backend/):
 *   $env:SEED_PASSWORD = "<common password>"
 *   $env:SEED_EMAIL_SUPPRESS = "true"
 *   node --import ./src/scripts/seedEmailSuppress.mjs ./src/scripts/seedAuditors.js
 */

import { hashPassword } from "../modules/auth/password.utils.js";
import User from "../modules/users/user.model.js";
import College from "../modules/colleges/college.model.js";
import {
  assertSeedingEnvironment,
  closeRehearsal,
  connectRehearsal,
} from "./rehearsalGuard.js";

const domainOf = (college) => {
  const email = typeof college.email === "string" ? college.email.trim().toLowerCase() : "";
  if (email.includes("@")) return email.split("@")[1];
  return `${college.code.toLowerCase()}.campuscare.test`;
};

const main = async () => {
  const password = assertSeedingEnvironment();

  await connectRehearsal();

  const colleges = await College.find({}).sort({ code: 1 });
  if (colleges.length !== 2) {
    console.error(`REFUSED: expected exactly 2 colleges in the rehearsal database, found ${colleges.length}. Run rehearsalSeed.js first.`);
    await closeRehearsal();
    process.exit(1);
  }

  console.log("[auditors] NOTE: direct document write — no HTTP workflow, no audit event.");
  console.log("[auditors] the AuditLog enum has no auditor action; nothing is fabricated in its place.\n");

  const passwordHash = await hashPassword(password);
  const created = [];

  for (const college of colleges) {
    const domain = domainOf(college);
    const email = `auditor@${domain}`;

    const existing = await User.findOne({ email });
    if (existing) {
      console.log(`[auditors] exists  ${email}  role=${existing.role} college=${college.code}`);
      continue;
    }

    const auditor = await User.create({
      name: `Internal Auditor ${college.code}`,
      email,
      passwordHash,
      role: "auditor",
      collegeId: college._id,
      status: "active",
      isEmailVerified: true,
    });

    created.push({ email: auditor.email, college: college.code, id: auditor._id.toString() });
    console.log(`[auditors] created ${email}  role=${auditor.role} college=${college.code} status=${auditor.status}`);
  }

  const total = await User.countDocuments({ role: "auditor" });
  console.log(`\n[auditors] created this run: ${created.length} | auditors in database: ${total}`);
  console.log("[auditors] password value was never logged or stored in plaintext.");

  await closeRehearsal();
  console.log("Auditor creation complete.");
};

main().catch(async (error) => {
  console.error("\nAUDITOR CREATION FAILED:", error.message);
  try {
    await closeRehearsal();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
