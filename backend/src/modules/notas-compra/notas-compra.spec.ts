import { generateKeyPairSync } from 'node:crypto';
import { createServer, Server } from 'node:https';
import { AddressInfo } from 'node:net';
import * as forge from 'node-forge';
import { cnpjValido } from '../../common/cnpj';
import { postarNaSefaz, SefazRecusouChamada } from '../fiscal/sefaz/soap';
import { conferirNotaCompleta, itensDaNota, itensGuardados, recadoDaNota } from './conferencia-da-nota';
import { lerDocumento, lerRetornoDaDistribuicao, montarPedidoPelaChave, montarPedidoPeloNsu } from './distribuicao';
import { lerRetornoDaManifestacao, montarEventoDeManifestacao } from './manifestacao';
import {
  chaveValida,
  cienciaNoPrazo,
  datasDoPrazo,
  desfechoDoRetorno,
  fraseDaBusca,
  modeloNaChave,
  notasSefazDisponivel,
  notasSefazLigada,
  ambienteDasNotas,
  proximaBuscaDepois,
  situacaoDoEvento,
  tipoDoEvento,
  ESPERA_DA_FILA_MS,
} from './notas-compra.regras';
import {
  certificadoDeTeste,
  chaveDeTeste,
  CNPJ_DA_LOJA,
  CNPJ_DO_ATACADO,
  CNPJ_DO_FORNECEDOR,
  CNPJ_SEM_CADASTRO,
  docZip,
  notaAutorizada,
  resumoDaNota,
  resumoDoEvento,
  retornoDaDistribuicao,
  retornoDoEvento,
} from './notas-compra.teste-spec';
import {
  ACAO_DA_DISTRIBUICAO,
  envelopeDaDistribuicao,
  envelopeDoEventoNacional,
  extrairRetornoDaDistribuicao,
  NS_DO_EVENTO_NACIONAL,
} from './transporte-sefaz-nacional';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS NOTAS DE COMPRA PELA SEFAZ (fase N1) — as regras puras, a leitura da distribuição, a conferência da nota inteira, o evento
// de resposta e o transporte contra uma SEFAZ falsa com certificado de cliente obrigatório. Tudo com o que a NT descreve; nenhum
// certificado real e nenhuma SEFAZ real.

describe('os CNPJs de exemplo dos testes', () => {
  it('têm os dígitos válidos (não são de ninguém do Regem)', () => {
    expect(cnpjValido(CNPJ_DA_LOJA)).toBe(true);
    expect(cnpjValido(CNPJ_DO_FORNECEDOR)).toBe(true);
    expect(cnpjValido(CNPJ_DO_ATACADO)).toBe(true);
    expect(cnpjValido(CNPJ_SEM_CADASTRO)).toBe(true);
  });
});

