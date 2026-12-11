
import nodemailer from "nodemailer";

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
