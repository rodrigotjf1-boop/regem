import {
  AliquotaSimplesIndisponivel,
  IbsCbsSimplesBloqueado,
  aliquotaSimples,
  cClassTribDoProduto,
  competenciaAnterior,
  competenciaNaUf,
  decidirIbsCbsSimples,
  dividirHalfEven,
  ehCompetencia,
  fotoDaCompetencia,
  janelaDaRbt12,
  sugestaoCClassTrib,
  valorDoItem,
} from './ibscbs-simples';
import { montarChave } from './chave';
import { montarNfceXml, NfceInput } from './nfce-xml.builder';

/* eslint-disable @typescript-eslint/no-explicit-any */

// IBS/CBS da loja do Simples (CRT 1, sem o regime regular): a alíquota pela RBT12, o valor do item (HALF_EVEN), a sugestão
// do cClassTrib pela família, a decisão da emissão (a data de 01/03/2027 no fuso da UF, o ambiente, o cadastro) e o gabarito
// de uma nota de restaurante com frete e desconto rateados.

describe('a alíquota do Simples pela RBT12 (Anexo I de 2027–2028)', () => {
  it.each([
    // RBT12, faixa, efetiva, pCBSSN, pIBSSN — conta à mão: efetiva = nominal − 100 × PD / RBT12; CBS 15,33% e IBS 0,17% dela.
    ['150000.00', 1, '4.0000', '0.6132', '0.0068'],
    ['180000.00', 1, '4.0000', '0.6132', '0.0068'],
    ['360000.00', 2, '5.6500', '0.8661', '0.0096'], // 5,65 × 0,1533 = 0,866145; × 0,0017 = 0,009605
    ['500000.00', 3, '6.7280', '1.0314', '0.0114'], // 9,5 − 2,772
    ['1000000.00', 4, '8.4500', '1.2954', '0.0144'], // 8,45 × 17 = 143,65 → 144
    ['3600000.00', 5, '11.8750', '1.8204', '0.0202'], // 11,875 × 1533 = 18204,375 → 18204; × 17 = 201,875 → 202
  ])('RBT12 %s → faixa %i, efetiva %s, CBS %s, IBS %s', (rbt12, faixa, efetiva, pCBSSN, pIBSSN) => {
    expect(aliquotaSimples(rbt12)).toEqual({ faixa, efetiva, pCBSSN, pIBSSN });
  });

  it('a 1ª faixa dá exatamente os percentuais do enunciado (0,6132 e 0,0068)', () => {
    expect(aliquotaSimples(1)).toMatchObject({ pCBSSN: '0.6132', pIBSSN: '0.0068' });
  });

  it('recusa com o motivo: RBT12 zerada, 6ª faixa e acima do teto', () => {
    expect(() => aliquotaSimples('0')).toThrow(AliquotaSimplesIndisponivel);
    expect(() => aliquotaSimples('3600000.01')).toThrow(/6ª faixa/);
    expect(() => aliquotaSimples('4800000.01')).toThrow(/teto do Simples/);
  });
});

describe('os inteiros com arredondamento bancário (HALF_EVEN)', () => {
  it('o meio vai para o par', () => {
    expect(dividirHalfEven(5n, 2n)).toBe(2n); // 2,5 → 2
    expect(dividirHalfEven(7n, 2n)).toBe(4n); // 3,5 → 4
    expect(dividirHalfEven(-5n, 2n)).toBe(-2n);
    expect(dividirHalfEven(26n, 10n)).toBe(3n);
  });

  it('o valor do item: 8 casas exatas, 2 na nota pelo HALF_EVEN (o arredondamento comum erraria o 1º)', () => {
    expect(valorDoItem(100n, '0.5')).toBe(0n); // R$ 1,00 × 0,5% = 0,005 → 0,00
    expect(valorDoItem(300n, '0.5')).toBe(2n); // R$ 3,00 × 0,5% = 0,015 → 0,02
    expect(valorDoItem(5030n, '0.6132')).toBe(31n); // 0,3084396 → 0,31
    expect(valorDoItem(5030n, '0.0068')).toBe(0n); // 0,0034204 → 0,00
  });
});

