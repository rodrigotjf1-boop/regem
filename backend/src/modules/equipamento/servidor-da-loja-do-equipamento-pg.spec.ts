import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EquipamentoService } from './equipamento.service';
import { edgeAtivo } from '../../common/edge-ativo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-76 (auditoria do edge, rodada 1 do prompt único, 04/12/2026) — o servidor da loja A impedia parear uma TV na loja B.
// O cenário do auditor: a mesma empresa, batida ativa só na loja A, pedir o código para uma TV da loja B → antes 403 "configure
// pelo servidor local", embora B não tenha servidor. Agora a trava (`garantirConfigLocal`) pergunta pela LOJA DO EQUIPAMENTO; o
// equipamento sem loja continua pela empresa inteira (V4/V53, `edgeAtivo` sem loja) e a batida sem loja (formato antigo) vale
// para todas. A tela recebe as lojas com servidor (`edgeAtivo` da rota) e aplica a MESMA regra (V74). Postgres real, na nuvem.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('servidor-da-loja-do-equipamento-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

/** A regra que a tela aplica (`servidorAtivoNaLoja`, frontend/src/components/equipamentos/equipamento.ts) — a mesma do servidor. */
const regraDaTela = (s: { ativo: boolean; unidades: string[]; semUnidade: boolean }, unidadeId: string | null) =>
  !!s.ativo && (!unidadeId || s.semUnidade || s.unidades.includes(unidadeId));

