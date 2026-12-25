import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { dataNoFusoDaLoja, hojeISO, somarDias } from '../../common/data';
import { SALDO_DO_TITULO } from '../../common/saldo-do-titulo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { contaDaPessoa, lojaOuUnica, origemDoTitulo, STATUS_DO_TITULO, type ContaAgora } from './conta-agora';
import {
  centavos, ehPresidente, exigirLigada, inteiro, linhas, listaPg, lojasVisiveis, naoAchei, recusar, telefoneDoCadastro, veValores, type Loja,
} from './contas.comum';
import {
  codigoNaTela, deOndeVeio, esperaDoPagamento, eventoNaTela, faixaDaConta, jaPagueiEm, marcaDoLiguei, nomeNoPrimeiro, provaNaTela, quandoNaLista, quemRecebeNaTela, suspeitasNaTela,
  type EventoDaConta, type Prova,
} from './contas-na-tela';
import {
  acoesDaConta, CATEGORIAS, categoriaDe, chipsDaConta, contaQueNaoChegou, contarContas, descricaoNaLista, diaBr, FILTROS, filtrarContas, fraseDoPrimeiro, NOME_DA_CATEGORIA, oQuePagaPrimeiro,
  ordenarContas, ORIGEM_CURTA, ROTULO_DA_SITUACAO, situacaoDaConta, soDoPresidente, todoMesDaConta, VENCE_LOGO_DIAS,
  type Base, type Categoria, type ContaDaLista, type TipoDeTodoMes,
} from './contas.regras';
import { cadastraFornecedor, podeCadastrar } from './contas-a-pagar.service';
import { ListarContasDto } from './dto/contas-a-pagar.dto';
import { extratoAte, extratosDasLojas, hojeNaLoja, janelaDaConta, janelaDoPagamento, procurarNoExtrato } from './extrato-das-contas';
import { textoDoMotivo, type Motivo } from './quem-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A TELA LÊ — a lista com as situações e as contagens, "O que paga primeiro", as contas de todo mês que não chegaram e a gaveta de
// uma conta. Só LÊ: nenhum GET daqui grava nada.
//
//  • A conta a pagar de sempre (`titulo_financeiro`) e a cobrança conferida (`conta_pagar`) são a mesma conta: a lista junta as duas. A
//    que está segurada ou a conferir aparece assim mesmo que já tenha título (a que veio do servidor da loja).
//  • O gerente recebe só a loja dele, sem aluguel nem seguro; quem não vê valores não os recebe.
//  • A situação, os motivos e as frases saem prontos: a tela mostra.

/** Mais que isto numa leitura só não é lista que alguém leia: a pessoa escolhe a loja. */
export const TETO_DA_LISTA = 3000;
export const POR_PAGINA = 50;
/** De quanto tempo para trás se aprende o dia de cada conta de todo mês (as 6 últimas e uma folga). */
const DIAS_PARA_APRENDER = 220;

/** Que lojas esta leitura mostra, e que dia é hoje em cada uma. */
interface Recorte { lojas: Loja[]; alvo: Loja[]; todas: boolean; hoje: string; hojeDe: (lojaId: string | null) => string }

export interface ContaDeTodoMes {
  id: string; unidadeId: string; tipo: TipoDeTodoMes; nome: string; empresa: string | null; dia: number | null; corta: boolean; deFabrica: boolean; criadoEm: string;
}
export interface ContaFaltando { id: string; lojaId: string; loja: string; nome: string; empresa: string | null; ate: number; esperada: string; dias: number }

