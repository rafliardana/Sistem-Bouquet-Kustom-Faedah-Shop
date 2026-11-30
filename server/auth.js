import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

const SALT_ROUNDS = 10;

// Set once at startup from the validated config (config.js). There is no fallback secret.
let jwtSecret = null;

/**
 * Configure the JWT secret. Must run before tokens are issued or verified.
 */
export function configureAuth({ jwtSecret: secret }) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("JWT secret tidak valid");
  }
  jwtSecret = secret;
}

function requireSecret() {
  if (!jwtSecret) throw new Error("Auth belum dikonfigurasi");
  return jwtSecret;
}

/**
 * Hash a plaintext password.
 */
export async function hashPassword(password) {
  return bcrypt.hash(password, SALT_ROUNDS);
}

/**
 * Compare a plaintext password against a hash.
 */
export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

/**
 * Generate a JWT for the given user profile.
 * Token contains: id, email, role
 */
export function generateToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    requireSecret(),
    { expiresIn: "7d" }
  );
}

/**
 * Verify and decode a JWT token.
 * Returns the decoded payload, or null if invalid or auth is not configured.
 */
export function verifyToken(token) {
  try {
    return jwt.verify(token, requireSecret());
  } catch {
    return null;
  }
}

/**
 * Express middleware: extract and verify JWT from Authorization header.
 * Attaches `req.user` (decoded token payload) if valid.
 * Does NOT reject unauthenticated requests — routes decide whether auth is required.
 */
export function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];
    const decoded = verifyToken(token);
    if (decoded) {
      req.user = decoded;
    }
  }
  next();
}
