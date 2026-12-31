// AS AVALIAÇÕES E QUEM TEVE PROBLEMA, NOS AVISOS DO MISTER (fase RC5; protótipo `mockups/regem-avaliacoes-e-clientes.html`, "No celular") — regras puras: nada aqui
// lê banco, rede ou relógio. O que há para avisar e o texto chegam prontos de `avaliacoes-resposta/pelo-mister/avisos-da-reputacao.ts`.
//
// "Reputação" porque `mister-avaliacao-*` já é a avaliação do próprio Mister.
//
//  • Das 9h às 20h no relógio da loja; o resumo da semana, às segundas, a partir das 8h30.
//  • Um aviso por caso. Mais de três do mesmo assunto, na mesma loja e na mesma volta, vão numa mensagem só. A véspera do prazo manda outra.
//  • O gerente recebe só o da loja dele, e nunca um valor em reais. O limite, o resumo e o que o gerente pediu são do presidente.
//  • Nenhum é obrigatório: a empresa desliga, e a pessoa cala. O caso que acaba fecha calado.
import { perfilPadrao, podeAcessar, type Permissoes } from '../../auth/permissoes';
import {
  BOTOES_DO_AVISO, juntos, ROTA_DAS_AVALIACOES, ROTA_DOS_PROBLEMAS, TIPOS_DA_REPUTACAO, type BotaoDoCaso, type CasoParaAvisar, type TipoDaReputacao,
} from '../avaliacoes-resposta/pelo-mister/avisos-da-reputacao';
import { ONDE_FICA_QUEM_TEVE_PROBLEMA, ONDE_FICAM_AS_AVALIACOES, refDe } from '../avaliacoes-resposta/pelo-mister/na-conversa';
import { deFora } from '../governo/governo.textos';
import { comoEsta, type AvisoVisto } from './mister-avisos-fiscal';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import type { Situacao } from './mister-avisos.regras';
import { naHoraDeAvisar } from './mister-avisos-saude';
import { naLoja } from '../dados-da-loja/dados.frases';

/* eslint-disable @typescript-eslint/no-explicit-any */

export { TIPOS_DA_REPUTACAO, type TipoDaReputacao } from '../avaliacoes-resposta/pelo-mister/avisos-da-reputacao';
export const ehAvisoDaReputacao = (t: unknown): t is TipoDaReputacao => (TIPOS_DA_REPUTACAO as readonly unknown[]).includes(t);
const SO_DO_PRESIDENTE: readonly TipoDaReputacao[] = ['desculpa_limite', 'avaliacao_semana'];
/** Só pelo WhatsApp de uma pessoa: o que um cliente disse da loja não vai à tela do salão, ao KDS nem ao Atendimento. */
export const destinosDaReputacao = (t: TipoDaReputacao): ('presidente' | 'gerente')[] => (SO_DO_PRESIDENTE.includes(t) ? ['presidente'] : ['presidente', 'gerente']);

type AvisoGravado = { tipo: string; unidadeId?: string | null; dados?: any };
type Quem = { nivel?: string | null; unidadeId?: string | null; colaboradorId?: string | null; permissoes?: Permissoes | null };

/** Este aviso pode ir a esta pessoa? A mesma régua na entrega, no toque e em Mister › Para você: o nível, a loja e a permissão da tela de cada assunto. */
export function reputacaoPodeIrA(a: AvisoGravado, quem: Quem): boolean {
  if (!ehAvisoDaReputacao(a.tipo)) return true;
  if (quem.nivel === 'presidente') return a.dados?.para !== 'gerente';
  if (quem.nivel !== 'gerente' || SO_DO_PRESIDENTE.includes(a.tipo) || a.dados?.para === 'presidente') return false;
  // Sem loja no cadastro, a gerência só é de alguma quando a empresa tem uma: é a regra da tela.
  if (!(quem.unidadeId ? quem.unidadeId === a.unidadeId : a.dados?.unica === true)) return false;
  return podeAcessar(quem.permissoes ?? perfilPadrao('gerente').permissoes, a.tipo === 'cliente_desculpa' ? 'pedidos' : 'delivery');
}

