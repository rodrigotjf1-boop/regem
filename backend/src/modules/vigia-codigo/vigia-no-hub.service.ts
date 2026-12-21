import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import type { ResultadoDaEntrega } from '../../dms/integracao-dms';
import { HubDmsService } from '../integracao-api/hub-dms.service';
import { enderecoDoConsole } from './vigia-codigo.service';
import { A_FILA_DO_HUB, AchadoGuardado, LOTE_DA_HISTORIA, VIGIA_NO_HUB, achadoParaOHub, decisaoDoHub, historiaParaOHub } from './vigia-no-hub';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O VIGIA DE CÓDIGO ENTREGA NA FILA DE ACHADOS DO HUB (AG4, fase 2; mig 597 `@cloud-only`). Só na nuvem e só com o hub ligado
// (`HUB_LIGADO`). Em três passos, a cada 5 minutos, com dono (a vez em `hub_pego_em`, V129):
//  1. a HISTÓRIA, uma vez só: tudo o que o vigia já tinha, com o que foi decidido aqui. Feita, decidir passa a ser no hub;
//  2. cada VOLTA entregue aqui vai para lá, da mais velha para a mais nova, e fica pendente no banco até o "ok" (V147). A volta
//     sem achado também vai, se for recente: é o sinal de vida do vigia;
//  3. a LEITURA: o que cada achado virou lá volta para cá, para a memória do vigia (`GET /vigia/memoria`) não repetir o que já
//     foi decidido. Nunca mexe no achado que tem volta ainda não entregue: o daqui é mais novo.
// O E-MAIL do achado novo é do hub quando a leitura diz `avisa` (pacote 0.15.0). A palavra dele vale 30 minutos: sem ler de novo,
// o Regem volta a avisar; e a volta que o hub não recebeu em uma hora também (`vigia-codigo.service.ts`).
// Nada de rede dentro de transação (V167). O hub sem a fila (404), fora do ar ou desligado: tudo espera aqui, e a aba diz.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabelaOuColuna = (e: any) => ['42P01', '42703'].includes(e?.code ?? e?.cause?.code);

/** Quantas voltas por vez (a cada 3 horas entra uma: só junta se o hub ficou fora). */
const VOLTAS_POR_VEZ = 20;
/** A volta vazia mais velha que isto não vai: já não é sinal de vida. */
const HORAS_DO_SINAL = 4;
/** O hub sem a fila de achados: pergunta de novo depois disto. */
const MINUTOS_SEM_FILA = 30;
/** A volta que o hub recusou pelo formato espera isto, sem segurar as outras. */
const HORAS_DA_RECUSADA = 6;
/** Quanto vale o "eu aviso" do hub sem ler de novo (a leitura é a cada 5 min). */
const MINUTOS_DO_AVISA = 30;
/** Para de mandar antes de a vez vencer (10 min). */
const PRAZO_MS = 5 * 60_000;

const COLUNAS = sql`a.impressao, a.tipo, a.gravidade, a.titulo, a.arquivo, a.linha, a.regra, a.cenario, a.correcao, a.situacao, a.vezes, a.decisao_link, a.decisao_motivo`;
/** O instante em ISO com fuso (o contrato do hub pede), nunca o texto do `timestamptz`. */
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);
const guardado = (a: any): AchadoGuardado => ({ ...a, vezes: Number(a.vezes ?? 1), primeiro_em: iso(a.primeiro_em)!, ultimo_em: iso(a.ultimo_em)!, decidido_em: iso(a.decidido_em) });

export type HubDoVigia = Pick<HubDmsService, 'ligado' | 'entregarVolta' | 'trazerHistoria' | 'lerAchados'>;
export type ResultadoDaLigacao = 'desligado' | 'ocupado' | 'ok' | 'sem_fila' | 'depois' | 'recusado' | 'nao_leu' | 'falhou';

const MOTIVO: Partial<Record<ResultadoDaLigacao, string>> = {
  sem_fila: 'O hub ainda não tem a fila de achados. O Regem pergunta de novo em 30 minutos.',
  depois: 'O hub não respondeu. O Regem tenta de novo em 5 minutos, e nada se perde.',
  recusado: 'O hub recusou o formato de uma entrega. Ela espera 6 horas e tenta de novo, sem segurar as outras.',
  nao_leu: 'A entrega foi, mas não consegui ler o que foi decidido na fila do hub. Tento de novo em 5 minutos.',
  falhou: 'A ligação com a fila do hub falhou aqui no Regem. O motivo está no log da API.',
};

@Injectable()
export class VigiaNoHubService {
  private readonly logger = new Logger('VigiaNoHub');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** O cliente do hub mora no módulo da integração, que é só da nuvem: é pedido na hora (como no aviso ao GoGeM). */
  protected hub(): HubDoVigia | null {
    if (!this.moduleRef) return null;
    try {
      return this.moduleRef.get(HubDmsService, { strict: false });
    } catch {
      return null;
    }
  }

