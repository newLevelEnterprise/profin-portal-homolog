/**
 * CNPJ: normalização, validação e formatação.
 *
 * O CNPJ identifica a empresa dentro da organização. Ele é obrigatório e
 * único por organização, então um número mal formado que entre no cadastro
 * contamina o vínculo de todas as conexões daquela empresa.
 *
 * O banco garante o formato (`check (cnpj ~ '^\d{14}$')`); o dígito
 * verificador é conferido aqui, na fronteira, porque é regra de negócio e
 * precisa de teste.
 */

/** Pesos do primeiro e do segundo dígito verificador. */
const PESOS_DV1 = Object.freeze([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
const PESOS_DV2 = Object.freeze([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);

/**
 * Só os dígitos, e apenas se forem exatamente 14.
 *
 * Devolver um pedaço de número seria pior do que devolver nada: um CNPJ
 * truncado ainda parece um CNPJ e passaria despercebido no cadastro.
 *
 * @param {unknown} value vem de fronteira (banco, formulário), daí `unknown`
 * @returns {string | null}
 */
export function normalizeCnpj(value) {
  if (value === null || value === undefined) return null;
  const digits = String(value).replace(/\D/g, "");
  return digits.length === 14 ? digits : null;
}

/**
 * @param {ReadonlyArray<number>} pesos
 * @param {string} digits
 * @returns {number}
 */
function digitoVerificador(pesos, digits) {
  let soma = 0;
  for (let i = 0; i < pesos.length; i++) {
    soma += Number(digits[i]) * /** @type {number} */ (pesos[i]);
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/**
 * Valida os dois dígitos verificadores.
 *
 * Sequências de dígito repetido (00000000000000 e afins) fecham a conta do
 * DV mas não pertencem a ninguém, e são o valor que alguém digita para
 * "preencher depois". São rejeitadas explicitamente.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidCnpj(value) {
  const digits = normalizeCnpj(value);
  if (!digits) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const dv1 = digitoVerificador(PESOS_DV1, digits);
  if (dv1 !== Number(digits[12])) return false;

  const dv2 = digitoVerificador(PESOS_DV2, digits);
  return dv2 === Number(digits[13]);
}

/**
 * Máscara brasileira. Formatação é de renderização — o valor guardado e
 * comparado é sempre o normalizado.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function formatCnpj(value) {
  const digits = normalizeCnpj(value);
  if (!digits) return value === null || value === undefined ? "" : String(value);
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

/**
 * @typedef {object} Company
 * @property {string} id
 * @property {string} cnpj  normalizado, 14 dígitos
 * @property {string} [name]
 */

/**
 * Como a empresa chega do banco, antes de qualquer normalização.
 *
 * @typedef {object} CompanyInput
 * @property {string} id
 * @property {unknown} [cnpj]
 * @property {string} [name]
 */

/**
 * Índice CNPJ normalizado → empresa, para responder "essa contraparte é uma
 * empresa da própria organização?" sem varrer a lista a cada linha — o
 * dashboard faz essa pergunta 20 mil vezes.
 *
 * @param {ReadonlyArray<CompanyInput> | null | undefined} companies
 * @returns {Map<string, CompanyInput>}
 */
export function companiesByCnpj(companies) {
  /** @type {Map<string, CompanyInput>} */
  const index = new Map();
  for (const company of companies || []) {
    const cnpj = normalizeCnpj(company?.cnpj);
    if (cnpj) index.set(cnpj, company);
  }
  return index;
}
