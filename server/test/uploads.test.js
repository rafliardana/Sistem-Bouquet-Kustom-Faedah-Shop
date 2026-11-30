import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";

import { validateImageDataUrl, UploadError, MAX_UPLOAD_BYTES } from "../uploads.js";

// Real 2x2 images generated with ffmpeg (synthetic, no user content).
const JPEG_B64 = "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYwLjMxLjEwMgD/2wBDAAgKCgsKCw0NDQ0NDRAPEBAQEBAQEBAQEBASEhIVFRUSEhIQEBISFBQVFRcXFxUVFRUXFxkZGR4eHBwjIyQrKzP/xABMAAEBAAAAAAAAAAAAAAAAAAAABgEBAQAAAAAAAAAAAAAAAAAABgcQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAACAAIDASIAAhEAAxEA/9oADAMBAAIRAxEAPwCLAFF/f//Z";
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAD0lEQVR4nGNgqGcAIQgFAA3yAf0TIoIjAAAAAElFTkSuQmCC";
const WEBP_B64 = "UklGRhwAAABXRUJQVlA4TA8AAAAvAUAAAAcQ0f/+ByKi/wEA";
const PDF_B64 = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n").toString("base64");

const url = (mime, b64) => `data:${mime};base64,${b64}`;

function expectError(fn, status, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof UploadError, `harus UploadError, dapat ${err?.name}`);
    assert.equal(err.status, status);
    if (code) assert.equal(err.code, code);
    return true;
  });
}

test("JPEG, PNG, WebP valid diterima dengan mime/ext/size", () => {
  const cases = [["image/jpeg", JPEG_B64, "jpg"], ["image/png", PNG_B64, "png"], ["image/webp", WEBP_B64, "webp"]];
  for (const [mime, b64, ext] of cases) {
    const r = validateImageDataUrl(url(mime, b64));
    assert.equal(r.mime, mime);
    assert.equal(r.ext, ext);
    assert.equal(r.size, Buffer.from(b64, "base64").length);
    assert.ok(Buffer.isBuffer(r.buffer));
  }
});

test("MIME dalam data URL tidak case-sensitive", () => {
  assert.equal(validateImageDataUrl(url("IMAGE/PNG", PNG_B64)).mime, "image/png");
});

test("kosong: null bila opsional, 400 bila wajib", () => {
  assert.equal(validateImageDataUrl(undefined), null);
  assert.equal(validateImageDataUrl(null), null);
  assert.equal(validateImageDataUrl(""), null);
  expectError(() => validateImageDataUrl(null, { required: true, field: "paymentProof" }), 400, "file_required");
});

test("bukan data URL / base64 rusak -> 400", () => {
  expectError(() => validateImageDataUrl(123), 400, "file_malformed");
  expectError(() => validateImageDataUrl("https://example.test/a.png"), 400, "file_malformed");
  expectError(() => validateImageDataUrl("data:image/png," + PNG_B64), 400, "file_malformed");
  expectError(() => validateImageDataUrl(url("image/png", "")), 400, "file_malformed");
  expectError(() => validateImageDataUrl(url("image/png", "iVBORw0K!!!=")), 400, "file_malformed");
  expectError(() => validateImageDataUrl(url("image/png", PNG_B64.slice(0, -1))), 400, "file_malformed");
});

test("PDF, SVG, GIF ditolak 415", () => {
  expectError(() => validateImageDataUrl(url("application/pdf", PDF_B64)), 415, "file_type_unsupported");
  expectError(() => validateImageDataUrl(url("image/svg+xml", Buffer.from("<svg/>").toString("base64"))), 415, "file_type_unsupported");
  expectError(() => validateImageDataUrl(url("image/gif", Buffer.from("GIF89a").toString("base64"))), 415, "file_type_unsupported");
});

test("PDF yang mengaku image/png ditolak 415", () => {
  expectError(() => validateImageDataUrl(url("image/png", PDF_B64)), 415, "file_type_unsupported");
});

test("MIME dideklarasikan tidak cocok dengan signature -> 415 mismatch", () => {
  expectError(() => validateImageDataUrl(url("image/jpeg", PNG_B64)), 415, "file_type_mismatch");
  expectError(() => validateImageDataUrl(url("image/webp", JPEG_B64)), 415, "file_type_mismatch");
});

test("header pendek atau terpotong tidak dianggap gambar valid", () => {
  const pngMagicOnly = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
  expectError(() => validateImageDataUrl(url("image/png", pngMagicOnly)), 415);
  const jpegNoEoi = Buffer.from(JPEG_B64, "base64").subarray(0, 40).toString("base64");
  expectError(() => validateImageDataUrl(url("image/jpeg", jpegNoEoi)), 415);
  const webpBuf = Buffer.from(WEBP_B64, "base64");
  const webpTruncated = webpBuf.subarray(0, webpBuf.length - 4).toString("base64");
  expectError(() => validateImageDataUrl(url("image/webp", webpTruncated)), 415);
});

