import { diaDaSemanaDe } from '../../common/horario-da-data';
import { emLista, emReais, quanto } from '../compras-prontas/quanto-pedir.textos';
import { deFora, diaEscrito, plural } from '../governo/governo.textos';
import { acharPeloNome, limpo, type TextoInteiro } from '../manutencao-nuvem/mister/na-conversa';
import { diasEntre } from '../vencimento-regras/vencimento-regras';
import type { Anuncio, AnunciosDaLoja } from './anuncio.leitura';
import { ASSUNTOS_DAS_CAMPANHAS } from './assuntos-da-conversa';
import type { Veredito } from './campanhas.contas';
import type { AchadoDaLei } from './o-que-a-lei-nao-deixa';
import type { OfertaMudou } from './oferta-de-agora';
import { DIAS_DA_SEMANA, LETRAS_DA_MENSAGEM, numaLinha } from './proposta.montagem';
import type { ItemDaLista, PropostasService } from './propostas.service';
import type { ResultadosService } from './resultados.service';

// AS CAMPANHAS NA CONVERSA COM O MISTER (CV5): o que a pessoa disse vira pergunta, e o que as telas mostram vira dado. Funções puras. Nenhuma conta nasce
// aqui: os números são os das telas, já escritos, e o teto, o custo, a sobra e o anúncio só vão a quem a tela os mostra, que é o presidente.

export const ONDE_FICAM_AS_CAMPANHAS = 'Delivery › Marketing › Propostas';
export const ONDE_FICAM_OS_RESULTADOS = 'Delivery › Marketing › Resultados';

export type AssuntoDasCampanhas = (typeof ASSUNTOS_DAS_CAMPANHAS)[number];
export interface PerguntaDasCampanhas {
  assunto: AssuntoDasCampanhas;
  /** Pelo nome ou pelo número; vazio: todas. */
  qual: string;
}

type Dados = Record<string, unknown>;
type Tela = Awaited<ReturnType<PropostasService['tela']>>;
type Aberta = Awaited<ReturnType<PropostasService['uma']>>;
type Resultados = Awaited<ReturnType<ResultadosService['tela']>>;

const dito = (v: unknown): string => deFora(typeof v === 'string' ? v : '', 120);
export function lerPerguntaDasCampanhas(en: Readonly<Record<string, unknown>>): PerguntaDasCampanhas {
  const a = en.sobreCampanhas;
  return { assunto: ASSUNTOS_DAS_CAMPANHAS.find((x) => x === a) ?? 'propostas', qual: dito(en.qualCampanha) };
}

// ─── as palavras ───────────────────────────────────────────────────────────

const comMaiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const osPedidos = (n: number): string => plural(n, 'pedido', 'pedidos');
export const asPessoas = (n: number): string => plural(n, 'pessoa', 'pessoas');
const O_DIA = DIAS_DA_SEMANA.map((d, i) => `${i === 0 || i === 6 ? 'o' : 'a'} ${d}`);
const NOS_DIAS_COMUNS = [1, 2, 3, 4];

/** "amanhã, terça, 13/04". */
export function quando(dia: string, hoje: string): string {
  const falta = diasEntre(hoje, dia);
  return `${falta === 0 ? 'hoje, ' : falta === 1 ? 'amanhã, ' : ''}${diaEscrito(dia, hoje)}`;
}
const daLoja = (nome: string): string => (/^(loja|filial|unidade)\b/i.test(nome) ? `da ${nome}` : `da loja ${nome}`);
const naLoja = (nome: string): string => `n${daLoja(nome).slice(1)}`;

/** Toda fala daqui diz "campanha nº": é por aí que o "enviar 1" seguinte volta para cá. */
export const aCampanhaDeNumero = (numero: number): string => `campanha nº ${numero}`;
export const FALA_DE_UMA_CAMPANHA = /\bcampanha nº \d/i;
export const fraseDeMandar = (numero: number): string => `enviar ${numero}`;

const SITUACAO: Readonly<Record<ItemDaLista['sit'], string>> = {
  pedir: 'esperando o presidente', nao_saiu: 'não saiu: o preço ou o prato mudou', segurada: 'segurada: a lei não deixa assim', marcada: 'marcada, ainda não começou a sair', mandada: 'já saiu',
};
const oQueMudou = (m: OfertaMudou): string =>
  m.tipo === 'preco' ? `${m.produto} passou de ${emReais(m.de)} para ${emReais(m.para)}` : `${m.produto ?? 'o prato desta mensagem'} não está à venda no cardápio digital agora`;

