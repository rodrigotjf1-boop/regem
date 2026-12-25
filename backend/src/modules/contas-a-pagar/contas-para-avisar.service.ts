import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { dataNoFuso, dataNoFusoDaLoja, somarDias } from '../../common/data';
import { SALDO_DO_TITULO } from '../../common/saldo-do-titulo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { lojaOuUnica, micros } from './conta-agora';
import { centavos, inteiro, linhas, listaPg, type Loja } from './contas.comum';
import { categoriaDe, soDoPresidente, type Categoria } from './contas.regras';
import { ContasLeituraService, type ContaFaltando } from './contas-leitura.service';
import { semOsDados } from './contas-pelo-mister.service';
import { janelaDoPagamento, procurarNoExtrato } from './extrato-das-contas';
import { textoDoMotivo, type Motivo } from './quem-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE AS CONTAS A PAGAR TÊM A AVISAR — a leitura de todas as empresas, para a rotina de avisos do Mister. Só LÊ, e não conhece o
// Mister (ERR-625): devolve os fatos, e quem escreve a mensagem e escolhe a quem vai é ele.
//
//  • Uma leitura por assunto, cada uma com o seu erro: a que falha volta `null`, e o aviso que está aberto continua como está (nunca
//    "resolvido" por falta de leitura).
//  • Conta e chave Pix de ninguém saem daqui. O telefone é o do cadastro do fornecedor, nunca o da cobrança.

/** A conta vencida e não paga fica nos avisos até 30 dias depois. */
const VENCIDA_ATE = 30;
/** A maior antecedência do aviso de vencimento, com um dia de folga para o fuso da loja. */
const ANTES = 4;
/** Há quanto tempo a mudança de um fornecedor ainda é novidade. */
const DIAS_DA_MUDANCA = 2;
/** O que falta chegar muda uma vez por dia: relê-se a cada 10 minutos, e no máximo estas empresas de cada vez. */
const VALE_POR_MS = 10 * 60_000;
const EMPRESAS_POR_VOLTA = 40;

interface DaConta { tenantId: string; lojaId: string | null; loja: string | null; fuso: string | null }
export interface ContaVencendo extends DaConta {
  id: string; tituloId: string; quem: string; centavos: number; vencimento: string; linhaDigitavel: string | null; pix: string | null; documentoId: string | null; soPresidente: boolean;
}
export interface ContaSegurada extends DaConta {
  id: string; versao: string; quem: string; centavos: number | null; vencimento: string | null; motivos: string[]; fornecedor: string | null; telefone: string | null;
  mandou: { nome: string | null; perfil: string | null };
  /** O gerente pediu que o presidente olhe: o aviso sai de novo, com o nome dele. */
  pediu: { nome: string | null; em: string } | null;
}
export interface ContaComCorte extends DaConta {
  id: string; categoria: Categoria; quem: string; centavos: number | null; vencimento: string | null; avisoEm: string | null; aPartirDe: string | null; ultimoDia: string | null; naLista: boolean;
}
export interface ContaNoExtrato extends DaConta { id: string; quem: string; centavos: number; linha: { id: string; data: string; descricao: string } }
export interface ContaEsperada extends DaConta, Pick<ContaFaltando, 'id' | 'nome' | 'empresa' | 'ate' | 'esperada' | 'dias'> { soPresidente: boolean }
export interface FornecedorQueMudou { tenantId: string; id: string; fornecedorId: string; fornecedor: string; campos: string[]; quem: string | null; em: string }

/** `null` = não deu para ler agora. `naoLidas` = as empresas em que não deu para ver que conta não chegou. */
export interface ContasParaAvisar {
  vencendo: ContaVencendo[] | null;
  seguradas: ContaSegurada[] | null;
  cortes: ContaComCorte[] | null;
  noExtrato: ContaNoExtrato[] | null;
  naoChegaram: ContaEsperada[] | null;
  naoLidas: string[];
  fornecedores: FornecedorQueMudou[] | null;
}