// R-17: marker-only / empty-chunk payloads must be rejected (415), not just short buffers.
const WEBP_LOSSY_B64 = "UklGRjgAAABXRUJQVlA4ICwAAABwAQCdASoCAAIAAsBMJaACdAFAAAD+80uX/t2f/+3Z//7dn/XtztWx+AAAAA==";

function riff(chunks) {
  const body = Buffer.concat([Buffer.from("WEBP"), ...chunks]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
function chunk(fourcc, payload) {
  const h = Buffer.alloc(8);
  h.write(fourcc, 0, "latin1");
  h.writeUInt32LE(payload.length, 4);
  return Buffer.concat([h, payload, payload.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}
const b64 = (buf) => buf.toString("base64");

test("WebP lossy (VP8) valid diterima", () => {
  assert.equal(validateImageDataUrl(url("image/webp", WEBP_LOSSY_B64)).mime, "image/webp");
});

test("R-17: JPEG 4 byte FF D8 FF D9 ditolak 415", () => {
  expectError(() => validateImageDataUrl(url("image/jpeg", b64(Buffer.from([0xff, 0xd8, 0xff, 0xd9])))), 415);
});

test("R-17: JPEG tanpa frame header, segment keluar batas, atau tanpa data scan ditolak", () => {
  const jpeg = Buffer.from(JPEG_B64, "base64");
  // APP0 only, then EOI: no SOF/SOS.
  const app0Only = Buffer.concat([jpeg.subarray(0, 2 + 2 + 16), Buffer.from([0xff, 0xd9])]);
  expectError(() => validateImageDataUrl(url("image/jpeg", b64(app0Only))), 415);
  // Segment length points past the end of the buffer.
  const badLen = Buffer.from(jpeg);
  badLen.writeUInt16BE(0xfff0, 4);
  expectError(() => validateImageDataUrl(url("image/jpeg", b64(badLen))), 415);
  // SOF with zero width.
  const sofAt = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
  const zeroWidth = Buffer.from(jpeg);
  zeroWidth.writeUInt16BE(0, sofAt + 2 + 2 + 3);
  expectError(() => validateImageDataUrl(url("image/jpeg", b64(zeroWidth))), 415);
  // SOS header followed directly by EOI (no entropy data).
  const sosAt = jpeg.indexOf(Buffer.from([0xff, 0xda]));
  const sosLen = jpeg.readUInt16BE(sosAt + 2);
  const noScan = Buffer.concat([jpeg.subarray(0, sosAt + 2 + sosLen), Buffer.from([0xff, 0xd9])]);
  expectError(() => validateImageDataUrl(url("image/jpeg", b64(noScan))), 415);
});

test("R-17: WebP 20 byte dengan chunk VP8 kosong ditolak 415", () => {
  const empty = riff([chunk("VP8 ", Buffer.alloc(0))]);
  assert.equal(empty.length, 20);
  expectError(() => validateImageDataUrl(url("image/webp", b64(empty))), 415);
  expectError(() => validateImageDataUrl(url("image/webp", b64(riff([chunk("VP8L", Buffer.alloc(0))])))), 415);
  expectError(() => validateImageDataUrl(url("image/webp", b64(riff([chunk("VP8X", Buffer.alloc(10))])))), 415, undefined);
});

test("R-17: WebP chunk length keluar batas, start code salah, atau VP8L signature salah ditolak", () => {
  const lossy = Buffer.from(WEBP_LOSSY_B64, "base64");
  const overrun = Buffer.from(lossy);
  overrun.writeUInt32LE(0xffff, 16); // chunk length > file
  expectError(() => validateImageDataUrl(url("image/webp", b64(overrun))), 415);
  const badStart = Buffer.from(lossy);
  badStart[23] = 0x00; // 9D 01 2A start code broken
  expectError(() => validateImageDataUrl(url("image/webp", b64(badStart))), 415);
  const lossless = Buffer.from(WEBP_B64, "base64");
  const badSig = Buffer.from(lossless);
  badSig[20] = 0x00; // VP8L signature 0x2F
  expectError(() => validateImageDataUrl(url("image/webp", b64(badSig))), 415);
});

// Extended WebP fixtures generated with ffmpeg (2x2, synthetic).
// Static: VP8X + ALPH + VP8. Animated: VP8X + ANIM + 2x ANMF[VP8L].
const WEBP_EXT_STATIC_B64 = "UklGRlgAAABXRUJQVlA4WAoAAAAQAAAAAQAAAQAAQUxQSAUAAAAAf39/fwBWUDggLAAAAJABAJ0BKgIAAgACwEwloAJ0ugADmAD+7kMf7mxzi3BX/20P/1of/rQ/6UAA";
const WEBP_ANIM_B64 = "UklGRp4AAABXRUJQVlA4WAoAAAASAAAAAQAAAQAAQU5JTQYAAAD/////AABBTk1GNgAAAAAAAAAAAAEAAAEAAPQBAAJWUDhMHgAAAC8BQAAAFzD/AoIi/0eb//kPNAsK27ZBYXEQ0f/IA0FOTUY0AAAAAAAAAAAAAQAAAQAA9AEAAFZQOEwcAAAALwFAABAXIBBIYZM//wKCIv9Hm/+AvcEYRPQ/BA==";

test("extended WebP statis (VP8X+ALPH+VP8) dan animasi (ANMF berisi VP8L) diterima", () => {
  assert.equal(validateImageDataUrl(url("image/webp", WEBP_EXT_STATIC_B64)).mime, "image/webp");
  assert.equal(validateImageDataUrl(url("image/webp", WEBP_ANIM_B64)).mime, "image/webp");
});

test("R-17: ANMF tanpa nested bitstream, nested kosong, atau nested keluar batas ditolak 415", () => {
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 2; // animation flag
  const anim = chunk("ANIM", Buffer.alloc(6));
  const frameHeader = Buffer.alloc(16);
  const lossless = Buffer.from(WEBP_B64, "base64");
  const vp8lPayload = lossless.subarray(20, 20 + lossless.readUInt32LE(16));
  const anmf = (...nested) => chunk("ANMF", Buffer.concat([frameHeader, ...nested]));

  // Reviewer reproduction: 68-byte VP8X + ANIM + header-only ANMF.
  const headerOnly = riff([chunk("VP8X", vp8x), anim, anmf()]);
  assert.equal(headerOnly.length, 68);
  expectError(() => validateImageDataUrl(url("image/webp", b64(headerOnly))), 415);
  // Nested VP8L / VP8 chunk with zero length.
  expectError(() => validateImageDataUrl(url("image/webp", b64(riff([chunk("VP8X", vp8x), anim, anmf(chunk("VP8L", Buffer.alloc(0)))])))), 415);
  expectError(() => validateImageDataUrl(url("image/webp", b64(riff([chunk("VP8X", vp8x), anim, anmf(chunk("VP8 ", Buffer.alloc(0)))])))), 415);
  // Only ALPH inside the frame, no bitstream.
  expectError(() => validateImageDataUrl(url("image/webp", b64(riff([chunk("VP8X", vp8x), anim, anmf(chunk("ALPH", Buffer.alloc(4)))])))), 415);
  // Nested chunk length runs past the end of the frame.
  const overrunNested = chunk("VP8L", vp8lPayload);
  overrunNested.writeUInt32LE(vp8lPayload.length + 64, 4);
  expectError(() => validateImageDataUrl(url("image/webp", b64(riff([chunk("VP8X", vp8x), anim, anmf(overrunNested)])))), 415);
  // Truncated nested header (fewer than 8 bytes after the frame header).
  expectError(() => validateImageDataUrl(url("image/webp", b64(riff([chunk("VP8X", vp8x), anim, anmf(Buffer.from("VP8L"))])))), 415);
  // One valid frame followed by an empty frame: every frame must hold a bitstream.
  const good = anmf(chunk("VP8L", vp8lPayload));
  expectError(() => validateImageDataUrl(url("image/webp", b64(riff([chunk("VP8X", vp8x), anim, good, anmf()])))), 415);
  // Sanity: the same builder with a valid nested VP8L is accepted.
  assert.equal(validateImageDataUrl(url("image/webp", b64(riff([chunk("VP8X", vp8x), anim, good])))).mime, "image/webp");
});

test("R-17: PNG tanpa IDAT/IEND, CRC salah, atau IHDR dimensi nol ditolak", () => {
  const png = Buffer.from(PNG_B64, "base64");
  const headerOnly = png.subarray(0, 8 + 25);
  expectError(() => validateImageDataUrl(url("image/png", b64(Buffer.concat([headerOnly, Buffer.alloc(12)])))), 415);
  const badCrc = Buffer.from(png);
  badCrc[8 + 8 + 13] ^= 0xff;
  expectError(() => validateImageDataUrl(url("image/png", b64(badCrc))), 415);
  const zeroWidth = Buffer.from(png);
  zeroWidth.writeUInt32BE(0, 16);
  zeroWidth.writeUInt32BE(zlib.crc32(zeroWidth.subarray(12, 29)), 29); // valid CRC, invalid content
  expectError(() => validateImageDataUrl(url("image/png", b64(zeroWidth))), 415);
});

test("tepat 5 MiB diterima, 5 MiB + 1 byte ditolak 413", () => {
  const png = Buffer.from(PNG_B64, "base64");
  const atLimit = Buffer.concat([png, Buffer.alloc(MAX_UPLOAD_BYTES - png.length)]);
  assert.equal(atLimit.length, MAX_UPLOAD_BYTES);
  assert.equal(validateImageDataUrl(url("image/png", atLimit.toString("base64"))).size, MAX_UPLOAD_BYTES);
  const over = Buffer.concat([atLimit, Buffer.alloc(1)]);
  expectError(() => validateImageDataUrl(url("image/png", over.toString("base64"))), 413, "file_too_large");
});

test("dua file mendekati limit: overhead base64 tetap di bawah body limit 15mb", () => {
  // 2 x 5 MiB decoded -> base64 ~13.98 MB; JSON limit "15mb" = 15 * 1024 * 1024 bytes.
  const b64Len = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4;
  const overhead = 2 * ("data:image/jpeg;base64,".length + b64Len) + 2048;
  assert.ok(overhead < 15 * 1024 * 1024, `payload ${overhead} melebihi limit JSON`);
});
