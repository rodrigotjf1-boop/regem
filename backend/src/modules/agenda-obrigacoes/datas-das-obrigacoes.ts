import { MESES } from '../../common/aniversario';
import { diaCurto, diaDaSemanaDe } from '../../common/horario-da-data';
import { JANELAS } from '../fiscal-conferencia/fiscal-conferencia.dentro-fora';
import {
  anteciparAoBanco, diaDeBancoAntes, diasEntre, diaValido, eventosDaRegra, parcelaDoDecimoTerceiro, passarAoBanco, quintoDiaUtil, semBanco,
  somarDias, ultimoDiaDeBanco,
} from '../perfil-cliente/calendario-regra';
import { OBRIGACOES, type Tipo } from './obrigacoes';

// A DATA DE CADA MÊS — funções puras sobre o dia de calendário ('AAAA-MM-DD'). A tabela diz a regra (`obrigacoes.ts`); aqui ela vira data,
// com a régua do dia sem banco que vale para o sistema inteiro (`calendario-regra.ts`). O salário e o 13º do calendário da loja saem das
// mesmas funções: as duas telas nunca mostram datas diferentes.
//
// O feriado da cidade só muda o que a loja paga à equipe (salário e 13º) e o último dia seguro do que ela paga no banco dela. FGTS,
// tributo e declaração não mudam com ele.

export type DataDaObrigacao = {
  /** A janela tem começo; o resto, não. */
  abre: string | null;
  vence: string;
  /** O dia que a regra escreve, quando ele não tinha banco e a data mudou. */
  naRegra: string | null;
  mudou: 'antecipou' | 'passou' | null;
};
/** O que a data de uma loja precisa saber: os feriados da cidade dela e a data da taxa que Vencimentos dá. */
export type DaLoja = { feriadosDaCidade?: readonly string[]; daCidade?: string | null };

