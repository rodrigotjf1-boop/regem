import { somarDias } from '../../common/data';
import { diaDaSemana, diasEntre, eventosDaRegra } from '../perfil-cliente/calendario-regra';

// DADOS PESSOAIS DA LOJA — as contas puras da fase CD1 (protótipo `mockups/regem-dados-da-loja.html`, versão 1 aprovada com as
// recomendadas, CD-1 a CD-14). Sem banco aqui: a lista, a contagem, a gaveta, a Central de Atendimento e o aviso do Mister leem
// daqui, para nunca dizerem datas ou situações diferentes (V74). A prova é o próprio script do protótipo (`dados.regras.spec.ts`).
//
// Cada pedido tem DUAS datas (CD-5): o último dia — os 15 da lei, contados do dia em que a pessoa pediu — e o dia seguro, 5 dias
// antes (a loja muda para 3 ou 7), puxado para trás até cair num dia com gente trabalhando. A gravação da câmera não tem prazo da
// lei: vale o dia em que o gravador apaga por cima, menos 1. "Hoje" é sempre o dia da LOJA (V46), nunca o do servidor.

/** Onde tudo isto fica, como o menu diz. */
export const ONDE_FICAM = 'Configurações › Dados e câmeras';

/** Os dias da lei para responder a quem pede os dados (LGPD, art. 19). O dobro da empresa pequena tem exceções: não conta. */
export const DIAS_DA_LEI = 15;
/** Quantos dias o pedido feito, ou o caso com os passos prontos, segue à vista da gerência (e na conversa com o Mister). */
export const DIAS_NA_GERENCIA = 30;
/** Os dias de folga antes do último que a loja pode escolher, e o de fábrica. */
export const FOLGAS: readonly number[] = [3, 5, 7];
export const FOLGA_PADRAO = 5;
/** Quantos dias o gravador guarda quando ninguém disse (CD-9). Cada pedido de gravação leva o do gravador daquela loja. */
export const GUARDA_PADRAO = 30;
export const GUARDA_MAX = 365;
/** Quantas vezes o código que foi ao telefone do cadastro pode ser errado (CD-4). */
export const ERROS_DO_CODIGO = 3;
/** A cópia por link vale 7 dias (CD-7), e 5 códigos errados na página fecham a cópia. A impressa espera um dia para ser baixada. */
export const DIAS_DA_COPIA = 7;
export const ERROS_DA_COPIA = 5;
export const HORAS_DA_IMPRESSA = 24;
/** Quantos dias à frente "Os próximos dias" mostra. */
export const DIAS_A_FRENTE = 14;

/** Quem pediu. */
export type Quem = 'cliente' | 'candidato' | 'equipe' | 'outra';
export const QUEM: readonly Quem[] = ['cliente', 'candidato', 'equipe', 'outra'];
export const NOME_DE_QUEM: Record<Quem, string> = {
  cliente: 'Cliente',
  candidato: 'Candidato',
  equipe: 'Trabalha ou trabalhou na loja',
  outra: 'Outra pessoa',
};

/** O que a pessoa quer. `promocao` nasce feito (o SAIR para na hora): a lista só mostra. */
export type Quer = 'copia' | 'apagar' | 'corrigir' | 'gravacao' | 'promocao';
export const QUER: readonly Quer[] = ['copia', 'apagar', 'corrigir', 'gravacao', 'promocao'];
export const NOME_DO_QUE_QUER: Record<Quer, string> = {
  copia: 'Cópia dos dados',
  apagar: 'Apagar os dados',
  corrigir: 'Corrigir os dados',
  gravacao: 'Gravação da câmera',
  promocao: 'Não receber promoção',
};

/** Por onde o pedido chegou. */
export type PorOnde = 'whatsapp' | 'loja' | 'telefone' | 'email';
export const POR_ONDE: readonly PorOnde[] = ['whatsapp', 'loja', 'telefone', 'email'];
export const NOME_DE_POR_ONDE: Record<PorOnde, string> = {
  whatsapp: 'WhatsApp da loja',
  loja: 'Na loja',
  telefone: 'Por telefone',
  email: 'E-mail da loja',
};

/** Como a loja soube que é a pessoa (CD-4): o código no telefone do cadastro, ou o documento visto na loja, sem foto. */
export type Prova = 'codigo' | 'documento';

