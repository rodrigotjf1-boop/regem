import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { chaveSegredosDisponivel, cifrar } from '../../common/cifra-segredo';
import { cnpjLimpo } from '../../common/cnpj';
import { sqlCnpjLimpo } from '../../common/cnpj-sql';
import { uuidDeChave } from '../../common/id-deterministico';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { FornecedorService } from '../fornecedor/fornecedor.service';
import { lerConta, type ContaAgora } from './conta-agora';
import {
  anotar, conflito, cortar, garantirDeTodoMes, linhas, naoAchei, repetiuChave, retratar, TEXTOS_DAS_CONTAS, type AcaoDaConta, type Executor, type QuemFaz,
} from './contas.comum';
import { CATEGORIA_NO_TITULO, descricaoDaCobranca, type Categoria, type LinhaDoExtrato } from './contas.regras';
import { cpfEscondido, documentoLido, lerChavePix, mascaraDoPix, type LinhaDaComparacao } from './quem-recebe';
import { abrir, QuemRecebeService, type Cobranca, type Conferida, type Lugar } from './quem-recebe.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE GRAVA AS CONTAS A PAGAR — as peças que a tela (`contas-a-pagar.service.ts`), o Mister (`contas-pelo-mister.service.ts`) e a
// rotina dividem. Aqui ninguém pergunta quem pode: quem chama já conferiu o papel, a loja, a versão e o PIN, e manda em `podeAgora` a
// mesma conferência para ser refeita com a conta travada.
//
//  • Nada aqui PAGA. "Dar baixa" registra no livro um pagamento que a pessoa já fez no banco dela, e só com a prova (CB-5, CB-6).
//  • A ordem das travas é sempre a do Financeiro: o título primeiro, a cobrança depois.
//  • Toda mudança mexe no `updated_at` da cobrança: é ele que faz a versão que a tela viu deixar de valer.
//  • Dentro da transação tudo passa pelo `tx` (V136); a auditoria, que tem conexão própria, sai depois de confirmar (`depois`).

/** As colunas de `conta_pagar` que se gravam: o nome é sempre um destes, escrito no código. */
type Coluna =
  | 'id' | 'unidade_id' | 'situacao' | 'origem' | 'origem_id' | 'quem' | 'descricao' | 'categoria' | 'valor_centavos' | 'vencimento' | 'recorrencia' | 'tipo_cobranca' | 'identidade'
  | 'codigo_barras' | 'linha_digitavel' | 'banco' | 'recebe_nome' | 'recebe_cnpj' | 'recebe_documento' | 'recebe_pix_tipo' | 'recebe_pix' | 'recebe_pix_mascara' | 'recebe_pix_nome'
  | 'fornecedor_id' | 'achado_por' | 'quem_cobra_id' | 'todo_mes_id' | 'porque' | 'motivos' | 'comparacao' | 'conferida_em' | 'documento_id' | 'titulo_id' | 'foto_ref'
  | 'mandada_por' | 'mandada_por_nome' | 'mandada_perfil' | 'mandada_em' | 'lancada_como' | 'lancada_por' | 'lancada_por_nome' | 'lancada_em'
  | 'liberada_por' | 'liberada_por_nome' | 'liberada_em' | 'liberada_motivo' | 'liberada_liguei' | 'saiu_por' | 'saiu_por_nome' | 'saiu_em' | 'saiu_motivo'
  | 'corte_aviso_em' | 'corte_recebido_em' | 'corte_a_partir_de' | 'corte_ultimo_dia';
export type Campos = Partial<Record<Coluna, SQL>>;

/** O que fica para depois de confirmar a transação (a auditoria). */
export type Depois = (f: () => Promise<unknown>) => void;

const texto = (v: string | null | undefined): SQL => sql`${v ?? null}::text`;
const uuid = (v: string | null | undefined): SQL => sql`${v ?? null}::uuid`;
const json = (v: unknown): SQL => sql`${JSON.stringify(v)}::jsonb`;
const AGORA = sql`clock_timestamp()`;
const NULO = sql`null`;
/** Quem fez: nas contas que chegam do servidor da loja, só se sabe quem lançou o título — às vezes, nem isso. */
type Autor = { [K in keyof QuemFaz]: K extends 'tenantId' ? string : QuemFaz[K] | null };
const nomeDe = (q: Autor): SQL => sql`coalesce(${q.nome}::text, (select nome from colaborador where id = ${q.colaboradorId}::uuid and tenant_id = ${q.tenantId}::uuid))`;

/** A cobrança como fica gravada: o CPF só mascarado, a chave Pix só cifrada (sem a chave dos segredos, só a máscara). */
function daCobranca(c: Cobranca, k: Conferida): Campos {
  const doc = documentoLido(c.documento);
  const limpo = cnpjLimpo(c.documento);
  const pix = lerChavePix(c.pix?.chave);
  return {
    descricao: texto(cortar(c.descricao || descricaoDaCobranca(c.tipo, k.quem), 200)),
    valor_centavos: sql`${c.valorCentavos}::bigint`,
    vencimento: sql`${c.vencimento}::date`,
    tipo_cobranca: texto(c.tipo),
    codigo_barras: texto(c.codigoDeBarras),
    linha_digitavel: texto(c.linhaDigitavel),
    banco: texto(k.banco),
    recebe_nome: texto(c.nome ? cortar(c.nome, 160) : null),
    recebe_cnpj: texto(doc.cnpj),
    // O número que não fecha só fica como foi lido se tem o tamanho de um CNPJ: um CPF mal lido não se guarda inteiro.
    recebe_documento: texto(doc.cpf ? cpfEscondido(doc.cpf) : doc.ilegivel ? (limpo.length === 14 ? limpo : 'ilegível') : null),
    recebe_pix_tipo: texto(c.pix ? (pix?.tipo ?? 'cobranca') : null),
    recebe_pix: texto(pix && chaveSegredosDisponivel() ? cifrar(pix.chave) : null),
    recebe_pix_mascara: texto(pix ? mascaraDoPix(pix.tipo, pix.chave) : null),
    recebe_pix_nome: texto(c.pix?.nome ? cortar(c.pix.nome, 120) : null),
  };
}

/** O que a conferência viu. Segurada não tem "porquê": tem os motivos. */
function daConferencia(k: Conferida): Campos {
  const segura = k.resultado.veredito === 'segurar';
  return {
    quem: texto(k.quem),
    categoria: texto(k.categoria),
    fornecedor_id: uuid(k.fornecedor?.id),
    achado_por: texto(k.fornecedor?.achadoPor),
    quem_cobra_id: uuid(k.quemCobraId),
    todo_mes_id: uuid(k.todoMesId),
    porque: texto(segura ? null : (k.resultado.porque ?? 'pede_pin')),
    motivos: json(k.resultado.motivos),
    comparacao: json(k.resultado.comparacao),
    conferida_em: AGORA,
  };
}

/** A cobrança já guardada, para conferir de novo. O que a pessoa escolheu vale; o que a conferência achou se procura outra vez. */
export function cobrancaDe(c: ContaAgora, categoria: Categoria | null = null): Cobranca {
  return {
    origem: c.origem,
    lojaId: c.lojaId,
    tipo: c.tipo,
    codigoDeBarras: c.codigoDeBarras,
    linhaDigitavel: c.linhaDigitavel,
    segmento: c.tipo === 'arrecadacao' && c.codigoDeBarras ? Number(c.codigoDeBarras[1]) : null,
    nome: c.recebeNome,
    documento: c.recebeCnpj ?? c.recebeDocumento,
    pix: c.recebePixTipo ? { chave: abrir(c.recebePix), nome: c.recebePixNome } : null,
    valorCentavos: c.valorCentavos,
    vencimento: c.vencimento,
    descricao: c.descricao,
    categoria,
    fornecedorId: c.achadoPor === 'escolhido' ? c.fornecedorId : null,
  };
}

