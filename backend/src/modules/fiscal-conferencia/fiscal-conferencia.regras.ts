// A CONFERÊNCIA FISCAL DOS PRODUTOS — as regras, sem banco e sem IA (FR-2). Protótipo: `mockups/regem-fiscal-do-restaurante.html`.
//
// Duas famílias:
//   • A NOTA NÃO SAI: quem diz é a EMISSÃO (`fiscal/regras-uf.ts` e a classificação do IBS e da CBS). Aqui não existe segunda
//     conta: `aNotaNaoSai` chama as mesmas funções, e a `conferencia-e-emissao.spec.ts` passa a mesma tabela pelas duas portas.
//   • NÃO COMBINA: a nota sai, mas o código diz uma coisa e o cadastro diz outra (a cerveja como comida da casa, o prato com ficha
//     técnica como revenda). O cadastro diz pela ficha técnica, pelo item do estoque e pelo NCM.
//
// Cada regra leva o nome, a frase para o dono, o que muda, a norma e o dia em que foi lida. Uma proposta por código: aplicadas
// todas, nada mais é apontado (menos o que alguém precisa ESCOLHER — `para` nulo). Nada daqui grava nem emite.
import { createHash } from 'node:crypto';
import { CHAVES_DOS_CAMPOS, codigosDoCadastro, type CampoFiscal, type Codigos } from '../../common/codigos-fiscais';
import { diasEntre } from '../../common/regras-escala';
import { hojeNaUf } from '../fiscal/ibpt/ibpt-tabela';
import { CCLASSTRIB_ACEITOS, cClassTribDoProduto, sugestaoCClassTrib } from '../fiscal/ibscbs-classificacao';
import { DATA_OBRIGACAO_SIMPLES } from '../fiscal/ibscbs-simples';
import { codigosNaNota, problemaDoNcm, problemasDosCodigos } from '../fiscal/regras-uf';

// ─── Os quatro códigos ───────────────────────────────────────────────────────────────────────────────────────────────────

export const CAMPOS: { chave: CampoFiscal; rotulo: string; curto: string; oQueE: string }[] = [
  { chave: 'ncm', rotulo: 'NCM', curto: 'NCM', oQueE: 'O que o produto é. Sem ele, não há nota.' },
  {
    chave: 'cfop', rotulo: 'CFOP', curto: 'CFOP',
    oQueE: 'O tipo da venda: 5101, feito na casa; 5102, comprado para revender; 5405, revenda com o ICMS já pago pelo fabricante.',
  },
  {
    chave: 'csosn', rotulo: 'CSOSN', curto: 'CSOSN',
    oQueE: 'Como o ICMS entra no Simples: 102, no DAS; 500, já pago antes. O 500 só anda com o CFOP 5405.',
  },
  {
    chave: 'cClassTrib', rotulo: 'Classificação do IBS e da CBS', curto: 'IBS/CBS',
    oQueE: '200047, comida e bebida sem álcool feitas na casa; 000001, o resto: bebida alcoólica, industrializado e revenda.',
  },
];

/** O nome curto de cada classificação que o Regem emite. */
export const NOME_DA_CLASSIFICACAO: Record<string, string> = { '200047': 'feito na casa', '000001': 'tributação integral' };

// ─── As normas ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O dia em que as normas das regras foram lidas. Mudou uma regra ou releu uma norma: muda aqui. */
export const REGRAS_LIDAS_EM = '2026-12-19';

