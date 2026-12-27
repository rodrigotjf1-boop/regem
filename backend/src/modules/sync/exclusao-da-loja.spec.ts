import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { TABELAS_EXCLUIVEIS_PELA_LOJA, TABELAS_SYNC } from './sync-config';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EXCLUSÃO QUE VEM DA LOJA (fase 3 do pedido de 23/10/2026). Numa tabela que só desce, a nuvem é a dona — mas a
// exclusão feita no servidor da loja (perfil removido, o apaga-e-insere dos vínculos de função e de colaborador no
// modo local) apagava a linha da NUVEM e ficava gravada no `sync_exclusao` daqui, descendo para as OUTRAS lojas da
// empresa. Agora a nuvem só aceita da loja exclusão em tabela de mão dupla ('ambos'). E a linha recusada pelo banco
// no envio (chave repetida, pai que não chegou) deixa de sumir calada: vai para o log com a regra que recusou.
// Postgres real (o push da nuvem).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('exclusao-da-loja.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

describe('exclusão aceita da loja — só tabela de mão dupla', () => {
  it('nenhuma tabela que só desce (nem empresa) aceita exclusão vinda da loja', () => {
    const soDesce = TABELAS_SYNC.filter((t) => t.direcao === 'desce').map((t) => t.tabela);
    expect(soDesce.length).toBeGreaterThan(5); // empresa, módulos, fiscal, cupom, banner… (o cadastro sobe desde a 3B)
    for (const t of soDesce) expect([t, TABELAS_EXCLUIVEIS_PELA_LOJA.has(t)]).toEqual([t, false]);
    for (const t of ['modulo_ativacao', 'fiscal_config', 'cupom', 'banner', 'empresa'])
      expect([t, TABELAS_EXCLUIVEIS_PELA_LOJA.has(t)]).toEqual([t, false]);
    // O cadastro que passou a subir na fase 3B aceita a exclusão da loja (o do presidente fica protegido pelas travas).
    for (const t of ['categoria_item', 'mesa', 'delivery_config', 'produto', 'perfil_acesso', 'funcao_setor', 'colaborador_funcao'])
      expect([t, TABELAS_EXCLUIVEIS_PELA_LOJA.has(t)]).toEqual([t, true]);
  });
});

