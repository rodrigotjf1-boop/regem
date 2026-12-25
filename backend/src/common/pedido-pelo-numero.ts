import { sql, type SQL } from 'drizzle-orm';
import { sqlCanalDeOutraPlataforma } from './grupo-do-canal';

// O PEDIDO PELO NÚMERO QUE A PESSOA DISSE — uma regra só para o robô do WhatsApp, o chamado do atendente e o Mister.
//
// Regra do dono (22/12/2026): "priorizar a numeração do pedido do primeiro número; o pedido externo só procurando quando o
// cliente é do pedido externo; então, na ordem: pedido Regem procura o código, não achou vai para o pedido externo até
// encontrar o número do pedido do cliente". Antes cada busca fazia `display_id = n OR numero = n` numa consulta só e ficava
// com o mais recente: o "pedido 22" caía no pedido do Anota AI de código 22 em vez do pedido 22 do Regem.
//
// Duas etapas, com os MESMOS filtros do chamador (empresa, loja, janela de tempo, telefone, situação) — a 2ª só roda se a 1ª
// não achou nada:
//  1. A NUMERAÇÃO DO REGEM: o número do Regem (`numero`, o "#284" que o quadro mostra primeiro — todo pedido tem, de qualquer
//     canal) ou o código do pedido feito NO Regem (`display_id` do cardápio, do pedido manual e do totem: a senha que a página
//     do pedido, o resumo do atendente e o comprovante mostram ao cliente do Regem — `displayId ?? numero`). Desde 25/12/2026 o
//     código do cardápio e do pedido manual É o número (um só, pedido do dono de 24/12); os pedidos de antes têm outro.
//  2. O CÓDIGO DA OUTRA PLATAFORMA: o `display_id` do pedido do iFood, da 99, do Anota AI… (`sqlCanalDeOutraPlataforma`).
// A conversa que veio da PONTE do iFood ou da 99 não passa por aqui: a conversa é o pedido (`pedidoDaConversaDoChat`), e a
// ponte liga a mensagem pelo código da plataforma no canal da conversa (`ponte-chat.service`) — ali o cliente é do pedido
// externo e o código dele é o único que vale.

/** O número dito, nas formas que as duas etapas comparam. */
export interface NumeroProcurado {
  /** O número do Regem (`pedido_externo.numero`): o dito só com dígitos, sem zero à esquerda, até 9 (cabe no inteiro). */
  doRegem: number | null;
  /** As formas do código a comparar com `display_id`. */
  codigos: string[];
  /** Comparar o código sem diferença de caixa (`upper`) — o Mister lê "a12" como "A12". */
  semCaixa: boolean;
}

/**
 * As formas do número dito. `dito` já vem como o chamador o leu (o robô tira tudo que não é dígito; o Mister tira o "#" e
 * põe em maiúscula); `outrosCodigos` acrescenta formas do código (o Mister: "B12" e "12"). O número do Regem só sai de um dito
 * que é só número e não começa com zero: "0189" é o código do iFood, nunca o pedido 189 do dia.
 */
export function numeroProcurado(dito: string, opcoes: { outrosCodigos?: string[]; semCaixa?: boolean } = {}): NumeroProcurado {
  const t = String(dito ?? '').trim();
  const doRegem = /^[1-9]\d{0,8}$/.test(t) ? Number(t) : null;
  const codigos = [...new Set([t, ...(opcoes.outrosCodigos ?? [])].map((c) => String(c ?? '').trim()).filter(Boolean))];
  return { doRegem, codigos, semCaixa: opcoes.semCaixa === true };
}

/** As colunas do pedido na consulta do chamador (`pe.numero` ou `${pedidoExterno.numero}`). */
export interface ColunasDoPedido {
  numero: SQL;
  codigo: SQL;
  canal: SQL;
  criadoEm: SQL;
}

/**
 * O número do Regem RECOMEÇA todo dia (`reservarNumeroDoDia`): o "22" de dez dias atrás não é o pedido de que o cliente fala.
 * Ele só vale nos últimos 3 dias — a janela do chamado e da história do pedido; sem ela, o robô do WhatsApp (que não tem
 * janela) acharia um pedido antigo do mesmo cliente com aquele número no lugar do pedido de hoje. Vale também para o CÓDIGO
 * que é o próprio número (o cardápio e o pedido manual, desde 25/12/2026). A senha própria que o cardápio dava antes (o "252")
 * e o código da plataforma não recomeçam todo dia e seguem a janela do chamador.
 */
const JANELA_DO_NUMERO_DO_DIA = sql`interval '3 days'`;

function sqlDoCodigo(n: NumeroProcurado, codigo: SQL): SQL | null {
  if (!n.codigos.length) return null;
  if (n.semCaixa) return sql`upper(${codigo}) in (${sql.join(n.codigos.map((c) => sql`${c.toUpperCase()}`), sql`, `)})`;
  return sql`${codigo} in (${sql.join(n.codigos.map((c) => sql`${c}`), sql`, `)})`;
}

/** O número do dia do Regem (`numero`, a senha da loja — o "#284"/"D34" do quadro), nos últimos 3 dias. */
export function sqlNumeroDoDia(n: NumeroProcurado, c: ColunasDoPedido): SQL | null {
  return n.doRegem !== null ? sql`(${c.numero} = ${n.doRegem} and ${c.criadoEm} > now() - ${JANELA_DO_NUMERO_DO_DIA})` : null;
}

