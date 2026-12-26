import { createHash } from 'node:crypto';
import { somarDias } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { JANELA_DO_CASAR } from '../banco-repasses/casar-pelo-valor';

// AS REGRAS DA CONCILIAÇÃO (fase CN1; protótipo `mockups/regem-conciliacao.html`, CN-1 a CN-18) — contas puras, sem banco.
//
// O recebível é o que casa com o extrato: o repasse de uma semana, o que caiu da maquininha no mês por modalidade, um Pix devolvido,
// um depósito (CN-2). O "devia cair" é a venda menos o que cada um INFORMOU; sem o dado, "Falta o dado", nunca uma conta pela tabela
// (CN-3). A situação sai de UMA função só (`avaliar`): a lista, a contagem, a conta do mês, o que pede a pessoa e o aviso leem a mesma
// linha (V74). Dinheiro em centavos inteiros; os dias são os do banco e os da operação, em AAAA-MM-DD.

// ── a chave da frente ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Nasce desligada: o dono liga com `CONCILIACAO=1` no serviço da nuvem. */
export function conciliacaoLigada(env: NodeJS.ProcessEnv = process.env): boolean {
  return ['1', 'true', 'sim'].includes(String(env.CONCILIACAO ?? '').trim().toLowerCase());
}

/** Só nuvem (CN-17): o servidor da loja nunca a tem, com ou sem a variável. */
export function conciliacaoDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  return !ehServidorLocal() && conciliacaoLigada(env);
}

// ── os canais e as situações ────────────────────────────────────────────────────────────────────────────────────────────────────

export const CANAIS = ['ifood', '99', 'maq', 'pix', 'vale', 'dep', 'anota', 'fora'] as const;
export type Canal = (typeof CANAIS)[number];

/** Na ordem do que custa mais esperar: é a ordem da lista e da contagem. */
export const SITUACOES = ['retido', 'golpe', 'naocaiu', 'diferenca', 'acima', 'semvenda', 'faltadado', 'caminho', 'aceito', 'bateu'] as const;
export type Situacao = (typeof SITUACOES)[number];

/** As que esperam uma decisão da pessoa ("O que pede você"). */
export const PEDEM_A_PESSOA: readonly Situacao[] = ['retido', 'golpe', 'naocaiu', 'diferenca', 'acima', 'semvenda'];
/** As que não entram na conta do mês: o dinheiro a caminho, o que não tem venda e o que não se sabe quanto devia ser. */
export const FORA_DA_CONTA: readonly Situacao[] = ['caminho', 'semvenda', 'faltadado'];

/** O que explica (ou não) a diferença de um recebível. */
export type TipoDeDebito = 'retido' | 'golpe' | 'taxa' | 'exp' | 'falta' | 'aceito';

/** As partes da diferença do mês, na ordem da tela. */
export const PARTES_DO_MES = ['retido', 'naocaiu', 'golpe', 'taxa', 'exp', 'falta'] as const;
export type ParteDoMes = (typeof PARTES_DO_MES)[number];

/** O que o canal tirou (positivo) ou somou (negativo) ao valor da venda, como ele informou — ou a taxa combinada, quando confere. */
export interface Parte {
  chave: string;
  rotulo: string;
  centavos: number;
  detalhe?: string;
}

/** O que tirou do repasse além do esperado: faltou (positivo) ou veio a mais (negativo). */
export interface Debito {
  tipo: TipoDeDebito;
  centavos: number;
  texto: string;
  dia?: string | null;
  pedido?: string | null;
  /** O "Ajuste de conciliação" que o aceitou. */
  ajusteId?: string;
  /** Aceito quando nada tinha caído: se o dinheiro chegar depois, a pessoa desfaz. */
  naoCaiu?: boolean;
}

