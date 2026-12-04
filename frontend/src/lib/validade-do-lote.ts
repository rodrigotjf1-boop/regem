// A SITUAÇÃO DE UM LOTE na aba Validades (Estoque › Validades) — fora do componente para o verificador
// (`npm run check:estoque-telas`) conferir sem navegador. Auditoria do Estoque do prompt único:
//  • EST-R1-33 — o dia de hoje é o da LOJA DO LOTE (o `fuso` que o servidor manda em cada lote), não o de São Paulo: às 23h30 de
//    31/12 em Manaus (00h30 de 01/01 em São Paulo) o lote que vence em 31/12 aparecia "vencido há 1 dia". Na visão de várias lojas,
//    cada lote pelo fuso da loja dele. Servidor antigo (sem `fuso`): o fuso da operação, como antes (V46, `hojeNaLoja`).
//  • EST-R1-50 — a validade PENDENTE ("não sei" no recebimento) não é "sem validade": tem situação, contagem e selo próprios
//    ("validade a confirmar", o nome que a aba Pedidos já usa); "sem validade" fica para o lote marcado sem validade (e o antigo
//    que chegou sem data), com o selo do mockup `regem-estoque-abas.html`.

import type { Situacao, Tom } from '@/components/ui/lista';

export type LoteDaValidade = {
  validade?: string | null;
  validadePendente?: boolean | null;
  fuso?: string | null;
};

const FUSO_DA_OPERACAO = 'America/Sao_Paulo';

/** O dia de hoje (AAAA-MM-DD) no fuso da loja do lote; fuso ausente ou inválido = o da operação. */
export function hojeDoLote(fuso: string | null | undefined, agora: Date = new Date()): string {
  for (const tz of [fuso, FUSO_DA_OPERACAO]) {
    if (!tz) continue;
    try {
      return agora.toLocaleDateString('en-CA', { timeZone: tz });
    } catch {
      /* fuso inválido: tenta o da operação */
    }
  }
  return agora.toLocaleDateString('en-CA', { timeZone: FUSO_DA_OPERACAO });
}

/** Dias até a validade no dia da loja do lote (negativo = venceu); `null` = o lote não tem data de validade. */
export function diasDoLote(l: LoteDaValidade, agora: Date = new Date()): number | null {
  if (!l.validade) return null;
  const hoje = hojeDoLote(l.fuso, agora);
  return Math.round((Date.parse(`${String(l.validade).slice(0, 10)}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 86_400_000);
}

/** A validade ainda não foi informada ("não sei" no recebimento) — não é o mesmo que "sem validade". */
export const validadeAConfirmar = (l: LoteDaValidade) => !l.validade && l.validadePendente === true;

/** O selo da coluna Situação. */
export function situacaoDoLote(l: LoteDaValidade, agora: Date = new Date()): { tom: Tom; texto: string } {
  const d = diasDoLote(l, agora);
  if (d === null) return validadeAConfirmar(l) ? { tom: 'aviso', texto: 'validade a confirmar' } : { tom: 'neutro', texto: 'sem validade' };
  if (d < 0) return { tom: 'critico', texto: `vencido há ${-d} dia(s)` };
  if (d === 0) return { tom: 'critico', texto: 'vence hoje' };
  if (d <= 7) return { tom: 'aviso', texto: `vence em ${d} dia(s)` };
  return { tom: 'ok', texto: 'no prazo' };
}

/** As situações (fichas com contagem) da aba, na ordem do mockup, com "Validade a confirmar" antes de "Sem validade". */
export const SITUACOES_DO_LOTE: Situacao<LoteDaValidade>[] = [
  { rotulo: 'Vencidos', filtro: (l) => { const d = diasDoLote(l); return d !== null && d < 0; }, tom: 'critico' },
  { rotulo: 'Vencem em 7 dias', filtro: (l) => { const d = diasDoLote(l); return d !== null && d >= 0 && d <= 7; }, tom: 'aviso' },
  { rotulo: 'No prazo', filtro: (l) => { const d = diasDoLote(l); return d !== null && d > 7; } },
  { rotulo: 'Validade a confirmar', filtro: (l) => validadeAConfirmar(l), tom: 'aviso' },
  { rotulo: 'Sem validade', filtro: (l) => diasDoLote(l) === null && !validadeAConfirmar(l) },
];
