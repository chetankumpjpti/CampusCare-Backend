/**
 * CampusCare AI — Demo Seed Script
 *
 * Creates a complete demo dataset for evaluating CampusCare AI features.
 *
 * Safety rules enforced at runtime:
 *   • Requires DEMO_SEED_ENABLED=true in the environment.
 *   • Refuses to run when NODE_ENV=production.
 *   • Never deletes or modifies existing non-demo records.
 *   • Fully idempotent: safe to run multiple times.
 *
 * Usage:
 *   DEMO_SEED_ENABLED=true node src/seeders/demoSeed.js
 *
 * Password:
 *   Set DEMO_PASSWORD in .env (min 8 chars).
 *   Dev fallback if unset: CampusCare@Demo1
 *   The fallback is blocked in production.
 *
 * Demo accounts created (all @demo.campuscare.test):
 *   college_admin  admin@demo.campuscare.test
 *   hod            hod.cs@demo.campuscare.test
 *   hod            hod.it@demo.campuscare.test
 *   faculty        faculty.cs@demo.campuscare.test
 *   faculty        faculty.it@demo.campuscare.test
 *   student        student1@demo.campuscare.test
 *   student        student2@demo.campuscare.test
 *   auditor        auditor@demo.campuscare.test
 */

import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../config/db.js";
import { hashPassword } from "../modules/auth/password.utils.js";
import College from "../modules/colleges/college.model.js";
import Department from "../modules/departments/department.model.js";
import User from "../modules/users/user.model.js";
import Complaint from "../modules/complaints/complaint.model.js";
import Notice from "../modules/notices/notice.model.js";
import AuditLog from "../modules/audit/audit.model.js";

// ── Guards ────────────────────────────────────────────────────────────────────

if (process.env.NODE_ENV === "production") {
  console.error("ERROR: Demo seed refused — NODE_ENV is production.");
  process.exit(1);
}

if (process.env.DEMO_SEED_ENABLED !== "true") {
  console.error(
    "ERROR: Demo seed refused — set DEMO_SEED_ENABLED=true to run this script."
  );
  process.exit(1);
}

// ── Password ──────────────────────────────────────────────────────────────────

const DEV_FALLBACK_PASSWORD = "CampusCare@Demo1";

const rawPassword =
  process.env.DEMO_PASSWORD && process.env.DEMO_PASSWORD.trim().length >= 8
    ? process.env.DEMO_PASSWORD.trim()
    : DEV_FALLBACK_PASSWORD;

if (rawPassword === DEV_FALLBACK_PASSWORD) {
  console.warn(
    "WARN: Using development fallback password. Set DEMO_PASSWORD in .env to override."
  );
}

// ── Demo identifiers (stable — used for idempotency checks) ──────────────────

const DEMO_COLLEGE_CODE = "DEMO01";

const DEMO_DEPT_CODES = {
  cs: "DMCS",
  it: "DMIT",
};

const DEMO_EMAILS = {
  admin:     "admin@demo.campuscare.test",
  hodCs:     "hod.cs@demo.campuscare.test",
  hodIt:     "hod.it@demo.campuscare.test",
  facultyCs: "faculty.cs@demo.campuscare.test",
  facultyIt: "faculty.it@demo.campuscare.test",
  student1:  "student1@demo.campuscare.test",
  student2:  "student2@demo.campuscare.test",
  auditor:   "auditor@demo.campuscare.test",
};

// ── Helpers ───────────────────────────────────────────────────────────────────

const log = (msg) => console.log(`[demo-seed] ${msg}`);

/**
 * Find or create a user. Never modifies an existing user.
 * Returns { user, created: boolean }
 */
async function findOrCreateUser(doc) {
  const existing = await User.findOne({ email: doc.email });
  if (existing) {
    return { user: existing, created: false };
  }
  const passwordHash = await hashPassword(rawPassword);
  const user = await User.create({ ...doc, passwordHash, isEmailVerified: true });
  return { user, created: true };
}

/**
 * Find or create a complaint. Idempotency key: title + studentId.
 * Returns { complaint, created: boolean }
 */
async function findOrCreateComplaint(doc) {
  const existing = await Complaint.findOne({
    title: doc.title,
    studentId: doc.studentId,
  });
  if (existing) return { complaint: existing, created: false };
  const complaint = await Complaint.create(doc);
  return { complaint, created: true };
}

