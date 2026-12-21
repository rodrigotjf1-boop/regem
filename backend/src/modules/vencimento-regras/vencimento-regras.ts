import { somarDias } from '../../common/data';
import { feriadosNacionais } from '../perfil-cliente/calendario-regra';

// VENCIMENTOS, fase V3 — as regras puras das "Regras por cidade" (protótipo `mockups/regem-vencimentos.html`, aprovado pelo
// dono em 21/12/2026 com as recomendadas; mig 605). Sem banco e sem relógio aqui: o "hoje" vem de quem chama (V46).
//
//  • Onde vale: a mais específica vence — cidade, depois estado, depois Brasil. Se a mais específica não está valendo (nunca
//    conferida, ou sem conferência há mais de 210 dias), a loja usa só a data do papel: a do estado NÃO entra no lugar da
//    cidade, porque a cidade tem regra própria e ela pode dizer outra coisa.
//  • A conferência vale 180 dias; de 181 a 210, "Conferir de novo" (ainda vale); depois, sai da conta.
//  • A regra só SUGERE: a folga que a loja escolheu e a data escrita no papel nunca mudam por causa dela.

export type Abrangencia = 'brasil' | 'estado' | 'cidade';
export const ABRANGENCIAS: readonly Abrangencia[] = ['brasil', 'estado', 'cidade'];

export type TipoDePrazo = 'meses' | 'dia_fixo' | 'ultimo_dia_util' | 'sem_validade' | 'texto';
export const TIPOS_DE_PRAZO: readonly TipoDePrazo[] = ['meses', 'dia_fixo', 'ultimo_dia_util', 'sem_validade', 'texto'];

/** Quantos dias a conferência da norma vale, e por quantos mais a regra segue valendo em "Conferir de novo". */
export const CONFERIDA_DIAS = 180;
export const TOLERANCIA_DIAS = 30;

export type SituacaoDaRegra = 'conferida' | 'conferir_de_novo' | 'a_confirmar';
export const SITUACOES_DA_REGRA: readonly SituacaoDaRegra[] = ['conferida', 'conferir_de_novo', 'a_confirmar'];

export const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Os dois primeiros números do código do município no IBGE dizem o estado. */
export const CODIGO_DA_UF: Record<string, number> = {
  RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28,
  BA: 29, MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53,
};
export const NOME_DA_UF: Record<string, string> = {
  AC: 'Acre', AL: 'Alagoas', AM: 'Amazonas', AP: 'Amapá', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo',
  GO: 'Goiás', MA: 'Maranhão', MG: 'Minas Gerais', MS: 'Mato Grosso do Sul', MT: 'Mato Grosso', PA: 'Pará', PB: 'Paraíba',
  PE: 'Pernambuco', PI: 'Piauí', PR: 'Paraná', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RO: 'Rondônia', RR: 'Roraima',
  RS: 'Rio Grande do Sul', SC: 'Santa Catarina', SE: 'Sergipe', SP: 'São Paulo', TO: 'Tocantins',
};
const UF_DO_CODIGO: Record<number, string> = Object.fromEntries(Object.entries(CODIGO_DA_UF).map(([uf, n]) => [n, uf]));

export interface Prazo {
  prazoTipo: TipoDePrazo;
  prazoMeses: number | null;
  prazoDia: number | null;
  prazoMes: number | null;
  prazoTexto: string | null;
}

export interface Regra extends Prazo {
  id: string;
  tipo: string;
  abrangencia: Abrangencia;
  uf: string | null;
  codigoMunicipio: number | null;
  municipio: string | null;
  folgaDias: number | null;
  norma: string;
  normaUrl: string | null;
  observacao: string | null;
  conferidaEm: string | null;
  ativa: boolean;
}

/** Quantos dias de `de` até `ate` (dias de calendário; negativo = `ate` veio antes). */
export function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000);
}

