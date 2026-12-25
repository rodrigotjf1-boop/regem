import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Client, Pool } from 'pg';
import { PoolComEmpresa, comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { esquecerCliente, esquecerNaTransacao } from '../cliente/esquecer-cliente';
import { PedidoEmAndamentoError, Pessoa, acharAPessoa, chaveDePessoa, soDaFicha } from './a-pessoa';
import { apagarPeloMapa, condicaoDaLinha } from './apagar-pelo-mapa';
import { BancoDaNuvem, bancoDaNuvem } from './banco-da-nuvem.teste-spec';
import { colunasDasMigrations } from './colunas-das-migrations.teste-spec';
import { linhasDaLimpeza } from './mapa-dos-dados';
import { Consulta, FICAM, Gente, Semeada, fotoDasLinhas, novaPessoa, olhoNoBanco, semearAPessoa } from './semear-a-pessoa.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O "APAGAR" CONTRA O BANCO INTEIRO. Uma linha da pessoa em CADA tabela da limpeza, num banco com todas as migrations; apaga pela porta única; e
// procura o nome, a rua e o telefone dela em TODAS as tabelas. O que o mapa esquecer aparece aqui pelo nome da tabela.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('apagar-pelo-mapa.spec: sem TEST_PG_URL — a prova contra o banco foi PULADA');

describe('de quem é o telefone', () => {
  it('o mesmo número escrito de vários jeitos dá uma chave só; o que não é de uma pessoa não dá nenhuma', () => {
    const jeitos = ['11987654321', '1187654321', '+55 (11) 98765-4321', '+55 11 8765-4321', '0055 11 98765 4321', '011987654321'];
    expect(new Set(jeitos.map(chaveDePessoa))).toEqual(new Set(['11987654321']));
    expect(chaveDePessoa('(11) 3123-4567')).toBe('1131234567');
    // A central do aplicativo, o de enfeite, o curto, o vazio e o que fica no lugar do apagado.
    expect(['0800 700 0800', '(11) 99999-9999', '11 98888-8888', '4004-1234', '', null, 'apagado ghij'].map(chaveDePessoa)).toEqual([null, null, null, null, null, null, null]);
  });
});

descrever('apagar pelo mapa (Postgres com todas as migrations)', () => {
  jest.setTimeout(60_000);
  const T = randomUUID();
  const OUTRA_EMPRESA = randomUUID();
  const CENTRO = randomUUID();
  const NORTE = randomUUID();
  const DA_OUTRA = randomUUID();
  const APP = `apagar-mapa-${process.pid}`;
  const DIA = 86_400_000;
  /** As tabelas em que a ficha de vaga dela aparece, além das que ficam. */
  const DA_VAGA = ['candidato', 'candidato_curso', 'candidato_evento', 'candidato_experiencia', 'mister_aviso', 'pre_entrevista', 'vaga_aviso'];
  let banco: BancoDaNuvem;
  let pool: Pool;
  let db: any;
  let olho: Awaited<ReturnType<typeof olhoNoBanco>>;
  const q: Consulta = (texto, valores = []) => pool.query(texto, valores).then((r) => r.rows);

  beforeAll(async () => {
    banco = await bancoDaNuvem('apagar_mapa');
    pool = new Pool({ connectionString: banco.url, max: 6, application_name: APP });
    db = drizzle(pool);
    olho = await olhoNoBanco(banco.url);
    await q(`insert into empresa (id, nome) values ($1, 'Teste apagar'), ($2, 'Outra empresa')`, [T, OUTRA_EMPRESA]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1, $4, 'Loja Centro'), ($2, $4, 'Loja Norte'), ($3, $5, 'Loja da outra')`, [CENTRO, NORTE, DA_OUTRA, T, OUTRA_EMPRESA]);
  }, 300_000);
  afterAll(async () => {
    await olho?.fechar();
    await pool?.end();
    await banco?.fechar();
  }, 60_000);

  const semear = (g: Gente) => semearAPessoa(q, g);
  /** Tudo o que é dela, com a ficha de vaga: o que a tela da loja faz depois do PIN. */
  const apagarTudo = (quem: { clienteId: string } | { candidatoId: string }, conexao: any = db) => conexao.transaction(async (tx: any) => {
    const p = await acharAPessoa(tx, T, quem, { travar: true, comVaga: true });
    return esquecerNaTransacao(tx, p!, 'cliente', 'candidato');
  }) as Promise<Record<string, number>>;

  /** Um pedido solto: concluído há três dias, com o nome e o telefone de `g` e sem cadastro, até que `campos` diga outra coisa. */
  const pedido = async (g: Gente, campos: Record<string, any> = {}): Promise<string> => {
    const v: Record<string, any> = {
      tenant_id: g.tenantId, unidade_id: g.unidadeId, canal: 'proprio', status: 'concluido', numero: 501, cliente_nome: g.nome, cliente_telefone: g.outroJeito, endereco: g.rua,
      criado_em: new Date(Date.now() - 3 * DIA), ...campos,
    };
    const nomes = Object.keys(v);
    return (await q(`insert into pedido_externo (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, Object.values(v)))[0].id;
  };
  const oPedido = async (id: string) => (await q(`select * from pedido_externo where id = $1`, [id]))[0];
  const cadastro = async (g: Gente, telefone = g.telefone): Promise<string> =>
    (await q(`insert into cliente (tenant_id, nome, telefone) values ($1, $2, $3) returning id`, [g.tenantId, g.nome, telefone]))[0].id;
  /** Espera até `quantas` sessões deste arquivo ficarem presas numa trava (V72: só as daqui, o servidor é dividido). */
  const esperarPresas = async (quantas: number) => {
    for (let i = 0; i < 400; i++) {
      const [l] = await q(`select count(*)::int as n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'`, [APP]);
      if (l.n >= quantas) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`ninguém ficou preso (esperava ${quantas})`);
  };
  /** Uma conexão à parte, com o mesmo nome das outras. */
  const conexao = async () => {
    const c = new Client({ connectionString: banco.url, application_name: APP });
    await c.connect();
    return c;
  };

  it('o banco com todas as migrations tem as mesmas tabelas e colunas que a varredura do mapa lê dos arquivos', async () => {
    const lidas = colunasDasMigrations();
    const doBanco = await q(`
      select c.table_name as t, string_agg(c.column_name, ' ' order by c.column_name collate "C") as colunas from information_schema.columns c
        join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name and x.table_type = 'BASE TABLE'
       where c.table_schema = 'public' group by c.table_name`);
    const difere = doBanco.filter((l) => l.colunas !== [...(lidas.get(l.t)?.keys() ?? [])].sort().join(' ')).map((l) => l.t);
    expect(difere).toEqual([]);
    expect(doBanco).toHaveLength(lidas.size);
  });

  it('acha a pessoa em cada tabela da limpeza; apagada, ela não aparece em tabela nenhuma do banco além das que o mapa manda ficar', async () => {
    const ela = await semear(novaPessoa(T, CENTRO));
    const p = (await acharAPessoa(db, T, { clienteId: ela.clienteId }, { comVaga: true }))!;
    expect({ clientes: p.clientes, candidatos: p.candidatos, pedidos: p.pedidos, comandas: p.comandas, cozinha: p.cozinha, emAndamento: p.emAndamento }).toEqual({
      clientes: [ela.clienteId], candidatos: [ela.candidatoId], pedidos: [ela.pedidoId], comandas: [ela.comandaId], cozinha: [ela.cozinhaId], emAndamento: [],
    });
    const contar = async (quem: Pessoa) => {
      const n: Record<string, number> = {};
      for (const l of linhasDaLimpeza('cliente', 'candidato')) {
        const onde = condicaoDaLinha(l, quem);
        const r = onde ? await db.execute(sql`select count(*)::int as n from ${sql.raw(l.tabela)} where tenant_id = ${quem.tenantId}::uuid and ${onde}`) : null;
        n[l.tabela] = r?.rows[0].n ?? 0;
      }
      return n;
    };
    const antes = await contar(p);
    expect(Object.keys(antes).filter((t) => !antes[t])).toEqual([]);
    // A semente está mesmo em cada tabela que tem onde escrever: sem isto, "não achei" depois não provaria nada. Estas só têm id, número e data.
    const apareceEm = await olho.ondeEsta(ela);
    expect(Object.keys(antes).filter((t) => !apareceEm.includes(t))).toEqual([
      'entregador_chegada', 'cliente_lembrete_viu', 'cliente_link', 'cliente_evento_sensibilidade', 'cliente_aniversario',
    ]);
    expect(FICAM.filter((t) => !apareceEm.includes(t))).toEqual([]);

    const mudou = await apagarTudo({ clienteId: ela.clienteId });

    expect(await olho.ondeEsta(ela)).toEqual(FICAM);
    expect(Object.keys(antes).filter((t) => !mudou[t])).toEqual([]);
    const depois = await contar(p);
    expect(linhasDaLimpeza('cliente', 'candidato').filter((l) => l.destino === 'sai' && depois[l.tabela] > 0).map((l) => l.tabela)).toEqual([]);
    // O que fica sem o nome continua lá: a venda, o cartão, o caso, a nota da avaliação. E a coluna que perde o dado perde de verdade.
    const linhas = await fotoDasLinhas(q, ela.linhas);
    for (const l of linhasDaLimpeza('cliente', 'candidato').filter((x) => x.destino === 'sem_nome' && x.tabela !== 'cupom_uso')) {
      expect(`${l.tabela}: ${!!linhas[l.tabela]}`).toBe(`${l.tabela}: true`);
      for (const [coluna, valor] of Object.entries(l.limpar ?? {})) if (valor === 'null') expect(`${l.tabela}.${coluna}: ${linhas[l.tabela][coluna]}`).toBe(`${l.tabela}.${coluna}: null`);
    }
    expect(linhas.pedido_externo).toMatchObject({ status: 'concluido', itens: [{ nome: 'Lanche da casa', quantidade: 1, preco: 20 }], motivo_cancelamento: 'Cancelado pelo cliente (WhatsApp)' });
    expect(linhas.pedido_externo.itens[0]).not.toHaveProperty('observacao');
    expect(linhas.atendimento_chamado).toMatchObject({ status: 'resolvido', decisao: 'dados_apagados', nivel_manual: { nivel: 2 } });
  });

  it('quem não é ela fica igual: o homônimo da mesma loja e a mesma pessoa em outra empresa', async () => {
    const ela = await semear(novaPessoa(T, CENTRO));
    const homonima = await semear(novaPessoa(T, CENTRO, { nome: ela.nome, rua: ela.rua }));
    const naOutra = await semear({ ...ela, tenantId: OUTRA_EMPRESA, unidadeId: DA_OUTRA });
    const fotos = async () => ({ homonima: await fotoDasLinhas(q, homonima.linhas), naOutra: await fotoDasLinhas(q, naOutra.linhas) });
    const antes = await fotos();
    expect(Object.keys(antes.homonima).length).toBeGreaterThan(70);

    await apagarTudo({ clienteId: ela.clienteId });

    expect(await fotos()).toEqual(antes);
  });

  it('a mesma pessoa em duas lojas, com o telefone escrito de dois jeitos, sai inteira, comece por qual cadastro começar', async () => {
    for (const comeca of ['o do Centro', 'o da Norte', 'a ficha de vaga'] as const) {
      const g = novaPessoa(T, CENTRO);
      const centro = await semear(g);
      const norte = await semear({ ...g, unidadeId: NORTE, telefone: g.outroJeito, outroJeito: `0055 11 9${g.telefone.slice(-8)}` });
      // E um pedido sem cadastro nenhum, num terceiro jeito de escrever.
      const solto = await pedido(g, { cliente_telefone: `(011) 9${g.telefone.slice(-8, -4)}.${g.telefone.slice(-4)}`, unidade_id: NORTE });
      const quem = comeca === 'a ficha de vaga' ? { candidatoId: norte.candidatoId } : { clienteId: comeca === 'o do Centro' ? centro.clienteId : norte.clienteId };

      const mudou = await apagarTudo(quem);

      expect(`${comeca}: ${await olho.ondeEsta(g)}`).toBe(`${comeca}: ${FICAM}`);
      expect({ clientes: mudou.cliente, fichas: mudou.candidato, pedidos: mudou.pedido_externo }).toEqual({ clientes: 2, fichas: 2, pedidos: 3 });
      expect(await oPedido(solto)).toMatchObject({ cliente_nome: null, cliente_telefone: null, endereco: null, status: 'concluido', unidade_id: NORTE });
    }
  });

  it('"Excluir conta" do cardápio alcança tudo o que é de cliente e deixa a ficha de vaga', async () => {
    const ela = await semear(novaPessoa(T, CENTRO));
    expect(await esquecerCliente(db, T, ela.clienteId)).toEqual({ pedidosAnonimizados: 1, clienteApagado: true });
    // O pedido de dados segue aberto e com o nome: ainda sobra a ficha dela para responder.
    expect(await olho.ondeEsta(ela)).toEqual([...DA_VAGA, 'dados_pedido', ...FICAM].sort());
    expect((await q(`select feito_em, desfecho, cliente_id, candidato_id, versao from dados_pedido where id = $1`, [ela.pedidoDeDadosId]))[0]).toEqual({
      feito_em: null, desfecho: null, cliente_id: null, candidato_id: ela.candidatoId, versao: 2,
    });
  });

  it('o pedido de OUTRO cadastro com o telefone dela continua da outra pessoa e perde só o telefone', async () => {
    const [ela, outra] = [novaPessoa(T, CENTRO), novaPessoa(T, CENTRO)];
    const [idDela, idDaOutra] = [await cadastro(ela), await cadastro(outra)];
    const comanda = randomUUID();
    await q(`insert into comanda (id, tenant_id, unidade_id, status, cliente) values ($1, $2, $3, 'fechada', $4)`, [comanda, T, CENTRO, outra.nome]);
    const nosDois = await pedido(outra, {
      cliente_id: idDaOutra, cliente_telefone: outra.telefone, cliente_telefone2: ela.outroJeito, observacao: 'Deixar na portaria', comanda_id: comanda,
      raw: JSON.stringify({ customer: { phone: ela.telefone, name: outra.nome } }),
    });
    const soODela = await pedido(outra, { cliente_id: idDaOutra, cliente_telefone: ela.telefone, raw: JSON.stringify({ origem: 'balcão' }) });
    await q(`insert into impressao_job (tenant_id, unidade_id, conteudo, pedido_id) values ($1, $2, $3, $4)`, [T, CENTRO, `Entregar a ${outra.nome}, fone ${ela.outroJeito}`, nosDois]);

    expect(await esquecerCliente(db, T, idDela)).toEqual({ pedidosAnonimizados: 0, clienteApagado: true });

    expect(await olho.ondeEsta(ela)).toEqual([]);
    expect(await oPedido(nosDois)).toMatchObject({
      cliente_id: idDaOutra, cliente_nome: outra.nome, cliente_telefone: outra.telefone, cliente_telefone2: null, endereco: outra.rua, observacao: 'Deixar na portaria', raw: null,
    });
    expect(await oPedido(soODela)).toMatchObject({ cliente_id: idDaOutra, cliente_nome: outra.nome, cliente_telefone: null, raw: { origem: 'balcão' } });
    expect((await q(`select cliente from comanda where id = $1`, [comanda]))[0].cliente).toBe(outra.nome);
  });

  it('o número que o aplicativo empresta e o de enfeite não ligam ninguém: só sai o cadastro escolhido', async () => {
    const [ela, outra] = [novaPessoa(T, CENTRO), novaPessoa(T, CENTRO)];
    const emprestado = await pedido(outra, {
      canal: '99food', cliente_telefone: ela.telefone,
      raw: JSON.stringify({ receive_address: { calling_code: '+55', phone: `0${ela.telefone}`, virtual_phone_number: `0${ela.telefone}`, locator: '12345678' } }),
    });
    await esquecerCliente(db, T, await cadastro(ela));
    expect(await oPedido(emprestado)).toMatchObject({ cliente_nome: outra.nome, cliente_telefone: ela.telefone });

    const deEnfeite = await cadastro(ela, '11999999999');
    const doOutro = await cadastro(outra, '+55 (11) 99999-9999');
    const semCadastro = await pedido(outra, { cliente_telefone: '(11) 99999-9999' });
    await esquecerCliente(db, T, deEnfeite);
    expect((await q(`select nome from cliente where id = $1`, [doOutro]))[0]?.nome).toBe(outra.nome);
    expect(await oPedido(semCadastro)).toMatchObject({ cliente_nome: outra.nome, cliente_telefone: '(11) 99999-9999' });
  });

  /** O que segura os dados dela, e como deixa de segurar. */
  const EM_ANDAMENTO: [string, (ela: Semeada) => Promise<() => Promise<any>>][] = [
    ['do cadastro dela', async (ela) => {
      const id = await pedido(ela, { cliente_id: ela.clienteId, status: 'preparo', criado_em: new Date() });
      return () => q(`update pedido_externo set status = 'concluido' where id = $1`, [id]);
    }],
    ['do outro cadastro dela, na outra loja', async (ela) => {
      const id = await pedido(ela, { cliente_id: await cadastro(ela, ela.outroJeito), unidade_id: NORTE, status: 'despachado', criado_em: new Date() });
      return () => q(`update pedido_externo set status = 'concluido' where id = $1`, [id]);
    }],
    ['sem cadastro, só com o telefone dela', async (ela) => {
      const id = await pedido(ela, { status: 'novo', criado_em: new Date() });
      return () => q(`update pedido_externo set status = 'cancelado' where id = $1`, [id]);
    }],
    ['de outra pessoa, com o telefone dela', async (ela) => {
      const outra = novaPessoa(T, CENTRO);
      const id = await pedido(outra, { cliente_id: await cadastro(outra), cliente_telefone2: ela.telefone, status: 'pronto', criado_em: new Date() });
      return () => q(`update pedido_externo set status = 'concluido' where id = $1`, [id]);
    }],
    ['agendado para depois de amanhã, feito na semana passada', async (ela) => {
      const id = await pedido(ela, { cliente_id: ela.clienteId, status: 'confirmado', criado_em: new Date(Date.now() - 7 * DIA), agendamento: new Date(Date.now() + 2 * DIA) });
      return () => q(`update pedido_externo set status = 'cancelado' where id = $1`, [id]);
    }],
    ['já entregue, com a conta ainda aberta no caixa', async (ela) => {
      const comanda = randomUUID();
      await q(`insert into comanda (id, tenant_id, unidade_id, status) values ($1, $2, $3, 'aberta')`, [comanda, T, CENTRO]);
      await pedido(ela, { cliente_id: ela.clienteId, comanda_id: comanda, criado_em: new Date() });
      return () => q(`update comanda set status = 'fechada' where id = $1`, [comanda]);
    }],
  ];
  it.each(EM_ANDAMENTO)('o pedido em andamento %s segura tudo: nada muda em tabela nenhuma do banco', async (_qual, montar) => {
    const ela = await semear(novaPessoa(T, CENTRO));
    const acaba = await montar(ela);
    expect((await acharAPessoa(db, T, { clienteId: ela.clienteId }))!.emAndamento).toEqual([501]);
    const antes = await olho.foto();
    expect(Object.keys(antes).length).toBeGreaterThan(430);

    await expect(apagarTudo({ clienteId: ela.clienteId })).rejects.toBeInstanceOf(PedidoEmAndamentoError);
    await expect(esquecerCliente(db, T, ela.clienteId)).rejects.toBeInstanceOf(PedidoEmAndamentoError);
    expect(await olho.foto()).toEqual(antes);

    // Acabou o pedido, os dados saem.
    await acaba();
    await apagarTudo({ clienteId: ela.clienteId });
    expect(await olho.ondeEsta(ela)).toEqual(FICAM);
  });

  it('o pedido aberto esquecido no quadro há mais de um dia não segura', async () => {
    const ela = novaPessoa(T, CENTRO);
    const id = await cadastro(ela);
    const esquecido = await pedido(ela, { cliente_id: id, status: 'novo', criado_em: new Date(Date.now() - 2 * DIA) });
    expect(await esquecerCliente(db, T, id)).toEqual({ pedidosAnonimizados: 1, clienteApagado: true });
    expect(await oPedido(esquecido)).toMatchObject({ status: 'novo', cliente_id: null, cliente_nome: null, cliente_telefone: null, endereco: null });
  });

  it('dois ao mesmo tempo valem um, e a segunda vez não muda nada em tabela nenhuma', async () => {
    const ela = await semear(novaPessoa(T, CENTRO));
    const c = await conexao();
    await c.query('begin');
    await c.query(`select 1 from cliente where id = $1 for update`, [ela.clienteId]);
    const os2 = Promise.all([esquecerCliente(db, T, ela.clienteId), esquecerCliente(db, T, ela.clienteId)]);
    await esperarPresas(2);
    await c.query('commit');
    await c.end();
    expect((await os2).sort((a, b) => a.pedidosAnonimizados - b.pedidosAnonimizados)).toEqual([
      { pedidosAnonimizados: 0, clienteApagado: false }, { pedidosAnonimizados: 1, clienteApagado: true },
    ]);
    const antes = await olho.foto();
    expect(await esquecerCliente(db, T, ela.clienteId)).toEqual({ pedidosAnonimizados: 0, clienteApagado: false });
    expect(await olho.foto()).toEqual(antes);
  });

  it('o pedido que chega no mesmo instante: o que entrou antes segura; o que entra depois é recusado, e não fica ligado a ninguém', async () => {
    const ela = novaPessoa(T, CENTRO);
    const id = await cadastro(ela);
    const c = await conexao();
    const chega = `insert into pedido_externo (tenant_id, unidade_id, canal, status, cliente_id, cliente_nome) values ($1, $2, 'proprio', 'novo', $3, $4) returning id`;

    await c.query('begin');
    const novo = (await c.query(chega, [T, CENTRO, id, ela.nome])).rows[0].id;
    const tentativa = esquecerCliente(db, T, id).then(() => 'apagou', (e) => (e instanceof PedidoEmAndamentoError ? 'seguro' : String(e)));
    await esperarPresas(1);
    await c.query('commit');
    expect(await tentativa).toBe('seguro');
    expect(await oPedido(novo)).toMatchObject({ cliente_id: id, cliente_nome: ela.nome });

    await q(`update pedido_externo set status = 'cancelado' where id = $1`, [novo]);
    let segue!: () => void;
    let achou!: () => void;
    const podeSeguir = new Promise<void>((r) => (segue = r));
    const jaAchou = new Promise<void>((r) => (achou = r));
    const apaga = db.transaction(async (tx: any) => {
      const p = await acharAPessoa(tx, T, { clienteId: id }, { travar: true });
      achou();
      await podeSeguir;
      return esquecerNaTransacao(tx, p!, 'cliente');
    });
    await jaAchou;
    const atrasado = c.query(chega, [T, CENTRO, id, ela.nome]).then(() => 'entrou', (e) => e.code);
    await esperarPresas(1);
    segue();
    await apaga;
    expect(await atrasado).toBe('23503');
    await c.end();
    expect(await olho.ondeEsta(ela)).toEqual([]);
  });

  it('o cupom que só ela usava sai do ar; o uso do outro continua contado, sem ela, e nasce de novo para descer à loja', async () => {
    const ela = await semear(novaPessoa(T, CENTRO));
    const usos = () => q(`select id, pedido_id, cliente_id, telefone, usado_em::text as usado_em, extract(epoch from created_at)::float8 as nasceu from cupom_uso where cupom_id = $1`, [ela.cupomId]);
    const [antes] = await usos();
    await esquecerCliente(db, T, ela.clienteId);
    const depois = await usos();
    expect(depois).toHaveLength(1);
    expect(depois[0]).toMatchObject({ pedido_id: ela.pedidoId, cliente_id: null, telefone: null, usado_em: antes.usado_em });
    expect(depois[0].id).not.toBe(antes.id);
    expect(depois[0].nasceu).toBeGreaterThan(antes.nasceu);
    const noAr = await q(`select id, ativo from cupom where id = any($1::uuid[])`, [[ela.cupomId, ela.cupomSoDelaId]]);
    expect(Object.fromEntries(noAr.map((l) => [l.id, l.ativo]))).toEqual({ [ela.cupomId]: true, [ela.cupomSoDelaId]: false });
  });

  it('o pedido de dados ainda aberto se fecha com a prova; o da gravação segue aberto, sem o nome; o que já tinha acabado só perde o nome', async () => {
    const ela = await semear(novaPessoa(T, CENTRO));
    const gravacao = randomUUID();
    const feito = randomUUID();
    await q(`insert into dados_pedido (id, tenant_id, unidade_id, numero, quem, quer, por_onde, pediu_dia, nome, cliente_id, gravado_dia, guarda_dias)
             values ($1, $2, $3, 2100000001, 'cliente', 'gravacao', 'loja', '2026-05-10', $4, $5, '2026-05-09', 30)`, [gravacao, T, CENTRO, ela.nome, ela.clienteId]);
    await q(`insert into dados_pedido (id, tenant_id, unidade_id, numero, quem, quer, por_onde, pediu_dia, nome, cliente_id, desfecho, feito_dia, feito_em)
             values ($1, $2, $3, 2100000002, 'cliente', 'copia', 'loja', '2026-05-10', $4, $5, 'copia_impressa', '2026-05-12', '2026-05-12T12:00:00Z')`, [feito, T, CENTRO, ela.nome, ela.clienteId]);
    await apagarTudo({ clienteId: ela.clienteId });
    const l = await q(`select id, nome, cliente_id, candidato_id, desfecho, to_char(feito_dia, 'YYYY-MM-DD') as feito_dia, feito_em is not null as feito,
                              feito_dia = (now() at time zone 'America/Sao_Paulo')::date as hoje from dados_pedido where id = any($1::uuid[])`, [[ela.pedidoDeDadosId, gravacao, feito]]);
    const por = Object.fromEntries(l.map((x) => [x.id, x]));
    for (const x of l) expect(x).toMatchObject({ nome: null, cliente_id: null, candidato_id: null });
    expect(por[ela.pedidoDeDadosId]).toMatchObject({ desfecho: 'dados_apagados', feito: true, hoje: true });
    expect(por[gravacao]).toMatchObject({ desfecho: null, feito: false });
    expect(por[feito]).toMatchObject({ desfecho: 'copia_impressa', feito_dia: '2026-05-12' });
  });

  it('só a ficha de uma loja: a ficha da outra, o cadastro de cliente e a conversa ficam, e o pedido de dados segue com o que sobrou', async () => {
    const g = novaPessoa(T, CENTRO);
    const centro = await semear(g);
    const norte = await semear({ ...g, unidadeId: NORTE, telefone: g.outroJeito, outroJeito: g.telefone });
    const deCliente = centro.linhas.filter((l) => !DA_VAGA.includes(l.tabela) && !['candidato_decisao', 'dados_pedido', 'dados_arquivo'].includes(l.tabela));
    const fotos = async () => ({ norte: await fotoDasLinhas(q, norte.linhas), deCliente: await fotoDasLinhas(q, deCliente) });
    const antes = await fotos();

    await db.transaction((tx: any) => apagarPeloMapa(tx, soDaFicha(T, centro.candidatoId), linhasDaLimpeza('candidato')));

    expect(await fotos()).toEqual(antes);
    const daFicha = await fotoDasLinhas(q, centro.linhas.filter((l) => DA_VAGA.includes(l.tabela)));
    expect(Object.keys(daFicha).sort()).toEqual(DA_VAGA);
    expect(Object.entries(daFicha).filter(([, l]) => l !== null)).toEqual([]);
    // A prova da decisão fica, sem apontar a ficha; o pedido de dados dela passa a apontar o cadastro que sobrou, e segue aberto.
    expect((await q(`select candidato_id from candidato_decisao where id = $1`, [centro.linhas.find((l) => l.tabela === 'candidato_decisao')!.chave.id]))[0].candidato_id).toBeNull();
    const [p] = await q(`select nome, feito_em, cliente_id, candidato_id from dados_pedido where id = $1`, [centro.pedidoDeDadosId]);
    expect(p).toMatchObject({ nome: g.nome, feito_em: null, candidato_id: null });
    expect([centro.clienteId, norte.clienteId]).toContain(p.cliente_id);
  });

  it('com a separação por empresa ligada no banco, o "apagar" alcança o mesmo', async () => {
    const ela = await semear(novaPessoa(T, CENTRO));
    const daEmpresa = new PoolComEmpresa({ connectionString: banco.url, max: 2, application_name: APP });
    try {
      await comEmpresaNoBanco(T, () => apagarTudo({ clienteId: ela.clienteId }, drizzle(daEmpresa)));
    } finally {
      await daEmpresa.end();
    }
    expect(await olho.ondeEsta(ela)).toEqual(FICAM);
  });

  it('a empresa errada não alcança ninguém', async () => {
    const ela = await semear(novaPessoa(T, CENTRO));
    const antes = await olho.foto();
    expect(await esquecerCliente(db, OUTRA_EMPRESA, ela.clienteId)).toEqual({ pedidosAnonimizados: 0, clienteApagado: false });
    expect(await acharAPessoa(db, OUTRA_EMPRESA, { candidatoId: ela.candidatoId })).toBeNull();
    expect(await olho.foto()).toEqual(antes);
  });
});