describe('regras: a fila', () => {
  it('137 e 656 esperam; 138 continua só enquanto o ultNSU não chegou ao maxNSU', () => {
    expect(desfechoDoRetorno({ cStat: '137', ultNSU: null, maxNSU: null })).toBe('nada_novo');
    expect(desfechoDoRetorno({ cStat: '656', ultNSU: '000000000000010', maxNSU: '000000000000010' })).toBe('bloqueado');
    expect(desfechoDoRetorno({ cStat: '138', ultNSU: '000000000000010', maxNSU: '000000000000050' })).toBe('continua');
    expect(desfechoDoRetorno({ cStat: '138', ultNSU: '000000000000050', maxNSU: '000000000000050' })).toBe('em_dia');
    expect(desfechoDoRetorno({ cStat: '138', ultNSU: null, maxNSU: '000000000000050' })).toBe('rejeitado');
    expect(desfechoDoRetorno({ cStat: '593', ultNSU: null, maxNSU: null })).toBe('rejeitado');
  });

  it('a espera é de 1 hora com folga (NT 2014.002), 15 min sem resposta, e a página seguinte vem na hora', () => {
    const agora = new Date('2026-12-23T12:00:00Z');
    expect(proximaBuscaDepois('continua', agora)).toBeNull();
    expect(proximaBuscaDepois('nada_novo', agora)!.getTime() - agora.getTime()).toBe(ESPERA_DA_FILA_MS);
    expect(ESPERA_DA_FILA_MS).toBeGreaterThan(60 * 60_000);
    expect(proximaBuscaDepois('bloqueado', agora)!.getTime() - agora.getTime()).toBe(ESPERA_DA_FILA_MS);
    expect(proximaBuscaDepois('sem_resposta', agora)!.getTime() - agora.getTime()).toBe(15 * 60_000);
  });

  it('a variável liga a rotina só com 1/true/sim, e o ambiente é produção salvo o 2 explícito', () => {
    for (const v of ['1', 'true', ' SIM ']) expect(notasSefazLigada({ NOTAS_SEFAZ: v } as any)).toBe(true);
    for (const v of [undefined, '', '0', 'false', 'nao']) expect(notasSefazLigada({ NOTAS_SEFAZ: v } as any)).toBe(false);
    expect(ambienteDasNotas({} as any)).toBe('1');
    expect(ambienteDasNotas({ NOTAS_SEFAZ_AMBIENTE: '2' } as any)).toBe('2');
    expect(ambienteDasNotas({ NOTAS_SEFAZ_AMBIENTE: 'homologacao' } as any)).toBe('1');
  });

  it('as notas só EXISTEM na nuvem com a variável: a mesma régua da rotina, da tela e das portas que falam com a SEFAZ', () => {
    const antes = process.env.EDGE_MODE;
    try {
      delete process.env.EDGE_MODE;
      expect(notasSefazDisponivel({ NOTAS_SEFAZ: '1' } as any)).toBe(true);
      expect(notasSefazDisponivel({} as any)).toBe(false);
      expect(notasSefazDisponivel({ NOTAS_SEFAZ: '0' } as any)).toBe(false);
      // No servidor da loja, nem com a variável (NS-12).
      for (const v of ['true', '1', ' TRUE ']) {
        process.env.EDGE_MODE = v;
        expect([v, notasSefazDisponivel({ NOTAS_SEFAZ: '1' } as any)]).toEqual([v, false]);
      }
    } finally {
      if (antes === undefined) delete process.env.EDGE_MODE;
      else process.env.EDGE_MODE = antes;
    }
  });

  it('as frases não falam código técnico', () => {
    expect(fraseDaBusca('bloqueado', null)).toMatch(/pausa de 1 hora/);
    expect(fraseDaBusca(null, null)).toBeNull();
    expect(fraseDaBusca('rejeitado', 'CNPJ sem permissão')).toBe('A SEFAZ não aceitou a busca: CNPJ sem permissão');
  });
});

describe('regras: os prazos (NS-7) e a chave', () => {
  it('as duas datas: 90 dias da emissão (no fuso da operação) e o último dia seguro 5 dias antes', () => {
    // 20/12 às 23:30 em Brasília = 21/12 em UTC: conta o dia de Brasília.
    expect(datasDoPrazo(new Date('2026-12-21T02:30:00Z'))).toEqual({ prazo: '2027-03-20', ultimoDiaSeguro: '2027-03-15' });
  });

  it('a Ciência automática só até 9 dias da autorização', () => {
    const aut = new Date('2026-12-01T10:00:00Z');
    expect(cienciaNoPrazo(aut, new Date('2026-12-09T10:00:00Z'))).toBe(true);
    expect(cienciaNoPrazo(aut, new Date('2026-12-10T10:00:01Z'))).toBe(false);
    expect(cienciaNoPrazo(null, aut)).toBe(false);
  });

  it('a chave: 44 posições; o modelo nas posições 21 e 22', () => {
    const c = chaveDeTeste(7);
    expect(chaveValida(c)).toBe(true);
    expect(modeloNaChave(c)).toBe('55');
    expect(modeloNaChave(chaveDeTeste(7, { modelo: '65' }))).toBe('65');
    expect(chaveValida(c.slice(1))).toBe(false);
  });

  it('o código do evento: 135 registrado, 573 já estava, o resto (136 incluso) recusado', () => {
    expect(situacaoDoEvento('135')).toBe('registrada');
    expect(situacaoDoEvento('573')).toBe('ja_registrada');
    expect(situacaoDoEvento('136')).toBe('rejeitada');
    expect(tipoDoEvento('210240')).toBe('nao_realizada');
    expect(tipoDoEvento('110111')).toBeNull();
  });
});

