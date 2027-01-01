import type { AvisoPeloMister, BotaoDoAviso } from '../../common/pelo-mister';
import { plural } from '../cozinha/cozinha-textos';
import { deFora } from '../governo/governo.textos';
import { emReais } from '../mister/autorizacoes/catalogo';
import type { Corrida, PrecoGuardado } from './banco';
import { noMinuto, type Oferta } from './contas';
import { MINUTOS_PARA_ACEITAR } from './corrida';
import { podeConferir, recadosDa, velha } from './corridas.service';
import { naConversa } from './entregador-na-conversa';
import {
  aOferta, aQueExplica, asContas, asQueServem, cabeNoDia, contraOPrometido, horaNa, naMesmaCorrida, numeroDe, ondeEstaOPedido, oOutroDoGerente, oPedidoDoGerente, paraChamar, paraEsperar, paraRecusar, primeiroNome,
} from './entregador-proposto';
import {
  ONDE_FICAM_AS_CORRIDAS, ONDE_FICAM_OS_AJUSTES, ONDE_SE_LEVA, ROTA_DAS_CORRIDAS, ROTA_DE_QUEM_LEVA, ROTA_DOS_AJUSTES, type AVISOS_DO_DE_FORA,
} from './entregador.nomes';
import type { LojaLida, NaLista } from './lista.service';
import { daConta, deQuemEAHora, falaDo, pelo } from './servico-na-conversa';

// OS AVISOS DO ENTREGADOR DE FORA (EF4) — sem banco, e sem conhecer o Mister.
//
//  • `pedido_sem_quem_leve`: ninguém da casa chega a tempo, e o que o de fora custa. Só ao presidente, uma vez por pedido.
//  • `pediram_de_fora`: o gerente pediu. Uma vez por pedido dele, também quando foi para dois na mesma corrida: essa, o presidente chama na tela.
//  • `corrida_de_fora`: ninguém aceitou, foi cancelada, voltou, ou não se sabe se foi. Uma vez por corrida, também ao gerente: por isso, sem valores.
//    A recusa do serviço só quando quem chamou foi a frase assinada: a pessoa que chama ouve a resposta na hora.
//  • O botão faz o que a mensagem mostrou. A situação que mudou se diz na hora do toque.

type Da = (typeof AVISOS_DO_DE_FORA)[number];
/** O pedido que ficou pronto há mais que isto não é mais novidade para ninguém. */
export const MINUTOS_DE_NOVIDADE = 60;
/** Numa noite em que faltou todo mundo, as mensagens de uma loja param aqui: o resto está na tela. */
const POR_LOJA = 3;
/** A corrida sem resposta: os avisos do serviço ainda podem resolver antes disto. */
const MINUTOS_DA_DUVIDA = 3;
/** Passou disto, o fim da corrida já não pede ninguém. */
const HORAS_DO_FIM = 6;

const NA_TELA: BotaoDoAviso = { titulo: 'Ver na tela', rota: ROTA_DE_QUEM_LEVA, diz: `Está em ${ONDE_SE_LEVA}, em "Quem leva?".` };
const comum = (l: Pick<LojaLida, 'loja'>) => ({ lojaId: l.loja.id, aQualquerHora: true, fuso: l.loja.fuso ?? '' });

/** Desde quando o pedido espera: pronto, ou de volta à loja. */
export const esperaDesde = (n: Pick<NaLista, 'pedido' | 'pronto' | 'ultima'>): number =>
  n.pedido.status === 'despachado' && n.ultima?.carimbos.voltou ? noMinuto(n.ultima.carimbos.voltou) : n.pronto.pronto;

