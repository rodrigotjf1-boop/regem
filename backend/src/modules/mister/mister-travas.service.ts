import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { dentroDaJanelaDoWhatsapp } from './mister-avisos.regras';
import { MODELO_DO_AVISO } from './mister-modelos';
import { MisterEntradaService, QuemTocou } from './mister-entrada.service';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { Barrou, DIARIO_GUARDA_DIAS, HORAS_DO_EPISODIO, OrigemDoEnvio, PorQueSegurou, tetoQueBarra, TEXTOS_DAS_TRAVAS } from './mister-travas';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { FIM_DO_SILENCIO, OrdemDaPessoa, ordemQueSegura } from './mister-silencio';
import { horaNoFuso } from '../../common/data';
import { AgentesService, OndeAge } from '../agentes/agentes.service';
import { AGENTE_MISTER } from '../agentes/agentes.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TETO CONTRA ENXURRADA e o DIÁRIO do Mister (mig 592; as regras em `mister-travas.ts`). Toda mensagem que o Mister manda
// POR CONTA PRÓPRIA pede a vez aqui antes de sair: o aviso, a regra da pessoa, o lembrete, o relatório, a sugestão e o pedido
// do gerente ao presidente. A resposta ao que a pessoa perguntou ou tocou não passa por aqui.
//
//  • A vez é reservada na MESMA transação que confere o teto, com a trava da pessoa (V98): duas rotinas ao mesmo tempo não
//    passam da conta. A linha vale mesmo se o envio falhar depois — o teto existe para o defeito, e defeito também falha.
//  • Antes do teto vêm as ordens da PESSOA (mig 595): o horário de ficar quieto e o "não me mande isso". O que elas seguram não
//    conta no teto e não gera o "segurei os próximos": ela já sabe, foi ela quem pediu. O fim do silêncio é do serviço dos guardados.
//  • Antes de tudo, o Mister PARADO (fase 3 dos agentes): só o obrigatório sai — nem o lembrete, que é "nunca segurado", passa.
//    O que não saiu fica em Mister › Para você e não sai atrasado quando ele volta.
//  • Sem a tabela (a migration ainda não entrou) ou com o banco recusando a conta, a mensagem SAI: a trava protege do excesso,
//    e nunca pode ser o motivo de um aviso não chegar. Fica no log.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any): boolean => e?.code === '42P01' || e?.cause?.code === '42P01';

export interface PedidoDaVez {
  tenantId: string;
  unidadeId?: string | null;
  colaboradorId: string;
  origem: OrigemDoEnvio;
  /** O tipo dentro da origem: impressora, resumo_dia… */
  assunto: string;
  ref?: string | null;
  fase?: string | null;
  /** O aviso obrigatório: sai sempre, e não conta no teto. */
  obrigatorio?: boolean;
  /** O lembrete que a própria pessoa marcou: conta, mas nunca é segurado. */
  nuncaSegura?: boolean;
  /** A hora foi marcada pela própria pessoa (o lembrete, a regra "às 23h"): não espera o horário de ficar quieto. */
  horaMarcada?: boolean;
  /** Para dizer "segurei os próximos", uma vez por episódio. Sem isto, segura calado (a tela continua mostrando). */
  aviso?: { telefone: string; ultimaEntrada: Date | string | null; empresa: string; presidente: boolean };
}

export type Vez = { pode: true } | { pode: false; motivo: PorQueSegurou };

