
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";

import authRoutes from "./modules/auth/auth.routes.js";
import complaintRoutes from "./modules/complaints/complaint.routes.js";
import studentRoutes from "./modules/students/student.routes.js";
import departmentRoutes from "./modules/departments/department.routes.js";
import noticeRoutes from "./modules/notices/notice.routes.js";
import notificationRoutes from "./modules/notifications/notification.routes.js";
import aiRoutes from "./modules/ai/ai.routes.js";
import collegeRoutes from "./modules/colleges/college.routes.js";
import adminRoutes from "./modules/admins/admin.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import auditRoutes from "./modules/audit/audit.routes.js";

const app = express();

const isProduction = process.env.NODE_ENV === "production";
const frontendUrl = process.env.FRONTEND_URL;

if (isProduction && !frontendUrl) {
  throw new Error("FRONTEND_URL must be configured in production.");
}

// Security headers
app.use(helmet());

// CORS configuration
app.use(
  cors({
    origin: frontendUrl || "http://localhost:3000",
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token"],
  })
);

// Request body limits
app.use(express.json({ limit: "10kb" }));
app.use(express.urlencoded({ extended: true, limit: "10kb" }));

// Cookie parser
app.use(cookieParser());

// Authentication Routes
app.use("/api/auth", authRoutes);

// Complaint Routes
app.use("/api/complaints", complaintRoutes);

// User Management Routes
app.use("/api/users", userRoutes);

// Student Management Routes
app.use("/api/students", studentRoutes);

// Department Routes
app.use("/api/departments", departmentRoutes);

// Notice Routes
app.use("/api/notices", noticeRoutes);

// Notification Routes
app.use("/api/notifications", notificationRoutes);

// College Management Routes
app.use("/api/colleges", collegeRoutes);

// Admin Management Routes
app.use("/api/admins", adminRoutes);

// Audit Log Routes
app.use("/api/audit", auditRoutes);

// AI Routes
app.use("/api/ai", aiRoutes);

// Health Check
app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "CampusCare AI API is running",
  });
});

// Handle unknown routes
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

// Global error handler
app.use((error, req, res, next) => {
  console.error("API Error:", error.message);

  if (res.headersSent) {
    return next(error);
  }

  const statusCode =
    error.statusCode ||
    error.status ||
    500;

  res.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
    success: false,
    message:
      statusCode === 413
        ? "Request payload is too large."
        : statusCode >= 500
          ? "Internal server error."
          : error.message || "Request failed.",
  });
});

export default app;