/**
 * Find or create a notice. Idempotency key: title + collegeId.
 */
async function findOrCreateNotice(doc) {
  const existing = await Notice.findOne({
    title: doc.title,
    collegeId: doc.collegeId,
  });
  if (existing) return { notice: existing, created: false };
  const notice = await Notice.create(doc);
  return { notice, created: true };
}

// ── Main seed function ────────────────────────────────────────────────────────

const seed = async () => {
  await connectDB();
  log("Connected to database.");
  log(`Password for all demo accounts: ${rawPassword}`);

  // ── 1. Demo College ──────────────────────────────────────────────────────

  let college = await College.findOne({ code: DEMO_COLLEGE_CODE });
  if (!college) {
    college = await College.create({
      name: "CampusCare Demo University",
      code: DEMO_COLLEGE_CODE,
      email: "info@demo.campuscare.test",
      phone: "+91-9000000001",
      address: "123 Demo Street, Demo City, India 400001",
      status: "active",
    });
    log(`College created: ${college.name} (${college.code})`);
  } else {
    log(`College exists: ${college.name}`);
  }

  // ── 2. Departments ───────────────────────────────────────────────────────

  const deptDefinitions = [
    {
      name: "Computer Science",
      code: DEMO_DEPT_CODES.cs,
      description: "CS and software engineering programmes",
    },
    {
      name: "Information Technology",
      code: DEMO_DEPT_CODES.it,
      description: "IT infrastructure and application programmes",
    },
  ];

  const depts = {};

  for (const def of deptDefinitions) {
    let dept = await Department.findOne({
      collegeId: college._id,
      code: def.code,
    });
    if (!dept) {
      dept = await Department.create({
        name: def.name,
        code: def.code,
        description: def.description,
        collegeId: college._id,
        status: "active",
      });
      log(`Department created: ${dept.name} (${dept.code})`);
    } else {
      log(`Department exists: ${dept.name}`);
    }
    depts[def.code] = dept;
  }

  const deptCs = depts[DEMO_DEPT_CODES.cs];
  const deptIt = depts[DEMO_DEPT_CODES.it];

  // ── 3. Users ─────────────────────────────────────────────────────────────

  // College Admin
  const { user: admin, created: adminCreated } = await findOrCreateUser({
    name: "Demo Admin",
    email: DEMO_EMAILS.admin,
    role: "college_admin",
    collegeId: college._id,
    status: "active",
  });
  log(
    adminCreated
      ? `User created: ${admin.name} (college_admin)`
      : `User exists: ${admin.name}`
  );

  // HOD — Computer Science
  const { user: hodCs, created: hodCsCreated } = await findOrCreateUser({
    name: "Dr. Priya Sharma",
    email: DEMO_EMAILS.hodCs,
    role: "hod",
    collegeId: college._id,
    departmentId: deptCs._id,
    status: "active",
  });
  log(
    hodCsCreated
      ? `User created: ${hodCs.name} (hod, CS)`
      : `User exists: ${hodCs.name}`
  );

  // HOD — Information Technology
  const { user: hodIt, created: hodItCreated } = await findOrCreateUser({
    name: "Dr. Rajan Mehta",
    email: DEMO_EMAILS.hodIt,
    role: "hod",
    collegeId: college._id,
    departmentId: deptIt._id,
    status: "active",
  });
  log(
    hodItCreated
      ? `User created: ${hodIt.name} (hod, IT)`
      : `User exists: ${hodIt.name}`
  );

  // Faculty — Computer Science
  const { user: facultyCs, created: facCsCreated } = await findOrCreateUser({
    name: "Prof. Amit Verma",
    email: DEMO_EMAILS.facultyCs,
    role: "faculty",
    collegeId: college._id,
    departmentId: deptCs._id,
    status: "active",
  });
  log(
    facCsCreated
      ? `User created: ${facultyCs.name} (faculty, CS)`
      : `User exists: ${facultyCs.name}`
  );

  // Faculty — Information Technology
  const { user: facultyIt, created: facItCreated } = await findOrCreateUser({
    name: "Prof. Neha Joshi",
    email: DEMO_EMAILS.facultyIt,
    role: "faculty",
    collegeId: college._id,
    departmentId: deptIt._id,
    status: "active",
  });
  log(
    facItCreated
      ? `User created: ${facultyIt.name} (faculty, IT)`
      : `User exists: ${facultyIt.name}`
  );

  // Student 1
  const { user: student1, created: stu1Created } = await findOrCreateUser({
    name: "Rahul Patel",
    email: DEMO_EMAILS.student1,
    role: "student",
    collegeId: college._id,
    departmentId: deptCs._id,
    status: "active",
  });
  log(
    stu1Created
      ? `User created: ${student1.name} (student, CS)`
      : `User exists: ${student1.name}`
  );

  // Student 2
  const { user: student2, created: stu2Created } = await findOrCreateUser({
    name: "Priya Nair",
    email: DEMO_EMAILS.student2,
    role: "student",
    collegeId: college._id,
    departmentId: deptIt._id,
    status: "active",
  });
  log(
    stu2Created
      ? `User created: ${student2.name} (student, IT)`
      : `User exists: ${student2.name}`
  );

  // Auditor
  const { user: auditor, created: audCreated } = await findOrCreateUser({
    name: "Demo Auditor",
    email: DEMO_EMAILS.auditor,
    role: "auditor",
    collegeId: college._id,
    status: "active",
  });
  log(
    audCreated
      ? `User created: ${auditor.name} (auditor)`
      : `User exists: ${auditor.name}`
  );

  // ── 4. Assign HODs to their departments (idempotent) ─────────────────────

  if (!deptCs.hodId || deptCs.hodId.toString() !== hodCs._id.toString()) {
    await Department.updateOne({ _id: deptCs._id }, { $set: { hodId: hodCs._id } });
    log("HOD assigned to Computer Science department");
  }
  if (!deptIt.hodId || deptIt.hodId.toString() !== hodIt._id.toString()) {
    await Department.updateOne({ _id: deptIt._id }, { $set: { hodId: hodIt._id } });
    log("HOD assigned to Information Technology department");
  }

  // ── 5. Sample Complaints ─────────────────────────────────────────────────

  const complaintDefs = [
    {
      title: "Classroom projector not working in Room 101",
      description:
        "The projector in Room 101 has not been working for 3 days. It fails to display anything when connected to a laptop. It is affecting our practical sessions.",
      category: "classroom",
      priority: "high",
      status: "pending",
      studentId: student1._id,
      collegeId: college._id,
      departmentId: deptCs._id,
    },
    {
      title: "Library air conditioning unit broken",
      description:
        "The AC unit on the second floor of the library is completely broken. The heat is making it very difficult to study during afternoon sessions.",
      category: "library",
      priority: "medium",
      status: "in_progress",
      studentId: student1._id,
      collegeId: college._id,
      departmentId: deptCs._id,
      assignedTo: facultyCs._id,
      assignedBy: admin._id,
      assignedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    },
    {
      title: "Water cooler on first floor not dispensing water",
      description:
        "The water cooler near the main entrance has stopped working completely. Students are unable to get drinking water between classes.",
      category: "water",
      priority: "urgent",
      status: "resolved",
      studentId: student2._id,
      collegeId: college._id,
      departmentId: deptIt._id,
      assignedTo: facultyIt._id,
      assignedBy: admin._id,
      assignedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      resolutionRemarks:
        "The water cooler has been serviced and is now fully operational. The motor was replaced.",
    },
    {
      title: "Washroom lights not working in Block B",
      description:
        "All lights in the student washroom in Block B ground floor are non-functional. This is a safety concern.",
      category: "washroom",
      priority: "high",
      status: "pending",
      studentId: student2._id,
      collegeId: college._id,
      departmentId: deptIt._id,
    },
    {
      title: "Electricity fluctuation in IT Lab 2",
      description:
        "We have been experiencing frequent power fluctuations in IT Lab 2 which causes the computers to restart unexpectedly. Important work is being lost.",
      category: "electricity",
      priority: "urgent",
      status: "in_progress",
      studentId: student1._id,
      collegeId: college._id,
      departmentId: deptCs._id,
      assignedTo: facultyCs._id,
      assignedBy: hodCs._id,
      assignedAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    },
    {
      title: "Hostel common room TV remote missing",
      description:
        "The TV remote in the hostel common room has been missing for a week. We cannot use the TV for group study sessions.",
      category: "hostel",
      priority: "low",
      status: "pending",
      studentId: student2._id,
      collegeId: college._id,
      departmentId: deptIt._id,
    },
  ];

  let complaintsCreated = 0;

  for (const def of complaintDefs) {
    const { created } = await findOrCreateComplaint(def);
    if (created) complaintsCreated++;
  }

  log(
    `Complaints: ${complaintsCreated} created, ${
      complaintDefs.length - complaintsCreated
    } already existed`
  );

  // ── 6. Sample Notices ────────────────────────────────────────────────────

  const noticeDefs = [
    {
      title: "End Semester Examination Schedule 2026",
      content:
        "The end semester examinations for all departments will commence from January 10, 2027. The detailed timetable will be uploaded to the student portal by December 20, 2026. All students must collect their hall tickets from the examination cell by January 5, 2027.",
      category: "examination",
      targetAudience: ["student", "faculty"],
      departmentIds: [],
      status: "published",
      authorId: admin._id,
      collegeId: college._id,
      publishedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    },
    {
      title: "Annual Technical Fest 2026 — Participation Open",
      content:
        "CampusCare Demo University is proud to announce TechFest 2026, our annual technical festival scheduled for December 28–30, 2026. Students can register individually or in teams for hackathons, project exhibitions and workshops. Registration closes December 20, 2026.",
      category: "event",
      targetAudience: ["student"],
      departmentIds: [],
      status: "published",
      authorId: admin._id,
      collegeId: college._id,
      publishedAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    },
    {
      title: "Winter Break Holiday Notice",
      content:
        "The college will remain closed from December 24, 2026 to January 1, 2027 for the winter break. All academic activities will resume from January 2, 2027.",
      category: "holiday",
      targetAudience: ["student", "faculty", "hod", "college_admin"],
      departmentIds: [],
      status: "published",
      authorId: admin._id,
      collegeId: college._id,
      publishedAt: new Date(),
    },
    {
      title: "CS Department — Assignment Submission Deadline",
      content:
        "All Computer Science students must submit their Data Structures and Algorithms assignments by December 15, 2026. Late submissions will not be accepted. Submit via the student portal.",
      category: "academic",
      targetAudience: ["student"],
      departmentIds: [deptCs._id],
      status: "published",
      authorId: hodCs._id,
      collegeId: college._id,
      publishedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    },
    {
      title: "Library Timing Change — Effective December 15",
      content:
        "With effect from December 15, 2026, the library will be open from 8:00 AM to 10:00 PM on weekdays and from 9:00 AM to 6:00 PM on weekends.",
      category: "general",
      targetAudience: ["student", "faculty"],
      departmentIds: [],
      status: "draft",
      authorId: admin._id,
      collegeId: college._id,
    },
  ];

  let noticesCreated = 0;

  for (const def of noticeDefs) {
    const { created } = await findOrCreateNotice(def);
    if (created) noticesCreated++;
  }

  log(
    `Notices: ${noticesCreated} created, ${
      noticeDefs.length - noticesCreated
    } already existed`
  );

  // ── 7. Audit Log entries ─────────────────────────────────────────────────
  // Insert only if no audit logs already exist for this demo college.

  const existingAuditCount = await AuditLog.countDocuments({
    collegeId: college._id,
  });

  if (existingAuditCount === 0) {
    const refetchComplaints = await Complaint.find({
      collegeId: college._id,
    }).limit(3);

    const auditDocs = [
      {
        actorId: admin._id,
        actorName: admin.name,
        actorRole: "college_admin",
        action: "department.create",
        targetType: "department",
        targetId: deptCs._id,
        targetName: deptCs.name,
        description: `Department created with code ${deptCs.code}`,
        metadata: { code: deptCs.code },
        collegeId: college._id,
        ipAddress: "127.0.0.1",
        userAgent: "demo-seed-script/1.0",
      },
      {
        actorId: admin._id,
        actorName: admin.name,
        actorRole: "college_admin",
        action: "department.create",
        targetType: "department",
        targetId: deptIt._id,
        targetName: deptIt.name,
        description: `Department created with code ${deptIt.code}`,
        metadata: { code: deptIt.code },
        collegeId: college._id,
        ipAddress: "127.0.0.1",
        userAgent: "demo-seed-script/1.0",
      },
      {
        actorId: admin._id,
        actorName: admin.name,
        actorRole: "college_admin",
        action: "department.hod_assign",
        targetType: "department",
        targetId: deptCs._id,
        targetName: deptCs.name,
        description: `HOD ${hodCs.name} assigned to department`,
        metadata: { hodId: hodCs._id, hodName: hodCs.name },
        collegeId: college._id,
        ipAddress: "127.0.0.1",
        userAgent: "demo-seed-script/1.0",
      },
      {
        actorId: admin._id,
        actorName: admin.name,
        actorRole: "college_admin",
        action: "faculty.create",
        targetType: "faculty",
        targetId: facultyCs._id,
        targetName: facultyCs.name,
        description: `Faculty created in department ${deptCs.name}`,
        metadata: { departmentId: deptCs._id },
        collegeId: college._id,
        ipAddress: "127.0.0.1",
        userAgent: "demo-seed-script/1.0",
      },
      ...(refetchComplaints[0]
        ? [
            {
              actorId: student1._id,
              actorName: student1.name,
              actorRole: "student",
              action: "complaint.create",
              targetType: "complaint",
              targetId: refetchComplaints[0]._id,
              targetName: refetchComplaints[0].title,
              description: "New complaint submitted",
              metadata: { category: refetchComplaints[0].category },
              collegeId: college._id,
              ipAddress: "127.0.0.1",
              userAgent: "demo-seed-script/1.0",
            },
          ]
        : []),
      ...(refetchComplaints[1]
        ? [
            {
              actorId: admin._id,
              actorName: admin.name,
              actorRole: "college_admin",
              action: "complaint.assign",
              targetType: "complaint",
              targetId: refetchComplaints[1]._id,
              targetName: refetchComplaints[1].title,
              description: `Complaint assigned to faculty ${facultyCs.name}`,
              metadata: {
                facultyId: facultyCs._id,
                facultyName: facultyCs.name,
                previousAssigneeId: null,
              },
              collegeId: college._id,
              ipAddress: "127.0.0.1",
              userAgent: "demo-seed-script/1.0",
            },
          ]
        : []),
    ];

    await AuditLog.insertMany(auditDocs);
    log(`Audit logs: ${auditDocs.length} demo entries inserted`);
  } else {
    log(
      `Audit logs: ${existingAuditCount} already exist for this college — skipped`
    );
  }

  // ── 8. Summary ───────────────────────────────────────────────────────────

  const counts = {
    complaints: await Complaint.countDocuments({ collegeId: college._id }),
    notices:    await Notice.countDocuments({ collegeId: college._id }),
    users:      await User.countDocuments({ collegeId: college._id, isDeleted: false }),
    auditLogs:  await AuditLog.countDocuments({ collegeId: college._id }),
  };

  log("─────────────────────────────────────────────");
  log("Demo seed complete.");
  log(`College:    ${college.name}  (code: ${college.code})`);
  log(`Users:      ${counts.users} (admin, 2 HOD, 2 faculty, 2 student, 1 auditor)`);
  log(`Complaints: ${counts.complaints}`);
  log(`Notices:    ${counts.notices}`);
  log(`Audit logs: ${counts.auditLogs}`);
  log("─────────────────────────────────────────────");
  log("Demo login credentials (password: same for all):");
  log(`  Password: ${rawPassword}`);
  log("  Roles:");
  log(`    college_admin — ${DEMO_EMAILS.admin}`);
  log(`    hod (CS)      — ${DEMO_EMAILS.hodCs}`);
  log(`    hod (IT)      — ${DEMO_EMAILS.hodIt}`);
  log(`    faculty (CS)  — ${DEMO_EMAILS.facultyCs}`);
  log(`    faculty (IT)  — ${DEMO_EMAILS.facultyIt}`);
  log(`    student (CS)  — ${DEMO_EMAILS.student1}`);
  log(`    student (IT)  — ${DEMO_EMAILS.student2}`);
  log(`    auditor       — ${DEMO_EMAILS.auditor}`);

  await mongoose.disconnect();
  log("Database connection closed.");
  process.exit(0);
};

seed().catch((err) => {
  console.error("[demo-seed] Unexpected error:", err.message);
  mongoose.disconnect().finally(() => process.exit(1));
});
