// A MESMA TABELA PELAS DUAS PORTAS: o que a conferência marca como "a nota não sai" é o que a emissão recusa antes de gastar número, e só
// isso. Aqui, sem banco, com as funções da emissão na ordem em que ela as chama; a `fiscal-conferencia-pg.spec.ts` repete com o serviço.
import { CHAVES_DOS_CAMPOS } from '../../common/codigos-fiscais';
import { montarChave } from '../fiscal/chave';
import { cClassTribDoProduto } from '../fiscal/ibscbs-classificacao';
import { decidirIbsCbsSimples, IbsCbsSimplesBloqueado } from '../fiscal/ibscbs-simples';
import { montarNfceXml } from '../fiscal/nfce-xml.builder';
import { CadastroFiscalIncompativel, recusaPorNcm } from '../fiscal/regras-uf';
import { conferirProduto } from './fiscal-conferencia.leitura';
import { avaliar, comAsPropostas, contextoDaLoja, type Contexto, type ProdutoFiscal } from './fiscal-conferencia.regras';
import { produtoAberto } from './fiscal-conferencia.telas';
import { AGORA, cadastroDoCaso, CASOS, combinacoes, HOJE, QUANTAS_COMBINACOES, uuid } from './fiscal-conferencia.teste-spec';

// A grade inteira de códigos leva segundos num PC ocupado: mais folga que os 5 s de fábrica.
jest.setTimeout(60_000);

/** 12:00 em Brasília do dia em que a nota do Simples passa a levar o IBS e a CBS. */
const MARCO = new Date('2027-03-01T15:00:00Z');
const ALIQUOTA = { competencia: '2027-03', efetiva: '4.0000', pIBSSN: '0.0068', pCBSSN: '0.6132', motivo: null };

const EMPRESA = {
  cnpj: '12.345.678/0001-95', razaoSocial: 'Bar de Teste LTDA', ie: '123456789', municipio: 'Cidade', endereco: 'Rua A', bairro: 'Centro',
  numero: '100', cep: '01001-000', crt: 1, ambiente: '1',
};
const RJ = { ...EMPRESA, uf: 'RJ', codigoUf: 33, codigoMunicipio: 3304557 };
const SP = { ...EMPRESA, uf: 'SP', codigoUf: 35, codigoMunicipio: 3550308 };

const chave = (codigoUf: number) =>
  montarChave({ codigoUf, ano2: '26', mes2: '12', cnpj: '12345678000195', modelo: '65', serie: 1, numero: 1, tpEmis: 1, cNF: '12345678' });

/** A nota de um item, pelas três paradas da emissão: o NCM, a decisão do IBS e da CBS e o montador. */
function pelaEmissao(p: ProdutoFiscal, config: typeof RJ, agora: Date): { recusa: string } | { xml: string } {
  const recusa = recusaPorNcm([{ descricao: p.nome, ncm: p.ncm }]);
  if (recusa) return { recusa };
  const item = {
    codigo: '1', descricao: p.nome, ncm: p.ncm!, cfop: p.cfop ?? undefined, csosn: p.csosn ?? '102', quantidade: 1, precoUnitario: 10,
    cClassTrib: cClassTribDoProduto({ ncm: p.ncm, csosn: p.csosn, fichaId: p.fichaId, itemId: p.itemId, ibscbsCClassTrib: p.cClassTrib }),
  };
  try {
    return {
      xml: montarNfceXml({
        config, serie: 1, numero: 1, chave: chave(config.codigoUf), cNF: '12345678', dhEmi: '2026-12-22T12:00:00-03:00', itens: [item],
        forma: 'dinheiro', qrCode: 'https://exemplo.invalid/qr', urlChave: 'https://exemplo.invalid',
        ibscbsSimples: decidirIbsCbsSimples({ config, agora, itens: [item] }),
      }),
    };
  } catch (e) {
    if (e instanceof IbsCbsSimplesBloqueado || e instanceof CadastroFiscalIncompativel) return { recusa: e.message };
    throw e;
  }
}

/** Os códigos do primeiro item da nota. `null` = o campo não foi. */
const naNota = (xml: string) => {
  const campo = (nome: string) => new RegExp(`<${nome}>([^<]*)</${nome}>`).exec(xml)?.[1] ?? null;
  return { ncm: campo('NCM'), cfop: campo('CFOP'), csosn: campo('CSOSN'), cClassTrib: campo('cClassTrib') };
};

const daConferencia = (p: ProdutoFiscal, ctx: Contexto) =>
  conferirProduto({ id: uuid(1), codigo: null, categoria: null, aVenda: true, cadastro: p }, null, [ctx], HOJE);

