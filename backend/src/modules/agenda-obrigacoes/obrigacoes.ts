// AS OBRIGAÇÕES DA EMPRESA DO SIMPLES NACIONAL — a tabela inteira, num lugar só (protótipo `mockups/regem-agenda-obrigacoes.html`, AO-3).
// Quando vence, o que fazer quando o dia não tem banco, quem faz, se tem guia, quando ela costuma chegar, a multa, a fonte e o dia em que a
// fonte foi lida. As datas saem daqui por `datas-das-obrigacoes.ts`; a lista, a gaveta, a conversa com o contador e o aviso leem os textos.
//
// Só o Simples. Outro regime tem outras datas (e elas são de outra fase): `regimeDaEmpresa` recusa com o motivo, e nenhuma data daqui
// aparece para ele.

/** O dia em que as fontes foram lidas. Mudou uma regra ou releu uma norma: muda aqui (ou na fonte, se foi só ela). */
export const FONTES_LIDAS_EM = '2026-12-14';

type Fonte = { nome: string; url: string; /** Lida em outro dia que não o das outras. */ lidaEm?: string };
const listaDeFontes = <Id extends string>(fontes: Record<Id, Fonte>): Readonly<Record<Id, Fonte>> => fontes;

export const FONTES = listaDeFontes({
  'BR-12': {
    nome: 'Resolução CGSN 196/2026: o fim do regime de caixa e a Defis de 2026',
    url: 'https://agenciagov.ebc.com.br/noticias/202611/comite-gestor-do-simples-nacional-publica-novas-regras-para-o-simples-nacional-e-para-a-transicao-da-reforma-tributaria',
  },
  'BR-36': {
    nome: 'Receita Federal, Agenda Tributária de dezembro de 2026 (ADE Corat 95/2026)',
    url: 'https://www.gov.br/receitafederal/pt-br/assuntos/agenda-tributaria/2026/Dezembro/anexo-ade-corat-no-95-de-26-11-26.xlsx',
  },
  'BR-38': { nome: 'eSocial, documentação técnica', url: 'https://www.gov.br/esocial/pt-br/documentacao-tecnica' },
  'BR-39': {
    nome: 'FGTS Digital, a página oficial e as perguntas frequentes',
    url: 'https://www.gov.br/trabalho-e-emprego/pt-br/servicos/empregador/fgtsdigital',
  },
  'BR-40': { nome: 'Lei 8.036/1990 (FGTS), art. 15', url: 'https://www.planalto.gov.br/ccivil_03/leis/l8036consol.htm' },
  'BR-41': { nome: 'Lei 4.749/1965 (13º salário), arts. 1º e 2º', url: 'https://www.planalto.gov.br/ccivil_03/leis/l4749.htm' },
  'BR-67': {
    nome: 'Resolução CGSN 140/2018, arts. 6º, 38, 40 e 40-D',
    url: 'https://normasinternet2.receita.fazenda.gov.br/#/consulta/externa/92278',
  },
  'BR-69': { nome: 'CLT, art. 459, § 1º', url: 'https://normas.leg.br/?urn=urn:lex:br:federal:decreto.lei:1943-05-01;5452' },
  'BR-70': {
    nome: 'Instrução Normativa MTP 2/2021, art. 14: a contagem do 5º dia útil',
    url: 'https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/areas-de-atuacao/documentos-pdf/in-2-de-8-denovembro-de-2021.pdf',
  },
  'BR-103': {
    nome: 'Decreto 10.854/2021, art. 76 (13º salário)',
    url: 'https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2021/decreto/d10854.htm',
  },
  'BR-104': { nome: 'Ajuste SINIEF 12/2015 (DeSTDA)', url: 'https://www.confaz.fazenda.gov.br/legislacao/ajustes/2015/AJ_012_15' },
  'AE-108': {
    nome: 'Portaria MTP 667/2021, os valores das multas trabalhistas',
    url: 'https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/legislacao/portarias-1/portarias-vigentes-3/PDFPortarian667de8novembrode2021compilada08.07.2025.pdf',
  },
  'AE-117': {
    nome: 'Decreto 10.854/2021, arts. 76 a 82: o 13º e o acerto da parte variável',
    url: 'https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2021/decreto/d10854.htm',
  },
  'AE-126': {
    nome: 'Resolução CGSN 190/2026: a janela de março',
    url: 'https://normas.receita.fazenda.gov.br/sijut2consulta/link.action?idAto=152832',
  },
  'AE-137': {
    nome: 'Lei 15.179/2025 (consignado do trabalhador), art. 3º',
    url: 'https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/L15179.htm',
  },
  'AE-140': {
    nome: 'FGTS Digital, perguntas frequentes 03.12 e 03.14: só Pix, e o consignado na guia',
    url: 'https://www.gov.br/trabalho-e-emprego/pt-br/servicos/empregador/fgtsdigital/perguntas-frequentes',
  },
  'AE-185': {
    nome: 'Receita Federal, Perguntas e Respostas do Simples Nacional',
    url: 'https://www8.receita.fazenda.gov.br/SimplesNacional/Arquivos/manual/PerguntaoSN.pdf',
  },
  'AE-190': {
    nome: 'Resolução CGSN 196/2026, o texto oficial',
    url: 'https://normas.receita.fazenda.gov.br/sijut2consulta/link.action?idAto=154694',
  },
  'LEI-8620': {
    nome: 'Lei 8.620/1993, art. 7º: o INSS do 13º até 20 de dezembro, ou no dia com banco antes',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/L8620.htm',
    lidaEm: '2026-12-25',
  },
  'LC-123': {
    nome: 'Lei Complementar 123/2006, art. 13, § 1º, IX: a parte do trabalhador fica fora do DAS',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm',
    lidaEm: '2026-12-25',
  },
});
export type IdDaFonte = keyof typeof FONTES;
export const fontesPorId = (ids: readonly IdDaFonte[]) =>
  ids.map((id) => ({ id, nome: FONTES[id].nome, url: FONTES[id].url, lidaEm: FONTES[id].lidaEm ?? FONTES_LIDAS_EM }));

