import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { hojeISO } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { recalcularAdmissao } from './comum/itens-da-admissao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ROTINA DA ADMISSÃO (frente 2 da contratação). Três tarefas, cada uma decidida pelo ESTADO gravado de cada linha (nada de
// memória do processo — V104/V147), em lotes com `skip locked` (várias réplicas não pisam umas nas outras):
//  (a) o link que venceu sem os dados → a linha "O link venceu sem resposta" no histórico, UMA vez por link (a marca é a
//      própria linha: um evento `link_vencido` gravado depois do vencimento; o link novo vence noutra data e avisa de novo);
//  (b) a marca "Menor de 18" de TODA pessoa com a data de nascimento (não só a da admissão): quem fez 18 perde a marca sozinho,
//      set-based e só onde muda (o carimbo `updated_at` faz a linha descer à loja); a admissão viva da pessoa refaz a conta;
//  (c) o expurgo: os arquivos (documento, ASO, contrato) da admissão encerrada com o prazo vencido saem; a admissão e o
//      histórico ficam.
// O "hoje" é o da operação (`hojeISO()`), nunca o `current_date` do banco (V46).

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const LOTE = 500;

export interface VoltaDaRotina {
  vencidos: number;
  marcas: number;
  admissoes: number;
  expurgados: number;
}

@Injectable()
export class AdmissaoRotinaService {
  private readonly log = new Logger('AdmissaoRotina');
  private rodando = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem (a admissão é só nuvem, mig 583; a guarda abaixo sai cedo no servidor da loja). De hora em hora no
  // relógio (não recomeça a cada deploy — V104): a marca de quem fez 18 sai no mesmo dia, com uma hora no máximo de atraso.
  @Cron('0 7 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const r = await this.umaVolta();
      if (r.vencidos || r.marcas || r.expurgados)
        this.log.log(`Admissões: ${r.vencidos} link(s) vencido(s), ${r.marcas} marca(s) de menor mudada(s), ${r.expurgados} arquivo(s) expurgado(s).`);
    } catch (e: any) {
      // Banco sem a 583 (a migration ainda não entrou): nada a fazer, sem barulho.
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return;
      this.log.error(`A rotina das admissões falhou: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta inteira (exposta para o teste). `soDaEmpresa` é só do teste (V32). */
  async umaVolta(soDaEmpresa?: string): Promise<VoltaDaRotina> {
    const hoje = hojeISO();
    const vencidos = await this.linksVencidos(soDaEmpresa);
    const { marcas, admissoes } = await this.marcasDeMenor(hoje, soDaEmpresa);
    const expurgados = await this.expurgo(hoje, soDaEmpresa);
    return { vencidos, marcas, admissoes, expurgados };
  }

  /** (a) "O link venceu sem resposta", uma vez por link (o vencimento comparado com a hora do banco — V144). */
  async linksVencidos(soDaEmpresa?: string): Promise<number> {
    let total = 0;
    for (;;) {
      const r = linhas(
        await this.db.execute(sql`
          with alvo as (
            select a.id, a.tenant_id from admissao a
             where a.situacao = 'em_andamento' and a.dados_recebidos_em is null and a.link_vence_em <= now()
               ${soDaEmpresa ? sql`and a.tenant_id = ${soDaEmpresa}::uuid` : sql``}
               and not exists (
                 select 1 from admissao_evento e
                  where e.admissao_id = a.id and e.tenant_id = a.tenant_id and e.tipo = 'link_vencido'
                    and e.criado_em >= a.link_vence_em)
             order by a.link_vence_em, a.id
             limit ${LOTE}
             for update of a skip locked)
          insert into admissao_evento (tenant_id, admissao_id, tipo, texto)
          select tenant_id, id, 'link_vencido', 'O link venceu sem resposta' from alvo
          returning admissao_id`),
      );
      total += r.length;
      if (r.length < LOTE) return total;
    }
  }

  /**
   * (b) A marca "Menor de 18" pela data de nascimento, set-based e só onde muda. Menor = nasceu DEPOIS de "hoje menos 18 anos"
   * (a mesma conta da `menorDe18`, também no 29 de fevereiro). Sem a data, a marca sai. A admissão viva de quem mudou refaz a
   * conta (o bloqueio "a vaga pede 18" e a pendência da Escala), uma transação por admissão — são poucas a cada dia.
   */
  async marcasDeMenor(hoje: string, soDaEmpresa?: string): Promise<{ marcas: number; admissoes: number }> {
    const so = soDaEmpresa ? sql`and rt.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const mudadas = linhas(
      await this.db.execute(sql`
        with calc as (
          select rt.id, rt.tenant_id,
                 coalesce(dp.data_nascimento > (${hoje}::date - interval '18 years')::date, false) as menor
            from colaborador_regra_trabalho rt
            left join colaborador_dados_pessoais dp on dp.colaborador_id = rt.id and dp.tenant_id = rt.tenant_id
           where (dp.data_nascimento is not null or rt.menor_18) ${so})
        update colaborador_regra_trabalho rt
           set menor_18 = calc.menor, updated_at = now()
          from calc
         where rt.id = calc.id and rt.tenant_id = calc.tenant_id and rt.menor_18 is distinct from calc.menor
        returning rt.id::text as colaborador_id, rt.tenant_id::text as tenant_id`),
    );
    // A admissão viva com a marca diferente da de agora (também a que a pessoa ganhou/perdeu pelo PUT de outro caminho).
    const vivas = linhas(
      await this.db.execute(sql`
        select a.id::text as id, a.tenant_id::text as tenant_id
          from admissao a
          join colaborador_regra_trabalho rt on rt.id = a.colaborador_id and rt.tenant_id = a.tenant_id
         where a.situacao <> 'encerrada' and a.menor_18 is distinct from rt.menor_18
           ${soDaEmpresa ? sql`and a.tenant_id = ${soDaEmpresa}::uuid` : sql``}`),
    );
    let admissoes = 0;
    for (const v of vivas) {
      try {
        await repetirNoImpasse(() => this.db.transaction(async (tx: any) => recalcularAdmissao(tx, v.tenant_id, v.id)));
        admissoes++;
      } catch (e: any) {
        this.log.error(`A conta da admissão ${v.id} não foi refeita: ${e?.code ? `[${e.code}] ` : ''}${String(e?.message ?? e).slice(0, 200)}`);
      }
    }
    return { marcas: mudadas.length, admissoes };
  }

  /** (c) O expurgo dos arquivos da admissão encerrada com o prazo vencido (o prazo de 90 dias [confirmar com o jurídico]). */
  async expurgo(hoje: string, soDaEmpresa?: string): Promise<number> {
    let total = 0;
    for (;;) {
      const r = linhas(
        await this.db.execute(sql`
          delete from admissao_documento
           where id in (
             select d.id from admissao_documento d
               join admissao a on a.id = d.admissao_id and a.tenant_id = d.tenant_id
              where a.situacao = 'encerrada' and a.expurgo_em < ${hoje}::date
                ${soDaEmpresa ? sql`and a.tenant_id = ${soDaEmpresa}::uuid` : sql``}
              order by d.id
              limit ${LOTE}
              for update of d skip locked)
          returning id`),
      );
      total += r.length;
      if (r.length < LOTE) return total;
    }
  }
}
