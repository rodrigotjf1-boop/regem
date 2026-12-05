import { documentoEscondido, esconderDocumentosNoTexto } from './documento-no-texto';

// C14/E4, P1c (CPF-2): o CPF e o CNPJ nunca saem escritos pelo atendente — a segunda barreira, no envio.
describe('o documento escondido no texto que sai ao cliente', () => {
  it('o CPF válido, com ou sem pontuação, sai escondido', () => {
    expect(esconderDocumentosNoTexto('Anotei o CPF 529.982.247-25 no pedido.')).toBe('Anotei o CPF ***.982.247-** no pedido.');
    expect(esconderDocumentosNoTexto('cpf 52998224725 ok')).toBe('cpf ***.982.247-** ok');
    expect(esconderDocumentosNoTexto('cpf 529 982 247 25')).toBe('cpf ***.982.247-**');
  });

  it('o CNPJ válido também', () => {
    expect(esconderDocumentosNoTexto('CNPJ 11.222.333/0001-81')).toBe('CNPJ **.222.333/****-**');
    expect(esconderDocumentosNoTexto('CNPJ 11222333000181')).toBe('CNPJ **.222.333/****-**');
  });

  it('o que não fecha os dígitos, os valores, os horários e o telefone formatado ficam', () => {
    for (const t of ['CPF 123.456.789-00', 'Total: R$ 45,00 às 19:30', 'pedido nº 57', 'Ligue (21) 98765-4321', 'código 1234'])
      expect(esconderDocumentosNoTexto(t)).toBe(t);
  });

  it('os links ficam como estão', () => {
    const link = 'https://www.fazenda.rj.gov.br/nfce/consulta?p=52998224725|2|1';
    expect(esconderDocumentosNoTexto(`A nota: ${link} — CPF 529.982.247-25`)).toBe(`A nota: ${link} — CPF ***.982.247-**`);
  });

  it('o escondido é sempre o mesmo formato', () => {
    expect(documentoEscondido('529.982.247-25')).toBe('***.982.247-**');
  });
});
