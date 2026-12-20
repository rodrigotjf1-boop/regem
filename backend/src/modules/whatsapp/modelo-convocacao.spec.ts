import { PgDialect } from 'drizzle-orm/pg-core';
import { statusDaConvocacao } from '../convocacao/status-da-convocacao';
import {
  avisoDoFimDoPrazo,
  CORPO_DO_MODELO_CONVOCACAO,
  CORPO_DO_MODELO_CONVOCACAO_AVISO,
  EVENTO_LIDA,
  eventoEntregue,
  payloadsDaConvocacao,
  variaveisDaConvocacao,
  variaveisDoAvisoDaConvocacao,
  type TextoDaConvocacao,
} from '../convocacao/textos';
import { papelDoModelo } from './modelos-por-conta';
import { CATALOGO_UTILIDADE, componentesDoModelo, WhatsappCloudService } from './whatsapp-cloud.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS MODELOS DA CONVOCAÇÃO E O STATUS DA META (contratação, frente 3, fase 7): o `convocacao_turno` (o corpo do protótipo,
// A:143–147, com 7 variáveis; "Aceito", "Não aceito" e "Ver meus turnos") e o `convocacao_aviso` (o fim do prazo e o
// desmarcar fora das 24 h; só "Ver meus turnos") no catálogo de utilidade, nas regras da Meta (nem começa nem termina com
// variável, nunca duas coladas, exemplo sem quebra de linha); os botões na CRIAÇÃO e os componentes do ENVIO pela doc da Meta
// ("Send template messages": as respostas rápidas primeiro, pelo índice, depois o final da URL); o pedido à Meta pelo
// `garantirModeloUtilidade`; e o `statusDaConvocacao` (o "failed" marca o envio; o "delivered" e o "read" gravam uma vez, com o
// evento; o resto, o servidor da loja e o banco fora não fazem nada nem lançam). Banco falso — o caminho com Postgres de verdade
// está na `convocacao-pg.spec.ts`.

type Passo = any[];
function bancoFalso(selects: Passo[]) {
  const fila = [...selects];
  const inseridos: any[] = [];
  const consulta = () => {
    const p: any = Promise.resolve(fila.length ? fila.shift() : []);
    p.from = () => p;
    p.where = () => p;
    p.orderBy = () => p;
    p.limit = () => p;
    return p;
  };
  return {
    inseridos,
    select: () => ({ from: () => consulta() }),
    insert: () => ({
      values: (v: any) => {
        inseridos.push(v);
        const p: any = Promise.resolve();
        p.returning = () => Promise.resolve([{ id: `tpl-${inseridos.length}` }]);
        return p;
      },
    }),
  } as any;
}

function servico(db: any) {
  const svc = new WhatsappCloudService(db);
  (svc as any).logger = { log() {}, warn() {}, error() {}, debug() {} };
  return svc;
}

const CONVOCACAO = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b';
const CODIGO = 'Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0';
/** A convocação do protótipo (A:143–147). */
const CONV: TextoDaConvocacao = {
  loja: 'Burger da Praça · Centro',
  data: '2027-01-23',
  inicio: '19:00',
  fim: '03:00',
  pausaInicio: '21:00',
  pausaFim: '22:00',
  funcao: 'Atendente de salão',
  horaDiaCentavos: 5000,
  horaNoiteCentavos: null,
  diaUtil: '2027-01-21',
};
const variaveisDoCorpo = (corpo: string) => new Set(corpo.match(/\{\{\d+\}\}/g) ?? []).size;

