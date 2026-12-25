import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { decifrar } from '../../common/cifra-segredo';
import { cnpjLimpo, cnpjValido, raizDoCnpj } from '../../common/cnpj';
import { sqlCnpjLimpo } from '../../common/cnpj-sql';
import type { ContaDaMercadoria, PortaDasContas } from '../../common/contas-conferidas';
import { diasEntre } from '../../common/regras-escala';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { anotar, cortar, inteiro, linhas, type Executor } from './contas.comum';
import { categoriaDe, identidadeDaCobranca, tipoPeloSegmento, todoMesDaConta, type Categoria, type TipoDeTodoMes } from './contas.regras';
import {
  codigoDaEmpresa,
  conferirQuemRecebe,
  CONTAS_DA_MEDIA,
  normalizarNome,
  quemCobraQueServe,
  type Conhecido,
  type FornecedorConhecido,
  type OrigemDaConta,
  type PixNoCadastro,
  type QuemCobraConhecido,
  type ResultadoDaConferencia,
  type TipoDaCobranca,
} from './quem-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O REGEM SABE DE QUEM COBRA — junta, do banco, com o que a cobrança se compara (o fornecedor do cadastro e como ele recebe,
// os bancos dos boletos pagos, as últimas contas, "Quem cobra de verdade" e as contas de todo mês) e passa pela régua única
// (`conferirQuemRecebe`). É a ÚNICA porta da conferência: a foto, a tela, o recebimento, a rotina e a conferência de novo na hora de
// lançar entram por aqui. Nada é gravado aqui, menos a conta da mercadoria que não confere (`segurarAContaDaMercadoria`).

/** A cobrança como chegou: o que veio escrito e o que o código diz. */
export interface Cobranca {
  origem: OrigemDaConta;
  lojaId: string | null;
  tipo: TipoDaCobranca;
  codigoDeBarras: string | null;
  linhaDigitavel: string | null;
  /** O segmento do código de arrecadação (água, energia, telecomunicações…). */
  segmento?: number | null;
  /** Quem recebe, como está escrito. */
  nome: string | null;
  /** O CNPJ ou o CPF lido (ou o CPF já escondido, na conferência de novo). */
  documento: string | null;
  pix: { chave: string | null; nome: string | null; url?: string | null; txid?: string | null; valorCentavos?: number | null } | null;
  valorCentavos: number | null;
  vencimento: string | null;
  descricao?: string | null;
  /** O que a pessoa escolheu na tela. */
  categoria?: Categoria | null;
  fornecedorId?: string | null;
}

export interface Conferida {
  resultado: ResultadoDaConferencia;
  /** Como a conta aparece na lista. */
  quem: string;
  fornecedor: { id: string; nome: string; achadoPor: FornecedorConhecido['achadoPor'] } | null;
  quemCobraId: string | null;
  todoMesId: string | null;
  categoria: Categoria;
  identidade: string | null;
  banco: string | null;
}

/** O que fica fora da comparação: a própria conta e, com `soAsDeAntes`, as que nasceram depois do título dela. */
interface Menos { contaId?: string | null; tituloId?: string | null; soAsDeAntes?: boolean }
/** A conta liberada com suspeita (ou a suspeita que a loja pagou) não ensina nada: nem o banco, nem a média (CB-3). O apelido é `c`. */
const SEM_SUSPEITA = sql`(c.liberada_em is null and c.motivos = '[]'::jsonb)`;

export interface Lugar { uf: string; codigoMunicipio: number | null; municipio: string | null }
interface LinhaDeQuemCobra extends QuemCobraConhecido { termos: string[]; uf: string | null; codigoMunicipio: number | null; municipio: string | null }
interface LinhaDeTodoMes { id: string; unidadeId: string; tipo: TipoDeTodoMes; nome: string; empresa: string | null; cnpj: string | null; codigoEmpresa: string | null }

/** Os 3 primeiros do boleto do banco (o de arrecadação começa com 8 e não é de banco). */
export const bancoDoCodigo = (codigo: string | null | undefined): string | null => (/^[0-79]\d{43}$/.test(codigo ?? '') && !String(codigo).startsWith('000') ? String(codigo).slice(0, 3) : null);