/** O que caiu na conta (ou saiu dela, negativo). */
export interface Caiu {
  lancamentoId: string | null;
  dia: string;
  centavos: number;
  conta?: string | null;
  texto?: string;
  /** Casado pelo valor exato, à mão, ou só o crédito que o extrato mostra deste canal. */
  como: 'sozinho' | 'mao' | 'extrato' | 'marcado';
}

export interface TaxaDoRecebivel {
  /** Em centésimos de 1% (2,49% = 249); nulo = sem o combinado. */
  combinada: number | null;
  cobrada: number | null;
  baseCentavos: number;
}

export interface Recebivel {
  chave: string;
  canal: Canal;
  /** Nulo: o canal não disse de que loja é, e a empresa tem mais de uma. */
  unidadeId: string | null;
  loja: string;
  nome: string;
  detalhe: string;
  pedidos: number | null;
  de: string | null;
  ate: string | null;
  previsto: string | null;
  vendCentavos: number;
  partes: Parte[];
  debitos: Debito[];
  caiu: Caiu[];
  /** O que falta para conferir ("o relatório da maquininha da Loja X"); nulo = nada. */
  falta: string | null;
  semVenda: boolean;
  /** Em dias, o combinado e o que levou; `passou` já desconta o fim de semana e o feriado, em que o banco não paga. */
  prazo: { combinado: number; real: number; passou: boolean } | null;
  taxa: TaxaDoRecebivel | null;
  /** O que a pessoa já anotou (perguntei, contestei, ciente do prazo…). */
  marcas: MarcaDaPessoa[];
  extra?: ExtraDaLinha;
}

/** O que só alguns recebíveis têm, e a gaveta mostra. */
export interface ExtraDaLinha {
  /** De onde veio o que o canal informou; sem ela, ele não informou. */
  origem?: 'api' | 'arquivo';
  arquivo?: string | null;
  lidoEm?: string | null;
  quemCobra?: string | null;
  modalidade?: string | null;
  motivoDoRetido?: string | null;
  /** O id da leitura do canal: a semana da 99 ou o que foi informado. */
  leituraId?: string;
  // O Pix devolvido por golpe.
  pedidoId?: string | null;
  pedido?: string | null;
  pagoEm?: string | null;
  entregueEm?: string | null;
  devolvidoEm?: string;
  contestarAte?: string;
}

export type TipoDaMarca = 'golpe' | 'nao_reconheco' | 'perguntei' | 'contestei' | 'ciente_prazo';
export interface MarcaDaPessoa {
  tipo: TipoDaMarca;
  em: string;
  por: string | null;
  dados?: Record<string, unknown>;
}

// ── as contas de um recebível ───────────────────────────────────────────────────────────────────────────────────────────────────

const somar = <T>(xs: readonly T[], f: (x: T) => number): number => xs.reduce((s, x) => s + f(x), 0);

/** A venda menos o que o canal informou (ou a taxa combinada). Sem venda ou sem o dado, não se sabe: nulo, nunca zero. */
export function deviaCair(r: Recebivel): number | null {
  return r.semVenda || r.falta ? null : r.vendCentavos - somar(r.partes, (p) => p.centavos);
}

/** O que o canal disse que ia pagar. O retido não sai daqui: ele informou o valor e o segurou. */
export function informado(r: Recebivel): number | null {
  const d = deviaCair(r);
  return d === null ? null : d - somar(r.debitos, (x) => (x.tipo === 'retido' ? 0 : x.centavos));
}

export const caiuAoTodo = (r: Recebivel): number => somar(r.caiu, (c) => c.centavos);

/** O que caiu menos o que devia: negativo = faltou. */
export function diferenca(r: Recebivel): number | null {
  const d = deviaCair(r);
  return d === null ? null : caiuAoTodo(r) - d;
}

export const debitoDe = (r: Recebivel, tipo: TipoDeDebito): number => somar(r.debitos, (d) => (d.tipo === tipo ? d.centavos : 0));
const tem = (r: Recebivel, tipo: TipoDeDebito): boolean => r.debitos.some((d) => d.tipo === tipo);

