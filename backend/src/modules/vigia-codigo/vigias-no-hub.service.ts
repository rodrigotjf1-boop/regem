import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { hojeISO, horaNoFuso, somarDias } from '../../common/data';
import { FUSO_SQL, instanteDe } from '../../common/fuso-sql';
import { ehServidorLocal } from '../../common/modo';
import type { VoltaDoVigia } from '../../dms/integracao-dms';
import { ID_DA_EMPRESA_DE_AVALIACAO } from '../../common/avaliacao-do-atendente';
import { FONTES_VIGIADAS } from '../dependencias/dependencias-fontes';
import { MODELO_MAIS_CARO, custoEstimadoUsd, usoDaSoma } from '../ia/ia.regras';
import { HubDmsService } from '../integracao-api/hub-dms.service';
import { VigiaService, vigiaLigado } from '../vigia/vigia.service';
import { enderecoDoConsole } from './vigia-codigo.service';
import {
  DA_LOJA_PARA_A_FILA, DIAS_QUE_RECEBIA, HORAS_SEM_RECEBER, LeituraDaFonte, NumeroCalado, Rodada, UsoDoAgente, VIGIAS_DO_REGEM, VigiaDoRegem, VoltaPronta, marcaDe,
  voltaDaProvaDoAtendente, voltaDaProvaDoMister, voltaDasDependencias, voltaDoAuditor, voltaDosIncidentes,
} from './vigias-no-hub';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS OUTROS VIGIAS DO REGEM NA FILA DE ACHADOS DO HUB (AG4, fase 4; mig 597 `@cloud-only`). De hora em hora, só na nuvem e só com
// o hub ligado. Eles já existiam e cada um já guarda o que achou na tabela dele: aqui só se lê essa tabela e se entrega o retrato
// do que está aberto agora. Por isso não há fila de saída: a volta que não chegou é refeita na hora seguinte, com o estado novo.
//  • Cada vigia tem a sua vez (`pego_em`), e a falha de um não segura os outros.
//  • O sinal de vida é do VIGIA, não deste carteiro (V153): se o vigia da loja não deu volta neste processo, ou a leitura das
//    páginas oficiais parou, nada vai, e é o hub que avisa que ele parou de dar sinal.
//  • A prova só vai quando há rodada nova terminada. Rodar a prova custa IA e segue sendo uma decisão de gente, no console.
//  • Nada de rede dentro de transação (V167).

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => (e?.code ?? e?.cause?.code) === '42P01';
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);

/** Sem novidade, de quantas em quantas horas o vigia manda a volta assim mesmo (o sinal de vida). Nulo: só com novidade. */
const SINAL_HORAS: Readonly<Record<VigiaDoRegem, number | null>> = { dependencias: 12, incidentes_da_loja: 1, auditor: 1, prova_mister: null, prova_atendente: null };
/** A volta do vigia da loja é de minuto em minuto: mais velha que isto, ele parou. */
const MINUTOS_DA_VOLTA_DA_LOJA = 15;
/** A leitura das páginas oficiais é diária: mais velha que isto, ela parou. */
const HORAS_DA_LEITURA = 36;
/** A hora, em São Paulo, em que se olha se algum número de WhatsApp parou de receber (uma vez por dia). */
const HORA_DO_WHATSAPP = '09';
const DIAS_DE_USO = 28;
const HORAS_DA_RECUSADA = 6;

export type HubDosVigias = Pick<HubDmsService, 'ligado' | 'entregarVolta'>;
export type ResultadoDoVigia = 'desligado' | 'ocupado' | 'sem_sinal' | 'sem_novidade' | 'ok' | 'sem_fila' | 'depois' | 'recusado' | 'falhou';

const MOTIVO: Partial<Record<ResultadoDoVigia, string>> = {
  sem_fila: 'O hub ainda não tem a fila de achados.',
  depois: 'O hub não respondeu.',
  recusado: 'O hub recusou o formato da volta.',
  falhou: 'A leitura falhou aqui no Regem. O motivo está no log da API.',
};

