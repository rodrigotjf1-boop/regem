// POR DENTRO × POR FORA (FR-7) — o IBS e a CBS da loja do Simples dos dois jeitos, com os números dela. Funções puras: quem lê a venda, as
// compras e a alíquota é o `fiscal-conferencia-dentro-fora.service.ts`.
//
// Por dentro: tudo no DAS, como hoje. Por fora: o DAS sem a parte do IBS e da CBS, e os dois à parte, no regime regular: o imposto da venda
// menos o crédito das compras. A escolha é da EMPRESA (o CNPJ inteiro), na janela do portal do Simples.
//
// O Regem mostra a conta e o que ela não sabe. Nunca diz qual lado escolher: isso é do presidente com o contador.
import { somarDias } from '../../common/data';
import { diaCurto } from '../../common/horario-da-data';
import { diasEntre } from '../../common/regras-escala';
import { deInteiro, dividirHalfEven, paraInteiro, PARTE_CBS_E_IBS } from '../fiscal/ibscbs-simples';
import type { Contador, Loja } from './fiscal-conferencia.comum';
import type { aliquotaDaLoja } from './fiscal-conferencia.prontidao';
import { bebidaAlcoolica, fontesPorId, origemDoProduto, origemNaNota, type ProdutoFiscal } from './fiscal-conferencia.regras';
import { CADASTRO_DO_CONTADOR, CONFIGURACAO, diaBr, emReais, nomes, type OndeFica } from './fiscal-conferencia.textos';

// ─── As alíquotas e as janelas ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * As alíquotas de 2027, em % com 2 casas. A cheia: a CBS de referência (10,50%, Resolução do Senado 61/2026) menos 0,1 ponto, mais o IBS de
 * 0,1%. A do que o bar e o restaurante preparam é 40% menor (LC 214/2025, art. 275); a bebida alcoólica e a revenda ficam na cheia.
 */
export const CHEIA = 1_050n;
export const DE_RESTAURANTE = 630n;
/** O último dia que a tabela do Simples de 2027 e 2028 cobre: em 2029 a conta é outra. */
const ULTIMO_DIA = '2028-12-31';

/** O IBS e a CBS ficam fora do preço: do que a loja recebeu, a parte que é imposto. */
export const impostoPorFora = (centavos: number, aliquota: bigint): number =>
  Number(dividirHalfEven(BigInt(centavos) * aliquota, 10_000n + aliquota));

type DiasDaJanela = { de: string; ate: string; vale: string; cancelar: string };
/** Quando a empresa escolhe, para quais meses, e quando dá para voltar (Resolução CGSN 140/2018, mudada pela 190 e pela 196 de 2026). */
export const JANELAS: readonly DiasDaJanela[] = [
  { de: '2027-03-01', ate: '2027-03-31', vale: 'de julho a dezembro de 2027', cancelar: 'de 01 a 31/05/2027' },
  { de: '2027-09-01', ate: '2027-09-30', vale: 'de janeiro a junho de 2028', cancelar: 'de 01 a 30/11/2027' },
];

export type Janela = DiasDaJanela & { quando: string; aberta: boolean };

/** A janela aberta ou a próxima. Nulo: depois da última que a norma já marcou. */
export function janelaDaEscolha(hoje: string): Janela | null {
  const j = JANELAS.find((x) => x.ate >= hoje);
  return j ? { ...j, quando: `${j.de.slice(8)} a ${diaBr(j.ate)}`, aberta: j.de <= hoje } : null;
}

export type FaixaDaJanela = { titulo: string; texto: string; fontes: ReturnType<typeof fontesPorId> };

export function faixaDaJanela(hoje: string): FaixaDaJanela | null {
  const j = janelaDaEscolha(hoje);
  return j && {
    titulo: `${j.aberta ? 'A janela está aberta' : 'Próxima janela'}: ${j.quando}`,
    texto: `Vale ${j.vale}. Cancelar, só ${j.cancelar}. A escolha não acaba sozinha: continua até a loja renunciar.`,
    fontes: fontesPorId(['BR-67']),
  };
}

