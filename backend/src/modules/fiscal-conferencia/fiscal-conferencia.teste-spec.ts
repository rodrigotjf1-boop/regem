// SÓ PARA SPECS — a loja do protótipo (`mockups/regem-fiscal-do-restaurante.html`), na terça, 22/12/2026: os 20 produtos com algo a
// conferir, o que se propõe em cada um e a situação que a tela desenhada mostra. As specs puras e a do Postgres usam a MESMA tabela.
// Tudo inventado: os produtos, a venda, o contador e a empresa.
import type { Codigos } from '../../common/codigos-fiscais';
import { conferirProduto, type EventoLido, type ProdutoConferido } from './fiscal-conferencia.leitura';
import { comAsPropostas, type Contexto, type ProdutoFiscal, type Situacao } from './fiscal-conferencia.regras';

export const HOJE = '2026-12-22';
/** 12:00 em Brasília. */
export const AGORA = new Date('2026-12-22T15:00:00Z');
export const FOI_EM = '2026-12-18';
export const RESPONDEU_EM = '2026-12-22';
export const CONTADOR = 'Rita Contadora';
export const POR_QUE_FICA = 'A Rita pediu para manter 5102 no combo com brinde.';

/** A loja do protótipo: Rio de Janeiro, Simples Nacional, nota de verdade. */
export const RIO: Contexto = { uf: 'RJ', crt: 1, ibsCbsObrigatorio: false };
export const RIO_EM_MARCO: Contexto = { ...RIO, ibsCbsObrigatorio: true };
export const SAO_PAULO: Contexto = { ...RIO, uf: 'SP' };

/** Um uuid fixo, só para dar um id que se lê. */
export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** O que alguém já decidiu sobre o produto. */
export type Decisao = 'foi_ao_contador' | 'contador_confirmou' | 'nao_se_aplica' | 'corrigido';

export type Caso = {
  chave: string;
  id: string;
  nome: string;
  categoria: string;
  ncm: string;
  cfop: string;
  csosn: string;
  cClassTrib: string;
  /** `casa` = tem ficha técnica; `revenda` = ligado a um item do estoque comprado pronto. */
  origem: 'casa' | 'revenda';
  /** De 01 a 22/12, em centavos. */
  vendeu: number;
  situacao: Situacao;
  /** O que não combina, como `propostas` escreve: "regra de→para". */
  achados: string[];
  decisao: Decisao | null;
};

type Linha = [
  chave: string, nome: string, categoria: string, ncm: string, cfop: string, csosn: string, cClassTrib: string, origem: Caso['origem'],
  vendeu: number, situacao: Situacao, achados: string[], decisao?: Decisao,
];

