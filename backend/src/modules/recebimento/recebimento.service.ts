import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import {
  recebimento,
  recebimentoItem,
  movimentoEstoque,
  lote,
  itemEstoque,
  fornecedor,
  unidade,
  tituloFinanceiro,
} from '../../db/schema';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { contasConferidasLigada, PORTA_DAS_CONTAS, type PortaDasContas } from '../../common/contas-conferidas';
import { ponderarCustoDaEntrada } from '../../common/custo-loja';
import { travarInsumos } from '../../common/trava-do-insumo';
import { conferirInsumosVivos } from '../../common/insumo-vivo';
import { devolverAoVendedor, gravarProvas, provasDaEntrada, type ProvaParaGravar } from '../../common/destilado';
import { travarEConferirUnidadesVistas } from '../../common/unidade-vista';
import { lojaFisicaDaEntrada } from '../../common/loja-lancamento';
import { linhasParaReceberDeNovo } from '../../common/cadeia-da-correcao';
import { refazerCustoDaCorrecao } from '../../common/custo-refeito';
import { randomUUID } from 'node:crypto';
import { diaDaLojaDoEstoque, periodoDaListaDoEstoque, type ConsultaDoPeriodo } from '../../common/dia-do-estoque';
import { uuidDeChave } from '../../common/id-deterministico';
import { centavosDaLinha } from '../../common/total-da-venda';
import { condUnidadeOuRede } from '../../common/filtro-unidade';
import type { Periodo } from '../../common/periodo';
import { CreateRecebimentoDto, type DestiladoDaNotaDto } from './dto/create-recebimento.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O FILTRO DE LOJA DA NOTA (EST-R1-73, auditoria do Estoque, rodada 1 de 06/12/2026): a nota da loja em uso — e o RASCUNHO sem loja
 * (gravado em "Todas as lojas" antes da correção), para que uma loja o confirme (a confirmação o prende à loja dela). Antes o filtro
 * era só "da loja": o rascunho sem loja não aparecia em loja nenhuma e, confirmado em "Todas", sumia das listas das duas. A nota
 * antiga JÁ confirmada sem loja continua só em "Todas as lojas" (o estoque dela não é de uma loja que se saiba).
 */
function sqlDaLojaDaNota(alias: 'r' | 'r2', atual: string | null) {
  const loja = sql.raw(`${alias}.unidade_id`);
  const status = sql.raw(`${alias}.status`);
  return atual ? sql`and (${loja} = ${atual} or (${loja} is null and ${status} <> 'conferido'))` : sql``;
}
const condDaLojaDaNota = (atual: string | null) =>
  atual ? or(eq(recebimento.unidadeId, atual), and(isNull(recebimento.unidadeId), ne(recebimento.status, 'conferido'))) : undefined;

/** A chave da intenção da gaveta (EST-R1-87): a mesma régua do DTO — quem chama o serviço direto também passa por ela. */
const chaveDaNota = (chave: unknown): chave is string => typeof chave === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(chave);

/**
 * OS NÚMEROS DE CADA LINHA DA NOTA (EST-R1-41, auditoria do Estoque, prompt único): o custo −R$ 30 entrava na conta do custo médio
 * (saldo 10 a R$ 10 + 10 a −R$ 30 = −R$ 10) e a quantidade −10 passava e a nota fechava sem movimento. Quantidade esperada, recebida
 * e custo: número finito e nunca negativo — o zero vale (o "não veio" e a BONIFICAÇÃO, R$ 0 escrito na nota). Recusa a nota inteira,
 * antes de qualquer gravação (V109). Vale na criação (o DTO já recusa pela API; aqui também para quem chama o serviço) e na
 * CONFIRMAÇÃO, sobre os textos gravados — o rascunho salvo antes da regra não entra no estoque com número negativo.
 */
export function conferirNumerosDaNota(
  linhas: { qtdEsperada?: unknown; qtdRecebida?: unknown; custoUnitario?: unknown }[],
  gravado = false,
): void {
  const campos = [
    ['qtdEsperada', 'a quantidade esperada'],
    ['qtdRecebida', 'a quantidade recebida'],
    ['custoUnitario', 'o custo unitário'],
  ] as const;
  for (const [i, l] of linhas.entries()) {
    for (const [campo, rotulo] of campos) {
      const v = l[campo];
      if (v == null || v === '') continue;
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) continue;
      throw new BadRequestException(
        gravado
          ? `Neste rascunho, ${rotulo} de um item está com valor negativo ou inválido (${String(v)}) — ele não entra no estoque. Lance a nota de novo com os valores certos (custo R$ 0 vale para bonificação).`
          : `Na linha ${i + 1}, ${rotulo} está com valor negativo ou inválido (${String(v)}). Quantidade e custo não podem ser negativos (custo R$ 0 vale para bonificação).`,
      );
    }
  }
}

/**
 * O número da nota como chave de comparação, em SQL (EST-R1-42) — a MESMA régua do `chaveDoNumero` da tela
 * (`frontend/src/lib/recebimento-avulso.ts`): só os dígitos, sem os zeros da frente ("000702", "NF 702" e "702" são a mesma); sem
 * dígito nenhum, o texto em minúsculas sem espaço; vazio → null (sem número, sem comparação). `col` é sempre uma coluna escrita no
 * código (nunca vem de fora). `String.raw`: a barra das classes `\D`/`\s` chega inteira ao Postgres (V31).
 */
