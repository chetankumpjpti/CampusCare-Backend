
import nodemailer from "nodemailer";

import { buildPasswordResetLink } from "./passwordResetLink.utils.js";

const emailUser = process.env.EMAIL_USER;
const emailPassword = process.env.EMAIL_APP_PASSWORD;


const transporter = nodemailer.createTransport({
  host: "smtp.gmail.com",
  port: 465,
  secure: true,
  auth: {
    user: emailUser,
    pass: emailPassword,
  },
  // Hard timeouts so a broken SMTP configuration surfaces in seconds rather
  // than the nodemailer defaults of 2 min (connectionTimeout) / 10 min
  // (socketTimeout).  Without these, any awaited sendMail() call could hang
  // long enough for Render to kill the request and return a 502 to the client.
  connectionTimeout: 5_000,   // TCP connect: 5 s
  greetingTimeout:   5_000,   // SMTP EHLO greeting: 5 s
  socketTimeout:    10_000,   // idle socket: 10 s
});

export const sendVerificationEmail = async (email, name, otp) => {
  try {
    return await transporter.sendMail({
      from: `"CampusCare AI" <${emailUser}>`,
      to: email,
      subject: "Verify Your CampusCare AI Email",
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px;">
          <h2>Welcome to CampusCare AI, ${name}!</h2>
          <p>Your email verification OTP is:</p>
          <h1 style="letter-spacing: 8px;">${otp}</h1>
          <p>This OTP is valid for 10 minutes.</p>
          <p>If you did not request this, please ignore this email.</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("Email Sending Error:", error.message);
    throw error;
  }
};

// Password Reset Email
// The raw token only ever travels through this message; it is never returned by
// the API and never logged.
export const sendPasswordResetEmail = async (email, name, token) => {
  // Built before the transport is used: a broken origin configuration must
  // surface as a clear server-side error, never as an email nobody can open.
  const resetLink = buildPasswordResetLink(token);

  try {
    return await transporter.sendMail({
      from: `"CampusCare AI" <${emailUser}>`,
      to: email,
      subject: "Reset Your CampusCare AI Password",
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px;">
          <h2>Hello, ${name}!</h2>
          <p>We received a request to reset your CampusCare AI password.</p>
          <p>Click the button below to choose a new password:</p>
          <p style="margin: 24px 0;">
            <a href="${resetLink}"
              style="background-color: #174a91; color: #ffffff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: bold;">
              Reset my password
            </a>
          </p>
          <p>This link is valid for 15 minutes and can be used only once.</p>
          <p>If you did not request this, you can safely ignore this email - your
          password will not change.</p>
        </div>
      `,
    });
  } catch (error) {
    console.error("Password Reset Email Error:", error.message);
    throw error;
  }
};

// Student Complaint Acknowledgement Email
export const sendComplaintAcknowledgementEmail = async (
  email,
  name,
  complaint
) => {
  try {
    const submissionDate = complaint?.createdAt
      ? new Date(complaint.createdAt).toLocaleString("en-IN", {
          day: "numeric",
          month: "long",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : new Date().toLocaleString("en-IN", {
          day: "numeric",
          month: "long",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });

    const referenceId = complaint?._id
      ? String(complaint._id).slice(-8).toUpperCase()
      : "N/A";

    const category = (complaint?.category || "other")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase());

    return await transporter.sendMail({
      from: `"CampusCare AI" <${emailUser}>`,
      to: email,
      subject: "We've received your complaint - CampusCare AI",
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px;">
          <h2>Hello, ${name}!</h2>

          <p>Your complaint has been submitted successfully and is now in
          our queue for review.</p>

          <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 16px 0;">
            <p style="margin: 4px 0;"><strong>Reference ID:</strong>
            ${referenceId}</p>

            <p style="margin: 4px 0;"><strong>Complaint Title:</strong>
            ${complaint?.title || "Untitled Complaint"}</p>

            <p style="margin: 4px 0;"><strong>Category:</strong>
            ${category}</p>

            <p style="margin: 4px 0;"><strong>Submitted On:</strong>
            ${submissionDate}</p>
          </div>

          <p>You can track the status of your complaint anytime from
          your CampusCare AI student dashboard.</p>

          <p>If you did not submit this complaint, please contact your
          college administration immediately.</p>

          <p>Thank you for helping us make your campus better.</p>

          <p style="color: #94a3b8; font-size: 12px;">
            CampusCare AI - Making campus experiences better together.
          </p>
        </div>
      `,
    });
  } catch (error) {
    console.error(
      "Complaint Acknowledgement Email Error:",
      error.message
    );

    return false;
  }
};
