import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { FOTO_CERTA } from '../kds/alerta-kds';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { frase, minha } from './contas-das-fotos';
import { instante, linhas, RelogioDaPeca } from './foto.comum';

/** O recado que ninguém conseguiu mandar em meio dia não sai mais: o turno dele já passou. */
const HORAS_DO_RECADO = 12;

/**
 * A FOTO CERTA NA TELA DA COZINHA: o nome, o que faltava e a foto, que abre no toque. Sem internet na loja, o texto basta. Não diz de quem era a foto.
 * Sai como "Alertas da loja", que toda tela recebe de fábrica: o de gestão nasce desligado no preparo e na loja de um KDS só (mig 408), e "Mandei a
 * foto certa para a tela da cozinha" não seria verdade.
 */
@Injectable()
export class RecadosDaFotoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly avisos: AlertaKdsService,
  ) {}

  /** `soDaEmpresa`: o "Agora" da tela, e os testes (V32). O id do aviso é o do recado: duas voltas juntas mostram um só. */
  async mandarOsQueChegaramAHora(soDaEmpresa?: string): Promise<number> {
    const agora = this.relogio.agora();
    const naHora = linhas(
      await this.db.execute(sql`
        select r.id::text as id, r.tenant_id::text as "tenantId", r.unidade_id::text as "lojaId", r.faltam, c.nome, c.url
          from foto_recado r join foto_certa c on c.id = r.foto_certa_id and c.tenant_id = r.tenant_id
         where r.saiu_em is null and r.sai_em <= ${instante(agora)} and r.sai_em > ${instante(agora - HORAS_DO_RECADO * 3_600_000)} ${soDaEmpresa ? sql`and r.tenant_id = ${soDaEmpresa}::uuid` : sql``}
         order by r.sai_em, r.id limit 100`),
    );
    let mandados = 0;
    for (const r of naHora) {
      const { situacao } = await this.avisos.guardarEMostrar(
        {
          id: r.id, tenantId: r.tenantId, unidadeId: r.lojaId, tipo: 'loja', origem: 'Foto certa', titulo: `Foto certa: ${r.nome}`, detalhe: `Confira: ${minha(frase((r.faltam as unknown[]).map(String)))}.`,
          prioridade: 'info', fica: true, naLoja: true, ref: `${FOTO_CERTA}${r.url}`,
        },
        { soNovo: true, soGravado: true },
      );
      if (situacao === 'sem_gravar') continue; // a volta seguinte tenta de novo
      await this.db.execute(sql`update foto_recado set saiu_em = ${instante(this.relogio.agora())}, alerta_id = ${r.id}::uuid where id = ${r.id}::uuid and tenant_id = ${r.tenantId}::uuid and saiu_em is null`);
      mandados++;
    }
    return mandados;
  }
}
