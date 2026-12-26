import { createHash } from 'node:crypto';
import type { MesCalculado } from './conciliacao.fontes';
import { formaDoInformado } from './conciliacao.montagem';
import {
  combinadaEm,
  debitoDe,
  FORMAS_COMBINADAS,
  mesDe,
  SITUACOES_DA_TAXA,
  situacaoDaTaxa,
  ultimoDiaDoMes,
  type Canal,
  type FormaCombinada,
  type Recebivel,
  type SituacaoDaTaxa,
  type TaxaCombinada,
  type TaxaEPrazo,
} from './conciliacao.regras';
import { prazoEmTexto, reais, taxaEmTexto, type Faixa } from './conciliacao.textos';

// AS "TAXAS DO MÊS" (CN-4 e CN-13) — contas puras. Uma linha por forma e loja: o que a loja combinou, o que foi COBRADO (lido do que cada
// um informou, nunca calculado pela tabela) e a situação. O "a mais" é a soma dos recebíveis do mês antes dos ajustes: aceitar a
// diferença não apaga o que foi cobrado.

/** As formas da tela: as sete com o combinado aqui, o cartão que a venda não separou, e as duas de Taxas e margem. */
export type FormaDaTela = FormaCombinada | 'cartao' | 'ifood' | '99';

export const NOME_DA_FORMA: Record<FormaDaTela, string> = {
  credito: 'Cartão de crédito',
  debito: 'Cartão de débito',
  pix_maquininha: 'Pix na maquininha',
  pix_cardapio: 'Pix do cardápio',
  vr: 'Vale refeição',
  va: 'Vale alimentação',
  anota: 'Anota AI · iFood Pago',
  cartao: 'Cartão, sem dizer crédito ou débito',
  ifood: 'iFood',
  '99': '99',
};

const QUEM_COBRA: Record<FormaDaTela, string> = {
  credito: 'A maquininha',
  debito: 'A maquininha',
  pix_maquininha: 'A maquininha',
  pix_cardapio: 'O provedor do Pix',
  vr: 'A operadora do vale',
  va: 'A operadora do vale',
  anota: 'iFood Pago',
  cartao: 'A maquininha',
  ifood: 'iFood',
  '99': '99',
};

export interface TaxaCombinadaDaTela {
  taxa: string;
  centesimos: number;
  prazo: string;
  prazoDias: number | null;
  /** Nulo nas de Taxas e margem: lá não há data. */
  desde: string | null;
  /** O id da taxa que tem o contrato em PDF. */
  contratoId: string | null;
}
export interface TaxaCobradaDaTela {
  taxa: string | null;
  centesimos: number | null;
  prazo: string | null;
  prazoDias: number | null;
  /** "o relatório da maquininha", "o extrato"… */
  deOnde: string;
}

export interface LinhaDeTaxa {
  chave: string;
  forma: FormaDaTela;
  nome: string;
  quemCobra: string;
  unidadeId: string;
  loja: string;
  /** Onde o combinado muda: aqui, com o PIN, ou em Delivery › Gestão do catálogo › Taxas e margem. Nulo: a forma não tem combinado. */
  ondeMuda: 'aqui' | 'taxas_e_margem' | null;
  situacao: SituacaoDaTaxa;
  /** O que falta para comparar, quando a situação é "Falta o dado". */
  falta: string | null;
  combinado: TaxaCombinadaDaTela | null;
  cobrado: TaxaCobradaDaTela | null;
  /** As vendas do mês nesta forma: as conferidas, ou as do Regem quando ninguém informou. */
  baseCentavos: number;
  aMaisCentavos: number;
  /** O recebível em que a taxa ou o prazo passou do combinado: é dele o texto para quem cobra. */
  recebivel: string | null;
  /** Muda quando alguém muda o combinado: quem salva leva a que viu (V141). */
  versao: string;
}

const somar = <T>(xs: readonly T[], f: (x: T) => number): number => xs.reduce((s, x) => s + f(x), 0);

