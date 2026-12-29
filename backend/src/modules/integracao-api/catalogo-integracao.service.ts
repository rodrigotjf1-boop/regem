import { Inject, Injectable } from '@nestjs/common';
import { sql, SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { IntegracaoCtxData } from './integracao-token.guard';
import { CANAL_DA_TV, CLIENTE_DA_TV, montarCatalogo, montarFichas } from './catalogo-integracao';
import { MODULO_MESMA_EMBALAGEM } from '../../common/embalagem-da-ficha';
import { sqlForaDeVenda } from '../../common/fora-de-venda';
import { ConsultaComVersao, daLojaDoToken, responderComVersao } from './leitura-na-hora';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITURA DO CATÁLOGO E DAS FICHAS pela API de integração (Farol — mig 315; contrato em
// docs/integracao-farol.md). Lê as tabelas NA HORA e devolve o retrato inteiro, com a versão dele:
// catálogo de loja tem centenas de linhas, e um retrato com versão é mais simples e mais seguro
// do que uma lista de mudanças (os ids de variação, de ingrediente e de adicional materializado
// mudam a cada salvamento — não há o que seguir por eles).
//
// ESCALA: sete consultas no catálogo e três nas fichas, QUALQUER que seja o número de produtos —
// cada tabela é lida uma vez, já recortada pela loja com `join`, nunca uma consulta por produto.
//
// LOJA: vem do token. Produto e ficha são da loja OU da rede (sem loja — V4); a empresa de uma
// loja só lê tudo, como nas vendas e nos cupons (`daLojaDoToken`). Setor é sempre de uma loja: só os dela.
//
// DINHEIRO: nenhuma consulta daqui seleciona preço, custo, margem ou CMV (ERR-166). A ÚNICA exceção é o preço do
// iFood (mig 369), e só para o acesso com `catalogo.ifood.ler` (Orzuni, mig 374): sem ela, a coluna nem entra no
// `select` — o corte é no servidor, nunca "o cliente ignora".
//
// UM RETRATO SÓ (INT-R2-11, auditoria de Integrações R2/R3): as consultas do catálogo (e as das fichas) rodam numa
// transação de leitura REPEATABLE READ — o mesmo instantâneo do banco para todas, e a versão sai dele. Antes eram comandos
// soltos: outra conexão renomeava produto e variação na MESMA transação ("Combo pequeno"/"Pequena" → "Combo
// grande"/"Grande") entre a leitura dos produtos e a das variações, e a porta entregava "Combo pequeno" com "Grande" — um
// catálogo que nunca existiu, com uma terceira versão. O padrão da fila do Farol (INT-R1-33, `producao-integracao.service`).

type Executor = { execute: (q: SQL) => Promise<unknown> };
const RETRATO = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

@Injectable()
export class CatalogoIntegracaoService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private async rows(q: SQL, executor: Executor = this.db): Promise<any[]> {
    const r: any = await executor.execute(q);
    return r?.rows ?? r ?? [];
  }

  /** `GET /integracao/catalogo`: categorias, setores, produtos, variações, combos e adicionais. */
  async catalogo(ctx: IntegracaoCtxData, q: ConsultaComVersao = {}) {
    return this.db.transaction((tx) => this.lerCatalogo(ctx, q, tx), RETRATO);
  }

  private async lerCatalogo(ctx: IntegracaoCtxData, q: ConsultaComVersao, tx: Executor) {
    const tenant = sql`${ctx.tenantId}::uuid`;
    const produtoDaLoja = daLojaDoToken(sql`p.unidade_id`, ctx);
    // O preço do iFood em centavos, como todo dinheiro da porta (numeric(12,2) × 100 é exato; bigint: até 10^12).
    const ifood = ctx.escopos.includes('catalogo.ifood.ler');
    // A disponibilidade (RegeMBoard, mig 429): o esgotado de todas as lojas e o desta loja (`produto_pausa_estoque`, a
    // regra de `common/pausa-loja.ts`); o do adicional, da opção reutilizável. O acesso sem loja (da empresa inteira) só
    // vê o esgotado de todas as lojas — não há "esta loja" para conferir — e o TIRADO DE VENDA em alguma (`common/fora-de-venda.ts`).
    const disponibilidade = ctx.escopos.includes('catalogo.disponibilidade.ler');
    const pausadoNaLoja = ctx.unidadeId
      ? sql`exists (select 1 from produto_pausa_estoque pe
                     where pe.tenant_id = p.tenant_id and pe.produto_id = p.id and pe.unidade_id = ${ctx.unidadeId}::uuid
                       and pe.pausado = true and pe.deleted_at is null)`
      : sqlForaDeVenda('p', null);
    // "Esgotado na TV" (TT-4): a pausa do canal da TV vale só na leitura da própria TV — para outro leitor da
    // disponibilidade, a TV não é canal dele (o produto segue à venda).
    const pausadoNaTv =
      ctx.cliente === CLIENTE_DA_TV ? sql`jsonb_exists(coalesce(p.canais_pausados, '[]'::jsonb), ${CANAL_DA_TV}::text)` : sql`false`;

    const categorias = await this.rows(sql`
      select c.id::text as id, c.nome, c.parent_id::text as categoria_pai_id, c.ordem, c.ativo
        from categoria_produto c
       where c.tenant_id = ${tenant} and c.deleted_at is null
       order by c.ordem, c.nome, c.id`, tx);

    const setores = await this.rows(sql`
      select s.id::text as id, s.nome
        from setor s
       where s.tenant_id = ${tenant} and s.deleted_at is null
         and ${ctx.unidadeId ? sql`s.unidade_id = ${ctx.unidadeId}::uuid` : sql`true`}
       order by s.nome, s.id`, tx);

    const produtos = await this.rows(sql`
      select p.id::text as id, p.codigo, p.nome, p.descricao, p.tipo, p.unidade_medida,
             p.categoria_id::text as categoria_id, p.vai_para_producao,
             p.setor_producao_id::text as setor_producao_id, p.tempo_preparo_min,
             p.ficha_id::text as ficha_id, p.ativo
             ${ifood ? sql`, (p.preco_ifood * 100)::bigint::text as preco_ifood_centavos, p.no_ifood` : sql``}
             ${disponibilidade ? sql`, p.pausado_estoque, ${pausadoNaLoja} as pausado_na_loja, ${pausadoNaTv} as pausado_na_tv` : sql``}
        from produto p
       where p.tenant_id = ${tenant} and p.deleted_at is null and ${produtoDaLoja}
       order by p.nome, p.id`, tx);

    const variacoes = await this.rows(sql`
      select v.id::text as id, v.produto_id::text as produto_id, v.nome, v.codigo,
             v.fator_ficha::float8 as fator_ficha, v.ativo
        from produto_variacao v
        join produto p on p.id = v.produto_id and p.tenant_id = v.tenant_id
       where v.tenant_id = ${tenant} and v.deleted_at is null and p.deleted_at is null and ${produtoDaLoja}
       order by v.produto_id, v.nome, v.id`, tx);

    const combos = await this.rows(sql`
      select ci.combo_produto_id::text as produto_id, ci.componente_produto_id::text as componente_id,
             ci.quantidade::float8 as quantidade
        from produto_combo_item ci
        join produto p on p.id = ci.combo_produto_id and p.tenant_id = ci.tenant_id
       where ci.tenant_id = ${tenant} and ci.deleted_at is null and p.deleted_at is null and ${produtoDaLoja}
       order by ci.combo_produto_id, ci.componente_produto_id, ci.id`, tx);

    const grupos = await this.rows(sql`
      select g.id::text as id, g.produto_id::text as produto_id, g.nome, g.tipo, g.min, g.max, g.obrigatorio,
             g.ordem, g.origem_complemento_id::text as etapa_id
        from complemento_grupo g
        join produto p on p.id = g.produto_id and p.tenant_id = g.tenant_id
       where g.tenant_id = ${tenant} and g.deleted_at is null and p.deleted_at is null and ${produtoDaLoja}
       order by g.produto_id, g.ordem, g.nome, g.id`, tx);

    // A opção com o que ela põe ou tira: o insumo (pelo item do estoque), a ficha (pela opção
    // reutilizável de onde foi materializada) ou o produto; e, no grupo de retirar, o ingrediente
    // da ficha — lido mesmo se a ficha foi salva de novo depois (a linha antiga fica, apagada).
    // O preço do iFood é o da opção REUTILIZÁVEL (um por código PDV, mig 369): a opção criada só no produto não tem.
    const opcoes = await this.rows(sql`
      select o.id::text as id, o.grupo_id::text as grupo_id, o.nome, o.codigo_pdv as codigo, o.ordem,
             o.origem_opcao_id::text as opcao_id,
             o.item_id::text as item_id, o.quantidade::float8 as quantidade,
             i.nome as item_nome, i.unidade_medida as item_unidade,
             op.tipo as origem_tipo, op.ficha_id::text as origem_ficha_id,
             o.produto_ref_id::text as produto_ref_id,
             (o.ficha_ingrediente_id is not null) as tem_retira,
             fi.item_id::text as retira_item_id, fi.sub_ficha_id::text as retira_sub_ficha_id,
             fi.insumo_nome as retira_nome
             ${ifood ? sql`, (op.preco_ifood * 100)::bigint::text as preco_ifood_centavos` : sql``}
             ${disponibilidade ? sql`, op.ativo as opcao_ativo, op.esgotado as opcao_esgotado` : sql``}
        from complemento_opcao o
        join complemento_grupo g on g.id = o.grupo_id and g.tenant_id = o.tenant_id
        join produto p on p.id = g.produto_id and p.tenant_id = g.tenant_id
        left join opcao op on op.id = o.origem_opcao_id and op.tenant_id = o.tenant_id
        left join item_estoque i on i.id = o.item_id and i.tenant_id = o.tenant_id
        left join ficha_ingrediente fi on fi.id = o.ficha_ingrediente_id and fi.tenant_id = o.tenant_id
       where o.tenant_id = ${tenant} and o.deleted_at is null and g.deleted_at is null
         and p.deleted_at is null and ${produtoDaLoja}
       order by o.grupo_id, o.ordem, o.nome, o.id`, tx);

    return responderComVersao(
      montarCatalogo(ctx.unidadeId, { categorias, setores, produtos, variacoes, combos, grupos, opcoes }, { ifood, disponibilidade }),
      q,
    );
  }

  /** `GET /integracao/fichas`: as fichas técnicas e os ingredientes de cada uma (num retrato só, como o catálogo). */
  async fichas(ctx: IntegracaoCtxData, q: ConsultaComVersao = {}) {
    return this.db.transaction((tx) => this.lerFichas(ctx, q, tx), RETRATO);
  }

  private async lerFichas(ctx: IntegracaoCtxData, q: ConsultaComVersao, tx: Executor) {
    const tenant = sql`${ctx.tenantId}::uuid`;
    const fichaDaLoja = daLojaDoToken(sql`f.unidade_id`, ctx);

    const fichas = await this.rows(sql`
      select f.id::text as id, f.nome, f.categoria, f.rendimento::float8 as rendimento, f.rendimento_unidade,
             f.porcao_tamanho::float8 as porcao_tamanho, f.porcao_unidade, f.setor_id::text as setor_id, f.ativo
        from ficha_tecnica f
       where f.tenant_id = ${tenant} and f.deleted_at is null and ${fichaDaLoja}
       order by f.nome, f.id`, tx);

    const ingredientes = await this.rows(sql`
      select fi.ficha_id::text as ficha_id, fi.item_id::text as item_id, fi.sub_ficha_id::text as sub_ficha_id,
             fi.insumo_nome, fi.quantidade::float8 as quantidade, fi.unidade,
             fi.fator_correcao::float8 as fator_correcao, fi.somente_delivery, fi.somente_balcao, fi.ordem,
             i.unidade_medida as item_unidade,
             s.rendimento_unidade as sub_unidade, s.conversoes as sub_conversoes
        from ficha_ingrediente fi
        join ficha_tecnica f on f.id = fi.ficha_id and f.tenant_id = fi.tenant_id
        left join item_estoque i on i.id = fi.item_id and i.tenant_id = fi.tenant_id
        -- A sub-receita: em que unidade rende e as conversões dela (mig 319) — a linha é gravada nela.
        left join ficha_tecnica s on s.id = fi.sub_ficha_id and s.tenant_id = fi.tenant_id
       where fi.tenant_id = ${tenant} and fi.deleted_at is null and f.deleted_at is null and ${fichaDaLoja}
       order by fi.ficha_id, fi.ordem, fi.insumo_nome, fi.id`, tx);

    // As conversões de unidade dos insumos que aparecem nessas fichas (uma consulta para todos).
    const conversoes = await this.rows(sql`
      select c.item_id::text as item_id, c.unidade_de as "unidadeDe", c.fator::float8 as fator,
             c.unidade_para as "unidadePara"
        from item_conversao c
       where c.tenant_id = ${tenant}
         and c.item_id in (
           select fi.item_id
             from ficha_ingrediente fi
             join ficha_tecnica f on f.id = fi.ficha_id and f.tenant_id = fi.tenant_id
            where fi.tenant_id = ${tenant} and fi.deleted_at is null and fi.item_id is not null
              and f.deleted_at is null and ${fichaDaLoja})
       order by c.item_id, c.unidade_de, c.unidade_para, c.id`, tx);

    // A chave da empresa: com ela, a embalagem do delivery (`so_delivery`) vale também para o balcão.
    const [chave] = await this.rows(sql`
      select e.ativo from entitlement e
       where e.tenant_id = ${tenant} and e.modulo = ${MODULO_MESMA_EMBALAGEM}`, tx);
    const mesmaEmbalagem = chave?.ativo === true;
    return responderComVersao(montarFichas(ctx.unidadeId, { fichas, ingredientes, conversoes, mesmaEmbalagem }), q);
  }
}
