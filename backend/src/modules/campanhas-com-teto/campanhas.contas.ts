import { precoPublicado } from '../whatsapp/whatsapp-gasto';

// As contas das campanhas com teto (fases CV1 a CV3; protótipo `mockups/regem-campanhas-e-vagas.html`; mig 650), sem banco, sem rede e sem
// relógio: o teto do mês, a proposta da semana, com quantos pedidos ela se paga, o resultado e o anúncio lido do Liame. Dinheiro em centavos
// inteiros. O preço de uma mensagem não cabe em centavos (R$ 0,3217), então o teto guarda décimos de milésimo de real: 3217 por mensagem.

// ─── o preço da mensagem ─────────────────────────────────────────────────

/** Décimos de milésimo de real num centavo. */
export const DM_POR_CENTAVO = 100;
export const paraDm = (centavos: number): number => Math.round(centavos) * DM_POR_CENTAVO;
export const emCentavos = (dm: number): number => Math.round(dm / DM_POR_CENTAVO);

export type TipoDeMensagem = 'marketing' | 'utilidade';
/** O preço que a Meta publica para o Brasil, por mensagem entregue: o mesmo da tela "Uso e gasto". */
export const precoEmDm = (tipo: TipoDeMensagem): number => Math.round(precoPublicado(tipo === 'marketing' ? 'MARKETING' : 'UTILITY') * 10_000);
export const custoEmCentavos = (mensagens: number, tipo: TipoDeMensagem = 'marketing'): number => emCentavos(mensagens * precoEmDm(tipo));

// ─── o teto do mês ───────────────────────────────────────────────────────

/** Uma parte do gasto do mês: uma campanha ou uma automática. */
export type ParteDoGasto = { nome: string; mensagens: number; centavos: number };
export type QuadroDoTeto = { teto: number; saiu: number; marcado: number; cabe: number; chegou: boolean };

/** Cada parte já vem no centavo, e a soma é a das partes: o que a tela mostra bate com o detalhe dela. O teto nunca fica negativo na tela. */
export function quadroDoTeto(teto: number, saiu: readonly { centavos: number }[], marcado: readonly { centavos: number }[]): QuadroDoTeto {
  const soma = (l: readonly { centavos: number }[]) => l.reduce((t, x) => t + x.centavos, 0);
  const jaSaiu = soma(saiu);
  const vaiSair = soma(marcado);
  const cabe = Math.max(0, teto - jaSaiu - vaiSair);
  return { teto, saiu: jaSaiu, marcado: vaiSair, cabe, chegou: cabe < Math.ceil(precoEmDm('marketing') / DM_POR_CENTAVO) };
}

// ─── por que agora: o dia fraco ──────────────────────────────────────────

/** Um dia que a loja abriu: a data e o que vendeu. Feriado, dia fechado e dia com evento ficam de fora antes de chegar aqui. */
export type DiaDeVenda = { dia: string; diaDaSemana: number; centavos: number };
export type DiaFraco = { diaDaSemana: number; media: number; vizinhos: number; queda: number; semanas: number; porDia: { diaDaSemana: number; media: number }[] };

/** Só segunda a quinta se comparam: sexta, sábado e domingo são outra casa, e contra eles qualquer terça parece fraca. */
export const DIAS_COMUNS = [1, 2, 3, 4] as const;
export const SEMANAS_DO_DIA_FRACO = 6;
/** Abaixo disso é o vai e vem de sempre, e não um dia fraco. */
export const QUEDA_QUE_CHAMA = 20;

const media = (l: readonly number[]): number => Math.round(l.reduce((t, x) => t + x, 0) / l.length);

/**
 * O dia comum que mais fica atrás dos outros comuns. Pede as seis semanas dele e, dos vizinhos, pelo menos dois dias com as seis: sem isso,
 * a resposta é "ainda não dá para dizer", e não uma proposta por palpite.
 */
