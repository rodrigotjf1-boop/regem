import { emReais } from './conciliacao';
import { junta, minha } from './padrao-por-foto';
import type { FaltaDoRecorte, ImagensDoCaso, ParaORecorte, RecorteDaLinha } from './recorte-do-caixa';

// RELATÓRIOS › CANCELAMENTOS DE ITENS › CAIXA E CÂMERA (protótipo `mockups/regem-camera-e-foto.html`, OL-1 a OL-8; mig 654): o que o servidor devolve
// (`backend/src/modules/camera-e-foto/caixa.service.ts` e `ligar-o-caixa.service.ts`) e as palavras da tela. As contas vêm prontas de lá. Nenhuma frase
// daqui diz quem estava no turno: o servidor não manda, e a tela não pergunta.

/** A chave de `/modulos/meus`: só o presidente recebe, e sem ela ninguém fica sabendo que a parte existe. */
export const CHAVE_DO_CAIXA = 'caixa_conferido';

export type TipoDoCaso = 'cancela' | 'sangria';
export type SituacaoDoCaso = 'olhar' | 'acompanha' | 'explicado';
export type MotivoDito = 'devolveu' | 'errado' | 'desistiu' | 'outro';
export type ResultadoDaConversa = 'explicado' | 'acompanha';

export interface CasoNaLista {
  id: string;
  versao: number;
  tipo: TipoDoCaso;
  lojaId: string;
  loja: string;
  /** "Caixa 2", ou "caixa do balcão". */
  caixa: string;
  dia: string;
  /** "Sábado, 10/07". */
  quando: string;
  situacao: SituacaoDoCaso;
  quantos: number;
  falta: number;
  /** A soma do que falta, e quantos registros não diziam o valor. */
  centavos: number;
  semValor: number;
  das: string;
  ate: string;
  /** "1 por sábado". */
  comum: string;
  /** Aconteceu de novo num caixa que você já acompanhava. */
  deNovo: boolean;
}
export interface LinhaDoCaso {
  id: string;
  oque: 'venda' | 'item' | 'sangria';
  hora: string;
  numero: number | null;
  nome: string | null;
  centavos: number | null;
  porque: string;
}
/** A linha que o caixa não explica sozinho: é dela que se pede o recorte do balcão. */
export interface LinhaComRecorte extends LinhaDoCaso {
  recorte: RecorteDaLinha;
}
export interface UmCaso extends CasoNaLista {
  faltam: LinhaComRecorte[];
  voce: LinhaComRecorte[];
  doCaixa: LinhaDoCaso[];
  imagens: ImagensDoCaso;
  podeSer: string[];
  conversa: { resultado: ResultadoDaConversa; dia: string; ate: string | null; texto: string | null } | null;
  /** Até quando fica guardado. Nulo: ainda aberto. */
  fica: string | null;
}
export interface LigarOCaixa {
  ligado: boolean;
  aPartirDe: number;
  versao: number;
  ciencia: { pronta: boolean; titulo: string | null; confirmaram: number; de: number; lojas: { nome: string; confirmaram: number; de: number }[] };
  impacto: { pronto: boolean; nome: string | null; em: string | null; url: string | null };
  /** Quantas das duas partes ainda faltam. */
  faltam: number;
  /** Por quantos dias o recorte do caso já explicado fica. */
  guardaRecorteDias: number;
  recorte: ParaORecorte;
  /** "Pedir o recorte quando o caso nasce". Nasce desligado. */
  sozinho: {
    ligado: boolean;
    /** O que falta. Ligado e com falta: está parado, e nada é pedido. */
    falta: { o: FaltaDoRecorte; diz: string }[];
    /** As lojas em que ainda não vale. */
    fora: string[];
    porTurno: number;
    porDia: number;
  };
}
export interface OsTrinta {
  turnos: number;
  registros: number;
  caixa: number;
  voce: number;
  acompanhando: number;
  olhar: number;
}
export interface AbaDoCaixa {
  hoje: string;
  lojas: { id: string; nome: string }[];
  ligar: LigarOCaixa;
  casos: CasoNaLista[];
  trinta: OsTrinta;
}
export interface AjustesDoCaixa extends LigarOCaixa {
  documentos: { id: string; titulo: string }[];
  documentoId: string | null;
  aviso: { titulo: string; texto: string };
}

