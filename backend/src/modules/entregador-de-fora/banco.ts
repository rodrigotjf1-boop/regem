import { sql } from 'drizzle-orm';
import { dataDe, iso, linhas, SERVICOS, uuids, type Executor, type Loja, type Servico } from './comum';
import type { Escolha } from './contas';
import { situacaoDaCorrida, type Carimbos, type Cobranca, type SituacaoDaCorrida } from './corrida';

// O QUE ESTA PEÇA GUARDA (migs 656 e 669), lido num lugar só. Quem grava é cada serviço. A credencial da Lalamove não se lê aqui: só a porta dela e o
// console a abrem.

export type Ajuste = { esperaMin: number; oferecerPix: boolean; tetoPedido: number; tetoDia: number; /** Dois pedidos do mesmo bairro numa corrida só. */ juntar: boolean; escolha: Escolha };
/** Os mesmos `default` da migration. */
export const DE_FABRICA: Ajuste = { esperaMin: 0, oferecerPix: true, tetoPedido: 1500, tetoDia: 6000, juntar: true, escolha: 'barato' };

export async function lerAjuste(ex: Executor, tenantId: string): Promise<Ajuste> {
  const [l] = linhas(
    await ex.execute(sql`
      select espera_min as "esperaMin", oferecer_pix as "oferecerPix", teto_pedido as "tetoPedido", teto_dia as "tetoDia", juntar, escolha
        from entrega_fora_ajuste where tenant_id = ${tenantId}::uuid`),
  );
  if (!l) return { ...DE_FABRICA };
  return {
    esperaMin: Number(l.esperaMin), oferecerPix: l.oferecerPix === true, tetoPedido: Number(l.tetoPedido), tetoDia: Number(l.tetoDia), juntar: l.juntar === true,
    escolha: l.escolha === 'primeiro' ? 'primeiro' : 'barato',
  };
}

/** `desligado`: ninguém ligou. Os outros são a última resposta do serviço. */
export type ServicoNaLoja = {
  servico: Servico;
  ligado: boolean;
  resposta: 'nao_conferido' | 'pronto' | 'sem_servico' | 'nao_respondeu';
  motivo: string | null;
  conferidoEm: string | null;
};

/** Os serviços de cada loja, na ordem da tela. O iFood aparece sempre; a Lalamove, só na loja que tem a credencial dela. */
export async function lerServicos(ex: Executor, tenantId: string, lojas: readonly string[]): Promise<Map<string, ServicoNaLoja[]>> {
  const lidos = linhas(
    await ex.execute(sql`
      select unidade_id::text as loja, servico, ligado, resposta, motivo, conferido_em
        from entrega_fora_servico where tenant_id = ${tenantId}::uuid and (servico = 'ifood' or credencial is not null) and unidade_id in (${uuids(lojas)})`),
  );
  return new Map(
    lojas.map((loja) => [
      loja,
      SERVICOS.flatMap((servico): ServicoNaLoja[] => {
        const l = lidos.find((x) => x.loja === loja && x.servico === servico);
        if (l) return [{ servico, ligado: l.ligado === true, resposta: l.resposta, motivo: l.motivo ?? null, conferidoEm: iso(l.conferido_em) }];
        return servico === 'ifood' ? [{ servico, ligado: false, resposta: 'nao_conferido', motivo: null, conferidoEm: null }] : [];
      }),
    ]),
  );
}
/** O que fala pela loja quando a tela só mostra um: o primeiro ligado; sem nenhum, o iFood. */
export const principal = (s: readonly ServicoNaLoja[]): ServicoNaLoja => s.find((x) => x.ligado) ?? s[0];

/** O que já saiu do dinheiro do dia, por loja, em centavos. A dúvida conta (`cobranca` diferente de 'nada'). */
export async function lerGasto(ex: Executor, tenantId: string, loja: Pick<Loja, 'id'>, dia: string): Promise<{ centavos: number; corridas: number }> {
  const [g] = linhas(
    await ex.execute(sql`
      select coalesce(sum(centavos + taxa_centavos), 0)::int as centavos, count(*)::int as corridas
        from entrega_fora_corrida
       where tenant_id = ${tenantId}::uuid and unidade_id = ${loja.id}::uuid and dia = ${dia}::date and cobranca <> 'nada'`),
  );
  return { centavos: Number(g?.centavos ?? 0), corridas: Number(g?.corridas ?? 0) };
}

