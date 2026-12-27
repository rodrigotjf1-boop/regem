import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { aparelho, colaborador, pedidoManutencao, unidade } from '../../db/schema';
import { condUnidade } from '../../common/filtro-unidade';
import { hojeISO, somarDias } from '../../common/data';
import { AuditoriaService } from '../auditoria/auditoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
const STATUS = ['aberto', 'em_andamento', 'concluido_parcial', 'concluido', 'cancelado'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Sem concluir em 15 dias, o presidente responde: manter, concluir ou excluir. */
const DIAS_ATE_PERGUNTAR = 15;

/** Quem muda um pedido, e em qual loja: a mesma régua da lista (`loja` nula = todas, que só o presidente enxerga). */
export interface QuemMuda {
  tenantId: string;
  atorId: string | null;
  atorPerfil: string;
  loja: string | null;
}

/** O que as respostas levam do pedido. */
const DO_PEDIDO = {
  id: pedidoManutencao.id,
  tenantId: pedidoManutencao.tenantId,
  unidadeId: pedidoManutencao.unidadeId,
  equipamentoId: pedidoManutencao.equipamentoId,
  equipamentoRef: pedidoManutencao.equipamentoRef,
  aparelhoId: pedidoManutencao.aparelhoId,
  titulo: pedidoManutencao.titulo,
  descricao: pedidoManutencao.descricao,
  fotos: pedidoManutencao.fotos,
  prioridade: pedidoManutencao.prioridade,
  status: pedidoManutencao.status,
  criadoPorId: pedidoManutencao.criadoPorId,
  responsavelId: pedidoManutencao.responsavelId,
  delegadoEm: pedidoManutencao.delegadoEm,
  prazo15d: pedidoManutencao.prazo15d,
  alerta15dEm: pedidoManutencao.alerta15dEm,
  decisao15d: pedidoManutencao.decisao15d,
  resolvidoEm: pedidoManutencao.resolvidoEm,
  resolvidoPorId: pedidoManutencao.resolvidoPorId,
  motivo: pedidoManutencao.motivo,
  createdAt: pedidoManutencao.createdAt,
  updatedAt: pedidoManutencao.updatedAt,
  deletedAt: pedidoManutencao.deletedAt,
};

@Injectable()
export class PedidoManutencaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly events: EventEmitter2,
    private readonly auditoria: AuditoriaService,
  ) {}

  // Abre um pedido de manutenção (qualquer colaborador). Até 3 fotos. Cria alerta
  // ao presidente/C&O (que muda status ou delega ao gerente).
  // `aparelhoId` = de qual aparelho do cadastro é o conserto (mig 627): a loja do pedido é a dele. `id` = o do diálogo que abriu: a
  // repetição da rede devolve o mesmo pedido, sem outro aviso.
  async criar(
    tenantId: string,
    atorId: string | null,
    dto: {
      id?: string;
      titulo?: string;
      descricao?: string;
      equipamentoId?: string;
      equipamentoRef?: string;
      aparelhoId?: string | null;
      prioridade?: string;
      fotos?: string[];
      unidadeId?: string;
    },
    atual: string | null = null,
  ) {
    const titulo = (dto.titulo ?? '').trim();
    if (!titulo) throw new BadRequestException('Descreva o que está com defeito.');
    const fotos = Array.isArray(dto.fotos) ? dto.fotos.filter(Boolean).slice(0, 3) : [];
    if (dto.id && !UUID.test(dto.id)) throw new BadRequestException('Pedido inválido. Abra a tela de novo.');
    const doCadastro = dto.aparelhoId ? await this.aparelhoDaLoja(tenantId, dto.aparelhoId, atual) : null;
    const [row] = await this.db
      .insert(pedidoManutencao)
      .values({
        ...(dto.id ? { id: dto.id } : {}),
        tenantId,
        unidadeId: atual ?? doCadastro?.unidadeId ?? (dto.unidadeId ? await this.lojaDaEmpresa(tenantId, dto.unidadeId) : null),
        equipamentoId: dto.equipamentoId ?? null,
        equipamentoRef: dto.equipamentoRef ?? doCadastro?.nome ?? null,
        aparelhoId: doCadastro?.id ?? null,
        titulo,
        descricao: dto.descricao ?? null,
        fotos: fotos as any,
        prioridade: ['baixa', 'normal', 'alta', 'critica'].includes(dto.prioridade ?? '')
          ? (dto.prioridade as string)
          : 'normal',
        criadoPorId: atorId ?? null,
        // O dia é o da operação: à noite, o UTC já está no dia seguinte.
        prazo15d: somarDias(hojeISO(), DIAS_ATE_PERGUNTAR),
      })
      .onConflictDoNothing({ target: pedidoManutencao.id })
      .returning(DO_PEDIDO);
    if (!row) return this.oQueJaAbriu(tenantId, dto.id!, titulo, doCadastro?.id ?? null);
    // Alerta ao C&O/gerente (mesmo canal dos alertas de sistema). Com a LOJA do pedido (ERR-494): sem ela, o pedido de
    // manutenção de uma loja tocava nas telas de todas as lojas da rede. É aviso de GESTÃO (decisão do dono, 16/11/2026):
    // sem o tipo ele caía em "loja" e tocava também nas telas de preparo, que não têm o que fazer com ele.
    this.events.emit('kds.alerta.sistema', {
      tenantId,
      unidadeId: row.unidadeId ?? null,
      titulo: '🛠️ Novo pedido de manutenção',
      detalhe: titulo,
      prioridade: row.prioridade === 'critica' ? 'danger' : 'alta',
      tipo: 'gestao', // as telas de preparo não recebem por padrão (mig 408)
    });
    await this.auditoria.registrar({
      tenantId,
      atorId: atorId ?? undefined,
      atorPerfil: 'execucao',
      tipo: 'modulos',
      acao: 'abriu_manutencao',
      entidadeTipo: 'pedido_manutencao',
      entidadeId: row.id,
      detalhe: { titulo },
    });
    return row;
  }

  async listar(tenantId: string, atual: string | null = null) {
    const rows = await this.db
      .select({
        id: pedidoManutencao.id,
        titulo: pedidoManutencao.titulo,
        descricao: pedidoManutencao.descricao,
        equipamentoRef: pedidoManutencao.equipamentoRef,
        aparelhoId: pedidoManutencao.aparelhoId,
        fotos: pedidoManutencao.fotos,
        prioridade: pedidoManutencao.prioridade,
        status: pedidoManutencao.status,
        responsavelId: pedidoManutencao.responsavelId,
        responsavelNome: colaborador.nome,
        prazo15d: pedidoManutencao.prazo15d,
        decisao15d: pedidoManutencao.decisao15d,
        motivo: pedidoManutencao.motivo,
        resolvidoEm: pedidoManutencao.resolvidoEm,
        createdAt: pedidoManutencao.createdAt,
      })
      .from(pedidoManutencao)
      .leftJoin(colaborador, eq(colaborador.id, pedidoManutencao.responsavelId))
      .where(
        and(
          eq(pedidoManutencao.tenantId, tenantId),
          condUnidade(pedidoManutencao.unidadeId, atual),
          isNull(pedidoManutencao.deletedAt),
        ),
      )
      .orderBy(desc(pedidoManutencao.createdAt))
      .limit(200);
    return rows;
  }

  /** O pedido que esta pessoa alcança: o da loja em uso, pela mesma régua da lista. O de outra loja, para ela, não existe. */
  private oPedido(quem: Pick<QuemMuda, 'tenantId' | 'loja'>, id: string) {
    return and(
      eq(pedidoManutencao.id, id),
      eq(pedidoManutencao.tenantId, quem.tenantId),
      condUnidade(pedidoManutencao.unidadeId, quem.loja),
      isNull(pedidoManutencao.deletedAt),
    );
  }

  private async carregar(quem: QuemMuda, id: string) {
    const [p] = UUID.test(id) ? await this.db.select({ status: pedidoManutencao.status }).from(pedidoManutencao).where(this.oPedido(quem, id)) : [];
    if (!p) throw new NotFoundException('Pedido de manutenção não encontrado.');
    return p;
  }

  /** A gravação confere de novo a loja e se o pedido ainda existe: outra pessoa pode ter excluído no meio. */
  private async gravar(quem: QuemMuda, id: string, mudou: Partial<typeof pedidoManutencao.$inferInsert>) {
    const [row] = await this.db
      .update(pedidoManutencao)
      .set({ ...mudou, updatedAt: new Date() })
      .where(this.oPedido(quem, id))
      .returning(DO_PEDIDO);
    if (!row) throw new NotFoundException('Pedido de manutenção não encontrado.');
    return row;
  }

  /** O aparelho do cadastro, na loja em uso. */
  private async aparelhoDaLoja(tenantId: string, id: string, atual: string | null) {
    const [a] = UUID.test(id)
      ? await this.db
          .select({ id: aparelho.id, nome: aparelho.nome, unidadeId: aparelho.unidadeId })
          .from(aparelho)
          .where(and(eq(aparelho.id, id), eq(aparelho.tenantId, tenantId), condUnidade(aparelho.unidadeId, atual), isNull(aparelho.deletedAt)))
      : [];
    if (!a) throw new NotFoundException({ message: 'Aparelho não encontrado.', code: 'APARELHO_NAO_ENCONTRADO' });
    return a;
  }

  private async lojaDaEmpresa(tenantId: string, id: string): Promise<string> {
    const [l] = UUID.test(id) ? await this.db.select({ id: unidade.id }).from(unidade).where(and(eq(unidade.id, id), eq(unidade.tenantId, tenantId), isNull(unidade.deletedAt))) : [];
    if (!l) throw new NotFoundException({ message: 'Loja não encontrada.', code: 'LOJA_NAO_ENCONTRADA' });
    return l.id;
  }

  /** A repetição do mesmo diálogo: o pedido que a primeira tentativa abriu. O mesmo id com outro conteúdo não é repetição. */
  private async oQueJaAbriu(tenantId: string, id: string, titulo: string, aparelhoId: string | null) {
    const [p] = await this.db.select(DO_PEDIDO).from(pedidoManutencao).where(and(eq(pedidoManutencao.id, id), eq(pedidoManutencao.tenantId, tenantId)));
    if (!p || p.titulo !== titulo || p.aparelhoId !== aparelhoId)
      throw new ConflictException({ message: 'Este pedido já foi aberto com outro texto. Abra a tela de novo.', code: 'PEDIDO_JA_ABERTO' });
    return p;
  }

  // C&O delega ao gerente responsável.
  async delegar(quem: QuemMuda, id: string, responsavelId: string) {
    await this.carregar(quem, id);
    const [pessoa] = UUID.test(responsavelId ?? '')
      ? await this.db
          .select({ id: colaborador.id })
          .from(colaborador)
          .where(and(eq(colaborador.id, responsavelId), eq(colaborador.tenantId, quem.tenantId), isNull(colaborador.deletedAt)))
      : [];
    if (!pessoa) throw new BadRequestException({ message: 'Escolha alguém da empresa para cuidar do pedido.', code: 'RESPONSAVEL_INVALIDO' });
    const row = await this.gravar(quem, id, { responsavelId: pessoa.id, delegadoEm: new Date(), status: 'em_andamento' });
    await this.auditoria.registrar({
      ...this.quemFez(quem),
      tipo: 'modulos', acao: 'delegou_manutencao',
      entidadeTipo: 'pedido_manutencao', entidadeId: id, detalhe: { responsavelId },
    });
    return row;
  }

  // Muda o status (só C&O ou o gerente delegado). Concluído parcial segue aguardando.
  async mudarStatus(quem: QuemMuda, id: string, status: string, motivo?: string) {
    if (!STATUS.includes(status)) throw new BadRequestException('Status inválido.');
    const p = await this.carregar(quem, id);
    const patch: any = { status };
    if (status === 'concluido') {
      patch.resolvidoEm = new Date();
      patch.resolvidoPorId = quem.atorId;
    }
    if (motivo != null) patch.motivo = motivo;
    const row = await this.gravar(quem, id, patch);
    await this.auditoria.registrar({
      ...this.quemFez(quem),
      tipo: 'modulos', acao: 'status_manutencao',
      entidadeTipo: 'pedido_manutencao', entidadeId: id, detalhe: { de: p.status, para: status, motivo },
    });
    return row;
  }

  // Resposta do C&O ao alerta de 15 dias: manter | concluir | excluir.
  async decidir15d(quem: QuemMuda, id: string, decisao: string) {
    if (!['manter', 'concluir', 'excluir'].includes(decisao))
      throw new BadRequestException('Decisão inválida.');
    if (decisao === 'excluir') return this.excluir(quem, id, 'Descartado após 15 dias');
    await this.carregar(quem, id);
    const patch: any = { decisao15d: decisao };
    if (decisao === 'concluir') {
      patch.status = 'concluido';
      patch.resolvidoEm = new Date();
      patch.resolvidoPorId = quem.atorId;
    }
    return this.gravar(quem, id, patch);
  }

  async excluir(quem: QuemMuda, id: string, motivo?: string) {
    if (!motivo?.trim()) throw new BadRequestException('Informe o motivo da exclusão.');
    await this.carregar(quem, id);
    const row = await this.gravar(quem, id, { deletedAt: new Date(), motivo });
    await this.auditoria.registrar({
      ...this.quemFez(quem),
      tipo: 'modulos', acao: 'excluiu_manutencao',
      entidadeTipo: 'pedido_manutencao', entidadeId: id, detalhe: { motivo },
    });
    return row;
  }

  private quemFez(quem: QuemMuda) {
    return { tenantId: quem.tenantId, atorId: quem.atorId ?? undefined, atorPerfil: quem.atorPerfil };
  }

  // Job diário (15 dias): pedidos abertos há mais de 15 dias, ainda não alertados,
  // disparam a pergunta ao C&O (manter / concluir / excluir). Retorna quantos.
  // ERR-075: roda SÓ na nuvem (o `JobsService` pula no servidor da loja) — lá a tabela não é filtrada por loja e o aviso, sem
  // loja nem tipo, tocava no KDS de uma loja o pedido de manutenção de outra. O aviso é de GESTÃO (para o C&O), com a loja
  // do pedido: as telas de preparo não recebem (mig 408).
  async promoverAntigos(): Promise<number> {
    const abertos = await this.db
      .select({ id: pedidoManutencao.id, tenantId: pedidoManutencao.tenantId, unidadeId: pedidoManutencao.unidadeId, titulo: pedidoManutencao.titulo })
      .from(pedidoManutencao)
      .where(
        and(
          isNull(pedidoManutencao.deletedAt),
          isNull(pedidoManutencao.alerta15dEm),
          // O dia é o da operação (ERR-460), não o do banco da nuvem.
          lt(pedidoManutencao.prazo15d, sql`${hojeISO()}::date`),
          sql`${pedidoManutencao.status} not in ('concluido','cancelado')`,
        ),
      );
    for (const p of abertos) {
      await this.db
        .update(pedidoManutencao)
        .set({ alerta15dEm: new Date(), updatedAt: new Date() })
        .where(eq(pedidoManutencao.id, p.id));
      this.events.emit('kds.alerta.sistema', {
        tenantId: p.tenantId,
        unidadeId: p.unidadeId ?? null,
        titulo: '⏳ Manutenção pendente há 15 dias',
        detalhe: `${p.titulo} — manter, concluir ou excluir?`,
        prioridade: 'danger',
        tipo: 'gestao',
      });
    }
    return abertos.length;
  }
}
