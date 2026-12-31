import * as dotenv from "dotenv";

dotenv.config();

/**
 * There is deliberately no fallback: a default secret in the repository would
 * let anyone sign a token for any user.
 */
export const getJwtSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is not set");
  }
  return secret;
};
