import { dataNoFuso, horaNoFuso, somarDias } from '../../common/data';
import { feriadosNacionais } from '../perfil-cliente/calendario-regra';
import { diaDeTrabalho, VIRADA_DO_DIA } from './mister-analises';
import type { Situacao } from './mister-avisos.regras';

// A ROTINA DA LOJA QUE SAIU DO NORMAL (AG5 do plano do ecossistema de agentes, as fontes do dia). Dois avisos por regra fixa, sem
// IA para descobrir e sem tabela nova: só leem o que a loja já grava. Nascem DESLIGADOS (fora das 24 horas, o aviso do Mister vai
// pelo modelo pago da Meta); a empresa liga em Mister › Avisos e relatórios. Vão só ao WhatsApp do presidente e do gerente da
// loja: dizem de quanto a loja vende e de como ela fecha o caixa — nada disso é para a tela do salão. Nunca levam valor em reais
// nem o nome de quem fechou.
//
// 1) VENDA BEM ABAIXO DE UM DIA IGUAL (`venda_abaixo`): as vendas de hoje até agora contra o mesmo dia da semana, até a mesma
//    hora, nas últimas 6 semanas (o meio delas). Uma vez por dia; fica aberto até o dia acabar e fecha calado.
// 2) FECHAMENTO DE CAIXA QUE SE REPETE (`caixa_repete`): o caixa que fecha sem ninguém informar o valor contado, ou que fecha com
//    diferença de novo e de novo. Uma vez a cada 30 dias por caixa e motivo; fecha calado.

/** As duas leituras rodam nos primeiros minutos de cada meia hora (a volta dos avisos é de minuto em minuto). */
export const PASSO_DA_LEITURA_MIN = 30;
export const JANELA_DA_LEITURA_MIN = 5;

/** A venda só abre aviso das 8h à meia-noite da loja (de madrugada ninguém resolve). */
export const HORA_DA_VENDA_DE = 8;
/** O caixa só abre aviso em horário de conversa. */
export const HORA_DO_CAIXA_DE = 10;
export const HORA_DO_CAIXA_ATE = 20;

/** Contra quantas semanas compara, e quantas delas precisam ter venda até aquela hora. */
export const SEMANAS_DA_COMPARACAO = 6;
export const SEMANAS_MINIMAS = 4;
/** Menos que isto no normal até aquela hora, ainda é cedo para comparar. */
export const VENDAS_MINIMAS = 15;
/** Até metade do normal. */
export const QUEDA_QUE_AVISA = 0.5;
/** Depois que o servidor da loja volta, as vendas dele ainda estão subindo: espera isto antes de comparar. */
export const ESPERA_DEPOIS_DO_SINAL_MIN = 30;
/** O servidor sem sinal por menos que isto não explica a venda. */
export const SEM_SINAL_QUE_EXPLICA_MIN = 20;

/** O caixa: os fechamentos dos últimos 30 dias, até 10 por caixa; o mesmo aviso não volta antes de 30 dias. */
export const DIAS_DO_CAIXA = 30;
export const FECHAMENTOS_LIDOS = 10;
export const ULTIMOS_SEM_CONTAR = 5;
export const SEM_CONTAR_QUE_AVISA = 3;
export const COM_DIFERENCA_QUE_AVISA = 4;

const NOME_DO_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const diaDaSemana = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
/** "Num sábado", "Numa quinta". */
const numDia = (d: string) => `${diaDaSemana(d) === 0 || diaDaSemana(d) === 6 ? 'Num' : 'Numa'} ${NOME_DO_DIA[diaDaSemana(d)]}`;
const horaDe = (agora: Date) => Number(horaNoFuso(agora).slice(0, 2));
const minutoDe = (agora: Date) => Number(horaNoFuso(agora).slice(3, 5));

/** É hora de ler (os primeiros minutos da meia hora)? Fora dela, o que está aberto só continua. */
export const ehHoraDeLer = (agora: Date): boolean => minutoDe(agora) % PASSO_DA_LEITURA_MIN < JANELA_DA_LEITURA_MIN;
export const ehHoraDaVenda = (agora: Date): boolean => ehHoraDeLer(agora) && horaDe(agora) >= HORA_DA_VENDA_DE;
export const ehHoraDoCaixa = (agora: Date): boolean => ehHoraDeLer(agora) && horaDe(agora) >= HORA_DO_CAIXA_DE && horaDe(agora) < HORA_DO_CAIXA_ATE;

/** O dia de trabalho de agora: antes das 6h ainda é a noite de ontem (a mesma virada das análises do Mister). */
export const diaDaVenda = (agora: Date): string => diaDeTrabalho(dataNoFuso(agora), horaDe(agora));

/** Hoje não é um dia igual aos outros: feriado nacional, ou a véspera do Natal e do Ano-Novo. Nesses dias não compara. */
export function ehDiaDiferente(dia: string): boolean {
  if (dia.endsWith('-12-24') || dia.endsWith('-12-31')) return true;
  return feriadosNacionais(Number(dia.slice(0, 4))).some((f) => f.dia === dia);
}

