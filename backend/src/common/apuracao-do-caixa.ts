import { sql } from 'drizzle-orm';
import { paraCentavos, somarCentavos } from '../util/dinheiro';
import { formaDoCaixa, naoEntraNoCaixa, somarPorFormaDoCaixa } from './forma-do-caixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A APURAÇÃO DO CAIXA de um turno (sessão) — a conta do FECHAMENTO escrita uma vez só (REL-R1-02 da auditoria de Relatórios,
// 07/12/2026). O fechamento (`FinanceiroService.fecharSessao`), a reconciliação (`reconciliarSessao`) e o cupom do turno em
// Relatórios (`RelatoriosService.turnoDetalhe`) leem o turno por aqui. Antes o cupom tinha a conta própria: tirava os
// lançamentos de estorno e deixava a venda estornada — Pix +R$ 100 e o estorno −R$ 100 no mesmo turno davam R$ 0,00 no
// fechamento e R$ 100,00 no cupom.
//
// A conta: TODO lançamento da sessão, entrada soma e qualquer outro tipo subtrai, a forma vazia é dinheiro e as formas se
// juntam pela chave de conferência (`formaDoCaixa`, V112); a abertura entra no dinheiro. Cada lançamento cai em UMA parte:
//   · sangria e suprimento (pela categoria);
//   · estorno (tem `estorno_de`) — a saída que desfaz uma venda, no turno em que foi feita (`caixaDoEstorno`);
//   · venda: as outras entradas (venda, recebimento);
//   · outras saídas: as outras saídas (o pagamento ao entregador, por exemplo).
// A soma das partes é o movimento da forma — o mesmo número que o fechamento usa.

/** O movimento de uma forma GRAVADA (crua) da sessão, como o banco devolve: reais em texto, quantidades inteiras. */
export type MovimentoDaFormaCrua = {
  /** A forma como foi gravada; a vazia vem como 'dinheiro' (regra antiga do fechamento). */
  forma: string;
  /** Entrada − saída de todos os lançamentos da forma: a conta do fechamento. */
  mov: string | number;
  vendas: string | number;
  qtd_vendas: number;
  estornos: string | number;
  qtd_estornos: number;
  outras_saidas: string | number;
  qtd_outras_saidas: number;
  sangrias: string | number;
  qtd_sangrias: number;
  suprimentos: string | number;
  qtd_suprimentos: number;
};

/** Uma forma do caixa (pela chave de conferência), em CENTAVOS e com sinal: saída e estorno de saída são negativos. */
export type ApuracaoDaForma = {
  chave: string;
  vendas: number;
  qtdVendas: number;
  estornos: number;
  qtdEstornos: number;
  outrasSaidas: number;
  qtdOutrasSaidas: number;
  sangrias: number;
  qtdSangrias: number;
  suprimentos: number;
  qtdSuprimentos: number;
  /** Venda + estorno + outras saídas: o que a forma movimentou fora da sangria e do suprimento. */
  liquido: number;
  /** Tudo o que a forma movimentou no turno (o líquido + sangrias + suprimentos), sem a abertura. */
  movimento: number;
};

/**
 * Os lançamentos da sessão agrupados pela forma gravada, numa leitura só. Dentro de uma transação, passe o `tx` dela (V136) —
 * o fechamento lê aqui com o caixa travado.
 */
