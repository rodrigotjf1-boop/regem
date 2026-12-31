import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../../common/data';
import { FUSO_SQL } from '../../../common/fuso-sql';
import { ehServidorLocal } from '../../../common/modo';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { gastoDeHojeUsd } from '../../ia/gasto-do-recurso';
import { FalhaDaIa, IaEmpresaService } from '../../ia/ia-empresa.service';
import { custoEstimadoUsd, MODELO_MAIS_CARO, type MotivoDaFalha } from '../../ia/ia.regras';
import { porEmpresaComLimite } from '../../integracoes/ifood/ifood.poller';
import { MisterFerramentasService } from '../mister-ferramentas.service';
import { modeloDasPerguntas } from '../mister-laco';
import { CONTA_DIAS, type Resposta } from './perfil.conta';
import {
  conferirProposta, conferirRetrato, juntarANoite, lerANoite, materialDaNoite, pedidoDaNoite, RECURSO_DO_PERFIL, RESPOSTAS_PARA_A_NOITE, tetoDoPerfilUsd, type PropostaDaNoite, type PropostaGuardada,
} from './perfil.noite';
import { DIAS_DA_RECUSADA, DIAS_DO_PERCEBI } from './perfil.regras';
import { instanteISO, MisterPerfilService, semPerfil, type DonoDoPerfil } from './perfil.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "PERCEBER O MEU JEITO" DE MADRUGADA (fase PV2b, mig 657; as regras em `perfil.noite.ts`).
//  • Só na empresa que ligou (nasce desligado), e só para quem ainda fala com o Mister (acesso de agora e telefone ligado) e respondeu a algum aviso desde a
//    última noite. Quem paga é a chave de IA da empresa, com um teto por dia próprio, conferido ANTES de cada chamada.
//  • Uma vez por noite por pessoa: a vez se pega por gravação condicional, e quem não a tem mais no fim ("Apagar tudo" no meio) não grava.
//  • A noite que falhou deixa tudo como estava, e a tela diz de quando é.
//  • Nada sai daqui para o WhatsApp.
// A limpeza do dia vale para todas as empresas, com a parte da IA ligada ou não.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const EMPRESAS_JUNTAS = 3;
/** O que já não vale fica guardado para o "Desfazer" e para a recusada não voltar. Depois disto, sai. */
const DIAS_DO_QUE_MUDOU = 180;
/** A empresa inteira para: tentar com a próxima pessoa daria no mesmo. */
const PARADAS: readonly MotivoDaFalha[] = ['sem_chave', 'chave_recusada', 'sem_credito', 'teto_atingido', 'agente_parado'];

interface DaFila {
  tenantId: string;
  colaboradorId: string;
  /** A resposta mais nova dela: até aqui a noite leu. */
  ultima: string;
}
type ContaDaEmpresa = { gasto: number; parou: string | null };
class NoiteFalhou extends Error {
  constructor(
    readonly motivo: string,
    readonly daEmpresa: boolean,
  ) {
    super(motivo);
  }
}

