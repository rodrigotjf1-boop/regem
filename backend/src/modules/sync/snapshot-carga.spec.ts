import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { Client } from 'pg';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CARGA DO SNAPSHOT do servidor da loja (`restaurarSnapshot` do edge/sync-daemon.mjs) — auditoria do Edge, 02/12/2026:
//  • EDGE-R1-33: o "ã" partido entre dois blocos do gunzip virava dois U+FFFD e a restauração gravava o nome trocado;
//  • EDGE-R1-32: os cursores depois da carga vinham da maior linha do banco LOCAL — o de envio caía na linha que só existia na
//    loja (e o envio, que pega só o que vem depois do cursor, nunca a mandava), o de recebimento passava de mudança da nuvem.
// `edge/snapshot-carga.mjs` é o MESMO código que o daemon usa, avaliado aqui como texto (ESM puro, sem import).
function carregar(arquivo: string): Record<string, any> {
  const fonte = readFileSync(join(__dirname, '..', '..', '..', 'edge', arquivo), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((x) => x[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}
const m = carregar('snapshot-carga.mjs');
const daemon = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8');

describe('EDGE-R1-33 — o NDJSON do snapshot é decodificado aos poucos', () => {
  const ndjson = [
    JSON.stringify({ __t: 'cliente' }),
    JSON.stringify({ id: 'a', nome: 'João da Conceição — pão' }),
    JSON.stringify({ id: 'b', nome: '🍔 ação' }),
    JSON.stringify({ __fim: true }),
  ].join('\n');
  // O arquivo como a nuvem manda: gzip. O que o daemon lê são os blocos que o gunzip solta.
  const bytes = gunzipSync(gzipSync(Buffer.from(ndjson, 'utf8')));

  it('em QUALQUER ponto de corte entre dois blocos (inclusive no meio do "ã" e do emoji), as linhas saem iguais', () => {
    for (let corte = 1; corte < bytes.length; corte++) {
      const leitor = m.criarLeitorDeLinhas();
      const linhas = [...leitor.empurrar(bytes.subarray(0, corte)), ...leitor.empurrar(bytes.subarray(corte)), ...leitor.fim()];
      expect([corte, linhas]).toEqual([corte, ndjson.split('\n')]);
    }
  });

  it('um byte por bloco, e a última linha sem quebra no fim', () => {
    const leitor = m.criarLeitorDeLinhas();
    const linhas: string[] = [];
    for (const b of bytes) linhas.push(...leitor.empurrar(Uint8Array.of(b)));
    linhas.push(...leitor.fim());
    expect(linhas.map((l) => JSON.parse(l))[1].nome).toBe('João da Conceição — pão');
    expect(linhas).toHaveLength(4);
  });

  it('antes: cada bloco virava texto sozinho e o "ã" partido virava U+FFFD (o que a auditoria viu)', () => {
    const i = bytes.indexOf(Buffer.from('ã', 'utf8')) + 1; // no meio do "ã"
    expect(bytes.subarray(0, i).toString('utf8') + bytes.subarray(i).toString('utf8')).toContain('�');
  });

  it('byte que não é UTF-8 de verdade lança (a carga volta inteira), nunca grava texto trocado', () => {
    const leitor = m.criarLeitorDeLinhas();
    expect(() => {
      leitor.empurrar(Buffer.from('{"nome":"ab', 'utf8'));
      leitor.empurrar(Uint8Array.of(0xff, 0x22, 0x7d, 0x0a));
    }).toThrow();
  });

  it('o daemon lê o snapshot por este leitor (e não converte mais bloco a bloco)', () => {
    expect(daemon).toMatch(/const leitor = criarLeitorDeLinhas\(\);/);
    expect(daemon).toMatch(/for await \(const chunk of gunzip\) \{\s*for \(const linha of leitor\.empurrar\(chunk\)\) await aplicar\(linha\);\s*\}/);
    expect(daemon).toMatch(/for \(const linha of leitor\.fim\(\)\) await aplicar\(linha\);/);
    expect(daemon).not.toMatch(/chunk\.toString\('utf8'\)/);
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('snapshot-carga.spec: sem TEST_PG_URL — a parte com Postgres foi PULADA');
jest.setTimeout(60_000);

descrever('EDGE-R1-32 — os cursores depois da carga (Postgres)', () => {
  // Uma conexão só: a tabela das marcas é temporária (da sessão), como na carga do daemon.
  const c = new Client({ connectionString: URL_PG, application_name: 'snapshot-carga-spec' });
  const esquema = `snap_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const tabela = `"${esquema}"."movimento_estoque"`;
  const id = () => randomUUID();
  const em = (iso: string) => new Date(iso).toISOString();

  beforeAll(async () => {
    await c.connect();
    await c.query(`create schema "${esquema}"`);
    await c.query(`create table ${tabela} (id uuid primary key, created_at timestamptz, nota text)`);
  });
  afterAll(async () => {
    await c.query(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    await c.end();
  });

  /** Uma carga: as linhas do snapshot entram e são marcadas (como o `flush` do daemon); as só da loja entram sem marca. */
  async function carga(doSnapshot: any[], soDaLoja: any[]) {
    await c.query(`truncate ${tabela}`);
    await c.query('begin');
    await c.query(m.SQL_MARCAS_DO_SNAPSHOT);
    for (const l of [...doSnapshot, ...soDaLoja])
      await c.query(`insert into ${tabela} (id, created_at, nota) values ($1, $2, $3)`, [l.id, l.created_at, l.nota]);
    await c.query(m.SQL_MARCAR_LOTE, m.paramsDoLote('movimento_estoque', doSnapshot, 'created_at'));
    await c.query('commit');
    const sqlEnvio: string = m.sqlCursorDoEnvio(tabela, '"created_at"');
    const sqlReceb: string = m.sqlCursorDoRecebimento(tabela);
    const envio: any = (await c.query(sqlEnvio, ['movimento_estoque'])).rows[0] ?? null;
    const receb: any = (await c.query(sqlReceb, ['movimento_estoque'])).rows[0] ?? null;
    return { envio, receb };
  }
  /** O que o envio do daemon pegaria a partir do cursor: o MESMO keyset do push (`(cursor > ts) or (= ts and id > id)`). */
  async function oQueSobe(cursor: { kc: string; id: string } | null) {
    const ts = cursor?.kc ?? '1970-01-01T00:00:00Z';
    const cid = cursor?.id ?? '00000000-0000-0000-0000-000000000000';
    const r = await c.query(
      `select id::text from ${tabela} where (created_at > $1::timestamptz or (created_at = $1::timestamptz and id > $2)) order by created_at, id`,
      [ts, cid],
    );
    return r.rows.map((x: any) => x.id);
  }

  it('a entrada de estoque SÓ DA LOJA (sem venda, sem pedido) nunca fica atrás do cursor de envio — o caso da auditoria', async () => {
    const s1 = { id: id(), created_at: em('2026-12-01T10:00:00Z'), nota: 'nuvem' };
    const s2 = { id: id(), created_at: em('2026-12-01T12:00:00Z'), nota: 'nuvem' };
    const loja = { id: id(), created_at: em('2026-12-01T11:00:00Z'), nota: 'só da loja' }; // entre as duas da nuvem
    const { envio, receb } = await carga([s1, s2], [loja]);
    expect(envio).toEqual({ kc: expect.any(String), id: s1.id }); // a maior DO SNAPSHOT antes da primeira só da loja
    expect(await oQueSobe(envio)).toEqual([loja.id, s2.id]); // a da loja sobe (a s2 sobe de novo: idempotente)
    expect(receb.id).toBe(s2.id); // o recebimento pelo ponto que a nuvem confirmou
    // Antes: a marca-d'água do banco LOCAL (a maior linha da tabela) — com a da loja como a maior, o envio a pulava.
    const novaDaLoja = { id: id(), created_at: em('2026-12-01T13:00:00Z'), nota: 'só da loja' };
    await c.query(`insert into ${tabela} (id, created_at, nota) values ($1, $2, $3)`, [novaDaLoja.id, novaDaLoja.created_at, novaDaLoja.nota]);
    const antes = (await c.query(`select created_at::text as kc, id::text as id from ${tabela} order by created_at desc, id desc limit 1`)).rows[0];
    expect(await oQueSobe(antes)).not.toContain(novaDaLoja.id);
  });

  it('a linha só da loja com a hora ATRASADA (relógio da loja atrás da nuvem): o cursor de envio fica antes dela', async () => {
    const s1 = { id: id(), created_at: em('2026-12-01T10:00:00Z'), nota: 'nuvem' };
    const s2 = { id: id(), created_at: em('2026-12-01T12:00:00Z'), nota: 'nuvem' };
    const loja = { id: id(), created_at: em('2026-12-01T09:00:00Z'), nota: 'só da loja' }; // antes de tudo
    const { envio } = await carga([s1, s2], [loja]);
    expect(envio).toBeNull(); // nenhum cursor seguro: o envio começa do começo e manda a da loja
    expect(await oQueSobe(envio)).toContain(loja.id);
  });

  it('sem linha só da loja: o envio fica na maior do snapshot (nada a reenviar) e o recebimento também', async () => {
    const s1 = { id: id(), created_at: em('2026-12-01T10:00:00Z'), nota: 'nuvem' };
    const s2 = { id: id(), created_at: em('2026-12-01T12:00:00.123456Z'), nota: 'nuvem' };
    const { envio, receb } = await carga([s1, s2], []);
    expect(envio.id).toBe(s2.id);
    expect(await oQueSobe(envio)).toEqual([]);
    expect(receb.id).toBe(s2.id);
  });

  it('a mudança da NUVEM depois do snapshot não fica atrás do cursor de recebimento, mesmo com uma linha local mais nova', async () => {
    const s1 = { id: id(), created_at: em('2026-12-01T10:00:00Z'), nota: 'nuvem' };
    const loja = { id: id(), created_at: em('2026-12-01T15:00:00Z'), nota: 'só da loja' };
    const { receb } = await carga([s1], [loja]);
    // A nuvem mudou uma linha às 12h (depois do snapshot, antes da linha local das 15h): o recebimento a pega (> cursor).
    const antesDaMudanca = (await c.query('select $1::timestamptz < $2::timestamptz as v', [receb.kc, '2026-12-01T12:00:00Z'])).rows[0].v;
    expect(antesDaMudanca).toBe(true);
    expect(receb.id).toBe(s1.id);
  });

  it('o mesmo id repetido no lote não derruba a carga (V135) e fica com o maior cursor', async () => {
    const s1 = { id: id(), created_at: em('2026-12-01T10:00:00Z'), nota: 'nuvem' };
    await c.query(`truncate ${tabela}`);
    await c.query('begin');
    await c.query(m.SQL_MARCAS_DO_SNAPSHOT);
    await c.query(`insert into ${tabela} (id, created_at, nota) values ($1, $2, $3)`, [s1.id, s1.created_at, s1.nota]);
    await c.query(m.SQL_MARCAR_LOTE, m.paramsDoLote('movimento_estoque', [s1, { ...s1, created_at: em('2026-12-01T10:30:00Z') }], 'created_at'));
    await c.query('commit');
    const marca = (await c.query('select kc from _snapshot_linhas where tb = $1 and id = $2', ['movimento_estoque', s1.id])).rows;
    expect(marca).toHaveLength(1);
    expect(new Date(marca[0].kc).toISOString()).toBe('2026-12-01T10:30:00.000Z');
  });

  it('o daemon posiciona os cursores por estas consultas — o envio só nas tabelas que estavam vazias antes da carga', () => {
    expect(daemon).toMatch(/await client\.query\(SQL_MARCAS_DO_SNAPSHOT\);/);
    expect(daemon).toMatch(/await client\.query\(SQL_MARCAR_LOTE, paramsDoLote\(tabelaAtual, buf, CURSOR_DO_RECEBIMENTO\.get\(tabelaAtual\)\)\);/);
    expect(daemon).toMatch(/sqlCursorDoRecebimento\(q\(tb\)\)/);
    expect(daemon).toMatch(/if \(vaziasAntes\.has\(tb\) && colunaDoEnvio\)/);
    expect(daemon).toMatch(/sqlCursorDoEnvio\(q\(tb\), q\(colunaDoEnvio\)\)/);
    // A marca-d'água do banco local não posiciona mais cursor nenhum.
    expect(daemon).not.toMatch(/if \(fresco\) await setState\(`push_\$\{tb\}`/);
  });
});
