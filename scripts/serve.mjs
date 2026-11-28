/**
 * Static server for local development and for the Playwright suite. Serves the
 * repository root the same way GitHub Pages does, so what you see locally is
 * what gets deployed.
 */
import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/[/\\]+$/, "");
const PORT = Number(process.env.PORT || 4173);

/** @type {Record<string, string>} */
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

createServer((request, response) => {
  const url = new URL(request.url || "/", `http://localhost:${PORT}`);
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;

  // Strip the leading slash so Windows does not treat the request as an
  // absolute path, then reject anything that still escapes the repo root.
  const relative = normalize(requested).replace(/^[/\\]+/, "");
  const path = join(ROOT, relative);
  const inside = path === ROOT || path.startsWith(ROOT + sep);

  if (!inside || !existsSync(path) || !statSync(path).isFile()) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }

  response.writeHead(200, {
    "content-type": CONTENT_TYPES[extname(path)] || "application/octet-stream",
    "cache-control": "no-store",
  });
  createReadStream(path).pipe(response);
}).listen(PORT, () => {
  console.log(`Portal em http://localhost:${PORT}`);
});
