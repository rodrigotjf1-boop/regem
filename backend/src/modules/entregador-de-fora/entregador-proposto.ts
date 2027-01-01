import type { FeitoPeloMister, ProntoPeloMister, SemPronto } from '../../common/pelo-mister';
import { plural } from '../cozinha/cozinha-textos';
import { emLista } from '../compras-prontas/quanto-pedir.textos';
import { deFora } from '../governo/governo.textos';
import { emReais } from '../mister/autorizacoes/catalogo';
import { agoraNaLoja } from '../compras-prontas/compras-prontas.comum';
import type { Recado } from './banco';
import { doMinuto, melhor, type Oferta } from './contas';
import { MINUTOS_PARA_ACEITAR, type SituacaoDaCorrida } from './corrida';
import { ONDE_FICAM_AS_CORRIDAS, ONDE_SE_LEVA, ROTA_DE_QUEM_LEVA } from './entregador.nomes';
import type { LojaLida, NaLista } from './lista.service';
import { aPrevisao, daConta, deQuemEAHora, falaDo, pelo, semPrecoDe } from './servico-na-conversa';

// O ENTREGADOR DE FORA: O QUE SE PROPÕE, E O QUE DEU (EF4) — sem banco. A mesma proposta sai da conversa e do botão do aviso, e leva escrito o que vai
// acontecer: a que horas chega, quanto custa, quanto a loja põe do bolso e o gasto do dia.
//
//  • O nome de alguém da casa é o do cadastro. O texto que o serviço de entrega manda passa por `deFora`: é dado, nunca ordem.
//  • O número em reais só entra no que é do presidente, ou para quem vê valores.

export const horaNa = (l: Pick<LojaLida, 'loja'>, quando: number | Date): string => agoraNaLoja(l.loja.fuso, quando instanceof Date ? quando : doMinuto(quando)).hora;
export const primeiroNome = (nome: string): string => deFora(nome, 40).split(/\s+/)[0] || 'Um da casa';
export const numeroDe = (n: { numero: string | null }): string => (n.numero ? deFora(n.numero, 20) : 'sem número');
/** "o pedido 318", "os pedidos 318 e 321". */
export const osPedidos = (numero: string, junto?: string): string => (junto ? `os pedidos ${numero} e ${junto}` : `o pedido ${numero}`);
const minutos = (n: number): string => plural(n, 'minuto', 'minutos');

/** "dentro do prometido (20:45)", "13 minutos depois do prometido (20:45)". */
export function contraOPrometido(l: Pick<LojaLida, 'loja'>, n: Pick<NaLista, 'pronto'>, chega: number): string {
  const ate = n.pronto.prometido;
  if (ate == null) return 'sem hora prometida ao cliente';
  return chega <= ate ? `dentro do prometido (${horaNa(l, ate)})` : `${minutos(chega - ate)} depois do prometido (${horaNa(l, ate)})`;
}

export const cabeNoDia = (l: Pick<LojaLida, 'gasto' | 'ajuste'>, centavos: number): boolean => l.gasto.centavos + centavos <= l.ajuste.tetoDia;
/** As que dá para chamar agora, na ordem que a loja escolheu: chegam a tempo e cabem no teto do pedido e no do dia. */
export const asQueServem = (l: Pick<LojaLida, 'gasto' | 'ajuste'>, n: Pick<NaLista, 'ofertas'>): Oferta[] => n.ofertas.filter((o) => o.ok && o.cabe && cabeNoDia(l, o.centavos));
/** A que se propõe. Se nenhuma cabe no dia, a que caberia no pedido: quem a usa confere o dia, e diz. */
export const aOferta = (l: Pick<LojaLida, 'gasto' | 'ajuste'>, n: Pick<NaLista, 'ofertas'>): Oferta | null => asQueServem(l, n)[0] ?? melhor(n.ofertas);
/** Nenhuma serve: a que explica por quê, como na tela. Com alguma a tempo, o que impede é o teto, e a mais barata diz por quanto; senão, a que chega antes. */
export function aQueExplica(n: Pick<NaLista, 'ofertas'>): Oferta | null {
  const aTempo = n.ofertas.filter((o) => o.ok);
  return aTempo.length ? aTempo.reduce((a, b) => (b.centavos < a.centavos ? b : a)) : n.ofertas.length ? n.ofertas.reduce((a, b) => (b.chega < a.chega ? b : a)) : null;
}

