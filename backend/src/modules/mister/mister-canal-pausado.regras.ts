/* eslint-disable @typescript-eslint/no-explicit-any */
import { dataNoFuso, horaNoFuso } from '../../common/data';
import { diaFechadoDoMomento, fechaOsAplicativos, type DiaFechado } from '../../common/dia-fechado';
import { agoraEmSaoPaulo, diaCurto, especiaisDoTipo, somarDias, type DiaEspecialDoHorario } from '../../common/horario-da-data';
import {
  ONDE_FECHAR_NA_99,
  equipeReabriuNoDia,
  instanteNoFuso,
  linhaVigente,
  pausaReabertaPelaEquipe,
  pausaRecusadaComALojaFechada,
  problemaDaPausaNoCanal,
  voltaDaPausa,
  type ProblemaDaPausa,
} from '../../common/pausa-do-canal';
import { reabriuNaqueleDia, type Reabertura } from '../../common/reabertura-do-canal';
import { pedidoComoNoQuadro } from './mister-agente.regras';
import type { Situacao } from './mister-avisos.regras';
import { GUIA_DE_USO } from './mister-guia-de-uso';
import { SITUACOES_FINAIS_DO_PEDIDO } from './mister-vigia';

// O CANAL PAUSADO QUE CONTINUA RECEBENDO PEDIDOS (ERR-1939, 24/12/2026).
//
// Com a loja-piloto fechada por um dia especial, o iFood aceitou a pausa das 18:00 e a guardou para as 21:00: três pedidos entraram
// e foram aceitos sozinhos, enquanto a tela dizia "Pausado no iFood". Na mesma noite a 99 passou mais de 4 horas sem confirmar a
// pausa. Ninguém foi avisado. São dois avisos do tipo `canal_desconectado` (o gerente e a tela da loja), sem IA:
//  • a PAUSA que não segura o canal: a conferência achou um problema (`problemaDaPausaNoCanal`), ou entrou pedido com ela valendo;
//  • o DIA FECHADO: entrou pedido do iFood, da 99 ou da Anota AI num dia especial "Fechada" com os aplicativos pausados.
//
// Quem reabriu a loja sabe dos pedidos, e não pode ouvir "feche a loja agora": o pedido que entra com a pausa certa no aplicativo espera
// a conferência olhar de novo (`ESPERA_DO_PEDIDO_MS`), e o canal reaberto pela equipe naquele dia não avisa.
//
// Um aviso por pausa, e um por canal, loja e dia: a chave não muda enquanto dura, e o título só muda com o estado (sem contagem nem
// hora). Não há mensagem de "resolvido" (`dados.semResolvido`): a pausa acaba e o dia passa — ninguém resolveu nada.
//
// Funções puras; a leitura do banco está em `mister-canal-pausado.ts`.

/** A pausa leva um tempo para chegar ao aplicativo: o pedido dos primeiros 2 minutos não quer dizer que ela falhou. */
export const CARENCIA_DA_PAUSA_MS = 2 * 60_000;
/**
 * Quanto o pedido que entra com a pausa CERTA no aplicativo espera antes de virar aviso: a equipe pode ter reaberto a loja por lá agora há
 * pouco, e o Regem ainda não viu. No iFood a conferência relê a lista a cada 5 minutos e conclui na 2ª leitura, até uns 6 minutos depois
 * (`PausaNosCanaisService.conferirAplicadas`); a 99 avisa na hora (`anotarAberturaNa99`).
 */
export const ESPERA_DO_PEDIDO_MS = { ifood: 7 * 60_000, food99: 2 * 60_000 } as const;
/** No último minuto e meio da pausa a conferência já não lê: esperar por ela não traria resposta. */
export const FIM_DA_PAUSA_MS = 90_000;
/** Quantos pedidos o aviso cita pelo número; os outros viram "e mais N". */
export const PEDIDOS_CITADOS = 5;

/** Os canais com o nome do PEDIDO (`pedido_externo.canal`): a 99 é `99food` aqui e `food99` na pausa. */
export type CanalDoPedido = 'ifood' | '99food' | 'anotaai';