/**
 * Os débitos com a conta fechada: a soma deles é SEMPRE o que devia cair menos o que caiu, ao centavo. O que ninguém explicou entra
 * como "a explicar" (`falta`) — nada some por arredondamento nem por esquecimento. Antes de o dinheiro cair não há o que fechar.
 */
export function comAContaFechada(r: Recebivel): Debito[] {
  const devia = deviaCair(r);
  const aceitoSemCair = r.debitos.some((d) => d.tipo === 'aceito' && d.naoCaiu);
  if (devia === null || (!r.caiu.length && !aceitoSemCair)) return r.debitos;
  const resto = devia - caiuAoTodo(r) - somar(r.debitos, (d) => d.centavos);
  if (resto === 0) return r.debitos;
  const texto = aceitoSemCair && r.caiu.length ? 'O dinheiro caiu depois de aceito' : resto > 0 ? 'Diferença sem explicação' : 'Caiu a mais, sem explicação';
  return [...r.debitos, { tipo: 'falta', centavos: resto, texto }];
}

export type TipoDoAjuste = 'diferenca' | 'taxa' | 'golpe' | 'retido' | 'nao_caiu';
/** O "Ajuste de conciliação" de pé (não estornado) de um recebível. */
export interface AjusteDePe {
  id: string;
  tipo: TipoDoAjuste;
  centavos: number;
  motivo: string;
  dia: string;
  por: string | null;
}

/** O que cada ajuste abate, na ordem: primeiro o que ninguém explicou; o explicado (um cancelamento) só quando não sobra outro. */
const O_QUE_O_AJUSTE_ABATE: Record<TipoDoAjuste, TipoDeDebito[]> = {
  taxa: ['taxa'],
  golpe: ['golpe'],
  retido: ['retido'],
  diferenca: ['falta', 'exp'],
  nao_caiu: [],
};

/**
 * O recebível com o que a pessoa aceitou: cada ajuste vira um débito `aceito` com o motivo dela e tira, do que ele aceitou, o mesmo
 * valor. Se a diferença mudou depois (o canal refez a conta), o resto volta como "a explicar": aceitar vale para o valor que a
 * pessoa viu, nunca para o que vier depois.
 */
export function comOsAjustes(r: Recebivel, ajustes: readonly AjusteDePe[]): Recebivel {
  const debitos = comAContaFechada(r).map((d) => ({ ...d }));
  if (!ajustes.length) return { ...r, debitos };
  for (const a of ajustes) {
    let resto = a.centavos;
    for (const tipo of O_QUE_O_AJUSTE_ABATE[a.tipo])
      for (const d of debitos) {
        if (d.tipo !== tipo || resto === 0 || Math.sign(d.centavos) !== Math.sign(resto)) continue;
        const usa = Math.sign(resto) * Math.min(Math.abs(d.centavos), Math.abs(resto));
        d.centavos -= usa;
        resto -= usa;
      }
    debitos.push({ tipo: 'aceito', centavos: a.centavos, texto: a.motivo, dia: a.dia, ajusteId: a.id, ...(a.tipo === 'nao_caiu' ? { naoCaiu: true } : {}) });
  }
  const comResto = { ...r, debitos: debitos.filter((d) => d.centavos !== 0) };
  return { ...comResto, debitos: comAContaFechada(comResto) };
}

// ── o extrato importado ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Trecho {
  de: string;
  ate: string;
}

/** Os dias que os extratos importados de uma loja cobrem, juntando os que se tocam. */
export function juntarTrechos(periodos: readonly { de: string | null; ate: string | null }[]): Trecho[] {
  const ps = periodos.filter((p): p is Trecho => !!p.de && !!p.ate && p.de <= p.ate).sort((a, b) => (a.de < b.de ? -1 : a.de > b.de ? 1 : a.ate < b.ate ? -1 : 1));
  const out: Trecho[] = [];
  for (const p of ps) {
    const u = out[out.length - 1];
    if (u && p.de <= somarDias(u.ate, 1)) {
      if (p.ate > u.ate) u.ate = p.ate;
    } else out.push({ de: p.de, ate: p.ate });
  }
  return out;
}

