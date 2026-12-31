// O PAPEL AVULSO (mig 642): um papel que vai ao escritório fora do pacote do mês, pela mesma página `/k/` e com o mesmo código. Funções puras: o que pode ir, quem recebe,
// o texto limpo e o que a página mostra. Quem manda, abre e para é `pacote-avulso.service.ts`. Desde a mig 644 ele pode levar um arquivo e ir ao advogado da empresa.
//
//  • Quem manda diz o que é, de que caso, o título, o texto já pronto, para quem e até quando. Daqui para dentro ninguém sabe do que o papel fala.
//  • Antes do código, nem o e-mail nem a página dizem o assunto: só de que loja veio e até quando resolver.
import { semMarcas } from '../../common/texto-de-fora';
import { linkFechado, type DoLinkFechado, type EstadoDoLink, type LinkFechado } from './pacote.pagina';
import type { Topo } from './pacote.mandado';
import type { Cuida, Lado } from './pacote.partes';
import { situacaoDoLink } from './pacote.recebimento';
import { diaEscrito, nomes, quandoFoi, soONome } from './pacote.textos';

/** O que pode ir, e quem no escritório cuida daquilo. Papel novo entra aqui: a tabela confere só a forma do nome. */
export const PAPEIS = {
  acidente: { lado: 'folha' },
  /** A pasta para responder a um fiscal: a do trabalho é de quem cuida da folha; as outras, da parte fiscal. */
  fiscalizacao_trabalho: { lado: 'folha' }, fiscalizacao: { lado: 'fiscal' },
  /** A pasta de um contrato da loja (mig 660). Vai só ao advogado da empresa. */
  contrato: { lado: 'fiscal' },
} as const satisfies Record<string, { lado: Lado }>;
export type QuePapel = keyof typeof PAPEIS;
/** O papel que este código não conhece não vai a ninguém. */
export const cuidaDoPapel = (cuida: Cuida, que: string): boolean => Object.prototype.hasOwnProperty.call(PAPEIS, que) && (cuida === 'tudo' || cuida === PAPEIS[que as QuePapel].lado);

// ─── O que vai escrito ──────────────────────────────────────────────────────────────────────────

/** Fica cifrado em `pacote_avulso.conteudo`. */
export type Conteudo = { titulo: string; texto: string };
export const LETRAS = { titulo: 120, texto: 6000 } as const;

/** Como a pessoa escreveu, linha a linha, sem o que não se vê e sem buraco no meio. Quem confere se ficou alguma coisa é quem manda. */
export const linhasDoPapel = (texto: unknown): string =>
  String(texto ?? '').split(/\r?\n/).map((l) => semMarcas(l, LETRAS.texto)).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, LETRAS.texto).trimEnd();
export const conteudoLimpo = (c: Conteudo): Conteudo => ({ titulo: semMarcas(c.titulo, LETRAS.titulo), texto: linhasDoPapel(c.texto) });

// ─── Quem recebe ────────────────────────────────────────────────────────────────────────────────

/** Onde o presidente escolhe quem recebe. */
export const QUEM_RECEBE = { texto: 'Financeiro › Pacote do contador › Ajustes', rota: '/financeiro?pacote=ajustes' } as const;
export const SEM_O_PACOTE = 'O envio ao contador pelo Regem ainda não está ligado.';
const NO_LADO: Readonly<Record<Lado, string>> = { folha: 'da folha', fiscal: 'da parte fiscal' };
/** `cuidam`: os que cuidam deste lado e ainda não confirmaram o contato. */
export const semQuemRecebaOPapel = (que: QuePapel, naLista: number, cuidam: readonly string[]): string => {
  if (cuidam.length) return `${nomes(cuidam.map(soONome))} ainda não ${cuidam.length === 1 ? 'confirmou' : 'confirmaram'} o contato. O papel vai quando os dois códigos forem digitados.`;
  return naLista ? `Ninguém da lista cuida ${NO_LADO[PAPEIS[que].lado]} no escritório do contador.` : 'Falta escolher quem recebe no escritório do contador.';
};

