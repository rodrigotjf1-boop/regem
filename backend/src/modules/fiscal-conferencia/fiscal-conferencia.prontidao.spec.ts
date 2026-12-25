// "A NOTA DE 01/03/2027", loja por loja: cada linha pergunta à função da emissão, e aqui se confere o que ela responde em cada caso.
import { CNPJ_INTERMEDIADOR } from '../fiscal/destinatario';
import {
  baseDoTeste, contarNaLoja, contextoNoMarco, faltaParaOMarco, mudouDesdeOTeste, oQueImpedeOTeste, prontidaoDaLoja, regimeDaLoja, venceu, VERSAO_DA_NOTA,
  type BaseDoTeste, type ChaveDoItem, type ContagemDosProdutos, type LojaDaProntidao, type SituacaoDoTeste,
} from './fiscal-conferencia.prontidao';
import { avaliar } from './fiscal-conferencia.regras';
import { AGORA, daLojaDoPrototipo, HOJE, RIO, RIO_EM_MARCO } from './fiscal-conferencia.teste-spec';

const DE_VERDADE = { verValores: true, podeConfigurar: true };
const EM_MARCO = new Date('2027-03-01T15:00:00Z');
const NADA: ContagemDosProdutos = { travam: 0, semNcm: 0, ncmIncompleto: 0, codigos: 0, foraDaNota: 0, classificacao: 0 };

/** Uma loja do Rio, no Simples, com tudo pronto. Cada teste tira uma coisa. */
const PRONTA: LojaDaProntidao & { config: Record<string, unknown>; credencial: NonNullable<LojaDaProntidao['credencial']> } = {
  config: {
    ativo: true, ambiente: '1', crt: 1, cnpj: '12.345.678/0001-95', razaoSocial: 'Bar de Teste LTDA', ie: '123456789', uf: 'RJ', codigoUf: 33,
    codigoMunicipio: 3304557, municipio: 'Rio de Janeiro', endereco: 'Rua A', bairro: 'Centro', numero: '100', cep: '20000-000',
    urlQrcodeProd: 'https://exemplo.invalid/qr', urlChaveProd: 'www.exemplo.invalid/consulta', infoFisco: 'FECP: nao incidente.',
    taxaServicoNfce: 'fora_da_nota', ibscbsRegime: 'sn_sem_regular',
    ibscbsAliquota: {
      competencia: '2026-12', origem: 'pgdas', rbt12: '1440000.00', faixa: 4, efetiva: '9.1375', pIBSSN: '0.0155', pCBSSN: '1.4008', motivo: null,
    },
  },
  credencial: {
    cnpj: '12345678000195', validoDe: new Date('2026-09-14T15:00:00Z'), validoAte: new Date('2027-09-14T15:00:00Z'), temCscDeProducao: true,
    temCscDeTeste: true,
  },
  canais: [],
  teste: { situacao: 'passou', em: new Date('2026-12-21T15:00:00Z') },
  produtos: NADA,
};
const com = (config: Record<string, unknown>, mais: Partial<LojaDaProntidao> = {}): LojaDaProntidao => ({ ...PRONTA, ...mais, config: { ...PRONTA.config, ...config } });
const conferir = (l: LojaDaProntidao, agora = AGORA, quem = DE_VERDADE) => prontidaoDaLoja(l, agora, quem);
const linha = (l: LojaDaProntidao, chave: ChaveDoItem, agora = AGORA, quem = DE_VERDADE) => {
  const i = conferir(l, agora, quem).itens.find((x) => x.chave === chave);
  return i && { rotulo: i.rotulo, detalhe: i.detalhe, trava: i.trava };
};

