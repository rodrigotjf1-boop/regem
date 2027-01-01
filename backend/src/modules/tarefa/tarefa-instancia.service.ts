import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { condUnidade } from '../../common/filtro-unidade';
import { idTarefaInstancia } from '../../common/id-deterministico';
import { gravarEntitlement } from '../../common/gravar-entitlement';
import {
  tarefaDef,
  tarefaInstancia,
  escalaAlocacao,
  etiqueta,
  setor,
  funcao,
  colaborador,
  entitlement,
} from '../../db/schema';
import { resolverColaboradorTarefa } from '../../common/regras-negocio';
import { conferirAsMarcas, guardarAsMarcas } from '../camera-e-foto/marcas-da-tarefa';
import { maquinaNoTexto } from '../saude-trabalho/no-titulo';
import { comOTreino, treinoDaTarefa } from '../saude-trabalho/tarefa-da-maquina';
import { InstanciarTarefaDto } from './dto/instanciar-tarefa.dto';
import { ConcluirTarefaDto } from './dto/concluir-tarefa.dto';

// Hierarquia p/ a trava de editar/excluir por nível de quem criou a tarefa (mig 235).
const RANK_NIVEL: Record<string, number> = { execucao: 1, supervisao: 2, gerente: 3, presidente: 4 };

