import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehServidorLocal } from '../../common/modo';
import { exigirBooleano } from '../../common/exigir';
import { LIMITE_DE_FOTOS_POR_DIA, leituraLiberadaNaDistribuicao } from '../../common/foto-do-cliente';
import { AJUSTE_DA_EQUIPE_PADRAO, type AjusteDaEquipe, ajusteDaLinha, inicioDoCasoSql, lerAjusteDaEquipe, recadoAtivoSql } from './horario-da-equipe';
import { type PerfisDoAtendente, perfisDaEmpresa, salvarPerfisDoAtendente } from '../cardapio/perfis-do-atendente';
import { type AssuntosDoAtendente, assuntosDaEmpresa, paraOResponsavelSql, salvarAssuntosDoAtendente } from '../cardapio/assuntos-do-atendente';
import { ajustesGravadosDaLoja, avisoDevido, casoDaLinha, nivelAgora, nivelDoEscalado } from '../../common/triagem';
import { FORA_DO_ASSUNTO_PADRAO, limiteGravado } from '../atendente/fora-do-assunto';
import { type LimiteDeCancelamentos, limiteDeCancelamentos } from '../cardapio/limite-de-cancelamentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** "Avisar o gerente se ninguém pegar o caso em": as opções do protótipo (2, 3, 5, 10 min) e 0 = não avisa. */
export const MINUTOS_DO_AVISO = [0, 2, 3, 5, 10] as const;
/**
 * O padrão (protótipo da central, grupo "Fila e avisos"): 3 min; a posição na fila, dita (como o robô já fazia); o tempo
 * médio para resolver um caso VAZIO (mig 469 — o robô não fala de tempo, como sempre foi).
 */
export const AJUSTE_DA_FILA_PADRAO = { avisarGerenteMin: 3, dizerPosicao: true, tempoMedioMin: null as number | null };
/**
 * Quantos casos da fila a rotina do aviso OLHA por volta (todas as lojas; os que sobram ficam para a volta seguinte, um minuto
 * depois). Desde a triagem a decisão é pelo nível de agora, calculado em TS com os ajustes de cada loja: a seleção traz os casos
 * na fila das últimas 12 h que ainda podem subir de aviso — o limite folgado cobre a fila de todas as lojas juntas.
 */
export const ESCALAR_POR_VOLTA = 2000;
/** O caso que espera há mais que isto (desde que entrou na fila) não gera aviso novo — o de ontem não toca hoje. */
export const JANELA_DO_AVISO_H = 12;
/** "Tempo médio para resolver um caso" (mig 469): de 1 a 240 minutos — o mesmo `check` do banco. */
export const TEMPO_MEDIO_MIN = 1;
export const TEMPO_MEDIO_MAX = 240;
/** O tempo medido que a tela mostra ao lado do ajuste: os casos resolvidos nestes últimos dias. */
export const DIAS_DO_TEMPO_MEDIDO = 30;

export type AjusteDaFila = { avisarGerenteMin: number; dizerPosicao: boolean; tempoMedioMin: number | null };

/** O que a fila mostra de tempo, medido nos casos resolvidos pelo Regem (sem casos, `casos` = 0 e os tempos nulos). */
export type TempoMedido = { dias: number; casos: number; medianaMin: number | null; p80Min: number | null };

/**
 * O tempo que o robô diz ao cliente (mig 469; protótipo "Tempo da fila"): a posição × o tempo médio que a loja definiu,
 * arredondado em faixas — "até 10 minutos", "cerca de 15/20/30/40 minutos", "mais de 40 minutos". É a média da loja, não
 * uma promessa: sem posição (já tem alguém com o caso, fora do horário) ou sem o tempo definido, nada (o robô não fala de
 * tempo). Pura — o teste do atendente simula com a mesma regra.
 */
export function tempoEstimadoDaFila(posicao: number | null | undefined, tempoMedioMin: number | null | undefined): string | null {
  if (typeof posicao !== 'number' || !Number.isInteger(posicao) || posicao < 1) return null;
  if (typeof tempoMedioMin !== 'number' || !Number.isInteger(tempoMedioMin) || tempoMedioMin < TEMPO_MEDIO_MIN) return null;
  const minutos = posicao * tempoMedioMin;
  if (minutos <= 10) return 'até 10 minutos';
  for (const faixa of [15, 20, 30, 40]) if (minutos <= faixa) return `cerca de ${faixa} minutos`;
  return 'mais de 40 minutos';
}

/**
 * O que a tela mandou para "Fila e avisos", conferido (V16: ausente fica de fora; V15: liga/desliga só com booleano).
 * Pura — a rota confere ANTES de gravar qualquer grupo, para não gravar a 99 e recusar a fila no mesmo salvar.
 * `tempoMedioMin` (mig 469): inteiro de 1 a 240, ou `null`/vazio para apagar (o robô volta a não falar de tempo).
 */
