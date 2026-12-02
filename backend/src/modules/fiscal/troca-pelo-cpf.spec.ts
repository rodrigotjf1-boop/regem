import { randomBytes } from 'node:crypto';
import * as forge from 'node-forge';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { FiscalService } from './fiscal.service';
import { salvarCertificado } from './credencial';
import { documentoDoDestinatario } from './troca-da-nota';

/* eslint-disable @typescript-eslint/no-explicit-any */

jest.mock('./sefaz/soap', () => ({
  ...jest.requireActual('./sefaz/soap'),
  chamarSefaz: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { chamarSefaz, SefazInalcancavel } = require('./sefaz/soap');

// C14/E4, P1c — A TROCA DA NOTA PARA PÔR O CPF (CPF-3 do `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em
// 01/12/2026), contra o Postgres, com o fiscal de verdade e a SEFAZ simulada: a nota autorizada sem o CPF é cancelada (evento
// 110111) e a venda ganha a nota nova COM o CPF — só depois de a SEFAZ registrar o cancelamento. Recusado, sem resposta ou fora
// do prazo: a nota de antes continua, e nenhuma nova sai.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('troca-pelo-cpf.spec: sem TEST_PG_URL — PULADO');

const CNPJ = '12345678000195';
const SENHA = 'Senha-Do-Certificado-9!';
const CPF = '52998224725';

function pfxDeTeste(): Buffer {
  const k = forge.pki.rsa.generateKeyPair(1024);
  const c = forge.pki.createCertificate();
  c.publicKey = k.publicKey;
  c.serialNumber = '12fa9d';
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 60 * 86_400_000);
  c.setSubject([{ name: 'commonName', value: `BAR DE TESTE LTDA:${CNPJ}` }]);
  c.setIssuer([{ name: 'commonName', value: 'AC DE TESTE' }]);
  c.sign(k.privateKey, forge.md.sha256.create());
  return Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], SENHA, { algorithm: '3des' })).getBytes(), 'binary');
}

const autorizada = (chave: string) =>
  '<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>' +
  '<nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4">' +
  '<retEnviNFe versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><tpAmb>2</tpAmb>' +
  '<verAplic>SVRS</verAplic><cStat>104</cStat><xMotivo>Lote processado</xMotivo><cUF>33</cUF>' +
  `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SVRS</verAplic><chNFe>${chave}</chNFe>` +
  '<dhRecbto>2026-12-02T19:00:00-03:00</dhRecbto><nProt>333260002547395</nProt>' +
  '<digVal>abc=</digVal><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>' +
  '</retEnviNFe></nfeResultMsg></soap:Body></soap:Envelope>';

const doEvento = (cStat: string, xMotivo: string, chave: string) =>
  '<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>' +
  '<nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/RecepcaoEvento4">' +
  `<retEnvEvento versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe"><idLote>1</idLote>` +
  `<tpAmb>2</tpAmb><verAplic>SVRS</verAplic><cOrgao>33</cOrgao><cStat>128</cStat>` +
  `<xMotivo>Lote de Evento Processado</xMotivo>` +
  `<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><verAplic>SVRS</verAplic><cOrgao>33</cOrgao>` +
  `<cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><chNFe>${chave}</chNFe>` +
  `<tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento>` +
  `<dhRegEvento>2026-12-02T19:10:05-03:00</dhRegEvento>` +
  `${cStat === '135' ? '<nProt>333260009911224</nProt>' : ''}` +
  `</infEvento></retEvento></retEnvEvento>` +
  '</nfeResultMsg></soap:Body></soap:Envelope>';

/** A SEFAZ simulada: a emissão autoriza; o cancelamento responde o que o teste pedir. */
function sefaz(cancelamento: 'registra' | 'recusa' | 'cala' = 'registra') {
  chamarSefaz.mockReset();
  chamarSefaz.mockImplementation(async (p: any) => {
    const xml = String(p?.corpoXml ?? '');
    if (p?.servico === 'RecepcaoEvento4') {
      const chave = xml.match(/<chNFe>(\d{44})<\/chNFe>/)![1];
      if (cancelamento === 'cala') throw new SefazInalcancavel('timeout');
      return cancelamento === 'registra'
        ? doEvento('135', 'Evento registrado e vinculado a NF-e', chave)
        : doEvento('218', 'Rejeicao: NF-e ja esta cancelada na base de dados da SEFAZ', chave);
    }
    return autorizada(xml.match(/Id="NFe(\d{44})"/)![1]);
  });
}