/** A mesma, de uma conta que já tem título: o fornecedor e a categoria são os que alguém pôs nele. */
const cobrancaDoTitulo = (c: ContaAgora): Cobranca => ({ ...cobrancaDe(c, c.categoria === 'outra' ? null : c.categoria), fornecedorId: c.fornecedorId });

const ehGrave = (l: LinhaDaComparacao): boolean => ['diferente', 'nunca_usado', 'acima'].includes(l.confere);
/** A mesma cobrança voltou por outro caminho: o que a segurou da primeira vez continua, e o que apareceu agora se soma. */
function juntarOQueNaoConfere(antes: Pick<ContaAgora, 'motivos' | 'comparacao'>, agora: Conferida['resultado']): Campos {
  const novas = agora.comparacao.filter((n) => {
    const velha = antes.comparacao.find((v) => v.oQue === n.oQue);
    return !velha || (ehGrave(n) && !ehGrave(velha));
  });
  return {
    motivos: json([...antes.motivos, ...agora.motivos.filter((m) => !antes.motivos.some((x) => x.tipo === m.tipo))]),
    comparacao: json([...antes.comparacao.filter((v) => !novas.some((n) => n.oQue === v.oQue)), ...novas]),
    conferida_em: AGORA,
  };
}

/** O que vem junto da cobrança. */
export interface Chegada {
  /** O id da linha, quando sai da chave da tela (o reenvio cai na mesma). */
  id?: string;
  documentoId?: string | null;
  fotoRef?: string | null;
  recorrencia?: string | null;
  origemId?: string | null;
}

export interface Guardada {
  id: string;
  situacao: 'segurada' | 'conferir' | 'lancada';
  /** Esta cobrança já virou conta a pagar antes: nada foi criado. */
  jaNasContas: boolean;
  /** Já estava guardada e viva (a conferir, segurada ou nas contas). `false` = nasceu agora, ou voltou depois de descartada ou desfeita. */
  jaEstava: boolean;
  nova: boolean;
  /** Voltou: por que tinha saído (o motivo do descarte ou de quem desfez). */
  saiuAntes: string | null;
  conferida: Conferida;
}

export interface Lancada { tituloId: string; /** Entrou na conta que o recebimento já tinha criado. */ juntou: boolean }

/** Refaz, com a conta travada, a conferência de quem chama: a exceção desfaz tudo. */
type PodeAgora = (agora: ContaAgora) => void;

export type ProvaDaBaixa = 'extrato' | 'pin' | 'cupom';
export interface Baixa {
  /** Uma por intenção: a repetição devolve a primeira. */
  chave: string;
  /** Em branco = o que falta pagar. */
  valorCentavos?: number | null;
  pagoEm: string;
  forma?: 'dinheiro' | 'pix' | 'cartao' | 'transferencia';
  prova: ProvaDaBaixa;
  linha?: LinhaDoExtrato | null;
  comprovanteRef?: string | null;
  podeAgora: PodeAgora;
}

@Injectable()
export class GravacaoDasContas {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly quemRecebe: QuemRecebeService,
    private readonly financeiro: FinanceiroService,
    private readonly fornecedores: FornecedorService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Uma transação que se repete no impasse (nada saiu dela antes de confirmar). */
  async emTransacao<T>(fn: (tx: DrizzleDB, depois: Depois) => Promise<T>): Promise<T> {
    let fila: (() => Promise<unknown>)[] = [];
    const r = await repetirNoImpasse(() => {
      fila = [];
      return this.db.transaction((tx) => fn(tx as unknown as DrizzleDB, (f) => void fila.push(f)));
    });
    for (const f of fila) await f();
    return r;
  }

  /**
   * A conta travada e lida de novo. O título que apareceu, sumiu ou trocou desde que a pessoa olhou é outra conta: 409. A versão quem
   * confere é quem chama, depois de ver se o pedido não é a repetição do que já foi feito.
   */
  async travar(tx: Executor, tenantId: string, vista: Pick<ContaAgora, 'id' | 'contaId' | 'tituloId'>): Promise<ContaAgora> {
    const daConta = (id: string) => tx.execute(sql`select 1 from conta_pagar where id = ${id}::uuid and tenant_id = ${tenantId}::uuid for update`);
    if (vista.tituloId) await tx.execute(sql`select 1 from titulo_financeiro where id = ${vista.tituloId}::uuid and tenant_id = ${tenantId}::uuid for update`);
    if (vista.contaId) await daConta(vista.contaId);
    let agora = await lerConta(tx, tenantId, vista.id);
    if (agora?.contaId && agora.contaId !== vista.contaId) {
      // A linha da conferência nasceu no meio.
      await daConta(agora.contaId);
      agora = await lerConta(tx, tenantId, vista.id);
    }
    if (!agora) throw naoAchei(TEXTOS_DAS_CONTAS.naoAchei, 'CONTA_NAO_ENCONTRADA');
    if (agora.tituloId !== vista.tituloId) throw conflito(TEXTOS_DAS_CONTAS.mudou, 'CONTA_MUDOU', { situacao: agora.base });
    return agora;
  }

  async mudar(tx: Executor, tenantId: string, contaId: string, campos: Campos): Promise<void> {
    const partes = (Object.keys(campos) as Coluna[]).map((c) => sql`${sql.raw(c)} = ${campos[c]}`);
    await tx.execute(sql`update conta_pagar set ${sql.join([...partes, sql`updated_at = clock_timestamp()`], sql`, `)} where id = ${contaId}::uuid and tenant_id = ${tenantId}::uuid`);
  }

  private async inserir(tx: Executor, tenantId: string, campos: Campos): Promise<string | null> {
    const nomes = Object.keys(campos) as Coluna[];
    const [l] = linhas(
      await tx.execute(sql`
        insert into conta_pagar (tenant_id, ${sql.raw(nomes.join(', '))})
        values (${tenantId}::uuid, ${sql.join(nomes.map((c) => campos[c] as SQL), sql`, `)})
        on conflict do nothing
        returning id::text as id`),
    );
    return l?.id ?? null;
  }

  auditar(quem: Autor, acao: AcaoDaConta, c: { contaId: string; lojaId: string | null }, detalhe: Record<string, unknown> = {}): Promise<unknown> {
    return this.auditoria.registrar({
      tenantId: quem.tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'financeiro', acao: `conta_pagar_${acao}`,
      entidadeTipo: 'conta_pagar', entidadeId: c.contaId, unidadeId: c.lojaId ?? undefined, detalhe,
    } as any);
  }

