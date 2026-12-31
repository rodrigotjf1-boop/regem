// A LOJA CERTA NOS APLICATIVOS, NOS AVISOS DO MISTER (fase AP5; protótipo `mockups/regem-lojas-nos-aplicativos.html`, "No celular") — regras puras: nada aqui lê
// banco, rede ou relógio. O que há para avisar e o texto chegam prontos de `lojas-nos-aplicativos/avisos-dos-aplicativos.ts`.
//
//  • A loja fechada num aplicativo sai na hora. O produto que não devia estar à venda, com a loja aberta. O resto, das 9h às 20h no relógio da loja.
//  • Um aviso por caso. Mais de três do mesmo assunto, na mesma loja e na mesma volta, vão numa mensagem só.
//  • O gerente recebe só o da loja dele, e nunca um valor em reais. Preço, foto, horário, feriado e a bebida são do presidente.
//  • O que o gerente pede ao presidente ("Pedir ao presidente", na tela) vai com o nome dele, também quando o mesmo aviso já tinha saído.
//  • Nenhum é obrigatório: a empresa desliga, e a pessoa cala. O caso que acaba fecha calado.
import { perfilPadrao, podeAcessar, type Permissoes } from '../../auth/permissoes';
import { deFora } from '../governo/governo.textos';
import { ONDE_FICA_A_BEBIDA, ONDE_FICAM_OS_CANCELAMENTOS, ONDE_SE_ARRUMA } from '../lojas-nos-aplicativos/na-conversa';
import {
  juntos, textoDaPergunta, textoDoContestar, TIPOS_DOS_AVISOS, type AchadoParaAvisar, type BebidaParaAvisar, type ContestarDaLoja, type Dito, type PerguntaDoContestado, type TipoDoAviso,
} from '../lojas-nos-aplicativos/avisos-dos-aplicativos';
import { comoEsta, type AvisoVisto } from './mister-avisos-fiscal';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import type { Situacao } from './mister-avisos.regras';
import { naHoraDeAvisar } from './mister-avisos-saude';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const TIPOS_DOS_APLICATIVOS = TIPOS_DOS_AVISOS;
export type TipoDosAplicativos = TipoDoAviso;
export const ehAvisoDosAplicativos = (t: unknown): t is TipoDosAplicativos => (TIPOS_DOS_APLICATIVOS as readonly unknown[]).includes(t);
const SO_DO_PRESIDENTE: readonly TipoDosAplicativos[] = ['aplicativo_diferenca', 'bebida_pela_internet'];
/** Só pelo WhatsApp de uma pessoa. */
export const destinosDosAplicativos = (t: TipoDosAplicativos): ('presidente' | 'gerente')[] => (SO_DO_PRESIDENTE.includes(t) ? ['presidente'] : ['presidente', 'gerente']);

type AvisoGravado = { tipo: string; unidadeId?: string | null; dados?: any };
type Quem = { nivel?: string | null; unidadeId?: string | null; permissoes?: Permissoes | null };

/** Este aviso pode ir a esta pessoa? A mesma régua na entrega, no toque e em Mister › Para você: o nível, a loja e a permissão da tela de cada assunto. */
export function aplicativoPodeIrA(a: AvisoGravado, quem: Quem): boolean {
  if (!ehAvisoDosAplicativos(a.tipo) || quem.nivel === 'presidente') return true;
  if (quem.nivel !== 'gerente' || SO_DO_PRESIDENTE.includes(a.tipo)) return false;
  // Sem loja no cadastro, a gerência só é de alguma quando a empresa tem uma: é a regra da tela.
  if (!(quem.unidadeId ? quem.unidadeId === a.unidadeId : a.dados?.unica === true)) return false;
  return podeAcessar(quem.permissoes ?? perfilPadrao('gerente').permissoes, a.tipo === 'aplicativo_contestar' ? 'pedidos' : 'loja');
}

// ─── O que avisar agora ────────────────────────────────────────────────────────

