// Pure input validators (BE-04, partial). Not wired to routes yet.
// Every validator returns { ok: true, value } or { ok: false, status: 400, fields }.
// Limits follow server/init.sql column sizes and the INTEGER money columns.

export const LIMITS = Object.freeze({
  EMAIL_MAX: 255, // users.email VARCHAR(255)
  NAME_MAX: 255, // users.name / orders.customer_name VARCHAR(255)
  PASSWORD_MIN: 8,
  PASSWORD_MAX: 72, // bcrypt only uses the first 72 bytes
  PHONE_MAX: 50, // orders.customer_phone VARCHAR(50)
  ADDRESS_MAX: 1000, // TEXT column; app-level cap
  DESCRIPTION_MAX: 2000, // order notes + product description, app-level cap
  PRODUCT_ID_MAX: 50, // products.id VARCHAR(50)
  PRODUCT_NAME_MAX: 255,
  CATEGORY_MAX: 100, // products.category VARCHAR(100)
  IMAGE_URL_MAX: 2048,
  OPTION_ID_MAX: 50, // size/addon id
  OPTION_LABEL_MAX: 100,
  MAX_SIZES: 20,
  MAX_ADDONS: 50,
  MONEY_MAX: 2147483647, // PostgreSQL INTEGER max
  MULTIPLIER_MAX: 100,
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID_RE = /^[A-Za-z0-9_-]+$/;
const PHONE_RE = /^\+?[0-9][0-9 -]{5,}$/;

const ok = (value) => ({ ok: true, value });
const fail = (fields) => ({ ok: false, status: 400, fields });
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function str(fields, key, raw, { required = true, max, min = 1, trim = true } = {}) {
  if (raw === undefined || raw === null) {
    if (required) fields[key] = "wajib diisi";
    return undefined;
  }
  if (typeof raw !== "string") {
    fields[key] = "harus berupa teks";
    return undefined;
  }
  const v = trim ? raw.trim() : raw;
  if (required && v.length < min) {
    fields[key] = v.length === 0 ? "wajib diisi" : `minimal ${min} karakter`;
    return undefined;
  }
  if (max !== undefined && v.length > max) {
    fields[key] = `maksimal ${max} karakter`;
    return undefined;
  }
  return v;
}

function money(fields, key, raw, { required = true } = {}) {
  if (raw === undefined || raw === null) {
    if (required) fields[key] = "wajib diisi";
    return undefined;
  }
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > LIMITS.MONEY_MAX) {
    fields[key] = "harus bilangan bulat rupiah >= 0";
    return undefined;
  }
  return raw;
}

function optionId(fields, key, raw) {
  const v = str(fields, key, raw, { max: LIMITS.OPTION_ID_MAX });
  if (v !== undefined && !ID_RE.test(v)) {
    fields[key] = "hanya huruf, angka, - atau _";
    return undefined;
  }
  return v;
}

// ─── Auth ────────────────────────────────────────────────

/**
 * Password policy for new passwords: minimum 8 characters (JS string length), maximum
 * 72 bytes UTF-8, not all whitespace, not trimmed. bcrypt ignores bytes past 72, so longer
 * input is rejected instead of silently truncated.
 */
function password(fields, raw) {
  if (raw === undefined || raw === null || raw === "") {
    fields.password = "wajib diisi";
    return undefined;
  }
  if (typeof raw !== "string") {
    fields.password = "harus berupa teks";
    return undefined;
  }
  if (raw.trim().length === 0) {
    fields.password = "tidak boleh hanya spasi";
    return undefined;
  }
  if (raw.length < LIMITS.PASSWORD_MIN) {
    fields.password = `minimal ${LIMITS.PASSWORD_MIN} karakter`;
    return undefined;
  }
  if (Buffer.byteLength(raw, "utf8") > LIMITS.PASSWORD_MAX) {
    fields.password = `maksimal ${LIMITS.PASSWORD_MAX} byte`;
    return undefined;
  }
  return raw;
}

function email(fields, raw) {
  const v = str(fields, "email", raw, { max: LIMITS.EMAIL_MAX });
  if (v === undefined) return undefined;
  const lower = v.toLowerCase();
  if (!EMAIL_RE.test(lower)) {
    fields.email = "format email tidak valid";
    return undefined;
  }
  return lower;
}

/**
 * Login: no minimum length, so legacy passwords shorter than 8 characters still work.
 * Passwords above 72 bytes UTF-8 ARE rejected. The old routes accepted any length and bcrypt
 * compared only the first 72 bytes, so an account created with a longer password would be
 * locked out by this check. Decide compatibility before wiring this to the login route.
 */
export function validateLogin(body) {
  if (!isPlainObject(body)) return fail({ body: "harus berupa object JSON" });
  const fields = {};
  const e = email(fields, body.email);
  if (typeof body.password !== "string" || body.password.length === 0) fields.password = "wajib diisi";
  else if (Buffer.byteLength(body.password, "utf8") > LIMITS.PASSWORD_MAX) fields.password = `maksimal ${LIMITS.PASSWORD_MAX} byte`;
  if (Object.keys(fields).length) return fail(fields);
  return ok({ email: e, password: body.password });
}

/**
 * Signup / bootstrap owner / create admin. Only email, password and name are read;
 * a `role` or other key in the body is ignored, so the caller sets the role.
 */
export function validateRegistration(body) {
  if (!isPlainObject(body)) return fail({ body: "harus berupa object JSON" });
  const fields = {};
  const e = email(fields, body.email);
  const p = password(fields, body.password);
  const n = str(fields, "name", body.name, { max: LIMITS.NAME_MAX });
  if (Object.keys(fields).length) return fail(fields);
  return ok({ email: e, password: p, name: n });
}

/** Strip private columns from a users row. Never returns password_hash. */
export function toProfile(row) {
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role, createdAt: row.created_at };
}