export const FONTES = {
  MOC: { nome: 'Manual de Orientação do Contribuinte (NF-e e NFC-e)', url: 'https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/' },
  RJ: { nome: 'SEFAZ do Rio de Janeiro, Manual da NFC-e, versão de 16/07/2026', url: null },
  'BR-7': {
    nome: 'Lei Complementar 214/2025, arts. 273 a 276, 344 e 347',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm',
  },
  'BR-9': { nome: 'Receita Federal, a calculadora de tributos (código aberto)', url: 'https://github.com/ReceitaFederal' },
  'BR-10': {
    nome: 'Resolução do Senado Federal 61/2026',
    url: 'https://legis.senado.leg.br/norma/44612226/publicacao/44616287',
  },
  'BR-42': {
    nome: 'Lei Complementar 123/2006, Anexo I (a tabela do Simples)',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm',
  },
  'BR-61': {
    nome: 'Nota Técnica 2025.002-RTC, versão 1.61',
    url: 'https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=YtdheW9Fohk=',
  },
  'BR-66': {
    nome: 'Ato Conjunto RFB/CGIBS 4/2026, mudado pelo 7/2026',
    url: 'https://normasinternet2.receita.fazenda.gov.br/#/consulta/externa/154548',
  },
  'BR-67': {
    nome: 'Resoluções do Comitê Gestor do Simples 140/2018, 190/2026 e 196/2026',
    url: 'https://normasinternet2.receita.fazenda.gov.br/#/consulta/externa/154694',
  },
  'BR-68': {
    nome: 'Nota Técnica 2026.005, versão 1.01',
    url: 'https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=zSgnErINMF8=',
  },
  'AE-125': {
    nome: 'Lei Complementar 214/2025, art. 542',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm',
  },
  'AE-185': {
    nome: 'Receita Federal, Perguntas e Respostas do Simples Nacional',
    url: 'https://www8.receita.fazenda.gov.br/SimplesNacional/Arquivos/manual/PerguntaoSN.pdf',
  },
  'AE-189': {
    nome: 'Lei 13.097/2015',
    url: 'https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13097.htm',
  },
  'AE-308': {
    nome: 'Lei 12.715/2012',
    url: 'https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2012/lei/l12715.htm',
  },
} as const satisfies Record<string, { nome: string; url: string | null }>;
export type IdDaFonte = keyof typeof FONTES;

export const fontesPorId = (ids: readonly IdDaFonte[]) => ids.map((id) => ({ id, ...FONTES[id] }));

// ─── As regras ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ChaveDaRegra =
  | 'ncm' | 'ncm-curto' | 'lista-nacional' | 'lista-uf' | 'st-cfop' | 'cc-fora'
  | 'st-csosn' | 'casa-st' | 'casa-cfop' | 'revenda-cfop' | 'alcool' | 'revenda' | 'casa' | 'comida';

export type RegraFiscal = {
  chave: ChaveDaRegra;
  familia: 'trava' | 'combina';
  titulo: string;
  porque: string;
  /** O que muda ao corrigir. `null` = a frase do IBS e da CBS, que depende do regime da loja (`fraseDoImposto`). */
  muda: string | null;
  norma: string;
  fontes: readonly IdDaFonte[];
};

const VOLTA_A_SAIR = 'A nota com este produto volta a sair.';
const SO_DECLARA = 'Não muda o valor do imposto. Muda o que a nota declara.';

const regra = (
  chave: ChaveDaRegra, familia: RegraFiscal['familia'], titulo: string, porque: string, muda: string | null, norma: string,
  ...fontes: IdDaFonte[]
): RegraFiscal => ({ chave, familia, titulo, porque, muda, norma, fontes });