export function lerAjusteDaFila(dto: unknown): Partial<AjusteDaFila> {
  const d = (dto ?? {}) as { avisarGerenteMin?: unknown; dizerPosicao?: unknown; tempoMedioMin?: unknown };
  const parcial: Partial<AjusteDaFila> = {};
  if (d.avisarGerenteMin !== undefined) {
    const minutos = typeof d.avisarGerenteMin === 'number' ? d.avisarGerenteMin : NaN;
    if (!(MINUTOS_DO_AVISO as readonly number[]).includes(minutos))
      throw new BadRequestException('Avisar o gerente: escolha 2, 3, 5 ou 10 minutos, ou "Não avisar".');
    parcial.avisarGerenteMin = minutos;
  }
  if (d.dizerPosicao !== undefined) parcial.dizerPosicao = exigirBooleano(d.dizerPosicao, 'dizerPosicao');
  if (d.tempoMedioMin !== undefined) {
    if (d.tempoMedioMin === null || d.tempoMedioMin === '') parcial.tempoMedioMin = null;
    else {
      const minutos = typeof d.tempoMedioMin === 'number' ? d.tempoMedioMin : NaN;
      if (!Number.isInteger(minutos) || minutos < TEMPO_MEDIO_MIN || minutos > TEMPO_MEDIO_MAX)
        throw new BadRequestException(`Tempo médio para resolver um caso: de ${TEMPO_MEDIO_MIN} a ${TEMPO_MEDIO_MAX} minutos, ou vazio.`);
      parcial.tempoMedioMin = minutos;
    }
  }
  return parcial;
}

