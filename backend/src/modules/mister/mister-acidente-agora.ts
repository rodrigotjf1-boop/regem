import { foiSoComCliente } from '../saude-trabalho/conta-acidente';
import { ONDE_FICA } from '../saude-trabalho/frases-da-saude';
import { contaAcidente } from './mister-acidente-nao-fica';

/**
 * O 192 NÃO DEPENDE DA IA (fase SS4 de "Saúde e segurança do trabalho"). Quem conta que alguém se machucou lê o número antes de tudo: a instrução manda a IA dizer, e
 * aqui o Regem garante, também quando ela não responde. Uma vez para cada acidente contado, e não para o que foi noutro dia, já está com o contador ou é só uma
 * pergunta sobre o caso.
 */
export const LIGUE_192 = 'Se a pessoa precisa de ajuda agora, ligue 192.';

const simples = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const AGORA = /\b(?:agora|agorinha|acab(?:ou|aram) de|n?est[ae] (?:hora|momento))\b/;
const OUTRO_DIA = /\b(?:ontem|anteontem|outro dia|(?:semana|mes|ano) passad[oa]|(?:n[ao]|d[ao]|ess[ae]|desde) (?:segunda|terca|quarta|quinta|sexta|sabado|domingo)(?! vez)|dia \d{1,2})\b/;
/** Quem fala do contador ou do atestado já passou da hora do socorro. */
const JA_CUIDADO = /\b(?:comunicad[oa]|comunicacao|contador|afastad[oa]|atestado)\b/;
/** "E o acidente da Bia?", "tem acidente aberto?": fala-se do caso como coisa sabida. Quem conta diz o que houve, ou que "teve um acidente". */
const DO_CASO = /\b(?:[ao]s?|d[ao]s?|n[ao]s?|aos?|d?ess[ae]s?|d?est[ae]s?|algum|alguns|nenhum|quantos|quais|qual|tem|ha|havia) acidentes?\b/g;
const PEDE_A_FICHA = /\b(?:abr|registr)\w*/;
/** O cliente que comeu, passou mal e avisou: é com a segurança dos alimentos. O que está na loja precisa do número. */
const SO_PASSOU_MAL = /\bpass(?:ou|ei|aram) mal\b/;
const NA_LOJA = /\b(?:aqui|salao|fila|mesa|balcao|banheiro)\b/;

function comQuem(fala: string): 'equipe' | 'cliente' | null {
  if (!contaAcidente(fala)) return null;
  const t = simples(fala);
  const soPergunta = !PEDE_A_FICHA.test(t) && !contaAcidente(t.replace(DO_CASO, ' '));
  if (!AGORA.test(t) && (soPergunta || JA_CUIDADO.test(t) || (OUTRO_DIA.test(t) && !/\bhoje\b/.test(t)))) return null;
  if (!foiSoComCliente(fala)) return 'equipe';
  return SO_PASSOU_MAL.test(t) && !AGORA.test(t) && !NA_LOJA.test(t) ? null : 'cliente';
}

/** Até onde vai "acabei de dizer": numa conversa de horas, quem conta outro acidente lê o número de novo. */
const HA_POUCO = 2;
/** `jaDito`: as respostas desta conversa, da mais antiga para a mais nova. Se o número acabou de sair nela, não repete. */
export function comO192(fala: string, jaDito: readonly string[], resposta: string): string {
  if (!comQuem(fala) || [resposta, ...jaDito.slice(-HA_POUCO)].some((t) => /\b192\b/.test(t))) return resposta;
  return resposta ? `${LIGUE_192}\n\n${resposta}` : LIGUE_192;
}

const NA_FICHA = `Depois, abra a ficha em ${ONDE_FICA.equipe.texto}, na parte Acidentes, ou avise o presidente: o prazo para comunicar é o dia útil seguinte.`;
/** A frase de quando a IA não respondeu. Quem conta um acidente leva junto o número e, se foi com alguém da equipe, onde a ficha se abre sem ela. */
export function acidenteSemAIa(fala: string, frase: string): string {
  const quem = comQuem(fala);
  return quem ? `${LIGUE_192}${quem === 'equipe' ? ` ${NA_FICHA}` : ''}\n\n${frase}` : frase;
}