describe('os produtos da loja', () => {
  const contagem = contarNaLoja(daLojaDoPrototipo().map((p) => ({ ...avaliar(p.cadastro, [RIO_EM_MARCO]), fica: p.situacao === 'naplica' })));

  it('conta o que trava e o que só não combina, como no dia 01/03/2027', () => {
    expect(contextoNoMarco(RIO)).toEqual(RIO_EM_MARCO);
    expect(contextoNoMarco({ ...RIO, crt: 4 }).ibsCbsObrigatorio).toBe(false);
    expect(contagem).toEqual({ travam: 4, semNcm: 2, ncmIncompleto: 0, codigos: 2, foraDaNota: 0, classificacao: 10 });
  });

  it('o que não se aplica sai do que não combina, e nunca do que trava', () => {
    const conta = (cClassTrib: string, ncm: string | null, fica: boolean) =>
      contarNaLoja([{ ...avaliar({ nome: 'Vinho', ncm, cfop: '5102', csosn: '102', cClassTrib, fichaId: null, itemId: 'item' }, [RIO_EM_MARCO]), fica }]);
    expect(conta('200047', '22042100', false)).toMatchObject({ travam: 0, classificacao: 1 });
    expect(conta('200047', '22042100', true)).toMatchObject({ travam: 0, classificacao: 0 });
    expect(conta('000001', null, true)).toMatchObject({ travam: 1, semNcm: 1 });
    // Uma classificação que a nota não leva só não combina hoje; em 01/03/2027, trava.
    expect(conta('200043', '22042100', true)).toMatchObject({ travam: 1, foraDaNota: 1, classificacao: 0 });
  });

  it('cada linha leva à lista com os mesmos produtos', () => {
    const { itens, produtosQueTravam, pendentes } = conferir({ ...PRONTA, produtos: contagem });
    expect(itens.slice(0, 3)).toEqual([
      { chave: 'ncm', titulo: 'NCM em todos os produtos', situacao: 'falta', rotulo: 'Falta', detalhe: '2 produtos sem NCM.', trava: true, onde: null, lista: { situacao: 'trava', campo: 'ncm' } },
      { chave: 'codigos', titulo: 'Códigos que o Rio aceita', situacao: 'falta', rotulo: 'Falta', detalhe: '2 produtos com código recusado.', trava: true, onde: null, lista: { situacao: 'trava', campo: null } },
      { chave: 'classificacao', titulo: 'Classificação do IBS e da CBS', situacao: 'conferir', rotulo: 'Conferir', detalhe: '10 produtos que não combinam. Não trava a nota.', trava: false, onde: null, lista: { situacao: 'todos', campo: 'cClassTrib' } },
    ]);
    expect([produtosQueTravam, pendentes]).toEqual([4, 3]);
  });

  it('as outras frases', () => {
    const l = (p: Partial<ContagemDosProdutos>) => ({ ...PRONTA, produtos: { ...NADA, ...p } });
    expect(linha(l({ semNcm: 1, ncmIncompleto: 2 }), 'ncm')?.detalhe).toBe('1 produto sem NCM e 2 produtos com o NCM incompleto.');
    expect(linha(l({ foraDaNota: 1, classificacao: 3 }), 'classificacao')).toEqual({
      rotulo: 'Falta', trava: true, detalhe: '1 produto com uma classificação que a nota não leva, e 3 produtos que não combinam.',
    });
  });
});