@Injectable()
export class TarefaInstanciaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // Late-binding: resolve o colaborador da tarefa pela escala do dia.
  async instanciar(tenantId: string, dto: InstanciarTarefaDto) {
    const [def] = await this.db
      .select()
      .from(tarefaDef)
      .where(
        and(
          eq(tarefaDef.id, dto.tarefaDefId),
          eq(tarefaDef.tenantId, tenantId),
          isNull(tarefaDef.deletedAt),
        ),
      );
    if (!def) throw new NotFoundException('Tarefa não encontrada');

    // 1) override explícito vence; 2) senão, quem está na etiqueta naquela data.
    let alocacaoColaboradorId: string | null = null;
    if (!def.colaboradorOverrideId && def.etiquetaId) {
      const [aloc] = await this.db
        .select({ colaboradorId: escalaAlocacao.colaboradorId })
        .from(escalaAlocacao)
        .where(
          and(
            eq(escalaAlocacao.tenantId, tenantId),
            eq(escalaAlocacao.etiquetaId, def.etiquetaId),
            eq(escalaAlocacao.data, dto.data),
            isNull(escalaAlocacao.deletedAt),
          ),
        )
        .limit(1);
      alocacaoColaboradorId = aloc?.colaboradorId ?? null;
    }
    // Prioridade do responsável: escolha explícita de quem cria (um escalado da
    // função/setor) > override do def > escalado da etiqueta. Ausente = em aberto.
    const escolhidoId =
      dto.colaboradorResolvidoId ??
      resolverColaboradorTarefa(def.colaboradorOverrideId, alocacaoColaboradorId);
    // A tarefa da máquina não cai para quem não tem o treino dela: nasce sem dono, e a resposta diz por quê e quem pode (SST-8).
    const treino = await treinoDaTarefa(this.db, tenantId, { lojaId: def.unidadeId, titulo: def.titulo, dia: dto.data, horario: def.horario, donoId: escolhidoId });
    const colaboradorResolvidoId = treino ? null : escolhidoId;

    const [row] = await this.db
      .insert(tarefaInstancia)
      .values({
        // id nasce da chave de negócio (mig 277): definição + loja + dia. A rotina que
        // materializa a tarefa do dia roda na nuvem E no servidor local; com id aleatório,
        // os dois criariam a mesma tarefa duas vezes e ela apareceria duplicada no Meu Dia.
        id: idTarefaInstancia(def.id, def.unidadeId, dto.data),
        tenantId,
        unidadeId: def.unidadeId,
        tarefaDefId: def.id,
        data: dto.data,
        etiquetaId: def.etiquetaId,
        funcaoId: def.funcaoId, // snapshot da função-alvo
        setorId: def.setorId,
        colaboradorResolvidoId,
      })
      .returning();
    return treino ? { ...row, treino } : row;
  }

  // Escalados de uma função (+setor opcional) numa data — para quem cria a tarefa
  // escolher o responsável (ou deixar "em aberto"). Resolve o caso de vários
  // escalados na mesma função (lojas grandes).
  async responsaveis(
    tenantId: string,
    data: string,
    funcaoId: string,
    setorId?: string,
  ) {
    const conds = [
      eq(escalaAlocacao.tenantId, tenantId),
      eq(escalaAlocacao.data, data),
      isNull(escalaAlocacao.deletedAt),
      eq(etiqueta.funcaoId, funcaoId),
    ];
    if (setorId) conds.push(eq(etiqueta.setorId, setorId));
    return this.db
      .selectDistinct({ id: colaborador.id, nome: colaborador.nome })
      .from(escalaAlocacao)
      .innerJoin(etiqueta, eq(etiqueta.id, escalaAlocacao.etiquetaId))
      .innerJoin(colaborador, eq(colaborador.id, escalaAlocacao.colaboradorId))
      .where(and(...conds))
      .orderBy(colaborador.nome);
  }

  // Lista enriquecida (título, setor, responsável) para a tela "Meu Dia".
  findAll(tenantId: string, data?: string) {
    const conds = [
      eq(tarefaInstancia.tenantId, tenantId),
      isNull(tarefaInstancia.deletedAt),
    ];
    if (data) conds.push(eq(tarefaInstancia.data, data));
    return this.db
      .select({
        id: tarefaInstancia.id,
        unidadeId: tarefaInstancia.unidadeId,
        data: tarefaInstancia.data,
        estado: tarefaInstancia.estado,
        motivo: tarefaInstancia.motivo,
        titulo: tarefaDef.titulo,
        horario: tarefaDef.horario,
        tarefaDefId: tarefaInstancia.tarefaDefId,
        criadoEm: tarefaDef.createdAt,
        horarioFim: tarefaDef.horarioFim,
        prioridade: tarefaDef.prioridade,
        criadoPorNivel: tarefaDef.criadoPorNivel,
        etiquetaSigla: etiqueta.sigla,
        etiquetaContador: etiqueta.contador,
        // Setor/função: snapshot da instância (novo cadastro) ou via etiqueta (legado).
        setorId: sql<string | null>`coalesce(${tarefaInstancia.setorId}, ${etiqueta.setorId})`,
        setorNome: setor.nome,
        setorIcone: setor.icone,
        funcaoId: tarefaInstancia.funcaoId,
        funcaoNome: funcao.nome,
        colaboradorId: tarefaInstancia.colaboradorResolvidoId,
        colaboradorNome: colaborador.nome,
        fotos: tarefaInstancia.fotos,
        concluidoEm: tarefaInstancia.concluidoEm,
      })
      .from(tarefaInstancia)
      .leftJoin(tarefaDef, eq(tarefaInstancia.tarefaDefId, tarefaDef.id))
      .leftJoin(etiqueta, eq(tarefaInstancia.etiquetaId, etiqueta.id))
      .leftJoin(
        setor,
        eq(setor.id, sql`coalesce(${tarefaInstancia.setorId}, ${etiqueta.setorId})`),
      )
      .leftJoin(funcao, eq(funcao.id, tarefaInstancia.funcaoId))
      .leftJoin(
        colaborador,
        eq(tarefaInstancia.colaboradorResolvidoId, colaborador.id),
      )
      .where(and(...conds));
  }

  /** A mesma lista, para quem distribui as tarefas: a da máquina sem quem possa usá-la diz por quê e quem tem o treino. */
  async listaDeQuemDistribui(tenantId: string, data?: string) {
    return comOTreino(this.db, tenantId, await this.findAll(tenantId, data));
  }

  // Política de foto (presidente/C&O): exigir foto na conclusão e/ou na parcial.
  // Guardada em entitlement (sem tabela nova), como o pdv_caixa_livre.
  async politicaFoto(tenantId: string): Promise<{ conclusao: boolean; parcial: boolean }> {
    const rows = await this.db
      .select({ modulo: entitlement.modulo, ativo: entitlement.ativo })
      .from(entitlement)
      .where(eq(entitlement.tenantId, tenantId));
    const on = (m: string) => rows.find((r) => r.modulo === m)?.ativo ?? false;
    return { conclusao: on('tarefa_foto_conclusao'), parcial: on('tarefa_foto_parcial') };
  }

  async setPoliticaFoto(
    tenantId: string,
    dto: { conclusao?: boolean; parcial?: boolean },
  ) {
    // Dois salvamentos juntos (ERR-391): `gravarEntitlement` cria a linha se não existe e grava pela chave natural.
    const upsert = async (modulo: string, ativo: boolean) => gravarEntitlement(this.db, tenantId, modulo, ativo);
    if (dto.conclusao !== undefined) await upsert('tarefa_foto_conclusao', !!dto.conclusao);
    if (dto.parcial !== undefined) await upsert('tarefa_foto_parcial', !!dto.parcial);
    return this.politicaFoto(tenantId);
  }

  // Muda o status da tarefa. Aplica a política de foto no servidor:
  //  - feita: foto obrigatória se o presidente exigir;
  //  - parcial: foto obrigatória se o presidente exigir;
  //  - nao_feita: nunca tem foto, só motivo (obrigatório).
  // Fotos com comprovação recebem data_expurgo = hoje + 30 dias (LGPD).
  async concluir(
    tenantId: string,
    id: string,
    dto: ConcluirTarefaDto,
    colaboradorId: string,
  ) {
    let fotos = (dto.fotos ?? (dto.fotoRef ? [dto.fotoRef] : [])).filter(Boolean).slice(0, 3);
    const pol = await this.politicaFoto(tenantId);

    if (dto.estado === 'nao_feita') {
      if (!dto.motivo?.trim())
        throw new BadRequestException('Informe o motivo da não conclusão.');
      fotos = []; // não concluída não guarda foto
    }
    if (dto.estado === 'feita' && pol.conclusao && fotos.length === 0)
      throw new BadRequestException('Foto de comprovação é obrigatória na conclusão.');
    if (dto.estado === 'parcial' && pol.parcial && fotos.length === 0)
      throw new BadRequestException('Foto de comprovação é obrigatória na conclusão parcial.');

    const expurgo = fotos.length
      ? new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
      : null;

    // A foto repetida (mig 654): só com a impressão que a tela mandou, e só na tarefa que tem foto certa. Sem isso, nada muda aqui.
    const marcas =
      dto.marcas?.length && ['feita', 'parcial'].includes(dto.estado)
        ? await conferirAsMarcas(this.db, { tenantId, tarefaId: id, fotos, marcas: dto.marcas, mesmaFoto: dto.mesmaFoto === true })
        : null;
    if (marcas)
      return this.db.transaction(async (tx) => {
        const fechada = await this.fechar(tx, tenantId, id, dto, colaboradorId, fotos, expurgo);
        await guardarAsMarcas(tx, tenantId, id, marcas);
        return fechada;
      });
    return this.fechar(this.db, tenantId, id, dto, colaboradorId, fotos, expurgo);
  }

  private async fechar(
    ex: Pick<DrizzleDB, 'update'>,
    tenantId: string,
    id: string,
    dto: ConcluirTarefaDto,
    colaboradorId: string,
    fotos: string[],
    expurgo: string | null,
  ) {
    const [row] = await ex
      .update(tarefaInstancia)
      .set({
        estado: dto.estado,
        motivo: dto.motivo,
        fotoRef: fotos[0] ?? null,
        fotos,
        dataExpurgo: expurgo,
        concluidoPorId: colaboradorId,
        concluidoEm: new Date(),
        conclusaoEmMassa: dto.conclusaoEmMassa ?? false,
      })
      .where(
        and(eq(tarefaInstancia.id, id), eq(tarefaInstancia.tenantId, tenantId)),
      )
      .returning();
    if (!row) throw new NotFoundException('Instância não encontrada');
    return row;
  }

  // Exclui a tarefa (soft-delete) exigindo motivo. Guarda o motivo e a auditoria
  // fica no controller.
  // Trava (mig 235): quem criou define quem pode mexer. Gerência mexe no que a gerência
  // criou; o que a presidência criou, só a presidência. null/escala = tratado como gerente.
  private async assertPodeMexer(tarefaDefId: string | null | undefined, atorCategoria: string) {
    let nivelCriador = 'gerente';
    if (tarefaDefId) {
      const [d] = await this.db
        .select({ n: tarefaDef.criadoPorNivel })
        .from(tarefaDef)
        .where(eq(tarefaDef.id, tarefaDefId));
      if (d?.n) nivelCriador = String(d.n);
    }
    if ((RANK_NIVEL[atorCategoria] ?? 0) < (RANK_NIVEL[nivelCriador] ?? 3))
      throw new ForbiddenException('Sem permissão para alterar/excluir esta tarefa (criada por um nível acima).');
  }

  /**
   * Exclui a tarefa do dia (some das listas), com o motivo. Rodada 7, MIS-C-06 (ERR-650): (1) só a tarefa da loja de quem
   * exclui (`atual`, a loja da pessoa ou a escolhida pelo presidente; null = presidente na rede); (2) a tarefa que já tem a
   * conclusão registrada (feita, em parte ou não feita) fica: o motivo da exclusão escrevia por cima do motivo da não
   * conclusão, e a prova saía das listas. A trava vai na gravação (a conclusão que chega no meio não é apagada).
   */
  async excluir(tenantId: string, id: string, motivo: string, atorCategoria = 'presidente', atual: string | null = null) {
    if (!motivo?.trim()) throw new BadRequestException('Informe o motivo da exclusão.');
    const daLoja = and(eq(tarefaInstancia.id, id), eq(tarefaInstancia.tenantId, tenantId), isNull(tarefaInstancia.deletedAt), condUnidade(tarefaInstancia.unidadeId, atual));
    const [inst] = await this.db
      .select({ tarefaDefId: tarefaInstancia.tarefaDefId, concluidoEm: tarefaInstancia.concluidoEm })
      .from(tarefaInstancia)
      .where(daLoja);
    if (!inst) throw new NotFoundException('Tarefa não encontrada');
    await this.assertPodeMexer(inst.tarefaDefId, atorCategoria);
    const jaConcluida = () => new ConflictException('Esta tarefa já tem a conclusão registrada: o registro fica como foi feito e não se exclui.');
    if (inst.concluidoEm) throw jaConcluida();
    const feitas = await this.db
      .update(tarefaInstancia)
      .set({ deletedAt: new Date(), motivo })
      .where(and(daLoja, isNull(tarefaInstancia.concluidoEm)))
      .returning({ id: tarefaInstancia.id });
    if (!feitas.length) throw jaConcluida();
    return { ok: true };
  }

  /**
   * A tarefa da máquina não passa para quem não tem o treino dela (SST-8): recusa antes de gravar, com quem pode. Só confere quando a edição muda
   * a pessoa ou faz o título falar de outra máquina; mudar a hora de uma tarefa que já estava com alguém não para aqui.
   */
  private async assertTemOTreino(
    tenantId: string,
    inst: { unidadeId: string; data: string; tarefaDefId: string | null; colaboradorResolvidoId: string | null },
    dto: { titulo?: string; horario?: string | null; colaboradorResolvidoId?: string | null },
  ) {
    const donoId = dto.colaboradorResolvidoId === undefined ? inst.colaboradorResolvidoId : dto.colaboradorResolvidoId || null;
    if (!donoId || (donoId === inst.colaboradorResolvidoId && dto.titulo === undefined)) return;
    const [def] = inst.tarefaDefId
      ? await this.db.select({ titulo: tarefaDef.titulo, horario: tarefaDef.horario }).from(tarefaDef).where(and(eq(tarefaDef.id, inst.tarefaDefId), eq(tarefaDef.tenantId, tenantId)))
      : [];
    const titulo = dto.titulo ?? def?.titulo;
    if (donoId === inst.colaboradorResolvidoId && maquinaNoTexto(titulo) === maquinaNoTexto(def?.titulo)) return;
    const treino = await treinoDaTarefa(this.db, tenantId, {
      lojaId: inst.unidadeId, titulo, dia: inst.data, horario: dto.horario === undefined ? def?.horario : dto.horario, donoId,
    });
    if (treino) throw new ConflictException({ message: `${treino.porque} Nada mudou na tarefa.`, code: 'SEM_TREINO', details: { treino } });
  }

  // Edita a tarefa: responsável (instância) + título/horário/setor/função (no def,
  // que numa tarefa avulsa é 1:1 com a instância).
  async editar(
    tenantId: string,
    id: string,
    dto: {
      titulo?: string;
      horario?: string;
      horarioFim?: string | null;
      prioridade?: string | null;
      setorId?: string | null;
      funcaoId?: string | null;
      colaboradorResolvidoId?: string | null;
    },
    atorCategoria = 'presidente',
  ) {
    const [inst] = await this.db
      .select()
      .from(tarefaInstancia)
      .where(
        and(
          eq(tarefaInstancia.id, id),
          eq(tarefaInstancia.tenantId, tenantId),
          isNull(tarefaInstancia.deletedAt),
        ),
      );
    if (!inst) throw new NotFoundException('Tarefa não encontrada');
    await this.assertPodeMexer(inst.tarefaDefId, atorCategoria);
    await this.assertTemOTreino(tenantId, inst, dto);

    await this.db
      .update(tarefaInstancia)
      .set({
        setorId: dto.setorId ?? inst.setorId,
        funcaoId: dto.funcaoId ?? inst.funcaoId,
        colaboradorResolvidoId:
          dto.colaboradorResolvidoId === undefined
            ? inst.colaboradorResolvidoId
            : dto.colaboradorResolvidoId,
        updatedAt: new Date(),
      })
      .where(eq(tarefaInstancia.id, id));

    // Título/horário vivem no def; atualiza quando a tarefa é avulsa (1:1).
    if (
      inst.tarefaDefId &&
      (dto.titulo !== undefined || dto.horario !== undefined || dto.horarioFim !== undefined || dto.prioridade !== undefined)
    ) {
      const patch: Record<string, unknown> = {};
      if (dto.titulo !== undefined) patch.titulo = dto.titulo;
      if (dto.horario !== undefined) patch.horario = dto.horario || null;
      if (dto.horarioFim !== undefined) patch.horarioFim = dto.horarioFim || null;
      if (dto.prioridade !== undefined) patch.prioridade = dto.prioridade || null;
      if (dto.setorId !== undefined) patch.setorId = dto.setorId;
      if (dto.funcaoId !== undefined) patch.funcaoId = dto.funcaoId;
      if (Object.keys(patch).length)
        await this.db.update(tarefaDef).set(patch).where(eq(tarefaDef.id, inst.tarefaDefId));
    }
    return { ok: true };
  }
}