const LISTA: RegraFiscal[] = [
  regra('ncm', 'trava', 'Sem NCM',
    'O NCM diz o que o produto é. Sem ele, a nota é recusada antes de ir à SEFAZ.',
    VOLTA_A_SAIR, 'O campo é obrigatório na nota', 'MOC'),
  regra('ncm-curto', 'trava', 'NCM incompleto',
    'O NCM tem 8 números, e o do cadastro não tem. Assim, a nota é recusada antes de ir à SEFAZ.',
    VOLTA_A_SAIR, 'A nota pede o NCM completo, com os 8 números (rejeição 777)', 'MOC'),
  regra('st-cfop', 'trava', 'ICMS já pago, com o CFOP errado',
    'O CSOSN 500 diz que o ICMS foi pago antes, pelo fabricante. Ele só anda com o CFOP 5405; com outro, a SEFAZ recusa (rejeição 386).',
    VOLTA_A_SAIR, 'O CSOSN 500 pede o CFOP 5405', 'MOC', 'RJ'),
  regra('lista-nacional', 'trava', 'CSOSN que a nota ao consumidor não aceita',
    'A nota ao consumidor aceita poucos CSOSN, e o do cadastro não é um deles: a SEFAZ recusa (rejeição 383).',
    VOLTA_A_SAIR, 'Só os CSOSN que a nota ao consumidor aceita', 'MOC'),
  regra('lista-uf', 'trava', 'Código que o estado não aceita',
    'A nota ao consumidor tem lista fechada de códigos no estado. O que está no cadastro não faz parte dela.',
    VOLTA_A_SAIR, 'Só os códigos da lista do estado', 'RJ', 'MOC'),
  regra('cc-fora', 'trava', 'Classificação que a nota não leva',
    'A nota do Regem leva uma de duas classificações: 200047 ou 000001. A do cadastro é outra.',
    'A partir de 01/03/2027, a nota com este produto é recusada. Com a classificação certa, ela sai.',
    'A nota do Simples leva a classificação do IBS e da CBS a partir de 01/03/2027', 'BR-68'),
  regra('st-csosn', 'combina', 'CFOP de ICMS já pago, sem o CSOSN 500',
    'O CFOP 5405 diz que o ICMS já foi pago pelo fabricante, e o CSOSN do cadastro diz que não. Um dos dois está errado.',
    'Se o ICMS já veio pago, o contador separa esta venda no Simples; sem separar, a loja paga de novo.',
    'O CFOP 5405 anda com o CSOSN 500', 'RJ', 'AE-185'),
  regra('casa-st', 'combina', 'Prato da casa com o ICMS já pago',
    'O produto tem ficha técnica: é feito na casa. O CFOP 5405 e o CSOSN 500 são os da mercadoria comprada pronta, com o ICMS pago antes pelo fabricante.',
    'O que a casa faz paga o ICMS dentro do Simples: o DAS pode mudar. Em dúvida, mande ao contador antes.',
    'O que a casa faz sai com o CFOP 5101 e o CSOSN 102', 'RJ', 'AE-185'),
  regra('casa-cfop', 'combina', 'Prato da casa como revenda',
    'O produto tem ficha técnica: é feito na casa. O CFOP 5102 é o da mercadoria comprada pronta; o do que a casa faz é o 5101.',
    SO_DECLARA, 'O que a casa faz sai com 5101', 'RJ'),
  regra('revenda-cfop', 'combina', 'Revenda como prato da casa',
    'O produto é comprado pronto. O CFOP 5101 é o do que a casa faz; o da mercadoria comprada para revender é o 5102.',
    SO_DECLARA, 'A mercadoria comprada para revender sai com 5102', 'RJ'),
  regra('alcool', 'combina', 'Bebida alcoólica como comida da casa',
    'Cerveja, vinho e destilado ficam fora da regra do restaurante, mesmo preparados na casa, como a caipirinha.',
    null, 'Bebida alcoólica fora da regra do restaurante', 'BR-7'),
  regra('revenda', 'combina', 'Revenda como comida da casa',
    'A regra do restaurante vale para o que a casa prepara. Este produto é comprado pronto.',
    null, 'Produto comprado pronto fora da regra do restaurante', 'BR-7'),
  regra('casa', 'combina', 'Feito na casa como revenda',
    'O produto tem ficha técnica e não tem álcool: entra na regra do restaurante.',
    null, 'Comida e bebida sem álcool feitas na casa', 'BR-7'),
  regra('comida', 'combina', 'Comida com a tributação integral',
    'O cadastro não diz que este produto é comprado pronto: ele não está ligado a um item do estoque nem tem o ICMS já pago. Se a casa prepara, ele entra na regra do restaurante.',
    null, 'Comida e bebida sem álcool feitas na casa', 'BR-7'),
];
export const REGRAS = Object.fromEntries(LISTA.map((r) => [r.chave, r])) as Record<ChaveDaRegra, RegraFiscal>;

