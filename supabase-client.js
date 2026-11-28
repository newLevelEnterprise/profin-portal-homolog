// Cliente exclusivo da homologação. A URL de produção é recusada de propósito.
const PRODUCTION_REF = "xsdsfgvwwotxwibrsmnt";
const SUPABASE_URL = "https://pending-homolog.invalid";
const SUPABASE_ANON_KEY = "";

if (!SUPABASE_URL || SUPABASE_URL.includes(PRODUCTION_REF) || (SUPABASE_ANON_KEY && SUPABASE_ANON_KEY.includes(PRODUCTION_REF))) {
  throw new Error("Bloqueado: o frontend de homologação não pode usar o projeto de produção.");
}

(function mountHomologBanner() {
  if (window.top !== window) return;
  const bar = document.createElement("div");
  bar.id = "homologBanner";
  bar.textContent = "AMBIENTE DE HOMOLOGAÇÃO";
  bar.setAttribute("role", "status");
  bar.style.cssText = [
    "position:fixed",
    "top:0",
    "left:0",
    "right:0",
    "z-index:2147483646",
    "background:#8a5a00",
    "color:#fff8e8",
    "text-align:center",
    "font:700 13px/32px Inter,sans-serif",
    "letter-spacing:.08em",
    "pointer-events:none",
  ].join(";");
  const mount = () => {
    if (!document.body || document.getElementById("homologBanner")) return;
    document.body.prepend(bar);
    document.body.style.paddingTop = "32px";
  };
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);
})();

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY || "homolog-sem-chave", {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
