// O PIN SÓ PARA APROVAR E A FRASE SECRETA (D-AG-63 A do plano dos agentes; mig 598). As regras puras; a conferência e a gravação
// moram em `mister-aprovacao.service.ts`.
//
//  • O PIN do dia a dia é digitado no ponto, na cozinha e no caixa, na frente da equipe. O de aprovação é outro, de 6 a 8 números,
//    criado pela própria pessoa na tela do Regem, com a senha de acesso dela, e só serve para autorizar pelo Mister.
//  • A frase secreta é da pessoa e aparece na página antes do campo do PIN: é a prova de que a página é nossa. Sem a frase, não se
//    digita.
//  • Quem ainda não criou segue com o PIN do dia a dia na página do link (como antes). Na TELA do Regem, não: o computador da
//    loja é de todos, e quem passa por ele pode conhecer aquele PIN.

export const PIN_DE_APROVACAO_MIN = 6;
export const PIN_DE_APROVACAO_MAX = 8;
export const FRASE_MIN = 8;
export const FRASE_MAX = 60;

/** Qual PIN esta confirmação pede: o de aprovação, o do dia a dia (quem ainda não criou) ou nenhum ("crie o seu antes"). */
export type QualPin = 'aprovacao' | 'dia_a_dia' | 'criar';

/** O que a página mostra do PIN: qual é e, no de aprovação, a frase (nula = não deu para abrir: a pessoa não deve digitar). */
export interface PinDaPagina {
  tipo: QualPin;
  frase: string | null;
}

export const ehPinDeAprovacao = (p: unknown): p is string => typeof p === 'string' && new RegExp(`^\\d{${PIN_DE_APROVACAO_MIN},${PIN_DE_APROVACAO_MAX}}$`).test(p);

/** As formas em que uma data de nascimento ('AAAA-MM-DD') costuma virar PIN. */
function formasDaData(dia: string | null | undefined): string[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dia ?? ''));
  if (!m) return [];
  const [, aaaa, mm, dd] = m;
  const aa = aaaa.slice(2);
  return [dd + mm + aa, dd + mm + aaaa, aa + mm + dd, aaaa + mm + dd, mm + dd + aa, mm + dd + aaaa];
}

/** O PIN é do tipo que se adivinha? Um número só, sequência, um pedaço repetido ou a data de nascimento da pessoa. */
export function pinFacil(pin: string, nascimento?: string | null): boolean {
  const passos = new Set<number>();
  for (let i = 1; i < pin.length; i++) passos.add((Number(pin[i]) - Number(pin[i - 1]) + 10) % 10);
  // Todos iguais (passo 0), subindo (1) ou descendo (9), inclusive passando do 9 para o 0.
  if (passos.size === 1 && [0, 1, 9].includes([...passos][0])) return true;
  // 121212, 123123, 12341234: um pedaço de até metade do tamanho, repetido até o fim.
  for (let n = 2; n <= pin.length / 2; n++) if (pin.length % n === 0 && pin === pin.slice(0, n).repeat(pin.length / n)) return true;
  return formasDaData(nascimento).includes(pin);
}

/** A frase sem espaço sobrando (as pontas e os repetidos); o resto fica como a pessoa escreveu. */
export const fraseArrumada = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/**
 * Por que esta frase não serve (null = serve). Precisa de duas palavras ou mais, para não ser um nome solto; e de nada que pareça
 * número de senha, porque ela aparece escrita na página.
 */
export function problemaDaFrase(frase: string): string | null {
  if (frase.length < FRASE_MIN) return TEXTOS_DA_APROVACAO.fraseCurta;
  if (frase.length > FRASE_MAX) return TEXTOS_DA_APROVACAO.fraseLonga;
  // Só letras, números, espaço e a pontuação comum: nada invisível, nem endereço de página.
  if (!/^[\p{L}\p{N}\p{M} .,;:!?'"()-]+$/u.test(frase) || /www\.|https?:/i.test(frase)) return TEXTOS_DA_APROVACAO.fraseSimbolo;
  if (frase.split(' ').filter((p) => /\p{L}{2,}/u.test(p)).length < 2) return TEXTOS_DA_APROVACAO.frasePalavras;
  if (/\d{4,}/.test(frase.replace(/[ .,-]/g, ''))) return TEXTOS_DA_APROVACAO.fraseNumero;
  return null;
}

export const TEXTOS_DA_APROVACAO = {
  formato: `O PIN de aprovação tem de ${PIN_DE_APROVACAO_MIN} a ${PIN_DE_APROVACAO_MAX} números.`,
  facil: 'Esse PIN é fácil de adivinhar (sequência, repetição ou data de nascimento). Escolha outro.',
  igualAoDoDia: 'Esse é o seu PIN do dia a dia. O de aprovação precisa ser outro: só você pode conhecer.',
  fraseCurta: `A frase secreta precisa de ${FRASE_MIN} letras ou mais.`,
  fraseLonga: `A frase secreta vai até ${FRASE_MAX} letras.`,
  fraseSimbolo: 'Na frase secreta, use só letras, números e pontuação comum.',
  frasePalavras: 'A frase secreta precisa de duas palavras ou mais.',
  fraseNumero: 'Não ponha número de senha na frase secreta: ela aparece escrita na página.',
  soGestor: 'Só gerente ou presidente cria o PIN de aprovação.',
  semChave: 'O PIN de aprovação ainda não está disponível no Regem. Fale com o suporte.',
  aindaNao: 'O PIN de aprovação ainda não está disponível. Tente mais tarde.',
  faltaSenha: 'Digite a sua senha de acesso ao Regem.',
  /** Na tela do Regem, quem ainda não criou. */
  crieAntes: 'Para autorizar pela tela, crie antes o seu PIN de aprovação, em Mister › Pessoas.',
  /** O PIN digitado, quando o de aprovação é o que vale. */
  digite: `Digite o seu PIN de aprovação (de ${PIN_DE_APROVACAO_MIN} a ${PIN_DE_APROVACAO_MAX} números).`,
} as const;