/** O combinado que está de pé numa forma da loja, resumido: dois "Salvar" sobre a mesma tela não passam um por cima do outro. */
export const versaoDoCombinado = (taxas: readonly TaxaCombinada[], unidadeId: string, forma: string): string =>
  createHash('sha256')
    .update(
      taxas
        .filter((t) => t.unidadeId === unidadeId && t.forma === forma)
        .map((t) => t.id)
        .sort()
        .join('|'),
    )
    .digest('hex')
    .slice(0, 16);

/** O dia em que se olha o combinado de um mês: o último dele ou, no mês em curso, hoje. */
export const diaDasTaxas = (mes: string, hoje: string): string => (ultimoDiaDoMes(mes) < hoje ? ultimoDiaDoMes(mes) : hoje);

/** O combinado que já foi salvo e só começa depois do dia: a tela diz quando a taxa muda. */
export function proximoCombinado(taxas: readonly TaxaCombinada[], t: Pick<LinhaDeTaxa, 'unidadeId' | 'forma'>, dia: string): { taxa: string; prazo: string; desde: string } | null {
  const p = taxas.filter((x) => x.unidadeId === t.unidadeId && x.forma === t.forma && x.valeDesde > dia).sort((a, b) => (a.valeDesde < b.valeDesde ? -1 : 1))[0];
  return p ? { taxa: taxaEmTexto(p.centesimos), prazo: prazoEmTexto(p.prazoDias), desde: p.valeDesde } : null;
}

/** A faixa do alto da gaveta da taxa: o que o combinado e o cobrado dizem juntos. */
export function faixaDaTaxa(t: LinhaDeTaxa): Faixa {
  const { combinado: comb, cobrado: cob } = t;
  switch (t.situacao) {
    case 'acima':
      return {
        tom: 'warn',
        titulo: 'Acima do combinado',
        texto: comb && cob?.taxa ? `${cob.taxa} no lugar de ${comb.taxa}: ${reais(t.aMaisCentavos)} a mais em ${reais(t.baseCentavos)}.` : `${reais(t.aMaisCentavos)} a mais do que o combinado.`,
      };
    case 'prazo':
      return { tom: 'warn', titulo: 'Prazo acima do combinado', texto: comb && cob?.prazo ? `Caiu ${cob.prazo}; o combinado é ${comb.prazo}.` : 'O dinheiro caiu depois do prazo combinado.' };
    case 'semcomb':
      return {
        tom: 'info',
        titulo: 'Sem o combinado',
        texto: t.ondeMuda === 'taxas_e_margem' ? 'Ninguém salvou a taxa em Delivery › Gestão do catálogo › Taxas e margem.' : 'Ninguém informou o contrato desta forma.',
      };
    case 'falta':
      return { tom: 'info', titulo: 'Falta o dado', texto: `Falta ${t.falta}.` };
    default:
      return { tom: 'ok', titulo: 'Igual ao combinado', texto: cob?.prazo == null || comb?.prazoDias == null ? 'A taxa confere.' : cob.taxa === null ? 'O prazo confere.' : 'A taxa e o prazo conferem.' };
  }
}

/** De que forma é cada recebível que diz o que foi cobrado. A linha sem relatório não diz a forma nem a taxa. */
function formaDe(r: Recebivel): FormaDaTela | null {
  if (r.canal === '99' || r.canal === 'ifood') return r.canal;
  if (r.canal === 'vale') return r.extra?.modalidade === 'vr' || r.extra?.modalidade === 'va' ? r.extra.modalidade : null;
  if (r.canal === 'pix' && !r.extra?.origem) return null;
  return r.extra?.origem || r.canal === 'anota' ? formaDoInformado({ canal: r.canal, modalidade: r.extra?.modalidade ?? null }) : null;
}

const DE_ONDE: Partial<Record<Canal, string>> = {
  ifood: 'o que o iFood informa de cada repasse',
  '99': 'o que a 99 informa de cada pedido',
  maq: 'o relatório da maquininha',
  pix: 'o relatório do provedor do Pix',
  anota: 'a planilha do portal do iFood Pago',
};