/** Até quando um preço serve para a tela: depois disso, o Regem pede outro. */
export const MINUTOS_DO_PRECO = 10;

export type PrecoGuardado = {
  id: string;
  lojaId: string;
  pedidoId: string;
  /** Os pedidos da corrida, na ordem das portas. Quase sempre um. */
  pedidos: string[];
  servico: Servico;
  /** O número que o serviço deu a cada ponto (só a Lalamove). */
  paradas: string[];
  cotacaoId: string | null;
  centavos: number | null;
  valeAte: Date | null;
  lojaEm: Date | null;
  chegaEm: Date | null;
  recusa: string | null;
  motivo: string | null;
  pedidoEm: Date;
};
const COLUNAS_DO_PRECO = sql`
  p.id::text as id, p.unidade_id::text as "lojaId", p.pedidos[1]::text as "pedidoId", p.pedidos::text[] as pedidos, p.paradas, p.servico, p.cotacao_id as "cotacaoId", p.centavos,
  p.vale_ate as "valeAte", p.loja_em as "lojaEm", p.chega_em as "chegaEm", p.recusa, p.motivo, p.pedido_em as "pedidoEm"`;
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
const daLinhaDoPreco = (l: any): PrecoGuardado => ({
  id: l.id, lojaId: l.lojaId, pedidoId: l.pedidoId, pedidos: (l.pedidos ?? []).map(String), paradas: (l.paradas ?? []).map(String), servico: l.servico, cotacaoId: l.cotacaoId ?? null,
  centavos: l.centavos == null ? null : Number(l.centavos),
  valeAte: dataDe(l.valeAte), lojaEm: dataDe(l.lojaEm), chegaEm: dataDe(l.chegaEm), recusa: l.recusa ?? null, motivo: l.motivo ?? null, pedidoEm: dataDe(l.pedidoEm)!,
});

/** O pedido que mudou depois do preço pode ter mudado de endereço: aquele preço é do lugar antigo, e não vale mais (a régua da posição guardada no mapa). */
const DO_ENDERECO_DE_AGORA = sql`not exists (select 1 from pedido_externo o where o.id = any(p.pedidos) and o.tenant_id = p.tenant_id and o.alterado_em > p.pedido_em)`;

/** O último preço (ou a última recusa) de cada serviço para cada pedido sozinho, dos pedidos a partir de `desde`. Do mais novo ao mais velho. */
export async function lerPrecos(ex: Executor, tenantId: string, pedidos: readonly string[], desde: Date): Promise<Map<string, PrecoGuardado[]>> {
  const m = new Map<string, PrecoGuardado[]>();
  if (!pedidos.length) return m;
  const lidos = linhas(
    await ex.execute(sql`
      select distinct on (p.pedidos[1], p.servico) ${COLUNAS_DO_PRECO}
        from entrega_fora_preco p
       where p.tenant_id = ${tenantId}::uuid and p.pedido_em >= ${desde.toISOString()}::timestamptz and cardinality(p.pedidos) = 1 and p.pedidos[1] in (${uuids(pedidos)}) and ${DO_ENDERECO_DE_AGORA}
       order by p.pedidos[1], p.servico, p.pedido_em desc, p.id`),
  ).map(daLinhaDoPreco);
  for (const q of lidos.sort((a, b) => b.pedidoEm.getTime() - a.pedidoEm.getTime())) m.set(q.pedidoId, [...(m.get(q.pedidoId) ?? []), q]);
  return m;
}
/** O último preço (ou a última recusa) de cada par de pedidos, na ordem das portas. A chave é a de `chaveDosDois`. */
export async function lerPrecosDosDois(ex: Executor, tenantId: string, pares: readonly (readonly string[])[], desde: Date): Promise<Map<string, PrecoGuardado>> {
  if (!pares.length) return new Map();
  const lidos = linhas(
    await ex.execute(sql`
      select distinct on (p.pedidos) ${COLUNAS_DO_PRECO}
        from entrega_fora_preco p
       where p.tenant_id = ${tenantId}::uuid and p.pedido_em >= ${desde.toISOString()}::timestamptz and cardinality(p.pedidos) = 2 and p.pedidos[1] in (${uuids(pares.map((p) => p[0]))})
         and ${DO_ENDERECO_DE_AGORA}
       order by p.pedidos, p.pedido_em desc, p.id`),
  ).map(daLinhaDoPreco);
  return new Map(lidos.map((q) => [chaveDosDois(q.pedidos), q]));
}
export const chaveDosDois = (ids: readonly string[]): string => ids.join(' ');

