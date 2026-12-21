import { diaEscrito, horaDe } from './para-voce';
import { hojeNaLoja } from './hoje-na-loja';

// A CONVERSA COM O MISTER NA TELA (AG2): os tipos do que o servidor responde em `/mister/conversar` e as contas puras da tela. É a
// mesma conversa do WhatsApp; quem responde, o que cada botão faz e o que a pessoa pode ver é o servidor.

export type MensagemDaConversa = {
  id: string;
  de: 'pessoa' | 'mister';
  onde: 'tela' | 'whatsapp';
  /** O instante do banco, com os microssegundos: é a ordem e a marca da página. */
  em: string;
  texto: string;
  botoes?: { id: string; titulo: string }[];
  /** A autorização que pede o PIN (a mesma do cartão de "Para você"). */
  pin?: string;
  link?: { titulo: string; url: string };
  arquivo?: { id: string; nome: string; tipo: string };
  endereco?: string;
};

export type ConversaLida = {
  nome: string;
  ligado: boolean;
  disponivel: boolean;
  mensagens: MensagemDaConversa[];
  haMais: boolean;
  respondendo: boolean;
};

export const LETRAS_POR_MENSAGEM = 1000;

/**
 * A página mais nova entra na conversa que já está na tela: ela manda do instante da primeira mensagem dela em diante (o que
 * mudou ou saiu some), e as mais antigas que a pessoa abriu ficam.
 */
export function comAPaginaNova(atual: ConversaLida | null, nova: ConversaLida): ConversaLida {
  if (!atual?.mensagens.length || !nova.mensagens.length) return nova;
  const desde = nova.mensagens[0].em;
  const antigas = atual.mensagens.filter((m) => m.em < desde);
  return antigas.length ? { ...nova, mensagens: [...antigas, ...nova.mensagens], haMais: atual.haMais } : nova;
}

/** A página mais antiga ("Ver mais antigas") entra na frente; nada se repete. */
export function comAPaginaAntiga(atual: ConversaLida, antiga: ConversaLida): ConversaLida {
  const ja = new Set(atual.mensagens.map((m) => m.id));
  return { ...atual, mensagens: [...antiga.mensagens.filter((m) => !ja.has(m.id)), ...atual.mensagens], haMais: antiga.haMais };
}

export type Pedaco = { tipo: 'texto' | 'forte' | 'leve' | 'link'; v: string };

/** O texto com o negrito e o itálico do WhatsApp e os endereços que viram link (só https). */
export function emPedacos(texto: string): Pedaco[] {
  const saida: Pedaco[] = [];
  const marca = /(https:\/\/[^\s<>"']+)|\*([^*\n]+)\*|(?<![\p{L}\p{N}_])_([^_\n]+)_(?![\p{L}\p{N}_])/gu;
  let fim = 0;
  for (const m of texto.matchAll(marca)) {
    const i = m.index ?? 0;
    let v = m[1] ?? m[2] ?? m[3];
    let resto = '';
    if (m[1]) {
      // O ponto ou o parêntese do fim da frase não faz parte do endereço.
      const limpo = v.replace(/[).,;:!?]+$/, '');
      resto = v.slice(limpo.length);
      v = limpo;
    }
    if (i > fim) saida.push({ tipo: 'texto', v: texto.slice(fim, i) });
    saida.push({ tipo: m[1] ? 'link' : m[2] ? 'forte' : 'leve', v });
    if (resto) saida.push({ tipo: 'texto', v: resto });
    fim = i + m[0].length;
  }
  if (fim < texto.length) saida.push({ tipo: 'texto', v: texto.slice(fim) });
  return saida;
}

export const horaDaMensagem = (em: string): string => horaDe(new Date(em));

/** As mensagens separadas pelo dia da loja: "hoje", "ontem", "qui., 21/01". */
export function porDia(mensagens: MensagemDaConversa[], agora: Date = new Date()): { dia: string; rotulo: string; mensagens: MensagemDaConversa[] }[] {
  const dias: { dia: string; rotulo: string; mensagens: MensagemDaConversa[] }[] = [];
  for (const m of mensagens) {
    const dia = hojeNaLoja(new Date(m.em));
    const ultimo = dias[dias.length - 1];
    if (ultimo?.dia === dia) ultimo.mensagens.push(m);
    else dias.push({ dia, rotulo: diaEscrito(dia, agora), mensagens: [m] });
  }
  return dias;
}

/** Algumas perguntas prontas para quem abre a conversa vazia: leem dado, não mexem em nada. */
export const PERGUNTAS_PRONTAS = ['Como foi ontem?', 'O que vence nesta semana?', 'Quais produtos mais saíram este mês?'];
