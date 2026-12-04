import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { FUSO_OPERACAO } from '../../common/data';
import { diasParaVencerNaLoja, fusoDoLoteSemLoja } from '../../common/validade-do-lote';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';

/* eslint-disable @typescript-eslint/no-explicit-any */
@Injectable()
export class LoteService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // Lotes ativos ordenados por validade (FEFO: vence primeiro, sai primeiro).
  //
  // Escopo por loja: pela loja do LOTE (mig 246) — antes herdava a do insumo, e o lote
  // da loja B aparecia na tela da A quando o insumo era compartilhado. Lote antigo sem
  // loja aparece para as duas. (Comentário original, mantido pelo histórico:)
  // Escopo por loja: `lote` NÃO tinha `unidade_id` própria, então herdava a do insumo —
  // a da loja OU nula (catálogo da rede, que qualquer filial usa). Sem isso a tela
  // listava lote de TODAS as lojas do tenant. Usar `= atual` puro (como a tela de
  // validades fazia) seria pior: esconderia todo insumo de rede, e a tela nasceria
  // vazia em quem nunca preencheu a unidade no cadastro.
  //
  // A aba Validades (auditoria do Estoque do prompt único):
  //  • EST-R1-50 — a validade PENDENTE ("não sei" no recebimento, mig 504) e a SEM validade (marcada de propósito) vinham iguais
  //    (`validade` nula) e caíam no mesmo filtro e no mesmo selo. Agora vão as duas marcas (`validadePendente`, `validadeIndefinida`)
  //    e a tela separa "validade a confirmar" de "sem validade".
  //  • EST-R1-33 — o dia de hoje é o da LOJA DO LOTE: vão o fuso dela (`fuso`, para a tela contar os dias na hora em que mostra) e os
  //    dias até a validade contados no serviço (`diasParaVencer`). O lote sem loja usa o fuso da loja escolhida (ou da única loja).
  async listar(tenantId: string, atual: string | null = null, agora: Date = new Date()) {
    const reserva = (await fusoDoLoteSemLoja(this.db, tenantId, atual)) ?? FUSO_OPERACAO;
    const r: any = await this.db.execute(sql`
      select l.id, l.validade, l.entrada, l.codigo,
        (l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id), 0)) as quantidade,
        l.quantidade as "quantidadeEntrada",
        l.item_id as "itemId",
        l.validade_pendente as "validadePendente",
        l.validade_indefinida as "validadeIndefinida",
        u.timezone as "fusoDaLoja",
        i.nome as "itemNome", i.unidade_medida as "unidade",
        -- Categoria do produto: a tela de Validades filtra por ela.
        cat.nome as "categoriaNome"
      from lote l
      join item_estoque i on i.id = l.item_id
      left join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id
      left join categoria_item cat on cat.id = i.categoria_item_id and cat.tenant_id = l.tenant_id and cat.deleted_at is null
      where l.tenant_id = ${tenantId} and l.deleted_at is null
        and l.esgotado = false
        -- Saldo DERIVADO (mig 248): lote.quantidade é o que ENTROU e nunca muda; o
        -- consumido é a soma de movimento_lote. Antes esta coluna era o saldo e nunca
        -- decrementava, então lote já todo consumido seguia na lista para sempre.
        and (l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id), 0)) > 0 ${sqlUnidadeOuRede('l.unidade_id', atual)}
      order by l.validade asc nulls last
    `);
    return (r.rows ?? r).map(({ fusoDaLoja, ...x }: any) => {
      const fuso = fusoDaLoja ?? reserva;
      // A validade que chegou depois vence a marca de pendente (a data é o que vale).
      const pendente = !x.validade && x.validadePendente === true;
      return {
        ...x,
        quantidade: Number(x.quantidade),
        validadePendente: pendente,
        validadeIndefinida: !x.validade && !pendente && x.validadeIndefinida === true,
        fuso,
        diasParaVencer: diasParaVencerNaLoja(x.validade, fuso, agora),
      };
    });
  }
}
