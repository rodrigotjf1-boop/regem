import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { AuditoriaService } from '../modules/auditoria/auditoria.service';
import {
  LOJA_ABERTA_DE_NOVO_NA_99,
  lojaDa99NaMarca,
  marcaDa99,
  PAUSA_COM_A_LOJA_FECHADA_NA_99,
  PAUSA_SAIU_DA_99,
  pausaReabertaPelaEquipe,
} from './pausa-do-canal';
import { anotarAberturaNa99, lerReaberturas, pausaApareceuNoIfood, reabriuNaqueleDia, type Reabertura } from './reabertura-do-canal';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANAL QUE REABRIU COM A PAUSA DO REGEM AINDA VALENDO AQUI (ERR-1939). A 99 só avisa "a loja abriu": o aviso vira o texto da linha
// da pausa, por uma gravação condicional que não pode pegar a pausa errada (a de outra loja, a que acabou de entrar, a que está
// acabando). E a memória da noite, que é a auditoria. Contra o Postgres (TEST_PG_URL); a última parte é pura.

const minutos = (n: number): number => n * 60_000;

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('reabertura-do-canal-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a loja que reabriu no aplicativo, no banco (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const empresas: string[] = [];
  /** A hora em que a 99 diz que a loja abriu: segundos inteiros, como no aviso dela. */
  const EM = new Date(Math.floor(Date.now() / 1000) * 1000);
  const antes = (ms: number) => new Date(EM.getTime() - ms);
  const depois = (ms: number) => new Date(EM.getTime() + ms);

  afterAll(async () => {
    // A auditoria fica: ela só aceita linha nova.
    for (const t of ['pausa_canal', 'integracao', 'unidade']) await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
    await q('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    await pool.end();
  });

  /** Uma empresa com duas lojas; a 99 é da primeira, e a última situação guardada diz que ela está `estado`. */
  async function empresa(estado = 'aberta') {
    const t = randomUUID();
    empresas.push(t);
    await q(`insert into empresa (id, nome) values ($1, 'teste loja que reabriu')`, [t]);
    const lojas: string[] = [];
    for (const nome of ['Loja 1', 'Loja 2']) lojas.push((await q('insert into unidade (tenant_id, nome) values ($1, $2) returning id', [t, nome]))[0].id);
    const loja99 = lojaDa99NaMarca(`shop-${t.slice(0, 8)}`);
    const [{ id: integracaoId }] = await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, config) values ($1, $2, '99food', true, $3, jsonb_build_object('situacaoDaLoja', jsonb_build_object('estado', $4::text))) returning id`,
      [t, lojas[0], `shop-${t.slice(0, 8)}`, estado],
    );
    const registros: any[] = [];
    const abriu = (p: { em?: Date; auditoria?: any } = {}) =>
      anotarAberturaNa99(db, { tenantId: t, integracaoId, loja99, em: p.em ?? EM }, p.auditoria ?? { registrar: async (e: any) => void registros.push(e) });
    return { t, lojas, loja99, integracaoId, registros, abriu };
  }
  type Empresa = Awaited<ReturnType<typeof empresa>>;

  /** A pausa da 99 que o Regem fez há 40 minutos, valendo por mais uma hora; a linha mudou pela última vez há 10. */
  async function pausar(e: Empresa, p: Record<string, unknown> = {}): Promise<string> {
    const l = {
      id: randomUUID(), tenant_id: e.t, unidade_id: e.lojas[0], canal: 'food99', ate: depois(minutos(60)), motivo: 'pedidos', pausado_em: antes(minutos(40)),
      externo_situacao: 'aplicada', externo_id: marcaDa99(3, e.loja99), externo_erro: null, updated_at: antes(minutos(10)), ...p,
    };
    const colunas = Object.keys(l);
    await q(`insert into pausa_canal (${colunas.join(', ')}) values (${colunas.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(l));
    return String(l.id);
  }
  const linha = async (id: string) => (await q('select externo_situacao, externo_erro, externo_id, ate from pausa_canal where id = $1', [id]))[0];

  it('a pausa que a 99 tinha aceitado: a linha passa a dizer que a loja reabriu, com um registro só, e a marca de que foi o Regem que pausou fica', async () => {
    const e = await empresa();
    const id = await pausar(e);
    expect(await e.abriu()).toBe(1);
    const l = await linha(id);
    expect(l).toMatchObject({ externo_situacao: 'aplicada', externo_erro: PAUSA_SAIU_DA_99, externo_id: marcaDa99(3, e.loja99) });
    expect(pausaReabertaPelaEquipe(l)).toBe(true);
    expect(e.registros).toEqual([
      {
        tenantId: e.t, unidadeId: e.lojas[0], atorId: null, atorPerfil: 'sistema', tipo: 'delivery', acao: 'pausa_no_canal_nao_vale', entidadeTipo: 'pausa_canal',
        entidadeId: id, origem: '99food',
        detalhe: { canal: 'food99', ate: depois(minutos(60)).toISOString(), causa: 'saiu_do_canal', erro: PAUSA_SAIU_DA_99, em: EM.toISOString() },
      },
    ]);
    // A 99 repete o aviso, e às vezes manda outro minutos depois: nada muda e nada se registra de novo.
    expect([await e.abriu(), await e.abriu({ em: depois(minutos(5)) })]).toEqual([0, 0]);
    expect(e.registros).toHaveLength(1);
  });

  it('a pausa que a 99 tinha recusado por a loja já estar fechada no app: "foi aberta de novo", e continua sendo recusa', async () => {
    const e = await empresa();
    const recusada = { externo_situacao: 'erro', externo_id: null, externo_erro: PAUSA_COM_A_LOJA_FECHADA_NA_99 };
    const id = await pausar(e, recusada);
    expect(await e.abriu()).toBe(1);
    expect(await linha(id)).toMatchObject({ externo_situacao: 'erro', externo_erro: LOJA_ABERTA_DE_NOVO_NA_99, externo_id: null });
    expect(e.registros.map((r) => r.detalhe.causa)).toEqual(['saiu_do_canal']);
  });

  it.each<[string, (e: Empresa) => Record<string, unknown>, number]>([
    ['a linha mudou há 1 minuto cravado: a loja pode ter aberto logo antes de a pausa entrar', () => ({ updated_at: antes(60_000) }), 0],
    ['a linha mudou há mais de 1 minuto', () => ({ updated_at: antes(61_000) }), 1],
    ['a pausa acaba em 1 minuto: é o fim dela', () => ({ ate: depois(60_000) }), 0],
    ['a pausa acaba em pouco mais de 1 minuto', () => ({ ate: depois(61_000) }), 1],
    ['a pausa já acabou', () => ({ ate: antes(minutos(1)) }), 0],
    ['a pausa foi tirada no Regem', () => ({ ate: null }), 0],
    ['a pausa foi mandada a outra loja da 99', () => ({ externo_id: marcaDa99(3, 'outra-loja') }), 0],
    ['a marca antiga, sem a loja', () => ({ externo_id: marcaDa99(3, null) }), 1],
    ['a pausa da empresa inteira', () => ({ unidade_id: null }), 1],
    ['a pausa da outra loja da empresa', (e) => ({ unidade_id: e.lojas[1] }), 0],
    ['a pausa do iFood', () => ({ canal: 'ifood' }), 0],
    ['a pausa que ainda vai à 99', () => ({ externo_situacao: null }), 0],
    ['a que a 99 já reabriu', () => ({ externo_situacao: 'reaberta' }), 0],
    ['a recusada por outro motivo', () => ({ externo_situacao: 'erro', externo_erro: 'A 99 não achou esta loja — confira a integração em Delivery › Integrações.' }), 0],
    ['a recusada com a loja fechada, numa 99 que o clique viu ser outra', () => ({ externo_situacao: 'erro', externo_erro: PAUSA_COM_A_LOJA_FECHADA_NA_99, loja_externa: 'outra-loja' }), 0],
    ['a recusada com a loja fechada, na mesma 99 do clique', (e) => ({ externo_situacao: 'erro', externo_erro: PAUSA_COM_A_LOJA_FECHADA_NA_99, loja_externa: e.loja99 }), 1],
  ])('%s', async (_caso, como, mudou) => {
    const e = await empresa();
    const id = await pausar(e, como(e));
    const era = await linha(id);
    expect(await e.abriu()).toBe(mudou);
    if (mudou) expect(pausaReabertaPelaEquipe(await linha(id))).toBe(true);
    else expect(await linha(id)).toEqual(era);
    expect(e.registros).toHaveLength(mudou);
  });

  it('o "abriu" que chega depois de a 99 já ter dito que a loja fechou não muda a pausa; nem o de outra empresa', async () => {
    const fechou = await empresa('fechada');
    const id = await pausar(fechou);
    expect(await fechou.abriu()).toBe(0);
    expect((await linha(id)).externo_erro).toBeNull();
    // A integração de uma empresa nunca alcança a pausa de outra, mesmo com a mesma loja da 99 na marca.
    const [a, b] = [await empresa(), await empresa()];
    const deB = await pausar(b, { externo_id: marcaDa99(3, a.loja99) });
    expect(await a.abriu()).toBe(0);
    expect(await anotarAberturaNa99(db, { tenantId: a.t, integracaoId: b.integracaoId, loja99: b.loja99, em: EM })).toBe(0);
    expect((await linha(deB)).externo_erro).toBeNull();
  });

  it('a gravação que falha sobe: quem chama pede o reenvio à 99', async () => {
    const e = await empresa();
    const caiu = { execute: async () => Promise.reject(new Error('conexão perdida')) };
    await expect(anotarAberturaNa99(caiu, { tenantId: e.t, integracaoId: e.integracaoId, loja99: e.loja99, em: EM })).rejects.toThrow('conexão perdida');
  });

  describe('a memória da noite, na auditoria', () => {
    const agora = () => new Date();
    const horasAtras = (h: number) => new Date(Date.now() - h * 3600_000);
    const registrar = (t: string, p: { acao: string; canal?: string; causa?: string; em?: Date; loja?: string | null; quando?: Date; entidade?: string; idNoIfood?: string }) =>
      q(
        `insert into audit_log (tenant_id, unidade_id, actor_tipo, tipo, acao, entidade_tipo, entidade_id, detalhe, origem, created_at)
         values ($1, $2, 'sistema', 'delivery', $3, 'pausa_canal', $4, $5::jsonb, 'web', $6)`,
        [
          t,
          p.loja ?? null,
          p.acao,
          p.entidade ?? randomUUID(),
          JSON.stringify({ canal: p.canal ?? 'ifood', causa: p.causa, em: p.em?.toISOString(), idNoIfood: p.idNoIfood }),
          p.quando ?? new Date(),
        ],
      );
    const quando = (rs: Reabertura[]) => rs.map((r) => [r.canal, r.unidadeId, r.em.toISOString()]).sort();

    it('quem escreve e quem lê se entendem: a abertura na 99, gravada pelo serviço da auditoria, volta com a hora em que a loja abriu', async () => {
      const e = await empresa();
      await pausar(e, { unidade_id: null });
      expect(await e.abriu({ auditoria: new AuditoriaService(db) })).toBe(1);
      expect(await lerReaberturas(db, [e.t], agora())).toEqual([{ tenantId: e.t, unidadeId: null, canal: 'food99', em: EM }]);
    });

    it('conta o "Reabrir agora" e a pausa que saiu do aplicativo; fica fora a que não valeu por outra causa, o cardápio, o que passou de 36 horas e a outra empresa', async () => {
      const [a, b] = [await empresa(), await empresa()];
      const [noClique, semHora, saiu] = [horasAtras(5), horasAtras(4), horasAtras(3)];
      await registrar(a.t, { acao: 'reabriu_canal', loja: a.lojas[0], em: noClique, quando: horasAtras(4.9) });
      await registrar(a.t, { acao: 'reabriu_canal', canal: 'food99', quando: semHora }); // o servidor de loja antigo não manda a hora: vale a da linha
      await registrar(a.t, { acao: 'pausa_no_canal_nao_vale', causa: 'saiu_do_canal', loja: a.lojas[1], em: saiu });
      for (const causa of ['outra_hora', 'aberta_no_canal', undefined]) await registrar(a.t, { acao: 'pausa_no_canal_nao_vale', causa, em: saiu });
      await registrar(a.t, { acao: 'pausou_canal', em: saiu });
      await registrar(a.t, { acao: 'reabriu_canal', canal: 'cardapio', em: saiu });
      await registrar(a.t, { acao: 'reabriu_canal', em: horasAtras(37), quando: horasAtras(37) });
      await registrar(b.t, { acao: 'reabriu_canal', em: saiu });

      expect(quando(await lerReaberturas(db, [a.t, a.t], agora()))).toEqual(
        [['ifood', a.lojas[0], noClique.toISOString()], ['food99', null, semHora.toISOString()], ['ifood', a.lojas[1], saiu.toISOString()]].sort(),
      );
      expect((await lerReaberturas(db, [a.t, b.t], agora())).filter((r) => r.tenantId === b.t)).toHaveLength(1);
      const semBanco = { execute: jest.fn() };
      expect(await lerReaberturas(semBanco, [], agora())).toEqual([]);
      expect(semBanco.execute).not.toHaveBeenCalled();
    });

    it('a pausa que a lista do iFood já mostrou: só esta pausa, com este id, desde 13 horas antes dela', async () => {
      const [a, b] = [await empresa(), await empresa()];
      const [pausa, outra] = [randomUUID(), randomUUID()];
      const pausadoEm = horasAtras(1);
      const apareceu = (p: Partial<Parameters<typeof pausaApareceuNoIfood>[1]> = {}) =>
        pausaApareceuNoIfood(db, { tenantId: a.t, id: pausa, pausadoEm, idNoIfood: 'int-1', ...p }, agora());
      expect(await apareceu()).toBe(false);
      await registrar(a.t, { acao: 'pausa_no_canal_conferida', entidade: outra, idNoIfood: 'int-1' });
      await registrar(b.t, { acao: 'pausa_no_canal_conferida', entidade: pausa, idNoIfood: 'int-1' });
      await registrar(a.t, { acao: 'pausa_no_canal_conferida', entidade: pausa, idNoIfood: 'int-0' }); // a de antes, na mesma linha
      await registrar(a.t, { acao: 'pausa_no_canal_nao_vale', entidade: pausa, idNoIfood: 'int-1' });
      await registrar(a.t, { acao: 'pausa_no_canal_conferida', entidade: pausa, idNoIfood: 'int-1', quando: horasAtras(15) }); // antes de ela existir
      expect(await apareceu()).toBe(false);
      await registrar(a.t, { acao: 'pausa_no_canal_conferida', entidade: pausa, idNoIfood: 'int-1' });
      expect([await apareceu(), await apareceu({ pausadoEm: null }), await apareceu({ idNoIfood: null }), await apareceu({ idNoIfood: 'int-2' })]).toEqual([true, true, false, false]);
      await expect(pausaApareceuNoIfood({ execute: async () => Promise.reject(new Error('caiu')) }, { tenantId: a.t, id: pausa, pausadoEm, idNoIfood: 'int-1' }, agora())).rejects.toThrow('caiu');
    });
  });
});

