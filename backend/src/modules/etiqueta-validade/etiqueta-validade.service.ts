import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import {
  etiquetaTemplate,
  etiquetaValidade,
  produto,
  fichaTecnica,
  itemEstoque,
  lote,
  empresa,
  cardapioConfig,
  impressaoJob,
  equipamento,
  desperdicio,
  colaborador,
  fornecedor,
  unidade,
} from '../../db/schema';
import { condUnidade, condUnidadeOuRede } from '../../common/filtro-unidade';
import { saldoLoteSql } from '../../common/lotes';
import { uuidDeChave } from '../../common/id-deterministico';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { gravarOuEncaminharImpressao } from '../../common/impressao-destino';
import { FUSO_OPERACAO, dataNoFusoDaLoja, hojeISO, horaNoFuso } from '../../common/data';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { candidatosCodigoLido, escolherPorCodigoLido } from './codigo-lido';
import {
  CAMPOS_PADRAO,
  MODELOS_ETIQUETA,
  montarConteudoEtiqueta,
  nomeCurto,
  type DadosEtiqueta,
} from './etiqueta-conteudo';

/* eslint-disable @typescript-eslint/no-explicit-any */
// QUINTA cópia de `hojeISO` em UTC, achada depois do conserto das outras quatro:
// esta escapou da guarda de deriva porque é arrow function e o teste procurava
// `function hojeISO`. A guarda foi ampliada junto com este conserto.
//
// O efeito aqui é direto: a validade da etiqueta nasce de `fabricacao`, que cai em
// `hojeISO()` quando não vem no corpo. Às 21h em São Paulo o UTC já é o dia seguinte,
// então a etiqueta impressa à noite dizia vencer um dia DEPOIS do certo — num controle
// que existe exatamente para não usar alimento fora do prazo (RDC 216).
const addDias = (iso: string, d: number) => {
  // Meio-dia UTC + aritmética em UTC: o cálculo não depende do fuso do servidor.
  // Antes montava `iso + 'T00:00:00'` (hora LOCAL) e lia de volta com toISOString()
  // (UTC) — acertava por coincidência no Brasil e na nuvem, e erraria um dia em
  // qualquer servidor a leste de Greenwich.
  const dt = new Date(`${iso}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + d);
  return dt.toISOString().slice(0, 10);
};

/**
 * Validade da etiqueta que já nasce ABERTA ("Usado") de um lote ou insumo (EST-F-03 da revisão de 25/11/2026): a MENOR
 * entre a validade do lote/insumo e hoje + os dias depois de aberto do insumo — a mesma regra de `abrir()`. Antes copiava
 * a validade de fechado: o lote que vence 01/12, aberto em 24/11 com 2 dias de aberto, saía com 01/12 em vez de 26/11.
 * Sem os dias de aberto cadastrados, fica a validade original.
 */
export function validadeJaAberta(validadeOriginal: string, diasAberto: number | null | undefined, hoje: string = hojeISO()): string {
  if (diasAberto == null || !Number.isFinite(Number(diasAberto))) return validadeOriginal;
  const aberta = addDias(hoje, Number(diasAberto));
  return aberta < validadeOriginal ? aberta : validadeOriginal;
}

/**
 * Validade da etiqueta de PRODUTO ou FICHA que já nasce aberta ("Usado") — EST-R1-54 da auditoria do Estoque (2º PDF da rodada 1):
 * a MENOR entre hoje + os dias depois de aberto e a validade de FECHADO contada da fabricação — a mesma régua de `abrir()`, que
 * nunca deixa a etiqueta aberta passar da fechada. Antes era só hoje + os dias de aberto: o pote fabricado em 30/11 (5 dias fechado,
 * 3 aberto), etiquetado em 04/12 direto como "Usado", saía vencendo em 07/12 — gerado fechado e aberto no mesmo dia, 05/12. Sem os
 * dias de fechado cadastrados, fica a regra de antes (hoje + os dias de aberto).
 */
export function validadeDoUsado(fabricacao: string, diasFechado: number | null | undefined, diasAberto: number, hoje: string): string {
  if (diasFechado == null || !Number.isFinite(Number(diasFechado))) return addDias(hoje, diasAberto);
  return validadeJaAberta(addDias(fabricacao, Number(diasFechado)), diasAberto, hoje);
}

/** Um dia AAAA-MM-DD que existe no calendário (a fabricação que a gaveta manda); outra coisa é recusada antes de qualquer conta. */
const ehDia = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && addDias(s, 0) === s;

// ── A FONTE VIVA da etiqueta (EST-R1-56 da auditoria do Estoque, 2º PDF da rodada 1 — V74, V117, V162) ────────────────────────────
// A lista da gaveta (`fontes()`) e a geração (`criar()`, DENTRO da transação, com a fonte travada — `exigirFonteViva`) usam a MESMA
// régua: antes a lista tirava o produto excluído e a geração aceitava o id dele — a gaveta aberta antes da exclusão gravava uma
// etiqueta com o nome do produto removido. O que não entra aqui (a validade ou os dias cadastrados, o saldo do lote) a geração
// confere com o motivo próprio ("Cadastre a validade…", "Este lote já acabou…").
export const produtoVivo = () => and(eq(produto.controlaValidade, true), isNull(produto.deletedAt));
export const fichaViva = () => and(eq(fichaTecnica.ativo, true), isNull(fichaTecnica.deletedAt));
/** O insumo vivo desta loja ou da rede (EST-R1-31, V4). */
const insumoVivo = (loja: string | null) => and(isNull(itemEstoque.deletedAt), condUnidadeOuRede(itemEstoque.unidadeId, loja));
/** O lote vivo (com o `innerJoin` do insumo): não excluído nem esgotado, com validade, o insumo dele vivo, e os dois da loja. */
const loteVivo = (loja: string | null) =>
  and(isNull(lote.deletedAt), eq(lote.esgotado, false), isNotNull(lote.validade), insumoVivo(loja), condUnidadeOuRede(lote.unidadeId, loja));
/** A régua como coluna booleana da leitura travada (`and` sem condição = sempre vale). */
const vale = (cond: ReturnType<typeof and>) => (cond ? sql<boolean>`coalesce((${cond}), false)` : sql<boolean>`true`);

/** A recusa da fonte que deixou de valer depois que a gaveta leu a lista: 409 com o motivo, e a tela relê as fontes. */
function fonteIndisponivel(fonte: 'produto' | 'ficha' | 'item' | 'lote', id: string, motivo: string, oQue: string): ConflictException {
  return new ConflictException({
    statusCode: 409,
    code: 'FONTE_INDISPONIVEL',
    message: `${oQue} — não dá mais para gerar etiqueta. Escolha de novo na lista atualizada.`,
    details: { fonte, id, motivo },
  });
}

/**
 * O FUSO da etiqueta (EST-R1-09 da auditoria do Estoque, rodada 3): o da loja dela (`unidade.timezone`); sem loja, o das lojas da
 * empresa quando todas têm o mesmo; senão `null` (a contingência do projeto, o fuso da operação). Às 23h15 de 27/11 em Manaus o
 * fuso de São Paulo já está em 28/11 — a etiqueta de 2 dias saía fabricada em 28/11 e vencendo em 30/11 (o certo: 27/11 e 29/11).
 */
export async function fusoDaEtiqueta(exec: any, tenantId: string, unidadeId: string | null): Promise<string | null> {
  const r: any = unidadeId
    ? await exec.execute(sql`select timezone from unidade where id = ${unidadeId} and tenant_id = ${tenantId}`)
    : await exec.execute(sql`select distinct timezone from unidade where tenant_id = ${tenantId} and deleted_at is null`);
  const fusos = (r.rows ?? r).map((x: any) => x.timezone).filter(Boolean);
  return fusos.length === 1 ? String(fusos[0]) : null;
}
const hojeNoFuso = (fuso: string | null, agora: Date = new Date()) => dataNoFusoDaLoja(agora, fuso);
const horaNoFusoDaEtiqueta = (d: Date, fuso: string | null) => {
  if (!fuso) return horaNoFuso(d);
  try {
    return d.toLocaleTimeString('en-GB', { timeZone: fuso, hour12: false }).slice(0, 5);
  } catch {
    return horaNoFuso(d);
  }
};

/** A chave de uma tentativa do cliente (gaveta, leitura): o formato que o servidor aceita; fora dele, sem chave. */
const chaveDoCliente = (c: unknown): string | null => (typeof c === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(c) ? c : null);

/** Dias de `hoje` até a validade (negativo = venceu), pelo meio-dia UTC: nenhum fuso do servidor vira o dia. */
const diasAteAValidade = (validade: unknown, hoje: string) =>
  Math.round((Date.parse(`${String(validade).slice(0, 10)}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 86_400_000);

/**
 * A janela em que a MESMA pessoa lendo de novo o pote que ela acabou de abrir CONFIRMA o aberto, em vez de baixar (EST-R3-04 da
 * auditoria do Estoque, rodada 4): a resposta da 1ª leitura se perdia, a página recarregava e o leitor mandava o código com outra
 * chave — o pote aberto virava consumido. A tela guarda a tentativa (`leitura-da-etiqueta.ts`); esta é a proteção do servidor
 * para o que a tela não alcança (outro aparelho, a sessão perdida). O erro possível vai para o lado seguro: quem abriu e usou
 * tudo em menos de 2 min baixa pelo botão "Baixar (usei)".
 */
export const JANELA_DA_ABERTURA_MS = 2 * 60_000;

/** As situações da lista das vivas (EST-R4-06) — as mesmas fichas da tela, com a mesma regra dos dias. */
const FILTROS_DA_LISTA = ['vencidas', 'vencem_ate_amanha', 'em_uso', 'fechadas'] as const;
/** O que liga o modo por página da lista (EST-R4-06): busca, situação, quantas e onde começa (o `proximo` da anterior). */
export type OpcoesDaLista = { busca?: unknown; filtro?: unknown; limite?: unknown; apos?: unknown };
export type PaginaDaLista = {
  etiquetas: any[];
  total: number;
  filtrados: number;
  contagens: { todas: number; vencidas: number; vencemAteAmanha: number; emUso: number; fechadas: number };
  proximo: string | null;
};
const ACENTOS = 'áàâãäéèêëíìîïóòôõöúùûüçñ';
const SEM_ACENTOS = 'aaaaaeeeeiiiiooooouuuucn';
const semAcentoNaBusca = (s: unknown) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const paraLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

@Injectable()
export class EtiquetaValidadeService {
  private readonly log = new Logger(EtiquetaValidadeService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly events: EventEmitter2,
    private readonly desperdicios: DesperdicioService,
  ) {}

  // Estados em que a etiqueta ainda representa algo NA PRATELEIRA. `baixado`
  // (consumido), `vencido` (já virou perda) e `substituida` são terminais: agir sobre
  // eles gerava perda de algo já consumido, ou uma segunda perda do mesmo pote.
  private static readonly VIVA = ['fechado', 'em_uso'];

  // Carrega COM TRAVA de linha e roda `fn` no mesmo commit. Ler o status e agir em
  // cima dele sem trava deixava dois cliques em "virou perda" gerarem dois desperdícios.
  private async comTrava<T>(
    tenantId: string,
    id: string,
    fn: (tx: any, e: any) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      const [e] = await tx
        .select()
        .from(etiquetaValidade)
        .where(
          and(
            eq(etiquetaValidade.id, id),
            eq(etiquetaValidade.tenantId, tenantId),
            isNull(etiquetaValidade.deletedAt),
          ),
        )
        .for('update');
      if (!e) throw new NotFoundException('Etiqueta não encontrada.');
      return fn(tx, e);
    });
  }

  private exigirViva(e: any, acao: string) {
    if (!EtiquetaValidadeService.VIVA.includes(e.status))
      throw new BadRequestException(
        `Não dá para ${acao}: esta etiqueta já está "${e.status}".`,
      );
  }

  // ===== Template =====
  async getTemplate(tenantId: string) {
    const [t] = await this.db
      .select()
      .from(etiquetaTemplate)
      .where(and(eq(etiquetaTemplate.tenantId, tenantId), eq(etiquetaTemplate.padrao, true)))
      .limit(1);
    if (t) return t;
    // Sem template salvo: devolve um padrão (não persiste até salvar).
    return {
      id: null,
      nome: 'Padrão',
      campos: CAMPOS_PADRAO,
      tamanho: '40x40',
      codigoTipo: 'code128',
      modelo: 'classico',
      padrao: true,
    };
  }

  async salvarTemplate(tenantId: string, dto: any) {
    const campos = Array.isArray(dto?.campos) && dto.campos.length ? dto.campos : CAMPOS_PADRAO;
    // Tamanho LxA em mm: aceita qualquer valor são (10–200mm) — presets ou personalizado.
    const tRaw = String(dto?.tamanho ?? '').trim().toLowerCase().replace(/\s/g, '');
    const mT = tRaw.match(/^(\d{1,3})x(\d{1,3})$/);
    const tamanho =
      mT && +mT[1] >= 10 && +mT[1] <= 200 && +mT[2] >= 10 && +mT[2] <= 200
        ? `${+mT[1]}x${+mT[2]}`
        : '40x40';
    const codigoTipo = ['nenhum', 'ean13', 'code128', 'qr'].includes(dto?.codigoTipo) ? dto.codigoTipo : 'code128';
    // Modelo do desenho (mig 306). Valor desconhecido é recusado; AUSENTE mantém o que
    // está salvo — tela antiga (ou outra integração) que salva sem o campo não pode
    // devolver a loja ao clássico sem ninguém pedir.
    if (dto?.modelo != null && !MODELOS_ETIQUETA.includes(dto.modelo))
      throw new BadRequestException('Modelo de etiqueta inválido. Use "classico" ou "moderno".');
    const [existente] = await this.db
      .select({ id: etiquetaTemplate.id, modelo: etiquetaTemplate.modelo })
      .from(etiquetaTemplate)
      .where(and(eq(etiquetaTemplate.tenantId, tenantId), eq(etiquetaTemplate.padrao, true)))
      .limit(1);
    const modelo: string = dto?.modelo ?? existente?.modelo ?? 'classico';
    if (existente) {
      const [row] = await this.db
        .update(etiquetaTemplate)
        .set({ nome: dto?.nome ?? 'Padrão', campos, tamanho, codigoTipo, modelo, updatedAt: new Date() })
        .where(eq(etiquetaTemplate.id, existente.id))
        .returning();
      return row;
    }
    const [row] = await this.db
      .insert(etiquetaTemplate)
      .values({ tenantId, nome: dto?.nome ?? 'Padrão', campos, tamanho, codigoTipo, modelo, padrao: true })
      .returning();
    return row;
  }

  // ===== Fontes (produtos com validade + fichas) =====
  async fontes(tenantId: string, atual: string | null = null) {
    const prods = await this.db
      .select({
        id: produto.id, nome: produto.nome, unidade: produto.unidadeMedida,
        fechado: produto.validadeFechadoDias, aberto: produto.validadeAbertoDias,
      })
      .from(produto)
      .where(and(eq(produto.tenantId, tenantId), produtoVivo())) // a régua da geração (EST-R1-56)
      .orderBy(produto.nome);
    const fichas = await this.db
      .select({
        id: fichaTecnica.id, nome: fichaTecnica.nome, unidade: fichaTecnica.rendimentoUnidade,
        fechado: fichaTecnica.validadeDias, aberto: fichaTecnica.validadeAbertoDias,
      })
      .from(fichaTecnica)
      .where(and(eq(fichaTecnica.tenantId, tenantId), fichaViva()))
      .orderBy(fichaTecnica.nome);
    // Insumos (item_estoque) com validade cadastrada — a validade é uma DATA
    // absoluta (não dias fechado/aberto), então entram como fonte direta.
    // Só o insumo DESTA loja ou o da rede (EST-R1-31, V4): o insumo exclusivo da loja B não é fonte da etiqueta da loja A.
    const itens = await this.db
      .select({
        id: itemEstoque.id, nome: itemEstoque.nome,
        unidade: itemEstoque.unidadeMedida, validade: itemEstoque.validade,
      })
      .from(itemEstoque)
      .where(
        and(
          eq(itemEstoque.tenantId, tenantId),
          isNotNull(itemEstoque.validade),
          insumoVivo(atual),
        ),
      )
      .orderBy(itemEstoque.nome);
    // LOTES (mig 246) — a fonte que faltava. Etiquetar um insumo comprado exigia
    // `item_estoque.validade`, uma data FIXA no cadastro; mas cada compra do mesmo
    // insumo chega com uma validade diferente, então essa data nunca serviria. O lote
    // carrega a validade daquela entrega, e a etiqueta que sai dele guarda o vínculo:
    // é o que faz um recall alcançar até o que já foi ABERTO.
    // A QUANTIDADE é o saldo de agora (o que entrou menos o consumido — `saldoLoteSql`, a mesma conta do estoque), não a
    // da entrada, e o lote zerado sai da lista (EST-R2-09 da auditoria do Estoque, 29/11/2026): depois de uma perda dos
    // 3 kg restantes o lote continuava aqui com "3 kg" e a geração aceitava uma etiqueta nova ligada a ele.
    const saldoDoLote = saldoLoteSql('lote');
    const lotesAtivos = await this.db
      .select({
        id: lote.id,
        itemId: lote.itemId,
        nome: itemEstoque.nome,
        unidade: itemEstoque.unidadeMedida,
        validade: lote.validade,
        codigo: lote.codigo,
        quantidade: sql<string>`${saldoDoLote}`,
      })
      .from(lote)
      .innerJoin(itemEstoque, eq(itemEstoque.id, lote.itemId))
      .where(
        and(
          eq(lote.tenantId, tenantId),
          // `loteVivo`: não excluído nem esgotado; com validade (sem ela não há etiqueta de validade — a coluna é NOT NULL); o
          // insumo dele vivo (EST-R1-56: o lote de um insumo excluído saía na lista com o nome do insumo removido); e A LOJA DO
          // LOTE (EST-R1-31 da auditoria do Estoque, prompt único — V4): o insumo de rede tem lotes em cada loja, e a gaveta da
          // loja A oferecia o lote da loja B (outra entrega, outra validade) — a etiqueta da A saía com 5 dias a mais. Vale a
          // mesma régua da baixa (`consumirLotes`) e da aba Validades: o lote desta loja ou o lote sem loja (o antigo, de antes
          // da mig 246, que serve às duas). Sem loja escolhida (presidente na rede), todos.
          loteVivo(atual),
          sql`${saldoDoLote} > 0`,
        ),
      )
      .orderBy(lote.validade);

    // O fuso e o dia de hoje DA LOJA (EST-R1-09, rodada 4): a gaveta abre com a data de fabricação da loja — às 23h30 de 31/12 em
    // Manaus ela abria com 01/01 (o dia de São Paulo, `hojeIso` da tela) e a etiqueta saía um dia adiantada.
    const fuso = await fusoDaEtiqueta(this.db, tenantId, atual);
    return {
      fuso: fuso ?? FUSO_OPERACAO,
      hoje: hojeNoFuso(fuso),
      produtos: prods.map((p) => ({ tipo: 'produto', ...p })),
      fichas: fichas
        .filter((f) => f.fechado != null || f.aberto != null)
        .map((f) => ({ tipo: 'ficha', ...f })),
      itens: itens.map((i) => ({ tipo: 'item', ...i })),
      lotes: lotesAtivos.map((l) => ({ tipo: 'lote', ...l })),
    };
  }

  // ===== Criar etiqueta(s) + imprimir =====
  async criar(
    tenantId: string,
    atorId: string | null,
    dto: {
      produtoId?: string;
      fichaId?: string;
      itemId?: string; // insumo (item_estoque) — validade absoluta
      loteId?: string; // lote da compra (mig 246) — validade DAQUELA entrega
      tipoUso?: 'novo' | 'usado';
      quantidade?: number;
      fabricacao?: string;
      compra?: string;
      impressoraId?: string;
      unidadeId?: string;
      /** A intenção (uma por gaveta "Gerar e imprimir" — EST-R2-11): o reenvio devolve o conjunto já gerado. */
      chave?: string;
    },
    atual: string | null = null,
  ) {
    if (!dto.produtoId && !dto.fichaId && !dto.itemId && !dto.loteId)
      throw new BadRequestException('Escolha um produto, ficha, insumo ou lote.');
    const usado = dto.tipoUso === 'usado';
    // "Hoje" no fuso da LOJA da etiqueta (EST-R1-09): a fabricação, o "usado a partir de hoje" e a hora impressa.
    const lojaDaEtiqueta = atual ?? dto.unidadeId ?? null;
    const fuso = await fusoDaEtiqueta(this.db, tenantId, lojaDaEtiqueta);
    const hoje = hojeNoFuso(fuso);
    // A fabricação que a pessoa ESCOLHEU (a gaveta só manda a escolhida — EST-R1-55); sem ela, o dia da loja AGORA, na hora de gravar.
    // Data que não existe (30/02, texto) → 400 antes de qualquer conta: antes virava 500 (no cálculo da validade ou na gravação).
    if (dto.fabricacao != null && dto.fabricacao !== '' && !ehDia(dto.fabricacao))
      throw new BadRequestException('Data de fabricação inválida: use uma data do calendário (AAAA-MM-DD).');
    const fabricacao = dto.fabricacao || hoje;
    const qtd = Math.max(1, Math.min(50, Number(dto.quantidade) || 1));

    // A FONTE (nome, unidade e validade) é lida DENTRO da transação, DEPOIS da vez da chave (EST-R1-96 da auditoria do Estoque,
    // rodada 1 de 06/12/2026 — `fonteDaGeracao`): antes era lida aqui, antes de tudo, e o reenvio de uma geração que já tinha dado
    // certo dependia da situação de AGORA da fonte — o prazo apagado do cadastro depois da emissão dava 400 ao reenvio idêntico.
    const template = await this.getTemplate(tenantId);
    const nomeLoja = await this.nomeDaLojaNaEtiqueta(tenantId, atual);
    // O lote PEDIDO (o código e o fornecedor que a etiqueta mostra): o de outra loja nem chega a gravar — a fonte recusa com 404.
    const extras = await this.extrasDaEtiqueta(tenantId, {
      atorId, loteId: dto.loteId ?? null, fabricacao, criadaEm: new Date(), fuso,
    });
    // A impressora que recebe, decidida ANTES (EST-R2-18): sem ela a etiqueta fica só no sistema — nasce SEM "impressa em" e
    // a resposta diz que nenhuma via entrou na fila. Antes nascia "impressa" e a tela dizia "enviada à impressão".
    const equipamentoId = await this.impressoraDaEtiqueta(tenantId, atual, dto.impressoraId);
    // O CONJUNTO numa transação só (EST-R2-11 da auditoria do Estoque, 29/11/2026): antes cada etiqueta era gravada sozinha
    // e a falha na 2ª deixava a 1ª ativa, fora do resultado e da auditoria — o operador repetia e ficavam 4 de 3. Agora as
    // etiquetas e as vias entram juntas ou nada entra. Com a chave da intenção (uma por gaveta), cada etiqueta nasce com o
    // id `chave + posição`: o reenvio depois de a resposta se perder devolve o conjunto já gerado, sem gerar nem imprimir de novo.
    const chave = chaveDoCliente(dto.chave);
    const ids = chave ? Array.from({ length: qtd }, (_, i) => uuidDeChave('etiqueta-validade', tenantId, chave, String(i))) : [];
    const { criadas, vias, repetida, descricao, validade } = await this.db.transaction(async (tx) => {
      // A MESMA chave com OUTRO conteúdo (DP-10 da conferência da R2, 30/11/2026): a chave é da gaveta, não do conteúdo — a
      // resposta se perdia, a pessoa trocava o lote ou a quantidade e mandava de novo; a repetição devolvia as etiquetas do lote
      // antigo (ou gerava só as posições a mais) e a tela dizia que deu certo. Agora a repetição confere o que identifica a
      // geração (o produto, o lote, o uso e quantas) e, se mudou, recusa com 409 sem gravar nada.
      // A DATA, A LOJA E A COMPRA também são a intenção (EST-R2-11 da auditoria do Estoque, rodada 4): a gaveta deixa trocar a
      // fabricação — a pessoa mudava de 25/11 para 26/11 e reenviava, e a repetição dizia "sucesso" com 25/11 e a validade 27/11.
      // A fabricação conta quando veio no corpo (a tela manda só a que a pessoa escolheu — EST-R1-55); sem ela, o "hoje" do
      // servidor não é intenção de ninguém: o reenvio depois da meia-noite devolve o conjunto gravado na véspera.
      // TODAS as etiquetas da chave são conferidas, nas posições pedidas (EST-R1-32): só a 1ª era olhada.
      // Pelos DADOS DA GERAÇÃO gravados e o que o PEDIDO traz — nunca pela fonte de agora (EST-R1-96): o insumo que a etiqueta
      // guarda e o pedido não traz (o do lote, o da revenda) não entra na conta, e o `tipo` é o da geração (abrir não o muda mais).
      const dia = (d: unknown) => (d == null || d === '' ? null : String(d).slice(0, 10));
      const daChave = chave ? Array.from({ length: 50 }, (_, i) => uuidDeChave('etiqueta-validade', tenantId, chave, String(i))) : [];
      const lerDaChave = (): Promise<any[]> =>
        tx
          .select()
          .from(etiquetaValidade)
          .where(and(eq(etiquetaValidade.tenantId, tenantId), inArray(etiquetaValidade.id, daChave)))
          .orderBy(asc(etiquetaValidade.codigo));
      const igual = (a: any) =>
        ids.includes(a.id) &&
        (a.produtoId ?? null) === (dto.produtoId ?? null) &&
        (a.fichaId ?? null) === (dto.fichaId ?? null) &&
        (dto.loteId || !dto.itemId || (a.itemId ?? null) === dto.itemId) &&
        (a.loteId ?? null) === (dto.loteId ?? null) &&
        a.tipo === (usado ? 'usado' : 'novo') &&
        (a.unidadeId ?? null) === lojaDaEtiqueta &&
        (!dto.fabricacao || dia(a.fabricacao) === dia(dto.fabricacao)) &&
        dia(a.compra) === dia(dto.compra);
      const conflito = (anteriores: any[]) => {
        const a = anteriores[0];
        return new ConflictException({
          statusCode: 409,
          code: 'ETIQUETAS_JA_GERADAS',
          message: `Estas etiquetas já foram geradas com outros dados: ${anteriores.length} de "${a.descricao}", fabricação ${String(a.fabricacao ?? '').slice(0, 10).split('-').reverse().join('/')} e validade ${String(a.validade).slice(0, 10).split('-').reverse().join('/')}. Feche a gaveta, confira a lista e gere de novo se precisar.`,
          details: { fabricacao: dia(a.fabricacao), validade: dia(a.validade), quantidade: anteriores.length, tipo: a.tipo, descricao: a.descricao },
        });
      };
      // A repetição só é "sucesso" quando o que existe é EXATAMENTE o pedido (V149): as mesmas posições, todas com os mesmos dados.
      const repeticao = (anteriores: any[]) => {
        if (!(anteriores.length === qtd && anteriores.every(igual))) throw conflito(anteriores);
        return { criadas: anteriores, vias: 0, repetida: true, descricao: anteriores[0].descricao, validade: dia(anteriores[0].validade) };
      };
      if (chave) {
        // A VEZ DA CHAVE antes de ler o histórico (EST-R1-32 da auditoria do Estoque do prompt único — V24, V98): duas tentativas com a
        // mesma chave liam o histórico vazio ao mesmo tempo; a 1ª pedia 1 etiqueta de 01/12, a 2ª 2 de 02/12, e as duas davam
        // "sucesso" com uma etiqueta cada, de fabricações diferentes (com as duas pedindo 1, a 2ª recebia "sucesso" com a data da 1ª).
        // Agora a 2ª espera a 1ª terminar (trava da TRANSAÇÃO, some no commit) e lê o que ela gravou: igual → o conjunto; diferente → 409.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`etiqueta-chave:${tenantId}:${chave}`}), 1)`);
        const anteriores = await lerDaChave();
        if (anteriores.length) return repeticao(anteriores);
      }
      // O SALDO DO LOTE dentro da transação, com o lote TRAVADO (EST-R2-09 da auditoria do Estoque, rodada 3): a leitura vinha
      // antes da transação, e a perda dos 3 kg gravada entre as duas deixava nascer a etiqueta fechada de um lote zerado. A perda
      // trava os lotes do insumo (`consumirLotes`, `for update`): quem chega depois espera o outro terminar e lê o saldo que ficou
      // (a soma é uma consulta à parte, depois da trava — em READ COMMITTED cada comando vê o que já foi confirmado). E vem DEPOIS
      // da conferência da chave (EST-R2-11): o reenvio idêntico de um lote que se esgotou depois do 1º sucesso devolve o que foi
      // gravado, em vez de 409.
      // A FONTE de uma geração NOVA, só agora (EST-R1-96): o nome, a unidade e a validade — com os 404/400 de sempre.
      const { descricao, unidadeMedida, validade, itemId: itemIdOk, loteId: loteIdOk, itemFator } = await this.fonteDaGeracao(
        tx, tenantId, dto, lojaDaEtiqueta, usado, fabricacao, hoje,
      );
      // A FONTE AINDA VALE, travada, pela régua da lista (EST-R1-56) — e A LOJA DO LOTE de novo (EST-R1-31): o lote pode ter
      // mudado entre a leitura de cima e esta transação (a exclusão, ou a correção da loja dele chegando pelo sync).
      await this.exigirFonteViva(
        tx,
        tenantId,
        loteIdOk ? { loteId: loteIdOk } : dto.itemId ? { itemId: dto.itemId } : dto.produtoId ? { produtoId: dto.produtoId } : { fichaId: dto.fichaId },
        lojaDaEtiqueta,
      );
      if (loteIdOk) {
        const lido: any = await tx.execute(
          sql`select ${saldoLoteSql('l')} as saldo from lote l where l.id = ${loteIdOk} and l.tenant_id = ${tenantId}`,
        );
        if (!(Number((lido.rows ?? lido)[0]?.saldo) > 0))
          throw new ConflictException({
            statusCode: 409,
            code: 'FONTE_INDISPONIVEL',
            message: 'Este lote já acabou: não há o que etiquetar dele. Atualize a lista.',
            details: { fonte: 'lote', id: loteIdOk, motivo: 'sem_saldo' },
          });
      }
      const codigos = await this.codigosLivres(tx, tenantId, qtd);
      const rows: any[] = await tx
        .insert(etiquetaValidade)
        .values(
          codigos.map((codigo, i) => ({
            ...(chave ? { id: ids[i] } : {}),
            tenantId,
            unidadeId: atual ?? dto.unidadeId ?? null,
            produtoId: dto.produtoId ?? null,
            fichaId: dto.fichaId ?? null,
            itemId: itemIdOk,
            loteId: loteIdOk,
            // A conversão da revenda (EST-R1-80): a perda desta etiqueta baixa o insumo por ela.
            itemFator,
            templateId: (template as any).id ?? null,
            descricao,
            unidadeMedida,
            tipo: usado ? 'usado' : 'novo',
            status: usado ? 'em_uso' : 'fechado',
            fabricacao,
            compra: dto.compra ?? null,
            abertura: usado ? new Date() : null,
            validade,
            codigo,
            impressaEm: equipamentoId ? new Date() : null,
            criadoPorId: atorId,
          })),
        )
        .onConflictDoNothing({ target: etiquetaValidade.id })
        .returning();
      // Alguma posição da chave apareceu DEPOIS da leitura de cima (gravada pelo outro lado do sync, que não passa por esta trava):
      // nada pela metade (EST-R1-32). Todas já existiam → é repetição, conferida como acima (igual → o conjunto, sem imprimir de novo;
      // diferente → 409). Só parte → 409, e a transação desfaz as posições que este envio acabou de gravar.
      if (chave && rows.length !== qtd) {
        const existentes = await lerDaChave();
        if (rows.length) throw conflito(existentes.filter((e) => !rows.some((r) => r.id === e.id)));
        return repeticao(existentes);
      }
      let n = 0;
      if (equipamentoId)
        for (const row of rows) {
          // Conta só a via que entrou de fato na fila (a resposta diz quantas — a tela escolhe o aviso por ela).
          const entrou = await this.enfileirarImpressao(tenantId, atual, equipamentoId, template, {
            loja: nomeLoja,
            descricao, unidadeMedida, tipoUso: usado ? 'EM USO' : 'FECHADO',
            fabricacao, compra: dto.compra ?? null, validade, codigo: row.codigo,
            ...extras,
          }, tx);
          if (entrou) n++;
        }
      return { criadas: rows, vias: n, repetida: false, descricao, validade };
    });
    if (!repetida)
      await this.auditoria.registrar({
        tenantId, atorId: atorId ?? undefined, atorPerfil: 'gestao',
        tipo: 'estoque', acao: 'gerou_etiqueta',
        entidadeTipo: 'etiqueta_validade', entidadeId: criadas[0]?.id,
        detalhe: { descricao, qtd: criadas.length, validade, vias, etiquetas: criadas.map((e: any) => e.id) },
      });
    return { criadas: criadas.length, etiquetas: criadas, vias, semImpressora: !equipamentoId, repetida };
  }

  /**
   * A FONTE de uma geração NOVA (EST-R1-96 da auditoria do Estoque, rodada 1 de 06/12/2026): o nome, a unidade e a validade, lidos
   * DENTRO da transação que grava e DEPOIS da vez da chave (`criar`). Antes eram lidos antes de tudo — o reenvio de uma geração que
   * já tinha dado certo esbarrava na situação de AGORA da fonte (o prazo apagado do cadastro → 400). Produto/ficha usam DIAS
   * (fechado/aberto); o insumo (item_estoque) e o lote têm uma DATA de validade.
   *
   * TRAVADA `for share` (EST-R1-79, a mesma rodada): a leitura que dá o prazo é a que segura a fonte até o commit — a validade que
   * se grava sai do cadastro de AGORA. Antes o prazo era lido sem trava, fora da transação: a loja encurtava o prazo de 10 para 2 dias
   * entre essa leitura e a gravação, e a etiqueta de 06/12 saía vencendo em 16/12 (a geração seguinte, 08/12). Agora a edição que
   * chega junto espera a geração terminar, ou a geração espera a edição e lê o prazo novo. O lote trava só a linha dele (a ordem da
   * baixa é insumo → lote, como em `exigirFonteViva`).
   */
  private async fonteDaGeracao(
    tx: any,
    tenantId: string,
    dto: { produtoId?: string; fichaId?: string; itemId?: string; loteId?: string },
    loja: string | null,
    usado: boolean,
    fabricacao: string,
    hoje: string,
  ): Promise<{
    descricao: string;
    unidadeMedida: string | null;
    validade: string;
    itemId: string | null;
    loteId: string | null;
    itemFator: string | null;
  }> {
    if (dto.loteId) {
      // O lote e o insumo dele têm de servir à LOJA DA ETIQUETA (EST-R1-31, V4): o da loja ou o sem loja. O lote da loja B
      // pedido pela loja A (id na mão, tela antiga, outra aba) é "não encontrado" — a etiqueta não nasce com a validade da B.
      const [lt] = await tx
        .select({
          id: lote.id, itemId: lote.itemId, validade: lote.validade,
          nome: itemEstoque.nome, unidadeMedida: itemEstoque.unidadeMedida, diasAberto: itemEstoque.validadeAbertoDias,
        })
        .from(lote)
        .innerJoin(itemEstoque, eq(itemEstoque.id, lote.itemId))
        .where(
          and(
            eq(lote.id, dto.loteId),
            eq(lote.tenantId, tenantId),
            // O lote EXCLUÍDO não se recusa aqui (EST-R1-56): a recusa, com o motivo, é a de `exigirFonteViva`, logo depois.
            condUnidadeOuRede(lote.unidadeId, loja),
            condUnidadeOuRede(itemEstoque.unidadeId, loja),
          ),
        )
        .for('share', { of: lote });
      if (!lt) throw new NotFoundException('Lote não encontrado nesta loja.');
      if (!lt.validade)
        throw new BadRequestException(
          'Este lote foi recebido com validade indefinida — não há data para a etiqueta.',
        );
      // O saldo de AGORA (EST-R2-09) é conferido em `criar`, com o lote travado.
      // O insumo vai junto: é por ele que `abrir()` recalcula a validade após aberto.
      return {
        descricao: lt.nome,
        unidadeMedida: lt.unidadeMedida,
        validade: validadeJaAberta(String(lt.validade).slice(0, 10), usado ? lt.diasAberto : null, hoje),
        itemId: lt.itemId,
        loteId: lt.id,
        itemFator: null,
      };
    }
    if (dto.itemId) {
      // O insumo desta loja ou o da rede (EST-R1-31): o exclusivo da loja B não dá a validade da etiqueta da loja A.
      const [it] = await tx
        .select()
        .from(itemEstoque)
        .where(and(eq(itemEstoque.id, dto.itemId), eq(itemEstoque.tenantId, tenantId), condUnidadeOuRede(itemEstoque.unidadeId, loja)))
        .for('share');
      if (!it) throw new NotFoundException('Insumo não encontrado nesta loja.');
      if (!it.validade)
        throw new BadRequestException('Cadastre a validade do insumo antes de gerar a etiqueta.');
      return {
        descricao: it.nome,
        unidadeMedida: it.unidadeMedida,
        validade: validadeJaAberta(String(it.validade).slice(0, 10), usado ? it.validadeAbertoDias : null, hoje),
        itemId: dto.itemId,
        loteId: null,
        itemFator: null,
      };
    }
    let descricao: string;
    let unidadeMedida: string | null;
    let diasFechado: number | null = null;
    let diasAberto: number | null = null;
    let revenda: { itemId: string; itemFator: string } | null = null;
    if (dto.produtoId) {
      const [p] = await tx.select().from(produto).where(and(eq(produto.id, dto.produtoId), eq(produto.tenantId, tenantId))).for('share');
      if (!p) throw new NotFoundException('Produto não encontrado.');
      descricao = p.nome;
      unidadeMedida = p.unidadeMedida;
      diasFechado = p.validadeFechadoDias ?? p.validadeDias ?? null;
      diasAberto = p.validadeAbertoDias ?? null;
      revenda = await this.insumoDaRevenda(tx, tenantId, p, loja);
    } else {
      const [f] = await tx
        .select()
        .from(fichaTecnica)
        .where(and(eq(fichaTecnica.id, dto.fichaId as string), eq(fichaTecnica.tenantId, tenantId)))
        .for('share');
      if (!f) throw new NotFoundException('Ficha não encontrada.');
      descricao = f.nome;
      unidadeMedida = f.rendimentoUnidade;
      diasFechado = f.validadeDias ?? null;
      diasAberto = f.validadeAbertoDias ?? null;
    }
    const dias = usado ? diasAberto : diasFechado;
    if (dias == null)
      throw new BadRequestException(
        usado ? 'Cadastre a validade após aberto no produto/ficha.' : 'Cadastre a validade fechado no produto/ficha.',
      );
    // Aberto: nunca depois da validade de fechado contada da fabricação (EST-R1-54 — a régua de `abrir()`).
    const validade = usado ? validadeDoUsado(fabricacao, diasFechado, dias, hoje) : addDias(fabricacao, dias);
    return { descricao, unidadeMedida, validade, itemId: revenda?.itemId ?? null, loteId: null, itemFator: revenda?.itemFator ?? null };
  }

  /**
   * O INSUMO DE REVENDA do produto (EST-R1-80 da auditoria do Estoque, rodada 1 de 06/12/2026): o produto simples, sem ficha,
   * ligado a um insumo (`produto.item_id`, mig 148 — a garrafa de vinho, a lata) e que controla estoque — a MESMA régua da baixa da
   * venda (`acumularProduto`: combo e ficha vêm antes; `controla_estoque` desligado não move o insumo). Com o insumo vivo desta loja
   * ou da rede, a etiqueta guarda o insumo e a conversão daquela hora (`item_fator`: quanto da unidade do estoque sai a cada unidade
   * vendida — o fardo de 12 vendido por unidade é 1/12). Antes a etiqueta do produto nascia sem o insumo e a perda dela não baixava
   * nada: o vinho com 5 garrafas seguia com 5 (pela etiqueta do próprio insumo ia a 4). Sem revenda, `null` (como sempre).
   */
  private async insumoDaRevenda(
    tx: any,
    tenantId: string,
    p: { tipo: string; fichaId: string | null; itemId: string | null; itemFator: string | null; controlaEstoque: boolean },
    loja: string | null,
  ): Promise<{ itemId: string; itemFator: string } | null> {
    if (p.tipo === 'combo' || p.fichaId || !p.itemId || !p.controlaEstoque) return null;
    const [it] = await tx
      .select({ id: itemEstoque.id })
      .from(itemEstoque)
      .where(and(eq(itemEstoque.id, p.itemId), eq(itemEstoque.tenantId, tenantId), insumoVivo(loja)));
    if (!it) return null;
    const fator = Number(p.itemFator);
    return { itemId: it.id, itemFator: String(Number.isFinite(fator) && fator > 0 ? p.itemFator : '1') };
  }

  /**
   * Códigos LIVRES na empresa para `qtd` etiquetas (EST-R3-05 da auditoria do Estoque, rodada 3): duas emissões no mesmo
   * milissegundo com o mesmo sufixo aleatório davam o MESMO código a embalagens de lotes diferentes — o gerador só conferia
   * dentro da própria emissão. Agora, com a empresa travada para os códigos (trava da TRANSAÇÃO; some no commit), o código que já
   * existe na empresa é trocado por outro. Sem índice único de propósito: a etiqueta sincroniza nos dois sentidos (V24, ERR-159) —
   * um índice faria o sync recusar para sempre a etiqueta que a loja e a nuvem gerassem com o mesmo código. Chamar DENTRO da
   * transação que grava.
   */
  private async codigosLivres(tx: any, tenantId: string, qtd: number): Promise<string[]> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`etiqueta-codigo:${tenantId}`}), 0)`);
    const escolhidos = new Set<string>();
    for (let volta = 0; escolhidos.size < qtd; volta++) {
      if (volta > 20) throw new ConflictException('Não consegui gerar códigos livres para as etiquetas. Tente de novo.');
      const candidatos = new Set<string>();
      while (candidatos.size < qtd - escolhidos.size) {
        const c = this.gerarCodigo();
        if (!escolhidos.has(c)) candidatos.add(c);
      }
      const lista = [...candidatos];
      const r: any = await tx.execute(
        sql`select codigo from etiqueta_validade where tenant_id = ${tenantId} and codigo in (${sql.join(lista.map((c) => sql`${c}`), sql`, `)})`,
      );
      const usados = new Set((r.rows ?? r).map((x: any) => String(x.codigo)));
      for (const c of lista) if (!usados.has(c)) escolhidos.add(c);
    }
    return [...escolhidos];
  }

  private gerarCodigo(): string {
    // 12 dígitos: base no tempo + aleatório (identificação/baixa; serve p/ Code128/EAN).
    const base = String(Date.now()).slice(-9);
    const rnd = String(Math.floor(Math.random() * 1000)).padStart(3, '0');
    return base + rnd;
  }

  // ===== Impressão térmica (via='etiqueta') =====
  /** A impressora que recebe a etiqueta: a escolhida, a marcada "Etiqueta" da loja/rede ou a 1ª ativa da loja; `null` = nenhuma. */
  private async impressoraDaEtiqueta(tenantId: string, unidadeId: string | null, impressoraId?: string): Promise<string | null> {
    if (impressoraId) return impressoraId;
    // (1) impressora designada como ETIQUETA (faz_etiqueta) da unidade/rede — mig 179.
    const conds = [
      eq(equipamento.tenantId, tenantId),
      eq(equipamento.tipo, 'impressora'),
      eq(equipamento.fazEtiqueta, true),
      eq(equipamento.ativo, true),
    ];
    if (unidadeId) conds.push(or(eq(equipamento.unidadeId, unidadeId), isNull(equipamento.unidadeId))!);
    const [etiq] = await this.db.select({ id: equipamento.id }).from(equipamento).where(and(...conds)).limit(1);
    if (etiq) return etiq.id;
    // (2) fallback: nenhuma impressora de etiqueta designada → 1ª ativa DA LOJA (ou sem loja)
    // (não perde a impressão; o ideal é marcar uma impressora como "Etiqueta"). Antes era a 1ª
    // da EMPRESA — numa rede com duas lojas a etiqueta ia para a impressora da outra loja.
    const [imp] = await this.db
      .select({ id: equipamento.id })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'impressora'),
          eq(equipamento.ativo, true),
          unidadeId ? or(eq(equipamento.unidadeId, unidadeId), isNull(equipamento.unidadeId)) : undefined,
        ),
      )
      .limit(1);
    return imp?.id ?? null;
  }

  private async enfileirarImpressao(
    tenantId: string,
    unidadeId: string | null,
    impressoraId: string | undefined,
    template: any,
    dados: DadosEtiqueta,
    db: any = this.db,
  ): Promise<boolean> {
    const equipamentoId = await this.impressoraDaEtiqueta(tenantId, unidadeId, impressoraId);
    if (!equipamentoId) return false; // sem impressora cadastrada: etiqueta fica só no sistema
    // Texto da etiqueta (cabeçalho + linhas + código) — ver `etiqueta-conteudo.ts`.
    const conteudo = montarConteudoEtiqueta(template, dados);
    // Loja com servidor local ativo: vai por comando para ele (a fila da nuvem não é lida lá). `db` = a transação de quem chama,
    // quando a via tem de entrar junto com a mudança da etiqueta (IMP-R1-16).
    await gravarOuEncaminharImpressao(db, {
      tenantId, unidadeId: unidadeId ?? null, equipamentoId, via: 'etiqueta', conteudo,
    });
    return true;
  }

  /**
   * Etiquetas AVULSAS, só de texto (a amostra do almoço por quilo): no papel e na impressora das de validade, com o nome da loja em cima.
   * Não entram na lista de etiquetas nem levam código. Saem todas ou nenhuma; `false` = a loja não tem impressora cadastrada.
   */
  async imprimirAvulsas(tenantId: string, unidadeId: string, etiquetas: readonly (readonly string[])[]): Promise<boolean> {
    const equipamentoId = await this.impressoraDaEtiqueta(tenantId, unidadeId);
    if (!equipamentoId) return false;
    const { tamanho } = (await this.getTemplate(tenantId)) as { tamanho?: string | null };
    const loja = await this.nomeDaLojaNaEtiqueta(tenantId, unidadeId);
    await this.db.transaction(async (tx) => {
      for (const linhas of etiquetas)
        await gravarOuEncaminharImpressao(tx, {
          tenantId, unidadeId, equipamentoId, via: 'etiqueta', conteudo: [`@ETIQUETA:${tamanho ?? '40x40'}`, loja, ...linhas].join('\n'),
        });
    });
    return true;
  }

  // O que a etiqueta mostra além do básico: a hora, quem gerou e, quando ela nasce de um
  // lote, o lote e o fornecedor. Falha aqui NUNCA impede a etiqueta de sair: o motivo vai
  // para o log e ela é impressa sem o dado.
  /**
   * A FONTE AINDA VALE na hora de gravar (EST-R1-56 da auditoria do Estoque, 2º PDF da rodada 1 — V74, V117, V162): relida DENTRO
   * da transação, depois da vez da chave, travada `for share` — a exclusão que chega junto espera esta geração terminar, ou esta lê
   * a exclusão já confirmada —, pela MESMA régua da lista (`produtoVivo`, `fichaViva`, `insumoVivo`, `loteVivo`). Não vale → 409
   * `FONTE_INDISPONIVEL` com o motivo (a tela relê as fontes); o insumo ou o lote de outra loja segue "não encontrado" (EST-R1-31).
   * O lote trava só a linha dele (como antes): o insumo do lote é conferido sem trava — a ordem da baixa é insumo → lote.
   */
  private async exigirFonteViva(
    tx: any,
    tenantId: string,
    f: { produtoId?: string; fichaId?: string; itemId?: string; loteId?: string },
    loja: string | null,
  ): Promise<void> {
    if (f.loteId) {
      const [l] = await tx
        .select({
          codigo: lote.codigo,
          nome: itemEstoque.nome,
          excluido: sql<boolean>`${lote.deletedAt} is not null`,
          insumoExcluido: sql<boolean>`${itemEstoque.deletedAt} is not null`,
          esgotado: lote.esgotado,
          vivo: vale(loteVivo(loja)),
        })
        .from(lote)
        .innerJoin(itemEstoque, eq(itemEstoque.id, lote.itemId))
        .where(
          and(
            eq(lote.id, f.loteId),
            eq(lote.tenantId, tenantId),
            condUnidadeOuRede(lote.unidadeId, loja),
            condUnidadeOuRede(itemEstoque.unidadeId, loja),
          ),
        )
        .for('share', { of: lote });
      if (!l) throw new NotFoundException('Lote não encontrado nesta loja.');
      if (l.vivo) return;
      const qual = `O lote${l.codigo ? ` ${l.codigo}` : ''} de "${l.nome}"`;
      if (l.excluido) throw fonteIndisponivel('lote', f.loteId, 'excluido', `${qual} foi excluído`);
      if (l.insumoExcluido) throw fonteIndisponivel('lote', f.loteId, 'insumo_excluido', `O insumo "${l.nome}" deste lote foi excluído`);
      if (l.esgotado) throw fonteIndisponivel('lote', f.loteId, 'esgotado', `${qual} foi dado como esgotado`);
      throw fonteIndisponivel('lote', f.loteId, 'indisponivel', `${qual} não está mais na lista de fontes`);
    }
    if (f.itemId) {
      const [i] = await tx
        .select({ nome: itemEstoque.nome, excluido: sql<boolean>`${itemEstoque.deletedAt} is not null`, vivo: vale(insumoVivo(loja)) })
        .from(itemEstoque)
        .where(and(eq(itemEstoque.id, f.itemId), eq(itemEstoque.tenantId, tenantId), condUnidadeOuRede(itemEstoque.unidadeId, loja)))
        .for('share');
      if (!i) throw new NotFoundException('Insumo não encontrado nesta loja.');
      if (i.vivo) return;
      throw i.excluido
        ? fonteIndisponivel('item', f.itemId, 'excluido', `O insumo "${i.nome}" foi excluído`)
        : fonteIndisponivel('item', f.itemId, 'indisponivel', `O insumo "${i.nome}" não está mais na lista de fontes`);
    }
    if (f.produtoId) {
      const [p] = await tx
        .select({ nome: produto.nome, excluido: sql<boolean>`${produto.deletedAt} is not null`, vivo: vale(produtoVivo()) })
        .from(produto)
        .where(and(eq(produto.id, f.produtoId), eq(produto.tenantId, tenantId)))
        .for('share');
      if (!p) throw new NotFoundException('Produto não encontrado.');
      if (p.vivo) return;
      throw p.excluido
        ? fonteIndisponivel('produto', f.produtoId, 'excluido', `O produto "${p.nome}" foi excluído do cadastro`)
        : fonteIndisponivel('produto', f.produtoId, 'sem_controle_de_validade', `O produto "${p.nome}" não controla mais a validade (desligado no cadastro)`);
    }
    if (f.fichaId) {
      const [ft] = await tx
        .select({ nome: fichaTecnica.nome, excluida: sql<boolean>`${fichaTecnica.deletedAt} is not null`, vivo: vale(fichaViva()) })
        .from(fichaTecnica)
        .where(and(eq(fichaTecnica.id, f.fichaId), eq(fichaTecnica.tenantId, tenantId)))
        .for('share');
      if (!ft) throw new NotFoundException('Ficha não encontrada.');
      if (ft.vivo) return;
      throw ft.excluida
        ? fonteIndisponivel('ficha', f.fichaId, 'excluida', `A ficha "${ft.nome}" foi excluída`)
        : fonteIndisponivel('ficha', f.fichaId, 'desativada', `A ficha "${ft.nome}" foi desativada`);
    }
  }

  private async extrasDaEtiqueta(
    tenantId: string,
    o: { atorId: string | null; loteId: string | null; fabricacao?: string | null; criadaEm: Date; fuso?: string | null },
  ): Promise<Pick<DadosEtiqueta, 'hora' | 'responsavel' | 'lote' | 'fornecedor'>> {
    const extras: Pick<DadosEtiqueta, 'hora' | 'responsavel' | 'lote' | 'fornecedor'> = {};
    // A hora só vale quando a etiqueta nasce NO DIA da manipulação: numa reimpressão de
    // outro dia (ou com a fabricação informada à mão) ela seria a hora de outra coisa. O dia e a hora são os da LOJA (EST-R1-09).
    const fuso = o.fuso ?? null;
    if (o.fabricacao && hojeNoFuso(fuso, o.criadaEm) === String(o.fabricacao).slice(0, 10))
      extras.hora = horaNoFusoDaEtiqueta(o.criadaEm, fuso);
    try {
      if (o.atorId) {
        const [c] = await this.db
          .select({ nome: colaborador.nome })
          .from(colaborador)
          .where(and(eq(colaborador.id, o.atorId), eq(colaborador.tenantId, tenantId)));
        extras.responsavel = nomeCurto(c?.nome) || null;
      }
      if (o.loteId) {
        const [l] = await this.db
          .select({ codigo: lote.codigo, fornecedor: fornecedor.nome })
          .from(lote)
          .leftJoin(fornecedor, and(eq(fornecedor.id, lote.fornecedorId), eq(fornecedor.tenantId, tenantId)))
          .where(and(eq(lote.id, o.loteId), eq(lote.tenantId, tenantId)));
        if (l?.codigo) {
          extras.lote = l.codigo;
          extras.fornecedor = l.fornecedor ?? null;
        }
      }
    } catch (e) {
      this.log.warn(`etiqueta: sem os dados complementares (${(e as Error).message}) — sai sem eles`);
    }
    return extras;
  }

  // ===== Lista + lifecycle =====
  // `soVivas` = só as que ainda estão na prateleira (fechada ou em uso), da que vence primeiro
  // para a que vence por último — é o que a aba Etiquetas mostra e conta. Sem o filtro vêm as
  // 300 mais recentes de QUALQUER situação: numa cozinha que etiqueta muito, a vencida ainda
  // não baixada (a mais antiga, justamente a que pede a perda) ficava fora da lista.
  //
  // O DIA DE CADA ETIQUETA no fuso da LOJA dela (EST-R1-09 da auditoria do Estoque, rodada 4): a conta era pelo dia de São Paulo —
  // às 23h30 de 31/12 em Manaus a etiqueta que vence em 31/12 (ainda no último dia lá) aparecia com −1 dia e "vencida". O "hoje" sai
  // do instante do serviço (V46) no fuso da loja da etiqueta (`unidade.timezone`); sem loja, o das lojas da empresa quando é um só,
  // senão o da operação — a mesma regra de quem gera a etiqueta (`fusoDaEtiqueta`).
  //
  // A LISTA INTEIRA (EST-R4-06, rodada 4): sem parâmetros, a resposta de sempre (as vivas até 1.000). Com `opcoes` (busca, situação,
  // limite ou página), a busca e a situação são aplicadas AQUI, a ordem é estável (validade e id), a página seguinte começa depois
  // da última vista (`apos` = "validade|id") e a resposta traz o total, o filtrado e a contagem de cada situação — antes a tela
  // filtrava as 1.000 que recebeu e usava o tamanho dela como total: a 1.001ª não aparecia nem na busca.
  listar(tenantId: string, atual?: string | null, soVivas?: boolean): Promise<any[]>;
  listar(tenantId: string, atual: string | null, soVivas: boolean, opcoes: OpcoesDaLista, agora?: Date): Promise<PaginaDaLista>;
  listar(tenantId: string, atual: string | null, soVivas: boolean, opcoes?: OpcoesDaLista, agora?: Date): Promise<any[] | PaginaDaLista>;
  async listar(
    tenantId: string,
    atual: string | null = null,
    soVivas = false,
    opcoes?: OpcoesDaLista,
    agora: Date = new Date(),
  ): Promise<any[] | PaginaDaLista> {
    const reserva = (await fusoDaEtiqueta(this.db, tenantId, null)) ?? FUSO_OPERACAO;
    const hojeDaLoja = sql`((${agora.toISOString()}::timestamptz) at time zone coalesce(${unidade.timezone}, ${reserva}))::date`;
    const dias = sql<number>`(${etiquetaValidade.validade} - ${hojeDaLoja})::int`;
    const daLoja = and(eq(unidade.id, etiquetaValidade.unidadeId), eq(unidade.tenantId, etiquetaValidade.tenantId));
    const comDias = (r: { e: any; dias: unknown }) => ({ ...r.e, diasRestantes: Number(r.dias), vencida: Number(r.dias) < 0 });
    const doTenant = and(
      eq(etiquetaValidade.tenantId, tenantId),
      condUnidade(etiquetaValidade.unidadeId, atual),
      isNull(etiquetaValidade.deletedAt),
      soVivas || opcoes ? inArray(etiquetaValidade.status, EtiquetaValidadeService.VIVA) : undefined,
    );
    if (!opcoes) {
      const rows = await this.db
        .select({ e: etiquetaValidade, dias })
        .from(etiquetaValidade)
        .leftJoin(unidade, daLoja)
        .where(doTenant)
        .orderBy(...(soVivas ? [asc(etiquetaValidade.validade), asc(etiquetaValidade.createdAt), asc(etiquetaValidade.id)] : [desc(etiquetaValidade.createdAt)]))
        .limit(soVivas ? 1000 : 300);
      return rows.map(comDias);
    }

    // ── o modo paginado (EST-R4-06) ──
    const filtro = opcoes.filtro == null || opcoes.filtro === '' ? null : String(opcoes.filtro);
    if (filtro && !(FILTROS_DA_LISTA as readonly string[]).includes(filtro))
      throw new BadRequestException(`Situação desconhecida: use ${FILTROS_DA_LISTA.join(', ')}.`);
    let apos: { validade: string; id: string } | null = null;
    if (opcoes.apos != null && opcoes.apos !== '') {
      const m = String(opcoes.apos).match(/^(\d{4}-\d{2}-\d{2})\|([0-9a-f-]{36})$/i);
      if (!m) throw new BadRequestException('Página inválida: atualize a lista.');
      apos = { validade: m[1], id: m[2] };
    }
    const n = Math.round(Number(opcoes.limite));
    const limite = Number.isFinite(n) && n > 0 ? Math.min(500, n) : 200;
    const termo = semAcentoNaBusca(opcoes.busca);
    const digitos = String(opcoes.busca ?? '').replace(/\D/g, '');
    const busca = termo
      ? or(
          sql`translate(lower(${etiquetaValidade.descricao}), ${ACENTOS}, ${SEM_ACENTOS}) like ${`%${paraLike(termo)}%`}`,
          sql`lower(${etiquetaValidade.codigo}) like ${`%${paraLike(termo)}%`}`,
          digitos ? sql`${etiquetaValidade.codigo} like ${`%${paraLike(digitos)}%`}` : undefined,
        )
      : undefined;
    const condDoFiltro = (f: string) =>
      f === 'vencidas'
        ? sql`${dias} < 0`
        : f === 'vencem_ate_amanha'
          ? sql`${dias} between 0 and 1`
          : eq(etiquetaValidade.status, f === 'em_uso' ? 'em_uso' : 'fechado');
    const [contas] = await this.db
      .select({
        todas: sql<number>`count(*)::int`,
        vencidas: sql<number>`(count(*) filter (where ${dias} < 0))::int`,
        vencemAteAmanha: sql<number>`(count(*) filter (where ${dias} between 0 and 1))::int`,
        emUso: sql<number>`(count(*) filter (where ${etiquetaValidade.status} = 'em_uso'))::int`,
        fechadas: sql<number>`(count(*) filter (where ${etiquetaValidade.status} = 'fechado'))::int`,
      })
      .from(etiquetaValidade)
      .leftJoin(unidade, daLoja)
      .where(and(doTenant, busca));
    const [tot] = await this.db.select({ n: sql<number>`count(*)::int` }).from(etiquetaValidade).where(doTenant);
    const contagens = {
      todas: Number(contas?.todas) || 0,
      vencidas: Number(contas?.vencidas) || 0,
      vencemAteAmanha: Number(contas?.vencemAteAmanha) || 0,
      emUso: Number(contas?.emUso) || 0,
      fechadas: Number(contas?.fechadas) || 0,
    };
    const filtrados = !filtro
      ? contagens.todas
      : filtro === 'vencidas'
        ? contagens.vencidas
        : filtro === 'vencem_ate_amanha'
          ? contagens.vencemAteAmanha
          : filtro === 'em_uso'
            ? contagens.emUso
            : contagens.fechadas;
    const rows = await this.db
      .select({ e: etiquetaValidade, dias })
      .from(etiquetaValidade)
      .leftJoin(unidade, daLoja)
      .where(
        and(
          doTenant,
          busca,
          filtro ? condDoFiltro(filtro) : undefined,
          apos ? sql`(${etiquetaValidade.validade}, ${etiquetaValidade.id}) > (${apos.validade}::date, ${apos.id}::uuid)` : undefined,
        ),
      )
      .orderBy(asc(etiquetaValidade.validade), asc(etiquetaValidade.id))
      .limit(limite + 1);
    const pagina = rows.slice(0, limite).map(comDias);
    const ultima = pagina[pagina.length - 1];
    return {
      etiquetas: pagina,
      total: Number(tot?.n) || 0,
      filtrados,
      contagens,
      proximo: rows.length > limite && ultima ? `${String(ultima.validade).slice(0, 10)}|${ultima.id}` : null,
    };
  }

  // Núcleo de ABRIR (fechado → em uso). Recalcula a validade após aberto pela fonte
  // (produto/ficha/INSUMO). SÓ reimprime uma nova via se a validade ENCURTAR — se não
  // muda, a etiqueta física continua válida e não precisa gerar outra (E2).
  //
  // Roda DENTRO da transação de quem travou a etiqueta (`abrirComTrava`, EST-F-04 da revisão de 25/11/2026): antes, dois
  // aparelhos que abriam o mesmo pote leram "fechado" os dois e criaram DUAS substitutas em uso — dois códigos válidos
  // para o mesmo pote e duas perdas possíveis. A reimpressão sai DEPOIS do commit (quem chama), nunca de dentro.
  private async abrirEtiquetaRow(tx: any, e: any, atorId: string | null, leituraChave: string | null = null) {
    let diasAberto: number | null = null;
    if (e.produtoId) {
      const [p] = await tx.select({ ab: produto.validadeAbertoDias }).from(produto).where(eq(produto.id, e.produtoId));
      diasAberto = p?.ab ?? null;
    } else if (e.fichaId) {
      const [f] = await tx.select({ ab: fichaTecnica.validadeAbertoDias }).from(fichaTecnica).where(eq(fichaTecnica.id, e.fichaId));
      diasAberto = f?.ab ?? null;
    } else if (e.itemId) {
      const [it] = await tx.select({ ab: itemEstoque.validadeAbertoDias }).from(itemEstoque).where(eq(itemEstoque.id, e.itemId));
      diasAberto = it?.ab ?? null;
    }
    // "Hoje" no fuso da LOJA da etiqueta (EST-R1-09).
    const hoje = diasAberto != null ? hojeNoFuso(await fusoDaEtiqueta(tx, e.tenantId, e.unidadeId ?? null)) : null;
    const cand = diasAberto != null && hoje ? addDias(hoje, diasAberto) : null;
    // Encurtou a validade ao abrir → ANULA a antiga (status 'substituida') e CRIA uma
    // NOVA etiqueta (novo QR) que a sobrepõe. Assim o QR antigo passa a ser inválido.
    if (cand && cand < String(e.validade).slice(0, 10)) {
      const [codigo] = await this.codigosLivres(tx, e.tenantId, 1); // código livre na empresa (EST-R3-05)
      const [nova] = await tx
        .insert(etiquetaValidade)
        .values({
          tenantId: e.tenantId,
          unidadeId: e.unidadeId ?? null,
          produtoId: e.produtoId ?? null,
          fichaId: e.fichaId ?? null,
          itemId: e.itemId ?? null,
          // O lote vai junto (EST-F-02): a substituta é o MESMO pote — a perda dela baixa o lote dele.
          loteId: e.loteId ?? null,
          // E a conversão da revenda (EST-R1-80): a perda da substituta baixa o insumo como a da original.
          itemFator: e.itemFator ?? null,
          templateId: e.templateId ?? null,
          descricao: e.descricao,
          unidadeMedida: e.unidadeMedida,
          tipo: 'usado',
          status: 'em_uso',
          fabricacao: e.fabricacao,
          compra: e.compra ?? null,
          abertura: new Date(),
          validade: cand,
          codigo,
          impressaEm: new Date(),
          criadoPorId: atorId,
        })
        .returning();
      await tx
        .update(etiquetaValidade)
        .set({ status: 'substituida', substituidaPorId: nova.id, baixadoEm: new Date(), baixadoPorId: atorId, leituraChave, updatedAt: new Date() })
        .where(eq(etiquetaValidade.id, e.id));
      return { acao: 'aberto', reimpresso: true, substituida: true, etiqueta: nova, anteriorId: e.id };
    }
    // Não encurta → só abre a MESMA etiqueta (a via física continua válida). O `tipo` fica o da GERAÇÃO (EST-R1-96 da auditoria do
    // Estoque, rodada 1 de 06/12/2026): virava "usado" aqui, e o reenvio do pedido original ("novo") com a mesma chave dava 409 —
    // a situação de agora é o `status` (em_uso); ninguém lê o `tipo` além da conferência da intenção (`criar`).
    const [row] = await tx
      .update(etiquetaValidade)
      .set({ status: 'em_uso', abertura: new Date(), baixadoPorId: atorId, leituraChave, updatedAt: new Date() })
      .where(eq(etiquetaValidade.id, e.id))
      .returning();
    return { acao: 'aberto', reimpresso: false, substituida: false, etiqueta: row };
  }

  /**
   * Abre a etiqueta `id` com ela TRAVADA, relendo a situação depois da trava (EST-F-04): quem chega segundo vê "já
   * aberta" (ou a substituta que o primeiro criou) e NÃO imprime outra. A impressão da substituta sai depois do commit.
   */
  private async abrirComTrava(tenantId: string, atorId: string | null, id: string) {
    return this.comTrava(tenantId, id, async (tx, e) => {
      if (e.status === 'fechado') return this.viaDaSubstituta(tx, await this.abrirEtiquetaRow(tx, e, atorId));
      if (e.status === 'substituida' && e.substituidaPorId) {
        const [nova] = await tx.select().from(etiquetaValidade).where(eq(etiquetaValidade.id, e.substituidaPorId));
        return { acao: 'ja_aberto', reimpresso: false, etiqueta: nova ?? e };
      }
      return { acao: 'ja_aberto', reimpresso: false, etiqueta: e };
    });
  }

  // A etiqueta do código que o LEITOR entregou. O texto lido nem sempre é o gravado
  // (EAN-13 chega com o dígito verificador; ver `codigo-lido.ts`) — antes cada busca
  // comparava o texto inteiro e o modelo EAN-13 nunca era encontrado.
  private async acharPorCodigoLido(tenantId: string, codigo: unknown) {
    const candidatos = candidatosCodigoLido(codigo);
    if (!candidatos.length) return null;
    const achadas = await this.db
      .select()
      .from(etiquetaValidade)
      .where(
        and(
          eq(etiquetaValidade.tenantId, tenantId),
          inArray(etiquetaValidade.codigo, candidatos),
          isNull(etiquetaValidade.deletedAt),
        ),
      );
    const e = escolherPorCodigoLido(candidatos, achadas);
    // CÓDIGO AMBÍGUO (EST-R3-05): antes da trava dos códigos, duas emissões podiam gravar o mesmo código em embalagens de lotes
    // diferentes. Com duas etiquetas no código lido, a leitura não escolhe uma por palpite — nada muda e a pessoa usa a lista.
    if (e && achadas.filter((a: any) => a.codigo === e.codigo).length > 1)
      throw new ConflictException(
        'Este código está em mais de uma etiqueta (código repetido de antes da correção). Nada mudou: abra ou baixe a embalagem pela lista de Etiquetas, conferindo o produto e o lote.',
      );
    return e;
  }

  // Busca a etiqueta pelo código (read-only) — o ponto de baixa lê, mostra e decide
  // a ação (baixar/abrir) conforme o modo. Não muta nada.
  async buscarPorCodigo(tenantId: string, codigo: string) {
    if (!String(codigo ?? '').trim()) throw new NotFoundException('Código vazio.');
    const e = await this.acharPorCodigoLido(tenantId, codigo);
    if (!e) throw new NotFoundException('Etiqueta não encontrada.');
    // O dia no fuso da LOJA da etiqueta (EST-R1-09, rodada 4): a mesma conta da lista (`listar`).
    const fuso = (e.unidadeId ? await fusoDaEtiqueta(this.db, tenantId, e.unidadeId) : null) ?? (await fusoDaEtiqueta(this.db, tenantId, null));
    const hoje = hojeNoFuso(fuso);
    const diasRestantes = diasAteAValidade(e.validade, hoje);
    let substituta: any = null;
    if (e.status === 'substituida' && e.substituidaPorId) {
      const [n] = await this.db
        .select({ id: etiquetaValidade.id, codigo: etiquetaValidade.codigo, validade: etiquetaValidade.validade })
        .from(etiquetaValidade)
        .where(eq(etiquetaValidade.id, e.substituidaPorId));
      substituta = n ?? null;
    }
    return { ...e, diasRestantes, vencida: diasRestantes < 0, substituta };
  }

  /**
   * O nome que sai na etiqueta = "Nome do estabelecimento" (Configurações → Loja = `cardapio_config.nomePublico`): o da
   * PRÓPRIA loja, depois o da rede (a config sem loja), depois o nome da empresa. Nunca o de outra filial — antes, sem a
   * config da loja nem a da rede, caía na primeira de qualquer filial e a etiqueta da filial B saía com a marca da A
   * (IMP-R2-01 da auditoria da Impressão, rodada 2, 29/11/2026). Uma regra só para a etiqueta nova e para a substituta.
   */
  private async nomeDaLojaNaEtiqueta(tenantId: string, unidadeId: string | null): Promise<string> {
    const [emp] = await this.db.select({ nome: empresa.nome }).from(empresa).where(eq(empresa.id, tenantId));
    const cfgs = await this.db
      .select({ unidadeId: cardapioConfig.unidadeId, nomePublico: cardapioConfig.nomePublico })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    const daLoja = unidadeId ? cfgs.find((c) => c.unidadeId === unidadeId) : undefined;
    const daRede = cfgs.find((c) => c.unidadeId == null);
    return daLoja?.nomePublico?.trim() || daRede?.nomePublico?.trim() || emp?.nome?.trim() || 'Regem';
  }

  // Reimprime uma nova via física de uma etiqueta existente (dados atuais dela).
  /** A via nova da etiqueta; `true` = entrou na fila (ou foi ao servidor da loja), `false` = não há impressora cadastrada. */
  private async reimprimirEtiqueta(e: any, db: any = this.db): Promise<boolean> {
    const template = await this.getTemplate(e.tenantId);
    const nomeLoja = await this.nomeDaLojaNaEtiqueta(e.tenantId, e.unidadeId ?? null);
    const extras = await this.extrasDaEtiqueta(e.tenantId, {
      atorId: e.criadoPorId ?? null,
      loteId: e.loteId ?? null,
      fabricacao: e.fabricacao,
      criadaEm: e.createdAt ? new Date(e.createdAt) : new Date(),
      fuso: await fusoDaEtiqueta(db, e.tenantId, e.unidadeId ?? null),
    });
    return this.enfileirarImpressao(e.tenantId, e.unidadeId ?? null, undefined, template, {
      loja: nomeLoja,
      descricao: e.descricao,
      unidadeMedida: e.unidadeMedida,
      tipoUso: e.status === 'em_uso' ? 'EM USO' : 'FECHADO',
      fabricacao: e.fabricacao,
      compra: e.compra ?? null,
      validade: e.validade,
      codigo: e.codigo,
      ...extras,
    }, db);
  }

  /**
   * A via nova da etiqueta substituta, DENTRO da transação que a criou (IMP-R1-16 da auditoria da Impressão, 28/11/2026): antes
   * ela saía depois do commit com `.catch(() => {})` — a fila recusava e a tela dizia "nova via impressa", com a etiqueta antiga
   * já substituída. Agora, se a via não entra, nada muda (a etiqueta continua fechada) e a pessoa vê o motivo e abre de novo;
   * sem impressora cadastrada, a resposta diz `impressa: false`.
   */
  private async viaDaSubstituta(tx: any, aberto: any) {
    if (!aberto?.reimpresso) return aberto;
    let impressa: boolean;
    try {
      impressa = await this.reimprimirEtiqueta(aberto.etiqueta, tx);
    } catch (err: any) {
      this.log.warn(`etiqueta ${aberto.etiqueta?.id}: a via nova não entrou na fila — ${err?.message ?? err}`);
      throw new BadRequestException('Não deu para mandar a nova via da etiqueta para a impressora — nada mudou. Tente abrir de novo.');
    }
    // Sem impressora a substituta NÃO nasce "impressa" (DP-11 da conferência da R2, 30/11/2026 — o EST-R2-18 no caminho vizinho):
    // ela era gravada com "impressa em" agora mesmo quando nenhuma via entrou na fila.
    if (!impressa) {
      await tx.update(etiquetaValidade).set({ impressaEm: null }).where(eq(etiquetaValidade.id, aberto.etiqueta.id));
      return { ...aberto, etiqueta: { ...aberto.etiqueta, impressaEm: null }, impressa };
    }
    return { ...aberto, impressa };
  }

  // Abrir por ID (botão "Abrir" na aba Ativas). Baixa direta = finalizar(id).
  async abrir(tenantId: string, atorId: string | null, id: string) {
    return this.abrirComTrava(tenantId, atorId, id);
  }

  // Leitura do código: fechado → em uso (recalcula/reimprime) → baixado.
  // A situação é RELIDA com a etiqueta travada (EST-F-04): duas leituras juntas do mesmo código não abrem duas vezes nem
  // baixam o pote que a outra acabou de abrir.
  //
  // A MESMA LEITURA repetida (EST-R3-04 da auditoria do Estoque, rodada 3): a resposta da 1ª leitura se perdia, o leitor mandava
  // o código de novo e a 2ª chamada BAIXAVA (consumido) o pote que a 1ª tinha acabado de abrir. A tela manda a chave da tentativa
  // (`chave`, uma por leitura); a etiqueta guarda a da leitura que a mudou, e a mesma chave de novo devolve o que a 1ª fez, sem
  // mudar nada. Uma leitura deliberada nova vem com outra chave. Sem chave (leitor antigo), vale como sempre.
  async lerCodigo(tenantId: string, atorId: string | null, codigo: string, chaveDaLeitura?: unknown) {
    const leitura = chaveDoCliente(chaveDaLeitura);
    const achada = await this.acharPorCodigoLido(tenantId, codigo);
    if (!achada) throw new NotFoundException('Código não encontrado.');
    return this.comTrava(tenantId, achada.id, async (tx, e) => {
      if (leitura && e.leituraChave === leitura) {
        if (e.status === 'substituida' && e.substituidaPorId) {
          const [nova] = await tx.select().from(etiquetaValidade).where(eq(etiquetaValidade.id, e.substituidaPorId));
          return { acao: 'aberto', reimpresso: true, impressa: !!nova?.impressaEm, etiqueta: nova ?? e, repetida: true };
        }
        if (e.status === 'em_uso') return { acao: 'aberto', reimpresso: false, etiqueta: e, repetida: true };
        if (e.status === 'baixado') return { acao: 'baixado', etiqueta: e, repetida: true };
      }
      if (e.status === 'fechado') return this.viaDaSubstituta(tx, await this.abrirEtiquetaRow(tx, e, atorId, leitura));
      if (e.status === 'em_uso') {
        // A MESMA PESSOA lendo de novo logo depois de abrir (EST-R3-04, rodada 4): a resposta da abertura se perdeu e a página
        // recarregada mandou outra chave — confirma o aberto, não baixa (`JANELA_DA_ABERTURA_MS`). Outra pessoa, ou passada a
        // janela, a leitura baixa como sempre.
        const quemAbriu = e.baixadoPorId ?? e.criadoPorId ?? null;
        const abertaHa = e.abertura ? Date.now() - new Date(e.abertura).getTime() : Number.POSITIVE_INFINITY;
        if (atorId && quemAbriu === atorId && abertaHa >= 0 && abertaHa < JANELA_DA_ABERTURA_MS)
          return { acao: 'aberto', reimpresso: false, etiqueta: e, repetida: true, confirmacao: true };
        // Já aberta → baixa (consumido).
        const [row] = await tx
          .update(etiquetaValidade)
          .set({ status: 'baixado', baixadoEm: new Date(), baixadoPorId: atorId, leituraChave: leitura, updatedAt: new Date() })
          .where(eq(etiquetaValidade.id, e.id))
          .returning();
        return { acao: 'baixado', etiqueta: row };
      }
      // substituida / baixado / vencido → não muta; informa (o QR já não vale). A via SUBSTITUÍDA diz qual é a via que vale
      // (EST-R5-04 da auditoria do Estoque, rodada 5): a tela dizia "Etiqueta baixada." sem o servidor ter baixado nada.
      if (e.status === 'substituida' && e.substituidaPorId) {
        const [substituta] = await tx
          .select({ id: etiquetaValidade.id, codigo: etiquetaValidade.codigo, validade: etiquetaValidade.validade, status: etiquetaValidade.status })
          .from(etiquetaValidade)
          .where(and(eq(etiquetaValidade.id, e.substituidaPorId), eq(etiquetaValidade.tenantId, tenantId)));
        return { acao: 'informativo', status: e.status, etiqueta: e, substituta: substituta ?? null };
      }
      return { acao: 'informativo', status: e.status, etiqueta: e };
    });
  }

  // Vencida usada até o fim → finaliza (sem perda).
  //
  // Antes aceitava QUALQUER estado. Finalizar uma etiqueta que já tinha virado perda
  // sobrescrevia `virouPerda: true` com `false` — o desperdício continuava lançado,
  // mas a etiqueta passava a dizer que tinha sido consumida. Agora só a etiqueta viva.
  async finalizar(tenantId: string, atorId: string | null, id: string) {
    return this.comTrava(tenantId, id, async (tx, e) => {
      this.exigirViva(e, 'finalizar');
      const [row] = await tx
        .update(etiquetaValidade)
        .set({ status: 'baixado', baixadoEm: new Date(), baixadoPorId: atorId, virouPerda: false, leituraChave: null, updatedAt: new Date() })
        .where(eq(etiquetaValidade.id, id))
        .returning();
      return row;
    });
  }

  // Venceu sem usar → vira PERDA.
  //
  // Dois defeitos antigos:
  //  • #47 — sem guarda de estado nem trava: etiqueta já CONSUMIDA virava perda (um
  //    desperdício de algo que foi usado), e dois cliques geravam dois desperdícios.
  //  • #48 — gravava o desperdício direto na tabela, com `quantidade: '1'` fixo e SEM
  //    movimento de estoque. O comentário dizia "p/ CMV", mas o CMV lê o ledger: a
  //    perda não aparecia em lugar nenhum e o insumo jogado fora seguia no estoque.
  //
  // Agora passa pelo MESMO caminho do desperdício manual — custo médio, movimento de
  // saída e consumo FEFO do lote de onde a etiqueta saiu. A quantidade vem de quem
  // registra a perda: a etiqueta não sabe quanto representa (um pote de 500 g ou de
  // 2 kg), e inventar um número seria pior do que não baixar. Sem quantidade, ou sem
  // insumo resolvível (etiqueta de ficha), fica o registro textual — e a resposta diz.
  async perda(
    tenantId: string,
    atorId: string | null,
    id: string,
    atual: string | null = null,
    quantidade?: number,
  ) {
    const res = await this.comTrava(tenantId, id, async (tx, e) => {
      this.exigirViva(e, 'registrar perda');
      const qtd = Number(quantidade);
      const baixa = !!e.itemId && qtd > 0;
      // A etiqueta do produto de REVENDA (EST-R1-80): a quantidade vem na unidade da etiqueta (a do produto — "1 un") e sai do insumo
      // pela conversão guardada na geração (`item_fator`); o registro fica na unidade do insumo. Sem a conversão, a etiqueta é do
      // próprio insumo ou do lote: a quantidade já é a do estoque, como sempre. Decimal com `toPrecision(12)` (V157).
      const revenda = e.itemFator != null && Number(e.itemFator) > 0;
      const qtdNoEstoque = baixa ? (revenda ? Number((qtd * Number(e.itemFator)).toPrecision(12)) : qtd) : undefined;

      const d: any = await this.desperdicios.create(
        tenantId,
        {
          itemId: baixa ? e.itemId : undefined,
          // O lote da etiqueta (EST-F-02): a perda do pote do lote B baixa o lote B, não o que vence primeiro.
          loteId: baixa ? e.loteId ?? undefined : undefined,
          quantidade: qtdNoEstoque,
          unidadeMedida: baixa && revenda ? undefined : e.unidadeMedida ?? undefined,
          descricao: `Etiqueta vencida: ${e.descricao}`,
          motivo: 'Validade',
          colaboradorId: atorId ?? undefined,
          unidadeId: e.unidadeId ?? undefined,
        } as any,
        atual,
        tx,
        atorId,
      );

      const [row] = await tx
        .update(etiquetaValidade)
        .set({ status: 'vencido', virouPerda: true, desperdicioId: d.id, baixadoEm: new Date(), baixadoPorId: atorId, leituraChave: null, updatedAt: new Date() })
        .where(eq(etiquetaValidade.id, id))
        .returning();
      return { row, baixouEstoque: baixa, descricao: e.descricao, itemId: e.itemId, noEstoque: qtdNoEstoque ?? null };
    });

    await this.auditoria.registrar({
      tenantId, atorId: atorId ?? undefined, atorPerfil: 'gestao',
      tipo: 'estoque', acao: 'etiqueta_perda', entidadeTipo: 'etiqueta_validade', entidadeId: id,
      detalhe: { descricao: res.descricao, quantidade: quantidade ?? null, baixouEstoque: res.baixouEstoque, quantidadeNoEstoque: res.noEstoque },
    });
    return { ...res.row, baixouEstoque: res.baixouEstoque };
  }

  // ===== Job diário: alerta de a-vencer/vencidas (mig 136) =====
  async alertasValidade(): Promise<number> {
    const hoje = hojeISO();
    // A vencer nas próximas 24h (status ainda ativo) e vencidas não resolvidas. O "hoje" de cada etiqueta é o da LOJA dela
    // (EST-R1-09, rodada 4 — a mesma conta da lista): a consulta pega até hoje + 2 no fuso da operação (cobre a loja adiantada) e
    // a conta fina é por linha.
    const rows = await this.db
      .select({
        tenantId: etiquetaValidade.tenantId,
        unidadeId: etiquetaValidade.unidadeId,
        descricao: etiquetaValidade.descricao,
        validade: etiquetaValidade.validade,
        status: etiquetaValidade.status,
        fuso: unidade.timezone,
      })
      .from(etiquetaValidade)
      .leftJoin(unidade, and(eq(unidade.id, etiquetaValidade.unidadeId), eq(unidade.tenantId, etiquetaValidade.tenantId)))
      .where(
        and(
          isNull(etiquetaValidade.deletedAt),
          sql`${etiquetaValidade.status} in ('fechado','em_uso')`,
          lte(etiquetaValidade.validade, addDias(hoje, 2)),
        ),
      );
    const hojeDe = new Map<string, string>();
    const hojeDaLinha = (fuso: string | null) => {
      const k = fuso ?? '';
      if (!hojeDe.has(k)) hojeDe.set(k, hojeNoFuso(fuso));
      return hojeDe.get(k)!;
    };
    // Um aviso por LOJA (ERR-494): a etiqueta é de uma loja. Antes a conta era da empresa inteira e o aviso, sem loja, ia às
    // telas de todas — a loja B via "3 vencidas" que eram da loja A. A etiqueta sem loja (rede de uma loja) segue como era.
    const porLoja = new Map<string, { tenantId: string; unidadeId: string | null; vencendo: number; vencidas: number }>();
    // Sem loja: o fuso das lojas da empresa quando é um só (a mesma regra de `fusoDaEtiqueta` e da lista).
    const reservaDe = new Map<string, string | null>();
    for (const r of rows) {
      let fuso = r.fuso ?? null;
      if (!r.unidadeId) {
        if (!reservaDe.has(r.tenantId)) reservaDe.set(r.tenantId, await fusoDaEtiqueta(this.db, r.tenantId, null));
        fuso = reservaDe.get(r.tenantId) ?? null;
      }
      const hojeLocal = hojeDaLinha(fuso);
      if (String(r.validade).slice(0, 10) > addDias(hojeLocal, 1)) continue; // ainda não está nas próximas 24 h da loja
      const chave = `${r.tenantId}|${r.unidadeId ?? ''}`;
      const g = porLoja.get(chave) ?? { tenantId: r.tenantId, unidadeId: r.unidadeId ?? null, vencendo: 0, vencidas: 0 };
      if (String(r.validade).slice(0, 10) < hojeLocal) g.vencidas++;
      else g.vencendo++;
      porLoja.set(chave, g);
    }
    for (const g of porLoja.values()) {
      this.events.emit('kds.alerta.sistema', {
        tenantId: g.tenantId,
        unidadeId: g.unidadeId,
        titulo: '🏷️ Etiquetas de validade',
        detalhe: `${g.vencendo} a vencer · ${g.vencidas} vencida(s)`,
        prioridade: g.vencidas > 0 ? 'danger' : 'alta',
        tipo: 'estoque',
      });
    }
    return rows.length;
  }
}
