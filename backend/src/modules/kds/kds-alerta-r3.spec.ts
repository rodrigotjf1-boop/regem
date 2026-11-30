import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { KdsAlertaService, alvosDoAgendado } from './kds-alerta.service';
import { AlertaKdsService } from './alerta-kds.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO KDS, RODADA 3 — o motor dos alertas cadastrados:
//  • KDS-R3-06: a filial ARQUIVADA (e a com o módulo KDS desligado) não recebe o condicional nem o agendado;
//  • KDS-R1-17: com a leitura dos fusos falhando, o agendado da loja de Manaus não toca na hora de São Paulo — vale a última
//    leitura boa, e sem ela o agendado espera;
//  • KDS-R1-27: o condicional que pede "Ciente" não cria OUTRA linha quando o agendador reinicia dentro do intervalo, nem
//    enquanto o primeiro espera o Ciente.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-alerta-r3.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(90_000);

describe('alvosDoAgendado (regra pura) — rodada 3', () => {
  const lojas = new Map([['A', 'America/Manaus']]);
  it('não se sabe as lojas (leitura falhou, sem a última boa): espera — nunca o fuso padrão por engano', () => {
    expect(alvosDoAgendado({ unidadeId: 'A' }, undefined)).toEqual([]);
    expect(alvosDoAgendado({ unidadeId: null }, undefined)).toEqual([]);
  });
  it('a loja do alerta fora do mapa (arquivada, KDS desligado) não recebe; a empresa sem loja toca no padrão', () => {
    expect(alvosDoAgendado({ unidadeId: 'B' }, lojas)).toEqual([]);
    expect(alvosDoAgendado({ unidadeId: 'A' }, lojas)).toEqual([{ unidadeId: 'A', fuso: 'America/Manaus' }]);
    expect(alvosDoAgendado({ unidadeId: null }, null as any)).toEqual([{ unidadeId: null, fuso: 'America/Sao_Paulo' }]);
    expect(alvosDoAgendado({ unidadeId: null }, new Map())).toEqual([]); // todas com o KDS desligado
  });
});

