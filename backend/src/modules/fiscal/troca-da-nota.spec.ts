import { JUSTIFICATIVA_DO_CPF, documentoDoDestinatario } from './troca-da-nota';

// C14/E4, P1c (CPF-3): o documento do destinatário que foi à SEFAZ e a justificativa do cancelamento.
describe('a troca da nota para pôr o CPF — o que é sem banco', () => {
  it('o CPF ou o CNPJ do destinatário no XML da nota', () => {
    const ns = 'xmlns="http://www.portalfiscal.inf.br/nfe"';
    expect(documentoDoDestinatario(`<nfeProc ${ns}><NFe><infNFe><dest><CPF>52998224725</CPF></dest></infNFe></NFe></nfeProc>`)).toBe('52998224725');
    expect(documentoDoDestinatario(`<NFe ${ns}><infNFe><dest><CNPJ>11222333000181</CNPJ><xNome>X</xNome></dest></infNFe></NFe>`)).toBe('11222333000181');
  });

  it('sem destinatário, sem XML ou XML ilegível: null', () => {
    expect(documentoDoDestinatario('<NFe><infNFe><emit><CNPJ>11222333000181</CNPJ></emit></infNFe></NFe>')).toBeNull();
    expect(documentoDoDestinatario(null)).toBeNull();
    expect(documentoDoDestinatario('')).toBeNull();
    expect(documentoDoDestinatario('<<não é xml')).toBeNull();
  });

  it('a justificativa cabe no evento (15 a 255) e vai sem acento', () => {
    expect(JUSTIFICATIVA_DO_CPF.length).toBeGreaterThanOrEqual(15);
    expect(JUSTIFICATIVA_DO_CPF.length).toBeLessThanOrEqual(255);
    expect(JUSTIFICATIVA_DO_CPF).toMatch(/^[\x20-\x7e]+$/);
  });
});