export function diaFraco(dias: readonly DiaDeVenda[], semanas = SEMANAS_DO_DIA_FRACO): DiaFraco | null {
  const porDia = new Map<number, number[]>();
  for (const d of dias) porDia.set(d.diaDaSemana, [...(porDia.get(d.diaDaSemana) ?? []), d.centavos]);
  const medias = [...porDia.entries()].filter(([, l]) => l.length >= semanas).map(([diaDaSemana, l]) => ({ diaDaSemana, media: media(l) }));
  const comuns = medias.filter((m) => (DIAS_COMUNS as readonly number[]).includes(m.diaDaSemana));
  if (comuns.length < 3) return null;
  const comparados = comuns.map((m) => {
    const outros = comuns.filter((o) => o.diaDaSemana !== m.diaDaSemana);
    const vizinhos = outros.reduce((t, o) => t + o.media, 0) / outros.length;
    return { ...m, vizinhos, queda: vizinhos > 0 ? Math.round(((vizinhos - m.media) * 100) / vizinhos) : 0 };
  });
  const pior = comparados.sort((a, b) => b.queda - a.queda || a.diaDaSemana - b.diaDaSemana)[0];
  if (pior.queda < QUEDA_QUE_CHAMA) return null;
  return {
    diaDaSemana: pior.diaDaSemana, media: pior.media, vizinhos: Math.round(pior.vizinhos), queda: pior.queda, semanas,
    porDia: medias.sort((a, b) => ((a.diaDaSemana + 6) % 7) - ((b.diaDaSemana + 6) % 7)),
  };
}

// ─── por que agora: a sobra do estoque ───────────────────────────────────

/** O que sobra do lote no fim do dia em que ele vence, usando o de costume de cada dia, o de hoje inclusive. Uma casa a mais que a tela mostra. */
export function sobraDoLote(quantidade: number, usoDeCadaDia: readonly number[]): number {
  const usa = usoDeCadaDia.reduce((t, x) => t + x, 0);
  return Math.max(0, Number((quantidade - usa).toPrecision(12)));
}

// ─── quem recebe ─────────────────────────────────────────────────────────

export type QuemRecebe = { combinam: number; sairam: number; oferta: number; podem: number; controle: number; recebem: number };
/** Quantas pessoas, contando as que ficam sem receber, para que no máximo `maximo` recebam. */
export function vagasPara(maximo: number, pctDoControle: number): number {
  const recebem = (n: number) => n - Math.round((n * pctDoControle) / 100);
  let n = Math.floor((Math.max(0, maximo) * 100) / (100 - pctDoControle));
  while (recebem(n + 1) <= maximo) n++;
  while (n > 0 && recebem(n) > maximo) n--;
  return n;
}

/** De quem combina com a campanha, sai quem pediu para sair e quem já recebeu oferta; de quem sobra, uma parte fica sem receber, para medir. */
export function quemRecebe(combinam: number, sairam: number, oferta: number, pctDoControle: number): QuemRecebe {
  const podem = Math.max(0, combinam - sairam - oferta);
  const controle = Math.round((podem * pctDoControle) / 100);
  return { combinam, sairam, oferta, podem, controle, recebem: podem - controle };
}

// ─── com quantos pedidos a mais ela se paga ──────────────────────────────

/** Sem saber quanto sobra de um pedido, ou sem sobrar nada, não há número a prometer. */
export function paraSePagar(custoCentavos: number, sobraPorPedido: number | null): number | null {
  if (sobraPorPedido === null || sobraPorPedido <= 0) return null;
  return Math.ceil(custoCentavos / sobraPorPedido);
}

// ─── o resultado ─────────────────────────────────────────────────────────

/** r receberam e p pediram; c ficaram sem receber e q pediram. A sobra é a de um pedido da oferta, em centavos. */
export type Medida = { r: number; p: number; c: number; q: number };
export type Veredito = 'valeu' | 'por_pouco' | 'nao_se_pagou' | 'nao_vendeu' | 'vendeu_mais' | 'sem_comparacao';

