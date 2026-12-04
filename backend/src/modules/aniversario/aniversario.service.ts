import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { dataNoFuso, hojeISO, somarDias } from '../../common/data';
import { chaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import { lerData, naSemanaDoAniversario, textoData, valeDesde } from '../../common/aniversario';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ANIVERSÁRIO DO CLIENTE (Onda 3 · PR 3, mig 357 — só NUVEM) e a PROTEÇÃO contra troca de data (pedido do dono em
// 03/11/2026): o cliente informa no Perfil ou na pergunta da confirmação e corrige UMA vez; depois, só gerente e
// presidente, em Delivery › Clientes, com o motivo. Toda troca recomeça a carência de 30 dias e fica na auditoria (quem,
// quando, a data de antes e a nova, o motivo). A regra das datas mora em `common/aniversario.ts`; aqui, o cadastro e as
// regras do cupom (pessoal e "só aniversariantes").

export type EstadoAniversario = {
  dia: number | null;
  mes: number | null;
  texto: string | null;
  informadoEm: string | null;
  origem: string | null;
  informadoPor: string | null;
  valeDesde: string | null;
  correcoesCliente: number;
  /** O cliente ainda pode corrigir (uma vez). */
  podeCorrigir: boolean;
  naoPerguntar: boolean;
  ultimoPresenteEm: string | null;
};

export type RegraDoCupom = {
  soAniversariantes: boolean;
  clienteId: string | null;
  chaveTelefone: string | null;
  origem: string | null;
};

/** Quem está usando o cupom: o cliente do token (cardápio) ou o número da conversa (robô — o WhatsApp prova o número). */
export type QuemUsa = { clienteId?: string | null; telefone?: string | null; telefoneVerificado?: boolean };

@Injectable()
export class AniversarioService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  private rows(r: any): any[] {
    return (r?.rows ?? r) as any[];
  }

  /**
   * As tabelas da mig 357 existem neste banco? (memorizado). Na nuvem, sim; num banco de LOJA (o do CI) elas não vêm —
   * e o cardápio e o perfil, que as leem, também rodam nas specs de lá: sem elas, nenhuma regra nova (como antes).
   *
   * PROMO-R1-14: só a RESPOSTA fica guardada — a tabela existe ou não (o `to_regclass` dá nulo, sem erro, quando ela
   * falta). A consulta que FALHA (conexão caída, tempo esgotado) não vira "não existe" nem fica no cache: sai do mapa e o
   * erro sobe — a leitura seguinte pergunta de novo ao banco (V37: "não li" não é "não tem"). Antes, uma falha só guardava
   * `false` para sempre: o aniversário sumia (e o cupom pessoal valia para qualquer um) até o processo reiniciar.
   */
  private readonly tabelas = new Map<string, Promise<boolean>>();
  existe(tabela: 'cupom_regra' | 'cliente_aniversario' | 'relacionamento_config' | 'clube_direito'): Promise<boolean> {
    let p = this.tabelas.get(tabela);
    if (!p) {
      const consulta = this.db.execute(sql`select to_regclass(${tabela}) is not null as t`).then((r) => this.rows(r)[0]?.t === true);
      p = consulta;
      this.tabelas.set(tabela, consulta);
      consulta.catch(() => {
        if (this.tabelas.get(tabela) === consulta) this.tabelas.delete(tabela);
      });
    }
    return p;
  }

  private estado(row: any): EstadoAniversario | null {
    if (!row) return null;
    const temData = row.dia != null && row.mes != null;
    const informadoEm = row.informado_em ? new Date(row.informado_em).toISOString() : null;
    const correcoes = Number(row.correcoes_cliente ?? 0);
    return {
      dia: temData ? Number(row.dia) : null,
      mes: temData ? Number(row.mes) : null,
      texto: temData ? textoData(Number(row.dia), Number(row.mes)) : null,
      informadoEm,
      origem: row.origem ?? null,
      informadoPor: row.informado_por ?? null,
      valeDesde: informadoEm ? valeDesde(informadoEm) : null,
      correcoesCliente: correcoes,
      podeCorrigir: temData && correcoes < 1,
      naoPerguntar: row.nao_perguntar === true,
      ultimoPresenteEm: row.ultimo_presente_em ? new Date(row.ultimo_presente_em).toISOString() : null,
    };
  }

  async doCliente(tenantId: string, clienteId: string): Promise<EstadoAniversario | null> {
    if (!(await this.existe('cliente_aniversario'))) return null;
    return this.lerNa(this.db, tenantId, clienteId);
  }

  /** A data do cliente lida pela conexão dada (dentro da transação que travou o cadastro, a dela — V136). */
  private async lerNa(executor: any, tenantId: string, clienteId: string): Promise<EstadoAniversario | null> {
    const r = this.rows(
      await executor.execute(sql`
        select * from cliente_aniversario where cliente_id = ${clienteId}::uuid and tenant_id = ${tenantId}::uuid`),
    );
    return this.estado(r[0]);
  }

  /**
   * PROMO-R1-15: quem ANOTA ou CORRIGE a data trava antes o cadastro do cliente (`for no key update` — não segura o pedido
   * nem o cupom, que pegam só `for key share` pela chave estrangeira) e só então relê a data e decide entre anotar e
   * corrigir, tudo na MESMA transação. Duas telas que abriram o mesmo cliente sem data passam uma de cada vez: a segunda já
   * vê a data da primeira e cai na regra da correção (o motivo, na loja; a correção única, no cliente). Sem o cliente nesta
   * empresa, `achou: false`. A transação repete no impasse (a trava da cadeia da auditoria entra nela — 40P01).
   */
  private naVezDoCliente<T>(
    tenantId: string,
    clienteId: string,
    fn: (tx: any, antes: EstadoAniversario | null) => Promise<T>,
  ): Promise<{ achou: false } | { achou: true; valor: T }> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const [cli] = this.rows(
          await tx.execute(sql`
            select id from cliente where id = ${clienteId}::uuid and tenant_id = ${tenantId}::uuid for no key update`),
        );
        if (!cli) return { achou: false as const };
        return { achou: true as const, valor: await fn(tx, await this.lerNa(tx, tenantId, clienteId)) };
      }),
    );
  }

  /** A automática do aniversário está ligada na empresa? (a pergunta da confirmação só aparece com ela ligada) */
  async automaticaLigada(tenantId: string): Promise<boolean> {
    if (!(await this.existe('relacionamento_config'))) return false;
    const r = this.rows(
      await this.db.execute(sql`select aniversario_ativo from relacionamento_config where tenant_id = ${tenantId}::uuid`),
    );
    return r[0]?.aniversario_ativo === true;
  }

  /** O que o Perfil e a confirmação do pedido mostram ao cliente. */
  async paraOCliente(tenantId: string, clienteId: string) {
    const [e, ligada] = await Promise.all([this.doCliente(tenantId, clienteId), this.automaticaLigada(tenantId)]);
    return {
      dia: e?.dia ?? null,
      mes: e?.mes ?? null,
      texto: e?.texto ?? null,
      valeDesde: e?.dia ? e.valeDesde : null,
      podeCorrigir: e?.dia ? e.podeCorrigir : true,
      // A pergunta da confirmação: uma vez, só com a automática ligada e sem data; "Agora não" não pergunta de novo.
      perguntar: ligada && !e?.dia && !e?.naoPerguntar,
    };
  }

  /** Na transação da troca (PROMO-R1-15): a data de antes, a nova e o motivo entram junto com a troca — ou nada entra. */
  private async auditar(tx: any, tenantId: string, ator: { id: string | null; perfil: string }, acao: string, clienteId: string, detalhe: any) {
    await this.auditoria?.registrarNaTransacao(tx, {
      tenantId,
      unidadeId: null,
      atorId: ator.id,
      atorPerfil: ator.perfil,
      tipo: 'cadastro',
      acao,
      origem: ator.perfil === 'cliente' ? 'cardapio' : 'clientes',
      entidadeTipo: 'cliente_aniversario',
      entidadeId: clienteId,
      detalhe,
    });
  }

  /**
   * O cliente informa (Perfil ou a pergunta da confirmação). Sem data: grava. Com data: corrige UMA vez (a gravação só
   * passa com `correcoes_cliente < 1` — dois toques juntos não corrigem duas vezes); a correção recomeça a carência.
   */
  async peloCliente(tenantId: string, clienteId: string, dto: unknown) {
    const { dia, mes } = lerData(dto);
    const origem = (dto as any)?.origem === 'confirmacao' ? 'confirmacao' : 'perfil';
    // Na vez do cliente (PROMO-R1-15): a loja anotando ao mesmo tempo não troca a data por cima sem a trilha.
    const r = await this.naVezDoCliente(tenantId, clienteId, async (tx, antes) => {
      if (antes?.dia === dia && antes?.mes === mes) return;
      if (antes?.dia) {
        // As gravações seguem condicionais (a trava já põe um de cada vez; a condição é a segunda guarda).
        const g = this.rows(
          await tx.execute(sql`
            update cliente_aniversario
               set dia = ${dia}, mes = ${mes}, informado_em = now(), origem = ${origem}, informado_por = null,
                   correcoes_cliente = correcoes_cliente + 1, atualizado_em = now()
             where cliente_id = ${clienteId}::uuid and tenant_id = ${tenantId}::uuid and correcoes_cliente < 1
            returning cliente_id`),
        );
        if (!g.length) throw new BadRequestException('Você já corrigiu a data uma vez. Para mudar de novo, fale com a loja.');
        await this.auditar(tx, tenantId, { id: null, perfil: 'cliente' }, 'cliente_corrigiu_aniversario', clienteId, {
          de: textoData(antes.dia, antes.mes as number),
          para: textoData(dia, mes),
          origem,
        });
      } else {
        // Sem data (ou só com o "Agora não"): grava — a gravação só pega a linha SEM data.
        const g = this.rows(
          await tx.execute(sql`
            insert into cliente_aniversario (cliente_id, tenant_id, dia, mes, informado_em, origem)
            values (${clienteId}::uuid, ${tenantId}::uuid, ${dia}, ${mes}, now(), ${origem})
            on conflict (cliente_id) do update
               set dia = excluded.dia, mes = excluded.mes, informado_em = excluded.informado_em, origem = excluded.origem,
                   informado_por = null, nao_perguntar = false, atualizado_em = now()
             where cliente_aniversario.dia is null
            returning cliente_id`),
        );
        if (!g.length) throw new Error('aniversário: a data apareceu com o cadastro travado');
        await this.auditar(tx, tenantId, { id: null, perfil: 'cliente' }, 'cliente_informou_aniversario', clienteId, { para: textoData(dia, mes), origem });
      }
    });
    if (!r.achou) throw new NotFoundException('Cadastro não encontrado.');
    return this.paraOCliente(tenantId, clienteId);
  }

  /** "Agora não" na pergunta da confirmação: não pergunta de novo (o Perfil continua aceitando). */
  async agoraNao(tenantId: string, clienteId: string) {
    await this.db.execute(sql`
      insert into cliente_aniversario (cliente_id, tenant_id, nao_perguntar) values (${clienteId}::uuid, ${tenantId}::uuid, true)
      on conflict (cliente_id) do update set nao_perguntar = true, atualizado_em = now()`);
    return this.paraOCliente(tenantId, clienteId);
  }

  /**
   * A loja anota ou corrige (Delivery › Clientes; gerente e presidente — o controller confere). Trocar data que já existe
   * pede o motivo. Recomeça a carência e fica na auditoria.
   */
  async pelaLoja(user: AuthUser, clienteId: string, dto: unknown) {
    const { dia, mes } = lerData(dto);
    const motivo = String((dto as any)?.motivo ?? '').trim().slice(0, 200);
    // PROMO-R1-15: a decisão "anotar ou corrigir" sai da data relida COM o cadastro travado — duas telas que abriram o
    // cliente sem data não fazem duas "primeiras anotações": a segunda vê a data da primeira e precisa do motivo.
    const r = await this.naVezDoCliente(user.tenantId, clienteId, async (tx, antes) => {
      if (antes?.dia && motivo.length < 3) throw new BadRequestException('Escreva o motivo para corrigir.');
      if (antes?.dia === dia && antes?.mes === mes) return;
      await tx.execute(sql`
        insert into cliente_aniversario (cliente_id, tenant_id, dia, mes, informado_em, origem, informado_por)
        values (${clienteId}::uuid, ${user.tenantId}::uuid, ${dia}, ${mes}, now(), 'loja', ${user.colaboradorId ?? null})
        on conflict (cliente_id) do update
           set dia = excluded.dia, mes = excluded.mes, informado_em = excluded.informado_em, origem = 'loja',
               informado_por = excluded.informado_por, atualizado_em = now()`);
      await this.auditar(tx, user.tenantId, { id: user.colaboradorId ?? null, perfil: user.categoria }, antes?.dia ? 'loja_corrigiu_aniversario' : 'loja_anotou_aniversario', clienteId, {
        de: antes?.dia ? textoData(antes.dia, antes.mes as number) : null,
        para: textoData(dia, mes),
        motivo: motivo || null,
      });
    });
    if (!r.achou) throw new NotFoundException('Cliente não encontrado.');
    return this.paraALoja(user.tenantId, clienteId);
  }

  /** O que a gaveta do cliente (Delivery › Clientes) mostra: a data, de onde veio, desde quando vale. */
  async paraALoja(tenantId: string, clienteId: string) {
    const e = await this.doCliente(tenantId, clienteId);
    if (!e?.dia) return { dia: null, mes: null, texto: null, informadoEm: null, origem: null, valeDesde: null, podeCorrigirCliente: true, quem: null };
    let quem: string | null = null;
    if (e.informadoPor) {
      const [c] = this.rows(await this.db.execute(sql`select nome from colaborador where id = ${e.informadoPor}::uuid`));
      quem = c?.nome ?? null;
    }
    return {
      dia: e.dia,
      mes: e.mes,
      texto: e.texto,
      informadoEm: e.informadoEm,
      origem: e.origem,
      valeDesde: e.valeDesde,
      podeCorrigirCliente: e.podeCorrigir,
      quem,
    };
  }

  // ===================== Cupom: pessoal e "só aniversariantes" =====================

  async regraDoCupom(cupomId: string): Promise<RegraDoCupom | null> {
    if (!(await this.existe('cupom_regra'))) return null;
    const [r] = this.rows(await this.db.execute(sql`select * from cupom_regra where cupom_id = ${cupomId}::uuid`));
    if (!r) return null;
    return { soAniversariantes: r.so_aniversariantes === true, clienteId: r.cliente_id ?? null, chaveTelefone: r.chave_telefone ?? null, origem: r.origem ?? null };
  }

  /** O cliente do cadastro pelo número da conversa (robô): a chave do telefone, o mais recente. */
  private async clientePeloTelefone(tenantId: string, telefone: string): Promise<string | null> {
    const chave = chaveTelefone(telefone);
    if (!chave) return null;
    const [c] = this.rows(
      await this.db.execute(sql`
        select id from cliente where tenant_id = ${tenantId}::uuid and ${sqlChaveTelefone(sql`telefone`)} = ${chave}
         order by ultimo_pedido_em desc nulls last limit 1`),
    );
    return c?.id ?? null;
  }

  /**
   * O cupom vale para quem está usando? Pessoal: só o dono — no cardápio, entrando com o código do WhatsApp (o token de
   * Sua conta); no robô, pelo número da conversa. "Só aniversariantes": a semana do aniversário VALENDO (carência de 30
   * dias) e uma vez a cada 12 meses por cliente.
   */
  async cupomValePara(tenantId: string, cupomId: string, quem: QuemUsa): Promise<{ ok: boolean; motivo?: string }> {
    const regra = await this.regraDoCupom(cupomId);
    if (!regra) return { ok: true };
    const telVerificado = quem.telefoneVerificado && quem.telefone ? chaveTelefone(quem.telefone) : null;
    if (regra.clienteId) {
      const dono = quem.clienteId ? quem.clienteId === regra.clienteId : !!telVerificado && telVerificado === regra.chaveTelefone;
      if (!dono)
        return {
          ok: false,
          motivo: quem.clienteId || telVerificado
            ? 'Este cupom é pessoal e não é seu.'
            : 'Este cupom é pessoal: entre em Sua conta com o código do WhatsApp para usar.',
        };
    }
    if (regra.soAniversariantes) {
      const clienteId = quem.clienteId ?? (telVerificado && quem.telefone ? await this.clientePeloTelefone(tenantId, quem.telefone) : null);
      if (!clienteId) return { ok: false, motivo: 'Cupom de aniversariante: entre em Sua conta com o código do WhatsApp para usar.' };
      const e = await this.doCliente(tenantId, clienteId);
      if (!naSemanaDoAniversario(e ? { dia: e.dia, mes: e.mes, informadoEm: e.informadoEm } : null, hojeISO()))
        return { ok: false, motivo: 'Cupom só para quem faz aniversário nesta semana (com a data informada há 30 dias ou mais).' };
      const [u] = this.rows(
        await this.db.execute(sql`
          select count(*)::int as n from cupom_uso u
           where u.cupom_id = ${cupomId}::uuid and u.usado_em > now() - interval '12 months'
             and (u.cliente_id = ${clienteId}::uuid
                  or ${sqlChaveTelefone(sql`u.telefone`)} = (select ${sqlChaveTelefone(sql`c.telefone`)} from cliente c where c.id = ${clienteId}::uuid))`),
      );
      if (Number(u?.n ?? 0) > 0) return { ok: false, motivo: 'Você já usou este cupom de aniversariante nos últimos 12 meses.' };
    }
    return { ok: true };
  }

  /** Os presentes (cupons pessoais) que o cliente ainda pode usar — o bloco de Sua conta › Benefícios. */
  async presentesDoCliente(tenantId: string, clienteId: string) {
    if (!(await this.existe('cupom_regra'))) return [];
    // O prêmio do Clube (mig 474, só na nuvem): o cupom só aparece DEPOIS de revelado (não estraga a surpresa) e vem
    // marcado como "clube". Sem a tabela (banco de loja), como antes.
    const clube = await this.existe('clube_direito');
    const origem = clube
      ? sql`case when exists (select 1 from clube_direito d where d.cupom_id = c.id) then 'clube' else r.origem end`
      : sql`r.origem`;
    const semSurpresaFechada = clube
      ? sql`and not exists (select 1 from clube_direito d where d.cupom_id = c.id and d.revelado_em is null)`
      : sql``;
    const r = this.rows(
      await this.db.execute(sql`
        select c.codigo, c.tipo, c.valor::float8 as valor, c.minimo::float8 as minimo, c.teto_desconto::float8 as teto,
               c.validade, ${origem} as origem
          from cupom_regra r join cupom c on c.id = r.cupom_id
         where r.tenant_id = ${tenantId}::uuid and r.cliente_id = ${clienteId}::uuid and c.ativo
           and (c.validade is null or c.validade >= ${hojeISO()}::date)
           and not exists (select 1 from cupom_uso u where u.cupom_id = c.id)
           ${semSurpresaFechada}
         order by c.validade nulls last`),
    );
    return r.map((x) => {
      const teto = x.tipo === 'percentual' && x.teto ? `, até ${reais(Number(x.teto))}` : '';
      const descricao = descricaoDoCupom(x.tipo, Number(x.valor), Number(x.minimo ?? 0));
      return {
        codigo: String(x.codigo),
        origem: x.origem ?? null,
        // O teto do desconto em % (o prêmio do clube "15% de desconto, até R$ 20") entra logo depois do desconto.
        descricao: teto ? descricao.replace('% de desconto', `% de desconto${teto}`) : descricao,
        validade: x.validade ? String(x.validade).slice(0, 10) : null,
      };
    });
  }

  /**
   * Os prêmios do Clube ainda FECHADOS do cliente (mig 474): "Sua conta › Benefícios" mostra "prêmio para revelar" com o
   * link da página do pedido onde ele revela. Só os que ainda valem; os 10 mais novos. Sem a tabela (loja), nenhum.
   */
  async premiosParaRevelar(tenantId: string, clienteId: string): Promise<Array<{ forma: string; validoAte: string; link: string }>> {
    if (!(await this.existe('clube_direito'))) return [];
    // O do pedido entregue revela na página do pedido (`/r/…`); o que não vem de um pedido (o de desculpas — A1b), pelo link
    // pessoal (`/p/…`). O do pedido sem o token do rastreio também cai no link pessoal.
    const r = this.rows(
      await this.db.execute(sql`
        select d.forma, d.valido_ate, d.codigo, p.rastreio_token
          from clube_direito d
          left join pedido_externo p on p.tenant_id = d.tenant_id
                                    and p.id = case when d.gatilho = 'entregue' then d.ref::uuid end
         where d.tenant_id = ${tenantId}::uuid and d.cliente_id = ${clienteId}::uuid and d.revelado_em is null
           and d.valido_ate >= ${hojeISO()}::date
         order by d.criado_em desc
         limit 10`),
    );
    return r.map((x) => ({
      forma: x.forma === 'roleta' ? 'roleta' : 'raspadinha',
      validoAte: x.valido_ate instanceof Date ? dataNoFuso(x.valido_ate) : String(x.valido_ate).slice(0, 10),
      link: x.rastreio_token ? `/r/${String(x.rastreio_token)}` : `/p/${String(x.codigo)}`,
    }));
  }
}

const reais = (v: number) => {
  const t = v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
  return t.endsWith(',00') ? t.slice(0, -3) : t;
};

/** "R$ 10 de desconto em pedido acima de R$ 40" · "10% de desconto" · "entrega grátis". */
export function descricaoDoCupom(tipo: string, valor: number, minimo: number): string {
  const base = tipo === 'fretegratis' ? 'entrega grátis' : tipo === 'valor' ? `${reais(valor)} de desconto` : `${valor}% de desconto`;
  return minimo > 0 ? `${base} em pedido acima de ${reais(minimo)}` : base;
}

/** A validade do presente: hoje + N dias (o último dia vale). */
export function validadeDoPresente(dias: number, hoje = hojeISO()): string {
  return somarDias(hoje, dias);
}
