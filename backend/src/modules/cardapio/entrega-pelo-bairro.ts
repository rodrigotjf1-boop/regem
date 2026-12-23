// A conferência da entrega no checkout do cardápio online quando o navegador não acha a rua no mapa (C8, 22/12/2026 — a
// primeira noite do Mister Burguer só no Regem, ERR-1873): o cliente diz o BAIRRO e o servidor decide pela MESMA conta do
// pedido (`taxaDeEntrega`) e pela mesma regra do atendente — o bairro inteiro numa área no ar (a taxa dela) ou o bairro na
// lista da loja (a taxa da lista); o bairro cortado pelas áreas não vale ("o que define são os desenhos das áreas", o dono,
// 22/12) e a resposta diz "só uma parte do bairro", nunca "não entregamos" (a mesma frase do atendente). Só leitura: o
// pedido confere tudo de novo ao chegar. O ponto achado no mapa nunca volta ao navegador.
import { recusaDaArea, type ResultadoDaTaxa } from './area-de-entrega';
import { fraseDaCoberturaDoBairro } from './robo-consultas';

export type EntregaConferida = {
  /** `ok`: dá para pedir (com a taxa); `fora`: fora da área; `sem_localizacao`: pelo bairro não dá para confirmar. */
  situacao: 'ok' | 'fora' | 'sem_localizacao';
  /** A taxa CHEIA (antes do "frete grátis acima de", que a tela aplica com o total — a mesma conta do servidor). */
  taxa: number;
  /** O nome da área ou do bairro que decidiu a taxa (sem a marca "conferir o endereço" da via). */
  nome: string | null;
  /** A rua não está no mapa e a área saiu do bairro: o ponto de referência é obrigatório (`REFERENCIA_OBRIGATORIA`). */
  peloBairro: boolean;
  /** O pedido mínimo da área (só os itens) e o "frete grátis acima de" dela; null = sem área (vale o da loja). */
  pedidoMinimo: number | null;
  freteGratisAcima: number | null;
  tempoMin: number | null;
  tempoMax: number | null;
  /** O que a tela mostra ao cliente. */
  mensagem: string;
};

const numeroOuNull = (v: unknown) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);

export function entregaConferidaParaOCliente(cfg: any, t: ResultadoDaTaxa & { taxaCheia?: number; bairroNome?: string }, bairro: string): EntregaConferida {
  const area = t.area ?? null;
  const base = {
    taxa: Number(t.taxaCheia ?? 0) || 0,
    nome: t.peloBairro?.nome ?? area?.nome ?? t.bairroNome ?? null,
    peloBairro: !!t.peloBairro,
    pedidoMinimo: numeroOuNull(area?.pedidoMinimo),
    freteGratisAcima: numeroOuNull(area?.freteGratisAcima),
    tempoMin: numeroOuNull(area?.tempoMin),
    tempoMax: numeroOuNull(area?.tempoMax),
  };
  if (t.semLocalizacao) {
    const sobreOBairro = fraseDaCoberturaDoBairro(t.coberturaDoBairro, bairro);
    return {
      ...base,
      situacao: 'sem_localizacao',
      taxa: 0,
      peloBairro: false,
      mensagem: `${sobreOBairro ?? `Pelo bairro "${bairro}" não dá para confirmar a área de entrega.`} Toque em "Usar minha localização" para conferir a sua casa.`,
    };
  }
  // Fora da área: a mesma frase com que o pedido seria recusado (`recusaDaArea`), sem o mínimo (a tela confere com o total).
  const recusa = recusaDaArea(cfg, t);
  if (recusa) return { ...base, situacao: 'fora', taxa: 0, peloBairro: false, mensagem: recusa.message };
  return {
    ...base,
    situacao: 'ok',
    mensagem: t.peloBairro
      ? `Entregamos em ${base.nome}. A sua rua não aparece no mapa: informe um ponto de referência para o entregador achar a casa.`
      : 'Achamos o seu endereço.',
  };
}