  // ONDE RODA: só na nuvem — o hub e as tabelas do vigia são só dela (migs 572 e 597 `@cloud-only`); no servidor da loja a
  // guarda sai na hora. A cada 5 min: a história (uma vez), as voltas pendentes e o que foi decidido na fila do hub.
  @Cron('*/5 * * * *')
  async rotinaDoHub(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      await this.sincronizar();
    } catch (e: any) {
      if (semTabelaOuColuna(e)) return; // as migs 572 ou 597 ainda não entraram: nada a fazer
      this.logger.warn(`vigia no hub: ${String(e?.message ?? e).slice(0, 200)}`);
    }
  }

  async sincronizar(): Promise<ResultadoDaLigacao> {
    const hub = this.hub();
    if (!hub?.ligado) return 'desligado';
    const [vez] = linhas(
      await this.db.execute(sql`
        update vigia_codigo_sinal set hub_pego_em = clock_timestamp()
         where id = 1 and (hub_pego_em is null or hub_pego_em < now() - interval '10 minutes')
           and (hub_tentar_em is null or hub_tentar_em <= now())
        returning hub_pego_em::text as pego, hub_historia_em is not null as tem_historia`),
    );
    if (!vez) return 'ocupado';
    let r: ResultadoDaLigacao = 'falhou';
    try {
      r = await this.passos(hub, String(vez.pego), !!vez.tem_historia);
    } catch (e: any) {
      this.logger.warn(`vigia no hub: a ligação falhou: ${String(e?.message ?? e).slice(0, 200)}`);
    } finally {
      const erro = MOTIVO[r] ?? null;
      // Só quem tem a vez grava o desfecho: a vez vencida, pega por outro, não é sobrescrita.
      await this.db.execute(sql`
        update vigia_codigo_sinal set hub_pego_em = null, hub_erro = ${erro}, hub_erro_em = ${erro ? sql`clock_timestamp()` : sql`null`},
               hub_tentar_em = ${r === 'sem_fila' ? sql`now() + make_interval(mins => ${MINUTOS_SEM_FILA}::int)` : sql`null`}
         where id = 1 and hub_pego_em = ${String(vez.pego)}::timestamptz`);
    }
    return r;
  }

  private async passos(hub: HubDoVigia, pego: string, temHistoria: boolean): Promise<ResultadoDaLigacao> {
    if (!temHistoria) {
      const h = await this.mandarHistoria(hub, pego);
      if (h !== 'ok') return h;
    }
    const v = await this.mandarVoltas(hub);
    if (v === 'sem_fila' || v === 'depois') return v;
    const leu = await this.lerDoHub(hub);
    return leu ? v : 'nao_leu';
  }

  /** Passo 1: a lista inteira, uma vez. Enquanto a vez está de pé e a história não foi, `decidir` espera (409). */
  private async mandarHistoria(hub: HubDoVigia, pego: string): Promise<ResultadoDaLigacao> {
    // O mesmo retrato para os dois: a volta que chegar depois dele fica pendente e vai no passo 2.
    const { achados, voltas } = await this.db.transaction(
      async (tx: any) => ({
        achados: linhas(await tx.execute(sql`select ${COLUNAS}, a.primeiro_em, a.ultimo_em, a.decidido_em from vigia_codigo_achado a order by a.primeiro_em, a.id`)).map(guardado),
        voltas: linhas(await tx.execute(sql`select id from vigia_codigo_volta where hub_em is null`)).map((x) => String(x.id)),
      }),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    const onde = enderecoDoConsole();
    // A lista vazia também pergunta: é a resposta que diz se o hub já tem a fila.
    for (let i = 0; i === 0 || i < achados.length; i += LOTE_DA_HISTORIA) {
      const r = await hub.trazerHistoria({ vigia: VIGIA_NO_HUB, achados: achados.slice(i, i + LOTE_DA_HISTORIA).map((a) => historiaParaOHub(a, onde)) });
      if (r !== 'ok') return r;
    }
    const minha = await this.db.transaction(async (tx: any) => {
      const [s] = linhas(await tx.execute(sql`update vigia_codigo_sinal set hub_historia_em = clock_timestamp() where id = 1 and hub_pego_em = ${pego}::timestamptz returning id`));
      if (!s) return false;
      await tx.execute(sql`update vigia_codigo_volta set hub_em = clock_timestamp() where hub_em is null and id in (select x::uuid from jsonb_array_elements_text(${JSON.stringify(voltas)}::jsonb) x)`);
      return true;
    });
    // A vez venceu no meio: outra rodada manda de novo (no hub, a história só acrescenta).
    if (!minha) return 'depois';
    this.logger.log(`vigia no hub: a história foi (${achados.length} achados). As decisões passam a ser na fila de achados do hub.`);
    return 'ok';
  }

  /** Passo 2: as voltas pendentes, da mais velha para a mais nova. */
  private async mandarVoltas(hub: HubDoVigia): Promise<ResultadoDaLigacao> {
    const comeco = Date.now();
    const pendentes = linhas(
      await this.db.execute(sql`
        select v.id, v.recebida_em < now() - make_interval(hours => ${HORAS_DO_SINAL}::int) as velha
          from vigia_codigo_volta v
         where v.hub_em is null and (v.hub_pular_ate is null or v.hub_pular_ate <= now())
         order by v.recebida_em, v.id limit ${VOLTAS_POR_VEZ}`),
    );
    const onde = enderecoDoConsole();
    let pior: ResultadoDaLigacao = 'ok';
    for (const v of pendentes) {
      if (Date.now() - comeco > PRAZO_MS) return 'depois';
      const achados = linhas(
        await this.db.execute(sql`
          select ${COLUNAS}, a.primeiro_em, a.ultimo_em, a.decidido_em
            from vigia_codigo_achado_volta av join vigia_codigo_achado a on a.id = av.achado_id
           where av.volta_id = ${v.id} order by a.primeiro_em, a.id`),
      ).map(guardado);
      let r: ResultadoDaEntrega = 'ok';
      // O hub nunca recebe `regras_conferidas` daqui: o vigia olha só o que mudou, e não ter olhado não é não ter achado.
      if (achados.length || !v.velha) r = await hub.entregarVolta({ vigia: VIGIA_NO_HUB, achados: achados.map((a) => achadoParaOHub(a, onde)) });
      if (r === 'sem_fila' || r === 'depois') return r;
      if (r === 'recusado') {
        pior = 'recusado';
        this.logger.warn(`vigia no hub: a volta ${v.id} foi recusada pelo formato`);
        await this.db.execute(sql`update vigia_codigo_volta set hub_pular_ate = now() + make_interval(hours => ${HORAS_DA_RECUSADA}::int) where id = ${v.id}`);
        continue;
      }
      await this.db.execute(sql`update vigia_codigo_volta set hub_em = clock_timestamp(), hub_pular_ate = null where id = ${v.id}`);
    }
    return pior;
  }

  /** Passo 3: o que foi decidido lá. "Não li" nunca vira "não há nada": a falha não mexe em achado nenhum. */
  private async lerDoHub(hub: HubDoVigia): Promise<boolean> {
    const lido = await hub.lerAchados(VIGIA_NO_HUB);
    if (!lido) return false;
    const decisoes = JSON.stringify([...new Map(lido.achados.map((a) => [a.chave, decisaoDoHub(a)])).values()]);
    await this.db.transaction(async (tx: any) => {
      // A mesma trava da entrega (`entregar`): a volta que está entrando termina antes, e o "pendente" abaixo já a vê.
      await tx.execute(sql`update vigia_codigo_sinal set hub_lido_em = clock_timestamp(), hub_endereco = ${lido.endereco},
               hub_avisa_ate = ${lido.avisa ? sql`clock_timestamp() + make_interval(mins => ${MINUTOS_DO_AVISA}::int)` : sql`null`} where id = 1`);
      const veio = sql`jsonb_to_recordset(${decisoes}::jsonb) as x(chave text, codigo text, para text, link text, motivo text, em timestamptz)`;
      await tx.execute(sql`update vigia_codigo_achado a set hub_codigo = x.codigo from ${veio} where a.impressao = x.chave and a.hub_codigo is distinct from x.codigo`);
      await tx.execute(sql`
        update vigia_codigo_achado a set
               situacao = case when x.para = 'aberto' then (case when a.situacao = 'corrigido' then 'voltou' else 'novo' end) else x.para end,
               situacao_anterior = null,
               decisao_link = x.link, decisao_motivo = x.motivo,
               decidido_em = case when x.para = 'aberto' then null else coalesce(x.em, clock_timestamp()) end,
               decidido_por = case when x.para = 'aberto' then null else ${A_FILA_DO_HUB}::text end,
               historico = (case when jsonb_array_length(a.historico) >= 100 then a.historico - 0 else a.historico end)
                           || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
                                'em', to_char(coalesce(x.em, clock_timestamp()) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                                'oque', case when x.para = 'aberto' then 'desfez' else 'decisao' end, 'quem', ${A_FILA_DO_HUB}::text,
                                'para', case when x.para = 'aberto' then (case when a.situacao = 'corrigido' then 'voltou' else 'novo' end) else x.para end,
                                'link', x.link, 'motivo', x.motivo))),
               atualizado_em = clock_timestamp()
          from ${veio}
         where a.impressao = x.chave
           and case when x.para = 'aberto' then a.situacao not in ('novo', 'voltou')
                    else a.situacao <> x.para or (x.em is not null and x.em > a.decidido_em + interval '2 seconds') end
           and not exists (select 1 from vigia_codigo_achado_volta av join vigia_codigo_volta v on v.id = av.volta_id
                            where av.achado_id = a.id and v.hub_em is null)`);
    });
    return true;
  }
}
