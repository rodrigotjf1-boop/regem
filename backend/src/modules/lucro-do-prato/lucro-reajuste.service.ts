import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { escolherInflacao, type Inflacao, type NoMes } from './inflacao-de-comer-fora';
import { lerAjuste } from './lucro-ajustes.service';
import { exigirLigado, exigirLojas, exigirPresidente, linhas, uuids, type Loja } from './lucro.comum';
import { DIAS_PARA_VOLTAR } from './mudanca-de-preco';
import { QuadroDoLucroService, type QuadroLido } from './quadro-do-lucro.service';
import { reajusteDoAno, type DoReajuste } from './reajuste-do-ano';

export type Reajuste = { inflacao: Inflacao | null; pratos: DoReajuste[] };

/** O REAJUSTE DO ANO (LP-8): só a sugestão. Quem muda é o presidente, pela mesma porta dos outros preços, com a frase e o PIN. */
@Injectable()
export class LucroReajusteService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly quadro: QuadroDoLucroService,
  ) {}

  async ler(u: AuthUser, unidade: string | null, hoje?: string): Promise<Reajuste & { voltaAte: string }> {
    exigirLigado();
    exigirPresidente(u);
    const lojas = await exigirLojas(this.db, u, unidade);
    const [q, ajuste] = await Promise.all([this.quadro.ler(u.tenantId, lojas, hoje), lerAjuste(this.db, u.tenantId)]);
    return { ...(await this.doQuadro(u.tenantId, lojas, q, ajuste.inflacao)), voltaAte: somarDias(q.hoje, DIAS_PARA_VOLTAR) };
  }

  /** O reajuste de um quadro já lido. Enquanto a inflação não foi lida, não há o que sugerir. */
  async doQuadro(tenantId: string, lojas: readonly Loja[], q: QuadroLido, escolha: string): Promise<Reajuste> {
    const [guardadas, cadastros] = await Promise.all([
      this.db.execute(sql`select lugar, mes, centesimos from lucro_inflacao`),
      this.db.execute(sql`
        select unidade_id::text as loja, codigo_municipio as cidade from fiscal_config
         where tenant_id = ${tenantId}::uuid and codigo_municipio is not null and (unidade_id is null or unidade_id in (${uuids(lojas.map((l) => l.id))}))`),
    ]);
    // O cadastro sem loja só fala da empresa de uma loja: com duas, não se sabe de qual delas ele é (V59).
    const cidades = linhas(cadastros);
    const daLoja = (l: Loja): number | null => (cidades.find((c) => c.loja === l.id) ?? (l.sozinha ? cidades.find((c) => !c.loja) : undefined))?.cidade ?? null;
    const inflacao = escolherInflacao(escolha, lojas.map(daLoja), linhas(guardadas) as NoMes[]);
    return { inflacao, pratos: inflacao ? reajusteDoAno(q, inflacao.centesimos) : [] };
  }
}
