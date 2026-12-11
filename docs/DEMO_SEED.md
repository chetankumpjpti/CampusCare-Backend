# CampusCare AI — Demo Seed Data

This document explains how to seed, use, and verify the demo dataset for
evaluating CampusCare AI with working role-based accounts.

## What the demo seed creates

One demo college with everything linked to it:

| Record | Count | Details |
|---|---|---|
| College | 1 | CampusCare Demo University (code `DEMO01`) |
| Departments | 2 | Computer Science (`DMCS`), Information Technology (`DMIT`) |
| College Admin | 1 | admin@demo.campuscare.test |
| HODs | 2 | one per department |
| Faculty | 2 | one per department |
| Students | 2 | one per department |
| Auditor | 1 | read-only audit log access |
| Complaints | 6 | mixed statuses (pending/in_progress/resolved) and priorities (low→urgent) |
| Notices | 5 | 4 published, 1 draft; examination/event/holiday/academic/general |
| Audit logs | 6 | demo entries for department, faculty, assign, complaint-create actions |

All demo emails use the `@demo.campuscare.test` domain. Every account shares
one password.

## Demo login credentials

| Role | Email |
|---|---|
| College Admin | `admin@demo.campuscare.test` |
| HOD (Computer Science) | `hod.cs@demo.campuscare.test` |
| HOD (Information Technology) | `hod.it@demo.campuscare.test` |
| Faculty (Computer Science) | `faculty.cs@demo.campuscare.test` |
| Faculty (Information Technology) | `faculty.it@demo.campuscare.test` |
| Student (Computer Science) | `student1@demo.campuscare.test` |
| Student (Information Technology) | `student2@demo.campuscare.test` |
| Auditor | `auditor@demo.campuscare.test` |

## Password configuration

The demo password is read from the `DEMO_PASSWORD` environment variable.

**Option A — set it in `backend/.env` (recommended):**

```
DEMO_PASSWORD=YourStrongDemoPassword1
```

Minimum 8 characters. If shorter or missing, the script falls back to the
development-only default `CampusCare@Demo1` and prints a warning. The
fallback is blocked when `NODE_ENV=production`.

## How to run the seed

From the `backend/` directory:

```
npm run seed:demo
```

or equivalently:

```
DEMO_SEED_ENABLED=true node src/seeders/demoSeed.js
```

The script refuses to run unless:

1. `DEMO_SEED_ENABLED=true` is set, and
2. `NODE_ENV` is not `production`.

## Idempotency

The script is safe to run repeatedly. Every record is looked up by a stable
identifier (college code, department code per college, user email, complaint
title + student, notice title + college) before insertion. Running it again
prints `exists` for each record and creates nothing new. It never deletes or
modifies non-demo data.

## Verifying the seed

1. Run the script — the summary block prints exact counts.
2. Log in as any demo account at `http://localhost:3000`.
3. Role checks after login:
   - **College Admin** lands on `/admin` — see complaints, departments,
     faculty, students, notices, and the Audit Logs page (6+ entries).
   - **HOD (CS)** lands on `/hod/dashboard` — Department Complaints shows
     3 complaints assigned to the CS department.
   - **Faculty (CS)** lands on `/faculty/dashboard` — Assigned Complaints
     shows the 2 CS complaints assigned to Prof. Amit Verma.
   - **Student 1** lands on `/dashboard` — My Complaints shows 3 complaints.
   - **Auditor** lands on `/auditor` — the audit log table shows the demo
     college's entries.

## Demo workflow walkthrough

A complete evaluator walkthrough:

1. **Student submits a complaint** — log in as `student1@...`, open
   Submit Complaint, file a new complaint (an acknowledgement email is sent).
2. **Admin triages** — log in as `admin@...`, open Complaints, change the
   new complaint's priority, then click Assign and pick a faculty member.
3. **HOD monitors** — log in as `hod.cs@...`, open Complaints — the
   department queue includes the new complaint.
4. **Faculty resolves** — log in as `faculty.cs@...`, open Assigned
   Complaints, set status to Resolved with resolution remarks.
5. **Student sees the outcome** — back as `student1@...`, open the
   complaint's detail page: status, assigned faculty and resolution remarks
   are now visible.
6. **Auditor reviews** — log in as `auditor@...` — every step above was
   recorded in the audit log with actor, action and timestamp.

## Safety notes

- The seed never touches real (non-demo) colleges or accounts.
- All demo data lives under the single demo college `DEMO01`.
- Deleting the demo dataset (if ever needed) means removing only records with
  `collegeId` of the `DEMO01` college — the script itself provides no delete
  path by design.