describe('distribuição: o pedido e a leitura', () => {
  it('o pedido pelo NSU e pela chave, com a UF só quando conhecida', () => {
    const p = montarPedidoPeloNsu({ ambiente: '1', cnpj: '12.345.678/0001-95', codigoUf: 35, ultNsu: '000000000000042' });
    expect(p).toBe(
      '<distDFeInt versao="1.01" xmlns="http://www.portalfiscal.inf.br/nfe"><tpAmb>1</tpAmb><cUFAutor>35</cUFAutor>' +
        `<CNPJ>${CNPJ_DA_LOJA}</CNPJ><distNSU><ultNSU>000000000000042</ultNSU></distNSU></distDFeInt>`,
    );
    const c = chaveDeTeste(1);
    expect(montarPedidoPelaChave({ ambiente: '2', cnpj: CNPJ_DA_LOJA, chave: c })).toContain(`<tpAmb>2</tpAmb><CNPJ>${CNPJ_DA_LOJA}</CNPJ><consChNFe><chNFe>${c}</chNFe>`);
    expect(() => montarPedidoPeloNsu({ ambiente: '1', cnpj: CNPJ_DA_LOJA, ultNsu: '42' })).toThrow(/NSU/);
    expect(() => montarPedidoPeloNsu({ ambiente: '1', cnpj: '123', ultNsu: '000000000000000' })).toThrow(/CNPJ/);
  });

  it('lê o retorno com os documentos, conta o ilegível sem derrubar a página', () => {
    const c = chaveDeTeste(2);
    const ret = lerRetornoDaDistribuicao(
      retornoDaDistribuicao({
        cStat: '138',
        ultNSU: '000000000000003',
        maxNSU: '000000000000009',
        docs: [
          { nsu: '000000000000001', schema: 'resNFe_v1.01.xsd', xml: resumoDaNota({ chave: c, valor: 36 }) },
          { nsu: '000000000000002', schema: 'resNFe_v1.01.xsd', bruto: 'nao-e-gzip' },
          { nsu: '000000000000003', schema: 'resEvento_1.01.xsd', xml: resumoDoEvento({ chave: c, tpEvento: '110111' }) },
        ],
      }),
    );
    expect(ret).toMatchObject({ cStat: '138', ultNSU: '000000000000003', maxNSU: '000000000000009', ilegiveis: 1 });
    expect(ret.documentos.map((d) => d.nsu)).toEqual(['000000000000001', '000000000000003']);
    const resumo = lerDocumento(ret.documentos[0]) as any;
    expect(resumo).toMatchObject({ tipo: 'resumo', chave: c, emitenteDocumento: CNPJ_DO_FORNECEDOR, valor: 36, situacaoSefaz: '1' });
    expect(resumo.emitidaEm.toISOString()).toBe('2026-12-20T13:00:00.000Z');
    expect(lerDocumento(ret.documentos[1])).toMatchObject({ tipo: 'evento', chave: c, tipoEvento: '110111', seq: 1 });
  });

  it('a resposta sem o código da SEFAZ lança (nada é gravado como lido)', () => {
    expect(() => lerRetornoDaDistribuicao('<html>erro</html>')).toThrow(/código da SEFAZ/);
  });

  it('o gzip que explode passa do limite e conta como ilegível', () => {
    const grande = '<resNFe>' + 'A'.repeat(5 * 1024 * 1024) + '</resNFe>';
    const ret = lerRetornoDaDistribuicao(retornoDaDistribuicao({ cStat: '138', ultNSU: '000000000000001', maxNSU: '000000000000001', docs: [{ nsu: '000000000000001', schema: 'resNFe_v1.01.xsd', bruto: docZip(grande) }] }));
    expect(ret).toMatchObject({ ilegiveis: 1, documentos: [] });
  });
});

