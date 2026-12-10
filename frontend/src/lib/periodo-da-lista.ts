// O PERÍODO DOS ATALHOS "Últimos N dias" das listas (EST-R1-97 da auditoria do Estoque — V46).
//
// Rodada 1 (06/12/2026): "Últimos 7 dias" são SETE datas civis contando hoje — a conta antiga (hoje − 7) trazia oito.
// Rodada 2 (PDF 5c7029a2): a conta continuava no NAVEGADOR, e o navegador só sabe o fuso de São Paulo (`hoje-na-loja.ts`). Às
// 03h30 UTC de 01/01 (23h30 de 31/12 em Manaus) Vistorias e Ordens pediam 26/12–01/01: a vistoria de 25/12 da loja de Manaus
// sumia e o 01/01, ainda futuro na loja, entrava. Agora a tela manda só `dias=N` e o SERVIDOR resolve o período no dia da loja
// em uso (`periodoDaListaDoEstoque`, o fuso gravado dela) — nas listas do Estoque (`ui/lista.tsx`, `consultaDoPeriodo`), no
// relatório de Ordens (`ordens/relatorio.tsx`) e nas encerradas da lista de Ordens (`app/ordens-producao/page.tsx`). Nenhuma
// delas calcula datas.

/** O número de dias do atalho ('7', '30', '90'), inteiro de 1 a 366; vazio ou inválido = `null` (todo o período). */
export function diasDoAtalho(v: string | number | null | undefined): number | null {
  const n = Math.trunc(Number(v));
  return v !== '' && v != null && Number.isFinite(n) && n >= 1 ? Math.min(n, 366) : null;
}

/** `dias=N` para a consulta (sem o `?` nem o `&`); '' quando é todo o período. */
export function consultaDosDias(v: string | number | null | undefined): string {
  const n = diasDoAtalho(v);
  return n ? `dias=${n}` : '';
}