/** O que as contas precisam saber de um pedido — nunca o nome de ninguém. */
export interface PedidoParaAConta {
  quer: Quer;
  /** O dia em que a pessoa pediu, no calendário da loja (AAAA-MM-DD). */
  dia: string;
  /** A gravação: o dia gravado e quantos dias o gravador guarda. */
  gravadoDia?: string | null;
  guardaDias?: number | null;
  /** O dia em que ficou pronto (AAAA-MM-DD), ou nulo enquanto está aberto. */
  feitoDia?: string | null;
  /** Quem é já foi conferido? (A gravação e o "não receber promoção" não precisam.) */
  conferido?: boolean;
  /** A gravação já foi separada pela loja? */
  separado?: boolean;
}

/** Só estes pedidos dependem de saber quem é: ver, apagar e corrigir o dado de alguém (CD-4). */
export const precisaConferir = (quer: Quer): boolean => quer === 'copia' || quer === 'apagar' || quer === 'corrigir';

const POUCA_GENTE = [':carnaval-segunda:', ':carnaval-terca:', ':corpus-christi:'];

/**
 * Os dias sem gente entre `de` e `ate`, fora o sábado e o domingo: os feriados nacionais, o Carnaval e Corpus Christi (não são
 * feriado nacional, mas quase ninguém trabalha no escritório — o prazo corre, e só o dia seguro muda) e os que a loja marcou.
 */
export function diasParados(de: string, ate: string, daLoja: readonly string[] = []): Set<string> {
  const s = new Set(daLoja.map((d) => String(d).slice(0, 10)));
  for (const e of eventosDaRegra(de, ate)) {
    if (e.tipo === 'feriado' || (e.tipo === 'ponto_facultativo' && POUCA_GENTE.some((x) => e.chave.includes(x)))) s.add(e.dia);
  }
  return s;
}

/** O próprio dia, ou o anterior mais perto com gente trabalhando (nem sábado, nem domingo, nem dia parado). */
export function utilAntes(dia: string, parados: ReadonlySet<string>): string {
  let d = dia;
  // Nunca passa de uma ou duas semanas; o teto só não deixa um calendário estragado girar para sempre.
  for (let i = 0; i < 60; i++) {
    const ds = diaDaSemana(d);
    if (ds !== 0 && ds !== 6 && !parados.has(d)) return d;
    d = somarDias(d, -1);
  }
  return d;
}

/** A folga gravada, se for uma das que a loja pode escolher; senão, a de fábrica. */
export const folgaValida = (v: unknown): number => (FOLGAS.includes(Number(v)) ? Number(v) : FOLGA_PADRAO);

/** O último dia: os 15 da lei; na gravação, o dia em que o gravador apaga. */
export function ultimoDia(p: PedidoParaAConta): string {
  if (p.quer === 'gravacao' && p.gravadoDia) {
    const guarda = Math.trunc(Number(p.guardaDias)) || GUARDA_PADRAO;
    return somarDias(p.gravadoDia, Math.max(1, Math.min(GUARDA_MAX, guarda)));
  }
  return somarDias(p.dia, DIAS_DA_LEI);
}

/** O dia seguro: a folga antes do último (na gravação, 1 dia), puxado para trás até um dia com gente. */
export function diaSeguro(p: PedidoParaAConta, folga: number, feriadosDaLoja: readonly string[] = []): string {
  const ultimo = ultimoDia(p);
  const antes = p.quer === 'gravacao' && p.gravadoDia ? 1 : folgaValida(folga);
  const alvo = somarDias(ultimo, -antes);
  return utilAntes(alvo, diasParados(somarDias(alvo, -40), alvo, feriadosDaLoja));
}

/** As situações da lista, na ordem dos filtros do protótipo. */
export type SituacaoDoPedido = 'passou' | 'pronto' | 'loja' | 'feito';
export const SITUACOES: readonly SituacaoDoPedido[] = ['passou', 'pronto', 'loja', 'feito'];

/** O que falta a LOJA fazer para o presidente poder agir: ver o documento de quem pediu, ou separar o trecho da gravação. */
export type ParteDaLoja = 'documento' | 'gravacao' | null;
export function parteDaLoja(p: PedidoParaAConta): ParteDaLoja {
  if (p.feitoDia) return null;
  if (p.quer === 'gravacao') return p.separado ? null : 'gravacao';
  return precisaConferir(p.quer) && !p.conferido ? 'documento' : null;
}

/**
 * O prazo da gravação é separar o trecho antes de o gravador apagar. Com ele separado, não há mais data: leva quem trouxer o pedido da polícia
 * ou da Justiça, no dia em que vier. Os dias deixam de contar na situação, na ordem, em "Os próximos dias" e no aviso (V74).
 */
export const semMaisPrazo = (p: Pick<PedidoParaAConta, 'quer' | 'separado'>): boolean => p.quer === 'gravacao' && p.separado === true;

