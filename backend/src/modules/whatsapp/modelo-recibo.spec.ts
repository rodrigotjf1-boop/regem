import { PgDialect } from 'drizzle-orm/pg-core';
import { statusDoRecibo } from '../conta-do-dia/status-do-recibo';
import { BOTAO_DO_MODELO_RECIBO, BOTAO_DO_RECIBO, CORPO_DO_MODELO_RECIBO, variaveisDoRecibo } from '../conta-do-dia/textos-da-conta';
import { mandarAoTrabalhador } from '../convocacao/envio-ao-trabalhador';
import * as canal from '../convocacao/canal-do-trabalhador';
import { papelDoModelo } from './modelos-por-conta';
import { CATALOGO_UTILIDADE, componentesDoModelo, WhatsappCloudService } from './whatsapp-cloud.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RECIBO PELO WHATSAPP (contratação, frente 3, fase 8; protótipo C:262): o modelo `recibo_do_dia` no catálogo de utilidade, nas
// regras da Meta; o PDF com o botão de link dentro das 24 h (`enviarDocumentoComLink`: o corpo que sai, o recuo para documento
// quando a Meta recusa o cabeçalho, sem repetir quando ela não responde, e nunca na caixa de conversas); e o "failed" da Meta no
// recibo. A rede é falsa — o caminho com Postgres está na `conta-do-dia-pg.spec.ts`.

const CODIGO = 'Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0';
const PHONE_ID = '1093847566';
const em = (local: string) => new Date(`${local}:00-03:00`);

function servico() {
  const gravadas: any[] = [];
  const svc = new WhatsappCloudService({} as any);
  (svc as any).logger = { log() {}, warn() {}, error() {}, debug() {} };
  (svc as any).cfgDoEnvio = async () => ({ waCloudPhoneId: PHONE_ID });
  (svc as any).gravar = async (m: any) => void gravadas.push(m);
  return { svc, gravadas };
}

describe('o modelo recibo_do_dia', () => {
  const m = CATALOGO_UTILIDADE.find((x) => x.nome === 'recibo_do_dia')!;

  it('utilidade do número principal, o corpo nas regras da Meta, 4 variáveis com exemplo e o botão de link', () => {
    const { svc } = servico();
    expect(m).toMatchObject({ evento: 'recibo_do_dia', cabecalho: '', corpo: CORPO_DO_MODELO_RECIBO });
    expect(papelDoModelo({ nome: m.nome, categoria: 'UTILITY', evento: m.evento })).toBe('principal');
    expect((svc as any).validarCorpoTemplate(m.corpo, 'corpo')).toBeNull();
    expect(new Set(m.corpo.match(/\{\{\d+\}\}/g) ?? []).size).toBe(4);
    expect(m.exemplo).toEqual(['Burger da Praça · Centro', 'ter., 19/01', '515,60', 'às 10h30']);
    // os exemplos são o que o Regem manda de verdade (a mesma montagem do envio)
    expect(m.exemplo).toEqual(
      variaveisDoRecibo({
        loja: 'Burger da Praça · Centro', tipo: 'turno', data: '2027-01-19', liquidoCentavos: 51560, pagoEm: em('2027-01-20T10:30'),
        lancadoEm: em('2027-01-20T10:31'), fuso: 'America/Sao_Paulo',
      }),
    );
    expect(m.botoes).toEqual([{ tipo: 'trabalhador', texto: 'Ver e confirmar o recibo' }]);
    // o botão de link do modelo aceita 25 letras; o da mensagem livre, 20
    expect(BOTAO_DO_MODELO_RECIBO.length).toBeLessThanOrEqual(25);
    expect(BOTAO_DO_RECIBO).toBe('Confirmar o recibo');
    expect(BOTAO_DO_RECIBO.length).toBeLessThanOrEqual(20);
    expect(CATALOGO_UTILIDADE.filter((x) => x.evento === m.evento)).toHaveLength(1);
  });

  it('no envio: as 4 variáveis e o código no fim do link (o botão 0)', () => {
    expect(componentesDoModelo(m.exemplo!, { payloads: [], urlSufixo: CODIGO })).toEqual([
      { type: 'body', parameters: m.exemplo!.map((text) => ({ type: 'text', text })) },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: CODIGO }] },
    ]);
  });
});

