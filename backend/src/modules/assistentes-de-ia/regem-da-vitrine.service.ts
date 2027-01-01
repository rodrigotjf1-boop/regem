import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { CardapioService } from '../cardapio/cardapio.service';
import { DiasEspeciaisService } from '../cardapio/dias-especiais.service';
import { menuParaOPublico } from '../cardapio/menu-publico';
import { linhas, listaPg } from '../compras-prontas/compras-prontas.comum';
import { fatosDaLoja, type FeriadoSemResposta } from './fatos-da-vitrine';
import { doRegem, type DoRegem } from './google/o-que-o-google-mostra';
import type { Fato } from './vitrine.contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LADO DO REGEM do cartão "Assistentes de IA": o que a página pública de cada loja diz agora. Lido na hora, e nunca guardado. Quem mostra o cartão e quem
// compara com o Google leem daqui: um número só para os dois.

export type Cardapio = { id: string; token: string; unidadeId: string | null; ativo: boolean; leem: boolean };
export type DaLoja = { fatos: Fato[]; feriado: string | null; regem: DoRegem };

@Injectable()
export class RegemDaVitrineService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly cardapio: CardapioService,
    private readonly dias: DiasEspeciaisService,
  ) {}

  /** Os cardápios das lojas à vista. O que vale para a empresa inteira aparece para todos. */
  cardapios(tenantId: string, lojas: readonly string[]): Promise<Cardapio[]> {
    return this.ler(tenantId, sql`(c.unidade_id is null or c.unidade_id = any(${listaPg(lojas)}::uuid[]))`);
  }

  /** O cardápio que fala por UMA loja no Google: o dela ou, na empresa de uma loja só, o da empresa inteira. Desligado, não há página para comparar. */
  async cardapioDaLoja(tenantId: string, lojaId: string): Promise<Cardapio | null> {
    const lidos = await this.ler(tenantId, sql`c.ativo and (c.unidade_id = ${lojaId}::uuid
      or (c.unidade_id is null and not exists (select 1 from unidade o where o.tenant_id = c.tenant_id and o.deleted_at is null and o.id <> ${lojaId}::uuid)))`);
    return lidos.find((c) => c.unidadeId === lojaId) ?? lidos[0] ?? null;
  }

  private async ler(tenantId: string, quais: SQL): Promise<Cardapio[]> {
    return linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.token, c.unidade_id::text as "unidadeId", c.ativo, coalesce(v.leem, true) as leem
          from cardapio_config c left join assistente_vitrine v on v.cardapio_id = c.id and v.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.token is not null and ${quais}
         order by c.unidade_id nulls first, c.id`),
    ).map((c) => ({ id: c.id, token: c.token, unidadeId: c.unidadeId ?? null, ativo: c.ativo !== false, leem: c.leem !== false }));
  }

  async daLoja(tenantId: string, c: Cardapio, loja: string, hoje: string): Promise<DaLoja> {
    const [menu, feriados] = await Promise.all([this.cardapio.menu(c.token).then((m) => menuParaOPublico(m as any)), this.feriadosSemResposta(tenantId, c.unidadeId)]);
    const { fatos, feriado } = fatosDaLoja({ unidadeId: c.unidadeId, nome: loja, cardapioId: c.id }, menu, feriados);
    const dito = fatos.find((f) => f.item === 'feriado');
    return { fatos, feriado, regem: doRegem(menu, feriado && dito ? { data: feriado, regem: dito.regem } : null, hoje) };
  }

  /** O ponto facultativo não pede resposta: a loja abre como sempre. */
  private async feriadosSemResposta(tenantId: string, unidadeId: string | null): Promise<FeriadoSemResposta[]> {
    const { itens } = await this.dias.semResposta(tenantId, unidadeId, 30);
    return (itens as any[]).filter((i) => i.origem !== 'ponto_facultativo').map((i) => ({ data: i.data, nome: i.nome, normal: i.normal ?? null }));
  }
}
