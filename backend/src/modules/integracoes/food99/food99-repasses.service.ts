import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { ehServidorLocal } from '../../../common/modo';
import { fetchExterno } from '../../../common/fetch-externo';
import { hojeISO, somarDias } from '../../../common/data';
import { JANELA_DO_CASAR } from '../../banco-repasses/casar-pelo-valor';
import {
  DIAS_DAS_SEMANAS,
  HORAS_ENTRE_LEITURAS,
  POR_PAGINA,
  TETO_DE_PAGINAS,
  erroDaResposta,
  esperaDepoisDaFalha,
  formaDaResposta,
  janelas,
  lerJsonDa99,
  linhasDaFatura,
  listaDaPagina,
  paraDaApi,
  primeiroDiaDasFaturas,
  semanasDoRepasse,
  type LinhaDaFatura,
  type SemanaDoRepasse,
} from './food99-repasses.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS REPASSES DA 99 PELA FINANCIAL API (R4a da versão 8 do Mister, mig 549). A NUVEM lê, de 6 em 6 horas por integração, a fatura
// de cada pedido e os repasses semanais da loja na 99, grava (só nuvem) e casa cada repasse com o crédito do extrato do banco
// (Financeiro › Banco e repasses). O servidor da loja não roda isto (as tabelas não existem lá).
//
// A doc (lida no portal em 03/12/2026, V20):
//   token  — POST /v3/auth/authtoken/signIn  { retailer: app_id, secret: app_secret } → { accessToken, expiresIn }; só para as
//            Financial APIs.
//   fatura — POST /v3/finance/finance/getShopBillDetail  (Authorization: Bearer) { acceptor_code: app_shop_id, page_no,
//            page_size ≤ 200, start_date, end_date (YYYYMMDD) } → data: { data[], total_num, total_page, page_size, page_no }.
//   semana — POST /v3/finance/finance/getShopBillWeek, o mesmo corpo.
//   erros  — 10001 sistema, 10002 parâmetro, 110002/110003 formato da data, 110004 só 3 meses para trás, 110005 período de
//            no máximo 31 dias, 110006 início depois do fim.
//
// A cadência longa mora no BANCO (V104): a volta é de 5 min e cada integração tem a sua `proxima_em`; a vez é reservada por
// gravação condicional (V151) e o fim confere que a reserva ainda é desta tentativa.

const BASE = () => process.env.FOOD99_BASE_URL || 'https://openapi.99food.com';
/** Prazo de cada chamada à 99 (o fetchExterno corta; a leitura inteira tem a reserva de 15 min). */
const PRAZO_MS = 20_000;
/** Integrações lidas por volta (cada uma em sequência). */
const POR_VOLTA = 5;
/** A reserva que passou disso é de uma tentativa que morreu (deploy no meio): outra volta pode pegar. */
const RESERVA_VENCE_MIN = 15;

export class ErroDa99 extends Error {
  constructor(
    readonly codigo: string,
    readonly motivo: string,
  ) {
    super(`99 recusou (${codigo}): ${motivo}`);
  }
}

interface Reservada {
  integracaoId: string;
  tenantId: string;
  unidadeId: string | null;
  appShopId: string;
  appId: string;
  appSecret: string;
  faturasAte: string | null;
  falhas: number;
}

const rows = (r: any): any[] => r?.rows ?? r ?? [];

@Injectable()
export class Food99RepassesService {
  private readonly log = new Logger('Food99Repasses');
  /** O token da Financial API por app (o app é global, do ambiente). Cache do processo; a validade vem da 99. */
  private readonly tokens = new Map<string, { token: string; vence: number }>();
  private rodando = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ── a volta ───────────────────────────────────────────────────────────────────────────────────────────────────────