const daCasa = (l: LojaLida, n: NaLista): { id: string; nome: string; chega: number } | null => {
  const e = l.pessoas.find((x) => x.id === n.daCasa?.quem);
  return e && n.daCasa ? { id: e.id, nome: e.nome, chega: n.daCasa.chega } : null;
};
function oDaCasa(l: LojaLida, n: NaLista): string {
  const e = daCasa(l, n);
  return e ? `${primeiroNome(e.nome)}, da casa, entrega perto das ${horaNa(l, e.chega)}, ${contraOPrometido(l, n, e.chega)}.` : 'Nenhum entregador da casa pode levar agora.';
}
function esperar(l: LojaLida, n: NaLista): { botao: BotaoDoAviso; diz: string } | null {
  const e = daCasa(l, n);
  if (!e) return null;
  const titulo = `Esperar ${primeiroNome(e.nome)}`;
  const cabe = titulo.length <= 20 ? titulo : 'Esperar o da casa';
  return { botao: { titulo: cabe, faz: { acao: 'fora_esperar', pronto: paraEsperar(l, n, e, e.chega, true) } }, diz: `"${cabe}" deixa o pedido com ${primeiroNome(e.nome)} e avisa o cliente da hora nova.` };
}

type Preco = Pick<Oferta, 'id' | 'servico' | 'chega' | 'centavos'>;
/** O que o de fora faria, com a conta, e o outro serviço que também serve. `chamar`: dá para chamar agora. `visto`: o preço que o gerente viu, enquanto não há o de agora. */
function oDeFora(l: LojaLida, n: NaLista, visto: Preco | null = null): { linhas: string[]; chamar: BotaoDoAviso | null } {
  const p: Preco | null = aOferta(l, n) ?? (n.ofertas.length ? null : visto);
  if (p) {
    const quem = `Um entregador ${falaDo(p.servico).do} entrega perto das ${horaNa(l, p.chega)}, ${contraOPrometido(l, n, p.chega)}.${deQuemEAHora(p.servico)}`;
    if (!cabeNoDia(l, p.centavos))
      return { linhas: [quem, `Mas passa do limite do dia desta loja: hoje já foram ${emReais(l.gasto.centavos)} de ${emReais(l.ajuste.tetoDia)}, e este sai por ${emReais(p.centavos)}.`], chamar: null };
    const outras = asQueServem(l, n).filter((o) => o.id !== p.id).map((o) => `Também dá ${pelo(o.servico)}: perto das ${horaNa(l, o.chega)}${daConta(o.servico)}, por ${emReais(o.centavos)}. Se preferir, é só pedir aqui.`);
    return { linhas: [quem, ...asContas(l, n, p.centavos), ...outras, ...naMesmaCorrida(l, n, true)], chamar: { titulo: 'Chamar com o PIN', faz: { acao: 'fora_chamar', pronto: paraChamar(l, n, p) } } };
  }
  const o = aQueExplica(n);
  if (!o) return { linhas: [], chamar: null };
  return o.ok
    ? { linhas: [`O de fora passa do teto da loja: sai por ${emReais(o.centavos)}, e o teto é ${emReais(l.ajuste.tetoPedido)} por pedido.`], chamar: null }
    : { linhas: [`Nem o de fora chega a tempo: entregaria perto das ${horaNa(l, o.chega)}${daConta(o.servico)}, ${contraOPrometido(l, n, o.chega)}.`], chamar: null };
}
const MUDAR_O_TETO: BotaoDoAviso = { titulo: 'Mudar o teto', rota: ROTA_DOS_AJUSTES, diz: `O teto por pedido e o do dia ficam em ${ONDE_FICAM_OS_AJUSTES}.` };

