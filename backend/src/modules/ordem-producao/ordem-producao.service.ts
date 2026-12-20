import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, notInArray, or, sql } from 'drizzle-orm';
import { PIN_IGUAL_AO_DE_OUTRA, quemTemOPin } from '../../auth/pin-da-empresa';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { uuidDeChave } from '../../common/id-deterministico';
import {
  ordemProducao,
  fichaTecnica,
  colaborador,
  setor,
  unidade,
  impressaoJob,
  tarefaInstancia,
  tarefaDef,
} from '../../db/schema';
import { ProducaoService } from '../producao/producao.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { dataNoFuso, dataNoFusoDaLoja, hojeISO, somarDias } from '../../common/data';
import { garantirImpressoraDaLoja } from '../../common/impressora-da-loja';
import { gravarOuEncaminharImpressao } from '../../common/impressao-destino';
import { ehServidorLocal } from '../../common/modo';
import { normalizarUnidade, unidadeOuPadrao } from '../estoque/unidades';
import { porcaoNoRendimento, unidadesDoProduto } from '../../common/conversao-unidade';
import { rendeEm } from '../fichas/fichas-carga';
import { quantidadeNoRendimento } from './quantidade-da-ordem';
import { totaisDoRelatorio } from './totais-do-relatorio';
import { periodoDaListaDoEstoque, type ConsultaDoPeriodo } from '../../common/dia-do-estoque';
import type { Periodo } from '../../common/periodo';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A ordem do dia de uma recorrência: a definição + o dia (o mesmo id na nuvem e no servidor da loja). */
export const idOrdemRecorrente = (tarefaDefId: string, data: string) => uuidDeChave(tarefaDefId, data);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A chave da intenção de criar que a tela manda (um uuid por gaveta aberta) — o formato das outras chaves do Estoque. */
const chaveDaOrdem = (chave: unknown): chave is string => typeof chave === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(chave);
/** O id da ordem criada com a chave (EST-R4-04): o mesmo na nuvem e no servidor da loja (V42 — a tabela sincroniza). */
export const idOrdemDaChave = (tenantId: string, chave: string) => uuidDeChave('ordem-producao', tenantId, chave);

