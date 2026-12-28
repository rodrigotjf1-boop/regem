import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';
import { PixTransferidoService } from './pix-transferido.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { VendasService } from '../vendas/vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CAIXA QUE BATE E O PIX TRANSFERIDO (27/12/2026; protótipo `mockups/regem-caixa-que-bate.html`), contra Postgres (TEST_PG_URL): o
// fechamento com um total só da maquininha, a venda registrada numa forma e paga em outra, o Pix que vai direto para a conta do dono
// (fora da conta do turno, com a conferência gravada) e a lista em que ele responde.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('caixa-que-bate-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const VISTA = { viuComprovante: true, donoConfirmou: false };

descrever('o caixa que bate e o Pix transferido (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows;
  const auditados: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditados.push(e) } as any;
  const papeis: any[] = [];
  const financeiro = new FinanceiroService(db, auditoria, { imprimirCupomCaixa: async (...a: any[]) => (papeis.push(a), { enfileirados: 1, aviso: null }) } as any);
  const eventos = new EventEmitter2();
  const vendas = new VendasService(db, auditoria, eventos, new ProducaoPedidoService(db, auditoria, eventos), new FiscalService(db, auditoria), {} as any);
  const lista = new PixTransferidoService(db, auditoria);
  const relatorios = new (RelatoriosService as any)(db) as RelatoriosService;
  const T = randomUUID();
  const OUTRA = randomUUID();
  let loja: string;
  let ana: string;
  let bia: string;
  let produto: string;
  const presidente = () => ({ tenantId: T, colaboradorId: ana, categoria: 'presidente' }) as any;

  const turno = async (nome: string) => {
    const [{ id: terminal }] = await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'pdv', $3, $4) returning id`, [T, loja, nome, randomUUID()]);
    const s: any = await financeiro.abrirSessao(T, bia, { terminalId: terminal, valorAbertura: 0 });
    return { terminal, sessao: s.id as string };
  };
  const entrou = (sessao: string, forma: string, valor: number) =>
    q(`insert into lancamento_caixa (tenant_id, unidade_id, sessao_id, tipo, valor, categoria, forma, data) values ($1, $2, $3, 'entrada', $4, 'venda', $5, current_date)`, [T, loja, sessao, valor, forma]);
  const fechar = (x: { terminal: string; sessao: string }, dto: any) =>
    financeiro.fecharSessao(T, bia, 'execucao', { terminalId: x.terminal, sessaoId: x.sessao, ...dto }) as Promise<any>;
  const balcao = (terminal: string, pagamentos: any[]) =>
    vendas.vendaBalcao(T, bia, 'execucao', { itens: [{ produtoId: produto, quantidade: 1 }], pagamentos, unidadeId: loja } as any, terminal) as Promise<any>;
  const lancamentos = (comanda: string) =>
    q(`select tipo, forma, valor::float8 as valor, conferencia, sessao_id is not null as no_turno from lancamento_caixa where comanda_id = $1 order by created_at, valor`, [comanda]);

  beforeAll(async () => {
    // Tabelas só da nuvem que a venda consulta (servidor da loja ligado?) e que o banco do CI, montado como loja, não tem.
    const criar = (s: string) => pool.query(s).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e;
    });
    await criar(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid,
                   unidade_id uuid, recebido_em timestamptz not null default now())`);
    await criar(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
                   ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
                   disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
                   recebido_em timestamptz not null default now())`);
    await q(comTravaDaEmpresa(readFileSync(join(__dirname, '../../../../database/migrations/639_pix_transferido_resposta.sql'), 'utf8')));
    await q(`insert into empresa (id, nome) values ($1, 'teste caixa que bate'), ($2, 'teste outra empresa')`, [T, OUTRA]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [T]);
    const pessoa = async (nome: string, categoria: string) => {
      const [{ id: f }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [T, `Função ${categoria}`, categoria]);
      return (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, $2, $3) returning id`, [T, nome, f]))[0].id as string;
    };
    ana = await pessoa('Ana', 'presidente');
    bia = await pessoa('Bia', 'execucao');
    [{ id: produto }] = await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, 'X-burguer', 80) returning id`, [T]);
    await financeiro.listarFormasPagamento(T); // semeia o cadastro padrão
    await financeiro.criarFormaPagamento(T, { nome: 'Voucher', tipo: 'vr' });
  });
  afterAll(async () => {
    for (const t of ['pix_transferido_resposta', 'ocorrencia', 'tipo_ocorrencia', 'producao_pedido', 'comanda_pagamento', 'comanda_item', 'lancamento_caixa', 'comanda', 'mesa', 'pedido_externo', 'caixa_sessao', 'forma_pagamento', 'equipamento', 'entitlement', 'produto', 'colaborador', 'funcao', 'unidade'])
      await pool.query(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await pool.query(`delete from empresa where id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await pool.end();
  });

  // ── O fechamento ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('um total só da maquininha: compara com cartão, Pix e vale juntos, e diz que o turno bateu no total, sem ocorrência', async () => {
    const x = await turno('Caixa um total');
    for (const [forma, valor] of [['Dinheiro', 900], ['Cartão de crédito', 200], ['Pix', 450], ['Voucher', 50]] as const) await entrou(x.sessao, forma, valor);
    const antes = (await q(`select count(*)::int as n from ocorrencia where tenant_id = $1`, [T]))[0].n;
    const r = await fechar(x, { maquininhaJunta: true, valoresInformados: { dinheiro: 850, maquininha: 750 } });
    expect(r.diferenca).toBe(0);
    expect(r.diferencaPorForma).toEqual({ dinheiro: -50, maquininha: 50 });
    expect(r.trocaEntreFormas).toEqual({ registradoEm: 'Dinheiro', pagoEm: 'Maquininha', valor: 50 });
    expect((await q(`select count(*)::int as n from ocorrencia where tenant_id = $1`, [T]))[0].n).toBe(antes);
    const [g] = await q(`select esperado_por_forma as e, valores_informados as i from caixa_sessao where id = $1`, [x.sessao]);
    expect(g).toEqual({ e: { dinheiro: 900, maquininha: 700 }, i: { dinheiro: 850, maquininha: 750 } });
    // O verificador refaz a conta pelo livro e bate com o que foi gravado junto.
    expect(await financeiro.reconciliarSessao(T, x.sessao, ana)).toMatchObject({ ok: true });
  });

  it('o total da maquininha ao lado de uma forma dela contaria duas vezes: recusado, e o turno segue aberto', async () => {
    const x = await turno('Caixa em dobro');
    await expect(fechar(x, { maquininhaJunta: true, valoresInformados: { maquininha: 750, cartao: 200 } })).rejects.toMatchObject({ status: 400 });
    await expect(fechar(x, { maquininhaJunta: 'sim', valoresInformados: { maquininha: 750 } })).rejects.toMatchObject({ status: 400 });
    expect((await q(`select status from caixa_sessao where id = $1`, [x.sessao]))[0].status).toBe('aberta');
    await fechar(x, { valoresInformados: { dinheiro: 0 } });
  });

  it('o turno antigo com o total em "Cartão" ganha a leitura na lista, e o que foi gravado não muda', async () => {
    const x = await turno('Caixa antigo');
    for (const [forma, valor] of [['Dinheiro', 900], ['Cartão de crédito', 200], ['Pix', 450], ['Voucher', 50]] as const) await entrou(x.sessao, forma, valor);
    await fechar(x, { valoresInformados: { dinheiro: 850, cartao: 750 }, semContar: ['pix', 'voucher'] });
    const f: any = ((await financeiro.fechamentos(T)) as any[]).find((l) => l.id === x.sessao);
    expect(f.leitura).toEqual({
      juntas: ['Cartão', 'Pix', 'voucher'], contado: 750, esperadoSoCartao: 200, esperadoJunto: 700, diferenca: 0, diferencaDaMaquininha: 50, diferencaDasOutras: -50,
    });
    expect(f).not.toHaveProperty('valoresInformados');
    expect(f.diferencaPorForma).toMatchObject({ cartao: 550, dinheiro: -50 });
  });

  // ── O cadastro ────────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('antes de o dono ligar a forma, ninguém recebe nela', async () => {
    const x = await turno('Caixa sem a forma');
    await expect(balcao(x.terminal, [{ forma: 'Pix transferido', valor: 80, conferencia: VISTA }])).rejects.toMatchObject({ response: { code: 'PIX_TRANSFERIDO_DESLIGADO' } });
    await fechar(x, { valoresInformados: { dinheiro: 0 } });
  });

  it('só o presidente liga e religa o Pix transferido; nenhuma outra forma leva o nome dele; ele nunca vai ao cardápio', async () => {
    await expect(financeiro.criarFormaPagamento(T, { nome: 'Pix transferido', tipo: 'outro' }, 'presidente')).rejects.toMatchObject({ status: 400 });
    await expect(financeiro.criarFormaPagamento(T, { tipo: 'pix_transferido' }, 'gerente')).rejects.toMatchObject({ status: 403 });
    await expect(financeiro.criarFormaPagamento(T, { tipo: 'pix_transferido', cardapio: true }, 'presidente')).rejects.toMatchObject({ status: 400 });
    const f: any = await financeiro.criarFormaPagamento(T, { tipo: 'pix_transferido', obs: '(21) 90000-0000' }, 'presidente');
    expect(f).toMatchObject({ nome: 'Pix transferido', tipo: 'pix_transferido', cardapio: false });
    // A segunda criação acha a mesma: a empresa tem uma só.
    expect(await financeiro.criarFormaPagamento(T, { tipo: 'pix_transferido', obs: '(21) 90000-0000' }, 'presidente')).toMatchObject({ id: f.id, repetido: true });
    for (const dto of [{ nome: 'Pix do dono' }, { tipo: 'pix' }, { cardapio: true }]) await expect(financeiro.atualizarFormaPagamento(T, f.id, dto, 'presidente')).rejects.toMatchObject({ status: 400 });
    // Trocar a chave é trocar a conta em que o dinheiro cai.
    await expect(financeiro.atualizarFormaPagamento(T, f.id, { obs: '(21) 91111-1111' }, 'gerente')).rejects.toMatchObject({ status: 403 });
    await financeiro.setFormaPagamentoAtiva(T, f.id, false, 'gerente');
    await expect(financeiro.setFormaPagamentoAtiva(T, f.id, true, 'gerente')).rejects.toMatchObject({ status: 403 });
    await expect(financeiro.atualizarFormaPagamento(T, f.id, { ativo: true }, 'gerente')).rejects.toMatchObject({ status: 403 });
    expect(await financeiro.setFormaPagamentoAtiva(T, f.id, true, 'presidente')).toMatchObject({ ativo: true });
    // Remover levaria junto a aba com o que o dono ainda precisa conferir: desliga-se, não se remove. A outra empresa nem fica sabendo dela.
    await expect(financeiro.removerFormaPagamento(T, f.id)).rejects.toMatchObject({ status: 400, message: expect.stringContaining('Desative a forma.') });
    await expect(financeiro.removerFormaPagamento(OUTRA, f.id)).rejects.toMatchObject({ status: 400, message: 'Forma não encontrada.' });
    expect(await financeiro.listarFormasPagamento(T)).toContainEqual(expect.objectContaining({ id: f.id, ativo: true }));
  });

  // ── Receber ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('no balcão, dividido: a parte em Pix transferido fica no turno com a conferência, fora da conta e da contagem', async () => {
    const x = await turno('Caixa pix transferido');
    // Sem o comprovante visto, nada é gravado: nem a venda.
    const vendasAntes = (await q(`select count(*)::int as n from comanda where tenant_id = $1`, [T]))[0].n;
    await expect(balcao(x.terminal, [{ forma: 'Dinheiro', valor: 30 }, { forma: 'Pix transferido', valor: 50 }])).rejects.toMatchObject({ response: { code: 'PIX_TRANSFERIDO_SEM_CONFERENCIA' } });
    expect((await q(`select count(*)::int as n from comanda where tenant_id = $1`, [T]))[0].n).toBe(vendasAntes);

    const v = await balcao(x.terminal, [{ forma: 'Dinheiro', valor: 30 }, { forma: 'Pix transferido', valor: 50, conferencia: { ...VISTA, pagador: 'Marina de Teste' } }]);
    expect(await lancamentos(v.comandaId)).toEqual([
      { tipo: 'entrada', forma: 'Dinheiro', valor: 30, conferencia: null, no_turno: true },
      { tipo: 'entrada', forma: 'Pix transferido', valor: 50, conferencia: VISTA, no_turno: true },
    ]);
    // Quem pagou vira o nome da venda, e nunca fica no livro do caixa.
    expect((await q(`select cliente from comanda where id = $1`, [v.comandaId]))[0].cliente).toBe('Marina de Teste');

    const caixa: any = await financeiro.caixaAtual(T, 'pdv', x.terminal);
    expect(caixa.formasParaContar.map((f: any) => f.chave)).not.toContain('pix_transferido');
    expect(caixa.foraDoCaixa).toEqual([{ chave: 'pix_transferido', rotulo: 'Pix transferido', vendas: 1, valor: null }]);
    await expect(fechar(x, { valoresInformados: { dinheiro: 30, pix_transferido: 50 } })).rejects.toMatchObject({ status: 400 });
    const r = await fechar(x, { valoresInformados: { dinheiro: 30, cartao: 0, pix: 0, voucher: 0, vr: 0 } });
    expect(r.diferenca).toBe(0);
    expect(r.diferencaPorForma).not.toHaveProperty('pix_transferido');
    expect(r.foraDoCaixa).toEqual([{ chave: 'pix_transferido', rotulo: 'Pix transferido', vendas: 1, valor: 50 }]);
    expect(papeis[papeis.length - 1]).toEqual(expect.arrayContaining([expect.objectContaining({ foraDoCaixa: r.foraDoCaixa })]));
    const d: any = await relatorios.turnoDetalhe(T, x.sessao, true);
    expect(d.foraDoCaixa).toEqual([{ forma: 'Pix transferido', chave: 'pix_transferido', qtd: 1, total: 50 }]);
    expect(d.porForma.map((f: any) => f.chave)).toEqual(['dinheiro']);
    // Na lista dos fechamentos também, e só neste turno.
    const lidos = (await financeiro.fechamentos(T)) as any[];
    expect(lidos.find((l) => l.id === x.sessao).foraDoCaixa).toEqual(r.foraDoCaixa);
    expect(lidos.filter((l) => l.foraDoCaixa.length).map((l) => l.id)).toEqual([x.sessao]);
  });

  it('na comanda: sem a conferência não fecha; com ela, entra direto, e o nome que a comanda já tem fica', async () => {
    const x = await turno('Caixa comanda');
    const c: any = await vendas.abrirComanda(T, bia, { cliente: 'Rui de Teste', unidadeId: loja });
    await vendas.adicionarItem(T, bia, c.id, { produtoId: produto, quantidade: 1 } as any);
    await expect(vendas.fecharComanda(T, bia, 'execucao', c.id, { forma: 'Pix transferido' }, x.terminal)).rejects.toMatchObject({ response: { code: 'PIX_TRANSFERIDO_SEM_CONFERENCIA' } });
    expect((await q(`select status from comanda where id = $1`, [c.id]))[0].status).toBe('aberta');
    await vendas.fecharComanda(T, bia, 'execucao', c.id, { forma: 'Pix transferido', conferencia: { ...VISTA, donoConfirmou: true, pagador: 'Outro Nome' } }, x.terminal);
    expect(await lancamentos(c.id)).toEqual([{ tipo: 'entrada', forma: 'Pix transferido', valor: 80, conferencia: { viuComprovante: true, donoConfirmou: true }, no_turno: true }]);
    expect((await q(`select cliente from comanda where id = $1`, [c.id]))[0].cliente).toBe('Rui de Teste');
    await fechar(x, { valoresInformados: { dinheiro: 0 } });
  });

  // ── A lista do dono ───────────────────────────────────────────────────────────────────────────────────────────────────────

  it('a lista: quem espera, o que já foi confirmado na hora, a venda cancelada que pede a devolução e a outra empresa que não vê nada', async () => {
    const l = await lista.listar(T, null);
    expect(l.contagem).toEqual({ esperando: 1, confirmado: 1, nao_caiu: 0, todos: 2 });
    expect(l.totalCentavos).toBe(13_000);
    expect(l.linhas.map((x) => [x.situacao, x.valorCentavos, x.cliente, x.recebidoPor, x.loja, x.versao])).toEqual([
      ['confirmado', 8_000, 'Rui de Teste', 'Bia', 'Loja Centro', 0],
      ['esperando', 5_000, 'Marina de Teste', 'Bia', 'Loja Centro', 0],
    ]);
    expect(l.linhas[1].onde).toMatch(/^Balcão, senha \d+$/);
    expect((await lista.listar(OUTRA, null)).linhas).toEqual([]);
    expect((await lista.listar(T, randomUUID())).linhas).toEqual([]);
  });

  it('a resposta: grava sobre o que a tela mostrou; a tela que ficou para trás e a empresa errada são recusadas', async () => {
    const [confirmado, esperando] = (await lista.listar(T, null)).linhas;
    for (const ruim of [{}, { resposta: 'talvez', versao: 0 }, { resposta: 'caiu' }, { resposta: 'caiu', versao: '0' }]) await expect(lista.responder(presidente(), esperando.id, ruim)).rejects.toMatchObject({ status: 400 });
    await expect(lista.responder({ ...presidente(), tenantId: OUTRA }, esperando.id, { resposta: 'caiu', versao: 0 })).rejects.toMatchObject({ status: 404 });
    await expect(lista.responder(presidente(), 'x', { resposta: 'caiu', versao: 0 })).rejects.toMatchObject({ status: 404 });
    expect(await lista.responder(presidente(), esperando.id, { resposta: 'nao_caiu', versao: 0 })).toMatchObject({ situacao: 'nao_caiu', versao: 1 });
    expect(auditados[auditados.length - 1]).toMatchObject({ acao: 'pix_transferido_nao_caiu', atorId: ana, entidadeId: esperando.id, detalhe: { antes: 'esperando', depois: 'nao_caiu' } });
    // Duas telas abertas: a segunda ainda mostra "esperando".
    await expect(lista.responder(presidente(), esperando.id, { resposta: 'caiu', versao: 0 })).rejects.toMatchObject({ response: { code: 'PIX_TRANSFERIDO_MUDOU', details: { linha: { situacao: 'nao_caiu', versao: 1 } } } });
    expect(await lista.responder(presidente(), esperando.id, { resposta: 'caiu', versao: 1 })).toMatchObject({ situacao: 'confirmado', versao: 2 });
    await expect(lista.responder(presidente(), confirmado.id, { resposta: 'devolvido', versao: 0 })).rejects.toMatchObject({ status: 409 });
  });

  it('a venda cancelada depois: a gaveta não muda, e a lista pede a devolução até o dono marcar "Já devolvi"', async () => {
    const x = await turno('Caixa cancelada');
    const v = await balcao(x.terminal, [{ forma: 'Pix transferido', valor: 80, conferencia: { ...VISTA, donoConfirmou: true } }]);
    await vendas.cancelar(T, ana, 'presidente', v.comandaId, { motivo: 'desistiu', reaproveitado: true }, x.terminal);
    expect((await lancamentos(v.comandaId)).map((l) => [l.tipo, l.forma, l.conferencia !== null])).toEqual([['entrada', 'Pix transferido', true], ['saida', 'Pix transferido', false]]);
    const linha = (await lista.listar(T, null)).linhas.find((l) => l.situacao === 'devolver')!;
    expect(linha).toMatchObject({ valorCentavos: 8_000, grupo: 'esperando', versao: 0 });
    expect(await lista.responder(presidente(), linha.id, { resposta: 'devolvido', versao: 0 })).toMatchObject({ situacao: 'devolvido', versao: 1 });
    expect((await lista.listar(T, null)).totalCentavos).toBe(13_000); // o que voltou ao cliente não soma
    const r = await fechar(x, { valoresInformados: { dinheiro: 0, cartao: 0, pix: 0, voucher: 0, vr: 0 } });
    expect(r.diferenca).toBe(0);
  });
});
