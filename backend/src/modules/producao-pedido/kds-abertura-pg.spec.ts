import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// COMO CADA KDS ABRE (pedido do dono, 02/12/2026; mig 547): a escolha fica na linha do KDS em `kds_tela_ajuste.abertura`;
// salvar grava SÓ a coluna dela (o mapa do painel e os avisos ficam — V82), soma ao que estava (V16), na primeira vez só o
// que foi escolhido (ERR-1301), audita o que mudou e avisa as telas; a lista das telas e a fila do KDS físico devolvem a mesma
// configuração (ERR-802); a tela da cozinha se libera só com a senha de um gerente ou do presidente.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-abertura-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(90_000);

const COMPLETA = {
  canal: 'todos', filtroDelivery: 'todos', filtroBalcao: 'todos', etapa: 'todos', ver: 'item', itensIguais: 'somados',
  resumo: 'aberto', letra: '125', tema: 'claro', uso: 'toque', som: 'ligado',
};
const DO_DESPACHO = { canal: 'balcao', filtroDelivery: 'todos', filtroBalcao: 'totem', letra: '150', tema: 'escuro', uso: 'teclado', som: 'ligado' };

descrever('como cada KDS abre (Postgres)', () => {
  let pool: Pool;
  let svc: ProducaoPedidoService;
  const auditado: any[] = [];
  const emitidos: { nome: string; dado: any }[] = [];
  const T = randomUUID();
  const OUTRA = randomUUID();
  const U = randomUUID();
  const U2 = randomUUID();
  const FRITADEIRA = randomUUID();
  const DESPACHO = randomUUID();
  const CORRIDA = randomUUID();
  const SO_UMA = randomUUID();
  const DE_OUTRA_LOJA = randomUUID();
  const DA_OUTRA_EMPRESA = randomUUID();
  const ATOR = { id: randomUUID(), perfil: 'presidente' };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const linha = async (id: string) => (await q(`select mostra_mapa, avisos, abertura from kds_tela_ajuste where id = $1`, [id]))[0];

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = new ProducaoPedidoService(
      drizzle(pool, { schema }) as any,
      { registrar: async (a: any) => void auditado.push(a) } as any,
      { emit: (nome: string, dado: any) => emitidos.push({ nome, dado }) } as any,
    );
    await q(`insert into empresa (id, nome) values ($1,'teste abertura do KDS'), ($2,'outra empresa')`, [T, OUTRA]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja'), ($3,$2,'Outra loja')`, [U, T, U2]);
    const kds = (id: string, tenant: string, unidade: string | null, nome: string, escopo: string) =>
      q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, escopo, ativo) values ($1,$2,$3,$4,$5,'kds',$6,true)`, [
        id, tenant, unidade, nome, 'tok-' + id, escopo,
      ]);
    await kds(FRITADEIRA, T, U, 'Fritadeira', 'producao');
    await kds(DESPACHO, T, U, 'Despacho', 'despacho');
    await kds(CORRIDA, T, U, 'Chapa', 'producao');
    await kds(SO_UMA, T, U, 'Montagem', 'producao');
    await kds(DE_OUTRA_LOJA, T, U2, 'Chapa da outra loja', 'producao');
    await kds(DA_OUTRA_EMPRESA, OUTRA, null, 'Cozinha da outra empresa', 'producao');
    // Quem pode liberar a tela: presidente e gerente com acesso; a supervisão e o gerente excluído não.
    const funcao = async (cat: string) => (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,$2,$3) returning id`, [T, `F ${cat}`, cat]))[0].id;
    const fGer = await funcao('gerente');
    const fSup = await funcao('supervisao');
    await q(`insert into colaborador (tenant_id, nome, funcao_id, senha_hash) values ($1,'Ana gerente',$2,$3)`, [T, fGer, await bcrypt.hash('senha-gerente', 4)]);
    await q(`insert into colaborador (tenant_id, nome, funcao_id, senha_hash) values ($1,'Sara supervisora',$2,$3)`, [T, fSup, await bcrypt.hash('senha-supervisao', 4)]);
    await q(`insert into colaborador (tenant_id, nome, funcao_id, senha_hash, deleted_at) values ($1,'Beto que saiu',$2,$3, now())`, [
      T, fGer, await bcrypt.hash('senha-de-quem-saiu', 4),
    ]);
  });

  afterAll(async () => {
    if (!pool) return;
    for (const t of ['kds_tela_ajuste', 'equipamento', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await pool.end();
  });

  const daTela = async (id: string) => (await svc.telasDeKds(T, U)).find((t: any) => t.id === id) as any;

  it('sem nada salvo, a tela abre como o aparelho escolher (nas duas portas)', async () => {
    expect((await daTela(FRITADEIRA)).abertura).toBeNull();
    expect(await svc.aberturaDoAparelho(T, FRITADEIRA)).toBeNull();
  });

  it('sem nenhuma escolha, recusa sem gravar nada', async () => {
    await expect(svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', FRITADEIRA, { abertura: {} }, U)).rejects.toMatchObject({
      status: 400,
      message: 'Escolha ao menos uma opção.',
    });
    expect(await linha(FRITADEIRA)).toBeUndefined();
    expect(auditado).toHaveLength(0);
  });

  it('salvar completa: grava só a abertura (o mapa e os avisos ficam), com quem e quando; audita e avisa as telas', async () => {
    await q(`insert into kds_tela_ajuste (id, tenant_id, mostra_mapa, avisos) values ($1,$2,true,'{"gestao":true}'::jsonb)`, [FRITADEIRA, T]);
    const antes = Date.now();
    const r = await svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', FRITADEIRA, { abertura: COMPLETA }, U);
    expect(r).toMatchObject({ id: FRITADEIRA, mudou: true, abertura: { ...COMPLETA, por: 'Rodrigo' } });
    expect(Date.parse((r.abertura as any).em)).toBeGreaterThanOrEqual(antes - 1000);
    const l = await linha(FRITADEIRA);
    expect(l.mostra_mapa).toBe(true);
    expect(l.avisos).toEqual({ gestao: true });
    expect(l.abertura).toMatchObject({ ...COMPLETA, por: 'Rodrigo' });
    // As duas portas devolvem a mesma configuração.
    expect((await daTela(FRITADEIRA)).abertura).toEqual(r.abertura);
    expect(await svc.aberturaDoAparelho(T, FRITADEIRA)).toEqual(r.abertura);
    expect(auditado).toHaveLength(1);
    expect(auditado[0]).toMatchObject({
      tenantId: T,
      unidadeId: U,
      acao: 'configurou_abertura_kds',
      entidadeTipo: 'kds',
      entidadeId: FRITADEIRA,
      atorId: ATOR.id,
      atorPerfil: 'presidente',
      detalhe: { kds: 'Fritadeira', aparelhoEscolhe: false, mudou: expect.arrayContaining([{ campo: 'ver', de: null, para: 'item' }]) },
    });
    expect(auditado[0].detalhe.mudou).toHaveLength(11);
    expect(emitidos.filter((e) => e.nome === 'kds.telas.mudou')).toHaveLength(1);
  });

  it('salvar uma opção só soma ao que estava; mandar o mesmo de novo não grava, não audita e não muda a data', async () => {
    const r = await svc.salvarAberturaDoKds(T, ATOR, 'Ana gerente', FRITADEIRA, { abertura: { ver: 'pedido' } }, U);
    expect(r.abertura).toMatchObject({ ...COMPLETA, ver: 'pedido', por: 'Ana gerente' });
    expect(auditado.at(-1)).toMatchObject({ acao: 'configurou_abertura_kds', detalhe: { mudou: [{ campo: 'ver', de: 'item', para: 'pedido' }] } });
    const n = auditado.length;
    const igual = await svc.salvarAberturaDoKds(T, ATOR, 'Outro', FRITADEIRA, { abertura: { ver: 'pedido', canal: 'todos' } }, U);
    expect(igual).toMatchObject({ mudou: false, abertura: { em: (r.abertura as any).em, por: 'Ana gerente' } });
    expect(auditado).toHaveLength(n);
  });

  it('o despacho só com as sete opções dele; a opção do preparo recusa', async () => {
    const r = await svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', DESPACHO, { abertura: DO_DESPACHO }, U);
    expect(r.abertura).toMatchObject(DO_DESPACHO);
    expect(Object.keys(r.abertura as any).sort()).toEqual([...Object.keys(DO_DESPACHO), 'em', 'por'].sort());
    await expect(svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', DESPACHO, { abertura: { ver: 'item' } }, U)).rejects.toMatchObject({ status: 400 });
  });

  // ERR-1301 (a metade do servidor, 20/12/2026): a gaveta manda só o escolhido e diz "o resto, como cada aparelho escolher",
  // mas o servidor exigia todas as opções — escolher só "Dividir a tela" num KDS novo recusava com "Escolha também: …".
  it('a primeira configuração com uma opção só grava só ela; o resto fica com o aparelho', async () => {
    const r = await svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', SO_UMA, { abertura: { dividir: 'dividida' } }, U);
    expect(r).toMatchObject({ mudou: true });
    expect(Object.keys(r.abertura as any).sort()).toEqual(['dividir', 'em', 'por']);
    expect((await daTela(SO_UMA)).abertura).toEqual(r.abertura);
    expect(await svc.aberturaDoAparelho(T, SO_UMA)).toEqual(r.abertura);
    expect(auditado.at(-1)).toMatchObject({ entidadeId: SO_UMA, detalhe: { mudou: [{ campo: 'dividir', de: null, para: 'dividida' }] } });
  });

  it('"Deixar o aparelho escolher" apaga só a abertura; de novo não muda nada', async () => {
    const n = auditado.length;
    const r = await svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', FRITADEIRA, { abertura: null }, U);
    expect(r).toMatchObject({ mudou: true, abertura: null });
    const l = await linha(FRITADEIRA);
    expect(l).toMatchObject({ mostra_mapa: true, avisos: { gestao: true }, abertura: null });
    expect(auditado.at(-1)).toMatchObject({ acao: 'configurou_abertura_kds', detalhe: { aparelhoEscolhe: true } });
    expect((await daTela(FRITADEIRA)).abertura).toBeNull();
    expect(await svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', FRITADEIRA, { abertura: null }, U)).toMatchObject({ mudou: false });
    expect(auditado).toHaveLength(n + 1);
  });

  it('recusa o KDS de outra loja, de outra empresa ou com id torto — sem gravar nada', async () => {
    for (const id of [DE_OUTRA_LOJA, DA_OUTRA_EMPRESA, 'nao-e-uuid'])
      await expect(svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', id, { abertura: COMPLETA }, U)).rejects.toMatchObject({ status: 404 });
    expect((await q(`select count(*)::int as n from kds_tela_ajuste where id = any($1::uuid[])`, [[DE_OUTRA_LOJA, DA_OUTRA_EMPRESA]]))[0].n).toBe(0);
    // O valor fora da lista também não grava (V158).
    await expect(svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', CORRIDA, { abertura: { ...COMPLETA, canal: 'ifood' } }, U)).rejects.toMatchObject({ status: 400 });
    expect(await linha(CORRIDA)).toBeUndefined();
  });

  it('dois salvando opções DIFERENTES do mesmo KDS ao mesmo tempo: as duas mudanças ficam (V82)', async () => {
    await svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', CORRIDA, { abertura: COMPLETA }, U);
    // Uma terceira conexão segura a linha; os dois salvares ficam presos ATRÁS dela (V72: pela sessão bloqueada, não pelo relógio).
    const trava = await pool.connect();
    try {
      await trava.query('begin');
      await trava.query(`select 1 from kds_tela_ajuste where id = $1 for update`, [CORRIDA]);
      const pid = (await trava.query('select pg_backend_pid() as pid')).rows[0].pid;
      const um = svc.salvarAberturaDoKds(T, ATOR, 'Rodrigo', CORRIDA, { abertura: { tema: 'escuro' } }, U);
      const dois = svc.salvarAberturaDoKds(T, ATOR, 'Ana gerente', CORRIDA, { abertura: { letra: '150' } }, U);
      for (let i = 0; i < 200; i++) {
        const [{ n }] = (await pool.query(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid])).rows;
        if (n >= 2) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      await trava.query('commit');
      await Promise.all([um, dois]);
    } finally {
      trava.release();
    }
    expect((await linha(CORRIDA)).abertura).toMatchObject({ ...COMPLETA, tema: 'escuro', letra: '150' });
  });

  it('liberar a tela: a senha de um gerente com acesso libera e fica na auditoria; supervisão, quem saiu e senha errada não', async () => {
    const n = auditado.length;
    expect(await svc.liberarTelaDoKds(T, FRITADEIRA, 'senha-gerente', { id: null, perfil: null, nome: 'Fritadeira' })).toEqual({ liberadoPor: 'Ana gerente' });
    expect(auditado.at(-1)).toMatchObject({
      acao: 'liberou_tela_kds',
      entidadeId: FRITADEIRA,
      detalhe: { kds: 'Fritadeira', liberadoPor: 'Ana gerente', naTelaDe: 'Fritadeira' },
    });
    await expect(svc.liberarTelaDoKds(T, FRITADEIRA, 'senha-supervisao', { id: null, perfil: null, nome: 'x' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.liberarTelaDoKds(T, FRITADEIRA, 'senha-de-quem-saiu', { id: null, perfil: null, nome: 'x' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.liberarTelaDoKds(T, FRITADEIRA, 'errada', { id: null, perfil: null, nome: 'x' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.liberarTelaDoKds(T, FRITADEIRA, '', { id: null, perfil: null, nome: 'x' })).rejects.toMatchObject({ status: 400 });
    await expect(svc.liberarTelaDoKds(T, FRITADEIRA, 12345, { id: null, perfil: null, nome: 'x' })).rejects.toMatchObject({ status: 400 });
    await expect(svc.liberarTelaDoKds(T, DA_OUTRA_EMPRESA, 'senha-gerente', { id: null, perfil: null, nome: 'x' })).rejects.toMatchObject({ status: 404 });
    expect(auditado).toHaveLength(n + 1); // só a liberação que valeu
  });
});
