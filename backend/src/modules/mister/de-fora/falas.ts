import type { BotaoDoAviso, FeitoPeloMister, ProntoPeloMister } from '../../../common/pelo-mister';
import type { Linha } from './banco';
import { doSistema, doTipo, type AcaoDeFora, type TipoDeFora } from './catalogo';
import { ateQuando, desdeQuando, emQueHora, nomeDeFora } from './contas';
import { oAparelho, POR_QUE_JA_SE_SABE, type JaSeSabe } from './o-que-o-regem-sabe';

// O QUE SE DIZ DAS SUGESTÕES DE FORA — puras: o aviso, o que cada botão mostra antes, e a resposta do toque.
//
//  • Toda frase é do Regem. Do outro sistema entram só os valores: a hora, o motivo (uma palavra do catálogo) e o nome do aparelho ou da campanha, sempre
//    entre aspas. O nome do item é o do cardápio do Regem.
//  • Quem contou e a hora da leitura vão sempre no fim: "Veio do Orzuni, às 19h42."
//  • O dinheiro da campanha não entra no aviso: só na conversa, para quem vê valores.

/** Uma sugestão com o nome que a pessoa lê. */
export interface Dita {
  linha: Linha;
  nome: string;
}
/** `loja`: o nome dela, só na empresa com mais de uma. */
export interface Onde {
  loja: string | null;
  fuso: string | null;
  agora: Date;
}
/** O que vai com o botão: o que a mensagem mostrou, uma por uma, com a impressão do que se viu. */
export interface Ditado {
  tipo: TipoDeFora;
  itens: { id: string; marca: string }[];
}

export const ONDE_SE_RELIGA = 'Delivery › Gestão do catálogo';
export const ROTA_DO_CATALOGO = '/catalogo';
export const ONDE_SE_CONSERTA = 'Tarefas › Manutenção, em Pedidos';
export const ROTA_DA_MANUTENCAO = '/manutencao';

const NOMES_NO_AVISO = 3;
/** O que o botão vai fazer aparece item por item: são no máximo 20 abertas de cada sistema (`porta.service.ts`). */
const NOMES_NO_PEDIDO = 20;
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
export const junta = (l: readonly string[]): string => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
const lista = (nomes: readonly string[], ate: number): string => (nomes.length > ate ? `${nomes.slice(0, ate).join(', ')} e mais ${nomes.length - ate}` : junta(nomes));
const numero = (n: number): string => n.toLocaleString('pt-BR');

/** O nome de quem não é do Regem sai entre aspas. */
export function nomeDito(l: Linha, noRegem: string | null | undefined): string {
  if (l.tipo === 'cardapio.item_fora_do_ar') return nomeDeFora(noRegem, 60) || `"${nomeDeFora(l.conteudo.fatos.produto_nome, 60) || 'item sem nome'}"`;
  return `"${nomeDeFora(l.conteudo.fatos[l.tipo === 'campanha.espera_aprovacao' ? 'campanha_nome' : 'aparelho_nome'], 60) || 'sem nome'}"`;
}

const fato = (l: Linha, nome: string): string | null => (l.conteudo.fatos[nome] === undefined ? null : String(l.conteudo.fatos[nome]));
function motivoDito(l: Linha): string | null {
  const f = doTipo(l.tipo).fatos.motivo;
  const v = fato(l, 'motivo');
  return f?.forma === 'motivo' && v && Object.prototype.hasOwnProperty.call(f.frases, v) ? f.frases[v] : null;
}
/** O que só se acerta no iFood não ganha o botão de religar. */
export const daParaReligar = (l: Linha): boolean => l.tipo === 'cardapio.item_fora_do_ar' && ['pausado', null].includes(fato(l, 'motivo'));

/** "está pausado no iFood desde as 19h42". */
export function oQueHouve(l: Linha, o: Pick<Onde, 'agora' | 'fuso'>): string {
  const desde = fato(l, 'desde');
  const quando = desde ? ` ${desdeQuando(desde, o.agora, o.fuso)}` : '';
  if (l.tipo === 'campanha.espera_aprovacao') {
    const [pessoas, ate] = [Number(l.conteudo.fatos.pessoas ?? 0), fato(l, 'vence_em')];
    return `vai para ${numero(pessoas)} ${pessoas === 1 ? 'pessoa' : 'pessoas'}${quando ? `, e espera${quando}` : ''}${ate ? `. Dá para aprovar ${ateQuando(ate, o.agora, o.fuso)}` : ''}`;
  }
  const m = motivoDito(l);
  if (l.tipo !== 'cardapio.item_fora_do_ar') return `${m ?? 'parou'}${quando}`;
  return quando ? `${m ?? 'saiu do ar no iFood'}${m ? ',' : ''}${quando}` : (m ?? 'saiu do ar no iFood');
}

