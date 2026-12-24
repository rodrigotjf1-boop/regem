import {
  agenciaDoBanco,
  chaveDoCadastro,
  codigoDaEmpresa,
  conferirQuemRecebe,
  contaDoBanco,
  FAIXA_DO_PORQUE,
  lerChavePix,
  linhaNaTela,
  mascaraDaConta,
  mascaraDoPix,
  quemCobraQueServe,
  ROTULO_DO_MOTIVO,
  textoDoMotivo,
  valorAcimaDoDobro,
  type CobrancaParaConferir,
  type Conhecido,
  type FornecedorConhecido,
  type QuemCobraConhecido,
  type TodoMesConhecido,
} from './quem-recebe';

// CNPJ, CPF e chaves inventados (os dígitos fecham). Nenhum dado de loja.
const FRIG = '12345678000195';
const OUTRO = '11222333000181';
const FILIAL = '12345678000276';
const CPF = '12345678909';

const cobranca = (o: Partial<CobrancaParaConferir> = {}): CobrancaParaConferir => ({
  origem: 'foto', tipo: 'boleto', banco: '341', codigoDeBarras: `341${'0'.repeat(41)}`, nome: 'Frigorífico Boa Carne Ltda', documento: '12.345.678/0001-95', pix: null, valorCentavos: 100_00, ...o,
});
const fornecedor = (o: Partial<FornecedorConhecido> = {}): FornecedorConhecido => ({
  nome: 'Frigorífico Boa Carne', achadoPor: 'cnpj', cnpj: FRIG, cnpjSemPin: null, banco: null, bancoDeAntes: null, pixTipo: null, pix: null,
  bancosUsados: ['001', '341'], boletosPagos: 14, ultimos: [100_00, 110_00, 90_00], ...o,
});
const quemCobra = (o: Partial<QuemCobraConhecido> = {}): QuemCobraConhecido => ({
  id: 'q', nome: 'Ecad', comoCobra: 'Boleto do Bradesco, que começa com 237. Nunca em dinheiro.', banco: '237', canal: null, nuncaPor: [], acabouEm: null, ...o,
});
const todoMes = (o: Partial<TodoMesConhecido> = {}): TodoMesConhecido => ({
  nome: 'Energia Alfa', cnpj: OUTRO, bancosUsados: [], boletosPagos: 0, ultimos: [200_00, 210_00, 190_00], codigoDaEmpresa: '0053', chegadas: 3, ...o,
});
const sabe = (o: Partial<Conhecido> = {}): Conhecido => ({ fornecedor: null, quemCobra: [], todoMes: null, ultimosDeQuemCobra: [], golpeEm: null, ...o });
const tipos = (r: { motivos: { tipo: string }[] }) => r.motivos.map((m) => m.tipo);
const textos = (r: ReturnType<typeof conferirQuemRecebe>, veValores = true) => r.motivos.map((m) => textoDoMotivo(m, veValores));

