import { somarDias } from '../../common/data';

// VENCIMENTOS — as regras puras da fase V1 (protótipo `mockups/regem-vencimentos.html`, versão 1 aprovada pelo dono em
// 21/12/2026 com as recomendadas, VD-1 a VD-9). Sem banco aqui: o serviço, a rota e o aviso do Mister leem daqui.
//
// Cada papel tem DUAS datas: a do papel (o vencimento) e o último dia seguro — o vencimento menos a folga do tipo, o tempo
// que costuma levar para resolver. A folga sai da tabela da DMS abaixo (VD-5) e a loja muda a dela no papel. A regra da
// cidade (fase V3, `modules/vencimento-regras`) só SUGERE a folga e a próxima data: vale a data escrita no papel.

export type Categoria = 'licenca' | 'seguranca' | 'higiene' | 'taxa' | 'contrato_seguro' | 'auto_infracao' | 'socio' | 'saude' | 'outro';

export const CATEGORIAS: readonly Categoria[] = ['licenca', 'seguranca', 'higiene', 'taxa', 'contrato_seguro', 'auto_infracao', 'socio', 'saude', 'outro'];

/** O nome de cada categoria na tela (o filtro "Tipo"). */
export const NOME_DA_CATEGORIA: Record<Categoria, string> = {
  licenca: 'Licença',
  seguranca: 'Segurança',
  higiene: 'Higiene',
  taxa: 'Taxa',
  contrato_seguro: 'Contrato e seguro',
  auto_infracao: 'Auto de infração',
  socio: 'Papel de sócio',
  saude: 'Saúde',
  outro: 'Outro',
};

/**
 * VD-2: contrato, seguro, auto de infração e papel de sócio são só do presidente e do C&O — o gerente NUNCA recebe esses
 * papéis da API (nem a linha, nem a contagem, nem o aviso). O banco também segura (`ck_vencimento_papel_reservado`).
 */
export const CATEGORIAS_RESERVADAS: readonly Categoria[] = ['contrato_seguro', 'auto_infracao', 'socio'];
export const ehReservada = (c: unknown): boolean => (CATEGORIAS_RESERVADAS as readonly string[]).includes(String(c));

/**
 * VD-4: o aviso do último dia seguro destas categorias é OBRIGATÓRIO (não se cala): licença, taxa e segurança contra incêndio. O auto de infração (`auto_infracao`; o
 * protótipo "Quando o fiscal chega" diz que ele sempre avisa) espera o sim do dono: com ele, é um nome a mais nesta lista.
 */
export const CATEGORIAS_DA_LEI: readonly Categoria[] = ['licenca', 'taxa', 'seguranca'];
export const ehDaLei = (c: unknown): boolean => (CATEGORIAS_DA_LEI as readonly string[]).includes(String(c));

export interface TipoDePapel {
  tipo: string;
  /** O nome que o papel ganha ao ser guardado (a loja muda). */
  nome: string;
  categoria: Categoria;
  /** A folga que a DMS sugere, em dias (VD-5). [confirmar] cada uma com quem resolve na prática. */
  folga: number;
  /** O nome em "O que esta loja precisa ter" — só os tipos que entram nessa lista. O prazo ao lado vem da regra da cidade. */
  precisa?: string;
}

/**
 * A tabela da DMS (VD-5). As folgas são as do protótipo, aprovadas como proposta: cada uma [confirmar] com quem resolve —
 * a cidade, o estado e a empresa que presta o serviço mudam o tempo real.
 */