const daLinha = (l: any): DaConta => ({ tenantId: String(l.tenantId), lojaId: l.lojaId ?? null, loja: l.loja ?? null, fuso: l.fuso ?? null });

@Injectable()
export class ContasParaAvisarService {
  private readonly log = new Logger('ContasAPagar');
  /** O que falta chegar em cada empresa, e quando se leu. */
  private readonly faltam = new Map<string, { em: number; contas: ContaEsperada[] }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leitura: ContasLeituraService,
  ) {}

  /** `empresas` = só estas (a tela que relê a dela, os testes); sem elas, todas. Com a conferência desligada, `null`: vale o de sempre. */
  async ler(empresas: readonly string[] | null, agora: Date): Promise<ContasParaAvisar | null> {
    if (!contasConferidasLigada()) return null;
    const so = (coluna: SQL): SQL => (empresas ? sql`and ${coluna} = any(${listaPg(empresas)}::uuid[])` : sql``);
    const esperadas = await this.semParar('as contas que não chegaram', () => this.naoChegaram(so, agora, !empresas));
    return {
      vencendo: await this.semParar('as que vencem', () => this.vencendo(so, agora)),
      seguradas: await this.semParar('as seguradas', () => this.seguradas(so)),
      cortes: await this.semParar('os avisos de corte', () => this.cortes(so)),
      noExtrato: await this.semParar('os pagamentos no extrato', () => this.noExtrato(so, agora)),
      naoChegaram: esperadas?.contas ?? null,
      naoLidas: esperadas?.naoLidas ?? [],
      fornecedores: await this.semParar('os fornecedores que mudaram', () => this.fornecedores(so, agora)),
    };
  }

  private async semParar<T>(oQue: string, ler: () => Promise<T>): Promise<T | null> {
    try {
      return await ler();
    } catch (e) {
      this.log.warn(`Avisos: não deu para ler ${oQue}: ${semOsDados(e)}`);
      return null;
    }
  }

  // ── as que vencem ───────────────────────────────────────────────────────────────────────────

  /**
   * Toda conta lançada e em aberto perto do vencimento, venha de onde vier — menos a que espera a conferência e a que espera o
   * comprovante (CB-6). Das que não vieram de um papel lido, só as lançadas ou a vencer desde que a conferência começou: ligar a chave
   * não pode virar uma enxurrada das contas velhas.
   */
  private async vencendo(so: (c: SQL) => SQL, agora: Date): Promise<ContaVencendo[]> {
    const hoje = dataNoFuso(agora);
    const lidas = linhas(
      await this.db.execute(sql`
        select t.tenant_id::text as "tenantId", l.id::text as "lojaId", lj.nome as loja, lj.timezone as fuso, coalesce(c.id, t.id)::text as id, t.id::text as "tituloId",
               coalesce(c.quem, d.beneficiario, f.nome, t.descricao) as quem, t.categoria, ${SALDO_DO_TITULO} as saldo, to_char(t.vencimento, 'YYYY-MM-DD') as vencimento,
               coalesce(c.linha_digitavel, d.linha_digitavel) as "linhaDigitavel", d.dados ->> 'pix' as pix, d.id::text as "documentoId"
          from titulo_financeiro t
          join empresa emp on emp.id = t.tenant_id and emp.deleted_at is null
          left join conta_pagar c on c.titulo_id = t.id and c.tenant_id = t.tenant_id
          left join conta_pagar_ajuste aj on aj.tenant_id = t.tenant_id
          left join mister_documento d on d.titulo_id = t.id and d.tenant_id = t.tenant_id and d.situacao = 'lancado'
          left join fornecedor f on f.id = coalesce(c.fornecedor_id, t.fornecedor_id) and f.tenant_id = t.tenant_id
          left join lateral (select ${lojaOuUnica(sql`coalesce(c.unidade_id, t.unidade_id)`, sql`t.tenant_id`)} as id) l on true
          left join unidade lj on lj.id = l.id and lj.tenant_id = t.tenant_id
         where t.status = 'aberto' and t.tipo = 'pagar' and t.vencimento between ${somarDias(hoje, -VENCIDA_ATE - 1)}::date and ${somarDias(hoje, ANTES)}::date
           and (c.id is null or c.situacao = 'lancada')
           and (d.id is not null or t.created_at >= aj.ligada_em or t.vencimento >= aj.ligada_em::date)
           and not exists (select 1 from conta_pagar_baixa b where b.tenant_id = t.tenant_id and b.titulo_id = t.id and b.situacao = 'esperando')
           ${so(sql`t.tenant_id`)}
         order by t.id, d.criado_em desc nulls last`),
    );
    const contas = new Map<string, ContaVencendo>();
    for (const l of lidas) {
      const saldo = centavos(l.saldo);
      // Dois papéis na mesma conta são uma conta só.
      if (saldo <= 0 || contas.has(l.tituloId)) continue;
      contas.set(l.tituloId, {
        ...daLinha(l), id: String(l.id), tituloId: String(l.tituloId), quem: String(l.quem ?? ''), centavos: saldo, vencimento: String(l.vencimento),
        linhaDigitavel: l.linhaDigitavel ?? null, pix: l.pix ?? null, documentoId: l.documentoId ?? null, soPresidente: soDoPresidente(categoriaDe(l.categoria)),
      });
    }
    return [...contas.values()];
  }

  // ── as seguradas ─────────────────────────────────────────────────────────────────────────────

  /**
   * As que esperam o presidente. A que ele mesmo mandou e viu ser segurada na hora não vira um segundo aviso — só se o gerente pedir
   * que ele olhe.
   */
  private async seguradas(so: (c: SQL) => SQL): Promise<ContaSegurada[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        select c.tenant_id::text as "tenantId", l.id::text as "lojaId", lj.nome as loja, lj.timezone as fuso, c.id::text as id, c.quem,
               ${micros(sql`c.updated_at`)} || '.' || ${micros(sql`t.updated_at`)} as versao,
               case when t.id is not null then ${SALDO_DO_TITULO} end as saldo, c.valor_centavos as "valorCentavos",
               to_char(coalesce(t.vencimento, c.vencimento), 'YYYY-MM-DD') as vencimento, c.motivos, c.mandada_por_nome as "mandouNome", c.mandada_perfil as "mandouPerfil",
               f.nome as fornecedor, nullif(btrim(case when r.fornecedor_id is not null then r.telefone else f.telefone end), '') as telefone,
               pediu.quem_nome as "pediuNome", pediu.criado_em as "pediuEm"
          from conta_pagar c
          join empresa emp on emp.id = c.tenant_id and emp.deleted_at is null
          left join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id
          left join fornecedor f on f.id = c.fornecedor_id and f.tenant_id = c.tenant_id
          left join fornecedor_recebe r on r.fornecedor_id = f.id and r.tenant_id = f.tenant_id
          left join lateral (select ${lojaOuUnica(sql`coalesce(c.unidade_id, t.unidade_id)`, sql`c.tenant_id`)} as id) l on true
          left join unidade lj on lj.id = l.id and lj.tenant_id = c.tenant_id
          left join lateral (
            select e.criado_em, exists (select 1 from conta_pagar_evento x where x.tenant_id = e.tenant_id and x.conta_id = e.conta_id and x.acao in ('chegou', 'voltou')
                                           and x.perfil = 'presidente' and x.criado_em between e.criado_em - interval '2 minutes' and e.criado_em) as "eleViu"
              from conta_pagar_evento e where e.tenant_id = c.tenant_id and e.conta_id = c.id and e.acao = 'segurada'
             order by e.criado_em desc, e.id desc limit 1) segurou on true
          left join lateral (
            select e.quem_nome, e.criado_em from conta_pagar_evento e where e.tenant_id = c.tenant_id and e.conta_id = c.id and e.acao = 'avisou_o_presidente'
             order by e.criado_em desc, e.id desc limit 1) pediu on true
         where c.situacao = 'segurada' and (t.id is null or t.status <> 'cancelado')
           and (not coalesce(segurou."eleViu", false) or pediu.criado_em > segurou.criado_em) ${so(sql`c.tenant_id`)}`),
    );
    return lidas.map((l) => ({
      ...daLinha(l), id: String(l.id), versao: String(l.versao), quem: String(l.quem ?? ''), centavos: l.saldo != null ? Math.max(0, centavos(l.saldo)) : inteiro(l.valorCentavos), vencimento: l.vencimento ?? null,
      // Este aviso é só do presidente: ele vê valores.
      motivos: ((l.motivos ?? []) as Motivo[]).map((m) => textoDoMotivo(m, true)), fornecedor: l.fornecedor ?? null, telefone: l.telefone ?? null,
      mandou: { nome: l.mandouNome ?? null, perfil: l.mandouPerfil ?? null },
      pediu: l.pediuEm ? { nome: l.pediuNome ?? null, em: new Date(l.pediuEm).toISOString() } : null,
    }));
  }

  // ── o aviso de corte ───────────────────────────────────────────────────────────────────────────

  /** As contas com aviso de corte ainda por pagar, também a segurada e a conferir. A que espera o comprovante parou de avisar. */
  private async cortes(so: (c: SQL) => SQL): Promise<ContaComCorte[]> {
    const comCorte = sql`(x.corte_aviso_em is not null or x.corte_recebido_em is not null or x.corte_a_partir_de is not null)`;
    const lidas = linhas(
      await this.db.execute(sql`
        with alvo as (
          select x.id, x.tenant_id from conta_pagar x where x.situacao in ('segurada', 'conferir') and ${comCorte} ${so(sql`x.tenant_id`)}
          union
          select x.id, x.tenant_id from titulo_financeiro tt join conta_pagar x on x.titulo_id = tt.id and x.tenant_id = tt.tenant_id
           where tt.status = 'aberto' and tt.tipo = 'pagar' and x.situacao = 'lancada' and ${comCorte} ${so(sql`tt.tenant_id`)}
             and not exists (select 1 from conta_pagar_baixa b where b.tenant_id = tt.tenant_id and b.titulo_id = tt.id and b.situacao = 'esperando')
        )
        select c.tenant_id::text as "tenantId", l.id::text as "lojaId", lj.nome as loja, lj.timezone as fuso, c.id::text as id, c.quem, c.categoria, t.categoria as "tituloCategoria",
               case when t.id is not null then ${SALDO_DO_TITULO} end as saldo, c.valor_centavos as "valorCentavos", to_char(coalesce(t.vencimento, c.vencimento), 'YYYY-MM-DD') as vencimento,
               to_char(c.corte_aviso_em, 'YYYY-MM-DD') as "avisoEm", to_char(c.corte_a_partir_de, 'YYYY-MM-DD') as "aPartirDe", to_char(c.corte_ultimo_dia, 'YYYY-MM-DD') as "ultimoDia", c.situacao
          from alvo a
          join conta_pagar c on c.id = a.id and c.tenant_id = a.tenant_id
          join empresa emp on emp.id = c.tenant_id and emp.deleted_at is null
          left join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id
          left join lateral (select ${lojaOuUnica(sql`coalesce(c.unidade_id, t.unidade_id)`, sql`c.tenant_id`)} as id) l on true
          left join unidade lj on lj.id = l.id and lj.tenant_id = c.tenant_id
         where t.id is null or t.status <> 'cancelado'`),
    );
    return lidas
      .filter((l) => l.saldo == null || centavos(l.saldo) > 0)
      .map((l) => ({
        ...daLinha(l), id: String(l.id), quem: String(l.quem ?? ''), categoria: l.tituloCategoria != null ? categoriaDe(l.tituloCategoria) : ((l.categoria ?? 'outra') as Categoria),
        centavos: l.saldo != null ? centavos(l.saldo) : inteiro(l.valorCentavos), vencimento: l.vencimento ?? null, avisoEm: l.avisoEm ?? null, aPartirDe: l.aPartirDe ?? null, ultimoDia: l.ultimoDia ?? null,
        naLista: l.situacao === 'lancada',
      }));
  }

  // ── o pagamento que apareceu no extrato ────────────────────────────────────────────────────────────

  /**
   * Quem tocou "Já paguei" espera o extrato: a linha que pode ser o pagamento é a mesma que a gaveta mostra. Uma consulta de todas as
   * empresas diz em quais há alguma linha do mesmo valor; só nelas se procura.
   */
  private async noExtrato(so: (c: SQL) => SQL, agora: Date): Promise<ContaNoExtrato[]> {
    const esperando = linhas(
      await this.db.execute(sql`
        select t.tenant_id::text as "tenantId", l.id::text as "lojaId", lj.nome as loja, lj.timezone as fuso, c.id::text as id, c.quem, c.recebe_nome as "recebeNome", f.nome as fornecedor,
               ${SALDO_DO_TITULO} as saldo, to_char(t.vencimento, 'YYYY-MM-DD') as vencimento, least(c.mandada_em, t.created_at) as "chegouEm", b.ja_paguei_em as "jaPagueiEm"
          from conta_pagar_baixa b
          join titulo_financeiro t on t.id = b.titulo_id and t.tenant_id = b.tenant_id and t.status = 'aberto'
          join conta_pagar c on c.titulo_id = t.id and c.tenant_id = t.tenant_id and c.situacao = 'lancada'
          join empresa emp on emp.id = t.tenant_id and emp.deleted_at is null
          left join fornecedor f on f.id = c.fornecedor_id and f.tenant_id = c.tenant_id
          left join lateral (select ${lojaOuUnica(sql`coalesce(c.unidade_id, t.unidade_id)`, sql`t.tenant_id`)} as id) l on true
          left join unidade lj on lj.id = l.id and lj.tenant_id = t.tenant_id
         where b.situacao = 'esperando' ${so(sql`b.tenant_id`)}
           and exists (select 1 from banco_lancamento x where x.tenant_id = b.tenant_id and x.unidade_id = l.id and x.retificado_em is null and x.situacao in ('so_no_banco', 'a_conferir')
                          and x.data >= (b.ja_paguei_em - interval '60 days')::date and -x.valor_centavos = round(${SALDO_DO_TITULO} * 100)::bigint)`),
    );
    const porEmpresa = new Map<string, any[]>();
    for (const l of esperando) porEmpresa.set(l.tenantId, [...(porEmpresa.get(l.tenantId) ?? []), l]);
    const achadas: ContaNoExtrato[] = [];
    for (const [tenantId, dela] of porEmpresa) {
      const instante = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
      const linhasDoBanco = await procurarNoExtrato(this.db, tenantId, dela.map((l) => janelaDoPagamento({
        id: String(l.id), lojaId: l.lojaId ?? null, centavos: Math.max(0, centavos(l.saldo)), chegouEm: instante(l.chegouEm), jaPagueiEm: instante(l.jaPagueiEm), vencimento: l.vencimento ?? null,
        nomes: [l.quem, l.recebeNome, l.fornecedor],
      }, dataNoFusoDaLoja(agora, l.fuso ?? null))));
      for (const l of dela) {
        const linha = linhasDoBanco.get(String(l.id));
        if (linha) achadas.push({ ...daLinha(l), id: String(l.id), quem: String(l.quem ?? ''), centavos: centavos(l.saldo), linha: { id: linha.id, data: linha.data, descricao: linha.descricao } });
      }
    }
    return achadas;
  }

  // ── a conta de todo mês que não chegou ─────────────────────────────────────────────────────────────

  /**
   * A mesma conta que a tela mostra em "Ainda não chegaram" (CB-8). Relida de cada empresa a cada 10 minutos, as mais atrasadas na
   * frente; a que ainda não coube nesta volta fica em `naoLidas`, e o aviso dela continua como está.
   */
  private async naoChegaram(so: (c: SQL) => SQL, agora: Date, todas: boolean): Promise<{ contas: ContaEsperada[]; naoLidas: string[] }> {
    const lojas = linhas(
      await this.db.execute(sql`
        select aj.tenant_id::text as "tenantId", u.id::text as id, u.nome, u.timezone as fuso
          from conta_pagar_ajuste aj
          join empresa emp on emp.id = aj.tenant_id and emp.deleted_at is null
          join unidade u on u.tenant_id = aj.tenant_id and u.deleted_at is null
         where true ${so(sql`aj.tenant_id`)}
         order by u.nome, u.id`),
    );
    const daEmpresa = new Map<string, Loja[]>();
    for (const l of lojas) daEmpresa.set(l.tenantId, [...(daEmpresa.get(l.tenantId) ?? []), { id: String(l.id), nome: String(l.nome ?? ''), fuso: l.fuso ?? null }]);
    const lidaEm = (t: string) => this.faltam.get(t)?.em ?? 0;
    const relidas = [...daEmpresa.keys()].filter((t) => Math.abs(agora.getTime() - lidaEm(t)) >= VALE_POR_MS).sort((a, b) => lidaEm(a) - lidaEm(b)).slice(0, EMPRESAS_POR_VOLTA);
    for (const tenantId of relidas) {
      const dela = daEmpresa.get(tenantId) as Loja[];
      const fuso = new Map(dela.map((l) => [l.id, l.fuso]));
      try {
        const contas = (await this.leitura.faltando(tenantId, dela, agora)).map((c) => ({
          tenantId, lojaId: c.lojaId, loja: c.loja, fuso: fuso.get(c.lojaId) ?? null, id: c.id, nome: c.nome, empresa: c.empresa, ate: c.ate, esperada: c.esperada, dias: c.dias,
          soPresidente: soDoPresidente(categoriaDe(c.nome)),
        }));
        this.faltam.set(tenantId, { em: agora.getTime(), contas });
      } catch (e) {
        this.log.warn(`Avisos: não deu para ler as contas que não chegaram de uma empresa: ${semOsDados(e)}`);
        this.faltam.delete(tenantId);
      }
    }
    if (todas) for (const t of [...this.faltam.keys()]) if (!daEmpresa.has(t)) this.faltam.delete(t);
    return {
      contas: [...daEmpresa.keys()].flatMap((t) => this.faltam.get(t)?.contas ?? []),
      naoLidas: [...daEmpresa.keys()].filter((t) => !this.faltam.has(t)),
    };
  }

  /** O que alguém acabou de responder ("Não vem mais", a foto que chegou) vale já: a empresa é relida na próxima volta. */
  esquecer(tenantId: string): void {
    this.faltam.delete(tenantId);
  }

  // ── o fornecedor que mudou ───────────────────────────────────────────────────────────────────────

  /** A mudança de como um fornecedor recebe, dos últimos dias (CB-7). O telefone e o e-mail não entram: não é por eles que se paga. */
  private async fornecedores(so: (c: SQL) => SQL, agora: Date): Promise<FornecedorQueMudou[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        select h.id::text as id, h.tenant_id::text as "tenantId", f.id::text as "fornecedorId", f.nome as fornecedor, h.quem_nome as quem, h.criado_em as em,
               (select array_agg(distinct m ->> 'campo') from jsonb_array_elements(h.mudancas) m) as campos
          from fornecedor_recebe_historico h
          join empresa emp on emp.id = h.tenant_id and emp.deleted_at is null
          join fornecedor f on f.id = h.fornecedor_id and f.tenant_id = h.tenant_id
         where h.o_que = 'recebe' and h.criado_em >= ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DA_MUDANCA}::int) ${so(sql`h.tenant_id`)}
         order by h.criado_em, h.id`),
    );
    return lidas.map((l) => ({
      tenantId: String(l.tenantId), id: String(l.id), fornecedorId: String(l.fornecedorId), fornecedor: String(l.fornecedor ?? ''), campos: ((l.campos ?? []) as (string | null)[]).filter((c): c is string => !!c),
      quem: l.quem ?? null, em: new Date(l.em).toISOString(),
    }));
  }
}
