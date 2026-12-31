// QUEM TEVE PROBLEMA (fase RC3; protótipo `mockups/regem-avaliacoes-e-clientes.html`; mig 662): o que o servidor devolve
// (`backend/src/modules/avaliacoes-resposta/problemas`) e as contas que só arrumam o texto na tela. Quem teve problema, o que vai junto, o que cabe
// no limite e até quando a conversa está aberta chegam decididos. O gerente não recebe valor em reais: onde ele viria, vem nulo.
import type { TomDoTopo } from './avaliacoes';
import { comMaiuscula, emReais, nomeDoMes, quantos } from './conciliacao';
import { diaCurto, type Tom } from './prazos-pessoas';

export type SituacaoDoProblema = 'mandar' | 'conferir' | 'fechada' | 'mandada' | 'voltou' | 'nao';
export type MotivoDoProblema = 'atraso' | 'faltou' | 'errado' | 'murcha' | 'frio' | 'embalagem' | 'entregador' | 'cobranca';
export type RespostaDaCozinha = 'saiu_sem' | 'saiu_certo' | 'ninguem_lembra';
export type PorQueNaoMandar = 'falei' | 'nao_foi_erro' | 'outro';
export type Quando = { dia: string; hora: string };

/** `conversaAte`: "hoje, às 21:20". Vazio: não há hora para fechar, ou a conversa já fechou. */
export interface LinhaDoProblema {
  id: string;
  nome: string;
  pedido: string | null;
  lojaId: string | null;
  loja: string | null;
  dia: string;
  hora: string;
  motivo: MotivoDoProblema | null;
  motivoNome: string;
  oQue: string;
  /** "Pede toda semana". Nulo: a pessoa pediu para não ser analisada. */
  costume: string | null;
  junto: string;
  sit: SituacaoDoProblema;
  situacao: string;
  conversaAte: string;
  voltouDia: string | null;
  /** O WhatsApp não confirmou a mensagem. */
  incerta: boolean;
  pedidoDoGerente: boolean;
}

export interface Brinde {
  chave: string;
  nome: string;
  /** Em centavos. Nulo para o gerente. */
  valor: number | null;
  valeDias: number;
  marca: string;
}
/** `passa`: o nome do primeiro que não cabe por problema, para a pessoa saber por que ele não está ali. */
export interface Trocas {
  itens: Brinde[];
  passa: string | null;
  porQue: string | null;
}

export interface ProblemaAberto extends Omit<LinhaDoProblema, 'junto'> {
  topo: { tom: TomDoTopo; titulo: string; texto: string };
  passos: [string, string][];
  porQue: string | null;
  quemConfirmou: 'regem' | 'equipe' | null;
  nota: number | null;
  /** O que o cliente escreveu: só leitura, sempre como citação. */
  comentario: string | null;
  quemE: { costume: string; pedidos: number; reclamacoes: string } | null;
  naoAnalisar: boolean;
  casoId: string | null;
  casoAberto: boolean;
  prazoDaLei: string;
  conferencia: ({ resposta: RespostaDaCozinha; por: string | null } & Quando) | null;
  dispensa: ({ motivo: PorQueNaoMandar; por: string | null } & Quando) | null;
  fotoPedida: Quando | null;
  esperando: Quando | null;
  pediramAoPresidente: ({ por: string | null } & Quando) | null;
  mensagem: { texto: string; letras: { min: number; max: number } } | null;
  junto: { brinde: Brinde | null; porQue: string | null } | null;
  /** `modelo`: como está na Meta o texto da mensagem paga. `preco`: em centavos, com uma casa; nulo para o gerente. */
  paga: { modelo: string | null; frase: string; preco: number | null } | null;
  podeMandar: boolean;
  podePedirAoPresidente: boolean;
  podePedirFoto: boolean;
  /** Não vai mais mensagem por aqui, e a loja ainda pode contar que falou com a pessoa. */
  podeEncerrar: boolean;
  podeVoltarAtras: boolean;
  desculpa: {
    situacao: 'mandando' | 'mandada' | 'incerta';
    texto: string | null;
    brinde: string | null;
    valor: number | null;
    valeAte: string | null;
    /** Nulo: foi pelo botão do caso, em Atendimento. */
    via: 'conversa' | 'modelo' | null;
    dia: string;
    hora: string;
    por: string | null;
  } | null;
  naoSaiu: ({ motivo: string | null } & Quando) | null;
  voltou: Quando | null;
  versao: number;
}

