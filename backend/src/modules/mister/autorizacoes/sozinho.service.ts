import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { MESES } from '../../../common/aniversario';
import { campanhasComTeto } from '../../../common/campanhas-com-teto';
import { CANCELADO_PELO_CLIENTE } from '../../../common/cancelamento-pelo-cliente';
import { FUSO_OPERACAO, somarDias } from '../../../common/data';
import { sqlUnidadeOuRede } from '../../../common/filtro-unidade';
import { fusoValido, instanteDoRelogio } from '../../../common/relogio-no-fuso';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { empresasDoAtendente } from '../../atendente/atendente.regras';
import { respostasDoAtendente } from '../../atendimento/desempenho-do-atendente';
import { limiteDeCancelamentos } from '../../cardapio/limite-de-cancelamentos';
import { JUSTIFICATIVA_DO_CPF } from '../../fiscal/troca-da-nota';
import { ACAO_PERGUNTA } from '../../whatsapp/conferir-entrega';
import { deCadaVez } from '../quadro/quadro.service';
import { CATALOGO, lojasDitas, TIPOS } from './catalogo';
import { AutorizacoesService } from './autorizacoes.service';
import { hojeNa, linhas, listaPg, lojasDaEmpresa, semTabela, type Loja, type Quem } from './comum';
import { OCUPAM } from './contas';
import { emOrdem, estaLigado, FICHAS, linhaSozinha, QUAIS, somaDoMes, type Contado, type Contagem, type Ligados, type LinhaSozinha, type Qual, type SomaDoMes } from './sozinho';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "O QUE JÁ SAI SOZINHO" (SQ-11), só leitura: quanto saiu no mês e hoje, do registro que cada coisa já deixa. Nenhuma conta nova é gravada, e nenhum
// ajuste muda daqui.
//
// O dia e o mês são os da loja de cada registro. O registro sem loja (o de uma loja só, ou o que é da empresa) aparece para todas, como em Atendimento ›
// Números. A leitura que falha diz que falhou, só naquela linha: as outras continuam.

const DE_CADA_VEZ = 3;

export interface TelaDoSozinho {
  nivel: 'presidente' | 'gerente';
  onde: string;
  /** "maio": o mês das contas. */
  mes: string;
  lidoEm: string;
  soma: SomaDoMes;
  linhas: LinhaSozinha[];
  /** Os boletos que entraram pela frase assinada, neste mês. Só o presidente recebe, e só quem já assinou uma. */
  boleto: { nome: string; vezes: number; centavos: number } | null;
}

/** Desde quando contar, no relógio de uma loja. */
interface Relogio {
  loja: string;
  mes: string;
  hoje: string;
}
interface Contexto {
  tenantId: string;
  lojas: Loja[];
  /** A loja do gerente. Nula: a empresa inteira. */
  loja: string | null;
  relogios: Relogio[];
  /** O começo de mês mais antigo entre as lojas: por onde a leitura começa. */
  desde: string;
  agora: Date;
}

/** Os avisos do pedido que saem a cada mudança. Os outros (o atraso, a pergunta, a nota) têm a linha deles ou não são do andamento. */
const DO_ANDAMENTO = ['confirmado', 'agendado', 'pronto_retirada', 'saiu_entrega', 'indo_ate_voce', 'chegando', 'entregue', 'cancelado'];