descrever('exclusão vinda da loja e linha recusada no envio (push na nuvem)', () => {
  let pool: Pool;
  let svc: SyncService;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const ctx = () => ({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok-servidor' });
  const exclusao = (tabela: string, registroId: string) => ({
    id: randomUUID(), tabela, registro_id: registroId, created_at: new Date().toISOString(),
  });
  const enviar = (tabela: string, linhas: any[]) => svc.push(ctx() as any, [{ tabela, linhas } as any]);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = new SyncService(drizzle(pool, { schema }) as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste exclusao da loja')`, [T]);
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`,
      [SERVIDOR, T, 'tok-servidor-' + SERVIDOR]);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (!pool) return;
    await q('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    for (const t of [
      'sync_exclusao', 'delivery_config', 'categoria_item', 'modulo_ativacao',
      'colaborador_funcao', 'funcao_setor', 'produto_sugestao', 'colaborador', 'funcao', 'setor_destino_producao', 'produto_destino_producao', 'setor', 'produto', 'unidade', 'equipamento',
    ])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it('exclusão de tabela que só desce (módulo) não apaga a da nuvem nem fica gravada para descer às outras lojas', async () => {
    const modulo = randomUUID();
    const categoria = randomUUID();
    await q(`insert into modulo_ativacao (id, tenant_id, modulo) values ($1,$2,'kds')`, [modulo, T]);
    await q(`insert into categoria_item (id, tenant_id, nome) values ($1,$2,'Bebidas')`, [categoria, T]);
    const doModulo = exclusao('modulo_ativacao', modulo);
    const daCategoria = exclusao('categoria_item', categoria);
    jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);

    const r: any = await enviar('sync_exclusao', [doModulo, daCategoria]);

    expect((await q('select 1 from modulo_ativacao where id = $1', [modulo])).rowCount).toBe(1); // a nuvem é a dona
    expect((await q('select 1 from categoria_item where id = $1', [categoria])).rowCount).toBe(0); // mão dupla: vale
    const gravadas = (await q('select id from sync_exclusao where tenant_id = $1', [T])).rows.map((x) => x.id);
    expect(gravadas).toEqual([daCategoria.id]); // a do módulo não desce para as outras lojas
    expect(r.resultado.sync_exclusao).toEqual({ aplicadas: 1, ignoradas: 1 });
    expect((svc as any).logger.warn).toHaveBeenCalledWith(expect.stringMatching(/recusada.*modulo_ativacao/));
  });

  it('exclusão de tabela fora do sincronismo também é recusada', async () => {
    jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);
    const r: any = await enviar('sync_exclusao', [exclusao('impressao_job', randomUUID())]);
    expect(r.resultado.sync_exclusao).toEqual({ aplicadas: 0, ignoradas: 1 });
  });

  it('linha recusada pelo banco no envio vai para o log com a regra (configuração da loja criada com outro id)', async () => {
    // A nuvem já tem a configuração da empresa; a loja criou a dela, com OUTRO id, para a mesma empresa e loja.
    await q(`insert into delivery_config (id, tenant_id, unidade_id) values ($1,$2,null)`, [randomUUID(), T]);
    const warn = jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);
    const r: any = await enviar('delivery_config', [
      { id: randomUUID(), tenant_id: T, unidade_id: null, updated_at: new Date().toISOString() },
    ]);
    expect(r.resultado.delivery_config).toEqual({ aplicadas: 0, ignoradas: 1 });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/push delivery_config: .*1× 23505 \(uq_delivery_config_tenant_unidade\)/));
  });

  // ERR-1316 (03/12/2026, a loja): "MONTAGEM BALCAO" → "MONTAGEM BALCAO + DESPACHO" no setor apagou e reinseriu a MONTAGEM
  // BALCAO; a linha nova subiu ANTES da exclusão da antiga (as exclusões sobem por último), bateu no índice (setor, destino),
  // foi ignorada — e a exclusão depois apagou a antiga. A nuvem ficou só com o DESPACHO.
  it('destino apagado e recriado na loja (mesmo par, id novo) sobe antes da exclusão da antiga e NÃO se perde', async () => {
    const U = randomUUID();
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    const SETOR = (await q(`insert into setor (tenant_id, unidade_id, nome) values ($1,$2,'Montagem') returning id`, [T, U])).rows[0].id;
    const PRODUTO = (await q(`insert into produto (tenant_id, nome) values ($1,'X-burger') returning id`, [T])).rows[0].id;
    const kds = async (nome: string) =>
      (await q(`insert into equipamento (tenant_id, tipo, nome, token) values ($1,'kds',$2,$3) returning id`, [T, nome, `tok-${randomUUID()}`])).rows[0].id;
    const MONTAGEM = await kds('KDS MONTAGEM BALCAO');
    const DESPACHO = await kds('KDS DESPACHO');
    const log = jest.spyOn((svc as any).logger, 'log').mockImplementation(() => undefined);
    jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);

    for (const [tabela, coluna, dono] of [
      ['setor_destino_producao', 'setor_id', SETOR],
      ['produto_destino_producao', 'produto_id', PRODUTO],
    ] as const) {
      const antiga = randomUUID();
      await q(`insert into ${tabela} (id, tenant_id, ${coluna}, equipamento_id, created_at) values ($1,$2,$3,$4, now() - interval '1 minute')`, [
        antiga, T, dono, MONTAGEM,
      ]);
      // A loja, na mesma transação: apagou a antiga e criou as duas (o mesmo par + o despacho), com a mesma data.
      const nova = randomUUID();
      const outra = randomUUID();
      const em = new Date().toISOString();
      const r: any = await enviar(tabela, [
        { id: nova, [coluna]: dono, equipamento_id: MONTAGEM, created_at: em },
        { id: outra, [coluna]: dono, equipamento_id: DESPACHO, created_at: em },
      ]);
      expect(r.resultado[tabela]).toEqual({ aplicadas: 2, ignoradas: 0 });
      // Depois, a exclusão da antiga (o último lote do ciclo).
      await enviar('sync_exclusao', [exclusao(tabela, antiga)]);
      const ficou = (await q(`select id, equipamento_id from ${tabela} where ${coluna} = $1 order by id`, [dono])).rows;
      expect(ficou.map((x) => `${x.equipamento_id}:${x.id}`).sort()).toEqual([`${MONTAGEM}:${nova}`, `${DESPACHO}:${outra}`].sort());
      // O reenvio da mesma linha (a conferência do envio) não muda nada.
      expect((await enviar(tabela, [{ id: nova, [coluna]: dono, equipamento_id: MONTAGEM, created_at: em }]) as any).resultado[tabela]).toEqual({
        aplicadas: 0,
        ignoradas: 1,
      });
      expect((await q(`select id from ${tabela} where ${coluna} = $1 and equipamento_id = $2`, [dono, MONTAGEM])).rows).toEqual([{ id: nova }]);
    }
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/push setor_destino_producao: 1 linha\(s\) com o mesmo par entraram com o id da loja \(ERR-1316\)/));
  });

  // ERR-2034 (20 a 22/12/2026): salvar o cadastro da pessoa apagava e recriava o vínculo com a função; o novo chegava antes da
  // exclusão do antigo, era ignorado, e a exclusão levava o antigo — a pessoa ficava sem a função do outro lado.
  it('vínculo de função apagado e recriado (mesmo par, id novo) sobe antes da exclusão do antigo e NÃO se perde', async () => {
    const U = randomUUID();
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja dos vínculos')`, [U, T]);
    const SETOR = (await q(`insert into setor (tenant_id, unidade_id, nome) values ($1,$2,'Salão') returning id`, [T, U])).rows[0].id;
    const FUNCAO = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Atendente','execucao') returning id`, [T])).rows[0].id;
    const produto = async (nome: string) => (await q(`insert into produto (tenant_id, nome) values ($1,$2) returning id`, [T, nome])).rows[0].id;
    const LANCHE = await produto('X-salada');
    const BATATA = await produto('Batata');
    const PESSOA = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1,'Pessoa de teste',$2) returning id`, [T, FUNCAO])).rows[0].id;
    jest.spyOn((svc as any).logger, 'log').mockImplementation(() => undefined);
    jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);
    for (const [tabela, a, idA, b, idB] of [
      ['colaborador_funcao', 'colaborador_id', PESSOA, 'funcao_id', FUNCAO],
      ['funcao_setor', 'funcao_id', FUNCAO, 'setor_id', SETOR],
      ['produto_sugestao', 'produto_id', LANCHE, 'sugerido_id', BATATA],
    ] as const) {
      const antigo = randomUUID();
      const novo = randomUUID();
      await q(`insert into ${tabela} (id, tenant_id, ${a}, ${b}, created_at) values ($1,$2,$3,$4, now() - interval '1 minute')`, [antigo, T, idA, idB]);
      const r: any = await enviar(tabela, [{ id: novo, [a]: idA, [b]: idB, created_at: new Date().toISOString() }]);
      expect([tabela, r.resultado[tabela]]).toEqual([tabela, { aplicadas: 1, ignoradas: 0 }]);
      await enviar('sync_exclusao', [exclusao(tabela, antigo)]);
      expect([tabela, (await q(`select id from ${tabela} where ${a} = $1`, [idA])).rows]).toEqual([tabela, [{ id: novo }]]);
    }
  });
});
