import { Inject, Injectable } from '@nestjs/common';
import { sql, SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { sqlCanalDoKds } from '../../common/canal-do-kds';
import { proximoEfetivo } from '../../common/fluxo-kds';
import { correnteDosKds } from '../../common/vai-da-loja';
import type { IntegracaoCtxData } from './integracao-token.guard';
import { ConsultaComVersao, daLojaDoToken, responderComVersao } from './leitura-na-hora';
import { HORAS_DOS_ABERTOS, HORAS_DOS_CONCLUIDOS, montarProducao } from './producao-integracao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITURA DA FILA DE PRODUÇÃO pela API de integração (Farol — escopo `producao.ler`; contrato em
// docs/integracao-farol.md). Lida NA HORA: o retrato inteiro da janela, com a versão dele.
//
// A JANELA: os pedidos em produção (recebido ou em preparo) criados nas últimas 24 horas, e os
// concluídos (pronto ou entregue) ou cancelados nas últimas 2 horas. É a fila que a cozinha vê
// (`destino_tipo = 'kds'`), sem o histórico.
//
// ESCALA: seis consultas, QUALQUER que seja o número de pedidos — os pedidos, os itens, as escolhas,
// os KDS da loja e a corrente deles (o cadastro e a rota). O recorte no tempo usa `updated_at` (índice
// `idx_sync_producao_pedido`): o pedido que entra na janela foi criado ou mudou de etapa dentro
// dela, então a leitura nunca percorre o histórico da empresa.
//
// LOJA: vem do token (`daLojaDoToken`). Na nuvem, a fila da loja que tem servidor próprio é a que
// o sincronismo trouxe: chega com até um minuto de atraso.
//
// SEM CLIENTE E SEM DINHEIRO: nenhuma consulta daqui toca a `comanda` (onde estão o cliente, o CPF,
// a mesa e o total) nem seleciona `preco_unitario` ou `preco_delta` (ERR-166).

@Injectable()
export class ProducaoIntegracaoService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private async rows(q: SQL, executor: { execute: (q: SQL) => Promise<unknown> } = this.db): Promise<any[]> {
    const r: any = await executor.execute(q);
    return r?.rows ?? r ?? [];
  }

  /**
   * `GET /integracao/producao`: a fila da cozinha da loja do token.
   *
   * UM RETRATO SÓ (INT-R1-33, auditoria de Integrações, 28/11/2026): as leituras rodam numa transação de leitura
   * REPEATABLE READ — o mesmo instantâneo do banco e o mesmo `now()` (o da transação) para a janela. Antes eram comandos
   * soltos: o pedido entrava na 1ª leitura e, se a janela de 24 h passasse (ou ele mudasse) antes da 2ª, o Farol
   * recebia o cabeçalho sem nenhum item.
   */
  async producao(ctx: IntegracaoCtxData, q: ConsultaComVersao = {}) {
    return this.db.transaction((tx) => this.lerProducao(ctx, q, tx), { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  private async lerProducao(ctx: IntegracaoCtxData, q: ConsultaComVersao, tx: { execute: (q: SQL) => Promise<unknown> }) {
    const tenant = sql`${ctx.tenantId}::uuid`;
    // O pedido que está na janela. `updated_at` primeiro: é o que o índice alcança, e nenhum pedido
    // da janela tem `updated_at` mais velho do que o começo dela.
    const naJanela = sql`
          pp.tenant_id = ${tenant}
      and pp.updated_at > now() - make_interval(hours => ${HORAS_DOS_ABERTOS})
      and pp.destino_tipo = 'kds'
      and ${daLojaDoToken(sql`pp.unidade_id`, ctx)}
      and (   (pp.status in ('recebido', 'preparo')
               and pp.criado_em > now() - make_interval(hours => ${HORAS_DOS_ABERTOS}))
           or (pp.status in ('pronto', 'entregue', 'cancelado')
               and coalesce(greatest(pp.pronto_em, pp.entregue_em, pp.cancelado_em), pp.updated_at)
                   > now() - make_interval(hours => ${HORAS_DOS_CONCLUIDOS})))`;

    const pedidos = await this.rows(sql`
      select pp.id::text as id, pp.numero, pp.origem, pp.plataforma, pp.consumo, pp.status,
             pp.setor_id::text as setor_id, pp.tempo_preparo_min, (pp.obs = 'ALTERADO') as alterado,
             pp.criado_em, pp.iniciado_em, pp.pronto_em, pp.entregue_em, pp.cancelado_em,
             pp.destino_equipamento_id::text as kds_id, pp.estacoes
        from producao_pedido pp
       where ${naJanela}
       order by pp.criado_em, pp.id`, tx);

    // O item da fila guarda só o texto; o produto, a variação e a ficha estão no item da venda. A
    // variação é lida mesmo se o produto foi salvo de novo depois (a linha antiga fica, apagada).
    const itens = await this.rows(sql`
      select i.id::text as id, i.pedido_id::text as pedido_id, i.descricao, i.quantidade::float8 as quantidade,
             i.complementos_texto, i.observacao, i.status,
             ci.id::text as comanda_item_id, ci.produto_id::text as produto_id, ci.ficha_id::text as ficha_id,
             ci.variacao_id::text as variacao_id, v.nome as variacao_nome, v.codigo as variacao_codigo,
             v.fator_ficha::float8 as variacao_fator
        from producao_pedido_item i
        join producao_pedido pp on pp.id = i.pedido_id and pp.tenant_id = i.tenant_id
        left join comanda_item ci on ci.id = i.comanda_item_id and ci.tenant_id = i.tenant_id
        left join produto_variacao v on v.id = ci.variacao_id and v.tenant_id = ci.tenant_id
       where i.tenant_id = ${tenant} and ${naJanela}
       order by i.pedido_id, ci.created_at nulls last, i.id`, tx);

    // As escolhas de cada item, como ficaram gravadas na venda: o que acrescentaram (insumo, ficha
    // ou produto) e o ingrediente que tiraram. O id fixo da opção vem da opção do produto de onde
    // a escolha saiu — lida mesmo se o produto foi salvo de novo depois.
    const escolhas = await this.rows(sql`
      select c.comanda_item_id::text as comanda_item_id, c.tipo, c.nome, c.quantidade::float8 as quantidade,
             c.item_id::text as item_id, c.produto_ref_id::text as produto_ref_id,
             co.origem_opcao_id::text as opcao_id, op.tipo as origem_tipo, op.ficha_id::text as origem_ficha_id,
             ie.nome as item_nome, ie.unidade_medida as item_unidade,
             (c.ficha_ingrediente_id is not null) as tem_retira,
             fi.item_id::text as retira_item_id, fi.sub_ficha_id::text as retira_sub_ficha_id,
             fi.insumo_nome as retira_nome
        from comanda_item_complemento c
        left join complemento_opcao co on co.id = c.opcao_id and co.tenant_id = c.tenant_id
        left join opcao op on op.id = co.origem_opcao_id and op.tenant_id = co.tenant_id
        left join item_estoque ie on ie.id = c.item_id and ie.tenant_id = c.tenant_id
        left join ficha_ingrediente fi on fi.id = c.ficha_ingrediente_id and fi.tenant_id = c.tenant_id
       where c.tenant_id = ${tenant}
         and c.comanda_item_id in (
           select i.comanda_item_id
             from producao_pedido_item i
             join producao_pedido pp on pp.id = i.pedido_id and pp.tenant_id = i.tenant_id
            where i.tenant_id = ${tenant} and i.comanda_item_id is not null and ${naJanela})
       order by c.comanda_item_id, c.created_at, c.id`, tx);

    // Os KDS por onde os pedidos passam (os de produção e os de despacho), com o nome que a loja deu: é por ele que quem
    // confere pela câmera diz qual KDS é o da bancada filmada. O desligado vem também — um pedido da janela pode ter passado
    // por ele —, dito como `ativo: false`. O canal é o da tela dele (o mesmo que decide para onde o pedido vai).
    const kds = await this.rows(sql`
      select e.id::text as id, e.nome, (e.ativo and e.revogado_em is null) as ativo,
             ${sqlCanalDoKds(sql`e.id`, sql`e.tenant_id`)} as canal
        from equipamento e
       where e.tenant_id = ${tenant}
         and e.tipo = 'kds'
         and coalesce(e.escopo, 'producao') in ('producao', 'despacho')
         and ${daLojaDoToken(sql`e.unidade_id`, ctx)}
       order by e.nome, e.id`, tx);

    // Para onde cada um manda o pedido pronto NESTA loja: a corrente de verdade, a mesma do "Pronto" do KDS (V74) — pula o
    // desligado no meio e segue o ajuste da filial no KDS da rede.
    const corrente = await correnteDosKds(tx, ctx.tenantId, ctx.unidadeId ?? null);
    for (const k of kds) k.vai_para = proximoEfetivo(corrente, k.id, ctx.unidadeId ?? null);

    return responderComVersao(montarProducao(ctx.unidadeId, { kds, pedidos, itens, escolhas }), q);
  }
}