/** A conta que o presidente aprova: o preço, a taxa do cliente, o bolso da loja e o dia. `outro`: os dois vão na mesma corrida, e o preço é dos dois. */
export function asContas(l: Pick<LojaLida, 'gasto' | 'ajuste'>, n: Pick<NaLista, 'pedido'>, centavos: number, outro?: Pick<NaLista, 'pedido'>): string[] {
  const taxa = n.pedido.taxaCentavos + (outro?.pedido.taxaCentavos ?? 0), bolso = centavos - taxa;
  const deOnde =
    bolso <= 0 ? `A taxa que ${outro ? 'os clientes pagaram' : 'o cliente pagou'}, ${emReais(taxa)}, cobre.`
    : taxa ? `${outro ? 'Os clientes pagaram' : 'O cliente pagou'} ${emReais(taxa)} de taxa: a loja põe ${emReais(bolso)} do bolso.`
    : `${outro ? 'Os clientes não pagaram' : 'O cliente não pagou'} taxa: sai tudo do bolso da loja.`;
  const antes = l.gasto.centavos;
  return [
    `Custa ${emReais(centavos)}. ${deOnde}`,
    `O gasto de hoje com os de fora ${antes ? `vai de ${emReais(antes)} a ${emReais(antes + centavos)}` : `fica em ${emReais(centavos)}`}, e o limite do dia é ${emReais(l.ajuste.tetoDia)}.`,
  ];
}
export const ondeEstaOPedido = (l: Pick<LojaLida, 'loja'>, n: Pick<NaLista, 'pedido'>): string =>
  `${deFora(l.loja.nome, 40)}: ${n.pedido.status === 'despachado' ? 'o pedido voltou para a loja' : `pedido pronto desde ${n.pedido.prontoEm ? horaNa(l, n.pedido.prontoEm) : 'hoje'}`}`;

/** O outro pedido que, na mesma corrida com este, sai mais barato. A conversa chama um por vez: quem junta é a pessoa, na tela. */
export function naMesmaCorrida(l: Pick<LojaLida, 'juntos' | 'pedidos' | 'gasto' | 'ajuste'>, n: NaLista, valores: boolean): string[] {
  const j = l.juntos.find((x) => x.ids.includes(n.pedido.id));
  const outro = j && l.pedidos.find((x) => x.pedido.id !== n.pedido.id && j.ids.includes(x.pedido.id));
  if (!j || !outro || !cabeNoDia(l, j.centavos)) return [];
  const conta = valores ? `: os dois por ${emReais(j.centavos)}, em vez de ${emReais(j.separados)} separados, pela conta do Regem` : '';
  return [`Na mesma corrida do pedido ${numeroDe(outro.pedido)}, ${pelo(j.servico)}, sai mais barato${conta}. Juntar os dois é na tela: ${ONDE_SE_LEVA}, em "Quem leva?".`];
}

// ─── As quatro propostas ─────────────────────────────────────────────────────

export interface ParaChamar { pedidoId: string; precoId: string; servico: string; centavos: number; numero: string; /** O uso da frase assinada, no lugar do PIN. É a chave da corrida. */ pelaFrase?: string }
export interface ParaPedir { pedidoId: string; precoId: string; numero: string }
export interface ParaEsperar { pedidoId: string; colaboradorId: string; nome: string; chega: string; avisarCliente: boolean; numero: string }
export interface ParaRecusar { pedidoId: string; numero: string; /** O outro, quando o gerente pediu os dois na mesma corrida. */ junto?: string }

/** O que o gerente pediu e ainda espera a resposta do presidente. */
export const oPedidoDoGerente = (n: Pick<NaLista, 'recado'>): Recado | null => (n.recado?.tipo === 'pedir' ? n.recado : null);
/** O outro pedido, quando o gerente pediu os dois na mesma corrida: o preço é um só, e a resposta também. */
export function oOutroDoGerente(pedidos: readonly NaLista[], n: NaLista): NaLista | null {
  const q = oPedidoDoGerente(n)?.precoId;
  return q ? (pedidos.find((x) => x.pedido.id !== n.pedido.id && oPedidoDoGerente(x)?.precoId === q) ?? null) : null;
}
export const quemPediu = (r: Recado | null, numero: string, negado?: true, junto?: string): Pick<ProntoPeloMister, 'quemPediu'> =>
  r?.quemId ? { quemPediu: { id: r.quemId, nome: r.quem ?? '', oQue: `um entregador de fora para ${osPedidos(numero, junto)}.`, ...(negado ? { negado } : {}) } } : {};