export async function lerPreco(ex: Executor, tenantId: string, id: string): Promise<PrecoGuardado | null> {
  const [l] = linhas(await ex.execute(sql`select ${COLUNAS_DO_PRECO} from entrega_fora_preco p where p.tenant_id = ${tenantId}::uuid and p.id = ${id}::uuid and ${DO_ENDERECO_DE_AGORA}`));
  return l ? daLinhaDoPreco(l) : null;
}

export type Recado = {
  id: string;
  pedidoId: string;
  tipo: 'pedir' | 'esperar';
  precoId: string | null;
  centavos: number | null;
  colaboradorId: string | null;
  colaborador: string | null;
  chegaEm: string | null;
  quemId: string | null;
  quem: string | null;
  em: string;
};
/** O que alguém disse e ainda vale, por pedido. */
export async function lerRecados(ex: Executor, tenantId: string, pedidos: readonly string[]): Promise<Map<string, Recado>> {
  if (!pedidos.length) return new Map();
  const lidos = linhas(
    await ex.execute(sql`
      select r.id::text as id, r.pedido_id::text as pedido, r.tipo, r.preco_id::text as preco, r.centavos, r.colaborador_id::text as colaborador, c.nome as nome,
             r.chega_em, r.quem_id::text as quem_id, r.quem_nome, r.criado_em
        from entrega_fora_recado r
        left join colaborador c on c.id = r.colaborador_id and c.tenant_id = r.tenant_id
       where r.tenant_id = ${tenantId}::uuid and r.fim_em is null and r.pedido_id in (${uuids(pedidos)})`),
  );
  return new Map(
    lidos.map((l) => [
      String(l.pedido),
      {
        id: l.id, pedidoId: l.pedido, tipo: l.tipo, precoId: l.preco ?? null, centavos: l.centavos == null ? null : Number(l.centavos), colaboradorId: l.colaborador ?? null,
        colaborador: l.nome ?? null, chegaEm: iso(l.chega_em), quemId: l.quem_id ?? null, quem: l.quem_nome ?? null, em: iso(l.criado_em)!,
      },
    ]),
  );
}

// ── as corridas ─────────────────────────────────────────────────────────────────────────

export type PedidoDaCorrida = {
  id: string; numero: string | null; bairro: string | null; status: string; entregador: string | null; taxaCentavos: number; rastreioUrl: string | null; viva: boolean;
  /** A hora deste cliente, quando a corrida leva dois pedidos. */
  chega: Date | null;
};
export type Corrida = {
  id: string;
  tenantId: string;
  lojaId: string;
  servico: Servico;
  chave: string;
  dia: string;
  cotacaoId: string;
  aprovadoCentavos: number;
  centavos: number;
  cobranca: Cobranca;
  taxaCentavos: number;
  prevLojaEm: Date | null;
  prevChegaEm: Date;
  prometidoEm: Date | null;
  externoId: string | null;
  quem: string | null;
  pedidaPor: string | null;
  entregador: string | null;
  veiculo: string | null;
  codigoVolta: string | null;
  motivo: string | null;
  atencao: string | null;
  /** O entregador que tinha aceitado desistiu, e o serviço procura outro. */
  desistiu: Date | null;
  porFalta: boolean;
  cancelouPor: string | null;
  aFazer: string[];
  carimbos: Carimbos;
  situacao: SituacaoDaCorrida;
  pedidos: PedidoDaCorrida[];
};

