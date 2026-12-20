import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne, notInArray, sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { idEscalaAlocacao } from '../../common/id-deterministico';
import { ehPrestador, MSG_PRESTADOR_FORA_DA_ESCALA, VINCULO_PRESTADOR } from '../../common/prestador';
import {
  escalaAlocacao,
  escalaRegra,
  etiqueta,
  turno,
  setor,
  colaborador,
  colaboradorRegraTrabalho,
  funcao,
  diaEspecial,
  turnoOferecido,
} from '../../db/schema';
import { CreateAlocacaoDto } from './dto/create-alocacao.dto';
import {
  validarAlocacao,
  bloqueios,
  gerarDiasTrabalho,
  folgasSemanais,
  avisosDaGeracao,
  conferirDias,
  tipoValeNaData,
  motivoDoTipoQueNaoVale,
  diasEntre,
  MAX_DIAS_GERACAO,
  type DiaDeTrabalho,
  type TurnoInfo,
  type Violacao,
} from '../../common/regras-escala';

/** As regras da Escala que a convocação confere (as outras têm conferência própria nela): descanso, intervalo, sobreposição. */
export const REGRAS_PARA_CONVOCAR = ['interjornada', 'intrajornada', 'sobreposicao'];

// O horário trocado só daquele dia (as colunas *_override da alocação), que vence o turno.
type TrocaDoDia = {
  horaInicioOverride?: string | null;
  horaFimOverride?: string | null;
  pausaInicioOverride?: string | null;
  pausaFimOverride?: string | null;
};

// Os campos da alocação que nasce de novo (a linha excluída que volta pelo mesmo id): sem a exclusão, sem a
// troca de horário e sem a presença de antes.
const ALOCACAO_NOVA = {
  deletedAt: null,
  status: 'ativa',
  observacao: null,
  horaInicioOverride: null,
  horaFimOverride: null,
  pausaInicioOverride: null,
  pausaFimOverride: null,
  presenca: 'prevista',
  comprovanteRef: null,
  presencaObs: null,
  presencaEm: null,
};

