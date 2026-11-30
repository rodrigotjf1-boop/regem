import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';
import { EquipamentoService } from '../equipamento/equipamento.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO KDS, RODADA 2 — rota da cozinha, estações e configuração (Postgres real):
//  • KDS-R2-02: o KDS da REDE usado por duas filiais — a filial A mandá-lo para um KDS só dela desviava o cartão da filial B
//    para lá. Agora cada filial tem o "vai para" dela para o KDS da rede, e o KDS de outra filial nunca é destino;
//  • KDS-R2-09: duas abas na Rota — a 2ª só renomeava uma etapa e desfazia o "vai para" que a 1ª salvou. Agora 409;
//  • KDS-R2-06: falha ao gravar o destino novo do produto não apaga mais o destino que funcionava;
//  • KDS-R1-29: duas abas salvando avisos diferentes do mesmo KDS — as duas mudanças ficam;
//  • KDS-R1-30: o simulador diz que o papel espera o KDS quando a impressão é adiada (a mesma regra da venda).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-r2-rota-config-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('KDS rodada 2 — rota, estações e configuração (Postgres)', () => {
  let pool: Pool;
  let svc: ProducaoPedidoService;
  const T = randomUUID();
  const [A, B] = [randomUUID(), randomUUID()];
  // N = KDS da rede (sem loja); DA e DB = o despacho só de cada filial.
  const [N, DA, DB, CHAPA_A, MONT_A, DESP_A] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const ATOR = { id: randomUUID(), perfil: 'gerente' };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const proximo = async (id: string) => (await q(`select proximo_kds_id as p from equipamento where id = $1`, [id]))[0].p;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = new ProducaoPedidoService(
      drizzle(pool, { schema }) as any,
      { registrar: async () => undefined } as any,
      { emit: () => undefined } as any,
      undefined,
      { ativo: async () => true } as any, // o módulo KDS ligado
    );
    await q(`insert into empresa (id, nome) values ($1,'kds r2 rota')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$3,'Filial A'), ($2,$3,'Filial B')`, [A, B, T]);
    const kds = (id: string, loja: string | null, nome: string, escopo: string, prox: string | null = null, ativo = true) =>
      q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, escopo, ativo, proximo_kds_id) values ($1,$2,$3,$4,$5,'kds',$6,$7,$8)`, [
        id, T, loja, nome, 'tok-' + id, escopo, ativo, prox,
      ]);
    await kds(DA, A, 'Despacho A', 'despacho');
    await kds(DB, B, 'Despacho B', 'despacho');
    await kds(N, null, 'Chapa da rede', 'producao');
    await kds(DESP_A, A, 'Saída A', 'despacho');
    await kds(MONT_A, A, 'Montagem A', 'producao', DESP_A);
    await kds(CHAPA_A, A, 'Grelha A', 'producao', MONT_A);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['kds_tela_ajuste', 'kds_cor_config', 'produto_destino_producao', 'produto', 'delivery_config', 'equipamento', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('KDS-R2-02: cada filial manda o KDS da rede para o despacho DELA; o cartão de cada uma segue o seu; o cadastro não muda', async () => {
    const rotaDe = async (loja: string) => (await svc.rotaDaCozinha(T, loja)).etapas;
    // B primeiro, depois A — o caso do relatório.
    await svc.salvarRotaDaCozinha(T, ATOR, B, { etapas: [{ nome: '', kds: [N] }, { nome: '', kds: [DB] }], vai: { [N]: DB } });
    expect(await rotaDe(B)).toEqual([{ nome: '', kds: [N] }, { nome: '', kds: [DB] }]);
    await svc.salvarRotaDaCozinha(T, ATOR, A, {
      etapas: [{ nome: '', kds: [N, CHAPA_A] }, { nome: '', kds: [MONT_A] }, { nome: '', kds: [DA, DESP_A] }],
      vai: { [N]: DA, [CHAPA_A]: MONT_A, [MONT_A]: DESP_A },
    });
    const prox = (estacao: string, loja: string) => (svc as any).proximoDaEstacao(T, estacao, loja);
    expect(await prox(N, B)).toBe(DB); // o cartão da filial B continua indo para o despacho de B
    expect(await prox(N, A)).toBe(DA);
    expect(await proximo(N)).toBeNull(); // o cadastro do KDS da rede não virou o de uma filial
    // A leitura da rota de cada filial mostra o "vai para" dela.
    const kdsB = (await svc.rotaDaCozinha(T, B)).kds.find((k: any) => k.id === N);
    expect(kdsB?.proximoKdsId).toBe(DB);
  });

  it('KDS-R2-02: um "vai para" antigo do cadastro para o KDS de OUTRA filial não leva o cartão para lá (termina)', async () => {
    await q(`update equipamento set proximo_kds_id = $2 where id = $1`, [N, DA]);
    await q(`update kds_cor_config set rota = rota - $2::text where tenant_id = $1 and unidade_id is null`, [T, `vai:${B}`]);
    expect(await (svc as any).proximoDaEstacao(T, N, B)).toBeNull();
    expect(await (svc as any).proximoDaEstacao(T, N, A)).toBe(DA);
    await q(`update equipamento set proximo_kds_id = null where id = $1`, [N]);
  });

  it('KDS-R2-09: salvar com a rota lida ANTES da mudança da outra aba → 409 e nada gravado; com a rota de agora, grava', async () => {
    const lida = await svc.rotaDaCozinha(T, A);
    const base = { etapas: lida.etapas, vai: Object.fromEntries(lida.kds.map((k: any) => [k.id, k.proximoKdsId ?? null])) };
    // A 1ª aba muda o "vai para" da Grelha (direto para a Saída).
    await svc.salvarRotaDaCozinha(T, ATOR, A, { etapas: lida.etapas, vai: { ...base.vai, [CHAPA_A]: DESP_A }, base });
    expect(await proximo(CHAPA_A)).toBe(DESP_A);
    // A 2ª aba (aberta antes) só renomeia a 1ª etapa e manda a rota inteira que tinha lido.
    const renomeada = [{ ...lida.etapas[0], nome: 'Fogo' }, ...lida.etapas.slice(1)];
    await expect(svc.salvarRotaDaCozinha(T, ATOR, A, { etapas: renomeada, vai: base.vai, base })).rejects.toMatchObject({ status: 409 });
    expect(await proximo(CHAPA_A)).toBe(DESP_A); // a mudança da 1ª aba ficou
    // Relida a rota, a mesma renomeação passa.
    const agora = await svc.rotaDaCozinha(T, A);
    const base2 = { etapas: agora.etapas, vai: Object.fromEntries(agora.kds.map((k: any) => [k.id, k.proximoKdsId ?? null])) };
    await svc.salvarRotaDaCozinha(T, ATOR, A, { etapas: [{ ...agora.etapas[0], nome: 'Fogo' }, ...agora.etapas.slice(1)], vai: base2.vai, base: base2 });
    expect((await svc.rotaDaCozinha(T, A)).etapas[0].nome).toBe('Fogo');
    expect(await proximo(CHAPA_A)).toBe(DESP_A);
  });

  it('KDS-R2-06: a falha ao gravar o destino novo do produto não apaga o destino que funcionava', async () => {
    const P = randomUUID();
    await q(`insert into produto (id, tenant_id, nome, preco_venda, vai_para_producao) values ($1,$2,'Batata',10,true)`, [P, T]);
    await svc.setDestinosProduto(T, P, [CHAPA_A]);
    const funcao = `falha_kds_r2_${Date.now()}`;
    await q(`create function ${funcao}() returns trigger language plpgsql as $$ begin
               if new.equipamento_id = '${MONT_A}'::uuid then raise exception 'falha simulada na inclusão'; end if; return new; end $$`);
    await q(`create trigger ${funcao} before insert on produto_destino_producao for each row execute function ${funcao}()`);
    try {
      await expect(svc.setDestinosProduto(T, P, [MONT_A])).rejects.toThrow(/falha simulada/);
    } finally {
      await q(`drop trigger if exists ${funcao} on produto_destino_producao`);
      await q(`drop function if exists ${funcao}()`);
    }
    const ficou = await q(`select equipamento_id from produto_destino_producao where tenant_id = $1 and produto_id = $2`, [T, P]);
    expect(ficou.map((r: any) => r.equipamento_id)).toEqual([CHAPA_A]);
  });

  it('KDS-R1-29: duas abas salvando avisos DIFERENTES do mesmo KDS ao mesmo tempo — as duas mudanças ficam', async () => {
    await svc.salvarAvisosDoKds(T, ATOR as any, CHAPA_A, { avisos: { farol: true, estoque: true } }, A);
    // Uma terceira conexão segura a linha: os dois salvares leem e gravam enquanto ela está presa (a corrida do relatório).
    const trava = await pool.connect();
    try {
      await trava.query('begin');
      await trava.query(`select 1 from kds_tela_ajuste where id = $1 for update`, [CHAPA_A]);
      const um = svc.salvarAvisosDoKds(T, ATOR as any, CHAPA_A, { avisos: { farol: false } }, A);
      const dois = svc.salvarAvisosDoKds(T, ATOR as any, CHAPA_A, { avisos: { estoque: false } }, A);
      await new Promise((r) => setTimeout(r, 400));
      await trava.query('commit');
      await Promise.all([um, dois]);
    } finally {
      trava.release();
    }
    const [l] = await q(`select avisos from kds_tela_ajuste where id = $1`, [CHAPA_A]);
    expect(l.avisos).toMatchObject({ farol: false, estoque: false });
  });

  it('KDS-R1-30: com "adiar a produção até o KDS" e um KDS que imprime ao avançar, o simulador diz que o papel espera o KDS', async () => {
    const P = randomUUID();
    const IMP = randomUUID();
    // Modo comum (nenhum KDS marcou produto): em estações a via não se adia.
    await q(`delete from produto_destino_producao where tenant_id = $1`, [T]);
    await q(`insert into produto (id, tenant_id, nome, preco_venda, vai_para_producao) values ($1,$2,'Suco',8,true)`, [P, T]);
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, faz_producao, padrao) values ($1,$2,$3,'Cozinha papel',$4,'impressora',true,true,true)`,
      [IMP, T, A, 'tok-' + IMP],
    );
    const antes = await svc.simularRotaDoProduto(T, A, P);
    expect((antes as any).papelEsperaOKds).toBe(false);
    await q(`insert into delivery_config (tenant_id, unidade_id, adiar_producao_ate_kds) values ($1,$2,true)`, [T, A]);
    await q(`update equipamento set imprime_ao_avancar = true where id = $1`, [MONT_A]);
    const depois = await svc.simularRotaDoProduto(T, A, P);
    expect((depois as any).papelEsperaOKds).toBe(true);
  });

  // KDS-R2-02, os dois caminhos que ainda ignoravam a filial do KDS da rede: a gaveta "Configurar este KDS" (e o cadastro em
  // Equipamentos) e a fila do KDS da rede aberto SEM loja (o aparelho da rede, "todas as lojas").
  describe('KDS-R2-02: o KDS da rede na gaveta e na fila sem loja', () => {
    const T2 = randomUUID();
    const [A2, B2] = [randomUUID(), randomUUID()];
    const [REDE, MONT, DR, DA2, MA2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const prox = (estacao: string, loja: string) => (svc as any).proximoDaEstacao(T2, estacao, loja);
    const rota = (r: any) => q(`update kds_cor_config set rota = $2::jsonb where tenant_id = $1 and unidade_id is null`, [T2, JSON.stringify(r)]);
    const cartao = async (loja: string, destino: string | null) => {
      const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, total) values ($1,$2,'fechada',10) returning id`, [T2, loja]))[0].id;
      const [c] = await q(
        `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, destino_equipamento_id, origem, status, senha, senha_prefixo)
         values ($1,$2,$3,'kds',$4,'delivery','recebido',5,'D') returning id`,
        [T2, loja, cmd, destino],
      );
      return c.id as string;
    };
    beforeAll(async () => {
      await q(`insert into empresa (id, nome) values ($1,'kds r2-02 rede')`, [T2]);
      await q(`insert into unidade (id, tenant_id, nome) values ($1,$3,'Filial A'), ($2,$3,'Filial B')`, [A2, B2, T2]);
      const kds = (id: string, loja: string | null, nome: string, escopo = 'producao') =>
        q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, escopo, ativo) values ($1,$2,$3,$4,$5,'kds',$6,true)`, [
          id, T2, loja, nome, 'tok-' + id, escopo,
        ]);
      await kds(REDE, null, 'Chapa da rede');
      await kds(MONT, null, 'Montagem da rede');
      await kds(DR, null, 'Despacho da rede', 'despacho');
      await kds(DA2, A2, 'Despacho A', 'despacho');
      await kds(MA2, A2, 'Montagem A');
      await q(`insert into kds_cor_config (tenant_id, unidade_id, rota) values ($1, null, '{}'::jsonb)`, [T2]);
    });
    afterAll(async () => {
      for (const t of ['producao_pedido', 'comanda', 'kds_cor_config', 'equipamento', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T2]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [T2]).catch(() => undefined);
    });

    it('a gaveta grava o "vai para" do KDS da rede SÓ na loja escolhida; sem loja, pede a loja; o cadastro não muda', async () => {
      await rota({ [`vai:${A2}`]: { [REDE]: DA2 } });
      await expect((svc as any).setFluxoDoKds(T2, REDE, { proximoKdsId: MA2 }, ATOR as any, null)).rejects.toThrow(/escolha a loja/);
      expect(await (svc as any).setFluxoDoKds(T2, REDE, { proximoKdsId: MA2 }, ATOR as any, A2)).toMatchObject({ proximoKdsId: MA2, mudou: true });
      expect(await prox(REDE, A2)).toBe(MA2); // na A mudou de verdade (antes: o cadastro mudava e o `vai:A` vencia)
      expect(await prox(REDE, B2)).toBeNull(); // a B segue o cadastro, que não mudou
      expect(await proximo(REDE)).toBeNull();
      // o KDS só da A não serve à B; repetir o mesmo valor não muda nada
      await expect((svc as any).setFluxoDoKds(T2, REDE, { proximoKdsId: MA2 }, ATOR as any, B2)).rejects.toThrow(/outra loja/);
      expect(await (svc as any).setFluxoDoKds(T2, REDE, { proximoKdsId: MA2 }, ATOR as any, A2)).toMatchObject({ mudou: false });
      // o CADASTRO do KDS da rede (Equipamentos) não aponta para o KDS de uma loja numa empresa com várias
      const equip = new EquipamentoService(drizzle(pool) as any, { registrar: async () => undefined } as any);
      await expect(equip.setProximoKds(T2, REDE, MA2)).rejects.toThrow(/Rota da cozinha/);
      expect(await proximo(REDE)).toBeNull();
    });

    it('a fila do KDS da rede sem loja: o cartão novo entra só onde ele é o começo da corrente NA LOJA do cartão', async () => {
      // cadastro: Chapa e Montagem terminam; só na filial B a Chapa manda para a Montagem
      await rota({ [`vai:${B2}`]: { [REDE]: MONT } });
      const deA = await cartao(A2, null);
      const deB = await cartao(B2, null);
      const naFila = async (kds: string) => ((await svc.filaKds(T2, { equipamentoId: kds })) as any).pedidos.map((c: any) => c.id);
      const mont = await naFila(MONT);
      expect(mont).toContain(deA); // na A a Montagem é começo de corrente
      expect(mont).not.toContain(deB); // na B ela recebe da Chapa: o cartão novo não pula a Chapa
      expect(await naFila(REDE)).toEqual(expect.arrayContaining([deA, deB]));
    });

    it('o despacho da rede sem loja: o caminho até ele é o de cada filial', async () => {
      await rota({ [`vai:${B2}`]: { [REDE]: DR } });
      const deA = await cartao(A2, REDE); // na A a Chapa termina: não vem ao despacho
      const deB = await cartao(B2, REDE); // na B a Chapa manda para o despacho da rede
      const desp: any = await svc.filaDespacho(T2, DR);
      const ids = desp.pedidos.flatMap((p: any) => (p.cartoes ?? []).map((c: any) => c.id));
      expect(ids).toContain(deB);
      expect(ids).not.toContain(deA);
    });
  });

  it('P-02: a empresa que voltou a ter uma loja só — salvar a Rota muda o KDS da rede (o "vai para" antigo da loja sai)', async () => {
    const T3 = randomUUID();
    const L3 = randomUUID();
    const [R3, M3, D3] = [randomUUID(), randomUUID(), randomUUID()];
    try {
      await q(`insert into empresa (id, nome) values ($1,'kds p-02')`, [T3]);
      await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja que ficou')`, [L3, T3]);
      const kds = (id: string, loja: string | null, nome: string, escopo = 'producao') =>
        q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, escopo, ativo) values ($1,$2,$3,$4,$5,'kds',$6,true)`, [
          id, T3, loja, nome, 'tok-' + id, escopo,
        ]);
      await kds(R3, null, 'Chapa da rede');
      await kds(M3, L3, 'Montagem');
      await kds(D3, L3, 'Despacho', 'despacho');
      // do tempo das duas lojas: nesta, a Chapa da rede ia direto ao despacho
      await q(`insert into kds_cor_config (tenant_id, unidade_id, rota) values ($1, null, $2::jsonb)`, [T3, JSON.stringify({ [`vai:${L3}`]: { [R3]: D3 } })]);
      expect(await (svc as any).proximoDaEstacao(T3, R3, L3)).toBe(D3);
      await svc.salvarRotaDaCozinha(T3, ATOR, L3, {
        etapas: [{ nome: '', kds: [R3] }, { nome: '', kds: [M3] }, { nome: '', kds: [D3] }],
        vai: { [R3]: M3, [M3]: D3, [D3]: null },
      });
      expect(await (svc as any).proximoDaEstacao(T3, R3, L3)).toBe(M3); // antes: o `vai:<loja>` antigo vencia (D3)
      expect((await svc.rotaDaCozinha(T3, L3)).kds.find((k: any) => k.id === R3)?.proximoKdsId).toBe(M3);
    } finally {
      for (const t of ['kds_cor_config', 'equipamento', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T3]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [T3]).catch(() => undefined);
    }
  });

  it('KDS-R1-09: desligar no app (= REVOGAR) o KDS do meio não corta a etapa seguinte no 1º salvar da Rota', async () => {
    // Empresa de uma loja só, A → B → C. No app o único "desligar" é Revogar (ativo = false E revogado_em): antes a Rota
    // não listava o revogado, montava A e C juntos na 1ª etapa, a tela trocava o "vai para" de A por "termina aqui" e o
    // 1º salvar (até só renomear) gravava A sem destino — a operação, que pulava B e levava a C, passava a terminar em A.
    const T9 = randomUUID();
    const L9 = randomUUID();
    const [KA, KB, KC] = [randomUUID(), randomUUID(), randomUUID()];
    const equip = new EquipamentoService(drizzle(pool) as any, { registrar: async () => undefined } as any);
    await q(`insert into empresa (id, nome) values ($1,'kds r1-09')`, [T9]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja única')`, [L9, T9]);
    const kds = (id: string, nome: string, prox: string | null) =>
      q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, escopo, ativo, proximo_kds_id) values ($1,$2,$3,$4,$5,'kds','producao',true,$6)`, [
        id, T9, L9, nome, 'tok-' + id, prox,
      ]);
    try {
      await kds(KC, 'Montagem', null);
      await kds(KB, 'Forno', KC);
      await kds(KA, 'Chapa', KB);
      await equip.revogar(T9, KB, null, null);
      const prox = (estacao: string) => (svc as any).proximoDaEstacao(T9, estacao, L9);
      expect(await prox(KA)).toBe(KC); // a operação pula o revogado
      const lida = await svc.rotaDaCozinha(T9, L9);
      expect(lida.etapas.map((e: any) => e.kds)).toEqual([[KA], [KB], [KC]]); // o revogado do meio fica na etapa dele
      expect(lida.kds.find((k: any) => k.id === KB)).toMatchObject({ ativo: false, revogado: true });
      // A tela (`iniciarEdicao` + `paraSalvar`): o "vai para" de cada KDS como veio, só a 1ª etapa renomeada.
      const vai = Object.fromEntries(lida.kds.map((k: any) => [k.id, k.proximoKdsId ?? null]));
      const base = { etapas: lida.etapas, vai };
      await svc.salvarRotaDaCozinha(T9, ATOR, L9, { etapas: [{ ...lida.etapas[0], nome: 'Fogo' }, ...lida.etapas.slice(1)], vai, base });
      expect(await proximo(KA)).toBe(KB);
      expect(await prox(KA)).toBe(KC); // continua chegando à Montagem
      // Relida (agora pela rota salva), o revogado continua na etapa dele.
      expect((await svc.rotaDaCozinha(T9, L9)).etapas.map((e: any) => e.kds)).toEqual([[KA], [KB], [KC]]);
      // O revogado SOLTO (ninguém manda para ele) continua fora da Rota.
      const KX = randomUUID();
      await kds(KX, 'KDS antigo', null);
      await equip.revogar(T9, KX, null, null);
      expect((await svc.rotaDaCozinha(T9, L9)).kds.some((k: any) => k.id === KX)).toBe(false);
    } finally {
      for (const t of ['kds_cor_config', 'equipamento', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T9]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [T9]).catch(() => undefined);
    }
  });
});
