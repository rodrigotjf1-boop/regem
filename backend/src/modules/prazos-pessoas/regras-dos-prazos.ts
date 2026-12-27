// AS REGRAS DOS PRAZOS DAS PESSOAS (protótipo `mockups/regem-prazos-das-pessoas.html`, "As regras e quando ele avisa"): o número de cada
// uma, de onde ela vem e o dia em que a página foi lida. Quem calcula usa os números daqui, e quem mostra usa as frases e as fontes
// daqui: a conta e o que está escrito ao lado dela não se separam (V74).

export interface Fonte {
  nome: string;
  url: string;
  /** O dia em que a página foi aberta e lida (AAAA-MM-DD). */
  lidaEm: string;
}

const LIDAS = '2026-12-14';
const LIDAS_DEPOIS = '2026-12-24';
const LIDAS_NO_ACERTO = '2026-12-25';

export const FONTES = {
  clt: { nome: 'CLT (Decreto-Lei 5.452/1943)', url: 'https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm', lidaEm: LIDAS },
  inicioDasFerias: {
    nome: 'Portaria MTE 2.041/2026, art. 4º, § 5º',
    url: 'https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/legislacao/portarias-1/portarias-vigentes-3/Portaria2041de19denovembrode2026compiladaem11.12.26.pdf',
    lidaEm: LIDAS,
  },
  feriasEmDobro: { nome: 'TST, Súmula 81', url: 'https://www.legjur.com/sumula/tst/81', lidaEm: LIDAS_DEPOIS },
  avisoPrevio: { nome: 'Lei 12.506/2011', url: 'https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2011/lei/l12506.htm', lidaEm: LIDAS },
  pertoDoReajuste: { nome: 'Lei 7.238/1984, art. 9º', url: 'https://www.planalto.gov.br/ccivil_03/leis/1980-1988/L7238.htm', lidaEm: LIDAS },
  fimDoAviso: { nome: 'TST, Tema 228', url: 'https://tesesesumulas.com.br/tese/tst/228', lidaEm: LIDAS_DEPOIS },
  fgts: { nome: 'Lei 8.036/1990, art. 18', url: 'https://www.planalto.gov.br/ccivil_03/leis/l8036consol.htm', lidaEm: LIDAS },
  /** Encerrar um contrato com data para acabar antes do dia também paga os 40%, além da metade dos dias que faltam. */
  fgtsAntesDoFim: { nome: 'Decreto 99.684/1990, art. 14', url: 'https://www.planalto.gov.br/ccivil_03/decreto/d99684.htm', lidaEm: LIDAS_NO_ACERTO },
  exameDeSaida: {
    nome: 'NR-7, item 7.5.11',
    url: 'https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente/normas-regulamentadora/normas-regulamentadoras-vigentes/nr-07-atualizada-2022-1.pdf',
    lidaEm: LIDAS,
  },
  previdencia: { nome: 'Lei 8.213/1991, art. 60', url: 'https://www.planalto.gov.br/ccivil_03/leis/l8213cons.htm', lidaEm: LIDAS },
  licencaDoPai: { nome: 'Lei 15.371/2026', url: 'https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2026/lei/L15371.htm', lidaEm: LIDAS },
  mediador: {
    nome: 'Mediador, do Ministério do Trabalho (consulta de convenções)',
    url: 'https://www.gov.br/pt-br/servicos/registrar-instrumentos-coletivos-de-trabalho',
    lidaEm: LIDAS,
  },
} as const satisfies Record<string, Fonte>;
export type ChaveDaFonte = keyof typeof FONTES;

// ─── Os números ──────────────────────────────────────────────────────────────

/** Férias: CLT, arts. 130, 134, 135, 137 e 145. */
export const FERIAS = {
  dias: 30,
  mesesParaGanhar: 12,
  mesesParaDar: 12,
  /** O papel do aviso sai com esta antecedência do primeiro dia. */
  papelAntes: 30,
  /** O pagamento sai até tantos dias antes do primeiro dia. */
  pagarAntes: 2,
  /** Não começam na folga, no feriado nem em tantos dias antes deles. */
  longeDaFolga: 2,
  partes: 3,
  umaDasPartes: 14,
  menorParte: 5,
  /** Até tantas faltas sem justificativa no período, os 30 dias ficam inteiros. */
  faltasSemEfeito: 5,
} as const;

/** Quantos dias de férias a pessoa tem, pelas faltas sem justificativa do período (CLT, art. 130). Quem fecha é a contabilidade. */
export function diasPelasFaltas(faltas: number): number {
  if (faltas <= FERIAS.faltasSemEfeito) return FERIAS.dias;
  if (faltas <= 14) return 24;
  if (faltas <= 23) return 18;
  return faltas <= 32 ? 12 : 0;
}