describe('os modelos da convocação (convocacao_turno e convocacao_aviso)', () => {
  const envOriginal = process.env.APP_URL;
  beforeEach(() => {
    process.env.APP_URL = 'https://app.exemplo/';
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (envOriginal === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = envOriginal;
  });

  it('o catálogo: utilidade do número principal, o corpo do protótipo nas regras da Meta, os exemplos e os botões', () => {
    const svc = servico(bancoFalso([]));
    const turno = CATALOGO_UTILIDADE.find((x) => x.nome === 'convocacao_turno')!;
    const aviso = CATALOGO_UTILIDADE.find((x) => x.nome === 'convocacao_aviso')!;
    for (const [m, corpo] of [
      [turno, CORPO_DO_MODELO_CONVOCACAO],
      [aviso, CORPO_DO_MODELO_CONVOCACAO_AVISO],
    ] as const) {
      expect(m).toBeDefined();
      expect(m.evento).toBe(m.nome);
      expect(m.cabecalho).toBe('');
      expect(papelDoModelo({ nome: m.nome, categoria: 'UTILITY', evento: m.evento })).toBe('principal');
      expect(m.corpo).toBe(corpo);
      // as regras da Meta (não começa nem termina com variável, nunca duas coladas, numeradas sem pular) e o teto do corpo
      expect((svc as any).validarCorpoTemplate(m.corpo, 'corpo')).toBeNull();
      expect(m.corpo.length).toBeLessThanOrEqual(1024);
      // um exemplo por variável, sem quebra de linha, tabulação nem 5 espaços seguidos (a Meta recusa)
      expect(m.exemplo).toHaveLength(variaveisDoCorpo(m.corpo));
      for (const ex of m.exemplo ?? []) {
        expect(ex).not.toMatch(/[\n\t]| {5,}/);
        expect(ex.trim()).toBe(ex);
        expect(ex.length).toBeGreaterThan(0);
      }
      // o roteador dos avisos de pedido procura pelo evento: nenhum outro modelo usa o mesmo
      expect(CATALOGO_UTILIDADE.filter((x) => x.evento === m.evento)).toHaveLength(1);
    }
    expect(variaveisDoCorpo(turno.corpo)).toBe(7);
    expect(variaveisDoCorpo(aviso.corpo)).toBe(2);
    // os exemplos são o que o Regem manda de verdade (a mesma montagem do envio)
    expect(turno.exemplo).toEqual(variaveisDaConvocacao(CONV));
    expect(turno.exemplo).toEqual([
      'Burger da Praça · Centro',
      'sáb., 23/01/2027',
      '19h às 3h, com 1 h de intervalo (21h às 22h)',
      'atendente de salão',
      '50,00',
      '20% a mais',
      'qui., 21/01',
    ]);
    expect(aviso.exemplo).toEqual(variaveisDoAvisoDaConvocacao('Burger da Praça · Centro', avisoDoFimDoPrazo('2027-01-23')));
    expect(turno.botoes).toEqual([
      { tipo: 'quick_reply', texto: 'Aceito' },
      { tipo: 'quick_reply', texto: 'Não aceito' },
      { tipo: 'trabalhador', texto: 'Ver meus turnos' },
    ]);
    expect(aviso.botoes).toEqual([{ tipo: 'trabalhador', texto: 'Ver meus turnos' }]);
  });

  it('na criação: o "Aceito", o "Não aceito" e o link da página do trabalhador com o código no {{1}}; o aviso, só o link', () => {
    const svc = servico(bancoFalso([]));
    const turno = CATALOGO_UTILIDADE.find((x) => x.nome === 'convocacao_turno')!;
    const aviso = CATALOGO_UTILIDADE.find((x) => x.nome === 'convocacao_aviso')!;
    const link = { type: 'URL', text: 'Ver meus turnos', url: 'https://app.exemplo/t/{{1}}', example: ['https://app.exemplo/t/exemplo'] };
    expect((svc as any).montarBotoesTemplate(turno.botoes)).toEqual([
      { type: 'QUICK_REPLY', text: 'Aceito' },
      { type: 'QUICK_REPLY', text: 'Não aceito' },
      link,
    ]);
    expect((svc as any).montarBotoesTemplate(aviso.botoes)).toEqual([link]);
  });

  it('no envio: as 7 variáveis, as duas respostas com o id da convocação (índices 0 e 1) e o código no fim do link (índice 2)', () => {
    const { aceito, naoAceito } = payloadsDaConvocacao(CONVOCACAO);
    expect([aceito, naoAceito]).toEqual([`cv:${CONVOCACAO}:a`, `cv:${CONVOCACAO}:n`]);
    expect(componentesDoModelo(variaveisDaConvocacao(CONV), { payloads: [aceito, naoAceito], urlSufixo: CODIGO })).toEqual([
      { type: 'body', parameters: variaveisDaConvocacao(CONV).map((text) => ({ type: 'text', text })) },
      { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: aceito }] },
      { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: naoAceito }] },
      { type: 'button', sub_type: 'url', index: '2', parameters: [{ type: 'text', text: CODIGO }] },
    ]);
    // o aviso (sem respostas rápidas): o link é o botão 0
    const v = variaveisDoAvisoDaConvocacao('Burger da Praça · Centro', avisoDoFimDoPrazo('2027-01-23'));
    expect(componentesDoModelo(v, { payloads: [], urlSufixo: CODIGO })).toEqual([
      { type: 'body', parameters: v.map((text) => ({ type: 'text', text })) },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: CODIGO }] },
    ]);
  });

  it('"garantirModeloUtilidade": cria cada um do catálogo, com o corpo e os exemplos, e submete à Meta', async () => {
    for (const [nome, corpo, botoes] of [
      ['convocacao_turno', CORPO_DO_MODELO_CONVOCACAO, 3],
      ['convocacao_aviso', CORPO_DO_MODELO_CONVOCACAO_AVISO, 1],
    ] as const) {
      const db = bancoFalso([[], [{ nomePublico: 'Burger da Praça', cidade: 'Niterói' }], [{ nome: 'Empresa X' }]]);
      const svc = servico(db);
      const submetidos: string[] = [];
      (svc as any).submeterTemplate = async (_t: string, id: string) => void submetidos.push(id);
      expect(await svc.garantirModeloUtilidade('t-1', nome)).toBe('pendente');
      const m = CATALOGO_UTILIDADE.find((x) => x.nome === nome)!;
      expect(db.inseridos[0]).toMatchObject({
        nome,
        categoria: 'UTILITY',
        idioma: 'pt_BR',
        evento: nome,
        corpo,
        exemplo: m.exemplo,
        status: 'rascunho',
      });
      expect(db.inseridos[0].botoes).toHaveLength(botoes);
      expect(submetidos).toEqual(['tpl-1']);
    }
  });
});