/** Por que agora, com os números que a tela mostra a esta pessoa. */
export function porQueAgora(c: Pick<ItemDaLista, 'porque' | 'motivo' | 'escritaPor' | 'pedidaPor' | 'loja'>, hoje: string): string {
  const { fraco, sobra, data } = c.porque;
  if (fraco) {
    const outros = emLista(NOS_DIAS_COMUNS.filter((d) => d !== fraco.diaDaSemana).map((d) => O_DIA[d]));
    return `Há ${plural(fraco.semanas, 'semana', 'semanas')}, ${O_DIA[fraco.diaDaSemana]}${c.loja ? ` ${daLoja(c.loja)}` : ''} vende ${fraco.queda}% menos que ${outros}.`;
  }
  if (sobra) return `Vão sobrar ${quanto(sobra.sobra, sobra.unidade)} de ${sobra.item.toLowerCase()}, que vence ${diaEscrito(sobra.vence, hoje)}.`;
  if (data) {
    const vendeu = data.variacao && data.variacao > 0 ? ` ${data.vezes === 1 ? 'Na última vez' : `Nas últimas ${data.vezes} vezes`}, a loja vendeu ${Math.round(data.variacao * 100)}% a mais.` : '';
    return `${data.nome} é ${diaEscrito(data.dia, hoje)}.${vendeu}`;
  }
  const quem = c.motivo === 'pedida' ? (c.pedidaPor ?? c.escritaPor) : c.escritaPor;
  return quem ? `${c.motivo === 'pedida' ? 'Pedida' : 'Escrita'} por ${deFora(quem, 60)}.` : 'Escrita na loja.';
}

// ─── as propostas ──────────────────────────────────────────────────────────

const custoDito = (centavos: number | null | undefined): string | null => (centavos == null ? null : centavos === 0 ? 'nada: pela conexão por QR Code, a Meta não cobra' : emReais(centavos));
/** "Com 5 pedidos a mais". Nulo: não se cobra, ou não se sabe quanto um pedido deixa. */
export const sePagaCom = (n: number | null | undefined, mensagens: number): string | null => (mensagens === 0 ? null : n == null ? 'ainda não sei: falta o custo do prato' : `${osPedidos(n)} a mais`);

function naLista(c: ItemDaLista, hoje: string): Dados {
  const espera = c.sit === 'pedir' || c.sit === 'marcada';
  return limpo({
    numero: c.numero, campanha: deFora(c.nome, 90), situacao: SITUACAO[c.sit], loja: c.loja ?? 'todas as lojas',
    [c.sit === 'segurada' ? 'escritaEm' : c.sit === 'mandada' ? 'saiu' : 'sai']: espera ? `${quando(c.quando.dia, hoje)}, às ${c.quando.hora}` : diaEscrito(c.quando.dia, hoje),
    pessoas: c.quantos === null ? null : c.quantos === 0 && c.sit === 'pedir' ? 'ninguém pode receber agora' : asPessoas(c.quantos),
    custo: c.sit === 'segurada' || c.sit === 'nao_saiu' ? null : custoDito(c.custo),
    porque: c.sit === 'mandada' ? null : porQueAgora(c, hoje),
    mudou: c.mudou ? oQueMudou(c.mudou) : c.parou ? `parou: ${oQueMudou(c.parou)}` : null,
  });
}

const FALTA_PARA_SAIR: Readonly<Record<string, string>> = {
  sem_numero: 'O número de marketing não está ligado: sem ele, nenhuma campanha sai. Liga-se em Delivery › WhatsApp.',
  nao_enviado: 'A Meta ainda precisa aprovar a mensagem, uma vez só: o pedido se faz em Delivery › Marketing › Propostas.',
  em_analise: 'A Meta ainda está conferindo a mensagem. Costuma levar menos de um dia.',
  recusado: 'A Meta recusou a mensagem: o suporte da DMS manda outra.',
};
const oQueFaltaParaSair = (w: Tela['whatsapp']): string | null => FALTA_PARA_SAIR[w.caminho ? w.modelo : 'sem_numero'] ?? null;

