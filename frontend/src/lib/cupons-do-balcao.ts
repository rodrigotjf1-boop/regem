import { rotuloSenha } from './senha';

// OS CUPONS DO BALCÃO (pedido do dono, 02/01/2027): a venda do balcão, da mesa, do totem e da retirada; a da entrega está em Delivery ›
// Cupons. A senha recomeça a cada expediente e cada origem tem a sua série (B, T, D): a busca traz TODAS as vendas com aquela senha e a
// pessoa escolhe pela hora, pela origem e pelo valor. Quem separa é o servidor (`vendas/cupons-do-balcao.ts`).

export type OrigemDaVenda = 'mesa' | 'balcao' | 'retirada' | 'totem' | 'delivery';

export type CupomDoBalcao = {
  id: string;
  senha: number | null;
  senhaPrefixo: string | null;
  mesa: string | null;
  status: string;
  total: string | number;
  forma: string | null;
  fechadaEm: string | null;
  canceladaEm: string | null;
  abertaEm: string;
  motivoCancelamento: string | null;
  cancelamentoPedidoEm: string | null;
  equipamentoNome: string | null;
  origem?: OrigemDaVenda;
  /** Na retirada: o canal ("iFood") e o número que o cliente recebeu do aplicativo. */
  canal?: string | null;
  pedidoNumero?: string | null;
  /** Deste expediente ou do anterior. */
  recente?: boolean;
};

const ROTULO: Record<OrigemDaVenda, string> = { mesa: 'Mesa', balcao: 'Balcão', retirada: 'Retirada', totem: 'Totem', delivery: 'Delivery' };

/** "Mesa 7" · "Balcão" · "Totem" · "Retirada · iFood 0731". */
export function origemDaVenda(v: { mesa?: string | null; origem?: OrigemDaVenda | null; canal?: string | null; pedidoNumero?: string | null }): string {
  if (v.mesa) return `Mesa ${v.mesa}`;
  const nome = ROTULO[v.origem ?? 'balcao'] ?? 'Balcão';
  const pedido = [v.canal, v.pedidoNumero].filter(Boolean).join(' ');
  return pedido ? `${nome} · ${pedido}` : nome;
}

/** "Senha B-42 · Mesa 3" — como a venda é chamada nas telas e nas perguntas. */
export const nomeDaVenda = (v: Parameters<typeof origemDaVenda>[0] & { senha?: number | null; senhaPrefixo?: string | null }): string =>
  [v.senha != null ? `Senha ${rotuloSenha(v.senha, v.senhaPrefixo)}` : null, origemDaVenda(v)].filter(Boolean).join(' · ');

/**
 * Qual venda a busca já abre: a única que existe, ou a única de agora quando as outras são de dias atrás (elas continuam na lista). Com
 * duas de agora, nenhuma: quem escolhe é a pessoa.
 */
export function qualAbrir(achados: Pick<CupomDoBalcao, 'id' | 'recente'>[]): string | null {
  if (achados.length === 1) return achados[0].id;
  const deAgora = achados.filter((c) => c.recente);
  return deAgora.length === 1 ? deAgora[0].id : null;
}
