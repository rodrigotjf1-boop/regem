import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { entregadorDeForaLigado } from '../../common/entregador-de-fora';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { AcompanharLalamoveService } from './acompanhar.service';
import { linhas, semOsDados, semTabela, type Servico } from './comum';
import { HORAS_SEM_FIM, MINUTOS_PARA_ACEITAR } from './corrida';
import { motivoPorFalta } from './corpo-do-ifood';
import { naoCancelou, PassosDaCorridaService } from './passos.service';
import { PortasDeEntregaService } from './portas.service';

const EMPRESAS_JUNTAS = 4;
/** O cancelamento que não teve resposta é pedido de novo depois disto. */
const ENTRE_CANCELAMENTOS_MIN = 3;
/** A corrida da Lalamove sem fim é lida por um dia. Depois, quem diz o que houve é a pessoa. */
const LE_A_LALAMOVE_H = 24;

export type VoltaDoDeFora = { refeitas: number; desistiu: number };
type Linha = { tenantId: string; id: string; loja: string; servico: Servico; externo: string | null; aFazer: boolean; semAceite: boolean; ler: boolean };

/**
 * A VOLTA DE CADA MINUTO, só das corridas vivas. Lê na Lalamove como está cada uma dela (o iFood avisa sozinho), refaz no pedido o que não deu para
 * fazer na hora do aviso, cancela a corrida que ninguém aceitou em 5 minutos (EF-10) e fecha os recados dos pedidos que já saíram. Não chama
 * ninguém, nunca: chamar é de uma pessoa, com o PIN.
 */