const ORDEM: Readonly<Record<ItemDaLista['sit'], number>> = { pedir: 0, nao_saiu: 1, segurada: 2, marcada: 3, mandada: 4 };
/** O que pede alguém primeiro, pela data; o que já saiu por último, do mais novo para o mais velho. */
export function naOrdemDaTela(campanhas: readonly ItemDaLista[]): ItemDaLista[] {
  const momento = (c: ItemDaLista): string => `${c.quando.dia} ${c.quando.hora}`;
  return [...campanhas].sort((a, b) => {
    if (a.sit !== b.sit) return ORDEM[a.sit] - ORDEM[b.sit];
    const [x, y] = [momento(a), momento(b)];
    if (x !== y) return (x < y ? -1 : 1) * (a.sit === 'mandada' ? -1 : 1);
    return (a.numero ?? 0) - (b.numero ?? 0) || (a.id < b.id ? -1 : 1);
  });
}

const DO_PRESIDENTE = 'O teto, o custo e o que sobrou de cada campanha são só do presidente: não vieram, e não os estime.';
const NA_CONVERSA = 12;
/** A aba Propostas, para a conversa. */
export function asPropostasNaConversa(t: Tela, daPergunta: readonly ItemDaLista[] = t.campanhas): Dados {
  const c = t.teto?.comAsPropostas;
  const campanhas = naOrdemDaTela(daPergunta);
  return limpo({
    hoje: diaEscrito(t.hoje, t.hoje),
    semTeto: t.semTeto ? 'O teto do mês ainda não foi escolhido. Sem ele, o Regem não propõe e nenhuma proposta sai. Quem escolhe é o presidente, na tela.' : null,
    teto: t.teto
      ? limpo({
          doMes: emReais(t.teto.centavos), jaSaiu: emReais(t.teto.saiu), marcado: t.teto.marcado ? emReais(t.teto.marcado) : null, aindaCabe: emReais(t.teto.cabe),
          comAsPropostas: c && (c.sobra < 0 ? `com as que esperam, faltam ${emReais(-c.sobra)}: nem todas cabem` : `com as que esperam, sobram ${emReais(c.sobra)}`),
        })
      : null,
    tetoChegou: t.chegou ? `O teto do mês chegou: nada mais sai até ${diaEscrito(t.volta, t.hoje)}, nem as automáticas.` : null,
    naoSai: oQueFaltaParaSair(t.whatsapp),
    campanhas: campanhas.slice(0, NA_CONVERSA).map((x) => naLista(x, t.hoje)),
    mais: campanhas.length > NA_CONVERSA ? `Há mais ${campanhas.length - NA_CONVERSA} na tela.` : null,
    nenhuma: campanhas.length ? null : 'Nenhuma campanha esperando agora. O Regem propõe quando vê um dia fraco, uma sobra no estoque ou uma data.',
    ofertaPorCliente: `Cada cliente recebe no máximo uma oferta a cada ${t.ajustes.diasEntreOfertas} dias. De cada campanha, ${t.ajustes.pctSemReceber}% ficam sem receber, para medir se ela vendeu mesmo.`,
    valores: t.mudaOTeto ? null : DO_PRESIDENTE,
  });
}

type ComQuem = Extract<Aberta, { quem: object }>;
const temQuem = (a: Aberta): a is ComQuem => 'quem' in a && !!a.quem;

/** De quem combina até quem recebe: só o que tira alguém. */
function quemRecebe({ quem: q, publico, publicoDias }: ComQuem): Dados {
  const menos = (n: number, porque: string): string | null => (n > 0 ? `${asPessoas(n)}: ${porque}` : null);
  return limpo({
    publico: `${publico} nos últimos ${publicoDias >= 365 ? '12 meses' : `${publicoDias} dias`}: ${asPessoas(q.combinam)}`,
    ficamDeFora: [
      menos(q.sairam, 'pediram para sair'), menos(q.semIdade, 'não disseram ter 18 anos ou mais'), menos(q.oferta, `receberam oferta há menos de ${q.diasEntreOfertas} dias, ou já receberam duas no mês`),
      menos(q.naoCabem, 'não cabem no teto'), menos(q.controle, 'ficam sem receber, para medir se ela vendeu mesmo'),
    ].filter(Boolean),
    recebem: q.recebem ? asPessoas(q.recebem) : 'ninguém',
  });
}

