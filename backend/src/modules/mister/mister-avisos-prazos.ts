// OS PRAZOS DAS PESSOAS E A GORJETA DO MÊS NOS AVISOS DO MISTER (fase D5 de "Prazos das pessoas, sindicato e gorjeta"; protótipo
// `mockups/regem-prazos-das-pessoas.html`, "No celular") — regras puras: nada aqui lê banco, rede ou relógio.
//
//  • Um aviso por prazo. A marca nova (dez dias antes, três dias antes, o último dia seguro) é o lembrete dele, e ele fecha calado quando
//    alguém anota ou a situação muda.
//  • Sai das 9h às 20h da loja; dentro disso, a hora é a da pessoa. O texto chega pronto (`prazos-pessoas/frases-do-aviso.ts` e
//    `prazos-pessoas/gorjeta/aviso-da-gorjeta.ts`), com a data, e nunca é escrito pela IA.
//  • A gerência recebe o que a tela mostra a ela, sem valor nenhum. Contrato, dinheiro e gorjeta são do presidente.
//  • O último dia seguro da rescisão e do papel das férias tem um tipo só dele (DP-15). Até o sim do dono, é um aviso comum: nasce ligado, e
//    a pessoa pode calar ou desligar (`OS_DOIS_NAO_SE_DESLIGAM`, em `prazos-pessoas/avisos-dos-prazos.ts`).
import { dataNoFuso, somarDias } from '../../common/data';
import { ACOES_DA_GERENCIA, type ChaveDaAcao } from '../prazos-pessoas/gaveta-do-prazo';
import type { AvisoDaGorjeta, MomentoDaGorjeta } from '../prazos-pessoas/gorjeta/aviso-da-gorjeta';
import { TIPOS_DE_PRAZO, type TipoDePrazo } from '../prazos-pessoas/linhas-dos-prazos';
import type { AvisoParaMandar } from '../prazos-pessoas/prazos-pessoas.service';
import { comoEsta, type AvisoVisto } from './mister-avisos-fiscal';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import type { Situacao } from './mister-avisos.regras';
import { naHoraDeAvisar } from './mister-avisos-saude';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const TIPOS_DOS_PRAZOS = ['prazo_da_equipe', 'prazo_dia_seguro', 'gorjeta_do_mes'] as const;
export type TipoDosPrazos = (typeof TIPOS_DOS_PRAZOS)[number];
export const ehAvisoDosPrazos = (t: unknown): t is TipoDosPrazos => (TIPOS_DOS_PRAZOS as readonly unknown[]).includes(t);
/** Só pelo WhatsApp, e a gorjeta só ao presidente. */
export const destinosDosPrazos = (t: TipoDosPrazos): ('presidente' | 'gerente')[] => (t === 'gorjeta_do_mes' ? ['presidente'] : ['presidente', 'gerente']);

type AvisoGravado = { tipo: string; dados?: any };

/**
 * Este aviso pode ir a esta pessoa? A mesma régua na entrega, no toque e em Mister › Para você. A gerência sem loja, numa empresa de várias,
 * não vê os prazos de nenhuma na tela, e aqui também não.
 */
export function prazosPodeIrA(a: AvisoGravado, quem: { nivel?: string | null; unidadeId?: string | null }): boolean {
  if (!ehAvisoDosPrazos(a.tipo) || quem.nivel === 'presidente') return true;
  return a.tipo !== 'gorjeta_do_mes' && a.dados?.soPresidente !== true && (a.dados?.variasLojas !== true || !!quem.unidadeId);
}

// ─── O que avisar agora ────────────────────────────────────────────────────────

/** Por empresa. Quem acabou de ligar tem a casa inteira a acertar, e não recebe tudo no mesmo dia. */
export const NOVOS_POR_DIA = 4;
/** O que vence nestes dias não espera a vez. */
const LOGO = 2;
const DIA_MS = 86_400_000;

export interface PrazosNaVolta {
  tenantId: string;
  /** Na ordem da tela: o que passou do dia seguro primeiro. */
  prazos: readonly AvisoParaMandar[];
  gorjeta: readonly AvisoDaGorjeta[];
  /** Os avisos daqui que já existem: os abertos, por mais antigos que sejam, e os fechados há pouco. */
  vistos: readonly AvisoVisto[];
  agora: Date;
  /** Por quantos dias a volta reabre calado o aviso que fechou e voltou, em vez de abrir outro (`reabrirCalados`). */
  reabreDias: number;
}