/** "Veio do Orzuni, às 19h42." A hora é a da leitura dele. */
export function deOndeVeio(ls: readonly Linha[], o: Pick<Onde, 'agora' | 'fuso'>): string {
  const lido = ls.map((l) => l.lidoEm).sort()[ls.length - 1];
  return `Veio ${doSistema(ls[0].sistema)}, ${emQueHora(lido, o.agora, o.fuso)}.`;
}

const PARADOS: Record<'totem.parado' | 'tv.parada', { um: string; varios: string; semResposta: [string, string] }> = {
  'totem.parado': { um: 'Totem parado', varios: 'totens parados', semResposta: ['o totem continua parado', 'os totens continuam parados'] },
  'tv.parada': { um: 'TV parada', varios: 'TVs paradas', semResposta: ['a TV continua parada', 'as TVs continuam paradas'] },
};

/** O aviso de um grupo. Uma sugestão diz o que houve; várias são a contagem e os três primeiros nomes. */
export function avisoDoGrupo(tipo: TipoDeFora, ds: readonly Dita[], o: Onde): { titulo: string; detalhe: string; semResposta: string } {
  const ls = ds.map((d) => d.linha);
  const naLoja = o.loja ? ` · ${o.loja}` : '';
  const [uma] = ds;
  const so = ds.length === 1;
  const veio = deOndeVeio(ls, o);
  const nomes = lista(ds.map((d) => d.nome), NOMES_NO_AVISO);
  if (tipo === 'cardapio.item_fora_do_ar') {
    const religam = ls.filter(daParaReligar).length;
    const semReligar = religam === ls.length ? null : so ? 'Isto não se resolve religando por aqui: acerta-se no iFood.' : religam ? `Dá para religar ${religam} por aqui; nos outros, o motivo se acerta no iFood.` : 'Nenhum deles se resolve religando por aqui: acerta-se no iFood.';
    return {
      titulo: `${so ? `Fora do ar no iFood: ${uma.nome}` : `${ds.length} itens fora do ar no iFood`}${naLoja}`,
      detalhe: [so ? `${maiuscula(oQueHouve(uma.linha, o))}.` : `${nomes}.`, `No Regem, ${so ? 'ele está' : 'eles estão'} à venda.`, semReligar, veio].filter(Boolean).join(' '),
      semResposta: so ? 'o item continua fora do ar no iFood' : 'os itens continuam fora do ar no iFood',
    };
  }
  if (tipo === 'campanha.espera_aprovacao')
    return {
      titulo: so ? `Campanha esperando a sua aprovação: ${uma.nome}${naLoja}` : `${ds.length} campanhas esperando a sua aprovação${naLoja}`,
      detalhe: [so ? `${maiuscula(oQueHouve(uma.linha, o))}.` : `${nomes}.`, 'Nada sai sem a sua aprovação, que é no RegemCast.', veio].join(' '),
      semResposta: so ? 'a campanha não sai' : 'as campanhas não saem',
    };
  const p = PARADOS[tipo];
  return {
    titulo: `${so ? `${p.um}: ${uma.nome}` : `${ds.length} ${p.varios}`}${naLoja}`,
    detalhe: [so ? `${maiuscula(oQueHouve(uma.linha, o))}.` : `${nomes}.`, veio].join(' '),
    semResposta: p.semResposta[so ? 0 : 1],
  };
}

// ─── O que cada botão mostra e faz ───────────────────────────────────────────

const ditado = (tipo: TipoDeFora, ds: readonly Dita[]): Record<string, unknown> => ({ tipo, itens: ds.map((d) => ({ id: d.linha.id, marca: d.linha.marca })) }) satisfies Ditado & Record<string, unknown>;
const daLoja = (o: Onde): string[] => (o.loja ? [`Loja: ${o.loja}`] : []);
/** O assunto: dois pedidos da mesma pessoa sobre as mesmas sugestões são um só. */
const alvo = (ds: readonly Dita[]): string => `sugestao:${ds[0].linha.grupo ?? ds[0].linha.id}`;

