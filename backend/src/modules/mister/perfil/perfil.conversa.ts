import { ditoNaFerramenta } from '../../cardapio/robo-pedido';
import type { NivelDoMister } from '../mister-agente.regras';
import { AREAS, areasDe, type Area } from '../mister-areas';
import { origemDe } from '../mister-imagem-numeros';
import type { Resposta } from '../mister.regras';
import type { PerguntaDoComeco } from './perfil.comeco';
import type { LinhaGravada } from './perfil.service';
import { conferirLinha, emReais, linhaNaConversa, ordemComLimite, valorDito, type LinhaConferida } from './perfil.regras';

// "O QUE ELE APRENDEU DE MIM" NA CONVERSA (fase PV2b): os botões, as perguntas e as frases. Funções puras.
//
// Uma pergunta por conversa e duas por dia, sempre no fim de uma resposta que a pessoa pediu. Nenhuma mensagem sai só para perguntar.

export const PREFIXO_DO_PERFIL = 'perfil:';
/** Uma conversa acaba depois deste tempo sem falar: o mesmo que a memória da conversa alcança. */
export const HORAS_ENTRE_PERGUNTAS = 4;
export const PERGUNTAS_POR_DIA = 2;
/** O "é isso" escrito vale para a última pergunta, dentro deste tempo. */
export const HORAS_DA_RESPOSTA = 24;

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
export type AcaoNaLinha = 'sim' | 'nao' | 'fica' | 'mudar' | 'desfazer';
export type BotaoDoPerfil = { acao: AcaoNaLinha; id: string } | { acao: 'comeco'; tenantId: string; pergunta: PerguntaDoComeco; resposta: string };

export const botaoDaLinha = (acao: AcaoNaLinha, id: string): string => `${PREFIXO_DO_PERFIL}${acao}:${id}`;
/** A área vai pelo número dela: o nome tem espaço e acento. */
export const botaoDoComeco = (tenantId: string, pergunta: PerguntaDoComeco, resposta: string): string =>
  `${PREFIXO_DO_PERFIL}comeco:${tenantId}:${pergunta}:${(AREAS as readonly string[]).includes(resposta) ? AREAS.indexOf(resposta as Area) : resposta}`;

export function lerBotaoDoPerfil(botaoId: unknown): BotaoDoPerfil | null {
  const t = String(botaoId ?? '');
  const linha = new RegExp(`^${PREFIXO_DO_PERFIL}(sim|nao|fica|mudar|desfazer):(${UUID})$`).exec(t);
  if (linha) return { acao: linha[1] as AcaoNaLinha, id: linha[2] };
  const c = new RegExp(`^${PREFIXO_DO_PERFIL}comeco:(${UUID}):(hora|preocupa|mostra):([a-z]+|\\d{1,2})$`).exec(t);
  return c ? { acao: 'comeco', tenantId: c[1], pergunta: c[2] as PerguntaDoComeco, resposta: /^\d/.test(c[3]) ? (AREAS[Number(c[3])] ?? '') : c[3] } : null;
}

/** O que foi perguntado, guardado para a resposta escrita: "linha:<id>" ou "comeco:<qual>". */
export type OQuePerguntou = { linha: string } | { comeco: PerguntaDoComeco };
export const chaveDaPergunta = (q: OQuePerguntou): string => ('linha' in q ? `linha:${q.linha}` : `comeco:${q.comeco}`);
export function lerChaveDaPergunta(v: unknown): OQuePerguntou | null {
  const m = new RegExp(`^(?:linha:(${UUID})|comeco:(hora|preocupa|mostra))$`).exec(String(v ?? ''));
  return m ? (m[1] ? { linha: m[1] } : { comeco: m[2] as PerguntaDoComeco }) : null;
}

const entreAspas = (t: string): string => `"${t.replace(/"/g, "'").replace(/\.$/, '')}"`;
const diaMes = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** O que ele percebeu, com a conta ao lado. A linha só vale depois do sim. */
export function perguntaDoQuePercebeu(l: Pick<LinhaGravada, 'id' | 'assunto' | 'ordem' | 'vezes' | 'de' | 'provaDesde'>): Resposta {
  return {
    texto: `Uma coisa que eu percebi em ${l.assunto}: ${entreAspas(l.ordem)}. Foi assim ${l.vezes} de ${l.de} vezes, desde ${diaMes(String(l.provaDesde))}. Faço sempre assim?`,
    botoes: [{ id: botaoDaLinha('sim', l.id), titulo: 'É isso' }, { id: botaoDaLinha('nao', l.id), titulo: 'Não é' }],
  };
}
/** A conferência de seis em seis meses. */
export function perguntaSeContinua(l: Pick<LinhaGravada, 'id' | 'assunto' | 'ordem'>): Resposta {
  return {
    texto: `Já faz tempo que combinamos isto em ${l.assunto}: ${entreAspas(l.ordem)}. Continua assim?`,
    botoes: [{ id: botaoDaLinha('fica', l.id), titulo: 'Continua assim' }, { id: botaoDaLinha('mudar', l.id), titulo: 'Mudou' }],
  };
}