export async function lerMovimentoDaSessao(db: any, tenantId: string, sessaoId: string): Promise<MovimentoDaFormaCrua[]> {
  const interno = sql`coalesce(l.categoria, '') in ('sangria', 'suprimento')`;
  const comSinal = sql`case when l.tipo = 'entrada' then l.valor else -l.valor end`;
  const r: any = await db.execute(sql`
    select coalesce(l.forma, 'dinheiro') as forma,
           coalesce(sum(${comSinal}), 0) as mov,
           coalesce(sum(l.valor) filter (where l.tipo = 'entrada' and l.estorno_de is null and not ${interno}), 0) as vendas,
           count(*) filter (where l.tipo = 'entrada' and l.estorno_de is null and not ${interno})::int as qtd_vendas,
           coalesce(sum(${comSinal}) filter (where l.estorno_de is not null and not ${interno}), 0) as estornos,
           count(*) filter (where l.estorno_de is not null and not ${interno})::int as qtd_estornos,
           coalesce(sum(${comSinal}) filter (where l.tipo <> 'entrada' and l.estorno_de is null and not ${interno}), 0) as outras_saidas,
           count(*) filter (where l.tipo <> 'entrada' and l.estorno_de is null and not ${interno})::int as qtd_outras_saidas,
           coalesce(sum(${comSinal}) filter (where coalesce(l.categoria, '') = 'sangria'), 0) as sangrias,
           count(*) filter (where coalesce(l.categoria, '') = 'sangria')::int as qtd_sangrias,
           coalesce(sum(${comSinal}) filter (where coalesce(l.categoria, '') = 'suprimento'), 0) as suprimentos,
           count(*) filter (where coalesce(l.categoria, '') = 'suprimento')::int as qtd_suprimentos
      from lancamento_caixa l
     where l.tenant_id = ${tenantId} and l.sessao_id = ${sessaoId}
     group by coalesce(l.forma, 'dinheiro')`);
  return (r.rows ?? r) as MovimentoDaFormaCrua[];
}

/**
 * O ESPERADO por forma da sessão, em centavos: o movimento de cada forma pela chave de conferência e a abertura no dinheiro.
 * É a conta do fechamento — e da reconciliação, que a refaz depois para comparar com o que ficou gravado. O Pix transferido fica de
 * fora: foi direto para a conta do dono (`foraDoCaixaDaSessao` o mostra à parte).
 */
export function esperadoPorFormaDaSessao(linhas: MovimentoDaFormaCrua[], valorAbertura: string | number | null | undefined): Record<string, number> {
  const crus: Record<string, number> = {};
  for (const x of linhas) crus[x.forma] = paraCentavos(x.mov);
  // "Dinheiro" (venda do balcão) e "dinheiro" (delivery, sangria) são a mesma linha (PDV-C-01).
  const esperado = Object.fromEntries(Object.entries(somarPorFormaDoCaixa(crus)).filter(([chave]) => !naoEntraNoCaixa(chave)));
  esperado['dinheiro'] = somarCentavos(esperado['dinheiro'] ?? 0, paraCentavos(valorAbertura));
  return esperado;
}

/** As partes de cada forma do caixa (pela chave de conferência), em centavos — a mesma divisão do movimento do fechamento. */
export function apurarPorFormaDoCaixa(linhas: MovimentoDaFormaCrua[]): ApuracaoDaForma[] {
  const porChave = new Map<string, ApuracaoDaForma>();
  for (const x of linhas) {
    const chave = formaDoCaixa(x.forma);
    const a = porChave.get(chave) ?? {
      chave, vendas: 0, qtdVendas: 0, estornos: 0, qtdEstornos: 0, outrasSaidas: 0, qtdOutrasSaidas: 0,
      sangrias: 0, qtdSangrias: 0, suprimentos: 0, qtdSuprimentos: 0, liquido: 0, movimento: 0,
    };
    a.vendas = somarCentavos(a.vendas, paraCentavos(x.vendas));
    a.qtdVendas += Number(x.qtd_vendas) || 0;
    a.estornos = somarCentavos(a.estornos, paraCentavos(x.estornos));
    a.qtdEstornos += Number(x.qtd_estornos) || 0;
    a.outrasSaidas = somarCentavos(a.outrasSaidas, paraCentavos(x.outras_saidas));
    a.qtdOutrasSaidas += Number(x.qtd_outras_saidas) || 0;
    a.sangrias = somarCentavos(a.sangrias, paraCentavos(x.sangrias));
    a.qtdSangrias += Number(x.qtd_sangrias) || 0;
    a.suprimentos = somarCentavos(a.suprimentos, paraCentavos(x.suprimentos));
    a.qtdSuprimentos += Number(x.qtd_suprimentos) || 0;
    a.movimento = somarCentavos(a.movimento, paraCentavos(x.mov));
    porChave.set(chave, a);
  }
  for (const a of porChave.values()) a.liquido = somarCentavos(a.vendas, a.estornos, a.outrasSaidas);
  return [...porChave.values()];
}

