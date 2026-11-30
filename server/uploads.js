// Pure data URL validator for reference/proof images (BE-03, partial).
// No disk writes, ACL, or URL changes here. Checks: strict data URL + base64 syntax,
// declared MIME in the allowlist, file signature matches the declared MIME, decoded size limit.
// A matching signature does not prove the whole image decodes; full decoding is out of scope.

import zlib from "node:zlib";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MiB decoded

export const ALLOWED_MIME = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
});

export class UploadError extends Error {
  /**
   * @param {400 | 413 | 415} status
   * @param {string} code
   * @param {string} message safe for clients
   */
  constructor(status, code, message) {
    super(message);
    this.name = "UploadError";
    this.status = status;
    this.code = code;
  }
}

const DATA_URL_RE = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,(.*)$/is;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

// Container structure checks. Each walks the format's segments/chunks with bounds checks
// and requires a real image header, so magic bytes or empty chunks are not enough.
// None of them decode pixel data.

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// JPEG: SOI, then length-prefixed segments in bounds; a SOFn frame header with
// non-zero size and 1–4 components before SOS; entropy data after SOS; EOI at the end.
function isJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return false;
  let i = 2;
  let sawFrame = false;
  while (i < buf.length) {
    if (buf[i] !== 0xff) return false;
    while (i < buf.length && buf[i] === 0xff) i++; // fill bytes
    if (i >= buf.length) return false;
    const marker = buf[i++];
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // standalone markers
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x00) return false; // SOI/EOI/stuffing before SOS
    if (i + 2 > buf.length) return false;
    const len = buf.readUInt16BE(i);
    if (len < 2 || i + len > buf.length) return false;
    const seg = i + 2;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (len < 8) return false;
      const height = buf.readUInt16BE(seg + 1);
      const width = buf.readUInt16BE(seg + 3);
      const components = buf[seg + 5];
      if (width === 0 || height === 0 || components < 1 || components > 4 || len !== 8 + 3 * components) return false;
      sawFrame = true;
    }
    if (marker === 0xda) {
      if (!sawFrame || len < 6) return false;
      const dataStart = i + len;
      // At least one byte of entropy-coded data, then EOI as the last two bytes.
      return buf.length >= dataStart + 3 && buf[buf.length - 2] === 0xff && buf[buf.length - 1] === 0xd9;
    }
    i += len;
  }
  return false;
}

// PNG: signature, IHDR first (13 bytes, non-zero size, valid depth/colour type), every chunk
// in bounds with a valid CRC, at least one non-empty IDAT, then IEND. Bytes after IEND are ignored.
function isPng(buf) {
  if (buf.length < 8 + 25 + 12 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  let i = 8;
  let first = true;
  let sawData = false;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString("latin1", i + 4, i + 8);
    const end = i + 12 + len;
    if (end > buf.length) return false;
    if (zlib.crc32(buf.subarray(i + 4, i + 8 + len)) !== buf.readUInt32BE(i + 8 + len)) return false;
    if (first) {
      if (type !== "IHDR" || len !== 13) return false;
      const width = buf.readUInt32BE(i + 8);
      const height = buf.readUInt32BE(i + 12);
      const depth = buf[i + 16];
      const colour = buf[i + 17];
      const validDepths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }[colour];
      if (width === 0 || height === 0 || !validDepths || !validDepths.includes(depth)) return false;
      first = false;
    } else if (type === "IDAT") {
      if (len > 0) sawData = true;
    } else if (type === "IEND") {
      return len === 0 && sawData;
    } else if (type === "IHDR") {
      return false;
    }
    i = end;
  }
  return false;
}

// Parse one WebP bitstream chunk header (VP8 lossy or VP8L lossless).
function isWebpBitstream(fourcc, buf, start, len) {
  if (fourcc === "VP8 ") {
    // 3-byte frame tag, start code 9D 01 2A, 14-bit width/height.
    if (len < 10 || (buf[start] & 1) !== 0) return false; // must be a key frame
    if (buf[start + 3] !== 0x9d || buf[start + 4] !== 0x01 || buf[start + 5] !== 0x2a) return false;
    const width = buf.readUInt16LE(start + 6) & 0x3fff;
    const height = buf.readUInt16LE(start + 8) & 0x3fff;
    return width > 0 && height > 0;
  }
  if (fourcc === "VP8L") {
    // Signature 0x2F, then 14-bit width-1/height-1, alpha bit, 3-bit version that must be 0.
    if (len < 5 || buf[start] !== 0x2f) return false;
    return (buf[start + 4] >> 5) === 0;
  }
  return false;
}