/** O que vale dizer de um pedido pronto. `novo`: entre os primeiros da loja, e ninguém respondeu "agora não" por ele. */
function semQuemLeve(l: LojaLida, n: NaLista, novo: boolean): AvisoPeloMister {
  const e = esperar(l, n);
  const { linhas, chamar } = oDeFora(l, n);
  const passa = n.situacao === 'teto' || (!!aOferta(l, n) && !chamar);
  return {
    ...comum(l), tipo: 'pedido_sem_quem_leve' satisfies Da, marco: `fora:${n.pedido.id}`, podeAbrir: novo && n.situacao !== 'sem_preco',
    titulo: `Pedido ${numeroDe(n.pedido)}: ninguém da casa chega a tempo`,
    detalhe: [`${ondeEstaOPedido(l, n)}.`, oDaCasa(l, n), ...linhas, ...(e ? [e.diz] : [])].join('\n'), semResposta: 'ninguém é chamado, e o pedido continua esperando os da casa',
    botoes: [...(chamar ? [chamar] : []), ...(e ? [e.botao] : []), ...(passa ? [MUDAR_O_TETO] : []), ...(chamar && e ? [] : [NA_TELA])].slice(0, 3),
  };
}

/** O que o gerente pediu, com a conta de agora. `preco`: o que ele viu. `outro`: ele pediu os dois na mesma corrida, e os dois ainda esperam. */
function oQuePediram(l: LojaLida, n: NaLista, preco: PrecoGuardado | null, outro: NaLista | null): AvisoPeloMister | null {
  const r = oPedidoDoGerente(n);
  if (!r) return null;
  const quem = r.quem ? deFora(r.quem, 40) : 'A gerência', numero = numeroDe(n.pedido);
  const naoAgora: BotaoDoAviso = { titulo: 'Agora não', faz: { acao: 'fora_recusar', pronto: paraRecusar(l, n, r) } };
  const responde = `"Agora não" responde a ${quem === 'A gerência' ? 'quem pediu' : primeiroNome(quem)} que ninguém vai ser chamado.`;
  // O preço dos dois é um pedido só dele, mesmo depois que um dos dois saiu.
  const comuns = { ...comum(l), tipo: 'pediram_de_fora' satisfies Da, marco: `pedir:${outro || (preco && preco.pedidos.length > 1) ? r.precoId : r.id}`, podeAbrir: true };
  if (outro)
    return {
      ...comuns, titulo: `${quem} pediu um entregador de fora para os pedidos ${numero} e ${numeroDe(outro.pedido)}, na mesma corrida`,
      detalhe: [`${deFora(l.loja.nome, 40)}.`, ...[n, outro].map((x) => `Pedido ${numeroDe(x.pedido)}: ${oDaCasa(l, x)}`), ...osDois(l, n, outro, preco), `Chamar os dois é na tela, com o PIN: ${ONDE_SE_LEVA}, em "Quem leva?".`, responde].join('\n'),
      semResposta: 'ninguém é chamado, e os pedidos continuam esperando os da casa', botoes: [NA_TELA, naoAgora],
    };
  const visto: Preco | null = preco?.centavos != null && preco.chegaEm && preco.pedidos.length === 1 ? { id: preco.id, servico: preco.servico, centavos: preco.centavos, chega: noMinuto(preco.chegaEm) } : null;
  const e = esperar(l, n);
  const { linhas, chamar } = oDeFora(l, n, visto);
  return {
    ...comuns, titulo: `${quem} pediu um entregador de fora para o pedido ${numero}`,
    detalhe: [`${ondeEstaOPedido(l, n)}.`, oDaCasa(l, n), ...linhas, ...(e ? [e.diz] : []), responde].join('\n'),
    semResposta: 'ninguém é chamado, e o pedido continua esperando os da casa',
    botoes: [...(chamar ? [chamar] : []), ...(e ? [e.botao] : []), naoAgora],
  };
}
/** A conta dos dois na mesma corrida: a de agora; sem ela, o preço que o gerente viu. */
function osDois(l: LojaLida, n: NaLista, outro: NaLista, preco: PrecoGuardado | null): string[] {
  const j = l.juntos.find((x) => [n, outro].every((y) => x.ids.includes(y.pedido.id)));
  if (!j) return preco?.centavos == null ? [] : [`Os dois na mesma corrida, ${pelo(preco.servico)}, com o preço de quando foi pedido.`, ...asContas(l, n, preco.centavos, outro)];
  const chega = j.ids.map((id, i) => `o ${numeroDe((id === n.pedido.id ? n : outro).pedido)} perto das ${horaNa(l, j.chega[i])}`).join(' e ');
  return [`Os dois na mesma corrida, ${pelo(j.servico)}: ${chega}${daConta(j.servico)}.`, ...asContas(l, n, j.centavos, outro), `Separados, seriam ${emReais(j.separados)}, pela conta do Regem.`];
}