// ─── Products ────────────────────────────────────────────

function validateSizes(fields, raw, { required }) {
  if (raw === undefined) {
    if (required) fields.sizes = "minimal satu ukuran";
    return undefined;
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    fields.sizes = "minimal satu ukuran";
    return undefined;
  }
  if (raw.length > LIMITS.MAX_SIZES) {
    fields.sizes = `maksimal ${LIMITS.MAX_SIZES} ukuran`;
    return undefined;
  }
  const seen = new Set();
  const out = [];
  raw.forEach((s, i) => {
    const k = `sizes[${i}]`;
    if (!isPlainObject(s)) {
      fields[k] = "harus berupa object";
      return;
    }
    const id = optionId(fields, `${k}.id`, s.id);
    const label = str(fields, `${k}.label`, s.label, { max: LIMITS.OPTION_LABEL_MAX });
    const stems = str(fields, `${k}.stems`, s.stems ?? "", { required: false, max: LIMITS.OPTION_LABEL_MAX });
    const m = s.priceMultiplier;
    if (typeof m !== "number" || !Number.isFinite(m) || m <= 0 || m > LIMITS.MULTIPLIER_MAX) {
      fields[`${k}.priceMultiplier`] = `harus angka > 0 dan <= ${LIMITS.MULTIPLIER_MAX}`;
    }
    if (id !== undefined) {
      if (seen.has(id)) fields[`${k}.id`] = "id ukuran duplikat";
      seen.add(id);
    }
    out.push({ id, label, stems: stems ?? "", priceMultiplier: m });
  });
  return out;
}

function validateAddons(fields, raw, { required }) {
  if (raw === undefined) {
    if (required) return [];
    return undefined;
  }
  if (!Array.isArray(raw)) {
    fields.addons = "harus berupa array";
    return undefined;
  }
  if (raw.length > LIMITS.MAX_ADDONS) {
    fields.addons = `maksimal ${LIMITS.MAX_ADDONS} addon`;
    return undefined;
  }
  const seen = new Set();
  const out = [];
  raw.forEach((a, i) => {
    const k = `addons[${i}]`;
    if (!isPlainObject(a)) {
      fields[k] = "harus berupa object";
      return;
    }
    const id = optionId(fields, `${k}.id`, a.id);
    const label = str(fields, `${k}.label`, a.label, { max: LIMITS.OPTION_LABEL_MAX });
    const price = money(fields, `${k}.price`, a.price);
    if (id !== undefined) {
      if (seen.has(id)) fields[`${k}.id`] = "id addon duplikat";
      seen.add(id);
    }
    out.push({ id, label, price });
  });
  return out;
}

