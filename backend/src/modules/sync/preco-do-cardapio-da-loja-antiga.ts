import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O PREÇO DO CARDÁPIO DIGITAL DA VARIAÇÃO que o servidor da loja ainda sem a mig 609 recria (achado 2 da revisão de 22/12/2026).
 *
 * O servidor da loja de versão anterior à 609 (a 1.30.22, até o `.zip`) não tem a coluna `produto_variacao.preco_cardapio`, e a
 * edição de um produto com variações pelo PC da loja APAGA e RECRIA as variações (o `trocarVariacoes` antigo): a de hoje sobe
 * apagada e a nova sobe com outro id e sem a coluna. Aqui na nuvem a nova entraria com o preço do cardápio NULO — o cardápio
 * digital e o atendente passariam a cobrar o preço do balcão dela, calados, e a reconciliação depois do `.zip` só copia à loja o
 * que está aqui (nada volta).
 *
 * A regra: a variação que ACABOU DE NASCER aqui por um envio SEM a chave `preco_cardapio` (a loja antiga) e ficou com ele nulo
 * herda o da variação do MESMO produto com o mesmo nome (sem diferença de maiúsculas e espaços) ou, sem par de nome, com o mesmo
 * código — a que ela substituiu: viva (a exclusão ainda não subiu) ou apagada até 10 minutos da criação dela (a mesma transação
 * da loja: `deleted_at` e `created_at` saem do relógio da loja). Entre várias, a do nome vence a do código e a mais nova vence
 * (desempate pelo id — V168). Só a linha nova: a que já existia aqui nunca é tocada (o preço que alguém tirou daqui fica tirado),
 * e a cópia de um produto inteiro feita na loja antiga não tem de quem herdar (nasce com o do balcão — P-3; RELEASES).
 *
 * Roda na MESMA transação do envio (marcada `regem.sync`: o carimbo não anda e não há eco). Devolve os ids que herdaram.
 */
export async function herdarPrecoDoCardapioDasVariacoes(tx: any, tenantId: string, idsNovos: readonly string[]): Promise<string[]> {
  if (!idsNovos.length) return [];
  const r: any = await tx.execute(sql`
    update produto_variacao n
       set preco_cardapio = h.preco_cardapio
      from (
        select distinct on (nv.id) nv.id, s.preco_cardapio
          from produto_variacao nv
          join produto_variacao s
            on s.tenant_id = nv.tenant_id
           and s.produto_id = nv.produto_id
           and s.id <> nv.id
           and s.preco_cardapio is not null
           and (s.deleted_at is null
                or s.deleted_at between nv.created_at - interval '10 minutes' and nv.created_at + interval '10 minutes')
           and (lower(btrim(s.nome)) = lower(btrim(nv.nome))
                or (nullif(btrim(nv.codigo), '') is not null and btrim(s.codigo) = btrim(nv.codigo)))
         where nv.tenant_id = ${tenantId}
           and nv.id = any(${`{${idsNovos.join(',')}}`}::uuid[])
           and nv.preco_cardapio is null
           and nv.deleted_at is null
         order by nv.id,
                  (lower(btrim(s.nome)) = lower(btrim(nv.nome))) desc,
                  coalesce(s.deleted_at, s.updated_at) desc,
                  s.id
      ) h
     where n.id = h.id
       and n.tenant_id = ${tenantId}
       and n.preco_cardapio is null
    returning n.id`);
  return ((r?.rows ?? r) as any[]).map((x) => String(x.id));
}