const DIA_MS = 86_400_000;
/** Acima disto, o mesmo assunto da mesma loja vira uma mensagem só. */
export const SEPARADOS_ATE = 3;
/** Quantas perguntas sobre o que já foi contestado esperam resposta ao mesmo tempo. */
export const PERGUNTAS_POR_VEZ = 3;
export const ROTA_DE_ARRUMAR = '/catalogo?aba=aplicativos';
export const ROTA_DOS_CANCELAMENTOS = '/atendimento/cancelamentos';
export const ROTA_DA_BEBIDA = '/produtos?aba=bebida';
const doPedido = (id: string): string => `${ROTA_DOS_CANCELAMENTOS}?pedido=${id}`;

/** `reabreDias`: por quantos dias a volta reabre calado o aviso que fechou e voltou, em vez de abrir outro (`reabrirCalados`). */
interface NaVolta { tenantId: string; vistos: readonly AvisoVisto[]; agora: Date; reabreDias: number }

/** Os que ainda valem para não falar de novo: os abertos primeiro, depois os fechados há pouco, do mais novo ao mais antigo. */
const queValem = (v: NaVolta): AvisoVisto[] =>
  v.vistos
    .filter((x) => x.aberto || v.agora.getTime() - Date.parse(x.abertoEm) < v.reabreDias * DIA_MS)
    .sort((x, y) => Number(y.aberto) - Number(x.aberto) || y.abertoEm.localeCompare(x.abertoEm));
const lista = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
/** O valor é só do presidente: a gerência lê o texto sem ele, também quem vê valores nas outras telas. */
const comValor = (d: Dito): Record<string, unknown> => (d.comValor ? { detalheComValor: d.comValor, detalheDoGerente: d.detalhe } : {});

export interface AchadosNaVolta extends NaVolta {
  /** Só o que está aberto agora, uma linha para cada assunto e item. */
  achados: readonly AchadoParaAvisar[];
  /** A empresa tem uma loja só. */
  unica: boolean;
}

/** Pode sair agora? A loja fechada não espera; o produto sai enquanto a loja vende; o resto, em hora de gente ler. */
function eHora(a: AchadoParaAvisar, agora: Date): boolean {
  if (a.tipo === 'aplicativo_loja_fechada') return true;
  if (a.tipo === 'aplicativo_produto' && a.aberta !== null) return a.aberta;
  return naHoraDeAvisar(agora, a.fuso);
}

export function situacoesDosAchados(v: AchadosNaVolta): Situacao[] {
  // De que aviso é cada achado: pela vez em que ele abriu. O mesmo erro que acabou e voltou é outra vez, e outro aviso.
  const dono = new Map<string, AvisoVisto>();
  for (const x of queValem(v)) for (const vez of [x.chave, ...lista(x.dados.vez)]) if (!dono.has(`${x.tipo} ${vez}`)) dono.set(`${x.tipo} ${vez}`, x);
  const noAviso = new Map<AvisoVisto, AchadoParaAvisar[]>();
  const novos = new Map<string, AchadoParaAvisar[]>();
  const pedidos: AchadoParaAvisar[] = [];
  const por = <K>(m: Map<K, AchadoParaAvisar[]>, k: K, a: AchadoParaAvisar): unknown => (m.has(k) ? m.get(k)!.push(a) : m.set(k, [a]));
  for (const a of v.achados) {
    const visto = a.vezes.map((vez) => dono.get(`${a.tipo} ${vez}`)).find(Boolean);
    const soDele = !!visto && lista(visto.dados.vez).every((vez) => a.vezes.includes(vez));
    // O que o gerente pediu fala por si: sai do aviso que juntava vários, e não espera com eles.
    if (a.pedido && !soDele && !a.indo && eHora(a, v.agora)) pedidos.push(a);
    else if (visto) por(noAviso, visto, a);
    // O que alguém já mandou arrumar espera a resposta do aplicativo antes de virar mensagem.
    else if (!a.indo && eHora(a, v.agora)) por(novos, `${a.lojaId} ${a.assunto}`, a);
  }
  return [
    ...[...noAviso].map(([x, l]) => dosAchados(v, l, x)),
    ...pedidos.map((a) => dosAchados(v, [a])),
    ...[...novos.values()].flatMap((l) => (l.length > SEPARADOS_ATE ? [dosAchados(v, l)] : l.map((a) => dosAchados(v, [a])))),
  ];
}

