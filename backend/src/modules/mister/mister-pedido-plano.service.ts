import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { fusoValido } from '../../common/relogio-no-fuso';
import { FRASE_DO_MISTER_PARADO } from '../agentes/agentes.regras';
import { AuditoriaService } from '../auditoria/auditoria.service';
import {
  CLIENTE_DO_PEDIDO_DE_PLANO,
  ESCOPO_DO_PEDIDO_DE_PLANO,
  EVENTO_PEDIDO_CRIADO,
  EVENTO_PEDIDO_RESPONDIDO,
  MINUTOS_PARA_BUSCAR,
  pedidoIgual,
  type FormatoPedido,
  type PedidoIgual,
} from '../integracao-api/marketing-pedido-plano.regras';
import { dentroDaJanelaDoWhatsapp } from './mister-avisos.regras';
import { MisterEntradaService, QuemTocou } from './mister-entrada.service';
import { MisterNumeroService } from './mister-numero.service';
import {
  botoesDoDesfecho,
  HORA_DO_LEMBRETE,
  idDoBotaoDoPlano,
  lerBotaoDoPlano,
  linkDaResposta,
  pedidoDePlanoLigado,
  PREFIXO_DO_PEDIDO_DE_PLANO,
  type PedidoDaPessoa,
  TEXTOS_DO_PEDIDO_DE_PLANO as T,
} from './mister-pedido-plano';
import { diaDoPlano } from './mister-marketing';
import { MisterTravasService } from './mister-travas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DE PLANO pelo Mister, do lado do Mister (P55, mig 603; D-PC-97 a D-PC-102). Nasce DESLIGADO pela marca
// `MISTER_PEDIDO_DE_PLANO=1` (como `MISTER_MARKETING`): sem ela, o botão não aparece e a rotina não fala.
//   • "Pedir um igual" no aviso do plano acabando (AG3), no WhatsApp e em "Para você" — o MESMO botão (`pla:i:<aviso>`). Só o
//     presidente (D-PC-97), com a régua de AGORA (V130): a pessoa ainda presidente e ativa, a loja e a empresa vivas, o acesso
//     DA LOJA do Liame vivo com a permissão `marketing.plano.atender`. O pedido leva só os campos (D-PC-98), montados do resumo
//     mais novo (`pedidoIgual`): nunca a conversa. Um aberto por loja (o índice único da 603): o 23505 vira "já há um pedido";
//   • o desfecho (pronto, não deu, já havia, vencido) vai SÓ a quem pediu (D-PC-102), conferido antes de dizer (a régua de
//     agora — no pronto e no já havia, o acesso do Liame ainda vivo; a pessoa ainda presidente). Fora da janela de 24 horas, na
//     pausa ou segurado pelo teto: fica só em "Para você" (o cartão `plano:<id>`);
//   • o lembrete do plano pronto sem aprovação: UMA vez, no dia de decidir, depois das 9h da loja (D-PC-101);
//   • "Lembrar amanhã" (às 9h da loja), "Pedir de novo" e "Deixar para lá".
// FASE SEGUINTE: a conversa livre ("igual, mas com mais vídeo") — `pedir` já recebe os campos prontos; falta a IA montá-los.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => ['42P01', '42703'].includes(e?.code) || ['42P01', '42703'].includes(e?.cause?.code);
const iso = (c: string) => sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
/** Por volta da rotina (V84: a condição no `where`, com índice). */
const POR_VOLTA = 20;
/** Reserva da vez de contar (V129): outro processo só pega depois disto. */
const RESERVA_SEG = 120;
/** Tentativas de contar pelo WhatsApp antes de deixar só em "Para você". */
const TENTATIVAS_DE_CONTAR = 5;
/** Os pedidos da pessoa que "Para você" lê (os mais novos). */
const DIAS_NA_TELA = 30;
const POR_PESSOA = 50;

/** A hora (HH:MM) de um instante no fuso da loja. */
const horaNaLoja = (d: Date, fuso: string | null): string =>
  d.toLocaleTimeString('en-GB', { timeZone: fusoValido(fuso) ? fuso : 'America/Sao_Paulo', hour12: false }).slice(0, 5);

