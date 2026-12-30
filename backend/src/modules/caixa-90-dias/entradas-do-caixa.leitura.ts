import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { noPeriodoDeDias } from '../../common/fuso-sql';
import { sqlVendasPorForma } from '../../common/vendas-por-forma';
import { comandasQueContam } from '../../common/vendas-que-contam';
import type { DrizzleDB } from '../../db/drizzle.module';
import { paraCentavos } from '../../util/dinheiro';
import { lerDiasFechados } from '../compras-prontas/eventos-da-loja.leitura';
import { lerTaxasCombinadas, lerTrechos, lerVendasPorCanal, PAGO_NO_PIX } from '../conciliacao/conciliacao.fontes';
import { linhas, type Executor } from '../contas-a-pagar/contas.comum';
import { grupoDaForma } from '../delivery/acerto-entregador';
import type { CalendarioDaLojaService } from '../perfil-cliente/calendario-da-loja.service';
import { SEMANAS_DA_MEDIA } from './caixa.regras';
import { formasDaVenda, pesoDosDias, repassesDoExtrato, type App, type DasFormas, type DepositoDoApp, type DiaFraco, type PesoDoDia, type RepasseQueEntra, type VendaDaForma } from './entradas-do-caixa';

// O QUE ENTRA, LIDO DO BANCO (CX-3) — a venda pela conta dos relatórios (`vendas-que-contam` e `vendas-por-forma`: a cancelada não conta, e a
// gorjeta e a taxa do entregador ficam fora), o combinado de cada forma e o que o extrato mostrou dos aplicativos. Aqui só se lê: a conta é a
// de `entradas-do-caixa.ts`. Uma consulta depois da outra.

type Loja = { id: string; nome: string };

/** As vendas de cada dia por forma. O Pix do cardápio vem numa leitura só dele: é o pagamento que diz quem cobra, e não o nome da forma. */
async function lerVendas(ex: Executor, tenantId: string, de: string, ate: string): Promise<VendaDaForma[]> {
  const contam = comandasQueContam({ tenantId, unidade: null, periodo: (coluna) => noPeriodoDeDias(sql.raw(coluna), de, ate) });
  const peloPix = sql`exists (select 1 from pedido_externo pe where pe.tenant_id = c.tenant_id and pe.comanda_id = c.id and pe.deleted_at is null and ${PAGO_NO_PIX})`;
  const ler = async (qual: SQL, forma: (texto: unknown) => VendaDaForma['forma']): Promise<VendaDaForma[]> =>
    linhas(
      await ex.execute(
        sqlVendasPorForma(sql`from comanda c where c.tenant_id = ${tenantId}::uuid and c.fechada_em is not null and c.id in (select x.comanda_id from (${contam}) x) and ${qual}`, true),
      ),
    ).map((l) => ({ lojaId: l.loja ?? null, dia: l.dia, forma: forma(l.forma), centavos: paraCentavos(l.total) }));
  return [...(await ler(sql`not ${peloPix}`, grupoDaForma)), ...(await ler(peloPix, () => 'pix_cardapio'))];
}

/** O que cada aplicativo depositou, pelo que o banco escreveu ou pelo que a pessoa disse que era. O que ela disse vence. */
async function lerDepositos(ex: Executor, tenantId: string, de: string, ate: string): Promise<DepositoDoApp[]> {
  return linhas(
    await ex.execute(sql`
      select x.loja, x.app, x.dia, sum(x.centavos)::bigint as centavos
        from (
          select l.unidade_id::text as loja, l.data::text as dia, l.valor_centavos as centavos,
                 case coalesce(l.tipo, l.fonte) when 'venda_ifood' then 'ifood' when 'ifood' then 'ifood' when 'venda_99' then '99' when '99' then '99'
                      when 'venda_ifood_pago' then 'anota' when 'ifood_pago' then 'anota' end as app
            from banco_lancamento l
           where l.tenant_id = ${tenantId}::uuid and l.valor_centavos > 0 and l.data between ${de}::date and ${ate}::date
             and l.situacao not in ('esperado', 'nao_e_da_loja') and l.retificado_em is null
        ) x where x.app is not null group by 1, 2, 3`),
  ).map((l) => ({ lojaId: l.loja ?? null, app: l.app as App, dia: l.dia, centavos: Number(l.centavos) }));
}