/** A conta do turno inteiro, em centavos: as cinco parcelas somadas dão o esperado de todas as formas. Saída e sangria são negativas. */
export type ContaDoCaixa = { abertura: number; vendas: number; suprimentos: number; sangrias: number; outrasSaidas: number };

/**
 * A conta que o dono faz no papel (FT-7, 27/12/2026): o troco da abertura, as vendas (já sem o que foi desfeito), o que foi posto e o
 * que foi tirado, juntando todas as formas. O Pix transferido fica de fora, como no esperado.
 */
export function contaDoCaixa(linhas: MovimentoDaFormaCrua[], valorAbertura: string | number | null | undefined): ContaDoCaixa {
  const noCaixa = apurarPorFormaDoCaixa(linhas).filter((a) => !naoEntraNoCaixa(a.chave));
  const soma = (parte: (a: ApuracaoDaForma) => number) => somarCentavos(...noCaixa.map(parte));
  return {
    abertura: paraCentavos(valorAbertura),
    vendas: soma((a) => a.vendas + a.estornos),
    suprimentos: soma((a) => a.suprimentos),
    sangrias: soma((a) => a.sangrias),
    outrasSaidas: soma((a) => a.outrasSaidas),
  };
}

/** O que foi recebido no turno e NÃO entra no caixa: a chave, quantas vendas e o líquido em centavos (a venda desfeita desconta). */
export type ForaDoCaixa = { chave: string; vendas: number; valor: number };

/**
 * O Pix transferido do turno, à parte (PX-1): a tela e o papel do fechamento mostram "fora do caixa", sem entrar na conta. A venda
 * cancelada depois desconta do valor; com tudo desfeito, a linha fica (as vendas existiram), com R$ 0,00.
 */
export function foraDoCaixaDaSessao(linhas: MovimentoDaFormaCrua[]): ForaDoCaixa[] {
  return apurarPorFormaDoCaixa(linhas)
    .filter((a) => naoEntraNoCaixa(a.chave) && a.qtdVendas > 0)
    .map((a) => ({ chave: a.chave, vendas: a.qtdVendas, valor: a.liquido }));
}

/** O mesmo, de vários turnos numa consulta só: a lista de fechamentos mostra até 300. Só os turnos que têm algo fora do caixa vêm. */
export async function lerForaDoCaixaDasSessoes(db: any, tenantId: string, sessaoIds: string[]): Promise<Map<string, ForaDoCaixa[]>> {
  if (!sessaoIds.length) return new Map();
  const r: any = await db.execute(sql`
    select l.sessao_id as sessao, l.forma,
           coalesce(sum(case when l.tipo = 'entrada' then l.valor else -l.valor end), 0) as mov,
           coalesce(sum(l.valor) filter (where l.tipo = 'entrada' and l.estorno_de is null), 0) as vendas,
           count(*) filter (where l.tipo = 'entrada' and l.estorno_de is null)::int as qtd_vendas,
           coalesce(sum(case when l.tipo = 'entrada' then l.valor else -l.valor end) filter (where l.estorno_de is not null), 0) as estornos,
           count(*) filter (where l.estorno_de is not null)::int as qtd_estornos,
           0 as outras_saidas, 0 as qtd_outras_saidas, 0 as sangrias, 0 as qtd_sangrias, 0 as suprimentos, 0 as qtd_suprimentos
      from lancamento_caixa l
     where l.tenant_id = ${tenantId} and l.sessao_id in (${sql.join(sessaoIds.map((id) => sql`${id}::uuid`), sql`, `)})
       and l.forma ~* '^ *pix[ _-]+transferido *$'
     group by l.sessao_id, l.forma`);
  const porSessao = new Map<string, MovimentoDaFormaCrua[]>();
  for (const x of (r.rows ?? r) as (MovimentoDaFormaCrua & { sessao: string })[]) porSessao.set(x.sessao, [...(porSessao.get(x.sessao) ?? []), x]);
  return new Map([...porSessao].map(([id, linhas]) => [id, foraDoCaixaDaSessao(linhas)] as const).filter(([, fora]) => fora.length > 0));
}