export const TIPOS = [
  'salario', 'esocial', 'fgts', 'inss_ir', 'consignado', 'das', 'destda', 'dctfweb', 'parcelamento',
  'dctfweb_13', 'inss_13', 'decimo_1', 'decimo_2', 'decimo_variavel', 'defis', 'janela_ibs_cbs', 'janela_simples', 'taxa_prefeitura',
] as const;
export type Tipo = (typeof TIPOS)[number];

/** O que se faz com ela: pagar, entregar uma declaração, ou escolher numa janela. */
export type Especie = 'pagar' | 'declarar' | 'escolher';
export type Area = 'folha' | 'imposto' | 'taxa' | 'janela';
/** O dia sem banco: a data vem antes, vai para o dia seguinte, ou a regra já conta o dia útil. */
export type SemBanco = 'antecipa' | 'passa' | 'ja_util';

export type Quando =
  /** Todo mês. `depois`: quantos meses depois do mês a que se refere (a parcela do parcelamento é do próprio mês). */
  | { cada: 'mes'; dia: number | 'quinto_dia_util' | 'ultimo_dia_util'; depois: 0 | 1 }
  /** Uma vez por ano. `depois`: a Defis de 2026 vence em 2027. */
  | { cada: 'ano'; mes: number; dia: number; depois: 0 | 1 }
  /** As parcelas do 13º: a data sai da mesma função do calendário da loja (`parcelaDoDecimoTerceiro`). */
  | { cada: 'ano'; parcela: 1 | 2 }
  /** A janela do portal do Simples que abre neste mês; os dias saem da norma (`JANELAS`, na conferência fiscal). */
  | { cada: 'ano'; janelaDe: number; depois: 0 | -1 }
  /** Cada cidade tem a sua: o papel em Vencimentos ou a regra da cidade. */
  | { cada: 'ano'; daCidade: true };

