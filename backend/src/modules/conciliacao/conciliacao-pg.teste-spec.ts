import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool, type PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import type { AuthUser } from '../../auth/auth-user';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { BancoRepassesService } from '../banco-repasses/banco-repasses.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { ConciliacaoAjustesService } from './conciliacao-ajustes.service';
import { ConciliacaoDecisoesService } from './conciliacao-decisoes.service';
import { ConciliacaoPinService } from './conciliacao-pin.service';
import { ConciliacaoTaxasService } from './conciliacao-taxas.service';
import type { FormaCombinada } from './conciliacao.regras';
import { ConciliacaoService, type LinhaDaTela } from './conciliacao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS da conciliação com Postgres (não roda sozinho: o jest pega só `.spec.ts`). As tabelas só da nuvem sobem num schema de
// cada spec (LIC-088, ERR-451), com os serviços de verdade. Tudo inventado.

export const URL_PG = process.env.TEST_PG_URL;

const migration = (arq: string) => readFileSync(join(__dirname, '../../../../database/migrations', arq), 'utf8');
/** Só da nuvem: o banco da loja não as tem. A 619 vai duas vezes — a segunda não muda nada nem falha. */
const SO_DA_NUVEM = [
  '499_banco_e_repasses.sql', '520_banco_conta_identidade.sql', '526_banco_retificacao.sql', '528_banco_saldo_instante_e_correcao.sql', '532_banco_lancamento_instante.sql',
  '549_99_repasses_pela_api.sql', '407_taxas_e_margem_por_loja.sql', '417_mister_numero_e_entrada.sql', '428_mister_proposta.sql', '433_mister_proposta_link.sql',
  '598_mister_pin_de_aprovacao.sql', '619_conciliacao.sql', '619_conciliacao.sql',
];
export const TABELAS = [
  'conciliacao_ajuste', 'conciliacao_casamento', 'conciliacao_config', 'conciliacao_fechamento', 'conciliacao_fechamento_item', 'conciliacao_informado',
  'conciliacao_informado_item', 'conciliacao_marca', 'conciliacao_mes', 'conciliacao_pin', 'taxa_combinada',
];
/** Só o relógio é de mentira: os temporizadores do pg e do Node continuam os de verdade. */
const SO_O_RELOGIO: any[] = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'];
export const PIN = '730951';
export const PIN_ERRADO = '111111';
export const codigo = (code: string, details?: unknown) => ({ response: expect.objectContaining({ code, ...(details ? { details } : {}) }) });
export const recusou = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? r.reason?.response?.code ?? String(r.reason) : 'passou');
/** O que foi à tela, sem os códigos internos e sem as horas: um pedaço de uuid, ou o milésimo de uma hora, não pode passar por valor nem por conta. */
export const semCodigos = (v: unknown) => semSorteio(v).replace(/\b[0-9a-f]{16,}\b/gi, '');

interface Loja99 {
  refeicao: number;
  comissao?: number;
  taxa?: number;
  promo?: number;
  tipo?: number;
  pedido?: string;
}

