import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { contarLojas, custoMedioNaLoja } from '../../common/custo-loja';
import { ORIGENS_QUE_PONDERAM, refazerCustoDaCorrecao, voltaDoCusto } from '../../common/custo-refeito';
import { travarInsumos } from '../../common/trava-do-insumo';
import { conferirInsumosVivos } from '../../common/insumo-vivo';
import { desfazerProvas, exigirProvaDaEntrada, exigirQueCaiba } from '../../common/destilado';
import { custoForaDaFaixa } from '../../common/custo-fora-da-faixa';
import { consumirLotes, devolverLotes } from '../../common/lotes';
import { uuidDeChave } from '../../common/id-deterministico';
import { autorizarComTentativas } from '../../common/senha-com-tentativas';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { centavosDaLinha } from '../../common/total-da-venda';
import { COLUNAS_DA_LINHA, LinhaDoRazao, cadeiasDoDocumento, estadoDaCadeia, lerLinha } from '../../common/cadeia-da-correcao';
import { FUSO_OPERACAO, dataNoFusoDaLoja, somarDias } from '../../common/data';
import { diaDaLojaDoEstoque, fusoDaLojaDoEstoque } from '../../common/dia-do-estoque';
import { normalizarUnidade } from './unidades';
import { normalizarBusca, textoDaBusca } from './movimentacoes-busca';
import { CorrigirMovimentoDto, DesfazerMovimentoDto, lerCorpo } from './dto/corrigir-movimento.dto';
import { DesfazerRecebimentoDto } from './dto/desfazer-recebimento.dto';

// A cadeia da correção mora em `common/cadeia-da-correcao.ts` (o recebimento também a lê); a conta pura segue exportada daqui.
export { estadoDaCadeia };
export type { LinhaDoRazao };

/* eslint-disable @typescript-eslint/no-explicit-any */

// MOVIMENTAÇÕES DO PRODUTO E CORREÇÃO DE LANÇAMENTOS (frente "Movimentações do estoque", M1; protótipo aprovado em 04/12/2026,
// `mockups/regem-estoque-movimentacoes.html`, decisões MV-1 a MV-14; pedido do dono de 03/12/2026 — a nota que entrou com a
// embalagem errada: "seus lançamentos podendo ser editados", "só com senha administrativa para não gerar furos no estoque").
//
// CORRIGIR (MV-2) nunca edita o número por cima — o razão só cresce e o sync só acrescenta. A correção grava DUAS linhas novas,
// ligadas à original (a RAIZ) por `corrige_id`:
//   • o ESTORNO da linha viva: o mesmo tipo, a quantidade com o sinal trocado e o custo DELA (`ref_tipo 'correcao_estorno'`);
//   • o LANÇAMENTO NOVO com o certo (`ref_tipo 'correcao'`).
// As duas têm `ref_id` = a linha viva que corrigem (o índice único `idx_movimento_ref` impede estornar a mesma linha duas
// vezes), a data da raiz (corrigir a nota de segunda é corrigir segunda) e contam na POSIÇÃO da raiz no razão. DESFAZER é só o
// estorno. "Corrigir de novo" aponta a linha viva (o último lançamento novo sem estorno). Quem liberou fica em `autorizado_por`.
//
// O QUE SE CORRIGE (MV-5): a entrada da nota ou do pedido (quantidade e custo), a entrada, a saída e o ajuste à mão, e o contado
// (contagem e acerto pelo saldo contado). Venda, produção e desperdício se corrigem pela origem (cancelar), que já desfaz pelos
// movimentos gravados (V143). CONTAGEM DEPOIS (MV-6): a quantidade trava; o custo ainda se corrige.
//
// CADA CORREÇÃO, numa transação com o produto TRAVADO (V114): a senha de quem libera com o teto de tentativas (MV-3, MV-4), a
// chave da intenção (V149 — o reenvio devolve o gravado; outro conteúdo, 409), a linha vista (V141 — outra viva agora, 409), os
// lotes, o custo médio refeito pelos movimentos (MV-7, `custo-refeito.ts`), a auditoria na mesma transação e o aviso "o saldo
// mudou" (pausa por estoque). A PRÉVIA é a MESMA conta dentro da transação, desfeita no fim — nunca uma conta paralela.

const EPS = 1e-9;
const rows = (r: any) => (r?.rows ?? r ?? []) as any[];
type Ator = { colaboradorId?: string | null; categoria?: string | null; permissoes?: any };
type Especie = 'nota' | 'manual' | 'contado' | 'contagem';
type Acao = 'corrigir' | 'desfazer';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Por que a origem não se corrige nesta tela (MV-5) — o caminho certo de cada uma. */
export const RECUSA_DA_ORIGEM: Record<string, string> = {
  venda: 'A saída de uma venda não se corrige aqui: cancele a venda — o cancelamento devolve ao estoque o que ela baixou.',
  estorno: 'A devolução de uma venda cancelada não se corrige aqui.',
  producao: 'O que uma produção baixou ou deu entrada não se corrige aqui: cancele a produção.',
  desperdicio: 'A perda não se corrige aqui: exclua o registro do desperdício.',
  ajuste: 'O acerto da importação por planilha não se corrige aqui: lance um ajuste em "＋ Lançar movimento".',
  correcao_nota: 'Esta correção foi feita pelo suporte do Regem e não se corrige aqui.',
};
const RECUSA_PADRAO = 'Este lançamento não se corrige aqui.';

/** A espécie da correção pela origem da RAIZ — ou o motivo da recusa. */
export function especieDaRaiz(r: { tipo: string; ref_tipo: string | null }): { especie?: Especie; recusa?: string } {
  if ((r.ref_tipo === 'compra_item' || r.ref_tipo === 'recebimento_item') && r.tipo === 'entrada') return { especie: 'nota' };
  if (r.ref_tipo === 'saldo_contado' && r.tipo === 'ajuste') return { especie: 'contado' };
  if (r.ref_tipo === 'contagem_item' && r.tipo === 'ajuste') return { especie: 'contagem' };
  if (r.ref_tipo == null) return { especie: 'manual' };
  return { recusa: RECUSA_DA_ORIGEM[r.ref_tipo] ?? RECUSA_PADRAO };
}

/** A contribuição da linha ao saldo (entrada +, saída −, ajuste com o sinal gravado). */
export const comSinal = (tipo: string, q: number) => (tipo === 'entrada' ? q : tipo === 'saida' ? -q : q);

/**
 * A VOLTA do custo médio quando o de depois é ZERO MEDIDO (EST-R1-90, auditoria do Estoque R1): o custo ANTES de uma linha que
 * pondera, sabendo que depois dela o custo era R$ 0 — a bonificação, conhecida. `null` = desconhecido. Para a frente
 * (`passoDoCusto`/`custoMedioPonderado`): uma entrada com custo > 0 nunca deixa o custo em 0 (então o zero não veio dela); a
 * entrada a R$ 0 sobre um custo X > 0 dá b·X/(b+q) > 0 (então antes também era 0) e, com o estoque zerado, recomeça o custo
 * (antes, desconhecido); o estorno nunca leva um custo positivo a 0. O "0 de antes" só é MEDIDO se houve bonificação antes
 * (`gratisAntes`): o saldo contado sem custo antes dela segue de custo desconhecido (V117: ausente ≠ zero).
 */
export function voltaDoCustoZero(base: number, q: number, custo: number | null, gratisAntes: number): number | null {
  if (custo == null || !(Math.abs(q) > EPS)) return 0;
  if (q < 0) return 0;
  if (custo > 0) return null;
  if (Math.max(base, 0) <= EPS) return null;
  return gratisAntes > 0 ? 0 : null;
}

/** O filtro da loja no razão: a loja (duas lojas ou mais) ou as linhas da empresa de loja única (a regra do custo médio). */
function filtroLoja(alias: string, tenantId: string, loja: string | null) {
  const a = sql.raw(alias);
  return loja
    ? sql`and ${a}.unidade_id = ${loja}`
    : sql`and (${a}.unidade_id is null or ${a}.unidade_id in (select u.id from unidade u where u.tenant_id = ${tenantId} and u.deleted_at is null))`;
}

type InstanteDeContagem = { us: bigint; em: string; id: string };

/**
 * Os instantes das contagens de cada produto na loja (MV-6): o acerto pelo saldo contado e cada item contado de uma contagem.
 * Uma consulta para a lista inteira (a gaveta de um documento confere todos os itens dele — V39).
 */
async function instantesDeContagemDosItens(
  exec: any,
  tenantId: string,
  itemIds: string[],
  loja: string | null,
): Promise<Map<string, InstanteDeContagem[]>> {
  const out = new Map<string, InstanteDeContagem[]>();
  if (!itemIds.length) return out;
  const lista = sql.join(itemIds.map((i) => sql`${i}::uuid`), sql`, `);
  const r = rows(
    await exec.execute(sql`
      select distinct m.item_id::text as item_id, (extract(epoch from coalesce(r.created_at, m.created_at)) * 1000000)::bigint::text as us,
             coalesce(r.created_at, m.created_at)::text as em, coalesce(r.id, m.id)::text as id
        from movimento_estoque m
        left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
       where m.tenant_id = ${tenantId} and m.item_id in (${lista}) ${filtroLoja('m', tenantId, loja)}
         and coalesce(r.ref_tipo, m.ref_tipo) = 'saldo_contado'
      union all
      select ci.item_id::text, (extract(epoch from ci.contado_em) * 1000000)::bigint::text, ci.contado_em::text, ci.id::text
        from contagem_item ci
        join contagem_execucao ce on ce.id = ci.execucao_id and ce.tenant_id = ci.tenant_id
        join contagem_lista cl on cl.id = ce.lista_id and cl.tenant_id = ci.tenant_id
       where ci.tenant_id = ${tenantId} and ci.item_id in (${lista}) and ci.contado is not null and ci.contado_em is not null
         ${loja ? sql`and (cl.unidade_id = ${loja} or cl.unidade_id is null)` : sql``}`),
  );
  for (const x of r) {
    const k = String(x.item_id);
    const g = out.get(k) ?? [];
    g.push({ us: BigInt(x.us), em: String(x.em), id: String(x.id) });
    out.set(k, g);
  }
  return out;
}

/** Os instantes das contagens de UM produto na loja (a gaveta Movimentações e a correção). */
async function instantesDeContagem(exec: any, tenantId: string, itemId: string, loja: string | null) {
  return (await instantesDeContagemDosItens(exec, tenantId, [itemId], loja)).get(itemId) ?? [];
}

/** A contagem DEPOIS da raiz (MV-6): outra que não ela mesma, num instante posterior. */
function contagemDepois(
  instantes: InstanteDeContagem[],
  raiz: { id: string; ref_id: string | null; us: bigint },
): { em: string } | null {
  let achou: { us: bigint; em: string } | null = null;
  for (const c of instantes)
    if (c.us > raiz.us && c.id !== raiz.id && c.id !== raiz.ref_id && (!achou || c.us > achou.us)) achou = c;
  return achou ? { em: achou.em } : null;
}

const dataBR = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};
const textoDaContagemDepois = (em: string) =>
  `Houve contagem deste produto depois (${dataBR(em)}): a quantidade não se corrige mais, porque a contagem já acertou o saldo.`;

type AcoesDaLinha = { corrigir: boolean; desfazer: boolean; soCusto: boolean; bloqueio?: string };

/**
 * O que a linha de uma raiz permite — a MESMA régua na gaveta Movimentações e na gaveta do documento (V74), e a do envio
 * (`executar`): a origem que não se corrige aqui, a cadeia desfeita, a contagem depois (só o custo da nota ainda se corrige).
 */
function acoesDaRaiz(
  recusa: string | undefined,
  viva: LinhaDoRazao | null,
  depois: { em: string } | null,
  especie: Especie | undefined,
  verValores: boolean,
): AcoesDaLinha {
  if (recusa) return { corrigir: false, desfazer: false, soCusto: false, bloqueio: recusa };
  if (!viva) return { corrigir: false, desfazer: false, soCusto: false, bloqueio: 'Este lançamento foi desfeito.' };
  if (depois)
    return {
      corrigir: especie === 'nota' && verValores,
      desfazer: false,
      soCusto: especie === 'nota',
      bloqueio: textoDaContagemDepois(depois.em) + (especie === 'nota' ? ' O custo ainda pode ser corrigido.' : ''),
    };
  return { corrigir: true, desfazer: true, soCusto: false };
}

/** A correção dobrada na linha original (MV-2): o estado, quantas vezes, o de antes, o motivo e quem liberou. */
function correcaoDaCadeia(est: ReturnType<typeof estadoDaCadeia>, verValores: boolean, nomes: Map<string, string>) {
  if (!est.corrigida || !est.raiz) return null;
  return {
    estado: est.viva ? 'corrigida' : 'desfeita',
    vezes: est.vezes,
    antes: { quantidade: est.raiz.quantidade, ...(verValores ? { custoUnitario: est.raiz.custo } : {}) },
    motivo: est.ultimaCorrecao?.motivo ?? null,
    liberadoPor: est.ultimaCorrecao?.autorizado_por ? nomes.get(est.ultimaCorrecao.autorizado_por) ?? null : null,
    em: est.ultimaCorrecao?.criado ?? null,
  };
}

class PreviaFeita extends Error {
  constructor(readonly resultado: any) {
    super('previa');
  }
}

