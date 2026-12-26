import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import * as forge from 'node-forge';
import { validateXML } from 'xmllint-wasm';
import { assinarNfe } from './assinatura';
import { montarNfceXml, NfceInput } from './nfce-xml.builder';
import { linhaTaxaServico } from './taxa-servico';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O XML DA NFC-e CONTRA O SCHEMA OFICIAL (XSD do leiaute 4.00, pacote 010i v1.02 de 07/12/2026 —
// NT 2025.002 v1.60 e NT 2026.011; traz os campos da reforma: o grupo IBSCBS e os do Simples da
// NT 2026.005, `cAtivSN` e `tpRegimeIBSCBS`. Até o 010i o repositório tinha o PL_009_V4).
//
// Por que este teste existe: a SEFAZ rejeitou uma nota real com **225 — Falha no Schema XML**
// apontando `enderEmit/cPais`. O elemento apontado não era o errado: era o que apareceu no
// LUGAR do que faltava (o CEP, obrigatório). Descobrir isso na SEFAZ custa um número gasto —
// que vira buraco na sequência, e buraco a lei manda inutilizar. Aqui custa um teste.
//
// Os `.xsd` em `xsd/` são os arquivos oficiais, sem edição. Para atualizar (nova NT que mexa no
// leiaute), troque os arquivos pelo pacote publicado no Portal da NF-e.
//
// ⚠️ Isto confere o SCHEMA — forma, ordem e tipo dos campos. Regra de negócio da SEFAZ
// (duplicidade, CSC, horário, CNPJ não credenciado) é outra coisa e não aparece aqui.

const XSD = join(__dirname, 'xsd');
const arquivo = (nome: string) => ({ fileName: nome, contents: readFileSync(join(XSD, nome), 'utf8') });

async function validar(...xmls: string[]) {
  const r = await validateXML({
    xml: xmls.map((contents, i) => ({ fileName: i ? `nfe-${i}.xml` : 'nfe.xml', contents })),
    schema: [arquivo('nfe_v4.00.xsd')],
    preload: [
      'leiauteNFe_v4.00.xsd',
      'tiposBasico_v4.00.xsd',
      'DFeTiposBasicos_v1.00.xsd',
      'xmldsig-core-schema_v1.01.xsd',
    ].map(arquivo),
  });
  return { valido: r.valid, erros: (r.errors ?? []).map((e: any) => e.message).join(' | ') };
}

// Certificado só para fechar a assinatura — o schema exige o grupo <Signature>.
function certificadoDeTeste() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const c = forge.pki.createCertificate();
  c.publicKey = forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }).toString());
  c.serialNumber = '01';
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 86_400_000);
  c.setSubject([{ name: 'commonName', value: 'BAR DE TESTE LTDA:12345678000195' }]);
  c.setIssuer([{ name: 'commonName', value: 'AC DE TESTE' }]);
  c.sign(forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()), forge.md.sha256.create());
  return {
    certificadoPem: forge.pki.certificateToPem(c),
    chavePrivadaPem: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
  };
}

const CHAVE = '33260911222333000181650510000000011552821126';
const CONFIG: any = {
  crt: 1, ambiente: '2', cnpj: '11222333000181', razaoSocial: 'BAR DE TESTE LTDA',
  ie: '76543216', uf: 'RJ', codigoUf: 33, codigoMunicipio: 3304557, municipio: 'Rio de Janeiro',
  endereco: 'R. Nossa Senhora de Fatima', numero: '39587', bairro: 'Penha',
  complemento: 'LOJA 02', cep: '21221-240',
};
const entrada = (over: Partial<NfceInput> = {}, config: any = CONFIG): NfceInput => ({
  config, serie: 51, numero: 1, chave: CHAVE, cNF: '15528211',
  dhEmi: '2026-09-22T20:15:00-03:00',
  itens: [{
    codigo: 'TESTE', descricao: 'PRODUTO DE TESTE', ncm: '21069090', cfop: '5102',
    origem: '0', csosn: '102', unidadeTrib: 'UN', quantidade: 1, precoUnitario: 1,
  }],
  forma: 'dinheiro',
  qrCode: `https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode?p=${CHAVE}|3|2`,
  urlChave: 'www.fazenda.rj.gov.br/nfce/consulta',
  ...over,
});