// FILA E AVISOS (Onda 2 da central de atendimento, mig 353; protótipo, grupo "Fila e avisos" dos ajustes):
//  • AVISO AO GERENTE — o caso que espera uma pessoa (sem ninguém com ele, sem esperar o cliente e sem prazo de
//    plataforma) e passou do tempo do ajuste ganha a marca `detalhe.escalado` ({ em, minutos }). O app de quem é gerente
//    ou presidente toca por ela; a tela mostra. UMA vez por caso, set-based (V39), na nuvem (o robô e o app falam com
//    ela). A gravação é condicional ("ainda sem a marca"): duas réplicas da API ao mesmo tempo marcam uma vez só.
//  • DIZER A POSIÇÃO — desligado, o robô não recebe o lugar do cliente na fila (e não o diz).
//  Os dois ajustes moram na `robo_config` da empresa; sem linha, valem os padrões.
@Injectable()
export class FilaEAvisosService {
  private readonly logger = new Logger('FilaEAvisos');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly events: EventEmitter2,
    // Quem mudou o ajuste fica na auditoria. Opcional: os testes montam o serviço sem ela.
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  @Interval(60_000)
  async tick() {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.escalar();
    } catch (e: any) {
      this.logger.warn(`aviso ao gerente: ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }

  /**
   * O AVISO AO GERENTE POR NÍVEL (a TRIAGEM, T1b-2 — mig 538; decisão tomada pela recomendada em 01/12/2026: o aviso por nível
   * SUBSTITUI o "Avisar o gerente se ninguém pegar em N min"). Marca o caso na fila cujo nível de AGORA pede o aviso pelos
   * ajustes da triagem da loja — "na hora" ao chegar no nível, "se passar do alvo" quando o alvo vence sem ninguém pegar
   * (`avisoDevido`) —, uma vez por nível: a marca `escalado` = { em, minutos (a espera), nivel }. Ela é o que a tela, o app de
   * atendimento e o "Gerente no WhatsApp" (o aviso daquele nível) leem. A loja que DESLIGOU o aviso de antes ("0 = não avisa")
   * e ainda não salvou os ajustes da triagem continua sem aviso. Devolve quantos marcou nesta volta.
   * `soEmpresas`: só para o teste — a rotina passa por todas, e no CI as specs dividem o banco. As condições do caso estão
   * DENTRO da seleção (V84: o limite só pega quem está na fila, nas últimas 12 h, e ainda pode subir de aviso) e DE NOVO na
   * gravação (alguém pode ter pegado entre a seleção e a gravação; a outra réplica não marca o mesmo nível — a gravação só
   * vale se o nível da marca é menos urgente que o novo).
   * HORÁRIO DA EQUIPE (mig 379): o RECADO que ainda espera a equipe não é marcado (fora do horário ninguém é avisado — TR-7);
   * depois do `ate`, a espera conta DALI. ASSUNTOS QUE NÃO SÃO PEDIDO (mig 381): o recado para o responsável nunca é marcado.
   * O nível de agora é a MESMA conta da fila (`nivelAgora` — calculado na leitura; a linha não é regravada a cada minuto).
   */
  async escalar(soEmpresas?: string[], limite: number = ESCALAR_POR_VOLTA): Promise<number> {
    const empresas = soEmpresas?.length ? sql`and c2.tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    const nivelDaMarca = (x: string) =>
      sql.raw(`coalesce(case when (${x}.detalhe -> 'escalado' ->> 'nivel') ~ '^[1-5]$' then (${x}.detalhe -> 'escalado' ->> 'nivel')::int end, 9)`);
    const r: any = await this.db.execute(sql`
      with triagem as (
        select distinct on (d.tenant_id) d.tenant_id, d.triagem
          from delivery_config d
         where d.unidade_id is null and jsonb_typeof(d.triagem) = 'object'
         order by d.tenant_id, d.updated_at desc, d.id)
      select c2.id, c2.tenant_id as "tenantId", c2.unidade_id as "unidadeId", c2.nivel, c2.tipo, c2.prioridade, c2.sinais,
             c2.nivel_desde as "nivelDesde", c2.criado_em as "criadoEm", c2.prazo_em as "prazoEm", c2.pego_em as "pegoEm",
             c2.aguardando_desde as "aguardandoDesde", c2.responsavel_id as "responsavelId", c2.nivel_manual as "nivelManual",
             c2.detalhe, t.triagem
        from atendimento_chamado c2
        left join robo_config rc on rc.tenant_id = c2.tenant_id
        left join triagem t on t.tenant_id = c2.tenant_id
       where c2.status = 'aberto' and c2.responsavel_id is null and c2.aguardando_desde is null and c2.prazo_em is null
         and ${inicioDoCasoSql('c2')} > now() - make_interval(hours => ${JANELA_DO_AVISO_H})
         and not ${recadoAtivoSql('c2')} and not ${paraOResponsavelSql('c2')}
         and ${nivelDaMarca('c2')} > 1
         and not (coalesce(rc.avisar_gerente_min, ${AJUSTE_DA_FILA_PADRAO.avisarGerenteMin}) = 0 and t.triagem is null)
         ${empresas}
       order by c2.criado_em
       limit ${limite}`);
    const agora = new Date();
    const marcar: { id: string; nivel: number; minutos: number }[] = [];
    for (const c of (r.rows ?? r) as any[]) {
      const a = ajustesGravadosDaLoja(c.triagem ?? null, c.unidadeId ?? null);
      const caso = casoDaLinha(c);
      const nivel = avisoDevido(nivelAgora(caso, agora, a), a, agora, nivelDoEscalado(c.detalhe));
      if (nivel == null) continue;
      const recado = caso.recadoAte ? new Date(caso.recadoAte).getTime() : NaN;
      const inicio = Math.max(new Date(caso.criadoEm).getTime(), Number.isFinite(recado) ? recado : 0);
      marcar.push({ id: String(c.id), nivel, minutos: Math.max(0, Math.floor((agora.getTime() - inicio) / 60_000)) });
    }
    if (!marcar.length) return 0;
    const g: any = await this.db.execute(sql`
      update atendimento_chamado c
         set detalhe = coalesce(c.detalhe, '{}'::jsonb)
                       || jsonb_build_object('escalado', jsonb_build_object('em', now(), 'minutos', v.minutos, 'nivel', v.nivel))
        from unnest(string_to_array(${marcar.map((m) => m.id).join(',')}, ',')::uuid[],
                    string_to_array(${marcar.map((m) => m.nivel).join(',')}, ',')::int[],
                    string_to_array(${marcar.map((m) => m.minutos).join(',')}, ',')::int[]) as v(id, nivel, minutos)
       where c.id = v.id and c.status = 'aberto' and c.responsavel_id is null and c.aguardando_desde is null
         and ${nivelDaMarca('c')} > v.nivel
         and not ${recadoAtivoSql('c')} and not ${paraOResponsavelSql('c')}
      returning c.tenant_id as "tenantId", c.id`);
    const linhas = (g.rows ?? g) as Array<{ tenantId: string; id: string }>;
    for (const l of linhas) this.events.emit('atendimento.mudou', { tenantId: l.tenantId, id: l.id, motivo: 'escalou' });
    return linhas.length;
  }

  /**
   * Os ajustes "Fila e avisos" da empresa (sem linha, os padrões). O tempo médio (mig 469) é lido pelo `to_jsonb` da
   * linha: num banco sem a 469, vazio — os outros dois ajustes não caem por causa dele.
   */
  async ajustes(tenantId: string): Promise<AjusteDaFila> {
    const r: any = await this.db.execute(sql`
      select rc.avisar_gerente_min as "avisarGerenteMin", rc.dizer_posicao as "dizerPosicao",
             (to_jsonb(rc) ->> 'tempo_medio_min')::int as "tempoMedioMin"
        from robo_config rc where rc.tenant_id = ${tenantId}::uuid`);
    const row = (r.rows ?? r)[0];
    return {
      avisarGerenteMin: row?.avisarGerenteMin ?? AJUSTE_DA_FILA_PADRAO.avisarGerenteMin,
      dizerPosicao: row?.dizerPosicao ?? AJUSTE_DA_FILA_PADRAO.dizerPosicao,
      tempoMedioMin: typeof row?.tempoMedioMin === 'number' ? row.tempoMedioMin : AJUSTE_DA_FILA_PADRAO.tempoMedioMin,
    };
  }

  /**
   * O tempo MEDIDO que a tela mostra ao lado do "Tempo médio para resolver um caso" (D10 do plano): dos casos da empresa
   * criados nos últimos 30 dias e já resolvidos, a mediana e o 80º percentil de criado → resolvido, em minutos. Fora o
   * recado para o responsável (não passa pela fila da equipe — mig 381). Só leitura; a tela compara, nada muda sozinho.
   */
  async tempoMedido(tenantId: string): Promise<TempoMedido> {
    const r: any = await this.db.execute(sql`
      select count(*)::int as casos,
             round((percentile_cont(0.5) within group (order by extract(epoch from (c.resolvido_em - c.criado_em)) / 60))::numeric)::int as "medianaMin",
             round((percentile_cont(0.8) within group (order by extract(epoch from (c.resolvido_em - c.criado_em)) / 60))::numeric)::int as "p80Min"
        from atendimento_chamado c
       where c.tenant_id = ${tenantId}::uuid
         and c.criado_em > now() - make_interval(days => ${DIAS_DO_TEMPO_MEDIDO})
         and c.resolvido_em is not null and c.resolvido_em >= c.criado_em
         and not ${paraOResponsavelSql('c')}`);
    const l = (r.rows ?? r)[0] ?? {};
    const casos = Number(l.casos) || 0;
    return {
      dias: DIAS_DO_TEMPO_MEDIDO,
      casos,
      medianaMin: casos ? Number(l.medianaMin) : null,
      p80Min: casos ? Number(l.p80Min) : null,
    };
  }

  /**
   * Salva o que veio (V16: ausente mantém; V15: liga/desliga só com booleano). Grava SÓ as próprias colunas da
   * `robo_config` — o ajuste do robô (pausa, avisos) é de outro escritor (V82). Cada mudança fica na auditoria.
   * O tempo médio (mig 469) vai numa gravação só dele, e só quando mudou: os outros dois nunca regravam a coluna.
   */
  async salvar(user: AuthUser, dto: unknown): Promise<AjusteDaFila> {
    const parcial = lerAjusteDaFila(dto);
    const antes = await this.ajustes(user.tenantId);
    if (!Object.keys(parcial).length) return antes;
    const depois: AjusteDaFila = { ...antes, ...parcial };
    await this.db.execute(sql`
      insert into robo_config (tenant_id, avisar_gerente_min, dizer_posicao, atualizado_por)
      values (${user.tenantId}::uuid, ${depois.avisarGerenteMin}, ${depois.dizerPosicao}, ${user.colaboradorId}::uuid)
      on conflict (tenant_id) do update
         set avisar_gerente_min = excluded.avisar_gerente_min, dizer_posicao = excluded.dizer_posicao,
             atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
    if (antes.tempoMedioMin !== depois.tempoMedioMin)
      await this.db.execute(sql`
        update robo_config set tempo_medio_min = ${depois.tempoMedioMin}::smallint, atualizado_por = ${user.colaboradorId}::uuid,
               atualizado_em = now()
         where tenant_id = ${user.tenantId}::uuid`);
    const registrar = (acao: string, detalhe: Record<string, unknown>) =>
      this.auditoria?.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'config',
        acao,
        entidadeTipo: 'robo_config',
        entidadeId: user.tenantId,
        detalhe,
      });
    if (antes.avisarGerenteMin !== depois.avisarGerenteMin)
      await registrar('aviso_ao_gerente_alterado', { de: antes.avisarGerenteMin, para: depois.avisarGerenteMin });
    if (antes.dizerPosicao !== depois.dizerPosicao) await registrar(depois.dizerPosicao ? 'dizer_posicao_ligado' : 'dizer_posicao_desligado', {});
    if (antes.tempoMedioMin !== depois.tempoMedioMin)
      await registrar('tempo_medio_da_fila_alterado', { de: antes.tempoMedioMin, para: depois.tempoMedioMin });
    return this.ajustes(user.tenantId);
  }

  /**
   * "Horário da equipe" (mig 379; protótipo versão 10): a equipe atende sempre ou no horário da loja, a folga antes de
   * abrir e depois de fechar, e o que o robô diz fora do horário. Da empresa; sem linha, os padrões (nasce em "Sempre").
   * Num banco sem a 379 (ou sem a `robo_config`), os padrões: o resto dos ajustes não cai por causa deste grupo.
   */
  async ajusteDaEquipe(tenantId: string): Promise<AjusteDaEquipe> {
    try {
      const r: any = await this.db.execute(sql`
        select equipe_atende as atende, equipe_antes_min as "antesMin", equipe_depois_min as "depoisMin",
               equipe_fora_texto as "textoFora"
          from robo_config where tenant_id = ${tenantId}::uuid`);
      return ajusteDaLinha((r.rows ?? r)[0]);
    } catch (e: any) {
      if (e?.code === '42703' || e?.code === '42P01') return { ...AJUSTE_DA_EQUIPE_PADRAO }; // banco sem a 379
      throw e;
    }
  }

  /**
   * Salva o que veio de "Horário da equipe" (V16: ausente mantém; cada escolha só entre as opções; texto vazio = o
   * padrão). Grava SÓ as colunas que vieram — as outras da `robo_config` têm outros donos, e dois salvamentos ao mesmo
   * tempo não desfazem um ao outro (V82). Cada mudança fica na auditoria.
   */
  async salvarEquipe(user: AuthUser, dto: unknown): Promise<AjusteDaEquipe> {
    const parcial = lerAjusteDaEquipe(dto);
    const antes = await this.ajusteDaEquipe(user.tenantId);
    const mudou = (Object.keys(parcial) as Array<keyof AjusteDaEquipe>).filter((k) => parcial[k] !== antes[k]);
    if (!mudou.length) return antes;
    const depois: AjusteDaEquipe = { ...antes, ...parcial };
    const coluna: Record<keyof AjusteDaEquipe, string> = {
      atende: 'equipe_atende',
      antesMin: 'equipe_antes_min',
      depoisMin: 'equipe_depois_min',
      textoFora: 'equipe_fora_texto',
    };
    const atualizar = sql.join(
      mudou.map((k) => sql.raw(`${coluna[k]} = excluded.${coluna[k]}`)),
      sql`, `,
    );
    await this.db.execute(sql`
      insert into robo_config (tenant_id, equipe_atende, equipe_antes_min, equipe_depois_min, equipe_fora_texto, atualizado_por)
      values (${user.tenantId}::uuid, ${depois.atende}, ${depois.antesMin}, ${depois.depoisMin}, ${depois.textoFora}::text,
              ${user.colaboradorId}::uuid)
      on conflict (tenant_id) do update
         set ${atualizar}, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
    const acao: Record<keyof AjusteDaEquipe, string> = {
      atende: 'equipe_atende_alterado',
      antesMin: 'equipe_comeca_alterado',
      depoisMin: 'equipe_para_alterado',
      textoFora: 'equipe_texto_fora_alterado',
    };
    for (const k of mudou)
      await this.auditoria?.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'config',
        acao: acao[k],
        entidadeTipo: 'robo_config',
        entidadeId: user.tenantId,
        detalhe: { de: antes[k], para: depois[k] },
      });
    return this.ajusteDaEquipe(user.tenantId);
  }

