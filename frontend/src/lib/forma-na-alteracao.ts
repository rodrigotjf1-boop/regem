// C14 P2 (FP-1, FP-2, FP-7 — `mockups/regem-forma-pagamento-cpf.html`, vista "Via, entregador e painel", aprovado pelo dono em
// 01/12/2026): a FORMA DE PAGAR no quadro "O que mudou" da gaveta do pedido. O texto de antes e o de agora vêm prontos do servidor
// (`mudanca.pagamento` — a MESMA conta da gravação, `pagamentoNaPorta`); aqui só se monta a linha e o detalhe para quem entrega.
// Sem importação: a verificação (`npm run check:forma-alterada`) carrega este arquivo sozinho.

/** A forma na mudança, como o servidor grava (`Mudanca['pagamento']`). */
export type FormaNaMudanca = {
  de: string;
  para: string;
  maquininha?: boolean;
  /** O Pix pago agora (P1b): a parte paga, fora da porta. */
  pix?: number;
  /** O Pix cobriu tudo: nada a cobrar na entrega. */
  nadaACobrar?: boolean;
};

const reais = (n: number | null | undefined) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** A linha do "O que mudou": de → para, e o que o entregador precisa saber (nada a cobrar, o Pix pago, a maquininha). */
export function linhaDaForma(f: FormaNaMudanca | null | undefined): { de: string; para: string; detalhe: string | null } | null {
  if (!f || typeof f.para !== 'string' || !f.para.trim()) return null;
  const pix = Number(f.pix) > 0 ? Number(f.pix) : 0;
  const detalhe = f.nadaACobrar
    ? `Pix de ${reais(pix)} pago: nada a cobrar na entrega`
    : pix
      ? `Pix de ${reais(pix)} pago; o resto na entrega${f.maquininha ? ' (o entregador leva a maquininha)' : ''}`
      : f.maquininha
        ? 'o entregador leva a maquininha'
        : null;
  return { de: String(f.de || '').trim() || '—', para: f.para.trim(), detalhe };
}

/** O pedaço do histórico ("pagamento: Cartão (maquininha)"), ou null. */
export function resumoDaForma(f: FormaNaMudanca | null | undefined): string | null {
  const l = linhaDaForma(f);
  return l ? `pagamento: ${l.para}` : null;
}