// ─── As palavras ─────────────────────────────────────────────────────────────

export const DO_CASO: Record<SituacaoDoCaso, { tom: 'aviso' | 'info' | 'ok'; rotulo: string; filtro: string }> = {
  olhar: { tom: 'aviso', rotulo: 'Falta olhar', filtro: 'Falta olhar' },
  acompanha: { tom: 'info', rotulo: 'Acompanhando', filtro: 'Acompanhando' },
  explicado: { tom: 'ok', rotulo: 'Explicado', filtro: 'Explicados' },
};
export const SITUACOES_DO_CASO: readonly SituacaoDoCaso[] = ['olhar', 'acompanha', 'explicado'];

export const MOTIVOS_DITOS: readonly { v: MotivoDito; rotulo: string; ajuda?: string }[] = [
  { v: 'devolveu', rotulo: 'O cliente devolveu', ajuda: 'A loja fez outro ou devolveu o dinheiro.' },
  { v: 'errado', rotulo: 'Foi lançado errado' },
  { v: 'desistiu', rotulo: 'O cliente desistiu' },
  { v: 'outro', rotulo: 'Outro motivo' },
];
/** O tipo da sangria não é um cliente que devolveu: só o que cabe nela. */
export const motivosDe = (tipo: TipoDoCaso) => (tipo === 'sangria' ? MOTIVOS_DITOS.filter((m) => m.v === 'errado' || m.v === 'outro') : MOTIVOS_DITOS);
export const COMO_FICOU: readonly { v: ResultadoDaConversa; rotulo: string; ajuda: string }[] = [
  { v: 'explicado', rotulo: 'Ficou explicado', ajuda: 'O caso fecha.' },
  { v: 'acompanha', rotulo: 'Vou acompanhar', ajuda: 'Se acontecer de novo em 30 dias, eu marco aqui.' },
];
/** O que se escreve numa anotação, e o tamanho do aviso à equipe. */
export const LIMITES_DO_CAIXA = { texto: 300, avisoNoMinimo: 80, avisoNoMaximo: 6000 } as const;

const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
export const oQue = (tipo: TipoDoCaso, n: number): string => (tipo === 'cancela' ? plural(n, 'cancelamento', 'cancelamentos') : plural(n, 'sangria sem o tipo', 'sangrias sem o tipo'));

/** O caixa no meio da frase: "caixa 2", e "Frente de loja" como a loja escreveu. */
export const oCaixa = (nome: string): string => (/^caixa(\s|$)/i.test(nome) ? minha(nome) : nome);
export const noCaixa = (nome: string): string => (/^caixa(\s|$)/i.test(nome) ? `no ${minha(nome)}` : `no caixa ${nome}`);
const asHoras = (c: Pick<CasoNaLista, 'das' | 'ate'>): string => (c.das === c.ate ? `às ${c.das}` : `das ${c.das} às ${c.ate}`);
const comMaiuscula = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** O caso fechado não pede imagem nova, e sem tudo pronto o servidor recusa antes de pedir. */
export const podePedirRecorte = (c: Pick<UmCaso, 'situacao' | 'imagens'>): boolean => c.situacao !== 'explicado' && !c.imagens.falta.length;