describe('a sugestão do cClassTrib pela família do produto', () => {
  it.each([
    [{ ncm: '22030000' }, '000001'], // cerveja
    [{ ncm: '22089000', fichaId: 'f' }, '000001'], // caipirinha da casa: alcoólica vence a ficha
    [{ ncm: '21069090', fichaId: 'f' }, '200047'], // hambúrguer com ficha
    [{ ncm: '22021000', fichaId: 'f' }, '200047'], // suco/refresco preparado na loja
    [{ ncm: '22021000' }, '000001'], // refrigerante pronto
    [{ ncm: '19059090', itemId: 'i' }, '000001'], // revenda ligada ao estoque
    [{ ncm: '21069090', csosn: '500' }, '000001'], // com ST
    [{ ncm: '21069090' }, '200047'], // a comida da casa
  ])('%o → %s', (p, esperado) => {
    expect(sugestaoCClassTrib(p as any)).toBe(esperado);
  });

  it('a escolha da loja vence a sugestão', () => {
    expect(cClassTribDoProduto({ ibscbsCClassTrib: '000001', ncm: '21069090', fichaId: 'f' })).toBe('000001');
    expect(cClassTribDoProduto({ ibscbsCClassTrib: null, ncm: '21069090', fichaId: 'f' })).toBe('200047');
  });
});

describe('a competência e a janela da RBT12', () => {
  it('a competência no fuso da UF — a virada do mês em Manaus é uma hora depois da de Brasília', () => {
    const instante = new Date('2027-03-01T03:30:00Z'); // 00:30 em Brasília, 23:30 do dia 28/02 em Manaus
    expect(competenciaNaUf(instante, 'RJ')).toBe('2027-03');
    expect(competenciaNaUf(instante, 'AM')).toBe('2027-02');
  });

  it('a janela: os 12 meses antes da competência', () => {
    expect(janelaDaRbt12('2027-03')).toEqual({ inicio: '2026-03-01', fimExclusivo: '2027-03-01' });
    expect(competenciaAnterior('2027-01')).toBe('2026-12');
    expect(ehCompetencia('2027-03')).toBe(true);
    expect(ehCompetencia('2027-13')).toBe(false);
    expect(ehCompetencia('27-03')).toBe(false);
  });
});

describe('a foto da alíquota da competência', () => {
  const agora = new Date('2027-03-01T12:00:00Z');
  it('a RBT12 do PGDAS-D da MESMA competência vence a do Regem', () => {
    const f = fotoDaCompetencia({
      competencia: '2027-03', rbt12Pgdas: '500000', rbt12PgdasCompetencia: '2027-03',
      rbt12Regem: { valor: '150000.00', motivo: null }, agora,
    });
    expect(f).toMatchObject({ origem: 'pgdas', rbt12: '500000.00', faixa: 3, pCBSSN: '1.0314', motivo: null });
  });

  it('o PGDAS-D de outra competência não vale: usa a do Regem', () => {
    const f = fotoDaCompetencia({
      competencia: '2027-03', rbt12Pgdas: '500000', rbt12PgdasCompetencia: '2027-02',
      rbt12Regem: { valor: '150000.00', motivo: null }, agora,
    });
    expect(f).toMatchObject({ origem: 'regem', faixa: 1, pCBSSN: '0.6132', motivo: null });
  });

  it('sem nenhuma das duas, o motivo; 6ª faixa e 2029 também viram motivo', () => {
    expect(
      fotoDaCompetencia({ competencia: '2027-03', rbt12Pgdas: null, rbt12PgdasCompetencia: null, rbt12Regem: { valor: null, motivo: 'o Regem não tem 12 meses' }, agora }),
    ).toMatchObject({ origem: null, pCBSSN: null, motivo: 'o Regem não tem 12 meses' });
    expect(
      fotoDaCompetencia({ competencia: '2027-03', rbt12Pgdas: '4000000', rbt12PgdasCompetencia: '2027-03', rbt12Regem: { valor: null, motivo: null }, agora }).motivo,
    ).toMatch(/6ª faixa/);
    expect(
      fotoDaCompetencia({ competencia: '2029-01', rbt12Pgdas: '100000', rbt12PgdasCompetencia: '2029-01', rbt12Regem: { valor: null, motivo: null }, agora }).motivo,
    ).toMatch(/2029/);
  });
});

