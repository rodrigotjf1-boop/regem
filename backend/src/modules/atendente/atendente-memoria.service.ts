import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { TETOS, VezDaConversa, horaEmBrasilia } from './atendente.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
const semTabela = (e: any) => e?.code === '42P01' || e?.cause?.code === '42P01';

/**
 * A MEMÓRIA DO ATENDENTE (mig 519, só nuvem): as últimas vezes de cada conversa, com as ferramentas usadas (ERR-663). No
 * lugar do Redis do n8n: sobrevive ao deploy e está no mesmo banco que o resto. Ler e guardar nunca derrubam a resposta —
 * sem a tabela (antes da migration) ou com o banco falhando, o atendente responde sem memória e a falha fica no log.
 */
@Injectable()
export class AtendenteMemoriaService {
  private readonly logger = new Logger('AtendenteMemoria');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** As últimas vezes desta conversa (das últimas horas), da mais velha para a mais nova. */
  async ler(tenantId: string, conversa: string): Promise<VezDaConversa[]> {
    try {
      const r = linhas(
        await this.db.execute(sql`
          select pergunta, resposta, consultas, criado_em
            from atendente_turno
           where tenant_id = ${tenantId}::uuid and conversa = ${conversa}
             and criado_em > clock_timestamp() - make_interval(hours => ${TETOS.memoriaHoras})
           order by criado_em desc
           limit ${TETOS.memoriaVezes}`),
      );
      return r.reverse().map((l) => {
        const em = l.criado_em instanceof Date ? l.criado_em : new Date(l.criado_em);
        return {
          pergunta: String(l.pergunta ?? ''),
          resposta: String(l.resposta ?? ''),
          consultas: Array.isArray(l.consultas) ? l.consultas.map(String) : [],
          hora: horaEmBrasilia(em),
          em,
        };
      });
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a memória da conversa não foi lida (o atendente responde sem ela): ${e?.code ?? e?.message ?? e}`);
      return [];
    }
  }

  /** Guarda a vez que acabou de ser respondida. Nunca lança. */
  async guardar(tenantId: string, conversa: string, vez: { pergunta: string; resposta: string; consultas: string[] }, trilha: unknown): Promise<void> {
    if (!vez.pergunta.trim() || !vez.resposta.trim()) return;
    try {
      await this.db.execute(sql`
        insert into atendente_turno (tenant_id, conversa, pergunta, resposta, consultas, trilha)
        values (${tenantId}::uuid, ${conversa}, ${vez.pergunta.slice(0, 4000)}, ${vez.resposta.slice(0, 8000)},
                ${JSON.stringify(vez.consultas)}::jsonb, ${JSON.stringify(trilha ?? null)}::jsonb)`);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a vez da conversa não foi guardada: ${e?.code ?? e?.message ?? e}`);
    }
  }

  /** A limpeza diária (LGPD): o texto das conversas sai em 30 dias. Só na nuvem. */
  @Cron('0 20 6 * * *')
  async limpar(): Promise<number> {
    if (ehServidorLocal()) return 0;
    try {
      const r: any = await this.db.execute(sql`
        delete from atendente_turno where criado_em < clock_timestamp() - make_interval(days => ${TETOS.retencaoDias})`);
      return Number(r?.rowCount ?? 0);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a limpeza da memória do atendente falhou: ${e?.code ?? e?.message ?? e}`);
      return 0;
    }
  }
}
