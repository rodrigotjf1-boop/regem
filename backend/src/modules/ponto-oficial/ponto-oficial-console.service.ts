import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { TETO_DO_CALCULO_POR_HORA } from './cota';
import { linhas } from './dados';
import { RECUSAS_PARA_SUSPENDER } from './ponto-oficial-leitor.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PONTO OFICIAL NO CONSOLE DA DMS (fase P1, mig 588; PS-10): por empresa, a situação da ligação, a última leitura boa, o erro
// técnico (já sem segredo) e CONTAGENS — lojas, pessoas, falhas, a fila do cálculo e as chamadas da hora contra o teto de 100.
// Nada de pessoa: nem nome, nem CPF, nem o e-mail do usuário da Secullum.

@Injectable()
export class PontoOficialConsoleService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async visao() {
    const empresas = linhas(
      await this.db.execute(sql`
        select g.tenant_id::text as "tenantId", e.nome as empresa, g.estado, g.recusas, g.banco_id::text as "bancoId",
               g.erro_tipo as "erroTipo", g.erro_tecnico as "erroTecnico", g.erro_em as "erroEm", g.ligado_em as "ligadoEm",
               g.desligado_em as "desligadoEm", g.proxima_leitura_em as "proximaLeitura", g.fonte_lida_em as "fonteLidaEm",
               (select count(*) from secullum_loja l where l.tenant_id = g.tenant_id and l.usa_ponto_oficial)::int as lojas,
               (select count(*) from secullum_pessoa p where p.tenant_id = g.tenant_id and p.banco_id = g.banco_id)::int as pessoas,
               (select max(r.em) from secullum_leitura r where r.tenant_id = g.tenant_id and r.ok) as "ultimaOk",
               (select count(*) from secullum_leitura r where r.tenant_id = g.tenant_id and not r.ok
                   and r.em > now() - interval '24 hours')::int as "falhas24h",
               (select count(*) from secullum_calculo_fila f where f.tenant_id = g.tenant_id and f.situacao = 'pendente')::int as "filaPendente",
               (select count(*) from secullum_calculo_fila f where f.tenant_id = g.tenant_id and f.situacao = 'desistiu'
                   and f.feito_em > now() - interval '7 days')::int as "desistiu7d",
               (select count(*) from secullum_chamada c where c.banco_id = g.banco_id and c.rota = 'Calcular'
                   and c.em > now() - interval '1 hour')::int as "chamadasNaHora"
          from secullum_ligacao g
          join empresa e on e.id = g.tenant_id
         order by (g.estado = 'precisa_religar') desc, (g.estado = 'ligado') desc, e.nome, g.tenant_id`),
    ).map((r) => ({
      ...r,
      bancoId: r.bancoId ? Number(r.bancoId) : null,
      suspensa: r.estado === 'precisa_religar' && Number(r.recusas) >= RECUSAS_PARA_SUSPENDER,
      tetoPorHora: TETO_DO_CALCULO_POR_HORA,
    }));
    const contar = (f: (r: any) => boolean) => empresas.filter(f).length;
    return {
      totais: {
        empresas: empresas.length,
        ligadas: contar((r) => r.estado === 'ligado'),
        precisamReligar: contar((r) => r.estado === 'precisa_religar' && !r.suspensa),
        suspensas: contar((r) => r.suspensa),
        configurando: contar((r) => r.estado === 'configurando'),
        desligadas: contar((r) => r.estado === 'desligado'),
        comFalha24h: contar((r) => r.falhas24h > 0),
      },
      empresas,
    };
  }
}
