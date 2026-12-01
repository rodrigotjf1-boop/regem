import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS COMANDOS DE IMPRESSÃO DA NUVEM NO SERVIDOR DA LOJA — auditoria da Impressão, RODADA 5 (01/12/2026), contra um Postgres de
// verdade (num schema descartável, com as migrations reais da fila — como `impressao-fila-r4.spec.ts`), pelo
// `comando-imprimir-r5.cenarios.mjs` (o `edge/comando-imprimir.mjs` é ESM):
//  • IMP-R4-08: a DANFE sem comanda não ganha a 2ª via quando a impressora padrão muda entre a entrega e a repetição.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('comando-imprimir-r5.spec: sem TEST_PG_URL — PULADO');

const RAIZ = join(__dirname, '..', '..', '..');
const MIGRATIONS = [
  '036_impressao.sql',
  '055_impressora_vias.sql',
  '092_impressora_escpos.sql',
  '100_terminal_impressora.sql',
  '120_impressora_local_usb.sql',
  '167_impressao_papel_multiplo.sql',
  '168_impressao_vias_etiqueta.sql',
  '177_impressao_edge_materializa.sql',
  '179_impressora_papel_etiqueta.sql',
  '180_impressora_linguagem_etiqueta.sql',
  '221_impressao_claim_lease.sql',
  '267_impressao_agente_maquina_fila.sql',
  '268_impressao_aviso_reimpressao.sql',
  '269_impressora_status_codepage_comando_destino.sql',
  '324_estacao_impressao.sql',
  '326_impressao_fila_antiga.sql',
  '327_impressao_regras_documento.sql',
];

const T = randomUUID();
const LOJA = randomUUID();
const P1 = randomUUID(); // impressora de cupom (a padrão no começo)
const P2 = randomUUID(); // outra impressora de cupom (vira a padrão)

jest.setTimeout(120_000);

descrever('comandos de impressão da nuvem no servidor da loja — rodada 5 (Postgres real)', () => {
  const schema = `teste_comando_imprimir_r5_${Date.now()}`;
  let pool: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const cenario = (item: string, extra: Record<string, unknown> = {}) => {
    const p = spawnSync(process.execPath, [join(__dirname, 'comando-imprimir-r5.cenarios.mjs')], {
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, CENARIO_PG: JSON.stringify({ schema, item, tenant: T, loja: LOJA, p1: P1, p2: P2, ...extra }) },
    });
    if (p.status !== 0) throw new Error(`cenário ${item} falhou: ${p.stderr || p.error}`);
    return JSON.parse(p.stdout.trim().split('\n').pop()!);
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${schema}` });
    await q(`create schema ${schema}`);
    await q(`create table empresa (id uuid primary key)`);
    await q(`create table complemento (id uuid primary key)`);
    await q(`create table equipamento (
      id uuid primary key, tenant_id uuid not null, unidade_id uuid, nome text,
      tipo text not null, papel text, ativo boolean not null default true,
      padrao boolean not null default false, created_at timestamptz not null default now())`);
    await q(`create table delivery_config (id uuid primary key)`);
    for (const m of MIGRATIONS) await q(readFileSync(join(RAIZ, '..', 'database', 'migrations', m), 'utf8'));
    await q(`insert into empresa (id) values ($1)`, [T]);
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, tipo, host, faz_cupom, padrao, created_at) values
         ($1,$3,$4,'Caixa 1','impressora','10.0.5.1',true,true, now() - interval '2 days'),
         ($2,$3,$4,'Caixa 2','impressora','10.0.5.2',true,false, now() - interval '1 day')`,
      [P1, P2, T, LOJA],
    );
  });

  afterAll(async () => {
    if (pool) {
      await q(`drop schema if exists ${schema} cascade`);
      await pool.end();
    }
  });

  // ── IMP-R4-08 ──
  // O auditor: a mesma ordem duas vezes para a padrão gerou UM trabalho (ok); marcada a 1ª via como impressa, TROCADA a padrão e
  // reentregue a ordem: DOIS trabalhos (um impresso, outro pendente) — o id era comando + impressora de agora.
  it('IMP-R4-08: a DANFE sem comanda não sai de novo quando a impressora padrão muda entre a entrega e a repetição', () => {
    const r = cenario('danfe-padrao');
    expect(r.primeira).toEqual({ ok: true, resultado: 'DANFE enfileirada' });
    expect(r.repetida).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.depoisDaRepetida).toEqual([{ imp: P1, status: 'pendente' }]);
    // Antes: { ok: true, resultado: 'DANFE enfileirada' } e uma 2ª DANFE pendente na Caixa 2.
    expect(r.depoisDaTroca).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.fim).toEqual([{ imp: P1, status: 'impresso' }]);
    expect(r.comRecibo).toEqual({ ok: true, resultado: expect.stringMatching(/já tratado por este servidor/) });
    expect(r.fimComRecibo).toEqual(r.fim);
    // A DANFE gravada pela versão anterior (id = comando + impressora) segura a repetição depois da atualização.
    expect(r.legado).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.fimLegado).toHaveLength(1);
  });

  it('IMP-R4-08: o servidor da loja trata a DANFE pela função com teste e deixa o recibo do comando', () => {
    const s = readFileSync(join(RAIZ, 'edge', 'sync-daemon.mjs'), 'utf8');
    const danfe = s.slice(s.indexOf('async function imprimirDanfeLocal('), s.indexOf("// Comando 'testar_impressora' (nuvem→edge)"));
    expect(danfe).toMatch(/const resposta = await enfileirarDanfeDoComando\(\{/);
    expect(danfe).toMatch(/recibos: recibosDeComandos,/);
    expect(danfe).toMatch(/if \(resposta\.ok && comandoId\) \{\s*recibosDeComandos\.set\(String\(comandoId\), Date\.now\(\)\);\s*await gravarRecibos\(\);/);
    expect(s).not.toMatch(/idDoJobDoComando\(comandoId, alvo\)\]\)\)\.rowCount/); // a gravação antiga (id = comando + impressora)
  });
});
