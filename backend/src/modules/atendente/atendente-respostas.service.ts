import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { randomUUID } from 'node:crypto';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { responderADe } from './atendente.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
const semTabela = (e: any) => e?.code === '42P01' || e?.cause?.code === '42P01';

/** Quanto tempo uma resposta pode ficar "respondendo" antes de ser dada como parada (o prazo dela é 75 s + voz + envio). */
export const RESPOSTA_PARADA_MS = 3 * 60_000;
/** Quantas vezes uma resposta é tentada: a original e uma retomada; na seguinte, a equipe é chamada. */
export const TENTATIVAS_DA_RESPOSTA = 2;

export interface RespostaRegistrada {
  id: string;
  /** O carimbo da pega (com os microssegundos): só quem tem este carimbo fecha a linha. */
  pegaEm: string;
}

export interface RespostaParada extends RespostaRegistrada {
  tentativas: number;
  msg: any;
  /** Os textos das respostas mais velhas da mesma conversa que também pararam (vão junto, na ordem). */
  antes: string[];
}

/** A conversa do registro: a empresa e o cliente no canal (o telefone, ou a chave do canal). */
export const conversaDoRegistro = (msg: any) => `${String(msg?.tenantId ?? '')}:${String(msg?.de ?? '')}`;

/** A chave da mensagem respondida (única): a mesma entrega nunca vira duas respostas. Sem id da mensagem, uma chave nova. */
export function chaveDoRegistro(msg: any): string {
  const id = responderADe(msg);
  return id ? `${conversaDoRegistro(msg)}:${id}` : `${conversaDoRegistro(msg)}:sem-id:${randomUUID()}`;
}

/**
 * AS RESPOSTAS EM ANDAMENTO DO ATENDENTE (A3, mig 522, só nuvem). Cada resposta do motor fica registrada enquanto é preparada;
 * se a API reinicia no meio (deploy, queda), a rotina do `AtendenteService` acha a que parou (a pega venceu) e retoma — uma
 * vez —, e a mensagem nova do cliente na mesma conversa leva junto o texto da que morreu. Multi-processo: a pega usa
 * `for update skip locked` e o carimbo da pega é o dono (só ele fecha a linha). Nunca derruba a resposta: sem a tabela (antes
 * da migration) ou com o banco falhando, o motor responde sem registro, como na A1.
 */
