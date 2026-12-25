import { Pool } from 'pg';
import { sql, type SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { canalDeOutraPlataforma, grupoDoCanal, sqlCanalDeOutraPlataforma } from './grupo-do-canal';
import { colunasDoApelido, numeroProcurado, procurarPeloNumero, type NumeroProcurado } from './pedido-pelo-numero';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO PELO NÚMERO QUE A PESSOA DISSE — regra do dono (22/12/2026): "priorizar a numeração do pedido do primeiro número;
// o pedido externo só procurando quando o cliente é do pedido externo; então, na ordem: pedido Regem procura o código, não
// achou vai para o pedido externo até encontrar o número do pedido do cliente". Antes cada busca fazia
// `display_id = n OR numero = n` numa consulta só e ficava com o mais recente: o "pedido 22" do cliente caía no pedido do
// Anota AI de código 22 (mais novo) em vez do pedido 22 do Regem. Contra o Postgres real (V6).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pedido-pelo-numero-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const CLIENTE = '21987650001';
const OUTRO = '21987650002';
const CLIENTE_DO_RESUMO = '21987650003';

describe('o número dito — as formas que as duas etapas comparam', () => {
  it('o número do Regem só sai do dito que é só número e não começa com zero; o código vai como veio', () => {
    expect(numeroProcurado('22')).toEqual({ doRegem: 22, codigos: ['22'], semCaixa: false });
    // "0189" é o código do iFood, nunca o pedido 189 do dia.
    expect(numeroProcurado('0189')).toEqual({ doRegem: null, codigos: ['0189'], semCaixa: false });
    expect(numeroProcurado(' 436001 ').doRegem).toBe(436001);
    // Mais de 9 dígitos não cabe no inteiro do `numero`: só o código.
    expect(numeroProcurado('1234567890')).toEqual({ doRegem: null, codigos: ['1234567890'], semCaixa: false });
    // A letra da frente (a senha da cozinha, o código com letra) nunca vira o número do Regem.
    expect(numeroProcurado('B12', { outrosCodigos: ['12', 'B12'], semCaixa: true })).toEqual({ doRegem: null, codigos: ['B12', '12'], semCaixa: true });
    expect(numeroProcurado('')).toEqual({ doRegem: null, codigos: [], semCaixa: false });
    expect(numeroProcurado(null as any).codigos).toEqual([]);
  });

  it('outra plataforma = o marketplace e a integrada de `grupoDoCanal`; o Regem e o totem são da loja', () => {
    for (const c of ['ifood', '99food', 'keeta', 'anotaai', 'cardapio_web', 'rappi', 'IFOOD', 'AnotaAi']) expect(canalDeOutraPlataforma(c)).toBe(true);
    for (const c of ['cardapio', 'manual', 'balcao', 'n8n', 'totem', 'gogem', '', null, undefined]) expect(canalDeOutraPlataforma(c)).toBe(false);
    // `grupoDoCanal` não mudou com as listas novas.
    expect(['ifood', '99food', 'keeta', 'anotaai', 'cardapio_web', 'rappi', 'totem', 'gogem', 'cardapio', 'manual', 'x'].map(grupoDoCanal)).toEqual([
      'marketplace', 'marketplace', 'marketplace', 'integrado', 'integrado', 'integrado', 'totem', 'totem', 'regem', 'regem', 'regem',
    ]);
  });

  it('sem nada para procurar, nenhuma consulta roda', async () => {
    const buscar = jest.fn(async () => [1]);
    expect(await procurarPeloNumero(numeroProcurado(''), colunasDoApelido('pe'), buscar)).toEqual({ etapa: null, linhas: [] });
    expect(buscar).not.toHaveBeenCalled();
    expect(() => colunasDoApelido('pe; drop table x')).toThrow('apelido inválido');
  });
});

descrever('o pedido pelo número — o do Regem primeiro, o código da outra plataforma depois (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const empresas: string[] = [];
  let T = '';

  /** Um pedido da empresa do teste; devolve o id. */
  async function pedido(o: { canal: string; numero: number | null; display: string; telefone: string; minutos?: number; dias?: number }) {
    const [r] = await q(
      `insert into pedido_externo (tenant_id, canal, client_ref, display_id, numero, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status, criado_em)
       values ($1, $2, gen_random_uuid()::text, $3, $4, 'Cliente', $5, 'retirada', '[]'::jsonb, 30, 'entrega', 'confirmado',
               now() - make_interval(days => $6::int, mins => $7::int))
       returning id::text as id`,
      [T, o.canal, o.display, o.numero, o.telefone, o.dias ?? 0, o.minutos ?? 0],
    );
    return r.id as string;
  }

  /** A consulta de um chamador: a empresa, o telefone (pela chave crua — basta para o teste) e o mais recente primeiro. */
  const doCliente = (telefone: string, n: NumeroProcurado, opcoes: { codigoPrimeiro?: boolean } = {}) =>
    procurarPeloNumero(
      n,
      colunasDoApelido('pe'),
      async (onde: SQL) => {
        const r: any = await db.execute(sql`
          select pe.id::text as id from pedido_externo pe
           where pe.tenant_id = ${T}::uuid and pe.cliente_telefone = ${telefone} and ${onde}
           order by pe.criado_em desc limit 6`);
        return (r.rows ?? r).map((x: any) => x.id as string);
      },
      opcoes,
    );

  const ids: Record<string, string> = {};

  beforeAll(async () => {
    T = (await q(`insert into empresa (nome) values ('teste pedido pelo numero') returning id`))[0].id;
    empresas.push(T);
    // O pedido 22 do Regem (a senha do cardápio é 126) e, mais novo, o pedido do Anota AI de código 22 — do MESMO cliente.
    ids.regem22 = await pedido({ canal: 'cardapio', numero: 22, display: '126', telefone: CLIENTE, minutos: 30 });
    ids.anota22 = await pedido({ canal: 'anotaai', numero: 23, display: '22', telefone: CLIENTE, minutos: 5 });
    // Só o pedido externo tem o 205.
    ids.anota205 = await pedido({ canal: 'anotaai', numero: 24, display: '205', telefone: CLIENTE, minutos: 4 });
    // A senha do cardápio (126) também é o código de um pedido do iFood, mais novo: a senha do Regem vence.
    ids.ifood126 = await pedido({ canal: 'ifood', numero: 25, display: '126', telefone: CLIENTE, minutos: 3 });
    // O código do iFood com zero à esquerda (0189) e o pedido 189 do Regem do mesmo cliente.
    ids.ifood0189 = await pedido({ canal: 'ifood', numero: 26, display: '0189', telefone: CLIENTE, minutos: 2 });
    ids.regem189 = await pedido({ canal: 'manual', numero: 189, display: '#189', telefone: CLIENTE, minutos: 40 });
    // O número do dia recomeça: o pedido 77 de dez dias atrás não é o 77 de hoje — o código 77 do Anota AI de hoje vence.
    ids.regem77antigo = await pedido({ canal: 'cardapio', numero: 77, display: '9001', telefone: CLIENTE, dias: 10 });
    ids.anota77 = await pedido({ canal: 'anotaai', numero: 27, display: '77', telefone: CLIENTE, minutos: 1 });
    // A senha do totem com letra.
    ids.totemT5 = await pedido({ canal: 'totem', numero: 28, display: 'T5', telefone: CLIENTE, minutos: 6 });
    // O caso da primeira noite (22/12/2026): o pedido do cardápio de código 98 (o "Nº 98" do resumo; a senha do dia, 34) e,
    // mais novo, o pedido de senha 98 do mesmo cliente.
    ids.codigo98 = await pedido({ canal: 'cardapio', numero: 34, display: '98', telefone: CLIENTE_DO_RESUMO, minutos: 20 });
    ids.senha98 = await pedido({ canal: 'cardapio', numero: 98, display: '410', telefone: CLIENTE_DO_RESUMO, minutos: 2 });
    // Desde 25/12/2026 o código do cardápio É o número do dia: o 31 de dez dias atrás, o código 31 do Anota AI de hoje e o 32 de ontem.
    ids.umSo31antigo = await pedido({ canal: 'cardapio', numero: 31, display: '31', telefone: CLIENTE, dias: 10 });
    ids.anota31 = await pedido({ canal: 'anotaai', numero: 29, display: '31', telefone: CLIENTE, minutos: 1 });
    ids.umSo32 = await pedido({ canal: 'cardapio', numero: 32, display: '32', telefone: CLIENTE, dias: 1 });
  });
  afterAll(async () => {
    await q('delete from pedido_externo where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
    await q('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    await pool.end();
  });

  it('o pedido 22 do Regem e o do Anota AI de código 22: acha o do Regem, mesmo o do Anota AI sendo mais novo', async () => {
    expect(await doCliente(CLIENTE, numeroProcurado('22'))).toEqual({ etapa: 'regem', linhas: [ids.regem22] });
  });

  it('só o pedido externo tem o número: acha o externo, na 2ª etapa', async () => {
    expect(await doCliente(CLIENTE, numeroProcurado('205'))).toEqual({ etapa: 'outra_plataforma', linhas: [ids.anota205] });
  });

  it('o número de outro telefone: "não achei" nas duas etapas', async () => {
    expect(await doCliente(OUTRO, numeroProcurado('22'))).toEqual({ etapa: null, linhas: [] });
    expect(await doCliente(OUTRO, numeroProcurado('205'))).toEqual({ etapa: null, linhas: [] });
  });

  it('a senha do cardápio é numeração do Regem: vence o código igual do iFood', async () => {
    expect(await doCliente(CLIENTE, numeroProcurado('126'))).toEqual({ etapa: 'regem', linhas: [ids.regem22] });
  });

  it('"0189" é o código do iFood, nunca o pedido 189 do Regem; "189" é o pedido 189', async () => {
    expect(await doCliente(CLIENTE, numeroProcurado('0189'))).toEqual({ etapa: 'outra_plataforma', linhas: [ids.ifood0189] });
    expect(await doCliente(CLIENTE, numeroProcurado('189'))).toEqual({ etapa: 'regem', linhas: [ids.regem189] });
  });

  it('o número do dia só vale nos últimos 3 dias: o 77 antigo do Regem não segura o código 77 de hoje', async () => {
    expect(await doCliente(CLIENTE, numeroProcurado('77'))).toEqual({ etapa: 'outra_plataforma', linhas: [ids.anota77] });
    // A senha do cardápio antigo (9001) continua achando o pedido: só o número do dia tem a janela.
    expect(await doCliente(CLIENTE, numeroProcurado('9001'))).toEqual({ etapa: 'regem', linhas: [ids.regem77antigo] });
  });

  // 25/12/2026 (um número só no pedido do cardápio): o código que é o próprio número recomeça com ele. Sem a janela no código, o 31 de
  // dez dias atrás do cliente ganharia do pedido de hoje — o que a janela do número do dia já tinha resolvido.
  it('o código que é o próprio número do dia recomeça com ele: o 31 antigo não segura o de hoje, e o 32 de ontem é achado', async () => {
    for (const codigoPrimeiro of [false, true]) {
      expect(await doCliente(CLIENTE, numeroProcurado('31'), { codigoPrimeiro })).toEqual({ etapa: 'outra_plataforma', linhas: [ids.anota31] });
      expect(await doCliente(CLIENTE, numeroProcurado('32'), { codigoPrimeiro })).toEqual({ etapa: 'regem', linhas: [ids.umSo32] });
    }
  });

  it('o código com letra casa sem diferença de caixa só quando pedido; a letra nunca vira o número do dia', async () => {
    expect(await doCliente(CLIENTE, numeroProcurado('t5', { semCaixa: true }))).toEqual({ etapa: 'regem', linhas: [ids.totemT5] });
    expect(await doCliente(CLIENTE, numeroProcurado('t5'))).toEqual({ etapa: null, linhas: [] });
    // "B22" (como o Mister lê) procura "B22" e "22" no código — e não o pedido 22 pelo número do dia: acha o Anota AI de código 22.
    expect(await doCliente(CLIENTE, numeroProcurado('B22', { outrosCodigos: ['22'], semCaixa: true }))).toEqual({ etapa: 'outra_plataforma', linhas: [ids.anota22] });
  });

  // Quem fala com o CLIENTE (22/12/2026, o dono: "o ideal é o número do pedido que o atendente envia no resumo… não
  // encontrando, fazer busca pelos números externos também"): o código do resumo, depois a senha do dia, depois o externo.
  it('codigoPrimeiro: o "Nº 98" do resumo vence a senha 98 de outro pedido; sem código igual, vale a senha; o externo por último', async () => {
    const doResumo = (dito: string, codigoPrimeiro: boolean) =>
      procurarPeloNumero(
        numeroProcurado(dito),
        colunasDoApelido('pe'),
        async (onde: SQL) => {
          const r: any = await db.execute(sql`
            select pe.id::text as id from pedido_externo pe
             where pe.tenant_id = ${T}::uuid and pe.cliente_telefone = ${CLIENTE_DO_RESUMO} and ${onde}
             order by pe.criado_em desc limit 6`);
          return (r.rows ?? r).map((x: any) => x.id as string);
        },
        { codigoPrimeiro },
      );
    // Sem a ordem nova (o Mister): as duas juntas, a mais nova primeiro — o atendente pegava a senha 98.
    expect(await doResumo('98', false)).toEqual({ etapa: 'regem', linhas: [ids.senha98, ids.codigo98] });
    expect(await doResumo('98', true)).toEqual({ etapa: 'regem', linhas: [ids.codigo98] });
    // A senha do dia sem código igual: a 2ª parte acha.
    expect(await doResumo('34', true)).toEqual({ etapa: 'regem', linhas: [ids.codigo98] });
    // As etapas de antes continuam: o código do Anota AI só depois do Regem.
    expect(await doCliente(CLIENTE, numeroProcurado('205'))).toEqual({ etapa: 'outra_plataforma', linhas: [ids.anota205] });
    const externo = await procurarPeloNumero(
      numeroProcurado('205'),
      colunasDoApelido('pe'),
      async (onde: SQL) => {
        const r: any = await db.execute(sql`select pe.id::text as id from pedido_externo pe where pe.tenant_id = ${T}::uuid and pe.cliente_telefone = ${CLIENTE} and ${onde}`);
        return (r.rows ?? r).map((x: any) => x.id as string);
      },
      { codigoPrimeiro: true },
    );
    expect(externo).toEqual({ etapa: 'outra_plataforma', linhas: [ids.anota205] });
  });

  it('a régua de outra plataforma em SQL é a mesma da função', async () => {
    const canais = ['ifood', '99food', 'keeta', 'anotaai', 'cardapio_web', 'rappi', 'IFOOD', 'AnotaAi', 'cardapio', 'manual', 'balcao', 'totem', 'gogem', '', 'canal_novo'];
    for (const canal of canais) {
      const r: any = await db.execute(sql`select ${sqlCanalDeOutraPlataforma(sql`${canal}::text`)} as fora`);
      expect({ canal, fora: (r.rows ?? r)[0].fora }).toEqual({ canal, fora: canalDeOutraPlataforma(canal) });
    }
    const nulo: any = await db.execute(sql`select ${sqlCanalDeOutraPlataforma(sql`null::text`)} as fora`);
    expect((nulo.rows ?? nulo)[0].fora).toBe(false);
  });
});
