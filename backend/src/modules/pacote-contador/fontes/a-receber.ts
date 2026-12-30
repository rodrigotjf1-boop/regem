// VENDIDO E NÃO RECEBIDO: as vendas por forma (as de Relatórios › Vendas) que podiam estar a caminho no último dia do mês, o prazo combinado de
// cada forma, os repasses que o iFood e a 99 informaram e o Pix transferido que o presidente conferiu e não achou na conta. Quem diz se cada
// venda já tinha caído é `pacote.a-receber.ts`.
import { sql } from 'drizzle-orm';
import { noFuso, noPeriodoAte } from '../../../common/fuso-sql';
import { paraCentavos } from '../../../util/dinheiro';
import { lerTaxasCombinadas } from '../../conciliacao/conciliacao.fontes';
import { conciliacaoDisponivel } from '../../conciliacao/conciliacao.regras';
import { aReceber, type PixQueNaoCaiu, type RepasseInformado } from '../pacote.a-receber';
import type { FatosAReceber } from '../pacote.fatos';
import { somarDias, ultimoDiaDoMes } from '../pacote.prazos';
import { ligada, linhas, lojaDe, naoLigada, texto, type Executor, type Lida, type Recorte } from './comum';
import { lerRecebido } from './vendas';

/** O repasse de uma semana cai em até 9 dias; a folga cobre a quinzena do vale e os dias sem banco. */
const [PRAZO_DO_REPASSE, FOLGA] = [14, 20];

export async function lerAReceber(ex: Executor, r: Recorte): Promise<Lida<FatosAReceber>> {
  if (!conciliacaoDisponivel()) return naoLigada('O prazo de cada forma de pagamento vem da conciliação, que ainda não está ligada', null);
  const ultimoDia = ultimoDiaDoMes(r.mes);
  const taxas = await lerTaxasCombinadas(ex, r.tenantId);
  const de = somarDias(ultimoDia, -(Math.max(PRAZO_DO_REPASSE, ...taxas.map((t) => t.prazoDias)) + FOLGA));
  const vendido = await lerRecebido(ex, r, (coluna) => noPeriodoAte(coluna, `${de} 00:00:00`, `${somarDias(ultimoDia, 1)} 00:00:00`));
  const repasses = linhas(await ex.execute(sql`
    select x.* from (
      select case canal when '99' then '99food' else canal end as canal, unidade_id::text as loja, periodo_de::text as de, periodo_ate::text as ate, previsto_em::text as cai
        from conciliacao_informado where tenant_id = ${r.tenantId}::uuid and canal in ('ifood', '99')
      union all
      select '99food', unidade_id::text, periodo_de::text, periodo_ate::text, saque_em::text from repasse_99_semana where tenant_id = ${r.tenantId}::uuid) x
     where x.de is not null and x.ate >= ${de} and x.de <= ${ultimoDia}
     order by x.canal, x.de, x.loja, x.cai`)).map((x): RepasseInformado => ({
    canal: x.canal, lojaId: texto(x.loja), de: String(x.de), ate: String(x.ate), cai: texto(x.cai),
  }));
  // O que não caiu não tem prazo para cair: fica a receber até alguém resolver. Conta o ano da venda, e o que já foi devolvido ou cancelado sai.
  const naoCairam = linhas(await ex.execute(sql`
    select l.unidade_id::text as loja, ${noFuso('l.created_at')}::date::text as dia, sum(l.valor) as total
      from lancamento_caixa l join pix_transferido_resposta d on d.lancamento_id = l.id and d.tenant_id = l.tenant_id
     where l.tenant_id = ${r.tenantId}::uuid and not d.caiu and l.conferencia is not null and l.tipo = 'entrada' and l.estorno_de is null
       and l.forma ~* '^pix[ _]transferido$'
       and ${noPeriodoAte('l.created_at', `${ultimoDia.slice(0, 4)}-01-01 00:00:00`, `${somarDias(ultimoDia, 1)} 00:00:00`)}
       and not exists (select 1 from lancamento_caixa e where e.tenant_id = l.tenant_id and e.comanda_id = l.comanda_id and e.estorno_de = l.id)
     group by 1, 2 order by 1, 2`)).map((x): PixQueNaoCaiu => ({ loja: lojaDe(r, texto(x.loja)), dia: String(x.dia), centavos: paraCentavos(x.total) }));
  return ligada(aReceber(vendido, { ultimoDia, taxas, repasses, naoCairam }));
}
