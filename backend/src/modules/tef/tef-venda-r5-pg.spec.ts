import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { ValidationPipe } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { VendaBalcaoDto } from '../vendas/dto/venda-balcao.dto';
import { TefService } from './tef.service';
import { uuidDeChave } from '../../common/id-deterministico';
import { TefController } from './tef.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 5 (30/11/2026) — a venda com a maquininha e a data da loja, contra Postgres (TEST_PG_URL):
//  • FIN-R5-01: o preço mudou no catálogo durante o débito — a aprovação de R$ 45,90 ficava ligada a um recebimento de R$ 45,93
//    (o ajuste de centavos caía na parte aprovada); com R$ 45,96 a venda era recusada e a aprovação ficava sem comanda.
//  • FIN-R5-02: o PDV lia a configuração do TEF da REDE, não a da filial do terminal; a cobrança de uma filial sem linha própria
//    nascia `mock` com o SiTef na rede.
//  • FIN-R5-03 e FIN-R4-01 (reteste): a aba aberta antes de ligarem o TEF (ou a da versão anterior) registrava débito sem
//    maquininha — ou uma segunda venda com a mesma aprovação.
//  • FIN-R5-08: a venda do totem de Manaus às 23h30 de 31/12 entrava em 01/01 (o exercício seguinte da DRE).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('tef-venda-r5-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('a venda com a maquininha e a data da loja — rodada 5 (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const registrosDaAuditoria: any[] = []; // o que a venda manda à auditoria (rodada 9: quem liberou a parte recebida por fora)
  const auditoria = { registrar: async (r: any) => void registrosDaAuditoria.push(r) } as any;
  const financeiro = new FinanceiroService(db, auditoria, { imprimirCupomCaixa: async () => ({ enfileirados: 0, aviso: null }) } as any);
  const eventos = new EventEmitter2();
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const tef = new TefService(db, auditoria);
  const ctrl = new TefController(tef) as any; // `as any`: a spec também roda contra o código antigo (a prova de que falhava)
  const T = randomUUID();
  const P = 'presidente';
  let ator: string;
  let lojaA: string; // Manaus
  let lojaRio: string;
  let caixaA: string;
  let totemA: string;
  let totemRio: string;
  let caixaRio: string;
  let lanche: string;
  let debito: string;
  let dinheiro: string;
  const usuario = () => ({ tenantId: T, colaboradorId: ator, categoria: P }) as any;
  const vendasDe = async () => Number((await q(`select count(*)::int as n from comanda where tenant_id = $1`, [T]))[0].n);
  const situacao = async (id: string) => (await q(`select status, comanda_id from pagamento_tef where id = $1`, [id]))[0];
  // A aprovação de uma parte de uma venda (a chave da cobrança leva a venda e a parte, como o PDV manda).
  const vendaDaAprovacao = new Map<string, string>(); // id da aprovação → a chave da venda dela
  const aprovada = async (valor: number, sufixo: string, vendaDaCobranca: string = randomUUID(), parte = 0) => {
    const pag: any = await ctrl.criar(usuario(), caixaA, { valor, forma: 'debito', chave: `${vendaDaCobranca}:p${parte}:${sufixo}` });
    await tef.resultado(T, pag.id, { status: 'aprovado', nsu: sufixo });
    vendaDaAprovacao.set(pag.id, vendaDaCobranca);
    return pag.id as string;
  };
  // A chave da venda é a MESMA das cobranças dela (o PDV fecha com a chave com que cobrou — rodada 11): a da 1ª aprovação mandada.
  const chaveDaVendaDe = (pagamentos: any[], lista?: string[]) => {
    const id = pagamentos.find((p) => p?.tefPagamentoId)?.tefPagamentoId ?? lista?.[0];
    return (id && vendaDaAprovacao.get(id)) || randomUUID();
  };
  const venda = (pagamentos: any[], extra: any = {}) =>
    vendas.vendaBalcao(
      T,
      ator,
      P,
      { itens: [{ produtoId: lanche, quantidade: 1 }], pagamentos, idempotencyKey: chaveDaVendaDe(pagamentos, extra.tefPagamentoIds), ...extra } as any,
      caixaA,
    );
  const precoDoLanche = (v: number) => q(`update produto set preco_venda = $2 where id = $1`, [lanche, v]);

  beforeAll(async () => {
    const criar = (s: string) => pool.query(s).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e;
    });
    await criar(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid,
                   unidade_id uuid, recebido_em timestamptz not null default now())`);
    await criar(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
                   ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
                   disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
                   recebido_em timestamptz not null default now())`);
    await q(`insert into empresa (id, nome) values ($1, 'teste tef rodada 5')`, [T]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Manaus', 'America/Manaus') returning id`, [T]);
    [{ id: lojaRio }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Rio', 'America/Sao_Paulo') returning id`, [T]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
    [{ id: lanche }] = await q(`insert into produto (tenant_id, codigo, nome, preco_venda) values ($1, 'L4590', 'Lanche', 45.90) returning id`, [T]);
    [{ id: debito }] = await q(`insert into forma_pagamento (tenant_id, nome, tipo, ativo) values ($1, 'Débito', 'debito', true) returning id`, [T]);
    [{ id: dinheiro }] = await q(`insert into forma_pagamento (tenant_id, nome, tipo, ativo) values ($1, 'Dinheiro', 'dinheiro', true) returning id`, [T]);
    const equip = async (tipo: string, nome: string, loja: string) =>
      (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1, $2, $3, $4, $5, true) returning id`, [
        T, loja, tipo, nome, randomUUID(),
      ]))[0].id as string;
    caixaA = await equip('pdv', 'Caixa Manaus', lojaA);
    totemA = await equip('totem', 'Totem Manaus', lojaA);
    totemRio = await equip('totem', 'Totem Rio', lojaRio);
    caixaRio = await equip('pdv', 'Caixa Rio', lojaRio);
    await financeiro.abrirSessao(T, ator, { terminalId: caixaA, valorAbertura: 0 });
    // A REDE com o TEF desligado e o SiTef; a filial de Manaus com o TEF LIGADO (o PUT aceita essa combinação).
    await q(`insert into tef_config (tenant_id, unidade_id, ativo, provedor) values ($1, null, false, 'sitef'), ($1, $2, true, 'mock')`, [T, lojaA]);
  });
  afterAll(async () => {
    jest.useRealTimers();
    for (const t of ['pagamento_tef', 'tef_config', 'producao_pedido', 'comanda_pagamento', 'comanda_item_complemento', 'comanda_item',
      'lancamento_caixa', 'movimento_estoque', 'comanda', 'caixa_sessao', 'forma_pagamento', 'equipamento', 'produto', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('FIN-R5-02: o PDV lê o TEF da FILIAL do terminal (ligado), não o da rede (desligado); a cobrança herda o provedor da rede', async () => {
    expect(await ctrl.configDoPdv(usuario(), caixaA, null)).toMatchObject({ ativo: true, unidadeId: lojaA });
    // A filial com a linha só para ligar o TEF (provedor `mock`, o padrão da coluna): o provedor de verdade é o da rede.
    const pag: any = await ctrl.criar(usuario(), caixaA, { valor: 1, forma: 'debito', chave: `${randomUUID()}:p0:prov0001` });
    expect((await q(`select provedor from pagamento_tef where id = $1`, [pag.id]))[0].provedor).toBe('sitef');
    await q(`update pagamento_tef set status = 'cancelado' where id = $1`, [pag.id]);
  });

  it('FIN-R5-03: com o TEF ligado na filial, o débito SEM a maquininha (a aba antiga) é recusado — 409, nenhuma venda', async () => {
    const antes = await vendasDe();
    const erro: any = await venda([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito }]).catch((e: any) => e);
    expect(erro?.getStatus?.()).toBe(409);
    expect(erro.getResponse()).toMatchObject({ code: 'TEF_EXIGE_MAQUININHA' });
    expect(await vendasDe()).toBe(antes);
    // O dinheiro segue normal.
    await expect(venda([{ forma: 'Dinheiro', valor: 45.9, formaPagamentoId: dinheiro }])).resolves.toMatchObject({ total: 45.9 });
  });

  it('FIN-R4-01 (reteste): a aba da versão anterior — a 1ª venda usa a aprovação dela; a 2ª, sem aprovação, é recusada', async () => {
    // A aba da versão anterior cobra com a chave da venda (`<venda>:p0:…`, desde a rodada 3) e fecha com a mesma chave.
    const vendaDaAba = randomUUID();
    const id = await aprovada(45.9, '5001', vendaDaAba);
    const antes = await vendasDe();
    // A aba antiga não manda a aprovação na venda (ela ligava DEPOIS).
    const r1: any = await venda([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito }], { idempotencyKey: vendaDaAba });
    expect((await situacao(id)).comanda_id).toBe(r1.comandaId);
    // O pedido guardado durante a espera e retomado: a mesma aprovação não vira uma segunda venda.
    const erro: any = await venda([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito }]).catch((e: any) => e);
    expect(erro?.getStatus?.()).toBe(409);
    expect(erro.getResponse()).toMatchObject({ code: 'TEF_EXIGE_MAQUININHA' });
    expect(await vendasDe()).toBe(antes + 1);
  });

  it('FIN-R5-01: o preço subiu 3 centavos durante o débito — a venda é recusada (nada gravado) e a aprovação fica livre e aprovada', async () => {
    const id = await aprovada(45.9, '5002');
    await precoDoLanche(45.93);
    try {
      const antes = await vendasDe();
      const erro: any = await venda([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito, tefPagamentoId: id }]).catch((e: any) => e);
      expect(erro?.getStatus?.()).toBe(409);
      expect(erro.getResponse()).toMatchObject({ code: 'VENDA_VALOR_MUDOU', details: { total: 45.93, pago: 45.9, precos: [45.93] } });
      expect(await vendasDe()).toBe(antes);
      expect(await situacao(id)).toEqual({ status: 'aprovado', comanda_id: null });
      // A recuperação: a diferença em outra forma — a parte aprovada grava EXATAMENTE o valor aprovado.
      const r: any = await venda([
        { forma: 'Débito', valor: 45.9, formaPagamentoId: debito, tefPagamentoId: id },
        { forma: 'Dinheiro', valor: 0.03, formaPagamentoId: dinheiro },
      ]);
      const partes = await q(`select forma, valor::text as v from comanda_pagamento where comanda_id = $1 order by valor desc`, [r.comandaId]);
      expect(partes).toEqual([
        { forma: 'Débito', v: '45.90' },
        { forma: 'Dinheiro', v: '0.03' },
      ]);
      expect((await situacao(id)).comanda_id).toBe(r.comandaId);
    } finally {
      await precoDoLanche(45.9);
    }
  });

  it('FIN-R5-01: com R$ 45,96 também nada é gravado e a aprovação segue livre — nunca solta numa venda recusada sem caminho', async () => {
    const id = await aprovada(45.9, '5003');
    await precoDoLanche(45.96);
    try {
      const erro: any = await venda([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito, tefPagamentoId: id }]).catch((e: any) => e);
      expect(erro.getResponse()).toMatchObject({ code: 'VENDA_VALOR_MUDOU', details: { total: 45.96 } });
      expect(await situacao(id)).toEqual({ status: 'aprovado', comanda_id: null });
    } finally {
      await precoDoLanche(45.9);
      await q(`update pagamento_tef set status = 'cancelado' where id = $1`, [id]);
    }
  });

  // RODADA 6 — FIN-R5-01 (reteste): a venda DIVIDIDA desde o início (R$ 35,90 no cartão + R$ 10,00 em dinheiro) com o reajuste de
  // R$ 0,03 durante a autorização gravava R$ 10,03 em dinheiro sem ninguém receber. O total que a tela mostrou separa o
  // arredondamento da tela (segue ajustando) da mudança de PREÇO (a venda para, com a parcela do cartão preservada).
  it('FIN-R5-01 (rodada 6): venda dividida com reajuste durante o cartão — 409, nada gravado; com a diferença recebida, entra', async () => {
    const id = await aprovada(35.9, '6001');
    await precoDoLanche(45.93);
    try {
      const antes = await vendasDe();
      const partes = (dinheiroValor: number) => [
        { forma: 'Débito', valor: 35.9, formaPagamentoId: debito, tefPagamentoId: id },
        { forma: 'Dinheiro', valor: dinheiroValor, formaPagamentoId: dinheiro },
      ];
      const erro: any = await venda(partes(10), { totalCentavosDaTela: 4590 }).catch((e: any) => e);
      expect(erro?.getStatus?.()).toBe(409);
      expect(erro.getResponse()).toMatchObject({ code: 'VENDA_VALOR_MUDOU', details: { total: 45.93, precos: [45.93] } });
      expect(await vendasDe()).toBe(antes);
      expect(await situacao(id)).toEqual({ status: 'aprovado', comanda_id: null });
      // O operador recebeu a diferença: R$ 10,03 em dinheiro, com a tela já no preço novo.
      const r: any = await venda(partes(10.03), { totalCentavosDaTela: 4593 });
      const gravadas = await q(`select forma, valor::text as v from comanda_pagamento where comanda_id = $1 order by valor desc`, [r.comandaId]);
      expect(gravadas).toEqual([
        { forma: 'Débito', v: '35.90' },
        { forma: 'Dinheiro', v: '10.03' },
      ]);
    } finally {
      await precoDoLanche(45.9);
    }
  });

  it('FIN-R5-01 (rodada 6): o arredondamento da TELA (sem mudança de preço) segue indo para a parte sem aprovação', async () => {
    const id = await aprovada(35.9, '6002');
    const r: any = await venda(
      [
        { forma: 'Débito', valor: 35.9, formaPagamentoId: debito, tefPagamentoId: id },
        { forma: 'Dinheiro', valor: 9.99, formaPagamentoId: dinheiro },
      ],
      { totalCentavosDaTela: 4590 },
    );
    const gravadas = await q(`select forma, valor::text as v from comanda_pagamento where comanda_id = $1 order by valor desc`, [r.comandaId]);
    expect(gravadas).toEqual([
      { forma: 'Débito', v: '35.90' },
      { forma: 'Dinheiro', v: '10.00' },
    ]);
  });

  // RODADA 6 — FIN-R5-03 (reteste, o inverso): DESLIGAR o TEF com a aba aberta ainda mandava o débito à maquininha. A cobrança NOVA
  // numa loja com o TEF desligado é recusada (409 TEF_DESLIGADO); a repetição de uma cobrança que já existe segue valendo.
  it('FIN-R5-03 (rodada 6): com o TEF desligado na loja, a cobrança NOVA é recusada; a repetição da que já existe vale', async () => {
    const erro: any = await ctrl.criar(usuario(), caixaRio, { valor: 45.9, forma: 'debito', chave: `${randomUUID()}:p0:rio00001` }).catch((e: any) => e);
    expect(erro?.getStatus?.()).toBe(409);
    expect(erro.getResponse()).toMatchObject({ code: 'TEF_DESLIGADO' });
    expect(Number((await q(`select count(*)::int as n from pagamento_tef where tenant_id = $1 and unidade_id = $2`, [T, lojaRio]))[0].n)).toBe(0);
    // A cobrança criada com o TEF ligado em Manaus; o TEF é desligado; a repetição da MESMA chave devolve a mesma cobrança.
    const chave = `${randomUUID()}:p0:man00001`;
    const pag: any = await ctrl.criar(usuario(), caixaA, { valor: 45.9, forma: 'debito', chave });
    await q(`update tef_config set ativo = false where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
    try {
      await expect(ctrl.criar(usuario(), caixaA, { valor: 45.9, forma: 'debito', chave })).resolves.toMatchObject({ id: pag.id });
      expect(await ctrl.configDoPdv(usuario(), caixaA, null)).toMatchObject({ ativo: false });
    } finally {
      await q(`update tef_config set ativo = true where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
      await q(`update pagamento_tef set status = 'cancelado' where id = $1`, [pag.id]);
    }
  });

  // RODADA 7 — FIN-R5-01 (reteste): a aba ANTERIOR do PDV (sem `totalCentavosDaTela`) com R$ 35,90 aprovados no débito + R$ 10,00 em
  // dinheiro, catálogo em R$ 45,93: a tolerância de 5 centavos gravava R$ 10,03 em dinheiro que ninguém recebeu. Com aprovação e sem
  // o total da tela, qualquer diferença pede a conferência explícita; a retomada com a MESMA aprovação e a soma certa entra.
  it('FIN-R5-01 (rodada 7): a aba ANTERIOR (sem o total da tela) com aprovação e reajuste de 3 centavos — 409, nada gravado; a retomada entra', async () => {
    const id = await aprovada(35.9, '7001');
    await precoDoLanche(45.93);
    try {
      const antes = await vendasDe();
      const partes = (dinheiroValor: number, comId = true) => [
        { forma: 'Débito', valor: 35.9, formaPagamentoId: debito, ...(comId ? { tefPagamentoId: id } : {}) },
        { forma: 'Dinheiro', valor: dinheiroValor, formaPagamentoId: dinheiro },
      ];
      // A revisão da rodada 5 (a aprovação na parte) e a da rodada 4 (a aprovação na lista da venda): as duas param.
      for (const [pags, extra] of [
        [partes(10), {}],
        [partes(10, false), { tefPagamentoIds: [id] }],
      ] as const) {
        const erro: any = await venda(pags as any, extra).catch((e: any) => e);
        expect(erro?.getStatus?.()).toBe(409);
        expect(erro.getResponse()).toMatchObject({ code: 'VENDA_VALOR_MUDOU', details: { total: 45.93, pago: 45.9, precos: [45.93] } });
      }
      expect(await vendasDe()).toBe(antes);
      expect(await situacao(id)).toEqual({ status: 'aprovado', comanda_id: null });
      // A retomada (a aba anterior atualizou os preços com o 409): a MESMA aprovação e a diferença recebida.
      const r: any = await venda(partes(10.03));
      const gravadas = await q(`select forma, valor::text as v from comanda_pagamento where comanda_id = $1 order by valor desc`, [r.comandaId]);
      expect(gravadas).toEqual([
        { forma: 'Débito', v: '35.90' },
        { forma: 'Dinheiro', v: '10.03' },
      ]);
      expect((await situacao(id)).comanda_id).toBe(r.comandaId);
    } finally {
      await precoDoLanche(45.9);
    }
  });

  it('FIN-R5-01 (rodada 7): SEM aprovação, a aba anterior segue ajustando o arredondamento de centavos', async () => {
    const r: any = await venda([
      { forma: 'Dinheiro', valor: 22.95, formaPagamentoId: dinheiro },
      { forma: 'Dinheiro', valor: 22.94, formaPagamentoId: dinheiro },
    ]);
    const soma = await q(`select sum(valor)::text as v from comanda_pagamento where comanda_id = $1`, [r.comandaId]);
    expect(soma).toEqual([{ v: '45.90' }]);
  });

  // RODADAS 7 e 8 — FIN-R5-03 (reteste): R$ 20,00 aprovados na 1ª parcela e o TEF DESLIGADO antes da 2ª (R$ 25,90). Na rodada 7 a
  // tela passou a usar a aprovação que existe; na 8, a aba relia a configuração e REPETIA a finalização sozinha — a venda entrava
  // com a 2ª parte sem aprovação e sem ninguém ter recebido. Agora, numa venda com parte aprovada na maquininha, a parte de
  // cartão/Pix sem aprovação só entra com a confirmação do operador (`recebidoForaDaMaquininha`, pelo MESMO ValidationPipe da API —
  // V100); com o TEF ligado, nem com ela (o cartão passa pela maquininha). Uma linha e um lançamento por parte recebida.
  it('FIN-R5-03 (rodadas 7 e 8): a 2ª parte sem a maquininha só entra com a confirmação do operador; ligado, segue exigindo a maquininha', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const pelaApi = (pagamentos: any[]) =>
      pipe.transform(
        { itens: [{ produtoId: lanche, quantidade: 1 }], pagamentos, idempotencyKey: chaveDaVendaDe(pagamentos), totalCentavosDaTela: 4590 },
        { type: 'body', metatype: VendaBalcaoDto, data: '' },
      );
    const vender = (dto: any) => vendas.vendaBalcao(T, ator, P, dto, caixaA);
    const lancamentos = async () => Number((await q(`select count(*)::int as n from lancamento_caixa where tenant_id = $1`, [T]))[0].n);
    const vinte = await aprovada(20, '8001');
    const parcelas = (fora: boolean) => [
      { forma: 'Débito', valor: 20, formaPagamentoId: debito, tefPagamentoId: vinte },
      { forma: 'Débito', valor: 25.9, formaPagamentoId: debito, ...(fora ? { recebidoForaDaMaquininha: true } : {}) },
    ];
    const antes = await vendasDe();
    const lancamentosAntes = await lancamentos();
    // Ligado: a 2ª sem cobrança é recusada — sem a confirmação, exige a maquininha; com ela (rodada 9), pede a senha do gestor —
    // nada gravado, a 1ª fica livre.
    for (const [fora, code] of [
      [false, 'TEF_EXIGE_MAQUININHA'],
      [true, 'TEF_FORA_PEDE_GESTOR'],
    ] as const) {
      const erro: any = await vender(await pelaApi(parcelas(fora))).catch((e: any) => e);
      expect(erro?.getResponse?.()).toMatchObject({ code });
    }
    expect(await vendasDe()).toBe(antes);
    expect(await situacao(vinte)).toEqual({ status: 'aprovado', comanda_id: null });
    await q(`update tef_config set ativo = false where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
    try {
      // Desligado, SEM a confirmação (a repetição automática da aba): 409, nada gravado, a aprovação segue livre.
      const erro: any = await vender(await pelaApi(parcelas(false))).catch((e: any) => e);
      expect(erro?.getStatus?.()).toBe(409);
      expect(erro.getResponse()).toMatchObject({ code: 'TEF_PARTE_SEM_COBRANCA', details: { partes: [1] } });
      expect(await vendasDe()).toBe(antes);
      expect(await lancamentos()).toBe(lancamentosAntes);
      expect(await situacao(vinte)).toEqual({ status: 'aprovado', comanda_id: null });
      // Desligado, COM a confirmação: a venda entra e a aprovação fica ligada a ela.
      const dto: any = await pelaApi(parcelas(true));
      expect(dto.pagamentos[1].recebidoForaDaMaquininha).toBe(true); // o campo passa pelo ValidationPipe (V100)
      const r: any = await vender(dto);
      const gravadas = await q(`select forma, valor::text as v from comanda_pagamento where comanda_id = $1 order by valor desc`, [r.comandaId]);
      expect(gravadas).toEqual([
        { forma: 'Débito', v: '25.90' },
        { forma: 'Débito', v: '20.00' },
      ]);
      const doCaixa = await q(`select valor::text as v from lancamento_caixa where comanda_id = $1 order by valor desc`, [r.comandaId]);
      expect(doCaixa).toEqual([{ v: '25.90' }, { v: '20.00' }]);
      expect(await situacao(vinte)).toEqual({ status: 'aprovado', comanda_id: r.comandaId });
      expect(await vendasDe()).toBe(antes + 1);
      // A confirmação em TEXTO não passa (V15): o ValidationPipe recusa.
      await expect(pelaApi([parcelas(false)[0], { ...parcelas(false)[1], recebidoForaDaMaquininha: 'true' }])).rejects.toThrow();
    } finally {
      await q(`update tef_config set ativo = true where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
    }
  });

  // RODADA 9 — FIN-R5-03 (reteste): R$ 20,00 aprovados, o TEF desligado, R$ 25,90 recebidos POR FORA — e o gerente RELIGOU o TEF antes
  // de a venda fechar. A tela perdia a confirmação e o "Receber" seguinte cobrava R$ 25,90 de novo na maquininha (R$ 71,80 por R$ 45,90).
  // A parte marcada como recebida por fora com o TEF ligado não volta à maquininha nem pega a aprovação livre de outra tentativa: só
  // entra com a senha de um gestor (409 `TEF_FORA_PEDE_GESTOR` sem ela; 403 com a errada), e quem liberou vai à auditoria.
  it('FIN-R5-03 (rodada 9): o TEF voltou depois do recebimento por fora — a parte não volta à maquininha e só entra com a senha do gestor', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const pelaApi = (pagamentos: any[], senhaGestor?: string) =>
      pipe.transform(
        {
          itens: [{ produtoId: lanche, quantidade: 1 }],
          pagamentos,
          idempotencyKey: chaveDaVendaDe(pagamentos),
          totalCentavosDaTela: 4590,
          ...(senhaGestor !== undefined ? { senhaGestor } : {}),
        },
        { type: 'body', metatype: VendaBalcaoDto, data: '' },
      );
    const vender = (dto: any) => vendas.vendaBalcao(T, ator, P, dto, caixaA);
    const [{ id: funcaoGerente }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Gerente', 'gerente') returning id`, [T]);
    const [{ id: gerente }] = await q(`insert into colaborador (tenant_id, nome, funcao_id, senha_hash, status) values ($1, 'Gil', $2, $3, 'ativo') returning id`, [
      T,
      funcaoGerente,
      await bcrypt.hash('senha-do-gestor-9', 4),
    ]);
    const vinte = await aprovada(20, '9001');
    // Uma aprovação LIVRE de R$ 25,90 do mesmo operador (outra tentativa, de outra venda — a do controle no fim): a parte recebida por
    // fora não pode pegá-la.
    const vendaDoControle = randomUUID();
    const outra = await aprovada(25.9, '9002', vendaDoControle, 1);
    const parcelas = [
      { forma: 'Débito', valor: 20, formaPagamentoId: debito, tefPagamentoId: vinte },
      { forma: 'Débito', valor: 25.9, formaPagamentoId: debito, recebidoForaDaMaquininha: true },
    ];
    const antes = await vendasDe();
    registrosDaAuditoria.length = 0;
    try {
      // Ligado, sem a senha: 409 com a parte, nada gravado, as duas aprovações livres.
      const semSenha: any = await vender(await pelaApi(parcelas)).catch((e: any) => e);
      expect(semSenha?.getStatus?.()).toBe(409);
      expect(semSenha.getResponse()).toMatchObject({ code: 'TEF_FORA_PEDE_GESTOR', details: { partes: [1] } });
      // A senha errada (e a do operador, que não libera): 403, nada gravado.
      const errada: any = await vender(await pelaApi(parcelas, 'senha-errada')).catch((e: any) => e);
      expect(errada?.getStatus?.()).toBe(403);
      expect(await vendasDe()).toBe(antes);
      expect(await situacao(vinte)).toEqual({ status: 'aprovado', comanda_id: null });
      expect(await situacao(outra)).toEqual({ status: 'aprovado', comanda_id: null });
      // Com a senha do gestor (pelo ValidationPipe — V100): a venda entra, R$ 20,00 da maquininha + R$ 25,90 por fora, um lançamento por
      // parte; a aprovação livre de R$ 25,90 NÃO é usada (nenhuma cobrança a mais) e quem liberou vai à auditoria.
      const dto: any = await pelaApi(parcelas, 'senha-do-gestor-9');
      expect(dto.senhaGestor).toBe('senha-do-gestor-9');
      const r: any = await vender(dto);
      const doCaixa = await q(`select valor::text as v from lancamento_caixa where comanda_id = $1 order by valor desc`, [r.comandaId]);
      expect(doCaixa).toEqual([{ v: '25.90' }, { v: '20.00' }]);
      expect(await situacao(vinte)).toEqual({ status: 'aprovado', comanda_id: r.comandaId });
      expect(await situacao(outra)).toEqual({ status: 'aprovado', comanda_id: null });
      expect(await vendasDe()).toBe(antes + 1);
      const venda = registrosDaAuditoria.find((x) => x.acao === 'venda_balcao' && x.entidadeId === r.comandaId);
      expect(venda?.detalhe?.recebidoForaDaMaquininhaLiberadoPor).toEqual({ id: gerente, nome: 'Gil' });
      expect(JSON.stringify(registrosDaAuditoria)).not.toContain('senha-do-gestor-9');
      // Controle: as partes SEM a marca (o "Receber" da aba antiga) usam as aprovações livres do operador DESTA venda — como sempre.
      await aprovada(20, '9003', vendaDoControle, 0);
      const doControle: any = await pelaApi([
        { forma: 'Débito', valor: 20, formaPagamentoId: debito },
        { forma: 'Débito', valor: 25.9, formaPagamentoId: debito },
      ]);
      doControle.idempotencyKey = vendaDoControle;
      const r2: any = await vender(doControle);
      expect(await situacao(outra)).toEqual({ status: 'aprovado', comanda_id: r2.comandaId });
      expect(Number((await q(`select count(*)::int as n from pagamento_tef where comanda_id = $1`, [r2.comandaId]))[0].n)).toBe(2);
    } finally {
      await q(`update colaborador set status = 'desligado' where id = $1`, [gerente]);
    }
  });

  // RODADA 10 — FIN-R10-01: a venda com R$ 20,00 aprovados e a 2ª parcela em aberto volta em DUAS abas (a aba duplicada copia a sessão
  // do navegador). Retomada nas duas, cada aba mandava a parcela com uma chave diferente (o sufixo é por tentativa) e o servidor, que
  // deduplicava só a chave inteira, aceitava as duas — R$ 71,80 ligados a uma venda de R$ 45,90. A reserva é do servidor, por empresa,
  // venda e parcela: uma cobrança APTA (em curso ou aprovada) por parcela; outra só depois da recusa confirmada; venda já registrada
  // não recebe cobrança nova.
  const cobrar = (chave: string, valor = 25.9) => ctrl.criar(usuario(), caixaA, { valor, forma: 'debito', chave });
  const daVenda = async (venda: string) =>
    q(`select id, status, parcela from pagamento_tef where tenant_id = $1 and chave_venda = $2 order by criado_em`, [T, venda]);
  const cancelarDaVenda = (venda: string) => q(`update pagamento_tef set status = 'cancelado' where tenant_id = $1 and chave_venda = $2`, [T, venda]);

  it('FIN-R10-01: duas abas pedem a MESMA parcela ao mesmo tempo (chaves diferentes) — uma cobrança só, a mesma nas duas', async () => {
    const venda = randomUUID();
    const original = (Client.prototype as any).query;
    // A barreira na gravação (`insert into "pagamento_tef"`, venha do pool ou da conexão da transação): espera as duas chegarem a ela —
    // ou a segunda ficar PRESA no banco atrás da conexão da primeira (V72: pela `pg_blocking_pids` dela).
    const naBarreira: number[] = [];
    let soltar!: () => void;
    const solta = new Promise<void>((r) => (soltar = r));
    (Client.prototype as any).query = function (this: any, ...args: any[]) {
      const texto = typeof args[0] === 'string' ? args[0] : String(args[0]?.text ?? '');
      if (!/^\s*insert\s+into\s+"pagamento_tef"/i.test(texto)) return original.apply(this, args);
      naBarreira.push(this.processID);
      const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
      const p = solta.then(() => original.apply(this, args));
      if (!cb) return p;
      p.then((r: any) => cb(null, r), (e: any) => cb(e));
      return undefined;
    };
    let respostas: Promise<any>[] = [];
    try {
      let atras = 0;
      try {
        respostas = [cobrar(`${venda}:p1:abaUm001`), cobrar(`${venda}:p1:abaDois02`)];
        respostas.forEach((r) => r.catch(() => undefined));
        for (let i = 0; i < 400 && naBarreira.length < 2 && atras < 1; i++) {
          await new Promise((r) => setTimeout(r, 25));
          if (naBarreira.length === 1)
            atras = (await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [naBarreira[0]]))[0].n;
        }
        // Ou as duas chegaram à gravação (o defeito), ou a segunda ficou presa atrás da primeira (a correção).
        expect(naBarreira.length === 2 || atras >= 1).toBe(true);
      } finally {
        soltar();
        (Client.prototype as any).query = original;
      }
      const [a, b] = await Promise.all(respostas);
      expect(b.id).toBe(a.id); // a 2ª aba acompanha a MESMA cobrança
      expect(await daVenda(venda)).toHaveLength(1);
    } finally {
      (Client.prototype as any).query = original;
      await cancelarDaVenda(venda);
    }
  });

  it('FIN-R10-01: a parcela em curso ou aprovada é reaproveitada pela outra aba; outra só depois da recusa confirmada', async () => {
    const venda = randomUUID();
    try {
      const a: any = await cobrar(`${venda}:p1:abaUm001`);
      expect(((await cobrar(`${venda}:p1:abaDois02`)) as any).id).toBe(a.id); // em curso
      await tef.resultado(T, a.id, { status: 'aprovado', nsu: '10011' });
      expect(((await cobrar(`${venda}:p1:abaDois03`)) as any).id).toBe(a.id); // aprovada
      // Outro valor na mesma parcela: 409 com a cobrança que existe (a tela confere antes de cobrar).
      const divergente: any = await cobrar(`${venda}:p1:abaDois04`, 30).catch((e: any) => e);
      expect(divergente?.getResponse?.()).toMatchObject({ code: 'TEF_CHAVE_DIVERGENTE', details: { cobranca: { id: a.id } } });
      // A outra parcela da mesma venda é outra cobrança; a recusa CONFIRMADA (negada, cancelada) libera uma nova.
      const p0: any = await cobrar(`${venda}:p0:abaUm005`, 20);
      expect(p0.id).not.toBe(a.id);
      await tef.resultado(T, p0.id, { status: 'negado', nsu: '10012' });
      const p0b: any = await cobrar(`${venda}:p0:abaUm006`, 20);
      expect(p0b.id).not.toBe(p0.id);
      expect(((await cobrar(`${venda}:p0:abaDois07`, 20)) as any).id).toBe(p0b.id);
      await q(`update pagamento_tef set status = 'cancelado' where id = $1`, [p0b.id]);
      const p0c: any = await cobrar(`${venda}:p0:abaUm008`, 20);
      expect([p0.id, p0b.id]).not.toContain(p0c.id);
      const aptas = (await daVenda(venda)).filter((x: any) => ['pendente', 'processando', 'aprovado'].includes(x.status));
      expect(aptas.map((x: any) => x.parcela).sort()).toEqual([0, 1]); // uma apta por parcela
    } finally {
      await cancelarDaVenda(venda);
    }
  });

  it('FIN-R10-01: a aba que retoma DEPOIS de a 1ª fechar a venda não abre cobrança nova (409); a venda repetida é a mesma', async () => {
    const venda = randomUUID();
    try {
      const vinte: any = await cobrar(`${venda}:p0:abaUm001`, 20);
      await tef.resultado(T, vinte.id, { status: 'aprovado', nsu: '10021' });
      const resto: any = await cobrar(`${venda}:p1:abaUm002`);
      await tef.resultado(T, resto.id, { status: 'aprovado', nsu: '10022' });
      const corpo = () =>
        ({
          itens: [{ produtoId: lanche, quantidade: 1 }],
          pagamentos: [
            { forma: 'Débito', valor: 20, formaPagamentoId: debito, tefPagamentoId: vinte.id },
            { forma: 'Débito', valor: 25.9, formaPagamentoId: debito, tefPagamentoId: resto.id },
          ],
          idempotencyKey: venda,
          totalCentavosDaTela: 4590,
        }) as any;
      const r: any = await vendas.vendaBalcao(T, ator, P, corpo(), caixaA); // a 1ª aba fecha a venda
      // A 2ª aba (o mesmo pedido, restaurado em "Em espera") tenta a parcela de novo: nada de cobrança nova.
      const erro: any = await cobrar(`${venda}:p1:abaDois03`).catch((e: any) => e);
      expect(erro?.getStatus?.()).toBe(409);
      expect(erro.getResponse()).toMatchObject({ code: 'VENDA_JA_REGISTRADA', details: { comandaId: r.comandaId } });
      expect(await daVenda(venda)).toHaveLength(2);
      // E a venda repetida com a mesma chave devolve a mesma (idempotente) — uma venda, R$ 45,90.
      expect(((await vendas.vendaBalcao(T, ator, P, corpo(), caixaA)) as any).comandaId).toBe(r.comandaId);
      // Controle (rodada 12): a cobrança de chave SEM parcela (PDV antigo) não nasce mais — 409 TEF_TELA_ANTIGA, nada gravado.
      const antiga: any = await cobrar(`chave-antiga-${randomUUID().slice(0, 8)}`).catch((e: any) => e);
      expect(antiga?.getResponse?.()).toMatchObject({ code: 'TEF_TELA_ANTIGA' });
    } finally {
      await cancelarDaVenda(venda);
    }
  });

  // RODADA 11 — A CLASSE (FIN-R11-01 e FIN-R10-01 parcial): a cobrança é da VENDA e da PARCELA em TODOS os caminhos — a recuperação da
  // resposta perdida, o fechamento da venda e a cobrança de antes da mig 535 —, não só na criação. Matriz {1 aba, 2 abas} × {resposta
  // perdida, reaproveitamento, cobrança anterior à 535, troca de cartão para dinheiro, venda já fechada, recusa confirmada}; os invariantes:
  // no máximo UMA cobrança apta por (venda, parcela); nenhuma aprovação da venda solta depois de um fechamento aceito; nada cobrado duas vezes.
  const aptasPorParcela = async (venda: string) =>
    (await q(
      `select parcela, count(*)::int as n from pagamento_tef where tenant_id = $1 and chave_venda = $2
         and status in ('pendente','processando','aprovado') group by parcela`,
      [T, venda],
    )) as { parcela: number; n: number }[];
  const soltasDaVenda = async (venda: string) =>
    Number((await q(`select count(*)::int as n from pagamento_tef where tenant_id = $1 and chave_venda = $2 and status = 'aprovado' and comanda_id is null`, [T, venda]))[0].n);
  const aprovar = (id: string, nsu: string) => tef.resultado(T, id, { status: 'aprovado', nsu });
  const vendaDividida = (venda: string, partes: any[]) =>
    vendas.vendaBalcao(T, ator, P, { itens: [{ produtoId: lanche, quantidade: 1 }], pagamentos: partes, idempotencyKey: venda, totalCentavosDaTela: 4590 } as any, caixaA);

  it('FIN-R11-01 (matriz — resposta perdida): 1 aba acha a própria; 2 abas: a consulta pela tentativa da 2ª acha a cobrança DA PARCELA (nunca vazio)', async () => {
    const venda = randomUUID();
    try {
      // 1 aba: a criação chegou e a resposta se perdeu — a consulta pela própria chave a devolve (como antes).
      const a: any = await cobrar(`${venda}:p1:abaUm001`);
      expect((await ctrl.porChave(usuario(), `${venda}:p1:abaUm001`)).cobranca).toMatchObject({ id: a.id });
      await aprovar(a.id, '11001');
      // 2 abas: a 2ª pede a MESMA parcela com outro sufixo; o servidor devolve a da 1ª; a resposta se perde — pela chave DESTA tentativa,
      // a consulta acha a cobrança da parcela, marcada como reaproveitada (antes: vazio → a tela a tirava e a aprovação ficava solta).
      expect(((await cobrar(`${venda}:p1:abaDois02`)) as any).id).toBe(a.id);
      const r: any = await ctrl.porChave(usuario(), `${venda}:p1:abaDois02`);
      expect(r.cobranca).toMatchObject({ id: a.id, status: 'aprovado', reaproveitada: true });
      // Uma tentativa que NUNCA chegou ao servidor também acha a da parcela (a tela segue essa, não cobra outra).
      expect((await ctrl.porChave(usuario(), `${venda}:p1:nuncaChegou`)).cobranca).toMatchObject({ id: a.id, reaproveitada: true });
      // A parcela sem cobrança nenhuma: vazio (a criação não chegou — pode cobrar).
      expect((await ctrl.porChave(usuario(), `${venda}:p0:nuncaChegou`)).cobranca).toBeNull();
      // Recusa confirmada: a parcela com a negada devolve a negada (o desfecho) — a tela a tira e a nova cobrança é aceita.
      const p0: any = await cobrar(`${venda}:p0:abaUm003`, 20);
      await tef.resultado(T, p0.id, { status: 'negado', nsu: '11002' });
      expect((await ctrl.porChave(usuario(), `${venda}:p0:abaDois04`)).cobranca).toMatchObject({ id: p0.id, status: 'negado' });
      expect(((await cobrar(`${venda}:p0:abaDois05`, 20)) as any).id).not.toBe(p0.id);
      expect((await aptasPorParcela(venda)).every((x) => x.n === 1)).toBe(true);
    } finally {
      await cancelarDaVenda(venda);
    }
  });

  it.each([
    ['1 aba', 'abaUm'],
    ['2 abas (a parcela de R$ 25,90 aprovada pela outra)', 'abaDois'],
  ])('FIN-R11-01 (matriz — troca de cartão para dinheiro, %s): o fechamento com a aprovação da venda fora do recebimento é recusado; ninguém fica solto', async (_n, quem) => {
    const venda = randomUUID();
    try {
      const vinte: any = await cobrar(`${venda}:p0:abaUm001`, 20);
      await aprovar(vinte.id, `1101${quem.length}`);
      const resto: any = await cobrar(`${venda}:p1:${quem}002`);
      await aprovar(resto.id, `1102${quem.length}`);
      const antes = await vendasDe();
      // A parte de R$ 25,90 trocada para DINHEIRO (a tela perdeu a cobrança): 409 com a lista, nada gravado.
      const erro: any = await vendaDividida(venda, [
        { forma: 'Débito', valor: 20, formaPagamentoId: debito, tefPagamentoId: vinte.id },
        { forma: 'Dinheiro', valor: 25.9, formaPagamentoId: dinheiro },
      ]).catch((e: any) => e);
      expect(erro?.getStatus?.()).toBe(409);
      expect(erro.getResponse()).toMatchObject({ code: 'TEF_APROVACAO_SEM_VINCULO', details: { cobrancas: [{ id: resto.id, parcela: 1, valor: 25.9 }] } });
      // O cliente antigo (forma única, sem a lista) também não fecha com a aprovação solta.
      const antigo: any = await vendas
        .vendaBalcao(T, ator, P, { itens: [{ produtoId: lanche, quantidade: 1 }], forma: 'dinheiro', idempotencyKey: venda } as any, caixaA)
        .catch((e: any) => e);
      expect(antigo?.getResponse?.()).toMatchObject({ code: 'TEF_APROVACAO_SEM_VINCULO' });
      expect(await vendasDe()).toBe(antes);
      expect(await situacao(resto.id)).toEqual({ status: 'aprovado', comanda_id: null });
      // Com a aprovação na MESMA parte, entra — e nenhuma aprovação da venda fica solta.
      const r: any = await vendaDividida(venda, [
        { forma: 'Débito', valor: 20, formaPagamentoId: debito, tefPagamentoId: vinte.id },
        { forma: 'Débito', valor: 25.9, formaPagamentoId: debito, tefPagamentoId: resto.id },
      ]);
      expect((await situacao(resto.id)).comanda_id).toBe(r.comandaId);
      expect(await soltasDaVenda(venda)).toBe(0);
    } finally {
      await cancelarDaVenda(venda);
    }
  });

  it('FIN-R11 (a aba antiga, sem a aprovação na venda): só pega a aprovação livre DESTA venda — nunca a de outra venda aberta', async () => {
    const vendaB = randomUUID(); // a outra venda (outra aba), aprovada e ainda aberta
    const daB = await aprovada(45.9, '11041', vendaB);
    try {
      const erro: any = await venda([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito }]).catch((e: any) => e);
      expect(erro?.getResponse?.()).toMatchObject({ code: 'TEF_EXIGE_MAQUININHA' });
      expect(await situacao(daB)).toEqual({ status: 'aprovado', comanda_id: null });
      // A venda B fecha com a dela.
      const rB: any = await venda([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito, tefPagamentoId: daB }], { idempotencyKey: vendaB });
      expect((await situacao(daB)).comanda_id).toBe(rB.comandaId);
    } finally {
      await cancelarDaVenda(vendaB);
    }
  });

  it('FIN-R11 (o que restava): a venda B mandando a aprovação da venda A ainda aberta → 409, nada gravado; A depois fecha com ela', async () => {
    const vendaA = randomUUID();
    const vendaB = randomUUID();
    const daA = await aprovada(45.9, '11061', vendaA);
    try {
      const antes = await vendasDe();
      // Pela parte (o PDV novo) e pela lista da venda (o PDV da rodada 4): as duas recusadas.
      for (const [pags, extra] of [
        [[{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito, tefPagamentoId: daA }], {}],
        [[{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito }], { tefPagamentoIds: [daA] }],
      ] as const) {
        const erro: any = await venda(pags as any, { ...extra, idempotencyKey: vendaB }).catch((e: any) => e);
        expect(erro?.getStatus?.()).toBe(409);
        expect(erro.getResponse()).toMatchObject({ code: 'TEF_DE_OUTRA_VENDA', details: { cobranca: { id: daA, valor: 45.9 } } });
      }
      // O cliente antigo (forma única, a aprovação na lista) também.
      const antigo: any = await vendas
        .vendaBalcao(T, ator, P, { itens: [{ produtoId: lanche, quantidade: 1 }], forma: 'cartao', idempotencyKey: vendaB, tefPagamentoIds: [daA] } as any, caixaA)
        .catch((e: any) => e);
      expect(antigo?.getResponse?.()).toMatchObject({ code: 'TEF_DE_OUTRA_VENDA' });
      expect(await vendasDe()).toBe(antes);
      expect(await situacao(daA)).toEqual({ status: 'aprovado', comanda_id: null });
      // A venda A fecha normal com a dela.
      const rA: any = await venda([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito, tefPagamentoId: daA }], { idempotencyKey: vendaA });
      expect((await situacao(daA)).comanda_id).toBe(rA.comandaId);
      // O vínculo DEPOIS da venda (o servidor antigo) também não liga a aprovação de uma venda a outra.
      const daC = await aprovada(45.9, '11062', randomUUID());
      const erroVinculo: any = await ctrl.vincular(usuario(), daC, { comandaId: rA.comandaId }).catch((e: any) => e);
      expect(erroVinculo?.getResponse?.()).toMatchObject({ code: 'TEF_DE_OUTRA_VENDA' });
      expect(await situacao(daC)).toEqual({ status: 'aprovado', comanda_id: null });
      await q(`update pagamento_tef set status = 'cancelado' where id = $1`, [daC]);
    } finally {
      await cancelarDaVenda(vendaA);
      await cancelarDaVenda(vendaB);
    }
  });

  // RODADA 12 — A COBRANÇA SEM VENDA GRAVADA NÃO SE ADIVINHA (FIN-R10-01 parcial, FIN-R12-01, FIN-R12-02; `cobranca-sem-venda.ts`). A de
  // antes da mig 535 (na nuvem: zero linhas) nunca entra em venda nenhuma; enquanto existir uma APTA da loja (da loja OU sem loja), de
  // qualquer operador e idade, criar cobrança e fechar venda param até o gestor conferir; nada cria cobrança sem venda.
  const semVenda = async (o: { valor?: number; status?: string; por?: string; loja?: string | null; horas?: number } = {}) =>
    (await q(
      `insert into pagamento_tef (tenant_id, unidade_id, valor, forma, status, criado_por_id, criado_em, nsu)
       values ($1, $2, $3, 'debito', $4, $5, now() - make_interval(hours => $6), $7) returning id`,
      [T, o.loja === undefined ? lojaA : o.loja, o.valor ?? 25.9, o.status ?? 'aprovado', o.por ?? ator, o.horas ?? 1, `R12-${randomUUID().slice(0, 6)}`],
    ))[0].id as string;
  const largarSemVenda = (ids: string[]) =>
    q(`update pagamento_tef set status = 'cancelado' where id = any($1::uuid[]) and comanda_id is null`, [ids]);
  const comandasDa = async (chave: string) => Number((await q(`select count(*)::int as n from comanda where tenant_id = $1 and idempotency_key = $2`, [T, chave]))[0].n);
  const venda_ = (partes: any[], chave: string) => vendaDividida(chave, partes);

  it('FIN-R10-01 (rodada 12): a aprovação antiga sem venda + a 2ª aba fechando em dinheiro → 409 TEF_COBRANCA_SEM_VENDA, nada gravado, nos dois caminhos', async () => {
    const venda = randomUUID();
    const vinte: any = await cobrar(`${venda}:p0:abaUm001`, 20); // a 1ª parcela, antes de aparecer a antiga
    await aprovar(vinte.id, '12001');
    const antiga = await semVenda();
    try {
      const antes = await vendasDe();
      const casos: [string, any][] = [
        ['20 no cartão + 25,90 em dinheiro', () => vendaDividida(venda, [
          { forma: 'Débito', valor: 20, formaPagamentoId: debito, tefPagamentoId: vinte.id },
          { forma: 'Dinheiro', valor: 25.9, formaPagamentoId: dinheiro },
        ])],
        ['30,00 + 15,90 em dinheiro', () => vendaDividida(randomUUID(), [
          { forma: 'Dinheiro', valor: 30, formaPagamentoId: dinheiro },
          { forma: 'Dinheiro', valor: 15.9, formaPagamentoId: dinheiro },
        ])],
        ['só dinheiro', () => vendaDividida(randomUUID(), [{ forma: 'Dinheiro', valor: 45.9, formaPagamentoId: dinheiro }])],
        ['a forma única (cliente antigo)', () =>
          vendas.vendaBalcao(T, ator, P, { itens: [{ produtoId: lanche, quantidade: 1 }], forma: 'dinheiro', idempotencyKey: randomUUID() } as any, caixaA)],
      ];
      for (const [, fechar] of casos) {
        const erro: any = await fechar().catch((e: any) => e);
        expect(erro?.getStatus?.()).toBe(409);
        expect(erro.getResponse()).toMatchObject({
          code: 'TEF_COBRANCA_SEM_VENDA',
          details: { cobrancas: [{ id: antiga, valor: 25.9, forma: 'debito', status: 'aprovado' }], painel: 'Financeiro › TEF / maquininha' },
        });
        expect(erro.getResponse().details.cobrancas[0].nsu).toMatch(/^R12-/);
      }
      expect(await vendasDe()).toBe(antes);
      expect(await comandasDa(venda)).toBe(0);
      expect(await situacao(antiga)).toEqual({ status: 'aprovado', comanda_id: null });
      // E a criação de cobrança nova também para.
      const criar: any = await cobrar(`${venda}:p1:abaDois02`).catch((e: any) => e);
      expect(criar?.getResponse?.()).toMatchObject({ code: 'TEF_COBRANCA_SEM_VENDA' });
      expect(await daVenda(venda)).toHaveLength(1);
      // Depois de o gestor marcar a antiga cancelada (no painel TEF — o caminho manual que já existe), o fechamento passa.
      await expect(ctrl.cancelar(usuario(), antiga, {})).resolves.toMatchObject({ status: 'cancelado' });
      const r: any = await vendaDividida(venda, [
        { forma: 'Débito', valor: 20, formaPagamentoId: debito, tefPagamentoId: vinte.id },
        { forma: 'Dinheiro', valor: 25.9, formaPagamentoId: dinheiro },
      ]);
      expect((await situacao(vinte.id)).comanda_id).toBe(r.comandaId);
    } finally {
      await largarSemVenda([antiga]);
      await cancelarDaVenda(venda);
    }
  });

  it('FIN-R10-01 (rodada 12): de OUTRO operador e da mesma loja bloqueia; sem loja bloqueia; com 13 h bloqueia; de outra loja não', async () => {
    const casos: [string, Parameters<typeof semVenda>[0], boolean][] = [
      ['outro operador, a mesma loja', { por: randomUUID() }, true],
      ['sem loja', { loja: null }, true],
      ['há 13 horas', { horas: 13 }, true],
      ['pendente (ainda na maquininha)', { status: 'pendente' }, true],
      ['processando', { status: 'processando' }, true],
      ['de outra loja', { loja: lojaRio }, false],
      ['cancelada (o gestor já conferiu)', { status: 'cancelado' }, false],
      ['negada', { status: 'negado' }, false],
    ];
    for (const [nome, o, bloqueia] of casos) {
      const id = await semVenda(o);
      const venda = randomUUID();
      try {
        const r: any = await cobrar(`${venda}:p0:${nome.replace(/[^a-z]/gi, '').slice(0, 8) || 'caso'}`).catch((e: any) => e);
        if (bloqueia) expect([nome, r?.getResponse?.()?.code]).toEqual([nome, 'TEF_COBRANCA_SEM_VENDA']);
        else expect([nome, r?.status]).toEqual([nome, 'pendente']);
      } finally {
        await largarSemVenda([id]);
        await cancelarDaVenda(venda);
      }
    }
  });

  it('FIN-R12-01: 2 e 11 cobranças sem venda iguais → o 409 traz TODAS, nenhuma é usada e nenhuma cobrança nova nasce', async () => {
    for (const quantas of [2, 11]) {
      const ids: string[] = [];
      for (let i = 0; i < quantas; i++) ids.push(await semVenda());
      const venda = randomUUID();
      try {
        const erro: any = await cobrar(`${venda}:p1:abaDois01`).catch((e: any) => e);
        expect(erro?.getResponse?.()?.code).toBe('TEF_COBRANCA_SEM_VENDA');
        expect(erro.getResponse().details.cobrancas.map((c: any) => c.id).sort()).toEqual([...ids].sort());
        const fechar: any = await vendaDividida(venda, [{ forma: 'Dinheiro', valor: 45.9, formaPagamentoId: dinheiro }]).catch((e: any) => e);
        expect(fechar.getResponse().details.cobrancas).toHaveLength(quantas);
        expect(await daVenda(venda)).toHaveLength(0);
        const intocadas = await q(`select count(*)::int as n from pagamento_tef where id = any($1::uuid[]) and chave_venda is null and comanda_id is null`, [ids]);
        expect(intocadas[0].n).toBe(quantas);
      } finally {
        await largarSemVenda(ids);
        await cancelarDaVenda(venda);
      }
    }
  });

  it('FIN-R12 (I5): o painel TEF lista a cobrança sem venda mesmo fora das 50 mais novas — o gestor sempre tem onde conferir', async () => {
    const antiga = await semVenda({ horas: 30 });
    // 60 cobranças mais novas, já com venda e canceladas (não param nada): sozinho, o `limit 50` do painel escondia a antiga.
    const novas = await q(
      `insert into pagamento_tef (tenant_id, unidade_id, valor, forma, status, chave_venda, parcela, criado_em)
       select $1, $2, 1, 'debito', 'cancelado', gen_random_uuid()::text, 0, now() - make_interval(mins => g) from generate_series(1, 60) g
       returning id`,
      [T, lojaA],
    );
    try {
      const lista: any[] = await ctrl.listar(usuario());
      expect(lista.filter((p) => p.id === antiga)).toEqual([expect.objectContaining({ status: 'aprovado', chaveVenda: null, comandaId: null })]);
      expect(new Set(lista.map((p) => p.id)).size).toBe(lista.length); // nenhuma repetida
      // Marcada cancelada pelo gestor, sai da conferência (volta a aparecer só se estiver entre as 50 mais novas).
      await ctrl.cancelar(usuario(), antiga, {});
      expect((await ctrl.listar(usuario())).some((p: any) => p.id === antiga)).toBe(false);
    } finally {
      await largarSemVenda([antiga]);
      await q(`delete from pagamento_tef where id = any($1::uuid[])`, [novas.map((n: any) => n.id)]);
    }
  });

  it('FIN-R12 (I1): a aba do PDV antigo — chave sem parcela, sem chave ou só a comanda → 409 TEF_TELA_ANTIGA, nada criado; a chave que JÁ existe devolve a mesma', async () => {
    const antes = Number((await q(`select count(*)::int as n from pagamento_tef where tenant_id = $1`, [T]))[0].n);
    for (const corpo of [
      { valor: 25.9, forma: 'debito', chave: `chave-antiga-${randomUUID().slice(0, 8)}` },
      { valor: 25.9, forma: 'debito' },
      { valor: 25.9, forma: 'debito', comandaId: randomUUID() },
    ]) {
      const erro: any = await ctrl.criar(usuario(), caixaA, corpo).catch((e: any) => e);
      expect(erro?.getStatus?.()).toBe(409);
      expect(erro.getResponse()).toMatchObject({ code: 'TEF_TELA_ANTIGA' });
    }
    expect(Number((await q(`select count(*)::int as n from pagamento_tef where tenant_id = $1`, [T]))[0].n)).toBe(antes);
    // A repetição da chave de uma cobrança que já existe (criada antes) devolve a mesma, como sempre.
    const chave = `chave-antiga-${randomUUID().slice(0, 8)}`;
    const id = uuidDeChave('pagamento-tef', T, chave);
    await q(`insert into pagamento_tef (id, tenant_id, unidade_id, valor, forma, status) values ($1, $2, $3, 25.9, 'debito', 'cancelado')`, [id, T, lojaA]);
    await expect(ctrl.criar(usuario(), caixaA, { valor: 25.9, forma: 'debito', chave })).resolves.toMatchObject({ id, repetida: true });
  });

  it('FIN-R12 (I2): a sem venda nunca entra — nem pela aba antiga (auto-vínculo), nem mandada, nem pelo vínculo depois', async () => {
    // De OUTRA loja (para não parar a loja A pelo I3): a regra I2 sozinha.
    const doRio = await semVenda({ loja: lojaRio, valor: 45.9 });
    const venda = randomUUID();
    try {
      // A aba antiga (sem a aprovação na venda): a do mesmo valor não é pega — cai no TEF_EXIGE_MAQUININHA.
      const auto: any = await venda_([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito }], venda).catch((e: any) => e);
      expect(auto?.getResponse?.()).toMatchObject({ code: 'TEF_EXIGE_MAQUININHA' });
      // Mandada explicitamente: 409, nada gravado.
      const mandada: any = await venda_([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito, tefPagamentoId: doRio }], venda).catch((e: any) => e);
      expect(mandada?.getResponse?.()).toMatchObject({ code: 'TEF_DE_OUTRA_VENDA', details: { cobranca: { id: doRio } } });
      // Pelo vínculo depois da venda: 409 com o motivo.
      const rDinheiro: any = await venda_([{ forma: 'Dinheiro', valor: 45.9, formaPagamentoId: dinheiro }], venda);
      const vinculo: any = await ctrl.vincular(usuario(), doRio, { comandaId: rDinheiro.comandaId }).catch((e: any) => e);
      expect(vinculo?.getResponse?.()).toMatchObject({ code: 'TEF_COBRANCA_SEM_VENDA' });
      expect(await situacao(doRio)).toEqual({ status: 'aprovado', comanda_id: null });
    } finally {
      await largarSemVenda([doRio]);
    }
  });

  it('FIN-R12-02: o vínculo depois da venda com a chave mudando no meio (duas conexões, V72) → 409; a linha nunca fica com a chave de uma venda e a comanda de outra', async () => {
    const vendaB = randomUUID();
    const rB: any = await venda_([{ forma: 'Dinheiro', valor: 45.9, formaPagamentoId: dinheiro }], vendaB);
    const [{ id: c }] = await q(
      `insert into pagamento_tef (tenant_id, unidade_id, valor, forma, status, criado_por_id, chave_venda, parcela) values ($1, $2, 45.9, 'debito', 'aprovado', $3, $4, 0) returning id`,
      [T, lojaA, ator, vendaB],
    );
    const vendaA = randomUUID();
    const conexao = await pool.connect();
    try {
      // A outra conexão muda a venda da linha e segura a mudança (o "adotar" que a rodada 11 ainda tinha).
      await conexao.query('begin');
      await conexao.query(`update pagamento_tef set chave_venda = $1 where id = $2`, [vendaA, c]);
      const eu = (await conexao.query('select pg_backend_pid() as pid')).rows[0].pid;
      const vinculo = ctrl.vincular(usuario(), c, { comandaId: rB.comandaId });
      vinculo.catch(() => undefined);
      let presas = 0;
      for (let i = 0; i < 400 && presas < 1; i++) {
        presas = (await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [eu]))[0].n;
        if (presas < 1) await new Promise((r) => setTimeout(r, 25));
      }
      expect(presas).toBeGreaterThanOrEqual(1); // o vínculo está preso atrás da mudança
      await conexao.query('commit');
      const erro: any = await vinculo.catch((e: any) => e);
      expect(erro?.getStatus?.()).toBe(409);
      expect(erro.getResponse()).toMatchObject({ code: 'TEF_DE_OUTRA_VENDA' });
    } finally {
      await conexao.query('rollback').catch(() => undefined);
      conexao.release();
    }
    expect((await q(`select chave_venda, comanda_id from pagamento_tef where id = $1`, [c]))[0]).toEqual({ chave_venda: vendaA, comanda_id: null });
    await q(`update pagamento_tef set status = 'cancelado' where id = $1`, [c]);
  });

  it('FIN-R12-02: o vínculo NA venda com a chave mudando no meio (duas conexões, V72) → 409, nada gravado; nunca chave de uma e comanda de outra', async () => {
    const vendaA = randomUUID();
    const daA = await aprovada(45.9, '12021', vendaA);
    const vendaX = randomUUID();
    const conexao = await pool.connect();
    let fechamento!: Promise<any>;
    try {
      await conexao.query('begin');
      await conexao.query(`update pagamento_tef set chave_venda = $1 where id = $2`, [vendaX, daA]);
      const eu = (await conexao.query('select pg_backend_pid() as pid')).rows[0].pid;
      fechamento = venda_([{ forma: 'Débito', valor: 45.9, formaPagamentoId: debito, tefPagamentoId: daA }], vendaA);
      fechamento.catch(() => undefined);
      let presas = 0;
      for (let i = 0; i < 400 && presas < 1; i++) {
        presas = (await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [eu]))[0].n;
        if (presas < 1) await new Promise((r) => setTimeout(r, 25));
      }
      expect(presas).toBeGreaterThanOrEqual(1); // a venda está presa atrás da mudança, na trava da linha
      await conexao.query('commit');
    } finally {
      await conexao.query('rollback').catch(() => undefined);
      conexao.release();
    }
    const erro: any = await fechamento.catch((e: any) => e);
    expect(erro?.getStatus?.()).toBe(409);
    expect(erro.getResponse()).toMatchObject({ code: 'TEF_DE_OUTRA_VENDA' });
    expect(await comandasDa(vendaA)).toBe(0);
    expect((await q(`select chave_venda, comanda_id from pagamento_tef where id = $1`, [daA]))[0]).toEqual({ chave_venda: vendaX, comanda_id: null });
    await q(`update pagamento_tef set status = 'cancelado' where id = $1`, [daA]);
  });

  it('FIN-R11-01 (matriz): a cobrança AINDA na maquininha (pendente) bloqueia trocar aquela parte para outro meio', async () => {
    const venda = randomUUID();
    try {
      const vinte: any = await cobrar(`${venda}:p0:abaUm001`, 20);
      await aprovar(vinte.id, '11031');
      const resto: any = await cobrar(`${venda}:p1:abaDois02`); // a outra aba cobrando — sem resposta ainda
      const erro: any = await vendaDividida(venda, [
        { forma: 'Débito', valor: 20, formaPagamentoId: debito, tefPagamentoId: vinte.id },
        { forma: 'Dinheiro', valor: 25.9, formaPagamentoId: dinheiro },
      ]).catch((e: any) => e);
      expect(erro?.getResponse?.()).toMatchObject({ code: 'TEF_COBRANCA_EM_CURSO', details: { cobrancas: [{ id: resto.id, status: 'pendente' }] } });
      expect(await situacao(vinte.id)).toEqual({ status: 'aprovado', comanda_id: null });
    } finally {
      await cancelarDaVenda(venda);
    }
  });

  it('FIN-R11 (matriz — venda fechando JUNTO de uma cobrança nova da 2ª aba): nunca as duas passam (V72)', async () => {
    const venda = randomUUID();
    const original = (Client.prototype as any).query;
    try {
      const vinte: any = await cobrar(`${venda}:p0:abaUm001`, 20);
      await aprovar(vinte.id, '11051');
      const resto: any = await cobrar(`${venda}:p1:abaUm002`);
      await aprovar(resto.id, '11052');
      // A barreira segura o fechamento DEPOIS da conferência das cobranças (na gravação das partes): a 2ª aba pede a parcela 1 com
      // outro valor (outra divisão) nesse meio. Solta quando a cobrança terminou (o defeito: ela não espera) ou ficou PRESA atrás da
      // conexão do fechamento (a correção — pela `pg_blocking_pids` dela).
      const naBarreira: number[] = [];
      let soltar!: () => void;
      const solta = new Promise<void>((r) => (soltar = r));
      (Client.prototype as any).query = function (this: any, ...args: any[]) {
        const texto = typeof args[0] === 'string' ? args[0] : String(args[0]?.text ?? '');
        if (!/^\s*insert\s+into\s+"comanda_pagamento"/i.test(texto) || naBarreira.length) return original.apply(this, args);
        naBarreira.push(this.processID);
        const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
        const p = solta.then(() => original.apply(this, args));
        if (!cb) return p;
        p.then((r: any) => cb(null, r), (e: any) => cb(e));
        return undefined;
      };
      let fechamento!: Promise<any>;
      let cobranca!: Promise<any>;
      try {
        fechamento = vendaDividida(venda, [
          { forma: 'Débito', valor: 20, formaPagamentoId: debito, tefPagamentoId: vinte.id },
          { forma: 'Débito', valor: 25.9, formaPagamentoId: debito, tefPagamentoId: resto.id },
        ]);
        fechamento.catch(() => undefined);
        for (let i = 0; i < 400 && !naBarreira.length; i++) await new Promise((r) => setTimeout(r, 25));
        expect(naBarreira.length).toBe(1);
        let terminou = false;
        cobranca = cobrar(`${venda}:p2:abaDois03`, 5);
        cobranca.then(() => (terminou = true), () => (terminou = true));
        let atras = 0;
        for (let i = 0; i < 400 && !terminou && atras < 1; i++) {
          await new Promise((r) => setTimeout(r, 25));
          atras = (await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [naBarreira[0]]))[0].n;
        }
        expect(terminou || atras >= 1).toBe(true);
      } finally {
        soltar();
        (Client.prototype as any).query = original;
      }
      const [f, c] = await Promise.allSettled([fechamento, cobranca]);
      // Uma das duas passou; a outra foi recusada — nunca a venda fechada COM uma cobrança nova dela na maquininha.
      expect([f.status, c.status].sort()).toEqual(['fulfilled', 'rejected']);
      if (f.status === 'fulfilled') expect((c as PromiseRejectedResult).reason?.getResponse?.()).toMatchObject({ code: 'VENDA_JA_REGISTRADA' });
      expect(await soltasDaVenda(venda)).toBe(0);
      expect((await aptasPorParcela(venda)).filter((x) => x.parcela === 2)).toHaveLength(f.status === 'fulfilled' ? 0 : 1);
    } finally {
      (Client.prototype as any).query = original;
      await cancelarDaVenda(venda);
    }
  });

  it.each([
    ['virada do ano', '2027-01-01T03:30:00Z', '2026-12-31', '2027-01-01'],
    ['virada do mês', '2026-12-01T03:30:00Z', '2026-11-30', '2026-12-01'],
  ])('FIN-R5-08: totem às 23h30 em Manaus na %s (%s UTC) — as duas parcelas na data da LOJA (Manaus %s, Rio %s)', async (_n, instante, diaManaus, diaRio) => {
    jest.useFakeTimers({
      now: new Date(instante),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
    try {
      for (const [loja, totem, dia] of [
        [lojaA, totemA, diaManaus],
        [lojaRio, totemRio, diaRio],
      ]) {
        const r: any = await vendas.venderTotem(T, { unidadeId: loja, equipamentoId: totem }, {
          idempotencyKey: randomUUID(),
          itens: [{ codigoPdv: 'L4590', quantidade: 1 }],
          pagamentos: [
            { forma: 'pix', valor: 22.95 },
            { forma: 'credito', valor: 22.95 },
          ],
          plataforma: 'GoGeM Totem',
        } as any);
        const dias = await q(`select to_char(data, 'YYYY-MM-DD') as d from lancamento_caixa where comanda_id = $1 order by forma`, [r.comandaId]);
        expect(dias).toEqual([{ d: dia }, { d: dia }]);
      }
    } finally {
      jest.useRealTimers();
    }
  });
});