/** Destas lojas, as que têm o acesso do Liame vivo com a permissão de atender pedidos de plano. `ex`: o banco, ou a transação aberta. */
export async function lojasLiberadasParaOPlano(ex: Pick<DrizzleDB, 'execute'>, tenantId: string, lojas: readonly string[]): Promise<Set<string>> {
  const r = linhas(
    await ex.execute(sql`
      select distinct t.unidade_id::text as id from integracao_token_loja t
        join integracao_ligacao l on l.id = t.id and l.tenant_id = t.tenant_id and l.revogado_em is null
        join unidade u on u.id = t.unidade_id and u.tenant_id = t.tenant_id and u.deleted_at is null
        join empresa e on e.id = t.tenant_id and e.deleted_at is null
       where t.tenant_id = ${tenantId}::uuid and t.unidade_id = any(${sql.param([...lojas])}::uuid[]) and t.cliente = ${CLIENTE_DO_PEDIDO_DE_PLANO}
         and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())
         and ${ESCOPO_DO_PEDIDO_DE_PLANO} = any(t.escopos)`),
  );
  return new Set(r.map((l) => String(l.id)));
}

export interface PedirPlano {
  tenantId: string;
  unidadeId: string;
  colaboradorId: string;
  avisoId?: string | null;
  /** Os campos prontos (o "Pedir de novo" repete os do pedido anterior); sem eles, "um igual" ao plano de agora. */
  campos?: PedidoIgual | null;
}

/** Os pedidos de plano de UMA pessoa (só os dela: D-PC-102), para "Para você". Sem a 603: vazio (quem chama segue sem eles). */
export async function lerPedidosDaPessoa(db: DrizzleDB, tenantId: string, colaboradorId: string, lojas: string[]): Promise<PedidoDaPessoa[]> {
  if (!lojas.length) return [];
  try {
    return linhas(
      await db.execute(sql`
        select p.id::text as id, p.unidade_id::text as "unidadeId", p.situacao, ${iso('p.criado_em')} as "criadoEm",
               ${iso('p.respondido_em')} as "respondidoEm", ${iso('p.fechado_em')} as "fechadoEm", ${iso('p.encerrado_em')} as "encerradoEm",
               to_char(p.periodo_de, 'YYYY-MM-DD') as "periodoDe", to_char(p.periodo_ate, 'YYYY-MM-DD') as "periodoAte",
               p.formatos, p.motivo, p.resposta, u.timezone as fuso
          from marketing_pedido_plano p
          join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id and u.deleted_at is null
         where p.tenant_id = ${tenantId}::uuid and p.pedido_por = ${colaboradorId}::uuid
           and p.unidade_id = any(${sql.param(lojas)}::uuid[])
           and p.criado_em > clock_timestamp() - make_interval(days => ${DIAS_NA_TELA}::int)
         order by p.criado_em desc, p.id
         limit ${POR_PESSOA}`),
    ).map((l) => ({ ...l, formatos: Array.isArray(l.formatos) ? (l.formatos as FormatoPedido[]) : [] }));
  } catch (e: any) {
    if (semTabela(e)) return [];
    throw e;
  }
}