// ─── O período ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Periodo = { inicio: string; fim: string; dias: number };

/** 13 semanas inteiras até ontem: todo dia da semana pesa igual. Quem começou a vender depois entra no primeiro dia de venda. */
export const DIAS_DA_CONTA = 91;
export function periodoDaConta(hoje: string, primeiraVenda: string | null = null): Periodo {
  const fim = somarDias(hoje, -1);
  const desde = somarDias(hoje, -DIAS_DA_CONTA);
  const inicio = primeiraVenda && primeiraVenda > desde ? primeiraVenda : desde;
  return { inicio, fim, dias: diasEntre(inicio, fim) + 1 };
}

/** O total do período na média de um mês (o ano tem 365 dias e 12 meses). */
export const naMediaDoMes = (centavos: number, dias: number): number =>
  Number(dividirHalfEven(BigInt(centavos) * 365n, 12n * BigInt(dias)));

// ─── A venda em três partes ──────────────────────────────────────────────────────────────────────────────────────────────

/** A venda de cada parte, em centavos, como o relatório de produtos a conta. */
export type PartesDaVenda = {
  casa: number;
  alcool: number;
  revenda: number;
  /** Dentro das três: o que o cadastro não diz de onde vem, levado como a nota o leva hoje. */
  semOrigem: number;
};

/** Cada produto vendido na parte dele. O que saiu do cadastro não entra: a venda dele se divide como o resto. */
export function partesDaVenda(vendidos: { cadastro: ProdutoFiscal | null; centavos: number }[]): PartesDaVenda {
  const partes: PartesDaVenda = { casa: 0, alcool: 0, revenda: 0, semOrigem: 0 };
  for (const { cadastro: p, centavos } of vendidos) {
    if (!p) continue;
    const alcool = bebidaAlcoolica(p.ncm);
    partes[alcool ? 'alcool' : origemNaNota(p)] += centavos;
    if (!alcool && origemDoProduto(p) === 'nao_diz') partes.semOrigem += centavos;
  }
  return partes;
}

// ─── A conta ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const CREDITOS = ['nenhuma', 'metade', 'todas'] as const;
export type CreditoDasCompras = (typeof CREDITOS)[number];
export type LinhaDaConta = { rotulo: string; detalhe: string | null; centavos: number };
export type LadoDaConta = { linhas: LinhaDaConta[]; totalCentavos: number };
type Numero = { chave: string; titulo: string; centavos: number | null; deOnde: string; porFora: string };

export type ContaPronta = {
  situacao: 'pronta';
  /** "Loja Centro", "As duas lojas". */
  quem: string;
  periodo: string;
  janela: FaixaDaJanela | null;
  dentro: LadoDaConta;
  /** As três contas já vão prontas: a tela só mostra a do crédito escolhido. */
  fora: Record<CreditoDasCompras, LadoDaConta & { titulo: string; texto: string }>;
  numeros: Numero[];
  naoSabe: string[];
  fontes: ReturnType<typeof fontesPorId>;
  contador: { nome: string | null; temWhatsapp: boolean; onde: OndeFica | null; vaiJunto: string };
  /** A pergunta pronta para o contador. */
  mensagem: string;
};

export type AplicativoSemComissao = 'ifood' | '99food';
const SEM_COMISSAO: Record<AplicativoSemComissao, { de: string; porque: string }> = {
  ifood: { de: 'do iFood', porque: 'A do iFood o Regem ainda não recebe.' },
  '99food': { de: 'da 99', porque: 'A da 99 ainda não chegou neste período.' },
};