/** A situação da regra pelo dia em que a norma foi conferida. A MESMA conta da consulta do console (`sqlSituacao`). */
export function situacaoDaRegra(conferidaEm: string | null | undefined, hoje: string): SituacaoDaRegra {
  if (!conferidaEm) return 'a_confirmar';
  return diasEntre(conferidaEm, hoje) <= CONFERIDA_DIAS ? 'conferida' : 'conferir_de_novo';
}

/** A regra entra na conta das lojas? Só a conferida há até 210 dias; a nunca conferida, nunca. */
export function entraNaConta(conferidaEm: string | null | undefined, hoje: string): boolean {
  return !!conferidaEm && diasEntre(conferidaEm, hoje) <= CONFERIDA_DIAS + TOLERANCIA_DIAS;
}

/** O último dia em que a regra ainda vale sem conferência nova. */
export const valeAte = (conferidaEm: string): string => somarDias(conferidaEm, CONFERIDA_DIAS + TOLERANCIA_DIAS);

// ───────────────────────────── o lugar ─────────────────────────────

/** "São Paulo" e "SAO PAULO " são a mesma cidade: sem acento, sem maiúscula, sem pontuação. */
export function normalizarCidade(v: unknown, uf?: string | null): string {
  const t = String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  // "Rio de Janeiro - RJ": o estado escrito junto da cidade não faz parte do nome.
  const sufixo = uf ? ` ${uf.toLowerCase()}` : '';
  return sufixo && t.endsWith(sufixo) ? t.slice(0, -sufixo.length).trim() : t;
}

/** A UF escrita ("rj", " RJ ") ou `null`. */
export function ufValida(v: unknown): string | null {
  const uf = String(v ?? '').trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(CODIGO_DA_UF, uf) ? uf : null;
}

/** O código do município (7 números) e o estado dele, ou `null` quando os dois primeiros números não são de estado nenhum. */
export function municipioValido(v: unknown): { codigo: number; uf: string } | null {
  const t = String(v ?? '').trim();
  if (!/^[1-5]\d{6}$/.test(t)) return null;
  const uf = UF_DO_CODIGO[Number(t.slice(0, 2))];
  return uf ? { codigo: Number(t), uf } : null;
}

export interface LugarDaLoja {
  uf: string;
  /** `null` = a cidade está escrita, mas o Regem não achou o código dela: a regra de cidade não se aplica por palpite. */
  codigoMunicipio: number | null;
  municipio: string | null;
}

/** O que os cadastros da loja dizem da cidade, na ordem em que valem (a configuração fiscal; depois, o endereço do cardápio). */
export interface CadastroDoLugar {
  uf?: string | null;
  codigoMunicipio?: number | string | null;
  municipio?: string | null;
}

/** As cidades que têm regra (o nome e o código): por elas, a cidade só com o nome acha o código. */
export type CidadeComRegra = { uf: string; codigoMunicipio: number; municipio: string };

/**
 * A cidade da loja. O código do IBGE manda (o estado sai dele; se a UF escrita ao lado diz outro estado, o cadastro está
 * errado e não serve). Sem o código, a cidade pelo nome só casa com a do MESMO estado — e o nome que não casa com cidade
 * nenhuma que tem regra fica sem código (ver `regraDoLugar`). Sem estado, não há lugar.
 */
export function lugarDaLoja(cadastros: readonly (CadastroDoLugar | null | undefined)[], cidades: readonly CidadeComRegra[]): LugarDaLoja | null {
  for (const c of cadastros) {
    if (!c) continue;
    const uf = ufValida(c.uf);
    const m = municipioValido(c.codigoMunicipio);
    if (m) {
      if (uf && uf !== m.uf) continue;
      const nome = cidades.find((x) => x.codigoMunicipio === m.codigo)?.municipio ?? (String(c.municipio ?? '').trim() || null);
      return { uf: m.uf, codigoMunicipio: m.codigo, municipio: nome };
    }
    const escrito = normalizarCidade(c.municipio, uf);
    if (!uf || !escrito) continue;
    const achada = cidades.find((x) => x.uf === uf && normalizarCidade(x.municipio) === escrito);
    return { uf, codigoMunicipio: achada?.codigoMunicipio ?? null, municipio: achada?.municipio ?? String(c.municipio).trim() };
  }
  return null;
}

