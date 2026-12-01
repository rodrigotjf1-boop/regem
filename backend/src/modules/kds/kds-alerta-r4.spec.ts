import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { KdsAlertaService } from './kds-alerta.service';
import { AlertaKdsService } from './alerta-kds.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO KDS, RODADA 4 — o motor dos alertas cadastrados:
//  • KDS-R4-09: o TESTE de um alerta ("Testar") que espera o Ciente não pode calar o primeiro aviso de verdade da regra
//    ("primeiro pedido da loja": o teste fica pendente, 10 min depois chega o pedido — antes, zero aviso real);
//  • KDS-R1-27: dois agendadores (dois processos do mesmo lado) que leram a regra ANTES de o 1º aviso ser gravado publicavam
//    dois avisos (ids distintos, duas linhas esperando o Ciente). A emissão é reservada pela chave do estado lido.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-alerta-r4.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(90_000);

descrever('Alertas do KDS — rodada 4 (Postgres)', () => {
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const auditoria = { registrar: async () => undefined } as any;
  const empresas: string[] = [];

  async function empresa() {
    const T = randomUUID();
    const A = randomUUID();
    empresas.push(T);
    await q(`insert into empresa (id, nome) values ($1,'alertas kds r4')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome, timezone) values ($1,$2,'Loja A','America/Sao_Paulo')`, [A, T]);
    return { T, A };
  }
  // O agendador com os avisos que ELE emitiu (só desta empresa — no CI o banco é dividido). Sem `guardar`, os avisos ficam só
  // anotados (o teste os guarda depois, para simular as duas leituras ANTES da 1ª gravação).
  const motor = (T: string, emitidos: any[]) =>
    new KdsAlertaService(
      db,
      {
        emit: (n: string, d: any) => {
          if (n === 'kds.alerta.sistema' && d.tenantId === T) emitidos.push(d);
          return true;
        },
      } as any,
      auditoria,
    );
  // O serviço dos avisos guardados, com o que foi às telas desta empresa.
  const guardador = (T: string, telas: any[]) =>
    new AlertaKdsService(db, {
      emit: (n: string, d: any) => {
        if (n === 'kds.alerta.mostrar' && d.tenantId === T) telas.push(d);
        return true;
      },
    } as any);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['kds_alerta_config', 'alerta_kds', 'pedido_externo', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  it('KDS-R4-09: o "Testar" pendente de Ciente não cala o primeiro aviso real da regra (pedido chega 10 min depois)', async () => {
    const { T, A } = await empresa();
    const telas: any[] = [];
    const guardar = guardador(T, telas);
    const emitidos: any[] = [];
    const svc = motor(T, emitidos);
    const c = await svc.criar(T, null, {
      titulo: 'Primeiro pedido da loja', unidadeId: A, tipo: 'condicional', ateCiente: true, duracaoSeg: 60,
      condicao: { fonte: 'pedidos_total', operador: '>=', limiar: 1 },
    });
    try {
      // o gestor testa o alerta: o aviso de teste vai às telas e fica esperando o Ciente
      await svc.testar(T, c.id);
      expect(emitidos).toHaveLength(1);
      await guardar.aoAvisoDoSistema(emitidos[0]);
      expect(telas).toHaveLength(1);
      // 10 min depois (ninguém deu Ciente no teste), chega o primeiro pedido da loja
      await q(`update alerta_kds set criado_em = now() - interval '10 minutes' where tenant_id = $1`, [T]);
      await q(`insert into pedido_externo (tenant_id, unidade_id, status, tipo) values ($1,$2,'confirmado','retirada')`, [T, A]);
      emitidos.length = 0;
      await (svc as any).umaVolta();
      // antes: o agendador achava o aviso de TESTE como se a regra já tivesse avisado — zero aviso real
      expect(emitidos.map((e) => e.titulo)).toEqual(['Primeiro pedido da loja (1)']);
      await guardar.aoAvisoDoSistema(emitidos[0]);
      const linhas = await q(`select ref, origem, ciente_em from alerta_kds where tenant_id = $1 order by criado_em`, [T]);
      expect(linhas.map((l: any) => l.origem)).toEqual(['Alertas da loja · teste', 'Alertas da loja · condicional']);
      // o teste tem identidade própria; o aviso real é o da regra
      expect(linhas[0].ref).not.toBe(`alerta:${c.id}`);
      expect(linhas[1].ref).toBe(`alerta:${c.id}`);
      expect(telas).toHaveLength(2);
    } finally {
      await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
    }
  });

  it('KDS-R4-09: o aviso de teste gravado antes desta versão (ref da regra, origem "· teste") também não cala o real', async () => {
    const { T, A } = await empresa();
    const emitidos: any[] = [];
    const svc = motor(T, emitidos);
    const c = await svc.criar(T, null, {
      titulo: 'Primeiro pedido', unidadeId: A, tipo: 'condicional', ateCiente: true,
      condicao: { fonte: 'pedidos_total', operador: '>=', limiar: 1 },
    });
    try {
      await q(
        `insert into alerta_kds (id, tenant_id, unidade_id, tipo, origem, titulo, fica, ref, lado, criado_em)
         values ($1,$2,$3,'loja','Alertas da loja · teste','Primeiro pedido',true,$4,'nuvem', now() - interval '10 minutes')`,
        [randomUUID(), T, A, `alerta:${c.id}`],
      );
      await q(`insert into pedido_externo (tenant_id, unidade_id, status, tipo) values ($1,$2,'confirmado','retirada')`, [T, A]);
      await (svc as any).umaVolta();
      expect(emitidos.map((e) => e.titulo)).toEqual(['Primeiro pedido (1)']);
    } finally {
      await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
    }
  });

  // KDS-R4-10: o aviso da Chapa espera o Ciente; 300 informativos mais novos na mesma loja em 24 h. Antes o servidor mandava os 300
  // mais novos e a TELA filtrava: "Sem ciente" dava 0 (com 299 dava 1), e a consulta dos pendentes ainda achava 1.
  it.each([299, 300])('KDS-R4-10: com %i informativos mais novos, "Sem ciente" acha o aviso da Chapa — o mesmo dos pendentes', async (n) => {
    const { T, A } = await empresa();
    const [CHAPA, FRITA] = [randomUUID(), randomUUID()];
    const telas: any[] = [];
    const svc = guardador(T, telas);
    const pendente = randomUUID();
    await q(
      `insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, prioridade, fica, kds_ids, lado, criado_em)
       values ($1,$2,$3,'loja','Trocar o óleo da Chapa','danger',true,$4::uuid[],'nuvem', now() - interval '2 hours')`,
      [pendente, T, A, [CHAPA]],
    );
    await q(
      `insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, prioridade, fica, lado, criado_em)
       select gen_random_uuid(), $1, $2, 'loja', 'Informativo ' || i, 'info', false, 'nuvem', now() - interval '1 hour' + i * interval '1 second'
         from generate_series(1, $3::int) i`,
      [T, A, n],
    );
    // um urgente da Fritadeira sem Ciente: nesta tela (a Chapa) é "não mostrado", nunca "sem Ciente"
    await q(
      `insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, prioridade, fica, kds_ids, lado)
       values (gen_random_uuid(),$1,$2,'loja','Só da Fritadeira','danger',true,$3::uuid[],'nuvem')`,
      [T, A, [FRITA]],
    );
    const tipos = ['loja', 'farol', 'pausa', 'estoque', 'chegou'];
    const h: any = await svc.historico(T, A, undefined, { kdsId: CHAPA, tipos, situacao: 'sem' });
    const semCiente = (a: any) => a.fica && !a.ciente && (!a.kds || a.kds.includes(CHAPA)) && tipos.includes(a.tipo);
    expect(h.avisos.filter(semCiente).map((a: any) => a.id)).toEqual([pendente]);
    expect(h.contagem).toEqual({ todos: n + 2, urg: 2, sem: 1, nao: 1 });
    // a MESMA conta da consulta dos pendentes (a tela recarregada)
    const p = await svc.pendentes(T, A, { kdsId: CHAPA, tipos });
    expect(p.map((a) => a.id)).toEqual([pendente]);
    // "Todos": 300 por página e a seguinte — o aviso da Chapa (o mais antigo) está numa delas
    const p1: any = await svc.historico(T, A, undefined, { kdsId: CHAPA, tipos });
    expect(p1.avisos).toHaveLength(300);
    const ids = new Set(p1.avisos.map((a: any) => a.id));
    if (n + 2 > 300) {
      expect(p1.proximo).toBe(p1.avisos[299].id);
      const p2: any = await svc.historico(T, A, undefined, { kdsId: CHAPA, tipos, antes: p1.proximo });
      expect(p2.avisos).toHaveLength(n + 2 - 300);
      expect(p2.proximo).toBeNull();
      for (const a of p2.avisos) {
        expect(ids.has(a.id)).toBe(false); // nada repetido entre as páginas
        ids.add(a.id);
      }
    }
    expect(ids.has(pendente)).toBe(true);
    expect(ids.size).toBe(n + 2);
  });

  it('KDS-R1-27: dois agendadores que leram a regra antes da 1ª gravação publicam UM aviso (uma linha esperando o Ciente)', async () => {
    const { T, A } = await empresa();
    const telas: any[] = [];
    const guardar = guardador(T, telas);
    const [e1, e2]: any[][] = [[], []];
    const [um, dois] = [motor(T, e1), motor(T, e2)];
    const c = await um.criar(T, null, {
      titulo: 'Conferir bancada', unidadeId: A, tipo: 'condicional', duracaoSeg: 90, ateCiente: true,
      condicao: { fonte: 'pedidos_total', operador: '<', limiar: 1 },
    });
    const linhas = () => q(`select id, ciente_em from alerta_kds where tenant_id = $1 and ref = $2 order by criado_em`, [T, `alerta:${c.id}`]);
    try {
      // as duas voltas leem a regra e o "ainda no ar" ANTES de qualquer gravação
      await (um as any).umaVolta();
      await (dois as any).umaVolta();
      expect(e1).toHaveLength(1);
      expect(e2).toHaveLength(1);
      // agora as duas gravam e publicam (em paralelo)
      await Promise.all([guardar.aoAvisoDoSistema(e1[0]), guardar.aoAvisoDoSistema(e2[0])]);
      // antes: dois ids, duas linhas esperando o Ciente, dois avisos nas telas
      expect(await linhas()).toHaveLength(1);
      expect(telas).toHaveLength(1);
      // depois do Ciente e do intervalo, a condição que segue valendo avisa de novo — com OUTRA linha
      await guardar.ciente(T, (await linhas())[0].id, { nome: 'Ana' });
      await q(`update alerta_kds set criado_em = now() - interval '200 seconds' where tenant_id = $1`, [T]);
      e1.length = 0;
      e2.length = 0;
      const [tres, quatro] = [motor(T, e1), motor(T, e2)];
      await (tres as any).umaVolta();
      await (quatro as any).umaVolta();
      await Promise.all([guardar.aoAvisoDoSistema(e1[0]), guardar.aoAvisoDoSistema(e2[0])]);
      expect(await linhas()).toHaveLength(2);
      expect(telas).toHaveLength(2);
    } finally {
      await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
    }
  });
});