/** A linha de `pausa_canal` do iFood ou da 99. A que já acabou também vem: ela diz quais pedidos já tiveram o aviso dela. */
export interface PausaDoAviso {
  id: string;
  tenantId: string;
  /** Nulo = a pausa da empresa inteira. */
  unidadeId: string | null;
  loja: string;
  canal: 'ifood' | 'food99';
  ate: Date | null;
  pausadoEm: Date | null;
  externoSituacao: string | null;
  externoErro: string | null;
  /** A última mudança da linha: na aplicada sem problema, desde quando a pausa está no aplicativo como está (a estendida saiu e entrou de novo). */
  atualizadoEm: Date | null;
}

/** O dia especial da loja (ou da empresa inteira, com `unidadeId` nulo), na ordem de `lerDiasEspeciais`. */
export interface DiaEspecialDoAviso extends DiaEspecialDoHorario {
  tenantId: string;
  unidadeId: string | null;
  /** Quando o dia ficou como está: o pedido de antes disso entrou com a loja aberta. */
  marcadoEm: Date | null;
}

/** O horário da semana (`cardapio_config`). */
export interface SemanaDoAviso {
  tenantId: string;
  unidadeId: string | null;
  horarios: any[] | null;
  horariosRetirada: any[] | null;
  horarioUnico: boolean | null;
}

export interface PedidoDoAviso {
  tenantId: string;
  unidadeId: string | null;
  loja: string;
  canal: CanalDoPedido;
  numero: number | null;
  displayId: string | null;
  status: string;
  tipo: string | null;
  pago: boolean;
  /** O Regem recusou o pedido sozinho, por ser dia fechado. */
  recusado: boolean;
  /** No recusado: o cancelamento ainda não foi confirmado pelo aplicativo, e a rotina segue pedindo. */
  cancelamentoPendente: boolean;
  /** No recusado: o aplicativo não aceitou cancelar, e há um caso aberto na central de atendimento. */
  cancelamentoNaoAceito: boolean;
  /** A hora em que o pedido nasceu no canal (`horaDoPedidoNoCanal`); nulo = o canal não disse, e ele não conta. */
  nasceuEm: Date | null;
  agendado: boolean;
  /** A hora marcada do agendado; nulo com `agendado` = não deu para ler, e ele não conta. */
  agendadoPara: Date | null;
}

export interface LidoDoCanalPausado {
  pausas: PausaDoAviso[];
  dias: DiaEspecialDoAviso[];
  semanas: SemanaDoAviso[];
  pedidos: PedidoDoAviso[];
  /** Quem já reabriu o iFood ou a 99 no dia fechado de agora, pela auditoria: a pausa seguinte apaga o que a linha dizia. */
  reaberturas: Reabertura[];
}

/** De qual empresa ler os pedidos: desde quando, se os agendados de antes também, e de quais lojas (nulo = todas). */
export interface AlvoDosPedidos {
  tenantId: string;
  desde: Date | null;
  agendados: boolean;
  lojas: string[] | null;
}

/** `la` = onde a equipe mexe no pedido no aplicativo; `fechar` = onde ela fecha a loja (na 99, com o que acontece depois). */
type NomesDoCanal = { pausa: PausaDoAviso['canal'] | null; curto: string; o: string; do: string; ele: string; pausado: string; la: string; fechar: string };
const NO_GESTOR = 'no Gestor de Pedidos do iFood';
const NO_PAINEL_DA_ANOTA_AI = 'no painel da Anota AI';
const CANAL: Record<CanalDoPedido, NomesDoCanal> = {
  ifood: { pausa: 'ifood', curto: 'ifood', o: 'o iFood', do: 'do iFood', ele: 'ele', pausado: 'pausado', la: NO_GESTOR, fechar: NO_GESTOR },
  '99food': { pausa: 'food99', curto: '99', o: 'a 99', do: 'da 99', ele: 'ela', pausado: 'pausada', la: 'no app da 99', fechar: ONDE_FECHAR_NA_99 },
  // A Anota AI não tem pausa pelo Regem: dela só há o aviso do dia fechado.
  anotaai: { pausa: null, curto: 'anotaai', o: 'a Anota AI', do: 'da Anota AI', ele: 'ela', pausado: 'pausada', la: NO_PAINEL_DA_ANOTA_AI, fechar: NO_PAINEL_DA_ANOTA_AI },
};
const CANAL_DO_PEDIDO: Record<PausaDoAviso['canal'], CanalDoPedido> = { ifood: 'ifood', food99: '99food' };

