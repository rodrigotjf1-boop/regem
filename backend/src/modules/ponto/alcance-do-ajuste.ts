import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { somarDias } from '../../common/data';
import { noPeriodoDeDias } from '../../common/fuso-sql';
import { ehDia } from '../../common/regras-escala';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DE QUEM É O AJUSTE DO PONTO: a pessoa é da empresa e está ao alcance de quem ajusta, e a marcação é dela.
//
// A tela do ponto mostra a pessoa pela loja da MARCAÇÃO, não pela do cadastro: aparece quem é de outra filial e cobriu um turno
// aqui, e quem já saiu da empresa. Por isso o alcance da loja em uso é a pessoa dela (ou sem loja no cadastro) ou a que tem
// marcação ou escala NESTA loja perto do dia do ajuste; para quem saiu da empresa, só assim. Sem loja em uso (o presidente em
// "Todas as lojas", a empresa de uma loja só), qualquer pessoa da empresa.

export const CODIGOS_DO_AJUSTE = {
  dia: 'PONTO_DIA_INVALIDO',
  pessoa: 'PONTO_SEM_PESSOA',
  loja: 'PONTO_DE_OUTRA_LOJA',
  marcacao: 'PONTO_SEM_MARCACAO',
} as const;

export const FRASES_DO_AJUSTE = {
  dia: 'Esse dia não existe no calendário.',
  pessoa: 'Não achei essa pessoa na empresa.',
  loja: 'Essa pessoa é de outra loja e não bateu ponto nem foi escalada aqui nesse dia. Quem ajusta é a gerência da loja dela ou o presidente.',
  marcacao: 'Não achei essa marcação no ponto dessa pessoa.',
} as const;

/** A jornada da noite termina no dia seguinte ao dela: a marcação desta loja pode ser do dia vizinho. */
const DIAS_EM_VOLTA = 1;

/** Recusa o ajuste de quem não está ao alcance: 404 fora da empresa, 403 em outra loja (sem o nome da pessoa). */
export async function exigirAlcanceDoAjuste(
  exec: { execute: (s: any) => Promise<any> },
  tenantId: string,
  atual: string | null,
  a: { colaboradorId: string; data: string; marcacaoId?: string | null },
): Promise<void> {
  const dia = String(a.data).slice(0, 10);
  if (!ehDia(dia)) throw new BadRequestException({ statusCode: 400, message: FRASES_DO_AJUSTE.dia, code: CODIGOS_DO_AJUSTE.dia });
  const de = somarDias(dia, -DIAS_EM_VOLTA);
  const ate = somarDias(dia, DIAS_EM_VOLTA);
  const naLoja = atual
    ? sql`(c.deleted_at is null and (c.unidade_id is null or c.unidade_id = ${atual}::uuid))
          or exists (select 1 from ponto_marcacao m
                      where m.tenant_id = c.tenant_id and m.colaborador_id = c.id and m.unidade_id = ${atual}::uuid and ${noPeriodoDeDias(sql`m.marcado_em`, de, ate)})
          or exists (select 1 from escala_alocacao ea
                      where ea.tenant_id = c.tenant_id and ea.colaborador_id = c.id and ea.unidade_id = ${atual}::uuid and ea.deleted_at is null
                        and ea.data between ${de}::date and ${ate}::date)`
    : sql`true`;
  const r: any = await exec.execute(sql`
    select (${naLoja}) as alcanca,
           ${a.marcacaoId ? sql`exists (select 1 from ponto_marcacao x where x.id = ${a.marcacaoId}::uuid and x.tenant_id = c.tenant_id and x.colaborador_id = c.id)` : sql`true`} as "marcacaoDela"
      from colaborador c
     where c.id = ${a.colaboradorId}::uuid and c.tenant_id = ${tenantId}::uuid`);
  const [p] = (r?.rows ?? r ?? []) as any[];
  if (!p) throw new NotFoundException({ statusCode: 404, message: FRASES_DO_AJUSTE.pessoa, code: CODIGOS_DO_AJUSTE.pessoa });
  // O perfil sem loja nenhuma (cadastro incompleto) não alcança ninguém, nem quem está sem loja.
  if (p.alcanca !== true || atual === NIL_UUID) throw new ForbiddenException({ statusCode: 403, message: FRASES_DO_AJUSTE.loja, code: CODIGOS_DO_AJUSTE.loja });
  if (p.marcacaoDela !== true) throw new NotFoundException({ statusCode: 404, message: FRASES_DO_AJUSTE.marcacao, code: CODIGOS_DO_AJUSTE.marcacao });
}