@Injectable()
export class MisterPedidoPlanoService implements OnModuleInit {
  private readonly logger = new Logger('MisterPedidoPlano');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly numero: MisterNumeroService,
    private readonly auditoria: AuditoriaService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly eventos?: EventEmitter2,
    // O teto contra enxurrada e o horário de ficar quieto (mig 592): o desfecho pede a vez como resposta a um pedido.
    @Optional() private readonly travas?: MisterTravasService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DO_PEDIDO_DE_PLANO, (botaoId, quem) => this.tocou(botaoId, quem));
  }

  // ───────────────────────────── a régua de agora ─────────────────────────────

  /** A pessoa, se ainda vale (ativa, empresa viva), com o nível de agora e o WhatsApp ligado (ou não). */
  private async pessoa(tenantId: string, colaboradorId: string) {
    const [l] = linhas(
      await this.db.execute(sql`
        select c.nome, coalesce(p.nivel, f.categoria::text) as nivel, emp.nome as empresa,
               g.telefone, g.ultima_entrada_em as "ultimaEntrada", g.pausado_em is not null as pausado
          from colaborador c
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = c.tenant_id and emp.deleted_at is null
          left join mister_vinculo g on g.tenant_id = c.tenant_id and g.colaborador_id = c.id and g.ligado_em is not null and g.telefone is not null
         where c.id = ${colaboradorId}::uuid and c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.status = 'ativo'`),
    );
    if (!l) return null;
    return {
      nome: String(l.nome ?? '').trim(),
      nivel: String(l.nivel ?? ''),
      empresa: String(l.empresa ?? ''),
      telefone: l.telefone ? String(l.telefone) : null,
      ultimaEntrada: l.ultimaEntrada ? new Date(l.ultimaEntrada) : null,
      pausado: l.pausado === true,
    };
  }

  /** O acesso DA LOJA do Liame vivo com a permissão (a régua da porta, V75/V130). Sem as tabelas: não liberado. */
  async liberado(tenantId: string, unidadeId: string): Promise<boolean> {
    try {
      return (await lojasLiberadasParaOPlano(this.db, tenantId, [unidadeId])).has(unidadeId);
    } catch (e: any) {
      if (semTabela(e)) return false;
      throw e;
    }
  }

  /** O resumo mais novo da loja (semana ou dia), o período mais recente — o mesmo que o Mister lê (`lerMarketingDasLojas`). */
  private async blocosMaisNovos(tenantId: string, unidadeId: string): Promise<any | null> {
    const [r] = linhas(
      await this.db.execute(sql`
        select r.blocos from marketing_resumo r
         where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${unidadeId}::uuid and r.cliente = ${CLIENTE_DO_PEDIDO_DE_PLANO}
           and r.tipo in ('semana', 'dia')
         order by r.periodo_ate desc, r.gerado_em desc, r.id
         limit 1`),
    );
    return r?.blocos && typeof r.blocos === 'object' ? r.blocos : null;
  }

  // ───────────────────────────── os botões ─────────────────────────────

  private async responder(quem: QuemTocou, texto: string, botoes: { id: string; titulo: string }[] = []): Promise<void> {
    try {
      await this.numero.enviar(quem.telefone, botoes.length ? { texto, botoes } : { texto });
    } catch (e: any) {
      this.logger.warn(`a resposta ao botão do pedido de plano não saiu — ${e?.message ?? e}`);
    }
  }

  /** O toque num botão `pla:` (no WhatsApp ou na tela). Devolve false quando não acha o que o botão aponta. */
  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDoPlano(botaoId);
    if (!b || !quem.vinculos.length) return false;
    const empresas = quem.vinculos.map((v) => sql`${v.tenantId}::uuid`);
    if (b.acao === 'igual') {
      const [a] = linhas(
        await this.db.execute(sql`
          select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", situacao
            from mister_aviso
           where id = ${b.alvo}::uuid and tipo = 'marketing_plano_acabando' and tenant_id in (${sql.join(empresas, sql`, `)})`),
      );
      const v = a ? quem.vinculos.find((x) => x.tenantId === a.tenantId) : undefined;
      if (!a || !v || !a.unidadeId) return false;
      if (!pedidoDePlanoLigado()) return this.responder(quem, T.desligado).then(() => true);
      if (v.nivel !== 'presidente') return this.responder(quem, T.soPresidente).then(() => true);
      if (a.situacao !== 'aberto') return this.responder(quem, T.avisoFechou).then(() => true);
      const r = await this.pedir({ tenantId: a.tenantId, unidadeId: a.unidadeId, colaboradorId: v.colaboradorId, avisoId: a.id });
      if (!r.parado) await this.responder(quem, r.texto);
      return true;
    }
    // Os outros botões apontam um pedido: só quem pediu responde por ele (D-PC-102).
    const [p] = linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId", p.pedido_por::text as "pedidoPor",
               p.situacao, p.encerrado_em is not null as encerrado, p.aviso_id::text as "avisoId",
               to_char(p.periodo_de, 'YYYY-MM-DD') as "periodoDe", to_char(p.periodo_ate, 'YYYY-MM-DD') as "periodoAte",
               p.formatos, p.objetivo, p.produto_destaque as produto, u.timezone as fuso
          from marketing_pedido_plano p
          join unidade u on u.id = p.unidade_id
         where p.id = ${b.alvo}::uuid and p.tenant_id in (${sql.join(empresas, sql`, `)})`),
    );
    const v = p ? quem.vinculos.find((x) => x.tenantId === p.tenantId && x.colaboradorId === p.pedidoPor) : undefined;
    if (!p || !v) return false;
    if (p.encerrado) return this.responder(quem, T.naoAchei).then(() => true);
    if (b.acao === 'deixar') {
      await this.db.execute(sql`
        update marketing_pedido_plano set encerrado_em = clock_timestamp()
         where id = ${p.id}::uuid and pedido_por = ${v.colaboradorId}::uuid and encerrado_em is null`);
      await this.responder(quem, p.situacao === 'pronto' ? 'Combinado. O plano novo continua esperando a sua aprovação no Liame.' : T.deixado);
      return true;
    }
    if (p.situacao !== 'nao_deu' && p.situacao !== 'vencido') return this.responder(quem, T.naoAchei).then(() => true);
    if (b.acao === 'lembrar') {
      const fuso = fusoValido(p.fuso) ? p.fuso : 'America/Sao_Paulo';
      const amanha = somarDias(dataNoFusoDaLoja(new Date(), fuso), 1);
      // O instante das 9h de amanhã na loja sai do banco (o fuso da loja, V46/V144).
      await this.db.execute(sql`
        update marketing_pedido_plano
           set lembrar_em = make_timestamptz(${Number(amanha.slice(0, 4))}::int, ${Number(amanha.slice(5, 7))}::int, ${Number(amanha.slice(8, 10))}::int, ${HORA_DO_LEMBRETE}::int, 0, 0, ${fuso}::text),
               lembrado_em = null
         where id = ${p.id}::uuid and pedido_por = ${v.colaboradorId}::uuid and encerrado_em is null`);
      await this.responder(quem, T.lembroAmanha(diaDoPlano(amanha)));
      return true;
    }
    // "Pedir de novo": os mesmos campos do pedido que não deu; o anterior sai de "Para você".
    if (!pedidoDePlanoLigado()) return this.responder(quem, T.desligado).then(() => true);
    if (v.nivel !== 'presidente') return this.responder(quem, T.soPresidente).then(() => true);
    const campos: PedidoIgual = {
      periodoDe: p.periodoDe,
      periodoAte: p.periodoAte,
      formatos: Array.isArray(p.formatos) ? p.formatos : [],
      objetivo: p.objetivo ?? null,
      produto: p.produto ?? null,
    };
    const r = await this.pedir({ tenantId: p.tenantId, unidadeId: p.unidadeId, colaboradorId: v.colaboradorId, avisoId: p.avisoId ?? null, campos });
    if (r.criado) {
      await this.db.execute(sql`update marketing_pedido_plano set encerrado_em = clock_timestamp() where id = ${p.id}::uuid and encerrado_em is null`);
    }
    if (!r.parado) await this.responder(quem, r.texto);
    return true;
  }

  // ───────────────────────────── pedir ─────────────────────────────

  /**
   * Guarda o pedido e acorda a porta (o aviso ao Liame sai na hora; a rotina da porta é a reserva). A conferência inteira antes
   * de gravar (V86): a pessoa presidente agora, o acesso do Liame da loja com a permissão, os campos. Devolve o que dizer.
   * FASE SEGUINTE: a conversa livre chega aqui com `campos` montados pela IA (e conferidos por `formatosValidos`).
   *
   * Com o Mister PARADO (fase 3 dos agentes), nada é pedido, e no WhatsApp ele não fala (`parado`): a entrada e a tela já perguntam
   * antes do toque; aqui é a rede. O pedido que já foi feito segue: o Liame busca e responde, e o desfecho fica em "Para você".
   */
  async pedir(p: PedirPlano): Promise<{ criado: boolean; id?: string; texto: string; parado?: boolean }> {
    if (!pedidoDePlanoLigado()) return { criado: false, texto: T.desligado };
    if (await this.travas?.misterParado(p)) return { criado: false, parado: true, texto: FRASE_DO_MISTER_PARADO };
    const pessoa = await this.pessoa(p.tenantId, p.colaboradorId);
    if (!pessoa || pessoa.nivel !== 'presidente') return { criado: false, texto: T.soPresidente };
    if (!(await this.liberado(p.tenantId, p.unidadeId))) return { criado: false, texto: T.naoLiberado };
    let campos = p.campos ?? null;
    if (!campos) {
      const igual = pedidoIgual(await this.blocosMaisNovos(p.tenantId, p.unidadeId));
      if ('falta' in igual) return { criado: false, texto: T.semPlano };
      campos = igual;
    }
    // Só o primeiro nome vai ao Liame (o mínimo, LGPD): "a Carla pediu".
    const nome = (pessoa.nome.split(/\s+/)[0] || 'O presidente').slice(0, 60);
    let id: string | null = null;
    try {
      id = await this.db.transaction(async (tx) => {
        // O aberto que passou do prazo não segura a loja: vence antes (a porta faria na próxima volta).
        await tx.execute(sql`
          update marketing_pedido_plano set situacao = 'vencido', fechado_em = now(), aviso_proximo_em = null
           where tenant_id = ${p.tenantId}::uuid and unidade_id = ${p.unidadeId}::uuid and cliente = ${CLIENTE_DO_PEDIDO_DE_PLANO}
             and situacao in ('aguardando', 'buscado') and vence_em <= now()`);
        const [l] = linhas(
          await tx.execute(sql`
            insert into marketing_pedido_plano
              (tenant_id, unidade_id, cliente, pedido_por, nome_de_quem_pediu, aviso_id, periodo_de, periodo_ate, formatos,
               objetivo, produto_destaque, vence_em)
            values (${p.tenantId}::uuid, ${p.unidadeId}::uuid, ${CLIENTE_DO_PEDIDO_DE_PLANO}, ${p.colaboradorId}::uuid, ${nome},
                    ${p.avisoId ?? null}::uuid, ${campos!.periodoDe}::date, ${campos!.periodoAte}::date,
                    ${JSON.stringify(campos!.formatos)}::jsonb, ${campos!.objetivo}, ${campos!.produto},
                    now() + make_interval(mins => ${MINUTOS_PARA_BUSCAR}))
            returning id::text as id`),
        );
        return String(l.id);
      });
    } catch (e: any) {
      if (e?.code !== '23505' && e?.cause?.code !== '23505') throw e;
      // Já há um aberto nesta loja (V24): quem pediu e quando — nunca dois planos.
      const [a] = linhas(
        await this.db.execute(sql`
          select p.nome_de_quem_pediu as nome, p.criado_em as "criadoEm", u.timezone as fuso,
                 to_char(p.periodo_de, 'YYYY-MM-DD') as "periodoDe", to_char(p.periodo_ate, 'YYYY-MM-DD') as "periodoAte"
            from marketing_pedido_plano p join unidade u on u.id = p.unidade_id
           where p.tenant_id = ${p.tenantId}::uuid and p.unidade_id = ${p.unidadeId}::uuid and p.cliente = ${CLIENTE_DO_PEDIDO_DE_PLANO}
             and p.situacao in ('aguardando', 'buscado')`),
      );
      return {
        criado: false,
        texto: a
          ? T.emAndamento(String(a.nome), horaNaLoja(new Date(a.criadoEm), a.fuso), String(a.periodoDe), String(a.periodoAte))
          : 'Já há um pedido de plano em andamento nesta loja. Eu aviso quando ficar pronto.',
      };
    }
    await this.auditoria.registrar({
      tenantId: p.tenantId,
      unidadeId: p.unidadeId,
      atorId: p.colaboradorId,
      atorPerfil: 'presidente',
      tipo: 'mister',
      acao: 'mister.pedido_plano.criado',
      origem: 'mister',
      entidadeTipo: 'marketing_pedido_plano',
      entidadeId: id,
      detalhe: { avisoId: p.avisoId ?? null, periodoDe: campos.periodoDe, periodoAte: campos.periodoAte, formatos: campos.formatos },
    });
    try {
      this.eventos?.emit(EVENTO_PEDIDO_CRIADO, { tenantId: p.tenantId, id });
    } catch (e: any) {
      this.logger.warn(`o aviso ao Liame não saiu agora (a rotina da porta manda) — ${e?.message ?? e}`);
    }
    return { criado: true, id: id!, texto: T.pedi(campos.periodoDe, campos.periodoAte, campos.formatos) };
  }

  // ───────────────────────────── a rotina ─────────────────────────────

  /** O Liame respondeu (ou o pedido venceu): conta na hora, sem esperar a rotina. Nunca rejeita (V3). */
  @OnEvent(EVENTO_PEDIDO_RESPONDIDO)
  async aoResponder(): Promise<void> {
    if (ehServidorLocal() || !pedidoDePlanoLigado()) return;
    try {
      await this.contarDesfechos();
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`o desfecho do pedido de plano não foi contado agora (a rotina conta) — ${e?.message ?? e}`);
    }
  }

  /** A cada minuto, só na nuvem e com a marca: os desfechos, o "Lembrar amanhã" e o lembrete do dia de decidir. Nunca rejeita. */
  @Cron(CronExpression.EVERY_MINUTE)
  async rotina(soDaEmpresa?: string, agora: Date = new Date()): Promise<{ contados: number; lembrados: number; lembretes: number }> {
    const vazio = { contados: 0, lembrados: 0, lembretes: 0 };
    if (ehServidorLocal() || !pedidoDePlanoLigado() || this.rodando) return vazio;
    this.rodando = true;
    try {
      const contados = await this.contarDesfechos(soDaEmpresa);
      const lembrados = await this.lembrarAmanha(soDaEmpresa);
      const lembretes = await this.lembrarNoDiaDeDecidir(soDaEmpresa, agora);
      return { contados, lembrados, lembretes };
    } catch (e: any) {
      if (!semTabela(e)) this.logger.error(`a rotina dos pedidos de plano falhou — ${e?.message ?? e}`);
      return vazio;
    } finally {
      this.rodando = false;
    }
  }

  /**
   * Pode mandar a esta pessoa agora pelo WhatsApp? A janela de 24 horas (ou a conexão por QR Code), a pausa dela, o teto e o
   * horário de ficar quieto. Sem poder: fica só em "Para você".
   */
  private async podeMandar(
    pessoa: NonNullable<Awaited<ReturnType<MisterPedidoPlanoService['pessoa']>>>,
    x: { tenantId: string; unidadeId: string; colaboradorId: string; id: string; assunto: string },
  ): Promise<boolean> {
    if (!pessoa.telefone || pessoa.pausado) return false;
    if (!(await this.numero.semJanela()) && !dentroDaJanelaDoWhatsapp(pessoa.ultimaEntrada, Date.now())) return false;
    const vez = await this.travas?.pedirVez({
      tenantId: x.tenantId,
      unidadeId: x.unidadeId,
      colaboradorId: x.colaboradorId,
      origem: 'pedido',
      assunto: x.assunto,
      ref: x.id,
      aviso: { telefone: pessoa.telefone, ultimaEntrada: pessoa.ultimaEntrada, empresa: pessoa.empresa, presidente: true },
    });
    return !vez || vez.pode;
  }

  /** Os desfechos ainda não contados: a vez se reserva na instrução que escolhe (V129). `soDaEmpresa` é só do teste (V32). */
  async contarDesfechos(soDaEmpresa?: string): Promise<number> {
    const daEmpresa = soDaEmpresa ? sql`and q.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const pegos = linhas(
      await this.db.execute(sql`
        update marketing_pedido_plano p
           set conta_proxima_em = now() + make_interval(secs => ${RESERVA_SEG}), conta_tentativas = least(p.conta_tentativas + 1, 1000)
         where p.id in (
               select q.id from marketing_pedido_plano q
                where q.fechado_em is not null and q.contado_em is null
                  and (q.conta_proxima_em is null or q.conta_proxima_em <= now()) ${daEmpresa}
                order by q.fechado_em, q.id
                limit ${POR_VOLTA}
                for update skip locked)
        returning p.id::text as id, p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId",
                  p.pedido_por::text as "pedidoPor", p.situacao, p.motivo, p.resposta, p.conta_tentativas as tentativas,
                  (select a.dados ->> 'decidirAte' from mister_aviso a where a.id = p.aviso_id and a.tenant_id = p.tenant_id) as "decidirAte",
                  (select u.timezone from unidade u where u.id = p.unidade_id) as fuso`),
    );
    let contados = 0;
    for (const p of pegos) {
      let por: 'whatsapp' | 'para_voce' | 'ninguem' | null;
      try {
        por = await this.contarUm(p);
      } catch (e: any) {
        this.logger.warn(`o desfecho do pedido de plano ${p.id} não saiu — ${e?.message ?? e}`);
        por = Number(p.tentativas) >= TENTATIVAS_DE_CONTAR ? 'para_voce' : null;
      }
      if (!por) continue; // a reserva devolve à fila
      await this.db.execute(sql`
        update marketing_pedido_plano set contado_em = clock_timestamp(), contado_por = ${por}, conta_proxima_em = null
         where id = ${p.id}::uuid and contado_em is null`);
      if (por === 'whatsapp') contados++;
    }
    return contados;
  }

  /** Conta UM desfecho a quem pediu (D-PC-102), com a régua de agora. Devolve por onde ficou. */
  private async contarUm(p: any): Promise<'whatsapp' | 'para_voce' | 'ninguem'> {
    const pessoa = await this.pessoa(p.tenantId, p.pedidoPor);
    if (!pessoa || pessoa.nivel !== 'presidente') return 'ninguem';
    const r = p.resposta ?? {};
    // "Pronto" e "já havia" só com o acesso do Liame da loja ainda vivo com a permissão: o Mister não diz "ficou pronto" de um
    // Liame que a loja desligou (o "como o AG3 lê": a mesma régua da porta).
    if ((p.situacao === 'pronto' || p.situacao === 'ja_havia') && !(await this.liberado(p.tenantId, p.unidadeId))) return 'ninguem';
    if (!(await this.podeMandar(pessoa, { tenantId: p.tenantId, unidadeId: p.unidadeId, colaboradorId: p.pedidoPor, id: p.id, assunto: 'pedido_de_plano' }))) {
      return 'para_voce';
    }
    const link = linkDaResposta(r);
    let texto: string;
    let botoes: { id: string; titulo: string }[] = [];
    switch (p.situacao) {
      case 'pronto':
        texto = T.pronto({
          postagens: typeof r?.plano?.postagens === 'number' ? r.plano.postagens : null,
          inicio: r?.plano?.inicio ?? null,
          fim: r?.plano?.fim ?? null,
          custoUsd: typeof r?.plano?.custo_usd === 'number' ? r.plano.custo_usd : null,
          fotosFaltando: typeof r?.plano?.fotos_faltando === 'number' ? r.plano.fotos_faltando : null,
          link,
        });
        break;
      case 'ja_havia': {
        const pedidoEm = typeof r?.pedido_em === 'string' ? new Date(r.pedido_em) : null;
        const hoje = dataNoFusoDaLoja(new Date(), p.fuso);
        const quando =
          pedidoEm && !Number.isNaN(pedidoEm.getTime())
            ? dataNoFusoDaLoja(pedidoEm, p.fuso) === hoje
              ? `hoje às ${horaNaLoja(pedidoEm, p.fuso)}`
              : `em ${diaDoPlano(dataNoFusoDaLoja(pedidoEm, p.fuso))}`
            : null;
        texto = T.jaHavia({ quemPediu: r?.quem_pediu ?? null, pedidoEm: quando, inicio: r?.plano?.inicio ?? null, fim: r?.plano?.fim ?? null, link });
        break;
      }
      case 'nao_deu':
        texto = T.naoDeu(p.motivo ?? null);
        botoes = botoesDoDesfecho('nao_deu', p.id);
        break;
      default: {
        const hoje = dataNoFusoDaLoja(new Date(), p.fuso);
        const decidir = typeof p.decidirAte === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.decidirAte) && p.decidirAte >= hoje ? p.decidirAte : null;
        texto = T.vencido(decidir);
        botoes = botoesDoDesfecho('vencido', p.id).filter((b) => !b.id.startsWith(idDoBotaoDoPlano('deixar', '')));
      }
    }
    await this.numero.enviar(pessoa.telefone!, botoes.length ? { texto, botoes } : { texto });
    await this.auditoria.registrar({
      tenantId: p.tenantId,
      unidadeId: p.unidadeId,
      atorTipo: 'sistema',
      tipo: 'mister',
      acao: 'mister.pedido_plano.contado',
      origem: 'mister',
      entidadeTipo: 'marketing_pedido_plano',
      entidadeId: p.id,
      detalhe: { situacao: p.situacao, para: p.pedidoPor },
    });
    return 'whatsapp';
  }

  /** "Lembrar amanhã": a pessoa marcou; sai UMA vez (a marca `lembrado_em` é a vez, gravada antes de mandar). */
  async lembrarAmanha(soDaEmpresa?: string): Promise<number> {
    const daEmpresa = soDaEmpresa ? sql`and q.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const pegos = linhas(
      await this.db.execute(sql`
        update marketing_pedido_plano p set lembrado_em = clock_timestamp()
         where p.id in (
               select q.id from marketing_pedido_plano q
                where q.lembrar_em is not null and q.lembrado_em is null and q.lembrar_em <= now() ${daEmpresa}
                order by q.lembrar_em, q.id
                limit ${POR_VOLTA}
                for update skip locked)
        returning p.id::text as id, p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId",
                  p.pedido_por::text as "pedidoPor", p.situacao, p.encerrado_em is not null as encerrado`),
    );
    let feitos = 0;
    for (const p of pegos) {
      try {
        if (p.encerrado || (p.situacao !== 'nao_deu' && p.situacao !== 'vencido')) continue;
        const pessoa = await this.pessoa(p.tenantId, p.pedidoPor);
        if (!pessoa || pessoa.nivel !== 'presidente') continue;
        // Um pedido novo da loja depois deste (aberto ou respondido): o lembrete não tem mais sentido.
        const [novo] = linhas(
          await this.db.execute(sql`
            select 1 as ha from marketing_pedido_plano q, marketing_pedido_plano o
             where o.id = ${p.id}::uuid and q.tenant_id = o.tenant_id and q.unidade_id = o.unidade_id and q.cliente = o.cliente
               and q.criado_em > o.criado_em limit 1`),
        );
        if (novo) continue;
        if (!(await this.podeMandar(pessoa, { tenantId: p.tenantId, unidadeId: p.unidadeId, colaboradorId: p.pedidoPor, id: p.id, assunto: 'pedido_de_plano_lembrar' }))) continue;
        await this.numero.enviar(pessoa.telefone!, { texto: T.lembrar(p.situacao), botoes: botoesDoDesfecho(p.situacao, p.id, false) });
        feitos++;
      } catch (e: any) {
        this.logger.warn(`o "lembrar amanhã" do pedido de plano ${p.id} não saiu — ${e?.message ?? e}`);
      }
    }
    return feitos;
  }

  /**
   * D-PC-101: o plano pronto ainda sem aprovação, lembrado UMA vez no dia de decidir que o Liame mandou, depois das 9h da loja.
   * Aprovado = o resumo mais novo já mostra o plano novo como o de agora (o início dele). O dia que passou sem lembrete só se
   * marca (sai da fila); o pronto sem o dia de decidir nunca entra (`decidir_em` vazio, fora do índice — V84).
   */
  async lembrarNoDiaDeDecidir(soDaEmpresa?: string, agora: Date = new Date()): Promise<number> {
    const daEmpresa = soDaEmpresa ? sql`and q.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    // Só o que já chegou (o dia de decidir às 9h da loja, gravado com a resposta — `decidir_em`), pelo índice (V84): o que
    // ainda não chegou nunca fica na frente. A vez é a marca `lembrete_em`, gravada na MESMA instrução que escolhe, antes de
    // mandar (uma vez só, mesmo com duas rotinas — V129).
    const pegos = linhas(
      await this.db.execute(sql`
        update marketing_pedido_plano p set lembrete_em = clock_timestamp()
         where p.id in (
               select q.id from marketing_pedido_plano q
                where q.situacao = 'pronto' and q.lembrete_em is null and q.decidir_em is not null
                  and q.decidir_em <= ${agora.toISOString()}::timestamptz ${daEmpresa}
                order by q.decidir_em, q.id
                limit ${POR_VOLTA}
                for update skip locked)
        returning p.id::text as id, p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId", p.pedido_por::text as "pedidoPor",
                  p.resposta, p.encerrado_em is not null as encerrado, to_char(p.periodo_de, 'YYYY-MM-DD') as "periodoDe",
                  (select u.timezone from unidade u where u.id = p.unidade_id) as fuso`),
    );
    let feitos = 0;
    for (const p of pegos) {
      try {
        const decidir = typeof p.resposta?.plano?.decidir_ate === 'string' ? String(p.resposta.plano.decidir_ate) : null;
        // O dia que já passou sem lembrete (a marca desligada, a rotina parada) só sai da fila: nunca um lembrete atrasado.
        if (!decidir || decidir !== dataNoFusoDaLoja(agora, p.fuso) || p.encerrado) continue;
        const inicio = typeof p.resposta?.plano?.inicio === 'string' ? p.resposta.plano.inicio : p.periodoDe;
        const atual = (await this.blocosMaisNovos(p.tenantId, p.unidadeId))?.plano?.inicio;
        if (typeof atual === 'string' && atual >= inicio) continue; // o plano novo já é o de agora: aprovado
        const pessoa = await this.pessoa(p.tenantId, p.pedidoPor);
        if (!pessoa || pessoa.nivel !== 'presidente' || !(await this.liberado(p.tenantId, p.unidadeId))) continue;
        if (!(await this.podeMandar(pessoa, { tenantId: p.tenantId, unidadeId: p.unidadeId, colaboradorId: p.pedidoPor, id: p.id, assunto: 'pedido_de_plano_decidir' }))) continue;
        await this.numero.enviar(pessoa.telefone!, { texto: T.diaDeDecidir(inicio, p.resposta?.plano?.fim ?? null, linkDaResposta(p.resposta)) });
        feitos++;
      } catch (e: any) {
        this.logger.warn(`o lembrete do dia de decidir do pedido de plano ${p.id} não saiu — ${e?.message ?? e}`);
      }
    }
    return feitos;
  }
}