const LINHAS: Linha[] = [
  ['smash', 'Smash duplo da casa', 'Lanches', '', '5101', '102', '', 'casa', 114800, 'trava', ['ncm —→?']],
  ['molho', 'Molho especial 50 ml', 'Adicionais', '', '5101', '102', '', 'casa', 18600, 'trava', ['ncm —→?']],
  ['puro', 'Cerveja puro malte 600 ml', 'Bebidas', '2203.00.00', '5102', '500', '', 'revenda', 294000, 'trava', ['st-cfop 5102→5405']],
  ['cafe', 'Café expresso', 'Bebidas', '2101.12.00', '5101', '101', '', 'casa', 61200, 'trava', ['lista-nacional 101→102']],
  ['long', 'Cerveja long neck 330 ml', 'Bebidas', '2203.00.00', '5405', '500', '200047', 'revenda', 312000, 'confirmou', ['alcool 200047→000001'], 'contador_confirmou'],
  ['caipi', 'Caipirinha de limão', 'Bebidas', '2208.90.00', '5101', '102', '200047', 'casa', 176400, 'combina', ['alcool 200047→000001']],
  ['lata', 'Refrigerante lata 350 ml', 'Bebidas', '2202.10.00', '5405', '500', '200047', 'revenda', 567000, 'confirmou', ['revenda 200047→000001'], 'contador_confirmou'],
  ['dois', 'Refrigerante 2 litros', 'Bebidas', '2202.10.00', '5405', '500', '200047', 'revenda', 228000, 'confirmou', ['revenda 200047→000001'], 'contador_confirmou'],
  ['energ', 'Energético 250 ml', 'Bebidas', '2202.99.00', '5405', '102', '200047', 'revenda', 121000, 'combina', ['st-csosn 102→500', 'revenda 200047→000001']],
  ['agua', 'Água mineral 500 ml', 'Bebidas', '2201.10.00', '5405', '500', '200047', 'revenda', 136000, 'confirmou', ['revenda 200047→000001'], 'contador_confirmou'],
  ['picole', 'Picolé de frutas', 'Sobremesas', '2105.00.10', '5405', '500', '200047', 'revenda', 54000, 'confirmou', ['revenda 200047→000001'], 'contador_confirmou'],
  ['brownie', 'Brownie', 'Sobremesas', '1905.90.90', '5102', '102', '200047', 'revenda', 88000, 'confirmou', ['revenda 200047→000001'], 'contador_confirmou'],
  ['vinho', 'Vinho tinto, taça', 'Bebidas', '2204.21.00', '5102', '102', '200047', 'revenda', 69000, 'combina', ['alcool 200047→000001']],
  ['xburger', 'X-burger da casa', 'Lanches', '2106.90.90', '5102', '102', '', 'casa', 2148000, 'contador', ['casa-cfop 5102→5101'], 'foi_ao_contador'],
  ['xsalada', 'X-salada da casa', 'Lanches', '2106.90.90', '5102', '102', '', 'casa', 1792000, 'contador', ['casa-cfop 5102→5101'], 'foi_ao_contador'],
  ['batata', 'Batata frita média', 'Porções', '2005.20.00', '5102', '102', '', 'casa', 983000, 'contador', ['casa-cfop 5102→5101'], 'foi_ao_contador'],
  ['suco', 'Suco de laranja 400 ml', 'Bebidas', '2009.12.00', '5101', '102', '000001', 'casa', 214000, 'combina', ['casa 000001→200047']],
  ['combo', 'Combo kids', 'Combos', '2106.90.90', '5102', '102', '', 'casa', 396000, 'naplica', ['casa-cfop 5102→5101'], 'nao_se_aplica'],
  ['chope', 'Chope 300 ml', 'Bebidas', '2203.00.00', '5405', '500', '', 'revenda', 196000, 'corrigido', [], 'corrigido'],
  ['pudim', 'Pudim da casa', 'Sobremesas', '2106.90.90', '5101', '102', '200047', 'casa', 73000, 'corrigido', [], 'corrigido'],
];

export const CASOS: Caso[] = LINHAS.map(
  ([chave, nome, categoria, ncm, cfop, csosn, cClassTrib, origem, vendeu, situacao, achados, decisao], i) => ({
    chave, id: uuid(i + 1), nome, categoria, ncm, cfop, csosn, cClassTrib, origem, vendeu, situacao, achados, decisao: decisao ?? null,
  }),
);

/** O que se propõe, para ler: "st-cfop 5102→5405"; em branco é "—", e o que alguém precisa escolher é "?". */
export const propostas = (achados: { regra: string; de: string | null; para: string | null }[]): string[] =>
  achados.map((a) => `${a.regra} ${a.de ?? '—'}→${a.para ?? '?'}`);

export const cadastroDoCaso = (c: Caso): ProdutoFiscal => ({
  nome: c.nome, ncm: c.ncm || null, cfop: c.cfop || null, csosn: c.csosn || null, cClassTrib: c.cClassTrib || null,
  fichaId: c.origem === 'casa' ? 'ficha' : null, itemId: c.origem === 'revenda' ? 'item' : null, itemFeitoNaLoja: false,
});

/** Um registro do histórico, do produto como ele está. */
export const evento = (p: ProdutoConferido, e: Partial<EventoLido> & Pick<EventoLido, 'acao'>): EventoLido => ({
  ordem: '1', versao: p.versao, resposta: null, confirmado: null, dia: HOJE, proposta: p.achados, motivo: null, contador: null,
  respondidoEm: null, loteId: null, de: null, para: null, ...e,
});

