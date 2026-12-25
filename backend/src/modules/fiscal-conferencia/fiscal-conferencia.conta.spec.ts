// A CONTA CONFERIDA (FR-10): a regra oficial com os números escritos à mão, a nota que o montador faz de verdade, e cada diferença que não
// pode passar por "a conta bate".
import { montarChave } from '../fiscal/chave';
import { aliquotaSimples } from '../fiscal/ibscbs-simples';
import { montarNfceXml, type NfceInput, type NfceItem } from '../fiscal/nfce-xml.builder';
import { conferirAConta } from './fiscal-conferencia.conta';

const CNPJ = '11222333000181';
const CHAVE = montarChave({ codigoUf: 33, ano2: '27', mes2: '03', cnpj: CNPJ, modelo: '65', serie: 889, numero: 1, tpEmis: 1, cNF: '15528211' });
const CONFIG = {
  crt: 1, ambiente: '2', cnpj: CNPJ, razaoSocial: 'LANCHONETE DE TESTE LTDA', ie: '12345678', uf: 'RJ', codigoUf: 33, codigoMunicipio: 3304557,
  municipio: 'Rio de Janeiro', endereco: 'Rua A', numero: '1', bairro: 'Centro', cep: '20000000',
};
const produto = (precoUnitario: number, cClassTrib = '200047', quantidade = 1): NfceItem => ({
  codigo: 'A', descricao: 'Item', ncm: '21069090', cfop: '5101', origem: '0', csosn: '102', quantidade, precoUnitario, cClassTrib,
});
/** A nota pelo montador da emissão, com a alíquota que ele usa. */
const nota = (receita: string, itens: NfceItem[], mais: Partial<NfceInput> = {}) => {
  const { pIBSSN, pCBSSN } = aliquotaSimples(receita);
  return montarNfceXml({
    config: CONFIG, serie: 889, numero: 1, chave: CHAVE, cNF: '15528211', dhEmi: '2027-03-02T20:15:00-03:00', itens, forma: 'dinheiro',
    qrCode: 'q', urlChave: 'u', indPres: 1, ibscbsSimples: { cAtivSN: '01', pIBSSN, pCBSSN }, ...mais,
  });
};
const classificacoesDe = (itens: NfceItem[]) => itens.map((i) => i.cClassTrib!);

/** Só o que a conferência lê, com os números de quem escreveu o caso. */
const aMao = (base: string, pCbs: string, vCbs: string, pIbs: string, vIbs: string) =>
  `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe><det nItem="1"><prod><vProd>${base}</vProd><cAtivSN>01</cAtivSN></prod>` +
  `<imposto><IBSCBS><CST>200</CST><cClassTrib>200047</cClassTrib><gTribSN><gIBSSN><pIBSSN>${pIbs}</pIBSSN><vIBSSN>${vIbs}</vIBSSN></gIBSSN>` +
  `<gCBSSN><pCBSSN>${pCbs}</pCBSSN><vCBSSN>${vCbs}</vCBSSN></gCBSSN></gTribSN></IBSCBS></imposto><vItem>${base}</vItem></det>` +
  `<total><ICMSTot><vNF>${base}</vNF></ICMSTot><IBSCBSTot><gTribSN><vIBSSN>${vIbs}</vIBSSN><vCBSSN>${vCbs}</vCBSSN></gTribSN></IBSCBSTot>` +
  `<vNFTot>${base}</vNFTot></total></infNFe></NFe>`;

