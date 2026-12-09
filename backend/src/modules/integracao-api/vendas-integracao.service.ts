import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { telefoneE164 } from '../../common/telefone-e164';
import { ProdutoService } from '../produto/produto.service';
import { codificarCursor, lerCursor, lerInstante, lerLimite, vinculoCursor } from './cursor-integracao';
import type { IntegracaoCtxData } from './integracao-token.guard';
import { IntegracaoTokenService } from './integracao-token.service';
import { ProblemaException } from './problema';
import { FotoVenda, sqlIso } from './venda-integracao';
import { bairroOuNulo, MARKETPLACES_REGEMCAST } from './contato-integracao';
import { ehClienteDeParceiro } from './parceiros.regras';
import { lerJanelaDeDias, MINIMO_POR_BAIRRO, montarBairros, type GrupoDeBairro } from './bairros-integracao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITURA DAS VENDAS da API de integração (trilha C, C1c — contrato Regem → Liame v1, §2.2 e §2.3).
//
// Lê SÓ a tabela de versões (mig 296): índice + foto publicada. Uma ida ao banco por página (mais
// a validação do token, no guard). Empresa e loja vêm SEMPRE do token:
//   • empresa com várias lojas → só a loja do token (estrito, como o Painel com a loja escolhida);
//   • empresa de UMA loja → a empresa toda, sem filtro de loja — como o Painel dela
//     (`UnidadeUnicaInterceptor`): as vendas SEM loja (cardápio da rede) entram.
// O que depende do token é resolvido aqui, na hora: `cliente` (escopo `clientes.telefone.ler`;
// telefone lido do cadastro, nunca guardado na foto; marketplace nunca manda) e `custo_centavos`
// (escopo `custos.ler` E quem autorizou ainda vê valores em R$ — senão `null`: margem desconhecida
// não é zero). A `origem` do pedido do cardápio (mig 299) também sai daqui, lida na hora: os
// códigos de clique apagados aos 90 dias já saem sem eles, sem versão nova.

/** Atraso de segurança sobre o carimbo, em segundos (o contrato pede pelo menos 5). */
export const ATRASO_LEITURA_SEG = 15;
/** Cache da permissão "ver valores em R$" de quem autorizou, por token. */
const TTL_PERMISSAO_MS = 5 * 60_000;
/** Cache do mapa de custo (o da Curva ABC), por empresa. */
const TTL_CUSTO_MS = 60_000;
const MAX_CACHE = 5_000;
/** Margem do filtro `confirmados_desde` sobre o carimbo (relógio da loja adiantado). */
const MARGEM_CARIMBO_DIAS = 2;

type Consulta = { cursor?: unknown; limite?: unknown; confirmados_desde?: unknown };

@Injectable()
export class VendasIntegracaoService {
  /** Atraso aplicado nesta instância (os testes encurtam; em produção é o da constante). */
  atrasoSeg = ATRASO_LEITURA_SEG;
  private readonly permissao = new Map<string, { em: number; ok: boolean }>();
  private readonly custos = new Map<string, { em: number; mapa: Record<string, number> }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly tokens: IntegracaoTokenService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private rows(r: any): any[] {
    return r?.rows ?? r ?? [];
  }

  /**
   * A janela de leitura do aplicativo de PARCEIRO (F4, parte F; decisão do dono, 24/10/2026: nada de antes da
   * autorização): o instante em que o acesso nasceu. Nulo para os produtos da DMS (sem janela). O acesso de parceiro
   * sem ela não lê nada (o guard sempre a põe; faltar é defeito, não "sem janela").
   */
  private janelaDoParceiro(ctx: IntegracaoCtxData): string | null {
    if (!ehClienteDeParceiro(ctx.cliente)) return null;
    if (!ctx.lerVendasDesde) throw new Error('acesso de parceiro sem o início da janela de leitura');
    return ctx.lerVendasDesde;
  }

  // ───────────────────────────── GET /integracao/pedidos ─────────────────────────────

