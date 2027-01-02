import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Client, Pool } from 'pg';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { comCaminhoPorEmpresa } from './drizzle.module';
import { PoolComEmpresa, comEmpresaNoBanco, conferirBarreira, dbForaDaEmpresa, empresaNoBanco, foraDaEmpresa } from './pool-com-empresa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS REGRAS DA SEPARAÇÃO POR EMPRESA DENTRO DO BANCO (AG0, A18, etapa E3; mig 615, docs/rls-multitenant.md).
//
// Duas partes. A VARREDURA (sempre roda) guarda o que uma mudança futura quebraria calada: a migration que cria tabela e não chama
// a função, a tabela da distribuição lida no meio do pedido de uma loja, a comparação com outra empresa que o banco passaria a
// responder "não achei". A PROVA (com TEST_PG_URL) roda a migration inteira num banco À PARTE — a função mexe em toda tabela do
// esquema, e o banco do CI é dividido — e confere cada tipo de regra com o papel de verdade.

const PASTA = join(__dirname, '..', '..', '..', 'database', 'migrations');
const SRC = join(__dirname, '..');
const MIGRATION = readFileSync(join(PASTA, '615_barreira_por_empresa.sql'), 'utf8');
const semComentario = (t: string) => t.replace(/--[^\n]*/g, '');

/**
 * As tabelas da DISTRIBUIÇÃO, fechadas para o papel da barreira, e os arquivos que as usam. Todos rodam fora do pedido de uma loja
 * (console, rotina, entrada por aparelho ou por token de produto, servidor da loja) ou leem por `foraDaEmpresa`/`dbForaDaEmpresa`.
 * Arquivo novo aqui: confirme por onde ele roda. No pedido de uma loja, a leitura vai por `foraDaEmpresa` — senão, erro 42501.
 */
const FECHADAS: Record<string, string[]> = {
  app_mister_codigo: ['modules/mister/app/app-mister-entrada.service.ts'],
  atendente_avaliacao: ['modules/atendente/avaliacao/avaliacao-do-atendente.service.ts'],
  cadastro_pendente: ['auth/auth.service.ts'],
  csp_relato: ['modules/relato-da-tela/relato-da-tela.service.ts'],
  dependencia_leitura: ['modules/dependencias/dependencias.service.ts', 'modules/vigia-codigo/vigias-no-hub.service.ts'],
  dependencia_vencida: ['modules/dependencias/dependencias.service.ts', 'modules/vigia-codigo/vigias-no-hub.service.ts'],
  distribuicao_auditoria: [
    'modules/distribuicao/distribuicao-auditoria.ts',
    'modules/distribuicao/distribuicao.service.ts',
    'modules/licenca/inatividade.processor.ts',
    'modules/ponto-oficial/ponto-oficial-console.service.ts',
    'modules/vencimento-regras/vencimento-regras.service.ts',
  ],
  esocial_certificado_dms: ['modules/esocial/certificado-da-dms.ts', 'modules/esocial/esocial-console.service.ts', 'modules/esocial/esocial.service.ts'],
  impressao_edge_feito: ['modules/delivery/delivery.service.ts', 'modules/delivery/edge-pedidos.processor.ts', 'modules/vendas/edge-impressao.processor.ts'],
  // A porta das sugestões de fora entra pelo token do produto (`IntegracaoTokenGuard`), sem empresa no contexto.
  integracao_limite: ['modules/integracao-api/validar-token-integracao.ts', 'modules/mister/de-fora/porta.service.ts'],
  mister_analise: ['modules/mister/mister-sentinela.service.ts'],
  mister_analise_proposta: ['modules/mister/mister-sentinela.service.ts'],
  mister_avaliacao: ['modules/mister/mister-avaliacao.service.ts', 'modules/mister/mister-instrucoes.service.ts', 'modules/mister/mister-qualidade.service.ts'],
  mister_melhoria_decisao: ['modules/mister/mister-qualidade.service.ts'],
  mister_numero: ['modules/mister/mister-numero.service.ts', 'modules/mister/mister-qr.service.ts'],
  pulso_estado: ['modules/pulso/pulso.service.ts'],
  revenda: ['modules/licenca/licenca.service.ts'],
  // A porta (token do produto), a limpeza da rotina e a tela do console: nenhum no pedido de uma loja.
  sugestao_de_fora_recusa: ['modules/mister/de-fora/conferir.service.ts', 'modules/mister/de-fora/porta.service.ts', 'modules/mister/de-fora/recusadas.ts'],
  sync_fila: ['modules/sync/edge-flash-sync.service.ts'],
  sync_push_lock: ['modules/sync/sync.service.ts'],
  usuario_distribuicao: [
    'common/email-a-diretoria.ts',
    'modules/dependencias/dependencias.service.ts',
    'modules/distribuicao/distribuicao.service.ts',
    'modules/integracoes/anotaai/anotaai.service.ts',
    'modules/integracoes/ifood/ifood.service.ts',
    'modules/vigia-codigo/vigia-codigo.service.ts',
  ],
  vigia_codigo_achado: ['modules/vigia-codigo/vigia-codigo.service.ts', 'modules/vigia-codigo/vigia-no-hub.service.ts'],
  vigia_codigo_achado_volta: ['modules/vigia-codigo/vigia-codigo.service.ts', 'modules/vigia-codigo/vigia-no-hub.service.ts'],
  vigia_codigo_chave: ['modules/vigia-codigo/vigia-codigo.service.ts'],
  vigia_codigo_sinal: ['modules/vigia-codigo/vigia-codigo.service.ts', 'modules/vigia-codigo/vigia-no-hub.service.ts'],
  vigia_codigo_volta: ['modules/vigia-codigo/vigia-codigo.service.ts', 'modules/vigia-codigo/vigia-no-hub.service.ts'],
  vigia_entrega_hub: ['modules/vigia-codigo/vigias-no-hub.service.ts'],
};

