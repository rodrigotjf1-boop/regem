// Console da distribuição → aba "Regras por cidade" (protótipo `mockups/regem-vencimentos.html`, aprovado em 21/12/2026, fase
// V3; mig 605): os tipos que o servidor devolve e as peças pequenas que a lista e as gavetas dividem. Os botões, os campos e
// os selos são os mesmos da aba "Vigia de código".

import { Selo, plural } from '../vigia-codigo/comum';

export type SituacaoDaRegra = 'conferida' | 'conferir_de_novo' | 'a_confirmar';
export type FiltroDaRegra = 'todas' | SituacaoDaRegra;
export type Abrangencia = 'brasil' | 'estado' | 'cidade';
export type TipoDePrazo = 'meses' | 'dia_fixo' | 'ultimo_dia_util' | 'sem_validade' | 'texto';

export type RegraNoConsole = {
  id: string;
  tipo: string;
  papel: string;
  /** O telefone de um órgão da cidade: o "prazo" é o número, a "norma" é a página de onde ele saiu, e não há folga. */
  contato?: true;
  /** Uma regra do salão: o "prazo" é a frase que a loja lê em Checklist & registros › Salão, e não há papel com data. */
  salao?: true;
  /** O limite do vale: a leitura vale só no dia em que alguém da DMS a fez, porque a loja escreve à operadora com base nela. */
  doDia?: true;
  /** Só na do dia: quantas empresas abriram a mensagem e esperam a leitura. */
  esperam?: number;
  onde: string;
  abrangencia: Abrangencia;
  uf: string | null;
  codigoMunicipio: number | null;
  municipio: string | null;
  prazo: string;
  prazoTipo: TipoDePrazo;
  prazoMeses: number | null;
  prazoDia: number | null;
  prazoMes: number | null;
  prazoTexto: string | null;
  folgaDias: number | null;
  folgaDoTipo: number | null;
  norma: string;
  normaUrl: string | null;
  observacao: string | null;
  conferidaEm: string | null;
  conferidaPorNome: string | null;
  situacao: SituacaoDaRegra;
  ativa: boolean;
  naConta: boolean;
  valeAte: string | null;
  versao: number;
};

export type RegraAberta = RegraNoConsole & { historico: { frase: string; quem: string | null; em: string }[] };

export type OpcoesDaRegra = {
  tipos: { tipo: string; nome: string; folga: number; contato?: true }[];
  ufs: { uf: string; nome: string; codigo: number }[];
};

export type PainelDasRegras = {
  semMigration: boolean;
  hoje: string;
  itens: RegraNoConsole[];
  total: number;
  contagens: Record<FiltroDaRegra, number>;
  opcoes: OpcoesDaRegra;
};

export const SITUACOES: [FiltroDaRegra, string][] = [
  ['todas', 'Todas'],
  ['conferida', 'Conferidas'],
  ['conferir_de_novo', 'Conferir de novo'],
  ['a_confirmar', 'A confirmar'],
];

export const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export const PRAZOS: [TipoDePrazo, string][] = [
  ['meses', 'A cada tantos meses'],
  ['dia_fixo', 'Um dia fixo do ano'],
  ['ultimo_dia_util', 'O último dia útil de um mês'],
  ['sem_validade', 'Sem validade'],
  ['texto', 'Só em palavras (não dá para calcular)'],
];

const TOM: Record<SituacaoDaRegra, 'ok' | 'warn' | 'neutro'> = { conferida: 'ok', conferir_de_novo: 'warn', a_confirmar: 'neutro' };
const ROTULO: Record<SituacaoDaRegra, string> = { conferida: 'Conferida', conferir_de_novo: 'Conferir de novo', a_confirmar: 'A confirmar' };

/** A regra desligada não tem situação: só diz que está desligada (ela aparece apenas em "Todas"). */
export function SeloDaRegra({ r }: { r: RegraNoConsole }) {
  return r.ativa ? <Selo tom={TOM[r.situacao] ?? 'neutro'}>{ROTULO[r.situacao] ?? r.situacao}</Selo> : <Selo tom="neutro">Desligada</Selo>;
}

/** "2026-12-21" → "21/12/2026", sem passar por Date (que puxaria o fuso e podia voltar um dia). */
export const dataBr = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');

