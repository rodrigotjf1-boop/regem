import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ultimoDiaEncerrado } from './desligamento.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const LOTE = 200;
/** A nuvem encerra meia hora depois da loja: o corte da loja já subiu, e a trilha fica com uma linha só. */
export const FOLGA_DA_NUVEM_MIN = 30;

// O FIM DO ACESSO DE QUEM SAIU (mig 135): passado o último dia de trabalho (`desligamento_data`), a pessoa deixa de entrar e de
// bater o ponto. Decidido pelo estado gravado, nunca pela memória do processo: servidor desligado na hora certa encerra na
// volta seguinte. Uma vez por desligamento (a marca é o `desligado_em`): quem for liberado de novo em Cadastros, porque voltou,
// não é bloqueado outra vez por esta rotina.
@Injectable()
export class DesligamentoRotinaService {
  private readonly log = new Logger('DesligamentoRotina');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ONDE RODA: nos dois lados. O servidor da loja encerra mesmo sem internet; a nuvem, meia hora depois, só o que a loja ainda
  // não mandou. O bloqueio vence nos dois sentidos do sincronismo (`travasDoCadastro` e `condicaoSobrescrever`).
  @Cron('0 11,41 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (this.rodando) return;
    this.rodando = true;
    try {
      const n = await this.umaVolta();
      if (n) this.log.log(`Desligamento: ${n} acesso(s) encerrado(s) depois do último dia de trabalho.`);
    } catch (e: any) {
      this.log.error(`A rotina do desligamento falhou: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta inteira (exposta para o teste). `soDaEmpresa` é só do teste (V32). */
  async umaVolta(agora: Date = new Date(), soDaEmpresa?: string): Promise<number> {
    const ate = ultimoDiaEncerrado(agora, ehServidorLocal() ? 0 : FOLGA_DA_NUVEM_MIN);
    let total = 0;
    for (;;) {
      const n = await repetirNoImpasse(() => this.umLote(ate, soDaEmpresa));
      total += n;
      if (n < LOTE) return total;
    }
  }

  private umLote(ate: string, soDaEmpresa?: string): Promise<number> {
    return this.db.transaction(async (tx: any) => {
      const saiu = linhas(
        await tx.execute(sql`
          with alvo as (
            select c.id from colaborador c
             where c.desligamento_tipo is not null and c.desligado_em is null and c.deleted_at is null
               and c.desligamento_data <= ${ate}::date
               ${soDaEmpresa ? sql`and c.tenant_id = ${soDaEmpresa}::uuid` : sql``}
             order by c.desligamento_data, c.id
             limit ${LOTE}
             for no key update skip locked)
          update colaborador c
             set status = 'bloqueado', desligado_em = now(), updated_at = now()
            from alvo
           where c.id = alvo.id
          returning c.id::text as id, c.tenant_id::text as tenant, c.unidade_id::text as loja, c.desligamento_tipo as tipo,
                    to_char(c.desligamento_data, 'YYYY-MM-DD') as ultimo_dia`),
      );
      for (const x of saiu)
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: x.tenant,
          unidadeId: x.loja ?? null,
          atorPerfil: 'sistema',
          atorTipo: 'sistema',
          tipo: 'colaborador',
          acao: 'acesso_encerrado_no_fim_do_contrato',
          entidadeTipo: 'colaborador',
          entidadeId: x.id,
          detalhe: { tipo: x.tipo, ultimoDia: x.ultimo_dia },
          origem: 'rotina',
        });
      return saiu.length;
    });
  }
}
