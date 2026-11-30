import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";

import { loadConfig, ConfigError } from "../config.js";

// Synthetic values only. Never read the real server/.env in tests.
const GOOD_SECRET = "Qm7v2Lr9Xp4Kt8Wz1Nb6Hc3Jd5Fg0Sa-synthetic";
const GOOD_URL = "postgresql://faedah_app:S3cure-synth@db.internal:5432/faedah_test";
const base = { JWT_SECRET: GOOD_SECRET, DATABASE_URL: GOOD_URL };

function rejects(env, keyword) {
  assert.throws(() => loadConfig(env), (err) => {
    assert.ok(err instanceof ConfigError, "harus ConfigError");
    assert.match(err.message, keyword);
    return true;
  });
}

test("konfigurasi sintetis valid lolos tanpa koneksi DB", () => {
  const cfg = loadConfig({ ...base });
  assert.equal(cfg.jwtSecret, GOOD_SECRET);
  assert.equal(cfg.databaseUrl, GOOD_URL);
  assert.equal(cfg.port, 3001);
  assert.equal(cfg.uploadDir, "./uploads");
});

test("PORT dan UPLOAD_DIR eksplisit dibaca", () => {
  const cfg = loadConfig({ ...base, PORT: "4000", UPLOAD_DIR: "./data/up" });
  assert.equal(cfg.port, 4000);
  assert.equal(cfg.uploadDir, "./data/up");
});

test("JWT_SECRET hilang, kosong, pendek, atau placeholder ditolak", () => {
  rejects({ DATABASE_URL: GOOD_URL }, /JWT_SECRET wajib/);
  rejects({ ...base, JWT_SECRET: "   " }, /JWT_SECRET wajib/);
  rejects({ ...base, JWT_SECRET: "short-secret" }, /minimal 32/);
  rejects({ ...base, JWT_SECRET: "fallback-secret-change-me" }, /JWT_SECRET minimal 32/);
  rejects({ ...base, JWT_SECRET: "change-this-to-a-long-random-string-please" }, /placeholder/);
  rejects({ ...base, JWT_SECRET: "a".repeat(40) }, /mudah ditebak/);
});

test("DATABASE_URL hilang, invalid, skema salah, atau placeholder ditolak", () => {
  rejects({ JWT_SECRET: GOOD_SECRET }, /DATABASE_URL wajib/);
  rejects({ ...base, DATABASE_URL: "" }, /DATABASE_URL wajib/);
  rejects({ ...base, DATABASE_URL: "not a url" }, /bukan URL/);
  rejects({ ...base, DATABASE_URL: "mysql://u:p@localhost/db" }, /skema postgres/);
  rejects({ ...base, DATABASE_URL: "postgresql://faedah:pw@localhost:5432/" }, /nama database/);
  rejects({ ...base, DATABASE_URL: "postgresql://USER:PASSWORD@localhost:5432/faedah_shop" }, /placeholder/);
  rejects({ ...base, DATABASE_URL: "postgresql://USER:***@localhost:5432/faedah_shop" }, /placeholder/);
});

test("R-18: komponen ter-encode di-decode sekali; %25 dan %252F valid", () => {
  const cases = [
    "postgresql://app_role:S3cure-synth@db.internal/faedah%25test",
    "postgresql://app_role:S3cure-synth@db.internal/faedah%252F",
    "postgresql://app%25role:S3cure%25synth@db.internal/faedah_test",
  ];
  for (const u of cases) {
    const cfg = loadConfig({ ...base, DATABASE_URL: u });
    assert.equal(cfg.databaseUrl, u, "URL dikembalikan apa adanya, tidak di-decode");
  }
});

test("R-18: percent-encoding rusak -> ConfigError DATABASE_URL tanpa nilai", () => {
  const cases = [
    "postgresql://app_role:S3cure-synth@db.internal/faedah%ZZ",
    "postgresql://app%ZZrole:S3cure-synth@db.internal/faedah_test",
    "postgresql://app_role:leaky%ZZpass@db.internal/faedah_test",
    "postgresql://app_role:S3cure-synth@db.internal/faedah%E0%A4%A",
  ];
  for (const u of cases) {
    assert.throws(() => loadConfig({ ...base, DATABASE_URL: u }), (err) => {
      assert.ok(err instanceof ConfigError, `harus ConfigError untuk ${u}, dapat ${err?.name}`);
      assert.match(err.message, /DATABASE_URL berisi percent-encoding yang tidak valid/);
      assert.ok(!err.message.includes("leaky"), "nilai tidak boleh dicetak");
      assert.ok(!err.message.includes("db.internal"));
      return true;
    });
  }
});

test("R-18: entrypoint dengan encoding rusak tetap exit 1 sebelum efek startup", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const serverJs = join(here, "..", "server.js");
  const cwd = mkdtempSync(join(tmpdir(), "faedah-cfg-"));
  const uploadDir = join(cwd, "should-not-exist");
  try {
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, JWT_SECRET: GOOD_SECRET, DATABASE_URL: "postgresql://app_role:leaky%ZZpass@db.internal/faedah_test", UPLOAD_DIR: uploadDir };
    const r = spawnSync(process.execPath, [serverJs], { cwd, env, encoding: "utf8", timeout: 15000 });
    assert.equal(r.status, 1, `exit code harus 1, dapat ${r.status}; stderr=${r.stderr}`);
    assert.match(r.stderr, /DATABASE_URL berisi percent-encoding/);
    assert.ok(!r.stderr.includes("URIError"), "URIError tidak boleh lolos");
    assert.ok(!r.stderr.includes("leaky"), "nilai tidak boleh dicetak");
    assert.ok(!existsSync(uploadDir), "direktori upload tidak boleh dibuat");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("PORT invalid ditolak", () => {
  rejects({ ...base, PORT: "abc" }, /PORT/);
  rejects({ ...base, PORT: "70000" }, /PORT/);
});

test("pesan error tidak memuat nilai konfigurasi", () => {
  const secretish = "change-me-but-this-is-the-actual-value-1234";
  const url = "postgresql://USER:leaky-pass-9876@localhost/faedah_shop";
  try {
    loadConfig({ JWT_SECRET: secretish, DATABASE_URL: url });
    assert.fail("seharusnya throw");
  } catch (err) {
    assert.ok(!err.message.includes(secretish));
    assert.ok(!err.message.includes("leaky-pass-9876"));
    assert.equal(err.problems.length, 2);
  }
});

test("entrypoint menolak start sebelum mkdir/pool/listen bila config invalid", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const serverJs = join(here, "..", "server.js");
  // Run from an empty temp cwd so dotenv cannot load the real server/.env.
  const cwd = mkdtempSync(join(tmpdir(), "faedah-cfg-"));
  const uploadDir = join(cwd, "should-not-exist");
  try {
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, JWT_SECRET: "fallback-secret-change-me", DATABASE_URL: "", UPLOAD_DIR: uploadDir };
    const r = spawnSync(process.execPath, [serverJs], { cwd, env, encoding: "utf8", timeout: 15000 });
    assert.equal(r.status, 1, `exit code harus 1, dapat ${r.status}; stderr=${r.stderr}`);
    assert.match(r.stderr, /Konfigurasi server tidak valid/);
    assert.match(r.stderr, /JWT_SECRET/);
    assert.match(r.stderr, /DATABASE_URL/);
    assert.ok(!r.stderr.includes("fallback-secret-change-me"), "nilai secret tidak boleh dicetak");
    assert.ok(!/running at/.test(r.stdout), "server tidak boleh listen");
    assert.ok(!existsSync(uploadDir), "direktori upload tidak boleh dibuat");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