/** O que muda o texto de uma obrigação do mês. */
export type Contexto = {
  /** "novembro". Vazio na obrigação do ano. */
  mes: string;
  /** O mês em número, 0 na obrigação do ano. */
  numero: number;
  ano: number;
  /** Quantas pessoas a folha da loja tem. */
  pessoas: number | null;
  /** Alguém da equipe tem consignado: a parcela vai na guia do FGTS. */
  consignado: boolean;
};

/** O que só existe se a empresa disser que tem. */
export const PERGUNTAS = ['destda', 'parcelamento', 'consignado', 'parte_variavel'] as const;
export type Pergunta = (typeof PERGUNTAS)[number];

export type TipoDeObrigacao = {
  especie: Especie;
  area: Area;
  /** Uma por loja, ou uma para a empresa (o CNPJ inteiro). */
  deQuem: 'loja' | 'empresa';
  quando: Quando;
  semBanco: SemBanco;
  nome: (c: Contexto) => string;
  sub: (c: Contexto) => string;
  oQueE: (c: Contexto) => string;
  /** A regra da data, como o dono lê. */
  regra: string;
  quem: string;
  /** Quando a guia costuma chegar. Nulo: não tem guia. */
  guia: 'dia_do_contador' | 'dia_20' | 'trinta_dias_antes' | null;
  soPix?: true;
  /** Só existe na empresa que respondeu "sim". */
  pergunta?: Pergunta;
  seAtrasar?: { texto: string; fontes: readonly IdDaFonte[] };
  fontes: readonly IdDaFonte[];
  /** O que ainda falta confirmar com o contador, dito ao lado da data. */
  confirmar?: string;
};

const pessoas = (c: Contexto): string => (c.pessoas === null ? 'O salário da equipe' : c.pessoas === 1 ? '1 pessoa' : `${c.pessoas} pessoas`);
const VOCE_PAGA_A_FOLHA = 'Você paga, no banco. O contador faz a folha.';
const DEZEMBRO = 12;
/** O DAS de 12/2026 soma o que foi vendido no regime de caixa e ainda não caiu: só ele, e só porque o regime de caixa acaba. */
export const podeVirMaior = (tipo: Tipo, competencia: string): boolean => tipo === 'das' && competencia === '2026-12';

