import { dataNoFuso } from '../../common/data';
import { pessoaNaTela, quandoFoi } from '../contas-a-pagar/contas-na-tela';
import { O_QUE_GRAVA } from './dialogos-da-gaveta';
import { QUE_SE_DESFAZEM, type AcaoDoEvento } from './eventos-dos-prazos';
import { ACOES_DA_GERENCIA, type ChaveDaAcao } from './gaveta-do-prazo';
import type { TipoDePrazo } from './linhas-dos-prazos';
import { NOME_DO_RECADO, type AssuntoDoRecado } from './recados';
import { diaBr, nomes } from './textos';

// O QUE ACONTECEU COM UM PRAZO, nas palavras da tela. O histórico não se apaga: o que alguém desfez continua escrito, e quem desfez também.
// Sem banco e sem relógio. Quem lê do banco já deixou de fora o que este papel não pode ver.

/** De quem é o evento: os tipos da lista, mais a consulta da saída e a convenção, que não são linhas dela. */
export type TipoDoEvento = TipoDePrazo | 'saida' | 'convencao';

export interface EventoGravado {
  id: string;
  tipo: TipoDoEvento;
  chave: string;
  acao: AcaoDoEvento;
  dia: string | null;
  ate: string | null;
  assunto: AssuntoDoRecado | null;
  campos: readonly string[];
  por: string | null;
  nome: string | null;
  perfil: string | null;
  em: string;
  /** Alguém já desfez esta linha. */
  foiDesfeito: boolean;
  /** Esta linha desfaz outra: a que ela desfez. */
  desfez: Pick<EventoGravado, 'tipo' | 'acao' | 'dia' | 'ate' | 'assunto' | 'campos' | 'em'> | null;
}

export interface PassoDoHistorico {
  id: string;
  texto: string;
  /** "você", "Gil Gerente, gerente". */
  quem: string;
  /** "hoje às 09:14". */
  quando: string;
  em: string;
  podeDesfazer: boolean;
}

/** O que cada linha da lista mostra em "o que aconteceu": as férias são três prazos de uma coisa só. */
export function familiaDoHistorico(tipo: TipoDePrazo): TipoDoEvento[] {
  if (tipo === 'ferias' || tipo === 'papel' || tipo === 'pagar') return ['ferias', 'papel', 'pagar'];
  return tipo === 'base' ? ['base', 'convencao'] : [tipo];
}

const FEITO: Partial<Record<TipoDoEvento, string>> = {
  afasta: 'Avisou a contabilidade', pai: 'Cobriu os turnos', piso: 'A contabilidade disse que o salário está certo', base: 'O reajuste está na folha',
  papel: 'Entregou o papel do aviso', pagar: 'Pagou as férias',
};
const DITO: Partial<Record<AcaoDoEvento, string>> = {
  segue: 'Segue até o 90º dia', fica: 'Fica na equipe', normal: 'Já é contrato normal', conta: 'A conta da rescisão chegou', pago: 'Pagou a rescisão',
  comprovante: 'Guardou o comprovante do pagamento', exame: 'O exame de saída foi feito', papeis: 'Entregou os papéis da saída',
  guardou: 'Guardou a convenção', mudou: 'Mudou a convenção', conferiu: 'Conferiu a convenção, campo a campo', confirmou: 'Anotou que a contabilidade confirmou a convenção',
  apagou: 'Tirou a convenção',
};
const NOME_DO_DADO: Record<string, string> = { admissao: 'o dia da admissão', contrato: 'o contrato', salario: 'o salário', ferias: 'as últimas férias' };

