import { HORAS_DO_TETO, TETO_DO_ATENDENTE } from '../../cardapio/teto-do-atendente';
import type { LimiteDeCancelamentos } from '../../cardapio/limite-de-cancelamentos';
import { naLoja } from './catalogo';
import type { Loja } from './comum';

// O QUE JÁ SAI SOZINHO POR AJUSTE DA LOJA (SQ-11; aba "O que já sai sozinho" do protótipo `mockups/regem-mister-autorizacoes.html`): só leitura. Aqui
// moram os nomes, os limites e as contas puras; `sozinho.service.ts` lê o registro de cada coisa, e o ajuste continua na tela dele.
//
// Cada limite dito aqui é o que o código cumpre: o do atendente em `teto-do-atendente.ts` e `limite-de-cancelamentos.ts`, o das automáticas em
// `relacionamento.service.ts`. O que ninguém registra diz "Ainda não conto", nunca zero.

export const QUAIS = ['cancela', 'item', 'cupom', 'cpf', 'euvi', 'atende', 'andamento', 'certo', 'marketing', 'story', 'atraso'] as const;
export type Qual = (typeof QUAIS)[number];
export type TipoDoSozinho = 'dinheiro' | 'nota' | 'cliente';

const ATENDIMENTO = 'Delivery › Configurações › Atendimento';
const ROBO = 'Delivery › Configurações › Robô de atendimento';
const ABA = '/delivery/configuracoes?aba=';

interface Ficha {
  tipo: TipoDoSozinho;
  nome: string;
  faz: string;
  /** O limite em poucas palavras, para a lista. */
  limite: string;
  onde: string;
  abrir: string | null;
  /** O gerente não vê: é da empresa, e o ajuste é do presidente. */
  soPresidente?: true;
}
const EM_24_HORAS = (oQue: keyof typeof TETO_DO_ATENDENTE): string =>
  `Até ${TETO_DO_ATENDENTE[oQue].cliente} por cliente e ${TETO_DO_ATENDENTE[oQue].loja} na loja em ${HORAS_DO_TETO} horas.`;

export const FICHAS: Readonly<Record<Qual, Ficha>> = {
  cancela: {
    tipo: 'dinheiro', nome: 'Cancelar o pedido de quem desistiu', limite: 'Sem limite por dia', faz: 'O cliente pede, o atendente confirma e o Pix volta para quem pagou.',
    onde: `${ATENDIMENTO}, em "Pedido alterado"`, abrir: `${ABA}atendimento`,
  },
  item: {
    tipo: 'dinheiro', nome: 'Devolver no Pix o item tirado', limite: 'Só o valor daquele item', faz: 'O cliente tira um item já pago, e só o valor dele volta.',
    onde: `${ATENDIMENTO}, em "Pedido alterado"`, abrir: `${ABA}atendimento`,
  },
  cupom: {
    tipo: 'dinheiro', nome: 'Criar o cupom da campanha', limite: 'Só o que você aprovou no Liame', faz: 'O cupom que você aprovou no Liame nasce aqui, com o mesmo desconto e a mesma data.',
    onde: 'Configurações › Aplicativos conectados', abrir: '/integracoes', soPresidente: true,
  },
  cpf: {
    tipo: 'nota', nome: 'Trocar a nota para pôr o CPF', limite: 'Só no prazo que a SEFAZ dá', faz: 'O cliente esqueceu o CPF. O atendente cancela a nota e emite outra.',
    onde: `${ATENDIMENTO}, em "Pedido alterado"`, abrir: `${ABA}atendimento`,
  },
  euvi: {
    tipo: 'nota', nome: 'Dizer "eu vi" na nota de compra', limite: 'Não confirma e não paga nada', faz: 'Avisa a SEFAZ que você viu a nota. Com isso, ela chega inteira.',
    onde: 'Estoque › Notas de compra', abrir: '/operacao?aba=notas', soPresidente: true,
  },
  atende: {
    tipo: 'cliente', nome: 'Responder ao cliente', limite: 'Só sobre o pedido daquela conversa', faz: 'O atendente responde, monta o pedido e chama a equipe quando não resolve.',
    onde: ATENDIMENTO, abrir: `${ABA}atendimento`,
  },
  andamento: {
    tipo: 'cliente', nome: 'Contar o andamento do pedido', limite: 'Uma mensagem a cada mudança', faz: 'Em produção, pronto, saiu para a entrega e entregue.',
    onde: 'Não tem ajuste. Faz parte do pedido', abrir: null,
  },
  certo: {
    tipo: 'cliente', nome: 'Perguntar "Chegou tudo certo?"', limite: 'Uma vez por pedido', faz: 'Depois da entrega, com dois botões para o cliente responder.',
    onde: ROBO, abrir: `${ABA}robo`,
  },
  marketing: {
    tipo: 'cliente', nome: 'Cashback, aniversário e "sentimos sua falta"', limite: 'Com limite por dia', faz: 'Sai no horário que você escolheu. Quem responde SAIR não recebe mais ofertas.',
    onde: 'Delivery › Marketing › Automáticas', abrir: '/marketing',
  },
  story: {
    tipo: 'cliente', nome: 'Agradecer quem marca a loja no story', limite: 'Uma mensagem por marcação', faz: 'Um obrigado no Direct. Se a foto mostra um problema, vira um caso para a equipe.',
    onde: `${ATENDIMENTO}, em "Instagram"`, abrir: `${ABA}atendimento`,
  },
  atraso: {
    tipo: 'cliente', nome: 'Avisar que o pedido atrasou', limite: 'Uma vez por pedido', faz: 'Sai quando passa do tempo prometido.',
    onde: ROBO, abrir: `${ABA}robo`,
  },
};

