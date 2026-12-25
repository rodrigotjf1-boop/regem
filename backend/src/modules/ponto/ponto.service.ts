import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { eq, sql } from 'drizzle-orm';
import { createHash } from 'crypto';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pontoMarcacao, pontoAjuste, colaborador } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EquipamentoService } from '../equipamento/equipamento.service';
import {
  comRetryUnico,
  minutosNaFaixaNoturna,
  fatorHoraExtra,
} from '../../common/regras-negocio';
import { MarcarPontoDto } from './dto/marcar-ponto.dto';
import { IncluirMarcacaoDto } from './dto/incluir-marcacao.dto';
import { CriarAjusteDto } from './dto/criar-ajuste.dto';
import { exigirAlcanceDoAjuste, exigirLojaDaEmpresa, exigirPessoaDaEmpresa } from './alcance-do-ajuste';
import { sqlUnidade } from '../../common/filtro-unidade';
import { dataNoFuso, somarDias } from '../../common/data';
import { ehDia } from '../../common/regras-escala';
import { FUSO_SQL, noPeriodoDeDias } from '../../common/fuso-sql';
import { MARGEM_DE_DIAS, jornadasDaPessoa, type TurnoPrevisto } from './jornadas';
import { ModuloService } from '../modulo/modulo.service';
import { ForbiddenException } from '@nestjs/common';
import { gerarEspelhoPontoPdf } from './espelho-pdf';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import {
  CODIGO_PONTO_NA_SECULLUM,
  FRASE_INCLUIR_NA_SECULLUM,
  diaDoRegem,
  diasDaSecullumNoMes,
  exigirPontoDoRegemNaLoja,
  lojasComOMesInteiroNaSecullum,
  periodoQueCobre,
  periodosDaSecullum,
  pontoNasLojas,
  situacaoDoPontoParaATela,
} from '../../common/ponto-na-secullum';
import { ConflictException, Logger } from '@nestjs/common';
import { CODIGO_PRESTADOR_FORA_DO_PONTO, ehPrestador, MSG_PRESTADOR_FORA_DO_PONTO } from '../../common/prestador';
import { exigirContatoComPin } from '../../common/agenda-obrigacoes';

/* eslint-disable @typescript-eslint/no-explicit-any */
const RETENCAO_FOTO_DIAS = 90; // LGPD: retenção da foto do ponto até o expurgo.
/** O dia da marcação informada, no fuso da operação. O dia escrito que não existe (30/02) volta como veio, e a conferência recusa. */
function diaDaMarcacao(marcadoEm: string): string {
  const escrito = String(marcadoEm).slice(0, 10);
  const instante = new Date(marcadoEm);
  return ehDia(escrito) && Number.isFinite(instante.getTime()) ? dataNoFuso(instante) : escrito;
}
const ENTRA = new Set(['entrada', 'intervalo_fim']);
const SAI = new Set(['saida', 'intervalo_inicio']);

function minutosTrabalhados(ms: { tipo: string; marcadoEm: any }[]): number {
  const ord = [...ms].sort(
    (a, b) => new Date(a.marcadoEm).getTime() - new Date(b.marcadoEm).getTime(),
  );
  let total = 0;
  let lastIn: number | null = null;
  for (const m of ord) {
    const t = new Date(m.marcadoEm).getTime();
    if (ENTRA.has(m.tipo)) {
      if (lastIn === null) lastIn = t;
    } else if (SAI.has(m.tipo)) {
      if (lastIn !== null) {
        total += t - lastIn;
        lastIn = null;
      }
    }
  }
  return Math.round(total / 60000);
}

// Minutos em horário noturno (22h–5h) das jornadas do dia: pareia entrada→saída
// como minutosTrabalhados e soma a faixa noturna de cada par.
function minutosNoturnos(ms: { tipo: string; marcadoEm: any }[]): number {
  const ord = [...ms].sort(
    (a, b) => new Date(a.marcadoEm).getTime() - new Date(b.marcadoEm).getTime(),
  );
  let total = 0;
  let lastIn: number | null = null;
  for (const m of ord) {
    const t = new Date(m.marcadoEm).getTime();
    if (ENTRA.has(m.tipo)) {
      if (lastIn === null) lastIn = t;
    } else if (SAI.has(m.tipo)) {
      if (lastIn !== null) {
        total += minutosNaFaixaNoturna(lastIn, t);
        lastIn = null;
      }
    }
  }
  return total;
}

function turnoMin(inicio: string, fim: string): number {
  const [h1, m1] = inicio.split(':').map(Number);
  const [h2, m2] = fim.split(':').map(Number);
  let d = h2 * 60 + m2 - (h1 * 60 + m1);
  if (d < 0) d += 24 * 60;
  return d;
}

// ---- Fechamento mensal de ponto (Épico #2) ----
// Competência = 1º dia do mês (YYYY-MM-01). Último dia do mês da competência.
// Competência vinda de fora (URL/corpo): aceita AAAA-MM ou AAAA-MM-01 e devolve AAAA-MM-01.
// Antes ia crua para o SQL — `2026-08` ou um texto qualquer virava 500 ("sintaxe de entrada
// inválida para tipo date") em vez de uma resposta clara (reproduzido set/2026).
function competenciaValida(c?: string | null): string | undefined {
  if (c == null || c === '') return undefined;
  const m = /^(\d{4})-(0[1-9]|1[0-2])(-01)?$/.exec(String(c).trim());
  if (!m) throw new BadRequestException('Competência inválida — use AAAA-MM (ex.: 2026-08).');
  return `${m[1]}-${m[2]}-01`;
}

