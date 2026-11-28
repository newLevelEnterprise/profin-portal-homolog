import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../_site/supabase-client.js", import.meta.url), "utf8");
if (/SUPABASE_URL = "https:\/\/xsdsfgvwwotxwibrsmnt/.test(source)) {
  console.error("Bloqueado: o site aponta para produção.");
  process.exit(1);
}
console.log("Site sem URL de produção.");
