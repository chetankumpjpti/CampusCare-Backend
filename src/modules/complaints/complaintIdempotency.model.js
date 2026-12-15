/**
 * ComplaintIdempotency — thin collection for per-student deduplication.
 *
 * When the client sends `x-idempotency-key` on POST /api/complaints, a record
 * is written here atomically via findOneAndUpdate with upsert.  On a retry the
 * upsert finds the existing record and returns the stored complaintId so the
 * controller can return the original complaint without creating a duplicate.
 *
 * Design decisions:
 *   • Separate collection: the complaint schema stays clean; no sparse-index
 *     edge cases caused by Mongoose coercing undefined to null.
 *   • TTL: records auto-expire after 24 hours.  A retry arriving more than
 *     24 hours after the original submission is treated as a new complaint.
 *     That is intentional — an idempotency key is a "same session" guarantee,
 *     not a permanent duplicate guard.
 *   • Unique index on (studentId, idempotencyKey): two students may send the
 *     same UUID without conflict; one student cannot insert two records with
 *     the same key.
 *   • The key is not interpreted beyond this lookup; it carries no meaning
 *     other than "same submission as before".
 */

import mongoose from "mongoose";

const complaintIdempotencySchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
    },
    complaintId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Complaint",
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

// Unique per-student deduplication index.
complaintIdempotencySchema.index(
  { studentId: 1, idempotencyKey: 1 },
  { unique: true, name: "studentId_idempotencyKey_unique" }
);

// TTL index: automatically remove records after 24 hours.
complaintIdempotencySchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 86400, name: "idempotency_ttl" }
);

const ComplaintIdempotency = mongoose.model(
  "ComplaintIdempotency",
  complaintIdempotencySchema
);

export default ComplaintIdempotency;