// ─── O que avisar agora ────────────────────────────────────────────────────────

const DIA_MS = 86_400_000;
/** Acima disto, o mesmo assunto da mesma loja vira uma mensagem só. */
export const SEPARADOS_ATE = 3;
/** O resumo da semana chega antes de a loja abrir. */
const HORA_DO_RESUMO = '08:30';

export interface CasosNaVolta {
  tenantId: string;
  vistos: readonly AvisoVisto[];
  agora: Date;
  /** Por quantos dias a volta reabre calado o aviso que fechou e voltou, em vez de abrir outro (`reabrirCalados`). */
  reabreDias: number;
  casos: readonly CasoParaAvisar[];
  /** A empresa tem uma loja só. */
  unica: boolean;
}
/** Os que ainda valem para não falar de novo: os abertos primeiro, depois os fechados há pouco, do mais novo ao mais antigo. */
const queValem = (v: CasosNaVolta): AvisoVisto[] =>
  v.vistos
    .filter((x) => x.aberto || v.agora.getTime() - Date.parse(x.abertoEm) < v.reabreDias * DIA_MS)
    .sort((x, y) => Number(y.aberto) - Number(x.aberto) || y.abertoEm.localeCompare(x.abertoEm));
const lista = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

const eHora = (c: CasoParaAvisar, agora: Date): boolean => {
  if (c.tipo !== 'avaliacao_semana') return naHoraDeAvisar(agora, c.fuso);
  const { hora } = naLoja(agora, c.fuso);
  return hora >= HORA_DO_RESUMO && hora < '20:00';
};

export function situacoesDaReputacao(v: CasosNaVolta): Situacao[] {
  const dono = new Map<string, AvisoVisto>();
  for (const x of queValem(v)) for (const caso of [x.chave, ...lista(x.dados.casos)]) if (!dono.has(`${x.tipo} ${caso}`)) dono.set(`${x.tipo} ${caso}`, x);
  const noAviso = new Map<AvisoVisto, CasoParaAvisar[]>();
  const novos = new Map<string, CasoParaAvisar[]>();
  const por = <K>(m: Map<K, CasoParaAvisar[]>, k: K, c: CasoParaAvisar): unknown => (m.has(k) ? m.get(k)!.push(c) : m.set(k, [c]));
  for (const c of v.casos) {
    const visto = dono.get(`${c.tipo} ${c.chave}`);
    if (visto) por(noAviso, visto, c);
    else if (!c.espera && eHora(c, v.agora)) por(novos, `${c.tipo} ${c.de} ${c.para} ${c.lojaId}`, c);
  }
  return [
    ...[...noAviso].map(([x, l]) => dosCasos(v, l, x)),
    ...[...novos.values()].flatMap((l) => (l.length > SEPARADOS_ATE ? [dosCasos(v, l)] : l.map((c) => dosCasos(v, [c])))),
  ];
}

function dosCasos(v: CasosNaVolta, l: readonly CasoParaAvisar[], visto?: AvisoVisto): Situacao {
  const [c] = l;
  const um = l.length === 1;
  const dito = um ? c : juntos(l);
  const [passo, foi] = [Math.max(...l.map((x) => x.passo)), Number(visto?.dados.marco ?? 0)];
  const marco = !visto || (passo > foi && eHora(c, v.agora)) ? passo : foi;
  const comValor = um && c.comValor ? { detalheComValor: c.comValor, detalheDoGerente: c.detalhe } : {};
  return {
    tenantId: v.tenantId, unidadeId: c.lojaId, tipo: c.tipo, chave: visto?.chave ?? c.chave, titulo: dito.titulo, detalhe: dito.detalhe,
    dados: {
      de: c.de, casos: l.map((x) => x.chave), quantos: l.length, rota: dito.rota, marco, semResolvido: true, botoes: dito.botoes, para: c.para, ...comValor,
      ...(um && c.id ? { id: c.id } : {}), ...(um && c.motivo ? { motivo: c.motivo, lojaDoMotivo: c.lojaId } : {}),
      // V125: o botão manda o que a mensagem mostrou quando saiu. O texto só anda quando sai outra.
      ...(um && c.texto ? { texto: c.texto, mostrou: visto && marco === foi ? (visto.dados.mostrou ?? null) : c.texto } : {}),
      ...(c.loja ? { loja: c.loja } : {}), ...(dito.dia ? { dia: dito.dia } : {}), ...(v.unica ? { unica: true } : {}),
    },
  };
}