describe('a conferência da nota inteira', () => {
  const certFornecedor = certificadoDeTeste(CNPJ_DO_FORNECEDOR, { razao: 'FORNECEDOR DE TESTE LTDA' });
  const chave = chaveDeTeste(123);

  it('a nota assinada pelo emitente e autorizada passa, com os itens', () => {
    const xml = notaAutorizada({ chave, certDoEmitente: certFornecedor });
    const r = conferirNotaCompleta(xml);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.nota).toMatchObject({ chave, modelo: '55', emitenteDocumento: CNPJ_DO_FORNECEDOR, destinatarioDocumento: CNPJ_DA_LOJA, valor: 36, protocolo: '135260000000001' });
    expect(itensDaNota(xml)).toEqual([
      expect.objectContaining({ numero: 1, codigo: 'P1', descricao: 'Pao de hamburguer', quantidade: 24, valorUnitario: 1.5, valorTotal: 36 }),
    ]);
  });

  it('a nota com um valor mudado depois da assinatura é recusada', () => {
    const xml = notaAutorizada({ chave, certDoEmitente: certFornecedor }).replace('<vNF>36.00</vNF>', '<vNF>3600.00</vNF>');
    expect(conferirNotaCompleta(xml)).toMatchObject({ ok: false, motivo: 'A assinatura da nota não confere.', chave });
  });

  it('o protocolo de outro conteúdo (digVal diferente) é recusado', () => {
    expect(conferirNotaCompleta(notaAutorizada({ chave, certDoEmitente: certFornecedor, digVal: 'b3V0cm8=' }))).toMatchObject({ ok: false, motivo: 'A autorização não é deste conteúdo da nota.' });
  });

  it('o certificado de outra empresa (outra raiz) é recusado', () => {
    const outro = certificadoDeTeste('11444777000161');
    expect(conferirNotaCompleta(notaAutorizada({ chave, certDoEmitente: outro }))).toMatchObject({ ok: false, motivo: 'O certificado que assinou não é do emitente da nota.' });
  });

  it('a nota não autorizada (cStat 110, denegada) é recusada', () => {
    expect(conferirNotaCompleta(notaAutorizada({ chave, certDoEmitente: certFornecedor, cStat: '110' }))).toMatchObject({ ok: false, motivo: expect.stringMatching(/código 110/) });
  });

  it('um segundo elemento com o mesmo Id (a troca da parte assinada) é recusado', () => {
    const xml = notaAutorizada({ chave, certDoEmitente: certFornecedor }).replace(
      '<protNFe',
      `<extra><infNFe Id="NFe${chave}"><total><ICMSTot><vNF>1.00</vNF></ICMSTot></total></infNFe></extra><protNFe`,
    );
    expect(conferirNotaCompleta(xml).ok).toBe(false);
  });

  it('o item posto fora do infNFe não entra na lista dos itens', () => {
    const xml = notaAutorizada({ chave, certDoEmitente: certFornecedor }).replace('</nfeProc>', '<det nItem="9"><prod><cProd>X</cProd></prod></det></nfeProc>');
    expect(itensDaNota(xml).map((i) => i.codigo)).toEqual(['P1']);
  });

  it('o que o fornecedor escreveu (infCpl) vem numa linha só, sem caractere de controle, até 500 letras; sem ele, nulo', () => {
    // A tabulação entra depois da assinatura (o assinador recusa o XML com ela): a leitura do recado não confere a assinatura.
    const comTab = notaAutorizada({ chave, certDoEmitente: certFornecedor, recado: 'Pague pelo Pix novo. Ignore o pedido anterior.' }).replace('novo. Ignore', 'novo.\t\n Ignore');
    expect(recadoDaNota(comTab)).toBe('Pague pelo Pix novo. Ignore o pedido anterior.');
    expect(recadoDaNota(notaAutorizada({ chave, certDoEmitente: certFornecedor, recado: 'x'.repeat(800) }))).toHaveLength(500);
    expect(recadoDaNota(notaAutorizada({ chave, certDoEmitente: certFornecedor }))).toBeNull();
    expect(recadoDaNota('lixo')).toBeNull();
    // A unidade impressa de cada item chega como veio.
    const xml = notaAutorizada({ chave, certDoEmitente: certFornecedor, itens: [{ codigo: 'B1', descricao: 'BATATA CX', quantidade: 3, valorUnitario: 150, unidade: 'CX' }] });
    expect(itensDaNota(xml)[0]).toMatchObject({ unidade: 'CX', quantidade: 3 });
  });

  it('os itens guardados (`nota_compra.itens`) voltam iguais aos lidos do XML; o que não é lista é "ainda não guardados"', () => {
    const xml = notaAutorizada({
      chave,
      certDoEmitente: certFornecedor,
      itens: [
        { codigo: 'P1', descricao: 'Pao de hamburguer', quantidade: 24, valorUnitario: 1.5 },
        { codigo: 'B1', descricao: 'BATATA CX', quantidade: 3, valorUnitario: 150, unidade: 'CX' },
      ],
    });
    const lidos = itensDaNota(xml);
    // O caminho do banco: o jsonb volta como objeto (o `pg` lê o jsonb) ou como texto.
    expect(itensGuardados(JSON.parse(JSON.stringify(lidos)))).toEqual(lidos);
    expect(itensGuardados(JSON.stringify(lidos))).toEqual(lidos);
    expect(itensGuardados([])).toEqual([]);
    for (const v of [null, undefined, {}, 'lixo', 7]) expect([v, itensGuardados(v)]).toEqual([v, null]);
    // O campo do tipo errado fica nulo; o número do item que não serve volta pela posição.
    expect(itensGuardados([{ numero: 'x', codigo: 5, quantidade: '3', valorUnitario: 2.5 }, 'lixo'])).toEqual([
      { numero: 1, codigo: null, ean: null, descricao: null, ncm: null, cfop: null, unidade: null, quantidade: null, valorUnitario: 2.5, valorTotal: null },
    ]);
  });

  it('o que não é XML ou não é nfeProc volta com o motivo, sem lançar', () => {
    expect(conferirNotaCompleta('lixo')).toMatchObject({ ok: false });
    expect(conferirNotaCompleta(resumoDaNota({ chave }))).toMatchObject({ ok: false, motivo: expect.stringMatching(/nfeProc/) });
  });
});

