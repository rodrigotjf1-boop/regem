import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { abrirChamado, juntarMensagem, type Emitir } from '../atendimento/abrir-chamado';
import { ehServidorLocal } from '../../common/modo';
import { horaNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { lojaFisicaDaEntrada } from '../../common/loja-lancamento';
import { pedidoJaPago } from '../../common/aviso-da-portaria';
import { chaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import {
  ajusteDaLinha,
  type AjusteDaRetirada,
  chaveDoCliente,
  classeDe,
  type Classe,
  COLUNAS_DO_AJUSTE,
  conferirPrazos,
  type Decisao,
  DIAS_QUE_CONTAM,
  HORAS_DA_ROTINA,
  lerMotivo,
  lerResposta,
  MINUTOS_A_MAIS,
  type Recusa,
  recusaDaRetirada,
  type Resposta,
  situacaoDe,
  type SituacaoDoCliente,
  sqlDesdeQuando,
  sqlEsperaOCliente,
  sqlPrazo,
  textoDaResposta,
  textoDoCaso,
} from './retirada-nao-buscada';

/* eslint-disable @typescript-eslint/no-explicit-any */

const rows = (r: any): any[] => r?.rows ?? r ?? [];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (d: unknown): string | null => (d == null ? null : new Date(d as any).toISOString());
const emReais = (v: unknown) => `R$ ${(Number(v) || 0).toFixed(2).replace('.', ',')}`;
const LOG_A_CADA_MS = 10 * 60_000;
/** O teto da lista de Clientes: passou disso, a tela diz que cortou. */
export const LIMITE_DA_LISTA = 1000;

/** A espera de um pedido pronto, como o cartão da Retirada precisa: a tela conta com o relógio dela. */
export type EsperaNaTela = {
  desde: string;
  prazo1Min: number;
  prazo2Min: number;
  avisadoEm: string | null;
  /** A mensagem saiu? null = não se aplica, ou ainda saindo. */
  avisoSaiu: boolean | null;
  guardadoAte: string | null;
  adiadoPor: 'cliente' | 'loja' | null;
  respondeu: Resposta | null;
  respondeuEm: string | null;
};

/** O cliente do pedido: quantos já deixou, a classe de agora e a que teria com mais um (o diálogo do cancelamento diz antes). */
export type ClienteNaTela = { pedidos: number; classe: Classe | null; comMaisUm: Classe | null };

/** O pedido que a rotina avisa ou leva ao Atendimento. */
export type PedidoEsperando = { id: string; tenantId: string };

export type LinhaDaLista = {
  chave: string;
  telefone: string;
  nome: string | null;
  clienteId: string | null;
  unidadeId: string | null;
  unidadeNome: string | null;
  situacao: 'bloqueado' | 'alerta' | 'atencao' | 'liberado';
  /** Decidido por uma pessoa (o motivo é o dela). */
  aMao: boolean;
  motivo: string | null;
  decididoPor: string | null;
  decididoEm: string | null;
  /** Os que contam agora, e a lista dos últimos (os que não contam mais também, pelo histórico). */
  pedidos: number;
  /** O bloqueado ainda retira pagando antes no Pix, nesta loja? */
  pagaAntes: boolean;
  historico: { id: string; numero: string | null; total: number; em: string; porNome: string | null; conta: boolean }[];
};

/**
 * A RETIRADA QUE NINGUÉM BUSCA (pedido do dono, 26/12/2026; mig 629; `retirada-nao-buscada.ts`). Quem escreve a espera é só a
 * nuvem (a rotina do delivery, o WhatsApp, o "Esperar mais 10 min" que a loja pede); a marca do pedido e a decisão sobre o cliente
 * nascem dos dois lados. Sem depender do delivery, do WhatsApp nem do atendimento: eles é que chamam aqui.
 */
@Injectable()
export class RetiradaNaoBuscadaService {
  private readonly logger = new Logger('RetiradaNaoBuscada');
  private logadoEm = 0;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  // ===================== Ajustes (cardapio_config da loja; sem linha dela, a da empresa) =====================

  private async linhaDoAjuste(tenantId: string, unidadeId: string | null) {
    const r = rows(
      await this.db.execute(sql`
        select id, unidade_id, ${sql.raw(Object.values(COLUNAS_DO_AJUSTE).join(', '))}
          from cardapio_config
         where tenant_id = ${tenantId}::uuid
           and (${unidadeId && UUID.test(unidadeId) ? sql`unidade_id = ${unidadeId}::uuid or ` : sql``}unidade_id is null)
         order by (unidade_id is null), id
         limit 1`),
    );
    return r[0] ?? null;
  }

  async ajusteDaLoja(tenantId: string, unidadeId: string | null): Promise<AjusteDaRetirada> {
    return ajusteDaLinha(await this.linhaDoAjuste(tenantId, unidadeId));
  }

  async ajustes(tenantId: string, unidadeId: string | null): Promise<AjusteDaRetirada & { temCardapio: boolean }> {
    const row = await this.linhaDoAjuste(tenantId, unidadeId);
    return { ...ajusteDaLinha(row), temCardapio: !!row };
  }

  /** O que a rota confere ANTES de gravar qualquer grupo dos ajustes (V86): há onde gravar, e os prazos fecham com os gravados. */
  async conferirAjustes(tenantId: string, unidadeId: string | null, parcial: Partial<AjusteDaRetirada>): Promise<void> {
    if (!Object.keys(parcial).length) return;
    const row = await this.linhaDoAjuste(tenantId, unidadeId);
    if (!row)
      throw new BadRequestException(
        'A loja ainda não tem cardápio online: estes ajustes moram nele (Delivery › Configurações › Cardápio).',
      );
    conferirPrazos({ ...ajusteDaLinha(row), ...parcial });
  }

  /** Grava só os campos que mudaram e só as colunas deles; de quê para quê fica na auditoria. */
  async salvarAjustes(user: AuthUser, unidadeId: string | null, parcial: Partial<AjusteDaRetirada>): Promise<void> {
    await this.conferirAjustes(user.tenantId, unidadeId, parcial);
    const row = await this.linhaDoAjuste(user.tenantId, unidadeId);
    if (!row) return;
    const antes = ajusteDaLinha(row);
    const mudou = (Object.keys(parcial) as (keyof AjusteDaRetirada)[]).filter((k) => parcial[k] !== antes[k]);
    if (!mudou.length) return;
    const sets = mudou.map((k) => sql`${sql.raw(COLUNAS_DO_AJUSTE[k])} = ${parcial[k] as any}`);
    await this.db.execute(sql`
      update cardapio_config set ${sql.join(sets, sql`, `)}, updated_at = now()
       where id = ${row.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      unidadeId: row.unidade_id ?? null,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao: 'ajustou_retirada_nao_buscada',
      origem: 'atendimento',
      entidadeTipo: 'cardapio_config',
      entidadeId: row.id,
      detalhe: {
        de: Object.fromEntries(mudou.map((k) => [k, antes[k]])),
        para: Object.fromEntries(mudou.map((k) => [k, parcial[k]])),
      },
    });
  }

  // ===================== A espera (o contador do cartão) =====================

  /** A config que vale para o pedido `p`: a da loja dele, senão a da empresa; a de OUTRA filial nunca (V59). */
  private sqlConfig(): SQL {
    return sql`left join lateral (
        select k.* from cardapio_config k
         where k.tenant_id = p.tenant_id and (k.unidade_id is not distinct from p.unidade_id or k.unidade_id is null)
         order by (k.unidade_id is not distinct from p.unidade_id) desc, k.id
         limit 1) c on true`;
  }

  private logar(msg: string) {
    const agora = Date.now();
    if (agora - this.logadoEm < LOG_A_CADA_MS) return;
    this.logadoEm = agora;
    this.logger.warn(msg);
  }

  private esperaDaLinha(l: any): EsperaNaTela {
    return {
      desde: iso(l.desde) as string,
      prazo1Min: Number(l.prazo1),
      prazo2Min: Number(l.prazo2),
      avisadoEm: iso(l.avisado_em),
      avisoSaiu: l.aviso_saiu ?? null,
      guardadoAte: iso(l.guardado_ate),
      adiadoPor: l.adiado_por === 'cliente' || l.adiado_por === 'loja' ? l.adiado_por : null,
      respondeu: l.respondeu === 'a_caminho' || l.respondeu === 'nao_vou' ? l.respondeu : null,
      respondeuEm: iso(l.respondeu_em),
    };
  }

  /** A espera dos pedidos prontos da lista, numa consulta só. Leitura de apoio: falhando, a Retirada segue sem o contador (V11). */
  async esperas(tenantId: string, pedidoIds: string[]): Promise<Map<string, EsperaNaTela>> {
    const mapa = new Map<string, EsperaNaTela>();
    const ids = [...new Set(pedidoIds.map(String).filter((x) => UUID.test(x)))];
    if (!ids.length) return mapa;
    try {
      for (const l of rows(
        await this.db.execute(sql`
          select p.id, ${sqlDesdeQuando('p', 'c')} as desde, ${sqlPrazo('c', 1)} as prazo1, ${sqlPrazo('c', 2)} as prazo2,
                 e.avisado_em, e.aviso_saiu, e.guardado_ate, e.adiado_por, e.respondeu, e.respondeu_em
            from pedido_externo p
            ${this.sqlConfig()}
            left join retirada_espera e on e.id = p.id and e.tenant_id = p.tenant_id
           where p.tenant_id = ${tenantId}::uuid and p.id = any(${`{${ids.join(',')}}`}::uuid[])
             and ${sqlEsperaOCliente('p')}`),
      ))
        mapa.set(String(l.id), this.esperaDaLinha(l));
    } catch (e: any) {
      this.logar(`Retirada sem o contador da espera (${e?.code ?? e?.message ?? e})`);
    }
    return mapa;
  }

  // ===================== Quem não busca (a conta e a decisão) =====================

  /** A situação de cada (telefone, loja), numa consulta só. A chave do mapa é `chave|loja`. */
  private async lerSituacoes(tenantId: string, pares: { chave: string; loja: string | null }[]): Promise<Map<string, SituacaoDoCliente>> {
    const mapa = new Map<string, SituacaoDoCliente>();
    const unicos = [...new Map(pares.map((p) => [`${p.chave}|${p.loja ?? ''}`, p])).values()].filter((p) => /^\d+$/.test(p.chave));
    if (!unicos.length) return mapa;
    const lidas = rows(
      await this.db.execute(sql`
        select k.chave, k.loja, d.situacao, d.motivo, d.em, d.por_nome,
               (select count(*) from retirada_nao_buscada m
                 where m.tenant_id = ${tenantId}::uuid and m.telefone_chave = k.chave
                   and (k.loja is null or m.unidade_id = k.loja or m.unidade_id is null)
                   and m.em > greatest(now() - make_interval(days => ${DIAS_QUE_CONTAM}::int),
                                       case when d.situacao = 'liberado' then d.em end))::int as pedidos
          from unnest(${`{${unicos.map((p) => p.chave).join(',')}}`}::text[],
                      ${`{${unicos.map((p) => (p.loja && UUID.test(p.loja) ? p.loja : 'NULL')).join(',')}}`}::uuid[]) as k(chave, loja)
          left join lateral (
            select x.situacao, x.motivo, x.em, x.por_nome from retirada_cliente x
             where x.tenant_id = ${tenantId}::uuid and x.telefone_chave = k.chave
               and (k.loja is null or x.unidade_id = k.loja or x.unidade_id is null)
             order by x.em desc, x.id limit 1) d on true`),
    );
    const ajustes = new Map<string, AjusteDaRetirada>();
    for (const l of lidas) {
      const loja = l.loja ? String(l.loja) : null;
      if (!ajustes.has(loja ?? '')) ajustes.set(loja ?? '', await this.ajusteDaLoja(tenantId, loja));
      const d: Decisao | null = l.situacao
        ? { situacao: l.situacao === 'bloqueado' ? 'bloqueado' : 'liberado', motivo: l.motivo ?? null, em: iso(l.em) as string, porNome: l.por_nome ?? null }
        : null;
      mapa.set(`${l.chave}|${loja ?? ''}`, situacaoDe(Number(l.pedidos), d, ajustes.get(loja ?? '') as AjusteDaRetirada));
    }
    return mapa;
  }

  async situacaoDoTelefone(tenantId: string, unidadeId: string | null, telefone: unknown): Promise<SituacaoDoCliente> {
    const nada: SituacaoDoCliente = { pedidos: 0, classe: null, aMao: false, motivo: null };
    const chave = chaveTelefone(telefone);
    if (!chave) return nada;
    return (await this.lerSituacoes(tenantId, [{ chave, loja: unidadeId }])).get(`${chave}|${unidadeId ?? ''}`) ?? nada;
  }

  /** O cliente de cada pedido da lista. Leitura de apoio: falhando, a lista segue sem a marca. */
  async clientesDosPedidos(
    tenantId: string,
    pedidos: { id: string; unidadeId?: string | null; canal?: unknown; raw?: unknown; clienteTelefone?: string | null }[],
  ): Promise<Map<string, ClienteNaTela>> {
    const saida = new Map<string, ClienteNaTela>();
    const pares = pedidos.flatMap((p) => {
      const chave = chaveDoCliente(p);
      return chave ? [{ id: String(p.id), chave, loja: p.unidadeId ?? null }] : [];
    });
    if (!pares.length) return saida;
    try {
      const mapa = await this.lerSituacoes(tenantId, pares);
      const ajustes = new Map<string, AjusteDaRetirada>();
      for (const p of pares) {
        const s = mapa.get(`${p.chave}|${p.loja ?? ''}`);
        if (!s) continue;
        if (!ajustes.has(p.loja ?? '')) ajustes.set(p.loja ?? '', await this.ajusteDaLoja(tenantId, p.loja));
        saida.set(p.id, {
          pedidos: s.pedidos,
          classe: s.classe,
          comMaisUm: s.aMao ? 'bloqueado' : classeDe(s.pedidos + 1, ajustes.get(p.loja ?? '') as AjusteDaRetirada),
        });
      }
    } catch (e: any) {
      this.logar(`Retirada sem a conta de quem não busca (${e?.code ?? e?.message ?? e})`);
    }
    return saida;
  }

  /**
   * O cliente bloqueado quer retirar? `null` = pode. Uma regra só para o cardápio online e o atendente (V169). Falha de leitura
   * nunca impede a venda: vai ao log e o pedido segue. `temPix` só é conferido para quem está bloqueado.
   */
  async recusa(
    tenantId: string,
    unidadeId: string | null,
    telefone: unknown,
    o: { pagaAntes: boolean; provado: boolean; temPix: () => Promise<boolean>; temEntrega: boolean },
  ): Promise<Recusa | null> {
    try {
      const s = await this.situacaoDoTelefone(tenantId, unidadeId, telefone);
      if (s.classe !== 'bloqueado') return null;
      return recusaDaRetirada(s, await this.ajusteDaLoja(tenantId, unidadeId), { ...o, temPix: await o.temPix() });
    } catch (e: any) {
      this.logger.warn(`bloqueio da retirada não conferido (o pedido segue): ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * A marca do pedido cancelado porque o cliente não veio, na TRANSAÇÃO do cancelamento. Uma por pedido (o id é o dele): cancelar
   * dos dois lados dá a mesma linha.
   */
  async marcar(
    tx: any,
    p: {
      tenantId: string;
      pedido: { id: string; unidadeId?: string | null; clienteTelefone?: string | null; clienteId?: string | null; displayId?: string | null; numero?: number | null; total?: unknown; canal?: string | null };
      por: { id: string | null; nome: string | null };
    },
  ): Promise<void> {
    const n = p.pedido.displayId ?? (p.pedido.numero != null ? String(p.pedido.numero) : null);
    await tx.execute(sql`
      insert into retirada_nao_buscada (id, tenant_id, unidade_id, telefone_chave, cliente_id, numero, total, canal, em, por_id, por_nome)
      values (${p.pedido.id}::uuid, ${p.tenantId}::uuid, ${p.pedido.unidadeId ?? null}::uuid, ${chaveDoCliente(p.pedido)},
              ${p.pedido.clienteId ?? null}::uuid, ${n}, ${String(Number(p.pedido.total) || 0)}::numeric, ${p.pedido.canal ?? null}, now(),
              ${p.por.id && UUID.test(p.por.id) ? p.por.id : null}::uuid, ${p.por.nome})
      on conflict (id) do nothing`);
  }

  // ===================== Clientes › Retiradas não buscadas =====================

  async lista(tenantId: string, unidadeId: string | null): Promise<{ linhas: LinhaDaLista[]; cortada: boolean; dias: number }> {
    const loja = (a: string) => (unidadeId ? sql`and (${sql.raw(a)}.unidade_id = ${unidadeId}::uuid or ${sql.raw(a)}.unidade_id is null)` : sql``);
    const lidas = rows(
      await this.db.execute(sql`
        with m as (
          select m.*, (m.em > now() - make_interval(days => ${DIAS_QUE_CONTAM}::int)) as no_prazo
            from retirada_nao_buscada m
           where m.tenant_id = ${tenantId}::uuid and m.telefone_chave is not null ${loja('m')}
        ), d as (
          select d.* from retirada_cliente d where d.tenant_id = ${tenantId}::uuid ${loja('d')}
        ), k as (
          select telefone_chave as chave, unidade_id as loja from m where no_prazo
          union
          select telefone_chave, unidade_id from d
        )
        select k.chave, k.loja, u.nome as unidade_nome, d.situacao, d.motivo, d.em as decidido_em, d.por_nome as decidido_por,
               h.historico, h.cliente_id, h.ultimo, coalesce(cl.nome, cl2.nome) as nome, coalesce(cl.id, cl2.id) as cadastro
          from k
          left join unidade u on u.id = k.loja and u.tenant_id = ${tenantId}::uuid
          left join lateral (select * from d where d.telefone_chave = k.chave and d.unidade_id is not distinct from k.loja
                              order by d.em desc, d.id limit 1) d on true
          left join lateral (
            select jsonb_agg(jsonb_build_object('id', x.id, 'numero', x.numero, 'total', x.total, 'em', x.em, 'porNome', x.por_nome,
                                                'conta', x.no_prazo and (d.situacao is distinct from 'liberado' or x.em > d.em))
                             order by x.em desc, x.id) as historico,
                   (array_agg(x.cliente_id order by x.em desc, x.id) filter (where x.cliente_id is not null))[1] as cliente_id,
                   max(x.em) as ultimo,
                   count(*) filter (where x.no_prazo and (d.situacao is distinct from 'liberado' or x.em > d.em)) as contam
              from m x where x.telefone_chave = k.chave and x.unidade_id is not distinct from k.loja) h on true
          left join cliente cl on cl.id = h.cliente_id and cl.tenant_id = ${tenantId}::uuid
          left join lateral (select c.id, c.nome from cliente c
                              where cl.id is null and c.tenant_id = ${tenantId}::uuid and c.telefone in (k.chave, '55' || k.chave)
                              order by c.id limit 1) cl2 on true
         -- O corte nunca deixa um bloqueado de fora (V39): os bloqueados à mão e quem tem mais pedidos sem buscar vêm antes.
         order by coalesce(d.situacao = 'bloqueado', false) desc, h.contam desc, greatest(h.ultimo, d.em) desc nulls last, k.chave, k.loja
         limit ${LIMITE_DA_LISTA + 1}`),
    );
    const cortada = lidas.length > LIMITE_DA_LISTA;
    const ajustes = new Map<string, AjusteDaRetirada>();
    const linhas: LinhaDaLista[] = [];
    // Na tela, o que aconteceu por último vem primeiro.
    const quando = (l: any) => Math.max(new Date(l.ultimo ?? 0).getTime(), new Date(l.decidido_em ?? 0).getTime());
    for (const l of lidas.slice(0, LIMITE_DA_LISTA).sort((a, b) => quando(b) - quando(a))) {
      const lojaDaLinha = l.loja ? String(l.loja) : null;
      if (!ajustes.has(lojaDaLinha ?? '')) ajustes.set(lojaDaLinha ?? '', await this.ajusteDaLoja(tenantId, lojaDaLinha));
      const aj = ajustes.get(lojaDaLinha ?? '') as AjusteDaRetirada;
      const historico = ((l.historico ?? []) as any[]).map((x) => ({
        id: String(x.id),
        numero: x.numero ?? null,
        total: Number(x.total) || 0,
        em: iso(x.em) as string,
        porNome: x.porNome ?? null,
        conta: x.conta === true,
      }));
      const contam = historico.filter((x) => x.conta).length;
      const d: Decisao | null = l.situacao
        ? { situacao: l.situacao === 'bloqueado' ? 'bloqueado' : 'liberado', motivo: l.motivo ?? null, em: iso(l.decidido_em) as string, porNome: l.decidido_por ?? null }
        : null;
      const s = situacaoDe(contam, d, aj);
      linhas.push({
        chave: String(l.chave),
        telefone: String(l.chave),
        nome: l.nome ?? null,
        clienteId: l.cadastro ? String(l.cadastro) : null,
        unidadeId: lojaDaLinha,
        unidadeNome: l.unidade_nome ?? null,
        situacao: s.classe ?? 'liberado',
        aMao: s.aMao || (!s.classe && d?.situacao === 'liberado'),
        motivo: d?.motivo ?? null,
        decididoPor: d?.porNome ?? null,
        decididoEm: d?.em ?? null,
        pedidos: contam,
        pagaAntes: aj.bloqueadoPagaAntes,
        historico: historico.slice(0, 30),
      });
    }
    return { linhas, cortada, dias: DIAS_QUE_CONTAM };
  }

  /** "Liberar" e "Bloquear" (RS-9): gerente e presidente, com o motivo. Liberado, a contagem recomeça daqui. */
  async decidir(
    user: AuthUser,
    unidadeAtual: string | null,
    dto: { telefone?: unknown; unidadeId?: unknown; situacao?: unknown; motivo?: unknown } | null,
  ): Promise<{ ok: true; situacao: 'liberado' | 'bloqueado' }> {
    if (user.categoria !== 'presidente' && user.categoria !== 'gerente')
      throw new ForbiddenException('Só o gerente e o presidente liberam ou bloqueiam um cliente.');
    const situacao = dto?.situacao;
    if (situacao !== 'liberado' && situacao !== 'bloqueado') throw new BadRequestException('Diga se é para liberar ou bloquear.');
    const motivo = lerMotivo(dto?.motivo);
    const chave = chaveTelefone(dto?.telefone);
    if (!chave || chave.length < 10) throw new BadRequestException('O cliente precisa de um telefone com DDD.');
    // A loja da linha escolhida na lista; quem está preso a uma loja só decide a dela.
    const pedida = typeof dto?.unidadeId === 'string' && UUID.test(dto.unidadeId) ? dto.unidadeId : null;
    if (pedida && unidadeAtual && pedida !== unidadeAtual) throw new ForbiddenException('Esta decisão é de outra loja.');
    if (pedida) {
      const existe = rows(await this.db.execute(sql`select 1 from unidade where id = ${pedida}::uuid and tenant_id = ${user.tenantId}::uuid`));
      if (!existe.length) throw new NotFoundException('Loja não encontrada.');
    }
    const loja = pedida ?? (await lojaFisicaDaEntrada(this.db, user.tenantId, unidadeAtual, 'decidir sobre o cliente').catch(() => {
      throw new BadRequestException('Escolha a loja no topo da tela: o bloqueio vale por loja.');
    }));
    const id = uuidDeChave('retirada-cliente', user.tenantId, loja, chave);
    const nome = user.nome?.trim() || null;
    await this.db.execute(sql`
      insert into retirada_cliente (id, tenant_id, unidade_id, telefone_chave, situacao, motivo, em, por_id, por_nome)
      values (${id}::uuid, ${user.tenantId}::uuid, ${loja}::uuid, ${chave}, ${situacao}, ${motivo}, now(), ${user.colaboradorId}::uuid, ${nome})
      on conflict (id) do update set situacao = excluded.situacao, motivo = excluded.motivo, em = excluded.em,
        por_id = excluded.por_id, por_nome = excluded.por_nome
      where retirada_cliente.tenant_id = excluded.tenant_id`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      unidadeId: loja,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'cliente',
      acao: situacao === 'liberado' ? 'liberou_cliente_para_retirada' : 'bloqueou_cliente_para_retirada',
      origem: 'clientes',
      entidadeTipo: 'retirada_cliente',
      entidadeId: id,
      // O motivo e o telefone ficam na decisão (`entidadeId`), que sai quando a pessoa pede: a trilha, que não se apaga, leva só o tamanho.
      detalhe: { letras: motivo.length },
    });
    return { ok: true, situacao };
  }

  // ===================== A rotina da nuvem (o aviso, o caso, o caso que se resolve) =====================

  /** Os pedidos do cardápio online e do WhatsApp que passaram do primeiro prazo sem aviso, nas lojas que ligaram (RS-3). */
  async paraAvisar(limite: number, soDaEmpresa?: string): Promise<PedidoEsperando[]> {
    return rows(
      await this.db.execute(sql`
        select p.id, p.tenant_id from pedido_externo p ${this.sqlConfig()}
         where ${this.sqlDaRotina(soDaEmpresa)} and c.retirada_avisa_cliente
           and p.canal = 'cardapio' and p.cliente_telefone is not null
           and ${sqlDesdeQuando('p', 'c')} + make_interval(mins => ${sqlPrazo('c', 1)}) <= now()
           and not exists (select 1 from retirada_espera e where e.id = p.id and (e.avisado_em is not null or e.caso_em is not null))
         order by p.pronto_em, p.id limit ${limite}`),
    ).map((l) => ({ id: String(l.id), tenantId: String(l.tenant_id) }));
  }

  /** Esperando o cliente, sem "Cheguei", e pronto há poucas horas (o esquecido de ontem não acorda ninguém). */
  private sqlDaRotina(soDaEmpresa?: string): SQL {
    return sql`${sqlEsperaOCliente('p')} ${soDaEmpresa ? sql`and p.tenant_id = ${soDaEmpresa}::uuid` : sql``}
      and p.pronto_em > now() - interval '2 days'
      and ${sqlDesdeQuando('p', 'c')} > now() - make_interval(hours => ${HORAS_DA_ROTINA}::int)
      and not exists (select 1 from pedido_chegada ch where ch.id = p.id)`;
  }

  /**
   * Pega a vez do aviso ANTES de mandar (duas réplicas, um aviso só) e confere o pedido de novo na mesma gravação. Devolve até
   * quando ele fica guardado — nunca menos que o intervalo entre os dois prazos a partir de agora —, ou null se não é mais a vez.
   */
  async pegarAviso(p: PedidoEsperando): Promise<{ ate: Date } | null> {
    const l = rows(
      await this.db.execute(sql`
        insert into retirada_espera (id, tenant_id, unidade_id, avisado_em, guardado_ate)
        select p.id, p.tenant_id, p.unidade_id, now(),
               greatest(${sqlDesdeQuando('p', 'c')} + make_interval(mins => ${sqlPrazo('c', 2)}),
                        now() + make_interval(mins => ${sqlPrazo('c', 2)} - ${sqlPrazo('c', 1)}))
          from pedido_externo p ${this.sqlConfig()}
         where p.id = ${p.id}::uuid and p.tenant_id = ${p.tenantId}::uuid and ${sqlEsperaOCliente('p')}
           and not exists (select 1 from pedido_chegada ch where ch.id = p.id)
        on conflict (id) do update set avisado_em = excluded.avisado_em,
          guardado_ate = greatest(retirada_espera.guardado_ate, excluded.guardado_ate)
        where retirada_espera.avisado_em is null
        returning guardado_ate`),
    )[0];
    return l ? { ate: new Date(l.guardado_ate) } : null;
  }

  async gravarSaida(p: PedidoEsperando, saiu: boolean): Promise<void> {
    await this.db.execute(sql`
      update retirada_espera set aviso_saiu = ${saiu} where id = ${p.id}::uuid and tenant_id = ${p.tenantId}::uuid`);
  }

  /** Os que passaram do segundo prazo (ou do que o cliente ou a loja esticou), em todos os canais menos o totem (RS-6). */
  async paraAbrirCaso(limite: number, soDaEmpresa?: string): Promise<PedidoEsperando[]> {
    return rows(
      await this.db.execute(sql`
        select p.id, p.tenant_id from pedido_externo p ${this.sqlConfig()}
          left join retirada_espera e on e.id = p.id and e.tenant_id = p.tenant_id
         where ${this.sqlDaRotina(soDaEmpresa)} and c.retirada_abre_caso and e.caso_em is null
           and greatest(${sqlDesdeQuando('p', 'c')} + make_interval(mins => ${sqlPrazo('c', 2)}), e.guardado_ate) <= now()
         order by p.pronto_em, p.id limit ${limite}`),
    ).map((l) => ({ id: String(l.id), tenantId: String(l.tenant_id) }));
  }

  /**
   * O caso no Atendimento, um por pedido: a vez é pega na gravação; se o caso não abrir, ela volta e a próxima volta tenta de novo.
   * O caso não cala o atendente virtual: o cliente que responde continua sendo atendido.
   */
  async abrirCaso(emitir: Emitir, p: PedidoEsperando): Promise<boolean> {
    const vez = rows(
      await this.db.execute(sql`
        insert into retirada_espera (id, tenant_id, unidade_id, caso_em)
        select p.id, p.tenant_id, p.unidade_id, now() from pedido_externo p
         where p.id = ${p.id}::uuid and p.tenant_id = ${p.tenantId}::uuid and ${sqlEsperaOCliente('p')}
        on conflict (id) do update set caso_em = excluded.caso_em where retirada_espera.caso_em is null
        returning id`),
    );
    if (!vez.length) return false;
    try {
      const ped = await this.pedidoDoCaso(p);
      if (!ped) return false;
      const chave = chaveDoCliente({ canal: ped.canal, raw: ped.raw, clienteTelefone: ped.cliente_telefone });
      const vezes = chave ? (await this.situacaoDoTelefone(p.tenantId, ped.unidade_id ?? null, chave)).pedidos : 0;
      await abrirChamado(
        this.db,
        emitir,
        p.tenantId,
        ped.unidade_id ?? null,
        {
          tipo: 'retirada',
          cliente: ped.cliente_nome ?? undefined,
          telefone: ped.cliente_telefone ?? undefined,
          pedidoNumero: this.numeroDe(ped) ?? undefined,
          pedidoId: p.id,
          mensagem: this.mensagemDoCaso(ped, vezes),
          // O pedido do cardápio online ou do robô: a conversa é a do WhatsApp da loja, e o caso abre com ela.
          canal: ped.canal === 'cardapio' ? 'whatsapp' : String(ped.canal ?? ''),
          naoCala: true,
        },
        null,
      );
      return true;
    } catch (e: any) {
      await this.db
        .execute(sql`update retirada_espera set caso_em = null where id = ${p.id}::uuid and tenant_id = ${p.tenantId}::uuid`)
        .catch((x: any) => this.logger.error(`caso da retirada ${p.id}: a vez não voltou — ${x?.message ?? x}`));
      this.logger.warn(`caso da retirada do pedido ${p.id} não abriu (tenta de novo): ${e?.message ?? e}`);
      return false;
    }
  }

  private numeroDe = (l: any): string | null => (l.display_id != null ? String(l.display_id) : l.numero != null ? String(l.numero) : null);

  private async pedidoDoCaso(p: PedidoEsperando): Promise<any | null> {
    return (
      rows(
        await this.db.execute(sql`
          select p.*, floor(extract(epoch from (now() - ${sqlDesdeQuando('p', 'c')})) / 60)::int as minutos,
                 e.avisado_em, e.aviso_saiu, e.respondeu
            from pedido_externo p ${this.sqlConfig()}
            left join retirada_espera e on e.id = p.id and e.tenant_id = p.tenant_id
           where p.id = ${p.id}::uuid and p.tenant_id = ${p.tenantId}::uuid`),
      )[0] ?? null
    );
  }

  private mensagemDoCaso(ped: any, vezes: number): string {
    return textoDoCaso({
      numero: this.numeroDe(ped),
      minutos: Math.max(0, Number(ped.minutos) || 0),
      avisoSaiu: ped.avisado_em ? (ped.aviso_saiu ?? null) : null,
      avisadoAs: ped.avisado_em ? horaNoFuso(new Date(ped.avisado_em)) : null,
      respondeu: ped.respondeu === 'a_caminho' || ped.respondeu === 'nao_vou' ? ped.respondeu : null,
      pago: this.pago(ped),
      total: emReais(ped.total),
      vezes,
    });
  }

  /** A linha crua do pedido: a régua do valor na porta lê os dois formatos de nome. */
  private pago = (l: any): boolean => pedidoJaPago(l);

  /** O caso cujo pedido foi entregue ou cancelado, ou cujo cliente chegou, se resolve sozinho. Devolve quantos. */
  async resolverOsQueAcabaram(emitir: Emitir, soDaEmpresa?: string): Promise<number> {
    const feitos = rows(
      await this.db.execute(sql`
        update atendimento_chamado ch set status = 'resolvido', resolvido_em = now(), aguardando_desde = null
          from pedido_externo p
         where ch.tipo = 'retirada' and ch.status = 'aberto' and p.id = ch.pedido_id and p.tenant_id = ch.tenant_id
           ${soDaEmpresa ? sql`and ch.tenant_id = ${soDaEmpresa}::uuid` : sql``}
           and (p.status <> 'pronto' or p.tipo <> 'retirada' or p.deleted_at is not null
                or exists (select 1 from pedido_chegada c where c.id = p.id))
        returning ch.id, ch.tenant_id`),
    );
    for (const f of feitos) emitir('atendimento.mudou', { tenantId: String(f.tenant_id), id: String(f.id), motivo: 'resolveu' });
    return feitos.length;
  }

  // ===================== "Esperar mais 10 min" =====================

  /** A loja decide esperar mais. No servidor da loja pede à nuvem, que é quem escreve a espera; sem internet, diz que não mudou. */
  async esperarMais(
    emitir: Emitir,
    tenantId: string,
    pedidoId: string,
    quem: { id: string | null; unidadeId: string | null },
  ): Promise<{ ok: true; guardadoAte: string }> {
    if (!UUID.test(String(pedidoId ?? ''))) throw new NotFoundException('Pedido não encontrado.');
    if (ehServidorLocal()) return this.pedirMaisANuvem(pedidoId, quem.id);
    const l = rows(
      await this.db.execute(sql`
        insert into retirada_espera (id, tenant_id, unidade_id, guardado_ate, adiado_por)
        select p.id, p.tenant_id, p.unidade_id, now() + make_interval(mins => ${MINUTOS_A_MAIS}::int), 'loja' from pedido_externo p
         where p.id = ${pedidoId}::uuid and p.tenant_id = ${tenantId}::uuid and ${sqlEsperaOCliente('p')}
           ${quem.unidadeId ? sql`and (p.unidade_id = ${quem.unidadeId}::uuid or p.unidade_id is null)` : sql``}
        on conflict (id) do update set adiado_por = 'loja', caso_em = null,
          guardado_ate = greatest(retirada_espera.guardado_ate, excluded.guardado_ate)
        returning guardado_ate`),
    )[0];
    if (!l) throw new BadRequestException('Este pedido não está mais esperando o cliente.');
    // O caso aberto sai da fila; passado o novo prazo, a rotina abre outro.
    const casos = rows(
      await this.db.execute(sql`
        update atendimento_chamado set status = 'resolvido', resolvido_em = now(), aguardando_desde = null,
               resolvido_por_id = (select co.id from colaborador co
                                    where co.id = ${quem.id && UUID.test(quem.id) ? quem.id : null}::uuid and co.tenant_id = ${tenantId}::uuid)
         where tenant_id = ${tenantId}::uuid and pedido_id = ${pedidoId}::uuid and tipo = 'retirada' and status = 'aberto'
        returning id`),
    );
    for (const c of casos) emitir('atendimento.mudou', { tenantId, id: String(c.id), motivo: 'resolveu' });
    return { ok: true, guardadoAte: iso(l.guardado_ate) as string };
  }

  private async pedirMaisANuvem(pedidoId: string, quemId: string | null): Promise<{ ok: true; guardadoAte: string }> {
    const falhou = (motivo: string) => {
      this.logger.warn(`"esperar mais" do pedido ${pedidoId} não chegou à nuvem: ${motivo}`);
      return new ServiceUnavailableException('Não consegui falar com a nuvem agora: o prazo deste pedido não mudou. Tente de novo.');
    };
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!nuvem || !token) throw falhou('sem CLOUD_API/SYNC_TOKEN');
    let res: Response;
    try {
      res = await fetch(`${nuvem}/delivery/retirada/esperar/loja`, {
        method: 'POST',
        headers: { 'x-sync-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({ pedidoId, quemId }),
        signal: AbortSignal.timeout(8_000),
      });
    } catch (e: any) {
      throw falhou(e?.cause?.code ?? e?.name ?? String(e));
    }
    const j: any = await res.json().catch(() => null);
    if (res.status === 400) throw new BadRequestException(j?.error?.message ?? j?.message ?? 'Este pedido não está mais esperando o cliente.');
    if (!res.ok || typeof j?.guardadoAte !== 'string') throw falhou(`HTTP ${res.status}`);
    // A cópia de cá mostra na hora; a linha da nuvem desce pelo sync e vence.
    return { ok: true, guardadoAte: j.guardadoAte };
  }

  // ===================== A resposta do cliente pelo WhatsApp =====================

  /**
   * O portão da resposta ao aviso, antes do robô (ligado ou não) e da pausa: só de quem RECEBEU o aviso e ainda não buscou. Quem
   * já respondeu e escreve de novo segue para o atendente; o toque repetido no botão ouve a mesma resposta.
   */
  async porWhatsapp(
    emitir: Emitir,
    d: { tenantId: string; telefone: string; texto: unknown; opcaoId?: string | null },
  ): Promise<{ tratou: boolean; responder?: string; pedidoIds?: string[] }> {
    const resposta = lerResposta(d.texto, d.opcaoId);
    if (!resposta) return { tratou: false };
    const chave = chaveTelefone(d.telefone);
    if (!chave) return { tratou: false };
    const pedidos = rows(
      await this.db.execute(sql`
        select p.*, e.respondeu, e.guardado_ate, c.cheguei_ativo
          from retirada_espera e
          join pedido_externo p on p.id = e.id and p.tenant_id = e.tenant_id ${this.sqlConfig()}
         where e.tenant_id = ${d.tenantId}::uuid and e.avisado_em > now() - make_interval(hours => ${HORAS_DA_ROTINA}::int)
           and ${sqlEsperaOCliente('p')} and ${sqlChaveTelefone(sql`p.cliente_telefone`)} = ${chave}
         order by e.avisado_em desc, p.id limit 5`),
    );
    if (!pedidos.length) return { tratou: false };
    const novos = pedidos.filter((p) => p.respondeu !== resposta);
    if (!novos.length && !d.opcaoId) return { tratou: false };
    let ate: Date | null = pedidos[0].guardado_ate ? new Date(pedidos[0].guardado_ate) : null;
    for (const p of novos) {
      const l = rows(
        await this.db.execute(sql`
          update retirada_espera set respondeu = ${resposta}, respondeu_em = now()
                 ${
                   resposta === 'a_caminho'
                     ? sql`, guardado_ate = case when adiado_por = 'cliente' then guardado_ate
                              else greatest(guardado_ate, now() + make_interval(mins => ${MINUTOS_A_MAIS}::int)) end,
                            adiado_por = 'cliente'`
                     : sql``
                 }
           where id = ${p.id}::uuid and tenant_id = ${d.tenantId}::uuid and respondeu is distinct from ${resposta}
          returning guardado_ate`),
      )[0];
      if (!l) continue;
      if (p === pedidos[0]) ate = l.guardado_ate ? new Date(l.guardado_ate) : ate;
      await this.contarNoCaso(emitir, { id: String(p.id), tenantId: d.tenantId }, resposta);
    }
    return {
      tratou: true,
      pedidoIds: pedidos.map((p) => String(p.id)),
      responder: textoDaResposta({
        resposta,
        ate: ate && !this.pago(pedidos[0]) ? horaNoFuso(ate) : null,
        cheguei: pedidos[0].cheguei_ativo === true,
      }),
    };
  }

  /** A resposta no caso já aberto do pedido; "não vou buscar" sem caso abre um na hora, para uma pessoa resolver. */
  private async contarNoCaso(emitir: Emitir, p: PedidoEsperando, resposta: Resposta): Promise<void> {
    const aberto = rows(
      await this.db.execute(sql`
        select id, mensagem from atendimento_chamado
         where tenant_id = ${p.tenantId}::uuid and pedido_id = ${p.id}::uuid and tipo = 'retirada' and status = 'aberto'
         order by criado_em desc limit 1`),
    )[0];
    if (aberto) {
      const frase = resposta === 'nao_vou' ? 'O cliente respondeu que não vai buscar.' : 'O cliente respondeu que está a caminho.';
      await this.db.execute(sql`
        update atendimento_chamado set mensagem = ${juntarMensagem(aberto.mensagem, frase)}
         where id = ${aberto.id}::uuid and tenant_id = ${p.tenantId}::uuid and status = 'aberto'`);
      emitir('atendimento.mudou', { tenantId: p.tenantId, id: String(aberto.id), motivo: 'robo_somou' });
    } else if (resposta === 'nao_vou') await this.abrirCaso(emitir, p);
  }

  /** O que o painel e o caso do Atendimento mostram de um pedido só. */
  async doPedido(tenantId: string, unidadeId: string | null, pedidoId: string) {
    if (!UUID.test(String(pedidoId ?? ''))) throw new NotFoundException('Pedido não encontrado.');
    const p = rows(
      await this.db.execute(sql`
        select p.id, p.unidade_id, p.canal, p.raw, p.cliente_telefone, ${sqlEsperaOCliente('p')} as espera from pedido_externo p
         where p.id = ${pedidoId}::uuid and p.tenant_id = ${tenantId}::uuid
           ${unidadeId ? sql`and (p.unidade_id = ${unidadeId}::uuid or p.unidade_id is null)` : sql``}`),
    )[0];
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    const id = String(p.id);
    if (!p.espera) return { espera: null, cliente: null };
    const [esperas, clientes] = await Promise.all([
      this.esperas(tenantId, [id]),
      this.clientesDosPedidos(tenantId, [{ id, unidadeId: p.unidade_id ?? null, canal: p.canal, raw: p.raw, clienteTelefone: p.cliente_telefone }]),
    ]);
    return { espera: esperas.get(id) ?? null, cliente: clientes.get(id) ?? null };
  }
}
