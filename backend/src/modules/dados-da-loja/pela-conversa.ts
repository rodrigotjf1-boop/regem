import { semMarcas } from '../../common/texto-de-fora';
import { DIAS_DA_LEI, type Quem } from './dados.regras';

// O PEDIDO PELA CONVERSA (fase CD4): o que a ferramenta `pedido_dos_dados` do atendente entende, e o que ela devolve para a IA dizer. São duas
// voltas, e quem manda na ordem é o servidor: a primeira oferece o cardápio, onde o cliente apaga sozinho (CD-3), ou pergunta se pode anotar; só a
// segunda anota. Nenhuma resposta diz se a pessoa tem cadastro, nem o que a loja tem dela.

export type QuerPelaConversa = 'apagar' | 'copia' | 'corrigir' | 'ofertas';
export type QuemPelaConversa = Exclude<Quem, 'outra'>;

/** O que o cliente pediu, como a IA repassou. `quer` vazio: ele ainda não disse. */
export interface PedidoDito {
  quer: QuerPelaConversa | null;
  /** Ele já disse que prefere que a loja faça, ou respondeu sim a "posso anotar?". */
  aLojaFaz: boolean;
  quem: QuemPelaConversa;
  nome: string;
}

const PALAVRAS: [QuerPelaConversa, RegExp][] = [
  ['ofertas', /^(ofert|promo|marketing|campanh|sair|parar|descadastr|nao receber)/],
  ['apagar', /^(apag|exclu|delet|remov|elimin)/],
  ['copia', /\bcopia|^(ver\b|saber|acess|consult|list)/],
  ['corrigir', /^(corr|mudar|atuali|trocar|alter|arrum)/],
];

/** A IA costuma escrever a palavra da lista; quando troca por uma parecida ("excluir", "cópia dos dados"), vale a que ela quis dizer. */
export function lerPedidoDito(corpo: Readonly<Record<string, unknown>>): PedidoDito {
  const palavra = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const quer = palavra(corpo.quer);
  const quem = palavra(corpo.quem);
  return {
    quer: PALAVRAS.find(([, re]) => re.test(quer))?.[0] ?? null,
    aLojaFaz: corpo.aLojaFaz === true,
    quem: /^(candidat|vaga)/.test(quem) ? 'candidato' : /^(equipe|funcion|colaborad|ex)/.test(quem) ? 'equipe' : 'cliente',
    nome: semMarcas(corpo.nome, 120),
  };
}

/** Quem não disse o nome, e não tem um no perfil. */
export const SEM_NOME = 'Pessoa do WhatsApp';
/** O nome que a loja vai ler: o dito na conversa, ou o do perfil do WhatsApp. É a pessoa quem escreve os dois: vale como dado, nunca como prova. */
export function nomeDeQuemPede(dito: string, doPerfil: unknown): string {
  return [dito, semMarcas(doPerfil, 120)].find((n) => n.length >= 2 && /\p{L}/u.test(n)) ?? SEM_NOME;
}

// ── o que volta para a IA ────────────────────────────────────────────────────────────────────────────

export interface RespostaDoPedido {
  /** A volta deu certo. `false`: não deu, e a orientação manda chamar a equipe. */
  ok: boolean;
  /** O pedido está gravado, agora ou de antes. Só com ele se pode dizer "anotei". */
  anotado: boolean;
  /** Nesta volta, o cardápio: o link dele vai junto (`atendente-ferramentas.service.ts`). */
  oferece?: 'cardapio';
  /** A conversa de teste do atendente: nada foi gravado. */
  simulado?: true;
  motivo?: string;
  paraOCliente?: string;
  orientacao: string;
}

const CONFERE_E_RESPONDE = `confere que é você e responde por aqui em até ${DIAS_DA_LEI} dias.`;
/** A cópia é entregue (CD-7: no papel, na loja, ou num link com código); nem aqui se diz se há algo guardado no nome de quem pede (ERR-2200). */
const CONFERE_E_ENTREGA = `confere que é você e, em até ${DIAS_DA_LEI} dias, entrega a cópia do que tiver no seu nome, ou diz que não tem nada.`;
/** Como a loja sabe que é a pessoa (CD-4). Sem isto, a IA dizia que não sabia, oferecia a equipe e voltava atrás no que já tinha dito (ERR-2200). */
const COMO_CONFERE =
  ' Só se ele perguntar como a loja confere quem é: ela manda um código para o telefone do cadastro, ou pede para ver um documento com foto na loja, sem tirar foto dele. '
  + 'Pela conversa ninguém pede documento, foto nem senha. Responda isso você mesmo, sem oferecer a equipe e sem voltar atrás no que já disse.';
const VAI_RECEBER =
  ' Se ele perguntar se vai mesmo receber, ou por onde, responda que sim: conferido que é ele, a loja entrega a cópia do que tiver no nome dele, impressa na loja ou por um '
  + 'link que abre com um código, e combina por aqui qual dos dois; ou diz que não tem nada. Nunca diga que não consegue confirmar, e não repita o prazo que já disse.';
const A_NOTA_FICA = 'A nota fiscal fica guardada, porque a lei manda.';
const COMO_VEIO = 'Mande o texto de paraOCliente como veio';
const SO_COM_O_SIM = 'Nada foi anotado ainda.';
const DE_NOVO = 'chame pedido_dos_dados de novo com aLojaFaz = true';
const CHAME_A_EQUIPE = 'Chame a equipe (chamar_atendente com tipo = humano) dizendo o que o cliente quer sobre os dados dele, e só diga que chamou se der certo.';

