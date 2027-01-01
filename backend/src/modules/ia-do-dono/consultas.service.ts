import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { noPeriodoDeDias } from '../../common/fuso-sql';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { acessoDaPessoa, alcanceDaLigacao, type Alcance } from './acesso';
import { daPorta, linhas, listaPg, semOsDados, type Executor } from './comum';
import { LINHAS_NO_REGISTRO, TITULO_DA_RECUSA, type Desfecho, type LinhaQueSaiu, type Motivo } from './consulta.contas';
import { conferirSaida, lerConsulta } from './ferramentas';
import { ASSUNTOS, type Assunto } from './ligacao.contas';
import { ajusteDaEmpresa, CAMPOS_DA_LIGACAO, comoLigacao, LigacoesDaIaService, type Ligacao } from './ligacoes.service';
import { LeiturasDaIaService } from './leituras.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// UMA CONSULTA DA IA (fase VI3), do limite ao registro. A ordem é a garantia:
//
//   1. A VAGA. Com a ligação travada: ela ainda vale? a pessoa ainda vê? cabe no limite da hora? A vaga e a linha do registro nascem juntas, ANTES de
//      qualquer leitura (V129). A consulta que passa do limite para a ligação e não lê nada, também com sessenta ao mesmo tempo: cada uma espera a sua
//      vez na linha da ligação.
//   2. O PEDIDO. Só agora se olha o que ela pediu. O recusado também ocupou a vaga: senão, quem insiste no que não pode não teria limite.
//   3. A LEITURA, e a conferência dos campos que podem sair.
//   4. O REGISTRO do que saiu, na mesma instrução que confere que a ligação continua ligada. Se ela foi desligada no meio, ou se alguém usou o código
//      dela de novo, a resposta não vai. A que já tinha a vaga quando a ligação parou pelo limite responde: ela coube nele.

export type Feita =
  | { fim: 'ok'; dados: Record<string, unknown> }
  | { fim: 'recusada'; motivo: Motivo; existe: boolean }
  | { fim: 'parada' | 'vencida' | 'sem_acesso' | 'falhou' };
type Vaga = { fim: 'parada' | 'vencida' | 'sem_acesso' } | { fim: 'pode'; consultaId: string; alcance: Alcance; presidente: boolean; venda99: boolean; hoje: string };

const TITULO_AINDA_SEM_FIM = 'Uma consulta que não terminou';
const TITULO_DA_PARADA = 'Consultas demais em uma hora';

@Injectable()
export class ConsultasDaIaService {
  private readonly logger = new Logger('IaDoDono');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leituras: LeiturasDaIaService,
    private readonly ligacoes: LigacoesDaIaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async chamar(l: Ligacao, ferramenta: string, argumentos: Record<string, unknown>): Promise<Feita> {
    const vaga = await this.reservar(l);
    if (vaga.fim !== 'pode') {
      if (vaga.fim === 'sem_acesso') await this.ligacoes.fecharSemAcesso(l.tenantId, l.id);
      if (vaga.fim !== 'parada') await this.anotarSemAcesso(l);
      return { fim: vaga.fim };
    }
    const { consultaId, alcance, presidente, venda99, hoje } = vaga;
    const assunto = ASSUNTOS.find((a) => a === ferramenta) ?? null;
    const consulta = lerConsulta(ferramenta, argumentos, alcance, hoje);
    if ('motivo' in consulta) {
      await this.fechar(consultaId, { assunto: assunto ?? 'outro', titulo: TITULO_DA_RECUSA[consulta.motivo], desfecho: 'nao', motivo: consulta.motivo });
      return { fim: 'recusada', motivo: consulta.motivo, existe: assunto !== null };
    }
    try {
      const lido = await this.leituras.ler(l.tenantId, alcance, consulta, { hoje, venda99, presidente });
      conferirSaida(consulta.assunto, lido.dados);
      const foi = await this.fechar(consultaId, {
        assunto: consulta.assunto, titulo: lido.titulo, desfecho: lido.fora.length ? 'parte' : 'ok', saiu: lido.saiu.slice(0, LINHAS_NO_REGISTRO), linhas: lido.linhas, fora: lido.fora,
      });
      // Desligada enquanto eu lia: o que foi lido não sai.
      return foi ? { fim: 'ok', dados: lido.dados } : { fim: 'sem_acesso' };
    } catch (e) {
      this.logger.error(`porta da IA: a consulta ${consultaId} não terminou: ${semOsDados(e)}`);
      await this.fechar(consultaId, { assunto: consulta.assunto, titulo: TITULO_AINDA_SEM_FIM, desfecho: 'falhou' }).catch(() => false);
      return { fim: 'falhou' };
    }
  }

  /** O que esta ligação alcança agora, para a lista de consultas. Parada e vencida não leem nada, nem o nome das lojas. */
  async alcanceAgora(l: Ligacao): Promise<Alcance | null> {
    const alcance = alcanceDaLigacao(l, await acessoDaPessoa(this.db, l.tenantId, l.colaboradorId));
    return alcance && (l.parouPor || l.ate < hojeISO()) ? { ...alcance, lojas: [] } : alcance;
  }