  // ── a cobrança chega ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * A cobrança que chega é conferida e vira UMA linha: segurada (alguma coisa não confere) ou a conferir (falta o "sim" de alguém). A
   * mesma cobrança por outro caminho — ou depois de descartada — é a mesma linha. Nada é lançado aqui.
   */
  async guardar(tx: DrizzleDB, quem: QuemFaz, c: Cobranca, lugar: Lugar | null, o: Chegada, depois: Depois): Promise<Guardada> {
    const { tenantId } = quem;
    if (c.lojaId) await garantirDeTodoMes(tx, tenantId, c.lojaId);
    // Sem dizer qual é a linha dela: a cobrança que já foi descartada como golpe tem de aparecer.
    const k = await this.quemRecebe.conferir(tx, tenantId, c, lugar);
    const situacao = k.resultado.veredito === 'segurar' ? 'segurada' : 'conferir';
    if (k.identidade) await this.adotarOBoletoDeAntes(tx, tenantId, k.identidade);
    const id = await this.inserir(tx, tenantId, {
      ...(o.id ? { id: uuid(o.id) } : {}),
      unidade_id: uuid(c.lojaId),
      situacao: texto(situacao),
      origem: texto(c.origem),
      origem_id: uuid(o.origemId),
      identidade: texto(k.identidade),
      recorrencia: texto(o.recorrencia ?? 'nenhuma'),
      ...daCobranca(c, k),
      ...daConferencia(k),
      documento_id: uuid(o.documentoId),
      foto_ref: texto(o.fotoRef),
      mandada_por: uuid(quem.colaboradorId),
      mandada_por_nome: nomeDe(quem),
      mandada_perfil: texto(quem.categoria),
    });
    if (id) {
      await this.anotarAChegada(tx, quem, id, c, k, situacao, depois);
      return { id, situacao, jaNasContas: false, jaEstava: false, nova: true, saiuAntes: null, conferida: k };
    }
    const [ja] = linhas(
      await tx.execute(sql`
        select id::text as id, titulo_id::text as "tituloId" from conta_pagar
         where tenant_id = ${tenantId}::uuid and (${k.identidade ? sql`identidade = ${k.identidade}` : sql`false`} or ${o.id ? sql`id = ${o.id}::uuid` : sql`false`})
         order by (identidade is not null) desc limit 1`),
    );
    if (!ja) throw conflito('Não foi possível guardar esta cobrança. Tente de novo.', 'CONTA_NAO_GUARDADA');
    return this.voltou(tx, quem, c, k, ja, o, depois);
  }

  private async anotarAChegada(tx: Executor, quem: Autor, id: string, c: Cobranca, k: Conferida, situacao: 'segurada' | 'conferir', depois: Depois): Promise<void> {
    await anotar(tx, id, quem, 'chegou', { origem: c.origem });
    // Quem conferiu foi o Regem, não a pessoa.
    if (situacao === 'segurada') await anotar(tx, id, { tenantId: quem.tenantId }, 'segurada', { motivos: k.resultado.motivos.map((m) => m.tipo) });
    else await anotar(tx, id, { tenantId: quem.tenantId }, 'conferida', { porque: k.resultado.porque });
    if (situacao === 'segurada') depois(() => this.auditar(quem, 'segurada', { contaId: id, lojaId: c.lojaId }, { origem: c.origem, motivos: k.resultado.motivos.map((m) => m.tipo) }));
  }

  /** A mesma cobrança de novo. */
  private async voltou(tx: DrizzleDB, quem: QuemFaz, c: Cobranca, k: Conferida, ja: { id: string; tituloId: string | null }, o: Chegada, depois: Depois): Promise<Guardada> {
    const agora = await this.travar(tx, quem.tenantId, { id: ja.id, contaId: ja.id, tituloId: ja.tituloId });
    const segura = k.resultado.veredito === 'segurar';
    const oQueFaltava: Campos = {
      ...(o.fotoRef && !agora.fotoRef ? { foto_ref: texto(o.fotoRef) } : {}),
      ...(o.documentoId && !agora.documentoId ? { documento_id: uuid(o.documentoId) } : {}),
    };
    const resposta = (situacao: Guardada['situacao'], jaEstava: boolean): Guardada => ({
      id: ja.id, situacao, jaNasContas: situacao === 'lancada', jaEstava, nova: false, saiuAntes: jaEstava ? null : (agora.saiu?.motivo ?? null), conferida: k,
    });

    if (agora.base !== 'fora' && agora.gravada === 'lancada') {
      if (Object.keys(oQueFaltava).length) await this.mudar(tx, quem.tenantId, ja.id, oQueFaltava);
      if (oQueFaltava.documento_id && agora.tituloId) await this.fecharODocumento(tx, quem.tenantId, { documentoId: o.documentoId as string, codigoDeBarras: c.codigoDeBarras }, agora.tituloId);
      await anotar(tx, ja.id, quem, 'chegou', { origem: c.origem, jaNasContas: true });
      return resposta('lancada', true);
    }
    if (agora.base === 'segurada' || agora.base === 'conferir') {
      await this.mudar(tx, quem.tenantId, ja.id, { ...oQueFaltava, ...(segura ? { situacao: texto('segurada'), porque: NULO, ...juntarOQueNaoConfere(agora, k.resultado) } : {}) });
      await anotar(tx, ja.id, quem, 'chegou', { origem: c.origem });
      if (segura && agora.gravada === 'conferir') await this.anotarQueSegurou(tx, quem, agora, k, depois);
      return resposta(segura || agora.gravada === 'segurada' ? 'segurada' : 'conferir', true);
    }
    // Descartada, desfeita ou com o título cancelado: a cobrança voltou, e tudo se confere outra vez.
    const situacao = segura ? 'segurada' : 'conferir';
    await this.mudar(tx, quem.tenantId, ja.id, {
      ...daCobranca(c, k),
      ...daConferencia(k),
      situacao: texto(situacao),
      unidade_id: uuid(c.lojaId),
      origem: texto(c.origem),
      origem_id: uuid(o.origemId),
      recorrencia: texto(o.recorrencia ?? 'nenhuma'),
      documento_id: uuid(o.documentoId),
      titulo_id: NULO,
      foto_ref: texto(o.fotoRef ?? agora.fotoRef),
      mandada_por: uuid(quem.colaboradorId),
      mandada_por_nome: nomeDe(quem),
      mandada_perfil: texto(quem.categoria),
      mandada_em: AGORA,
      lancada_como: NULO, lancada_por: NULO, lancada_por_nome: NULO, lancada_em: NULO,
      liberada_por: NULO, liberada_por_nome: NULO, liberada_em: NULO, liberada_motivo: NULO, liberada_liguei: NULO,
      saiu_por: NULO, saiu_por_nome: NULO, saiu_em: NULO, saiu_motivo: NULO,
    });
    await anotar(tx, ja.id, quem, 'voltou', { origem: c.origem, de: agora.gravada === 'descartada' || agora.gravada === 'desfeita' ? agora.gravada : 'cancelada' });
    if (segura) await this.anotarQueSegurou(tx, quem, { ...agora, lojaId: c.lojaId }, k, depois);
    return resposta(situacao, false);
  }

  /** Na hora de lançar, a conferência de novo achou alguma coisa: a conta fica segurada, e nada é lançado. */
  async segurar(tx: Executor, quem: QuemFaz, agora: ContaAgora, k: Conferida, depois: Depois): Promise<void> {
    await this.mudar(tx, quem.tenantId, agora.contaId as string, { ...daConferencia(k), situacao: texto('segurada') });
    await this.anotarQueSegurou(tx, quem, agora, k, depois);
  }

  private async anotarQueSegurou(tx: Executor, quem: Autor, c: Pick<ContaAgora, 'contaId' | 'lojaId'>, k: Conferida, depois: Depois): Promise<void> {
    const motivos = k.resultado.motivos.map((m) => m.tipo);
    await anotar(tx, c.contaId as string, { tenantId: quem.tenantId }, 'segurada', { motivos });
    depois(() => this.auditar(quem, 'segurada', { contaId: c.contaId as string, lojaId: c.lojaId }, { motivos }));
  }

  // ── a conta de antes da conferência ───────────────────────────────────────────────────────────────────────────────────────

