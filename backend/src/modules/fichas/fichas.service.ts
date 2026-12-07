import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { entitlement, fichaIngrediente, fichaTecnica, itemConversao, itemEstoque } from '../../db/schema';
import { MODULO_MESMA_EMBALAGEM } from '../../common/embalagem-da-ficha';
import { gravarEntitlement } from '../../common/gravar-entitlement';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { arredondarEstoque, arredondarInformado, CASAS_INFORMADO, chaveUnidade, fatorParaEstoque, porcaoNoRendimento, type Conversao } from '../../common/conversao-unidade';
import { conferirConversoes, unidadeOuPadrao } from '../estoque/unidades';
import {
  custoDaLinhaDaFicha,
  custoTotalFicha,
  fichaAlcancavel,
  fichaComCustoCompleto,
  PROFUNDIDADE_MAXIMA_DA_FICHA,
  profundidadeDaCadeia,
  type FichaCusto,
} from '../../common/regras-negocio';
import { carregarEstruturaDasFichas, carregarFichas, custoPorUnidadeDaFicha, dependenciasDasFichas, mesmaEmbalagemDaEmpresa, rendeEm, travarEstruturaDasFichas, type Rendimento } from './fichas-carga';
import { CreateFichaDto } from './dto/create-ficha.dto';
import { CreateIngredienteDto } from './dto/create-ingrediente.dto';
import { UpdateFichaDto } from './dto/update-ficha.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Margem de perda como vai para o banco: de 0 a 100 (fora disso, 400); 0 ou vazio = sem margem (null).
function margemOuNada(v: number | null | undefined): string | null {
  if (v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new BadRequestException('Margem de perda: informe de 0 a 100%.');
  return n === 0 ? null : String(Math.round(n * 100) / 100);
}
// Rendimento como vai para o banco (EST-C-03 da revisão de 25/11/2026): número, maior que zero e que não vire zero nas 3
// casas da coluna (numeric(12,3)). Antes a API aceitava −1 ou 0: com −1 a venda descartava a baixa do ingrediente e o
// custo por porção ficava negativo; com 0 a conta trocava por 1 em silêncio. O DTO também recusa; aqui é a régua final.
function conferirRendimento(v: unknown): string {
  const n = Number(v);
  if (v == null || !Number.isFinite(n) || n <= 0) throw new BadRequestException('O rendimento tem de ser maior que zero.');
  if (Math.round(n * 1000) / 1000 <= 0) throw new BadRequestException('O rendimento é pequeno demais: use ao menos 0,001.');
  return String(n);
}
// A PORÇÃO como vai para o banco (EST-R1-36 da auditoria do Estoque): a ordem de produção em porções multiplica pela porção NA
// UNIDADE DO RENDIMENTO (`porcaoNoRendimento`). Antes a API gravava "100 g" numa ficha que rende 1 kg sem conferir nada e a ordem
// de uma porção movimentava 100 kg. Tamanho vazio ou 0 = sem porção; negativo, 400; unidade da lista (vazia = a do rendimento) e
// que se converta na do rendimento (medida fixa ou conversão do rendimento), senão 400 — antes de gravar qualquer coisa.
function conferirPorcao(tamanho: unknown, unidade: unknown, rende: Rendimento): { porcaoTamanho: string | null; porcaoUnidade: string | null } {
  const n = Number(tamanho);
  if (tamanho != null && (!Number.isFinite(n) || n < 0))
    throw new BadRequestException('Tamanho da porção: informe um número maior que zero (ou deixe vazio para a ficha sem porção).');
  const porcaoUnidade = unidade == null || String(unidade).trim() === '' ? null : unidadeOuPadrao(unidade, 'Unidade da porção');
  const porcaoTamanho = tamanho == null || n === 0 ? null : String(n);
  if (porcaoTamanho && porcaoNoRendimento(porcaoTamanho, porcaoUnidade, rende.unidade, rende.conversoes) == null)
    throw new BadRequestException(
      `A porção de ${n} ${porcaoUnidade} não se converte em ${rende.unidade}, a unidade em que a ficha rende. Use a mesma medida ` +
        '(kg e grama, litro e ml) ou cadastre a conversão do rendimento.',
    );
  return { porcaoTamanho, porcaoUnidade };
}
// Em que unidade a ficha rende e as conversões dela, como uma régua comparável: mudou, a porção e as linhas das fichas que usam
// esta como sub-receita são refeitas/conferidas de novo.
function assinaturaDoRendimento(r: Rendimento): string {
  return JSON.stringify([chaveUnidade(r.unidade), r.conversoes.map((c) => [chaveUnidade(c.unidadeDe), Number(c.fator), chaveUnidade(c.unidadePara)])]);
}

/**
 * A VERSÃO da composição de uma ficha (EST-R1-81): um resumo das linhas vivas — o id e tudo o que a tela edita em cada uma. A tela
 * guarda a versão que abriu (`versaoComposicao` de GET /fichas) e a devolve junto com os ingredientes; o serviço confere com a de
 * AGORA, lida com a ficha travada. Outra pessoa mudou a composição no meio (acrescentou o queijo): 409, nada se grava. Qualquer
 * escritor de linha (editar, acrescentar, excluir, a reconversão por unidade) muda a versão sem precisar de contador. O nome da linha
 * ligada a produto ou sub-receita não entra: o servidor grava o nome atual dela de qualquer jeito (ERR-231).
 */
export function versaoDaComposicao(linhas: any[]): string {
  const n = (v: unknown) => (v == null || v === '' ? '' : String(Number(v)));
  const partes = linhas
    .map((l) => {
      const ligada = !!(l.subFichaId || l.itemId);
      return JSON.stringify([
        String(l.id),
        l.subFichaId ? '' : String(l.itemId ?? ''),
        String(l.subFichaId ?? ''),
        ligada ? '' : String(l.insumoNome ?? ''),
        n(l.quantidade),
        String(l.unidade ?? ''),
        n(l.fatorCorrecao),
        n(l.custoUnitario),
        !!l.somenteDelivery,
        !!l.somenteBalcao,
        Number(l.ordem) || 0,
      ]);
    })
    .sort();
  return createHash('sha256').update(partes.join('\n')).digest('hex').slice(0, 32);
}

// O INGREDIENTE de uma linha (EST-R1-76): o produto do estoque, a sub-receita ou, na linha escrita à mão, o nome. É por ele que a
// linha que a tela reenvia casa com a gravada (e fica com o mesmo id) e que a opção "Sem pão" acha a linha que ficou no lugar.
function ingredienteDaLinha(l: { itemId?: string | null; subFichaId?: string | null; insumoNome?: string | null }): string {
  if (l.subFichaId) return `sub:${l.subFichaId}`;
  if (l.itemId) return `item:${l.itemId}`;
  return `livre:${String(l.insumoNome ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()}`;
}
const blocoDaLinha = (l: { somenteDelivery?: boolean | null; somenteBalcao?: boolean | null }) =>
  l.somenteDelivery ? 'delivery' : l.somenteBalcao ? 'balcao' : 'ingrediente';

// A composição mudou no meio da edição (EST-R1-81): sai da transação sem gravar nada; quem chama responde 409 com a ficha atual.
class ComposicaoMudou extends Error {}

// custoTotal já resolvido (recursivo, com sub-fichas) → deriva porção, CMV, preço.
function computar(f: any, custoTotal: number) {
  const rendimento = Number(f.rendimento) || 1;
  const custoPorcao = custoTotal / rendimento;
  const precoVenda = f.precoVenda != null ? Number(f.precoVenda) : null;
  const cmv =
    precoVenda && precoVenda > 0 ? (custoPorcao / precoVenda) * 100 : null;
  const metaCmv = f.metaCmv != null ? Number(f.metaCmv) : null;
  // G5: preço sugerido = custo da porção ÷ CMV-alvo (ex.: custo ÷ 0,315 p/ CMV 31,5%).
  const precoSugerido =
    metaCmv && metaCmv > 0 && custoPorcao > 0
      ? custoPorcao / (metaCmv / 100)
      : null;
  // Markup = preço/custo; margem = (preço−custo)/preço. Confusão clássica — mostramos os dois.
  const markup =
    precoVenda && custoPorcao > 0 ? precoVenda / custoPorcao : null;
  const margem =
    precoVenda && precoVenda > 0 ? ((precoVenda - custoPorcao) / precoVenda) * 100 : null;
  return {
    custoTotal: Number(custoTotal.toFixed(2)),
    custoPorcao: Number(custoPorcao.toFixed(2)),
    cmv: cmv != null ? Number(cmv.toFixed(1)) : null,
    precoSugerido: precoSugerido != null ? Number(precoSugerido.toFixed(2)) : null,
    markup: markup != null ? Number(markup.toFixed(2)) : null,
    margem: margem != null ? Number(margem.toFixed(1)) : null,
  };
}

// Custo/CMV nos dois contextos: balcão (padrão, mantém os nomes atuais; ingredientes + embalagem
// do balcão) e delivery (ingredientes + embalagem do delivery). `temCustoDelivery` = os dois custos
// diferem (a UI mostra os dois valores quando true). `custoPorcaoInsumos` = só os ingredientes (EST-R1-39): a ficha que usa esta
// como sub-receita soma, na tela, o custo dela em CADA venda — o do balcão, o do delivery e o só dos ingredientes, como o
// `custoTotalFicha` desce na sub-receita com o mesmo canal (`lib/embalagem-da-ficha.ts › custoDaSubReceitaNoCanal`).
function computarDois(f: any, custoBalcao: number, custoDelivery: number, custoInsumos: number) {
  const balcao = computar(f, custoBalcao);
  const deliv = computar(f, custoDelivery);
  return {
    ...balcao,
    custoTotalDelivery: deliv.custoTotal,
    custoPorcaoDelivery: deliv.custoPorcao,
    cmvDelivery: deliv.cmv,
    margemDelivery: deliv.margem,
    custoPorcaoInsumos: computar(f, custoInsumos).custoPorcao,
    temCustoDelivery: Math.abs(custoDelivery - custoBalcao) > 0.0001,
  };
}

@Injectable()
export class FichasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  // Unidade do insumo escrito à mão (sem produto do estoque nem sub-receita): tem de ser da lista.
  // Conferida ANTES de gravar qualquer coisa — a recusa (400) não pode deixar ficha sem ingredientes.
  private conferirUnidadesLivres(linhas: CreateIngredienteDto[] | undefined) {
    for (const i of linhas ?? [])
      if (!i.subFichaId && !i.itemId) unidadeOuPadrao(i.unidade, `Unidade de "${String(i.insumoNome ?? '').slice(0, 40)}"`);
  }

  // Quantidade, fator de correção e custo de cada linha (EST-R1-53, V109): a quantidade negativa entrava, baixava o custo previsto
  // da ficha e a produção a ignorava (`baixa <= 0`) — o custo mostrado não era o que a produção fazia. Conferidos ANTES de
  // gravar qualquer coisa, em todo caminho que grava linha (criar, editar, acrescentar), também por quem chama o serviço sem
  // passar pelo `ValidationPipe`. Ausente vale o padrão de `valoresDasLinhas` (quantidade 0, fator 1, custo 0).
  private conferirNumerosDasLinhas(linhas: CreateIngredienteDto[] | undefined) {
    for (const i of linhas ?? []) {
      const nome = String(i.insumoNome ?? '').slice(0, 40);
      const lido = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
      const numero = (v: unknown) => (Number.isFinite(lido(v)) ? lido(v) : NaN);
      if (i.quantidade != null && !(numero(i.quantidade) >= 0))
        throw new BadRequestException(`Quantidade de "${nome}": informe um número igual ou maior que zero.`);
      if (i.fatorCorrecao != null && !(numero(i.fatorCorrecao) > 0))
        throw new BadRequestException(`Fator de correção de "${nome}": informe um número maior que zero (1 = sem perda no preparo).`);
      if (i.custoUnitario != null && !(numero(i.custoUnitario) >= 0))
        throw new BadRequestException(`Custo de "${nome}": informe um valor igual ou maior que zero.`);
    }
  }

  // A linha de embalagem é de um canal só: balcão OU delivery. Conferida antes de gravar (400).
  private conferirCanais(linhas: CreateIngredienteDto[] | undefined) {
    for (const i of linhas ?? [])
      if (i.somenteDelivery && i.somenteBalcao)
        throw new BadRequestException(
          `"${String(i.insumoNome ?? '').slice(0, 40)}" está como embalagem do balcão e do delivery ao mesmo tempo. Escolha um dos dois.`,
        );
  }

  // ----- Embalagem: a mesma no balcão e no delivery? (chave da empresa inteira) -----
  // Além da chave, devolve quantas fichas têm cada tipo de embalagem: é o que a tela usa para
  // dizer, antes de a pessoa confirmar, o que muda de conta.
  async embalagemConfig(tenantId: string) {
    const [n] = await this.db
      .select({
        delivery: sql<number>`count(distinct ${fichaIngrediente.fichaId}) filter (where ${fichaIngrediente.somenteDelivery})::int`,
        balcao: sql<number>`count(distinct ${fichaIngrediente.fichaId}) filter (where ${fichaIngrediente.somenteBalcao})::int`,
      })
      .from(fichaIngrediente)
      .innerJoin(fichaTecnica, and(eq(fichaTecnica.id, fichaIngrediente.fichaId), isNull(fichaTecnica.deletedAt)))
      .where(and(eq(fichaIngrediente.tenantId, tenantId), isNull(fichaIngrediente.deletedAt)));
    return {
      mesmaEmbalagem: await mesmaEmbalagemDaEmpresa(this.db, tenantId),
      fichasComEmbalagemDoDelivery: Number(n?.delivery) || 0,
      fichasComEmbalagemDoBalcao: Number(n?.balcao) || 0,
    };
  }

  async setEmbalagemConfig(tenantId: string, mesmaEmbalagem: boolean, ator?: { colaboradorId?: string; categoria?: string } | null) {
    const antes = await mesmaEmbalagemDaEmpresa(this.db, tenantId);
    await gravarEntitlement(this.db, tenantId, MODULO_MESMA_EMBALAGEM, mesmaEmbalagem); // dois salvamentos juntos: ERR-391
    // Muda o custo de balcão e a baixa de estoque de todas as fichas: fica no registro de auditoria.
    if (antes !== mesmaEmbalagem)
      await this.auditoria?.registrar({
        tenantId,
        atorId: ator?.colaboradorId,
        atorPerfil: ator?.categoria,
        tipo: 'estoque',
        acao: 'ficha_mesma_embalagem',
        entidadeTipo: 'empresa',
        entidadeId: tenantId,
        detalhe: { de: antes, para: mesmaEmbalagem },
        origem: 'web',
      });
    return this.embalagemConfig(tenantId);
  }

  async create(tenantId: string, dto: CreateFichaDto, unidadeAtual: string | null = null) {
    this.conferirNumerosDasLinhas(dto.ingredientes);
    this.conferirUnidadesLivres(dto.ingredientes);
    this.conferirCanais(dto.ingredientes);
    // Tudo conferido e convertido ANTES de gravar (EST-C-01 da revisão de 25/11/2026): antes o cabeçalho entrava primeiro
    // e uma recusa das linhas (sub-ficha de outra empresa, unidade sem conversão) deixava uma ficha vazia gravada.
    const rendimentoUnidade = dto.rendimentoUnidade === undefined ? undefined : unidadeOuPadrao(dto.rendimentoUnidade, 'Unidade do rendimento', 'porção');
    const conversoes = conferirConversoes(dto.conversoes) ?? [];
    const porcao = conferirPorcao(dto.porcaoTamanho, dto.porcaoUnidade, rendeEm({ rendimentoUnidade, conversoes }));
    let linhas: CreateIngredienteDto[] = [];
    // Sub-fichas devem existir no tenant (ficha nova não pode fechar ciclo).
    const subs = (dto.ingredientes ?? []).map((i) => i.subFichaId).filter((x): x is string => !!x);
    // Cabeçalho e ingredientes na MESMA transação: ou a ficha entra inteira, ou não entra. A conferência das sub-receitas
    // também, com a estrutura travada (EST-R2-16).
    const f = await this.db.transaction(async (tx) => {
      if (subs.length) {
        await this.travarEstrutura(tx, tenantId);
        const { fichas } = await carregarEstruturaDasFichas(tx, tenantId);
        const validos = new Set(fichas.map((x) => x.id));
        for (const s of subs) {
          if (!validos.has(s)) {
            throw new BadRequestException('Sub-ficha inválida para este tenant.');
          }
        }
        await this.validarProfundidade(tenantId, null, subs, tx);
      }
      if (dto.ingredientes?.length) linhas = await this.linhasParaGravar(tenantId, dto.ingredientes, tx);
      const [nova] = await tx
        .insert(fichaTecnica)
        .values({
          tenantId,
          nome: dto.nome,
          categoria: dto.categoria ?? 'base',
          rendimento: dto.rendimento != null ? conferirRendimento(dto.rendimento) : '1',
          rendimentoUnidade,
          porcaoTamanho: porcao.porcaoTamanho ?? undefined,
          porcaoUnidade: porcao.porcaoUnidade ?? undefined,
          validade: dto.validade,
          precoVenda: dto.precoVenda != null ? String(dto.precoVenda) : undefined,
          metaCmv: dto.metaCmv != null ? String(dto.metaCmv) : undefined,
          margemPerda: margemOuNada(dto.margemPerda),
          conversoes,
          setorId: dto.setorId,
          unidadeId: dto.unidadeId,
          popId: dto.popId,
        })
        .returning();
      if (linhas.length) await tx.insert(fichaIngrediente).values(this.valoresDasLinhas(tenantId, nova.id, linhas));
      return nova;
    });
    return this.getOne(tenantId, f.id, unidadeAtual);
  }

  // Carrega todas as fichas do tenant + ingredientes → mapa p/ custo recursivo (com o custo médio de
  // hoje NESTA loja), e os produtos do estoque feitos na loja (a mesma carga do cadastro do estoque).
  private carregarTudo(tenantId: string, unidadeAtual: string | null = null) {
    return carregarFichas(this.db, tenantId, unidadeAtual);
  }

  // Unidade de estoque e conversões dos produtos ligados às linhas (para converter a quantidade), e o
  // nome atual (o que a linha grava).
  // `db`: a conexão de quem chama — DENTRO de uma transação, o `tx` dela (EST-R1-64, V136). Ler pelo `this.db` ali pedia outra
  // conexão ao pool com a da transação presa: com o pool cheio de gravações de ficha, cada uma esperava uma conexão que só as outras
  // liberariam, e todas caíam pelo tempo de espera do pool.
  async unidadesDosItens(tenantId: string, itemIds: (string | null | undefined)[], db: any = this.db) {
    const ids = [...new Set(itemIds.filter((x): x is string => !!x))];
    const mapa = new Map<string, { unidade: string; conversoes: Conversao[]; nome: string }>();
    if (!ids.length) return mapa;
    const lerItens = () =>
      db
        .select({ id: itemEstoque.id, unidade: itemEstoque.unidadeMedida, nome: itemEstoque.nome })
        .from(itemEstoque)
        .where(and(eq(itemEstoque.tenantId, tenantId), inArray(itemEstoque.id, ids))) as Promise<{ id: string; unidade: string; nome: string }[]>;
    const lerConversoes = () =>
      db
        .select({
          itemId: itemConversao.itemId,
          unidadeDe: itemConversao.unidadeDe,
          fator: itemConversao.fator,
          unidadePara: itemConversao.unidadePara,
        })
        .from(itemConversao)
        .where(and(eq(itemConversao.tenantId, tenantId), inArray(itemConversao.itemId, ids))) as Promise<(Conversao & { itemId: string })[]>;
    // Fora de transação, as duas leituras ao mesmo tempo pelo pool: uma ida ao banco a menos (cada uma custa ~115 ms — ERR-245).
    // Na conexão de uma transação, uma depois da outra (V136).
    const [itens, convs] = db === this.db ? await Promise.all([lerItens(), lerConversoes()]) : [await lerItens(), await lerConversoes()];
    for (const i of itens) mapa.set(i.id, { unidade: i.unidade, conversoes: [], nome: i.nome });
    for (const c of convs) mapa.get(c.itemId)?.conversoes.push(c);
    return mapa;
  }

  // Unidade do rendimento, conversões e rendimento das fichas usadas como SUB-RECEITA: a linha que
  // usa uma delas é gravada na unidade em que ela rende (mig 319). E o nome atual (o que a linha grava).
  // `db`: a conexão de quem chama — o `tx` dentro de uma transação (EST-R1-64, V136).
  async unidadesDasFichas(tenantId: string, fichaIds: (string | null | undefined)[], db: any = this.db) {
    const ids = [...new Set(fichaIds.filter((x): x is string => !!x))];
    const mapa = new Map<string, Rendimento & { nome: string }>();
    if (!ids.length) return mapa;
    const fichas: { id: string; nome: string; rendimentoUnidade: string | null; conversoes: unknown; rendimento: string }[] = await db
      .select({
        id: fichaTecnica.id,
        nome: fichaTecnica.nome,
        rendimentoUnidade: fichaTecnica.rendimentoUnidade,
        conversoes: fichaTecnica.conversoes,
        rendimento: fichaTecnica.rendimento,
      })
      .from(fichaTecnica)
      .where(and(eq(fichaTecnica.tenantId, tenantId), inArray(fichaTecnica.id, ids)));
    for (const f of fichas) mapa.set(f.id, { ...rendeEm(f), nome: f.nome });
    return mapa;
  }

  // A linha chega com a quantidade e o custo NA UNIDADE ESCOLHIDA ("2 unidade" de um bacon em
  // kg, a R$ 0,50 a fatia) e é GRAVADA na unidade do estoque (0,02778 kg, a R$ 36 o kg) — a mesma
  // em que a venda e a produção baixam e em que o custo da ficha é somado. É por isso que nenhuma
  // rotina de baixa precisou mudar. A SUB-RECEITA idem, na unidade em que ela rende (mig 319): "35
  // grama" de um molho que rende 1 kg é gravado 0,035 — antes ficava 35 e contava 35 kg (ERR-229).
  // Linha sem produto ligado, ou com unidade que o produto (ou a sub-receita) não alcança, fica como veio.
  // O NOME gravado na linha ligada é o atual do produto (ou da sub-receita), não o texto que a tela
  // mandou: a ficha aberta antes de alguém renomear o produto mandaria o nome antigo (ERR-231). Quem
  // renomeia depois é coberto pelo gatilho da mig 322, na nuvem.
  // `tx`: a transação que vai gravar as linhas — as leituras saem pela conexão dela, em sequência (EST-R1-64, V136).
  private async linhasParaGravar<T extends CreateIngredienteDto>(tenantId: string, linhas: T[], tx: any): Promise<T[]> {
    const unidades = await this.unidadesDosItens(
      tenantId,
      linhas.map((i) => (i.subFichaId ? null : i.itemId)),
      tx,
    );
    const subs = await this.unidadesDasFichas(tenantId, linhas.map((i) => i.subFichaId), tx);
    return linhas.map((i) => {
      // Insumo escrito à mão (sem produto do estoque nem sub-receita): a unidade é só rótulo, mas
      // sai da MESMA lista do estoque — "un" vira "unidade"; o que não existe é recusado (400).
      if (!i.subFichaId && !i.itemId)
        return { ...i, unidade: unidadeOuPadrao(i.unidade, `Unidade de "${String(i.insumoNome ?? '').slice(0, 40)}"`) };
      const sub = i.subFichaId ? subs.get(i.subFichaId) : undefined;
      const item = !i.subFichaId && i.itemId ? unidades.get(i.itemId) : undefined;
      const nomeAtual = sub?.nome ?? item?.nome;
      if (nomeAtual && nomeAtual !== i.insumoNome) i = { ...i, insumoNome: nomeAtual };
      // Sub-receita sem unidade informada: a do rendimento dela.
      if (sub && !String(i.unidade ?? '').trim()) i = { ...i, unidade: sub.unidade };
      const u = sub ?? item;
      const fator = u ? fatorParaEstoque(i.unidade, u.unidade, u.conversoes) ?? 1 : 1;
      if (fator === 1) return i;
      return {
        ...i,
        quantidade: i.quantidade != null ? arredondarEstoque(Number(i.quantidade) * fator) : i.quantidade,
        custoUnitario: i.custoUnitario != null ? arredondarEstoque(Number(i.custoUnitario) / fator) : i.custoUnitario,
      };
    });
  }

  // Devolve cada linha como a pessoa a informou (quantidade e custo na unidade escolhida) e,
  // ao lado, o que está gravado: a quantidade na unidade do estoque (ou do rendimento da
  // sub-receita). Anexa o nome da sub-ficha.
  private async enriquecer(
    tenantId: string,
    ings: any[],
    nome: Record<string, string>,
    mapa: Record<string, FichaCusto>,
    fichaDoItem: Map<string, string>,
    fichas: any[],
    custoMedio: (itemId: string) => number,
  ) {
    const unidades = await this.unidadesDosItens(tenantId, ings.map((i) => (i.subFichaId ? null : i.itemId)));
    const subs = new Map(fichas.map((f) => [f.id as string, rendeEm(f)]));
    return ings.map((i) => {
      const sub = i.subFichaId ? subs.get(i.subFichaId) : undefined;
      const u = sub ?? (!i.subFichaId && i.itemId ? unidades.get(i.itemId) : undefined);
      const fator = u ? fatorParaEstoque(i.unidade, u.unidade, u.conversoes) ?? 1 : 1;
      // Produto FEITO NA LOJA (mig 314): o custo da linha é o da ficha que o produz — calculado
      // agora, não o que ficou gravado quando a linha foi salva. A sub-receita idem: o custo de uma
      // unidade do rendimento dela, agora.
      const fichaDoItemId = !i.subFichaId && i.itemId ? fichaDoItem.get(i.itemId) ?? null : null;
      const pelaFicha = i.subFichaId ? custoPorUnidadeDaFicha(i.subFichaId, mapa) : fichaDoItemId ? custoPorUnidadeDaFicha(fichaDoItemId, mapa) : 0;
      // A linha ligada ao estoque mostra o custo com que a ficha é somada: o custo médio de hoje. O gravado fica no banco, intacto.
      const medio = !i.subFichaId && i.itemId ? custoMedio(i.itemId) : 0;
      const calculado = pelaFicha > 0 ? pelaFicha : medio > 0 ? custoDaLinhaDaFicha(i.custoUnitario, medio) : 0;
      const custoNoEstoque = calculado > 0 ? calculado : Number(i.custoUnitario);
      return {
        ...i,
        ...(calculado > 0 ? { custoUnitario: String(arredondarInformado(calculado)) } : {}),
        ...(fator === 1
          ? {}
          : {
              quantidade: String(arredondarInformado(Number(i.quantidade) / fator)),
              custoUnitario: String(arredondarInformado(custoNoEstoque * fator)),
            }),
        fichaDoItemId,
        fichaDoItemNome: fichaDoItemId ? nome[fichaDoItemId] ?? null : null,
        quantidadeEstoque: Number(i.quantidade),
        unidadeEstoque: u?.unidade ?? null,
        fatorUnidade: fator,
        subFichaNome: i.subFichaId ? nome[i.subFichaId] ?? null : null,
      };
    });
  }

  // Mapa fichaId → custo por porção (balcão e delivery). Usado por outros módulos
  // (catálogo) p/ derivar o custo de um produto ligado a uma ficha.
  async custoPorPorcao(
    tenantId: string,
    unidadeAtual: string | null = null,
  ): Promise<Record<string, { balcao: number; delivery: number; balcaoCompleto: boolean; deliveryCompleto: boolean }>> {
    const { fichas, mapa, mesmaEmbalagem } = await this.carregarTudo(tenantId, unidadeAtual);
    const out: Record<string, { balcao: number; delivery: number; balcaoCompleto: boolean; deliveryCompleto: boolean }> = {};
    for (const f of fichas) {
      const rend = Number(f.rendimento) || 1;
      out[f.id] = {
        balcao: custoTotalFicha(f.id, mapa, 'balcao', mesmaEmbalagem) / rend,
        delivery: custoTotalFicha(f.id, mapa, 'delivery', mesmaEmbalagem) / rend,
        balcaoCompleto: fichaComCustoCompleto(f.id, mapa, 'balcao', mesmaEmbalagem),
        deliveryCompleto: fichaComCustoCompleto(f.id, mapa, 'delivery', mesmaEmbalagem),
      };
    }
    return out;
  }

  async list(tenantId: string, unidadeAtual: string | null = null) {
    const { fichas, ings, mapa, nome, feitos, fichaDoItem, mesmaEmbalagem, custoMedio } = await this.carregarTudo(tenantId, unidadeAtual);
    const linhas = await this.enriquecer(tenantId, ings, nome, mapa, fichaDoItem, fichas, custoMedio);
    // As linhas GRAVADAS de cada ficha, numa passada, para a versão da composição (EST-R1-81).
    const gravadas = new Map<string, any[]>();
    for (const i of ings) (gravadas.get(i.fichaId) ?? gravadas.set(i.fichaId, []).get(i.fichaId)!).push(i);
    return fichas.map((f) => {
      const fi = linhas
        .filter((i) => i.fichaId === f.id)
        .sort((a, b) => Number(a.ordem) - Number(b.ordem));
      const custoBalcao = custoTotalFicha(f.id, mapa, 'balcao', mesmaEmbalagem);
      const custoDelivery = custoTotalFicha(f.id, mapa, 'delivery', mesmaEmbalagem);
      return {
        ...f,
        versaoComposicao: versaoDaComposicao(gravadas.get(f.id) ?? []),
        ingredientes: fi,
        // Os produtos do estoque que esta ficha PRODUZ (feitos na loja — mig 314).
        produtosFeitos: feitos.filter((p) => p.fichaId === f.id).map((p) => ({ id: p.itemId, nome: p.nome })),
        ...computarDois(f, custoBalcao, custoDelivery, custoTotalFicha(f.id, mapa, 'nenhum', mesmaEmbalagem)),
      };
    });
  }

  async getOne(tenantId: string, id: string, unidadeAtual: string | null = null) {
    const { fichas, ings, mapa, nome, feitos, fichaDoItem, mesmaEmbalagem, custoMedio } = await this.carregarTudo(tenantId, unidadeAtual);
    const f = fichas.find((x) => x.id === id);
    if (!f) throw new NotFoundException('Ficha não encontrada');
    const fi = ings
      .filter((i) => i.fichaId === id)
      .sort((a, b) => Number(a.ordem) - Number(b.ordem));
    const custoBalcao = custoTotalFicha(id, mapa, 'balcao', mesmaEmbalagem);
    const custoDelivery = custoTotalFicha(id, mapa, 'delivery', mesmaEmbalagem);
    return {
      ...f,
      versaoComposicao: versaoDaComposicao(fi),
      ingredientes: await this.enriquecer(tenantId, fi, nome, mapa, fichaDoItem, fichas, custoMedio),
      produtosFeitos: feitos.filter((p) => p.fichaId === id).map((p) => ({ id: p.itemId, nome: p.nome })),
      ...computarDois(f, custoBalcao, custoDelivery, custoTotalFicha(id, mapa, 'nenhum', mesmaEmbalagem)),
    };
  }

  async update(tenantId: string, id: string, dto: UpdateFichaDto, unidadeAtual: string | null = null) {
    await this.getOne(tenantId, id);
    this.conferirNumerosDasLinhas(dto.ingredientes);
    this.conferirUnidadesLivres(dto.ingredientes);
    this.conferirCanais(dto.ingredientes);
    if (dto.rendimentoUnidade !== undefined) unidadeOuPadrao(dto.rendimentoUnidade, 'Unidade do rendimento', 'porção');
    // Conferidas antes de gravar qualquer coisa: a recusa (400) não deixa a ficha pela metade.
    const conversoes = conferirConversoes(dto.conversoes);
    const patch: any = {};
    if (dto.nome !== undefined) patch.nome = dto.nome;
    if (dto.categoria !== undefined) patch.categoria = dto.categoria;
    if (dto.rendimento !== undefined) patch.rendimento = conferirRendimento(dto.rendimento);
    if (dto.rendimentoUnidade !== undefined)
      patch.rendimentoUnidade = unidadeOuPadrao(dto.rendimentoUnidade, 'Unidade do rendimento', 'porção');
    // Tamanho da porção (mig 130): converte porções ↔ rendimento na ordem de produção. Conferido na transação, contra a unidade
    // do rendimento que vai valer (EST-R1-36) — ausente mantém; `null` tira.
    const mexeNaPorcao = dto.porcaoTamanho !== undefined || dto.porcaoUnidade !== undefined;
    if (dto.validade !== undefined) patch.validade = dto.validade;
    if (dto.precoVenda !== undefined)
      patch.precoVenda = dto.precoVenda != null ? String(dto.precoVenda) : null;
    if (dto.metaCmv !== undefined) patch.metaCmv = String(dto.metaCmv);
    // Margem de perda (mig 318): ausente mantém; `null` (ou 0) tira.
    if (dto.margemPerda !== undefined) patch.margemPerda = margemOuNada(dto.margemPerda);
    if (dto.setorId !== undefined) patch.setorId = dto.setorId;
    if (dto.popId !== undefined) patch.popId = dto.popId;
    if (dto.ativo !== undefined) patch.ativo = dto.ativo;
    // Conversões do rendimento (mig 319): ausente mantém; [] tira.
    if (conversoes !== undefined) patch.conversoes = conversoes;
    // Ingredientes (replace-all) quando enviados: TUDO conferido e convertido ANTES de gravar qualquer coisa (ciclo das
    // sub-fichas, produto feito na loja, conversão de cada linha) — a recusa não deixa a ficha pela metade.
    let linhas: CreateIngredienteDto[] | null = null;
    // O ciclo e a profundidade das sub-receitas são conferidos DENTRO da transação, com a estrutura travada (EST-R2-16).
    const conferirEstrutura = async (tx: any) => {
      if (!dto.ingredientes) return;
      const subsNovas = dto.ingredientes.map((i) => i.subFichaId).filter((x): x is string => !!x);
      for (const s of subsNovas) {
        await this.validarSubFicha(tenantId, id, s, tx);
      }
      await this.validarProfundidade(tenantId, id, subsNovas, tx);
      await this.validarProdutosFeitos(
        tenantId,
        id,
        dto.ingredientes.filter((i) => !i.subFichaId && i.itemId).map((i) => i.itemId as string),
        tx,
      );
    };
    const doRegistro = and(eq(fichaTecnica.id, id), eq(fichaTecnica.tenantId, tenantId));
    const colunas = { rendimentoUnidade: fichaTecnica.rendimentoUnidade, conversoes: fichaTecnica.conversoes, rendimento: fichaTecnica.rendimento };
    const mexeNaUnidade = patch.rendimentoUnidade !== undefined || patch.conversoes !== undefined;
    // UMA transação com a ficha TRAVADA (EST-C-01 da revisão de 25/11/2026): cabeçalho, sub-receitas refeitas e a troca
    // dos ingredientes entram juntos ou nada entra. Antes os ingredientes eram apagados e regravados FORA da transação:
    // uma falha ao gravar as linhas novas deixava a ficha SEM ingrediente nenhum (a venda seguinte não baixava nada), e
    // duas edições ao mesmo tempo podiam misturar as linhas das duas. A trava também faz duas edições partirem uma do
    // resultado da outra.
    // As opções de retirar ("Sem pão") cujo ingrediente saiu da ficha neste salvamento (EST-R1-76): a tela avisa.
    let opcoesSemIngrediente: string[] = [];
    let subReceitasAjustadas = 0;
    try {
      subReceitasAjustadas = await this.db.transaction(async (tx) => {
        if (dto.ingredientes) await this.travarEstrutura(tx, tenantId);
        const [antes] = await tx
          .select({ ...colunas, porcaoTamanho: fichaTecnica.porcaoTamanho, porcaoUnidade: fichaTecnica.porcaoUnidade })
          .from(fichaTecnica)
          .where(doRegistro)
          .for('update');
        if (!antes) throw new NotFoundException('Ficha não encontrada');
        // A composição gravada AGORA, com as linhas travadas (EST-R1-81): a tela que abriu a ficha antes de outra pessoa acrescentar
        // o queijo mandava a lista velha e a troca apagava o queijo, sem aviso. Com a versão que a tela abriu, a diferença vira 409
        // ANTES de gravar qualquer coisa (o preço também não entra). A trava da estrutura (acima) e a das linhas seguram quem
        // acrescenta ou exclui um ingrediente até esta troca terminar.
        const atuais: any[] = dto.ingredientes
          ? await tx
              .select()
              .from(fichaIngrediente)
              .where(and(eq(fichaIngrediente.tenantId, tenantId), eq(fichaIngrediente.fichaId, id), isNull(fichaIngrediente.deletedAt)))
              .for('update')
          : [];
        if (dto.ingredientes && dto.versaoComposicao !== undefined && dto.versaoComposicao !== versaoDaComposicao(atuais))
          throw new ComposicaoMudou();
        // A porção (EST-R1-36) conferida também quando a unidade do rendimento ou as conversões MUDAM (EST-R1-91): a ficha que rende
        // 1 kg com porção de 100 g passava a render em litro com a porção intacta, e a ordem de produção (`multiplicadorFicha`, a
        // mesma `porcaoNoRendimento`) recusava toda ordem dela depois. Agora a troca que deixa a porção sem conversão é recusada
        // (400 com o motivo) antes de gravar.
        const rendeDepois = rendeEm({
          rendimentoUnidade: patch.rendimentoUnidade ?? antes.rendimentoUnidade,
          conversoes: patch.conversoes ?? antes.conversoes,
        });
        const mudaARegua = mexeNaUnidade && assinaturaDoRendimento(rendeEm(antes)) !== assinaturaDoRendimento(rendeDepois);
        if (mexeNaPorcao || mudaARegua) {
          const porcao = conferirPorcao(
            dto.porcaoTamanho !== undefined ? dto.porcaoTamanho : antes.porcaoTamanho,
            dto.porcaoUnidade !== undefined ? dto.porcaoUnidade : antes.porcaoUnidade,
            rendeDepois,
          );
          if (mexeNaPorcao) Object.assign(patch, porcao);
        }
        await conferirEstrutura(tx);
        if (dto.ingredientes) linhas = await this.linhasParaGravar(tenantId, dto.ingredientes, tx);
        let ajustadas = 0;
        if (Object.keys(patch).length) {
          // A unidade do rendimento ou as conversões mudaram: as linhas das fichas que usam esta como
          // sub-receita são refeitas na MESMA transação (`reconverterSubReceitas`).
          const [depois] = await tx.update(fichaTecnica).set(patch).where(doRegistro).returning(colunas);
          if (mexeNaUnidade && depois) ajustadas = await this.reconverterSubReceitas(tx, tenantId, id, rendeEm(antes), rendeEm(depois));
        }
        if (linhas) opcoesSemIngrediente = await this.trocarComposicao(tx, tenantId, id, atuais, linhas);
        return ajustadas;
      });
    } catch (e) {
      if (!(e instanceof ComposicaoMudou)) throw e;
      throw new ConflictException({
        code: 'FICHA_ALTERADA',
        message:
          'Outra pessoa mudou os ingredientes desta ficha depois que você a abriu. Nada foi salvo: abra a versão atual, refaça a ' +
          'sua alteração e salve de novo.',
        details: { atual: await this.getOne(tenantId, id, unidadeAtual) },
      });
    }
    return { ...(await this.getOne(tenantId, id, unidadeAtual)), subReceitasAjustadas, opcoesSemIngrediente };
  }

  /**
   * Troca a composição de uma ficha pela lista nova (EST-R1-76), na transação de quem edita, com `atuais` = as linhas vivas lidas e
   * travadas por ela. Antes TODA edição apagava as linhas e gravava outras, com outro id: a opção "Sem pão" do cardápio aponta a
   * LINHA (`complemento_opcao.ficha_ingrediente_id`) e deixava de valer — mudar só o nome da ficha pela tela fazia a venda seguinte
   * com "Sem pão" baixar 1 pão. Agora a linha que continua (o id que a tela abriu, ou o mesmo ingrediente no mesmo bloco) é regravada
   * NO LUGAR, com o mesmo id, e só se algo mudou; a que saiu ganha a exclusão lógica (mig 242: a exclusão desce para o servidor da
   * loja); a nova entra. Depois, as opções que apontavam uma linha que saiu são conciliadas (`conciliarOpcoes`). Devolve os nomes das
   * opções de retirar que ficaram sem o ingrediente na ficha.
   */
  private async trocarComposicao(
    tx: any,
    tenantId: string,
    fichaId: string,
    atuais: any[],
    linhas: CreateIngredienteDto[],
  ): Promise<string[]> {
    const novas = this.valoresDasLinhas(tenantId, fichaId, linhas);
    const livres = new Map<string, any>(atuais.map((a) => [String(a.id), a]));
    const par: (any | null)[] = novas.map(() => null);
    // 1) A linha que a tela abriu (o id que ela devolve), se ainda é o mesmo ingrediente. Na linha escrita à mão o nome pode mudar.
    linhas.forEach((l, idx) => {
      const a = l.id ? livres.get(String(l.id)) : undefined;
      if (!a) return;
      const ligada = !!(a.itemId || a.subFichaId || novas[idx].itemId || novas[idx].subFichaId);
      if (ligada && ingredienteDaLinha(a) !== ingredienteDaLinha(novas[idx])) return; // trocou o ingrediente: é outra linha
      par[idx] = a;
      livres.delete(String(a.id));
    });
    // 2) Sem o id (tela antiga, linha refeita na tela): o mesmo ingrediente no mesmo bloco; depois o mesmo ingrediente.
    const ordenadas = [...atuais].sort((x, y) => Number(x.ordem) - Number(y.ordem) || String(x.id).localeCompare(String(y.id)));
    for (const mesmoBloco of [true, false])
      novas.forEach((nv, idx) => {
        if (par[idx]) return;
        const a = ordenadas.find(
          (x) =>
            livres.has(String(x.id)) &&
            ingredienteDaLinha(x) === ingredienteDaLinha(nv) &&
            (!mesmoBloco || blocoDaLinha(x) === blocoDaLinha(nv)),
        );
        if (!a) return;
        par[idx] = a;
        livres.delete(String(a.id));
      });
    // 3) Gravar: as que saíram, as que mudaram (no lugar) e as novas.
    const sairam = [...livres.keys()];
    if (sairam.length)
      await tx
        .update(fichaIngrediente)
        .set({ deletedAt: new Date() })
        .where(and(eq(fichaIngrediente.tenantId, tenantId), eq(fichaIngrediente.fichaId, fichaId), inArray(fichaIngrediente.id, sairam)));
    const num = (v: unknown) => Number(v);
    const txt = (v: unknown) => (v == null ? '' : String(v));
    const mudam = novas
      .map((nv, idx) => ({ nv, a: par[idx] }))
      .filter(
        ({ nv, a }) =>
          a &&
          (txt(a.itemId) !== txt(nv.itemId) ||
            txt(a.subFichaId) !== txt(nv.subFichaId) ||
            txt(a.insumoNome) !== txt(nv.insumoNome) ||
            num(a.quantidade) !== num(nv.quantidade) ||
            txt(a.unidade) !== txt(nv.unidade) ||
            num(a.fatorCorrecao) !== num(nv.fatorCorrecao) ||
            num(a.custoUnitario) !== num(nv.custoUnitario) ||
            !!a.somenteDelivery !== !!nv.somenteDelivery ||
            !!a.somenteBalcao !== !!nv.somenteBalcao ||
            num(a.ordem) !== num(nv.ordem)),
      );
    // Uma instrução só para todas as que mudaram (o gatilho da mig 242 carimba o `updated_at` e o sync leva a mudança).
    if (mudam.length) {
      const valores = sql.join(
        mudam.map(
          ({ nv, a }) =>
            sql`(${String(a.id)}::uuid, ${nv.itemId ?? null}::uuid, ${nv.subFichaId ?? null}::uuid, ${nv.insumoNome}::text,
                 ${nv.quantidade}::numeric, ${nv.unidade ?? null}::text, ${nv.fatorCorrecao}::numeric, ${nv.custoUnitario}::numeric,
                 ${nv.somenteDelivery}::boolean, ${nv.somenteBalcao}::boolean, ${nv.ordem}::integer)`,
        ),
        sql`, `,
      );
      await tx.execute(sql`
        update ficha_ingrediente fi
           set item_id = v.item_id, sub_ficha_id = v.sub_ficha_id, insumo_nome = v.insumo_nome, quantidade = v.quantidade,
               unidade = v.unidade, fator_correcao = v.fator_correcao, custo_unitario = v.custo_unitario,
               somente_delivery = v.somente_delivery, somente_balcao = v.somente_balcao, ordem = v.ordem
          from (values ${valores}) as v (id, item_id, sub_ficha_id, insumo_nome, quantidade, unidade, fator_correcao, custo_unitario,
                                         somente_delivery, somente_balcao, ordem)
         where fi.id = v.id and fi.tenant_id = ${tenantId} and fi.ficha_id = ${fichaId}`);
    }
    const entram = novas.filter((_, idx) => !par[idx]);
    if (entram.length) await tx.insert(fichaIngrediente).values(entram);
    return this.conciliarOpcoes(tx, tenantId, fichaId, sairam);
  }

  /**
   * As opções de RETIRAR ("Sem pão") que apontam uma linha APAGADA desta ficha (EST-R1-76): passam a apontar a linha viva do MESMO
   * ingrediente, quando há uma só — a linha refeita (ingrediente excluído e acrescentado de novo) volta a valer para a opção. Sem
   * linha do ingrediente na ficha, a opção fica como está (não baixa nada a mais: a linha apagada não sai na venda) e o nome dela
   * volta na lista, para a tela avisar. `sairam` = as linhas que saíram AGORA (as opções delas são as que a tela avisa).
   */
  private async conciliarOpcoes(tx: any, tenantId: string, fichaId: string, sairam: string[]): Promise<string[]> {
    await tx.execute(sql`
      with alvo as (
        select o.id as opcao_id, (array_agg(n.id))[1] as nova, count(n.id) as quantas
          from complemento_opcao o
          join ficha_ingrediente v on v.id = o.ficha_ingrediente_id and v.tenant_id = o.tenant_id
          join ficha_ingrediente n on n.tenant_id = v.tenant_id and n.ficha_id = v.ficha_id and n.deleted_at is null
                                  and n.item_id is not distinct from v.item_id and n.sub_ficha_id is not distinct from v.sub_ficha_id
         where o.tenant_id = ${tenantId} and o.deleted_at is null
           and v.ficha_id = ${fichaId} and v.deleted_at is not null
           and (v.item_id is not null or v.sub_ficha_id is not null)
         group by o.id
      )
      update complemento_opcao o set ficha_ingrediente_id = alvo.nova
        from alvo
       where o.id = alvo.opcao_id and o.tenant_id = ${tenantId} and alvo.quantas = 1`);
    if (!sairam.length) return [];
    const r: any = await tx.execute(sql`
      select distinct o.nome
        from complemento_opcao o
       where o.tenant_id = ${tenantId} and o.deleted_at is null
         and o.ficha_ingrediente_id = any(${`{${sairam.join(',')}}`}::uuid[])
       order by o.nome`);
    return (r.rows ?? r).map((x: any) => String(x.nome));
  }

  /** As linhas convertidas como vão para `ficha_ingrediente` (a mesma forma na criação e na edição). */
  private valoresDasLinhas(tenantId: string, fichaId: string, linhas: CreateIngredienteDto[]) {
    return linhas.map((i, idx) => ({
      tenantId,
      fichaId,
      itemId: i.subFichaId ? undefined : i.itemId,
      subFichaId: i.subFichaId,
      insumoNome: i.insumoNome,
      quantidade: i.quantidade != null ? String(i.quantidade) : '0',
      unidade: i.unidade,
      fatorCorrecao: i.fatorCorrecao != null ? String(i.fatorCorrecao) : '1',
      custoUnitario: i.custoUnitario != null ? String(i.custoUnitario) : '0',
      somenteDelivery: i.somenteDelivery ?? false,
      somenteBalcao: i.somenteBalcao ?? false,
      ordem: i.ordem ?? idx,
    }));
  }

  // A linha de outra ficha que usa ESTA como sub-receita guarda a quantidade na unidade em que esta
  // rende (35 grama de um molho que rende 1 kg = 0,035) e, ao lado, a unidade que a pessoa escolheu.
  // Mudou a unidade do rendimento ou uma conversão (1 saco passa a ser 2 kg): o que a pessoa
  // informou — "35 grama" — continua valendo e a quantidade gravada é refeita. A unidade da linha
  // que deixou de ser alcançada passa a ser a do rendimento, com a MESMA parte da receita (a conta
  // de custo e de baixa não muda). Mesma regra de `estoque.service › reconverterFichas`, para o
  // produto do estoque. Devolve quantas linhas foram regravadas.
  private async reconverterSubReceitas(tx: any, tenantId: string, fichaId: string, antes: Rendimento, depois: Rendimento): Promise<number> {
    if (assinaturaDoRendimento(antes) === assinaturaDoRendimento(depois)) return 0; // salvou sem mexer na unidade nem nas conversões
    const linhas = await tx
      .select({ id: fichaIngrediente.id, unidade: fichaIngrediente.unidade })
      .from(fichaIngrediente)
      .where(and(eq(fichaIngrediente.tenantId, tenantId), eq(fichaIngrediente.subFichaId, fichaId), isNull(fichaIngrediente.deletedAt)));
    // Um UPDATE por unidade usada (são poucas), não um por linha.
    const porUnidade = new Map<string, { unidade: string | null; ids: string[] }>();
    for (const l of linhas) {
      const g = porUnidade.get(chaveUnidade(l.unidade)) ?? { unidade: l.unidade as string | null, ids: [] as string[] };
      g.ids.push(l.id);
      porUnidade.set(chaveUnidade(l.unidade), g);
    }
    let ajustadas = 0;
    for (const g of porUnidade.values()) {
      const fAntes = fatorParaEstoque(g.unidade, antes.unidade, antes.conversoes) ?? 1;
      const fDepois = fatorParaEstoque(g.unidade, depois.unidade, depois.conversoes);
      if (fDepois == null) {
        const escala = depois.rendimento / antes.rendimento;
        await tx
          .update(fichaIngrediente)
          .set({
            unidade: depois.unidade,
            ...(Math.abs(escala - 1) < 1e-12 ? {} : { quantidade: sql`round(${fichaIngrediente.quantidade} * ${String(escala)}::numeric, 15)` }),
          })
          .where(inArray(fichaIngrediente.id, g.ids));
        ajustadas += g.ids.length;
        continue;
      }
      if (Math.abs(fDepois / fAntes - 1) < 1e-12) continue;
      // Volta ao que a pessoa informou (÷ fator antigo, com o mesmo corte da tela) e converte de novo.
      await tx
        .update(fichaIngrediente)
        .set({
          quantidade: sql`round(round(${fichaIngrediente.quantidade} / ${String(fAntes)}::numeric, ${CASAS_INFORMADO}) * ${String(fDepois)}::numeric, 15)`,
        })
        .where(inArray(fichaIngrediente.id, g.ids));
      ajustadas += g.ids.length;
    }
    return ajustadas;
  }

  async remove(tenantId: string, id: string) {
    await this.getOne(tenantId, id);
    await this.db
      .update(fichaTecnica)
      .set({ deletedAt: new Date() })
      .where(and(eq(fichaTecnica.id, id), eq(fichaTecnica.tenantId, tenantId)));
    return { ok: true };
  }

  // Ingrediente que é um produto FEITO NA LOJA (mig 314): a ficha que o produz não pode depender
  // desta — o custo de uma entraria no da outra, em círculo.
  /**
   * Trava a ESTRUTURA das fichas da empresa até o fim da transação (EST-R2-16): as conferências de ciclo e de profundidade
   * leem o desenho de TODAS as fichas e a gravação vem depois — duas ligações conferidas ao mesmo tempo (A→B já existe;
   * uma pessoa liga C→D e outra B→C) passavam cada uma sozinha e juntas deixavam 4 níveis. Com a trava, a segunda espera
   * a primeira gravar e confere já com ela. Trava de transação (some no commit), por empresa — não segura venda nem leitura.
   */
  private async travarEstrutura(tx: any, tenantId: string) {
    await travarEstruturaDasFichas(tx, tenantId); // a mesma do produto feito na loja (`conferirFichaDoProduto`, DP-08)
  }

  private async validarProdutosFeitos(tenantId: string, fichaId: string, itemIds: string[], db: any = this.db) {
    if (!itemIds.length) return;
    const { ings, feitos, fichaDoItem, nome } = await carregarEstruturaDasFichas(db, tenantId);
    const dependencias = dependenciasDasFichas(ings, fichaDoItem);
    for (const itemId of new Set(itemIds)) {
      const feitaPor = fichaDoItem.get(itemId);
      if (!feitaPor) continue;
      const produto = feitos.find((p) => p.itemId === itemId)?.nome ?? 'O produto';
      if (feitaPor === fichaId)
        throw new BadRequestException(`"${produto}" é feito por esta ficha: ele não pode ser ingrediente dela mesma.`);
      if (fichaAlcancavel(feitaPor, fichaId, dependencias))
        throw new BadRequestException(`"${produto}" é feito pela ficha "${nome[feitaPor]}", que depende desta: usá-lo aqui criaria um ciclo de fichas.`);
    }
  }

  // A cadeia de sub-receitas que passa por esta ficha não pode passar de 3 fichas com as sub-receitas `subsNovas` no lugar das
  // de hoje (EST-R1-05; `profundidadeDaCadeia`). `fichaId` null = ficha nova (ninguém a usa ainda).
  private async validarProfundidade(tenantId: string, fichaId: string | null, subsNovas: string[], db: any = this.db) {
    if (!subsNovas.length) return;
    const { fichas, ings } = await carregarEstruturaDasFichas(db, tenantId);
    const vivas = new Set(fichas.map((f) => f.id));
    const subsDeCada: Record<string, string[]> = {};
    for (const i of ings) if (i.subFichaId && vivas.has(i.subFichaId)) (subsDeCada[i.fichaId] ??= []).push(i.subFichaId);
    const n = profundidadeDaCadeia(fichaId ?? '__ficha_nova__', subsNovas, subsDeCada);
    if (n > PROFUNDIDADE_MAXIMA_DA_FICHA) {
      throw new BadRequestException(
        `Fichas dentro de fichas vão até ${PROFUNDIDADE_MAXIMA_DA_FICHA} níveis (a ficha, a sub-receita e a sub-receita dela). Com esta ligação a cadeia ficaria com ${n}.`,
      );
    }
  }

  // Garante que a sub-ficha existe no tenant e que a ligação não cria ciclo.
  private async validarSubFicha(
    tenantId: string,
    fichaId: string,
    subFichaId: string,
    db: any = this.db,
  ) {
    if (subFichaId === fichaId) {
      throw new BadRequestException('Uma ficha não pode ser sub-receita dela mesma.');
    }
    const { fichas, ings, fichaDoItem } = await carregarEstruturaDasFichas(db, tenantId);
    if (!fichas.some((f) => f.id === subFichaId)) {
      throw new BadRequestException('Sub-ficha inválida para este tenant.');
    }
    // Dependências: as sub-receitas E as fichas dos produtos feitos na loja que cada ficha usa.
    const arestas = dependenciasDasFichas(ings, fichaDoItem);
    // Adicionar pai→sub cria ciclo se a sub-ficha já alcança o pai.
    if (fichaAlcancavel(subFichaId, fichaId, arestas)) {
      throw new BadRequestException(
        'Isso criaria um ciclo de fichas (A usa B que usa A).',
      );
    }
  }

  async addIngrediente(
    tenantId: string,
    fichaId: string,
    dto: CreateIngredienteDto,
    unidadeAtual: string | null = null,
  ) {
    await this.getOne(tenantId, fichaId);
    this.conferirNumerosDasLinhas([dto]);
    this.conferirCanais([dto]);
    // Conferência de ciclo/profundidade e gravação na MESMA transação, com a estrutura travada (EST-R2-16).
    await this.db.transaction(async (tx: any) => {
      await this.travarEstrutura(tx, tenantId);
      if (dto.subFichaId) {
        await this.validarSubFicha(tenantId, fichaId, dto.subFichaId, tx);
        const atuais = await tx
          .select({ sub: fichaIngrediente.subFichaId })
          .from(fichaIngrediente)
          .where(and(eq(fichaIngrediente.tenantId, tenantId), eq(fichaIngrediente.fichaId, fichaId), isNull(fichaIngrediente.deletedAt)));
        const subs = atuais.map((x: any) => x.sub).filter((x: any): x is string => !!x);
        await this.validarProfundidade(tenantId, fichaId, [...subs, dto.subFichaId], tx);
      } else if (dto.itemId) await this.validarProdutosFeitos(tenantId, fichaId, [dto.itemId], tx);
      const [linha] = await this.linhasParaGravar(tenantId, [dto], tx);
      await tx.insert(fichaIngrediente).values({
        tenantId,
        fichaId,
        itemId: dto.subFichaId ? undefined : dto.itemId,
        subFichaId: dto.subFichaId,
        insumoNome: linha.insumoNome,
        quantidade: linha.quantidade != null ? String(linha.quantidade) : '0',
        unidade: linha.unidade,
        fatorCorrecao: dto.fatorCorrecao != null ? String(dto.fatorCorrecao) : '1',
        custoUnitario: linha.custoUnitario != null ? String(linha.custoUnitario) : '0',
        somenteDelivery: dto.somenteDelivery ?? false,
        somenteBalcao: dto.somenteBalcao ?? false,
        ordem: dto.ordem ?? 0,
      });
      // O ingrediente que volta à ficha devolve à opção "Sem …" a linha dela (EST-R1-76).
      await this.conciliarOpcoes(tx, tenantId, fichaId, []);
    });
    return this.getOne(tenantId, fichaId, unidadeAtual);
  }

  async removeIngrediente(tenantId: string, id: string) {
    // Soft-delete: a exclusão precisa DESCER para o servidor local (ver mig 242).
    await this.db
      .update(fichaIngrediente)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(fichaIngrediente.id, id),
          eq(fichaIngrediente.tenantId, tenantId),
        ),
      );
    return { ok: true };
  }
}