function oQueFalta(forma: FormaDaTela, loja: string, combinado: boolean): string {
  switch (forma) {
    case 'credito':
    case 'debito':
    case 'cartao':
    case 'pix_maquininha':
      return `o relatório da maquininha da ${loja}`;
    case 'pix_cardapio':
      return 'o relatório do provedor do Pix';
    case 'vr':
    case 'va':
      return 'o que a operadora do vale pagou';
    case 'anota':
      return combinado ? 'a planilha do portal do iFood Pago' : 'a planilha do portal do iFood Pago, e o combinado do contrato';
    case 'ifood':
      return 'o que o iFood informa de cada repasse';
    default:
      return 'o que a 99 informa de cada pedido';
  }
}

/**
 * O cobrado de uma forma, na soma dos recebíveis dela no mês. A situação é a MESMA dos recebíveis: "acima" só quando algum deles passou
 * do combinado (o centavo de arredondamento de cada venda não passa), e "prazo" só quando algum caiu depois do dia de banco.
 */
function cobradoNoMes(rs: readonly Recebivel[], combinado: TaxaEPrazo | null): { mostra: { centesimos: number | null; prazoDias: number | null } | null; compara: TaxaEPrazo | null; aMais: number } {
  const comTaxa = rs.filter((r) => r.taxa?.cobrada != null);
  const comPrazo = rs.filter((r) => r.prazo !== null);
  const aMais = somar(rs, (r) => debitoDe(r, 'taxa'));
  if (!comTaxa.length && !comPrazo.length) return { mostra: null, compara: null, aMais };
  const base = somar(comTaxa, (r) => r.taxa!.baseCentavos);
  const centesimos = comTaxa.length ? Math.round(base > 0 ? somar(comTaxa, (r) => r.taxa!.cobrada! * r.taxa!.baseCentavos) / base : comTaxa[0].taxa!.cobrada!) : null;
  const prazoDias = comPrazo.length ? Math.max(...comPrazo.map((r) => r.prazo!.real)) : null;
  const conferida = comTaxa.some((r) => r.taxa!.combinada !== null);
  const passou = comPrazo.some((r) => r.prazo!.passou);
  const ate = (v: number | null, teto: number | null | undefined) => (v === null || teto == null ? v : Math.min(v, teto));
  return {
    mostra: { centesimos, prazoDias },
    compara: {
      centesimos: aMais > 0 ? Math.max(centesimos ?? 0, (combinado?.centesimos ?? 0) + 1) : conferida ? ate(centesimos, combinado?.centesimos) : centesimos,
      prazoDias: passou ? Math.max(prazoDias!, (combinado?.prazoDias ?? 0) + 1) : ate(prazoDias, combinado?.prazoDias),
    },
    aMais,
  };
}