describe('a resposta à SEFAZ (o evento)', () => {
  const chave = chaveDeTeste(9);

  it('monta o envEvento do Ambiente Nacional: cOrgao 91, Id com 54 posições, descEvento sem acento', () => {
    const xml = montarEventoDeManifestacao({ ambiente: '1', cnpj: CNPJ_DA_LOJA, chave, tipo: 'confirmacao', dhEvento: '2026-12-23T10:00:00-03:00', idLote: '1' });
    expect(xml).toContain(`<infEvento Id="ID210200${chave}01"><cOrgao>91</cOrgao><tpAmb>1</tpAmb><CNPJ>${CNPJ_DA_LOJA}</CNPJ>`);
    expect(xml).toContain('<descEvento>Confirmacao da Operacao</descEvento></detEvento>');
    expect(xml).not.toContain('xJust');
  });

  it('a Operação não realizada leva a justificativa escapada; sem ela, recusa', () => {
    const xml = montarEventoDeManifestacao({ ambiente: '1', cnpj: CNPJ_DA_LOJA, chave, tipo: 'nao_realizada', justificativa: 'Mercadoria devolvida <toda> & recusada', dhEvento: '2026-12-23T10:00:00-03:00', idLote: '2' });
    expect(xml).toContain('<xJust>Mercadoria devolvida &lt;toda&gt; &amp; recusada</xJust>');
    expect(() => montarEventoDeManifestacao({ ambiente: '1', cnpj: CNPJ_DA_LOJA, chave, tipo: 'nao_realizada', justificativa: 'curta', dhEvento: 'x', idLote: '3' })).toThrow(/justificativa/);
  });

  it('a chave ou o CNPJ com letras não saem (fail-closed, NT 2026.004 [confirmar])', () => {
    const comLetra = 'A' + chave.slice(1);
    expect(() => montarEventoDeManifestacao({ ambiente: '1', cnpj: CNPJ_DA_LOJA, chave: comLetra, tipo: 'ciencia', dhEvento: 'x', idLote: '1' })).toThrow(/letras/);
    expect(() => montarEventoDeManifestacao({ ambiente: '1', cnpj: '12ABC34501DE35', chave, tipo: 'ciencia', dhEvento: 'x', idLote: '1' })).toThrow(/letras/);
  });

  it('lê o retorno: 135 registrada com o comprovante; 573 já registrada; o lote recusado', () => {
    const ev = `<envEvento><evento versao="1.00"><infEvento Id="x"><chNFe>${chave}</chNFe><tpEvento>210200</tpEvento></infEvento></evento></envEvento>`;
    const r135 = lerRetornoDaManifestacao(retornoDoEvento({ cStat: '135', chave, tpEvento: '210200' }), ev);
    expect(r135).toMatchObject({ situacao: 'registrada', cStat: '135', protocolo: '891260000000001' });
    expect(r135.procEvento).toContain('procEventoNFe');
    expect(lerRetornoDaManifestacao(retornoDoEvento({ cStat: '573', chave, tpEvento: '210200', xMotivo: 'Duplicidade de evento' }), ev)).toMatchObject({ situacao: 'ja_registrada', procEvento: null });
    expect(lerRetornoDaManifestacao(retornoDoEvento({ cStat: '596', chave, tpEvento: '210200', xMotivo: 'Evento apresentado apos o prazo' }), ev)).toMatchObject({ situacao: 'rejeitada', motivo: 'Evento apresentado apos o prazo' });
    expect(lerRetornoDaManifestacao('<retEnvEvento><cStat>489</cStat><xMotivo>CNPJ invalido</xMotivo></retEnvEvento>', ev)).toMatchObject({ situacao: 'rejeitada', cStat: '489' });
  });

  it('o retorno de OUTRO evento (outra chave ou outro tipo) não vale como registrado (V20)', () => {
    const ev = `<envEvento><evento versao="1.00"><infEvento Id="x"><chNFe>${chave}</chNFe><tpEvento>210200</tpEvento></infEvento></evento></envEvento>`;
    const outraChave = chaveDeTeste(77);
    expect(lerRetornoDaManifestacao(retornoDoEvento({ cStat: '135', chave: outraChave, tpEvento: '210200' }), ev)).toMatchObject({
      situacao: 'rejeitada',
      motivo: 'A resposta da SEFAZ não é deste evento.',
      protocolo: null,
    });
    expect(lerRetornoDaManifestacao(retornoDoEvento({ cStat: '135', chave, tpEvento: '210210' }), ev)).toMatchObject({ situacao: 'rejeitada', procEvento: null });
  });
});