const DESTINO: NfceInput['dest'] = {
  documento: '11144477735',
  nome: 'CONSUMIDOR DE TESTE',
  endereco: {
    logradouro: 'Rua da Entrega', numero: '12', complemento: 'apto 301', bairro: 'Penha',
    codigoMunicipio: 3304557, municipio: 'Rio de Janeiro', uf: 'RJ', cep: '21221-240',
  },
};
// Entrega da própria loja: o manual da NFC-e da SEFAZ-RJ manda pôr os dados da EMPRESA no
// grupo do transportador, mesmo quando quem leva é motoboy ou ciclista.
const TRANSPORTADOR: NfceInput['transportador'] = {
  documento: CONFIG.cnpj, nome: CONFIG.razaoSocial, ie: CONFIG.ie,
  municipio: CONFIG.municipio, uf: CONFIG.uf,
};

describe('o XML que emitimos passa no schema oficial da NF-e 4.00', () => {
  const cert = certificadoDeTeste();
  const assinada = (i: NfceInput) => assinarNfe(montarNfceXml(i), cert);

  it('a NFC-e de venda simples é válida', async () => {
    expect(await validar(assinada(entrada()))).toEqual({ valido: true, erros: '' });
  }, 120000);

  it('com frete, desconto, complemento de endereço e responsável técnico — continua válida', async () => {
    const xml = assinada(
      entrada({
        // Frete só existe em operação de entrega (753), que arrasta destinatário e transportador.
        indPres: 4,
        dest: DESTINO,
        transportador: TRANSPORTADOR,
        frete: 7.5,
        desconto: 3,
        itens: [
          { codigo: 'A', descricao: 'X-Salada', ncm: '21069090', cfop: '5102', origem: '0', csosn: '102', unidadeTrib: 'UN', quantidade: 2, precoUnitario: 25.9 },
          { codigo: 'B', descricao: 'Refrigerante & "cia" <lata>', ncm: '22021000', cfop: '5102', origem: '0', csosn: '102', unidadeTrib: 'UN', quantidade: 1, precoUnitario: 7 },
        ],
        respTec: { cnpj: '12345678000195', contato: 'Suporte Regem', email: 'suporte@exemplo.com', fone: '2133334444' },
      }),
    );
    expect(await validar(xml)).toEqual({ valido: true, erros: '' });
    expect(xml).toContain('<xCpl>LOJA 02</xCpl>'); // recebido da config e escrito de verdade
  }, 120000);

  // O MEIO DE PAGAMENTO (25/12/2026): a venda do delivery guarda a forma pelo nome, e cada uma tem de passar no esquema — o 99 com a
  // descrição no lugar dela (entre o meio e o valor), o cartão e o Pix com o grupo card, e a nota que o prêmio da fidelidade zerou.
  it('cada forma de pagamento gravada na venda, e a nota de R$ 0,00, passam no esquema', async () => {
    const formas = ['Dinheiro', 'Cartão de crédito', 'Cartão de débito', 'Pix', 'Vale-refeição', 'Vale-alimentação', 'Pago online', 'A combinar', 'multiplo', 'Conta do mês & "cia" 🎉'];
    const notas = formas.map((forma) => assinada(entrada({ forma })));
    const deGraca = assinada(entrada({ forma: 'A combinar', desconto: 1 }));
    expect(deGraca).toContain('<vNF>0.00</vNF>');
    expect(await validar(...notas, deGraca)).toEqual({ valido: true, erros: '' });
    // O esquema vê a descrição fora do lugar: é ele que segura a ordem.
    const trocada = assinada(entrada({ forma: 'Pago online' })).replace(/(<xPag>[^<]*<\/xPag>)(<vPag>[^<]*<\/vPag>)/, '$2$1');
    expect((await validar(trocada)).valido).toBe(false);
  }, 120000);

  // O grupo `dest` e o `infIntermed` são novos no nosso XML, e é justamente aí que o schema
  // paga por si: `dest` fica entre `emit` e `det`, `infIntermed` entre `pag` e `infAdic`, e
  // elemento fora de ordem é a rejeição 225 — a mesma que já nos custou um número de nota.
  it('nota de entrega a domicílio com destinatário, transportador e intermediador é válida', async () => {
    const xml = assinada(
      entrada({
        indPres: 4,
        dest: DESTINO,
        transportador: TRANSPORTADOR,
        intermediador: { cnpj: '12345678000195', idCadIntTran: 'MERCHANT-42' },
        frete: 6,
      }),
    );
    expect(await validar(xml)).toEqual({ valido: true, erros: '' });
    expect(xml).toContain('<indPres>4</indPres>');
    expect(xml).toContain('<indIntermed>1</indIntermed>');
  }, 120000);

  it('a taxa de entrega em vOutro (nota sem CPF, declarada presencial) é válida', async () => {
    const xml = assinada(entrada({ outras: 6 }));
    expect(await validar(xml)).toEqual({ valido: true, erros: '' });
    expect(xml).toContain('<vOutro>6.00</vOutro>');
  }, 120000);

  // Contingência off-line: `dhCont`/`xJust` são os ÚLTIMOS elementos do `ide`, depois do
  // `verProc`. Fora de ordem é a rejeição 225 — e aqui o schema pega antes da SEFAZ.
  it('a nota emitida em contingência off-line (tpEmis=9) é válida', async () => {
    // O 35º dígito da chave (índice 34) é o tpEmis: numa nota de contingência ele é 9, e o
    // builder recusa chave e `ide` em desacordo.
    const chaveCont = CHAVE.slice(0, 34) + '9' + CHAVE.slice(35);
    const xml = assinada(
      entrada({
        chave: chaveCont,
        contingencia: { dhCont: '2026-09-22T20:10:00-03:00', xJust: 'Sem resposta da SEFAZ no caixa' },
      }),
    );
    expect(await validar(xml)).toEqual({ valido: true, erros: '' });
    expect(xml).toContain('<tpEmis>9</tpEmis>');
    expect(xml).toContain('<xJust>Sem resposta da SEFAZ no caixa</xJust></ide>');
  }, 120000);

  // A VENDA REAL: cartão (grupo card), bebida com ST (ICMSSN500 + CFOP 5405), prato da casa
  // (5101) e as informações adicionais do RJ (FECP em infAdFisco + rodapé do PROCON). É aqui que
  // a ORDEM dos grupos novos é provada — elemento fora de ordem é a rejeição 225.
  it('venda real no RJ — cartão, bebida com ST, prato da casa e FECP — é válida', async () => {
    const xml = assinada(
      entrada(
        {
          forma: 'credito',
          itens: [
            { codigo: 'P1', descricao: 'Hamburguer da casa', ncm: '00000000', cfop: '5101', origem: '0', csosn: '102', unidadeTrib: 'UN', quantidade: 1, precoUnitario: 32 },
            { codigo: 'B1', descricao: 'Refrigerante lata', ncm: '22021000', cfop: '5405', origem: '0', csosn: '500', unidadeTrib: 'UN', quantidade: 2, precoUnitario: 7 },
          ],
        },
        { ...CONFIG, infoFisco: 'FECP: nao incidente nesta operacao (Lei 8.405/19).' },
      ),
    );
    expect(await validar(xml)).toEqual({ valido: true, erros: '' });
    expect(xml).toContain('<card><tpIntegra>2</tpIntegra></card>');
    expect(xml).toContain('<ICMSSN500>');
    expect(xml).toContain('<infAdFisco>');
  }, 120000);

  // Taxa de serviço como LINHA da nota — no Simples tributada (CSOSN 102), no regime normal
  // não tributada (CST 41, dentro do grupo ICMS40). As duas precisam passar no schema.
  it('taxa de serviço como linha da nota — Simples (CSOSN 102) e regime normal (CST 41) — é válida', async () => {
    const prato = { codigo: 'P1', descricao: 'Prato executivo', ncm: '00000000', cfop: '5101', origem: '0', csosn: '102', unidadeTrib: 'UN', quantidade: 2, precoUnitario: 30 };
    const simples = linhaTaxaServico({ pct: 10, itens: [prato], modo: 'item_tributado', crt: 1 })!;
    const xmlSimples = assinada(
      entrada({ itens: [prato, simples] }, { ...CONFIG, infoFisco: 'FECP: nao incidente.' }),
    );
    expect(await validar(xmlSimples)).toEqual({ valido: true, erros: '' });
    expect(xmlSimples).toContain('<xProd>Taxa de servico 10%</xProd>');

    const normal = linhaTaxaServico({ pct: 10, itens: [prato], modo: 'item_nao_tributado', crt: 3, uf: 'RJ' })!;
    const xmlNormal = assinada(entrada({ itens: [{ ...prato, cstIcms: '40' }, normal] }, { ...CONFIG, crt: 3 }));
    expect(await validar(xmlNormal)).toEqual({ valido: true, erros: '' });
    expect(xmlNormal).toContain('<ICMS40><orig>0</orig><CST>41</CST></ICMS40>');
  }, 120000);

  // Lei 12.741: `vTotTrib` é o PRIMEIRO filho do <imposto> (M02) e o ÚLTIMO do <ICMSTot> (W16a),
  // e o total é a SOMA dos itens (rejeição 685). Fora de ordem é 225 — o schema pega antes.
  it('com o valor aproximado dos tributos (Lei 12.741) — por item e no total — é válida', async () => {
    const inp = entrada({
      desconto: 3,
      itens: [
        { codigo: 'A', descricao: 'X-Salada', ncm: '21069090', cfop: '5102', origem: '0', csosn: '102', unidadeTrib: 'UN', quantidade: 2, precoUnitario: 25.9 },
        { codigo: 'B', descricao: 'Refrigerante lata', ncm: '22021000', cfop: '5405', origem: '0', csosn: '500', unidadeTrib: 'UN', quantidade: 1, precoUnitario: 7 },
      ],
      ibpt: {
        fonte: 'IBPT/empresometro.com.br', chave: 'C44399', versao: '26.2.B',
        aliquotas: {
          '21069090': { nacionalFederal: 13.45, importadosFederal: 36.08, estadual: 20, municipal: 0 },
          '22021000': { nacionalFederal: 17.05, importadosFederal: 20.1, estadual: 18, municipal: 0 },
        },
      },
    });
    const xml = assinada(inp);
    expect(await validar(xml)).toEqual({ valido: true, erros: '' });
    const itens = [...xml.matchAll(/<imposto><vTotTrib>([\d.]+)<\/vTotTrib><ICMS>/g)].map((m) => Number(m[1]));
    expect(itens).toHaveLength(2);
    const total = Number(/<vNF>[\d.]+<\/vNF><vTotTrib>([\d.]+)<\/vTotTrib><\/ICMSTot>/.exec(xml)![1]);
    expect(Math.round(total * 100)).toBe(itens.reduce((s, v) => s + Math.round(v * 100), 0));
    expect(xml).toMatch(
      /<infCpl>Trib aprox R\$ [\d,]+ Federal e R\$ [\d,]+ Estadual \(Lei 12\.741\/12\)\. Fonte: IBPT\/empresometro\.com\.br C44399 \| /,
    );
    // Sem tabela vigente, nada disso sai — e o resto da nota é o mesmo.
    const semTabela = assinada({ ...inp, ibpt: null });
    expect(semTabela).not.toContain('vTotTrib');
    expect(semTabela).not.toContain('Trib aprox');
    expect(await validar(semTabela)).toEqual({ valido: true, erros: '' });
  }, 120000);

  // IBS/CBS da loja do Simples (CRT 1, sem o regime regular — NT 2026.005, tabela 2.3): `cAtivSN` no prod, o `IBSCBS` com o
  // `gTribSN` depois do COFINS, o `vItem` depois do imposto e, no total, o `IBSCBSTot` com o `gTribSN` e o `vNFTot`.
  it('com o IBS e a CBS do Simples (gTribSN), frete e desconto rateados — é válida e o total é a soma dos itens', async () => {
    const inp = entrada({
      indPres: 4,
      dest: DESTINO,
      transportador: TRANSPORTADOR,
      frete: 7.5,
      desconto: 3,
      itens: [
        { codigo: 'A', descricao: 'X-Salada', ncm: '21069090', cfop: '5102', origem: '0', csosn: '102', unidadeTrib: 'UN', quantidade: 2, precoUnitario: 25.9, cClassTrib: '200047' },
        { codigo: 'B', descricao: 'Cerveja long neck', ncm: '22030000', cfop: '5405', origem: '0', csosn: '500', unidadeTrib: 'UN', quantidade: 1, precoUnitario: 12, cClassTrib: '000001' },
      ],
      ibscbsSimples: { cAtivSN: '01', pIBSSN: '0.0068', pCBSSN: '0.6132' },
    });
    const xml = assinada(inp);
    expect(await validar(xml)).toEqual({ valido: true, erros: '' });
    expect(xml).toContain('<indTot>1</indTot><cAtivSN>01</cAtivSN></prod>');
    expect(xml).toContain('<IBSCBS><CST>200</CST><cClassTrib>200047</cClassTrib><gTribSN>');
    expect(xml).toContain('<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gTribSN>');
    expect(xml).not.toContain('gIBSCBS');
    expect(xml).not.toContain('tpRegimeIBSCBS');
    const soma = (re: RegExp) => [...xml.matchAll(re)].reduce((s, m) => s + Math.round(Number(m[1]) * 100), 0);
    const ibsItens = soma(/<gIBSSN><pIBSSN>[\d.]+<\/pIBSSN><vIBSSN>([\d.]+)<\/vIBSSN>/g);
    const cbsItens = soma(/<gCBSSN><pCBSSN>[\d.]+<\/pCBSSN><vCBSSN>([\d.]+)<\/vCBSSN>/g);
    const tot = /<IBSCBSTot><vBCIBSCBS>0\.00<\/vBCIBSCBS><gTribSN><vIBSSN>([\d.]+)<\/vIBSSN><vCBSSN>([\d.]+)<\/vCBSSN><\/gTribSN><\/IBSCBSTot><vNFTot>([\d.]+)<\/vNFTot><\/total>/.exec(xml)!;
    expect(Math.round(Number(tot[1]) * 100)).toBe(ibsItens);
    expect(Math.round(Number(tot[2]) * 100)).toBe(cbsItens);
    // O vNFTot é a soma dos vItem e é o próprio vNF (no Simples o tributo está dentro do preço).
    const vNF = /<vNF>([\d.]+)<\/vNF>/.exec(xml)![1];
    expect(tot[3]).toBe(vNF);
    expect(soma(/<\/imposto><vItem>([\d.]+)<\/vItem><\/det>/g)).toBe(Math.round(Number(vNF) * 100));
  }, 120000);

  it('MEI (CRT 4) e regime normal (CRT 3) não levam o grupo, nem com os percentuais na entrada', async () => {
    for (const crt of [4, 3]) {
      const xml = assinada(
        entrada(
          { itens: [{ codigo: 'A', descricao: 'X-Salada', ncm: '21069090', cfop: '5102', origem: '0', csosn: '102', cstIcms: '41', unidadeTrib: 'UN', quantidade: 1, precoUnitario: 10, cClassTrib: '200047' }], ibscbsSimples: { cAtivSN: '01', pIBSSN: '0.0068', pCBSSN: '0.6132' } },
          { ...CONFIG, crt },
        ),
      );
      expect(xml).not.toContain('IBSCBS');
      expect(xml).not.toContain('cAtivSN');
      expect(xml).not.toContain('vNFTot');
    }
  }, 120000);

  it('a nota de HOMOLOGAÇÃO (com a frase obrigatória no 1º item) é válida', async () => {
    const xml = assinada(entrada({}, { ...CONFIG, ambiente: '2' }));
    expect(xml).toContain('NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL');
    expect(await validar(xml)).toEqual({ valido: true, erros: '' });
  }, 120000);

  it('sem CEP o schema reprova exatamente como a SEFAZ reprovou (rejeição 225 em `cPais`)', async () => {
    // Prova que o teste PEGA o defeito real: com o CEP removido à força do XML pronto, o
    // validador dá a mesma mensagem que a SEFAZ deu na nota nº 1 da série 51.
    const semCep = assinada(entrada()).replace(/<CEP>\d{8}<\/CEP>/, '');
    const r = await validar(semCep);
    expect(r.valido).toBe(false);
    expect(r.erros).toContain("'{http://www.portalfiscal.inf.br/nfe}cPais': This element is not expected.");
    expect(r.erros).toContain('Expected is ( {http://www.portalfiscal.inf.br/nfe}CEP )');
  }, 120000);
});