// Subtrai 2h de um horário 'HH:MM[:SS]' (aviso prévio −2h/dia). Não cruza a meia-noite.
function menosDuasHoras(hhmmss: string): string {
  const [h, m, s] = String(hhmmss).split(':').map((n) => Number(n) || 0);
  let total = h * 60 + m - 120;
  if (total < 0) total = 0;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}:${pad(s)}`;
}

@Injectable()
export class EscalaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // A pessoa tem de ser DESTA empresa e não excluída: o id vem do corpo da requisição, e a tela mostra o
  // nome de quem está na escala. Sem a conferência, o id de alguém de outra empresa entrava na escala.
  // Junto, o SINAL da regra de trabalho dela (mig 577): o domingo a cada 2 semanas das empregadas (CLT, art. 386), que a
  // nuvem grava pelo sexo informado nos dados pessoais e que desce ao servidor da loja. Sem linha = falso = não informado
  // (a regra do comércio, 3 semanas). Todo caminho que confere a pessoa passa por aqui (a alocação avulsa e a troca de
  // pessoa pelo `violacoes`, a geração e a troca de horário). Sem `catch` (V37): a leitura que falha SOBE — calada, a escala
  // avisaria pela regra errada. Os sinais da admissão (mig 582, frente 2 da contratação), também daqui: `menor18` (o turno
  // que toca as 22h às 5h barra — CLT, art. 404) e `admissaoPendente` (qualquer turno barra enquanto falta o contrato, o ASO
  // ou o recibo do eSocial). Sem linha = falso.
  // O MEI prestador (mig 593, frente 5 da contratação) é recusado AQUI, o ponto por onde toda porta da Escala passa (criar,
  // gerar, trocar, editar o horário, convocar): ele escolhe os pedidos que leva. Vale também no servidor da loja.
  // `exec` (padrão: o banco) é a conexão de quem chama — a convocação lê DENTRO da transação dela, depois de travar (V136).
  private async pessoaDaEmpresa(
    tenantId: string,
    colaboradorId: string,
    exec: any = this.db,
  ): Promise<{ jornadaTipo: string | null; domingoQuinzenal: boolean; menor18: boolean; admissaoPendente: boolean }> {
    const [c] = await exec
      .select({
        jornadaTipo: colaborador.jornadaTipo,
        vinculo: colaborador.vinculo,
        domingoQuinzenal: sql<boolean>`coalesce(${colaboradorRegraTrabalho.domingoQuinzenal}, false)`,
        menor18: sql<boolean>`coalesce(${colaboradorRegraTrabalho.menor18}, false)`,
        admissaoPendente: sql<boolean>`coalesce(${colaboradorRegraTrabalho.admissaoPendente}, false)`,
      })
      .from(colaborador)
      .leftJoin(
        colaboradorRegraTrabalho,
        and(eq(colaboradorRegraTrabalho.id, colaborador.id), eq(colaboradorRegraTrabalho.tenantId, colaborador.tenantId)),
      )
      .where(
        and(eq(colaborador.id, colaboradorId), eq(colaborador.tenantId, tenantId), isNull(colaborador.deletedAt)),
      );
    if (!c) throw new BadRequestException('Colaborador inválido para esta empresa.');
    if (ehPrestador(c.vinculo)) throw new BadRequestException(MSG_PRESTADOR_FORA_DA_ESCALA);
    return {
      jornadaTipo: c.jornadaTipo,
      domingoQuinzenal: c.domingoQuinzenal === true,
      menor18: c.menor18 === true,
      admissaoPendente: c.admissaoPendente === true,
    };
  }

  // O sinal de cada pessoa que a escala confere (mig 577), para a PRÉVIA do "Gerar escala" mostrar o que o servidor vai
  // avisar (a mesma regra dos dois lados, V74): as pessoas da empresa — da loja em uso, como a lista de Cadastros ›
  // Colaboradores, de onde o "Gerar escala" tira as pessoas —, cada uma com o `domingoQuinzenal` (sem linha = falso) e os
  // sinais da admissão (mig 582): `menor18` e `admissaoPendente` — a Escala mostra a marca "Menor de 18" / "Em admissão".
  // Só as marcas: a data de nascimento nunca desce nem sai daqui.
  // Responde na nuvem e no servidor da loja (a tabela desce). Erro de leitura sobe (a tela mostra "não li").
  /**
   * Os sinais de cada pessoa da loja que a Escala confere. `comDomingo` falso (quem só VÊ a escala, sem "criar"): o
   * `domingoQuinzenal` nem sai — ele diz o sexo da pessoa; as marcas "Menor de 18" e "Admissão pendente" vão a todos.
   */
  async regrasDasPessoas(
    tenantId: string,
    unidadeId?: string | null,
    opcoes: { comDomingo: boolean } = { comDomingo: true },
  ): Promise<{ colaboradorId: string; domingoQuinzenal?: boolean; menor18: boolean; admissaoPendente: boolean }[]> {
    const linhas = await this.db
      .select({
        colaboradorId: colaborador.id,
        domingoQuinzenal: sql<boolean>`coalesce(${colaboradorRegraTrabalho.domingoQuinzenal}, false)`,
        menor18: sql<boolean>`coalesce(${colaboradorRegraTrabalho.menor18}, false)`,
        admissaoPendente: sql<boolean>`coalesce(${colaboradorRegraTrabalho.admissaoPendente}, false)`,
      })
      .from(colaborador)
      .leftJoin(
        colaboradorRegraTrabalho,
        and(eq(colaboradorRegraTrabalho.id, colaborador.id), eq(colaboradorRegraTrabalho.tenantId, colaborador.tenantId)),
      )
      .where(
        and(
          eq(colaborador.tenantId, tenantId),
          isNull(colaborador.deletedAt),
          // O MEI prestador não entra na lista da Escala (mig 593). Como texto: o banco que ainda não tem o valor no tipo
          // recusaria a comparação pelo enum.
          sql`${colaborador.vinculo}::text is distinct from ${VINCULO_PRESTADOR}`,
          ...(unidadeId ? [eq(colaborador.unidadeId, unidadeId)] : []),
        ),
      )
      .orderBy(asc(colaborador.id));
    return linhas.map((l) => ({
      colaboradorId: l.colaboradorId,
      ...(opcoes.comDomingo ? { domingoQuinzenal: l.domingoQuinzenal === true } : {}),
      menor18: l.menor18 === true,
      admissaoPendente: l.admissaoPendente === true,
    }));
  }

  // Os dias de trabalho da pessoa em [de, ate], com o horário EFETIVO de cada dia (a troca do dia vence o
  // turno). Na nuvem, de todas as lojas da empresa (as 42 horas e as folgas são do contrato, não da loja); no
  // servidor da loja, só os desta loja — o sync desce só as alocações dela (`sync-config`, LOJA_COLUNA). A
  // geração diz isso na resposta (`conferiuSoEstaLoja`), para a tela não tratar "não li" como "não tem".
  private async diasDaPessoa(
    tenantId: string,
    colaboradorId: string,
    de: string,
    ate: string,
    excluir?: string | string[],
    exec: any = this.db,
  ): Promise<DiaDeTrabalho[]> {
    const conds = [
      eq(escalaAlocacao.tenantId, tenantId),
      eq(escalaAlocacao.colaboradorId, colaboradorId),
      isNull(escalaAlocacao.deletedAt),
      gte(escalaAlocacao.data, de),
      lte(escalaAlocacao.data, ate),
    ];
    // As alocações que a conta troca (a que se altera, os dias que a troca de horário vai mudar) saem da leitura.
    const fora = (Array.isArray(excluir) ? excluir : excluir ? [excluir] : []).filter(Boolean);
    if (fora.length) conds.push(notInArray(escalaAlocacao.id, fora));
    const linhas: any[] = await exec
      .select({
        data: escalaAlocacao.data,
        horaInicio: sql<string | null>`coalesce(${escalaAlocacao.horaInicioOverride}, ${turno.horaInicio})`,
        horaFim: sql<string | null>`coalesce(${escalaAlocacao.horaFimOverride}, ${turno.horaFim})`,
        pausaInicio: sql<string | null>`coalesce(${escalaAlocacao.pausaInicioOverride}, ${turno.pausaInicio})`,
        pausaFim: sql<string | null>`coalesce(${escalaAlocacao.pausaFimOverride}, ${turno.pausaFim})`,
      })
      .from(escalaAlocacao)
      .leftJoin(turno, and(eq(escalaAlocacao.turnoId, turno.id), eq(turno.tenantId, escalaAlocacao.tenantId)))
      .where(and(...conds));
    return linhas
      .filter((o) => o.horaInicio && o.horaFim)
      .map((o) => ({
        data: String(o.data),
        turno: {
          horaInicio: String(o.horaInicio),
          horaFim: String(o.horaFim),
          pausaInicio: o.pausaInicio,
          pausaFim: o.pausaFim,
        },
      }));
  }

  // Avisos/bloqueios das regras da escala para alocar `colaboradorId` no dia/turno, com as OUTRAS alocações
  // dele perto da data (a janela da conferência: os dias seguidos, os domingos e o mês da 12x36). `excluirId`
  // ignora a própria alocação (no PATCH); `trocaDoDia` é o horário trocado só daquele dia, que vence o turno
  // (como na lista da escala). Bloqueio (ilegal) é lançado; avisos voltam na resposta.
  private async violacoes(
    tenantId: string,
    colaboradorId: string,
    data: string,
    turnoId: string,
    excluirId?: string,
    trocaDoDia?: TrocaDoDia,
    exec: any = this.db,
  ): Promise<Violacao[]> {
    const pessoa = await this.pessoaDaEmpresa(tenantId, colaboradorId, exec);
    const [t] = await exec
      .select({
        horaInicio: turno.horaInicio,
        horaFim: turno.horaFim,
        pausaInicio: turno.pausaInicio,
        pausaFim: turno.pausaFim,
      })
      .from(turno)
      .where(and(eq(turno.id, turnoId), eq(turno.tenantId, tenantId)));
    if (!t) return [];
    const efetivo = {
      horaInicio: trocaDoDia?.horaInicioOverride ?? t.horaInicio,
      horaFim: trocaDoDia?.horaFimOverride ?? t.horaFim,
      pausaInicio: trocaDoDia?.pausaInicioOverride ?? t.pausaInicio,
      pausaFim: trocaDoDia?.pausaFimOverride ?? t.pausaFim,
    };

    const [de, ate] = janelaDaConferencia(data, data);
    const outras = await this.diasDaPessoa(tenantId, colaboradorId, de, ate, excluirId, exec);
    return validarAlocacao({
      jornadaTipo: pessoa.jornadaTipo,
      data,
      turno: efetivo,
      outras,
      domingoQuinzenal: pessoa.domingoQuinzenal,
      menor18: pessoa.menor18,
      admissaoPendente: pessoa.admissaoPendente,
    });
  }

  /**
   * As regras da Escala para CONVOCAR `colaboradorId` para a alocação vaga `alocacaoId` (frente 3 da contratação, fase 7):
   * a mesma conferência da alocação avulsa (o horário EFETIVO do dia, as outras alocações da pessoa em todas as lojas da
   * empresa, a janela da conferência), com `extras` — os turnos para os quais a pessoa já está convocada e ainda não
   * respondeu (a alocação deles segue vaga até o "Aceito"). Devolve só os BLOQUEIOS de descanso, intervalo e turnos ao
   * mesmo tempo — o menor de 18 e a admissão têm conferência própria —, e os turnos que a conta leu (para a frase).
   * `exec` = a transação de quem convoca (lê depois de travar — V74, V136). Nulo: a alocação não existe (ou foi excluída).
   */
  async regrasParaConvocar(
    exec: any,
    tenantId: string,
    colaboradorId: string,
    alocacaoId: string,
    extras: DiaDeTrabalho[] = [],
  ): Promise<{ bloqueios: Violacao[]; data: string; turno: TurnoInfo; outras: DiaDeTrabalho[] } | null> {
    const [a] = await exec
      .select({
        data: escalaAlocacao.data,
        horaInicio: sql<string | null>`to_char(coalesce(${escalaAlocacao.horaInicioOverride}, ${turno.horaInicio}), 'HH24:MI')`,
        horaFim: sql<string | null>`to_char(coalesce(${escalaAlocacao.horaFimOverride}, ${turno.horaFim}), 'HH24:MI')`,
        pausaInicio: sql<string | null>`to_char(coalesce(${escalaAlocacao.pausaInicioOverride}, ${turno.pausaInicio}), 'HH24:MI')`,
        pausaFim: sql<string | null>`to_char(coalesce(${escalaAlocacao.pausaFimOverride}, ${turno.pausaFim}), 'HH24:MI')`,
      })
      .from(escalaAlocacao)
      .innerJoin(turno, and(eq(escalaAlocacao.turnoId, turno.id), eq(turno.tenantId, escalaAlocacao.tenantId)))
      .where(and(eq(escalaAlocacao.id, alocacaoId), eq(escalaAlocacao.tenantId, tenantId), isNull(escalaAlocacao.deletedAt)));
    if (!a?.horaInicio || !a?.horaFim) return null;
    const data = String(a.data).slice(0, 10);
    const efetivo: TurnoInfo = {
      horaInicio: String(a.horaInicio),
      horaFim: String(a.horaFim),
      pausaInicio: a.pausaInicio ? String(a.pausaInicio) : null,
      pausaFim: a.pausaFim ? String(a.pausaFim) : null,
    };
    const pessoa = await this.pessoaDaEmpresa(tenantId, colaboradorId, exec);
    const [de, ate] = janelaDaConferencia(data, data);
    const outras = [
      ...(await this.diasDaPessoa(tenantId, colaboradorId, de, ate, alocacaoId, exec)),
      ...extras.filter((x) => x.data >= de && x.data <= ate),
    ];
    const vs = validarAlocacao({
      jornadaTipo: pessoa.jornadaTipo,
      data,
      turno: efetivo,
      outras,
      domingoQuinzenal: pessoa.domingoQuinzenal,
    });
    return {
      bloqueios: vs.filter((v) => v.nivel === 'bloqueio' && REGRAS_PARA_CONVOCAR.includes(v.regra)),
      data,
      turno: efetivo,
      outras,
    };
  }

  async create(tenantId: string, dto: CreateAlocacaoDto) {
    // A unidade deriva da etiqueta (ambas do mesmo tenant).
    const [et] = await this.db
      .select({ id: etiqueta.id, unidadeId: etiqueta.unidadeId })
      .from(etiqueta)
      .where(
        and(
          eq(etiqueta.id, dto.etiquetaId),
          eq(etiqueta.tenantId, tenantId),
          isNull(etiqueta.deletedAt),
        ),
      );
    if (!et) throw new BadRequestException('Etiqueta inválida para este tenant');

    const [tn] = await this.db
      .select({ id: turno.id })
      .from(turno)
      .where(
        and(
          eq(turno.id, dto.turnoId),
          eq(turno.tenantId, tenantId),
          isNull(turno.deletedAt),
        ),
      );
    if (!tn) throw new BadRequestException('Turno inválido para este tenant');

    // Sobreposição: o colaborador não pode estar em duas vagas no mesmo dia/turno.
    if (dto.colaboradorId) {
      const conflito = await this.db
        .select({ id: escalaAlocacao.id })
        .from(escalaAlocacao)
        .where(
          and(
            eq(escalaAlocacao.tenantId, tenantId),
            eq(escalaAlocacao.data, dto.data),
            eq(escalaAlocacao.turnoId, dto.turnoId),
            eq(escalaAlocacao.colaboradorId, dto.colaboradorId),
            isNull(escalaAlocacao.deletedAt),
          ),
        );
      if (conflito.length) {
        throw new ConflictException('Colaborador já alocado neste turno/dia');
      }
    }

    // Regras CLT: bloqueia o ilegal (interjornada/intrajornada); avisos voltam.
    let avisos: Violacao[] = [];
    if (dto.colaboradorId) {
      const vs = await this.violacoes(tenantId, dto.colaboradorId, dto.data, dto.turnoId);
      const bloq = bloqueios(vs);
      if (bloq.length) throw new BadRequestException(bloq.map((b) => b.msg).join(' '));
      avisos = vs;
    }

    // id nasce da chave de negócio (mig 277) quando há pessoa: a nuvem e o servidor
    // local geram o MESMO id para a mesma pessoa no mesmo turno, então o sincronismo
    // concilia em vez de criar a segunda escala da mesma pessoa. Vaga em aberto
    // (sem pessoa) mantém id próprio — várias vagas no turno são legítimas.
    const id = dto.colaboradorId ? idEscalaAlocacao(et.unidadeId, dto.data, dto.turnoId, dto.colaboradorId) : undefined;
    try {
      if (id) {
        // O "Remover" só marca a exclusão, e o id vem da chave: pôr a pessoa de volta no mesmo dia e turno
        // REVIVE a linha excluída (sem isso, o insert batia no id e saía o 409 da etiqueta, que não era).
        const [revivida] = await this.db
          .update(escalaAlocacao)
          // A pessoa é a pedida (o id é a chave dela): a troca de pessoa muda o colaborador sem mudar o id, e a
          // linha excluída podia estar com outra pessoa ou vazia.
          .set({ ...ALOCACAO_NOVA, colaboradorId: dto.colaboradorId, etiquetaId: dto.etiquetaId, tipo: dto.tipo ?? 'titular', regraId: null, updatedAt: new Date() })
          .where(and(eq(escalaAlocacao.id, id), eq(escalaAlocacao.tenantId, tenantId), isNotNull(escalaAlocacao.deletedAt)))
          .returning();
        if (revivida) return { ...revivida, avisos };
      }
      const [row] = await this.db
        .insert(escalaAlocacao)
        .values({
          id,
          tenantId,
          unidadeId: et.unidadeId,
          data: dto.data,
          turnoId: dto.turnoId,
          etiquetaId: dto.etiquetaId,
          colaboradorId: dto.colaboradorId,
          tipo: dto.tipo ?? 'titular',
        })
        .returning();
      return { ...row, avisos };
    } catch (e: any) {
      if (e?.code === '23505') {
        throw new ConflictException(
          'Esta etiqueta já está alocada neste turno/dia',
        );
      }
      throw e;
    }
  }

  // Reusa um turno idêntico (setor + horários + pausa) ou cria um novo. Evita
  // multiplicar turnos ao gerar escalas com o mesmo horário.
  private async resolverTurno(
    tenantId: string,
    unidadeId: string,
    setorId: string | null,
    dto: { jornadaTipo: string; horaInicio: string; horaFim: string; pausaInicio?: string | null; pausaFim?: string | null },
  ): Promise<string> {
    const [existe] = await this.db
      .select({ id: turno.id })
      .from(turno)
      .where(sql`
        ${turno.tenantId} = ${tenantId}
        and ${turno.unidadeId} = ${unidadeId}
        and ${turno.setorId} is not distinct from ${setorId}
        and ${turno.horaInicio} = ${dto.horaInicio}::time
        and ${turno.horaFim} = ${dto.horaFim}::time
        and ${turno.pausaInicio} is not distinct from ${dto.pausaInicio ?? null}::time
        and ${turno.pausaFim} is not distinct from ${dto.pausaFim ?? null}::time
        and ${turno.deletedAt} is null
        limit 1`);
    if (existe) return existe.id;
    const [novo] = await this.db
      .insert(turno)
      .values({
        tenantId,
        unidadeId,
        setorId: setorId ?? undefined,
        nome: `${dto.jornadaTipo} ${dto.horaInicio}-${dto.horaFim}`,
        horaInicio: dto.horaInicio,
        horaFim: dto.horaFim,
        pausaInicio: dto.pausaInicio ?? undefined,
        pausaFim: dto.pausaFim ?? undefined,
      })
      .returning({ id: turno.id });
    return novo.id;
  }

  // Geração recorrente: cria a regra e preenche as alocações do período segundo o
  // tipo de escala (motor puro em regras-escala). Feriados (dia_especial) são
  // pulados quando `feriadosFechar`. Pula dias já alocados (idempotente).
  async gerarEscala(
    tenantId: string,
    dto: {
      colaboradorId: string;
      etiquetaId: string;
      jornadaTipo: string;
      horaInicio: string;
      horaFim: string;
      pausaInicio?: string | null;
      pausaFim?: string | null;
      folgasSemana?: number[];
      dataInicio: string;
      dataFim: string;
      feriadosFechar?: boolean;
      respeitarClt?: boolean;
    },
  ) {
    const [et] = await this.db
      .select({ id: etiqueta.id, unidadeId: etiqueta.unidadeId, setorId: etiqueta.setorId })
      .from(etiqueta)
      .where(and(eq(etiqueta.id, dto.etiquetaId), eq(etiqueta.tenantId, tenantId), isNull(etiqueta.deletedAt)));
    if (!et) throw new BadRequestException('Etiqueta inválida para este tenant');
    if (dto.dataFim < dto.dataInicio)
      throw new BadRequestException('A data final deve ser maior ou igual à inicial.');
    if (diasEntre(dto.dataInicio, dto.dataFim) + 1 > MAX_DIAS_GERACAO)
      throw new BadRequestException(`O período da escala vai até ${MAX_DIAS_GERACAO} dias (cerca de 2 anos).`);
    // A pessoa da empresa, com o sinal do domingo a cada 2 semanas (os avisos do fim usam).
    const pessoa = await this.pessoaDaEmpresa(tenantId, dto.colaboradorId);
    // 6x1 e 5x1 não dão as 2 folgas por semana (Emenda Constitucional 141/2026): não se geram para dias a
    // partir de 16/12/2026. A recusa diz o motivo e o que usar — a tela e o Mister mostram como veio.
    if (!tipoValeNaData(dto.jornadaTipo, dto.dataFim))
      throw new BadRequestException(motivoDoTipoQueNaoVale(dto.jornadaTipo));

    // Regra INQUEBRÁVEL do tipo de escala: nº exato de folgas semanais (5x2=2, 6x1=1,
    // 4x3=3). Não se aplica quando é um ÚNICO dia (alocação avulsa, sem semana).
    const umDia = dto.dataInicio === dto.dataFim;
    const folgasExigidas = folgasSemanais(dto.jornadaTipo);
    if (!umDia && folgasExigidas !== null && (dto.folgasSemana?.length ?? 0) !== folgasExigidas) {
      throw new BadRequestException(
        `A escala ${dto.jornadaTipo} exige exatamente ${folgasExigidas} dia(s) de folga por semana.`,
      );
    }

    const turnoId = await this.resolverTurno(tenantId, et.unidadeId, et.setorId, dto);

    // Feriados da rede/unidade no período (para "fechar nos feriados").
    let feriados: string[] = [];
    if (dto.feriadosFechar !== false) {
      const rows = await this.db
        .select({ data: diaEspecial.data })
        .from(diaEspecial)
        .where(sql`
          ${diaEspecial.tenantId} = ${tenantId}
          and ${diaEspecial.tipo} = 'feriado'
          and (${diaEspecial.unidadeId} is null or ${diaEspecial.unidadeId} = ${et.unidadeId})
          and ${diaEspecial.data} between ${dto.dataInicio}::date and ${dto.dataFim}::date`);
      feriados = rows.map((r) => String(r.data));
    }

    const dias = gerarDiasTrabalho({
      jornadaTipo: dto.jornadaTipo,
      dataInicio: dto.dataInicio,
      dataFim: dto.dataFim,
      // Dia avulso sempre aloca o dia clicado (ignora o padrão de folga).
      folgasSemana: umDia ? [] : dto.folgasSemana,
      feriados,
    });

    const [regra] = await this.db
      .insert(escalaRegra)
      .values({
        tenantId,
        unidadeId: et.unidadeId,
        colaboradorId: dto.colaboradorId,
        etiquetaId: dto.etiquetaId,
        turnoId,
        jornadaTipo: dto.jornadaTipo,
        folgasSemana: dto.folgasSemana ?? [],
        dataInicio: dto.dataInicio,
        dataFim: dto.dataFim,
        feriadosFechar: dto.feriadosFechar !== false,
      })
      .returning({ id: escalaRegra.id });

    // Pula dias em que o colaborador já está nesse turno (evita duplicar/regen).
    let jaAlocado = new Set<string>();
    if (dias.length) {
      const existentes = await this.db
        .select({ data: escalaAlocacao.data })
        .from(escalaAlocacao)
        .where(
          and(
            eq(escalaAlocacao.tenantId, tenantId),
            eq(escalaAlocacao.turnoId, turnoId),
            eq(escalaAlocacao.colaboradorId, dto.colaboradorId),
            inArray(escalaAlocacao.data, dias),
            isNull(escalaAlocacao.deletedAt),
          ),
        );
      jaAlocado = new Set(existentes.map((r) => String(r.data)));
    }
    const novas = dias.filter((d) => !jaAlocado.has(d));
    // O que a pessoa JÁ tem na escala perto do período (outras regras, dias avulsos, outras lojas), lido ANTES
    // de gravar os dias novos — assim os avisos contam a semana de verdade sem contar o dia novo duas vezes.
    const respeitarClt = dto.respeitarClt !== false;
    const [deJanela, ateJanela] = janelaDaConferencia(dto.dataInicio, dto.dataFim);
    const outras = respeitarClt
      ? await this.diasDaPessoa(tenantId, dto.colaboradorId, deJanela, ateJanela)
      : [];
    // Os dias que de fato ficaram gravados: os avisos contam só eles (um dia pulado não vira hora inventada).
    const gravadas: string[] = [];
    if (novas.length) {
      // Mesmo id dos dois lados (mig 277) — a recorrência é gerada na nuvem e no servidor local, e sem isso o
      // mesmo dia viraria duas escalas.
      const idDoDia = (d: string) => idEscalaAlocacao(et.unidadeId, d, turnoId, dto.colaboradorId);
      // Dia que estava na escala e foi removido: o id é o mesmo (a chave), então a linha excluída VOLTA, em vez
      // de o insert bater nela e pular o dia calado. Não volta se a vaga já está com outra pessoa naquele dia.
      const revividas = await this.db
        .update(escalaAlocacao)
        // A pessoa é a pedida (o id é a chave dela): a troca de pessoa muda o colaborador sem mudar o id.
        .set({ ...ALOCACAO_NOVA, colaboradorId: dto.colaboradorId, etiquetaId: dto.etiquetaId, tipo: 'titular', regraId: regra.id, updatedAt: new Date() })
        .where(
          and(
            eq(escalaAlocacao.tenantId, tenantId),
            inArray(escalaAlocacao.id, novas.map(idDoDia)),
            isNotNull(escalaAlocacao.deletedAt),
            sql`not exists (
              select 1 from escala_alocacao ocupada
               where ocupada.etiqueta_id = ${dto.etiquetaId}::uuid
                 and ocupada.data = ${escalaAlocacao.data}
                 and ocupada.turno_id = ${turnoId}::uuid
                 and ocupada.deleted_at is null)`,
          ),
        )
        .returning({ data: escalaAlocacao.data });
      for (const r of revividas) gravadas.push(String(r.data));
      const jaVoltaram = new Set(gravadas);
      const paraInserir = novas.filter((d) => !jaVoltaram.has(d));
      if (paraInserir.length) {
        const inseridas = await this.db
          .insert(escalaAlocacao)
          .values(
            paraInserir.map((d) => ({
              id: idDoDia(d),
              tenantId,
              unidadeId: et.unidadeId,
              data: d,
              turnoId,
              etiquetaId: dto.etiquetaId,
              colaboradorId: dto.colaboradorId,
              tipo: 'titular',
              regraId: regra.id,
            })),
          )
          .onConflictDoNothing()
          .returning({ data: escalaAlocacao.data });
        for (const r of inseridas) gravadas.push(String(r.data));
      }
      gravadas.sort();
    }
    const criadas = gravadas.length;

    // Avisos da lei (o tipo, o intervalo e o teto do dia, o que há entre os turnos, horas e folgas da semana, a
    // folga de 24 horas, dias seguidos, domingos, a média do mês na 12x36) — não barram a geração. Só quando
    // "levar em conta as regras da CLT" (padrão ligado).
    const avisos = respeitarClt
      ? avisosDaGeracao({
          jornadaTipo: dto.jornadaTipo,
          turno: { horaInicio: dto.horaInicio, horaFim: dto.horaFim, pausaInicio: dto.pausaInicio, pausaFim: dto.pausaFim },
          dias: gravadas,
          outras,
          de: dto.dataInicio,
          ate: dto.dataFim,
          domingoQuinzenal: pessoa.domingoQuinzenal,
          menor18: pessoa.menor18,
          admissaoPendente: pessoa.admissaoPendente,
        })
      : [];

    return {
      regraId: regra.id,
      dias: dias.length,
      criadas,
      puladas: dias.length - criadas,
      avisos,
      // No servidor da loja a conferência só vê as escalas desta loja (o sync desce só as dela): a tela diz.
      conferiuSoEstaLoja: respeitarClt && ehServidorLocal(),
    };
  }

  // Edita horário/pausa de UM dia com ESCOPO (como um evento recorrente):
  //  - 'dia': só esta alocação;
  //  - 'futuras': esta e as próximas da mesma regra (data >= a deste dia);
  //  - 'datas': as datas informadas (o front calcula o padrão mensal escolhido).
  // Grava OVERRIDE por alocação (o turno-base fica intacto). Bloqueia CLT ilegal.
  async editarHorario(
    tenantId: string,
    id: string,
    dto: {
      escopo: 'dia' | 'futuras' | 'datas';
      horaInicio?: string | null;
      horaFim?: string | null;
      pausaInicio?: string | null;
      pausaFim?: string | null;
      datas?: string[];
    },
  ) {
    const [aloc] = await this.db
      .select({
        id: escalaAlocacao.id,
        regraId: escalaAlocacao.regraId,
        data: escalaAlocacao.data,
        colaboradorId: escalaAlocacao.colaboradorId,
        turnoId: escalaAlocacao.turnoId,
      })
      .from(escalaAlocacao)
      .where(and(eq(escalaAlocacao.id, id), eq(escalaAlocacao.tenantId, tenantId), isNull(escalaAlocacao.deletedAt)));
    if (!aloc) throw new NotFoundException('Alocação não encontrada');

    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.horaInicio !== undefined) set.horaInicioOverride = dto.horaInicio;
    if (dto.horaFim !== undefined) set.horaFimOverride = dto.horaFim;
    if (dto.pausaInicio !== undefined) set.pausaInicioOverride = dto.pausaInicio;
    if (dto.pausaFim !== undefined) set.pausaFimOverride = dto.pausaFim;

    let alvo;
    if (dto.escopo === 'futuras') {
      if (!aloc.regraId)
        throw new BadRequestException('Este dia não faz parte de uma escala recorrente.');
      alvo = and(eq(escalaAlocacao.regraId, aloc.regraId), gte(escalaAlocacao.data, aloc.data));
    } else if (dto.escopo === 'datas') {
      const datas = dto.datas?.length ? dto.datas : [aloc.data];
      alvo = aloc.regraId
        ? and(eq(escalaAlocacao.regraId, aloc.regraId), inArray(escalaAlocacao.data, datas))
        : and(eq(escalaAlocacao.colaboradorId, aloc.colaboradorId as string), inArray(escalaAlocacao.data, datas));
    } else {
      alvo = eq(escalaAlocacao.id, id);
    }

    // Os dias que a troca vai mudar, com o horário que cada um FICA (o que veio no pedido; no resto, a troca
    // que o dia já tinha; senão, o turno). Cada um é conferido como uma alocação: o intervalo, os turnos que a
    // pessoa tem nos dias vizinhos (o descanso de 11 horas, que antes ficava de fora) e os avisos da semana.
    const alvos = await this.db
      .select({
        id: escalaAlocacao.id,
        data: escalaAlocacao.data,
        colaboradorId: escalaAlocacao.colaboradorId,
        hiTroca: escalaAlocacao.horaInicioOverride,
        hfTroca: escalaAlocacao.horaFimOverride,
        piTroca: escalaAlocacao.pausaInicioOverride,
        pfTroca: escalaAlocacao.pausaFimOverride,
        hi: turno.horaInicio,
        hf: turno.horaFim,
        pi: turno.pausaInicio,
        pf: turno.pausaFim,
      })
      .from(escalaAlocacao)
      .leftJoin(turno, and(eq(escalaAlocacao.turnoId, turno.id), eq(turno.tenantId, escalaAlocacao.tenantId)))
      .where(and(eq(escalaAlocacao.tenantId, tenantId), alvo, isNull(escalaAlocacao.deletedAt)));
    const comoFica = (a: (typeof alvos)[number]) => ({
      horaInicio: String((dto.horaInicio !== undefined ? dto.horaInicio : a.hiTroca) ?? a.hi),
      horaFim: String((dto.horaFim !== undefined ? dto.horaFim : a.hfTroca) ?? a.hf),
      pausaInicio: (dto.pausaInicio !== undefined ? dto.pausaInicio : a.piTroca) ?? a.pi,
      pausaFim: (dto.pausaFim !== undefined ? dto.pausaFim : a.pfTroca) ?? a.pf,
    });
    const avisos: Violacao[] = [];
    const porPessoa = new Map<string, typeof alvos>();
    for (const a of alvos.filter((x) => x.hi && x.hf)) {
      if (!a.colaboradorId) {
        // Vaga sem pessoa: só o dia sozinho (o intervalo).
        const b = bloqueios(validarAlocacao({ jornadaTipo: null, data: String(a.data), turno: comoFica(a), outras: [] }));
        if (b.length) throw new BadRequestException(b.map((x) => x.msg).join(' '));
        continue;
      }
      porPessoa.set(a.colaboradorId, [...(porPessoa.get(a.colaboradorId) ?? []), a]);
    }
    // Uma conferência por pessoa, com todos os dias que mudam juntos (custo pela quantidade de dias; avisos agrupados).
    for (const [colab, dele] of porPessoa) {
      const pessoa = await this.pessoaDaEmpresa(tenantId, colab);
      const datas = dele.map((a) => String(a.data)).sort();
      const [deJanela, ateJanela] = janelaDaConferencia(datas[0], datas[datas.length - 1]);
      const vizinhos = await this.diasDaPessoa(tenantId, colab, deJanela, ateJanela, dele.map((a) => a.id));
      const novos = dele.map((a) => ({ data: String(a.data), turno: comoFica(a) }));
      const vs = conferirDias({
        jornadaTipo: pessoa.jornadaTipo,
        novos,
        outras: vizinhos,
        de: datas[0],
        ate: datas[datas.length - 1],
        domingoQuinzenal: pessoa.domingoQuinzenal,
        menor18: pessoa.menor18,
        admissaoPendente: pessoa.admissaoPendente,
      });
      const b = bloqueios(vs);
      if (b.length) throw new BadRequestException(b.map((x) => x.msg).join(' '));
      avisos.push(...vs);
    }

    const res = await this.db
      .update(escalaAlocacao)
      .set(set)
      .where(and(eq(escalaAlocacao.tenantId, tenantId), alvo, isNull(escalaAlocacao.deletedAt)))
      .returning({ id: escalaAlocacao.id });
    return { ok: true, atualizadas: res.length, avisos };
  }

  // Aviso prévio trabalhado (Art. 488 CLT) — só em dispensa SEM justa causa.
  // Recalcula a escala do colaborador no período do aviso:
  //  - '2h'   : reduz 2h/dia (horaFimOverride = fim efetivo − 2h)
  //  - '7dias': libera (soft-delete) os últimos 7 dias corridos do aviso
  // E trunca a regra recorrente na data de desligamento (para de gerar depois).
  async aplicarAvisoPrevio(
    tenantId: string,
    colaboradorId: string,
    inicio: string, // YYYY-MM-DD
    fim: string, // YYYY-MM-DD (data de desligamento)
    opcao: '2h' | '7dias',
  ) {
    const alocs = await this.db
      .select({
        id: escalaAlocacao.id,
        data: escalaAlocacao.data,
        hfOverride: escalaAlocacao.horaFimOverride,
        hf: turno.horaFim,
      })
      .from(escalaAlocacao)
      .innerJoin(turno, eq(turno.id, escalaAlocacao.turnoId))
      .where(
        and(
          eq(escalaAlocacao.tenantId, tenantId),
          eq(escalaAlocacao.colaboradorId, colaboradorId),
          gte(escalaAlocacao.data, inicio),
          lte(escalaAlocacao.data, fim),
          isNull(escalaAlocacao.deletedAt),
        ),
      );

    if (opcao === '2h') {
      for (const a of alocs) {
        const efetivo = (a.hfOverride ?? a.hf) as string;
        await this.db
          .update(escalaAlocacao)
          .set({ horaFimOverride: menosDuasHoras(efetivo), updatedAt: new Date() })
          .where(eq(escalaAlocacao.id, a.id));
      }
    } else {
      // Últimos 7 dias corridos do aviso (fim−6 … fim) viram folga.
      const corte = new Date(fim);
      corte.setDate(corte.getDate() - 6);
      const corteISO = corte.toISOString().slice(0, 10);
      await this.db
        .update(escalaAlocacao)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(escalaAlocacao.tenantId, tenantId),
            eq(escalaAlocacao.colaboradorId, colaboradorId),
            gte(escalaAlocacao.data, corteISO),
            lte(escalaAlocacao.data, fim),
            isNull(escalaAlocacao.deletedAt),
          ),
        );
    }

    // Encerra a escala recorrente na data de desligamento.
    await this.db
      .update(escalaRegra)
      .set({ dataFim: fim, ativo: false, updatedAt: new Date() })
      .where(and(eq(escalaRegra.tenantId, tenantId), eq(escalaRegra.colaboradorId, colaboradorId)));

    return { alocacoes: alocs.length };
  }

  // Encerra a escala do colaborador a partir de uma data (justa causa / imediato):
  // libera (soft-delete) as alocações futuras e desativa a regra recorrente.
  async encerrarEscala(tenantId: string, colaboradorId: string, aPartir: string) {
    await this.db
      .update(escalaAlocacao)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(escalaAlocacao.tenantId, tenantId),
          eq(escalaAlocacao.colaboradorId, colaboradorId),
          gte(escalaAlocacao.data, aPartir),
          isNull(escalaAlocacao.deletedAt),
        ),
      );
    await this.db
      .update(escalaRegra)
      .set({ dataFim: aPartir, ativo: false, updatedAt: new Date() })
      .where(and(eq(escalaRegra.tenantId, tenantId), eq(escalaRegra.colaboradorId, colaboradorId)));
    return { ok: true };
  }

  // Marca a presença de uma alocação (presente / falta justificada+comprovante /
  // falta injustificada). Comprovante só faz sentido na falta justificada.
  async marcarPresenca(
    tenantId: string,
    id: string,
    dto: { presenca: string; comprovanteRef?: string | null; obs?: string | null },
  ) {
    const permitido = ['prevista', 'presente', 'falta_justificada', 'falta_injustificada'];
    if (!permitido.includes(dto.presenca))
      throw new BadRequestException('Status de presença inválido.');
    const [row] = await this.db
      .update(escalaAlocacao)
      .set({
        presenca: dto.presenca,
        comprovanteRef: dto.presenca === 'falta_justificada' ? dto.comprovanteRef ?? null : null,
        presencaObs: dto.obs ?? null,
        presencaEm: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(escalaAlocacao.id, id),
          eq(escalaAlocacao.tenantId, tenantId),
          isNull(escalaAlocacao.deletedAt),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('Alocação não encontrada');
    return row;
  }

  // Relatório de faltas do período: lista + resumo por colaborador. `unidadeId` = a loja em uso (ERR-555: sem ela, o
  // gerente de uma loja lia os nomes de quem faltou nas outras); null = a empresa inteira (presidente em "todas").
  async faltas(tenantId: string, de?: string, ate?: string, unidadeId?: string | null) {
    const conds = [
      eq(escalaAlocacao.tenantId, tenantId),
      isNull(escalaAlocacao.deletedAt),
      inArray(escalaAlocacao.presenca, ['falta_justificada', 'falta_injustificada']),
    ];
    if (unidadeId) conds.push(eq(escalaAlocacao.unidadeId, unidadeId));
    if (de) conds.push(gte(escalaAlocacao.data, de));
    if (ate) conds.push(lte(escalaAlocacao.data, ate));
    const lista = await this.joined().where(and(...conds)).orderBy(asc(escalaAlocacao.data));
    const resumo = new Map<
      string,
      { colaboradorId: string; nome: string; justificadas: number; injustificadas: number }
    >();
    for (const f of lista as any[]) {
      const key = f.colaboradorId ?? '—';
      const r =
        resumo.get(key) ??
        { colaboradorId: f.colaboradorId, nome: f.colaboradorNome ?? '—', justificadas: 0, injustificadas: 0 };
      if (f.presenca === 'falta_justificada') r.justificadas++;
      else r.injustificadas++;
      resumo.set(key, r);
    }
    return { faltas: lista, resumo: [...resumo.values()].sort((a, b) => (b.justificadas + b.injustificadas) - (a.justificadas + a.injustificadas)) };
  }

  // Colunas enriquecidas (vaga, setor, turno, responsável) compartilhadas.
  private readonly enriched = {
    id: escalaAlocacao.id,
    data: escalaAlocacao.data,
    tipo: escalaAlocacao.tipo,
    status: escalaAlocacao.status,
    etiquetaId: escalaAlocacao.etiquetaId,
    etiquetaSigla: etiqueta.sigla,
    etiquetaContador: etiqueta.contador,
    etiquetaCor: etiqueta.cor,
    // Hierarquia da função (define a cor da vaga na grade) + cor do setor.
    categoria: funcao.categoria,
    setorNome: setor.nome,
    setorIcone: setor.icone,
    setorCor: setor.cor,
    turnoId: escalaAlocacao.turnoId,
    turnoNome: turno.nome,
    // Override do dia (exceção) tem prioridade sobre o turno-base.
    turnoInicio: sql<string>`coalesce(${escalaAlocacao.horaInicioOverride}, ${turno.horaInicio})`,
    turnoFim: sql<string>`coalesce(${escalaAlocacao.horaFimOverride}, ${turno.horaFim})`,
    pausaInicio: sql<string | null>`coalesce(${escalaAlocacao.pausaInicioOverride}, ${turno.pausaInicio})`,
    pausaFim: sql<string | null>`coalesce(${escalaAlocacao.pausaFimOverride}, ${turno.pausaFim})`,
    regraId: escalaAlocacao.regraId,
    presenca: escalaAlocacao.presenca,
    comprovanteRef: escalaAlocacao.comprovanteRef,
    presencaObs: escalaAlocacao.presencaObs,
    colaboradorId: escalaAlocacao.colaboradorId,
    colaboradorNome: colaborador.nome,
    // O turno oferecido aos intermitentes (contratação, frente 3, mig 589 — a tabela desce à loja): quando, quantos avisados e
    // as respostas. Sem oferta, `null` (o id vem primeiro: o Drizzle anula o objeto pela 1ª coluna da junção vazia).
    oferecido: {
      id: turnoOferecido.id,
      em: turnoOferecido.oferecidoEm,
      avisados: turnoOferecido.avisados,
      pode: turnoOferecido.pode,
      naoPode: turnoOferecido.naoPode,
    },
  };

  private joined() {
    return this.db
      .select(this.enriched)
      .from(escalaAlocacao)
      .leftJoin(etiqueta, eq(escalaAlocacao.etiquetaId, etiqueta.id))
      .leftJoin(funcao, eq(etiqueta.funcaoId, funcao.id))
      .leftJoin(setor, eq(etiqueta.setorId, setor.id))
      .leftJoin(turno, eq(escalaAlocacao.turnoId, turno.id))
      // A pessoa só aparece se for da MESMA empresa da alocação (a junção confere as duas pontas).
      .leftJoin(
        colaborador,
        and(eq(escalaAlocacao.colaboradorId, colaborador.id), eq(colaborador.tenantId, escalaAlocacao.tenantId)),
      )
      // A oferta do turno, também com as duas pontas da empresa (V130).
      .leftJoin(
        turnoOferecido,
        and(eq(turnoOferecido.escalaAlocacaoId, escalaAlocacao.id), eq(turnoOferecido.tenantId, escalaAlocacao.tenantId)),
      );
  }

  // Lista enriquecida (vaga, setor, turno, responsável) para a tela de Escala.
  findAll(tenantId: string, data?: string, unidadeId?: string | null) {
    const conds = [
      eq(escalaAlocacao.tenantId, tenantId),
      isNull(escalaAlocacao.deletedAt),
    ];
    if (data) conds.push(eq(escalaAlocacao.data, data));
    if (unidadeId) conds.push(eq(escalaAlocacao.unidadeId, unidadeId));
    return this.joined().where(and(...conds));
  }

  // Remove uma alocação (soft-delete). Reversível pela trilha de auditoria.
  async remover(tenantId: string, id: string) {
    const [row] = await this.db
      .update(escalaAlocacao)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(escalaAlocacao.id, id),
          eq(escalaAlocacao.tenantId, tenantId),
          isNull(escalaAlocacao.deletedAt),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('Alocação não encontrada');
    return row;
  }

  // Altera o responsável (trocar pessoa / reabrir vaga) ou o tipo da alocação.
  async alterar(
    tenantId: string,
    id: string,
    dto: { colaboradorId?: string | null; tipo?: string },
  ) {
    const [atual] = await this.db
      .select()
      .from(escalaAlocacao)
      .where(
        and(
          eq(escalaAlocacao.id, id),
          eq(escalaAlocacao.tenantId, tenantId),
          isNull(escalaAlocacao.deletedAt),
        ),
      );
    if (!atual) throw new NotFoundException('Alocação não encontrada');

    // Se trocar de pessoa, ela não pode já estar em outra vaga no mesmo dia/turno.
    if (dto.colaboradorId) {
      const conflito = await this.db
        .select({ id: escalaAlocacao.id })
        .from(escalaAlocacao)
        .where(
          and(
            eq(escalaAlocacao.tenantId, tenantId),
            eq(escalaAlocacao.data, atual.data),
            eq(escalaAlocacao.turnoId, atual.turnoId),
            eq(escalaAlocacao.colaboradorId, dto.colaboradorId),
            ne(escalaAlocacao.id, id),
            isNull(escalaAlocacao.deletedAt),
          ),
        );
      if (conflito.length)
        throw new ConflictException('Colaborador já alocado neste turno/dia');
    }

    // Regras CLT ao trocar de pessoa: bloqueia ilegal; avisos voltam.
    let avisos: Violacao[] = [];
    if (dto.colaboradorId) {
      // O dia com o horário que a lista mostra (a troca do dia vence o turno), não o turno-base.
      const vs = await this.violacoes(tenantId, dto.colaboradorId, atual.data, atual.turnoId, id, atual);
      const bloq = bloqueios(vs);
      if (bloq.length) throw new BadRequestException(bloq.map((b) => b.msg).join(' '));
      avisos = vs;
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.colaboradorId !== undefined)
      patch.colaboradorId = dto.colaboradorId || null;
    if (dto.tipo) patch.tipo = dto.tipo;
    const [row] = await this.db
      .update(escalaAlocacao)
      .set(patch)
      .where(and(eq(escalaAlocacao.id, id), eq(escalaAlocacao.tenantId, tenantId)))
      .returning();
    return { ...row, avisos };
  }

  // Alocações enriquecidas num período arbitrário [de, ate] (visões dia/mês).
  periodo(tenantId: string, de: string, ate: string, unidadeId?: string | null) {
    return this.joined()
      .where(
        and(
          eq(escalaAlocacao.tenantId, tenantId),
          isNull(escalaAlocacao.deletedAt),
          gte(escalaAlocacao.data, de),
          lte(escalaAlocacao.data, ate),
          ...(unidadeId ? [eq(escalaAlocacao.unidadeId, unidadeId)] : []),
        ),
      )
      .orderBy(asc(escalaAlocacao.data));
  }

  // Grade semanal: alocações de [inicio, inicio+6], para montar a matriz vaga × dia.
  semana(tenantId: string, inicio: string, unidadeId?: string | null) {
    const fim = addDays(inicio, 6);
    return this.joined()
      .where(
        and(
          eq(escalaAlocacao.tenantId, tenantId),
          isNull(escalaAlocacao.deletedAt),
          gte(escalaAlocacao.data, inicio),
          lte(escalaAlocacao.data, fim),
          ...(unidadeId ? [eq(escalaAlocacao.unidadeId, unidadeId)] : []),
        ),
      )
      .orderBy(asc(escalaAlocacao.data));
  }
}

// Soma dias a uma data ISO (YYYY-MM-DD) sem fuso — devolve outra ISO.
function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// A janela que a conferência da escala lê em volta de [de, ate]: 20 dias antes e depois (os 7 dias seguidos
// e os 3 domingos seguidos) e os meses inteiros das pontas (a média do mês na 12x36).
export function janelaDaConferencia(de: string, ate: string): [string, string] {
  const vinteAntes = addDays(de, -20);
  const inicioDoMes = `${de.slice(0, 7)}-01`;
  const vinteDepois = addDays(ate, 20);
  const [a, m] = ate.split('-').map(Number);
  const fimDoMes = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  return [vinteAntes < inicioDoMes ? vinteAntes : inicioDoMes, vinteDepois > fimDoMes ? vinteDepois : fimDoMes];
}
