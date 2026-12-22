import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { horaNoFuso } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { AGENTE_DAS_FOTOS, AGENTE_MISTER, FRASE_DAS_FOTOS_DE_VOLTA, FRASE_DAS_FOTOS_PARADAS } from '../agentes/agentes.regras';
import { AgentesService } from '../agentes/agentes.service';
import { dentroDaJanelaDoWhatsapp } from './mister-avisos.regras';
import { MisterEntradaService, QuemMandou } from './mister-entrada.service';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { estaQuieto } from './mister-silencio';
import { MisterTravasService } from './mister-travas.service';
import { pessoaVale } from './mister-vinculo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LEITOR DE FOTOS PARADO (fase 3 dos agentes do hub). Quem manda uma foto enquanto ele está parado lê a frase do protótipo UMA
// vez por parada, e nada é lido nem lançado. Quando ele volta, a mesma pessoa é avisada, também uma vez, que pode mandar de novo.
//
// A marca é a própria mensagem dela (`mister_mensagem.desfecho`, 30 dias, sem o texto), no banco: vale depois de um deploy, e
// duas instâncias não falam em dobro.
//   'foto_parada'         chegou com o leitor parado e ainda falta dizer que voltou;
//   'foto_parada_avisada' ela já soube que voltou;
//   'foto_parada_passou'  voltou, mas não dava para avisar: passou das 24 horas do WhatsApp, ela pausou os avisos ou saiu.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => ['42P01', '42703'].includes(e?.code) || ['42P01', '42703'].includes(e?.cause?.code);
const mascarar = (t: string) => (t.length > 4 ? `***${t.slice(-4)}` : '***');

/** Até quantos dias atrás uma foto parada ainda conta (uma parada mais longa do que isto diz a frase de novo). */
const DIAS_DA_PARADA = 7;
/** O aviso da volta não é urgente: sai de dia, e nunca no horário de ficar quieto da pessoa. */
const FALA_DAS = '07:00';
const FALA_ATE = '22:00';

type QuemEsperou = Pick<QuemMandou, 'tenantId' | 'telefone'>;