  /**
   * "Perfil do atendente virtual" (mig 380; protótipo versão 11): o perfil de cada canal (WhatsApp, Direct e — F5 — o chat do
   * iFood e da 99), o de fora do horário da equipe e o jeito da loja. Da empresa; sempre os três canais, com os padrões
   * ("Como hoje") no que faltar —
   * num banco sem a 380 (ou sem a `robo_config`), os padrões: o resto dos ajustes não cai por causa deste grupo.
   */
  perfisDoAtendente(tenantId: string): Promise<PerfisDoAtendente> {
    return perfisDaEmpresa(this.db, tenantId);
  }

  /**
   * Salva o que veio de "Perfil do atendente virtual" (V16: ausente mantém; cada escolha só entre as opções). Grava SÓ os
   * campos que mudaram, mesclados dentro do jsonb (V82); cada mudança fica na auditoria (`atendente_perfil_alterado`).
   */
  salvarPerfis(user: AuthUser, dto: unknown): Promise<PerfisDoAtendente> {
    return salvarPerfisDoAtendente(this.db, user, dto, this.auditoria ? (e) => this.auditoria!.registrar(e as any) : undefined);
  }

  /**
   * "Assuntos que não são pedido" (mig 381; protótipo versão 12): o que o robô faz com fornecedor, vaga de emprego e
   * parceria (como hoje · recado para o responsável · não é por aqui) e o que ele diz. Da empresa; sempre os três, com os
   * padrões ("Como hoje") no que faltar — num banco sem a 381 (ou sem a `robo_config`), os padrões.
   */
  assuntosDoAtendente(tenantId: string): Promise<AssuntosDoAtendente> {
    return assuntosDaEmpresa(this.db, tenantId);
  }