/** O que é da loja e o que é da empresa inteira valem para ela; o pedido sem loja só vê o da empresa. */
const valePara = (dona: string | null, loja: string | null): boolean => dona === null || dona === loja;

const valendo = (x: PausaDoAviso, agora: Date): boolean => linhaVigente(x, agora) && !pausaReabertaPelaEquipe(x);

/** Os dias que ainda são "agora": a madrugada é do dia em que a abertura começou, e até o meio-dia o dia fechado de ontem conta. */
function diasDeAgora(agora: Date): string[] {
  const { dia: hoje, hhmm } = agoraEmSaoPaulo(agora);
  return hhmm < '12:00' ? [somarDias(hoje, -1), hoje] : [hoje];
}

/** Qual dos dias de agora este dia especial cobre. */
const cobreAgora = (d: DiaEspecialDoAviso, deAgora: string[]): string | undefined => deAgora.find((x) => d.data <= x && (d.dataFim ?? d.data) >= x);

/** As empresas com um dia fechado valendo agora: só nelas importa se a equipe já reabriu o canal hoje. */
export function empresasNoDiaFechado(dias: DiaEspecialDoAviso[], agora: Date): string[] {
  const deAgora = diasDeAgora(agora);
  return [...new Set(dias.filter((d) => fechaOsAplicativos(d) && cobreAgora(d, deAgora)).map((d) => d.tenantId))];
}

/** Sem pausa valendo nem dia fechado (de hoje em diante), nenhum alvo: os pedidos nem são lidos. */
export function alvosDosPedidos(pausas: PausaDoAviso[], dias: DiaEspecialDoAviso[], agora: Date): AlvoDosPedidos[] {
  const alvos = new Map<string, AlvoDosPedidos>();
  const olhar = (tenantId: string, unidadeId: string | null, desde: Date | null, agendados: boolean) => {
    const a = alvos.get(tenantId) ?? { tenantId, desde: null, agendados: false, lojas: [] };
    if (desde && (!a.desde || desde < a.desde)) a.desde = desde;
    if (agendados) a.agendados = true;
    a.lojas = unidadeId === null || a.lojas === null ? null : [...new Set([...a.lojas, unidadeId])];
    alvos.set(tenantId, a);
  };
  // Da pausa recusada com a loja já fechada no aplicativo nenhum pedido conta (`provaQueNaoSegura`): nem são lidos.
  for (const x of pausas) if (valendo(x, agora) && !pausaRecusadaComALojaFechada(x)) olhar(x.tenantId, x.unidadeId, x.pausadoEm, false);
  const deAgora = diasDeAgora(agora);
  for (const d of dias) {
    if (!fechaOsAplicativos(d) || (d.dataFim ?? d.data) < deAgora[0]) continue;
    const dia = cobreAgora(d, deAgora);
    olhar(d.tenantId, d.unidadeId, dia ? instanteNoFuso(dia, '00:00') : null, true);
  }
  return [...alvos.values()];
}

/** O horário da semana e os dias especiais que valem para o pedido, como no cardápio (`CardapioService.horariosDoTipo`). */
function horarioDe(e: LidoDoCanalPausado, unidadeId: string | null, tipo: string | null) {
  const cfg = e.semanas.find((c) => c.unidadeId === unidadeId) ?? e.semanas.find((c) => c.unidadeId === null);
  const soDaRetirada = (tipo === 'retirada' || tipo === 'local') && cfg?.horarioUnico === false;
  return {
    semana: (soDaRetirada ? cfg?.horariosRetirada : cfg?.horarios) ?? [],
    especiais: especiaisDoTipo(e.dias.filter((d) => valePara(d.unidadeId, unidadeId)), tipo),
  };
}

/**
 * A equipe reabriu o canal naquele dia fechado? O que a linha da pausa diz agora, ou o que a auditoria guardou da noite: a linha é uma só, e a
 * pausa seguinte apaga o que ela dizia. Da Anota AI o Regem não vê a pausa: quem reabriu o iFood ou a 99 está na loja, e atende.
 */