/** O que a loja tem ligado agora. O que não está ligado só aparece se saiu neste mês. */
export interface Ligados {
  /** O atendente do Regem responde nesta empresa. */
  atendente: boolean;
  cancela: boolean;
  item: boolean;
  cpf: boolean;
  certo: boolean;
  atraso: boolean;
  euvi: boolean;
  marketing: boolean;
  story: boolean;
  /** O Liame ligado com a permissão de criar cupom. */
  cupom: boolean;
  cancelaPorDia: LimiteDeCancelamentos;
  /** Quantas mensagens por dia as automáticas mandam, na empresa inteira. */
  marketingPorDia: number;
  tetoDasCampanhas: boolean;
}
export function estaLigado(q: Qual, l: Ligados): boolean {
  if (q === 'andamento') return true;
  if (q === 'atende') return l.atendente;
  if (q === 'cancela' || q === 'item' || q === 'cpf') return l.atendente && l[q];
  return l[q];
}

/** O que o registro diz de uma loja (nula: sem loja no registro). `em24`: nas últimas 24 horas. */
export interface Contagem {
  loja: string | null;
  mes: number;
  hoje: number;
  em24: number;
  centavos: number;
}
/** `nao`: ninguém registra. `erro`: o registro não respondeu agora. */
export type Contado = Contagem[] | 'nao' | 'erro';

export interface LinhaSozinha {
  id: Qual;
  tipo: TipoDoSozinho;
  nome: string;
  limite: string;
  /** O limite inteiro, para a gaveta. */
  regra: string;
  faz: string;
  onde: string;
  abrir: string | null;
  ligado: boolean;
  conta: 'contado' | 'nao' | 'erro';
  mes: number | null;
  hoje: number | null;
  /** De quantas por dia: só quando o que saiu e o limite são da mesma loja, ou da mesma empresa. */
  de: number | null;
  cheio: { titulo: string; texto: string } | null;
  /** Quanto voltou aos clientes no mês. Só o presidente recebe. */
  centavos: number | null;
}

const EQUIPE = 'O próximo vai para a equipe, no Atendimento.';
const soma = (c: readonly Contagem[], de: (x: Contagem) => number): number => c.reduce((t, x) => t + de(x), 0);
const emCadaLoja = (n: number, lojas: readonly Loja[]): string => `Até ${n} por dia${lojas.length > 1 ? ' em cada loja' : ''}`;
function limiteDe(q: Qual, l: Ligados, lojas: readonly Loja[]): { limite: string; regra: string } {
  const f = FICHAS[q].limite;
  if (q === 'cancela')
    return l.cancelaPorDia ? { limite: emCadaLoja(l.cancelaPorDia, lojas), regra: `${emCadaLoja(l.cancelaPorDia, lojas)}. O próximo vai para a equipe.` } : { limite: f, regra: `${f}. Quando você quiser, escolha 3, 5 ou 10.` };
  if (q === 'item') return { limite: f, regra: `${f}. ${EM_24_HORAS('devolucoes')}` };
  if (q === 'cpf') return { limite: f, regra: `${f}. ${EM_24_HORAS('trocasDeNota')}` };
  if (q === 'marketing') return { limite: `Até ${l.marketingPorDia} por dia`, regra: `Até ${l.marketingPorDia} por dia, somando todas.${l.tetoDasCampanhas ? ' Contam no teto das campanhas.' : ''}` };
  return { limite: f, regra: `${f}.` };
}