export function paraChamar(l: LojaLida, n: NaLista, o: Pick<Oferta, 'id' | 'servico' | 'chega' | 'centavos'>): ProntoPeloMister {
  const numero = numeroDe(n.pedido);
  return {
    lojaId: l.loja.id, alvo: `fora:${n.pedido.id}`, titulo: `Chamar um entregador de fora para o pedido ${numero}`,
    linhas: [
      `${ondeEstaOPedido(l, n)}.`, `O entregador ${falaDo(o.servico).do} entrega perto das ${horaNa(l, o.chega)}, ${contraOPrometido(l, n, o.chega)}.${deQuemEAHora(o.servico)}`, ...asContas(l, n, o.centavos),
      ...naMesmaCorrida(l, n, true), 'Se o preço subir antes do chamado, não chamo: pergunto de novo.',
    ],
    ditado: { pedidoId: n.pedido.id, precoId: o.id, servico: o.servico, centavos: o.centavos, numero } satisfies ParaChamar,
    ...quemPediu(oPedidoDoGerente(n), numero),
  };
}

export function paraPedir(l: LojaLida, n: NaLista, o: Oferta, valores: boolean): ProntoPeloMister {
  const numero = numeroDe(n.pedido);
  return {
    lojaId: l.loja.id, alvo: `pedir:${n.pedido.id}`, titulo: `Pedir ao presidente um entregador de fora para o pedido ${numero}`,
    linhas: [
      `${ondeEstaOPedido(l, n)}.`, `O entregador ${falaDo(o.servico).do} entregaria perto das ${horaNa(l, o.chega)}, ${contraOPrometido(l, n, o.chega)}${valores ? `, por ${emReais(o.centavos)}` : ''}.${deQuemEAHora(o.servico)}`,
      ...naMesmaCorrida(l, n, valores), 'Quem aprova é o presidente, com o PIN. Até lá, ninguém é chamado.',
    ],
    ditado: { pedidoId: n.pedido.id, precoId: o.id, numero } satisfies ParaPedir,
  };
}

export function paraEsperar(l: LojaLida, n: NaLista, e: { id: string; nome: string }, chega: number, avisarCliente: boolean): ProntoPeloMister {
  const [numero, nome] = [numeroDe(n.pedido), deFora(e.nome, 40)];
  return {
    lojaId: l.loja.id, alvo: `esperar:${n.pedido.id}`, titulo: `Deixar o pedido ${numero} com ${nome}`,
    linhas: [
      `${ondeEstaOPedido(l, n)}.`, `${primeiroNome(nome)} entrega perto das ${horaNa(l, chega)}, ${contraOPrometido(l, n, chega)}.`,
      avisarCliente ? 'O cliente recebe a hora nova pelo WhatsApp da loja.' : 'O cliente não recebe aviso.',
    ],
    ditado: { pedidoId: n.pedido.id, colaboradorId: e.id, nome, chega: doMinuto(chega).toISOString(), avisarCliente, numero } satisfies ParaEsperar,
  };
}

export function paraRecusar(l: LojaLida, n: NaLista, r: Recado): ProntoPeloMister {
  const numero = numeroDe(n.pedido), outro = oOutroDoGerente(l.pedidos, n), junto = outro ? numeroDe(outro.pedido) : undefined;
  return {
    lojaId: l.loja.id, alvo: `recusar:${n.pedido.id}`, titulo: `Não chamar um entregador de fora para ${osPedidos(numero, junto)}`,
    linhas: [`${r.quem ? deFora(r.quem, 40) : 'A gerência'} pediu às ${horaNa(l, new Date(r.em))}, e fica sabendo que não.`, junto ? 'Os dois continuam com os da casa.' : 'O pedido continua com os da casa.'],
    ditado: { pedidoId: n.pedido.id, numero, ...(junto ? { junto } : {}) } satisfies ParaRecusar,
    ...quemPediu(r, numero, true, junto),
  };
}

// ─── Por que não dá ──────────────────────────────────────────────────────────