function canalReaberto(
  e: LidoDoCanalPausado,
  onde: { tenantId: string; unidadeId: string | null; canal: CanalDoPedido },
  dia: string,
  momento: Date,
  h: ReturnType<typeof horarioDe>,
): boolean {
  const doCanal = CANAL[onde.canal].pausa;
  const canais: string[] = doCanal ? [doCanal] : ['ifood', 'food99'];
  return (
    e.pausas.some((x) => canais.includes(x.canal) && valePara(x.unidadeId, onde.unidadeId) && equipeReabriuNoDia(x, dia, momento, h.semana, h.especiais)) ||
    reabriuNaqueleDia(e.reaberturas, { tenantId: onde.tenantId, unidadeId: onde.unidadeId, canais }, dia, h.semana, h.especiais)
  );
}

/** O dia fechado (com os aplicativos pausados) em que a loja está agora: o aviso da pausa o cita. O canal que a equipe reabriu não está fechado. */
function diaFechadoDeAgora(
  e: LidoDoCanalPausado,
  onde: { tenantId: string; unidadeId: string | null; canal: CanalDoPedido },
  agora: Date,
): DiaFechado | null {
  const h = horarioDe(e, onde.unidadeId, 'entrega');
  const dia = diaFechadoDoMomento(h.semana, h.especiais, agora);
  return dia?.pausarCanais && !canalReaberto(e, onde, dia.dia, agora, h) ? dia : null;
}

/**
 * O dia fechado deste pedido, pela hora em que ele nasceu ou, no agendado, pela marcada. Null também quando a equipe já reabriu o canal
 * naquele dia, e no pedido feito com a loja aberta (ela só foi marcada como fechada depois). O agendado é do dia pela hora marcada: não
 * importa quando foi feito.
 */
function diaQueFechaOCanal(p: PedidoDoAviso, e: LidoDoCanalPausado): DiaFechado | null {
  const momento = p.agendado ? p.agendadoPara : p.nasceuEm;
  if (!p.nasceuEm || !momento) return null;
  const h = horarioDe(e, p.unidadeId, p.tipo);
  const fechado = diaFechadoDoMomento(h.semana, h.especiais, momento);
  // Sem "Pausar o iFood e a 99", a loja quis seguir recebendo pelos aplicativos naquele dia.
  if (!fechado?.pausarCanais || canalReaberto(e, p, fechado.dia, momento, h)) return null;
  const marcadoEm = p.agendado ? null : e.dias.find((d) => d.id === fechado.id)?.marcadoEm;
  return marcadoEm && p.nasceuEm < marcadoEm ? null : fechado;
}

/** O pedido foi feito com esta pausa valendo (também a que já acabou)? */
function cobre(x: PausaDoAviso, p: PedidoDoAviso): boolean {
  if (CANAL[p.canal].pausa !== x.canal || !valePara(x.unidadeId, p.unidadeId) || !x.pausadoEm || !x.ate || !p.nasceuEm) return false;
  // O agendado para depois da pausa não é a loja recebendo pedido com ela pausada…
  if (p.agendado && !(p.agendadoPara && p.agendadoPara <= x.ate)) return false;
  // …e o do comecinho dela é como o feito antes: não diz nada da pausa, e alguém tem de combinar com o cliente.
  const desde = x.pausadoEm.getTime() + (p.agendado ? CARENCIA_DA_PAUSA_MS : 0);
  return p.nasceuEm.getTime() >= desde && p.nasceuEm <= x.ate;
}

/** Desde quando a pausa está no aplicativo como está. A estendida sai de lá e entra de novo (o `pausado_em` fica): o pedido do meio não a desmente. */
function comecoNoCanal(x: PausaDoAviso): Date {
  const certa = x.externoSituacao === 'aplicada' && !x.externoErro;
  return certa && x.atualizadoEm && x.atualizadoEm > x.pausadoEm! ? x.atualizadoEm : x.pausadoEm!;
}