/** Em quais lojas o limite chegou, e o que acontece com o próximo. */
function cheioDe(q: Qual, l: Ligados, contado: readonly Contagem[], lojas: readonly Loja[]): LinhaSozinha['cheio'] {
  const nas = (passou: (c: Contagem) => boolean, titulo: string): LinhaSozinha['cheio'] => {
    const cheias = contado.filter(passou);
    if (!cheias.length) return null;
    const nomes = lojas.filter((x) => cheias.some((c) => c.loja === x.id)).map((x) => naLoja(x.nome));
    return { titulo: lojas.length > 1 && nomes.length ? `${titulo} ${nomes.join(' e ')}` : titulo, texto: EQUIPE };
  };
  if (q === 'cancela' && l.cancelaPorDia) return nas((c) => c.hoje >= l.cancelaPorDia!, 'O limite de hoje chegou');
  if (q === 'cpf') return nas((c) => c.em24 >= TETO_DO_ATENDENTE.trocasDeNota.loja, `O limite de ${HORAS_DO_TETO} horas chegou`);
  if (q === 'marketing' && soma(contado, (c) => c.hoje) >= l.marketingPorDia) return { titulo: 'O limite de hoje chegou', texto: 'Hoje não sai mais nenhuma.' };
  return null;
}

/** A linha do quadro. O que está desligado e não saiu neste mês não aparece: não sai sozinho. */
export function linhaSozinha(q: Qual, contado: Contado, l: Ligados, v: { presidente: boolean; lojas: readonly Loja[]; empresaInteira: boolean }): LinhaSozinha | null {
  const f = FICHAS[q];
  if (f.soPresidente && !v.presidente) return null;
  const ligado = estaLigado(q, l);
  const lido = typeof contado === 'string' ? null : contado;
  const mes = lido ? soma(lido, (c) => c.mes) : null;
  if (!ligado && !mes) return null;
  const de = q === 'cancela' && v.lojas.length === 1 ? l.cancelaPorDia : q === 'marketing' && v.empresaInteira ? l.marketingPorDia : null;
  return {
    id: q, tipo: f.tipo, nome: f.nome, ...limiteDe(q, l, v.lojas), faz: f.faz, onde: f.onde, abrir: f.abrir, ligado, conta: typeof contado === 'string' ? contado : 'contado', mes,
    hoje: lido ? soma(lido, (c) => c.hoje) : null, de: ligado ? de : null, cheio: ligado && lido ? cheioDe(q, l, lido, v.lojas) : null,
    centavos: v.presidente && lido && (q === 'cancela' || q === 'item') ? soma(lido, (c) => c.centavos) : null,
  };
}

const ORDEM: Readonly<Record<TipoDoSozinho, number>> = { dinheiro: 0, nota: 1, cliente: 2 };
/** O que mexe com dinheiro primeiro; dentro do tipo, o que mais saiu. */
export const emOrdem = (a: LinhaSozinha, b: LinhaSozinha): number => ORDEM[a.tipo] - ORDEM[b.tipo] || (b.mes ?? -1) - (a.mes ?? -1) || QUAIS.indexOf(a.id) - QUAIS.indexOf(b.id);

export interface SomaDoMes {
  /** Quantas vezes, por tipo. Nula: nenhuma linha dele foi contada. */
  cliente: number | null;
  dinheiro: number | null;
  nota: number | null;
  /** Com autorização assinada. */
  assinada: number;
  /** O que ficou de fora da soma, pelo nome. */
  semContar: string[];
}
export function somaDoMes(linhas: readonly LinhaSozinha[], assinada: number): SomaDoMes {
  const de = (tipo: TipoDoSozinho): number | null => {
    const contadas = linhas.filter((x) => x.tipo === tipo && x.mes !== null);
    return contadas.length || !linhas.some((x) => x.tipo === tipo) ? contadas.reduce((t, x) => t + x.mes!, 0) : null;
  };
  return { cliente: de('cliente'), dinheiro: de('dinheiro'), nota: de('nota'), assinada, semContar: linhas.filter((x) => x.mes === null).map((x) => x.nome) };
}