function imageUrl(fields, raw) {
  const v = str(fields, "image", raw, { required: false, max: LIMITS.IMAGE_URL_MAX });
  if (v === undefined || v === "") return v;
  let u;
  try {
    u = new URL(v);
  } catch {
    fields.image = "URL gambar tidak valid";
    return undefined;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    fields.image = "URL gambar harus http(s)";
    return undefined;
  }
  return v;
}

/**
 * Product body for POST /api/admin/products (create-upsert, contract unchanged) when
 * partial=false, or PATCH /api/admin/products/:id when partial=true.
 * On create, `name`, `basePrice` and at least one size are required. Missing addons → [].
 * Wiring note: today's route substitutes default sizes/addons for empty arrays; the
 * decision to keep or drop that default belongs to the wiring step, not this validator.
 */
export function validateProductInput(body, { partial = false } = {}) {
  if (!isPlainObject(body)) return fail({ body: "harus berupa object JSON" });
  const fields = {};
  const value = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;

  if (!partial && has("id")) {
    const id = str(fields, "id", body.id, { max: LIMITS.PRODUCT_ID_MAX });
    if (id !== undefined && !ID_RE.test(id)) fields.id = "hanya huruf, angka, - atau _";
    else if (id !== undefined) value.id = id;
  }
  if (partial && has("id")) fields.id = "id produk tidak boleh diubah";

  if (!partial || has("name")) value.name = str(fields, "name", body.name, { max: LIMITS.PRODUCT_NAME_MAX });
  if (!partial || has("basePrice")) value.basePrice = money(fields, "basePrice", body.basePrice);
  if (has("description")) value.description = str(fields, "description", body.description, { required: false, max: LIMITS.DESCRIPTION_MAX });
  if (has("category")) value.category = str(fields, "category", body.category, { required: false, max: LIMITS.CATEGORY_MAX });
  if (has("image")) value.image = imageUrl(fields, body.image);
  if (!partial || has("sizes")) value.sizes = validateSizes(fields, body.sizes, { required: !partial });
  if (!partial || has("addons")) value.addons = validateAddons(fields, body.addons, { required: !partial });

  if (Object.keys(fields).length) return fail(fields);
  for (const k of Object.keys(value)) if (value[k] === undefined) delete value[k];
  return ok(value);
}

// ─── Payment methods (input for BE-07 replace-all) ───────

/** Validate the full list before any mutation. Empty list or duplicate id → 400. */
export function validatePaymentMethods(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return fail({ methods: "minimal satu metode pembayaran" });
  const fields = {};
  const seen = new Set();
  const out = raw.map((m, i) => {
    const k = `methods[${i}]`;
    if (!isPlainObject(m)) {
      fields[k] = "harus berupa object";
      return null;
    }
    const id = optionId(fields, `${k}.id`, m.id);
    const label = str(fields, `${k}.label`, m.label, { max: 100 }); // payment_methods.label VARCHAR(100)
    const detail = str(fields, `${k}.detail`, m.detail ?? "", { required: false, max: LIMITS.DESCRIPTION_MAX });
    if (m.needsProof !== undefined && typeof m.needsProof !== "boolean") fields[`${k}.needsProof`] = "harus boolean";
    if (id !== undefined) {
      if (seen.has(id)) fields[`${k}.id`] = "id metode duplikat";
      seen.add(id);
    }
    return { id, label, detail: detail ?? "", needsProof: m.needsProof === true };
  });
  if (Object.keys(fields).length) return fail(fields);
  return ok(out);
}

// ─── Orders ──────────────────────────────────────────────