/** O caso que a conversa fechou não deve mais nada, mesmo sem uma explicação em cada linha. */
export const faltaOlhar = (c: Pick<CasoNaLista, 'situacao' | 'falta'>): number => (c.situacao === 'explicado' ? 0 : c.falta);
/** "R$ 66,80, e 1 sem o valor": o registro antigo não dizia. */
export function oValor(c: Pick<CasoNaLista, 'centavos' | 'semValor' | 'falta'>): string {
  if (c.semValor >= c.falta) return 'Sem o valor gravado';
  return c.semValor ? `${emReais(c.centavos)}, e ${c.semValor} sem o valor` : emReais(c.centavos);
}

/** A linha de "O que pede você". */
export const oQuePede = (c: CasoNaLista): { titulo: string; texto: string } => ({
  titulo: `${oQue(c.tipo, c.falta)}, ${c.loja}`,
  texto: `${c.quando}, ${asHoras(c)}, ${noCaixa(c.caixa)}. ${oValor(c)}.`,
});
/** As células da lista. */
export const naLista = (c: CasoNaLista) => {
  const falta = faltaOlhar(c);
  return {
    titulo: oQue(c.tipo, c.quantos),
    onde: `${c.loja}, ${oCaixa(c.caixa)}`,
    quando: c.quando,
    horas: comMaiuscula(asHoras(c)),
    falta: falta ? `${falta} de ${c.quantos}` : 'Nada',
    valor: falta ? oValor(c) : null,
  };
};
export const textoDoCaso = (c: CasoNaLista): string => `${oQue(c.tipo, c.quantos)} ${c.loja} ${c.caixa}`;
export const NADA_PARA_OLHAR = 'Nada agora.';

export interface FaixaDoCaso {
  tom: 'aviso' | 'info' | 'ok';
  titulo: string;
  texto: string;
}
/** O alto da gaveta. */
export function topoDoCaso(c: UmCaso): FaixaDoCaso {
  if (c.situacao === 'olhar') {
    const [comum, dia] = c.comum.split(' por ');
    const oComum = c.tipo === 'sangria' ? `O comum é dizer o tipo. Este turno teve ${c.quantos} sem ele.` : `O comum de ${dia} é ${minha(comum)}. Este turno teve ${c.quantos}.`;
    return { tom: 'aviso', titulo: `${c.falta} para olhar`, texto: c.deNovo ? `${oComum} Aconteceu de novo num caixa que você acompanha.` : oComum };
  }
  const dito = c.conversa?.texto ? `: "${c.conversa.texto}"` : '.';
  if (c.situacao === 'acompanha') return { tom: 'info', titulo: 'Acompanhando', texto: `Desde ${c.conversa?.dia}, até ${c.conversa?.ate}${dito}` };
  if (c.conversa) return { tom: 'ok', titulo: 'Explicado', texto: `Você falou com a equipe em ${c.conversa.dia}${dito}` };
  if (c.doCaixa.length === c.quantos) return { tom: 'ok', titulo: 'Explicado', texto: c.quantos === 1 ? 'O próprio caixa explica.' : `O próprio caixa explica os ${c.quantos}.` };
  return { tom: 'ok', titulo: 'Explicado', texto: 'Nada falta olhar.' };
}

/** "Pedido 231, R$ 83,40": o que foi, sem dizer quem fez. */
export function comoFoi(l: LinhaDoCaso): string {
  const pedido = l.numero === null ? '' : l.oque === 'item' ? `do pedido ${l.numero}` : `pedido ${l.numero}`;
  const oque = l.oque === 'item' ? [l.nome ?? 'Um item', pedido].filter(Boolean).join(', ') : l.oque === 'sangria' ? 'Sangria' : pedido || 'Pedido sem número';
  return comMaiuscula(`${oque}, ${l.centavos === null ? 'sem o valor gravado' : emReais(l.centavos)}`);
}
/** Por que ainda falta: o que se procurou no próprio caixa e não se achou. */
export const O_QUE_FALTA: Record<LinhaDoCaso['oque'], string> = {
  venda: 'Nenhum pedido igual depois.',
  item: 'Não passou para outra comanda.',
  sangria: 'Ninguém disse o tipo.',
};
/** O título das linhas sem explicação: na conversa que fechou o caso, elas ficaram explicadas ali. */
export const tituloDoQueFalta = (c: Pick<UmCaso, 'situacao'>): string => (c.situacao === 'explicado' ? 'Explicado na conversa' : 'Falta explicar');
export const ondeVer = (c: Pick<CasoNaLista, 'quando' | 'caixa'>): string => `Lá, procure ${minha(c.quando)}, ${noCaixa(c.caixa)}.`;
export const guardado = (c: Pick<UmCaso, 'fica'>): string => (c.fica ? `Fica guardado até ${c.fica}. Depois, só a contagem do mês.` : 'Fica aqui até você fechar, no máximo por 90 dias.');