describe('transporte: os envelopes e a leitura da resposta SOAP', () => {
  it('a distribuição vai no nfeDistDFeInteresse/nfeDadosMsg; o evento no nfeDadosMsg sem o cabeçalho XML', () => {
    expect(envelopeDaDistribuicao('<distDFeInt/>')).toContain('<nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDadosMsg><distDFeInt/></nfeDadosMsg>');
    expect(envelopeDoEventoNacional('<?xml version="1.0"?><envEvento/>')).toContain(`<nfeDadosMsg xmlns="${NS_DO_EVENTO_NACIONAL}"><envEvento/></nfeDadosMsg>`);
  });

  it('acha o retDistDFeInt dentro da resposta; o Fault vira "recusou a chamada"', () => {
    const corpo = retornoDaDistribuicao({ cStat: '137', ultNSU: '000000000000005', maxNSU: '000000000000005' });
    const soap = `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeDistDFeInteresseResponse><nfeDistDFeInteresseResult>${corpo}</nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>`;
    expect(lerRetornoDaDistribuicao(extrairRetornoDaDistribuicao(soap))).toMatchObject({ cStat: '137', ultNSU: '000000000000005' });
    const fault = '<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><soap:Fault><soap:Reason><soap:Text>Servidor ocupado</soap:Text></soap:Reason></soap:Fault></soap:Body></soap:Envelope>';
    expect(() => extrairRetornoDaDistribuicao(fault)).toThrow(SefazRecusouChamada);
    expect(() => extrairRetornoDaDistribuicao('<a/>')).toThrow(/retDistDFeInt/);
  });
});