const p2 = (n: number): string => String(n).padStart(2, '0');
const noAno = (ano: number, mes: number, dia: number): string => `${ano}-${p2(mes)}-${p2(dia)}`;
/** "2027-01", de "2026-12" mais 1. */
export function mesSeguinte(mes: string, n = 1): string {
  const total = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${p2((total % 12) + 1)}`;
}
export const mesDoDia = (dia: string): string => dia.slice(0, 7);

const DO_MES = /^20\d{2}-(0[1-9]|1[0-2])$/;
const DO_ANO = /^20\d{2}$/;
/** 'AAAA-MM' para a obrigação do mês, 'AAAA' para a do ano. */
export const competenciaServe = (tipo: Tipo, competencia: string): boolean =>
  (OBRIGACOES[tipo].quando.cada === 'mes' ? DO_MES : DO_ANO).test(competencia);

const semMudar = (vence: string, abre: string | null = null): DataDaObrigacao => ({ abre, vence, naRegra: null, mudou: null });
const mudou = (naRegra: string, vence: string): DataDaObrigacao =>
  vence === naRegra ? semMudar(vence) : { abre: null, vence, naRegra, mudou: vence < naRegra ? 'antecipou' : 'passou' };

/**
 * A data de uma obrigação numa competência. Nulo: não há data para dizer (a janela que a norma ainda não marcou, a taxa sem o papel nem a
 * regra da cidade).
 */
export function dataDaObrigacao(tipo: Tipo, competencia: string, o: DaLoja = {}): DataDaObrigacao | null {
  if (!competenciaServe(tipo, competencia)) return null;
  const { quando, semBanco: regra, deQuem } = OBRIGACOES[tipo];
  const feriados = deQuem === 'loja' ? (o.feriadosDaCidade ?? []) : [];
  const ano = Number(competencia.slice(0, 4));
  if ('parcela' in quando)
    return mudou(quando.parcela === 1 ? noAno(ano, 11, 30) : noAno(ano, 12, 20), parcelaDoDecimoTerceiro(ano, quando.parcela, feriados));
  if ('daCidade' in quando) return o.daCidade?.startsWith(competencia) ? semMudar(o.daCidade) : null;
  if ('janelaDe' in quando) {
    const j = JANELAS.find((x) => x.de.startsWith(`${ano + quando.depois}-${p2(quando.janelaDe)}`));
    return j ? semMudar(j.ate, j.de) : null;
  }
  let naRegra: string;
  if (quando.cada === 'mes') {
    const [a, m] = mesSeguinte(competencia, quando.depois).split('-').map(Number);
    if (quando.dia === 'quinto_dia_util') return semMudar(quintoDiaUtil(a, m, feriados));
    if (quando.dia === 'ultimo_dia_util') return semMudar(ultimoDiaDeBanco(a, m));
    naRegra = noAno(a, m, quando.dia);
  } else naRegra = noAno(ano + quando.depois, quando.mes, quando.dia);
  return mudou(naRegra, regra === 'passa' ? passarAoBanco(naRegra) : anteciparAoBanco(naRegra, feriados));
}

/** AO-9: o último dia com banco antes do vencimento. A janela não tem: a escolha é no portal. */
export const ultimoDiaSeguro = (tipo: Tipo, vence: string, feriadosDaCidade: readonly string[] = []): string | null =>
  OBRIGACOES[tipo].especie === 'escolher' ? null : diaDeBancoAntes(vence, OBRIGACOES[tipo].deQuem === 'loja' ? feriadosDaCidade : []);

/** O dia do mês em que o contador costuma mandar a guia: a loja escolhe um. */
export const DIAS_DA_GUIA = [10, 15, 18] as const;
export type DiaDaGuia = (typeof DIAS_DA_GUIA)[number];

/** Até quando a guia deveria ter chegado: nunca depois do último dia seguro. */
export function guiaEsperadaAte(tipo: Tipo, vence: string, diaDoContador: number, feriadosDaCidade: readonly string[] = []): string | null {
  const { guia } = OBRIGACOES[tipo];
  const seguro = ultimoDiaSeguro(tipo, vence, feriadosDaCidade);
  if (!guia || !seguro) return null;
  const esperada = guia === 'trinta_dias_antes' ? somarDias(vence, -30) : `${mesDoDia(vence)}-${p2(guia === 'dia_20' ? 20 : diaDoContador)}`;
  return esperada < seguro ? esperada : seguro;
}

export type Prevista = { competencia: string; data: DataDaObrigacao };

/** Tudo o que um tipo tem para vencer entre `de` e `ate`, em ordem. */
export function queVencem(tipo: Tipo, de: string, ate: string, o: DaLoja = {}): Prevista[] {
  const candidatas: string[] = [];
  if (OBRIGACOES[tipo].quando.cada === 'mes') {
    // Um mês de folga de cada lado: o dia 28 sem banco pode passar para o mês seguinte.
    for (let m = mesSeguinte(mesDoDia(de), -2); m <= mesSeguinte(mesDoDia(ate)); m = mesSeguinte(m)) candidatas.push(m);
  } else {
    for (let ano = Number(de.slice(0, 4)) - 1; ano <= Number(ate.slice(0, 4)) + 1; ano++) candidatas.push(String(ano));
  }
  return candidatas
    .map((competencia) => ({ competencia, data: dataDaObrigacao(tipo, competencia, o) }))
    .filter((x): x is Prevista => !!x.data && x.data.vence >= de && x.data.vence <= ate)
    .sort((a, b) => (a.data.vence < b.data.vence ? -1 : a.data.vence > b.data.vence ? 1 : 0));
}

// ─── Como a data se lê ──────────────────────────────────────────────────────────────────────────────────────────────

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** "sexta, 18/12" */
export const diaEscrito = (dia: string): string => `${DIAS[diaDaSemanaDe(dia)]}, ${diaCurto(dia)}`;
/** "novembro", de "2026-11" ou de um dia do mês. */
export const mesEscrito = (mes: string): string => MESES[Number(mes.slice(5, 7)) - 1] ?? '';
const comMaiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

function porqueSemBanco(dia: string): string {
  const semana = diaDaSemanaDe(dia);
  if (semana === 0 || semana === 6) return `cai no ${DIAS[semana]}`;
  const feriado = eventosDaRegra(dia, dia).find((e) => e.grupo === 'feriado');
  if (feriado) return `é ${feriado.nome}`;
  return semBanco(dia) ? 'é o último dia útil do ano, sem atendimento nos bancos' : 'é feriado na cidade';
}

/** "O dia 20 cai no domingo". Nulo: a data desta vez é a da regra. */
export const porqueMudou = (d: DataDaObrigacao): string | null => (d.naRegra ? `O dia ${Number(d.naRegra.slice(8))} ${porqueSemBanco(d.naRegra)}` : null);

/** "O dia 20 cai no domingo: antecipa para sexta, 18/12." — a regra aplicada a esta vez. */
export function destaVez(tipo: Tipo, d: DataDaObrigacao, feriadosDaCidade: readonly string[] = []): string {
  if (d.abre) return `Abre ${diaEscrito(d.abre)}, e fecha ${diaEscrito(d.vence)}.`;
  if (d.naRegra) return `${porqueMudou(d)}: ${d.mudou === 'antecipou' ? 'antecipa' : 'passa'} para ${diaEscrito(d.vence)}.`;
  const { quando } = OBRIGACOES[tipo];
  if (quando.cada === 'mes' && quando.dia === 'quinto_dia_util') {
    const semCidade = quintoDiaUtil(Number(d.vence.slice(0, 4)), Number(d.vence.slice(5, 7)));
    // O feriado da cidade que cai num domingo não muda nada, e não se fala dele.
    const daCidade = feriadosDaCidade.filter((f) => mesDoDia(f) === mesDoDia(d.vence) && f <= d.vence && diaDaSemanaDe(f) !== 0);
    const porque = semCidade < d.vence ? `, com o feriado da cidade em ${daCidade.map(diaCurto).join(' e ')}` : '';
    return `O 5º dia útil é ${diaEscrito(d.vence)}, contando o sábado${porque}.`;
  }
  if (quando.cada === 'mes' && quando.dia === 'ultimo_dia_util') return `O último dia com banco do mês é ${diaEscrito(d.vence)}.`;
  return `${comMaiuscula(diaEscrito(d.vence))}${semBanco(d.vence) ? ', um dia sem banco' : ''}.`;
}

/** A data que o contador corrigiu: existe no calendário e fica perto da regra. Mais longe que isto é outro mês. */
export const dataPlausivel = (dia: string, daRegra: string): boolean => diaValido(dia) && Math.abs(diasEntre(daRegra, dia)) <= 45;