/** Como a frase chama o estado que tem lista fechada na regra da emissão. Sem a linha aqui, a frase usa a sigla. */
const ESTADO_NA_FRASE: Record<string, { quem: string; onde: string; de: string }> = {
  RJ: { quem: 'o Rio', onde: 'no Rio', de: 'do Rio' },
};
export const estadoNaFrase = (uf: string) =>
  ESTADO_NA_FRASE[uf] ?? { quem: `o estado (${uf})`, onde: `no estado (${uf})`, de: `do estado (${uf})` };

/** A regra com o nome do estado escrito, quando é da lista fechada dele. */
export function regraNoEstado(chave: ChaveDaRegra, uf: string | null | undefined): RegraFiscal {
  const r = REGRAS[chave];
  if (chave !== 'lista-uf' || !uf) return r;
  const { quem, onde } = estadoNaFrase(uf);
  return {
    ...r,
    titulo: `Código que ${quem} não aceita`,
    porque: `A nota ao consumidor tem lista fechada de códigos ${onde}. O que está no cadastro não faz parte dela.`,
    // O manual do Rio só é a fonte da lista do Rio.
    fontes: uf === 'RJ' ? r.fontes : r.fontes.filter((f) => f !== 'RJ'),
  };
}

/** O que muda ao trocar a classificação do IBS e da CBS (FR-6): no Simples, o valor do imposto é o mesmo. */
export function fraseDoImposto(contextos: Pick<Contexto, 'crt'>[]): string {
  return contextos.some((c) => c.crt === 1)
    ? 'No Simples, não muda o valor: o percentual do IBS e da CBS é o mesmo nos dois códigos. Muda o que a nota declara a partir de ' +
        '01/03/2027. No regime regular, mudaria o imposto: 6,30% no que a casa faz, 10,50% no resto.'
    : 'Fora do Simples, muda o imposto: 6,30% no que a casa faz, 10,50% no resto.';
}

// ─── Onde a nota sai ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** O que muda a regra de loja para loja: o estado, o regime e se a nota já é obrigada a levar o IBS e a CBS. */
export type Contexto = { uf: string | null; crt: number; ibsCbsObrigatorio: boolean };

/** Loja sem a configuração fiscal: valem só as regras do país, no Simples. */
export const SEM_CONFIGURACAO: Contexto = { uf: null, crt: 1, ibsCbsObrigatorio: false };

type ConfigFiscal = { uf?: string | null; crt?: number | string | null; ambiente?: string | null };

/** O contexto de uma loja pela configuração fiscal dela — as mesmas condições de `decidirIbsCbsSimples`. */
export function contextoDaLoja(cfg: ConfigFiscal, agora: Date): Contexto {
  const crt = Number(cfg.crt) || 1;
  const uf = String(cfg.uf ?? '').trim().toUpperCase() || null;
  return {
    uf,
    crt,
    ibsCbsObrigatorio: crt === 1 && String(cfg.ambiente ?? '2') === '1' && hojeNaUf(uf, agora) >= DATA_OBRIGACAO_SIMPLES,
  };
}

/** Os contextos diferentes das lojas, em ordem fixa. */
export function contextosDasLojas(configs: ConfigFiscal[], agora: Date): Contexto[] {
  const porChave = new Map<string, Contexto>();
  for (const c of configs) {
    const ctx = contextoDaLoja(c, agora);
    porChave.set(`${ctx.crt}|${ctx.uf ?? ''}|${ctx.ibsCbsObrigatorio ? 0 : 1}`, ctx);
  }
  if (!porChave.size) return [SEM_CONFIGURACAO];
  return [...porChave].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, c]) => c);
}

// ─── O produto ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O que a conferência lê do cadastro. Os códigos vêm como estão no banco. */
export type ProdutoFiscal = {
  nome: string;
  ncm: string | null;
  cfop: string | null;
  csosn: string | null;
  cClassTrib: string | null;
  fichaId: string | null;
  itemId: string | null;
  /** O item do estoque ligado ao produto é FEITO na loja (tem a ficha que o produz). */
  itemFeitoNaLoja?: boolean;
};

