import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { pacoteDisponivel } from '../pacote-contador/pacote.comum';
import { lerCasos, type CasoLido } from './acidentes.leitura';
import { linhas, naVezDaEmpresa, oErro, saudeESegurancaDisponivel, type Executor, type Visao } from './saude-trabalho.comum';

const EMPRESAS_JUNTAS = 3;

/**
 * A PERGUNTA AO CONTADOR: às 15:00 do dia do prazo, a quem já recebeu a ficha e ainda não devolveu o número da comunicação. Uma vez por link:
 * a ficha mandada de novo pergunta de novo. À loja, quem cobra é o aviso do prazo.
 */
@Injectable()
export class SaudeAcidentesRotina {
  private readonly log = new Logger('Acidentes');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly avulso: PacoteAvulsoService,
  ) {}

  // ONDE RODA: só na nuvem, com a peça e o pacote do contador ligados (é por ele que o e-mail sai).
  @Interval(5 * 60_000)
  async aCadaCincoMinutos(): Promise<void> {
    if (ehServidorLocal() || !saudeESegurancaDisponivel() || !pacoteDisponivel() || this.rodando) return;
    this.rodando = true;
    try {
      await this.perguntarPeloNumero();
    } catch (e) {
      if (!semTabela(e)) this.log.error(`O contador não foi lembrado de um acidente nesta volta: ${oErro(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Quantos casos foram perguntados. A empresa que falha não segura as outras. `soDaEmpresa`: só para os testes (V32). */
  async perguntarPeloNumero(agora = new Date(), soDaEmpresa?: string): Promise<number> {
    const abertos = linhas(
      await this.db.execute(sql`
        select x.id::text as id, x.tenant_id::text as empresa from sst_acidente x join empresa e on e.id = x.tenant_id and e.deleted_at is null
         where x.numero is null and x.desfeito_em is null ${soDaEmpresa ? sql`and x.tenant_id = ${soDaEmpresa}::uuid` : sql``} order by x.tenant_id, x.dia, x.id`),
    );
    const esperam = await this.avulso.semLembrete('acidente', abertos.map((x) => x.id));
    const empresas = [...new Set(abertos.filter((x) => esperam.has(x.id)).map((x) => x.empresa as string))];
    let quantos = 0;
    await porEmpresaComLimite(empresas.map((tenantId) => ({ tenantId })), EMPRESAS_JUNTAS, async ({ tenantId }) => {
      const v: Visao = { tenantId, unidade: null, presidente: true };
      const ler = (ex: Executor, id?: string): Promise<CasoLido[]> => lerCasos(ex, this.avulso, v, agora, { id, abertos: true });
      for (const x of (await ler(this.db)).filter((y) => esperam.has(y.id) && naHora(y, agora))) {
        // De novo na vez da empresa: o número pode ter chegado, ou o caso saído da lista, neste meio tempo.
        const levar = await naVezDaEmpresa(this.db, tenantId, async (tx) => {
          const [y] = await ler(tx, x.id);
          return y && naHora(y, agora) ? this.avulso.lembrar(tx, tenantId, 'acidente', y.id, 'prazo') : [];
        });
        if (!levar.length) continue;
        quantos++;
        await this.avulso.levar(levar);
      }
    });
    return quantos;
  }
}
/** `pergunto` já é nulo para quem tem o número, saiu da lista ou não recebeu o papel. */
const naHora = (x: CasoLido, agora: Date): boolean => x.pergunto !== null && x.pergunto.em <= agora;