descrever('EDGE-R1-76 — a trava "configure pelo servidor local" pela loja do equipamento', () => {
  let pool: Pool;
  let db: any;
  let svc: EquipamentoService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const A = randomUUID();
  const B = randomUUID();
  const SERVIDOR_A = randomUUID();
  const modoAntes = process.env.EDGE_MODE;

  const equip = async (tipo: string, nome: string, unidadeId: string | null, extra: Record<string, any> = {}) => {
    const cols = { id: randomUUID(), tenant_id: T, unidade_id: unidadeId, tipo, nome, token: 'tok-' + randomUUID(), ...extra };
    const nomes = Object.keys(cols);
    await q(`insert into equipamento (${nomes.join(',')}) values (${nomes.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(cols));
    return cols.id as string;
  };
  const batida = (equipamentoId: string, unidadeId: string | null) =>
    q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, estado, recebido_em) values ($1, $2, $3, '1.30.17', 'ok', now())`, [
      equipamentoId,
      T,
      unidadeId,
    ]);
  const recusa = (p: Promise<unknown>) =>
    p.then(
      () => 'aceitou',
      (e) => (e instanceof ForbiddenException ? `403 ${e.message}` : `outro erro: ${e?.message ?? e}`),
    );

  beforeAll(async () => {
    process.env.EDGE_MODE = 'false'; // a nuvem: é lá que a trava vale (no servidor da loja o `edgeAtivo` é sempre falso)
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    svc = new EquipamentoService(db, { registrar: async () => undefined, listarPorEntidade: async () => [] } as any);
    // `edge_heartbeat` é só da nuvem (o banco do CI é de loja): criada aqui, como nos outros specs que passam pelo `edgeAtivo`.
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`);
    await q(`insert into empresa (id, nome) values ($1, 'teste EDGE-R1-76')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja A'), ($3, $2, 'Loja B')`, [A, T, B]);
    await equip('servidor_local', 'Servidor da loja A', A, { id: SERVIDOR_A });
  });
  beforeEach(async () => {
    await q('delete from edge_status where tenant_id = $1', [T]);
    await q('delete from edge_heartbeat where tenant_id = $1', [T]);
    await batida(SERVIDOR_A, A); // a batida ativa só na loja A
  });
  afterAll(async () => {
    if (modoAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modoAntes;
    if (!pool) return;
    await q('delete from edge_status where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from edge_heartbeat where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from unidade where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it('o cenário do auditor: a TV da loja B (sem servidor) recebe o código; a TV da loja A continua no servidor dela', async () => {
    const tvB = await equip('tela_senhas', 'TV da loja B', B);
    const tvA = await equip('tela_senhas', 'TV da loja A', A);
    const r: any = await svc.gerarCodigo(T, tvB, null, 'gerente');
    expect(String(r.codigo)).toMatch(/^\d{6}$/); // antes: 403 "configure pelo servidor local"
    expect(await recusa(svc.gerarCodigo(T, tvA, null, 'gerente'))).toMatch(/^403 A tela de senhas desta loja é configurada pelo servidor local/);
  });

  it('o equipamento SEM loja segue pela empresa inteira (V4/V53): qualquer servidor ligado trava', async () => {
    const tvSemLoja = await equip('tela_senhas', 'TV sem loja', null);
    expect(await recusa(svc.gerarCodigo(T, tvSemLoja, null, 'gerente'))).toMatch(/^403 /);
    expect(await recusa(svc.criar(T, randomUUID(), 'gerente', { tipo: 'impressora', nome: 'Térmica sem loja' } as any))).toMatch(/^403 /);
  });

  it('a batida SEM loja (formato antigo do servidor) vale para todas as lojas, como no `edgeAtivo`', async () => {
    await q('delete from edge_status where tenant_id = $1', [T]);
    await batida(randomUUID(), null);
    const tvB = await equip('tela_senhas', 'TV da loja B (batida antiga)', B);
    expect(await recusa(svc.gerarCodigo(T, tvB, null, 'gerente'))).toMatch(/^403 /);
  });

  it('cadastrar, editar, ligar etapa e excluir: a loja do equipamento decide em todas as portas da trava', async () => {
    // Cadastro: na loja B passa; na loja A, 403.
    expect(await recusa(svc.criar(T, randomUUID(), 'gerente', { tipo: 'tela_senhas', nome: 'TV nova B', unidadeId: B } as any))).toBe('aceitou');
    expect(await recusa(svc.criar(T, randomUUID(), 'gerente', { tipo: 'kds', nome: 'KDS novo A', unidadeId: A } as any))).toMatch(/^403 /);
    // Impressora: a de B se edita, se cria e se exclui pela nuvem; a de A não.
    const impB = await equip('impressora', 'Térmica B', B, { conexao: 'rede', host: '192.168.0.50', porta: 9100 });
    const impA = await equip('impressora', 'Térmica A', A, { conexao: 'rede', host: '192.168.0.51', porta: 9100 });
    expect(await recusa(svc.salvarImpressora(T, { id: impB, nome: 'Térmica B (balcão)' }))).toBe('aceitou');
    expect(await recusa(svc.salvarImpressora(T, { id: impA, nome: 'Térmica A (balcão)' }))).toMatch(/^403 /);
    expect(await recusa(svc.salvarImpressora(T, { nome: 'Nova B', unidadeId: B, conexao: 'rede', host: '192.168.0.52', porta: 9100 }))).toBe('aceitou');
    expect(await recusa(svc.salvarImpressora(T, { nome: 'Nova A', unidadeId: A, conexao: 'rede', host: '192.168.0.53', porta: 9100 }))).toMatch(/^403 /);
    expect(await recusa(svc.setPapeisImpressora(T, impB, { fazCupom: true }))).toBe('aceitou');
    expect(await recusa(svc.setPapeisImpressora(T, impA, { fazCupom: true }))).toMatch(/^403 /);
    // KDS: a impressão por etapa e o "Configurar" (atualizar) pela loja dele.
    const kdsB = await equip('kds', 'KDS B', B);
    const kdsA = await equip('kds', 'KDS A', A);
    expect(await recusa(svc.setImpressaoEtapa(T, kdsB, { imprimeAoAvancar: false }))).toBe('aceitou');
    expect(await recusa(svc.setImpressaoEtapa(T, kdsA, { imprimeAoAvancar: false }))).toMatch(/^403 /);
    expect(await recusa(svc.setProximoKds(T, kdsB, null))).toBe('aceitou');
    expect(await recusa(svc.setProximoKds(T, kdsA, null))).toMatch(/^403 /);
    expect(await recusa(svc.atualizar(T, kdsB, { nome: 'KDS B (chapa)' }))).toBe('aceitou');
    expect(await recusa(svc.atualizar(T, kdsA, { nome: 'KDS A (chapa)' }))).toMatch(/^403 /);
    expect(await recusa(svc.removerImpressora(T, impA))).toMatch(/^403 /);
    expect(await recusa(svc.removerImpressora(T, impB))).toBe('aceitou');
  });

  it('a rota que a tela lê traz as lojas com servidor; a regra da tela dá o MESMO que o `edgeAtivo` com a loja (V74)', async () => {
    const r: any = await svc.edgeAtivo(T);
    expect(r).toEqual({ ativo: true, unidades: [A], semUnidade: false });
    for (const u of [A, B, null]) expect(regraDaTela(r, u)).toBe(await edgeAtivo(db, T, u));
    // Batida sem loja somada: todas as lojas travam — nos dois lados.
    await batida(randomUUID(), null);
    const r2: any = await svc.edgeAtivo(T);
    expect(r2).toEqual({ ativo: true, unidades: [A], semUnidade: true });
    for (const u of [A, B, null]) expect(regraDaTela(r2, u)).toBe(await edgeAtivo(db, T, u));
    // Sem nenhuma batida: nada trava.
    await q('delete from edge_status where tenant_id = $1', [T]);
    const r3: any = await svc.edgeAtivo(T);
    expect(r3).toEqual({ ativo: false, unidades: [], semUnidade: false });
    for (const u of [A, B, null]) expect(regraDaTela(r3, u)).toBe(await edgeAtivo(db, T, u));
  });
});
