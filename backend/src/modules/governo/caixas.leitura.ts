import { sql } from 'drizzle-orm';
import { CAIXAS, contaDaCaixa, type Caixa, type ContaDaCaixa, type QuemOlha, type ResultadoDaOlhada } from './caixas.regras';
import type { ItemDoRelatorio } from './dto/governo.dto';
import { empresaEContador, lerAdvogado, linhas, type Advogado, type Contador, type Executor } from './governo.comum';
import { lerAjustes, quemOlhaDe, type Ajustes } from './governo-ajustes.service';

// AS CAIXAS COMO ESTÃO AGORA: a última olhada de cada uma, a conta do pior caso e a última lista do Banco Central. A tela, as gravações e
// o Mister leem por aqui. Só leitura, e só do que a pessoa disse: nenhuma mensagem do governo está guardada em lugar nenhum.

/**
 * A empresa deu a procuração eletrônica, e o Regem sabe quando chega mensagem na Receita? Nesta fase nunca: a consulta oficial é a da
 * agenda de impostos (CG-8), e vem depois.
 */
export const PROCURACAO = false;

export type Ultima = { dia: string; resultado: ResultadoDaOlhada; prazo: string | null; quem: QuemOlha; nome: string | null };
export type CaixaDeAgora = { caixa: Caixa; quem: QuemOlha; ultima: Ultima | null; conta: ContaDaCaixa };
export type Pessoas = { empresa: string; contador: Contador | null; advogado: Advogado | null };

export const pessoasDaEmpresa = async (ex: Executor, tenantId: string): Promise<Pessoas> => ({
  ...(await empresaEContador(ex, tenantId)),
  advogado: await lerAdvogado(ex, tenantId),
});

/** `null` = o presidente, ou o cadastro ainda não tem o nome. */
export function nomeDeQuemOlha(quem: QuemOlha, p: Pick<Pessoas, 'contador' | 'advogado'>): string | null {
  if (quem === 'presidente') return null;
  return (quem === 'contador' ? p.contador?.nome : p.advogado?.escritorio) ?? null;
}

export async function carregarCaixas(ex: Executor, tenantId: string, hoje: string): Promise<{ caixas: CaixaDeAgora[]; ajustes: Ajustes }> {
  const { valores: ajustes } = await lerAjustes(ex, tenantId);
  const gravadas = new Map(
    linhas(await ex.execute(sql`
      select distinct on (caixa) caixa, olhada_em::text as dia, resultado, prazo::text as prazo, quem,
             case when quem = 'presidente' then por_nome else quem_nome end as nome,
             (max(olhada_em) filter (where resultado in ('nada', 'abri')) over (partition by caixa))::text as "limpaAntes"
        from governo_caixa_olhada where tenant_id = ${tenantId}::uuid order by caixa, ordem desc`)).map((l) => [l.caixa as Caixa, l]),
  );
  const caixas = CAIXAS.map((caixa): CaixaDeAgora => {
    const l = gravadas.get(caixa);
    const ultima: Ultima | null = l ? { dia: l.dia, resultado: l.resultado, prazo: l.prazo ?? null, quem: l.quem, nome: l.nome ?? null } : null;
    const conta = contaDaCaixa(caixa, { ultima, limpaAntes: l?.limpaAntes ?? null, bcMeses: ajustes.bcMeses, procuracao: PROCURACAO }, hoje);
    return { caixa, quem: quemOlhaDe(ajustes, caixa), ultima, conta };
  });
  return { caixas, ajustes };
}

/** A última lista que alguém anotou do relatório do Banco Central (CG-11). `dia` nulo = nunca houve lista; vazia = "não há nenhuma". */
export async function ultimaListaDoBc(ex: Executor, tenantId: string): Promise<{ dia: string | null; itens: ItemDoRelatorio[] }> {
  const r = linhas(await ex.execute(sql`
    select o.olhada_em::text as dia, i.especie, i.banco, i.tipo, i.desde::text as desde, i.conhecida
      from (select id, olhada_em from governo_caixa_olhada
             where tenant_id = ${tenantId}::uuid and caixa = 'banco_central' and com_lista order by ordem desc limit 1) o
      left join governo_bc_item i on i.olhada_id = o.id and i.tenant_id = ${tenantId}::uuid
     order by i.posicao`));
  return {
    dia: (r[0]?.dia ?? null) as string | null,
    itens: r
      .filter((l) => l.especie)
      .map((l) => ({ especie: l.especie, banco: String(l.banco), tipo: String(l.tipo), desde: l.desde ?? null, conhecida: !!l.conhecida })),
  };
}