/** O que a conta usa, em centavos: a venda, a gorjeta, as compras e a comissão são os totais do período. */
export type NumerosDaEmpresa = {
  lojas: { nomes: string[]; todas: boolean };
  periodo: Periodo;
  aliquota: Extract<NonNullable<ReturnType<typeof aliquotaDaLoja>>, { vale: true }>;
  venda: number;
  gorjeta: number;
  partes: PartesDaVenda;
  compras: number;
  aplicativos: {
    /** A comissão e a entrega que a 99 cobrou. Nulo: sem a 99, ou nenhum repasse dela no período. */
    da99: number | null;
    /** Os ligados na loja cuja comissão o Regem não tem: o iFood sempre, a 99 quando nenhum repasse chegou. */
    semComissao: AplicativoSemComissao[];
  };
  /** Já de um mês. Nulo: nada lançado nem informado. */
  folha: { centavos: number; deOnde: string } | null;
  empresa: string;
  contador: Contador | null;
  /** Como a mensagem chama o contador ("Rita"). */
  chamado: string | null;
};

const porcento = (v: string) => `${v.replace('.', ',')}%`;
const DA_CASA = porcento(deInteiro(DE_RESTAURANTE, 2));
const DA_CHEIA = porcento(deInteiro(CHEIA, 2));
const DO_DAS = porcento(deInteiro(PARTE_CBS_E_IBS, 2).replace(/0$/, ''));

/** "Loja Centro" · "As duas lojas" · "As 3 lojas" · "Loja Centro e Loja Barra", quando a empresa tem outras. */
function deQuem({ nomes: lojas, todas }: NumerosDaEmpresa['lojas']): string {
  if (!todas || lojas.length === 1) return nomes(lojas);
  return lojas.length === 2 ? 'As duas lojas' : `As ${lojas.length} lojas`;
}

const periodoEscrito = ({ inicio, fim }: Periodo): string =>
  inicio === fim ? diaBr(fim) : `${inicio.slice(0, 4) === fim.slice(0, 4) ? diaCurto(inicio) : diaBr(inicio)} a ${diaBr(fim)}`;

const DO_CREDITO: Record<CreditoDasCompras, string> = {
  nenhuma: 'nenhuma compra', metade: 'metade das compras', todas: 'todas, com o imposto cheio',
};

/** A venda do mês nas três partes, na proporção do que os produtos venderam. A soma é a venda, sem sobra de centavo. */
function dividir(venda: number, p: PartesDaVenda): Pick<PartesDaVenda, 'casa' | 'alcool' | 'revenda'> {
  const soma = p.casa + p.alcool + p.revenda;
  // Nenhum produto conhecido: tudo no que a loja prepara, que é o que ela vende.
  if (soma <= 0) return { casa: venda, alcool: 0, revenda: 0 };
  const parte = (v: number) => Number(dividirHalfEven(BigInt(venda) * BigInt(v), BigInt(soma)));
  const alcool = parte(p.alcool);
  const revenda = Math.min(parte(p.revenda), venda - alcool);
  return { casa: venda - alcool - revenda, alcool, revenda };
}