/**
 * A situação do pedido no dia `hoje` da loja. Feito é feito; passou do dia seguro vence tudo; enquanto falta a parte da loja
 * (conferir quem é, ou separar a gravação), "Esperando a loja"; o resto está pronto para o presidente.
 */
export function situacaoDoPedido(p: PedidoParaAConta, seguro: string, hoje: string): SituacaoDoPedido {
  if (p.feitoDia) return 'feito';
  if (seguro < hoje && !semMaisPrazo(p)) return 'passou';
  return parteDaLoja(p) ? 'loja' : 'pronto';
}

/** O dia em que o pedido está ("hoje é o dia 13 de 15"). */
export const diaDoPrazo = (dia: string, hoje: string): number => diasEntre(dia, hoje);

/** Em quantos dias ficou pronto (0 = na hora). */
export const levouDias = (p: Pick<PedidoParaAConta, 'dia' | 'feitoDia'>): number | null => (p.feitoDia ? Math.max(0, diasEntre(p.dia, p.feitoDia)) : null);

/** Um pedido já com as contas feitas. */
export interface PedidoContado {
  id: string;
  situacao: SituacaoDoPedido;
  ultimo: string;
  seguro: string;
  feitoDia: string | null;
  /** A gravação já separada: os dias não contam mais. */
  semPrazo?: boolean;
}