describe('a equipe desta loja já reabriu este canal naquele dia fechado? (`reabriuNaqueleDia`)', () => {
  // A loja da noite (19:00–00:30, vira a meia-noite), fechada em 24/12 e em 31/12.
  const NOITE = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '19:00', fecha: '00:30', ativo: true }));
  const FECHADOS = ['2026-12-24', '2026-12-31'].map((data) => ({
    data, dataFim: null, nome: 'Fechada', funcionamento: 'fechada' as const, abre: null, fecha: null, conjunto: 'todos' as const, pausarCanais: true,
  }));
  const as = (quando: string): Date => new Date(`2026-12-${quando}:00-03:00`);
  const LOJA = { tenantId: 'A', unidadeId: 'centro', canais: ['ifood'] };
  const reabriu = (r: Partial<Reabertura>, loja: Partial<typeof LOJA> = {}) =>
    reabriuNaqueleDia([{ tenantId: 'A', unidadeId: 'centro', canal: 'ifood', em: as('24T19:40'), ...r }], { ...LOJA, ...loja }, '2026-12-24', NOITE, FECHADOS);

  it('a noite inteira do dia fechado conta, com a madrugada dela; a véspera, o dia seguinte e o outro dia fechado, não', () => {
    for (const em of ['24T10:00', '24T19:40', '25T00:10']) expect({ em, reabriu: reabriu({ em: as(em) }) }).toEqual({ em, reabriu: true });
    for (const em of ['23T22:00', '24T00:10', '25T10:00', '25T19:40', '31T19:40']) expect({ em, reabriu: reabriu({ em: as(em) }) }).toEqual({ em, reabriu: false });
  });

  it('só desta empresa, desta loja (ou da empresa inteira) e deste canal', () => {
    expect(reabriu({ unidadeId: null })).toBe(true);
    expect(reabriu({ canal: 'food99' }, { canais: ['ifood', 'food99'] })).toBe(true); // a Anota AI olha os dois
    expect([reabriu({ unidadeId: 'praia' }), reabriu({ tenantId: 'B' }), reabriu({ canal: 'food99' })]).toEqual([false, false, false]);
    expect(reabriuNaqueleDia([], LOJA, '2026-12-24', NOITE, FECHADOS)).toBe(false);
  });

  it('a hora que não se leu não é reabertura', () => {
    expect(reabriu({ em: new Date('não sei') })).toBe(false);
  });
});
