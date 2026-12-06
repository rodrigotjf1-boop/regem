// PEDIDO ALTERADO (mig 362; pedido do dono, 03/11/2026 — protótipo `mockups/regem-alteracao-pedido.html`): os textos do
// quadro "O que mudou" da gaveta do pedido. O que mudou vem pronto do servidor (`pedido_alteracao`); a regra da
// alteração está só lá (`backend/src/modules/pedido-alterado/pedido-alterado.ts`).
import { hora } from '@/lib/atendimento';
import { type FormaNaMudanca, resumoDaForma } from '@/lib/forma-na-alteracao';

export type ItemDaMudanca = { acao: 'por' | 'tirar'; descricao: string; quantidade: number; valor: number };
export type Mudanca = {
  itens: ItemDaMudanca[];
  endereco: { de: string | null; para: string; referencia: string | null } | null;
  taxa: { de: number; para: number } | null;
  troco: { de: number | null; para: number | null } | null;
  // C9: a troca entre retirada e entrega e a observação para o entregador (ausentes nas alterações de antes).
  tipo?: { de: 'entrega' | 'retirada'; para: 'entrega' | 'retirada' } | null;
  observacao?: { de: string | null; nova: string; para: string } | null;
  // C14: a forma de pagar na porta (o Pix agora, as duas formas) — ausente nas alterações de antes.
  pagamento?: FormaNaMudanca | null;
  // Estorno parcial do Pix (mig 557, `mockups/regem-estorno-parcial-pix.html`): o item tirado de pedido pago no Pix e o
  // que volta ao cliente — o valor do item menos a parte dele no cupom (EP-2). Ausente nas alterações sem devolução.
  devolucaoPix?: { valor: number; desconto: number } | null;
};

/** Como anda a devolução no Pix de uma alteração (lida da fila da nuvem; a regra está só no servidor). */
export type SituacaoDaDevolucao = {
  situacao: 'feito' | 'processando' | 'pendente' | 'na_fila' | 'falhou' | 'no_cancelamento' | string;
  devolvido: number | null;
  feitoEm: string | null;
};

/** "🏪 Retirada → 🛵 Entrega" (C9) — a troca de tipo no "O que mudou". */
export const textoDaTrocaDeTipo = (t: Mudanca['tipo']) =>
  !t ? '' : t.para === 'entrega' ? '🏪 Retirada → 🛵 Entrega' : '🛵 Entrega → 🏪 Retirada';
export type Valores = {
  total: number;
  taxaEntrega: number;
  trocoPara: number | null;
  cashback: number;
  aReceber?: number | null;
  cozinha?: boolean; // a cozinha recebeu a mudança (algum cartão dela mexeu)
};
export type Alteracao = {
  id: string;
  origem: 'equipe' | 'robo' | string;
  situacao: string;
  porNome: string | null;
  createdAt: string;
  mudanca: Mudanca;
  antes: Valores | null;
  depois: Valores | null;
  vias: { impressora: string; via: string }[] | null;
  pedidoDoCliente: string | null;
  motivo?: string | null; // por que o servidor da loja recusou
  vencida?: boolean; // a "pedida" passou da validade sem resposta da loja (a regra é do servidor)
  // O que foi pedido; `depoisQueSaiu` = o endereço mudado pelo caso urgente de Atendimento com o pedido já na rua (PR 3b-2).
  pedido?: { depoisQueSaiu?: boolean } | null;
};

/** A alteração foi feita depois que o pedido saiu (só o endereço, sem via — a equipe avisa o entregador pelo WhatsApp). */
export const depoisQueSaiu = (a: Pick<Alteracao, 'pedido'>) => a.pedido?.depoisQueSaiu === true;
export type HistoricoDaAlteracao = {
  alteracoes: Alteracao[];
  impressoras: Record<string, string>;
  cozinha: { pendente: boolean; vistoEm: string | null; vistoPor: string | null };
  // A situação de cada devolução no Pix, pelo id da alteração. `null` = não deu para ler (o servidor da loja não tem a
  // fila, que é só da nuvem — V37: "não li", nunca "vazio"). Ausente nas respostas de antes.
  devolucoes?: Record<string, SituacaoDaDevolucao> | null;
};