function semODia(e: Pick<EventoGravado, 'tipo' | 'acao' | 'dia' | 'ate' | 'assunto' | 'campos'>): string {
  switch (e.acao) {
    case 'feito':
      return FEITO[e.tipo] ?? 'Feito';
    case 'adiado':
      return `Pediu para lembrar em ${diaBr(e.ate!)}`;
    case 'renovou':
      return `Renovou a experiência${e.ate ? ` até ${diaBr(e.ate)}` : ''}`;
    case 'encerra':
      return `Encerra a experiência${e.dia ? ` em ${diaBr(e.dia)}` : ''}`;
    case 'recado':
      return e.assunto ? NOME_DO_RECADO[e.assunto] : 'Mandou o recado à contabilidade';
    case 'combinou':
      return `Combinou as férias${e.dia && e.ate ? ` de ${diaBr(e.dia)} a ${diaBr(e.ate)}` : ''}`;
    case 'dados': {
      const quais = e.campos.map((c) => NOME_DO_DADO[c]).filter(Boolean);
      return quais.length ? `Informou ${nomes(quais, 5)}` : 'Mudou os dados';
    }
    case 'licenca':
      return e.dia ? `${e.campos.includes('certa') ? 'Anotou o dia do nascimento' : 'Anotou a data prevista da licença do pai'}: ${diaBr(e.dia)}` : 'Tirou a data da licença do pai';
    case 'protecao':
      return e.dia ? `Anotou que tem proteção até ${diaBr(e.dia)}` : 'Tirou a data da proteção';
    default:
      return DITO[e.acao] ?? 'Mudou o prazo';
  }
}

/** Estes já dizem o dia na frase, ou o dia deles é outra coisa. */
const JA_DIZEM_O_DIA: readonly AcaoDoEvento[] = ['adiado', 'encerra', 'combinou', 'dados', 'protecao', 'licenca', 'recado'];

export function textoDoEvento(e: Omit<EventoGravado, 'id' | 'chave' | 'por' | 'nome' | 'perfil' | 'foiDesfeito' | 'desfez'> & Pick<EventoGravado, 'desfez'>): string {
  if (e.acao === 'desfeito') return e.desfez ? `Desfez: ${minuscula(semODia(e.desfez))}` : 'Desfez';
  const outroDia = e.dia && !JA_DIZEM_O_DIA.includes(e.acao) && e.dia !== dataNoFuso(new Date(e.em)) ? `, no dia ${diaBr(e.dia)}` : '';
  return `${semODia(e)}${outroDia}`;
}
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

/** O botão da gaveta que fez cada evento. */
const botaoDe = (e: Pick<EventoGravado, 'tipo' | 'acao'>): ChaveDaAcao | null =>
  (Object.keys(O_QUE_GRAVA) as ChaveDaAcao[]).find((k) => {
    const [acao, tipo] = O_QUE_GRAVA[k]!;
    return acao === e.acao && (tipo === null || tipo === e.tipo);
  }) ?? null;

/** Por quantos dias um engano ainda se desfaz, depois que o prazo já andou. */
export const DESFAZ_ATE = 30;

/** O que se desfaz: o que diz como o prazo está, por quem poderia ter feito, enquanto ainda é recente ou é a vez de agora. */
export function podeDesfazer(e: Pick<EventoGravado, 'tipo' | 'acao' | 'chave' | 'em' | 'foiDesfeito'>, quem: { mexe: boolean; ehPresidente: boolean }, chaveDeAgora: string | null, agora: Date): boolean {
  if (!quem.mexe || e.foiDesfeito || !QUE_SE_DESFAZEM.includes(e.acao)) return false;
  const acao = botaoDe(e);
  if (!quem.ehPresidente && !(acao && ACOES_DA_GERENCIA.has(acao))) return false;
  return e.chave === chaveDeAgora || agora.getTime() - new Date(e.em).getTime() <= DESFAZ_ATE * 86_400_000;
}

export const passoDoHistorico = (e: EventoGravado, eu: string, hoje: string, desfaz: boolean): PassoDoHistorico => ({
  id: e.id, texto: textoDoEvento(e), quem: pessoaNaTela({ por: e.por, nome: e.nome, perfil: e.perfil }, eu), quando: quandoFoi(e.em, hoje), em: e.em, podeDesfazer: desfaz,
});