// Ordem de produção: o PLANO (o que/quanto/quando/quem). A execução (baixa insumos
// + entrada do produzido) é o `produzir()`, disparado na CONCLUSÃO com a qtd REAL.
@Injectable()
export class OrdemProducaoService {
  private readonly log = new Logger(OrdemProducaoService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly producao: ProducaoService,
    private readonly auditoria: AuditoriaService,
    // O aviso ao gestor da recorrência suspensa (EST-R1-100) — opcional: os testes antigos montam o serviço sem ele.
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  // Escopo multi-loja. Quem tem unidade no JWT só enxerga e só age na PRÓPRIA loja
  // (mais as ordens de rede, sem unidade); quem não tem unidade é rede e vê o tenant
  // inteiro. Sem isso, o gerente da loja A listava, concluía e cancelava ordem da loja B.
  private escopoUnidade(escopoUnidadeId?: string | null) {
    return escopoUnidadeId
      ? or(isNull(ordemProducao.unidadeId), eq(ordemProducao.unidadeId, escopoUnidadeId))
      : null;
  }

  // A unidade gravada na ordem nunca é aceita crua do corpo do request: ou vem do
  // escopo do usuário, ou é conferida contra o tenant.
  private async unidadeDoTenant(tenantId: string, unidadeId?: string | null) {
    if (!unidadeId) return null;
    const [u] = await this.db
      .select({ id: unidade.id })
      .from(unidade)
      .where(and(eq(unidade.id, unidadeId), eq(unidade.tenantId, tenantId)));
    if (!u) throw new BadRequestException('Unidade inválida.');
    return u.id;
  }

  /** Situações com desfecho: a ordem não pede mais nenhuma ação. */
  static readonly ENCERRADAS = ['concluida_total', 'concluida_parcial', 'nao_concluida', 'cancelada'];

  private encerrada(o: any): boolean {
    return OrdemProducaoService.ENCERRADAS.includes(o.status);
  }

  // Carrega a ordem COM TRAVA de linha e roda `fn` no mesmo commit. Ler o status e
  // depois agir em cima dele, sem trava, deixava duas conclusões simultâneas passarem
  // pela mesma guarda — e cada uma baixava o estoque inteiro.
  private async comTrava<T>(
    tenantId: string,
    id: string,
    escopoUnidadeId: string | null,
    fn: (tx: any, o: any) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      const cond: any[] = [
        eq(ordemProducao.id, id),
        eq(ordemProducao.tenantId, tenantId),
        isNull(ordemProducao.deletedAt),
      ];
      const esc = this.escopoUnidade(escopoUnidadeId);
      if (esc) cond.push(esc);
      const [o] = await tx
        .select()
        .from(ordemProducao)
        .where(and(...cond))
        .for('update');
      if (!o) throw new NotFoundException('Ordem de produção não encontrada.');
      return fn(tx, o);
    });
  }

  // Quantidade da ordem → quantidade NA UNIDADE DE RENDIMENTO, que é o que o
  // produzir() entende. A explosão (§1.2) é `qtd_liquida × fc × quantidade ÷ rendimento`:
  // produzir uma ficha inteira é passar `rendimento`, não `1`.
  //   • com porcaoTamanho: a ordem é em PORÇÕES → 1 porção = porcaoTamanho de rendimento.
  //     Ex.: rende 1000 ml, porção 100 ml, ordem de 10 porções → 1000 (a ficha inteira).
  //   • sem porcaoTamanho: a ordem é MÚLTIPLO da ficha (mig 130) → × rendimento.
  //     Ex.: rende 1000 ml, ordem de 2 → 2000.
  // Dividir por `rendimento` aqui dividia de novo o que a explosão já divide: a baixa
  // saía `rendimento` vezes menor que o real (ficha de 1000 ml consumia 1/1000 dos insumos).
  //   • a porção vai para a UNIDADE DO RENDIMENTO antes da conta (EST-R1-36 da auditoria do Estoque): a ficha que rende 1 kg com
  //     porção de 100 g usava 100 como se fosse kg — a ordem de UMA porção movimentava 100 kg de farinha e 100 kg de massa. Agora
  //     100 g = 0,1 kg (`porcaoNoRendimento`, a mesma conta da gaveta da ordem); porção que não se converte é recusada (400).
  //   • a UNIDADE DA ORDEM entra na conta (EST-R1-82 da auditoria do Estoque, PDF R1): a quantidade era contada em porções sempre
  //     que a ficha tinha porção — a ordem de "1 kg" da mesma massa dizia 1 kg produzido e movimentava 0,1 kg. Agora "porção" conta
  //     porções, kg/grama (e o que se converte no rendimento) contam a medida, e o "unidade" de quem não escolhe segue como sempre
  //     (`quantidade-da-ordem.ts`, a MESMA régua da gaveta). A unidade que não se converte no rendimento é recusada (400).
  private multiplicadorFicha(ficha: any, quantidade: number, unidadeDaOrdem: unknown): number {
    const rende = rendeEm(ficha ?? {});
    const r = quantidadeNoRendimento(quantidade, unidadeDaOrdem, {
      rendeEm: rende.unidade,
      conversoes: rende.conversoes,
      rendimento: Number(ficha?.rendimento) || 0,
      porcaoTamanho: ficha?.porcaoTamanho,
      porcaoUnidade: ficha?.porcaoUnidade,
    });
    if ('quantidade' in r) return r.quantidade;
    if (r.erro === 'porcao_sem_conversao')
      throw new BadRequestException(
        `A porção da ficha "${ficha?.nome ?? ''}" (${Number(ficha?.porcaoTamanho)} ${ficha?.porcaoUnidade ?? ''}) não se converte em ` +
          `${rende.unidade}, a unidade em que ela rende. Corrija a porção ou cadastre a conversão do rendimento na ficha.`,
      );
    const porcao = porcaoNoRendimento(ficha?.porcaoTamanho, ficha?.porcaoUnidade, rende.unidade, rende.conversoes);
    const servem = [...(porcao ? ['porção'] : []), ...unidadesDoProduto(rende.unidade, rende.conversoes).map((u) => u.unidade)];
    throw new BadRequestException({
      code: 'UNIDADE_DA_ORDEM',
      message:
        `A ordem em "${String(unidadeDaOrdem)}" não tem conta na ficha "${ficha?.nome ?? ''}", que rende em ${rende.unidade}. ` +
        `Escolha ${[...new Set(servem)].join(', ')} — ou cadastre a conversão do rendimento na ficha.`,
    });
  }

  async criar(
    tenantId: string,
    atorId: string,
    dto: any,
    escopoUnidadeId: string | null = null,
  ) {
    const [ficha] = await this.db
      .select()
      .from(fichaTecnica)
      .where(and(eq(fichaTecnica.id, dto?.fichaId), eq(fichaTecnica.tenantId, tenantId)));
    if (!ficha) throw new NotFoundException('Ficha técnica não encontrada.');
    const qtd = Number(dto?.quantidadePlanejada);
    if (!(qtd > 0)) throw new BadRequestException('Informe a quantidade planejada.');
    if (!dto?.dataProducao) throw new BadRequestException('Informe a data de produção.');
    const unidadeDaOrdem = unidadeOuPadrao(dto?.unidade, 'Unidade da ordem');
    // A porção que não se converte no rendimento (EST-R1-36) e a unidade da ordem sem conta na ficha (EST-R1-82): recusadas já aqui.
    this.multiplicadorFicha(ficha, qtd, unidadeDaOrdem);
    // O produto de saída na unidade em que a ficha rende (EST-F-01) e não feito por OUTRA ficha (EST-R1-52: a gaveta trocava a
    // ficha e mandava o produto da anterior — a ordem de molho de tomate dava entrada de pesto): conferido já na criação.
    if (dto?.itemSaidaId) await this.producao.exigirSaidaDaFicha(this.db, tenantId, ficha.id, dto.itemSaidaId);

    // Usuário preso a uma loja cria SEMPRE na dele; rede informa e nós conferimos.
    const unidadeIdOrdem = escopoUnidadeId
      ? escopoUnidadeId
      : await this.unidadeDoTenant(tenantId, dto?.unidadeId ?? null);

    const canais: string[] = Array.isArray(dto?.canais)
      ? dto.canais.filter((c: string) =>
          ['app', 'kds', 'linha_tempo', 'impressao'].includes(c),
        )
      : [];
    await garantirImpressoraDaLoja(this.db, tenantId, dto?.impressoraId ?? null, unidadeIdOrdem);

    const valores = {
      tenantId,
      unidadeId: unidadeIdOrdem,
      fichaId: dto.fichaId,
      itemSaidaId: dto?.itemSaidaId ?? null,
      quantidadePlanejada: String(qtd),
      unidade: unidadeDaOrdem,
      dataProducao: dto.dataProducao,
      horaInicio: dto?.horaInicio ?? null,
      horaFim: dto?.horaFim ?? null,
      setorId: dto?.setorId ?? null,
      funcaoId: dto?.funcaoId ?? null,
      colaboradorId: dto?.colaboradorId ?? null,
      status: dto?.liberar ? 'liberada' : 'planejada',
      canais,
      kdsEquipamentoId: dto?.kdsEquipamentoId ?? null,
      impressoraId: dto?.impressoraId ?? null,
      tarefaDefId: dto?.tarefaDefId ?? null,
      criadoPorId: atorId ?? null,
      // Encomenda de atacado (mig 185): vínculo com a venda + data combinada.
      comandaId: dto?.comandaId ?? null,
      origem: dto?.origem ?? null,
      dataEntrega: dto?.dataEntrega ?? null,
      obs: dto?.obs ?? null,
    };
    // A MESMA ordem reenviada (EST-R4-04 da auditoria do Estoque, rodada 4): a resposta do "Criar ordem" se perdia, a pessoa
    // tocava de novo e nasciam DUAS ordens (20 planejadas no lugar de 10). A gaveta manda a chave da intenção (uma por gaveta
    // aberta, a mesma no reenvio) e a ordem nasce com o id dela — a tabela sincroniza, então o id sai da chave (V42), sem índice
    // novo (V24). O reenvio igual devolve a ordem já criada, sem despachar os canais de novo (a via impressa, a tarefa); com
    // outro conteúdo, 409 com o que foi gravado. Duas ordens iguais de verdade têm chaves diferentes (a gaveta fecha ao criar).
    const idDaOrdem = chaveDaOrdem(dto?.chave) ? idOrdemDaChave(tenantId, String(dto.chave)) : null;
    if (idDaOrdem) {
      const ja = await this.ordemDaChave(tenantId, idDaOrdem);
      if (ja) return this.mesmaOrdemOuConflito(ja, valores, ficha);
    }
    const insercao = this.db.insert(ordemProducao).values(idDaOrdem ? { id: idDaOrdem, ...valores } : valores);
    const [row] = idDaOrdem
      ? await insercao.onConflictDoNothing({ target: ordemProducao.id }).returning()
      : await insercao.returning();
    if (!row) {
      // Duas chamadas com a mesma chave ao mesmo tempo: a 2ª espera a 1ª no `insert`, cai no conflito e devolve a dela.
      const ja = await this.ordemDaChave(tenantId, idDaOrdem!);
      if (ja) return this.mesmaOrdemOuConflito(ja, valores, ficha);
      throw new ConflictException('Esta ordem não pôde ser criada agora. Feche a gaveta, confira o quadro e crie de novo.');
    }
    await this.despacharCanais(tenantId, row, ficha);
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil: 'sistema',
      tipo: 'ordem_producao',
      acao: 'ordem_producao_criada',
      detalhe: { ordemId: row.id, fichaId: dto.fichaId, quantidade: qtd },
      origem: 'ordem-producao',
    });
    return row;
  }

  private async ordemDaChave(tenantId: string, id: string) {
    const [o] = await this.db
      .select()
      .from(ordemProducao)
      .where(and(eq(ordemProducao.id, id), eq(ordemProducao.tenantId, tenantId)));
    return o ?? null;
  }

  /**
   * A ordem já criada com a mesma chave: devolve se é a MESMA intenção (os campos que a pessoa escolhe — ficha, produto de saída,
   * quantidade, unidade, data e horas, setor, função, pessoa, canais, KDS, impressora, loja); senão 409 com o que foi gravado.
   * A situação não entra: a ordem pode ter andado (liberada → em produção) entre a 1ª resposta e o reenvio.
   */
  private mesmaOrdemOuConflito(ja: any, nova: Record<string, any>, ficha: any) {
    const texto = (v: unknown) => (v == null || v === '' ? null : String(v));
    const hora = (v: unknown) => (texto(v) ? String(v).slice(0, 5) : null); // o banco devolve 08:00:00; a tela manda 08:00
    const lista = (v: unknown) => (Array.isArray(v) ? [...v].map(String).sort().join(',') : '');
    const iguais =
      texto(ja.fichaId) === texto(nova.fichaId) &&
      texto(ja.itemSaidaId) === texto(nova.itemSaidaId) &&
      Number(ja.quantidadePlanejada) === Number(nova.quantidadePlanejada) &&
      texto(ja.unidade) === texto(nova.unidade) &&
      texto(ja.dataProducao)?.slice(0, 10) === texto(nova.dataProducao)?.slice(0, 10) &&
      hora(ja.horaInicio) === hora(nova.horaInicio) &&
      hora(ja.horaFim) === hora(nova.horaFim) &&
      texto(ja.setorId) === texto(nova.setorId) &&
      texto(ja.funcaoId) === texto(nova.funcaoId) &&
      texto(ja.colaboradorId) === texto(nova.colaboradorId) &&
      lista(ja.canais) === lista(nova.canais) &&
      texto(ja.kdsEquipamentoId) === texto(nova.kdsEquipamentoId) &&
      texto(ja.impressoraId) === texto(nova.impressoraId) &&
      texto(ja.unidadeId) === texto(nova.unidadeId);
    if (iguais) return ja;
    const data = texto(ja.dataProducao)?.slice(0, 10).split('-').reverse().join('/');
    throw new ConflictException({
      code: 'ORDEM_JA_CRIADA',
      message:
        `Esta ordem já foi criada com outros dados: ${Number(ja.quantidadePlanejada)} ${ja.unidade} de ` +
        `${ficha?.nome ?? 'a ficha escolhida'} para ${data}. Feche a gaveta e confira no quadro antes de criar outra.`,
      ordem: ja,
    });
  }

  // Fase 2 — canais escolhidos na ordem:
  //  • impressao   → enfileira uma ordem de serviço (com bloco de assinatura) na impressora
  //  • linha_tempo → cria uma tarefa_instancia (aparece na linha do tempo do gerente/C&O)
  //  • kds/app     → a ordem já fica visível no quadro/no app pelo próprio status (sem job)
  private async despacharCanais(tenantId: string, ordem: any, ficha: any) {
    const canais: string[] = Array.isArray(ordem.canais) ? ordem.canais : [];

    if (canais.includes('impressao') && ordem.impressoraId) {
      try {
        // Loja com servidor local ativo: vai por comando para ele (a fila da nuvem não é lida lá).
        await gravarOuEncaminharImpressao(this.db, {
          tenantId,
          unidadeId: ordem.unidadeId ?? null,
          equipamentoId: ordem.impressoraId,
          via: 'producao',
          conteudo: this.renderOrdemTicket(ordem, ficha),
        });
      } catch { /* impressão nunca bloqueia a criação */ }
    }

    if (canais.includes('linha_tempo') && ordem.unidadeId) {
      try {
        const [ti] = await this.db
          .insert(tarefaInstancia)
          .values({
            // Uma tarefa de linha do tempo por ordem de produção (mig 277): o id sai da
            // própria ordem, então a rotina rodando nos dois lados não cria duas.
            id: uuidDeChave(ordem.id, 'linha_tempo'),
            tenantId,
            unidadeId: ordem.unidadeId,
            data: ordem.dataProducao,
            funcaoId: ordem.funcaoId ?? null,
            setorId: ordem.setorId ?? null,
            colaboradorResolvidoId: ordem.colaboradorId ?? null,
            estado: 'pendente',
          })
          .returning({ id: tarefaInstancia.id });
        if (ti?.id)
          await this.db
            .update(ordemProducao)
            .set({ tarefaInstanciaId: ti.id, updatedAt: new Date() })
            .where(eq(ordemProducao.id, ordem.id));
      } catch { /* linha do tempo é best-effort */ }
    }
  }

  // Ordem de serviço impressa — com bloco de assinatura para lançamento manual depois.
  private renderOrdemTicket(ordem: any, ficha: any): string {
    const linhas = [
      '*** ORDEM DE PRODUÇÃO ***',
      `Ficha: ${ficha?.nome ?? '-'}`,
      `Planejado: ${ordem.quantidadePlanejada} ${ordem.unidade}`,
      `Data: ${ordem.dataProducao}${ordem.horaInicio ? ` ${ordem.horaInicio}` : ''}`,
      '',
      'Concluído:  [ ] Total   [ ] Parcial',
      'Rendeu: __________ ' + (ordem.unidade ?? 'un'),
      'Data/hora: ____/____  __:__',
      'Responsável: _____________________',
      'Assinatura: ______________________',
      '',
      '(lançar no sistema após a produção)',
    ];
    return linhas.join('\n');
  }

  // `situacao` corta no SERVIDOR, antes do limite: 'abertas' = tudo que ainda pede ação (a fazer,
  // em produção e as pendências de lançamento), sem período; 'encerradas' = o que já teve desfecho,
  // que a tela pede por período. Sem ele a lista são as 500 mais recentes de QUALQUER situação —
  // e uma pendência antiga some atrás de 500 ordens concluídas depois dela.
  //
  // PÁGINAS (EST-R4-09 da auditoria do Estoque, rodada 4): com mais de 500 abertas, a pendência crítica antiga ficava atrás das
  // 500 mais recentes e a tela (que filtra as pendências do que recebeu) não a via. Agora a ordem é estável — data, criação e id
  // — e `apos` (o `cursor` da última linha recebida) traz a página seguinte, sem repetir nem pular quem já veio, mesmo com ordens
  // mudando de situação entre uma página e outra. `limite` vai de 1 a 1000 (500 sem ele). Sem os dois, a resposta de sempre.
  async listar(
    tenantId: string,
    filtro: {
      status?: string;
      setorId?: string;
      de?: string;
      ate?: string;
      pendentes?: boolean;
      situacao?: 'abertas' | 'encerradas';
      apos?: string;
      limite?: number;
    } = {},
    escopoUnidadeId: string | null = null,
  ) {
    const cond: any[] = [eq(ordemProducao.tenantId, tenantId), isNull(ordemProducao.deletedAt)];
    if (filtro.apos) {
      const [d, c, i] = String(filtro.apos).split('|');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') || !c || Number.isNaN(Date.parse(c)) || !/^[0-9a-f-]{36}$/i.test(i ?? ''))
        throw new BadRequestException('Página inválida: recarregue a lista.');
      cond.push(sql`(${ordemProducao.dataProducao}, ${ordemProducao.createdAt}, ${ordemProducao.id}) < (${d}::date, ${c}::timestamptz, ${i}::uuid)`);
    }
    const limite = Math.min(1000, Math.max(1, Math.floor(Number(filtro.limite) || 500)));
    const esc = this.escopoUnidade(escopoUnidadeId);
    if (esc) cond.push(esc);
    if (filtro.situacao === 'encerradas') cond.push(inArray(ordemProducao.status, OrdemProducaoService.ENCERRADAS));
    if (filtro.situacao === 'abertas') cond.push(notInArray(ordemProducao.status, OrdemProducaoService.ENCERRADAS));
    if (filtro.status) cond.push(eq(ordemProducao.status, filtro.status));
    if (filtro.setorId) cond.push(eq(ordemProducao.setorId, filtro.setorId));
    if (filtro.de) cond.push(gte(ordemProducao.dataProducao, filtro.de));
    if (filtro.ate) cond.push(lte(ordemProducao.dataProducao, filtro.ate));
    // Pendências do gerente/C&O: tudo que ainda precisa de desfecho.
    if (filtro.pendentes)
      cond.push(inArray(ordemProducao.status, ['aguardando_lancamento', 'pendencia_critica']));

    const rows = await this.db
      .select({
        id: ordemProducao.id,
        fichaId: ordemProducao.fichaId,
        fichaNome: fichaTecnica.nome,
        quantidadePlanejada: ordemProducao.quantidadePlanejada,
        quantidadeProduzida: ordemProducao.quantidadeProduzida,
        unidade: ordemProducao.unidade,
        dataProducao: ordemProducao.dataProducao,
        horaInicio: ordemProducao.horaInicio,
        horaFim: ordemProducao.horaFim,
        status: ordemProducao.status,
        setorId: ordemProducao.setorId,
        setorNome: setor.nome,
        funcaoId: ordemProducao.funcaoId,
        colaboradorId: ordemProducao.colaboradorId,
        colaboradorNome: colaborador.nome,
        canais: ordemProducao.canais,
        kdsEquipamentoId: ordemProducao.kdsEquipamentoId,
        motivo: ordemProducao.motivo,
        obs: ordemProducao.obs,
        concluidaEm: ordemProducao.concluidaEm,
        // A posição da linha para pedir a página seguinte (`apos`), com o instante em microssegundos (o `Date` do JSON
        // cortaria em milissegundos e pularia a ordem criada no mesmo milissegundo).
        cursor: sql<string>`${ordemProducao.dataProducao}::text || '|' ||
          to_char(${ordemProducao.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || ${ordemProducao.id}::text`,
      })
      .from(ordemProducao)
      .leftJoin(fichaTecnica, eq(fichaTecnica.id, ordemProducao.fichaId))
      .leftJoin(setor, eq(setor.id, ordemProducao.setorId))
      .leftJoin(colaborador, eq(colaborador.id, ordemProducao.colaboradorId))
      .where(and(...cond))
      .orderBy(desc(ordemProducao.dataProducao), desc(ordemProducao.createdAt), desc(ordemProducao.id))
      .limit(limite);
    return rows;
  }

  async mudarStatus(
    tenantId: string,
    id: string,
    novo: string,
    patch: any = {},
    tx: any = this.db,
  ) {
    const [row] = await tx
      .update(ordemProducao)
      .set({ status: novo, updatedAt: new Date(), ...patch })
      .where(and(eq(ordemProducao.id, id), eq(ordemProducao.tenantId, tenantId)))
      .returning();
    return row;
  }

  async liberar(tenantId: string, id: string, escopoUnidadeId: string | null = null) {
    return this.comTrava(tenantId, id, escopoUnidadeId, async (tx, o) => {
      if (!['planejada', 'liberada'].includes(o.status))
        throw new BadRequestException('Ordem não pode ser liberada neste estado.');
      return this.mudarStatus(tenantId, id, 'liberada', {}, tx);
    });
  }

  /** De onde a produção pode começar: o que ainda está a fazer (`podeIniciar` da tela, `components/ordens/ordem.ts`). */
  static readonly INICIAM = ['planejada', 'liberada'];

  /** De onde "Lançar depois" (via impressa) pode ir para "aguardando lançamento" (EST-R1-99) — `podeLancarDepois` da tela. */
  static readonly LANCAM_DEPOIS = ['planejada', 'liberada', 'em_producao'];

  // INICIAR SÓ DO QUE ESTÁ A FAZER (EST-R1-37 da auditoria do Estoque): a guarda olhava só "cancelada" e "concluída…" — a ordem
  // assinada como NÃO concluída (falta de insumo) passava, o "Iniciar" de uma tela que ficou aberta a reabria em produção e a
  // conclusão total seguinte baixava os insumos, dava entrada no produzido e encerrava como concluída com o motivo da não
  // conclusão. Agora só `planejada` e `liberada` iniciam, conferido com a linha travada e mudado na MESMA transação; qualquer
  // outra situação (em produção, aguardando lançamento, pendência, encerrada) é 409 com a ordem de agora — a tela relê (V141).
  async iniciar(tenantId: string, id: string, escopoUnidadeId: string | null = null) {
    return this.comTrava(tenantId, id, escopoUnidadeId, async (tx, o) => {
      if (!OrdemProducaoService.INICIAM.includes(o.status)) throw this.situacaoMudou(o, 'iniciada');
      return this.mudarStatus(tenantId, id, 'em_producao', { iniciadaEm: new Date() }, tx);
    });
  }

  /** 409 de quem agiu sobre uma situação que já não é a que viu: diz a de agora e devolve a ordem (a tela relê). */
  private situacaoMudou(o: any, acao: string) {
    const rotulo: Record<string, string> = {
      em_producao: 'em produção',
      aguardando_lancamento: 'aguardando lançamento',
      pendencia_critica: 'com pendência crítica',
      concluida_total: 'concluída',
      concluida_parcial: 'concluída (parcial)',
      nao_concluida: 'não concluída',
      cancelada: 'cancelada',
    };
    return new ConflictException({
      code: 'ORDEM_MUDOU',
      message: `Esta ordem não pode ser ${acao}: ela está ${rotulo[o.status] ?? o.status}. Atualize o quadro.`,
      ordem: o,
    });
  }

  // Confirma a assinatura por PIN de um colaborador do tenant e devolve seu id.
  private async validarPin(tenantId: string, pin?: string): Promise<string> {
    if (!pin) throw new BadRequestException('Confirme com o PIN.');
    const gente = await this.db
      .select({ id: colaborador.id, pinHash: colaborador.pinHash })
      .from(colaborador)
      .where(
        and(
          eq(colaborador.tenantId, tenantId),
          isNotNull(colaborador.pinHash),
          isNull(colaborador.deletedAt),
        ),
      );
    // O PIN é único por pessoa na empresa (A17): compara com TODAS — com duas, o PIN não diz de quem é a assinatura: recusa.
    const achadas = await quemTemOPin(gente, String(pin));
    if (achadas.length > 1) throw new ForbiddenException(PIN_IGUAL_AO_DE_OUTRA);
    if (achadas[0]) return achadas[0].id;
    throw new ForbiddenException('PIN inválido.');
  }

  // Conclusão: 'total' | 'parcial' | 'nao'. Total/parcial disparam o produzir() com a
  // quantidade REAL (parcial usa a menor). 'nao' não movimenta estoque.
  async concluir(
    tenantId: string,
    id: string,
    dto: {
      tipo: 'total' | 'parcial' | 'nao';
      quantidadeProduzida?: number;
      pin?: string;
      motivo?: string;
      viaImpressa?: boolean;
    },
    escopoUnidadeId: string | null = null,
  ) {
    // Via impressa ("Lançar depois"): não movimenta agora; fica aguardando lançamento manual.
    // SÓ DO QUE AINDA ESTÁ A FAZER (EST-R1-99 da auditoria do Estoque, PDF R1): a guarda olhava só "encerrada" — a ordem em
    // PENDÊNCIA CRÍTICA (o dia da loja passou sem lançamento) voltava a "aguardando lançamento" sem desfecho nenhum e perdia a
    // urgência até a próxima promoção. Agora: a crítica é 409 que diz o que fazer (lançar total, parcial ou não concluída, ou
    // cancelar); "aguardando lançamento" de novo é repetição (devolve a ordem, nada muda); a que já não está a fazer é 409 com a
    // ordem de agora (V141). A tela só mostra o botão onde o servidor aceita (`LANCAM_DEPOIS`, `podeLancarDepois` da tela).
    if (dto.viaImpressa) {
      return this.comTrava(tenantId, id, escopoUnidadeId, async (tx, o) => {
        if (this.encerrada(o)) throw new BadRequestException('Ordem já encerrada.');
        if (o.status === 'aguardando_lancamento') return o;
        if (o.status === 'pendencia_critica')
          throw new ConflictException({
            code: 'ORDEM_MUDOU',
            message:
              'Esta ordem está com pendência crítica: registre como a produção terminou (total, parcial ou não concluída) ou cancele-a. ' +
              '"Lançar depois" não serve mais para ela.',
            ordem: o,
          });
        if (!OrdemProducaoService.LANCAM_DEPOIS.includes(o.status)) throw this.situacaoMudou(o, 'deixada para lançar depois');
        return this.mudarStatus(tenantId, id, 'aguardando_lancamento', {}, tx);
      });
    }

    // Assinatura digital: PIN de quem executou. Fica FORA da trava de propósito — é
    // um bcrypt por colaborador do tenant, e segurar a linha durante isso serializaria
    // a loja inteira atrás de uma conclusão.
    const assinanteId = await this.validarPin(tenantId, dto.pin);

    if (dto.tipo === 'nao') {
      if (!dto.motivo?.trim()) throw new BadRequestException('Informe o motivo da não conclusão.');
      const row = await this.comTrava(tenantId, id, escopoUnidadeId, async (tx, o) => {
        if (this.encerrada(o)) throw new BadRequestException('Ordem já encerrada.');
        return this.mudarStatus(
          tenantId,
          id,
          'nao_concluida',
          {
            concluidaEm: new Date(),
            concluidaPorId: assinanteId,
            motivo: dto.motivo!.trim(),
          },
          tx,
        );
      });
      await this.auditar(tenantId, assinanteId, id, 'nao_concluida', { motivo: dto.motivo });
      return { ...row, estoque: null };
    }

    // Baixa de insumos e encerramento da ordem no MESMO commit, com a linha travada:
    // duas conclusões simultâneas não passam mais as duas pela guarda de status.
    const { row, estoque, planejada, real, novoStatus } = await this.comTrava(
      tenantId,
      id,
      escopoUnidadeId,
      async (tx, o) => {
        if (this.encerrada(o)) throw new BadRequestException('Ordem já encerrada.');

        const planejada = Number(o.quantidadePlanejada) || 0;
        const real = dto.tipo === 'total' ? planejada : Number(dto.quantidadeProduzida);
        if (!(real > 0)) throw new BadRequestException('Informe a quantidade produzida.');
        if (dto.tipo === 'parcial' && real >= planejada)
          throw new BadRequestException('Parcial deve ser menor que o planejado. Use "total".');

        // Converte a quantidade da ordem -> unidade de rendimento e executa.
        const [ficha] = await tx
          .select()
          .from(fichaTecnica)
          .where(and(eq(fichaTecnica.id, o.fichaId), eq(fichaTecnica.tenantId, tenantId)));
        if (!ficha) throw new NotFoundException('Ficha técnica não encontrada.');
        const mult = this.multiplicadorFicha(ficha, real, o.unidade);
        // A ordem gravada com o produto de OUTRA ficha (antes da EST-R1-52) não dá entrada nele: a recusa diz como sair dela.
        if (o.itemSaidaId)
          await this.producao.exigirSaidaDaFicha(
            tx, tenantId, o.fichaId, o.itemSaidaId,
            'Esta ordem foi criada com ele: cancele-a e crie outra com o produto certo (ou sem produto de saída).',
          );

        // Idempotência (mig 024, índice único por ref): a ordem É a referência. Antes
        // `refId` nunca era gravado na criação, então o produzir() sorteava um UUID novo
        // a cada chamada e o índice nunca via duplicata — a trava do banco não existia.
        const refId = o.refId ?? o.id;
        const estoque = await this.producao.produzir(
          tenantId,
          assinanteId,
          'colaborador',
          {
            fichaId: o.fichaId,
            quantidade: mult,
            itemSaidaId: o.itemSaidaId ?? undefined,
            refId,
          } as any,
          tx,
          o.unidadeId,
        );

        const novoStatus = dto.tipo === 'total' ? 'concluida_total' : 'concluida_parcial';
        const row = await this.mudarStatus(
          tenantId,
          id,
          novoStatus,
          {
            quantidadeProduzida: String(real),
            concluidaEm: new Date(),
            concluidaPorId: assinanteId,
            refId: estoque?.refId ?? refId,
          },
          tx,
        );
        return { row, estoque, planejada, real, novoStatus };
      },
    );

    await this.auditar(tenantId, assinanteId, id, novoStatus, {
      planejada,
      produzida: real,
      insumosBaixados: estoque?.insumosBaixados,
    });
    return { ...row, estoque };
  }

  async cancelar(
    tenantId: string,
    atorId: string,
    id: string,
    motivo?: string,
    escopoUnidadeId: string | null = null,
  ) {
    // Sob trava: cancelar e concluir ao mesmo tempo baixava o estoque de uma ordem
    // que terminava cancelada.
    const row = await this.comTrava(tenantId, id, escopoUnidadeId, async (tx, o) => {
      if (o.status.startsWith('conclu'))
        throw new BadRequestException('Ordem concluída não é cancelada.');
      // A não concluída (e a já cancelada) também tem desfecho (EST-R1-37): cancelar por cima trocava o motivo e quem assinou —
      // a tela nem oferece (`podeCancelar`); quem tentar com a tela velha recebe 409 com a ordem de agora.
      if (this.encerrada(o)) throw this.situacaoMudou(o, 'cancelada');
      return this.mudarStatus(
        tenantId,
        id,
        'cancelada',
        {
          motivo: motivo?.trim() || 'cancelada',
          concluidaEm: new Date(),
          concluidaPorId: atorId ?? null,
        },
        tx,
      );
    });
    await this.auditar(tenantId, atorId, id, 'cancelada', { motivo });
    return row;
  }

  private async auditar(tenantId: string, atorId: string, ordemId: string, acao: string, detalhe: any) {
    await this.auditoria
      .registrar({
        tenantId,
        atorId,
        atorPerfil: 'colaborador',
        tipo: 'ordem_producao',
        acao: `ordem_producao_${acao}`,
        detalhe: { ordemId, ...detalhe },
        origem: 'ordem-producao',
      })
      .catch(() => {});
  }

  // ── Fase 3 — Recorrência (reaproveita tarefa_def) ─────────────────────────────
  // Cria uma definição recorrente que carrega a config da produção no jsonb. O job
  // diário materializa a ordem do dia a partir dela (idempotente pelo índice único).
  //
  // A loja, a ficha e a impressora passam pelas mesmas conferências do `criar`: a loja é a do
  // escopo de quem pede (ou é conferida contra a empresa) — nunca aceita crua do pedido —, a ficha
  // tem de ser da empresa e a impressora, da loja.
  async criarRecorrencia(tenantId: string, atorId: string, dto: any, escopoUnidadeId: string | null = null) {
    const unidadeId = escopoUnidadeId ?? (await this.unidadeDoTenant(tenantId, dto?.unidadeId ?? null));
    if (!dto?.fichaId || !unidadeId)
      throw new BadRequestException('Recorrência exige ficha e unidade.');
    const [ficha] = await this.db
      .select()
      .from(fichaTecnica)
      // A ficha excluída não começa uma recorrência (EST-R1-100: a rotina a suspenderia na primeira passada).
      .where(and(eq(fichaTecnica.id, dto.fichaId), eq(fichaTecnica.tenantId, tenantId), isNull(fichaTecnica.deletedAt)));
    if (!ficha) throw new NotFoundException('Ficha técnica não encontrada.');
    const unidadeDaOrdem = unidadeOuPadrao(dto?.unidade, 'Unidade da ordem');
    this.multiplicadorFicha(ficha, 1, unidadeDaOrdem); // a porção (EST-R1-36) e a unidade (EST-R1-82) sem conta: recusadas já aqui
    if (dto?.itemSaidaId) await this.producao.exigirSaidaDaFicha(this.db, tenantId, ficha.id, dto.itemSaidaId); // EST-F-01, EST-R1-52
    await garantirImpressoraDaLoja(this.db, tenantId, dto?.impressoraId ?? null, unidadeId);
    const valores = {
      tenantId,
      unidadeId,
      setorId: dto?.setorId ?? null,
      funcaoId: dto?.funcaoId ?? null,
      origem: 'recorrente',
      titulo: `Produção: ${dto?.titulo ?? 'ordem'}`,
      recorrenciaTipo: dto?.recorrenciaTipo ?? 'diaria',
      recorrenciaConfig: {
        ordemProducao: {
          fichaId: dto.fichaId,
          itemSaidaId: dto?.itemSaidaId ?? null,
          quantidade: Number(dto?.quantidadePlanejada) || 1,
          unidade: unidadeDaOrdem,
          setorId: dto?.setorId ?? null,
          funcaoId: dto?.funcaoId ?? null,
          colaboradorId: dto?.colaboradorId ?? null,
          canais: Array.isArray(dto?.canais) ? dto.canais : [],
          kdsEquipamentoId: dto?.kdsEquipamentoId ?? null,
          impressoraId: dto?.impressoraId ?? null,
          horaInicio: dto?.horaInicio ?? null,
        },
        dias: dto?.dias ?? null, // [0..6] p/ recorrência semanal; null = todo dia
      },
      horario: dto?.horaInicio ?? null,
    };
    // A MESMA recorrência reenviada (EST-R1-38 da auditoria do Estoque): a resposta do "Criar ordem" com "Repetir todo dia" se
    // perdia, a pessoa tocava de novo na mesma gaveta e nasciam DUAS definições — duas ordens de 4 no 1º dia e outras duas em cada
    // dia seguinte. Agora a gaveta manda a chave da intenção (a mesma até a resposta, também depois de recarregar —
    // `lib/intencao-pendente.ts`) e a definição nasce com o id dela (a `tarefa_def` sincroniza nos dois sentidos: id pela chave,
    // sem índice — V42/V24). O reenvio igual devolve a definição já criada; com outro conteúdo, 409 com o que foi gravado (V149).
    // Duas recorrências iguais de verdade têm chaves diferentes; sem chave (outros chamadores), como antes.
    const idDaDef = chaveDaOrdem(dto?.chave) ? uuidDeChave('ordem-recorrencia', tenantId, String(dto.chave)) : null;
    let def: any = idDaDef ? await this.recorrenciaDaChave(tenantId, idDaDef) : null;
    if (def) def = this.mesmaRecorrenciaOuConflito(def, valores, ficha);
    else {
      const insercao = this.db.insert(tarefaDef).values(idDaDef ? { id: idDaDef, ...valores } : valores);
      [def] = idDaDef ? await insercao.onConflictDoNothing({ target: tarefaDef.id }).returning() : await insercao.returning();
      if (!def) {
        // Duas chamadas com a mesma chave ao mesmo tempo: a 2ª espera a 1ª no `insert`, cai no conflito e devolve a dela.
        const ja = await this.recorrenciaDaChave(tenantId, idDaDef!);
        if (!ja) throw new ConflictException('Esta recorrência não pôde ser criada agora. Feche a gaveta, confira o quadro e crie de novo.');
        def = this.mesmaRecorrenciaOuConflito(ja, valores, ficha);
      }
    }
    // Já gera a de hoje se se aplicar — o "hoje" de CADA loja (EST-R5-03): sem a data, `gerarRecorrentes` usa o fuso gravado da
    // loja de cada definição. No reenvio também: a ordem do dia sai do id da definição + o dia, então não nasce a segunda.
    await this.gerarRecorrentes(tenantId).catch(() => {});
    return def;
  }

  private async recorrenciaDaChave(tenantId: string, id: string) {
    const [d] = await this.db
      .select()
      .from(tarefaDef)
      .where(and(eq(tarefaDef.id, id), eq(tarefaDef.tenantId, tenantId)));
    return d ?? null;
  }

  /**
   * A definição já criada com a mesma chave: devolve se é a MESMA intenção — todo campo que a gaveta (ou a API) escolhe: loja,
   * ficha, produto de saída, quantidade, unidade, setor, função, pessoa, canais, KDS, impressora, hora, título, tipo e dias —; senão
   * 409 com o que foi gravado (EST-R1-38, V149).
   */
  private mesmaRecorrenciaOuConflito(ja: any, nova: Record<string, any>, ficha: any) {
    const texto = (v: unknown) => (v == null || v === '' ? null : String(v));
    const hora = (v: unknown) => (texto(v) ? String(v).slice(0, 5) : null); // o banco devolve 08:00:00; a tela manda 08:00
    const lista = (v: unknown) => (Array.isArray(v) ? [...v].map(String).sort().join(',') : null);
    const a = ja.recorrenciaConfig?.ordemProducao ?? {};
    const b = nova.recorrenciaConfig.ordemProducao;
    const iguais =
      texto(ja.unidadeId) === texto(nova.unidadeId) &&
      texto(ja.setorId) === texto(nova.setorId) &&
      texto(ja.funcaoId) === texto(nova.funcaoId) &&
      texto(ja.titulo) === texto(nova.titulo) &&
      texto(ja.recorrenciaTipo) === texto(nova.recorrenciaTipo) &&
      hora(ja.horario) === hora(nova.horario) &&
      lista(ja.recorrenciaConfig?.dias) === lista(nova.recorrenciaConfig.dias) &&
      texto(a.fichaId) === texto(b.fichaId) &&
      texto(a.itemSaidaId) === texto(b.itemSaidaId) &&
      Number(a.quantidade) === Number(b.quantidade) &&
      texto(a.unidade) === texto(b.unidade) &&
      texto(a.setorId) === texto(b.setorId) &&
      texto(a.funcaoId) === texto(b.funcaoId) &&
      texto(a.colaboradorId) === texto(b.colaboradorId) &&
      (lista(a.canais) ?? '') === (lista(b.canais) ?? '') &&
      texto(a.kdsEquipamentoId) === texto(b.kdsEquipamentoId) &&
      texto(a.impressoraId) === texto(b.impressoraId) &&
      hora(a.horaInicio) === hora(b.horaInicio);
    if (iguais) return ja;
    throw new ConflictException({
      code: 'RECORRENCIA_JA_CRIADA',
      message:
        `Esta ordem recorrente já foi criada com outros dados: ${Number(a.quantidade)} ${a.unidade ?? ''} de ` +
        `${ficha?.nome ?? 'a ficha escolhida'} todo dia. Feche a gaveta e confira no quadro antes de criar outra.`,
      recorrencia: ja,
    });
  }

  // Materializa as ordens recorrentes de uma data (chamado pelo job diário).
  //
  // Sem `data` = o dia de HOJE de cada loja (EST-R5-03 da auditoria do Estoque, rodada 5): às 23h30 de 31/12 em Manaus o dia de
  // São Paulo (`hojeISO`) já é 01/01 — a ordem recorrente criada na loja de Manaus nascia para 01/01 (e o dia da semana conferido
  // era a sexta, não a quinta). Agora cada definição usa o dia do fuso gravado da SUA loja (`unidade.timezone`), inclusive para
  // conferir o dia da semana; a filial de São Paulo da mesma empresa segue com o dela. Com `data` (o teste, uma data escolhida):
  // essa data para todas.
  async gerarRecorrentes(tenantId: string, data?: string | null, agora: Date = new Date()) {
    const defs = await this.db
      .select()
      .from(tarefaDef)
      .where(
        and(
          eq(tarefaDef.tenantId, tenantId),
          eq(tarefaDef.origem, 'recorrente'),
          isNull(tarefaDef.deletedAt),
        ),
      );
    // O fuso gravado de cada loja das definições (uma leitura para todas).
    const lojas = data ? [] : [...new Set(defs.map((d) => d.unidadeId).filter((u): u is string => !!u))];
    const fusoDe = new Map<string, string | null>();
    if (lojas.length) {
      const fusos = await this.db
        .select({ id: unidade.id, timezone: unidade.timezone })
        .from(unidade)
        .where(and(eq(unidade.tenantId, tenantId), inArray(unidade.id, lojas)));
      for (const u of fusos) fusoDe.set(u.id, u.timezone ?? null);
    }
    const diaDa = (unidadeId: string | null) => data ?? dataNoFusoDaLoja(agora, unidadeId ? (fusoDe.get(unidadeId) ?? null) : null);
    // A FICHA DE CADA DEFINIÇÃO, CONFERIDA A CADA OCORRÊNCIA (EST-R1-100 da auditoria do Estoque, PDF R1): a definição guardava o
    // id da ficha e gerava a ordem LIBERADA todo dia, mesmo com a ficha excluída — a cozinha recebia uma ordem que não se conclui
    // (a ficha não existe mais) e o quadro se enchia delas. Agora: uma leitura das fichas VIVAS de todas as definições; a definição
    // cuja ficha foi excluída (ou não existe) não gera ordem e fica SUSPENSA (`recorrencia_config.suspensa`, mesclada no banco —
    // V82; a `tarefa_def` sincroniza pelo `updated_at`), e o gestor recebe o aviso de gestão UMA vez por definição (o
    // `kds.alerta.sistema` com id fixo e `soNovo`; só quem suspendeu agora avisa) + a auditoria. A suspensa não gera mais nada.
    const comFicha = defs.filter((d: any) => !d.recorrenciaConfig?.suspensa && d.recorrenciaConfig?.ordemProducao?.fichaId);
    const idsDeFicha = [...new Set(comFicha.map((d: any) => String(d.recorrenciaConfig.ordemProducao.fichaId)))].filter((id) => UUID.test(id));
    const vivas = new Set<string>();
    if (idsDeFicha.length) {
      const fs = await this.db
        .select({ id: fichaTecnica.id })
        .from(fichaTecnica)
        .where(and(eq(fichaTecnica.tenantId, tenantId), inArray(fichaTecnica.id, idsDeFicha), isNull(fichaTecnica.deletedAt)));
      for (const f of fs) vivas.add(f.id);
    }
    const semFicha = comFicha.filter((d: any) => !vivas.has(String(d.recorrenciaConfig.ordemProducao.fichaId)));
    if (semFicha.length) await this.suspenderSemFicha(tenantId, semFicha, agora);
    const suspensas = new Set(semFicha.map((d) => d.id));
    let criadas = 0;
    for (const d of defs) {
      const cfg: any = d.recorrenciaConfig;
      const op = cfg?.ordemProducao;
      if (!op?.fichaId) continue; // não é uma def de produção
      if (cfg?.suspensa || suspensas.has(d.id)) continue; // ficha excluída (EST-R1-100): não gera
      const dia = diaDa(d.unidadeId);
      const diaSemana = new Date(dia + 'T12:00:00Z').getUTCDay();
      if (Array.isArray(cfg?.dias) && cfg.dias.length && !cfg.dias.includes(diaSemana)) continue;
      try {
        // O id sai da chave de negócio (a definição + o dia): esta rotina roda na nuvem E no
        // servidor da loja, e o sincronismo casa linha por id. Com id aleatório cada lado criava
        // a SUA ordem do dia — e a segunda a chegar batia no índice único (tenant, def, data).
        await this.db.insert(ordemProducao).values({
          id: idOrdemRecorrente(d.id, dia),
          tenantId,
          unidadeId: d.unidadeId,
          fichaId: op.fichaId,
          itemSaidaId: op.itemSaidaId ?? null,
          quantidadePlanejada: String(op.quantidade ?? 1),
          unidade: normalizarUnidade(op.unidade) ?? op.unidade ?? 'unidade',
          dataProducao: dia,
          horaInicio: op.horaInicio ?? null,
          setorId: op.setorId ?? d.setorId ?? null,
          funcaoId: op.funcaoId ?? d.funcaoId ?? null,
          colaboradorId: op.colaboradorId ?? null,
          status: 'liberada',
          canais: op.canais ?? [],
          kdsEquipamentoId: op.kdsEquipamentoId ?? null,
          impressoraId: op.impressoraId ?? null,
          tarefaDefId: d.id,
        });
        criadas++;
      } catch { /* já existe (índice único) — ok */ }
    }
    // A via em papel das de hoje (quem pediu "Impressão"): não espera a próxima passada da rotina.
    // Se falhar aqui a ordem fica criada e a rotina de 10 em 10 minutos tenta de novo.
    if (!data || data === hojeISO())
      await this.imprimirRecorrentesDoDia(tenantId, agora).catch((e: any) =>
        this.log.warn(`via da ordem recorrente não gravada agora (a rotina tenta de novo): ${e?.message ?? e}`),
      );
    return criadas;
  }

  /**
   * Suspende as definições recorrentes cuja ficha foi excluída (EST-R1-100) — UMA gravação para todas, só as que ainda não
   * estavam suspensas (a gravação condicional diz quem suspendeu AGORA: a nuvem e o servidor da loja rodam a mesma rotina) — e
   * avisa o gestor de cada uma pelo caminho de aviso que já existe (aviso de gestão do KDS, id fixo por definição: o 2º lado
   * não duplica) + a auditoria. O aviso diz onde criar de novo: Tarefas › Pedidos de produção › "Nova ordem".
   */
  private async suspenderSemFicha(tenantId: string, defs: any[], agora: Date) {
    const ids = defs.map((d) => d.id as string);
    const fichaDe = new Map(defs.map((d) => [d.id as string, String(d.recorrenciaConfig?.ordemProducao?.fichaId ?? '')]));
    const r: any = await this.db.execute(sql`
      update tarefa_def
         set recorrencia_config = coalesce(recorrencia_config, '{}'::jsonb)
               || jsonb_build_object('suspensa', jsonb_build_object(
                    'motivo', 'ficha_excluida',
                    'fichaId', recorrencia_config -> 'ordemProducao' -> 'fichaId',
                    'em', ${agora.toISOString()}::text)),
             updated_at = now()
       where tenant_id = ${tenantId}
         and id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
         and deleted_at is null
         and (recorrencia_config -> 'suspensa') is null
      returning id, unidade_id as "unidadeId", titulo`);
    for (const def of (r.rows ?? r) as { id: string; unidadeId: string | null; titulo: string | null }[]) {
      const titulo = String(def.titulo ?? '').replace(/^Produção:\s*/i, '') || 'ordem recorrente';
      await this.auditoria.registrar({
        tenantId,
        atorPerfil: 'sistema',
        tipo: 'ordem_producao',
        acao: 'recorrencia_suspensa',
        unidadeId: def.unidadeId ?? null,
        entidadeTipo: 'tarefa_def',
        entidadeId: def.id,
        detalhe: { motivo: 'ficha_excluida', fichaId: fichaDe.get(def.id) || null },
        origem: 'ordem-producao',
      });
      this.events?.emit('kds.alerta.sistema', {
        tenantId,
        unidadeId: def.unidadeId ?? null,
        id: uuidDeChave('recorrencia-sem-ficha', def.id),
        soNovo: true,
        titulo: `Produção recorrente suspensa: ${titulo}`.slice(0, 200),
        detalhe:
          'A ficha técnica desta ordem recorrente foi excluída: ela não gera mais ordens. Se ainda for produzir, crie de novo em ' +
          'Tarefas › Pedidos de produção › "Nova ordem", com a ficha atual.',
        prioridade: 'alta',
        tipo: 'gestao', // aviso de gestão: as telas de preparo não recebem por padrão (mig 408)
      });
    }
  }

  // A VIA EM PAPEL DA ORDEM QUE SE REPETE — uma vez por ordem, na impressora escolhida.
  //
  // A ordem do dia pode nascer na nuvem ou no servidor da loja (e chegar ao outro lado pelo
  // sincronismo), então "imprimir quando criar" imprimiria duas vezes ou nenhuma. Em vez disso
  // esta rotina (de 10 em 10 minutos, e logo depois de gerar) olha as ordens recorrentes de HOJE
  // que pedem impressão e ainda não foram iniciadas, e grava a via com um id que sai da própria
  // ordem — a fila de impressão do lado que imprime serve de registro de "já saiu".
  //  • No servidor da loja: imprime ele (a fila dele é lida pelo worker da loja).
  //  • Na nuvem: só para loja SEM servidor local cadastrado (fila lida pelo agente dos caixas);
  //    a loja que tem servidor é ele quem imprime, quando estiver ligado.
  // Só entram as ordens criadas pela recorrência (o id delas diz): a ordem avulsa imprime na
  // criação, pelo `despacharCanais`. Devolve quantas vias gravou.
  //  • "HOJE" é o de cada loja (EST-R5-03): a ordem de 31/12 da loja de Manaus, criada às 23h30 dela (01/01 em São Paulo), ainda é
  //    a de hoje ali. A consulta pega a véspera, o dia e o seguinte de São Paulo (os fusos do Brasil cabem nisso) e o filtro
  //    final compara com o dia do fuso gravado da loja da ordem.
  async imprimirRecorrentesDoDia(soTenant?: string, agora: Date = new Date()): Promise<number> {
    const hoje = dataNoFuso(agora);
    const r: any = await this.db.execute(sql`
      select o.id, o.tenant_id as "tenantId", o.unidade_id as "unidadeId", o.impressora_id as "impressoraId",
             o.quantidade_planejada::text as "quantidadePlanejada", o.unidade,
             o.data_producao::text as "dataProducao", o.hora_inicio::text as "horaInicio", f.nome as "fichaNome",
             u.timezone as "fuso"
        from ordem_producao o
        join equipamento e on e.id = o.impressora_id and e.tenant_id = o.tenant_id and e.tipo = 'impressora' and e.ativo
        left join ficha_tecnica f on f.id = o.ficha_id
        left join unidade u on u.id = o.unidade_id and u.tenant_id = o.tenant_id
       where o.data_producao between ${somarDias(hoje, -1)}::date and ${somarDias(hoje, 1)}::date
         and o.tarefa_def_id is not null
         and o.id = md5(o.tarefa_def_id::text || o.data_producao::text)::uuid
         and o.canais @> '["impressao"]'::jsonb
         and o.status in ('planejada', 'liberada')
         and o.deleted_at is null
         ${soTenant ? sql`and o.tenant_id = ${soTenant}` : sql``}
         ${
           ehServidorLocal()
             ? sql``
             : sql`and not exists (
                     select 1 from equipamento s
                      where s.tenant_id = o.tenant_id and s.tipo = 'servidor_local' and s.ativo and s.integrador is null
                        and (o.unidade_id is null or s.unidade_id is null or s.unidade_id = o.unidade_id))`
         }
         and not exists (select 1 from impressao_job j where j.id = md5(o.id::text || 'impressao')::uuid)`);
    const ordens = ((r.rows ?? r) as any[]).filter((o) => String(o.dataProducao).slice(0, 10) === dataNoFusoDaLoja(agora, o.fuso));
    if (!ordens.length) return 0;
    // Uma gravação para todas as vias (o texto é montado aqui; o id repetido não entra de novo).
    const vias = ordens.map(
      (o) => sql`(${uuidDeChave(o.id, 'impressao')}::uuid, ${o.tenantId}::uuid, ${o.unidadeId}::uuid, ${o.impressoraId}::uuid, 'producao',
                  ${this.renderOrdemTicket({ ...o, horaInicio: o.horaInicio ? String(o.horaInicio).slice(0, 5) : null }, { nome: o.fichaNome })}::text)`,
    );
    const feito: any = await this.db.execute(sql`
      insert into impressao_job (id, tenant_id, unidade_id, equipamento_id, via, conteudo)
      values ${sql.join(vias, sql`, `)}
      on conflict (id) do nothing
      returning id`);
    return ((feito.rows ?? feito) as any[]).length;
  }

  /** O período do relatório (EST-R1-97 R2): `dias=N` termina no dia de HOJE da loja de quem pede — a tela não sabe o fuso dela. */
  periodoDoRelatorio(tenantId: string, unidadeId: string | null, consulta: ConsultaDoPeriodo): Promise<Periodo> {
    return periodoDaListaDoEstoque(this.db, tenantId, unidadeId, consulta);
  }

  // ── Fase 3 — Relatório planejado × produzido (onde a quebra aparece) ──────────
  async relatorio(
    tenantId: string,
    de?: string,
    ate?: string,
    escopoUnidadeId: string | null = null,
  ) {
    const cond: any[] = [
      eq(ordemProducao.tenantId, tenantId),
      isNull(ordemProducao.deletedAt),
      inArray(ordemProducao.status, ['concluida_total', 'concluida_parcial']),
    ];
    if (de) cond.push(gte(ordemProducao.dataProducao, de));
    if (ate) cond.push(lte(ordemProducao.dataProducao, ate));
    const escRel = this.escopoUnidade(escopoUnidadeId);
    if (escRel) cond.push(escRel);
    const rows = await this.db
      .select({
        id: ordemProducao.id,
        fichaNome: fichaTecnica.nome,
        dataProducao: ordemProducao.dataProducao,
        unidade: ordemProducao.unidade,
        planejada: ordemProducao.quantidadePlanejada,
        produzida: ordemProducao.quantidadeProduzida,
        status: ordemProducao.status,
      })
      .from(ordemProducao)
      .leftJoin(fichaTecnica, eq(fichaTecnica.id, ordemProducao.fichaId))
      .where(and(...cond))
      .orderBy(desc(ordemProducao.dataProducao))
      .limit(1000);
    const itens = rows.map((r) => {
      const p = Number(r.planejada) || 0;
      const q = Number(r.produzida) || 0;
      return { ...r, planejada: p, produzida: q, quebra: Number((p - q).toFixed(3)), aderencia: p ? Number(((q / p) * 100).toFixed(1)) : null };
    });
    // Os totais saem do banco, sobre o período INTEIRO: somados na lista, paravam nas 1000 linhas
    // dela e o resumo encolhia sem aviso. `itens` continua limitado; `ordens` diz quantas são.
    //
    // E POR UNIDADE (EST-R2-24 da auditoria do Estoque, PDF R2): a soma juntava os números crus de todas as ordens — 1 kg + 1000 g
    // planejados e 0,5 kg + 500 g feitos davam "1.001 planejado, 501 produzido, 50%". Agora o banco soma por unidade da ordem e
    // cada soma vai para a medida da família (`totaisDoRelatorio`: grama → kg, ml → litro); o que não se converte (porção,
    // unidade, caixa) fica numa linha própria. Os campos de antes só valem com UMA unidade no período (senão `null`).
    const grupos = await this.db
      .select({
        unidade: ordemProducao.unidade,
        ordens: sql<number>`count(*)::int`,
        planejado: sql<string>`coalesce(sum(${ordemProducao.quantidadePlanejada}), 0)`,
        produzido: sql<string>`coalesce(sum(${ordemProducao.quantidadeProduzida}), 0)`,
      })
      .from(ordemProducao)
      .where(and(...cond))
      .groupBy(ordemProducao.unidade);
    return { itens, resumo: totaisDoRelatorio(grupos) };
  }

  // Job diário: ordens em aguardando_lancamento cujo dia previsto JÁ ACABOU viram pendencia_critica (sobem no painel do
  // gerente/C&O; exigem desfecho).
  //
  // O DIA QUE ACABOU É O DA PRÓPRIA LOJA (EST-R1-98 da auditoria do Estoque, PDF R1): o corte era "ontem em São Paulo" para todas
  // as ordens — às 03h30 UTC de 07/12 (23h30 de 06/12 em Manaus) a ordem de 06/12 da loja de Manaus já virava pendência crítica,
  // com o dia dela ainda aberto. Agora cada ordem compara a data dela com o HOJE do fuso gravado da sua loja (`unidade.timezone`;
  // sem a loja, o da única loja da empresa — a régua do `fusoDaLojaDoEstoque`; fuso ausente ou inválido = o da operação): crítica
  // só quando `data_producao < hoje da loja`. Uma leitura dos pares (empresa, loja, fuso) que têm ordem aguardando, o dia de cada
  // par aqui (o `Intl` do Node, como o resto do projeto) e UMA gravação para todas (`from (values …)`) — nada de laço de N.
  // `soTenant` = só a empresa do teste (V32); o job chama sem nada (todas).
  async promoverPendenciasCriticas(soTenant?: string, agora: Date = new Date()) {
    const r: any = await this.db.execute(sql`
      select distinct o.tenant_id as "tenantId", o.unidade_id as "unidadeId",
             case when o.unidade_id is not null then u.timezone
                  else (select case when count(*) = 1 then min(x.timezone) end
                          from unidade x where x.tenant_id = o.tenant_id and x.deleted_at is null) end as fuso
        from ordem_producao o
        left join unidade u on u.id = o.unidade_id and u.tenant_id = o.tenant_id
       where o.status = 'aguardando_lancamento'
         and o.deleted_at is null
         ${soTenant ? sql`and o.tenant_id = ${soTenant}` : sql``}`);
    const pares = (r.rows ?? r) as { tenantId: string; unidadeId: string | null; fuso: string | null }[];
    if (!pares.length) return 0;
    const dias = pares.map((p) => sql`(${p.tenantId}::uuid, ${p.unidadeId}::uuid, ${dataNoFusoDaLoja(agora, p.fuso)}::date)`);
    const feito: any = await this.db.execute(sql`
      update ordem_producao o
         set status = 'pendencia_critica', updated_at = now()
        from (values ${sql.join(dias, sql`, `)}) as v(tenant_id, unidade_id, hoje)
       where o.tenant_id = v.tenant_id
         and o.unidade_id is not distinct from v.unidade_id
         and o.status = 'aguardando_lancamento'
         and o.deleted_at is null
         and o.data_producao < v.hoje
      returning o.id`);
    return ((feito.rows ?? feito) as any[]).length;
  }
}