/** O que continua como está, porque não deu para ler agora (V37). */
export const comoEstavam = (tenantId: string, vistos: readonly AvisoVisto[]): Situacao[] => vistos.filter((x) => x.aberto).map((x) => comoEsta(tenantId, x));

// ─── Os botões ─────────────────────────────────────────────────────────────────

export const PREFIXO_DA_REPUTACAO = 'rep:';
const DO_BOTAO = Object.keys(BOTOES_DO_AVISO) as BotaoDoCaso[];
type Botao = { id: string; titulo: string };
const BOTAO = new RegExp(`^${PREFIXO_DA_REPUTACAO}(${DO_BOTAO.join('|')}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i');
export function lerBotaoDaReputacao(id: string): { acao: BotaoDoCaso; aviso: string } | null {
  const m = BOTAO.exec(id);
  return m ? { acao: m[1].toLowerCase() as BotaoDoCaso, aviso: m[2].toLowerCase() } : null;
}
export const idDoBotaoDaReputacao = (acao: BotaoDoCaso, aviso: string): string => `${PREFIXO_DA_REPUTACAO}${acao}:${aviso}`;

/** O WhatsApp aceita três, de até 20 letras cada um. */
const [MAX_BOTOES, MAX_LETRAS] = [3, 20];
/** O que este aviso oferece agora, com o que está gravado nele: a volta refaz os botões junto com o texto. */
export function ofertasDaReputacao(d: Record<string, any> | null | undefined): { acao: BotaoDoCaso; titulo: string }[] {
  const valem = (Array.isArray(d?.botoes) ? d!.botoes : []).flatMap((b: { acao?: unknown; titulo?: unknown }) => {
    if (!(DO_BOTAO as readonly unknown[]).includes(b?.acao)) return [];
    const acao = b.acao as BotaoDoCaso;
    const titulo = typeof b.titulo === 'string' && b.titulo && b.titulo.length <= MAX_LETRAS ? b.titulo : BOTOES_DO_AVISO[acao];
    return [{ acao, titulo }];
  });
  return (valem.length ? valem : [{ acao: 'ver' as const, titulo: BOTOES_DO_AVISO.ver }]).slice(0, MAX_BOTOES);
}
export const botoesDaReputacao = (a: { id: string; tipo: string; dados?: any }): Botao[] =>
  ehAvisoDaReputacao(a.tipo) ? ofertasDaReputacao(a.dados).map((o) => ({ id: idDoBotaoDaReputacao(o.acao, a.id), titulo: o.titulo })) : [];
/** "Mudar o texto" pede que a pessoa escreva: em Mister › Para você, quem faz isso é a tela da avaliação. */
export const soDaConversaNaReputacao = (id: string): boolean => id.startsWith(`${PREFIXO_DA_REPUTACAO}mudar:`);

/** Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de responder. */
export function reputacaoPelaConexao<B extends { id: string }>(a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  return semJanela && ehAvisoDaReputacao(a.tipo) && m.botoes.length ? { texto: `${m.texto}\n\n${RESPONDA_NA_TELA}`, botoes: [] } : m;
}

// ─── Em Mister › Para você ─────────────────────────────────────────────────────

/** O dia até quando responder faz diferença. */
export const prazoDaReputacao = (a: AvisoGravado): unknown => (ehAvisoDaReputacao(a.tipo) ? a.dados?.dia : null);
const SEM_RESPOSTA: Readonly<Record<string, string>> = {
  nova: 'nada é publicado sozinho', motivo: 'nada é dito à cozinha', recado: 'eu conto como ficou no dia combinado', resultado: 'fica só o registro',
  desculpa: 'nenhuma mensagem sai sozinha, e o prazo da resposta corre', pedido: 'quem pediu continua esperando', limite: 'sai só o pedido de desculpa, sem brinde', semana: 'nada muda: é só para você saber',
};
/** "Se ninguém responder: …": o que acontece de verdade se ninguém fizer nada. */
export const semRespostaNaReputacao = (a: AvisoGravado): string | null => (ehAvisoDaReputacao(a.tipo) ? SEM_RESPOSTA[String(a.dados?.de)] ?? 'continua aberto até alguém resolver' : null);

const ID = '[0-9a-f-]{36}';
const ROTAS: readonly [RegExp, string][] = [
  [new RegExp(`^${ROTA_DAS_AVALIACOES}(\\?avaliacao=${ID})?$`, 'i'), ONDE_FICAM_AS_AVALIACOES],
  [new RegExp(`^${ROTA_DOS_PROBLEMAS}(\\?pedido=${ID})?$`, 'i'), ONDE_FICA_QUEM_TEVE_PROBLEMA],
];
/** Só um endereço daqui: o que veio gravado de outro jeito abre a lista das avaliações. */
export const rotaDaReputacao = (d: Record<string, any> | null | undefined): string => (ROTAS.some(([r]) => r.test(String(d?.rota ?? ''))) ? String(d!.rota) : ROTA_DAS_AVALIACOES);
export const ondeDaReputacao = (d: Record<string, any> | null | undefined): string => ROTAS.find(([r]) => r.test(rotaDaReputacao(d)))![1];
/** Quem toca no aviso depois que ele fechou. Não se diz "resolvido": o prazo também acaba sem ninguém ter feito nada. */
export const saiuDaReputacao = (d: Record<string, any> | null | undefined): string => `Isto saiu dos avisos: alguém já respondeu, ou o prazo passou. Veja como está em ${ondeDaReputacao(d)}.`;

// ─── Na conversa ───────────────────────────────────────────────────────────────

function comoSeResolve(d: Record<string, any>): string {
  const qual = `qual "${refDe(d.id)}"`;
  if (d.quantos > 1) return `As de agora estão em clientes_e_avaliacoes, com assunto ${d.rota === ROTA_DOS_PROBLEMAS ? 'problemas' : 'avaliacoes'}.`;
  if (d.de === 'nova') return `Se a pessoa ditar ou mudar o texto, propor_acao com resposta_publicar, ${qual}, e o texto inteiro.`;
  if (d.de === 'desculpa' || d.de === 'pedido') return `Para mandar, propor_acao com desculpa_com_brinde ou desculpa_sem_brinde, ${qual}.`;
  if (d.de === 'motivo') return `Se a pessoa decidir, propor_acao com motivo_decidir, motivo ${deFora(d.motivo, 20)}${d.loja ? `, loja "${deFora(d.loja, 60)}"` : ''}.`;
  return 'Isto é só para a pessoa saber.';
}
/** Uma linha por aviso que a pessoa recebeu e continua aberto: é por ela que "manda", "deixa mais curto" e "agora não" têm de quê. Só o título: o resto se consulta. */
export const linhaDaReputacao = (a: { titulo: string; dados?: any }): string =>
  `Aviso que você mandou a esta pessoa e continua aberto no Regem: "${deFora(a.titulo, 160).replace(/["“”]/g, "'")}". ${comoSeResolve(a.dados ?? {})}`;

