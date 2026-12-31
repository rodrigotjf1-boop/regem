import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import { FUSO_OPERACAO } from '../../common/data';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { EMPRESAS_EM_PARALELO, porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { instante, linhas, oErro } from './campanhas.comum';
import { MontarPropostaService } from './montar-proposta.service';
import { mesDe, TetoService } from './teto.service';

const MIN = 60_000;
/** A partir desta hora do dia, no relógio da operação, o Regem procura a proposta: a tela já está pronta quando o presidente chega. */
const HORA_DE_OLHAR = 6;

/**
 * O que anda sozinho nas empresas que escolheram o teto: a conta do mês refeita pelo livro e pelo que a Meta informou, a campanha da proposta
 * que passou da hora, a proposta que ninguém respondeu a tempo, e a procura da proposta da semana.
 */
@Injectable()
export class CampanhasComTetoRotina {
  private readonly log = new Logger('CampanhasComTeto');
  private rodando = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly teto: TetoService, private readonly montar: MontarPropostaService) {}

  // ONDE RODA: só na nuvem, e só com a peça ligada (as tabelas são só nuvem, mig 650). A cada 5 minutos; a vez de procurar a proposta mora no banco.
  @Interval(5 * MIN)
  async rodar(): Promise<void> {
    if (!campanhasComTeto() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e) {
      if (!semTabela(e)) this.log.error(`a volta das campanhas com teto falhou: ${oErro(e)}`); // o banco sem a 650 ainda
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa`: só no teste (V32). */
  async volta(agora = Date.now(), soDaEmpresa?: string): Promise<{ empresas: number; propostas: number }> {
    if (!campanhasComTeto()) return { empresas: 0, propostas: 0 };
    const empresas: { tenantId: string; recente: boolean }[] = linhas(await this.db.execute(sql`
      select t.tenant_id::text as "tenantId", t.mudou_em > ${instante(agora - 15 * MIN)} as recente
        from campanha_teto t join empresa e on e.id = t.tenant_id and e.deleted_at is null
       where t.teto_centavos is not null ${soDaEmpresa ? sql`and t.tenant_id = ${soDaEmpresa}::uuid` : sql``} order by t.tenant_id`));
    let propostas = 0;
    await porEmpresaComLimite(empresas, EMPRESAS_EM_PARALELO, async ({ tenantId, recente }) => {
      // Cada parte por si: a conta do mês não espera a proposta, nem o contrário.
      const partes: [string, () => Promise<unknown>][] = [
        ['a campanha que passou da hora não foi encerrada', () => this.encerrar(tenantId, agora)],
        ['a conta do teto não foi refeita', () => this.refazerAConta(tenantId, recente, agora)],
        ['a proposta que passou da hora não saiu da lista', () => this.passar(tenantId, agora)],
      ];
      for (const [oQue, fazer] of partes) await fazer().catch((e: unknown) => this.log.warn(`${oQue} (empresa ${tenantId.slice(0, 8)}): ${oErro(e)}`));
      if (horaDaOperacao(agora) >= HORA_DE_OLHAR) propostas += (await this.montar.olhar(tenantId, agora)).criadas;
    });
    return { empresas: empresas.length, propostas };
  }

  /** Quem ainda estava na fila quando a hora acabou não recebe mais, e o lugar guardado no teto volta. */
  private async encerrar(tenantId: string, agora: number): Promise<void> {
    const vencidas = linhas(await this.db.execute(sql`
      select c.id::text as id from campanha c join campanha_proposta p on p.campanha_id = c.id
       where c.tenant_id = ${tenantId}::uuid and c.status = 'enviando' and c.termina_em <= ${instante(agora)} order by c.id`));
    for (const { id } of vencidas) {
      await repetirNoImpasse(() =>
        this.db.transaction(async (tx) => {
          const [minha] = linhas(await tx.execute(sql`
            update campanha set status = 'concluida', atualizado_em = clock_timestamp() where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and status = 'enviando' returning 1 as ok`));
          if (!minha) return;
          await tx.execute(sql`
            update campanha_envio set status = 'excluido', erro = 'a hora de mandar acabou' where campanha_id = ${id}::uuid and tenant_id = ${tenantId}::uuid and status = 'pendente'`);
        }),
      );
      await this.teto.soltar(tenantId, id);
    }
  }

  private async refazerAConta(tenantId: string, recente: boolean, agora: number): Promise<void> {
    const mes = mesDe(new Date(agora));
    // Quem acabou de escolher o teto pode ter tido mensagem saindo no mesmo instante: por alguns minutos, o livro confere de novo.
    await repetirNoImpasse(() => this.db.transaction((tx) => (recente ? this.teto.contarOQueJaExiste(tx, tenantId, mes) : this.teto.refazerOsTotais(tx, tenantId, mes))));
    await this.teto.acertarComAMeta(tenantId, new Date(agora));
  }

  private async passar(tenantId: string, agora: number): Promise<void> {
    await this.db.execute(sql`
      update campanha_proposta set situacao = 'passou', versao = versao + 1 where tenant_id = ${tenantId}::uuid and situacao = 'esperando' and sai_em <= ${instante(agora)}`);
  }
}

const horaDaOperacao = (ms: number): number => Number(new Date(ms).toLocaleTimeString('en-GB', { timeZone: FUSO_OPERACAO, hour: '2-digit', hourCycle: 'h23' }).slice(0, 2));