const PESO: Record<SituacaoDoPedido, number> = { passou: 0, pronto: 1, loja: 2, feito: 3 };
/** Sem data, vai depois dos que têm. */
const ate = (p: PedidoContado): string => (p.semPrazo ? '9999-12-31' : p.seguro);
/** O que vence primeiro em cima; os prontos, do mais novo ao mais antigo. O id desempata (a ordem é sempre a mesma — V168). */
export function compararPedidos(a: PedidoContado, b: PedidoContado): number {
  const peso = PESO[a.situacao] - PESO[b.situacao];
  if (peso) return peso;
  const [x, y] = a.situacao === 'feito' ? [b.feitoDia ?? '', a.feitoDia ?? ''] : [ate(a), ate(b)];
  if (x !== y) return x < y ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Quantos em cada situação (e todos). */
export function contarSituacoes(l: readonly { situacao: SituacaoDoPedido }[]): Record<SituacaoDoPedido | 'todos', number> {
  const c = { todos: l.length, passou: 0, pronto: 0, loja: 0, feito: 0 };
  for (const p of l) c[p.situacao]++;
  return c;
}

export interface EventoDoPrazo {
  id: string;
  dia: string;
  qual: 'ultimo' | 'seguro';
  /** Quantos dias faltam (0 = hoje). */
  faltam: number;
}

/** Do dia mais perto ao mais longe; no mesmo dia, o último antes do seguro. O caso de vazamento entra na mesma lista (`juntarEventos`). */
export const compararEventos = (a: Pick<EventoDoPrazo, 'dia' | 'qual'>, b: Pick<EventoDoPrazo, 'dia' | 'qual'>): number =>
  a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : a.qual === b.qual ? 0 : a.qual === 'ultimo' ? -1 : 1;

/** "Os próximos dias": o dia seguro e o último de cada pedido aberto, de hoje até 14 dias à frente; no mesmo dia, o último antes. */
export function proximosDias(l: readonly PedidoContado[], hoje: string): EventoDoPrazo[] {
  const e: EventoDoPrazo[] = [];
  for (const p of [...l].filter((x) => x.situacao !== 'feito' && !x.semPrazo).sort(compararPedidos)) {
    for (const [qual, dia] of [['seguro', p.seguro], ['ultimo', p.ultimo]] as const) {
      const faltam = diasEntre(hoje, dia);
      if (faltam >= 0 && faltam <= DIAS_A_FRENTE) e.push({ id: p.id, dia, qual, faltam });
    }
  }
  // O `sort` é estável: no mesmo dia e no mesmo tipo, segue a ordem da lista.
  return e.sort(compararEventos);
}

/** Como o pedido se fecha pela mão do presidente. Apagar, entregar a cópia e entregar a gravação têm o caminho deles, e fecham sozinhos. */
export type Fecho = 'corrigido' | 'respondido' | 'gravacao_apagou' | 'desistiu' | 'nao_era';
export const FECHOS: readonly Fecho[] = ['corrigido', 'respondido', 'gravacao_apagou', 'desistiu', 'nao_era'];

/** O que dá para fazer num pedido. */
export type AcaoDoPedido =
  | 'codigo' | 'documento' | 'cadastro' | 'lembrar' | 'separei'
  | 'apagar' | 'cashback' | 'copia' | 'corrigi' | 'entregar' | 'responder' | 'fechar' | 'prova';

export interface PedidoParaAsAcoes extends PedidoParaAConta {
  quem: Quem;
  /** O pedido aponta o cadastro da pessoa? */
  ligado: boolean;
  /** Quem é foi conferido pelo código no telefone DESTE cadastro: aí ele não se troca mais. */
  peloCodigo?: boolean;
  /** O cadastro ligado tem um celular, para onde o código pode ir? */
  temCelular: boolean;
  /** O cashback que a pessoa perde, em centavos. */
  cashback?: number;
}

/** Quem tem cadastro para ligar: a outra pessoa, não. */
const podeTerCadastro = (quem: Quem): boolean => quem !== 'outra';
/** Sem cadastro ligado não há o que apagar nem copiar; e quem trabalhou na loja não tem o que apagar a pedido (a lei manda guardar). */
const soResponde = (p: PedidoParaAsAcoes): boolean => !p.ligado || (p.quem === 'equipe' && p.quer === 'apagar');

/**
 * O que esta pessoa pode fazer neste pedido. A gaveta mostra por aqui, e a gravação recusa pelo mesmo lugar (V74). O gerente só faz a
 * PARTE DELE: ver o documento (ou conferir o código) e separar o trecho. O que sai, o que fica e a entrega são do presidente (CD-13).
 */
export function acoesDoPedido(p: PedidoParaAsAcoes, papel: 'presidente' | 'gerente'): AcaoDoPedido[] {
  const falta = parteDaLoja(p);
  const codigo: AcaoDoPedido[] = p.temCelular ? ['codigo'] : [];
  if (p.quer === 'promocao') return [];
  if (papel === 'gerente') return falta === 'gravacao' ? ['separei'] : falta === 'documento' ? ['documento', ...codigo] : [];
  if (p.feitoDia) return ['prova'];
  if (p.quer === 'gravacao') return [...(falta ? (['lembrar', 'separei'] as const) : []), 'responder', 'entregar', 'fechar'];
  // O cadastro se liga, ou se troca pelo certo, enquanto não foi ele que provou quem é a pessoa.
  const cadastro: AcaoDoPedido[] = podeTerCadastro(p.quem) && !(p.ligado && p.peloCodigo) ? ['cadastro'] : [];
  if (falta) return ['lembrar', ...codigo, 'documento', ...cadastro, 'responder', 'fechar'];
  if (soResponde(p)) return [...(p.ligado ? [] : cadastro), 'responder', 'fechar'];
  // O aviso do cashback vai ao telefone que o código provou. Pelo documento, o do cadastro pode ser de outra pessoa hoje: o texto se copia.
  const doCashback: AcaoDoPedido[] = (p.cashback ?? 0) > 0 ? [p.peloCodigo && p.temCelular ? 'cashback' : 'responder'] : [];
  if (p.quer === 'apagar') return ['apagar', ...doCashback, ...cadastro, 'fechar'];
  return p.quer === 'copia' ? ['copia', ...cadastro, 'fechar'] : ['corrigi', ...cadastro, 'responder', 'fechar'];
}

/**
 * Os jeitos de fechar que cabem no pedido. O que tem um botão próprio (apagar, entregar a cópia) não se fecha como "respondido": a pessoa
 * ficaria sem o que a lei dá a ela.
 */
export function fechosDoPedido(p: PedidoParaAsAcoes): Fecho[] {
  if (p.feitoDia || p.quer === 'promocao') return [];
  if (p.quer === 'gravacao') return ['respondido', ...(p.separado ? [] : (['gravacao_apagou'] as const)), 'desistiu'];
  if (!p.conferido) return [...(p.ligado ? [] : (['respondido'] as const)), 'desistiu', 'nao_era'];
  if (p.quer === 'corrigir') return ['corrigido', 'respondido', 'desistiu'];
  return [...(soResponde(p) ? (['respondido'] as const) : []), 'desistiu'];
}

/** O que se escreve para confirmar o que não tem volta: "apagar 51", "enviar 51". O espaço a mais e a maiúscula não atrapalham. */
export type VerboQueConfirma = 'apagar' | 'enviar' | 'entregar';
export const fraseQueConfirma = (verbo: VerboQueConfirma, numero: number): string => `${verbo} ${numero}`;
export function confirmouEscrevendo(verbo: VerboQueConfirma, numero: number, escrito: unknown): boolean {
  return typeof escrito === 'string' && escrito.trim().toLowerCase().replace(/\s+/g, ' ') === fraseQueConfirma(verbo, numero);
}
