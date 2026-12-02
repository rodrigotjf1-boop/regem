import { randomUUID } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { uuidDeChave } from '../../common/id-deterministico';
import { TefService } from './tef.service';
import { TefController } from './tef.controller';
import { TAMANHO_DO_NSU, textoNormalizado } from './porta-do-tef';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PORTA DO TEF ACEITA SÓ O QUE A TELA E O AGENTE MANDAM — auditoria do Financeiro, rodada 13 (01/12/2026):
//  • FIN-R13-01: a cobrança SEM VENDA pendente liberava a loja sem o gestor — (a) o tempo esgotado do PDV, (b) o cancelamento manual
//    de quem não é gestor, (c) o agente reservava e o "negado" a tirava das aptas.
//  • FIN-R13-02: a criação aceitava `comandaId` junto da chave da parcela (a chave da venda A e a comanda B na mesma linha).
//  • A CLASSE: cada rota e cada campo do TEF lado a lado com o que o PDV, o painel e o agente mandam; o resto é recusado antes de
//    gravar (a tabela em `docs/tef-porta.md`). Uma linha de teste por recusa, e os fluxos legítimos passando.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('tef-porta-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('a porta do TEF aceita só o que a tela e o agente mandam — rodada 13 (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const T2 = randomUUID(); // outra empresa
  const svc = new TefService(db, { registrar: async () => undefined } as any);
  const ctrl = new TefController(svc) as any; // `as any`: a spec também roda contra o código antigo (a prova de que falhava)
  const caixa = { tenantId: T, colaboradorId: randomUUID(), categoria: 'execucao' } as any;
  const gerente = { tenantId: T, colaboradorId: randomUUID(), categoria: 'gerente' } as any;
  let lojaA: string;
  let lojaB: string;
  let lojaApagada: string;
  let lojaDeOutra: string;
  let caixaA: string; // o terminal de PDV da loja A
  let agente: any; // o agente TEF da loja A
  const chaveDaParcela = (parte = 0) => `${randomUUID()}:p${parte}:${randomUUID().slice(0, 8)}`;
  const situacao = async (id: string) =>
    (await q(`select status, comanda_id, chave_venda, nsu from pagamento_tef where id = $1`, [id]))[0];
  const quantas = async () => Number((await q(`select count(*)::int as n from pagamento_tef where tenant_id = $1`, [T]))[0].n);
  /** A cobrança SEM VENDA (de antes da mig 535): a chave da venda e a comanda nulas. */
  const semVenda = async (status = 'pendente', o: { id?: string; provedor?: string } = {}) =>
    (await q(
      `insert into pagamento_tef (id, tenant_id, unidade_id, valor, forma, status, provedor)
       values (coalesce($1::uuid, gen_random_uuid()), $2, $3, 25.90, 'debito', $4, $5) returning id`,
      [o.id ?? null, T, lojaA, status, o.provedor ?? 'mock'],
    ))[0].id as string;
  /** A cobrança MODERNA: nasce com a venda e a parcela. */
  const moderna = async (status = 'pendente', provedor = 'mock') =>
    (await q(
      `insert into pagamento_tef (tenant_id, unidade_id, valor, forma, status, provedor, chave_venda, parcela)
       values ($1, $2, 45.90, 'debito', $3, $4, gen_random_uuid()::text, 0) returning id`,
      [T, lojaA, status, provedor],
    ))[0].id as string;
  /** O erro HTTP de uma chamada: a situação e o código. A chamada pode recusar antes da promessa (o controller confere na hora). */
  const recusa = async (p: Promise<any> | (() => any)) => {
    const e: any = await (typeof p === 'function' ? Promise.resolve().then(p) : p).then(
      () => null,
      (x: any) => x,
    );
    if (!e) return { status: 'passou' };
    const r = e.getResponse?.();
    return { status: e.getStatus?.() ?? 'sem status', code: typeof r === 'object' ? r?.code : undefined };
  };
  /** Larga as sem venda do teste (para não parar os outros testes da loja A). */
  const largar = (ids: string[]) => q(`update pagamento_tef set status = 'cancelado' where id = any($1::uuid[])`, [ids]);

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste porta do TEF'), ($2, 'outra empresa')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    [{ id: lojaApagada }] = await q(`insert into unidade (tenant_id, nome, deleted_at) values ($1, 'Fechada', now()) returning id`, [T]);
    [{ id: lojaDeOutra }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Da outra') returning id`, [T2]);
    [{ id: caixaA }] = await q(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1, $2, 'pdv', 'Caixa A', $3, true) returning id`,
      [T, lojaA, randomUUID()],
    );
    agente = { tenantId: T, unidadeId: lojaA, equipamentoId: randomUUID(), token: 'x' };
    await q(`insert into tef_config (tenant_id, unidade_id, ativo, provedor) values ($1, null, true, 'mock')`, [T]);
  });
  afterAll(async () => {
    for (const t of ['pagamento_tef', 'comanda', 'tef_config', 'equipamento', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T, T2]]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[T, T2]]).catch(() => undefined);
    await pool.end();
  });

  // ===== FIN-R13-01 =====

  it('FIN-R13-01 (a): a repetição de uma chave antiga devolve a sem venda pendente, e o tempo esgotado do PDV NÃO a cancela — a loja segue parada', async () => {
    const chaveAntiga = `antiga-${randomUUID().slice(0, 12)}`; // a chave da aba de antes (sem a parcela)
    const id = await semVenda('pendente', { id: uuidDeChave('pagamento-tef', T, chaveAntiga) });
    try {
      const repetida: any = await ctrl.criar(caixa, caixaA, { valor: 25.9, forma: 'debito', chave: chaveAntiga });
      expect(repetida).toMatchObject({ id, status: 'pendente', repetida: true });
      const r: any = await ctrl.cancelar(caixa, id, { soPendente: true });
      expect(r).toMatchObject({ cancelado: false, status: 'pendente', semVenda: true });
      expect((await situacao(id)).status).toBe('pendente');
      // E a loja continua parada: a cobrança nova para com a lista.
      expect(await recusa(ctrl.criar(caixa, caixaA, { valor: 10, forma: 'debito', chave: chaveDaParcela() }))).toEqual({
        status: 409,
        code: 'TEF_COBRANCA_SEM_VENDA',
      });
    } finally {
      await largar([id]);
    }
  });

  it('FIN-R13-01 (b): o cancelamento manual de quem não é gestor recusa a sem venda (403); o gestor marca cancelada', async () => {
    const id = await semVenda('pendente');
    try {
      expect(await recusa(ctrl.cancelar(caixa, id, {}))).toMatchObject({ status: 403 });
      expect((await situacao(id)).status).toBe('pendente');
      await expect(ctrl.cancelar(gerente, id, {})).resolves.toMatchObject({ status: 'cancelado' });
    } finally {
      await largar([id]);
    }
  });

  it('FIN-R13-01 (c): o agente nunca reserva a sem venda (nem ocupando o lugar das outras — V84) e o resultado dela pendente é 409', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 25; i++) ids.push(await semVenda('pendente'));
    await q(`update pagamento_tef set criado_em = now() - interval '1 hour' where id = any($1::uuid[])`, [ids]);
    const nova = await moderna('pendente');
    try {
      // Sem lote (o agente antigo) e com lote: só a moderna, mesmo com 25 sem venda mais antigas na frente do `limit 20`.
      const semLote: any[] = await ctrl.pendentes(agente);
      expect(semLote.map((p) => p.id)).toEqual([nova]);
      await q(`update pagamento_tef set status = 'pendente' where id = $1`, [nova]);
      const comLote: any[] = await ctrl.pendentes(agente, `lote-${randomUUID()}`);
      expect(comLote.map((p) => p.id)).toEqual([nova]);
      expect(Number((await q(`select count(*)::int as n from pagamento_tef where id = any($1::uuid[]) and status = 'pendente'`, [ids]))[0].n)).toBe(25);
      // O "negado" (ou qualquer resultado) para a sem venda pendente: ninguém a mandou ao pinpad.
      expect(await recusa(ctrl.resultado(agente, ids[0], { status: 'negado' }))).toEqual({ status: 409, code: 'TEF_COBRANCA_SEM_VENDA' });
      expect(await recusa(ctrl.resultado(agente, ids[1], { status: 'aprovado', nsu: '13001' }))).toEqual({ status: 409, code: 'TEF_COBRANCA_SEM_VENDA' });
      expect((await situacao(ids[0])).status).toBe('pendente');
      // Controle: a sem venda já `processando` (reservada antes da atualização) recebe o resultado real da maquininha.
      const reservada = await semVenda('processando');
      ids.push(reservada);
      await expect(ctrl.resultado(agente, reservada, { status: 'aprovado', nsu: '13002' })).resolves.toMatchObject({ status: 'aprovado' });
    } finally {
      await largar([...ids, nova]);
    }
  });

  it('FIN-R13-01 (controle): a pendente MODERNA segue saindo pelo tempo esgotado do PDV e pelo operador', async () => {
    const pelaEspera: any = await ctrl.criar(caixa, caixaA, { valor: 12.5, forma: 'credito', chave: chaveDaParcela() });
    expect(pelaEspera).toMatchObject({ status: 'pendente', comandaId: null });
    await expect(ctrl.cancelar(caixa, pelaEspera.id, { soPendente: true })).resolves.toMatchObject({ cancelado: true, status: 'cancelado' });
    const peloOperador = await moderna('pendente');
    await expect(ctrl.cancelar(caixa, peloOperador, {})).resolves.toMatchObject({ status: 'cancelado' });
    // A moderna que a maquininha já pegou continua só com o gestor.
    const pega = await moderna('processando');
    expect(await recusa(ctrl.cancelar(caixa, pega, {}))).toMatchObject({ status: 403 });
    await expect(ctrl.cancelar(gerente, pega, {})).resolves.toMatchObject({ status: 'cancelado' });
  });

  // ===== FIN-R13-02 =====

  it('FIN-R13-02: a criação com a chave da parcela e uma comanda (existente ou não) é 409 — nada gravado; a legítima nasce sem comanda', async () => {
    const vendaA = randomUUID();
    const [{ id: comandaB }] = await q(`insert into comanda (tenant_id, unidade_id, idempotency_key) values ($1, $2, $3) returning id`, [
      T,
      lojaA,
      randomUUID(),
    ]);
    const antes = await quantas();
    for (const comandaId of [comandaB, randomUUID()]) {
      const corpo = { valor: 45.9, forma: 'debito', chave: `${vendaA}:p0:a1b2c3d4`, comandaId };
      expect(await recusa(ctrl.criar(caixa, caixaA, corpo))).toEqual({ status: 409, code: 'TEF_COMANDA_NA_CRIACAO' });
    }
    expect(await quantas()).toBe(antes);
    const certa: any = await ctrl.criar(caixa, caixaA, { valor: 45.9, forma: 'debito', chave: `${vendaA}:p0:a1b2c3d4` });
    expect(await situacao(certa.id)).toMatchObject({ status: 'pendente', comanda_id: null, chave_venda: vendaA });
    await largar([certa.id]);
  });

  // ===== A CLASSE: uma linha por campo recusado =====

  it('criar: cada campo fora do que o PDV manda é recusado (400/409) e nada é gravado', async () => {
    const certo = () => ({ valor: 45.9, forma: 'debito', chave: chaveDaParcela() });
    const casos: [string, any, number, string][] = [
      ['campo de fora (status)', { ...certo(), status: 'aprovado' }, 400, 'TEF_CAMPO_NAO_ACEITO'],
      ['forma inválida', { ...certo(), forma: 'boleto' }, 400, 'TEF_FORMA_INVALIDA'],
      ['forma ausente', { valor: 45.9, chave: chaveDaParcela() }, 400, 'TEF_FORMA_INVALIDA'],
      ['valor negativo', { ...certo(), valor: -1 }, 400, 'TEF_VALOR_INVALIDO'],
      ['valor zero', { ...certo(), valor: 0 }, 400, 'TEF_VALOR_INVALIDO'],
      ['valor em texto', { ...certo(), valor: '45.90' }, 400, 'TEF_VALOR_INVALIDO'],
      ['valor com 3 casas', { ...certo(), valor: 25.999 }, 400, 'TEF_VALOR_INVALIDO'],
      ['valor acima do teto', { ...certo(), valor: 1_000_000 }, 400, 'TEF_VALOR_INVALIDO'],
      ['parcelas -3', { ...certo(), forma: 'credito', parcelas: -3 }, 400, 'TEF_PARCELAS_INVALIDAS'],
      ['parcelas 999', { ...certo(), forma: 'credito', parcelas: 999 }, 400, 'TEF_PARCELAS_INVALIDAS'],
      ['parcelas 1,5', { ...certo(), forma: 'credito', parcelas: 1.5 }, 400, 'TEF_PARCELAS_INVALIDAS'],
      ['parcelas em texto', { ...certo(), forma: 'credito', parcelas: '1' }, 400, 'TEF_PARCELAS_INVALIDAS'],
      ['crédito em 2 (o PDV não parcela)', { ...certo(), forma: 'credito', parcelas: 2 }, 400, 'TEF_PARCELAS_INVALIDAS'],
      ['débito em 2', { ...certo(), parcelas: 2 }, 400, 'TEF_PARCELAS_INVALIDAS'],
      ['loja que não é uuid', { ...certo(), unidadeId: 'loja-a' }, 400, 'TEF_LOJA_INVALIDA'],
      ['loja de outra empresa', { ...certo(), unidadeId: lojaDeOutra }, 400, 'TEF_LOJA_INVALIDA'],
      ['loja apagada', { ...certo(), unidadeId: lojaApagada }, 400, 'TEF_LOJA_INVALIDA'],
      ['loja diferente da do terminal', { ...certo(), unidadeId: lojaB }, 400, 'TEF_LOJA_INVALIDA'],
      ['a resposta do operador da aba antiga', { ...certo(), usarAnterior: randomUUID() }, 409, 'TEF_TELA_ANTIGA'],
      ['corpo que não é objeto', [certo()], 400, 'TEF_CORPO_INVALIDO'],
    ];
    const antes = await quantas();
    for (const [nome, corpo, status, code] of casos) expect([nome, await recusa(ctrl.criar(caixa, caixaA, corpo))]).toEqual([nome, { status, code }]);
    expect(await quantas()).toBe(antes);
    // Os que valem: o corpo do PDV; parcelas 1; a loja viva desta empresa sem terminal; a loja igual à do terminal.
    const feitas: any[] = [
      await ctrl.criar(caixa, caixaA, certo()),
      await ctrl.criar(caixa, caixaA, { ...certo(), forma: 'credito', parcelas: 1 }),
      await ctrl.criar(caixa, null, { ...certo(), unidadeId: lojaB }),
      await ctrl.criar(caixa, caixaA, { ...certo(), unidadeId: lojaA }),
    ];
    expect(feitas.map((f) => f.status)).toEqual(['pendente', 'pendente', 'pendente', 'pendente']);
    expect(feitas[2].unidadeId).toBe(lojaB);
    await largar(feitas.map((f) => f.id));
  });

  it('vincular, cancelar, simular e a consulta por id: cada campo fora é recusado (400/409)', async () => {
    const id = await moderna('pendente');
    const casos: [string, () => Promise<any>, number, string][] = [
      ['vincular: campo de fora', () => ctrl.vincular(caixa, id, { comandaId: randomUUID(), forcar: true }), 400, 'TEF_CAMPO_NAO_ACEITO'],
      ['vincular: id que não é uuid', () => ctrl.vincular(caixa, 'abc', { comandaId: randomUUID() }), 400, 'TEF_ID_INVALIDO'],
      ['cancelar: soPendente em texto', () => ctrl.cancelar(caixa, id, { soPendente: 'true' }), 400, 'TEF_CAMPO_INVALIDO'],
      ['cancelar: campo de fora', () => ctrl.cancelar(caixa, id, { motivo: 'teste' }), 400, 'TEF_CAMPO_NAO_ACEITO'],
      ['cancelar: id que não é uuid', () => ctrl.cancelar(caixa, 'abc', {}), 400, 'TEF_ID_INVALIDO'],
      ['simular: situação desconhecida', () => ctrl.simular(gerente, id, { status: 'estornado' }), 400, 'TEF_STATUS_INVALIDO'],
      ['simular: sem situação', () => ctrl.simular(gerente, id, {}), 400, 'TEF_STATUS_INVALIDO'],
      ['simular: NSU no corpo', () => ctrl.simular(gerente, id, { status: 'aprovado', nsu: '1' }), 400, 'TEF_CAMPO_NAO_ACEITO'],
      ['consulta: id que não é uuid', () => ctrl.get(caixa, 'abc'), 400, 'TEF_ID_INVALIDO'],
    ];
    for (const [nome, chamar, status, code] of casos) expect([nome, await recusa(chamar)]).toEqual([nome, { status, code }]);
    expect((await situacao(id)).status).toBe('pendente');
    // O simulador só vale para a maquininha de teste: a de um provedor de verdade é 409 (o resultado vem dela).
    const deVerdade = await moderna('pendente', 'sitef');
    expect(await recusa(ctrl.simular(gerente, deVerdade, { status: 'aprovado' }))).toEqual({ status: 409, code: 'TEF_SIMULADOR_SO_TESTE' });
    expect((await situacao(deVerdade)).status).toBe('pendente');
    // O que o painel manda vale: simular na de teste.
    await expect(ctrl.simular(gerente, id, { status: 'aprovado' })).resolves.toMatchObject({ status: 'aprovado' });
    await largar([deVerdade]);
  });

  it('configuração: provedor, terminal, ativo ausente ou inválido, loja de fora e campo de fora são recusados; o corpo do painel vale', async () => {
    const casos: [string, any, string][] = [
      ['provedor (da distribuição)', { ativo: true, provedor: 'sitef' }, 'TEF_CONFIG_DA_DISTRIBUICAO'],
      ['terminal (da distribuição)', { ativo: true, terminalId: '00001' }, 'TEF_CONFIG_DA_DISTRIBUICAO'],
      ['sem ativo', {}, ''],
      ['ativo que não é booleano', { ativo: 'sim' }, ''],
      ['loja de outra empresa', { ativo: true, unidadeId: lojaDeOutra }, 'TEF_LOJA_INVALIDA'],
      ['loja apagada', { ativo: true, unidadeId: lojaApagada }, 'TEF_LOJA_INVALIDA'],
      ['campo de fora', { ativo: true, modo: 'x' }, 'TEF_CAMPO_NAO_ACEITO'],
    ];
    for (const [nome, corpo, code] of casos) {
      const r = await recusa(ctrl.setConfig(gerente, corpo));
      expect([nome, r.status]).toEqual([nome, 400]);
      if (code) expect([nome, r.code]).toEqual([nome, code]);
    }
    expect((await q(`select ativo, provedor from tef_config where tenant_id = $1 and unidade_id is null`, [T]))[0]).toEqual({ ativo: true, provedor: 'mock' });
    await expect(ctrl.setConfig(gerente, { ativo: true })).resolves.toMatchObject({ ativo: true, provedor: 'mock' });
    await expect(ctrl.setConfig(gerente, { ativo: false, unidadeId: lojaB })).resolves.toMatchObject({ ativo: false });
  });

  it('agente: lote fora do formato, consulta de fora, ids inválidos e resultado fora da regra são recusados (400); o teto da reserva vale', async () => {
    const id = await moderna('pendente');
    const lote = `lote-${randomUUID()}`;
    const reservadas: any[] = await ctrl.pendentes(agente, lote);
    expect(reservadas.map((p) => p.id)).toContain(id);
    const casos: [string, () => Promise<any>, string][] = [
      ['pendentes: lote curto', () => ctrl.pendentes(agente, 'x', { lote: 'x' }), 'TEF_LOTE_INVALIDO'],
      ['pendentes: lote com caractere de fora', () => ctrl.pendentes(agente, 'lote com espaço', { lote: 'lote com espaço' }), 'TEF_LOTE_INVALIDO'],
      ['pendentes: campo de fora na consulta', () => ctrl.pendentes(agente, lote, { lote, limite: '999' }), 'TEF_CAMPO_NAO_ACEITO'],
      ['recebido: ids que não é lista', () => ctrl.recebido(agente, lote, { ids: id }), 'TEF_CAMPO_INVALIDO'],
      ['recebido: id que não é uuid', () => ctrl.recebido(agente, lote, { ids: [id, 'abc'] }), 'TEF_ID_INVALIDO'],
      ['recebido: mais de 100', () => ctrl.recebido(agente, lote, { ids: Array.from({ length: 101 }, () => randomUUID()) }), 'TEF_CAMPO_INVALIDO'],
      ['recebido: campo de fora', () => ctrl.recebido(agente, lote, { ids: [id], todos: true }), 'TEF_CAMPO_NAO_ACEITO'],
      ['resultado: situação desconhecida', () => ctrl.resultado(agente, id, { status: 'erro' }), 'TEF_STATUS_INVALIDO'],
      ['resultado: situação em maiúsculas', () => ctrl.resultado(agente, id, { status: 'APROVADO', nsu: '1' }), 'TEF_STATUS_INVALIDO'],
      ['resultado: sem situação', () => ctrl.resultado(agente, id, { nsu: '1' }), 'TEF_STATUS_INVALIDO'],
      ['resultado: corpo que não é objeto', () => ctrl.resultado(agente, id, ['aprovado']), 'TEF_STATUS_INVALIDO'],
      ['resultado: id que não é uuid', () => ctrl.resultado(agente, 'abc', { status: 'negado' }), 'TEF_ID_INVALIDO'],
    ];
    for (const [nome, chamar, code] of casos) expect([nome, await recusa(chamar)]).toEqual([nome, { status: 400, code }]);
    expect((await situacao(id)).status).toBe('processando');
    // O teto da reserva: nunca mais que 50 por leitura, pedissem 999.
    const muitas = await q(
      `insert into pagamento_tef (tenant_id, unidade_id, valor, forma, status, provedor, chave_venda, parcela)
       select $1, $2, 1, 'debito', 'pendente', 'mock', gen_random_uuid()::text, 0 from generate_series(1, 60) returning id`,
      [T, lojaA],
    );
    const levadas: any[] = await svc.reservarPendentes(T, lojaA, 999, null);
    expect(levadas.length).toBe(50);
    await largar([id, ...muitas.map((m: any) => m.id)]);
  });

  it('o resultado do agente ANTIGO (copiado à mão na loja): o corpo cru do provedor é aceito — só os 5 campos gravados — e a aprovação liga normalmente', async () => {
    // O agente que está na loja manda `body: r`: o resultado do provedor como veio (NSU e autorização em número, campos a mais).
    const venda = randomUUID();
    const [{ id }] = await q(
      `insert into pagamento_tef (tenant_id, unidade_id, valor, forma, status, provedor, chave_venda, parcela)
       values ($1, $2, 45.90, 'debito', 'processando', 'mock', $3, 0) returning id`,
      [T, lojaA, venda],
    );
    const antes = (await q(`select valor, forma, unidade_id, chave_venda, parcela, comanda_id, provedor from pagamento_tef where id = $1`, [id]))[0];
    const corpoAntigo = { status: 'aprovado', nsu: 13300, autorizacao: 778899, bandeira: 'VISA', comprovante: 'VIA DO CLIENTE', rede: 'CIELO' };
    await expect(ctrl.resultado(agente, id, corpoAntigo)).resolves.toMatchObject({ status: 'aprovado', nsu: '13300', autorizacao: '778899' });
    // Só os 5 campos do resultado mudaram (o resto da linha é o de antes; os campos a mais não existem nem são gravados).
    expect((await q(`select valor, forma, unidade_id, chave_venda, parcela, comanda_id, provedor from pagamento_tef where id = $1`, [id]))[0]).toEqual(antes);
    expect((await q(`select status, nsu, autorizacao, bandeira, mensagem from pagamento_tef where id = $1`, [id]))[0]).toEqual({
      status: 'aprovado',
      nsu: '13300',
      autorizacao: '778899',
      bandeira: 'VISA',
      mensagem: null,
    });
    // A repetição do mesmo corpo (a resposta se perdeu) devolve a mesma linha, sem erro (FIN-R2-26).
    await expect(ctrl.resultado(agente, id, corpoAntigo)).resolves.toMatchObject({ status: 'aprovado', nsu: '13300' });
    // A aprovação liga normalmente à venda dela.
    const [{ id: comandaId }] = await q(`insert into comanda (tenant_id, unidade_id, idempotency_key) values ($1, $2, $3) returning id`, [T, lojaA, venda]);
    await expect(ctrl.vincular(caixa, id, { comandaId })).resolves.toEqual({ ok: true });
    expect((await situacao(id)).comanda_id).toBe(comandaId);
    // A aprovação SEM NSU é aceita (recusar o registro de uma aprovação real é pior; o painel mostra sem NSU).
    const semNsu = await moderna('processando');
    await expect(ctrl.resultado(agente, semNsu, { status: 'aprovado' })).resolves.toMatchObject({ status: 'aprovado', nsu: null });
    // A falha do provedor com a mensagem longa: cortada, não recusada.
    const longa = await moderna('processando');
    const negada: any = await ctrl.resultado(agente, longa, { status: 'negado', mensagem: 'x'.repeat(1500), codigo: 51 });
    expect([negada.status, negada.mensagem.length]).toEqual(['negado', 1000]);
    // E a situação continua EXATA: "erro" é 400 e nada muda.
    const outra = await moderna('processando');
    expect(await recusa(ctrl.resultado(agente, outra, { status: 'erro', nsu: 1 }))).toEqual({ status: 400, code: 'TEF_STATUS_INVALIDO' });
    expect((await situacao(outra)).status).toBe('processando');
    await largar([id, semNsu, longa, outra]);
  });

  // ===== Os fluxos legítimos =====

  it('o fluxo do PDV e do painel passa inteiro: criar, consultar, a espera que cancela, o vínculo depois da venda, listar e cancelar pelo gestor', async () => {
    const venda = randomUUID();
    const chave = `${venda}:p0:abcd1234`;
    const pag: any = await ctrl.criar(caixa, caixaA, { valor: 45.9, forma: 'debito', chave });
    expect(pag).toMatchObject({ status: 'pendente', unidadeId: lojaA, parcelas: 1, comandaId: null });
    expect((await ctrl.criar(caixa, caixaA, { valor: 45.9, forma: 'debito', chave })).id).toBe(pag.id); // a repetição
    await expect(ctrl.get(caixa, pag.id)).resolves.toMatchObject({ id: pag.id });
    await expect(ctrl.porChave(caixa, chave)).resolves.toMatchObject({ cobranca: { id: pag.id } });
    await svc.resultado(T, pag.id, { status: 'aprovado', nsu: '13100', autorizacao: 'A1', bandeira: 'VISA', mensagem: 'ok' });
    const [{ id: comandaId }] = await q(`insert into comanda (tenant_id, unidade_id, idempotency_key) values ($1, $2, $3) returning id`, [T, lojaA, venda]);
    await expect(ctrl.vincular(caixa, pag.id, { comandaId })).resolves.toEqual({ ok: true });
    const outra: any = await ctrl.criar(caixa, caixaA, { valor: 9.99, forma: 'pix', chave: chaveDaParcela(1) });
    await expect(ctrl.cancelar(caixa, outra.id, { soPendente: true })).resolves.toMatchObject({ cancelado: true });
    const lista: any[] = await ctrl.listar(gerente);
    expect(lista.some((p) => p.id === pag.id)).toBe(true);
    await expect(ctrl.setConfig(gerente, { ativo: true })).resolves.toMatchObject({ ativo: true });
    await expect(ctrl.cancelar(gerente, pag.id, {})).resolves.toMatchObject({ status: 'cancelado' });
  });

  it('o fluxo do agente passa: os corpos que o tef-worker.mjs monta (o provedor com NSU em número e campos a mais) entram na API', async () => {
    const id = await moderna('pendente');
    const lote = `lote-${randomUUID()}`;
    const reservadas: any[] = await ctrl.pendentes(agente, lote);
    expect(reservadas.map((p) => p.id)).toContain(id);
    // O agente de verdade, com uma API que devolve a reserva acima e GRAVA os corpos que ele manda; depois os mesmos corpos vão à API.
    const mod = join(__dirname, '..', '..', '..', 'scripts', 'tef-worker.mjs').replace(/\\/g, '/');
    const code = `import { criarAgenteTef } from 'file:///${mod.replace(/^\//, '')}';
      const enviados = [];
      const estado = { guardados: {}, conflitos: {}, emCobranca: {}, lote: ${JSON.stringify(lote)} };
      const resultados = {
        lista: () => Object.entries(estado.guardados).map(([id, r]) => ({ id, r })),
        tem: (i) => i in estado.guardados, guardar: (i, r) => { estado.guardados[i] = r; }, tirar: (i) => { delete estado.guardados[i]; },
        conflito: (i, r, m) => { estado.conflitos[i] = { ...r, m }; }, emConflito: (i) => i in estado.conflitos,
        lote: () => estado.lote, novoLote: (l) => (estado.lote = l), fecharLote: () => { estado.lote = null; },
        marcarEmCobranca: (i) => { estado.emCobranca[i] = 1; }, emCobranca: (i) => i in estado.emCobranca,
      };
      const reservadas = ${JSON.stringify(reservadas.filter((p) => p.id === id).map((p) => ({ id: p.id, forma: p.forma, valor: p.valor })))};
      const api = async (caminho, op = {}) => {
        if (caminho.startsWith('/tef/pendentes')) return reservadas;
        enviados.push({ caminho, corpo: op.body });
        if (caminho.endsWith('/recebido')) return { confirmadas: op.body.ids };
        return {};
      };
      const cobrar = async () => ({ status: 'aprovado', nsu: 13200, autorizacao: 'B2', bandeira: 'MASTER', comprovante: 'VIA DO CLIENTE', rede: 'X' });
      const agente = criarAgenteTef({ api, cobrar, resultados, log: { log() {}, error() {} } });
      await agente.tick();
      process.stdout.write(JSON.stringify(enviados));`;
    const enviados: { caminho: string; corpo: any }[] = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code]).toString());
    expect(enviados.map((e) => e.caminho)).toEqual([`/tef/lote/${encodeURIComponent(lote)}/recebido`, `/tef/${id}/resultado`]);
    await expect(ctrl.recebido(agente, lote, enviados[0].corpo)).resolves.toEqual({ confirmadas: [id] });
    expect(enviados[1].corpo).toEqual({ status: 'aprovado', nsu: '13200', autorizacao: 'B2', bandeira: 'MASTER' });
    await expect(ctrl.resultado(agente, id, enviados[1].corpo)).resolves.toMatchObject({ status: 'aprovado', nsu: '13200' });
    // A falha do provedor (sem cobrar) vira "negado" com a mensagem — que também passa.
    const outra = await moderna('processando');
    await expect(ctrl.resultado(agente, outra, { status: 'negado', mensagem: 'Provedor TEF não configurado (plugue o SDK do pinpad).' })).resolves.toMatchObject({
      status: 'negado',
    });
  });

  // ===== Rodada 14 =====
  // O AGENTE DE VERDADE contra a API, pelas duas versões: o de agora (`scripts/tef-worker.mjs`) e o ANTIGO que está nas lojas (copiado à
  // mão — o de antes da rodada 13, que manda o resultado cru do provedor: o de agora com `body: camposDoResultado(r)` trocado por
  // `body: r`). Cada um roda num node à parte; a API é este controller, atrás de uma ponte HTTP local.
  describe('rodada 14 — o agente das duas versões contra a API', () => {
    let ponte: http.Server;
    let porta = 0;
    let pasta = '';
    const modulos: Record<'novo' | 'antigo', string> = { novo: '', antigo: '' };
    const lerCorpo = (req: http.IncomingMessage) =>
      new Promise<any>((ok) => {
        let s = '';
        req.on('data', (c) => (s += c));
        req.on('end', () => ok(s ? JSON.parse(s) : undefined));
      });
    beforeAll(async () => {
      const atual = join(__dirname, '..', '..', '..', 'scripts', 'tef-worker.mjs');
      const fonte = readFileSync(atual, 'utf8');
      const antiga = fonte.replace('body: camposDoResultado(r) }', 'body: r }');
      expect(antiga).not.toBe(fonte); // o agente de agora ainda separa os campos: senão este teste não prova o antigo
      pasta = mkdtempSync(join(tmpdir(), 'tef-agente-antigo-'));
      writeFileSync(join(pasta, 'tef-worker-antigo.mjs'), antiga);
      modulos.novo = atual;
      modulos.antigo = join(pasta, 'tef-worker-antigo.mjs');
      ponte = http.createServer(async (req, res) => {
        const u = new URL(req.url ?? '/', 'http://ponte');
        try {
          let r: any;
          const recebido = /^\/tef\/lote\/([^/]+)\/recebido$/.exec(u.pathname);
          const resultado = /^\/tef\/([^/]+)\/resultado$/.exec(u.pathname);
          if (req.method === 'GET' && u.pathname === '/tef/pendentes') {
            const consulta = Object.fromEntries(u.searchParams.entries());
            r = await ctrl.pendentes(agente, u.searchParams.has('lote') ? u.searchParams.get('lote') : undefined, consulta);
          } else if (req.method === 'POST' && recebido) r = await ctrl.recebido(agente, decodeURIComponent(recebido[1]), await lerCorpo(req));
          else if (req.method === 'POST' && resultado) r = await ctrl.resultado(agente, resultado[1], await lerCorpo(req));
          else throw Object.assign(new Error('rota'), { getStatus: () => 404 });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(r ?? null));
        } catch (e: any) {
          res.writeHead(e?.getStatus?.() ?? 500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(e?.getResponse?.() ?? { message: String(e?.message ?? e) }));
        }
      });
      await new Promise<void>((ok) => ponte.listen(0, '127.0.0.1', () => ok()));
      porta = (ponte.address() as any).port;
    });
    afterAll(async () => {
      await new Promise((ok) => ponte?.close(ok));
      if (pasta) rmSync(pasta, { recursive: true, force: true });
    });

    /** Uma volta (`tick`) do agente da versão dada, com o estado do disco dado; o provedor NEGA (a negativa que liberava a loja). */
    const umaVolta = (versao: 'novo' | 'antigo', inicial: Record<string, any>) => {
      const mod = modulos[versao].replace(/\\/g, '/');
      const code = `import { criarAgenteTef, ErroDaApi } from 'file:///${mod.replace(/^\//, '')}';
        const estado = Object.assign({ guardados: {}, conflitos: {}, emCobranca: {}, lote: null }, ${JSON.stringify(inicial)});
        const resultados = {
          lista: () => Object.entries(estado.guardados).map(([id, r]) => ({ id, r })),
          tem: (i) => i in estado.guardados,
          guardar: (i, r) => { estado.guardados[i] = r; delete estado.emCobranca[i]; },
          tirar: (i) => { delete estado.guardados[i]; },
          conflito: (i, r, motivo) => { estado.conflitos[i] = { ...r, motivo }; delete estado.guardados[i]; delete estado.emCobranca[i]; },
          emConflito: (i) => i in estado.conflitos,
          lote: () => estado.lote, novoLote: (l) => (estado.lote = l), fecharLote: () => { estado.lote = null; },
          marcarEmCobranca: (i) => { estado.emCobranca[i] = 1; }, emCobranca: (i) => i in estado.emCobranca,
        };
        const cobradas = [];
        const api = async (caminho, op = {}) => {
          const res = await fetch('http://127.0.0.1:${porta}' + caminho, {
            method: op.method ?? 'GET', headers: { 'Content-Type': 'application/json' }, body: op.body ? JSON.stringify(op.body) : undefined,
          });
          if (!res.ok) throw new ErroDaApi(caminho, res.status);
          try { return await res.json(); } catch { return null; }
        };
        const cobrar = async (pag) => { cobradas.push(pag.id); return { status: 'negado', mensagem: 'negada no teste' }; };
        const agente = criarAgenteTef({ api, cobrar, resultados, log: { log() {}, error() {} } });
        await agente.tick();
        process.stdout.write(JSON.stringify({ cobradas, estado }));`;
      return new Promise<{ cobradas: string[]; estado: any }>((ok, falha) =>
        execFile(process.execPath, ['--input-type=module', '-e', code], (e, saida, erro) => (e ? falha(new Error(`${e.message}\n${erro}`)) : ok(JSON.parse(saida)))),
      );
    };
    const reservada = async (o: { lote: string; semVenda: boolean; confirmada?: boolean; ha?: string }) =>
      (await q(
        `insert into pagamento_tef (tenant_id, unidade_id, valor, forma, status, provedor, chave_venda, parcela, reserva_lote, reservado_em, reserva_confirmada_em)
         values ($1, $2, 25.90, 'debito', 'processando', 'mock', $3, $4, $5, now() - $6::interval, $7) returning id`,
        [T, lojaA, o.semVenda ? null : randomUUID(), o.semVenda ? null : 0, o.lote, o.ha ?? '30 seconds', o.confirmada ? new Date() : null],
      ))[0].id as string;
    const linha = async (id: string) =>
      (await q(`select status, reserva_lote, reserva_confirmada_em is not null as confirmada, nsu from pagamento_tef where id = $1`, [id]))[0];

    it('FIN-R13-01 parcial (o LOTE RETOMADO): a releitura não devolve a sem venda que ninguém confirmou, a 1ª confirmação é recusada e o provedor não é chamado — nas duas versões do agente', async () => {
      for (const versao of ['novo', 'antigo'] as const) {
        // A API antiga reservou neste lote a sem venda (e uma moderna); a resposta se perdeu e ninguém confirmou o recebimento.
        const lote = `lote-${randomUUID()}`;
        const semVendaId = await reservada({ lote, semVenda: true });
        const modernaId = await reservada({ lote, semVenda: false });
        try {
          // A releitura (a API nova) não a devolve; a confirmação explícita dela é 409, nada confirmado.
          const relida: any[] = await ctrl.pendentes(agente, lote);
          expect([versao, relida.map((p) => p.id)]).toEqual([versao, [modernaId]]);
          expect(await recusa(() => ctrl.recebido(agente, lote, { ids: [semVendaId, modernaId] }))).toEqual({ status: 409, code: 'TEF_COBRANCA_SEM_VENDA' });
          expect((await linha(modernaId)).confirmada).toBe(false); // a recusa não confirma nem a moderna do mesmo pedido
          // O agente de verdade com o lote retomado no disco: o provedor é chamado SÓ para a moderna.
          const r = await umaVolta(versao, { lote });
          expect([versao, r.cobradas]).toEqual([versao, [modernaId]]);
          expect(await linha(semVendaId)).toMatchObject({ status: 'processando', confirmada: false });
          expect((await linha(modernaId)).status).toBe('negado');
          // E a loja segue parada até o gestor: a cobrança nova para com a lista.
          expect(await recusa(ctrl.criar(caixa, caixaA, { valor: 10, forma: 'debito', chave: chaveDaParcela() }))).toEqual({
            status: 409,
            code: 'TEF_COBRANCA_SEM_VENDA',
          });
          await expect(ctrl.cancelar(gerente, semVendaId, {})).resolves.toMatchObject({ status: 'cancelado' }); // o gestor cancela
        } finally {
          await largar([semVendaId, modernaId]);
        }
      }
    });

    it('FIN-R13-01 parcial (controle): o agente com o COMPROVANTE de antes entrega o resultado da sem venda, sem chamar o provedor — nas duas versões', async () => {
      for (const versao of ['novo', 'antigo'] as const) {
        for (const confirmada of [false, true]) {
          const lote = `lote-${randomUUID()}`;
          const id = await reservada({ lote, semVenda: true, confirmada });
          const nsu = `14${confirmada ? 1 : 0}${versao === 'novo' ? 1 : 2}01`;
          try {
            const r = await umaVolta(versao, { lote, guardados: { [id]: { status: 'aprovado', nsu, bandeira: 'VISA', comprovante: 'VIA' } } });
            expect([versao, confirmada, r.cobradas, r.estado.guardados, r.estado.conflitos]).toEqual([versao, confirmada, [], {}, {}]);
            expect(await linha(id)).toMatchObject({ status: 'aprovado', nsu });
          } finally {
            await largar([id]);
          }
        }
      }
    });

    it('FIN-R13-01 parcial: a reserva não confirmada de OUTRO lote volta (2 min) — a sem venda volta pendente e segue fora da reserva', async () => {
      const velha = await reservada({ lote: `lote-${randomUUID()}`, semVenda: true, ha: '3 minutes' });
      try {
        const lidas: any[] = await ctrl.pendentes(agente, `lote-${randomUUID()}`);
        expect(lidas.map((p) => p.id)).not.toContain(velha);
        expect(await linha(velha)).toMatchObject({ status: 'pendente', reserva_lote: null });
        expect(((await ctrl.pendentes(agente)) as any[]).map((p) => p.id)).not.toContain(velha); // nem o agente sem lote a leva
        expect((await linha(velha)).status).toBe('pendente');
      } finally {
        await largar([velha]);
      }
    });

    it('FIN-R14-02: o reenvio do comprovante que a API ANTIGA gravou cru (espaços no fim, 65 caracteres) é o mesmo — nas duas versões; outro NSU segue recusado', async () => {
      const cru = ['14200   ', 'N'.repeat(65)];
      for (const versao of ['novo', 'antigo'] as const) {
        for (const nsu of cru) {
          const id = await moderna('aprovado');
          await q(`update pagamento_tef set nsu = $2 where id = $1`, [id, nsu]); // como a API antiga gravou
          try {
            const r = await umaVolta(versao, { lote: `lote-${randomUUID()}`, guardados: { [id]: { status: 'aprovado', nsu, rede: 'X' } } });
            expect([versao, nsu.length, r.estado.guardados, r.estado.conflitos]).toEqual([versao, nsu.length, {}, {}]);
            expect((await linha(id)).nsu).toBe(nsu); // a gravada fica como estava
          } finally {
            await largar([id]);
          }
        }
        // Um comprovante realmente diferente continua diferente: vai à conciliação.
        const id = await moderna('aprovado');
        await q(`update pagamento_tef set nsu = '14299   ' where id = $1`, [id]);
        const r = await umaVolta(versao, { lote: `lote-${randomUUID()}`, guardados: { [id]: { status: 'aprovado', nsu: '14298' } } });
        expect(Object.keys(r.estado.conflitos)).toEqual([id]);
        await largar([id]);
      }
    });

    it('FIN-R15-01: o NSU longo cujo corte em 64 termina em ESPAÇO — grava sem o espaço e o reenvio do mesmo comprovante é o mesmo, nas duas versões', async () => {
      // 63 caracteres, o espaço na 64ª posição e mais texto: o corte em 64 deixava "…63 + espaço" no gravado, e o reenvio (que normaliza
      // o gravado de novo) dava diferente — 400 e a aprovação na conciliação manual.
      const nsu = `${'7'.repeat(63)} 1505`;
      const gravado = '7'.repeat(63);
      for (const versao of ['novo', 'antigo'] as const) {
        const id = await moderna('processando');
        const guardados = { [id]: { status: 'aprovado', nsu, bandeira: 'VISA', comprovante: 'VIA' } };
        try {
          const primeira = await umaVolta(versao, { lote: `lote-${randomUUID()}`, guardados });
          expect([versao, primeira.cobradas.includes(id), primeira.estado.guardados, primeira.estado.conflitos]).toEqual([versao, false, {}, {}]);
          expect(await linha(id)).toMatchObject({ status: 'aprovado', nsu: gravado });
          // A 1ª resposta se perdeu: o agente manda o MESMO comprovante de novo — é o mesmo, não vai à conciliação.
          const reenvio = await umaVolta(versao, { lote: `lote-${randomUUID()}`, guardados });
          expect([versao, reenvio.cobradas.includes(id), reenvio.estado.guardados, reenvio.estado.conflitos]).toEqual([versao, false, {}, {}]);
          await expect(ctrl.resultado(agente, id, { status: 'aprovado', nsu })).resolves.toMatchObject({ status: 'aprovado', nsu: gravado });
          // Outro comprovante continua diferente: 400.
          expect(await recusa(() => ctrl.resultado(agente, id, { status: 'aprovado', nsu: `${'7'.repeat(63)}8` }))).toMatchObject({ status: 400 });
        } finally {
          await largar([id]);
        }
      }
      // Normalizar o já normalizado dá o mesmo, também com o espaço exatamente no corte (a regra dos dois lados da comparação).
      for (const v of [nsu, `  ${nsu}  `, `${'7'.repeat(64)}   `, '14200   ', 14200, 'N'.repeat(65)]) {
        const uma = textoNormalizado(v, TAMANHO_DO_NSU);
        expect([v, textoNormalizado(uma, TAMANHO_DO_NSU)]).toEqual([v, uma]);
        expect([v, uma && /\s$/.test(uma)]).toEqual([v, false]);
      }
    });
  });

  it('FIN-R14-03: o valor é decidido em CENTAVOS — abaixo de 1 centavo é 400 antes de gravar; R$ 0,01 e R$ 45,90 passam', async () => {
    const antes = await quantas();
    for (const valor of [0.004, 0.001, 0.000000001, 1e-7])
      expect([valor, await recusa(ctrl.criar(caixa, caixaA, { valor, forma: 'debito', chave: chaveDaParcela() }))]).toEqual([
        valor,
        { status: 400, code: 'TEF_VALOR_INVALIDO' },
      ]);
    expect(await quantas()).toBe(antes);
    const feitas: any[] = [];
    for (const valor of [0.01, 45.9]) feitas.push(await ctrl.criar(caixa, caixaA, { valor, forma: 'debito', chave: chaveDaParcela() }));
    expect(feitas.map((f) => f.valor)).toEqual(['0.01', '45.90']);
    await largar(feitas.map((f) => f.id));
  });

  it('FIN-R14-04: `?lote=` presente e VAZIO (ou só espaços) é 400 antes de gravar; ausente é o agente antigo; válido é o lote', async () => {
    const id = await moderna('pendente');
    try {
      for (const vazio of ['', '   '])
        expect([vazio, await recusa(() => ctrl.pendentes(agente, vazio, { lote: vazio }))]).toEqual([vazio, { status: 400, code: 'TEF_LOTE_INVALIDO' }]);
      expect((await situacao(id)).status).toBe('pendente'); // nada foi movido
      const lote = `lote-${randomUUID()}`;
      const comLote: any[] = await ctrl.pendentes(agente, lote, { lote });
      expect(comLote.map((p) => p.id)).toEqual([id]);
      expect(((await ctrl.pendentes(agente, lote, { lote })) as any[]).map((p) => p.id)).toEqual([id]); // a repetição devolve a mesma
      await q(`update pagamento_tef set status = 'pendente', reserva_lote = null, reservado_em = null where id = $1`, [id]);
      const semLote: any[] = await ctrl.pendentes(agente, undefined, {}); // o agente antigo: sem o parâmetro
      expect(semLote.map((p) => p.id)).toEqual([id]);
    } finally {
      await largar([id]);
    }
  });
});