  @Interval(5 * 60_000)
  async volta(): Promise<void> {
    if (ehServidorLocal()) return;
    if (this.rodando) return;
    this.rodando = true;
    try {
      await this.casarPendentes();
      await this.garantirLeituras();
      const marca = randomUUID();
      for (const r of await this.reservar(marca)) await this.lerUma(r, marca);
      await this.casarPendentes();
    } catch (e: any) {
      this.log.error(`volta dos repasses da 99 falhou: ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }

  /**
   * Uma linha de leitura para cada integração ativa da 99 (set-based; a loja muda junto com a integração). `soDaEmpresa` só no
   * teste (V32): a rotina de verdade é de todas as empresas.
   */
  async garantirLeituras(soDaEmpresa?: string): Promise<void> {
    await this.db.execute(sql`
      insert into repasse_99_leitura (integracao_id, tenant_id, unidade_id)
      select i.id, i.tenant_id, i.unidade_id
        from integracao i
       where i.canal = '99food' and i.ativo and coalesce(i.merchant_id, '') <> ''
         ${soDaEmpresa ? sql`and i.tenant_id = ${soDaEmpresa}` : sql``}
      on conflict (integracao_id) do update
         set unidade_id = excluded.unidade_id, atualizado_em = clock_timestamp()
       where repasse_99_leitura.unidade_id is distinct from excluded.unidade_id`);
  }

  /** Reserva as integrações vencidas (a reserva antiga, de uma tentativa que morreu, vence em 15 min). `soDaEmpresa`: só teste. */
  async reservar(marca: string, limite = POR_VOLTA, soDaEmpresa?: string): Promise<Reservada[]> {
    const r = rows(
      await this.db.execute(sql`
        with alvo as (
          select r.integracao_id
            from repasse_99_leitura r
            join integracao i on i.id = r.integracao_id
           where i.canal = '99food' and i.ativo and coalesce(i.merchant_id, '') <> ''
             ${soDaEmpresa ? sql`and r.tenant_id = ${soDaEmpresa}` : sql``}
             and r.proxima_em <= clock_timestamp()
             and (r.rodando_desde is null or r.rodando_desde < clock_timestamp() - make_interval(mins => ${RESERVA_VENCE_MIN}))
           order by r.proxima_em
           limit ${limite}
             for update of r skip locked
        )
        update repasse_99_leitura r
           set rodando_desde = clock_timestamp(), rodando_por = ${marca}, atualizado_em = clock_timestamp()
          from alvo, integracao i
         where r.integracao_id = alvo.integracao_id and i.id = r.integracao_id
        returning r.integracao_id::text as integracao_id, r.tenant_id::text as tenant_id, r.unidade_id::text as unidade_id,
                  r.faturas_ate::text as faturas_ate, r.falhas, i.merchant_id, i.client_id, i.client_secret`),
    );
    const appIdEnv = (process.env.FOOD99_APP_ID ?? '').trim();
    const secretEnv = (process.env.FOOD99_APP_SECRET ?? '').trim();
    return r.map((x) => ({
      integracaoId: x.integracao_id as string,
      tenantId: x.tenant_id as string,
      unidadeId: (x.unidade_id as string | null) ?? null,
      appShopId: String(x.merchant_id).trim(),
      appId: appIdEnv || String(x.client_id ?? '').trim(),
      appSecret: secretEnv || String(x.client_secret ?? '').trim(),
      faturasAte: (x.faturas_ate as string | null) ?? null,
      falhas: Number(x.falhas ?? 0),
    }));
  }

  /** Lê as faturas e as semanas de UMA integração reservada e fecha a reserva (sucesso ou erro). Nunca lança. */
  async lerUma(r: Reservada, marca: string): Promise<void> {
    try {
      if (!r.appId || !r.appSecret) throw new ErroDa99('sem_credencial', 'o app da 99 não está configurado no ambiente');
      const hoje = hojeISO();
      let pedidos = 0;
      for (const j of janelas(primeiroDiaDasFaturas(r.faturasAte, hoje), hoje)) {
        const lidas = await this.lerPaginas(r, '/v3/finance/finance/getShopBillDetail', j.de, j.ate);
        const { linhas, recusadas } = linhasDaFatura(lidas);
        if (recusadas) this.log.warn(`repasses 99 loja ${r.appShopId}: ${recusadas} linha(s) da fatura sem tipo ou sem valor (${j.de} a ${j.ate})`);
        await this.gravarFaturas(r, linhas);
        pedidos += linhas.length;
        // Progresso: a janela inteira foi lida e gravada. A próxima leitura começa 10 dias antes daqui.
        await this.db.execute(sql`
          update repasse_99_leitura set faturas_ate = ${j.ate}::date, atualizado_em = clock_timestamp()
           where integracao_id = ${r.integracaoId} and rodando_por = ${marca}`);
      }
      let semanas = 0;
      for (const j of janelas(somarDias(hoje, -(DIAS_DAS_SEMANAS - 1)), hoje)) {
        const lidas = await this.lerPaginas(r, '/v3/finance/finance/getShopBillWeek', j.de, j.ate);
        const { semanas: lista, recusadas } = semanasDoRepasse(lidas);
        if (recusadas) this.log.warn(`repasses 99 loja ${r.appShopId}: ${recusadas} repasse(s) semanal(is) sem id ou sem valor`);
        await this.gravarSemanas(r, lista);
        semanas += lista.length;
      }
      await this.db.execute(sql`
        update repasse_99_leitura
           set lido_em = clock_timestamp(), proxima_em = clock_timestamp() + make_interval(hours => ${HORAS_ENTRE_LEITURAS}),
               pedidos_lidos = ${pedidos}, semanas_lidas = ${semanas}, falhas = 0, erro_em = null, erro_codigo = null,
               erro_motivo = null, rodando_desde = null, rodando_por = null, atualizado_em = clock_timestamp()
         where integracao_id = ${r.integracaoId} and rodando_por = ${marca}`);
      this.log.log(`repasses 99 loja ${r.appShopId}: ${pedidos} linha(s) da fatura e ${semanas} repasse(s) semanal(is) lidos`);
    } catch (e: any) {
      const codigo = e instanceof ErroDa99 ? e.codigo : String(e?.code ?? 'rede').slice(0, 40);
      const motivo = String(e instanceof ErroDa99 ? e.motivo : (e?.message ?? e)).slice(0, 500); // cabe a forma da resposta do erro de formato (ERR-1246)
      const espera = esperaDepoisDaFalha(r.falhas + 1);
      this.log.warn(`repasses 99 loja ${r.appShopId}: leitura falhou (${codigo}): ${motivo}; tenta de novo em ${Math.round(espera / 60_000)} min`);
      await this.db
        .execute(sql`
          update repasse_99_leitura
             set erro_em = clock_timestamp(), erro_codigo = ${codigo}, erro_motivo = ${motivo}, falhas = falhas + 1,
                 proxima_em = clock_timestamp() + make_interval(secs => ${Math.round(espera / 1000)}),
                 rodando_desde = null, rodando_por = null, atualizado_em = clock_timestamp()
           where integracao_id = ${r.integracaoId} and rodando_por = ${marca}`)
        .catch((x: any) => this.log.error(`repasses 99 loja ${r.appShopId}: não gravou a falha: ${x?.message ?? x}`));
    }
  }

  // ── a 99 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** O token da Financial API (cache por app, com 5 min de folga). `renovar` = o anterior foi recusado. */
  async token(appId: string, appSecret: string, renovar = false): Promise<string> {
    const guardado = this.tokens.get(appId);
    if (!renovar && guardado && guardado.vence > Date.now()) return guardado.token;
    const res = await fetchExterno(
      `${BASE()}/v3/auth/authtoken/signIn`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ retailer: appId, secret: appSecret }) },
      PRAZO_MS,
    );
    const txt = await res.text();
    let j: any = null;
    try {
      j = lerJsonDa99(txt);
    } catch {
      throw new ErroDa99(`http_${res.status}`, 'o token da Financial API voltou sem JSON');
    }
    const d = j?.accessToken ? j : j?.data;
    const token = typeof d?.accessToken === 'string' ? d.accessToken : '';
    if (!res.ok || !token) {
      // Os dois envelopes de erro da 99; sem nenhum, a FORMA da resposta (chaves e tipos, sem valores) — ERR-1246.
      const erro = erroDaResposta(j);
      throw new ErroDa99(erro?.codigo ?? `http_${res.status}`, `token da Financial API recusado: ${erro?.texto ?? formaDaResposta(j)}`.slice(0, 480));
    }
    // `expiresIn` em segundos (a doc só diz "o tempo até vencer"); sem ele, 1 h. Teto de 24 h; folga de 5 min.
    const s = Number(d.expiresIn);
    const validade = Number.isFinite(s) && s > 0 ? Math.min(s, 86_400) * 1000 : 3_600_000;
    this.tokens.set(appId, { token, vence: Date.now() + Math.max(60_000, validade - 300_000) });
    return token;
  }

  /** Uma página de uma consulta financeira. O 401 renova o token uma vez. */
  async pagina(r: Reservada, caminho: string, corpo: Record<string, unknown>): Promise<{ lista: unknown[]; paginas: number }> {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const token = await this.token(r.appId, r.appSecret, tentativa > 0);
      const res = await fetchExterno(
        `${BASE()}${caminho}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(corpo) },
        PRAZO_MS,
      );
      if (res.status === 401 && tentativa === 0) {
        this.tokens.delete(r.appId);
        continue;
      }
      const txt = await res.text();
      let j: any;
      try {
        j = lerJsonDa99(txt);
      } catch {
        throw new ErroDa99(`http_${res.status}`, `${caminho} voltou sem JSON`);
      }
      // O erro no corpo, nos dois envelopes da 99 (`errno` da doc e `error_code` visto na nuvem — ERR-1246).
      const erro = erroDaResposta(j);
      if (erro) throw new ErroDa99(erro.codigo, `${caminho}: ${erro.texto}`);
      if (!res.ok) throw new ErroDa99(`http_${res.status}`, `${caminho}: ${formaDaResposta(j)}`.slice(0, 480));
      // A lista nas duas formas da doc; a janela vazia só com o total escrito zero. Sem lista: o motivo leva a FORMA da
      // resposta (chaves e tipos, sem valores) — a 1ª leitura na nuvem voltou "sem a lista" e não dava para saber por quê (ERR-1246).
      const pagina = listaDaPagina(j);
      if (!pagina) throw new ErroDa99('formato', `${caminho} voltou sem a lista "data": ${formaDaResposta(j)}`.slice(0, 480));
      return pagina;
    }
    throw new ErroDa99('http_401', `${caminho}: token recusado duas vezes`);
  }

  /** Todas as páginas de uma consulta de `de` a `ate` (no máximo 31 dias). Passou do teto, para com erro. */
  async lerPaginas(r: Reservada, caminho: string, de: string, ate: string): Promise<unknown[]> {
    const tudo: unknown[] = [];
    for (let p = 1; p <= TETO_DE_PAGINAS; p++) {
      const { lista, paginas } = await this.pagina(r, caminho, {
        acceptor_code: r.appShopId,
        page_no: p,
        page_size: POR_PAGINA,
        start_date: paraDaApi(de),
        end_date: paraDaApi(ate),
      });
      tudo.push(...lista);
      if (!lista.length || p >= paginas) return tudo;
    }
    throw new ErroDa99('paginas', `${caminho}: mais de ${TETO_DE_PAGINAS} páginas de ${de} a ${ate}`);
  }

  // ── gravar ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** As linhas da fatura, em lotes de 500, sem repetidos (a chave já é única por janela). Só regrava o que mudou. */
  async gravarFaturas(r: Pick<Reservada, 'tenantId' | 'unidadeId' | 'integracaoId'>, linhas: LinhaDaFatura[]): Promise<void> {
    for (let i = 0; i < linhas.length; i += 500) {
      const lote = linhas.slice(i, i + 500).map((l) => ({
        chave: l.chave,
        pedido_99: l.pedido99,
        tipo: l.tipo,
        entrega: l.entrega,
        ocorrido_em: l.ocorridoEm,
        cancelado_em: l.canceladoEm,
        refeicao: l.refeicao,
        promocao_loja: l.promocaoLoja,
        promocao_99: l.promocao99,
        entrega_loja: l.entregaLoja,
        gorjeta: l.gorjeta,
        entrega_gratis_loja: l.entregaGratisLoja,
        entrega_gratis_99: l.entregaGratis99,
        comissao_base: l.comissaoBase,
        comissao_taxa: l.comissaoTaxa,
        comissao: l.comissao,
        comissao_subsidio: l.comissaoSubsidio,
        logistica: l.logistica,
        taxa_pagamento: l.taxaPagamento,
        pedido_minimo: l.pedidoMinimo,
        pedido: l.pedido,
        repasse: l.repasse,
        repasse_previsto_em: l.repassePrevistoEm,
        dia_pagamento_id: l.diaPagamentoId,
        bruto: l.bruto,
      }));
      await this.db.execute(sql`
        insert into repasse_99_pedido as p (
          tenant_id, unidade_id, integracao_id, chave, pedido_99, tipo, entrega, ocorrido_em, cancelado_em, refeicao_centavos,
          promocao_loja_centavos, promocao_99_centavos, entrega_loja_centavos, gorjeta_centavos, entrega_gratis_loja_centavos,
          entrega_gratis_99_centavos, comissao_base_centavos, comissao_taxa, comissao_centavos, comissao_subsidio_centavos,
          logistica_centavos, taxa_pagamento_centavos, pedido_minimo_centavos, pedido_centavos, repasse_centavos,
          repasse_previsto_em, dia_pagamento_id, bruto)
        select ${r.tenantId}::uuid, ${r.unidadeId}::uuid, ${r.integracaoId}::uuid, x.chave, x.pedido_99, x.tipo, x.entrega,
               x.ocorrido_em, x.cancelado_em, x.refeicao, x.promocao_loja, x.promocao_99, x.entrega_loja, x.gorjeta,
               x.entrega_gratis_loja, x.entrega_gratis_99, x.comissao_base, x.comissao_taxa, x.comissao, x.comissao_subsidio,
               x.logistica, x.taxa_pagamento, x.pedido_minimo, x.pedido, x.repasse, x.repasse_previsto_em, x.dia_pagamento_id,
               coalesce(x.bruto, '{}'::jsonb)
          from jsonb_to_recordset(${JSON.stringify(lote)}::jsonb) as x(
               chave text, pedido_99 text, tipo smallint, entrega smallint, ocorrido_em timestamptz, cancelado_em timestamptz,
               refeicao bigint, promocao_loja bigint, promocao_99 bigint, entrega_loja bigint, gorjeta bigint,
               entrega_gratis_loja bigint, entrega_gratis_99 bigint, comissao_base bigint, comissao_taxa integer, comissao bigint,
               comissao_subsidio bigint, logistica bigint, taxa_pagamento bigint, pedido_minimo bigint, pedido bigint,
               repasse bigint, repasse_previsto_em date, dia_pagamento_id text, bruto jsonb)
        on conflict (tenant_id, chave) do update set
          unidade_id = excluded.unidade_id, integracao_id = excluded.integracao_id, entrega = excluded.entrega,
          cancelado_em = excluded.cancelado_em, refeicao_centavos = excluded.refeicao_centavos,
          promocao_loja_centavos = excluded.promocao_loja_centavos, promocao_99_centavos = excluded.promocao_99_centavos,
          entrega_loja_centavos = excluded.entrega_loja_centavos, gorjeta_centavos = excluded.gorjeta_centavos,
          entrega_gratis_loja_centavos = excluded.entrega_gratis_loja_centavos,
          entrega_gratis_99_centavos = excluded.entrega_gratis_99_centavos, comissao_base_centavos = excluded.comissao_base_centavos,
          comissao_taxa = excluded.comissao_taxa, comissao_centavos = excluded.comissao_centavos,
          comissao_subsidio_centavos = excluded.comissao_subsidio_centavos, logistica_centavos = excluded.logistica_centavos,
          taxa_pagamento_centavos = excluded.taxa_pagamento_centavos, pedido_minimo_centavos = excluded.pedido_minimo_centavos,
          pedido_centavos = excluded.pedido_centavos, repasse_previsto_em = excluded.repasse_previsto_em,
          dia_pagamento_id = excluded.dia_pagamento_id, bruto = excluded.bruto, atualizado_em = clock_timestamp()
        where p.bruto is distinct from excluded.bruto or p.unidade_id is distinct from excluded.unidade_id`);
    }
  }

  /** Os repasses semanais (sem repetidos — `semanasDoRepasse` já tirou). O par com o extrato não muda por aqui. */
  async gravarSemanas(r: Pick<Reservada, 'tenantId' | 'unidadeId' | 'integracaoId'>, semanas: SemanaDoRepasse[]): Promise<void> {
    if (!semanas.length) return;
    const lote = semanas.map((s) => ({
      week_payment_id: s.weekPaymentId,
      saque_em: s.saqueEm,
      valor: s.valor,
      valor_cnpj: s.valorCnpj,
      cerc: s.cerc,
      periodo_de: s.periodoDe,
      periodo_ate: s.periodoAte,
      moeda: s.moeda,
      responsavel: s.responsavel,
      dias: s.dias,
    }));
    await this.db.execute(sql`
      insert into repasse_99_semana as s (
        tenant_id, unidade_id, integracao_id, week_payment_id, saque_em, valor_centavos, valor_cnpj_centavos, cerc_centavos,
        periodo_de, periodo_ate, moeda, responsavel, dias)
      select ${r.tenantId}::uuid, ${r.unidadeId}::uuid, ${r.integracaoId}::uuid, x.week_payment_id, x.saque_em, x.valor,
             x.valor_cnpj, x.cerc, x.periodo_de, x.periodo_ate, x.moeda, x.responsavel, coalesce(x.dias, '[]'::jsonb)
        from jsonb_to_recordset(${JSON.stringify(lote)}::jsonb) as x(
             week_payment_id text, saque_em date, valor bigint, valor_cnpj bigint, cerc bigint, periodo_de date, periodo_ate date,
             moeda text, responsavel text, dias jsonb)
      on conflict (tenant_id, week_payment_id) do update set
        unidade_id = excluded.unidade_id, integracao_id = excluded.integracao_id, saque_em = excluded.saque_em,
        valor_centavos = excluded.valor_centavos, valor_cnpj_centavos = excluded.valor_cnpj_centavos,
        cerc_centavos = excluded.cerc_centavos, periodo_de = excluded.periodo_de, periodo_ate = excluded.periodo_ate,
        moeda = excluded.moeda, responsavel = excluded.responsavel, dias = excluded.dias, lido_em = clock_timestamp(),
        atualizado_em = clock_timestamp()`);
  }

  // ── casar com o extrato ───────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Casa cada repasse sem par com o crédito do extrato: o MESMO valor, de 2 dias antes a 5 depois do dia do depósito, na loja
   * do repasse (ou em qualquer loja da empresa, se o repasse não tem loja — V4), num lançamento ainda sem situação final
   * ("A conferir" ou "Só no banco"), sem outro repasse, que a pessoa não marcou como outra coisa. Um par só quando os dois se
   * escolhem (o repasse escolhe o crédito mais perto do dia; o crédito, o repasse mais perto). O par antigo cujo lançamento saiu
   * por uma retificação do banco é refeito. Uma instrução só; duas voltas ao mesmo tempo esbarram no índice único (23505) e a
   * segunda tenta na volta seguinte. Devolve quantos casaram.
   */
  async casarPendentes(tenantId?: string): Promise<number> {
    try {
      return await this.db.transaction(async (tx: any) => {
        const [r] = rows(
          await tx.execute(sql`
          with pendente as (
            select s.id, s.tenant_id, s.unidade_id, s.saque_em, s.valor_centavos, s.lancamento_id as antes
              from repasse_99_semana s
             where s.valor_centavos > 0 and s.saque_em is not null
               ${tenantId ? sql`and s.tenant_id = ${tenantId}` : sql``}
               and not exists (select 1 from banco_lancamento x
                                where x.id = s.lancamento_id and x.retificado_em is null and x.situacao = 'casado')
          ),
          candidato as (
            select p.id as semana_id, p.antes, l.id as lancamento_id, abs(l.data - p.saque_em) as dist, l.data, p.saque_em
              from pendente p
              join banco_lancamento l
                on l.tenant_id = p.tenant_id
               and (p.unidade_id is null or l.unidade_id = p.unidade_id)
               and l.valor_centavos = p.valor_centavos
               and l.data between p.saque_em - ${JANELA_DO_CASAR.antes}::int and p.saque_em + ${JANELA_DO_CASAR.depois}::int
               and l.situacao in ('a_conferir', 'so_no_banco')
               and l.retificado_em is null
               and (l.tipo is null or l.tipo = 'venda_99')
               and not exists (select 1 from repasse_99_semana o where o.lancamento_id = l.id and o.id <> p.id)
          ),
          ordenado as (
            select c.*,
                   row_number() over (partition by c.semana_id order by c.dist, c.data, c.lancamento_id) as do_repasse,
                   row_number() over (partition by c.lancamento_id order by c.dist, c.saque_em, c.semana_id) as do_credito
              from candidato c
          ),
          par as (select semana_id, antes, lancamento_id from ordenado where do_repasse = 1 and do_credito = 1),
          lanc as (
            update banco_lancamento l
               set situacao = 'casado', fonte = '99', tipo = coalesce(l.tipo, 'venda_99')
              from par
             where l.id = par.lancamento_id and l.situacao in ('a_conferir', 'so_no_banco') and l.retificado_em is null
            returning l.id
          ),
          sem as (
            update repasse_99_semana s
               set lancamento_id = par.lancamento_id, casado_em = clock_timestamp(), atualizado_em = clock_timestamp()
              from par
              join lanc on lanc.id = par.lancamento_id
             where s.id = par.semana_id and s.lancamento_id is not distinct from par.antes
            returning s.id
          )
          select (select count(*) from lanc)::int as creditos, (select count(*) from sem)::int as repasses`),
        );
        // Gravação condicional dos dois lados (V111): se outra volta mudou um repasse no meio, o crédito ficaria "casado" sem
        // repasse — desfaz tudo e tenta na volta seguinte.
        if (Number(r?.creditos ?? 0) !== Number(r?.repasses ?? 0)) throw new CasamentoCruzado();
        const n = Number(r?.repasses ?? 0);
        if (n) this.log.log(`repasses 99: ${n} repasse(s) casado(s) com o extrato`);
        return n;
      });
    } catch (e: any) {
      // 23505: outra volta casou o mesmo crédito ao mesmo tempo; CasamentoCruzado: idem, pelo repasse. A transação desfez tudo.
      if (e instanceof CasamentoCruzado || e?.code === '23505' || e?.cause?.code === '23505') return 0;
      throw e;
    }
  }
}

class CasamentoCruzado extends Error {
  constructor() {
    super('o casamento cruzou com outra volta');
  }
}
