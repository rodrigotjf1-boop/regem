import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TETO DE CHAMADAS AO CÁLCULO DA SECULLUM (mig 588). O manual: "em cada uma das duas rotas [Calcular e
// Calcular/SomenteTotais], há um limite de tráfego definido, permitindo um total de 100 requisições por hora para cada banco".
// O teto é do BANCO (duas empresas do Regem no mesmo banco dividem as 100), por rota, e conta a última hora corrida (a janela
// fixa deixaria passar 200 em uma hora corrida se a Secullum contar assim [confirmar se a janela da Secullum é corrida ou do
// relógio]).
//
// V98: a vaga se RESERVA antes da chamada, sob a trava do banco e da rota, e a contagem é uma instrução NOVA depois da trava
// (no READ COMMITTED, a instrução que esperou a trava vê o que a outra gravou e confirmou). Contar e só depois gravar sem a
// trava deixa N reservas lerem o mesmo número e passarem juntas — o teste força esse cruzamento.

export const TETO_DO_CALCULO_POR_HORA = 100;

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

/** Reserva uma chamada à `rota` do banco. `true` = pode chamar agora; `false` = as 100 da hora já foram. */
export async function reservarChamada(
  db: any,
  p: { bancoId: number; rota: string; tenantId: string },
  teto = TETO_DO_CALCULO_POR_HORA,
): Promise<boolean> {
  return db.transaction(async (tx: any) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`secullum:${p.bancoId}:${p.rota}`}, 0))`);
    const r = linhas(
      await tx.execute(sql`
        insert into secullum_chamada (banco_id, rota, tenant_id)
        select ${p.bancoId}::bigint, ${p.rota}::text, ${p.tenantId}::uuid
         where (select count(*) from secullum_chamada
                 where banco_id = ${p.bancoId}::bigint and rota = ${p.rota}::text and em > now() - interval '1 hour') < ${teto}::int
        returning id`),
    );
    return r.length === 1;
  });
}

/** Quantas chamadas à `rota` o banco fez na última hora (o console). */
export async function chamadasNaHora(db: any, bancoId: number, rota: string): Promise<number> {
  const r = linhas(
    await db.execute(sql`
      select count(*)::int as n from secullum_chamada
       where banco_id = ${bancoId}::bigint and rota = ${rota}::text and em > now() - interval '1 hour'`),
  );
  return Number(r[0]?.n ?? 0);
}