/** O escritório do contador, com as pessoas da lista do pacote, ou o advogado da empresa, que é um só e não está nela. */
export type Destino = 'escritorio' | 'advogado';
/** Onde o contato do advogado se escreve. */
export const ONDE_FICA_O_ADVOGADO = { texto: 'Vencimentos › Caixas do governo › Ajustes', rota: '/vencimentos?parte=caixas' } as const;
/** O link vai por e-mail, e o código que o abre, pelo WhatsApp: sem um dos dois, ele não abriria. */
export const oQueFaltaDoAdvogado = (a: { email: string | null; whatsapp: string | null } | null): string | null => {
  if (!a) return 'Falta o contato do advogado.';
  if (a.email && a.whatsapp) return null;
  return `Falta ${a.email ? 'o WhatsApp' : a.whatsapp ? 'o e-mail' : 'o e-mail e o WhatsApp'} do advogado. O link vai por e-mail, e o código que o abre, pelo WhatsApp.`;
};

// ─── A página ───────────────────────────────────────────────────────────────────────────────────

/** Por que o link parou: cinco códigos errados, outro no lugar dele, ou a loja cancelou o papel. */
export type PorQueParouOPapel = 'erros' | 'outro' | 'desfeito';
/** `desfeito`: a loja cancelou. Não há outro para pedir. */
export type EstadoDoPapel = EstadoDoLink | 'desfeito';
export type PapelFechado = Omit<LinkFechado, 'estado'> & { estado: EstadoDoPapel };
export type ArquivoNaPagina = { id: string; nome: string; bytes: number };
export type PapelNaPagina = {
  empresa: string;
  topo: string;
  valeAte: string;
  /** O prazo de resolver e, depois do toque, a confirmação. */
  faixas: Topo[];
  titulo: string;
  /** Com as quebras de linha de quem escreveu. */
  texto: string;
  /** O que foi junto, para baixar. Nulo: só o texto. */
  arquivo: ArquivoNaPagina | null;
  /** "Mandado por Marina Alves em quarta, 24/02, às 09:12." */
  mandado: string;
  /** `rotulo`: o do botão. Nulo: já confirmou. */
  recibo: { rotulo: 'Recebi' | null; confirmouEm: string | null };
};

const topoDoPapel = (nome: string, valeAte: string | null, hoje: string): string => `Um papel para ${nome}${valeAte ? ` · vale até ${diaEscrito(valeAte, hoje)}` : ''}`;

export function papelFechado({ parado, venceu, aberturas, ...d }: Omit<DoLinkFechado, 'situacao'> & { parado: PorQueParouOPapel | null; venceu: boolean; aberturas: number }): PapelFechado {
  if (parado !== 'desfeito') return linkFechado({ ...d, situacao: situacaoDoLink({ parado, venceu, aberturas }) }, (valeAte) => topoDoPapel(d.nome, valeAte, d.hoje));
  return {
    estado: 'desfeito', empresa: d.empresa, topo: topoDoPapel(d.nome, null, d.hoje), titulo: 'A loja cancelou este papel',
    texto: 'Ele não vale mais. Se você já tinha feito alguma coisa com ele, fale com a loja pelo telefone que você já tem.', final: null, outro: { pode: false, feito: false },
  };
}

export type ParaOPapelAberto = Conteudo & {
  empresa: string; nome: string; valeAte: string; ate: string | null; hoje: string; mandadoPor: string | null; mandadoEm: Date; recebidoEm: Date | null; arquivo: ArquivoNaPagina | null;
};
export function papelNaPagina(d: ParaOPapelAberto): PapelNaPagina {
  return {
    empresa: d.empresa, topo: topoDoPapel(d.nome, d.valeAte, d.hoje), valeAte: d.valeAte, titulo: d.titulo, texto: d.texto, arquivo: d.arquivo,
    mandado: `Mandado${d.mandadoPor ? ` por ${d.mandadoPor}` : ''} em ${quandoFoi(d.mandadoEm, d.hoje)}.`,
    faixas: [
      ...(d.ate ? [prazoNaPagina(d.ate, d.hoje)] : []),
      ...(d.recebidoEm ? [{ tom: 'ok' as const, titulo: 'Você confirmou o recebimento', texto: `Em ${quandoFoi(d.recebidoEm, d.hoje)}. A loja já sabe.` }] : []),
    ],
    recibo: { rotulo: d.recebidoEm ? null : 'Recebi', confirmouEm: d.recebidoEm?.toISOString() ?? null },
  };
}
const prazoNaPagina = (ate: string, hoje: string): Topo => {
  if (ate < hoje) return { tom: 'aviso', titulo: `O prazo era ${diaEscrito(ate, hoje)}`, texto: null };
  return { tom: 'aviso', titulo: ate === hoje ? 'Precisa ser resolvido hoje' : `Precisa ser resolvido até ${diaEscrito(ate, hoje)}`, texto: null };
};