/** O número que a loja usa para o pedido: o do Regem; sem ele, o do aplicativo. */
export const numeroDoPedido = (numero: unknown, displayId: unknown): string | null => (numero != null && numero !== '' ? String(numero) : displayId ? String(displayId) : null);

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
function daLinhaDaCorrida(l: any): Corrida {
  const carimbos: Carimbos = {
    pediu: dataDe(l.pediu_em)!, registrada: dataDe(l.registrada_em), semResposta: dataDe(l.sem_resposta_em), recusou: dataDe(l.recusou_em), aceitou: dataDe(l.aceitou_em),
    naLoja: dataDe(l.na_loja_em), pegou: dataDe(l.pegou_em), noCliente: dataDe(l.no_cliente_em), entregou: dataDe(l.entregou_em), voltando: dataDe(l.voltando_em),
    voltou: dataDe(l.voltou_em), cancelando: dataDe(l.cancelando_em), cancelou: dataDe(l.cancelou_em), ninguem: dataDe(l.ninguem_em),
  };
  return {
    id: l.id, tenantId: l.tenant_id, lojaId: l.unidade_id, servico: l.servico, chave: l.chave, dia: String(l.dia), cotacaoId: l.cotacao_id,
    aprovadoCentavos: Number(l.aprovado_centavos), centavos: Number(l.centavos), cobranca: l.cobranca, taxaCentavos: Number(l.taxa_centavos),
    prevLojaEm: dataDe(l.prev_loja_em), prevChegaEm: dataDe(l.prev_chega_em)!, prometidoEm: dataDe(l.prometido_em), externoId: l.externo_id ?? null,
    quem: l.quem_nome ?? null, pedidaPor: l.pedida_por_nome ?? null, entregador: l.entregador_nome ?? null, veiculo: l.entregador_veiculo ?? null,
    codigoVolta: l.codigo_volta ?? null, motivo: l.motivo ?? null, atencao: l.atencao ?? null, desistiu: dataDe(l.desistiu_em), porFalta: l.por_falta === true, cancelouPor: l.cancelou_por_nome ?? null,
    aFazer: Array.isArray(l.a_fazer) ? l.a_fazer.map(String) : [], carimbos,
    // Quem tinha aceitado desistiu: ninguém está vindo, e o serviço procura outro.
    situacao: l.desistiu_em && situacaoDaCorrida(carimbos) === 'vindo' ? 'procurando' : situacaoDaCorrida(carimbos),
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    pedidos: (l.pedidos ?? []).map((p: any) => ({
      id: p.id, numero: numeroDoPedido(p.numero, p.display), bairro: p.bairro ?? null, status: p.status, entregador: p.entregador ?? null,
      taxaCentavos: Math.round((Number(p.taxa) || 0) * 100), rastreioUrl: p.rastreio ?? null, viva: p.viva === true, chega: dataDe(p.chega),
    })),
  };
}

/** As corridas de um filtro (constante do código, sobre `c`), da mais nova à mais velha, com os pedidos de cada uma. */
export async function lerCorridas(ex: Executor, filtro: ReturnType<typeof sql>, limite = 500): Promise<Corrida[]> {
  const lidas = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.tenant_id::text as tenant_id, c.unidade_id::text as unidade_id, c.servico, c.chave::text as chave, to_char(c.dia, 'YYYY-MM-DD') as dia, c.cotacao_id,
             c.aprovado_centavos, c.centavos, c.cobranca, c.taxa_centavos, c.prev_loja_em, c.prev_chega_em, c.prometido_em, c.externo_id, c.quem_nome, c.pedida_por_nome,
             c.entregador_nome, c.entregador_veiculo, c.codigo_volta, c.motivo, c.atencao, c.desistiu_em, c.por_falta, c.cancelou_por_nome, c.a_fazer,
             c.pediu_em, c.registrada_em, c.sem_resposta_em, c.recusou_em, c.aceitou_em, c.na_loja_em, c.pegou_em, c.no_cliente_em, c.entregou_em, c.voltando_em,
             c.voltou_em, c.cancelando_em, c.cancelou_em, c.ninguem_em,
             (select json_agg(json_build_object('id', p.id, 'numero', p.numero, 'display', p.display_id, 'bairro', p.endereco_bairro, 'status', p.status,
                                                'entregador', p.entregador_nome, 'taxa', p.taxa_entrega, 'rastreio', cp.rastreio_url, 'viva', cp.viva, 'chega', cp.prev_chega_em)
                             order by cp.prev_chega_em, p.criado_em, p.id)
                from entrega_fora_corrida_pedido cp join pedido_externo p on p.id = cp.pedido_id and p.tenant_id = cp.tenant_id
               where cp.corrida_id = c.id) as pedidos
        from entrega_fora_corrida c
       where ${filtro}
       order by c.pediu_em desc, c.id
       limit ${limite}`),
  );
  return lidas.map(daLinhaDaCorrida);
}
export const lerCorrida = async (ex: Executor, tenantId: string, id: string): Promise<Corrida | null> =>
  (await lerCorridas(ex, sql`c.tenant_id = ${tenantId}::uuid and c.id = ${id}::uuid`, 1))[0] ?? null;
