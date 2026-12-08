import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CashbackService } from '../cashback/cashback.service';
import { EstoqueService } from '../estoque/estoque.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { lerConsultaDasRetiradas, pedePagina } from '../vendas/consulta-das-retiradas';
import { VendasController } from '../vendas/vendas.controller';
import { VendasService } from '../vendas/vendas.service';
import { RelatoriosService } from './relatorios.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE RELATÓRIOS, RODADA 1, FRENTE D (07/12/2026) — período e tempo, contra o Postgres (TEST_PG_URL):
//  · REL-R1-06: o fim do período é EXCLUSIVO em todos os leitores das 11 abas, em Turnos e em Cancelamentos de itens — a venda de
//    R$ 30 das 23:59:59,500 conta no dia (com a data pura e com os carimbos da tela, faixa 00:00–23:59); a da meia-noite seguinte
//    não. Antes o fim era o carimbo cru (`23:59:59`) com `between`: a de R$ 30 sumia;
//  · D2: a faixa de horário vale nas PONTAS — a noite de 05/12 18:00 a 06/12 02:00 é UM período, com o minuto 02:00 inteiro; e
//    Fidelidades e Cashbacks aceitam o carimbo com hora, com o mesmo fim exclusivo;
//  · REL-R1-10: a cobertura do estoque divide a saída pelas DATAS CIVIS do período — 30 kg de saldo e 30 kg de saída no dia dão
//    1 dia de cobertura (antes, com os carimbos da tela, 2);
//  · REL-R1-19: Cancelamentos de itens em páginas — a busca, a situação e quem retirou no servidor, antes do teto; o total; o
//    cursor que não repete nem pula com instantes iguais.
// A sessão do banco em três fusos: a resposta tem de ser a mesma na nuvem (UTC), no servidor da loja e em qualquer outro.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo']) : describe.skip.each(['UTC']);
if (!URL_PG) console.warn('relatorios-periodo-da-tela.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

// Sábado, 05/12/2026, no relógio de Brasília.
const DIA = '2026-12-05';
const SEGUINTE = '2026-12-06';
const br = (relogio: string) => `${relogio}-03`;
/** Os dois jeitos de a tela pedir o dia 05: a data pura e os carimbos da faixa 00:00–23:59. */
const PEDIDOS_DO_DIA: [string, string, string][] = [
  ['a data pura', DIA, DIA],
  ['os carimbos da faixa 00:00–23:59', `${DIA} 00:00:00`, `${DIA} 23:59:59`],
];
/** A noite que passa da meia-noite (D2): a faixa nas pontas, como a tela manda. */
const NOITE: [string, string] = [`${DIA} 18:00:00`, `${SEGUINTE} 02:00:59`];

descrever('período da tela com o fim exclusivo (sessão do banco em %s)', (fusoDaSessao) => {
  const pool = new Pool({ connectionString: URL_PG, options: `-c timezone=${fusoDaSessao}` });
  const db = drizzle(pool, { schema }) as any;
  const relatorios = new RelatoriosService(db, { custoEfetivoMapa: async () => ({}) } as any);
  const vendas = new (VendasService as any)(db) as VendasService;
  const fidelidade = new FidelidadeService(db);
  const cashback = new CashbackService(db);
  const estoque = new EstoqueService(db, new AuditoriaService(db));
  const empresas: string[] = [];
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  let t: string, A: string, B: string, sessao: string, plano: string;

  async function empresa(nome: string) {
    const [{ id }] = await q(`insert into empresa (nome) values ($1) returning id`, [`${nome} (${fusoDaSessao})`]);
    empresas.push(id);
    return id as string;
  }
  const loja = async (tenant: string, nome: string) => (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [tenant, nome]))[0].id as string;
  async function venda(unidade: string, quando: string, total: number, item: string) {
    const [{ id }] = await q(
      `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em)
       values ($1, $2, 'fechada', $3, 'dinheiro', $4::timestamptz - interval '10 minutes', $4::timestamptz) returning id`,
      [t, unidade, total, br(quando)],
    );
    await q(`insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario) values ($1, $2, $3, 1, $4)`, [t, id, item, total]);
    return id as string;
  }
  const retirada = (comandaId: string, quando: string, descricao: string) =>
    q(
      `insert into audit_log (tenant_id, tipo, acao, entidade_tipo, detalhe, created_at) values ($1, 'venda', 'removeu_item_comanda', 'comanda_item', $2::jsonb, $3::timestamptz)`,
      [t, JSON.stringify({ descricao, comandaId, justificativa: 'teste' }), br(quando)],
    );
  const resgateFidelidade = (quando: string) =>
    q(`insert into fidelidade_resgate (tenant_id, plano_id, telefone, status, resgatado_em) values ($1, $2, '21955550006', 'resgatado', $3::timestamptz) returning id`, [t, plano, br(quando)]).then(
      (r) => r[0].id as string,
    );
  const resgateCashback = (quando: string) =>
    q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, criado_em) values ($1, '21966660006', 'valor', -5, 'resgate', $2::timestamptz) returning id`, [t, br(quando)]).then(
      (r) => r[0].id as string,
    );
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    t = await empresa('Relatórios: período da tela — teste');
    A = await loja(t, 'Loja A do período');
    B = await loja(t, 'Loja B do período (delivery)');

    // ── loja A: as vendas nas pontas do dia 05 e da noite ──
    await venda(A, `${DIA} 00:00:00`, 5, 'Da meia-noite do dia de teste'); // o início é INCLUSIVO
    await venda(A, `${DIA} 17:59:59.900`, 1, 'Antes da noite de teste');
    const c30 = await venda(A, `${DIA} 23:59:59.500`, 30, 'Venda das 23:59:59,5 de teste');
    const c20 = await venda(A, `${SEGUINTE} 00:00:00`, 20, 'Da meia-noite seguinte de teste');
    await venda(A, `${SEGUINTE} 02:00:30`, 3, 'Do minuto 02:00 de teste'); // dentro da noite: o minuto final entra inteiro
    await venda(A, `${SEGUINTE} 02:01:00`, 4, 'Depois da noite de teste');
    // Cancelada, sangria e turno às 23:59:59,5.
    await q(
      `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, created_at, cancelada_em)
       values ($1, $2, 'cancelada', 15, 'dinheiro', $3::timestamptz - interval '1 hour', $3::timestamptz - interval '1 hour', $3::timestamptz)`,
      [t, A, br(`${DIA} 23:59:59.500`)],
    );
    sessao = (
      await q(
        `insert into caixa_sessao (tenant_id, unidade_id, status, origem, valor_abertura, aberta_em, fechada_em) values ($1, $2, 'fechada', 'pdv', 0, $3::timestamptz, $3::timestamptz + interval '2 hours') returning id`,
        [t, A, br(`${DIA} 23:59:59.500`)],
      )
    )[0].id;
    await q(
      `insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, categoria, forma, data, sessao_id, created_at) values ($1, $2, 'saida', 50, 'sangria', 'dinheiro', $3, $4, $5::timestamptz)`,
      [t, A, DIA, sessao, br(`${DIA} 23:59:59.500`)],
    );
    await retirada(c30, `${DIA} 23:59:59.500`, '1× Suco das 23:59:59,5 de teste');
    await retirada(c20, `${SEGUINTE} 00:00:00`, '1× Suco da meia-noite de teste');

    // ── produção às 23:59:59,5 ──
    const [{ id: ficha }] = await q(`insert into ficha_tecnica (tenant_id, nome) values ($1, 'Molho do período de teste') returning id`, [t]);
    await q(
      `insert into audit_log (tenant_id, unidade_id, tipo, acao, entidade_tipo, entidade_id, detalhe, created_at)
       values ($1, $2, 'estoque', 'produziu_ficha', 'ficha_tecnica', $3, $4::jsonb, $5::timestamptz)`,
      [t, A, ficha, JSON.stringify({ refId: ficha, quantidade: 4, custoTotal: 8 }), br(`${DIA} 23:59:59.500`)],
    );

    // ── loja B: o pedido do delivery às 23:59:59,5 ──
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, status, tipo, total, valor_bruto, taxa_entrega, taxa_entrega_dono, endereco_bairro, criado_em, confirmado_em)
       values ($1, $2, 'ifood', 'confirmado', 'entrega', 30, 30, 6, 'marketplace', 'Bairro do período de teste', $3::timestamptz, $3::timestamptz)`,
      [t, B, br(`${DIA} 23:59:59.500`)],
    );

    // ── Fidelidades e Cashbacks: as mesmas pontas ──
    plano = (await q(`insert into fidelidade_plano (tenant_id, nome, pontos_meta, recompensa_tipo, recompensa_valor) values ($1, 'Cartão do período', 10, 'valor_fixo', 5) returning id`, [t]))[0].id;
    for (const [chave, quando] of [
      ['antes', `${DIA} 17:59:59.900`],
      ['fim', `${DIA} 23:59:59.500`],
      ['meia', `${SEGUINTE} 00:00:00`],
      ['minuto', `${SEGUINTE} 02:00:30`],
      ['depois', `${SEGUINTE} 02:01:00`],
    ]) {
      ids[`fid-${chave}`] = await resgateFidelidade(quando);
      ids[`cb-${chave}`] = await resgateCashback(quando);
    }
  });

  afterAll(async () => {
    for (const id of empresas) {
      for (const tabela of [
        'movimento_estoque', 'lancamento_caixa', 'caixa_sessao', 'pedido_externo', 'comanda_item', 'comanda', 'item_estoque',
        'fidelidade_resgate', 'fidelidade_plano', 'cashback_movimento',
      ])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]).catch(() => undefined);
      // A `audit_log` é append-only (mig 023): as retiradas e a produção ficam, e com elas a empresa de teste.
      await q(`delete from colaborador where tenant_id = $1`, [id]).catch(() => undefined);
      await q(`delete from ficha_tecnica where tenant_id = $1`, [id]).catch(() => undefined);
      await q(`delete from unidade where tenant_id = $1`, [id]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [id]).catch(() => undefined);
    }
    await pool.end();
  });

  it('a sessão do banco está no fuso pedido', async () => {
    expect((await q(`show timezone`))[0].TimeZone).toBe(fusoDaSessao);
  });

  describe.each(PEDIDOS_DO_DIA)('REL-R1-06: o dia 05 pedido com %s', (_nome, ini, fim) => {
    it('vendas, venda oficial, balcão e faturamento: a de R$ 30 das 23:59:59,5 entra; a da meia-noite seguinte não', async () => {
      const v: any = await relatorios.vendas(t, ini, fim, true, A);
      expect(v.resumo).toMatchObject({ vendas: 3, faturado: 36, canceladas: 1 }); // 5 + 1 + 30
      expect(v.porDia).toEqual([{ dia: DIA, qtd: 3, total: 36 }]);
      const oficial: any = await relatorios.vendasOficiais(t, ini, fim, true, A);
      expect(oficial.resumo).toMatchObject({ vendas: 3, faturado: 36 });
      expect(((await relatorios.detalheCanal(t, 'balcao', ini, fim, true, A)) as any).resumo).toMatchObject({ vendas: 3, faturado: 36 });
      expect(((await relatorios.faturamentoPeriodo(t, ini, fim, A)) as any).porMes).toEqual([{ ym: '2026-12', total: 36, gorjeta: 0, vendas: 3 }]);
      expect((await relatorios.linhasDaVendaOficial(t, ini, fim, A)).reduce((s, l) => s + Number(l.qtd), 0)).toBe(3);
    });

    it('produtos, ranking e atendentes: a venda das 23:59:59,5 está; a da meia-noite seguinte não', async () => {
      const nomes = (r: any) => r.itens.map((p: any) => p.descricao).sort();
      const esperado = ['Antes da noite de teste', 'Da meia-noite do dia de teste', 'Venda das 23:59:59,5 de teste'];
      expect(nomes(await relatorios.produtos(t, ini, fim, true, A))).toEqual(esperado);
      expect(nomes(await relatorios.rankingProdutos(t, ini, fim, true, A))).toEqual(esperado);
      const a: any = await relatorios.atendentes(t, ini, fim, true, A);
      expect(a.atendentes.reduce((s: number, x: any) => s + x.vendas, 0)).toBe(3);
    });

    it('operações de caixa e turnos: o cancelamento, a sangria e o turno das 23:59:59,5 são do dia', async () => {
      const op: any = await relatorios.operacoesCaixa(t, ini, fim, true, A);
      expect(op.cancelamentosTotal.qtd).toBe(1);
      expect(op.movimentosTotal.sangrias).toBe(50);
      expect(((await relatorios.turnos(t, ini, fim, true, A)) as any).turnos.map((x: any) => x.id)).toEqual([sessao]);
    });

    it('conferência, faturamento do delivery e produção: o das 23:59:59,5 é do dia', async () => {
      expect(((await relatorios.conferenciaValores(t, ini, fim, true, B)) as any).cobertura.pedidos).toBe(1);
      const fd: any = await relatorios.faturamentoDelivery(t, ini, fim, B);
      expect(fd.pedidos).toBe(1);
      expect(fd.porDia.map((d: any) => d.dia)).toEqual([DIA]);
      expect(((await relatorios.producao(t, ini, fim, 'dia', true, A)) as any).resumo.qtd).toBe(4);
    });

    it('Fidelidades e Cashbacks (D2): o resgate das 23:59:59,5 está; o da meia-noite seguinte não', async () => {
      const fid = (await fidelidade.relatorioPeriodo(t, ini, fim)).map((r) => r.id).sort();
      expect(fid).toEqual([ids['fid-antes'], ids['fid-fim']].sort());
      const cb = (await cashback.relatorioResgates(t, ini, fim)).map((r) => r.id).sort();
      expect(cb).toEqual([ids['cb-antes'], ids['cb-fim']].sort());
    });

    it('Cancelamentos de itens: a retirada das 23:59:59,5 aparece (na lista de sempre e na lista em páginas); a da meia-noite não', async () => {
      expect((await vendas.remocoesItens(t, ini, fim, A)).map((r: any) => r.descricao)).toEqual(['1× Suco das 23:59:59,5 de teste']);
      const p: any = await vendas.remocoesItensPagina(t, ini, fim, lerConsultaDasRetiradas({ limite: '10' }), A);
      expect(p.itens.map((r: any) => r.descricao)).toEqual(['1× Suco das 23:59:59,5 de teste']);
      expect(p.total).toBe(1);
    });
  });

  it('REL-R1-06: o dia 06 (data pura) começa na meia-noite — a venda das 00:00:00 é dele, a das 23:59:59,5 de ontem não', async () => {
    const v: any = await relatorios.vendas(t, SEGUINTE, SEGUINTE, true, A);
    expect(v.resumo).toMatchObject({ vendas: 3, faturado: 27 }); // 20 + 3 + 4
    expect((await vendas.remocoesItens(t, SEGUINTE, SEGUINTE, null)).map((r: any) => r.descricao)).toEqual(['1× Suco da meia-noite de teste']);
  });

  it('D2: a noite de 05/12 18:00 a 06/12 02:00 é um período só — com o minuto 02:00 inteiro, sem o das 17:59:59,9 nem o das 02:01', async () => {
    const [ini, fim] = NOITE;
    const v: any = await relatorios.vendas(t, ini, fim, true, A);
    expect(v.resumo).toMatchObject({ vendas: 3, faturado: 53 }); // 30 + 20 + 3
    expect(v.porDia).toEqual([
      { dia: DIA, qtd: 1, total: 30 },
      { dia: SEGUINTE, qtd: 2, total: 23 },
    ]);
    expect((await fidelidade.relatorioPeriodo(t, ini, fim)).map((r) => r.id).sort()).toEqual([ids['fid-fim'], ids['fid-meia'], ids['fid-minuto']].sort());
    expect((await cashback.relatorioResgates(t, ini, fim)).map((r) => r.id).sort()).toEqual([ids['cb-fim'], ids['cb-meia'], ids['cb-minuto']].sort());
    expect((await vendas.remocoesItens(t, ini, fim, null)).map((r: any) => r.descricao).sort()).toEqual(['1× Suco da meia-noite de teste', '1× Suco das 23:59:59,5 de teste']);
  });

  it('D2: Fidelidades e Cashbacks — formato errado e período invertido são 400 com o motivo; sem ponta, sem limite', async () => {
    await expect(fidelidade.relatorioPeriodo(t, '2026-13-01', DIA)).rejects.toThrow('AAAA-MM-DD');
    await expect(cashback.relatorioResgates(t, `${DIA} 25:00`, DIA)).rejects.toThrow(BadRequestException);
    await expect(cashback.relatorioResgates(t, `${SEGUINTE} 02:00`, `${SEGUINTE} 01:59`)).rejects.toThrow('depois do fim');
    expect((await cashback.relatorioResgates(t, `${SEGUINTE} 02:01:00`, undefined)).map((r) => r.id)).toEqual([ids['cb-depois']]);
    expect(await fidelidade.relatorioPeriodo(t, undefined, undefined)).toHaveLength(5);
  });

  it('a regra é uma só: o relatórios.service não corta mais com o `noPeriodo` de pontas inclusivas', () => {
    const codigo = readFileSync(join(__dirname, 'relatorios.service.ts'), 'utf8');
    expect(codigo).not.toMatch(/noPeriodo\(/);
    expect(codigo).toMatch(/periodoDaTela\(inicio, fim\)/);
  });

  // ── REL-R1-10: a cobertura do estoque ──
  describe('REL-R1-10: a cobertura do estoque pelas datas civis do período', () => {
    let e: string, u: string, farinha: string;
    beforeAll(async () => {
      e = await empresa('Cobertura do estoque — teste');
      u = await loja(e, 'Loja da cobertura');
      farinha = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Farinha de teste', 'kg', 4) returning id`, [e]))[0].id;
      const mov = (tipo: string, qtd: number, data: string, quando: string) =>
        q(
          `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data, created_at) values ($1, $2, $3, $4, $5, 'ajuste', $6, $7::timestamptz)`,
          [e, u, farinha, tipo, qtd, data, br(quando)],
        );
      await mov('entrada', 60, '2026-12-01', '2026-12-01 09:00:00');
      await mov('saida', 30, DIA, `${DIA} 20:00:00`); // 30 kg de saldo, 30 kg de saída no dia
    });
    const farinhaDe = async (ini: string, fim: string) => ((await estoque.inteligencia(e, ini, fim, true, u)) as any).itens.find((i: any) => i.id === farinha);

    it.each(PEDIDOS_DO_DIA)('com %s: consumo de 30 kg/dia e 1 dia de cobertura', async (_nome, ini, fim) => {
      expect(await farinhaDe(ini, fim)).toMatchObject({ saldo: 30, consumoDiario: 30, diasCobertura: 1 });
    });

    it('a noite de 05/12 18:00 a 06/12 02:00 tem DUAS datas: 15 kg/dia e 2 dias de cobertura', async () => {
      expect(await farinhaDe(...NOITE)).toMatchObject({ saldo: 30, consumoDiario: 15, diasCobertura: 2 });
    });

    it('30 dias: a saída do dia 05 dividida por 30 datas', async () => {
      expect(await farinhaDe('2026-11-06', DIA)).toMatchObject({ consumoDiario: 1, diasCobertura: 30 });
    });

    it('período sem uma das pontas ou invertido: 400 com o motivo', async () => {
      await expect(estoque.inteligencia(e, '', DIA, true, u)).rejects.toThrow('informe o início e o fim');
      await expect(estoque.inteligencia(e, SEGUINTE, DIA, true, u)).rejects.toThrow('depois do fim');
    });
  });

  // ── REL-R1-19: Cancelamentos de itens em páginas ──
  describe('REL-R1-19: Cancelamentos de itens — a lista inteira, pelo servidor', () => {
    let e: string, ana1: string, ana2: string, bruno: string;
    const pagina = (c: Record<string, string>) => vendas.remocoesItensPagina(e, DIA, DIA, lerConsultaDasRetiradas(c), null) as Promise<any>;
    beforeAll(async () => {
      e = await empresa('Cancelamentos em páginas — teste');
      const pessoa = async (nome: string) => (await q(`insert into colaborador (tenant_id, nome) values ($1, $2) returning id`, [e, nome]))[0].id as string;
      ana1 = await pessoa('Ana Souza');
      ana2 = await pessoa('Ana Souza'); // outra pessoa, o mesmo nome
      bruno = await pessoa('Bruno Lima');
      // 300 retiradas recentes — 150 no MESMO instante (12:00:00) e 150 de minuto em minuto antes — e a MAIS ANTIGA, a 301ª, às 08:00,
      // com o nome que só ela tem. Ator: Ana 1, Ana 2 e ninguém identificado, em rodízio; justificativa nas pares.
      await q(
        `insert into audit_log (tenant_id, tipo, acao, entidade_tipo, actor_id, detalhe, created_at)
         select $1, 'venda', 'removeu_item_comanda', 'comanda_item',
                case i % 3 when 0 then $2::uuid when 1 then $3::uuid else null end,
                jsonb_build_object('descricao', '1× Item ' || i, 'justificativa', case when i % 2 = 0 then 'cliente desistiu' else '' end),
                case when i <= 150 then $4::timestamptz else $4::timestamptz - make_interval(mins => i - 150) end
           from generate_series(1, 300) i`,
        [e, ana1, ana2, br(`${DIA} 12:00:00`)],
      );
      await q(
        `insert into audit_log (tenant_id, tipo, acao, entidade_tipo, actor_id, detalhe, created_at)
         values ($1, 'venda', 'removeu_item_comanda', 'comanda_item', $2, $3::jsonb, $4::timestamptz)`,
        [e, bruno, JSON.stringify({ descricao: '1× Água Tônica', justificativa: '   ' }), br(`${DIA} 08:00:00`)],
      );
    });

    it('a lista de sempre (o Mister e a tela antiga) segue parando nas 300 mais recentes', async () => {
      const lista = await vendas.remocoesItens(e, DIA, DIA, null);
      expect(lista).toHaveLength(300);
      expect(lista.some((r: any) => r.descricao === '1× Água Tônica')).toBe(false);
    });

    it('a busca vai ao servidor ANTES do teto: "agua tonica" (sem acento) acha a 301ª; o total é 301', async () => {
      const p = await pagina({ busca: 'agua  TONICA' });
      expect(p.itens.map((r: any) => [r.descricao, r.ator, r.atorId])).toEqual([['1× Água Tônica', 'Bruno Lima', bruno]]);
      expect(p).toMatchObject({ total: 301, filtrados: 1, proxima: null });
      // Pela pessoa e pela justificativa também.
      expect((await pagina({ busca: 'bruno' })).filtrados).toBe(1);
      expect((await pagina({ busca: 'desistiu' })).filtrados).toBe(150);
      // O curinga do `like` é texto: "%" não acha tudo.
      expect((await pagina({ busca: '%' })).filtrados).toBe(0);
    });

    it('o cursor lê as 301 sem repetir nem pular — 150 no mesmo instante, páginas de 7', async () => {
      const vistos: string[] = [];
      let apos: string | null = null;
      let voltas = 0;
      do {
        const p: any = await pagina({ limite: '7', ...(apos ? { apos } : {}) });
        vistos.push(...p.itens.map((r: any) => r.id));
        apos = p.proxima;
        voltas++;
      } while (apos && voltas < 100);
      expect(vistos).toHaveLength(301);
      expect(new Set(vistos).size).toBe(301);
      const ordem = await q(`select id from audit_log where tenant_id = $1 and acao = 'removeu_item_comanda' order by created_at desc, id desc`, [e]);
      expect(vistos).toEqual(ordem.map((r: any) => r.id));
      expect(voltas).toBe(Math.ceil(301 / 7));
    });

    it('a situação e as contagens são do servidor (a justificativa só de espaços é "sem")', async () => {
      const tudo = await pagina({});
      expect(tudo.contagens).toEqual({ todas: 301, semJustificativa: 151, comJustificativa: 150 });
      expect((await pagina({ situacao: 'sem_justificativa' })).filtrados).toBe(151);
      const com = await pagina({ situacao: 'com_justificativa', limite: '1000' });
      expect(com.filtrados).toBe(150);
      expect(com.itens.every((r: any) => r.justificativa === 'cliente desistiu')).toBe(true);
    });

    it('quem retirou é pelo id: as duas "Ana Souza" são duas pessoas; "sem" é a retirada sem ninguém', async () => {
      const tudo = await pagina({});
      const ops = tudo.operadores.map((o: any) => [o.id, o.nome]);
      expect(ops).toEqual(
        expect.arrayContaining([
          [ana1, 'Ana Souza'],
          [ana2, 'Ana Souza'],
          [bruno, 'Bruno Lima'],
          ['sem', '—'],
        ]),
      );
      expect(ops).toHaveLength(4);
      expect((await pagina({ operador: ana1 })).filtrados).toBe(100);
      expect((await pagina({ operador: ana2 })).filtrados).toBe(100);
      expect((await pagina({ operador: 'sem' })).filtrados).toBe(100);
      // As contagens das fichas seguem a pessoa escolhida.
      expect((await pagina({ operador: bruno })).contagens).toEqual({ todas: 1, semJustificativa: 1, comJustificativa: 0 });
    });

    it('pela ROTA: sem os parâmetros novos, a lista de sempre (o Mister, a tela antiga); com eles, a página; o valor ruim é 400 antes de ler', async () => {
      const rota = new VendasController(vendas);
      const user = { tenantId: e } as any;
      const sempre = await rota.remocoes(user, null, DIA, DIA);
      expect(Array.isArray(sempre) && sempre.length).toBe(300);
      const p: any = await rota.remocoes(user, null, DIA, DIA, 'agua tonica', undefined, undefined, undefined, '50');
      expect(p).toMatchObject({ total: 301, filtrados: 1 });
      expect(() => rota.remocoes(user, null, DIA, DIA, undefined, 'todas')).toThrow(BadRequestException);
      expect(() => rota.remocoes(user, null, DIA, DIA, undefined, undefined, undefined, undefined, '5000')).toThrow('Página inválida');
    });

    it('a consulta só aceita o que a tela manda: o resto é 400 com o motivo (V158)', () => {
      expect(pedePagina({})).toBe(false);
      expect(pedePagina({ limite: '100' })).toBe(true);
      for (const [c, motivo] of [
        [{ situacao: 'todas' }, 'Situação inválida'],
        [{ operador: 'Ana Souza' }, 'Quem retirou'],
        [{ apos: '2026-12-05|x' }, 'Posição da lista inválida'],
        [{ limite: '0' }, 'Página inválida'],
        [{ limite: '1001' }, 'Página inválida'],
        [{ limite: '1e3' }, 'Página inválida'],
        [{ busca: 'x'.repeat(81) }, 'no máximo 80'],
        [{ busca: ['a', 'b'] }, 'Busca inválida'],
      ] as [Record<string, unknown>, string][])
        expect(() => lerConsultaDasRetiradas(c)).toThrow(motivo);
    });
  });
});
