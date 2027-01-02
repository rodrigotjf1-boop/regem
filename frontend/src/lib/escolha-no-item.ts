// A ESCOLHA NO ITEM COM MAIS DE UMA UNIDADE (pedido do dono, 02/01/2027: "colocar a quantidade de blends para saber se os dois têm
// adicional, ficou agrupado"). A escolha gravada é sempre por unidade: no "2× X-Salada" com "+ blend 150gr" vai um blend em cada lanche, e
// a linha passa a dizer os dois números, "+ 2x blend 150gr (1 em cada)". Toda tela que lista o item usa esta conta; a via impressa usa a do
// servidor (`backend/src/common/adicionais.ts`, `escolhaNoItem`), e o `check:kds` confere os mesmos exemplos nos dois.

/** O separador das escolhas no texto de uma linha só. */
export const SEPARADOR_ESCOLHAS = ' · ';
/** O que o servidor manda quando não sabe de qual item é o adicional: a linha é um aviso, não uma escolha. */
const CONFERIR = 'conferir no pedido: ';

/** "+ blend 150gr" em 2 lanches → "+ 2x blend 150gr (1 em cada)"; "sem Cebola" → "sem Cebola (nos 2)". Um só, ou por peso: como está. */
export function escolhaNoItem(linha: string, quantidade: unknown): string {
  const q = Number(quantidade);
  if (!Number.isInteger(q) || q < 2 || linha.includes(CONFERIR)) return linha;
  const m = /^\+\s*(?:(\d+)\s*x\s+)?(.+)$/i.exec(linha);
  if (!m) return `${linha} (nos ${q})`;
  const cada = Math.max(1, Number(m[1] ?? 1));
  return `+ ${cada * q}x ${m[2]} (${cada} em cada)`;
}

/** As escolhas do texto do servidor uma por linha, com o sinal; com a quantidade do item, a conta de cada uma. */
export function linhasDasEscolhas(texto: string | null | undefined, quantidade?: unknown): string[] {
  return String(texto ?? '')
    .split(SEPARADOR_ESCOLHAS)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (/^(\+|-|sem\b)/i.test(s) ? s : `+ ${s}`))
    .map((s) => escolhaNoItem(s, quantidade));
}

/** O mesmo, num texto só. */
export const textoDasEscolhasNoItem = (texto: string | null | undefined, quantidade: unknown): string =>
  linhasDasEscolhas(texto, quantidade).join(SEPARADOR_ESCOLHAS);