export const cobre = (trechos: readonly Trecho[], de: string, ate: string): boolean => trechos.some((t) => t.de <= de && t.ate >= ate);
export const extratoAte = (trechos: readonly Trecho[]): string | null => (trechos.length ? trechos[trechos.length - 1].ate : null);

/** Os dias de `de` a `ate` que nenhum extrato cobre (o que falta importar para fechar o mês). */
export function semExtrato(trechos: readonly Trecho[], de: string, ate: string): Trecho[] {
  const out: Trecho[] = [];
  let dia = de;
  for (const t of trechos) {
    if (t.ate < dia) continue;
    if (t.de > ate) break;
    if (t.de > dia) out.push({ de: dia, ate: somarDias(t.de, -1) });
    dia = somarDias(t.ate, 1);
    if (dia > ate) return out;
  }
  if (dia <= ate) out.push({ de: dia, ate });
  return out;
}

// ── a situação ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Contexto {
  /** Quantos dias depois do previsto até dizer "Não caiu" (o ajuste da empresa: 3, 5 ou 7). */
  diasDeEspera: number;
  /** Os dias que o extrato da loja cobre. */
  trechos: (unidadeId: string | null) => readonly Trecho[];
}

export interface Linha {
  recebivel: Recebivel;
  situacao: Situacao;
  deviaCentavos: number | null;
  informadoCentavos: number | null;
  caiuCentavos: number;
  diferencaCentavos: number | null;
  /** Entra na conta do mês. */
  conta: boolean;
  /** Muda quando muda o que a tela mostra: a decisão leva a que a pessoa viu (V141). */
  versao: string;
}

/**
 * Nada caiu: "Não caiu" só quando o extrato já passou do previsto mais os dias de espera, sem dia faltando no meio — sem o extrato
 * daqueles dias não se sabe, e a linha fica "A caminho" (V153). O dinheiro das sangrias nunca vira "Não caiu": pode ter ido a outro
 * lugar que não o banco.
 */
function semCair(r: Recebivel, ctx: Contexto): Situacao {
  if (r.canal === 'dep' || !r.previsto) return 'caminho';
  const trechos = ctx.trechos(r.unidadeId);
  const ultimo = extratoAte(trechos);
  const limite = somarDias(r.previsto, ctx.diasDeEspera);
  return ultimo !== null && limite < ultimo && cobre(trechos, somarDias(r.previsto, -JANELA_DO_CASAR.antes), limite) ? 'naocaiu' : 'caminho';
}

/** O que ainda tem de cair: o que devia, menos o que caiu e menos o que já se sabe que não vem. */
const aindaCai = (r: Recebivel): number => (deviaCair(r) ?? 0) - caiuAoTodo(r) - somar(r.debitos, (d) => d.centavos);

/** A situação de um recebível. A ordem é a do protótipo: o que segura ou tira dinheiro vem antes do que só pede um dado. */
export function situacaoDe(r: Recebivel, ctx: Contexto): Situacao {
  if (tem(r, 'retido')) return 'retido';
  if (tem(r, 'golpe')) return 'golpe';
  if (r.semVenda) return 'semvenda';
  if (r.falta) return 'faltadado';
  // Nada caiu e ainda há o que cair. Sem mais nada a cair (a pessoa aceitou, ou o canal zerou a semana), a conta segue como as outras.
  if (!r.caiu.length && aindaCai(r) !== 0) return semCair(r, ctx);
  if (tem(r, 'taxa')) return 'acima';
  if (tem(r, 'falta')) return 'diferenca';
  if (tem(r, 'aceito')) return 'aceito';
  if (diferenca(r) !== 0) return 'diferenca';
  if (r.prazo?.passou) return 'acima';
  return 'bateu';
}

