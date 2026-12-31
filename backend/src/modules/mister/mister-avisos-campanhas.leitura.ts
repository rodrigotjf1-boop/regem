import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import type { DrizzleDB } from '../../db/drizzle.module';
import { linhas, listaPg } from '../campanhas-com-teto/campanhas.comum';
import { mesDe } from '../campanhas-com-teto/teto.service';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { situacaoDoTeto, TIPOS_DAS_CAMPANHAS } from './mister-avisos-campanhas';
import { comoEsta } from './mister-avisos-fiscal';
import type { Situacao } from './mister-avisos.regras';
import { avisosVistos, semTabela, type VistoDaEmpresa } from './mister-fiscal-avisos.service';

// O TETO DAS CAMPANHAS para a volta dos avisos (a regra está em `mister-avisos-campanhas.ts`). Só lê o que a conta do mês já gravou. O que não deu
// para ler agora fica como está: não fecha nem lembra (V37).

const logger = new Logger('MisterAvisos');

export async function situacoesDasCampanhasNaVolta(db: DrizzleDB, soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
  if (!campanhasComTeto()) return []; // desligado: o que estava aberto fecha calado
  let vistos: VistoDaEmpresa[] = [];
  try {
    vistos = await avisosVistos(db, TIPOS_DAS_CAMPANHAS, soEmpresas);
    const chegaram = linhas(await db.execute(sql`
      select t.tenant_id::text as "tenantId", to_char(m.mes, 'YYYY-MM-DD') as mes, t.teto_centavos::int as centavos,
             (select u.timezone from unidade u where u.tenant_id = t.tenant_id and u.deleted_at is null order by u.nome, u.id limit 1) as fuso
        from campanha_teto t join campanha_teto_mes m on m.tenant_id = t.tenant_id and m.mes = ${mesDe(agora)}::date
        join empresa e on e.id = t.tenant_id and e.deleted_at is null
       where t.teto_centavos is not null and m.chegou_em is not null ${soEmpresas?.length ? sql`and t.tenant_id = any(${listaPg(soEmpresas)}::uuid[])` : sql``}
       order by t.tenant_id`));
    return chegaram.flatMap((t) => situacaoDoTeto({ tenantId: t.tenantId, mes: t.mes, centavos: t.centavos, fuso: t.fuso ?? null }, vistos, agora) ?? []);
  } catch (e) {
    if (semTabela(e)) return []; // o banco sem a 650 ainda
    logger.warn(`o teto das campanhas: não li nesta volta — ${semOsDados(e)}`);
    return vistos.filter((v) => v.aberto).map((v) => comoEsta(v.tenantId, v));
  }
}