const digitos = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '');

/** Água, refrigerante e energético, cerveja: a casa compra pronto. Com ficha técnica, ela costuma ser só a baixa do estoque. */
const BEBIDA_QUE_SE_COMPRA = /^220[123]/;

/** Do fermentado da cerveja ao destilado (NCM 2203 a 2208) — a mesma faixa da sugestão da emissão. */
export function bebidaAlcoolica(ncm: string | null | undefined): boolean {
  return /^220[3-8]/.test(digitos(ncm));
}

const temFicha = (p: ProdutoFiscal) => !!p.fichaId || !!p.itemFeitoNaLoja;

/** De onde o produto vem, pelo que o cadastro diz: a casa faz, a casa compra pronto, ou não dá para dizer. */
export function origemDoProduto(p: ProdutoFiscal): 'casa' | 'revenda' | 'nao_diz' {
  const seCompra = BEBIDA_QUE_SE_COMPRA.test(digitos(p.ncm));
  if (temFicha(p)) return seCompra ? 'nao_diz' : 'casa';
  return p.itemId || seCompra ? 'revenda' : 'nao_diz';
}

/** A origem como a nota a leva: a do cadastro; quando ele não diz, a da classificação que a emissão usa. */
export function origemNaNota(p: ProdutoFiscal): 'casa' | 'revenda' {
  const origem = origemDoProduto(p);
  if (origem !== 'nao_diz') return origem;
  return cClassTribDoProduto({ ...p, ibscbsCClassTrib: p.cClassTrib }) === '200047' ? 'casa' : 'revenda';
}

// ─── A nota não sai ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A nota com este produto é recusada? Só com as funções que a emissão usa antes de gastar número. */
export function aNotaNaoSai(p: ProdutoFiscal, ctx: Contexto): boolean {
  if (problemaDoNcm(p.ncm)) return true;
  if (problemasDosCodigos(ctx.uf, ctx.crt, p).length) return true;
  return (
    ctx.ibsCbsObrigatorio &&
    !(CCLASSTRIB_ACEITOS as readonly string[]).includes(cClassTribDoProduto({ ...p, ibscbsCClassTrib: p.cClassTrib }))
  );
}

// ─── O que não confere ───────────────────────────────────────────────────────────────────────────────────────────────────

export type Achado = {
  regra: ChaveDaRegra;
  campo: CampoFiscal;
  /** O código do cadastro (`null` = em branco). */
  de: string | null;
  /** O proposto (`null` = alguém precisa escolher). */
  para: string | null;
  trava: boolean;
  /** Os estados das lojas em que isto vale. */
  ufs: string[];
};

export type Avaliacao = { trava: boolean; achados: Achado[] };

/** O CFOP da mercadoria com o ICMS já pago pelo fabricante (e o do combustível). */
const CFOP_DE_ICMS_JA_PAGO = new Set(['5405', '5656', '5667']);