/** O recebível avaliado: a linha que todos leem. */
export function avaliar(bruto: Recebivel, ajustes: readonly AjusteDePe[], ctx: Contexto): Linha {
  const recebivel = comOsAjustes(bruto, ajustes);
  const situacao = situacaoDe(recebivel, ctx);
  const l = {
    recebivel,
    situacao,
    deviaCentavos: deviaCair(recebivel),
    informadoCentavos: informado(recebivel),
    caiuCentavos: caiuAoTodo(recebivel),
    diferencaCentavos: diferenca(recebivel),
    conta: !FORA_DA_CONTA.includes(situacao),
  };
  return { ...l, versao: versaoDe(l) };
}

function versaoDe(l: Omit<Linha, 'versao'>): string {
  const r = l.recebivel;
  const visto = [
    r.chave,
    l.situacao,
    l.deviaCentavos,
    r.partes.map((p) => [p.chave, p.centavos]),
    r.debitos.map((d) => [d.tipo, d.centavos, d.ajusteId ?? '']),
    r.caiu.map((c) => [c.lancamentoId ?? '', c.dia, c.centavos]),
  ];
  return createHash('sha256').update(JSON.stringify(visto)).digest('hex').slice(0, 16);
}

/** A lista na ordem da tela: a situação, o previsto (o que caiu, na falta dele) e a chave, para a ordem ser total (V168). */
export function ordenar(linhas: readonly Linha[]): Linha[] {
  const dia = (l: Linha) => l.recebivel.previsto ?? l.recebivel.caiu[0]?.dia ?? '';
  return [...linhas].sort((a, b) => {
    const s = SITUACOES.indexOf(a.situacao) - SITUACOES.indexOf(b.situacao);
    if (s) return s;
    if (dia(a) !== dia(b)) return dia(a) < dia(b) ? -1 : 1;
    return a.recebivel.chave < b.recebivel.chave ? -1 : a.recebivel.chave > b.recebivel.chave ? 1 : 0;
  });
}

// ── o que a pessoa pode decidir ─────────────────────────────────────────────────────────────────────────────────────────────────

/** O que "Aceitar" aceitaria agora nesta linha: o tipo e o valor. Nulo = não há o que aceitar (ou é outra a ação). */
export function oQueAceitar(l: Linha): { tipo: TipoDoAjuste; centavos: number } | null {
  const r = l.recebivel;
  if (l.situacao === 'golpe') return { tipo: 'golpe', centavos: debitoDe(r, 'golpe') };
  if (l.situacao === 'acima') return tem(r, 'taxa') ? { tipo: 'taxa', centavos: debitoDe(r, 'taxa') } : null;
  if (l.situacao === 'naocaiu') return { tipo: 'nao_caiu', centavos: l.informadoCentavos! };
  if (l.situacao === 'diferenca') {
    // O dinheiro chegou depois de a pessoa aceitar que não vinha: o caminho é desfazer o ajuste, não aceitar outro por cima.
    if (r.debitos.some((d) => d.naoCaiu)) return null;
    const falta = debitoDe(r, 'falta');
    return { tipo: 'diferenca', centavos: falta !== 0 ? falta : debitoDe(r, 'exp') };
  }
  return null;
}

/** O que "Reconheço" tira da diferença (CN-11). */
export const oQueReconhecer = (l: Linha): { tipo: 'retido'; centavos: number } | null =>
  l.situacao === 'retido' ? { tipo: 'retido', centavos: debitoDe(l.recebivel, 'retido') } : null;

/** O prazo da loja para contestar uma devolução do Pix por golpe (Manual do DICT, 20.1.9), contado do dia da devolução. */
export const DIAS_PARA_CONTESTAR = 80;
export const contestarAte = (devolvidoEm: string): string => somarDias(devolvidoEm, DIAS_PARA_CONTESTAR);

