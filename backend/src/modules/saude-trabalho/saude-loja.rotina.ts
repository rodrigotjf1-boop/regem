import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { dataNoFusoDaLoja, FUSO_OPERACAO } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { pausaDaCamara } from './contas-da-loja';
import { horaNaTela, nomes } from './frases-da-saude';
import { idDaSaidaTodoDia } from './loja.leitura';
import { PODE_SER_A_SAIDA } from './no-titulo';
import { AJUSTES_DE_FABRICA, LOJA } from './regras-da-saude';
import { linhas, oErro, saudeESegurancaDisponivel } from './saude-trabalho.comum';
import { porADeHoje } from './saude-tarefas.service';

const MINUTO = 60_000;
const EMPRESAS_JUNTAS = 3;

// O QUE A LOJA PEDIU PARA LEMBRAR: a pausa da câmara fria, na tela da cozinha e na hora dela, e a foto da saída livre, todo dia em Tarefas.
@Injectable()
export class SaudeLojaRotina {
  private readonly log = new Logger('SaudeDaLoja');
  private lembrando = false;
  private pondo = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly kds: AlertaKdsService,
  ) {}

  // ONDE RODA: só na nuvem, com a peça ligada (a contagem é só nuvem, mig 642). O aviso desce à tela da loja que tem servidor próprio.
  @Interval(MINUTO)
  async aCadaMinuto(): Promise<void> {
    if (ehServidorLocal() || !saudeESegurancaDisponivel() || this.lembrando) return;
    this.lembrando = true;
    try {
      await this.lembrarAPausa();
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A pausa da câmara fria não foi lembrada nesta volta: ${oErro(e)}`);
    } finally {
      this.lembrando = false;
    }
  }

  // ONDE RODA: só na nuvem, com a peça ligada. De hora em hora, porque cada loja vira o dia no fuso dela: a de hoje que já está não se repete.
  @Cron('40 5 * * * *', { timeZone: 'America/Sao_Paulo' })
  async deHoraEmHora(): Promise<void> {
    if (ehServidorLocal() || !saudeESegurancaDisponivel() || this.pondo) return;
    this.pondo = true;
    try {
      await this.porAsFotosDeHoje();
    } catch (e) {
      this.log.error(`A foto da saída livre não entrou em Tarefas nesta volta: ${oErro(e)}`);
    } finally {
      this.pondo = false;
    }
  }

  /** Quem está na câmara há 1 hora e 40, uma vez por contagem. Quem já saiu, ou cuja pausa já acabou, não é lembrado. `soDaEmpresa`: só para os testes (V32). */
  async lembrarAPausa(agora = new Date(), soDaEmpresa?: string): Promise<number> {
    const [desde, ate] = [LOJA.minutosNaCamara + LOJA.minutosDaPausa, LOJA.minutosNaCamara].map((min) => new Date(agora.getTime() - min * MINUTO).toISOString());
    const lidas = linhas(
      await this.db.execute(sql`
        select x.id::text as id, x.tenant_id::text as empresa, x.unidade_id::text as loja, x.entrou_em, u.timezone as fuso,
               array(select c.nome from unnest(x.quem) with ordinality q(id, n) join colaborador c on c.id = q.id and c.tenant_id = x.tenant_id order by q.n) as nomes
          from sst_camara x
          join unidade u on u.id = x.unidade_id and u.tenant_id = x.tenant_id and u.deleted_at is null
          join empresa e on e.id = x.tenant_id and e.deleted_at is null
          left join sst_ajuste a on a.tenant_id = x.tenant_id
         where x.lembrado_em is null and x.saiu_em is null and x.entrou_em > ${desde}::timestamptz and x.entrou_em <= ${ate}::timestamptz
           and coalesce(a.lembrar_pausa, ${AJUSTES_DE_FABRICA.lembrarPausa}::boolean)
           and exists (select 1 from equipamento k where k.tenant_id = x.tenant_id and k.unidade_id = x.unidade_id and k.tipo = 'kds' and k.ativo)
           ${soDaEmpresa ? sql`and x.tenant_id = ${soDaEmpresa}::uuid` : sql``}
         order by x.entrou_em, x.id`),
    );
    let quantas = 0;
    await porEmpresaComLimite(lidas.map((l) => ({ tenantId: l.empresa as string, l })), EMPRESAS_JUNTAS, async ({ tenantId, l }) => {
      const volta = horaNaTela(new Date(pausaDaCamara(new Date(l.entrou_em).getTime()).ate), l.fuso ?? FUSO_OPERACAO);
      const quem = (l.nomes as string[]).map((n) => n.trim());
      const { situacao } = await this.kds.guardarEMostrar(
        {
          tenantId, unidadeId: l.loja, id: uuidDeChave('saude-pausa:', l.id), tipo: 'loja', prioridade: 'alta', fica: true, naLoja: true, ref: `camara:${l.id}`, origem: 'Saúde e segurança',
          titulo: `Pausa da câmara fria${quem.length ? `: ${nomes(quem)}` : ''}`, detalhe: `Fora do frio até ${volta}. A pausa conta como trabalho.`,
        },
        { soNovo: true, soGravado: true },
      );
      // Sem gravar, o aviso não foi às telas: a volta seguinte tenta de novo.
      if (situacao === 'sem_gravar') return;
      await this.db.execute(sql`update sst_camara set lembrado_em = clock_timestamp() where id = ${l.id}::uuid and tenant_id = ${tenantId}::uuid and lembrado_em is null`);
      quantas++;
    });
    return quantas;
  }

  /** A foto de hoje nas lojas que pedem todo dia. A que alguém tirou da lista hoje não volta sozinha. `soDaEmpresa`: só para os testes (V32). */
  async porAsFotosDeHoje(agora = new Date(), soDaEmpresa?: string): Promise<number> {
    const lidas = linhas(
      await this.db.execute(sql`
        select d.id::text as id, d.tenant_id::text as empresa, d.unidade_id::text as loja, u.timezone as fuso
          from tarefa_def d
          join unidade u on u.id = d.unidade_id and u.tenant_id = d.tenant_id and u.deleted_at is null
          join empresa e on e.id = d.tenant_id and e.deleted_at is null
         where d.recorrencia_tipo = 'diaria' and d.deleted_at is null and d.titulo ~* ${PODE_SER_A_SAIDA} ${soDaEmpresa ? sql`and d.tenant_id = ${soDaEmpresa}::uuid` : sql``}
         order by d.tenant_id, d.id`),
    ).filter((l) => l.id === idDaSaidaTodoDia(l.empresa, l.loja)); // só a que esta peça combinou
    let quantas = 0;
    await porEmpresaComLimite(lidas.map((l) => ({ tenantId: l.empresa as string, l })), EMPRESAS_JUNTAS, async ({ tenantId, l }) => {
      if (await porADeHoje(this.db, { id: l.id, tenantId, lojaId: l.loja, dia: dataNoFusoDaLoja(agora, l.fuso) })) quantas++;
    });
    return quantas;
  }
}