  private async reservar(l: Ligacao): Promise<Vaga> {
    const hoje = hojeISO();
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx): Promise<Vaga> => {
        const [linha] = linhas(
          await tx.execute(sql`
            select ${CAMPOS_DA_LIGACAO}, (select count(*)::int from unnest(l.usos) u where u > clock_timestamp() - interval '1 hour') as "naHora"
              from ia_dono_ligacao l where l.id = ${l.id}::uuid and l.tenant_id = ${l.tenantId}::uuid for update`),
        );
        const agora = linha ? comoLigacao(linha) : null;
        if (!agora || agora.desligadaPorque) return { fim: 'sem_acesso' };
        if (agora.parouPor) return { fim: 'parada' };
        const acesso = await acessoDaPessoa(tx, l.tenantId, agora.colaboradorId);
        const alcance = alcanceDaLigacao(agora, acesso);
        if (!acesso || !alcance) return { fim: 'sem_acesso' };
        if (agora.ate < hoje) return { fim: 'vencida' };

        const { limiteHora, venda99 } = await ajusteDaEmpresa(tx, l.tenantId);
        const naHora = Number(linha.naHora);
        if (naHora >= limiteHora) {
          await tx.execute(sql`
            update ia_dono_ligacao set parou_em = clock_timestamp(), parou_por = 'limite', parou_com = ${naHora + 1}, parou_limite = ${limiteHora}, versao = versao + 1, updated_at = clock_timestamp()
             where id = ${l.id}::uuid`);
          await tx.execute(sql`
            insert into ia_dono_consulta (tenant_id, ligacao_id, assunto, titulo, desfecho, quantas, limite)
            values (${l.tenantId}::uuid, ${l.id}::uuid, 'outro', ${TITULO_DA_PARADA}, 'parada', ${naHora + 1}, ${limiteHora})`);
          await this.auditoria.registrarNaTransacao(tx, daPorta(l.tenantId, 'parou', { ia: l.ia, porque: 'limite', consultas: naHora + 1, limite: limiteHora }, l.id, l.unidadeId));
          return { fim: 'parada' };
        }
        const consultaId = randomUUID();
        await tx.execute(sql`
          update ia_dono_ligacao l set ultima_em = clock_timestamp(), usos = array(select u from unnest(l.usos) u where u > clock_timestamp() - interval '1 hour') || clock_timestamp()
           where l.id = ${l.id}::uuid`);
        await tx.execute(sql`insert into ia_dono_consulta (id, tenant_id, ligacao_id, assunto, titulo) values (${consultaId}::uuid, ${l.tenantId}::uuid, ${l.id}::uuid, 'outro', ${TITULO_AINDA_SEM_FIM})`);
        return { fim: 'pode', consultaId, alcance, presidente: acesso.nivel === 'presidente', venda99, hoje };
      }),
    );
  }

  /** O fim da consulta, só se a ligação continua ligada. Falso: nada pode ir. */
  private async fechar(
    id: string, f: { assunto: Assunto | 'outro'; titulo: string; desfecho: Exclude<Desfecho, 'lendo' | 'parada'>; motivo?: Motivo; saiu?: LinhaQueSaiu[]; linhas?: number; fora?: string[] },
  ): Promise<boolean> {
    const foi = linhas(
      await this.db.execute(sql`
        update ia_dono_consulta c
           set assunto = ${f.assunto}, titulo = ${f.titulo.slice(0, 200)}, desfecho = ${f.desfecho}, motivo = ${f.motivo ?? null}, saiu = ${JSON.stringify(f.saiu ?? [])}::jsonb,
               linhas = ${f.linhas ?? 0}, fora = ${listaPg(f.fora ?? [])}::text[]
          from ia_dono_ligacao l
         where c.id = ${id}::uuid and c.desfecho = 'lendo' and l.id = c.ligacao_id and l.tenant_id = c.tenant_id and l.desligada_em is null and l.parou_por is distinct from 'codigo'
        returning c.id::text as id`),
    );
    return foi.length === 1;
  }

  /**
   * Alguém bateu com um acesso que não vale (de outra ligação, já encerrado, de quem saiu, ou depois do prazo). Uma linha por dia e por ligação: o
   * registro conta que aconteceu, e quem insiste não o enche.
   */
  async anotarSemAcesso(l: Pick<Ligacao, 'id' | 'tenantId'>): Promise<void> {
    const hoje = hojeISO();
    const jaTem = (ex: Executor) =>
      ex.execute(sql`select 1 from ia_dono_consulta where ligacao_id = ${l.id}::uuid and tenant_id = ${l.tenantId}::uuid and desfecho = 'nao' and motivo = 'acesso' and ${noPeriodoDeDias(sql`em`, hoje, hoje)} limit 1`);
    try {
      if (linhas(await jaTem(this.db)).length) return;
      await this.db.transaction(async (tx) => {
        await tx.execute(sql`select 1 from ia_dono_ligacao where id = ${l.id}::uuid for update`);
        if (linhas(await jaTem(tx)).length) return;
        await tx.execute(sql`
          insert into ia_dono_consulta (tenant_id, ligacao_id, assunto, titulo, desfecho, motivo) values (${l.tenantId}::uuid, ${l.id}::uuid, 'outro', ${TITULO_DA_RECUSA.acesso}, 'nao', 'acesso')`);
      });
    } catch (e) {
      // A recusa vale de qualquer jeito: sem o registro, ela continua sendo recusa.
      this.logger.error(`porta da IA: não anotei a consulta sem acesso da ligação ${l.id}: ${semOsDados(e)}`);
    }
  }
}