describe('a loja', () => {
  it('com tudo pronto, nada pede ninguém', () => {
    const p = conferir(PRONTA);
    expect(p.itens.map((i) => `${i.titulo}: ${i.rotulo}. ${i.detalhe}`)).toEqual([
      'NCM em todos os produtos: Pronto. ',
      'Códigos que o Rio aceita: Pronto. ',
      'Classificação do IBS e da CBS: Pronto. ',
      'Receita dos 12 meses: Todo mês. Vale a do mês da nota. Até o Regem ter 12 meses de vendas, informe a do PGDAS-D.',
      'Certificado digital: Pronto. Vale até 14/09/2027.',
      'Taxa de serviço na nota: Pronto. Fora da nota, como o contador escolheu.',
      'CNPJ dos aplicativos: Pronto. Nenhum aplicativo ligado nesta loja.',
      'Nota de teste com os impostos novos: Passou. Em 21/12/2026.',
    ]);
    expect(p).toMatchObject({ emiteEm: 'producao', emiteRotulo: 'Emite notas de verdade', pendentes: 0, regime: { crt: 1, rotulo: 'Simples Nacional' } });
    expect(p.aliquota).toMatchObject({ competencia: '2026-12', origem: 'informada', rbt12: '1440000.00', faixa: 4, efetiva: '9.1375' });
  });

  it('o gerente vê os mesmos itens, sem a receita e sem a alíquota; sem acesso à Configuração, o caminho não aparece', () => {
    const gerente = conferir(PRONTA, AGORA, { verValores: false, podeConfigurar: false });
    expect(gerente.aliquota).toBeNull();
    expect(gerente.itens.map((i) => i.chave)).toEqual(conferir(PRONTA).itens.map((i) => i.chave));
    expect(gerente.itens.every((i) => i.onde === null)).toBe(true);
    expect(conferir(PRONTA).itens.find((i) => i.chave === 'rbt12')?.onde).toEqual({ texto: 'Financeiro › Configuração', rota: '/fiscal-config' });
    expect(JSON.stringify(gerente)).not.toMatch(/1440000|9\.1375|1\.4008/);
  });

  it('sem a configuração fiscal, ou com um dado da empresa faltando', () => {
    expect(conferir({ ...PRONTA, config: null })).toMatchObject({ emiteEm: 'sem_configuracao', emiteRotulo: 'Sem a configuração fiscal' });
    expect(linha({ ...PRONTA, config: null }, 'emitente')).toEqual({ rotulo: 'Falta', trava: true, detalhe: 'A loja ainda não tem a configuração fiscal.' });
    expect(linha(com({ bairro: '', cep: '2122' }), 'emitente')).toEqual({ rotulo: 'Falta', trava: true, detalhe: 'Bairro e CEP.' });
    expect(linha(com({ cnpj: '12.ABC.345/01DE-35' }), 'emitente')?.detalhe).toMatch(/CNPJ com letras/);
    expect(linha(PRONTA, 'emitente')).toBeUndefined();
    expect(conferir(com({ ativo: false })).emiteRotulo).toBe('A nota está desligada');
    expect(conferir(com({ ambiente: '2' })).emiteRotulo).toBe('Emite só em teste');
  });

  it('o CSC conta pelo ambiente da loja, onde o QR Code ainda usa', () => {
    const sp = { uf: 'SP', codigoUf: 35, codigoMunicipio: 3550308, urlQrcodeHomolog: 'https://exemplo.invalid/qr', urlChaveHomolog: 'www.exemplo.invalid' };
    const semODeProducao = { credencial: { ...PRONTA.credencial, temCscDeProducao: false } };
    expect(linha(com(sp, semODeProducao), 'emitente')?.detalhe).toBe('ID do CSC e CSC.');
    expect(linha(com({ ...sp, ambiente: '2' }, semODeProducao), 'emitente')).toBeUndefined();
    expect(conferir(com(sp)).itens.map((i) => i.titulo)).toContain('Códigos que a nota aceita');
  });

  it.each<[string, Record<string, unknown>, Partial<ReturnType<typeof regimeDaLoja>>]>([
    ['Simples', {}, { crt: 1, rotulo: 'Simples Nacional', trava: false }],
    ['Simples, com o IBS e a CBS por fora', { ibscbsRegime: 'sn_com_regular' }, { crt: 1, trava: true }],
    ['Simples, acima do sublimite', { crt: 2 }, { crt: 2, rotulo: 'Simples Nacional, acima do sublimite', trava: false }],
    ['regime normal', { crt: 3 }, { crt: 3, rotulo: 'Regime normal', trava: false }],
    ['MEI', { crt: 4 }, { crt: 4, rotulo: 'MEI', trava: false }],
  ])('o regime: %s', (_nome, config, esperado) => expect(regimeDaLoja({ ...PRONTA.config, ...config })).toMatchObject(esperado));

  it('fora do Simples, o que é só da nota do Simples não se aplica', () => {
    const rotulos = (crt: number) => Object.fromEntries(conferir(com({ crt })).itens.map((i) => [i.chave, i.rotulo]));
    expect(rotulos(3)).toMatchObject({ codigos: 'Não se aplica', classificacao: 'Pronto', rbt12: 'Não se aplica', nota_teste: 'Não se aplica' });
    expect(rotulos(4)).toMatchObject({ codigos: 'Não se aplica', classificacao: 'Não se aplica', rbt12: 'Não se aplica', nota_teste: 'Não se aplica' });
  });
});