  /**
   * Salva o que veio de "Assuntos que não são pedido" (V16: ausente mantém; cada escolha só entre as opções). Grava SÓ os
   * campos que mudaram, mesclados dentro do jsonb (V82); cada mudança fica na auditoria (`atendente_assunto_alterado`).
   */
  salvarAssuntos(user: AuthUser, dto: unknown): Promise<AssuntosDoAtendente> {
    return salvarAssuntosDoAtendente(this.db, user, dto, this.auditoria ? (e) => this.auditoria!.registrar(e as any) : undefined);
  }

  /**
   * "Fotos do cliente" (mig 442; grupo dos ajustes — `mockups/regem-atendente-alergenos-agendado.html`, parte 3): "Ler as
   * fotos que o cliente manda" da empresa (nasce DESLIGADO), se a distribuição liberou a leitura nesta nuvem
   * (`ROBO_FOTOS_IA` — sem ela, a tela mostra o ajuste travado) e o limite por cliente por dia (F7). Sem linha (ou banco
   * sem a 442), desligado.
   */
  async fotosDoCliente(tenantId: string): Promise<{ ler: boolean; printAjuda: boolean; liberadaNaDistribuicao: boolean; limitePorDia: number }> {
    const r: any = await this.db.execute(
      sql`select coalesce((to_jsonb(rc) ->> 'fotos_ler')::boolean, false) as ler,
                 coalesce((to_jsonb(rc) ->> 'print_ajuda')::boolean, false) as print
            from robo_config rc where rc.tenant_id = ${tenantId}::uuid`,
    );
    const l = (r.rows ?? r)[0];
    return {
      ler: l?.ler === true,
      // "Mandar print de ajuda" (D3, decisão F4: liga/desliga próprio, nasce desligado; não depende da leitura liberada).
      printAjuda: l?.print === true,
      liberadaNaDistribuicao: leituraLiberadaNaDistribuicao(),
      limitePorDia: LIMITE_DE_FOTOS_POR_DIA,
    };
  }

