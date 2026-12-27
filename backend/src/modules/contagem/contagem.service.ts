import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { consumirLotes } from '../../common/lotes';
import { travarInsumos } from '../../common/trava-do-insumo';
import { CONTOU_MAIS_DO_QUE_A_NOTA, cabeNoQueSaiu, quantoPodeSubir } from '../../common/destilado';
import { AuditoriaService } from '../auditoria/auditoria.service';
import {
  contagemLista,
  contagemListaItem,
  contagemExecucao,
  contagemItem,
  itemEstoque,
  movimentoEstoque,
  colaborador,
} from '../../db/schema';
import {
  AtualizarContagemListaDto,
  CreateContagemListaDto,
  SalvarContagemDto,
} from './dto/create-contagem-lista.dto';
import { condUnidade, condUnidadeOuRede } from '../../common/filtro-unidade';
import { FUSO_OPERACAO, dataNoFusoDaLoja } from '../../common/data';
import { diaAtendido, pendente, venceHoje } from './contagem-recorrencia';
import { acharMarca } from '../estoque/produto-nome';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { diaDaLojaDoEstoque, fusoDaLojaDoEstoque } from '../../common/dia-do-estoque';
import { sqlLeituraComDiferenca } from './diferenca-da-leitura';

/**
 * Por que uma leitura ficou no histórico sem ajustar o estoque (EST-R2-12, EST-R2-13 e EST-R3-07; rodada 4: `movimento_sem_hora`
 * — a leitura sem a hora com movimento desde a abertura — e `ja_contado` — o produto que esta contagem já leu com outro número;
 * mig 635: `destilado_sem_nota` — contou mais garrafas do que as notas cobrem, e destilado só entra com a chave da nota).
 */
export type MotivoDaRecontagem =
  | 'leitura_mais_nova' | 'movimento_entre_marcas' | 'movimento_na_hora' | 'movimento_sem_hora' | 'ja_contado' | typeof CONTOU_MAIS_DO_QUE_A_NOTA;

/**
 * A margem do relógio da leitura (EST-R3-07): a tela que corrige a hora pelo servidor manda a incerteza dela; sem isso (a tela
 * antiga, com o relógio do aparelho), 1 min para cada lado — o aparelho 35 s atrasado punha a leitura ANTES da venda e a venda
 * descontava duas vezes (10 → 6 em vez de 8).
 */
export const MARGEM_SEM_RELOGIO_MS = 60_000;

/** A agenda de uma lista (gravada ou pedida) na forma que se compara: o dia só da recorrência dele, a hora em HH:MM. */
export function agendaDaLista(x: {
  recorrencia?: string | null;
  diaSemana?: number | null;
  diaMes?: number | null;
  hora?: string | null;
  delegadoId?: string | null;
  enviarKds?: boolean | null;
  enviarDashboard?: boolean | null;
}) {
  const recorrencia = x.recorrencia ?? 'semanal';
  return {
    recorrencia,
    diaSemana: recorrencia === 'semanal' ? (x.diaSemana ?? null) : null,
    diaMes: recorrencia === 'mensal' ? (x.diaMes ?? null) : null,
    hora: x.hora ? String(x.hora).slice(0, 5) : null,
    delegadoId: x.delegadoId ?? null,
    enviarKds: x.enviarKds ?? true,
    enviarDashboard: x.enviarDashboard ?? true,
  };
}
const mesmaAgenda = (a: ReturnType<typeof agendaDaLista>, b: ReturnType<typeof agendaDaLista>) =>
  (Object.keys(a) as (keyof typeof a)[]).every((k) => a[k] === b[k]);

/** A leitura que a contagem já guardou é a MESMA que chega agora (o mesmo número e, por marca, o mesmo detalhe)? */
function mesmaLeitura(
  guardada: { contado: unknown; porMarca: unknown },
  contado: unknown,
  porMarca: Record<string, number> | null,
): boolean {
  if (Math.abs(Number(guardada.contado) - Number(contado)) > 1e-9) return false;
  const antes = guardada.porMarca && typeof guardada.porMarca === 'object' ? (guardada.porMarca as Record<string, number>) : null;
  if (!antes || !porMarca) return true; // o mesmo total e só um dos lados com o detalhe: o estoque é o mesmo — a mesma leitura
  const marcas = new Set([...Object.keys(antes), ...Object.keys(porMarca)]);
  return [...marcas].every((m) => Math.abs((Number(antes[m]) || 0) - (Number(porMarca[m]) || 0)) <= 1e-9);
}

/** Relógio de parede (dia AAAA-MM-DD e HH:MM) de um instante no fuso da loja; fuso inválido → o da operação. */
function relogioDaLoja(d: Date, fuso: string | null): { dia: string; hhmm: string } {
  const tz = fuso || FUSO_OPERACAO;
  try {
    return {
      dia: d.toLocaleDateString('en-CA', { timeZone: tz }),
      hhmm: d.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).slice(0, 5),
    };
  } catch {
    return relogioDaLoja(d, FUSO_OPERACAO);
  }
}
export function margemDaLeitura(margemRelogioMs: unknown): number {
  const m = Number(margemRelogioMs);
  if (margemRelogioMs == null || !Number.isFinite(m)) return MARGEM_SEM_RELOGIO_MS;
  return Math.min(600_000, Math.max(1_000, Math.round(m)));
}

/** Criar a lista em "Todas as lojas" numa empresa de várias lojas (EST-R1-65): a loja do topo é quem diz de qual estoque ela é. */
export const MSG_CONTAGEM_ESCOLHA_A_LOJA = 'Escolha a loja no topo da tela para criar a lista de contagem — cada loja tem o próprio estoque.';
/** Contar (ou salvar) a lista antiga SEM loja numa empresa de várias lojas (EST-R1-65): o saldo dela seria a soma das filiais. */
export const MSG_CONTAGEM_LISTA_SEM_LOJA =
  'Esta lista é de todas as lojas e cada loja tem o próprio estoque: escolha a loja no topo da tela e crie a lista de contagem nela.';
/** Criar ou editar a lista sem nenhum produto que ainda vale (excluído, de outra loja): a lista nunca fica vazia (EST-R1-59). */
export const MSG_CONTAGEM_SEM_PRODUTO = 'Escolha ao menos um produto desta loja.';
/** A mesma chave de intenção reenviada com OUTRA loja no topo (EST-R1-58): a lista daquela loja não volta para esta. */
export const MSG_CONTAGEM_LISTA_DE_OUTRA_LOJA =
  'Esta lista já tinha sido criada em outra loja (a loja do topo mudou com a gaveta aberta). Nada foi gravado nesta loja: clique em "Criar lista" de novo para criá-la aqui.';
/** A chave de uma lista criada e depois EXCLUÍDA (decisão do dono "Reenvio após exclusão de lista", a recomendada). */
export const MSG_CONTAGEM_LISTA_EXCLUIDA = 'Esta lista foi criada e depois excluída. Para usar de novo, crie outra.';
/** Editar os produtos da lista: outro gestor mudou o conjunto enquanto esta gaveta editava (EST-R1-93) — 409 com o gravado. */
export const MSG_CONTAGEM_LISTA_MUDOU =
  'Outro gestor mudou os produtos desta lista enquanto você editava. A gaveta mostra os produtos gravados agora: refaça a sua mudança e salve de novo.';
/** Editar os produtos sem o conjunto que a gaveta abriu (a tela de antes do EST-R1-93): sem ele não se sabe o que ela apagaria. */
export const MSG_CONTAGEM_LISTA_TELA_ANTIGA = 'Esta tela está desatualizada: recarregue a página e edite a lista de novo.';
/** Abrir a contagem de uma lista cujos produtos foram TODOS excluídos do estoque (EST-R1-75): nada a contar. */
export const MSG_CONTAGEM_SEM_PRODUTO_ATIVO = 'Os produtos desta lista foram excluídos do estoque: edite a lista e escolha os produtos a contar.';
/** A leitura de um produto excluído do estoque DEPOIS que a contagem abriu (EST-R1-75): recusada antes de gravar, com o nome. */
export function msgProdutoExcluidoNaContagem(nomes: string[]): string {
  const lista = nomes.map((n) => `"${n}"`);
  const quem = lista.length > 1 ? `${lista.slice(0, -1).join(', ')} e ${lista[lista.length - 1]}` : (lista[0] ?? 'O produto');
  return lista.length > 1
    ? `${quem} foram excluídos do estoque depois que esta contagem abriu: apague a leitura deles e salve de novo. Nada foi gravado.`
    : `${quem} foi excluído do estoque depois que esta contagem abriu: apague a leitura dele e salve de novo. Nada foi gravado.`;
}

