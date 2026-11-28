/**
 * A ordem dos bancos na posição consolidada.
 *
 * A pergunta que essa tabela responde é "onde está o dinheiro", então ela
 * ordena pelo saldo **com sinal**, do maior para o menor. Parece óbvio, mas a
 * versão anterior ordenava por valor absoluto: uma conta com −500 mil subia
 * acima de uma com +400 mil e aparecia no topo de uma lista que existe para
 * mostrar onde há caixa. Conta negativa é dívida, e o lugar dela é embaixo.
 */

/**
 * @typedef {object} BankGroup
 * @property {string} bankName
 * @property {number} balance
 */

/**
 * @template {BankGroup} T
 * @param {ReadonlyArray<T> | null | undefined} groups
 * @returns {T[]} cópia ordenada; a entrada não é modificada
 */
export function sortBanksByBalance(groups) {
  return [...(groups || [])].sort((a, b) => {
    const left = Number(a?.balance);
    const right = Number(b?.balance);

    // Saldo ilegível vai para o fim em vez de embaralhar a lista: `NaN` em
    // comparador devolve sempre false e a ordenação sai arbitrária, o que num
    // conjunto pequeno passa despercebido e num grande desmonta a tabela.
    const leftOk = Number.isFinite(left);
    const rightOk = Number.isFinite(right);
    if (!leftOk && !rightOk) return 0;
    if (!leftOk) return 1;
    if (!rightOk) return -1;

    if (right !== left) return right - left;

    // Empate desempatado pelo nome, para a ordem não dançar entre renderizações
    // com os mesmos dados — duas contas zeradas trocando de lugar a cada
    // atualização parecem bug.
    return String(a?.bankName ?? "").localeCompare(String(b?.bankName ?? ""), "pt-BR");
  });
}
