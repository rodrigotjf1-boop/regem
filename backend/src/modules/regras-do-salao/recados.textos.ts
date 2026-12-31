import { createHash } from 'node:crypto';
import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { diaCurto, diaInteiro, quantas, venceOCurso, type Cobranca } from './contas-do-salao';
import type { NoiteContada } from './noite.leitura';

// OS RECADOS A UM COLEGA (fases ST4 e ST5; mig 663): a lista da noite de show, as cobranças para conferir, a pergunta de uma cobrança e o aviso do
// curso. Aqui só se escreve: funções puras, sem banco e sem relógio. A lista e as cobranças são o Regem que escreve, do que está guardado; a pergunta
// e o aviso do curso, a pessoa muda antes de mandar.

export const TIPOS_DE_RECADO = ['lista', 'cobrancas', 'pergunta', 'curso'] as const;
export type TipoDeRecado = (typeof TIPOS_DE_RECADO)[number];

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** "hoje", "amanhã", "sábado, 23/01". O ano só entra quando não é o de agora. */
export const diaDito = (dia: string, hoje: string): string =>
  dia === hoje ? 'hoje' : dia === somarDias(hoje, 1) ? 'amanhã' : `${SEMANA[diaDaSemanaDe(dia)]}, ${dia.slice(0, 4) === hoje.slice(0, 4) ? diaCurto(dia) : diaInteiro(dia)}`;
/** O dia numa frase: "23/01", ou "23/01/2028" quando o ano não é o de agora. */
export const diaCerto = (dia: string, hoje: string): string => (dia.slice(0, 4) === hoje.slice(0, 4) ? diaCurto(dia) : diaInteiro(dia));