/** O mesmo aviso, aberto ou fechado há pouco: a marca que a última mensagem levou ainda vale. */
function oMesmo(v: PrazosNaVolta, tipo: TipoDosPrazos, chave: string): AvisoVisto | undefined {
  const recente = (a: AvisoVisto): boolean => v.agora.getTime() - Date.parse(a.abertoEm) < v.reabreDias * DIA_MS;
  const dele = v.vistos.filter((a) => a.tipo === tipo && a.chave === chave && (a.aberto || recente(a)));
  return dele.find((a) => a.aberto) ?? dele.sort((a, b) => b.abertoEm.localeCompare(a.abertoEm))[0];
}

const naoEspera = (a: AvisoParaMandar): boolean =>
  (a.ate !== null && a.ate >= a.hoje && a.ate <= somarDias(a.hoje, LOGO)) || (a.diaSeguro && a.marcaEm >= somarDias(a.hoje, -1));

function dosPrazos(v: PrazosNaVolta): Situacao[] {
  const hoje = dataNoFuso(v.agora);
  let cabem = NOVOS_POR_DIA - v.vistos.filter((a) => a.tipo !== 'gorjeta_do_mes' && dataNoFuso(new Date(a.abertoEm)) === hoje).length;
  return v.prazos.flatMap((a) => {
    const tipo: TipoDosPrazos = a.diaSeguro ? 'prazo_dia_seguro' : 'prazo_da_equipe';
    const naHora = naHoraDeAvisar(v.agora, a.fuso);
    const mesmo = oMesmo(v, tipo, a.chave);
    if (!mesmo) {
      if (!naHora || (cabem <= 0 && !naoEspera(a))) {
        // Chegou o último dia seguro, e ainda não é hora de falar: o aviso que já estava aberto continua.
        const antes = v.vistos.find((x) => x.aberto && x.chave === a.chave);
        return antes ? [comoEsta(v.tenantId, antes)] : [];
      }
      cabem -= 1;
    }
    // Só a marca de um dia mais novo que o da última mensagem manda outra: mudar o ajuste com o aviso aberto não repete.
    const anda = !mesmo || (naHora && a.marcaEm > String(mesmo.dados.marcaEm ?? ''));
    const { marca: marco, marcaEm } = anda ? a : { marca: mesmo.dados.marco, marcaEm: mesmo.dados.marcaEm };
    return [{
      tenantId: v.tenantId, unidadeId: a.unidadeId, tipo, chave: a.chave, titulo: a.titulo, detalhe: a.detalhe,
      dados: {
        assunto: a.tipo, linha: a.linhaId, pessoa: a.colaboradorId, acoes: a.acoes.filter((x) => ROTULO[x]), marco, marcaEm, prazo: a.ate, semResolvido: true,
        ...(a.soPresidente ? { soPresidente: true } : {}), ...(a.variasLojas ? { variasLojas: true } : {}),
      },
    }];
  });
}

const PASSO: Record<MomentoDaGorjeta, number> = { regra: 0, falta: 1, pronta: 2 };

function daGorjeta(v: PrazosNaVolta): Situacao[] {
  return v.gorjeta.flatMap((a) => {
    const naHora = naHoraDeAvisar(v.agora, a.fuso);
    const mesmo = oMesmo(v, 'gorjeta_do_mes', a.chave);
    if (!mesmo && !naHora) return [];
    // Só para a frente: a conta que ficou pronta, e à qual voltou a faltar algo, não avisa outra vez quando ficar pronta de novo.
    const foi = mesmo?.dados.marco as MomentoDaGorjeta | undefined;
    const marco = !foi || (naHora && PASSO[a.momento] > PASSO[foi]) ? a.momento : foi;
    return [{
      tenantId: v.tenantId, unidadeId: a.loja, tipo: 'gorjeta_do_mes' as const, chave: a.chave, titulo: a.titulo, detalhe: a.detalhe,
      dados: { assunto: 'gorjeta', loja: a.loja, mes: a.mes, momento: a.momento, marco, soPresidente: true, semResolvido: true },
    }];
  });
}