@Injectable()
export class VigiasNoHubService {
  private readonly logger = new Logger('VigiasNoHub');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** O hub e o vigia da loja moram em módulos só da nuvem: são pedidos na hora. */
  private pedir<T>(classe: new (...a: any[]) => T): T | null {
    try {
      return this.moduleRef?.get(classe, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }
  protected hub(): HubDosVigias | null {
    return this.pedir(HubDmsService);
  }
  /** Quando o vigia do servidor da loja deu a última volta neste processo. Nulo: desligado, ou ainda não deu. */
  protected ultimaVoltaDaLoja(): Date | null {
    return vigiaLigado() ? (this.pedir(VigiaService)?.ultimaVoltaEm ?? null) : null;
  }

  // ONDE RODA: só na nuvem — o hub e as tabelas lidas são só dela (mig 597 `@cloud-only`); no servidor da loja a guarda sai na
  // hora. De hora em hora, aos 17 minutos (a leitura das páginas oficiais é às 06:07 UTC).
  @Cron('17 * * * *')
  async rotinaDosVigias(): Promise<void> {
    if (ehServidorLocal()) return;
    for (const vigia of VIGIAS_DO_REGEM) {
      try {
        const r = await this.entregar(vigia);
        if (r === 'desligado') return;
      } catch (e: any) {
        if (semTabela(e)) return; // a mig 597 ainda não entrou: nada a fazer
        this.logger.warn(`vigias no hub: ${vigia}: ${String(e?.message ?? e).slice(0, 200)}`);
      }
    }
  }

  async entregar(vigia: VigiaDoRegem, agora: Date = new Date()): Promise<ResultadoDoVigia> {
    const hub = this.hub();
    if (!hub?.ligado) return 'desligado';
    const [vez] = linhas(
      await this.db.execute(sql`
        insert into vigia_entrega_hub as v (vigia, pego_em) values (${vigia}, clock_timestamp())
        on conflict (vigia) do update set pego_em = clock_timestamp()
          where (v.pego_em is null or v.pego_em < now() - interval '10 minutes') and (v.tentar_em is null or v.tentar_em <= now())
        returning v.pego_em::text as pego, v.marca, v.entregue_em as "entregueEm"`),
    );
    if (!vez) return 'ocupado';
    let r: ResultadoDoVigia = 'falhou';
    let marca: string | null = null;
    try {
      let volta: VoltaPronta | null = null;
      let falhou = false;
      try {
        volta = await this.montar(vigia, agora);
      } catch (e: any) {
        falhou = true;
        this.logger.warn(`vigias no hub: ${vigia}: não consegui ler: ${String(e?.message ?? e).slice(0, 200)}`);
      }
      if (falhou) {
        // Nenhum achado muda lá, e o console do hub mostra que este vigia está sem sinal.
        await hub.entregarVolta({ vigia, erro: 'O Regem não conseguiu ler o que este vigia guardou. O motivo está no log da API.' } satisfies VoltaDoVigia);
      } else if (!volta) {
        r = 'sem_sinal';
      } else {
        marca = marcaDe(volta);
        const sinal = SINAL_HORAS[vigia];
        // Meia hora de folga: o relógio da rotina não cai sempre no mesmo segundo.
        const recente = sinal === null || (!!vez.entregueEm && Date.now() - new Date(vez.entregueEm).getTime() < (sinal - 0.5) * 3_600_000);
        r = marca === vez.marca && recente ? 'sem_novidade' : await hub.entregarVolta(volta);
      }
    } finally {
      const erro = MOTIVO[r] ?? null;
      const espera = r === 'recusado' ? HORAS_DA_RECUSADA : 0;
      // Só quem tem a vez grava o desfecho.
      await this.db.execute(sql`
        update vigia_entrega_hub
           set pego_em = null, erro = ${erro}, erro_em = ${erro ? sql`clock_timestamp()` : sql`null`},
               tentar_em = ${espera ? sql`now() + make_interval(hours => ${espera}::int)` : sql`null`},
               marca = ${r === 'ok' ? sql`${marca}::text` : sql`marca`}, entregue_em = ${r === 'ok' ? sql`clock_timestamp()` : sql`entregue_em`}
         where vigia = ${vigia} and pego_em = ${String(vez.pego)}::timestamptz`);
    }
    return r;
  }

  /** O retrato de agora. Nulo: o vigia não deu sinal (ou a prova nunca rodou), e não há o que dizer. */
  private montar(vigia: VigiaDoRegem, agora: Date): Promise<VoltaPronta | null> {
    if (vigia === 'dependencias') return this.dependencias(agora);
    if (vigia === 'incidentes_da_loja') return this.incidentes(agora);
    if (vigia === 'auditor') return this.auditor();
    return this.prova(vigia);
  }

  private async dependencias(agora: Date): Promise<VoltaPronta | null> {
    const lidas = linhas(
      await this.db.execute(sql`
        select fonte, mudou_em as "mudouEm", decisao is not null as decidida, conferida_em as "conferidaEm", lida_em as "lidaEm", falha from dependencia_leitura`),
    );
    const ultima = Math.max(0, ...lidas.map((l) => (l.lidaEm ? new Date(l.lidaEm).getTime() : 0)));
    if (agora.getTime() - ultima > HORAS_DA_LEITURA * 3_600_000) return null;
    const leituras = FONTES_VIGIADAS.flatMap((f): LeituraDaFonte[] => {
      const l = lidas.find((x) => String(x.fonte) === f.id);
      return l ? [{ fonte: f.id, nome: f.nome, mudouEm: iso(l.mudouEm), decidida: l.decidida === true, conferidaEm: iso(l.conferidaEm), lidaEm: iso(l.lidaEm), falha: l.falha ?? null }] : [];
    });
    // O episódio aberto é o da mig 579: só a leitura conclusiva o fecha, e só a UF com loja que depende da tabela da DMS conta.
    const vencidas = linhas(await this.db.execute(sql`select item, nome, textos from dependencia_vencida order by item`)).map((v) => ({
      item: String(v.item),
      nome: String(v.nome),
      textos: Array.isArray(v.textos) ? v.textos.map(String) : [],
    }));
    return voltaDasDependencias(vencidas, leituras, agora, enderecoDoConsole());
  }

  private async incidentes(agora: Date): Promise<VoltaPronta | null> {
    const ultima = this.ultimaVoltaDaLoja();
    if (!ultima || agora.getTime() - ultima.getTime() > MINUTOS_DA_VOLTA_DA_LOJA * 60_000) return null;
    const regras = sql.join(Object.keys(DA_LOJA_PARA_A_FILA).map((r) => sql`${r}`), sql`, `);
    const abertos = linhas(
      await this.db.execute(sql`
        select regra, chave, gravidade, equipamento_id::text as "equipamentoId", evidencia, primeira_em as "primeiraEm"
          from vigia_incidente where situacao = 'aberto' and regra in (${regras}) order by primeira_em, id`),
    ).map((i) => ({ ...i, primeiraEm: iso(i.primeiraEm)! })) as any[];
    const numeros = horaNoFuso(agora).startsWith(HORA_DO_WHATSAPP) ? await this.numerosCalados(agora) : null;
    return voltaDosIncidentes(abertos, numeros, agora, enderecoDoConsole());
  }

  /** O número oficial ligado que recebia quase todo dia e parou. Só a contagem: nem telefone, nem texto. */
  private async numerosCalados(agora: Date): Promise<NumeroCalado[]> {
    const ate = agora.toISOString();
    return linhas(
      await this.db.execute(sql`
        select m.tenant_id::text as "empresaId", count(distinct (m.criado_em at time zone ${FUSO_SQL})::date)::int as dias, max(m.criado_em) as ultima
          from whatsapp_mensagem m
         where m.direcao = 'entrada' and m.criado_em > ${ate}::timestamptz - make_interval(days => ${DIAS_DE_USO}::int) and m.tenant_id <> ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid
           and exists (select 1 from cardapio_config c where c.tenant_id = m.tenant_id and c.wa_cloud_phone_id is not null)
         group by m.tenant_id
        having count(distinct (m.criado_em at time zone ${FUSO_SQL})::date) >= ${DIAS_QUE_RECEBIA}
           and max(m.criado_em) < ${ate}::timestamptz - make_interval(hours => ${HORAS_SEM_RECEBER}::int)
         order by 1`),
    ).map((n) => ({ empresaId: String(n.empresaId), dias: Number(n.dias), ultima: iso(n.ultima)! }));
  }

  private async auditor(): Promise<VoltaPronta> {
    const hoje = hojeISO();
    const porModelo = linhas(
      await this.db.execute(sql`
        select recurso, dia::text as dia, modelo, sum(chamadas)::int as chamadas, sum(falhas)::int as falhas,
               sum(tokens_entrada)::float8 as entrada, sum(tokens_cache_escrita)::float8 as "cacheEscrita", sum(tokens_cache_escrita_1h)::float8 as "cacheEscrita1h",
               sum(tokens_cache_leitura)::float8 as "cacheLeitura", sum(tokens_saida)::float8 as saida
          from ia_uso_dia where dia between ${somarDias(hoje, -1 - DIAS_DE_USO)}::date and ${somarDias(hoje, -1)}::date
         group by recurso, dia, modelo`),
    );
    const usos = new Map<string, UsoDoAgente>();
    for (const l of porModelo) {
      const chave = `${l.recurso}|${l.dia}`;
      const u = usos.get(chave) ?? { recurso: String(l.recurso), dia: String(l.dia), chamadas: 0, falhas: 0, custoUsd: 0 };
      const uso = usoDaSoma(l);
      u.chamadas += Number(l.chamadas);
      u.falhas += Number(l.falhas);
      // Modelo sem preço na tabela conta pelo mais caro (nunca a menos), como no teto da IA incluída.
      u.custoUsd += custoEstimadoUsd(String(l.modelo), uso) ?? custoEstimadoUsd(MODELO_MAIS_CARO, uso)!;
      usos.set(chave, u);
    }
    let seguradas: number | null = null;
    try {
      const [s] = linhas(
        await this.db.execute(sql`
          select count(*)::int as n from mister_diario
           where barrou in ('teto_hora', 'teto_dia') and em >= ${instanteDe(`${somarDias(hoje, -1)} 00:00`)} and em < ${instanteDe(`${hoje} 00:00`)}`),
      );
      seguradas = Number(s.n);
    } catch (e: any) {
      if (!semTabela(e)) throw e; // a mig 592 ainda não entrou: o resto do auditor segue
    }
    return voltaDoAuditor([...usos.values()], seguradas, hoje, enderecoDoConsole());
  }

  private async prova(vigia: 'prova_mister' | 'prova_atendente'): Promise<VoltaPronta | null> {
    const tabela = vigia === 'prova_mister' ? sql`mister_avaliacao` : sql`atendente_avaliacao`;
    const [l] = linhas(
      await this.db.execute(sql`
        select coalesce(terminada_em, iniciada_em) as "terminadaEm", versao, casos from ${tabela} where situacao = 'terminou' order by iniciada_em desc limit 1`),
    );
    if (!l) return null;
    const rodada: Rodada = { terminadaEm: iso(l.terminadaEm)!, versao: String(l.versao), casos: Array.isArray(l.casos) ? l.casos : [] };
    return vigia === 'prova_mister' ? voltaDaProvaDoMister(rodada, enderecoDoConsole()) : voltaDaProvaDoAtendente(rodada, enderecoDoConsole());
  }
}