/** O que dá para fazer: o caso fechado só se lê. */
export const oQueDaParaAnotar = (c: Pick<UmCaso, 'situacao' | 'falta'>): { explicar: boolean; conversar: boolean } => ({
  explicar: c.situacao !== 'explicado' && c.falta > 0,
  conversar: c.situacao === 'olhar',
});
export const depoisDeExplicar = (c: Pick<CasoNaLista, 'situacao' | 'falta'>): string => (faltaOlhar(c) ? `Anotado. ${c.falta === 1 ? 'Falta' : 'Faltam'} olhar ${c.falta} neste turno.` : 'Anotado. Nada mais falta olhar neste turno.');

export const nosTrinta = (t: OsTrinta): string => (t.turnos ? `${plural(t.turnos, 'turno fugiu', 'turnos fugiram')} do comum, com ${plural(t.registros, 'registro', 'registros')}:` : 'Nenhum turno fugiu do comum.');
export const partesDosTrinta = (t: OsTrinta): { rotulo: string; detalhe?: string; quantos: number; parte: number; ruim?: boolean }[] =>
  [
    { rotulo: 'O caixa explicou', detalhe: 'Refeito, mesa, reclamação', quantos: t.caixa },
    { rotulo: 'Você explicou', quantos: t.voce },
    { rotulo: 'Acompanhando', quantos: t.acompanhando },
    { rotulo: 'Falta olhar', quantos: t.olhar, ruim: t.olhar > 0 },
  ].map((p) => ({ ...p, parte: t.registros ? (p.quantos / t.registros) * 100 : 0 }));

// ─── Antes de ligar ──────────────────────────────────────────────────────────

const diaDe = (iso: string): string => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
export const leram = (c: { confirmaram: number; de: number }): string => `${c.confirmaram} de ${plural(c.de, 'pessoa leu', 'pessoas leram')} o aviso`;
export function comoEstaACiencia(c: LigarOCaixa['ciencia']): string {
  if (!c.titulo) return 'Diga à equipe o que é olhado, antes de começar.';
  return c.de ? `${leram(c)}.` : 'O aviso está publicado. Não há mais ninguém na equipe.';
}
/** Onde a equipe lê o aviso, e o botão em que cada pessoa toca. */
export const ondeSeLe = (titulo: string): string => `Cada pessoa abre "${titulo}" em Checklist & registros e toca em "Dar ciência".`;
export const porLoja = (c: LigarOCaixa['ciencia']): string | null => (c.lojas.length > 1 && !c.pronta ? `${c.lojas.map((l) => `${l.nome}: ${l.confirmaram} de ${l.de}`).join('. ')}.` : null);
export const comoEstaOImpacto = (i: LigarOCaixa['impacto']): string => (i.pronto && i.em ? `Guardado em ${diaDe(i.em)}: ${i.nome}.` : 'O papel que a lei de dados pede antes de olhar o trabalho da equipe.');
export const quandoAbre = (faltam: number): string => (faltam ? `O botão abre quando as 2 partes estiverem prontas. ${faltam === 1 ? 'Falta 1' : `Faltam ${faltam}`}.` : 'As 2 partes estão prontas.');
/** Ligada, e alguém entrou depois: a tela conta, sem dizer quem. */
export function quemEntrouDepois(l: LigarOCaixa): string | null {
  if (!l.ligado || l.ciencia.pronta) return null;
  if (!l.ciencia.titulo) return 'O aviso à equipe saiu do ar. Publique outro.';
  const faltam = l.ciencia.de - l.ciencia.confirmaram;
  return `${plural(faltam, 'pessoa ainda não leu', 'pessoas ainda não leram')} o aviso à equipe.`;
}
/** O que o relatório de impacto precisa dizer, no mínimo (LGPD, artigo 38, parágrafo único). */
export const O_RELATORIO_DIZ: readonly string[] = [
  'Que dados são olhados: a hora, o número do pedido, o valor, o que o próprio caixa explica e a imagem da área do caixa, quando o presidente pede ou, se a empresa ligar isso, quando o caso nasce.',
  'De onde eles vêm e como ficam protegidos: do caixa e da câmera da loja, com o rosto de todos apagado antes de a imagem sair, e só o presidente vê.',
  'Que cuidados a loja toma: ninguém é apontado nem reconhecido, a equipe é ouvida antes, e cada caso fica no máximo 90 dias, com a imagem junto.',
];

