import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import { dataNoFuso } from '../../common/data';
import { FUSO_SQL } from '../../common/fuso-sql';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { chaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { conflito, instante, linhas, type Executor } from '../cozinha/cozinha.comum';
import { emCentavos, paraDm, precoEmDm, quadroDoTeto, type ParteDoGasto, type QuadroDoTeto } from './campanhas.contas';

// O TETO DO MÊS (fase CV1; protótipo `mockups/regem-campanhas-e-vagas.html`; mig 650). As campanhas e as automáticas pedem licença aqui antes de
// cada mensagem, e a conta do mês é uma linha só no banco: a instrução que soma é a mesma que confere se cabe (V98). Duas mensagens que chegam
// juntas nos últimos reais esperam a vez na linha, e a segunda já lê o que a primeira gastou.
//
// Sem a chave da peça, ou sem ninguém ter escolhido o teto, todas as portas respondem "pode" sem gravar nada: nada muda no que já existe.

/** No máximo, quantas ofertas a mesma pessoa recebe num mês. */
export const OFERTAS_POR_MES = 2;

/** Como a Meta cobra a mensagem. A que sai pelo QR Code não é cobrada. */
export type Cobranca = 'marketing' | 'utilidade' | 'nada';
const precoDe = (c: Cobranca): number => (c === 'nada' ? 0 : precoEmDm(c));

export type Mensagem = {
  tenantId: string;
  origem: 'campanha' | 'automatica';
  /** A linha de `campanha_envio` ou de `relacionamento_envio`: a mesma mensagem nunca conta duas vezes. */
  envioId: string;
  campanhaId?: string | null;
  /** 'campanha' ou o tipo da automática. */
  tipo: string;
  telefone: string;
  oferta: boolean;
  cobranca: Cobranca;
  /** A campanha que nasceu de uma proposta também espera estes dias desde a última oferta da pessoa, seja qual for. */
  diasEntreOfertas?: number | null;
};
export type PorQueNao = 'teto' | 'muitas_ofertas' | 'oferta_recente';
export type Licenca = { pode: true } | { pode: false; motivo: PorQueNao };
const PODE: Licenca = { pode: true };
const DIA_MS = 24 * 60 * 60_000;

/** O que a automática que não saiu guarda como motivo. */
export const POR_QUE_NAO_SAIU: Readonly<Record<PorQueNao, string>> = {
  teto: 'o teto do mês das campanhas chegou',
  oferta_recente: 'recebeu outra oferta há poucos dias',
  muitas_ofertas: `já recebeu ${OFERTAS_POR_MES} ofertas neste mês`,
};

export const NOME_DA_AUTOMATICA: Readonly<Record<string, string>> = {
  cashback: 'Cashback vencendo', aniversario: 'Aniversário', volta: 'Sentimos sua falta', inicio_mes: 'Início do mês', vaga_aberta: 'Aviso de vaga aberta',
};

/** O mês (dia 1º) de um instante, no relógio da operação. */
export const mesDe = (d: Date): string => `${dataNoFuso(d).slice(0, 8)}01`;
export const mesSeguinte = (mes: string): string => {
  const [a, m] = mes.split('-').map(Number);
  return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`;
};
const comecoDoMes = (mes: string): SQL => sql`(${mes}::date::timestamp at time zone ${FUSO_SQL})`;

/**
 * A mensagem que deu erro saiu ou não? A recusa da Meta (4xx) e o que nem chegou a ela não saem, e o valor volta para o teto. A queda sem
 * resposta e o erro do lado dela ficam contados: a mensagem pode ter saído, e o teto não pode ser passado por um palpite.
 */
export const podeTerSaido = (e: unknown): boolean => /\((?:sem resposta|5\d\d)\)/.test(String((e as Error)?.message ?? e));

type LinhaDoMes = { tetoDm: number; usadoDm: number; marcadoDm: number; ajusteDm: number };
export type ParteDoMes = ParteDoGasto & { campanhaId: string | null; tipo: string | null };
export type MesDoTeto = { quadro: QuadroDoTeto; saiu: ParteDoMes[]; marcado: ParteDoMes[]; chegouEm: number | null };

@Injectable()
export class TetoService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** A peça ligada e o teto escolhido. É a primeira pergunta de todas as portas. */
  async emUso(tenantId: string, ex: Executor = this.db): Promise<boolean> {
    if (!campanhasComTeto()) return false;
    return linhas(await ex.execute(sql`select 1 from campanha_teto where tenant_id = ${tenantId}::uuid and teto_centavos is not null`)).length > 0;
  }

  /**
   * A licença de uma mensagem, pedida logo antes de ela sair. "Pode" já deixa o valor contado e o que estava guardado para ela baixado; se ela
   * não sair, `devolver`. A mesma mensagem pedida de novo segue sem contar outra vez.
   */
  async gastar(m: Mensagem, agora = new Date()): Promise<Licenca> {
    if (!(await this.emUso(m.tenantId))) return PODE;
    const mes = mesDe(agora);
    const preco = precoDe(m.cobranca);
    const chave = chaveTelefone(m.telefone);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx): Promise<Licenca> => {
        // A linha do mês é a fila: tudo o que se lê daqui para baixo já conta com a mensagem que passou antes.
        if (!(await this.travarMes(tx, m.tenantId, mes))) return PODE;
        const [ja] = linhas(await tx.execute(sql`
          select devolvido_em is null as viva from campanha_gasto where origem = ${m.origem} and envio_id = ${m.envioId}::uuid and tenant_id = ${m.tenantId}::uuid`));
        if (ja?.viva) return PODE;
        if (m.oferta && chave && (await this.ofertasNoMes(tx, m.tenantId, mes, chave)) >= OFERTAS_POR_MES) return { pode: false, motivo: 'muitas_ofertas' };
        if (m.diasEntreOfertas && chave && (await this.recebeuHaPouco(tx, m.tenantId, chave, new Date(agora.getTime() - m.diasEntreOfertas * DIA_MS)))) return { pode: false, motivo: 'oferta_recente' };

        const guardado = m.campanhaId ? await this.guardadoPara(tx, m.tenantId, m.campanhaId, mes) : 0;
        // Só vale como guardada a que tem o preço inteiro reservado; o resto do que está marcado continua de quem o marcou.
        const reservada = guardado > 0 && guardado >= preco;
        const [cabe] = linhas(await tx.execute(sql`
          update campanha_teto_mes
             set usado_dm = usado_dm + ${preco}, marcado_dm = greatest(marcado_dm - ${guardado}, 0)
           where tenant_id = ${m.tenantId}::uuid and mes = ${mes}::date
             and (${preco}::int = 0 or usado_dm + ajuste_dm + ${reservada ? sql`0` : sql`greatest(marcado_dm - ${guardado}, 0)`} + ${preco} <= teto_dm)
          returning 1 as ok`));
        if (!cabe) {
          await tx.execute(sql`
            update campanha_teto_mes set chegou_em = ${instante(agora.getTime())} where tenant_id = ${m.tenantId}::uuid and mes = ${mes}::date and chegou_em is null`);
          return { pode: false, motivo: 'teto' };
        }
        if (m.campanhaId)
          await tx.execute(sql`
            update campanha_teto_reserva set faltam = faltam - 1 where campanha_id = ${m.campanhaId}::uuid and tenant_id = ${m.tenantId}::uuid and faltam > 0`);
        await tx.execute(sql`
          insert into campanha_gasto (tenant_id, mes, origem, envio_id, campanha_id, tipo, chave_telefone, oferta, cobranca, preco_dm, gasto_em)
          values (${m.tenantId}::uuid, ${mes}::date, ${m.origem}, ${m.envioId}::uuid, ${m.campanhaId ?? null}::uuid, ${m.tipo}, ${chave}, ${m.oferta}, ${m.cobranca}, ${preco}, ${instante(agora.getTime())})
          on conflict (origem, envio_id) do update
             set mes = excluded.mes, oferta = excluded.oferta, cobranca = excluded.cobranca, preco_dm = excluded.preco_dm, gasto_em = excluded.gasto_em, devolvido_em = null`);
        return PODE;
      }),
    );
  }

  /** A mensagem não saiu: o valor volta uma vez só, e ela deixa de contar nas ofertas da pessoa. */
  async devolver(tenantId: string, origem: Mensagem['origem'], envioId: string): Promise<void> {
    if (!campanhasComTeto()) return;
    const [g] = linhas(await this.db.execute(sql`
      select to_char(mes, 'YYYY-MM-DD') as mes from campanha_gasto
       where origem = ${origem} and envio_id = ${envioId}::uuid and tenant_id = ${tenantId}::uuid and devolvido_em is null`));
    if (!g) return;
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await tx.execute(sql`select 1 from campanha_teto_mes where tenant_id = ${tenantId}::uuid and mes = ${g.mes}::date for update`);
        const [voltou] = linhas(await tx.execute(sql`
          update campanha_gasto set devolvido_em = clock_timestamp()
           where origem = ${origem} and envio_id = ${envioId}::uuid and tenant_id = ${tenantId}::uuid and devolvido_em is null returning preco_dm::int as preco`));
        if (voltou) await tx.execute(sql`update campanha_teto_mes set usado_dm = greatest(usado_dm - ${voltou.preco}, 0) where tenant_id = ${tenantId}::uuid and mes = ${g.mes}::date`);
      }),
    );
  }

  /**
   * Guarda no teto o que uma campanha vai gastar, na transação que a cria: ou as duas coisas ficam gravadas, ou nenhuma. Não cabendo, 409 com
   * o que ainda cabe (os números só vão a quem pode ver o teto).
   */
  async reservar(tx: Executor, r: { tenantId: string; campanhaId: string; mes: string; mensagens: number; cobranca: Cobranca; verOTeto: boolean }): Promise<void> {
    if (!(await this.travarMes(tx, r.tenantId, r.mes))) return;
    const preco = precoDe(r.cobranca);
    const total = preco * r.mensagens;
    const [cabe] = linhas(await tx.execute(sql`
      update campanha_teto_mes set marcado_dm = marcado_dm + ${total}
       where tenant_id = ${r.tenantId}::uuid and mes = ${r.mes}::date and (${total}::bigint = 0 or usado_dm + ajuste_dm + marcado_dm + ${total} <= teto_dm) returning 1 as ok`));
    if (!cabe) {
      const l = (await this.travarMes(tx, r.tenantId, r.mes))!;
      const cabem = Math.max(0, l.tetoDm - l.usadoDm - l.ajusteDm - l.marcadoDm);
      throw conflito(
        r.verOTeto
          ? `Esta campanha custa ${reais(emCentavos(total))}, e ainda ${cabem ? `cabem ${reais(emCentavos(cabem))}` : 'não cabe mais nada'} no teto do mês. Mude o teto, ou mande para menos gente.`
          : 'Esta campanha não cabe no teto do mês. Fale com o presidente.',
        'TETO_DO_MES', r.verOTeto ? { custo: emCentavos(total), cabe: emCentavos(cabem) } : undefined,
      );
    }
    await tx.execute(sql`
      insert into campanha_teto_reserva (campanha_id, tenant_id, mes, preco_dm, faltam) values (${r.campanhaId}::uuid, ${r.tenantId}::uuid, ${r.mes}::date, ${preco}, ${r.mensagens})`);
  }

  /** A campanha acabou, ou desistiram dela: o que estava guardado e não foi usado volta a caber. Repetir não solta duas vezes. */
  async soltar(tenantId: string, campanhaId: string): Promise<void> {
    if (!campanhasComTeto()) return;
    const [r] = linhas(await this.db.execute(sql`
      select to_char(mes, 'YYYY-MM-DD') as mes from campanha_teto_reserva where campanha_id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid`));
    if (!r) return;
    await repetirNoImpasse(() => this.db.transaction((tx) => this.soltarNaTransacao(tx, tenantId, campanhaId, r.mes)));
  }

  async soltarNaTransacao(tx: Executor, tenantId: string, campanhaId: string, mes: string): Promise<void> {
    await tx.execute(sql`select 1 from campanha_teto_mes where tenant_id = ${tenantId}::uuid and mes = ${mes}::date for update`);
    const [solta] = linhas(await tx.execute(sql`
      delete from campanha_teto_reserva where campanha_id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid returning (preco_dm::bigint * faltam)::float8 as valor`));
    if (solta) await tx.execute(sql`update campanha_teto_mes set marcado_dm = greatest(marcado_dm - ${Number(solta.valor)}, 0) where tenant_id = ${tenantId}::uuid and mes = ${mes}::date`);
  }

  /**
   * O teto novo (ou nenhum), na transação de quem confere a versão e o PIN. Vale já neste mês e nos que têm campanha marcada. Na primeira
   * escolha, o que já saiu no mês e o que está na fila entram na conta: o teto é do mês inteiro, e não do dia em que ele nasceu.
   */
  async aplicar(tx: Executor, tenantId: string, tetoCentavos: number | null, agora = new Date()): Promise<void> {
    if (tetoCentavos === null) return;
    const mes = mesDe(agora);
    await tx.execute(sql`
      update campanha_teto_mes set teto_dm = ${paraDm(tetoCentavos)}, chegou_em = case when usado_dm + ajuste_dm + ${precoEmDm('marketing')} <= ${paraDm(tetoCentavos)} then null else chegou_em end
       where tenant_id = ${tenantId}::uuid and mes >= ${mes}::date`);
    await this.contarOQueJaExiste(tx, tenantId, mes);
  }

  /** Põe no livro as mensagens do mês que saíram sem passar por aqui, guarda o que está na fila e refaz os dois totais. Repetir não muda nada. */
  async contarOQueJaExiste(tx: Executor, tenantId: string, mes: string): Promise<void> {
    if (!(await this.travarMes(tx, tenantId, mes))) return;
    const doMes = (col: SQL) => sql`${col} >= ${comecoDoMes(mes)} and ${col} < ${comecoDoMes(mesSeguinte(mes))}`;
    const marketing = precoEmDm('marketing');
    const utilidade = precoEmDm('utilidade');
    // Quando ela saiu, o número era este: só o da API oficial é cobrado, e só ele usa modelo.
    await tx.execute(sql`
      insert into campanha_gasto (tenant_id, mes, origem, envio_id, campanha_id, tipo, chave_telefone, oferta, cobranca, preco_dm, gasto_em)
      select e.tenant_id, ${mes}::date, 'campanha', e.id, e.campanha_id, 'campanha', ${sqlChaveTelefone(sql`e.telefone`)}, true,
             case when c.template_nome is null then 'nada' else 'marketing' end, case when c.template_nome is null then 0 else ${marketing} end, e.enviado_em
        from campanha_envio e join campanha c on c.id = e.campanha_id and c.tenant_id = e.tenant_id
       where e.tenant_id = ${tenantId}::uuid and e.status = 'enviado' and ${doMes(sql`e.enviado_em`)}
      on conflict (origem, envio_id) do nothing`);
    await tx.execute(sql`
      insert into campanha_gasto (tenant_id, mes, origem, envio_id, tipo, chave_telefone, oferta, cobranca, preco_dm, gasto_em)
      select e.tenant_id, ${mes}::date, 'automatica', e.id, e.tipo, e.chave_telefone, e.oferta,
             case when not n.oficial then 'nada' when e.oferta then 'marketing' else 'utilidade' end,
             case when not n.oficial then 0 when e.oferta then ${marketing} else ${utilidade} end, e.enviado_em
        from relacionamento_envio e
        cross join (select exists (select 1 from whatsapp_numero w where w.tenant_id = ${tenantId}::uuid and w.unidade_id is null and w.provedor = 'cloud') as oficial) n
       where e.tenant_id = ${tenantId}::uuid and e.status = 'enviado' and ${doMes(sql`e.enviado_em`)}
      on conflict (origem, envio_id) do nothing`);
    // O aviso da vaga ao banco de talentos (mig 438): marketing para a Meta, e não é oferta.
    await tx.execute(sql`
      insert into campanha_gasto (tenant_id, mes, origem, envio_id, tipo, chave_telefone, oferta, cobranca, preco_dm, gasto_em)
      select v.tenant_id, ${mes}::date, 'automatica', v.id, 'vaga_aberta', ${sqlChaveTelefone(sql`v.telefone`)}, false,
             case when v.wamid is null then 'nada' else 'marketing' end, case when v.wamid is null then 0 else ${marketing} end, v.enviado_em
        from vaga_aviso v where v.tenant_id = ${tenantId}::uuid and v.situacao = 'enviado' and ${doMes(sql`v.enviado_em`)}
      on conflict (origem, envio_id) do nothing`);
    await tx.execute(sql`
      insert into campanha_teto_reserva (campanha_id, tenant_id, mes, preco_dm, faltam)
      select c.id, c.tenant_id, greatest(date_trunc('month', c.inicia_em at time zone ${FUSO_SQL})::date, ${mes}::date),
             case when c.template_nome is null then 0 else ${marketing} end, n.pendentes
        from campanha c cross join lateral (select count(*)::int as pendentes from campanha_envio e where e.campanha_id = c.id and e.status = 'pendente') n
       where c.tenant_id = ${tenantId}::uuid and c.status in ('enviando', 'pausada') and n.pendentes > 0
      on conflict (campanha_id) do nothing`);
    await this.refazerOsTotais(tx, tenantId, mes);
  }

  /**
   * A conta do mês refeita pelo livro e pelas reservas. Quem ficou de fora na hora de mandar (pediu SAIR, já recebeu oferta) ainda estava
   * guardado, e a reserva desce para quem falta de verdade; a do mês passado passa para este.
   */
  async refazerOsTotais(tx: Executor, tenantId: string, mes: string): Promise<void> {
    if (!(await this.travarMes(tx, tenantId, mes))) return;
    await tx.execute(sql`update campanha_teto_reserva set mes = ${mes}::date where tenant_id = ${tenantId}::uuid and mes < ${mes}::date`);
    await tx.execute(sql`
      update campanha_teto_reserva r set faltam = x.pendentes
        from (select r2.campanha_id, (select count(*)::int from campanha_envio e where e.campanha_id = r2.campanha_id and e.status = 'pendente') as pendentes
                from campanha_teto_reserva r2 where r2.tenant_id = ${tenantId}::uuid) x
       where r.campanha_id = x.campanha_id and x.pendentes < r.faltam`);
    await tx.execute(sql`
      insert into campanha_teto_mes (tenant_id, mes, teto_dm)
      select distinct r.tenant_id, r.mes, t.teto_centavos::bigint * 100 from campanha_teto_reserva r join campanha_teto t on t.tenant_id = r.tenant_id
       where r.tenant_id = ${tenantId}::uuid and t.teto_centavos is not null on conflict do nothing`);
    await tx.execute(sql`
      update campanha_teto_mes m
         set usado_dm = coalesce((select sum(g.preco_dm) from campanha_gasto g where g.tenant_id = m.tenant_id and g.mes = m.mes and g.devolvido_em is null), 0),
             marcado_dm = coalesce((select sum(r.preco_dm::bigint * r.faltam) from campanha_teto_reserva r where r.tenant_id = m.tenant_id and r.mes = m.mes), 0)
       where m.tenant_id = ${tenantId}::uuid and m.mes >= ${mes}::date`);
  }

  /**
   * O que a Meta informou de marketing neste mês, contra o que o livro contou até a hora em que ela foi lida. O que passar entra na conta como
   * diferença; o que faltar, não: a mensagem de quem estava com o celular desligado é cobrada depois.
   */
  async acertarComAMeta(tenantId: string, agora = new Date()): Promise<void> {
    const mes = mesDe(agora);
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        if (!(await this.travarMes(tx, tenantId, mes))) return;
        const [meta] = linhas(await tx.execute(sql`
          select (extract(epoch from min(l.lido_em)) * 1000)::float8 as ate,
                 coalesce((select round(sum(g.custo) * 10000) from whatsapp_gasto g
                            where g.tenant_id = ${tenantId}::uuid and g.categoria = 'MARKETING' and g.tipo = 'REGULAR' and g.dia >= ${mes}::date and g.dia < ${mesSeguinte(mes)}::date), 0)::float8 as gasto
            from whatsapp_gasto_leitura l where l.tenant_id = ${tenantId}::uuid and l.lido_em is not null and coalesce(l.moeda, 'BRL') = 'BRL'`));
        if (!meta?.ate) return;
        await tx.execute(sql`
          update campanha_teto_mes m
             set meta_ate = ${instante(meta.ate)}, meta_dm = ${meta.gasto},
                 ajuste_dm = greatest(0, ${meta.gasto} - coalesce((select sum(g.preco_dm) from campanha_gasto g
                                where g.tenant_id = m.tenant_id and g.mes = m.mes and g.cobranca = 'marketing' and g.devolvido_em is null and g.gasto_em <= ${instante(meta.ate)}), 0))
           where m.tenant_id = ${tenantId}::uuid and m.mes = ${mes}::date`);
      }),
    );
  }

  /** O mês como a tela mostra: cada campanha e cada automática no centavo, e a soma delas. `null` sem teto em uso. */
  async lerMes(ex: Executor, tenantId: string, mes: string): Promise<MesDoTeto | null> {
    const [m] = linhas(await ex.execute(sql`
      select t.teto_centavos::int as teto, coalesce(m.ajuste_dm, 0)::float8 as ajuste, (extract(epoch from m.chegou_em) * 1000)::float8 as chegou
        from campanha_teto t left join campanha_teto_mes m on m.tenant_id = t.tenant_id and m.mes = ${mes}::date
       where t.tenant_id = ${tenantId}::uuid and t.teto_centavos is not null`));
    if (!m) return null;
    const nome = sql`coalesce(p.nome, 'Campanha de ' || to_char(c.criado_em at time zone ${FUSO_SQL}, 'DD/MM'))`;
    const parte = (l: any): ParteDoMes => ({
      nome: l.nome ?? NOME_DA_AUTOMATICA[l.tipo] ?? 'Automática', mensagens: Number(l.n), centavos: emCentavos(Number(l.valor)), campanhaId: l.campanha ?? null, tipo: l.campanha ? null : (l.tipo ?? null),
    });
    const saiu = linhas(await ex.execute(sql`
      select g.campanha_id::text as campanha, case when g.origem = 'automatica' then g.tipo end as tipo,
             case when g.origem = 'campanha' then coalesce(${nome}, 'Campanha apagada') end as nome, count(*)::int as n, sum(g.preco_dm)::float8 as valor
        from campanha_gasto g left join campanha c on c.id = g.campanha_id and c.tenant_id = g.tenant_id left join campanha_proposta p on p.campanha_id = c.id
       where g.tenant_id = ${tenantId}::uuid and g.mes = ${mes}::date and g.devolvido_em is null
       group by 1, 2, 3 order by max(g.gasto_em) desc, 3 nulls last, 2`)).map(parte);
    // A mensagem que a Meta cobrou e não passou por aqui: a de um aplicativo ligado ao mesmo número, por exemplo.
    if (m.ajuste >= 50) saiu.push({ nome: 'O que a Meta informou a mais', mensagens: 0, centavos: emCentavos(m.ajuste), campanhaId: null, tipo: null });
    const marcado = linhas(await ex.execute(sql`
      select r.campanha_id::text as campanha, ${nome} as nome, r.faltam as n, (r.preco_dm::bigint * r.faltam)::float8 as valor
        from campanha_teto_reserva r join campanha c on c.id = r.campanha_id left join campanha_proposta p on p.campanha_id = c.id
       where r.tenant_id = ${tenantId}::uuid and r.mes = ${mes}::date and r.faltam > 0 order by c.inicia_em nulls first, c.criado_em, c.id`)).map(parte);
    return { quadro: quadroDoTeto(m.teto, saiu, marcado), saiu, marcado, chegouEm: m.chegou ?? null };
  }

  /** O teto e o que ainda cabe num mês, em décimos de milésimo. O mês que ninguém gastou ainda tem o teto inteiro. Nulo sem teto em uso. */
  async livreNoMes(ex: Executor, tenantId: string, mes: string): Promise<{ teto: number; livre: number } | null> {
    const [l] = linhas(await ex.execute(sql`
      select t.teto_centavos::float8 * 100 as teto, greatest(0, t.teto_centavos::bigint * 100 - coalesce(m.usado_dm + m.ajuste_dm + m.marcado_dm, 0))::float8 as livre
        from campanha_teto t left join campanha_teto_mes m on m.tenant_id = t.tenant_id and m.mes = ${mes}::date
       where t.tenant_id = ${tenantId}::uuid and t.teto_centavos is not null`));
    return l ? { teto: Number(l.teto), livre: Number(l.livre) } : null;
  }

  /** Quantas ofertas esta pessoa já recebeu no mês, por qualquer campanha ou automática. */
  private async ofertasNoMes(ex: Executor, tenantId: string, mes: string, chave: string): Promise<number> {
    const [r] = linhas(await ex.execute(sql`
      select count(*)::int as n from campanha_gasto
       where tenant_id = ${tenantId}::uuid and mes = ${mes}::date and chave_telefone = ${chave} and oferta and devolvido_em is null`));
    return Number(r?.n ?? 0);
  }

  private async recebeuHaPouco(ex: Executor, tenantId: string, chave: string, desde: Date): Promise<boolean> {
    return linhas(await ex.execute(sql`
      select 1 from campanha_gasto where tenant_id = ${tenantId}::uuid and chave_telefone = ${chave} and oferta and devolvido_em is null and gasto_em > ${instante(desde.getTime())} limit 1`)).length > 0;
  }

  /** Quanto está guardado para a próxima mensagem desta campanha. A reserva do mês que passou vem junto para este. */
  private async guardadoPara(tx: Executor, tenantId: string, campanhaId: string, mes: string): Promise<number> {
    const [r] = linhas(await tx.execute(sql`
      select to_char(mes, 'YYYY-MM-DD') as mes, preco_dm::int as preco, faltam::int as faltam
        from campanha_teto_reserva where campanha_id = ${campanhaId}::uuid and tenant_id = ${tenantId}::uuid for update`));
    if (!r || r.faltam <= 0) return 0;
    if (r.mes !== mes) {
      const valor = r.preco * r.faltam;
      await tx.execute(sql`update campanha_teto_mes set marcado_dm = greatest(marcado_dm - ${valor}, 0) where tenant_id = ${tenantId}::uuid and mes = ${r.mes}::date`);
      await tx.execute(sql`update campanha_teto_mes set marcado_dm = marcado_dm + ${valor} where tenant_id = ${tenantId}::uuid and mes = ${mes}::date`);
      await tx.execute(sql`update campanha_teto_reserva set mes = ${mes}::date where campanha_id = ${campanhaId}::uuid`);
    }
    return r.preco;
  }

  /**
   * Trava a linha do mês, criando a primeira pelo teto escolhido. `null`: ninguém escolheu o teto. A leitura do teto espera quem o está mudando
   * (`for share`), para o mês novo não nascer com o valor velho.
   */
  private async travarMes(tx: Executor, tenantId: string, mes: string): Promise<LinhaDoMes | null> {
    const ler = async (): Promise<LinhaDoMes | null> => {
      const [l] = linhas(await tx.execute(sql`
        select m.teto_dm::float8 as "tetoDm", m.usado_dm::float8 as "usadoDm", m.marcado_dm::float8 as "marcadoDm", m.ajuste_dm::float8 as "ajusteDm"
          from campanha_teto_mes m join campanha_teto t on t.tenant_id = m.tenant_id
         where m.tenant_id = ${tenantId}::uuid and m.mes = ${mes}::date and t.teto_centavos is not null for update of m`));
      return l ?? null;
    };
    const ja = await ler();
    if (ja) return ja;
    await tx.execute(sql`
      insert into campanha_teto_mes (tenant_id, mes, teto_dm)
      select x.tenant_id, ${mes}::date, x.teto_centavos::bigint * 100
        from (select tenant_id, teto_centavos from campanha_teto where tenant_id = ${tenantId}::uuid and teto_centavos is not null for share) x
      on conflict (tenant_id, mes) do nothing`);
    return ler();
  }
}

/** "R$ 1.234,56", com o espaço que não quebra. */
export const reais = (centavos: number): string => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