// ANMF frame: 16-byte frame header (offsets, 24-bit width-1/height-1, duration, flags), then
// nested chunks that must stay inside the frame. Optional ALPH/unknown chunks are skipped; the
// frame is valid only if it holds exactly one valid VP8/VP8L bitstream.
function isAnmfFrame(buf, start, len) {
  if (len < 16 + 8) return false;
  const frameEnd = start + len;
  let j = start + 16;
  let bitstreams = 0;
  while (j < frameEnd) {
    if (j + 8 > frameEnd) return false;
    const fourcc = buf.toString("latin1", j, j + 4);
    const clen = buf.readUInt32LE(j + 4);
    const cstart = j + 8;
    const cend = cstart + clen + (clen & 1);
    if (cstart + clen > frameEnd || cend > frameEnd) return false;
    if (fourcc === "VP8 " || fourcc === "VP8L") {
      if (!isWebpBitstream(fourcc, buf, cstart, clen)) return false;
      bitstreams++;
    } else if (fourcc === "ANMF" || fourcc === "VP8X") {
      return false;
    }
    j = cend;
  }
  return bitstreams === 1;
}

// WebP: RIFF size equals the buffer, chunks in bounds (padded to even), first chunk VP8/VP8L/VP8X.
// VP8X (extended) needs a valid VP8/VP8L bitstream chunk (static) or ANMF frames that each
// contain a valid nested bitstream (animated). A frame header alone is never an image.
function isWebp(buf) {
  if (buf.length < 12 || buf.toString("latin1", 0, 4) !== "RIFF" || buf.toString("latin1", 8, 12) !== "WEBP") return false;
  if (buf.readUInt32LE(4) + 8 !== buf.length) return false;
  let i = 12;
  let index = 0;
  let extended = false;
  let sawImage = false;
  while (i < buf.length) {
    if (i + 8 > buf.length) return false;
    const fourcc = buf.toString("latin1", i, i + 4);
    const len = buf.readUInt32LE(i + 4);
    const start = i + 8;
    const end = start + len + (len & 1);
    if (start + len > buf.length || end > buf.length) return false;
    if (index === 0) {
      if (fourcc === "VP8X") {
        if (len < 10) return false;
        extended = true;
      } else if (isWebpBitstream(fourcc, buf, start, len)) {
        sawImage = true;
      } else {
        return false;
      }
    } else if (extended && (fourcc === "VP8 " || fourcc === "VP8L")) {
      if (!isWebpBitstream(fourcc, buf, start, len)) return false;
      sawImage = true;
    } else if (extended && fourcc === "ANMF") {
      if (!isAnmfFrame(buf, start, len)) return false;
      sawImage = true;
    }
    i = end;
    index++;
  }
  return sawImage;
}

function detectMime(buf) {
  if (isJpeg(buf)) return "image/jpeg";
  if (isPng(buf)) return "image/png";
  if (isWebp(buf)) return "image/webp";
  return null;
}

function decodedLength(b64) {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return (b64.length / 4) * 3 - pad;
}

/**
 * Validate one optional upload.
 * @param {unknown} dataUrl value from the request body
 * @param {{ required?: boolean, field?: string, maxBytes?: number }} [opts]
 * @returns {null | { mime: string, ext: string, buffer: Buffer, size: number }} null when absent and not required
 * @throws {UploadError} 400 malformed, 413 too large, 415 unsupported or mismatched type
 */
export function validateImageDataUrl(dataUrl, { required = false, field = "file", maxBytes = MAX_UPLOAD_BYTES } = {}) {
  if (dataUrl === undefined || dataUrl === null || dataUrl === "") {
    if (required) throw new UploadError(400, "file_required", `${field} wajib diunggah`);
    return null;
  }
  if (typeof dataUrl !== "string") throw new UploadError(400, "file_malformed", `${field} harus berupa data URL`);

  const match = DATA_URL_RE.exec(dataUrl);
  if (!match) throw new UploadError(400, "file_malformed", `${field} bukan data URL base64 yang valid`);
  const declared = match[1].toLowerCase();
  const b64 = match[2];

  if (!Object.prototype.hasOwnProperty.call(ALLOWED_MIME, declared)) {
    throw new UploadError(415, "file_type_unsupported", `${field}: hanya JPEG, PNG, atau WebP`);
  }
  if (b64.length === 0 || b64.length % 4 !== 0 || !BASE64_RE.test(b64)) {
    throw new UploadError(400, "file_malformed", `${field}: data base64 tidak valid`);
  }
  // Check size before decoding so an oversize payload is not materialised.
  if (decodedLength(b64) > maxBytes) {
    throw new UploadError(413, "file_too_large", `${field}: ukuran maksimal ${Math.floor(maxBytes / (1024 * 1024))} MiB`);
  }

  const buffer = Buffer.from(b64, "base64");
  const detected = detectMime(buffer);
  if (!detected) throw new UploadError(415, "file_type_unsupported", `${field}: isi file bukan JPEG, PNG, atau WebP`);
  if (detected !== declared) throw new UploadError(415, "file_type_mismatch", `${field}: tipe file tidak cocok dengan isinya`);

  return { mime: detected, ext: ALLOWED_MIME[detected], buffer, size: buffer.length };
}
