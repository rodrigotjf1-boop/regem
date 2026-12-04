import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FidelidadeService } from './fidelidade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE PROMOÇÕES, RODADA 1 (04/12/2026) — os achados da FIDELIDADE, contra o Postgres e com o serviço de verdade:
//  • R1-11: o prêmio JÁ RESGATADO que passou do prazo sai da lista de prêmios prontos e dá desconto zero — o mesmo critério
//    ao listar e ao aplicar (antes a lista seguia oferecendo e a aplicação devolvia zero); no estado do cliente ele fica
//    'expirado' (o robô não o oferece);
//  • a irmã do R1-12: o relatório de resgates por período é de dias da operação (Brasília), com o banco em UTC, fim exclusivo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('promo-r1-fidelidade-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const TEL = '21955550001';

descrever('fidelidade — achados da auditoria de Promoções R1 (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, options: '-c timezone=UTC' }); // a sessão da nuvem (V46)
  const db: any = drizzle(pool, { schema });
  const svc = new FidelidadeService(db);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['fidelidade_resgate', 'fidelidade_ponto', 'fidelidade_cliente', 'fidelidade_plano'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /** A empresa com um plano que dá R$ 5 de desconto (valor fixo). */
  async function loja(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste promo R1 fidelidade — ${nome}`]))[0].id as string;
    empresas.push(t);
    const plano = (
      await q(
        `insert into fidelidade_plano (tenant_id, nome, pontos_meta, recompensa_tipo, recompensa_valor) values ($1, 'Cartão', 10, 'valor_fixo', 5) returning id`,
        [t],
      )
    )[0].id as string;
    return { t, plano };
  }

  it('PROMO-R1-11: o prêmio resgatado que venceu sai da lista de prontos e não dá desconto — o mesmo critério ao listar e ao aplicar', async () => {
    const { t, plano } = await loja('R1-11');
    const id = (
      await q(
        `insert into fidelidade_resgate (tenant_id, plano_id, telefone, status, resgatado_em, prazo_em)
         values ($1, $2, $3, 'resgatado', now(), now() + interval '1 hour') returning id`,
        [t, plano, TEL],
      )
    )[0].id as string;
    // Antes do prazo: na lista e rende R$ 5 numa compra de R$ 30.
    expect((await svc.premiosParaUsar(t, TEL)).map((p: any) => p.id)).toEqual([id]);
    expect((await svc.avaliarPremio(t, id, TEL, [], 30)).desconto).toBe(5);
    // Passou do prazo: fora da lista (antes seguia lá) e desconto zero — a lista e a aplicação concordam.
    await q(`update fidelidade_resgate set prazo_em = now() - interval '1 minute' where id = $1`, [id]);
    expect(await svc.premiosParaUsar(t, TEL)).toEqual([]);
    expect((await svc.avaliarPremio(t, id, TEL, [], 30)).desconto).toBe(0);
    // No estado do cliente ele aparece como expirado (o robô só oferece 'disponivel' e 'resgatado').
    const st: any = await svc.statusCliente(t, TEL);
    expect(st.resgates.find((r: any) => r.id === id)?.status).toBe('expirado');
    // O prêmio resgatado sem prazo (indeterminado) segue valendo.
    const semPrazo = (
      await q(`insert into fidelidade_resgate (tenant_id, plano_id, telefone, status, resgatado_em) values ($1, $2, $3, 'resgatado', now()) returning id`, [
        t,
        plano,
        TEL,
      ])
    )[0].id as string;
    expect((await svc.premiosParaUsar(t, TEL)).map((p: any) => p.id)).toEqual([semPrazo]);
    expect(FidelidadeService.premioVencido(null)).toBe(false);
    expect(FidelidadeService.premioVencido(new Date(Date.now() - 1000))).toBe(true);
  });

  it('PROMO-R1-12 (irmã): o relatório de resgates de 04/12, com o banco em UTC, traz o das 23h30 do dia 04 e não o das 23h30 do dia 03', async () => {
    const { t, plano } = await loja('R1-12');
    const resgate = (quando: string) =>
      q(
        `insert into fidelidade_resgate (tenant_id, plano_id, telefone, status, resgatado_em) values ($1, $2, $3, 'resgatado', $4::timestamptz) returning id`,
        [t, plano, TEL, quando],
      ).then((r) => r[0].id as string);
    const noDia03 = await resgate('2026-12-03 23:30:00-03');
    const noDia04 = await resgate('2026-12-04 23:30:00-03');
    expect((await svc.relatorioPeriodo(t, '2026-12-04', '2026-12-04')).map((r) => r.id)).toEqual([noDia04]);
    expect((await svc.relatorioPeriodo(t, '2026-12-03', '2026-12-03')).map((r) => r.id)).toEqual([noDia03]);
    // O agrupado por dia também conta no dia de Brasília (antes: no dia da sessão — o das 23h30 caía no dia seguinte em UTC).
    expect(await svc.relatorioResgates(t, 'dia')).toEqual([
      { periodo: '2026-12-04', total: 1 },
      { periodo: '2026-12-03', total: 1 },
    ]);
    await expect(svc.relatorioPeriodo(t, '2026-12-05', '2026-12-04')).rejects.toThrow('depois do fim');
  });
});