/** Chegou só com "é um pedido sobre os meus dados". */
export const perguntarOQue = (): RespostaDoPedido => ({
  ok: true, anotado: false,
  paraOCliente: 'Claro. O que você quer: que a loja apague os seus dados, uma cópia deles ou corrigir alguma coisa?',
  orientacao: `${COMO_VEIO} e termine com a linha OPCOES: Apagar os dados | Uma cópia | Corrigir. ${SO_COM_O_SIM}`,
});

/** A primeira volta de quem quer apagar, com "Oferecer primeiro o cardápio" ligado (CD-3). */
export const oferecerOCardapio = (): RespostaDoPedido => ({
  ok: true, anotado: false, oferece: 'cardapio',
  paraOCliente:
    `Dá para apagar agora mesmo, no cardápio: toque em Sua conta, depois em Perfil e em Excluir conta. Chega um código neste número. Se preferir, a loja apaga e `
    + `responde por aqui em até ${DIAS_DA_LEI} dias. ${A_NOTA_FICA} Quer apagar pelo cardápio ou prefere que a loja faça?`,
  orientacao: `${COMO_VEIO} e, no fim, o endereço que veio em link. Não ponha OPCOES. ${SO_COM_O_SIM} Se ele preferir que a loja faça, ${DE_NOVO}. Se ele for pelo cardápio, não anote nada.`,
});

const PERGUNTA: Record<Exclude<QuerPelaConversa, 'ofertas'>, string> = {
  apagar: `A loja pode apagar. Ela ${CONFERE_E_RESPONDE} ${A_NOTA_FICA} Posso anotar o seu pedido?`,
  copia: `A loja pode entregar uma cópia. Ela ${CONFERE_E_ENTREGA} Posso anotar o seu pedido?`,
  corrigir: `Quem corrige é a loja. Ela ${CONFERE_E_RESPONDE} Me conte o que está errado e como fica o certo, que eu anoto o pedido.`,
};
/** Quem mandou ficha ou trabalha na loja: o que sai e o que a lei manda guardar é outra conta, e quem diz é a loja. */
const PERGUNTA_DE_QUEM_NAO_E_CLIENTE = `Quem cuida disso é a loja. Ela ${CONFERE_E_RESPONDE} Posso anotar o seu pedido?`;

export const perguntarSePode = (quer: Exclude<QuerPelaConversa, 'ofertas'>, quem: QuemPelaConversa): RespostaDoPedido => ({
  ok: true, anotado: false,
  paraOCliente: quem === 'cliente' || quer !== 'apagar' ? PERGUNTA[quer] : PERGUNTA_DE_QUEM_NAO_E_CLIENTE,
  orientacao: quer === 'corrigir'
    ? `${COMO_VEIO}, sem OPCOES. ${SO_COM_O_SIM} Quando ele contar o que corrigir, ${DE_NOVO}.${COMO_CONFERE}`
    : `${COMO_VEIO} e termine com a linha OPCOES: Pode anotar | Agora não. ${SO_COM_O_SIM} Só com o sim dele, ${DE_NOVO}.${COMO_CONFERE}${quer === 'copia' ? VAI_RECEBER : ''}`,
});

export const anotado = (quer: QuerPelaConversa, o: { simulado?: true } = {}): RespostaDoPedido => ({
  ok: true, anotado: true, ...o,
  paraOCliente: `Combinado. Anotei o seu pedido. A loja ${quer === 'copia' ? `${CONFERE_E_ENTREGA} A resposta vem por aqui.` : CONFERE_E_RESPONDE}`,
  orientacao:
    `${COMO_VEIO} e siga ajudando no que ele precisar. Não diga se ele tem cadastro nem o que a loja tem dele, não peça documento, foto, CPF nem código, e não `
    + `chame a equipe por isto.${COMO_CONFERE}${quer === 'copia' ? VAI_RECEBER : ''}${o.simulado ? ' É uma conversa de teste: nada foi gravado.' : ''}`,
});

export const jaAnotado = (quer: QuerPelaConversa): RespostaDoPedido => ({
  ok: true, anotado: true,
  paraOCliente: `O seu pedido já está anotado. A loja responde por aqui em até ${DIAS_DA_LEI} dias, contados do dia em que você pediu.`,
  orientacao: `${COMO_VEIO}. Não diga se ele tem cadastro nem o que a loja tem dele. Se ele estiver esperando há mais tempo que isso, ou chateado, chame a equipe.${COMO_CONFERE}${quer === 'copia' ? VAI_RECEBER : ''}`,
});

/** Não quer mais receber: é o SAIR, que vale na hora e quem manda é a pessoa. Nunca vira pedido (V79). */
export const sairDasOfertas = (): RespostaDoPedido => ({
  ok: true, anotado: false,
  paraOCliente: 'Para parar de receber as ofertas, responda só SAIR. Vale na hora. Os avisos dos seus pedidos continuam.',
  orientacao: `${COMO_VEIO}, sem OPCOES. Isto não é um pedido sobre os dados: não anote nada e não diga que já saiu.`,
});

/** Direct, Messenger, comentários e o chat dos aplicativos: ali não se sabe quem é a pessoa. */
export const foraDaqui = (): RespostaDoPedido => ({ ok: false, anotado: false, motivo: 'canal', orientacao: `Por aqui não dá para saber quem é a pessoa, e nada foi anotado. ${CHAME_A_EQUIPE}` });
export const semAnotar = (motivo: 'falha' | 'indisponivel' | 'muitas_vezes'): RespostaDoPedido =>
  ({ ok: false, anotado: false, motivo, orientacao: `Não deu para anotar agora, e nada foi gravado. ${CHAME_A_EQUIPE}` });