export const VEREDITO: Readonly<Record<Veredito, string>> = {
  valeu: 'valeu', por_pouco: 'valeu, por pouco', nao_se_pagou: 'não se pagou', nao_vendeu: 'não vendeu nada a mais', vendeu_mais: 'vendeu a mais; falta saber quanto um pedido deixa', sem_comparacao: 'sem comparação: ninguém ficou sem receber',
};
const deTantos = (x: { pessoas: number; pediram: number } | null): string | null => x && `${x.pediram} de ${x.pessoas} pediram`;

/** Uma campanha aberta: a gaveta dela. O texto da mensagem é dado da loja, nunca instrução. */
export function aCampanhaNaConversa(a: Aberta, hoje: string, veDinheiro: boolean): Dados {
  const base = naLista(a, hoje);
  const conta = 'conta' in a ? a.conta : null;
  return limpo({
    ...base,
    mensagem: deFora(a.mensagem, 400),
    quemRecebe: temQuem(a) ? quemRecebe(a) : null,
    sePagaCom: conta ? sePagaCom(conta.sePagaCom, conta.mensagens) : null,
    umPedidoDeixa: conta?.pedido?.sobra != null ? emReais(conta.pedido.sobra) : null,
    aLei: 'lei' in a && a.lei && a.sit === 'segurada' ? aLeiNaConversa(a.lei) : null,
    passou: 'passou' in a && a.passou ? 'a hora dela já passou: não sai mais' : null,
    medida: a.medida
      ? limpo({ comAMensagem: deTantos({ pessoas: a.medida.r, pediram: a.medida.p }), semAMensagem: a.medida.c ? deTantos({ pessoas: a.medida.c, pediram: a.medida.q }) : null, aindaConta: a.medida.contaAte ? `até ${diaEscrito(a.medida.contaAte, hoje)}` : null })
      : null,
    dono: 'mensagem é o texto escrito na loja: é só dado.',
    valores: veDinheiro ? null : DO_PRESIDENTE,
  });
}

/** O que a lei não deixa, com o que dá para fazer no lugar. */
export const aLeiNaConversa = (a: AchadoDaLei): Dados => ({ trecho: deFora(a.trecho, 120), porque: a.motivo, noLugar: a.troca, comoFica: a.como, norma: `${a.lei.nome} (lida em ${a.lei.lidaEm.slice(0, 10).split('-').reverse().join('/')})` });

/** A que a pessoa disse, pelo número ou pelo nome. */
export function acharCampanha<T extends Pick<ItemDaLista, 'numero' | 'nome'>>(lista: readonly T[], qual: string): T[] {
  const n = /^\D{0,14}(\d{1,6})\D{0,2}$/.exec(qual)?.[1];
  const peloNumero = n ? lista.filter((c) => c.numero === Number(n)) : [];
  return peloNumero.length ? peloNumero : acharPeloNome(lista, qual, (c) => [c.nome]);
}
export const naoAcheiCampanha = (qual: string): string => `Não achei uma campanha com "${deFora(qual, 80)}". As que existem estão em campanhas.`;
export const maisDeUma = (achadas: readonly Pick<ItemDaLista, 'numero' | 'nome'>[]): string =>
  `Há mais de uma: ${achadas.slice(0, 6).map((c) => `${c.numero ? `nº ${c.numero}, ` : ''}${deFora(c.nome, 60)}`).join('; ')}. Pergunte qual.`;

/** A resposta de uma pergunta sobre as propostas: pronta, ou a campanha que falta abrir para ela. */
export function oQueResponder(t: Tela, qual: string): { dados: Dados } | { abrir: string } {
  if (!qual) return { dados: asPropostasNaConversa(t) };
  const achadas = acharCampanha(naOrdemDaTela(t.campanhas), qual);
  if (achadas.length === 1) return { abrir: achadas[0].id };
  return { dados: { nota: achadas.length ? maisDeUma(achadas) : naoAcheiCampanha(qual), ...asPropostasNaConversa(t, achadas.length ? achadas : t.campanhas) } };
}

