
import crypto from "crypto";

// Incorrect OTP submissions allowed per issued code. The last attempt also
// invalidates the code, so the student must request a fresh one.
export const MAX_OTP_ATTEMPTS = 5;

export const generateEmailOtp = () => {
  return crypto.randomInt(100000, 1000000).toString();
};

export const hashEmailOtp = (otp) => {
  return crypto
    .createHash("sha256")
    .update(otp)
    .digest("hex");
};

export const getOtpExpiry = () => {
  return new Date(Date.now() + 10 * 60 * 1000);
};
