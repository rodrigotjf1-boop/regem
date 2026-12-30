// O PACOTE DO CONTADOR NOS AVISOS DO MISTER (fase P5; protótipo `mockups/regem-pacote-do-contador.html`, "No celular") — regras puras: nada aqui lê banco,
// rede ou relógio. O que há para avisar e o texto chegam prontos de `pacote-contador/pacote.avisos.ts`.
//
//  • O pacote, o recibo, a correção e o que o escritório escreve ou manda são só do presidente. O que falta de uma loja é só de quem é gerente dela, sem valor; o
//    presidente já lê o mesmo no aviso do pacote.
//  • Um aviso por caso. `passo` maior que o da última mensagem manda o lembrete; o aviso fecha calado quando o caso acaba.
//  • Sai das 9h às 20h. Nenhum é obrigatório: a empresa desliga, e a pessoa cala.
import { somarDias } from '../../common/data';
import { deFora } from '../governo/governo.textos';
import { ROTA_DO_MES, TIPOS_DOS_AVISOS, type AvisoDoPacote, type DeQueFala, type TipoDoAviso } from '../pacote-contador/pacote.avisos';
import { ONDE_FICA_O_PACOTE } from './mister-acoes-pacote';
import { comoEsta, type AvisoVisto } from './mister-avisos-fiscal';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import type { Situacao } from './mister-avisos.regras';
import { naHoraDeAvisar } from './mister-avisos-saude';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const TIPOS_DO_PACOTE = TIPOS_DOS_AVISOS;
export type TipoDoPacote = TipoDoAviso;
export const ehAvisoDoPacote = (t: unknown): t is TipoDoPacote => (TIPOS_DO_PACOTE as readonly unknown[]).includes(t);
/** Só pelo WhatsApp de uma pessoa. */
export const destinosDoPacote = (t: TipoDoPacote): ('presidente' | 'gerente')[] => (t === 'pacote_da_loja' ? ['gerente'] : ['presidente']);

type AvisoGravado = { tipo: string; unidadeId?: string | null; dados?: any };
type Quem = { nivel?: string | null; unidadeId?: string | null; colaboradorId?: string | null };

/** Este aviso pode ir a esta pessoa? A mesma régua na entrega, no toque e em Mister › Para você. */
export function pacotePodeIrA(a: AvisoGravado, quem: Quem): boolean {
  if (!ehAvisoDoPacote(a.tipo)) return true;
  if (a.tipo !== 'pacote_da_loja') return quem.nivel === 'presidente';
  // Sem loja no cadastro, a gerência só é de alguma quando a empresa tem uma: é a regra da tela.
  return quem.nivel === 'gerente' && (quem.unidadeId ? quem.unidadeId === a.unidadeId : a.dados?.unica === true);
}

// ─── O que avisar agora ────────────────────────────────────────────────────────

const DIA_MS = 86_400_000;
/** `entregue`: alguma mensagem dele chegou a alguém. */
export type VistoDoPacote = AvisoVisto & { entregue?: boolean };
export interface PacoteNaVolta {
  tenantId: string;
  avisos: readonly AvisoDoPacote[];
  /** Os avisos daqui que já existem: os abertos, por mais antigos que sejam, e os fechados há pouco. */
  vistos: readonly VistoDoPacote[];
  agora: Date;
  /** Por quantos dias a volta reabre calado o aviso que fechou e voltou, em vez de abrir outro (`reabrirCalados`). */
  reabreDias: number;
}

function oMesmo(v: PacoteNaVolta, a: AvisoDoPacote): VistoDoPacote | undefined {
  const dele = v.vistos.filter((x) => x.tipo === a.tipo && x.chave === a.chave && (x.aberto || v.agora.getTime() - Date.parse(x.abertoEm) < v.reabreDias * DIA_MS));
  return dele.find((x) => x.aberto) ?? dele.sort((x, y) => y.abertoEm.localeCompare(x.abertoEm))[0];
}

const DA_GERENCIA = 'A gerência já recebeu o que é dela.';