/** A pessoa já disse que sabe deste atraso. Se outro lote atrasar mais, volta a pedir: ela só viu o de antes. */
export const cienteDoPrazo = (r: Recebivel): boolean => r.marcas.some((m) => m.tipo === 'ciente_prazo' && Number(m.dados?.dias ?? Infinity) >= (r.prazo?.real ?? 0));

/** O que ainda pede a pessoa: as seis situações, menos o prazo de que ela já disse estar ciente. */
export const pedeAPessoa = (l: Linha): boolean => PEDEM_A_PESSOA.includes(l.situacao) && !(l.situacao === 'acima' && !tem(l.recebivel, 'taxa') && cienteDoPrazo(l.recebivel));

// ── a conta do mês ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ContaDoMes {
  recebiveis: number;
  deviaCentavos: number;
  caiuCentavos: number;
  diferencaCentavos: number;
  /** O que explica a diferença; somadas, dão o que faltou, ao centavo. */
  partes: Record<ParteDoMes, number>;
  canais: { canal: Canal; recebiveis: number; deviaCentavos: number; caiuCentavos: number }[];
}

export function contaDoMes(linhas: readonly Linha[]): ContaDoMes {
  const partes: Record<ParteDoMes, number> = { retido: 0, naocaiu: 0, golpe: 0, taxa: 0, exp: 0, falta: 0 };
  const canais = new Map<Canal, { recebiveis: number; deviaCentavos: number; caiuCentavos: number }>();
  let recebiveis = 0;
  let deviaCentavos = 0;
  let caiuCentavos = 0;
  for (const l of linhas) {
    if (!l.conta) continue;
    const devia = l.deviaCentavos ?? 0;
    recebiveis += 1;
    deviaCentavos += devia;
    caiuCentavos += l.caiuCentavos;
    if (l.situacao === 'naocaiu') partes.naocaiu += devia - somar(l.recebivel.debitos, (d) => d.centavos);
    for (const d of l.recebivel.debitos) partes[d.tipo === 'aceito' ? 'exp' : d.tipo] += d.centavos;
    const c = canais.get(l.recebivel.canal) ?? { recebiveis: 0, deviaCentavos: 0, caiuCentavos: 0 };
    c.recebiveis += 1;
    c.deviaCentavos += devia;
    c.caiuCentavos += l.caiuCentavos;
    canais.set(l.recebivel.canal, c);
  }
  return {
    recebiveis,
    deviaCentavos,
    caiuCentavos,
    diferencaCentavos: caiuCentavos - deviaCentavos,
    partes,
    canais: CANAIS.filter((c) => canais.has(c)).map((c) => ({ canal: c, ...canais.get(c)! })),
  };
}

// ── a lista: filtros e contagem ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface FiltroDaLista {
  situacao?: Situacao | 'todas';
  canal?: Canal;
  unidadeId?: string | null;
  busca?: string;
}

export const semAcento = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** O filtro e a contagem de cada situação — sobre a MESMA base, sem o filtro de situação (as abas mostram quantos há em cada uma). */
export function filtrar(linhas: readonly Linha[], f: FiltroDaLista, textoDe: (l: Linha) => string): { linhas: Linha[]; contagem: { situacao: Situacao | 'todas'; n: number }[] } {
  const busca = semAcento(f.busca ?? '').trim();
  const base = linhas.filter(
    (l) =>
      (!f.canal || l.recebivel.canal === f.canal) &&
      (!f.unidadeId || l.recebivel.unidadeId === f.unidadeId) &&
      (!busca || semAcento(textoDe(l)).includes(busca)),
  );
  const escolhida = f.situacao ?? 'todas';
  const n = (s: Situacao) => base.filter((l) => l.situacao === s).length;
  return {
    linhas: ordenar(escolhida === 'todas' ? base : base.filter((l) => l.situacao === escolhida)),
    // A situação sem ninguém some, menos "Todas" e a que está escolhida.
    contagem: [
      { situacao: 'todas' as const, n: base.length },
      ...SITUACOES.map((s) => ({ situacao: s, n: n(s) })).filter((c) => c.n > 0 || c.situacao === escolhida),
    ],
  };
}

