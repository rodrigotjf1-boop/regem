import { TAXAS_PADRAO, type Taxas } from '../conferencia/taxas.regras';
import { LUGARES, porLugar, type CustoDoPrato, type Lugar, type PorLugar, type TaxasDosLugares, type Tipo } from './conta-do-prato';
import type { CustosDaLoja, LinhaDoCadastro } from './custos-dos-pratos';
import type { VendaDoPrato } from './lucro.leitura';

// OS PRATOS DO DESENHO (`mockups/regem-lucro-do-prato-e-taxas.html`), com os números que o script da página calcula. São a tabela de
// casos das contas puras, da leitura no banco e das respostas que o roteiro da tela usa: um desenho só, conferido nos três. Pratos,
// lojas e números são inventados.

/** As taxas do desenho: iFood 12% + 3,2%; 99 10,9% + 3,2% com a loja entregando; imposto médio de 6%; R$ 0,80 de entrega por item. */
export const TAXAS_DO_DESENHO: Taxas = {
  ifood: { ...TAXAS_PADRAO.ifood, plano: 'loja', parteNaEntrega: 0 },
  '99food': { ...TAXAS_PADRAO['99food'], plano: 'loja', parteNaEntrega: 0 },
  geral: { ...TAXAS_PADRAO.geral, impostoModo: 'media', imposto: 6, entregaLoja: 0.8, arred: true },
};

/** No salão a maquininha leva 2,9%; no cardápio digital o Pix leva 1%. */
export const DO_DESENHO: TaxasDosLugares = { taxas: TAXAS_DO_DESENHO, vendas: null, pagamento: { balcao: 2.9, cardapio: 1 } };

/** "Hoje" no desenho. */
export const HOJE_DO_DESENHO = '2027-01-05';
/** A inflação de comer fora em São Paulo, em 12 meses até novembro de 2026: 6,79% (IBGE). */
export const INFLACAO_DO_DESENHO = 679;

export type PratoDoDesenho = {
  id: string;
  nome: string;
  grupo: string;
  /** `null` = falta o custo. */
  custo: CustoDoPrato | null;
  precos: PorLugar<number | null>;
  vendeu: PorLugar<number>;
  subiu: string;
  /** O que o script da página responde. */
  tipo: Tipo;
  sobras: PorLugar<number | null> | null;
  sobrou: number | null;
  media: number | null;
  meses: number;
};

const nos = <T,>(v: readonly T[]): PorLugar<T> => porLugar((l: Lugar) => v[LUGARES.indexOf(l)]);

const prato = (
  id: string,
  nome: string,
  grupo: string,
  custo: number | null,
  embalagem: number,
  precos: (number | null)[],
  vendeu: number[],
  subiu: string,
  tipo: Tipo,
  sobras: (number | null)[] | null,
  sobrou: number | null,
  media: number | null,
  meses: number,
): PratoDoDesenho => ({
  id,
  nome,
  grupo,
  custo: custo === null ? null : { ficha: custo, embalagem },
  precos: nos(precos),
  vendeu: nos(vendeu),
  subiu,
  tipo,
  sobras: sobras && nos(sobras),
  sobrou,
  media,
  meses,
});

