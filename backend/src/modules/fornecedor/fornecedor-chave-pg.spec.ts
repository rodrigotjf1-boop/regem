import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FornecedorService } from './fornecedor.service';
import { CreateFornecedorDto } from './dto/create-fornecedor.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EST-R2-21 (auditoria do Estoque, rodada 2, 29/11/2026): o duplo clique em "Criar" fornecedor na ficha do produto
// mandava dois POST com o mesmo nome — dois cadastros, e a ficha ligava os dois. Com a chave da intenção, o 2º envio
// devolve o primeiro; homônimos de verdade (chaves diferentes) seguem possíveis.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fornecedor-chave-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(60_000);

descrever('fornecedor: a mesma intenção cria um só (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let s: FornecedorService;
  const q = async (sql: string, p: any[] = []) => (await pool.query(sql, p)).rows;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    s = new FornecedorService(drizzle(pool, { schema }) as any);
  });
  afterAll(async () => {
    for (const id of empresas) {
      await q(`delete from fornecedor where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });
  async function empresa() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Fornecedor chave ${t.slice(0, 6)}`]);
    empresas.push(t);
    return t;
  }
  const quantos = async (t: string) => (await q(`select count(*)::int as n from fornecedor where tenant_id = $1`, [t]))[0].n as number;

  it('dois envios simultâneos com a mesma chave: um cadastro, o mesmo id nas duas respostas', async () => {
    const t = await empresa();
    const chave = randomUUID();
    const [a, b] = await Promise.all([
      s.create(t, { nome: 'Fornecedor teste', chave } as any),
      s.create(t, { nome: 'Fornecedor teste', chave } as any),
    ]);
    expect(a.id).toBe(b.id);
    expect(await quantos(t)).toBe(1);
    // reenviar depois (resposta perdida) devolve o mesmo
    const c: any = await s.create(t, { nome: 'Fornecedor teste', chave } as any);
    expect(c.id).toBe(a.id);
    expect(await quantos(t)).toBe(1);
  });

  it('homônimos de verdade (chaves diferentes) e o envio sem chave seguem criando', async () => {
    const t = await empresa();
    await s.create(t, { nome: 'Atacado', chave: randomUUID() } as any);
    await s.create(t, { nome: 'Atacado', chave: randomUUID() } as any);
    await s.create(t, { nome: 'Atacado' } as any);
    expect(await quantos(t)).toBe(3);
  });

  it('a mesma chave em OUTRA empresa não devolve o fornecedor da primeira', async () => {
    const t1 = await empresa();
    const t2 = await empresa();
    const chave = randomUUID();
    const a: any = await s.create(t1, { nome: 'Da loja 1', chave } as any);
    const b: any = await s.create(t2, { nome: 'Da loja 2', chave } as any);
    expect(b.id).not.toBe(a.id);
    expect(b.nome).toBe('Da loja 2');
  });

  // EST-R1-70 (auditoria do Estoque R1b; V149): a chave reusada com OUTRO conteúdo respondia sucesso com o cadastro antigo.
  it('EST-R1-70: a mesma chave com outro nome e outro contato → 409 com o gravado; nada muda no banco', async () => {
    const t = await empresa();
    const chave = randomUUID();
    const a: any = await s.create(t, { nome: 'Atacado A', contato: 'Joana', telefone: '(11) 98888-7777', chave } as any);
    let erro: any = null;
    await s.create(t, { nome: 'Atacado B', contato: 'Pedro', chave } as any).catch((e) => (erro = e));
    expect(erro?.getStatus?.()).toBe(409);
    expect(erro.getResponse()).toMatchObject({
      code: 'FORNECEDOR_JA_CRIADO',
      fornecedor: { id: a.id, nome: 'Atacado A', contato: 'Joana', excluido: false },
    });
    expect(String(erro.getResponse().message)).toContain('"Atacado A"');
    expect(await q(`select nome, contato from fornecedor where tenant_id = $1`, [t])).toEqual([{ nome: 'Atacado A', contato: 'Joana' }]);
    // Um campo só diferente (o contato) também é outra intenção.
    erro = null;
    await s.create(t, { nome: 'Atacado A', contato: 'Pedro', telefone: '(11) 98888-7777', chave } as any).catch((e) => (erro = e));
    expect(erro?.getStatus?.()).toBe(409);
  });

  it('EST-R1-70: o reenvio idêntico (espaços nas pontas, telefone em outra forma, vazio = ausente) continua sucesso com o mesmo id', async () => {
    const t = await empresa();
    const chave = randomUUID();
    const a: any = await s.create(t, { nome: 'Atacado A', contato: 'Joana', telefone: '(11) 98888-7777', email: 'Compras@Atacado.com', chave } as any);
    const b: any = await s.create(t, { nome: ' Atacado A ', contato: 'Joana ', telefone: '11988887777', email: 'compras@atacado.com', obs: '', chave } as any);
    expect(b.id).toBe(a.id);
    expect(await quantos(t)).toBe(1);
  });

  it('EST-R1-70: a chave de um fornecedor já excluído → 409 que diz "excluído" (não devolve o cadastro apagado como novo)', async () => {
    const t = await empresa();
    const chave = randomUUID();
    const a: any = await s.create(t, { nome: 'Atacado C', chave } as any);
    await q(`update fornecedor set deleted_at = now() where id = $1`, [a.id]);
    let erro: any = null;
    await s.create(t, { nome: 'Atacado C', chave } as any).catch((e) => (erro = e));
    expect(erro?.getStatus?.()).toBe(409);
    expect(erro.getResponse()).toMatchObject({ fornecedor: { id: a.id, excluido: true } });
    expect(String(erro.getResponse().message)).toContain('excluído');
  });

  it('a chave passa pelo ValidationPipe da API (whitelist) e a inválida é recusada', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const chave = randomUUID();
    const dto: any = await pipe.transform({ nome: 'Fornecedor teste', chave }, { type: 'body', metatype: CreateFornecedorDto });
    expect(dto.chave).toBe(chave);
    await expect(pipe.transform({ nome: 'Fornecedor teste', chave: 'x y' }, { type: 'body', metatype: CreateFornecedorDto })).rejects.toBeDefined();
  });

  // EST-R1-106 (auditoria do Estoque, PDF de 06/12/2026): a busca comparava o texto cru — o CNPJ gravado com pontuação só era achado
  // pela busca com a MESMA pontuação.
  it('EST-R1-106: o CNPJ gravado "12.345.678/0001-90" é achado pelos dígitos sem pontuação (antes: nada), e o gravado só com dígitos pela busca formatada', async () => {
    const t = await empresa();
    await s.create(t, { nome: 'Atacado Formatado', cnpj: '12.345.678/0001-90' } as any);
    await s.create(t, { nome: 'Atacado Cru', cnpj: '98765432000110' } as any);
    await s.create(t, { nome: 'Distribuidora 2000', cnpj: '11.111.111/0001-11' } as any);
    const nomes = async (busca: string) => ((await s.findAll(t, { busca })) as any[]).map((f) => f.nome);
    expect(await nomes('12345678000190')).toEqual(['Atacado Formatado']); // antes: []
    expect(await nomes('12.345.678/0001-90')).toEqual(['Atacado Formatado']); // o controle: igual a antes
    expect(await nomes('98.765.432/0001-10')).toEqual(['Atacado Cru']); // antes: []
    expect(await nomes('345678')).toEqual(['Atacado Formatado']); // parte dos dígitos
    // Busca com letras segue pelo nome (o "2000" do nome não vira busca de dígitos no CNPJ).
    expect(await nomes('Distribuidora 2000')).toEqual(['Distribuidora 2000']);
    expect(await nomes('atacado')).toEqual(['Atacado Cru', 'Atacado Formatado']);
    // Outra empresa não aparece.
    const outra = await empresa();
    expect(await s.findAll(outra, { busca: '12345678000190' })).toEqual([]);
  });

  // AG0, C4: o CNPJ com letras (alfanumérico). O exemplo oficial da Receita Federal (12.ABC.345/01DE-35).
  it('o CNPJ com letras: guardado sem a pontuação e em maiúscula, achado pela busca com ou sem a pontuação, e o reenvio é o mesmo', async () => {
    const t = await empresa();
    const chave = randomUUID();
    const a: any = await s.create(t, { nome: 'Atacado Novo', cnpj: '12.abc.345/01de-35', chave } as any);
    await s.create(t, { nome: 'Atacado Antigo', cnpj: '98.765.432/0001-10' } as any);
    expect((await q(`select cnpj from fornecedor where id = $1`, [a.id]))[0].cnpj).toBe('12ABC34501DE35');
    const nomes = async (busca: string) => ((await s.findAll(t, { busca })) as any[]).map((f) => f.nome);
    for (const busca of ['12.ABC.345/01DE-35', '12abc34501de35', 'abc.345', '12ABC'])
      expect(await nomes(busca)).toEqual(['Atacado Novo']);
    // A busca pelo nome e pelo CNPJ numérico seguem como antes (o numérico guardado sem a pontuação também).
    expect(await nomes('atacado')).toEqual(['Atacado Antigo', 'Atacado Novo']);
    expect(await nomes('98.765.432/0001-10')).toEqual(['Atacado Antigo']);
    // O reenvio com o CNPJ em outra forma (minúscula, sem pontuação) é a mesma intenção: o mesmo cadastro.
    const b: any = await s.create(t, { nome: 'Atacado Novo', cnpj: '12abc34501de35', chave } as any);
    expect(b.id).toBe(a.id);
    // Editar também guarda sem a pontuação e em maiúscula (o serviço guarda a forma; os dígitos, quem confere é o DTO — `IsCnpj`).
    await s.update(t, a.id, { nome: 'Atacado Novo', cnpj: '12.abd.345/01de-35' } as any);
    expect((await q(`select cnpj from fornecedor where id = $1`, [a.id]))[0].cnpj).toBe('12ABD34501DE35');
  });
});