/** O NCM, o CSOSN e o CFOP numa loja. O CSOSN vem antes: o CFOP certo depende dele. */
function acharNosCodigos(p: ProdutoFiscal, ctx: Contexto): Achado[] {
  const hoje = codigosDoCadastro(p);
  const nota = codigosNaNota(p);
  const origem = origemDoProduto(p);
  const prato = origem === 'casa' && !digitos(p.ncm).startsWith('22');
  const icmsJaPago = CFOP_DE_ICMS_JA_PAGO.has(nota.cfop);
  const daEmissao = problemasDosCodigos(ctx.uf, ctx.crt, p);
  const noCsosn = daEmissao.find((x) => x.campo === 'csosn');
  const noCfop = daEmissao.find((x) => x.campo === 'cfop');
  const ufs = ctx.uf ? [ctx.uf] : [];
  const achados: Achado[] = [];

  const ncm = problemaDoNcm(p.ncm);
  if (ncm)
    achados.push({ regra: ncm === 'sem_ncm' ? 'ncm' : 'ncm-curto', campo: 'ncm', de: hoje.ncm, para: null, trava: true, ufs });

  let csosn = nota.csosn;
  if (ctx.crt === 1) {
    let regraDoCsosn: ChaveDaRegra | null = null;
    if (noCsosn) {
      regraDoCsosn = noCsosn.motivo === 'csosn_uf' ? 'lista-uf' : 'lista-nacional';
      csosn = icmsJaPago && !prato ? '500' : '102';
    } else if (prato && nota.csosn === '500') {
      regraDoCsosn = 'casa-st';
      csosn = '102';
    } else if (!prato && icmsJaPago && nota.csosn !== '500') {
      regraDoCsosn = 'st-csosn';
      csosn = '500';
    }
    if (regraDoCsosn)
      achados.push({
        regra: regraDoCsosn, campo: 'csosn', de: hoje.csosn, para: csosn, ufs,
        trava: !!noCsosn || noCfop?.motivo === 'cfop_do_500',
      });
  }

  let doCfop: { regra: ChaveDaRegra; para: string | null } | null = null;
  const aindaNoCfop = problemasDosCodigos(ctx.uf, ctx.crt, { csosn, cfop: nota.cfop }).find((x) => x.campo === 'cfop');
  if (aindaNoCfop)
    doCfop = {
      regra: aindaNoCfop.motivo === 'cfop_do_500' ? 'st-cfop' : 'lista-uf',
      para: csosn === '500' ? '5405' : origem === 'casa' ? '5101' : origem === 'revenda' ? '5102' : null,
    };
  else if (prato && icmsJaPago) doCfop = { regra: 'casa-st', para: '5101' };
  else if (origem === 'casa' && nota.cfop === '5102') doCfop = { regra: 'casa-cfop', para: '5101' };
  else if (origem === 'revenda' && nota.cfop === '5101') doCfop = { regra: 'revenda-cfop', para: '5102' };
  if (doCfop) achados.push({ ...doCfop, campo: 'cfop', de: hoje.cfop, trava: !!noCfop, ufs });
  return achados;
}

/** A classificação do IBS e da CBS, com o CSOSN que o produto vai ter. A nota do MEI (CRT 4) não leva o grupo. */
function acharNaClassificacao(p: ProdutoFiscal, csosn: string, contextos: Contexto[]): Achado | null {
  const valem = contextos.filter((c) => c.crt !== 4);
  if (!valem.length) return null;
  const hoje = codigosDoCadastro(p).cClassTrib;
  const naNota = cClassTribDoProduto({ ncm: p.ncm, csosn, fichaId: p.fichaId, itemId: p.itemId, ibscbsCClassTrib: hoje });
  const certo = sugestaoCClassTrib({
    ncm: p.ncm, csosn, itemId: p.itemId, fichaId: p.fichaId || (p.itemFeitoNaLoja ? 'feito-na-loja' : null),
  });
  if (naNota === certo) return null;
  const fora = !(CCLASSTRIB_ACEITOS as readonly string[]).includes(naNota);
  // Água e refrigerante com ficha técnica: a ficha pode ser só a baixa do estoque. A escolha da loja fica.
  if (!fora && temFicha(p) && certo === '200047' && BEBIDA_QUE_SE_COMPRA.test(digitos(p.ncm))) return null;
  return {
    regra: fora ? 'cc-fora' : certo === '000001' ? (bebidaAlcoolica(p.ncm) ? 'alcool' : 'revenda') : temFicha(p) ? 'casa' : 'comida',
    campo: 'cClassTrib',
    de: hoje,
    para: certo,
    trava: fora && valem.some((c) => c.ibsCbsObrigatorio),
    ufs: [...new Set(valem.flatMap((c) => (c.uf ? [c.uf] : [])))].sort(),
  };
}

