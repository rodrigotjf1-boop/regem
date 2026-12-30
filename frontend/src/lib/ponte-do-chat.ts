// O que as telas dizem sobre o PROGRAMA da ponte do chat (o do PC da loja, `ponte-chat/`), num lugar só: o nome do item
// do menu tem de ser o mesmo do programa (`ponte-chat/src/main.js`, menu do ícone perto do relógio) — V65.

/** Onde se retoma a ponte pausada no PC (mig 368). */
export const COMO_RETOMAR_A_PONTE = 'Para retomar, no PC da ponte: ícone da ponte perto do relógio › Retomar a ponte neste PC.';

/** A 99 "só lendo" (a ponte até a 0.7.7 nascia assim — ERR-543): onde se liga a resposta pela 99 no PC da ponte. */
export const COMO_RESPONDER_PELA_99 = 'para a resposta sair por ela, no PC da ponte: ícone da ponte perto do relógio › Responder pela 99 neste PC';

/** A janela que a 99 deixou aberta na frente do chat (ERR-1942): com ela aberta, nenhuma mensagem sai pela 99. */
export const COMO_FECHAR_A_JANELA_DA_99 = 'no PC da ponte: ícone da ponte perto do relógio › Abrir a 99 (conta principal), e feche a janela que ficou aberta';

/**
 * A página do iFood ou da 99 que não abriu no PC da ponte (ERR-2103): não é o login. A ponte tenta de novo sozinha; o que resta
 * a quem está na loja é fechar o programa e abrir de novo.
 */
export const COMO_REABRIR_A_PONTE = 'ícone da ponte perto do relógio › Sair da ponte, e abra de novo o Regem Ponte do chat pelo atalho da Área de trabalho';

const NO = { ifood: 'no iFood', '99food': 'na 99' };
const DO = { ifood: 'do iFood', '99food': 'da 99' };

/** O que fazer com os canais que nenhum PC responde (sem ponte pausada): entrar neles ou, se a página não abriu, esperar e reabrir. */
export function oQueFazerSemPc(canais: { canal: 'ifood' | '99food'; naoAbriu: boolean }[]): string {
  const fechadas = canais.filter((c) => c.naoAbriu).map((c) => DO[c.canal]);
  const semLogin = canais.filter((c) => !c.naoAbriu).map((c) => NO[c.canal]);
  return [
    fechadas.length ? `A página ${fechadas.join(' e ')} não abriu no PC da ponte. Não é o login: a ponte tenta de novo sozinha. Se demorar, feche e abra o programa: ${COMO_REABRIR_A_PONTE}.` : '',
    semLogin.length ? `No PC da ponte, abra o programa Regem · Ponte do chat e entre ${semLogin.join(' e ')}. Janela em branco não é falta de login: ${COMO_REABRIR_A_PONTE}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

// O chat da 99 que não abre (ERR-556): as MESMAS frases de `backend/src/modules/ponte-chat/chat-indisponivel.ts` (a spec confere).
/** A mensagem está esperando o chat da 99 voltar. */
export const CHAT_DA_99_NAO_ABRIU = 'o chat da 99 não abriu agora: o Regem tenta de novo sozinho por até 30 min';
/** Passaram os 30 min e o chat não voltou. */
export const CHAT_DA_99_FORA_30_MIN = 'o chat da 99 não abriu por 30 min: fale com o cliente pelo app da 99';
/** A fala da equipe que esperava, e a loja já falou com o cliente pelo app. */
export const LOJA_JA_FALOU_PELO_APP = 'a loja falou com o cliente pelo app antes de o chat voltar: esta mensagem não saiu';
