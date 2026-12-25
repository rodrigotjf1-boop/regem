import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { hojeISO, somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { lojaOuUnica, STATUS_DO_TITULO } from './conta-agora';
import { garantirDeTodoMes, linhas, listaPg, retratar } from './contas.comum';
import { EXTRATO_ANTES, EXTRATO_DEPOIS } from './contas.regras';
import { procurarNoExtrato } from './extrato-das-contas';
import { GravacaoDasContas } from './gravacao-das-contas.service';
import { QuemRecebeService, type Lugar } from './quem-recebe.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VOLTA DAS CONTAS A PAGAR — o que ninguém toca numa tela para acontecer:
//
//  1. A empresa começa: grava desde quando a conferência vale nela (`conta_pagar_ajuste.ligada_em`), tira o retrato do cadastro de cada
//     fornecedor (o que vale até alguém mudar com o PIN) e põe luz, água, gás e internet em cada loja. Nada de antes disso é julgado.
//     O fornecedor cadastrado depois ganha o retrato dele na volta seguinte.
//  2. O que o servidor da loja lançou, corrigiu ou deu baixa sem o PIN chega pelo sync e passa pela conferência (`acompanhar`).
//  3. O pagamento da baixa feita com o PIN aparece no extrato: a prova ganha a linha do banco.
//
// Nada aqui lança, paga ou desfaz. O que falta fazer está sempre no banco: a volta que cai no meio continua na seguinte, e o que falha
// sai da frente dos outros por um tempo.

/** Quantos de cada um por volta. */
const LOTE = 200;
/** Por quanto tempo o que falhou espera, sem segurar os outros. */
const DESCANSO_MS = 30 * 60_000;
/** Até quantos dias depois do pagamento o extrato ainda pode chegar: o arquivo do banco entra uma vez por mês em muita loja. */
const EXTRATO_CHEGA_EM = 40;

export interface Volta { empresas: number; daLoja: number; noExtrato: number; falhas: number }

@Injectable()
export class VoltaDasContasService {
  private readonly log = new Logger('ContasAPagar');
  private readonly descanso = new Map<string, number>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly gravacao: GravacaoDasContas,
    private readonly quemRecebe: QuemRecebeService,
  ) {}

  /** `soDaEmpresa` é só do teste (V32): as specs dividem o banco. */
  async volta(soDaEmpresa?: string): Promise<Volta> {
    for (const [id, ate] of this.descanso) if (ate <= Date.now()) this.descanso.delete(id);
    const v: Volta = { empresas: 0, daLoja: 0, noExtrato: 0, falhas: 0 };
    await this.comecar(v, soDaEmpresa);
    await this.osFornecedoresNovos(v, soDaEmpresa);
    await this.oQueVeioDaLoja(v, soDaEmpresa);
    await this.oQueApareceuNoExtrato(v, soDaEmpresa);
    return v;
  }

  private foraDoDescanso(coluna: SQL): SQL {
    return this.descanso.size ? sql`and ${coluna} <> all(${listaPg([...this.descanso.keys()])}::uuid[])` : sql``;
  }

  /** Um de cada vez: o que falha vai para o log e sai da frente. O texto do erro não leva dado de quem recebe. */
  private async cada(v: Volta, id: string, oQue: string, fazer: () => Promise<boolean>): Promise<boolean> {
    try {
      return await fazer();
    } catch (e: any) {
      v.falhas += 1;
      this.descanso.set(id, Date.now() + DESCANSO_MS);
      const erro = e?.cause ?? e;
      this.log.error(`${oQue} ${id}: ${erro?.code ? `[${erro.code}] ` : ''}${String(erro?.message ?? erro).split('\n')[0].slice(0, 160)}`);
      return false;
    }
  }

  // ── 1. a empresa começa ───────────────────────────────────────────────────────────────────────────────────────────────────

  private async comecar(v: Volta, soDaEmpresa?: string): Promise<void> {
    const novas = linhas(
      await this.db.execute(sql`
        select e.id::text as id from empresa e
         where e.deleted_at is null ${soDaEmpresa ? sql`and e.id = ${soDaEmpresa}::uuid` : sql``}
           and not exists (select 1 from conta_pagar_ajuste a where a.tenant_id = e.id) ${this.foraDoDescanso(sql`e.id`)}
         order by e.created_at, e.id limit ${LOTE}`),
    );
    for (const { id } of novas) {
      const comecou = await this.cada(v, id, 'A empresa não começou a conferir as contas', () =>
        // Tudo ou nada: o "desde quando" sem o retrato deixaria a mudança de amanhã passar por cadastro de sempre.
        this.gravacao.emTransacao(async (tx) => {
          const [nasceu] = linhas(await tx.execute(sql`insert into conta_pagar_ajuste (tenant_id) values (${id}::uuid) on conflict do nothing returning tenant_id`));
          if (!nasceu) return false;
          await retratar(tx, id, null);
          await garantirDeTodoMes(tx, id, null);
          return true;
        }));
      if (comecou) v.empresas += 1;
    }
  }

  /**
   * O fornecedor que entrou no cadastro depois (na tela, ou vindo da loja): o retrato é o de agora. Sem ele, o CNPJ e o telefone trocados
   * no computador da loja, sem o PIN, passariam a valer sem ninguém saber.
   */
  private async osFornecedoresNovos(v: Volta, soDaEmpresa?: string): Promise<void> {
    const empresas = linhas(
      await this.db.execute(sql`
        select distinct f.tenant_id::text as id
          from conta_pagar_ajuste a join fornecedor f on f.tenant_id = a.tenant_id and f.deleted_at is null
         where not exists (select 1 from fornecedor_recebe r where r.tenant_id = f.tenant_id and r.fornecedor_id = f.id)
           ${soDaEmpresa ? sql`and f.tenant_id = ${soDaEmpresa}::uuid` : sql``} ${this.foraDoDescanso(sql`f.tenant_id`)}
         limit ${LOTE}`),
    );
    for (const { id } of empresas)
      await this.cada(v, id, 'O retrato dos fornecedores novos não foi tirado', async () => {
        await retratar(this.db, id, null);
        return true;
      });
  }

  // ── 2. o que o servidor da loja fez ───────────────────────────────────────────────────────────────────────────────────────

  /**
   * Os títulos que passaram por fora da conferência: o que nasceu depois de ela ligada e não tem a linha dela; o que estava segurado ou
   * a conferir e a loja pagou; e o que estava lançado e a loja mudou de valor. A lista usa a mesma régua de quem trata (a conta que diz
   * "aberta" e já está coberta pelas baixas conta como paga): o que ela traz sempre tem o que fazer, e nada fica ocupando a vez.
   */
  private async oQueVeioDaLoja(v: Volta, soDaEmpresa?: string): Promise<void> {
    const lidos = linhas(
      await this.db.execute(sql`
        select t.id::text as id, t.tenant_id::text as "tenantId", ${lojaOuUnica(sql`t.unidade_id`, sql`t.tenant_id`)}::text as "lojaId"
          from conta_pagar_ajuste a
          join titulo_financeiro t on t.tenant_id = a.tenant_id and t.tipo = 'pagar' and t.status <> 'cancelado'
          left join conta_pagar c on c.tenant_id = t.tenant_id and c.titulo_id = t.id
         where ((c.id is null and t.created_at >= a.ligada_em)
             or (c.situacao in ('segurada', 'conferir') and t.status = 'pago')
             or (c.situacao = 'lancada' and t.status = 'aberto' and c.valor_centavos is distinct from nullif(round(t.valor * 100), 0)::bigint and ${STATUS_DO_TITULO} = 'aberto'))
           ${soDaEmpresa ? sql`and t.tenant_id = ${soDaEmpresa}::uuid` : sql``} ${this.foraDoDescanso(sql`t.id`)}
         order by t.created_at, t.id limit ${LOTE}`),
    ) as { id: string; tenantId: string; lojaId: string | null }[];
    // A cidade de cada loja se lê uma vez por volta, fora da transação.
    const lugares = new Map<string, Lugar | null>();
    for (const t of lidos) {
      const fez = await this.cada(v, t.id, 'A conta que veio da loja não foi conferida', async () => {
        const chave = `${t.tenantId}|${t.lojaId ?? ''}`;
        if (!lugares.has(chave)) lugares.set(chave, await this.quemRecebe.lugarDaLoja(t.tenantId, t.lojaId));
        return !!(await this.gravacao.acompanhar(t.tenantId, t.id, lugares.get(chave) ?? null));
      });
      if (fez) v.daLoja += 1;
    }
  }

  // ── 3. o pagamento que apareceu no extrato ────────────────────────────────────────────────────────────────────────────────

  /**
   * A baixa com o PIN (ou com o cupom) já vale; o extrato que chega depois só junta a linha do banco a ela. Em dinheiro não há linha. A
   * lista só traz a baixa que tem uma linha livre do mesmo valor, na mesma loja e perto do dia: a que não tem não ocupa a vez de outra.
   */
  private async oQueApareceuNoExtrato(v: Volta, soDaEmpresa?: string): Promise<void> {
    const lidas = linhas(
      await this.db.execute(sql`
        select b.id::text as id, b.tenant_id::text as "tenantId", b.conta_id::text as "contaId", b.valor_centavos as centavos, to_char(b.pago_em, 'YYYY-MM-DD') as "pagoEm",
               l.id::text as "lojaId", c.quem, c.recebe_nome as "recebeNome", f.nome as fornecedor
          from conta_pagar_baixa b
          join conta_pagar c on c.id = b.conta_id and c.tenant_id = b.tenant_id
          join titulo_financeiro t on t.id = b.titulo_id and t.tenant_id = b.tenant_id
          join lancamento_caixa x on x.id = b.lancamento_id and x.tenant_id = b.tenant_id and x.forma is distinct from 'dinheiro'
          left join fornecedor f on f.id = c.fornecedor_id and f.tenant_id = c.tenant_id
          cross join lateral (select ${lojaOuUnica(sql`coalesce(c.unidade_id, t.unidade_id)`, sql`b.tenant_id`)} as id) l
         where b.situacao = 'feita' and b.prova <> 'extrato' and b.banco_lancamento_id is null and b.pago_em >= ${somarDias(hojeISO(), -EXTRATO_CHEGA_EM)}::date
           ${soDaEmpresa ? sql`and b.tenant_id = ${soDaEmpresa}::uuid` : sql``} ${this.foraDoDescanso(sql`b.id`)}
           and exists (
             select 1 from banco_lancamento e
              where e.tenant_id = b.tenant_id and e.unidade_id = l.id and -e.valor_centavos = b.valor_centavos
                and e.data between b.pago_em - ${EXTRATO_ANTES}::int and b.pago_em + ${EXTRATO_DEPOIS}::int
                and e.retificado_em is null and e.situacao in ('so_no_banco', 'a_conferir')
                and not exists (select 1 from conta_pagar_baixa o where o.tenant_id = e.tenant_id and o.banco_lancamento_id = e.id and o.situacao = 'feita'))
         order by b.pago_em, b.id limit ${LOTE}`),
    );
    const porEmpresa = new Map<string, any[]>();
    for (const b of lidas) porEmpresa.set(b.tenantId, [...(porEmpresa.get(b.tenantId) ?? []), b]);
    for (const [tenantId, baixas] of porEmpresa) {
      const achadas = await procurarNoExtrato(this.db, tenantId, baixas.map((b) => ({
        id: b.id, lojaId: b.lojaId, centavos: Number(b.centavos), de: somarDias(b.pagoEm, -EXTRATO_ANTES), ate: somarDias(b.pagoEm, EXTRATO_DEPOIS), perto: b.pagoEm,
        nomes: [b.quem, b.recebeNome, b.fornecedor],
      })));
      for (const b of baixas) {
        const linha = achadas.get(b.id);
        if (linha && (await this.cada(v, b.id, 'A linha do extrato não entrou na baixa', () => this.gravacao.juntarOExtrato(tenantId, { id: b.id, contaId: b.contaId }, linha)))) v.noExtrato += 1;
      }
    }
  }
}