function fimDoMes(competencia: string): string {
  const [y, m] = competencia.split('-').map(Number);
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate(); // dia 0 do mês seguinte = último
  return `${competencia.slice(0, 7)}-${String(ultimo).padStart(2, '0')}`;
}
// Competência do mês ANTERIOR ao de hoje (BRT), como YYYY-MM-01.
function competenciaAnterior(): string {
  const hojeBrt = new Date().toLocaleDateString('en-CA', {
    timeZone: 'America/Sao_Paulo',
  }); // YYYY-MM-DD
  const [y, m] = hojeBrt.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, 1));
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 10);
}
export function competenciaMesAnterior(): string {
  return competenciaAnterior();
}

/**
 * Os totais do espelho pelos dias que ele leva (a mesma conta para o espelho inteiro e para o espelho só com os dias do Regem no
 * mês da troca para a Secullum — item 4 das lacunas: cada dia de uma fonte só).
 */
function totaisDosDias(out: Array<{ efetivoMin: number; esperadoMin: number; extraMin: number; noturnoMin: number; fatorExtraPct: number }>) {
  const totalTrabalhadoMin = out.reduce((s, d) => s + d.efetivoMin, 0);
  const totalEsperadoMin = out.reduce((s, d) => s + d.esperadoMin, 0);
  const totalExtraMin = out.reduce((s, d) => s + d.extraMin, 0);
  const totalNoturnoMin = out.reduce((s, d) => s + d.noturnoMin, 0);
  // DSR sobre extras (estimativa §3): média diária de extra em dias úteis
  // trabalhados × nº de domingos/feriados do período. Confira na contabilidade.
  const diasUteisTrab = out.filter((d) => d.fatorExtraPct === 50 && d.esperadoMin > 0).length;
  const domFerCount = out.filter((d) => d.fatorExtraPct === 100).length;
  const dsrEstimadoMin = diasUteisTrab > 0 ? Math.round((totalExtraMin / diasUteisTrab) * domFerCount) : 0;
  return {
    totalTrabalhadoMin,
    totalEsperadoMin,
    totalExtraMin,
    totalNoturnoMin,
    dsrEstimadoMin,
    saldoMin: totalTrabalhadoMin - totalEsperadoMin,
  };
}