// A forma da empresa no fim do nome não diz quem ela é: "Distribuidora Alfa Ltda" é a "Distribuidora Alfa" do cadastro.
const FORMA_DA_EMPRESA = / (ltda|me|epp|eireli|mei|s a|sa|cia|ltda me|ltda epp)$/;
export function nomeDaEmpresa(v: unknown): string {
  let t = normalizarNome(v);
  while (FORMA_DA_EMPRESA.test(t)) t = t.replace(FORMA_DA_EMPRESA, '').trim();
  return t;
}

@Injectable()
export class QuemRecebeService implements PortaDasContas {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly regras: VencimentoRegrasService,
  ) {}

  /** A cidade da loja, para a linha de "Quem cobra de verdade" que só vale na cidade dela. Ler ANTES de abrir a transação. */
  async lugarDaLoja(tenantId: string, lojaId: string | null): Promise<Lugar | null> {
    if (!lojaId) return null;
    const cidades = linhas(
      await this.db.execute(sql`
        select distinct uf, codigo_municipio as "codigoMunicipio", municipio from quem_cobra
         where codigo_municipio is not null and (tenant_id is null or tenant_id = ${tenantId}::uuid)`),
    ).map((c) => ({ ...c, abrangencia: 'cidade' }));
    return (await this.regras.lugaresDasLojas(tenantId, [lojaId], cidades as any)).get(lojaId)?.lugar ?? null;
  }

  /**
   * A conferência de uma cobrança. `menos` = a própria conta (na conferência de novo), que não entra na comparação com ela mesma.
   * Dentro de uma transação, `ex` é ela (V136) e a cidade já vem lida.
   */
  async conferir(ex: Executor, tenantId: string, c: Cobranca, lugar: Lugar | null, menos: Menos = {}): Promise<Conferida> {
    const banco = c.tipo === 'boleto' ? bancoDoCodigo(c.codigoDeBarras) : null;
    const identidade = identidadeDaCobranca({ codigoDeBarras: c.codigoDeBarras, pix: c.pix });
    const achado = await this.acharFornecedor(ex, tenantId, c, menos);
    const ultimas = achado ? await this.ultimasContas(ex, tenantId, sql`t.fornecedor_id = ${achado.id}::uuid`, menos) : [];
    const fornecedor = achado ? await this.comoRecebeu(ex, tenantId, achado, ultimas.map((u) => u.valor)) : null;

    // Só o NOME de quem cobra diz que a cobrança é do Ecad ou da prefeitura; a descrição entra porque o papel às vezes só traz ela.
    const cobram = quemCobraQueServe(await this.quemCobra(ex, tenantId), [c.nome, c.pix?.nome, c.descricao], lugar);

    // Que conta é: a que a pessoa escolheu; a do código da conta de consumo; a da última conta dele; e, sem nada disso, a palavra no
    // nome de quem cobra.
    const mensais = await this.todoMes(ex, tenantId, c.lojaId);
    const daUltima = ultimas.length ? categoriaDe(ultimas[0].categoria) : null;
    const palpite = c.categoria ?? (c.tipo === 'arrecadacao' ? tipoPeloSegmento(c.segmento, [c.nome, c.descricao]) : null) ?? daUltima ?? (achado || cobram.length ? null : categoriaDe(c.nome));
    const mensal = todoMesDaConta({ lojaId: c.lojaId, categoria: ehDeTodoMes(palpite) ? palpite : 'outra', textos: [c.nome, c.descricao, achado?.nome] }, mensais);

    const conhecido: Conhecido = {
      fornecedor,
      quemCobra: cobram,
      todoMes: mensal && !fornecedor ? await this.contasDela(ex, tenantId, mensal, menos) : null,
      ultimosDeQuemCobra: !fornecedor && !mensal && cobram.length ? await this.ultimosValores(ex, tenantId, sql`c.quem_cobra_id = ${cobram[0].id}::uuid`, menos) : [],
      golpeEm: await this.jaFoiGolpe(ex, tenantId, identidade, menos.contaId ?? null),
    };
    const resultado = conferirQuemRecebe(
      { origem: c.origem, tipo: c.tipo, banco, codigoDeBarras: c.codigoDeBarras, nome: c.nome, documento: c.documento, pix: c.pix && { chave: c.pix.chave, nome: c.pix.nome }, valorCentavos: c.valorCentavos },
      conhecido,
    );
    const categoria: Categoria = c.categoria
      ?? (mensal && mensal.tipo !== 'outra' ? mensal.tipo : daUltima && daUltima !== 'outra' ? daUltima : fornecedor ? 'fornecedor' : cobram.length ? 'taxa' : categoriaDe(`${c.nome ?? ''} ${c.descricao ?? ''}`));
    return {
      resultado,
      quem: cortar(fornecedor?.nome ?? (cobram[0]?.nome || null) ?? c.nome ?? mensal?.empresa ?? mensal?.nome ?? c.descricao ?? 'Cobrança sem nome', 120),
      fornecedor: achado && fornecedor ? { id: achado.id, nome: achado.nome, achadoPor: achado.achadoPor } : null,
      quemCobraId: cobram[0]?.id ?? null,
      todoMesId: mensal?.id ?? null,
      categoria,
      identidade,
      banco,
    };
  }

  // ── o fornecedor ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * De quem é a cobrança: o escolhido pela pessoa; o do mesmo CNPJ (o confirmado com o PIN antes do que está hoje no cadastro); o da
   * mesma empresa em outro CNPJ (o começo é igual); o do mesmo nome; e, sem nada disso, o dono da única conta aberta com o mesmo
   * valor, na mesma loja e perto do mesmo dia — é o boleto que chega depois da mercadoria.
   */
  private async acharFornecedor(ex: Executor, tenantId: string, c: Cobranca, menos: { tituloId?: string | null }): Promise<{ id: string; nome: string; achadoPor: FornecedorConhecido['achadoPor'] } | null> {
    // O imposto não é de fornecedor nenhum: o do mesmo valor, ou do mesmo nome, seria engano.
    if (c.categoria === 'imposto') return null;
    const lidos = linhas(
      await ex.execute(sql`
        select f.id::text as id, f.nome, ${sqlCnpjLimpo(sql`f.cnpj`)} as cadastro, coalesce(r.cnpj, '') as vale
          from fornecedor f left join fornecedor_recebe r on r.fornecedor_id = f.id and r.tenant_id = f.tenant_id
         where f.tenant_id = ${tenantId}::uuid and f.deleted_at is null
         order by f.created_at, f.id`),
    ) as { id: string; nome: string; cadastro: string; vale: string }[];
    const com = (f: { id: string; nome: string } | undefined, achadoPor: FornecedorConhecido['achadoPor']) => (f ? { id: f.id, nome: f.nome, achadoPor } : null);
    if (c.fornecedorId) return com(lidos.find((f) => f.id === c.fornecedorId), 'escolhido');
    const doc = cnpjLimpo(c.documento);
    const temCnpj = doc.length === 14 && cnpjValido(doc);
    if (temCnpj) {
      const exato = lidos.find((f) => f.vale === doc) ?? lidos.find((f) => f.cadastro === doc);
      if (exato) return com(exato, 'cnpj');
      const raiz = raizDoCnpj(doc);
      const mesma = lidos.find((f) => (f.vale || f.cadastro) && raizDoCnpj(f.vale || f.cadastro) === raiz);
      if (mesma) return com(mesma, 'cnpj');
    }
    const nome = nomeDaEmpresa(c.nome);
    const peloNome = nome ? lidos.find((f) => nomeDaEmpresa(f.nome) === nome) : undefined;
    if (peloNome) return com(peloNome, 'nome');
    const dono = await this.donoDaContaAberta(ex, tenantId, c, menos.tituloId ?? null);
    return dono ? com(lidos.find((f) => f.id === dono), 'conta') : null;
  }

  private async donoDaContaAberta(ex: Executor, tenantId: string, c: Cobranca, menosTitulo: string | null): Promise<string | null> {
    if (c.valorCentavos == null || c.tipo === 'sem_codigo') return null;
    const abertas = await this.contasAbertasDoValor(ex, tenantId, c, null, menosTitulo);
    const donos = [...new Set(abertas.map((a) => a.fornecedorId))];
    return donos.length === 1 ? donos[0] : null;
  }

  /**
   * As contas abertas do MESMO valor, na mesma loja, sem boleto ainda e com o vencimento perto (até 7 dias) ou em branco. É assim que
   * o boleto que chega depois da mercadoria acha a conta que já nasceu do recebimento.
   */
  private async contasAbertasDoValor(ex: Executor, tenantId: string, c: Pick<Cobranca, 'lojaId' | 'valorCentavos' | 'vencimento'>, fornecedorId: string | null, menosTitulo: string | null): Promise<{ id: string; fornecedorId: string; vencimento: string | null }[]> {
    const lidas = linhas(
      await ex.execute(sql`
        select t.id::text as id, t.fornecedor_id::text as "fornecedorId", to_char(t.vencimento, 'YYYY-MM-DD') as vencimento
          from titulo_financeiro t left join conta_pagar c on c.titulo_id = t.id and c.tenant_id = t.tenant_id
         where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and t.status = 'aberto' and t.fornecedor_id is not null
           and round(t.valor * 100)::bigint = ${c.valorCentavos}::bigint
           and (t.unidade_id = ${c.lojaId}::uuid or t.unidade_id is null)
           and c.identidade is null and (c.id is null or c.situacao = 'lancada')
           ${fornecedorId ? sql`and t.fornecedor_id = ${fornecedorId}::uuid` : sql``}
           ${menosTitulo ? sql`and t.id <> ${menosTitulo}::uuid` : sql``}
         order by t.vencimento nulls last, t.created_at, t.id
         limit 50`),
    ) as { id: string; fornecedorId: string; vencimento: string | null }[];
    return lidas.filter((l) => !l.vencimento || !c.vencimento || Math.abs(diasEntre(l.vencimento, c.vencimento)) <= 7);
  }

  /** A conta que já existe para esta cobrança (a da mercadoria recebida). Só quando não há dúvida: uma só. */
  async contaJaLancada(ex: Executor, tenantId: string, c: Pick<Cobranca, 'lojaId' | 'valorCentavos' | 'vencimento'>, fornecedorId: string | null): Promise<string | null> {
    if (!fornecedorId || c.valorCentavos == null) return null;
    const L = await this.contasAbertasDoValor(ex, tenantId, c, fornecedorId, null);
    const noDia = L.filter((l) => l.vencimento && l.vencimento === c.vencimento);
    return noDia.length === 1 ? noDia[0].id : L.length === 1 ? L[0].id : null;
  }

  private async comoRecebeu(ex: Executor, tenantId: string, f: { id: string; nome: string; achadoPor: FornecedorConhecido['achadoPor'] }, ultimos: number[]): Promise<FornecedorConhecido> {
    const [r] = linhas(
      await ex.execute(sql`
        select ${sqlCnpjLimpo(sql`f.cnpj`)} as hoje, r.fornecedor_id is not null as tem, r.cnpj, r.banco, r.pix_tipo as "pixTipo", r.pix,
               (select m->>'de' from fornecedor_recebe_historico h, jsonb_array_elements(h.mudancas) m
                 where h.tenant_id = f.tenant_id and h.fornecedor_id = f.id and h.o_que = 'recebe' and m->>'campo' = 'banco'
                 order by h.criado_em desc, h.id desc limit 1) as "bancoDeAntes"
          from fornecedor f left join fornecedor_recebe r on r.fornecedor_id = f.id and r.tenant_id = f.tenant_id
         where f.id = ${f.id}::uuid and f.tenant_id = ${tenantId}::uuid`),
    );
    // Sem o retrato ainda (o fornecedor acabou de nascer), o cadastro de agora é o que se sabe.
    // O que não é um CNPJ (o cadastro antigo aceitava qualquer texto) não serve para comparar.
    const cnpj = (v: unknown): string | null => (cnpjValido(v) ? cnpjLimpo(v) : null);
    const vale = cnpj(r?.tem ? r.cnpj : r?.hoje);
    const hoje = cnpj(r?.hoje);
    const { usados, boletos } = await this.bancosUsados(ex, tenantId, f.id);
    return {
      nome: f.nome,
      achadoPor: f.achadoPor,
      cnpj: vale,
      cnpjSemPin: r?.tem && hoje && hoje !== vale ? hoje : null,
      banco: r?.banco ?? null,
      bancoDeAntes: /^\d{3}$/.test(r?.bancoDeAntes ?? '') && r.bancoDeAntes !== r.banco ? r.bancoDeAntes : null,
      pixTipo: (r?.pixTipo ?? null) as PixNoCadastro | null,
      pix: r?.pixTipo === 'cnpj' ? vale : abrir(r?.pix),
      bancosUsados: usados,
      boletosPagos: boletos,
      ultimos,
    };
  }

  /**
   * Os bancos dos boletos PAGOS dele. A conta liberada com suspeita não ensina nada (CB-3): o "sim" do presidente vale para ela só.
   * Os boletos de antes da conferência contam pelo documento que o Mister guardou.
   */
  async bancosUsados(ex: Executor, tenantId: string, fornecedorId: string): Promise<{ usados: string[]; boletos: number; desde: string | null }> {
    const L = linhas(
      await ex.execute(sql`
        select b.banco, count(*)::int as n, to_char(min(b.quando) at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as desde
          from (
            select c.banco, c.mandada_em as quando
              from conta_pagar c join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id
             where c.tenant_id = ${tenantId}::uuid and c.fornecedor_id = ${fornecedorId}::uuid and c.banco is not null
               and c.situacao = 'lancada' and ${SEM_SUSPEITA} and t.status = 'pago'
            union all
            select left(d.codigo_barras, 3), d.criado_em
              from mister_documento d join titulo_financeiro t on t.id = d.titulo_id and t.tenant_id = d.tenant_id
             where d.tenant_id = ${tenantId}::uuid and coalesce(t.fornecedor_id, d.fornecedor_id) = ${fornecedorId}::uuid
               and d.situacao = 'lancado' and d.codigo_barras ~ '^[0-79][0-9]{43}$' and t.status = 'pago'
               and not exists (select 1 from conta_pagar c where c.tenant_id = d.tenant_id and c.titulo_id = d.titulo_id)
          ) b
         group by b.banco order by b.banco`),
    );
    return {
      usados: L.map((l) => String(l.banco)),
      boletos: L.reduce((s, l) => s + Number(l.n), 0),
      desde: L.map((l) => String(l.desde)).sort()[0] ?? null,
    };
  }

  /** As últimas contas de quem cobra, da mais nova para a mais antiga: sem a cancelada, a segurada e a liberada com suspeita. */
  private async ultimasContas(ex: Executor, tenantId: string, de: ReturnType<typeof sql>, menos: Menos): Promise<{ valor: number; categoria: string | null }[]> {
    const L = linhas(
      await ex.execute(sql`
        select round(t.valor * 100)::bigint as valor, t.categoria
          from titulo_financeiro t left join conta_pagar c on c.titulo_id = t.id and c.tenant_id = t.tenant_id
         where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and t.status <> 'cancelado' and ${de}
           and (c.id is null or (c.situacao = 'lancada' and ${SEM_SUSPEITA}))
           ${menos.contaId ? sql`and c.id is distinct from ${menos.contaId}::uuid` : sql``}
           ${menos.tituloId ? sql`and t.id <> ${menos.tituloId}::uuid` : sql``}
           ${menos.tituloId && menos.soAsDeAntes ? sql`and t.created_at < (select x.created_at from titulo_financeiro x where x.id = ${menos.tituloId}::uuid and x.tenant_id = ${tenantId}::uuid)` : sql``}
         order by coalesce(t.vencimento, (t.created_at at time zone 'America/Sao_Paulo')::date) desc, t.created_at desc, t.id
         limit ${CONTAS_DA_MEDIA}`),
    );
    return L.map((l) => ({ valor: Number(l.valor), categoria: l.categoria ?? null }));
  }
  private async ultimosValores(ex: Executor, tenantId: string, de: ReturnType<typeof sql>, menos: Menos): Promise<number[]> {
    return (await this.ultimasContas(ex, tenantId, de, menos)).map((u) => u.valor);
  }

  // ── "Quem cobra de verdade" e as contas de todo mês ───────────────────────────────────────────────────────────────────────

  private async quemCobra(ex: Executor, tenantId: string): Promise<LinhaDeQuemCobra[]> {
    // A linha da loja primeiro: quando as duas falam da mesma cobrança, o nome que a loja deu é o que aparece.
    return linhas(
      await ex.execute(sql`
        select id::text as id, nome, termos, como_cobra as "comoCobra", banco, canal, nunca_por as "nuncaPor",
               to_char(acabou_em, 'YYYY-MM-DD') as "acabouEm", uf, codigo_municipio as "codigoMunicipio", municipio
          from quem_cobra where tenant_id is null or tenant_id = ${tenantId}::uuid
         order by (tenant_id is null), nome, id`),
    ) as LinhaDeQuemCobra[];
  }

  private async todoMes(ex: Executor, tenantId: string, lojaId: string | null): Promise<LinhaDeTodoMes[]> {
    if (!lojaId) return [];
    return linhas(
      await ex.execute(sql`
        select id::text as id, unidade_id::text as "unidadeId", tipo, nome, empresa, cnpj, codigo_empresa as "codigoEmpresa"
          from conta_todo_mes where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and tirada_em is null
         order by de_fabrica desc, nome, id`),
    ) as LinhaDeTodoMes[];
  }

  private async contasDela(ex: Executor, tenantId: string, m: LinhaDeTodoMes, menos: Menos) {
    const [n] = linhas(
      await ex.execute(sql`
        select count(*)::int as chegadas, count(*) filter (where c.banco is not null and t.status = 'pago' and ${SEM_SUSPEITA})::int as boletos,
               coalesce(array_agg(distinct c.banco) filter (where c.banco is not null and t.status = 'pago' and ${SEM_SUSPEITA}), '{}') as bancos
          from conta_pagar c join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.todo_mes_id = ${m.id}::uuid and c.situacao = 'lancada'
           ${menos.contaId ? sql`and c.id <> ${menos.contaId}::uuid` : sql``}`),
    );
    return {
      nome: m.empresa ?? m.nome,
      cnpj: m.cnpj,
      codigoDaEmpresa: m.codigoEmpresa,
      chegadas: Number(n?.chegadas ?? 0),
      bancosUsados: (n?.bancos ?? []) as string[],
      boletosPagos: Number(n?.boletos ?? 0),
      ultimos: await this.ultimosValores(ex, tenantId, sql`c.todo_mes_id = ${m.id}::uuid`, menos),
    };
  }

  /** De que empresa é a conta de todo mês: aprendido da primeira que foi lançada (nunca de uma liberada com suspeita). */
  async aprenderDeQuemE(ex: Executor, tenantId: string, todoMesId: string, c: { nome: string | null; cnpj: string | null; codigoDeBarras: string | null }): Promise<void> {
    await ex.execute(sql`
      update conta_todo_mes
         set empresa = coalesce(empresa, ${c.nome}), cnpj = coalesce(cnpj, ${c.cnpj}), codigo_empresa = coalesce(codigo_empresa, ${codigoDaEmpresa(c.codigoDeBarras)}), updated_at = clock_timestamp()
       where id = ${todoMesId}::uuid and tenant_id = ${tenantId}::uuid and (empresa is null or cnpj is null or codigo_empresa is null)`);
  }

  private async jaFoiGolpe(ex: Executor, tenantId: string, identidade: string | null, menosConta: string | null): Promise<string | null> {
    if (!identidade) return null;
    const [l] = linhas(
      await ex.execute(sql`
        select to_char(saiu_em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as em from conta_pagar
         where tenant_id = ${tenantId}::uuid and identidade = ${identidade} and situacao = 'descartada' and saiu_motivo = 'golpe'
           ${menosConta ? sql`and id <> ${menosConta}::uuid` : sql``}`),
    );
    return l?.em ?? null;
  }

  // ── a conta que nasce da mercadoria ───────────────────────────────────────────────────────────────────────────────────────

  /**
   * A mercadoria já foi conferida por uma pessoa, e a cobrança não veio junto: só o valor se compara. `null` = não há com o que
   * comparar. Com o título que já existe (o que veio do servidor da loja, ou o que a nuvem acabou de lançar), as últimas são as de
   * antes dele: a resposta é a mesma, seja na hora do recebimento, seja minutos depois.
   */
  async conferirAMercadoria(ex: Executor, tenantId: string, conta: { fornecedorId: string | null; valorCentavos: number; origem: OrigemDaConta }, tituloId: string | null = null): Promise<Conferida | null> {
    if (!conta.fornecedorId || !(conta.valorCentavos > 0)) return null;
    const [f] = linhas(await ex.execute(sql`select nome from fornecedor where id = ${conta.fornecedorId}::uuid and tenant_id = ${tenantId}::uuid`));
    if (!f) return null;
    const ultimos = await this.ultimosValores(ex, tenantId, sql`t.fornecedor_id = ${conta.fornecedorId}::uuid`, tituloId ? { tituloId, soAsDeAntes: true } : {});
    const resultado = conferirQuemRecebe(
      { origem: conta.origem, tipo: 'sem_codigo', banco: null, codigoDeBarras: null, nome: f.nome, documento: null, pix: null, valorCentavos: conta.valorCentavos },
      {
        fornecedor: { nome: f.nome, achadoPor: 'escolhido', cnpj: null, cnpjSemPin: null, banco: null, bancoDeAntes: null, pixTipo: null, pix: null, bancosUsados: [], boletosPagos: 0, ultimos },
        quemCobra: [], todoMes: null, ultimosDeQuemCobra: [], golpeEm: null,
      },
    );
    return {
      resultado, quem: cortar(f.nome, 120), fornecedor: { id: conta.fornecedorId, nome: f.nome, achadoPor: 'escolhido' }, quemCobraId: null, todoMesId: null, categoria: 'fornecedor', identidade: null, banco: null,
    };
  }

  /**
   * A porta do Recebimento e dos Pedidos (`PORTA_DAS_CONTAS`): a mercadoria já foi conferida por uma pessoa, e a cobrança não veio
   * junto — só o valor se compara. Passou do dobro da média das últimas do fornecedor: a conta nasce SEGURADA, na mesma transação do
   * recebimento, e nada entra nas contas até o presidente liberar.
   */
  async segurarAContaDaMercadoria(tx: any, conta: ContaDaMercadoria): Promise<boolean> {
    const k = await this.conferirAMercadoria(tx, conta.tenantId, conta);
    if (!k?.fornecedor || k.resultado.veredito !== 'segurar') return false;
    const f = k.fornecedor;
    const r = k.resultado;
    const [c] = linhas(
      await tx.execute(sql`
        insert into conta_pagar (tenant_id, unidade_id, situacao, origem, origem_id, quem, descricao, categoria, valor_centavos, vencimento, fornecedor_id, achado_por,
                                 motivos, comparacao, conferida_em, foto_ref, mandada_por, mandada_por_nome, mandada_perfil)
        values (${conta.tenantId}::uuid, ${conta.unidadeId}::uuid, 'segurada', ${conta.origem}, ${conta.origemId}::uuid, ${cortar(f.nome, 120)}, ${cortar(conta.descricao, 200)}, 'fornecedor',
                ${conta.valorCentavos}::bigint, ${conta.vencimento}::date, ${conta.fornecedorId}::uuid, 'escolhido', ${JSON.stringify(r.motivos)}::jsonb, ${JSON.stringify(r.comparacao)}::jsonb, clock_timestamp(),
                ${conta.fotoRef ?? null}, ${conta.atorId}::uuid, (select nome from colaborador where id = ${conta.atorId}::uuid and tenant_id = ${conta.tenantId}::uuid), null)
        returning id::text as id`),
    );
    // Quem conferiu a mercadoria mandou a conta; quem segurou foi o Regem.
    await anotar(tx, c.id, { tenantId: conta.tenantId, colaboradorId: conta.atorId }, 'chegou', { origem: conta.origem });
    await anotar(tx, c.id, { tenantId: conta.tenantId }, 'segurada', { motivos: r.motivos.map((m) => m.tipo) });
    return true;
  }
}

const ehDeTodoMes = (c: Categoria | TipoDeTodoMes | null): c is 'luz' | 'agua' | 'gas' | 'internet' => c === 'luz' || c === 'agua' || c === 'gas' || c === 'internet';

/** A chave Pix guardada. Sem a chave dos segredos (ou com a linha alterada), não há com o que comparar — e a máscara continua na tela. */
export function abrir(cifrado: string | null | undefined): string | null {
  if (!cifrado) return null;
  try {
    return decifrar(cifrado);
  } catch {
    return null;
  }
}