describe('a regra oficial, com os números escritos à mão', () => {
  const CASOS: [caso: string, receita: string, base: string, pCbs: string, vCbs: string, pIbs: string, vIbs: string][] = [
    ['1ª faixa: 4%', '150000.00', '50.30', '0.6132', '0.31', '0.0068', '0.00'],
    ['o limite da 1ª faixa ainda é dela', '180000.00', '55.45', '0.6132', '0.34', '0.0068', '0.00'],
    ['2ª faixa: 5,65%', '360000.00', '100.00', '0.8661', '0.87', '0.0096', '0.01'],
    ['3ª faixa: 6,728%', '500000.00', '100.00', '1.0314', '1.03', '0.0114', '0.01'],
    ['4ª faixa: 8,45%', '1000000.00', '100.00', '1.2954', '1.30', '0.0144', '0.01'],
    ['5ª faixa: 11,875%', '3600000.00', '1000.00', '1.8204', '18.20', '0.0202', '0.20'],
    // 6,5% × 15,33% = 0,99645 e × 0,17% = 0,01105: bem no meio, vão para o par (o arredondamento comum daria 0,9965 e 0,0111).
    ['o percentual bem no meio', '462000.00', '100.00', '0.9964', '1.00', '0.0110', '0.01'],
    // 7,665 → 7,66 e 0,085 → 0,08; 22,995 → 23,00 e 0,255 → 0,26.
    ['o valor bem no meio, com o par embaixo', '150000.00', '1250.00', '0.6132', '7.66', '0.0068', '0.08'],
    ['o valor bem no meio, com o par em cima', '150000.00', '3750.00', '0.6132', '23.00', '0.0068', '0.26'],
  ];
  const conferir = (receita: string, xml: string) => conferirAConta(xml, { receita, classificacoes: ['200047'] });

  it.each(CASOS)('%s', (_, receita, base, pCbs, vCbs, pIbs, vIbs) => {
    const linha = { igual: true, cbsCentavos: Math.round(Number(vCbs) * 100), ibsCentavos: Math.round(Number(vIbs) * 100) };
    expect(conferir(receita, aMao(base, pCbs, vCbs, pIbs, vIbs))).toEqual({ igual: true, problemas: [], linhas: [linha], total: linha });
  });

  it.each(CASOS)('%s: um a mais ou a menos na última casa já não bate', (_, receita, base, ...lidos) => {
    const mudado = (qual: number, quanto: number) =>
      lidos.map((v, i) => (i === qual ? (Number(v) + quanto * 10 ** -v.split('.')[1].length).toFixed(v.split('.')[1].length) : v)) as [string, string, string, string];
    for (const qual of [0, 1, 2, 3])
      for (const quanto of [1, -1]) {
        const valores = mudado(qual, quanto);
        if (valores[qual].startsWith('-')) continue;
        const c = conferir(receita, aMao(base, ...valores));
        expect([valores, c.igual, c.linhas[0].igual]).toEqual([valores, false, false]);
      }
  });

  it('com a receita zerada ou na 6ª faixa, nenhum percentual vale', () => {
    const [, , base, ...lidos] = CASOS[5];
    for (const receita of ['0.00', '3600000.01', '4800000.00', 'x'])
      expect(conferir(receita, aMao(base, ...lidos)).problemas).toEqual(['linha 1: o percentual da CBS (1.8204)', 'linha 1: o percentual do IBS (0.0202)']);
  });
});

