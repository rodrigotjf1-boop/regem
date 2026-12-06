import { sql } from 'drizzle-orm';
import { pagoNoPixOnline } from '../../common/prazo-estorno-pix';
import { centavosDaLinha } from '../../common/total-da-venda';
import { type BaseDaDevolucao, descontoJaUsadoCent, lerDescontos, limitesDoPedido } from './devolucao-pix';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LEITURA da base da devolução parcial do Pix (mig 557; protótipo `mockups/regem-estorno-parcial-pix.html`, decisões EP-1 a
// EP-11): o que o pedido, a loja e o banco dizem ANTES de o atendente mostrar "Volta para você no Pix: R$ X" — e o MESMO que a
// equipe vê no diálogo dela. As regras ficam em `devolucao-pix.ts` (puras); aqui só se lê. Toda leitura de tabela que pode não
// existir (banco antigo, servidor da loja) cai no lado cuidadoso: sem ela, a devolução vai à equipe.

const linhas = (r: any): any[] => (r?.rows ?? r) as any[];

/** Lê a tabela que pode faltar (42P01/42703): sem ela, `padrao`. */
async function talvez<T>(f: () => Promise<T>, padrao: T): Promise<T> {
  try {
    return await f();
  } catch (e: any) {
    if (e?.code === '42P01' || e?.code === '42703') return padrao;
    throw e;
  }
}

/** O pedido como a leitura precisa (as colunas de `pedido_externo`, em camelCase como o Drizzle devolve). */
export type PedidoDaDevolucao = {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  canal: string;
  status: string;
  tipo: string | null;
  pago: boolean | null;
  statusPagamento: string | null;
  gatewayProvider: string | null;
  gatewayPaymentId: string | null;
  comandaId: string | null;
  cupom: string | null;
  descontos: unknown;
  /** A encomenda com sinal fica fora (`pagoNoPixOnline` — o sinal tem o estorno dele). */
  sinalStatus?: string | null;
};

/** "O atendente devolve no Pix o item tirado de pedido pago" (`robo_config.devolve_item_pix`; nasce desligado — EP-10). */
export async function devolveItemNoPix(db: any, tenantId: string): Promise<boolean> {
  return talvez(async () => {
    const [l] = linhas(await db.execute(sql`select devolve_item_pix from robo_config where tenant_id = ${tenantId}::uuid`));
    return l?.devolve_item_pix === true;
  }, false);
}

/** Os itens da venda agora, em centavos (a regra única do total — `centavosDaLinha`). */
export async function itensDaVendaCent(db: any, tenantId: string, comandaId: string | null): Promise<number> {
  if (!comandaId) return 0;
  const r = linhas(
    await db.execute(sql`select preco_unitario, quantidade from comanda_item where tenant_id = ${tenantId}::uuid and comanda_id = ${comandaId}::uuid`),
  );
  return r.reduce((s: number, i: any) => s + centavosDaLinha(i.preco_unitario, i.quantidade), 0);
}

/**
 * O desconto do cupom que ainda NÃO ficou com a loja: o cupom do pedido menos a parte dele nas devoluções já aplicadas (gravada
 * em `pedido_alteracao.depois.devolucaoPix.desconto`, que sincroniza nos dois sentidos — o servidor da loja lê o mesmo).
 */
export async function descontoRestanteCent(db: any, tenantId: string, pedidoId: string, descontos: unknown): Promise<number> {
  const r = linhas(
    await db.execute(sql`
      select depois from pedido_alteracao
       where tenant_id = ${tenantId}::uuid and pedido_id = ${pedidoId}::uuid and situacao = 'aplicada'`),
  );
  return Math.max(0, lerDescontos(descontos).cupomCent - descontoJaUsadoCent(r.map((x: any) => x.depois)));
}

/** O pedido tem um Pix de item novo (mig 373) que não morreu: o dinheiro está em dois pagamentos (EP-6 — a equipe). */
export async function temAdicionalPix(db: any, tenantId: string, pedidoId: string): Promise<boolean> {
  return talvez(async () => {
    const r = linhas(
      await db.execute(sql`
        select 1 from pedido_adicional_pix
         where tenant_id = ${tenantId}::uuid and pedido_id = ${pedidoId}::uuid and situacao not in ('expirado', 'estornado', 'falhou')
         limit 1`),
    );
    return r.length > 0;
  }, false);
}

/**
 * A base da devolução de um pedido. `temNota` e `lojaSemVersao` vêm de quem chama (a regra da nota é a do `DeliveryService`, a
 * versão do servidor da loja é a de `quemAplicaAlteracao`). `ligado` vem do ajuste — a equipe (EP-9) passa `true`.
 */
export async function lerBaseDaDevolucao(
  db: any,
  ped: PedidoDaDevolucao,
  o: { ligado: boolean; temNota: boolean; lojaSemVersao: boolean },
): Promise<BaseDaDevolucao> {
  const descontos = lerDescontos(ped.descontos);
  const [itensCent, restante, comAdicionalPix, config, areas, cupomMinimo] = await Promise.all([
    itensDaVendaCent(db, ped.tenantId, ped.comandaId),
    descontoRestanteCent(db, ped.tenantId, ped.id, ped.descontos),
    temAdicionalPix(db, ped.tenantId, ped.id),
    talvez(async () => {
      const [c] = linhas(
        await db.execute(sql`
          select pedido_minimo, frete_gratis_acima, area_modo from cardapio_config
           where tenant_id = ${ped.tenantId}::uuid and (unidade_id = ${ped.unidadeId}::uuid or unidade_id is null)
           order by unidade_id nulls last
           limit 1`),
      );
      return c ?? null;
    }, null as any),
    talvez(
      async () =>
        linhas(
          await db.execute(sql`
            select pedido_minimo, frete_gratis_acima from cardapio_area_entrega
             where tenant_id = ${ped.tenantId}::uuid and (unidade_id = ${ped.unidadeId}::uuid or unidade_id is null) and ativo`),
        ),
      [] as any[],
    ),
    ped.cupom && String(ped.cupom).trim()
      ? talvez(async () => {
          const [c] = linhas(
            await db.execute(sql`
              select minimo from cupom
               where tenant_id = ${ped.tenantId}::uuid and upper(codigo) = upper(${String(ped.cupom).trim()})
                 and (unidade_id = ${ped.unidadeId}::uuid or unidade_id is null)
               order by unidade_id nulls last
               limit 1`),
          );
          return c?.minimo != null ? Number(c.minimo) : null;
        }, null as number | null)
      : Promise.resolve(null as number | null),
  ]);
  const limites = limitesDoPedido({
    tipo: String(ped.tipo ?? ''),
    descontos,
    cupomMinimo,
    areaModo: config?.area_modo ?? null,
    pedidoMinimo: config?.pedido_minimo != null ? Number(config.pedido_minimo) : null,
    freteGratisAcima: config?.frete_gratis_acima != null ? Number(config.frete_gratis_acima) : null,
    areas: areas.map((a: any) => ({
      pedidoMinimo: a.pedido_minimo != null ? Number(a.pedido_minimo) : null,
      freteGratisAcima: a.frete_gratis_acima != null ? Number(a.frete_gratis_acima) : null,
    })),
  });
  return {
    ligado: o.ligado,
    pagoNoPix: pagoNoPixOnline(ped),
    provedor: ped.gatewayProvider ?? null,
    canal: String(ped.canal ?? '').toLowerCase(),
    status: String(ped.status ?? ''),
    comNota: o.temNota,
    comAdicionalPix,
    lojaSemVersao: o.lojaSemVersao,
    descontos,
    descontoRestanteCent: restante,
    itensCent,
    limites,
  };
}
