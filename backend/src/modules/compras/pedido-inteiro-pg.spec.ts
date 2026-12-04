import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ComprasService } from './compras.service';
import { CreateCompraListaDto } from './dto/create-compra-lista.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DE COMPRA GRAVADO INTEIRO E A REPETIÇÃO DA MESMA INTENÇÃO (EST-R1-44, auditoria do Estoque, prompt único) — contra
// Postgres (TEST_PG_URL). O cenário do auditor: pedido de 1 linha de 3 un.; a escrita dos itens falha depois do cabeçalho; repetir.
// Visto: 1 cabeçalho e 0 linhas; depois do reenvio, 2 cabeçalhos e 1 linha. Agora o cabeçalho e as linhas vão numa transação só
// (V118, V136) e a gaveta manda a chave da intenção (V149): o reenvio depois de perder a resposta devolve o MESMO pedido; com outro
// conteúdo, 409 com o gravado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pedido-inteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

/**
 * O banco com a gravação das LINHAS do pedido caindo UMA vez — a queda do auditor depois do cabeçalho. Embrulha o banco e as
 * transações que ele abre (o serviço novo grava pelo `tx`; o antigo, pelo banco direto): o 1º `insert` em `compra_item` falha.
 */
function comQuedaNasLinhas(db: any) {
  let cair = true;
  const embrulhar = (alvo: any): any =>
    new Proxy(alvo, {
      get(t, p) {
        if (p === 'insert')
          return (tabela: any) => {
            if (tabela === schema.compraItem && cair) {
              cair = false;
              throw new Error('queda simulada na gravação das linhas do pedido');
            }
            return t.insert(tabela);
          };
        if (p === 'transaction') return (fn: any, ...resto: any[]) => t.transaction((tx: any) => fn(embrulhar(tx)), ...resto);
        const v = Reflect.get(t, p);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
  return embrulhar(db);
}

const pipe = new ValidationPipe({ whitelist: true, transform: true });

descrever('o pedido de compra nasce inteiro e a repetição devolve o mesmo (EST-R1-44)', () => {
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const OUTRA = randomUUID();
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  let loja: string;
  let tomate: string;
  let fornecedorDaOutra: string;
  let colaboradorDaOutra: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    await q(`insert into empresa (id, nome) values ($1, 'teste pedido inteiro'), ($2, 'teste pedido inteiro (outra)')`, [T, OUTRA]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja do pedido') returning id`, [T]);
    [{ id: tomate }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Tomate de teste', 'un') returning id`, [T]);
    [{ id: fornecedorDaOutra }] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Fornecedor de outra empresa') returning id`, [OUTRA]);
    [{ id: colaboradorDaOutra }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Pessoa de outra empresa') returning id`, [OUTRA]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['compra_item', 'compra_lista', 'item_estoque', 'fornecedor', 'colaborador', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await q('delete from empresa where id = any($1::uuid[])', [[T, OUTRA]]).catch(() => undefined);
    await pool.end();
  });

  const contar = async (nome: string) => {
    const [r] = await q(
      `select count(distinct l.id)::int as cabecalhos, count(i.id)::int as linhas
         from compra_lista l left join compra_item i on i.lista_id = l.id
        where l.tenant_id = $1 and l.nome = $2`,
      [T, nome],
    );
    return r;
  };
  const pedido = (nome: string, chave?: string, quantidade = 3) => ({ ...(chave ? { chave } : {}), nome, itens: [{ itemId: tomate, quantidade, custoUnitario: 4 }] });

  it('o cenário do auditor: a escrita das linhas cai depois do cabeçalho → nada fica; o reenvio (mesma chave) → 1 cabeçalho e 1 linha', async () => {
    const nome = 'Pedido com queda';
    const chave = randomUUID();
    const comQueda = new ComprasService(comQuedaNasLinhas(db), eventos, auditoria);
    await expect(comQueda.createLista(T, pedido(nome, chave) as any, loja)).rejects.toThrow(/queda simulada/);
    expect(await contar(nome)).toEqual({ cabecalhos: 0, linhas: 0 });
    const criado: any = await comQueda.createLista(T, pedido(nome, chave) as any, loja);
    expect(criado.itens).toBe(1);
    expect(await contar(nome)).toEqual({ cabecalhos: 1, linhas: 1 });
  });

  it('a resposta se perdeu e a gaveta reenvia a MESMA intenção: o mesmo pedido, sem o segundo; outro conteúdo → 409 com o gravado', async () => {
    const nome = 'Pedido repetido';
    const chave = randomUUID();
    const s = new ComprasService(db, eventos, auditoria);
    const primeiro: any = await s.createLista(T, pedido(nome, chave) as any, loja);
    const repetido: any = await s.createLista(T, pedido(nome, chave) as any, loja);
    expect(repetido.id).toBe(primeiro.id);
    expect(repetido.itens).toBe(1);
    expect(await contar(nome)).toEqual({ cabecalhos: 1, linhas: 1 });
    // A mesma chave com a quantidade trocada (3 → 5): 409, nada novo.
    const e: any = await s.createLista(T, pedido(nome, chave, 5) as any, loja).then(() => null, (x) => x);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'PEDIDO_JA_CRIADO', pedido: { id: primeiro.id } });
    expect(await contar(nome)).toEqual({ cabecalhos: 1, linhas: 1 });
    // Duas chamadas JUNTAS com a mesma chave (o duplo envio): um pedido só.
    const outraChave = randomUUID();
    const [a, b]: any[] = await Promise.all([
      s.createLista(T, pedido('Pedido em dobro', outraChave) as any, loja),
      s.createLista(T, pedido('Pedido em dobro', outraChave) as any, loja),
    ]);
    expect(a.id).toBe(b.id);
    expect(await contar('Pedido em dobro')).toEqual({ cabecalhos: 1, linhas: 1 });
    // Outra chave = outro pedido de verdade (a gaveta fecha ao criar; a próxima abre com outra).
    await s.createLista(T, pedido(nome, randomUUID()) as any, loja);
    expect(await contar(nome)).toEqual({ cabecalhos: 2, linhas: 2 });
  });

  it('o pedido inteiro é validado antes de gravar: fornecedor e responsável de OUTRA empresa recusados; a chave passa pelo DTO', async () => {
    const s = new ComprasService(db, eventos, auditoria);
    await expect(s.createLista(T, { ...pedido('Pedido com fornecedor alheio'), fornecedorId: fornecedorDaOutra } as any, loja)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.createLista(T, { ...pedido('Pedido com responsável alheio'), delegadoId: colaboradorDaOutra } as any, loja)).rejects.toBeInstanceOf(BadRequestException);
    expect(await contar('Pedido com fornecedor alheio')).toEqual({ cabecalhos: 0, linhas: 0 });
    expect(await contar('Pedido com responsável alheio')).toEqual({ cabecalhos: 0, linhas: 0 });
    // V100: a chave sobrevive ao `whitelist` da API; formato errado é recusado.
    const chave = randomUUID();
    const corpo: any = await pipe.transform(pedido('Pela API', chave), { type: 'body', metatype: CreateCompraListaDto, data: '' });
    expect(corpo.chave).toBe(chave);
    await expect(pipe.transform(pedido('Pela API', 'x y'), { type: 'body', metatype: CreateCompraListaDto, data: '' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a lista não mostra o nome do fornecedor nem do responsável de OUTRA empresa num pedido gravado por outro caminho (V130)', async () => {
    // O pedido antigo (de antes da conferência de dono) ou gravado direto: a junção da lista casa a empresa também.
    await q(
      `insert into compra_lista (tenant_id, unidade_id, nome, fornecedor_id, delegado_id) values ($1, $2, 'Pedido antigo com ids alheios', $3, $4)`,
      [T, loja, fornecedorDaOutra, colaboradorDaOutra],
    );
    const s = new ComprasService(db, eventos, auditoria);
    const lista: any[] = await s.listListas(T, loja);
    const antigo = lista.find((l: any) => l.nome === 'Pedido antigo com ids alheios');
    expect(antigo).toBeDefined();
    expect(antigo.fornecedorNome ?? null).toBeNull();
    expect(antigo.delegadoNome ?? null).toBeNull();
  });
});