  /**
   * O título que não tem a linha da conferência ganha uma, com o que já se sabe dele — sem julgar: ele entrou nas contas antes. A data,
   * quem lançou e a foto são os do título; o código do boleto, o do documento que o Mister guardou. `criado_em = updated_at` diz que
   * ninguém mexeu nela ainda (`mesmaVersao`). `nasceu` = o que se conta dela em "O que aconteceu".
   */
  async adotar(tx: Executor, tenantId: string, c: Pick<ContaAgora, 'tituloId' | 'origem' | 'categoria'>, nasceu: { acao: AcaoDaConta; detalhe?: Record<string, unknown> } = { acao: 'adotada' }): Promise<string> {
    const gravar = async (comIdentidade: boolean): Promise<string | null> => {
      const [l] = linhas(
        await tx.execute(sql`
          insert into conta_pagar (tenant_id, unidade_id, situacao, origem, origem_id, quem, descricao, categoria, valor_centavos, vencimento, recorrencia,
                                   tipo_cobranca, identidade, codigo_barras, linha_digitavel, banco, fornecedor_id, documento_id, titulo_id, foto_ref,
                                   mandada_por, mandada_por_nome, mandada_em, lancada_por, lancada_por_nome, lancada_em, criado_em, updated_at)
          select t.tenant_id, t.unidade_id, 'lancada', ${c.origem}::text, t.origem_id, left(coalesce(f.nome, d.beneficiario, t.descricao), 120), t.descricao, ${c.categoria}::text,
                 nullif(round(t.valor * 100), 0)::bigint, t.vencimento, coalesce(t.recorrencia, 'nenhuma'),
                 case when d.codigo ~ '^8' then 'arrecadacao' when d.codigo is not null then 'boleto' else 'sem_codigo' end,
                 case when ${comIdentidade}::boolean and d.codigo is not null
                       and not exists (select 1 from conta_pagar x where x.tenant_id = t.tenant_id and x.identidade = 'cod:' || d.codigo) then 'cod:' || d.codigo end,
                 d.codigo, d.linha_digitavel, case when d.codigo ~ '^[0-79]' and d.codigo !~ '^000' then left(d.codigo, 3) end,
                 t.fornecedor_id, d.id, t.id, t.foto_ref, t.criado_por_id, p.nome, t.created_at, t.criado_por_id, p.nome, t.created_at, now(), now()
            from titulo_financeiro t
            left join fornecedor f on f.id = t.fornecedor_id and f.tenant_id = t.tenant_id
            left join colaborador p on p.id = t.criado_por_id and p.tenant_id = t.tenant_id
            left join lateral (
              select md.id, md.beneficiario, md.linha_digitavel, case when md.codigo_barras ~ '^[0-9]{44}$' then md.codigo_barras end as codigo
                from mister_documento md where md.titulo_id = t.id and md.tenant_id = t.tenant_id and md.situacao = 'lancado'
               order by md.criado_em, md.id limit 1) d on true
           where t.id = ${c.tituloId}::uuid and t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar'
          on conflict do nothing
          returning id::text as id`),
      );
      return l?.id ?? null;
    };
    const daLinha = async (): Promise<string | null> =>
      linhas(await tx.execute(sql`select id::text as id from conta_pagar where titulo_id = ${c.tituloId}::uuid and tenant_id = ${tenantId}::uuid`))[0]?.id ?? null;
    // Não entrou: ou o título já ganhou a linha dele, ou o código está em outra (e então a linha nasce sem ele).
    let nova = await gravar(true);
    let id = nova ?? (await daLinha());
    if (!id) {
      nova = await gravar(false);
      id = nova ?? (await daLinha());
    }
    if (!id) throw naoAchei(TEXTOS_DAS_CONTAS.naoAchei, 'CONTA_NAO_ENCONTRADA');
    if (nova)
      await tx.execute(sql`
        insert into conta_pagar_evento (tenant_id, conta_id, acao, quem_id, quem_nome, detalhe, criado_em)
        select tenant_id, id, ${nasceu.acao}::text, lancada_por, lancada_por_nome, ${JSON.stringify(nasceu.detalhe ?? {})}::jsonb, lancada_em
          from conta_pagar where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
    return id;
  }

  /** O boleto que o Mister lançou antes da conferência: a linha dele nasce com o código, e a mesma cobrança que chega agora a encontra. */
  private async adotarOBoletoDeAntes(tx: Executor, tenantId: string, identidade: string): Promise<void> {
    if (!identidade.startsWith('cod:')) return;
    const [d] = linhas(
      await tx.execute(sql`
        select t.id::text as id from mister_documento d
          join titulo_financeiro t on t.id = d.titulo_id and t.tenant_id = d.tenant_id and t.tipo = 'pagar' and t.status <> 'cancelado'
         where d.tenant_id = ${tenantId}::uuid and d.codigo_barras = ${identidade.slice(4)} and d.situacao = 'lancado'
           and not exists (select 1 from conta_pagar c where c.tenant_id = t.tenant_id and c.titulo_id = t.id)
         limit 1`),
    );
    if (!d) return;
    const c = await lerConta(tx, tenantId, d.id);
    if (c) await this.adotar(tx, tenantId, c);
  }

  // ── o que mudou no servidor da loja ───────────────────────────────────────────────────────────────────────────────────────

  /**
   * O servidor da loja lança, corrige e dá baixa sem o PIN (lá não há esta conferência), e o título chega pelo sync. A conta lançada à mão
   * se confere como qualquer outra e espera alguém confirmar; a da mercadoria, só pelo valor; a que mudou de valor volta a conferir; e a
   * paga aparece sem o comprovante. Nada some, e nada do que a loja fez se desfaz aqui. `null` = não havia o que fazer.
   */
  async acompanhar(tenantId: string, tituloId: string, lugar: Lugar | null): Promise<AcaoDaConta | null> {
    return this.emTransacao(async (tx, depois) => {
      const vista = await lerConta(tx, tenantId, tituloId);
      if (!vista?.tituloId) return null;
      const c = await this.travar(tx, tenantId, vista);
      if (c.base === 'fora') return null;
      const autor: Autor = { tenantId, colaboradorId: c.tituloPor, categoria: null, nome: c.tituloPorNome };
      if (!c.contaId) return this.nasceuNaLoja(tx, autor, c, lugar, depois);
      const contaId = c.contaId;
      if ((c.gravada === 'segurada' || c.gravada === 'conferir') && c.tituloStatus === 'pago') {
        // Os motivos ficam na linha: a conta suspeita que a loja pagou não ensina nada (nem a média, nem o banco).
        await this.mudar(tx, tenantId, contaId, { situacao: texto('lancada'), porque: NULO });
        await anotar(tx, contaId, { tenantId }, 'paga_na_loja');
        depois(() => this.auditar(autor, 'paga_na_loja', { contaId, lojaId: c.lojaId }, { titulo: tituloId, estava: c.gravada, suspeitas: c.motivos.map((m) => m.tipo) }));
        return 'paga_na_loja';
      }
      if (c.gravada === 'lancada' && c.tituloStatus === 'aberto' && c.valorConferido !== (c.valorCentavos || null)) {
        depois(() => this.auditar(autor, 'mudou_na_loja', { contaId, lojaId: c.lojaId }, { titulo: tituloId, de: (c.valorConferido ?? 0) / 100, para: (c.valorCentavos ?? 0) / 100 }));
        await this.voltar(tx, autor, c, lugar, {
          porque: 'mudou_na_loja', acao: 'mudou_na_loja', detalhe: { deCentavos: c.valorConferido, paraCentavos: c.valorCentavos }, mais: { valor_centavos: sql`${c.valorCentavos || null}::bigint` },
        }, depois);
        return 'mudou_na_loja';
      }
      return null;
    });
  }

  // ── a conta lançada que volta ─────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * O cadastro de quem recebe mudou, com o PIN (CB-7): as contas abertas que foram comparadas com o de antes voltam. A que já espera o
   * comprovante fica: o dinheiro já saiu. As contas vêm com o título travado, e `lugares` é a cidade de cada loja. Devolve quantas voltaram.
   */
  async voltarPeloCadastro(tx: Executor, quem: QuemFaz, contas: readonly string[], lugares: ReadonlyMap<string | null, Lugar | null>, depois: Depois): Promise<number> {
    let voltaram = 0;
    for (const id of contas) {
      const vista = await lerConta(tx, quem.tenantId, id);
      const c = vista && (await this.travar(tx, quem.tenantId, vista));
      if (!c || c.gravada !== 'lancada' || c.base !== 'aberta') continue;
      await this.voltar(tx, quem, c, lugares.get(c.lojaId) ?? null, { porque: 'cadastro_mudou', acao: 'conferida', detalhe: { porque: 'cadastro_mudou' } }, depois);
      voltaram += 1;
    }
    return voltaram;
  }

  /**
   * Ela volta já comparada com o que vale agora, e não com o que a tela mostrava antes: a que não confere fica segurada; a outra espera
   * alguém olhar. `c` vem travada.
   */
  private async voltar(
    tx: Executor,
    autor: Autor,
    c: ContaAgora,
    lugar: Lugar | null,
    o: { porque: 'mudou_na_loja' | 'cadastro_mudou'; acao: AcaoDaConta; detalhe: Record<string, unknown>; mais?: Campos },
    depois: Depois,
  ): Promise<void> {
    const { tenantId } = autor;
    const contaId = c.contaId as string;
    const k = await this.quemRecebe.conferir(tx, tenantId, cobrancaDoTitulo(c), lugar, { contaId, tituloId: c.tituloId });
    const segura = k.resultado.veredito === 'segurar';
    await this.mudar(tx, tenantId, contaId, { ...daConferencia(k), ...o.mais, situacao: texto(segura ? 'segurada' : 'conferir'), porque: segura ? NULO : texto(o.porque) });
    await anotar(tx, contaId, { tenantId }, o.acao, o.detalhe);
    if (segura) await this.anotarQueSegurou(tx, autor, c, k, depois);
  }

  /** O título que nasceu com a conferência ligada e sem passar por ela. Vem travado. */
  private async nasceuNaLoja(tx: DrizzleDB, autor: Autor, c: ContaAgora, lugar: Lugar | null, depois: Depois): Promise<AcaoDaConta> {
    const { tenantId } = autor;
    const nasceu = NASCEU_DE[c.tituloOrigem ?? ''];
    const daMercadoria = c.origem === 'recebimento' || c.origem === 'compra';
    if (c.base === 'aberta' && c.valorCentavos && (daMercadoria || !nasceu)) {
      const origem = daMercadoria ? c.origem : 'servidor_da_loja';
      const cobranca: Cobranca = { ...cobrancaDoTitulo(c), origem };
      const k = daMercadoria
        ? await this.quemRecebe.conferirAMercadoria(tx, tenantId, { fornecedorId: c.fornecedorId, valorCentavos: c.valorCentavos, origem }, c.tituloId)
        : await this.quemRecebe.conferir(tx, tenantId, cobranca, lugar, { tituloId: c.tituloId });
      const segura = k?.resultado.veredito === 'segurar';
      if (k && (segura || !daMercadoria)) {
        const situacao = segura ? 'segurada' : 'conferir';
        const id = await this.inserir(tx, tenantId, {
          unidade_id: uuid(c.lojaId), situacao: texto(situacao), origem: texto(origem), origem_id: uuid(daMercadoria ? c.origemId : null), recorrencia: texto(c.recorrencia),
          ...daCobranca(cobranca, k), ...daConferencia(k), ...(segura ? {} : { porque: texto('sem_pin') }),
          titulo_id: uuid(c.tituloId), foto_ref: texto(c.fotoRef),
          mandada_por: uuid(c.tituloPor), mandada_por_nome: nomeDe(autor), mandada_em: sql`${c.tituloEm}::timestamptz`,
        });
        if (!id) throw conflito(TEXTOS_DAS_CONTAS.mudou, 'CONTA_MUDOU');
        await this.anotarAChegada(tx, autor, id, cobranca, segura ? k : { ...k, resultado: { ...k.resultado, porque: 'sem_pin' } }, situacao, depois);
        return segura ? 'segurada' : 'conferida';
      }
    }
    const acao = nasceu ?? 'chegou';
    await this.adotar(tx, tenantId, nasceu ? c : { ...c, origem: 'servidor_da_loja' }, nasceu ? { acao } : { acao, detalhe: { origem: 'servidor_da_loja' } });
    return acao;
  }

  /** O pagamento da baixa feita com o PIN (ou com o cupom) apareceu no extrato: a prova ganha a linha do banco. `false` = não serve mais. */
  async juntarOExtrato(tenantId: string, b: { id: string; contaId: string }, l: LinhaDoExtrato): Promise<boolean> {
    try {
      return await this.emTransacao(async (tx) => {
        await tx.execute(sql`select 1 from conta_pagar where id = ${b.contaId}::uuid and tenant_id = ${tenantId}::uuid for update`);
        const [juntou] = linhas(
          await tx.execute(sql`
            update conta_pagar_baixa set banco_lancamento_id = ${l.id}::uuid, extrato_descricao = ${l.descricao}, extrato_data = ${l.data}::date, extrato_valor_centavos = ${l.centavos}::bigint,
                                         extrato_achado_em = clock_timestamp(), updated_at = clock_timestamp()
             where id = ${b.id}::uuid and tenant_id = ${tenantId}::uuid and conta_id = ${b.contaId}::uuid and situacao = 'feita' and banco_lancamento_id is null
            returning id`),
        );
        if (!juntou) return false;
        await this.mudar(tx, tenantId, b.contaId, {});
        await anotar(tx, b.contaId, { tenantId }, 'apareceu_no_extrato', { dia: l.data });
        return true;
      });
    } catch (e) {
      if (repetiuChave(e, 'uq_conta_pagar_baixa_extrato')) return false;
      throw e;
    }
  }

  // ── a cobrança vira conta a pagar ─────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Lança, uma vez. A conta que já tem o título (a do recebimento segurado, a que veio do servidor da loja) só muda de situação; o
   * boleto da mercadoria já recebida entra na conta que o recebimento criou; e só sem nada disso nasce um título novo, pelo mesmo
   * serviço de sempre. `conta` vem travada.
   */
  async porNasContas(
    tx: DrizzleDB,
    quem: QuemFaz,
    conta: ContaAgora,
    o: { como: 'pin' | 'sozinha' | 'recebimento' | 'liberada'; categoria: Categoria; fornecedorId: string | null; conferida?: Conferida | null; motivo?: string; liguei?: string | null },
    depois: Depois,
  ): Promise<Lancada> {
    const { tenantId } = quem;
    const id = conta.contaId as string;
    const centavos = conta.valorCentavos as number;
    const categoria = CATEGORIA_NO_TITULO[o.categoria];
    let tituloId = conta.tituloStatus && conta.tituloStatus !== 'cancelado' ? conta.tituloId : null;
    let juntou = false;
    if (tituloId) {
      if (o.categoria !== conta.categoria || (o.fornecedorId && !conta.fornecedorId))
        await tx.execute(sql`
          update titulo_financeiro set categoria = ${categoria}::text, fornecedor_id = coalesce(fornecedor_id, ${o.fornecedorId}::uuid)
           where id = ${tituloId}::uuid and tenant_id = ${tenantId}::uuid`);
    } else {
      // Só o papel que chega depois da mercadoria procura a conta dela. A do próprio recebimento e a digitada sem código são outra conta.
      const eUmPapel = conta.tipo !== 'sem_codigo' || conta.origem === 'foto' || conta.origem === 'mensagem';
      const doRecebimento = eUmPapel ? await this.quemRecebe.contaJaLancada(tx, tenantId, conta, o.fornecedorId) : null;
      if (doRecebimento && (await this.ligarAoTitulo(tx, quem, conta, doRecebimento))) {
        tituloId = doRecebimento;
        juntou = true;
      }
    }
    if (!tituloId) {
      const t: any = await this.financeiro.criar(
        tenantId, quem.colaboradorId, quem.categoria,
        {
          tipo: 'pagar', descricao: conta.descricao, valor: centavos / 100, vencimento: conta.vencimento ?? undefined, categoria: categoria ?? undefined,
          recorrencia: conta.recorrencia, fornecedorId: o.fornecedorId ?? undefined, fotoRef: conta.fotoRef ?? undefined,
        } as any,
        conta.lojaId,
        { conferida: true, tx, origem: ORIGEM_NO_TITULO[conta.origem] ?? 'manual', origemId: conta.origemId },
      );
      tituloId = String(t.id);
      depois(() => this.auditoria.registrar({
        tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'financeiro', acao: 'criou_titulo', entidadeTipo: 'titulo_financeiro', entidadeId: t.id,
        detalhe: { descricao: conta.descricao, valor: centavos / 100, tipo: 'pagar', conferida: true },
      } as any));
    }
    const liberada = o.como === 'liberada';
    await this.mudar(tx, tenantId, id, {
      ...(o.conferida ? daConferencia(o.conferida) : {}),
      situacao: texto('lancada'),
      titulo_id: uuid(tituloId),
      // O valor que a pessoa confirmou: o do título, se a loja o mudou depois de a cobrança chegar.
      valor_centavos: sql`${centavos}::bigint`,
      categoria: texto(o.categoria),
      fornecedor_id: uuid(o.fornecedorId),
      lancada_como: texto(o.como), lancada_por: uuid(quem.colaboradorId), lancada_por_nome: nomeDe(quem), lancada_em: AGORA,
      ...(liberada
        ? { liberada_por: uuid(quem.colaboradorId), liberada_por_nome: nomeDe(quem), liberada_em: AGORA, liberada_motivo: texto(o.motivo), liberada_liguei: texto(o.liguei) }
        : {}),
    });
    await this.fecharODocumento(tx, tenantId, conta, tituloId);
    const acao: AcaoDaConta = liberada ? 'liberada' : o.como === 'sozinha' ? 'lancada_sozinha' : o.como === 'recebimento' ? 'lancada_do_recebimento' : 'lancada';
    // Quem lançou sozinha foi o Regem (D-AG-62): a pessoa só mandou a foto.
    await anotar(tx, id, o.como === 'sozinha' ? { tenantId } : quem, acao, { ...(juntou ? { juntou } : {}), ...(o.motivo ? { motivo: o.motivo } : {}) });
    depois(() => this.auditar(quem, acao, { contaId: id, lojaId: conta.lojaId }, {
      titulo: tituloId, valor: centavos / 100, ...(juntou ? { juntou } : {}), ...(liberada ? { motivo: o.motivo, liguei: !!o.liguei, suspeitas: conta.motivos.map((m) => m.tipo) } : {}),
    }));
    return { tituloId, juntou };
  }

  /**
   * O boleto chegou depois da mercadoria: a conta que o recebimento criou passa a ser a dele, com o vencimento e a foto do papel. A
   * linha que o título tinha (a do recebimento) sai do caminho como repetida. `false` = o título não está mais livre.
   */
  private async ligarAoTitulo(tx: Executor, quem: QuemFaz, conta: ContaAgora, tituloId: string): Promise<boolean> {
    const { tenantId } = quem;
    const [t] = linhas(
      await tx.execute(sql`
        select t.status, t.recorrencia, to_char(t.vencimento, 'YYYY-MM-DD') as vencimento, t.foto_ref is not null as "temFoto"
          from titulo_financeiro t where t.id = ${tituloId}::uuid and t.tenant_id = ${tenantId}::uuid for update`),
    );
    if (t?.status !== 'aberto') return false;
    const [velha] = linhas(await tx.execute(sql`select id::text as id, situacao, identidade from conta_pagar where titulo_id = ${tituloId}::uuid and tenant_id = ${tenantId}::uuid for update`));
    if (velha && (velha.situacao !== 'lancada' || velha.identidade)) return false;
    if (velha) {
      await this.mudar(tx, tenantId, velha.id, { situacao: texto('descartada'), titulo_id: NULO, saiu_motivo: texto('repetida'), saiu_em: AGORA, saiu_por: uuid(quem.colaboradorId), saiu_por_nome: nomeDe(quem) });
      await anotar(tx, velha.id, quem, 'descartada', { motivo: 'repetida', conta: conta.contaId });
      await tx.execute(sql`update conta_pagar_baixa set conta_id = ${conta.contaId}::uuid, updated_at = clock_timestamp() where titulo_id = ${tituloId}::uuid and tenant_id = ${tenantId}::uuid`);
    }
    // A conta que se repete tem o vencimento dela; nas outras, vale o do papel.
    const vencimento = conta.vencimento && t.recorrencia === 'nenhuma' && t.vencimento !== conta.vencimento ? conta.vencimento : null;
    const foto = conta.fotoRef && !t.temFoto ? conta.fotoRef : null;
    if (vencimento || foto)
      await tx.execute(sql`
        update titulo_financeiro set vencimento = coalesce(${vencimento}::date, vencimento), foto_ref = coalesce(foto_ref, ${foto}::text)
         where id = ${tituloId}::uuid and tenant_id = ${tenantId}::uuid`);
    if (vencimento) await anotar(tx, conta.contaId as string, quem, 'mudou_o_vencimento', { de: t.vencimento ?? null, para: vencimento });
    return true;
  }

  /** O documento que o Mister guardou fica lançado, com a conta. O mesmo código de barras em outro, já sem conta viva, sai do caminho. */
  private async fecharODocumento(tx: Executor, tenantId: string, conta: Pick<ContaAgora, 'documentoId' | 'codigoDeBarras'>, tituloId: string): Promise<void> {
    if (!conta.documentoId) return;
    if (conta.codigoDeBarras)
      await tx.execute(sql`
        update mister_documento d set situacao = 'desfeito', atualizado_em = clock_timestamp()
         where d.tenant_id = ${tenantId}::uuid and d.codigo_barras = ${conta.codigoDeBarras} and d.situacao = 'lancado' and d.id <> ${conta.documentoId}::uuid
           and not exists (select 1 from titulo_financeiro t where t.id = d.titulo_id and t.tenant_id = d.tenant_id and t.status <> 'cancelado')`);
    await tx.execute(sql`
      update mister_documento d set situacao = 'lancado', titulo_id = ${tituloId}::uuid, respondido_em = coalesce(d.respondido_em, now()), atualizado_em = clock_timestamp()
       where d.id = ${conta.documentoId}::uuid and d.tenant_id = ${tenantId}::uuid
         and (d.codigo_barras is null or not exists (
               select 1 from mister_documento x where x.tenant_id = d.tenant_id and x.codigo_barras = d.codigo_barras and x.situacao = 'lancado' and x.id <> d.id))`);
  }

  /**
   * "Cadastrar e lançar": o nome e o CNPJ da cobrança viram um fornecedor do cadastro. O mesmo CNPJ (ou, sem ele, o mesmo nome) não se
   * cadastra duas vezes, nem com dois pedidos juntos.
   */
  async cadastrarFornecedor(tx: DrizzleDB, tenantId: string, quem: { nome: string; cnpj: string | null }): Promise<string> {
    const nome = cortar(quem.nome, 120);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`fornecedor|${tenantId}|${quem.cnpj ?? nome.toLowerCase()}`}, 0))`);
    const [ja] = linhas(
      await tx.execute(sql`
        select id::text as id from fornecedor
         where tenant_id = ${tenantId}::uuid and deleted_at is null
           and ${quem.cnpj ? sql`${sqlCnpjLimpo(sql`cnpj`)} = ${quem.cnpj}` : sql`lower(btrim(nome)) = lower(${nome})`}
         order by created_at, id limit 1`),
    );
    const id = ja?.id ?? String((await this.fornecedores.create(tenantId, { nome, ...(quem.cnpj ? { cnpj: quem.cnpj } : {}) } as any, tx)).id);
    await retratar(tx, tenantId, id);
    return id;
  }