describe('quem recebe: o fornecedor do cadastro (CB-2)', () => {
  it('CNPJ do cadastro e banco que ele já usou: bateu, sem motivo e com a comparação inteira', () => {
    const r = conferirQuemRecebe(cobranca(), sabe({ fornecedor: fornecedor() }));
    expect(r).toMatchObject({ veredito: 'bateu', porque: null, motivos: [] });
    expect(r.comparacao).toEqual([
      { oQue: 'quem', naCobranca: 'Frigorífico Boa Carne Ltda', comoDeveSer: 'Frigorífico Boa Carne', confere: 'confere' },
      { oQue: 'cnpj', naCobranca: '12.345.678/0001-95', comoDeveSer: '12.345.678/0001-95', confere: 'confere' },
      { oQue: 'banco', naCobranca: '341', comoDeveSer: '001 ou 341 (dos 14 boletos pagos)', confere: 'ja_usado' },
    ]);
  });

  it('o exemplo do protótipo: outro CNPJ e banco nunca usado — segurada, com os dois motivos escritos', () => {
    const r = conferirQuemRecebe(cobranca({ banco: '077', nome: 'BC Carnes Ltda', documento: '11.222.333/0001-81' }), sabe({ fornecedor: fornecedor({ achadoPor: 'conta' }) }));
    expect(r.veredito).toBe('segurar');
    expect(textos(r)).toEqual([
      'Quem recebe é outro CNPJ: 11.222.333/0001-81, de "BC Carnes Ltda", e não o de Frigorífico Boa Carne.',
      'O banco 077 nunca apareceu nos 14 boletos pagos de Frigorífico Boa Carne, que vieram do 001 e do 341.',
    ]);
    expect(r.comparacao.map((l) => [l.oQue, l.confere])).toEqual([['quem', 'outro'], ['cnpj', 'diferente'], ['banco', 'nunca_usado']]);
  });

  it('o CNPJ certo com o banco que ele nunca usou também fica segurado (portão 4 da AG8)', () => {
    expect(tipos(conferirQuemRecebe(cobranca({ banco: '077' }), sabe({ fornecedor: fornecedor() })))).toEqual(['banco_nunca_usado']);
    // Só com o banco do cadastro (nenhum boleto pago ainda): a frase não fala em boletos.
    const r = conferirQuemRecebe(cobranca({ banco: '077' }), sabe({ fornecedor: fornecedor({ banco: '341', bancosUsados: [], boletosPagos: 0 }) }));
    expect(textos(r)).toEqual(['O banco 077 não é o do cadastro de Frigorífico Boa Carne, que é o 341.']);
  });

  it('sem boleto pago nem banco no cadastro não há com o que comparar: pede o "sim", não segura', () => {
    const r = conferirQuemRecebe(cobranca({ banco: '077' }), sabe({ fornecedor: fornecedor({ bancosUsados: [], boletosPagos: 0 }) }));
    expect(r).toMatchObject({ veredito: 'conferir', porque: 'sem_historico', motivos: [] });
  });

  it('o banco de antes da troca com o PIN: só pede uma olhada, mesmo tendo sido usado', () => {
    const f = fornecedor({ banco: '033', bancoDeAntes: '341' });
    expect(conferirQuemRecebe(cobranca({ banco: '341' }), sabe({ fornecedor: f }))).toMatchObject({ veredito: 'conferir', porque: 'banco_de_antes' });
    expect(conferirQuemRecebe(cobranca({ banco: '033' }), sabe({ fornecedor: f })).veredito).toBe('bateu');
    expect(conferirQuemRecebe(cobranca({ banco: '001' }), sabe({ fornecedor: f })).veredito).toBe('bateu');
  });

  it('a filial (o mesmo começo do CNPJ) não é golpe, mas não entra sem uma pessoa', () => {
    const r = conferirQuemRecebe(cobranca({ documento: FILIAL }), sabe({ fornecedor: fornecedor() }));
    expect(r).toMatchObject({ veredito: 'conferir', porque: 'filial' });
    expect(r.comparacao[1]).toMatchObject({ oQue: 'cnpj', confere: 'outro' });
  });

  it('pessoa física no lugar da empresa: segurada, com o CPF mascarado', () => {
    const r = conferirQuemRecebe(cobranca({ nome: 'Fulano de Tal', documento: '123.456.789-09' }), sabe({ fornecedor: fornecedor() }));
    expect(textos(r)).toEqual(['Quem recebe é uma pessoa física (CPF ***.456.789-**), "Fulano de Tal", e não Frigorífico Boa Carne.']);
    expect(JSON.stringify(r)).not.toMatch(/123\.456\.789|12345678909/);
    // Conferida de novo na hora de lançar, só com a máscara que ficou guardada: continua sendo uma pessoa, com o mesmo texto.
    expect(conferirQuemRecebe(cobranca({ nome: 'Fulano de Tal', documento: '***.456.789-**' }), sabe({ fornecedor: fornecedor() }))).toEqual(r);
  });

  it('o CNPJ do cadastro trocado sem o PIN não vale: o boleto com o CNPJ novo fica segurado', () => {
    const r = conferirQuemRecebe(cobranca({ documento: OUTRO }), sabe({ fornecedor: fornecedor({ cnpjSemPin: OUTRO }) }));
    expect(textos(r)).toEqual(['O CNPJ 11.222.333/0001-81 é o que está hoje no cadastro de Frigorífico Boa Carne, mas ele mudou sem o PIN de aprovação. O que vale é o de antes.']);
    // Mesmo quando é a filial: quem trocou o cadastro não passa pela porta da filial.
    expect(tipos(conferirQuemRecebe(cobranca({ documento: FILIAL }), sabe({ fornecedor: fornecedor({ cnpjSemPin: FILIAL }) })))).toEqual(['cnpj_diferente']);
  });

  it('achado só pelo nome, sem CNPJ no cadastro e CNPJ que não fecha: cada um pede o "sim" pelo seu motivo', () => {
    expect(conferirQuemRecebe(cobranca({ documento: null }), sabe({ fornecedor: fornecedor({ achadoPor: 'nome' }) }))).toMatchObject({ veredito: 'conferir', porque: 'pelo_nome' });
    expect(conferirQuemRecebe(cobranca(), sabe({ fornecedor: fornecedor({ achadoPor: 'nome', cnpj: null }) }))).toMatchObject({ veredito: 'conferir', porque: 'cadastro_sem_cnpj' });
    expect(conferirQuemRecebe(cobranca({ documento: '12.345.678/0001-99' }), sabe({ fornecedor: fornecedor({ achadoPor: 'nome' }) }))).toMatchObject({ veredito: 'conferir', porque: 'cnpj_ilegivel' });
  });

  it('achado só pelo VALOR de uma conta aberta e sem o CNPJ na cobrança: nunca "bateu", mesmo com o banco que ele já usou', () => {
    const doValor = sabe({ fornecedor: fornecedor({ achadoPor: 'conta' }) });
    // Sem nome nenhum: o banco é o dele, e ainda assim ninguém comparou quem recebe.
    const semNome = conferirQuemRecebe(cobranca({ nome: null, documento: null }), doValor);
    expect(semNome).toMatchObject({ veredito: 'conferir', porque: 'pelo_valor', motivos: [] });
    expect(semNome.comparacao.map((l) => [l.oQue, l.confere])).toEqual([['banco', 'ja_usado']]);
    // O código de arrecadação nem banco tem para comparar.
    const guia = conferirQuemRecebe(cobranca({ tipo: 'arrecadacao', banco: null, codigoDeBarras: `83${'0'.repeat(42)}`, nome: null, documento: null }), doValor);
    expect(guia).toMatchObject({ veredito: 'conferir', porque: 'pelo_valor', comparacao: [] });
    // Com outro nome escrito, a frase não diz que achou pelo nome.
    const outroNome = conferirQuemRecebe(cobranca({ nome: 'BC Carnes Ltda', documento: null }), doValor);
    expect(outroNome).toMatchObject({ veredito: 'conferir', porque: 'pelo_valor' });
    expect(outroNome.comparacao[0]).toEqual({ oQue: 'quem', naCobranca: 'BC Carnes Ltda', comoDeveSer: 'Frigorífico Boa Carne', confere: 'outro' });
    expect(FAIXA_DO_PORQUE.pelo_valor).toEqual({
      titulo: 'Achei o fornecedor só pelo valor', texto: 'A cobrança não traz o CNPJ de quem recebe. O valor é o de uma conta aberta dele, e isso não prova quem é.',
    });
  });

  it('com o CNPJ igual ao do cadastro, o motivo do valor não entra: quem recebe foi comparado', () => {
    expect(conferirQuemRecebe(cobranca(), sabe({ fornecedor: fornecedor({ achadoPor: 'conta' }) }))).toMatchObject({ veredito: 'bateu', porque: null, motivos: [] });
  });

  it('fornecedor que não está no cadastro: a conferir, com o que veio na cobrança', () => {
    const r = conferirQuemRecebe(cobranca({ nome: 'Embalagens Nova Era Ltda', documento: OUTRO, banco: '104' }), sabe());
    expect(r).toMatchObject({ veredito: 'conferir', porque: 'fornecedor_novo', motivos: [] });
    expect(r.comparacao.map((l) => [l.oQue, l.naCobranca, l.confere])).toEqual([
      ['quem', 'Embalagens Nova Era Ltda', 'novo'], ['cnpj', '11.222.333/0001-81', 'novo'], ['banco', '104', 'novo'],
    ]);
  });

  it('a mesma cobrança que já foi descartada como golpe volta segurada, mesmo que o resto confira', () => {
    const r = conferirQuemRecebe(cobranca(), sabe({ fornecedor: fornecedor(), golpeEm: '2026-12-01' }));
    expect(textos(r)).toEqual(['Esta mesma cobrança já foi descartada como golpe em 01/12/2026.']);
  });
});