  async pedidos(ctx: IntegracaoCtxData, q: Consulta) {
    const limite = lerLimite(q.limite);
    const vinculo = vinculoCursor(ctx.tenantId, ctx.unidadeId);
    const temCursor = q.cursor !== undefined && q.cursor !== '';
    const cur = temCursor ? lerCursor(q.cursor, 'venda', vinculo) : { posicao: null, desde: null };
    let desde = cur.desde;
    if (q.confirmados_desde !== undefined && q.confirmados_desde !== '') {
      const d = lerInstante(q.confirmados_desde, 'confirmados_desde');
      if (temCursor && d !== cur.desde) {
        throw new ProblemaException(
          400,
          'parametro-invalido',
          '"confirmados_desde" vale só na primeira página (sem cursor): depois ele segue dentro do cursor.',
        );
      }
      desde = d;
    }
    const comTelefone = ctx.escopos.includes('clientes.telefone.ler');
    // Token da EMPRESA (RegemCast): todas as lojas, cada venda com o fuso da loja dela. Os campos a
    // mais do contrato do RegemCast (loja, tipo, bairro, cidade, taxa) são lidos NA HORA — o
    // endereço é dado pessoal e não entra na foto; a resposta do Liame não muda.
    const empresa = !ctx.unidadeId;
    const extras = ctx.cliente === 'regemcast';
    const com99 = ctx.escopos.includes('vendas.99food.ler');
    // O aplicativo de PARCEIRO (F4, parte F): a origem do anúncio foi capturada com o aviso do cardápio que nomeia o
    // Liame (F4-13) e não vai para ele; e ele lê só as vendas confirmadas depois que o acesso nasceu (decisão do dono,
    // 24/10/2026: nada de antes da autorização).
    const parceiro = ehClienteDeParceiro(ctx.cliente);
    const lerDesde = this.janelaDoParceiro(ctx);

    const linhas = this.rows(
      await this.db.execute(sql`
        select v.recurso_id::text as id, v.versao::text as versao, ${sqlIso(sql`v.atualizado_em`)} as atualizado_em,
               v.situacao, v.foto, coalesce(u.timezone, 'America/Sao_Paulo') as fuso,
               ${
                 extras
                   ? sql`v.unidade_id::text as x_unidade_id, uv.nome as x_unidade_nome, pe.tipo as x_tipo,
                         pe.endereco_bairro as x_bairro, pe.endereco_cidade as x_cidade,
                         round(coalesce(pe.taxa_entrega, 0) * 100)::text as x_taxa,
                         (select cc.end_cidade from cardapio_config cc
                           where cc.tenant_id = v.tenant_id and (cc.unidade_id = v.unidade_id or cc.unidade_id is null)
                           order by (cc.unidade_id is null) asc, cc.created_at asc
                           limit 1) as x_cidade_loja,`
                   : sql``
               }
               ${comTelefone ? sql`cl.telefone` : sql`null::text`} as telefone,
               case when ${parceiro ? sql`false` : sql`po.pedido_id is not null`} then jsonb_build_object(
                 'capturado_em', ${sqlIso(sql`po.capturado_em`)},
                 'lk', po.lk, 'utm_source', po.utm_source, 'utm_medium', po.utm_medium,
                 'utm_campaign', po.utm_campaign, 'utm_content', po.utm_content, 'utm_term', po.utm_term,
                 'campaign_id', po.campaign_id, 'adset_id', po.adset_id, 'adgroup_id', po.adgroup_id,
                 'ad_id', po.ad_id, 'gclid', po.gclid, 'gbraid', po.gbraid, 'wbraid', po.wbraid,
                 'fbclid', po.fbclid) end as origem
          from integracao_versao v
          left join unidade u on u.id = ${empresa ? sql`v.unidade_id` : sql`${ctx.unidadeId}::uuid`}
          ${
            extras
              ? sql`left join unidade uv on uv.id = v.unidade_id
                    left join pedido_externo pe
                           on v.fonte = 'pedido_externo' and pe.id = v.recurso_id and pe.tenant_id = v.tenant_id`
              : sql``
          }
          left join pedido_origem po
                 on v.fonte = 'pedido_externo' and po.pedido_id = v.recurso_id and po.tenant_id = v.tenant_id
          ${
            comTelefone
              ? sql`left join cliente cl on cl.id = nullif(v.foto->'cliente'->>'id', '')::uuid and cl.tenant_id = v.tenant_id`
              : sql``
          }
         where v.tenant_id = ${ctx.tenantId}::uuid and v.recurso = 'venda'
           and v.atualizado_em is not null
           and v.atualizado_em <= now() - make_interval(secs => ${this.atrasoSeg})
           ${ctx.lojaUnica || empresa ? sql`` : sql`and v.unidade_id = ${ctx.unidadeId}::uuid`}
           ${lerDesde ? sql`and v.confirmado_em >= ${lerDesde}::timestamptz` : sql``}
           ${
             cur.posicao
               ? sql`and (v.atualizado_em, v.recurso_id) > (${cur.posicao.t}::timestamptz, ${cur.posicao.i}::uuid)`
               : sql``
           }
           ${
             desde
               ? sql`and v.confirmado_em >= ${desde}::timestamptz
                     and v.atualizado_em >= ${desde}::timestamptz - make_interval(days => ${MARGEM_CARIMBO_DIAS})`
               : sql``
           }
         order by v.atualizado_em, v.recurso_id
         limit ${limite + 1}`),
    );

    const pagina = linhas.slice(0, limite);
    const mapa = pagina.some((l) => l.foto?.itens?.length) ? await this.custosDaLeitura(ctx) : null;
    const itens = pagina.map((l) => {
      const venda = this.vendaDoContrato(l, comTelefone, mapa, { com99, extras });
      return extras ? { ...venda, ...camposRegemcast(l) } : venda;
    });
    const ultimo = pagina[pagina.length - 1];
    return {
      itens,
      proximo_cursor: codificarCursor('venda', vinculo, {
        posicao: ultimo ? { t: ultimo.atualizado_em, i: ultimo.id } : cur.posicao,
        desde,
      }),
      tem_mais: linhas.length > limite,
    };
  }