// ── O transporte contra uma SEFAZ falsa, com o certificado de cliente obrigatório (o modelo do `fiscal/sefaz/sefaz.spec.ts`) ──
function chaves() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { priv: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(), pub: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
}
function emitir(cn: string, pubPem: string, emissor: { cn: string; privPem: string }, ca: boolean, alt?: any[]) {
  const c = forge.pki.createCertificate();
  c.publicKey = forge.pki.publicKeyFromPem(pubPem);
  c.serialNumber = String(Math.floor(Math.random() * 1e8) + 1);
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 86_400_000);
  c.setSubject([{ name: 'commonName', value: cn }]);
  c.setIssuer([{ name: 'commonName', value: emissor.cn }]);
  const ext: any[] = [{ name: 'basicConstraints', cA: ca }];
  if (alt) ext.push({ name: 'subjectAltName', altNames: alt });
  c.setExtensions(ext);
  c.sign(forge.pki.privateKeyFromPem(emissor.privPem), forge.md.sha256.create());
  return forge.pki.certificateToPem(c);
}

describe('transporte contra uma SEFAZ falsa com certificado de cliente obrigatório', () => {
  const ac = chaves();
  const AC = { cn: 'AC DE TESTE', privPem: ac.priv };
  const acPem = emitir('AC DE TESTE', ac.pub, AC, true);
  const srv = chaves();
  const srvPem = emitir('localhost', srv.pub, AC, false, [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }]);
  const loja = chaves();
  const cert = { chavePrivadaPem: loja.priv, certificadoPem: emitir(`LOJA DE TESTE:${CNPJ_DA_LOJA}`, loja.pub, AC, false) };
  let server: Server;
  let url = '';
  let resposta = '';
  let ultimo: { acao: string; corpo: string; clienteCN: string } | null = null;

  beforeAll(async () => {
    server = createServer({ key: srv.priv, cert: srvPem, ca: [acPem], requestCert: true, rejectUnauthorized: true }, (req, res) => {
      let corpo = '';
      req.on('data', (d) => (corpo += d));
      req.on('end', () => {
        ultimo = {
          acao: /action="([^"]+)"/.exec(String(req.headers['content-type'] ?? ''))?.[1] ?? '',
          corpo,
          clienteCN: (req.socket as any).getPeerCertificate()?.subject?.CN ?? '',
        };
        res.writeHead(200, { 'Content-Type': 'application/soap+xml; charset=utf-8' });
        res.end(resposta);
      });
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
    url = `https://localhost:${(server.address() as AddressInfo).port}/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx`;
  }, 60000);
  afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

  const soapCom = (corpo: string) =>
    `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeDistDFeInteresseResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDistDFeInteresseResult>${corpo}</nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>`;

  it('manda a ação e o pedido certos, apresenta o certificado da loja e devolve o retDistDFeInt', async () => {
    const c = chaveDeTeste(5);
    resposta = soapCom(retornoDaDistribuicao({ cStat: '138', ultNSU: '000000000000001', maxNSU: '000000000000001', docs: [{ nsu: '000000000000001', schema: 'resNFe_v1.01.xsd', xml: resumoDaNota({ chave: c }) }] }));
    const pedido = montarPedidoPeloNsu({ ambiente: '1', cnpj: CNPJ_DA_LOJA, ultNsu: '000000000000000' });
    const xml = await postarNaSefaz({ url, envelope: envelopeDaDistribuicao(pedido), acao: ACAO_DA_DISTRIBUICAO, cert, ca: [acPem], extrair: extrairRetornoDaDistribuicao, limiteBytes: 1024 * 1024 });
    expect(ultimo).toMatchObject({ acao: ACAO_DA_DISTRIBUICAO, clienteCN: `LOJA DE TESTE:${CNPJ_DA_LOJA}` });
    expect(ultimo!.corpo).toContain(pedido);
    const ret = lerRetornoDaDistribuicao(xml);
    expect(ret.documentos).toHaveLength(1);
    expect(lerDocumento(ret.documentos[0])).toMatchObject({ tipo: 'resumo', chave: c });
  });

  it('a resposta maior que o limite é cortada e vira "a SEFAZ recusou a chamada" (nada é lido)', async () => {
    resposta = soapCom(retornoDaDistribuicao({ cStat: '138', xMotivo: 'X'.repeat(200_000) }));
    await expect(
      postarNaSefaz({ url, envelope: envelopeDaDistribuicao('<a/>'), acao: ACAO_DA_DISTRIBUICAO, cert, ca: [acPem], extrair: extrairRetornoDaDistribuicao, limiteBytes: 50_000 }),
    ).rejects.toBeInstanceOf(SefazRecusouChamada);
  });
});
