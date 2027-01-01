import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerCorrida, type Corrida } from './banco';
import { linhas } from './comum';
import { PASSO_DA_SITUACAO, type CorridaNaLalamove } from './corpo-da-lalamove';
import { acabou } from './corrida';
import { PassosDaCorridaService, type PassoDaCorrida } from './passos.service';
import { PortaDaLalamoveService } from './porta-da-lalamove.service';

const NAO_TEM = 'A Lalamove diz que não tem esta corrida. Confira no painel da Lalamove.';
/** As situações em que há alguém com a corrida. O de moto é o único serviço que o Regem pede. */
const COM_ALGUEM: ReadonlySet<string> = new Set(['ON_GOING', 'PICKED_UP', 'COMPLETED']);

/**
 * A CORRIDA DA LALAMOVE, PASSO A PASSO. O iFood avisa; ela só responde a quem pergunta: a cada minuto o Regem lê como a corrida está, e o que mudou
 * desde a última leitura vira um passo, pelo mesmo caminho dos avisos do iFood. A hora do passo é a da leitura, até um minuto depois da de verdade.
 */
@Injectable()
export class AcompanharLalamoveService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly porta: PortaDaLalamoveService,
    private readonly passos: PassosDaCorridaService,
  ) {}

  /** A de outro serviço, a que já acabou e a sem número não têm o que ler. Sem resposta dela, a próxima leitura tenta de novo. */
  async olhar(tenantId: string, corridaId: string, agora = new Date()): Promise<void> {
    const c = await lerCorrida(this.db, tenantId, corridaId);
    if (!c || c.servico !== 'lalamove' || !c.externoId || acabou(c.situacao)) return;
    const v = await this.porta.situacao(tenantId, c.lojaId, c.externoId);
    if (!v) return;
    const dela = sql`id = ${c.id}::uuid and tenant_id = ${tenantId}::uuid`;
    if (v === 'nao_achou') {
      await this.db.execute(sql`update entrega_fora_corrida set atencao = ${NAO_TEM}, updated_at = clock_timestamp() where ${dela} and atencao is null`);
      return;
    }
    await this.detalhes(c, v);

    const [antes] = linhas(
      await this.db.execute(sql`
        select count(*)::int as n, (array_agg(evento_id order by recebido_em desc, evento_id desc))[1] as ultimo
          from entrega_fora_evento where tenant_id = ${tenantId}::uuid and corrida_id = ${c.id}::uuid`),
    );
    const esta = `:${v.situacao}:${v.entregadorId ?? ''}`;
    const mudou = !String(antes?.ultimo ?? '').endsWith(esta);
    const nome = COM_ALGUEM.has(v.situacao) && v.entregadorId && (mudou || !c.entregador) ? await this.porta.entregador(tenantId, c.lojaId, c.externoId, v.entregadorId) : null;
    if (!mudou) {
      if (nome) await this.db.execute(sql`update entrega_fora_corrida set entregador_nome = ${nome}, updated_at = clock_timestamp() where ${dela} and entregador_nome is null`);
      return;
    }
    // O número da leitura entra no nome do aviso: a mesma situação pode voltar (aceitou, desistiu, outro aceitou), e cada volta é um passo.
    if (await this.passos.guardar(tenantId, c.id, this.passo(c, v, nome), agora, `${c.externoId}:${antes?.n ?? 0}${esta}`)) await this.passos.fazer(tenantId, c.id);
  }

  private passo(c: Corrida, v: CorridaNaLalamove, nome: string | null): PassoDaCorrida {
    const p = PASSO_DA_SITUACAO[v.situacao];
    const desistiu = v.situacao === 'ASSIGNING_DRIVER' && !!c.carimbos.aceitou && !c.carimbos.pegou;
    return {
      passo: p?.passo ?? 'nada', em: null, nome: v.situacao, entregador: COM_ALGUEM.has(v.situacao) ? { nome, veiculo: 'MOTORCYCLE' } : null,
      // Quem cancelou foi o Regem, porque ninguém aceitou, ou uma pessoa: o motivo já está na corrida.
      motivo: c.porFalta ? null : p?.motivo ?? null, porFalta: p?.porFalta, desistiu, trocou: desistiu || p?.passo === 'aceitou',
    };
  }

  /** O total pode subir no caminho, e a página pode chegar depois do chamado. */
  private async detalhes(c: Corrida, v: CorridaNaLalamove): Promise<void> {
    const aMais = v.centavos == null ? c.taxaCentavos : Math.max(0, v.centavos - c.centavos);
    if (aMais !== c.taxaCentavos) await this.db.execute(sql`update entrega_fora_corrida set taxa_centavos = ${aMais}::int, updated_at = clock_timestamp() where id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid`);
    if (v.rastreioUrl && c.pedidos.some((p) => !p.rastreioUrl))
      await this.db.execute(sql`update entrega_fora_corrida_pedido set rastreio_url = ${v.rastreioUrl} where corrida_id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid and rastreio_url is null`);
  }
}