@Injectable()
export class PontoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly equipamentos: EquipamentoService,
    private readonly events: EventEmitter2,
    private readonly modulos: ModuloService,
    private readonly whatsapp: WhatsappService,
  ) {}

  /**
   * O MEI prestador não marca ponto (contratação, CI-10): marcação é de quem tem jornada. Fica na porta única (o terminal, o "Meu
   * ponto", a marcação incluída pela gestão e o Mister passam por aqui) e antes de mexer no equipamento.
   *
   * A marcação ESQUECIDA do tempo de empregado continua entrando: o vínculo lido é o de hoje, e quem era CLT e virou MEI ainda pode
   * ter o ponto antigo corrigido. Vale até um dia depois da última marcação que a própria pessoa bateu — o Regem não guarda a data em
   * que o vínculo mudou [proposta]. Quem nunca bateu ponto não tem o que corrigir.
   */
  private async exigirQuemMarcaPonto(tenantId: string, d: { colaboradorId: string; marcadoEm: Date; origem: string }): Promise<void> {
    const r: any = await this.db.execute(sql`
      select vinculo::text as vinculo from colaborador where tenant_id = ${tenantId}::uuid and id = ${d.colaboradorId}::uuid`);
    if (!ehPrestador((r.rows ?? r)[0]?.vinculo)) return;
    if (d.origem === 'ajuste') {
      const antes: any = await this.db.execute(sql`
        select exists (
          select 1 from ponto_marcacao m
           where m.tenant_id = ${tenantId}::uuid and m.colaborador_id = ${d.colaboradorId}::uuid and m.origem <> 'ajuste'
             and m.marcado_em >= ${d.marcadoEm.toISOString()}::timestamptz - interval '1 day') as sim`);
      if ((antes.rows ?? antes)[0]?.sim === true) return;
    }
    throw new ConflictException({ statusCode: 409, code: CODIGO_PRESTADOR_FORA_DO_PONTO, message: MSG_PRESTADOR_FORA_DO_PONTO });
  }

  // Grava uma marcação com NSR sequencial POR EQUIPAMENTO (Portaria 671).
  // Sem equipamentoId (marcação web/gestor) resolve o REP-Software padrão da unidade.
  // Retry no choque de índice único (concorrência no NSR).
  private async gravarMarcacao(
    tenantId: string,
    dados: {
      colaboradorId: string;
      tipo: string;
      marcadoEm: Date;
      origem: string;
      registradoPorId: string | null;
      obs?: string;
      unidadeId?: string;
      equipamentoId?: string;
      fotoRef?: string;
      consentimentoLgpd?: boolean;
    },
  ) {
    await this.exigirQuemMarcaPonto(tenantId, dados);
    const equipamentoId =
      dados.equipamentoId ??
      (await this.equipamentos.resolverPadrao(tenantId, dados.unidadeId)).id;
    // LGPD: só guarda a foto com consentimento explícito; define a data de expurgo (retenção).
    const comFoto = !!(dados.fotoRef && dados.consentimentoLgpd);
    const fotoRef = comFoto ? dados.fotoRef : null;
    const dataExpurgo = comFoto
      ? new Date(dados.marcadoEm.getTime() + RETENCAO_FOTO_DIAS * 86400000)
          .toISOString()
          .slice(0, 10)
      : null;
    return comRetryUnico(() =>
      this.db.transaction(async (tx) => {
        const r: any = await tx.execute(
          sql`select coalesce(max(nsr),0)+1 as nsr from ponto_marcacao where tenant_id=${tenantId} and equipamento_id=${equipamentoId}`,
        );
        const nsr = Number((r.rows ?? r)[0].nsr);
        const hash = createHash('sha256')
          .update(
            `${tenantId}|${equipamentoId}|${nsr}|${dados.colaboradorId}|${dados.tipo}|${dados.marcadoEm.toISOString()}`,
          )
          .digest('hex')
          .slice(0, 32);
        const [inserted] = await tx
          .insert(pontoMarcacao)
          .values({
            tenantId,
            unidadeId: dados.unidadeId,
            equipamentoId,
            colaboradorId: dados.colaboradorId,
            nsr,
            tipo: dados.tipo,
            marcadoEm: dados.marcadoEm,
            origem: dados.origem,
            registradoPorId: dados.registradoPorId,
            hash,
            obs: dados.obs,
            fotoRef,
            consentimentoLgpd: !!dados.consentimentoLgpd,
            dataExpurgo,
          })
          .returning();
        return inserted;
      }),
    );
  }

  private async comprovante(row: any, colaboradorId: string) {
    const [c] = await this.db
      .select({ nome: colaborador.nome })
      .from(colaborador)
      .where(eq(colaborador.id, colaboradorId));
    return {
      nsr: Number(row.nsr),
      tipo: row.tipo,
      colaboradorId,
      colaboradorNome: c?.nome ?? null,
      marcadoEm: row.marcadoEm,
      hash: row.hash,
      equipamentoId: row.equipamentoId ?? null,
      unidadeId: row.unidadeId ?? null,
    };
  }

  /**
   * PS-4 na marcação esquecida que a GESTÃO inclui (a tela e o Mister, `incluirMarcacao`): a hora informada dentro do ponto
   * oficial da loja — a partir de quando ela passou a bater na Secullum (a marca), ou, na nuvem, dentro de um período antigo
   * (`secullum_loja_periodo`) — é 409 `PONTO_NA_SECULLUM`: o ajuste é na Secullum. Antes da ligação, continua valendo.
   */
  private async exigirInclusaoForaDaSecullum(tenantId: string, lojas: Array<string | null | undefined>, quando: Date): Promise<void> {
    const t = quando.getTime();
    if (!Number.isFinite(t)) return; // a hora inválida o DTO já recusa
    const recusa = (desde: Date | null) =>
      new ConflictException({ statusCode: 409, code: CODIGO_PONTO_NA_SECULLUM, message: FRASE_INCLUIR_NA_SECULLUM, desde: desde?.toISOString() ?? null });
    for (const p of (await pontoNasLojas(this.db, tenantId, lojas)).values())
      if (p.estado === 'secullum' && p.desde && t >= p.desde.getTime()) throw recusa(p.desde);
    const periodos = await periodosDaSecullum(this.db, tenantId, lojas);
    for (const u of lojas) {
      const p = periodoQueCobre(periodos, u, t);
      if (p) throw recusa(p.de);
    }
  }

  /**
   * O que o "Meu ponto" lê antes de tentar marcar (`GET /ponto/situacao`): se a loja em uso bate o ponto na Secullum (desde
   * quando) ou saiu com o ponto do Regem desligado, o código e a frase da recusa, e as marcações DA PESSOA feitas no terminal
   * sem internet depois da ligação, que não foram gravadas (7 dias). Nunca lança: o que não leu volta nulo (`pontoNaSecullum`)
   * ou com `marcacoesNaoGravadasLidas = false`.
   */
  async situacao(tenantId: string, colaboradorId: string | null | undefined, unidadeId: string | null) {
    return situacaoDoPontoParaATela(this.db, tenantId, unidadeId, colaboradorId, (e: any) =>
      new Logger('Ponto').warn(`a situação do ponto oficial da loja não leu: ${e?.message ?? e}`),
    );
  }

  // Notifica o tempo real (gateway WebSocket ouve 'ponto.marcado' e faz o broadcast).
  private emitirMarcado(tenantId: string, comp: any, origem: string) {
    this.events.emit('ponto.marcado', {
      tenantId,
      unidadeId: comp.unidadeId,
      origem,
      comprovante: comp,
    });
  }

  async marcar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    dto: MarcarPontoDto,
    origem = 'web',
    equipamentoId?: string,
    atual: string | null = null,
  ) {
    if (dto.colaboradorId && dto.colaboradorId !== atorId) await exigirPessoaDaEmpresa(this.db, tenantId, dto.colaboradorId);
    await exigirLojaDaEmpresa(this.db, tenantId, dto.unidadeId);
    // PS-4 (parte 2 do ponto oficial): na loja que bate o ponto na Secullum, o terminal e o "Meu ponto" NÃO marcam — 409
    // `PONTO_NA_SECULLUM` (ou `PONTO_DO_REGEM_DESLIGADO`, a loja que saiu com "continua sem marcar", PS-5). Vale na nuvem e no
    // servidor da loja sem internet (a marca desce para ele) e vem ANTES do módulo: o terminal recebe o motivo de verdade.
    await exigirPontoDoRegemNaLoja(this.db, tenantId, [atual, dto.unidadeId]);
    // Módulo "Terminal de Ponto" ativável: se desligado para a unidade, o terminal
    // (kiosk) não marca. Marcação web/gestor não passa por aqui (origem 'web'/'ajuste').
    if (origem === 'terminal') {
      const uni = atual ?? dto.unidadeId ?? null;
      if (!(await this.modulos.ativo(tenantId, uni, 'terminal_ponto')))
        throw new ForbiddenException('Terminal de ponto está desativado para esta unidade.');
    }
    const colaboradorId = dto.colaboradorId ?? atorId;
    const row = await this.gravarMarcacao(tenantId, {
      colaboradorId,
      tipo: dto.tipo,
      marcadoEm: new Date(),
      origem,
      registradoPorId: atorId,
      obs: dto.obs,
      unidadeId: atual ?? dto.unidadeId,
      equipamentoId,
      fotoRef: dto.fotoRef,
      consentimentoLgpd: dto.consentimentoLgpd,
    });
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'ponto',
      acao: 'marcou_ponto',
      entidadeTipo: 'ponto_marcacao',
      entidadeId: row.id,
      detalhe: { tipo: row.tipo, nsr: Number(row.nsr), colaboradorId },
    });
    const comp = await this.comprovante(row, colaboradorId);
    this.emitirMarcado(tenantId, comp, origem);
    return comp;
  }

  /**
   * Inclusão manual de marcação esquecida (gestor) — append com origem 'ajuste'. De quem se inclui é a régua do ajuste, no dia da
   * marcação. `atorId` nulo: quem incluiu foi o suporte da DMS (`idDoAutor`).
   */
  async incluirMarcacao(
    tenantId: string,
    atorId: string | null,
    atorPerfil: string,
    dto: IncluirMarcacaoDto,
    atual: string | null = null,
  ) {
    await exigirAlcanceDoAjuste(this.db, tenantId, atual, { colaboradorId: dto.colaboradorId, data: diaDaMarcacao(dto.marcadoEm) });
    await exigirLojaDaEmpresa(this.db, tenantId, dto.unidadeId);
    await this.exigirInclusaoForaDaSecullum(tenantId, [atual, dto.unidadeId], new Date(dto.marcadoEm));
    const row = await this.gravarMarcacao(tenantId, {
      colaboradorId: dto.colaboradorId,
      tipo: dto.tipo,
      marcadoEm: new Date(dto.marcadoEm),
      origem: 'ajuste',
      registradoPorId: atorId,
      obs: dto.justificativa,
      unidadeId: atual ?? dto.unidadeId,
    });
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'ponto',
      acao: 'incluiu_marcacao',
      entidadeTipo: 'ponto_marcacao',
      entidadeId: row.id,
      detalhe: {
        colaboradorId: dto.colaboradorId,
        tipo: dto.tipo,
        marcadoEm: dto.marcadoEm,
        justificativa: dto.justificativa,
      },
    });
    const comp = await this.comprovante(row, dto.colaboradorId);
    this.emitirMarcado(tenantId, comp, 'ajuste');
    return comp;
  }

  /** `atorId` nulo: quem ajustou foi o suporte da DMS (`idDoAutor`). `atual` é a loja em uso, e decide de quem se ajusta o ponto. */
  async criarAjuste(
    tenantId: string,
    atorId: string | null,
    atorPerfil: string,
    dto: CriarAjusteDto,
    atual: string | null = null,
  ) {
    await exigirAlcanceDoAjuste(this.db, tenantId, atual, dto);
    const [row] = await this.db
      .insert(pontoAjuste)
      .values({
        tenantId,
        colaboradorId: dto.colaboradorId,
        data: dto.data,
        tipo: dto.tipo,
        marcacaoId: dto.marcacaoId,
        minutos: dto.minutos,
        justificativa: dto.justificativa,
        autorId: atorId,
      })
      .returning();
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'ponto',
      acao: 'criou_ajuste_ponto',
      entidadeTipo: 'ponto_ajuste',
      entidadeId: row.id,
      detalhe: {
        colaboradorId: dto.colaboradorId,
        data: dto.data,
        tipo: dto.tipo,
        minutos: dto.minutos,
      },
    });
    return row;
  }

  async listarDia(tenantId: string, data: string, colaboradorId?: string, atual: string | null = null) {
    const r: any = await this.db.execute(sql`
      select m.id, m.nsr, m.tipo, m.marcado_em as "marcadoEm", m.origem, m.hash,
        c.nome as "colaboradorNome"
      from ponto_marcacao m
      join colaborador c on c.id = m.colaborador_id
      where m.tenant_id = ${tenantId}
        and (m.marcado_em at time zone 'America/Sao_Paulo')::date = ${data} ${sqlUnidade('m.unidade_id', atual)}
      ${colaboradorId ? sql`and m.colaborador_id = ${colaboradorId}` : sql``}
      order by m.marcado_em asc
    `);
    return (r.rows ?? r).map((x: any) => ({ ...x, nsr: Number(x.nsr) }));
  }

  /**
   * Os turnos da escala no período, com o começo e o fim como instantes (o fim do turno da noite no dia seguinte) — a hora
   * ajustada na escala (`hora_inicio_override`) vence a do turno. De uma pessoa ou de todas (`colaboradorId` nulo).
   */
  private async turnosDaEscala(
    tenantId: string,
    colaboradorId: string | null,
    inicio: string,
    fim: string,
    exec: any = this.db,
  ): Promise<Array<TurnoPrevisto & { colaboradorId: string; inicio: string; fim: string }>> {
    const r: any = await exec.execute(sql`
      select h.colaborador_id::text as "colaboradorId", h.data::text as "data", h.ini::text as "inicio", h.fim::text as "fim",
        ((h.data + h.ini) at time zone ${FUSO_SQL}) as "inicioEm",
        ((h.data + h.fim + case when h.fim <= h.ini then interval '1 day' else interval '0' end) at time zone ${FUSO_SQL}) as "fimEm"
      from (
        select ea.colaborador_id, ea.data, coalesce(ea.hora_inicio_override, t.hora_inicio) as ini,
          coalesce(ea.hora_fim_override, t.hora_fim) as fim
        from escala_alocacao ea
        join turno t on t.id = ea.turno_id
        where ea.tenant_id = ${tenantId} and ea.deleted_at is null and ea.data between ${inicio}::date and ${fim}::date
          ${colaboradorId ? sql`and ea.colaborador_id = ${colaboradorId}` : sql`and ea.colaborador_id is not null`}
      ) h
    `);
    return r.rows ?? r;
  }

  /** `exec`: o banco, ou a transação de quem grava em cima do que leu (o afastamento, V136). */
  async espelho(
    tenantId: string,
    colaboradorId: string,
    inicio: string,
    fim: string,
    atual: string | null = null,
    exec: any = this.db,
  ) {
    // O dia da JORNADA (`jornadas.ts`, ERR-1827): a saída da madrugada é do dia em que a pessoa entrou — também na borda do
    // período (a saída do dia 1º é do último dia do mês anterior), por isso a leitura leva uma margem dos dois lados.
    const de = somarDias(inicio, -MARGEM_DE_DIAS);
    const ate = somarDias(fim, MARGEM_DE_DIAS);
    const noPeriodo = (dia: string) => dia >= inicio && dia <= fim;
    const ms: any = await exec.execute(sql`
      select id, tipo, nsr, origem, marcado_em as "marcadoEm",
        (marcado_em at time zone ${FUSO_SQL})::date::text as "dataLocal"
      from ponto_marcacao
      where tenant_id = ${tenantId} and colaborador_id = ${colaboradorId}
        and ${noPeriodoDeDias(sql`marcado_em`, de, ate)} ${sqlUnidade('unidade_id', atual)}
      order by marcado_em asc, nsr asc
    `);
    const turnos = await this.turnosDaEscala(tenantId, colaboradorId, de, ate, exec);
    const aj: any = await exec.execute(sql`
      select id, data::text as "data", tipo, marcacao_id as "marcacaoId",
        minutos, justificativa, atestado_ref as "atestadoRef"
      from ponto_ajuste
      where tenant_id = ${tenantId} and colaborador_id = ${colaboradorId}
        and data between ${de}::date and ${ate}::date
      order by created_at asc
    `);
    const fe: any = await exec.execute(sql`
      select data::text as "data" from feriado
      where tenant_id = ${tenantId} and data between ${inicio} and ${fim}
    `);
    const feriados = new Set<string>((fe.rows ?? fe).map((f: any) => f.data));
    const ajustes = aj.rows ?? aj;
    const desconsid = new Set(
      ajustes
        .filter((a: any) => a.tipo === 'desconsideracao' && a.marcacaoId)
        .map((a: any) => a.marcacaoId),
    );

    const dias: Record<
      string,
      { marcacoes: any[]; esperadoMin: number; ajustes: any[] }
    > = {};
    const marcacoes: any[] = (ms.rows ?? ms).map((m: any) => ({ ...m, desconsiderada: desconsid.has(m.id) }));
    const { diaDe } = jornadasDaPessoa(marcacoes, turnos);
    for (const m of marcacoes) {
      const d = diaDe.get(m.id) ?? m.dataLocal;
      if (noPeriodo(d)) (dias[d] ??= { marcacoes: [], esperadoMin: 0, ajustes: [] }).marcacoes.push(m);
    }
    for (const e of turnos) {
      if (!noPeriodo(e.data)) continue;
      (dias[e.data] ??= { marcacoes: [], esperadoMin: 0, ajustes: [] }).esperadoMin +=
        turnoMin(String(e.inicio), String(e.fim));
    }
    for (const a of ajustes) {
      if (!noPeriodo(a.data)) continue;
      (dias[a.data] ??= { marcacoes: [], esperadoMin: 0, ajustes: [] }).ajustes.push(
        a,
      );
    }

    const out = Object.entries(dias)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([data, v]) => {
        const validas = v.marcacoes.filter((m: any) => !m.desconsiderada);
        const trabalhadoMin = minutosTrabalhados(validas);
        const abonoMin = v.ajustes
          .filter((a: any) => a.tipo === 'abono' || a.tipo === 'atestado')
          .reduce(
            (s: number, a: any) => s + (a.minutos ?? v.esperadoMin),
            0,
          );
        const efetivoMin = trabalhadoMin + abonoMin;
        // Prévia gerencial (§3): extra só quando há jornada prevista; fator
        // 100% em domingo/feriado, 50% em dia útil; noturno = faixa 22h–5h.
        const domFer = new Date(data + 'T12:00:00Z').getUTCDay() === 0 || feriados.has(data);
        const fatorExtra = fatorHoraExtra(domFer);
        const extraMin =
          v.esperadoMin > 0 ? Math.max(0, trabalhadoMin - v.esperadoMin) : 0;
        const noturnoMin = minutosNoturnos(validas);
        return {
          data,
          esperadoMin: v.esperadoMin,
          trabalhadoMin,
          abonoMin,
          efetivoMin,
          extraMin,
          fatorExtraPct: Math.round(fatorExtra * 100),
          noturnoMin,
          saldoMin: efetivoMin - v.esperadoMin,
          marcacoes: v.marcacoes.map((m: any) => ({
            id: m.id,
            tipo: m.tipo,
            nsr: Number(m.nsr),
            origem: m.origem,
            desconsiderada: m.desconsiderada,
            hora: new Date(m.marcadoEm).toISOString(),
            // a marcação da madrugada do turno que começou neste dia (a tela e o PDF mostram "+1")
            diaSeguinte: String(m.dataLocal) > data,
          })),
          ajustes: v.ajustes.map((a: any) => ({
            id: a.id,
            tipo: a.tipo,
            minutos: a.minutos,
            justificativa: a.justificativa,
            atestadoRef: a.atestadoRef,
          })),
        };
      });

    return {
      colaboradorId,
      inicio,
      fim,
      dias: out,
      ...totaisDosDias(out),
    };
  }

  // O ponto do dia, pela JORNADA de cada pessoa (ERR-1827): depois da meia-noite, quem entrou ontem no turno da noite e ainda
  // não saiu continua na lista de hoje, com a jornada inteira.
  async pessoas(tenantId: string, data: string, atual: string | null = null, agora: Date = new Date()) {
    const de = somarDias(data, -MARGEM_DE_DIAS);
    const ate = somarDias(data, MARGEM_DE_DIAS);
    const ms: any = await this.db.execute(sql`
      select m.id, m.colaborador_id::text as "colaboradorId", c.nome, m.tipo,
        m.marcado_em as "marcadoEm", (m.marcado_em at time zone ${FUSO_SQL})::date::text as "dataLocal"
      from ponto_marcacao m
      join colaborador c on c.id = m.colaborador_id
      where m.tenant_id = ${tenantId}
        and ${noPeriodoDeDias(sql`m.marcado_em`, de, ate)} ${sqlUnidade('m.unidade_id', atual)}
      order by m.marcado_em asc, m.nsr asc
    `);
    const todas: any[] = ms.rows ?? ms;
    if (!todas.length) return [];
    const agrupar = <L extends { colaboradorId: string }>(linhas: L[]) => {
      const mapa = new Map<string, L[]>();
      for (const l of linhas) {
        const dela = mapa.get(l.colaboradorId);
        if (dela) dela.push(l);
        else mapa.set(l.colaboradorId, [l]);
      }
      return mapa;
    };
    const turnosDe = agrupar(await this.turnosDaEscala(tenantId, null, de, ate));
    const ontem = somarDias(data, -1);
    const ehHoje = data === dataNoFuso(agora);
    const doDia: any[] = [];
    for (const [colaboradorId, marcacoes] of agrupar(todas)) {
      const { diaDe, aberta } = jornadasDaPessoa(marcacoes, turnosDe.get(colaboradorId) ?? []);
      let dela = marcacoes.filter((m) => diaDe.get(m.id) === data);
      const viraODia = ehHoje && aberta?.dia === ontem && agora.getTime() - aberta.desde <= aberta.limite;
      if (!dela.length && viraODia) dela = marcacoes.filter((m) => diaDe.get(m.id) === ontem);
      if (dela.length) doDia.push({ colaboradorId, nome: dela[0].nome, marcacoes: dela });
    }
    return doDia
      .map((p: any) => {
        const last = p.marcacoes[p.marcacoes.length - 1];
        return {
          colaboradorId: p.colaboradorId,
          nome: p.nome,
          marcacoes: p.marcacoes.length,
          primeiraEntrada: p.marcacoes[0]
            ? new Date(p.marcacoes[0].marcadoEm).toISOString()
            : null,
          ultimaMarcacao: last
            ? { tipo: last.tipo, hora: new Date(last.marcadoEm).toISOString() }
            : null,
          trabalhadoMin: minutosTrabalhados(p.marcacoes),
          status: last && ENTRA.has(last.tipo) ? 'trabalhando' : 'fora',
        };
      })
      .sort((a: any, b: any) => a.nome.localeCompare(b.nome));
  }

  // ---- Fechamento mensal de ponto (Épico #2 / espelho — RH) ----

  // Colaboradores que tiveram ESCALA no período (a escala é a fonte da verdade) — só nos dias do Regem (item 4 das lacunas do
  // ponto oficial: o dia da loja que é da Secullum não entra no arquivo do Regem).
  private async colaboradoresEscalados(
    tenantId: string,
    inicio: string,
    fim: string,
    diasDaSecullum: Map<string, Set<string>> = new Map(),
  ): Promise<{ colaboradorId: string; nome: string; unidadeId: string | null }[]> {
    const r: any = await this.db.execute(sql`
      select distinct ea.colaborador_id::text as "colaboradorId", c.nome, c.unidade_id::text as "unidadeId", ea.data::text as data
      from escala_alocacao ea
      join colaborador c on c.id = ea.colaborador_id
      where ea.tenant_id = ${tenantId} and ea.deleted_at is null
        and c.deleted_at is null
        and ea.data between ${inicio} and ${fim}
      order by c.nome
    `);
    const vistos = new Map<string, { colaboradorId: string; nome: string; unidadeId: string | null }>();
    for (const l of (r.rows ?? r) as any[])
      if (diaDoRegem(diasDaSecullum, l.unidadeId, String(l.data)) && !vistos.has(l.colaboradorId))
        vistos.set(l.colaboradorId, { colaboradorId: l.colaboradorId, nome: l.nome, unidadeId: l.unidadeId ?? null });
    return [...vistos.values()].sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
  }

  /**
   * PS-11 (parte 2 do ponto oficial) com o item 4 das lacunas (decidido pela regra das recomendadas, 19/12/2026): CADA DIA DE UMA
   * FONTE SÓ. O dia da loja que é da Secullum fica FORA do arquivo do Regem (o fechamento, o espelho em PDF, o envio ao contador)
   * — antes do dia da ligação, o Regem; do dia da ligação em diante, a Secullum. A loja da pessoa é a do cadastro
   * (`colaborador.unidade_id`); a pessoa sem loja fica inteira no arquivo.
   */
  private diasDaSecullum(tenantId: string, competencia: string): Promise<Map<string, Set<string>>> {
    return diasDaSecullumNoMes(this.db, tenantId, competencia);
  }
  private semAsLojas(coluna: string, lojas: string[]) {
    return lojas.length ? sql`and (${sql.raw(coluna)} is null or not (${sql.raw(coluna)} = any(${`{${lojas.join(',')}}`}::uuid[])))` : sql``;
  }
  /** O espelho só com os dias do Regem da pessoa (os totais refeitos pela mesma conta). */
  private soOsDiasDoRegem<T extends { dias: any[] }>(esp: T, diasDaSecullum: Map<string, Set<string>>, unidadeId: string | null): T {
    if (!unidadeId || !diasDaSecullum.has(unidadeId.toLowerCase())) return esp;
    const dias = esp.dias.filter((d: any) => diaDoRegem(diasDaSecullum, unidadeId, String(d.data)));
    return { ...esp, dias, ...totaisDosDias(dias) };
  }

  // Detecta pendências de ponto no mês por colaborador escalado. Pendência =
  // dia escalado sem NENHUMA marcação e sem abono/atestado/justificativa, OU
  // dia com nº ÍMPAR de marcações válidas (batida faltando). Reusa espelho().
  async detectarPendenciasMes(tenantId: string, competencia: string) {
    const inicio = competencia;
    const fim = fimDoMes(competencia);
    const diasSec = await this.diasDaSecullum(tenantId, competencia);
    const colabs = await this.colaboradoresEscalados(tenantId, inicio, fim, diasSec);
    const pendencias: {
      colaboradorId: string;
      nome: string;
      dias: { data: string; motivo: string }[];
    }[] = [];
    for (const c of colabs) {
      const esp = this.soOsDiasDoRegem(await this.espelho(tenantId, c.colaboradorId, inicio, fim, null), diasSec, c.unidadeId);
      const dias: { data: string; motivo: string }[] = [];
      for (const d of esp.dias) {
        const validas = d.marcacoes.filter((m: any) => !m.desconsiderada);
        const abonado = d.ajustes.some((a: any) =>
          ['abono', 'atestado', 'justificativa'].includes(a.tipo),
        );
        if (d.esperadoMin > 0 && validas.length === 0 && !abonado) {
          dias.push({ data: d.data, motivo: 'sem marcação em dia escalado' });
        } else if (validas.length % 2 !== 0) {
          dias.push({ data: d.data, motivo: 'batida incompleta' });
        }
      }
      if (dias.length)
        pendencias.push({ colaboradorId: c.colaboradorId, nome: c.nome, dias });
    }
    return { totalColaboradores: colabs.length, pendencias };
  }

  // Materializa/atualiza o fechamento do mês (idempotente por tenant+competência): status = 'pendente' (há pendência) ou 'ok'.
  // O ENVIADO ao contador fica como foi enviado (rodada 7, MIS-C-09, ERR-650): antes, o status ficava 'enviado' e os totais e as
  // pendências eram recalculados por cima — o registro dizia "enviado" com números que o contador não recebeu. Agora o
  // recálculo não toca nele (a trava na gravação, `where status <> 'enviado'`) e a resposta devolve o enviado, com `jaEnviado`.
  // `reenvio` = o envio ao contador (`enviarEspelhoRh`), que manda o espelho calculado AGORA e marca enviado logo em seguida:
  // aí os números acompanham o que vai.
  async gerarFechamento(tenantId: string, competencia?: string, op: { reenvio?: boolean } = {}) {
    const comp = competenciaValida(competencia) || competenciaAnterior();
    const campos = sql`id, competencia::text as competencia, status,
        total_colaboradores as "totalColaboradores",
        total_pendencias as "totalPendencias"`;
    const lerEnviado = async () => {
      const e: any = await this.db.execute(sql`
        select ${campos} from ponto_fechamento where tenant_id = ${tenantId} and competencia = ${comp} and status = 'enviado'`);
      const [l] = e.rows ?? e;
      return l ? { ...l, jaEnviado: true } : null;
    };
    if (!op.reenvio) {
      const enviado = await lerEnviado();
      if (enviado) return enviado;
    }
    const { totalColaboradores, pendencias } = await this.detectarPendenciasMes(
      tenantId,
      comp,
    );
    const totalPend = pendencias.reduce((s, p) => s + p.dias.length, 0);
    const r: any = await this.db.execute(sql`
      insert into ponto_fechamento
        (tenant_id, competencia, status, total_colaboradores, total_pendencias, pendencias, updated_at)
      values (${tenantId}, ${comp},
        ${totalPend > 0 ? 'pendente' : 'ok'}, ${totalColaboradores}, ${totalPend},
        ${JSON.stringify(pendencias)}::jsonb, now())
      on conflict (tenant_id, competencia) do update set
        total_colaboradores = excluded.total_colaboradores,
        total_pendencias = excluded.total_pendencias,
        pendencias = excluded.pendencias,
        status = case
          when ponto_fechamento.status = 'enviado' then 'enviado'
          when excluded.total_pendencias > 0 then 'pendente'
          else 'ok' end,
        updated_at = now()
        ${op.reenvio ? sql`` : sql`where ponto_fechamento.status <> 'enviado'`}
      returning ${campos}
    `);
    // Enviado entre a leitura e a gravação: vale o enviado.
    return (r.rows ?? r)[0] ?? (await lerEnviado());
  }

  // Fechamentos recentes (para o alerta em Gerenciamento de ponto). Item 7 das lacunas do ponto oficial: cada fechamento diz quais
  // lojas ficaram (no todo ou em parte) fora do arquivo do Regem porque o ponto delas foi na Secullum — `lojasDaSecullum`, com o
  // primeiro e o último dia da Secullum no mês e se foi o mês inteiro —, se TODAS as lojas da empresa estiveram na Secullum o
  // mês inteiro (`todasNaSecullum`: não há fechamento do Regem a fazer) e se a loja em uso esteve (`lojaAtualNaSecullum`).
  async listarFechamentos(tenantId: string, limit = 6, atual: string | null = null) {
    const r: any = await this.db.execute(sql`
      select id, competencia::text as competencia, status,
        total_colaboradores as "totalColaboradores",
        total_pendencias as "totalPendencias", pendencias, pdf_ref as "pdfRef",
        enviado_em as "enviadoEm", enviado_contador_id as "enviadoContadorId",
        criado_em as "criadoEm"
      from ponto_fechamento
      where tenant_id = ${tenantId}
      order by competencia desc
      limit ${limit}
    `);
    const fechamentos: any[] = r.rows ?? r;
    if (!fechamentos.length) return fechamentos;
    const lojas: any = await this.db.execute(sql`
      select id::text as id, nome from unidade where tenant_id = ${tenantId} and deleted_at is null order by nome, id`);
    const nomes = new Map<string, string>(((lojas.rows ?? lojas) as any[]).map((l) => [String(l.id).toLowerCase(), String(l.nome)]));
    for (const f of fechamentos) {
      const comp = String(f.competencia).slice(0, 10);
      const dias = await this.diasDaSecullum(tenantId, comp);
      const inteiras = new Set(lojasComOMesInteiroNaSecullum(dias, comp));
      f.lojasDaSecullum = [...dias.entries()]
        .filter(([u]) => nomes.has(u))
        .map(([u, s]) => {
          const ordem = [...s].sort();
          return { unidadeId: u, nome: nomes.get(u) as string, de: ordem[0], ate: ordem[ordem.length - 1], mesInteiro: inteiras.has(u) };
        })
        .sort((a, b) => a.nome.localeCompare(b.nome));
      f.todasNaSecullum = nomes.size > 0 && [...nomes.keys()].every((u) => inteiras.has(u));
      f.lojaAtualNaSecullum = typeof atual === 'string' && inteiras.has(atual.toLowerCase());
    }
    return fechamentos;
  }

  // Espelho de ponto mensal CONSOLIDADO (todos os colaboradores cadastrados) → PDF.
  // Retorna o Buffer para download ou envio ao RH.
  async gerarEspelhoMensalPdf(
    tenantId: string,
    competencia?: string,
  ): Promise<{ buffer: Buffer; competencia: string; nomeArquivo: string }> {
    const comp = competenciaValida(competencia) || competenciaAnterior();
    const inicio = comp;
    const fim = fimDoMes(comp);
    const emp: any = await this.db.execute(
      sql`select nome from empresa where id = ${tenantId}`,
    );
    const empresaNome = (emp.rows ?? emp)[0]?.nome ?? 'Empresa';
    const diasSec = await this.diasDaSecullum(tenantId, comp);
    const cs: any = await this.db.execute(sql`
      select c.id, c.nome, c.matricula, f.nome as "funcao", c.unidade_id::text as "unidadeId"
      from colaborador c
      left join funcao f on f.id = c.funcao_id
      where c.tenant_id = ${tenantId} and c.deleted_at is null
        ${this.semAsLojas('c.unidade_id', lojasComOMesInteiroNaSecullum(diasSec, comp))}
      order by c.nome
    `);
    const colaboradores: any[] = [];
    for (const c of cs.rows ?? cs) {
      // Item 4 das lacunas: no mês da troca, o espelho do Regem leva só os dias antes da ligação da loja.
      const espelho = this.soOsDiasDoRegem(await this.espelho(tenantId, c.id, inicio, fim, null), diasSec, c.unidadeId ?? null);
      colaboradores.push({
        nome: c.nome,
        matricula: c.matricula,
        funcao: c.funcao,
        espelho,
      });
    }
    const buffer = await gerarEspelhoPontoPdf({
      empresa: empresaNome,
      competencia: comp,
      colaboradores,
    });
    const nomeArquivo = `espelho-ponto-${comp.slice(0, 7)}.pdf`;
    return { buffer, competencia: comp, nomeArquivo };
  }

  // Encaminha o espelho do mês (PDF) ao responsável do RH (contador) por WhatsApp.
  // Sem contador ativo e sem nome/telefone informados → pede o responsável ao front.
  // Com nome+telefone → cadastra o contador e envia. Marca o fechamento como enviado.
  async enviarEspelhoContador(
    tenantId: string,
    atorId: string,
    competencia: string,
    // Rodada 7, MIS-I-10 (ERR-661): `finalDoWhatsapp` = o final que o aviso MOSTROU — o contador editado no lugar (outro número,
    // o mesmo id) não recebe; conferido no mesmo `select` que acha o destino (sem janela entre conferir e mandar).
    opts: { contadorId?: string; nome?: string; telefone?: string; finalDoWhatsapp?: string } = {},
  ) {
    const comp = competenciaValida(competencia) || competenciaAnterior();
    // Destino: contador informado > novo (nome+telefone) > contador ativo cadastrado.
    let contadorId = opts.contadorId ?? null;
    let telefone = '';
    if (opts.nome && opts.telefone) {
      exigirContatoComPin(true);
      const r: any = await this.db.execute(sql`
        insert into contador (tenant_id, nome, whatsapp, cadastrado_por_id)
        values (${tenantId}, ${opts.nome}, ${opts.telefone}, ${atorId})
        returning id, whatsapp
      `);
      const row = (r.rows ?? r)[0];
      contadorId = row.id;
      telefone = row.whatsapp;
    } else {
      const r: any = await this.db.execute(sql`
        select id, whatsapp from contador
        where tenant_id = ${tenantId} and ativo = true
          ${contadorId ? sql`and id = ${contadorId}` : sql``}
          ${opts.finalDoWhatsapp ? sql`and right(regexp_replace(coalesce(whatsapp, ''), '\\D', '', 'g'), 4) = ${opts.finalDoWhatsapp}` : sql``}
        order by created_at desc limit 1
      `);
      const row = (r.rows ?? r)[0];
      if (!row) return { precisaResponsavel: true };
      contadorId = row.id;
      telefone = row.whatsapp;
    }

    const { buffer, nomeArquivo } = await this.gerarEspelhoMensalPdf(tenantId, comp);
    const [ano, mes] = comp.split('-');
    await this.whatsapp.enviarDocumento(
      tenantId,
      telefone,
      buffer.toString('base64'),
      nomeArquivo,
      `Espelho de ponto ${mes}/${ano}`,
    );

    // Garante o registro do fechamento (com os números do espelho que vai agora) e marca como enviado.
    await this.gerarFechamento(tenantId, comp, { reenvio: true });
    await this.db.execute(sql`
      update ponto_fechamento
        set status = 'enviado', enviado_em = now(),
            enviado_contador_id = ${contadorId}, enviado_por_id = ${atorId},
            updated_at = now()
      where tenant_id = ${tenantId} and competencia = ${comp}
    `);
    // Carimba "ponto enviado" nos colaboradores (rastro por colaborador) — os que foram no arquivo (PS-11: sem as lojas da Secullum).
    await this.db.execute(sql`
      update colaborador
        set ponto_enviado_em = now(), ponto_enviado_contador_id = ${contadorId}
      where tenant_id = ${tenantId} and deleted_at is null
        ${this.semAsLojas('unidade_id', lojasComOMesInteiroNaSecullum(await this.diasDaSecullum(tenantId, comp), comp))}
    `);

    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil: 'gestor',
      tipo: 'ponto',
      acao: 'enviou_espelho_rh',
      entidadeTipo: 'ponto_fechamento',
      detalhe: { competencia: comp, contadorId },
    });
    return { ok: true, competencia: comp };
  }
}