descrever('a troca da nota para pôr o CPF (Postgres, SEFAZ simulada)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool) as any;
  const servico = new FiscalService(db, { registrar: async () => undefined } as any);
  const chaveOriginal = process.env.SEGREDOS_CHAVE;
  const edgeOriginal = process.env.EDGE_MODE;
  let tenant = '';
  let unidade = '';
  let produto = '';

  /** Uma venda fechada (sem pedido de canal) com a nota autorizada sem o CPF. */
  async function vendaComNota(): Promise<{ comanda: string; nota: any }> {
    const c = (await pool.query(`insert into comanda (tenant_id, unidade_id, status, forma) values ($1,$2,'fechada','dinheiro') returning id`, [tenant, unidade])).rows[0].id;
    await pool.query(
      `insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1,$2,$3,'Prato executivo',1,'32.90')`,
      [tenant, c, produto],
    );
    sefaz();
    const nota: any = await servico.emitir(tenant, null, c);
    expect(nota.status).toBe('autorizada');
    expect(documentoDoDestinatario(nota.xml)).toBeNull(); // saiu sem o CPF
    return { comanda: c, nota };
  }
  const notasDa = (comanda: string) =>
    pool.query('select id, numero, status, xml from nota_fiscal where comanda_id = $1 order by created_at', [comanda]).then((r) => r.rows);

  beforeAll(async () => {
    process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
    delete process.env.EDGE_MODE;
    tenant = (await pool.query(`insert into empresa (nome) values ('Teste troca da nota pelo CPF') returning id`)).rows[0].id;
    unidade = (await pool.query(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [tenant])).rows[0].id;
    produto = (
      await pool.query(
        `insert into produto (tenant_id, nome, ncm, cfop, csosn, origem, unidade_trib) values ($1,'Prato executivo','00000000','5101','102','0','UN') returning id`,
        [tenant],
      )
    ).rows[0].id;
    await pool.query(
      `insert into fiscal_config (tenant_id, unidade_id, ativo, ambiente, serie, serie_nuvem,
         cnpj, razao_social, ie, uf, codigo_uf, codigo_municipio, municipio, endereco, bairro, numero, cep,
         url_qrcode_homolog, url_chave_homolog)
       values ($1,null,true,'2',80,81,$2,'Bar de Teste LTDA','13047081','RJ',33,3304557,'Rio de Janeiro',
               'Rua A','Centro','100','21221240',
               'https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode','www.fazenda.rj.gov.br/nfce/consulta')`,
      [tenant, CNPJ],
    );
    await salvarCertificado(db, tenant, null, { pfxBase64: pfxDeTeste().toString('base64'), senha: SENHA });
  }, 60000);

  afterAll(async () => {
    if (chaveOriginal === undefined) delete process.env.SEGREDOS_CHAVE;
    else process.env.SEGREDOS_CHAVE = chaveOriginal;
    if (edgeOriginal === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeOriginal;
    if (tenant) await pool.query('delete from empresa where id = $1', [tenant]);
    await pool.end();
  }, 60000);

  it('a loja que emite e a que não emite', async () => {
    expect(await servico.emiteNotaNaLoja(tenant, unidade)).toBe(true);
    const outra = (await pool.query(`insert into empresa (nome) values ('Teste sem nota') returning id`)).rows[0].id;
    try {
      expect(await servico.emiteNotaNaLoja(outra, null)).toBe(false);
    } finally {
      await pool.query('delete from empresa where id = $1', [outra]);
    }
  }, 60000);

  it('dentro dos 30 minutos: cancela na SEFAZ e emite a nova COM o CPF; a nota que vale passa a ser a nova', async () => {
    const { comanda, nota } = await vendaComNota();
    expect(await servico.notaVigenteDaVenda(tenant, comanda)).toMatchObject({ id: nota.id, status: 'autorizada', documento: null });
    // o CPF chega à venda (no delivery, é o pedido; aqui, a venda do balcão) e a troca acontece
    await pool.query('update comanda set cpf = $2 where id = $1', [comanda, CPF]);
    const t: any = await servico.trocarNotaPeloCpf(tenant, null, comanda, nota.id);
    expect(t).toMatchObject({ situacao: 'trocada', cancelada: { numero: nota.numero }, nova: { status: 'autorizada' } });
    expect(t.nova.numero).not.toBe(nota.numero); // número novo — o cancelado nunca se reaproveita
    const [antiga, nova] = await notasDa(comanda);
    expect(antiga).toMatchObject({ id: nota.id, status: 'cancelada' });
    expect(nova).toMatchObject({ status: 'autorizada' });
    expect(documentoDoDestinatario(nova.xml)).toBe(CPF);
    expect(await servico.notaVigenteDaVenda(tenant, comanda)).toMatchObject({ id: nova.id, documento: CPF });
    // a ordem: o cancelamento foi à SEFAZ ANTES da nota nova
    const chamadas = chamarSefaz.mock.calls.map((c: any[]) => (c[0]?.servico === 'RecepcaoEvento4' ? 'cancelar' : 'emitir'));
    expect(chamadas).toEqual(['emitir', 'cancelar', 'emitir']);
  }, 60000);

  it('a SEFAZ recusa o cancelamento: a nota de antes continua e nenhuma nova sai', async () => {
    const { comanda, nota } = await vendaComNota();
    await pool.query('update comanda set cpf = $2 where id = $1', [comanda, CPF]);
    sefaz('recusa');
    const t: any = await servico.trocarNotaPeloCpf(tenant, null, comanda, nota.id);
    expect(t).toMatchObject({ situacao: 'nao_cancelou', semResposta: false });
    expect(await notasDa(comanda)).toEqual([expect.objectContaining({ id: nota.id, status: 'autorizada' })]);
  }, 60000);

  it('a SEFAZ não responde: "sem resposta" (a rotina confere depois) e nenhuma nova sai', async () => {
    const { comanda, nota } = await vendaComNota();
    sefaz('cala');
    const t: any = await servico.trocarNotaPeloCpf(tenant, null, comanda, nota.id);
    expect(t).toMatchObject({ situacao: 'nao_cancelou', semResposta: true });
    expect(await notasDa(comanda)).toEqual([expect.objectContaining({ id: nota.id, status: 'autorizada' })]);
  }, 60000);

  it('passou dos 30 minutos: nem vai à SEFAZ — a nota fica', async () => {
    const { comanda, nota } = await vendaComNota();
    await pool.query(`update nota_fiscal set emitida_em = now() - interval '40 minutes' where id = $1`, [nota.id]);
    sefaz();
    chamarSefaz.mockClear();
    const t: any = await servico.trocarNotaPeloCpf(tenant, null, comanda, nota.id);
    expect(t).toMatchObject({ situacao: 'nao_cancelou', semResposta: false });
    expect(t.motivo).toContain('30 minutos');
    expect(chamarSefaz).not.toHaveBeenCalled();
    expect(await notasDa(comanda)).toEqual([expect.objectContaining({ id: nota.id, status: 'autorizada' })]);
  }, 60000);
});
