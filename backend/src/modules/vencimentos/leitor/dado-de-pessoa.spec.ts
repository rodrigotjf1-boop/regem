import { possivelNome, semDadoDePessoa } from './dado-de-pessoa';

// O dado de pessoa fica só no papel guardado: na ficha entram a empresa, o órgão e o que o papel diz (LD-2). Tudo inventado.
describe('semDadoDePessoa — o que não entra na ficha', () => {
  it('esconde o CPF escrito com pontos, com rótulo e o de onze números que fecha', () => {
    expect(semDadoDePessoa('Locador CPF 123.456.789-09, casado')).toBe('Locador CPF [documento], casado');
    expect(semDadoDePessoa('inscrito sob 123.456.789-00')).toBe('inscrito sob [documento]');
    expect(semDadoDePessoa('CPF/MF nº 123 456 789 09')).toBe('CPF [documento]');
    expect(semDadoDePessoa('cadastro 12345678909')).toBe('cadastro [documento]');
  });

  it('deixa o CNPJ da empresa, o número do auto, o da apólice e as datas', () => {
    for (const t of [
      'CNPJ 12.345.678/0001-95',
      'Auto nº 0417/2026',
      'Apólice 1.234.567',
      'Apólice 12345678901',
      'Vigência: das 24h de 15/02/2026 às 24h de 15/02/2027.',
      'Referência: 12/2026',
      'Valor da multa: R$ 4.200,00.',
      'PIS 1,65% e COFINS 7,60%',
    ])
      expect(semDadoDePessoa(t)).toBe(t);
  });

  it('esconde RG, CNH e carteira de trabalho só com o rótulo do lado', () => {
    expect(semDadoDePessoa('RG 12.345.678-9 SSP')).toBe('[documento] SSP');
    expect(semDadoDePessoa('identidade nº 12345678')).toBe('[documento]');
    expect(semDadoDePessoa('lote 12.345.678-9')).toBe('lote 12.345.678-9');
  });

  it('esconde o endereço, mas não "praça de alimentação" nem "a largo prazo"', () => {
    expect(semDadoDePessoa('situado na Rua das Flores, 123, São Paulo')).toBe('situado na [endereço], São Paulo');
    expect(semDadoDePessoa('Av. Brasil nº 1500 CEP 01310-100')).toBe('[endereço]');
    expect(semDadoDePessoa('Praça da Sé, 100')).toBe('[endereço]');
    expect(semDadoDePessoa('na praça de alimentação, 2 itens sem etiqueta')).toBe('na praça de alimentação, 2 itens sem etiqueta');
    expect(semDadoDePessoa('a largo prazo, 15 dias')).toBe('a largo prazo, 15 dias');
  });

  it('esconde e-mail e telefone', () => {
    expect(semDadoDePessoa('fale com ana@exemplo.com.br ou (11) 91234-5678')).toBe('fale com [contato] ou [contato]');
  });

  it('esconde o nome depois do tratamento ou do rótulo, também em maiúsculas', () => {
    expect(semDadoDePessoa('Ciência em 21/12/2026. Recebido por João da Silva Souza.')).toMatch(/^Ciência em 21\/12\/2026\. Recebido por \[nome\]/);
    expect(semDadoDePessoa('RECEBIDO POR MARIA DE EXEMPLO em 21/12/2026')).toBe('RECEBIDO POR [nome] em 21/12/2026');
    expect(semDadoDePessoa('o Sr. Carlos Exemplo assina')).toBe('o Sr. [nome] assina');
    expect(semDadoDePessoa('Responsável técnico: Carlos Exemplo, CRQ 12.345')).toBe('Responsável técnico: [nome], CRQ 12.345');
  });

  it('não esconde cargo, órgão nem empresa', () => {
    for (const t of [
      'Fiscal Sanitário da região',
      'Recebido na loja.',
      'Responsável técnico com registro',
      'Nome: Monte Azul Imóveis Ltda.',
      'Vigilância Sanitária de São Paulo',
      'Responsável Técnico Registro CRQ 1234',
    ])
      expect(semDadoDePessoa(t)).toBe(t);
  });
});

describe('possivelNome — nos campos em que o nome de pessoa é comum', () => {
  it('o nome sem rótulo do lado aparece como possível', () => {
    expect(possivelNome('a fiança prestada por Carlos de Exemplo, casado')).toBe(true);
    expect(possivelNome('MARIA DE EXEMPLO, FIADORA')).toBe(true);
  });
  it('a empresa, o cargo e a frase comum, não', () => {
    for (const t of ['Locadora: Monte Azul Imóveis Ltda.', 'Garantem este contrato a fiança e a caução de 3 aluguéis.', 'Responsável Técnico com registro no conselho.', 'Fiador: [nome]']) expect(possivelNome(t)).toBe(false);
  });
});