export function prontoDaAcao(acao: AcaoDeFora, tipo: TipoDeFora, ds: readonly Dita[], o: Onde): ProntoPeloMister {
  const base = { lojaId: ds[0].linha.lojaId, alvo: alvo(ds), ditado: ditado(tipo, ds) };
  const nomes = lista(ds.map((d) => d.nome), NOMES_NO_PEDIDO);
  const so = ds.length === 1;
  if (acao === 'sugestao_religar')
    return { ...base, titulo: 'Religar no iFood', linhas: [so ? `Item: ${nomes}` : `${ds.length} itens: ${nomes}`, ...daLoja(o), 'O preço e o cadastro ficam como estão'] };
  if (acao === 'sugestao_manutencao')
    return { ...base, titulo: 'Pedir a manutenção', linhas: [`${so ? 'Aparelho' : `${ds.length} aparelhos, um pedido para cada`}: ${nomes}`, ...daLoja(o), `O pedido aparece em ${ONDE_SE_CONSERTA}`] };
  return { ...base, titulo: 'Deixar como está', linhas: [nomes, ...daLoja(o), 'Não aviso de novo enquanto for a mesma vez'] };
}

/** Até três, na ordem em que se usa. */
export function botoesDoGrupo(tipo: TipoDeFora, ds: readonly Dita[], o: Onde): BotaoDoAviso[] {
  const deixar: BotaoDoAviso = { titulo: 'Deixar como está', faz: { acao: 'sugestao_deixar', pronto: prontoDaAcao('sugestao_deixar', tipo, ds, o) } };
  if (tipo === 'cardapio.item_fora_do_ar') {
    const religam = ds.filter((d) => daParaReligar(d.linha));
    const religar: BotaoDoAviso[] = religam.length
      ? [{ titulo: religam.length === 1 ? 'Religar no iFood' : `Religar os ${religam.length}`, faz: { acao: 'sugestao_religar', pronto: prontoDaAcao('sugestao_religar', tipo, religam, o) } }]
      : [];
    return [...religar, deixar, VER_NO_CATALOGO];
  }
  if (tipo === 'campanha.espera_aprovacao') return [{ titulo: 'Abrir o RegemCast', fora: 'regemcast', diz: 'A aprovação é lá, com o seu acesso do RegemCast.' }, deixar];
  return [{ titulo: 'Pedir a manutenção', faz: { acao: 'sugestao_manutencao', pronto: prontoDaAcao('sugestao_manutencao', tipo, ds, o) } }, deixar];
}
export const VER_NO_CATALOGO: BotaoDoAviso = { titulo: 'Ver no Regem', rota: ROTA_DO_CATALOGO, diz: `Está em ${ONDE_SE_RELIGA}.` };

// ─── A resposta do toque ─────────────────────────────────────────────────────

export const PERDEU: FeitoPeloMister = { feito: false, texto: 'o seu perfil não faz mais isso. Nada foi feito.' };
export const JA_MUDOU: FeitoPeloMister = { feito: false, texto: 'isto já se resolveu, ou o outro sistema parou de avisar. Nada foi feito.' };
/** O conteúdo que a pessoa não viu. O segundo toque dela vale para este. */
export const mudouDesde = (ds: readonly Dita[], o: Onde): FeitoPeloMister => ({
  feito: false,
  texto: `mudou desde a mensagem, e nada foi feito. Agora: ${lista(ds.map((d) => `${d.nome} ${oQueHouve(d.linha, o)}`), NOMES_NO_AVISO)}. Se for isso mesmo, toque de novo.`,
});
/** "X-Salada (está esgotado no estoque)". */
export const comOPorque = (l: readonly { nome: string; sabe: JaSeSabe }[]): string => lista(l.map((x) => `${x.nome} (${POR_QUE_JA_SE_SABE[x.sabe]})`), NOMES_NO_AVISO);