describe('quem recebe: o valor contra a média (CB-2)', () => {
  it('mais que o dobro da média das últimas segura; o dobro exato não', () => {
    // Média de 100,00 (3 contas).
    expect(valorAcimaDoDobro(200_00, [100_00, 110_00, 90_00])).toBeNull();
    expect(valorAcimaDoDobro(200_01, [100_00, 110_00, 90_00])).toEqual({ mediaCentavos: 100_00, contas: 3 });
    // Só as 6 mais novas entram: a conta alta de um ano atrás não esconde o pulo.
    expect(valorAcimaDoDobro(201_00, [100_00, 100_00, 100_00, 100_00, 100_00, 100_00, 9_000_00])).toEqual({ mediaCentavos: 100_00, contas: 6 });
  });

  it('com menos de 3 contas a média não diz nada; sem valor também não', () => {
    expect(valorAcimaDoDobro(900_00, [100_00, 100_00])).toBeNull();
    expect(valorAcimaDoDobro(null, [100_00, 100_00, 100_00])).toBeNull();
  });

  it('a média quebrada é comparada em inteiros (3 contas que não dividem)', () => {
    // Soma 100,00 em 3 contas: o dobro da média é 66,666…; 66,66 passa e 66,67 não.
    expect(valorAcimaDoDobro(66_66, [33_33, 33_33, 33_34])).toBeNull();
    expect(valorAcimaDoDobro(66_67, [33_33, 33_33, 33_34])).toEqual({ mediaCentavos: 33_33, contas: 3 });
  });

  it('a conta do recebimento, que não traz cobrança, passa só pelo valor', () => {
    const doRecebimento = cobranca({ origem: 'recebimento', tipo: 'sem_codigo', banco: null, codigoDeBarras: null, nome: null, documento: null });
    expect(conferirQuemRecebe(doRecebimento, sabe({ fornecedor: fornecedor({ achadoPor: 'escolhido' }) }))).toMatchObject({ veredito: 'bateu', motivos: [] });
    const alta = conferirQuemRecebe({ ...doRecebimento, valorCentavos: 480_00 }, sabe({ fornecedor: fornecedor({ achadoPor: 'escolhido' }) }));
    expect(alta.veredito).toBe('segurar');
    expect(textos(alta)).toEqual(['R$ 480,00 é mais que o dobro da média das últimas 3 contas de Frigorífico Boa Carne, que é R$ 100,00.']);
  });

  it('quem não vê valores recebe o motivo e a comparação sem nenhum número de dinheiro', () => {
    const r = conferirQuemRecebe(cobranca({ valorCentavos: 480_00 }), sabe({ fornecedor: fornecedor() }));
    const semValor = [...textos(r, false), ...r.comparacao.map((l) => JSON.stringify(linhaNaTela(l, false)))].join('\n');
    expect(semValor).toContain('O valor é mais que o dobro da média das últimas 3 contas de Frigorífico Boa Carne.');
    expect(semValor).not.toMatch(/R\$|480|100,00/);
    expect(linhaNaTela(r.comparacao[r.comparacao.length - 1], true)).toEqual({
      oQue: 'Valor', naCobranca: 'R$ 480,00', comoDeveSer: 'até o dobro de R$ 100,00', confere: 'acima', rotulo: 'Acima do normal', grave: true,
    });
  });
});