/** As janelas da comparação, no relógio da loja: hoje (0) e os mesmos dias das últimas semanas, todos até a mesma hora. */
export function janelasDaVenda(agora: Date): { semana: number; de: string; ate: string }[] {
  const dia = diaDaVenda(agora);
  const virada = `${String(VIRADA_DO_DIA).padStart(2, '0')}:00`;
  const hora = horaNoFuso(agora).slice(0, 5);
  return Array.from({ length: SEMANAS_DA_COMPARACAO + 1 }, (_, semana) => {
    const d = somarDias(dia, -7 * semana);
    return { semana, de: `${d} ${virada}`, ate: `${d} ${hora}` };
  });
}

/** O meio das semanas em que houve venda até essa hora; `null` com semanas de menos para comparar. */
export function normalDaVenda(antes: readonly number[]): number | null {
  const v = antes.filter((n) => n > 0).sort((a, b) => a - b);
  if (v.length < SEMANAS_MINIMAS) return null;
  const meio = v.length >> 1;
  return v.length % 2 ? v[meio] : (v[meio - 1] + v[meio]) / 2;
}

/** A venda de hoje saiu do normal? `null` = não, ou ainda não dá para dizer. */
export function vendaSaiuDoNormal(hoje: number, antes: readonly number[]): { normal: number } | null {
  const normal = normalDaVenda(antes);
  if (normal === null || normal < VENDAS_MINIMAS) return null;
  return hoje <= normal * QUEDA_QUE_AVISA ? { normal } : null;
}

export interface SemSinal {
  /** "17:26" */
  de: string;
  /** "21:15" */
  ate: string;
}

const vendas = (n: number) => (n === 0 ? 'nenhuma venda' : n === 1 ? '1 venda' : `${n} vendas`);

/** O aviso da venda. A hora e as duas contas ficam as de quando abriu; a chave é a loja e o dia. */
export function situacaoDaVendaAbaixo(v: {
  tenantId: string;
  unidadeId: string;
  /** Só quando a empresa tem mais de uma loja. */
  loja: string | null;
  dia: string;
  hora: string;
  hoje: number;
  normal: number;
  semSinal?: SemSinal | null;
}): Situacao {
  const normal = Math.round(v.normal);
  const causa = v.semSinal
    ? `O computador do Regem na loja ficou sem sinal das ${v.semSinal.de} às ${v.semSinal.ate}.`
    : 'Se a loja abriu normalmente, confira se os aplicativos estão recebendo pedido e se a internet está funcionando.';
  return {
    tenantId: v.tenantId,
    unidadeId: v.unidadeId,
    tipo: 'venda_abaixo',
    chave: `venda:${v.unidadeId}:${v.dia}`,
    titulo: `${v.loja ? `${v.loja}: v` : 'V'}enda bem abaixo do normal, ${vendas(v.hoje)} até ${v.hora}`,
    detalhe: `${numDia(v.dia)}, até essa hora, o normal são ${normal} (o meio das últimas ${SEMANAS_DA_COMPARACAO} semanas). ${causa}`,
    dados: { dia: v.dia, hora: v.hora, hoje: v.hoje, normal },
  };
}

/** Um fechamento de caixa, com os totais por forma em reais, como o banco guarda. */
export interface Fechamento {
  informado: Record<string, unknown> | null;
  esperado: Record<string, unknown> | null;
}

const centavos = (v: unknown): number => {
  const n = Math.round(Number(v ?? 0) * 100);
  return Number.isFinite(n) ? n : 0;
};
const somaDe = (o: Record<string, unknown> | null): number => Object.values(o ?? {}).reduce<number>((t, v) => t + centavos(v), 0);

/**
 * Como foi um fechamento: `sem_contar` (havia o que conferir e ninguém informou valor nenhum), a diferença das formas que foram
 * contadas (em centavos, quando passa do limite da loja) ou `certo`. `null` = não havia nada a conferir. A forma que ficou sem
 * contar num caixa contado não vira diferença: ninguém disse quanto havia.
 */
export function lerFechamento(f: Fechamento, limiteReais: number): 'sem_contar' | 'falta' | 'sobra' | 'certo' | null {
  const limite = centavos(limiteReais);
  const informado = somaDe(f.informado);
  const esperado = somaDe(f.esperado);
  if (informado === 0) return esperado > limite ? 'sem_contar' : null;
  let diferenca = 0;
  for (const [forma, v] of Object.entries(f.informado ?? {})) {
    if (centavos(v) === 0) continue;
    const d = centavos(v) - centavos((f.esperado ?? {})[forma]);
    if (Math.abs(d) > limite) diferenca += d;
  }
  return diferenca < 0 ? 'falta' : diferenca > 0 ? 'sobra' : 'certo';
}

export type MotivoDoCaixa = 'sem_contar' | 'diferenca';