type Valores = { caso: number; diasPorCliente: number; dia: number; mes: number };
export type OpcoesDoLimite = { [K in keyof Valores]: number[] };
interface LimiteDeTodos {
  definido: boolean;
  diasPorCliente: number | null;
  /** "2027-01" */
  mes: string;
}
export interface LimiteDoPresidente extends LimiteDeTodos {
  valores: (Valores & { saiuNoMes: number }) | null;
  quemDeu: { nome: string; valor: number; brindes: number }[];
  sugerido: Valores;
  opcoes: OpcoesDoLimite;
  em: string | null;
  por: string | null;
  versao: number;
}
export interface LimiteDoGerente extends LimiteDeTodos {
  temHoje?: boolean;
  temNoMes?: boolean;
  voceMandou?: number;
}
export const ehDoPresidente = (l: LimiteDoPresidente | LimiteDoGerente): l is LimiteDoPresidente => 'opcoes' in l;

interface QuemVoltou {
  gente: number;
  voltaram: number;
  /** "68%". Vazia com pouca gente: os números ficam ao lado, sem a porcentagem. */
  parte: string;
}
export interface TelaDosProblemas {
  hoje: string;
  lojas: { id: string; nome: string }[];
  todasAsLojas: boolean;
  ehPresidente: boolean;
  podeMandar: boolean;
  whatsapp: string | null;
  faixa: { tom: Tom; titulo: string; texto: string } | null;
  pedem: { id: string; loja: string | null; sit: SituacaoDoProblema; titulo: string; texto: string }[];
  outrosPedem: number;
  limite: LimiteDoPresidente | LimiteDoGerente;
  valeu: { dias: number; com: QuemVoltou; sem: QuemVoltou };
  /** Quem reclamou de ter passado mal: é outro cuidado, em Atendimento, e nunca entra nesta lista. */
  deSaude: number;
  contagem: Record<SituacaoDoProblema | 'todos', number>;
  total: number;
  itens: LinhaDoProblema[];
  mais: boolean;
}

// ─── os filtros ─────────────────────────────────────────────────────────────

export interface FiltrosDosProblemas {
  sit: SituacaoDoProblema | '';
  motivo: MotivoDoProblema | '';
  busca: string;
}
export const SEM_FILTRO: FiltrosDosProblemas = { sit: '', motivo: '', busca: '' };
export const MOTIVOS_DO_FILTRO: { v: MotivoDoProblema; rotulo: string }[] = [
  { v: 'atraso', rotulo: 'Atraso' },
  { v: 'faltou', rotulo: 'Faltou algo' },
  { v: 'errado', rotulo: 'Veio trocado' },
  { v: 'murcha', rotulo: 'Batata murcha' },
  { v: 'frio', rotulo: 'Chegou frio' },
  { v: 'embalagem', rotulo: 'Embalagem' },
  { v: 'entregador', rotulo: 'Entregador' },
  { v: 'cobranca', rotulo: 'Cobrança' },
];
const SITUACOES: { sit: SituacaoDoProblema; rotulo: string; tom?: 'aviso' }[] = [
  { sit: 'mandar', rotulo: 'Mandar a desculpa', tom: 'aviso' },
  { sit: 'conferir', rotulo: 'Falta conferir', tom: 'aviso' },
  { sit: 'fechada', rotulo: 'Conversa fechada' },
  { sit: 'mandada', rotulo: 'Mandada' },
  { sit: 'voltou', rotulo: 'Voltou a pedir' },
  { sit: 'nao', rotulo: 'Não mandada' },
];
export const situacoesNaTela = (contagem: TelaDosProblemas['contagem']) => SITUACOES.map((s) => ({ ...s, n: contagem[s.sit] }));
export const TOM_DO_PROBLEMA: Readonly<Record<SituacaoDoProblema, Tom>> = { mandar: 'warn', conferir: 'ouro', fechada: 'neu', mandada: 'info', voltou: 'ok', nao: 'neu' };

// ─── o que a tela escreve ───────────────────────────────────────────────────

export const quandoFoi = (q: Quando): string => `${diaCurto(q.dia)} às ${q.hora}`;
/** "Loja Centro · pedido 1131" */
export const ondeFoi = (p: Pick<LinhaDoProblema, 'loja' | 'pedido'>): string => [p.loja, p.pedido && `pedido ${p.pedido}`].filter(Boolean).join(' · ');
/** Para quem não vê a linha. A mesma pessoa pode estar duas vezes: o pedido diz qual. */
export const nomeDaLinha = (p: Pick<LinhaDoProblema, 'nome' | 'pedido'>): string => (p.pedido && !p.nome.includes(p.pedido) ? `${p.nome}, pedido ${p.pedido}` : p.nome);
/** Embaixo da situação: até quando a conversa está aberta, quando voltou, ou o que ficou pendente. */
export function apoioDaSituacao(p: LinhaDoProblema): string {
  if (p.incerta) return 'O WhatsApp não confirmou';
  if (p.pedidoDoGerente) return 'O gerente pediu a sua resposta';
  if (p.conversaAte) return `Conversa aberta até ${p.conversaAte}`;
  return p.voltouDia ? `Em ${diaCurto(p.voltouDia)}` : '';
}