  // ── a conta sai ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Descartar (não é conta) ou desfazer o lançamento. A linha fica: se a mesma cobrança voltar, a tela conta o que houve. */
  async tirar(quem: QuemFaz, vista: ContaAgora, o: { situacao: 'descartada' | 'desfeita'; motivo: string; podeAgora: PodeAgora }): Promise<void> {
    const { tenantId } = quem;
    let contaId = '';
    const gravar = async (tx: Executor, agora: ContaAgora): Promise<void> => {
      contaId = agora.contaId ?? (await this.adotar(tx, tenantId, agora));
      await this.mudar(tx, quem.tenantId, contaId, { situacao: texto(o.situacao), saiu_por: uuid(quem.colaboradorId), saiu_por_nome: nomeDe(quem), saiu_em: AGORA, saiu_motivo: texto(o.motivo) });
      await tx.execute(sql`
        update conta_pagar_baixa set situacao = 'desfeita', desfeita_por = ${quem.colaboradorId}::uuid, desfeita_por_nome = ${nomeDe(quem)}, desfeita_em = clock_timestamp(), updated_at = clock_timestamp()
         where conta_id = ${contaId}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'esperando'`);
      // O documento é o da linha agora: o da conta de antes da conferência só se acha quando ela é adotada. Só o boleto e a conta: tirar
      // UMA conta não desfaz a nota, que tem estoque e outras parcelas.
      const motivo = o.situacao === 'desfeita' ? sql`motivo` : sql`${o.motivo === 'outra_foto' ? 'outra_foto' : 'descartado'}::text`;
      await tx.execute(sql`
        update mister_documento set situacao = ${o.situacao === 'descartada' ? 'recusado' : 'desfeito'}, respondido_em = coalesce(respondido_em, now()), atualizado_em = clock_timestamp(),
                                    motivo = ${motivo}
         where id = (select documento_id from conta_pagar where id = ${contaId}::uuid and tenant_id = ${tenantId}::uuid)
           and tenant_id = ${tenantId}::uuid and tipo in ('boleto', 'conta') and situacao in ('confirmar', 'falta', 'lancado')`);
      await anotar(tx, contaId, quem, o.situacao, { motivo: o.motivo });
    };
    if (vista.tituloId && vista.tituloStatus !== 'cancelado') {
      let agora = vista;
      await repetirNoImpasse(() => this.financeiro.cancelar(tenantId, quem.colaboradorId, quem.categoria, vista.tituloId as string, null, {
        conferida: true,
        aoTravar: async (tx) => {
          agora = await this.travar(tx, tenantId, vista);
          o.podeAgora(agora);
          if (agora.temBaixa) throw conflito('Esta conta já tem uma baixa. Desfaça a baixa antes.', 'TEM_BAIXA');
        },
        antesDeConfirmar: (tx) => gravar(tx, agora),
      }));
    } else {
      await this.emTransacao(async (tx) => {
        const agora = await this.travar(tx, tenantId, vista);
        o.podeAgora(agora);
        await gravar(tx, agora);
      });
    }
    await this.auditar(quem, o.situacao, { contaId, lojaId: vista.lojaId }, { motivo: o.motivo });
  }