describe('o PDF com o botão de link (enviarDocumentoComLink)', () => {
  const fetchAntes = global.fetch;
  const tokenAntes = process.env.WA_CLOUD_TOKEN;
  let pedidos: { url: string; init: any }[] = [];
  /** O que a Meta responde a cada `/messages`, na ordem (a mídia sobe sempre). */
  let respostas: Array<() => Promise<any>> = [];
  const ok = (id: string) => async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id }] }), text: async () => '' });
  const recusa = async () => ({ ok: false, status: 400, json: async () => ({}), text: async () => '{"error":{"code":131009}}' });
  beforeEach(() => {
    process.env.WA_CLOUD_TOKEN = 'teste';
    pedidos = [];
    global.fetch = (async (url: any, init: any) => {
      pedidos.push({ url: String(url), init });
      if (String(url).endsWith('/media')) return { ok: true, status: 200, json: async () => ({ id: '987' }), text: async () => '' };
      return respostas.shift()!();
    }) as any;
  });
  afterEach(() => {
    global.fetch = fetchAntes;
    if (tokenAntes === undefined) delete process.env.WA_CLOUD_TOKEN;
    else process.env.WA_CLOUD_TOKEN = tokenAntes;
  });
  const url = `https://app.teste/t/${CODIGO}`;
  const doc = { pdf: Buffer.from('%PDF-falso'), arquivo: 'recibo-19-01-2027.pdf', texto: 'Recibo do turno de ter., 19/01.', rotulo: 'Confirmar o recibo', url };
  const corpo = (i: number) => JSON.parse(pedidos[i].init.body);

  it('sobe o PDF e manda a mensagem com o documento e o botão; nunca grava na caixa de conversas (o endereço leva o código)', async () => {
    const { svc, gravadas } = servico();
    respostas = [ok('wamid.1')];
    expect(await svc.enviarDocumentoComLink('t-1', '5521999990001', doc)).toEqual({ ok: true, id: 'wamid.1' });
    expect(pedidos.map((p) => p.url.split('/').slice(-2).join('/'))).toEqual([`${PHONE_ID}/media`, `${PHONE_ID}/messages`]);
    expect(pedidos[0].init.body.get('type')).toBe('application/pdf');
    expect(corpo(1)).toEqual({
      messaging_product: 'whatsapp',
      to: '5521999990001',
      type: 'interactive',
      interactive: {
        type: 'cta_url',
        header: { type: 'document', document: { id: '987', filename: 'recibo-19-01-2027.pdf' } },
        body: { text: 'Recibo do turno de ter., 19/01.' },
        action: { name: 'cta_url', parameters: { display_text: 'Confirmar o recibo', url } },
      },
    });
    expect(gravadas).toEqual([]);
  });

  it('a Meta RECUSA o cabeçalho: o mesmo PDF vai como documento, com o texto e o endereço inteiro na legenda', async () => {
    const { svc, gravadas } = servico();
    respostas = [recusa, ok('wamid.2')];
    expect(await svc.enviarDocumentoComLink('t-1', '5521999990001', { ...doc, texto: 'x'.repeat(2000) })).toEqual({ ok: true, id: 'wamid.2' });
    const d = corpo(2);
    expect(d).toMatchObject({ type: 'document', document: { id: '987', filename: 'recibo-19-01-2027.pdf' } });
    expect(d.document.caption.length).toBeLessThanOrEqual(1024);
    expect(d.document.caption.endsWith(`\n${url}`)).toBe(true);
    expect(gravadas).toEqual([]);
  });

  it('a Meta NÃO RESPONDE: não repete (pode ter saído — V142); o PDF vazio e o número vazio são recusados antes da rede', async () => {
    const { svc } = servico();
    respostas = [() => Promise.reject(new Error('timeout')), ok('nunca')];
    await expect(svc.enviarDocumentoComLink('t-1', '5521999990001', doc)).rejects.toThrow('sem resposta');
    expect(pedidos).toHaveLength(2);
    pedidos = [];
    await expect(svc.enviarDocumentoComLink('t-1', '5521999990001', { ...doc, pdf: Buffer.alloc(0) })).rejects.toThrow('vazio');
    await expect(svc.enviarDocumentoComLink('t-1', '', doc)).rejects.toThrow('inválido');
    expect(pedidos).toEqual([]);
  });

  it('o envio ao trabalhador com documento: dentro das 24 h usa o PDF com o botão, e não o texto solto', async () => {
    jest.spyOn(canal, 'equipeNaConversa').mockResolvedValue(false);
    jest.spyOn(canal, 'conversaNaJanela').mockResolvedValue('5521999990001');
    const chamadas: any[] = [];
    const cloud: any = {
      enviarDocumentoComLink: async (...a: any[]) => (chamadas.push(a), { id: 'wamid.3' }),
      enviarInterno: async () => {
        throw new Error('não era para mandar texto');
      },
    };
    const r = await mandarAoTrabalhador(
      {}, cloud, 't-1', { tipo: 'cloud', modelo: null },
      { telefone: '(21) 99999-0001', texto: doc.texto, documento: { pdf: doc.pdf, arquivo: doc.arquivo, rotulo: doc.rotulo, url }, modelo: { nome: 'recibo_do_dia', variaveis: [], payloads: [], urlSufixo: CODIGO }, partes: [{ texto: doc.texto }] },
      { warn: () => undefined },
    );
    jest.restoreAllMocks();
    expect(r).toEqual({ resultado: 'enviado', porque: null, wamid: 'wamid.3', waMe: null });
    expect(chamadas).toEqual([['t-1', '5521999990001', doc]]);
  });
});