export const TIPOS_DE_PAPEL: readonly TipoDePapel[] = [
  { tipo: 'alvara', nome: 'Alvará de funcionamento', categoria: 'licenca', folga: 60, precisa: 'Alvará de funcionamento' },
  { tipo: 'avcb', nome: 'Licença dos bombeiros (AVCB)', categoria: 'licenca', folga: 90, precisa: 'Licença dos bombeiros' },
  { tipo: 'licenca_sanitaria', nome: 'Licença sanitária', categoria: 'licenca', folga: 60, precisa: 'Licença sanitária' },
  { tipo: 'caixa_dagua', nome: "Limpeza da caixa-d'água", categoria: 'higiene', folga: 15, precisa: "Limpeza da caixa-d'água" },
  { tipo: 'pragas', nome: 'Controle de pragas', categoria: 'higiene', folga: 15, precisa: 'Controle de pragas' },
  { tipo: 'extintores', nome: 'Extintores', categoria: 'seguranca', folga: 30, precisa: 'Extintores' },
  { tipo: 'pmoc', nome: 'Plano do ar-condicionado (PMOC)', categoria: 'higiene', folga: 30, precisa: 'Plano do ar-condicionado (PMOC)' },
  { tipo: 'mesa_calcada', nome: 'Autorização de mesa na calçada', categoria: 'licenca', folga: 30, precisa: 'Autorização de mesa na calçada' },
  { tipo: 'ecad', nome: 'Música na loja (Ecad)', categoria: 'taxa', folga: 15, precisa: 'Música na loja (Ecad)' },
  { tipo: 'coifa', nome: 'Limpeza da coifa e do duto', categoria: 'seguranca', folga: 30 },
  { tipo: 'gas', nome: 'Mangueira e regulador do gás', categoria: 'seguranca', folga: 30 },
  { tipo: 'curso_cozinha', nome: 'Curso do responsável pela cozinha', categoria: 'higiene', folga: 30 },
  { tipo: 'termometro', nome: 'Calibração do termômetro', categoria: 'higiene', folga: 30 },
  { tipo: 'taxa_prefeitura', nome: 'Taxa anual da prefeitura', categoria: 'taxa', folga: 15 },
  { tipo: 'seguro', nome: 'Seguro', categoria: 'contrato_seguro', folga: 30 },
  { tipo: 'aluguel', nome: 'Contrato do aluguel', categoria: 'contrato_seguro', folga: 90 },
  { tipo: 'auto_infracao', nome: 'Auto de infração', categoria: 'auto_infracao', folga: 5 },
  { tipo: 'socio', nome: 'Papel de sócio', categoria: 'socio', folga: 30 },
  { tipo: 'saude', nome: 'Papel de saúde', categoria: 'saude', folga: 15 },
  { tipo: 'outro', nome: 'Outro papel', categoria: 'outro', folga: 30 },
];

/**
 * Os tipos que só o leitor de documentos usa (fase LD1, mig 617; `leitor/leitor.regras.ts`). Ficam fora da tabela de cima de
 * propósito: com o leitor desligado, a gaveta não os oferece, a leitura não os procura e guardar um deles é recusado. A
 * convenção abre como contrato (só presidente e C&O); a conta de luz, água ou gás, como papel comum da loja.
 */
export const TIPOS_DO_LEITOR: readonly TipoDePapel[] = [
  { tipo: 'convencao', nome: 'Convenção coletiva', categoria: 'contrato_seguro', folga: 60 },
  { tipo: 'conta_luz', nome: 'Conta de luz', categoria: 'outro', folga: 3 },
  { tipo: 'conta_agua', nome: 'Conta de água', categoria: 'outro', folga: 3 },
  { tipo: 'conta_gas', nome: 'Conta de gás', categoria: 'outro', folga: 3 },
];
export const ehTipoDoLeitor = (t: unknown): boolean => TIPOS_DO_LEITOR.some((x) => x.tipo === t);

/**
 * Os papéis da saúde e segurança do trabalho (mig 642), fora da tabela de cima pelo mesmo motivo: só com `SAUDE_E_SEGURANCA=1` a gaveta os
 * oferece. A data do programa de riscos é a de Pessoas › Saúde e segurança: lá se diz que ele foi revisto, e o papel novo entra aqui junto.
 */
export const TIPO_DO_PROGRAMA = 'programa_riscos';
export const TIPOS_DA_SAUDE: readonly TipoDePapel[] = [
  { tipo: TIPO_DO_PROGRAMA, nome: 'Programa de riscos', categoria: 'outro', folga: 60 },
  { tipo: 'laudo_moto', nome: 'Laudo do entregador de moto', categoria: 'outro', folga: 30 },
];
export const ehTipoDaSaude = (t: unknown): boolean => TIPOS_DA_SAUDE.some((x) => x.tipo === t);