/** Quem compara com OUTRA empresa sem precisar da saída: roda só no console ou em rotina, que seguem na conexão de sempre. */
const COMPARA_FORA_DO_PEDIDO = [
  'modules/atendimento/desempenho-do-atendente.ts',
  'modules/ponte-chat/resposta-que-nao-saiu.ts', // só a rotina de cada minuto (`AtendenteNoChatProcessor`)
  'modules/vigia-codigo/vigias-no-hub.service.ts',
];

function arquivosDoCodigo(): { arq: string; texto: string }[] {
  const achados: { arq: string; texto: string }[] = [];
  const andar = (pasta: string) => {
    for (const nome of readdirSync(pasta)) {
      const p = join(pasta, nome);
      if (statSync(p).isDirectory()) andar(p);
      else if (nome.endsWith('.ts') && !/(\.spec|teste-spec)\.ts$/.test(nome) && nome !== 'schema.ts') {
        achados.push({ arq: relative(SRC, p).replace(/\\/g, '/'), texto: readFileSync(p, 'utf8') });
      }
    }
  };
  andar(SRC);
  return achados;
}

describe('a varredura da separação por empresa no banco (A18, E3)', () => {
  const codigo = arquivosDoCodigo();

  it('a migration que cria tabela depois da 615 chama a função, e a tabela sem empresa é decidida (fechada na lista ou com regra própria)', () => {
    const novas = readdirSync(PASTA).filter((f) => /^\d{3}_.*\.sql$/.test(f) && Number(f.slice(0, 3)) >= 612 && !f.startsWith('615_'));
    const semChamar: string[] = [];
    const semDecisao: string[] = [];
    for (const f of novas) {
      const texto = semComentario(readFileSync(join(PASTA, f), 'utf8'));
      const tabelas = [...texto.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?\s*\(([\s\S]*?)\n\s*\)\s*;/gi)];
      if (!/create\s+table\b/i.test(texto)) continue;
      // Com a guarda: no servidor da loja (e no banco de uma suíte) a função não existe.
      if (!/to_regprocedure\(\s*'public\.barreira_por_empresa\(text,\s*text\)'\s*\)/.test(texto) || !/perform\s+public\.barreira_por_empresa\(\)/.test(texto)) semChamar.push(f);
      for (const [, tabela, corpo] of tabelas) {
        const regraPropria = new RegExp(`create\\s+policy\\s+\\S+\\s+on\\s+(public\\.)?${tabela}\\b[\\s\\S]*?to\\s+regem_rls`, 'i').test(texto);
        if (!/\btenant_id\b/i.test(corpo) && !regraPropria && !FECHADAS[tabela]) semDecisao.push(`${f}: ${tabela}`);
      }
    }
    // O bloco pronto está em docs/rls-multitenant.md, "Tabela nova".
    expect(semChamar).toEqual([]);
    expect(semDecisao).toEqual([]);
  });

  it('a tabela fechada da distribuição só é usada por quem roda fora do pedido de uma loja (ou sai da empresa para ler)', () => {
    const schema = readFileSync(join(SRC, 'db', 'schema.ts'), 'utf8');
    for (const [tabela, esperados] of Object.entries(FECHADAS)) {
      const noDrizzle = new RegExp(`export const (\\w+) = pgTable\\(\\s*'${tabela}'`).exec(schema)?.[1];
      const emSql = new RegExp(`\\b(from|join|into|update|using)\\s+(only\\s+)?(public\\.)?"?${tabela}"?(?![a-z0-9_])`, 'i');
      const emDrizzle = noDrizzle ? new RegExp(`(from|join|Join|insert|update|delete)\\(${noDrizzle}\\b|\\b${noDrizzle}\\.\\w`) : null;
      const usam = codigo.filter((x) => emSql.test(x.texto) || emDrizzle?.test(x.texto)).map((x) => x.arq).sort();
      expect({ tabela, usam }).toEqual({ tabela, usam: [...esperados].sort() });
    }
  });

  it('a tabela fechada não ganhou regra na migration, e a de regra especial não está na lista das fechadas', () => {
    const comRegra = new Set([...MIGRATION.matchAll(/^\s*\('([a-z_]+)',\s+'barreira_/gm)].map((m) => m[1]));
    expect(comRegra.size).toBe(14);
    for (const t of Object.keys(FECHADAS)) expect(comRegra.has(t)).toBe(false);
  });

  it('quem compara com outra empresa sai da empresa para ler: no banco com a barreira, a linha da outra não aparece', () => {
    const compara = codigo.filter((x) => /\btenant_id\s*(<>|!=(?!=))|\bne\(\s*\w+\.tenantId\b/.test(x.texto)).map((x) => x.arq);
    expect(compara.length).toBeGreaterThan(4); // a expressão ainda acha os casos conhecidos
    const semSaida = compara.filter((arq) => !COMPARA_FORA_DO_PEDIDO.includes(arq) && !/\bforaDaEmpresa(<[^(]*>)?\(/.test(codigo.find((x) => x.arq === arq)!.texto));
    expect(semSaida).toEqual([]);
  });
});

describe('a saída da empresa (foraDaEmpresa e dbForaDaEmpresa)', () => {
  const A = randomUUID();

  it('fora do caminho, roda com o executor de quem chamou (a transação dele); no caminho, com a conexão de sempre e sem a empresa', async () => {
    const vistos: any[] = [];
    // como a consulta do Drizzle: só roda quando alguém chama o `then` — e é nesse instante que a empresa conta
    const consulta = (conexao: string) => ({ then: (ok: (v: any) => void) => (vistos.push([conexao, empresaNoBanco() ?? null]), ok(conexao)) }) as unknown as PromiseLike<string>;
    expect(await foraDaEmpresa('banco', 'transacao', consulta)).toBe('transacao');
    const depois = await comEmpresaNoBanco(A, async () => {
      expect(await foraDaEmpresa('banco', 'transacao', consulta)).toBe('banco');
      return empresaNoBanco();
    });
    expect(vistos).toEqual([
      ['transacao', null],
      ['banco', null],
    ]);
    expect(depois).toBe(A); // quem chamou continua na empresa dele
    await expect(comEmpresaNoBanco(A, () => foraDaEmpresa('b', 't', () => Promise.reject(new Error('caiu'))))).rejects.toThrow('caiu');
  });

  it('o serviço da distribuição usa sempre a conexão de sempre, mesmo chamado no pedido de uma loja', async () => {
    const deSempre: any = { quem: 'de sempre', execute: async () => 'de sempre' };
    const comEmpresa: any = { quem: 'com a empresa', execute: async () => 'com a empresa' };
    const db: any = comCaminhoPorEmpresa(deSempre, comEmpresa);
    const daDistribuicao: any = dbForaDaEmpresa(db);
    expect(await comEmpresaNoBanco(A, () => db.execute())).toBe('com a empresa');
    expect(await comEmpresaNoBanco(A, () => daDistribuicao.execute())).toBe('de sempre');
    expect(await daDistribuicao.execute()).toBe('de sempre');
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('barreira-por-empresa.spec: sem TEST_PG_URL — a prova no Postgres foi PULADA');
jest.setTimeout(60_000);

descrever('a migration 615 num banco à parte (Postgres)', () => {
  const NOME = `regem_barreira_${randomBytes(4).toString('hex')}`;
  const A = randomUUID();
  const B = randomUUID();
  const criados: string[] = [];
  let admin: Pool;
  let rls: PoolComEmpresa;

  const noGeral = async <R>(fn: (c: Client) => Promise<R>): Promise<R> => {
    const c = new Client({ connectionString: URL_PG });
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.end();
    }
  };
  const da = (empresa: string, texto: string, valores?: any[]) => comEmpresaNoBanco(empresa, () => rls.query(texto, valores)) as Promise<any>;
  const n = async (empresa: string, texto: string) => Number((await da(empresa, texto)).rows[0].n);
  const RECUSADA = { code: '42501' };
  const passar = async () => (await admin.query('select * from public.barreira_por_empresa()')).rows;

  beforeAll(async () => {
    await noGeral(async (c) => {
      await c.query(`create database "${NOME}"`);
      // O login da API existe na nuvem: aqui, um papel com o nome dele, para o `grant` da migration correr.
      for (const papel of ['regem_app', 'regem_rls']) {
        const { rowCount } = await c.query('select 1 from pg_roles where rolname = $1', [papel]);
        if (rowCount) continue;
        criados.push(papel);
        if (papel === 'regem_app') await c.query('create role regem_app nologin bypassrls');
      }
    });
    const u = new URL(URL_PG as string);
    u.pathname = `/${NOME}`;
    admin = new Pool({ connectionString: u.toString(), max: 3 });
    await admin.query(`
      create table empresa (id uuid primary key, nome text not null);
      create table comanda (id serial primary key, tenant_id uuid not null references empresa(id) on delete cascade, total int not null);
      create table telemetria_evento (id serial primary key, tenant_id uuid, mensagem text not null);
      create table ibpt_versao (id serial primary key, tenant_id uuid, uf text not null);
      create table ibpt_aliquota (id serial primary key, versao_id int not null references ibpt_versao(id) on delete cascade, ncm text not null);
      create table quem_cobra (id serial primary key, tenant_id uuid, nome text not null);
      create table pulso_boletim (dia date primary key, corpo text not null);
      create table senha_tentativa (chave text primary key, erros int not null default 0);
      create table sessao_encerrada (jti uuid primary key);
      create table integracao_pedido (id uuid primary key, usado_em timestamptz);
      create table usuario_distribuicao (id uuid primary key, email text not null)`);
    await admin.query('insert into empresa values ($1, $3), ($2, $4)', [A, B, 'Empresa A', 'Empresa B']);
    await admin.query('insert into comanda (tenant_id, total) values ($1, 10), ($1, 20), ($2, 700)', [A, B]);
    await admin.query(`insert into telemetria_evento (tenant_id, mensagem) values ($1, 'da A'), (null, 'sem empresa')`, [A]);
    await admin.query(`insert into ibpt_versao (id, tenant_id, uf) values (101, null, 'RJ'), (102, $1, 'RJ'), (103, $2, 'RJ')`, [A, B]);
    await admin.query(`insert into ibpt_aliquota (versao_id, ncm) values (101, '21069090'), (102, '21069090'), (103, '21069090')`);
    await admin.query(`insert into quem_cobra (tenant_id, nome) values (null, 'da DMS'), ($1, 'da A'), ($2, 'da B')`, [A, B]);
    await admin.query(`insert into pulso_boletim values ('2026-12-23', 'boletim')`);
    await admin.query('insert into integracao_pedido values ($1, null)', [A]);
    await admin.query(`insert into usuario_distribuicao values ($1, 'pessoa@exemplo.test')`, [A]);
    rls = new PoolComEmpresa({ connectionString: u.toString(), max: 2 }); // o papel é o de fábrica: o da migration
  });

  afterAll(async () => {
    await rls?.end();
    await admin?.end();
    await noGeral(async (c) => {
      await c.query(`drop database if exists "${NOME}" with (force)`);
      // Só o que esta suíte criou; outro banco do mesmo servidor pode usar o papel (o do laboratório): fica.
      for (const papel of criados.reverse()) await c.query(`drop role if exists ${papel}`).catch(() => undefined);
    });
  });

  it('roda inteira, a conferência vem toda certa, e rodar de novo não muda nada', async () => {
    for (let vez = 0; vez < 2; vez++) {
      const partes = (await admin.query(MIGRATION)) as unknown as any[];
      const conferencia = partes[partes.length - 1].rows;
      expect(conferencia).toHaveLength(4);
      expect(conferencia.filter((l: any) => l.ok !== true)).toEqual([]);
    }
    expect(await passar()).toEqual([]);
    expect(await conferirBarreira(admin)).toEqual({ existe: true, pode: true, semRegra: [] });
  });

  it('a tabela da empresa: só as linhas dela, para ler e para gravar (com a sequência)', async () => {
    expect(await n(A, 'select sum(total) as n from comanda')).toBe(30);
    expect(await n(B, 'select sum(total) as n from comanda')).toBe(700);
    await da(A, 'insert into comanda (tenant_id, total) values ($1, 5)', [A]);
    await expect(da(A, 'insert into comanda (tenant_id, total) values ($1, 1)', [B])).rejects.toMatchObject(RECUSADA);
    await expect(da(A, 'update comanda set tenant_id = $1 where total = 5', [B])).rejects.toMatchObject(RECUSADA);
    expect((await da(A, 'delete from comanda where tenant_id = $1', [B])).rowCount).toBe(0);
    // sem empresa na linha: não aparece, e gravar assim é recusado (quem precisa sai da empresa, como a telemetria)
    expect(await n(A, 'select count(*) as n from telemetria_evento')).toBe(1);
    await expect(da(A, `insert into telemetria_evento (tenant_id, mensagem) values (null, 'x')`)).rejects.toMatchObject(RECUSADA);
  });

  it('a própria empresa: lê e muda a linha dela; criar e apagar é da distribuição', async () => {
    expect((await da(A, 'select nome from empresa')).rows).toEqual([{ nome: 'Empresa A' }]);
    expect((await da(A, `update empresa set nome = 'A de novo'`)).rowCount).toBe(1);
    expect((await admin.query('select nome from empresa where id = $1', [B])).rows).toEqual([{ nome: 'Empresa B' }]);
    await expect(da(A, `insert into empresa values ($1, 'nova')`, [randomUUID()])).rejects.toMatchObject(RECUSADA);
    await expect(da(A, 'delete from empresa')).rejects.toMatchObject(RECUSADA);
  });

  it('a tabela de tributos e "quem cobra": lê a da distribuição e a própria, muda só a própria', async () => {
    expect((await da(A, 'select id from ibpt_versao order by id')).rows.map((r: any) => r.id)).toEqual([101, 102]);
    expect((await da(A, 'select versao_id from ibpt_aliquota order by 1')).rows.map((r: any) => r.versao_id)).toEqual([101, 102]);
    expect((await da(A, `update ibpt_versao set uf = 'SP'`)).rowCount).toBe(1);
    expect((await da(A, `update ibpt_aliquota set ncm = '1'`)).rowCount).toBe(1);
    await da(A, `insert into ibpt_aliquota (versao_id, ncm) values (102, '2')`);
    await expect(da(A, `insert into ibpt_aliquota (versao_id, ncm) values (101, '2')`)).rejects.toMatchObject(RECUSADA);
    await expect(da(A, `insert into ibpt_versao (tenant_id, uf) values (null, 'MG')`)).rejects.toMatchObject(RECUSADA);
    // apagar a versão própria leva as linhas dela em cascata, e a da distribuição fica
    expect((await da(A, 'delete from ibpt_versao')).rowCount).toBe(1);
    expect((await admin.query('select versao_id from ibpt_aliquota order by 1')).rows.map((r: any) => r.versao_id)).toEqual([101, 103]);
    expect((await da(B, 'select nome from quem_cobra order by nome')).rows.map((r: any) => r.nome)).toEqual(['da B', 'da DMS']);
    expect((await da(B, `delete from quem_cobra`)).rowCount).toBe(1);
  });

  it('o conteúdo da distribuição é só leitura; as portas sem empresa têm só os comandos usados; o resto é fechado com erro', async () => {
    expect(await n(A, 'select count(*) as n from pulso_boletim')).toBe(1);
    await expect(da(A, `update pulso_boletim set corpo = 'x'`)).rejects.toMatchObject(RECUSADA);
    await da(A, `insert into senha_tentativa (chave) values ('k')`);
    expect((await da(B, 'update senha_tentativa set erros = erros + 1')).rowCount).toBe(1);
    expect((await da(A, 'delete from senha_tentativa')).rowCount).toBe(1);
    await da(A, 'insert into sessao_encerrada values ($1)', [B]);
    await expect(da(A, 'update sessao_encerrada set jti = jti')).rejects.toMatchObject(RECUSADA);
    expect((await da(A, 'update integracao_pedido set usado_em = now()')).rowCount).toBe(1);
    await expect(da(A, 'insert into integracao_pedido values ($1, null)', [randomUUID()])).rejects.toMatchObject(RECUSADA);
    await expect(da(A, 'select * from usuario_distribuicao')).rejects.toMatchObject(RECUSADA);
  });

  it('pela API: o db do pedido vê só a empresa; `foraDaEmpresa` vê as outras e a fechada, e a transação do pedido segue nela', async () => {
    const db: any = comCaminhoPorEmpresa(drizzle(admin) as any, drizzle(rls) as any);
    const contar = (d: any) => d.execute(sql`select count(distinct tenant_id)::int as n from comanda`).then((r: any) => r.rows[0].n);
    await comEmpresaNoBanco(A, async () => {
      expect(await contar(db)).toBe(1);
      expect(await foraDaEmpresa(db, db, contar)).toBe(2);
      await db.transaction(async (tx: any) => {
        expect(await foraDaEmpresa(db, tx, contar)).toBe(2);
        expect(await contar(tx)).toBe(1);
      });
      expect((await foraDaEmpresa<any, any>(db, db, (d) => d.execute(sql`select email from usuario_distribuicao`))).rows).toHaveLength(1);
    });
    // fora do caminho nada muda: dentro da transação de quem chamou, ele vê o que ela ainda não confirmou
    await db.transaction(async (tx: any) => {
      const nova = randomUUID();
      await tx.execute(sql`insert into empresa values (${nova}::uuid, 'C')`);
      await tx.execute(sql`insert into comanda (tenant_id, total) values (${nova}::uuid, 1)`);
      expect(await foraDaEmpresa(db, tx, contar)).toBe(3);
      throw new Error('desfaz');
    }).catch((e: Error) => expect(e.message).toBe('desfaz'));
  });

  it('tabela nova: sem a regra dá erro (nunca lista vazia); a função põe só nela, e a que trouxe a própria regra fica como veio', async () => {
    await admin.query(`
      create table nova (id serial primary key, tenant_id uuid not null);
      create table nova_da_distribuicao (id serial primary key);
      create table com_regra_propria (id serial primary key, tenant_id uuid, publica boolean not null default false);
      create policy da_loja on com_regra_propria for select to regem_rls using (publica);
      grant select on com_regra_propria to regem_rls;
      alter table com_regra_propria enable row level security;
      insert into com_regra_propria (tenant_id, publica) values ('${B}', true), ('${A}', false)`);
    await admin.query('insert into nova (tenant_id) values ($1), ($2)', [A, B]);
    await expect(da(A, 'select * from nova')).rejects.toMatchObject(RECUSADA);
    expect((await conferirBarreira(admin)).semRegra).toEqual(['nova']);
    expect(await passar()).toEqual([
      { tabela: 'nova', situacao: 'regra posta' },
      { tabela: 'nova_da_distribuicao', situacao: 'fechada' },
    ]);
    expect(await n(A, 'select count(*) as n from nova')).toBe(1);
    await expect(da(A, 'select * from nova_da_distribuicao')).rejects.toMatchObject(RECUSADA);
    expect((await da(A, 'select tenant_id from com_regra_propria')).rows).toEqual([{ tenant_id: B }]); // a regra dela, não a de fábrica
    expect(await passar()).toEqual([]);
  });

  it('a tabela em uso não segura a função: sai como ocupada em menos de 2 s, a espera de antes volta, e a passada seguinte completa', async () => {
    await admin.query('create table em_uso (id serial primary key, tenant_id uuid not null); create table livre (id serial primary key, tenant_id uuid not null)');
    const outro = await admin.connect();
    const c = await admin.connect();
    try {
      await outro.query('begin');
      await outro.query('select count(*) from em_uso'); // a leitura segura a tabela até o fim da transação
      await c.query(`begin; set local lock_timeout = '3s'`);
      const inicio = Date.now();
      expect((await c.query('select * from public.barreira_por_empresa()')).rows).toEqual([
        { tabela: 'em_uso', situacao: 'ocupada' },
        { tabela: 'livre', situacao: 'regra posta' },
      ]);
      expect(Date.now() - inicio).toBeLessThan(2000);
      expect((await c.query('show lock_timeout')).rows[0].lock_timeout).toBe('3s');
      await c.query('commit');
      await outro.query('commit');
      expect(await passar()).toEqual([{ tabela: 'em_uso', situacao: 'regra posta' }]);
    } finally {
      c.release();
      outro.release();
    }
  });
});