function dosAchados(v: AchadosNaVolta, l: readonly AchadoParaAvisar[], visto?: AvisoVisto): Situacao {
  const [a] = l;
  const dito = l.length > 1 ? juntos(l) : a;
  const [passo, foi, naHora] = [Math.max(...l.map((x) => x.passo)), Number(visto?.dados.marco ?? 0), naHoraDeAvisar(v.agora, a.fuso)];
  const pedido = l.length === 1 && !a.indo ? a.pedido : null;
  // O aviso já saiu, e o gerente pediu depois: o presidente recebe outra mensagem, com o nome de quem pediu.
  const pediu = !!visto && !!pedido && naHora && visto.dados.pedidoEm !== pedido.em;
  // O segundo passo é a véspera do dia especial: é ele que manda a outra mensagem.
  const marco = !visto ? passo : pediu ? foi + 1 : passo > foi && naHora ? passo : foi;
  const pedidoEm = !visto || pediu ? pedido?.em : visto.dados.pedidoEm;
  const ids = l.flatMap((x) => x.ids);
  return {
    tenantId: v.tenantId, unidadeId: a.lojaId, tipo: a.tipo, chave: visto?.chave ?? (pedido ? `pedido:${a.vezes[0]}` : a.vezes[0]), titulo: dito.titulo, detalhe: dito.detalhe,
    dados: {
      de: 'achado', assunto: a.assunto, ids, mostrou: visto && marco === foi ? lista(visto.dados.mostrou) : ids, vez: l.flatMap((x) => x.vezes), quantos: l.length, rota: ROTA_DE_ARRUMAR, marco, semResolvido: true, ...comValor(dito),
      ...(l.length === 1 ? { nome: a.nome, apps: a.apps, botoes: a.botoes } : {}), ...(a.loja ? { loja: a.loja } : {}), ...(a.dia ? { dia: a.dia } : {}), ...(v.unica ? { unica: true } : {}),
      ...(pedidoEm ? { pedidoEm } : {}),
    },
  };
}