/** Tudo o que esta parte tem a avisar agora, de uma empresa. O aviso aberto que não sair daqui fecha. */
export const situacoesDosPrazos = (v: PrazosNaVolta): Situacao[] => [...dosPrazos(v), ...daGorjeta(v)];

// ─── Os botões ─────────────────────────────────────────────────────────────────

export const PREFIXO_DOS_PRAZOS = 'prz:';
/** O que a gaveta do prazo oferece e cabe num botão do WhatsApp (até 20 letras). O resto se faz na tela, ou escrevendo. */
const ROTULO: Partial<Record<ChaveDaAcao, string>> = {
  renovar: 'Renovar', segue: 'Segue até o 90º dia', fica: 'Fica na equipe', encerrar: 'Encerrar no dia', renovou_a_tempo: 'Renovou a tempo',
  virou_normal: 'Já é contrato normal', recado_encerramento: 'Avisar o contador',
  paguei: 'Já paguei', recado_rescisao: 'Cobrar o contador', conta_chegou: 'A conta chegou', exame_feito: 'Exame feito', papeis_entregues: 'Papéis entregues',
  escolher_data: 'Ver os dias', papel_entregue: 'Já entreguei', ferias_pagas: 'Já paguei', recado_ferias: 'Avisar o contador',
  turnos_cobertos: 'Já cobri os turnos', recado_previdencia: 'Avisar o contador', ja_avisei: 'Já avisei', recado_piso: 'Pedir a correção', salario_certo: 'O salário está certo',
  reajuste_feito: 'Já está na folha',
};
/** O recado que cabe logo depois de renovar, encerrar ou combinar as férias: o botão vai junto do "Feito". */
const DEPOIS: Partial<Record<ChaveDaAcao, string>> = { recado_renovacao: 'Avisar o contador', recado_encerramento: 'Avisar o contador', recado_ferias: 'Avisar o contador' };
/** `ver`: abre a tela. `depois`: "Me lembra amanhã". `fechar` e `partes`: da gorjeta. */
const DO_AVISO = ['ver', 'depois', 'fechar', 'partes'] as const;
export type AcaoDoBotaoDosPrazos = ChaveDaAcao | (typeof DO_AVISO)[number];
type Botao = { id: string; titulo: string };
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const DO_BOTAO = [...new Set([...Object.keys(ROTULO), ...Object.keys(DEPOIS), ...DO_AVISO])].join('|');
const BOTAO = new RegExp(`^${PREFIXO_DOS_PRAZOS}(${DO_BOTAO}):(?:(${UUID})|((?:${TIPOS_DE_PRAZO.join('|')})_${UUID}))$`, 'i');

/** O botão de um aviso leva o id dele; o que vai junto do "Feito" leva o da linha da lista. */
export function lerBotaoDosPrazos(id: string): { acao: AcaoDoBotaoDosPrazos; aviso: string | null; linha: string | null } | null {
  const m = BOTAO.exec(id);
  return m ? { acao: m[1].toLowerCase() as AcaoDoBotaoDosPrazos, aviso: m[2]?.toLowerCase() ?? null, linha: m[3]?.toLowerCase() ?? null } : null;
}
export const botaoDepoisDosPrazos = (chave: ChaveDaAcao, linha: string): Botao => ({ id: `${PREFIXO_DOS_PRAZOS}${chave}:${linha}`, titulo: DEPOIS[chave] ?? 'Ver na tela' });

/** Até três por aviso. Na gerência, só o que ela pode anotar. */
export function botoesDosPrazos(a: { id: string; tipo: string; dados?: any }, nivel: string): Botao[] {
  const ehPresidente = nivel === 'presidente';
  if (!ehAvisoDosPrazos(a.tipo) || (!ehPresidente && (a.tipo === 'gorjeta_do_mes' || a.dados?.soPresidente === true))) return [];
  const botao = (acao: AcaoDoBotaoDosPrazos, titulo: string): Botao => ({ id: `${PREFIXO_DOS_PRAZOS}${acao}:${a.id}`, titulo });
  const ver = botao('ver', 'Ver na tela');
  const amanha = botao('depois', 'Me lembra amanhã');
  if (a.tipo === 'gorjeta_do_mes') return a.dados?.momento === 'pronta' ? [botao('fechar', 'Fechar com o PIN'), botao('partes', 'Ver as partes'), amanha] : [ver, amanha];
  const acoes = ((a.dados?.acoes ?? []) as ChaveDaAcao[]).filter((x) => ROTULO[x] && (ehPresidente || ACOES_DA_GERENCIA.has(x))).slice(0, 2).map((x) => botao(x, ROTULO[x]!));
  // No último dia seguro, amanhã já é tarde: não se oferece.
  if (a.tipo === 'prazo_dia_seguro') return [...acoes, ver];
  return acoes.length === 2 ? [...acoes, amanha] : [...acoes, ver, amanha];
}

