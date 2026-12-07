import { BadRequestException, ConflictException, ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { FichasService } from './fichas.service';
import { fichaSemCusto } from './ficha-sem-custo';
import { UpdateFichaDto } from './dto/update-ficha.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, "Rodada 1" (PDF de 06/12/2026, main c5dbae14), FRENTE C — a EDIÇÃO da ficha técnica, contra o Postgres real
// (TEST_PG_URL), com os números do auditor:
//  • EST-R1-76: a opção "Sem pão" aponta a LINHA do pão (`complemento_opcao.ficha_ingrediente_id`); mudar só o nome da ficha pela
//    tela reenviava a composição, as linhas voltavam com outro id e a venda seguinte com "Sem pão" baixava 1 pão. Agora a linha que
//    continua fica com o mesmo id (pelo id que a tela manda ou pelo mesmo ingrediente) e a opção da linha que saiu é conciliada.
//  • EST-R1-81: o 2º gestor com a ficha aberta antes de o 1º acrescentar o queijo mudava só o preço e a composição voltava a 2
//    linhas. Agora a troca da composição confere a VERSÃO que a tela abriu, com a ficha travada: diferente → 409 com a ficha atual,
//    nada gravado; e a tela manda só o que mudou (o preço sozinho não leva a composição).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ficha-r1c-edicao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const pelaApi = (corpo: any) => pipe.transform(corpo, { type: 'body', metatype: UpdateFichaDto, data: '' }) as Promise<UpdateFichaDto>;

descrever('ficha técnica — a edição preserva as linhas e confere a versão (auditoria do Estoque R1, frente C)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fichas = new FichasService(db, auditoria);
  const vendas = new VendasService(db, auditoria, eventos, new ProducaoPedidoService(db, auditoria, eventos), new FiscalService(db, auditoria), {} as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const edgeOriginal = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    // O banco do CI é o de uma loja: faltam as tabelas só-nuvem que o cartão da cozinha consulta ao nascer.
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    if (edgeOriginal !== undefined) process.env.EDGE_MODE = edgeOriginal;
    if (empresas.length) {
      for (const t of ['impressao_job', 'producao_pedido', 'lancamento_caixa', 'movimento_estoque', 'comanda', 'caixa_sessao',
        'complemento_opcao', 'complemento_grupo', 'produto', 'ficha_ingrediente', 'ficha_tecnica', 'item_estoque', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  }, 120_000);

  // A loja do auditor: pão e carne em unidade; X-Burguer (R$ 20) = 1 pão + 1 carne; opção "Sem pão" ligada à linha do pão.
  async function loja() {
    const t = (await q(`insert into empresa (nome) values ('teste ficha r1c edicao') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Presidente','presidente') returning id`, [t]))[0].id as string;
    const ator = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1,'Pessoa de teste',$2) returning id`, [t, funcao]))[0].id as string;
    await q(`insert into caixa_sessao (tenant_id, unidade_id, status, origem, aberta_por_id) values ($1,$2,'aberta','pdv',$3)`, [t, u, ator]);
    const item = async (nome: string) => {
      const id = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1,$2,'unidade',2) returning id`, [t, nome]))[0].id as string;
      await q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade, custo_unitario) values ($1,$2,'entrada',100,2)`, [t, id]);
      return id;
    };
    const pao = await item('Pão de teste');
    const carne = await item('Carne de teste');
    const queijo = await item('Queijo de teste');
    const brioche = await item('Pão brioche de teste');
    const ficha: any = await fichas.create(t, {
      nome: 'X-Burguer',
      rendimento: 1,
      precoVenda: 20,
      ingredientes: [
        { insumoNome: 'Pão de teste', itemId: pao, quantidade: 1, unidade: 'unidade', custoUnitario: 2 },
        { insumoNome: 'Carne de teste', itemId: carne, quantidade: 1, unidade: 'unidade', custoUnitario: 2 },
      ],
    } as any);
    const lanche = (await q(
      `insert into produto (tenant_id, codigo, nome, preco_venda, vai_para_producao, controla_estoque, ficha_id)
       values ($1,'XB1','X-Burguer','20.00',false,true,$2) returning id`,
      [t, ficha.id],
    ))[0].id as string;
    const linhaPao = ficha.ingredientes.find((i: any) => i.itemId === pao).id as string;
    const grupo = (await q(`insert into complemento_grupo (tenant_id, produto_id, nome, tipo) values ($1,$2,'Retirar','remover') returning id`, [t, lanche]))[0].id as string;
    const semPao = (await q(
      `insert into complemento_opcao (tenant_id, grupo_id, nome, ficha_ingrediente_id) values ($1,$2,'Sem pão',$3) returning id`,
      [t, grupo, linhaPao],
    ))[0].id as string;
    return { t, u, ator, pao, carne, queijo, brioche, ficha: ficha.id as string, lanche, linhaPao, semPao };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  /** Vende 1 X-Burguer no balcão com "Sem pão" e devolve o que saiu do estoque (item → quantidade). */
  async function vendaSemPao(l: Loja): Promise<Record<string, number>> {
    const r: any = await vendas.vendaBalcao(l.t, l.ator, 'presidente', {
      itens: [{ produtoId: l.lanche, quantidade: 1, complementos: [l.semPao] }], forma: 'dinheiro', unidadeId: l.u,
    } as any, null);
    const linhas = await q(`select item_id, quantidade::float8 as q from movimento_estoque where tenant_id = $1 and ref_id = $2 and tipo = 'saida'`, [l.t, r.comandaId]);
    return Object.fromEntries(linhas.map((x: any) => [x.item_id, x.q]));
  }
  /** A composição como a tela antiga mandava: sem o id das linhas. */
  const comoATelaAntiga = (f: any) =>
    f.ingredientes.map((i: any) => ({
      insumoNome: i.insumoNome, quantidade: Number(i.quantidade), unidade: i.unidade, fatorCorrecao: Number(i.fatorCorrecao),
      custoUnitario: Number(i.custoUnitario), itemId: i.itemId ?? undefined, subFichaId: i.subFichaId ?? undefined,
      somenteDelivery: !!i.somenteDelivery, somenteBalcao: !!i.somenteBalcao,
    }));
  /** A composição como a tela nova manda: cada linha com o id que a gaveta abriu. */
  const comoATelaNova = (f: any) => f.ingredientes.map((i: any, n: number) => ({ id: i.id, ...comoATelaAntiga(f)[n] }));
  const linhasVivas = (fichaId: string) =>
    q(`select id, item_id, quantidade::float8 as q from ficha_ingrediente where ficha_id = $1 and deleted_at is null order by ordem, id`, [fichaId]);

  it('EST-R1-76: mudar só o NOME pela tela antiga (reenvia a composição sem id) — a venda com "Sem pão" segue sem baixar pão', async () => {
    const l = await loja();
    const controle = await vendaSemPao(l);
    expect(controle[l.pao]).toBeUndefined(); // a venda de controle: 0 pão
    expect(controle[l.carne]).toBe(1);

    const aberta: any = await fichas.getOne(l.t, l.ficha);
    await fichas.update(l.t, l.ficha, { nome: 'X-Burguer da casa', ingredientes: comoATelaAntiga(aberta) } as any);
    // A linha do pão continua a MESMA (antes: outra linha, outro id — a opção ficava apontando a apagada).
    expect((await linhasVivas(l.ficha)).find((x: any) => x.item_id === l.pao)?.id).toBe(l.linhaPao);
    const depois = await vendaSemPao(l);
    expect(depois[l.pao]).toBeUndefined(); // antes: 1 pão
    expect(depois[l.carne]).toBe(1);
  });

  it('EST-R1-76: a tela nova manda o id de cada linha pela API — a linha mudada fica no lugar, com o mesmo id', async () => {
    const l = await loja();
    const aberta: any = await fichas.getOne(l.t, l.ficha);
    const ids = (await linhasVivas(l.ficha)).map((x: any) => x.id).sort();
    const ingredientes = comoATelaNova(aberta).map((i: any) => (i.itemId === l.carne ? { ...i, quantidade: 2 } : i));
    const corpo = await pelaApi({ ingredientes, versaoComposicao: aberta.versaoComposicao });
    expect((corpo as any).ingredientes.map((i: any) => i.id).sort()).toEqual(ids); // o id passa pelo pipe da API (V100)
    const salva: any = await fichas.update(l.t, l.ficha, corpo);
    expect(salva.opcoesSemIngrediente).toEqual([]);
    const vivas = await linhasVivas(l.ficha);
    expect(vivas.map((x: any) => x.id).sort()).toEqual(ids);
    expect(vivas.find((x: any) => x.item_id === l.carne)?.q).toBe(2);
    // Nenhuma linha nova nem apagada: a troca foi no lugar.
    expect((await q(`select count(*)::int as n from ficha_ingrediente where ficha_id = $1`, [l.ficha]))[0].n).toBe(2);
    const venda = await vendaSemPao(l);
    expect([venda[l.pao], venda[l.carne]]).toEqual([undefined, 2]);
  });

  it('EST-R1-76: o pão trocado pelo brioche — a resposta diz que "Sem pão" ficou sem ingrediente; o pão que volta à ficha devolve a ligação', async () => {
    const l = await loja();
    const aberta: any = await fichas.getOne(l.t, l.ficha);
    const ingredientes = comoATelaNova(aberta).map((i: any) =>
      i.itemId === l.pao ? { ...i, itemId: l.brioche, insumoNome: 'Pão brioche de teste' } : i,
    );
    const salva: any = await fichas.update(l.t, l.ficha, { ingredientes, versaoComposicao: aberta.versaoComposicao } as any);
    expect(salva.opcoesSemIngrediente).toEqual(['Sem pão']);
    // A linha do pão saiu (exclusão lógica), o brioche é OUTRA linha: "Sem pão" não tira o brioche.
    expect((await q(`select deleted_at is not null as saiu from ficha_ingrediente where id = $1`, [l.linhaPao]))[0].saiu).toBe(true);
    expect((await vendaSemPao(l))[l.brioche]).toBe(1);

    // O pão volta à ficha (acrescentar): a opção passa a apontar a linha nova do pão.
    await fichas.addIngrediente(l.t, l.ficha, { insumoNome: 'Pão de teste', itemId: l.pao, quantidade: 1, unidade: 'unidade', custoUnitario: 2 } as any);
    const novaDoPao = (await linhasVivas(l.ficha)).find((x: any) => x.item_id === l.pao)!.id;
    expect((await q(`select ficha_ingrediente_id as f from complemento_opcao where id = $1`, [l.semPao]))[0].f).toBe(novaDoPao);
    const venda = await vendaSemPao(l);
    expect([venda[l.pao], venda[l.brioche], venda[l.carne]]).toEqual([undefined, 1, 1]);
  });

  it('EST-R1-81: o 2º gestor com a ficha aberta antes do queijo — preço R$ 25 + composição velha → 409 com a atual, nada gravado', async () => {
    const l = await loja();
    const doPrimeiro: any = await fichas.getOne(l.t, l.ficha);
    const doSegundo: any = await fichas.getOne(l.t, l.ficha); // os dois abrem a ficha com 2 ingredientes
    expect(doSegundo.versaoComposicao).toBe(doPrimeiro.versaoComposicao);

    // O 1º acrescenta o queijo (3 linhas).
    const queijo = { insumoNome: 'Queijo de teste', itemId: l.queijo, quantidade: 1, unidade: 'unidade', fatorCorrecao: 1, custoUnitario: 2 };
    const doPrimeiroSalva: any = await fichas.update(l.t, l.ficha, {
      ingredientes: [...comoATelaNova(doPrimeiro), queijo], versaoComposicao: doPrimeiro.versaoComposicao,
    } as any);
    expect(doPrimeiroSalva.ingredientes).toHaveLength(3);
    expect(doPrimeiroSalva.versaoComposicao).not.toBe(doPrimeiro.versaoComposicao);

    // O 2º, no formulário velho, muda o preço e manda a composição de 2 linhas (o cenário do auditor): 409, nada se grava.
    const erro: any = await fichas
      .update(l.t, l.ficha, { precoVenda: 25, ingredientes: comoATelaNova(doSegundo), versaoComposicao: doSegundo.versaoComposicao } as any)
      .catch((e) => e);
    expect(erro).toBeInstanceOf(ConflictException);
    const resposta: any = erro.getResponse();
    expect(resposta.code).toBe('FICHA_ALTERADA');
    expect(resposta.details.atual.ingredientes).toHaveLength(3);
    expect(Number(resposta.details.atual.precoVenda)).toBe(20);
    expect(await linhasVivas(l.ficha)).toHaveLength(3); // antes: 2 — o queijo sumia
    expect(Number((await q(`select preco_venda from ficha_tecnica where id = $1`, [l.ficha]))[0].preco_venda)).toBe(20);

    // A tela nova manda só o que mudou: o preço sozinho entra e a composição do 1º fica.
    const soOPreco: any = await fichas.update(l.t, l.ficha, await pelaApi({ precoVenda: 25 }));
    expect(Number(soOPreco.precoVenda)).toBe(25);
    expect(soOPreco.ingredientes).toHaveLength(3);
    // A composição sem a versão não passa pela porta da API (a tela sempre a manda).
    await expect(pelaApi({ ingredientes: comoATelaNova(doSegundo) })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('EST-R1-81: quem não vê custo não recebe a versão (ela resume o custo de cada linha — ERR-166)', async () => {
    const l = await loja();
    const f: any = await fichas.getOne(l.t, l.ficha);
    expect(typeof f.versaoComposicao).toBe('string');
    expect(fichaSemCusto(f).versaoComposicao).toBeNull();
  });

  it('EST-R1-81: duas trocas da composição com a MESMA versão ao mesmo tempo — a 2ª espera a 1ª e recebe 409', async () => {
    const l = await loja();
    const aberta: any = await fichas.getOne(l.t, l.ficha);
    const queijo = { insumoNome: 'Queijo de teste', itemId: l.queijo, quantidade: 1, unidade: 'unidade', fatorCorrecao: 1, custoUnitario: 2 };
    // Segura a trava da estrutura das fichas da empresa (a que a troca pega primeiro) para as duas edições se cruzarem.
    const segura = await pool.connect();
    try {
      await segura.query('begin');
      await segura.query(`select pg_advisory_xact_lock(hashtext($1), 0)`, [`fichas-estrutura:${l.t}`]);
      const pid = (await segura.query('select pg_backend_pid() as pid')).rows[0].pid as number;
      const a = fichas.update(l.t, l.ficha, { ingredientes: [...comoATelaNova(aberta), queijo], versaoComposicao: aberta.versaoComposicao } as any);
      const b = fichas.update(l.t, l.ficha, { ingredientes: comoATelaNova(aberta).slice(0, 1), versaoComposicao: aberta.versaoComposicao } as any);
      a.catch(() => undefined);
      b.catch(() => undefined);
      // As duas presas ATRÁS desta conexão (V72), não "qualquer espera do banco".
      const limite = Date.now() + 15_000;
      let presas = 0;
      while (Date.now() < limite) {
        presas = (await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]))[0].n;
        if (presas >= 2) break;
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(presas).toBe(2);
      await segura.query('commit');
      const [ra, rb] = await Promise.allSettled([a, b]);
      const ok = [ra, rb].filter((r) => r.status === 'fulfilled');
      const recusadas = [ra, rb].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(ok).toHaveLength(1); // antes: as duas gravavam, a última apagava a outra
      expect(recusadas).toHaveLength(1);
      expect(recusadas[0].reason).toBeInstanceOf(ConflictException);
      // O que ficou é inteiro o da que entrou.
      const venceu: any = (ok[0] as PromiseFulfilledResult<any>).value;
      expect((await linhasVivas(l.ficha)).map((x: any) => x.id).sort()).toEqual(venceu.ingredientes.map((i: any) => i.id).sort());
    } finally {
      await segura.query('rollback').catch(() => undefined);
      segura.release();
    }
  });
});