describe('a decisão da emissão (a trava de 01/03/2027)', () => {
  const foto = (competencia: string) => ({
    competencia, origem: 'regem', rbt12: '150000.00', faixa: 1, efetiva: '4.0000', pIBSSN: '0.0068', pCBSSN: '0.6132',
    motivo: null, calculadaEm: '2027-03-01T03:05:00.000Z',
  });
  const base = { crt: 1, ambiente: '1', uf: 'RJ', ibscbsRegime: 'sn_sem_regular', ibscbsAtivSn: '01' };
  const itens = [{ descricao: 'X-Salada', cClassTrib: '200047' }];
  const antes = new Date('2027-03-01T02:59:00Z'); // 28/02 23:59 no RJ
  const depois = new Date('2027-03-01T03:00:00Z'); // 01/03 00:00 no RJ

  it('produção antes de 01/03/2027 (no fuso da UF): sem o grupo, como sempre', () => {
    expect(decidirIbsCbsSimples({ config: { ...base, ibscbsAliquota: foto('2027-02') }, agora: antes, itens })).toBeNull();
  });

  it('produção a partir de 01/03/2027 com tudo: o grupo com os percentuais da competência', () => {
    expect(decidirIbsCbsSimples({ config: { ...base, ibscbsAliquota: foto('2027-03') }, agora: depois, itens })).toEqual({
      cAtivSN: '01', pIBSSN: '0.0068', pCBSSN: '0.6132',
    });
  });

  it('produção a partir de 01/03/2027 sem a alíquota da competência: RECUSA antes do número, com a lista do que falta', () => {
    const tentar = (config: any, its = itens) => () => decidirIbsCbsSimples({ config, agora: depois, itens: its });
    expect(tentar({ ...base, ibscbsAliquota: null })).toThrow(IbsCbsSimplesBloqueado);
    expect(tentar({ ...base, ibscbsAliquota: foto('2027-02') })).toThrow(/a guardada é de 2027-02/);
    expect(tentar({ ...base, ibscbsAliquota: { ...foto('2027-03'), motivo: 'Falta a RBT12', pIBSSN: null } })).toThrow(/Falta a RBT12/);
    expect(tentar({ ...base, ibscbsRegime: 'sn_com_regular', ibscbsAliquota: foto('2027-03') })).toThrow(/regime regular/);
    expect(tentar({ ...base, ibscbsAliquota: foto('2027-03') }, [{ descricao: 'Sem classe', cClassTrib: '' }])).toThrow(/Sem classe/);
    expect(tentar({ ...base, ibscbsAliquota: null })).toThrow(/Nenhuma nota foi emitida/);
  });

  it('a foto gravada em texto (SQL cru) também é lida', () => {
    expect(
      decidirIbsCbsSimples({ config: { ...base, ibscbs_aliquota: JSON.stringify(foto('2027-03')) }, agora: depois, itens }),
    ).toMatchObject({ pCBSSN: '0.6132' });
  });

  it('homologação: o grupo sempre que der — e, faltando algo, a nota sai sem ele (o ensaio não trava)', () => {
    const hom = { ...base, ambiente: '2' };
    const dez2026 = new Date('2026-12-21T15:00:00Z');
    expect(decidirIbsCbsSimples({ config: { ...hom, ibscbsAliquota: foto('2026-12') }, agora: dez2026, itens })).toMatchObject({ cAtivSN: '01' });
    expect(decidirIbsCbsSimples({ config: { ...hom, ibscbsAliquota: null }, agora: dez2026, itens })).toBeNull();
  });

  it('MEI (CRT 4), regime normal (CRT 3) e CRT 2: sem o grupo, nem depois da data', () => {
    for (const crt of [4, 3, 2])
      expect(decidirIbsCbsSimples({ config: { ...base, crt, ibscbsAliquota: null }, agora: depois, itens })).toBeNull();
  });
});

