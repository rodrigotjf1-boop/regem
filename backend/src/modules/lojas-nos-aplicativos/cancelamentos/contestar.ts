import { prazoParaContestar, type CanalQueContesta } from '../../../common/contestar-no-aplicativo';
import { dataNoFusoDaLoja } from '../../../common/data';
import { NA_FRASE, NO, O } from '../achado';

// O CANCELAMENTO QUE DÁ PARA CONTESTAR (AP3): por que foi cancelado, se ainda dá, em que ordem aparece, a prova e o texto. Funções puras.
// A prova é só do que o Regem gravou, com a hora de cada passo: passo sem hora gravada não aparece, nem no texto. Nome, telefone e endereço do
// cliente não entram aqui, e por isso nem estão entre os fatos. O Regem não contesta: quem contesta é a pessoa, no aplicativo.

/** Os que dão para contestar, na ordem do desenho. */
export const MOTIVOS_QUE_DAO = ['recusou', 'cliente', 'logistica', 'dobro', 'naorecebeu'] as const;
/** Os que o aplicativo não aceita. `cinza`: a pessoa olhou, e o botão não abre. */
export const MOTIVOS_QUE_NAO_DAO = ['aceitou', 'semresposta', 'atraso', 'automatico', 'cinza'] as const;
export type Motivo = (typeof MOTIVOS_QUE_DAO)[number] | (typeof MOTIVOS_QUE_NAO_DAO)[number] | 'naosei';

/**
 * O que a pessoa leu no aplicativo e contou ao Regem. O iFood e a 99 avisam que o pedido foi cancelado, e o aviso não traz o porquê: sem alguém
 * olhar, o Regem não sabe se a loja "estava fechada" ou se o dinheiro já voltou.
 */
export const MOTIVOS_DITOS = ['logistica', 'naorecebeu', 'cliente', 'automatico', 'cinza'] as const;
export type MotivoDito = (typeof MOTIVOS_DITOS)[number];

export type Marca = {
  versao: number;
  motivoDito: MotivoDito | null;
  largadoEm: string | null;
  /** O dia em que a pessoa contestou. */
  contestadoEm: string | null;
  protocolo: string | null;
  resposta: 'aceitou' | 'nao_aceitou' | null;
  respostaMotivo: string | null;
  respondidoEm: string | null;
  /** O dia em que o dinheiro voltou. */
  voltouEm: string | null;
  /** O valor do pedido no dia em que foi contestado: é ele que entra na soma. */
  centavos: number | null;
};

/** O que está gravado do pedido cancelado. Instantes em ISO, dinheiro em centavos. */
export type Fatos = {
  pedidoId: string;
  /** O número que se busca no aplicativo. */
  numero: string;
  canal: CanalQueContesta;
  lojaId: string;
  loja: string;
  fuso: string | null;
  centavos: number;
  entrouEm: string;
  aceitoEm: string | null;
  prontoEm: string | null;
  saiuEm: string | null;
  /** Quem levou: o entregador da loja ou o do aplicativo. Nulo: ainda não tinha saído, ou era retirada. */
  levou: 'loja' | 'aplicativo' | null;
  entregueEm: string | null;
  /** O cliente deu o código, e o aplicativo aceitou. */
  comCodigo: boolean;
  canceladoEm: string;
  quemCancelou: 'aplicativo' | 'loja';
  /** Cancelado pela loja: o que ela escreveu quis dizer que o cliente não foi achado, ou que o pedido veio repetido. */
  aLojaDisse: 'cliente' | 'dobro' | null;
  disputa: { pediuEm: string | null; fim: 'aceitou' | 'recusou' | 'sem_resposta' | 'outro'; recusouEm: string | null } | null;
  /** O aviso automático de que o entregador estava chegando, no chat do aplicativo. */
  chegandoEm: string | null;
  /** As mensagens da loja depois da saída, no chat do aplicativo, sem nenhuma resposta do cliente. */
  chat: { quantas: number; de: string; ate: string } | null;
  gemeo: { numero: string; entrouEm: string; prontoEm: string | null; entregueEm: string | null } | null;
  /** Quantos pedidos a loja atendeu na hora do cancelamento, sem contar este. */
  atendeu: { quantos: number; de: string; ate: string } | null;
  marca: Marca | null;
};