describe('o status da Meta no recibo (statusDoRecibo)', () => {
  const dialeto = new PgDialect();
  function banco(falha?: Error) {
    const feitas: { sql: string; params: unknown[] }[] = [];
    return {
      feitas,
      execute: async (q: any) => {
        if (falha) throw falha;
        const { sql, params } = dialeto.sqlToQuery(q);
        feitas.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
        return { rows: [] };
      },
    };
  }
  const edgeAntes = process.env.EDGE_MODE;
  afterEach(() => {
    if (edgeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeAntes;
  });

  it('o "failed" marca o que estava "enviado" e põe o evento na mesma instrução', async () => {
    const db = banco();
    await statusDoRecibo(db, ' wamid.X ', 'failed');
    expect(db.feitas).toHaveLength(1);
    expect(db.feitas[0].sql).toContain(`set recibo_envio = 'falhou' where recibo_wamid = $1 and recibo_envio = 'enviado' returning tenant_id, conta_id`);
    expect(db.feitas[0].sql).toContain('insert into conta_do_dia_evento');
    expect(db.feitas[0].params).toEqual(['wamid.X', 'O recibo não saiu pelo WhatsApp da loja: o WhatsApp da loja não respondeu']);
  });

  it('o resto, o id vazio, o servidor da loja e o banco sem a tabela não fazem nada nem lançam', async () => {
    for (const [w, s] of [['wamid.A', 'delivered'], ['wamid.A', 'read'], ['wamid.A', 'sent'], ['', 'failed'], [null, 'failed'], [123, 'failed']] as const) {
      const db = banco();
      await statusDoRecibo(db, w, s);
      expect(db.feitas).toEqual([]);
    }
    process.env.EDGE_MODE = 'true';
    const loja = banco();
    await statusDoRecibo(loja, 'wamid.A', 'failed');
    expect(loja.feitas).toEqual([]);
    delete process.env.EDGE_MODE;
    await expect(statusDoRecibo(banco(Object.assign(new Error('x'), { code: '42P01' })), 'wamid.A', 'failed')).resolves.toBeUndefined();
  });
});
