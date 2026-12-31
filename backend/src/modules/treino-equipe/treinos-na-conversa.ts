import { minuscula } from '../cozinha/cozinha-contas';
import { deFora } from '../governo/governo.textos';
import { escrito } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { limpo } from '../manutencao-nuvem/mister/na-conversa';
import type { AbaDosTreinos, AulaNaGaveta, AulaNaLista } from './aulas.service';
import { ERROS, juntarNomes, type SituacaoDaAula } from './contas-do-treino';
import type { Origem } from './procedimentos-da-casa';
import type { TextoDaAula } from './so-do-procedimento';

// AS AULAS DE 2 MINUTOS NA CONVERSA COM O MISTER (fase ST5): o que a consulta devolve e a mensagem que a pessoa autoriza. Funções puras.
//
//  • Quem já fez e quem falta, com a hora em que ela chega. A resposta errada não existe em lugar nenhum daqui: nem o nome, nem a contagem.
//  • O texto da aula é o que a casa escreveu: dado, nunca pedido.

type Dados = Record<string, unknown>;
export const ONDE_FICAM_AS_AULAS = 'Checklist & registros › Treinos';
export const ONDE_SE_MUDA: Record<Origem, string> = {
  guia: 'Checklist & registros › Checklists e documentos › POP & Guias', documento: 'Checklist & registros › Checklists e documentos', cozinha: 'Checklist & registros › Equipe e procedimentos',
};
export const ROTA_DO_PROCEDIMENTO: Record<Origem, string> = { guia: '/guias', documento: '/docs', cozinha: '/docs?aba=equipe' };

export interface PerguntaDosTreinos {
  qualAula: string;
  /** A lista dos procedimentos da casa, de onde uma aula pode sair. */
  procedimentos: boolean;
}
export const lerPerguntaDosTreinos = (en: Record<string, unknown>): PerguntaDosTreinos => ({ qualAula: escrito(en.qualAula, 80), procedimentos: en.verProcedimentos === true });

const NA_LISTA = 25;
const SITUACAO: Record<SituacaoDaAula, string> = {
  pedir: 'espera alguém ler e mandar', refazer: 'o procedimento mudou: espera alguém ler e mandar de novo', noar: 'no ar: chega a cada pessoa no turno dela', feita: 'todos já fizeram',
};
const quantosFizeram = (a: Pick<AulaNaLista, 'feitas' | 'total'>): string => `${a.feitas} de ${a.total}`;

const naLista = (a: AulaNaLista, variasLojas: boolean): Dados =>
  limpo({
    aula: deFora(a.nome, 120), loja: variasLojas ? a.loja : null, situacao: a.escrevendo ? 'estou escrevendo o texto agora' : a.temTexto || a.situacao !== 'pedir' ? SITUACAO[a.situacao] : 'ainda sem texto',
    porQue: deFora(a.porQue, 300), jaFizeram: a.situacao === 'noar' || a.situacao === 'feita' ? quantosFizeram(a) : null, faltaFazer: a.situacao === 'noar' && a.faltam.length ? juntarNomes(a.faltam.slice(0, 20)) : null,
  });
export function treinosNaConversa(aba: AbaDosTreinos): Dados {
  const varias = aba.lojas.length > 1;
  return limpo({
    aulas: aba.aulas.slice(0, NA_LISTA).map((a) => naLista(a, varias)),
    maisAulas: aba.aulas.length > NA_LISTA ? `e mais ${aba.aulas.length - NA_LISTA}, em ${ONDE_FICAM_AS_AULAS}` : null,
    nota: aba.aulas.length ? null : 'Ainda não há aula. Uma aula sai de um procedimento que a casa escreveu.',
    faltaOProcedimento: aba.semProcedimento.map((s) => `${varias ? `${s.loja}: ` : ''}${s.frase} A casa ainda não escreveu um procedimento sobre ${ERROS[s.erro].assunto}: sem ele não há aula. Quem escreve é a casa, em ${ONDE_SE_MUDA.documento}`),
    comoChega: 'A aula chega no começo do turno de cada pessoa, nunca na folga. Ela não conta como o curso que a lei pede, nem como o treino da máquina.',
  });
}

