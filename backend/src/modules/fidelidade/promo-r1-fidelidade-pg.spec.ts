import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FidelidadeService } from './fidelidade.service';
import { contaDoPremio, type LinhaDoPremio } from './premio-do-plano';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE PROMOÇÕES, RODADA 1 (04/12/2026) — os achados da FIDELIDADE, contra o Postgres e com o serviço de verdade:
//  • R1-11: o prêmio JÁ RESGATADO que passou do prazo sai da lista de prêmios prontos e dá desconto zero — o mesmo critério
//    ao listar e ao aplicar (antes a lista seguia oferecendo e a aplicação devolvia zero); no estado do cliente ele fica
//    'expirado' (o robô não o oferece);
//  • a irmã do R1-12: o relatório de resgates por período é de dias da operação (Brasília), com o banco em UTC, fim exclusivo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('promo-r1-fidelidade-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const TEL = '21955550001';

descrever('fidelidade — achados da auditoria de Promoções R1 (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, options: '-c timezone=UTC' }); // a sessão da nuvem (V46)
  const db: any = drizzle(pool, { schema });
  const svc = new FidelidadeService(db);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['fidelidade_resgate', 'fidelidade_ponto', 'fidelidade_ajuste', 'fidelidade_cliente', 'fidelidade_plano'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /** A empresa com um plano que dá R$ 5 de desconto (valor fixo). */
  async function loja(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste promo R1 fidelidade — ${nome}`]))[0].id as string;
    empresas.push(t);
    const plano = (
      await q(
        `insert into fidelidade_plano (tenant_id, nome, pontos_meta, recompensa_tipo, recompensa_valor) values ($1, 'Cartão', 10, 'valor_fixo', 5) returning id`,
        [t],
      )
    )[0].id as string;
    return { t, plano };
  }

  it('PROMO-R1-11: o prêmio resgatado que venceu sai da lista de prontos e não dá desconto — o mesmo critério ao listar e ao aplicar', async () => {
    const { t, plano } = await loja('R1-11');
    const id = (
      await q(
        `insert into fidelidade_resgate (tenant_id, plano_id, telefone, status, resgatado_em, prazo_em)
         values ($1, $2, $3, 'resgatado', now(), now() + interval '1 hour') returning id`,
        [t, plano, TEL],
      )
    )[0].id as string;
    // Antes do prazo: na lista e rende R$ 5 numa compra de R$ 30.
    expect((await svc.premiosParaUsar(t, TEL)).map((p: any) => p.id)).toEqual([id]);
    expect((await svc.avaliarPremio(t, id, TEL, [], 30)).desconto).toBe(5);
    // Passou do prazo: fora da lista (antes seguia lá) e desconto zero — a lista e a aplicação concordam.
    await q(`update fidelidade_resgate set prazo_em = now() - interval '1 minute' where id = $1`, [id]);
    expect(await svc.premiosParaUsar(t, TEL)).toEqual([]);
    expect((await svc.avaliarPremio(t, id, TEL, [], 30)).desconto).toBe(0);
    // No estado do cliente ele aparece como expirado (o robô só oferece 'disponivel' e 'resgatado').
    const st: any = await svc.statusCliente(t, TEL);
    expect(st.resgates.find((r: any) => r.id === id)?.status).toBe('expirado');
    // O prêmio resgatado sem prazo (indeterminado) segue valendo.
    const semPrazo = (
      await q(`insert into fidelidade_resgate (tenant_id, plano_id, telefone, status, resgatado_em) values ($1, $2, $3, 'resgatado', now()) returning id`, [
        t,
        plano,
        TEL,
      ])
    )[0].id as string;
    expect((await svc.premiosParaUsar(t, TEL)).map((p: any) => p.id)).toEqual([semPrazo]);
    expect(FidelidadeService.premioVencido(null)).toBe(false);
    expect(FidelidadeService.premioVencido(new Date(Date.now() - 1000))).toBe(true);
  });

  it('PROMO-R1-12 (irmã): o relatório de resgates de 04/12, com o banco em UTC, traz o das 23h30 do dia 04 e não o das 23h30 do dia 03', async () => {
    const { t, plano } = await loja('R1-12');
    const resgate = (quando: string) =>
      q(
        `insert into fidelidade_resgate (tenant_id, plano_id, telefone, status, resgatado_em) values ($1, $2, $3, 'resgatado', $4::timestamptz) returning id`,
        [t, plano, TEL, quando],
      ).then((r) => r[0].id as string);
    const noDia03 = await resgate('2026-12-03 23:30:00-03');
    const noDia04 = await resgate('2026-12-04 23:30:00-03');
    expect((await svc.relatorioPeriodo(t, '2026-12-04', '2026-12-04')).map((r) => r.id)).toEqual([noDia04]);
    expect((await svc.relatorioPeriodo(t, '2026-12-03', '2026-12-03')).map((r) => r.id)).toEqual([noDia03]);
    // O agrupado por dia também conta no dia de Brasília (antes: no dia da sessão — o das 23h30 caía no dia seguinte em UTC).
    expect(await svc.relatorioResgates(t, 'dia')).toEqual([
      { periodo: '2026-12-04', total: 1 },
      { periodo: '2026-12-03', total: 1 },
    ]);
    await expect(svc.relatorioPeriodo(t, '2026-12-05', '2026-12-04')).rejects.toThrow('depois do fim');
  });

  // ───────────── 2º PDF da rodada 1 (06/12/2026): PROMO-R1-30, 37, 38 e 39 ─────────────

  /** Uma empresa SEM plano (o plano de cada teste nasce pelo serviço) — com dois planos, o mesmo telefone pontuaria nos dois. */
  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste promo R1b fidelidade — ${nome}`]))[0].id as string;
    empresas.push(t);
    return t;
  }
  const saldoGravado = async (plano: string, tel = TEL) =>
    Number((await q(`select pontos from fidelidade_cliente where plano_id = $1 and telefone = $2`, [plano, tel]))[0]?.pontos ?? 0);
  /** Um pedido que pontua (sem o intervalo anti-abuso: o teste faz vários seguidos). */
  const pedido = (t: string, tel = TEL) => svc.pontuarPedido(t, { telefone: tel, pedidoId: randomUUID(), produtoIds: [] }, 0);
  const cartela = (meta: number) => ({ nome: `Cartela de ${meta}`, pontosMeta: meta, recompensaTipo: 'valor_fixo', recompensaValor: 5, ativo: true });

  // PROMO-R1-30: cartela de 3, quatro pedidos (um prêmio, sobra 1 ponto); a loja muda a meta para 5 e, no pedido seguinte, o
  // serviço dizia "ganhou 1 ponto" e o saldo caía de 1 para 0 — o recálculo tirava 5 do prêmio que custou 3. Agora o prêmio
  // guarda o custo e a meta nova vale só para os próximos.
  it('PROMO-R1-30: mudar a meta não muda o custo do prêmio já ganho — o saldo desconta o que ele custou', async () => {
    const t = await empresa('R1-30');
    const plano = await svc.salvarPlano(t, null, cartela(3));
    for (let i = 0; i < 4; i++) await pedido(t);
    expect(await saldoGravado(plano.id)).toBe(1);
    await svc.salvarPlano(t, null, { ...cartela(5), id: plano.id });
    const r = await pedido(t);
    expect(r.pontosGanhos).toBe(1);
    expect(await saldoGravado(plano.id)).toBe(2); // antes: 0 (5 − 5 × 1)
    expect(await q(`select pontos_custo from fidelidade_resgate where plano_id = $1`, [plano.id])).toEqual([{ pontos_custo: 3 }]);
    // A meta nova vale para o próximo prêmio: mais 3 pedidos completam os 5 e o prêmio novo custa 5.
    await pedido(t);
    await pedido(t);
    const fechou = await pedido(t);
    expect(fechou.premios).toHaveLength(1);
    expect(await saldoGravado(plano.id)).toBe(0);
    expect((await q(`select pontos_custo from fidelidade_resgate where plano_id = $1 order by pontos_custo`, [plano.id])).map((x) => x.pontos_custo)).toEqual([3, 5]);
    // O prêmio sem o custo (a linha que chega de uma loja que ainda não tem a coluna) vale a meta do plano, como antes.
    await q(`insert into fidelidade_resgate (tenant_id, plano_id, telefone, status) values ($1, $2, $3, 'disponivel')`, [t, plano.id, '21955550099']);
    await q(`insert into fidelidade_ajuste (tenant_id, plano_id, telefone, delta) values ($1, $2, $3, 7)`, [t, plano.id, '21955550099']);
    expect(await saldoGravado(plano.id, '21955550099')).toBe(2); // 7 − 5
  });

  // PROMO-R1-30, o servidor da loja: ele reaplica TODAS as migrations a cada atualização (ERR-640). A 274 recria a função do
  // recálculo e roda de novo a correção 4b ("lançamento de abertura" para quem não fecha com o extrato) — com a conta antiga
  // (meta de hoje × prêmios), quem ganhou um prêmio antes de a meta mudar recebia um lançamento falso e o saldo dobrava a
  // diferença no pedido seguinte. A 274 e a migration nova têm de fazer a MESMA conta.
  it('PROMO-R1-30: reaplicar a 274 (como a loja a cada atualização) não cria lançamento falso; a conta é a mesma da migration nova', async () => {
    const pasta = join(__dirname, '../../../../database/migrations');
    const m274 = readFileSync(join(pasta, '274_paridade_cashback_fidelidade.sql'), 'utf8');
    const nova = readdirSync(pasta).find((a) => a.endsWith('_fidelidade_custo_do_premio.sql'));
    expect(nova).toBeDefined();
    const mNova = readFileSync(join(pasta, nova!), 'utf8');
    const funcao = (s: string) => {
      const ini = s.indexOf('create or replace function fidelidade_pontos_do_extrato()');
      const fim = s.indexOf('$$ language plpgsql;', ini);
      expect([ini >= 0, fim > ini]).toEqual([true, true]);
      return s
        .slice(ini, fim)
        .split(/\r?\n/) // o checkout no Windows traz CRLF
        .map((l) => l.replace(/--.*$/, '').trim())
        .filter(Boolean)
        .join(' ');
    };

    const t = await empresa('R1-30 loja');
    const plano = await svc.salvarPlano(t, null, cartela(3));
    for (let i = 0; i < 4; i++) await pedido(t);
    await svc.salvarPlano(t, null, { ...cartela(5), id: plano.id });
    expect(await saldoGravado(plano.id)).toBe(1);
    // A correção 4b da fidelidade, o SQL REAL do arquivo, só nesta empresa (o banco do CI é dividido).
    const bloco = m274.slice(m274.indexOf('insert into fidelidade_ajuste', m274.indexOf('-- ── 4b)')), m274.indexOf('-- ── 5) Marcador'));
    const soEsta = bloco.replace('where c.plano_id is not null', 'where c.tenant_id = $1::uuid and c.plano_id is not null');
    expect(soEsta).not.toBe(bloco);
    await q(soEsta, [t]);
    expect(await q(`select delta from fidelidade_ajuste where plano_id = $1`, [plano.id])).toEqual([]); // antes: +2 (1 − (4 − 5))
    expect((await pedido(t)).pontosGanhos).toBe(1);
    expect(await saldoGravado(plano.id)).toBe(2); // antes: 4
    // E a função que a 274 recria (antes da migration nova, na mesma passada) faz a mesma conta que a da migration nova.
    expect(funcao(m274)).toBe(funcao(mNova));
  });

  // PROMO-R1-37: finalizar e depois marcar Ativo deixava o plano ligado e "finalizando": a vitrine o mostrava e o pedido ganhava
  // zero ponto. Agora reativar devolve a situação 'ativo' e a vitrine e a pontuação usam a mesma régua.
  it('PROMO-R1-37: reativar o plano finalizado o devolve à vitrine E à pontuação; a vitrine e a pontuação têm a mesma régua', async () => {
    const t = await empresa('R1-37');
    const plano = await svc.salvarPlano(t, null, cartela(10));
    await svc.finalizarPlano(t, plano.id);
    expect(await svc.planosPublicos(t)).toEqual([]);
    expect((await pedido(t)).pontosGanhos).toBe(0);
    const reativado = await svc.salvarPlano(t, null, { ...cartela(10), id: plano.id, ativo: true });
    expect(reativado).toMatchObject({ ativo: true, status: 'ativo' }); // antes: ativo=true e status=finalizando
    expect((await svc.planosPublicos(t)).map((p) => p.id)).toEqual([plano.id]);
    expect((await pedido(t)).pontosGanhos).toBe(1); // antes: 0
    expect(((await svc.statusCliente(t, TEL)).planos as any[]).map((p) => [p.id, p.ativo])).toEqual([[plano.id, true]]);
    // Desligar pela edição mantém a situação (o finalizado segue finalizado) e tira dos dois lugares.
    await svc.finalizarPlano(t, plano.id);
    const desligado = await svc.salvarPlano(t, null, { ...cartela(10), id: plano.id, ativo: false });
    expect(desligado).toMatchObject({ ativo: false, status: 'finalizando' });
    // O dado antigo (ligado e 'finalizando', gravado antes da correção): fora da vitrine E sem ponto — a mesma régua.
    await q(`update fidelidade_plano set ativo = true, status = 'finalizando' where id = $1`, [plano.id]);
    expect(await svc.planosPublicos(t)).toEqual([]);
    expect((await pedido(t)).pontosGanhos).toBe(0);
    const st: any = await svc.statusCliente(t, TEL);
    expect(st.planos.map((p: any) => [p.id, p.ativo])).toEqual([[plano.id, false]]); // tem saldo: aparece, sem pontuar
  });

  // PROMO-R1-38: com 1 ponto, retirar 3 gravava −3 no extrato e "informava" 0; o acréscimo seguinte informava 1 e o banco tinha 0
  // (os −3 ainda pesavam). Agora a retirada acima do saldo é recusada com o saldo e a resposta traz o saldo GRAVADO.
  it('PROMO-R1-38: retirar acima do saldo é recusado com o saldo disponível; a resposta é o saldo gravado', async () => {
    const t = await empresa('R1-38');
    const plano = await svc.salvarPlano(t, null, cartela(3));
    await pedido(t);
    expect(await saldoGravado(plano.id)).toBe(1);
    await expect(svc.ajustarPontos(t, plano.id, { telefone: TEL, delta: -3 })).rejects.toThrow('O cliente tem 1 ponto(s) neste plano: dá para retirar até 1.');
    expect(await q(`select delta from fidelidade_ajuste where plano_id = $1`, [plano.id])).toEqual([]); // nada no extrato
    expect(await svc.ajustarPontos(t, plano.id, { telefone: TEL, delta: -1 })).toEqual({ ok: true, saldo: 0, premiosGerados: 0 });
    await expect(svc.ajustarPontos(t, plano.id, { telefone: TEL, delta: -1 })).rejects.toThrow('O cliente não tem pontos neste plano para retirar.');
    const mais = await svc.ajustarPontos(t, plano.id, { telefone: TEL, delta: 1 });
    expect(mais).toEqual({ ok: true, saldo: 1, premiosGerados: 0 });
    expect((await svc.participantes(t, plano.id)).map((p) => p.pontos)).toEqual([1]); // a resposta e a lista concordam
    // O crédito que cruza a meta duas vezes: 1 + 7 = 8 → dois prêmios de 3 → sobram 2 (o gravado).
    expect(await svc.ajustarPontos(t, plano.id, { telefone: TEL, delta: 7 })).toEqual({ ok: true, saldo: 2, premiosGerados: 2 });
    expect(await saldoGravado(plano.id)).toBe(2);
  });

  // PROMO-R1-39: 10% de R$ 10,05 dava R$ 1,00 e de R$ 10,15, R$ 1,01 (`toFixed` em ponto flutuante). Em centavos, um arredondamento
  // só, como os cupons (ERR-1374): R$ 1,01 e R$ 1,02.
  it('PROMO-R1-39: o desconto percentual do prêmio sai em centavos, com um arredondamento só', () => {
    const conta = (recompensaTipo: string, recompensaValor: number, recompensaProdutos: string[], itens: LinhaDoPremio[], subtotal: number) =>
      contaDoPremio({ recompensaTipo, recompensaValor, recompensaProdutos }, itens, subtotal).desconto;
    expect(conta('percentual_proximo', 10, [], [], 10.05)).toBe(1.01);
    expect(conta('percentual_proximo', 10, [], [], 10.15)).toBe(1.02);
    const itens = [
      { produtoId: 'a', precoUnitario: 10.05, quantidade: 1 },
      { produtoId: 'b', precoUnitario: 3.35, quantidade: 3 },
    ];
    expect(conta('percentual_produtos', 10, ['a'], itens, 20.1)).toBe(1.01);
    expect(conta('percentual_produtos', 50, ['b'], itens, 20.1)).toBe(5.03); // 10,05 × 50% = 5,025 → 5,03
    expect(conta('valor_fixo', 5, [], [], 3.3)).toBe(3.3);
    expect(conta('valor_fixo', 5, [], [], 30)).toBe(5);
  });
});