export const semLigacaoDoIfood: FeitoPeloMister = { feito: false, texto: 'esta loja não está mais ligada ao iFood pelo Orzuni. Nada foi pedido.' };
/** O que o iFood respondeu de cada um, e o que ficou de fora. `Feito` só quando ele confirmou todos os que foram pedidos. */
export function textoDoReligar(r: { religados: readonly string[]; recusados: readonly string[]; esperando: readonly string[]; deFora: string | null }): FeitoPeloMister {
  const n = (l: readonly string[]): string => lista(l, NOMES_NO_PEDIDO);
  const partes = [
    r.religados.length ? `O iFood confirmou: ${n(r.religados)} de volta no ar.` : null,
    r.recusados.length ? `O iFood não aceitou: ${n(r.recusados)}. O motivo está em ${ONDE_SE_RELIGA}.` : null,
    r.esperando.length ? `O iFood ainda não respondeu: ${n(r.esperando)}. O pedido está na fila, e eu aviso se ele não aceitar.` : null,
    r.deFora ? `Não pedi: ${r.deFora}.` : null,
  ].filter(Boolean) as string[];
  const feito = !!r.religados.length && !r.recusados.length && !r.esperando.length;
  const texto = partes.join(' ');
  return { feito, texto: feito ? texto : texto.charAt(0).toLowerCase() + texto.slice(1) };
}
export function textoDaManutencao(r: { abertos: readonly string[]; jaTinham: readonly string[] }): FeitoPeloMister {
  const partes = [
    r.abertos.length ? `${r.abertos.length === 1 ? 'Pedido aberto' : `${r.abertos.length} pedidos abertos`}: ${lista(r.abertos, NOMES_NO_PEDIDO)}.` : null,
    r.jaTinham.length ? `Já ${r.jaTinham.length === 1 ? 'tinha um pedido aberto' : 'tinham pedido aberto'}: ${lista(r.jaTinham, NOMES_NO_PEDIDO)}.` : null,
    `Acompanhe em ${ONDE_SE_CONSERTA}.`,
  ];
  return { feito: true, texto: partes.filter(Boolean).join(' ') };
}
export const textoDoDeixar = (nomes: readonly string[]): FeitoPeloMister => ({ feito: true, texto: `Deixei como está: ${lista(nomes, NOMES_NO_PEDIDO)}. Só aviso de novo se acontecer outra vez.` });
export const jaPedido = (nomes: readonly string[], em: string, o: Pick<Onde, 'agora' | 'fuso'>): FeitoPeloMister => ({
  feito: false, texto: `já foi pedido ${emQueHora(em, o.agora, o.fuso)}: ${lista(nomes, NOMES_NO_PEDIDO)}. Nada foi pedido de novo.`,
});

/** O pedido de manutenção: o nome do aparelho, o que se viu e quem contou. */
export function pedidoDoAparelho(l: Linha, o: Pick<Onde, 'agora' | 'fuso'>): { titulo: string; descricao: string; equipamentoRef: string; prioridade: string } {
  const nome = oAparelho(l);
  return {
    titulo: `${l.tipo === 'tv.parada' ? 'TV parada' : 'Totem parado'}: ${nome}`, equipamentoRef: nome, prioridade: 'alta',
    descricao: `${maiuscula(oQueHouve(l, o))}. ${deOndeVeio([l], o)} Pedido pelo Mister.`,
  };
}

/** O iFood recusou, ou se calou, depois que a pessoa já tinha a resposta do toque. */
export const avisoDoNaoDeu = (ds: readonly Dita[], o: Onde): { titulo: string; detalhe: string; semResposta: string } => ({
  titulo: `O iFood não religou: ${lista(ds.map((d) => d.nome), 1)}${o.loja ? ` · ${o.loja}` : ''}`,
  detalhe: `${ds.length > 1 ? `${lista(ds.map((d) => d.nome), NOMES_NO_AVISO)}. ` : ''}O pedido foi feito ${emQueHora(ds[0].linha.pedidaEm ?? ds[0].linha.lidoEm, o.agora, o.fuso)}, e ele ${ds.some((d) => d.linha.motivo !== 'ifood_nao_respondeu') ? 'não aceitou' : 'não respondeu'}. O motivo está em ${ONDE_SE_RELIGA}.`,
  semResposta: ds.length === 1 ? 'o item continua fora do ar no iFood' : 'os itens continuam fora do ar no iFood',
});