/** `hoje`: o relógio parado do JavaScript (o do banco é sempre o de verdade). `mais`: outras migrations só da nuvem. */
export function montarConciliacao(nome: string, { hoje = null, mais = [] }: { hoje?: string | null; mais?: readonly string[] } = {}) {
  const SCHEMA = `teste_${nome}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const APP = `${nome}-${process.pid}`;
  const admin = new Pool({ connectionString: URL_PG, max: 2 });
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public`, application_name: APP, max: 10 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const auditados: any[] = [];
  // O PIN errado conta pela auditoria (o teto do dia): grava a linha de verdade.
  const auditoria = {
    registrar: async (e: any) => {
      auditados.push(e);
      await q(`insert into audit_log (tenant_id, actor_id, tipo, acao, detalhe) values ($1, $2, $3, $4, $5)`, [e.tenantId, e.atorId, e.tipo, e.acao, JSON.stringify(e.detalhe ?? {})]);
    },
  } as any;
  const pins = new ConciliacaoPinService(db, auditoria);
  const leituras = new ConciliacaoService(db);
  const decisoes = new ConciliacaoDecisoesService(db, pins, auditoria);
  const taxas = new ConciliacaoTaxasService(db, pins, auditoria);
  const ajustes = new ConciliacaoAjustesService(db, pins, auditoria);
  const banco = new BancoRepassesService(db, auditoria);
  const relatorios = new RelatoriosService(db, { custoEfetivoMapa: async () => ({}) } as any);
  const antes = { EDGE_MODE: process.env.EDGE_MODE, CONCILIACAO: process.env.CONCILIACAO };
  const empresas: string[] = [];
  let hashDoPin = '';
  let n = 0;

  /** Uma empresa de duas lojas, com as pessoas e o que se semeia nela. */
  const novaEmpresa = async (o: { extrato?: boolean } = {}) => {
    const t = randomUUID();
    empresas.push(t);
    await q(`insert into empresa (id, nome) values ($1, 'Rede de Teste')`, [t]);
    const loja = async (nome: string): Promise<string> => (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id::text as id`, [t, nome]))[0].id;
    const [centro, norte] = [await loja('Loja Centro'), await loja('Loja Norte')];
    const pessoa = async (nome: string, categoria: 'presidente' | 'gerente', comPin: boolean, permissoes: any = {}): Promise<AuthUser> => {
      const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id::text as id`, [t, `Função de ${nome}`, categoria]);
      const [{ id }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, vinculo, status, funcao_id) values ($1, $2, $3, 'clt', 'ativo', $4) returning id::text as id`, [t, nome, centro, funcao]);
      if (comPin) await q(`insert into mister_aprovacao (tenant_id, colaborador_id, pin_hash, frase) values ($1, $2, $3, 'v1:teste')`, [t, id, hashDoPin]);
      return { tenantId: t, colaboradorId: id, categoria, nome, permissoes } as any;
    };
    const paulo = await pessoa('Paulo', 'presidente', true);
    const extratos = new Map<string, { conta: string; importacao: string }>();
    const casa = {
      t, centro, norte, paulo, pessoa,
      extrato: async (l: string, final: string, de = '2026-10-26', ate = '2026-12-22') => {
        const [{ id: conta }] = await q(`insert into banco_conta (tenant_id, unidade_id, banco, final) values ($1, $2, '341', $3) returning id::text as id`, [t, l, final]);
        const [{ id: importacao }] = await q(
          `insert into banco_importacao (tenant_id, unidade_id, conta_id, arquivo_hash, periodo_de, periodo_ate) values ($1, $2, $3, $4, $5, $6) returning id::text as id`,
          [t, l, conta, `arquivo-${++n}`, de, ate],
        );
        extratos.set(l, { conta, importacao });
      },
      lancamento: async (l: string, dia: string, centavos: number, descricao = 'CRED TED RECEBIDA', x: { fonte?: string; situacao?: string; tipo?: string } = {}): Promise<string> => {
        const e = extratos.get(l)!;
        return (
          await q(
            `insert into banco_lancamento (tenant_id, unidade_id, conta_id, importacao_id, chave, data, valor_centavos, descricao, descricao_hash, fonte, situacao, tipo)
             values ($1, $2, $3, $4, $5, $6, $7, $8, 'h', $9, $10, $11) returning id::text as id`,
            [t, l, e.conta, e.importacao, `k${++n}`, dia, centavos, descricao, x.fonte ?? 'banco', x.situacao ?? (x.fonte && x.fonte !== 'banco' ? 'a_conferir' : 'so_no_banco'), x.tipo ?? null],
          )
        )[0].id;
      },
      /** Uma venda fechada no relógio de São Paulo; com `partes`, dividida em mais de uma forma. */
      venda: async (l: string | null, quando: string, reais: number, forma: string | null, partes: [string, number][] = []): Promise<string> => {
        const [{ id }] = await q(
          `insert into comanda (tenant_id, unidade_id, status, total, forma, fechada_em) values ($1, $2, 'fechada', $3, $4, ($5::timestamp at time zone 'America/Sao_Paulo')) returning id::text as id`,
          [t, l, reais, forma, quando.length === 10 ? `${quando} 12:00:00` : quando],
        );
        for (const [f, v] of partes) await q(`insert into comanda_pagamento (tenant_id, comanda_id, forma, valor) values ($1, $2, $3, $4)`, [t, id, f, v]);
        return id;
      },
      pedido: async (l: string, canal: string, dia: string, reais: number, x: { comanda?: string; numero?: string; pix?: boolean; entregue?: string; status?: string; externo?: string } = {}): Promise<string> =>
        (
          await q(
            `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, criado_em, comanda_id, display_id, external_id, pago, status_pagamento, gateway_provider, gateway_payment_id, entregue_em)
             values ($1, $2, $3, 'entrega', $4, $5, ($6::timestamp at time zone 'America/Sao_Paulo'), $7, $8, $9, $10, $11, $12, $13, ($14::timestamp at time zone 'America/Sao_Paulo')) returning id::text as id`,
            [t, l, canal, x.status ?? 'concluido', reais, `${dia} 20:00:00`, x.comanda ?? null, x.numero ?? null, x.externo ?? `ext-${++n}`, !!x.pix, x.pix ? 'aprovado' : 'na_entrega', x.pix ? 'mercadopago' : null, x.pix ? `pag-${n}` : null,
              x.entregue ? `${x.entregue} 21:00:00` : null],
          )
        )[0].id,
      semana99: async (l: string, x: { saque: string; de: string; ate: string; valor: number; linhas: Loja99[]; lancamento?: string }): Promise<string> => {
        const dia = `dia-${++n}`;
        for (const p of x.linhas) {
          const soma = p.refeicao + (p.comissao ?? 0) + (p.taxa ?? 0) + (p.promo ?? 0);
          await q(
            `insert into repasse_99_pedido (tenant_id, unidade_id, chave, pedido_99, tipo, entrega, ocorrido_em, refeicao_centavos, comissao_centavos, taxa_pagamento_centavos, promocao_loja_centavos, repasse_centavos, dia_pagamento_id)
             values ($1, $2, $3, $4, $5, 2, ($6::timestamp at time zone 'America/Sao_Paulo'), $7, $8, $9, $10, $11, $12)`,
            [t, l, `p${++n}`, p.pedido ?? `99-${n}`, p.tipo ?? 1, `${x.de} 20:00:00`, p.refeicao, p.comissao ?? 0, p.taxa ?? 0, p.promo ?? 0, soma, dia],
          );
        }
        return (
          await q(
            `insert into repasse_99_semana (tenant_id, unidade_id, week_payment_id, saque_em, valor_centavos, periodo_de, periodo_ate, dias, lancamento_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id::text as id`,
            [t, l, `sem-${++n}`, x.saque, x.valor, x.de, x.ate, JSON.stringify([{ id: dia, valor: x.valor }]), x.lancamento ?? null],
          )
        )[0].id;
      },
      informado: async (
        l: string,
        x: { canal: string; modalidade?: string; de: string; ate: string; previsto: string; bruto: number; valor: number; taxa?: number; retido?: number; motivo?: string; pedidos?: number; partes?: [string, string, number][]; vendas?: [string, number, number][] },
      ): Promise<string> => {
        const [{ id }] = await q(
          `insert into conciliacao_informado (tenant_id, unidade_id, canal, referencia, modalidade, quem_cobra, periodo_de, periodo_ate, previsto_em, pedidos, bruto_centavos, valor_centavos, retido_centavos, retido_motivo, taxa_centesimos, partes, origem, arquivo_nome)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'arquivo', 'relatorio.csv') returning id::text as id`,
          [t, l, x.canal, `ref-${++n}`, x.modalidade ?? null, x.canal === 'maq' ? 'Maquininha A' : null, x.de, x.ate, x.previsto, x.pedidos ?? null, x.bruto, x.valor, x.retido ?? 0, x.motivo ?? null, x.taxa ?? null,
            JSON.stringify((x.partes ?? []).map(([chave, rotulo, centavos]) => ({ chave, rotulo, centavos })))],
        );
        for (const [pedido, bruto, valor] of x.vendas ?? [])
          await q(`insert into conciliacao_informado_item (tenant_id, informado_id, referencia, tipo, pedido, dia, bruto_centavos, valor_centavos) values ($1, $2, $3, 'venda', $4, $5, $6, $7)`, [t, id, `v${++n}`, pedido, x.de, bruto, valor]);
        return id;
      },
      combinado: (l: string, forma: FormaCombinada, centesimos: number, prazo: number, desde = '2026-08-01') =>
        q(`insert into taxa_combinada (tenant_id, unidade_id, forma, quem_cobra, taxa_centesimos, prazo_dias, vale_desde) values ($1, $2, $3, $4, $5, $6, $7)`, [t, l, forma, forma === 'vr' ? 'Operadora de vale A' : 'Maquininha A', centesimos, prazo, desde]),
      contador: (nome: string, email: string | null) => q(`insert into contador (tenant_id, nome, whatsapp, email, created_at) values ($1, $2, '11990000000', $3, clock_timestamp())`, [t, nome, email]),
      sangria: async (l: string, dia: string, reais: number, estornada = false) => {
        const nova = `insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, data, categoria, forma, estorno_de) values ($1, $2, $3, $4, $5, 'sangria', 'dinheiro', $6) returning id::text as id`;
        const [{ id }] = await q(nova, [t, l, 'saida', reais, dia, null]);
        if (estornada) await q(nova, [t, l, 'entrada', reais, dia, id]);
      },
    };
    if (o.extrato !== false) {
      await casa.extrato(centro, '4821');
      await casa.extrato(norte, '7730');
    }
    return casa;
  };

  /** Dezembro com um pouco de cada recebível. Devolve as chaves. */
  const cenario = async (c: Awaited<ReturnType<typeof novaEmpresa>>) => {
    const { centro, norte } = c;
    await q(`insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id) values ($1, $2, '99food', true, $3)`, [c.t, centro, `loja-${++n}`]);
    // A 99: a do Centro cai pelo valor exato; a do Norte não caiu.
    const n99a = await c.semana99(centro, {
      saque: '2026-12-16', de: '2026-12-07', ate: '2026-12-13', valor: 162_646,
      linhas: [{ refeicao: 194_000, comissao: -21_146, taxa: -6_208, promo: -4_000 }, { refeicao: 3_000, comissao: -327, pedido: '99-cancelado' }, { refeicao: -3_000, comissao: 327, tipo: 2, pedido: '99-cancelado' }],
    });
    await c.pedido(centro, '99food', '2026-12-07', 30, { externo: '99-cancelado', numero: '4427', status: 'cancelado' });
    await c.lancamento(centro, '2026-12-16', 162_646, 'PIX RECEBIDO 99FOOD', { fonte: '99' });
    const n99b = await c.semana99(norte, { saque: '2026-12-09', de: '2026-11-30', ate: '2026-12-06', valor: 120_689, linhas: [{ refeicao: 144_000, comissao: -15_696, taxa: -4_608, promo: -3_007 }] });
    // O iFood informado, com o repasse inteiro retido; e uma semana que ninguém informou.
    const ifood = await c.informado(norte, { canal: 'ifood', de: '2026-11-30', ate: '2026-12-06', previsto: '2026-12-09', pedidos: 41, bruto: 268_000, valor: 235_696, retido: 235_696, motivo: 'cessão de recebíveis', partes: [['comissao', 'Comissão do iFood', 32_304]] });
    await c.pedido(centro, 'ifood', '2026-12-15', 120, { numero: '8841' });
    await c.pedido(centro, 'ifood', '2026-12-16', 80, { numero: '8842' });
    // A maquininha com relatório no Centro (o crédito acima do combinado), sem relatório no Norte.
    await c.combinado(centro, 'credito', 249, 30);
    await c.combinado(centro, 'debito', 120, 1);
    const lote = (modalidade: string, venda: string, previsto: string, bruto: number, taxa: number, vendas: [string, number, number][] = []) => {
      const cobrada = Math.round((bruto * taxa) / 10_000);
      return c.informado(centro, { canal: 'maq', modalidade, de: venda, ate: venda, previsto, bruto, valor: bruto - cobrada, taxa, pedidos: 10, partes: [['taxa', 'Taxa da maquininha', cobrada]], vendas });
    };
    await lote('credito', '2026-11-08', '2026-12-08', 100_000, 279, [['V1', 60_000, 58_326], ['V2', 40_000, 38_884]]);
    await lote('credito', '2026-11-15', '2026-12-15', 200_000, 279);
    await lote('debito', '2026-12-01', '2026-12-02', 50_000, 120);
    await c.lancamento(centro, '2026-12-08', 97_210, 'CRED MAQUININHA', { fonte: 'maquininha' });
    await c.lancamento(centro, '2026-12-15', 194_420, 'CRED MAQUININHA', { fonte: 'maquininha' });
    await c.lancamento(centro, '2026-12-02', 49_400, 'CRED MAQUININHA', { fonte: 'maquininha' });
    await c.venda(norte, '2026-12-05', 800, 'credito');
    await c.lancamento(norte, '2026-12-10', 77_500, 'CRED MAQUININHA', { fonte: 'maquininha' });
    // O vale da primeira quinzena de novembro, que caiu em dezembro e com atraso.
    await c.combinado(centro, 'vr', 360, 15);
    await c.venda(centro, '2026-11-03', 1000, 'Vale Refeição');
    await c.venda(centro, '2026-11-14', 1150, 'vale refeicao');
    await c.lancamento(centro, '2026-12-04', 207_260, 'TED RECEBIDA OPERADORA');
    // As sangrias da semana, depositadas; a estornada não conta.
    await c.sangria(centro, '2026-12-15', 1000);
    await c.sangria(centro, '2026-12-17', 1120);
    await c.sangria(centro, '2026-12-19', 1000);
    await c.sangria(centro, '2026-12-18', 50, true);
    await c.lancamento(centro, '2026-12-21', 312_000, 'DEP DINHEIRO ATM');
    // O Pix do cardápio, sem o relatório do provedor; o que não foi pago não conta.
    const pix1187 = await c.pedido(centro, 'cardapio', '2026-12-02', 86.5, { numero: '1187', pix: true, entregue: '2026-12-02' });
    await c.pedido(centro, 'cardapio', '2026-12-03', 40, { numero: '1190', pix: true });
    await c.pedido(centro, 'cardapio', '2026-12-03', 55, { numero: '1191' });
    // O Anota AI pago on-line.
    await c.pedido(centro, 'anotaai', '2026-12-11', 70, { numero: '310', comanda: await c.venda(centro, '2026-12-11', 70, 'online') });
    // Um Pix sem venda, e outro que tem a venda do mesmo valor.
    const solto = await c.lancamento(centro, '2026-12-21', 25_000, 'PIX RECEBIDO');
    await c.lancamento(centro, '2026-12-10', 11_000, 'PIX RECEBIDO');
    await c.venda(centro, '2026-12-10', 110, 'pix');
    // O que mais a loja vendeu: em dinheiro, no débito, dividida, sem forma, e as da virada do mês.
    await c.venda(norte, '2026-12-05', 500, 'dinheiro');
    await c.venda(centro, '2026-12-01 00:00:00', 500, 'Débito');
    await c.venda(centro, '2026-12-06', 100, 'multiplo', [['dinheiro', 40.1], ['pix', 59.9]]);
    await c.venda(norte, '2026-12-07', 12.34, null);
    await c.venda(centro, '2026-11-30 23:59:59.5', 999, 'pix');
    return {
      n99a: `99:${n99a}`, n99b: `99:${n99b}`, ifood: `inf:${ifood}`, ifoodSemDado: `ifood:${centro}:2026-12-14`, credito: `maq:${centro}:2026-12:credito`, debito: `maq:${centro}:2026-12:debito`,
      maqNorte: `maq:${norte}:2026-12`, vale: `vale:${centro}:vr:2026-11-15`, dep: `dep:${centro}:2026-12-14`, pix: `pix:${centro}:2026-12`, anota: `anota:${centro}:2026-12`, fora: `fora:${solto}`, solto, pix1187,
    };
  };

  const dezembro = (u: AuthUser, x: any = {}) => leituras.mes(u, null, { mes: '2026-12', ...x });
  /** A linha da chave, como a tela a tem. */
  const linha = async (u: AuthUser, chave: string, mes = '2026-12'): Promise<LinhaDaTela> => {
    const l = (await leituras.mes(u, null, { mes })).lista.itens.find((x) => x.chave === chave);
    if (!l) throw new Error(`a linha ${chave} não está em ${mes}`);
    return l;
  };
  const versaoDe = async (u: AuthUser, chave: string, mes = '2026-12') => (await linha(u, chave, mes)).versao;
  const errosDePin = async (u: AuthUser): Promise<number> => (await q(`select pin_erros from conciliacao_pin where tenant_id = $1 and colaborador_id = $2`, [u.tenantId, u.colaboradorId]))[0]?.pin_erros ?? 0;
  /** Tudo o que a conciliação gravou da empresa: para provar que uma recusa não gravou nada. */
  const gravado = async (t: string) => {
    const [r] = await q(
      `select (select count(*) from conciliacao_ajuste where tenant_id = $1)::int as ajustes, (select count(*) from conciliacao_casamento where tenant_id = $1)::int as casamentos,
              (select count(*) from conciliacao_marca where tenant_id = $1)::int as marcas, (select count(*) from conciliacao_fechamento where tenant_id = $1)::int as fechamentos,
              (select count(*) from taxa_combinada where tenant_id = $1)::int as taxas, (select count(*) from banco_lancamento where tenant_id = $1 and situacao = 'casado')::int as casados`,
      [t],
    );
    return r;
  };

  /** Espera `quantas` conexões DESTE arquivo presas numa trava: o cruzamento é certo, não sorteado (V72). */
  const esperarPresas = async (quantas: number) => {
    for (let i = 0; i < 500; i++) {
      const [{ k }] = (await admin.query(`select count(*)::int as k from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'`, [APP])).rows;
      if (k >= quantas) return;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    throw new Error('as conexões não ficaram presas');
  };
  /** Segura a trava, solta os pedidos juntos e só então a libera: todos já conferiram, e se cruzam na gravação. */
  const cruzar = async (segurar: (c: PoolClient) => Promise<unknown>, fazer: (() => Promise<unknown>)[]): Promise<PromiseSettledResult<unknown>[]> => {
    const c: PoolClient = await pool.connect();
    try {
      await c.query('begin');
      await segurar(c);
      const todas = Promise.allSettled(fazer.map((f) => f()));
      await esperarPresas(fazer.length);
      await c.query('commit');
      return await todas;
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  };
  /** O cruzamento das decisões: a trava é a mãe do mês. */
  const juntas = async (t: string, mes: string, fazer: (() => Promise<unknown>)[]) => {
    await q(`insert into conciliacao_mes (tenant_id, mes) values ($1, $2) on conflict do nothing`, [t, `${mes}-01`]);
    return cruzar((c) => c.query(`select 1 from conciliacao_mes where tenant_id = $1 and mes = $2 for update`, [t, `${mes}-01`]), fazer);
  };
  const auditou = (t: string, acao: string) => auditados.filter((a) => a.tenantId === t && a.acao === acao);
  const ajustesDe = (t: string, chave: string) =>
    q(`select tipo, valor_centavos::int as centavos, estornado_em is not null as estornado from conciliacao_ajuste where tenant_id = $1 and chave = $2 order by criado_em, id`, [t, chave]);
  const noExtrato = async (id: string): Promise<string> => (await q(`select situacao from banco_lancamento where id = $1`, [id]))[0].situacao;
  /** O relógio do banco é o de verdade: para a tela, o que ele carimbou volta ao dia deste teste, na mesma ordem. */
  const noDiaDoTeste = async (t: string) => {
    const colunas = { conciliacao_ajuste: ['criado_em', 'estornado_em'], conciliacao_casamento: ['criado_em'], conciliacao_marca: ['criado_em'], conciliacao_fechamento: ['fechado_em', 'reaberto_em', 'resumo_em'] };
    for (const [tabela, quais] of Object.entries(colunas))
      for (const coluna of quais)
        await q(`update ${tabela} set ${coluna} = ${coluna} - (clock_timestamp() - '2026-12-23 11:40-03'::timestamptz) where tenant_id = $1 and ${coluna} > '2026-12-23 12:00-03'`, [t]);
    await q(`update banco_importacao set criado_em = '2026-12-23 08:15-03' where tenant_id = $1`, [t]);
    await q(`update conciliacao_informado set lido_em = '2026-12-23 08:20-03' where tenant_id = $1`, [t]);
    await q(`update repasse_99_semana set lido_em = '2026-12-23 06:00-03' where tenant_id = $1`, [t]);
  };

  /** Quem recebe os avisos do Mister: a pessoa com o WhatsApp ligado. Devolve o telefone. */
  const ligarAoMister = async (u: AuthUser): Promise<string> => {
    const telefone = `55119${String(++n).padStart(8, '0')}`;
    await q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em) values ($1, $2, $3, now() - interval '1 minute')`, [u.tenantId, u.colaboradorId, telefone]);
    return telefone;
  };

  /** No `beforeAll`: como na nuvem (V44), com a chave ligada. */
  const subir = async (): Promise<void> => {
    delete process.env.EDGE_MODE;
    process.env.CONCILIACAO = '1';
    if (hoje) jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date(hoje) });
    hashDoPin = await bcrypt.hash(PIN, 4);
    await admin.query(`create schema ${SCHEMA}`);
    await repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(comTravaDaEmpresa(`create table if not exists ${SCHEMA}.audit_log (like public.audit_log including defaults)`));
        for (const arq of [...SO_DA_NUVEM, ...mais].sort()) await c.query(migration(arq));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  };
  const descer = async (): Promise<void> => {
    if (hoje) jest.useRealTimers();
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await admin.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    if (empresas.length) {
      for (const tab of ['lancamento_caixa', 'comanda_pagamento', 'pedido_externo', 'comanda', 'integracao', 'contador', 'colaborador', 'perfil_acesso', 'funcao', 'unidade'])
        await admin.query(`delete from ${tab} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await admin.query(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => {});
    }
    await pool.end();
    await admin.end();
  };

  return {
    SCHEMA, pool, db, q, auditados, auditoria, pins, leituras, decisoes, taxas, ajustes, banco, relatorios, subir, descer, novaEmpresa, cenario, ligarAoMister,
    dezembro, linha, versaoDe, errosDePin, gravado, cruzar, juntas, auditou, ajustesDe, noExtrato, noDiaDoTeste,
  };
}
export type Casa = Awaited<ReturnType<ReturnType<typeof montarConciliacao>['novaEmpresa']>>;
export type Cenario = Awaited<ReturnType<ReturnType<typeof montarConciliacao>['cenario']>>;
