// HTTP tests with a stub DB: no PostgreSQL, no real .env, no init/seed, no repo upload dir.
// Stubs prove error paths only, not DB integration.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createApp } from "../app.js";
import { configureAuth, generateToken, verifyToken } from "../auth.js";

const SECRET = "Zx8Ck2Vb7Nm4Lq9Wr3Ty6Up1Io5As0Df-synthetic";
const LEAK = "relation \"users\" does not exist SELECT * FROM users";

let server;
let baseUrl;
let uploadPath;
const db = { mode: "ok" };

function stubDb() {
  const fail = async () => {
    if (db.mode === "fail") throw new Error(LEAK);
    return null;
  };
  return {
    query: async () => { await fail(); return { rows: [] }; },
    queryOne: async (sql, params) => {
      await fail();
      if (/FROM users WHERE id/.test(sql) && params?.[0] === "u-1") {
        return { id: "u-1", email: "c@example.test", name: "C", role: "customer", created_at: "2026-01-01T00:00:00Z", password_hash: "$2a$10$synthetic" };
      }
      return null;
    },
    queryAll: async () => { await fail(); return []; },
  };
}

before(async () => {
  configureAuth({ jwtSecret: SECRET });
  uploadPath = mkdtempSync(join(tmpdir(), "faedah-up-"));
  const app = createApp({ db: stubDb(), uploadPath });
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(uploadPath, { recursive: true, force: true });
});

const token = () => generateToken({ id: "u-1", email: "c@example.test", role: "customer" });

async function call(path, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(baseUrl + path, { method, body, headers });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, type: res.headers.get("content-type") ?? "", text, json };
}

test("health tetap 200 dengan envelope lama", async () => {
  const r = await call("/api/health");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { status: "ok" });
});

test("JWT: token dari secret terkonfigurasi valid, secret lain ditolak", () => {
  assert.equal(verifyToken(token()).id, "u-1");
  assert.equal(verifyToken("eyJhbGciOiJIUzI1NiJ9.eyJpZCI6IngifQ.invalidsig"), null);
});

test("route tidak dikenal -> 404 JSON", async () => {
  const r = await call("/api/tidak-ada");
  assert.equal(r.status, 404);
  assert.match(r.type, /application\/json/);
  assert.deepEqual(r.json, { error: "Endpoint tidak ditemukan" });
});

test("JSON rusak -> 400 JSON, bukan 500 atau HTML", async () => {
  const r = await call("/api/auth/login", { method: "POST", body: "{\"email\":", headers: { "Content-Type": "application/json" } });
  assert.equal(r.status, 400);
  assert.match(r.type, /application\/json/);
  assert.deepEqual(r.json, { error: "Body JSON tidak valid" });
});

test("body melebihi limit 15mb -> 413 JSON", async () => {
  const big = JSON.stringify({ x: "a".repeat(16 * 1024 * 1024) });
  const r = await call("/api/orders", { method: "POST", body: big, headers: { "Content-Type": "application/json" } });
  assert.equal(r.status, 413);
  assert.deepEqual(r.json, { error: "Ukuran request terlalu besar" });
});

test("/me guest -> 401, /me valid -> 200 tanpa password_hash", async () => {
  db.mode = "ok";
  const guest = await call("/api/me");
  assert.equal(guest.status, 401);
  const r = await call("/api/me", { headers: { Authorization: `Bearer ${token()}` } });
  assert.equal(r.status, 200);
  assert.equal(r.json.profile.id, "u-1");
  assert.ok(!("password_hash" in r.json.profile));
  assert.ok(!r.text.includes("synthetic"));
});

test("/me saat DB gagal -> 500 JSON generik, tidak menggantung, tanpa bocor SQL", async () => {
  db.mode = "fail";
  try {
    const r = await Promise.race([
      call("/api/me", { headers: { Authorization: `Bearer ${token()}` } }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("request menggantung")), 5000)),
    ]);
    assert.equal(r.status, 500);
    assert.deepEqual(r.json, { error: "Terjadi kesalahan pada server" });
    assert.ok(!r.text.includes("relation"));
  } finally {
    db.mode = "ok";
  }
});

test("route existing saat DB gagal -> 500 tanpa e.message", async () => {
  db.mode = "fail";
  try {
    for (const path of ["/api/products", "/api/payment-methods", "/api/has-owner"]) {
      const r = await call(path);
      assert.equal(r.status, 500, path);
      assert.equal(typeof r.json.error, "string");
      assert.ok(!r.text.includes("relation"), `${path} membocorkan exception`);
      assert.ok(!r.text.includes("SELECT"), `${path} membocorkan SQL`);
    }
  } finally {
    db.mode = "ok";
  }
});

test("validasi 400 existing tidak berubah menjadi 500", async () => {
  const r = await call("/api/auth/login", { method: "POST", body: JSON.stringify({}), headers: { "Content-Type": "application/json" } });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { error: "Email dan password wajib diisi" });
});