describe('quem recebe: o Pix (CB-2)', () => {
  const comPix = (chave: string | null, nome: string | null = 'FRIGORIFICO BOA CARNE') => cobranca({ pix: { chave, nome } });

  it('a chave que é o CNPJ dele e a chave do cadastro conferem', () => {
    expect(conferirQuemRecebe(comPix(FRIG), sabe({ fornecedor: fornecedor() })).veredito).toBe('bateu');
    expect(conferirQuemRecebe(comPix('Financeiro@boacarne.example'), sabe({ fornecedor: fornecedor({ pixTipo: 'email', pix: 'financeiro@boacarne.example' }) })).veredito).toBe('bateu');
  });

  it('a chave diferente da do cadastro segura, e a chave nunca sai inteira', () => {
    const r = conferirQuemRecebe(comPix('pagamentos@outrolugar.example'), sabe({ fornecedor: fornecedor({ pixTipo: 'email', pix: 'financeiro@boacarne.example' }) }));
    expect(textos(r)).toEqual(['O Pix vai para um e-mail (p***@outrolugar.example) que não é a chave do cadastro de Frigorífico Boa Carne.']);
    expect(JSON.stringify(r)).not.toMatch(/pagamentos@|financeiro@/);
  });

  it('CPF e CNPJ de outro seguram mesmo sem o Pix no cadastro; as outras chaves pedem o "sim"', () => {
    expect(textos(conferirQuemRecebe(comPix(CPF, 'FULANO DE TAL'), sabe({ fornecedor: fornecedor() })))).toEqual(['O Pix vai para uma pessoa física (CPF ***.456.789-**), e não para Frigorífico Boa Carne.']);
    expect(tipos(conferirQuemRecebe(comPix(OUTRO), sabe({ fornecedor: fornecedor() })))).toEqual(['pix_diferente']);
    expect(conferirQuemRecebe(comPix('+5521999991234'), sabe({ fornecedor: fornecedor() }))).toMatchObject({ veredito: 'conferir', porque: 'pix_sem_cadastro' });
  });

  it('sem o Pix no cadastro, a chave em nome de outro diz isso, e não "preencha a chave no cadastro"', () => {
    const r = conferirQuemRecebe(comPix('recebe@golpe.example', 'FULANO DE TAL'), sabe({ fornecedor: fornecedor() }));
    expect(r).toMatchObject({ veredito: 'conferir', porque: 'pix_em_outro_nome' });
    expect(r.comparacao).toContainEqual({ oQue: 'pix', naCobranca: 'Um e-mail, r***@golpe.example, em nome de FULANO DE TAL', comoDeveSer: 'Frigorífico Boa Carne', confere: 'outro' });
    // Sem nome escrito não há o que comparar; e a chave com o CNPJ de outra loja dele é "filial", com qualquer nome.
    expect(conferirQuemRecebe(comPix('recebe@golpe.example', null), sabe({ fornecedor: fornecedor() }))).toMatchObject({ veredito: 'conferir', porque: 'pix_sem_cadastro' });
    expect(conferirQuemRecebe(comPix(FILIAL, 'BC MATRIZ'), sabe({ fornecedor: fornecedor() }))).toMatchObject({ veredito: 'conferir', porque: 'filial' });
  });

  it('o cadastro diz que ele não recebe por Pix: qualquer Pix segura, também o de cobrança', () => {
    const f = fornecedor({ pixTipo: 'nao_tem' });
    expect(textos(conferirQuemRecebe(comPix(FRIG), sabe({ fornecedor: f })))).toEqual(['O cadastro diz que Frigorífico Boa Carne não recebe por Pix, e esta cobrança pede um Pix.']);
    expect(tipos(conferirQuemRecebe(comPix(null), sabe({ fornecedor: f })))).toEqual(['pix_diferente']);
  });

  it('o Pix de cobrança não traz a chave: o nome de outro pede uma pessoa, o dele passa', () => {
    expect(conferirQuemRecebe(comPix(null, 'FRIGORIFICO BOA CARNE'), sabe({ fornecedor: fornecedor() })).veredito).toBe('bateu');
    expect(conferirQuemRecebe(comPix(null, 'FULANO DE TAL'), sabe({ fornecedor: fornecedor() }))).toMatchObject({ veredito: 'conferir', porque: 'pix_em_outro_nome' });
  });
});

