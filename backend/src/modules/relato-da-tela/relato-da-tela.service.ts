import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { hojeISO } from '../../common/data';
import { juntarRelatos, lerRelatos } from './relato-da-tela';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Teto de linhas NOVAS por dia: passou dele, o relato de uma chave nova se ignora (a chave que já existe segue contando). */
export const LINHAS_NOVAS_POR_DIA = 300;

// A lista vai ao Postgres como UM parâmetro, no formato de matriz em texto (`{"a","b"}`): o drizzle expande a lista JS em
// vários parâmetros, e o `::text[]` recusava ("matriz mal formada"). Aspas e barras escapadas.
const matrizDeTexto = (xs: string[]): string => `{${xs.map((x) => `"${x.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`;
const matrizDeInteiros = (xs: number[]): string => `{${xs.map((x) => String(Math.trunc(x))).join(',')}}`;

/**
 * A contagem dos relatos da política de segurança da tela (A33; mig 587 `@cloud-only`). Uma gravação por chamada, com os
 * relatos iguais juntados antes (V135); a data vem do serviço, no fuso da operação (V46). O relato nunca dá erro a quem o
 * mandou: o navegador não faz nada com a resposta, e a falha fica só no log.
 */
@Injectable()
export class RelatoDaTelaService {
  private readonly log = new Logger(RelatoDaTelaService.name);

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Grava os relatos do corpo; devolve quantos entraram na conta (o teste confere). */
  async registrar(corpo: unknown, dia: string = hojeISO()): Promise<number> {
    const juntos = juntarRelatos(lerRelatos(corpo));
    if (!juntos.length) return 0;
    try {
      const r: any = await this.db.execute(sql`
        insert into csp_relato as c (dia, diretiva, bloqueado, pagina, contagem)
        select ${dia}::date, n.diretiva, n.bloqueado, n.pagina, n.quantos
          from unnest(${matrizDeTexto(juntos.map((j) => j.diretiva))}::text[], ${matrizDeTexto(juntos.map((j) => j.bloqueado))}::text[],
                      ${matrizDeTexto(juntos.map((j) => j.pagina))}::text[], ${matrizDeInteiros(juntos.map((j) => j.quantos))}::int[])
               as n(diretiva, bloqueado, pagina, quantos)
         where exists (select 1 from csp_relato e
                        where e.dia = ${dia}::date and e.diretiva = n.diretiva and e.bloqueado = n.bloqueado and e.pagina = n.pagina)
            or (select count(*) from csp_relato d where d.dia = ${dia}::date) < ${LINHAS_NOVAS_POR_DIA}
        on conflict (dia, diretiva, bloqueado, pagina)
        do update set contagem = c.contagem + excluded.contagem, ultimo_em = clock_timestamp()
      `);
      return Number(r?.rowCount ?? 0);
    } catch (e) {
      this.log.warn(`relato da política da tela não gravado: ${(e as Error)?.message ?? e}`);
      return 0;
    }
  }
}