// ─── Os ajustes ──────────────────────────────────────────────────────────────

export const A_PARTIR_DE: readonly number[] = [3, 4, 5, 6];
/** "Guardar o recorte por", em dias. */
export const GUARDAS_DO_RECORTE: readonly number[] = [15, 30, 60];
export type ValoresDoCaixa = Pick<AjustesDoCaixa, 'ligado' | 'aPartirDe' | 'guardaRecorteDias'> & { pedeSozinho: boolean };
/** A lista de escolhas trabalha com texto. */
export const ajustesDoCaixaNaTela = (a: Omit<ValoresDoCaixa, 'pedeSozinho'> & { sozinho: { ligado: boolean } }): Record<string, string | boolean> => ({
  ligado: a.ligado, aPartirDe: String(a.aPartirDe), pedeSozinho: a.sozinho.ligado, guardaRecorteDias: String(a.guardaRecorteDias),
});
/** "Pedir o recorte quando o caso nasce": o teto, as lojas em que ainda não vale, e por que está parado ou não liga. */
export function doQueNasceSozinho({ ligado, falta, fora, porTurno, porDia }: LigarOCaixa['sozinho']): { ajuda: string; travado: string | null } {
  const oQueFalta = falta.map((f) => f.diz).join(' ');
  return {
    ajuda: [
      `Só do que o caixa não explica. Até ${porTurno} por turno, os de maior valor, e ${porDia} por dia em cada loja. Os outros, você pede.`,
      ...(ligado ? [] : ['O relatório de impacto da empresa precisa contar disto.']),
      ...(fora.length ? [`Ainda não vale em ${junta(fora)}.`] : []),
      ...(ligado && falta.length ? [`Parado agora. ${oQueFalta}`] : []),
    ].join(' '),
    travado: !ligado && falta.length ? `Ainda não dá para ligar. ${oQueFalta}` : null,
  };
}
/** Só o que mudou vai à porta (V16). */
export const corpoDosAjustesDoCaixa = (valores: Record<string, unknown>, mudaram: readonly string[]): Partial<ValoresDoCaixa> => ({
  ...(mudaram.includes('ligado') ? { ligado: valores.ligado === true } : {}),
  ...(mudaram.includes('pedeSozinho') ? { pedeSozinho: valores.pedeSozinho === true } : {}),
  ...(mudaram.includes('aPartirDe') ? { aPartirDe: Number(valores.aPartirDe) } : {}),
  ...(mudaram.includes('guardaRecorteDias') ? { guardaRecorteDias: Number(valores.guardaRecorteDias) } : {}),
});