/** O que cada correção já feita trocou, e o que não conferia antes dela. */
const TROCAS: Record<string, { dia: string; de: Partial<Codigos>; para: Partial<Codigos>; proposta: EventoLido['proposta'] }> = {
  chope: {
    dia: '2026-12-17', de: { cfop: '5102' }, para: { cfop: '5405' },
    proposta: [{ regra: 'st-cfop', campo: 'cfop', de: '5102', para: '5405', trava: true, ufs: ['RJ'] }],
  },
  pudim: {
    dia: '2026-12-19', de: { cClassTrib: '000001' }, para: { cClassTrib: '200047' },
    proposta: [{ regra: 'casa', campo: 'cClassTrib', de: '000001', para: '200047', trava: false, ufs: ['RJ'] }],
  },
};

function eventoDoCaso(c: Caso, p: ProdutoConferido): EventoLido | null {
  switch (c.decisao) {
    case 'foi_ao_contador': return evento(p, { acao: 'enviado', dia: FOI_EM, contador: CONTADOR });
    case 'contador_confirmou':
      return evento(p, {
        acao: 'respondeu', resposta: 'certo', confirmado: comAsPropostas(p.codigos, p.achados), dia: RESPONDEU_EM, respondidoEm: RESPONDEU_EM,
        contador: CONTADOR,
      });
    case 'nao_se_aplica': return evento(p, { acao: 'nao_se_aplica', dia: '2026-12-10', motivo: POR_QUE_FICA });
    case 'corrigido': return evento(p, { acao: 'corrigido', ...TROCAS[c.chave] });
    default: return null;
  }
}

/** O caso como a leitura do banco o devolve: conferido, com a decisão que alguém já tomou. */
export function conferido(c: Caso, contextos: Contexto[] = [RIO], hoje = HOJE): ProdutoConferido {
  const lido = { id: c.id, codigo: c.chave.toUpperCase(), categoria: c.categoria, aVenda: true, cadastro: cadastroDoCaso(c) };
  const p = conferirProduto(lido, null, contextos, hoje);
  return conferirProduto(lido, eventoDoCaso(c, p), contextos, hoje);
}

export const daLojaDoPrototipo = (): ProdutoConferido[] => CASOS.map((c) => conferido(c));
export const caso = (chave: string): Caso => CASOS.find((c) => c.chave === chave)!;
export const vendasDoPrototipo = (): Map<string, number> => new Map(CASOS.map((c) => [c.id, c.vendeu]));

// ─── Qualquer cadastro ───────────────────────────────────────────────────────────────────────────────────────────────────

const NCMS = [null, '', '2106.90.90', '2203', '22', '22030000', '2202.10.00', '22011000', '22089000', '2106909', '210690900'];
const CFOPS = [null, '5101', '5.102', '5405', '5656', '5910', '5933', '6102'];
const CSOSNS = [null, '', '101', '102', '103', '300', '500', '900', ' 500'];
const CLASSES = [null, '200047', '000001', '200043'];
const LIGACOES: Partial<ProdutoFiscal>[] = [{}, { fichaId: 'ficha' }, { itemId: 'item' }, { itemId: 'item', itemFeitoNaLoja: true }];

/** Cada código certo, errado, em branco e mal escrito, com e sem a ficha técnica e o item do estoque: 12.672 produtos. */
export function* combinacoes(): Generator<ProdutoFiscal> {
  for (const ncm of NCMS)
    for (const cfop of CFOPS)
      for (const csosn of CSOSNS)
        for (const cClassTrib of CLASSES)
          for (const ligacao of LIGACOES) yield { nome: 'Produto', ncm, cfop, csosn, cClassTrib, fichaId: null, itemId: null, ...ligacao };
}
export const QUANTAS_COMBINACOES = NCMS.length * CFOPS.length * CSOSNS.length * CLASSES.length * LIGACOES.length;
