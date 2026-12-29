import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ComprasService } from '../compras/compras.service';
import { ContagemService } from '../contagem/contagem.service';
import { ProducaoService } from '../producao/producao.service';
import { RecebimentoService } from '../recebimento/recebimento.service';
import { CNPJ_COM_LETRAS, chaveDeTeste, comDigitoErrado, fotoDeTeste, provaDeTeste } from './destilado.teste-spec';
import { EstoqueService } from './estoque.service';
import { MovimentacoesService } from './movimentacoes.service';
import { ProdutosPlanilhaService } from './produtos-planilha.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DESTILADO SÓ ENTRA COM A NOTA (CF-12, mig 635), contra Postgres (TEST_PG_URL): cada porta por onde o saldo sobe, uma a uma, na nuvem e no
// servidor da loja. A lista das portas e a varredura do código estão em `common/destilado.spec.ts`.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('destilado-portas-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

descrever('destilado: nada entra sem a chave da nota (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const eventos = { emit: jest.fn() } as any;
  const antes = process.env.EDGE_MODE;
  const q = (s: string, p: any[] = []) => repetirNoImpasse(async () => (await pool.query(s, p)).rows);

  beforeAll(() => {
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });
  afterEach(() => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
  });

  const recusa = async (p: Promise<unknown>): Promise<any> => {
    try {
      await p;
    } catch (e: any) {
      return typeof e?.getResponse === 'function' ? e.getResponse() : { erro: e };
    }
    throw new Error('não recusou');
  };

  /** Uma loja com o gin marcado, o limão sem marca, três pessoas na equipe e um fornecedor. */
  async function casa(nome: string) {
    const t = randomUUID();
    await q('insert into empresa (id, nome) values ($1, $2)', [t, `Destilado ${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja 1', 'America/Sao_Paulo') returning id`, [t]))[0].id as string;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Gerente', 'gerente') returning id`, [t]))[0].id;
    const pessoa = async (n: string, senha?: string) =>
      (await q('insert into colaborador (tenant_id, nome, funcao_id, senha_hash) values ($1, $2, $3, $4) returning id', [t, n, funcao, senha ? await bcrypt.hash(senha, 4) : null]))[0].id as string;
    const ana = await pessoa('Ana Exemplo', 'senha-gerente');
    const beto = await pessoa('Beto Exemplo');
    const caio = await pessoa('Caio Exemplo');
    const insumo = async (n: string, marcado = false) =>
      (
        await q(
          `insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio, alcool, destilado, destilado_em)
           values ($1, $2, 'garrafa', 40, $3, $3, case when $3::text is null then null else now() - interval '30 days' end) returning id`,
          [t, n, marcado ? 'sim' : null],
        )
      )[0].id as string;
    const gin = await insumo('Gin da casa', true);
    const limao = await insumo('Limão');
    const fornecedor = (await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Adega Exemplo') returning id`, [t]))[0].id as string;
    const auditoria = new AuditoriaService(db);
    return {
      t, loja, ana, beto, caio, gin, limao, insumo, fornecedor,
      compras: new ComprasService(db, eventos, auditoria),
      notas: new RecebimentoService(db, auditoria, eventos),
      estoque: new EstoqueService(db, auditoria),
      movimentacoes: new MovimentacoesService(db, auditoria, eventos),
      contagem: new (ContagemService as any)(db, eventos, auditoria) as ContagemService,
      producao: new ProducaoService(db, auditoria),
      prova: (numero: number, o: object = {}) => provaDeTeste(t, numero, [ana, beto], o),
    };
  }
  type Casa = Awaited<ReturnType<typeof casa>>;
  const ator = (c: Casa) => ({ colaboradorId: c.ana, categoria: 'gerente', permissoes: { ver_financeiro: true } });

  const saldo = async (item: string) =>
    Number((await q(`select coalesce(sum(case tipo when 'saida' then -quantidade else quantidade end), 0)::float8 as s from movimento_estoque where item_id = $1`, [item]))[0].s);
  const provas = (c: Casa) =>
    q(`select item_id::text as item, origem, chave, lote, desfeita_em is null as viva from destilado_entrada where tenant_id = $1 order by conferida_em, id`, [c.t]);
  const mov = async (c: Casa, item: string, tipo: 'entrada' | 'saida' | 'ajuste', quantidade: number, min: number) =>
    (
      await q(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, created_at)
         values ($1, $2, $3, $4, $5, 40, 'teste', now() - make_interval(mins => $6)) returning id`,
        [c.t, c.loja, item, tipo, quantidade, min],
      )
    )[0].id as string;

  /** Um pedido aberto com 6 garrafas de gin e 10 limões. `linha(item)`: a linha dele no pedido. */
  async function pedido(c: Casa, itens: [string, number][] = [[c.gin, 6], [c.limao, 10]]) {
    const p: any = await c.compras.createLista(c.t, { nome: 'Adega', fornecedorId: c.fornecedor, itens: itens.map(([itemId, quantidade]) => ({ itemId, quantidade, custoUnitario: 40 })) } as any, c.loja);
    const det: any = await c.compras.getLista(c.t, p.id, c.loja);
    const linha = (item: string) => det.itens.find((i: any) => i.itemId === item);
    const receber = (prova?: object | null, o: Record<string, object> = {}) =>
      c.compras.receber(
        c.t, p.id, c.ana,
        { itens: det.itens.map((i: any) => ({ compraItemId: i.id, qtdRecebida: Number(i.quantidade), ...(prova && i.itemId === c.gin ? { destilado: prova } : {}), ...(o[i.itemId] ?? {}) })) } as any,
        c.loja,
      );
    const situacao = async () => (await q('select status from compra_lista where id = $1', [p.id]))[0].status as string;
    return { id: p.id as string, linha, receber, situacao };
  }
  async function nota(c: Casa, itens: [string, number][] = [[c.gin, 6], [c.limao, 10]]) {
    const n: any = await c.notas.create(c.t, { fornecedorId: c.fornecedor, notaRef: '77', itens: itens.map(([itemId, qtdRecebida]) => ({ itemId, qtdEsperada: qtdRecebida, qtdRecebida, custoUnitario: 40 })) } as any, c.loja);
    const det: any = await c.notas.findOne(c.t, n.id, c.loja);
    const linha = (item: string) => det.itens.find((i: any) => i.itemId === item);
    const confirmar = (prova?: object | null, opcoes: object = {}) =>
      c.notas.confirmar(c.t, c.ana, 'gerente', n.id, c.loja, { ...opcoes, ...(prova ? { destilados: [{ linhaId: linha(c.gin).id, ...prova }] as any } : {}) });
    const situacao = async () => (await q('select status from recebimento where id = $1', [n.id]))[0].status as string;
    return { id: n.id as string, linha, confirmar, situacao };
  }

  describe.each([
    ['na nuvem', undefined],
    ['no servidor da loja', 'true'],
  ])('%s', (_onde, edge) => {
    beforeEach(() => {
      if (edge) process.env.EDGE_MODE = edge;
      else delete process.env.EDGE_MODE;
    });

    it('o pedido: sem a chave, com o dígito errado ou faltando prova, nada entra, nem o resto; com tudo, entra e a prova fica guardada', async () => {
      const c = await casa('pedido');
      const p = await pedido(c);
      expect([p.linha(c.gin).destilado, p.linha(c.limao).destilado]).toEqual([true, false]);
      const parado = async () => expect([await p.situacao(), await saldo(c.gin), await saldo(c.limao), await provas(c)]).toEqual(['aberta', 0, 0, []]);

      const sem = await recusa(p.receber());
      expect(sem).toMatchObject({ statusCode: 409, code: 'DESTILADO_SEM_NOTA', details: { motivo: 'sem_chave', itemIds: [c.gin], linhas: [p.linha(c.gin).id] } });
      expect(sem.message).toContain('"Gin da casa"');
      expect(sem.message).toContain('deixe este item sem marcar');
      await parado();
      const certa = c.prova(501);
      expect(await recusa(p.receber({ ...certa, chave: comDigitoErrado(certa.chave) }))).toMatchObject({ statusCode: 400, code: 'CHAVE_NAO_CONFERE', details: { motivo: 'digito' } });
      expect(await recusa(p.receber({ ...certa, chave: certa.chave.slice(0, 40) }))).toMatchObject({ code: 'CHAVE_NAO_CONFERE', details: { motivo: 'tamanho' } });
      expect(await recusa(p.receber({ ...certa, chave: chaveDeTeste(501, { modelo: '57' }) }))).toMatchObject({ code: 'CHAVE_NAO_CONFERE', details: { motivo: 'modelo' } });
      expect(await recusa(p.receber({ chave: certa.chave }))).toMatchObject({ statusCode: 409, code: 'DESTILADO_FALTA_PROVA', details: { falta: ['lacre', 'rotulo', 'lote', 'pessoas'] } });
      expect(await recusa(p.receber({ ...certa, fotoRotulo: certa.fotoLacre }))).toMatchObject({ code: 'DESTILADO_FALTA_PROVA', details: { falta: ['rotulo'] } });
      expect(await recusa(p.receber({ ...certa, fotoLacre: fotoDeTeste(randomUUID()) }))).toMatchObject({ statusCode: 400, code: 'FOTO_INVALIDA' });
      expect(await recusa(p.receber({ ...certa, pessoas: [c.ana, randomUUID()] }))).toMatchObject({ statusCode: 400, code: 'PESSOA_INVALIDA' });
      await parado();

      await expect(p.receber({ ...certa, chave: certa.chave.replace(/(\d{4})/g, '$1 ') })).resolves.toMatchObject({ ok: true });
      expect([await p.situacao(), await saldo(c.gin), await saldo(c.limao)]).toEqual(['recebida', 6, 10]);
      expect(await provas(c)).toEqual([{ item: c.gin, origem: 'compra', chave: certa.chave, lote: 'L-501', viva: true }]);
      expect(await q('select codigo from lote where item_id = $1', [c.gin])).toEqual([{ codigo: 'L-501' }]);
    });

    it('o pedido: o destilado que não veio não pede nada, e o resto entra', async () => {
      const c = await casa('não veio');
      const p = await pedido(c);
      await expect(p.receber(null, { [c.gin]: { qtdRecebida: 0 } })).resolves.toMatchObject({ ok: true });
      expect([await saldo(c.gin), await saldo(c.limao), await provas(c)]).toEqual([0, 10, []]);
    });

    it('a nota avulsa, e a que o Mister lança pelo mesmo caminho: sem a chave não entra; com ela, entra', async () => {
      const c = await casa('avulsa');
      const n = await nota(c);
      const sem = await recusa(n.confirmar());
      expect(sem).toMatchObject({ statusCode: 409, code: 'DESTILADO_SEM_NOTA', details: { motivo: 'sem_chave', linhas: [n.linha(c.gin).id] } });
      expect(sem.message).toContain('toque em "Devolver" neste item');
      expect(await recusa(n.confirmar(null, { semConta: true }))).toMatchObject({ code: 'DESTILADO_SEM_NOTA' }); // `mister-notas.service.ts`
      const certa = c.prova(601);
      expect(await recusa(n.confirmar({ ...certa, chave: comDigitoErrado(certa.chave) }))).toMatchObject({ code: 'CHAVE_NAO_CONFERE' });
      expect([await n.situacao(), await saldo(c.gin), await saldo(c.limao), await provas(c)]).toEqual(['aberto', 0, 0, []]);
      expect(await recusa(c.notas.confirmar(c.t, c.ana, 'gerente', n.id, c.loja, { destilados: [{ linhaId: randomUUID(), ...certa }] as any }))).toMatchObject({ code: 'LINHA_INVALIDA' });

      await expect(n.confirmar(certa)).resolves.toMatchObject({ ok: true });
      expect([await n.situacao(), await saldo(c.gin), await saldo(c.limao)]).toEqual(['conferido', 6, 10]);
      expect(await provas(c)).toEqual([{ item: c.gin, origem: 'recebimento', chave: certa.chave, lote: 'L-601', viva: true }]);
    });

    it('a nota avulsa: o destilado devolvido ao vendedor não entra, não vai à conta e não segura o resto; só destilado volta por aqui', async () => {
      const c = await casa('devolvida');
      const linhas = async (n: { id: string }) =>
        q(
          `select ri.item_id::text as item, ri.qtd_esperada::float8 as esperada, ri.qtd_recebida::float8 as recebida, ri.divergencia, ri.obs
             from recebimento_item ri where ri.recebimento_id = $1 order by ri.item_id = $2 desc`,
          [n.id, c.gin],
        );
      const conta = async (n: { id: string }) => (await q('select valor::float8 as v from titulo_financeiro where origem_id = $1', [n.id])).map((x) => x.v);
      const RECADO = 'Voltou ao vendedor, sem entrar no estoque: 6 garrafas.';

      // A nota tem número: ela cobrou as 6, e a linha fica como a do item que não veio.
      const n = await nota(c);
      const limao = await recusa(c.notas.confirmar(c.t, c.ana, 'gerente', n.id, c.loja, { destilados: [{ linhaId: n.linha(c.limao).id, devolver: true }] as any }));
      expect(limao).toMatchObject({ statusCode: 400, code: 'LINHA_INVALIDA' });
      expect([await n.situacao(), await saldo(c.gin), await saldo(c.limao)]).toEqual(['aberto', 0, 0]);
      await expect(n.confirmar({ devolver: true })).resolves.toEqual({ ok: true, entradas: 1, devolvidas: 1 });
      expect([await n.situacao(), await saldo(c.gin), await saldo(c.limao), await provas(c), await conta(n)]).toEqual(['conferido', 0, 10, [], [400]]);
      expect(await linhas(n)).toEqual([
        { item: c.gin, esperada: 6, recebida: 0, divergencia: 'nao_veio', obs: RECADO },
        { item: c.limao, esperada: 10, recebida: 10, divergencia: 'ok', obs: null },
      ]);

      // Sem número, sem chave: nenhuma nota cobrou. Com a chave digitada antes de devolver, cobrou.
      const semNumero = async (corpo: object) => {
        const m: any = await c.notas.create(c.t, { fornecedorId: c.fornecedor, itens: [{ itemId: c.gin, qtdRecebida: 6, custoUnitario: 40, obs: 'Caixa aberta' }] } as any, c.loja);
        const det: any = await c.notas.findOne(c.t, m.id, c.loja);
        await expect(c.notas.confirmar(c.t, c.ana, 'gerente', m.id, c.loja, { destilados: [{ linhaId: det.itens[0].id, ...corpo }] as any })).resolves.toEqual({ ok: true, entradas: 0, devolvidas: 1 });
        return { conta: await conta(m), linha: (await linhas(m))[0] };
      };
      expect(await semNumero({ devolver: true })).toEqual({ conta: [], linha: { item: c.gin, esperada: 0, recebida: 0, divergencia: 'ok', obs: `Caixa aberta · ${RECADO}` } });
      expect(await semNumero({ devolver: true, chave: c.prova(611).chave })).toMatchObject({ linha: { esperada: 6, recebida: 0, divergencia: 'nao_veio' } });
      expect([await saldo(c.gin), await provas(c)]).toEqual([0, []]);
      expect((await q(`select detalhe from audit_log where tenant_id = $1 and acao = 'confirmou_recebimento' order by seq limit 1`, [c.t]))[0].detalhe).toEqual({ entradas: 1, devolvidas: 1 });
    });

    it('o lançamento à mão: a entrada é recusada; a saída e o acerto para menos passam', async () => {
      const c = await casa('à mão');
      await mov(c, c.gin, 'entrada', 8, 600);
      const lancar = (o: object) => c.estoque.createMovimento(c.t, { itemId: c.gin, ...o } as any, c.loja, ator(c) as any);
      const e = await recusa(lancar({ tipo: 'entrada', quantidade: 6 }));
      expect(e).toMatchObject({ statusCode: 409, code: 'DESTILADO_SEM_NOTA', details: { motivo: 'sem_chave', itemIds: [c.gin] } });
      expect(e.message).toContain('Estoque › Recebimento');
      expect(await saldo(c.gin)).toBe(8);
      await lancar({ tipo: 'saida', quantidade: 2 });
      await lancar({ tipo: 'ajuste', quantidade: -1 });
      expect(await saldo(c.gin)).toBe(5);
      await expect(lancar({ tipo: 'saida', quantidade: -3 })).rejects.toThrow('maior que zero');
      expect(await saldo(c.gin)).toBe(5);
    });

    it('o acerto para mais: livre na primeira contagem depois da marca; depois, até o que saiu desde ela', async () => {
      const c = await casa('acerto');
      await mov(c, c.gin, 'entrada', 8, 600);
      const contar = (saldoContado: number) => c.estoque.createMovimento(c.t, { itemId: c.gin, tipo: 'ajuste', saldoContado, motivo: 'contei' } as any, c.loja, ator(c) as any);
      await contar(12); // o que já estava na casa quando alguém marcou o produto
      expect(await saldo(c.gin)).toBe(12);
      const e = await recusa(contar(13));
      expect(e).toMatchObject({ statusCode: 409, code: 'DESTILADO_SEM_NOTA', details: { motivo: 'acima_do_que_saiu', cabe: 0 } });
      expect(e.message).toContain('nada saiu');
      await c.estoque.createMovimento(c.t, { itemId: c.gin, tipo: 'saida', quantidade: 3 } as any, c.loja, ator(c) as any);
      expect(await recusa(contar(13))).toMatchObject({ details: { motivo: 'acima_do_que_saiu', cabe: 3 } });
      await contar(11); // duas garrafas tinham saído a mais no sistema
      expect(await saldo(c.gin)).toBe(11);
      // A contagem que tirou garrafa demais volta: ela mesma diz quanto tirou.
      await contar(6);
      expect(await recusa(contar(12))).toMatchObject({ details: { cabe: 5 } });
      await contar(11);
      expect(await saldo(c.gin)).toBe(11);
    });

    it('a contagem: a leitura fica, o estoque não passa do que as notas cobrem, e a resposta diz por quê', async () => {
      const c = await casa('contagem');
      await mov(c, c.gin, 'entrada', 8, 600);
      await mov(c, c.limao, 'entrada', 5, 600);
      const lista: any = await c.contagem.createLista(c.t, { nome: 'Bar', recorrencia: 'avulsa', itemIds: [c.gin, c.limao] } as any, c.loja);
      const contar = async (gin: number, limao: number) => {
        const exec: any = await c.contagem.iniciarExecucao(c.t, lista.id, c.ana, c.loja);
        return c.contagem.salvarContagem(c.t, exec.id, c.ana, { aplicarAjuste: true, itens: [{ itemId: c.gin, contado: gin }, { itemId: c.limao, contado: limao }] } as any) as Promise<any>;
      };
      expect(await contar(9, 7)).toMatchObject({ ajustados: 2, recontar: [] }); // a primeira, depois da marca
      const r = await contar(15, 20);
      expect(r).toMatchObject({ ok: true, ajustados: 1, concluida: true, recontar: [{ itemId: c.gin, motivo: 'destilado_sem_nota' }] });
      expect([await saldo(c.gin), await saldo(c.limao)]).toEqual([9, 20]);
      expect(await q(`select contado::float8 as contado, recontar_motivo from contagem_item where item_id = $1 order by contado_em desc limit 1`, [c.gin])).toEqual([{ contado: 15, recontar_motivo: 'destilado_sem_nota' }]);
      expect(eventos.emit).toHaveBeenCalledWith('kds.alerta.sistema', expect.objectContaining({ tenantId: c.t, detalhe: expect.stringContaining('com a chave') }));
      expect(await contar(7, 20)).toMatchObject({ recontar: [] }); // para menos, sempre
      expect(await saldo(c.gin)).toBe(7);
    });

    it('a correção em Movimentações: aumentar uma entrada pede a prova dela; diminuir e desfazer passam', async () => {
      const c = await casa('correção');
      const corrigir = async (id: string, quantidade: number, o: object = {}) =>
        c.movimentacoes.corrigir(c.t, id, { quantidade, motivo: 'conferi', linhaVista: await viva(id), senha: 'senha-gerente', chave: `chave-${randomUUID()}`, ...o }, c.loja, ator(c) as any);
      const viva = async (raiz: string) =>
        (await q(`select id from movimento_estoque where (id = $1 or corrige_id = $1) and quantidade > 0 order by created_at desc, id limit 1`, [raiz]))[0].id as string;
      // A que já estava na casa quando alguém marcou: não tem a nota guardada.
      const velha = await mov(c, c.gin, 'entrada', 8, 600);
      const e = await recusa(corrigir(velha, 10));
      expect(e).toMatchObject({ statusCode: 409, code: 'DESTILADO_SEM_NOTA', details: { motivo: 'sem_prova', itemIds: [c.gin] } });
      expect(await saldo(c.gin)).toBe(8);
      await corrigir(velha, 7);
      expect(await saldo(c.gin)).toBe(7);

      const p = await pedido(c);
      await p.receber(c.prova(701));
      const [{ movimento_id: raiz }] = await q('select movimento_id from destilado_entrada where tenant_id = $1', [c.t]);
      await corrigir(raiz, 12, { custoUnitario: 40 }); // o resto da mesma nota
      expect(await saldo(c.gin)).toBe(19);
      await c.movimentacoes.desfazer(c.t, raiz, { motivo: 'devolvi', linhaVista: await viva(raiz), senha: 'senha-gerente', chave: `chave-${randomUUID()}` }, c.loja, ator(c) as any);
      expect([await saldo(c.gin), (await provas(c)).map((x) => x.viva)]).toEqual([7, [false]]);
    });

    it('a mesma nota não dá entrada duas vezes no mesmo produto; desfeito o recebimento, ela volta a valer', async () => {
      const c = await casa('mesma chave');
      const rum = await c.insumo('Rum da casa', true);
      const certa = c.prova(801);
      const p1 = await pedido(c);
      await p1.receber(certa);
      const p2 = await pedido(c);
      const e = await recusa(p2.receber(c.prova(801)));
      expect(e).toMatchObject({ statusCode: 409, code: 'NOTA_JA_USADA', details: { itemId: c.gin, origem: 'compra', documentoId: p1.id } });
      expect(e.message).toContain('por Ana');
      const n = await nota(c);
      expect(await recusa(n.confirmar(c.prova(801)))).toMatchObject({ code: 'NOTA_JA_USADA' });
      expect(await saldo(c.gin)).toBe(6);
      // A mesma nota com outro destilado: é outra linha dela.
      const doRum = await nota(c, [[rum, 3]]);
      await c.notas.confirmar(c.t, c.ana, 'gerente', doRum.id, c.loja, { destilados: [{ linhaId: doRum.linha(rum).id, ...c.prova(801) }] as any });
      expect(await saldo(rum)).toBe(3);

      const desfeito: any = await c.movimentacoes.desfazerRecebimento(c.t, { tipo: 'pedido', id: p1.id }, { motivo: 'caiu errado', senha: 'senha-gerente', chave: `chave-${randomUUID()}` }, c.loja, ator(c) as any);
      expect(desfeito).toMatchObject({ ok: true });
      expect([await saldo(c.gin), await p1.situacao()]).toEqual([0, 'aberta']);
      expect(await recusa(p1.receber())).toMatchObject({ code: 'DESTILADO_SEM_NOTA' }); // de novo, com a prova de novo
      await expect(p1.receber(c.prova(801))).resolves.toMatchObject({ ok: true });
      expect(await saldo(c.gin)).toBe(6);
      expect((await provas(c)).filter((x) => x.item === c.gin).map((x) => x.viva)).toEqual([false, true]);
    });

    it('a nota de quem tem CNPJ com letras: entra, com a chave inteira guardada, e a mesma de novo é recusada', async () => {
      const c = await casa('com letras');
      const chave = chaveDeTeste(851, { cnpj: CNPJ_COM_LETRAS });
      const p = await pedido(c);
      expect(await recusa(p.receber({ ...c.prova(851), chave: comDigitoErrado(chave) }))).toMatchObject({ statusCode: 400, code: 'CHAVE_NAO_CONFERE', details: { motivo: 'digito' } });
      const curta = await recusa(p.receber({ ...c.prova(851), chave: chave.replace(/[A-Z]/g, '') }));
      expect(curta).toMatchObject({ statusCode: 400, code: 'CHAVE_NAO_CONFERE', details: { motivo: 'tamanho' } });
      expect(curta.message).toContain('Se o CNPJ de quem vendeu tem letras, elas entram também.');
      expect(await saldo(c.gin)).toBe(0);

      const escrita = `NFe ${chave.toLowerCase().replace(/(.{4})/g, '$1 ')}`;
      await expect(p.receber({ ...c.prova(851), chave: escrita })).resolves.toMatchObject({ ok: true });
      expect([await saldo(c.gin), (await provas(c)).map((x) => x.chave)]).toEqual([6, [chave]]);
      const n = await nota(c);
      expect(await recusa(n.confirmar({ ...c.prova(851), chave }))).toMatchObject({ statusCode: 409, code: 'NOTA_JA_USADA', details: { itemId: c.gin, origem: 'compra', documentoId: p.id } });
      expect(await saldo(c.gin)).toBe(6);
    });

    it('a produção: o destilado feito na casa não entra enquanto tiver a marca', async () => {
      const c = await casa('produção');
      await q(`update item_estoque set unidade_medida = 'unidade' where id = $1`, [c.gin]);
      const ficha = (await q(`insert into ficha_tecnica (tenant_id, nome, rendimento, rendimento_unidade) values ($1, 'Licor da casa', 1, 'unidade') returning id`, [c.t]))[0].id as string;
      await mov(c, c.limao, 'entrada', 10, 600);
      await q(`insert into ficha_ingrediente (tenant_id, ficha_id, item_id, insumo_nome, quantidade, unidade, fator_correcao) values ($1, $2, $3, 'Limão', 1, 'garrafa', 1)`, [c.t, ficha, c.limao]);
      const e = await recusa(c.producao.produzir(c.t, c.ana, 'gerente', { fichaId: ficha, quantidade: 2, itemSaidaId: c.gin } as any, undefined, c.loja));
      expect(e).toMatchObject({ statusCode: 409, code: 'DESTILADO_SEM_NOTA' });
      expect(e.message).toContain('tire a marca');
      expect([await saldo(c.gin), await saldo(c.limao)]).toEqual([0, 10]);
      await q(`update item_estoque set destilado = null where id = $1`, [c.gin]);
      await c.producao.produzir(c.t, c.ana, 'gerente', { fichaId: ficha, quantidade: 2, itemSaidaId: c.gin } as any, undefined, c.loja);
      expect(await saldo(c.gin)).toBe(2);
    });

    it('a planilha: cria produto novo sem a marca, também o que tem nome de destilado, e nunca mexe no que já existe', async () => {
      const c = await casa('planilha');
      const planilha = new ProdutosPlanilhaService(db, c.estoque, new AuditoriaService(db));
      await planilha.importar(
        c.t,
        { itens: [{ nome: 'Vodca nova', unidadeMedida: 'garrafa', quantidade: 4 }, { nome: 'Gin da casa', unidadeMedida: 'garrafa', quantidade: 30 }] } as any,
        c.loja, ator(c) as any,
      );
      const [nova] = await q(`select id, destilado from item_estoque where tenant_id = $1 and nome = 'Vodca nova'`, [c.t]);
      expect([nova.destilado, await saldo(nova.id), await saldo(c.gin)]).toEqual([null, 4, 0]);
    });

    it('sem a marca, tudo entra como sempre, por todas as portas, e nada fica guardado', async () => {
      const c = await casa('sem marca');
      await q(`update item_estoque set destilado = null, destilado_em = null where id = $1`, [c.gin]);
      const p = await pedido(c);
      expect(p.linha(c.gin).destilado).toBe(false);
      await p.receber();
      await (await nota(c)).confirmar();
      await c.estoque.createMovimento(c.t, { itemId: c.gin, tipo: 'entrada', quantidade: 5 } as any, c.loja, ator(c) as any);
      await c.estoque.createMovimento(c.t, { itemId: c.gin, tipo: 'ajuste', saldoContado: 40 } as any, c.loja, ator(c) as any);
      await c.estoque.createMovimento(c.t, { itemId: c.gin, tipo: 'ajuste', saldoContado: 60 } as any, c.loja, ator(c) as any);
      expect([await saldo(c.gin), await provas(c)]).toEqual([60, []]);
    });

    it('a resposta "não é destilado" também não pede nada', async () => {
      const c = await casa('não é');
      await q(`update item_estoque set destilado = 'nao' where id = $1`, [c.gin]);
      await (await pedido(c)).receber();
      expect(await saldo(c.gin)).toBe(6);
    });
  });

  it('a mesma chave em duas notas ao mesmo tempo: uma entra, a outra é recusada', async () => {
    const c = await casa('corrida');
    const [a, b] = [await nota(c, [[c.gin, 6]]), await nota(c, [[c.gin, 6]])];
    const trava = await pool.connect();
    try {
      await trava.query('begin');
      const [{ pid }] = (await trava.query('select pg_backend_pid() as pid')).rows;
      await trava.query('select 1 from item_estoque where id = $1 for update', [c.gin]);
      const juntas = [a.confirmar(c.prova(901)), b.confirmar(c.prova(901))];
      juntas.forEach((x) => x.catch(() => undefined));
      const presas = async () =>
        (
          await q(
            `with recursive p(pid) as (
               select a.pid from pg_stat_activity a where $1 = any(pg_blocking_pids(a.pid))
               union select a.pid from pg_stat_activity a join p on p.pid = any(pg_blocking_pids(a.pid)))
             select count(*)::int as n from p`,
            [pid],
          )
        )[0].n as number;
      let n = 0;
      for (let i = 0; i < 160 && (n = await presas()) < 2; i++) await new Promise((r) => setTimeout(r, 50));
      expect(n).toBeGreaterThanOrEqual(2);
      await trava.query('commit');
      const r = await Promise.allSettled(juntas);
      expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.getResponse()).toMatchObject({ code: 'NOTA_JA_USADA' });
      expect(await saldo(c.gin)).toBe(6);
    } finally {
      await trava.query('rollback').catch(() => undefined);
      trava.release();
    }
  });
});