// ── os meses ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O mês do banco como `AAAA-MM`. */
export const mesDe = (dia: string): string => dia.slice(0, 7);
export const ehMes = (m: unknown): m is string => typeof m === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(m);
export const primeiroDiaDoMes = (mes: string): string => `${mes}-01`;
export const mesSeguinte = (mes: string): string => mesDe(somarDias(`${mes}-28`, 4));
export const mesAnterior = (mes: string): string => mesDe(somarDias(`${mes}-01`, -1));
export const ultimoDiaDoMes = (mes: string): string => somarDias(primeiroDiaDoMes(mesSeguinte(mes)), -1);

/** O dia da semana, segunda = 0 (as semanas do iFood e da 99 e as sangrias vão de segunda a domingo). */
const diaDaSemana = (dia: string): number => (new Date(`${dia}T00:00:00Z`).getUTCDay() + 6) % 7;
export const segundaDe = (dia: string): string => somarDias(dia, -diaDaSemana(dia));

/**
 * O mês do banco de um recebível: o do último movimento da conta; sem nenhum, o do dia previsto (CN-2). Quando nem o dia previsto se
 * sabe (falta o dado), o do último dia das vendas.
 */
export function mesDoRecebivel(r: Recebivel): string | null {
  const dias = r.caiu.map((c) => c.dia).sort();
  const dia = dias.length ? dias[dias.length - 1] : (r.previsto ?? r.ate);
  return dia ? mesDe(dia) : null;
}

/** O recebível como ficou num mês fechado. */
export interface ItemDoFechado {
  chave: string;
  situacao: Situacao;
  conta: boolean;
  lancamentos: string[];
}

/**
 * Em que mês a linha aparece. O que estava "a caminho" quando o mês fechou (e continua sem cair) passa para o primeiro mês aberto
 * depois dele, e não some; o que já contou num mês fechado fica nele. Um mês fechado nunca recebe nada: o que mudaria sai em
 * `oQueMudaria`, como pergunta.
 */
export function mesEmQueAparece(l: Linha, fechados: ReadonlyMap<string, ReadonlyMap<string, ItemDoFechado>>): string | null {
  const { chave, canal, caiu } = l.recebivel;
  // Já contou num mês fechado: é dele. O dinheiro que chegou depois aparece lá como pergunta, e não conta duas vezes.
  for (const [mes, itens] of fechados) if (itens.get(chave)?.conta) return mes;
  let mes = mesDoRecebivel(l.recebivel);
  // As sangrias sem depósito ficam no mês delas: podem ter ido a outro lugar que não o banco, e não são espera de crédito.
  if (!mes || caiu.length || canal === 'dep') return mes;
  // O mês seguinte pode ter fechado antes deste: sem a linha nele, ela segue até o primeiro aberto.
  for (let passou = false; ; passou = true) {
    const itens = fechados.get(mes);
    const item = itens?.get(chave);
    if (!itens || (item ? item.situacao !== 'caminho' : !passou)) return mes;
    mes = mesSeguinte(mes);
  }
}

export interface Mudanca {
  chave: string;
  motivo: 'novo' | 'mudou' | 'saiu';
  antes: { situacao: Situacao; deviaCentavos: number | null; caiuCentavos: number } | null;
  agora: { situacao: Situacao; deviaCentavos: number | null; caiuCentavos: number } | null;
}

/**
 * A comparação de um mês fechado com o que a conta daria hoje. Só mostra: nada do que está fechado muda sem reabrir. O que estava "a
 * caminho" e não está mais aqui passou para o mês seguinte (`mesEmQueAparece`), como tinha de ser: não é mudança.
 */