/** "Brasil", "SP (estado)", "São Paulo, SP". */
export function lugarNaTela(r: { abrangencia: string; uf: string | null; municipio: string | null }): string {
  if (r.abrangencia === 'cidade') return `${r.municipio ?? ''}, ${r.uf ?? ''}`;
  if (r.abrangencia === 'estado') return `${r.uf ?? ''} (estado)`;
  return 'Brasil';
}

// ───────────────────────────── qual regra vale ─────────────────────────────

export type SemRegra = 'sem_cidade' | 'cidade_sem_codigo' | 'sem_regra' | 'sem_conferencia';
export type RegraEscolhida = { regra: Regra; motivo: null } | { regra: null; motivo: SemRegra };

/**
 * A regra deste papel nesta loja: a mais específica ATIVA vence (cidade > estado > Brasil), e só entra se a conferência está
 * valendo. Sem cidade, sem regra. A cidade só com o nome (sem código): se há regra de cidade para este papel no estado, o
 * Regem não adivinha qual vale.
 */
export function regraDoLugar(regras: readonly Regra[], tipo: string, lugar: LugarDaLoja | null, hoje: string): RegraEscolhida {
  if (!lugar) return { regra: null, motivo: 'sem_cidade' };
  const doTipo = regras.filter((r) => r.ativa && r.tipo === tipo);
  const daCidade = doTipo.filter((r) => r.abrangencia === 'cidade' && r.uf === lugar.uf);
  if (lugar.codigoMunicipio === null && daCidade.length) return { regra: null, motivo: 'cidade_sem_codigo' };
  const escolhida =
    daCidade.find((r) => r.codigoMunicipio === lugar.codigoMunicipio) ??
    doTipo.find((r) => r.abrangencia === 'estado' && r.uf === lugar.uf) ??
    doTipo.find((r) => r.abrangencia === 'brasil');
  if (!escolhida) return { regra: null, motivo: 'sem_regra' };
  return entraNaConta(escolhida.conferidaEm, hoje) ? { regra: escolhida, motivo: null } : { regra: null, motivo: 'sem_conferencia' };
}

/** Por que não há regra, para quem está na loja ler. */
export const FRASE_SEM_REGRA: Record<SemRegra, string> = {
  sem_cidade: 'O Regem não sabe a cidade desta loja: vale a data escrita no papel.',
  cidade_sem_codigo: 'Falta o código da cidade desta loja para achar a regra: vale a data escrita no papel.',
  sem_regra: 'Ainda não há regra da DMS para este papel aqui: vale a data escrita no papel.',
  sem_conferencia: 'A regra deste lugar está esperando a conferência da DMS: vale a data escrita no papel.',
};

/** Onde a cidade da loja se preenche (a loja lê isto em "O que esta loja precisa ter" quando o Regem não sabe a cidade). */
export const AJUDA_DA_CIDADE =
  'O Regem não sabe a cidade desta loja, e sem ela nenhuma regra entra na conta. A cidade sai de Financeiro › Configuração ou do endereço em Configurações › Loja.';

// ───────────────────────────── o prazo ─────────────────────────────

/** O prazo como a tela escreve: "3 anos", "6 meses", "10 de julho", "Último dia útil de abril", "Sem validade". */
export function prazoNaTela(p: Prazo): string {
  switch (p.prazoTipo) {
    case 'meses': {
      const n = Number(p.prazoMeses) || 0;
      if (n > 12 && n % 12 === 0) return `${n / 12} anos`;
      return n === 1 ? '1 mês' : `${n} meses`;
    }
    case 'dia_fixo':
      return `${p.prazoDia === 1 ? '1º' : p.prazoDia} de ${MESES[Number(p.prazoMes) - 1] ?? ''}`;
    case 'ultimo_dia_util':
      return `Último dia útil de ${MESES[Number(p.prazoMes) - 1] ?? ''}`;
    case 'sem_validade':
      return 'Sem validade';
    default:
      return String(p.prazoTexto ?? '').trim();
  }
}

