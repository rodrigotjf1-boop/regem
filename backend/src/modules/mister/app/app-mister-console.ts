import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Injectable, Param, Post, Query, UseGuards } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { aparelhoVale } from '../../../auth/sessao-do-app-do-mister';
import { appDoMisterLigado } from '../../../common/app-do-mister';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { inserirAuditoriaDaDistribuicao, type AutorDaDistribuicao } from '../../distribuicao/distribuicao-auditoria';
import { DistCtx, DistribuicaoGuard, DistUser, PerfilDist, PerfilDistGuard } from '../../distribuicao/distribuicao.guard';
import { recusa, UUID } from './app-mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const NO_MAXIMO = 50;
const DENUNCIAS = 30;

/**
 * O APLICATIVO DO MISTER NO CONSOLE DA DMS: liberar cada empresa e ver quantos usam. Só contagens: nunca o nome de quem usa, o número,
 * o celular nem o que foi dito. Da denúncia, a empresa, o dia e o motivo que a pessoa escreveu para nós.
 */
@Injectable()
export class AppMisterConsoleService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private async ler(filtro: ReturnType<typeof sql>) {
    return linhas(
      await this.db.execute(sql`
        select e.id::text as id, e.nome, coalesce(x.liberado, false) as liberado, x.liberado_em as "liberadoEm", x.por,
               c.pessoas, c.celulares, c."naSemana"
          from empresa e
          left join app_mister_empresa x on x.tenant_id = e.id
          left join lateral (
            select count(distinct a.colaborador_id)::int as pessoas, count(*)::int as celulares,
                   count(distinct a.colaborador_id) filter (where a.usado_em > clock_timestamp() - interval '7 days')::int as "naSemana"
              from app_mister_aparelho a join mister_vinculo v on ${aparelhoVale()} where a.tenant_id = e.id) c on true
         where e.deleted_at is null and ${filtro}
         order by coalesce(x.liberado, false) desc, e.nome, e.id limit ${NO_MAXIMO}`),
    ).map((l) => ({
      id: l.id as string, nome: l.nome as string, liberado: !!l.liberado, liberadoEm: l.liberadoEm ? new Date(l.liberadoEm).toISOString() : null, por: l.por ?? null,
      pessoas: Number(l.pessoas ?? 0), celulares: Number(l.celulares ?? 0), naSemana: Number(l.naSemana ?? 0),
    }));
  }

  async tela(busca: unknown) {
    const b = typeof busca === 'string' ? busca.trim().slice(0, 80) : '';
    const parecido = `%${b.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    const [empresas, denuncias] = await Promise.all([
      this.ler(b ? sql`e.nome ilike ${parecido}` : sql`x.liberado`),
      this.db.execute(sql`
        select d.id::text as id, e.nome as empresa, d.motivo, d.criado_em as em from app_mister_denuncia d join empresa e on e.id = d.tenant_id
         order by d.criado_em desc limit ${DENUNCIAS}`),
    ]);
    return { ligado: appDoMisterLigado(), busca: b, empresas, noMaximo: NO_MAXIMO, denuncias: linhas(denuncias).map((d) => ({ ...d, em: new Date(d.em).toISOString() })) };
  }

  /** Libera ou tira o aplicativo de uma empresa. `visto` = como a tela a mostrava: mudou no meio, 409. Tirar não apaga nada. */
  async liberar(id: string, dto: any, autor: AutorDaDistribuicao) {
    if (!UUID.test(String(id))) throw recusa(HttpStatus.NOT_FOUND, 'Empresa não encontrada.', 'EMPRESA');
    if (typeof dto?.liberado !== 'boolean' || typeof dto?.visto !== 'boolean') throw recusa(HttpStatus.BAD_REQUEST, 'Diga se a empresa fica com o aplicativo ou sem ele.', 'LIBERADO');
    await this.db.transaction(async (tx: any) => {
      const [e] = linhas(await tx.execute(sql`select 1 from empresa where id = ${id}::uuid and deleted_at is null for share`));
      if (!e) throw recusa(HttpStatus.NOT_FOUND, 'Empresa não encontrada.', 'EMPRESA');
      await tx.execute(sql`insert into app_mister_empresa (tenant_id) values (${id}::uuid) on conflict (tenant_id) do nothing`);
      const [mudou] = linhas(
        await tx.execute(sql`
          update app_mister_empresa
             set liberado = ${dto.liberado}, liberado_em = case when ${dto.liberado} then clock_timestamp() end, por = ${autor?.nome ?? null}, atualizado_em = clock_timestamp()
           where tenant_id = ${id}::uuid and liberado = ${dto.visto} returning 1 as sim`),
      );
      if (!mudou) throw recusa(HttpStatus.CONFLICT, 'Esta empresa mudou desde que você abriu a tela. Confira de novo.', 'MUDOU');
      if (dto.liberado !== dto.visto) await inserirAuditoriaDaDistribuicao(tx, autor, dto.liberado ? 'liberou_app_do_mister' : 'tirou_app_do_mister', id, {});
    });
    return { empresa: (await this.ler(sql`e.id = ${id}::uuid`))[0] };
  }
}

@Controller('distribuicao/app-do-mister')
@CloudOnly()
@UseGuards(DistribuicaoGuard, PerfilDistGuard)
@PerfilDist('diretoria')
export class AppMisterConsoleController {
  constructor(private readonly console: AppMisterConsoleService) {}

  @Get()
  tela(@Query('busca') busca?: string) {
    return this.console.tela(busca);
  }

  @Post('empresas/:id')
  @HttpCode(200)
  liberar(@DistUser() u: DistCtx, @Param('id') id: string, @Body() dto: any) {
    return this.console.liberar(id, dto, u);
  }
}