@Injectable()
export class AtendenteRespostasService {
  private readonly logger = new Logger('AtendenteRespostas');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /**
   * As respostas desta conversa que PARARAM (a pega venceu sem terminar) viram 'superada' e os textos delas voltam, da mais
   * velha para a mais nova, para irem junto com a mensagem nova (o cliente não repete o que já tinha dito). `exceto` = a linha
   * que está sendo retomada.
   */
  async juntarAsQueMorreram(tenantId: string, conversa: string, exceto?: string): Promise<string[]> {
    try {
      const r = linhas(
        await this.db.execute(sql`
          update atendente_resposta set situacao = 'superada'
           where tenant_id = ${tenantId}::uuid and conversa = ${conversa} and situacao = 'respondendo'
             and pega_em < clock_timestamp() - make_interval(secs => ${RESPOSTA_PARADA_MS / 1000})
             and (${exceto ?? null}::uuid is null or id <> ${exceto ?? null}::uuid)
          returning msg ->> 'texto' as texto, criado_em`),
      );
      return r
        .sort((a, b) => new Date(a.criado_em).getTime() - new Date(b.criado_em).getTime())
        .map((l) => String(l.texto ?? '').trim())
        .filter(Boolean);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`as respostas paradas da conversa não foram lidas: ${e?.code ?? e?.message ?? e}`);
      return [];
    }
  }

  /**
   * Registra a resposta que começa. 'repetida' = esta mesma mensagem já tem resposta (a entrega repetida da Meta depois de um
   * reinício): não responde de novo. null = sem registro (sem a tabela ou o banco falhou) — responde assim mesmo.
   */
  async comecar(msg: any): Promise<RespostaRegistrada | 'repetida' | null> {
    try {
      const r = linhas(
        await this.db.execute(sql`
          insert into atendente_resposta (tenant_id, conversa, chave, msg)
          values (${String(msg.tenantId)}::uuid, ${conversaDoRegistro(msg)}, ${chaveDoRegistro(msg)}, ${JSON.stringify(msg)}::jsonb)
          on conflict (chave) do nothing
          returning id, pega_em::text as "pegaEm"`),
      );
      if (!r.length) return 'repetida';
      return { id: String(r[0].id), pegaEm: String(r[0].pegaEm) };
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a resposta não foi registrada (responde sem o registro): ${e?.code ?? e?.message ?? e}`);
      return null;
    }
  }

  /** Fecha a resposta — só quem tem o carimbo da pega (a retomada por outro processo troca o carimbo). Nunca lança. */
  async terminar(r: RespostaRegistrada, situacao: 'respondida' | 'falhou' | 'calada'): Promise<boolean> {
    try {
      const l = linhas(
        await this.db.execute(sql`
          update atendente_resposta set situacao = ${situacao}, respondida_em = clock_timestamp()
           where id = ${r.id}::uuid and pega_em = ${r.pegaEm}::timestamptz and situacao = 'respondendo'
          returning id`),
      );
      return l.length > 0;
    } catch (e: any) {
      // O papo fora do assunto (mig 575): a situação 'calada' antes da migration esbarra na regra antiga (23514). A linha NUNCA
      // fica 'respondendo' — a rotina das paradas a retomaria e o atendente responderia o papo —: fecha como 'respondida'.
      if (situacao === 'calada' && (e?.code ?? e?.cause?.code) === '23514') return this.terminar(r, 'respondida');
      if (!semTabela(e)) this.logger.warn(`a resposta não foi fechada: ${e?.code ?? e?.message ?? e}`);
      return false;
    }
  }

  /**
   * Pega as respostas que PARARAM (a pega venceu sem terminar) — só a mais nova de cada conversa; as mais velhas da mesma
   * conversa viram 'superada' e o texto delas vai junto. A pega troca o carimbo e conta a tentativa na MESMA instrução que
   * escolhe a linha (`for update skip locked`: dois processos nunca pegam a mesma). Nunca lança.
   */
  async pegarAsParadas(limite = 10): Promise<RespostaParada[]> {
    let pegas: any[] = [];
    try {
      pegas = linhas(
        await this.db.execute(sql`
          update atendente_resposta r set pega_em = clock_timestamp(), tentativas = r.tentativas + 1
            from (select a.id from atendente_resposta a
                   where a.situacao = 'respondendo'
                     and a.pega_em < clock_timestamp() - make_interval(secs => ${RESPOSTA_PARADA_MS / 1000})
                     and not exists (select 1 from atendente_resposta b
                                      where b.tenant_id = a.tenant_id and b.conversa = a.conversa and b.criado_em > a.criado_em)
                   order by a.pega_em
                   limit ${limite}
                   for update skip locked) x
           where r.id = x.id
          returning r.id, r.tenant_id as "tenantId", r.conversa, r.pega_em::text as "pegaEm", r.tentativas, r.msg`),
      );
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`as respostas paradas não foram lidas: ${e?.code ?? e?.message ?? e}`);
      return [];
    }
    const fora: RespostaParada[] = [];
    for (const p of pegas) {
      const antes = await this.juntarAsQueMorreram(String(p.tenantId), String(p.conversa), String(p.id));
      fora.push({ id: String(p.id), pegaEm: String(p.pegaEm), tentativas: Number(p.tentativas), msg: p.msg, antes });
    }
    return fora;
  }

  /** A limpeza diária (LGPD): as linhas com mais de 30 dias saem. Só na nuvem. */
  @Cron('0 25 6 * * *')
  async limpar(): Promise<number> {
    if (ehServidorLocal()) return 0;
    try {
      const r: any = await this.db.execute(sql`delete from atendente_resposta where criado_em < clock_timestamp() - interval '30 days'`);
      return Number(r?.rowCount ?? 0);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a limpeza das respostas do atendente falhou: ${e?.code ?? e?.message ?? e}`);
      return 0;
    }
  }
}
