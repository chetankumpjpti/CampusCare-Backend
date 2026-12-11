
import bcrypt from "bcryptjs";

// Password ko hash karna
export const hashPassword = async (password) => {
  const saltRounds = 12;

  const hashedPassword = await bcrypt.hash(
    password,
    saltRounds
  );

  return hashedPassword;
};

// Password verify karna
export const comparePassword = async (
  enteredPassword,
  storedHash
) => {
  return await bcrypt.compare(
    enteredPassword,
    storedHash
  );
};