/** O tipo pelo código — também os do leitor e os da saúde: o papel guardado com a peça ligada continua com o nome e a categoria certos. */
export const tipoDePapel = (t: unknown): TipoDePapel | undefined => [...TIPOS_DE_PAPEL, ...TIPOS_DO_LEITOR, ...TIPOS_DA_SAUDE].find((x) => x.tipo === t);

/** Os tipos de "O que esta loja precisa ter", na ordem do protótipo. */
export const TIPOS_QUE_A_LOJA_PRECISA: readonly TipoDePapel[] = TIPOS_DE_PAPEL.filter((t) => !!t.precisa);

/** Faltam 30 dias ou menos para o último dia seguro: "Chegando". */
export const CHEGANDO_DIAS = 30;
/** A foto ou o PDF do papel: até 10 MB (o mesmo teto da migration, `ck_vencimento_papel_arquivo`). */
export const LIMITE_DO_PAPEL = 10 * 1024 * 1024;
/** VD-7: o papel vencido (substituído ou apagado) fica 5 anos no histórico. */
export const RETENCAO_ANOS = 5;
export const FOLGA_MAX = 365;

/** As situações da lista, na ordem das abas do protótipo. */
export type SituacaoDoPapel = 'vencido' | 'passou' | 'chegando' | 'andamento' | 'faltando' | 'em_dia';
export const SITUACOES: readonly SituacaoDoPapel[] = ['vencido', 'passou', 'chegando', 'andamento', 'faltando', 'em_dia'];

/** O último dia seguro: o vencimento menos a folga (sem vencimento, não há). */
export function diaSeguro(venceEm: string | null | undefined, folga: number): string | null {
  if (!venceEm) return null;
  return somarDias(venceEm, -Math.max(0, Math.min(FOLGA_MAX, Math.trunc(folga) || 0)));
}

/**
 * A situação do papel no dia `hoje` da loja dele. A MESMA regra da consulta da lista (`sqlSituacao` no serviço) — o teste
 * com Postgres compara as duas (V74). Ordem: Faltando; sem vencimento é Em dia (a cidade não dá validade a este papel);
 * "Estou resolvendo" deixa Em andamento (continua contando até o comprovante); a data do papel passou é Vencido; passou do
 * último dia seguro é "Passou do dia seguro"; faltam 30 dias ou menos para ele, Chegando; o resto, Em dia. No próprio
 * último dia seguro, ainda é Chegando (faltam 0 dias).
 */
export function situacaoDoPapel(
  p: { situacao: string; venceEm: string | null; folgaDias: number; emAndamento: boolean },
  hoje: string,
  // A certidão que vale só 30 dias (mig 621) começa a chegar uma semana antes, não um mês. Os papéis daqui não passam nada.
  chegandoDias = CHEGANDO_DIAS,
): SituacaoDoPapel {
  if (p.situacao === 'faltando') return 'faltando';
  if (!p.venceEm) return 'em_dia';
  if (p.emAndamento) return 'andamento';
  if (p.venceEm < hoje) return 'vencido';
  const seguro = diaSeguro(p.venceEm, p.folgaDias)!;
  if (seguro < hoje) return 'passou';
  if (seguro <= somarDias(hoje, chegandoDias)) return 'chegando';
  return 'em_dia';
}

/**
 * O gerente vê este papel? VD-2: só os da loja dele (o chamador confere a loja), nunca os reservados, e nunca o que o
 * presidente marcou "Só presidente e C&O".
 */
export function gerenteVe(p: { categoria: string; quemAbre: string }): boolean {
  return !ehReservada(p.categoria) && p.quemAbre !== 'presidente';
}

/** Quem pode abrir o arquivo, como a gaveta escreve. */
export function quemAbreNaTela(quemAbre: string, loja: string): string {
  return quemAbre === 'presidente' ? 'Só presidente e C&O' : `Presidente, C&O e o gerente da ${loja}`;
}

export type AcaoDaTrilha =
  | 'guardou'
  | 'editou'
  | 'abriu_arquivo'
  | 'estou_resolvendo'
  | 'renovou'
  | 'pediu_manutencao'
  | 'apagou'
  | 'precisa_ter'
  | 'nao_se_aplica'
  | 'guardou_a_marca'
  // O leitor de documentos (fase LD1, mig 617).
  | 'leu_o_papel'
  | 'guardou_suspeito'
  | 'veio_da_loja'
  | 'ganhou_aditivo'
  | 'perdeu_aditivo'
  | 'encerrou'
  | 'reabriu'
  | 'conferiu'
  | 'desconferiu';

