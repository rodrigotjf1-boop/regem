import { readFileSync } from 'fs';
import { join } from 'path';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { cifrar } from '../../common/cifra-segredo';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { ErroMcp } from '../../dms/integracao-dms';
import { OrzuniEnvioService } from './orzuni-envio.service';
import { OrzuniLigacaoService } from './orzuni-ligacao.service';
import { chaveDoEnvio, desfechoDaRecusa, desfechoDoResultado, lerConfigOrzuni, recuoMinutos } from './orzuni.regras';
import { enviosDoAlvo, envioParaTela } from './envios-do-alvo';
import { OrzuniLojaController } from './orzuni-loja.controller';
import { FichasService } from '../fichas/fichas.service';
import { ProdutoService } from '../produto/produto.service';
import { ConflictException } from '@nestjs/common';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { OrzuniFotoService } from './orzuni-foto.service';
import { OrzuniCliqueService } from './orzuni-clique.service';
import { LIMITE_FOTO_IFOOD, chaveDaFoto } from './orzuni-foto.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// iFOOD PELO ORZUNI — R2a (mig 370): a fila gravada pelos GATILHOS do banco e o despacho pela porta MCP do Orzuni,
// contra Postgres (TEST_PG_URL), com uma porta e um DMS ID falsos (o `buscar` dos dois clientes do pacote).
// Decisões do dono (06/11/2026): pausam no iFood o "Ativo no iFood", o esgotado por estoque (o da loja só na loja) e o
// "Em falta" da opção; a ligação da loja é registrada no console da distribuição.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('orzuni-envio.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const MIGRATION = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '370_orzuni_envio.sql');
const MIGRATION_371 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '371_orzuni_ocultar_pausa.sql');
const MIGRATION_399 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '399_onde_vende_sem_ocultar_no_ifood.sql');
const MIGRATION_400 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '400_orzuni_nome_descricao_codigo.sql');
const MIGRATION_403 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '403_opcao_pausa_por_canal.sql');
// 542 (INT-R4-06): o `orzuni_marcar` soma os campos com a linha "enviando". Vai em TODA spec que reaplica a 400 (ERR-273).
const MIGRATION_542 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '542_orzuni_marcar_soma.sql');
const MIGRATION_416 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '416_orzuni_clique.sql');
const MCP = 'https://orzuni.exemplo.test/v1/mcp';
const TROCA = 'https://orzuni.exemplo.test/v1/dms-id/ligacao';
const ENV = {
  ORZUNI_LIGADO: 'true',
  ORZUNI_MCP_URL: MCP,
  DMS_ID_EMISSOR: 'https://id.exemplo.test/oidc',
  HUB_APLICATIVO: 'app-regem-teste',
  HUB_SEGREDO: 'segredo-de-teste-1234567',
};

describe('regras do Orzuni (sem banco)', () => {
  it('desligado sem ORZUNI_LIGADO; sem a credencial do DMS ID, nem a troca', () => {
    expect(lerConfigOrzuni({ ...ENV, ORZUNI_LIGADO: undefined }).envioLigado).toBe(false);
    expect(lerConfigOrzuni({ ...ENV, ORZUNI_LIGADO: undefined }).credencialOk).toBe(true);
    const sem = lerConfigOrzuni({ ...ENV, HUB_SEGREDO: 'curto' });
    expect([sem.envioLigado, sem.credencialOk]).toEqual([false, false]);
    expect(sem.motivo).toMatch(/HUB_SEGREDO/);
    const padrao = lerConfigOrzuni({ ...ENV, ORZUNI_MCP_URL: undefined });
    expect([padrao.endereco, padrao.recurso, padrao.urlLigacao]).toEqual([
      'https://api.orzuni.com/v1/mcp',
      'https://api.orzuni.com/v1/mcp',
      'https://api.orzuni.com/v1/dms-id/ligacao',
    ]);
    expect(lerConfigOrzuni({ ...ENV, ORZUNI_MCP_URL: 'http://orzuni.exemplo.test/v1/mcp' }).credencialOk).toBe(false);
  });
  it('recuo cresce e para em 60 min; a chave muda com a versão e repete com a mesma', () => {
    expect([1, 2, 3, 4, 5, 6, 9].map(recuoMinutos)).toEqual([1, 2, 5, 10, 30, 60, 60]);
    const a = chaveDoEnvio({ id: '11111111-1111-4111-8111-111111111111', versao: 1 });
    expect(a).toBe(chaveDoEnvio({ id: '11111111-1111-4111-8111-111111111111', versao: 1 }));
    expect(a).not.toBe(chaveDoEnvio({ id: '11111111-1111-4111-8111-111111111111', versao: 2 }));
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(a.length).toBeLessThanOrEqual(100);
  });
  it('recusa: o envelope vem em ErroMcp.dados (0.10.1) e a frase pt-BR do Orzuni fica guardada para a tela', () => {
    const nao = new ErroMcp({
      tipo: 'ferramenta',
      ferramenta: 'preco_definir',
      frase: 'Código de PDV "137" não existe no cardápio do iFood desta loja.',
      dados: { situacao: 'nao_encontrado', codigo: 'pdv_inexistente', pode_repetir: false },
    });
    expect(desfechoDaRecusa(nao)).toEqual({
      resultado: 'nao_encontrado',
      repetir: false,
      resposta: {
        situacao: 'nao_encontrado',
        codigo: 'pdv_inexistente',
        pode_repetir: false,
        frase: 'Código de PDV "137" não existe no cardápio do iFood desta loja.',
      },
      erro: 'preco_definir: pdv_inexistente',
    });
    const repete = new ErroMcp({
      tipo: 'ferramenta',
      ferramenta: 'item_pausar',
      frase: 'O iFood está fora do ar agora.',
      dados: { situacao: 'recusado', codigo: 'ifood_indisponivel', pode_repetir: true },
    });
    expect(desfechoDaRecusa(repete)).toMatchObject({ resultado: 'recusado', repetir: true });
    // Sem envelope: a frase é o motivo e vale o `podeRepetir` genérico do pacote ("Erro interno…").
    const semDados = new ErroMcp({ tipo: 'ferramenta', ferramenta: 'preco_definir', frase: 'Input validation error: valor' });
    expect(desfechoDaRecusa(semDados)).toMatchObject({ resultado: 'recusado', repetir: false, resposta: { frase: 'Input validation error: valor' } });
    // Porta antiga que mandava JSON no texto: não vai JSON cru para a tela.
    const jsonNoTexto = new ErroMcp({ tipo: 'ferramenta', ferramenta: 'preco_definir', frase: '{"situacao":"recusado"}' });
    expect(desfechoDaRecusa(jsonNoTexto).resposta).toEqual({});
  });
});

