const PRODUCTION_REF = "xsdsfgvwwotxwibrsmnt";
const ref = process.argv[2] || process.env.SUPABASE_PROJECT_REF || "";

if (!ref || ref === PRODUCTION_REF || ref.includes(PRODUCTION_REF)) {
  console.error("Bloqueado: o destino é o projeto de produção ou está vazio.");
  process.exit(1);
}

if (!/^[a-z]{20}$/.test(ref)) {
  console.error("Bloqueado: identificador do projeto de homologação inválido.");
  process.exit(1);
}

console.log(`Destino de homologação aceito: ${ref}`);