/** A decisão da experiência sai tantos dias antes do fim: dá tempo de preparar e assinar o papel. */
export const EXPERIENCIA_DECIDIR_ANTES = 3;

/** Rescisão: 10 dias corridos (CLT, art. 477, § 6º); o dia seguro é o último com banco até dois dias antes. */
export const RESCISAO = { dias: 10, folga: 2 } as const;

/** Aviso prévio: 30 dias, mais 3 por ano de casa, até 90 (Lei 12.506/2011). */
export const AVISO_PREVIO = { dias: 30, porAno: 3, maximo: 90 } as const;
export const diasDeAviso = (anosDeCasa: number): number =>
  Math.min(AVISO_PREVIO.maximo, AVISO_PREVIO.dias + AVISO_PREVIO.porAno * anosDeCasa);

/** Demissão que termina nos 30 dias antes da data-base custa um salário a mais (Lei 7.238/1984, art. 9º). */
export const ANTES_DA_DATA_BASE = 30;

/**
 * Licença do pai, pelo ano em que ela começa (Lei 15.371/2026): 5 dias até o fim de 2026, 10 em 2027 e 15 em 2028. A partir de 2029 a lei
 * dá 20 só se a meta fiscal do governo for cumprida: enquanto não se sabe, a conta fica nos 15.
 */
export function diasDaLicencaDoPai(primeiroDia: string): number {
  if (primeiroDia < '2027-01-01') return 5;
  return primeiroDia < '2028-01-01' ? 10 : 15;
}
export const LICENCA_DO_PAI = {
  /** Sem demissão sem justa causa até tantos meses depois da licença. */
  mesesDeProtecao: 1,
  /** Os turnos se cobrem com duas semanas de antecedência. */
  cobrirAntes: 15,
  /** A lei pede que o pai avise com esta antecedência. */
  avisarAntes: 30,
} as const;

/** O salário abaixo do piso se corrige até tantos dias antes do pagamento, com a folha ainda aberta. */
export const CORRIGIR_FOLHA_ANTES = 3;

// ─── As frases ───────────────────────────────────────────────────────────────

export type AssuntoDaRegra = 'exper' | 'ferias' | 'rescisao' | 'afasta' | 'pai' | 'base';
export interface RegraDoPrazo {
  assunto: AssuntoDaRegra;
  nome: string;
  regra: string;
  avisa: string;
  fontes: readonly ChaveDaFonte[];
}

/** A tabela "As regras e quando ele avisa". Os dias do aviso são os de fábrica: os ajustes da loja mudam alguns. */
export const REGRAS: readonly RegraDoPrazo[] = [
  {
    assunto: 'exper',
    nome: 'Experiência',
    regra: 'No máximo 90 dias, com uma renovação só. Passou do dia, vira contrato normal.',
    avisa: '10 e 3 dias antes do 45º e do 90º dia',
    fontes: ['clt', 'fgtsAntesDoFim'],
  },
  {
    assunto: 'ferias',
    nome: 'Férias',
    regra:
      'A loja tem 12 meses para dar, depois de cada 12 trabalhados. Aviso por escrito 30 dias antes e pagamento até 2 dias antes. Fora do limite, em dobro. Não começam na folga, no feriado nem nos 2 dias antes deles.',
    avisa: '90, 60 e 45 dias antes do último dia do aviso',
    fontes: ['clt', 'inicioDasFerias', 'feriasEmDobro'],
  },
  {
    assunto: 'rescisao',
    nome: 'Rescisão',
    regra: '10 dias corridos para pagar e entregar os papéis. Atrasou, um salário para a pessoa. O exame de saída é no mesmo prazo.',
    avisa: '5 e 2 dias antes, e no último dia seguro',
    fontes: ['clt', 'exameDeSaida'],
  },
  {
    assunto: 'afasta',
    nome: 'Afastamento',
    regra: 'Do 16º dia em diante, quem paga é a Previdência. Os do mesmo motivo em 60 dias se somam.',
    avisa: 'No 13º dia',
    fontes: ['previdencia'],
  },
  {
    assunto: 'pai',
    nome: 'Licença do pai',
    regra: '10 dias a partir de 01/01/2027, e 15 a partir de 01/01/2028. Não pode ser demitido sem justa causa até 1 mês depois dela.',
    avisa: 'Quando a loja anota a data prevista',
    fontes: ['licencaDoPai'],
  },
  {
    assunto: 'base',
    nome: 'Reajuste (data-base)',
    regra: 'Todo ano, com índice e piso novos. Demissão que termina nos 30 dias antes custa um salário a mais.',
    avisa: '60, 30 e 7 dias antes',
    fontes: ['pertoDoReajuste', 'fimDoAviso'],
  },
];