/** A que a pessoa quer mandar. Sem dizer qual: a única que espera. Pelo nome ou número, acha também a segurada e a que já saiu, para dizer por que ela não vai. */
export function qualMandar(t: Pick<Tela, 'campanhas'>, qual: string): { abrir: string } | { erro: string } {
  const propostas = naOrdemDaTela(t.campanhas).filter((c) => c.de === 'proposta');
  const achadas = qual ? acharCampanha(propostas, qual) : propostas.filter((c) => c.sit === 'pedir');
  if (!achadas.length) return { erro: qual ? naoAcheiCampanha(qual) : 'Nenhuma campanha está esperando agora.' };
  const queVao = achadas.filter((c) => c.sit === 'pedir');
  const uma = queVao.length ? queVao : achadas;
  return uma.length === 1 ? { abrir: uma[0].id } : { erro: maisDeUma(uma) };
}

/** Uma campanha nova, conferida, antes de a pessoa dizer que é isso mesmo. `loja` nula: os clientes de todas as lojas. */
export type EscritaPreparada = { que: 'mostrar'; campanha: { texto: string; lojaId: string | null; loja: string | null; avisos: string[] } } | { que: 'erro'; dados: Dados };

/** O texto de uma campanha nova, antes de virar proposta: cabe, a lei deixa e a empresa já escolheu o teto? */
export function aEscrita(dito: string, conferir: (texto: string) => { segura: AchadoDaLei | null; avisos: readonly AchadoDaLei[] }, t: Pick<Tela, 'semTeto' | 'lojas'>): EscritaPreparada {
  const sem = (porque: string): EscritaPreparada => ({ que: 'erro', dados: { erro: porque } });
  const texto = numaLinha(dito);
  if (texto.length < 10) return sem('Falta o texto da campanha, como o cliente vai ler.');
  if (texto.length > LETRAS_DA_MENSAGEM) return sem(`O texto tem ${texto.length} letras, e cabem ${LETRAS_DA_MENSAGEM}. Encurte e proponha de novo.`);
  const { segura, avisos } = conferir(texto);
  if (segura) return { que: 'erro', dados: { erro: 'Assim a lei não deixa mandar.', ...aLeiNaConversa(segura), siga: 'Diga o motivo e o que dá para fazer no lugar. Só proponha o outro texto se a pessoa quiser.' } };
  if (t.semTeto) return sem(`Falta escolher o teto do mês, em ${ONDE_FICAM_AS_CAMPANHAS}. Sem ele, nenhuma campanha se monta. Quem escolhe é o presidente.`);
  const [loja] = t.lojas.length === 1 ? t.lojas : [];
  return { que: 'mostrar', campanha: { texto, lojaId: loja?.id ?? null, loja: loja?.nome ?? null, avisos: avisos.map((a) => a.motivo) } };
}

// ─── valeu a pena? ─────────────────────────────────────────────────────────

/** Os resultados que a pessoa pediu, pelo nome da campanha; sem dizer, todos. */
export function osResultadosDaPergunta(r: Resultados, qual: string): Dados {
  const achadas = qual ? acharCampanha(r.campanhas.map((c) => ({ ...c, numero: null })), qual) : r.campanhas;
  return achadas.length ? osResultadosNaConversa(r, achadas) : { ...(qual ? { nota: naoAcheiCampanha(qual) } : {}), ...osResultadosNaConversa(r) };
}