describe('quem recebe: "Quem cobra de verdade" (CB-14)', () => {
  it('o Ecad de verdade bate, mas pede o "sim": ele não é fornecedor do cadastro', () => {
    const r = conferirQuemRecebe(cobranca({ banco: '237', codigoDeBarras: `237${'0'.repeat(41)}`, nome: 'Ecad', documento: null }), sabe({ quemCobra: [quemCobra()] }));
    expect(r).toMatchObject({ veredito: 'conferir', porque: 'quem_cobra', motivos: [] });
    expect(r.comparacao).toEqual([{ oQue: 'banco', naCobranca: '237', comoDeveSer: '237, o Bradesco', confere: 'confere' }]);
  });

  it('o Ecad por outro banco e por conta de consumo: segurada, com o começo do código escrito', () => {
    const banco = conferirQuemRecebe(cobranca({ nome: 'Ecad Arrecadação', documento: null }), sabe({ quemCobra: [quemCobra()] }));
    expect(textos(banco)).toEqual(['O boleto de Ecad é sempre do Bradesco, e o código começa com 237. Este começa com 341.']);
    const guia = conferirQuemRecebe(cobranca({ tipo: 'arrecadacao', banco: null, codigoDeBarras: `836${'0'.repeat(41)}`, nome: 'Ecad', documento: null }), sabe({ quemCobra: [quemCobra()] }));
    expect(textos(guia)).toEqual(['O boleto de Ecad é sempre do Bradesco, e o código começa com 237. Este começa com 836.']);
    const pix = conferirQuemRecebe(cobranca({ tipo: 'pix', banco: null, codigoDeBarras: null, nome: 'Ecad', documento: null, pix: { chave: null, nome: 'FULANO' } }), sabe({ quemCobra: [quemCobra()] }));
    expect(textos(pix)).toEqual(['Ecad cobra por boleto do Bradesco, e esta pede um Pix.']);
  });

  it('a cobrança falsa em nome da Vigilância, por mensagem, com o Pix de uma pessoa: os dois motivos do protótipo', () => {
    const vigi = quemCobra({ nome: 'Vigilância Sanitária do Rio', comoCobra: 'Não cobra por mensagem, telefone nem e-mail.', banco: null, nuncaPor: ['mensagem', 'telefone', 'email'] });
    const r = conferirQuemRecebe(cobranca({ origem: 'mensagem', tipo: 'pix', banco: null, codigoDeBarras: null, nome: 'Uma pessoa', documento: null, pix: { chave: CPF, nome: 'UMA PESSOA' } }), sabe({ quemCobra: [vigi] }));
    expect(textos(r)).toEqual([
      'Vigilância Sanitária do Rio avisa que não cobra por mensagem, telefone nem e-mail. Esta chegou por mensagem.',
      'Não é boleto: pede um Pix para uma pessoa física.',
    ]);
    expect(r.comparacao[0]).toMatchObject({ oQue: 'por_onde', naCobranca: 'Mensagem no WhatsApp', comoDeveSer: 'Nunca por mensagem, telefone ou e-mail', confere: 'diferente' });
  });

  it('a taxa que acabou não é de verdade; a que não vem pelo correio só avisa quando chega em papel', () => {
    const tfa = quemCobra({ nome: 'Prefeitura de São Paulo, TFA', banco: null, acabouEm: '2023-01-01' });
    expect(textos(conferirQuemRecebe(cobranca({ nome: 'TFA', documento: null }), sabe({ quemCobra: [tfa] })))).toEqual(['Prefeitura de São Paulo, TFA acabou em 01/01/2023: esta cobrança não é de verdade.']);
    const tfe = quemCobra({ nome: 'Prefeitura de São Paulo, TFE', banco: null, nuncaPor: ['correio'] });
    expect(conferirQuemRecebe(cobranca({ nome: 'TFE', documento: null }), sabe({ quemCobra: [tfe] }))).toMatchObject({ veredito: 'conferir', porque: 'nao_vem_pelo_correio', motivos: [] });
  });

  it('a linha da loja: outro banco, Pix de quem nunca cobra por Pix e débito automático que virou boleto', () => {
    const gas = quemCobra({ nome: 'Gás Bom Fogo', comoCobra: null, banco: '341', canal: 'boleto_papel', nuncaPor: ['pix'] });
    const f = fornecedor({ nome: 'Gás Bom Fogo', bancosUsados: ['341'] });
    expect(conferirQuemRecebe(cobranca(), sabe({ fornecedor: f, quemCobra: [gas] })).veredito).toBe('bateu');
    expect(tipos(conferirQuemRecebe(cobranca({ banco: '001', codigoDeBarras: `001${'0'.repeat(41)}` }), sabe({ fornecedor: f, quemCobra: [gas] })))).toEqual(['banco_nunca_usado', 'banco_de_quem_cobra']);
    expect(tipos(conferirQuemRecebe(cobranca({ pix: { chave: FRIG, nome: 'GAS BOM FOGO' } }), sabe({ fornecedor: f, quemCobra: [gas] })))).toEqual(['outro_canal']);
    const debito = quemCobra({ nome: 'Net Veloz', banco: null, canal: 'debito_automatico' });
    expect(textos(conferirQuemRecebe(cobranca({ nome: 'Net Veloz' }), sabe({ quemCobra: [debito] })))).toEqual(['Net Veloz cobra por débito automático, e esta é um boleto para pagar.']);
  });

  it('o valor de quem cobra de verdade também é comparado com as últimas dele', () => {
    const r = conferirQuemRecebe(cobranca({ banco: '237', codigoDeBarras: `237${'0'.repeat(41)}`, nome: 'Ecad', documento: null, valorCentavos: 980_00 }), sabe({ quemCobra: [quemCobra()], ultimosDeQuemCobra: [251_11, 251_11, 251_11] }));
    expect(tipos(r)).toEqual(['valor_acima']);
  });

  const linhas = [
    { chave: 'ecad', termos: ['ecad', 'escritorio central de arrecadacao'], uf: null, codigoMunicipio: null, municipio: null },
    { chave: 'rio', termos: ['vigilancia sanitaria'], uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' },
    { chave: 'tfe', termos: ['tfe', 'taxa de fiscalizacao de estabelecimento'], uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo' },
  ];
  const chaves = (textosLidos: (string | null)[], lugar: any) => quemCobraQueServe(linhas, textosLidos, lugar).map((l) => l.chave);

  it('acha pelo nome como palavra inteira, sem acento, e nunca emendando um texto no outro', () => {
    expect(chaves(['ECAD - Escritório Central'], null)).toEqual(['ecad']);
    expect(chaves(['Mecadora Peças'], null)).toEqual([]);
    expect(chaves(['Taxa da VIGILÂNCIA SANITÁRIA'], null)).toEqual(['rio']);
    expect(chaves(['Serviço de vigilância', 'sanitária geral'], null)).toEqual([]);
    expect(chaves([null, ''], null)).toEqual([]);
  });

  it('a regra da cidade só vale na cidade dela — e vale também quando a loja não tem cidade no cadastro', () => {
    const rio = { uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' };
    const sp = { uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo' };
    expect(chaves(['Vigilância Sanitária'], rio)).toEqual(['rio']);
    expect(chaves(['Vigilância Sanitária'], sp)).toEqual([]);
    expect(chaves(['Vigilância Sanitária'], null)).toEqual(['rio']);
    expect(chaves(['TFE 2027'], { uf: 'SP', codigoMunicipio: null, municipio: 'SAO PAULO' })).toEqual(['tfe']);
    expect(chaves(['TFE 2027'], { uf: 'SP', codigoMunicipio: null, municipio: 'Campinas' })).toEqual([]);
    expect(chaves(['Ecad'], sp)).toEqual(['ecad']);
  });
});

describe('quem recebe: as contas de todo mês (CB-8)', () => {
  const luz = (o: Partial<CobrancaParaConferir> = {}) => cobranca({ tipo: 'arrecadacao', banco: null, codigoDeBarras: `836${'0'.repeat(12)}0053${'0'.repeat(25)}`, nome: 'Energia Alfa', documento: OUTRO, valorCentavos: 210_00, ...o });

  it('a mesma empresa de todo mês: confere, e pede o PIN', () => {
    expect(luz().codigoDeBarras).toHaveLength(44);
    const r = conferirQuemRecebe(luz(), sabe({ todoMes: todoMes() }));
    expect(r).toMatchObject({ veredito: 'conferir', porque: 'conta_de_consumo', motivos: [] });
    expect(r.comparacao[0]).toEqual({ oQue: 'quem', naCobranca: 'Energia Alfa', comoDeveSer: 'Energia Alfa (conta de todo mês)', confere: 'confere' });
  });

  it('a primeira conta não tem com o que comparar', () => {
    expect(conferirQuemRecebe(luz(), sabe({ todoMes: todoMes({ chegadas: 0, cnpj: null, codigoDaEmpresa: null, ultimos: [] }) }))).toMatchObject({ veredito: 'conferir', porque: 'conta_nova' });
  });

  it('outra empresa cobrando a mesma luz: pelo CNPJ ou, sem ele, pelo código de barras', () => {
    expect(tipos(conferirQuemRecebe(luz({ nome: 'Energia Falsa', documento: FRIG }), sabe({ todoMes: todoMes() })))).toEqual(['cnpj_diferente']);
    const outroCodigo = `836${'0'.repeat(12)}0099${'0'.repeat(25)}`;
    expect(tipos(conferirQuemRecebe(luz({ documento: null, codigoDeBarras: outroCodigo }), sabe({ todoMes: todoMes() })))).toEqual(['codigo_diferente']);
    // O CNPJ igual manda: a concessionária pode ter mais de um código.
    expect(conferirQuemRecebe(luz({ codigoDeBarras: outroCodigo }), sabe({ todoMes: todoMes() })).veredito).toBe('conferir');
  });

  it('o código da empresa sai das posições 16 a 19 — e, no segmento 6, dos 8 primeiros do CNPJ', () => {
    expect(codigoDaEmpresa(`836${'0'.repeat(12)}0053${'0'.repeat(25)}`)).toBe('0053');
    expect(codigoDaEmpresa(`866${'0'.repeat(12)}12345678${'0'.repeat(21)}`)).toBe('12345678');
    expect(codigoDaEmpresa(`341${'0'.repeat(41)}`)).toBeNull();
    expect(codigoDaEmpresa(null)).toBeNull();
  });
});

describe('a chave Pix, a agência e a conta', () => {
  it('reconhece cada tipo de chave, e o CPF antes do telefone quando não vem o +55', () => {
    expect(lerChavePix('12.345.678/0001-95')).toEqual({ tipo: 'cnpj', chave: FRIG });
    expect(lerChavePix(CPF)).toEqual({ tipo: 'cpf', chave: CPF });
    expect(lerChavePix(' Contas@Loja.example ')).toEqual({ tipo: 'email', chave: 'contas@loja.example' });
    expect(lerChavePix('+5521999991234')).toEqual({ tipo: 'telefone', chave: '+5521999991234' });
    expect(lerChavePix('(21) 99999-1234')).toEqual({ tipo: 'telefone', chave: '+5521999991234' });
    expect(lerChavePix('123E4567-E89B-42D3-A456-426614174000')).toEqual({ tipo: 'aleatoria', chave: '123e4567-e89b-42d3-a456-426614174000' });
    for (const ruim of ['', null, 'abc', '12345678000199', 'a@b', '123']) expect(lerChavePix(ruim)).toBeNull();
  });

  it('a chave do cadastro tem de ser do tipo que a pessoa escolheu', () => {
    expect(chaveDoCadastro('telefone', '21 99999-1234')).toBe('+5521999991234');
    expect(chaveDoCadastro('email', '21 99999-1234')).toBeNull();
    expect(chaveDoCadastro('cnpj', '12.345.678/0001-95')).toBe(FRIG);
    expect(chaveDoCadastro('nao_tem', 'x@y.example')).toBeNull();
  });

  it('a máscara nunca mostra a chave nem a conta inteira', () => {
    expect(mascaraDoPix('email', 'contas@loja.example')).toBe('c***@loja.example');
    expect(mascaraDoPix('telefone', '+5521999991234')).toBe('final 1234');
    expect(mascaraDoPix('aleatoria', '123e4567-e89b-42d3-a456-426614174000')).toBe('final 4000');
    expect(mascaraDoPix('cnpj', FRIG)).toBe('**.345.678/****-**');
    expect(mascaraDaConta('0012345-6')).toBe('terminada em 45-6');
    expect(mascaraDaConta(null)).toBeNull();
  });

  it('a conta é número com dígito, e a agência também', () => {
    expect(contaDoBanco('12.345-6')).toBe('12345-6');
    expect(contaDoBanco('123456')).toBe('12345-6');
    expect(contaDoBanco('12345-x')).toBe('12345-X');
    for (const ruim of ['', 'abc', '0-0', '12345-67', '1']) expect(contaDoBanco(ruim)).toBeNull();
    expect(agenciaDoBanco('0001')).toBe('0001');
    expect(agenciaDoBanco('1234-5')).toBe('1234-5');
    for (const ruim of ['', '0', 'abc', '123456']) expect(agenciaDoBanco(ruim)).toBeNull();
  });
});

describe('o texto na leitura', () => {
  it('todo motivo tem rótulo e texto, e todo porquê tem a faixa', () => {
    const exemplos = [
      { tipo: 'ja_foi_golpe', em: '2026-12-01' },
      { tipo: 'cnpj_diferente', recebe: '11.222.333/0001-81', recebeNome: null, pessoaFisica: false, de: 'X', semPin: false },
      { tipo: 'codigo_diferente', de: 'X' },
      { tipo: 'banco_nunca_usado', banco: '077', de: 'X', boletos: 1, usados: ['001'] },
      { tipo: 'pix_diferente', pixTipo: 'cnpj', mascara: '**.222.333/****-**', de: 'X', cadastro: null },
      { tipo: 'nunca_por_aqui', de: 'X', caminho: 'email', nuncaPor: ['email'] },
      { tipo: 'pix_pessoa_fisica' },
      { tipo: 'banco_de_quem_cobra', de: 'X', banco: '999', comeca: '341' },
      { tipo: 'outro_canal', de: 'X', canal: 'boleto_portal', banco: null, veio: 'email' },
      { tipo: 'nao_existe_mais', de: 'X', desde: '2023-01-01' },
      { tipo: 'valor_acima', de: 'X', valorCentavos: 300, mediaCentavos: 100, contas: 3 },
    ] as const;
    expect(new Set(exemplos.map((e) => e.tipo))).toEqual(new Set(Object.keys(ROTULO_DO_MOTIVO)));
    for (const m of exemplos) {
      const t = textoDoMotivo(m as any, true);
      expect(t).toMatch(/^[A-ZÉÁÀÂÃÊÍÓÔÕÚÇ].*\.$/);
      expect(t).not.toMatch(/undefined|null|NaN/);
    }
    expect(textoDoMotivo(exemplos[3] as any, true)).toBe('O banco 077 nunca apareceu no boleto pago de X, que veio do 001.');
    expect(textoDoMotivo(exemplos[7] as any, true)).toBe('O boleto de X é sempre do banco 999, e o código começa com 999. Este começa com 341.');
    for (const f of Object.values(FAIXA_DO_PORQUE)) expect(f.titulo.length && f.texto.endsWith('.')).toBeTruthy();
  });
});