@Injectable()
export class AutorizacoesSozinhoService {
  private readonly logger = new Logger('MisterAutorizacoes');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly autorizacoes: AutorizacoesService,
  ) {}

  async daTela(u: Quem, agora = new Date()): Promise<TelaDoSozinho> {
    const e = await this.autorizacoes.escopo(u);
    const todas = await lojasDaEmpresa(this.db, e.tenantId);
    const lojas = todas.filter((l) => e.lojas.some((x) => x.id === l.id));
    const presidente = e.nivel === 'presidente';
    const hoje = hojeNa(lojas[0] ?? { fuso: null }, agora);
    const base = { nivel: presidente ? ('presidente' as const) : ('gerente' as const), onde: lojas.length ? lojasDitas(lojas) : '', mes: MESES[Number(hoje.slice(5, 7)) - 1], lidoEm: agora.toISOString() };
    // O gerente sem loja no cadastro não vê nada: a conta da empresa inteira não é dele.
    if (!lojas.length) return { ...base, soma: somaDoMes([], 0), linhas: [], boleto: null };

    const relogios = lojas.map((l) => relogioDe(l, agora));
    const c: Contexto = { tenantId: e.tenantId, lojas, loja: presidente || lojas.length > 1 ? null : lojas[0].id, relogios, desde: relogios.map((r) => r.mes).sort()[0], agora };
    const [ligados, assinada, pedidos] = await Promise.all([this.ligados(e.tenantId), this.comAutorizacao(c, hoje, presidente), this.contar('os avisos do pedido', () => this.avisosDoPedido(c))]);
    const contados = await deCadaVez(DE_CADA_VEZ, QUAIS, (q): Promise<Contado> => {
      if (q === 'andamento' || q === 'certo' || q === 'atraso') return Promise.resolve(typeof pedidos === 'string' ? pedidos : pedidos[q]);
      if (!presidente && (q === 'cupom' || q === 'euvi')) return Promise.resolve([]);
      return this.contar(q, () => this.registroDe(q, c));
    });
    const v = { presidente, lojas, empresaInteira: presidente && lojas.length === todas.length };
    const saiu = QUAIS.flatMap((q, i) => linhaSozinha(q, contados[i], ligados, v) ?? []).sort(emOrdem);
    return { ...base, soma: somaDoMes(saiu, assinada.quantas), linhas: saiu, boleto: presidente ? assinada.boleto : null };
  }

  /** O que continua saindo depois do "para tudo", pelo nome: são ajustes da loja, e parar as autorizações não mexe neles. */
  async oQueContinua(u: Quem): Promise<string[]> {
    const e = await this.autorizacoes.escopo(u);
    const ligados = await this.ligados(e.tenantId);
    return QUAIS.filter((q) => estaLigado(q, ligados) && (e.nivel === 'presidente' || !FICHAS[q].soPresidente)).map((q) => FICHAS[q].nome);
  }

  /** Sem a tabela, ninguém registra. Qualquer outro erro é deste momento, e a tela diz. */
  private async contar<T>(oQue: string, ler: () => Promise<T>): Promise<T | 'nao' | 'erro'> {
    try {
      return await ler();
    } catch (e: any) {
      if (semTabela(e)) return 'nao';
      this.logger.warn(`o que já sai sozinho: ${oQue} não foi contado: ${String(e?.message ?? e).slice(0, 200)}`);
      return 'erro';
    }
  }

  // ─── os ajustes de agora ───────────────────────────────────────────────────

  private async ligados(tenantId: string): Promise<Ligados> {
    const uma = async (consulta: SQL): Promise<any> => {
      try {
        return linhas(await this.db.execute(consulta))[0] ?? {};
      } catch (e) {
        if (semTabela(e)) return {};
        throw e;
      }
    };
    const noAr = empresasDoAtendente();
    const [robo, mais, ig, ciencia, cupom, cancelaPorDia] = await Promise.all([
      uma(sql`select cliente_cancela, devolve_item_pix, troca_nota_cpf, conferir_entrega, aviso_atraso from robo_config where tenant_id = ${tenantId}::uuid`),
      uma(sql`select max_por_dia, cashback_ativo or aniversario_ativo or volta_ativo or inicio_mes_ativo as ativo from relacionamento_config where tenant_id = ${tenantId}::uuid`),
      uma(sql`select bool_or(marcacao_story) as story from instagram_conta where tenant_id = ${tenantId}::uuid`),
      uma(sql`select ligada from nota_compra_ciencia where tenant_id = ${tenantId}::uuid`),
      uma(sql`
        select exists (select 1 from integracao_token_loja t
                        where t.tenant_id = ${tenantId}::uuid and t.cliente = 'liame' and 'cupons.criar' = any(t.escopos) and t.revogado_em is null
                          and (t.expira_em is null or t.expira_em > now())) as ligado`),
      limiteDeCancelamentos(this.db, tenantId),
    ]);
    return {
      atendente: noAr === 'todas' || noAr.has(tenantId.toLowerCase()),
      // Estes dois nascem ligados: a empresa que nunca salvou o ajuste também tem.
      cancela: robo.cliente_cancela !== false, cpf: robo.troca_nota_cpf !== false,
      item: robo.devolve_item_pix === true, certo: robo.conferir_entrega === true, atraso: robo.aviso_atraso === true,
      euvi: ciencia.ligada === true, marketing: mais.ativo === true, story: ig.story === true, cupom: cupom.ligado === true,
      cancelaPorDia, marketingPorDia: Number(mais.max_por_dia ?? 30), tetoDasCampanhas: campanhasComTeto(),
    };
  }

  // ─── os registros ──────────────────────────────────────────────────────────

  /** `fonte` devolve `loja`, `em` e, quando mexe com dinheiro, `centavos`. A conta é por loja, no relógio dela. */
  private async porLoja(c: Contexto, fonte: SQL, chave?: SQL): Promise<(Contagem & { chave: string | null })[]> {
    const relogio = sql.join(c.relogios.map((r) => sql`(${r.loja}::uuid, ${r.mes}::timestamptz, ${r.hoje}::timestamptz)`), sql`, `);
    const [primeiro] = c.relogios;
    const lidas = linhas(
      await this.db.execute(sql`
        with relogio(loja, mes, hoje) as (values ${relogio}), saiu as (${fonte})
        select s.loja::text as loja, ${chave ?? sql`null::text`} as chave,
               count(*) filter (where s.em >= coalesce(r.mes, ${primeiro.mes}::timestamptz))::int as mes,
               count(*) filter (where s.em >= coalesce(r.hoje, ${primeiro.hoje}::timestamptz))::int as hoje,
               count(*) filter (where s.em > ${c.agora.toISOString()}::timestamptz - make_interval(hours => 24))::int as em24,
               coalesce(sum(s.centavos) filter (where s.em >= coalesce(r.mes, ${primeiro.mes}::timestamptz)), 0)::float8 as centavos
          from saiu s left join relogio r on r.loja = s.loja
         group by 1, 2`),
    );
    return lidas.map((l) => ({ loja: l.loja ?? null, chave: l.chave ?? null, mes: Number(l.mes), hoje: Number(l.hoje), em24: Number(l.em24), centavos: Number(l.centavos) }));
  }

  /** Os três de uma vez: moram no mesmo registro. */
  private async avisosDoPedido(c: Contexto): Promise<Record<'andamento' | 'certo' | 'atraso', Contagem[]>> {
    const lidos = await this.porLoja(
      c,
      sql`
        select e.unidade_id as loja, e.criado_em as em, 0::numeric as centavos,
               case when e.acao = ${ACAO_PERGUNTA} then 'certo' when e.acao = 'atrasado' then 'atraso' else 'andamento' end as qual
          from pedido_envio e
         where e.tenant_id = ${c.tenantId}::uuid and e.resultado = 'enviado' and e.criado_em >= ${this.desde(c)} and e.destino in ('cliente_whatsapp', 'cliente_cardapio')
           and e.acao = any(${listaPg([...DO_ANDAMENTO, ACAO_PERGUNTA, 'atrasado'])}::text[]) ${sqlUnidadeOuRede('e.unidade_id', c.loja)}`,
      sql`s.qual`,
    );
    const de = (q: string) => lidos.filter((x) => x.chave === q);
    return { andamento: de('andamento'), certo: de('certo'), atraso: de('atraso') };
  }

  /** O mês da loja, ou as últimas 24 horas no dia 1º: o que vier antes. */
  private desde(c: Contexto): SQL {
    return sql`least(${c.desde}::timestamptz, ${c.agora.toISOString()}::timestamptz - make_interval(hours => 24))`;
  }

  private async registroDe(q: Exclude<Qual, 'andamento' | 'certo' | 'atraso'>, c: Contexto): Promise<Contagem[]> {
    const t = sql`${c.tenantId}::uuid`;
    const desde = this.desde(c);
    if (q === 'atende') return this.respostas(c);
    if (q === 'cancela')
      return this.porLoja(c, sql`
        select p.unidade_id as loja, p.cancelado_em as em, round(coalesce(s.devolvido, s.valor, 0) * 100) as centavos
          from pedido_externo p left join pedido_estorno s on s.pedido_id = p.id and s.tenant_id = p.tenant_id and s.situacao = 'feito'
         where p.tenant_id = ${t} and p.status = 'cancelado' and p.motivo_cancelamento like ${`${CANCELADO_PELO_CLIENTE}%`} and p.cancelado_em >= ${desde} ${sqlUnidadeOuRede('p.unidade_id', c.loja)}`);
    if (q === 'item')
      return this.porLoja(c, sql`
        select a.unidade_id as loja, a.created_at as em, round(coalesce(d.devolvido, d.valor, 0) * 100) as centavos
          from pedido_alteracao a left join pedido_devolucao_pix d on d.id = a.id and d.tenant_id = a.tenant_id and d.situacao = 'feito'
         where a.tenant_id = ${t} and a.origem = 'robo' and a.situacao = 'aplicada' and (a.pedido ->> 'devolverNoPix') is not null
           and a.updated_at >= ${desde} and a.created_at >= ${desde} ${sqlUnidadeOuRede('a.unidade_id', c.loja)}`);
    if (q === 'cpf')
      return this.porLoja(c, sql`
        select n.unidade_id as loja, n.cancelada_em as em, 0::numeric as centavos from nota_fiscal n
         where n.tenant_id = ${t} and n.status = 'cancelada' and n.cancelada_em >= ${desde} and n.justificativa_cancelamento = ${JUSTIFICATIVA_DO_CPF}
           and n.cancelada_por_id is null ${sqlUnidadeOuRede('n.unidade_id', c.loja)}`);
    if (q === 'cupom')
      return this.porLoja(c, sql`
        select i.unidade_id as loja, i.criado_em as em, 0::numeric as centavos from integracao_cupom i
         where i.tenant_id = ${t} and i.cliente = 'liame' and i.criado_em >= ${desde}`);
    if (q === 'euvi')
      return this.porLoja(c, sql`
        select r.unidade_id as loja, r.registrada_em as em, 0::numeric as centavos
          from nota_compra n join nota_compra_resposta r on r.nota_id = n.id and r.tenant_id = n.tenant_id
         where n.tenant_id = ${t} and n.ciencia_em >= ${desde} and r.tipo = 'ciencia' and r.origem = 'automatica' and r.situacao = 'registrada' and r.registrada_em is not null`);
    if (q === 'marketing')
      return this.porLoja(c, sql`
        select m.unidade_id as loja, m.enviado_em as em, 0::numeric as centavos from relacionamento_envio m
         where m.tenant_id = ${t} and m.status = 'enviado' and m.dia >= ${somarDias(c.desde.slice(0, 10), -1)}::date and m.enviado_em is not null ${sqlUnidadeOuRede('m.unidade_id', c.loja)}`);
    return this.porLoja(c, sql`
      select k.unidade_id as loja, m.respondido_em as em, 0::numeric as centavos
        from instagram_marcacao m
        left join instagram_conta i on i.tenant_id = m.tenant_id and i.ig_user_id = m.ig_user_id
        left join cardapio_config k on k.tenant_id = m.tenant_id and k.id = i.cardapio_id
       where m.tenant_id = ${t} and m.tipo = 'story' and m.estado = 'agradecida' and m.marcado_em >= ${desde} - interval '2 days' and m.respondido_em is not null
             ${sqlUnidadeOuRede('k.unidade_id', c.loja)}`);
  }

  /** A mesma conta de Atendimento › Números: cada resposta do atendente. */
  private async respostas(c: Contexto): Promise<Contagem[]> {
    const ate = c.agora.toISOString();
    const [r] = c.relogios;
    const de = (inicio: string) => respostasDoAtendente(this.db, c.tenantId, c.loja, { de: inicio, ate }).then((x) => x.respondidas);
    const mes = await de(r.mes);
    return [{ loja: null, mes, hoje: await de(r.hoje), em24: 0, centavos: 0 }];
  }

  /** O que saiu neste mês pela frase assinada, nas lojas que a pessoa vê. */
  private async comAutorizacao(c: Contexto, hoje: string, presidente: boolean): Promise<{ quantas: number; boleto: TelaDoSozinho['boleto'] }> {
    // As que são da empresa inteira não entram na conta do gerente: o número contaria a ele que existem.
    const tipos = TIPOS.filter((t) => presidente || !CATALOGO[t].soPresidente);
    const [l] = linhas(
      await this.db.execute(sql`
        select count(*)::int as quantas, count(*) filter (where u.tipo = 'boleto')::int as boletos,
               coalesce(sum((u.dados ->> 'centavos')::bigint) filter (where u.tipo = 'boleto'), 0)::float8 as centavos,
               exists (select 1 from mister_autorizacao a where a.tenant_id = ${c.tenantId}::uuid and a.tipo = 'boleto') as assinou
          from mister_autorizacao_uso u
         where u.tenant_id = ${c.tenantId}::uuid and u.dia >= ${`${hoje.slice(0, 7)}-01`}::date and u.situacao = any(${listaPg(OCUPAM)}::text[]) and u.tipo = any(${listaPg(tipos)}::text[])
           and u.unidade_id = any(${listaPg(c.lojas.map((x) => x.id))}::uuid[])`),
    );
    return { quantas: Number(l?.quantas ?? 0), boleto: l?.assinou ? { nome: CATALOGO.boleto.nome, vezes: Number(l.boletos), centavos: Number(l.centavos) } : null };
  }
}

function relogioDe(l: Loja, agora: Date): Relogio {
  const fuso = fusoValido(l.fuso) ? l.fuso! : FUSO_OPERACAO;
  const hoje = hojeNa(l, agora);
  const meiaNoite = (dia: string) => instanteDoRelogio(`${dia}T00:00`, fuso)!.toISOString();
  return { loja: l.id, mes: meiaNoite(`${hoje.slice(0, 7)}-01`), hoje: meiaNoite(hoje) };
}