/** A última corrida deste pedido acabou sem entregar, e não foi a loja que quis assim. */
function semEntregar(l: LojaLida, n: NaLista, pelaFrase: ReadonlySet<string>, agora: Date): AvisoPeloMister | null {
  const c = n.ultima;
  if (!c || n.situacao === 'chamada') return null;
  // Uma corrida com dois pedidos é um aviso só. O que foi entregue, ou chamado de novo, já não espera.
  const esperam = l.pedidos.filter((x) => x.ultima?.id === c.id && x.situacao !== 'chamada'), dois = esperam.length > 1;
  const f = falaDo(c.servico), deles = dois ? `Pedidos ${esperam.map((x) => numeroDe(x.pedido)).join(' e ')}` : `Pedido ${numeroDe(n.pedido)}`;
  const de =
    c.situacao === 'ninguem' ? c.carimbos.ninguem : c.situacao === 'voltou' ? c.carimbos.voltou : c.situacao === 'cancelada' && !c.cancelouPor ? c.carimbos.cancelou
    : c.situacao === 'recusada' && pelaFrase.has(c.id) ? c.carimbos.recusou : null;
  if (!de || agora.getTime() - de.getTime() > HORAS_DO_FIM * 3600_000) return null;
  const motivo = c.motivo ? ` A resposta foi: "${deFora(c.motivo, 160).replace(/\.$/, '')}".` : '';
  const [titulo, foi] =
    c.situacao === 'ninguem' ? [`${deles}: nenhum entregador de fora aceitou`, `Esperei ${plural(MINUTOS_PARA_ACEITAR, 'minuto', 'minutos')}, e cancelei. Nada foi cobrado.`]
    : c.situacao === 'voltou' ? [`${deles}: ${dois ? 'voltaram' : 'voltou'} com o entregador de fora`, `Ele chegou de volta à loja às ${horaNa(l, de)}, e ${dois ? 'os pedidos esperam' : 'o pedido espera'} quem leve.`]
    : c.situacao === 'recusada' ? [`${deles}: ${f.o} não aceitou o chamado`, `Chamei às ${horaNa(l, c.carimbos.pediu)}, pela autorização assinada.${motivo} Nada foi cobrado.`]
    : [`${deles}: a corrida de fora foi cancelada`, `Foi cancelada do lado ${f.do} às ${horaNa(l, de)}.${motivo}${c.cobranca === 'a_conferir' ? ` Um entregador já tinha aceitado: confira ${f.onde} se houve taxa.` : ' Nada foi cobrado.'}`];
  const e = dois || n.situacao === 'casa' ? null : esperar(l, n);
  return {
    ...comum(l), tipo: 'corrida_de_fora' satisfies Da, marco: `corrida:${c.id}`, podeAbrir: true, titulo,
    detalhe: [
      `${deFora(l.loja.nome, 40)}. ${foi}`, ...(dois ? esperam.map((x) => `Pedido ${numeroDe(x.pedido)}: ${oDaCasa(l, x)}`) : [oDaCasa(l, n)]), ...(e ? [e.diz] : []), 'Não chamo outro sozinho. Para tentar de novo, é só pedir aqui.',
    ].join('\n'),
    semResposta: dois ? 'os pedidos continuam na loja, esperando quem leve' : 'o pedido continua na loja, esperando quem leve',
    botoes: [...(e ? [e.botao] : []), NA_TELA],
  };
}