/** O pedido que esta pausa cobre mostra que ela não segura o canal? */
function provaQueNaoSegura(p: PedidoDoAviso, x: PausaDoAviso, e: LidoDoCanalPausado, agora: Date): boolean {
  // O aplicativo recusou a pausa por a loja já estar fechada lá: se entra pedido, a equipe a abriu por lá, como o texto da pausa manda.
  if (pausaRecusadaComALojaFechada(x)) return false;
  const nasceuEm = p.nasceuEm!.getTime();
  const passouACarencia = (desde: Date) => nasceuEm >= desde.getTime() + CARENCIA_DA_PAUSA_MS;
  // A conferência já achou o problema: todo pedido desde o começo da pausa é dele.
  if (problemaDaPausaNoCanal(x, agora)) return passouACarencia(x.pausadoEm!);
  const noCanal = comecoNoCanal(x);
  const diaFechado = diaQueFechaOCanal(p, e) !== null;
  if (!passouACarencia(diaFechado ? x.pausadoEm! : noCanal)) return false;
  // O Regem só recusa depois de olhar no aplicativo que a loja segue parada lá: não há o que esperar.
  if (p.recusado) return true;
  // Nem no dia fechado, com o pedido de antes de a pausa chegar ao aplicativo, ou no fim dela.
  const semResposta = x.externoSituacao !== 'aplicada' || nasceuEm < noCanal.getTime() || x.ate!.getTime() - agora.getTime() < FIM_DA_PAUSA_MS;
  if (diaFechado && semResposta) return true;
  return agora.getTime() - nasceuEm >= ESPERA_DO_PEDIDO_MS[x.canal];
}

/** O dia fechado em que o pedido caiu, quando isso pede aviso; null = não pede. */
function diaFechadoDoPedido(p: PedidoDoAviso, e: LidoDoCanalPausado, agora: Date): DiaFechado | null {
  const fechado = diaQueFechaOCanal(p, e);
  if (!fechado) return null;
  // O dia passou (a madrugada ainda é dele): o aviso fecha.
  if (fechado.dia < dataNoFuso(agora)) {
    const h = horarioDe(e, p.unidadeId, p.tipo);
    if (diaFechadoDoMomento(h.semana, h.especiais, agora)?.dia !== fechado.dia) return null;
  }
  const pausas = e.pausas.filter((x) => x.canal === CANAL[p.canal].pausa && valePara(x.unidadeId, p.unidadeId));
  // Feito durante uma pausa do canal que já acabou: o aviso foi o dela.
  if (p.agendado) return pausas.some((x) => cobre(x, p)) ? null : fechado;
  // Entrou antes de uma pausa do canal acabar: ou ela já o contou, ou o canal foi pausado depois dele.
  return pausas.some((x) => x.ate && p.nasceuEm! <= x.ate) ? null : fechado;
}

/** Os pedidos de um canal, numa loja, num dia fechado. */
export interface PedidosDoDiaFechado {
  tenantId: string;
  unidadeId: string | null;
  loja: string;
  canal: CanalDoPedido;
  dia: DiaFechado;
  pedidos: PedidoDoAviso[];
}

/** De quem é o aviso da pausa: a loja dela; na da empresa inteira, a loja dos pedidos, quando é uma só. */
function lojaDoAviso(x: PausaDoAviso, pedidos: PedidoDoAviso[]): { unidadeId: string | null; loja: string } {
  const umaSo = new Set(pedidos.map((p) => p.unidadeId)).size === 1;
  return x.unidadeId === null && umaSo ? { unidadeId: pedidos[0].unidadeId, loja: pedidos[0].loja } : { unidadeId: x.unidadeId, loja: x.loja };
}

