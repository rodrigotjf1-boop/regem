// O REGISTRO DO MÊS (fase RC4; protótipo `mockups/regem-avaliacoes-e-clientes.html`; mig 662): o que o servidor devolve
// (`backend/src/modules/avaliacoes-resposta/registro`) e o que só arruma o texto na tela. A lista não tem o nome, o telefone nem o que o cliente
// escreveu: o assunto sai de uma lista fixa do servidor, e a que a equipe anota é conferida lá.
import type { TomDoTopo } from './avaliacoes';
import { diaCurto, type Tom } from './prazos-pessoas';

export type LugarDoRegistro = 'regem' | 'ifood' | '99food' | 'google' | LugarDaAnotada;
export type LugarDaAnotada = 'reclame_aqui' | 'consumidor' | 'balcao' | 'telefone' | 'outro';
/** De onde a linha abre. A `guardada` não abre: dela só ficou a linha. */
export type TipoDaLinha = 'problema' | 'avaliacao' | 'atendimento' | 'anotada' | 'guardada';
export type QueMes = 'este' | 'anterior';

export interface LinhaDoRegistro {
  tipo: TipoDaLinha;
  id: string;
  lugar: LugarDoRegistro;
  lugarNome: string;
  lojaId: string | null;
  loja: string | null;
  dia: string;
  hora: string;
  assunto: string;
  feito: string;
  /** O dia em que ficou resolvida. Nulo: aberta. */
  resolvida: string | null;
}
export interface TelaDoRegistro {
  hoje: string;
  /** "2027-01" e "janeiro de 2027". */
  mes: string;
  mesDito: string;
  corrente: boolean;
  /** O dia mais antigo que se anota. */
  anotaDesde: string;
  lojas: { id: string; nome: string }[];
  todasAsLojas: boolean;
  letras: { min: number; oQue: number; feito: number };
  faixa: { tom: TomDoTopo; titulo: string; texto: string };
  numeros: { total: number; abertas: number; resolvidas: number; demora: string; demoraDita: string };
  outros: { lugar: string; titulo: string; texto: string; tom: Tom }[];
  lugares: { lugar: LugarDoRegistro; nome: string }[];
  contagem: { todas: number; aberta: number; resolvida: number };
  total: number;
  itens: LinhaDoRegistro[];
  mais: boolean;
}
export interface Anotada {
  id: string;
  lugar: LugarDaAnotada;
  lugarNome: string;
  lojaId: string;
  loja: string | null;
  dia: string;
  hora: string;
  oQue: string;
  feito: string | null;
  resolvida: string | null;
  por: string | null;
  anotadaDia: string;
  mudadaPor: string | null;
  mudadaDia: string | null;
  versao: number;
}
export interface ParaAnotar {
  lugar: LugarDaAnotada;
  dia: string;
  hora: string;
  oQue: string;
  feito: string;
  resolvida: string;
}

export type FiltrosDoRegistro = { mes: QueMes; sit: '' | 'aberta' | 'resolvida'; lugar: '' | LugarDoRegistro; busca: string };
export const SEM_FILTRO: FiltrosDoRegistro = { mes: 'este', sit: '', lugar: '', busca: '' };
/** Este mês é o de sempre: só o anterior vai no endereço. */
export const naConsulta = (f: FiltrosDoRegistro): Record<string, string> => ({ mes: f.mes === 'este' ? '' : f.mes, sit: f.sit, lugar: f.lugar, busca: f.busca });
export const SITUACOES: readonly { sit: 'aberta' | 'resolvida'; rotulo: string }[] = [
  { sit: 'aberta', rotulo: 'Abertas' },
  { sit: 'resolvida', rotulo: 'Resolvidas' },
];
export const LUGARES_DA_ANOTADA: readonly { v: LugarDaAnotada; rotulo: string }[] = [
  { v: 'reclame_aqui', rotulo: 'Reclame Aqui' },
  { v: 'consumidor', rotulo: 'consumidor.gov.br' },
  { v: 'balcao', rotulo: 'Balcão' },
  { v: 'telefone', rotulo: 'Telefone' },
  { v: 'outro', rotulo: 'Outro lugar' },
];

/** Um dia do mês anterior ao deste dia. */
export function mesAntes(dia: string): string {
  const [ano, mes] = dia.split('-').map(Number);
  return mes === 1 ? `${ano - 1}-12-01` : `${ano}-${String(mes - 1).padStart(2, '0')}-01`;
}
export const quandoChegou = (x: { dia: string; hora: string }): string => `${diaCurto(x.dia)} às ${x.hora}`;
/** Para quem não vê a linha. No mesmo dia há duas com o mesmo assunto: o lugar e a hora dizem qual. */
export const nomeDaLinha = (x: Pick<LinhaDoRegistro, 'assunto' | 'lugarNome' | 'dia' | 'hora'>): string => `${x.assunto}, ${x.lugarNome}, ${quandoChegou(x)}`;
export const ondeEQuando = (t: Pick<TelaDoRegistro, 'todasAsLojas' | 'lojas' | 'mesDito' | 'corrente'>): string =>
  [t.todasAsLojas ? 'Todas as lojas' : t.lojas[0]?.nome, `${t.mesDito}${t.corrente ? ', até hoje' : ''}`].filter(Boolean).join(' · ');

export interface AnotacaoAberta extends ParaAnotar {
  lojaId: string;
  /** "Já foi resolvida": sem ela, o dia não vai. */
  pronta: boolean;
}
/** O que o servidor vai conferir de novo, dito antes do toque. Vazio: dá para guardar. */
export function faltaNaAnotacao(a: AnotacaoAberta, t: Pick<TelaDoRegistro, 'hoje' | 'anotaDesde' | 'letras'>): { onde: keyof AnotacaoAberta; diz: string } | null {
  const letras = (s: string) => Array.from(s.trim()).length;
  if (!a.lojaId) return { onde: 'lojaId', diz: 'Escolha a loja.' };
  if (!a.dia || a.dia < t.anotaDesde || a.dia > t.hoje) return { onde: 'dia', diz: `Escolha um dia de ${diaCurto(t.anotaDesde)} a ${diaCurto(t.hoje)}.` };
  if (!/^\d{2}:\d{2}$/.test(a.hora)) return { onde: 'dia', diz: 'Diga a hora em que ela chegou.' };
  if (letras(a.oQue) < t.letras.min) return { onde: 'oQue', diz: 'Conte o que aconteceu, em poucas palavras.' };
  if (letras(a.feito) ? letras(a.feito) < t.letras.min : a.pronta) return { onde: 'feito', diz: a.pronta ? 'Para marcar como resolvida, conte o que foi feito.' : 'Conte o que a loja fez, em poucas palavras.' };
  if (a.pronta && (!a.resolvida || a.resolvida < a.dia || a.resolvida > t.hoje)) return { onde: 'resolvida', diz: 'Escolha um dia entre o dia em que ela chegou e hoje.' };
  return null;
}
export const corpoDaAnotacao = (a: AnotacaoAberta): ParaAnotar => ({ lugar: a.lugar, dia: a.dia, hora: a.hora, oQue: a.oQue.trim(), feito: a.feito.trim(), resolvida: a.pronta ? a.resolvida : '' });
