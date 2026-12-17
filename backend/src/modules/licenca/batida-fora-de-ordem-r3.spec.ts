import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { LicencaService } from './licenca.service';
import { saudeDoLojista } from './saude-do-servidor';
import { verificacoesDaSaude as verificacoesDaTela } from '../../../../frontend/src/lib/servidor-local';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R3-11 (auditoria do Edge R3, PDF 6062b7b7): duas batidas COMPLETAS do mesmo equipamento, emitidas com 75 s de intervalo — a
// antiga com o sync ok e 12.000 MB livres, a nova com a falha HTTP 502 e 256 MB. Na ordem de emissão, o estado terminou em erro e a
// verificação "Espaço livre" da tela pediu atenção. Invertendo a ENTREGA, a atrasada gravou `sync_ok`, erro nulo e 12.000 MB e a
// verificação passou a "em dia". Agora cada batida completa leva o identificador do ciclo (`saude.ciclo`: o banco da loja e a
// sequência que só cresce) e a nuvem só troca a medição por uma mais nova; a atrasada registra o contato.
//
// Ponta a ponta: as batidas saem do `heartbeat()` DE VERDADE do daemon (extraído do `sync-daemon.mjs`, com o `sync_state` da loja num
// schema só deste teste — ERR-990 — e o relógio do Windows simulado), chegam à nuvem (`LicencaService.heartbeat`, Postgres de
// verdade, equipamentos e empresa só deste teste) na ordem de CHEGADA, e a tela confere com o MESMO verificador dela
// (`frontend/src/lib/servidor-local.ts › verificacoesDaSaude`). A prova no código antigo roda este arquivo contra o daemon, o
// `licenca.service.ts` e o `batida-do-servidor.ts` de antes.

const FONTE = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');

