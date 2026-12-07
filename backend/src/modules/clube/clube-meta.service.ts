import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { type SQL, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { chaveTelefone } from '../../common/telefone-chave';
import { noFuso } from '../../common/fuso-sql';
import { hojeISO } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { sqlPedidoDoRegem } from '../avaliacao-pedido/nota-do-pedido';
import { type ConfigDoClube, type EstadoDaMeta, estadoDaMeta, mesesQueEscolhem } from './clube.regras';
import { ClubeService } from './clube.service';
import { ClubeSurpresaService, type RegraDaMeta } from './clube-surpresa.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

type PremioDaLista = { id: string; nome: string; descricao: string };
export type MetaDoMes = Omit<EstadoDaMeta, 'niveis'> & {
  niveis: Array<EstadoDaMeta['niveis'][number] & { premios: PremioDaLista[] }>;
};
export type MetaDoCliente = { ativo: false } | { ativo: true; validadeDias: number; atual: MetaDoMes; anterior: MetaDoMes | null };

const QUANDO = 'coalesce(p.entregue_em, p.concluido_em)';
/** Quantos direitos da meta a rotina da revogação confere por passada (o resto fica para a seguinte). */
export const LOTE_DA_REVOGACAO = 200;

/**
 * O pedido `p` CONTA na meta: entregue ou concluído, do cardápio ou do robô, a partir do mínimo, depois de ligar a meta, dos
 * últimos 75 dias. A MESMA condição na tela, na escolha e na revogação (PROMO-R1-35, V74). `desde` e `minimo` em SQL: os de
 * agora (a escolha, a tela) ou os gravados no direito (a revogação confere com a regra com que o cliente ganhou).
 */
function sqlPedidoQueContaNaMeta(desde: SQL, minimo: SQL): SQL {
  return sql`p.status in ('entregue', 'concluido') and ${sqlPedidoDoRegem('p.canal')} and p.total >= ${minimo}
           and ${sql.raw(QUANDO)} >= ${desde}
           and ${sql.raw(QUANDO)} >= now() - interval '75 days'`;
}

// CLUBE — A META DO MÊS (fase A3; a 479 trouxe `clube_config.meta_desde`). Só NUVEM. Nada é gravado até o cliente
// escolher: os pedidos do mês (relógio da operação) do cardápio online ou do robô, entregues ou concluídos, a partir do
// mínimo do clube e DEPOIS de ligar a meta, contam; cada nível batido dá UM prêmio no mês, que o cliente ESCOLHE da lista do
// nível em Sua conta (vira direito "meta", forma "escolha", já revelado, validade da meta). O nível batido no mês anterior
// ainda se escolhe até o dia 7. Nada de sorteio: todo mundo que bate a meta escolhe.
@Injectable()
export class ClubeMetaService {
  private readonly logger = new Logger('ClubeMeta');
  private revogando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly clube: ClubeService,
    private readonly surpresa: ClubeSurpresaService,
  ) {}

  private rows(r: any): any[] {
    return (r?.rows ?? r) as any[];
  }

  /**
   * Desde quando a meta está ligada (nulo = desligada). `travar`: na transação que concede, a linha fica travada para leitura
   * (PROMO-R1-34): o desligar espera a escolha em curso, e a escolha que chega depois enxerga o desligado.
   */
  private async desde(executor: any, tenantId: string, travar = false): Promise<string | null> {
    const [l] = this.rows(
      await executor.execute(sql`select meta_desde from clube_config where tenant_id = ${tenantId}::uuid ${travar ? sql`for share` : sql``}`),
    );
    return l?.meta_desde ? new Date(l.meta_desde).toISOString() : null;
  }

  /** Quantos pedidos contam em cada um dos meses pedidos (AAAA-MM, relógio da operação). */
  private async pedidosPorMes(executor: any, tenantId: string, clienteId: string, meses: string[], desde: string, minimo: number) {
    const r = this.rows(
      await executor.execute(sql`
        select to_char(${noFuso(QUANDO)}, 'YYYY-MM') as mes, count(*)::int as n
          from pedido_externo p
         where p.tenant_id = ${tenantId}::uuid and p.cliente_id = ${clienteId}::uuid
           and ${sqlPedidoQueContaNaMeta(sql`${desde}::timestamptz`, sql`${minimo}`)}
           and to_char(${noFuso(QUANDO)}, 'YYYY-MM') in (${sql.join(meses.map((m) => sql`${m}`), sql`, `)})
         group by 1`),
    );
    return new Map(r.map((x) => [String(x.mes), Number(x.n)]));
  }

  /** Os níveis cujo prêmio o cliente já escolheu, por mês (a referência do direito é cliente:mês:nível). */
  private async escolhidos(executor: any, tenantId: string, clienteId: string, meses: string[]) {
    const r = this.rows(
      await executor.execute(sql`
        select d.ref from clube_direito d
         where d.tenant_id = ${tenantId}::uuid and d.gatilho = 'meta'
           and d.ref in (${sql.join(meses.flatMap((m) => [1, 2, 3].map((n) => sql`${`${clienteId}:${m}:${n}`}`)), sql`, `)})`),
    );
    const porMes = new Map<string, number[]>();
    for (const x of r) {
      const [, mes, nivel] = String(x.ref).split(':');
      porMes.set(mes, [...(porMes.get(mes) ?? []), Number(nivel)]);
    }
    return porMes;
  }

  /** A meta do cliente (Sua conta): o mês atual e, até o dia 7, o anterior se ainda tem prêmio para escolher. */
  async doCliente(tenantId: string, clienteId: string, hoje: string = hojeISO()): Promise<MetaDoCliente> {
    const config = await this.clube.config(tenantId);
    const desde = await this.desde(this.db, tenantId);
    if (!config.metaAtivo || !desde) return { ativo: false };
    const meses = mesesQueEscolhem(hoje);
    const pedidos = await this.pedidosPorMes(this.db, tenantId, clienteId, meses, desde, config.minimo);
    const escolhidos = await this.escolhidos(this.db, tenantId, clienteId, meses);
    const lista = await this.listas(tenantId, config);
    const doMes = (mes: string): MetaDoMes => {
      const e = estadoDaMeta(mes, pedidos.get(mes) ?? 0, config.metaNiveis, escolhidos.get(mes) ?? []);
      return { ...e, niveis: e.niveis.map((n, i) => ({ ...n, premios: lista[i] ?? [] })) };
    };
    const anterior = meses[1] ? doMes(meses[1]) : null;
    return { ativo: true, validadeDias: config.metaValidadeDias, atual: doMes(meses[0]), anterior: anterior?.pendente ? anterior : null };
  }

  /** Os prêmios de cada nível (os que existem, sem o produto grátis — que chega numa próxima entrega). */
  private async listas(tenantId: string, config: ConfigDoClube): Promise<PremioDaLista[][]> {
    const premios = await this.clube.premios(tenantId, config);
    return config.metaNiveis.map((n) =>
      premios.filter((p) => n.premios.includes(p.id) && p.tipo !== 'produto').map((p) => ({ id: p.id, nome: p.nome, descricao: p.descricao })),
    );
  }

  /**
   * O cliente escolhe o prêmio de um nível que bateu. Sob a trava da transação por empresa e cliente: confere de novo o mês
   * (o atual, ou o anterior até o dia 7), o nível, o prêmio da lista e os pedidos; a referência cliente:mês:nível (o
   * índice único) segura a repetição. O cupom já sai revelado, com a validade da meta.
   */
  async escolher(tenantId: string, clienteId: string, entrada: { mes?: unknown; nivel?: unknown; premioId?: unknown }, hoje: string = hojeISO()) {
    const mes = typeof entrada.mes === 'string' ? entrada.mes.trim() : '';
    const nivel = Number(entrada.nivel);
    const id = typeof entrada.premioId === 'string' ? entrada.premioId.trim().toLowerCase() : '';
    const config = await this.clube.config(tenantId);
    if (!config.metaAtivo) throw new BadRequestException('A meta do mês está desligada nesta loja.');
    if (!mesesQueEscolhem(hoje).includes(mes)) throw new BadRequestException('O prazo para escolher o prêmio desta meta acabou.');
    if (!Number.isInteger(nivel) || nivel < 1 || nivel > config.metaNiveis.length) throw new BadRequestException('Escolha um nível da meta.');
    const alvo = config.metaNiveis[nivel - 1];
    if (!alvo.premios.includes(id)) throw new BadRequestException('Escolha um dos prêmios deste nível.');
    const [p] = this.rows(
      await this.db.execute(sql`
        select id, nome, tipo, valor::float8 as valor, teto::float8 as teto, minimo::float8 as minimo
          from clube_premio where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and excluido_em is null`),
    );
    if (!p || p.tipo === 'produto') throw new BadRequestException('Escolha um dos prêmios deste nível.');
    const [cli] = this.rows(await this.db.execute(sql`select telefone from cliente where id = ${clienteId}::uuid and tenant_id = ${tenantId}::uuid`));
    const chave = chaveTelefone(cli?.telefone);
    if (!cli || !chave) throw new NotFoundException('Cadastro não encontrado.');
    const novo = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`clube-meta:${tenantId}`}), hashtext(${clienteId}))`);
      const desde = await this.desde(tx, tenantId, true);
      if (!desde) throw new BadRequestException('A meta do mês está desligada nesta loja.');
      const n = (await this.pedidosPorMes(tx, tenantId, clienteId, [mes], desde, config.minimo)).get(mes) ?? 0;
      if (n < alvo.pedidos) throw new BadRequestException(`Faltam ${alvo.pedidos - n} pedido(s) para este nível.`);
      const r = await this.surpresa.criarDireito(tx, {
        tenantId,
        clienteId,
        chave,
        ferramenta: 'meta',
        gatilho: 'meta',
        ref: `${clienteId}:${mes}:${nivel}`,
        forma: 'escolha',
        // PROMO-R1-35: a regra com que o cliente ganhou — a revogação conta os pedidos com ELA (mudar a meta não tira o prêmio).
        metaRegra: { pedidos: alvo.pedidos, minimo: config.minimo, desde },
        premio: {
          id: String(p.id),
          nome: String(p.nome),
          tipo: p.tipo,
          valor: Number(p.valor),
          teto: p.teto == null ? null : Number(p.teto),
          minimo: Number(p.minimo),
          // A validade é a da meta ("conta a partir do dia em que o cliente escolhe"), não a do prêmio.
          validadeDias: config.metaValidadeDias,
        },
      });
      if (!r) throw new ConflictException('O prêmio deste nível já foi escolhido.');
      await tx.execute(sql`update clube_direito set revelado_em = clock_timestamp() where id = ${r.id}::uuid`);
      return r;
    });
    const [cp] = this.rows(
      await this.db.execute(sql`select c.codigo from clube_direito d join cupom c on c.id = d.cupom_id where d.id = ${novo.id}::uuid`),
    );
    return { premio: String(p.nome), codigo: cp?.codigo ?? null, validoAte: novo.validoAte };
  }

  // ───────────── PROMO-R1-35: a meta que caiu com o cancelamento ─────────────

  /** `soEmpresas`: só para o teste (no CI as specs dividem o banco). O `@Interval` não passa nada. */
  // ONDE RODA: só na NUVEM (o clube e o cupom pessoal da meta moram lá). O cancelamento feito no servidor da loja chega à nuvem
  // pelo sincronismo do pedido — por isso é uma rotina que confere o estado, e não a pendência do cancelamento
  // (`beneficio_estorno_pendente` é a fila da máquina que cancelou, que no servidor da loja não tem o clube).
  @Interval(60_000)
  async rotinaDaRevogacao(): Promise<void> {
    if (ehServidorLocal() || this.revogando) return;
    this.revogando = true;
    try {
      const n = await this.revogarMetasQueCairam();
      if (n) this.logger.log(`meta do mês: ${n} prêmio(s) não usado(s) revogado(s) — a meta caiu com um cancelamento`);
    } catch (err: any) {
      this.logger.warn(`rotina da revogação da meta: ${err?.message ?? err}`);
    } finally {
      this.revogando = false;
    }
  }

  /**
   * Uma passada: os direitos da meta ainda NÃO usados (cupom ativo, sem uso, dentro da validade, com a regra gravada) cujo mês
   * já não tem os pedidos do nível — contados com a MESMA condição da escolha e com a regra com que o cliente ganhou (mudar a
   * meta, o mínimo ou religá-la não revoga nada). TODA condição no `where` (V84): o que não cai nunca fica na frente. Cada um
   * é conferido de novo e revogado na sua transação (`revogar`). Devolve quantos revogou.
   */
  async revogarMetasQueCairam(soEmpresas?: string[]): Promise<number> {
    const soEstas =
      Array.isArray(soEmpresas) && soEmpresas.length
        ? sql`and d.tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})`
        : sql``;
    const candidatos = this.rows(
      await this.db.execute(sql`
        select d.id::text as id, d.tenant_id::text as tenant_id, d.cliente_id::text as cliente_id
          from clube_direito d
          join cupom c on c.id = d.cupom_id and c.ativo
         where d.gatilho = 'meta' and d.revogado_em is null and d.meta_regra is not null and d.cliente_id is not null
           and d.valido_ate >= ${hojeISO()}::date
           ${soEstas}
           and not exists (select 1 from cupom_uso u where u.cupom_id = d.cupom_id)
           and (select count(*) from pedido_externo p
                 where p.tenant_id = d.tenant_id and p.cliente_id = d.cliente_id
                   and ${sqlPedidoQueContaNaMeta(sql`(d.meta_regra->>'desde')::timestamptz`, sql`(d.meta_regra->>'minimo')::numeric`)}
                   and to_char(${noFuso(QUANDO)}, 'YYYY-MM') = split_part(d.ref, ':', 2)) < (d.meta_regra->>'pedidos')::int
         order by d.criado_em, d.id
         limit ${LOTE_DA_REVOGACAO}`),
    );
    let revogados = 0;
    for (const c of candidatos) {
      try {
        if (await this.revogar(String(c.tenant_id), String(c.cliente_id), String(c.id))) revogados += 1;
      } catch (err: any) {
        // Um direito que falha não para os outros; a passada seguinte tenta de novo (nada fica pela metade: uma transação).
        this.logger.warn(`revogação do prêmio da meta ${c.id}: ${err?.message ?? err}`);
      }
    }
    return revogados;
  }

  /**
   * Revoga UM direito da meta, conferindo tudo de novo na transação: a trava do cliente (a mesma da escolha — escolher e
   * revogar passam um de cada vez), o direito travado e ainda não revogado, o cupom travado como na reserva do uso
   * (`reservarUsoDoCupom` — o fechamento que usa o cupom e a revogação também passam um de cada vez) e sem uso (o prêmio JÁ
   * usado fica), e os pedidos do mês pela MESMA função da escolha, com a regra gravada. Caiu: o cupom é desligado e o direito
   * marcado como revogado, com a referência liberada (o cliente pode conquistar o nível de novo no mês).
   */
  private async revogar(tenantId: string, clienteId: string, id: string): Promise<boolean> {
    return this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`clube-meta:${tenantId}`}), hashtext(${clienteId}))`);
      const [d] = this.rows(
        await tx.execute(sql`
          select id, ref, cupom_id, meta_regra from clube_direito
           where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and gatilho = 'meta' and revogado_em is null
             for update`),
      );
      const regra = d?.meta_regra as RegraDaMeta | null | undefined;
      if (!d?.cupom_id || !regra) return false;
      const [c] = this.rows(await tx.execute(sql`select ativo from cupom where id = ${d.cupom_id}::uuid for no key update`));
      if (c?.ativo !== true) return false;
      const [u] = this.rows(await tx.execute(sql`select exists (select 1 from cupom_uso where cupom_id = ${d.cupom_id}::uuid) as usado`));
      if (u?.usado === true) return false; // o prêmio JÁ usado fica (decisão adotada — o cupom usado continua consumido)
      const mes = String(d.ref).split(':')[1] ?? '';
      const n = (await this.pedidosPorMes(tx, tenantId, clienteId, [mes], String(regra.desde), Number(regra.minimo))).get(mes) ?? 0;
      if (n >= Number(regra.pedidos)) return false;
      await tx.execute(sql`update cupom set ativo = false where id = ${d.cupom_id}::uuid`);
      await tx.execute(sql`
        update clube_direito set revogado_em = clock_timestamp(), ref = ref || ':revogado:' || id::text where id = ${d.id}::uuid`);
      return true;
    });
  }

  /**
   * A meta na página do pedido (`/r/…`): o mês do pedido é o atual e a meta está ligada? Quantos pedidos, o próximo nível e
   * se bateu um nível com o prêmio ainda por escolher (o cliente escolhe em Sua conta).
   */
  async doPedido(token: unknown): Promise<{ tem: false } | ({ tem: true } & Pick<EstadoDaMeta, 'mesNome' | 'pedidos' | 'proximo' | 'pendente'> & { niveis: number[] })> {
    const tk = String(token ?? '').replace(/[^a-z0-9]/gi, '');
    if (!tk) throw new NotFoundException('Pedido não encontrado.');
    const [ped] = this.rows(
      await this.db.execute(sql`
        select p.tenant_id, p.cliente_id, to_char(${noFuso(QUANDO)}, 'YYYY-MM') as mes
          from pedido_externo p where p.rastreio_token = ${tk} order by p.criado_em desc limit 1`),
    );
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (!ped.cliente_id || !ped.mes) return { tem: false };
    const meta = await this.doCliente(String(ped.tenant_id), String(ped.cliente_id));
    if (!meta.ativo || meta.atual.mes !== ped.mes) return { tem: false };
    const a = meta.atual;
    return { tem: true, mesNome: a.mesNome, pedidos: a.pedidos, proximo: a.proximo, pendente: a.pendente, niveis: a.niveis.map((n) => n.pedidos) };
  }
}