  // ── a baixa, com a prova ──────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Registra no livro o pagamento que a pessoa já fez, com a prova na MESMA transação: o pagamento achado no extrato, o PIN de
   * aprovação ou o cupom. Sem prova não há baixa. A repetição da mesma chave devolve a primeira.
   */
  async darBaixa(quem: QuemFaz, vista: ContaAgora, o: Baixa): Promise<{ quitado: boolean; repetido: boolean }> {
    const { tenantId } = quem;
    const tituloId = vista.tituloId as string;
    const idDaBaixa = uuidDeChave('baixa-titulo', tenantId, tituloId, o.chave);
    let agora = vista;
    let contaId = '';
    try {
      const r: any = await repetirNoImpasse(() => this.financeiro.pagar(
        tenantId, quem.colaboradorId, quem.categoria, tituloId,
        { chave: o.chave, data: o.pagoEm, ...(o.forma ? { forma: o.forma } : {}), ...(o.valorCentavos != null ? { valor: o.valorCentavos / 100 } : {}) } as any,
        null,
        {
          conferida: true,
          aoTravar: async (tx) => {
            contaId = '';
            // A mesma baixa outra vez: quem responde é o `pagar`, com o que ficou gravado.
            if (linhas(await tx.execute(sql`select 1 from lancamento_caixa where id = ${idDaBaixa}::uuid and tenant_id = ${tenantId}::uuid`)).length) return;
            agora = await this.travar(tx, tenantId, vista);
            o.podeAgora(agora);
          },
          antesDeConfirmar: async (tx, feito) => {
            contaId = agora.contaId ?? (await this.adotar(tx, tenantId, agora));
            await this.provar(tx, quem, contaId, tituloId, feito.lancamentoId as string, feito.centavos, o);
            await anotar(tx, contaId, quem, `baixa_${o.prova}`, {
              valorCentavos: feito.centavos, dia: o.pagoEm, ...(feito.quitado ? {} : { parcial: true }), ...(o.comprovanteRef ? { comFoto: true } : {}),
            });
          },
        },
      ));
      if (contaId) await this.auditar(quem, `baixa_${o.prova}`, { contaId, lojaId: vista.lojaId }, { titulo: tituloId, dia: o.pagoEm, comFoto: !!o.comprovanteRef, ...(o.linha ? { linha: o.linha.id } : {}) });
      return { quitado: !!r.quitado, repetido: !contaId };
    } catch (e) {
      if (repetiuChave(e, 'uq_conta_pagar_baixa_extrato')) throw conflito('Esta linha do extrato já fechou outra conta.', 'LINHA_JA_USADA');
      throw e;
    }
  }