/**
 * Tudo o que não confere num produto, nas lojas dadas. Um achado por código: quando dois estados apontam o mesmo, vale o que
 * faz a nota ser recusada.
 */
export function avaliar(p: ProdutoFiscal, contextos: Contexto[]): Avaliacao {
  const porCampo = new Map<CampoFiscal, Achado>();
  for (const ctx of contextos)
    for (const a of acharNosCodigos(p, ctx)) {
      const tem = porCampo.get(a.campo);
      if (!tem || (a.trava && !tem.trava)) porCampo.set(a.campo, { ...a, ufs: [...a.ufs] });
      else if (tem.regra === a.regra) tem.ufs = [...new Set([...tem.ufs, ...a.ufs])].sort();
    }
  const classificacao = acharNaClassificacao(p, porCampo.get('csosn')?.para ?? codigosNaNota(p).csosn, contextos);
  if (classificacao) porCampo.set('cClassTrib', classificacao);
  return {
    trava: contextos.some((c) => aNotaNaoSai(p, c)),
    achados: CHAVES_DOS_CAMPOS.flatMap((c) => porCampo.get(c) ?? []),
  };
}

/** Os códigos com as propostas aplicadas (o que depende de escolha fica como está). */
export function comAsPropostas(codigos: Codigos, achados: Pick<Achado, 'campo' | 'para'>[]): Codigos {
  const novos = { ...codigos };
  for (const a of achados) if (a.para) novos[a.campo] = a.para;
  return novos;
}

export type Mudanca = { campo: CampoFiscal; de: string | null; para: string };

/** O que muda de um conjunto de códigos para outro. */
export function mudancasEntre(de: Codigos, para: Codigos): Mudanca[] {
  return CHAVES_DOS_CAMPOS.flatMap((campo) => {
    const novo = para[campo];
    return novo && novo !== de[campo] ? [{ campo, de: de[campo], para: novo }] : [];
  });
}

// ─── A versão: o que foi mostrado, mandado e confirmado ──────────────────────────────────────────────────────────────────