/** Quantos pediram por causa da mensagem: o que passou do que o grupo sem mensagem faria. Sem esse grupo, não há como dizer. */
export function pediramAMais(m: Medida): number | null {
  if (m.c <= 0) return null;
  return Math.max(0, Math.floor((m.p * m.c - m.r * m.q) / m.c));
}
/** O que sobrou dos pedidos a mais, já sem o custo das mensagens. */
export function sobrouDepois(m: Medida, sobraPorPedido: number | null, custoCentavos: number): number | null {
  const aMais = pediramAMais(m);
  if (aMais === null || (sobraPorPedido === null && aMais > 0)) return null;
  return aMais * (sobraPorPedido ?? 0) - custoCentavos;
}
/** Menos de R$ 30 de sobra: valeu, por pouco. */
export const POR_POUCO = 3000;
export function veredito(m: Medida, sobraPorPedido: number | null, custoCentavos: number): Veredito {
  const aMais = pediramAMais(m);
  if (aMais === null) return 'sem_comparacao';
  if (aMais === 0) return 'nao_vendeu';
  const saldo = sobrouDepois(m, sobraPorPedido, custoCentavos);
  if (saldo === null) return 'vendeu_mais';
  if (saldo < 0) return 'nao_se_pagou';
  return saldo < POR_POUCO ? 'por_pouco' : 'valeu';
}

/** Com menos de 100 pessoas sem a mensagem, somando as campanhas, o número ainda é uma pista. */
export const GENTE_PARA_DECIDIR = 100;
export type Juntas = Medida & { campanhas: number; em100Com: number | null; em100Sem: number | null; daParaDecidir: boolean };
export function juntar(medidas: readonly Medida[]): Juntas {
  const soma = (campo: keyof Medida) => medidas.reduce((t, m) => t + m[campo], 0);
  const [r, p, c, q] = [soma('r'), soma('p'), soma('c'), soma('q')];
  const em100 = (n: number, de: number) => (de > 0 ? Math.round((n * 100) / de) : null);
  return { r, p, c, q, campanhas: medidas.length, em100Com: em100(p, r), em100Sem: em100(q, c), daParaDecidir: c >= GENTE_PARA_DECIDIR };
}

// ─── o anúncio pago, lido do Liame ───────────────────────────────────────

/** A verba e o gasto de um anúncio: quantos dias já contam no gasto e quantos faltam até ela ter de durar. */
export type Verba = { verba: number; gasto: number; diasCorridos: number; diasQueFaltam: number };
export type ContaDaVerba = { acabaEmDias: number | null; acabaAntes: boolean; sobra: number; porDiaDaqui: number | null };
/**
 * Se o gasto seguir igual, em quantos dias, contados do último dia somado, a verba acaba; quanto sobra (ou falta) no fim do período; e o
 * que dá para gastar por dia daqui para a verba durar até lá. Anúncio que ainda não gastou não tem ritmo, e nada se diz dele.
 */
export function contaDaVerba(v: Verba): ContaDaVerba {
  const resta = v.verba - v.gasto;
  const porDiaDaqui = v.diasQueFaltam > 0 ? Math.max(0, Math.floor(resta / v.diasQueFaltam)) : null;
  if (v.gasto <= 0 || v.diasCorridos <= 0) return { acabaEmDias: null, acabaAntes: false, sobra: resta, porDiaDaqui };
  // Tudo em inteiros até a última divisão: 480,00 ÷ (420,00 ÷ 11) = 12,57 dias, e a verba acaba no 13º.
  const acabaEmDias = Math.floor((resta * v.diasCorridos) / v.gasto) + 1;
  const sobra = Math.round((resta * v.diasCorridos - v.gasto * v.diasQueFaltam) / v.diasCorridos);
  return { acabaEmDias: Math.max(0, acabaEmDias), acabaAntes: sobra < 0, sobra, porDiaDaqui };
}
export const custoPorPedido = (gastoCentavos: number, pedidos: number | null): number | null => (pedidos && pedidos > 0 ? Math.round(gastoCentavos / pedidos) : null);