export interface ContestarNaVolta extends NaVolta {
  /** `lembrar`: quantos dias antes do prazo o Mister lembra outra vez, dos ajustes da empresa. */
  lojas: readonly (ContestarDaLoja & { lembrar: number })[];
}
const diasAte = (dia: string, hoje: string): number => Math.round((Date.parse(`${dia}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / DIA_MS);
const daPergunta = (p: PerguntaDoContestado): string => `pergunta:${p.qual}:${p.id}`;

/**
 * Os cancelamentos: um aviso por loja, com o que ainda dá, e uma pergunta para cada um já contestado que espera resposta. A mensagem sai de novo quando entra um
 * pedido novo ou quando um deles chega perto do prazo, no máximo uma vez por dia; o que vence hoje e ninguém lembrou não espera o dia seguinte.
 */
export function situacoesDoContestar(v: ContestarNaVolta): Situacao[] {
  const valem = queValem(v).filter((x) => x.tipo === 'aplicativo_contestar');
  return v.lojas.flatMap((c) => [...dosPedidos(v, c, valem), ...dasPerguntas(v, c, valem)]);
}

function dosPedidos(v: ContestarNaVolta, c: ContestarDaLoja & { lembrar: number }, valem: readonly AvisoVisto[]): Situacao[] {
  if (!c.pedidos.length) return [];
  const ids = c.pedidos.map((p) => p.id);
  const visto = valem.find((x) => x.unidadeId === c.lojaId && x.dados.de === 'contestar' && (x.aberto || lista(x.dados.pedidos).some((id) => ids.includes(id))));
  const naHora = naHoraDeAvisar(v.agora, c.fuso);
  if (!visto && !naHora) return [];
  const d = visto?.dados ?? {};
  const [ditos, lembrados, marco] = [lista(d.ditos), lista(d.lembrados), Number(d.marco ?? 0)];
  const perto = c.pedidos.filter((p) => diasAte(p.vence, c.hoje) <= c.lembrar && !lembrados.includes(p.id));
  const pede = perto.length > 0 || ids.some((id) => !ditos.includes(id));
  const fala = naHora && pede && (d.falouEm !== c.hoje || perto.some((p) => p.vence <= c.hoje));
  const [primeiro, dito] = [c.pedidos[0], textoDoContestar(c)];
  return [{
    tenantId: v.tenantId, unidadeId: c.lojaId, tipo: 'aplicativo_contestar', chave: visto?.chave ?? `${c.lojaId}:${primeiro.id}`, titulo: dito.titulo, detalhe: dito.detalhe,
    dados: {
      de: 'contestar', pedidos: ids, quantos: ids.length, primeiro: { id: primeiro.id, numero: primeiro.numero }, dia: primeiro.vence, rota: ROTA_DOS_CANCELAMENTOS, semResolvido: true, ...comValor(dito),
      ...(c.loja ? { loja: c.loja } : { unica: true }), marco: fala ? marco + 1 : marco, falouEm: fala ? c.hoje : d.falouEm ?? null,
      ditos: fala ? somar(ditos, ids) : ditos, lembrados: fala ? somar(lembrados, perto.map((p) => p.id)) : lembrados,
    },
  }];
}
/** Sem crescer para sempre: os últimos bastam para não repetir. */
const somar = (l: readonly string[], mais: readonly string[]): string[] => [...new Set([...l, ...mais])].slice(-200);

function dasPerguntas(v: ContestarNaVolta, c: ContestarDaLoja, valem: readonly AvisoVisto[]): Situacao[] {
  const jaFeita = (p: PerguntaDoContestado): boolean => valem.some((x) => x.chave === daPergunta(p));
  const feitas = c.perguntas.filter(jaFeita);
  const novas = naHoraDeAvisar(v.agora, c.fuso) ? c.perguntas.filter((p) => !jaFeita(p)).slice(0, Math.max(0, PERGUNTAS_POR_VEZ - feitas.length)) : [];
  return [...feitas, ...novas].map((p) => {
    const { titulo, detalhe } = textoDaPergunta(p, c.loja);
    return {
      tenantId: v.tenantId, unidadeId: c.lojaId, tipo: 'aplicativo_contestar', chave: daPergunta(p), titulo, detalhe,
      dados: { de: 'pergunta', pergunta: { id: p.id, qual: p.qual }, numero: p.numero, rota: doPedido(p.id), marco: 1, semResolvido: true, ...(c.loja ? { loja: c.loja } : { unica: true }) },
    };
  });
}

/** A data da bebida: um aviso só, com uma mensagem a cada passo (60, 30 e 7 dias antes, e no último dia). */
export function situacoesDaBebida(v: NaVolta & { bebida: BebidaParaAvisar | null }): Situacao[] {
  const b = v.bebida;
  if (!b) return [];
  const visto = queValem(v).find((x) => x.tipo === 'bebida_pela_internet' && x.chave === b.dia);
  const naHora = naHoraDeAvisar(v.agora, null);
  if (!visto && !naHora) return [];
  const foi = Number(visto?.dados.marco ?? 0);
  return [{
    tenantId: v.tenantId, unidadeId: null, tipo: 'bebida_pela_internet', chave: b.dia, titulo: b.titulo, detalhe: b.detalhe,
    dados: { de: 'bebida', dia: b.dia, rota: ROTA_DA_BEBIDA, marco: !visto || (naHora && b.passo > foi) ? b.passo : foi, semResolvido: true },
  }];
}

/** O que continua como está, porque não deu para ler agora (V37). */
export const comoEstavam = (tenantId: string, vistos: readonly AvisoVisto[]): Situacao[] => vistos.filter((x) => x.aberto).map((x) => comoEsta(tenantId, x));

// ─── Os botões ─────────────────────────────────────────────────────────────────

export const PREFIXO_DOS_APLICATIVOS = 'apl:';
const DO_BOTAO = [
  'abrir', 'hoje_nao_abre', 'pausar', 'religar', 'deixar_pausado', 'tirar_da_tv', 'ver_estoque', 'acertar_preco', 'por_foto', 'de_proposito', 'sempre', 'trinta_dias', 'copiar_passos', 'ja_mudei',
  'ver', 'ver_pedido', 'contestei', 'aceitou', 'nao_aceitou', 'voltou', 'ainda_nao',
] as const;
export type AcaoDoBotaoDosAplicativos = (typeof DO_BOTAO)[number];
type Botao = { id: string; titulo: string };
const BOTAO = new RegExp(`^${PREFIXO_DOS_APLICATIVOS}(${DO_BOTAO.join('|')}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i');
export function lerBotaoDosAplicativos(id: string): { acao: AcaoDoBotaoDosAplicativos; aviso: string } | null {
  const m = BOTAO.exec(id);
  return m ? { acao: m[1].toLowerCase() as AcaoDoBotaoDosAplicativos, aviso: m[2].toLowerCase() } : null;
}

/** O WhatsApp aceita três, de até 20 letras cada um. */
const [MAX_BOTOES, MAX_LETRAS] = [3, 20];
type Oferta = { acao: AcaoDoBotaoDosAplicativos; titulo: string };
const VER: Oferta = { acao: 'ver', titulo: 'Ver na tela' };
const VER_A_LISTA: Oferta = { acao: 'ver', titulo: 'Ver a lista' };

/** O que este aviso oferece agora, com o que está gravado nele: a volta refaz os botões junto com o texto. */
export function ofertasDoAviso(d: Record<string, any> | null | undefined): Oferta[] {
  const x = d ?? {};
  if (x.de === 'pergunta')
    return [
      ...(x.pergunta?.qual === 'dinheiro' ? [{ acao: 'voltou' as const, titulo: 'Voltou' }] : [{ acao: 'aceitou' as const, titulo: 'Aceitou' }, { acao: 'nao_aceitou' as const, titulo: 'Não aceitou' }]),
      { acao: 'ainda_nao' as const, titulo: 'Ainda não' },
    ];
  if (x.de === 'contestar') {
    const numero = `Ver o ${x.primeiro?.numero}`;
    return [{ acao: 'ver_pedido', titulo: numero.length <= MAX_LETRAS && /\d/.test(numero) ? numero : 'Ver o pedido' }, x.quantos > 1 ? VER_A_LISTA : { acao: 'contestei', titulo: 'Já contestei' }];
  }
  if (x.de !== 'achado') return [VER];
  if (x.quantos > 1) return [VER_A_LISTA];
  const da = (Array.isArray(x.botoes) ? x.botoes : []) as { acao?: unknown; rotulo?: unknown }[];
  const valem = da.flatMap(({ acao, rotulo }): Oferta[] => {
    if (!(DO_BOTAO as readonly unknown[]).includes(acao)) return [];
    // Na conversa o passo a passo se lê; copiar é da tela.
    const titulo = acao === 'copiar_passos' ? 'Ver o passo a passo' : String(rotulo ?? '');
    return titulo && titulo.length <= MAX_LETRAS ? [{ acao: acao as AcaoDoBotaoDosAplicativos, titulo }] : [];
  });
  // O que só se faz no Portal começa pelo passo a passo.
  const naOrdem = [...valem.filter((o) => o.acao === 'copiar_passos'), ...valem.filter((o) => o.acao !== 'copiar_passos')];
  return (naOrdem.length ? naOrdem : [VER]).slice(0, MAX_BOTOES);
}
export const idDoBotao = (acao: AcaoDoBotaoDosAplicativos, aviso: string): string => `${PREFIXO_DOS_APLICATIVOS}${acao}:${aviso}`;
export function botoesDosAplicativos(a: { id: string; tipo: string; dados?: any }): Botao[] {
  return ehAvisoDosAplicativos(a.tipo) ? ofertasDoAviso(a.dados).map((o) => ({ id: idDoBotao(o.acao, a.id), titulo: o.titulo })) : [];
}
/** O "Ainda tem" pergunta quantos, e a resposta é escrita: em Mister › Para você, quem acerta é a tela do estoque. */
export const soDaConversaNosAplicativos = (id: string): boolean => id.startsWith(`${PREFIXO_DOS_APLICATIVOS}ver_estoque:`);

/** Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de responder. */
export function aplicativosPelaConexao<B extends { id: string }>(a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  return semJanela && ehAvisoDosAplicativos(a.tipo) && m.botoes.length ? { texto: `${m.texto}\n\n${RESPONDA_NA_TELA}`, botoes: [] } : m;
}

// ─── Em Mister › Para você ─────────────────────────────────────────────────────

/** O dia até quando responder faz diferença. */
export const prazoDosAplicativos = (a: AvisoGravado): unknown => (ehAvisoDosAplicativos(a.tipo) ? a.dados?.dia : null);
const SEM_RESPOSTA: Readonly<Record<string, string>> = {
  loja_fechada: 'nada é aberto sozinho: a loja segue fechada por lá', fora_de_venda: 'nada é pausado sozinho: ele segue à venda por lá', sem_estoque: 'nada é pausado sozinho: ele segue à venda por lá',
  voltou: 'nada é religado sozinho: ele segue pausado por lá', tv: 'a TV continua mostrando à venda', preco: 'nenhum preço muda sozinho', foto: 'nenhuma foto vai sozinha', horario: 'o horário de lá não muda sozinho',
  feriado: 'eu lembro de novo na véspera', contestar: 'o Regem não contesta: passado o prazo do aplicativo, não dá mais', pergunta: 'a pergunta continua esperando, na tela dos cancelamentos',
  bebida: 'sem a sua escolha, nada sai sozinho do cardápio digital',
};
/** "Se ninguém responder: …": o que acontece de verdade se ninguém fizer nada. */
export const semRespostaNosAplicativos = (a: AvisoGravado): string | null =>
  ehAvisoDosAplicativos(a.tipo) ? SEM_RESPOSTA[a.dados?.de === 'achado' ? a.dados.assunto : a.dados?.de] ?? 'continua aberto até alguém resolver' : null;

const ROTAS: readonly [RegExp, string][] = [
  [/^\/atendimento\/cancelamentos(\?pedido=[0-9a-f-]{36})?$/i, ONDE_FICAM_OS_CANCELAMENTOS], [/^\/produtos\?aba=bebida$/, ONDE_FICA_A_BEBIDA], [/^\/catalogo\?aba=aplicativos$/, ONDE_SE_ARRUMA],
];
/** Só um endereço daqui: o que veio gravado de outro jeito abre a lista do que há para arrumar. */
export const rotaDosAplicativos = (d: Record<string, any> | null | undefined): string => (ROTAS.some(([r]) => r.test(String(d?.rota ?? ''))) ? String(d!.rota) : ROTA_DE_ARRUMAR);
export const ondeDosAplicativos = (d: Record<string, any> | null | undefined): string => ROTAS.find(([r]) => r.test(rotaDosAplicativos(d)))![1];
/** Quem toca no aviso depois que ele fechou. Não se diz "resolvido": o caso também acaba sem ninguém ter feito nada. */
export const saiuDosAplicativos = (d: Record<string, any> | null | undefined): string => `Isto saiu dos avisos: já foi arrumado, ou algo mudou. Veja como está em ${ondeDosAplicativos(d)}.`;

// ─── Na conversa ───────────────────────────────────────────────────────────────

const NA_TELA = 'Isto se resolve na tela.';
function comoSeResolve(d: Record<string, any>): string {
  const dela = d.loja ? `, loja "${deFora(d.loja, 60)}"` : '';
  if (d.de === 'contestar') return `São os pedidos de aplicativos_da_loja, com assunto cancelamentos${dela}. Se a pessoa disser que contestou um, propor_acao com cancelamento_anotar e o número dele.`;
  if (d.de === 'pergunta') return `Se a pessoa disser o que houve, propor_acao com cancelamento_anotar, pedido ${deFora(d.numero, 20)}.`;
  if (d.de !== 'achado') return NA_TELA;
  if (d.quantos > 1) return `Os itens estão em aplicativos_da_loja, com assunto arrumar${dela}. Um de cada vez, propor_acao com aplicativo_arrumar.`;
  const item = d.assunto === 'loja_fechada' ? 'a loja fechada' : `item "${deFora(d.nome, 80)}"`;
  if (d.assunto === 'preco' || d.assunto === 'foto') return `Para acertar, propor_acao com aplicativo_acertar, ${item}${dela}. Se for de propósito, aplicativo_arrumar com de_proposito.`;
  const estoque = d.assunto === 'sem_estoque' ? ' Se a pessoa disser quantos ainda tem, proponha movimentar_estoque com o saldo contado, e nada muda no aplicativo.' : '';
  return `Para responder, propor_acao com aplicativo_arrumar, ${item}${dela}.${estoque}`;
}
/** Uma linha por aviso que a pessoa recebeu e continua aberto: é por ela que "abre", "é de propósito" e "contestei" têm de quê. Só o título: o resto se consulta. */
export const linhaDosAplicativos = (a: { titulo: string; dados?: any }): string =>
  `Aviso que você mandou a esta pessoa e continua aberto no Regem: "${deFora(a.titulo, 160)}". ${comoSeResolve(a.dados ?? {})}`;