describe('o gabarito de uma nota de restaurante (frete e desconto rateados)', () => {
  const CHAVE = montarChave({ codigoUf: 33, ano2: '27', mes2: '03', cnpj: '11222333000181', modelo: '65', serie: 1, numero: 1, tpEmis: 1, cNF: '15528211' });
  const CONFIG: any = {
    crt: 1, ambiente: '1', cnpj: '11222333000181', razaoSocial: 'BAR DE TESTE LTDA', ie: '12345678', uf: 'RJ', codigoUf: 33,
    codigoMunicipio: 3304557, municipio: 'Rio de Janeiro', endereco: 'Rua A', numero: '1', bairro: 'Centro', cep: '20000000',
  };
  const entrada = (over: Partial<NfceInput> = {}): NfceInput => ({
    config: CONFIG, serie: 1, numero: 1, chave: CHAVE, cNF: '15528211', dhEmi: '2027-03-02T20:15:00-03:00',
    itens: [
      { codigo: 'A', descricao: 'X-Salada', ncm: '21069090', cfop: '5102', origem: '0', csosn: '102', quantidade: 2, precoUnitario: 25.9, cClassTrib: '200047' },
      { codigo: 'B', descricao: 'Cerveja', ncm: '22030000', cfop: '5405', origem: '0', csosn: '500', quantidade: 1, precoUnitario: 12, cClassTrib: '000001' },
    ],
    forma: 'dinheiro', qrCode: 'q', urlChave: 'u', indPres: 4,
    dest: { documento: '11144477735', nome: 'C', endereco: { logradouro: 'R', numero: '1', bairro: 'B', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro', uf: 'RJ', cep: '20000000' } },
    transportador: { documento: CONFIG.cnpj, nome: CONFIG.razaoSocial },
    frete: 7.5, desconto: 3,
    ibscbsSimples: { cAtivSN: '01', pIBSSN: '0.0068', pCBSSN: '0.6132' },
    ...over,
  });

  it('cada item sobre o próprio valor (vProd − vDesc + vFrete), e o total é a soma', () => {
    const xml = montarNfceXml(entrada());
    // Rateio em centavos (maior resto): desconto 2,44 + 0,56; frete 6,09 + 1,41.
    // Item 1: 51,80 − 2,44 + 6,09 = 55,45 → CBS 55,45 × 0,6132% = 0,3400194 → 0,34; IBS 0,0037706 → 0,00.
    // Item 2: 12,00 − 0,56 + 1,41 = 12,85 → CBS 0,0787962 → 0,08; IBS 0,0008738 → 0,00.
    expect(xml).toContain('<vDesc>2.44</vDesc>');
    expect(xml).toContain('<vFrete>6.09</vFrete>');
    expect(xml).toContain('<gIBSSN><pIBSSN>0.0068</pIBSSN><vIBSSN>0.00</vIBSSN></gIBSSN><gCBSSN><pCBSSN>0.6132</pCBSSN><vCBSSN>0.34</vCBSSN></gCBSSN>');
    expect(xml).toContain('<gCBSSN><pCBSSN>0.6132</pCBSSN><vCBSSN>0.08</vCBSSN></gCBSSN>');
    expect(xml).toContain('</imposto><vItem>55.45</vItem></det>');
    expect(xml).toContain('</imposto><vItem>12.85</vItem></det>');
    expect(xml).toContain('<gTribSN><vIBSSN>0.00</vIBSSN><vCBSSN>0.42</vCBSSN></gTribSN></IBSCBSTot><vNFTot>68.30</vNFTot></total>');
    expect(xml).toContain('<vNF>68.30</vNF>');
  });

  it('em cada faixa o total continua a soma dos itens arredondados', () => {
    for (const rbt12 of ['150000', '360000', '500000', '1000000', '3600000']) {
      const a = aliquotaSimples(rbt12);
      const xml = montarNfceXml(entrada({ ibscbsSimples: { cAtivSN: '01', pIBSSN: a.pIBSSN, pCBSSN: a.pCBSSN } }));
      const soma = (re: RegExp) => [...xml.matchAll(re)].reduce((s, m) => s + Math.round(Number(m[1]) * 100), 0);
      const tot = /<gTribSN><vIBSSN>([\d.]+)<\/vIBSSN><vCBSSN>([\d.]+)<\/vCBSSN><\/gTribSN><\/IBSCBSTot>/.exec(xml)!;
      expect(Math.round(Number(tot[1]) * 100)).toBe(soma(/<vIBSSN>([\d.]+)<\/vIBSSN><\/gIBSSN>/g));
      expect(Math.round(Number(tot[2]) * 100)).toBe(soma(/<vCBSSN>([\d.]+)<\/vCBSSN><\/gCBSSN>/g));
    }
  });

  it('item sem a classificação: o construtor recusa (a decisão já devia ter barrado)', () => {
    const e = entrada();
    e.itens[1] = { ...e.itens[1], cClassTrib: undefined };
    expect(() => montarNfceXml(e)).toThrow(/cClassTrib/);
  });

  it('sem o grupo na entrada, a nota é a mesma de antes (nada de IBS/CBS)', () => {
    const xml = montarNfceXml(entrada({ ibscbsSimples: null }));
    expect(xml).not.toContain('IBSCBS');
    expect(xml).not.toContain('cAtivSN');
    expect(xml).not.toContain('vItem');
    expect(xml).toContain('</ICMSTot></total>');
  });
});