@Injectable()
export class ContasLeituraService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private async recorte(user: AuthUser, unidade: string | null, unidadeId?: string | null): Promise<Recorte> {
    const lojas = await lojasVisiveis(this.db, user, unidade);
    const alvo = unidadeId ? lojas.filter((l) => l.id === unidadeId) : lojas;
    if (unidadeId && !alvo.length) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const agora = new Date();
    const hojes = new Map(lojas.map((l) => [l.id, dataNoFusoDaLoja(agora, l.fuso)]));
    const hojeDe = (id: string | null) => (id ? hojes.get(id) : null) ?? hojeISO();
    return { lojas, alvo, todas: !unidadeId && ehPresidente(user) && unidade === null, hojeDe, hoje: alvo.length === 1 ? hojeDe(alvo[0].id) : hojeISO() };
  }

  // ── a lista ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

  async listar(user: AuthUser, unidade: string | null, consulta: unknown) {
    const q = lerPelaPorta(ListarContasDto, consulta ?? {});
    // Desligada, a tela é a de hoje: ela pergunta aqui para saber qual mostrar.
    if (!contasConferidasLigada()) return { ligada: false as const };
    const valores = veValores(user);
    const r = await this.recorte(user, unidade, q.unidadeId);
    const base = filtrarContas(await this.ler(user, r, null), { busca: q.busca, categoria: q.categoria }, valores);
    const itens = ordenarContas(filtrarContas(base, { situacao: q.situacao }, valores));
    const contagens = contarContas(base);
    const pagina = Math.min(Number(q.pagina ?? 1), Math.max(1, Math.ceil(itens.length / POR_PAGINA)));
    return {
      ligada: true as const,
      hoje: r.hoje,
      veValores: valores,
      lojas: r.lojas.map((l) => ({ id: l.id, nome: l.nome })),
      categorias: CATEGORIAS.filter((c) => ehPresidente(user) || !soDoPresidente(c)).map((c) => ({ id: c, nome: NOME_DA_CATEGORIA[c] })),
      extrato: ehPresidente(user) ? await this.extratoDoRecorte(user.tenantId, r.alvo) : null,
      filtros: FILTROS.map((f) => ({ ...f, n: contagens[f.situacao] })),
      total: itens.length,
      pagina,
      porPagina: POR_PAGINA,
      itens: itens.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map((c) => naLista(c, valores, r.hojeDe(c.lojaId))),
    };
  }

  /** Até quando o extrato está importado: o da loja mais atrasada, e que lojas não têm nenhum. É com ele que a baixa fecha. */
  private async extratoDoRecorte(tenantId: string, lojas: readonly Loja[]) {
    const porLoja = await extratosDasLojas(this.db, tenantId, lojas.map((l) => l.id));
    return { ate: [...porLoja.values()].sort()[0] ?? null, semExtrato: lojas.filter((l) => !porLoja.has(l.id)).map((l) => l.nome) };
  }

  /** "O que paga primeiro": as vencidas e as dos próximos 7 dias, com o que corta a loja na frente. */
  async primeiro(user: AuthUser, unidade: string | null) {
    exigirLigada();
    const valores = veValores(user);
    const r = await this.recorte(user, unidade);
    const p = oQuePagaPrimeiro(await this.ler(user, r, somarDias(r.hoje, VENCE_LOGO_DIAS)), r.hoje);
    return {
      ate: p.ate,
      frase: fraseDoPrimeiro(p, valores),
      total: p.contas.length,
      contas: p.contas.slice(0, POR_PAGINA).map((c) => ({ id: c.id, nome: nomeNoPrimeiro(c), valorCentavos: valores ? c.valorCentavos : null, loja: c.loja, vencimento: c.vencimento, situacao: c.situacao, porque: c.porque })),
    };
  }

  /**
   * As contas do recorte, já com a situação de cada uma. `ate` = só as abertas e as a conferir que vencem até aquele dia ("O que paga
   * primeiro"); sem ele, também as pagas no mês.
   */
  private async ler(user: AuthUser, r: Recorte, ate: string | null): Promise<ContaDaLista[]> {
    const { tenantId } = user;
    if (!r.alvo.length && !r.todas) return [];
    const [ajuste] = linhas(await this.db.execute(sql`select ligada_em from conta_pagar_ajuste where tenant_id = ${tenantId}::uuid`));
    const ligadaEm = sql`${ajuste?.ligada_em ? new Date(ajuste.ligada_em).toISOString() : null}::timestamptz`;
    const colunas = sql`
      coalesce(c.id, t.id)::text as id, t.id is not null as "temTitulo", c.situacao as gravada, l.id::text as "lojaId", lj.nome as loja,
      coalesce(c.quem, f.nome, t.descricao) as quem, coalesce(t.descricao, c.descricao) as descricao, c.categoria, t.categoria as "tituloCategoria",
      to_char(case when t.id is not null then t.vencimento else c.vencimento end, 'YYYY-MM-DD') as vencimento,
      case when t.id is not null then ${STATUS_DO_TITULO} end as status, case when t.id is not null then ${SALDO_DO_TITULO} end as saldo, c.valor_centavos as "valorCentavos",
      c.origem, t.origem as "tituloOrigem", c.porque, c.motivos, c.todo_mes_id::text as "todoMesId", c.recebe_nome as "recebeNome", f.nome as fornecedor,
      array_remove(array[c.recebe_cnpj, rc.cnpj, f.cnpj], null) as cnpjs,
      (c.corte_aviso_em is not null or c.corte_recebido_em is not null or c.corte_a_partir_de is not null) as "avisoDeCorte", to_char(c.corte_a_partir_de, 'YYYY-MM-DD') as "corteAPartirDe",
      e.id is not null as esperando, e.ja_paguei_em as "jaPagueiEm", least(c.mandada_em, t.created_at) as "chegouEm",
      p.centavos as pago, to_char(p.dia, 'YYYY-MM-DD') as "pagaEm", p."semProva"`;
    // A baixa que veio do servidor da loja (ou por outro caminho) sem a prova aparece como "sem o comprovante" — a de antes da
    // conferência não é julgada.
    const juncoes = sql`
      left join lateral (select ${lojaOuUnica(sql`coalesce(c.unidade_id, t.unidade_id)`, tenantId)} as id) l on true
      left join unidade lj on lj.id = l.id and lj.tenant_id = ${tenantId}::uuid
      left join fornecedor f on f.id = coalesce(c.fornecedor_id, t.fornecedor_id) and f.tenant_id = ${tenantId}::uuid
      left join fornecedor_recebe rc on rc.fornecedor_id = f.id and rc.tenant_id = f.tenant_id
      left join conta_pagar_baixa e on e.titulo_id = t.id and e.tenant_id = t.tenant_id and e.situacao = 'esperando'
      left join lateral (
        select round(sum(b.valor) * 100)::bigint as centavos, max(b.data) as dia,
               bool_or(b.created_at >= ${ligadaEm} and not exists (select 1 from conta_pagar_baixa x where x.tenant_id = b.tenant_id and x.lancamento_id = b.id and x.situacao = 'feita')) as "semProva"
          from lancamento_caixa b
         where b.tenant_id = ${tenantId}::uuid and b.titulo_id = t.id and b.tipo = 'saida' and b.estorno_de is null
           and not exists (select 1 from lancamento_caixa x where x.tenant_id = b.tenant_id and x.estorno_de = b.id)) p on true`;
    const naLoja = r.todas ? sql`` : sql`and l.id = any(${listaPg(r.alvo.map((l) => l.id))}::uuid[])`;
    const doMes = `${[r.hoje, ...r.alvo.map((l) => r.hojeDe(l.id))].sort()[0].slice(0, 7)}-01`;

    const nasContas = linhas(
      await this.db.execute(sql`
        with pagas as materialized (
          select distinct b.titulo_id from lancamento_caixa b
           where b.tenant_id = ${tenantId}::uuid and b.data >= ${doMes}::date and b.titulo_id is not null and b.tipo = 'saida' and b.estorno_de is null and ${ate}::text is null
        )
        select ${colunas}
          from titulo_financeiro t left join conta_pagar c on c.titulo_id = t.id and c.tenant_id = t.tenant_id ${juncoes}
         where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and (c.id is null or c.situacao = 'lancada')
           and (${ate ? sql`t.status = 'aberto' and t.vencimento <= ${ate}::date` : sql`t.status = 'aberto' or (t.status = 'pago' and t.id in (select titulo_id from pagas))`}) ${naLoja}
         order by t.id limit ${TETO_DA_LISTA + 1}`),
    );
    const aConferir = linhas(
      await this.db.execute(sql`
        select ${colunas}
          from conta_pagar c left join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id ${juncoes}
         where c.tenant_id = ${tenantId}::uuid and c.situacao in ('segurada', 'conferir') and (t.id is null or t.status <> 'cancelado')
           ${ate ? sql`and c.situacao = 'conferir' and (case when t.id is not null then t.vencimento else c.vencimento end) <= ${ate}::date` : sql``} ${naLoja}
         order by c.id limit ${TETO_DA_LISTA + 1}`),
    );
    const lidas = [...aConferir, ...nasContas];
    if (lidas.length > TETO_DA_LISTA) recusar(`São mais de ${TETO_DA_LISTA.toLocaleString('pt-BR')} contas. Escolha uma loja.`, 'LISTA_GRANDE');

    const mensais = await this.deTodoMes(tenantId, r.lojas.map((l) => l.id));
    const L: ContaDaLista[] = [];
    const esperam: { conta: ContaDaLista; linha: any }[] = [];
    for (const l of lidas) {
      const categoria: Categoria = l.temTitulo ? categoriaDe(l.tituloCategoria) : ((l.categoria ?? 'outra') as Categoria);
      if (!ehPresidente(user) && soDoPresidente(categoria)) continue;
      const base: Base = l.gravada === 'segurada' || l.gravada === 'conferir' ? l.gravada : l.status === 'pago' ? 'paga' : l.esperando ? 'esperando' : 'aberta';
      const hoje = r.hojeDe(l.lojaId ?? null);
      // "Pagas no mês" é o mês de agora naquela loja.
      if (base === 'paga' && (ate || l.pagaEm?.slice(0, 7) !== hoje.slice(0, 7))) continue;
      const conta: ContaDaLista = {
        id: String(l.id),
        situacao: situacaoDaConta(base, l.vencimento ?? null, hoje),
        quem: String(l.quem ?? ''),
        descricao: String(l.descricao ?? ''),
        lojaId: l.lojaId ?? null,
        loja: l.loja ?? null,
        valorCentavos: base === 'paga' ? Number(l.pago ?? 0) : l.temTitulo ? Math.max(0, centavos(l.saldo)) : inteiro(l.valorCentavos),
        vencimento: l.vencimento ?? null,
        pagaEm: base === 'paga' ? (l.pagaEm ?? null) : null,
        categoria,
        origem: l.origem ?? origemDoTitulo(l.tituloOrigem),
        avisoDeCorte: !!l.avisoDeCorte,
        corteAPartirDe: l.corteAPartirDe ?? null,
        corta: !!todoMesDaConta({ todoMesId: l.todoMesId ?? null, lojaId: l.lojaId ?? null, categoria, textos: [l.quem, l.descricao] }, mensais)?.corta,
        fornecedorNovo: l.porque === 'fornecedor_novo',
        achadaNoExtrato: false,
        semComprovante: base === 'paga' && !!l.semProva,
        suspeitas: base === 'segurada' ? suspeitasNaTela((l.motivos ?? []) as Motivo[]) : [],
        cnpjs: (l.cnpjs ?? []) as string[],
      };
      L.push(conta);
      if (base === 'esperando') esperam.push({ conta, linha: l });
    }
    // O pagamento de quem tocou "Já paguei": a mesma procura da gaveta e da baixa.
    const achadas = await procurarNoExtrato(this.db, tenantId, esperam.map(({ conta: c, linha: l }) => janelaDoPagamento({
      id: c.id, lojaId: c.lojaId, centavos: c.valorCentavos ?? 0, chegouEm: l.chegouEm ? new Date(l.chegouEm).toISOString() : null, jaPagueiEm: l.jaPagueiEm ? new Date(l.jaPagueiEm).toISOString() : null,
      vencimento: c.vencimento, nomes: [c.quem, l.recebeNome ?? null, l.fornecedor ?? null],
    }, r.hojeDe(c.lojaId))));
    for (const { conta } of esperam) conta.achadaNoExtrato = achadas.has(conta.id);
    return L;
  }

  // ── as contas de todo mês ─────────────────────────────────────────────────────────────────────────────────────────────────

  /** As contas de todo mês das lojas (sem as que não vêm mais). */
  async deTodoMes(tenantId: string, lojas: readonly string[]): Promise<ContaDeTodoMes[]> {
    if (!lojas.length) return [];
    return linhas(
      await this.db.execute(sql`
        select id::text as id, unidade_id::text as "unidadeId", tipo, nome, empresa, dia, corta, de_fabrica as "deFabrica", criado_em as "criadoEm"
          from conta_todo_mes where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(lojas)}::uuid[]) and tirada_em is null
         order by de_fabrica desc, nome, id`),
    ).map((l) => ({ ...l, dia: inteiro(l.dia), criadoEm: new Date(l.criadoEm).toISOString() })) as ContaDeTodoMes[];
  }

  /**
   * Em que dias cada conta de todo mês chegou (no dia da loja dela), e quais já estão nas contas como "repete todo mês" — essas o
   * Regem não espera: elas nascem sozinhas. As contas lançadas antes da conferência contam pela categoria e pelo nome.
   */
  async chegadasDeTodoMes(tenantId: string, lojas: readonly Loja[], mensais: readonly ContaDeTodoMes[]): Promise<{ dias: Map<string, string[]>; repetem: Set<string> }> {
    const dias = new Map<string, string[]>();
    const repetem = new Set<string>();
    if (!mensais.length) return { dias, repetem };
    const fuso = new Map(lojas.map((l) => [l.id, l.fuso]));
    const porId = new Map(mensais.map((m) => [m.id, m]));
    const chegou = (m: ContaDeTodoMes, em: unknown) => {
      const dia = dataNoFusoDaLoja(new Date(em as string), fuso.get(m.unidadeId));
      dias.set(m.id, [...(dias.get(m.id) ?? []), dia]);
    };
    const conferidas = linhas(
      await this.db.execute(sql`
        select c.todo_mes_id::text as id, c.mandada_em as em, coalesce(t.recorrencia, c.recorrencia) <> 'nenhuma' as repete, t.status
          from conta_pagar c left join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.todo_mes_id = any(${listaPg(mensais.map((m) => m.id))}::uuid[]) and c.situacao in ('segurada', 'conferir', 'lancada')
           and (t.id is null or t.status <> 'cancelado')
           and (c.mandada_em >= now() - make_interval(days => ${DIAS_PARA_APRENDER}::int) or (t.status = 'aberto' and t.recorrencia <> 'nenhuma'))`),
    );
    for (const l of conferidas) {
      const m = porId.get(l.id);
      if (!m) continue;
      if (l.repete && l.status !== 'pago') repetem.add(m.id);
      else if (!l.repete) chegou(m, l.em);
    }
    const antigas = linhas(
      await this.db.execute(sql`
        select l.id::text as "lojaId", t.categoria, t.descricao, f.nome as fornecedor, t.created_at as em, t.status,
               (coalesce(t.recorrencia, 'nenhuma') <> 'nenhuma' or t.origem = 'recorrencia') as repete
          from titulo_financeiro t
          left join conta_pagar c on c.titulo_id = t.id and c.tenant_id = t.tenant_id
          left join lateral (select ${lojaOuUnica(sql`t.unidade_id`, tenantId)} as id) l on true
          left join fornecedor f on f.id = t.fornecedor_id and f.tenant_id = t.tenant_id
         where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and t.status <> 'cancelado' and c.todo_mes_id is null and coalesce(t.origem, 'manual') not in ('recebimento', 'compra')
           and l.id = any(${listaPg(lojas.map((l) => l.id))}::uuid[])
           and (t.created_at >= now() - make_interval(days => ${DIAS_PARA_APRENDER}::int) or (t.status = 'aberto' and t.recorrencia <> 'nenhuma'))`),
    );
    for (const l of antigas) {
      const m = todoMesDaConta({ lojaId: l.lojaId, categoria: categoriaDe(l.categoria), textos: [l.fornecedor, l.descricao] }, mensais);
      if (!m) continue;
      if (l.repete && l.status !== 'pago') repetem.add(m.id);
      else if (!l.repete) chegou(m, l.em);
    }
    return { dias, repetem };
  }

  /** As contas de todo mês que já deviam ter chegado e não chegaram (CB-8), nestas lojas. O Mister pergunta por elas a partir daqui. */
  async faltando(tenantId: string, lojas: readonly Loja[]): Promise<ContaFaltando[]> {
    const mensais = await this.deTodoMes(tenantId, lojas.map((l) => l.id));
    if (!mensais.length) return [];
    const [ajuste] = linhas(await this.db.execute(sql`select ligada_em from conta_pagar_ajuste where tenant_id = ${tenantId}::uuid`));
    if (!ajuste) return [];
    const { dias, repetem } = await this.chegadasDeTodoMes(tenantId, lojas, mensais);
    const agora = new Date();
    const faltam: ContaFaltando[] = [];
    for (const loja of lojas) {
      const noDia = (v: string | Date) => dataNoFusoDaLoja(new Date(v), loja.fuso);
      const hoje = noDia(agora);
      for (const m of mensais) {
        if (m.unidadeId !== loja.id || repetem.has(m.id)) continue;
        // Nada é cobrado de antes de o Regem começar a esperar por ela.
        const desde = [noDia(ajuste.ligada_em), noDia(m.criadoEm)].sort()[1];
        const f = contaQueNaoChegou({ dia: m.dia, desde, chegadas: dias.get(m.id) ?? [], hoje });
        if (f) faltam.push({ id: m.id, lojaId: loja.id, loja: loja.nome, nome: m.nome, empresa: m.empresa, ...f });
      }
    }
    return faltam;
  }

  async naoChegaram(user: AuthUser, unidade: string | null) {
    exigirLigada();
    const r = await this.recorte(user, unidade);
    const contas = (await this.faltando(user.tenantId, r.alvo)).filter((c) => ehPresidente(user) || !soDoPresidente(categoriaDe(c.nome)));
    return {
      contas: contas.map((c) => ({
        id: c.id,
        lojaId: c.lojaId,
        titulo: `${c.nome} · ${c.loja}`,
        texto: `${c.empresa ? `${c.empresa} · ` : ''}costuma chegar até o dia ${c.ate} · já são ${c.dias} dias`,
        dias: c.dias,
        // Com o que "Enviar a conta" já abre preenchida.
        nome: c.empresa ?? c.nome,
        categoria: categoriaDe(c.nome),
      })),
    };
  }

  // ── a gaveta ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

  async ver(user: AuthUser, unidade: string | null, id: string) {
    exigirLigada();
    const { tenantId, colaboradorId: eu } = user;
    const valores = veValores(user);
    const presidente = ehPresidente(user);
    const c = await contaDaPessoa(this.db, user, unidade, id);
    if (c.base === 'fora') throw naoAchei(comoSaiu(c), 'CONTA_FORA');
    const hoje = hojeISO();
    const hojeLoja = await hojeNaLoja(this.db, tenantId, c.lojaId);
    const situacao = situacaoDaConta(c.base, c.vencimento, hojeLoja);
    const aberta = c.base === 'aberta' || c.base === 'esperando';

    const baixas = c.tituloId ? await this.baixas(tenantId, c.tituloId) : [];
    const linha = aberta ? ((await procurarNoExtrato(this.db, tenantId, [janelaDaConta(c, hojeLoja)])).get(c.id) ?? null) : null;
    const ate = aberta ? await extratoAte(this.db, tenantId, c.lojaId) : null;
    const mensal = todoMesDaConta({ todoMesId: c.todoMesId, lojaId: c.lojaId, categoria: c.categoria, textos: [c.quem, c.descricao] }, await this.deTodoMes(tenantId, c.lojaId ? [c.lojaId] : []));
    const provas: Prova[] = baixas.map((b) => ({ prova: b.prova, dia: b.pagoEm, texto: provaNaTela(b, { eu, presidente, veValores: valores }) }));
    const pagaEm = c.base === 'paga' ? (baixas[0]?.pagoEm ?? null) : null;
    const acoes = acoesDaConta({ base: c.base, temBaixa: c.temBaixa, achadaNoExtrato: !!linha }, user.categoria);
    const telefone = acoes.includes('liberar') ? await telefoneDoCadastro(this.db, tenantId, c.fornecedorId) : null;
    const naListaDela: ContaDaLista = {
      id: c.id, situacao, quem: c.quem, descricao: c.descricao, lojaId: c.lojaId, loja: c.loja, valorCentavos: c.valorCentavos, vencimento: c.vencimento, pagaEm, categoria: c.categoria, origem: c.origem,
      avisoDeCorte: !!c.corte, corteAPartirDe: c.corte?.aPartirDe ?? null, corta: !!mensal?.corta, fornecedorNovo: c.porque === 'fornecedor_novo', achadaNoExtrato: !!linha,
      semComprovante: c.base === 'paga' && baixas.some((b) => !b.prova && b.depoisDeLigada), suspeitas: [], cnpjs: [],
    };
    return {
      id: c.id,
      versao: c.versao,
      situacao,
      rotulo: ROTULO_DA_SITUACAO[situacao],
      chips: chipsDaConta(naListaDela),
      quem: c.quem,
      descricao: descricaoNaLista(c.descricao, c.quem),
      lojaId: c.lojaId,
      loja: c.loja,
      veValores: valores,
      valorCentavos: valores ? c.valorCentavos : null,
      // Só quando já entrou uma parte: o que ainda falta pagar.
      faltaCentavos: valores && aberta && c.temBaixa ? c.saldoCentavos : null,
      vencimento: c.vencimento,
      quando: quandoNaLista({ situacao, vencimento: c.vencimento, pagaEm }, hojeLoja),
      categoria: c.categoria,
      categoriaNome: NOME_DA_CATEGORIA[c.categoria],
      recorrencia: c.recorrencia,
      corta: !!mensal?.corta,
      fornecedor: c.fornecedorId ? { id: c.fornecedorId, nome: c.fornecedor } : null,
      faixa: faixaDaConta(c, situacao, { presidente, hoje, achada: !!linha, pagaEm, prova: naListaDela.semComprovante ? null : (provas[0]?.prova ? provas[0] : provas[0] ? { ...provas[0], prova: 'pin', texto: 'Paga antes de o Regem pedir o comprovante.' } : null) }),
      porQueSegurei: c.gravada === 'segurada' ? c.motivos.map((m) => textoDoMotivo(m, valores)) : [],
      quemRecebe: quemRecebeNaTela(c, valores),
      codigo: codigoNaTela(c, valores),
      corte: c.corte,
      pagamento: {
        jaPaguei: c.esperando ? `"Já paguei"${jaPagueiEm(c, hoje)}.` : null,
        // A linha do banco é do presidente, como a tela do banco.
        achado: linha && presidente ? { linhaId: linha.id, descricao: linha.descricao, dia: linha.data, valorCentavos: linha.centavos } : null,
        extratoAte: presidente ? ate : null,
        espera: c.base === 'esperando' ? esperaDoPagamento({ achada: !!linha && presidente, extratoAte: ate, presidente }) : null,
        baixas: baixas.map((b, i) => ({ dia: b.pagoEm, valorCentavos: valores ? b.centavos : null, texto: provas[i].texto, comFoto: b.comFoto && valores })),
      },
      deOndeVeio: { texto: `${deOndeVeio(c, eu, hoje)}.`, foto: c.fotoRef && valores ? (c.origem === 'mensagem' ? 'Ver a mensagem' : 'Ver a foto') : null },
      oQueAconteceu: await this.oQueAconteceu(tenantId, c, baixas, { eu, hoje, veValores: valores }),
      acoes,
      lancar: acoes.includes('lancar') ? { cadastra: podeCadastrar(c) && cadastraFornecedor(user), semValor: !c.valorCentavos } : null,
      liberar: acoes.includes('liberar') ? { telefone, marca: marcaDoLiguei(telefone), temCadastro: !!c.fornecedorId, semValor: !c.valorCentavos } : null,
      // Quem cobra é um órgão da tabela "Quem cobra de verdade": o descarte já vem como golpe.
      ehDeOrgao: !!c.quemCobraId && !c.fornecedorId,
    };
  }

  /** As baixas que valem, da mais nova para a mais antiga, com a prova de cada uma. */
  private async baixas(tenantId: string, tituloId: string) {
    return linhas(
      await this.db.execute(sql`
        select to_char(b.data, 'YYYY-MM-DD') as "pagoEm", round(b.valor * 100)::bigint as centavos, b.created_at as em, b.criado_por_id::text as "por", p.nome as "porNome",
               x.prova, x.comprovante_ref is not null as "comFoto", x.feita_por::text as "feitaPor", x.feita_por_nome as "feitaNome", x.extrato_descricao as "extratoDescricao",
               to_char(x.extrato_data, 'YYYY-MM-DD') as "extratoData", x.extrato_valor_centavos as "extratoCentavos", (x.prova <> 'extrato' and x.extrato_achado_em is not null) as "achadoDepois",
               coalesce(b.created_at >= (select a.ligada_em from conta_pagar_ajuste a where a.tenant_id = b.tenant_id), false) as "depoisDeLigada"
          from lancamento_caixa b
          left join conta_pagar_baixa x on x.lancamento_id = b.id and x.tenant_id = b.tenant_id and x.situacao = 'feita'
          left join colaborador p on p.id = b.criado_por_id and p.tenant_id = b.tenant_id
         where b.tenant_id = ${tenantId}::uuid and b.titulo_id = ${tituloId}::uuid and b.tipo = 'saida' and b.estorno_de is null
           and not exists (select 1 from lancamento_caixa e where e.tenant_id = b.tenant_id and e.estorno_de = b.id)
         order by b.data desc, b.created_at desc, b.id`),
    ).map((b) => ({
      pagoEm: String(b.pagoEm), centavos: Number(b.centavos), em: new Date(b.em).toISOString(), por: (b.por ?? null) as string | null, porNome: (b.porNome ?? null) as string | null,
      prova: (b.prova ?? null) as Prova['prova'], comFoto: !!b.comFoto, feitaPor: (b.feitaPor ?? null) as string | null, feitaNome: (b.feitaNome ?? null) as string | null,
      extratoDescricao: (b.extratoDescricao ?? null) as string | null, extratoData: (b.extratoData ?? null) as string | null, extratoCentavos: inteiro(b.extratoCentavos), achadoDepois: !!b.achadoDepois,
      depoisDeLigada: !!b.depoisDeLigada,
    }));
  }

  /** "O que aconteceu", na ordem. A conta de antes da conferência conta o que o Financeiro sabe dela: quem lançou e as baixas. */
  private async oQueAconteceu(tenantId: string, c: ContaAgora, baixas: readonly { pagoEm: string; em: string; por: string | null; porNome: string | null; prova: string | null }[], o: { eu: string; hoje: string; veValores: boolean }) {
    const gravados: EventoDaConta[] = c.contaId
      ? linhas(
          await this.db.execute(sql`
            select acao, quem_id::text as quem_id, quem_nome, perfil, detalhe, criado_em as em from conta_pagar_evento
             where tenant_id = ${tenantId}::uuid and conta_id = ${c.contaId}::uuid order by criado_em desc, id desc limit 100`),
        ).map((e) => ({ ...e, em: new Date(e.em).toISOString() })).reverse()
      : c.mandada.em ? [{ acao: 'chegou', quem_id: c.mandada.por, quem_nome: c.mandada.nome, perfil: null, detalhe: { origem: c.origem }, em: c.mandada.em }] : [];
    const semProva: EventoDaConta[] = baixas.filter((b) => !b.prova).map((b) => ({ acao: 'baixa_sem_prova', quem_id: b.por, quem_nome: b.porNome, perfil: null, detalhe: { dia: b.pagoEm }, em: b.em }));
    return [...gravados, ...semProva].sort((a, b) => (a.em < b.em ? -1 : a.em > b.em ? 1 : 0)).map((e) => eventoNaTela(e, o));
  }
}