export function oQueMudaria(
  copia: readonly { chave: string; situacao: Situacao; deviaCentavos: number | null; caiuCentavos: number }[],
  agora: readonly Linha[],
): Mudanca[] {
  const resumo = (x: { situacao: Situacao; deviaCentavos: number | null; caiuCentavos: number }) => ({ situacao: x.situacao, deviaCentavos: x.deviaCentavos, caiuCentavos: x.caiuCentavos });
  const hoje = new Map(agora.map((l) => [l.recebivel.chave, l]));
  const antes = new Map(copia.map((c) => [c.chave, c]));
  const out: Mudanca[] = [];
  for (const c of copia) {
    const l = hoje.get(c.chave);
    if (!l) {
      if (c.situacao !== 'caminho') out.push({ chave: c.chave, motivo: 'saiu', antes: resumo(c), agora: null });
    } else if (l.situacao !== c.situacao || l.deviaCentavos !== c.deviaCentavos || l.caiuCentavos !== c.caiuCentavos)
      out.push({ chave: c.chave, motivo: 'mudou', antes: resumo(c), agora: resumo(l) });
  }
  for (const l of agora) if (!antes.has(l.recebivel.chave)) out.push({ chave: l.recebivel.chave, motivo: 'novo', antes: null, agora: resumo(l) });
  return out.sort((a, b) => (a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : 0));
}

// ── a taxa combinada e as "Taxas do mês" ────────────────────────────────────────────────────────────────────────────────────────

export const FORMAS_COMBINADAS = ['credito', 'debito', 'pix_maquininha', 'pix_cardapio', 'vr', 'va', 'anota'] as const;
export type FormaCombinada = (typeof FORMAS_COMBINADAS)[number];

export interface TaxaCombinada {
  id: string;
  unidadeId: string;
  forma: FormaCombinada;
  quemCobra: string;
  centesimos: number;
  prazoDias: number;
  valeDesde: string;
  temContrato: boolean;
}

/** A que valia no dia: a última que começou até ele. A taxa nova vale da data dela para a frente, e a de antes continua para trás. */
export function combinadaEm(taxas: readonly TaxaCombinada[], unidadeId: string | null, forma: FormaCombinada, dia: string): TaxaCombinada | null {
  let melhor: TaxaCombinada | null = null;
  for (const t of taxas)
    if (t.unidadeId === unidadeId && t.forma === forma && t.valeDesde <= dia && (!melhor || t.valeDesde > melhor.valeDesde)) melhor = t;
  return melhor;
}

/** A taxa em centavos, arredondada uma vez só (V157). */
export const taxaEmCentavos = (baseCentavos: number, centesimos: number): number => Math.round((baseCentavos * centesimos) / 10_000);

export const SITUACOES_DA_TAXA = ['acima', 'prazo', 'semcomb', 'falta', 'igual'] as const;
export type SituacaoDaTaxa = (typeof SITUACOES_DA_TAXA)[number];

/** O combinado ou o cobrado de uma forma: a taxa (centésimos de 1%) e o prazo em dias; nulo = não informado. */
export interface TaxaEPrazo {
  centesimos: number | null;
  prazoDias: number | null;
}

/**
 * A situação de uma forma no mês. Sem o combinado, mostra o cobrado e não diz se está acima (CN-4); com o combinado e sem o que foi
 * cobrado, "Falta o dado" (CN-3).
 */
export function situacaoDaTaxa(combinado: TaxaEPrazo | null, cobrado: TaxaEPrazo | null): SituacaoDaTaxa {
  if (!combinado) return 'semcomb';
  if (!cobrado || (cobrado.centesimos === null && cobrado.prazoDias === null)) return 'falta';
  if (cobrado.centesimos !== null && combinado.centesimos !== null && cobrado.centesimos > combinado.centesimos) return 'acima';
  if (cobrado.prazoDias !== null && combinado.prazoDias !== null && cobrado.prazoDias > combinado.prazoDias) return 'prazo';
  return 'igual';
}
