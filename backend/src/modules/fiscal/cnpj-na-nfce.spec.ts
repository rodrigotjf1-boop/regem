import { montarChave } from './chave';
import { cnpjDaNfce, documentoComLetras, emitenteForaDaNfce, MOTIVO_NFCE_CNPJ_COM_LETRAS } from './cnpj-na-nfce';
import { decidirEmissao, documentoUtilizavel, EmissaoBloqueada } from './destinatario';
import { montarEventoCancelamento } from './sefaz/evento-cancelamento';
import { montarInutNFe } from './sefaz/inutilizacao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CNPJ COM LETRAS NA NFC-e (AG0, C4): o cadastro aceita o CNPJ alfanumérico, a NFC-e do Regem ainda não (o leiaute dele é o
// da NT 2026.004). A emissão recusa com o motivo — nunca tira as letras e manda à SEFAZ um CNPJ que não é o da empresa.
// O CNPJ com letras é o exemplo oficial da Receita Federal (12.ABC.345/01DE-35); os numéricos são de exemplo.

const COM_LETRAS = '12ABC34501DE35';
const NUMERICO = '11222333000181';

describe('o CNPJ com letras na NFC-e', () => {
  it('reconhece o documento com letras (com ou sem a pontuação, em minúscula, com o rótulo antes); o rótulo do CPF não conta', () => {
    for (const d of ['12.ABC.345/01DE-35', '12abc34501de35', 'CNPJ: 12.ABC.345/01DE-35', '12.ABC.345/01DE-36'])
      expect(documentoComLetras(d)).toBe(true);
    for (const d of ['11.222.333/0001-81', 'CPF 111.444.777-35', 'CPF: 111.444.777-35', 'CNPJ nº 11.222.333/0001-81', '', null, undefined])
      expect(documentoComLetras(d)).toBe(false);
  });

  it('o CNPJ que vai à SEFAZ: o numérico só com os números; com letras, recusa com o motivo', () => {
    expect(cnpjDaNfce('11.222.333/0001-81')).toBe(NUMERICO);
    expect(cnpjDaNfce('111.444.777-35')).toBe('11144477735');
    expect(() => cnpjDaNfce(COM_LETRAS)).toThrow(MOTIVO_NFCE_CNPJ_COM_LETRAS);
    expect(() => cnpjDaNfce('12.abc.345/01de-35')).toThrow(MOTIVO_NFCE_CNPJ_COM_LETRAS);
  });

  it('o emitente com letras não emite (o motivo diz por quê); o numérico segue', () => {
    expect(emitenteForaDaNfce({ cnpj: COM_LETRAS })).toBe(`${MOTIVO_NFCE_CNPJ_COM_LETRAS} O CNPJ do emitente tem letras.`);
    expect(emitenteForaDaNfce({ cnpj: NUMERICO })).toBeNull();
    expect(emitenteForaDaNfce(null)).toBeNull();
  });

  it('a chave de acesso, a inutilização e o cancelamento recusam o CNPJ com letras; com o numérico, saem como antes', () => {
    const chave = (cnpj: string) =>
      montarChave({ codigoUf: 33, ano2: '26', mes2: '12', cnpj, modelo: '65', serie: 1, numero: 10, tpEmis: 1, cNF: '12345678' });
    expect(chave(NUMERICO)).toMatch(/^\d{44}$/);
    expect(chave(NUMERICO).slice(6, 20)).toBe(NUMERICO);
    expect(() => chave(COM_LETRAS)).toThrow(MOTIVO_NFCE_CNPJ_COM_LETRAS);

    const inut = (cnpj: string) =>
      montarInutNFe({ ambiente: '2', codigoUf: 33, ano2: '26', cnpj, serie: 1, numeroInicial: 5, numeroFinal: 5, justificativa: 'Numero pulado na emissao' });
    expect(inut(NUMERICO)).toContain(`<CNPJ>${NUMERICO}</CNPJ>`);
    expect(() => inut(COM_LETRAS)).toThrow(MOTIVO_NFCE_CNPJ_COM_LETRAS);

    const canc = (cnpj: string) =>
      montarEventoCancelamento({
        ambiente: '2',
        codigoUf: 33,
        cnpj,
        chave: chave(NUMERICO),
        protocolo: '333260000000001',
        justificativa: 'Pedido cancelado pelo cliente',
        dhEvento: '2026-12-16T10:00:00-03:00',
      });
    expect(canc(NUMERICO)).toContain(`<CNPJ>${NUMERICO}</CNPJ>`);
    expect(() => canc(COM_LETRAS)).toThrow(MOTIVO_NFCE_CNPJ_COM_LETRAS);
  });
});

describe('o cliente com CNPJ com letras (o destinatário)', () => {
  const CONFIG: any = {
    cnpj: '36219750000104', razaoSocial: 'BAR DE TESTE LTDA', ie: '13047081',
    uf: 'RJ', municipio: 'Rio de Janeiro', codigoMunicipio: 3304557,
  };

  it('não vai na nota — e os números dele nunca viram outro documento; o CPF com o rótulo segue valendo', () => {
    expect(documentoUtilizavel(COM_LETRAS)).toBeNull();
    expect(documentoUtilizavel('12.abc.345/01de-35')).toBeNull();
    expect(documentoUtilizavel('CPF 111.444.777-35')).toBe('11144477735');
    expect(documentoUtilizavel(NUMERICO)).toBe(NUMERICO);
  });

  it('abaixo do limite, a nota sai sem o destinatário; acima, a emissão recusa dizendo que o CNPJ com letras ainda não vai', () => {
    const abaixo = decidirEmissao({ pedido: { tipo: 'balcao', documentoCliente: COM_LETRAS }, config: CONFIG, taxaEntrega: 0, valorTotal: 50 });
    expect(abaixo.dest).toBeNull();
    const acima = () => decidirEmissao({ pedido: { tipo: 'balcao', documentoCliente: COM_LETRAS }, config: CONFIG, taxaEntrega: 0, valorTotal: 2500 });
    expect(acima).toThrow(EmissaoBloqueada);
    expect(acima).toThrow(`${MOTIVO_NFCE_CNPJ_COM_LETRAS} Informe o CPF do cliente.`);
    // Sem documento nenhum, a frase de sempre.
    expect(() => decidirEmissao({ pedido: null, config: CONFIG, taxaEntrega: 0, valorTotal: 2500 })).toThrow(/informe o CPF ou CNPJ do cliente/);
  });
});