export const OBRIGACOES: Readonly<Record<Tipo, TipoDeObrigacao>> = {
  salario: {
    especie: 'pagar', area: 'folha', deQuem: 'loja', quando: { cada: 'mes', dia: 'quinto_dia_util', depois: 1 }, semBanco: 'ja_util',
    nome: (c) => `Salários de ${c.mes}`, sub: pessoas,
    oQueE: () => 'O salário do mês, pelo total da folha que o contador manda. O Regem não calcula salário.',
    regra: 'Até o 5º dia útil do mês seguinte. O sábado conta; domingo e feriado, inclusive o da cidade, não.',
    quem: VOCE_PAGA_A_FOLHA, guia: null,
    seAtrasar: { texto: 'Salário atrasado: multa de R$ 176,03 por pessoa e 30% do valor atrasado.', fontes: ['AE-108', 'AE-137'] },
    fontes: ['BR-69', 'BR-70'],
  },
  esocial: {
    especie: 'declarar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'mes', dia: 15, depois: 1 }, semBanco: 'passa',
    nome: (c) => `eSocial de ${c.mes}`, sub: () => 'A folha do mês no eSocial',
    oQueE: (c) => `A folha de ${c.mes} informada no eSocial.`,
    regra: 'Dia 15 do mês seguinte. Em dia sem expediente, vai para o dia útil seguinte.',
    quem: 'O contador entrega.', guia: null, fontes: ['BR-38'],
  },
  fgts: {
    especie: 'pagar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'mes', dia: 20, depois: 1 }, semBanco: 'antecipa',
    nome: (c) => (c.numero === DEZEMBRO ? 'FGTS de dezembro e do 13º' : `FGTS de ${c.mes}`),
    sub: (c) => (c.numero === DEZEMBRO ? 'Com a 2ª parcela do 13º' : c.numero === 11 ? 'Com a 1ª parcela do 13º' : c.consignado ? 'Com o consignado de quem tem' : 'A guia do FGTS Digital'),
    oQueE: (c) => {
      const folha = c.numero === DEZEMBRO ? 'O FGTS da folha de dezembro e o da 2ª parcela do 13º' : c.numero === 11 ? 'O FGTS da folha de novembro, com a 1ª parcela do 13º' : `O FGTS da folha de ${c.mes}`;
      return `${folha}${c.consignado ? ', com a parcela do consignado de quem tem' : ''}.`;
    },
    regra: 'Dia 20 do mês seguinte, só por Pix. Sábado, domingo e feriado nacional ou bancário antecipam; feriado da cidade ou do estado não muda nada.',
    quem: 'O contador gera a guia no FGTS Digital; você paga por Pix.', guia: 'dia_do_contador', soPix: true,
    seAtrasar: { texto: 'FGTS não depositado: multa de 30% sobre o débito.', fontes: ['AE-108'] },
    fontes: ['BR-39', 'BR-40'],
  },
  inss_ir: {
    especie: 'pagar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'mes', dia: 20, depois: 1 }, semBanco: 'antecipa',
    nome: (c) => `INSS e IR descontados de ${c.mes}`, sub: (c) => (c.numero === DEZEMBRO ? 'O DARF da DCTFWeb, com o IR do 13º' : 'O DARF da DCTFWeb'),
    oQueE: (c) => `O INSS e o imposto de renda descontados da equipe em ${c.mes}${c.numero === DEZEMBRO ? ', com o imposto de renda do 13º. O INSS do 13º venceu antes, em 20 de dezembro' : ''}.`,
    regra: 'Dia 20 do mês seguinte. Antecipa em dia sem banco.',
    quem: 'O contador gera o DARF; você paga.', guia: 'dia_do_contador', fontes: ['BR-36'],
  },
  // Não é uma linha da agenda: a parcela vai na guia do FGTS, com a data dela. Fica aqui a regra, a multa e a fonte.
  consignado: {
    especie: 'pagar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'mes', dia: 20, depois: 1 }, semBanco: 'antecipa',
    nome: (c) => `Consignado de ${c.mes}`, sub: () => 'Vai na guia do FGTS',
    oQueE: () => 'A parcela do empréstimo consignado que a loja desconta do salário vai na guia do FGTS Digital.',
    regra: 'Até o dia 20 do mês seguinte, na guia do FGTS. Antecipa como o FGTS.',
    quem: 'O contador inclui a parcela na guia do FGTS Digital; você paga por Pix.', guia: null, pergunta: 'consignado',
    seAtrasar: { texto: 'Descontar e não repassar dá multa de 30% sobre o valor retido; a primeira visita do fiscal só orienta.', fontes: ['AE-137'] },
    fontes: ['AE-140', 'AE-137'],
  },
  das: {
    especie: 'pagar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'mes', dia: 20, depois: 1 }, semBanco: 'passa',
    nome: (c) => `DAS de ${c.mes}`, sub: () => 'A guia única do Simples',
    oQueE: (c) =>
      c.ano === 2026 && c.numero === DEZEMBRO
        ? 'O imposto do Simples sobre dezembro. A partir de 2027 acaba o regime de caixa: para quem estava nele, o que foi vendido até 31/12 e ainda não foi recebido, quase sempre o cartão que só cai em janeiro, entra na conta de dezembro.'
        : `O imposto do Simples Nacional sobre as vendas de ${c.mes}.`,
    regra: 'Dia 20 do mês seguinte. Em dia sem banco, vai para o dia útil seguinte.',
    quem: 'O contador declara no PGDAS-D e manda a guia; você paga.', guia: 'dia_do_contador',
    seAtrasar: {
      texto: 'Declaração atrasada: 2% ao mês sobre o imposto, até 20%, no mínimo R$ 50. Pago fora do prazo, o DAS leva multa e juros.',
      fontes: ['AE-185'],
    },
    fontes: ['BR-36', 'BR-67', 'AE-185'],
  },
  destda: {
    especie: 'declarar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'mes', dia: 28, depois: 1 }, semBanco: 'passa',
    nome: (c) => `DeSTDA de ${c.mes}`, sub: () => 'A declaração do ICMS de substituição e diferencial',
    oQueE: () => 'A declaração do ICMS de substituição tributária e de diferencial de alíquota da empresa do Simples, se o estado não dispensou.',
    regra: 'Dia 28 do mês seguinte. Em dia sem expediente, vai para o dia útil seguinte.',
    quem: 'O contador entrega. Quando ele mandar o recibo, a obrigação fecha aqui.', guia: null, pergunta: 'destda', fontes: ['BR-104'],
  },
  dctfweb: {
    especie: 'declarar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'mes', dia: 'ultimo_dia_util', depois: 1 }, semBanco: 'ja_util',
    nome: (c) => `DCTFWeb de ${c.mes}`, sub: () => 'A declaração das contribuições da folha',
    oQueE: (c) => `A declaração que fecha o INSS e o IR descontados da folha de ${c.mes}.`,
    regra: 'Último dia útil do mês seguinte.', quem: 'O contador entrega.', guia: null, fontes: ['BR-36'],
  },
  parcelamento: {
    especie: 'pagar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'mes', dia: 'ultimo_dia_util', depois: 0 }, semBanco: 'ja_util',
    nome: () => 'Parcelamento do Simples', sub: (c) => `A parcela de ${c.mes}`,
    oQueE: () => 'A parcela do mês do parcelamento do Simples que a empresa fez com a Receita. O Regem não adere, não muda nem cancela parcelamento.',
    regra: 'Último dia útil do mês.', quem: 'O contador manda a guia da parcela; você paga.', guia: 'dia_20', pergunta: 'parcelamento', fontes: ['BR-36'],
  },
  dctfweb_13: {
    especie: 'declarar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'ano', mes: 12, dia: 20, depois: 0 }, semBanco: 'antecipa',
    nome: (c) => `DCTFWeb do 13º de ${c.ano}`, sub: () => 'A declaração anual do 13º',
    oQueE: (c) => `A declaração das contribuições sobre o 13º de ${c.ano}.`,
    regra: 'Até 20 de dezembro. Antecipa em dia sem banco.', quem: 'O contador entrega.', guia: null, fontes: ['BR-36'],
  },
  // O que se PAGA com a declaração de cima. O DAS não cobre: a parte do trabalhador fica fora dele.
  inss_13: {
    especie: 'pagar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'ano', mes: 12, dia: 20, depois: 0 }, semBanco: 'antecipa',
    nome: (c) => `INSS descontado do 13º de ${c.ano}`, sub: () => 'O DARF da DCTFWeb do 13º',
    oQueE: (c) => `O INSS descontado da equipe no 13º de ${c.ano}.`,
    regra: 'Até 20 de dezembro. Antecipa em dia sem banco.',
    quem: 'O contador gera o DARF; você paga.', guia: 'dia_do_contador', fontes: ['LEI-8620', 'LC-123'],
  },
  decimo_1: {
    especie: 'pagar', area: 'folha', deQuem: 'loja', quando: { cada: 'ano', parcela: 1 }, semBanco: 'antecipa',
    nome: () => '13º salário, 1ª parcela', sub: pessoas, oQueE: () => 'A 1ª parcela do 13º, pelo total que o contador manda.',
    regra: 'Até 30 de novembro. A lei não diz o que fazer em dia sem banco: pagando por banco, até o último dia com banco antes.',
    quem: 'Você paga, no banco. O contador faz a folha do 13º.', guia: null,
    seAtrasar: { texto: '13º atrasado: multa de R$ 176,03 por pessoa.', fontes: ['AE-108'] },
    fontes: ['BR-41', 'BR-103'], confirmar: 'o que fazer quando o dia não tem banco',
  },
  decimo_2: {
    especie: 'pagar', area: 'folha', deQuem: 'loja', quando: { cada: 'ano', parcela: 2 }, semBanco: 'antecipa',
    nome: () => '13º salário, 2ª parcela', sub: pessoas, oQueE: () => 'A 2ª parcela do 13º, pelo total que o contador manda.',
    regra: 'Até 20 de dezembro. A lei não diz o que fazer em dia sem banco: pagando por banco, até o último dia com banco antes.',
    quem: 'Você paga, no banco. O contador faz a folha do 13º.', guia: null,
    seAtrasar: { texto: '13º atrasado: multa de R$ 176,03 por pessoa.', fontes: ['AE-108'] },
    fontes: ['BR-41', 'BR-103'], confirmar: 'o que fazer quando o dia não tem banco',
  },
  decimo_variavel: {
    especie: 'pagar', area: 'folha', deQuem: 'loja', quando: { cada: 'ano', mes: 1, dia: 10, depois: 1 }, semBanco: 'antecipa',
    nome: () => 'Acerto do 13º da parte variável', sub: (c) => `Quem ganhou gorjeta ou extra em ${c.ano}`,
    oQueE: () => 'Quem ganha parte variável recebe o 13º pela média, e a diferença é acertada no começo do ano.',
    regra: 'Até 10 de janeiro. Pagando por banco, até o último dia com banco antes.',
    quem: 'Você paga, no banco. O contador faz a conta.', guia: null, pergunta: 'parte_variavel', fontes: ['AE-117'],
    confirmar: 'o que fazer quando o dia não tem banco',
  },
  defis: {
    especie: 'declarar', area: 'imposto', deQuem: 'empresa', quando: { cada: 'ano', mes: 3, dia: 31, depois: 1 }, semBanco: 'antecipa',
    nome: (c) => `Declaração anual do Simples de ${c.ano}`, sub: () => 'A Defis',
    oQueE: (c) => `A declaração anual do Simples, com as informações de ${c.ano}.`,
    regra: 'Até 31 de março do ano seguinte. A norma não diz o que fazer em dia sem expediente: conte com o dia útil antes.',
    quem: 'O contador entrega.', guia: null, fontes: ['BR-12'], confirmar: 'o que fazer quando o dia não tem expediente',
  },
  janela_ibs_cbs: {
    especie: 'escolher', area: 'janela', deQuem: 'empresa', quando: { cada: 'ano', janelaDe: 3, depois: 0 }, semBanco: 'ja_util',
    nome: () => 'IBS e CBS dentro ou fora do Simples', sub: (c) => `A escolha para julho a dezembro de ${c.ano}`,
    oQueE: () => 'A empresa pode escolher pagar o IBS e a CBS por fora do DAS, no regime regular, de julho a dezembro. A escolha continua até ser cancelada numa janela.',
    regra: 'De 01 a 31 de março.', quem: 'Você decide com o contador. O Regem leva as perguntas.', guia: null, fontes: ['BR-67', 'AE-126'],
  },
  janela_simples: {
    especie: 'escolher', area: 'janela', deQuem: 'empresa', quando: { cada: 'ano', janelaDe: 9, depois: -1 }, semBanco: 'ja_util',
    nome: (c) => `Janela do Simples de ${c.ano}`, sub: (c) => `E o IBS e a CBS do 1º semestre de ${c.ano}`,
    oQueE: () =>
      'A empresa já está no Simples e não precisa pedir de novo. O risco é a dívida: imposto em aberto, até IPTU e IPVA, tira do Simples, e o Termo de Exclusão dá 90 dias para regularizar. Na mesma janela, a escolha do IBS e da CBS para o 1º semestre.',
    regra: 'De 01 a 30 de setembro do ano anterior.', quem: 'Você decide com o contador.', guia: null, fontes: ['BR-67', 'AE-185'],
  },
  taxa_prefeitura: {
    especie: 'pagar', area: 'taxa', deQuem: 'loja', quando: { cada: 'ano', daCidade: true }, semBanco: 'ja_util',
    nome: () => 'Taxa da prefeitura', sub: () => 'Uma por endereço',
    oQueE: () => 'A taxa anual da prefeitura para a loja funcionar. Em muita cidade a guia não vem pelo correio: a loja emite no site da prefeitura.',
    regra: 'A data é da cidade: vale a do papel da loja em Vencimentos ou, sem ele, a regra da cidade.',
    quem: 'Você emite a guia no site da prefeitura, com o login da empresa, e paga. O Regem nunca entra com a sua senha.',
    guia: 'trinta_dias_antes', fontes: [],
  },
};

