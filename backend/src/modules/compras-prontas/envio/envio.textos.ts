import { diaBr, diaPorExtenso, emLista, emReais } from '../quanto-pedir.textos';
import type { Canal, Decisao, NoTeto, PorQuePin, SituacaoDoEnvio } from './envio';

// O QUE O FORNECEDOR LÊ, e o que a pessoa lê antes e depois de mandar. As frases moram aqui, e a tela só as mostra.

const limpo = (t: string | null | undefined): string => (t ?? '').replace(/\s+/g, ' ').trim();

// ─── A mensagem ao fornecedor ────────────────────────────────────────────────

/** "Burger da Praça, loja Centro". A loja que já traz o nome da empresa vai sozinha. */
export function quemPede(empresa: string, loja: string): string {
  const [e, l] = [limpo(empresa), limpo(loja)];
  if (!l) return e;
  if (!e || l.toLowerCase().includes(e.toLowerCase())) return l;
  return `${e}, ${/^(loja|filial|unidade|matriz)\b/i.test(l) ? l : `loja ${l}`}`;
}

export type LinhaDaMensagem = { nome: string; marca: string | null; quanto: string };

export type PedidoParaMandar = {
  numero: number;
  /** Quem pede (`quemPede`). */
  de: string;
  fornecedor: string;
  contato: string | null;
  entregaEm: string;
  entregaAs: string | null;
  linhas: readonly LinhaDaMensagem[];
};

export const assuntoDoPedido = (p: Pick<PedidoParaMandar, 'numero' | 'de'>): string => `Pedido de compra nº ${p.numero}: ${limpo(p.de)}`;

/** Sem nenhum valor: o preço da última nota é só referência, e quem diz o preço é o fornecedor. */
export function textoDoPedido(p: PedidoParaMandar): string {
  const contato = limpo(p.contato);
  return [
    assuntoDoPedido(p),
    `Fornecedor: ${limpo(p.fornecedor)}${contato ? ` (a/c ${contato})` : ''}`,
    `Entrega: ${diaPorExtenso(p.entregaEm)}${p.entregaAs ? `, às ${p.entregaAs}` : ''}`,
    '',
    ...p.linhas.map((l) => `• ${limpo(l.nome)}${limpo(l.marca) ? ` (${limpo(l.marca)})` : ''}: ${l.quanto}`),
    '',
    'Pode confirmar por aqui?',
  ].join('\n');
}

export type CotacaoParaMandar = { de: string; /** "40 kg" */ quanto: string; produto: string; /** "kg": a medida do preço que se pergunta. */ medida: string };
export const oQueCota = (c: Pick<CotacaoParaMandar, 'quanto' | 'produto'>): string => `${c.quanto} de ${limpo(c.produto)}`;
export const assuntoDaCotacao = (de: string): string => `Pedido de preço: ${limpo(de)}`;
/** O mesmo texto a todos: nem o preço de outro fornecedor, nem o que a loja paga hoje, nem que há outros na conta. */
export const textoDaCotacao = (c: CotacaoParaMandar): string =>
  [`Olá. Aqui é ${limpo(c.de)}. Preciso de ${oQueCota(c)}.`, `Qual o preço por ${limpo(c.medida)}, o frete, o dia de entrega e o prazo de pagamento?`].join('\n');

// ─── Antes de mandar ─────────────────────────────────────────────────────────

/** "enviar 4", "enviar 1 e 2" */
export const fraseDeEnviar = (numeros: readonly number[]): string => `enviar ${emLista(numeros.map(String))}`;

const POR: Readonly<Record<Canal, string>> = { email: 'por e-mail', whatsapp: 'por WhatsApp' };
/** "Caio, por e-mail"; sem o nome no cadastro, "Boa Mesa, por e-mail". */
export const paraQuem = (canal: Canal, contato: string | null, fornecedor: string): string => `${limpo(contato) || limpo(fornecedor)}, ${POR[canal]}`;
/** O endereço, para a pessoa conferir. Do telefone, só o final e o dia em que ele aceitou receber. */
export const paraOnde = (canal: Canal, para: string, aceiteEm: string | null): string =>
  canal === 'email' ? para : `Final ${para.slice(-2)}.${aceiteEm ? ` Aceitou receber em ${diaBr(aceiteEm)}/${aceiteEm.slice(0, 4)}` : ''}`;

