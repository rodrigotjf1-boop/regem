import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool, type PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import type { AuthUser } from '../../auth/auth-user';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { paraCentavos } from '../../util/dinheiro';
import { BancoRepassesService, vinculoDaPrevia } from '../banco-repasses/banco-repasses.service';
import { grupoDaForma } from '../delivery/acerto-entregador';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { ConciliacaoAjustesService } from './conciliacao-ajustes.service';
import { ConciliacaoDecisoesService } from './conciliacao-decisoes.service';
import { ConciliacaoMisterService } from './conciliacao-mister.service';
import { ConciliacaoPinService } from './conciliacao-pin.service';
import { ConciliacaoResumoService } from './conciliacao-resumo.service';
import { ConciliacaoTaxasService } from './conciliacao-taxas.service';
import { AJUSTES_DE_FABRICA } from './conciliacao.fontes';
import type { FormaCombinada } from './conciliacao.regras';
import { doRoteiro, recusado } from './conciliacao.respostas.teste-spec';
import { ConciliacaoService, type LinhaDaTela } from './conciliacao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONCILIAÇÃO (mig 619) contra o Postgres: as consultas, o mês fechado que não muda, as decisões com o PIN, os cruzamentos e a separação
// entre empresas e papéis. As tabelas só da nuvem sobem num schema SÓ DESTE TESTE (LIC-088, ERR-451). Tudo inventado; "hoje" é a quarta,
// 23/12/2026, e o extrato vai até 22/12, como no protótipo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('conciliacao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const migration = (arq: string) => readFileSync(join(__dirname, '../../../../database/migrations', arq), 'utf8');
/** Só da nuvem: o banco da loja não as tem. A 619 vai duas vezes — a segunda não muda nada nem falha. */
const SO_DA_NUVEM = [
  '499_banco_e_repasses.sql', '520_banco_conta_identidade.sql', '526_banco_retificacao.sql', '528_banco_saldo_instante_e_correcao.sql', '532_banco_lancamento_instante.sql',
  '549_99_repasses_pela_api.sql', '407_taxas_e_margem_por_loja.sql', '417_mister_numero_e_entrada.sql', '428_mister_proposta.sql', '433_mister_proposta_link.sql',
  '598_mister_pin_de_aprovacao.sql', '619_conciliacao.sql', '619_conciliacao.sql',
];
const TABELAS = [
  'conciliacao_ajuste', 'conciliacao_casamento', 'conciliacao_config', 'conciliacao_fechamento', 'conciliacao_fechamento_item', 'conciliacao_informado',
  'conciliacao_informado_item', 'conciliacao_marca', 'conciliacao_mes', 'conciliacao_pin', 'taxa_combinada',
];
/** Só o relógio é de mentira: os temporizadores do pg e do Node continuam os de verdade. */
const SO_O_RELOGIO: any[] = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'];
const PIN = '730951';
const PIN_ERRADO = '111111';
const PDF = Buffer.from('%PDF-1.4\n% contrato inventado\n%%EOF');
const codigo = (code: string, details?: unknown) => ({ response: expect.objectContaining({ code, ...(details ? { details } : {}) }) });
const recusou = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? r.reason?.response?.code ?? String(r.reason) : 'passou');
/** O que foi à tela, sem os códigos internos: um pedaço de uuid não pode passar por valor nem por conta. */
const semCodigos = (v: unknown) => JSON.stringify(v).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b[0-9a-f]{16,}\b/gi, '');

interface LinhaDoOfx {
  dia: string;
  reais: string;
  texto: string;
  /** O número do banco e, quando ele corrige um lançamento, o número do que foi trocado. */
  f: string;
  troca?: string;
}
/** O extrato como o banco manda. */
const ofx = (conta: string, de: string, ate: string, linhas: LinhaDoOfx[]) => {
  const d = (dia: string) => dia.replace(/-/g, '');
  return Buffer.from(
    [
      'OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'ENCODING:USASCII', 'CHARSET:1252', '',
      '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL',
      `<BANKACCTFROM><BANKID>0341<BRANCHID>1234<ACCTID>${conta}<ACCTTYPE>CHECKING</BANKACCTFROM>`,
      `<BANKTRANLIST><DTSTART>${d(de)}[-3:BRT]<DTEND>${d(ate)}235959[-3:BRT]`,
      ...linhas.map((l) => `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${d(l.dia)}120000[-3:BRT]<TRNAMT>${l.reais}<FITID>${l.f}${l.troca ? `<CORRECTFITID>${l.troca}<CORRECTACTION>REPLACE` : ''}<MEMO>${l.texto}</STMTTRN>`),
      `</BANKTRANLIST><LEDGERBAL><BALAMT>1000,00<DTASOF>${d(ate)}</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`,
    ].join('\n'),
    'latin1',
  );
};

interface Loja99 {
  refeicao: number;
  comissao?: number;
  taxa?: number;
  promo?: number;
  tipo?: number;
  pedido?: string;
}