/** "Me lembra amanhã" é da conversa: em Mister › Para você, a tela já tem o dela. */
export const soDaConversaNosPrazos = (id: string): boolean => id.startsWith(`${PREFIXO_DOS_PRAZOS}depois:`);
/** Quando o Mister volta a falar deste aviso, no fuso da operação. */
export const quandoVoltarNosPrazos = (hoje: string): { dia: string; hhmm: string } => ({ dia: somarDias(hoje, 1), hhmm: '09:30' });

/** Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de responder. */
export function prazosPelaConexao<B extends { id: string }>(a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  if (!semJanela || !ehAvisoDosPrazos(a.tipo) || !m.botoes.length) return m;
  return { texto: `${m.texto}\n\n${RESPONDA_NA_TELA}`, botoes: [] };
}

// ─── Em Mister › Para você ─────────────────────────────────────────────────────

/** O dia até quando responder faz diferença. */
export const prazoDosPrazos = (a: AvisoGravado): unknown => (ehAvisoDosPrazos(a.tipo) ? a.dados?.prazo : null);

const SEM_RESPOSTA: Record<Exclude<TipoDePrazo, 'exper' | 'falta'>, string> = {
  ferias: 'o prazo do papel passa, e uma parte das férias pode sair em dobro',
  papel: 'as férias ficam sem o papel assinado no prazo da lei',
  pagar: 'nada é pago sozinho',
  rescisao: 'nada é pago sozinho, e atrasar custa um salário a mais, para a pessoa',
  afasta: 'a contabilidade não fica sabendo por mim',
  pai: 'os turnos continuam sem gente',
  piso: 'o salário continua como está',
  base: 'nada muda sozinho: o reajuste entra na folha pela contabilidade',
};
const DA_GORJETA: Record<MomentoDaGorjeta, string> = {
  regra: 'eu continuo só somando a taxa de serviço', falta: 'o mês continua aberto', pronta: 'o mês continua aberto, e ninguém vê a parte dele',
};
/** Na experiência, o que acontece é o que o contrato diz. */
function semRespostaNaExperiencia(acoes: readonly string[]): string {
  if (acoes.includes('segue')) return 'segue até o 90º dia, como o contrato já diz';
  if (acoes.includes('virou_normal')) return 'fica valendo como contrato normal, sem prazo';
  if (acoes.includes('encerrar')) return 'vira contrato normal no dia seguinte';
  return 'sem registrar o desligamento, o contrato vira normal';
}

/** "Se ninguém responder: …", no cartão de Mister › Para você: o que acontece de verdade se ninguém fizer nada. */
export function semRespostaNosPrazos(a: AvisoGravado): string | null {
  if (!ehAvisoDosPrazos(a.tipo)) return null;
  const d = a.dados ?? {};
  if (a.tipo === 'gorjeta_do_mes') return DA_GORJETA[d.momento as MomentoDaGorjeta] ?? DA_GORJETA.falta;
  if (d.assunto === 'exper') return semRespostaNaExperiencia(d.acoes ?? []);
  return SEM_RESPOSTA[d.assunto as keyof typeof SEM_RESPOSTA] ?? 'continua aberto até alguém anotar';
}

/** Quem toca no aviso depois que ele fechou. Não se diz "resolvido": a data também muda sem ninguém ter feito nada. */
export const SAIU_DOS_PRAZOS = 'Isto saiu dos avisos: já foi anotado, ou algo mudou. Veja como está em Pessoas › Prazos e sindicato.';

/** Onde a tela abre o assunto do aviso. */
export function rotaDosPrazos(d: Record<string, any> | null | undefined): string {
  if (d?.assunto === 'gorjeta') return `/prazos-pessoas?parte=gorjeta&loja=${d.loja}&mes=${d.mes}`;
  return d?.linha ? `/prazos-pessoas?prazo=${d.linha}` : '/prazos-pessoas';
}