/**
 * O código do pedido feito NO Regem (`display_id` do cardápio, do pedido manual e do totem — o do resumo e da página). O código
 * que é o próprio número do dia recomeça com ele: tem a mesma janela de 3 dias (sem ela, o "22" de dez dias atrás do cliente
 * voltaria a ganhar do pedido de hoje, que a janela do `sqlNumeroDoDia` já resolvia).
 */
export function sqlCodigoDoRegem(n: NumeroProcurado, c: ColunasDoPedido): SQL | null {
  const doCodigo = sqlDoCodigo(n, c.codigo);
  if (!doCodigo) return null;
  const aindaVale = sql`(${c.codigo} is distinct from ${c.numero}::text or ${c.criadoEm} > now() - ${JANELA_DO_NUMERO_DO_DIA})`;
  return sql`(not ${sqlCanalDeOutraPlataforma(c.canal)} and ${doCodigo} and ${aindaVale})`;
}

/** 1ª etapa: o número do Regem de qualquer pedido, ou o código do pedido feito no Regem (cardápio, manual, totem). */
export function sqlNumeracaoDoRegem(n: NumeroProcurado, c: ColunasDoPedido): SQL | null {
  const partes = [sqlNumeroDoDia(n, c), sqlCodigoDoRegem(n, c)].filter((p): p is SQL => !!p);
  return partes.length ? sql`(${sql.join(partes, sql` or `)})` : null;
}

/** 2ª etapa: o código do pedido de outra plataforma (iFood, 99, Anota AI…). */
export function sqlCodigoDeOutraPlataforma(n: NumeroProcurado, c: ColunasDoPedido): SQL | null {
  const doCodigo = sqlDoCodigo(n, c.codigo);
  return doCodigo ? sql`(${sqlCanalDeOutraPlataforma(c.canal)} and ${doCodigo})` : null;
}

/**
 * Procura nas duas etapas, na ordem: `buscar` recebe a condição do número e roda a consulta do chamador INTEIRA (todos os
 * filtros dele — o telefone também, senão "nada casou" seria "nada de ninguém"); a 2ª etapa só roda se a 1ª não devolveu
 * linha. Devolve as linhas da etapa que achou (ou nenhuma) e qual foi.
 *
 * `codigoPrimeiro` — quem fala com o CLIENTE (o atendente, o robô do WhatsApp, o chamado dele): a 1ª etapa se parte em duas,
 * primeiro o código do pedido feito no Regem (o número que o resumo do atendente e a página do pedido mostram — o "Nº 98"),
 * depois o número do dia (a senha da loja, o "D34"). Regra do dono (22/12/2026, depois da primeira noite em produção): "o
 * ideal é o número do pedido que o atendente envia no resumo… não encontrando, fazer busca pelos números externos também".
 * Sem a divisão, o "98" do cliente casava também o pedido de senha 98 do mesmo cliente e ficava o mais recente. O Mister
 * (a equipe fala a senha do quadro) segue com as duas juntas.
 */
export async function procurarPeloNumero<T>(
  n: NumeroProcurado,
  colunas: ColunasDoPedido,
  buscar: (onde: SQL) => Promise<T[]>,
  opcoes: { codigoPrimeiro?: boolean } = {},
): Promise<{ etapa: 'regem' | 'outra_plataforma' | null; linhas: T[] }> {
  const etapas: ['regem' | 'outra_plataforma', SQL | null][] = opcoes.codigoPrimeiro
    ? [
        ['regem', sqlCodigoDoRegem(n, colunas)],
        ['regem', sqlNumeroDoDia(n, colunas)],
        ['outra_plataforma', sqlCodigoDeOutraPlataforma(n, colunas)],
      ]
    : [
        ['regem', sqlNumeracaoDoRegem(n, colunas)],
        ['outra_plataforma', sqlCodigoDeOutraPlataforma(n, colunas)],
      ];
  for (const [etapa, onde] of etapas) {
    if (!onde) continue;
    const linhas = await buscar(onde);
    if (linhas.length) return { etapa, linhas };
  }
  return { etapa: null, linhas: [] };
}

/** As colunas do pedido pelo apelido da tabela na consulta escrita à mão (`pe` → `pe.numero`, `pe.display_id`, `pe.canal`). */
export function colunasDoApelido(apelido: string): ColunasDoPedido {
  if (!/^[a-z_][a-z0-9_]*$/i.test(apelido)) throw new Error(`apelido inválido: ${apelido}`);
  return {
    numero: sql.raw(`${apelido}.numero`),
    codigo: sql.raw(`${apelido}.display_id`),
    canal: sql.raw(`${apelido}.canal`),
    criadoEm: sql.raw(`${apelido}.criado_em`),
  };
}

/** As colunas do pedido pela tabela do Drizzle (`pedidoExterno`). */
export function colunasDaTabela(t: { numero: unknown; displayId: unknown; canal: unknown; criadoEm: unknown }): ColunasDoPedido {
  return { numero: sql`${t.numero}`, codigo: sql`${t.displayId}`, canal: sql`${t.canal}`, criadoEm: sql`${t.criadoEm}` };
}