@Injectable()
export class MisterFotosParadasService implements OnModuleInit {
  private readonly logger = new Logger('MisterFotosParadas');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly numero: MisterNumeroService,
    private readonly travas: MisterTravasService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarFotosParadas((quem, wamid, sempre) => this.dizer(quem, wamid, sempre));
  }

  /**
   * Chegou uma foto (ou o "Lançar" de uma já lida) com o leitor parado: a mensagem fica marcada, e a frase sai se for a primeira
   * desta parada — ou `sempre`, para quem tocou num botão, que não pode ficar sem resposta.
   */
  async dizer(quem: QuemEsperou, wamid: string | null, sempre = false): Promise<void> {
    const primeira = await this.db.transaction(async (tx) => {
      // Duas fotos seguidas da mesma pessoa: a segunda espera a marca da primeira.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`mister-foto-parada:${quem.tenantId}:${quem.telefone}`}, 0))`);
      const [antes] = linhas(
        await tx.execute(sql`
          select 1 as ja from mister_mensagem
           where recebida_em > clock_timestamp() - make_interval(days => ${DIAS_DA_PARADA}::int)
             and telefone = ${quem.telefone} and tenant_id = ${quem.tenantId}::uuid and desfecho = 'foto_parada' and wamid is distinct from ${wamid}
           limit 1`),
      );
      if (wamid) await tx.execute(sql`update mister_mensagem set desfecho = 'foto_parada', tenant_id = ${quem.tenantId}::uuid where wamid = ${wamid}`);
      return !antes;
    });
    if (primeira || sempre) await this.falar(quem.telefone, FRASE_DAS_FOTOS_PARADAS);
  }

  // ONDE RODA: só na nuvem (o número do Mister e os agentes são só da nuvem).
  @Cron(CronExpression.EVERY_5_MINUTES)
  async rotina(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta(new Date());
    } catch (e: any) {
      if (!semTabela(e)) this.logger.error(`a volta do leitor de fotos falhou — ${e?.message ?? e}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  /** Diz que o leitor voltou a quem mandou foto no meio da parada. `soDaEmpresa` é só dos testes. Devolve quantas pessoas. */
  async volta(agora: Date, soDaEmpresa?: string): Promise<number> {
    const hora = horaNoFuso(agora);
    if (!this.agentes || hora < FALA_DAS || hora >= FALA_ATE) return 0;
    const pessoas = linhas(
      await this.db.execute(sql`
        with esperando as (
          select tenant_id, telefone from mister_mensagem
           where recebida_em > clock_timestamp() - make_interval(days => ${DIAS_DA_PARADA}::int) and desfecho = 'foto_parada' and tenant_id is not null
             ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
           group by tenant_id, telefone)
        select x.tenant_id::text as "tenantId", x.telefone, v.colaborador_id::text as "colaboradorId", v.unidade_id::text as "unidadeId",
               v.ultima as "ultimaEntrada", v.pausado
          from esperando x
          left join lateral (
            select g.colaborador_id, c.unidade_id, g.ultima_entrada_em as ultima, g.pausado_em is not null as pausado
              from mister_vinculo g
              join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
              left join funcao f on f.id = c.funcao_id
              left join perfil_acesso p on p.id = c.perfil_acesso_id
              join empresa emp on emp.id = g.tenant_id
             where g.tenant_id = x.tenant_id and g.telefone = x.telefone and g.ligado_em is not null and ${pessoaVale()}
             limit 1) v on true
         order by x.tenant_id, x.telefone`),
    );
    if (!pessoas.length) return 0;
    const semJanela = await this.numero.semJanela();
    let avisadas = 0;
    for (const p of pessoas) {
      try {
        if (await this.voltarPara(p, agora, hora, semJanela)) avisadas++;
      } catch (e: any) {
        this.logger.warn(`não disse a ${mascarar(p.telefone)} que as fotos voltaram — ${e?.message ?? e}`);
      }
    }
    return avisadas;
  }

  private async voltarPara(p: any, agora: Date, hora: string, semJanela: boolean): Promise<boolean> {
    const onde = { tenantId: p.tenantId as string, unidadeId: (p.unidadeId as string | null) ?? null };
    if ((await this.agentes!.parado(AGENTE_DAS_FOTOS, onde)) || (await this.agentes!.parado(AGENTE_MISTER, onde))) return false;
    const naJanela = semJanela || dentroDaJanelaDoWhatsapp(p.ultimaEntrada ? new Date(p.ultimaEntrada) : null, agora.getTime());
    if (!p.colaboradorId || p.pausado || !naJanela) {
      await this.fechar(p, 'foto_parada_passou');
      return false;
    }
    if (estaQuieto(await this.travas.quietoDe({ tenantId: p.tenantId, colaboradorId: p.colaboradorId }), hora)) return false;
    // A vez é de quem mudar as linhas (V151): duas instâncias ao mesmo tempo não falam duas vezes.
    if (!(await this.fechar(p, 'foto_parada_avisada'))) return false;
    const vez = await this.travas.pedirVez({ ...onde, colaboradorId: p.colaboradorId, origem: 'aviso', assunto: 'fotos_de_volta' }, agora);
    if (!vez.pode) return false;
    await this.falar(p.telefone, FRASE_DAS_FOTOS_DE_VOLTA);
    return true;
  }

  private async fechar(p: QuemEsperou, desfecho: 'foto_parada_avisada' | 'foto_parada_passou'): Promise<boolean> {
    const mudou = linhas(
      await this.db.execute(sql`
        update mister_mensagem set desfecho = ${desfecho}
         where recebida_em > clock_timestamp() - make_interval(days => ${DIAS_DA_PARADA}::int)
           and telefone = ${p.telefone} and tenant_id = ${p.tenantId}::uuid and desfecho = 'foto_parada'
        returning wamid`),
    );
    return mudou.length > 0;
  }

  private async falar(telefone: string, texto: string): Promise<void> {
    try {
      await this.numero.enviar(telefone, { texto });
    } catch (e: any) {
      this.logger.warn(`a frase das fotos não saiu para ${mascarar(telefone)} — ${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)}`);
    }
  }
}