function avisosDaEmpresa(e: LidoDoCanalPausado, agora: Date): Situacao[] {
  // Cada pedido numa pausa só: a da loja vem antes da da empresa inteira.
  const pausas = e.pausas.filter((x) => valendo(x, agora)).sort((a, b) => Number(a.unidadeId === null) - Number(b.unidadeId === null));
  const daPausa = new Map<PausaDoAviso, PedidoDoAviso[]>(pausas.map((x) => [x, []]));
  const doDia = new Map<string, PedidosDoDiaFechado>();
  for (const p of e.pedidos) {
    const pausa = pausas.find((x) => cobre(x, p));
    if (pausa) {
      // O que ainda não prova nada contra a pausa espera a volta seguinte: não vira o aviso do dia.
      if (provaQueNaoSegura(p, pausa, e, agora)) daPausa.get(pausa)!.push(p);
      continue;
    }
    const dia = diaFechadoDoPedido(p, e, agora);
    if (!dia) continue;
    const chave = `${p.canal}|${p.unidadeId ?? ''}|${dia.dia}`;
    if (!doDia.has(chave)) doDia.set(chave, { tenantId: p.tenantId, unidadeId: p.unidadeId, loja: p.loja, canal: p.canal, dia, pedidos: [] });
    doDia.get(chave)!.pedidos.push(p);
  }
  const fora: Situacao[] = [];
  for (const [pausa, pedidos] of daPausa) {
    const problema = problemaDaPausaNoCanal(pausa, agora);
    if (!problema && !pedidos.length) continue;
    const onde = lojaDoAviso(pausa, pedidos);
    const canal = CANAL_DO_PEDIDO[pausa.canal];
    const dia = diaFechadoDeAgora(e, { tenantId: pausa.tenantId, unidadeId: onde.unidadeId, canal }, agora);
    // Com o aviso da pausa, o do dia não se repete: aquele cita o dia, e os agendados para ele que a pausa não contou.
    const outros: PedidoDoAviso[] = [];
    for (const [chave, g] of doDia) {
      if (g.canal !== canal || g.dia.dia !== dia?.dia || !valePara(onde.unidadeId, g.unidadeId)) continue;
      outros.push(...g.pedidos);
      doDia.delete(chave);
    }
    fora.push(situacaoDaPausaQueNaoSegura({ pausa, ...onde, problema, pedidos, dia, outros }, agora));
  }
  for (const g of doDia.values()) fora.push(situacaoDosPedidosNoDiaFechado(g, agora));
  return fora;
}

/** Os avisos de agora, de todas as empresas lidas. */
export function avisosDoCanalPausado(l: LidoDoCanalPausado, agora: Date): Situacao[] {
  const empresas = new Map<string, LidoDoCanalPausado>();
  const da = (tenantId: string): LidoDoCanalPausado => {
    if (!empresas.has(tenantId)) empresas.set(tenantId, { pausas: [], dias: [], semanas: [], pedidos: [], reaberturas: [] });
    return empresas.get(tenantId)!;
  };
  for (const x of l.pausas) da(x.tenantId).pausas.push(x);
  for (const x of l.dias) da(x.tenantId).dias.push(x);
  for (const x of l.semanas) da(x.tenantId).semanas.push(x);
  for (const x of l.pedidos) da(x.tenantId).pedidos.push(x);
  for (const x of l.reaberturas) da(x.tenantId).reaberturas.push(x);
  return [...empresas.values()].flatMap((e) => avisosDaEmpresa(e, agora));
}

// ───────────────────────────── os textos ─────────────────────────────

/** Onde a equipe atende ou cancela o pedido, pelo guia de uso (o caminho é conferido contra o menu — V65). */
const PAINEL = GUIA_DE_USO.find((x) => x.id === 'aceitar-avancar')?.caminho.join(' › ') ?? 'Delivery › Painel';
/** Onde fica o caso do cancelamento que o aplicativo não aceitou. */
const ATENDIMENTO = GUIA_DE_USO.find((x) => x.id === 'atendimento')?.caminho.join(' › ') ?? 'Atendimento';

const frases = (...f: (string | false | null | undefined)[]): string => f.filter(Boolean).join(' ');
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const comNome = (nome: string): string => (nome.trim() ? ` (${nome.trim()})` : '');
const ehHoje = (d: Date, agora: Date): boolean => dataNoFuso(d) === dataNoFuso(agora);

/** "Entrou 1 pedido do iFood", "Entraram 3 pedidos agendados do iFood". */
const entraram = (n: number, c: NomesDoCanal, agendado = false): string =>
  n === 1 ? `Entrou 1 pedido${agendado ? ' agendado' : ''} ${c.do}` : `Entraram ${n} pedidos${agendado ? ' agendados' : ''} ${c.do}`;

/** Os pedidos como o painel mostra: "#12 · iFood 4821, #13 · iFood 5001 e mais 3". */
function citados(pedidos: PedidoDoAviso[]): string {
  const mais = pedidos.length - PEDIDOS_CITADOS;
  return pedidos.slice(0, PEDIDOS_CITADOS).map(pedidoComoNoQuadro).join(', ') + (mais > 0 ? ` e mais ${mais}` : '');
}