describe('a receita dos 12 meses', () => {
  const foto = PRONTA.config.ibscbsAliquota as Record<string, unknown>;

  it('sem a do mês, falta; só trava a nota quando ela já é obrigada a levar', () => {
    const falta = { rotulo: 'Falta', detalhe: 'Falta a de 12/2026. O número está no PGDAS-D, a declaração do contador.' };
    expect(linha(com({ ibscbsAliquota: null }), 'rbt12')).toEqual({ ...falta, trava: false });
    expect(linha(com({ ibscbsAliquota: { ...foto, competencia: '2026-11' } }), 'rbt12')).toEqual({ ...falta, trava: false });
    expect(linha(PRONTA, 'rbt12', EM_MARCO)).toEqual({ rotulo: 'Falta', trava: true, detalhe: falta.detalhe.replace('12/2026', '03/2027') });
    expect(linha(com({ ambiente: '2' }), 'rbt12', EM_MARCO)?.trava).toBe(false);
  });

  it('o motivo cita a faixa: só quem vê valores lê', () => {
    const acima = com({ ibscbsAliquota: { ...foto, efetiva: null, pIBSSN: null, pCBSSN: null, motivo: 'A receita passa de R$ 3,6 milhões (6ª faixa).' } });
    expect(linha(acima, 'rbt12')?.detalhe).toBe('A receita passa de R$ 3,6 milhões (6ª faixa).');
    expect(linha(acima, 'rbt12', AGORA, { verValores: false, podeConfigurar: true })?.detalhe).toMatch(/^Falta a de 12\/2026\./);
    expect(conferir(acima).aliquota).toBeNull();
  });

  it('calculada pelas vendas do Regem', () => {
    expect(linha(com({ ibscbsAliquota: { ...foto, origem: 'regem' } }), 'rbt12')?.detalhe).toMatch(/^O Regem calcula todo mês/);
  });
});

describe('o certificado, a taxa de serviço, os aplicativos e a nota de teste', () => {
  const certificado = (c: Partial<NonNullable<LojaDaProntidao['credencial']>>, agora = AGORA) =>
    linha({ ...PRONTA, credencial: { ...PRONTA.credencial, ...c } }, 'certificado', agora);

  it('o certificado: nenhum, vencido, de outra empresa, perto de vencer', () => {
    expect(linha({ ...PRONTA, credencial: null }, 'certificado')).toMatchObject({ rotulo: 'Falta', trava: true });
    expect(certificado({ validoAte: new Date('2026-12-20T15:00:00Z') })).toEqual({ rotulo: 'Falta', trava: true, detalhe: 'Venceu em 20/12/2026.' });
    expect(certificado({ cnpj: '11222333000181' })).toMatchObject({ rotulo: 'Falta', trava: true, detalhe: expect.stringMatching(/raiz do CNPJ/) });
    expect(certificado({ validoAte: new Date('2027-02-10T15:00:00Z') })).toEqual({
      rotulo: 'Conferir', trava: false, detalhe: 'Vence em 10/02/2027, antes de 01/03/2027.',
    });
    expect(certificado({ validoAte: new Date('2027-03-20T16:00:00Z') }, EM_MARCO)).toEqual({
      rotulo: 'Conferir', trava: false, detalhe: 'Vence em 20/03/2027: 19 dias para renovar.',
    });
  });

  it('a taxa de serviço: quem responde é a emissão', () => {
    const taxa = (taxaServicoNfce: string | null, crt = 1) => linha(com({ taxaServicoNfce, crt }), 'taxa_servico');
    expect(taxa(null)).toEqual({ rotulo: 'Falta', trava: true, detalhe: 'Ninguém escolheu: a conta com taxa é recusada.' });
    expect(taxa('item_tributado')).toEqual({ rotulo: 'Pronto', trava: false, detalhe: 'Na nota, numa linha tributada.' });
    expect(taxa('item_nao_tributado')).toMatchObject({ rotulo: 'Falta', trava: true });
    expect(taxa('item_nao_tributado', 3)).toEqual({ rotulo: 'Pronto', trava: false, detalhe: 'Na nota, numa linha não tributada.' });
  });

  describe('o CNPJ dos aplicativos', () => {
    const antes = { ...CNPJ_INTERMEDIADOR };
    const so = (cnpjs: Record<string, string>) => {
      for (const c of Object.keys(CNPJ_INTERMEDIADOR)) delete CNPJ_INTERMEDIADOR[c];
      Object.assign(CNPJ_INTERMEDIADOR, cnpjs);
    };
    afterEach(() => so(antes));

    it('diz qual falta e o que acontece sem ele', () => {
      const linhaDos = (...canais: string[]) => linha({ ...PRONTA, canais }, 'cnpj_aplicativos');
      so({ ifood: '11222333000181' });
      expect(linhaDos('ifood', 'cardapio')).toEqual({ rotulo: 'Pronto', trava: false, detalhe: 'iFood.' });
      expect(linhaDos('ifood', '99food')).toEqual({
        rotulo: 'Falta', trava: false, detalhe: 'O da 99. Sem ele, o pedido da 99 sai sem nota. Quem preenche é a DMS.',
      });
      so({});
      expect(linhaDos('99food', 'ifood', 'ifood')?.detalhe).toBe('Os da 99 e do iFood. Sem eles, os pedidos da 99 e do iFood saem sem nota. Quem preenche é a DMS.');
      expect(linhaDos('cardapio')?.detalhe).toBe('Nenhum aplicativo ligado nesta loja.');
    });
  });

  it('a nota de teste: nunca feita, com a conta errada, sem resposta', () => {
    const teste = (t: LojaDaProntidao['teste']) => linha({ ...PRONTA, teste: t }, 'nota_teste');
    const em = new Date('2026-12-21T15:00:00Z');
    expect(teste(null)).toEqual({ rotulo: 'Falta', trava: false, detalhe: 'Ainda não foi feita nesta loja.' });
    expect(teste({ situacao: 'conta_nao_bate', em })).toEqual({
      rotulo: 'A conta não bate', trava: false, detalhe: 'Em 21/12/2026. A SEFAZ recebeu, mas a conta dos impostos não é a da regra oficial.',
    });
    expect(teste({ situacao: 'sem_resposta', em })?.rotulo).toBe('Sem resposta');
  });
});