/** A conta dos dois jeitos, na média de um mês. */
export function montarAConta(n: NumerosDaEmpresa, hoje: string): ContaPronta {
  const doMes = (centavos: number) => naMediaDoMes(centavos, n.periodo.dias);
  const venda = doMes(n.venda);
  const { casa, alcool, revenda } = dividir(venda, n.partes);
  const compras = doMes(Math.max(n.compras, 0));
  const comissao = n.aplicativos.da99 === null ? null : doMes(n.aplicativos.da99);
  const { efetiva } = n.aliquota;

  // Por dentro: a alíquota da loja sobre a venda; 15,5% dela é o IBS e a CBS.
  const das = Number(dividirHalfEven(BigInt(venda) * paraInteiro(efetiva, 4), 1_000_000n));
  const doIbsECbs = Number(dividirHalfEven(BigInt(das) * PARTE_CBS_E_IBS, 10_000n));

  // Por fora: o imposto de cada parte da venda, menos o das compras. O crédito que passa do imposto não vira desconto no DAS.
  const imposto = {
    casa: impostoPorFora(Math.max(casa - (comissao ?? 0), 0), DE_RESTAURANTE),
    alcool: impostoPorFora(alcool, CHEIA),
    revenda: impostoPorFora(revenda, CHEIA),
  };
  const devido = imposto.casa + imposto.alcool + imposto.revenda;
  const creditoCheio = impostoPorFora(compras, CHEIA);
  const lado = (credito: CreditoDasCompras): LadoDaConta => {
    const das2 = das - doIbsECbs;
    const cabe = credito === 'todas' ? creditoCheio : credito === 'metade' ? Math.round(creditoCheio / 2) : 0;
    const usado = Math.min(cabe, devido);
    return {
      linhas: [
        { rotulo: 'DAS sem o IBS e a CBS', detalhe: null, centavos: das2 },
        { rotulo: 'Feito na casa', detalhe: comissao ? `${DA_CASA}, sem a comissão do aplicativo` : DA_CASA, centavos: imposto.casa },
        { rotulo: 'Bebida alcoólica', detalhe: DA_CHEIA, centavos: imposto.alcool },
        { rotulo: 'Revenda', detalhe: DA_CHEIA, centavos: imposto.revenda },
        {
          rotulo: 'Crédito das compras',
          detalhe: `${DO_CREDITO[credito]}${cabe > devido ? ', até o valor do imposto; o resto fica para os meses seguintes' : ''}`,
          centavos: usado ? -usado : 0,
        },
      ],
      totalCentavos: das2 + devido - usado,
    };
  };
  const lados = { nenhuma: lado('nenhuma'), metade: lado('metade'), todas: lado('todas') };
  const diferenca = (credito: CreditoDasCompras) => lados[credito].totalCentavos - das;
  const aMaisOuAMenos = (d: number) => (d === 0 ? 'daria o mesmo' : `seriam ${emReais(Math.abs(d))} a ${d > 0 ? 'mais' : 'menos'}`);
  const resultado = (credito: CreditoDasCompras) => {
    const d = diferenca(credito);
    return {
      ...lados[credito],
      titulo: d === 0 ? 'Os dois lados dariam o mesmo' : `Por fora custaria ${emReais(Math.abs(d))} a ${d > 0 ? 'mais' : 'menos'} por mês`,
      texto:
        (credito === 'todas'
          ? 'É o melhor caso desta conta, com crédito em todas as compras.'
          : `No melhor caso, com crédito em todas as compras, ${aMaisOuAMenos(diferenca('todas'))}.`) + ' A escolha é sua, com o contador.',
    };
  };

  const janela = janelaDaEscolha(hoje);
  const quem = deQuem(n.lojas);
  return {
    situacao: 'pronta',
    quem,
    periodo: `média de um mês, com as vendas de ${periodoEscrito(n.periodo)}`,
    janela: faixaDaJanela(hoje),
    dentro: {
      linhas: [
        { rotulo: 'Venda do mês', detalhe: 'sem a gorjeta', centavos: venda },
        { rotulo: 'DAS', detalhe: `${porcento(efetiva)} da venda`, centavos: das },
        { rotulo: 'Dele, IBS e CBS', detalhe: `${DO_DAS} do DAS`, centavos: doIbsECbs },
      ],
      totalCentavos: das,
    },
    fora: { nenhuma: resultado('nenhuma'), metade: resultado('metade'), todas: resultado('todas') },
    numeros: osNumeros(n, { casa, alcool, revenda, compras, comissao, gorjeta: doMes(n.gorjeta) }),
    naoSabe: oQueNaoSabe(n, janela, hoje, doMes(n.partes.semOrigem)),
    fontes: fontesPorId(['BR-7', 'BR-10', 'BR-42', 'BR-67']),
    contador: {
      nome: n.contador?.nome ?? null, temWhatsapp: !!n.contador?.whatsapp, onde: n.contador ? null : CADASTRO_DO_CONTADOR,
      vaiJunto: 'A planilha com os números da loja, as duas contas e as fontes.',
    },
    mensagem:
      `${n.chamado ? `Olá, ${n.chamado}.` : 'Olá.'} Segue a conta do IBS e da CBS por dentro e por fora do Simples, com os números da empresa ` +
      `${n.empresa}${n.lojas.todas ? '' : ` (${quem})`}. ${janela ? `A janela é de ${janela.quando} e vale ${janela.vale}. ` : ''}O que você recomenda?`,
  };
}