const pessoas = (n: number): string => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'pessoa' : 'pessoas'}`;
const comPonto = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);
const emItens = (l: readonly string[]): string => l.map((x) => `• ${comPonto(x)}`).join('\n');

/** Do que um texto foi feito, para saber se mudou no meio. */
export const marcaDe = (...partes: readonly unknown[]): string => createHash('sha256').update(JSON.stringify(partes)).digest('hex').slice(0, 32);

export interface Escrito {
  texto: string;
  marca: string;
}

/** Os ajustes da loja que entram na lista. */
export interface CasaNaNoite {
  nome: string;
  lotacao: number | null;
  baixarSom: string;
  /** Nula: a loja não tem varanda. */
  recolherVaranda: string | null;
  /** Quem conta na porta. Nulo: ninguém ainda, e isso já está no que falta. */
  naPorta: string | null;
}
/** A LISTA DA NOITE: o que ainda falta e o que cuidar quando o show começar. Sem nada faltando, ela diz isso. */
export function listaDaNoite(c: Pick<NoiteContada, 'noite' | 'faltam'>, casa: CasaNaNoite, hoje: string): Escrito {
  const { dia, tocaDe, tocaAte, abre } = c.noite;
  const cuidar = [
    ...(casa.lotacao ? [`Cabem até ${pessoas(casa.lotacao)}${casa.naPorta ? `. Quem conta na porta é ${casa.naPorta}, de hora em hora` : ''}`] : casa.naPorta ? [`Quem conta na porta é ${casa.naPorta}, de hora em hora`] : []),
    'As saídas ficam livres e destrancadas enquanto houver cliente',
    `O som baixa às ${casa.baixarSom}`,
    ...(casa.recolherVaranda ? [`As mesas de fora entram às ${casa.recolherVaranda}`] : []),
  ];
  const partes = [
    `Show na ${casa.nome}: ${diaDito(dia, hoje)}, das ${tocaDe} às ${tocaAte}. A casa abre às ${abre}.`,
    c.faltam.length ? `Ainda falta:\n${emItens(c.faltam.map((f) => `${f.nome} (${minuscula(f.porque)})`))}` : 'Está tudo pronto: nada falta para a noite.',
    `Durante a noite:\n${emItens(cuidar)}`,
  ];
  // O dia dito muda à meia-noite ("amanhã" vira "hoje"), e isso não é mudança da noite.
  return { texto: partes.join('\n\n'), marca: marcaDe(dia, tocaDe, tocaAte, abre, c.faltam.map((f) => [f.nome, f.porque]), cuidar) };
}
const minuscula = (t: string): string => (/^[A-ZÀ-Ú][a-zà-ú\s]/.test(t) ? `${t.charAt(0).toLowerCase()}${t.slice(1)}` : t);

/** Só o que ainda pede alguém: o que a loja já resolveu, ou disse que não era erro, não vai. */
export const paraOResumo = (l: readonly Cobranca[]): Cobranca[] => l.filter((c) => c.situacao === 'conferir' || c.situacao === 'perguntar');
/** O recado inteiro cabe em 1.500 letras: o que passar disto fica só na tela, com quantas são. */
const LETRAS_DA_LISTA = 1100;
/** AS COBRANÇAS PARA CONFERIR, sem valor nenhum: quem recebe pode não ver o dinheiro da loja. Nula: não há o que mandar. */
export function resumoDasCobrancas(loja: string, cobrancas: readonly Cobranca[]): Escrito | null {
  const abertas = paraOResumo(cobrancas);
  if (!abertas.length) return null;
  const linhas: string[] = [];
  for (const c of abertas) {
    const linha = `${c.nome}: ${quantas(c)}. ${c.faz}`;
    if (linhas.join('').length + linha.length > LETRAS_DA_LISTA) break;
    linhas.push(linha);
  }
  if (linhas.length < abertas.length) linhas.push(`E mais ${abertas.length - linhas.length}, em Checklist & registros › Salão › Cobranças da conta`);
  return {
    texto: [
      `Para conferir na ${loja}: ${abertas.length === 1 ? 'uma cobrança' : `${abertas.length} cobranças`} dos últimos 30 dias.`,
      emItens(linhas),
      'O Regem não mexe na conta de ninguém. Devolver ao cliente é na tela da conta.',
    ].join('\n\n'),
    marca: marcaDe(abertas.map((c) => [c.tipo, c.chave, c.contas.length, c.ate])),
  };
}

/** A pergunta de uma cobrança, para a pessoa mudar antes de mandar. O nome de quem recebe vem antes, com a vírgula. */
export const perguntaDaCobranca = (c: Pick<Cobranca, 'nome' | 'contas' | 'de' | 'situacao'>): string =>
  `${minuscula(c.nome)}: ${quantas(c)}. ${c.situacao === 'perguntar' ? 'Isso chega à mesa sem o cliente pedir?' : 'Você sabe o que aconteceu?'}`;

/** O aviso do curso, para a pessoa mudar antes de mandar. */
export function avisoDoCurso(nome: string, feitoEm: string | null, hoje: string): string {
  const vence = feitoEm ? venceOCurso(feitoEm) : null;
  const como = !vence
    ? 'Falta você fazer o curso de ajuda à mulher em risco.'
    : `O seu curso de ajuda à mulher em risco ${vence < hoje ? 'venceu' : 'vence'} ${vence === hoje ? 'hoje' : `em ${diaCerto(vence, hoje)}`}.`;
  return `Oi, ${nome}. ${como} Vamos combinar um horário dentro do seu turno?`;
}

/** De que cada recado fala. A chave da cobrança pode passar do que a coluna guarda. */
export const sobreANoite = (noiteId: string): string => `noite:${noiteId}`;
export const sobreASemana = (segunda: string): string => `semana:${segunda}`;
export const sobreOCurso = (cursoId: string | null): string => `curso:${cursoId ?? 'nenhum'}`;
export const sobreACobranca = (tipo: string, chave: string): string => {
  const inteiro = `${tipo}:${chave}`;
  return inteiro.length <= 120 ? inteiro : `${tipo}:${marcaDe(chave)}`;
};

export const TITULO_DO_RECADO: Readonly<Record<TipoDeRecado, string>> = {
  lista: 'A lista da noite de show', cobrancas: 'Cobranças para conferir', pergunta: 'Uma pergunta para você', curso: 'O curso que a lei pede',
};
