import { semValoresNoTexto } from './mister-agente.regras';
import { perguntaParaATela } from './mister-midia.regras';

// A CONVERSA COM O MISTER NA TELA (AG2, mig 595; D-AG-13: a mesma conversa do WhatsApp, para não depender só dele). As contas
// puras: juntar as três fontes (as perguntas, o que o Mister respondeu à tela, o que ele mandou ao WhatsApp) numa conversa só,
// da mais antiga para a mais nova. Quem lê o banco é o `mister-tela.service.ts`.

export type PorOnde = 'tela' | 'whatsapp';

/** Uma mensagem como a tela a recebe. O instante vem do banco com os microssegundos: é a ordem e a marca da página. */
export interface MensagemDaConversa {
  id: string;
  de: 'pessoa' | 'mister';
  onde: PorOnde;
  em: string;
  texto: string;
  botoes?: { id: string; titulo: string }[];
  /** O cartão de "Para você" que pede o PIN (a tela abre a conferência do PIN; o link com o código nunca vem para cá). */
  pin?: string;
  link?: { titulo: string; url: string };
  arquivo?: { id: string; nome: string; tipo: string };
  /** Uma imagem pública do Regem (a tela do "como faço"). */
  endereco?: string;
}

export interface PerguntaLida {
  id: string;
  em: string;
  respondidaEm: string | null;
  pergunta: string | null;
  resposta: string | null;
  situacao: 'na_fila' | 'respondendo' | 'respondida' | 'falhou';
  origem: PorOnde;
  /** Quantas mensagens a resposta deixou na tela. */
  naTela: number;
  /** A resposta fechou agora há pouco: o que vai para a tela ainda pode estar sendo gravado. */
  acabouDeFechar: boolean;
}

export interface EnviadaLida {
  id: string;
  em: string;
  texto: string;
}

export const MENSAGENS_POR_PAGINA = 40;
/** O que a tela diz quando a pergunta dela fechou sem nenhuma resposta gravada. */
export const SEM_RESPOSTA_NA_TELA = 'Não consegui responder agora. Mande de novo, por favor.';

/**
 * Mensagens seguidas respondidas juntas fecham na mesma gravação, e a última linha fica com a pergunta inteira (é ela que a
 * memória lê). Na tela, as outras do mesmo lote saem: senão a mesma frase apareceria duas vezes.
 */
export function semAsRepetidasDoLote(perguntas: PerguntaLida[]): PerguntaLida[] {
  const ultima = new Map<string, PerguntaLida>();
  for (const p of perguntas) {
    if (!p.respondidaEm) continue;
    const ja = ultima.get(p.respondidaEm);
    if (!ja || p.em > ja.em || (p.em === ja.em && p.id > ja.id)) ultima.set(p.respondidaEm, p);
  }
  return perguntas.filter((p) => !p.respondidaEm || ultima.get(p.respondidaEm) === p);
}

export interface Conversa {
  mensagens: MensagemDaConversa[];
  /** Há mensagens mais antigas que estas. */
  haMais: boolean;
  /** Uma pergunta feita na tela ainda espera a resposta. */
  respondendo: boolean;
}

/**
 * A página da conversa: as `limite` mais novas antes de `antes`, em ordem. `verValores` é o acesso de AGORA (V126): quem deixou
 * de ver valores não relê o que foi dito quando via.
 */
export function montarConversa(
  perguntas: PerguntaLida[],
  daTela: MensagemDaConversa[],
  enviadas: EnviadaLida[],
  o: { antes?: string | null; limite?: number; verValores: boolean; cortado?: boolean },
): Conversa {
  const limite = o.limite ?? MENSAGENS_POR_PAGINA;
  const todas: MensagemDaConversa[] = [];
  let respondendo = false;
  for (const p of semAsRepetidasDoLote(perguntas)) {
    if (p.pergunta) todas.push({ id: `p:${p.id}`, de: 'pessoa', onde: p.origem, em: p.em, texto: perguntaParaATela(p.pergunta) });
    const aberta = p.situacao === 'na_fila' || p.situacao === 'respondendo';
    if (p.origem === 'whatsapp') {
      if (p.situacao === 'respondida' && p.resposta) todas.push({ id: `r:${p.id}`, de: 'mister', onde: 'whatsapp', em: p.respondidaEm ?? p.em, texto: p.resposta });
      continue;
    }
    if (aberta || (!p.naTela && p.acabouDeFechar)) respondendo = true;
    else if (!p.naTela) todas.push({ id: `r:${p.id}`, de: 'mister', onde: 'tela', em: p.respondidaEm ?? p.em, texto: p.resposta || SEM_RESPOSTA_NA_TELA });
  }
  todas.push(...daTela, ...enviadas.map((e): MensagemDaConversa => ({ id: `e:${e.id}`, de: 'mister', onde: 'whatsapp', em: e.em, texto: e.texto })));

  const antigas = todas.filter((m) => !o.antes || m.em < o.antes).sort((a, b) => (a.em < b.em ? 1 : a.em > b.em ? -1 : a.id < b.id ? 1 : -1));
  const pagina = antigas.slice(0, limite).reverse();
  return {
    mensagens: o.verValores ? pagina : pagina.map((m) => ({ ...m, texto: semValoresNoTexto(m.texto) })),
    haMais: antigas.length > limite || !!o.cortado,
    respondendo: !o.antes && respondendo,
  };
}
