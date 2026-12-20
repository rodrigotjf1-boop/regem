import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { canalDoTrabalhador, type CanalDaLoja } from './canal-do-trabalhador';
import { MODELO_DO_AVISO_DA_CONVOCACAO } from './convocacao.service';
import { mandarAoTrabalhador, type ResultadoDoEnvioAoTrabalhador } from './envio-ao-trabalhador';
import { criarLinksDoTrabalhador, linkDoTrabalhador, lojaParaOTrabalhador } from './link-do-trabalhador';
import { emPartes } from './oferta.service';
import { avisoDoFimDoPrazo, EVENTO_SEM_RESPOSTA, textoDoAvisoDaConvocacao, variaveisDoAvisoDaConvocacao } from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PRAZO DA CONVOCAÇÃO (frente 3 da contratação, fase 7; CLT, art. 452-A §2º: o silêncio em 1 dia útil vale recusa; protótipo
// A:186 e A:195). A cada minuto, a convocação que espera a resposta — também a que ficou em "enviando" (o envio caiu depois do
// commit: a pessoa responde pelo link do mesmo jeito) — e passou do prazo (a hora do BANCO — V144) vira "sem resposta", com o
// evento "Sem resposta em 1 dia útil: vale como recusa", a auditoria e o aviso reservado (`aviso_fim = 'reservado'`), numa
// transação por lote, `skip locked` (várias réplicas não pisam umas nas outras; a resposta que chega junto espera a trava e lê
// "o prazo terminou"). Depois do commit (V167), o aviso à pessoa: o texto dentro das 24 h, o modelo `convocacao_aviso` fora delas,
// e o resultado gravado só onde ainda está reservado. O turno segue em aberto na Escala: a alocação nunca foi ocupada.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const LOTE = 200;
/** Lotes numa volta (o resto fica para o minuto seguinte). */
const LOTES_POR_VOLTA = 10;
const AVISOS_AO_MESMO_TEMPO = 4;

interface Fechada {
  id: string;
  tenantId: string;
  unidadeId: string;
  colaboradorId: string;
  data: string;
  telefone: string;
  codigo: string;
}

export interface VoltaDoPrazo {
  fechadas: number;
  avisos: { convocacaoId: string; resultado: ResultadoDoEnvioAoTrabalhador }[];
}

@Injectable()
export class ConvocacaoRotinaService {
  private readonly log = new Logger('ConvocacaoPrazo');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    @Optional() private readonly cloud?: WhatsappCloudService,
  ) {}

  // ONDE RODA: só na nuvem (a convocação é @cloud-only; a guarda abaixo sai cedo no servidor da loja). A cada minuto: o prazo
  // fecha no fim do dia útil, e a pessoa que responde depois dele lê "o prazo terminou" pela própria resposta.
  @Cron(CronExpression.EVERY_MINUTE)
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const r = await this.fecharOsPrazos();
      if (r.fechadas) this.log.log(`Convocações: ${r.fechadas} sem resposta no prazo (vale como recusa).`);
    } catch (e: any) {
      // Banco sem a 590 (a migration ainda não entrou): nada a fazer, sem barulho.
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return;
      this.log.error(`A rotina do prazo da convocação falhou: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta inteira (exposta para o teste). `soDaEmpresa` é só do teste (V32). */
  async fecharOsPrazos(soDaEmpresa?: string): Promise<VoltaDoPrazo> {
    const volta: VoltaDoPrazo = { fechadas: 0, avisos: [] };
    if (ehServidorLocal()) return volta;
    for (let i = 0; i < LOTES_POR_VOLTA; i++) {
      const fechadas = await this.umLote(soDaEmpresa);
      volta.fechadas += fechadas.length;
      volta.avisos.push(...(await this.avisar(fechadas)));
      if (fechadas.length < LOTE) break;
    }
    return volta;
  }

  /** Um lote: fecha, grava os eventos, a auditoria e um link novo por pessoa, numa transação. */
  private async umLote(soDaEmpresa?: string): Promise<Fechada[]> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const r = linhas(
          await tx.execute(sql`
            with alvo as (
              select c.id, c.tenant_id, c.colaborador_id
                from convocacao c
               where c.situacao in ('enviando', 'esperando') and c.prazo_resposta_em <= now()
                 ${soDaEmpresa ? sql`and c.tenant_id = ${soDaEmpresa}::uuid` : sql``}
               order by c.prazo_resposta_em, c.id
               limit ${LOTE}
               for update of c skip locked)
            update convocacao c
               set situacao = 'sem_resposta', respondida_em = clock_timestamp(), respondida_por = 'prazo', aviso_fim = 'reservado'
              from alvo
              left join colaborador col on col.id = alvo.colaborador_id and col.tenant_id = alvo.tenant_id
             where c.id = alvo.id
            returning c.id::text as id, c.tenant_id::text as tenant_id, c.unidade_id::text as unidade_id,
                      c.colaborador_id::text as colaborador_id, to_char(c.data, 'YYYY-MM-DD') as data,
                      coalesce(col.telefone, '') as telefone`),
        );
        if (!r.length) return [];
        const ids = sql.join(r.map((c) => sql`${c.id}::uuid`), sql`, `);
        const empresas = sql.join(r.map((c) => sql`${c.tenant_id}::uuid`), sql`, `);
        await tx.execute(sql`
          insert into convocacao_evento (tenant_id, convocacao_id, tipo, detalhe)
          select x.tenant_id, x.convocacao_id, 'sem_resposta', ${EVENTO_SEM_RESPOSTA}
            from unnest(array[${ids}]::uuid[], array[${empresas}]::uuid[]) as x(convocacao_id, tenant_id)`);
        // A trilha, na ordem da empresa (a cabeça da corrente de cada uma é travada uma vez, sempre na mesma ordem).
        const ordenadas = [...r].sort((a, b) => (a.tenant_id < b.tenant_id ? -1 : a.tenant_id > b.tenant_id ? 1 : a.id < b.id ? -1 : 1));
        for (const c of ordenadas)
          await this.auditoria.registrarNaTransacao(tx, {
            tenantId: String(c.tenant_id),
            unidadeId: String(c.unidade_id),
            atorId: null,
            atorPerfil: null,
            atorTipo: 'sistema',
            tipo: 'pessoas',
            acao: 'convocacao.sem_resposta',
            entidadeTipo: 'convocacao',
            entidadeId: String(c.id),
            detalhe: { data: String(c.data) },
            origem: 'rotina',
          });
        // Um link novo por pessoa (o aviso leva o "Ver meus turnos"), agrupado por loja.
        const porLoja = new Map<string, { tenantId: string; unidadeId: string; pessoas: string[] }>();
        for (const c of r) {
          const k = `${c.tenant_id}|${c.unidade_id}`;
          const g = porLoja.get(k) ?? { tenantId: String(c.tenant_id), unidadeId: String(c.unidade_id), pessoas: [] };
          g.pessoas.push(String(c.colaborador_id));
          porLoja.set(k, g);
        }
        const codigos = new Map<string, string>();
        for (const [k, g] of porLoja) {
          const m = await criarLinksDoTrabalhador(tx, { tenantId: g.tenantId, unidadeId: g.unidadeId, colaboradorIds: g.pessoas });
          for (const [pessoa, codigo] of m) codigos.set(`${k}|${pessoa}`, codigo);
        }
        return r.map((c) => ({
          id: String(c.id),
          tenantId: String(c.tenant_id),
          unidadeId: String(c.unidade_id),
          colaboradorId: String(c.colaborador_id),
          data: String(c.data),
          telefone: String(c.telefone ?? ''),
          codigo: codigos.get(`${c.tenant_id}|${c.unidade_id}|${c.colaborador_id}`)!,
        }));
      }),
    );
  }

  /** Depois do commit: o aviso do fim do prazo a cada pessoa (A:186). Nunca lança — cada aviso vira um resultado. */
  private async avisar(fechadas: Fechada[]): Promise<VoltaDoPrazo['avisos']> {
    if (!fechadas.length) return [];
    const canais = new Map<string, Promise<CanalDaLoja>>();
    const lojas = new Map<string, Promise<string>>();
    return emPartes(fechadas, AVISOS_AO_MESMO_TEMPO, async (c) => {
      if (!canais.has(c.tenantId))
        canais.set(
          c.tenantId,
          canalDoTrabalhador(this.db, c.tenantId, MODELO_DO_AVISO_DA_CONVOCACAO).catch((e: any): CanalDaLoja => {
            this.log.warn(`o canal do WhatsApp não foi lido (o aviso do prazo não sai): ${String(e?.message ?? e).slice(0, 200)}`);
            return { tipo: 'sem_whatsapp', modelo: null };
          }),
        );
      const k = `${c.tenantId}|${c.unidadeId}`;
      if (!lojas.has(k)) lojas.set(k, lojaParaOTrabalhador(this.db, c.tenantId, c.unidadeId).catch(() => ''));
      const canal = await canais.get(c.tenantId)!;
      const loja = await lojas.get(k)!;
      const aviso = avisoDoFimDoPrazo(c.data);
      const link = linkDoTrabalhador(c.codigo);
      const envio = await mandarAoTrabalhador(
        this.db,
        this.cloud,
        c.tenantId,
        canal,
        {
          telefone: c.telefone,
          texto: textoDoAvisoDaConvocacao(loja, aviso, link),
          modelo: { nome: MODELO_DO_AVISO_DA_CONVOCACAO, variaveis: variaveisDoAvisoDaConvocacao(loja, aviso), payloads: [], urlSufixo: c.codigo },
          partes: [{ texto: aviso }, { texto: 'Seus turnos:', link: { url: link, rotulo: 'Ver meus turnos' } }],
        },
        this.log,
      );
      try {
        await this.db.execute(sql`
          update convocacao set aviso_fim = ${envio.resultado}
           where id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid and aviso_fim = 'reservado'`);
      } catch (e: any) {
        this.log.warn(`o resultado do aviso do prazo não foi gravado: ${String(e?.message ?? e).slice(0, 200)}`);
      }
      return { convocacaoId: c.id, resultado: envio.resultado };
    });
  }
}