export const folgaNaLista = (r: RegraNoConsole) => (r.folgaDias ? plural(r.folgaDias, 'dia', 'dias') : '—');

/** "3 empresas esperam a leitura de hoje"; nulo quando ninguém espera. */
export const quemEspera = (r: RegraNoConsole): string | null => (r.esperam ? `${plural(r.esperam, 'empresa espera', 'empresas esperam')} a leitura de hoje` : null);

/** A folga na gaveta: a da regra, ou a que o papel já traz quando a regra não diz outra. */
export function folgaNaGaveta(r: RegraNoConsole): string {
  if (r.folgaDias) return `${plural(r.folgaDias, 'dia', 'dias')} antes`;
  if (r.folgaDias === 0 || r.prazoTipo === 'sem_validade' || !r.folgaDoTipo) return 'Nenhuma';
  return `A do papel: ${plural(r.folgaDoTipo, 'dia', 'dias')} antes`;
}

/** O que a regra faz na loja, como ela está agora. */
export function oQueMudaParaAsLojas(r: RegraNoConsole): string {
  if (r.contato) {
    const semEle = 'No caso de quem passou mal, a loja lê que o Regem ainda não tem este telefone e que ele está no site da prefeitura.';
    if (!r.ativa) return `Está desligado. ${semEle}`;
    if (r.situacao === 'a_confirmar') return `Ainda não aparece para as lojas. ${semEle}`;
    if (r.situacao === 'conferir_de_novo') return r.naConta ? `Continua aparecendo até ${dataBr(r.valeAte)}. Sem conferência até lá, sai da tela das lojas.` : `Saiu da tela das lojas: valeu até ${dataBr(r.valeAte)}. ${semEle}`;
    return 'As lojas deste lugar veem o telefone no caso de quem passou mal. Quem liga é a loja.';
  }
  if (r.doDia) {
    if (!r.ativa) return 'Está desligada. As lojas não comparam o vale com limite nenhum, e nenhuma mensagem à operadora sai.';
    if (r.situacao === 'a_confirmar') return 'Ninguém leu ainda: as lojas veem o que a operadora cobrou, sem comparar, e a mensagem à operadora espera.';
    if (r.situacao === 'conferir_de_novo') return `As lojas comparam o vale com este limite e leem que ele foi lido em ${dataBr(r.conferidaEm)}. A mensagem à operadora só sai depois de alguém ler de novo hoje.`;
    return 'As lojas comparam o vale com este limite, e hoje a mensagem à operadora pode sair. Amanhã, ela espera outra leitura.';
  }
  if (r.salao) {
    const conferindo = 'as lojas deste lugar leem "a DMS está conferindo" no Salão, sem aviso e sem contar como falta.';
    if (!r.ativa) return 'Está desligada. As lojas usam a regra mais geral que existir (estado ou Brasil) ou, sem ela, nada aparece sobre isto no Salão.';
    if (r.situacao === 'a_confirmar') return `Ainda não vale: ${conferindo}`;
    // Aqui não há os 30 dias a mais das regras de prazo: passou de 180 dias, a loja já não lê a regra como certa.
    if (r.situacao === 'conferir_de_novo') return `Passou de 180 dias sem ninguém conferir: ${conferindo}`;
    return 'As lojas deste lugar leem esta frase em Checklist & registros › Salão, com a norma e o dia da conferência.';
  }
  if (!r.ativa) return 'Está desligada e não entra em conta nenhuma. As lojas usam a regra mais geral que existir (estado ou Brasil) ou, sem ela, a data escrita no papel.';
  if (r.situacao === 'a_confirmar') return 'Esta regra ainda não entra em conta nenhuma. As lojas usam a data escrita no papel.';
  if (r.situacao === 'conferir_de_novo') {
    return r.naConta
      ? `Continua valendo até ${dataBr(r.valeAte)}. Sem conferência até lá, as lojas passam a usar a data escrita no papel.`
      : `Saiu da conta: valeu até ${dataBr(r.valeAte)}. As lojas usam a data escrita no papel até alguém conferir a norma.`;
  }
  return 'Entra na conta das lojas deste lugar: elas veem este prazo, a norma e a folga sugerida. A data e a folga que a loja já guardou não mudam sozinhas.';
}