export const PRATOS_DO_DESENHO: PratoDoDesenho[] = [
  prato('exec', 'Executivo de carne', 'Pratos', 1790, 110, [3490, 3490, 3690, 3690], [214, 62, 148, 37], '2026-04-06', 'vs', [1390, 1266, 928, 969], 549149, 1191, 8),
  prato('parmeg', 'Filé à parmegiana', 'Pratos', 2060, 110, [4290, 4290, 4690, 4690], [96, 22, 51, 14], '2026-04-06', 'vb', [1849, 1740, 1446, 1498], 310502, 1697, 8),
  prato('escond', 'Escondidinho', 'Pratos', 2150, 110, [2890, 2890, 2890, null], [38, 11, 64, 0], '2026-04-06', 'preju', [483, 348, -62, null], 18214, 161, 8),
  prato('salada', 'Salada com frango', 'Pratos', 1040, 110, [3190, 3190, 3490, 3490], [31, 9, 12, 4], '2026-04-06', 'sp', [1866, 1737, 1521, 1559], 97967, 1749, 8),
  prato('burger', 'Hambúrguer da casa', 'Lanches e porções', 1120, 110, [2990, 2990, 3190, 3190], [320, 140, 260, 70], '2026-07-13', 'vb', [1604, 1471, 1204, 1239], 1118990, 1416, 5),
  prato('batata', 'Batata frita grande', 'Lanches e porções', 610, 110, [2200, 2200, 2200, 2200], [180, 66, 122, 31], '2025-11-03', 'vs', [1394, 1246, 934, 958], 476802, 1195, 14),
  prato('pernil', 'Sanduíche de pernil', 'Lanches e porções', 1180, 110, [2490, 2490, 2690, 2690], [52, 14, 20, 6], '2026-07-13', 'pp', [1089, 946, 750, 780], 89552, 973, 5),
  prato('suco', 'Suco de laranja', 'Bebidas e doces', 430, 30, [1200, 1200, 1300, 1300], [240, 40, 55, 12], '2026-01-02', 'vb', [663, 576, 484, 499], 214768, 619, 12),
  prato('refri', 'Refrigerante lata', 'Bebidas e doces', 290, 0, [750, 750, 790, 790], [410, 96, 210, 54], '2025-12-01', 'vs', [393, 327, 253, 262], 259800, 337, 13),
  prato('pudim', 'Pudim da casa', 'Bebidas e doces', 390, 30, [1400, 1400, 1500, null], [44, 10, 9, 0], '2026-07-13', 'sp', [885, 802, 682, null], 53098, 843, 5),
  prato('caldo', 'Caldo do dia', 'Pratos', null, 110, [1890, 1890, null, null], [58, 6, 0, 0], '2026-07-13', 'custo', null, null, null, 5),
];

export const pratoDoDesenho = (id: string): PratoDoDesenho => {
  const p = PRATOS_DO_DESENHO.find((x) => x.id === id);
  if (!p) throw new Error(`o desenho não tem o prato ${id}`);
  return p;
};

// ─── O desenho como as leituras do banco o entregam ──────────────────────────

const reais = (centavos: number | null): number | null => (centavos === null ? null : centavos / 100);
/** O preço do cardápio digital fica em branco: no desenho, é o do salão. */
export const linhaDoDesenho = (p: PratoDoDesenho): LinhaDoCadastro => ({
  id: p.id, produtoId: p.id, variacaoId: null, nome: p.nome, ativo: true, combo: false, grupoId: p.grupo, grupo: p.grupo, lojaId: null,
  fichaId: `ficha-${p.id}`, itemId: null, fator: 1, nomeDoItem: null, digitado: null, venda: p.precos.balcao! / 100, cardapio: null, promocao: null,
  noBalcao: true, noCardapio: true, noIfood: p.precos.ifood !== null, na99: p.precos['99food'] !== null,
  precoIfood: reais(p.precos.ifood), preco99: reais(p.precos['99food']), vaiAoIfood: p.precos.ifood !== null, vaiA99: p.precos['99food'] !== null, destaque: false, criadoEm: '2025-06-01',
});

export const CUSTOS_DO_DESENHO: CustosDaLoja = {
  custo: (linha, canal) => {
    const custo = pratoDoDesenho(linha.produtoId).custo;
    return custo && { custo: (custo.ficha + (canal === 'delivery' ? custo.embalagem : 0)) / 100, fonte: 'ficha' };
  },
  falta: (linha) => ({ motivo: 'insumo', nomes: ['Músculo'], fichaId: linha.fichaId, ficha: linha.nome }),
};

export const vendasDoDesenho = (lojaId: string): VendaDoPrato[] =>
  PRATOS_DO_DESENHO.flatMap((p) => LUGARES.filter((l) => p.vendeu[l] > 0).map((lugar) => ({ lojaId, lugar, prato: p.id, quantidade: p.vendeu[lugar] })));
