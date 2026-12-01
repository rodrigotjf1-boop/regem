import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { and, eq, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { kdsAlertaConfig } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { AtorKds } from '../producao-pedido/kds-auditoria';
import { exigirBooleano } from '../../common/exigir';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';

/** O fuso de quem não tem um válido cadastrado (o mesmo de sempre do resto do sistema). */
const FUSO_PADRAO = 'America/Sao_Paulo';
const DIAS_DA_SEMANA: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Hora (HH:MM), dia da semana e data (AAAA-MM-DD) de um instante NUM fuso; fuso inválido cai no padrão. */
export function horaNoFuso(instante: Date, fuso: string | null | undefined): { hhmm: string; dia: number; ymd: string } {
  let partes: Intl.DateTimeFormatPart[];
  try {
    partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: fuso || FUSO_PADRAO,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
    }).formatToParts(instante);
  } catch {
    return horaNoFuso(instante, FUSO_PADRAO);
  }
  const get = (t: string) => partes.find((p) => p.type === t)?.value ?? '';
  return { hhmm: `${get('hour')}:${get('minute')}`, ymd: `${get('year')}-${get('month')}-${get('day')}`, dia: DIAS_DA_SEMANA[get('weekday')] ?? 0 };
}

/**
 * Para quem o agendado toca, e em qual fuso (KDS-R1-17 — decisão do dono, a recomendada: a hora local de cada filial).
 * O de UMA loja: a loja, no fuso dela. O da REDE (sem loja): se todas as lojas estão no mesmo fuso, um aviso só para a
 * empresa (o que valia); com fusos diferentes, um por loja, cada um na hora de lá.
 */
// `lojas` = as lojas VIVAS da empresa com o KDS ligado (loja → fuso), como `fusosDasLojas` devolve:
//  • `undefined` = NÃO SE SABE (a leitura falhou e não há a última boa): a avaliação ESPERA a próxima volta — nunca o fuso
//    padrão por engano (rodada 3, KDS-R1-17: com a leitura dos fusos interrompida, a regra de Manaus tocou na hora de São
//    Paulo, 23h30 do dia anterior lá);
//  • `null` = a empresa não tem loja cadastrada (configuração ausente): a rede toca no fuso padrão, como sempre;
//  • a loja do alerta FORA do mapa (arquivada, ou com o módulo KDS desligado nela) não recebe nada (rodada 3, KDS-R3-06).
export function alvosDoAgendado(
  c: { unidadeId?: string | null },
  lojas: Map<string, string> | null | undefined,
): { unidadeId: string | null; fuso: string }[] {
  if (lojas === undefined) return [];
  if (c.unidadeId) {
    const fuso = lojas?.get(c.unidadeId);
    return fuso ? [{ unidadeId: c.unidadeId, fuso }] : [];
  }
  if (lojas === null) return [{ unidadeId: null, fuso: FUSO_PADRAO }];
  const fusos = new Set(lojas.values());
  if (!fusos.size) return []; // todas as lojas da empresa com o KDS desligado
  if (fusos.size === 1) return [{ unidadeId: null, fuso: [...fusos][0] }];
  return [...lojas.entries()].map(([unidadeId, fuso]) => ({ unidadeId, fuso }));
}

/**
 * O módulo KDS LIGADO na loja `u` (alias da `unidade` na consulta): a escolha da loja; sem ela, a da rede; sem nenhuma, ligado
 * (o padrão do módulo, `ModuloService`). O plano contratado não entra aqui: fora do plano, as telas do KDS nem abrem.
 */
const kdsLigadoNaLoja = (u: string) =>
  sql.raw(`coalesce(
    (select m.ativo from modulo_ativacao m where m.tenant_id = ${u}.tenant_id and m.unidade_id = ${u}.id and m.modulo = 'kds' limit 1),
    (select m.ativo from modulo_ativacao m where m.tenant_id = ${u}.tenant_id and m.unidade_id is null and m.modulo = 'kds' limit 1),
    true)`);

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A referência dos avisos AUTOMÁTICOS de uma regra (o agendado e o condicional) e a do ensaio dela ("Testar"). */
export const refDaRegra = (id: string) => `alerta:${id}`;
export const refDoTeste = (id: string) => `teste:${id}`;
/** Como o histórico mostra o ensaio. Antes da rodada 4 o ensaio ia com a referência da regra: a origem o separa. */
export const ORIGEM_DO_TESTE = 'Alertas da loja · teste';

