// Startup configuration validation (BE-01).
// Error messages name the offending keys only; values are never echoed.

export class ConfigError extends Error {
  constructor(problems) {
    super(`Konfigurasi server tidak valid: ${problems.join("; ")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

export const JWT_SECRET_MIN_LENGTH = 32;

// Values copied from .env.example / tutorials, or the old auth.js fallback.
const PLACEHOLDER_PATTERN = /change|fallback|placeholder|example|your[_-]?secret|secret[_-]?here|replace|dummy|\*\*\*|xxx|<|>/i;
const PLACEHOLDER_URL_PART = /^(user|username|password|pass|passwd|changeme|secret|postgres_password|\*+|x+)$/i;

function checkJwtSecret(raw, problems) {
  if (typeof raw !== "string" || raw.trim() === "") {
    problems.push("JWT_SECRET wajib diisi");
    return null;
  }
  const value = raw.trim();
  if (value.length < JWT_SECRET_MIN_LENGTH) {
    problems.push(`JWT_SECRET minimal ${JWT_SECRET_MIN_LENGTH} karakter`);
    return null;
  }
  if (PLACEHOLDER_PATTERN.test(value)) {
    problems.push("JWT_SECRET masih berupa nilai contoh/placeholder");
    return null;
  }
  if (new Set(value).size < 10) {
    problems.push("JWT_SECRET terlalu mudah ditebak (variasi karakter terlalu sedikit)");
    return null;
  }
  return value;
}

// WHATWG URL keeps percent-encoding in username/password/pathname. Returns null on malformed input.
function decodeOnce(component) {
  try {
    return decodeURIComponent(component);
  } catch {
    return null;
  }
}

function checkDatabaseUrl(raw, problems) {
  if (typeof raw !== "string" || raw.trim() === "") {
    problems.push("DATABASE_URL wajib diisi");
    return null;
  }
  const value = raw.trim();
  let url;
  try {
    url = new URL(value);
  } catch {
    problems.push("DATABASE_URL bukan URL yang valid");
    return null;
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    problems.push("DATABASE_URL harus memakai skema postgres:// atau postgresql://");
    return null;
  }
  if (!url.hostname) {
    problems.push("DATABASE_URL tidak memiliki host");
    return null;
  }
  // Decode each component exactly once; malformed percent-encoding is a config problem.
  const decoded = [url.username, url.password, url.hostname, url.pathname.replace(/^\//, "")].map(decodeOnce);
  if (decoded.includes(null)) {
    problems.push("DATABASE_URL berisi percent-encoding yang tidak valid");
    return null;
  }
  const [user, password, host, dbName] = decoded;
  if (!dbName) {
    problems.push("DATABASE_URL tidak memiliki nama database");
    return null;
  }
  if ([user, password, host, dbName].some((p) => PLACEHOLDER_URL_PART.test(p) || /\*\*\*|<|>/.test(p))) {
    problems.push("DATABASE_URL masih berisi placeholder");
    return null;
  }
  return value;
}

function checkPort(raw, problems) {
  if (raw === undefined || raw === "") return 3001;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    problems.push("PORT harus bilangan bulat 1-65535");
    return null;
  }
  return port;
}

function checkUploadDir(raw, problems) {
  if (raw === undefined || raw === "") return "./uploads";
  if (typeof raw !== "string" || raw.trim() === "") {
    problems.push("UPLOAD_DIR tidak valid");
    return null;
  }
  return raw.trim();
}

/**
 * Validate the environment before any pool, upload directory, init/seed or listen.
 * @param {Record<string, string | undefined>} env usually process.env
 * @returns {{ databaseUrl: string, jwtSecret: string, port: number, uploadDir: string }}
 * @throws {ConfigError}
 */
export function loadConfig(env) {
  const problems = [];
  const jwtSecret = checkJwtSecret(env.JWT_SECRET, problems);
  const databaseUrl = checkDatabaseUrl(env.DATABASE_URL, problems);
  const port = checkPort(env.PORT, problems);
  const uploadDir = checkUploadDir(env.UPLOAD_DIR, problems);
  if (problems.length > 0) throw new ConfigError(problems);
  return { databaseUrl, jwtSecret, port, uploadDir };
}