/** AO-9: o que se paga e tem multa. O aviso do último dia seguro destas sai sempre; o das outras é um aviso comum. */
const COM_AVISO_OBRIGATORIO: ReadonlySet<Tipo> = new Set<Tipo>(['salario', 'fgts', 'inss_ir', 'das', 'inss_13', 'decimo_1', 'decimo_2', 'decimo_variavel']);
export const temAvisoObrigatorio = (tipo: Tipo): boolean => COM_AVISO_OBRIGATORIO.has(tipo);

/** AO-15: o que o gerente vê da loja dele. O imposto da empresa não sai para ele em lista, contagem, busca nem aviso. */
export const gerenteVe = (tipo: Tipo): boolean => OBRIGACOES[tipo].area === 'folha' || OBRIGACOES[tipo].area === 'taxa';

export type QuemFazAObrigacao = 'loja' | 'contador' | 'janela';
export const quemFazAObrigacao = (tipo: Tipo): QuemFazAObrigacao =>
  OBRIGACOES[tipo].especie === 'pagar' ? 'loja' : OBRIGACOES[tipo].especie === 'declarar' ? 'contador' : 'janela';
export const QUEM_CURTO: Record<QuemFazAObrigacao, string> = { loja: 'Você paga', contador: 'O contador', janela: 'Você e o contador' };

