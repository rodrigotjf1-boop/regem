import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria do edge, rodada 1 do prompt único (04/12/2026) — lateral do EDGE-R1-76 na cozinha: o "Lugar no fluxo" do KDS
// ("Configurar este KDS": estação × despacho e o "vai para") recusava com 403 "o lugar do KDS no fluxo se ajusta no próprio
// servidor" o KDS da loja B, que não tem servidor, só porque a loja A tem. Agora a loja DESTE KDS decide (`edgeAtivo` com a
// loja dele); o KDS sem loja (da rede) e a batida sem loja do servidor antigo seguem pela empresa inteira (V4/V53).
// Postgres real, como nuvem.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-fluxo-servidor-da-loja-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('setFluxoDoKds — o servidor da loja trava só o fluxo dos KDS da loja dele (lateral do EDGE-R1-76)', () => {
  let pool: Pool;
  let svc: ProducaoPedidoService;
  const T = randomUUID();
  const [A, B] = [randomUUID(), randomUUID()];
  const [KDS_A, KDS_B, CHAPA_B, DESP_B, REDE, SERVIDOR_A] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const ATOR = { id: randomUUID(), perfil: 'gerente' };
  const modoAntes = process.env.EDGE_MODE;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const batida = (equipamentoId: string, unidadeId: string | null) =>
    q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, estado, recebido_em) values ($1, $2, $3, '1.30.17', 'ok', now())`, [
      equipamentoId,
      T,
      unidadeId,
    ]);
  const resultado = (p: Promise<any>) =>
    p.then(
      (r) => `aceitou mudou=${r?.mudou}`,
      (e) => (e instanceof ForbiddenException ? `403 ${e.message}` : `outro erro: ${e?.message ?? e}`),
    );
  const escopo = async (id: string) => (await q(`select escopo from equipamento where id = $1`, [id]))[0].escopo;

  beforeAll(async () => {
    process.env.EDGE_MODE = 'false'; // a nuvem: é lá que a trava vale (no servidor da loja o `edgeAtivo` é sempre falso)
    pool = new Pool({ connectionString: URL_PG });
    svc = new ProducaoPedidoService(
      drizzle(pool, { schema }) as any,
      { registrar: async () => undefined } as any,
      { emit: () => undefined } as any,
      undefined,
      { ativo: async () => true } as any, // o módulo KDS ligado
    );
    // `edge_heartbeat` é só da nuvem (o banco do CI é de loja): criada aqui, como nos outros specs que passam pelo `edgeAtivo`.
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`);
    await q(`insert into empresa (id, nome) values ($1, 'teste fluxo do KDS x servidor da loja')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1, $3, 'Loja A'), ($2, $3, 'Loja B')`, [A, B, T]);
    const equip = (id: string, loja: string | null, nome: string, tipo: string, esc: string) =>
      q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, escopo, ativo) values ($1, $2, $3, $4, $5, $6, $7, true)`, [
        id, T, loja, nome, 'tok-' + id, tipo, esc,
      ]);
    await equip(SERVIDOR_A, A, 'Servidor da loja A', 'servidor_local', 'producao'); // `escopo` não aceita nulo
    await equip(KDS_A, A, 'Chapa A', 'kds', 'producao');
    await equip(KDS_B, B, 'Chapa B', 'kds', 'producao');
    await equip(CHAPA_B, B, 'Grelha B', 'kds', 'producao');
    await equip(DESP_B, B, 'Despacho B', 'kds', 'despacho');
    await equip(REDE, null, 'Chapa da rede', 'kds', 'producao');
  });
  beforeEach(async () => {
    await q('delete from edge_status where tenant_id = $1', [T]);
    await q('delete from edge_heartbeat where tenant_id = $1', [T]);
    await batida(SERVIDOR_A, A); // o servidor ligado só na loja A
  });
  afterAll(async () => {
    if (modoAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modoAntes;
    if (!pool) return;
    await q('delete from edge_status where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from edge_heartbeat where tenant_id = $1', [T]).catch(() => undefined);
    for (const t of ['kds_cor_config', 'equipamento', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it('o cenário do auditor: o KDS da loja B (sem servidor) muda o lugar no fluxo; o da loja A continua no servidor dela', async () => {
    expect(await resultado(svc.setFluxoDoKds(T, KDS_B, { papel: 'despacho' }, ATOR as any, B))).toBe('aceitou mudou=true'); // antes: 403
    expect(await escopo(KDS_B)).toBe('despacho');
    expect(await resultado(svc.setFluxoDoKds(T, KDS_A, { papel: 'despacho' }, ATOR as any, A))).toMatch(/^403 Com o servidor da loja ligado/);
    expect(await escopo(KDS_A)).toBe('producao');
    // O "vai para" da estação da loja B também é da loja B.
    expect(await resultado(svc.setFluxoDoKds(T, CHAPA_B, { proximoKdsId: DESP_B }, ATOR as any, B))).toBe('aceitou mudou=true');
  });

  it('o KDS SEM loja (da rede) segue pela empresa inteira: qualquer servidor ligado trava (V4/V53)', async () => {
    expect(await resultado(svc.setFluxoDoKds(T, REDE, { papel: 'despacho' }, ATOR as any, B))).toMatch(/^403 /);
    expect(await escopo(REDE)).toBe('producao');
  });

  it('a batida SEM loja (servidor no formato antigo) vale para todas as lojas, como no `edgeAtivo`', async () => {
    await q('delete from edge_status where tenant_id = $1', [T]);
    await batida(randomUUID(), null);
    expect(await resultado(svc.setFluxoDoKds(T, KDS_B, { papel: 'estacao' }, ATOR as any, B))).toMatch(/^403 /);
  });

  it('sem servidor nenhum: nada trava (o caminho de sempre)', async () => {
    await q('delete from edge_status where tenant_id = $1', [T]);
    expect(await resultado(svc.setFluxoDoKds(T, KDS_A, { papel: 'despacho' }, ATOR as any, A))).toBe('aceitou mudou=true');
    expect(await resultado(svc.setFluxoDoKds(T, KDS_A, { papel: 'estacao' }, ATOR as any, A))).toBe('aceitou mudou=true');
  });
});