  private async provar(tx: Executor, quem: QuemFaz, contaId: string, tituloId: string, lancamentoId: string, centavos: number, o: Baixa): Promise<void> {
    const l = o.linha ?? null;
    const prova = sql`prova = ${o.prova}, lancamento_id = ${lancamentoId}::uuid, valor_centavos = ${centavos}::bigint, pago_em = ${o.pagoEm}::date, comprovante_ref = ${o.comprovanteRef ?? null},
                      feita_por = ${quem.colaboradorId}::uuid, feita_por_nome = ${nomeDe(quem)}, feita_em = clock_timestamp(), banco_lancamento_id = ${l?.id ?? null}::uuid,
                      extrato_descricao = ${l?.descricao ?? null}, extrato_data = ${l?.data ?? null}::date, extrato_valor_centavos = ${l?.centavos ?? null}::bigint,
                      extrato_achado_em = ${l ? AGORA : NULO}`;
    // "Já paguei" estava esperando esta prova.
    const [esperava] = linhas(
      await tx.execute(sql`
        update conta_pagar_baixa set situacao = 'feita', conta_id = ${contaId}::uuid, ${prova}, updated_at = clock_timestamp()
         where titulo_id = ${tituloId}::uuid and tenant_id = ${quem.tenantId}::uuid and situacao = 'esperando' returning id`),
    );
    if (!esperava)
      await tx.execute(sql`
        insert into conta_pagar_baixa (tenant_id, conta_id, titulo_id, situacao, prova, lancamento_id, valor_centavos, pago_em, comprovante_ref, feita_por, feita_por_nome, feita_em,
                                       banco_lancamento_id, extrato_descricao, extrato_data, extrato_valor_centavos, extrato_achado_em)
        values (${quem.tenantId}::uuid, ${contaId}::uuid, ${tituloId}::uuid, 'feita', ${o.prova}, ${lancamentoId}::uuid, ${centavos}::bigint, ${o.pagoEm}::date, ${o.comprovanteRef ?? null},
                ${quem.colaboradorId}::uuid, ${nomeDe(quem)}, clock_timestamp(), ${l?.id ?? null}::uuid, ${l?.descricao ?? null}, ${l?.data ?? null}::date, ${l?.centavos ?? null}::bigint, ${l ? AGORA : NULO})`);
    await this.mudar(tx, quem.tenantId, contaId, {});
  }