const NA_TELA = { rota: ROTA_DE_QUEM_LEVA } as const;
/**
 * Não há preço que chegue a tempo e caiba: o que houve, com o que dá para fazer no lugar. `so`: a pessoa escolheu o serviço, e `n` só tem o que é dele;
 * `outra` é a que serve, de outro serviço.
 */
export function semOferta(l: LojaLida, n: NaLista, valores: boolean, so?: string, outra?: Oferta | null): SemPronto {
  const numero = numeroDe(n.pedido);
  const c = n.daCasa, e = c && l.pessoas.find((x) => x.id === c.quem);
  const o = aQueExplica(n);
  const caminhos = [
    ...(outra ? [`ir ${pelo(outra.servico)}, que entrega perto das ${horaNa(l, outra.chega)}${daConta(outra.servico)}${valores ? `, por ${emReais(outra.centavos)}` : ''}: a mesma ação, com esse serviço`] : []),
    ...(c && e ? [`esperar ${primeiroNome(e.nome)}, que entrega perto das ${horaNa(l, c.chega)}, ${contraOPrometido(l, n, c.chega)}: fora_esperar`] : []),
    ...(o?.ok && !outra ? [`mudar o teto por pedido na tela, em Delivery › Configurações › Entregador de fora: é do presidente`] : []),
  ];
  const nao = (erro: string): SemPronto => ({ erro, porque: 'falta_dado', caminhos: caminhos.length ? caminhos : [`ver o pedido na tela, em ${ONDE_SE_LEVA}, em "Quem leva?"`], ...NA_TELA });
  if (o && !o.ok)
    return nao(`${so ? `O entregador ${falaDo(so).do} não` : 'Nem o de fora'} chega a tempo no pedido ${numero}: entregaria perto das ${horaNa(l, o.chega)}${daConta(o.servico)}, ${contraOPrometido(l, n, o.chega)}.`);
  if (o)
    return nao(`${so ? `O entregador ${falaDo(so).do}` : 'O de fora mais barato'} para o pedido ${numero} passa do teto da loja${valores ? `: sai por ${emReais(o.centavos)}, e o teto é ${emReais(l.ajuste.tetoPedido)} por pedido` : ''}.`);
  if (n.faltaDado.length) return nao(`Para um de fora levar o pedido ${numero}, falta ${emLista(n.faltaDado)}.`);
  return nao(`Não consegui um preço${so ? ` ${falaDo(so).do}` : ''} para o pedido ${numero} agora${semPrecoDe(n) ? `. ${semPrecoDe(n)}` : '.'} Diga isso, e que dá para tentar de novo em alguns minutos.`);
}
export const passaDoDia = (l: LojaLida, centavos: number, valores: boolean): SemPronto => ({
  erro: `Passa do limite do dia com os entregadores de fora nesta loja${valores ? `: hoje já foram ${emReais(l.gasto.centavos)} de ${emReais(l.ajuste.tetoDia)}, e este sai por ${emReais(centavos)}` : ''}.`,
  porque: 'falta_dado', caminhos: ['esperar os da casa', 'o presidente mudar o limite do dia na tela, em Delivery › Configurações › Entregador de fora'], ...NA_TELA,
});

// ─── O que deu ───────────────────────────────────────────────────────────────

export const naoSeiSeFoi = (servico: string): string =>
  `não sei se ${falaDo(servico).o} recebeu o chamado: a resposta se perdeu. Confira ${falaDo(servico).onde} e diga em ${ONDE_FICAM_AS_CORRIDAS}. Não chamo outro sozinho.`;
const A_CAMINHO: Partial<Record<SituacaoDaCorrida, string>> = { vindo: 'Um entregador já aceitou.', rua: 'O entregador já está com o pedido.', entregue: 'O pedido já foi entregue.' };