/** O que se repete num caixa (os fechamentos do mais novo para o mais antigo). Sem contar vem primeiro: sem a contagem, a diferença não diz nada. */
export function oQueSeRepeteNoCaixa(
  fechamentos: readonly Fechamento[],
  limiteReais: number,
): { motivo: 'sem_contar'; vezes: number; de: number } | { motivo: 'diferenca'; vezes: number; de: number; faltas: number; sobras: number } | null {
  const lidos = fechamentos.map((f) => lerFechamento(f, limiteReais)).filter((x): x is NonNullable<typeof x> => x !== null);
  const ultimos = lidos.slice(0, ULTIMOS_SEM_CONTAR);
  const semContar = ultimos.filter((x) => x === 'sem_contar').length;
  if (semContar >= SEM_CONTAR_QUE_AVISA) return { motivo: 'sem_contar', vezes: semContar, de: ultimos.length };
  const contados = lidos.filter((x) => x !== 'sem_contar').slice(0, FECHAMENTOS_LIDOS);
  const faltas = contados.filter((x) => x === 'falta').length;
  const sobras = contados.filter((x) => x === 'sobra').length;
  if (faltas + sobras >= COM_DIFERENCA_QUE_AVISA) return { motivo: 'diferenca', vezes: faltas + sobras, de: contados.length, faltas, sobras };
  return null;
}

/** O nome do caixa como a loja fala: o de entregas e o do PDV (com o nome do terminal só quando a loja tem mais de um). */
export const nomeDoCaixa = (origem: string, terminal: string | null): string =>
  origem === 'delivery' ? 'caixa de entregas' : `caixa do PDV${terminal ? ` (${terminal})` : ''}`;

export const chaveDoCaixa = (motivo: MotivoDoCaixa, c: { unidadeId: string | null; origem: string; terminalId: string | null }): string =>
  `caixa:${motivo}:${c.unidadeId ?? '-'}:${c.origem}:${c.terminalId ?? '-'}`;

/** O aviso do caixa: sem valor em reais e sem dizer quem fechou. `desde` conta os 30 dias até poder avisar de novo. */
export function situacaoDoCaixaQueRepete(c: {
  tenantId: string;
  unidadeId: string | null;
  loja: string | null;
  origem: string;
  terminalId: string | null;
  terminal: string | null;
  achado: NonNullable<ReturnType<typeof oQueSeRepeteNoCaixa>>;
  desde: string;
}): Situacao {
  const caixa = nomeDoCaixa(c.origem, c.terminal);
  const a = c.achado;
  const antes = c.loja ? `${c.loja}: o ${caixa}` : `O ${caixa}`;
  const onde = 'Veja cada turno em Relatórios › Turnos.';
  return {
    tenantId: c.tenantId,
    unidadeId: c.unidadeId,
    tipo: 'caixa_repete',
    chave: chaveDoCaixa(a.motivo, c),
    titulo: a.motivo === 'sem_contar' ? `${antes} está fechando sem contagem` : `${antes} fecha com diferença muitas vezes`,
    detalhe:
      a.motivo === 'sem_contar'
        ? `Dos últimos ${a.de} fechamentos, ${a.vezes} ficaram sem o valor contado. Sem a contagem, o Regem não tem como dizer se faltou ou sobrou. ${onde}`
        : `Dos últimos ${a.de} fechamentos contados, ${a.vezes} tiveram diferença acima do limite da loja: ${a.faltas} com falta e ${a.sobras} com sobra. ${onde}`,
    dados: { desde: c.desde, motivo: a.motivo, vezes: a.vezes, de: a.de },
  };
}

/** Um aviso destes dois já gravado (aberto ou fechado) que a leitura encontrou. */
export interface AvisoAnterior {
  tenantId: string;
  unidadeId: string | null;
  tipo: string;
  chave: string;
  situacao: string;
  titulo: string;
  detalhe: string | null;
  dados: Record<string, unknown> | null;
}

/** O aviso gravado ainda vale: a venda até o dia de trabalho virar; o caixa por 30 dias. */
export function aindaVale(a: Pick<AvisoAnterior, 'tipo' | 'dados'>, agora: Date): boolean {
  const d = a.dados ?? {};
  if (a.tipo === 'venda_abaixo') return d.dia === diaDaVenda(agora);
  if (a.tipo === 'caixa_repete') return typeof d.desde === 'string' && dataNoFuso(agora) < somarDias(d.desde, DIAS_DO_CAIXA);
  return false;
}

/** O aviso aberto que segue como está (o mesmo texto de quando abriu). */
export const situacaoQueContinua = (a: AvisoAnterior): Situacao => ({
  tenantId: a.tenantId,
  unidadeId: a.unidadeId,
  tipo: a.tipo as 'venda_abaixo' | 'caixa_repete',
  chave: a.chave,
  titulo: a.titulo,
  detalhe: a.detalhe ?? '',
  dados: a.dados ?? {},
});