describe('a nota de teste: quando ela vence e quando dá para fazer', () => {
  const em = new Date('2026-12-21T15:00:00Z');
  const base = baseDoTeste(PRONTA.config, AGORA);
  const teste = (muda: Partial<BaseDoTeste>, situacao: SituacaoDoTeste = 'passou', config: Record<string, unknown> = {}) =>
    linha(com(config, { teste: { situacao, em, base: { ...base, ...muda } } }), 'nota_teste');

  it('com o que ela é feita agora', () => {
    expect(base).toEqual({ crt: 1, regime: 'sn_sem_regular', rbt12: '1440000.00', versao: VERSAO_DA_NOTA });
    expect(baseDoTeste({ ...PRONTA.config, ibscbsAliquota: null }, AGORA).rbt12).toBeNull();
  });

  it('vence quando muda o regime, a receita dos 12 meses ou a versão da nota', () => {
    expect(teste({})).toEqual({ rotulo: 'Passou', trava: false, detalhe: 'Em 21/12/2026.' });
    const refaca = (mudou: string) => ({ rotulo: 'Refaça', trava: false, detalhe: `A de 21/12/2026 não vale mais: ${mudou}.` });
    expect(teste({ rbt12: '1300000.00' })).toEqual(refaca('mudou a receita dos 12 meses'));
    expect(teste({ versao: 'outra' })).toEqual(refaca('mudou a versão da nota'));
    expect(teste({ regime: 'sn_com_regular' })).toEqual(refaca('mudou o regime'));
    expect(teste({ rbt12: null, versao: 'outra' })).toEqual(refaca('mudaram a receita dos 12 meses e a versão da nota'));
    // Quem não sabe a receita deste mês não diz que ela mudou; e a nota guardada sem a base segue valendo.
    expect(teste({}, 'passou', { ibscbsAliquota: null })?.rotulo).toBe('Passou');
    expect(mudouDesdeOTeste(null, base)).toEqual([]);
  });

  it('só vence a que a SEFAZ autorizou', () => {
    expect(teste({ versao: 'outra' }, 'conta_nao_bate')?.rotulo).toBe('Refaça');
    for (const s of ['parou', 'recusada', 'sem_resposta'] as const) {
      expect(teste({ versao: 'outra' }, s)?.rotulo).not.toBe('Refaça');
      expect(venceu({ situacao: s, em }, ['o regime'])).toBeNull();
    }
  });

  const DE_TESTE = { urlQrcodeHomolog: 'https://exemplo.invalid/qr', urlChaveHomolog: 'www.exemplo.invalid/consulta' };
  const impede = (config: Record<string, unknown> = {}, mais: Partial<LojaDaProntidao> = {}, temProduto = true, agora = AGORA) =>
    oQueImpedeOTeste(com({ ...DE_TESTE, ...config }, mais), temProduto, agora);
  const CONFIGURACAO = { texto: 'Financeiro › Configuração', rota: '/fiscal-config' };

  it('com tudo no lugar, nada impede — nem a loja que já emite de verdade', () => {
    expect([impede(), impede({ ambiente: '2' }), impede({ ativo: false })]).toEqual([null, null, null]);
  });

  it('falta algo que se resolve na Configuração: diz o quê e leva até lá', () => {
    const texto = (i: ReturnType<typeof impede>) => {
      expect(i?.onde).toEqual(CONFIGURACAO);
      return i?.texto;
    };
    expect(texto(oQueImpedeOTeste({ config: null, credencial: null }, true, AGORA))).toBe('A loja ainda não tem a configuração fiscal.');
    // Os endereços conferidos são os do ambiente de teste, ainda que a loja esteja em produção.
    expect(texto(impede({ urlQrcodeHomolog: '', urlChaveHomolog: null }))).toBe(
      'Falta na Configuração: URL de consulta do QR Code desta UF e URL de consulta pela chave de acesso desta UF.',
    );
    expect(texto(impede({ urlQrcodeProd: '', urlChaveProd: '' }) ?? { texto: 'nada', onde: CONFIGURACAO })).toBe('nada');
    expect(texto(impede({ bairro: '' }))).toBe('Falta na Configuração: bairro.');
    expect(texto(impede({ cnpj: '12.ABC.345/01DE-35' }))).toMatch(/CNPJ com letras/);
    expect(texto(impede({}, { credencial: null }))).toBe('Certificado digital: nenhum certificado guardado. Sem ele, a nota não é assinada.');
    expect(texto(impede({}, { credencial: { ...PRONTA.credencial, validoAte: new Date('2026-12-20T15:00:00Z') } }))).toBe('Certificado digital: venceu em 20/12/2026.');
    expect(texto(impede({ ibscbsAliquota: null }))).toBe('Falta a receita dos 12 meses de 12/2026. O número está no PGDAS-D, a declaração do contador.');
    expect(texto(impede({}, {}, true, EM_MARCO))).toMatch(/^Falta a receita dos 12 meses de 03\/2027\./);
  });

  it('o que a loja não resolve sozinha não leva a lugar nenhum', () => {
    const soTexto = (i: ReturnType<typeof impede>) => {
      expect(i?.onde).toBeNull();
      return i?.texto;
    };
    expect(soTexto(impede({ crt: 4 }))).toBe('A nota do MEI não leva o IBS e a CBS.');
    expect(soTexto(impede({ crt: 3 }))).toBe('O teste é da nota do Simples Nacional.');
    expect(soTexto(impede({ ibscbsRegime: 'sn_com_regular' }))).toMatch(/por fora do Simples/);
    expect(soTexto(impede({ uf: 'SP' }))).toBe('O Regem ainda não emite a nota ao consumidor no estado da loja (SP). Quem liga o estado é a DMS.');
    expect(soTexto(impede({}, {}, false))).toBe('Nenhum produto à venda: não há o que pôr na nota.');
  });
});

it('quantos dias faltam para 01/03/2027', () => {
  expect(faltaParaOMarco(HOJE)).toEqual({ dia: '2027-03-01', faltamDias: 69, jaVale: false, texto: 'Faltam 69 dias. O que cada loja precisa ter até lá:' });
  expect(faltaParaOMarco('2027-02-28').texto).toMatch(/^Falta 1 dia\./);
  expect(faltaParaOMarco('2027-03-01')).toMatchObject({ faltamDias: 0, jaVale: true, texto: expect.stringMatching(/já leva o IBS e a CBS/) });
  expect(faltaParaOMarco('2027-04-10')).toMatchObject({ faltamDias: 0, jaVale: true });
});