/** As áreas que viram botão na pergunta do que mais preocupa: as três primeiras que a pessoa alcança, com o "Pular" no lugar da terceira. */
const PREOCUPAM: readonly Area[] = ['Financeiro', 'Estoque', 'Pessoas'];
export function perguntaDoComeco(qual: PerguntaDoComeco, tenantId: string, nivel: NivelDoMister): Resposta {
  const b = (titulo: string, resposta: string) => ({ id: botaoDoComeco(tenantId, qual, resposta), titulo });
  const pular = b('Pular', 'pular');
  switch (qual) {
    case 'hora':
      return { texto: 'Uma pergunta para eu acertar o seu jeito: tem alguma hora em que eu não devo mandar mensagem? Escreva, por exemplo, "das 22h às 8h".', botoes: [b('Qualquer hora serve', 'respondi'), pular] };
    case 'preocupa':
      return { texto: 'Uma pergunta para eu acertar o seu jeito: o que mais preocupa você na loja hoje? Pode escrever com as suas palavras.', botoes: [...PREOCUPAM.filter((a) => areasDe(nivel).includes(a)).slice(0, 2).map((a) => b(a, a)), pular] };
    default:
      return { texto: 'Uma pergunta para eu acertar o seu jeito: no começo, mostro um pouco de tudo, ou só o que pede a sua decisão?', botoes: [b('Um pouco de tudo', 'tudo'), b('Só o que eu decido', 'decisao'), pular] };
  }
}
/** Na conexão por QR Code não há botão: a frase diz como responder. */
export function semBotoes(r: Resposta): string {
  const opcoes = (r.botoes ?? []).map((b) => `"${b.titulo.toLowerCase()}"`);
  if (!opcoes.length) return r.texto;
  return `${r.texto}\nResponda ${opcoes.length > 1 ? `${opcoes.slice(0, -1).join(', ')} ou ${opcoes[opcoes.length - 1]}` : opcoes[0]}.`;
}

export const ONDE_FICA = 'Mister › Jeito e memória';
export const FALAS_DO_PERFIL = {
  sim: 'Combinado, faço assim daqui para a frente.',
  nao: 'Certo, não uso mais isso.',
  fica: 'Certo, continua assim.',
  mudar: 'Como prefere agora? Escreva com as suas palavras. Enquanto isso, vale o de antes.',
  naoESua: 'Não achei isto no que você me disse. O que vale está em Mister › Jeito e memória, no Regem.',
  pulou: 'Tudo bem, sem problema.',
  qualquerHora: 'Certo. Se quiser um horário de silêncio, é só dizer.',
  anotado: 'Anotado, obrigado.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
  nadaADesfazer: 'Não há mudança para desfazer.',
  semPergunta: 'Não há pergunta em aberto. Pergunte à pessoa do que ela está falando.',
} as const;
/** O que a IA faz com o que a ferramenta devolveu. */
export const SIGA_DO_PERFIL = {
  anotado: 'Diga em uma frase o que ficou valendo. Se mudar de ideia, é só ela dizer "desfaz".',
  trocado: 'Diga em uma frase como ficou e como era. Se mudar de ideia, é só ela dizer "desfaz".',
  esquecido: 'Diga em uma frase o que deixou de valer.',
  confirmado: 'Diga em uma frase que vai fazer assim.',
  recusado: 'Diga em uma frase que não vai mais fazer isso.',
  continua: 'Diga em uma frase que continua assim.',
} as const;
/** Depois do "Desfazer". */
export const desfeito = (l: Pick<LinhaGravada, 'assunto' | 'ordem' | 'situacao'> | null): string =>
  l?.situacao === 'ativa' ? `Desfeito. Voltou a valer: ${linhaNaConversa(l)}` : l?.situacao === 'proposta' ? 'Desfeito. Isto voltou a esperar a sua resposta.' : 'Desfeito. Isto não vale mais.';

/** A recusa da tela aponta para a tela; na conversa, o Mister faz por aqui mesmo. */
export const RECUSA_NA_CONVERSA: Record<string, string> = {
  quieto: 'Hora de ficar quieto não se anota aqui: chame meus_avisos com acao horario, e ela vale para todos os avisos.',
  parar: 'Parar de receber não se anota aqui: chame meus_avisos com acao calar, com o que a pessoa não quer mais.',
  assunto: 'Este assunto não é desta pessoa. Escolha um da lista, ou "Jeito de falar" para o que vale em tudo.',
  nao_achei: 'Isto não está mais no que ela disse.',
  ja_mudou: 'Isto já mudou de outro jeito. O que vale agora está no bloco "Esta conversa".',
};
/** O que a IA mandou em `lembrar` com assunto, pela mesma conferência da tela. O limite decide o que chama a pessoa na hora: número que ela não disse não entra. */
export function lerDaIa(en: Record<string, unknown>, assunto: string, nivel: NivelDoMister): LinhaConferida | { erro: string } {
  const c = conferirLinha({ assunto, sobre: ditoNaFerramenta(en.oque) || undefined, ordem: ordemComLimite(en.texto, en.limite) }, nivel);
  if ('erro' in c) return { erro: RECUSA_NA_CONVERSA[c.motivo] ?? c.erro };
  if (c.limiteCentavos !== null && !valorDito(c.limiteCentavos, origemDe(en.__origem).falas)) return { erro: `${emReais(c.limiteCentavos)} não saiu do que a pessoa disse. Pergunte qual é o valor.` };
  return c;
}

/** Há sinal na frase de que ela respondeu à pergunta do que mais a preocupa? */
export const falaDoQuePreocupa = (ordem: unknown): boolean => /preocup/i.test(String(ordem ?? ''));