/** Como o auto de infração se resolve (mig 617). */
export type ComoEncerrou = 'defesa' | 'multa';
export interface Encerramento {
  como: ComoEncerrou;
  dia: string;
  protocolo: string | null;
}
/** "Defesa entregue em 14/01, protocolo 123". Com `hoje`, o ano só aparece quando é outro. */
export function fraseDoEncerramento(e: Encerramento, hoje?: string): string {
  const dia = hoje && e.dia.slice(0, 4) === hoje.slice(0, 4) ? dataNaTela(e.dia).slice(0, 5) : dataNaTela(e.dia);
  return `${e.como === 'multa' ? 'Multa paga' : 'Defesa entregue'} em ${dia}${e.protocolo ? `, protocolo ${e.protocolo}` : ''}`;
}

/** A frase de cada linha da trilha ("O que aconteceu"). */
export function fraseDaTrilha(acao: string, detalhe: Record<string, any> | null | undefined): string {
  const d = detalhe ?? {};
  switch (acao) {
    case 'guardou':
      return d.comArquivo ? 'Guardou o papel com o arquivo.' : 'Anotou a data, sem o arquivo.';
    case 'guardou_a_marca':
      return d.comArquivo ? 'Guardou o papel que faltava, com o arquivo.' : 'Anotou a data do papel que faltava.';
    case 'editou':
      return Array.isArray(d.campos) && d.campos.length ? `Mudou: ${d.campos.join(', ')}.` : 'Mudou o papel.';
    case 'abriu_arquivo':
      return 'Abriu o arquivo.';
    case 'estou_resolvendo':
      return 'Marcou "Estou resolvendo".';
    case 'renovou':
      return d.venceEm ? `Deu baixa com o comprovante. Vence agora em ${dataNaTela(String(d.venceEm))}.` : 'Deu baixa com o comprovante.';
    case 'pediu_manutencao':
      return 'Abriu o pedido de manutenção ligado a este papel.';
    case 'apagou':
      return 'Apagou o papel.';
    case 'precisa_ter':
      return 'Marcou que a loja precisa ter.';
    case 'nao_se_aplica':
      return 'Marcou que não se aplica a esta loja.';
    case 'leu_o_papel':
      return d.origem === 'pessoa'
        ? 'Preencheu os campos do papel à mão.'
        : `Lido uma vez pela IA da empresa.${d.duasVezes ? ' A data do prazo, duas vezes.' : ''}${Array.isArray(d.mudados) && d.mudados.length ? ` Mudou à mão: ${d.mudados.join(', ')}.` : ''}`;
    case 'guardou_suspeito':
      return 'Guardou como suspeito: sem data e sem conta.';
    case 'veio_da_loja':
      return d.quem ? `Veio da loja: ${d.quem} mandou.` : 'Veio da loja.';
    case 'ganhou_aditivo':
      return d.aditivo ? `Guardou junto o aditivo "${d.aditivo}".` : 'Guardou junto um aditivo.';
    case 'perdeu_aditivo':
      return `Apagou ${d.aditivo ? `o aditivo "${d.aditivo}"` : 'um aditivo'}: voltou a valer o que era antes dele.`;
    case 'encerrou': {
      const semNumero = d.como === 'defesa' && !d.protocolo ? ', sem o número do protocolo' : '';
      return `${fraseDoEncerramento({ como: d.como === 'multa' ? 'multa' : 'defesa', dia: String(d.dia ?? ''), protocolo: d.protocolo ?? null })}${semNumero}.`;
    }
    case 'reabriu':
      return 'Desfez: o auto voltou a pedir atenção.';
    case 'conferiu':
      return `Conferiu ${d.linha ?? 'uma linha'}.`;
    case 'desconferiu':
      return `Voltou a deixar para conferir: ${d.linha ?? 'uma linha'}.`;
    default:
      return 'Registro.';
  }
}

/** "2027-04-18" → "18/04/2027". */
export function dataNaTela(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso;
}