/** O texto de uma função de topo do daemon (da assinatura ao `}` da coluna 0), ou null se ela não existe nesta versão. */
function trechoDaFuncao(assinatura: string): string | null {
  const ini = FONTE.indexOf(assinatura);
  if (ini < 0) return null;
  const fim = FONTE.indexOf('\n}\n', ini);
  if (fim < 0) throw new Error(`sync-daemon.mjs: o fim de ${assinatura} não foi achado`);
  return FONTE.slice(ini, fim + 2);
}

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('batida-fora-de-ordem-r3.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('EDGE-R3-11 — a batida completa atrasada não troca o erro e o disco do ciclo atual', () => {
  const SCHEMA_DA_LOJA = `teste_batida_r3_${process.pid}_${Date.now()}`;
  let pool: Pool; // a nuvem
  let poolDaLoja: Pool; // o `sync_state` do servidor da loja
  let licenca: LicencaService;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const criadas: string[] = [];
  let tenant = '';

  /** O relógio do Windows da loja (o daemon carimba a batida e a sequência por ele). */
  let relogioDaLoja = Date.now();
  class DataDaLoja extends Date {
    constructor(...a: any[]) {
      super(...((a.length ? a : [relogioDaLoja]) as [any]));
    }
    static now() {
      return relogioDaLoja;
    }
  }

  /** Um processo do daemon (a memória do processo nasce vazia), com o disco que a medição vai encontrar. */
  function processoDoDaemon() {
    const medida = { discoLivreMb: 12_000 };
    const enviados: any[] = [];
    const partes = [
      FONTE.includes('\nlet ultimoCicloDaBatida') ? 'let ultimoCicloDaBatida = null;' : null,
      trechoDaFuncao('async function cicloDaBatida('),
      trechoDaFuncao('async function heartbeat('),
    ].filter((p): p is string => !!p);
    const fabrica = new Function(
      'pool', 'Date', 'getState', 'process', 'fpEdge', 'coletarSaude', 'falhandoDesde', 'impressorasEsperandoAgora', 'fetchT', 'CLOUD',
      'TOKEN', 'anotarContatoNuvem',
      `${partes.join('\n')}\nreturn heartbeat;`,
    );
    const heartbeat = fabrica(
      poolDaLoja,
      DataDaLoja,
      async (_k: string, d: string) => d,
      { env: { APP_VERSION: '1.32.1' } },
      () => 'fp-da-maquina-r3',
      async () => ({ saude: { servicos: ['RegemEdgePg=Running'] }, discoLivreMb: medida.discoLivreMb }),
      null,
      async () => [],
      async (url: string, opts: any) => {
        enviados.push({ url, corpo: JSON.parse(opts.body) });
        return { ok: true, json: async () => ({}) };
      },
      'https://nuvem.teste/api/v1',
      'token-do-servidor',
      async () => undefined,
    ) as (pullN: number, pushN: number, erro: string | null, comSaude?: boolean) => Promise<any>;
    /** Uma batida completa do fim do ciclo, com o erro e o disco dela; devolve o corpo enviado. */
    return async (erro: string | null, discoLivreMb: number) => {
      medida.discoLivreMb = discoLivreMb;
      await heartbeat(1, 0, erro, true);
      return enviados[enviados.length - 1].corpo;
    };
  }

  async function novoEquipamento() {
    return randomUUID();
  }
  const entregar = (eq: string, corpo: any) => licenca.heartbeat(tenant, null, corpo, eq);
  const linha = async (eq: string) =>
    (await q('select estado, erro, disco_livre_mb, saude, recebido_em, ultimo_sync from edge_status where equipamento_id = $1', [eq])).rows[0];
  /** O que a tela mostra no "Espaço livre" — o mesmo caminho da `minha-loja/servidor` (`saudeDoLojista`) e o verificador dela. */
  async function espacoLivreNaTela(eq: string) {
    const l = await linha(eq);
    const agora = Date.now();
    const srv = { instalado: true, online: true, ...saudeDoLojista(l.saude, l.disco_livre_mb, { medidoEm: l.saude?.fimDeCicloEm ?? null }) };
    return verificacoesDaTela(srv, agora, agora).find((v) => v.nome === 'Espaço livre')?.estado;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    poolDaLoja = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA_DA_LOJA}`, max: 2 });
    await pool.query(`create schema ${SCHEMA_DA_LOJA}`);
    await poolDaLoja.query(`create table sync_state (chave text primary key, valor text)`);
    // Só-nuvem, ausente no banco do CI (montado como servidor local): a batida grava nela (o mesmo cuidado do heartbeat-disco-pg.spec).
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`);
    for (const [col, tipo] of [
      ['id', 'uuid default gen_random_uuid()'],
      ['ativacao_id', 'uuid'], ['tenant_id', 'uuid'], ['unidade_id', 'uuid'], ['versao', 'text'], ['estado', 'text'],
      ['ultimo_sync', 'timestamptz'], ['disco_livre_mb', 'integer'], ['clientes', 'integer'], ['fingerprint', 'text'],
      ['saude', 'jsonb'], ['erro', 'text'], ['recebido_em', 'timestamptz not null default now()'],
    ])
      await q(`alter table edge_heartbeat add column if not exists ${col} ${tipo}`);
    licenca = new LicencaService(drizzle(pool, { schema }) as any, {} as any, {} as any);
    tenant = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste batida fora de ordem r3')`, [tenant]);
    criadas.push(tenant);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of criadas) {
      await q('delete from edge_status where tenant_id = $1', [t]).catch(() => {});
      await q('delete from edge_heartbeat where tenant_id = $1', [t]).catch(() => {});
      await q('delete from empresa where id = $1', [t]).catch(() => {});
    }
    await pool.query(apagarEsquemaDeTeste(SCHEMA_DA_LOJA)).catch(() => {});
    await poolDaLoja.end();
    await pool.end();
  });
  beforeEach(async () => {
    await poolDaLoja.query(`delete from sync_state`);
    relogioDaLoja = Date.now();
  });

  /** As duas batidas do auditor: a antiga (sync ok, 12.000 MB) e, 75 s depois, a nova (HTTP 502, 256 MB). */
  async function asDuasBatidas(antesDaNova: () => void = () => (relogioDaLoja += 75_000)) {
    const batida = processoDoDaemon();
    relogioDaLoja = Date.now() - 75_000;
    const antiga = await batida(null, 12_000);
    antesDaNova();
    const nova = await batida('pull: HTTP 502', 256);
    return { antiga, nova };
  }

  it('na ordem de emissão: termina em erro e o "Espaço livre" da tela pede atenção (controle)', async () => {
    const { antiga, nova } = await asDuasBatidas();
    const eq = await novoEquipamento();
    await entregar(eq, antiga);
    await entregar(eq, nova);
    expect(await linha(eq)).toMatchObject({ estado: 'erro', erro: 'pull: HTTP 502', disco_livre_mb: 256 });
    expect(await espacoLivreNaTela(eq)).toBe('atencao');
  });

  it('cenário do auditor — a entrega invertida: a antiga chega depois e o erro, o disco e o alerta da tela FICAM', async () => {
    const { antiga, nova } = await asDuasBatidas();
    const eq = await novoEquipamento();
    await entregar(eq, nova);
    expect(await espacoLivreNaTela(eq)).toBe('atencao');
    const antes = await linha(eq);
    await new Promise((r) => setTimeout(r, 20));
    await entregar(eq, antiga); // a atrasada
    const depois = await linha(eq);
    // Antes: estado 'sync_ok', erro nulo e 12.000 MB — e a tela passava a "em dia".
    expect(depois).toMatchObject({ estado: 'erro', erro: 'pull: HTTP 502', disco_livre_mb: 256 });
    expect(await espacoLivreNaTela(eq)).toBe('atencao');
    // A saúde e a hora da medição são as da nova; a atrasada só registrou o CONTATO.
    expect(depois.saude).toEqual(antes.saude);
    expect(new Date(depois.recebido_em).getTime()).toBeGreaterThan(new Date(antes.recebido_em).getTime());
  });

  it('o relógio do Windows que VOLTA entre as duas não inverte a ordem: a sequência só cresce', async () => {
    // A nova sai com o relógio da loja 1 h para trás (acerto da hora, bateria do BIOS): a ordem continua a de emissão.
    const { antiga, nova } = await asDuasBatidas(() => (relogioDaLoja -= 3_600_000));
    const eq = await novoEquipamento();
    await entregar(eq, nova);
    await entregar(eq, antiga);
    expect(await linha(eq)).toMatchObject({ estado: 'erro', erro: 'pull: HTTP 502', disco_livre_mb: 256 });
    expect(await espacoLivreNaTela(eq)).toBe('atencao');
  });

  it('o daemon reiniciado continua a sequência gravada; o banco da loja recriado começa outra época e vale', async () => {
    const { antiga, nova } = await asDuasBatidas();
    const eq = await novoEquipamento();
    await entregar(eq, nova);
    // Outro processo do daemon (memória vazia), mesmo banco, relógio 1 h atrás: a batida dele é MAIS NOVA e vale.
    relogioDaLoja = Date.now() - 3_600_000;
    const depoisDoReinicio = await processoDoDaemon()(null, 9_000);
    await entregar(eq, depoisDoReinicio);
    expect(await linha(eq)).toMatchObject({ estado: 'sync_ok', erro: null, disco_livre_mb: 9_000 });
    await entregar(eq, antiga); // e a velha, atrasada, continua de fora
    expect(await linha(eq)).toMatchObject({ estado: 'sync_ok', disco_livre_mb: 9_000 });
    // O banco da loja recriado (o `sync_state` vazio), com o relógio ainda atrasado: outra época — a medição vale.
    await poolDaLoja.query(`delete from sync_state`);
    const doBancoNovo = await processoDoDaemon()('pull: HTTP 503', 700);
    expect(doBancoNovo.saude.ciclo.epoca).not.toBe(depoisDoReinicio.saude.ciclo.epoca);
    await entregar(eq, doBancoNovo);
    expect(await linha(eq)).toMatchObject({ estado: 'erro', erro: 'pull: HTTP 503', disco_livre_mb: 700 });
  });

  it('o daemon antigo (sem o ciclo) segue como hoje; a guardada sem medição nova há mais de 10 min deixa de segurar', async () => {
    const { antiga, nova } = await asDuasBatidas();
    const eq = await novoEquipamento();
    await entregar(eq, nova);
    // A do daemon antigo (sem `saude.ciclo`): vale a que chega, como antes.
    const semCiclo = { ...antiga, saude: { ...antiga.saude, ciclo: undefined } };
    await entregar(eq, semCiclo);
    expect(await linha(eq)).toMatchObject({ estado: 'sync_ok', disco_livre_mb: 12_000 });
    // A válvula (a cópia do banco da loja restaurada com o relógio atrasado manda sequências menores): com a guardada aceita há 11
    // min, a completa que chega vale de novo — o servidor não fica parado na medição velha.
    const eq2 = await novoEquipamento();
    await entregar(eq2, nova);
    await q(
      `update edge_status set saude = jsonb_set(saude, '{fimDeCicloEm}', to_jsonb(to_char((now() - interval '11 minutes') at time zone 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) where equipamento_id = $1`,
      [eq2],
    );
    await entregar(eq2, antiga);
    expect(await linha(eq2)).toMatchObject({ estado: 'sync_ok', disco_livre_mb: 12_000 });
  });
});