/** O chamado, com a situação que o serviço deu. Sem valores: quem pediu pode não os ver. */
export function oChamado(l: { fuso: string | null }, d: ParaChamar, r: { jaFoi: boolean; corrida: { situacao: SituacaoDaCorrida; motivo: string | null; chega: string } }): FeitoPeloMister {
  const c = r.corrida, f = falaDo(d.servico);
  if (c.situacao === 'a_conferir') return { feito: false, texto: naoSeiSeFoi(d.servico) };
  if (c.situacao === 'recusada') return { feito: false, texto: `${f.o} não aceitou o chamado do pedido ${d.numero}${c.motivo ? `. A resposta foi: "${deFora(c.motivo, 160).replace(/\.$/, '')}"` : ''}. Nada foi cobrado, e o pedido continua na loja.` };
  if (c.situacao === 'ninguem' || c.situacao === 'cancelada' || c.situacao === 'voltou') return { feito: false, texto: `a corrida do pedido ${d.numero} já acabou sem entregar. Está em ${ONDE_FICAM_AS_CORRIDAS}.` };
  const previsao = aPrevisao(d.servico, agoraNaLoja(l.fuso, new Date(c.chega)).hora);
  return {
    feito: true,
    texto: `${r.jaFoi ? 'Este chamado já estava feito' : 'Chamado'}: um entregador ${f.do} para o pedido ${d.numero}. ${A_CAMINHO[c.situacao] ?? `${f.O} está procurando quem leve. Se ninguém aceitar em ${minutos(MINUTOS_PARA_ACEITAR)}, cancelo e aviso.`}${c.situacao === 'entregue' ? '' : ` ${previsao}`}`,
  };
}
/** O preço que a pessoa aprovou não vale mais: o novo, e o que ela tinha aprovado. */
export const oPrecoSubiu = (d: ParaChamar, novo: number): FeitoPeloMister => ({
  feito: false, texto: `o preço mudou antes do chamado do pedido ${d.numero}. O novo é ${emReais(novo)}, e a aprovação foi até ${emReais(d.centavos)}. Não chamei ninguém. Se ainda quiser, peça de novo, com o preço novo.`,
});
/** Entre a frase achar o pedido e o chamado, alguém da casa chegou, ou o preço e a hora mudaram. */
export const aContaMudou = (d: ParaChamar): FeitoPeloMister => ({ feito: false, texto: `a conta do pedido ${d.numero} mudou antes do chamado, e a autorização não serve mais para ele. Não chamei ninguém.` });
export const pediu = (d: ParaPedir, jaFoi: boolean): FeitoPeloMister => ({
  feito: true, texto: `${jaFoi ? 'Este pedido já estava com o presidente' : 'Pedi ao presidente'}: um entregador de fora para o pedido ${d.numero}. Ninguém foi chamado ainda. A resposta fica em ${ONDE_SE_LEVA}, em "Quem leva?".`,
});
export function esperando(l: { fuso: string | null }, d: ParaEsperar, r: { chega: string; aviso: { saiu: boolean; motivo: string | null } | null; jaFoi?: boolean }): FeitoPeloMister {
  if (r.jaFoi)
    return { feito: true, texto: `O pedido ${d.numero} já estava com ${d.nome}, com entrega perto das ${agoraNaLoja(l.fuso, new Date(r.chega)).hora}.${d.avisarCliente ? ' Não mandei outra mensagem ao cliente.' : ''}` };
  const aviso = !r.aviso ? '' : r.aviso.saiu ? ' O cliente já sabe da hora nova.' : ` O aviso ao cliente não saiu${r.aviso.motivo ? ` (${deFora(r.aviso.motivo, 120).replace(/\.$/, '')})` : ''}: avise você.`;
  return { feito: true, texto: `O pedido ${d.numero} fica com ${d.nome}, com entrega perto das ${agoraNaLoja(l.fuso, new Date(r.chega)).hora}.${aviso}` };
}
/** Quem ia levar atrasou mais: o cliente não pode receber uma hora que a pessoa não viu. */
export const atrasouMais = (l: LojaLida, d: ParaEsperar, chega: number): FeitoPeloMister => ({
  feito: false, texto: `mudou desde a mensagem: ${primeiroNome(d.nome)} agora entrega perto das ${horaNa(l, chega)}. Não avisei o cliente. Se ainda quiser esperar, peça de novo.`,
});
export const recusado = (d: ParaRecusar, jaFoi: boolean): FeitoPeloMister => ({
  feito: true,
  texto: jaFoi ? `O pedido do entregador de fora para ${osPedidos(d.numero, d.junto)} já tinha sido respondido.` : `Certo: ninguém de fora para ${osPedidos(d.numero, d.junto)}. ${d.junto ? 'Eles continuam' : 'Ele continua'} com os da casa.`,
});