/** `ver`: o Regem não sabe o porquê, e a pessoa precisa olhar no aplicativo. */
export type Situacao = 'da' | 'ver' | 'analise' | 'voltou' | 'nao';
export const SITUACOES: readonly Situacao[] = ['da', 'ver', 'analise', 'voltou', 'nao'];

/**
 * O que está gravado e já fechou a questão vence o que a pessoa disse: acordo aceito, acordo sem resposta e pedido que a loja não confirmou não se
 * contestam. Depois vale o que ela leu no aplicativo, e só então o que dá para concluir pelos passos.
 */
export function motivoDe(f: Fatos): Motivo {
  if (f.quemCancelou === 'aplicativo') {
    if (f.disputa?.fim === 'aceitou') return 'aceitou';
    if (f.disputa?.fim === 'sem_resposta') return 'semresposta';
    if (!f.aceitoEm && !f.prontoEm && !f.saiuEm && !f.entregueEm) return 'atraso';
  }
  if (f.marca?.motivoDito) return f.marca.motivoDito;
  if (f.quemCancelou === 'loja') return f.aLojaDisse ?? 'naosei';
  if (f.disputa?.fim === 'recusou') return 'recusou';
  if (f.entregueEm && f.entregueEm < f.canceladoEm) return 'naorecebeu';
  return 'naosei';
}

export const prazoDe = (f: Pick<Fatos, 'canal' | 'canceladoEm'>): Date => prazoParaContestar(f.canal, new Date(f.canceladoEm));

const NAO_DA: ReadonlySet<Motivo> = new Set(MOTIVOS_QUE_NAO_DAO);
export function situacaoDe(f: Fatos, agora: Date): Situacao {
  const m = f.marca;
  if (m?.voltouEm) return 'voltou';
  if (m?.resposta === 'nao_aceitou') return 'nao';
  // Aceitou: o dinheiro ainda não voltou. Continua em análise até a pessoa dizer que voltou.
  if (m?.contestadoEm) return 'analise';
  const motivo = motivoDe(f);
  if (NAO_DA.has(motivo) || agora.getTime() > prazoDe(f).getTime()) return 'nao';
  return motivo === 'naosei' ? 'ver' : 'da';
}