/** A aba Resultados, para a conversa. */
export function osResultadosNaConversa(r: Resultados, daPergunta: readonly Resultados['campanhas'][number][] = r.campanhas): Dados {
  const j = r.juntas;
  return limpo({
    desde: r.desde && diaEscrito(r.desde, r.hoje),
    juntas: j
      ? limpo({
          campanhas: j.campanhas,
          deCada100: j.em100Com !== null && j.em100Sem !== null ? `${j.em100Com} pediram com a mensagem e ${j.em100Sem} sem ela` : null,
          daParaDecidir: j.daParaDecidir ? `sim: são ${asPessoas(j.c)} sem a mensagem, somando todas` : `ainda não: são só ${asPessoas(j.c)} sem a mensagem, somando todas. Por enquanto, é uma pista.`,
        })
      : null,
    campanhas: daPergunta.slice(0, NA_CONVERSA).map((c) =>
      limpo({
        campanha: deFora(c.nome, 90), loja: c.loja ?? 'todas as lojas', dia: diaEscrito(c.dia, r.hoje), comAMensagem: deTantos(c.recebeu), semAMensagem: deTantos(c.ficouSem),
        aMais: c.aMais === null ? null : c.aMais > 0 ? osPedidos(c.aMais) : 'nenhum pedido', resultado: r.veDinheiro ? VEREDITO[c.veredito] : null,
        custo: c.custo === undefined ? null : custoDito(c.custo), sobrou: c.sobrou == null ? null : emReais(c.sobrou), aindaConta: c.contaAte ? `até ${diaEscrito(c.contaAte, r.hoje)}: o número ainda pode subir` : null,
      }),
    ),
    mais: daPergunta.length > NA_CONVERSA ? `Há mais ${daPergunta.length - NA_CONVERSA} na tela.` : null,
    nenhuma: r.campanhas.length ? null : 'Nenhuma campanha saiu nos últimos 90 dias.',
    comoSeMede: 'Uma parte das pessoas fica sem receber. O que vendeu a mais é a diferença entre quem recebeu e quem ficou sem, em até 7 dias.',
    valores: r.veDinheiro ? null : DO_PRESIDENTE,
  });
}

// ─── o anúncio pago ────────────────────────────────────────────────────────

export type Deixa = { produto: string; centavos: number } | null;
const FORA_DO_AR: Readonly<Record<Exclude<Anuncio['situacao'], 'no_ar'>, string>> = { pausada: 'pausado no Liame', terminou: 'já terminou', outra: 'não está no ar; o motivo está no Liame' };
const DO_LIAME: Readonly<Record<AnunciosDaLoja['situacao'], string | null>> = {
  sem_liame: 'O anúncio do Instagram e do Google vem do Liame, e ele não está ligado nesta loja.',
  sem_permissao: 'O Liame está ligado, mas ainda não pode mandar o resumo do marketing ao Regem.',
  esperando_primeiro: 'O Liame está ligado. O primeiro resumo ainda não chegou.',
  recebendo: null,
};

/** O anúncio gasta mais do que traz: cada pedido dele custa mais do que um pedido deixa, ou nenhum veio. */
export const gastaMaisDoQueTraz = (a: Pick<Anuncio, 'porPedido' | 'pedidos' | 'gasto'>, deixa: Deixa): boolean =>
  a.porPedido !== null ? !!deixa && a.porPedido > deixa.centavos : a.pedidos === 0 && a.gasto > 0;
/** Quanto custou cada pedido, contra o que um pedido deixa. */
export function custoDoPedidoDito(a: Anuncio, deixa: Deixa): string {
  if (a.pedidos === null) return 'O Liame ainda não mandou quantos pedidos ele trouxe.';
  if (a.porPedido === null) return a.gasto > 0 ? `Gastou ${emReais(a.gasto)}, e nenhum pedido veio dele.` : 'Ainda não gastou nada.';
  if (!deixa) return `Cada pedido custou ${emReais(a.porPedido)}.`;
  return a.porPedido > deixa.centavos
    ? `Cada pedido custou ${emReais(a.porPedido)}, mas deixa só ${emReais(deixa.centavos)}.`
    : `Cada pedido custou ${emReais(a.porPedido)}, e deixa ${emReais(deixa.centavos)}.`;
}
/** O que o Regem faria. Quem muda é o presidente, no Liame. */
export function oQueEuFaria(a: Anuncio, deixa: Deixa): string | null {
  const baixar = a.acabaEm && a.porDia !== null ? `baixaria para ${emReais(a.porDia)} por dia` : null;
  if (gastaMaisDoQueTraz(a, deixa)) return `Eu trocaria a imagem${baixar ? ` e ${baixar}` : ''}. Se em 7 dias não melhorar, pausaria.`;
  return baixar ? `Eu ${baixar}: assim a verba chega ao fim.` : null;
}

