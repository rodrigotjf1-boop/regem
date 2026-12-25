import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { edgeAtivo, servidorDaLojaParadoHa } from './edge-ativo';

// F2: edgeAtivo é a fonte única de "a loja tem edge vivo agora?". Testa o contrato
// observável (true/false pela existência de heartbeat na janela) + a guarda EDGE_MODE
// e a passagem da unidade à query (correlação por loja). DB falso.
function fakeDb(rows: any[], capturar?: (q: any) => void) {
  return {
    execute: async (q: any) => {
      capturar?.(q);
      return { rows };
    },
  };
}

describe('edgeAtivo — F2 (por unidade)', () => {
  const ORIG = process.env.EDGE_MODE;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = ORIG;
  });

  it('true quando existe heartbeat na janela', async () => {
    delete process.env.EDGE_MODE;
    expect(await edgeAtivo(fakeDb([{ ok: 1 }]) as any, 't1')).toBe(true);
  });

  it('false quando não há heartbeat', async () => {
    delete process.env.EDGE_MODE;
    expect(await edgeAtivo(fakeDb([]) as any, 't1')).toBe(false);
  });

  it('false no próprio edge (EDGE_MODE=true) sem nem consultar', async () => {
    process.env.EDGE_MODE = 'true';
    let consultou = false;
    const db = fakeDb([{ ok: 1 }], () => (consultou = true));
    expect(await edgeAtivo(db as any, 't1', 'u1')).toBe(false);
    expect(consultou).toBe(false);
  });

  it('false sem tenant', async () => {
    delete process.env.EDGE_MODE;
    expect(await edgeAtivo(fakeDb([{ ok: 1 }]) as any, '')).toBe(false);
  });

  // Achata a sql`` do drizzle recursivamente (chunks aninhados: o filtro por unidade é
  // uma sql`` embutida, então precisa recursar p/ ver o texto "unidade_id").
  function achatar(q: any): string {
    if (!q) return '';
    if (typeof q === 'string') return q;
    if (Array.isArray(q.value)) return q.value.join('');
    if (Array.isArray(q.queryChunks)) return q.queryChunks.map(achatar).join(' ');
    return '';
  }

  it('COM unidadeId a query correlaciona por unidade (unidade_id no SQL)', async () => {
    delete process.env.EDGE_MODE;
    let q: any;
    await edgeAtivo(fakeDb([], (x) => (q = x)) as any, 't1', 'u1');
    expect(achatar(q)).toContain('unidade_id');
  });

  it('SEM unidadeId a query NÃO filtra por unidade (tenant-wide)', async () => {
    delete process.env.EDGE_MODE;
    let q: any;
    await edgeAtivo(fakeDb([], (x) => (q = x)) as any, 't1');
    expect(achatar(q)).not.toContain('unidade_id');
  });
});

// A regra inteira é a consulta: os casos com servidor parado estão em `totem/totem-antes-de-cobrar-pg.spec.ts`, no Postgres.
describe('servidorDaLojaParadoHa', () => {
  const ORIG = process.env.EDGE_MODE;
  beforeEach(() => {
    delete process.env.EDGE_MODE;
  });
  afterEach(() => {
    if (ORIG === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = ORIG;
  });

  it('no próprio servidor da loja, e sem empresa, nem consulta', async () => {
    let consultas = 0;
    const db = fakeDb([{ minutos: 12, recebendo: false }], () => consultas++) as any;
    expect(await servidorDaLojaParadoHa(db, '', 'u1')).toBeNull();
    process.env.EDGE_MODE = 'true';
    expect(await servidorDaLojaParadoHa(db, 't1', 'u1')).toBeNull();
    expect(consultas).toBe(0);
  });

  // A regra lê o motivo que o programa da loja manda: "push…" ou "envio adiado…" = a falha é do envio, e o recebimento daquele
  // ciclo já tinha rodado. Mudou a ordem ou o começo do texto lá, muda aqui.
  it('o programa da loja recebe antes de enviar, e a falha do envio começa com o texto que a regra lê', () => {
    const daemon = readFileSync(join(__dirname, '../../edge/sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');
    const ciclo = daemon.slice(daemon.indexOf('async function ciclo()'), daemon.indexOf('// Hora/dia locais no fuso do Brasil'));
    const [recebe, envia] = [ciclo.indexOf('p = await pull();'), ciclo.indexOf('u = await push();')];
    expect(recebe).toBeGreaterThan(0);
    expect(envia).toBeGreaterThan(recebe);
    expect(ciclo).toContain('erro = e.message;');
    expect(ciclo).toContain('throw new Error(`envio adiado ${adiamentosSeguidos} ciclos seguidos');
    expect(daemon).toContain('new Error(`push HTTP ${res.status}');
    expect(daemon).toContain('new Error(`push: o cursor de ');
    expect(daemon).toContain('new Error(`pull HTTP ${res.status}');
  });
});
