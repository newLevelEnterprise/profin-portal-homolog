import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../supabase/functions/", import.meta.url));
const guard = "import { assertHomologIsolation } from \"../_shared/homolog-guard.ts\";\nassertHomologIsolation();\n\n";

for (const dir of readdirSync(root, { withFileTypes: true })) {
  if (!dir.isDirectory() || dir.name === "_shared") continue;
  const file = join(root, dir.name, "index.ts");
  if (!existsSync(file)) continue;
  const source = readFileSync(file, "utf8");
  if (source.includes("assertHomologIsolation")) continue;
  writeFileSync(file, guard + source);
  console.log(`guard ${dir.name}`);
}

const temp = new URL("../supabase/.temp", import.meta.url);
if (existsSync(temp)) {
  rmSync(temp, { recursive: true, force: true });
  console.log("temp-removed");
}