descrever('iFood pelo Orzuni — fila e envio (Postgres real, porta falsa)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditados: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditados.push(e) } as any;
  const envio = new OrzuniEnvioService(db, auditoria);
  const console_ = new OrzuniLigacaoService(db, auditoria);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const envAntes: Record<string, string | undefined> = {};

  // ── a porta falsa (DMS ID + Orzuni) ───────────────────────────────────────────────────────────────────────────
  type Chamada = { ferramenta: string; args: any; ligacao: string | null };
  let chamadas: Chamada[] = [];
  let responder: (c: Chamada) => { status?: number; corpo?: any; result?: any; antes?: () => Promise<void> } = () => ({
    result: { content: [{ type: 'text', text: JSON.stringify({ situacao: 'aplicado', antes: 30, depois: 36.5 }) }] },
  });
  let troca: (corpo: any) => { status: number; corpo: any } = () => ({ status: 500, corpo: {} });
  let trocasFeitas = 0;
  const json = (status: number, corpo: any, cab: Record<string, string> = {}) =>
    new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json', ...cab } });
  const buscar = (async (url: any, init: any) => {
    const u = String(url);
    if (u === `${ENV.DMS_ID_EMISSOR}/token`) return json(200, { access_token: 'token-de-teste', expires_in: 3600 });
    if (u === TROCA) {
      trocasFeitas++;
      const t = troca(JSON.parse(String(init?.body ?? '{}')));
      return json(t.status, t.corpo);
    }
    if (u === MCP) {
      const corpo = JSON.parse(String(init?.body ?? '{}'));
      const h = new Headers(init?.headers ?? {});
      const c: Chamada = { ferramenta: corpo.params?.name, args: corpo.params?.arguments, ligacao: h.get('dms-ligacao') };
      chamadas.push(c);
      const r = responder(c);
      if (r.antes) await r.antes();
      if (r.status) return json(r.status, r.corpo ?? {});
      return json(200, { jsonrpc: '2.0', id: corpo.id, result: r.result });
    }
    throw new Error(`endereço inesperado no teste: ${u}`);
  }) as typeof fetch;
  envio.buscar = buscar;
  console_.buscar = buscar;

  beforeAll(async () => {
    for (const k of [...Object.keys(ENV), 'SEGREDOS_CHAVE', 'EDGE_MODE']) envAntes[k] = process.env[k];
    Object.assign(process.env, ENV);
    delete process.env.EDGE_MODE;
    if (!process.env.SEGREDOS_CHAVE) process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
    // Só nuvem: o banco do CI é de loja. Trava `empresa` primeiro (ERR-377) e repete na corrida de catálogo.
    const texto = readFileSync(MIGRATION, 'utf8');
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(texto)));
    // 371: o "Ocultar" do Regem também pausava no iFood (troca a função do gatilho do produto); a 399 (R3, "Onde vende")
    // aposenta essa regra — aplicadas na ordem, como na nuvem. A conferência da 399 tem de vir toda `ok`.
    const texto371 = readFileSync(MIGRATION_371, 'utf8');
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(texto371)));
    const r399 = (await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_399, 'utf8'))))) as unknown as any[];
    const conferencia399 = (Array.isArray(r399) ? r399[r399.length - 1] : r399).rows;
    if (conferencia399.length !== 2 || conferencia399.some((l: any) => l.ok !== true)) throw new Error(`conferência da 399: ${JSON.stringify(conferencia399)}`);
    // 400 (R3 F1b): o nome, a descrição e o código ao iFood — a conferência tem de vir toda `ok`.
    const r400 = (await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_400, 'utf8'))))) as unknown as any[];
    const conferencia400 = (Array.isArray(r400) ? r400[r400.length - 1] : r400).rows;
    if (conferencia400.length !== 4 || conferencia400.some((l: any) => l.ok !== true)) throw new Error(`conferência da 400: ${JSON.stringify(conferencia400)}`);
    // 542 (INT-R4-06): logo depois da 400 — a conferência tem de vir toda `ok`.
    const r542 = (await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_542, 'utf8'))))) as unknown as any[];
    const conferencia542 = (Array.isArray(r542) ? r542[r542.length - 1] : r542).rows;
    if (!conferencia542.length || conferencia542.some((l: any) => l.ok !== true)) throw new Error(`conferência da 542: ${JSON.stringify(conferencia542)}`);
    // 403 (R3 F3a): a opção pausada por canal no iFood — a 1ª linha da conferência (o gatilho) tem de vir `ok` (a parte
    // do aviso de catálogo depende da 316, que este banco pode não ter).
    const r403 = (await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_403, 'utf8'))))) as unknown as any[];
    const conferencia403 = (Array.isArray(r403) ? r403[r403.length - 1] : r403).rows;
    if (conferencia403[0]?.ok !== true) throw new Error(`conferência da 403: ${JSON.stringify(conferencia403)}`);
    // 406 (R3 F4b): a guarda do "ligar" no gatilho do produto. Aplicada aqui também porque o banco do CI é dividido entre
    // as specs: sem ela, a 400 desta spec trocaria a função no meio do teste da conferência (ERR-273).
    await repetirNaCorridaDeCatalogo(() =>
      pool.query(comTravaDaEmpresa(readFileSync(join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '406_ligar_produto_ao_app.sql'), 'utf8'))),
    );
    // 416 (o clique Regem → Orzuni): o pedido em curso e as colunas novas da ligação — a conferência tem de vir toda `ok`.
    const r416 = (await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_416, 'utf8'))))) as unknown as any[];
    const conferencia416 = (Array.isArray(r416) ? r416[r416.length - 1] : r416).rows;
    if (conferencia416.length !== 2 || conferencia416.some((l: any) => l.ok !== true)) throw new Error(`conferência da 416: ${JSON.stringify(conferencia416)}`);
    // `edge_status` é só da nuvem; outras specs a criam com o mínimo — aqui ela ganha as colunas que a liberação lê.
    await pool
      .query(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid,
                unidade_id uuid, recebido_em timestamptz not null default now())`)
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    await pool.query(`alter table edge_status add column if not exists equipamento_id uuid, add column if not exists versao text`);
  });

  afterAll(async () => {
    for (const [k, v] of Object.entries(envAntes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (empresas.length) {
      await pool.query(`delete from edge_status where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      for (const t of ['orzuni_clique_pedido', 'orzuni_envio', 'orzuni_ligacao', 'produto_pausa_estoque', 'opcao', 'produto', 'categoria_produto',
        'entitlement', 'equipamento', 'colaborador', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  beforeEach(() => {
    chamadas = [];
    auditados.length = 0;
    responder = (c) => ({
      result: { content: [{ type: 'text', text: JSON.stringify({ situacao: 'aplicado', antes: 30, depois: c.args?.valor ?? null }) }] },
    });
  });

  // ── a loja de teste ───────────────────────────────────────────────────────────────────────────────────────────
  const segredo = () => `dms_lg_orzuni_${randomBytes(18).toString('base64url')}`;
  async function loja(o: { lojas?: number; direito?: boolean; ligadas?: number } = {}) {
    const t = (await q(`insert into empresa (nome) values ('teste orzuni envio') returning id`))[0].id as string;
    empresas.push(t);
    const lojas: string[] = [];
    for (let i = 0; i < (o.lojas ?? 2); i++)
      lojas.push((await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, `Loja ${i + 1}`]))[0].id);
    if (o.direito !== false)
      await q(`insert into entitlement (id, tenant_id, modulo, ativo) values (md5('entitlement' || $1 || 'ifood_pelo_orzuni')::uuid, $2, 'ifood_pelo_orzuni', true)`, [t, t]);
    const segredos: Record<string, string> = {};
    for (const u of lojas.slice(0, o.ligadas ?? lojas.length)) {
      segredos[u] = segredo();
      await q(`insert into orzuni_ligacao (tenant_id, unidade_id, segredo_cifrado, prefixo) values ($1, $2, $3, 'dms_lg_orzuni_teste')`, [
        t,
        u,
        cifrar(segredos[u]),
      ]);
    }
    const cat = (await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Lanches') returning id`, [t]))[0].id as string;
    return { t, lojas, segredos, cat };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const produto = async (l: Loja, extra: Record<string, any> = {}) => {
    const cols = { tenant_id: l.t, nome: 'X-Burguer', codigo: '12', categoria_id: l.cat, preco_venda: 32.9, no_ifood: true, ...extra };
    const k = Object.keys(cols);
    return (await q(`insert into produto (${k.join(',')}) values (${k.map((_, i) => `$${i + 1}`).join(',')}) returning id`, Object.values(cols)))[0]
      .id as string;
  };
  const fila = (t: string) =>
    q(`select unidade_id, tipo, ref_id, versao, situacao, resultado, resposta, tentativas, proxima_em > now() as adiado
         from orzuni_envio where tenant_id = $1 order by tipo, unidade_id`, [t]);
  const despachar = (l: Loja) => envio.processar({ tenantIds: [l.t] });

  it('sem ligação na loja, ou sem o direito na empresa: mudar o preço não enfileira nada', async () => {
    const semLigacao = await loja({ ligadas: 0 });
    const p1 = await produto(semLigacao);
    await q(`update produto set preco_ifood = 34.9 where id = $1`, [p1]);
    expect(await fila(semLigacao.t)).toHaveLength(0);
    const semDireito = await loja({ direito: false });
    const p2 = await produto(semDireito);
    await q(`update produto set preco_ifood = 34.9 where id = $1`, [p2]);
    expect(await fila(semDireito.t)).toHaveLength(0);
  });

  it('preço: uma linha por loja ligada; edições seguidas viram UM envio com o valor novo, em reais, pela ligação da loja', async () => {
    const l = await loja();
    const p = await produto(l);
    await q(`update produto set preco_ifood = 34.9 where id = $1`, [p]);
    await q(`update produto set preco_ifood = 36.5 where id = $1`, [p]);
    const antes = await fila(l.t);
    expect(antes.map((x: any) => [x.tipo, x.versao, x.situacao])).toEqual([
      ['preco_item', 2, 'pendente'],
      ['preco_item', 2, 'pendente'],
    ]);
    const r = await despachar(l);
    expect(r).toEqual({ enviados: 2, dispensados: 0, adiados: 0, desistidos: 0 });
    expect(chamadas.map((c) => [c.ferramenta, c.args.codigo_pdv, c.args.valor])).toEqual([
      ['preco_definir', '12', 36.5],
      ['preco_definir', '12', 36.5],
    ]);
    // Cada loja pela SUA ligação; chaves diferentes (uma linha por loja).
    expect(new Set(chamadas.map((c) => c.ligacao))).toEqual(new Set(Object.values(l.segredos)));
    expect(new Set(chamadas.map((c) => c.args.chaveIdempotencia)).size).toBe(2);
    const depois = await fila(l.t);
    expect(depois.map((x: any) => [x.situacao, x.resultado, x.resposta?.depois])).toEqual([
      ['feito', 'aplicado', 36.5],
      ['feito', 'aplicado', 36.5],
    ]);
    expect(auditados.filter((a) => a.acao === 'enviou_ao_ifood_pelo_orzuni')).toHaveLength(2);
    // Mesma volta de novo: nada pendente, nada sai.
    expect(await despachar(l)).toEqual({ enviados: 0, dispensados: 0, adiados: 0, desistidos: 0 });
  });

  it('produto de UMA loja só vai ao iFood dela; marcado fora do iFood, sem código ou excluído não enfileira', async () => {
    const l = await loja();
    const daLoja = await produto(l, { unidade_id: l.lojas[0] });
    await q(`update produto set preco_ifood = 20 where id = $1`, [daLoja]);
    expect((await fila(l.t)).map((x: any) => x.unidade_id)).toEqual([l.lojas[0]]);
    const fora = await produto(l, { codigo: '13', no_ifood: false });
    const semCodigo = await produto(l, { codigo: null });
    await q(`update produto set preco_ifood = 21 where id = any($1::uuid[])`, [[fora, semCodigo]]);
    expect(await fila(l.t)).toHaveLength(1);
  });

  it('30 → 35 → 30: três envios com chaves diferentes (a porta não responde "repetido" à volta do preço)', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    const chaves: string[] = [];
    for (const v of [30, 35, 30]) {
      await q(`update produto set preco_ifood = $2 where id = $1`, [p, v]);
      await despachar(l);
      chaves.push(chamadas[chamadas.length - 1].args.chaveIdempotencia);
    }
    expect(chamadas.map((c) => c.args.valor)).toEqual([30, 35, 30]);
    expect(new Set(chaves).size).toBe(3);
  });

  it('"Onde vende" (mig 399): tirar do balcão e do cardápio NÃO pausa no iFood; a pausa do iFood é a dele; entrar no iFood manda a situação', async () => {
    const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    // Oculto nos DOIS canais do Regem (o "só no iFood", ou pausado só no Regem): nada vai ao iFood, nem enfileira.
    await produtos.atualizar(l.t, p, { disponivelBalcao: false, disponivelCardapio: false });
    expect(await despachar(l)).toEqual({ enviados: 0, dispensados: 0, adiados: 0, desistidos: 0 });
    // A pausa do iFood é o botão dele: pausa e reativa, mesmo com o produto fora do balcão e do cardápio.
    await produtos.atualizar(l.t, p, { canaisPausados: ['ifood'] });
    await despachar(l);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['item_pausar']);
    chamadas = [];
    await produtos.atualizar(l.t, p, { canaisPausados: [] });
    await despachar(l);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['item_reativar']);
    chamadas = [];
    // Entrar no cardápio do iFood já pausado: a pausa vai junto (antes ia só o preço, e o item ficava ativo lá).
    const entra = await produto(l, { codigo: '15', no_ifood: false, canais_pausados: JSON.stringify(['ifood']) });
    await q(`update produto set no_ifood = true where id = $1`, [entra]);
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.args.codigo_pdv])).toEqual([['item_pausar', '15']]);
    chamadas = [];
    // Criado já no iFood e já pausado: a pausa vai na criação. Criado sem pausa: nada de situação (o item nasce ativo).
    await produto(l, { codigo: '16', canais_pausados: JSON.stringify(['ifood']) });
    await produto(l, { codigo: '17' });
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.args.codigo_pdv])).toEqual([['item_pausar', '16']]);
    chamadas = [];
    // Sair do cardápio do iFood ("Está no iFood" desmarcado): o item de lá fica PAUSADO (o Regem não apaga item do
    // iFood) e o preço não vai mais. Voltar ao iFood manda o preço e a situação pela regra (reativa: nada o pausa).
    await produtos.atualizar(l.t, p, { noIfood: false, precoIfood: 40 } as any);
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.args.codigo_pdv])).toEqual([['item_pausar', '12']]);
    chamadas = [];
    await produtos.atualizar(l.t, p, { noIfood: true } as any);
    await despachar(l);
    expect(chamadas.map((c) => c.ferramenta).sort()).toEqual(['item_reativar', 'preco_definir']);
  });

  it('nome, descrição e código (mig 400, Orzuni 1.2.0): só o que mudou; a troca do código sai ANTES do resto; sem a permissão, não chama', async () => {
    const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;
    const l = await loja({ lojas: 1 });
    const p = await produto(l, { descricao: 'Pão, carne e queijo' });
    // Sem `catalogo.escrever` na chave da loja: o envio fica "não enviado", sem chamar a porta.
    await produtos.atualizar(l.t, p, { nome: 'X-Burguer duplo' });
    expect(await despachar(l)).toMatchObject({ enviados: 0, dispensados: 1 });
    expect(chamadas).toEqual([]);
    const [semPermissao] = await enviosDoAlvo(db, l.t, 'produto', p);
    expect(semPermissao).toMatchObject({ oQue: 'cadastro', situacao: 'nao_enviado', frase: 'A ligação desta loja com o iFood precisa ser refeita pelo suporte do Regem.' });
    await q(`update orzuni_ligacao set permissoes = '["catalogo.ler","catalogo.escrever","preco.escrever","status.escrever"]'::jsonb where tenant_id = $1`, [l.t]);

    // Só o nome mudou: vai SÓ o nome (a descrição de lá não é tocada).
    await produtos.atualizar(l.t, p, { nome: 'X-Burguer da casa' });
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.args.codigo_pdv, c.args.nome, c.args.descricao])).toEqual([['item_editar', '12', 'X-Burguer da casa', undefined]]);
    chamadas = [];
    // A descrição apagada no Regem: vai vazia (é o que a loja pediu); o nome não vai de novo.
    await produtos.atualizar(l.t, p, { descricao: null } as any);
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.args.nome, c.args.descricao])).toEqual([['item_editar', undefined, '']]);
    chamadas = [];

    // O código muda (12 → 20 → 21 antes de sair) junto com o preço: a troca vai primeiro, de 12 (o que o iFood tem) para
    // 21; o preço e a situação esperam na fila e saem depois, com o código novo.
    await produtos.atualizar(l.t, p, { codigo: '20' });
    await produtos.atualizar(l.t, p, { codigo: '21', precoIfood: 44 } as any);
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.args.codigo_pdv, c.args.codigo_pdv_novo])).toEqual([['item_codigo_pdv_definir', '12', '21']]);
    expect((await fila(l.t)).filter((f: any) => f.situacao === 'pendente').map((f: any) => f.tipo).sort()).toEqual(['preco_item', 'status_item']);
    chamadas = [];
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.args.codigo_pdv]).sort()).toEqual([['item_reativar', '21'], ['preco_definir', '21']]);
    chamadas = [];

    // Nome acima do limite do iFood (100): não vai, com o motivo para a tela.
    await produtos.atualizar(l.t, p, { nome: 'X'.repeat(101) });
    await despachar(l);
    expect(chamadas).toEqual([]);
    const cad = (await enviosDoAlvo(db, l.t, 'produto', p)).find((e) => e.oQue === 'cadastro');
    expect(cad).toMatchObject({ situacao: 'nao_enviado' });
    expect(cad?.frase).toMatch(/101 caracteres e o iFood aceita até 100/);

    // O código novo já é de outro item no iFood: a recusa fica, com a frase de que o produto passa a ligar a ele.
    responder = (c) =>
      c.ferramenta === 'item_codigo_pdv_definir'
        ? {
            result: {
              isError: true,
              content: [{ type: 'text', text: 'O código de PDV "30" já existe no cardápio do iFood desta loja.' }],
              structuredContent: { situacao: 'recusado', codigo: 'codigo_ja_existe', pode_repetir: false },
            },
          }
        : { result: { content: [{ type: 'text', text: JSON.stringify({ situacao: 'aplicado' }) }] } };
    await produtos.atualizar(l.t, p, { codigo: '30' });
    await despachar(l);
    const cod = (await enviosDoAlvo(db, l.t, 'produto', p)).find((e) => e.oQue === 'codigo');
    expect(cod).toMatchObject({ situacao: 'recusado' });
    expect(cod?.frase).toMatch(/já tem um item com o código novo/);
    // e o resto do produto não fica preso: sai na volta seguinte, com o código 30
    chamadas = [];
    await despachar(l);
    expect(chamadas.length).toBeGreaterThan(0);
    expect(chamadas.every((c) => c.args.codigo_pdv === '30')).toBe(true);
    expect(auditados.some((a) => a.detalhe?.ferramenta === 'item_codigo_pdv_definir' && a.detalhe?.codigoNovo === '30')).toBe(true);
  });

  it('status: "Ativo no iFood" pausa e reativa em todas; esgotado da LOJA só nela; esgotado de todas, em todas', async () => {
    const l = await loja();
    const p = await produto(l);
    await q(`update produto set canais_pausados = '["ifood"]'::jsonb where id = $1`, [p]);
    await despachar(l);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['item_pausar', 'item_pausar']);
    chamadas = [];
    await q(`update produto set canais_pausados = '[]'::jsonb where id = $1`, [p]);
    await despachar(l);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['item_reativar', 'item_reativar']);
    chamadas = [];
    await q(`insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado) values ($4, $1, $2, $3, true)`, [
      l.t,
      p,
      l.lojas[0],
      randomUUID(),
    ]);
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.ligacao])).toEqual([['item_pausar', l.segredos[l.lojas[0]]]]);
    chamadas = [];
    // Pausado em todas (o campo antigo): as duas; a loja 1 segue pausada pelo estoque dela.
    await q(`update produto set pausado_estoque = true where id = $1`, [p]);
    await despachar(l);
    expect(chamadas.map((c) => c.ferramenta).sort()).toEqual(['item_pausar', 'item_pausar']);
    chamadas = [];
    await q(`update produto set pausado_estoque = false where id = $1`, [p]);
    await despachar(l);
    const porLoja = Object.fromEntries(chamadas.map((c) => [c.ligacao, c.ferramenta]));
    expect(porLoja[l.segredos[l.lojas[0]]]).toBe('item_pausar'); // ainda esgotado nela
    expect(porLoja[l.segredos[l.lojas[1]]]).toBe('item_reativar');
  });

  it('opção: preço (zero vale: complemento grátis) e "Em falta" vão por código PDV a todas as lojas', async () => {
    const l = await loja();
    const o = (await q(`insert into opcao (tenant_id, nome, codigo_pdv) values ($1, 'Bacon', '501') returning id`, [l.t]))[0].id;
    await q(`update opcao set preco_ifood = 0 where id = $1`, [o]);
    await q(`update opcao set esgotado = true where id = $1`, [o]);
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.args.codigo_pdv, c.args.valor ?? null]).sort()).toEqual([
      ['complemento_pausar', '501', null],
      ['complemento_pausar', '501', null],
      ['complemento_preco_definir', '501', 0],
      ['complemento_preco_definir', '501', 0],
    ]);
    // Sem código PDV não enfileira.
    const semCodigo = (await q(`insert into opcao (tenant_id, nome) values ($1, 'Obs') returning id`, [l.t]))[0].id;
    await q(`update opcao set preco_ifood = 1, esgotado = true where id = $1`, [semCodigo]);
    expect((await fila(l.t)).filter((x: any) => x.ref_id === semCodigo)).toHaveLength(0);
  });

  it('opção pausada por canal (R3 F3a, mig 403): só o "ifood" pausa lá; o "regem" e o "99food" não mexem no iFood', async () => {
    const l = await loja({ lojas: 1 });
    const o = (await q(`insert into opcao (tenant_id, nome, codigo_pdv) values ($1, 'Cheddar', '502') returning id`, [l.t]))[0].id;
    // Só no Regem e só na 99: nada vai ao iFood.
    await q(`update opcao set canais_pausados = '["regem","99food"]'::jsonb where id = $1`, [o]);
    expect((await fila(l.t)).filter((x: any) => x.ref_id === o)).toHaveLength(0);
    // Só no iFood: a situação vai, e o despacho pausa lá.
    await q(`update opcao set canais_pausados = '["regem","99food","ifood"]'::jsonb where id = $1`, [o]);
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.args.codigo_pdv])).toEqual([['complemento_pausar', '502']]);
    // Tirar o "ifood" reativa lá; com o "Em falta" ligado, segue pausado (em falta é em todos os canais).
    chamadas = [];
    await q(`update opcao set canais_pausados = '["regem"]'::jsonb where id = $1`, [o]);
    await despachar(l);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['complemento_reativar']);
    chamadas = [];
    await q(`update opcao set esgotado = true, canais_pausados = '["ifood"]'::jsonb where id = $1`, [o]);
    await despachar(l);
    await q(`update opcao set canais_pausados = '[]'::jsonb where id = $1`, [o]);
    await despachar(l);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['complemento_pausar', 'complemento_pausar']);
  });

  it('recusa da porta: "não existe no iFood" fica guardado com o código; recusa que pode repetir volta à fila com a MESMA chave', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    // Como o Orzuni responde desde o O5 (#52): a frase pt-BR no texto, o envelope só no structuredContent.
    const FRASES: Record<string, string> = {
      pdv_inexistente: 'Código de PDV "12" não existe no cardápio do iFood desta loja.',
      ifood_indisponivel: 'O iFood não respondeu agora. Tente de novo em instantes.',
    };
    const recusa = (codigo: string, pode: boolean, situacao = 'recusado') => ({
      result: {
        isError: true,
        content: [{ type: 'text', text: FRASES[codigo] }],
        structuredContent: { situacao, codigo, pode_repetir: pode },
      },
    });
    responder = () => recusa('pdv_inexistente', false, 'nao_encontrado');
    await q(`update produto set preco_ifood = 40 where id = $1`, [p]);
    await despachar(l);
    let [f] = await fila(l.t);
    expect([f.situacao, f.resultado, f.resposta.codigo, f.resposta.frase]).toEqual([
      'feito',
      'nao_encontrado',
      'pdv_inexistente',
      FRASES.pdv_inexistente,
    ]);
    // O "último envio ao iFood" (R2b) mostra a frase do Orzuni ao lojista.
    const [tela] = await enviosDoAlvo(db, l.t, 'produto', p);
    expect([tela.oQue, tela.situacao, tela.frase]).toEqual(['preco', 'nao_encontrado', FRASES.pdv_inexistente]);

    responder = () => recusa('ifood_indisponivel', true);
    await q(`update produto set preco_ifood = 41 where id = $1`, [p]);
    await despachar(l);
    [f] = await fila(l.t);
    expect([f.situacao, f.adiado]).toEqual(['pendente', true]);
    const primeira = chamadas[chamadas.length - 1].args.chaveIdempotencia;
    await q(`update orzuni_envio set proxima_em = now() where tenant_id = $1`, [l.t]);
    responder = (c) => ({ result: { content: [{ type: 'text', text: JSON.stringify({ situacao: 'aplicado', depois: c.args.valor }) }] } });
    await despachar(l);
    expect(chamadas[chamadas.length - 1].args.chaveIdempotencia).toBe(primeira);
    [f] = await fila(l.t);
    expect([f.situacao, f.resultado]).toEqual(['feito', 'aplicado']);
  });

  it('INT-R1-18: a porta responde SEM a situação (vazio, ou uma que o contrato não tem) — nada de "aplicado": volta à fila com a MESMA chave', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    for (const resposta of [{ result: {} }, { result: { content: [{ type: 'text', text: JSON.stringify({ situacao: 'talvez' }) }] } }]) {
      responder = () => resposta;
      await q(`update orzuni_envio set situacao = 'feito', resultado = null where tenant_id = $1`, [l.t]);
      await q(`update produto set preco_ifood = coalesce(preco_ifood, 40) + 1 where id = $1`, [p]);
      await despachar(l);
      let [f] = await fila(l.t);
      // Antes: 'feito' + 'aplicado' — a tela mostrava aplicado e não tentava de novo.
      expect([f.situacao, f.adiado]).toEqual(['pendente', true]);
      expect(f.resultado).not.toBe('aplicado');
      const primeira = chamadas[chamadas.length - 1].args.chaveIdempotencia;
      // A tela segue "na fila", nunca "aplicado".
      const [tela] = await enviosDoAlvo(db, l.t, 'produto', p);
      expect(tela.situacao).toBe('na_fila');
      // A nova tentativa leva a mesma chave; a porta confirma → feito.
      await q(`update orzuni_envio set proxima_em = now() where tenant_id = $1`, [l.t]);
      responder = (c) => ({ result: { content: [{ type: 'text', text: JSON.stringify({ situacao: 'aplicado', depois: c.args.valor }) }] } });
      await despachar(l);
      expect(chamadas[chamadas.length - 1].args.chaveIdempotencia).toBe(primeira);
      [f] = await fila(l.t);
      expect([f.situacao, f.resultado]).toEqual(['feito', 'aplicado']);
    }
    // A regra pura: as situações do contrato valem como vieram.
    for (const s of ['aplicado', 'sem_mudanca', 'parcial']) expect(desfechoDoResultado({ situacao: s })).toMatchObject({ resultado: s, repetir: false });
    expect(desfechoDoResultado(null)).toMatchObject({ resultado: 'sem_confirmacao', repetir: true });
  });

  it('a loja desfez a ligação no Orzuni (401 ligacao-invalida): revoga aqui e dispensa, sem pedir outro token', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    responder = () => ({
      status: 401,
      corpo: { type: 'https://dev.dmstecnologias.com/erros/ligacao-invalida', title: 'Ligação inválida', status: 401 },
    });
    await q(`update produto set preco_ifood = 40 where id = $1`, [p]);
    expect(await despachar(l)).toMatchObject({ dispensados: 1 });
    expect(chamadas).toHaveLength(1);
    const [lig] = await q(`select revogada_em is not null as revogada, revogada_por, revogada_motivo from orzuni_ligacao where tenant_id = $1`, [l.t]);
    expect(lig).toEqual({ revogada: true, revogada_por: 'orzuni', revogada_motivo: 'ligacao-invalida' });
    const [f] = await fila(l.t);
    expect([f.situacao, f.resultado]).toEqual(['feito', 'dispensado']);
  });

  it('régua na hora de mandar (V75): loja excluída ou direito desligado depois → dispensado sem chamar a porta', async () => {
    const l = await loja();
    const p = await produto(l);
    await q(`update produto set preco_ifood = 40 where id = $1`, [p]);
    await q(`update unidade set deleted_at = now() where id = $1`, [l.lojas[0]]);
    await q(`update entitlement set ativo = false where tenant_id = $1`, [l.t]);
    expect(await despachar(l)).toEqual({ enviados: 0, dispensados: 2, adiados: 0, desistidos: 0 });
    expect(chamadas).toHaveLength(0);
    const motivos = (await fila(l.t)).map((x: any) => x.resposta.motivo).sort();
    expect(motivos).toEqual(['loja excluída ou de outra empresa', 'o iFood pelo Orzuni está desligado nesta empresa']);
  });

  it('item com preço zero e preço apagado antes de sair: dispensa com o motivo, sem chamar a porta', async () => {
    const l = await loja({ lojas: 1 });
    const zero = await produto(l);
    await q(`update produto set preco_ifood = 0 where id = $1`, [zero]);
    const apagado = await produto(l, { codigo: '14' });
    await q(`update produto set preco_ifood = 9 where id = $1`, [apagado]);
    await q(`update produto set preco_ifood = null where id = $1`, [apagado]);
    await despachar(l);
    expect(chamadas).toHaveLength(0);
    const motivos = (await fila(l.t)).map((x: any) => x.resposta.motivo).sort();
    expect(motivos).toEqual(['o iFood não aceita item com preço zero', 'sem preço no iFood (em branco: o Regem não mexe no preço de lá)']);
  });

  it('a mudança que chega DURANTE o envio volta à fila e sai com o valor novo', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    await q(`update produto set preco_ifood = 50 where id = $1`, [p]);
    let uma = true;
    responder = (c) => ({
      antes: async () => {
        if (uma) {
          uma = false;
          await q(`update produto set preco_ifood = 55 where id = $1`, [p]);
        }
      },
      result: { content: [{ type: 'text', text: JSON.stringify({ situacao: 'aplicado', depois: c.args.valor }) }] },
    });
    await despachar(l);
    let [f] = await fila(l.t);
    expect([f.situacao, f.versao]).toEqual(['pendente', 2]);
    await despachar(l);
    [f] = await fila(l.t);
    expect(f.situacao).toBe('feito');
    expect(chamadas.map((c) => c.args.valor)).toEqual([50, 55]);
  });

  it('INT-R4-06: o nome muda, a porta responde 503, a descrição muda durante a nova tentativa — o iFood fica com os DOIS (e o código, com o que ele tem)', async () => {
    const l = await loja({ lojas: 1 });
    await q(`update orzuni_ligacao set permissoes = '["catalogo.ler","catalogo.escrever","preco.escrever","status.escrever"]'::jsonb where tenant_id = $1`, [l.t]);
    const p = await produto(l, { descricao: 'Pão, carne e queijo' });
    await q(`delete from orzuni_envio where tenant_id = $1`, [l.t]); // já publicado
    // O iFood (o parceiro simulado) COM ESTADO: o `item_editar` troca só os campos que vêm; a troca do código exige o de lá.
    const ifood = { codigo: '12', nome: 'X-Burguer', descricao: 'Pão, carne e queijo' };
    const ok = (o: Record<string, unknown> = {}) => ({ result: { content: [{ type: 'text', text: JSON.stringify({ situacao: 'aplicado', ...o }) }] } });
    const fora = { status: 503, corpo: { type: 'https://dev.dmstecnologias.com/erros/integracao-parada', status: 503 } };
    // Cada requisição recusada (503) tira um item: `null` = só recusa; uma função = a mudança feita DURANTE ela.
    let recusar: Array<(() => Promise<void>) | null> = [];
    responder = (c) => {
      if (recusar.length) {
        const mudar = recusar.shift();
        return { ...fora, antes: mudar ?? undefined };
      }
      if (c.ferramenta === 'item_editar') {
        if (c.args.nome !== undefined) ifood.nome = c.args.nome;
        if (c.args.descricao !== undefined) ifood.descricao = c.args.descricao;
        return ok();
      }
      if (c.ferramenta === 'item_codigo_pdv_definir') {
        if (c.args.codigo_pdv !== ifood.codigo)
          return {
            result: {
              isError: true,
              content: [{ type: 'text', text: `O código de PDV "${c.args.codigo_pdv}" não existe no iFood desta loja.` }],
              structuredContent: { situacao: 'nao_encontrado', codigo: 'pdv_inexistente', pode_repetir: false },
            },
          };
        ifood.codigo = c.args.codigo_pdv_novo;
        return ok();
      }
      return ok();
    };
    const drenar = async () => {
      for (let i = 0; i < 8; i++) {
        await q(`update orzuni_envio set proxima_em = now() where tenant_id = $1 and situacao = 'pendente'`, [l.t]);
        const r = await despachar(l);
        if (!r.enviados && !r.adiados && !r.dispensados) return;
      }
    };

    // O nome muda; a porta recusa (503) o envio e a repetição com a MESMA chave — e, DURANTE a repetição, a descrição muda.
    await q(`update produto set nome = 'X-Burguer da casa' where id = $1`, [p]);
    recusar = [null, () => q(`update produto set descricao = 'Pão, carne, queijo e bacon' where id = $1`, [p]).then(() => undefined)];
    await despachar(l);
    expect(recusar).toEqual([]);
    // A porta volta a responder.
    await drenar();
    const editar = chamadas.filter((c) => c.ferramenta === 'item_editar');
    // As requisições: o nome, o nome com a MESMA chave e — antes — "somente a descrição" (a versão 2 marcada aplicada).
    expect(editar.slice(0, 2).map((c) => [c.args.nome, c.args.descricao])).toEqual([
      ['X-Burguer da casa', undefined],
      ['X-Burguer da casa', undefined],
    ]);
    expect(editar[0].args.chaveIdempotencia).toBe(editar[1].args.chaveIdempotencia);
    expect(editar.slice(2).map((c) => [c.args.nome, c.args.descricao])).toEqual([['X-Burguer da casa', 'Pão, carne, queijo e bacon']]);
    // Os DOIS valores finais no destino e a linha aplicada.
    expect([ifood.nome, ifood.descricao]).toEqual(['X-Burguer da casa', 'Pão, carne, queijo e bacon']);
    expect((await fila(l.t)).filter((f: any) => f.tipo === 'cadastro_item').map((f: any) => [f.situacao, f.resultado, f.versao])).toEqual([['feito', 'aplicado', 2]]);
    // Controle: a confirmação limpa os campos — a próxima mudança (só a descrição) leva só ela.
    chamadas = [];
    await q(`update produto set descricao = 'Pão e carne' where id = $1`, [p]);
    await drenar();
    expect(chamadas.filter((c) => c.ferramenta === 'item_editar').map((c) => [c.args.nome, c.args.descricao])).toEqual([[undefined, 'Pão e carne']]);

    // A MESMA regra na troca do código: 12 → 20 recusada (503); durante a nova tentativa, 20 → 21. O iFood ainda tem 12:
    // vai 12 → 21 (antes: 20 → 21, que o iFood não tem — "não encontrado" e o item ficava com o 12).
    chamadas = [];
    await q(`update produto set codigo = '20' where id = $1`, [p]);
    recusar = [null, () => q(`update produto set codigo = '21' where id = $1`, [p]).then(() => undefined)];
    await despachar(l);
    expect(recusar).toEqual([]);
    await drenar();
    expect(chamadas.filter((c) => c.ferramenta === 'item_codigo_pdv_definir').map((c) => [c.args.codigo_pdv, c.args.codigo_pdv_novo])).toEqual([
      ['12', '20'],
      ['12', '20'],
      ['12', '21'],
    ]);
    expect(ifood.codigo).toBe('21');
    expect((await fila(l.t)).filter((f: any) => f.tipo === 'codigo_item').map((f: any) => [f.situacao, f.resultado])).toEqual([['feito', 'aplicado']]);
  });

  it('INT-R4-06 (mig 542): o processo MORRE no meio do envio do nome e a descrição muda nesse instante — a reentrega leva os dois', async () => {
    const l = await loja({ lojas: 1 });
    await q(`update orzuni_ligacao set permissoes = '["catalogo.ler","catalogo.escrever","preco.escrever","status.escrever"]'::jsonb where tenant_id = $1`, [l.t]);
    const p = await produto(l, { descricao: 'Pão, carne e queijo' });
    await q(`delete from orzuni_envio where tenant_id = $1`, [l.t]); // já publicado
    const ifood = { nome: 'X-Burguer', descricao: 'Pão, carne e queijo' };
    responder = (c) => {
      if (c.ferramenta === 'item_editar') {
        if (c.args.nome !== undefined) ifood.nome = c.args.nome;
        if (c.args.descricao !== undefined) ifood.descricao = c.args.descricao;
      }
      return { result: { content: [{ type: 'text', text: JSON.stringify({ situacao: 'aplicado' }) }] } };
    };
    await q(`update produto set nome = 'X-Burguer da casa' where id = $1`, [p]);
    // Um processo reserva a linha do nome (a reserva de verdade do despacho) e MORRE antes de concluir: ela fica "enviando".
    const reservadas = await (envio as any).reservar([l.t], 50);
    expect(reservadas.map((e: any) => [e.tipo, e.dados])).toEqual([['cadastro_item', { nome: true }]]);
    // Nesse instante a descrição muda (o gatilho da 400 trocava os campos da linha em envio pelos da mudança nova).
    await q(`update produto set descricao = 'Pão, carne, queijo e bacon' where id = $1`, [p]);
    expect((await q(`select situacao, dados from orzuni_envio where tenant_id = $1`, [l.t]))[0]).toEqual({
      situacao: 'enviando',
      dados: { nome: true, descricao: true },
    });
    // A reserva do processo morto vence; a linha é entregue de novo.
    await q(`update orzuni_envio set reservado_ate = now() - interval '1 second' where tenant_id = $1`, [l.t]);
    await despachar(l);
    // Antes (a 400 sem a 542): a reentrega levava só a descrição — o iFood ficava com o nome antigo e a linha "aplicado".
    expect(chamadas.filter((c) => c.ferramenta === 'item_editar').map((c) => [c.args.nome, c.args.descricao])).toEqual([
      ['X-Burguer da casa', 'Pão, carne, queijo e bacon'],
    ]);
    expect([ifood.nome, ifood.descricao]).toEqual(['X-Burguer da casa', 'Pão, carne, queijo e bacon']);
    expect((await fila(l.t)).map((f: any) => [f.tipo, f.situacao, f.resultado])).toEqual([['cadastro_item', 'feito', 'aplicado']]);
    // A linha TERMINADA recomeça do que mudou agora (só a descrição nova vai).
    chamadas = [];
    await q(`update produto set descricao = 'Pão e carne' where id = $1`, [p]);
    await despachar(l);
    expect(chamadas.map((c) => [c.ferramenta, c.args.nome, c.args.descricao])).toEqual([['item_editar', undefined, 'Pão e carne']]);
  });

  it('sem ORZUNI_LIGADO a fila espera (nada sai, nada se perde)', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    await q(`update produto set preco_ifood = 40 where id = $1`, [p]);
    process.env.ORZUNI_LIGADO = 'false';
    try {
      expect(await despachar(l)).toEqual({ enviados: 0, dispensados: 0, adiados: 0, desistidos: 0 });
    } finally {
      process.env.ORZUNI_LIGADO = 'true';
    }
    expect((await fila(l.t))[0].situacao).toBe('pendente');
    await despachar(l);
    expect((await fila(l.t))[0].situacao).toBe('feito');
  });

  it('porta fora para DUAS empresas: a volta para e devolve o resto à fila sem gastar tentativa', async () => {
    const a = await loja({ lojas: 1 });
    const b = await loja({ lojas: 1 });
    const c = await loja({ lojas: 1 });
    for (const l of [a, b, c]) await q(`update produto set preco_ifood = 40 where id = $1`, [await produto(l)]);
    responder = () => ({ status: 503, corpo: { type: 'https://dev.dmstecnologias.com/erros/integracao-parada', status: 503 } });
    const r = await envio.processar({ tenantIds: [a.t, b.t, c.t] });
    expect(r).toEqual({ enviados: 0, dispensados: 0, adiados: 3, desistidos: 0 });
    const todas = await q(`select tenant_id, situacao, tentativas from orzuni_envio where tenant_id = any($1::uuid[])`, [[a.t, b.t, c.t]]);
    expect(todas.every((x: any) => x.situacao === 'pendente')).toBe(true);
    expect(todas.map((x: any) => x.tentativas).sort()).toEqual([0, 1, 1]); // a terceira não chegou a sair
  });

  // ── o "último envio ao iFood" na tela do produto e da opção (R2b) ─────────────────────────────────────────────

  it('último envio (regra da tela): cada situação da fila vira a frase do lojista, sem detalhe técnico', () => {
    const base = { unidade_id: '22222222-2222-4222-8222-222222222222', loja: 'Loja 1', tipo: 'preco_item', quando: '2026-11-06T10:00:00Z' };
    expect(envioParaTela({ ...base, situacao: 'pendente', tentativas: 0, resposta: null })).toMatchObject({ situacao: 'na_fila', frase: null });
    expect(envioParaTela({ ...base, situacao: 'pendente', tentativas: 2, resposta: null }).frase).toMatch(/tenta de novo sozinho/);
    expect(envioParaTela({ ...base, situacao: 'desistiu', resultado: 'erro', tentativas: 9, resposta: null }).frase).toMatch(/24 horas/);
    expect(
      envioParaTela({ ...base, situacao: 'feito', resultado: 'dispensado', resposta: { motivo: 'a loja não tem ligação viva com o Orzuni' } }).frase,
    ).toBe('A ligação desta loja com o iFood precisa ser refeita pelo suporte do Regem.');
    expect(
      envioParaTela({ ...base, situacao: 'feito', resultado: 'dispensado', resposta: { motivo: 'o iFood não aceita item com preço zero' } }),
    ).toMatchObject({ situacao: 'nao_enviado', frase: 'o iFood não aceita item com preço zero' });
    expect(
      envioParaTela({ ...base, tipo: 'status_item', situacao: 'feito', resultado: 'aplicado', resposta: { situacao: 'aplicado', antes: 30, depois: 36.5 } }),
    ).toMatchObject({ oQue: 'pausa', situacao: 'aplicado', antes: 30, depois: 36.5, frase: null, loja: 'Loja 1' });
  });

  it('último envio (nuvem): por loja e tipo, com antes → depois; direito desligado = lista vazia; id inválido recusado', async () => {
    const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;
    const l = await loja();
    const p = await produto(l);
    responder = () => ({
      result: { content: [{ type: 'text', text: 'Preço alterado de R$ 30,00 para R$ 36,50.' }], structuredContent: { situacao: 'aplicado', antes: 30, depois: 36.5 } },
    });
    await q(`update produto set preco_ifood = 36.5 where id = $1`, [p]);
    await despachar(l);
    const r = await produtos.ifoodEnvios(l.t, 'produto', p);
    expect(r.semConexao).toBe(false);
    expect(r.envios.map((x) => [x.loja, x.oQue, x.situacao, x.antes, x.depois])).toEqual([
      ['Loja 1', 'preco', 'aplicado', 30, 36.5],
      ['Loja 2', 'preco', 'aplicado', 30, 36.5],
    ]);
    // De outra empresa, nada (o filtro é pela empresa de quem pede).
    const outra = await loja({ ligadas: 0 });
    expect((await produtos.ifoodEnvios(outra.t, 'produto', p)).envios).toEqual([]);
    await q(`update entitlement set ativo = false where tenant_id = $1`, [l.t]);
    expect(await produtos.ifoodEnvios(l.t, 'produto', p)).toEqual({ envios: [], semConexao: false });
    await expect(produtos.ifoodEnvios(l.t, 'produto', 'nao-e-uuid')).rejects.toThrow(/Item inválido/);
  });

  it('último envio (servidor da loja): pede à nuvem com o token de sync; sem conexão, outra empresa ou erro → "sem conexão", nunca "nenhum envio" (V37)', async () => {
    const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    const antes = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
    const pedidos: { url: string; token: string | null }[] = [];
    let resposta: () => Response = () => json(200, { tenantId: l.t, envios: [{ loja: 'Loja 1', oQue: 'preco', situacao: 'aplicado' }] });
    produtos.buscarNaNuvem = (async (url: any, init: any) => {
      pedidos.push({ url: String(url), token: new Headers(init?.headers ?? {}).get('x-sync-token') });
      return resposta();
    }) as typeof fetch;
    try {
      process.env.EDGE_MODE = 'true';
      delete process.env.CLOUD_API;
      expect(await produtos.ifoodEnvios(l.t, 'opcao', p)).toEqual({ envios: [], semConexao: true }); // sem CLOUD_API
      expect(pedidos).toHaveLength(0);
      process.env.CLOUD_API = 'https://nuvem.exemplo.test/api/v1/';
      process.env.SYNC_TOKEN = 'token-de-sync-de-teste';
      const ok = await produtos.ifoodEnvios(l.t, 'opcao', p);
      expect(ok).toEqual({ envios: [{ loja: 'Loja 1', oQue: 'preco', situacao: 'aplicado' }], semConexao: false });
      expect(pedidos[0]).toEqual({ url: `https://nuvem.exemplo.test/api/v1/orzuni/loja/envios?alvo=opcao&ref=${p}`, token: 'token-de-sync-de-teste' });
      resposta = () => json(200, { tenantId: randomUUID(), envios: [{ loja: 'De outra' }] });
      expect(await produtos.ifoodEnvios(l.t, 'opcao', p)).toEqual({ envios: [], semConexao: true });
      resposta = () => json(500, { erro: 'x' });
      expect(await produtos.ifoodEnvios(l.t, 'opcao', p)).toEqual({ envios: [], semConexao: true });
      resposta = () => {
        throw new TypeError('fetch failed');
      };
      expect(await produtos.ifoodEnvios(l.t, 'opcao', p)).toEqual({ envios: [], semConexao: true });
    } finally {
      for (const [k, v] of Object.entries(antes)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('rota da nuvem para o servidor da loja: responde pela empresa do TOKEN, só o item pedido; alvo inválido recusado', async () => {
    const rota = new OrzuniLojaController(db);
    const l = await loja({ lojas: 1 });
    const o = (await q(`insert into opcao (tenant_id, nome, codigo_pdv) values ($1, 'Bacon', '501') returning id`, [l.t]))[0].id;
    await q(`update opcao set esgotado = true where id = $1`, [o]);
    await despachar(l);
    const r = await rota.envios({ tenantId: l.t } as any, 'opcao', o);
    expect(r.tenantId).toBe(l.t);
    expect(r.envios.map((x) => [x.oQue, x.situacao])).toEqual([['pausa', 'aplicado']]);
    const outra = await loja({ ligadas: 0 });
    expect((await rota.envios({ tenantId: outra.t } as any, 'opcao', o)).envios).toEqual([]);
    await expect(rota.envios({ tenantId: l.t } as any, 'qualquer', o)).rejects.toThrow(/alvo e ref/);
  });

  // ── o console da distribuição ─────────────────────────────────────────────────────────────────────────────────

  it('console: registra a ligação trocando a chave (guardada CIFRADA), troca de novo revoga a anterior; chave fora do formato nem sai', async () => {
    const l = await loja({ ligadas: 0 });
    const chave = `orz_live_${randomBytes(16).toString('hex')}`;
    const entregue = segredo();
    let recebido: any = null;
    troca = (corpo) => {
      recebido = corpo;
      return { status: 200, corpo: { ligacao: entregue, prefixo: entregue.slice(0, 19), conta_id: 'c1', loja: 'merchant-1', permissoes: ['preco.escrever'] } };
    };
    const quem = { nome: 'Pessoa da distribuição', perfil: 'diretoria' };
    const r = await console_.registrar({ tenantId: l.t, unidadeId: l.lojas[0], chave }, quem);
    expect(recebido).toEqual({ chave_orzuni: chave });
    expect(JSON.stringify(r)).not.toContain(entregue);
    const [g] = await q(`select segredo_cifrado, loja_ifood, criada_por from orzuni_ligacao where id = $1`, [r.id]);
    expect(g.segredo_cifrado).toMatch(/^v1:/);
    expect(g.segredo_cifrado).not.toContain(entregue);
    expect([g.loja_ifood, g.criada_por]).toEqual(['merchant-1', 'Pessoa da distribuição']);
    const r2 = await console_.registrar({ tenantId: l.t, unidadeId: l.lojas[0], chave }, quem);
    expect(r2.trocouAnterior).toBe(true);
    const vivas = await q(`select id from orzuni_ligacao where unidade_id = $1 and revogada_em is null`, [l.lojas[0]]);
    expect(vivas.map((x: any) => x.id)).toEqual([r2.id]);

    const n = trocasFeitas;
    await expect(console_.registrar({ tenantId: l.t, unidadeId: l.lojas[1], chave: 'orz_live_curta' }, quem)).rejects.toThrow(/orz_live_/);
    expect(trocasFeitas).toBe(n);
    troca = () => ({ status: 401, corpo: { type: 'https://dev.dmstecnologias.com/erros/ligacao-invalida', status: 401 } });
    await expect(console_.registrar({ tenantId: l.t, unidadeId: l.lojas[1], chave }, quem)).rejects.toThrow(/recusou a chave/);
    expect(await q(`select 1 from orzuni_ligacao where unidade_id = $1`, [l.lojas[1]])).toHaveLength(0);
    // Loja de OUTRA empresa: recusa antes de chamar o Orzuni.
    const outra = await loja({ ligadas: 0 });
    await expect(console_.registrar({ tenantId: l.t, unidadeId: outra.lojas[0], chave }, quem)).rejects.toThrow(/Loja não encontrada/);
  });

  it('console: ligar o direito exige TODOS os servidores de loja na 1.30.13; desligar sempre pode; o painel mostra', async () => {
    const l = await loja({ direito: false });
    const eq = (
      await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor da loja', $3) returning id`, [
        l.t,
        l.lojas[0],
        `teste-${randomBytes(12).toString('hex')}`,
      ])
    )[0].id;
    await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, versao) values ($1, $2, $3, '1.30.12')`, [eq, l.t, l.lojas[0]]);
    // A credencial do totem (GoGeM) é um `servidor_local` marcado que NUNCA informa versão: não é servidor de loja e
    // não trava a liberação (V33, ERR-1234 — travava a Mister Burguer com "sem versão informada").
    await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, integrador) values ($1, $2, 'servidor_local', 'Credencial do totem', $3, 'gogem')`, [
      l.t,
      l.lojas[0],
      `teste-${randomBytes(12).toString('hex')}`,
    ]);
    const quem = { nome: 'Pessoa da distribuição', perfil: 'diretoria' };
    await expect(console_.liberacao({ tenantId: l.t, ligar: true }, quem)).rejects.toThrow(/1\.30\.12.*1\.30\.13/);
    await expect(console_.liberacao({ tenantId: l.t, ligar: 'sim' }, quem)).rejects.toThrow(/ligar/);
    await q(`update edge_status set versao = '1.30.13' where equipamento_id = $1`, [eq]);
    expect(await console_.liberacao({ tenantId: l.t, ligar: true }, quem)).toEqual({ tenantId: l.t, liberado: true });
    const painel: any = await console_.painel(l.t);
    expect(painel.liberado).toBe(true);
    expect(painel.servidores.map((s: any) => [s.nome, s.versao, s.pronto])).toEqual([['Servidor da loja', '1.30.13', true]]);
    expect(painel.lojas.filter((x: any) => x.ligacao).length).toBe(2);
    expect(JSON.stringify(painel)).not.toMatch(/dms_lg_orzuni_[A-Za-z0-9_-]{16,}|v1:/);
    expect(await console_.liberacao({ tenantId: l.t, ligar: false }, quem)).toEqual({ tenantId: l.t, liberado: false });
  });

  // ── "Mandar esta foto ao iFood" (R3 F6b) ──────────────────────────────────────────────────────────────────────
  // Aqui (e não numa spec própria) para usar as MESMAS migrations já aplicadas acima: outra spec aplicando a 370…406 em
  // paralelo no banco dividido do CI disputa trava com as demais (o `robo-pedido-pg` estourou o tempo de trava). As
  // regras sem banco ficam em `orzuni-foto.spec.ts`.
  describe('"Mandar esta foto ao iFood" (R3 F6b)', () => {
    const foto = new OrzuniFotoService(db);
    foto.buscar = buscar;
    const fotos = new Map<string, Buffer>();
    foto.baixar = async (url: string) =>
      fotos.has(url) ? new Response(new Uint8Array(fotos.get(url) as Buffer), { status: 200 }) : new Response('', { status: 404 });
    const conferencia = new ConferenciaService(db, auditoria, undefined, undefined, foto);
    /** Um PNG só com o cabeçalho (o que a medida lê) e um pouco de corpo. */
    const png = (w: number, h: number, corpo = 64) => {
      const b = Buffer.alloc(33 + corpo);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
      b.writeUInt32BE(13, 8);
      b.write('IHDR', 12, 'latin1');
      b.writeUInt32BE(w, 16);
      b.writeUInt32BE(h, 20);
      return b;
    };
    const aplicado = (repetido = false) => () => ({ result: { structuredContent: { situacao: 'aplicado', repetido, foto: true }, content: [] } });
    const comPermissao = async (l: Loja, permissoes: string[]) =>
      q(`update orzuni_ligacao set permissoes = $2::jsonb where tenant_id = $1 and revogada_em is null`, [l.t, JSON.stringify(permissoes)]);
    const COM = ['catalogo.ler', 'catalogo.escrever', 'preco.escrever', 'status.escrever'];
    const fotosDe = () => chamadas.filter((c) => c.ferramenta === 'item_foto_definir');

    it('sem `catalogo.escrever` na ligação: recusa com a frase, sem chamar o Orzuni', async () => {
      const l = await loja({ lojas: 1 });
      await comPermissao(l, ['catalogo.ler', 'preco.escrever', 'status.escrever', 'loja.escrever']);
      fotos.set('https://fotos.exemplo.test/sem-perm.png', png(400, 400));
      const p = await produto(l, { imagem_ref: 'https://fotos.exemplo.test/sem-perm.png' });
      const r = await foto.mandar(l.t, l.lojas[0], p);
      expect(r).toMatchObject({ ok: false, status: 409, chamou: false });
      expect((r as any).motivo).toMatch(/não tem a permissão de editar o cardápio do iFood \(catalogo\.escrever\)/);
      expect(fotosDe()).toHaveLength(0);
    });

    it('com a permissão: `item_foto_definir` com o código, o data-URI e a chave pelo conteúdo; a ligação da loja vai junto', async () => {
      const l = await loja({ lojas: 1 });
      await comPermissao(l, COM);
      const bytes = png(800, 800, 2048);
      fotos.set('https://fotos.exemplo.test/x.png', bytes);
      const p = await produto(l, { nome: 'X-Foto', codigo: 'F-1', imagem_ref: 'https://fotos.exemplo.test/x.png' });
      responder = aplicado();
      const r = await foto.mandar(l.t, l.lojas[0], p);
      expect(r).toMatchObject({ ok: true, resultado: 'aplicado', repetido: false, frase: 'A foto de "X-Foto" foi para o iFood.' });
      expect(fotosDe()).toHaveLength(1);
      expect(fotosDe()[0].args).toEqual({ codigo_pdv: 'F-1', imagem: `data:image/png;base64,${bytes.toString('base64')}`, chaveIdempotencia: chaveDaFoto(p, bytes) });
      expect(fotosDe()[0].ligacao).toBe(l.segredos[l.lojas[0]]);
      // A porta disse "repetido" (o mesmo clique de novo): a frase diz que já tinha ido, com a MESMA chave.
      responder = aplicado(true);
      expect(await foto.mandar(l.t, l.lojas[0], p)).toMatchObject({ ok: true, repetido: true, frase: 'Esta foto já tinha ido ao iFood em "X-Foto".' });
      expect(fotosDe()[1].args.chaveIdempotencia).toBe(fotosDe()[0].args.chaveIdempotencia);
    });

    it('a foto que não serve não sai: não quadrada, pequena, grande, não JPG/PNG, ainda local, sem foto, fora do iFood, sumida', async () => {
      const l = await loja({ lojas: 1 });
      await comPermissao(l, COM);
      let n = 0;
      const caso = async (url: string | null, bytes: Buffer | null, extra: Record<string, any> = {}) => {
        if (url && bytes) fotos.set(url, bytes);
        const p = await produto(l, { imagem_ref: url, codigo: `F-${++n}`, ...extra });
        return foto.mandar(l.t, l.lojas[0], p);
      };
      expect(await caso('https://fotos.exemplo.test/ret.png', png(800, 600))).toMatchObject({ ok: false, status: 409, motivo: expect.stringMatching(/quadrada/) });
      expect(await caso('https://fotos.exemplo.test/peq.png', png(200, 200))).toMatchObject({ ok: false, motivo: expect.stringMatching(/300 px/) });
      expect(await caso('https://fotos.exemplo.test/gif.gif', Buffer.from('GIF89a-nao-serve'))).toMatchObject({ ok: false, motivo: expect.stringMatching(/não é JPG nem PNG/) });
      expect(await caso('https://fotos.exemplo.test/grande.png', Buffer.concat([png(800, 800), Buffer.alloc(LIMITE_FOTO_IFOOD)]))).toMatchObject({
        ok: false,
        motivo: expect.stringMatching(/até 8 MB/),
      });
      expect(await caso('/api/v1/publico/midia/x.png', null)).toMatchObject({ ok: false, motivo: expect.stringMatching(/só no servidor da loja/) });
      expect(await caso(null, null)).toMatchObject({ ok: false, motivo: expect.stringMatching(/não tem foto no Regem/) });
      expect(await caso('https://fotos.exemplo.test/fora.png', png(800, 800), { no_ifood: false })).toMatchObject({
        ok: false,
        motivo: expect.stringMatching(/não está no iFood com código PDV/),
      });
      expect(await caso('https://fotos.exemplo.test/sumiu.png', null)).toMatchObject({ ok: false, status: 503 });
      expect(fotosDe()).toHaveLength(0);
    });

    it('o iFood sem o item (pdv_inexistente): a frase manda criar no Gestor; pela conferência vira 409 e fica na auditoria', async () => {
      const l = await loja({ lojas: 1 });
      await comPermissao(l, COM);
      fotos.set('https://fotos.exemplo.test/sem-item.png', png(600, 600));
      const p = await produto(l, { imagem_ref: 'https://fotos.exemplo.test/sem-item.png', codigo: 'NAO-EXISTE' });
      responder = () => ({
        result: {
          isError: true,
          content: [{ type: 'text', text: 'Não há item com esse código PDV no iFood.' }],
          structuredContent: { situacao: 'nao_encontrado', codigo: 'pdv_inexistente' },
        },
      });
      const ator = { id: null, perfil: 'presidente' } as any;
      await expect(conferencia.mandarFotoAoIfood(l.t, l.lojas[0], { produtoId: p }, ator)).rejects.toThrow(ConflictException);
      await expect(conferencia.mandarFotoAoIfood(l.t, l.lojas[0], { produtoId: p }, ator)).rejects.toThrow(
        /não tem item com o código NAO-EXISTE: crie-o no Gestor de Pedidos/,
      );
      expect(auditados.filter((a) => a.acao === 'mandou_foto_ao_ifood').map((a) => [a.detalhe.resultado, a.detalhe.canal])).toEqual([
        ['recusado', 'ifood'],
        ['recusado', 'ifood'],
      ]);
      // A porta recusa a imagem grande (o teto dela): frase própria.
      responder = () => ({ result: { isError: true, content: [{ type: 'text', text: 'grande' }], structuredContent: { situacao: 'recusado', codigo: 'imagem_grande' } } });
      expect(await foto.mandar(l.t, l.lojas[0], p)).toMatchObject({ ok: false, status: 409, motivo: expect.stringMatching(/passa de 8 MB/) });
      // O pedido sem o produto: 400 antes de tudo.
      await expect(conferencia.mandarFotoAoIfood(l.t, l.lojas[0], {}, ator)).rejects.toThrow(/Escolha o produto/);
    });

    it('F6c: a foto ENQUADRADA pela tela vai no lugar da do produto (que pode ser retangular ou local) — e passa pela mesma conferência', async () => {
      const l = await loja({ lojas: 1 });
      await comPermissao(l, COM);
      // A do produto é retangular e ainda local: sem a enquadrada, não sairia.
      const p = await produto(l, { nome: 'X-Retangular', codigo: 'F-RET', imagem_ref: '/api/v1/publico/midia/ret.jpg' });
      const quadrada = png(600, 600, 512);
      responder = aplicado();
      const ator = { id: null, perfil: 'presidente' } as any;
      const r = await conferencia.mandarFotoAoIfood(l.t, l.lojas[0], { produtoId: p, imagem: `data:image/png;base64,${quadrada.toString('base64')}` }, ator);
      expect(r).toEqual({ ok: true, frase: 'A foto de "X-Retangular" foi para o iFood, enquadrada no quadrado do centro (a do Regem não mudou).' });
      expect(fotosDe()).toHaveLength(1);
      expect(fotosDe()[0].args).toEqual({ codigo_pdv: 'F-RET', imagem: `data:image/png;base64,${quadrada.toString('base64')}`, chaveIdempotencia: chaveDaFoto(p, quadrada) });
      expect(auditados.filter((a) => a.acao === 'mandou_foto_ao_ifood').map((a) => [a.detalhe.resultado, a.detalhe.enquadrada])).toEqual([['aplicado', true]]);
      // A foto do produto não mudou.
      expect((await q(`select imagem_ref from produto where id = $1`, [p]))[0].imagem_ref).toBe('/api/v1/publico/midia/ret.jpg');
      // A enquadrada passa pelas mesmas regras: retangular, pequena ou fora do formato não sai.
      await expect(
        conferencia.mandarFotoAoIfood(l.t, l.lojas[0], { produtoId: p, imagem: `data:image/png;base64,${png(800, 600).toString('base64')}` }, ator),
      ).rejects.toThrow(/quadrada/);
      await expect(
        conferencia.mandarFotoAoIfood(l.t, l.lojas[0], { produtoId: p, imagem: `data:image/png;base64,${png(200, 200).toString('base64')}` }, ator),
      ).rejects.toThrow(/300 px/);
      await expect(conferencia.mandarFotoAoIfood(l.t, l.lojas[0], { produtoId: p, imagem: 'data:image/gif;base64,R0lGODlh' }, ator)).rejects.toThrow(/JPG ou PNG/);
      expect(fotosDe()).toHaveLength(1);
    });
  });

  // ── O CLIQUE REGEM → ORZUNI (R2; mig 416): o presidente liga a loja sozinho. Aqui, contra o mesmo banco, com um DMS ID
  // e um Orzuni falsos que conferem o que o Regem manda (o PKCE, a volta, o state) como o Orzuni de verdade (#75).
  describe('o clique Regem → Orzuni (R2, mig 416)', () => {
    const ORIGEM = 'https://orzuni.exemplo.test';
    const VOLTA = 'https://app.dmsregem.com/integracoes/orzuni/volta';
    const clique = new OrzuniCliqueService(db, auditoria);
    let pedidos: any[] = [];
    let trocas: any[] = [];
    let desligados: string[] = [];
    let respostaDoPedido: () => { status: number; corpo: any } = () => ({
      status: 201,
      corpo: { request_uri: `urn:ietf:params:oauth:request_uri:orz_${randomBytes(32).toString('base64url')}`, expires_in: 600, authorization_endpoint: 'https://app.orzuni.com/autorizar' },
    });
    let respostaDaTroca: (corpo: any) => { status: number; corpo: any } = () => ({ status: 500, corpo: {} });
    clique.buscar = (async (url: any, init: any) => {
      const u = String(url);
      if (u === `${ENV.DMS_ID_EMISSOR}/token`) return json(200, { access_token: 'token-de-teste', expires_in: 3600 });
      const corpo = init?.body ? JSON.parse(String(init.body)) : null;
      if (u === `${ORIGEM}/v1/dms-id/autorizacao/pedido`) {
        pedidos.push(corpo);
        const r = respostaDoPedido();
        return json(r.status, r.corpo);
      }
      if (u === `${ORIGEM}/v1/dms-id/autorizacao/token`) {
        trocas.push(corpo);
        // Como o Orzuni: o verificador tem de bater com o desafio do pedido, e a volta com a do pedido.
        const pedido = pedidos.at(-1);
        const confere = createHash('sha256').update(String(corpo?.code_verifier ?? ''), 'ascii').digest('base64url') === pedido?.code_challenge;
        if (!confere || corpo?.redirect_uri !== pedido?.redirect_uri) return json(400, { type: 'https://dms/problemas/autorizacao-invalida' });
        const r = respostaDaTroca(corpo);
        return json(r.status, r.corpo);
      }
      if (u === `${ORIGEM}/v1/dms-id/ligacao` && init?.method === 'DELETE') {
        desligados.push(new Headers(init?.headers ?? {}).get('dms-ligacao') ?? '');
        return json(200, { ok: true });
      }
      throw new Error(`endereço inesperado no teste do clique: ${u}`);
    }) as typeof fetch;

    beforeEach(() => {
      pedidos = [];
      trocas = [];
      desligados = [];
      respostaDaTroca = () => ({
        status: 200,
        corpo: {
          ligacao: `dms_lg_orzuni_${randomBytes(18).toString('base64url')}`,
          prefixo: 'dms_lg_orzuni_novo1',
          conta_id: 'conta-orzuni-1',
          loja: 'merchant-centro',
          loja_nome: 'Casa do Hambúrguer — Centro',
          permissoes: ['catalogo.ler', 'preco.escrever', 'status.escrever', 'loja.escrever'],
          segredo_em: new Date().toISOString(),
        },
      });
    });

    // E-mail e CNPJ inventados e únicos (as duas colunas são únicas no banco inteiro). `null` = sem e-mail.
    async function presidenteDe(l: Loja, email: string | null | undefined = undefined) {
      const usado = email === undefined ? `dono-${randomBytes(6).toString('hex')}@exemplo.com.br` : email;
      const id = (await q(`insert into colaborador (tenant_id, nome, email) values ($1, 'Ana Presidente', $2) returning id`, [l.t, usado]))[0].id as string;
      const cnpj = Array.from(randomBytes(14), (b) => String(b % 10)).join('');
      await q(`update empresa set cnpj = coalesce(cnpj, $2) where id = $1`, [l.t, cnpj]);
      return { colaboradorId: id, tenantId: l.t, categoria: 'presidente', nome: 'Ana Presidente', email: usado } as any;
    }
    const estadoDe = (corpo: any) => String(corpo.state);
    const codigo = () => `orz_ac_${randomBytes(32).toString('base64url')}`;

    it('o caminho inteiro: iniciar → página do Orzuni → volta → ligação "clique" no lugar da chave antiga', async () => {
      const l = await loja({ lojas: 1, ligadas: 1 });
      const ana = await presidenteDe(l);
      const antes = await clique.situacao(ana, null);
      expect(antes).toMatchObject({ liberado: true, naNuvem: true, podeLigar: true, loja: { id: l.lojas[0] }, escolherLoja: false });
      expect(antes.ligacao?.origem).toBe('chave');

      const { url } = await clique.iniciar(ana, null, {});
      const pagina = new URL(url);
      expect(`${pagina.origin}${pagina.pathname}`).toBe('https://app.orzuni.com/autorizar');
      expect(pagina.searchParams.get('client_id')).toBe(ENV.HUB_APLICATIVO);
      const p = pedidos[0];
      expect(p).toMatchObject({
        response_type: 'code',
        client_id: ENV.HUB_APLICATIVO,
        redirect_uri: VOLTA,
        scope: 'catalogo.ler preco.escrever status.escrever catalogo.escrever loja.ler loja.escrever',
        code_challenge_method: 'S256',
        conta_nome: 'teste orzuni envio',
        conta_email: ana.email,
        conta_loja: 'Loja 1',
        conta_loja_id: l.lojas[0],
      });
      expect(p.conta_cnpj).toMatch(/^\d{14}$/);
      expect(pagina.searchParams.get('request_uri')).toBeTruthy();
      const [guardado] = await q(`select estado_hash, verificador_cifrado, modo, vence_em > now() + interval '9 minutes' as vale from orzuni_clique_pedido where tenant_id = $1`, [l.t]);
      expect(guardado).toMatchObject({ modo: 'novo', vale: true });
      expect(guardado.verificador_cifrado.startsWith('v1:')).toBe(true);
      expect(JSON.stringify(guardado)).not.toContain(estadoDe(p));

      const r = await clique.concluir(ana, { code: codigo(), state: estadoDe(p), iss: ORIGEM });
      expect(r).toEqual({ ligada: true, lojaIfoodNome: 'Casa do Hambúrguer — Centro', permissoes: ['catalogo.ler', 'preco.escrever', 'status.escrever', 'loja.escrever'] });
      expect(trocas[0]).toMatchObject({ grant_type: 'authorization_code', client_id: ENV.HUB_APLICATIVO, redirect_uri: VOLTA });
      const vivas = await q(`select origem, loja_ifood, loja_ifood_nome, criada_por, segredo_cifrado from orzuni_ligacao where unidade_id = $1 and revogada_em is null`, [l.lojas[0]]);
      expect(vivas).toHaveLength(1);
      expect(vivas[0]).toMatchObject({ origem: 'clique', loja_ifood: 'merchant-centro', loja_ifood_nome: 'Casa do Hambúrguer — Centro', criada_por: 'Ana Presidente' });
      const [velha] = await q(`select revogada_motivo from orzuni_ligacao where unidade_id = $1 and revogada_em is not null`, [l.lojas[0]]);
      expect(velha.revogada_motivo).toBe('trocada pela autorização por clique');
      expect(auditados.find((a) => a.acao === 'ligou_loja_ao_orzuni')).toMatchObject({ origem: 'clique', atorTipo: 'colaborador', detalhe: { modo: 'novo' } });
      expect((await clique.situacao(ana, null)).ligacao).toMatchObject({ origem: 'clique', lojaIfoodNome: 'Casa do Hambúrguer — Centro' });

      // A mesma volta de novo não liga duas vezes.
      expect(await clique.concluir(ana, { code: codigo(), state: estadoDe(p), iss: ORIGEM })).toMatchObject({ ligada: false, mensagem: expect.stringContaining('não é de um pedido aberto por você') });
      expect(trocas).toHaveLength(1);
    });

    it('a volta só vale para quem começou, só com o iss do Orzuni e dentro do prazo; recusar não muda nada', async () => {
      const l = await loja({ lojas: 1, ligadas: 0 });
      const ana = await presidenteDe(l);
      const outro = await presidenteDe(l);
      await clique.iniciar(ana, null, {});
      const p1 = pedidos[0];
      expect((await clique.concluir(outro, { code: codigo(), state: estadoDe(p1), iss: ORIGEM })).ligada).toBe(false);
      expect((await clique.concluir(ana, { code: codigo(), state: estadoDe(p1), iss: 'https://malicioso.example' }))).toMatchObject({ ligada: false, mensagem: expect.stringContaining('não veio do Orzuni') });

      await clique.iniciar(ana, null, {});
      expect(await clique.concluir(ana, { state: estadoDe(pedidos[1]), error: 'access_denied', iss: ORIGEM })).toMatchObject({ ligada: false, mensagem: expect.stringContaining('não autorizou') });

      await clique.iniciar(ana, null, {});
      await q(`update orzuni_clique_pedido set vence_em = now() - interval '1 second' where tenant_id = $1 and concluido_em is null`, [l.t]);
      expect(await clique.concluir(ana, { code: codigo(), state: estadoDe(pedidos[2]), iss: ORIGEM })).toMatchObject({ ligada: false, mensagem: expect.stringContaining('venceu') });

      await clique.iniciar(ana, null, {});
      respostaDaTroca = () => ({ status: 400, corpo: { type: 'https://dms/problemas/autorizacao-invalida' } });
      expect((await clique.concluir(ana, { code: codigo(), state: estadoDe(pedidos[3]), iss: ORIGEM })).ligada).toBe(false);

      expect(await q(`select id from orzuni_ligacao where unidade_id = $1`, [l.lojas[0]])).toHaveLength(0);
      expect((await q(`select resultado from orzuni_clique_pedido where tenant_id = $1 order by criado_em`, [l.t])).map((r: any) => r.resultado)).toEqual(['erro', 'recusado', 'vencido', 'erro']);
    });

    it('pedir mais: só as opcionais novas marcadas; nada novo é recusado antes de ir ao Orzuni', async () => {
      const l = await loja({ lojas: 1, ligadas: 0 });
      const ana = await presidenteDe(l);
      await clique.iniciar(ana, null, {});
      await clique.concluir(ana, { code: codigo(), state: estadoDe(pedidos[0]), iss: ORIGEM });
      await clique.iniciar(ana, null, { mais: true, opcionais: ['loja.escrever', 'catalogo.escrever'] });
      expect(pedidos[1].scope).toBe('catalogo.escrever');
      await expect(clique.iniciar(ana, null, { mais: true, opcionais: ['loja.escrever'] })).rejects.toThrow(/ainda não tem/);
      expect(pedidos).toHaveLength(2);
      expect((await q(`select modo from orzuni_clique_pedido where tenant_id = $1 order by criado_em`, [l.t])).map((r: any) => r.modo)).toEqual(['novo', 'mais']);
    });

    it('as recusas antes de ir ao Orzuni: sem liberação, loja não escolhida, sem e-mail, no servidor da loja', async () => {
      const sem = await loja({ lojas: 1, ligadas: 0, direito: false });
      await expect(clique.iniciar(await presidenteDe(sem), null, {})).rejects.toThrow(/não está liberado/);
      expect((await clique.situacao(await presidenteDe(sem), null)).liberado).toBe(false);
      const duas = await loja({ lojas: 2, ligadas: 0 });
      const ana = await presidenteDe(duas);
      await expect(clique.iniciar(ana, null, {})).rejects.toThrow(/Escolha no topo/);
      expect((await clique.situacao(ana, null)).escolherLoja).toBe(true);
      await expect(clique.iniciar(ana, duas.lojas[1], { opcionais: [] })).resolves.toMatchObject({ url: expect.any(String) });
      const outraEmpresa = await loja({ lojas: 1, ligadas: 0 });
      await expect(clique.iniciar(ana, outraEmpresa.lojas[0], {})).rejects.toThrow(/não encontrada/);
      const semEmail = await loja({ lojas: 1, ligadas: 0 });
      await expect(clique.iniciar(await presidenteDe(semEmail, null), null, {})).rejects.toThrow(/e-mail/);
      process.env.EDGE_MODE = 'true';
      try {
        await expect(clique.iniciar(ana, duas.lojas[0], {})).rejects.toThrow(/na nuvem/);
        expect((await clique.situacao(ana, duas.lojas[0])).naNuvem).toBe(false);
      } finally {
        delete process.env.EDGE_MODE;
      }
      respostaDoPedido = () => ({ status: 503, corpo: { type: 'https://dms/problemas/integracao-parada' } });
      try {
        await expect(clique.iniciar(ana, duas.lojas[0], {})).rejects.toThrow(/pausou/);
      } finally {
        respostaDoPedido = () => ({
          status: 201,
          corpo: { request_uri: `urn:ietf:params:oauth:request_uri:orz_${randomBytes(32).toString('base64url')}`, expires_in: 600, authorization_endpoint: 'https://app.orzuni.com/autorizar' },
        });
      }
    });

    it('desligar: sai aqui na hora e avisa o Orzuni com a própria ligação; repetir não dá erro', async () => {
      const l = await loja({ lojas: 1, ligadas: 0 });
      const ana = await presidenteDe(l);
      await clique.iniciar(ana, null, {});
      await clique.concluir(ana, { code: codigo(), state: estadoDe(pedidos[0]), iss: ORIGEM });
      expect(await clique.desligar(ana, null)).toEqual({ desligada: true });
      expect(desligados).toHaveLength(1);
      expect(desligados[0].startsWith('dms_lg_orzuni_')).toBe(true);
      expect(await q(`select id from orzuni_ligacao where unidade_id = $1 and revogada_em is null`, [l.lojas[0]])).toHaveLength(0);
      expect(auditados.some((a) => a.acao === 'desligou_loja_do_orzuni')).toBe(true);
      expect(await clique.desligar(ana, null)).toEqual({ desligada: false });
    });

    it('a ligação que o Orzuni recusou aparece como desligada lá, com o "conectar de novo"', async () => {
      const l = await loja({ lojas: 1, ligadas: 1 });
      const ana = await presidenteDe(l);
      await q(`update orzuni_ligacao set revogada_em = now(), revogada_por = 'orzuni', revogada_motivo = 'ligacao-invalida' where unidade_id = $1`, [l.lojas[0]]);
      const s = await clique.situacao(ana, null);
      expect(s.ligacao).toBeNull();
      expect(s.desligadaEm).toBeTruthy();
    });
  });
});
