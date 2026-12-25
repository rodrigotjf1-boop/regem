import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 2 (29/11/2026) — caixa e turnos, contra Postgres (TEST_PG_URL):
// FIN-R2-02 o suprimento reenviado depois de a resposta se perder entrava duas vezes;
// FIN-R2-14 a forma desativada no meio do turno sumia da contagem e o recebido virava falta;
// FIN-R2-15 a entrega confirmada entre a conferência das pendências e a trava do fechamento passava;
// FIN-R2-16 a tela dizia "ocorrência registrada" sem a ocorrência ter sido gravada.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r2-caixa-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('auditoria do Financeiro, rodada 2 — caixa e turnos (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const auditados: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditados.push(e) } as any;
  const impressos: any[] = [];
  const producaoFalsa = { imprimirCupomCaixa: async (...a: any[]) => (impressos.push(a), { enfileirados: 1, aviso: null }) } as any;
  const financeiro = new FinanceiroService(db, auditoria, producaoFalsa);
  /** O mesmo serviço, com `antes()` rodando uma vez logo antes da transação do método (a janela entre a leitura e a trava). */
  const comGancho = (antes: () => Promise<void>) => {
    let feito = false;
    const dbComGancho = new Proxy(db, {
      get(alvo: any, p: string | symbol) {
        if (p === 'transaction')
          return async (fn: any, cfg?: any) => {
            if (!feito) {
              feito = true;
              await antes();
            }
            return alvo.transaction(fn, cfg);
          };
        const v = alvo[p];
        return typeof v === 'function' ? v.bind(alvo) : v;
      },
    });
    return new FinanceiroService(dbComGancho, auditoria, producaoFalsa);
  };
  let loja: string;
  let operador: string;
  const novoTerminal = async (nome: string) =>
    (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'pdv', $3, $4) returning id`, [T, loja, nome, randomUUID()]))[0].id as string;
  const lancamentosDa = (sessao: string) =>
    q(`select tipo, valor::text as valor, categoria, forma from lancamento_caixa where sessao_id = $1 order by created_at, valor`, [sessao]);

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r2 caixa')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja R2') returning id`, [T]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Caixa', 'execucao') returning id`, [T]);
    [{ id: operador }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Caio', $2) returning id`, [T, funcao]);
    await financeiro.setCaixaLivre(T, true); // o operador sangra e supre sem pedir o gerente
  });
  afterAll(async () => {
    for (const t of ['ocorrencia', 'tipo_ocorrencia', 'lancamento_caixa', 'pedido_externo', 'caixa_sessao', 'forma_pagamento', 'equipamento', 'entitlement', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('FIN-R2-02: o MESMO suprimento reenviado (a mesma chave) entra uma vez; outro suprimento de igual valor (outra chave) entra', async () => {
    const terminal = await novoTerminal('Caixa R2-02');
    const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    const chave = randomUUID();
    const corpo = { tipo: 'suprimento' as const, valor: 50, terminalId: terminal, sessaoId: s.id, chave };
    const antesAud = auditados.filter((a) => a.acao === 'suprimento').length;
    const antesImp = impressos.length;
    const r1: any = await financeiro.movimentarCaixa(T, operador, 'execucao', corpo);
    const r2: any = await financeiro.movimentarCaixa(T, operador, 'execucao', corpo); // a resposta do primeiro se perdeu
    expect(r1.ok).toBe(true);
    expect(r2).toMatchObject({ ok: true, repetido: true });
    expect(await lancamentosDa(s.id)).toEqual([{ tipo: 'entrada', valor: '50', categoria: 'suprimento', forma: 'dinheiro' }]);
    // Auditoria e comprovante uma vez só.
    expect(auditados.filter((a) => a.acao === 'suprimento').length - antesAud).toBe(1);
    expect(impressos.length - antesImp).toBe(1);
    // Um segundo suprimento de verdade (outro diálogo, outra chave) do mesmo valor entra.
    await financeiro.movimentarCaixa(T, operador, 'execucao', { ...corpo, chave: randomUUID() });
    expect((await lancamentosDa(s.id)).map((l) => l.valor)).toEqual(['50', '50']);
    // Fecha o turno (o terminal fica livre para os testes seguintes).
    await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 100 }, terminalId: terminal, sessaoId: s.id });
  });

  it('FIN-R2-02 (rodada 3): a mesma chave com OUTRO valor não é "já estava registrado" — 409 com o original, nada lançado', async () => {
    const terminal = await novoTerminal('Caixa R3-02');
    const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    const chave = randomUUID();
    const corpo = { tipo: 'suprimento' as const, valor: 50, terminalId: terminal, sessaoId: s.id, chave };
    await financeiro.movimentarCaixa(T, operador, 'execucao', corpo); // a resposta se perdeu
    // A pessoa corrigiu o valor no MESMO diálogo e confirmou de novo.
    const erro: any = await financeiro.movimentarCaixa(T, operador, 'execucao', { ...corpo, valor: 60 }).catch((e) => e);
    expect(erro?.getStatus?.()).toBe(409);
    expect(erro.getResponse()).toMatchObject({ code: 'CAIXA_MOVIMENTO_DIVERGENTE', details: { original: { tipo: 'suprimento', valor: 50, mesmoTurno: true } } });
    expect((await lancamentosDa(s.id)).map((l) => l.valor)).toEqual(['50']);
    // O mesmo valor continua sendo a repetição de sempre.
    await expect(financeiro.movimentarCaixa(T, operador, 'execucao', corpo)).resolves.toMatchObject({ ok: true, repetido: true });
    await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 50 }, terminalId: terminal, sessaoId: s.id });
  });

  it('FIN-R2-14: a forma desativada no meio do turno continua na contagem — os R$ 42 em vale fecham sem diferença', async () => {
    await financeiro.listarFormasPagamento(T); // semeia o cadastro padrão (Vale refeição ativo)
    const terminal = await novoTerminal('Caixa R2-14');
    const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    await q(
      `insert into lancamento_caixa (tenant_id, unidade_id, sessao_id, tipo, valor, categoria, forma, data) values ($1, $2, $3, 'entrada', 42, 'venda', 'Vale refeição', current_date)`,
      [T, loja, s.id],
    );
    // O gestor desativa as duas formas de vale ANTES da conferência.
    await q(`update forma_pagamento set ativo = false where tenant_id = $1 and tipo = 'vr'`, [T]);
    const caixa: any = await financeiro.caixaAtual(T, 'pdv', terminal);
    expect(caixa.formasParaContar.map((f: any) => f.chave)).toEqual(expect.arrayContaining(['dinheiro', 'cartao', 'pix', 'vr']));
    // Só os nomes: o valor esperado nunca vai para a tela da contagem cega.
    expect(semSorteio(caixa.formasParaContar)).not.toContain('42');
    const r: any = await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 0, vr: 42 }, terminalId: terminal, sessaoId: s.id });
    expect(r.diferenca).toBe(0);
    expect(r.diferencaPorForma.vr).toBe(0);
    await q(`update forma_pagamento set ativo = true where tenant_id = $1`, [T]);
  });

  it('FIN-R2-15: a entrega confirmada entre a conferência e a trava do fechamento barra o operador — o turno do delivery segue aberto', async () => {
    const s: any = await financeiro.abrirSessao(T, operador, { origem: 'delivery' });
    // A barreira: a entrega confirma depois da leitura das pendências (que vinha antes da transação) e antes da trava.
    const comEntregaNoMeio = comGancho(async () => {
      await q(
        `insert into pedido_externo (tenant_id, canal, tipo, status, total, criado_em, unidade_id, cliente_nome) values ($1, 'cardapio', 'entrega', 'confirmado', 45, now(), $2, 'Cliente R2-15')`,
        [T, loja],
      );
    });
    await expect(
      comEntregaNoMeio.fecharSessao(T, operador, 'execucao', { valoresInformados: {}, origem: 'delivery', unidadeAtual: loja, sessaoId: s.id }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'PENDENCIAS_DO_TURNO' }) });
    expect((await q(`select status from caixa_sessao where id = $1`, [s.id]))[0].status).toBe('aberta');
    // Concluída a entrega, o turno fecha.
    await q(`update pedido_externo set status = 'concluido' where tenant_id = $1`, [T]);
    const r: any = await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: {}, origem: 'delivery', unidadeAtual: loja, sessaoId: s.id });
    expect(r.sessao.status).toBe('fechada');
  });

  it('FIN-R2-16: a ocorrência que não grava não é anunciada — o turno fecha e a resposta diz que ela faltou; gravada, ela é uma por turno', async () => {
    const fn = `fin_r2_16_falha_${T.replace(/-/g, '')}`;
    await q(`create function ${fn}() returns trigger language plpgsql as $f$
               begin if new.tenant_id = '${T}' then raise exception 'falha simulada da ocorrência'; end if; return new; end $f$`);
    await q(`create trigger ${fn} before insert on ocorrencia for each row execute function ${fn}()`);
    const terminal = await novoTerminal('Caixa R2-16');
    try {
      const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
      const r: any = await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 23 }, terminalId: terminal, sessaoId: s.id });
      expect(r.alertou).toBe(true); // R$ 23 de diferença, limite de R$ 5
      expect(r.ocorrenciaRegistrada).toBe(false);
      expect((await q(`select status from caixa_sessao where id = $1`, [s.id]))[0].status).toBe('fechada');
      expect(await q(`select id from ocorrencia where tenant_id = $1`, [T])).toEqual([]);
    } finally {
      await q(`drop trigger if exists ${fn} on ocorrencia`);
      await q(`drop function if exists ${fn}()`);
    }
    const s2: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    const r2: any = await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 23 }, terminalId: terminal, sessaoId: s2.id });
    expect(r2).toMatchObject({ alertou: true, ocorrenciaRegistrada: true });
    expect(await q(`select count(*)::int as n from ocorrencia where tenant_id = $1`, [T])).toEqual([{ n: 1 }]);
    // Gerar de novo a do mesmo turno (a repetição) não cria outra.
    await (financeiro as any).gerarOcorrenciaDiferenca(db, T, operador, s2.id, { esperado: 0, informado: 23, diferenca: 23, diferencaPorForma: { dinheiro: 23 }, limite: 5 });
    expect(await q(`select count(*)::int as n from ocorrencia where tenant_id = $1`, [T])).toEqual([{ n: 1 }]);
    // Sem diferença acima do limite, não há ocorrência a registrar (null, não "false").
    const s3: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    const r3: any = await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 0 }, terminalId: terminal, sessaoId: s3.id });
    expect(r3).toMatchObject({ alertou: false, ocorrenciaRegistrada: null });
  });
});