@Injectable()
export class EntregadorDeForaRotina {
  private readonly log = new Logger('EntregadorDeFora');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly portas: PortasDeEntregaService,
    private readonly passos: PassosDaCorridaService,
    private readonly acompanhar: AcompanharLalamoveService,
  ) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 656; a chave única `entregadorDeForaLigado` é sempre "não" no servidor da loja). O que
  // decide se há o que fazer é o que está gravado em cada corrida (V104): o deploy no meio não pula nem repete.
  @Cron('20 * * * * *')
  async rodar(): Promise<void> {
    if (!entregadorDeForaLigado() || this.rodando) return;
    this.rodando = true;
    try {
      const v = await this.volta();
      if (v.refeitas || v.desistiu) this.log.log(`entregador de fora: ${v.refeitas} pedido(s) atualizado(s) e ${v.desistiu} corrida(s) sem aceite cancelada(s).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 656 ainda
      this.log.error(`entregador de fora: a volta não terminou (${semOsDados(e)}). A próxima começa de novo.`);
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa` é só do teste (V32). */
  async volta(agora = new Date(), soDaEmpresa?: string): Promise<VoltaDoDeFora> {
    const t = sql`${agora.toISOString()}::timestamptz`;
    const daEmpresa = soDaEmpresa ? sql`and c.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    // A janela tem fim (V123): a corrida que o serviço não deixa cancelar passa para a pessoa, na mesma hora em que a tela pede que ela confira.
    // Quem aceitou e desistiu deixou a corrida esperando de novo: os 5 minutos contam daí.
    const SEM_ACEITE = sql`(
      c.fim_em is null and c.externo_id is not null and (c.aceitou_em is null or c.desistiu_em is not null) and c.na_loja_em is null and c.pegou_em is null and c.cancelou_por_nome is null
      and coalesce(c.desistiu_em, c.pediu_em) < ${t} - make_interval(mins => ${MINUTOS_PARA_ACEITAR}::int) and c.pediu_em >= ${t} - make_interval(hours => ${HORAS_SEM_FIM}::int)
      and (c.cancelar_em is null or c.cancelar_em < ${t} - make_interval(mins => ${ENTRE_CANCELAMENTOS_MIN}::int)))`;
    const LER = sql`(c.servico = 'lalamove' and c.fim_em is null and c.externo_id is not null and c.pediu_em >= ${t} - make_interval(hours => ${LE_A_LALAMOVE_H}::int))`;
    const lidas: Linha[] = linhas(
      await this.db.execute(sql`
        select c.tenant_id::text as "tenantId", c.id::text as id, c.unidade_id::text as loja, c.servico, c.externo_id as externo, c.a_fazer <> '{}' as "aFazer", ${SEM_ACEITE} as "semAceite", ${LER} as ler
          from entrega_fora_corrida c
         where (c.a_fazer <> '{}' or ${SEM_ACEITE} or ${LER}) ${daEmpresa}
         order by c.tenant_id, c.pediu_em, c.id`),
    );
    const v: VoltaDoDeFora = { refeitas: 0, desistiu: 0 };
    await porEmpresaComLimite(lidas, EMPRESAS_JUNTAS, async (l) => {
      try {
        if (l.aFazer) {
          await this.passos.fazer(l.tenantId, l.id);
          v.refeitas++;
        }
        // Antes de desistir: alguém pode ter aceitado desde a última leitura, e a gravação de baixo confere.
        if (l.ler) await this.acompanhar.olhar(l.tenantId, l.id, agora);
        if (l.semAceite && (await this.desistir(l, agora))) v.desistiu++;
      } catch (e) {
        this.log.error(`entregador de fora: a corrida ${l.id} ficou para a próxima volta: ${semOsDados(e)}`);
      }
    });
    await this.fecharRecados(soDaEmpresa);
    return v;
  }

  /** Ninguém aceitou: pede o cancelamento. A corrida só acaba quando o serviço confirma: alguém pode aceitar neste instante. */
  private async desistir(l: Linha, agora: Date): Promise<boolean> {
    const daVez = sql`id = ${l.id}::uuid and tenant_id = ${l.tenantId}::uuid and fim_em is null and (aceitou_em is null or desistiu_em is not null) and pegou_em is null and cancelou_por_nome is null`;
    const vez = linhas(
      await this.db.execute(sql`
        update entrega_fora_corrida set cancelar_em = ${agora.toISOString()}::timestamptz, por_falta = true, updated_at = clock_timestamp()
         where ${daVez} and (cancelar_em is null or cancelar_em < ${agora.toISOString()}::timestamptz - make_interval(mins => ${ENTRE_CANCELAMENTOS_MIN}::int))
        returning id`),
    );
    if (!vez.length) return false;
    const pedeMotivo = this.portas.pedeMotivo(l.servico);
    const motivos = pedeMotivo ? await this.portas.motivos(l.tenantId, l.loja, l.externo!) : [];
    if (!motivos) return false; // o iFood não respondeu: a próxima tenta de novo
    const motivo = motivos === 'nao_pode' ? null : motivoPorFalta(motivos);
    const r = motivo || !pedeMotivo ? await this.portas.cancelar(l.servico, l.tenantId, l.loja, l.externo!, motivo) : { foi: 'nao' as const };
    if (r.foi === 'nao') {
      // Ou alguém aceitou agora, e o aviso está chegando, ou a pessoa resolve onde o serviço mostra.
      await this.db.execute(sql`update entrega_fora_corrida set por_falta = (cancelando_em is not null), atencao = coalesce(atencao, ${naoCancelou(l.servico)}), updated_at = clock_timestamp() where ${daVez}`);
      return false;
    }
    await this.passos.guardar(l.tenantId, l.id, { passo: 'cancelando', em: agora, nome: 'NINGUEM_ACEITOU' }, agora, null);
    await this.acompanhar.olhar(l.tenantId, l.id, agora);
    return true;
  }

  /** O pedido que já saiu, foi cancelado ou apagado não espera mais ninguém. O que voltou com o de fora ainda espera. */
  private async fecharRecados(soDaEmpresa?: string): Promise<void> {
    await this.db.execute(sql`
      update entrega_fora_recado r set fim_em = clock_timestamp(), fim = 'saiu'
        from pedido_externo p
       where r.fim_em is null and p.id = r.pedido_id and p.tenant_id = r.tenant_id ${soDaEmpresa ? sql`and r.tenant_id = ${soDaEmpresa}::uuid` : sql``}
         and (p.deleted_at is not null or not (p.status in ('confirmado', 'pronto') or (p.status = 'despachado' and p.entregador_id is null)))`);
  }
}
