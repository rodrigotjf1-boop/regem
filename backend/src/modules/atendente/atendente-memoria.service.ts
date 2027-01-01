import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { sqlForaDaConversaDoCaso } from '../../common/passou-mal';
import { chaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import { naoCalaSql } from '../../common/caso-que-nao-cala';
import { TETOS, VezDaConversa, blocoDoQueAconteceuDepois, horaEmBrasilia, lerAvisos } from './atendente.regras';
import { FORA_DO_ASSUNTO_PADRAO, lerMarca, limiteGravado } from './fora-do-assunto';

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

  /**
   * As últimas vezes desta conversa (das últimas horas), da mais velha para a mais nova. A vez CALADA (o papo fora do assunto —
   * a mensagem sem resposta) não volta: não ocupa o lugar das respondidas nem vira par na memória da IA.
   */
  async ler(tenantId: string, conversa: string): Promise<VezDaConversa[]> {
    try {
      const r = linhas(
        await this.db.execute(sql`
          select pergunta, resposta, consultas, criado_em, trilha ->> 'assunto' as assunto, trilha -> 'avisos' as avisos
            from atendente_turno
           where tenant_id = ${tenantId}::uuid and conversa = ${conversa}
             and criado_em > clock_timestamp() - make_interval(hours => ${TETOS.memoriaHoras})
             and coalesce(trilha ->> 'assunto', '') <> 'calado'
           order by criado_em desc
           limit ${TETOS.memoriaVezes}`),
      );
      return r.reverse().map((l) => {
        const em = l.criado_em instanceof Date ? l.criado_em : new Date(l.criado_em);
        const assunto = lerMarca(l.assunto);
        const avisos = lerAvisos(l.avisos);
        return {
          pergunta: String(l.pergunta ?? ''),
          resposta: String(l.resposta ?? ''),
          consultas: Array.isArray(l.consultas) ? l.consultas.map(String) : [],
          hora: horaEmBrasilia(em),
          em,
          ...(assunto ? { assunto } : {}),
          ...(avisos ? { avisos } : {}),
        };
      });
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a memória da conversa não foi lida (o atendente responde sem ela): ${e?.code ?? e?.message ?? e}`);
      return [];
    }
  }

  /**
   * O QUE ACONTECEU DEPOIS DA ÚLTIMA RESPOSTA DO ATENDENTE (a noite de 25/12/2026): a equipe respondeu o cliente pela tela, encerrou o
   * caso, e o atendente voltou à conversa dizendo "a equipe já foi avisada, aguarda só um pouquinho" — a memória dele só tem as falas
   * dele. Aqui vão as mensagens que a loja mandou depois (a equipe e os avisos automáticos; as do próprio atendente ficam de fora) e
   * o caso encerrado. Nada aconteceu = vazio. Nunca lança: sem a leitura, o atendente responde como antes.
   *
   * E o caso que CONTINUA ABERTO (ERR-2057): o atendente volta à conversa quando ninguém da equipe aparece (`robo-pausa.ts`) — sem
   * saber do caso, ele abriria outro ou diria que ia chamar alguém. O recado (para a abertura ou para o responsável) fica de fora: ali
   * a conversa sempre seguiu com ele.
   */
  async oQueAconteceuDepois(tenantId: string, telefone: string, ultima: Date | null): Promise<string> {
    const tel = String(telefone ?? '').replace(/\D/g, '');
    const chave = chaveTelefone(tel);
    if (!tel || !chave) return '';
    const desde = sql`greatest(clock_timestamp() - make_interval(hours => ${TETOS.memoriaHoras}), ${ultima ? ultima.toISOString() : null}::timestamptz)`;
    const emData = (v: any) => (v instanceof Date ? v : new Date(v));
    try {
      const [mensagens, casos, abertos] = await Promise.all([
        this.db.execute(sql`
          select m.direcao, m.tipo, left(m.texto, 400) as texto, m.criado_em
            from whatsapp_mensagem m
           where m.tenant_id = ${tenantId}::uuid and m.telefone = ${tel} and m.criado_em > ${desde}
             and coalesce(m.status, '') <> 'failed'
             and not (m.direcao = 'saida' and exists (select 1 from whatsapp_do_robo r where r.tenant_id = m.tenant_id and r.mensagem_id = m.wamid))
           order by m.criado_em desc
           limit 40`),
        this.db.execute(sql`
          select a.resolvido_em
            from atendimento_chamado a
           where a.tenant_id = ${tenantId}::uuid and a.status = 'resolvido' and a.resolvido_em > ${desde}
             and ${sqlChaveTelefone(sql`a.telefone`)} = ${chave} and not ${naoCalaSql('a')}
           order by a.resolvido_em desc
           limit 1`),
        this.db.execute(sql`
          select a.criado_em, (a.responsavel_id is not null) as assumido
            from atendimento_chamado a
           where a.tenant_id = ${tenantId}::uuid and a.status = 'aberto'
             and a.criado_em > clock_timestamp() - make_interval(hours => ${TETOS.memoriaHoras})
             and ${sqlChaveTelefone(sql`a.telefone`)} = ${chave} and not ${naoCalaSql('a')}
             and a.detalhe -> 'recado' is null and a.detalhe -> 'responsavel' is null
           order by a.criado_em desc
           limit 1`),
      ]);
      const resolvido = linhas(casos)[0]?.resolvido_em;
      const aberto = linhas(abertos)[0];
      return blocoDoQueAconteceuDepois({
        mensagens: linhas(mensagens)
          .reverse()
          .map((l) => ({ daLoja: l.direcao === 'saida', texto: l.texto ?? null, tipo: String(l.tipo ?? 'text'), em: emData(l.criado_em) })),
        resolvidoEm: resolvido ? emData(resolvido) : null,
        casoAberto: aberto ? { desde: emData(aberto.criado_em), assumido: aberto.assumido === true } : null,
      });
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`o que a equipe fez não foi lido (o atendente responde sem isso): ${e?.code ?? e?.message ?? e}`);
      return '';
    }
  }

  /**
   * O papo fora do assunto: as últimas falas do cliente nesta conversa (as caladas também), da mais velha para a mais nova — o
   * contexto da conferência leve. Nunca lança (sem elas, a conferência lê só a mensagem nova).
   */
  async ultimasFalas(tenantId: string, conversa: string, quantas = 2): Promise<string[]> {
    try {
      const r = linhas(
        await this.db.execute(sql`
          select pergunta
            from atendente_turno
           where tenant_id = ${tenantId}::uuid and conversa = ${conversa}
             and criado_em > clock_timestamp() - make_interval(hours => ${TETOS.memoriaHoras})
           order by criado_em desc
           limit ${quantas}`),
      );
      return r.reverse().map((l) => String(l.pergunta ?? ''));
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`as últimas falas da conversa não foram lidas: ${e?.code ?? e?.message ?? e}`);
      return [];
    }
  }

  /**
   * O papo fora do assunto: guarda a mensagem que ficou SEM resposta (a trilha com `assunto: 'calado'`) — a contagem do
   * Desempenho e o contexto da conferência seguinte. Nunca lança.
   */
  async guardarCalado(tenantId: string, conversa: string, pergunta: string, trilha: unknown): Promise<void> {
    if (!pergunta.trim()) return;
    try {
      await this.db.execute(sql`
        insert into atendente_turno (tenant_id, conversa, pergunta, resposta, consultas, trilha)
        values (${tenantId}::uuid, ${conversa}, ${pergunta.slice(0, 4000)}, '', '[]'::jsonb, ${JSON.stringify(trilha ?? null)}::jsonb)`);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a vez calada da conversa não foi guardada: ${e?.code ?? e?.message ?? e}`);
    }
  }

  /**
   * O ajuste da loja (`robo_config.fora_do_assunto`, mig 575): em que mensagem seguida fora do assunto o atendente se despede
   * (0 = nunca). Sem a coluna (antes da migration), sem a linha ou com o banco falhando, o padrão. Nunca lança.
   */
  async limiteDoPapo(tenantId: string): Promise<number> {
    try {
      const r = linhas(await this.db.execute(sql`select fora_do_assunto from robo_config where tenant_id = ${tenantId}::uuid limit 1`));
      return r.length ? limiteGravado(r[0]?.fora_do_assunto) : FORA_DO_ASSUNTO_PADRAO;
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      if (code !== '42703' && code !== '42P01') this.logger.warn(`o ajuste do papo fora do assunto não foi lido (vale o padrão): ${code ?? e?.message ?? e}`);
      return FORA_DO_ASSUNTO_PADRAO;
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

  /** A limpeza diária (LGPD): o texto das conversas sai em 30 dias; o de um "passei mal" aberto, quando o caso fecha. Só na nuvem. */
  @Cron('0 20 6 * * *')
  async limpar(): Promise<number> {
    if (ehServidorLocal()) return 0;
    try {
      const r: any = await this.db.execute(sql`
        delete from atendente_turno t where t.criado_em < clock_timestamp() - make_interval(days => ${TETOS.retencaoDias})
          ${sqlForaDaConversaDoCaso({ tenant: sql`t.tenant_id`, telefone: sql`split_part(t.conversa, ':', 2)`, em: sql`t.criado_em` })}`);
      return Number(r?.rowCount ?? 0);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a limpeza da memória do atendente falhou: ${e?.code ?? e?.message ?? e}`);
      return 0;
    }
  }
}
