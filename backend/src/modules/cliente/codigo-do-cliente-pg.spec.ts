import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { HttpException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ClienteService } from './cliente.service';
import { juntarNaGravacao } from '../../common/juntar-na-gravacao';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { CODIGO_NAO_VALE, CODIGO_NA_CONVERSA, MUITOS_CODIGOS, TEXTO_DO_PEDIDO, pedeOCodigoDeEntrada, textoDoCodigoDeEntrada } from './codigo-de-entrada';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SEGUNDA RODADA DA AVALIAÇÃO DE SEGURANÇA (16/11/2026).
//
// B-02 — o código do cliente (WhatsApp): a tentativa era lida, comparada e só depois gravada (dez palpites em paralelo
// num código de cinco, o contador terminando em 1), e cada pedido de código apagava o anterior e zerava as tentativas,
// sem intervalo por telefone. Aqui com o serviço e o Postgres de verdade, os pedidos disparados AO MESMO TEMPO.
//
// B-03 — a exportação de clientes: o nome é o cliente quem escreve no cardápio; "=1+1" saía como fórmula no CSV e na
// "planilha" (uma página HTML com extensão .xls).

const sha = (codigo: string) => createHash('sha256').update(codigo).digest('hex');
const frases = (rs: PromiseSettledResult<unknown>[]) => rs.map((r) => (r.status === 'fulfilled' ? 'ok' : String((r.reason as Error)?.message)));
const quantas = (lista: string[], frase: string) => lista.filter((f) => f === frase).length;

/** O texto escrito nas páginas de um PDF do pdfkit (letra padrão: o texto sai em hexadecimal, dentro de um trecho comprimido). */
function textoDoPdf(pdf: Buffer): string {
  // Só o "\n" que o pdfkit escreve antes de "endstream": um "\r" ali é o último byte da página (ERR-2071).
  return [...pdf.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)]
    .map((m) => inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'))
    .flatMap((s) => [...s.matchAll(/<([0-9a-f]+)>/g)].map((h) => Buffer.from(h[1], 'hex').toString('latin1')))
    .join('');
}

/** O texto de um arquivo de dentro do .xlsx (um ZIP): lê o diretório central e descomprime a entrada. */
function arquivoDoXlsx(zip: Buffer, nome: string): string {
  const fim = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = zip.readUInt32LE(fim + 16);
  for (let i = 0; i < zip.readUInt16LE(fim + 10); i++) {
    const tamanhoComprimido = zip.readUInt32LE(p + 20);
    const tamanhoDoNome = zip.readUInt16LE(p + 28);
    const local = zip.readUInt32LE(p + 42);
    const este = zip.subarray(p + 46, p + 46 + tamanhoDoNome).toString('utf8');
    if (este === nome) {
      const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      return inflateRawSync(zip.subarray(inicio, inicio + tamanhoComprimido)).toString('utf8');
    }
    p += 46 + tamanhoDoNome + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
  }
  throw new Error(`o .xlsx não tem ${nome}`);
}