/** Os números da conta, com a origem de cada um e o que acontece com ele por fora. */
function osNumeros(
  n: NumerosDaEmpresa, m: { casa: number; alcool: number; revenda: number; compras: number; comissao: number | null; gorjeta: number },
): Numero[] {
  const { da99, semComissao } = n.aplicativos;
  const numero = (chave: string, titulo: string, centavos: number | null, deOnde: string, porFora: string): Numero => ({
    chave, titulo, centavos, deOnde, porFora,
  });
  return [
    numero('casa', 'Comida e bebida sem álcool feitas na casa', m.casa, 'As vendas do Regem, pela ficha técnica.', `Alíquota 40% menor: ${DA_CASA}.`),
    numero('alcool', 'Bebida alcoólica', m.alcool, 'As vendas do Regem, pelo NCM.', `Alíquota cheia: ${DA_CHEIA}.`),
    numero('revenda', 'Revenda', m.revenda, 'As vendas do Regem, pelo item de estoque.', `Alíquota cheia: ${DA_CHEIA}.`),
    ...(da99 !== null || semComissao.length
      ? [
          numero(
            'aplicativos', 'Comissão dos aplicativos', m.comissao,
            [...(da99 === null ? [] : ['A comissão e a entrega que a 99 cobrou.']), ...semComissao.map((a) => SEM_COMISSAO[a].porque)].join(' '),
            'Sai da conta, se a nota separar.',
          ),
        ]
      : []),
    numero('gorjeta', 'Gorjeta repassada à equipe', m.gorjeta, 'A taxa de serviço das vendas do Regem.', 'Fora da conta nos dois lados, até 15% da venda.'),
    numero('compras', 'Compras', m.compras, 'Os recebimentos do estoque.', 'Viram crédito, se a nota trouxer o imposto.'),
    numero('folha', 'Folha', n.folha?.centavos ?? null, n.folha?.deOnde ?? 'Ainda sem lançamento de folha no Regem.', 'Não muda a conta: salário não dá crédito.'),
    numero(
      'receita', 'Receita dos 12 meses, somada', Number(paraInteiro(n.aliquota.rbt12 ?? '0', 2)),
      n.aliquota.origem === 'informada' ? 'A do PGDAS-D, informada na Configuração.' : 'As vendas do Regem dos 12 meses.',
      `Dá a alíquota do DAS nos dois lados: ${porcento(n.aliquota.efetiva)}.`,
    ),
  ];
}

/** Menos do que isto de venda e a média diz pouco: quatro semanas. */
const POUCOS_DIAS = 28;

function oQueNaoSabe(n: NumerosDaEmpresa, janela: Janela | null, hoje: string, semOrigem: number): string[] {
  const { partes, periodo, aplicativos } = n;
  const semProduto = partes.casa + partes.alcool + partes.revenda <= 0;
  return [
    'Quanto de cada compra dá crédito. O imposto novo só aparece na nota de compra em 2027, e muito alimento da cesta básica tem alíquota ' +
      'zero. Por isso a conta mostra o máximo.',
    ...(n.compras > 0 ? [] : ['As compras: nenhum recebimento no estoque neste período. Sem elas, a conta fica sem crédito nenhum.']),
    'O crédito do aluguel, da luz e dos serviços, que também pode existir. A conta só vê as compras do estoque.',
    'Quanto do ICMS sai da base do IBS e da CBS [confirmar com o contador].',
    'O Imposto Seletivo e o ICMS já pago da bebida, que pesam igual nos dois lados.',
    ...(aplicativos.semComissao.length
      ? [`A comissão ${nomes(aplicativos.semComissao.map((a) => SEM_COMISSAO[a].de))}, que também sai da base. Com ela, o lado de fora fica menor.`]
      : []),
    ...(semProduto
      ? ['De que é feita a venda: nenhum produto do cadastro aparece nela. A conta levou tudo como feito na casa.']
      : semOrigem
        ? [`Se ${emReais(semOrigem)} por mês são feitos na casa ou revenda: o cadastro não diz. A conta os levou como a nota leva hoje.`]
        : []),
    ...(periodo.dias < POUCOS_DIAS ? [`Um mês inteiro da loja: a média saiu de só ${periodo.dias === 1 ? '1 dia' : `${periodo.dias} dias`} de venda.`] : []),
    ...(janela?.vale.includes('2028') || hoje >= '2028-01-01' ? [`A alíquota de 2028. A conta usa a de 2027: ${DA_CHEIA}.`] : []),
  ];
}