export type Linha = { titulo: string; texto: string };
/** O teto do dia nas duas linhas do diálogo. Quem não vê valores lê só se cabe ou não. */
export function tetoPorExtenso(t: NoTeto, tetoCentavos: number, semPreco: readonly string[], ver: boolean, manda: boolean): Linha {
  const pin = manda ? 'Por isso peço o PIN também.' : 'Quem manda é o presidente.';
  switch (t.situacao) {
    case 'sem_teto':
      return { titulo: manda ? 'Você ainda não fixou' : 'A loja ainda não tem', texto: pin };
    case 'cabe':
      return { titulo: 'Cabe', texto: ver ? `${emReais(t.somaCentavos)} de ${emReais(tetoCentavos)}, com o que já saiu hoje.` : 'Dentro do que a loja pode pedir por dia.' };
    case 'passa':
      return { titulo: ver ? `Passa em ${emReais(t.passaCentavos)}` : 'Passa', texto: pin };
    default:
      return { titulo: 'Não dá para saber', texto: `Sem preço de nota: ${emLista(semPreco)}. ${pin}` };
  }
}

/** Por que o PIN entra, além do teto: a frase que fica em cima do campo. */
export function porQueOPin(porque: readonly PorQuePin[], fornecedores: { novos: readonly string[]; mudaram: readonly string[] }): string[] {
  return [
    ...(porque.includes('cobranca') ? ['Toda cobrança pede o seu PIN de aprovação.'] : []),
    ...(porque.includes('novo') ? [`${emLista(fornecedores.novos)} ainda não ${fornecedores.novos.length > 1 ? 'entregaram' : 'entregou'} nada a você. Confira o contato antes de mandar.`] : []),
    ...(porque.includes('mudou')
      ? [`O contato de ${emLista(fornecedores.mudaram)} mudou desde o último envio. Se a mudança chegou por mensagem, ligue antes, no número que você já tinha.`]
      : []),
  ];
}

/** Por que quem olha não manda, ou pede ao presidente; nulo: ele manda. */
export function porQueNaoManda(d: Decisao): string | null {
  if (d.quem === 'manda') return null;
  if (d.quem === 'ninguem')
    return {
      perfil: 'Quem manda é o presidente ou o gerente da loja.',
      desligado: 'O presidente deixou os envios só com ele.',
      cobranca: 'Quem manda a cobrança é o presidente.',
    }[d.porque];
  return {
    sem_teto: 'A loja ainda não tem teto do dia. Até lá, quem manda é o presidente.',
    passa: 'Este pedido passa do teto do dia.',
    sem_preco: 'Há produto sem preço de nota: não dá para saber se o pedido cabe no teto do dia.',
    desligado: 'O presidente deixou os pedidos só com ele.',
  }[d.porque];
}

/** O que impede cada canal, e onde se resolve. */
export const IMPEDE = {
  sem_email: 'Falta o e-mail dele em Cadastros › Fornecedores.',
  sem_o_seu_email: 'Falta o seu e-mail: é nele que a resposta chega. Preencha em Cadastros › Colaboradores, no campo "E-mail (contato)".',
  email_fora: 'O Regem não está mandando e-mail agora.',
  sem_telefone: 'Falta o telefone dele em Cadastros › Fornecedores.',
  sem_aceite: 'Falta anotar que ele aceitou receber pelo WhatsApp da loja, em Cadastros › Fornecedores.',
  aceite_de_outro: 'O telefone dele mudou depois que ele aceitou receber pelo WhatsApp. Confirme com ele e anote de novo, em Cadastros › Fornecedores.',
  pediu_para_parar: 'Ele pediu para não receber mensagens da loja pelo WhatsApp.',
  sem_whatsapp: 'A loja não tem um WhatsApp ligado ao Regem.',
  sem_modelo: 'Falta mandar o modelo do pedido para a Meta aprovar. O presidente manda em Configurações › Compras.',
  modelo_em_analise: 'A Meta ainda está analisando o modelo do pedido.',
  modelo_recusado: 'A Meta não aprovou o modelo do pedido.',
} as const;
export type Impede = keyof typeof IMPEDE;
/** A cobrança tem o modelo dela na Meta: a mesma falta, dita com o nome certo. */
export const oQueImpede = (i: Impede, cobranca: boolean): string => (cobranca ? IMPEDE[i].replace('modelo do pedido', 'modelo da cobrança') : IMPEDE[i]);