const chaveDoNumeroSql = (col: 'r.nota_ref' | 'r2.nota_ref') =>
  sql.raw(
    String.raw`(case when nullif(btrim(${col}), '') is null then null` +
      String.raw` when regexp_replace(${col}, '\D', '', 'g') <> '' then coalesce(nullif(ltrim(regexp_replace(${col}, '\D', '', 'g'), '0'), ''), '0')` +
      String.raw` else lower(regexp_replace(btrim(${col}), '\s', '', 'g')) end)`,
  );

@Injectable()
export class RecebimentoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly events: EventEmitter2,
    // Só na nuvem: com as contas conferidas, a conta da mercadoria passa pela conferência antes de entrar nas contas a pagar.
    @Optional() @Inject(PORTA_DAS_CONTAS) private readonly contas?: PortaDasContas,
  ) {}

  // Nada que venha do corpo do request e aponte para outra tabela entra sem conferência
  // de dono: `itemId` e `fornecedorId` chegavam só com `@IsUUID()`, então o id de OUTRO
  // tenant passava. O `desperdicio` já fazia essa checagem — o recebimento era o
  // fora-da-curva. Uma consulta por tabela (não uma por item): a nota tem dezenas de linhas.
  // Na transação de quem grava (`exec` = o `tx`, V136): a nota avulsa confere depois da trava da chave (EST-R1-87, rodada 3).
  private async conferirDonos(
    exec: any,
    tenantId: string,
    dto: CreateRecebimentoDto,
    unidadeIdRec: string | null,
  ) {
    if (dto.fornecedorId) {
      const [f] = await exec
        .select({ id: fornecedor.id })
        .from(fornecedor)
        .where(and(eq(fornecedor.id, dto.fornecedorId), eq(fornecedor.tenantId, tenantId)));
      if (!f) throw new BadRequestException('Fornecedor inválido.');
    }

    const ids = [...new Set((dto.itens ?? []).map((i) => i.itemId).filter(Boolean))];
    if (!ids.length) return;
    // Unidade do ITEM: a da nota, ou nula (catálogo da rede, herdado pelas filiais).
    // Assim a loja A não dá entrada num insumo que pertence à loja B.
    const achados = await exec
      .select({ id: itemEstoque.id, nome: itemEstoque.nome })
      .from(itemEstoque)
      .where(
        and(
          eq(itemEstoque.tenantId, tenantId),
          inArray(itemEstoque.id, ids),
          isNull(itemEstoque.deletedAt),
          condUnidadeOuRede(itemEstoque.unidadeId, unidadeIdRec),
        ),
      );
    if (achados.length !== ids.length) {
      const ok = new Set(achados.map((i) => i.id));
      const faltando = ids.filter((i) => !ok.has(i));
      // Recusa nomeando, em vez de descartar a linha em silêncio: nota com item
      // descartado sem aviso vira estoque que não entrou e ninguém procura.
      throw new BadRequestException(
        `${faltando.length} item(ns) não pertencem a esta loja ou não existem mais.`,
      );
    }
  }

  /**
   * A VALIDADE DE CADA LINHA (EST-R3-01 da auditoria do Estoque, rodada 3): a nota avulsa confirmava o produto com "Validade
   * obrigatória no recebimento" sem data, sem lote e sem pendência (4 un, validade em branco → movimento sem lote). Agora vale a
   * mesma regra do pedido de compra (`compras.receber`, P1 de "Pedidos e recebimento", mig 504): no produto marcado, a data, "sem
   * validade" ou "não sei" — uma só; "não sei" deixa a validade PENDENTE no lote. Nos outros, a data é opcional e o "não sei" não
   * cria pendência. Só a linha que recebeu algo (o "não veio" não tem mercadoria). Devolve se a linha fica pendente.
   */
  private async conferirValidades(
    db: any,
    tenantId: string,
    linhas: { itemId: string; qtdRecebida?: unknown; validade?: string | null; validadeIndefinida?: boolean | null; validadePendente?: boolean | null }[],
  ): Promise<boolean[]> {
    const ids = [...new Set(linhas.map((l) => l.itemId).filter(Boolean))];
    const produtos = ids.length
      ? await db
          .select({ id: itemEstoque.id, nome: itemEstoque.nome, nomeComercial: itemEstoque.nomeComercial, obrigatoria: itemEstoque.validadeObrigatoria })
          .from(itemEstoque)
          .where(and(eq(itemEstoque.tenantId, tenantId), inArray(itemEstoque.id, ids)))
      : [];
    const de = new Map<string, any>(produtos.map((p: any) => [p.id, p]));
    return linhas.map((l) => {
      const p = de.get(l.itemId);
      const obrigatoria = p?.obrigatoria === true;
      if ([!!l.validade, !!l.validadeIndefinida, !!l.validadePendente].filter(Boolean).length > 1)
        throw new BadRequestException('A validade é uma das três: a data, "sem validade" ou "não sei" — só uma por linha.');
      if (!(Number(l.qtdRecebida) > 0)) return false;
      if (obrigatoria && !l.validade && !l.validadeIndefinida && !l.validadePendente)
        throw new BadRequestException(
          `"${p?.nomeComercial || p?.nome}" tem validade obrigatória: informe a data, marque "sem validade" ou "não sei".`,
        );
      return obrigatoria && !!l.validadePendente && !l.validade && !l.validadeIndefinida;
    });
  }

  /** O dia de hoje na loja em uso (EST-R4-10): a data padrão da gaveta da nota — a mesma régua da nota sem data. */
  hoje(tenantId: string, atual: string | null = null): Promise<string> {
    return diaDaLojaDoEstoque(this.db, tenantId, atual);
  }

  /** O período da lista (EST-R1-97 R2): `dias=N` termina no dia de HOJE da loja em uso — a tela não sabe o fuso dela. */
  periodoDaLista(tenantId: string, atual: string | null, consulta: ConsultaDoPeriodo): Promise<Periodo> {
    return periodoDaListaDoEstoque(this.db, tenantId, atual, consulta);
  }

  // Cria o recebimento como rascunho (status 'aberto') — ainda NÃO mexe no estoque.
  async create(tenantId: string, dto: CreateRecebimentoDto, atual: string | null = null) {
    // Usuário preso a uma loja recebe SEMPRE na dele; a rede informa e nós conferimos.
    let unidadeIdRec = atual ?? dto.unidadeId ?? null;
    if (!atual && dto.unidadeId) {
      const [u] = await this.db
        .select({ id: unidade.id })
        .from(unidade)
        .where(and(eq(unidade.id, dto.unidadeId), eq(unidade.tenantId, tenantId)));
      if (!u) throw new BadRequestException('Unidade inválida.');
      unidadeIdRec = u.id;
    }
    // A nota é SEMPRE de uma loja física (EST-R1-73): numa rede em "Todas as lojas" sem a loja informada, 400 antes de gravar (a
    // nota sem loja sumia das listas das duas lojas depois de confirmada); numa empresa de uma loja só, ela.
    unidadeIdRec = await lojaFisicaDaEntrada(this.db, tenantId, unidadeIdRec, 'lançar a nota avulsa');
    // A data escolhida na tela fica; sem ela, o DIA DA LOJA da nota (EST-R4-10, auditoria do Estoque, rodada 4): o `hojeISO()`
    // é o de São Paulo — às 23h30 de 31/12 em Manaus a entrada ia para 01/01 (e para o mês e o ano seguintes).
    const dia = dto.data ?? (await diaDaLojaDoEstoque(this.db, tenantId, unidadeIdRec));

    // A NOTA NASCE COM O ID DA INTENÇÃO (EST-R1-87, auditoria do Estoque R1 de 06/12/2026; V149): a resposta do "Salvar" se perdia,
    // a pessoa salvava o mesmo formulário de novo e nasciam dois rascunhos (a nota 909, 80 g a R$ 0,02/g, duas vezes). A gaveta
    // manda a chave da intenção (a mesma no reenvio); a nota sincroniza, então o id sai da chave (V42) — sem coluna nem índice
    // novos, o jeito do pedido de compra (EST-R1-44). O reenvio igual devolve a nota já criada; com outro conteúdo, 409 com o
    // gravado. Sem a chave (o Mister, cliente antigo), como antes: uma nota a cada chamada.
    //
    // A CHAVE É CONSULTADA ANTES DAS CONFERÊNCIAS DO RASCUNHO NOVO (EST-R1-87 na rodada 2 da auditoria do Estoque, PDF 5c7029a2): a
    // conferência da validade (e a dos números) vinha antes — a nota 910, salva com 3 kg de um item de validade opcional, tinha o
    // reenvio idêntico recusado (400) depois que o cadastro passou a exigir a validade; a gaveta liberava a chave (a recusa 4xx
    // decide a intenção, `respostaDecidiu`) e o envio seguinte, com "sem validade", criava o 2º rascunho da mesma nota. Agora a
    // nota já gravada com a chave responde primeiro: a mesma intenção devolve ela, outro conteúdo dá 409 com o gravado, outra loja
    // 409 sem ele (a loja da operação já está resolvida acima). Só sem nota da chave as conferências valem — a recusa delas diz,
    // então, que nada foi gravado com esta chave. A comparação usa o "não sei" PEDIDO (`linhasDaIntencao`), nunca o cadastro de
    // agora: a validade obrigatória que mudou depois não transforma o reenvio idêntico em outra intenção.
    const idDaNota = chaveDaNota(dto.chave) ? uuidDeChave('recebimento', tenantId, dto.chave) : null;
    const cabecalho = {
      ...(idDaNota ? { id: idDaNota } : {}),
      tenantId,
      unidadeId: unidadeIdRec ?? undefined,
      fornecedorId: dto.fornecedorId,
      data: dia,
      vencimento: dto.vencimento ?? undefined,
      notaRef: dto.notaRef,
      notaFotoRef: dto.notaFotoRef,
      obs: dto.obs,
      status: 'aberto',
    };
    // As linhas como a gaveta as pediu — o "não sei" é o PEDIDO (sem data nem "sem validade"), não o do cadastro de agora.
    const linhasDaIntencao = (dto.itens ?? []).map((it) => ({
      tenantId,
      itemId: it.itemId,
      qtdEsperada: String(it.qtdEsperada ?? 0),
      qtdRecebida: String(it.qtdRecebida ?? 0),
      custoUnitario: it.custoUnitario != null ? String(it.custoUnitario) : undefined,
      divergencia: it.divergencia ?? 'ok',
      validade: it.validade,
      validadeIndefinida: !!it.validadeIndefinida && !it.validade,
      validadePendente: !!it.validadePendente && !it.validade && !it.validadeIndefinida,
      fotoRef: it.fotoRef,
      obs: it.obs,
    }));
    // Atalho: a nota já confirmada com esta chave responde sem abrir a transação (a resposta perdida, o reenvio de depois).
    if (idDaNota) {
      const ja = await this.notaDaChave(this.db, tenantId, idDaNota);
      if (ja) return this.mesmaNotaOuConflito(ja, cabecalho, linhasDaIntencao, !!dto.data);
    }

    // A CRIAÇÃO É SERIALIZADA PELA CHAVE (EST-R1-87 na rodada 3 da auditoria do Estoque, PDF c2a85054): a consulta de cima é só um
    // atalho. Duas tentativas com a mesma chave podem passar por ela antes de a nota existir — a nota 915: a 1ª gravou 3 kg, o
    // gestor passou a exigir a validade, a 2ª conferia o produto pela regra de agora (400), a gaveta liberava a chave e o envio
    // com "sem validade" criava o 2º rascunho. Agora, dentro da transação: (1) a trava da CHAVE (`pg_advisory_xact_lock`, até o
    // fim da transação — a 2ª espera a 1ª terminar); (2) a nota da chave lida DE NOVO, já com o que a 1ª gravou: a mesma intenção
    // devolve ela, outro conteúdo 409; (3) só sem nota as conferências do rascunho novo, na MESMA transação (V136). A recusa delas
    // diz, então, que nada existe com esta chave — e a gaveta pode liberá-la. A trava da chave vem antes da dos insumos em todo
    // caminho daqui (a mesma ordem nas duas tentativas: sem impasse) e as duas antes da 1ª gravação (V148).
    return this.db.transaction(async (tx) => {
      if (idDaNota) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`nota-avulsa:${tenantId}`}), hashtext(${idDaNota}))`);
        const ja = await this.notaDaChave(tx, tenantId, idDaNota);
        if (ja) return this.mesmaNotaOuConflito(ja, cabecalho, linhasDaIntencao, !!dto.data);
      }

      // Nenhuma nota com esta chave: as conferências do rascunho novo.
      conferirNumerosDaNota(dto.itens ?? []); // EST-R1-41: nada negativo, antes de qualquer gravação
      // Os insumos em fila com a troca da unidade e a unidade que a gaveta mostrou conferida (EST-R1-72): a nota aberta segura a
      // troca (`estoque.updateItem`); a gaveta aberta em kg e salva depois da troca para grama é recusada (409), nunca "2 g".
      await travarEConferirUnidadesVistas(tx, tenantId, dto.itens ?? []);
      const pendentes = await this.conferirValidades(tx, tenantId, dto.itens ?? []);
      // A gravada: a pendência só no produto que exige a validade (`conferirValidades`).
      const linhas = linhasDaIntencao.map((l, i) => ({ ...l, validadePendente: pendentes[i] === true }));
      await this.conferirDonos(tx, tenantId, dto, unidadeIdRec);

      const insercao = tx.insert(recebimento).values(cabecalho); // a data vai sempre (`data: dia` — a varredura de data-de-registro)
      const [rec] = idDaNota ? await insercao.onConflictDoNothing({ target: recebimento.id }).returning() : await insercao.returning();
      if (!rec) {
        // Não acontece com a trava da chave (a nota da chave foi lida depois dela); se acontecer, a gravada responde.
        const ja = await this.notaDaChave(tx, tenantId, idDaNota!);
        if (ja) return this.mesmaNotaOuConflito(ja, cabecalho, linhasDaIntencao, !!dto.data);
        throw new ConflictException('Esta nota não pôde ser lançada agora. Feche a gaveta, confira a lista e lance de novo.');
      }

      if (linhas.length) await tx.insert(recebimentoItem).values(linhas.map((l) => ({ ...l, recebimentoId: rec.id })));
      return rec;
    });
  }

  /** A nota já gravada com o id da chave (EST-R1-87), com as linhas — ou nula. */
  private async notaDaChave(exec: any, tenantId: string, id: string) {
    const [nota] = await exec.select().from(recebimento).where(and(eq(recebimento.id, id), eq(recebimento.tenantId, tenantId)));
    if (!nota) return null;
    const linhas = await exec
      .select()
      .from(recebimentoItem)
      .where(and(eq(recebimentoItem.recebimentoId, id), eq(recebimentoItem.tenantId, tenantId)));
    return { nota, linhas };
  }

  /**
   * A nota já criada com a mesma chave (EST-R1-87, V149): devolve se é a MESMA intenção — todo campo que a gaveta edita (fornecedor,
   * data escolhida, vencimento, número, foto, observação) e as linhas como a gaveta as pediu (produto, quantidades, custo, divergência,
   * validade, "sem validade", "não sei", foto, observação), em qualquer ordem —; senão 409 com o que foi gravado. A situação não entra: a nota pode ter sido
   * confirmada entre a 1ª resposta e o reenvio. De outra loja: 409 sem o gravado (a chave nunca mostra a nota de outra loja).
   */
  private mesmaNotaOuConflito(ja: { nota: any; linhas: any[] }, novo: Record<string, any>, linhas: Record<string, any>[], dataEscolhida: boolean) {
    const { nota, linhas: gravadas } = ja;
    if (String(nota.unidadeId ?? '') !== String(novo.unidadeId ?? ''))
      throw new ConflictException({
        statusCode: 409,
        code: 'NOTA_JA_CRIADA',
        message: 'Esta nota já foi lançada em outra loja. Feche a gaveta e lance de novo na loja certa.',
      });
    const texto = (v: unknown) => (v == null || v === '' ? null : String(v));
    const numero = (v: unknown) => (v == null || v === '' ? '' : String(Number(v)));
    const dia = (v: unknown) => (v == null || v === '' ? null : (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10));
    const linhaDe = (l: Record<string, any>) =>
      [
        l.itemId, numero(l.qtdEsperada), numero(l.qtdRecebida), numero(l.custoUnitario), texto(l.divergencia) ?? 'ok', dia(l.validade) ?? '',
        !!l.validadeIndefinida, texto(l.fotoRef) ?? '', texto(l.obs) ?? '',
      ].join('|');
    // O "não sei" (EST-R1-87, rodada 2): a gravada só fica pendente quando o produto EXIGIA a validade; a pedida traz o "não sei" que
    // a pessoa marcou. Gravada pendente ⇒ o reenvio tem de pedir o "não sei" (sem ele, é outra intenção); gravada sem pendência
    // aceita o reenvio com ou sem o "não sei" — o "não sei" de um produto de validade opcional não criou nada. Pareadas pela linha
    // (sem o "não sei") e, dentro dela, pelo "não sei": a ordem das linhas não importa.
    const emOrdem = (ls: Record<string, any>[]) =>
      ls
        .map((l) => ({ k: linhaDe(l), naoSei: !!l.validadePendente }))
        .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : Number(a.naoSei) - Number(b.naoSei)));
    const g = emOrdem(gravadas);
    const p = emOrdem(linhas);
    const mesmasLinhas = g.length === p.length && g.every((x, i) => x.k === p[i].k && (!x.naoSei || p[i].naoSei));
    const iguais =
      !nota.deletedAt &&
      texto(nota.fornecedorId) === texto(novo.fornecedorId) &&
      (!dataEscolhida || dia(nota.data) === dia(novo.data)) &&
      dia(nota.vencimento) === dia(novo.vencimento) &&
      texto(nota.notaRef) === texto(novo.notaRef) &&
      texto(nota.notaFotoRef) === texto(novo.notaFotoRef) &&
      texto(nota.obs) === texto(novo.obs) &&
      mesmasLinhas;
    if (iguais) return nota;
    const nome = nota.notaRef ? `nota ${nota.notaRef}` : 'nota sem número';
    throw new ConflictException({
      statusCode: 409,
      code: 'NOTA_JA_CRIADA',
      message: nota.deletedAt
        ? `Esta nota (${nome}) já foi lançada e depois excluída. Feche a gaveta e lance de novo se ainda precisar.`
        : `Esta nota já foi lançada com outros dados: ${nome}, com ${gravadas.length} ${gravadas.length === 1 ? 'produto' : 'produtos'}. Feche a gaveta e confira na lista antes de lançar outra.`,
      nota: { id: nota.id, notaRef: nota.notaRef ?? null, data: dia(nota.data), status: nota.status, itens: gravadas.length },
    });
  }

  // `periodo` (pela DATA do recebimento) é o que a tela pede para a lista não crescer para
  // sempre; sem ele, devolve tudo — como sempre foi para quem não manda. O período corta só o
  // que já foi CONFERIDO: recebimento que ainda falta confirmar aparece sempre, por mais antigo
  // que seja — senão o rascunho esquecido sumiria da tela justamente quando precisa ser visto.
  //
  // `parecida` (EST-R1-42, auditoria do Estoque, prompt único): a OUTRA nota do mesmo fornecedor com o mesmo número — o aviso de
  // coincidência do diálogo de confirmar (decisão do dono "Nota avulsa repetida": avisa, não bloqueia; a confirmação é de quem
  // confere). Antes a tela procurava só na lista que tinha — filtrada pelo período (a nota 000702 de 30/11 sumia com o filtro de
  // dezembro e o rascunho 702 de 01/12 confirmava sem aviso) e pelo NOME do fornecedor (dois fornecedores diferentes com o mesmo
  // nome e a nota 101 davam o aviso à toa). Agora o servidor procura em todas as notas que a pessoa pode ver (a mesma loja da
  // lista), em qualquer data, pelo ID do fornecedor e pelo número normalizado (a mesma régua do `chaveDoNumero` da tela). Só para
  // a nota que ainda falta conferir (é ela que tem o "Confirmar"); prefere a já conferida (a que já deu entrada no estoque).
  async findAll(tenantId: string, atual: string | null = null, periodo: Periodo = { inicio: null, fim: null }) {
    const r: any = await this.db.execute(sql`
      select r.id, r.data, r.status, r.nota_ref as "notaRef",
        r.fornecedor_id as "fornecedorId",
        f.nome as "fornecedorNome",
        (select count(*) from recebimento_item ri where ri.recebimento_id = r.id) as "itens",
        (select count(*) from recebimento_item ri
          where ri.recebimento_id = r.id and ri.divergencia <> 'ok') as "divergencias",
        case when p.id is null then null
          else json_build_object('id', p.id, 'notaRef', p.nota_ref, 'data', p.data::text, 'status', p.status) end as "parecida"
      from recebimento r
      left join fornecedor f on f.id = r.fornecedor_id and f.tenant_id = r.tenant_id
      left join lateral (
        select r2.id, r2.nota_ref, r2.data, r2.status
          from recebimento r2
         where r.status <> 'conferido' and r.fornecedor_id is not null
           and r2.tenant_id = r.tenant_id and r2.deleted_at is null and r2.id <> r.id
           and r2.fornecedor_id = r.fornecedor_id
           and ${chaveDoNumeroSql('r2.nota_ref')} = ${chaveDoNumeroSql('r.nota_ref')}
           ${sqlDaLojaDaNota('r2', atual)}
         order by (r2.status = 'conferido') desc, r2.data desc, r2.created_at desc
         limit 1
      ) p on true
      where r.tenant_id = ${tenantId} and r.deleted_at is null ${sqlDaLojaDaNota('r', atual)}
        ${periodo.inicio ? sql`and (r.status <> 'conferido' or r.data >= ${periodo.inicio})` : sql``}
        ${periodo.fim ? sql`and (r.status <> 'conferido' or r.data <= ${periodo.fim})` : sql``}
      order by r.data desc, r.created_at desc
    `);
    return (r.rows ?? r).map((x: any) => ({
      ...x,
      itens: Number(x.itens),
      divergencias: Number(x.divergencias),
    }));
  }

  async findOne(tenantId: string, id: string, atual: string | null = null) {
    const h: any = await this.db.execute(sql`
      select r.*, f.nome as "fornecedorNome"
      from recebimento r
      left join fornecedor f on f.id = r.fornecedor_id and f.tenant_id = r.tenant_id
      where r.id = ${id} and r.tenant_id = ${tenantId} and r.deleted_at is null ${sqlDaLojaDaNota('r', atual)}
    `);
    const header = (h.rows ?? h)[0];
    if (!header) throw new NotFoundException('Recebimento não encontrado');

    // O nome COMERCIAL vem junto (EST-R1-71, auditoria do Estoque R1b; V119): a compra mostra o que está escrito na caixa e na
    // nota (`nomeDeCompra` da tela: o comercial, senão o nome); antes o detalhe mostrava só o nome interno ("Carne 56g" no lugar
    // de "Caixa Hambúrguer 56g"). A ordem é a do nome que aparece, com o id no fim (a mesma ordem a cada abertura).
    //
    // OS ESTADOS DA VALIDADE (EST-R1-86, auditoria do Estoque R1 de 06/12/2026): "não sei" e "sem validade" ficavam distintos no
    // banco, mas o detalhe devolvia só a data nula das duas e a tela mostrava o mesmo traço — ninguém sabia qual item ainda pedia
    // a data. Agora vão `validadePendente` ("não sei": a data ainda falta) e `validadeIndefinida` ("sem validade", a escolha). Na
    // nota CONFIRMADA a data é informada no LOTE (aba Validades): o lote que já recebeu a data deixa de pedir e a data dele aparece
    // no detalhe; o pendente vale enquanto o lote da nota segue sem data.
    const it: any = await this.db.execute(sql`
      select ri.id, ri.item_id as "itemId", ri.qtd_esperada as "qtdEsperada",
        ri.qtd_recebida as "qtdRecebida", ri.divergencia,
        case when ri.validade is null and ri.validade_pendente and r.status = 'conferido'
          then (select min(lt.validade) from lote lt
                 where lt.tenant_id = ri.tenant_id and lt.recebimento_id = ri.recebimento_id and lt.item_id = ri.item_id
                   and lt.deleted_at is null and lt.validade is not null)
          else ri.validade end as "validade",
        (ri.validade is null and ri.validade_pendente
          and (r.status <> 'conferido'
               or exists (select 1 from lote lt
                           where lt.tenant_id = ri.tenant_id and lt.recebimento_id = ri.recebimento_id and lt.item_id = ri.item_id
                             and lt.deleted_at is null and lt.validade is null and lt.validade_pendente))) as "validadePendente",
        (ri.validade is null and ri.validade_indefinida) as "validadeIndefinida",
        ri.obs, ri.foto_ref as "fotoRef", i.nome as "itemNome", i.nome_comercial as "nomeComercial", i.unidade_medida as "unidade",
        coalesce(i.destilado = 'sim', false) as "destilado"
      from recebimento_item ri
      join recebimento r on r.id = ri.recebimento_id and r.tenant_id = ri.tenant_id
      join item_estoque i on i.id = ri.item_id and i.tenant_id = ri.tenant_id
      where ri.recebimento_id = ${id}
      order by coalesce(nullif(btrim(i.nome_comercial), ''), i.nome), ri.id
    `);
    return { ...header, itens: it.rows ?? it };
  }

  // Confirma: lança as entradas no ledger, cria lotes (se validade) e fecha.
  // `semConta` (M3b, a nota do fornecedor pelo Mister): não cria a conta a pagar pela soma dos itens do estoque — quem
  // chama cria as contas pelo TOTAL da nota, uma por parcela (a nota tem item fora do estoque, frete e mais de uma parcela).
  // `destilados` (mig 635): a prova de cada linha de produto marcado como destilado, ou `devolver`, na que volta ao vendedor. Sem uma das duas, a
  // nota não entra.
  async confirmar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    id: string,
    atual: string | null = null,
    opcoes: { semConta?: boolean; destilados?: readonly DestiladoDaNotaDto[] } = {},
  ) {
    const res = await this.db.transaction(async (tx) => {
      // TRAVA a linha antes de ler o status. Sem `for update` isto é check-then-act:
      // dois cliques simultâneos leem 'rascunho' ao mesmo tempo, os dois passam pela
      // guarda e o estoque — mais a CONTA A PAGAR — entra em dobro. Com a trava, o
      // segundo espera, relê a versão nova e cai no "já confirmado".
      const [rec] = await tx
        .select()
        .from(recebimento)
        .where(
          and(eq(recebimento.id, id), eq(recebimento.tenantId, tenantId), condDaLojaDaNota(atual)),
        )
        .for('update');
      if (!rec) throw new NotFoundException('Recebimento não encontrado');
      if (rec.status === 'conferido') {
        throw new BadRequestException('Recebimento já confirmado');
      }
      // A LOJA FÍSICA da entrada (EST-R1-73): a da nota; o rascunho sem loja (de antes da correção) fica com a loja em uso — numa rede
      // em "Todas as lojas", 400 antes de qualquer gravação. A mesma loja vai à nota, ao movimento, ao lote e à conta a pagar.
      const loja = await lojaFisicaDaEntrada(tx, tenantId, rec.unidadeId ?? atual, 'confirmar a nota');
      if (!rec.unidadeId && loja)
        await tx.update(recebimento).set({ unidadeId: loja }).where(and(eq(recebimento.id, id), eq(recebimento.tenantId, tenantId)));

      const itens = await tx
        .select()
        .from(recebimentoItem)
        .where(eq(recebimentoItem.recebimentoId, id));
      const provaDaLinha = new Map((opcoes.destilados ?? []).map((d) => [d.linhaId, d]));
      if ([...provaDaLinha.keys()].some((linha) => !itens.some((it) => it.id === linha)))
        throw new BadRequestException({ statusCode: 400, code: 'LINHA_INVALIDA', message: 'Um dos produtos não é desta nota. Feche e abra a nota de novo.' });
      // O destilado que a loja não aceitou vale zero daqui em diante: não pede prova nem validade, não soma na conta e não segura as outras linhas.
      const devolvidas = itens.filter((it) => provaDaLinha.get(it.id)?.devolver && Number(it.qtdRecebida) > 0);
      await devolverAoVendedor(
        tx, tenantId, id, rec.notaRef,
        devolvidas.map((it) => ({ linhaId: it.id, itemId: it.itemId, quantidade: Number(it.qtdRecebida), chave: provaDaLinha.get(it.id)?.chave })),
      );
      for (const it of devolvidas) it.qtdRecebida = '0';
      // Os números de novo, sobre o que está GRAVADO (EST-R1-41): o rascunho salvo antes da regra (ou por outro caminho) com custo
      // ou quantidade negativos é recusado inteiro, antes de qualquer movimento, lote, custo médio ou conta a pagar.
      conferirNumerosDaNota(itens, true);
      // A régua da validade de novo, na confirmação (EST-R3-01): o rascunho gravado antes da regra (ou por outro caminho) não entra
      // no estoque sem a data, "sem validade" ou "não sei" no produto de validade obrigatória.
      const pendentes = await this.conferirValidades(tx, tenantId, itens);
      // Os insumos da nota TRAVADOS de uma vez, em ordem (EST-D-01): o custo médio de cada um é lido e gravado com
      // ninguém mais dando entrada nele; duas notas com os mesmos insumos em outra ordem não ficam esperando uma a outra.
      const queEntram = itens.filter((it) => Number(it.qtdRecebida) > 0).map((it) => it.itemId);
      await travarInsumos(tx, tenantId, queEntram);
      // O produto AINDA ATIVO, relido depois da trava (lateral do EST-R1-74): a exclusão que terminou com esta nota na fila da trava
      // não recebe estoque — 409 `PRODUTO_EXCLUIDO` com o nome, antes da 1ª gravação (a nota segue aberta).
      await conferirInsumosVivos(tx, tenantId, queEntram, 'confirmar a nota');
      // DESTILADO SÓ COM A NOTA (mig 635): a mesma trava do pedido, antes do 1º movimento. A nota sem produto marcado passa direto.
      const provas = await provasDaEntrada(
        tx, tenantId, { origem: 'recebimento', id },
        itens.filter((it) => Number(it.qtdRecebida) > 0).map((it) => ({ linhaId: it.id, itemId: it.itemId, prova: provaDaLinha.get(it.id) })),
      );
      const entraram: ProvaParaGravar[] = [];
      // CONFIRMAR DE NOVO (MV-9, frente "Movimentações do estoque"): a linha que já entrou e foi desfeita ("Desfazer o recebimento
      // inteiro") volta como o lançamento NOVO da cadeia dela (`ref_id` = o último estorno, `corrige_id` = a raiz), na posição da
      // raiz — a entrada solta bateria no índice único. O custo dela é refeito pelos movimentos e nenhuma conta nova nasce.
      const deNovo = await linhasParaReceberDeNovo(tx, tenantId, 'recebimento_item', itens.filter((it) => Number(it.qtdRecebida) > 0).map((it) => it.id));
      const refazer = new Map<string, { item: string; unidade: string | null; ids: string[] }>();

      let entradas = 0;
      // A CONTA A PAGAR EM CENTAVOS (EST-R4-01, auditoria do Estoque, rodada 4): somava `qtd × custo` em ponto flutuante e
      // gravava `toFixed(2)` — 0,500 kg a R$ 19,99/kg = 9,995, que o float guarda como 9,99499… → R$ 9,99 (o fornecedor cobra
      // R$ 10,00). Cada linha agora é a conta EXATA em decimal, arredondada a centavos meio-para-cima (`centavosDaLinha`, a regra
      // única da venda e do valor do item da nota fiscal), com os TEXTOS do banco (sem passar por float); a conta soma as linhas.
      let valorCentavos = 0;
      for (const [i, it] of itens.entries()) {
        const qtd = Number(it.qtdRecebida);
        const pendente = pendentes[i] === true;
        if (qtd > 0) {
          const custo =
            it.custoUnitario != null ? Number(it.custoUnitario) : null;
          if (custo != null) valorCentavos += centavosDaLinha(it.custoUnitario, it.qtdRecebida);

          // ref = a LINHA do recebimento, não o recebimento. O índice único da mig 024
          // é (tenant, ref_tipo, ref_id, item_id): usando o id do documento, duas linhas
          // do MESMO item na mesma nota colidiriam. Com o id da linha, a idempotência
          // fica garantida pelo banco, não só pela trava acima.
          const cadeia = deNovo.get(it.id);
          let mov: { id: string };
          if (cadeia) {
            mov = { id: randomUUID() };
            await tx.execute(sql`
              insert into movimento_estoque (id, tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id,
                                             corrige_id, data, created_at)
              values (${mov.id}, ${tenantId}, ${cadeia.raiz.unidade_id}::uuid, ${it.itemId}, 'entrada', ${String(qtd)}::numeric,
                      ${custo != null ? String(custo) : null}::numeric, 'recebimento', 'correcao', ${cadeia.ultimoEstorno.id},
                      ${cadeia.raiz.id}, ${rec.data}::date, clock_timestamp())`);
            const k = `${it.itemId}|${cadeia.raiz.unidade_id ?? ''}`;
            const g = refazer.get(k) ?? { item: it.itemId, unidade: cadeia.raiz.unidade_id, ids: [] };
            g.ids.push(mov.id);
            refazer.set(k, g);
          } else {
            [mov] = await tx.insert(movimentoEstoque).values({
              tenantId,
              unidadeId: loja ?? undefined, // a loja da entrada, explícita (EST-R1-73)
              itemId: it.itemId,
              tipo: 'entrada',
              quantidade: String(qtd),
              custoUnitario: custo != null ? String(custo) : undefined,
              motivo: 'recebimento',
              refTipo: 'recebimento_item',
              refId: it.id,
              data: rec.data,
            }).returning({ id: movimentoEstoque.id });
          }
          entradas++;
          entraram.push({ linhaId: it.id, itemId: it.itemId, movimentoId: cadeia ? cadeia.raiz.id : mov.id });

          // O lote também nasce com a validade PENDENTE ("não sei", EST-R3-01): ele recebe a data quando alguém informar. O do destilado nasce
          // sempre, com o número do rótulo: é por ele que se separa a garrafa numa suspeita.
          const loteDoRotulo = provas.get(it.id)?.lote ?? null;
          if (it.validade || pendente || loteDoRotulo) {
            // O lote é da MESMA loja do movimento (EST-D-02 da revisão de 25/11/2026): o gatilho da mig 253 gravou a loja
            // da nota no movimento, mas o lote saía sem loja — e lote sem loja serve a todas, então a venda da filial B
            // consumia o lote que estava na loja A.
            const [mvLoja] = await tx
              .select({ unidadeId: movimentoEstoque.unidadeId })
              .from(movimentoEstoque)
              .where(eq(movimentoEstoque.id, mov.id));
            await tx.insert(lote).values({
              tenantId,
              unidadeId: mvLoja?.unidadeId ?? undefined,
              itemId: it.itemId,
              recebimentoId: id,
              codigo: loteDoRotulo,
              validade: it.validade ?? null,
              validadeIndefinida: !!it.validadeIndefinida,
              validadePendente: pendente,
              quantidade: String(qtd),
              custoUnitario: custo != null ? String(custo) : undefined,
              entrada: rec.data,
            });
          }

          // Custo médio ponderado móvel DA LOJA da nota (mig 257):
          // novo = (saldoAntes×custoMédioAtual + qtd×custoEntrada) / (saldoAntes + qtd)
          // (a linha recebida de novo não pondera aqui: o custo dela é refeito pela cadeia, depois do laço)
          if (custo != null && !cadeia)
            await ponderarCustoDaEntrada(tx, tenantId, mov.id, it.itemId, qtd, custo);
        }
      }
      for (const g of refazer.values()) await refazerCustoDaCorrecao(tx, tenantId, g.item, g.unidade, g.ids);
      await gravarProvas(tx, tenantId, { origem: 'recebimento', id, unidadeId: loja }, atorId, provas, entraram);
      const contaMantida = deNovo.size > 0;

      // Contas a pagar nascem do recebimento (fornecedor + valor) — menos na nota confirmada de novo (a conta da 1ª vale).
      let contaSegurada = false;
      if (!opcoes.semConta && !contaMantida && rec.fornecedorId && valorCentavos > 0) {
        const descricao = `Recebimento ${rec.notaRef ? `NF ${rec.notaRef}` : rec.data}`;
        // Segurada = a conta não entra: o presidente libera (ou descarta) em Financeiro › Contas a pagar.
        if (contasConferidasLigada() && this.contas)
          contaSegurada = await this.contas.segurarAContaDaMercadoria(tx, {
            tenantId, unidadeId: loja, fornecedorId: rec.fornecedorId, descricao, valorCentavos, vencimento: rec.vencimento ?? null, origem: 'recebimento', origemId: id, atorId,
          });
        if (!contaSegurada)
          await tx.insert(tituloFinanceiro).values({
            tenantId,
            unidadeId: loja,
            tipo: 'pagar',
            descricao,
            categoria: 'fornecedor',
            fornecedorId: rec.fornecedorId,
            valor: (valorCentavos / 100).toFixed(2),
            vencimento: rec.vencimento ?? undefined,
            origem: 'recebimento',
            origemId: id,
            criadoPorId: atorId,
          });
      }

      await tx
        .update(recebimento)
        .set({
          status: 'conferido',
          conferidoEm: new Date(),
          conferidoPorId: atorId,
        })
        .where(eq(recebimento.id, id));

      return {
        ok: true, entradas, ...(contaMantida ? { contaMantida: true } : {}), ...(contaSegurada ? { contaSegurada: true } : {}),
        ...(devolvidas.length ? { devolvidas: devolvidas.length } : {}),
      };
    });

    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'recebimento',
      acao: 'confirmou_recebimento',
      entidadeTipo: 'recebimento',
      entidadeId: id,
      detalhe: { entradas: res.entradas, ...(res.devolvidas ? { devolvidas: res.devolvidas } : {}) },
    });
    // Reposição de estoque → o cardápio despausa sozinho os que voltaram a ter insumo.
    this.events.emit('estoque.baixado', { tenantId });
    return res;
  }
}