/** A faixa da devolução no Pix no painel (protótipo, "Painel · o pedido"): feita, em processamento, não saiu, na fila, não li. */
export function faixaDaDevolucao(
  d: SituacaoDaDevolucao | null | undefined,
  valor: number,
  lida: boolean,
): { titulo: string; detalhe: string; tom: 'ok' | 'info' | 'crit' } {
  // V37: o servidor da loja não tem a fila (só a nuvem a escreve) — "não li", nunca "nada a devolver".
  if (!lida)
    return {
      titulo: 'Não li a situação da devolução daqui',
      detalhe: 'A fila das devoluções do Pix fica só na nuvem: confira pelo app na internet antes de devolver à mão.',
      tom: 'info',
    };
  switch (d?.situacao) {
    case 'feito':
      return {
        titulo: `✅ Devolução feita${d?.feitoEm ? ` às ${horaDaAlteracao(d.feitoEm)}` : ''}`,
        detalhe: `${brl(d?.devolvido ?? valor)} devolvidos para a conta que pagou o Pix. Não devolva à mão.`,
        tom: 'ok',
      };
    case 'processando':
      return {
        titulo: '⏳ Devolução em processamento no banco',
        detalhe: `${brl(valor)} pedidos ao banco. O Regem confere e avisa o cliente quando cair.`,
        tom: 'info',
      };
    case 'falhou':
      return {
        titulo: `❌ A devolução de ${brl(valor)} não saiu`,
        detalhe: 'O caso está em Atendimento, com o valor e o pagamento.',
        tom: 'crit',
      };
    case 'no_cancelamento':
      return {
        titulo: 'Entrou no cancelamento do pedido',
        detalhe: 'O pedido foi cancelado antes desta devolução sair: o estorno do cancelamento devolve o que sobrou.',
        tom: 'info',
      };
    default:
      return {
        titulo: '⏳ Devolução na fila',
        detalhe: `${brl(valor)} a devolver. O Regem pede ao banco em instantes e avisa o cliente.`,
        tom: 'info',
      };
  }
}

export const brl = (n: number | null | undefined) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** A hora (HH:MM) no fuso da loja. */
export const horaDaAlteracao = (iso: string | null | undefined) => hora(iso);

/** "+ 1 Batata frita média · R$ 14,00" e "− 1 Coca-Cola lata · R$ 7,00", na ordem em que vieram. */
export function linhasDosItens(m: Mudanca | null | undefined): { sinal: '+' | '−'; texto: string; valor: string }[] {
  return (m?.itens ?? []).map((i) => ({
    sinal: i.acao === 'por' ? '+' : '−',
    texto: `${Number(i.quantidade) || 1} ${i.descricao}`,
    valor: brl(i.valor),
  }));
}

/** Uma linha só: "+ 1 Batata" · "troca de 1 Coca por 1 Guaraná" · "tirar 1 Coca" · "endereço novo: …" (o histórico). */
export function resumoDaMudanca(m: Mudanca | null | undefined): string {
  if (!m) return 'alteração';
  const postos = m.itens.filter((i) => i.acao === 'por');
  const tirados = m.itens.filter((i) => i.acao === 'tirar');
  const q = (n: number) => String(Number(n) || 1);
  const partes: string[] = [];
  if (m.tipo) partes.push(m.tipo.para === 'entrega' ? 'agora é entrega' : 'agora é retirada');
  if (postos.length === 1 && tirados.length === 1) {
    partes.push(`troca de ${q(tirados[0].quantidade)} ${tirados[0].descricao} por ${q(postos[0].quantidade)} ${postos[0].descricao}`);
  } else {
    for (const p of postos) partes.push(`+ ${q(p.quantidade)} ${p.descricao}`);
    for (const t of tirados) partes.push(`tirar ${q(t.quantidade)} ${t.descricao}`);
  }
  if (m.endereco) partes.push(`endereço novo: ${m.endereco.para}`);
  if (m.observacao) partes.push(`para o entregador: ${m.observacao.nova}`);
  const forma = resumoDaForma(m.pagamento);
  if (forma) partes.push(forma);
  if (m.devolucaoPix && Number(m.devolucaoPix.valor) > 0) partes.push(`devolver ${brl(m.devolucaoPix.valor)} no Pix`);
  if (m.troco && !m.itens.length && !m.endereco && !m.tipo && !m.observacao && !forma)
    partes.push(`troco para ${m.troco.para != null ? brl(m.troco.para) : 'sem troco'}`);
  return partes.join(' · ') || 'alteração';
}

/** "pelo cliente no WhatsApp" (robô) ou "por Ana" (equipe). */
export const quemAlterou = (a: Pick<Alteracao, 'origem' | 'porNome'>) =>
  a.origem === 'robo' ? 'pelo cliente no WhatsApp' : `por ${a.porNome || 'alguém da equipe'}`;

/** "R$ 45,00 → R$ 59,00" ou "R$ 45,00 (não mudou)". */
export function antesAgora(de: number | null | undefined, para: number | null | undefined): string {
  if (Number(de ?? 0) === Number(para ?? 0)) return `${brl(para)} (não mudou)`;
  return `${brl(de)} → ${brl(para)}`;
}

/** "Cozinha e Expedição, às 19:51" — o nome das impressoras que receberam a via nova. */
export function textoDasVias(a: Pick<Alteracao, 'vias' | 'createdAt'>, nomes: Record<string, string>): string | null {
  const vias = a.vias ?? [];
  if (!vias.length) return null;
  const rotulos = [...new Set(vias.map((v) => nomes[v.impressora] ?? (v.via === 'cliente' ? 'Caixa' : 'Cozinha')))];
  const lista = rotulos.length > 1 ? `${rotulos.slice(0, -1).join(', ')} e ${rotulos[rotulos.length - 1]}` : rotulos[0];
  return `${lista}, às ${horaDaAlteracao(a.createdAt)}`;
}

/** A alteração mudou algo para a cozinha (itens)? Só endereço e troco não mudam nada para ela. */
export const mudouACozinha = (m: Mudanca | null | undefined) => (m?.itens.length ?? 0) > 0;