  /** A última baixa que ainda vale é desfeita (o estorno de sempre), e a prova dela junto. A conta volta a dever. */
  async desfazerBaixa(quem: QuemFaz, vista: ContaAgora, podeAgora: PodeAgora): Promise<void> {
    const { tenantId } = quem;
    const [ultima] = linhas(
      await this.db.execute(sql`
        select l.id::text as id from lancamento_caixa l
         where l.tenant_id = ${tenantId}::uuid and l.titulo_id = ${vista.tituloId}::uuid and l.tipo = 'saida' and l.estorno_de is null
           and not exists (select 1 from lancamento_caixa e where e.tenant_id = l.tenant_id and e.estorno_de = l.id)
         order by l.created_at desc, l.id desc limit 1`),
    );
    if (!ultima) throw conflito(TEXTOS_DAS_CONTAS.mudou, 'CONTA_MUDOU', { situacao: vista.base });
    let agora = vista;
    let contaId = '';
    let centavos = 0;
    await repetirNoImpasse(() => this.financeiro.estornar(tenantId, quem.colaboradorId, quem.categoria, vista.tituloId as string, null, {
      conferida: true,
      chave: `desfaz-${ultima.id}`,
      lancamentoId: ultima.id,
      aoTravar: async (tx) => {
        contaId = '';
        agora = await this.travar(tx, tenantId, vista);
        podeAgora(agora);
      },
      antesDeConfirmar: async (tx, feito) => {
        centavos = feito.centavos;
        contaId = agora.contaId ?? (await this.adotar(tx, tenantId, agora));
        await tx.execute(sql`
          update conta_pagar_baixa set situacao = 'desfeita', desfeita_por = ${quem.colaboradorId}::uuid, desfeita_por_nome = ${nomeDe(quem)}, desfeita_em = clock_timestamp(), updated_at = clock_timestamp()
           where lancamento_id = ${feito.lancamentoId}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'feita'`);
        await this.mudar(tx, quem.tenantId, contaId, {});
        await anotar(tx, contaId, quem, 'desfez_baixa', { valorCentavos: feito.centavos });
      },
    }));
    if (contaId) await this.auditar(quem, 'desfez_baixa', { contaId, lojaId: vista.lojaId }, { titulo: vista.tituloId, valor: centavos / 100 });
  }

  /** "Já paguei": a conta para de avisar e fica esperando a prova. Nada entra no livro. `false` = já estava esperando. */
  async jaPaguei(quem: QuemFaz, vista: ContaAgora, onde: 'tela' | 'conversa', podeAgora: PodeAgora): Promise<boolean> {
    const { tenantId } = quem;
    return this.emTransacao(async (tx, depois) => {
      const agora = await this.travar(tx, tenantId, vista);
      if (agora.base === 'esperando') return false;
      podeAgora(agora);
      const contaId = agora.contaId ?? (await this.adotar(tx, tenantId, agora));
      await tx.execute(sql`
        insert into conta_pagar_baixa (tenant_id, conta_id, titulo_id, situacao, ja_paguei_por, ja_paguei_por_nome, ja_paguei_em, ja_paguei_onde)
        values (${tenantId}::uuid, ${contaId}::uuid, ${agora.tituloId}::uuid, 'esperando', ${quem.colaboradorId}::uuid, ${nomeDe(quem)}, clock_timestamp(), ${onde})
        on conflict do nothing`);
      await this.mudar(tx, quem.tenantId, contaId, {});
      await anotar(tx, contaId, quem, 'ja_paguei', { onde });
      depois(() => this.auditar(quem, 'ja_paguei', { contaId, lojaId: agora.lojaId }, { titulo: agora.tituloId, onde }));
      return true;
    });
  }

  /** O "Já paguei" foi engano: a conta volta a avisar. */
  async desfazerJaPaguei(quem: QuemFaz, vista: ContaAgora, podeAgora: PodeAgora): Promise<void> {
    const { tenantId } = quem;
    await this.emTransacao(async (tx, depois) => {
      const agora = await this.travar(tx, tenantId, vista);
      podeAgora(agora);
      const contaId = agora.contaId as string;
      await tx.execute(sql`
        update conta_pagar_baixa set situacao = 'desfeita', desfeita_por = ${quem.colaboradorId}::uuid, desfeita_por_nome = ${nomeDe(quem)}, desfeita_em = clock_timestamp(), updated_at = clock_timestamp()
         where titulo_id = ${agora.tituloId}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'esperando'`);
      await this.mudar(tx, quem.tenantId, contaId, {});
      await anotar(tx, contaId, quem, 'desfez_ja_paguei');
      depois(() => this.auditar(quem, 'desfez_ja_paguei', { contaId, lojaId: agora.lojaId }, { titulo: agora.tituloId }));
    });
  }
}

/** O título que nasce sem o PIN por ter outra origem conferida: a mercadoria que alguém recebeu, a nota que o Mister lançou e a conta que se repete. */
const NASCEU_DE: Record<string, AcaoDaConta | undefined> = { recebimento: 'lancada_do_recebimento', compra: 'lancada_do_recebimento', mister: 'lancada_do_recebimento', recorrencia: 'repetiu' };

/** De onde o título diz que veio, para as outras telas do Financeiro. */
const ORIGEM_NO_TITULO: Partial<Record<ContaAgora['origem'], string>> = { foto: 'mister', mensagem: 'mister', recebimento: 'recebimento', compra: 'compra' };
