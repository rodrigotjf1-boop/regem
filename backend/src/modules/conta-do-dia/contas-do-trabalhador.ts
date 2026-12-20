import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import type { LinkVivo } from '../convocacao/link-do-trabalhador';
import { diaCurto } from '../convocacao/textos';
import { dataDe, iso, linhas } from './conta-lida';
import { itemNaPagina, type SituacaoDaConta } from './textos-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "SUAS CONTAS" (frente 3 da contratação, fase 8; protótipo A:282–285): a lista que a página do trabalhador mostra, junto das
// convocações e dos turnos oferecidos (`convocacao/trabalhador-publico.service.ts`). Só as contas da PESSOA do link, da empresa e,
// com loja no link, só dela (V79), depois que o ponto foi lido.

/** Os dias que a página mostra e quantas contas [proposta]. */
const DIAS_NA_PAGINA = 60;
const CONTAS_NA_PAGINA = 20;
/** As contas da pessoa do link que já passaram do ponto, para a lista "Suas contas". */
export async function contasDoTrabalhador(db: any, link: LinkVivo, hoje: string) {
  const r = linhas(
    await db.execute(sql`
      select cd.convocacao_id::text as id, cd.tipo, cd.situacao, to_char(cd.data, 'YYYY-MM-DD') as data, cd.liquido_centavos,
             cd.multa_centavos, u.timezone as fuso, ${iso('l.pago_em')} as pago_em
        from conta_do_dia cd
        join unidade u on u.id = cd.unidade_id and u.tenant_id = cd.tenant_id
        left join lateral (
          select x.pago_em from conta_do_dia_lancamento x where x.conta_id = cd.id order by x.lancado_em desc, x.id desc limit 1) l on true
       where cd.tenant_id = ${link.tenantId}::uuid and cd.colaborador_id = ${link.colaboradorId}::uuid
         ${link.unidadeId ? sql`and cd.unidade_id = ${link.unidadeId}::uuid` : sql``}
         and cd.situacao <> 'esperando_ponto' and cd.data >= ${somarDias(hoje, -DIAS_NA_PAGINA)}::date
       order by cd.data desc, cd.id
       limit ${CONTAS_NA_PAGINA}`),
  );
  return r.map((x) => ({
    id: String(x.id),
    data: String(x.data),
    dia: diaCurto(String(x.data)),
    situacao: naPagina(x.situacao),
    texto: itemNaPagina({
      tipo: x.tipo,
      situacao: x.situacao as SituacaoDaConta,
      data: String(x.data),
      liquidoCentavos: x.liquido_centavos ?? null,
      multaCentavos: x.multa_centavos ?? null,
      pagoEm: dataDe(x.pago_em),
      fuso: x.fuso ? String(x.fuso) : null,
    }),
  }));
}

/** A situação como a pessoa vê: só "conferindo", "paga" e "confirmada" (o que falta no ponto é com a loja). */
export function naPagina(s: SituacaoDaConta): 'conferindo' | 'paga' | 'confirmada' {
  return s === 'paga' ? 'paga' : s === 'recibo_confirmado' ? 'confirmada' : 'conferindo';
}