function comoSaiu(c: ContaAgora): string {
  const dia = c.saiu?.em ? ` em ${diaBr(dataNoFusoDaLoja(new Date(c.saiu.em)))}` : '';
  if (c.gravada === 'descartada') return `Esta cobrança foi descartada${dia}.`;
  return c.gravada === 'desfeita' ? `O lançamento desta conta foi desfeito${dia}.` : 'Esta conta foi cancelada.';
}

/** A linha da lista: sem os CNPJs (só serviam à busca) e sem o valor de quem não vê valores. */
function naLista(c: ContaDaLista, valores: boolean, hoje: string) {
  return {
    id: c.id,
    situacao: c.situacao,
    rotulo: ROTULO_DA_SITUACAO[c.situacao],
    quem: c.quem,
    descricao: descricaoNaLista(c.descricao, c.quem),
    lojaId: c.lojaId,
    loja: c.loja,
    valorCentavos: valores ? c.valorCentavos : null,
    vencimento: c.vencimento,
    pagaEm: c.pagaEm,
    quando: quandoNaLista(c, hoje),
    categoria: c.categoria,
    categoriaNome: NOME_DA_CATEGORIA[c.categoria],
    origem: c.origem,
    origemNome: ORIGEM_CURTA[c.origem],
    chips: chipsDaConta(c),
    suspeitas: c.suspeitas,
  };
}