descrever('a conciliação contra o Postgres', () => {
  const SCHEMA = `teste_conc_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const APP = `conciliacao-pg-${process.pid}`;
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
  type Casa = Awaited<ReturnType<typeof novaEmpresa>>;

  /** Dezembro com um pouco de cada recebível. Devolve as chaves. */
  const cenario = async (c: Casa) => {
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

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como nuvem (V44)
    process.env.CONCILIACAO = '1';
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date('2026-12-23T15:00:00Z') });
    hashDoPin = await bcrypt.hash(PIN, 4);
    await admin.query(`create schema ${SCHEMA}`);
    await repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(comTravaDaEmpresa(`create table if not exists ${SCHEMA}.audit_log (like public.audit_log including defaults)`));
        for (const arq of SO_DA_NUVEM) await c.query(migration(arq));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  });

  afterAll(async () => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await admin.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    if (empresas.length) {
      for (const tab of ['lancamento_caixa', 'comanda_pagamento', 'pedido_externo', 'comanda', 'integracao', 'contador', 'colaborador', 'funcao', 'unidade'])
        await admin.query(`delete from ${tab} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await admin.query(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => {});
    }
    await pool.end();
    await admin.end();
  });

  it('a migration roda duas vezes, e as onze tabelas têm a RLS ligada e nenhuma porta para a API pública', async () => {
    const r = await q(
      `select c.relname as tabela, c.relrowsecurity as rls,
              (select count(*)::int from pg_policies p where p.schemaname = $1 and p.tablename = c.relname and not ('regem_rls' = any(p.roles))) as abertas
         from pg_class c join pg_namespace e on e.oid = c.relnamespace
        where e.nspname = $1 and c.relkind = 'r' and c.relname = any($2::text[]) order by c.relname`,
      [SCHEMA, TABELAS],
    );
    expect(r).toEqual(TABELAS.map((tabela) => ({ tabela, rls: true, abertas: 0 })));
  });

  describe('o mês, com um pouco de cada recebível', () => {
    let c: Casa;
    let k: Awaited<ReturnType<typeof cenario>>;
    let outra: Casa;
    let dela: Awaited<ReturnType<typeof cenario>>;
    let gerson: AuthUser;
    let gisele: AuthUser;

    beforeAll(async () => {
      c = await novaEmpresa();
      k = await cenario(c);
      // A outra empresa tem os mesmos valores nos mesmos dias: um filtro esquecido apareceria aqui.
      outra = await novaEmpresa();
      dela = await cenario(outra);
      gerson = await c.pessoa('Gerson', 'gerente', true);
      gisele = await c.pessoa('Gisele', 'gerente', false, { ver_financeiro: true });
    });

    it('cada recebível sai na situação dele, com o número de cada fonte', async () => {
      const m = await dezembro(c.paulo);
      expect(Object.fromEntries(m.lista.itens.map((l) => [l.chave, l.situacao]))).toEqual({
        [k.n99a]: 'bateu', [k.n99b]: 'naocaiu', [k.ifood]: 'retido', [k.ifoodSemDado]: 'faltadado', [k.credito]: 'acima', [k.debito]: 'bateu', [k.maqNorte]: 'faltadado',
        [k.vale]: 'acima', [k.dep]: 'bateu', [k.pix]: 'faltadado', [k.anota]: 'faltadado', [k.fora]: 'semvenda',
      });
      const de = (chave: string) => m.lista.itens.find((l) => l.chave === chave)!;
      expect(de(k.n99a)).toMatchObject({ deviaCentavos: 162_646, caiuCentavos: 162_646, caiuEm: '2026-12-16', loja: 'Loja Centro', pede: false });
      expect(de(k.n99b)).toMatchObject({ deviaCentavos: 120_689, caiuCentavos: 0, diferencaCentavos: -120_689, loja: 'Loja Norte', pede: true });
      // 0,30 ponto a mais sobre R$ 3.000,00.
      expect(de(k.credito)).toMatchObject({ deviaCentavos: 292_530, caiuCentavos: 291_630, diferencaCentavos: -900 });
      expect(de(k.vale)).toMatchObject({ deviaCentavos: 207_260, caiuCentavos: 207_260, caiuEm: '2026-12-04' });
      expect(de(k.dep)).toMatchObject({ deviaCentavos: 312_000, caiuCentavos: 312_000 });
      expect(de(k.maqNorte)).toMatchObject({ caiuCentavos: 77_500, conta: false });
      expect(de(k.pix)).toMatchObject({ caiuCentavos: 0, conta: false });
      expect(m.leitura.contas).toEqual([
        expect.objectContaining({ loja: 'Loja Centro', final: '4821', ate: '2026-12-22' }),
        expect.objectContaining({ loja: 'Loja Norte', final: '7730', ate: '2026-12-22' }),
      ]);
      expect(m.leitura['99']).toEqual({ lidoEm: null, comErro: false });
    });

    it('a diferença do mês é a soma das partes, ao centavo, e o gráfico por canal soma o mesmo', async () => {
      const { conta, canais, pedeVoce, lista } = await dezembro(c.paulo);
      expect(conta.caiuCentavos - conta.deviaCentavos).toBe(conta.diferencaCentavos);
      expect(conta.partes.reduce((s, p) => s + p.centavos, 0)).toBe(-conta.diferencaCentavos);
      expect(canais.reduce((s, x) => s + x.deviaCentavos, 0)).toBe(conta.deviaCentavos);
      expect(canais.reduce((s, x) => s + x.caiuCentavos, 0)).toBe(conta.caiuCentavos);
      expect(conta.recebiveis).toBe(lista.itens.filter((l) => l.conta).length);
      expect(pedeVoce.itens.map((l) => l.chave).sort()).toEqual(lista.itens.filter((l) => l.pede).map((l) => l.chave).sort());
      expect(lista.contagem.find((x) => x.situacao === 'todas')!.n).toBe(lista.total);
    });

    it('o total por forma é o de Relatórios › Vendas, forma por forma', async () => {
      const m = await dezembro(c.paulo);
      const r: any = await relatorios.vendas(c.t, '2026-12-01', '2026-12-31', true, null);
      const doRelatorio = new Map<string, number>();
      for (const f of r.porForma) doRelatorio.set(grupoDaForma(f.forma), (doRelatorio.get(grupoDaForma(f.forma)) ?? 0) + paraCentavos(f.total));
      expect(Object.fromEntries(m.vendas.porForma.map((f) => [f.grupo, f.centavos]))).toEqual(Object.fromEntries(doRelatorio));
      expect(m.vendas.porForma.length).toBeGreaterThanOrEqual(5);
      // Uma loja também: o mesmo recorte dos dois lados.
      const doNorte: any = await relatorios.vendas(c.t, '2026-12-01', '2026-12-31', true, c.norte);
      expect((await leituras.mes(c.paulo, c.norte, { mes: '2026-12' })).vendas.totalCentavos).toBe(doNorte.porForma.reduce((s: number, f: any) => s + paraCentavos(f.total), 0));
    });

    it('os filtros e a busca não mexem na conta; a loja, sim', async () => {
      const tudo = await dezembro(c.paulo);
      const so = await dezembro(c.paulo, { situacao: 'acima' });
      expect(so.lista.itens.map((l) => l.chave).sort()).toEqual([k.credito, k.vale].sort());
      expect(so.conta).toEqual(tudo.conta);
      expect((await dezembro(c.paulo, { canal: '99' })).lista.itens.map((l) => l.chave).sort()).toEqual([k.n99a, k.n99b].sort());
      const norte = await dezembro(c.paulo, { loja: c.norte });
      expect(norte.lista.itens.map((l) => l.chave).sort()).toEqual([k.n99b, k.ifood, k.maqNorte].sort());
      expect(norte.loja).toBe(c.norte);
      expect(norte.conta.deviaCentavos).toBeLessThan(tudo.conta.deviaCentavos);
      // Fechar é da empresa inteira: a versão é a mesma com ou sem o filtro.
      expect(norte.versao).toBe(tudo.versao);
    });

    it('cada linha abre com a prova e com o que dá para fazer', async () => {
      const m = await dezembro(c.paulo);
      const abertas = new Map<string, any>();
      for (const l of m.lista.itens) abertas.set(l.chave, await leituras.recebivel(c.paulo, null, { mes: '2026-12', chave: l.chave }));
      for (const l of m.lista.itens) expect(abertas.get(l.chave).linha).toMatchObject({ chave: l.chave, situacao: l.situacao, versao: l.versao });
      // A 99, pedido por pedido, com o número que a loja conhece e o estorno do cancelado.
      expect(abertas.get(k.n99a).prova.pedidos).toHaveLength(3);
      expect(abertas.get(k.n99a).prova.pedidos).toEqual(expect.arrayContaining([expect.objectContaining({ pedido: '4427', texto: 'estorno', repasseCentavos: -2_673 })]));
      expect(abertas.get(k.n99a).prova.pedidos.reduce((s: number, p: any) => s + p.repasseCentavos, 0)).toBe(162_646);
      expect(abertas.get(k.credito).prova.pedidos).toEqual([expect.objectContaining({ pedido: 'V1', vendaCentavos: 60_000, repasseCentavos: 58_326 }), expect.objectContaining({ pedido: 'V2' })]);
      expect(abertas.get(k.ifoodSemDado).prova.pedidos.map((p: any) => [p.pedido, p.vendaCentavos])).toEqual([['8841', 12_000], ['8842', 8_000]]);
      expect(abertas.get(k.pix).prova.pedidos.map((p: any) => p.pedido)).toEqual(['1187', '1190']);
      expect(abertas.get(k.anota).prova.pedidos.map((p: any) => p.pedido)).toEqual(['310']);
      expect(abertas.get(k.dep).prova.porDia).toEqual([{ dia: '2026-12-15', centavos: 100_000 }, { dia: '2026-12-17', centavos: 112_000 }, { dia: '2026-12-19', centavos: 100_000 }]);
      expect(abertas.get(k.vale).prova.porDia).toEqual([{ dia: '2026-11-03', centavos: 100_000 }, { dia: '2026-11-14', centavos: 115_000 }]);
      expect(abertas.get(k.maqNorte).prova.porDia).toEqual([{ dia: '2026-12-05', centavos: 80_000 }]);
      // O que não caiu: o texto pronto para perguntar, casar à mão e aceitar com o valor certo.
      expect(abertas.get(k.n99b)).toMatchObject({ acoes: { casar: true, aceitar: { tipo: 'nao_caiu', centavos: 120_689 } }, pergunta: expect.objectContaining({ texto: expect.stringContaining('1.206,89') }) });
      expect(abertas.get(k.n99b).creditos.every((x: any) => x.conta === '7730')).toBe(true);
      expect(abertas.get(k.fora).acoes.issoEOQue).toBe(k.solto);
    });

    it('uma empresa não vê nem alcança nada da outra', async () => {
      const m = await dezembro(outra.paulo);
      expect(m.lista.itens.map((l) => l.chave).sort()).toEqual([dela.n99a, dela.n99b, dela.ifood, dela.ifoodSemDado, dela.credito, dela.debito, dela.maqNorte, dela.vale, dela.dep, dela.pix, dela.anota, dela.fora].sort());
      expect(JSON.stringify(m)).not.toContain(c.centro);
      await expect(leituras.recebivel(outra.paulo, null, { mes: '2026-12', chave: k.n99b })).rejects.toMatchObject(codigo('RECEBIVEL_NAO_ENCONTRADO'));
      await expect(leituras.mes(outra.paulo, c.centro, { mes: '2026-12' })).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
      expect((await leituras.pix(outra.paulo, null, { busca: '1187' })).pedidos.map((p) => p.id)).toEqual([dela.pix1187]);
      const antesDe = await gravado(c.t);
      // O crédito, o pedido e a linha da outra empresa não existem para esta.
      await expect(decisoes.casar(outra.paulo, { mes: '2026-12', chave: dela.n99b, versao: await versaoDe(outra.paulo, dela.n99b), lancamentoId: k.solto, motivo: 'tentativa', pin: PIN })).rejects.toMatchObject(codigo('LANCAMENTO_NAO_ENCONTRADO'));
      await expect(decisoes.marcarGolpe(outra.paulo, { pedidoId: k.pix1187, devolvidoEm: '2026-12-17' })).rejects.toMatchObject(codigo('PIX_NAO_ENCONTRADO'));
      await expect(decisoes.aceitar(outra.paulo, { mes: '2026-12', chave: k.n99b, versao: await versaoDe(c.paulo, k.n99b), motivo: 'tentativa', pin: PIN })).rejects.toMatchObject(codigo('MUDOU'));
      await expect(taxas.salvar(outra.paulo, { unidadeId: c.centro, forma: 'credito', quemCobra: 'X', taxaCentesimos: '100', prazoDias: '1', valeDesde: '2026-12-01', versao: '0'.repeat(16), pin: PIN })).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
      expect(await gravado(c.t)).toEqual(antesDe);
      expect(await errosDePin(outra.paulo)).toBe(0);
    });

    it('o gerente não recebe a conciliação nem a contagem, e nenhuma decisão é dele', async () => {
      const antesDe = await gravado(c.t);
      const [mes, versao] = ['2026-12', '0'.repeat(16)];
      for (const g of [gerson, gisele])
        for (const pedir of [
          () => leituras.mes(g, c.centro, { mes }), () => leituras.recebivel(g, c.centro, { mes, chave: k.n99a }), () => leituras.meses(g), () => leituras.pix(g, c.centro, { busca: '1187' }),
          () => decisoes.aceitar(g, { mes, chave: k.n99b, versao, motivo: 'tentativa', pin: PIN }), () => decisoes.reconhecer(g, { mes, chave: k.ifood, versao, pin: PIN }),
          () => decisoes.casar(g, { mes, chave: k.n99b, versao, lancamentoId: k.solto, pin: PIN }), () => decisoes.desfazer(g, { mes, chave: k.n99b, tipo: 'ajuste', id: randomUUID(), motivo: 'tentativa', pin: PIN }),
          () => decisoes.fechar(g, '2026-11', { versao, pin: PIN }), () => decisoes.reabrir(g, '2026-11', { motivo: 'tentativa', pin: PIN }), () => decisoes.anotar(g, { mes, chave: k.n99b, tipo: 'perguntei' }),
          () => decisoes.marcarGolpe(g, { pedidoId: k.pix1187, devolvidoEm: '2026-12-17' }), () => decisoes.desmarcarGolpe(g, { mes, chave: `golpe:${k.pix1187}` }),
          () => taxas.salvar(g, { unidadeId: c.centro, forma: 'credito', quemCobra: 'X', taxaCentesimos: '100', prazoDias: '1', valeDesde: '2026-12-01', versao, pin: PIN }), () => taxas.contrato(g, randomUUID()),
          () => ajustes.ler(g), () => ajustes.salvar(g, { diasDeEspera: 3 }),
        ])
          await expect(pedir()).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      expect(await gravado(c.t)).toEqual(antesDe);
      expect(await errosDePin(gerson)).toBe(0);
    });

    it('as taxas da loja dele, o gerente vê: a taxa e os reais só com "Ver valores em R$"', async () => {
      const doPresidente = await taxas.doMes(c.paulo, null, { mes: '2026-12' });
      const credito = doPresidente.itens.find((t: any) => t.chave === `${c.centro}:credito`) as any;
      expect(credito).toMatchObject({ situacao: 'acima', aMaisCentavos: 900, combinado: { centesimos: 249 }, cobrado: { centesimos: 279 }, recebivel: k.credito, faixa: { tom: expect.any(String), texto: expect.stringContaining('R$ 9,00') } });
      expect(doPresidente.resumo.aMaisCentavos).toBe(900);
      expect(doPresidente.formas.length).toBeGreaterThan(0);

      // O gerente pede a loja dele: a do Norte não vem, nem pelo filtro da tela.
      const semValores = await taxas.doMes(gerson, c.centro, { mes: '2026-12', loja: c.norte });
      expect(semValores).toMatchObject({ veValores: false, podeMudar: false, loja: c.centro, resumo: { aMaisCentavos: null }, formas: [] });
      expect(semValores.itens.length).toBeGreaterThan(0);
      expect(new Set(semValores.itens.map((t: any) => t.unidadeId))).toEqual(new Set([c.centro]));
      expect(semValores.itens.find((t: any) => t.forma === 'credito')).toMatchObject({ situacao: 'acima', situacaoRotulo: 'Acima do combinado' });
      expect(JSON.stringify(semValores)).not.toContain(k.credito);
      const texto = semCodigos(semValores);
      for (const naoVem of ['249', '279', '900', '300000', '4821', 'baseCentavos']) expect([naoVem, texto.includes(naoVem)]).toEqual([naoVem, false]);

      const comValores = await taxas.doMes(gisele, c.centro, { mes: '2026-12' });
      expect(comValores.itens.find((t: any) => t.forma === 'credito')).toMatchObject({ aMaisCentavos: 900, combinado: { centesimos: 249, contratoId: null }, recebivel: null });
      expect(comValores).toMatchObject({ veValores: true, podeMudar: false, formas: [] });
      expect(semCodigos(comValores)).not.toContain('4821');
      // Sem loja no pedido, numa empresa de duas, o gerente não vê nenhuma.
      await expect(taxas.doMes(gisele, null, { mes: '2026-12' })).rejects.toMatchObject(codigo('SEM_LOJA'));
    });

    it('os meses, do mais novo ao primeiro do extrato, com o que falta', async () => {
      const { meses, hoje } = await leituras.meses(c.paulo);
      expect(hoje).toBe('2026-12-23');
      expect(meses.map((m) => [m.mes, m.situacao])).toEqual([['2026-12', 'aberto'], ['2026-11', 'aberto'], ['2026-10', 'aberto']]);
      expect(meses[0].faltaExtrato).toEqual([]);
      expect(meses[2].faltaExtrato).toEqual([{ loja: 'Loja Centro', de: '2026-10-01', ate: '2026-10-25' }, { loja: 'Loja Norte', de: '2026-10-01', ate: '2026-10-25' }]);
      await expect(leituras.mes(c.paulo, null, { mes: '2027-01' })).rejects.toMatchObject(codigo('MES_FUTURO'));
    });

    it('ler não grava nada', async () => {
      const maes = async () => (await q(`select count(*)::int as n from conciliacao_mes where tenant_id = $1`, [c.t]))[0].n;
      const [antesDe, maesAntes] = [await gravado(c.t), await maes()];
      await dezembro(c.paulo);
      await leituras.meses(c.paulo);
      await taxas.doMes(c.paulo, null, {});
      await ajustes.ler(c.paulo);
      expect([await gravado(c.t), await maes()]).toEqual([antesDe, maesAntes]);
    });
  });

  describe('o PIN de aprovação', () => {
    let c: Casa;
    let chave: string;
    const aceitar = async (u: AuthUser, pin: string) => decisoes.aceitar(u, { mes: '2026-12', chave, versao: await versaoDe(c.paulo, chave), motivo: 'Combinado por telefone', pin });

    beforeEach(async () => {
      c = await novaEmpresa();
      chave = `99:${await c.semana99(c.norte, { saque: '2026-12-09', de: '2026-11-30', ate: '2026-12-06', valor: 120_689, linhas: [{ refeicao: 144_000, comissao: -23_311 }] })}`;
    });

    it('errado, conta a tentativa e não grava nada; na quinta bloqueia, e aí nem o certo passa', async () => {
      const antesDe = await gravado(c.t);
      for (const restam of [4, 3, 2, 1]) {
        await expect(aceitar(c.paulo, PIN_ERRADO)).rejects.toMatchObject(codigo('PIN_ERRADO', { restam }));
        expect(await errosDePin(c.paulo)).toBe(5 - restam);
      }
      await expect(aceitar(c.paulo, PIN_ERRADO)).rejects.toMatchObject(codigo('PIN_BLOQUEADO', { restam: 0 }));
      await expect(aceitar(c.paulo, PIN)).rejects.toMatchObject(codigo('PIN_BLOQUEADO'));
      expect(await gravado(c.t)).toEqual(antesDe);
      expect((await linha(c.paulo, chave)).situacao).toBe('naocaiu');
      expect(auditou(c.t, 'conciliacao_pin_errado').map((a) => a.detalhe)).toEqual([4, 3, 2, 1, 0].map((restam) => ({ em: 'aceitar', restam })));
      expect(auditou(c.t, 'conciliacao_aceitar')).toEqual([]);
      const trilha = semCodigos(auditados);
      expect([trilha.includes(PIN), trilha.includes(PIN_ERRADO)]).toEqual([false, false]);
    });

    it('oito errados ao mesmo tempo não passam de cinco tentativas', async () => {
      const versao = await versaoDe(c.paulo, chave);
      const r = await Promise.allSettled(Array.from({ length: 8 }, () => decisoes.aceitar(c.paulo, { mes: '2026-12', chave, versao, motivo: 'Combinado por telefone', pin: PIN_ERRADO })));
      expect(r.map(recusou).sort()).toEqual([...Array(4).fill('PIN_BLOQUEADO'), ...Array(4).fill('PIN_ERRADO')]);
      expect(await errosDePin(c.paulo)).toBe(5);
      expect(auditou(c.t, 'conciliacao_pin_errado')).toHaveLength(5);
    });

    it('sem o PIN criado, ou com a tela velha, nenhuma tentativa se gasta; o certo também não gasta', async () => {
      const petra = await c.pessoa('Petra', 'presidente', false);
      await expect(aceitar(petra, PIN)).rejects.toMatchObject(codigo('SEM_PIN'));
      const velha = { mes: '2026-12', chave, versao: '0'.repeat(16), motivo: 'Combinado por telefone' };
      await expect(decisoes.aceitar(c.paulo, { ...velha, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('MUDOU'));
      await expect(aceitar(c.paulo, '12')).rejects.toMatchObject(codigo('PIN_FORMATO'));
      expect([await errosDePin(petra), await errosDePin(c.paulo)]).toEqual([0, 0]);
      await expect(aceitar(c.paulo, PIN_ERRADO)).rejects.toMatchObject(codigo('PIN_ERRADO'));
      await aceitar(c.paulo, PIN);
      expect(await errosDePin(c.paulo)).toBe(1);
    });

    it('o teto do dia soma os erros de todo lugar em que a pessoa digita o PIN', async () => {
      for (let i = 0; i < 10; i++) await q(`insert into audit_log (tenant_id, actor_id, tipo, acao, detalhe) values ($1, $2, 'financeiro', 'nota_compra_pin_errado', '{}')`, [c.t, c.paulo.colaboradorId]);
      await expect(aceitar(c.paulo, PIN)).rejects.toMatchObject(codigo('PIN_TRAVADO'));
      expect((await gravado(c.t)).ajustes).toBe(0);
    });
  });

  describe('aceitar, reconhecer, anotar e desfazer', () => {
    const mes = '2026-12';
    let c: Casa;
    let k: Awaited<ReturnType<typeof cenario>>;
    const abrir = (chave: string) => leituras.recebivel(c.paulo, null, { mes, chave });

    beforeAll(async () => {
      c = await novaEmpresa();
      k = await cenario(c);
    });

    it('aceitar lança o ajuste e a linha para de pedir, sem mudar o que devia cair nem o que caiu; desfazer lança o estorno', async () => {
      const chave = k.n99b;
      const conta = (await dezembro(c.paulo)).conta;
      const versao = await versaoDe(c.paulo, chave);
      const motivo = 'A 99 confirmou que não paga';
      expect(await decisoes.aceitar(c.paulo, { mes, chave, versao, motivo, pin: PIN })).toEqual({ mes, chave, feito: 'Aceito com o PIN. O ajuste foi lançado e fica no histórico.' });

      const m = await dezembro(c.paulo);
      expect(m.lista.itens.find((l) => l.chave === chave)).toMatchObject({ situacao: 'aceito', pede: false, conta: true, deviaCentavos: 120_689, caiuCentavos: 0 });
      expect([m.conta.deviaCentavos, m.conta.caiuCentavos, m.conta.diferencaCentavos]).toEqual([conta.deviaCentavos, conta.caiuCentavos, conta.diferencaCentavos]);
      expect(m.conta.partes.reduce((s, p) => s + p.centavos, 0)).toBe(-m.conta.diferencaCentavos);
      expect(auditou(c.t, 'conciliacao_aceitar').map((a) => a.detalhe)).toEqual([{ chave, mes, ajuste: 'nao_caiu', centavos: 120_689, motivo }]);
      // A mesma tela, de novo: a linha já é outra.
      await expect(decisoes.aceitar(c.paulo, { mes, chave, versao, motivo, pin: PIN })).rejects.toMatchObject(codigo('MUDOU'));
      await expect(decisoes.aceitar(c.paulo, { mes, chave, versao: await versaoDe(c.paulo, chave), motivo, pin: PIN })).rejects.toMatchObject(codigo('NADA_A_ACEITAR'));

      const aberta = await abrir(chave);
      expect(aberta).toMatchObject({ acoes: { aceitar: null, casar: true }, desfazer: [{ tipo: 'ajuste', centavos: 120_689, texto: expect.stringContaining(motivo) }] });
      expect(aberta.aconteceu.map((a) => a.texto)).toContain(`Você aceitou que R$ 1.206,89 não vem: "${motivo}".`);
      const desfazer = { mes, chave, tipo: 'ajuste' as const, id: aberta.desfazer[0].id, motivo: 'A 99 voltou atrás', pin: PIN };
      expect(await decisoes.desfazer(c.paulo, desfazer)).toEqual({ mes, chave, feito: 'Desfeito com o PIN. O estorno foi lançado.' });
      expect((await linha(c.paulo, chave)).situacao).toBe('naocaiu');
      expect(await ajustesDe(c.t, chave)).toEqual([{ tipo: 'nao_caiu', centavos: 120_689, estornado: true }, { tipo: 'estorno', centavos: -120_689, estornado: false }]);
      await expect(decisoes.desfazer(c.paulo, desfazer)).rejects.toMatchObject(codigo('JA_DESFEITO'));
      expect((await abrir(chave)).desfazer).toEqual([]);
    });

    it('dois "Aceitar" ao mesmo tempo aceitam uma vez', async () => {
      const pedido = { mes, chave: k.credito, versao: await versaoDe(c.paulo, k.credito), motivo: 'O contrato mudou em dezembro', pin: PIN };
      const r = await juntas(c.t, mes, [() => decisoes.aceitar(c.paulo, pedido), () => decisoes.aceitar(c.paulo, pedido)]);
      expect(r.map(recusou).sort()).toEqual(['MUDOU', 'passou']);
      expect(await ajustesDe(c.t, k.credito)).toEqual([{ tipo: 'taxa', centavos: 900, estornado: false }]);
      // Aceitar a diferença não apaga o que foi cobrado: as taxas do mês continuam a dizer.
      expect((await taxas.doMes(c.paulo, null, { mes })).resumo.aMaisCentavos).toBe(900);
    });

    it('o repasse retido: "não reconheço" só anota, e a linha continua pedindo; "reconheço" pede o PIN e tira a anotação', async () => {
      const chave = k.ifood;
      expect((await abrir(chave)).acoes).toMatchObject({ aceitar: null, reconhecer: { centavos: 235_696 }, naoReconheco: true });
      await expect(decisoes.aceitar(c.paulo, { mes, chave, versao: await versaoDe(c.paulo, chave), motivo: 'Aceito', pin: PIN })).rejects.toMatchObject(codigo('NADA_A_ACEITAR'));
      for (let i = 0; i < 2; i++) expect(await decisoes.anotar(c.paulo, { mes, chave, tipo: 'nao_reconheco' })).toEqual({ mes, chave, feito: 'Anotado.' });
      // A segunda vez não anotou de novo.
      expect(auditou(c.t, 'conciliacao_anotar')).toHaveLength(1);
      const anotada = await abrir(chave);
      expect(anotada.linha).toMatchObject({ situacao: 'retido', pede: true, marcas: [{ tipo: 'nao_reconheco', por: 'Paulo' }] });
      expect(anotada.acoes).toMatchObject({ reconhecer: { centavos: 235_696 }, naoReconheco: false });
      expect(anotada.pergunta!.texto).toContain('Não reconheço esse contrato.');

      expect(await decisoes.reconhecer(c.paulo, { mes, chave, versao: anotada.linha.versao, pin: PIN })).toEqual({ mes, chave, feito: 'Reconhecido com o PIN.' });
      expect((await abrir(chave)).linha).toMatchObject({ situacao: 'aceito', pede: false, marcas: [] });
      await expect(decisoes.reconhecer(c.paulo, { mes, chave: k.n99a, versao: await versaoDe(c.paulo, k.n99a), pin: PIN })).rejects.toMatchObject(codigo('NADA_A_RECONHECER'));
    });

    it('anotar não mexe na conta: "ciente do prazo" tira o vale do que pede, "perguntei" fica escrito, e o que não cabe é recusado', async () => {
      const conta = (await dezembro(c.paulo)).conta;
      expect((await linha(c.paulo, k.vale)).pede).toBe(true);
      await decisoes.anotar(c.paulo, { mes, chave: k.vale, tipo: 'ciente_prazo' });
      expect(await linha(c.paulo, k.vale)).toMatchObject({ situacao: 'acima', pede: false });
      await decisoes.anotar(c.paulo, { mes, chave: k.vale, tipo: 'ciente_prazo', tirar: true });
      expect((await linha(c.paulo, k.vale)).pede).toBe(true);

      expect((await abrir(k.n99b)).acoes.perguntei).toBe(true);
      await decisoes.anotar(c.paulo, { mes, chave: k.n99b, tipo: 'perguntei' });
      expect((await abrir(k.n99b)).linha).toMatchObject({ situacao: 'naocaiu', pede: true, marcas: [{ tipo: 'perguntei' }] });
      expect((await abrir(k.n99b)).acoes.perguntei).toBe(false);

      await expect(decisoes.anotar(c.paulo, { mes, chave: k.n99b, tipo: 'contestei' })).rejects.toMatchObject(codigo('NAO_CABE'));
      await expect(decisoes.anotar(c.paulo, { mes, chave: k.n99a, tipo: 'nao_reconheco' })).rejects.toMatchObject(codigo('NAO_CABE'));
      await expect(decisoes.anotar(c.paulo, { mes, chave: `99:${randomUUID()}`, tipo: 'perguntei' })).rejects.toMatchObject(codigo('MUDOU'));
      expect((await dezembro(c.paulo)).conta).toEqual(conta);
    });
  });

  describe('casar à mão', () => {
    const mes = '2026-12';
    let c: Casa;
    let semana: string;
    let chave: string;
    const abrir = (k: string, m = mes) => leituras.recebivel(c.paulo, null, { mes: m, chave: k });
    const casar = async (lancamentoId: string, x: { chave?: string; mes?: string; motivo?: string } = {}) => {
      const [k, m] = [x.chave ?? chave, x.mes ?? mes];
      return decisoes.casar(c.paulo, { mes: m, chave: k, versao: await versaoDe(c.paulo, k, m), lancamentoId, motivo: x.motivo, pin: PIN });
    };

    beforeEach(async () => {
      c = await novaEmpresa();
      semana = await c.semana99(c.norte, { saque: '2026-12-09', de: '2026-11-30', ate: '2026-12-06', valor: 120_689, linhas: [{ refeicao: 144_000, comissao: -23_311 }] });
      chave = `99:${semana}`;
    });

    it('o crédito de outro valor pede o motivo e vira ajuste; fica casado também em Banco e repasses; desfazer devolve tudo', async () => {
      const atrasado = await c.lancamento(c.norte, '2026-12-20', 118_000, 'PIX RECEBIDO 99FOOD', { fonte: '99' });
      const aberta = await abrir(chave);
      // A gaveta já diz a diferença que a gravação vai cobrar.
      expect([aberta.linha.situacao, aberta.creditos.map((x) => [x.id, x.diferencaCentavos])]).toEqual(['naocaiu', [[atrasado, 2_689]]]);
      await expect(casar(atrasado)).rejects.toMatchObject(codigo('MOTIVO_OBRIGATORIO', { diferencaCentavos: 2_689 }));
      expect([await errosDePin(c.paulo), (await gravado(c.t)).casamentos]).toEqual([0, 0]);

      const motivo = 'A 99 descontou um estorno';
      expect(await casar(atrasado, { motivo })).toEqual({ mes, chave, feito: 'Casado com o PIN. A diferença virou um ajuste, com o seu motivo.' });
      expect(await linha(c.paulo, chave)).toMatchObject({ situacao: 'aceito', pede: false, deviaCentavos: 120_689, caiuCentavos: 118_000, caiuEm: '2026-12-20' });
      const { conta } = await dezembro(c.paulo);
      expect(conta.partes.reduce((s, p) => s + p.centavos, 0)).toBe(-conta.diferencaCentavos);
      expect(await noExtrato(atrasado)).toBe('casado');
      const daSemana = async () => (await q(`select lancamento_id::text as id, casado_em is not null as casada from repasse_99_semana where id = $1`, [semana]))[0];
      expect(await daSemana()).toEqual({ id: atrasado, casada: true });

      const depois = await abrir(chave);
      expect(depois.desfazer.map((x) => x.tipo).sort()).toEqual(['ajuste', 'casamento']);
      const casamento = depois.desfazer.find((x) => x.tipo === 'casamento')!;
      expect(await decisoes.desfazer(c.paulo, { mes, chave, tipo: 'casamento', id: casamento.id, motivo: 'Era de outra semana', pin: PIN })).toEqual({ mes, chave, feito: 'Desfeito com o PIN. O crédito voltou para o extrato.' });
      expect(await linha(c.paulo, chave)).toMatchObject({ situacao: 'naocaiu', caiuCentavos: 0 });
      expect(await noExtrato(atrasado)).toBe('a_conferir');
      expect(await daSemana()).toEqual({ id: null, casada: false });
      expect(await ajustesDe(c.t, chave)).toEqual([{ tipo: 'diferenca', centavos: 2_689, estornado: true }, { tipo: 'estorno', centavos: -2_689, estornado: false }]);
      expect((await abrir(chave)).aconteceu.map((a) => a.texto)).toEqual(expect.arrayContaining([expect.stringContaining(`Você casou o crédito de R$ 1.180,00, de 20/12: "${motivo}"`), expect.stringContaining('Você desfez o casamento')]));
    });

    it('o que não serve é recusado com o motivo, sem gastar o PIN', async () => {
      const doCentro = await c.lancamento(c.centro, '2026-12-10', 120_689);
      const saida = await c.lancamento(c.norte, '2026-12-10', -120_689);
      const cedo = await c.lancamento(c.norte, '2026-11-20', 118_000);
      const deFora = await c.lancamento(c.norte, '2026-12-11', 120_000, 'EMPRESTIMO', { situacao: 'nao_e_da_loja', tipo: 'nao_e_da_loja' });
      expect((await abrir(chave)).creditos).toEqual([]);
      for (const [id, code] of [[doCentro, 'OUTRA_LOJA'], [saida, 'SO_CREDITO'], [cedo, 'CREDITO_LONGE'], [deFora, 'CREDITO_NAO_E_DA_LOJA'], [randomUUID(), 'LANCAMENTO_NAO_ENCONTRADO']])
        await expect(casar(id, { motivo: 'tentativa' })).rejects.toMatchObject(codigo(code));
      expect([await errosDePin(c.paulo), (await gravado(c.t)).casamentos]).toEqual([0, 0]);
      // A linha que junta os lotes do mês não tem um dono só.
      await c.venda(c.norte, '2026-12-05', 800, 'credito');
      await expect(casar(cedo, { chave: `maq:${c.norte}:${mes}` })).rejects.toMatchObject(codigo('NAO_CASA'));
    });

    it('o mesmo crédito não serve a dois recebíveis, nem com os dois "Casar" ao mesmo tempo', async () => {
      const ifood = `inf:${await c.informado(c.norte, { canal: 'ifood', de: '2026-11-30', ate: '2026-12-06', previsto: '2026-12-09', bruto: 140_000, valor: 119_000, partes: [['comissao', 'Comissão do iFood', 21_000]] })}`;
      const credito = await c.lancamento(c.norte, '2026-12-15', 118_000, 'TED RECEBIDA');
      const doPar = [chave, ifood];
      const versoes = await Promise.all(doPar.map((k) => versaoDe(c.paulo, k)));
      const r = await juntas(c.t, mes, doPar.map((k, i) => () => decisoes.casar(c.paulo, { mes, chave: k, versao: versoes[i], lancamentoId: credito, motivo: 'Caiu com atraso', pin: PIN })));
      expect(r.map(recusou).sort()).toEqual(['CREDITO_JA_USADO', 'passou']);
      expect(await gravado(c.t)).toMatchObject({ casamentos: 1, casados: 1, ajustes: 1 });
      // Depois também: o crédito já tem dono, e deixa de ser oferecido.
      const [semDono] = doPar.filter((_k, i) => r[i].status === 'rejected');
      expect((await abrir(semDono)).creditos).toEqual([]);
      await expect(casar(credito, { chave: semDono, motivo: 'De novo' })).rejects.toMatchObject(codigo('CREDITO_JA_USADO'));
    });

    it('o dinheiro que atrasou para o mês seguinte: o crédito é oferecido, e a linha vai para o mês em que ele caiu', async () => {
      const deNovembro = `99:${await c.semana99(c.norte, { saque: '2026-11-25', de: '2026-11-16', ate: '2026-11-22', valor: 50_000, linhas: [{ refeicao: 60_000, comissao: -10_000 }] })}`;
      const credito = await c.lancamento(c.norte, '2026-12-18', 50_000, 'TED RECEBIDA');
      expect((await linha(c.paulo, deNovembro, '2026-11')).situacao).toBe('naocaiu');
      expect((await abrir(deNovembro, '2026-11')).creditos.map((x) => x.id)).toContain(credito);
      // O mesmo valor não pede motivo.
      expect(await casar(credito, { chave: deNovembro, mes: '2026-11' })).toEqual({ mes, chave: deNovembro, feito: 'Casado com o PIN.' });
      expect(await linha(c.paulo, deNovembro)).toMatchObject({ situacao: 'bateu', caiuCentavos: 50_000, caiuEm: '2026-12-18' });
      expect((await leituras.mes(c.paulo, null, { mes: '2026-11' })).lista.itens).toEqual([]);
      const { desfazer } = await abrir(deNovembro);
      expect(await decisoes.desfazer(c.paulo, { mes, chave: deNovembro, tipo: 'casamento', id: desfazer[0].id, motivo: 'Engano', pin: PIN })).toMatchObject({ mes: '2026-11' });
      expect((await linha(c.paulo, deNovembro, '2026-11')).situacao).toBe('naocaiu');
    });
  });

  describe('o Pix devolvido por suspeita de golpe', () => {
    const mes = '2026-12';

    it('a pessoa acha o pedido e a saída, marca, tem 80 dias para contestar, aceita a perda, desfaz e desmarca', async () => {
      const c = await novaEmpresa();
      const pedidoId = await c.pedido(c.centro, 'cardapio', '2026-12-02', 86.5, { numero: '1187', pix: true, entregue: '2026-12-02' });
      const saida = await c.lancamento(c.centro, '2026-12-17', -8_650, 'PIX DEVOLVIDO');
      for (const busca of ['#1187', '1187', '86,50', 'R$ 86.50'])
        expect((await leituras.pix(c.paulo, null, { busca })).pedidos).toEqual([expect.objectContaining({ id: pedidoId, pedido: '1187', centavos: 8_650, pagoEm: '2026-12-02', marcado: false, saidas: [expect.objectContaining({ id: saida, centavos: -8_650, conta: '4821' })] })]);

      const chave = `golpe:${pedidoId}`;
      expect(await decisoes.marcarGolpe(c.paulo, { pedidoId, lancamentoId: saida })).toEqual({ mes, chave, feito: 'Marcado. Dá para contestar até 07/03.' });
      await expect(decisoes.marcarGolpe(c.paulo, { pedidoId, devolvidoEm: '2026-12-18' })).rejects.toMatchObject(codigo('JA_MARCADO'));
      expect((await leituras.pix(c.paulo, null, { busca: '1187' })).pedidos[0].marcado).toBe(true);
      expect(await noExtrato(saida)).toBe('casado');

      const abrir = () => leituras.recebivel(c.paulo, null, { mes, chave });
      const aberta = await abrir();
      expect(aberta).toMatchObject({ linha: { situacao: 'golpe', pede: true, diferencaCentavos: -8_650 }, contestar: { ate: '2027-03-07', passou: false }, desmarcarGolpe: true, acoes: { contestei: true, aceitar: { tipo: 'golpe', centavos: 8_650 } } });
      expect(aberta.pergunta!.texto).toContain('Pedido 1187, pago no Pix em 02/12/2026, R$ 86,50, entregue em 02/12/2026.');
      // A venda continua na linha do Pix do cardápio: só o que saiu é o golpe.
      expect((await linha(c.paulo, `pix:${c.centro}:${mes}`)).situacao).toBe('faltadado');

      await decisoes.aceitar(c.paulo, { mes, chave, versao: aberta.linha.versao, motivo: 'Não vale a pena contestar', pin: PIN });
      expect(await linha(c.paulo, chave)).toMatchObject({ situacao: 'aceito', pede: false });
      // Aceita a perda, a prova continua a da devolução: ainda dá para contestar.
      expect((await abrir()).prova).toEqual({ frases: aberta.prova.frases, pedidos: [{ pedido: '1187', dia: '2026-12-02', vendaCentavos: 8_650, repasseCentavos: null, texto: 'entregue em 02/12/2026' }], porDia: [], temMais: false });
      await expect(decisoes.desmarcarGolpe(c.paulo, { mes, chave })).rejects.toMatchObject(codigo('DESFACA_O_AJUSTE'));
      await decisoes.desfazer(c.paulo, { mes, chave, tipo: 'ajuste', id: (await abrir()).desfazer[0].id, motivo: 'Vou contestar', pin: PIN });
      expect(await decisoes.desmarcarGolpe(c.paulo, { mes, chave })).toEqual({ mes, chave: null, feito: 'Desmarcado.' });
      await expect(abrir()).rejects.toMatchObject(codigo('RECEBIVEL_NAO_ENCONTRADO'));
      expect(await noExtrato(saida)).toBe('so_no_banco');
    });

    it('a contestação que deu certo: o crédito que voltou se casa com a perda; e o que não serve é recusado', async () => {
      const c = await novaEmpresa();
      const pedidoId = await c.pedido(c.centro, 'cardapio', '2026-12-02', 86.5, { numero: '1187', pix: true });
      const chave = `golpe:${pedidoId}`;
      const dia = (devolvidoEm: string) => ({ pedidoId, devolvidoEm });
      const pela = (lancamentoId: string) => ({ pedidoId, lancamentoId });
      const noNorte = await c.lancamento(c.norte, '2026-12-17', -8_650);
      const maior = await c.lancamento(c.centro, '2026-12-17', -9_000);
      const entrada = await c.lancamento(c.centro, '2026-12-19', 8_650, 'PIX RECEBIDO CONTESTACAO');
      const semPix = await c.pedido(c.centro, 'cardapio', '2026-12-02', 50, { numero: '1188' });
      for (const [pedido, code] of [
        [{ pedidoId }, 'DIA_OU_SAIDA'], [{ ...dia('2026-12-17'), lancamentoId: noNorte }, 'DIA_OU_SAIDA'], [dia('2026-02-30'), 'DIA_INVALIDO'], [dia('2026-12-01'), 'DIA_FORA'], [dia('2026-12-24'), 'DIA_FORA'],
        [pela(noNorte), 'OUTRA_LOJA'], [pela(maior), 'VALOR_MAIOR'], [pela(entrada), 'SO_SAIDA'], [pela(randomUUID()), 'LANCAMENTO_NAO_ENCONTRADO'], [{ pedidoId: semPix, devolvidoEm: '2026-12-17' }, 'PIX_NAO_ENCONTRADO'],
      ] as const)
        await expect(decisoes.marcarGolpe(c.paulo, pedido)).rejects.toMatchObject(codigo(code));
      expect((await gravado(c.t)).marcas).toBe(0);

      // Sem a linha do extrato, a pessoa diz só o dia.
      expect(await decisoes.marcarGolpe(c.paulo, dia('2026-12-17'))).toMatchObject({ mes, chave });
      const aberta = await leituras.recebivel(c.paulo, null, { mes, chave });
      expect(aberta.creditos.map((x) => x.id)).toEqual([entrada]);
      expect(await decisoes.casar(c.paulo, { mes, chave, versao: aberta.linha.versao, lancamentoId: entrada, pin: PIN })).toEqual({ mes, chave, feito: 'Casado com o PIN.' });
      expect(await linha(c.paulo, chave)).toMatchObject({ situacao: 'bateu', pede: false, diferencaCentavos: 0 });
      await expect(decisoes.desmarcarGolpe(c.paulo, { mes, chave })).rejects.toMatchObject(codigo('DESFACA_O_CASAMENTO'));
    });
  });

  // Em ordem: cada teste parte de onde o anterior deixou o mês.
  describe('fechar e reabrir o mês', () => {
    const mes = '2026-11';
    let c: Casa;
    let paula: AuthUser;
    let n99: string;
    let atrasada: string;
    let vale: string;
    let pedidoId: string;
    let guardado: any;
    let taxasGuardadas: any;
    const novembro = () => leituras.mes(c.paulo, null, { mes });
    const taxasDeNovembro = async () => (await taxas.doMes(c.paulo, null, { mes })).itens.map(({ versao: _v, proximo: _p, ...t }: any) => t);
    /** O que não pode mudar depois de fechado. */
    const parado = (m: Awaited<ReturnType<typeof novembro>>) => ({ situacao: m.situacao, fechamento: m.fechamento, versao: m.versao, conta: m.conta, canais: m.canais, pedeVoce: m.pedeVoce, lista: m.lista });

    /** As tarifas de poucos em poucos dias: sem elas, o arquivo teria um trecho sem lançamento em dia de venda, e não cobriria o mês. */
    const tarifas = (m: string, dias: number[]) => dias.map((d) => ({ dia: `${m}-${String(d).padStart(2, '0')}`, reais: '-1,90', texto: 'TARIFA BANCARIA', f: `T-${m}-${d}` }));
    /** O extrato pelo caminho da tela de Banco e repasses, com o vínculo da prévia. */
    const importar = async (de: string, ate: string, linhas: LinhaDoOfx[]) => {
      const conta = (await q(`select id::text as id from banco_conta where tenant_id = $1 and unidade_id = $2`, [c.t, c.centro]))[0]?.id ?? null;
      const arquivo = ofx('10482-1', de, ate, linhas);
      return banco.importar(c.paulo, null, arquivo, { loja: c.centro, vinculo: vinculoDaPrevia(c.t, c.centro, conta, arquivo) });
    };

    beforeAll(async () => {
      c = await novaEmpresa({ extrato: false });
      paula = await c.pessoa('Paula', 'presidente', true);
      const semana = (saque: string, de: string, ate: string, valor: number) => c.semana99(c.centro, { saque, de, ate, valor, linhas: [{ refeicao: valor + 2_700, comissao: -2_700 }] });
      n99 = `99:${await semana('2026-11-18', '2026-11-09', '2026-11-15', 97_300)}`;
      atrasada = `99:${await semana('2026-11-25', '2026-11-16', '2026-11-22', 50_000)}`;
      await c.venda(c.centro, '2026-11-10', 400, 'credito');
      await c.combinado(c.centro, 'vr', 360, 15);
      await c.venda(c.centro, '2026-10-28', 1000, 'vr');
      vale = `vale:${c.centro}:vr:2026-10-31`;
      pedidoId = await c.pedido(c.centro, 'cardapio', '2026-11-05', 40, { numero: '900', pix: true });
      await importar('2026-11-01', '2026-11-30', [
        ...tarifas(mes, [2, 6, 10, 14, 22, 26, 30]),
        { dia: '2026-11-18', reais: '973,00', texto: 'PIX RECEBIDO 99FOOD', f: 'C-1' },
        { dia: '2026-11-19', reais: '964,00', texto: 'TED RECEBIDA OPERADORA', f: 'C-2' },
      ]);
      await importar('2026-12-01', '2026-12-22', [...tarifas('2026-12', [2, 6, 10, 14, 18, 22]), { dia: '2026-12-03', reais: '480,00', texto: 'TED RECEBIDA', f: 'D-1' }]);
    });

    it('só fecha com o mês acabado, o extrato inteiro e nada pedindo a pessoa', async () => {
      const m = await novembro();
      expect(Object.fromEntries(m.lista.itens.map((l) => [l.chave, l.situacao]))).toEqual({ [n99]: 'bateu', [atrasada]: 'naocaiu', [vale]: 'acima', [`maq:${c.centro}:${mes}`]: 'faltadado', [`pix:${c.centro}:${mes}`]: 'faltadado' });
      expect(m.fechar).toEqual({ pode: false, motivos: [{ codigo: 'FALTA_DECIDIR', texto: '2 recebíveis pedem você antes.' }], resumoPara: null });
      await expect(decisoes.fechar(c.paulo, mes, { versao: m.versao, pin: PIN })).rejects.toMatchObject(codigo('AINDA_NAO_FECHA', { motivos: m.fechar!.motivos }));
      doRoteiro('recusa · ainda não fecha', await recusado(decisoes.fechar(c.paulo, mes, { versao: m.versao, pin: PIN })));
      const dez = await dezembro(c.paulo);
      expect(dez.fechar!.motivos.map((x) => x.codigo)).toEqual(expect.arrayContaining(['MES_NAO_ACABOU', 'FALTA_EXTRATO']));
      await expect(decisoes.fechar(c.paulo, '2026-12', { versao: dez.versao, pin: PIN })).rejects.toMatchObject(codigo('AINDA_NAO_FECHA'));
      await expect(decisoes.fechar(c.paulo, '2027-01', { versao: dez.versao, pin: PIN })).rejects.toMatchObject(codigo('MES_FUTURO'));
      expect([await errosDePin(c.paulo), (await gravado(c.t)).fechamentos]).toEqual([0, 0]);
    });

    it('dois "Fechar o mês" ao mesmo tempo, de duas pessoas, fecham uma vez; a tela velha não fecha', async () => {
      // O que pedia a pessoa: a semana que caiu em dezembro com outro valor, e o vale que atrasou.
      const { creditos, linha: l } = await leituras.recebivel(c.paulo, null, { mes, chave: atrasada });
      const velha = (await novembro()).versao;
      expect(await decisoes.casar(c.paulo, { mes, chave: atrasada, versao: l.versao, lancamentoId: creditos[0].id, motivo: 'A 99 descontou um estorno', pin: PIN })).toMatchObject({ mes: '2026-12' });
      await decisoes.anotar(c.paulo, { mes, chave: vale, tipo: 'ciente_prazo' });
      await noDiaDoTeste(c.t);
      guardado = await novembro();
      taxasGuardadas = await taxasDeNovembro();
      expect(guardado.fechar).toEqual({ pode: true, motivos: [], resumoPara: null });
      doRoteiro('mês · dá para fechar', guardado);
      doRoteiro('meses · dá para fechar', await leituras.meses(c.paulo));
      await expect(decisoes.fechar(c.paulo, mes, { versao: velha, pin: PIN })).rejects.toMatchObject(codigo('MUDOU'));
      await expect(decisoes.fechar(c.paulo, mes, { versao: guardado.versao, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));

      const r = await juntas(c.t, mes, [c.paulo, paula].map((u) => () => decisoes.fechar(u, mes, { versao: guardado.versao, pin: PIN })));
      expect(r.map(recusou).sort()).toEqual(['MES_JA_FECHADO', 'passou']);
      doRoteiro('fechar', (r.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<unknown>).value);
      await noDiaDoTeste(c.t);
      const [{ fechamentos, itens }] = await q(
        `select (select count(*) from conciliacao_fechamento where tenant_id = $1)::int as fechamentos, (select count(*) from conciliacao_fechamento_item where tenant_id = $1)::int as itens`,
        [c.t],
      );
      expect([fechamentos, itens]).toEqual([1, guardado.lista.total]);
      expect(auditou(c.t, 'conciliacao_fechar').map((a) => a.detalhe)).toEqual([{ mes, recebiveis: guardado.conta.recebiveis, deviaCentavos: guardado.conta.deviaCentavos, caiuCentavos: guardado.conta.caiuCentavos }]);

      // Fechado, o mês diz os mesmos números de antes de fechar.
      const m = await novembro();
      expect([m.situacao, m.fechar, m.mudaria]).toEqual(['fechado', null, []]);
      expect([m.versao, m.conta, m.canais, m.lista]).toEqual([guardado.versao, guardado.conta, guardado.canais, guardado.lista]);
      expect(m.fechamento).toMatchObject({ recebiveis: guardado.conta.recebiveis, extratoAte: '2026-12-22', texto: expect.stringMatching(/^Fechado por (você|Paula), .*, com o PIN: /) });
      expect(await taxasDeNovembro()).toEqual(taxasGuardadas);
      expect((await leituras.meses(c.paulo)).meses.find((x) => x.mes === mes)).toMatchObject({ situacao: 'fechado', faltaExtrato: [], fechamento: { texto: m.fechamento!.texto }, reaberturas: [] });
      guardado = m;
    });

    it('o extrato importado depois não muda nada: o que ele traria de diferente vira pergunta', async () => {
      const dezembroAntes = (await dezembro(c.paulo)).conta;
      const r: any = await importar(mes + '-01', mes + '-30', [
        ...tarifas(mes, [2, 6, 10, 14, 22, 26, 30]),
        // O banco corrigiu o crédito da 99, e apareceram dois créditos que o primeiro arquivo não trazia.
        { dia: '2026-11-18', reais: '900,00', texto: 'PIX RECEBIDO 99FOOD', f: 'C-9', troca: 'C-1' },
        { dia: '2026-11-20', reais: '250,00', texto: 'PIX RECEBIDO', f: 'C-3' },
        { dia: '2026-11-27', reais: '480,00', texto: 'TED RECEBIDA', f: 'C-4' },
      ]);
      expect(r.novos).toBe(3);
      await noDiaDoTeste(c.t); // o carimbo da segunda importação também entra na resposta gravada para a tela

      const m = await novembro();
      expect(parado(m)).toEqual(parado(guardado));
      expect(await taxasDeNovembro()).toEqual(taxasGuardadas);
      // A pergunta: a 99 que bateu hoje não teria o crédito, o corrigido não é de nenhum repasse conhecido, e entraram dois sem venda.
      expect(m.mudaria.map((x) => [x.motivo, x.antes?.situacao ?? null, x.agora?.situacao ?? null, x.agora?.caiuCentavos ?? null]).sort()).toEqual(
        [['mudou', 'bateu', 'naocaiu', 0], ['novo', null, 'faltadado', 90_000], ['novo', null, 'semvenda', 25_000], ['novo', null, 'semvenda', 48_000]].sort(),
      );
      expect(m.mudaria.find((x) => x.chave === n99)!.texto).toBe('Fechou como "Bateu", com R$ 973,00 na conta: hoje ficaria "Não caiu".');
      doRoteiro('mês · fechado', m);
      doRoteiro('meses · fechado', await leituras.meses(c.paulo));
      for (const l of m.lista.itens) doRoteiro(`recebível · fechado · ${l.situacao} ${l.canal}`, await leituras.recebivel(c.paulo, null, { mes, chave: l.chave }));
      // Dezembro, que está em aberto, não ganhou nada de novembro.
      expect((await dezembro(c.paulo)).conta).toEqual(dezembroAntes);
    });

    it('o mês fechado recusa toda decisão, e nenhuma decisão de outro mês mexe nele; perguntar continua podendo', async () => {
      const antesDe = await gravado(c.t);
      const velha = { mes, versao: '0'.repeat(16), pin: PIN };
      const credito = async (centavos: number) => (await q(`select id::text as id from banco_lancamento where tenant_id = $1 and valor_centavos = $2 and data >= '2026-11-20' and data < '2026-12-01'`, [c.t, centavos]))[0].id as string;
      const [de250, de480] = [await credito(25_000), await credito(48_000)];
      for (const pedir of [
        () => decisoes.aceitar(c.paulo, { ...velha, chave: vale, motivo: 'tentativa' }), () => decisoes.reconhecer(c.paulo, { ...velha, chave: n99 }), () => decisoes.casar(c.paulo, { ...velha, chave: n99, lancamentoId: de250, motivo: 'tentativa' }),
        () => decisoes.desfazer(c.paulo, { mes, chave: n99, tipo: 'ajuste', id: randomUUID(), motivo: 'tentativa', pin: PIN }), () => decisoes.anotar(c.paulo, { mes, chave: vale, tipo: 'ciente_prazo', tirar: true }),
        () => decisoes.marcarGolpe(c.paulo, { pedidoId, devolvidoEm: '2026-11-25' }), () => decisoes.desmarcarGolpe(c.paulo, { mes, chave: `golpe:${pedidoId}` }),
      ])
        await expect(pedir()).rejects.toMatchObject(codigo('MES_FECHADO'));
      await expect(decisoes.fechar(c.paulo, mes, { versao: guardado.versao, pin: PIN })).rejects.toMatchObject(codigo('MES_JA_FECHADO'));

      // De dezembro: o crédito de novembro não se casa mais, nem é oferecido; e a linha que voltaria para novembro não volta.
      const dezMes = '2026-12';
      const naoCaiu = `99:${await c.semana99(c.centro, { saque: '2026-12-02', de: '2026-11-23', ate: '2026-11-29', valor: 49_000, linhas: [{ refeicao: 49_000 }] })}`;
      const aberta = await leituras.recebivel(c.paulo, null, { mes: dezMes, chave: naoCaiu });
      expect([aberta.acoes.casar, aberta.creditos.map((x) => x.id).filter((id) => id === de480 || id === de250)]).toEqual([true, []]);
      await expect(decisoes.casar(c.paulo, { mes: dezMes, chave: naoCaiu, versao: aberta.linha.versao, lancamentoId: de480, motivo: 'tentativa', pin: PIN })).rejects.toMatchObject(codigo('MES_FECHADO'));
      const { desfazer } = await leituras.recebivel(c.paulo, null, { mes: dezMes, chave: atrasada });
      const casamento = desfazer.find((x) => x.tipo === 'casamento')!;
      await expect(decisoes.desfazer(c.paulo, { mes: dezMes, chave: atrasada, tipo: 'casamento', id: casamento.id, motivo: 'tentativa', pin: PIN })).rejects.toMatchObject(codigo('MES_FECHADO'));
      expect(await gravado(c.t)).toEqual(antesDe);

      // Acompanhar o que já foi perguntado não muda o que o mês guardou.
      expect(await decisoes.anotar(c.paulo, { mes, chave: vale, tipo: 'perguntei' })).toEqual({ mes, chave: vale, feito: 'Anotado.' });
      const fechada = await leituras.recebivel(c.paulo, null, { mes, chave: vale });
      expect(fechada).toMatchObject({ mesAberto: false, acoes: { aceitar: null, casar: false, cienteDoPrazo: false, perguntei: false }, desfazer: [], creditos: [] });
      expect(fechada.linha.marcas.map((x) => x.tipo).sort()).toEqual(['ciente_prazo', 'perguntei']);
      expect(parado(await novembro())).toEqual(parado(guardado));
    });

    it('o combinado novo com data em mês fechado não muda as taxas dele', async () => {
      const { formas } = await taxas.doMes(c.paulo, null, { mes });
      const { versao } = formas.find((f) => f.forma === 'credito')!.porLoja.find((l) => l.unidadeId === c.centro)!;
      const r = await taxas.salvar(c.paulo, { unidadeId: c.centro, forma: 'credito', quemCobra: 'Maquininha B', taxaCentesimos: '199', prazoDias: '30', valeDesde: '2026-11-01', versao, pin: PIN });
      expect(r.feito).toBe('Combinado salvo com o PIN. O que já foi fechado não muda: novembro.');
      expect(await taxasDeNovembro()).toEqual(taxasGuardadas);
      expect((await taxas.doMes(c.paulo, null, { mes: '2026-12' })).itens.find((t: any) => t.forma === 'credito')).toMatchObject({ combinado: { centesimos: 199, desde: '2026-11-01' } });
    });

    it('reabrir, com o motivo, devolve o mês à conta de agora e fica no histórico; fechar de novo pede as decisões', async () => {
      const motivo = 'O banco corrigiu o extrato';
      await expect(decisoes.reabrir(c.paulo, mes, { motivo, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));
      expect((await novembro()).situacao).toBe('fechado');
      const r = await juntas(c.t, mes, [c.paulo, paula].map((u) => () => decisoes.reabrir(u, mes, { motivo, pin: PIN })));
      expect(r.map(recusou).sort()).toEqual(['MES_JA_ABERTO', 'passou']);
      doRoteiro('reabrir', (r.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<unknown>).value);
      await noDiaDoTeste(c.t);
      expect(auditou(c.t, 'conciliacao_reabrir').map((a) => a.detalhe)).toEqual([{ mes, motivo }]);
      await expect(decisoes.reabrir(c.paulo, '2026-10', { motivo, pin: PIN })).rejects.toMatchObject(codigo('MES_JA_ABERTO'));

      const m = await novembro();
      expect(m).toMatchObject({ situacao: 'aberto', fechamento: null, mudaria: [], fechar: { pode: false, motivos: [{ codigo: 'FALTA_DECIDIR', texto: '3 recebíveis pedem você antes.' }] } });
      // A semana da 99 agora pede a pessoa, e o crédito que o banco corrigiu é o primeiro que ela pode casar.
      const da99 = await leituras.recebivel(c.paulo, null, { mes, chave: n99 });
      expect([da99.linha.situacao, da99.acoes.casar, da99.creditos[0].centavos]).toEqual(['naocaiu', true, 90_000]);
      await expect(decisoes.fechar(c.paulo, mes, { versao: m.versao, pin: PIN })).rejects.toMatchObject(codigo('AINDA_NAO_FECHA'));
      const { meses } = await leituras.meses(c.paulo);
      expect(meses.find((x) => x.mes === mes)).toMatchObject({ situacao: 'aberto', fechamento: null, reaberturas: [{ motivo, texto: expect.stringMatching(/^Reaberto por (você|Paula), .+, com o PIN: "O banco corrigiu o extrato"\.$/) }] });
      doRoteiro('mês · reaberto', m);
      doRoteiro('meses · reaberto', await leituras.meses(c.paulo));
    });
  });

  describe('a porta do Mister', () => {
    const mes = '2026-12';
    const mister = new ConciliacaoMisterService(db, leituras, taxas, decisoes);
    const ligarAoMister = (u: AuthUser) =>
      q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em) values ($1, $2, $3, now())`, [u.tenantId, u.colaboradorId, `55119${String(++n).padStart(8, '0')}`]);

    it('leva os avisos da empresa com alguém ligado; o que muda entra na volta seguinte, e o que não mudou não se calcula de novo', async () => {
      const [c, outra] = [await novaEmpresa(), await novaEmpresa()];
      const k = await cenario(c);
      const quais = [c.t, outra.t];
      expect(await mister.paraOMister(quais, new Date())).toEqual({ retratos: [], naoLidas: [] });
      await ligarAoMister(c.paulo);
      const ler = async (agora = new Date()) => {
        const r = await mister.paraOMister(quais, agora);
        expect([r.retratos.map((x) => x.tenantId), r.naoLidas]).toEqual([[c.t], []]);
        return r.retratos[0];
      };
      const avisa = (r: Awaited<ReturnType<typeof ler>>) => Object.fromEntries(r.recebiveis.map((x) => [x.linha.recebivel.chave, `${x.assunto} ${x.centavos}`]));

      const primeiro = await ler();
      expect(avisa(primeiro)).toEqual({ [k.ifood]: 'retido 235696', [k.n99b]: 'nao_caiu 120689', [k.credito]: 'taxa 900' });
      expect(primeiro).toMatchObject({ ajustes: AJUSTES_DE_FABRICA, lojas: 2, extratos: [{ loja: 'Loja Centro', ate: '2026-12-22' }, { loja: 'Loja Norte', ate: '2026-12-22' }] });
      expect(primeiro.recebiveis.find((x) => x.assunto === 'nao_caiu')).toMatchObject({ mes, contas: ['7730'], extratoAte: '2026-12-22' });

      let antes = primeiro;
      const muda = async (oQue: string, fazer: () => Promise<unknown>) => {
        expect(await ler()).toBe(antes);
        await fazer();
        const agora = await ler();
        expect([oQue, agora === antes]).toEqual([oQue, false]);
        antes = agora;
        return avisa(agora);
      };
      expect(await muda('a anotação', () => decisoes.anotar(c.paulo, { mes, chave: k.n99b, tipo: 'perguntei' }))).toEqual({ [k.ifood]: 'retido 235696', [k.credito]: 'taxa 900' });
      expect(await muda('o aceite', async () => decisoes.aceitar(c.paulo, { mes, chave: k.credito, versao: await versaoDe(c.paulo, k.credito), motivo: 'Combinei de novo', pin: PIN }))).toEqual({ [k.ifood]: 'retido 235696' });
      expect(await muda('o golpe marcado', () => decisoes.marcarGolpe(c.paulo, { pedidoId: k.pix1187, devolvidoEm: '2026-12-19' }))).toEqual({ [k.ifood]: 'retido 235696', [`golpe:${k.pix1187}`]: 'golpe 8650' });
      await muda('o ajuste', () => ajustes.salvar(c.paulo, { diasDeEspera: 7 }));
      await muda('o combinado', () => c.combinado(c.norte, 'debito', 130, 1));
      await muda('a semana da 99', () => c.semana99(c.norte, { saque: '2026-12-23', de: '2026-12-14', ate: '2026-12-20', valor: 98_100, linhas: [{ refeicao: 98_100 }] }));
      await muda('o que o canal informou', () => c.informado(c.norte, { canal: 'ifood', de: '2026-12-07', ate: '2026-12-13', previsto: '2026-12-23', bruto: 10_000, valor: 9_000 }));
      const importou = `insert into banco_importacao (tenant_id, unidade_id, conta_id, arquivo_hash, periodo_de, periodo_ate)
                        select tenant_id, unidade_id, id, 'outro-arquivo', '2026-12-01', '2026-12-23' from banco_conta where tenant_id = $1 and final = '7730'`;
      await muda('o extrato novo', () => q(importou, [c.t]));
      expect(antes.extratos.map((x) => x.ate)).toEqual(['2026-12-22', '2026-12-23']);
      await muda('"Isso é o quê?"', () => q(`update banco_lancamento set tipo = 'aporte', classificado_em = clock_timestamp() where id = $1`, [k.solto]));
      // A venda lançada depois não tem carimbo: entra no dia seguinte.
      expect(await ler(new Date('2026-12-24T12:00:00Z'))).not.toBe(antes);
    });

    it('a empresa que sobra numa volta entra na seguinte, e até lá os avisos dela ficam como estão', async () => {
      const muitas: Casa[] = [];
      for (let i = 0; i < 12; i++) {
        const c = await novaEmpresa();
        await ligarAoMister(c.paulo);
        muitas.push(c);
      }
      const quais = muitas.map((c) => c.t);
      const [r1, r2] = [await mister.paraOMister(quais, new Date()), await mister.paraOMister(quais, new Date())];
      expect([r1.retratos.length, r1.naoLidas.length]).toEqual([10, 2]);
      expect([r2.retratos.length, r2.naoLidas.length]).toEqual([12, 0]);
      // Desligada (ou no servidor da loja), a porta não lê nada.
      process.env.CONCILIACAO = '';
      try {
        expect(await mister.paraOMister(quais, new Date())).toEqual({ retratos: [], naoLidas: [] });
      } finally {
        process.env.CONCILIACAO = '1';
      }
    });

    describe('o que o presidente autoriza na página do PIN', () => {
      let c: Casa;
      let k: Awaited<ReturnType<typeof cenario>>;
      let eu: AuthUser;
      const proposta = async (procedimento: string, parametros: unknown, x: { t?: string; por?: string | null; nivel?: string; situacao?: string; minutos?: number } = {}): Promise<string> =>
        (
          await q(
            `insert into mister_proposta (tenant_id, aviso_id, procedimento, parametros, nivel, situacao, vence_em, respondida_em, autorizada_por, executada_em)
             values ($1, $2, $3, $4, $5, $6, now() + interval '15 minutes', now(), $7, now() - make_interval(mins => $8)) returning id::text as id`,
            [x.t ?? c.t, randomUUID(), procedimento, JSON.stringify(parametros), x.nivel ?? 'pin', x.situacao ?? 'executando', x.por === undefined ? c.paulo.colaboradorId : x.por, x.minutos ?? 0],
          )
        )[0].id;

      beforeAll(async () => {
        c = await novaEmpresa();
        k = await cenario(c);
        eu = { ...c.paulo, origem: 'mister' };
      });

      it('só vale a proposta desta pessoa, de agora, autorizada com o PIN de aprovação', async () => {
        const parametros = { mes, chave: k.credito, versao: await versaoDe(c.paulo, k.credito), motivo: 'Combinei de novo' };
        const paula = await c.pessoa('Paula', 'presidente', true);
        const semPin = await c.pessoa('Pedro', 'presidente', false);
        const outra = await novaEmpresa({ extrato: false });
        const antes = await gravado(c.t);
        const recusadas: [string, AuthUser, string][] = [
          ['de outra pessoa', { ...paula, origem: 'mister' }, await proposta('aceitar_diferenca', parametros)],
          ['de outra empresa', eu, await proposta('aceitar_diferenca', parametros, { t: outra.t })],
          ['ainda sem resposta', eu, await proposta('aceitar_diferenca', parametros, { situacao: 'proposta' })],
          ['já feita', eu, await proposta('aceitar_diferenca', parametros, { situacao: 'feita' })],
          ['parada há mais de dez minutos', eu, await proposta('aceitar_diferenca', parametros, { minutos: 11 })],
          ['só com o botão', eu, await proposta('aceitar_diferenca', parametros, { nivel: 'botao' })],
          ['de outra ação', eu, await proposta('fechar_conciliacao', parametros)],
          ['de quem não tem o PIN de aprovação', { ...semPin, origem: 'mister' }, await proposta('aceitar_diferenca', parametros, { por: semPin.colaboradorId })],
          ['sem o motivo', eu, await proposta('aceitar_diferenca', { ...parametros, motivo: '  ' })],
          ['que não existe', eu, randomUUID()],
          ['com o id torto', eu, 'proposta-1'],
        ];
        for (const [oQue, quem, id] of recusadas) {
          const [r] = await Promise.allSettled([decisoes.aceitarPelaProposta(quem, id)]);
          expect([oQue, recusou(r)]).toEqual([oQue, 'SEM_AUTORIZACAO']);
        }
        await expect(decisoes.aceitarPelaProposta(await c.pessoa('Gil', 'gerente', true), await proposta('aceitar_diferenca', parametros))).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
        expect(await gravado(c.t)).toEqual(antes);
      });

      it('aceita o que a proposta diz, com o motivo dela; o que mudou depois da mensagem não passa', async () => {
        const velha = await proposta('aceitar_diferenca', { mes, chave: k.credito, versao: '0'.repeat(16), motivo: 'Combinei de novo' });
        await expect(decisoes.aceitarPelaProposta(eu, velha)).rejects.toMatchObject(codigo('MUDOU'));
        const id = await proposta('aceitar_diferenca', { mes, chave: k.credito, versao: await versaoDe(c.paulo, k.credito), motivo: 'Combinei de novo' });
        expect(await decisoes.aceitarPelaProposta(eu, id)).toEqual({ mes, chave: k.credito, feito: 'Aceito com o PIN. O ajuste foi lançado e fica no histórico.' });
        expect(await ajustesDe(c.t, k.credito)).toEqual([{ tipo: 'taxa', centavos: 900, estornado: false }]);
        expect(auditou(c.t, 'conciliacao_aceitar')).toEqual([expect.objectContaining({ origem: 'mister', detalhe: expect.objectContaining({ motivo: 'Combinei de novo', centavos: 900 }) })]);
        // A mesma proposta de novo não aceita duas vezes, e o PIN da tela não perdeu tentativa nenhuma.
        await expect(decisoes.aceitarPelaProposta(eu, id)).rejects.toMatchObject(codigo('MUDOU'));
        expect(await errosDePin(c.paulo)).toBe(0);
      });

      it('fechar pela proposta passa pelas mesmas conferências da tela', async () => {
        const { versao } = await dezembro(c.paulo);
        await expect(decisoes.fecharPelaProposta(eu, await proposta('fechar_conciliacao', { mes, versao }))).rejects.toMatchObject(codigo('AINDA_NAO_FECHA'));
        expect((await gravado(c.t)).fechamentos).toBe(0);
      });
    });
  });

  describe('o resumo do mês fechado à contabilidade', () => {
    const mes = '2026-11';
    const resumos = new ConciliacaoResumoService(db);
    const PARA = 'contato@escritorio.example';
    let saiu: { para: string; assunto: string; tudo: string }[] = [];
    const enviar = (responde = true) => async (para: string, assunto: string, html: string, texto?: string) => {
      if (responde) saiu.push({ para, assunto, tudo: `${html}\n${texto}` });
      return responde;
    };
    const novembro = (c: Casa) => leituras.mes(c.paulo, null, { mes });
    const fechar = async (c: Casa) => decisoes.fechar(c.paulo, mes, { versao: (await novembro(c)).versao, pin: PIN });
    const passou = (c: Casa, minutos: number) => q(`update conciliacao_fechamento set resumo_tentado_em = resumo_tentado_em - make_interval(mins => $2) where tenant_id = $1`, [c.t, minutos]);
    /** Uma empresa com novembro pronto para fechar: uma semana que bateu e uma que veio com R$ 20,00 a menos, já aceita. */
    const pronta = async (comResumo = true): Promise<Casa> => {
      const c = await novaEmpresa({ extrato: false });
      await c.extrato(c.centro, '4821');
      await c.contador('Escritório A', PARA);
      if (comResumo) await ajustes.salvar(c.paulo, { resumoContadora: true, resumoPara: PARA, pin: PIN });
      for (const [saque, de, ate, soma, valor] of [['2026-11-18', '2026-11-09', '2026-11-15', 97_300, 97_300], ['2026-11-25', '2026-11-16', '2026-11-22', 52_000, 50_000]] as const) {
        await c.semana99(c.centro, { saque, de, ate, valor, linhas: [{ refeicao: soma }] });
        await c.lancamento(c.centro, saque, valor, 'PIX RECEBIDO 99FOOD', { fonte: '99' });
      }
      const { chave, versao } = (await novembro(c)).lista.itens.find((l) => l.situacao === 'diferenca')!;
      await decisoes.aceitar(c.paulo, { mes, chave, versao, motivo: 'Motivo que fica no Regem', pin: PIN });
      return c;
    };
    beforeEach(() => {
      saiu = [];
    });

    it('desligado, fechar não deixa nada a mandar', async () => {
      const c = await pronta(false);
      expect((await novembro(c)).fechar).toEqual({ pode: true, motivos: [], resumoPara: null });
      expect((await fechar(c)).feito).toBe('Novembro de 2026 fechado com o PIN. 2 recebíveis guardados.');
      expect(await resumos.volta(c.t, enviar())).toEqual({ sairam: 0, ficaram: 0 });
      expect((await novembro(c)).fechamento!.resumo).toBeNull();
    });

    it('sai uma vez só, com os totais e sem o extrato nem o motivo; o que falha espera e tenta de novo', async () => {
      const c = await pronta();
      await noDiaDoTeste(c.t);
      const antes = await novembro(c);
      expect(antes.fechar).toEqual({ pode: true, motivos: [], resumoPara: PARA });
      doRoteiro('mês · dá para fechar com o resumo', antes);
      expect((await fechar(c)).feito).toBe(`Novembro de 2026 fechado com o PIN. 2 recebíveis guardados. O resumo vai para ${PARA}.`);
      const resumo = async () => (await novembro(c)).fechamento!.resumo;
      expect(await resumo()).toEqual({ situacao: 'na_fila', texto: `O resumo está saindo para ${PARA}.` });
      // Sem a chave do e-mail nada sai, e nenhuma tentativa se gasta.
      expect(await resumos.volta(c.t)).toEqual({ sairam: 0, ficaram: 0 });
      expect((await q(`select resumo_tentativas::int as n from conciliacao_fechamento where tenant_id = $1`, [c.t]))[0].n).toBe(0);

      expect(await resumos.volta(c.t, enviar(false))).toEqual({ sairam: 0, ficaram: 1 });
      expect(await resumo()).toMatchObject({ situacao: 'na_fila', texto: expect.stringContaining('tenta de novo sozinho') });
      expect(await resumos.volta(c.t, enviar())).toEqual({ sairam: 0, ficaram: 0 }); // ainda não deu os 5 minutos
      await passou(c, 5);
      const juntas = await Promise.all([resumos.volta(c.t, enviar()), resumos.volta(c.t, enviar())]);
      expect(juntas.map((r) => r.sairam).sort()).toEqual([0, 1]);
      await passou(c, 10_000);
      expect(await resumos.volta(c.t, enviar())).toEqual({ sairam: 0, ficaram: 0 });
      expect(saiu).toEqual([{ para: PARA, assunto: 'Rede de Teste: conciliação de novembro de 2026', tudo: expect.any(String) }]);
      expect(saiu[0].tudo).toContain('2 recebíveis: R$ 1.493,00 deviam cair e R$ 1.473,00 caíram. A diferença é de −R$ 20,00.');
      expect(saiu[0].tudo).toContain('- Diferença no repasse (1): −R$ 20,00');
      for (const fica of ['Motivo que fica no Regem', 'PIX RECEBIDO', '4821', 'Paulo']) expect(saiu[0].tudo).not.toContain(fica);
      await noDiaDoTeste(c.t);
      expect(await resumo()).toMatchObject({ situacao: 'enviado', texto: expect.stringMatching(/^O resumo foi para contato@escritorio\.example em 23\/12, às \d\d:\d\d\.$/) });
      doRoteiro('mês · fechado com o resumo', await novembro(c));

      // Reabrir e fechar de novo manda outro, que diz valer no lugar do primeiro.
      await decisoes.reabrir(c.paulo, mes, { motivo: 'Faltou uma conta', pin: PIN });
      expect(await resumos.volta(c.t, enviar())).toEqual({ sairam: 0, ficaram: 0 });
      await fechar(c);
      expect(await resumos.volta(c.t, enviar())).toEqual({ sairam: 1, ficaram: 0 });
      expect(saiu[1].tudo).toContain('O mês foi reaberto: este resumo vale no lugar do que foi em');
    });

    it('reaberto ou desligado antes de sair, não sai; com o endereço novo confirmado, vai para ele e recomeça', async () => {
      const c = await pronta();
      await fechar(c);
      for (let i = 0; i < 8; i++) {
        await passou(c, 10_000);
        await resumos.volta(c.t, enviar(false));
      }
      await passou(c, 10_000);
      expect(await resumos.volta(c.t, enviar())).toEqual({ sairam: 0, ficaram: 0 });
      expect((await novembro(c)).fechamento!.resumo).toMatchObject({ situacao: 'nao_saiu' });

      await ajustes.salvar(c.paulo, { resumoContadora: false });
      expect((await novembro(c)).fechamento!.resumo).toBeNull();
      expect(await resumos.volta(c.t, enviar())).toEqual({ sairam: 0, ficaram: 0 });
      await c.contador('Escritório B', 'novo@escritorio.example');
      await ajustes.salvar(c.paulo, { resumoContadora: true, resumoPara: 'novo@escritorio.example', pin: PIN });
      expect(await resumos.volta(c.t, enviar())).toEqual({ sairam: 1, ficaram: 0 });
      expect(saiu.map((x) => x.para)).toEqual(['novo@escritorio.example']);

      const d = await pronta();
      await fechar(d);
      await decisoes.reabrir(d.paulo, mes, { motivo: 'Fechei cedo', pin: PIN });
      expect(await resumos.volta(d.t, enviar())).toEqual({ sairam: 0, ficaram: 0 });
      expect(saiu.length).toBe(1);
    });
  });

  // O que o roteiro de tela responde no lugar do servidor (ERR-1919). Em ordem: as leituras, depois as recusas e as decisões.
  describe('as respostas do roteiro de tela', () => {
    const mes = '2026-12';
    let c: Casa;
    let k: Awaited<ReturnType<typeof cenario>>;
    let nomes: Map<string, string>;
    let diferenca: string;
    let aceito: string;
    const abrir = (chave: string) => leituras.recebivel(c.paulo, null, { mes, chave });
    const aceitar = async (chave: string, x: { versao?: string; pin?: string } = {}) =>
      decisoes.aceitar(c.paulo, { mes, chave, versao: x.versao ?? (await versaoDe(c.paulo, chave)), motivo: 'Conferi com a loja', pin: x.pin ?? PIN });

    beforeAll(async () => {
      c = await novaEmpresa();
      k = await cenario(c);
      await q(`insert into repasse_99_leitura (integracao_id, tenant_id, unidade_id, lido_em) select id, tenant_id, unidade_id, '2026-12-23 06:00-03' from integracao where tenant_id = $1`, [c.t]);
      // O que o cenário não tem: a semana que caiu a menos e ninguém explicou, a que ainda vai cair, o Pix devolvido e a perda aceita.
      await c.pedido(c.centro, '99food', '2026-11-25', 47, { externo: '99-estornado', numero: '4410' });
      diferenca = `99:${await c.semana99(c.centro, { saque: '2026-12-02', de: '2026-11-23', ate: '2026-11-29', valor: 83_412, linhas: [{ refeicao: 100_000, comissao: -10_900 }, { refeicao: -4_700, comissao: 512, tipo: 2, pedido: '99-estornado' }] })}`;
      await c.lancamento(c.centro, '2026-12-02', 83_412, 'PIX RECEBIDO 99FOOD', { fonte: '99' });
      const caminho = `99:${await c.semana99(c.norte, { saque: '2026-12-23', de: '2026-12-14', ate: '2026-12-20', valor: 98_100, linhas: [{ refeicao: 110_000, comissao: -11_900 }] })}`;
      const pix1204 = await c.pedido(c.norte, 'cardapio', '2026-12-08', 62, { numero: '1204', pix: true, entregue: '2026-12-08' });
      await decisoes.marcarGolpe(c.paulo, { pedidoId: k.pix1187, lancamentoId: await c.lancamento(c.centro, '2026-12-19', -8_650, 'PIX DEVOLVIDO') });
      await decisoes.marcarGolpe(c.paulo, { pedidoId: pix1204, devolvidoEm: '2026-12-14' });
      await c.lancamento(c.centro, '2026-12-18', -4_000, 'PIX DEVOLVIDO');
      aceito = `golpe:${pix1204}`;
      await aceitar(aceito);
      await noDiaDoTeste(c.t);
      nomes = new Map([
        [k.ifood, 'retido'], [`golpe:${k.pix1187}`, 'golpe'], [k.n99b, 'não caiu'], [diferenca, 'diferença'], [k.credito, 'acima'], [k.vale, 'prazo'], [k.fora, 'sem venda'], [k.ifoodSemDado, 'falta o dado'],
        [k.maqNorte, 'falta o relatório'], [caminho, 'a caminho'], [aceito, 'aceito'], [k.n99a, 'bateu'], [k.dep, 'dinheiro'],
      ]);
    });

    it('dezembro com as dez situações, cada recebível aberto, os meses, o Pix, as taxas e os ajustes', async () => {
      doRoteiro('hoje', '2026-12-23');
      const m = await dezembro(c.paulo);
      expect(new Set(m.lista.itens.map((l) => l.situacao)).size).toBe(10);
      expect(m.lista.itens.length).toBe(17);
      doRoteiro('mês', m);
      doRoteiro('mês · Loja Norte', await dezembro(c.paulo, { loja: c.norte }));
      doRoteiro('mês · busca', await dezembro(c.paulo, { busca: 'norte' }));
      doRoteiro('mês · situação e canal', await dezembro(c.paulo, { situacao: 'faltadado', canal: 'maq' }));
      for (const l of m.lista.itens) doRoteiro(`recebível · ${nomes.get(l.chave) ?? `${l.situacaoRotulo} ${l.nome} ${l.loja}`}`, await abrir(l.chave));
      doRoteiro('meses', await leituras.meses(c.paulo));
      doRoteiro('pix', await leituras.pix(c.paulo, null, { busca: '1190' }));
      doRoteiro('pix · marcado', await leituras.pix(c.paulo, null, { busca: '1187' }));
      doRoteiro('pix · nenhum', await leituras.pix(c.paulo, null, { busca: '9999' }));

      doRoteiro('taxas', await taxas.doMes(c.paulo, null, { mes }));
      doRoteiro('taxas · Loja Norte', await taxas.doMes(c.paulo, null, { mes, loja: c.norte }));
      doRoteiro('taxas · novembro', await taxas.doMes(c.paulo, null, { mes: '2026-11' }));
      doRoteiro('taxas · gerente', await taxas.doMes(await c.pessoa('Gisele', 'gerente', true, { ver_financeiro: true }), c.centro, { mes }));
      doRoteiro('taxas · gerente sem valores', await taxas.doMes(await c.pessoa('Gerson', 'gerente', true), c.centro, { mes }));

      doRoteiro('ajustes · sem contador', await ajustes.ler(c.paulo));
      await c.contador('Escritório Modelo', 'contato@escritorio-modelo.example');
      doRoteiro('ajustes', await ajustes.ler(c.paulo));
    });

    it('a empresa que está começando e a que tem a conta sem o extrato do mês', async () => {
      const nova = await novaEmpresa({ extrato: false });
      doRoteiro('taxas · nenhuma', await taxas.doMes(nova.paulo, null, { mes }));
      await nova.venda(nova.centro, '2026-12-05', 800, 'credito');
      doRoteiro('mês · primeira vez', await dezembro(nova.paulo));
      doRoteiro('meses · primeira vez', await leituras.meses(nova.paulo));

      const parada = await novaEmpresa({ extrato: false });
      await parada.extrato(parada.centro, '4821', '2026-10-26', '2026-11-30');
      await parada.semana99(parada.centro, { saque: '2026-12-09', de: '2026-11-30', ate: '2026-12-06', valor: 90_000, linhas: [{ refeicao: 101_000, comissao: -11_000 }] });
      await parada.venda(parada.centro, '2026-12-05', 800, 'credito');
      await noDiaDoTeste(parada.t);
      doRoteiro('mês · sem extrato', await dezembro(parada.paulo));
      doRoteiro('meses · sem extrato', await leituras.meses(parada.paulo));
    });

    it('as recusas e as decisões', async () => {
      doRoteiro('recusa · PIN errado', await recusado(aceitar(diferenca, { pin: PIN_ERRADO })));
      doRoteiro('recusa · mudou', await recusado(aceitar(diferenca, { versao: '0'.repeat(16) })));
      const naoCaiu = await abrir(k.n99b);
      const casar = (motivo?: string) => decisoes.casar(c.paulo, { mes, chave: k.n99b, versao: naoCaiu.linha.versao, lancamentoId: naoCaiu.creditos[0].id, motivo, pin: PIN });
      doRoteiro('recusa · motivo obrigatório', await recusado(casar()));
      doRoteiro('recusa · pedido de Pix já marcado', await recusado(decisoes.marcarGolpe(c.paulo, { pedidoId: k.pix1187, devolvidoEm: '2026-12-19' })));

      doRoteiro('aceitar', await aceitar(diferenca));
      doRoteiro('reconhecer', await decisoes.reconhecer(c.paulo, { mes, chave: k.ifood, versao: await versaoDe(c.paulo, k.ifood), pin: PIN }));
      doRoteiro('casar', await casar('O banco juntou dois créditos'));
      doRoteiro('desfazer', await decisoes.desfazer(c.paulo, { mes, chave: aceito, tipo: 'ajuste', id: (await abrir(aceito)).desfazer[0].id, motivo: 'Vou contestar', pin: PIN }));
      doRoteiro('anotar', await decisoes.anotar(c.paulo, { mes, chave: k.vale, tipo: 'perguntei' }));
      const [{ id: pedidoId }] = (await leituras.pix(c.paulo, null, { busca: '1190' })).pedidos;
      const marcado = await decisoes.marcarGolpe(c.paulo, { pedidoId, devolvidoEm: '2026-12-18' });
      doRoteiro('marcar golpe', marcado);
      doRoteiro('desmarcar golpe', await decisoes.desmarcarGolpe(c.paulo, { mes, chave: marcado.chave! }));
      await noDiaDoTeste(c.t);
      for (const [nome, chave] of [['diferença aceita', diferenca], ['retido reconhecido', k.ifood], ['casado à mão', k.n99b], ['ajuste desfeito', aceito]]) doRoteiro(`recebível · ${nome}`, await abrir(chave));

      doRoteiro('salvar ajustes', await ajustes.salvar(c.paulo, { diasDeEspera: 7 }));
      doRoteiro('salvar ajustes · com o PIN', await ajustes.salvar(c.paulo, { diasDeEspera: 5, resumoContadora: true, resumoPara: 'contato@escritorio-modelo.example', pin: PIN }));
      await c.contador('Escritório Modelo', 'novo@escritorio-modelo.example');
      doRoteiro('ajustes · o endereço mudou', await ajustes.ler(c.paulo));
      doRoteiro('salvar ajustes · o endereço novo', await ajustes.salvar(c.paulo, { resumoContadora: true, resumoPara: 'novo@escritorio-modelo.example', pin: PIN }));
      const { formas } = await taxas.doMes(c.paulo, null, { mes });
      const { versao } = formas.find((f) => f.forma === 'debito')!.porLoja.find((l) => l.unidadeId === c.centro)!;
      doRoteiro('salvar taxa', await taxas.salvar(c.paulo, { unidadeId: c.centro, forma: 'debito', quemCobra: 'Maquininha A', taxaCentesimos: '110', prazoDias: '1', valeDesde: '2026-12-01', versao, pin: PIN }));
    });
  });

  // Em ordem, como o mês fechado: cada teste parte do combinado que o anterior deixou.
  describe('o combinado de cada forma', () => {
    let c: Casa;
    let outra: Casa;
    const doMes = () => taxas.doMes(c.paulo, null, { mes: '2026-12' });
    const versaoDaForma = async (forma: string, loja = c.centro) => (await doMes()).formas.find((f) => f.forma === forma)!.porLoja.find((l) => l.unidadeId === loja)!.versao;
    const credito = async (): Promise<any> => (await doMes()).itens.find((t: any) => t.forma === 'credito' && t.unidadeId === c.centro);
    const pedido = async (x: Record<string, unknown> = {}): Promise<any> => ({
      unidadeId: c.centro, forma: 'credito', quemCobra: 'Maquininha A', taxaCentesimos: '249', prazoDias: '30', valeDesde: '2026-12-01', versao: await versaoDaForma('credito'), pin: PIN, ...x,
    });
    const dePe = () =>
      q(`select taxa_centesimos as taxa, prazo_dias as prazo, vale_desde::text as desde, contrato_nome as contrato from taxa_combinada where tenant_id = $1 and substituida_em is null order by vale_desde`, [c.t]);
    const contratoEnviado = { buffer: PDF, originalname: 'contrato da maquininha.pdf' } as any;

    beforeAll(async () => {
      c = await novaEmpresa({ extrato: false });
      outra = await novaEmpresa({ extrato: false });
    });

    it('a forma que ainda não aparece na lista também pode ganhar o combinado, com o contrato em PDF', async () => {
      const antes = await doMes();
      expect(antes.itens).toEqual([]);
      expect(antes.formas.map((f) => f.porLoja.map((l) => l.unidadeId).sort())).toEqual(antes.formas.map(() => [c.centro, c.norte].sort()));

      expect(await taxas.salvar(c.paulo, await pedido(), contratoEnviado)).toEqual({ unidadeId: c.centro, forma: 'credito', feito: 'Combinado salvo com o PIN.' });
      const t = await credito();
      expect(t).toMatchObject({ combinado: { centesimos: 249, desde: '2026-12-01' }, proximo: null });
      expect(await taxas.contrato(c.paulo, t.combinado.contratoId)).toEqual({ nome: 'contrato da maquininha.pdf', bytes: PDF });
      // O contrato é só do presidente desta empresa; e o PDF não vai para a auditoria, só o que o identifica.
      await expect(taxas.contrato(outra.paulo, t.combinado.contratoId)).rejects.toMatchObject(codigo('CONTRATO_NAO_ENCONTRADO'));
      await expect(taxas.contrato(await c.pessoa('Gil', 'gerente', true, { ver_financeiro: true }), t.combinado.contratoId)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      expect(auditou(c.t, 'conciliacao_taxa').map((a) => a.detalhe)).toEqual([
        {
          forma: 'credito', de: null, para: { taxaCentesimos: 249, prazoDias: 30, quemCobra: 'Maquininha A', valeDesde: '2026-12-01' }, loja: 'Loja Centro',
          contrato: { nome: 'contrato da maquininha.pdf', bytes: PDF.length, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) },
        },
      ]);
    });

    it('o que está errado é recusado antes do PIN; o PIN errado conta a tentativa; nenhum dos dois grava', async () => {
      const antes = await dePe();
      for (const [x, code] of [
        [{ versao: '0'.repeat(16) }, 'MUDOU'], [{ valeDesde: '2026-02-30' }, 'DIA_INVALIDO'], [{ valeDesde: '2019-12-31' }, 'DIA_FORA'], [{ valeDesde: '2028-01-01' }, 'DIA_FORA'], [{ unidadeId: outra.centro }, 'LOJA_NAO_ENCONTRADA'],
      ] as [Record<string, unknown>, string][])
        await expect(taxas.salvar(c.paulo, await pedido({ taxaCentesimos: '100', ...x }))).rejects.toMatchObject(codigo(code));
      await expect(taxas.salvar(c.paulo, await pedido({ taxaCentesimos: '100' }), { buffer: Buffer.from('GIF89a'), originalname: 'contrato.pdf' } as any)).rejects.toMatchObject(codigo('CONTRATO_NAO_E_PDF'));
      expect(await errosDePin(c.paulo)).toBe(0);
      await expect(taxas.salvar(c.paulo, await pedido({ taxaCentesimos: '100', pin: PIN_ERRADO }))).rejects.toMatchObject(codigo('PIN_ERRADO'));
      expect([await errosDePin(c.paulo), await dePe()]).toEqual([1, antes]);
    });

    it('corrigir no mesmo dia troca a taxa e mantém o contrato; a de amanhã em diante não mexe no que vale hoje', async () => {
      await taxas.salvar(c.paulo, await pedido({ taxaCentesimos: '239' }));
      const t = await credito();
      expect(await dePe()).toEqual([{ taxa: 239, prazo: 30, desde: '2026-12-01', contrato: 'contrato da maquininha.pdf' }]);
      expect((await taxas.contrato(c.paulo, t.combinado.contratoId)).bytes).toEqual(PDF);

      const r = await taxas.salvar(c.paulo, await pedido({ taxaCentesimos: '219', prazoDias: '1', valeDesde: '2027-01-10' }));
      expect(r.feito).toBe('Combinado salvo com o PIN. Vale a partir de 10/01.');
      expect(await credito()).toMatchObject({ combinado: { centesimos: 239, desde: '2026-12-01' }, proximo: { taxa: '2,19%', desde: '2027-01-10' } });
      expect((await dePe()).map((x) => [x.taxa, x.desde, x.contrato])).toEqual([[239, '2026-12-01', 'contrato da maquininha.pdf'], [219, '2027-01-10', null]]);
    });

    it('dois "Salvar" da mesma forma ao mesmo tempo: entra um, e o outro precisa conferir de novo', async () => {
      const antes = (await dePe()).length;
      const pedidos = [await pedido({ taxaCentesimos: '201', valeDesde: '2026-12-10' }), await pedido({ taxaCentesimos: '202', valeDesde: '2026-12-10' })];
      const r = await cruzar(
        (x) => x.query('select pg_advisory_xact_lock(hashtext($1), hashtext($2))', [`taxa-combinada:${c.t}`, `${c.centro}:credito`]),
        pedidos.map((p) => () => taxas.salvar(c.paulo, p)),
      );
      expect(r.map(recusou).sort()).toEqual(['MUDOU', 'passou']);
      expect((await dePe()).length).toBe(antes + 1);
    });
  });

  it('os ajustes: de fábrica até alguém mudar, só o que veio é gravado, e só o resumo à contabilidade pede o PIN', async () => {
    const [c, outra] = [await novaEmpresa(), await novaEmpresa({ extrato: false })];
    const paula = await c.pessoa('Paula', 'presidente', true);
    const guardado = async () => (await q(`select dias_de_espera as dias, resumo_contadora as resumo, resumo_ligado_por::text as por, resumo_ligado_em is not null as em from conciliacao_config where tenant_id = $1`, [c.t]))[0] ?? null;
    const onde = { texto: 'Pessoas › Gerenciamento de ponto › Desligamento de colaborador', rota: '/pessoas' };
    expect(await ajustes.ler(c.paulo)).toEqual({ ajustes: AJUSTES_DE_FABRICA, deFabrica: AJUSTES_DE_FABRICA, contador: { nome: null, email: null, onde, resumoVaiPara: null } });
    await expect(ajustes.salvar(c.paulo, {})).rejects.toMatchObject(codigo('NADA_A_SALVAR'));
    await expect(ajustes.salvar(await c.pessoa('Gil', 'gerente', true), { diasDeEspera: 7 })).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    // Igual ao que já vale: nada a gravar nem a auditar.
    expect((await ajustes.salvar(c.paulo, { diasDeEspera: 5 })).feito).toBe('Salvo.');
    expect([await guardado(), auditou(c.t, 'conciliacao_ajustes')]).toEqual([null, []]);

    // A espera muda a conta na hora: o repasse previsto para 16/12 "não caiu" com 5 dias, e ainda está "a caminho" com 7.
    const chave = `99:${await c.semana99(c.centro, { saque: '2026-12-16', de: '2026-12-07', ate: '2026-12-13', valor: 50_000, linhas: [{ refeicao: 50_000 }] })}`;
    expect((await linha(c.paulo, chave)).situacao).toBe('naocaiu');
    expect((await ajustes.salvar(c.paulo, { diasDeEspera: 7 })).ajustes).toEqual({ ...AJUSTES_DE_FABRICA, diasDeEspera: 7 });
    expect((await linha(c.paulo, chave)).situacao).toBe('caminho');
    // Outra pessoa muda outro ajuste: o de antes fica (V16).
    expect((await ajustes.salvar(paula, { avisarTaxa: false, lembrarFecharDia: null })).ajustes).toEqual({ ...AJUSTES_DE_FABRICA, diasDeEspera: 7, avisarTaxa: false, lembrarFecharDia: null });

    // O resumo só se liga com um e-mail no cadastro, o mesmo que a tela mostrou, e com o PIN.
    const ligar = (x: Record<string, unknown> = {}) => ajustes.salvar(c.paulo, { resumoContadora: true, resumoPara: 'contato@escritorio.example', pin: PIN, ...x });
    await expect(ligar()).rejects.toMatchObject(codigo('SEM_EMAIL_DO_CONTADOR'));
    await c.contador('Escritório A', 'sem endereço');
    await expect(ligar()).rejects.toMatchObject(codigo('SEM_EMAIL_DO_CONTADOR'));
    await c.contador('Escritório B', 'contato@escritorio.example');
    await expect(ligar({ resumoPara: 'outro@escritorio.example' })).rejects.toMatchObject(codigo('MUDOU'));
    await expect(ligar({ pin: undefined })).rejects.toMatchObject(codigo('PIN_NECESSARIO'));
    expect(await errosDePin(c.paulo)).toBe(0);
    await expect(ligar({ pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));
    expect(await guardado()).toEqual({ dias: 7, resumo: false, por: null, em: false });
    expect((await ligar()).feito).toBe('Salvo com o PIN.');
    expect(await guardado()).toEqual({ dias: 7, resumo: true, por: c.paulo.colaboradorId, em: true });
    expect((await ajustes.ler(outra.paulo)).ajustes).toEqual(AJUSTES_DE_FABRICA);

    // O cadastro muda pelas mãos da gerência: o resumo continua indo só a quem o presidente confirmou.
    await c.contador('Escritório C', 'troquei@escritorio.example');
    const noDeAntes = { nome: 'Escritório C', email: 'troquei@escritorio.example', onde, resumoVaiPara: 'contato@escritorio.example' };
    expect((await ajustes.ler(c.paulo)).contador).toEqual(noDeAntes);
    // Confirmar o endereço novo é a mesma confirmação de ligar: o do cadastro de agora, e com o PIN. Sem isso, nada muda.
    const trocar = (x: Record<string, unknown> = {}) => ajustes.salvar(paula, { resumoContadora: true, resumoPara: 'troquei@escritorio.example', pin: PIN, ...x });
    await expect(trocar({ resumoPara: 'velho@escritorio.example' })).rejects.toMatchObject(codigo('MUDOU'));
    await expect(trocar({ pin: undefined })).rejects.toMatchObject(codigo('PIN_NECESSARIO'));
    await expect(trocar({ pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));
    await expect(trocar({ resumoContadora: undefined })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
    expect((await ajustes.ler(c.paulo)).contador).toEqual(noDeAntes);
    // O endereço que já vale não pede PIN, nem com outro ajuste junto; o resumo ligado sem endereço também não mexe nele.
    expect(await ajustes.salvar(paula, { resumoContadora: true, resumoPara: 'contato@escritorio.example', avisarGolpe: false })).toMatchObject({ feito: 'Salvo.', contador: noDeAntes });
    expect((await ajustes.salvar(paula, { resumoContadora: true })).feito).toBe('Salvo.');
    expect(await trocar()).toMatchObject({ feito: 'Salvo com o PIN.', contador: { resumoVaiPara: 'troquei@escritorio.example' } });
    expect(await guardado()).toEqual({ dias: 7, resumo: true, por: paula.colaboradorId, em: true });
    // Cadastro sem e-mail que sirva: fica no endereço confirmado, e não há o que confirmar.
    await c.contador('Escritório D', 'sem endereço');
    expect((await ajustes.ler(c.paulo)).contador).toMatchObject({ email: null, resumoVaiPara: 'troquei@escritorio.example' });
    await expect(trocar({ resumoPara: 'contato@escritorio.example' })).rejects.toMatchObject(codigo('SEM_EMAIL_DO_CONTADOR'));

    expect(await ajustes.salvar(paula, { resumoContadora: false })).toMatchObject({ feito: 'Salvo.', ajustes: { resumoContadora: false }, contador: { resumoVaiPara: null } });
    expect(auditou(c.t, 'conciliacao_ajustes').map((a) => a.detalhe)).toEqual([
      { mudou: { diasDeEspera: { de: 5, para: 7 } } },
      { mudou: { avisarTaxa: { de: true, para: false }, lembrarFecharDia: { de: 5, para: null } } },
      { mudou: { resumoContadora: { de: false, para: true } }, resumoPara: { de: null, para: 'contato@escritorio.example' } },
      { mudou: { avisarGolpe: { de: true, para: false } } },
      { mudou: {}, resumoPara: { de: 'contato@escritorio.example', para: 'troquei@escritorio.example' } },
      { mudou: { resumoContadora: { de: true, para: false } } },
    ]);
  });

  it('confirmar o endereço novo enquanto outra pessoa desliga o resumo: o "ligado" vai junto do endereço, e não fica um sem o outro', async () => {
    const c = await novaEmpresa({ extrato: false });
    await c.contador('Escritório A', 'contato@escritorio.example');
    await ajustes.salvar(c.paulo, { resumoContadora: true, resumoPara: 'contato@escritorio.example', pin: PIN });
    await c.contador('Escritório B', 'novo@escritorio.example');
    const [r] = await cruzar(
      (x) => x.query('update conciliacao_config set resumo_contadora = false where tenant_id = $1', [c.t]),
      [() => ajustes.salvar(c.paulo, { resumoContadora: true, resumoPara: 'novo@escritorio.example', pin: PIN })],
    );
    expect(r).toMatchObject({ status: 'fulfilled', value: { feito: 'Salvo com o PIN.', ajustes: { resumoContadora: true }, contador: { resumoVaiPara: 'novo@escritorio.example' } } });
  });
});