@Injectable()
export class MovimentacoesService {
  private readonly logger = new Logger('MovimentacoesService');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    @Optional() readonly events?: EventEmitter2,
  ) {}

  // ------------------------------------------------------------------ a lista ------------------------------------------------

  /**
   * As movimentações do produto na loja (MV-1): o período, os tipos, as vendas por dia (MV-14), o saldo e o custo médio DEPOIS
   * de cada linha (o custo pela volta a partir do de hoje; antes de uma entrada que recomeçou o custo, desconhecido), a correção
   * dobrada na linha original (MV-2) e o que cada linha permite. Sem "Ver valores em R$", nenhum valor em R$ sai daqui.
   */
  async listar(
    tenantId: string,
    q: { itemId?: string; dias?: string; desde?: string; tipo?: string; antesDe?: string; limite?: string; busca?: string; todas?: string },
    atual: string | null,
    verValores: boolean,
  ) {
    const itemId = String(q.itemId ?? '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(itemId))
      throw new BadRequestException('Informe o produto (itemId).');
    // O PERÍODO (EST-R1-102): os atalhos mandam os dias; "Personalizar…" manda a data de início (`desde`). Os dois juntos, não.
    const temDias = !(q.dias == null || q.dias === '');
    const temDesde = !(q.desde == null || q.desde === '');
    if (temDias && temDesde) throw new BadRequestException('Informe o período pelos dias ou pela data de início (desde), não pelos dois.');
    let dias = temDias ? Number(q.dias) : 30;
    if (!Number.isInteger(dias) || dias < 1 || dias > 366) throw new BadRequestException('O período vai de 1 a 366 dias.');
    let desdeDado: string | null = null;
    if (temDesde) {
      const d = String(q.desde);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T12:00:00Z`)) || somarDias(d, 0) !== d)
        throw new BadRequestException('Data de início (desde) inválida: use AAAA-MM-DD.');
      desdeDado = d;
    }
    const tipo = q.tipo == null || q.tipo === '' ? 'todas' : String(q.tipo);
    if (!['todas', 'entradas', 'saidas', 'ajustes', 'corrigidas'].includes(tipo))
      throw new BadRequestException('Tipo inválido: todas, entradas, saidas, ajustes ou corrigidas.');
    const limite = q.limite == null || q.limite === '' ? 100 : Number(q.limite);
    if (!Number.isInteger(limite) || limite < 1 || limite > 300) throw new BadRequestException('O limite vai de 1 a 300.');
    // A BUSCA (EST-R1-103): no servidor, ANTES da página e das contagens — a tela filtrava só as linhas que já tinham chegado.
    const busca = q.busca == null ? '' : String(q.busca).trim();
    if (busca.length > 100) throw new BadRequestException('A busca vai até 100 letras.');
    const termo = normalizarBusca(busca);
    // A PLANILHA (EST-R1-104): `todas=1` devolve o conjunto escolhido inteiro (período, tipo e busca), sem página — a tela
    // exportava só as páginas que a pessoa tinha aberto. Com `limite` ou `antesDe` não faz sentido: 400.
    const todas = !(q.todas == null || q.todas === '');
    if (todas && String(q.todas) !== '1') throw new BadRequestException('O parâmetro "todas" só aceita 1 (a planilha, o conjunto inteiro).');
    if (todas && (q.antesDe || !(q.limite == null || q.limite === '')))
      throw new BadRequestException('A planilha traz o conjunto inteiro: sem "limite" nem "antesDe".');
    let cursor: { us: bigint; id: string } | null = null;
    if (q.antesDe) {
      const m = /^(\d{1,20})\|([0-9a-f-]{36})$/i.exec(String(q.antesDe));
      if (!m) throw new BadRequestException('Cursor inválido.');
      cursor = { us: BigInt(m[1]), id: m[2] };
    }

    const lojas = await contarLojas(this.db, tenantId);
    if (lojas > 1 && !atual)
      throw new BadRequestException({
        statusCode: 400,
        code: 'LOJA_OBRIGATORIA',
        message: 'Escolha a loja no topo da tela: as movimentações e o saldo são de cada loja.',
      });
    const loja = lojas > 1 ? atual : null;
    const [item] = rows(
      await this.db.execute(sql`
        select i.id::text, i.nome, i.unidade_medida as unidade
          from item_estoque i
         where i.id = ${itemId} and i.tenant_id = ${tenantId}
           ${atual ? sql`and (i.unidade_id = ${atual} or i.unidade_id is null)` : sql``}`),
    );
    if (!item) throw new NotFoundException('Produto não encontrado nesta loja.');

    // O período é pela DATA OPERACIONAL que a linha mostra (`movimento_estoque.data`, o dia civil da loja) — EST-R1-102: o "Desde
    // 06/12" contava 24 horas para trás pelo instante gravado e trazia o lançamento de 05/12 23:59:59 e o registrado hoje com a
    // data de 26/11. O primeiro dia: o `desde` escolhido, ou hoje NA LOJA menos (dias − 1) — os "7 dias" são hoje e os 6 antes.
    const hoje = await diaDaLojaDoEstoque(this.db, tenantId, loja ?? atual);
    if (desdeDado) {
      dias = Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${desdeDado}T12:00:00Z`)) / 86_400_000) + 1;
      if (dias < 1) throw new BadRequestException('A data de início (desde) não pode ser depois de hoje.');
      if (dias > 366) throw new BadRequestException('O período vai até 366 dias atrás, contando hoje.');
    }
    const inicio = desdeDado ?? somarDias(hoje, -(dias - 1));

    // O razão INTEIRO do produto na loja para as somas (o saldo depois de cada linha); só o período volta. A linha da correção na
    // posição da raiz (a mesma ordem do custo refeito). As vendas e as devoluções delas, uma linha por dia (MV-14).
    // A ordem do razão é a do REGISTRO (a posição); o período, a da data operacional — um lançamento registrado hoje com a data
    // de 26/11 fica no fim do razão e fora do "Desde 06/12". Por isso voltam as linhas DESDE a primeira do período na ordem do
    // razão: as do período (`linha`) e, entre elas, as entradas de fora (`fora`), que não aparecem mas contam na volta do custo
    // médio e no selo da entrada anterior (MV-12).
    const origensQuePonderam = sql.join(ORIGENS_QUE_PONDERAM.map((o) => sql`${o}`), sql`, `);
    const linhas = rows(
      await this.db.execute(sql`
        with mov as (
          select m.id, m.tipo::text as tipo, m.quantidade::float8 as quantidade, m.custo_unitario::float8 as custo, m.ref_tipo,
                 m.ref_id, m.corrige_id, m.motivo, m.data, m.created_at, m.autorizado_por,
                 coalesce(r.created_at, m.created_at) as pos_t, coalesce(r.id, m.id) as pos_id,
                 coalesce(r.ref_tipo, m.ref_tipo) as ref_raiz,
                 -- a data que a linha MOSTRA é a da raiz (o "receber de novo" na cadeia grava a data do recebimento novo)
                 coalesce(r.data, m.data) as data_raiz,
                 (case m.tipo when 'entrada' then m.quantidade when 'saida' then -m.quantidade else m.quantidade end)::float8 as q
            from movimento_estoque m
            left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
           where m.tenant_id = ${tenantId} and m.item_id = ${itemId} ${filtroLoja('m', tenantId, loja)}
        ), ord as (
          select *, sum(q) over w as s_depois, sum(q) over w - q as s_antes,
                 -- as bonificações (entrada a R$ 0 que pondera) até esta linha: o "custo 0" de antes dela é medido (EST-R1-90)
                 count(*) filter (where tipo = 'entrada' and q > 0 and custo = 0 and ref_raiz in (${origensQuePonderam})) over w as gratis_ate
            from mov
          window w as (order by pos_t, pos_id, created_at, id rows unbounded preceding)
        ), ini as (
          select pos_t, pos_id from ord where data_raiz >= ${inicio}::date order by pos_t, pos_id limit 1
        ), per as (
          select o.*, (o.data_raiz >= ${inicio}::date) as no_per
            from ord o join ini on (o.pos_t, o.pos_id) >= (ini.pos_t, ini.pos_id)
        )
        select (case when no_per then 'linha' else 'fora' end) as k, id::text as id, tipo, quantidade, custo, ref_tipo,
               ref_id::text as ref_id, corrige_id::text as corrige_id,
               motivo, data::text as data, created_at::text as criado, autorizado_por::text as autorizado_por,
               (extract(epoch from pos_t) * 1000000)::bigint as pos_us, pos_id::text as pos_id,
               (extract(epoch from created_at) * 1000000)::bigint as ord_us, ref_raiz, q, s_antes, s_depois,
               null::int as vendas, null::int as estornos,
               (gratis_ate - (case when tipo = 'entrada' and q > 0 and custo = 0 then 1 else 0 end))::int as gratis_antes
          from per where (ref_raiz is null or ref_raiz not in ('venda', 'estorno')) and (no_per or tipo = 'entrada')
        union all
        select 'vendas', null, 'saida', null, null, null, null, null, null, data::text,
               max(created_at)::text, null, (extract(epoch from max(pos_t)) * 1000000)::bigint,
               (array_agg(pos_id::text order by pos_t desc, pos_id desc))[1],
               (extract(epoch from max(created_at)) * 1000000)::bigint, 'venda', sum(q), null,
               (array_agg(s_depois order by pos_t desc, pos_id desc, created_at desc, id desc))[1],
               (count(distinct ref_id) filter (where ref_raiz = 'venda'))::int, (count(distinct ref_id) filter (where ref_raiz = 'estorno'))::int,
               null::int
          from per where no_per and ref_raiz in ('venda', 'estorno')
         group by data
         -- A mesma ordem do custo refeito: a posição (a raiz) e, dentro dela, a raiz, o estorno e o novo na ordem em que entraram.
         order by pos_us, pos_id, ord_us, id nulls last`),
    );

    // O custo médio depois de cada linha, pela VOLTA a partir do de hoje (a conta inversa da média, `voltaDoCusto`): da mais
    // nova para trás, cada entrada que pondera é desfeita. Onde a volta não chega (o estoque zerou e uma entrada recomeçou o
    // custo), o custo dali para trás é desconhecido — nunca inventado.
    const custoHojeTxt = verValores ? await custoMedioNaLoja(this.db, tenantId, itemId, loja) : null;
    const custoHoje = custoHojeTxt == null ? null : Number(custoHojeTxt);
    // O custo de hoje em ZERO é MEDIDO só quando o razão o explica (EST-R1-90): a última entrada que pondera foi a R$ 0 — a
    // bonificação. Sem isso (o 0 do cadastro, a contagem sem custo, o custo zerado fora do razão) é desconhecido, como antes.
    let zeroMedido = false;
    if (custoHoje === 0) {
      const [ult] = rows(
        await this.db.execute(sql`
          select (m.custo_unitario = 0) as gratis
            from movimento_estoque m
            left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
           where m.tenant_id = ${tenantId} and m.item_id = ${itemId} ${filtroLoja('m', tenantId, loja)}
             and m.tipo = 'entrada' and m.quantidade > 0 and m.custo_unitario is not null
             and coalesce(r.ref_tipo, m.ref_tipo) in (${origensQuePonderam})
           order by coalesce(r.created_at, m.created_at) desc, coalesce(r.id, m.id) desc, m.created_at desc, m.id desc
           limit 1`),
      );
      zeroMedido = ult?.gratis === true;
    }
    const custoDepois = new Map<string, number | null>();
    {
      let c: number | null = custoHoje != null && custoHoje > 0 ? custoHoje : zeroMedido ? 0 : null;
      for (let k = linhas.length - 1; k >= 0; k--) {
        const l = linhas[k];
        const chave = l.k === 'vendas' ? `vendas:${l.data}` : String(l.id);
        custoDepois.set(chave, c);
        // A entrada de fora do período (`fora`) também é desfeita na volta: ela está no meio do razão mostrado (EST-R1-102).
        const pondera =
          l.k !== 'vendas' && l.tipo === 'entrada' && l.custo != null && (ORIGENS_QUE_PONDERAM as readonly string[]).includes(l.ref_raiz);
        if (!pondera || c == null) continue;
        c =
          c > 0
            ? voltaDoCusto(Number(l.s_antes), c, Number(l.q), Number(l.custo))
            : voltaDoCustoZero(Number(l.s_antes), Number(l.q), Number(l.custo), Number(l.gratis_antes ?? 0));
      }
    }

    // A cadeia de cada raiz (as do período e as entradas de fora, que só contam no selo MV-12), dobrada na linha da raiz. A
    // cadeia tem a posição da raiz e o período é pela data DA RAIZ: fica inteira do mesmo lado.
    const porRaiz = new Map<string, any[]>();
    for (const l of linhas)
      if (l.k !== 'vendas') {
        const raiz = l.corrige_id ?? l.id;
        const g = porRaiz.get(raiz) ?? [];
        g.push(l);
        porRaiz.set(raiz, g);
      }
    const raizes = linhas.filter((l) => l.k === 'linha' && !l.corrige_id).map((l) => String(l.id));
    const instantes = await instantesDeContagem(this.db, tenantId, itemId, loja);
    const docs = await this.documentosDasRaizes(tenantId, raizes);
    const autorizados = [...new Set(linhas.map((l) => l.autorizado_por).filter(Boolean))] as string[];
    const nomes = new Map<string, string>(
      autorizados.length
        ? rows(
            await this.db.execute(sql`
              select id::text, nome from colaborador
               where tenant_id = ${tenantId} and id in (${sql.join(autorizados.map((a) => sql`${a}::uuid`), sql`, `)})`),
          ).map((x) => [String(x.id), String(x.nome)])
        : [],
    );

    type Saida = Record<string, any>;
    const exibidas: (Saida & { _us: bigint; _id: string })[] = [];
    // MV-12: a 1ª entrada do período se compara com a última entrada viva com custo ANTES dele (a mesma da lista de produtos,
    // `produtosComEntradaForaDoCusto`) — senão o selo da lista não aparecia na gaveta. "Antes" = antes da primeira linha do
    // período NA ORDEM DO RAZÃO (a mesma `ini` da lista); as entradas de fora que ficam no meio entram pelo laço (`fora`).
    let custoAnterior: number | null = null;
    if (verValores && linhas.length) {
      const [antes] = rows(
        await this.db.execute(sql`
          select m.custo_unitario::float8 as c
            from movimento_estoque m
            left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
           where m.tenant_id = ${tenantId} and m.item_id = ${itemId} ${filtroLoja('m', tenantId, loja)}
             and m.tipo = 'entrada' and m.quantidade > 0 and m.custo_unitario > 0 and m.ref_tipo is distinct from 'correcao_estorno'
             and (coalesce(r.created_at, m.created_at), coalesce(r.id, m.id)) < (
               select coalesce(r2.created_at, m2.created_at), coalesce(r2.id, m2.id)
                 from movimento_estoque m2
                 left join movimento_estoque r2 on r2.id = m2.corrige_id and r2.tenant_id = m2.tenant_id
                where m2.tenant_id = ${tenantId} and m2.item_id = ${itemId} ${filtroLoja('m2', tenantId, loja)}
                  and coalesce(r2.data, m2.data) >= ${inicio}::date
                order by 1, 2
                limit 1)
             and not exists (
               select 1 from movimento_estoque x
                where x.tenant_id = m.tenant_id and x.ref_tipo = 'correcao_estorno' and x.ref_id = m.id and x.item_id = m.item_id)
           order by coalesce(r.created_at, m.created_at) desc, coalesce(r.id, m.id) desc, m.created_at desc, m.id desc
           limit 1`),
      );
      custoAnterior = antes ? Number(antes.c) : null;
    }
    for (const l of linhas) {
      if (l.k === 'vendas') {
        const linha: Saida = {
          id: `vendas:${l.data}`,
          tipo: 'vendas',
          origem: 'venda',
          data: l.data,
          criadoEm: l.criado,
          quantidade: Number(l.q),
          vendas: Number(l.vendas) || 0,
          estornos: Number(l.estornos) || 0,
          saldoDepois: Number(l.s_depois),
          acoes: { corrigir: false, desfazer: false, soCusto: false, bloqueio: RECUSA_DA_ORIGEM.venda },
        };
        if (verValores) linha.custoMedioDepois = custoDepois.get(`vendas:${l.data}`) ?? null;
        exibidas.push({ ...linha, _us: BigInt(l.pos_us), _id: String(l.pos_id) });
        continue;
      }
      if (l.corrige_id) continue; // a linha da correção entra dobrada na da raiz
      const cadeia = (porRaiz.get(String(l.id)) ?? []).map((x) =>
        lerLinha({ ...x, unidade_id: null, item_id: itemId }),
      );
      const est = estadoDaCadeia(String(l.id), cadeia);
      if (!est.raiz) continue;
      if (l.k === 'fora') {
        // A entrada de fora do período no meio do razão mostrado: não aparece, mas é a "anterior" da seguinte (MV-12).
        if (verValores && est.raiz.tipo === 'entrada' && est.viva?.custo != null && est.viva.custo > 0) custoAnterior = est.viva.custo;
        continue;
      }
      const ultimaDaPosicao = porRaiz.get(String(l.id))!.slice(-1)[0];
      const { especie, recusa } = especieDaRaiz(est.raiz);
      const viva = est.viva;
      const doc = docs.get(String(l.id));
      const contado =
        especie === 'contagem'
          ? doc?.contado ?? null
          : especie === 'contado'
            ? Number(l.s_antes) + (viva ? Number(viva.quantidade) : 0)
            : null;
      const depois = recusa ? null : contagemDepois(instantes, { id: String(l.id), ref_id: est.raiz.ref_id, us: BigInt(l.pos_us) });
      const acoes = acoesDaRaiz(recusa, viva, depois, especie, verValores);
      const linha: Saida = {
        id: String(l.id),
        tipo: est.raiz.tipo,
        origem: est.raiz.ref_tipo ?? 'manual',
        data: est.raiz.data,
        criadoEm: est.raiz.criado,
        quantidade: viva ? viva.quantidade : 0,
        documento: doc?.texto ?? null,
        motivo: est.raiz.motivo,
        linhaViva: viva?.id ?? null,
        saldoDepois: Number(ultimaDaPosicao.s_depois),
        ...(contado != null ? { contado } : {}),
        correcao: correcaoDaCadeia(est, verValores, nomes),
        acoes,
      };
      if (verValores) {
        linha.custoUnitario = viva ? viva.custo : null;
        linha.custoMedioDepois = custoDepois.get(String(ultimaDaPosicao.id)) ?? null;
        // MV-12: a entrada com custo abaixo da metade ou acima do dobro da entrada anterior (com custo) ganha o selo.
        if (est.raiz.tipo === 'entrada' && viva?.custo != null && viva.custo > 0) {
          if (custoForaDaFaixa(custoAnterior, viva.custo)) linha.custoForaDaFaixa = true;
          custoAnterior = viva.custo;
        }
      }
      exibidas.push({ ...linha, _us: BigInt(l.pos_us), _id: String(l.pos_id) });
    }

    // A busca vale para o período inteiro (EST-R1-103): o título, o documento, o motivo, o motivo da correção e quem liberou,
    // sem acento e sem caixa (`movimentacoes-busca.ts` — o título é o mesmo da tela). As contagens por tipo são as da busca; o
    // filtro do tipo e a página, depois (a lista vem da mais nova para trás).
    const achadas = termo ? exibidas.filter((x) => textoDaBusca(x as any).includes(termo)) : exibidas;
    const contagens = {
      todas: achadas.length,
      entradas: achadas.filter((x) => x.tipo === 'entrada').length,
      saidas: achadas.filter((x) => x.tipo === 'saida' || x.tipo === 'vendas').length,
      ajustes: achadas.filter((x) => x.tipo === 'ajuste').length,
      corrigidas: achadas.filter((x) => x.correcao).length,
    };
    const doTipo = achadas.filter((x) =>
      tipo === 'todas'
        ? true
        : tipo === 'entradas'
          ? x.tipo === 'entrada'
          : tipo === 'saidas'
            ? x.tipo === 'saida' || x.tipo === 'vendas'
            : tipo === 'ajustes'
              ? x.tipo === 'ajuste'
              : !!x.correcao,
    );
    doTipo.reverse();
    const antes = cursor ? doTipo.filter((x) => x._us < cursor!.us || (x._us === cursor!.us && x._id < cursor!.id)) : doTipo;
    const pagina = todas ? antes : antes.slice(0, limite);
    const ultima = pagina[pagina.length - 1];
    const saldoAtual = await this.saldoNaLoja(this.db, tenantId, itemId, loja);
    return {
      item: { id: item.id, nome: item.nome, unidade: item.unidade },
      loja,
      saldoAtual,
      ...(verValores ? { custoMedioAtual: custoHoje } : {}),
      dias,
      desde: inicio,
      busca,
      tipo,
      contagens,
      linhas: pagina.map(({ _us, _id, ...resto }) => resto),
      proximo: !todas && antes.length > limite && ultima ? `${ultima._us}|${ultima._id}` : null,
    };
  }

  /** O documento de cada raiz (o pedido, a nota, a contagem) e o contado da contagem. */
  private async documentosDasRaizes(tenantId: string, ids: string[]) {
    const out = new Map<string, { texto: string | null; contado: number | null }>();
    if (!ids.length) return out;
    const r = rows(
      await this.db.execute(sql`
        select m.id::text as id, m.ref_tipo, cl.nome as lista, coalesce(f1.nome, '') as forn_lista,
               rc.nota_ref, coalesce(f2.nome, '') as forn_nota, ctl.nome as contagem, cti.contado::float8 as contado
          from movimento_estoque m
          left join compra_item ci on m.ref_tipo = 'compra_item' and ci.id = m.ref_id and ci.tenant_id = m.tenant_id
          -- Toda junção casa a empresa (V130): o fornecedor ligado por id de outra empresa não mostra o nome dela.
          left join compra_lista cl on cl.id = ci.lista_id and cl.tenant_id = m.tenant_id
          left join fornecedor f1 on f1.id = coalesce(ci.fornecedor_id, cl.fornecedor_id) and f1.tenant_id = m.tenant_id
          left join recebimento_item ri on m.ref_tipo = 'recebimento_item' and ri.id = m.ref_id and ri.tenant_id = m.tenant_id
          left join recebimento rc on rc.id = ri.recebimento_id and rc.tenant_id = m.tenant_id
          left join fornecedor f2 on f2.id = rc.fornecedor_id and f2.tenant_id = m.tenant_id
          left join contagem_item cti on m.ref_tipo = 'contagem_item' and cti.id = m.ref_id and cti.tenant_id = m.tenant_id
          left join contagem_execucao ce on ce.id = cti.execucao_id and ce.tenant_id = m.tenant_id
          left join contagem_lista ctl on ctl.id = ce.lista_id and ctl.tenant_id = m.tenant_id
         where m.tenant_id = ${tenantId} and m.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`),
    );
    for (const x of r) {
      let texto: string | null = null;
      if (x.ref_tipo === 'compra_item') texto = `Pedido "${x.lista ?? 'sem nome'}"${x.forn_lista ? ` · ${x.forn_lista}` : ''}`;
      else if (x.ref_tipo === 'recebimento_item')
        texto = `Nota ${x.nota_ref ? `NF ${x.nota_ref}` : 'sem número'}${x.forn_nota ? ` · ${x.forn_nota}` : ''}`;
      else if (x.ref_tipo === 'contagem_item') texto = `Contagem "${x.contagem ?? 'sem nome'}"`;
      else if (x.ref_tipo === 'saldo_contado') texto = 'Acerto pelo saldo contado';
      else if (x.ref_tipo === 'producao') texto = 'Produção';
      else if (x.ref_tipo === 'desperdicio') texto = 'Perda (desperdício)';
      else if (x.ref_tipo === 'doacao') texto = 'Doação';
      else if (x.ref_tipo === 'ajuste') texto = 'Importação por planilha';
      else if (x.ref_tipo === 'correcao_nota') texto = 'Correção de nota (suporte do Regem)';
      out.set(String(x.id), { texto, contado: x.contado == null ? null : Number(x.contado) });
    }
    return out;
  }

  // ------------------------------------------------------------------ pela origem: o documento (M3) -------------------------

  /**
   * OS LANÇAMENTOS DE UM DOCUMENTO (M3 — "Pela nota e pela contagem" do protótipo): o pedido (Estoque › Pedidos), a nota avulsa
   * (Estoque › Recebimento) ou uma contagem (Estoque › Contagem), item a item. Cada item traz a linha no MESMO formato da gaveta
   * Movimentações (`listar`): a linha viva, a correção, o contado, o selo do custo (MV-12) e o que ela permite (`acoes`, a mesma
   * régua — `acoesDaRaiz`). O item da contagem que BATEU não tem lançamento: a linha vem com `semLancamento` e se corrige pela
   * rota da contagem (`corrigirItemDaContagem`), com as recusas dela. Pedido e nota dizem se o recebimento inteiro ainda se
   * desfaz (MV-9). Consultas pelo documento inteiro — nada de uma por item (V39/V166). Sem "Ver valores em R$", nenhum valor
   * em R$ sai.
   */
  async lancamentosDoDocumento(tenantId: string, q: { tipo?: string; id?: string }, atual: string | null, verValores: boolean) {
    const tipo = String(q.tipo ?? '');
    if (tipo !== 'pedido' && tipo !== 'nota' && tipo !== 'contagem')
      throw new BadRequestException('Informe o tipo do documento: pedido, nota ou contagem.');
    const naoAchou = () =>
      new NotFoundException(tipo === 'pedido' ? 'Pedido não encontrado.' : tipo === 'nota' ? 'Nota não encontrada.' : 'Contagem não encontrada.');
    const id = String(q.id ?? '');
    if (!UUID.test(id)) throw naoAchou();
    const lojas = await contarLojas(this.db, tenantId);
    if (lojas > 1 && !atual)
      throw new BadRequestException({
        statusCode: 400,
        code: 'LOJA_OBRIGATORIA',
        message: 'Escolha a loja no topo da tela: o saldo e o custo são de cada loja.',
      });
    const loja = lojas > 1 ? atual : null;

    // O CABEÇALHO e as LINHAS do documento.
    type LinhaDoc = {
      id: string;
      item_id: string;
      esperado: number | null;
      recebido: number | null;
      divergencia: string | null;
      contado: number | null;
      contado_em: string | null;
      us: string | null;
      recontar: string | null;
    };
    let cab: { nome: string; situacao: 'recebido' | 'aberto' | 'concluida' | 'aberta'; data: string | null; fornecedor: string | null; unidade: string | null };
    let linhasDoc: LinhaDoc[];
    const refTipo = tipo === 'pedido' ? ('compra_item' as const) : tipo === 'nota' ? ('recebimento_item' as const) : ('contagem_item' as const);
    if (tipo === 'contagem') {
      const [c] = rows(
        await this.db.execute(sql`
          select ce.status, ce.data::text as data, cl.nome, cl.unidade_id::text as unidade_id
            from contagem_execucao ce
            join contagem_lista cl on cl.id = ce.lista_id and cl.tenant_id = ce.tenant_id
           where ce.id = ${id} and ce.tenant_id = ${tenantId}`),
      );
      if (!c) throw naoAchou();
      cab = {
        nome: String(c.nome ?? 'Contagem sem nome'),
        situacao: c.status === 'concluida' ? 'concluida' : 'aberta',
        data: c.data ?? null,
        fornecedor: null,
        unidade: c.unidade_id ?? null,
      };
      // O ESPERADO DA LINHA é a base que o fechamento usou (H5 da auditoria do Estoque, rodada 2 de 07/12/2026 — EST-R1-92, V74): o
      // saldo no instante da leitura (`saldo_esperado`); na linha gravada antes da coluna, o da abertura. Antes a gaveta do
      // documento mostrava o saldo da ABERTURA — 10 kg abertos, saída de 2 kg antes da leitura, 8 contados: "esperado 10, contado 8"
      // num item que bateu (o fechamento não ajustou nada). A mesma régua de `sqlDiferencaDaLeitura` (contagem/diferenca-da-leitura).
      linhasDoc = rows(
        await this.db.execute(sql`
          select ci.id::text as id, ci.item_id::text as item_id, coalesce(ci.saldo_esperado, ci.saldo_sistema)::float8 as esperado, null::float8 as recebido,
                 null::text as divergencia, ci.contado::float8 as contado, ci.contado_em::text as contado_em,
                 (extract(epoch from ci.contado_em) * 1000000)::bigint::text as us, ci.recontar_motivo as recontar
            from contagem_item ci
           where ci.execucao_id = ${id} and ci.tenant_id = ${tenantId}
           order by ci.created_at, ci.id`),
      ) as LinhaDoc[];
    } else if (tipo === 'pedido') {
      const [l] = rows(
        await this.db.execute(sql`
          select l.nome, l.status, l.recebida_em::text as recebida_em, l.unidade_id::text as unidade_id, f.nome as fornecedor
            from compra_lista l
            left join fornecedor f on f.id = l.fornecedor_id and f.tenant_id = l.tenant_id
           where l.id = ${id} and l.tenant_id = ${tenantId} and l.deleted_at is null`),
      );
      if (!l) throw naoAchou();
      cab = {
        nome: String(l.nome ?? 'Pedido sem nome'),
        situacao: l.status === 'recebida' ? 'recebido' : 'aberto',
        data: l.recebida_em ?? null,
        fornecedor: l.fornecedor ?? null,
        unidade: l.unidade_id ?? null,
      };
      linhasDoc = rows(
        await this.db.execute(sql`
          select ci.id::text as id, ci.item_id::text as item_id, ci.quantidade::float8 as esperado, ci.qtd_recebida::float8 as recebido,
                 ci.divergencia, null::float8 as contado, null::text as contado_em, null::text as us, null::text as recontar
            from compra_item ci
           where ci.lista_id = ${id} and ci.tenant_id = ${tenantId}
           order by ci.created_at, ci.id`),
      ) as LinhaDoc[];
    } else {
      const [r] = rows(
        await this.db.execute(sql`
          select r.nota_ref, r.status, r.data::text as data, r.unidade_id::text as unidade_id, f.nome as fornecedor
            from recebimento r
            left join fornecedor f on f.id = r.fornecedor_id and f.tenant_id = r.tenant_id
           where r.id = ${id} and r.tenant_id = ${tenantId} and r.deleted_at is null`),
      );
      if (!r) throw naoAchou();
      cab = {
        nome: r.nota_ref ? `NF ${r.nota_ref}` : 'Nota sem número',
        situacao: r.status === 'conferido' ? 'recebido' : 'aberto',
        data: r.data ?? null,
        fornecedor: r.fornecedor ?? null,
        unidade: r.unidade_id ?? null,
      };
      linhasDoc = rows(
        await this.db.execute(sql`
          select ri.id::text as id, ri.item_id::text as item_id, ri.qtd_esperada::float8 as esperado, ri.qtd_recebida::float8 as recebido,
                 ri.divergencia, null::float8 as contado, null::text as contado_em, null::text as us, null::text as recontar
            from recebimento_item ri
           where ri.recebimento_id = ${id} and ri.tenant_id = ${tenantId}
           order by ri.created_at, ri.id`),
      ) as LinhaDoc[];
    }
    // Com duas lojas ou mais, o documento de OUTRA loja não existe para esta tela (a mesma recusa do desfazer).
    if (lojas > 1 && cab.unidade && cab.unidade !== atual) throw naoAchou();
    const textoDoDoc =
      tipo === 'pedido'
        ? `Pedido "${cab.nome}"${cab.fornecedor ? ` · ${cab.fornecedor}` : ''}`
        : tipo === 'nota'
          ? `Nota ${cab.nome === 'Nota sem número' ? 'sem número' : cab.nome}${cab.fornecedor ? ` · ${cab.fornecedor}` : ''}`
          : `Contagem "${cab.nome}"`;

    // OS PRODUTOS (nome, unidade da lista, conversões — o atalho da embalagem do "Corrigir") e as CADEIAS, de uma vez.
    const itemIds = [...new Set(linhasDoc.map((l) => l.item_id))];
    const listaItens = itemIds.length ? sql.join(itemIds.map((i) => sql`${i}::uuid`), sql`, `) : null;
    const produtos = new Map<string, { id: string; nome: string; unidade: string; conversoes: { unidadeDe: string; fator: number; unidadePara: string }[]; excluido: boolean }>();
    if (listaItens) {
      for (const p of rows(
        await this.db.execute(sql`
          select i.id::text as id, i.nome, i.unidade_medida as unidade, i.deleted_at is not null as excluido
            from item_estoque i where i.tenant_id = ${tenantId} and i.id in (${listaItens})`),
      ))
        produtos.set(String(p.id), {
          id: String(p.id),
          nome: String(p.nome),
          unidade: normalizarUnidade(p.unidade) ?? String(p.unidade ?? ''),
          conversoes: [],
          excluido: !!p.excluido,
        });
      for (const c of rows(
        await this.db.execute(sql`
          select c.item_id::text as item_id, c.unidade_de, c.fator::float8 as fator, c.unidade_para
            from item_conversao c where c.tenant_id = ${tenantId} and c.item_id in (${listaItens})
           order by c.created_at, c.id`),
      ))
        produtos.get(String(c.item_id))?.conversoes.push({
          unidadeDe: normalizarUnidade(c.unidade_de) ?? String(c.unidade_de),
          fator: Number(c.fator),
          unidadePara: normalizarUnidade(c.unidade_para) ?? String(c.unidade_para),
        });
    }
    const cadeias = await cadeiasDoDocumento(this.db, tenantId, refTipo, linhasDoc.map((l) => l.id));
    const estados = new Map([...cadeias].map(([refId, { raiz, linhas }]) => [refId, estadoDaCadeia(raiz.id, linhas)]));
    // O instante de cada raiz em microssegundos, do banco (o texto da data perde a precisão; a contagem compara pelo µs).
    const raizIds = [...cadeias.values()].map(({ raiz }) => raiz.id);
    const usDaRaiz = new Map<string, bigint>(
      raizIds.length
        ? rows(
            await this.db.execute(sql`
              select id::text as id, (extract(epoch from created_at) * 1000000)::bigint::text as us from movimento_estoque
               where tenant_id = ${tenantId} and id in (${sql.join(raizIds.map((i) => sql`${i}::uuid`), sql`, `)})`),
          ).map((x) => [String(x.id), BigInt(x.us)])
        : [],
    );
    const instantes = await instantesDeContagemDosItens(this.db, tenantId, itemIds, loja);
    const autorizados = [
      ...new Set([...estados.values()].map((e) => e.ultimaCorrecao?.autorizado_por).filter((a): a is string => !!a)),
    ];
    const nomes = new Map<string, string>(
      autorizados.length
        ? rows(
            await this.db.execute(sql`
              select id::text, nome from colaborador
               where tenant_id = ${tenantId} and id in (${sql.join(autorizados.map((a) => sql`${a}::uuid`), sql`, `)})`),
          ).map((x) => [String(x.id), String(x.nome)])
        : [],
    );
    // MV-12: o custo da entrada viva ANTERIOR (com custo) de cada raiz da nota — a mesma comparação da gaveta.
    const custoAntes = verValores
      ? await this.custoAnteriorDasRaizes(
          tenantId,
          [...estados.values()].filter((e) => e.raiz && e.viva && e.raiz.tipo === 'entrada').map((e) => ({ raiz: e.raiz!.id, item: e.raiz!.item_id })),
          loja,
        )
      : new Map<string, number | null>();
    // A CONTAGEM QUE BATEU (sem lançamento): o saldo do razão no instante do contado, de uma vez — diferente do contado, a
    // contagem foi registrada sem ajustar o estoque (a mesma recusa de `corrigirContagemQueBateu`).
    const semLancamento = linhasDoc.filter((l) => tipo === 'contagem' && !cadeias.has(l.id) && l.contado != null && l.contado_em && !l.recontar);
    const baseDaContagem = await this.saldoNoInstanteDaContagem(tenantId, semLancamento, loja);

    let algumaDepois: { nome: string; em: string } | null = null;
    const itens = linhasDoc.map((l) => {
      const p = produtos.get(l.item_id) ?? { id: l.item_id, nome: '', unidade: '', conversoes: [], excluido: false };
      const base: Record<string, any> = {
        id: l.id,
        produto: { id: p.id, nome: p.nome, unidade: p.unidade, conversoes: p.conversoes },
        esperado: l.esperado,
        ...(tipo === 'contagem' ? { contado: l.contado } : { recebido: l.recebido, divergencia: l.divergencia }),
      };
      const est = estados.get(l.id);
      if (est?.raiz) {
        const { especie, recusa } = especieDaRaiz(est.raiz);
        const viva = est.viva;
        const depois = recusa
          ? null
          : contagemDepois(instantes.get(l.item_id) ?? [], { id: est.raiz.id, ref_id: est.raiz.ref_id, us: usDaRaiz.get(est.raiz.id) ?? BigInt(0) });
        if (depois && viva?.tipo === 'entrada' && (!algumaDepois || depois.em > algumaDepois.em)) algumaDepois = { nome: p.nome, em: depois.em };
        const linha: Record<string, any> = {
          id: est.raiz.id,
          tipo: est.raiz.tipo,
          origem: est.raiz.ref_tipo ?? 'manual',
          data: est.raiz.data,
          criadoEm: est.raiz.criado,
          quantidade: viva ? viva.quantidade : 0,
          documento: textoDoDoc,
          motivo: est.raiz.motivo,
          linhaViva: viva?.id ?? null,
          ...(especie === 'contagem' && l.contado != null ? { contado: l.contado } : {}),
          correcao: correcaoDaCadeia(est, verValores, nomes),
          acoes: acoesDaRaiz(recusa, viva, depois, especie, verValores),
        };
        if (verValores) {
          linha.custoUnitario = viva ? viva.custo : null;
          if (est.raiz.tipo === 'entrada' && viva?.custo != null && viva.custo > 0 && custoForaDaFaixa(custoAntes.get(est.raiz.id) ?? null, viva.custo))
            linha.custoForaDaFaixa = true;
        }
        return { ...base, linha };
      }
      // Sem lançamento: o pedido e a nota não deram entrada (não veio, quantidade zero, ainda não recebido); a contagem não
      // contou o item ou ele BATEU.
      if (tipo !== 'contagem' || l.contado == null || !l.contado_em) return { ...base, linha: null };
      let bloqueio: string | undefined;
      if (cab.situacao !== 'concluida') bloqueio = 'A contagem ainda está aberta: corrija o número na própria contagem antes de concluí-la.';
      else if (l.recontar)
        bloqueio = 'Esta leitura pediu recontagem e não ajustou o estoque: corrigir o contado não muda o saldo. Conte de novo ou lance um ajuste em "＋ Lançar movimento".';
      else if (p.excluido) bloqueio = 'O produto foi excluído: a contagem dele não se corrige.';
      else if (Math.abs((baseDaContagem.get(l.id) ?? 0) - Number(l.contado)) > 1e-6)
        bloqueio = 'A contagem foi registrada sem ajustar o estoque: corrigir o contado não muda o saldo. Para acertar, lance um ajuste em "＋ Lançar movimento".';
      else {
        const depois = contagemDepois(instantes.get(l.item_id) ?? [], { id: l.id, ref_id: l.id, us: BigInt(l.us ?? '0') });
        if (depois) bloqueio = textoDaContagemDepois(depois.em);
      }
      return {
        ...base,
        linha: {
          id: l.id,
          tipo: 'ajuste',
          origem: 'contagem_item',
          data: cab.data,
          criadoEm: l.contado_em,
          quantidade: 0,
          documento: textoDoDoc,
          motivo: null,
          linhaViva: l.id,
          contado: Number(l.contado),
          correcao: null,
          semLancamento: true,
          acoes: bloqueio ? { corrigir: false, desfazer: false, soCusto: false, bloqueio } : { corrigir: true, desfazer: false, soCusto: false },
        },
      };
    });

    // MV-9: o recebimento inteiro se desfaz enquanto o documento está recebido e nenhum produto dele foi contado depois.
    let desfazerTudo: AcoesDaLinha | null = null;
    if (tipo !== 'contagem') {
      const depois = algumaDepois as { nome: string; em: string } | null;
      if (cab.situacao !== 'recebido')
        desfazerTudo = {
          corrigir: false,
          desfazer: false,
          soCusto: false,
          bloqueio: tipo === 'pedido' ? 'Este pedido não está recebido: não há recebimento para desfazer.' : 'Esta nota não está confirmada: não há recebimento para desfazer.',
        };
      else if (depois)
        desfazerTudo = {
          corrigir: false,
          desfazer: false,
          soCusto: false,
          bloqueio: `Houve contagem de "${depois.nome}" depois deste recebimento (${dataBR(depois.em)}): o recebimento inteiro não se desfaz mais, porque a contagem já acertou o saldo. O custo de cada item ainda se corrige.`,
        };
      else desfazerTudo = { corrigir: false, desfazer: true, soCusto: false };
    }
    return {
      documento: { tipo, id, nome: cab.nome, texto: textoDoDoc, situacao: cab.situacao, data: cab.data, fornecedor: cab.fornecedor },
      loja,
      itens,
      ...(desfazerTudo ? { desfazerTudo } : {}),
    };
  }

  /**
   * O custo da entrada viva ANTERIOR (com custo) de cada raiz, no mesmo produto e na mesma loja (MV-12, "da anterior"): a
   * entrada que ninguém estornou, a correção na posição da raiz (a mesma ordem da gaveta). Uma consulta para todas as raízes —
   * `lag` sobre as entradas dos produtos do documento (V166: agregar uma vez, nunca uma consulta por linha).
   */
  private async custoAnteriorDasRaizes(tenantId: string, raizes: { raiz: string; item: string }[], loja: string | null) {
    const out = new Map<string, number | null>();
    if (!raizes.length) return out;
    const itens = [...new Set(raizes.map((r) => r.item))];
    const ids = new Set(raizes.map((r) => r.raiz));
    const r = rows(
      await this.db.execute(sql`
        with e as (
          select m.item_id, coalesce(m.corrige_id, m.id) as raiz, m.custo_unitario::float8 as c,
                 coalesce(r.created_at, m.created_at) as pos_t, coalesce(r.id, m.id) as pos_id, m.created_at, m.id
            from movimento_estoque m
            left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
           where m.tenant_id = ${tenantId} and m.item_id in (${sql.join(itens.map((i) => sql`${i}::uuid`), sql`, `)})
             ${filtroLoja('m', tenantId, loja)}
             and m.tipo = 'entrada' and m.quantidade > 0 and m.custo_unitario > 0
             and m.ref_tipo is distinct from 'correcao_estorno'
             and coalesce(r.ref_tipo, m.ref_tipo) is distinct from 'venda' and coalesce(r.ref_tipo, m.ref_tipo) is distinct from 'estorno'
             and not exists (
               select 1 from movimento_estoque x
                where x.tenant_id = m.tenant_id and x.ref_tipo = 'correcao_estorno' and x.ref_id = m.id and x.item_id = m.item_id)
        )
        select raiz::text as raiz, lag(c) over (partition by item_id order by pos_t, pos_id, created_at, id) as antes
          from e`),
    );
    for (const x of r) if (ids.has(String(x.raiz))) out.set(String(x.raiz), x.antes == null ? null : Number(x.antes));
    return out;
  }

  /** O saldo do razão de cada produto no instante em que o item da contagem foi contado (a base da contagem que bateu). */
  private async saldoNoInstanteDaContagem(
    tenantId: string,
    linhas: { id: string; item_id: string; contado_em: string | null }[],
    loja: string | null,
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!linhas.length) return out;
    const valores = sql.join(
      linhas.map((l) => sql`(${l.id}::uuid, ${l.item_id}::uuid, ${String(l.contado_em)}::timestamptz)`),
      sql`, `,
    );
    const r = rows(
      await this.db.execute(sql`
        select v.ci::text as ci,
               coalesce(sum(case m.tipo when 'entrada' then m.quantidade when 'saida' then -m.quantidade else m.quantidade end), 0)::float8 as s
          from (values ${valores}) as v(ci, item_id, t)
          join movimento_estoque m on m.tenant_id = ${tenantId} and m.item_id = v.item_id ${filtroLoja('m', tenantId, loja)}
          left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
         where coalesce(r.created_at, m.created_at) <= v.t
         group by v.ci`),
    );
    for (const l of linhas) out.set(l.id, 0);
    for (const x of r) out.set(String(x.ci), Number(x.s));
    return out;
  }

  private async saldoNaLoja(exec: any, tenantId: string, itemId: string, loja: string | null): Promise<number> {
    const [s] = rows(
      await exec.execute(sql`
        select coalesce(sum(case m.tipo when 'entrada' then m.quantidade when 'saida' then -m.quantidade else m.quantidade end), 0)::float8 as s
          from movimento_estoque m
         where m.tenant_id = ${tenantId} and m.item_id = ${itemId} ${filtroLoja('m', tenantId, loja)}`),
    );
    return Number(s?.s ?? 0);
  }

  // ------------------------------------------------------------------ corrigir e desfazer -----------------------------------

  async corrigir(tenantId: string, id: string, corpo: unknown, atual: string | null, ator: Ator) {
    const dto = await lerCorpo(CorrigirMovimentoDto, corpo);
    return this.executar(tenantId, id, dto, atual, ator, 'corrigir');
  }

  async desfazer(tenantId: string, id: string, corpo: unknown, atual: string | null, ator: Ator) {
    const dto = await lerCorpo(DesfazerMovimentoDto, corpo);
    return this.executar(tenantId, id, dto as CorrigirMovimentoDto, atual, ator, 'desfazer');
  }

  private async raizDe(exec: any, tenantId: string, id: string): Promise<{ raiz: string; item: string } | null> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
    const [r] = rows(
      await exec.execute(sql`
        select coalesce(corrige_id, id)::text as raiz, item_id::text as item
          from movimento_estoque where id = ${id} and tenant_id = ${tenantId}`),
    );
    return r ? { raiz: String(r.raiz), item: String(r.item) } : null;
  }

  private async lerCadeia(exec: any, tenantId: string, raizId: string): Promise<LinhaDoRazao[]> {
    return rows(
      await exec.execute(sql`
        select ${COLUNAS_DA_LINHA}
          from movimento_estoque m
         where m.tenant_id = ${tenantId} and (m.id = ${raizId} or m.corrige_id = ${raizId})
         order by m.created_at, m.id`),
    ).map(lerLinha);
  }

  /**
   * O lote que a entrada da nota ou do pedido criou (o de `compra_item_id`, ou o da nota avulsa com o mesmo produto) — o MAIS
   * NOVO (M1b): o documento desfeito e recebido de novo deixa o lote da 1ª leitura zerado e cria outro; a linha viva é a da nova
   * leitura, e o lote dela é o novo. Na nota avulsa com o mesmo produto em duas linhas, dentro da mesma confirmação (o mesmo
   * `created_at`), vence o lote da quantidade da linha.
   */
  private async loteDaEntrada(exec: any, tenantId: string, raiz: LinhaDoRazao): Promise<{ id: string; validade: string | null } | null> {
    if (raiz.ref_tipo === 'compra_item' && raiz.ref_id) {
      const [l] = rows(
        await exec.execute(sql`
          select id::text, validade::text from lote
           where tenant_id = ${tenantId} and compra_item_id = ${raiz.ref_id} and item_id = ${raiz.item_id} and deleted_at is null
           order by created_at desc, id desc limit 1`),
      );
      return l ? { id: String(l.id), validade: l.validade ?? null } : null;
    }
    if (raiz.ref_tipo === 'recebimento_item' && raiz.ref_id) {
      const [l] = rows(
        await exec.execute(sql`
          select l.id::text, l.validade::text from lote l
            join recebimento_item ri on ri.id = ${raiz.ref_id} and ri.tenant_id = ${tenantId}
           where l.tenant_id = ${tenantId} and l.recebimento_id = ri.recebimento_id and l.item_id = ri.item_id and l.deleted_at is null
           order by l.created_at desc, (l.quantidade = ri.qtd_recebida) desc, l.id desc limit 1`),
      );
      return l ? { id: String(l.id), validade: l.validade ?? null } : null;
    }
    return null;
  }

  private async executar(tenantId: string, id: string, dto: CorrigirMovimentoDto, atual: string | null, ator: Ator, acao: Acao) {
    const previa = dto.previa === true;
    const motivo = dto.motivo.trim();
    if (motivo.length < 3) throw new BadRequestException('Escreva o motivo da correção (3 letras ou mais).');
    if (!previa && !dto.chave) throw new BadRequestException('Falta a chave da correção: feche e abra a gaveta de novo.');
    const verValores = !!ator.permissoes?.ver_financeiro;
    if (!verValores && dto.custoUnitario !== undefined)
      throw new ForbiddenException('Sem "Ver valores em R$" o custo não se corrige: corrija só a quantidade.');
    const achado = await this.raizDe(this.db, tenantId, id);
    if (!achado) throw new NotFoundException('Lançamento não encontrado.');

    // A SENHA de quem libera (MV-3, MV-4), antes de tudo e na transação DELA: o erro grava a tentativa, que a recusa seguinte não
    // pode desfazer. A prévia não pede senha (só calcula e desfaz).
    const liberou = previa
      ? null
      : await autorizarComTentativas(this.db, this.auditoria, tenantId, ator, dto.senha, {
          unidadeId: atual,
          entidadeTipo: 'movimento_estoque',
          entidadeId: achado.raiz,
        });

    const ids = previa
      ? { e: randomUUID(), n: randomUUID() }
      : { e: uuidDeChave('correcao-estorno', tenantId, dto.chave!), n: uuidDeChave('correcao-nova', tenantId, dto.chave!) };

    let resultado: any;
    try {
      resultado = await this.naTransacao(async (tx) => {
        await travarInsumos(tx, tenantId, [achado.item]);
        const cadeia = await this.lerCadeia(tx, tenantId, achado.raiz);
        const est = estadoDaCadeia(achado.raiz, cadeia);
        if (!est.raiz) throw new NotFoundException('Lançamento não encontrado.');

        // O REENVIO da mesma intenção (V149): lido depois da trava, já vê o que o 1º envio gravou.
        if (!previa) {
          const jaE = cadeia.find((l) => l.id === ids.e);
          const jaN = cadeia.find((l) => l.id === ids.n) ?? null;
          if (jaE) return this.repeticao(tenantId, tx, dto, acao, motivo, est, jaE, jaN, cadeia);
          const outra = rows(await tx.execute(sql`select corrige_id::text as raiz from movimento_estoque where id = ${ids.e} and tenant_id = ${tenantId}`))[0];
          if (outra)
            throw new ConflictException({
              statusCode: 409,
              code: 'CHAVE_DE_OUTRA_CORRECAO',
              message: 'Esta correção já foi usada em outro lançamento. Feche, abra de novo e corrija outra vez.',
            });
        }

        const { especie, recusa } = especieDaRaiz(est.raiz);
        if (recusa) throw new BadRequestException({ statusCode: 400, code: 'ORIGEM_NAO_CORRIGE', message: recusa });
        if (!est.viva) throw new ConflictException({ statusCode: 409, code: 'JA_DESFEITO', message: 'Este lançamento já foi desfeito.' });
        const viva = est.viva;
        if (viva.id !== dto.linhaVista)
          throw new ConflictException({
            statusCode: 409,
            code: 'LANCAMENTO_MUDOU',
            message: 'Este lançamento foi corrigido por outra pessoa depois que a gaveta abriu. Nada foi gravado: confira o de agora e corrija de novo.',
            details: { linhaViva: viva.id, quantidade: viva.quantidade, ...(verValores ? { custoUnitario: viva.custo } : {}) },
          });

        // A LOJA: com duas lojas ou mais, a do topo da tela tem de ser a do lançamento.
        const lojas = await contarLojas(tx, tenantId);
        if (lojas > 1 && !atual)
          throw new BadRequestException({
            statusCode: 400,
            code: 'LOJA_OBRIGATORIA',
            message: 'Escolha a loja no topo da tela: o saldo e o custo são de cada loja.',
          });
        if (lojas > 1 && viva.unidade_id !== atual) throw new NotFoundException('Lançamento não encontrado nesta loja.');
        const loja = lojas > 1 ? atual : null;

        const [item] = rows(
          await tx.execute(sql`
            select nome, unidade_medida as unidade, deleted_at is not null as excluido
              from item_estoque where id = ${est.raiz.item_id} and tenant_id = ${tenantId}`),
        );
        if (!item || item.excluido) throw new BadRequestException('O produto foi excluído: os lançamentos dele não se corrigem.');
        // A UNIDADE QUE A PESSOA VIU (EST-R1-23): trocada no cadastro depois de a gaveta abrir, a quantidade digitada era outra.
        if (dto.unidade !== undefined) {
          const daLista = (u: unknown) => normalizarUnidade(u) ?? (typeof u === 'string' ? u.trim() : '');
          if (daLista(item.unidade) !== daLista(dto.unidade))
            throw new ConflictException({
              statusCode: 409,
              code: 'UNIDADE_MUDOU',
              message: `A unidade de "${item.nome}" mudou para "${daLista(item.unidade)}" depois que a gaveta abriu: nada foi gravado. Feche, abra de novo e corrija em "${daLista(item.unidade)}".`,
              details: { unidade: daLista(item.unidade) },
            });
        }

        // O CERTO, campo a campo pela espécie (V158: o campo que não cabe nesta espécie é 400, nunca ignorado).
        const qViva = viva.quantidade;
        const custoViva = viva.custo;
        let qNova: number | null = null;
        let custoNova: number | null = custoViva;
        let contagemItemId: string | null = null;
        let contadoNovo: number | null = null;
        let contadoAntes: number | null = null;
        if (acao === 'corrigir') {
          const proibido = (campo: string, frase: string) => {
            throw new BadRequestException({ statusCode: 400, code: 'CAMPO_NAO_CABE', message: frase, details: { campo } });
          };
          if (especie === 'nota') {
            if (dto.contado !== undefined) proibido('contado', 'A entrada de nota ou pedido se corrige pela quantidade e pelo custo, não pelo contado.');
            qNova = dto.quantidade ?? qViva;
            if (!(qNova > 0)) throw new BadRequestException('A quantidade da entrada tem de ser maior que zero (para tirar tudo, use "Desfazer").');
            if (dto.custoUnitario !== undefined) custoNova = dto.custoUnitario;
          } else if (especie === 'manual') {
            if (dto.contado !== undefined) proibido('contado', 'O lançamento à mão se corrige pela quantidade.');
            if (dto.custoUnitario !== undefined) proibido('custoUnitario', 'Este lançamento não tem custo: corrija só a quantidade.');
            if (dto.quantidade === undefined) throw new BadRequestException('Informe a quantidade certa.');
            qNova = dto.quantidade;
            if (viva.tipo === 'ajuste') {
              if (Math.abs(qNova) < EPS) throw new BadRequestException('O ajuste precisa de uma diferença (para tirar o ajuste, use "Desfazer").');
            } else if (!(qNova > 0))
              throw new BadRequestException('A quantidade tem de ser maior que zero (para tirar o lançamento, use "Desfazer").');
          } else {
            if (dto.quantidade !== undefined) proibido('quantidade', 'A contagem se corrige pelo que foi contado (o contado), não pela diferença.');
            if (dto.custoUnitario !== undefined) proibido('custoUnitario', 'A contagem não tem custo.');
            if (dto.contado === undefined) throw new BadRequestException('Informe o que foi contado.');
            contadoNovo = dto.contado;
            let base: number;
            if (especie === 'contagem') {
              const [ci] = rows(
                await tx.execute(sql`select id::text, contado::float8 as contado from contagem_item where id = ${est.raiz.ref_id} and tenant_id = ${tenantId}`),
              );
              if (!ci || ci.contado == null) throw new ConflictException('O item desta contagem não foi encontrado.');
              contagemItemId = String(ci.id);
              base = Number(ci.contado) - qViva;
            } else {
              base = await this.saldoAntesDaRaiz(tx, tenantId, est.raiz, loja);
            }
            contadoAntes = Number((base + qViva).toPrecision(12));
            qNova = Number((dto.contado - base).toPrecision(12));
          }
          if (Math.abs((qNova ?? 0) - qViva) < EPS && (custoNova ?? null) === (custoViva ?? null))
            throw new BadRequestException('Nada mudou: o lançamento já está assim.');
        }

        // CONTAGEM DEPOIS (MV-6): a quantidade trava (a contagem já acertou o saldo); o custo ainda se corrige.
        const mudaQuantidade = acao === 'desfazer' || Math.abs((qNova ?? 0) - qViva) > EPS;
        if (mudaQuantidade) {
          const [pos] = rows(
            await tx.execute(sql`select (extract(epoch from created_at) * 1000000)::bigint::text as us from movimento_estoque where id = ${est.raiz.id}`),
          );
          const depois = contagemDepois(await instantesDeContagem(tx, tenantId, est.raiz.item_id, loja), {
            id: est.raiz.id,
            ref_id: est.raiz.ref_id,
            us: BigInt(pos.us),
          });
          if (depois)
            throw new ConflictException({
              statusCode: 409,
              code: 'CONTAGEM_DEPOIS',
              message: textoDaContagemDepois(depois.em) + (especie === 'nota' ? ' O custo ainda pode ser corrigido.' : ''),
              details: { em: depois.em },
            });
        }
        // DESTILADO (mig 635): a entrada só aumenta com a nota guardada, e o ajuste para mais vai até o que saiu desde a última contagem.
        // Diminuir e desfazer passam sempre; a saída devolve só o que ela mesma tirou.
        if (qNova != null && qNova > qViva + EPS) {
          if (viva.tipo === 'entrada') await exigirProvaDaEntrada(tx, tenantId, est.raiz.item_id, est.raiz.id);
          if (viva.tipo === 'ajuste')
            await exigirQueCaiba(tx, tenantId, loja, { itemId: est.raiz.item_id, sobe: qNova, ate: est.raiz.criado, sem: [est.raiz.id, est.raiz.ref_id] });
        }

        const saldoAntes = await this.saldoNaLoja(tx, tenantId, est.raiz.item_id, loja);
        const autorizado = liberou?.id ?? null;
        // O ESTORNO e o LANÇAMENTO NOVO, nessa ordem no razão: `clock_timestamp()` (a mesma transação daria o mesmo `now()` às
        // duas, e a ordem entre elas — que pesa no custo médio — ficaria pelo sorteio do id; ERR-379) e o novo depois do estorno.
        let tE: string;
        try {
          const [e] = rows(
            await tx.execute(sql`
              insert into movimento_estoque (id, tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo,
                                             ref_id, corrige_id, autorizado_por, data, created_at)
              values (${ids.e}, ${tenantId}, ${viva.unidade_id}::uuid, ${est.raiz.item_id}, ${viva.tipo}, ${String(-qViva)}::numeric,
                      ${custoViva == null ? null : String(custoViva)}::numeric, ${motivo}, 'correcao_estorno', ${viva.id}, ${est.raiz.id},
                      ${autorizado}::uuid, ${est.raiz.data}::date, clock_timestamp())
              returning created_at::text as t`),
          );
          tE = String(e.t);
          if (qNova != null)
            await tx.execute(sql`
              insert into movimento_estoque (id, tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo,
                                             ref_id, corrige_id, autorizado_por, data, created_at)
              values (${ids.n}, ${tenantId}, ${viva.unidade_id}::uuid, ${est.raiz.item_id}, ${viva.tipo}, ${String(qNova)}::numeric,
                      ${custoNova == null ? null : String(custoNova)}::numeric, ${motivo}, 'correcao', ${viva.id}, ${est.raiz.id},
                      ${autorizado}::uuid, ${est.raiz.data}::date, greatest(clock_timestamp(), ${tE}::timestamptz + interval '1 microsecond'))`);
        } catch (e: any) {
          if (e?.code === '23505' || e?.cause?.code === '23505')
            throw new ConflictException({
              statusCode: 409,
              code: 'LANCAMENTO_MUDOU',
              message: 'Este lançamento acabou de ser corrigido por outra pessoa. Nada foi gravado: confira o de agora.',
            });
          throw e;
        }

        if (viva.tipo === 'entrada' && qNova == null) await desfazerProvas(tx, tenantId, [est.raiz.id]); // a nota do destilado volta a valer

        // OS LOTES. Entrada: a diferença no lote que ela criou (para menos, consome dele primeiro e o resto em FEFO; para mais,
        // devolve a ele). Saída e ajuste para menos: o que a linha viva levou volta aos lotes de origem e o novo consome em FEFO.
        let lote: any = null;
        if (viva.tipo === 'entrada') {
          const delta = (qNova ?? 0) - qViva;
          const l = await this.loteDaEntrada(tx, tenantId, est.raiz);
          if (l && Math.abs(delta) > EPS) {
            if (delta < 0) await consumirLotes(tx, tenantId, est.raiz.item_id, -delta, ids.e, l.id);
            else
              await tx.execute(sql`
                insert into movimento_lote (tenant_id, movimento_id, lote_id, quantidade)
                values (${tenantId}, ${ids.n}, ${l.id}, ${String(-delta)}::numeric)`);
            lote = { id: l.id, validade: l.validade, diferenca: delta };
          }
        } else {
          await devolverLotes(tx, tenantId, viva.id, ids.e);
          const sai = qNova == null ? 0 : viva.tipo === 'saida' ? qNova : qNova < 0 ? -qNova : 0;
          if (sai > 0) await consumirLotes(tx, tenantId, est.raiz.item_id, sai, ids.n);
        }

        // O CUSTO MÉDIO refeito pelos movimentos (MV-7), com o produto travado desde o começo.
        const custo = await refazerCustoDaCorrecao(tx, tenantId, est.raiz.item_id, viva.unidade_id, qNova == null ? [ids.e] : [ids.e, ids.n]);
        // O contado novo fica na linha da contagem (o histórico dela mostra o certo); `por_marca` não vale mais para ele.
        if (contagemItemId && contadoNovo != null && !previa)
          await tx.execute(sql`
            update contagem_item set contado = ${String(contadoNovo)}::numeric, por_marca = null, updated_at = now()
             where id = ${contagemItemId} and tenant_id = ${tenantId}`);
        const saldoDepois = await this.saldoNaLoja(tx, tenantId, est.raiz.item_id, loja);

        const avisos: string[] = [];
        if (saldoDepois < -EPS)
          avisos.push(
            `O saldo fica negativo (${saldoDepois.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}): a mercadoria já saiu nas vendas. A próxima contagem acerta o saldo.`,
          );
        // MV-8: a conta a pagar é o que o fornecedor cobrou — a correção não mexe nela; o total do item que muda é avisado.
        if (especie === 'nota') {
          const totalAntes = centavosDaLinha(String(custoViva ?? 0), String(qViva));
          const totalAgora = qNova == null ? 0 : centavosDaLinha(String(custoNova ?? 0), String(qNova));
          if (totalAntes !== totalAgora)
            avisos.push(
              verValores
                ? `O total deste item muda de ${reais(totalAntes)} para ${reais(totalAgora)}. A conta a pagar não muda sozinha: confira em Financeiro › Contas a pagar.`
                : 'O total deste item na nota muda. A conta a pagar não muda sozinha: confira em Financeiro › Contas a pagar.',
            );
        }

        const r = {
          ok: true,
          previa,
          acao,
          raizId: est.raiz.id,
          ...(previa ? {} : { estornoId: ids.e, novoId: qNova == null ? null : ids.n }),
          linhaViva: previa ? null : qNova == null ? null : ids.n,
          item: { id: est.raiz.item_id, nome: item.nome, unidade: item.unidade },
          tipo: viva.tipo,
          antes: { quantidade: qViva, ...(verValores ? { custoUnitario: custoViva } : {}), ...(contadoAntes != null ? { contado: contadoAntes } : {}) },
          agora:
            qNova == null
              ? null
              : { quantidade: qNova, ...(verValores ? { custoUnitario: custoNova } : {}), ...(contadoNovo != null ? { contado: contadoNovo } : {}) },
          saldo: { antes: saldoAntes, depois: saldoDepois },
          ...(verValores ? { custoMedio: custo } : {}),
          lote,
          avisos,
          ...(liberou ? { liberadoPor: liberou.nome } : {}),
        };
        if (previa) throw new PreviaFeita(r);

        await this.auditoria.registrarNaTransacao(tx, {
          tenantId,
          atorId: ator.colaboradorId ?? null,
          atorPerfil: ator.categoria ?? null,
          tipo: 'estoque',
          acao: acao === 'corrigir' ? 'corrigiu_movimento' : 'desfez_movimento',
          unidadeId: viva.unidade_id,
          entidadeTipo: 'movimento_estoque',
          entidadeId: est.raiz.id,
          detalhe: {
            itemId: est.raiz.item_id,
            tipo: viva.tipo,
            origem: est.raiz.ref_tipo ?? 'manual',
            linhaCorrigida: viva.id,
            estorno: ids.e,
            novo: qNova == null ? null : ids.n,
            de: { quantidade: qViva, custoUnitario: custoViva },
            para: qNova == null ? null : { quantidade: qNova, custoUnitario: custoNova, ...(contadoNovo != null ? { contado: contadoNovo } : {}) },
            saldo: { antes: saldoAntes, depois: saldoDepois },
            custoMedio: custo,
            motivo,
            liberadoPor: liberou ? { id: liberou.id, nome: liberou.nome } : null,
          },
          origem: 'web',
        });
        return r;
      });
    } catch (e) {
      if (e instanceof PreviaFeita) return e.resultado;
      throw e;
    }
    if (!resultado.repetido) this.events?.emit('estoque.baixado', { tenantId });
    return resultado;
  }

  /**
   * A transação de uma correção, refeita se o banco a derrubar num impasse (V93, ERR-2082): cada linha tem o id da chave da intenção,
   * tudo volta junto na queda e o aviso ao resto do sistema só sai depois do commit. Sem isto, uma venda no mesmo instante virava erro.
   */
  private naTransacao<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    return repetirNoImpasse(() => this.db.transaction(fn), {
      aoRepetir: (n, e) => this.logger.warn(`correção do estoque: impasse na tentativa ${n}, repetindo (${(e as Error)?.message ?? e})`),
    });
  }

  /** O saldo ANTES da posição da raiz, sem as linhas da cadeia (a base do acerto pelo saldo contado). */
  private async saldoAntesDaRaiz(tx: any, tenantId: string, raiz: LinhaDoRazao, loja: string | null): Promise<number> {
    const [s] = rows(
      await tx.execute(sql`
        select coalesce(sum(case m.tipo when 'entrada' then m.quantidade when 'saida' then -m.quantidade else m.quantidade end), 0)::float8 as s
          from movimento_estoque m
          left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
          join movimento_estoque z on z.id = ${raiz.id} and z.tenant_id = m.tenant_id
         where m.tenant_id = ${tenantId} and m.item_id = ${raiz.item_id} ${filtroLoja('m', tenantId, loja)}
           and (coalesce(r.created_at, m.created_at), coalesce(r.id, m.id)) < (z.created_at, z.id)`),
    );
    return Number(s?.s ?? 0);
  }

  /**
   * O REENVIO da mesma chave (V149): o mesmo pedido devolve o que a 1ª gravou, sem auditoria nem aviso de novo; outro conteúdo na
   * mesma chave é 409 com o gravado.
   */
  private async repeticao(
    tenantId: string,
    tx: any,
    dto: CorrigirMovimentoDto,
    acao: Acao,
    motivo: string,
    est: ReturnType<typeof estadoDaCadeia>,
    jaE: LinhaDoRazao,
    jaN: LinhaDoRazao | null,
    cadeia: LinhaDoRazao[],
  ) {
    const corrigida = cadeia.find((l) => l.id === jaE.ref_id);
    let mesma = !!corrigida && jaE.ref_id === dto.linhaVista && (jaE.motivo ?? '') === motivo && (acao === 'desfazer' ? !jaN : !!jaN);
    if (mesma && acao === 'corrigir' && jaN && corrigida) {
      const { especie } = especieDaRaiz(est.raiz!);
      if (especie === 'contagem') {
        const [ci] = rows(await tx.execute(sql`select contado::float8 as c from contagem_item where id = ${est.raiz!.ref_id} and tenant_id = ${tenantId}`));
        mesma = dto.contado !== undefined && ci != null && Math.abs(Number(ci.c) - dto.contado) < EPS;
      } else if (especie === 'contado') {
        // A base é o saldo antes da raiz sem as linhas da cadeia — a mesma que o 1º envio usou (a cadeia não entra nela).
        const loja = (await contarLojas(tx, tenantId)) > 1 ? est.raiz!.unidade_id : null;
        const base = await this.saldoAntesDaRaiz(tx, tenantId, est.raiz!, loja);
        mesma = dto.contado !== undefined && Math.abs(Number((dto.contado - base).toPrecision(12)) - jaN.quantidade) < 1e-6;
      } else {
        const q = dto.quantidade ?? corrigida.quantidade;
        const c = dto.custoUnitario !== undefined ? dto.custoUnitario : corrigida.custo;
        mesma = Math.abs(q - jaN.quantidade) < EPS && (c ?? null) === (jaN.custo ?? null);
      }
    }
    if (!mesma)
      throw new ConflictException({
        statusCode: 409,
        code: 'CORRECAO_JA_LANCADA',
        message: 'Esta correção já foi gravada com outro conteúdo. O que está na gaveta agora não foi gravado: feche, confira e corrija de novo.',
        details: { estornoId: jaE.id, novoId: jaN?.id ?? null, quantidade: jaN?.quantidade ?? null },
      });
    return {
      ok: true,
      repetido: true,
      previa: false,
      acao,
      raizId: est.raiz!.id,
      estornoId: jaE.id,
      novoId: jaN?.id ?? null,
      linhaViva: est.viva?.id ?? null,
    };
  }

  // ------------------------------------------------------------------ o recebimento inteiro (MV-9, M1b) ----------------------

  /** O cabeçalho do pedido ou da nota (com `travar`, `for update` — o `receber` e o `confirmar` travam a mesma linha). */
  private async cabecalhoDoDocumento(exec: any, tenantId: string, doc: { tipo: 'pedido' | 'nota'; id: string }, travar: boolean) {
    const trava = travar ? sql`for update` : sql``;
    if (doc.tipo === 'pedido') {
      const [l] = rows(
        await exec.execute(sql`
          select l.nome, l.status, l.unidade_id::text as unidade_id
            from compra_lista l where l.id = ${doc.id} and l.tenant_id = ${tenantId} and l.deleted_at is null ${trava}`),
      );
      return l ? { nome: String(l.nome ?? 'Pedido sem nome'), recebido: l.status === 'recebida', unidade: (l.unidade_id as string) ?? null } : null;
    }
    const [r] = rows(
      await exec.execute(sql`
        select r.nota_ref, r.status, r.unidade_id::text as unidade_id
          from recebimento r where r.id = ${doc.id} and r.tenant_id = ${tenantId} and r.deleted_at is null ${trava}`),
    );
    return r
      ? { nome: r.nota_ref ? `NF ${r.nota_ref}` : 'Nota sem número', recebido: r.status === 'conferido', unidade: (r.unidade_id as string) ?? null }
      : null;
  }

  /**
   * DESFAZER O RECEBIMENTO INTEIRO (MV-9, M1b): o pedido recebido (Estoque › Pedidos) ou a nota avulsa conferida (Estoque ›
   * Recebimento). Cada entrada VIVA do documento ganha o estorno da cadeia (o mesmo do "Desfazer" da linha), o lote da leitura
   * zera, o custo médio é refeito pelos movimentos e o documento volta a "aberta"/"aberto" para ser recebido de novo — o novo
   * recebimento entra NA CADEIA da raiz (`linhasParaReceberDeNovo`). A CONTA A PAGAR NÃO MUDA (é o que o fornecedor cobrou): o
   * aviso aponta Financeiro › Contas a pagar. Uma contagem do produto DEPOIS de qualquer entrada recusa o documento inteiro
   * (MV-6) — nada é gravado. A mesma senha (MV-3/MV-4), a mesma chave da intenção (V149) e a mesma prévia da correção.
   */
  async desfazerRecebimento(
    tenantId: string,
    doc: { tipo: 'pedido' | 'nota'; id: string },
    corpo: unknown,
    atual: string | null,
    ator: Ator,
  ) {
    const dto = await lerCorpo(DesfazerRecebimentoDto, corpo);
    const previa = dto.previa === true;
    const motivo = dto.motivo.trim();
    if (motivo.length < 3) throw new BadRequestException('Escreva o motivo (3 letras ou mais).');
    if (!previa && !dto.chave) throw new BadRequestException('Falta a chave do pedido: feche e abra a janela de novo.');
    const ePedido = doc.tipo === 'pedido';
    const naoAchou = () => new NotFoundException(ePedido ? 'Pedido não encontrado.' : 'Nota não encontrada.');
    if ((doc.tipo !== 'pedido' && doc.tipo !== 'nota') || !UUID.test(String(doc.id ?? ''))) throw naoAchou();
    const refTipo = ePedido ? ('compra_item' as const) : ('recebimento_item' as const);
    const verValores = !!ator.permissoes?.ver_financeiro;

    // O documento existe nesta empresa ANTES da senha (a tentativa de senha não serve de sonda de id).
    if (!(await this.cabecalhoDoDocumento(this.db, tenantId, doc, false))) throw naoAchou();
    const liberou = previa
      ? null
      : await autorizarComTentativas(this.db, this.auditoria, tenantId, ator, dto.senha, {
          unidadeId: atual,
          entidadeTipo: ePedido ? 'compra_lista' : 'recebimento',
          entidadeId: doc.id,
        });

    let resultado: any;
    try {
      resultado = await this.naTransacao(async (tx) => {
        const cab = await this.cabecalhoDoDocumento(tx, tenantId, doc, true);
        if (!cab) throw naoAchou();
        const documento = { tipo: doc.tipo, id: doc.id, nome: cab.nome };
        const linhasDoc = rows(
          await tx.execute(
            ePedido
              ? sql`select id::text as id, item_id::text as item_id from compra_item where lista_id = ${doc.id} and tenant_id = ${tenantId}`
              : sql`select id::text as id, item_id::text as item_id from recebimento_item where recebimento_id = ${doc.id} and tenant_id = ${tenantId}`,
          ),
        );
        // Os produtos TRAVADOS antes de ler a cadeia e o saldo (V114), em ordem de id (`travarInsumos`).
        await travarInsumos(tx, tenantId, linhasDoc.map((l) => String(l.item_id)));
        const cadeias = [...(await cadeiasDoDocumento(tx, tenantId, refTipo, linhasDoc.map((l) => String(l.id)))).values()];
        const idDoEstorno = new Map(
          cadeias.map(({ raiz }) => [raiz.id, previa ? randomUUID() : uuidDeChave('desfazer-recebimento', tenantId, dto.chave!, raiz.id)]),
        );

        // O REENVIO da mesma intenção (V149): lido depois da trava, já vê os estornos que o 1º envio gravou.
        if (!previa) {
          const ids = new Set(idDoEstorno.values());
          const ja = cadeias.flatMap(({ linhas }) => linhas).filter((l) => ids.has(l.id));
          if (ja.length) {
            if (ja.some((l) => (l.motivo ?? '') !== motivo))
              throw new ConflictException({
                statusCode: 409,
                code: 'CORRECAO_JA_LANCADA',
                message: 'Este recebimento já foi desfeito com outro motivo. Nada novo foi gravado: feche e confira.',
              });
            return { ok: true, repetido: true, previa: false, documento, estornos: ja.length };
          }
        }
        if (!cab.recebido) {
          // O 1º envio que não tinha entrada viva (todas já desfeitas na linha) não grava estorno: o reenvio se reconhece pela
          // auditoria da mesma chave, gravada na mesma transação.
          if (!previa) {
            const [jaFeito] = rows(
              await tx.execute(sql`
                select detalhe->>'motivo' as motivo from audit_log
                 where tenant_id = ${tenantId} and acao = 'desfez_recebimento' and entidade_id = ${doc.id}
                   and detalhe->>'chave' = ${dto.chave!} limit 1`),
            );
            if (jaFeito && (jaFeito.motivo ?? '') === motivo) return { ok: true, repetido: true, previa: false, documento, estornos: 0 };
          }
          throw new ConflictException({
            statusCode: 409,
            code: 'NAO_RECEBIDO',
            message: ePedido
              ? 'Este pedido não está recebido: não há recebimento para desfazer.'
              : 'Esta nota não está confirmada: não há recebimento para desfazer.',
          });
        }

        // A LOJA: com duas lojas ou mais, a do topo da tela tem de ser a do documento.
        const lojas = await contarLojas(tx, tenantId);
        if (lojas > 1 && !atual)
          throw new BadRequestException({
            statusCode: 400,
            code: 'LOJA_OBRIGATORIA',
            message: 'Escolha a loja no topo da tela: o saldo e o custo são de cada loja.',
          });
        if (lojas > 1 && cab.unidade && cab.unidade !== atual) throw naoAchou();
        const loja = lojas > 1 ? atual : null;

        // As entradas VIVAS do documento (a linha desfeita antes, na gaveta, fica como está).
        const vivas = cadeias
          .map(({ raiz, linhas }) => ({ raiz, viva: estadoDaCadeia(raiz.id, linhas).viva }))
          .filter((x): x is { raiz: LinhaDoRazao; viva: LinhaDoRazao } => !!x.viva && x.viva.tipo === 'entrada');
        if (lojas > 1 && vivas.some((x) => x.viva.unidade_id !== atual)) throw naoAchou();
        const itens = [...new Set(vivas.map((x) => x.raiz.item_id))];
        // O PRODUTO EXCLUÍDO (H1 da auditoria do Estoque, rodada 2 de 07/12/2026): o pedido recebido, o produto saiu do estoque e
        // depois foi excluído — "Desfazer o recebimento inteiro" gravava o estorno (−8 kg) no cadastro excluído, e o saldo dele ia a
        // negativo escondido, sem lista nenhuma que o mostrasse (e o pedido voltava a "aberta" com um produto que não se pede mais).
        // Conferido com os produtos já travados (a exclusão em curso termina antes) e antes da 1ª gravação (V86), também na prévia:
        // 409 `PRODUTO_EXCLUIDO` com o nome, nada gravado (`conferirInsumosVivos`, o auxiliar comum). O reenvio da mesma intenção já
        // voltou lá em cima (V149).
        await conferirInsumosVivos(tx, tenantId, itens, 'desfazer este recebimento');

        // CONTAGEM DEPOIS (MV-6), de uma vez para todas as entradas: uma contagem do produto (o acerto pelo saldo contado ou um
        // item contado) depois da entrada recusa o documento inteiro.
        if (vivas.length) {
          const valores = sql.join(
            vivas.map((x) => sql`(${x.raiz.id}::uuid, ${x.raiz.item_id}::uuid)`),
            sql`, `,
          );
          const [depois] = rows(
            await tx.execute(sql`
              with raiz(id, item_id) as (values ${valores}), pos as (
                select r.id, r.item_id, z.created_at as t, z.ref_id from raiz r join movimento_estoque z on z.id = r.id and z.tenant_id = ${tenantId}
              )
              select p.item_id::text as item_id, i.nome, max(c.em)::text as em
                from pos p
                join item_estoque i on i.id = p.item_id and i.tenant_id = ${tenantId}
                join lateral (
                  select coalesce(rr.created_at, m.created_at) as em, coalesce(rr.id, m.id) as cid
                    from movimento_estoque m
                    left join movimento_estoque rr on rr.id = m.corrige_id and rr.tenant_id = m.tenant_id
                   where m.tenant_id = ${tenantId} and m.item_id = p.item_id ${filtroLoja('m', tenantId, loja)}
                     and coalesce(rr.ref_tipo, m.ref_tipo) = 'saldo_contado'
                  union all
                  select ci.contado_em, ci.id
                    from contagem_item ci
                    join contagem_execucao ce on ce.id = ci.execucao_id and ce.tenant_id = ci.tenant_id
                    join contagem_lista cl on cl.id = ce.lista_id and cl.tenant_id = ci.tenant_id
                   where ci.tenant_id = ${tenantId} and ci.item_id = p.item_id and ci.contado is not null and ci.contado_em is not null
                     ${loja ? sql`and (cl.unidade_id = ${loja} or cl.unidade_id is null)` : sql``}
                ) c on c.em > p.t and c.cid <> p.id and c.cid is distinct from p.ref_id
               group by p.item_id, i.nome
               order by max(c.em) desc
               limit 1`),
          );
          if (depois)
            throw new ConflictException({
              statusCode: 409,
              code: 'CONTAGEM_DEPOIS',
              message: `Houve contagem de "${depois.nome}" depois deste recebimento (${dataBR(String(depois.em))}): o recebimento inteiro não se desfaz mais, porque a contagem já acertou o saldo. O custo de cada item ainda se corrige em Estoque › Produtos › Movimentações.`,
              details: { itemId: depois.item_id, em: depois.em },
            });
        }

        const saldosDe = async () =>
          new Map(
            itens.length
              ? rows(
                  await tx.execute(sql`
                    select m.item_id::text as item_id,
                           coalesce(sum(case m.tipo when 'entrada' then m.quantidade when 'saida' then -m.quantidade else m.quantidade end), 0)::float8 as s
                      from movimento_estoque m
                     where m.tenant_id = ${tenantId} and m.item_id in (${sql.join(itens.map((i) => sql`${i}::uuid`), sql`, `)})
                       ${filtroLoja('m', tenantId, loja)}
                     group by m.item_id`),
                ).map((x) => [String(x.item_id), Number(x.s)] as [string, number])
              : [],
          );
        const saldoAntes = await saldosDe();
        const custoAntes = new Map<string, number | null>();
        if (verValores) for (const i of itens) custoAntes.set(i, ((v) => (v == null ? null : Number(v)))(await custoMedioNaLoja(tx, tenantId, i, loja)));
        const autorizado = liberou?.id ?? null;

        // OS ESTORNOS num INSERT só, cada um na posição da raiz dele (`corrige_id`); `clock_timestamp()` por linha (ERR-379).
        if (vivas.length)
          try {
            await tx.execute(sql`
              insert into movimento_estoque (id, tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo,
                                             ref_id, corrige_id, autorizado_por, data, created_at)
              select v.id, ${tenantId}, v.unidade_id, v.item_id, 'entrada', v.q, v.custo, ${motivo}, 'correcao_estorno', v.ref_id,
                     v.corrige_id, ${autorizado}::uuid, v.data, clock_timestamp()
                from (values ${sql.join(
                  vivas.map(
                    ({ raiz, viva }) =>
                      sql`(${idDoEstorno.get(raiz.id)!}::uuid, ${viva.unidade_id}::uuid, ${raiz.item_id}::uuid, ${String(-viva.quantidade)}::numeric,
                           ${viva.custo == null ? null : String(viva.custo)}::numeric, ${viva.id}::uuid, ${raiz.id}::uuid, ${raiz.data}::date)`,
                  ),
                  sql`, `,
                )}) as v(id, unidade_id, item_id, q, custo, ref_id, corrige_id, data)`);
          } catch (e: any) {
            if (e?.code === '23505' || e?.cause?.code === '23505')
              throw new ConflictException({
                statusCode: 409,
                code: 'LANCAMENTO_MUDOU',
                message: 'Um item deste recebimento acabou de ser corrigido por outra pessoa. Nada foi gravado: confira e desfaça de novo.',
              });
            throw e;
          }

        await desfazerProvas(tx, tenantId, vivas.map((x) => x.raiz.id)); // a nota do destilado volta a valer para receber de novo

        // OS LOTES: o lote da leitura (o mais novo da linha) perde o que ela pôs; o que já saiu dele sai em FEFO dos outros.
        for (const { raiz, viva } of vivas) {
          const l = await this.loteDaEntrada(tx, tenantId, raiz);
          if (l && viva.quantidade > EPS) await consumirLotes(tx, tenantId, raiz.item_id, viva.quantidade, idDoEstorno.get(raiz.id)!, l.id);
        }

        // O CUSTO MÉDIO refeito pelos movimentos (MV-7), por produto e loja.
        const grupos = new Map<string, { item: string; unidade: string | null; ids: string[] }>();
        for (const { raiz, viva } of vivas) {
          const k = `${raiz.item_id}|${viva.unidade_id ?? ''}`;
          const g = grupos.get(k) ?? { item: raiz.item_id, unidade: viva.unidade_id, ids: [] };
          g.ids.push(idDoEstorno.get(raiz.id)!);
          grupos.set(k, g);
        }
        for (const g of grupos.values()) await refazerCustoDaCorrecao(tx, tenantId, g.item, g.unidade, g.ids);

        // O DOCUMENTO volta a receber: o pedido a "aberta" (a conferência das linhas apagada; o custo e o "de onde veio" ficam,
        // são o ponto de partida da nova conferência) e a nota a "aberto" (rascunho: as linhas são a própria nota).
        if (ePedido) {
          await tx.execute(sql`
            update compra_item set qtd_recebida = null, validade = null, validade_indefinida = false, validade_pendente = false,
                   lote_codigo = null, marca_recebida = null, divergencia = 'ok', foto_ref = null, updated_at = now()
             where lista_id = ${doc.id} and tenant_id = ${tenantId}`);
          await tx.execute(sql`
            update compra_lista set status = 'aberta', recebida_em = null, updated_at = now() where id = ${doc.id} and tenant_id = ${tenantId}`);
        } else {
          await tx.execute(sql`
            update recebimento set status = 'aberto', conferido_em = null, conferido_por_id = null, updated_at = now()
             where id = ${doc.id} and tenant_id = ${tenantId}`);
        }

        const saldoDepois = await saldosDe();
        const nomes = new Map(
          itens.length
            ? rows(
                await tx.execute(sql`
                  select id::text as id, nome, unidade_medida as unidade from item_estoque
                   where tenant_id = ${tenantId} and id in (${sql.join(itens.map((i) => sql`${i}::uuid`), sql`, `)})`),
              ).map(
                // A unidade da lista (`normalizarUnidade`), a mesma da leitura do documento: a prévia e a gaveta falam igual (V74).
                (x) => [String(x.id), { nome: String(x.nome), unidade: normalizarUnidade(x.unidade) ?? (x.unidade == null ? null : String(x.unidade)) }] as [string, { nome: string; unidade: string | null }],
              )
            : [],
        );
        const listaItens: Record<string, any>[] = [];
        for (const i of itens) {
          const q = vivas.filter((x) => x.raiz.item_id === i).reduce((a, x) => a + x.viva.quantidade, 0);
          const linha: Record<string, any> = {
            id: i,
            nome: nomes.get(i)?.nome ?? '',
            unidade: nomes.get(i)?.unidade ?? null,
            quantidade: Number(q.toPrecision(12)),
            saldo: { antes: saldoAntes.get(i) ?? 0, depois: saldoDepois.get(i) ?? 0 },
          };
          if (verValores)
            linha.custoMedio = { antes: custoAntes.get(i) ?? null, depois: ((v) => (v == null ? null : Number(v)))(await custoMedioNaLoja(tx, tenantId, i, loja)) };
          listaItens.push(linha);
        }

        // MV-8/MV-9: a conta a pagar é o que o fornecedor cobrou — não muda; o aviso aponta onde conferir.
        const [contas] = rows(
          await tx.execute(sql`select count(*)::int as n from titulo_financeiro where tenant_id = ${tenantId} and origem_id = ${doc.id} and status <> 'cancelado'`),
        );
        // Com as contas conferidas (só na nuvem), a conta que não passou na conferência ainda não é um título: só existe em `conta_pagar`.
        const [seguradas] = contasConferidasLigada()
          ? rows(
              await tx.execute(sql`
                select count(*)::int as n from conta_pagar
                 where tenant_id = ${tenantId} and origem_id = ${doc.id} and titulo_id is null and situacao in ('segurada', 'conferir')`),
            )
          : [];
        const nasContas = Number(contas?.n ?? 0);
        const presas = Number(seguradas?.n ?? 0);
        const avisos: string[] = [];
        if (nasContas > 0 || !presas)
          avisos.push(
            nasContas > 0
              ? `A conta a pagar ${ePedido ? 'deste pedido' : 'desta nota'} não muda. Se a nota não vale, cancele a conta em Financeiro › Contas a pagar; ao receber de novo, nenhuma conta nova é criada.`
              : `${ePedido ? 'Este pedido' : 'Esta nota'} não tem conta a pagar ligada. Se a nota foi lançada à parte, confira em Financeiro › Contas a pagar.`,
          );
        if (presas)
          avisos.push(
            `${presas === 1 ? 'A conta a pagar' : `${presas} contas a pagar`} ${ePedido ? 'deste pedido' : 'desta nota'} ${presas === 1 ? 'está segurada' : 'estão seguradas'} em Financeiro › Contas a pagar. Se a nota não vale, o presidente pode ${presas === 1 ? 'descartá-la' : 'descartá-las'} lá; ao receber de novo, nenhuma conta nova é criada.`,
          );
        for (const l of listaItens)
          if (l.saldo.depois < -EPS)
            avisos.push(
              `O saldo de "${l.nome}" fica negativo (${l.saldo.depois.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}): a mercadoria já saiu nas vendas. A próxima contagem acerta o saldo.`,
            );
        if (!vivas.length) avisos.push('Nenhum item estava mais no estoque (já tinham sido desfeitos): o documento só volta a poder ser recebido.');

        const r = {
          ok: true,
          previa,
          documento,
          itens: listaItens,
          avisos,
          ...(liberou ? { liberadoPor: liberou.nome } : {}),
        };
        if (previa) throw new PreviaFeita(r);

        await this.auditoria.registrarNaTransacao(tx, {
          tenantId,
          atorId: ator.colaboradorId ?? null,
          atorPerfil: ator.categoria ?? null,
          tipo: 'estoque',
          acao: 'desfez_recebimento',
          unidadeId: cab.unidade,
          entidadeTipo: ePedido ? 'compra_lista' : 'recebimento',
          entidadeId: doc.id,
          detalhe: {
            documento,
            chave: dto.chave,
            motivo,
            estornos: vivas.map(({ raiz, viva }) => ({ raiz: raiz.id, linha: viva.id, estorno: idDoEstorno.get(raiz.id), quantidade: viva.quantidade })),
            itens: listaItens.map((l) => ({ id: l.id, quantidade: l.quantidade, saldo: l.saldo })),
            liberadoPor: liberou ? { id: liberou.id, nome: liberou.nome } : null,
          },
          origem: 'web',
        });
        return r;
      });
    } catch (e) {
      if (e instanceof PreviaFeita) return e.resultado;
      throw e;
    }
    if (!resultado.repetido) this.events?.emit('estoque.baixado', { tenantId });
    return resultado;
  }

  // ------------------------------------------------------------------ o item da contagem (M1b) -------------------------------

  /** O ajuste que a contagem lançou para o item (a raiz da cadeia dele) — no máximo um (índice único `idx_movimento_ref`). */
  private async raizDaContagem(exec: any, tenantId: string, ciId: string, itemId: string): Promise<string | null> {
    const [r] = rows(
      await exec.execute(sql`
        select id::text as id from movimento_estoque
         where tenant_id = ${tenantId} and ref_tipo = 'contagem_item' and ref_id = ${ciId} and item_id = ${itemId} and corrige_id is null`),
    );
    return r ? String(r.id) : null;
  }

  /**
   * CORRIGIR O CONTADO DE UM ITEM DA CONTAGEM (Estoque › Contagem, o lápis por item — M1b). O item que teve ajuste vai pela
   * cadeia dele (a correção de sempre, espécie "contagem"). O item que BATEU não tem lançamento: a correção cria o ajuste AGORA,
   * ligado ao item da contagem (`ref_tipo 'contagem_item'` — a raiz que a contagem não precisou gravar), com a mesma senha,
   * prévia, chave e conferência da contagem depois (MV-6). Daí em diante o item tem lançamento e corrige pela cadeia.
   */
  async corrigirItemDaContagem(tenantId: string, contagemItemId: string, corpo: unknown, atual: string | null, ator: Ator) {
    const dto = await lerCorpo(CorrigirMovimentoDto, corpo);
    if (!UUID.test(String(contagemItemId ?? ''))) throw new NotFoundException('Item da contagem não encontrado.');
    const [ci] = rows(
      await this.db.execute(sql`select id::text as id, item_id::text as item_id from contagem_item where id = ${contagemItemId} and tenant_id = ${tenantId}`),
    );
    if (!ci) throw new NotFoundException('Item da contagem não encontrado.');
    const idNovo = dto.previa === true || !dto.chave ? null : uuidDeChave('contagem-sem-lancamento', tenantId, dto.chave);
    const raiz = await this.raizDaContagem(this.db, tenantId, String(ci.id), String(ci.item_id));
    // Com ajuste (e não o que esta mesma chave criou): a correção da cadeia, que confere a linha vista.
    if (raiz && raiz !== idNovo) return this.executar(tenantId, raiz, dto, atual, ator, 'corrigir');
    return this.corrigirContagemQueBateu(tenantId, String(ci.id), String(ci.item_id), dto, atual, ator);
  }

  private async corrigirContagemQueBateu(
    tenantId: string,
    ciId: string,
    itemId: string,
    dto: CorrigirMovimentoDto,
    atual: string | null,
    ator: Ator,
  ) {
    const previa = dto.previa === true;
    const motivo = dto.motivo.trim();
    if (motivo.length < 3) throw new BadRequestException('Escreva o motivo da correção (3 letras ou mais).');
    if (!previa && !dto.chave) throw new BadRequestException('Falta a chave da correção: feche e abra de novo.');
    const proibido = (campo: string, frase: string) => {
      throw new BadRequestException({ statusCode: 400, code: 'CAMPO_NAO_CABE', message: frase, details: { campo } });
    };
    if (dto.quantidade !== undefined) proibido('quantidade', 'A contagem se corrige pelo que foi contado (o contado), não pela diferença.');
    if (dto.custoUnitario !== undefined) proibido('custoUnitario', 'A contagem não tem custo.');
    if (dto.contado === undefined) throw new BadRequestException('Informe o que foi contado.');
    const liberou = previa
      ? null
      : await autorizarComTentativas(this.db, this.auditoria, tenantId, ator, dto.senha, {
          unidadeId: atual,
          entidadeTipo: 'contagem_item',
          entidadeId: ciId,
        });
    const idNovo = previa ? randomUUID() : uuidDeChave('contagem-sem-lancamento', tenantId, dto.chave!);

    let resultado: any;
    try {
      resultado = await this.naTransacao(async (tx) => {
        await travarInsumos(tx, tenantId, [itemId]);
        const [ci] = rows(
          await tx.execute(sql`
            select ci.contado::float8 as contado, ci.contado_em::text as contado_em, ci.recontar_motivo,
                   (extract(epoch from ci.contado_em) * 1000000)::bigint::text as us,
                   ce.status, cl.nome as contagem, cl.unidade_id::text as unidade_id
              from contagem_item ci
              join contagem_execucao ce on ce.id = ci.execucao_id and ce.tenant_id = ci.tenant_id
              join contagem_lista cl on cl.id = ce.lista_id and cl.tenant_id = ci.tenant_id
             where ci.id = ${ciId} and ci.tenant_id = ${tenantId}`),
        );
        if (!ci) throw new NotFoundException('Item da contagem não encontrado.');

        // O REENVIO da mesma intenção (V149): o ajuste desta chave já existe → o mesmo pedido devolve o gravado.
        if (!previa) {
          const [ja] = rows(await tx.execute(sql`select ${COLUNAS_DA_LINHA} from movimento_estoque m where m.id = ${idNovo} and m.tenant_id = ${tenantId}`)).map(lerLinha);
          if (ja) {
            const mesma =
              (ja.motivo ?? '') === motivo && dto.linhaVista === ciId && ci.contado != null && Math.abs(Number(ci.contado) - dto.contado!) < EPS;
            if (!mesma)
              throw new ConflictException({
                statusCode: 409,
                code: 'CORRECAO_JA_LANCADA',
                message: 'Esta correção já foi gravada com outro conteúdo. O que está na tela agora não foi gravado: feche, confira e corrija de novo.',
                details: { novoId: ja.id, quantidade: ja.quantidade },
              });
            const viva = estadoDaCadeia(ja.id, await this.lerCadeia(tx, tenantId, ja.id)).viva;
            return { ok: true, repetido: true, previa: false, acao: 'corrigir', raizId: ja.id, estornoId: null, novoId: ja.id, linhaViva: viva?.id ?? null };
          }
        }
        // Outra pessoa lançou o ajuste deste item enquanto a tela estava aberta: a linha que ela viu não vale mais.
        if ((await this.raizDaContagem(tx, tenantId, ciId, itemId)) || dto.linhaVista !== ciId)
          throw new ConflictException({
            statusCode: 409,
            code: 'LANCAMENTO_MUDOU',
            message: 'Este item da contagem foi corrigido por outra pessoa depois que a tela abriu. Nada foi gravado: confira o de agora e corrija de novo.',
          });
        if (ci.status !== 'concluida')
          throw new ConflictException({
            statusCode: 409,
            code: 'CONTAGEM_ABERTA',
            message: 'A contagem ainda está aberta: corrija o número na própria contagem antes de concluí-la.',
          });
        if (ci.contado == null || !ci.contado_em) throw new ConflictException('Este item não foi contado.');
        if (ci.recontar_motivo)
          throw new ConflictException({
            statusCode: 409,
            code: 'CONTAGEM_SEM_AJUSTE',
            message: 'Esta leitura pediu recontagem e não ajustou o estoque: corrigir o contado não muda o saldo. Conte de novo ou lance um ajuste em "＋ Lançar movimento".',
          });

        const lojas = await contarLojas(tx, tenantId);
        if (lojas > 1 && !atual)
          throw new BadRequestException({
            statusCode: 400,
            code: 'LOJA_OBRIGATORIA',
            message: 'Escolha a loja no topo da tela: o saldo e o custo são de cada loja.',
          });
        if (lojas > 1 && ci.unidade_id && ci.unidade_id !== atual) throw new NotFoundException('Item da contagem não encontrado nesta loja.');
        const loja = lojas > 1 ? atual : null;
        const unidadeDoAjuste: string | null = ci.unidade_id ?? loja;

        const [item] = rows(
          await tx.execute(sql`select nome, unidade_medida as unidade, deleted_at is not null as excluido from item_estoque where id = ${itemId} and tenant_id = ${tenantId}`),
        );
        if (!item || item.excluido) throw new BadRequestException('O produto foi excluído: a contagem dele não se corrige.');
        if (dto.unidade !== undefined) {
          const daLista = (u: unknown) => normalizarUnidade(u) ?? (typeof u === 'string' ? u.trim() : '');
          if (daLista(item.unidade) !== daLista(dto.unidade))
            throw new ConflictException({
              statusCode: 409,
              code: 'UNIDADE_MUDOU',
              message: `A unidade de "${item.nome}" mudou para "${daLista(item.unidade)}" depois que a tela abriu: nada foi gravado. Feche, abra de novo e corrija em "${daLista(item.unidade)}".`,
              details: { unidade: daLista(item.unidade) },
            });
        }

        // A BASE: o saldo do razão no instante da contagem. Sem ajuste, ela tem de ser o contado (bateu); diferente, a contagem
        // foi registrada sem ajustar o estoque e corrigir o contado não muda o saldo.
        const [b] = rows(
          await tx.execute(sql`
            select coalesce(sum(case m.tipo when 'entrada' then m.quantidade when 'saida' then -m.quantidade else m.quantidade end), 0)::float8 as s
              from movimento_estoque m
              left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
             where m.tenant_id = ${tenantId} and m.item_id = ${itemId} ${filtroLoja('m', tenantId, loja)}
               and coalesce(r.created_at, m.created_at) <= ${String(ci.contado_em)}::timestamptz`),
        );
        const base = Number(b?.s ?? 0);
        const contadoAntes = Number(ci.contado);
        if (Math.abs(base - contadoAntes) > 1e-6)
          throw new ConflictException({
            statusCode: 409,
            code: 'CONTAGEM_SEM_AJUSTE',
            message: `Na contagem o estoque tinha ${base.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} e foram contados ${contadoAntes.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}, mas a contagem foi registrada sem ajustar o estoque: corrigir o contado não muda o saldo. Para acertar, lance um ajuste em "＋ Lançar movimento".`,
          });
        const qNova = Number((dto.contado! - base).toPrecision(12));
        if (Math.abs(qNova) < EPS) throw new BadRequestException('Nada mudou: o contado já é este.');

        // CONTAGEM DEPOIS (MV-6): outra contagem do produto depois desta trava a correção.
        const depois = contagemDepois(await instantesDeContagem(tx, tenantId, itemId, loja), { id: ciId, ref_id: ciId, us: BigInt(ci.us) });
        if (depois)
          throw new ConflictException({
            statusCode: 409,
            code: 'CONTAGEM_DEPOIS',
            message: textoDaContagemDepois(depois.em),
            details: { em: depois.em },
          });
        // Destilado (mig 635): o contado corrigido para mais também só vai até o que tinha saído.
        await exigirQueCaiba(tx, tenantId, loja, { itemId, sobe: qNova, ate: String(ci.contado_em), sem: [ciId] });

        const saldoAntes = await this.saldoNaLoja(tx, tenantId, itemId, loja);
        // O dia da contagem, no fuso da loja (EST-R4-10): o ajuste é DELA, não de hoje. O `created_at` é agora — o sync do razão
        // anda por ele (um instante no passado não subiria).
        const data = dataNoFusoDaLoja(new Date(String(ci.contado_em)), (await fusoDaLojaDoEstoque(tx, tenantId, unidadeDoAjuste)) ?? FUSO_OPERACAO);
        try {
          await tx.execute(sql`
            insert into movimento_estoque (id, tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id,
                                           corrige_id, autorizado_por, data, created_at)
            values (${idNovo}, ${tenantId}, ${unidadeDoAjuste}::uuid, ${itemId}, 'ajuste', ${String(qNova)}::numeric, null, ${motivo},
                    'contagem_item', ${ciId}, null, ${liberou?.id ?? null}::uuid, ${data}::date, clock_timestamp())`);
        } catch (e: any) {
          if (e?.code === '23505' || e?.cause?.code === '23505')
            throw new ConflictException({
              statusCode: 409,
              code: 'LANCAMENTO_MUDOU',
              message: 'Este item da contagem acabou de ser corrigido por outra pessoa. Nada foi gravado: confira o de agora.',
            });
          throw e;
        }
        // O ajuste para menos sai dos lotes em FEFO (a regra da contagem); para mais é sobra sem origem: não inventa lote.
        if (qNova < 0) await consumirLotes(tx, tenantId, itemId, -qNova, idNovo);
        if (!previa)
          await tx.execute(sql`
            update contagem_item set contado = ${String(dto.contado)}::numeric, por_marca = null, updated_at = now()
             where id = ${ciId} and tenant_id = ${tenantId}`);
        const saldoDepois = await this.saldoNaLoja(tx, tenantId, itemId, loja);
        const avisos: string[] = [];
        if (saldoDepois < -EPS)
          avisos.push(
            `O saldo fica negativo (${saldoDepois.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}): a mercadoria já saiu nas vendas. A próxima contagem acerta o saldo.`,
          );

        const r = {
          ok: true,
          previa,
          acao: 'corrigir',
          raizId: previa ? null : idNovo,
          ...(previa ? {} : { estornoId: null, novoId: idNovo }),
          linhaViva: previa ? null : idNovo,
          item: { id: itemId, nome: item.nome, unidade: item.unidade },
          tipo: 'ajuste',
          contagem: ci.contagem ?? null,
          antes: { quantidade: 0, contado: contadoAntes },
          agora: { quantidade: qNova, contado: dto.contado },
          saldo: { antes: saldoAntes, depois: saldoDepois },
          lote: null,
          avisos,
          ...(liberou ? { liberadoPor: liberou.nome } : {}),
        };
        if (previa) throw new PreviaFeita(r);

        await this.auditoria.registrarNaTransacao(tx, {
          tenantId,
          atorId: ator.colaboradorId ?? null,
          atorPerfil: ator.categoria ?? null,
          tipo: 'estoque',
          acao: 'corrigiu_movimento',
          unidadeId: unidadeDoAjuste,
          entidadeTipo: 'contagem_item',
          entidadeId: ciId,
          detalhe: {
            itemId,
            tipo: 'ajuste',
            origem: 'contagem_item',
            novo: idNovo,
            de: { quantidade: 0, contado: contadoAntes },
            para: { quantidade: qNova, contado: dto.contado },
            saldo: { antes: saldoAntes, depois: saldoDepois },
            motivo,
            liberadoPor: liberou ? { id: liberou.id, nome: liberou.nome } : null,
          },
          origem: 'web',
        });
        return r;
      });
    } catch (e) {
      if (e instanceof PreviaFeita) return e.resultado;
      throw e;
    }
    if (!resultado.repetido) this.events?.emit('estoque.baixado', { tenantId });
    return resultado;
  }
}

const reais = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