  // ───────────────────────────── GET /integracao/pedidos/bairros ─────────────────────────────

  /**
   * Os pedidos de ENTREGA da loja somados por bairro, numa janela de dias no fuso da loja (pedido do Liame, decisão D-RG-8
   * aprovada pelo dono em 11/11/2026). A MESMA régua da GET /integracao/pedidos — as vendas publicadas (`integracao_versao`),
   * só as confirmadas (cancelada e removida não contam), a receita da foto (o "Faturamento" do Painel: líquida, sem a
   * gorjeta — `common/faturamento.ts`), o dia de faturamento da foto (pedido: a criação; comanda: o fechamento), o mesmo
   * filtro de loja e a 99 só com `vendas.99food.ler`. O bairro, a cidade e a UF são os do endereço de entrega do pedido,
   * lidos na hora (o endereço não entra na foto); sem cidade no pedido, a do cardápio da loja (a regra dos campos do
   * RegemCast e da nota). Retirada, balcão e mesa entram só na conta de `retirada_e_balcao`.
   *
   * Só para os produtos da DMS: o aplicativo de PARCEIRO recebe 403 — o catálogo de permissões do parceiro (aprovado pelo
   * dono em 23/10/2026) não diz "por bairro", e liberar é decisão dele. Só acesso de LOJA (o fuso e a resposta são da loja).
   */
  async pedidosPorBairro(ctx: IntegracaoCtxData, q: { de?: unknown; ate?: unknown }) {
    if (ehClienteDeParceiro(ctx.cliente)) {
      throw new ProblemaException(
        403,
        'escopo-insuficiente',
        'Os pedidos por bairro são só para os produtos da DMS: o aplicativo de parceiro não lê esta rota.',
      );
    }
    if (!ctx.unidadeId) {
      throw new ProblemaException(400, 'parametro-invalido', 'Os pedidos por bairro são por loja: use o acesso de uma loja.');
    }
    const { de, ate } = lerJanelaDeDias(q.de, q.ate);
    const com99 = ctx.escopos.includes('vendas.99food.ler');
    const [loja] = this.rows(
      await this.db.execute(sql`select coalesce(u.timezone, 'America/Sao_Paulo') as fuso from unidade u where u.id = ${ctx.unidadeId}::uuid`),
    );
    const fuso = String(loja?.fuso ?? 'America/Sao_Paulo');

    // Uma ida ao banco: as vendas da janela (o limite de baixo pelo carimbo usa o índice da leitura — a venda é carimbada
    // DEPOIS de faturada; a margem cobre o relógio da loja adiantado, como no `confirmados_desde`) e a soma por bairro.
    // O limite de CIMA é o mesmo da GET /pedidos (INT-R1-91): só a venda carimbada há mais de `atrasoSeg` — sem ele, a
    // soma contava a venda que o detalhe ainda não publicou (seis no bairro, cinco nos pedidos, no mesmo instante).
    const grupos = this.rows(
      await this.db.execute(sql`
        with cidade_da_loja as (
          select nullif(btrim(cc.end_cidade), '') as cidade from cardapio_config cc
           where cc.tenant_id = ${ctx.tenantId}::uuid and (cc.unidade_id = ${ctx.unidadeId}::uuid or cc.unidade_id is null)
           order by (cc.unidade_id is null) asc, cc.created_at asc
           limit 1
        ), venda as (
          select (v.fonte = 'pedido_externo' and lower(btrim(coalesce(pe.tipo, ''))) = 'entrega') as entrega,
                 nullif(btrim(pe.endereco_bairro), '') as bairro,
                 coalesce(nullif(btrim(pe.endereco_cidade), ''), (select cidade from cidade_da_loja)) as cidade,
                 nullif(upper(btrim(pe.endereco_uf)), '') as uf,
                 coalesce(round((v.foto->>'receita')::numeric), 0) as centavos
            from integracao_versao v
            left join pedido_externo pe
                   on v.fonte = 'pedido_externo' and pe.id = v.recurso_id and pe.tenant_id = v.tenant_id
           where v.tenant_id = ${ctx.tenantId}::uuid and v.recurso = 'venda' and v.situacao = 'confirmado'
             and v.atualizado_em is not null
             and v.atualizado_em >= (${de}::date::timestamp at time zone ${fuso}) - make_interval(days => ${MARGEM_CARIMBO_DIAS})
             and v.atualizado_em <= now() - make_interval(secs => ${this.atrasoSeg})
             ${ctx.lojaUnica ? sql`` : sql`and v.unidade_id = ${ctx.unidadeId}::uuid`}
             and ((coalesce(v.foto->>'faturado_em', v.foto->>'confirmado_em'))::timestamptz at time zone ${fuso})::date
                 between ${de}::date and ${ate}::date
             ${com99 ? sql`` : sql`and coalesce(v.foto->>'canal', '') <> '99food'`}
        )
        select case when entrega then 'entrega' else 'outro' end as grupo,
               mode() within group (order by bairro) as bairro,
               mode() within group (order by cidade) as cidade,
               mode() within group (order by uf) as uf,
               count(*)::int as pedidos,
               coalesce(sum(centavos), 0)::text as receita_centavos
          from venda
         group by entrega, case when entrega then lower(bairro) end, case when entrega then lower(cidade) end`),
    ) as GrupoDeBairro[];

    return { loja_id: ctx.unidadeId, de, ate, fuso, minimo: MINIMO_POR_BAIRRO, ...montarBairros(grupos) };
  }