/** A linha do alto: de que loja é a tela e quantas desculpas faltam. */
export function ondeEQuantas(t: TelaDosProblemas): string {
  const loja = t.todasAsLojas ? 'Todas as lojas' : (t.lojas[0]?.nome ?? '');
  const faltam = t.contagem.mandar;
  return [loja, faltam ? `${quantos(faltam, 'desculpa', 'desculpas')} para mandar` : 'nenhuma desculpa para mandar'].filter(Boolean).join(' · ');
}

/** Os pares do quadro "O limite", com o que cada um pode ver. */
export function paresDoLimite(t: Pick<TelaDosProblemas, 'limite' | 'hoje' | 'lojas'>): [string, string][] {
  const { limite: l } = t;
  const mes = nomeDoMes(l.mes, t.hoje);
  const pares: [string, string][] = l.diasPorCliente ? [['Por cliente', `1 a cada ${l.diasPorCliente} dias`]] : [];
  if (ehDoPresidente(l)) {
    if (!l.valores) return pares;
    const { caso, dia, saiuNoMes } = l.valores;
    pares.push(['Por problema', `Até ${emReais(caso)}`], ['Por dia, em cada loja', `Até ${emReais(dia)}`], [comMaiuscula(mes), `${emReais(saiuNoMes)} de ${emReais(l.valores.mes)}`]);
    return [...pares, ...l.quemDeu.map((q): [string, string] => [`${q.nome} deu`, `${emReais(q.valor)}, em ${quantos(q.brindes, 'brinde', 'brindes')}`])];
  }
  const espaco = (tem: boolean | undefined) => (tem ? 'Tem espaço' : 'Acabou');
  return [...pares, ['Hoje', espaco(l.temHoje)], [`Em ${mes}`, espaco(l.temNoMes)], ['Você mandou', l.voceMandou ? quantos(l.voceMandou, 'brinde', 'brindes') : 'Nenhum brinde']];
}

/** "68% voltaram a pedir (15 de 22)"; com pouca gente, só os números. */
export function oQueVoltou(q: QuemVoltou): string {
  if (!q.gente) return 'Ninguém ainda';
  const conta = `${q.voltaram} de ${q.gente}`;
  return q.parte ? `${q.parte} voltaram a pedir (${conta})` : `${conta} ${q.voltaram === 1 ? 'voltou' : 'voltaram'} a pedir. Ainda não dá para dizer`;
}

/** O nome do brinde, com o preço do cardápio para quem o vê. */
export const brindeEscrito = (b: { nome: string; valor: number | null }): string => (b.valor === null ? b.nome : `${b.nome}, ${emReais(b.valor)}`);
/** A mensagem paga custa centavos: arredonda para cima, para nunca parecer mais barata. */
export const precoDaMensagem = (preco: number | null): string => (preco === null ? '' : emReais(Math.max(1, Math.ceil(preco))));

export const NOME_DO_NAO: Readonly<Record<PorQueNaoMandar, string>> = { falei: 'Já falei com a pessoa', nao_foi_erro: 'Não foi erro da loja', outro: 'Outro motivo' };
export const O_QUE_A_COZINHA_DISSE: Readonly<Record<RespostaDaCozinha, string>> = { saiu_sem: 'O erro foi da loja', saiu_certo: 'O pedido saiu certo', ninguem_lembra: 'Ninguém lembra. Na dúvida, a loja ficou com o cliente' };
/** Por onde a desculpa saiu, quando não foi pela conversa aberta. */
export const porOndeSaiu = (via: 'conversa' | 'modelo' | null): string => (via === 'conversa' ? '' : via === 'modelo' ? 'Pela mensagem paga' : 'Pelo caso, em Atendimento');

/** O texto da mensagem paga na Meta: nulo quando já pode ir. */
export function oQueFaltaNaMeta(modelo: string | null): { titulo: string; texto: string; pedir: boolean } | null {
  if (modelo === 'aprovado') return null;
  if (modelo === 'pendente') return { titulo: 'A Meta ainda está lendo o texto', texto: 'Costuma levar minutos, e pode levar um dia. Enquanto isso, a mensagem paga não sai.', pedir: false };
  if (modelo === 'rejeitado' || modelo === 'pausado')
    return { titulo: modelo === 'pausado' ? 'A Meta pausou o texto da mensagem paga' : 'A Meta recusou o texto da mensagem paga', texto: 'Dá para pedir de novo. Enquanto isso, só com a conversa aberta.', pedir: true };
  return { titulo: 'Falta a Meta liberar o texto', texto: 'A mensagem paga sai com um texto que a Meta aprova uma vez só.', pedir: true };
}