// ─── Quando não há conta ─────────────────────────────────────────────────────────────────────────────────────────────────

export type SemConta = {
  situacao: 'falta_receita' | 'escolher_loja' | 'sem_venda' | 'nao_se_aplica';
  titulo: string;
  texto: string;
  onde: OndeFica | null;
  janela: FaixaDaJanela | null;
};
export type DentroOuFora = (ContaPronta & { whatsapp: string }) | SemConta;

/** A loja com o que decide se há conta: a raiz do CNPJ e a alíquota do Simples (nula fora dele ou sem a configuração). */
export type LojaDaConta = Loja & { temConfiguracao: boolean; raiz: string; aliquota: ReturnType<typeof aliquotaDaLoja> };

const semConta = (hoje: string, situacao: SemConta['situacao'], titulo: string, texto: string, onde: OndeFica | null = null): SemConta => ({
  situacao, titulo, texto, onde, janela: situacao === 'nao_se_aplica' ? null : faixaDaJanela(hoje),
});

export const semVenda = (hoje: string): SemConta =>
  semConta(hoje, 'sem_venda', 'Sem vendas para fazer a conta', 'A conta usa a venda dos últimos três meses, e o Regem ainda não tem nenhuma.');

/**
 * De qual empresa é a conta. A escolha vale para o CNPJ inteiro: abrir pela Loja Centro traz também a Barra, do mesmo CNPJ. `vistas` são as
 * lojas da tela (a do alto dela ou todas); `todas`, as da empresa.
 */
export function empresaDaConta(
  todas: readonly LojaDaConta[], vistas: readonly string[], hoje: string,
): { lojas: LojaDaConta[]; aliquota: NumerosDaEmpresa['aliquota'] } | SemConta {
  if (hoje > ULTIMO_DIA)
    return semConta(hoje, 'nao_se_aplica', 'Esta conta é de 2027 e 2028', 'Em 2029 as alíquotas e a tabela do Simples mudam. Fale com o contador.');
  const daTela = todas.filter((l) => vistas.includes(l.id));
  if (!daTela.some((l) => l.temConfiguracao))
    return semConta(hoje, 'falta_receita', 'Falta a configuração fiscal', 'A conta sai do CNPJ e da receita dos 12 meses, que ficam na Configuração.', CONFIGURACAO);
  const doSimples = daTela.filter((l) => l.temConfiguracao && l.aliquota);
  if (!doSimples.length)
    return semConta(hoje, 'nao_se_aplica', 'Esta conta é do Simples Nacional', 'Só quem está no Simples escolhe entre pagar por dentro e por fora. No regime desta loja, fale com o contador.');
  const empresas = new Set(doSimples.map((l) => l.raiz || l.id));
  if (empresas.size > 1)
    return semConta(hoje, 'escolher_loja', 'Escolha uma loja', 'As lojas são de CNPJs diferentes, e cada empresa faz a escolha dela. Escolha a loja no alto da tela.');
  const [empresa] = empresas;
  const lojas = todas.filter((l) => l.temConfiguracao && l.aliquota && (l.raiz || l.id) === empresa);
  const aliquota = lojas.map((l) => l.aliquota).find((a) => a?.vale);
  if (!aliquota?.vale)
    return semConta(
      hoje, 'falta_receita', 'Falta a receita dos 12 meses',
      'A alíquota do Simples sai dela. O número está no PGDAS-D, a declaração que o contador faz até o dia 20.', CONFIGURACAO,
    );
  return { lojas, aliquota };
}