/** A corrida que ninguém sabe como está, e a que sobrou: o pedido foi cancelado, ou a casa já levou. As frases são as da tela. */
export function daCorridaViva(l: Pick<LojaLida, 'loja'>, c: Corrida, agora: Date): AvisoPeloMister | null {
  const pede = podeConferir(c, agora), recados = recadosDa(c, agora);
  const deles = `${c.pedidos.length > 1 ? 'Pedidos' : 'Pedido'} ${c.pedidos.map(numeroDe).join(' e ')}`;
  // Com dois na corrida, um que saiu dela não a desfaz: o outro cliente ainda espera.
  const foram = pede || c.carimbos.pegou ? 0 : c.pedidos.filter((p) => p.status === 'cancelado' || (!!p.entregador && ['despachado', 'entregue', 'concluido'].includes(p.status))).length;
  if (!recados.length || (!pede && !foram) || (pede === 'recebeu' && agora.getTime() - c.carimbos.pediu.getTime() < MINUTOS_DA_DUVIDA * 60_000)) return null;
  const [marco, foi] =
    pede === 'recebeu' ? ['duvida', 'não sei se chamei alguém'] : pede ? ['semfim', velha(c, agora) ? 'a corrida de fora não teve fim' : 'não consigo acompanhar a corrida de fora']
    : foram < c.pedidos.length ? ['sobrouum', 'um dos dois não precisa mais da corrida de fora'] : ['sobrou', 'a corrida de fora não serve mais'];
  return {
    ...comum(l), tipo: 'corrida_de_fora' satisfies Da, marco: `corrida:${c.id}:${marco}`, podeAbrir: true, titulo: `${deles}: ${foi}`,
    detalhe: `${deFora(l.loja.nome, 40)}. Pedida às ${horaNa(l, c.carimbos.pediu)}. ${recados.map(naConversa).join(' ')}`, semResposta: 'a corrida fica como está',
    botoes: [{ titulo: 'Ver a corrida', rota: ROTA_DAS_CORRIDAS, diz: `Está em ${ONDE_FICAM_AS_CORRIDAS}.` }],
  };
}

export interface DoQueAvisar {
  /** Os pedidos em que alguém já respondeu "agora não". */
  negados: ReadonlySet<string>;
  /** O preço que o gerente viu quando pediu. */
  vistos: ReadonlyMap<string, PrecoGuardado>;
  /** As corridas que saíram pela frase assinada. */
  pelaFrase: ReadonlySet<string>;
  agora: Date;
}
/** Tudo o que uma loja tem a dizer. */
export function daLoja(l: LojaLida, x: DoQueAvisar): AvisoPeloMister[] {
  const minuto = noMinuto(x.agora);
  const semNinguem = l.pedidos.filter((n) => ['fora', 'teto', 'tarde', 'sem_preco'].includes(n.situacao));
  const novos = new Set(semNinguem.filter((n) => minuto - esperaDesde(n) <= MINUTOS_DE_NOVIDADE && !x.negados.has(n.pedido.id) && !oPedidoDoGerente(n) && !n.ultima).slice(0, POR_LOJA).map((n) => n.pedido.id));
  return [
    ...semNinguem.map((n) => semQuemLeve(l, n, novos.has(n.pedido.id))),
    ...semNinguem.flatMap((n) => {
      const outro = oOutroDoGerente(semNinguem, n);
      return outro && semNinguem.indexOf(outro) < semNinguem.indexOf(n) ? [] : (oQuePediram(l, n, x.vistos.get(n.recado?.precoId ?? '') ?? null, outro) ?? []);
    }),
    ...l.pedidos.filter((n, i) => !n.ultima || l.pedidos.findIndex((y) => y.ultima?.id === n.ultima!.id && y.situacao !== 'chamada') === i).flatMap((n) => semEntregar(l, n, x.pelaFrase, x.agora) ?? []),
  ];
}