/** Os códigos que a tela mostra: o do cadastro ou, em branco, o que a nota leva no lugar. */
const naTela = (p: ProdutoFiscal, ctx: Contexto) =>
  Object.fromEntries(
    produtoAberto(daConferencia(p, ctx), [], { id: '', presidente: true, lojas: 1 }, [ctx], HOJE).codigos.map((c) => [c.campo, c.antes ?? c.naNota]),
  );

describe('qualquer cadastro, pela conferência e pela emissão', () => {
  it.each<[string, typeof RJ & { ibscbsAliquota?: typeof ALIQUOTA }, Date]>([
    ['Rio de Janeiro, no Simples, hoje', RJ, AGORA],
    ['Rio de Janeiro, no Simples, em 01/03/2027', { ...RJ, ibscbsAliquota: ALIQUOTA }, MARCO],
    ['Rio de Janeiro, no Simples, em teste, em 01/03/2027', { ...RJ, ambiente: '2', ibscbsAliquota: ALIQUOTA }, MARCO],
    ['São Paulo, no Simples, hoje', SP, AGORA],
    ['São Paulo, no Simples, em 01/03/2027', { ...SP, ibscbsAliquota: ALIQUOTA }, MARCO],
    ['Rio de Janeiro, no regime normal', { ...RJ, crt: 3 }, MARCO],
    ['Rio de Janeiro, MEI', { ...RJ, crt: 4 }, MARCO],
  ])('%s: a mesma resposta e os mesmos códigos', (_loja, config, agora) => {
    const ctx = contextoDaLoja(config, agora);
    const diferencas: string[] = [];
    let recusadas = 0;
    for (const p of combinacoes()) {
      const nota = pelaEmissao(p, config, agora);
      if ('recusa' in nota) recusadas++;
      const { trava } = avaliar(p, [ctx]);
      if (trava !== 'recusa' in nota) diferencas.push(`conferência ${trava}, emissão ${JSON.stringify(nota)}: ${JSON.stringify(p)}`);
      if ('recusa' in nota) continue;
      const [tela, xml] = [naTela(p, ctx), naNota(nota.xml)];
      for (const c of CHAVES_DOS_CAMPOS) if (xml[c] !== null && xml[c] !== tela[c]) diferencas.push(`${c}: tela ${tela[c]}, nota ${xml[c]}: ${JSON.stringify(p)}`);
    }
    expect(diferencas.slice(0, 5)).toEqual([]);
    // A tabela tem dos dois: o que a nota recusa e o que ela aceita.
    expect(recusadas).toBeGreaterThan(QUANTAS_COMBINACOES / 10);
    expect(recusadas).toBeLessThan(QUANTAS_COMBINACOES);
  });
});

describe('a loja do protótipo, corrigida', () => {
  const config = { ...RJ, ibscbsAliquota: ALIQUOTA };
  const ctx = contextoDaLoja(config, MARCO);

  it.each(CASOS)('$nome: a nota de 01/03/2027 sai com os códigos propostos', (c) => {
    // O NCM em branco alguém escolhe; o resto é a proposta.
    const p = { ...cadastroDoCaso(c), ncm: c.ncm || '2106.90.90' };
    const propostos = comAsPropostas(daConferencia(p, ctx).codigos, daConferencia(p, ctx).achados);
    const nota = pelaEmissao({ ...p, ...propostos }, config, MARCO);
    if ('recusa' in nota) throw new Error(nota.recusa);
    const levados = naNota(nota.xml);
    expect(levados).toEqual({ ...propostos, cClassTrib: propostos.cClassTrib ?? levados.cClassTrib });
    expect(['200047', '000001']).toContain(levados.cClassTrib);
  });

  it('os quatro que travam hoje são recusados com o nome do produto', () => {
    const recusas = CASOS.map((c) => pelaEmissao(cadastroDoCaso(c), RJ, AGORA)).flatMap((n) => ('recusa' in n ? [n.recusa] : []));
    expect(recusas).toEqual([
      'Produto(s) sem NCM (obrigatório p/ NFC-e): Smash duplo da casa',
      'Produto(s) sem NCM (obrigatório p/ NFC-e): Molho especial 50 ml',
      expect.stringMatching(/Cerveja puro malte 600 ml: com CSOSN 500 o CFOP tem de ser 5405 \(rejeição 386\) — está 5102/),
      expect.stringMatching(/Café expresso: CSOSN 101 não é aceito na NFC-e \(rejeição 383\)/),
    ]);
  });
});