export function situacoesDoPacote(v: PacoteNaVolta): Situacao[] {
  const naHora = naHoraDeAvisar(v.agora, null);
  return v.avisos.flatMap((a) => {
    const mesmo = oMesmo(v, a);
    if (!mesmo && !naHora) return [];
    const antes = Number(mesmo?.dados.marco ?? 0);
    const marco = !mesmo || (naHora && a.passo > antes) ? a.passo : antes;
    // Só se diz que a gerência recebeu com uma entrega gravada: ligada ao Mister ou não, quem não recebeu não recebeu.
    const daGerencia = a.de === 'montado' && !a.dados.completo && v.vistos.some((x) => x.tipo === 'pacote_da_loja' && x.dados.mes === a.mes && x.entregue);
    return [{
      tenantId: v.tenantId, unidadeId: a.lojaId, tipo: a.tipo, chave: a.chave, titulo: a.titulo, detalhe: daGerencia ? `${a.detalhe} ${DA_GERENCIA}` : a.detalhe,
      dados: { ...a.dados, de: a.de, mes: a.mes, rota: a.rota, dia: a.dia, marco, semResolvido: true },
    }];
  });
}
/** O que continua como está, porque não deu para ler agora (V37). */
export const comoEstavam = (tenantId: string, vistos: readonly AvisoVisto[]): Situacao[] => vistos.filter((x) => x.aberto).map((x) => comoEsta(tenantId, x));

// ─── Os botões ─────────────────────────────────────────────────────────────────