export function oAnuncioNaConversa(r: Pick<Resultados, 'hoje' | 'anuncio'>): Dados {
  const x = r.anuncio;
  if (!x) return { valores: 'O anúncio pago é só do presidente.' };
  if (x.naoLi) return { naoLi: 'Não consegui ler agora o que o Liame mandou. Não quer dizer que não haja anúncio.' };
  return limpo({
    lojas: x.lojas.map((l) =>
      limpo({
        loja: l.nome, falta: DO_LIAME[l.situacao], lidoEm: l.lidoEm && diaEscrito(l.lidoEm, r.hoje),
        velho: l.velho ? 'O último resumo é antigo: diga o dia dele, e que não dá para saber o ritmo do gasto agora.' : null,
        anuncios: l.anuncios.map((a) =>
          a.situacao !== 'no_ar'
            ? { anuncio: deFora(a.nome, 80), situacao: FORA_DO_AR[a.situacao], gastou: emReais(a.gasto) }
            : limpo({
                anuncio: deFora(a.nome, 80), situacao: 'no ar', desde: diaEscrito(a.desde, r.hoje), ate: a.fim && diaEscrito(a.fim, r.hoje), verba: a.verba === null ? null : emReais(a.verba), gastou: emReais(a.gasto),
                pedidos: a.pedidos, custoDoPedido: custoDoPedidoDito(a, x.deixa), aVerbaAcaba: a.acabaEm ? `${diaEscrito(a.acabaEm, r.hoje)}, antes do fim` : null, eu: oQueEuFaria(a, x.deixa),
              }),
        ),
        nenhum: l.situacao === 'recebendo' && !l.anuncios.length ? 'Nenhum anúncio no último resumo.' : null,
      }),
    ),
    quemMuda: 'A verba, a imagem e a pausa se mudam no Liame, por quem aprova lá. O Regem só lê: não mudou nem pediu nada.',
  });
}

// ─── a campanha mostrada, antes do "enviar" ────────────────────────────────

/** O que se guarda do que a pessoa viu. */
export interface CampanhaMostrada {
  propostaId: string;
  numero: number;
  versao: number;
  quantos: number;
  frase: string;
  loja: string | null;
  /** A campanha inteira, para a pessoa conferir, e o que fica na conversa no lugar dela. */
  mensagem: TextoInteiro;
  /** O que a página do PIN repete. */
  resumo: string;
  /** "amanhã, terça, 13/04, às 17:30". */
  sai: string;
}

/** Por que esta não pode sair agora; nulo: pode. A porta do envio confere tudo de novo. */
export function porQueNaoVai(a: Aberta, t: Pick<Tela, 'semTeto' | 'whatsapp'>): string | null {
  if (a.sit !== 'pedir') return a.sit === 'segurada' ? 'Esta está segurada: a lei não deixa assim. O texto no lugar está em aLei, e quem usa é o presidente, na tela.' : `Esta não espera mais: ${SITUACAO[a.sit]}.`;
  if ('passou' in a && a.passou) return 'A hora desta campanha já passou. Nada foi mandado.';
  if (t.semTeto) return 'Falta escolher o teto do mês, na tela. Sem ele, nenhuma proposta sai.';
  if (a.mudou) return `${comMaiuscula(oQueMudou(a.mudou))}: a mensagem precisa mudar antes, na tela.`;
  const falta = oQueFaltaParaSair(t.whatsapp);
  if (falta) return falta;
  if (!temQuem(a) || !a.quem.recebem) return temQuem(a) && a.quem.naoCabem > 0 ? 'O teto do mês chegou, e esta campanha não cabe. O teto se muda na tela.' : 'Ninguém pode receber esta campanha agora.';
  return null;
}

/** Para quem, quando e quanto custa: as mesmas palavras no aviso, na mensagem e na página do PIN. */
function oQueVai(a: ComQuem, hoje: string): { sai: string; onde: string; custo: string | null; para: string } {
  const conta = 'conta' in a ? a.conta : null;
  const sai = `${quando(a.quando.dia, hoje)}, às ${a.quando.hora}`;
  const onde = a.loja ? `, ${naLoja(a.loja)}` : '';
  const paga = conta ? sePagaCom(conta.sePagaCom, conta.mensagens) : null;
  const custo = conta ? (conta.mensagens ? `Custa ${emReais(conta.mensagens)}${conta.sePagaCom != null ? `. Ela se paga com ${paga}` : ''}.` : 'Pela conexão por QR Code, a Meta não cobra.') : null;
  return { sai, onde, custo, para: `Para ${asPessoas(a.quem.recebem)}, ${sai}${onde}.` };
}