  /** A foto publicada no formato do contrato, com o que depende do token resolvido agora. */
  private vendaDoContrato(
    l: any,
    comTelefone: boolean,
    mapa: Record<string, number> | null,
    o: { com99: boolean; extras: boolean } = { com99: false, extras: false },
  ) {
    const f = l.foto as FotoVenda;
    const situacao = l.situacao as 'confirmado' | 'cancelado' | 'removido';
    // Marketplace nunca manda cliente (D-A2.5-11) — exceto a 99Food com o escopo próprio, que só o
    // RegemCast recebe (a autorização do dono fica registrada lá). Para o RegemCast, a lista dele
    // (com o aiqfome) também conta; a resposta do Liame não muda.
    const marketplace = f.grupo === 'marketplace' || (o.extras && MARKETPLACES_REGEMCAST.has(f.canal));
    const clienteLiberado = !marketplace || (o.com99 && f.canal === '99food');
    const cliente =
      comTelefone && clienteLiberado && f.cliente
        ? { id: f.cliente.id, telefone: telefoneE164(l.telefone), novo: f.cliente.novo ?? null }
        : null;
    return {
      id: l.id as string,
      versao: Number(l.versao),
      atualizado_em: l.atualizado_em as string,
      canal: f.canal,
      grupo_canal: f.grupo,
      situacao,
      moeda: 'BRL',
      fuso: l.fuso as string,
      receita_centavos: f.receita,
      desconto_loja_centavos: f.desconto,
      // Sem estorno parcial no Regem: cancelar desfaz a venda inteira, e isso vai pela `situacao`.
      estornado_centavos: 0,
      cupom: f.cupom ?? null,
      cliente,
      criado_em: f.criado_em ?? null,
      confirmado_em: f.confirmado_em,
      faturado_em: f.faturado_em ?? null,
      cancelado_em: situacao === 'cancelado' ? (f.cancelado_em ?? null) : null,
      itens: (f.itens ?? []).map((it) => ({
        id: it.id,
        produto_id: it.produto_id ?? null,
        nome: it.nome,
        quantidade: it.quantidade,
        receita_centavos: it.receita,
        custo_centavos: custoDoItem(mapa, it.produto_id, it.quantidade),
      })),
      // De onde o cliente do cardápio veio (C3a, mig 299); `null` sem origem gravada.
      origem: l.origem ?? null,
    };
  }

