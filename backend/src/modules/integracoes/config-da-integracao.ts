import { and, eq, sql, type SQL } from 'drizzle-orm';
import { integracao } from '../../db/schema';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONFIGURAÇÃO de uma integração (`integracao.config`, jsonb) tem vários escritores ao mesmo tempo: o poller (cursor,
// ids vistos, token renovado), a tela da loja (ambiente, ajustes), a distribuição (o pedido de integração concluído no
// console) e os avisos do canal (o vínculo da loja). Quem grava o objeto INTEIRO a partir da cópia que leu no começo
// apaga o que os outros gravaram no meio — o fim de um ciclo de leitura devolvia o `refreshToken` velho do Cardápio Web
// e o "pendente" do pedido do Anota AI que a distribuição tinha acabado de concluir (V82, ERR-345, ERR-474, ERR-475).
//
// Aqui cada escritor grava SÓ as chaves dele, mesclando no banco (`config || parcial`), e pode tirar chaves (`config - k`).
// As colunas comuns (token, ativo, loja…) vão na MESMA gravação. Devolve o `config` como ficou, para atualizar a cópia de
// quem chamou; `null` quando a integração não existe mais.

type Colunas = Partial<Omit<typeof integracao.$inferInsert, 'id' | 'tenantId' | 'canal' | 'config' | 'createdAt' | 'updatedAt'>>;

export async function mesclarNoConfigDaIntegracao(
  db: any,
  integracaoId: string,
  parcial: Record<string, unknown>,
  opcoes: { tirar?: string[]; colunas?: Colunas } = {},
): Promise<Record<string, any> | null> {
  let base: SQL = sql`coalesce(${integracao.config}, '{}'::jsonb)`;
  for (const chave of opcoes.tirar ?? []) base = sql`(${base} - ${chave}::text)`;
  const [l] = await db
    .update(integracao)
    .set({ ...(opcoes.colunas ?? {}), config: sql`${base} || ${JSON.stringify(parcial)}::jsonb`, updatedAt: new Date() })
    .where(eq(integracao.id, integracaoId))
    .returning({ config: integracao.config });
  return l ? ((l.config as Record<string, any>) ?? {}) : null;
}

/**
 * A RESERVA por gravação CONDICIONAL (V151, INT-R2-08): mescla `parcial` (e tira `opcoes.tirar`) SÓ se a chave
 * `condicao.chave` do config ainda vale `condicao.esperado` — o valor que quem chama LEU (`null`/`undefined` = ausente).
 * Duas instâncias que leram o mesmo valor disputam a MESMA linha: o Postgres serializa as duas gravações e a segunda,
 * reavaliando o `where` sobre a linha já gravada pela primeira, não acha nada. "Ler e depois gravar" não é trava — a
 * comparação vai na própria gravação. Devolve o config como ficou, ou `null` quando outra gravação mudou a chave no meio
 * (ou a integração não existe mais): quem chama NÃO segue.
 *
 * `opcoes.exigir` (INT-R4-12, rodada 4): valores que o config TEM de ter AGORA, conferidos na mesma gravação — o ajuste da
 * loja que liga a rotina ("Avaliações do iFood na fila"). A loja que desligou a opção entre a leitura da lista e a reserva
 * não é reservada (antes a volta reservava, consultava o iFood e abria caso com a opção já desligada no banco).
 */
export async function reservarNoConfigDaIntegracao(
  db: any,
  integracaoId: string,
  condicao: { chave: string; esperado: unknown },
  parcial: Record<string, unknown>,
  opcoes: { tirar?: string[]; exigir?: Array<{ caminho: string[]; valor: unknown }> } = {},
): Promise<Record<string, any> | null> {
  let base: SQL = sql`coalesce(${integracao.config}, '{}'::jsonb)`;
  for (const chave of opcoes.tirar ?? []) base = sql`(${base} - ${chave}::text)`;
  const atual = sql`(${integracao.config} -> ${condicao.chave}::text)`;
  // Ausente = a chave não existe ou vale `null` no JSON (o `->` devolve o jsonb `null`, não o NULL do SQL).
  const igual: SQL =
    condicao.esperado === null || condicao.esperado === undefined
      ? sql`(${atual} is null or ${atual} = 'null'::jsonb)`
      : sql`${atual} = ${JSON.stringify(condicao.esperado)}::jsonb`;
  const exigidos: SQL[] = (opcoes.exigir ?? []).map((x) => {
    // O caminho vira o literal `{a,b}` do `#>`: só nomes simples (as chaves do config são nossas).
    if (!x.caminho.length || x.caminho.some((k) => !/^[A-Za-z0-9_]+$/.test(k))) throw new Error(`caminho inválido no config: ${x.caminho.join('.')}`);
    return sql`(${integracao.config} #> ${`{${x.caminho.join(',')}}`}::text[]) = ${JSON.stringify(x.valor)}::jsonb`;
  });
  const [l] = await db
    .update(integracao)
    .set({ config: sql`${base} || ${JSON.stringify(parcial)}::jsonb`, updatedAt: new Date() })
    .where(and(eq(integracao.id, integracaoId), igual, ...exigidos))
    .returning({ config: integracao.config });
  return l ? ((l.config as Record<string, any>) ?? {}) : null;
}