/**
 * O id do aviso condicional (rodada 4, KDS-R1-27): a regra, a loja, o LADO e o último aviso desta regra que a volta leu. Dois
 * agendadores do mesmo lado que leram o MESMO estado (nada no ar; o mesmo último aviso) chegam ao mesmo id — a gravação
 * (`on conflict do nothing`) reserva a emissão e só quem gravou mostra (`soNovo`). Depois de um aviso gravado, o último
 * muda e o próximo aviso tem outro id.
 */
export function idDoCondicional(lado: 'loja' | 'nuvem', regraId: string, loja: string, ultimo: string | null): string {
  return uuidDeChave('kds-condicional:', `${lado}|${regraId}|${loja}|${ultimo ?? '-'}`);
}

/** Os pedidos em andamento de uma loja (o condicional olha cada loja). */
export type ContagemDaLoja = { balcao: number; delivery: number; total: number };

/** O valor passa do limite do alerta condicional? (operador '>', '<', '<=', '==' ou, sem operador, '>='). */
export function passaDoLimite(valor: number, cond: { operador?: unknown; limiar?: unknown }): boolean {
  const limiar = Number(cond?.limiar) || 0;
  const op = String(cond?.operador ?? '>=');
  return op === '>' ? valor > limiar : op === '<' ? valor < limiar : op === '<=' ? valor <= limiar : op === '==' ? valor === limiar : valor >= limiar;
}