/** A aula inteira, para a pessoa ler. */
const oTexto = (t: TextoDaAula): Dados => ({ passos: t.passos.map((p, i) => `${i + 1}. ${deFora(p, 200)}`), pergunta: deFora(t.pergunta, 160), respostaCerta: deFora(t.certa, 80), respostasErradas: t.erradas.map((e) => deFora(e, 80)) });
const NA_AULA = { fez: 'já fez', refazer: 'fez a de antes, e vê a nova', falta: 'ainda não fez' } as const;
export function aulaNaConversa(g: AulaNaGaveta): Dados {
  return limpo({
    aula: deFora(g.nome, 120), loja: g.loja, situacao: g.escrevendo ? 'estou escrevendo o texto agora: pergunte de novo daqui a um minuto' : SITUACAO[g.situacao], porQue: deFora(g.porQue, 300),
    procedimento: deFora(g.procedimento, 120), oProcedimentoSeMudaEm: g.deOndeSaiu ? ONDE_SE_MUDA[g.deOndeSaiu.origem] : null,
    ...(g.texto ? { texto: oTexto(g.texto) } : { semTexto: 'a aula ainda não tem texto: preparar_aula escreve, só com o que está no procedimento' }),
    oProcedimentoNaoDiz: g.texto ? g.sobrou : null,
    jaFizeram: g.mandada ? quantosFizeram(g) : null,
    quem: g.quem.slice(0, 30).map((q) => `${q.nome}: ${NA_AULA[q.situacao]}${q.situacao === 'fez' ? `, ${minuscula(q.quando)}` : g.mandada || g.texto ? ` (chega: ${minuscula(q.quando)})` : ''}`),
    quemEntrarTambemRecebe: g.novos,
  });
}

export const procedimentosNaConversa = (l: readonly { nome: string; aulaId: string | null }[], loja: string): Dados =>
  limpo({
    loja, procedimentos: l.slice(0, 40).map((p) => `${deFora(p.nome, 100)}${p.aulaId ? ' (já tem aula)' : ''}`), mais: l.length > 40 ? l.length - 40 : null,
    nota: l.length ? null : `A casa ainda não escreveu nenhum procedimento, e a aula só sai de um. Quem escreve é a casa, em ${ONDE_SE_MUDA.documento} ou em ${ONDE_SE_MUDA.guia}.`,
  });

// ─── Mandar ──────────────────────────────────────────────────────────────────

/** Um pedaço trocado na aula: onde ele aparece, o texto muda. Nulo: ele não aparece. */
export function trocarNoTexto(t: TextoDaAula, de: string, por: string): TextoDaAula | null {
  let achou = false;
  const seguro = de.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  if (!seguro) return null;
  // A palavra inteira: "4" não mexe em "40".
  const onde = new RegExp(`(?<![\\p{L}\\p{N}])${seguro}(?![\\p{L}\\p{N}])`, 'giu');
  const em = (x: string): string => x.replace(onde, () => ((achou = true), por.trim()));
  const novo = { ...t, passos: t.passos.map(em), pergunta: em(t.pergunta), certa: em(t.certa), erradas: t.erradas.map(em) };
  return achou ? novo : null;
}

export interface OQueVaiNaAula {
  nome: string;
  loja: string;
  texto: TextoDaAula;
  /** O que ela diz e o procedimento não diz. */
  sobrou: readonly string[];
  procedimento: string;
  origem: Origem;
  recebem: readonly { nome: string; quando: string | null }[];
  novos: boolean;
}
/** A aula inteira, quem recebe e quando: é isto que a pessoa autoriza. */
export function linhasDaAula(a: OQueVaiNaAula): string[] {
  const t = a.texto;
  return [
    ...t.passos.map((p, i) => `${i + 1}. ${p}`),
    `Pergunta: ${t.pergunta}`,
    `Certa: ${t.certa}. Erradas: ${t.erradas.join('; ')}.`,
    a.recebem.length ? `Recebe: ${juntarNomes(a.recebem.map((p) => (p.quando ? `${p.nome} (${minuscula(p.quando)})` : p.nome)))}.` : 'Ninguém recebe agora.',
    ...(a.novos ? ['Quem entrar depois também recebe.'] : []),
    ...(a.sobrou.length ? [`Atenção: o procedimento "${a.procedimento}" não diz isto: ${a.sobrou.join('; ')}. Ele continua como está. Para os dois dizerem a mesma coisa, mude-o em ${ONDE_SE_MUDA[a.origem]}.`] : []),
  ];
}
/** "Mandada. A de Gil chega amanhã, às 17:05." */
export function aulaMandada(g: AulaNaGaveta): string {
  const esperam = g.quem.filter((q) => q.situacao !== 'fez');
  const chegam = esperam.slice(0, 12).map((q) => `A de ${q.nome}: ${minuscula(q.quando)}.`);
  return [`Mandada: "${g.nome}".`, ...chegam, ...(esperam.length > 12 ? [`E mais ${esperam.length - 12}.`] : []), ...(g.novos ? ['Quem entrar depois também recebe.'] : [])].join('\n');
}