@Injectable()
export class MisterPerfilNoiteService {
  private readonly logger = new Logger('MisterPerfilNoite');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ia: IaEmpresaService,
    private readonly ferramentas: MisterFerramentasService,
    private readonly perfil: MisterPerfilService,
  ) {}

  // ONDE RODA: só na nuvem.
  @Cron('37 3 * * *', { timeZone: 'America/Sao_Paulo' })
  async volta(): Promise<void> {
    if (ehServidorLocal()) return;
    for (const parte of [() => this.limpar(), () => this.noite()]) {
      await parte().catch((e: any) => {
        if (!semPerfil(e)) this.logger.error(`a madrugada do perfil parou — ${e?.message ?? e}`, e?.stack);
      });
    }
  }

  // ───────────────────────────── a noite ─────────────────────────────

  /** Uma noite inteira. `soDaEmpresa` é só do teste. Devolve quantas pessoas terminaram. */
  async noite(agora = new Date(), soDaEmpresa?: string): Promise<number> {
    const contas = new Map<string, ContaDaEmpresa>();
    let feitas = 0;
    await porEmpresaComLimite(await this.fila(agora, soDaEmpresa), EMPRESAS_JUNTAS, async (d) => {
      try {
        if (!contas.has(d.tenantId)) contas.set(d.tenantId, { gasto: await gastoDeHojeUsd(this.db, d.tenantId, RECURSO_DO_PERFIL), parou: null });
        if (await this.daPessoa(d, contas.get(d.tenantId)!, agora)) feitas += 1;
      } catch (e: any) {
        // Uma pessoa não para as outras.
        this.logger.error(`a madrugada do perfil de uma pessoa da empresa ${d.tenantId} falhou — ${e?.message ?? e}`, e?.stack);
      }
    });
    return feitas;
  }

  /** Quem está há mais tempo sem uma noite vai na frente: o teto do dia não deixa sempre os mesmos de fora. */
  private async fila(agora: Date, soDaEmpresa?: string): Promise<DaFila[]> {
    const desde = sql`${new Date(agora.getTime() - CONTA_DIAS * 86_400_000).toISOString()}::timestamptz`;
    return linhas(
      await this.db.execute(sql`
        with ligadas as (
          select c.tenant_id from mister_conversa_config c join empresa e on e.id = c.tenant_id
           where c.perceber_jeito and e.deleted_at is null ${soDaEmpresa ? sql`and c.tenant_id = ${soDaEmpresa}::uuid` : sql``}),
        ultima as (
          select tenant_id, colaborador_id, max(em) as em from (
            select s.tenant_id, s.colaborador_id, s.em from mister_sinal s where s.tenant_id in (select tenant_id from ligadas) and s.em > ${desde}
            union all
            select x.tenant_id, x.autorizada_por, x.respondida_em from mister_proposta x
             where x.tenant_id in (select tenant_id from ligadas) and x.autorizada_por is not null and x.respondida_em > ${desde}) r
           group by 1, 2)
        select u.tenant_id::text as "tenantId", u.colaborador_id::text as "colaboradorId", ${instanteISO('u.em')} as ultima
          from ultima u left join mister_perfil p on p.tenant_id = u.tenant_id and p.colaborador_id = u.colaborador_id
         where exists (select 1 from mister_vinculo v where v.tenant_id = u.tenant_id and v.colaborador_id = u.colaborador_id and v.ligado_em is not null)
           and (p.sinal_ate is null or date_trunc('milliseconds', u.em) > p.sinal_ate) and (p.conta_desde is null or u.em > p.conta_desde) and (p.noite_em is null or p.noite_em < ${this.hoje(agora)})
         order by p.noite_ok_em nulls first, u.tenant_id, u.colaborador_id`),
    );
  }
  private readonly hoje = (agora: Date) => sql`(${dataNoFuso(agora)}::date::timestamp at time zone ${FUSO_SQL})`;

  private async daPessoa(d: DaFila, conta: ContaDaEmpresa, agora: Date): Promise<boolean> {
    // O acesso de agora: excluída, inativa ou rebaixada para fora do Mister, não se lê nem se gasta.
    const e = await this.ferramentas.escopoDaTela(d.tenantId, d.colaboradorId);
    if (!e) return false;
    const p: DonoDoPerfil = { tenantId: d.tenantId, colaboradorId: d.colaboradorId, nivel: e.nivel };
    const respostas = await this.perfil.respostas(p, agora);
    if (respostas.length < RESPOSTAS_PARA_A_NOITE) return false;
    const vez = await this.pegarAVez(p, agora);
    if (!vez) return false;
    try {
      const material = materialDaNoite(p.nivel, respostas, await this.perfil.vivas(this.db, p, ['ativa']));
      const lida = lerANoite(await this.perguntar(p.tenantId, material, conta));
      if (!lida) throw new NoiteFalhou('resposta_invalida', false);
      const caiu: Record<string, number> = {};
      const novas = lida.propostas.flatMap((x): PropostaDaNoite[] => {
        const c = conferirProposta(x, p.nivel, respostas);
        if (!('erro' in c)) return [c];
        caiu[c.erro] = (caiu[c.erro] ?? 0) + 1;
        return [];
      });
      // Só a contagem: o que caiu era sobre uma pessoa, e o registro do servidor não é lugar disso.
      if (Object.keys(caiu).length) this.logger.log(`a madrugada do perfil descartou propostas na empresa ${p.tenantId}: ${JSON.stringify(caiu)}`);
      return await this.gravar(p, vez, { novas, retrato: conferirRetrato(lida.retrato, material), ate: d.ultima }, respostas, agora);
    } catch (err: any) {
      const f = err instanceof NoiteFalhou ? err : new NoiteFalhou('erro', false);
      if (f.daEmpresa) conta.parou = f.motivo;
      else this.logger.warn(`a madrugada do perfil de uma pessoa da empresa ${p.tenantId} não terminou — ${err?.message ?? err}`);
      await this.db.execute(sql`update mister_perfil set noite_falha = ${f.motivo.slice(0, 200)} where ${this.aVez(p, vez)}`);
      return false;
    }
  }

  /** A vez desta noite. Nula: outra cópia já pegou, ou ela já rodou hoje. */
  private async pegarAVez(p: DonoDoPerfil, agora: Date): Promise<string | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        insert into mister_perfil (tenant_id, colaborador_id, noite_em) values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, ${agora.toISOString()}::timestamptz)
        on conflict (tenant_id, colaborador_id) do update set noite_em = excluded.noite_em
         where mister_perfil.noite_em is null or mister_perfil.noite_em < ${this.hoje(agora)}
        returning ${instanteISO('noite_em')} as vez`),
    );
    return l?.vez ?? null;
  }
  private readonly aVez = (p: DonoDoPerfil, vez: string) => sql`tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid and noite_em = ${vez}::timestamptz`;

  private async perguntar(tenantId: string, material: ReturnType<typeof materialDaNoite>, conta: ContaDaEmpresa): Promise<string> {
    if (conta.parou) throw new NoiteFalhou(conta.parou, true);
    if (conta.gasto >= tetoDoPerfilUsd()) throw new NoiteFalhou('teto_do_dia', true);
    const pedido = pedidoDaNoite(modeloDasPerguntas(), material);
    try {
      const r = await this.ia.pedir(tenantId, pedido);
      conta.gasto += custoEstimadoUsd(pedido.modelo, r.uso) ?? custoEstimadoUsd(MODELO_MAIS_CARO, r.uso) ?? 0;
      return r.texto;
    } catch (e: any) {
      if (e instanceof FalhaDaIa) throw new NoiteFalhou(e.motivo, PARADAS.includes(e.motivo));
      throw e;
    }
  }

  /** Tudo ou nada, com a vez desta pessoa na mão: o que ela disse, recusou ou apagou enquanto a IA lia vale mais. */
  private async gravar(p: DonoDoPerfil, vez: string, o: { novas: PropostaDaNoite[]; retrato: string | null; ate: string }, respostas: readonly Resposta[], agora: Date): Promise<boolean> {
    return this.db.transaction(async (tx: any) => {
      await this.perfil.vez(tx, p);
      const terminou = linhas(
        await tx.execute(sql`
          update mister_perfil set noite_ok_em = ${agora.toISOString()}::timestamptz, noite_falha = null, sinal_ate = ${o.ate}::timestamptz, atualizado_em = clock_timestamp(),
                 retrato = coalesce(${o.retrato}::text, retrato), retrato_em = case when ${o.retrato}::text is null then retrato_em else ${agora.toISOString()}::timestamptz end
           where ${this.aVez(p, vez)} returning tenant_id`),
      );
      if (!terminou.length) return false;
      const dela = sql`tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid`;
      const guardadas = linhas(
        await tx.execute(sql`
          select id::text as id, assunto, sobre, ordem, chave, prova, perguntada_em is not null as perguntada from mister_perfil_linha
           where ${dela} and situacao = 'proposta' and rever_em > ${dataNoFuso(agora)}::date order by desde, id`),
      ) as PropostaGuardada[];
      const negadas = linhas(
        await tx.execute(sql`
          select distinct chave from mister_perfil_linha
           where ${dela} and chave is not null and situacao in ('recusada', 'apagada', 'trocada') and decidida_em > ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DA_RECUSADA}::int)`),
      ).map((l) => String(l.chave));
      const muda = juntarANoite({ guardadas, novas: o.novas, ativas: await this.perfil.vivas(tx, p, ['ativa']), negadas: new Set(negadas), respostas });
      if (muda.saem.length) await tx.execute(sql`delete from mister_perfil_linha where ${dela} and situacao = 'proposta' and id in (${sql.join(muda.saem.map((id) => sql`${id}::uuid`), sql`, `)})`);
      for (const c of muda.continuam)
        await tx.execute(sql`
          update mister_perfil_linha set prova = ${JSON.stringify(c.prova)}::jsonb, vezes = ${c.conta.vezes}::smallint, de = ${c.conta.de}::smallint, prova_desde = ${c.conta.desde}::date, atualizado_em = clock_timestamp()
           where id = ${c.id}::uuid`);
      for (const n of muda.entram)
        await tx.execute(sql`
          insert into mister_perfil_linha (tenant_id, colaborador_id, assunto, sobre, ordem, origem, situacao, prova, vezes, de, prova_desde, chave, rever_em)
          values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, ${n.assunto}, ${n.sobre}, ${n.ordem}, 'percebi', 'proposta', ${JSON.stringify(n.prova)}::jsonb, ${n.vezes}::smallint, ${n.de}::smallint,
                  ${n.desde}::date, ${n.chave}, ${somarDias(dataNoFuso(agora), DIAS_DO_PERCEBI)}::date)`);
      return true;
    });
  }

  // ───────────────────────────── a limpeza do dia ─────────────────────────────

  /** O que venceu sai, com a linha em "O que mudou"; o que já não vale há seis meses se apaga; e quem saiu da empresa não deixa perfil. */
  async limpar(agora = new Date(), soDaEmpresa?: string): Promise<void> {
    const so = (coluna: string) => (soDaEmpresa ? sql`and ${sql.raw(coluna)} = ${soDaEmpresa}::uuid` : sql``);
    const antigo = sql`${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DO_QUE_MUDOU}::int)`;
    // Rebaixada mantém o perfil (ela pode voltar); inativa ou excluída, não.
    const saiu = sql`(select c.tenant_id, c.id from colaborador c join empresa e on e.id = c.tenant_id where (c.deleted_at is not null or c.status <> 'ativo' or e.deleted_at is not null) ${so('c.tenant_id')})`;
    await this.db.transaction(async (tx: any) => {
      for (const t of ['mister_perfil_mudanca', 'mister_perfil_linha', 'mister_perfil'])
        await tx.execute(sql`delete from ${sql.raw(t)} x using ${saiu} s where x.tenant_id = s.tenant_id and x.colaborador_id = s.id`);
      await tx.execute(sql`
        with v as (
          update mister_perfil_linha set situacao = 'apagada', decidida_em = ${agora.toISOString()}::timestamptz, atualizado_em = clock_timestamp()
           where situacao = 'proposta' and rever_em <= ${dataNoFuso(agora)}::date ${so('tenant_id')}
          returning tenant_id, colaborador_id, assunto, ordem, id)
        insert into mister_perfil_mudanca (tenant_id, colaborador_id, quem, onde, acao, assunto, antes, linha_id)
        select tenant_id, colaborador_id, 'mister', 'noite', 'venceu', assunto, ordem, id from v order by id`);
      await tx.execute(sql`delete from mister_perfil_linha where situacao in ('trocada', 'apagada', 'recusada') and coalesce(decidida_em, atualizado_em) < ${antigo} ${so('tenant_id')}`);
      await tx.execute(sql`delete from mister_perfil_mudanca where em < ${antigo} ${so('tenant_id')}`);
    });
  }
}