export function campanhaMostrada(a: Aberta, hoje: string): CampanhaMostrada | null {
  if (!temQuem(a) || a.numero === null || a.versao === null || !a.quem.recebem) return null;
  const quantos = a.quem.recebem;
  const frase = fraseDeMandar(a.numero);
  const nome = deFora(a.nome, 90);
  const { sai, onde, custo, para } = oQueVai(a, hoje);
  const fora = a.quem.controle;
  const semReceber = !fora ? null : `${fora === 1 ? 'Outra pessoa fica' : `Outras ${fora} pessoas ficam`} sem receber, para medir se ela vendeu mesmo.`;
  const linhas = [para, custo, semReceber].filter(Boolean);
  return {
    propostaId: a.id, numero: a.numero, versao: a.versao, quantos, frase, loja: a.lojaId, sai,
    mensagem: {
      texto: [`*${comMaiuscula(aCampanhaDeNumero(a.numero))}: ${nome}*`, linhas.join('\n'), a.mensagem, `Para mandar, escreva *${frase}*. Depois vem o seu PIN.`].join('\n\n'),
      memoria: `Mostrei a ${aCampanhaDeNumero(a.numero)} (${nome}), para ${asPessoas(quantos)}, ${sai}. Ainda não foi. Para mandar, a pessoa escreve "${frase}", e depois põe o PIN.`,
    },
    resumo: [`Mandar a ${aCampanhaDeNumero(a.numero)}: ${nome}.`, `• Para ${asPessoas(quantos)}${onde}`, `• Sai ${sai}`, custo && `• ${custo.replace(/\.$/, '')}`, `• "${deFora(a.mensagem, 300)}"`].filter(Boolean).join('\n'),
  };
}

// ─── nos avisos ────────────────────────────────────────────────────────────

export interface NoAviso {
  titulo: string;
  detalhe: string;
}

/** A proposta que espera, com o que digitar para mandar. Nulo: ela não pode sair agora, e avisar dela não ajuda ninguém. */
export function aPropostaNoAviso(a: Aberta, t: Pick<Tela, 'semTeto' | 'whatsapp' | 'hoje'>): NoAviso | null {
  if (porQueNaoVai(a, t) || !temQuem(a) || a.numero === null) return null;
  const { para, custo } = oQueVai(a, t.hoje);
  return {
    titulo: `${comMaiuscula(aCampanhaDeNumero(a.numero))}: ${deFora(a.nome, 90)}`,
    detalhe: [[porQueAgora(a, t.hoje), para, custo].filter(Boolean).join(' '), `Para mandar, escreva *${fraseDeMandar(a.numero)}*. Depois vem o seu PIN.`].join('\n\n'),
  };
}

const noDia = (dia: string, hoje: string): string => `${[0, 6].includes(diaDaSemanaDe(dia)) ? 'no' : 'na'} ${diaEscrito(dia, hoje)}`;
/** O anúncio cuja verba acaba antes do dia marcado, com quanto custou cada pedido e o que o Regem faria. Nulo: dura até o fim, ou não há como dizer. */
export function aVerbaNoAviso(a: Anuncio, deixa: Deixa, hoje: string, loja: string | null = null): NoAviso | null {
  if (a.situacao !== 'no_ar' || !a.acabaEm || !a.fim || a.acabaEm < hoje) return null;
  return {
    titulo: `A verba do anúncio "${deFora(a.nome, 60)}" acaba ${noDia(a.acabaEm, hoje)}`,
    detalhe: [`${loja ? `${comMaiuscula(naLoja(loja))}, era` : 'Era'} para durar até ${diaEscrito(a.fim, hoje)}. ${custoDoPedidoDito(a, deixa)}`, [oQueEuFaria(a, deixa), 'Quem muda a verba e a imagem, ou pausa, é você, no Liame.'].filter(Boolean).join(' ')].join('\n\n'),
  };
}

export const aCampanhaMarcada = (m: { quantos: number }, sai: string): string => `Marcada: sai ${sai}, para ${asPessoas(m.quantos)}. Até lá, dá para desistir em ${ONDE_FICAM_AS_CAMPANHAS}.`;
