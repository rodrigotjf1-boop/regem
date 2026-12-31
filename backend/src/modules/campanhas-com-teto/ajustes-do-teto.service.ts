import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { CampanhaPinService } from './campanha-pin.service';
import { conflito, exigirDisponivel, exigirPresidente, instante, linhas, naTrilha, quemFaz } from './campanhas.comum';
import { lerAjustes, MODELO_DA_PROPOSTA, QuemRecebeService, type Envio } from './quem-recebe.service';
import { reais, TetoService } from './teto.service';

// O TETO DO MÊS E OS AJUSTES (CV-3 e CV-4). Mudar o teto pede o PIN de aprovação, e o valor novo vale na mesma hora para tudo: as campanhas
// marcadas, as automáticas e o mês que vem. Os outros ajustes não gastam nada, e não pedem.

const mudou = () => conflito('Os ajustes mudaram enquanto a tela estava aberta. Confira de novo.', 'AJUSTES_MUDARAM');

@Injectable()
export class AjustesDoTetoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly teto: TetoService,
    private readonly quem: QuemRecebeService,
    private readonly cloud: WhatsappCloudService,
    private readonly pin: CampanhaPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** `centavos` nulo: sem teto, e as campanhas e as automáticas seguem como antes desta peça. */
  async mudarOTeto(u: AuthUser, o: { versao: number; centavos: number | null; pin: string }, agora = Date.now()) {
    exigirDisponivel();
    exigirPresidente(u, 'Quem define o teto é o presidente.');
    const antes = await lerAjustes(this.db, u.tenantId);
    // O toque repetido da rede: o valor já é este, e o PIN não é gasto outra vez.
    if (antes.tetoCentavos === o.centavos && antes.versao === o.versao + 1) return { teto: o.centavos, versao: antes.versao };
    if (antes.versao !== o.versao) throw mudou();
    await this.pin.conferir(u, 'teto', o.pin);
    const quem = quemFaz(u);
    const versao = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await tx.execute(sql`insert into campanha_teto (tenant_id) values (${u.tenantId}::uuid) on conflict do nothing`);
        const [l] = linhas(await tx.execute(sql`
          update campanha_teto set teto_centavos = ${o.centavos}, versao = versao + 1, mudou_em = ${instante(agora)}, mudou_por = ${quem.id}::uuid, mudou_por_nome = ${quem.nome}
           where tenant_id = ${u.tenantId}::uuid and versao = ${o.versao} returning versao::int as versao`));
        if (!l) throw mudou();
        await this.teto.aplicar(tx, u.tenantId, o.centavos, new Date(agora));
        return l.versao as number;
      }),
    );
    const dizer = (c: number | null) => (c === null ? 'sem teto' : reais(c));
    await naTrilha(this.auditoria, u, 'mudou_o_teto', { de: dizer(antes.tetoCentavos), para: dizer(o.centavos) }, { unidadeId: null, tipo: 'campanha_teto', id: null });
    return { teto: o.centavos, versao };
  }

  async mudarOsAjustes(u: AuthUser, o: { versao: number; porSemana?: number; pctSemReceber?: number }) {
    exigirDisponivel();
    exigirPresidente(u, 'Quem muda os ajustes das campanhas é o presidente.');
    const quem = quemFaz(u);
    const versao = await this.db.transaction(async (tx) => {
      await tx.execute(sql`insert into campanha_teto (tenant_id) values (${u.tenantId}::uuid) on conflict do nothing`);
      const [l] = linhas(await tx.execute(sql`
        update campanha_teto set propostas_por_semana = coalesce(${o.porSemana ?? null}::smallint, propostas_por_semana), pct_sem_receber = coalesce(${o.pctSemReceber ?? null}::smallint, pct_sem_receber),
               versao = versao + 1, mudou_em = clock_timestamp(), mudou_por = ${quem.id}::uuid, mudou_por_nome = ${quem.nome}
         where tenant_id = ${u.tenantId}::uuid and versao = ${o.versao} returning versao::int as versao`));
      if (!l) throw mudou();
      return l.versao as number;
    });
    const { versao: _, ...oQueMudou } = o;
    await naTrilha(this.auditoria, u, 'mudou_os_ajustes', oQueMudou, { unidadeId: null, tipo: 'campanha_teto', id: null });
    const a = await lerAjustes(this.db, u.tenantId);
    return { versao, porSemana: a.porSemana, pctSemReceber: a.pctSemReceber };
  }

  /** Pede à Meta que aprove o modelo da mensagem; já pedido, pergunta se ela respondeu. */
  async pedirOModelo(u: AuthUser): Promise<{ whatsapp: Envio }> {
    exigirDisponivel();
    exigirPresidente(u, 'Quem pede a aprovação da Meta é o presidente.');
    const antes = await this.quem.porOndeSai(u.tenantId);
    if (antes.caminho !== 'oficial' || antes.modelo === 'aprovado') return { whatsapp: antes };
    if (antes.modelo === 'nao_enviado') await this.cloud.garantirModeloRelacionamento(u.tenantId, MODELO_DA_PROPOSTA);
    else await this.cloud.atualizarModelo(u.tenantId, MODELO_DA_PROPOSTA);
    return { whatsapp: await this.quem.porOndeSai(u.tenantId) };
  }
}