/** O nome para comparar: sem acento, sem caixa e só com letras e números (arrumar a pontuação não derruba a resposta). */
const nomeParaComparar = (nome: string) =>
  String(nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * O resumo do produto e da proposta: o nome, os quatro códigos e o que se propõe em cada um. É o que liga a decisão de alguém
 * (mandou, confirmou, não se aplica) ao que a pessoa viu: mudou o produto ou a proposta, a versão é outra e a decisão cai.
 */
export function versaoDoProduto(nome: string, codigos: Codigos, achados: Pick<Achado, 'campo' | 'para'>[]): string {
  const base = [nomeParaComparar(nome), ...CHAVES_DOS_CAMPOS.map((c) => codigos[c]), achados.map((a) => [a.campo, a.para])];
  return createHash('sha256').update(JSON.stringify(base)).digest('hex').slice(0, 24);
}

// ─── A situação ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Situacao = 'trava' | 'combina' | 'confirmou' | 'contador' | 'naplica' | 'corrigido' | 'certo';
/** Onde o produto está com o contador — vale também para o que trava a nota. */
export type Andamento = 'nenhum' | 'contador' | 'confirmou';

export type EventoDoProduto = {
  acao: 'enviado' | 'respondeu' | 'nao_se_aplica' | 'voltou' | 'corrigido';
  versao: string;
  resposta: 'certo' | 'outro' | 'fica' | null;
  confirmado: Codigos | null;
  /** O dia em que foi feito, no fuso da operação. */
  dia: string;
};

/** Quantos dias o corrigido fica na lista, com quem corrigiu e o que havia antes. */
export const DIAS_DO_CORRIGIDO = 30;

/**
 * A situação de um produto — a única função que decide: a lista, a contagem, os filtros, o resumo e o Mister usam esta. O que
 * faz a nota ser recusada vem antes de tudo. A decisão de alguém só vale com a versão de agora.
 */
export function situacaoDoProduto(
  p: Avaliacao & { versao: string },
  ultimo: EventoDoProduto | null,
  hoje: string,
): { situacao: Situacao; andamento: Andamento } {
  const e = ultimo && ultimo.versao === p.versao ? ultimo : null;
  const fica = e?.acao === 'nao_se_aplica' || (e?.acao === 'respondeu' && e.resposta === 'fica');
  const andamento: Andamento = e?.acao === 'enviado' ? 'contador' : e?.acao === 'respondeu' && !fica ? 'confirmou' : 'nenhum';
  if (p.trava) return { situacao: 'trava', andamento };
  const recente = e?.acao === 'corrigido' && diasEntre(e.dia, hoje) <= DIAS_DO_CORRIGIDO;
  if (!p.achados.length) return { situacao: recente ? 'corrigido' : 'certo', andamento };
  if (fica) return { situacao: 'naplica', andamento };
  // Corrigido com o código que o contador deu, e a regra ainda aponta: vale o contador.
  if (e?.acao === 'corrigido' && e.confirmado) return { situacao: recente ? 'corrigido' : 'naplica', andamento };
  return { situacao: andamento === 'nenhum' ? 'combina' : andamento, andamento };
}

export const FILTROS_DE_SITUACAO = ['todos', 'trava', 'combina', 'confirmou', 'contador', 'naplica', 'corrigido'] as const;
export type FiltroDeSituacao = (typeof FILTROS_DE_SITUACAO)[number];

export const SITUACOES: Record<FiltroDeSituacao, { rotulo: string; naLinha: string; dica: string }> = {
  todos: { rotulo: 'Todos', naLinha: '', dica: 'Só os produtos com algo a conferir.' },
  trava: {
    rotulo: 'A nota não sai', naLinha: 'A nota não sai',
    dica: 'Com este produto na conta, a nota é recusada hoje. Vem primeiro na lista.',
  },
  combina: {
    rotulo: 'Não combina', naLinha: 'Não combina',
    dica: 'A nota sai, mas o código diz uma coisa e o cadastro diz outra: cerveja como comida da casa, prato com ficha técnica como revenda.',
  },
  confirmou: { rotulo: 'O contador confirmou', naLinha: 'O contador confirmou', dica: 'Pronto para corrigir, um a um ou todos juntos.' },
  contador: { rotulo: 'Com o contador', naLinha: 'Com o contador', dica: 'Foi na lista e espera a resposta.' },
  naplica: { rotulo: 'Não se aplica', naLinha: 'Não se aplica', dica: 'Alguém disse por que fica como está. Volta à lista se o código mudar.' },
  corrigido: {
    rotulo: 'Corrigidos', naLinha: 'Corrigido',
    dica: `Fica ${DIAS_DO_CORRIGIDO} dias na lista, com quem corrigiu e o que havia antes.`,
  },
};

/** A ordem da lista: o que trava a nota primeiro, o corrigido por último. */
export const ORDEM_DA_SITUACAO: Record<Situacao, number> = {
  trava: 0, combina: 1, confirmou: 2, contador: 3, naplica: 4, corrigido: 5, certo: 6,
};

/**
 * O produto entra neste filtro? "Com o contador" e "O contador confirmou" olham o andamento: o que trava a nota e já foi
 * confirmado aparece nos dois — assim o "O contador confirmou 9" é a mesma lista do "Corrigir os 9" e do `enviar 9`.
 */
export function entraNoFiltro(p: { situacao: Situacao; andamento: Andamento }, filtro: FiltroDeSituacao): boolean {
  if (filtro === 'todos') return p.situacao !== 'certo';
  if (filtro === 'contador' || filtro === 'confirmou') return p.andamento === filtro;
  return p.situacao === filtro;
}

/** Dá para mandar ao contador: tem algo a conferir e ninguém perguntou ainda (nem disse que não se aplica). */
export function podeIrAoContador(p: { situacao: Situacao; andamento: Andamento }): boolean {
  return p.andamento === 'nenhum' && (p.situacao === 'trava' || p.situacao === 'combina');
}
