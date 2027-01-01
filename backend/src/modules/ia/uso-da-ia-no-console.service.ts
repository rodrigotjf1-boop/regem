import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { custoEstimadoUsd, periodoDoUso, PRECOS_LIDOS_EM, usoDaSoma } from './ia.regras';
import { RESULTADOS, resultadoDoRecurso } from './uso-por-resultado';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const seisCasas = (v: number): number => Math.round(v * 1_000_000) / 1_000_000;
/** As que mais gastaram vêm primeiro; a soma do topo é a de todas. */
export const EMPRESAS_NO_USO = 200;
const SOMAS = sql`
  sum(u.chamadas)::int as chamadas, sum(u.falhas)::int as falhas, sum(u.tokens_entrada)::float8 as entrada, sum(u.tokens_cache_escrita)::float8 as "cacheEscrita",
  sum(u.tokens_cache_escrita_1h)::float8 as "cacheEscrita1h", sum(u.tokens_cache_leitura)::float8 as "cacheLeitura", sum(u.tokens_saida)::float8 as saida`;

// O USO DA IA NO CONSOLE DA DMS (D-AG-79): o que saiu da tela da loja — o recurso, o modelo, as chamadas, as falhas, os tokens e o custo em dólar —, por
// empresa e período. Só números, nunca o texto de ninguém. Diretoria e Técnico (o controlador confere). A tela da loja lê `uso-da-ia.service.ts`.
@Injectable()
export class UsoDaIaNoConsoleService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async ler(p: { de?: unknown; ate?: unknown; empresa?: unknown }) {
    const periodo = periodoDoUso(p.de, p.ate, hojeISO());
    if ('erro' in periodo) throw new BadRequestException(periodo.erro);
    const empresa = typeof p.empresa === 'string' && p.empresa ? p.empresa : null;
    if (empresa && !UUID.test(empresa)) throw new BadRequestException('Escolha uma empresa da lista.');
    const noPeriodo = sql`u.dia between ${periodo.de}::date and ${periodo.ate}::date`;
    const [porEmpresa, detalhe] = await Promise.all([this.porEmpresa(noPeriodo), this.detalhe(empresa ? sql`${noPeriodo} and u.tenant_id = ${empresa}::uuid` : noPeriodo)]);
    return { ...periodo, empresa, precosLidosEm: PRECOS_LIDOS_EM, ...porEmpresa, itens: detalhe };
  }

  private async porEmpresa(noPeriodo: SQL) {
    const lidas = linhas(
      await this.db.execute(sql`
        select u.tenant_id::text as id, e.nome, u.modelo, u.origem, ${SOMAS}
          from ia_uso_dia u join empresa e on e.id = u.tenant_id
         where ${noPeriodo} group by 1, 2, 3, 4 order by 1, 3, 4`),
    );
    const m = new Map<string, { id: string; nome: string; chamadas: number; falhas: number; naChaveDelaUsd: number; naDaRegemUsd: number; semPreco: boolean }>();
    for (const l of lidas) {
      const x = m.get(l.id) ?? { id: l.id, nome: String(l.nome ?? ''), chamadas: 0, falhas: 0, naChaveDelaUsd: 0, naDaRegemUsd: 0, semPreco: false };
      const custo = custoEstimadoUsd(String(l.modelo), usoDaSoma(l));
      x.chamadas += Number(l.chamadas) || 0;
      x.falhas += Number(l.falhas) || 0;
      if (custo === null) x.semPreco = true;
      else if (l.origem === 'distribuicao') x.naDaRegemUsd += custo;
      else x.naChaveDelaUsd += custo;
      m.set(l.id, x);
    }
    const todas = [...m.values()].sort((a, b) => b.naChaveDelaUsd + b.naDaRegemUsd - (a.naChaveDelaUsd + a.naDaRegemUsd) || (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : a.id < b.id ? -1 : 1));
    const somar = (k: 'chamadas' | 'falhas' | 'naChaveDelaUsd' | 'naDaRegemUsd') => todas.reduce((s, x) => s + x[k], 0);
    return {
      total: { empresas: todas.length, chamadas: somar('chamadas'), falhas: somar('falhas'), naChaveDelasUsd: seisCasas(somar('naChaveDelaUsd')), naDaRegemUsd: seisCasas(somar('naDaRegemUsd')) },
      empresas: todas.slice(0, EMPRESAS_NO_USO).map((x) => ({ ...x, naChaveDelaUsd: seisCasas(x.naChaveDelaUsd), naDaRegemUsd: seisCasas(x.naDaRegemUsd) })),
    };
  }

  /** Cada recurso em cada modelo, de uma empresa ou de todas: o nome do código e o nome que a loja lê. */
  private async detalhe(filtro: SQL) {
    const lidas = linhas(
      await this.db.execute(sql`
        select u.recurso, u.provedor, u.modelo, u.origem, ${SOMAS}
          from ia_uso_dia u where ${filtro} group by 1, 2, 3, 4 order by 1, 3, 4`),
    );
    return lidas
      .map((l) => {
        const t = usoDaSoma(l);
        const custo = custoEstimadoUsd(String(l.modelo), t);
        return {
          recurso: String(l.recurso),
          naTelaDaLoja: RESULTADOS[resultadoDoRecurso(String(l.recurso))].nome,
          provedor: String(l.provedor),
          modelo: String(l.modelo),
          chave: l.origem === 'distribuicao' ? ('regem' as const) : ('empresa' as const),
          chamadas: Number(l.chamadas) || 0,
          falhas: Number(l.falhas) || 0,
          tokensEntrada: t.entrada + t.cacheEscrita + t.cacheLeitura,
          tokensEntradaDoCache: t.cacheLeitura,
          tokensSaida: t.saida,
          /** null: o modelo não está na tabela de preços. */
          custoUsd: custo === null ? null : seisCasas(custo),
        };
      })
      .sort((a, b) => (b.custoUsd ?? -1) - (a.custoUsd ?? -1) || (a.recurso < b.recurso ? -1 : a.recurso > b.recurso ? 1 : a.modelo < b.modelo ? -1 : 1));
  }
}
