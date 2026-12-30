import { sql } from 'drizzle-orm';
import type { LeituraDoAplicativo } from '../cardapio/situacao-no-aplicativo';
import { linhas, sqlInstante, type Executor } from './comum';
import type { AppDeEntrega } from './perceber';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ÚLTIMA LEITURA BOA de cada coisa, e a falha mais nova, se houve (`aplicativo_leitura`). A falha nunca apaga a leitura: a tela diz a hora do
// que está mostrando, e quem compara usa a leitura boa com a idade dela. O cardápio não está aqui: ele é o de "Conferir com os apps".

export type De = AppDeEntrega | 'regem';
export type Fonte = 'loja' | 'horario' | 'vendas';
export type LeituraGuardada = { lidoEm: string | null; dados: any; tentadoEm: string | null; /** A tentativa mais nova não deu certo. */ falhou: boolean };
export type Leituras = { de(app: De, fonte: Fonte): LeituraGuardada };
const NUNCA: LeituraGuardada = { lidoEm: null, dados: null, tentadoEm: null, falhou: false };

/** As leituras de cada loja, numa consulta. */
export async function lerLeituras(ex: Executor, tenantId: string, lojaIds: readonly string[]): Promise<(lojaId: string) => Leituras> {
  const m = new Map<string, LeituraGuardada>();
  if (lojaIds.length)
    for (const l of linhas(
      await ex.execute(sql`
        select unidade_id::text as loja, aplicativo, fonte, ${sqlInstante(sql`lido_em`)} as lido_em, dados, ${sqlInstante(sql`tentado_em`)} as tentado_em, erro_em is not null as falhou
          from aplicativo_leitura
         where tenant_id = ${tenantId}::uuid and unidade_id in (${sql.join(lojaIds.map((id) => sql`${id}::uuid`), sql`, `)})`),
    ))
      m.set(`${l.loja}|${l.aplicativo}|${l.fonte}`, { lidoEm: l.lido_em ?? null, dados: l.dados, tentadoEm: l.tentado_em ?? null, falhou: l.falhou });
  return (lojaId) => ({ de: (app, fonte) => m.get(`${lojaId}|${app}|${fonte}`) ?? NUNCA });
}

type Onde = { tenantId: string; lojaId: string; app: De; fonte: Fonte };
/** A leitura nova. Só vence a guardada se for mais nova: duas voltas ao mesmo tempo não trazem a velha de volta. */
export async function gravarLeitura(ex: Executor, o: Onde, lidoEm: Date, dados: unknown): Promise<void> {
  const em = lidoEm.toISOString();
  await ex.execute(sql`
    insert into aplicativo_leitura as l (unidade_id, aplicativo, fonte, tenant_id, lido_em, dados, tentado_em)
    values (${o.lojaId}::uuid, ${o.app}, ${o.fonte}, ${o.tenantId}::uuid, ${em}::timestamptz, ${JSON.stringify(dados)}::jsonb, ${em}::timestamptz)
    on conflict (unidade_id, aplicativo, fonte) do update
       set lido_em = excluded.lido_em, dados = excluded.dados, tentado_em = excluded.tentado_em, erro_em = null
     where l.lido_em is null or l.lido_em < excluded.lido_em`);
}
/** Não respondeu, ou respondeu de um jeito que não se entende. */
export async function gravarFalha(ex: Executor, o: Onde, quando: Date): Promise<void> {
  const em = quando.toISOString();
  await ex.execute(sql`
    insert into aplicativo_leitura as l (unidade_id, aplicativo, fonte, tenant_id, tentado_em, erro_em)
    values (${o.lojaId}::uuid, ${o.app}, ${o.fonte}, ${o.tenantId}::uuid, ${em}::timestamptz, ${em}::timestamptz)
    on conflict (unidade_id, aplicativo, fonte) do update set tentado_em = excluded.tentado_em, erro_em = excluded.erro_em
     where l.lido_em is null or l.lido_em < excluded.erro_em`);
}

/** A loja no aplicativo, pela última leitura. A de antes de a pausa do Regem sair de lá não vale: ela ainda mostra a pausa. */
export function lojaNoApp(l: LeituraGuardada, pausaAcabou: string | undefined): LeituraDoAplicativo | null {
  const dados = l.dados as LeituraDoAplicativo | null;
  return dados && l.lidoEm && !(pausaAcabou && l.lidoEm < pausaAcabou) ? { ...dados, em: l.lidoEm } : null;
}
