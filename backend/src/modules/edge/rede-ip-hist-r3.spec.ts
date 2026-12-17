import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { RedeLocalService } from './rede-local.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R3-13 (auditoria do Edge R3, PDF 6062b7b7): o servidor medido em 192.168.1.40 e depois em 192.168.1.73 mostrava o IP anterior
// e 12h05 UTC como a hora da troca. Reiniciada a API (memória vazia) e cancelada SÓ a 1ª consulta a `rede_ip_hist`, o `lerEstado`
// engolia o erro e devolvia `null` ("nunca teve"), o `historicoDoIp` recomeçava e a API GRAVAVA `anterior` e `desde` nulos — a medição
// saudável 5 min depois devolvia os mesmos nulos. Agora a consulta que FALHOU não é "nunca teve": sem histórico na memória, a medição
// não substitui o guardado e a próxima lê de novo.
//
// A rede do Windows simulada (a rota padrão e as placas — o resto do `rede-local.ts` é o de verdade) e o `sync_state` num schema só
// deste teste (Postgres de verdade; nenhuma outra spec o enxerga — ERR-990). A prova no código antigo roda este arquivo contra o
// `rede-local.service.ts` de antes.

jest.mock('./rede-local', () => {
  const real = jest.requireActual('./rede-local');
  const ip = () => (globalThis as any).__ipDoServidorR3 as string;
  return {
    ...real,
    lerRotaPadrao: async () => ({ gateway: '192.168.1.1', ip: ip() }),
    interfacesIPv4: () => [{ nome: 'Ethernet', ip: ip(), mac: '3c:52:82:4a:19:7e', prefixo: 24 }],
  };
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('rede-ip-hist-r3.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('EDGE-R3-13 — a leitura do histórico do IP que falha não apaga o IP anterior nem a hora da troca', () => {
  const SCHEMA = `teste_rede_r3_${process.pid}_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA}`, max: 3 });
  const db: any = drizzle(pool);
  const antes = { EDGE_MODE: process.env.EDGE_MODE, EDGE_UNIDADE_ID: process.env.EDGE_UNIDADE_ID };

  /** O banco do processo da API: cancela a PRÓXIMA leitura do `rede_ip_hist` (57014), o resto passa. */
  let cancelarALeitura = false;
  const leiturasCanceladas: string[] = [];
  const banco = {
    execute: async (q: any) => {
      let texto = '';
      try {
        texto = JSON.stringify(q?.queryChunks ?? q);
      } catch {
        texto = String(q);
      }
      if (cancelarALeitura && texto.includes('rede_ip_hist') && /select valor/i.test(texto)) {
        cancelarALeitura = false;
        leiturasCanceladas.push(texto);
        const e: any = new Error('canceling statement due to user request');
        e.code = '57014';
        throw e;
      }
      return db.execute(q);
    },
  };
  /** Um processo da API que acabou de subir (memória vazia), com o IP que o Windows dá agora. */
  const apiNova = () => {
    const s: any = new RedeLocalService(banco as any);
    s.log = { warn: () => undefined, log: () => undefined, error: () => undefined };
    return s as RedeLocalService;
  };
  const guardado = async (chave: string) => {
    const r = await pool.query(`select valor from sync_state where chave = $1`, [chave]);
    return r.rows[0]?.valor ? JSON.parse(r.rows[0].valor) : null;
  };
  const em = (iso: string) => new Date(iso);

  beforeAll(async () => {
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(`create table sync_state (chave text primary key, valor text)`);
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    delete (globalThis as any).__ipDoServidorR3;
    await pool.query(apagarEsquemaDeTeste(SCHEMA));
    await pool.end();
  });
  beforeEach(async () => {
    process.env.EDGE_MODE = 'true';
    delete process.env.EDGE_UNIDADE_ID;
    cancelarALeitura = false;
    leiturasCanceladas.length = 0;
    await pool.query(`delete from sync_state`);
  });

  /** A instalação simulada do auditor: medida em .40 e depois em .73 (a troca às 12h05 UTC). */
  async function trocaDeIpVista() {
    const api = apiNova();
    (globalThis as any).__ipDoServidorR3 = '192.168.1.40';
    await api.medir(em('2026-12-09T12:00:00.000Z'));
    (globalThis as any).__ipDoServidorR3 = '192.168.1.73';
    const r = await api.medir(em('2026-12-09T12:05:00.000Z'));
    expect(r).toMatchObject({ ip: '192.168.1.73', anterior: '192.168.1.40', desde: '2026-12-09T12:05:00.000Z' });
    expect(await guardado('rede_ip_hist')).toEqual({ ip: '192.168.1.73', anterior: '192.168.1.40', desde: '2026-12-09T12:05:00.000Z' });
  }

  it('controle: a API reiniciada SEM o cancelamento lê o guardado — o anterior e a hora da troca ficam', async () => {
    await trocaDeIpVista();
    const r = await apiNova().medir(em('2026-12-09T12:10:00.000Z'));
    expect(r).toMatchObject({ ip: '192.168.1.73', anterior: '192.168.1.40', desde: '2026-12-09T12:05:00.000Z' });
    expect(await guardado('rede_ip_hist')).toMatchObject({ anterior: '192.168.1.40', desde: '2026-12-09T12:05:00.000Z' });
  });

  it('cenário do auditor: a 1ª leitura cancelada depois de reiniciar não grava nulos por cima, e a medição seguinte devolve o anterior', async () => {
    await trocaDeIpVista();
    const infoAntes = await guardado('rede_info');
    const api = apiNova(); // a API reiniciada: memória vazia
    cancelarALeitura = true; // SÓ a 1ª consulta ao `rede_ip_hist` falha; as gravações seguintes passam
    await api.medir(em('2026-12-09T12:10:00.000Z'));
    expect(leiturasCanceladas).toHaveLength(1);
    // Antes: `rede_ip_hist` = { ip: .73, desde: null, anterior: null } — o histórico se perdia para sempre.
    expect(await guardado('rede_ip_hist')).toEqual({ ip: '192.168.1.73', anterior: '192.168.1.40', desde: '2026-12-09T12:05:00.000Z' });
    // O endereço que a batida leva à nuvem também não vai com o anterior apagado (fica o da medição completa de antes).
    expect(await guardado('rede_info')).toEqual(infoAntes);
    // A medição saudável 5 min depois: lê o guardado e devolve o anterior e a hora da troca (antes: os mesmos nulos).
    const r = await api.medir(em('2026-12-09T12:15:00.000Z'));
    expect(r).toMatchObject({ ip: '192.168.1.73', anterior: '192.168.1.40', desde: '2026-12-09T12:05:00.000Z' });
    expect(await guardado('rede_info')).toMatchObject({ ip: '192.168.1.73', anterior: '192.168.1.40', desde: '2026-12-09T12:05:00.000Z' });
  });

  it('a tela do servidor (GET /edge/rede) logo depois da leitura cancelada mede de novo e mostra o anterior', async () => {
    await trocaDeIpVista();
    const api = apiNova();
    cancelarALeitura = true;
    await api.medir(em('2026-12-09T12:10:00.000Z')); // a do boot, com a leitura cancelada
    // Antes: a medição sem o histórico valia por 10 min — a tela mostrava o IP sem o anterior e sem a hora da troca.
    const tela: any = await api.ler('00000000-0000-4000-8000-000000000001');
    expect(tela).toMatchObject({ ip: '192.168.1.73', anterior: '192.168.1.40', desde: '2026-12-09T12:05:00.000Z' });
  });

  it('o servidor sem o `sync_state` (42P01, o daemon ainda não o criou): a memória do processo acompanha a troca, como antes', async () => {
    const semTabela = {
      execute: async () => {
        const e: any = new Error('relação "sync_state" não existe');
        e.code = '42P01';
        throw e;
      },
    };
    const s: any = new RedeLocalService(semTabela as any);
    s.log = { warn: () => undefined, log: () => undefined, error: () => undefined };
    (globalThis as any).__ipDoServidorR3 = '192.168.1.40';
    await s.medir(em('2026-12-09T12:00:00.000Z'));
    (globalThis as any).__ipDoServidorR3 = '192.168.1.73';
    const r = await s.medir(em('2026-12-09T12:05:00.000Z'));
    expect(r).toMatchObject({ ip: '192.168.1.73', anterior: '192.168.1.40', desde: '2026-12-09T12:05:00.000Z' });
  });

  it('o histórico que ainda não existe (1ª medição da instalação) continua nascendo; o ilegível é regravado', async () => {
    (globalThis as any).__ipDoServidorR3 = '192.168.1.40';
    await apiNova().medir(em('2026-12-09T12:00:00.000Z'));
    expect(await guardado('rede_ip_hist')).toEqual({ ip: '192.168.1.40', desde: null, anterior: null });
    await pool.query(`update sync_state set valor = '{quebrado' where chave = 'rede_ip_hist'`);
    await apiNova().medir(em('2026-12-09T12:05:00.000Z'));
    expect(await guardado('rede_ip_hist')).toEqual({ ip: '192.168.1.40', desde: null, anterior: null });
  });
});