@Injectable()
export class ContagemService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly events: EventEmitter2,
    private readonly auditoria: AuditoriaService,
  ) {}

  // Saldo (ledger) por item, para o snapshot da contagem.
  // Loja da lista de contagem. A contagem é de UMA loja: saldo, movimento durante a
  // contagem e saldo no instante são todos dela (mig 253).
  // `db` = o banco ou a TRANSAÇÃO em curso (V136, achado de passagem da rodada 6 do Estoque): dentro de `db.transaction(tx)`, a
  // leitura por `this.db` pedia OUTRA conexão ao pool com a da transação presa — num pool de 2, três gravações juntas travavam.
  private async lojaDaLista(tenantId: string, listaId: string, db: any = this.db): Promise<string | null> {
    const [l] = await db
      .select({ unidadeId: contagemLista.unidadeId })
      .from(contagemLista)
      .where(and(eq(contagemLista.id, listaId), eq(contagemLista.tenantId, tenantId)));
    return l?.unidadeId ?? null;
  }

  // A CONTAGEM É DE UMA LOJA (EST-R1-65 da auditoria do Estoque, rodada 1 — V17, V86): numa empresa de VÁRIAS lojas, a lista criada
  // em "Todas as lojas" ficava sem loja; a abertura somava o saldo das filiais (10 kg na A + 20 kg na B = 30 kg) e a contagem de
  // 10 kg lançava −20 kg SEM loja — nenhuma filial era corrigida, a A seguia com 10 e a B com 20, e o total da rede caía para 10.
  // Agora criar exige a loja (a do topo, conferida na empresa — ERR-428) e a lista antiga sem loja não abre nem salva contagem (a
  // recusa antes de gravar qualquer coisa, de novo dentro da transação que grava). A loja da contagem continua em
  // `contagem_lista.unidade_id` (é ela que o ajuste, o movimento durante a contagem e as Movimentações leem). Empresa de UMA loja: a
  // sessão chega sem loja (o `UnidadeUnicaInterceptor` zera o filtro) e segue como antes — a lista sem loja é a da única loja e o
  // gatilho da mig 253 grava a loja no ajuste. `db` = o banco ou a transação em curso (V136).
  private async quantasLojas(db: any, tenantId: string): Promise<number> {
    const r: any = await db.execute(sql`select count(*)::int as n from unidade where tenant_id = ${tenantId} and deleted_at is null`);
    return Number((r.rows ?? r)[0]?.n ?? 0);
  }

  /** A lista SEM loja numa empresa de várias lojas não abre nem salva contagem (EST-R1-65): 400 com o motivo, nada gravado. */
  private async recusarListaSemLoja(db: any, tenantId: string, unidadeId: string | null | undefined): Promise<void> {
    if (unidadeId) return;
    if ((await this.quantasLojas(db, tenantId)) > 1)
      throw new BadRequestException({ statusCode: 400, code: 'CONTAGEM_LISTA_SEM_LOJA', message: MSG_CONTAGEM_LISTA_SEM_LOJA });
  }

  /**
   * A loja em que a lista NOVA nasce (EST-R1-65): a do topo, se é desta empresa; sem ela, só a empresa de uma loja (a lista sem loja
   * é a da única loja, como antes). "Todas as lojas" numa empresa de várias → 400 "Escolha a loja…".
   */
  private async lojaDaListaNova(tenantId: string, atual: string | null): Promise<string | null> {
    if (atual) {
      const r: any = await this.db.execute(
        sql`select 1 from unidade where id::text = ${atual} and tenant_id = ${tenantId} and deleted_at is null`,
      );
      if (!(r.rows ?? r).length)
        throw new BadRequestException({ statusCode: 400, code: 'CONTAGEM_ESCOLHA_A_LOJA', message: 'Loja não encontrada nesta empresa: escolha a loja no topo da tela.' });
      return atual;
    }
    if ((await this.quantasLojas(this.db, tenantId)) > 1)
      throw new BadRequestException({ statusCode: 400, code: 'CONTAGEM_ESCOLHA_A_LOJA', message: MSG_CONTAGEM_ESCOLHA_A_LOJA });
    return null;
  }

  // `db` = o banco ou a TRANSAÇÃO em curso (V136): a abertura lê os saldos pela conexão que travou a lista.
  private async saldos(tenantId: string, itemIds: string[], unidadeId: string | null = null, db: any = this.db) {
    const map = new Map<string, number>();
    if (!itemIds.length) return map;
    const res: any = await db.execute(sql`
      select item_id as "itemId",
             coalesce(sum(case tipo when 'entrada' then quantidade
               when 'saida' then -quantidade else quantidade end), 0) as saldo
      from movimento_estoque
      where tenant_id = ${tenantId} and item_id in ${itemIds}
        ${unidadeId ? sql`and unidade_id = ${unidadeId}` : sql``}
      group by item_id
    `);
    for (const r of res.rows ?? res) map.set(r.itemId, Number(r.saldo));
    return map;
  }

  // A LISTA E OS PRODUTOS DELA NUMA TRANSAÇÃO SÓ, com a chave da intenção (EST-R3-10 da auditoria do Estoque, rodada 3): antes o
  // cabeçalho era gravado sozinho e a falha nos produtos deixava a lista vazia; o reenvio criava outra com o mesmo nome. Agora entra
  // tudo ou nada, e a mesma chave (uma por gaveta "Nova lista") devolve a lista já criada — com outro nome ou outros produtos, 409.
  async createLista(tenantId: string, dto: CreateContagemListaDto, atual: string | null = null) {
    // A loja da lista, ANTES de qualquer gravação (EST-R1-65): em "Todas as lojas" numa empresa de várias, 400 "Escolha a loja…".
    const loja = await this.lojaDaListaNova(tenantId, atual);
    const chave = typeof dto.chave === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(dto.chave) ? dto.chave : null;
    const id = chave ? uuidDeChave('contagem-lista', tenantId, chave) : undefined;
    return this.db.transaction(async (tx) => {
      // OS PRODUTOS QUE VALEM, LIDOS NA TRANSAÇÃO QUE GRAVA (EST-R1-59 da auditoria do Estoque, rodada 1): antes eram lidos pelo
      // `this.db` ANTES da transação e a lista nova sem nenhum produto válido (o único escolhido excluído no meio, ou já excluído
      // quando a gaveta mandou) era gravada VAZIA — os vínculos só entravam "se houvesse". Agora a leitura trava os produtos contra a
      // exclusão até o fim (`for share`: a exclusão é um `update` — `for key share` não a seguraria; em ordem de id, como a
      // `travarInsumos` — V114) e a lista nova sem produto é recusada como a edição já fazia (a transação desfaz o cabeçalho).
      // Só itens do tenant (e da loja da lista): insumo da loja OU compartilhado — com estoque por loja, a loja precisa poder contar
      // o insumo de cadastro compartilhado (o saldo dele é dela).
      const validos = (
        await tx
          .select({ id: itemEstoque.id })
          .from(itemEstoque)
          .where(
            and(
              eq(itemEstoque.tenantId, tenantId),
              condUnidadeOuRede(itemEstoque.unidadeId, loja),
              inArray(itemEstoque.id, dto.itemIds),
              isNull(itemEstoque.deletedAt),
            ),
          )
          .orderBy(itemEstoque.id)
          .for('share')
      ).map((i) => i.id);
      const [lista] = await tx
        .insert(contagemLista)
        .values({
          ...(id ? { id } : {}),
          tenantId,
          unidadeId: loja,
          nome: dto.nome,
          recorrencia: dto.recorrencia ?? 'semanal',
          diaSemana: dto.diaSemana,
          diaMes: dto.diaMes,
          hora: dto.hora,
          delegadoId: dto.delegadoId,
          enviarKds: dto.enviarKds ?? true,
          enviarDashboard: dto.enviarDashboard ?? true,
        })
        .onConflictDoNothing({ target: contagemLista.id })
        .returning();
      if (!lista) {
        // A mesma intenção de novo (a resposta se perdeu): devolve a lista já criada, se é a mesma.
        const [ja] = await tx.select().from(contagemLista).where(and(eq(contagemLista.id, id!), eq(contagemLista.tenantId, tenantId)));
        // A LOJA também é a intenção (EST-R1-58 da auditoria do Estoque, rodada 1 — V149): a chave não leva a loja, e a gaveta que
        // ficou aberta enquanto a loja do topo mudou mandava a chave pendente da loja A com a sessão na B — a repetição devolvia a
        // lista da A (e o 409 do conteúdo diferente, os dados dela) como se fosse desta loja. Agora a lista gravada em OUTRA loja
        // recusa com 409 próprio, sem os dados dela; a tela libera a chave (4xx) e o próximo "Criar lista" nasce nesta loja.
        if (ja && (ja.unidadeId ?? null) !== (loja ?? null))
          throw new ConflictException({ statusCode: 409, code: 'LISTA_DE_OUTRA_LOJA', message: MSG_CONTAGEM_LISTA_DE_OUTRA_LOJA });
        // A LISTA CRIADA E DEPOIS EXCLUÍDA (decisão do dono "Reenvio após exclusão de lista", auditoria do Estoque R1 de 06/12/2026 —
        // a recomendada): a repetição da chave devolvia a lista excluída como "criada" (a tela dizia sucesso e a lista não aparecia).
        // Agora 409 próprio, sem os dados dela, e nada é recriado: a tela mostra o aviso e esquece a chave (4xx); o próximo "Criar
        // lista" leva chave nova e cria outra.
        if (ja?.deletedAt) throw new ConflictException({ statusCode: 409, code: 'LISTA_EXCLUIDA', message: MSG_CONTAGEM_LISTA_EXCLUIDA });
        const itensJa = ja
          ? (await tx.select({ itemId: contagemListaItem.itemId }).from(contagemListaItem).where(eq(contagemListaItem.listaId, ja.id))).map((x) => x.itemId)
          : [];
        // A AGENDA também é a intenção (EST-R3-10 da auditoria do Estoque, rodada 4): a resposta se perdia, a pessoa mudava a
        // diária das 15h com KDS para semanal às 18h30 sem KDS e mandava de novo — a repetição dizia "sucesso" com a agenda antiga.
        // Agora o conteúdo diferente recusa com 409 e devolve o que ficou gravado (a gaveta mostra e passa a editar a lista).
        const mesma =
          !!ja &&
          ja.nome === dto.nome &&
          itensJa.length === validos.length &&
          validos.every((v) => itensJa.includes(v)) &&
          mesmaAgenda(agendaDaLista(ja), agendaDaLista(dto));
        if (!mesma)
          throw new ConflictException({
            statusCode: 409,
            code: 'LISTA_JA_CRIADA',
            message: 'Esta lista já foi criada com outros dados (nome, produtos ou agenda). A gaveta mostra o que ficou gravado: confira e salve as mudanças, se quiser.',
            details: ja ? { lista: { id: ja.id, nome: ja.nome, ...agendaDaLista(ja), itemIds: itensJa } } : undefined,
          });
        return { ...ja, itens: itensJa.length, repetida: true };
      }
      // Lista NOVA sem nenhum produto que ainda vale (EST-R1-59): a mesma recusa da edição; o `throw` desfaz o cabeçalho gravado.
      if (!validos.length) throw new BadRequestException(MSG_CONTAGEM_SEM_PRODUTO);
      await tx.insert(contagemListaItem).values(validos.map((itemId) => ({ tenantId, listaId: lista.id, itemId })));
      return { ...lista, itens: validos.length };
    });
  }

  async listListas(tenantId: string, atual: string | null = null) {
    const listas = await this.db
      .select()
      .from(contagemLista)
      .where(and(eq(contagemLista.tenantId, tenantId), condUnidade(contagemLista.unidadeId, atual), isNull(contagemLista.deletedAt)))
      .orderBy(contagemLista.nome);
    // produtos de cada lista + última execução por lista (em memória). Os ids vão junto: a tela
    // de edição abre com os produtos da lista já marcados.
    const ids = listas.map((l) => l.id);
    const linhas = ids.length
      ? await this.db
          .select({ listaId: contagemListaItem.listaId, itemId: contagemListaItem.itemId })
          .from(contagemListaItem)
          .where(inArray(contagemListaItem.listaId, ids))
      : [];
    const itensDe = new Map<string, string[]>();
    for (const x of linhas) itensDe.set(x.listaId, [...(itensDe.get(x.listaId) ?? []), x.itemId]);
    // Nome do responsável (do MESMO tenant).
    const delegados = [...new Set(listas.map((l) => l.delegadoId).filter((d): d is string => !!d))];
    const nomes = delegados.length
      ? await this.db
          .select({ id: colaborador.id, nome: colaborador.nome })
          .from(colaborador)
          .where(and(eq(colaborador.tenantId, tenantId), inArray(colaborador.id, delegados)))
      : [];
    const nomeDe = new Map(nomes.map((c) => [c.id, c.nome]));
    const execs = ids.length
      ? await this.db
          .select({
            listaId: contagemExecucao.listaId,
            data: contagemExecucao.data,
            status: contagemExecucao.status,
            concluidaEm: contagemExecucao.concluidaEm,
          })
          .from(contagemExecucao)
          .where(inArray(contagemExecucao.listaId, ids))
          .orderBy(desc(contagemExecucao.data), sql`${contagemExecucao.concluidaEm} desc nulls last`)
      : [];
    // A última contagem CONCLUÍDA de cada lista (DP-03 da conferência da R2, vizinho A): a execução aberta e abandonada não tira
    // a lista de "Nunca contada".
    const ultima = new Map<string, any>();
    for (const e of execs) if (e.status === 'concluida' && !ultima.has(e.listaId)) ultima.set(e.listaId, e);
    // EST-R2-20 e DP-03 (auditoria do Estoque, rodada 2): "para hoje" é a lista que VENCEU — hoje ou num dia que passou sem
    // contagem — e não tem contagem concluída desde esse dia (`contagem-recorrencia.ts`, a mesma regra do "Hora de contar").
    // Antes a semanal contada há 3 meses (ou que perdeu o dia) aparecia "Em dia", e a mensal do dia 31 nunca vencia em
    // novembro. O dia é o da LOJA da lista (EST-R6-03, auditoria do Estoque, rodada 6), o mesmo que a execução grava em `data`: o
    // `hojeISO()` era o de São Paulo — às 23h30 de 31/12 em Manaus a diária concluída às 22h50 voltava a "para hoje" (01/01 em São
    // Paulo). O fuso pela régua do ajuste (`fusoDaLojaDoEstoque`: a loja da lista; sem ela, a única loja da empresa), lido uma vez
    // por loja; o dia da criação no mesmo fuso.
    const agora = new Date();
    const fusoDe = new Map<string | null, string | null>();
    for (const u of new Set(listas.map((l) => l.unidadeId ?? null))) fusoDe.set(u, await fusoDaLojaDoEstoque(this.db, tenantId, u));
    return listas.map((l) => {
      const fuso = fusoDe.get(l.unidadeId ?? null) ?? null;
      const hoje = dataNoFusoDaLoja(agora, fuso);
      // O dia que a última concluída ATENDE (a `data`, o dia da loja na abertura) — a mesma régua do lembrete (EST-R1-94) — e, à
      // parte, o dia da loja em que ela foi CONCLUÍDA: a que virou o dia (23h50 → 00h10) a tela diz "concluída em … · vale para …".
      const u = ultima.get(l.id);
      const ultimaConcluida = diaAtendido(u?.data);
      return {
        ...l,
        itens: (itensDe.get(l.id) ?? []).length,
        itemIds: itensDe.get(l.id) ?? [],
        delegadoNome: l.delegadoId ? (nomeDe.get(l.delegadoId) ?? null) : null,
        ultimaContagem: ultimaConcluida,
        ultimaConcluidaNoDia: u?.concluidaEm ? dataNoFusoDaLoja(new Date(u.concluidaEm), fuso) : null,
        previstaHoje: venceHoje(l, hoje),
        pendenteHoje: pendente(l, hoje, ultimaConcluida, l.createdAt ? dataNoFusoDaLoja(new Date(l.createdAt), fuso) : null),
      };
    });
  }

  // Edita a lista: nome, recorrência, horário, responsável, avisos e os produtos (troca o
  // conjunto). As contagens já feitas não mudam — guardam os produtos que tinham na hora.
  //
  // SÓ O QUE MUDOU (EST-R1-93 da auditoria do Estoque, rodada 1 de 06/12/2026 — V16, V64): antes o PATCH gravava o corpo inteiro e
  // trocava sempre os produtos. Dois gestores abriam a lista com 2 produtos; o 1º incluía um 3º; o 2º, mudando só o horário 08h →
  // 09h no formulário velho, mandava os 2 produtos que tinha aberto — as duas gravações davam sucesso e a lista voltava a 2. Agora o
  // campo ausente mantém o gravado, e trocar os produtos exige o conjunto que a gaveta abriu (`itemIdsAntes`): com a LISTA travada,
  // o conjunto gravado diferente dele é 409 `LISTA_MUDOU` com o que está gravado, antes de substituir. A tela antiga (que manda os
  // produtos sem `itemIdsAntes`) recebe 400 "recarregue": sem a versão não se sabe se ela apagaria a inclusão de outro gestor.
  async updateLista(tenantId: string, id: string, dto: AtualizarContagemListaDto, atual: string | null = null) {
    const daLista = and(
      eq(contagemLista.id, id),
      eq(contagemLista.tenantId, tenantId),
      condUnidade(contagemLista.unidadeId, atual),
      isNull(contagemLista.deletedAt),
    );
    const dado = (v: unknown) => v !== undefined;
    if (dado(dto.itemIds) && !dado(dto.itemIdsAntes))
      throw new BadRequestException({ statusCode: 400, code: 'CONTAGEM_LISTA_TELA_ANTIGA', message: MSG_CONTAGEM_LISTA_TELA_ANTIGA });
    return this.db.transaction(async (tx) => {
      // A LISTA TRAVADA antes de comparar (a 2ª edição espera a 1ª e lê o conjunto que ela deixou).
      const [antes] = await tx.select().from(contagemLista).where(daLista).for('update');
      if (!antes) throw new NotFoundException('Lista não encontrada');
      let itens: number | null = null;
      let validos: string[] | null = null;
      if (dado(dto.itemIds)) {
        const gravados = (
          await tx
            .select({ itemId: contagemListaItem.itemId })
            .from(contagemListaItem)
            .where(and(eq(contagemListaItem.tenantId, tenantId), eq(contagemListaItem.listaId, id)))
        ).map((x) => String(x.itemId));
        const conjunto = (ids: string[]) => [...new Set(ids.map((x) => String(x).toLowerCase()))].sort().join('|');
        if (conjunto(gravados) !== conjunto(dto.itemIdsAntes ?? []))
          throw new ConflictException({
            statusCode: 409,
            code: 'LISTA_MUDOU',
            message: MSG_CONTAGEM_LISTA_MUDOU,
            details: { lista: { id: antes.id, nome: antes.nome, ...agendaDaLista(antes), itemIds: gravados } },
          });
        // Só produtos do tenant, da loja DA LISTA ou compartilhados (a mesma regra da criação) — lidos e travados NA transação que
        // troca os vínculos, como na criação (EST-R1-59): o produto excluído no meio não fica como o único da lista.
        validos = (
          await tx
            .select({ id: itemEstoque.id })
            .from(itemEstoque)
            .where(
              and(
                eq(itemEstoque.tenantId, tenantId),
                condUnidadeOuRede(itemEstoque.unidadeId, antes.unidadeId),
                inArray(itemEstoque.id, dto.itemIds!),
                isNull(itemEstoque.deletedAt),
              ),
            )
            .orderBy(itemEstoque.id)
            .for('share')
        ).map((i) => i.id);
        if (!validos.length) throw new BadRequestException(MSG_CONTAGEM_SEM_PRODUTO);
      }
      const set: Partial<typeof contagemLista.$inferInsert> = { updatedAt: new Date() };
      if (dado(dto.nome)) set.nome = dto.nome;
      // A agenda: o dia só da recorrência dele (o aviso é por ele) — refeita quando a recorrência ou um dia vem.
      if (dado(dto.recorrencia) || dado(dto.diaSemana) || dado(dto.diaMes)) {
        const recorrencia = dto.recorrencia ?? antes.recorrencia;
        const diaSemana = dado(dto.diaSemana) ? dto.diaSemana : antes.diaSemana;
        const diaMes = dado(dto.diaMes) ? dto.diaMes : antes.diaMes;
        set.recorrencia = recorrencia;
        set.diaSemana = recorrencia === 'semanal' ? (diaSemana ?? null) : null;
        set.diaMes = recorrencia === 'mensal' ? (diaMes ?? null) : null;
      }
      if (dado(dto.hora)) set.hora = dto.hora ?? null;
      if (dado(dto.delegadoId)) set.delegadoId = dto.delegadoId ?? null;
      if (dado(dto.enviarKds)) set.enviarKds = dto.enviarKds;
      if (dado(dto.enviarDashboard)) set.enviarDashboard = dto.enviarDashboard;
      const [lista] = await tx.update(contagemLista).set(set).where(daLista).returning();
      if (!lista) throw new NotFoundException('Lista não encontrada');
      if (validos) {
        await tx.delete(contagemListaItem).where(and(eq(contagemListaItem.tenantId, tenantId), eq(contagemListaItem.listaId, id)));
        await tx.insert(contagemListaItem).values(validos.map((itemId) => ({ tenantId, listaId: id, itemId })));
        itens = validos.length;
      } else {
        const r: any = await tx.execute(sql`select count(*)::int as n from contagem_lista_item where lista_id = ${id} and tenant_id = ${tenantId}`);
        itens = Number((r.rows ?? r)[0]?.n ?? 0);
      }
      return { ...lista, itens };
    });
  }

  // Histórico da lista: as contagens feitas, da mais nova para a mais antiga (últimas 30), com
  // quantos produtos foram contados e quantos deram diferença contra o saldo ESPERADO no instante da leitura (EST-R1-92: a mesma
  // base do fechamento, guardada na linha — `sqlLeituraComDiferenca`; antes, contra o saldo da abertura).
  async historico(tenantId: string, listaId: string, atual: string | null = null) {
    const [lista] = await this.db
      .select({ id: contagemLista.id })
      .from(contagemLista)
      .where(and(eq(contagemLista.id, listaId), eq(contagemLista.tenantId, tenantId), condUnidade(contagemLista.unidadeId, atual)));
    if (!lista) throw new NotFoundException('Lista não encontrada');
    const r: any = await this.db.execute(sql`
      select e.id, e.data, e.status, e.concluida_em as "concluidaEm", c.nome as "quemNome",
             (select count(*)::int from contagem_item ci where ci.execucao_id = e.id) as itens,
             (select count(*)::int from contagem_item ci where ci.execucao_id = e.id and ci.contado is not null) as contados,
             (select count(*)::int from contagem_item ci
               where ci.execucao_id = e.id and ${sqlLeituraComDiferenca('ci')}) as "comDiferenca"
        from contagem_execucao e
        left join colaborador c on c.id = e.criada_por_id and c.tenant_id = e.tenant_id
       where e.tenant_id = ${tenantId} and e.lista_id = ${listaId}
       order by e.created_at desc
       limit 30
    `);
    const execucoes: any[] = r.rows ?? r;
    // O detalhe por marca (mig 312): só os produtos contados marca a marca, por contagem.
    const ids = execucoes.map((e) => e.id);
    const d: any = ids.length
      ? await this.db.execute(sql`
          select ci.execucao_id as "execucaoId", i.nome, i.unidade_medida as "unidadeMedida",
                 ci.contado::float8 as contado, ci.por_marca as "porMarca"
            from contagem_item ci
            join item_estoque i on i.id = ci.item_id
           where ci.tenant_id = ${tenantId} and ci.por_marca is not null
             and ci.execucao_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
           order by i.nome
        `)
      : [];
    const porExecucao = new Map<string, any[]>();
    for (const x of d.rows ?? d) {
      const lista = porExecucao.get(x.execucaoId) ?? [];
      lista.push({ nome: x.nome, unidadeMedida: x.unidadeMedida, contado: x.contado, porMarca: x.porMarca });
      porExecucao.set(x.execucaoId, lista);
    }
    return execucoes.map((e) => ({ ...e, porMarca: porExecucao.get(e.id) ?? [] }));
  }

  async removerLista(tenantId: string, id: string, atual: string | null = null) {
    const [row] = await this.db
      .update(contagemLista)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(contagemLista.id, id),
          eq(contagemLista.tenantId, tenantId),
          condUnidade(contagemLista.unidadeId, atual),
          isNull(contagemLista.deletedAt),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('Lista não encontrada');
    return { ok: true };
  }

  // Abre uma execução: snapshot do saldo de cada item da lista.
  async iniciarExecucao(tenantId: string, listaId: string, atorId: string, atual: string | null = null) {
    // Com a LISTA travada (EST-E-01 da revisão de 25/11/2026): dois aparelhos que apertam "Contar" na mesma lista no
    // mesmo dia ficam com a MESMA contagem aberta. Antes cada um ganhava a sua, as duas aplicavam a mesma diferença e o
    // saldo andava duas vezes (10 → 8 com 9 contados nos dois). A contagem aberta de outro dia não é reaproveitada.
    // O DIA é o da LOJA da lista, resolvido UMA vez para procurar e para gravar (EST-R6-03, auditoria do Estoque, rodada 6): o
    // `hojeISO()` era o de São Paulo — aberta às 22h50 de 31/12 em Manaus, o 2º "Contar" às 23h30 procurava a de 01/01, não achava
    // a de 31/12 e abria OUTRA contagem da mesma lista no mesmo dia de Manaus. A régua do ajuste (`diaDaLojaDoEstoque`: a loja da
    // lista; sem ela, a única loja da empresa).
    const execId = await this.db.transaction(async (tx) => {
      const [lista] = await tx
        .select()
        .from(contagemLista)
        .where(
          and(
            eq(contagemLista.id, listaId),
            eq(contagemLista.tenantId, tenantId),
            condUnidade(contagemLista.unidadeId, atual),
            isNull(contagemLista.deletedAt),
          ),
        )
        .for('update');
      if (!lista) throw new NotFoundException('Lista não encontrada');
      // A lista antiga SEM loja numa empresa de várias lojas não abre contagem (EST-R1-65): a abertura somaria o saldo das filiais.
      await this.recusarListaSemLoja(tx, tenantId, lista.unidadeId);
      const dia = await diaDaLojaDoEstoque(tx, tenantId, lista.unidadeId ?? null);
      const [aberta] = await tx
        .select({ id: contagemExecucao.id })
        .from(contagemExecucao)
        .where(
          and(
            eq(contagemExecucao.tenantId, tenantId),
            eq(contagemExecucao.listaId, listaId),
            eq(contagemExecucao.status, 'aberta'),
            eq(contagemExecucao.data, dia),
          ),
        )
        .orderBy(desc(contagemExecucao.createdAt))
        .limit(1);
      if (aberta) return aberta.id;
      // SÓ OS PRODUTOS QUE SEGUEM NO ESTOQUE (EST-R1-75 da auditoria do Estoque, rodada 1 de 06/12/2026): a exclusão do produto não
      // mexe nas listas, e a contagem aberta depois dela trazia o excluído para contar — a leitura de 3 kg lançava +3 kg no cadastro
      // excluído. Agora o excluído fica fora da contagem nova (a tela diz qual — `foraDaContagem` do `getExecucao` — e "Editar" o
      // tira da lista); a lista com todos os produtos excluídos não abre contagem vazia. As contagens anteriores não mudam.
      const itens = await tx
        .select({ itemId: contagemListaItem.itemId })
        .from(contagemListaItem)
        .innerJoin(itemEstoque, and(eq(itemEstoque.id, contagemListaItem.itemId), eq(itemEstoque.tenantId, tenantId)))
        .where(and(eq(contagemListaItem.listaId, listaId), isNull(itemEstoque.deletedAt)));
      const itemIds = itens.map((i) => i.itemId);
      if (!itemIds.length)
        throw new BadRequestException({ statusCode: 400, code: 'CONTAGEM_SEM_PRODUTO_ATIVO', message: MSG_CONTAGEM_SEM_PRODUTO_ATIVO });
      const saldos = await this.saldos(tenantId, itemIds, lista.unidadeId ?? null, tx);
      const [exec] = await tx
        .insert(contagemExecucao)
        .values({ tenantId, listaId, delegadoId: lista.delegadoId, criadaPorId: atorId, data: dia })
        .returning();
      if (itemIds.length)
        await tx.insert(contagemItem).values(
          itemIds.map((itemId) => ({
            tenantId,
            execucaoId: exec.id,
            itemId,
            saldoSistema: String(saldos.get(itemId) ?? 0),
          })),
        );
      return exec.id;
    });
    return this.getExecucao(tenantId, execId);
  }

  // Movimento líquido de cada item DESDE a abertura da contagem.
  //
  // É o dado que falta para o ajuste ser confiável. O `saldo_sistema` de cada item é
  // congelado quando a contagem abre; o ajuste lançado é `contado − saldo_sistema`.
  // Isso só está certo se o operador contou o item NO INSTANTE da abertura. Se houve
  // venda/produção no meio, o resultado depende de o item ter sido contado antes ou
  // depois desse movimento — e o sistema não sabe qual. Em vez de escolher em silêncio
  // uma base errada, expomos o movimento e deixamos quem conta decidir.
  private async movimentoDesde(
    tenantId: string,
    itemIds: string[],
    desde: Date,
    unidadeId: string | null = null,
    db: any = this.db, // o banco ou a TRANSAÇÃO em curso (V136)
  ) {
    const mapa = new Map<string, { qtd: number; n: number }>();
    if (!itemIds.length) return mapa;
    const res: any = await db.execute(sql`
      select item_id as "itemId",
             coalesce(sum(case tipo when 'entrada' then quantidade
               when 'saida' then -quantidade else quantidade end), 0) as qtd,
             count(*)::int as n
      from movimento_estoque
      where tenant_id = ${tenantId} and item_id in ${itemIds}
        ${unidadeId ? sql`and unidade_id = ${unidadeId}` : sql``}
        and created_at > ${desde}
        -- o próprio ajuste da contagem não conta como "movimento durante a contagem"
        and coalesce(motivo, '') <> 'contagem'
        -- nem a conferência à mão sem diferença (o ajuste de 0, EST-R1-22): é uma leitura, o saldo não mudou
        and quantidade <> 0
      group by item_id
    `);
    for (const r of res.rows ?? res) mapa.set(r.itemId, { qtd: Number(r.qtd), n: Number(r.n) });
    return mapa;
  }

  // Saldo de cada item NO INSTANTE em que ele foi contado (mig 244).
  //
  // É a base correta do ajuste. O snapshot da abertura só acerta se o item tiver sido
  // contado no instante em que a contagem abriu — o que não acontece num inventário de
  // expediente: conta-se item a item, andando entre câmara e freezer, enquanto a chapa
  // consome. Com a hora de cada linha, cada item ganha a base do seu próprio momento.
  //
  // `instantes` é um mapa itemId → Date JÁ VALIDADA pelo chamador.
  //
  // Mais os AJUSTES lançados DEPOIS da hora da contagem (EST-E-01 da revisão de 25/11/2026): o ajuste é uma correção
  // do mesmo estoque físico que foi contado (outra contagem da mesma lista, uma lista que se sobrepõe, o "saldo contado"
  // à mão). Sem ele na base, a segunda contagem — contada às 10h e salva depois de a primeira ter ajustado às 10h05 —
  // lançava de novo a mesma diferença. A venda e a produção depois da contagem continuam fora da base (são movimentos
  // de verdade que vêm depois do que se contou).
  private async saldosNoInstante(
    tenantId: string,
    instantes: Map<string, Date>,
    unidadeId: string | null = null,
    db: any = this.db,
  ): Promise<Map<string, number>> {
    const saldos = new Map<string, number>();
    if (!instantes.size) return saldos;
    // Uma consulta só para todos os itens: `values` pareia item × instante e a soma
    // corre por item. Um SELECT por item seria N viagens ao banco numa contagem de 200.
    const pares = [...instantes.entries()].map(
      ([itemId, t]) => sql`(${itemId}::uuid, ${t.toISOString()}::timestamptz)`,
    );
    const res: any = await db.execute(sql`
      with alvo(item_id, ate) as (values ${sql.join(pares, sql`, `)})
      select a.item_id as "itemId",
             coalesce(sum(case m.tipo when 'entrada' then m.quantidade
               when 'saida' then -m.quantidade else m.quantidade end) filter (where m.created_at <= a.ate), 0)
             + coalesce(sum(m.quantidade) filter (where m.created_at > a.ate and m.tipo = 'ajuste'), 0) as saldo
        from alvo a
        left join movimento_estoque m
          on m.tenant_id = ${tenantId} and m.item_id = a.item_id
             ${unidadeId ? sql`and m.unidade_id = ${unidadeId}` : sql``}
       group by a.item_id
    `);
    for (const r of res.rows ?? res) saldos.set(r.itemId, Number(r.saldo));
    return saldos;
  }

  async getExecucao(tenantId: string, execId: string) {
    const [exec] = await this.db
      .select()
      .from(contagemExecucao)
      .where(and(eq(contagemExecucao.id, execId), eq(contagemExecucao.tenantId, tenantId)));
    if (!exec) throw new NotFoundException('Contagem não encontrada');
    const itens = await this.db
      .select({
        itemId: contagemItem.itemId,
        nome: itemEstoque.nome,
        unidadeMedida: itemEstoque.unidadeMedida,
        saldoSistema: contagemItem.saldoSistema,
        contado: contagemItem.contado,
        // Produto com duas ou mais marcas é contado marca a marca (mig 312); o estoque é um só.
        marcas: itemEstoque.marcas,
        porMarca: contagemItem.porMarca,
        excluidoEm: itemEstoque.deletedAt,
      })
      .from(contagemItem)
      .leftJoin(itemEstoque, eq(contagemItem.itemId, itemEstoque.id))
      .where(eq(contagemItem.execucaoId, execId));
    // O PRODUTO EXCLUÍDO DO ESTOQUE (EST-R1-75): o que ainda não tem leitura nesta contagem sai da tela de contar (a gravação o
    // recusaria — `salvarContagem`) e vai para `foraDaContagem`, com os produtos da LISTA excluídos que nem entraram nela (a contagem
    // aberta depois da exclusão): a tela diz qual produto precisa ser revisto na lista. O já lido fica (é o progresso desta contagem).
    const fora = new Map<string, string>();
    for (const i of itens) if (i.excluidoEm && i.contado == null) fora.set(i.itemId, String(i.nome ?? ''));
    const lidos = new Set(itens.filter((i) => i.contado != null).map((i) => i.itemId));
    const daLista: any = await this.db.execute(sql`
      select i.id::text as id, i.nome
        from contagem_lista_item li
        join item_estoque i on i.id = li.item_id and i.tenant_id = li.tenant_id
       where li.tenant_id = ${tenantId} and li.lista_id = ${exec.listaId} and i.deleted_at is not null`);
    for (const x of daLista.rows ?? daLista) if (!lidos.has(x.id)) fora.set(x.id, String(x.nome ?? ''));
    const visiveis = itens.filter((i) => !fora.has(i.itemId)).map(({ excluidoEm: _excluido, ...i }) => i);
    // Movimento desde a abertura: o operador vê, ENQUANTO conta, que aquele item saiu
    // ou entrou depois do snapshot — e decide se conta de novo ou aceita a diferença.
    const mov = await this.movimentoDesde(
      tenantId,
      visiveis.map((i) => i.itemId),
      exec.createdAt,
      await this.lojaDaLista(tenantId, exec.listaId),
    );
    return {
      ...exec,
      // A hora do SERVIDOR (EST-R3-07): a tela mede o desvio do relógio do aparelho e carimba cada leitura na hora corrigida.
      agora: new Date().toISOString(),
      itens: visiveis.map((i) => ({
        ...i,
        movimentoDesdeAbertura: mov.get(i.itemId)?.qtd ?? 0,
        movimentosDesdeAbertura: mov.get(i.itemId)?.n ?? 0,
      })),
      itensComMovimento: visiveis.filter((i) => (mov.get(i.itemId)?.n ?? 0) > 0).length,
      foraDaContagem: [...fora]
        .map(([itemId, nome]) => ({ itemId, nome }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0)),
    };
  }

  // Salva os contados; opcionalmente ajusta o estoque (movimento 'ajuste').
  async salvarContagem(
    tenantId: string,
    execId: string,
    atorId: string,
    dto: SalvarContagemDto,
  ) {
    // CONTADO NUNCA NEGATIVO (EST-R3-06 da auditoria do Estoque, rodada 3): a tela deixava salvar −2, o pipe aceitava e o ajuste
    // levava o saldo de 10 a −2. Zero continua valendo (acabou). Conferido ANTES de gravar qualquer coisa.
    for (const it of dto.itens ?? []) {
      const n = Number(it?.contado);
      if (!Number.isFinite(n) || n < 0) throw new BadRequestException('O contado não pode ser negativo: informe 0 ou mais em cada produto.');
    }
    // O MESMO produto duas vezes no mesmo envio: a 2ª linha tentava um 2º ajuste da mesma linha da contagem e o índice do ajuste
    // por linha (mig 024) derrubava a gravação inteira com 500. Recusado antes de gravar qualquer coisa (V86).
    const vistos = new Set<string>();
    for (const it of dto.itens ?? []) {
      if (vistos.has(it.itemId)) throw new BadRequestException('Um produto veio duas vezes nesta contagem: informe o contado dele uma vez só.');
      vistos.add(it.itemId);
    }
    // TUDO numa transação, com a execução TRAVADA. Antes cada update/insert ia solto:
    // (a) falha no meio do laço deixava metade dos ajustes aplicados com a contagem ainda
    // aberta; (b) sem guarda de status, reenviar o formulário lançava o MESMO ajuste de
    // novo — o estoque andava duas vezes. O `ref` por linha (índice único da mig 024) é a
    // trava final: mesmo com trava vencida, o banco recusa o segundo ajuste.
    const resumo = await this.db.transaction(async (tx) => {
      const [exec] = await tx
        .select()
        .from(contagemExecucao)
        .where(and(eq(contagemExecucao.id, execId), eq(contagemExecucao.tenantId, tenantId)))
        .for('update');
      if (!exec) throw new NotFoundException('Contagem não encontrada');

      const atuais = await tx
        .select()
        .from(contagemItem)
        .where(and(eq(contagemItem.execucaoId, execId), eq(contagemItem.tenantId, tenantId)));
      const linhaDe = new Map(atuais.map((a) => [a.itemId, a]));
      // CONTAGEM POR MARCA (decisão do dono, 09/10/2026): o produto com duas ou mais marcas é
      // contado marca a marca. O que conta para o estoque é a SOMA — o estoque é um só por
      // produto; o detalhe fica guardado na contagem. Tudo é conferido ANTES de gravar.
      const produtos = atuais.length
        ? await tx
            .select({ id: itemEstoque.id, nome: itemEstoque.nome, marcas: itemEstoque.marcas, excluidoEm: itemEstoque.deletedAt })
            .from(itemEstoque)
            .where(and(eq(itemEstoque.tenantId, tenantId), inArray(itemEstoque.id, atuais.map((a) => a.itemId))))
        : [];
      const produtoDe = new Map(produtos.map((p) => [p.id, p]));
      const porMarcaDe = new Map<string, Record<string, number> | null>();
      for (const it of dto.itens) {
        if (!linhaDe.has(it.itemId)) continue;
        const produto = produtoDe.get(it.itemId);
        const marcas: string[] = Array.isArray(produto?.marcas) ? (produto!.marcas as string[]) : [];
        // Com uma marca só (ou nenhuma) não há o que separar: vale o contado.
        if (!it.porMarca?.length || marcas.length < 2) {
          porMarcaDe.set(it.itemId, null);
          continue;
        }
        const detalhe: Record<string, number> = {};
        for (const m of it.porMarca) {
          const marca = acharMarca(marcas, m.marca);
          if (!marca)
            throw new BadRequestException(`"${m.marca}" não é marca cadastrada de "${produto?.nome}". Marcas: ${marcas.join(', ')}.`);
          detalhe[marca] = Math.round(((detalhe[marca] ?? 0) + Number(m.quantidade)) * 1e6) / 1e6;
        }
        const soma = Math.round(Object.values(detalhe).reduce((s, v) => s + v, 0) * 1e6) / 1e6;
        if (Math.abs(soma - Number(it.contado)) > 1e-6)
          throw new BadRequestException(`"${produto?.nome}": a soma das marcas (${soma}) não bate com o total contado (${it.contado}).`);
        porMarcaDe.set(it.itemId, detalhe);
      }
      // A LEITURA QUE ESTA CONTAGEM JÁ GUARDOU (EST-R4-07 da auditoria do Estoque, rodada 4): cada gravação é PROGRESSO — dois
      // aparelhos dividem a lista e a contagem só conclui com todos os produtos lidos. Com a execução travada acima, a gravação do
      // outro aparelho já terminou e aparece em `atuais`. O produto que já tem leitura nesta contagem não ajusta de novo (o
      // índice do ajuste por linha recusaria e derrubaria tudo): a MESMA leitura (o reenvio, ou a tela reaberta com o progresso)
      // passa sem efeito; outro número fica sem ajuste e pede conferência (`ja_contado`) — a 1ª leitura, a que ajustou, fica.
      const jaLido = new Map<string, 'igual' | 'diferente'>();
      for (const it of dto.itens) {
        const linha = linhaDe.get(it.itemId);
        if (!linha || linha.contado == null) continue;
        jaLido.set(it.itemId, mesmaLeitura(linha, it.contado, porMarcaDe.get(it.itemId) ?? null) ? 'igual' : 'diferente');
      }
      if (exec.status === 'concluida') {
        // O reenvio da gravação que CONCLUIU (a resposta se perdeu): as mesmas leituras devolvem ok, sem ajustar nem avisar de
        // novo. Leitura nova numa contagem concluída continua recusada — o ajuste não é lançado duas vezes.
        const daContagem = dto.itens.filter((it) => linhaDe.has(it.itemId));
        if (!daContagem.length || daContagem.some((it) => jaLido.get(it.itemId) !== 'igual'))
          throw new BadRequestException('Contagem já concluída — o ajuste não é lançado duas vezes.');
        // O produto excluído do estoque sem leitura não "falta" (EST-R1-75): a contagem não espera por ele.
        const faltamJa = atuais.filter((a) => a.contado == null && !produtoDe.get(a.itemId)?.excluidoEm).length;
        // O COMPROVANTE ORIGINAL (EST-R5-02 da auditoria do Estoque, rodada 5): a leitura que a 1ª gravação guardou SEM ajustar e
        // mandou recontar devolve o mesmo produto com o mesmo motivo — antes o reenvio dizia "salva e ajustada" com zero ajustes.
        const recontarJa = daContagem
          .filter((it) => linhaDe.get(it.itemId)?.recontarMotivo)
          .map((it) => ({ itemId: it.itemId, motivo: linhaDe.get(it.itemId)!.recontarMotivo as MotivoDaRecontagem }));
        return { repetida: true as const, contados: 0, ajustados: 0, listaId: exec.listaId, suspeitos: [], recontar: recontarJa, concluida: true, faltam: faltamJa };
      }
      // Quais itens se moveram DURANTE a contagem. O ajuste segue sendo lançado contra o
      // snapshot da abertura (é a base que o operador viu na tela), mas o que se moveu
      // fica REGISTRADO: sem isso, um ajuste possivelmente errado some sem deixar pista.
      // Pela conexão da TRANSAÇÃO (V136): antes as duas leituras pediam outra conexão ao pool com esta presa.
      const lojaExec = await this.lojaDaLista(tenantId, exec.listaId, tx);
      // De novo AQUI, com a contagem travada e antes da 1ª gravação (EST-R1-65): a contagem aberta antes da correção (ou a empresa
      // que ganhou a 2ª loja depois da abertura) numa lista sem loja não grava leitura nem ajuste sem filial.
      await this.recusarListaSemLoja(tx, tenantId, lojaExec);
      const mov = await this.movimentoDesde(tenantId, [...linhaDe.keys()], exec.createdAt, lojaExec, tx);

      // Hora de cada item, LIMITADA ao intervalo [abertura, agora]. O valor vem do
      // cliente: relógio adiantado/atrasado — ou adulterado — não pode escolher a base
      // do estoque. Sem hora (app antigo, ou digitação em lote), cai em "agora".
      const agora = new Date();
      const abertura = exec.createdAt;
      const instantes = new Map<string, Date>();
      for (const it of dto.itens) {
        if (!linhaDe.has(it.itemId) || jaLido.has(it.itemId)) continue;
        const bruto = it.contadoEm ? new Date(it.contadoEm) : agora;
        const t = Number.isNaN(bruto.getTime()) ? agora : bruto;
        instantes.set(it.itemId, t < abertura ? abertura : t > agora ? agora : t);
      }
      // Os insumos TRAVADOS antes de ler a base (EST-E-01): a outra contagem (ou o ajuste à mão) do mesmo insumo que
      // está gravando agora termina antes, e a leitura abaixo já vê o ajuste dela (`travarInsumos`).
      if (dto.aplicarAjuste) await travarInsumos(tx, tenantId, [...instantes.keys()]);
      // O PRODUTO EXCLUÍDO DO ESTOQUE (EST-R1-75 da auditoria do Estoque, rodada 1 de 06/12/2026): a contagem aberta antes da exclusão
      // (ou a tela que ainda mostrava o produto) lançava o ajuste no cadastro excluído — 3 kg contados viravam +3 kg num produto que
      // não existe mais. Conferido AQUI, com os insumos já travados (a exclusão em curso termina antes e a leitura abaixo a vê) e
      // antes da 1ª gravação (V86): o envio inteiro é recusado com 409 e o nome de cada produto, nada gravado. A leitura já guardada
      // antes da exclusão (`jaLido`) não passa por aqui e fica no histórico.
      if (instantes.size) {
        const r: any = await tx.execute(sql`
          select id::text as id, nome from item_estoque
           where tenant_id = ${tenantId} and deleted_at is not null
             and id in (${sql.join([...instantes.keys()].map((i) => sql`${i}::uuid`), sql`, `)})
           order by nome collate "C", id`);
        const excluidos: { id: string; nome: string }[] = r.rows ?? r;
        if (excluidos.length)
          throw new ConflictException({
            statusCode: 409,
            code: 'PRODUTO_EXCLUIDO',
            message: msgProdutoExcluidoNaContagem(excluidos.map((x) => String(x.nome))),
            details: { itemIds: excluidos.map((x) => x.id) },
          });
      }
      const saldoNo = await this.saldosNoInstante(tenantId, instantes, lojaExec, tx);
      // Leituras que ficam no histórico mas NÃO ajustam — decididas sob a trava dos insumos (auditoria do Estoque, rodada 2).
      const recontarDe = dto.aplicarAjuste
        ? await this.leiturasQuePedemRecontagem(tx, tenantId, execId, abertura, lojaExec, instantes, dto.itens, porMarcaDe, margemDaLeitura(dto.margemRelogioMs))
        : new Map<string, MotivoDaRecontagem>();
      // Até onde o saldo de cada DESTILADO pode subir por uma contagem (mig 635): lido antes da 1ª gravação, no instante de cada leitura.
      const destilados = dto.aplicarAjuste
        ? await quantoPodeSubir(tx, tenantId, lojaExec, [...instantes].map(([itemId, ate]) => ({ itemId, ate })))
        : new Map<string, { cabe: number | null }>();

      let ajustados = 0;
      let contados = 0;
      let diaDoAjuste: string | null = null;
      const suspeitos: { itemId: string; movimento: number; diff: number; base: number }[] = [];
      const recontar: { itemId: string; motivo: MotivoDaRecontagem }[] = [];
      for (const it of dto.itens) {
        const linha = linhaDe.get(it.itemId);
        if (!linha) continue;
        const ja = jaLido.get(it.itemId);
        if (ja === 'igual') {
          // Já guardada nesta contagem: nada a gravar nem a ajustar — mas a que pediu recontagem devolve o motivo (EST-R5-02).
          if (linha.recontarMotivo) recontar.push({ itemId: it.itemId, motivo: linha.recontarMotivo as MotivoDaRecontagem });
          continue;
        }
        if (ja === 'diferente') {
          recontar.push({ itemId: it.itemId, motivo: 'ja_contado' });
          continue;
        }
        const quando = instantes.get(it.itemId) ?? agora;
        // Base = saldo no instante da contagem DAQUELE item. Caindo de volta no
        // snapshot da abertura só se o item não tiver movimento nenhum no período
        // (aí os dois valores são idênticos de qualquer forma).
        // GUARDADA NA LINHA (EST-R1-92 da auditoria do Estoque, rodada 1 de 06/12/2026 — V74): o histórico comparava a leitura com o
        // saldo da ABERTURA — 10 na abertura, saída de 2 antes da leitura, 8 contados: o fechamento não ajustava (certo) e o histórico
        // dizia "1 produto com diferença". A base é gravada em TODA leitura nova (com ou sem "Ajustar o estoque", e também na que
        // pede recontagem) e o histórico compara com ela (`sqlLeituraComDiferenca`); refeita depois, com outros ajustes e o sync no
        // meio, não daria o mesmo número.
        const base = saldoNo.get(it.itemId) ?? (Number(linha.saldoSistema) || 0);
        await tx
          .update(contagemItem)
          .set({ contado: String(it.contado), contadoEm: quando, porMarca: porMarcaDe.get(it.itemId) ?? null, saldoEsperado: String(base) })
          .where(
            and(eq(contagemItem.execucaoId, execId), eq(contagemItem.itemId, it.itemId)),
          );
        contados++;
        const motivo = recontarDe.get(it.itemId);
        // Venda/produção entre as marcas (EST-R2-13), na margem do relógio da leitura (EST-R3-07) ou desde a abertura numa leitura
        // sem a hora (EST-R3-07, rodada 4): nenhuma base serve, nem a diferença zero prova a leitura.
        if (motivo === 'movimento_entre_marcas' || motivo === 'movimento_na_hora' || motivo === 'movimento_sem_hora') {
          recontar.push({ itemId: it.itemId, motivo });
          continue;
        }
        if (dto.aplicarAjuste) {
          const diff = Number(it.contado) - base;
          if (Math.abs(diff) > 1e-9) {
            // Leitura mais nova já aplicada e esta discorda dela (EST-R2-12): fica no histórico, sem ajuste. Concordando
            // (diferença zero) não há o que lançar nem o que reconferir.
            if (motivo === 'leitura_mais_nova') {
              recontar.push({ itemId: it.itemId, motivo });
              continue;
            }
            // Mais garrafas do que as notas cobrem (mig 635): a leitura fica, o estoque não sobe, e a tela diz por onde elas entram.
            const destilado = destilados.get(it.itemId);
            if (destilado && !cabeNoQueSaiu(destilado.cabe, diff)) {
              recontar.push({ itemId: it.itemId, motivo: CONTOU_MAIS_DO_QUE_A_NOTA });
              continue;
            }
            const [movAj] = await tx
              .insert(movimentoEstoque)
              .values({
                tenantId,
                // A LOJA DA LISTA vai explícita no ajuste (EST-R1-65, V17): nunca o gatilho "sem loja" e o `consumirLotes` sem
                // filtro decidindo. Sem loja só na empresa de uma loja (o gatilho da mig 253 grava a única).
                ...(lojaExec ? { unidadeId: lojaExec } : {}),
                itemId: it.itemId,
                tipo: 'ajuste',
                quantidade: String(diff),
                motivo: 'contagem',
                refTipo: 'contagem_item', // ref por LINHA da contagem
                refId: linha.id,
                // O dia da LOJA da lista (EST-R5-03): às 23h30 de 31/12 em Manaus o dia de São Paulo já é 01/01 e o ajuste
                // entrava no mês e no ano seguintes. Lido uma vez por gravação (`diaDaLojaDoEstoque`, a régua das entradas).
                data: (diaDoAjuste ??= await diaDaLojaDoEstoque(tx, tenantId, lojaExec, agora)),
              })
              .returning({ id: movimentoEstoque.id });
            // Ajuste NEGATIVO (contou menos do que o sistema tinha) sai de lote em
            // FEFO (mig 248) — senão a perda sumiria do estoque mas o lote seguiria
            // "cheio" alertando validade de mercadoria que não existe mais. Ajuste
            // positivo é sobra sem origem conhecida: não inventa lote.
            if (movAj && diff < 0)
              await consumirLotes(tx, tenantId, it.itemId, -diff, movAj.id);
            ajustados++;
            const m = mov.get(it.itemId);
            if (m && m.n > 0) suspeitos.push({ itemId: it.itemId, movimento: m.qtd, diff, base });
          }
        }
      }

      // A LEITURA NOVA QUE PEDE RECONTAGEM guarda o motivo na própria linha (EST-R5-02, mig 537), na mesma transação que a
      // grava: o reenvio (a resposta perdida) devolve o mesmo aviso. `ja_contado` não entra — essa leitura não foi guardada.
      const motivosNovos = recontar.filter((r) => !jaLido.has(r.itemId));
      if (motivosNovos.length)
        await tx.execute(sql`
          update contagem_item ci set recontar_motivo = x.motivo
            from (values ${sql.join(motivosNovos.map((r) => sql`(${r.itemId}::uuid, ${r.motivo}::text)`), sql`, `)}) as x(item_id, motivo)
           where ci.execucao_id = ${execId} and ci.tenant_id = ${tenantId} and ci.item_id = x.item_id`);

      // CONCLUI SÓ COM TODOS LIDOS (EST-R4-07): antes concluía a cada gravação — o 1º aparelho salvava 1 de 2, a contagem
      // fechava, o 2º recebia "Contagem já concluída" (o saldo dele não ajustava), o histórico dizia "tudo conferiu" e a lista
      // saía das pendentes. Agora a que ainda tem produto sem leitura segue ABERTA (o progresso fica gravado); fecha a gravação que
      // completa a lista — reconciliando o que os outros aparelhos já gravaram — ou o pedido explícito (`concluirComFaltantes`).
      // O produto excluído do estoque sem leitura não "falta" (EST-R1-75): a contagem com ele fecharia só pelo pedido explícito.
      const resto: any = await tx.execute(sql`
        select count(*) filter (where ci.contado is null and i.deleted_at is null)::int as faltam
          from contagem_item ci
          join item_estoque i on i.id = ci.item_id
         where ci.execucao_id = ${execId} and ci.tenant_id = ${tenantId}`);
      const faltam = Number((resto.rows ?? resto)[0]?.faltam) || 0;
      const concluida = faltam === 0 || dto.concluirComFaltantes === true;
      if (concluida)
        await tx
          .update(contagemExecucao)
          .set({ status: 'concluida', concluidaEm: new Date() })
          .where(and(eq(contagemExecucao.id, execId), eq(contagemExecucao.tenantId, tenantId)));
      return { repetida: false as const, contados, ajustados, listaId: exec.listaId, suspeitos, recontar, concluida, faltam };
    });
    // O reenvio da gravação que já concluiu: o mesmo de antes, sem auditoria, aviso nem recálculo (nada mudou) — com o que a 1ª
    // mandou recontar (EST-R5-02).
    if (resumo.repetida)
      return { ok: true, contados: 0, ajustados: 0, itensComMovimento: 0, suspeitos: [], recontar: resumo.recontar, concluida: true, faltam: resumo.faltam, repetida: true };

    // Ajuste de saldo SEM rastro era o pior da contagem: o `atorId` chegava aqui e era
    // ignorado, então ninguém sabia quem mudou o estoque nem em quanto.
    await this.auditoria.registrar({
      tenantId,
      atorId: atorId ?? null,
      atorPerfil: '',
      tipo: 'estoque',
      acao: dto.aplicarAjuste ? 'ajustou_estoque_por_contagem' : 'registrou_contagem',
      entidadeTipo: 'contagem_execucao',
      entidadeId: execId,
      detalhe: { ...resumo, aplicarAjuste: !!dto.aplicarAjuste },
    });

    // O ajuste mexeu no saldo → o cardápio recalcula a pausa por estoque (EST-R1-02).
    if (resumo.ajustados) this.events.emit('estoque.baixado', { tenantId });
    const nSusp = resumo.suspeitos.length;
    const nRec = resumo.recontar.length;
    const nSemNota = resumo.recontar.filter((r) => r.motivo === CONTOU_MAIS_DO_QUE_A_NOTA).length;
    // Avisa dashboard/KDS que a contagem foi concluída. Item que se moveu durante a
    // contagem sobe a prioridade: é um ajuste que pode estar errado e alguém precisa ver.
    // Com a LOJA da lista (ERR-494): a contagem é de uma loja, e o aviso sem ela ia às telas de gestão de todas.
    // A gravação PARCIAL (EST-R4-07) só avisa quando há o que conferir — o progresso de cada aparelho não enche as telas.
    if (resumo.concluida || nSusp || nRec)
      this.events.emit('kds.alerta.sistema', {
        tenantId,
        unidadeId: await this.lojaDaLista(tenantId, resumo.listaId),
        titulo: resumo.concluida ? (nSusp || nRec ? 'Contagem concluída — confira' : 'Contagem concluída') : 'Contagem em andamento — confira',
        detalhe: [
          nRec > nSemNota ? `${nRec - nSemNota} item(ns) ficaram sem ajuste e pedem nova contagem.` : '',
          nSemNota ? `${nSemNota} destilado(s) com mais garrafas do que as notas: a entrada é em Estoque › Recebimento, com a chave.` : '',
          nSusp ? `${nSusp} item(ns) tiveram movimento durante a contagem; o ajuste desses pode estar errado.` : '',
          resumo.concluida && resumo.faltam ? `${resumo.faltam} item(ns) da lista ficaram sem contar.` : '',
        ].filter(Boolean).join(' ') || (dto.aplicarAjuste ? 'Estoque ajustado pela contagem.' : 'Contagem registrada.'),
        prioridade: nSusp || nRec ? 'media' : 'baixa',
        tipo: 'gestao', // aviso de gestão: as telas de preparo não recebem por padrão (mig 408)
      });
    return {
      ok: true,
      contados: resumo.contados,
      ajustados: resumo.ajustados,
      // EST-R4-07: a contagem fechou? Se não, quantos produtos ainda faltam ler (a tela diz "a contagem continua aberta").
      concluida: resumo.concluida,
      faltam: resumo.faltam,
      // O front avisa quem acabou de contar — é o único momento em que dá para conferir
      // enquanto a informação ainda está fresca.
      itensComMovimento: nSusp,
      suspeitos: resumo.suspeitos,
      // Contados e guardados no histórico, mas SEM ajuste: a tela pede a recontagem (EST-R2-12/13).
      recontar: resumo.recontar,
    };
  }

  // As leituras desta contagem que NÃO podem ajustar o estoque (auditoria do Estoque, rodada 2, 29/11/2026). Roda dentro
  // da transação, DEPOIS de `travarInsumos`: a outra contagem do mesmo insumo que gravava junto já terminou e é vista aqui.
  //
  // (EST-R2-12) Leitura mais nova já aplicada: outra contagem leu o MESMO insumo DEPOIS desta (e salvou antes).
  // A base desta (saldo no instante + ajustes posteriores, EST-E-01) só zera a diferença quando as duas leituras batem;
  // quando não batem, a atrasada desfazia a mais nova — 10 → 7 pela leitura de 10h15, depois 7 → 9 pela de 10h salva às
  // 10h30, com uma perda física no meio. A mais nova vale; esta fica no histórico e o produto pede nova conferência.
  // A LEITURA GRAVADA NA LINHA vale, com a outra contagem ABERTA ou concluída (EST-R6-01, auditoria do Estoque, rodada 6): desde o
  // EST-R4-07 a gravação parcial ajusta e a contagem segue aberta até o último produto — a busca olhava só as concluídas, e a lista B
  // aberta (8 às 10h10, −2 lançado) era desfeita pela leitura de 9 às 10h da lista A (+1, o saldo voltava a 9). A conferência sem
  // ajuste e a leitura que pediu recontagem também são leituras mais novas (como já valia na concluída): a atrasada não ajusta.
  // A busca parte das execuções ABERTAS e das concluídas DEPOIS da abertura desta (uma leitura mais nova só pode estar nelas) e
  // chega aos itens pelo índice de `execucao_id` — nada de varrer `contagem_item` da empresa inteira.
  //
  // (EST-R2-13) Produto contado marca a marca com venda ou produção ENTRE a primeira e a última marca: a baixa não diz a
  // marca, então nenhuma hora única serve de base para a soma (A contada antes da venda, B depois). Pede a recontagem
  // do produto — antes a tela mandava a hora da última marca e a venda de A voltava ao saldo.
  private async leiturasQuePedemRecontagem(
    tx: any,
    tenantId: string,
    execId: string,
    abertura: Date,
    lojaExec: string | null,
    instantes: Map<string, Date>,
    itens: SalvarContagemDto['itens'],
    porMarcaDe: Map<string, Record<string, number> | null>,
    margemMs: number = MARGEM_SEM_RELOGIO_MS,
  ): Promise<Map<string, MotivoDaRecontagem>> {
    const motivos = new Map<string, MotivoDaRecontagem>();
    if (!instantes.size) return motivos;
    // A LEITURA SEM HORA (EST-R2-12, reteste da rodada 3): o app antigo não manda `contadoEm` e a leitura caía em "agora" — uma
    // leitura de 10h salva às 10h30 virava a mais nova e desfazia a de 10h15 (7 → 9). Sem a hora, não se sabe se ela é mais nova
    // do que outra conferência deste insumo desde que ESTA contagem abriu: a procura parte da abertura e, achando, pede recontagem.
    const comHora = new Set(
      itens.filter((it) => it.contadoEm && !Number.isNaN(new Date(it.contadoEm).getTime())).map((it) => it.itemId),
    );
    const pares = [...instantes.entries()].map(
      ([itemId, t]) => sql`(${itemId}::uuid, ${(comHora.has(itemId) ? t : abertura).toISOString()}::timestamptz)`,
    );
    const maisNova: any = await tx.execute(sql`
      with alvo(item_id, ate) as (values ${sql.join(pares, sql`, `)})
      select distinct a.item_id as "itemId"
        from contagem_execucao e
        join contagem_lista l on l.id = e.lista_id and l.tenant_id = ${tenantId}
        join contagem_item ci on ci.execucao_id = e.id and ci.tenant_id = ${tenantId}
        join alvo a on a.item_id = ci.item_id and ci.contado_em > a.ate
       where e.tenant_id = ${tenantId} and e.id <> ${execId}
         and (e.status = 'aberta' or (e.status = 'concluida' and e.concluida_em > ${abertura.toISOString()}::timestamptz))
         and ci.contado is not null
         ${lojaExec ? sql`and (l.unidade_id = ${lojaExec} or l.unidade_id is null)` : sql``}
    `);
    for (const r of maisNova.rows ?? maisNova) motivos.set(r.itemId, 'leitura_mais_nova');
    // O "saldo contado" lançado à mão DEPOIS da leitura também é uma leitura mais nova (DP-09 da conferência da R2, 30/11/2026):
    // o saldo em 10, a lista conta 9 às 10h, o gerente acerta para 7 às 10h15 e a lista salva às 10h30 lançava +2 — o saldo
    // voltava a 9. Agora a leitura antiga fica no histórico e pede recontagem, como diante de outra contagem.
    // COM OU SEM DIFERENÇA (EST-R1-22, 04/12/2026): a conferência que confirma o saldo grava um ajuste de 0 com a mesma marca — a lista
    // de 12 lida às 10h, salva depois da conferência física de 10, levava o saldo a 12.
    const acertoMaisNovo: any = await tx.execute(sql`
      with alvo(item_id, ate) as (values ${sql.join(pares, sql`, `)})
      select distinct a.item_id as "itemId"
        from alvo a
        join movimento_estoque m
          on m.tenant_id = ${tenantId} and m.item_id = a.item_id
         and m.ref_tipo = 'saldo_contado' and m.created_at > a.ate
       ${lojaExec ? sql`where (m.unidade_id = ${lojaExec} or m.unidade_id is null)` : sql``}
    `);
    for (const r of acertoMaisNovo.rows ?? acertoMaisNovo) motivos.set(r.itemId, 'leitura_mais_nova');

    // O intervalo de cada produto contado por marca: da 1ª marca (limitada à abertura) até a hora da leitura. Sem a hora da 1ª
    // marca (o formato ANTIGO da tela, só a hora final — EST-R2-13, reteste da rodada 3), o intervalo começa na ABERTURA desta
    // contagem: não se sabe quando a 1ª marca foi lida, e a venda de A entre as marcas voltava ao saldo (o ajuste somava 2).
    const intervalos: any[] = [];
    for (const it of itens) {
      const ate = instantes.get(it.itemId);
      if (!ate || motivos.has(it.itemId) || !porMarcaDe.get(it.itemId)) continue;
      const bruto = it.contadoDesde ? new Date(it.contadoDesde) : abertura;
      const desde = Number.isNaN(bruto.getTime()) || bruto < abertura ? abertura : bruto;
      if (desde < ate) intervalos.push(sql`(${it.itemId}::uuid, ${desde.toISOString()}::timestamptz, ${ate.toISOString()}::timestamptz)`);
    }
    if (intervalos.length) {
      const entre: any = await tx.execute(sql`
        with alvo(item_id, desde, ate) as (values ${sql.join(intervalos, sql`, `)})
        select distinct a.item_id as "itemId"
          from alvo a
          join movimento_estoque m
            on m.tenant_id = ${tenantId} and m.item_id = a.item_id
           and m.created_at > a.desde and m.created_at <= a.ate
           -- o ajuste de outra contagem não é venda nem produção (a mesma regra do "movimento durante a contagem")
           and coalesce(m.motivo, '') <> 'contagem'
           -- nem a conferência à mão sem diferença (o ajuste de 0, EST-R1-22): não mexe no saldo
           and m.quantidade <> 0
           ${lojaExec ? sql`and m.unidade_id = ${lojaExec}` : sql``}
      `);
      for (const r of entre.rows ?? entre) motivos.set(r.itemId, 'movimento_entre_marcas');
    }
    // A MARGEM DO RELÓGIO DA LEITURA (EST-R3-07 da auditoria do Estoque, rodada 3): a hora da leitura vem do aparelho. Com o
    // relógio 35 s atrasado, a contagem de 8 feita 15 s DEPOIS da venda de 2 chegava com a hora de ANTES dela — a base era 10 e o
    // ajuste −2 descontava a venda outra vez (10 → 6). A tela nova corrige a hora pelo servidor e manda a incerteza (`margemMs`);
    // a antiga fica com 1 min. Venda, produção ou entrada DENTRO dessa margem: não se sabe de que lado dela a leitura caiu — o
    // produto fica no histórico e pede recontagem, sem ajuste.
    // A margem não volta antes da ABERTURA desta contagem: a leitura nunca é anterior a ela (a hora é limitada a [abertura, agora]),
    // então o que se moveu antes da abertura está, com certeza, na base.
    const naHora: any[] = [];
    for (const [itemId, ate] of instantes) {
      if (motivos.has(itemId) || !comHora.has(itemId)) continue;
      const desde = new Date(Math.max(ate.getTime() - margemMs, abertura.getTime()));
      naHora.push(
        sql`(${itemId}::uuid, ${desde.toISOString()}::timestamptz, ${new Date(ate.getTime() + margemMs).toISOString()}::timestamptz)`,
      );
    }
    if (naHora.length) {
      const r: any = await tx.execute(sql`
        with alvo(item_id, desde, ate) as (values ${sql.join(naHora, sql`, `)})
        select distinct a.item_id as "itemId"
          from alvo a
          join movimento_estoque m
            on m.tenant_id = ${tenantId} and m.item_id = a.item_id
           and m.created_at > a.desde and m.created_at <= a.ate
           and coalesce(m.motivo, '') <> 'contagem'
           and m.quantidade <> 0 -- a conferência sem diferença não é movimento (EST-R1-22)
           ${lojaExec ? sql`and m.unidade_id = ${lojaExec}` : sql``}
      `);
      for (const x of r.rows ?? r) motivos.set(x.itemId, 'movimento_na_hora');
    }
    // A LEITURA SEM A HORA (EST-R3-07 da auditoria do Estoque, rodada 4): o app antigo não manda `contadoEm` — a leitura pode ter
    // sido feita em qualquer momento entre a ABERTURA desta contagem e o ENVIO (`ate` = agora). O operador contou 10 antes da saída
    // de 2 e o app mandou depois: a base virava a de agora (8) e o ajuste +2 devolvia a baixa (10, o certo 8). Venda, produção ou
    // entrada do insumo na loja nesse intervalo: não se sabe de que lado a leitura caiu — fica no histórico e pede recontagem. Sem
    // movimento no intervalo, a base é a mesma em qualquer ponto dele e o ajuste segue (o app antigo continua funcionando).
    const semHora: any[] = [];
    for (const [itemId, ate] of instantes) {
      if (motivos.has(itemId) || comHora.has(itemId) || !(abertura < ate)) continue;
      semHora.push(sql`(${itemId}::uuid, ${abertura.toISOString()}::timestamptz, ${ate.toISOString()}::timestamptz)`);
    }
    if (semHora.length) {
      const r: any = await tx.execute(sql`
        with alvo(item_id, desde, ate) as (values ${sql.join(semHora, sql`, `)})
        select distinct a.item_id as "itemId"
          from alvo a
          join movimento_estoque m
            on m.tenant_id = ${tenantId} and m.item_id = a.item_id
           and m.created_at > a.desde and m.created_at <= a.ate
           and coalesce(m.motivo, '') <> 'contagem'
           and m.quantidade <> 0 -- a conferência sem diferença não é movimento (EST-R1-22)
           ${lojaExec ? sql`and m.unidade_id = ${lojaExec}` : sql``}
      `);
      for (const x of r.rows ?? r) motivos.set(x.itemId, 'movimento_sem_hora');
    }
    return motivos;
  }

  // Alerta por horário: avisa as listas cuja HORA (hora e minuto) chegou.
  // ONDE RODA: nos DOIS lados, cada um para as telas DELE (como os alertas programados do KDS): o servidor da loja só tem
  // as listas dela; a nuvem, as de todas. O aviso vai com a LOJA da lista (ERR-494): sem ela, numa rede de várias lojas a
  // "hora de contar" de uma lista aparecia nas telas de gestão de todas as lojas.
  //
  // HORA E MINUTO (EST-R3-11 da auditoria do Estoque, rodada 3): a rotina rodava na hora cheia e comparava só a hora — a lista
  // das 15h45 recebia o aviso às 15h, 45 min antes. Agora roda a cada 5 min (relógio, `@Cron` — V104: não recomeça no deploy) e
  // avisa a lista cuja hora caiu nos últimos 30 min (a margem cobre uma volta perdida no deploy); cada aviso tem o id da lista,
  // do dia, da hora e do lado (`uuidDeChave`) e vai com `soNovo`: a mesma lista no mesmo dia e hora nunca avisa duas vezes.
  @Cron('*/5 * * * *')
  async alertasContagem(agora: Date = new Date()) {
    const listas = await this.db
      .select()
      .from(contagemLista)
      .where(
        and(
          eq(contagemLista.ativo, true),
          eq(contagemLista.enviarKds, true),
          isNull(contagemLista.deletedAt),
        ),
      );
    // NO RELÓGIO DA LOJA (EST-R3-11 da auditoria do Estoque, rodada 4): a hora e o dia eram os de São Paulo — a lista das 15h45 de
    // Manaus era avisada às 14h45 de lá; e a janela (agora − 30 min, agora] não voltava à véspera — a lista das 23h59 nunca era
    // avisada (às 00h00 e às 00h05 a janela era só "até 00h0x"). Agora cada lista usa o fuso da LOJA dela (`unidade.timezone`;
    // sem loja, o da única loja da empresa ou o da operação — EST-R6-03), a janela pode começar na véspera e o aviso é do dia
    // LOCAL em que a lista venceu: é esse dia que decide se ela já foi concluída e que entra na chave do aviso (a volta das 00h05
    // não repete o das 00h00).
    const lojas = [...new Set(listas.map((l) => l.unidadeId).filter((u): u is string => !!u))];
    const fusoDe = new Map<string, string>();
    if (lojas.length) {
      const r: any = await this.db.execute(
        sql`select id::text as id, timezone from unidade where id in (${sql.join(lojas.map((u) => sql`${u}::uuid`), sql`, `)})`,
      );
      for (const x of r.rows ?? r) if (x.timezone) fusoDe.set(String(x.id), String(x.timezone));
    }
    // A lista SEM loja (a empresa de uma loja só grava assim — o `UnidadeUnicaInterceptor` zera o filtro): o fuso da ÚNICA loja
    // ativa da empresa, a régua do ajuste e da tela (`fusoDaLojaDoEstoque`, EST-R6-03); com várias ou nenhuma, o da operação.
    // Uma consulta para todas as empresas dessas listas.
    const semLoja = [...new Set(listas.filter((l) => !l.unidadeId).map((l) => l.tenantId))];
    const fusoUnicoDe = new Map<string, string>();
    if (semLoja.length) {
      const r: any = await this.db.execute(sql`
        select tenant_id::text as t, min(timezone) as timezone
          from unidade
         where deleted_at is null and tenant_id in (${sql.join(semLoja.map((t) => sql`${t}::uuid`), sql`, `)})
         group by tenant_id
        having count(*) = 1`);
      for (const x of r.rows ?? r) if (x.timezone) fusoUnicoDe.set(String(x.t), String(x.timezone));
    }
    const fusoDaLista = (l: { unidadeId: string | null; tenantId: string }) =>
      l.unidadeId ? (fusoDe.get(l.unidadeId) ?? null) : (fusoUnicoDe.get(l.tenantId) ?? null);
    const antes = new Date(agora.getTime() - 30 * 60_000);
    /** O dia LOCAL em que a hora `h` da lista caiu dentro da janela (antes, agora]; `null` = fora da janela. */
    const diaNaJanela = (h: string, fuso: string | null): string | null => {
      const ini = relogioDaLoja(antes, fuso);
      const fim = relogioDaLoja(agora, fuso);
      if (ini.dia === fim.dia) return h > ini.hhmm && h <= fim.hhmm ? fim.dia : null;
      if (h > ini.hhmm) return ini.dia; // o trecho da véspera (23h30 → 23h59)
      return h <= fim.hhmm ? fim.dia : null;
    };
    const daHora: { l: (typeof listas)[number]; dia: string }[] = [];
    for (const l of listas) {
      if (l.hora == null) continue;
      const fuso = fusoDaLista(l);
      const dia = diaNaJanela(String(l.hora).slice(0, 5), fuso);
      // EST-R2-20 e DP-02: a MESMA regra da tela (`venceHoje`/`pendente`, `contagem-recorrencia.ts`), com o dia local do vencimento.
      if (dia && venceHoje(l, dia)) daHora.push({ l, dia });
    }
    // A última CONCLUÍDA de cada lista pelo dia que ela ATENDE (`diaAtendido`: a `data` da execução, o dia da LOJA em que abriu —
    // EST-R6-03), a MESMA régua da tela (EST-R1-94 da auditoria do Estoque, rodada 1 de 06/12/2026). Antes era o dia da CONCLUSÃO
    // no fuso da loja: a diária aberta às 23h50 de 05/12 e concluída às 00h10 de 06/12 calava o lembrete das 08h05 de 06/12 ("já
    // contada"), enquanto a tela dizia "última 05/12" e "para hoje". (O dia de criação não muda nada aqui: só avisa a lista que
    // vence HOJE, e ela já existe hoje.)
    const ultimaConcluida = new Map<string, string>();
    if (daHora.length) {
      const r = await this.db
        .select({
          listaId: contagemExecucao.listaId,
          data: sql<string | null>`max(${contagemExecucao.data})::text`,
        })
        .from(contagemExecucao)
        .where(and(inArray(contagemExecucao.listaId, daHora.map((x) => x.l.id)), eq(contagemExecucao.status, 'concluida')))
        .groupBy(contagemExecucao.listaId);
      for (const x of r) {
        const dia = diaAtendido(x.data);
        if (dia) ultimaConcluida.set(x.listaId, dia);
      }
    }
    const lado = ehServidorLocal() ? 'loja' : 'nuvem';
    for (const { l, dia: hoje } of daHora) {
      if (!pendente(l, hoje, ultimaConcluida.get(l.id) ?? null, null)) continue;
      let alvo = '';
      if (l.delegadoId) {
        const [c] = await this.db
          .select({ nome: colaborador.nome })
          .from(colaborador)
          .where(eq(colaborador.id, l.delegadoId));
        if (c?.nome) alvo = ` — responsável: ${c.nome}`;
      }
      this.events.emit('kds.alerta.sistema', {
        // Um aviso por lista, dia, hora e lado: a volta seguinte (5 min depois, ainda na janela) não repete (`soNovo`).
        id: uuidDeChave('contagem-hora', lado, l.tenantId, l.id, hoje, String(l.hora).slice(0, 5)),
        soNovo: true,
        tenantId: l.tenantId,
        unidadeId: l.unidadeId ?? null,
        titulo: `Contagem: ${l.nome}`,
        detalhe: `Hora de contar o estoque desta lista${alvo}.`,
        prioridade: 'media',
        tipo: 'gestao',
      });
    }
  }
}