  /**
   * Grava SÓ as colunas que vieram (`fotos_ler`, `print_ajuda`; V82, V16); só verdadeiro ou falso (V15); cada mudança vai
   * à auditoria. Aceita o booleano antigo (`ler`) da tela de antes.
   */
  async salvarFotosDoCliente(user: AuthUser, dto: unknown) {
    const d = dto !== null && typeof dto === 'object' ? (dto as Record<string, unknown>) : { ler: dto };
    const ler = d.ler !== undefined ? exigirBooleano(d.ler, 'Ler as fotos que o cliente manda') : undefined;
    const print = d.printAjuda !== undefined ? exigirBooleano(d.printAjuda, 'Mandar print de ajuda') : undefined;
    const antes = await this.fotosDoCliente(user.tenantId);
    const mudaLer = ler !== undefined && antes.ler !== ler;
    const mudaPrint = print !== undefined && antes.printAjuda !== print;
    if (!mudaLer && !mudaPrint) return antes;
    if (mudaLer)
      await this.db.execute(sql`
        insert into robo_config (tenant_id, fotos_ler, atualizado_por)
        values (${user.tenantId}::uuid, ${ler}, ${user.colaboradorId}::uuid)
        on conflict (tenant_id) do update
           set fotos_ler = excluded.fotos_ler, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
    if (mudaPrint)
      await this.db.execute(sql`
        insert into robo_config (tenant_id, print_ajuda, atualizado_por)
        values (${user.tenantId}::uuid, ${print}, ${user.colaboradorId}::uuid)
        on conflict (tenant_id) do update
           set print_ajuda = excluded.print_ajuda, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
    const registrar = (acao: string) =>
      this.auditoria?.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'config',
        acao,
        entidadeTipo: 'robo_config',
        entidadeId: user.tenantId,
        detalhe: {},
      });
    if (mudaLer) await registrar(ler ? 'robo_fotos_ler_ligado' : 'robo_fotos_ler_desligado');
    if (mudaPrint) await registrar(print ? 'robo_print_ajuda_ligado' : 'robo_print_ajuda_desligado');
    return this.fotosDoCliente(user.tenantId);
  }

  /**
   * "O robô faz mudanças simples" (mig 363; grupo "Pedido alterado" dos ajustes — `mockups/regem-alteracao-pedido.html`):
   * nasce LIGADO (decisão 3A); sem linha (ou banco sem a 363), ligado. Vale para a empresa toda (o robô é um só).
   */
  async roboMudaPedido(tenantId: string): Promise<boolean> {
    try {
      const r: any = await this.db.execute(sql`select muda_pedido from robo_config where tenant_id = ${tenantId}::uuid`);
      const l = (r.rows ?? r)[0];
      return l ? l.muda_pedido !== false : true;
    } catch (e: any) {
      if (e?.code === '42703' || e?.code === '42P01') return true; // banco sem a 363 (ou sem o robô): como nasce
      throw e;
    }
  }

  /** Grava SÓ a coluna dele (`muda_pedido`) — as outras da `robo_config` têm outros donos (V82); a mudança vai à auditoria. */
  async salvarRoboMudaPedido(user: AuthUser, ligado: boolean): Promise<boolean> {
    const antes = await this.roboMudaPedido(user.tenantId);
    if (antes === ligado) return antes;
    await this.db.execute(sql`
      insert into robo_config (tenant_id, muda_pedido, atualizado_por)
      values (${user.tenantId}::uuid, ${ligado}, ${user.colaboradorId}::uuid)
      on conflict (tenant_id) do update
         set muda_pedido = excluded.muda_pedido, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao: ligado ? 'robo_muda_pedido_ligado' : 'robo_muda_pedido_desligado',
      entidadeTipo: 'robo_config',
      entidadeId: user.tenantId,
      detalhe: {},
    });
    return this.roboMudaPedido(user.tenantId);
  }

  /**
   * "O cliente cancela pelo atendente" (mig 529; grupo "Pedido alterado" — `mockups/regem-cancelamento-pelo-cliente.html`,
   * CP-1): nasce LIGADO (pedido do dono, 30/11/2026); sem linha (ou banco sem a 529), ligado. Vale para a empresa toda.
   */
  async roboClienteCancela(tenantId: string): Promise<boolean> {
    try {
      const r: any = await this.db.execute(sql`select cliente_cancela from robo_config where tenant_id = ${tenantId}::uuid`);
      const l = (r.rows ?? r)[0];
      return l ? l.cliente_cancela !== false : true;
    } catch (e: any) {
      if (e?.code === '42703' || e?.code === '42P01') return true; // banco sem a 529 (ou sem o robô): como nasce
      throw e;
    }
  }

  /** Quantos pedidos por dia o atendente cancela sozinho em cada loja (mig 651, SQ-12). `null` = sem limite, como sempre foi. */
  cancelaPorDia(tenantId: string): Promise<LimiteDeCancelamentos> {
    return limiteDeCancelamentos(this.db, tenantId);
  }

  /** Grava SÓ a coluna dele (V82); a mudança vai à auditoria, com o de antes e o de agora. */
  async salvarCancelaPorDia(user: AuthUser, limite: LimiteDeCancelamentos): Promise<LimiteDeCancelamentos> {
    const antes = await this.cancelaPorDia(user.tenantId);
    if (antes === limite) return antes;
    await this.db.execute(sql`
      insert into robo_config (tenant_id, cancela_por_dia, atualizado_por)
      values (${user.tenantId}::uuid, ${limite}::smallint, ${user.colaboradorId}::uuid)
      on conflict (tenant_id) do update
         set cancela_por_dia = excluded.cancela_por_dia, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao: 'robo_cancela_por_dia',
      entidadeTipo: 'robo_config',
      entidadeId: user.tenantId,
      detalhe: { de: antes, para: limite },
    });
    return this.cancelaPorDia(user.tenantId);
  }

  /**
   * C14/E4 (mig 539; `mockups/regem-forma-pagamento-cpf.html`, aprovado em 01/12/2026): "O cliente muda a forma de pagamento
   * pelo atendente" (`muda_forma`) e "O atendente troca a nota para pôr o CPF" (`troca_nota_cpf`), no grupo "Pedido
   * alterado". Nascem LIGADOS; sem linha (ou banco sem a 539), ligados. Da empresa toda.
   */
  async roboFormaECpf(tenantId: string): Promise<{ mudaForma: boolean; trocaNotaCpf: boolean }> {
    try {
      const r: any = await this.db.execute(sql`select muda_forma, troca_nota_cpf from robo_config where tenant_id = ${tenantId}::uuid`);
      const l = (r.rows ?? r)[0];
      return { mudaForma: l ? l.muda_forma !== false : true, trocaNotaCpf: l ? l.troca_nota_cpf !== false : true };
    } catch (e: any) {
      if (e?.code === '42703' || e?.code === '42P01') return { mudaForma: true, trocaNotaCpf: true }; // banco sem a 539
      throw e;
    }
  }

  /** Grava SÓ a coluna de cada ajuste que veio e mudou (V82, V16); cada mudança vai à auditoria. */
  async salvarRoboFormaECpf(user: AuthUser, o: { mudaForma?: boolean; trocaNotaCpf?: boolean }): Promise<{ mudaForma: boolean; trocaNotaCpf: boolean }> {
    const antes = await this.roboFormaECpf(user.tenantId);
    const audita = (acao: string) =>
      this.auditoria?.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'config',
        acao,
        entidadeTipo: 'robo_config',
        entidadeId: user.tenantId,
        detalhe: {},
      });
    if (o.mudaForma !== undefined && o.mudaForma !== antes.mudaForma) {
      await this.db.execute(sql`
        insert into robo_config (tenant_id, muda_forma, atualizado_por)
        values (${user.tenantId}::uuid, ${o.mudaForma}, ${user.colaboradorId}::uuid)
        on conflict (tenant_id) do update
           set muda_forma = excluded.muda_forma, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
      await audita(o.mudaForma ? 'robo_muda_forma_ligado' : 'robo_muda_forma_desligado');
    }
    if (o.trocaNotaCpf !== undefined && o.trocaNotaCpf !== antes.trocaNotaCpf) {
      await this.db.execute(sql`
        insert into robo_config (tenant_id, troca_nota_cpf, atualizado_por)
        values (${user.tenantId}::uuid, ${o.trocaNotaCpf}, ${user.colaboradorId}::uuid)
        on conflict (tenant_id) do update
           set troca_nota_cpf = excluded.troca_nota_cpf, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
      await audita(o.trocaNotaCpf ? 'robo_troca_nota_cpf_ligado' : 'robo_troca_nota_cpf_desligado');
    }
    return this.roboFormaECpf(user.tenantId);
  }

  /** Grava SÓ a coluna dele (`cliente_cancela` — V82); a mudança vai à auditoria. */
  async salvarRoboClienteCancela(user: AuthUser, ligado: boolean): Promise<boolean> {
    const antes = await this.roboClienteCancela(user.tenantId);
    if (antes === ligado) return antes;
    await this.db.execute(sql`
      insert into robo_config (tenant_id, cliente_cancela, atualizado_por)
      values (${user.tenantId}::uuid, ${ligado}, ${user.colaboradorId}::uuid)
      on conflict (tenant_id) do update
         set cliente_cancela = excluded.cliente_cancela, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao: ligado ? 'robo_cliente_cancela_ligado' : 'robo_cliente_cancela_desligado',
      entidadeTipo: 'robo_config',
      entidadeId: user.tenantId,
      detalhe: {},
    });
    return this.roboClienteCancela(user.tenantId);
  }

  /**
   * "O robô cobra no Pix o item posto em pedido já pago" (mig 373; grupo "Pedido alterado"): nasce DESLIGADO — o dono liga.
   * Sem linha (ou banco sem a 373), desligado. Vale para a empresa toda (o robô é um só).
   */
  async roboCobraAdicionalPix(tenantId: string): Promise<boolean> {
    try {
      const r: any = await this.db.execute(sql`select cobra_adicional_pix from robo_config where tenant_id = ${tenantId}::uuid`);
      return (r.rows ?? r)[0]?.cobra_adicional_pix === true;
    } catch (e: any) {
      if (e?.code === '42703' || e?.code === '42P01') return false; // banco sem a 373
      throw e;
    }
  }

  /** Grava SÓ a coluna dele (`cobra_adicional_pix` — V82); a mudança vai à auditoria. */
  async salvarRoboCobraAdicionalPix(user: AuthUser, ligado: boolean): Promise<boolean> {
    const antes = await this.roboCobraAdicionalPix(user.tenantId);
    if (antes === ligado) return antes;
    await this.db.execute(sql`
      insert into robo_config (tenant_id, cobra_adicional_pix, atualizado_por)
      values (${user.tenantId}::uuid, ${ligado}, ${user.colaboradorId}::uuid)
      on conflict (tenant_id) do update
         set cobra_adicional_pix = excluded.cobra_adicional_pix, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao: ligado ? 'robo_cobra_adicional_pix_ligado' : 'robo_cobra_adicional_pix_desligado',
      entidadeTipo: 'robo_config',
      entidadeId: user.tenantId,
      detalhe: {},
    });
    return this.roboCobraAdicionalPix(user.tenantId);
  }

  /**
   * "O atendente devolve no Pix o item tirado de pedido pago" (mig 557; grupo "Pedido alterado"): nasce DESLIGADO (EP-10) — o dono
   * liga depois do teste com um Pix de verdade. Sem linha (ou banco sem a 557), desligado. Vale para a empresa toda.
   */
  async roboDevolvePix(tenantId: string): Promise<boolean> {
    try {
      const r: any = await this.db.execute(sql`select devolve_item_pix from robo_config where tenant_id = ${tenantId}::uuid`);
      return (r.rows ?? r)[0]?.devolve_item_pix === true;
    } catch (e: any) {
      if (e?.code === '42703' || e?.code === '42P01') return false; // banco sem a 557
      throw e;
    }
  }

  /** Grava SÓ a coluna dele (`devolve_item_pix` — V82); a mudança vai à auditoria. */
  async salvarRoboDevolvePix(user: AuthUser, ligado: boolean): Promise<boolean> {
    const antes = await this.roboDevolvePix(user.tenantId);
    if (antes === ligado) return antes;
    await this.db.execute(sql`
      insert into robo_config (tenant_id, devolve_item_pix, atualizado_por)
      values (${user.tenantId}::uuid, ${ligado}, ${user.colaboradorId}::uuid)
      on conflict (tenant_id) do update
         set devolve_item_pix = excluded.devolve_item_pix, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao: ligado ? 'robo_devolve_item_pix_ligado' : 'robo_devolve_item_pix_desligado',
      entidadeTipo: 'robo_config',
      entidadeId: user.tenantId,
      detalhe: {},
    });
    return this.roboDevolvePix(user.tenantId);
  }

  /**
   * "Papo fora do assunto" (mig 575; grupo "Assuntos que não são pedido"): em que mensagem SEGUIDA fora do assunto o atendente
   * se despede e passa a ficar calado até o cliente voltar à loja — 3 (o padrão, ligado de fábrica) a 10; 0 = nunca. Sem linha
   * (ou banco sem a 575), o padrão. Vale para a empresa toda. A regra está em `atendente/fora-do-assunto.ts`.
   */
  async foraDoAssunto(tenantId: string): Promise<number> {
    try {
      const r: any = await this.db.execute(sql`select fora_do_assunto from robo_config where tenant_id = ${tenantId}::uuid`);
      const l = (r.rows ?? r)[0];
      return l ? limiteGravado(l.fora_do_assunto) : FORA_DO_ASSUNTO_PADRAO;
    } catch (e: any) {
      if (e?.code === '42703' || e?.code === '42P01') return FORA_DO_ASSUNTO_PADRAO; // banco sem a 575
      throw e;
    }
  }

  /** Grava SÓ a coluna dele (`fora_do_assunto` — V82), já conferida (`lerLimiteDoForaDoAssunto`); a mudança vai à auditoria. */
  async salvarForaDoAssunto(user: AuthUser, limite: number): Promise<number> {
    const antes = await this.foraDoAssunto(user.tenantId);
    if (antes === limite) return antes;
    await this.db.execute(sql`
      insert into robo_config (tenant_id, fora_do_assunto, atualizado_por)
      values (${user.tenantId}::uuid, ${limite}, ${user.colaboradorId}::uuid)
      on conflict (tenant_id) do update
         set fora_do_assunto = excluded.fora_do_assunto, atualizado_por = excluded.atualizado_por, atualizado_em = now()`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao: 'robo_fora_do_assunto',
      entidadeTipo: 'robo_config',
      entidadeId: user.tenantId,
      detalhe: { de: antes, para: limite },
    });
    return this.foraDoAssunto(user.tenantId);
  }

  /**
   * O robô diz ao cliente o lugar dele na fila? Na dúvida (leitura falhou), diz — é o padrão e o que ele sempre fez.
   * No servidor da loja não há robô nem a tabela: diz.
   */
  async dizPosicao(tenantId: string): Promise<boolean> {
    return (await this.comoDizerAFila(tenantId)).dizerPosicao;
  }

  /**
   * O que o robô diz da fila: a posição (o ajuste "Dizer a posição") e o tempo médio que a loja definiu (mig 469). Na
   * dúvida (leitura falhou) e no servidor da loja (não há robô nem a tabela): diz a posição e não fala de tempo — como
   * sempre foi.
   */
  async comoDizerAFila(tenantId: string): Promise<{ dizerPosicao: boolean; tempoMedioMin: number | null }> {
    if (ehServidorLocal()) return { dizerPosicao: true, tempoMedioMin: null };
    try {
      const a = await this.ajustes(tenantId);
      return { dizerPosicao: a.dizerPosicao, tempoMedioMin: a.tempoMedioMin };
    } catch {
      return { dizerPosicao: true, tempoMedioMin: null };
    }
  }
}