describe('o status da Meta na convocação (statusDaConvocacao)', () => {
  const dialeto = new PgDialect();
  /** Um banco falso que anota cada instrução (o texto e os parâmetros) e devolve as linhas da fila, na ordem. */
  function bancoDoStatus(respostas: any[][] = [], falha?: Error) {
    const feitas: { sql: string; params: unknown[] }[] = [];
    const fila = [...respostas];
    const execute = async (q: any) => {
      if (falha) throw falha;
      const { sql, params } = dialeto.sqlToQuery(q);
      feitas.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      return { rows: fila.shift() ?? [] };
    };
    return { feitas, execute, transaction: async (fn: (tx: any) => Promise<unknown>) => fn({ execute }) };
  }
  const edgeAntes = process.env.EDGE_MODE;
  afterEach(() => {
    if (edgeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeAntes;
  });

  it('o "failed": marca o envio que estava "enviado" (a tela mostra o wa.me), numa instrução', async () => {
    const db = bancoDoStatus();
    await statusDaConvocacao(db, ' wamid.X ', 'failed');
    expect(db.feitas).toHaveLength(1);
    expect(db.feitas[0].sql).toBe(`update convocacao set envio = 'falhou' where wamid = $1 and envio = 'enviado'`);
    expect(db.feitas[0].params).toEqual(['wamid.X']);
  });

  it('o "delivered": a 1ª entrega grava a hora e o evento "Entregue no WhatsApp da Ana"; o "read" grava a leitura e o "Lida" uma vez', async () => {
    const gravada = [{ id: 'c-1', tenant_id: 't-1', colaborador_id: 'p-1' }];
    const entregue = bancoDoStatus([gravada, [{ nome: 'Ana Lima', sexo: 'F', ja_entregue: false, ja_lida: false }], [], []]);
    await statusDaConvocacao(entregue, 'wamid.A', 'delivered');
    expect(entregue.feitas.map((f) => f.sql.slice(0, 30))).toEqual([
      'update convocacao c set entreg',
      'select coalesce(nullif(btrim(d',
      'insert into convocacao_evento ',
    ]);
    expect(entregue.feitas[0].params).toEqual(['delivered', 'wamid.A', 'delivered']);
    expect(entregue.feitas[2].params).toEqual(['t-1', 'c-1', 'Entregue no WhatsApp da Ana']);
    expect(eventoEntregue('Ana Lima', 'F')).toBe('Entregue no WhatsApp da Ana');

    // o "read" depois do "delivered": só a leitura (o evento de entrega já existe)
    const lida = bancoDoStatus([gravada, [{ nome: 'Ana Lima', sexo: 'F', ja_entregue: true, ja_lida: false }], []]);
    await statusDaConvocacao(lida, 'wamid.A', 'read');
    expect(lida.feitas).toHaveLength(3);
    expect(lida.feitas[2].sql).toContain(`'lida'`);
    expect(lida.feitas[2].params).toEqual(['t-1', 'c-1', EVENTO_LIDA]);
    expect(EVENTO_LIDA).toBe('Lida');

    // o "read" que chega antes do "delivered" (ou sozinho): vale como entrega e leitura — os dois eventos
    const sozinho = bancoDoStatus([gravada, [{ nome: 'Igor Campos', sexo: 'M', ja_entregue: false, ja_lida: false }], [], []]);
    await statusDaConvocacao(sozinho, 'wamid.B', 'read');
    expect(sozinho.feitas.slice(2).map((f) => f.params[2])).toEqual(['Entregue no WhatsApp do Igor', 'Lida']);

    // o status repetido (a gravação condicional não devolve linha): nada mais
    const repetido = bancoDoStatus([[]]);
    await statusDaConvocacao(repetido, 'wamid.A', 'delivered');
    expect(repetido.feitas).toHaveLength(1);
  });

  it('o "sent", o status desconhecido, o id vazio e o servidor da loja não fazem nada; o banco fora não lança', async () => {
    for (const [wamid, status] of [
      ['wamid.A', 'sent'],
      ['wamid.A', 'deleted'],
      ['', 'failed'],
      ['   ', 'delivered'],
      [null, 'read'],
      [123, 'failed'],
    ] as const) {
      const db = bancoDoStatus();
      await statusDaConvocacao(db, wamid, status);
      expect(db.feitas).toEqual([]);
    }
    process.env.EDGE_MODE = 'true';
    const loja = bancoDoStatus();
    await statusDaConvocacao(loja, 'wamid.A', 'failed');
    expect(loja.feitas).toEqual([]);
    delete process.env.EDGE_MODE;

    const fora = bancoDoStatus([], Object.assign(new Error('relation "convocacao" does not exist'), { code: '42P01' }));
    await expect(statusDaConvocacao(fora, 'wamid.A', 'failed')).resolves.toBeUndefined();
    await expect(statusDaConvocacao(fora, 'wamid.A', 'read')).resolves.toBeUndefined();
  });
});
