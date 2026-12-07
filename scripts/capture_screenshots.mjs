import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("/Users/gunner/workspace/VP/Flatnation/Web/node_modules/playwright");

const distDir = path.resolve("dist");
const outDir = path.resolve("docs/screenshots");
fs.mkdirSync(outDir, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".bin": "application/octet-stream",
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
  let filePath = path.join(distDir, urlPath === "/" ? "index.html" : urlPath);
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const { port } = server.address();

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--enable-webgl", "--ignore-gpu-blocklist"],
});

const page = await browser.newPage({ viewport: { width: 1440, height: 840 } });
const errors = [];
page.on("pageerror", (err) => errors.push(err.message));
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});

await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle", timeout: 30000 });
await page.waitForTimeout(900);

const stats = await page.evaluate(() => window.__PIXEL_3D_LAB__.getStats());
console.log("Initial stats:", stats);

// 1. Default editor UI in Mode 06A (Web Surface Gaussian Splats)
await page.screenshot({ path: path.join(outDir, "01-editor-splat-mrt.png") });

// 2. 6-Pass Breakdown in Editor
await page.evaluate(() => window.__PIXEL_3D_LAB__.setBreakdown(true));
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(outDir, "02-editor-6pass-breakdown.png") });

// 3. Mode 06B (World-Space Hex Splats — PICO XR Zero-Filter Route)
await page.evaluate(() => window.__PIXEL_3D_LAB__.setMode("splat-xr"));
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(outDir, "03-editor-xr-hex-splats.png") });

// 4. Mode 04 (Pixel-Snapped Ortho + Edge on Low-Poly Mesh)
await page.evaluate(() => window.__PIXEL_3D_LAB__.setMode("ortho-edge"));
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(outDir, "04-editor-ortho-edge-mesh.png") });

// 5. Mode 01 (Naive 2D UV Mosaic Filter)
await page.evaluate(() => window.__PIXEL_3D_LAB__.setMode("mosaic"));
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(outDir, "05-editor-mosaic-filter.png") });

// 6. Built-in Scene 2: Mini Observatory Desk in Mode 06A
await page.evaluate(() => {
  window.__PIXEL_3D_LAB__.loadScene("mini-observatory");
  window.__PIXEL_3D_LAB__.setMode("splat-mrt");
});
await page.waitForTimeout(550);
await page.screenshot({ path: path.join(outDir, "06-editor-mini-observatory.png") });

await browser.close();
server.close();

if (errors.length) {
  console.error("Browser console/page errors:", errors);
  process.exit(1);
}
console.log("All 6 editor verification screenshots captured cleanly with zero console errors.");
