import { test } from "node:test";
import assert from "node:assert/strict";

import {
  validateLogin, validateRegistration, toProfile,
  validateProductInput, validatePaymentMethods, validateOrderInput, LIMITS,
} from "../validators.js";

const PRODUCT = {
  id: "p1", name: "Classic Rose", basePrice: 150000,
  sizes: [
    { id: "S", label: "Kecil", stems: "5", priceMultiplier: 1 },
    { id: "M", label: "Sedang", stems: "10", priceMultiplier: 1.7 },
  ],
  addons: [
    { id: "vase", label: "Vas", price: 75000 },
    { id: "card", label: "Kartu", price: 15000 },
  ],
};
const METHODS = [
  { id: "bca", label: "Transfer BCA", needsProof: true },
  { id: "cod", label: "COD", needsProof: false },
];
const ORDER = {
  productId: "p1", sizeId: "M", customerName: "Sinta", customerPhone: "081234567890",
  customerAddress: "Jl. Contoh 1", paymentMethod: "cod", description: "", selectedAddonIds: [],
};
const ctx = { product: PRODUCT, paymentMethods: METHODS };

const fieldsOf = (r) => {
  assert.equal(r.ok, false, "harus gagal");
  assert.equal(r.status, 400);
  return r.fields;
};

// ─── Auth ───