/**
 * Validate POST /api/orders against snapshots loaded by the caller.
 * @param {object} body request body (CreateOrderInput)
 * @param {{ product: object | null, paymentMethods: Array<{id:string,needsProof:boolean}> }} ctx
 * Checks: product exists, size belongs to product, addons belong to product and are unique,
 * payment method is registered, needsProof=true requires a proof value. File content is
 * validated separately by uploads.js; this only checks presence and type.
 * Returns a value with totalPrice computed from the snapshot, never from the body.
 */
export function validateOrderInput(body, { product, paymentMethods }) {
  if (!isPlainObject(body)) return fail({ body: "harus berupa object JSON" });
  const fields = {};

  const productId = str(fields, "productId", body.productId, { max: LIMITS.PRODUCT_ID_MAX });
  const sizeId = str(fields, "sizeId", body.sizeId, { max: LIMITS.OPTION_ID_MAX });
  const customerName = str(fields, "customerName", body.customerName, { max: LIMITS.NAME_MAX });
  const customerPhone = str(fields, "customerPhone", body.customerPhone, { max: LIMITS.PHONE_MAX });
  if (customerPhone !== undefined && !PHONE_RE.test(customerPhone)) fields.customerPhone = "format nomor telepon tidak valid";
  const customerAddress = str(fields, "customerAddress", body.customerAddress, { max: LIMITS.ADDRESS_MAX });
  const paymentMethod = str(fields, "paymentMethod", body.paymentMethod, { max: LIMITS.OPTION_ID_MAX });
  const description = str(fields, "description", body.description ?? "", { required: false, max: LIMITS.DESCRIPTION_MAX }) ?? "";

  let addonIds = [];
  if (body.selectedAddonIds !== undefined && body.selectedAddonIds !== null) {
    if (!Array.isArray(body.selectedAddonIds) || body.selectedAddonIds.some((a) => typeof a !== "string")) {
      fields.selectedAddonIds = "harus array id addon";
    } else {
      addonIds = body.selectedAddonIds;
      if (new Set(addonIds).size !== addonIds.length) fields.selectedAddonIds = "addon duplikat";
    }
  }

  for (const key of ["referenceImageBase64", "paymentProofBase64"]) {
    const v = body[key];
    if (v !== undefined && v !== null && typeof v !== "string") fields[key] = "harus string data URL atau null";
  }

  let size;
  if (productId !== undefined) {
    if (!product || product.id !== productId) {
      fields.productId = "produk tidak ditemukan";
    } else {
      const sizes = Array.isArray(product.sizes) ? product.sizes : [];
      const addons = Array.isArray(product.addons) ? product.addons : [];
      if (sizeId !== undefined) {
        size = sizes.find((s) => s?.id === sizeId);
        if (!size) fields.sizeId = "ukuran tidak tersedia untuk produk ini";
      }
      if (!fields.selectedAddonIds) {
        const unknown = addonIds.filter((id) => !addons.some((a) => a?.id === id));
        if (unknown.length) fields.selectedAddonIds = "addon tidak tersedia untuk produk ini";
      }
    }
  }

  let method;
  if (paymentMethod !== undefined) {
    method = (paymentMethods ?? []).find((m) => m.id === paymentMethod);
    if (!method) fields.paymentMethod = "metode pembayaran tidak terdaftar";
    else if (method.needsProof && (typeof body.paymentProofBase64 !== "string" || body.paymentProofBase64 === "")) {
      fields.paymentProofBase64 = "bukti pembayaran wajib untuk metode ini";
    }
  }

  if (Object.keys(fields).length) return fail(fields);

  const addonTotal = addonIds.reduce((sum, id) => sum + product.addons.find((a) => a.id === id).price, 0);
  const totalPrice = Math.round(product.basePrice * size.priceMultiplier) + addonTotal;
  if (!Number.isInteger(totalPrice) || totalPrice < 0 || totalPrice > LIMITS.MONEY_MAX) {
    return fail({ totalPrice: "total di luar jangkauan" });
  }

  return ok({
    productId, sizeId, customerName, customerPhone, customerAddress, paymentMethod,
    paymentMethodLabel: method.label,
    description,
    selectedAddonIds: addonIds,
    referenceImageBase64: body.referenceImageBase64 || null,
    paymentProofBase64: body.paymentProofBase64 || null,
    totalPrice,
  });
}