/** O dia e a hora no relógio da loja. */
export const diaDe = (iso: string | Date, fuso: string | null): string => dataNoFusoDaLoja(new Date(iso), fuso);
export function horaDe(iso: string | Date, fuso: string | null): string {
  const na = (timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  try {
    return na(fuso || 'America/Sao_Paulo');
  } catch {
    return na('America/Sao_Paulo');
  }
}

const comparar = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** O que vence antes vem antes. No mesmo dia, o de maior valor. */
export function porPrazo(a: Fatos, b: Fatos): number {
  return comparar(diaDe(prazoDe(a), a.fuso), diaDe(prazoDe(b), b.fuso)) || b.centavos - a.centavos || comparar(a.pedidoId, b.pedidoId);
}
export function emOrdem(fatos: readonly Fatos[], agora: Date): Fatos[] {
  const lugar = (f: Fatos) => SITUACOES.indexOf(situacaoDe(f, agora));
  return [...fatos].sort((a, b) => lugar(a) - lugar(b) || porPrazo(a, b));
}

/** O que pede alguém: dá para contestar, e ninguém disse para deixar para lá. */
export const pedeAlguem = (f: Fatos, agora: Date): boolean => situacaoDe(f, agora) === 'da' && !f.marca?.largadoEm;

export type Soma = { contestou: number; aceitou: number; naoAceitou: number; analise: number; voltouCentavos: number };
/** O que a loja contestou desde aquele dia, e o que voltou. */
export function somaDe(marcas: readonly Marca[], desde: string): Soma {
  const s: Soma = { contestou: 0, aceitou: 0, naoAceitou: 0, analise: 0, voltouCentavos: 0 };
  for (const m of marcas) {
    if (!m.contestadoEm || m.contestadoEm < desde) continue;
    s.contestou += 1;
    if (m.voltouEm || m.resposta === 'aceitou') s.aceitou += 1;
    else if (m.resposta === 'nao_aceitou') s.naoAceitou += 1;
    else s.analise += 1;
    if (m.voltouEm) s.voltouCentavos += m.centavos ?? 0;
  }
  return s;
}

// ═════════════ a prova e o texto

const doCanal = (c: CanalQueContesta): string => (c === '99food' ? 'da 99' : 'do iFood');
const noChat = (c: CanalQueContesta): string => `no chat ${doCanal(c)}`;
const O_CANAL = (c: CanalQueContesta): string => O[c].replace(/^./, (l) => l.toUpperCase());

const ORDINAL = ['', 'Primeira', 'Segunda', 'Terceira', 'Quarta', 'Quinta', 'Sexta', 'Sétima', 'Oitava', 'Nona', 'Décima'];
const DELAS = ['', 'uma', 'duas', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez'];
const DELES = ['', 'um', 'dois', ...DELAS.slice(3)];
const porExtenso = (n: number, nomes: readonly string[]): string => nomes[n] ?? String(n);

export type Passo = [quando: string, oQue: string];

/** Os passos na ordem em que aconteceram. Só entra o que tem hora gravada. */
export function provaDe(f: Fatos, motivo: Motivo = motivoDe(f)): Passo[] {
  const h = (iso: string) => horaDe(iso, f.fuso);
  const passos: [string, string][] = [];
  const poe = (em: string | null | undefined, oQue: string) => { if (em) passos.push([em, oQue]); };
  const g = motivo === 'dobro' ? f.gemeo : null;

  // A loja pode ter cancelado o segundo dos dois ou o primeiro.
  const primeiro = !!g && f.entrouEm < g.entrouEm;
  if (g) {
    poe(primeiro ? f.entrouEm : g.entrouEm, `O pedido ${primeiro ? f.numero : g.numero} entrou`);
    poe(primeiro ? g.entrouEm : f.entrouEm, `O ${primeiro ? g.numero : f.numero} entrou: mesmos itens, mesmo cliente`);
  } else poe(f.entrouEm, 'O pedido entrou');

  const juntos = !!f.prontoEm && !!f.saiuEm && h(f.prontoEm) === h(f.saiuEm);
  const osDois = osDoisProntos(f, g);
  if (osDois) poe(osDois, 'Os dois ficaram prontos');
  else poe(f.prontoEm, juntos ? 'Ficou pronto e saiu' : 'Ficou pronto');
  if (!juntos || osDois) poe(f.saiuEm, f.levou === 'aplicativo' ? `Saiu com o entregador ${doCanal(f.canal)}` : f.levou === 'loja' ? 'Saiu com o entregador da loja' : 'Saiu para a entrega');

  poe(f.chegandoEm, `Avisamos ${noChat(f.canal)} que o entregador estava chegando`);
  if (f.chat) {
    if (f.chat.quantas === 1) poe(f.chat.de, `Mensagem ${noChat(f.canal)}, sem resposta`);
    else {
      poe(f.chat.de, `Primeira mensagem ${noChat(f.canal)}`);
      poe(f.chat.ate, `${ORDINAL[f.chat.quantas] ?? `${f.chat.quantas}ª`} mensagem, sem resposta`);
    }
  }
  if (f.disputa) {
    poe(f.disputa.pediuEm, 'O cliente pediu para cancelar');
    poe(f.disputa.recusouEm, 'A loja recusou o acordo');
  }
  poe(f.entregueEm, f.comCodigo ? 'Entregue. O cliente deu o código' : 'Entregue');
  poe(f.canceladoEm, quemCancelou(f, motivo));
  if (g) poe(g.entregueEm, `O ${g.numero} foi entregue`);

  const emOrdemDeHora = passos.map((p, i) => ({ p, i })).sort((a, b) => comparar(a.p[0], b.p[0]) || a.i - b.i).map(({ p }): Passo => [h(p[0]), p[1]]);
  if (motivo === 'logistica' && f.atendeu?.quantos) emOrdemDeHora.push([`${h(f.atendeu.de)} a ${h(f.atendeu.ate)}`, `A loja atendeu ${pedidos(f.atendeu.quantos)}`]);
  return emOrdemDeHora;
}

function quemCancelou(f: Fatos, motivo: Motivo): string {
  if (f.quemCancelou === 'aplicativo') return `${O_CANAL(f.canal)} cancelou${motivo === 'logistica' ? ': loja fechada' : ''}`;
  if (motivo === 'cliente') return 'A loja cancelou: o cliente não atende';
  if (motivo !== 'dobro' || !f.gemeo) return 'A loja cancelou';
  return f.entrouEm < f.gemeo.entrouEm ? 'A loja cancelou o primeiro' : 'A loja cancelou o segundo';
}

/** Quando o segundo dos dois ficou pronto, se os dois ficaram antes do cancelamento. */
const osDoisProntos = (f: Fatos, g: Fatos['gemeo']): string | null => {
  if (!g?.prontoEm || !f.prontoEm) return null;
  const ultimo = g.prontoEm > f.prontoEm ? g.prontoEm : f.prontoEm;
  return ultimo < f.canceladoEm ? ultimo : null;
};
const pedidos = (n: number): string => `${n} ${n === 1 ? 'pedido' : 'pedidos'}`;
/** "a", "a e b", "a, b e c". */
const lista = (itens: string[]): string => (itens.length < 2 ? itens.join('') : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`);

/** O que aconteceu, em frases. */
export function oQueAconteceu(f: Fatos, motivo: Motivo = motivoDe(f)): string {
  const h = (iso: string) => horaDe(iso, f.fuso);
  const frases: string[] = [];
  const pronto = f.prontoEm ? `ficou pronto às ${h(f.prontoEm)}` : '';
  const saiu = f.saiuEm ? `saiu para a entrega às ${h(f.saiuEm)}` : '';
  const entregue = f.entregueEm ? `O pedido foi entregue às ${h(f.entregueEm)}${f.comCodigo ? ', com o código que o cliente informou ao entregador' : ''}.` : '';
  const andou = [pronto, saiu].filter(Boolean);

  if (motivo === 'recusou') {
    if (andou.length) frases.push(`O pedido ${lista(andou)}.`);
    if (entregue) frases.push(entregue);
    const pediu = f.disputa?.pediuEm;
    if (pediu) {
      const antes = (em: string | null) => !!em && em < pediu;
      const ja = antes(f.entregueEm) ? ', com o pedido já entregue' : antes(f.saiuEm) ? ', com o pedido já na rua' : antes(f.prontoEm) ? ', com o pedido já pronto' : '';
      frases.push(`O cliente pediu o cancelamento às ${h(pediu)}${ja}.`);
      frases.push(ja ? 'Por isso a loja recusou o acordo.' : 'A loja recusou o acordo.');
    } else frases.push('A loja recusou o acordo.');
  } else if (motivo === 'naorecebeu') {
    if (entregue) frases.push(entregue);
    else if (andou.length) frases.push(`O pedido ${lista(andou)}.`);
    frases.push(`O cancelamento veio às ${h(f.canceladoEm)}${f.entregueEm && f.entregueEm < f.canceladoEm ? ', depois da entrega' : ''}.`);
  } else if (motivo === 'cliente') {
    if (saiu) frases.push(`O pedido ${saiu}.`);
    if (f.chegandoEm) frases.push(`Às ${h(f.chegandoEm)}, avisamos pelo chat ${doCanal(f.canal)} que o entregador estava chegando.`);
    if (f.chat) {
      const uma = f.chat.quantas === 1;
      frases.push(uma ? `Mandamos uma mensagem pelo chat ${doCanal(f.canal)}, às ${h(f.chat.de)}, sem resposta.` : `Mandamos ${porExtenso(f.chat.quantas, DELAS)} mensagens pelo chat ${doCanal(f.canal)}, entre ${h(f.chat.de)} e ${h(f.chat.ate)}, sem resposta.`);
    }
    frases.push(`O pedido foi cancelado às ${h(f.canceladoEm)}.`);
  } else if (motivo === 'logistica') {
    const aberta = f.atendeu?.quantos ? `a loja estava aberta: entre ${h(f.atendeu.de)} e ${h(f.atendeu.ate)} ela atendeu ${pedidos(f.atendeu.quantos)}` : '';
    if (pronto) frases.push(`O pedido ${pronto}${aberta ? `, e ${aberta}` : ''}.`);
    else if (aberta) frases.push(`${aberta.replace(/^./, (l) => l.toUpperCase())}.`);
    frases.push('O cancelamento diz que a loja estava fechada.');
  } else if (motivo === 'dobro' && f.gemeo) {
    const g = f.gemeo;
    frases.push(`O pedido ${f.numero} entrou às ${h(f.entrouEm)}${longeDo(g.entrouEm, f.entrouEm, g.numero)}, com os mesmos itens e o mesmo cliente.`);
    if (osDoisProntos(f, g)) frases.push('Os dois já estavam prontos quando vimos que era repetido.');
    if (g.entregueEm) frases.push(`O ${g.numero} foi entregue às ${h(g.entregueEm)}.`);
  } else {
    // Ainda não se sabe o porquê: só os passos, e a pessoa completa com o que leu no aplicativo.
    const passos = [`entrou às ${h(f.entrouEm)}`, ...andou];
    frases.push(`O pedido ${lista(passos)}.`);
    if (entregue) frases.push(entregue);
    frases.push(f.quemCancelou === 'loja' ? `A loja cancelou às ${h(f.canceladoEm)}${motivo === 'dobro' ? ', porque ele veio repetido' : ''}.` : `O cancelamento veio às ${h(f.canceladoEm)}.`);
  }
  return frases.join(' ');
}

/** Quantos minutos antes ou depois do outro. */
function longeDo(dele: string, deste: string, numero: string): string {
  const dif = new Date(deste).getTime() - new Date(dele).getTime();
  const min = Math.round(Math.abs(dif) / 60_000);
  if (min < 1) return `, junto com o ${numero}`;
  return `, ${porExtenso(min, DELES)} ${min === 1 ? 'minuto' : 'minutos'} ${dif < 0 ? 'antes' : 'depois'} do ${numero}`;
}

const barras = (dia: string): string => dia.split('-').reverse().join('/');
/** O texto pronto para copiar. O valor só sai para o presidente: para o gerente, o fecho fala do pedido. */
export function textoPara(f: Fatos, presidente: boolean, motivo: Motivo = motivoDe(f)): string {
  const valor = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(f.centavos / 100);
  return `Pedido ${f.numero}, de ${barras(diaDe(f.entrouEm, f.fuso))}.\n\n${oQueAconteceu(f, motivo)}\n\nPedimos o reembolso ${presidente ? `de R$ ${valor}` : 'do pedido'}.`;
}

// ═════════════ as frases de cada motivo

/** O nome do motivo e por que dá, ou não dá, para contestar. */
export function motivoEscrito(f: Pick<Fatos, 'canal' | 'levou' | 'entregueEm' | 'comCodigo'>, m: Motivo): [nome: string, porque: string] {
  const { canal } = f;
  const C = O_CANAL(canal);
  const c = O[canal];
  switch (m) {
    case 'recusou': return ['A loja recusou o acordo', 'Quem recusa o acordo na disputa pode contestar.'];
    case 'cliente': return ['O cliente não foi achado', f.levou === 'aplicativo' ? 'O cliente não respondeu na hora da entrega.' : 'A entrega é da loja, e o cliente não respondeu.'];
    case 'logistica': return [`O entregador ${doCanal(canal)} disse que a loja estava fechada`, `${C} cancelou por um problema que a loja não teve.`];
    case 'dobro': return ['O mesmo pedido entrou duas vezes', 'A loja cancelou por um erro que não é dela.'];
    case 'naorecebeu': return ['O cliente disse que não recebeu', f.comCodigo ? 'O cliente deu o código da entrega ao entregador.' : f.entregueEm ? 'O Regem gravou a hora da entrega.' : 'O Regem não gravou a entrega. Junte o que você tem dela.'];
    case 'aceitou': return ['A loja aceitou o acordo', 'Quem aceita o acordo não pode contestar depois.'];
    case 'semresposta': return ['A loja não respondeu ao acordo a tempo', 'Acordo que a loja não respondeu não pode ser contestado.'];
    case 'atraso': return ['A loja não confirmou a tempo', 'Pedido que a loja não confirmou não pode ser contestado.'];
    case 'automatico': return [`${C} já devolveu`, 'O dinheiro volta sozinho, sem contestar.'];
    case 'cinza': return [`${C} não deixa contestar`, `O botão está cinza ${NO[canal]}: ${c} não aceita contestar este pedido.`];
    case 'naosei': return [`${C} não disse o motivo`, `O aviso ${doCanal(canal)} não conta por que o pedido foi cancelado. Olhe lá e me diga.`];
  }
}
/** "iFood" e "99", como a lista mostra. */
export const nomeDoCanal = (canal: CanalQueContesta): string => NA_FRASE[canal];

// ═════════════ o que a loja escreveu ao cancelar

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** "Cliente não atende", "ninguém respondeu no endereço", "não achamos o cliente". O motoboy ou a loja que não atende é outra coisa. */
const CLIENTE_NAO_ACHADO: readonly RegExp[] = [
  /\b(cliente|endereco|destinatario)( \w+)? nao( \w+)? (atend(e|eu|ia)|respond(e|eu|ia)|localizad[oa]|encontrad[oa]|achad[oa]|existe|aparece(u)?)\b/,
  /\bnao( \w+)? (encontr(ou|amos|ei|aram)|localiz(ou|amos|ei|aram)|ach(ou|amos|ei|aram)) (o |a )?(cliente|endereco|destinatario|casa|numero)\b/,
  /\bninguem( \w+)? (atend(e|eu)|respond(e|eu)|aparece(u)?)\b/,
  /\bsem resposta do cliente\b/,
];
const REPETIDO: readonly RegExp[] = [
  /\bduplic(ado|ada|idade|ou|aram)\b/,
  /\bpedido( \w+)? (repetido|igual|em dobro|duas vezes)\b/,
  /\b(veio|entrou|caiu|chegou)( \w+)? (repetido|em dobro|duas vezes)\b/,
  /\bmesmo pedido\b/,
  /\bfoi repetido\b/,
];
/** O motivo que a loja escreveu, sem a assinatura de quem autorizou. Nulo: não é dos que dá para contestar. */
export function oQueALojaDisse(texto: string | null | undefined): Fatos['aLojaDisse'] {
  const t = semAcento(String(texto ?? '').replace(/\s*\(?autorizado por [^)]*\)?\s*$/i, ''));
  if (!t) return null;
  if (REPETIDO.some((r) => r.test(t))) return 'dobro';
  return CLIENTE_NAO_ACHADO.some((r) => r.test(t)) ? 'cliente' : null;
}