/** O que cada aplicativo já disse que vai cair, e ainda não caiu. O que ele retém não cai. */
async function lerAnunciados(ex: Executor, tenantId: string, desde: string, ate: string): Promise<DepositoDoApp[]> {
  return linhas(
    await ex.execute(sql`
      select s.unidade_id::text as loja, '99' as app, s.saque_em::text as dia, s.valor_centavos as centavos
        from repasse_99_semana s
       where s.tenant_id = ${tenantId}::uuid and s.saque_em > ${desde}::date and s.saque_em <= ${ate}::date and s.lancamento_id is null
      union all
      select i.unidade_id::text, i.canal, i.previsto_em::text, i.valor_centavos - i.retido_centavos
        from conciliacao_informado i
       where i.tenant_id = ${tenantId}::uuid and i.canal in ('ifood', 'anota') and i.previsto_em > ${desde}::date and i.previsto_em <= ${ate}::date`),
  ).map((l) => ({ lojaId: l.loja ?? null, app: l.app as App, dia: l.dia, centavos: Number(l.centavos) }));
}

const APP_DA_VENDA: Record<string, App> = { ifood: 'ifood', '99food': '99', anotaai: 'anota' };
/** Para dizer o que ficou fora: quanto se vendeu no pagamento pelo aplicativo nas últimas 4 semanas. */
const DIAS_DO_QUE_FICOU_FORA = 28;

export type LidoDoQueEntra = DasFormas & {
  repasses: RepasseQueEntra[];
  peso: PesoDoDia;
  fracos: DiaFraco[];
  /** O que se vendeu pago no aplicativo, sem que se saiba quanto ele deposita: fica fora da conta. */
  appsDeFora: { app: App; centavos: number }[];
};

/** `desde`: o dia do saldo. O que o aplicativo anunciou para antes dele já está no saldo, ou não caiu. */
export async function lerOQueEntra(
  db: DrizzleDB, calendario: Pick<CalendarioDaLojaService, 'listarComEfeito'>, tenantId: string, o: { hoje: string; ate: string; desde: string; lojas: readonly Loja[] },
): Promise<LidoDoQueEntra> {
  const { hoje, ate, lojas } = o;
  const ontem = somarDias(hoje, -1);
  const comeco = somarDias(hoje, -7 * SEMANAS_DA_MEDIA);
  const taxas = await lerTaxasCombinadas(db, tenantId);
  // O vale da quinzena passada ainda pode estar por cair: o maior prazo, mais a quinzena e o dia de banco.
  const maisLonge = somarDias(hoje, -(Math.max(0, ...taxas.map((t) => t.prazoDias)) + 21));
  const vendas = await lerVendas(db, tenantId, maisLonge < comeco ? maisLonge : comeco, ontem);

  const fechados = new Map<string, ReadonlySet<string>>();
  const calendarios = new Map<string, Awaited<ReturnType<CalendarioDaLojaService['listarComEfeito']>>>();
  for (const { id } of lojas) {
    fechados.set(id, await lerDiasFechados(db, tenantId, { id }, hoje, ate));
    calendarios.set(id, await calendario.listarComEfeito(tenantId, id, hoje, ate));
  }
  const formas = formasDaVenda({ hoje, lojas, vendas, taxas, fechada: (lojaId, dia) => !!fechados.get(lojaId)?.has(dia) });

  const { repasses, comCostume } = repassesDoExtrato({
    hoje, lojas, creditos: await lerDepositos(db, tenantId, comeco, ontem), sabidos: await lerAnunciados(db, tenantId, o.desde, ate), trechos: await lerTrechos(db, tenantId),
  });
  const unica = lojas.length === 1 ? lojas[0].id : null;
  const deFora = new Map<App, number>();
  for (const v of await lerVendasPorCanal(db, tenantId, somarDias(hoje, -DIAS_DO_QUE_FICOU_FORA), ontem)) {
    const app = APP_DA_VENDA[v.plataforma];
    if (v.onlineCentavos && !comCostume.some((c) => c.app === app && c.lojaId === (v.unidadeId ?? unica))) deFora.set(app, (deFora.get(app) ?? 0) + v.onlineCentavos);
  }
  return { ...formas, repasses, ...pesoDosDias({ hoje, lojas, fechados, calendario: calendarios }), appsDeFora: [...deFora].map(([app, centavos]) => ({ app, centavos })) };
}