/** As taxas do mês de todas as lojas. A forma aparece quando tem combinado, venda no mês ou recebível no mês. */
export function taxasDoMes(calc: MesCalculado, mes: string, hoje: string): LinhaDeTaxa[] {
  const { dados } = calc;
  const fim = diaDasTaxas(mes, hoje);
  const ativas = dados.lojas.filter((l) => l.ativa);
  const lojaDe = (u: string | null) => u ?? (ativas.length === 1 ? ativas[0].id : null);
  // Os recebíveis do mês ANTES dos ajustes da pessoa: o que foi cobrado a mais não some porque ela aceitou.
  const recebiveis = calc.linhas.map((l) => calc.brutos.get(l.recebivel.chave) ?? l.recebivel);
  const out: LinhaDeTaxa[] = [];

  for (const loja of dados.lojas) {
    const daLoja = <T extends { unidadeId: string | null; dia: string }>(xs: readonly T[]) => xs.filter((x) => lojaDe(x.unidadeId) === loja.id && mesDe(x.dia) === mes);
    const vendas = daLoja(dados.vendasPorForma);
    const canais = daLoja(dados.vendasPorCanal);
    const venda: Record<FormaDaTela, number> = {
      credito: somar(vendas.filter((v) => v.grupo === 'credito'), (v) => v.centavos),
      debito: somar(vendas.filter((v) => v.grupo === 'debito'), (v) => v.centavos),
      cartao: somar(vendas.filter((v) => v.grupo === 'cartao'), (v) => v.centavos),
      vr: somar(vendas.filter((v) => v.grupo === 'vr'), (v) => v.centavos),
      va: somar(vendas.filter((v) => v.grupo === 'va'), (v) => v.centavos),
      // O Pix pago na maquininha não se separa do Pix na chave da loja: a venda dele só aparece pelo relatório.
      pix_maquininha: 0,
      pix_cardapio: somar(daLoja(dados.pixDoCardapio), (v) => v.centavos),
      anota: somar(canais.filter((v) => v.plataforma === 'anotaai'), (v) => v.onlineCentavos),
      ifood: somar(canais.filter((v) => v.plataforma === 'ifood'), (v) => v.centavos),
      '99': somar(canais.filter((v) => v.plataforma === '99food'), (v) => v.centavos),
    };
    const porForma = new Map<FormaDaTela, Recebivel[]>();
    for (const r of recebiveis) {
      const f = r.unidadeId === loja.id ? formaDe(r) : null;
      if (f) porForma.set(f, [...(porForma.get(f) ?? []), r]);
    }

    for (const forma of [...FORMAS_COMBINADAS, 'cartao'] as FormaDaTela[]) {
      const rs = porForma.get(forma) ?? [];
      const comb = forma === 'cartao' ? null : combinadaEm(dados.taxas, loja.id, forma as FormaCombinada, fim);
      if (!comb && !venda[forma] && !rs.length) continue;
      const cob = cobradoNoMes(rs, comb && { centesimos: comb.centesimos, prazoDias: comb.prazoDias });
      const situacao: SituacaoDaTaxa = forma === 'cartao' || (forma === 'anota' && !comb && !cob.mostra) ? 'falta' : situacaoDaTaxa(comb && { centesimos: comb.centesimos, prazoDias: comb.prazoDias }, cob.compara);
      const doCanal = rs.find((r) => r.taxa?.cobrada != null || r.prazo);
      out.push({
        chave: `${loja.id}:${forma}`,
        forma,
        nome: NOME_DA_FORMA[forma],
        quemCobra: comb?.quemCobra ?? doCanal?.extra?.quemCobra ?? QUEM_COBRA[forma],
        unidadeId: loja.id,
        loja: loja.nome,
        ondeMuda: forma === 'cartao' ? null : 'aqui',
        situacao,
        falta: situacao === 'falta' ? oQueFalta(forma, loja.nome, !!comb) : null,
        combinado: comb && { taxa: taxaEmTexto(comb.centesimos), centesimos: comb.centesimos, prazo: prazoEmTexto(comb.prazoDias), prazoDias: comb.prazoDias, desde: comb.valeDesde, contratoId: comb.temContrato ? comb.id : null },
        cobrado: cob.mostra && {
          taxa: cob.mostra.centesimos === null ? null : taxaEmTexto(cob.mostra.centesimos),
          centesimos: cob.mostra.centesimos,
          prazo: cob.mostra.prazoDias === null ? null : prazoEmTexto(cob.mostra.prazoDias),
          prazoDias: cob.mostra.prazoDias,
          deOnde: doCanal!.extra?.origem ? (DE_ONDE[doCanal!.canal] ?? 'o relatório importado') : 'o extrato: o crédito que bateu com a venda menos a taxa combinada',
        },
        baseCentavos: somar(rs, (r) => r.taxa?.baseCentavos ?? 0) || venda[forma],
        aMaisCentavos: cob.aMais,
        recebivel: (rs.find((r) => debitoDe(r, 'taxa') !== 0) ?? rs.find((r) => r.prazo?.passou))?.chave ?? null,
        versao: versaoDoCombinado(dados.taxas, loja.id, forma),
      });
    }
    for (const canal of ['ifood', '99'] as const) {
      const linha = doMarketplace(canal, loja, porForma.get(canal) ?? [], venda[canal]);
      if (linha) out.push(linha);
    }
  }
  const ordem = (t: LinhaDeTaxa) => SITUACOES_DA_TAXA.indexOf(t.situacao);
  return out.sort((a, b) => ordem(a) - ordem(b) || b.aMaisCentavos - a.aMaisCentavos || (a.loja !== b.loja ? (a.loja < b.loja ? -1 : 1) : a.chave < b.chave ? -1 : 1));

  /**
   * O iFood e a 99: o combinado mora em Taxas e margem, com a comissão pela entrega (da loja ou do app). A 99 informa o percentual só da
   * comissão, e é ela que se compara; o iFood ainda não informa nenhum.
   */
  function doMarketplace(canal: 'ifood' | '99', loja: { id: string; nome: string }, rs: readonly Recebivel[], vendaDoMes: number): LinhaDeTaxa | null {
    const comb = calc.margem.get(loja.id)?.[canal === '99' ? '99food' : 'ifood'] ?? null;
    if (!vendaDoMes && !rs.length) return null;
    // As vendas da fatura da 99 deste mês, com a taxa e a entrega de cada uma. Uma leitura sem o percentual não diz nada.
    const chaves = new Set(rs.map((r) => r.chave));
    const cobradas =
      canal === '99'
        ? dados.semanas99
            .filter((s) => chaves.has(`99:${s.id}`))
            .flatMap((s) => s.linhas)
            .filter((l) => l.tipo === 1 && l.taxaComissao !== null && l.comissaoBase > 0)
        : [];
    const entregas = [...new Set(cobradas.map((l) => l.entrega))].filter((e) => e === 1 || e === 2).sort();
    const doApp = (e: number | null) => (e === 1 ? comb!.app : comb!.loja);
    const usadas = comb ? (entregas.length ? entregas : [2]).map((e) => ({ e, t: doApp(e) })) : [];
    const rotulo = (e: number | null) => (e === 1 ? 'entrega da 99' : 'entrega da loja');
    const escrita = (x: { comissao: number; pagamento: number }) => `${taxaEmTexto(x.comissao)}${x.pagamento ? ` + ${taxaEmTexto(x.pagamento)}` : ''}`;
    const base = somar(cobradas, (l) => l.comissaoBase);
    const media = base > 0 ? Math.round(somar(cobradas, (l) => l.taxaComissao! * l.comissaoBase) / base) : null;
    const aMais = somar(rs, (r) => debitoDe(r, 'taxa'));
    const situacao: SituacaoDaTaxa = !comb ? 'semcomb' : media === null ? 'falta' : aMais > 0 ? 'acima' : 'igual';
    return {
      chave: `${loja.id}:${canal}`,
      forma: canal,
      nome: NOME_DA_FORMA[canal],
      quemCobra: entregas.length === 1 ? `${QUEM_COBRA[canal]} · ${rotulo(entregas[0])}` : QUEM_COBRA[canal],
      unidadeId: loja.id,
      loja: loja.nome,
      ondeMuda: 'taxas_e_margem',
      situacao,
      falta: situacao === 'falta' ? oQueFalta(canal, loja.nome, true) : null,
      combinado: usadas.length
        ? {
            taxa: usadas.length > 1 ? usadas.map((u) => `${escrita(u.t)} (${rotulo(u.e)})`).join(' e ') : escrita(usadas[0].t),
            centesimos: usadas[0].t.comissao,
            prazo: 'toda semana',
            prazoDias: null,
            desde: null,
            contratoId: null,
          }
        : null,
      cobrado:
        media === null
          ? null
          : {
              taxa: `${[...new Set(cobradas.map((l) => l.taxaComissao!))].sort((a, b) => a - b).map(taxaEmTexto).join(' e ')} de comissão`,
              centesimos: media,
              prazo: 'toda semana',
              prazoDias: null,
              deOnde: DE_ONDE[canal]!,
            },
      baseCentavos: base || vendaDoMes,
      aMaisCentavos: aMais,
      recebivel: rs.find((r) => debitoDe(r, 'taxa') !== 0)?.chave ?? null,
      versao: versaoDoCombinado([], loja.id, canal),
    };
  }
}

/** O que o gerente sem "Ver valores em R$" recebe: a forma, quem cobra e a situação — nem a taxa, nem o prazo, nem os reais (CN-13). */
export type TaxaSemValores = Pick<LinhaDeTaxa, 'chave' | 'forma' | 'nome' | 'unidadeId' | 'loja' | 'ondeMuda' | 'situacao'> & { quemCobra: string };
export const semOsValores = (t: LinhaDeTaxa): TaxaSemValores => ({
  chave: t.chave,
  forma: t.forma,
  nome: t.nome,
  quemCobra: t.quemCobra,
  unidadeId: t.unidadeId,
  loja: t.loja,
  ondeMuda: t.ondeMuda,
  situacao: t.situacao,
});