/** "O primeiro foi às 19:51." (noutro dia, "em 23/12 às 22:10") — a hora em que ele nasceu no canal. */
function oPrimeiro(pedidos: PedidoDoAviso[], agora: Date): string {
  const d = new Date(Math.min(...pedidos.map((p) => p.nasceuEm!.getTime())));
  return `${pedidos.length === 1 ? 'Foi' : 'O primeiro foi'} ${ehHoje(d, agora) ? '' : `em ${diaCurto(dataNoFuso(d))} `}às ${horaNoFuso(d)}.`;
}

/** "desde as 18:00, até amanhã às 00:30". */
function janelaDaPausa(x: PausaDoAviso, agora: Date): string {
  const volta = voltaDaPausa(x.ate!, agora);
  const ate = `até ${volta.amanha ? volta.texto : `as ${volta.hora}`}`;
  if (!x.pausadoEm) return ate;
  return `desde ${ehHoje(x.pausadoEm, agora) ? 'as' : `${diaCurto(dataNoFuso(x.pausadoEm))} às`} ${horaNoFuso(x.pausadoEm)}, ${ate}`;
}

const emAberto = (p: PedidoDoAviso): boolean => !SITUACOES_FINAIS_DO_PEDIDO.includes(p.status);
/** Na Anota AI, a devolução do que já foi pago não é do Regem: quem decide é a equipe. */
const pagoNaAnotaAi = (p: PedidoDoAviso): boolean => p.canal === 'anotaai' && p.pago;

/** Os que o Regem recusou sozinho, pelo que o aplicativo respondeu: "já recusou" só o que não ficou pendente nem voltou como caso. */
function osRecusados(pedidos: PedidoDoAviso[], c: NomesDoCanal): string {
  const recusados = pedidos.filter((p) => p.recusado);
  const naoAceitos = recusados.filter((p) => p.cancelamentoNaoAceito);
  const esperando = recusados.filter((p) => p.cancelamentoPendente && !p.cancelamentoNaoAceito);
  const n = recusados.length - naoAceitos.length - esperando.length;
  const feitos = n < pedidos.length ? `O Regem já recusou ${n} deles sozinho.` : n === 1 ? 'O Regem já recusou esse pedido sozinho.' : `O Regem já recusou os ${n} sozinho.`;
  return frases(
    n > 0 && feitos,
    esperando.length > 0 && `O Regem pediu o cancelamento de ${citados(esperando)}, e ${c.o} ainda não confirmou: confira ${c.la}.`,
    naoAceitos.length > 0 && `${maiuscula(c.o)} não aceitou o cancelamento de ${citados(naoAceitos)}: cancele ${c.la}. O caso está em ${ATENDIMENTO}.`,
  );
}

function osPagos(pedidos: PedidoDoAviso[]): string | null {
  const n = pedidos.filter((p) => emAberto(p) && pagoNaAnotaAi(p)).length;
  return n ? `${n} já ${n === 1 ? 'está pago' : 'estão pagos'}: a equipe decide se atende ou se cancela e devolve o valor.` : null;
}

function osEmAberto(pedidos: PedidoDoAviso[]): string | null {
  const n = pedidos.filter((p) => emAberto(p) && !pagoNaAnotaAi(p)).length;
  return n ? `${n} ${n === 1 ? 'segue' : 'seguem'} em aberto em ${PAINEL}: atenda ou cancele.` : null;
}

const TITULO_DO_PROBLEMA: Record<ProblemaDaPausa['causa'], (c: NomesDoCanal) => string> = {
  outra_hora: (c) => `a pausa ${c.do} não está valendo`,
  aberta_no_canal: (c) => `a pausa ${c.do} não está valendo`,
  sem_confirmacao: (c) => `${c.o} não confirmou a pausa`,
  recusada: (c) => `${c.o} não aceitou a pausa`,
};

