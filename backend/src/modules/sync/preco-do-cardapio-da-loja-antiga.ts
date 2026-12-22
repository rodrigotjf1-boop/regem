import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Teto de elos da cadeia (a mesma variação salva N vezes no PC da loja sem internet): passou disso, a nova fica como chegou. */
export const ELOS_DA_CADEIA = 50;

/**
 * O PREÇO DO CARDÁPIO DIGITAL DA VARIAÇÃO que o servidor da loja ainda sem a mig 609 recria (achado 2 da revisão de 22/12/2026;
 * os achados 1 a 3 da 2ª revisão).
 *
 * O servidor da loja de versão anterior à 609 (a 1.30.22, até o `.zip`) não tem a coluna `produto_variacao.preco_cardapio`, e a
 * edição de um produto com variações pelo PC da loja APAGA e RECRIA as variações (o `trocarVariacoes` antigo): a de hoje sobe
 * apagada e a nova sobe com outro id e sem a coluna. Aqui na nuvem a nova entraria com o preço do cardápio NULO — o cardápio
 * digital e o atendente passariam a cobrar o preço do balcão dela, calados, e a reconciliação depois do `.zip` só copia à loja o
 * que está aqui (nada volta).
 *
 * A regra, para cada variação que ACABOU DE NASCER aqui por um envio SEM a chave `preco_cardapio` (a loja antiga) — viva ou que
 * já chega apagada (a do meio, quando a loja salvou duas vezes sem internet):
 *  1. PRIMEIRO acha a ANTECESSORA IMEDIATA — a variação do MESMO produto que ela substituiu, pelo mesmo nome (sem diferença de
 *     maiúsculas e espaços) ou pelo mesmo código: viva (a exclusão ainda não subiu) ou apagada até 10 minutos da criação DELA
 *     (cada elo medido por si: o `deleted_at` da antecessora × o `created_at` da sucessora — os dois do relógio da loja na mesma
 *     transação). Entre várias, vence a do mesmo código, depois a dos mesmos atributos (a grade tamanho × cor), depois a do mesmo
 *     nome — o nome sozinho nunca desempata duas de mesmo nome —, depois a viva, a apagada mais recente e o id (V168). As irmãs
 *     criadas junto com ela nunca são antecessoras; outra nova DESTE envio só é, se nasceu antes (a cadeia).
 *  2. DEPOIS decide: herda o preço do cardápio da antecessora como ele está. Se a antecessora está em branco, a nova fica em
 *     branco — o preço que alguém tirou daqui fica tirado, nunca volta um mais antigo. Se a antecessora é outra nova deste envio,
 *     segue a cadeia até a primeira que não é (a do meio herda também), até `ELOS_DA_CADEIA` elos.
 * Só a linha nova: a que já existia aqui nunca é tocada, e a cópia de um produto inteiro feita na loja antiga não tem de quem
 * herdar (nasce com o do balcão — P-3; RELEASES).
 *
 * Uma instrução só, set-based para o lote inteiro (V39): a antecessora de cada nova por `distinct on`, a cadeia por CTE recursiva.
 * Roda na MESMA transação do envio (marcada `regem.sync`: o carimbo não anda e não há eco). Devolve os ids que herdaram.
 */
export async function herdarPrecoDoCardapioDasVariacoes(tx: any, tenantId: string, idsNovos: readonly string[]): Promise<string[]> {
  if (!idsNovos.length) return [];
  const r: any = await tx.execute(sql`
    with recursive
    novas as (
      select id, produto_id, nome, codigo, atributos, created_at
        from produto_variacao
       where tenant_id = ${tenantId}
         and id = any(${`{${idsNovos.join(',')}}`}::uuid[])
         and preco_cardapio is null
    ),
    antecessora as (
      select distinct on (nv.id)
             nv.id,
             s.id as anterior,
             s.preco_cardapio,
             exists (select 1 from novas x where x.id = s.id) as anterior_nova
        from novas nv
        join produto_variacao s
          on s.tenant_id = ${tenantId}
         and s.produto_id = nv.produto_id
         and s.id <> nv.id
         and (s.deleted_at is null
              or s.deleted_at between nv.created_at - interval '10 minutes' and nv.created_at + interval '10 minutes')
         and (lower(btrim(s.nome)) = lower(btrim(nv.nome))
              or (nullif(btrim(nv.codigo), '') is not null and btrim(s.codigo) = btrim(nv.codigo)))
         and (not exists (select 1 from novas x where x.id = s.id) or s.created_at < nv.created_at)
       order by nv.id,
                -- coalesce: o código em branco de um lado dá nulo, e o nulo viria PRIMEIRO no "desc"
                coalesce(nullif(btrim(nv.codigo), '') is not null and btrim(s.codigo) = btrim(nv.codigo), false) desc,
                coalesce(s.atributos = nv.atributos, false) desc,
                (lower(btrim(s.nome)) = lower(btrim(nv.nome))) desc,
                (s.deleted_at is null) desc,
                s.deleted_at desc nulls last,
                s.created_at desc,
                s.id
    ),
    cadeia (id, anterior, preco_cardapio, anterior_nova, elos) as (
      select id, anterior, preco_cardapio, anterior_nova, 1 from antecessora
      union all
      select c.id, a.anterior, a.preco_cardapio, a.anterior_nova, c.elos + 1
        from cadeia c
        join antecessora a on a.id = c.anterior
       where c.anterior_nova
         and c.elos < ${ELOS_DA_CADEIA}
    )
    update produto_variacao n
       set preco_cardapio = c.preco_cardapio
      from cadeia c
     where n.id = c.id
       and n.tenant_id = ${tenantId}
       and n.preco_cardapio is null
       and not c.anterior_nova
       and c.preco_cardapio is not null
    returning n.id`);
  return ((r?.rows ?? r) as any[]).map((x) => String(x.id));
}