describe('a nota do montador da emissão', () => {
  it('bate em qualquer faixa, com desconto, frete e outras despesas', () => {
    // Sempre os mesmos números, espalhados: a falha tem de se repetir.
    let semente = 20270301;
    const sorteio = (de: number, ate: number) => {
      semente = (semente * 48271) % 2147483647;
      return de + (semente % (ate - de + 1));
    };
    for (let n = 0; n < 400; n++) {
      const receita = (sorteio(1_00, 3_600_000_00) / 100).toFixed(2);
      const itens = Array.from({ length: sorteio(1, 6) }, () => produto(sorteio(1, 40_000) / 100, sorteio(0, 1) ? '200047' : '000001', sorteio(1, 3)));
      const produtos = Math.round(itens.reduce((s, i) => s + i.quantidade * i.precoUnitario, 0) * 100);
      const mais = { desconto: sorteio(0, Math.floor(produtos / 2)) / 100, outras: sorteio(0, 1500) / 100 };
      const c = conferirAConta(nota(receita, itens, mais), { receita, classificacoes: classificacoesDe(itens) });
      expect([n, receita, c.problemas]).toEqual([n, receita, []]);
      expect(c.total.cbsCentavos).toBe(c.linhas.reduce((s, l) => s + l.cbsCentavos!, 0));
    }
  });

  const RECEITA = '1440000.00';
  const ITENS = [produto(32.9), produto(7, '000001', 2)];
  const boa = nota(RECEITA, ITENS);
  const conferir = (xml: string, itens = ITENS) => conferirAConta(xml, { receita: RECEITA, classificacoes: classificacoesDe(itens) });

  it('a linha, o total e os centavos de cada um', () => {
    expect(conferir(boa)).toEqual({
      igual: true, problemas: [], linhas: [{ igual: true, cbsCentavos: 46, ibsCentavos: 1 }, { igual: true, cbsCentavos: 20, ibsCentavos: 0 }],
      total: { igual: true, cbsCentavos: 66, ibsCentavos: 1 },
    });
  });

  it.each<[string, string | RegExp, string, string[]]>([
    ['outra atividade', '<cAtivSN>01</cAtivSN>', '<cAtivSN>02</cAtivSN>', ['linha 1: a atividade do Simples (02)']],
    ['outra classificação', '<cClassTrib>200047</cClassTrib>', '<cClassTrib>200034</cClassTrib>', ['linha 1: a classificação (200034)']],
    ['outra situação', '<CST>200</CST>', '<CST>000</CST>', ['linha 1: a situação (000)']],
    ['o grupo do regime regular junto', '<gTribSN><gIBSSN>', '<gIBSCBS/><gTribSN><gIBSSN>', ['linha 1: o grupo do regime regular, que a nota do Simples não leva (veio)']],
    ['o valor da linha', '<vItem>32.90</vItem>', '<vItem>32.91</vItem>', ['linha 1: o valor da linha (32.91)']],
    ['o total da CBS', '<vCBSSN>0.66</vCBSSN></gTribSN></IBSCBSTot>', '<vCBSSN>0.67</vCBSSN></gTribSN></IBSCBSTot>', ['total: a CBS não é a soma das linhas (0.67)']],
    ['o total do IBS', '<gTribSN><vIBSSN>0.01</vIBSSN>', '<gTribSN><vIBSSN>0.00</vIBSSN>', ['total: o IBS não é a soma das linhas (0.00)']],
    ['o total com os impostos novos', '<vNFTot>46.90</vNFTot>', '', ['total: o valor com os impostos novos não é o da nota (não veio)']],
    ['o valor da nota', '<vNF>46.90</vNF>', '<vNF>46.00</vNF>', ['total: o valor da nota não é a soma das linhas (46.00)']],
    ['um percentual com casas a menos', /<pCBSSN>[\d.]+<\/pCBSSN>/, '<pCBSSN>1.40</pCBSSN>', ['linha 1: o percentual da CBS (1.40)', 'linha 1: o valor da CBS (0.46)']],
  ])('%s: não bate, e diz onde', (_, de, para, problemas) => {
    const mudada = boa.replace(de, para);
    expect(mudada).not.toBe(boa);
    const c = conferir(mudada);
    expect([c.igual, c.problemas]).toEqual([false, problemas]);
    // A linha 2 não tem nada com isso.
    expect([c.linhas[0].igual, c.linhas[1].igual, c.total.igual]).toEqual([problemas[0].startsWith('total'), true, !problemas[0].startsWith('total')]);
  });

  it('a nota que saiu sem os impostos novos não bate em linha nenhuma', () => {
    const c = conferir(nota(RECEITA, ITENS, { ibscbsSimples: null }));
    expect(c.linhas).toEqual([{ igual: false, cbsCentavos: null, ibsCentavos: null }, { igual: false, cbsCentavos: null, ibsCentavos: null }]);
    expect(c.total).toEqual({ igual: false, cbsCentavos: null, ibsCentavos: null });
    expect(c.problemas).toContain('linha 1: o percentual da CBS (não veio)');
  });

  it('linhas de menos, linhas de mais e um XML ilegível', () => {
    expect(conferir(boa, [...ITENS, produto(1)]).problemas[0]).toBe('a nota tem 2 linhas, e foram 3 produtos');
    expect(conferir(boa, ITENS.slice(0, 1))).toMatchObject({ igual: false, problemas: expect.arrayContaining(['a nota tem 2 linhas, e foram 1 produtos']) });
    for (const xml of ['', 'nada', '<NFe><infNFe>']) expect(conferir(xml)).toMatchObject({ igual: false, total: { igual: false } });
  });
});