/** A pausa do iFood ou da 99 que não segura o canal: o problema que a conferência achou, os pedidos que entraram com ela valendo, ou os dois. */
export function situacaoDaPausaQueNaoSegura(
  a: {
    pausa: PausaDoAviso;
    unidadeId: string | null;
    loja: string;
    problema: ProblemaDaPausa | null;
    pedidos: PedidoDoAviso[];
    /** O dia fechado em que a loja está agora, e os agendados para ele que não entraram com a pausa valendo. */
    dia: DiaFechado | null;
    outros: PedidoDoAviso[];
  },
  agora: Date,
): Situacao {
  const { pausa, problema, pedidos, dia, outros } = a;
  const c = CANAL[CANAL_DO_PEDIDO[pausa.canal]];
  const n = pedidos.length;
  const todos = [...pedidos, ...outros];
  const janela = janelaDaPausa(pausa, agora);
  return {
    tenantId: pausa.tenantId,
    unidadeId: a.unidadeId,
    tipo: 'canal_desconectado',
    chave: `pausa:${pausa.canal}:${pausa.id}:${pausa.pausadoEm?.getTime() ?? 0}`,
    titulo: `${a.loja} · ${n || !problema ? `pedidos ${c.do} com ${c.ele} ${c.pausado}` : TITULO_DO_PROBLEMA[problema.causa](c)}`,
    detalhe: frases(
      n
        ? `${entraram(n, c)} com a pausa valendo (${janela}): ${citados(pedidos)}. ${oPrimeiro(pedidos, agora)}`
        : `${maiuscula(c.o)} está ${c.pausado} no Regem ${janela}.`,
      problema?.texto,
      !/feche a loja/i.test(problema?.texto ?? '') && `Feche a loja agora ${c.fechar}.`,
      dia && `A loja está marcada como fechada ${dia.dia === dataNoFuso(agora) ? 'hoje' : `em ${diaCurto(dia.dia)}`}${comNome(dia.nome)}.`,
      outros.length > 0 && `Há ${n ? 'mais ' : ''}${outros.length} ${outros.length === 1 ? 'agendado' : 'agendados'} para este dia: ${citados(outros)}.`,
      osRecusados(todos, c),
      // Fora do dia fechado a loja está trabalhando: o pedido que entrou segue o caminho dele.
      dia && osEmAberto(todos),
    ),
    dados: { canal: c.curto, causa: problema?.causa ?? null, pedidos: n, recusados: todos.filter((p) => p.recusado).length, dia: dia?.dia ?? null, semResolvido: true },
  };
}

/** Os pedidos de um aplicativo que entraram num dia fechado (ou ficaram marcados para ele), sem o aviso da pausa daquele canal. */
export function situacaoDosPedidosNoDiaFechado(g: PedidosDoDiaFechado, agora: Date): Situacao {
  const c = CANAL[g.canal];
  const n = g.pedidos.length;
  const nome = comNome(g.dia.nome);
  const dia = diaCurto(g.dia.dia);
  const soAgendados = g.pedidos.every((p) => p.agendado);
  const abertos = g.pedidos.filter(emAberto).length;
  return {
    tenantId: g.tenantId,
    unidadeId: g.unidadeId,
    tipo: 'canal_desconectado',
    chave: `fechada:${g.canal}:${g.unidadeId ?? 'empresa'}:${g.dia.dia}`,
    titulo: `${g.loja} · ${soAgendados ? `pedidos agendados ${c.do} para um dia fechado` : `pedidos ${c.do} com a loja fechada`}${nome}`,
    detalhe: soAgendados
      ? frases(
          `${entraram(n, c, true)} para ${dia}, dia em que a loja está fechada${nome}: ${citados(g.pedidos)}.`,
          abertos > 0 && `Combine outro horário com ${abertos === 1 ? 'o cliente ou cancele o pedido' : 'os clientes ou cancele os pedidos'}.`,
          `Feche o dia ${dia} também ${c.fechar}.`,
          osRecusados(g.pedidos, c),
          osPagos(g.pedidos),
        )
      : frases(
          `${entraram(n, c)} com a loja fechada por dia especial${nome}: ${citados(g.pedidos)}. ${oPrimeiro(g.pedidos, agora)}`,
          `Feche a loja agora ${c.fechar}.`,
          osRecusados(g.pedidos, c),
          osPagos(g.pedidos),
          osEmAberto(g.pedidos),
        ),
    dados: {
      canal: c.curto,
      dia: g.dia.dia,
      pedidos: n,
      recusados: g.pedidos.filter((p) => p.recusado).length,
      semResolvido: true,
      // O agendado feito na véspera abre o aviso do dia; quando começam a entrar pedidos no próprio dia fechado, o marco novo manda UM
      // lembrete — sem ele, a noite do dia fechado ficaria muda por causa do aviso da véspera.
      ...(soAgendados ? {} : { marco: 'no_dia' }),
    },
  };
}