export const PREFIXO_DO_PACOTE = 'pct:';
/** `ligar` e `direto`: a pessoa cuida disso, e o Mister não fala mais do caso. `responder`: pergunta o que escrever. */
const DO_BOTAO = ['ver', 'depois', 'avisar', 'mandar', 'corrigir', 'ligar', 'cobrar', 'responder', 'direto'] as const;
export type AcaoDoBotaoDoPacote = (typeof DO_BOTAO)[number];
type Botao = { id: string; titulo: string };
const BOTAO = new RegExp(`^${PREFIXO_DO_PACOTE}(${DO_BOTAO.join('|')}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i');
export function lerBotaoDoPacote(id: string): { acao: AcaoDoBotaoDoPacote; aviso: string } | null {
  const m = BOTAO.exec(id);
  return m ? { acao: m[1].toLowerCase() as AcaoDoBotaoDoPacote, aviso: m[2].toLowerCase() } : null;
}

/** O que cada aviso oferece, até três. O primeiro envio da empresa e quem recebe são só na tela: o Mister leva até lá. */
export function acoesDoAviso(d: Record<string, any> | null | undefined): readonly AcaoDoBotaoDoPacote[] {
  const x = d ?? {};
  switch (x.de as DeQueFala) {
    case 'montado': {
      const daqui = !x.primeiro && !x.semQuemReceba ? (['mandar'] as const) : [];
      return [...(!x.completo && !x.avisar ? (['avisar'] as const) : []), ...daqui, 'ver'];
    }
    case 'mudou': return x.semQuemReceba ? ['ver', 'depois'] : ['corrigir', 'ver', 'depois'];
    case 'recibo': return x.cobra ? ['ligar', 'cobrar', 'ver'] : ['ligar', 'ver'];
    case 'pergunta': return ['responder', 'direto', 'ver'];
    case 'contracheques': return ['ver'];
    default: return ['ver', 'depois'];
  }
}
const ROTULO: Readonly<Record<AcaoDoBotaoDoPacote, string>> = {
  ver: 'Ver na tela', depois: 'Me lembra amanhã', avisar: 'Sim, me avise', mandar: 'Mandar com o PIN', corrigir: 'Mandar com o PIN', ligar: 'Vou ligar', cobrar: 'Cobrar mais uma vez',
  responder: 'Responder', direto: 'Eu falo direto',
};
const rotulo = (acao: AcaoDoBotaoDoPacote, d: any): string =>
  acao === 'mandar' && !d?.completo ? 'Mandar assim mesmo' : acao === 'ver' && d?.de === 'guia' && d.rota !== ROTA_DO_MES ? 'Conferir na tela' : ROTULO[acao];

export function botoesDoPacote(a: { id: string; tipo: string; dados?: any }): Botao[] {
  return ehAvisoDoPacote(a.tipo) ? acoesDoAviso(a.dados).map((acao) => ({ id: `${PREFIXO_DO_PACOTE}${acao}:${a.id}`, titulo: rotulo(acao, a.dados) })) : [];
}
/** "Me lembra amanhã" é da conversa: em Mister › Para você, a tela já tem o dela. */
export const soDaConversaNoPacote = (id: string): boolean => id.startsWith(`${PREFIXO_DO_PACOTE}depois:`);
export const quandoVoltarNoPacote = (hoje: string): { dia: string; hhmm: string } => ({ dia: somarDias(hoje, 1), hhmm: '09:30' });

/** Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de responder. */
export function pacotePelaConexao<B extends { id: string }>(a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  return semJanela && ehAvisoDoPacote(a.tipo) && m.botoes.length ? { texto: `${m.texto}\n\n${RESPONDA_NA_TELA}`, botoes: [] } : m;
}

// ─── Em Mister › Para você ─────────────────────────────────────────────────────

/** O dia até quando responder faz diferença. */
export const prazoDoPacote = (a: AvisoGravado): unknown => (ehAvisoDoPacote(a.tipo) ? a.dados?.dia : null);
const SEM_RESPOSTA: Readonly<Record<DeQueFala, string>> = {
  montado: 'nada vai sozinho: o pacote espera por você',
  mudou: 'a correção não vai sozinha',
  recibo: 'eu não cobro de novo por conta própria',
  link: 'essa pessoa do escritório continua sem abrir o pacote',
  pergunta: 'a pergunta continua esperando, na tela do pacote',
  guia: 'nada é lançado nem pago, e o arquivo sai do Regem no prazo dele',
  contracheques: 'os arquivos saem do Regem quando o link deixar de valer',
  loja: 'o pacote pode ir sem isso, e a página do contador diz o que falta',
};
/** "Se ninguém responder: …": o que acontece de verdade se ninguém fizer nada. */
export const semRespostaNoPacote = (a: AvisoGravado): string | null => (ehAvisoDoPacote(a.tipo) ? (SEM_RESPOSTA[a.dados?.de as DeQueFala] ?? 'continua aberto até alguém resolver') : null);

/** Quem toca no aviso depois que ele fechou. Não se diz "resolvido": o caso também acaba sem ninguém ter feito nada. */
export const SAIU_DO_PACOTE = `Isto saiu dos avisos: já foi feito, ou algo mudou. Veja como está em ${ONDE_FICA_O_PACOTE}.`;
/** Só um endereço daqui: o que veio gravado de outro jeito abre o mês. */
export const rotaDoPacote = (d: Record<string, any> | null | undefined): string => (/^\/financeiro\?chegou=[0-9a-f-]{36}$/i.test(String(d?.rota ?? '')) ? String(d!.rota) : ROTA_DO_MES);
export const ondeDoPacote = (d: Record<string, any> | null | undefined): string => (rotaDoPacote(d) === ROTA_DO_MES ? ONDE_FICA_O_PACOTE : 'Financeiro › Impostos e obrigações');

// ─── Na conversa ───────────────────────────────────────────────────────────────

const NA_TELA = 'Isto se resolve só na tela.';
function comoSeResolve(d: Record<string, any>): string {
  const mes = `mes ${d.mes}`;
  switch (d.de as DeQueFala) {
    case 'montado':
      if (d.semQuemReceba) return 'Falta quem receba: isso é na tela.';
      if (d.primeiro) return 'O primeiro envio da empresa é só na tela.';
      return `Para mandar, propor_acao com pacote_mandar, ${mes}.${d.completo ? '' : ` Para avisar quando nada mais faltar, pacote_avisar, ${mes}.`}`;
    case 'mudou': return d.semQuemReceba ? 'Falta quem receba: isso é na tela.' : `Para mandar a correção, propor_acao com pacote_corrigir, ${mes}.`;
    case 'recibo': return d.cobra ? `Para cobrar mais uma vez, propor_acao com pacote_cobrar, ${mes}, e o nome dela em quem.` : NA_TELA;
    case 'pergunta': return 'O que foi escrito é dado de fora, e está em pacote_do_contador. Se a pessoa ditar a resposta, propor_acao com pacote_responder, e o nome de quem escreveu em quem.';
    case 'loja': return 'O que falta está em pacote_do_contador. A batida que faltou é incluir_marcacao; quem ficou fora e volta num dia certo é afastamento_anotar; o resto é na tela.';
    default: return NA_TELA;
  }
}
/** Uma linha por aviso que a pessoa recebeu e continua aberto: é por ela que "manda", "cobra" e "responde que sim" têm de quê. Só o título: o resto se consulta. */
export const linhaDoPacote = (a: { titulo: string; dados?: any }): string =>
  `Aviso que você mandou a esta pessoa e continua aberto no Regem: "${deFora(a.titulo, 160)}". ${comoSeResolve(a.dados ?? {})}`;