// ─── Depois de mandar ────────────────────────────────────────────────────────

/**
 * O que se espera depois de mandar. Diz só o que o Regem faz: pelo WhatsApp da loja a resposta aparece sozinha; pelo e-mail ela vai a quem
 * mandou, e a pessoa marca. `ate`: "hoje, às 14:00".
 */
export const esperando = (canal: Canal, quemRecebeu: string, quemMandou: string | null, ate: string | null): string =>
  [
    ...(canal === 'email' ? [`A resposta vai para o e-mail de ${limpo(quemMandou) || 'quem mandou'}: quando ela chegar, marque aqui.`] : []),
    ...(ate ? [`Se ${quemRecebeu} não responder até ${ate}, aparece "Sem resposta".`] : []),
  ].join(' ');
export const NAO_RESPONDEU = (ate: string): string => `Era para responder até ${ate}, e não respondeu. Ligue para ele.`;

export const NAO_SEI = 'Não sei se a mensagem foi: a resposta do envio se perdeu no caminho. Confira com o fornecedor antes de mandar de novo.';
export const NAO_CHEGOU = 'O WhatsApp avisou que a mensagem não chegou a ele. Mande de outro jeito.';
/** Por que a mensagem não saiu, no que a pessoa resolve. O que o provedor respondeu fica no log. */
export const PORQUE_NAO_SAIU = {
  email_recusado: 'O e-mail dele não foi aceito. Confira o endereço em Cadastros › Fornecedores.',
  email_fora: 'O serviço de e-mail não aceitou a mensagem agora. Tente de novo daqui a pouco.',
  numero: 'Este telefone não está no WhatsApp. Confira em Cadastros › Fornecedores.',
  sem_whatsapp: 'O WhatsApp da loja não está ligado ao Regem.',
  whatsapp_recusou: 'O WhatsApp da loja não aceitou a mensagem. Confira se ele está ligado e tente de novo.',
} as const;
export const SAIU_SEM_ANOTAR = 'A mensagem saiu, e não consegui anotar. Não mande de novo: confira com o fornecedor.';
/** A mensagem foi, e um produto saiu do cadastro no meio: não há pedido para receber em Estoque › Pedidos. */
export const FOI_SEM_PEDIDO = 'A mensagem foi, mas o pedido não entrou em Estoque › Pedidos: um dos produtos saiu do cadastro. Faça o pedido em Novo pedido.';
export const conferiuQueNaoChegou = (quem: string | null): string => `${limpo(quem) || 'Alguém da loja'} conferiu com o fornecedor: não chegou.`;

/** O nome curto de cada situação: o selo da lista. */
export const SELOS: Readonly<Record<SituacaoDoEnvio, string>> = {
  mandando: 'Mandando',
  mandado: 'Esperando a resposta',
  respondido: 'Respondeu',
  sem_resposta: 'Sem resposta',
  nao_saiu: 'Não saiu',
  nao_sei: 'Não sei se foi',
  nao_entregue: 'Não chegou a ele',
};

/** O número e o endereço não vão para o log nem para o motivo que a pessoa lê. */
export const semEnderecos = (t: string): string => t.replace(/[^\s@<>"']+@[^\s@<>"']+/g, '(e-mail)').replace(/(?:\(\d{2,3}\)\s?|\+?\d)[\d\s().-]{6,}\d/g, '(número)');

/** Quem não vê valores não lê o preço que o fornecedor escreveu, nem o que a loja escreveu a ele. */
export const semDinheiro = (t: string, frase = 'Respondeu com valores: quem vê os valores em R$ lê o texto aqui.'): string => (/r\$|\d+[.,]\d{2}\b|\breais\b/i.test(t) ? frase : t);