// Motor de alertas do KDS (Fase B). CRUD dos alertas cadastrados + um scheduler que
// dispara os AGENDADOS (horário+dia) e os CONDICIONAIS (limiar de pedidos) para o
// rodapé do KDS via evento 'kds.alerta.sistema' (o gateway repassa como 'kds:alerta').
// A sobreposição/override (urgente curto preempta o longo) é resolvida no cliente.
@Injectable()
export class KdsAlertaService {
  private readonly logger = new Logger('KdsAlerta');
  // Dedup em memória: agendado = 1x por minuto; condicional = cooldown por config.
  private disparados = new Map<string, number>();
  // A última leitura BOA das lojas de cada empresa com agendado (rodada 3, KDS-R1-17): com a leitura dos fusos falhando
  // numa volta, vale esta; sem ela, o agendado espera (`alvosDoAgendado` com `undefined`).
  private ultimasLojas = new Map<string, Map<string, string> | null>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly events: EventEmitter2,
    private readonly auditoria: AuditoriaService,
  ) {}

  // Quem criou, editou, excluiu ou disparou um alerta fica na auditoria (e no histórico do KDS).
  private auditar(tenantId: string, ator: AtorKds | undefined, acao: string, alerta: any, detalhe: Record<string, unknown> = {}) {
    return this.auditoria.registrar({
      tenantId,
      unidadeId: alerta?.unidadeId ?? null,
      atorId: ator?.id ?? null,
      atorPerfil: ator?.perfil ?? null,
      tipo: 'config',
      acao,
      entidadeTipo: 'kds_alerta',
      entidadeId: alerta?.id ?? null,
      detalhe: { titulo: alerta?.titulo ?? null, ...detalhe },
    });
  }

  // ===== CRUD (presidente/C&O/gerente) =====
  async listar(tenantId: string) {
    return this.db
      .select()
      .from(kdsAlertaConfig)
      .where(eq(kdsAlertaConfig.tenantId, tenantId))
      .orderBy(kdsAlertaConfig.createdAt);
  }

  // A loja do alerta é desta empresa? O alerta vai para a sala da LOJA (auditoria do KDS, 11/11/2026): a loja de outra
  // empresa mandaria o texto para as telas dela (V86). Vazio = a empresa inteira.
  private async lojaDoAlerta(tenantId: string, unidadeId: unknown): Promise<string | null> {
    if (unidadeId === undefined || unidadeId === null || unidadeId === '') return null;
    const id = String(unidadeId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new BadRequestException('Escolha uma loja da lista.');
    const r: any = await this.db.execute(sql`select 1 from unidade where id = ${id} and tenant_id = ${tenantId}`);
    if (!(r.rows ?? r).length) throw new BadRequestException('Loja não encontrada nesta empresa.');
    return id;
  }

  /**
   * Os KDS que recebem o alerta (onda 2 da auditoria do KDS, A9; mig 409): nulo = todos os KDS da loja do alerta. A lista
   * vale só com KDS desta empresa e da loja do alerta (ou da rede, sem loja); lista vazia não vale — "nenhum KDS" seria um
   * alerta que não aparece em lugar nenhum.
   */
  private async kdsDoAlerta(tenantId: string, unidadeId: string | null, kdsIds: unknown): Promise<string[] | null> {
    if (kdsIds === undefined || kdsIds === null) return null;
    if (!Array.isArray(kdsIds)) throw new BadRequestException('Escolha os KDS da lista, ou "Todos os KDS".');
    if (!kdsIds.length) throw new BadRequestException('Marque ao menos um KDS, ou "Todos os KDS".');
    const ids = [...new Set(kdsIds.map((x) => String(x)))];
    if (ids.length > 50 || ids.some((id) => !UUID_RE.test(id))) throw new BadRequestException('Escolha os KDS da lista.');
    const r: any = await this.db.execute(sql`
      select id from equipamento
       where tenant_id = ${tenantId} and tipo = 'kds'
         and id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
         ${unidadeId ? sql`and (unidade_id is null or unidade_id = ${unidadeId}::uuid)` : sql``}`);
    if ((r.rows ?? r).length !== ids.length)
      throw new BadRequestException('Algum KDS da lista não é da loja deste alerta ou foi excluído. Abra a lista de novo.');
    return ids;
  }

  async criar(tenantId: string, criadoPor: string | null, dto: any, ator?: AtorKds) {
    this.valida(dto);
    const unidadeId = await this.lojaDoAlerta(tenantId, dto.unidadeId);
    const kdsIds = await this.kdsDoAlerta(tenantId, unidadeId, dto.kdsIds);
    const [row] = await this.db
      .insert(kdsAlertaConfig)
      .values({
        tenantId,
        unidadeId,
        titulo: String(dto.titulo).slice(0, 200),
        detalhe: dto.detalhe ? String(dto.detalhe).slice(0, 500) : null,
        prioridade: this.prio(dto.prioridade),
        tipo: dto.tipo === 'condicional' ? 'condicional' : 'agendado',
        horarios: Array.isArray(dto.horarios) ? dto.horarios : [],
        diasSemana: Array.isArray(dto.diasSemana) ? dto.diasSemana : [0, 1, 2, 3, 4, 5, 6],
        condicao: dto.condicao ?? null,
        duracaoSeg: Math.max(3, Math.min(3600, Number(dto.duracaoSeg) || 60)),
        kdsIds,
        // Fica no rodapé até o "Ciente" (A7) — liga/desliga explícito (V15).
        ateCiente: dto.ateCiente != null ? exigirBooleano(dto.ateCiente, 'ateCiente') : false,
        // Liga/desliga explícito (V15): "false" em texto não pode virar ligado.
        ativo: dto.ativo != null ? exigirBooleano(dto.ativo, 'ativo') : true,
        criadoPor,
      })
      .returning();
    await this.auditar(tenantId, ator, 'criou_alerta_kds', row, {
      tipo: row.tipo,
      prioridade: row.prioridade,
      ativo: row.ativo,
      kds: row.kdsIds ?? 'todos',
      ateCiente: row.ateCiente,
    });
    return row;
  }

  async atualizar(tenantId: string, id: string, dto: any, ator?: AtorKds) {
    // As MESMAS regras da criação sobre o alerta como ele fica (antes editar não validava: um condicional sem condição
    // virava "≥ 0" e disparava sempre — auditoria do KDS, 11/11/2026).
    const [atual] = await this.db
      .select()
      .from(kdsAlertaConfig)
      .where(and(eq(kdsAlertaConfig.id, id), eq(kdsAlertaConfig.tenantId, tenantId)));
    if (!atual) throw new BadRequestException('Alerta não encontrado.');
    const fica = (campo: string, valor: any) => (dto[campo] !== undefined ? dto[campo] : valor);
    // Só quando a edição mexe no que se valida: ligar/desligar um alerta antigo não é barrado por regra nova.
    if (['titulo', 'tipo', 'condicao', 'horarios'].some((k) => dto[k] !== undefined))
      this.valida({
        titulo: fica('titulo', atual.titulo),
        tipo: fica('tipo', atual.tipo),
        condicao: fica('condicao', atual.condicao),
        horarios: fica('horarios', atual.horarios),
      });
    const patch: any = { updatedAt: new Date() };
    if (dto.unidadeId !== undefined) patch.unidadeId = await this.lojaDoAlerta(tenantId, dto.unidadeId);
    // Os KDS valem para a loja como ela FICA: trocar a loja confere de novo os KDS que já estavam marcados (A9).
    if (dto.kdsIds !== undefined || dto.unidadeId !== undefined) {
      const loja = dto.unidadeId !== undefined ? patch.unidadeId : (atual.unidadeId ?? null);
      patch.kdsIds = await this.kdsDoAlerta(tenantId, loja, dto.kdsIds !== undefined ? dto.kdsIds : atual.kdsIds);
    }
    if (dto.ateCiente != null) patch.ateCiente = exigirBooleano(dto.ateCiente, 'ateCiente');
    if (dto.titulo != null) patch.titulo = String(dto.titulo).slice(0, 200);
    if (dto.detalhe !== undefined) patch.detalhe = dto.detalhe ? String(dto.detalhe).slice(0, 500) : null;
    if (dto.prioridade != null) patch.prioridade = this.prio(dto.prioridade);
    if (dto.tipo != null) patch.tipo = dto.tipo === 'condicional' ? 'condicional' : 'agendado';
    if (dto.horarios != null) patch.horarios = Array.isArray(dto.horarios) ? dto.horarios : [];
    if (dto.diasSemana != null) patch.diasSemana = Array.isArray(dto.diasSemana) ? dto.diasSemana : [];
    if (dto.condicao !== undefined) patch.condicao = dto.condicao ?? null;
    if (dto.duracaoSeg != null) patch.duracaoSeg = Math.max(3, Math.min(3600, Number(dto.duracaoSeg) || 60));
    if (dto.ativo != null) patch.ativo = exigirBooleano(dto.ativo, 'ativo');
    const [row] = await this.db
      .update(kdsAlertaConfig)
      .set(patch)
      .where(and(eq(kdsAlertaConfig.id, id), eq(kdsAlertaConfig.tenantId, tenantId)))
      .returning();
    if (!row) throw new BadRequestException('Alerta não encontrado.');
    // o que veio para mudar (sem o carimbo de data), para o registro dizer o que foi mexido
    const campos = Object.keys(patch).filter((k) => k !== 'updatedAt');
    await this.auditar(tenantId, ator, 'editou_alerta_kds', row, { campos, ativo: row.ativo });
    return row;
  }

  async remover(tenantId: string, id: string, ator?: AtorKds) {
    const [row] = await this.db
      .delete(kdsAlertaConfig)
      .where(and(eq(kdsAlertaConfig.id, id), eq(kdsAlertaConfig.tenantId, tenantId)))
      .returning();
    if (row) await this.auditar(tenantId, ator, 'excluiu_alerta_kds', row, { tipo: row.tipo });
    return { ok: true };
  }

  /**
   * "Testar" um alerta cadastrado (onda 2 da auditoria do KDS): dispara ESTE alerta agora, com a loja, os KDS e o "até o
   * Ciente" dele — o que a pessoa vai ver na hora de verdade. Devolve em quais KDS ele aparece (nulo = todos da loja).
   */
  async testar(tenantId: string, id: string, ator?: AtorKds) {
    if (!UUID_RE.test(String(id))) throw new BadRequestException('Alerta não encontrado.');
    const [c] = await this.db
      .select()
      .from(kdsAlertaConfig)
      .where(and(eq(kdsAlertaConfig.id, id), eq(kdsAlertaConfig.tenantId, tenantId)));
    if (!c) throw new BadRequestException('Alerta não encontrado.');
    // Feito no app pela nuvem, o teste chega também ao KDS do servidor da loja (A3; mig 412: a linha guardada desce).
    // O ensaio tem IDENTIDADE PRÓPRIA (`teste:<regra>`, rodada 4, KDS-R4-09): com a referência da regra, o teste que esperava o
    // Ciente era achado pelo `aindaNoAr` como se a regra já tivesse avisado — o primeiro pedido da loja não avisava.
    this.emitir(tenantId, c, '', c.unidadeId ?? null, { origem: ORIGEM_DO_TESTE, naLoja: true, ref: refDoTeste(c.id) });
    await this.auditar(tenantId, ator, 'disparou_alerta_kds', c, { teste: true, kds: c.kdsIds ?? 'todos' });
    return { ok: true, kds: Array.isArray(c.kdsIds) && c.kdsIds.length ? c.kdsIds : null };
  }

  // Dispara um alerta AGORA (teste / disparo manual pela tela do KDS).
  async dispararManual(tenantId: string, dto: any, ator?: AtorKds) {
    const alerta = {
      titulo: String(dto?.titulo ?? 'Alerta').slice(0, 200),
      detalhe: dto?.detalhe ? String(dto.detalhe).slice(0, 500) : '',
      prioridade: this.prio(dto?.prioridade),
      duracaoSeg: Math.max(3, Math.min(3600, Number(dto?.duracaoSeg) || 60)),
    };
    this.emitir(tenantId, alerta, '', null, { origem: 'Alertas da loja · manual', naLoja: true });
    // O alerta aparece na tela de todos os KDS da empresa: quem mandou fica registrado.
    await this.auditar(tenantId, ator, 'disparou_alerta_kds', alerta, { prioridade: alerta.prioridade, duracaoSeg: alerta.duracaoSeg });
    return { ok: true };
  }

  // ===== Scheduler =====
  // Uma volta por vez: com muitas empresas a volta pode passar de 20 s, e duas voltas juntas disputavam o banco.
  private rodando = false;

  // ONDE RODA: nos DOIS lados (ERR-075) — o agendado e o condicional valem para as telas de CADA lado ("cada um mostra o seu").
  @Interval(20000)
  async tick() {
    if (this.rodando) return;
    this.rodando = true;
    try {
      await this.umaVolta();
    } finally {
      this.rodando = false;
    }
  }

  /** O relógio do agendador (o teste fixa o instante). */
  protected agora(): Date {
    return new Date();
  }

  private async umaVolta() {
    let configs: any[];
    try {
      configs = await this.db.select().from(kdsAlertaConfig).where(eq(kdsAlertaConfig.ativo, true));
    } catch (e: any) {
      this.logger.warn(`tick: ${e?.message ?? e}`);
      return;
    }
    if (!configs.length) return;
    const agora = this.agora();
    // KDS-R1-17: o fuso de cada loja das empresas com agendado (numa consulta só). Sem conseguir ler, vale a ÚLTIMA leitura
    // boa; sem ela, o agendado espera a próxima volta (rodada 3 — antes valia o padrão, São Paulo, para a loja de Manaus).
    const comAgendado = [...new Set(configs.filter((c) => c.tipo === 'agendado').map((c) => c.tenantId as string))];
    if (comAgendado.length) {
      try {
        const fusos = await this.fusosDasLojas(comAgendado);
        for (const t of comAgendado) this.ultimasLojas.set(t, fusos.has(t) ? fusos.get(t)! : null);
      } catch (e: any) {
        this.logger.warn(`tick (fuso das lojas): os agendados usam a última leitura boa (ou esperam a próxima volta) — ${e?.message ?? e}`);
      }
    }
    // A contagem de TODAS as empresas com condicional numa consulta só, por loja (antes: uma consulta por empresa, em
    // série, a cada 20 s — auditoria do KDS, 11/11/2026).
    const comCondicional = [...new Set(configs.filter((c) => c.tipo === 'condicional').map((c) => c.tenantId as string))];
    let contagem = new Map<string, Map<string, ContagemDaLoja>>();
    // KDS-R1-16: a contagem que FALHA não é zero (V37) — sem ela, os condicionais não rodam nesta volta (antes a loja do
    // alerta caía em "zero pedidos" e "Conferir bancada (0)" tocava com a leitura quebrada).
    let contou = true;
    if (comCondicional.length) {
      try {
        contagem = await this.contarPedidos(comCondicional);
      } catch (e: any) {
        contou = false;
        this.logger.warn(`tick (contagem): os condicionais esperam a próxima volta — ${e?.message ?? e}`);
      }
    }
    for (const c of configs) {
      try {
        if (c.tipo === 'agendado') {
          const lojas = this.ultimasLojas.has(c.tenantId) ? this.ultimasLojas.get(c.tenantId) : undefined;
          for (const alvo of alvosDoAgendado(c, lojas)) {
            const { hhmm, dia, ymd } = horaNoFuso(agora, alvo.fuso);
            this.tickAgendado(c, hhmm, dia, ymd, alvo.unidadeId);
          }
        } else if (contou) await this.tickCondicional(c, contagem.get(c.tenantId) ?? new Map());
      } catch (e: any) {
        this.logger.warn(`alerta ${c.id}: ${e?.message ?? e}`);
      }
    }
    this.limparDedup();
  }

  /**
   * O fuso cadastrado de cada loja viva das empresas pedidas (`unidade.timezone`; KDS-R1-17), só as com o módulo KDS ligado
   * (rodada 3, KDS-R3-06). A empresa com loja viva entra no mapa mesmo com todas desligadas (mapa vazio); a sem loja, não.
   */
  async fusosDasLojas(tenantIds: string[]): Promise<Map<string, Map<string, string>>> {
    const r: any = await this.db.execute(sql`
      select u.tenant_id, u.id, u.timezone, ${kdsLigadoNaLoja('u')} as kds from unidade u
       where u.deleted_at is null and u.tenant_id in (${sql.join(tenantIds.map((t) => sql`${t}::uuid`), sql`, `)})`);
    const mapa = new Map<string, Map<string, string>>();
    for (const row of (r?.rows ?? r) as any[]) {
      const t = String(row.tenant_id);
      if (!mapa.has(t)) mapa.set(t, new Map());
      if (row.kds === true) mapa.get(t)!.set(String(row.id), String(row.timezone || FUSO_PADRAO));
    }
    return mapa;
  }

  private tickAgendado(c: any, hhmm: string, dia: number, ymd: string, unidadeId: string | null = c.unidadeId ?? null) {
    const horarios: string[] = Array.isArray(c.horarios) ? c.horarios : [];
    const dias: number[] = Array.isArray(c.diasSemana) ? c.diasSemana : [0, 1, 2, 3, 4, 5, 6];
    if (!horarios.includes(hhmm) || !dias.includes(dia)) return;
    const chave = `ag|${c.id}|${unidadeId ?? '-'}|${ymd}|${hhmm}`; // 1x por minuto (por loja, quando a rede toca loja a loja)
    if (this.disparados.has(chave)) return;
    this.disparados.set(chave, Date.now());
    // KDS-R1-27: o aviso do minuto tem id pela chave (regra, loja, dia, minuto e o LADO — cada lado mostra o seu, e a
    // linha da nuvem que desce não pode calar a da loja): o agendador reiniciado no mesmo minuto não repete nas telas.
    const lado = ehServidorLocal() ? 'loja' : 'nuvem';
    const id = uuidDeChave('kds-agendado:', `${lado}|${c.id}|${unidadeId ?? '-'}|${ymd}|${hhmm}`);
    // Alerta de uma loja vai só para as telas dela; sem loja, para a empresa inteira.
    this.emitir(c.tenantId, c, '', unidadeId, { origem: 'Alertas da loja · agendado', id, soNovo: true });
  }

  // O condicional olha CADA LOJA (auditoria do KDS, 11/11/2026): antes somava os pedidos da empresa inteira, sem janela de
  // tempo — com as retiradas que ficaram "pronto" para sempre (ERR-438) e as encomendas de outros dias, "pedidos
  // aguardando ≥ N" disparava o tempo todo, e o alerta ia para todas as lojas. O alerta de uma loja olha só ela; o da
  // empresa olha cada loja e avisa a loja que passou do limite (com o número dela).
  private async tickCondicional(c: any, porLoja: Map<string, ContagemDaLoja>) {
    const cond = c.condicao ?? {};
    const fonte = String(cond.fonte ?? 'pedidos_total');
    if (fonte === 'externo') return; // disparo externo vem por webhook (dispararManual)
    const lojas = c.unidadeId ? [c.unidadeId as string] : [...porLoja.keys()];
    for (const loja of lojas) {
      // A contagem traz TODA loja viva da empresa com o KDS ligado (com zero); a que não veio não foi contada (apagada,
      // arquivada ou com o KDS desligado — KDS-R3-06): não é "zero pedidos".
      const cont = porLoja.get(loja);
      if (!cont) continue;
      const valor = fonte === 'pedidos_balcao' ? cont.balcao : fonte === 'pedidos_delivery' ? cont.delivery : cont.total;
      if (!passaDoLimite(valor, cond)) continue;
      const chave = `cond|${c.id}|${loja}`;
      const ultimo = this.disparados.get(chave) ?? 0;
      // Cooldown = duração + 60s (não repete o alerta enquanto ainda está no ar).
      const cooldown = (Number(c.duracaoSeg) || 60) * 1000 + 60000;
      if (Date.now() - ultimo <= cooldown) continue;
      // O "ainda no ar" que SOBREVIVE ao reinício (rodada 3, KDS-R1-27): a memória acima some num deploy ou no reinício do
      // servidor da loja, e o condicional de 90 s que pede "Ciente" criava OUTRA linha logo depois — duas pendentes de
      // Ciente. O que este lado já mostrou desta regra para esta loja dentro do intervalo, ou que ainda espera o PRIMEIRO
      // Ciente, segura o novo.
      const lido = await this.aindaNoAr(c, loja, cooldown);
      if (lido.noAr !== null) {
        this.disparados.set(chave, lido.noAr);
        continue;
      }
      this.disparados.set(chave, Date.now());
      // KDS-R1-27 (rodada 4): o id sai do estado lido — dois agendadores que leram antes da 1ª gravação gravam a MESMA linha, e
      // só o que gravou mostra (antes: dois ids, duas linhas esperando o Ciente).
      const lado = ehServidorLocal() ? 'loja' : 'nuvem';
      const id = idDoCondicional(lado, String(c.id), loja, lido.ultimo);
      this.emitir(c.tenantId, c, ` (${valor})`, loja, { origem: 'Alertas da loja · condicional', id, soNovo: true });
    }
  }

  /**
   * O aviso desta regra para esta loja que ainda está no ar NESTE lado (guardado na `alerta_kds`, mig 412): o que nasceu dentro
   * do intervalo (devolve quando nasceu) ou o que fica até o "Ciente" e ainda não o teve (devolve agora — confere de novo
   * depois de um intervalo). Sem nada no ar, `noAr: null`. Falha ao ler = no ar (não duplica; tenta de novo no próximo
   * intervalo). `ultimo` = o aviso mais novo desta regra nesta loja e neste lado (qualquer idade): a chave da próxima emissão.
   * Só os avisos AUTOMÁTICOS da regra contam (rodada 4, KDS-R4-09): o ensaio ("Testar") tem a referência dele, e o gravado
   * antes disso com a referência da regra se reconhece pela origem.
   */
  private async aindaNoAr(c: any, loja: string, cooldownMs: number): Promise<{ noAr: number | null; ultimo: string | null }> {
    try {
      const lado = ehServidorLocal() ? 'loja' : 'nuvem';
      const daRegra = sql`tenant_id = ${c.tenantId}::uuid and lado = ${lado} and ref = ${refDaRegra(String(c.id))}
           and unidade_id is not distinct from ${loja}::uuid and origem is distinct from ${ORIGEM_DO_TESTE}`;
      const r: any = await this.db.execute(sql`
        select max(case when criado_em > now() - make_interval(secs => ${Math.ceil(cooldownMs / 1000)}) then criado_em end) as recente,
               bool_or(fica and ciente_em is null) as espera_ciente,
               (select u.id from alerta_kds u where ${daRegra} order by u.criado_em desc, u.id desc limit 1) as ultimo
          from alerta_kds
         where ${daRegra}
           and criado_em > now() - interval '12 hours'`);
      const x = (r?.rows ?? r)[0];
      const ultimo = x?.ultimo ? String(x.ultimo) : null;
      if (x?.recente) return { noAr: new Date(x.recente).getTime(), ultimo };
      if (x?.espera_ciente === true) return { noAr: Date.now(), ultimo };
      return { noAr: null, ultimo };
    } catch (e: any) {
      this.logger.warn(`alerta ${c.id}: não li se o aviso ainda está no ar (espera o próximo intervalo) — ${e?.message ?? e}`);
      return { noAr: Date.now(), ultimo: null };
    }
  }

  // Os pedidos EM ANDAMENTO (confirmado/pronto) de cada loja das empresas pedidas, numa consulta só: só os das últimas
  // 12 horas (a mesma janela da fila do KDS) e sem a encomenda de daqui a mais de 1 hora. Toda loja VIVA da empresa com o
  // KDS ligado entra (com zero), para "menos de N pedidos" também valer na loja vazia — a arquivada e a com o KDS desligado
  // ficam de fora (rodada 3, KDS-R3-06: "menos de N" tocava, com o id dela, para a filial arquivada).
  async contarPedidos(tenantIds: string[]): Promise<Map<string, Map<string, ContagemDaLoja>>> {
    const r: any = await this.db.execute(sql`
      select u.tenant_id, u.id as unidade_id,
             count(pe.id) filter (where pe.tipo = 'retirada') as balcao,
             count(pe.id) filter (where pe.tipo = 'entrega') as delivery,
             count(pe.id) as total
        from unidade u
        left join pedido_externo pe
          on pe.tenant_id = u.tenant_id and pe.unidade_id = u.id
         and pe.deleted_at is null -- o pedido excluído (contrato do sync) não conta, nem com o estado em andamento (rodada 5)
         and pe.status in ('confirmado', 'pronto')
         and pe.criado_em > now() - interval '12 hours'
         and (pe.agendamento is null or pe.agendamento <= now() + interval '1 hour')
       where u.tenant_id in (${sql.join(tenantIds.map((t) => sql`${t}::uuid`), sql`, `)})
         and u.deleted_at is null and ${kdsLigadoNaLoja('u')}
       group by u.tenant_id, u.id`);
    const mapa = new Map<string, Map<string, ContagemDaLoja>>();
    for (const row of (r?.rows ?? r) as any[]) {
      const t = String(row.tenant_id);
      if (!mapa.has(t)) mapa.set(t, new Map());
      mapa.get(t)!.set(String(row.unidade_id), {
        balcao: Number(row.balcao) || 0,
        delivery: Number(row.delivery) || 0,
        total: Number(row.total) || 0,
      });
    }
    return mapa;
  }

  // `origem`: como o histórico mostra (mig 412). `naLoja`: o aviso feito na NUVEM também vai ao KDS do servidor da loja (o
  // teste e o disparo manual pelo app); o agendado e o condicional rodam nos dois lados — cada um mostra o seu.
  private emitir(
    tenantId: string,
    c: any,
    sufixo = '',
    unidadeId: string | null = null,
    extra: { origem?: string; naLoja?: boolean; id?: string; soNovo?: boolean; ref?: string } = {},
  ) {
    this.events.emit('kds.alerta.sistema', {
      ...(extra.origem ? { origem: extra.origem } : {}),
      ...(extra.naLoja ? { naLoja: true } : {}),
      ...(extra.id ? { id: extra.id } : {}),
      ...(extra.soNovo ? { soNovo: true } : {}),
      ...(extra.ref ? { ref: extra.ref } : c?.id ? { ref: refDaRegra(String(c.id)) } : {}),
      tenantId,
      ...(unidadeId ? { unidadeId } : {}),
      titulo: String(c.titulo ?? 'Alerta') + sufixo,
      detalhe: c.detalhe ?? '',
      prioridade: this.prio(c.prioridade),
      duracaoSeg: Math.max(3, Math.min(3600, Number(c.duracaoSeg) || 60)),
      tipo: 'loja', // os cadastrados em Configurações › Alertas do KDS (mig 408)
      // Para quais KDS (nulo = todos da loja) e se fica até o "Ciente" (mig 409; A9 e A7). A tela filtra pelo KDS dela.
      kds: Array.isArray(c.kdsIds) && c.kdsIds.length ? c.kdsIds : null,
      fica: c.ateCiente === true,
    });
  }

  // ===== helpers =====
  private prio(p: any): string {
    return ['danger', 'alta', 'info', 'ok'].includes(p) ? p : 'alta';
  }

  private valida(dto: any) {
    if (!dto?.titulo || !String(dto.titulo).trim()) throw new BadRequestException('Título obrigatório.');
    if (dto.tipo === 'condicional' && !dto.condicao?.fonte)
      throw new BadRequestException('Alerta condicional exige uma condição (fonte/limiar).');
    // Limite vazio virava 0 e "≥ 0" disparava sempre (auditoria do KDS, 11/11/2026).
    if (dto.tipo === 'condicional' && dto.condicao?.fonte !== 'externo') {
      const limiar = dto.condicao?.limiar;
      if (limiar === undefined || limiar === null || limiar === '' || !Number.isFinite(Number(limiar)))
        throw new BadRequestException('Informe o limite do alerta condicional (um número).');
    }
    if ((dto.tipo ?? 'agendado') === 'agendado' && !(Array.isArray(dto.horarios) && dto.horarios.length))
      throw new BadRequestException('Alerta agendado exige ao menos um horário.');
  }

  // Remove chaves de dedup antigas (>2h) pra não crescer sem limite.
  private limparDedup() {
    const corte = Date.now() - 2 * 3600 * 1000;
    for (const [k, t] of this.disparados) if (t < corte) this.disparados.delete(k);
  }
}