descrever('Alertas do KDS — rodada 3 (Postgres)', () => {
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const auditoria = { registrar: async () => undefined } as any;
  const empresas: string[] = [];

  async function empresa(lojas: { nome: string; fuso?: string; arquivada?: boolean; kds?: boolean }[]) {
    const T = randomUUID();
    empresas.push(T);
    await q(`insert into empresa (id, nome) values ($1,'alertas kds r3')`, [T]);
    const ids: string[] = [];
    for (const l of lojas) {
      const id = randomUUID();
      ids.push(id);
      await q(`insert into unidade (id, tenant_id, nome, timezone, deleted_at) values ($1,$2,$3,$4,$5)`, [
        id, T, l.nome, l.fuso ?? 'America/Sao_Paulo', l.arquivada ? new Date() : null,
      ]);
      if (l.kds === false) await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1,$2,'kds',false)`, [T, id]);
    }
    return { T, ids };
  }
  // O agendador com os avisos que ELE emitiu (só desta empresa — no CI o banco é dividido).
  const motor = (T: string, emitidos: any[], guardar?: AlertaKdsService) => {
    const pendentes: Promise<any>[] = [];
    const svc = new KdsAlertaService(
      db,
      {
        emit: (n: string, d: any) => {
          if (n === 'kds.alerta.sistema' && d.tenantId === T) {
            emitidos.push(d);
            if (guardar) pendentes.push(guardar.aoAvisoDoSistema(d));
          }
          return true;
        },
      } as any,
      auditoria,
    );
    return { svc, esperar: () => Promise.all(pendentes) };
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['kds_alerta_config', 'alerta_kds', 'modulo_ativacao', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  it('KDS-R3-06: o condicional da rede ("menos de 1") avisa a filial ATIVA vazia — não a arquivada nem a com o KDS desligado', async () => {
    const { T, ids } = await empresa([{ nome: 'A ativa' }, { nome: 'B arquivada', arquivada: true }, { nome: 'C sem KDS', kds: false }]);
    const [A] = ids;
    const emitidos: any[] = [];
    const { svc } = motor(T, emitidos);
    await svc.criar(T, null, { titulo: 'Loja parada', tipo: 'condicional', condicao: { fonte: 'pedidos_total', operador: '<', limiar: 1 } });
    try {
      await (svc as any).umaVolta();
      expect(emitidos.map((e) => [e.unidadeId, e.titulo])).toEqual([[A, 'Loja parada (0)']]);
    } finally {
      await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
    }
  });

  it('KDS-R3-06: o agendado da filial arquivada (e da com o KDS desligado) não toca; o da ativa, sim', async () => {
    const { T, ids } = await empresa([{ nome: 'A ativa' }, { nome: 'B arquivada', arquivada: true }, { nome: 'C sem KDS', kds: false }]);
    const [A, B, C] = ids;
    const emitidos: any[] = [];
    const { svc } = motor(T, emitidos);
    (svc as any).agora = () => new Date('2026-11-28T13:00:00Z'); // 10:00 em São Paulo
    for (const [loja, titulo] of [[A, 'Abrir A'], [B, 'Abrir B'], [C, 'Abrir C']])
      await svc.criar(T, null, { titulo, unidadeId: loja, tipo: 'agendado', horarios: ['10:00'] });
    try {
      await (svc as any).umaVolta();
      expect(emitidos.map((e) => e.titulo)).toEqual(['Abrir A']);
    } finally {
      await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
    }
  });

  it('KDS-R1-17: a leitura dos fusos falha — sem a última boa o agendado de Manaus ESPERA; com ela, toca na hora de Manaus', async () => {
    const { T, ids } = await empresa([{ nome: 'Manaus', fuso: 'America/Manaus' }]);
    const [MAO] = ids;
    const emitidos: any[] = [];
    const { svc } = motor(T, emitidos);
    await svc.criar(T, null, { titulo: 'Manaus 00:30', unidadeId: MAO, tipo: 'agendado', horarios: ['00:30'] });
    const falhar = () => jest.spyOn(svc, 'fusosDasLojas').mockRejectedValueOnce(new Error('conexão caiu'));
    try {
      // 03:30Z = 00:30 em São Paulo e 23:30 (do dia anterior) em Manaus. Antes: sem os fusos valia São Paulo e TOCAVA.
      (svc as any).agora = () => new Date('2026-11-28T03:30:00Z');
      falhar();
      await (svc as any).umaVolta();
      expect(emitidos).toEqual([]);
      // uma volta boa guarda as lojas; a seguinte falha e usa a última boa — às 03:30Z continua não tocando
      (svc as any).agora = () => new Date('2026-11-28T03:31:00Z');
      await (svc as any).umaVolta();
      (svc as any).agora = () => new Date('2026-11-28T03:30:00Z');
      falhar();
      await (svc as any).umaVolta();
      expect(emitidos).toEqual([]);
      // às 04:30Z (00:30 em Manaus), com a leitura falhando de novo: toca pela última leitura boa
      (svc as any).agora = () => new Date('2026-11-28T04:30:00Z');
      falhar();
      await (svc as any).umaVolta();
      expect(emitidos.map((e) => [e.unidadeId, e.titulo])).toEqual([[MAO, 'Manaus 00:30']]);
    } finally {
      jest.restoreAllMocks();
      await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
    }
  });

  // KDS-R2-10 (rodada 3): só a 1ª gravação do "já mostrei" falhou; depois uma volta saudável SEM aviso novo — o recibo seguia
  // vazio no banco e o reinício dentro da janela mostrava o mesmo aviso outra vez, com som.
  it('KDS-R2-10: a gravação do "já mostrei" que falhou é refeita na volta seguinte, mesmo sem aviso novo — o reinício não repete', async () => {
    const { T, ids } = await empresa([{ nome: 'Loja' }]);
    const [L] = ids;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    const id = randomUUID();
    await q(`insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, lado, entregar_na_loja) values ($1,$2,$3,'farol','Farol — reinício','nuvem',true)`, [
      id, T, L,
    ]);
    const mostrados: string[] = [];
    const emissor = { emit: (n: string, d: any) => (n === 'kds.alerta.mostrar' && mostrados.push(d.id), true) } as any;
    // a 1ª gravação do recibo falha (o banco recusou a escrita); o resto vai ao banco de verdade
    let falhar = 1;
    const texto = (x: any) => {
      try {
        return String(db.dialect.sqlToQuery(x).sql);
      } catch {
        return '';
      }
    };
    const dbGravacaoFalha = new Proxy(db, {
      get(alvo: any, prop: string | symbol) {
        if (prop !== 'execute') return alvo[prop];
        return (...a: any[]) =>
          /insert into sync_state/i.test(texto(a[0])) && falhar-- > 0 ? Promise.reject(new Error('gravação recusada')) : alvo.execute(...a);
      },
    });
    const ehEdge = process.env.EDGE_MODE;
    process.env.EDGE_MODE = 'true';
    try {
      const antes = new AlertaKdsService(dbGravacaoFalha, emissor);
      await antes.mostrarOsQueDesceram(); // mostrou; o recibo NÃO ficou
      expect(mostrados).toContain(id);
      await antes.mostrarOsQueDesceram(); // volta saudável, sem aviso novo: refaz a gravação pendente
      mostrados.length = 0;
      const depoisDoReinicio = new AlertaKdsService(db, emissor);
      await depoisDoReinicio.mostrarOsQueDesceram();
      expect(mostrados).not.toContain(id); // antes: o mesmo aviso ia às telas de novo
    } finally {
      if (ehEdge === undefined) delete process.env.EDGE_MODE;
      else process.env.EDGE_MODE = ehEdge;
    }
  });

  it('KDS-R1-27: o condicional de 90 s que pede "Ciente" não repete no reinício nem enquanto o primeiro espera o Ciente', async () => {
    const { T, ids } = await empresa([{ nome: 'A' }]);
    const [A] = ids;
    const guardar = new AlertaKdsService(db, { emit: () => true } as any);
    const emitidos: any[] = [];
    const um = motor(T, emitidos, guardar);
    const c = await um.svc.criar(T, null, {
      titulo: 'Conferir bancada', unidadeId: A, tipo: 'condicional', duracaoSeg: 90, ateCiente: true,
      condicao: { fonte: 'pedidos_total', operador: '<', limiar: 1 },
    });
    const linhas = async () => (await q(`select id, ciente_em from alerta_kds where tenant_id = $1 and ref = $2 order by criado_em`, [T, `alerta:${c.id}`]));
    try {
      await (um.svc as any).umaVolta();
      await um.esperar();
      expect(await linhas()).toHaveLength(1);
      // reiniciou logo depois (memória vazia), a contagem igual: não cria outra linha (antes: duas pendentes de Ciente)
      const dois = motor(T, emitidos, guardar);
      await (dois.svc as any).umaVolta();
      await dois.esperar();
      expect(await linhas()).toHaveLength(1);
      // passou do intervalo (90 s + 60 s), mas o primeiro ainda espera o Ciente: também não
      await q(`update alerta_kds set criado_em = now() - interval '200 seconds' where tenant_id = $1`, [T]);
      const tres = motor(T, emitidos, guardar);
      await (tres.svc as any).umaVolta();
      await tres.esperar();
      expect(await linhas()).toHaveLength(1);
      // depois do Ciente (e do intervalo), a condição que continua valendo toca de novo
      await guardar.ciente(T, (await linhas())[0].id, { nome: 'Ana' });
      const quatro = motor(T, emitidos, guardar);
      await (quatro.svc as any).umaVolta();
      await quatro.esperar();
      expect(await linhas()).toHaveLength(2);
    } finally {
      await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
    }
  });
});
