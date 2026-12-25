// A nota de teste (FR-8), sem banco e sem SEFAZ: o que vai nela, o que cada resposta quer dizer e as frases da tela.
import { createHash } from 'node:crypto';
import { BadGatewayException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { montarChave } from '../fiscal/chave';
import { aliquotaSimples } from '../fiscal/ibscbs-simples';
import { montarNfceXml, type NfceItem } from '../fiscal/nfce-xml.builder';
import { montarNfeProc } from '../fiscal/sefaz/autorizacao';
import type { ContaConferida } from './fiscal-conferencia.conta';
import {
  deOndeSaiAAliquota, EM_CURSO, escolherOsItens, lerResultado, linhasDoTeste, montarANotaDeTeste, parouAntes, porQueNaoSai, precosDoTeste,
  tipoDoItem, TIPOS, type NotaEmitida, type TesteGuardado, type TipoDoItem,
} from './fiscal-conferencia.nota-teste';
import { VERSAO_DA_NOTA } from './fiscal-conferencia.prontidao';
import { aNotaNaoSai, type Contexto, type ProdutoFiscal } from './fiscal-conferencia.regras';
import { cadastroDoCaso, caso, CASOS, combinacoes, HOJE, QUANTAS_COMBINACOES, RIO, RIO_EM_MARCO, SAO_PAULO } from './fiscal-conferencia.teste-spec';

const LOJA = { id: 'centro', nome: 'Loja Centro' };
/** 15:10 em Brasília. */
const EM = new Date('2026-12-22T18:10:00Z');

describe('o que vai na nota', () => {
  const produto = (p: Partial<ProdutoFiscal>): ProdutoFiscal => ({
    nome: 'Produto', ncm: '21069090', cfop: '5102', csosn: '102', cClassTrib: null, fichaId: null, itemId: null, ...p,
  });

  it.each<[string, TipoDoItem, Partial<ProdutoFiscal>]>([
    ['o prato com ficha técnica', 'casa', { fichaId: 'f' }],
    ['a bebida sem álcool feita na casa', 'casa', { ncm: '20091200', fichaId: 'f' }],
    ['o item comprado pronto', 'revenda', { itemId: 'i' }],
    ['a água sem ligação com o estoque', 'revenda', { ncm: '22011000' }],
    ['o refrigerante com o ICMS já pago', 'icms_pago', { ncm: '22021000', csosn: '500', cfop: '5405', itemId: 'i' }],
    ['a cerveja, também com o ICMS já pago', 'alcool', { ncm: '22030000', csosn: '500', cfop: '5405', itemId: 'i' }],
    ['a caipirinha da casa', 'alcool', { ncm: '22089000', fichaId: 'f' }],
    ['a comida sem ligação nenhuma: a emissão a leva como feita na casa', 'casa', {}],
    ['a mesma, com a classificação de revenda escolhida no cadastro', 'revenda', { cClassTrib: '000001' }],
  ])('%s é "%s"', (_, tipo, p) => expect(tipoDoItem(produto(p))).toBe(tipo));

  const daLoja = CASOS.map((c) => ({ id: c.id, nome: c.nome, cadastro: cadastroDoCaso(c), vendidoCentavos: c.vendeu }));

  it('leva o mais vendido de cada tipo, um de cada, sempre na mesma ordem', () => {
    const nomes = (l: typeof daLoja) => escolherOsItens(l).map((p) => `${p.tipo}: ${p.nome}`);
    const esperado = ['casa: X-burger da casa', 'revenda: Energético 250 ml', 'icms_pago: Refrigerante lata 350 ml', 'alcool: Cerveja long neck 330 ml'];
    expect(nomes(daLoja)).toEqual(esperado);
    expect(nomes([...daLoja].reverse())).toEqual(esperado);
    expect(escolherOsItens(daLoja).map((p) => p.tipo)).toEqual([...TIPOS]);
  });

  it('o tipo que a loja não vende fica de fora, e o empate se decide pelo nome', () => {
    const pratos = daLoja.filter((p) => ['X-burger da casa', 'Batata frita média', 'Combo kids'].includes(p.nome)).map((p) => ({ ...p, vendidoCentavos: 0 }));
    expect(escolherOsItens(pratos).map((p) => p.nome)).toEqual(['Batata frita média']);
    expect(escolherOsItens([])).toEqual([]);
  });

  it('o preço é o do cadastro, e o total não passa do valor em que a nota pede o CPF', () => {
    expect(precosDoTeste(['32.90', 7, '12.905', null], 2000)).toEqual([32.9, 7, 12.91, 1]);
    expect(precosDoTeste(['0', '-3', 'x'], 2000)).toEqual([1, 1, 1]);
    const caros = precosDoTeste(['900.00', '900.00', '10.00'], 200);
    expect(caros).toEqual([66, 66, 10]);
    expect(caros.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(200);
  });
});

describe('por que a nota não sai', () => {
  it('diz um motivo exatamente quando a emissão recusaria', () => {
    const CONTEXTOS: Contexto[] = [RIO, RIO_EM_MARCO, SAO_PAULO, { uf: 'RJ', crt: 3, ibsCbsObrigatorio: false }];
    let conferidos = 0;
    for (const p of combinacoes())
      for (const ctx of CONTEXTOS) {
        if ((porQueNaoSai(p, ctx) !== null) !== aNotaNaoSai(p, ctx)) throw new Error(`${JSON.stringify(p)} em ${JSON.stringify(ctx)}: ${porQueNaoSai(p, ctx)}`);
        conferidos++;
      }
    expect(conferidos).toBe(QUANTAS_COMBINACOES * CONTEXTOS.length);
  });

  it('com as palavras do dono', () => {
    const porQue = (chave: string, muda: Partial<ProdutoFiscal> = {}, ctx = RIO_EM_MARCO) => porQueNaoSai({ ...cadastroDoCaso(caso(chave)), ...muda }, ctx);
    expect(porQue('smash')).toBe('está sem o NCM');
    expect(porQue('smash', { ncm: '2106' })).toBe('está com o NCM incompleto');
    expect(porQue('puro')).toBe('está com o ICMS já pago (CSOSN 500) e o CFOP 5102');
    expect(porQue('cafe')).toBe('está com o CSOSN 101, que a nota ao consumidor não aceita');
    expect(porQue('xburger', { csosn: '400' })).toBe('está com o CSOSN 400, que o Rio não aceita');
    expect(porQue('xburger', { cfop: '5933' })).toBe('está com o CFOP 5933, que o Rio não aceita');
    expect(porQue('xburger', { cClassTrib: '200043' })).toBe('está com a classificação 200043, que a nota não leva');
    expect(porQue('xburger')).toBeNull();
  });
});

const item = (descricao: string, precoUnitario: number, cClassTrib: string, mais: Partial<NfceItem> = {}): NfceItem => ({
  codigo: 'A', descricao, ncm: '21069090', cfop: '5101', origem: '0', csosn: '102', quantidade: 1, precoUnitario, cClassTrib, ...mais,
});
const ITENS = [
  item('X-burger da casa', 32.9, '200047'),
  item('Energético 250 ml', 12.1, '000001', { ncm: '22029900', cfop: '5102' }),
  item('Refrigerante lata 350 ml', 7, '000001', { ncm: '22021000', cfop: '5405', csosn: '500' }),
  item('Cerveja long neck 330 ml', 12.9, '000001', { ncm: '22030000', cfop: '5405', csosn: '500' }),
];
const NA_NOTA = ITENS.map((i, n) => ({ id: `p${n + 1}`, nome: i.descricao }));
const RECEITA = '1440000.00';
/** A nota que o montador da emissão faz com estes itens. */
const xmlDaEmissao = () => {
  const { pIBSSN, pCBSSN } = aliquotaSimples(RECEITA);
  const cnpj = '11222333000181';
  return montarNfceXml({
    config: {
      crt: 1, ambiente: '2', cnpj, razaoSocial: 'LANCHONETE DE TESTE LTDA', ie: '12345678', uf: 'RJ', codigoUf: 33, codigoMunicipio: 3304557,
      municipio: 'Rio de Janeiro', endereco: 'Rua A', numero: '1', bairro: 'Centro', cep: '20000000',
    },
    serie: 889, numero: 1, cNF: '15528211', chave: montarChave({ codigoUf: 33, ano2: '26', mes2: '12', cnpj, modelo: '65', serie: 889, numero: 1, tpEmis: 1, cNF: '15528211' }),
    dhEmi: '2026-12-22T15:10:00-03:00', itens: ITENS, forma: 'dinheiro', qrCode: 'q', urlChave: 'u', indPres: 1,
    ibscbsSimples: { cAtivSN: '01', pIBSSN, pCBSSN },
  });
};

/**
 * Este teste caiu? O montador mudou o que a nota leva nos produtos ou nos totais. Suba o fim da `VERSAO_DA_NOTA` (`fiscal-conferencia.prontidao.ts`)
 * e grave a impressão nova aqui: a nota de teste que cada loja já fez não prova mais a nota de agora, e a tela pede outra.
 */
it('a versão da nota sobe quando muda o que ela leva', () => {
  const doPrimeiroProdutoAosTotais = /<det [\s\S]*<\/total>/.exec(xmlDaEmissao())![0];
  const impressao = createHash('sha256').update(doPrimeiroProdutoAosTotais).digest('hex').slice(0, 16);
  expect([VERSAO_DA_NOTA, impressao]).toEqual(['NT 2026.005 v1.01 · 1', 'a92d85438862e676']);
});

describe('o que a resposta da SEFAZ quer dizer', () => {
  const ler = (nota: NotaEmitida, falha: Error | null = null) =>
    lerResultado({ nota, falha }, { classificacoes: ITENS.map((i) => i.cClassTrib!), receita: RECEITA }, NA_NOTA);

  it('autorizada, com a conta da regra oficial: passou, com o imposto de cada linha', () => {
    const r = ler({ status: 'autorizada', cstat: '100', motivo: '100 - Autorizado o uso da NF-e', xml: montarNfeProc(xmlDaEmissao(), '<protNFe versao="4.00"/>') });
    expect(r).toMatchObject({ situacao: 'passou', cstat: '100', produto: null, onde: null });
    const { linhas, total } = linhasDoTeste(ITENS, r.conta);
    // 9,1375% da loja: a CBS de 1,4008% e o IBS de 0,0155% do valor de cada linha.
    expect(linhas.map((l) => [l.nome, l.quantidade, l.valorCentavos, l.classificacao!.codigo, l.cbsCentavos, l.ibsCentavos, l.igual])).toEqual([
      ['X-burger da casa', 1, 3290, '200047', 46, 1, true],
      ['Energético 250 ml', 1, 1210, '000001', 17, 0, true],
      ['Refrigerante lata 350 ml', 1, 700, '000001', 10, 0, true],
      ['Cerveja long neck 330 ml', 1, 1290, '000001', 18, 0, true],
    ]);
    expect(linhas.map((l) => l.classificacao!.nome)).toEqual(['feito na casa', 'tributação integral', 'tributação integral', 'tributação integral']);
    expect(total).toEqual({ valorCentavos: 6490, cbsCentavos: 91, ibsCentavos: 1, igual: true });
  });

  it('autorizada com outra conta, ou sem os impostos novos: a conta não bate, com a linha', () => {
    const errada = ler({ status: 'autorizada', cstat: '100', xml: xmlDaEmissao().replace('<vCBSSN>0.17</vCBSSN>', '<vCBSSN>0.18</vCBSSN>') });
    expect(errada.situacao).toBe('conta_nao_bate');
    expect(errada.conta!.linhas.map((l) => l.igual)).toEqual([true, false, true, true]);
    expect(ler({ status: 'autorizada', cstat: '100', xml: null }).situacao).toBe('conta_nao_bate');
  });

  it('a nota simulada não prova nada', () => {
    expect(ler({ status: 'autorizada', simulada: true, xml: xmlDaEmissao() })).toMatchObject({
      situacao: 'parou', frase: 'Sem o certificado digital, nada foi à SEFAZ.',
    });
  });

  it.each<[string, NotaEmitida, Error | null, string]>([
    ['calada', { status: 'pendente', motivo: 'Sem resposta da SEFAZ — situação desconhecida.' }, new ServiceUnavailableException('x'), 'sem_resposta'],
    ['ainda decidindo (103)', { status: 'pendente', cstat: '103', motivo: '103 - Lote recebido' }, new ServiceUnavailableException('x'), 'sem_resposta'],
    ['com o serviço parado (108)', { status: 'rejeitada', cstat: '108', motivo: '108 - Servico Paralisado Momentaneamente' }, new BadRequestException('x'), 'sem_resposta'],
    ['com o serviço parado (109)', { status: 'rejeitada', cstat: '109', motivo: '109 - Servico Paralisado sem Previsao' }, new BadRequestException('x'), 'sem_resposta'],
    ['recusou a nota', { status: 'rejeitada', cstat: '778', motivo: '778 - Rejeicao: NCM inexistente' }, new BadRequestException('x'), 'recusada'],
    ['negou a nota', { status: 'denegada', cstat: '302', motivo: '302 - Uso Denegado' }, new BadRequestException('x'), 'recusada'],
    ['não aceitou a chamada', { status: 'rejeitada', motivo: 'HTTP 403' }, new BadGatewayException('x'), 'recusada'],
    ['nem foi chamada: um erro antes do envio', { status: 'rejeitada', motivo: 'Certificado ilegível' }, new BadRequestException('x'), 'parou'],
  ])('a SEFAZ %s', (_, nota, falha, situacao) => {
    const r = ler(nota, falha);
    expect(r).toMatchObject({ situacao, frase: nota.motivo, conta: null });
    expect(linhasDoTeste(ITENS, r.conta).linhas.every((l) => l.igual === null && l.cbsCentavos === null && l.ibsCentavos === null)).toBe(true);
  });

  it('a rejeição que cita o item aponta o produto dele', () => {
    const recusada = (motivo: string) => ler({ status: 'rejeitada', cstat: '778', motivo }, new BadRequestException('x')).produto;
    expect(recusada('778 - Rejeicao: Informado NCM inexistente [nItem:3]')).toEqual({ id: 'p3', nome: 'Refrigerante lata 350 ml' });
    expect(recusada('778 - Rejeicao: Informado NCM inexistente [nItem: 1]')).toEqual({ id: 'p1', nome: 'X-burger da casa' });
    expect(recusada('225 - Rejeicao: Falha no Schema XML')).toBeNull();
    expect(recusada('778 - Rejeicao: Informado NCM inexistente [nItem:9]')).toBeNull();
  });

  it('parou antes: o produto citado abre o produto; o resto aponta a Configuração', () => {
    expect(parouAntes('Configuração fiscal incompleta — falta: CNPJ.', NA_NOTA)).toMatchObject({
      situacao: 'parou', produto: null, onde: { texto: 'Financeiro › Configuração', rota: '/fiscal-config' },
    });
    expect(parouAntes('Energético 250 ml: CFOP 5102 fora da lista', NA_NOTA)).toMatchObject({ produto: { id: 'p2', nome: 'Energético 250 ml' }, onde: null });
  });
});

describe('o que a tela mostra', () => {
  const ALIQUOTA = {
    vale: true as const, competencia: '2026-12', origem: 'informada' as const, rbt12: RECEITA, faixa: 4, efetiva: '9.1375', pIBSSN: '0.0155', pCBSSN: '1.4008',
  };
  const TIPOS_DOS_ITENS: TipoDoItem[] = ['casa', 'revenda', 'icms_pago', 'alcool'];
  const conta = (iguais: boolean[], total = iguais.every(Boolean)): ContaConferida => ({
    igual: total, problemas: [], linhas: iguais.map((igual) => ({ cbsCentavos: 10, ibsCentavos: 0, igual })), total: { cbsCentavos: 40, ibsCentavos: 0, igual: total },
  });
  const guardada = (c: ContaConferida | null, mais: Partial<TesteGuardado> = {}): TesteGuardado => ({
    chave: 'k', frase: null, cstat: null, produto: null, onde: null, ...linhasDoTeste(ITENS, c), aliquota: [], nota: null, problemas: [], ...mais,
  });
  const montar = (p: Partial<Parameters<typeof montarANotaDeTeste>[0]> = {}) =>
    montarANotaDeTeste({
      loja: LOJA, hoje: HOJE, uf: 'RJ', impede: null, emCurso: false, ultima: null, mudou: [],
      itens: ITENS.map((i, n) => ({ tipo: TIPOS_DOS_ITENS[n], item: i })), aliquota: ALIQUOTA, ...p,
    });

  it('antes da primeira: o que iria na nota, sem os impostos, e o que a pessoa lê antes de fazer', () => {
    const d = montar();
    expect(d.ultima).toEqual({
      estado: 'nunca', vencida: false, titulo: 'Nenhuma nota de teste com os impostos novos ainda',
      texto: 'Faça uma antes de 01/03/2027. Se algo faltar, aparece aqui, e não no balcão.', produto: null, onde: null,
    });
    expect(d.linhas.map((l) => [l.nome, l.cbsCentavos, l.igual])).toEqual(ITENS.map((i) => [i.descricao, null, null]));
    expect(d.total).toEqual({ valorCentavos: 6490, cbsCentavos: null, ibsCentavos: null, igual: null });
    expect(d.antes).toEqual([
      'Vai ao ambiente de teste da SEFAZ do Rio. Não tem valor fiscal e não mexe no caixa.',
      'Leva um produto de cada tipo: feito na casa, revenda, revenda com o ICMS já pago e bebida alcoólica.',
      'Usa uma série só de teste. A numeração das notas de verdade não anda.',
    ]);
    expect(d.fontes.map((f) => f.id)).toEqual(['BR-66', 'BR-68', 'BR-61', 'BR-9', 'BR-42']);
  });

  it('de onde sai a alíquota, com os meses da conta', () => {
    expect(montar().aliquota).toEqual([
      { rotulo: 'Receita dos 12 meses', valor: 'R$ 1.440.000,00', detalhe: 'De dezembro de 2025 a novembro de 2026, do PGDAS-D.' },
      { rotulo: 'Faixa do Simples', valor: '4ª, no Anexo I', detalhe: null },
      { rotulo: 'Alíquota da loja', valor: '9,1375%', detalhe: null },
      { rotulo: 'A parte da CBS', valor: '1,4008%', detalhe: '15,33% da alíquota.' },
      { rotulo: 'A parte do IBS', valor: '0,0155%', detalhe: '0,17% da alíquota.' },
    ]);
    expect(deOndeSaiAAliquota({ ...ALIQUOTA, competencia: '2027-01', origem: 'calculada' })[0].detalhe)
      .toBe('De janeiro de 2026 a dezembro de 2026, pelas vendas do Regem.');
  });

  it('passou: quando, e em quantas linhas a conta bate', () => {
    const passou = (c: ContaConferida, itens = ITENS) =>
      montar({ ultima: { situacao: 'passou', em: EM, nota: { ...guardada(c), ...linhasDoTeste(itens, c) } } }).ultima;
    expect(passou(conta([true, true, true, true]))).toMatchObject({
      estado: 'passou', vencida: false, titulo: 'Passou na SEFAZ, e a conta bate nas 4 linhas',
      texto:
        'Terça, 22/12, às 15:10. Autorizada no ambiente de teste, sem valor fiscal. Refaça se mudar o regime, a receita dos 12 meses ou a ' +
        'versão da nota.',
    });
    expect(passou(conta([true]), ITENS.slice(0, 1)).titulo).toBe('Passou na SEFAZ, e a conta bate na linha');
  });

  it('a conta que não bate diz em quais linhas, e que não é o cadastro da loja', () => {
    const texto = (c: ContaConferida) => montar({ ultima: { situacao: 'conta_nao_bate', em: EM, nota: guardada(c) } }).ultima.texto;
    expect(texto(conta([true, false, true, false]))).toBe(
      'Terça, 22/12, às 15:10. Os impostos novos não são os da regra oficial: Energético 250 ml, Cerveja long neck 330 ml e no total. ' +
        'Não é o seu cadastro: é a conta do Regem. Fale com o suporte da DMS.',
    );
    expect(texto({ ...conta([true, true, true, true]), igual: false })).toContain('não são os da regra oficial. Não é o seu cadastro');
  });

  it('parou, recusada e sem resposta: a frase de quem respondeu, sem dizer que algo foi emitido', () => {
    const ultima = (situacao: 'parou' | 'recusada' | 'sem_resposta', mais: Partial<TesteGuardado>) =>
      montar({ ultima: { situacao, em: EM, nota: guardada(null, mais) } }).ultima;
    const puro = { id: 'puro', nome: 'Cerveja puro malte 600 ml' };
    const frase = 'Cerveja puro malte 600 ml está com o ICMS já pago (CSOSN 500) e o CFOP 5102: a SEFAZ recusaria. Corrija o produto e teste de novo.';
    expect(ultima('parou', { frase, produto: puro })).toEqual({
      estado: 'parou', vencida: false, titulo: 'O Regem parou antes de mandar', texto: frase, produto: puro, onde: null,
    });
    expect(ultima('recusada', { frase: '778 - Rejeicao: Informado NCM inexistente [nItem:1]', cstat: '778' })).toMatchObject({
      titulo: 'A SEFAZ recusou a nota de teste', texto: 'Terça, 22/12, às 15:10. A resposta dela: 778 - Rejeicao: Informado NCM inexistente [nItem:1].',
    });
    expect(ultima('recusada', { cstat: '999' }).texto).toBe('Terça, 22/12, às 15:10. O código dela: 999.');
    expect(ultima('sem_resposta', { frase: 'x' })).toMatchObject({
      titulo: 'A SEFAZ não respondeu', texto: 'Nada com valor fiscal saiu. Tente de novo em alguns minutos; as vendas não dependem do teste.',
    });
  });

  it('vencida: o que mudou, só na que a SEFAZ autorizou', () => {
    const ultima = (situacao: 'passou' | 'parou', mudou: string[]) => montar({ ultima: { situacao, em: EM, nota: guardada(null) }, mudou }).ultima;
    expect(ultima('passou', ['a receita dos 12 meses'])).toMatchObject({
      estado: 'passou', vencida: true, titulo: 'Refaça a nota de teste', texto: 'A de 22/12/2026 não vale mais: mudou a receita dos 12 meses.',
    });
    expect(ultima('passou', ['o regime', 'a versão da nota']).texto).toBe('A de 22/12/2026 não vale mais: mudaram o regime e a versão da nota.');
    expect(ultima('parou', ['o regime'])).toMatchObject({ vencida: false, titulo: 'O Regem parou antes de mandar' });
  });

  it('depois da primeira, as linhas e a alíquota são as dela; a que não chegou à SEFAZ mostra a alíquota de agora', () => {
    const daquela = [{ rotulo: 'Alíquota da loja', valor: '8,4500%', detalhe: null }];
    const nota = { ...guardada(conta([true])), ...linhasDoTeste([item('Pudim', 9, '200047')], conta([true])), aliquota: daquela };
    const passou = montar({ ultima: { situacao: 'passou', em: EM, nota } });
    expect(passou.linhas.map((l) => l.nome)).toEqual(['Pudim']);
    expect(passou.aliquota).toEqual(daquela);
    expect(montar({ ultima: { situacao: 'parou', em: EM, nota } }).aliquota[2].valor).toBe('9,1375%');
  });

  it('o que impede vem antes; a que está sendo feita agora também segura o botão', () => {
    const impede = { texto: 'Nenhum produto à venda: não há o que pôr na nota.', onde: null };
    expect(montar({ impede, emCurso: true }).impede).toEqual(impede);
    expect(montar({ emCurso: true }).impede).toEqual({ texto: EM_CURSO, onde: null });
    expect(montar({ itens: [], aliquota: null })).toMatchObject({ linhas: [], total: null, aliquota: [] });
  });

  it('um tipo só, e uma loja de outro estado', () => {
    expect(montar({ itens: [{ tipo: 'casa', item: ITENS[0] }], uf: 'SP' }).antes.slice(0, 2)).toEqual([
      'Vai ao ambiente de teste da SEFAZ do estado (SP). Não tem valor fiscal e não mexe no caixa.', 'Leva um produto: feito na casa.',
    ]);
  });
});
