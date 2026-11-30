// JSON 404 + error middleware (BE-08). Register after all routes.
// Clients never receive exception messages, SQL details, or stacks.

export function notFoundHandler(req, res) {
  res.status(404).json({ error: "Endpoint tidak ditemukan" });
}

// Express recognises error middleware by its 4-argument signature; keep `next`.
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  // body-parser: malformed JSON
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Body JSON tidak valid" });
  }
  // body-parser: body above express.json limit
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: "Ukuran request terlalu besar" });
  }
  // Other client errors raised by body-parser (unsupported charset/encoding, aborted request)
  const status = Number(err?.status ?? err?.statusCode);
  if (err?.expose === true && Number.isInteger(status) && status >= 400 && status < 500) {
    return res.status(status).json({ error: "Request tidak valid" });
  }

  console.error(`Unhandled error ${req.method} ${req.path}:`, err?.message ?? err);
  return res.status(500).json({ error: "Terjadi kesalahan pada server" });
}