test("registrasi valid: email trim + lowercase, role dari body diabaikan", () => {
  const r = validateRegistration({ email: "  Sinta@Example.TEST ", password: "rahasia123", name: " Sinta ", role: "owner" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { email: "sinta@example.test", password: "rahasia123", name: "Sinta" });
  assert.ok(!("role" in r.value));
});

test("registrasi: field kosong, tipe salah, email invalid", () => {
  assert.ok(fieldsOf(validateRegistration({})).email);
  assert.ok(fieldsOf(validateRegistration(null)).body);
  assert.ok(fieldsOf(validateRegistration([])).body);
  const f = fieldsOf(validateRegistration({ email: "bukan-email", password: 12345678, name: ["x"] }));
  assert.ok(f.email && f.password && f.name);
});

test("kebijakan password: 8-72 byte, bukan hanya spasi", () => {
  assert.ok(fieldsOf(validateRegistration({ email: "a@b.co", password: "1234567", name: "A" })).password);
  assert.ok(fieldsOf(validateRegistration({ email: "a@b.co", password: "        ", name: "A" })).password);
  assert.ok(fieldsOf(validateRegistration({ email: "a@b.co", password: "x".repeat(73), name: "A" })).password);
  assert.ok(fieldsOf(validateRegistration({ email: "a@b.co", password: "é".repeat(37), name: "A" })).password, "74 byte UTF-8");
  assert.equal(validateRegistration({ email: "a@b.co", password: "x".repeat(72), name: "A" }).ok, true);
});

test("batas panjang kolom email/nama", () => {
  const atLimit = `${"a".repeat(LIMITS.EMAIL_MAX - 5)}@b.co`; // 255 chars
  assert.equal(atLimit.length, LIMITS.EMAIL_MAX);
  assert.equal(validateRegistration({ email: atLimit, password: "rahasia123", name: "A" }).ok, true);
  assert.ok(fieldsOf(validateRegistration({ email: `a${atLimit}`, password: "rahasia123", name: "A" })).email);
  assert.ok(fieldsOf(validateRegistration({ email: "a@b.co", password: "rahasia123", name: "n".repeat(LIMITS.NAME_MAX + 1) })).name);
});

test("login hanya cek presence, password lama < 8 karakter tetap bisa login", () => {
  assert.equal(validateLogin({ email: "A@B.co", password: "123456" }).ok, true);
  assert.equal(validateLogin({ email: "A@B.co", password: "123456" }).value.email, "a@b.co");
  const f = fieldsOf(validateLogin({ email: "", password: "" }));
  assert.ok(f.email && f.password);
});

test("toProfile tidak pernah mengembalikan password_hash", () => {
  const p = toProfile({ id: "u", email: "e", name: "n", role: "customer", created_at: "t", password_hash: "$2a$secret" });
  assert.deepEqual(p, { id: "u", email: "e", name: "n", role: "customer", createdAt: "t" });
  assert.equal(toProfile(null), null);
});

// ─── Products ───

test("produk valid lolos; addon kosong boleh", () => {
  const r = validateProductInput({ name: "Rose", basePrice: 100000, sizes: [{ id: "S", label: "Kecil", priceMultiplier: 1 }] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value.addons, []);
  assert.equal(r.value.sizes[0].stems, "");
});

test("produk: sizes kosong/hilang ditolak saat create", () => {
  assert.ok(fieldsOf(validateProductInput({ name: "Rose", basePrice: 1, sizes: [] })).sizes);
  assert.ok(fieldsOf(validateProductInput({ name: "Rose", basePrice: 1 })).sizes);
});

test("produk: harga negatif, NaN, string, desimal, overflow INTEGER ditolak", () => {
  const sizes = [{ id: "S", label: "K", priceMultiplier: 1 }];
  for (const bad of [-1, Number.NaN, "100000", 1.5, LIMITS.MONEY_MAX + 1, Infinity]) {
    assert.ok(fieldsOf(validateProductInput({ name: "R", basePrice: bad, sizes })).basePrice, `basePrice=${bad}`);
  }
  const f = fieldsOf(validateProductInput({ name: "R", basePrice: 1, sizes, addons: [{ id: "a", label: "A", price: -5 }] }));
  assert.ok(f["addons[0].price"]);
});

test("produk: multiplier harus finite > 0", () => {
  for (const m of [0, -1, Number.NaN, Infinity, "2", 101]) {
    const f = fieldsOf(validateProductInput({ name: "R", basePrice: 1, sizes: [{ id: "S", label: "K", priceMultiplier: m }] }));
    assert.ok(f["sizes[0].priceMultiplier"], `multiplier=${m}`);
  }
});

test("produk: id size/addon duplikat ditolak", () => {
  const f = fieldsOf(validateProductInput({
    name: "R", basePrice: 1,
    sizes: [{ id: "S", label: "A", priceMultiplier: 1 }, { id: "S", label: "B", priceMultiplier: 2 }],
    addons: [{ id: "a", label: "A", price: 1 }, { id: "a", label: "B", price: 2 }],
  }));
  assert.ok(f["sizes[1].id"] && f["addons[1].id"]);
});

test("produk: URL gambar harus http(s)", () => {
  const sizes = [{ id: "S", label: "K", priceMultiplier: 1 }];
  assert.ok(fieldsOf(validateProductInput({ name: "R", basePrice: 1, sizes, image: "javascript:alert(1)" })).image);
  assert.ok(fieldsOf(validateProductInput({ name: "R", basePrice: 1, sizes, image: "not url" })).image);
  assert.equal(validateProductInput({ name: "R", basePrice: 1, sizes, image: "" }).ok, true);
  assert.equal(validateProductInput({ name: "R", basePrice: 1, sizes, image: "https://images.example.test/a.jpg" }).ok, true);
});

test("PATCH parsial: hanya field yang dikirim; id tidak boleh diubah", () => {
  const r = validateProductInput({ basePrice: 200000 }, { partial: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { basePrice: 200000 });
  assert.ok(fieldsOf(validateProductInput({ id: "p2" }, { partial: true })).id);
  assert.ok(fieldsOf(validateProductInput({ sizes: [] }, { partial: true })).sizes);
});

// ─── Payment methods ───

test("payment methods: list kosong dan id duplikat ditolak, needsProof boolean", () => {
  assert.ok(fieldsOf(validatePaymentMethods([])).methods);
  assert.ok(fieldsOf(validatePaymentMethods("x")).methods);
  const f = fieldsOf(validatePaymentMethods([{ id: "bca", label: "A" }, { id: "bca", label: "B", needsProof: "yes" }]));
  assert.ok(f["methods[1].id"] && f["methods[1].needsProof"]);
  const r = validatePaymentMethods([{ id: "cod", label: "COD" }]);
  assert.deepEqual(r.value, [{ id: "cod", label: "COD", detail: "", needsProof: false }]);
});

// ─── Orders ───

test("order valid: total dihitung dari snapshot, bukan body", () => {
  const r = validateOrderInput({ ...ORDER, selectedAddonIds: ["vase", "card"], totalPrice: 1 }, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.value.totalPrice, Math.round(150000 * 1.7) + 75000 + 15000);
  assert.equal(r.value.paymentMethodLabel, "COD");
});

test("order: produk tidak ada", () => {
  assert.ok(fieldsOf(validateOrderInput(ORDER, { product: null, paymentMethods: METHODS })).productId);
});

test("order: size tidak dikenal ditolak (sebelumnya multiplier 1)", () => {
  assert.ok(fieldsOf(validateOrderInput({ ...ORDER, sizeId: "XL" }, ctx)).sizeId);
});

test("order: produk tanpa size menolak semua size", () => {
  assert.ok(fieldsOf(validateOrderInput(ORDER, { product: { ...PRODUCT, sizes: [] }, paymentMethods: METHODS })).sizeId);
});

test("order: addon tidak dikenal dan duplikat ditolak", () => {
  assert.ok(fieldsOf(validateOrderInput({ ...ORDER, selectedAddonIds: ["ghost"] }, ctx)).selectedAddonIds);
  assert.ok(fieldsOf(validateOrderInput({ ...ORDER, selectedAddonIds: ["vase", "vase"] }, ctx)).selectedAddonIds);
  assert.ok(fieldsOf(validateOrderInput({ ...ORDER, selectedAddonIds: "vase" }, ctx)).selectedAddonIds);
});

test("order: metode pembayaran tidak terdaftar ditolak", () => {
  assert.ok(fieldsOf(validateOrderInput({ ...ORDER, paymentMethod: "ovo" }, ctx)).paymentMethod);
});

test("order: needsProof=true tanpa bukti ditolak; dengan bukti lolos", () => {
  assert.ok(fieldsOf(validateOrderInput({ ...ORDER, paymentMethod: "bca" }, ctx)).paymentProofBase64);
  assert.ok(fieldsOf(validateOrderInput({ ...ORDER, paymentMethod: "bca", paymentProofBase64: "" }, ctx)).paymentProofBase64);
  const r = validateOrderInput({ ...ORDER, paymentMethod: "bca", paymentProofBase64: "data:image/png;base64,AAAA" }, ctx);
  assert.equal(r.ok, true);
});

test("order: kontak kosong/terlalu panjang/telepon invalid", () => {
  const f = fieldsOf(validateOrderInput({ ...ORDER, customerName: " ", customerPhone: "abc", customerAddress: "x".repeat(LIMITS.ADDRESS_MAX + 1) }, ctx));
  assert.ok(f.customerName && f.customerPhone && f.customerAddress);
});

test("order: tipe salah pada field upload", () => {
  assert.ok(fieldsOf(validateOrderInput({ ...ORDER, referenceImageBase64: 42 }, ctx)).referenceImageBase64);
});