@Injectable()
export class MisterTravasService implements OnModuleInit {
  private readonly logger = new Logger('MisterTravas');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    // A parada do Mister (fase 3 dos agentes). Sem ele (os testes antigos), nunca parado.
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarToque('trava', (id, quem) => this.mostrarPeloToque(id, quem));
  }

  /** O Mister está parado para esta loja? (quem manda mensagem por conta própria pergunta antes de montar o que vai com ela) */
  async misterParado(onde: OndeAge): Promise<boolean> {
    return !!this.agentes && (await this.agentes.parado(AGENTE_MISTER, onde));
  }

  /** Pede a vez de mandar uma mensagem a uma pessoa. Nunca lança. */
  async pedirVez(p: PedidoDaVez, agora: Date = new Date()): Promise<Vez> {
    if (!p.obrigatorio && (await this.misterParado(p))) {
      await this.anotarPausa(p);
      return { pode: false, motivo: 'parado' };
    }
    const ordem = await this.ordemDaPessoa(p, agora);
    if (ordem) {
      await this.anotarPausa(p, ordem);
      return { pode: false, motivo: ordem };
    }
    let r: { barrou: Exclude<Barrou, 'pausa'> | null; id: string; avisar: boolean };
    try {
      r = await this.reservar(p);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.error(`a vez de ${p.origem}/${p.assunto} não foi conferida (a mensagem sai) — ${e?.message ?? e}`);
      return { pode: true };
    }
    if (!r.barrou) return { pode: true };
    this.logger.warn(`enxurrada: ${p.origem}/${p.assunto} segurado para uma pessoa da empresa ${p.tenantId} (${r.barrou})`);
    if (r.avisar && p.aviso) await this.dizerQueSegurou(r.id, p, p.aviso);
    return { pode: false, motivo: r.barrou };
  }

  /** A ordem da própria pessoa que segura esta mensagem, se houver. */
  private async ordemDaPessoa(p: PedidoDaVez, agora: Date): Promise<OrdemDaPessoa | null> {
    if (!this.preferencia) return null;
    const ordens = await this.preferencia.ordens(p);
    return ordemQueSegura({ ...p, horaMarcada: p.horaMarcada || p.nuncaSegura }, ordens, { instante: agora, hora: horaNoFuso(agora) });
  }

  /** Agora é horário de ficar quieto desta pessoa? (o relatório pergunta antes de gastar com a IA) */
  async quietoDe(p: { tenantId: string; colaboradorId: string }) {
    return this.preferencia ? (await this.preferencia.ordens(p)).quieto : null;
  }

  private async reservar(p: PedidoDaVez): Promise<{ barrou: Exclude<Barrou, 'pausa'> | null; id: string; avisar: boolean }> {
    return this.db.transaction(async (tx) => {
      let barrou: Exclude<Barrou, 'pausa'> | null = null;
      let avisar = false;
      if (!p.obrigatorio) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`mister-teto:${p.tenantId}:${p.colaboradorId}`}, 0))`);
        const [c] = linhas(
          await tx.execute(sql`
            select count(*) filter (where decisao = 'agora' and not obrigatorio and em > clock_timestamp() - interval '1 hour')::int as "naHora",
                   count(*) filter (where decisao = 'agora' and not obrigatorio)::int as "noDia",
                   count(*) filter (where decisao = 'agora' and not obrigatorio and origem = ${p.origem} and assunto = ${p.assunto.slice(0, 60)})::int as "doAssunto",
                   coalesce(bool_or(avisou and em > clock_timestamp() - make_interval(hours => ${HORAS_DO_EPISODIO}::int)), false) as "jaAvisou"
              from mister_diario
             where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid and em > clock_timestamp() - interval '24 hours'`),
        );
        if (!p.nuncaSegura) barrou = tetoQueBarra({ naHora: Number(c?.naHora) || 0, noDia: Number(c?.noDia) || 0, doAssunto: Number(c?.doAssunto) || 0 });
        avisar = !!barrou && !!p.aviso && !c?.jaAvisou;
      }
      const [l] = linhas(
        await tx.execute(sql`
          insert into mister_diario (tenant_id, unidade_id, colaborador_id, origem, assunto, ref, fase, obrigatorio, decisao, barrou, avisou)
          values (${p.tenantId}::uuid, ${p.unidadeId ?? null}::uuid, ${p.colaboradorId}::uuid, ${p.origem}, ${p.assunto.slice(0, 60)},
                  ${p.ref ?? null}, ${p.fase ?? null}, ${!!p.obrigatorio}, ${barrou ? 'segurado' : 'agora'}, ${barrou}, ${avisar})
          returning id::text as id`),
      );
      return { barrou, id: String(l.id), avisar };
    });
  }

  /**
   * Anota que a pessoa não recebeu: por ordem dela — PARAR AVISOS (sem `ordem`), o horário de ficar quieto ou o "não me mande
   * isso" — ou com o Mister parado (também sem `ordem`; a trilha do aviso diz qual dos dois). Nunca lança (o diário não segura
   * o aviso dos outros).
   */
  async anotarPausa(p: Omit<PedidoDaVez, 'aviso' | 'nuncaSegura' | 'horaMarcada'>, ordem: OrdemDaPessoa | null = null): Promise<void> {
    try {
      await this.db.execute(sql`
        insert into mister_diario (tenant_id, unidade_id, colaborador_id, origem, assunto, ref, fase, obrigatorio, decisao, barrou${ordem ? sql`, regra` : sql``})
        values (${p.tenantId}::uuid, ${p.unidadeId ?? null}::uuid, ${p.colaboradorId}::uuid, ${p.origem}, ${p.assunto.slice(0, 60)},
                ${p.ref ?? null}, ${p.fase ?? null}, ${!!p.obrigatorio}, 'segurado', 'pausa'${ordem ? sql`, ${ordem}` : sql``})`);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a pausa não foi anotada no diário (${p.origem}/${p.assunto}) — ${e?.message ?? e}`);
    }
  }

  /** A única mensagem do episódio: dentro das 24 horas (ou pela conexão por QR Code), o texto; fora, o modelo do aviso. */
  private async dizerQueSegurou(id: string, p: PedidoDaVez, a: NonNullable<PedidoDaVez['aviso']>): Promise<void> {
    const guardar = { tenantId: p.tenantId, unidadeId: p.unidadeId ?? null, colaboradorId: p.colaboradorId, tipo: 'aviso' as const };
    try {
      if ((await this.numero.semJanela()) || dentroDaJanelaDoWhatsapp(a.ultimaEntrada ? new Date(a.ultimaEntrada) : null, Date.now()))
        await this.numero.enviar(a.telefone, { texto: TEXTOS_DAS_TRAVAS.segurei(a.presidente) }, guardar);
      else await this.numero.enviarModelo(a.telefone, MODELO_DO_AVISO, [a.empresa.slice(0, 60), TEXTOS_DAS_TRAVAS.segureiNoModelo], { tipo: 'trava', id });
    } catch (e: any) {
      this.logger.warn(`o "segurei os próximos" não saiu — ${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)}`);
    }
  }

  /** Quem mostra, no toque do modelo, o que esperou o horário de ficar quieto (mora no módulo de cima). */
  private guardados: ((linha: { tenantId: string; colaboradorId: string; em: Date }, telefone: string) => Promise<boolean>) | null = null;
  registrarGuardados(fn: NonNullable<MisterTravasService['guardados']>): void {
    this.guardados = fn;
  }

  /** A linha da mensagem única do fim do silêncio (conta no teto, nunca é segurada). Devolve o id, para o toque no modelo. */
  async anotarFimDoSilencio(p: { tenantId: string; colaboradorId: string }): Promise<string> {
    const [l] = linhas(
      await this.db.execute(sql`
        insert into mister_diario (tenant_id, colaborador_id, origem, assunto, obrigatorio, decisao)
        values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, 'aviso', ${FIM_DO_SILENCIO}, false, 'agora') returning id::text as id`),
    );
    return String(l.id);
  }

  /** O toque em "Ver o que fazer" no modelo do "segurei os próximos" ou do fim do silêncio: só a pessoa da linha. */
  async mostrarPeloToque(id: string, quem: QuemTocou): Promise<boolean> {
    const [l] = linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId", colaborador_id::text as "colaboradorId", assunto, em from mister_diario
         where id = ${id}::uuid and (avisou or assunto = ${FIM_DO_SILENCIO})`),
    );
    const v = l && quem.vinculos.find((x) => x.tenantId === l.tenantId && x.colaboradorId === l.colaboradorId);
    if (!v) return false;
    if (l.assunto === FIM_DO_SILENCIO) return this.guardados ? this.guardados({ tenantId: l.tenantId, colaboradorId: l.colaboradorId, em: new Date(l.em) }, quem.telefone) : false;
    if (await this.misterParado(v)) return true; // parado, só o obrigatório sai: o toque fica sem resposta
    await this.numero
      .enviar(quem.telefone, { texto: TEXTOS_DAS_TRAVAS.segurei(v.nivel === 'presidente') })
      .catch((e: any) => this.logger.warn(`o "segurei os próximos" não saiu no toque — ${e?.motivo ?? e?.message ?? e}`));
    return true;
  }

  /** A limpeza do dia: o diário guarda 180 dias. */
  @Cron('55 4 * * *')
  async limpar(): Promise<number> {
    if (ehServidorLocal()) return 0;
    try {
      return linhas(
        await this.db.execute(sql`delete from mister_diario where em < clock_timestamp() - make_interval(days => ${DIARIO_GUARDA_DIAS}::int) returning id`),
      ).length;
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a limpeza do diário falhou — ${e?.message ?? e}`);
      return 0;
    }
  }
}
