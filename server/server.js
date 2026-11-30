// Entrypoint: validate config, then create pool, upload dir, init/seed and listen.
// Routes live in app.js so tests can import them without these side effects.
import "dotenv/config";
import { mkdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

import { loadConfig, ConfigError } from "./config.js";
import { configureAuth } from "./auth.js";
import { initPool, initDatabase, query, queryOne, queryAll } from "./db.js";
import { runSeeds } from "./seed.js";
import { createApp } from "./app.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

async function start() {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      // Names the invalid keys only; values are never printed.
      console.error(`❌ ${err.message}`);
      console.error("   Lihat server/.env.example. Server tidak dijalankan.");
      process.exit(1);
    }
    throw err;
  }

  try {
    configureAuth({ jwtSecret: config.jwtSecret });
    initPool(config.databaseUrl);

    // Ensure upload directory exists
    const uploadPath = join(__dirname, config.uploadDir);
    mkdirSync(uploadPath, { recursive: true });

    const app = createApp({ db: { query, queryOne, queryAll }, uploadPath });

    await initDatabase();
    await runSeeds();
    app.listen(config.port, () => {
      console.log(`\n🚀 Faedah Shop Server running at http://localhost:${config.port}`);
      console.log(`   API base: http://localhost:${config.port}/api`);
      console.log(`   Uploads:  http://localhost:${config.port}/uploads/\n`);
    });
  } catch (err) {
    console.error("Failed to start server:", err.message);
    process.exit(1);
  }
}

start();