/** As perguntas de uma vez só: o que a empresa tem de verdade. */
export const TEXTO_DA_PERGUNTA: Record<Pergunta, { pergunta: string; explica: string }> = {
  destda: {
    pergunta: 'A empresa entrega a DeSTDA?',
    explica: 'É a declaração do ICMS de substituição e de diferencial de alíquota. Muitos estados dispensaram: o contador sabe.',
  },
  parcelamento: {
    pergunta: 'A empresa tem parcelamento do Simples?',
    explica: 'Se tem, a parcela vence no último dia útil de cada mês.',
  },
  consignado: {
    pergunta: 'Alguém da equipe tem empréstimo consignado descontado do salário?',
    explica: 'A parcela vai na guia do FGTS, no mesmo dia.',
  },
  parte_variavel: {
    pergunta: 'Alguém ganha gorjeta, comissão ou hora extra com frequência?',
    explica: 'O 13º é pago pela média, e a diferença é acertada até 10 de janeiro.',
  },
};

/** O que perguntar ao contador antes de cada janela. */
export const PERGUNTAS_DA_JANELA: Partial<Record<Tipo, readonly string[]>> = {
  janela_ibs_cbs: [
    'Para nós, o IBS e a CBS por fora do DAS custam menos de julho a dezembro?',
    'A comida e a bebida sem álcool preparadas na casa entram na alíquota 40% menor?',
    'A gorjeta repassada e a comissão dos apps saem da base, como diz a lei?',
    'Vender para empresas muda a conta?',
  ],
  janela_simples: [
    'Há imposto em aberto, até IPTU e IPVA?',
    'As certidões estão em dia?',
    'Vale escolher o IBS e a CBS por fora no 1º semestre?',
  ],
};