/** Os recebimentos de pedidos de DIAS ANTERIORES num turno: quantos pedidos e quanto entrou no turno por eles (centavos). */
export type RecebidosDeOutroDia = { pedidos: number; valor: number };

/**
 * Os pedidos de DIAS ANTERIORES recebidos neste turno (frente do caixa, 22/12/2026): no turno 1 de 21/12 da loja-piloto
 * entraram, entre 19:22 e 19:25, 105 retiradas do Anota AI de 11/12 a 21/12 (R$ 4.765,49) — a cobrança no balcão
 * ("Cobrar e entregar", PDV › Retirada) lança o valor no turno aberto AGORA, e nada no fechamento dizia que parte do
 * esperado era de pedidos antigos. O dinheiro lançado fica como está (ele entrou mesmo neste turno); isto só conta.
 *
 * Pedido de outro dia = o dia do pedido (o agendamento da encomenda, senão a criação) ANTES do dia em que o turno abriu, os
 * dois no fuso gravado da loja do pedido (sem loja, a do turno; sem nenhuma, o fuso da operação). O turno que passa da
 * meia-noite não conta como "de outro dia" o pedido feito na mesma noite. Só as entradas de venda da sessão (sem estorno,
 * sangria e suprimento), de pedidos da MESMA empresa (a junção confere o `tenant_id` — V130). Dentro de uma transação, o `tx`.
 */
export async function lerRecebimentosDeOutroDia(db: any, tenantId: string, sessaoId: string): Promise<RecebidosDeOutroDia> {
  const r: any = await db.execute(sql`
    select count(distinct l.comanda_id)::int as pedidos, coalesce(sum(l.valor), 0) as valor
      from lancamento_caixa l
      join caixa_sessao s on s.id = l.sessao_id and s.tenant_id = l.tenant_id
     where l.tenant_id = ${tenantId} and l.sessao_id = ${sessaoId}
       and l.tipo = 'entrada' and l.estorno_de is null and l.comanda_id is not null
       and coalesce(l.categoria, '') not in ('sangria', 'suprimento')
       and exists (
         select 1
           from pedido_externo p
           left join unidade u on u.id = coalesce(p.unidade_id, s.unidade_id) and u.tenant_id = p.tenant_id
          where p.tenant_id = l.tenant_id and p.comanda_id = l.comanda_id
            and (coalesce(p.agendamento, p.criado_em) at time zone coalesce(u.timezone, 'America/Sao_Paulo'))::date
                < (s.aberta_em at time zone coalesce(u.timezone, 'America/Sao_Paulo'))::date)`);
  const x = (r.rows ?? r)[0] ?? {};
  return { pedidos: Number(x.pedidos) || 0, valor: paraCentavos(x.valor) };
}

/** O nome de cada chave de conferência para a tela ("cartao" → "Cartão"); a forma própria da loja segue como gravada. */
export function rotuloDaFormaDoCaixa(chave: string): string {
  const fixos: Record<string, string> = {
    dinheiro: 'Dinheiro',
    pix: 'Pix',
    cartao: 'Cartão',
    vr: 'Vale-refeição',
    online: 'Pago online',
    maquininha: 'Maquininha',
    pix_transferido: 'Pix transferido',
  };
  return fixos[chave] ?? chave;
}
