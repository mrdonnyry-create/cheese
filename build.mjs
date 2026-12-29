// Build script for 《列國棋局》Kingdoms Gambit web.
//
//   bun build.mjs        (or: bun run build)
//
// Steps:
//   1. bun build src/client/main.ts  -> dist/app.js
//   2. Embed index.html / app.js / style.css / manifest / sw.js / icons /
//      portraits (public/*.webp) into src/worker/assets.ts (generated;
//      never hand-edit it).
//   3. bun build src/worker/worker.ts -> dist/worker.js (single file,
//      exports RoomDO + default fetch handler).
//   4. Write dist/deploy-metadata.json for Cloudflare API script upload
//      (bindings + migrations). Set ROOMS_KV_ID to the real KV namespace
//      id before uploading; otherwise a placeholder is emitted.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");
mkdirSync(dist, { recursive: true });

function bunBuild(entry, outfile, extra = []) {
  try {
    execFileSync(
      "bun",
      ["build", entry, "--outfile", outfile, "--target", "browser", "--format", "esm", ...extra],
      { cwd: root, stdio: "inherit" },
    );
  } catch {
    console.error(`\nbuild failed: bun build ${entry}`);
    console.error("Is bun installed and are core/client sources present?");
    process.exit(1);
  }
}

function requireFile(rel, hint) {
  if (!existsSync(join(root, rel))) {
    console.error(`missing ${rel}${hint ? ` — ${hint}` : ""}`);
    process.exit(1);
  }
}

// 1. Frontend bundle ---------------------------------------------------------
requireFile("index.html", "frontend entry page");
requireFile("src/client/main.ts", "frontend entry");
bunBuild("src/client/main.ts", "dist/app.js", ["--minify"]);

// 2. Embed static assets -----------------------------------------------------
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};
const TEXT_EXTS = new Set([".html", ".js", ".css", ".webmanifest", ".json", ".svg"]);

const assets = {};
let totalBytes = 0;

function addAsset(urlPath, filePath, { optional = false } = {}) {
  const abs = join(root, filePath);
  if (!existsSync(abs)) {
    if (optional) {
      console.warn(`warn: skipping missing asset ${filePath}`);
      return;
    }
    console.error(`missing asset ${filePath}`);
    process.exit(1);
  }
  const ext = extname(filePath).toLowerCase();
  const buf = readFileSync(abs);
  if (TEXT_EXTS.has(ext)) {
    const text = buf.toString("utf8");
    // Guard against the double-encoded UTF-8 seen in the old chunk-uploaded
    // deployment (列國棋局 -> åˆ—åœ‹æ£‹å±€). Fail the build instead of
    // shipping mojibake assets again.
    if (text.includes("åˆ—åœ‹æ£‹å±€")) {
      console.error(`double-encoded UTF-8 detected in ${filePath}`);
      process.exit(1);
    }
  }
  totalBytes += buf.length;
  assets[urlPath] = {
    contentType: CONTENT_TYPES[ext] ?? "application/octet-stream",
    encoding: TEXT_EXTS.has(ext) ? "text" : "base64",
    body: TEXT_EXTS.has(ext) ? buf.toString("utf8") : buf.toString("base64"),
  };
}

addAsset("/index.html", "index.html");
addAsset("/app.js", "dist/app.js");
// The client bundle is ESM (it exports formatLog); loading it with a classic
// script tag throws "Unexpected token 'export'" and leaves the boot screen up.
if (/\bexport\s*\{/.test(assets["/app.js"].body) && !assets["/index.html"].body.includes('type="module"')) {
  console.error('index.html must load /app.js with type="module"');
  process.exit(1);
}
addAsset("/style.css", "src/client/style.css", { optional: true });
addAsset("/manifest.webmanifest", "public/manifest.webmanifest", { optional: true });
addAsset("/sw.js", "public/sw.js", { optional: true });
addAsset("/favicon.ico", "public/favicon.ico", { optional: true });

for (const dir of ["public/icons"]) {
  const abs = join(root, dir);
  if (!existsSync(abs)) continue;
  for (const name of readdirSync(abs).sort()) {
    addAsset(`/icons/${name}`, `${dir}/${name}`);
  }
}
const publicDir = join(root, "public");
if (existsSync(publicDir)) {
  for (const name of readdirSync(publicDir).sort()) {
    if (/\.(webp|png|svg)$/i.test(name)) addAsset(`/${name}`, `public/${name}`);
  }
}

// Binary assets (portraits/icons) are not in the Git repo (snapshot push is
// text-only); they live embedded in the committed src/worker/assets.ts.
// Preserve any base64 entries whose source file is absent so a CI build
// (Cloudflare Workers Builds) keeps the images.
try {
  const prev = readFileSync(join(root, "src/worker/assets.ts"), "utf8");
  const m = prev.match(/= (\{.*\});\s*$/s);
  if (m) {
    const prevAssets = JSON.parse(m[1]);
    for (const [k, v] of Object.entries(prevAssets)) {
      if (v.encoding === "base64" && !(k in assets)) assets[k] = v;
    }
  }
} catch {}

const assetsTs =
  "// GENERATED by build.mjs — do not hand-edit. Regenerate with: bun build.mjs\n" +
  "export interface EmbeddedAsset {\n" +
  "  contentType: string;\n" +
  '  encoding: "text" | "base64";\n' +
  "  body: string;\n" +
  "}\n\n" +
  `export const ASSETS: Record<string, EmbeddedAsset> = ${JSON.stringify(assets)};\n`;
writeFileSync(join(root, "src/worker/assets.ts"), assetsTs);
console.log(
  `assets: ${Object.keys(assets).length} files, ${(totalBytes / 1024).toFixed(0)} KiB raw -> src/worker/assets.ts`,
);

// 3. Worker bundle -----------------------------------------------------------
bunBuild("src/worker/worker.ts", "dist/worker.js");
const workerBytes = statSync(join(dist, "worker.js")).size;
console.log(`worker: dist/worker.js ${(workerBytes / 1024).toFixed(0)} KiB`);
if (workerBytes > 10 * 1024 * 1024) {
  console.warn("warn: worker exceeds the 10 MiB paid-plan script size limit");
} else if (workerBytes > 3 * 1024 * 1024) {
  console.warn("warn: worker exceeds the 3 MiB free-plan script size limit (gzip may still fit)");
}

// 4. Deploy metadata (Cloudflare Workers script-upload API) ------------------
const kvId = process.env.ROOMS_KV_ID || "REPLACE_WITH_KV_NAMESPACE_ID";
if (kvId === "REPLACE_WITH_KV_NAMESPACE_ID") {
  console.warn("warn: ROOMS_KV_ID not set; deploy metadata contains a placeholder KV id");
}
const metadata = {
  name: "lieguo",
  main_module: "worker.js",
  compatibility_date: "2026-12-01",
  bindings: [
    { type: "durable_object_namespace", name: "ROOM", class_name: "RoomDO" },
    { type: "kv_namespace", name: "ROOMS", namespace_id: kvId },
  ],
  migrations: { new_tag: "v1", new_sqlite_classes: ["RoomDO"] },
};
writeFileSync(join(dist, "deploy-metadata.json"), JSON.stringify(metadata, null, 2) + "\n");
console.log("metadata: dist/deploy-metadata.json");
console.log(JSON.stringify(metadata, null, 2));