  // ───────────────────────────── custo (o da Curva ABC) ─────────────────────────────

  /**
   * O mapa de custo efetivo por produto — `ProdutoService.custoEfetivoMapa`, a MESMA função da
   * Curva ABC (manual → ficha → estoque), vigente na leitura. Só com `custos.ler` E se quem
   * autorizou o token ainda vê valores em R$ hoje; senão `null` (e todo `custo_centavos` sai nulo).
   * Erro aqui vira 5xx (o Liame tenta de novo): mandar `null` por falha seria gravado como
   * "custo desconhecido" da primeira leitura.
   */
  private async custosDaLeitura(ctx: IntegracaoCtxData): Promise<Record<string, number> | null> {
    if (!ctx.escopos.includes('custos.ler')) return null;
    if (!(await this.autorizadorVeValores(ctx))) return null;
    const agora = Date.now();
    // O custo da ficha é o da loja do token (empresa de uma loja só, ou token da empresa: o do cadastro). O cache é por loja.
    const loja = ctx.lojaUnica ? null : (ctx.unidadeId ?? null);
    const chave = `${ctx.tenantId}|${loja ?? ''}`;
    const c = this.custos.get(chave);
    if (c && agora - c.em < TTL_CUSTO_MS) return c.mapa;
    const produtos = this.moduleRef.get(ProdutoService, { strict: false });
    const mapa = Object.freeze(await produtos.custoEfetivoMapa(ctx.tenantId, loja)) as Record<string, number>;
    if (this.custos.size > MAX_CACHE) this.custos.clear();
    this.custos.set(chave, { em: agora, mapa });
    return mapa;
  }

  /** Quem autorizou o token ainda tem "Ver valores em R$" hoje? (pelo cadastro; cache de 5 min) */
  private async autorizadorVeValores(ctx: IntegracaoCtxData): Promise<boolean> {
    const agora = Date.now();
    const c = this.permissao.get(ctx.tokenId);
    if (c && agora - c.em < TTL_PERMISSAO_MS) return c.ok;
    const quem = await this.tokens.autorizador(ctx.tenantId, ctx.autorizadoPor);
    const ok = quem?.verFinanceiro === true;
    if (this.permissao.size > MAX_CACHE) this.permissao.clear();
    this.permissao.set(ctx.tokenId, { em: agora, ok });
    return ok;
  }

  // ───────────────────────────── GET /integracao/clientes/anonimizados ─────────────────────────────

  async clientesAnonimizados(ctx: IntegracaoCtxData, q: Consulta) {
    const limite = lerLimite(q.limite);
    const vinculo = vinculoCursor(ctx.tenantId, ctx.unidadeId);
    const temCursor = q.cursor !== undefined && q.cursor !== '';
    const cur = temCursor ? lerCursor(q.cursor, 'cliente', vinculo) : { posicao: null, desde: null };
    // O aplicativo de parceiro: só os pedidos de esquecer feitos depois que o acesso nasceu (os de antes são de clientes
    // cujos dados ele nunca leu — a mesma janela das vendas).
    const lerDesde = this.janelaDoParceiro(ctx);
    // O cliente é da EMPRESA (não da loja): o aviso vale para todas as lojas dela. Só o id sai.
    const linhas = this.rows(
      await this.db.execute(sql`
        select v.recurso_id::text as id, v.versao::text as versao, ${sqlIso(sql`v.atualizado_em`)} as atualizado_em,
               ${sqlIso(sql`coalesce(v.removido_em, v.atualizado_em)`)} as anonimizado_em
          from integracao_versao v
         where v.tenant_id = ${ctx.tenantId}::uuid and v.recurso = 'cliente'
           and v.atualizado_em is not null
           and v.atualizado_em <= now() - make_interval(secs => ${this.atrasoSeg})
           ${lerDesde ? sql`and coalesce(v.removido_em, v.atualizado_em) >= ${lerDesde}::timestamptz` : sql``}
           ${
             cur.posicao
               ? sql`and (v.atualizado_em, v.recurso_id) > (${cur.posicao.t}::timestamptz, ${cur.posicao.i}::uuid)`
               : sql``
           }
         order by v.atualizado_em, v.recurso_id
         limit ${limite + 1}`),
    );
    const pagina = linhas.slice(0, limite);
    const ultimo = pagina[pagina.length - 1];
    return {
      itens: pagina.map((l) => ({
        id: l.id as string,
        anonimizado_em: l.anonimizado_em as string,
        versao: Number(l.versao),
        atualizado_em: l.atualizado_em as string,
      })),
      proximo_cursor: codificarCursor('cliente', vinculo, {
        posicao: ultimo ? { t: ultimo.atualizado_em, i: ultimo.id } : cur.posicao,
        desde: null,
      }),
      tem_mais: linhas.length > limite,
    };
  }
}

