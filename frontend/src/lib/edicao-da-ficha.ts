// A EDIÇÃO DA FICHA TÉCNICA manda só o que mudou (EST-R1-81 e EST-R1-76 da auditoria do Estoque, "Rodada 1" de 06/12/2026).
//
// Antes o "Salvar" mandava a ficha inteira, com a composição: dois gestores abriam a ficha com 2 ingredientes, o 1º acrescentava o
// queijo e o 2º, com o formulário velho, mudava só o preço — o preço entrava e a composição voltava a 2 linhas, sem aviso. E cada
// salvamento refazia as linhas com outro id: a opção "Sem pão" do cardápio, que aponta a LINHA do pão, deixava de valer.
//
// Agora a tela compara o corpo de quando abriu com o de agora (os dois montados pela mesma função da página) e manda só os campos
// que mudaram. A composição só vai se mudou — com o id de cada linha que a tela abriu e a VERSÃO da composição que abriu
// (`versaoComposicao`): o servidor confere com a gravada e devolve 409 (`FICHA_ALTERADA`, com a ficha atual) se outra pessoa mudou.

/** Texto canônico de um valor do corpo: a mesma coisa com as chaves em outra ordem dá o mesmo texto; `undefined` não conta. */
function canonico(v: unknown): string {
  if (v === undefined) return '~';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`)
    .join(',')}}`;
}

/**
 * O corpo do PATCH da ficha: só os campos de `agora` diferentes de `antes`. Os ingredientes vão inteiros (a lista substitui a
 * composição) e só quando algo neles mudou — com a versão que a tela abriu. Nada mudou → `{}` (a tela não chama o servidor).
 */
export function corpoDaEdicaoDaFicha(
  antes: Record<string, unknown>,
  agora: Record<string, unknown>,
  versaoComposicao: string | null | undefined,
): Record<string, unknown> {
  const corpo: Record<string, unknown> = {};
  for (const k of Object.keys(agora)) {
    if (k === 'ingredientes') continue;
    if (canonico(agora[k]) !== canonico(antes[k])) corpo[k] = agora[k];
  }
  if ('ingredientes' in agora && canonico(agora.ingredientes) !== canonico(antes.ingredientes)) {
    corpo.ingredientes = agora.ingredientes;
    if (versaoComposicao) corpo.versaoComposicao = versaoComposicao;
  }
  return corpo;
}

/** A recusa por composição mudada (409 `FICHA_ALTERADA`): a ficha como está agora (ou `null` sem ela); outro erro → `undefined`. */
export function fichaDoConflito(e: unknown): Record<string, unknown> | null | undefined {
  const x = e as { status?: number; code?: string; details?: { atual?: Record<string, unknown> } } | null;
  if (!x || x.status !== 409 || x.code !== 'FICHA_ALTERADA') return undefined;
  return x.details?.atual ?? null;
}

/**
 * O aviso das opções de retirar ("Sem pão") que ficaram sem o ingrediente: ele saiu da ficha neste salvamento (o servidor devolve os
 * nomes em `opcoesSemIngrediente`). A opção não baixa nada a mais; para voltar a valer, a pessoa refaz a opção no produto.
 */
export function avisoDasOpcoesSemIngrediente(nomes: unknown): string | null {
  const lista = Array.isArray(nomes) ? nomes.map((n) => String(n ?? '').trim()).filter(Boolean) : [];
  if (!lista.length) return null;
  const citadas = lista.slice(0, 5).map((n) => `"${n}"`);
  const quais =
    lista.length === 1
      ? `A opção ${citadas[0]} ficou`
      : `As opções ${citadas.join(', ')}${lista.length > 5 ? ` e mais ${lista.length - 5}` : ''} ficaram`;
  return (
    `${quais} sem o ingrediente para tirar: ele saiu desta ficha. Para voltar a valer, refaça a opção em ` +
    'Cadastros › Cardápio › o produto › Complementos (Opcionais & adicionais).'
  );
}