describe('exportação de clientes: o nome não vira fórmula (B-03)', () => {
  const svc = new ClienteService({} as any, {} as any, {} as any) as any;
  const linhas = svc.linhasExport([
    { nome: '=1+1', telefone: '21999990001', total_pedidos: 2, total_gasto: '51.00', ultimo_pedido_em: '2026-11-10T15:00:00Z', canais: ['proprio'] },
    { nome: '@SUM(A1:A9)', telefone: '21999990002', total_pedidos: 0, total_gasto: '0', canais: [] },
    { nome: '+55 da Maria', telefone: '21999990003', total_pedidos: 1, total_gasto: '10', canais: ['ifood', '99food'] },
    { nome: '-João; "o Zé"', telefone: '21999990004', total_pedidos: 1, total_gasto: '10', canais: [] },
    { nome: 'Ana <b>Lima</b> & cia', telefone: '21999990005', total_pedidos: 3, total_gasto: '90.5', canais: [] },
  ]);

  it('CSV: o nome que começa com = + - @ sai com o apóstrofo; o resto, como era', () => {
    const csv: string = svc.gerarCsv(linhas).toString('utf8');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const corpo = csv.slice(1).split('\r\n');
    expect(corpo[0]).toBe('Nome;Telefone;Pedidos;Último pedido;Ticket médio;Total gasto;Canais');
    expect(corpo[1].startsWith(`'=1+1;21999990001;2;`)).toBe(true);
    expect(corpo[2].startsWith(`'@SUM(A1:A9);21999990002;0;`)).toBe(true);
    expect(corpo[3].startsWith(`'+55 da Maria;21999990003;1;`)).toBe(true);
    expect(corpo[4].startsWith(`"'-João; ""o Zé""";21999990004;1;`)).toBe(true);
    expect(corpo[5].startsWith('Ana <b>Lima</b> & cia;21999990005;3;')).toBe(true);
    // nenhuma célula começa com um caractere que o Excel ou o LibreOffice tratam como fórmula
    for (const linha of corpo.slice(1).filter(Boolean)) {
      for (const celula of linha.split(';')) expect(celula.replace(/^"/, '')).not.toMatch(/^[=+\-@\t\r]/);
    }
  });

  it('Excel: sai um .xlsx de verdade, com o nome como TEXTO dentro da célula e os números como número', () => {
    const xlsx: Buffer = svc.gerarXlsx(linhas);
    expect(xlsx.subarray(0, 2).toString('latin1')).toBe('PK');
    const folha = arquivoDoXlsx(xlsx, 'xl/worksheets/sheet1.xml');
    // texto: `inlineStr` (o Excel não avalia); fórmula teria a marca <f>
    expect(folha).not.toContain('<f>');
    expect(folha).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>');
    expect(folha).toContain('<c r="A3" t="inlineStr"><is><t xml:space="preserve">@SUM(A1:A9)</t></is></c>');
    expect(folha).toContain('<t xml:space="preserve">Ana &lt;b&gt;Lima&lt;/b&gt; &amp; cia</t>');
    // o telefone é texto (não perde zero nem vira notação científica); pedidos, ticket e total são números
    expect(folha).toContain('<c r="B2" t="inlineStr"><is><t xml:space="preserve">21999990001</t></is></c>');
    expect(folha).toContain('<c r="C2"><v>2</v></c>');
    expect(folha).toContain('<c r="E2"><v>25.5</v></c>');
    expect(folha).toContain('<c r="F2"><v>51</v></c>');
  });

  it('a exportação "excel" devolve o arquivo .xlsx (e não mais a página HTML com extensão .xls)', async () => {
    const auditados: any[] = [];
    const s = new ClienteService({} as any, {} as any, { registrar: async (a: any) => auditados.push(a) } as any) as any;
    s.crmClientes = async () => [{ nome: '=1+1', telefone: '21999990001', total_pedidos: 1, total_gasto: '10', canais: [] }];
    const r = await s.exportar({ tenantId: 't', colaboradorId: 'c', categoria: 'presidente' }, { formato: 'excel' });
    expect(r.filename).toMatch(/^clientes-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(r.mime).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const arquivo = Buffer.from(r.base64, 'base64');
    expect(arquivo.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(arquivo.toString('latin1')).not.toContain('<html');
    const csv = await s.exportar({ tenantId: 't', colaboradorId: 'c', categoria: 'presidente' }, { formato: 'csv', busca: ' 21999990001 ', canal: 'ifood' });
    expect(Buffer.from(csv.base64, 'base64').toString('utf8')).toContain(`'=1+1;21999990001;1;`);
    expect(auditados.map((a) => a.acao)).toEqual(['clientes.exportar', 'clientes.exportar']);
    // a trilha diz os filtros e SE houve busca, nunca o que foi digitado (pode ser o nome ou o telefone de alguém)
    expect(auditados.map((a) => a.detalhe.filtros.comBusca)).toEqual([false, true]);
    expect(auditados[1].detalhe.filtros).toMatchObject({ canal: 'ifood' });
    expect(JSON.stringify(auditados)).not.toContain('21999990001');
  });

  // ERR-1829: `import PDFDocument from 'pdfkit'` compilava e virava `undefined` — o PDF da base respondia erro.
  it('a exportação "pdf" devolve um PDF de verdade, com todos os clientes, também quando passa de uma página', async () => {
    const s = new ClienteService({} as any, {} as any, { registrar: async () => undefined } as any) as any;
    s.crmClientes = async () =>
      Array.from({ length: 120 }, (_, i) => ({ nome: `Cliente ${i + 1}`, telefone: `2199999${1000 + i}`, total_pedidos: 2, total_gasto: '51', canais: ['cardapio'] }));
    const r = await s.exportar({ tenantId: 't', colaboradorId: 'c', categoria: 'presidente' }, { formato: 'pdf' });
    expect(r.filename).toMatch(/^clientes-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(r.mime).toBe('application/pdf');
    const pdf = Buffer.from(r.base64, 'base64');
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
    const texto = textoDoPdf(pdf);
    expect(texto).toContain('Base de clientes');
    expect(texto).toContain('120 cliente(s)');
    for (const i of [1, 60, 120]) expect(texto).toContain(`Cliente ${i}  ·  2199999${999 + i}  ·  2 ped.`);
  });

  it('depois das 21h, o nome do arquivo, o "Exportado em" e o último pedido saem no dia da loja (a nuvem está em UTC)', async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'],
      now: new Date('2026-12-20T00:30:00Z'), // 21h30 de 19/12 em São Paulo
    });
    try {
      const s = new ClienteService({} as any, {} as any, { registrar: async () => undefined } as any) as any;
      s.crmClientes = async () => [{ nome: 'Ana', telefone: '21999990001', total_pedidos: 1, total_gasto: '10', canais: [], ultimo_pedido_em: '2026-12-19T01:00:00Z' }];
      const quem = { tenantId: 't', colaboradorId: 'c', categoria: 'presidente' };
      const pdf = await s.exportar(quem, { formato: 'pdf' });
      expect(pdf.filename).toBe('clientes-2026-12-19.pdf');
      const texto = textoDoPdf(Buffer.from(pdf.base64, 'base64'));
      expect(texto).toContain('Exportado em 19/12/2026, 21:30:00');
      expect(texto).toContain('18/12/2026'); // o pedido das 22h de 18/12
      const csv = await s.exportar(quem, { formato: 'csv' });
      expect(Buffer.from(csv.base64, 'base64').toString('utf8')).toContain('18/12/2026');
    } finally {
      jest.useRealTimers();
    }
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('codigo-do-cliente-pg.spec: sem TEST_PG_URL — a parte com Postgres foi PULADA');

jest.setTimeout(60_000);

descrever('código do cliente: o teto vale com pedidos em paralelo (B-02, Postgres real)', () => {
  let pool: Pool;
  let svc: ClienteService;
  const T = randomUUID();
  const TOKEN = `teste-codigo-${randomUUID()}`;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const segredoAntes = process.env.CLIENTE_TOKEN_SECRET;
  let seq = 0;
  const telefoneNovo = () => `2197000${String(1000 + seq++)}`;
  /** Um código conhecido já gravado para o telefone (o de verdade vai por WhatsApp). */
  const comCodigo = async (tel: string, codigo: string, o: { haSeg?: number } = {}) =>
    q(
      `insert into cliente_otp (tenant_id, telefone, codigo_hash, expira_em, criado_em)
       values ($1, $2, $3, now() + interval '5 minutes', now() - make_interval(secs => $4))`,
      [T, tel, sha(codigo), o.haSeg ?? 0],
    );
  const otps = (tel: string) => q(`select codigo_hash, tentativas from cliente_otp where tenant_id = $1 and telefone = $2`, [T, tel]);

  beforeAll(async () => {
    if (!process.env.JWT_SECRET && !segredoAntes) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    pool = new Pool({ connectionString: URL_PG, max: 20 });
    // sem webhook configurado: o código é gerado e não é enviado (o serviço só avisa no log)
    svc = new ClienteService(drizzle(pool, { schema }) as any, {} as any, { registrar: async () => {} } as any);
    await q(`insert into empresa (id, nome) values ($1,'teste código do cliente')`, [T]);
    await q(`insert into cardapio_config (tenant_id, token, ativo) values ($1,$2,true)`, [T, TOKEN]);
  });
  afterAll(async () => {
    if (segredoAntes === undefined) delete process.env.CLIENTE_TOKEN_SECRET;
    if (!pool) return;
    for (const tabela of ['cliente_otp', 'cliente_endereco', 'cliente', 'cardapio_config']) await q(`delete from ${tabela} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  it('dez palpites errados ao mesmo tempo: só cinco são comparados, e o contador termina em 5', async () => {
    const tel = telefoneNovo();
    await comCodigo(tel, '123456');
    // as dez gravações do contador saem JUNTAS (sem isto, em fila, o contador antigo passava por sorte)
    const desfazer = juntarNaGravacao(pool, 'cliente_otp', 10);
    let r: string[];
    try {
      r = frases(await Promise.allSettled(Array.from({ length: 10 }, (_, i) => svc.confirmarOtp(TOKEN, { telefone: tel, codigo: `90000${i}`, nome: 'Ana' }))));
    } finally {
      desfazer();
    }
    expect(quantas(r, 'Código incorreto.')).toBe(5);
    expect(quantas(r, 'Muitas tentativas. Peça um novo código.')).toBe(5);
    expect((await otps(tel))[0].tentativas).toBe(5);
    // esgotadas as tentativas, nem o código certo entra
    await expect(svc.confirmarOtp(TOKEN, { telefone: tel, codigo: '123456', nome: 'Ana' })).rejects.toThrow('Muitas tentativas. Peça um novo código.');
    expect(await q(`select 1 from cliente where tenant_id = $1 and telefone = $2`, [T, tel])).toHaveLength(0);
  });

  it('o código certo duas vezes ao mesmo tempo cria UM cliente (a tabela não tem índice único por telefone)', async () => {
    const tel = telefoneNovo();
    await comCodigo(tel, '222222');
    const r = await Promise.allSettled([
      svc.confirmarOtp(TOKEN, { telefone: tel, codigo: '222222', nome: 'Bia' }),
      svc.confirmarOtp(TOKEN, { telefone: tel, codigo: '222222', nome: 'Bia' }),
    ]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(frases(r).filter((f) => f !== 'ok')).toEqual([CODIGO_NAO_VALE]);
    expect(await q(`select 1 from cliente where tenant_id = $1 and telefone = $2`, [T, tel])).toHaveLength(1);
    expect(await otps(tel)).toHaveLength(0);
  });

  it('código certo sem o nome de quem ainda não tem cadastro: pede o nome e o código segue valendo', async () => {
    const tel = telefoneNovo();
    await comCodigo(tel, '333333');
    await expect(svc.confirmarOtp(TOKEN, { telefone: tel, codigo: '333333' })).rejects.toThrow('Informe seu nome.');
    const r: any = await svc.confirmarOtp(TOKEN, { telefone: tel, codigo: '333333', nome: 'Caio' });
    expect(r.cliente).toMatchObject({ nome: 'Caio', telefone: tel });
    expect(r.clienteToken).toBeTruthy();
  });

  it('código vencido ou que não existe: "expirado", sem contar tentativa', async () => {
    const tel = telefoneNovo();
    await expect(svc.confirmarOtp(TOKEN, { telefone: tel, codigo: '123456', nome: 'Davi' })).rejects.toThrow(CODIGO_NAO_VALE);
    await comCodigo(tel, '444444');
    await q(`update cliente_otp set expira_em = now() - interval '1 second' where tenant_id = $1 and telefone = $2`, [T, tel]);
    await expect(svc.confirmarOtp(TOKEN, { telefone: tel, codigo: '444444', nome: 'Davi' })).rejects.toThrow(CODIGO_NAO_VALE);
    expect((await otps(tel))[0].tentativas).toBe(0);
  });

  it('pedir código de novo dentro do minuto não troca o código nem devolve as tentativas', async () => {
    const tel = telefoneNovo();
    await comCodigo(tel, '555555');
    await q(`update cliente_otp set tentativas = 5 where tenant_id = $1 and telefone = $2`, [T, tel]);
    const r: any = await svc.enviarOtp(TOKEN, tel);
    expect(r).toMatchObject({ ok: true, enviado: true });
    expect(await otps(tel)).toEqual([{ codigo_hash: sha('555555'), tentativas: 5 }]);
    // era o contorno: pedir outro código e ganhar mais cinco palpites
    await expect(svc.confirmarOtp(TOKEN, { telefone: tel, codigo: '555555', nome: 'Eva' })).rejects.toThrow('Muitas tentativas. Peça um novo código.');
  });

  it('depois de um minuto, o pedido gera um código novo; dois pedidos ao mesmo tempo gravam UM código', async () => {
    const tel = telefoneNovo();
    await comCodigo(tel, '666666', { haSeg: 120 });
    const r = await Promise.all([svc.enviarOtp(TOKEN, tel), svc.enviarOtp(TOKEN, tel)]);
    for (const x of r) expect(x.ok).toBe(true);
    const linhas = await otps(tel);
    expect(linhas).toHaveLength(1);
    expect(linhas[0].codigo_hash).not.toBe(sha('666666'));
    expect(linhas[0].tentativas).toBe(0);
  });

  it('no máximo cinco códigos novos por telefone a cada 15 minutos; o recusado não apaga o código que a pessoa tem', async () => {
    const tel = telefoneNovo();
    const envelhecer = () => q(`update cliente_otp set criado_em = now() - interval '2 minutes' where tenant_id = $1 and telefone = $2`, [T, tel]);
    for (let i = 0; i < 5; i++) {
      await envelhecer();
      await expect(svc.enviarOtp(TOKEN, tel)).resolves.toMatchObject({ ok: true });
    }
    await envelhecer();
    const [antes] = await otps(tel);
    const erro: any = await svc.enviarOtp(TOKEN, tel).catch((e) => e);
    expect(erro).toBeInstanceOf(HttpException);
    expect(erro.getStatus()).toBe(429);
    expect(erro.message).toBe('Muitos códigos pedidos para este número. Tente de novo em alguns minutos.');
    expect(await otps(tel)).toEqual([antes]);
    // outro telefone não é afetado
    await expect(svc.enviarOtp(TOKEN, telefoneNovo())).resolves.toMatchObject({ ok: true });
  });
});

describe('o pedido do código pela conversa: só o de "Minha conta" (ERR-2115)', () => {
  it('a mensagem do botão e a mesma coisa dita com as palavras do cliente', () => {
    for (const t of [
      TEXTO_DO_PEDIDO,
      'quero o codigo pra entrar na minha conta',
      'Não chegou o código da minha conta',
      'oi, não recebi o código para entrar no cardápio',
      'me manda o CÓDIGO pra entrar na conta de vocês',
    ])
      expect([t, pedeOCodigoDeEntrada(t)]).toEqual([t, true]);
  });

  it('o código da entrega, o da portaria, o cupom, o Pix e quem não pediu código nenhum seguem ao atendente', () => {
    for (const t of [
      '',
      null,
      'qual o código de entrega?',
      'o código para entrar no prédio é 1234',
      'o entregador pediu o código, está na minha conta?',
      'tem código de desconto na minha conta?',
      'manda o código do pix da minha conta',
      'recebi um código para entrar na minha conta e não pedi código nenhum',
      'não fui eu que pedi o código da minha conta',
      'quero ver os pedidos da minha conta',
      'código 4821',
      `${'oi '.repeat(60)}código da minha conta`,
    ])
      expect([t, pedeOCodigoDeEntrada(t)]).toEqual([t, false]);
  });

  it('a mensagem do código diz para que serve, e o nome da loja não muda o formato dela', () => {
    expect(textoDoCodigoDeEntrada('123456', 'Loja *Centro*\nSul')).toBe(
      'Seu código para entrar em *Minha conta*, no cardápio Loja Centro Sul:\n\n*123456*\n\nEle vale por 5 minutos. Volte à página do cardápio e digite o código lá.\n\nNão passe este código para ninguém, nem para a loja.',
    );
    // ERR-2188: a mensagem diz para qual telefone o código vale, com ou sem o 55 e o nono dígito que o WhatsApp tira.
    for (const wa of ['5521987654321', '552187654321', '21987654321'])
      expect([wa, textoDoCodigoDeEntrada('123456', 'Loja Exemplo', wa).includes('só para o telefone *(21) 98765-4321*')]).toEqual([wa, true]);
    expect(textoDoCodigoDeEntrada('123456', 'Loja Exemplo', '4915112345678')).not.toContain('só para o telefone');
    expect(textoDoCodigoDeEntrada('123456', null)).toContain('no cardápio da loja:');
  });
});

descrever('o código de entrada na loja da API oficial (ERR-2115, Postgres real)', () => {
  let pool: Pool;
  let svc: ClienteService;
  let zap: WhatsappCloudService;
  const T = randomUUID();
  const QR = randomUUID();
  const TOKEN = `teste-oficial-${randomUUID()}`;
  const TOKEN_QR = `teste-qr-${randomUUID()}`;
  const FONE = `ph-${randomUUID().slice(0, 12)}`;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const antes = { cliente: process.env.CLIENTE_TOKEN_SECRET, zap: process.env.WA_CLOUD_TOKEN, n8n: process.env.OTP_WEBHOOK_URL, fetch: globalThis.fetch };
  /** O que saiu à Meta, e o que ia ao n8n (o número antigo). */
  const naMeta: { para: string; texto: string }[] = [];
  const noN8n: any[] = [];
  let aMetaRecusa = false;
  let seq = 0;
  /** O número como a tela manda (com o nono dígito) e como o WhatsApp o entrega (com o 55 e, em muitos celulares, sem o nove). */
  const pessoa = () => {
    const fim = String(1000 + seq++);
    return { tel: `2197001${fim}`, wa: `55217001${fim}` };
  };
  const escreveu = (wa: string, horas: number, t = T) =>
    q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto, criado_em) values ($1,$2,'entrada','oi', now() - make_interval(mins => $3))`, [t, wa, Math.round(horas * 60)]);
  const conversa = (wa: string) => q(`select direcao, texto from whatsapp_mensagem where tenant_id = $1 and telefone = $2 order by criado_em, id`, [T, wa]);
  const codigos = (tel: string) => q(`select id from cliente_otp where tenant_id = $1 and telefone = $2`, [T, tel]);
  const doTexto = (texto: string) => /\*(\d{6})\*/.exec(texto)?.[1] ?? '';
  const chega = (wa: string, texto: string, id = `wamid.${randomUUID()}`) =>
    zap.processar({
      entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: FONE }, contacts: [{ wa_id: wa, profile: { name: 'Ana' } }], messages: [{ from: wa, id, type: 'text', text: { body: texto } }] } }] }],
    });

  beforeAll(async () => {
    process.env.CLIENTE_TOKEN_SECRET ??= `teste-${randomUUID()}`;
    process.env.WA_CLOUD_TOKEN = 'token-de-teste';
    process.env.OTP_WEBHOOK_URL = 'https://n8n.exemplo.com/webhook/regem';
    globalThis.fetch = (async (_url: any, init: any) => {
      const corpo = JSON.parse(String(init?.body ?? '{}'));
      if (corpo.type !== 'text') return new Response('{}', { status: 200 }); // o "digitando"
      if (aMetaRecusa) return new Response('{"error":{"code":131047}}', { status: 400 });
      naMeta.push({ para: corpo.to, texto: corpo.text.body });
      return new Response(JSON.stringify({ messages: [{ id: `wamid.saida.${randomUUID()}` }] }), { status: 200 });
    }) as any;
    pool = new Pool({ connectionString: URL_PG, max: 10 });
    const db = drizzle(pool, { schema }) as any;
    // As conversas são só da nuvem: o banco do CI é o de uma loja.
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(join(__dirname, '../../../../database/migrations/215_whatsapp_mensagem.sql'), 'utf8'))));
    zap = new WhatsappCloudService(db);
    svc = new ClienteService(db, {} as any, { registrar: async () => {} } as any, undefined, undefined, undefined, zap);
    (svc as any).dispararWebhook = async (_url: string, corpo: any) => (noN8n.push(corpo), true);
    await q(`insert into empresa (id, nome) values ($1,'teste código oficial'), ($2,'teste código por QR')`, [T, QR]);
    // O robô desligado: o código não depende dele.
    await q(
      `insert into cardapio_config (tenant_id, token, ativo, provedor, wa_cloud_phone_id, wa_cloud_numero, nome_publico, robo_ativo)
       values ($1,$2,true,'cloud',$3,'+55 21 5555-0100','Loja Exemplo',false), ($4,$5,true,'evolution',null,null,'Loja por QR',false)`,
      [T, TOKEN, FONE, QR, TOKEN_QR],
    );
  });
  beforeEach(() => {
    naMeta.length = 0;
    noN8n.length = 0;
    aMetaRecusa = false;
  });
  afterAll(async () => {
    globalThis.fetch = antes.fetch;
    for (const [k, v] of [['CLIENTE_TOKEN_SECRET', antes.cliente], ['WA_CLOUD_TOKEN', antes.zap], ['OTP_WEBHOOK_URL', antes.n8n]] as const)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    if (!pool) return;
    for (const tabela of ['whatsapp_mensagem', 'atendimento_chamado', 'cliente_otp', 'cliente', 'cardapio_config'])
      await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [[T, QR]]).catch(() => {});
    await q(`delete from empresa where id = any($1::uuid[])`, [[T, QR]]).catch(() => {});
    await pool.end();
  });

  it('quem escreveu para a loja nas últimas 24 h recebe na conversa, pelo número oficial, e o código abre a conta', async () => {
    const { tel, wa } = pessoa();
    await escreveu(wa, 23);
    const r = await svc.enviarOtp(TOKEN, tel);
    expect(r).toMatchObject({ ok: true, enviado: true });
    expect(naMeta).toEqual([{ para: wa, texto: textoDoCodigoDeEntrada(doTexto(naMeta[0].texto), 'Loja Exemplo', wa) }]);
    expect(noN8n).toEqual([]);
    // a equipe e o atendente leem a conversa: ela diz que o código foi, sem o número
    expect(await conversa(wa)).toEqual([{ direcao: 'entrada', texto: 'oi' }, { direcao: 'saida', texto: CODIGO_NA_CONVERSA }]);
    const entrou: any = await svc.confirmarOtp(TOKEN, { telefone: tel, codigo: doTexto(naMeta[0].texto), nome: 'Ana' });
    expect(entrou.cliente).toMatchObject({ nome: 'Ana', telefone: tel });
  });

  it('quem não escreveu nas últimas 24 h não recebe nada, e a tela ganha o link com o pedido escrito — nunca "enviado"', async () => {
    const { tel, wa } = pessoa();
    await escreveu(wa, 24.1);
    for (const numero of [tel, pessoa().tel]) {
      const r = await svc.enviarOtp(TOKEN, numero);
      expect(r).toEqual({ ok: true, enviado: false, pelaConversa: { url: `https://wa.me/552155550100?text=${encodeURIComponent(TEXTO_DO_PEDIDO)}` } });
      expect(await codigos(numero)).toHaveLength(0);
    }
    expect(naMeta).toEqual([]);
    expect(noN8n).toEqual([]);
  });

  it('a Meta recusou: a tela não diz que foi, e o código que não saiu não segura o próximo pedido', async () => {
    const { tel, wa } = pessoa();
    await escreveu(wa, 1);
    aMetaRecusa = true;
    expect(await svc.enviarOtp(TOKEN, tel)).toMatchObject({ enviado: false, pelaConversa: { url: expect.stringContaining('wa.me/') } });
    expect(await codigos(tel)).toHaveLength(0);
    aMetaRecusa = false;
    expect(await svc.enviarOtp(TOKEN, tel)).toMatchObject({ enviado: true });
    expect(naMeta).toHaveLength(1);
  });

  it('o pedido pela conversa: o código volta na resposta com o robô desligado, não vira caso, e abre a conta do número com o nono dígito', async () => {
    const { tel, wa } = pessoa();
    await chega(wa, TEXTO_DO_PEDIDO);
    expect(naMeta.map((m) => m.para)).toEqual([wa]);
    const primeiro = doTexto(naMeta[0].texto);
    // Pediu de novo no mesmo minuto (o de antes pode não ter chegado): vai outro, e só o último vale.
    await chega(wa, 'não chegou o código da minha conta');
    const segundo = doTexto(naMeta[1].texto);
    expect(await codigos(tel)).toHaveLength(1);
    if (primeiro !== segundo) await expect(svc.confirmarOtp(TOKEN, { telefone: tel, codigo: primeiro, nome: 'Bia' })).rejects.toThrow('Código incorreto.');
    // A tela, com o código recém-mandado: não troca o que já foi.
    expect(await svc.enviarOtp(TOKEN, tel)).toMatchObject({ enviado: true });
    expect(naMeta).toHaveLength(2);
    const entrou: any = await svc.confirmarOtp(TOKEN, { telefone: tel, codigo: segundo, nome: 'Bia' });
    expect(entrou.cliente).toMatchObject({ nome: 'Bia', telefone: tel });
    expect((await conversa(wa)).filter((m) => m.direcao === 'saida').map((m) => m.texto)).toEqual([CODIGO_NA_CONVERSA, CODIGO_NA_CONVERSA]);
    expect(await q(`select 1 from atendimento_chamado where tenant_id = $1`, [T])).toHaveLength(0);
  });

  it('a mesma mensagem entregue duas vezes pela Meta manda um código só', async () => {
    const { wa } = pessoa();
    const id = `wamid.${randomUUID()}`;
    await chega(wa, TEXTO_DO_PEDIDO, id);
    await chega(wa, TEXTO_DO_PEDIDO, id);
    expect(naMeta).toHaveLength(1);
  });

  it('a mensagem que só parece com o pedido não gera código', async () => {
    const { tel, wa } = pessoa();
    await chega(wa, 'qual o código de entrega do meu pedido?');
    expect(naMeta.filter((m) => doTexto(m.texto))).toHaveLength(0);
    expect(await codigos(tel)).toHaveLength(0);
  });

  it('o código mandado a um número não abre a conta de outro', async () => {
    const [a, b] = [pessoa(), pessoa()];
    await chega(a.wa, TEXTO_DO_PEDIDO);
    await expect(svc.confirmarOtp(TOKEN, { telefone: b.tel, codigo: doTexto(naMeta[0].texto), nome: 'Caio' })).rejects.toThrow(CODIGO_NAO_VALE);
  });

  it('o sexto pedido pela conversa em 15 minutos não gera código', async () => {
    const { tel, wa } = pessoa();
    for (let i = 0; i < 6; i++) await chega(wa, TEXTO_DO_PEDIDO);
    expect(naMeta.filter((m) => doTexto(m.texto))).toHaveLength(5);
    expect(naMeta[5]).toEqual({ para: wa, texto: MUITOS_CODIGOS });
    expect(await codigos(tel)).toHaveLength(1);
  });

  it('nada da loja da API oficial vai ao n8n; a loja por QR Code segue como sempre', async () => {
    expect(await svc.enviarEventoWebhook(T, { evento: 'rastreio', telefone: '21970019999' })).toBe(false);
    expect(await svc.testarWebhook(T)).toMatchObject({ configurado: false, msg: expect.stringContaining('API oficial') });
    expect(noN8n).toEqual([]);
    const { tel } = pessoa();
    const r: any = await svc.enviarOtp(TOKEN_QR, tel);
    expect(r).toMatchObject({ ok: true, enviado: true });
    expect(r.pelaConversa).toBeUndefined();
    expect(noN8n).toEqual([{ evento: 'otp', telefone: tel, telefoneWhatsapp: `55${tel}`, codigo: expect.stringMatching(/^\d{6}$/), loja: 'Loja por QR', tenantId: QR }]);
    expect(await svc.enviarEventoWebhook(QR, { evento: 'rastreio', telefone: tel })).toBe(true);
    expect(naMeta).toEqual([]);
  });
});
