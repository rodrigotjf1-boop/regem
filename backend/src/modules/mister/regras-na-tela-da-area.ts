import { sql } from 'drizzle-orm';
import { linhas, type Executor } from '../cozinha/cozinha.comum';
import { regraQueVale, type Destino, type RegraDoAviso, type TipoDeAviso } from './mister-avisos.regras';

// "QUEM RECEBE", NA TELA DE UMA ÁREA. É a mesma escolha de Mister › Avisos e relatórios, dita do jeito da área: quem muda num lugar vê no outro. Por
// isso se grava na regra de cada aviso, e só muda o que a pessoa escolheu: o resto da regra fica como a empresa deixou.

export type RegrasDosAvisos<T extends TipoDeAviso> = Record<T, RegraDoAviso>;

/** Sem nada salvo, o que já sai. */
export const regrasDeFabrica = <T extends TipoDeAviso>(tipos: readonly T[]): RegrasDosAvisos<T> => Object.fromEntries(tipos.map((t) => [t, regraQueVale(t, null)])) as RegrasDosAvisos<T>;

export const vaiPara = (r: RegraDoAviso, quem: Destino): boolean => r.ligado && r.destinos.includes(quem);

/** Um destino a mais ou a menos. Sem ninguém, o aviso desliga e guarda os destinos; ao ligar de novo, só quem foi escolhido recebe. */
export function comODestino(r: RegraDoAviso, quem: Destino, recebe: boolean): RegraDoAviso {
  if (vaiPara(r, quem) === recebe) return r;
  const destinos = [...(r.ligado ? r.destinos : []).filter((d) => d !== quem), ...(recebe ? [quem] : [])];
  return destinos.length ? { ...r, ligado: true, destinos } : { ...r, ligado: false };
}

/** `travar`: dentro da transação que grava, para a tela do Mister e a da área não se desfazerem. */
export async function lerAsRegras<T extends TipoDeAviso>(ex: Executor, tenantId: string, tipos: readonly T[], travar = false): Promise<RegrasDosAvisos<T>> {
  const r = regrasDeFabrica(tipos);
  const lidas = linhas(
    await ex.execute(sql`
      select tipo, ligado, destinos, escala_min as "escalaMin", escala_para as "escalaPara", parametro
        from mister_aviso_regra where tenant_id = ${tenantId}::uuid and tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)})
       order by tipo ${travar ? sql`for update` : sql``}`),
  );
  for (const { tipo, ...salva } of lidas) r[tipo as T] = regraQueVale(tipo as T, salva as never);
  return r;
}

/** Só a regra que mudou. */
export async function gravarAsRegras<T extends TipoDeAviso>(tx: Executor, u: { tenantId: string; colaboradorId?: string | null }, antes: RegrasDosAvisos<T>, depois: RegrasDosAvisos<T>): Promise<void> {
  for (const t of Object.keys(depois) as T[]) {
    const r = depois[t];
    if (r === antes[t]) continue;
    await tx.execute(sql`
      insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos, escala_min, escala_para, parametro, alterado_por, atualizado_em)
      values (${u.tenantId}::uuid, ${t}, ${r.ligado}, array(select jsonb_array_elements_text(${JSON.stringify(r.destinos)}::jsonb)), ${r.escalaMin}::integer,
              array(select jsonb_array_elements_text(${JSON.stringify(r.escalaPara)}::jsonb)), ${r.parametro}::integer, ${u.colaboradorId ?? null}::uuid, clock_timestamp())
      on conflict (tenant_id, tipo) do update
         set ligado = excluded.ligado, destinos = excluded.destinos, parametro = excluded.parametro, alterado_por = excluded.alterado_por, atualizado_em = excluded.atualizado_em`);
  }
}