/** O último dia de um mês. */
function fimDoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

const iso = (ano: number, mes: number, dia: number): string =>
  `${String(ano).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(Math.min(dia, fimDoMes(ano, mes))).padStart(2, '0')}`;

/** `n` meses depois de um dia: 31/08 + 6 meses = 28/02 (o último dia do mês, nunca o mês seguinte). */
export function somarMeses(dia: string, n: number): string {
  const [a, m, d] = dia.split('-').map(Number);
  const total = a * 12 + (m - 1) + n;
  return iso(Math.floor(total / 12), (total % 12) + 1, d);
}

/**
 * O último dia útil do mês para repartição pública: nem sábado, nem domingo, nem feriado nacional. (O `ehDiaUtil` da
 * convocação conta o sábado; aqui, o balcão da prefeitura não abre.) Feriado do município não entra: por isso a folga.
 */
export function ultimoDiaUtil(ano: number, mes: number): string {
  const feriados = new Set(feriadosNacionais(ano).map((f) => f.dia));
  let dia = iso(ano, mes, 31);
  for (let i = 0; i < 15; i++) {
    const semana = new Date(`${dia}T12:00:00Z`).getUTCDay();
    if (semana !== 0 && semana !== 6 && !feriados.has(dia)) return dia;
    dia = somarDias(dia, -1);
  }
  return dia;
}

/**
 * A próxima data que a regra propõe para o papel renovado hoje. O prazo em meses conta de hoje (o dia do serviço ou da
 * renovação). A data do calendário (dia fixo, último dia útil) é a primeira depois de hoje E depois do vencimento de agora:
 * quem renova em janeiro o que vence em abril recebe o abril do ano seguinte. Sem validade ou só texto, não há data a propor.
 */
export function proximaData(p: Prazo, hoje: string, venceEm?: string | null): string | null {
  if (p.prazoTipo === 'meses' && p.prazoMeses) return somarMeses(hoje, p.prazoMeses);
  if ((p.prazoTipo === 'dia_fixo' && p.prazoDia && p.prazoMes) || (p.prazoTipo === 'ultimo_dia_util' && p.prazoMes)) {
    const base = venceEm && venceEm > hoje ? venceEm : hoje;
    const ano = Number(base.slice(0, 4));
    const doAno = (a: number) => (p.prazoTipo === 'dia_fixo' ? iso(a, p.prazoMes!, p.prazoDia!) : ultimoDiaUtil(a, p.prazoMes!));
    // O papel escrito com o fim do mês (30/04) e a regra no último dia útil (29/04): a mesma volta, não a seguinte.
    for (let a = ano; a <= ano + 2; a++) if (doAno(a) > base) return doAno(a);
  }
  return null;
}

/** O que a loja recebe de uma regra que está valendo. */
export interface RegraParaALoja {
  onde: string;
  prazoTipo: TipoDePrazo;
  prazo: string;
  folga: number | null;
  norma: string;
  normaUrl: string | null;
  observacao: string | null;
  conferidaEm: string;
  proxima: string | null;
}

export function regraParaALoja(r: Regra, hoje: string, venceEm?: string | null): RegraParaALoja {
  return {
    onde: lugarNaTela(r),
    prazoTipo: r.prazoTipo,
    prazo: prazoNaTela(r),
    folga: r.folgaDias,
    norma: r.norma,
    normaUrl: r.normaUrl,
    observacao: r.observacao,
    conferidaEm: r.conferidaEm!,
    proxima: proximaData(r, hoje, venceEm),
  };
}
