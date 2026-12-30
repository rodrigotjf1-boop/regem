import { diasEntre, ehDia } from '../../common/regras-escala';
import { diaEscrito, mesEscrito } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { no } from '../caixa-90-dias/caixa.textos';
import type { ApertoParaAvisar, CaixaDaEmpresa } from '../caixa-90-dias/caixa-para-avisar.service';
import { juroEscrito } from '../caixa-90-dias/dinheiro.textos';
import { naLoja } from '../dados-da-loja/dados.frases';
import { emReais } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { comoEsta } from './mister-avisos-fiscal';
import { naHoraDeAvisar } from './mister-avisos-saude';
import type { Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// OS AVISOS DO CAIXA DOS PRÓXIMOS DIAS (CX-5; protótipo `mockups/regem-caixa-e-contratos.html`, "No celular" e Ajustes). As regras puras: quem
// lê o caixa é o `CaixaParaAvisarService`, e quem entrega é a volta dos avisos. O dia, o valor e as frases saem do código, sem IA.
//
//  • Um tipo só, `caixa_dias`, com três assuntos: o aperto que vem, o juro do limite que o banco cobrou e a hora de olhar o Registrato.
//  • Só ao presidente. O título vai no modelo da Meta: nunca leva valor.
//  • O APERTO fala uma vez, quando chega aos dias combinados em Ajustes, e outra quando piora: a falta cresce 10% ou começa antes. Nunca duas
//    vezes no mesmo dia. O que melhora só muda o texto do aviso aberto; o que se resolve fecha calado, e volta calado se a conta oscilar.
//  • O juro fala uma vez por mês, e o Registrato, uma vez a cada data.
//  • Nenhum é obrigatório: a lista de `mister-travas.ts` só cresce com o sim escrito do dono. Se ele disser que o aperto tem de sair também com
//    os avisos em pausa, é pôr `caixa_dias` naquela lista.

export const TIPOS_DO_CAIXA = ['caixa_dias'] as const;
export type TipoDoCaixa = (typeof TIPOS_DO_CAIXA)[number];
export const ehAvisoDoCaixa = (t: unknown): t is TipoDoCaixa => (TIPOS_DO_CAIXA as readonly unknown[]).includes(t);
/** O saldo do banco é só do presidente, em qualquer porta. */
export const caixaPodeIrA = (a: { tipo: string }, nivel: string | null | undefined): boolean => !ehAvisoDoCaixa(a.tipo) || nivel === 'presidente';

export const ONDE_FICA_O_CAIXA = 'Financeiro › Contas a pagar › Caixa dos próximos dias';
export const ONDE_FICA_O_CUSTO = 'Financeiro › Contas a pagar › Quanto custa o dinheiro';

/**
 * Quem responde pela falta de dinheiro nesta empresa. `caixa`: ele tem a conta inteira, e a agenda de impostos não fala da mesma falta.
 * `agenda`: ele está desligado, sem o aviso ou sem um dado. `nao_sei`: não deu para ler, e nada novo se abre.
 */
export type QuemFalaDoCaixa = (tenantId: string) => 'caixa' | 'agenda' | 'nao_sei';

type Assunto = 'aperto' | 'juro' | 'registrato';
type Dados = {
  marco: string; assunto: Assunto; prazo?: string;
  /** Do aperto: o dia mais baixo, e o que a última mensagem disse. */
  dia?: string; ditaEm?: string; ditoDia?: string; ditaFalta?: number; ditaDesde?: string;
  /** "eram R$ 3.000,00, na terça, 09/02": o que mudou desde a mensagem de antes. */
  antes?: string;
};
const DIA_MS = 86_400_000;

type Mesa = { e: CaixaDaEmpresa; vistos: readonly VistoDaEmpresa[]; agora: Date; hoje: string; naHora: boolean; reabreDias: number };
const doAssunto = (m: Mesa, assunto: Assunto): VistoDaEmpresa[] => m.vistos.filter((v) => v.dados.assunto === assunto);
/** O que a volta reabre sem mensagem, se ele voltar com a mesma chave. */
const recente = (m: Mesa, v: VistoDaEmpresa): boolean => m.agora.getTime() - Date.parse(v.abertoEm) < m.reabreDias * DIA_MS;
const situacao = (m: Mesa, chave: string, titulo: string, detalhe: string, dados: Dados): Situacao => ({
  tenantId: m.e.tenantId, unidadeId: null, tipo: 'caixa_dias', chave, titulo, detalhe, dados: { ...dados, soPresidente: true, semResolvido: true },
});

// ─── O aperto ─────────────────────────────────────────────────────────────────────────

const quando = (dia: string, hoje: string): string => (dia === hoje ? 'hoje' : no(dia));
/** Piorou de um jeito que muda o que fazer: começa antes, ou falta mais 10%. */
const piorou = (a: ApertoParaAvisar, foi: Dados): boolean => a.desde < (foi.ditaDesde ?? a.desde) || a.faltaCentavos * 10 >= (foi.ditaFalta ?? a.faltaCentavos) * 11;

function detalheDoAperto(a: ApertoParaAvisar, saldo: string, hoje: string, antes?: string): string {
  const dia = quando(a.dia, hoje);
  return [
    `${dia[0].toUpperCase()}${dia.slice(1)}, vão faltar ${emReais(a.faltaCentavos)} no caixa. ${a.motivo}${a.desde === a.dia ? '' : ` A falta começa ${quando(a.desde, hoje)}.`}`,
    ...(antes ? [`Piorou desde o último aviso: ${antes}.`] : []),
    ...(a.saida ? [a.saida] : []),
    `É previsão, ${saldo} e pela média do que entrou nas últimas semanas. A conta inteira está em ${ONDE_FICA_O_CAIXA}.`,
  ].join('\n\n');
}

function doAperto(m: Mesa): Situacao | null {
  const { e, hoje } = m;
  const ditos = doAssunto(m, 'aperto').sort((x, y) => Number(y.aberto) - Number(x.aberto) || Date.parse(y.abertoEm) - Date.parse(x.abertoEm));
  const foi = ditos[0];
  const do_ = (foi?.dados ?? {}) as Dados;
  // Sem o saldo, a folha ou a venda, o Regem não sabe se passou: o aviso aberto fica como está até o dia dele.
  if (!e.conta) return foi?.aberto && (do_.dia ?? '') >= hoje ? comoEsta(e.tenantId, foi) : null;
  const a = e.conta.aperto;
  if (!a) return null;
  const titulo = `Vai faltar dinheiro no caixa ${quando(a.dia, hoje)}`;
  const comum = { assunto: 'aperto' as const, prazo: a.desde, dia: a.dia };
  const ditaAgora = { marco: `dito:${hoje}`, ditaEm: hoje, ditoDia: a.dia, ditaFalta: a.faltaCentavos, ditaDesde: a.desde };

  // É o mesmo aperto enquanto a falta começar até o dia que o aviso disse.
  if (foi && a.desde <= (do_.dia ?? '') && (foi.aberto || recente(m, foi))) {
    const fala = a.avisa && m.naHora && (do_.ditaEm ?? '') < hoje && piorou(a, do_);
    const antes = fala ? `eram ${emReais(do_.ditaFalta ?? 0)}, ${no(do_.ditoDia ?? do_.dia!)}` : do_.antes;
    const { marco, ditaEm, ditoDia, ditaFalta, ditaDesde } = fala ? ditaAgora : do_;
    return situacao(m, foi.chave, titulo, detalheDoAperto(a, e.conta.saldo, hoje, antes), { ...comum, marco, ditaEm, ditoDia, ditaFalta, ditaDesde, ...(antes ? { antes } : {}) });
  }
  if (!a.avisa || !m.naHora || diasEntre(hoje, a.desde) > e.avisarAntes || ditos.some((v) => v.dados.ditaEm === hoje)) return null;
  return situacao(m, `aperto:${a.dia}`, titulo, detalheDoAperto(a, e.conta.saldo, hoje), { ...comum, ...ditaAgora });
}

// ─── O juro e o Registrato ────────────────────────────────────────────────────────────────

/** Fala uma vez só: o aberto se renova, o que fechou há pouco volta calado, e o de antes não se repete. */
function umaVez(m: Mesa, assunto: Assunto, chave: string, titulo: string, detalhe: string, prazo?: string): Situacao | null {
  const foi = doAssunto(m, assunto).filter((v) => v.chave === chave).sort((x, y) => Number(y.aberto) - Number(x.aberto) || Date.parse(y.abertoEm) - Date.parse(x.abertoEm))[0];
  if (foi ? !foi.aberto && !recente(m, foi) : !m.naHora) return null;
  return situacao(m, chave, titulo, detalhe, { marco: chave, assunto, ...(prazo ? { prazo } : {}) });
}

function doJuro(m: Mesa): Situacao | null {
  const { juro } = m.e;
  if (!juro) return null;
  return umaVez(
    m, 'juro', `juro:${juro.mes}`, `O banco cobrou juro do limite da conta em ${mesEscrito(juro.mes)}`,
    `${juroEscrito(juro)}\n\nMudar a data de uma conta costuma custar menos do que usar o limite. O preço de cada jeito de pegar dinheiro está em ${ONDE_FICA_O_CUSTO}.`,
  );
}

function doRegistrato(m: Mesa): Situacao | null {
  const { registrato } = m.e;
  if (!registrato || registrato > m.hoje) return null;
  return umaVez(
    m, 'registrato', `registrato:${registrato}`, 'Está na hora de olhar o Registrato',
    `É o relatório do Banco Central com os empréstimos e as contas no nome da empresa. Quem entra nele é você, com a conta gov.br: eu só lembro. O passo a passo e o "Já olhei" estão em ${ONDE_FICA_O_CUSTO}.`,
  );
}

/** Tudo o que o caixa tem a avisar desta empresa agora. O aviso aberto que não sair daqui fecha. */
export function situacoesDoCaixa(e: CaixaDaEmpresa, vistos: readonly VistoDaEmpresa[], agora: Date, reabreDias: number): Situacao[] {
  const m: Mesa = { e, vistos: vistos.filter((v) => v.tenantId === e.tenantId), agora, hoje: naLoja(agora, e.fuso).dia, naHora: naHoraDeAvisar(agora, e.fuso), reabreDias };
  return [doAperto(m), doJuro(m), doRegistrato(m)].filter((s): s is Situacao => s !== null);
}

/** Vai sair mensagem? É quando vale a pena ler o caixa de novo antes. */
export const temMensagemNova = (situacoes: readonly Situacao[], vistos: readonly VistoDaEmpresa[]): boolean =>
  situacoes.some((s) => !vistos.some((v) => v.tenantId === s.tenantId && v.chave === s.chave && v.dados.marco === (s.dados as Dados).marco));

// ─── No "Para você" ───────────────────────────────────────────────────────────────────────

type Gravado = { tipo: string; dados?: any };
export const prazoDoAvisoDoCaixa = (a: Gravado): string | null => (ehAvisoDoCaixa(a.tipo) && ehDia(a.dados?.prazo) ? a.dados.prazo : null);
/** O que acontece se ninguém responder. `null` = o aviso não é do caixa. */
export function semRespostaDoCaixa(a: Gravado): string | null {
  if (!ehAvisoDoCaixa(a.tipo)) return null;
  const { assunto, prazo } = (a.dados ?? {}) as Partial<Dados>;
  if (assunto === 'juro') return 'o banco continua cobrando enquanto a conta ficar no vermelho';
  if (assunto === 'registrato') return 'um empréstimo no nome da empresa pode passar sem ninguém ver';
  return ehDia(prazo) ? `o dinheiro pode faltar a partir de ${diaEscrito(prazo!)}` : 'o dinheiro pode faltar';
}