/**
 * Custo do item em centavos: custo unitário vigente × quantidade; sem custo (ou sem mapa) → `null`.
 *
 * A conta é EXATA em decimal (INT-R1-89, auditoria de Integrações R1): R$ 4,35 × 0,5 em ponto flutuante dá 217,4999… e o
 * `Math.round` mandava 217 ao parceiro, quando o decimal é 2,175 → 218 (o `round(numeric, 2)` do Postgres). O custo
 * unitário guarda TODA a precisão que tem (o número do mapa pela sua forma decimal mais curta, sem cortar casas) até o
 * arredondamento final, meio-para-cima, em centavos.
 */
export function custoDoItem(
  mapa: Record<string, number> | null,
  produtoId: string | null | undefined,
  quantidade: string,
): number | null {
  if (!mapa || !produtoId || !Object.prototype.hasOwnProperty.call(mapa, produtoId)) return null;
  const unitario = Number(mapa[produtoId]);
  const q = Number(quantidade);
  if (!Number.isFinite(unitario) || unitario < 0 || !Number.isFinite(q) || q < 0) return null;
  const u = decimalExato(unitario);
  const qt = decimalExato(quantidade);
  if (!u || !qt) return null;
  const c = Number(centavosMeioParaCima(u.n * qt.n, u.casas + qt.casas));
  return Number.isSafeInteger(c) && c >= 0 ? c : null;
}

/** Número não negativo (o número JS pela forma decimal mais curta, ou o texto do banco) → inteiro + casas, sem perda. */
function decimalExato(v: number | string): { n: bigint; casas: number } | null {
  const s = (typeof v === 'number' ? String(v) : String(v ?? '')).trim();
  const m = /^\+?(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(s);
  if (!m || (!m[1] && !m[2])) return null;
  const fracao = m[2] ?? '';
  let digitos = (m[1] || '0') + fracao;
  let casas = fracao.length - Number(m[3] ?? 0);
  if (casas < 0) {
    digitos += '0'.repeat(-casas);
    casas = 0;
  }
  return { n: BigInt(digitos), casas };
}

/** Reais com `casas` casas (inteiro não negativo) → centavos, meio-para-cima. */
function centavosMeioParaCima(reais: bigint, casas: number): bigint {
  const dez = BigInt(10);
  if (casas <= 2) return reais * dez ** BigInt(2 - casas);
  const d = dez ** BigInt(casas - 2);
  return (reais * BigInt(2) + d) / (d * BigInt(2));
}

/**
 * Campos a mais do contrato do RegemCast (docs/integracao-regemcast.md), lidos na hora:
 *  • `tipo`: entrega | retirada (pedido) · mesa | balcao (comanda — o totem direto é balcão);
 *  • `bairro` e `cidade` da ENTREGA (retirada/balcão/mesa: `null`); "bairro" que é distância
 *    ("~3.2 km", frete por raio) sai `null`; sem cidade no pedido (o cardápio não grava), a cidade
 *    do cardápio da loja — a mesma regra da nota fiscal;
 *  • `taxa_entrega_centavos`: a taxa cobrada no pedido (comanda: 0).
 */
export function camposRegemcast(l: any) {
  const f = l.foto as FotoVenda;
  const doPedido = f.fonte === 'pedido_externo';
  const tipoPedido = String(l.x_tipo ?? '').toLowerCase();
  const tipo = doPedido
    ? tipoPedido === 'entrega' || tipoPedido === 'retirada'
      ? tipoPedido
      : null
    : f.canal === 'mesa'
      ? 'mesa'
      : 'balcao';
  const entrega = tipo === 'entrega';
  const taxa = Math.round(Number(l.x_taxa));
  return {
    unidade_id: (l.x_unidade_id as string | null) ?? null,
    unidade_nome: (l.x_unidade_nome as string | null) ?? null,
    tipo,
    bairro: entrega ? bairroOuNulo(l.x_bairro) : null,
    cidade: entrega ? (String(l.x_cidade ?? '').trim() || String(l.x_cidade_loja ?? '').trim() || null) : null,
    taxa_entrega_centavos: doPedido && Number.isFinite(taxa) && taxa > 0 ? taxa : 0,
  };
}
