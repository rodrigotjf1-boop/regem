import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../../db/schema';
import { cifrar } from '../../common/cifra-segredo';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { idPausaDoCanal } from '../../common/id-deterministico';
import {
  lojaDa99NaMarca,
  marcaDa99,
  PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD,
  PAUSA_ESPERA_A_99_ABRIR,
  PAUSA_SAIU_DA_99,
  PAUSA_SAIU_DO_IFOOD,
  pausaReabertaPelaEquipe,
  problemaDaPausaNoCanal,
  textoDaPausaComOutraHora,
  VINCULO_DA_99_MUDOU_NA_PAUSA,
  VINCULO_DA_99_MUDOU_NA_REABERTURA,
} from '../../common/pausa-do-canal';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { Food99Service } from '../integracoes/food99/food99.service';
import { OrzuniPausaService } from '../orzuni/orzuni-pausa.service';
import { PausaDoCanalService } from './pausa-do-canal.service';
import {
  CONFERIR_99_PAUSADA_COM_OUTRO_FIM,
  CONFERIR_99_PAUSADA_SEM_CONFIRMAR,
  CONFERIR_AINDA_NAO_APARECE,
  CONFERIR_NAO_LEU_A_99,
  CONFERIR_SAIU_CONFERE_DE_NOVO,
  IFOOD_AINDA_MOSTRA_A_ANTERIOR,
  NAO_LI_A_99,
  NAO_LI_O_IFOOD,
  PausaNosCanaisService,
  conferirComALoja99,
} from './pausa-nos-canais.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PAUSA NO iFOOD E NA 99 (F5 da pausa por canal) contra o Postgres real, com a 99, o DMS ID e a porta do Orzuni DE
// MENTIRA (nada sai para fora): o gestor pausa no painel → a rotina da nuvem leva ao canal e anota o resultado na linha.
// A 99 recebe o CORPO do exemplo da doc 1949 ("Business Pause" / "Set Store Online"); o iFood, `interrupcao_criar` e
// `interrupcao_remover` no formato do contrato do Orzuni (o `structuredContent` com `interrupcao_id`; a recusa
// `interrupcao_sobreposta` com `interrupcao`) — desde a 1.4.0, com o horário que FICOU no iFood e o `confere` (ERR-1939). A
// 370/371 são só da nuvem (o banco do CI é de loja — ERR-329), com a trava da empresa na frente (ERR-377).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pausa-nos-canais-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const MIG = (arq: string) => join(__dirname, '..', '..', '..', '..', 'database', 'migrations', arq);
const MCP = 'https://orzuni.exemplo.test/v1/mcp';
const ENV = {
  ORZUNI_LIGADO: 'true',
  ORZUNI_MCP_URL: MCP,
  DMS_ID_EMISSOR: 'https://id.exemplo.test/oidc',
  HUB_APLICATIVO: 'app-regem-teste',
  HUB_SEGREDO: 'segredo-de-teste-1234567',
  FOOD99_APP_ID: 'app-99-teste',
  FOOD99_APP_SECRET: 'segredo-99-teste',
};
const SET_STATUS = 'https://openapi.99food.com/v1/shop/shop/setStatus';
// O "Conectar com 99Food" do gestor (`Food99Service.conectar`): o link de autorização da doc ("Get Authorization URL").
const GET_URL = 'https://openapi.99food.com/v1/auth/authorizationpage/getUrl';
/** A marca da pausa aplicada na 99: o `pause_time` e a loja da 99 onde ficou (INT-R1-45). */
const marca = (shop: string, pauseTime: number) => marcaDa99(pauseTime, lojaDa99NaMarca(shop));

descrever('a pausa no iFood e na 99 (Postgres + canais de mentira)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const registros: any[] = [];
  const auditoria = { registrar: async (e: any) => void registros.push(e) } as any;
  const food99 = new Food99Service(db, {} as any);
  const orzuni = new OrzuniPausaService(db);
  const nosCanais = new PausaNosCanaisService(db, food99, orzuni, auditoria);
  const pausas = new PausaDoCanalService(db, auditoria, nosCanais);
  // A rotina é chamada pelo teste (o "acordar" de verdade correria junto, em segundo plano): conta quantas vezes o painel acordou.
  let acordou = 0;
  nosCanais.acordar = async () => void acordou++;
  const empresas: string[] = [];
  const envAntes: Record<string, string | undefined> = {};
  const fetchAntes = global.fetch;

  // ── a 99 de mentira (o fetch global: o endereço da 99 é fixado quando o módulo carrega) ──────────────────────────
  let corpos99: any[] = [];
  let resposta99: (corpo: any) => any = () => ({ errno: 0, errmsg: 'ok', data: {} });
  // O detalhe da loja (doc 1943 `GET /v1/shop/shop/detail`): por ele a reabertura confere a pausa cuja resposta se perdeu
  // (INT-R1-72). `leituras99` = o `auth_token` de cada leitura; `detalhe99` lança = a leitura caiu.
  let leituras99: string[] = [];
  let detalhe99: (token: string) => any = () => ({ errno: 0, errmsg: 'ok', data: { sub_biz_status: 1 } });
  // O `auth_token` que a 99 dá a quem pede (ERR-1939): por padrão, o mesmo que a integração já tem; nulo = ela não dá nenhum.
  // `noAcesso99` roda enquanto o token vem: é nesse meio que a pausa muda ou acaba.
  let acesso99: string | null = 'tk99-da-loja';
  let noAcesso99: () => Promise<void> = async () => undefined;
  // ── o DMS ID e a porta do Orzuni de mentira (o `buscar` do serviço) ──────────────────────────────────────────────
  type Chamada = { ferramenta: string; args: any; ligacao: string | null };
  let chamadas: Chamada[] = [];
  let escopos: string[] = [];
  let responder: (c: Chamada) => { result?: any; antes?: () => Promise<void>; erroRpc?: { code: number; message: string } } = (c) => ok(c);
  const json = (status: number, corpo: any) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
  let seq = 0;
  // O iFOOD POR TRÁS DO ORZUNI (ERR-1939): ele guarda a pausa no relógio da LOJA e não olha o fuso do texto. A mentira de antes
  // devolvia o ECO do pedido — como o Orzuni de então —, e a pausa gravada em outra hora passava por certa em todos os testes.
  // Esta guarda o que FICARIA lá, por ligação (a loja): a resposta da criação, a lista e a situação da loja saem daí.
  type PausaLa = { id: string; inicio: string; fim: string; descricao: string };
  let noIfood = new Map<string | null, PausaLa[]>();
  /**
   * A hora que fica: `certa` = o Orzuni manda a da loja e lê de volta (contrato 1.4.0); `descarta` = fica o relógio do texto em
   * UTC, e o Orzuni lê de volta; `calada` = fica esse mesmo, com o Orzuni de antes do conserto — devolve o próprio pedido, sem o
   * `confere`, e a lista sem o fuso.
   */
  let hora: 'certa' | 'descarta' | 'calada' = 'certa';
  /** O relógio do iFood: a loja está fechada lá enquanto uma pausa vale nele — ou como `lojaAberta` mandar. */
  let agoraNoIfood: () => Date = () => new Date();
  let lojaAberta: boolean | null = null;
  const relogioDaLoja = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 19); // São Paulo, sem o fuso
  const instanteDaLoja = (relogio: string) => Date.parse(`${relogio}-03:00`);
  /** A resposta do Orzuni: a escrita (o `ResultadoEscrita`, com os `dados` no nível de cima do envelope) ou a leitura. */
  function ok(c: Chamada) {
    const la = noIfood.get(c.ligacao) ?? [];
    noIfood.set(c.ligacao, la);
    let s: any;
    if (c.ferramenta === 'interrupcao_criar') {
      const guardar = (texto: string) => (hora === 'certa' ? relogioDaLoja(new Date(texto)) : texto.slice(0, 19));
      const p: PausaLa = { id: `int-${++seq}`, inicio: guardar(c.args.inicio), fim: guardar(c.args.fim), descricao: c.args.descricao };
      la.push(p);
      const bate = (ficou: string, pedido: string) => Math.abs(instanteDaLoja(ficou) - Date.parse(pedido)) <= 60_000;
      const lida = { inicio: `${p.inicio}-03:00`, fim: `${p.fim}-03:00`, confere: bate(p.inicio, c.args.inicio) && bate(p.fim, c.args.fim) };
      const eco = { inicio: c.args.inicio, fim: c.args.fim };
      s = { situacao: 'aplicado', repetido: false, interrupcao_id: p.id, descricao: p.descricao, ...(hora === 'calada' ? eco : lida) };
    } else if (c.ferramenta === 'interrupcoes_listar') {
      const fuso = hora === 'calada' ? '' : '-03:00';
      s = { interrupcoes: la.map((p) => ({ ...p, inicio: `${p.inicio}${fuso}`, fim: `${p.fim}${fuso}` })) };
    } else if (c.ferramenta === 'loja_status_ler') {
      const t = agoraNoIfood().getTime();
      const aberta = lojaAberta ?? !la.some((p) => instanteDaLoja(p.inicio) <= t && instanteDaLoja(p.fim) > t);
      s = { detalhe: { nome: 'Loja de teste' }, status: { aberta, estado: aberta ? 'OK' : 'CLOSED', titulo: '', validacoes: [] } };
    } else {
      const i = la.findIndex((p) => p.id === c.args.interrupcao_id);
      if (i >= 0) la.splice(i, 1);
      s = { situacao: 'aplicado', repetido: false, interrupcao_id: c.args.interrupcao_id, removida: true };
    }
    return { result: { content: [{ type: 'text', text: 'feito' }], structuredContent: s } };
  }
  const recusa = (frase: string, estruturado: any) => ({ result: { isError: true, content: [{ type: 'text', text: frase }], structuredContent: estruturado } });
  orzuni.buscar = (async (url: any, init: any) => {
    const u = String(url);
    if (u === `${ENV.DMS_ID_EMISSOR}/token`) {
      escopos.push(new URLSearchParams(String(init?.body ?? '')).get('scope') ?? '');
      return json(200, { access_token: 'token-de-teste', expires_in: 3600 });
    }
    if (u === MCP) {
      const corpo = JSON.parse(String(init?.body ?? '{}'));
      const c: Chamada = { ferramenta: corpo.params?.name, args: corpo.params?.arguments, ligacao: new Headers(init?.headers ?? {}).get('dms-ligacao') };
      chamadas.push(c);
      const r = responder(c);
      if (r.antes) await r.antes();
      if (r.erroRpc) return json(200, { jsonrpc: '2.0', id: corpo.id, error: r.erroRpc });
      return json(200, { jsonrpc: '2.0', id: corpo.id, result: r.result });
    }
    throw new Error(`endereço inesperado no teste: ${u}`);
  }) as typeof fetch;

  beforeAll(async () => {
    for (const k of [...Object.keys(ENV), 'SEGREDOS_CHAVE', 'EDGE_MODE', 'CLOUD_API', 'SYNC_TOKEN']) envAntes[k] = process.env[k];
    Object.assign(process.env, ENV);
    delete process.env.EDGE_MODE;
    if (!process.env.SEGREDOS_CHAVE) process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
    for (const m of ['370_orzuni_envio.sql', '371_orzuni_ocultar_pausa.sql', '399_onde_vende_sem_ocultar_no_ifood.sql', '400_orzuni_nome_descricao_codigo.sql', '542_orzuni_marcar_soma.sql', '403_opcao_pausa_por_canal.sql', '406_ligar_produto_ao_app.sql']) {
      const texto = readFileSync(MIG(m), 'utf8');
      await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(texto)));
    }
    global.fetch = (async (url: any, init: any) => {
      if (String(url) === SET_STATUS) {
        const corpo = JSON.parse(String(init?.body ?? '{}'));
        corpos99.push(corpo);
        return json(200, resposta99(corpo));
      }
      if (String(url) === GET_URL) return json(200, { errno: 0, errmsg: 'ok', data: { url: 'https://page.99food.test/autorizar' } });
      // pelas partes da URL (V47): o detalhe leva o token na consulta
      const u = new URL(String(url));
      if (u.hostname === 'openapi.99food.com' && u.pathname === '/v1/shop/shop/detail' && (init?.method ?? 'GET') === 'GET') {
        const token = u.searchParams.get('auth_token') ?? '';
        leituras99.push(token);
        return json(200, detalhe99(token));
      }
      if (u.hostname === 'openapi.99food.com' && u.pathname === '/v1/auth/authtoken/get') {
        await noAcesso99();
        if (!acesso99) return json(200, { errno: 10102, errmsg: 'The shop authorization info has expired.' });
        return json(200, { errno: 0, errmsg: 'ok', data: { auth_token: acesso99, token_expiration_time: Math.floor(Date.now() / 1000) + 3600 } });
      }
      if (u.hostname === 'openapi.99food.com' && u.pathname === '/v1/auth/authtoken/refresh') return json(200, { errno: acesso99 ? 0 : 10101, errmsg: '' });
      throw new Error(`endereço inesperado no teste: ${String(url)}`);
    }) as typeof fetch;
  });

  afterAll(async () => {
    global.fetch = fetchAntes;
    for (const [k, v] of Object.entries(envAntes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (empresas.length) {
      for (const t of ['pausa_canal', 'orzuni_envio', 'orzuni_ligacao', 'integracao', 'entitlement', 'cardapio_config', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  beforeEach(() => {
    registros.length = 0;
    corpos99 = [];
    chamadas = [];
    escopos = [];
    acordou = 0;
    resposta99 = () => ({ errno: 0, errmsg: 'ok', data: {} });
    leituras99 = [];
    detalhe99 = () => ({ errno: 0, errmsg: 'ok', data: { sub_biz_status: 1 } });
    acesso99 = 'tk99-da-loja';
    noAcesso99 = async () => undefined;
    responder = (c) => ok(c);
    noIfood = new Map();
    hora = 'certa';
    agoraNoIfood = () => new Date();
    lojaAberta = null;
    delete process.env.EDGE_MODE;
  });

  /** Uma empresa com cardápio; a 99 (da empresa toda) e o iFood pelo Orzuni (ligação da 1ª loja) quando pedidos. */
  async function loja(o: { com99?: boolean; comIfood?: boolean; lojas?: number; direito?: boolean; loja99?: number } = {}) {
    const t = (await q(`insert into empresa (nome) values ('teste pausa no iFood e na 99') returning id`))[0].id as string;
    empresas.push(t);
    const lojas: string[] = [];
    for (let i = 0; i < (o.lojas ?? 1); i++) lojas.push((await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, `Loja ${i + 1}`]))[0].id);
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, aberto) values ($1, null, $2, true, true)`, [t, `tk-${randomUUID()}`]);
    // A loja da 99 (`app_shop_id`); `loja99` = o índice da loja do Regem a que a integração está ligada (sem ele, a empresa toda).
    const shop99 = `shop-${randomUUID().slice(0, 8)}`;
    if (o.com99)
      await q(
        `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, token, config)
         values ($1, $2, '99food', true, $3, 'tk99-da-loja', $4::jsonb)`,
        [t, o.loja99 != null ? lojas[o.loja99] : null, shop99, JSON.stringify({ tokenExp: Date.now() + 3600_000 })],
      );
    const segredo = `dms_lg_orzuni_${randomBytes(18).toString('base64url')}`;
    if (o.comIfood) {
      if (o.direito !== false)
        await q(
          `insert into entitlement (id, tenant_id, modulo, ativo) values (md5('entitlement' || $1::text || 'ifood_pelo_orzuni')::uuid, $1::uuid, 'ifood_pelo_orzuni', true)`,
          [t],
        );
      await q(`insert into orzuni_ligacao (tenant_id, unidade_id, segredo_cifrado, prefixo) values ($1, $2, $3, 'dms_lg_orzuni_teste')`, [t, lojas[0], cifrar(segredo)]);
    }
    const gestor: any = { tenantId: t, colaboradorId: randomUUID(), categoria: 'gerente', nome: 'Rodrigo' };
    return { t, lojas, segredo, gestor, shop99 };
  }
  const linha = async (t: string, canal: string) =>
    (await q(`select ate, externo_situacao, externo_id, externo_erro, updated_at from pausa_canal where tenant_id = $1 and canal = $2`, [t, canal]))[0];
  const rodar = (t: string) => nosCanais.processar({ tenantIds: [t] });
  /** A volta da rotina daqui a `min` minutos (o `updated_at` é do gatilho de carimbo: não se volta no tempo pela linha). */
  const rodarDepois = (t: string, min: number) => nosCanais.processar({ tenantIds: [t], agora: new Date(Date.now() + min * 60_000) });
  const canalNoEstado = async (t: string, canal: string, unidade: string | null = null) => (await pausas.estado(t, unidade)).canais.find((c) => c.canal === canal)!;
  const linhaInteira = async (t: string, canal: string) => (await q(`select * from pausa_canal where tenant_id = $1 and canal = $2`, [t, canal]))[0];
  // O relógio simulado dos testes do ERR-1939 (a noite de 24/12/2026): o clique às 18:00 de São Paulo, e tantos segundos depois.
  const AS_18 = new Date('2026-12-24T18:00:00-03:00');
  const aos = (segundos: number) => new Date(AS_18.getTime() + segundos * 1000);

  // ───────────────────────── a 99 ─────────────────────────

  it('a 99: disponível com a integração; pausar manda o corpo da doc (store_status 3, pause_time, código do motivo); reabrir manda store_status 1', async () => {
    const { t, gestor, shop99 } = await loja({ com99: true });
    expect(await canalNoEstado(t, 'food99')).toMatchObject({ disponivel: true, pausa: null });
    expect((await pausas.estado(t, null)).temposDa99).toEqual([10, 20, 30]);
    const depois = await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'cozinha', tempo99: { minutos: 10 } });
    expect(acordou).toBe(1); // o painel acordou a rotina
    const p = depois.canais.find((c) => c.canal === 'food99')!.pausa!;
    expect(p.externo).toEqual({ situacao: 'pausando', erro: null });
    expect(new Date(p.ate).getTime() - Date.now()).toBeGreaterThan(9.5 * 60_000);
    expect(registros.find((r) => r.acao === 'pausou_canal')?.detalhe).toMatchObject({ canal: 'food99', tempo: '10 min' });

    expect(await rodar(t)).toBe(1);
    // o exemplo "Business Pause" da doc 1949: auth_token, store_status 3, pause_reason_code, pause_time
    expect(corpos99).toEqual([{ auth_token: 'tk99-da-loja', store_status: 3, pause_reason_code: 1001, pause_time: 1 }]);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada', externo_id: marca(shop99, 1), externo_erro: null });
    expect((await canalNoEstado(t, 'food99')).pausa!.externo).toEqual({ situacao: 'aplicada', erro: null });
    expect(registros.map((r) => r.acao)).toContain('pausou_no_canal');
    // nada mais a fazer: a volta seguinte não chama a 99
    expect(await rodar(t)).toBe(0);

    await pausas.reabrir(gestor, null, 'food99');
    expect(acordou).toBe(2);
    expect(await rodar(t)).toBe(1);
    expect(corpos99[1]).toEqual({ auth_token: 'tk99-da-loja', store_status: 1 }); // "Set Store Online"
    expect(await linha(t, 'food99')).toMatchObject({ ate: null, externo_situacao: 'reaberta', externo_id: null });
    expect(registros.map((r) => r.acao)).toContain('reabriu_no_canal');
  });

  it('a 99 só reabre o que o Regem pausou: pausa que nunca chegou lá e foi reaberta não manda store_status 1', async () => {
    const { t, gestor } = await loja({ com99: true });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 20 } });
    await pausas.reabrir(gestor, null, 'food99');
    expect(await rodar(t)).toBe(1);
    expect(corpos99).toEqual([]);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });
  });

  it('a 99: falha passageira repete depois de 1 min (sem martelar); loja fechada no app (56101) vira erro com a frase; o tempo acabado reabre', async () => {
    const { t, gestor, shop99 } = await loja({ com99: true });
    resposta99 = () => ({ errno: 10001, errmsg: 'System error' });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    await rodar(t);
    // ERR-1939: com o código que a 99 deu (sem ele, foram 4 horas de "não respondeu" sem ninguém saber o que ela dizia)
    const passageira = 'A 99 não confirmou agora (código 10001) — o Regem tenta de novo.';
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: null, externo_erro: passageira });
    expect((await canalNoEstado(t, 'food99')).pausa!.externo).toEqual({ situacao: 'pausando', erro: passageira });
    expect(await rodar(t)).toBe(0); // dentro do minuto de espera
    expect(corpos99).toHaveLength(1);
    resposta99 = () => ({ errno: 56101, errmsg: 'Incorrect store status' });
    await rodarDepois(t, 2);
    expect(corpos99).toHaveLength(2);
    expect(await linha(t, 'food99')).toMatchObject({
      externo_situacao: 'erro',
      externo_erro:
        'a loja já está FECHADA no app da 99, e não entram pedidos por lá. Para voltar a vender, abra a loja no app da 99: o Regem não reabre.',
    });
    expect(await rodar(t)).toBe(0); // erro de vez: não repete sozinho
    // pausar de novo tenta outra vez; o tempo acabado (pausada lá) reabre na 99
    resposta99 = () => ({ errno: 0, errmsg: 'ok', data: {} });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    await rodar(t);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada', externo_id: marca(shop99, 1) });
    await q(`update pausa_canal set ate = now() - interval '1 second' where tenant_id = $1`, [t]);
    await rodar(t);
    expect(corpos99[corpos99.length - 1]).toEqual({ auth_token: 'tk99-da-loja', store_status: 1 });
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });
  });

  it('INT-R4-07: a 99 recusa a REABERTURA (56101) — o painel mostra "reabrindo" antes da rotina e a recusa depois (antes: disponível, sem pausa, sem erro); o mesmo "Reabrir agora" tenta de novo', async () => {
    // O cenário do auditor (rodada 4): o gestor pausa a loja, a 99 confirma e, antes do fim, o gestor reabre; a 99 recusa com
    // o 56101. A rotina gravava o erro, mas o painel lia só as pausas vigentes: a resposta era igual à da reabertura que deu
    // certo. Controle: a mesma recusa ao PAUSAR aparece no painel (`pausa.externo`).
    const { t, gestor, shop99 } = await loja({ com99: true });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    await rodar(t);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada', externo_id: marca(shop99, 3) });
    resposta99 = (corpo) => (corpo.store_status === 1 ? { errno: 56101, errmsg: 'Incorrect store status' } : { errno: 0, errmsg: 'ok', data: {} });

    // A resposta do painel ao reabrir (antes da rotina): sem pausa, com a reabertura PEDIDA ao canal.
    const resposta = (await pausas.reabrir(gestor, null, 'food99')).canais.find((c) => c.canal === 'food99')!;
    expect(resposta).toMatchObject({ disponivel: true, pausa: null, reabertura: { situacao: 'reabrindo', erro: null } });
    await rodar(t);
    expect(corpos99[corpos99.length - 1]).toEqual({ auth_token: 'tk99-da-loja', store_status: 1 });
    expect(await linha(t, 'food99')).toMatchObject({ ate: null, externo_situacao: 'erro', externo_id: marca(shop99, 3) });
    // Depois da rotina: a recusa e a orientação (antes: `reabertura` ausente — igual à reabertura confirmada).
    const depois = await canalNoEstado(t, 'food99');
    expect(depois.pausa).toBeNull();
    expect(depois.reabertura).toEqual({
      situacao: 'erro',
      erro: 'a loja está FECHADA no app da 99 e, pela regra da 99, só reabre por lá: abra a loja no app da 99.',
    });
    expect(registros.map((r) => r.acao)).toContain('canal_recusou_a_pausa');
    expect(await rodar(t)).toBe(0); // recusa de vez: a rotina não repete sozinha

    // A loja abriu no app da 99: o mesmo "Reabrir agora" tenta de novo — e a confirmação aparece (só nos primeiros minutos).
    resposta99 = () => ({ errno: 0, errmsg: 'ok', data: {} });
    registros.length = 0;
    const deNovo = (await pausas.reabrir(gestor, null, 'food99')).canais.find((c) => c.canal === 'food99')!;
    expect(deNovo.reabertura).toEqual({ situacao: 'reabrindo', erro: null });
    expect(registros.find((r) => r.acao === 'reabriu_canal')?.detalhe).toMatchObject({ canal: 'food99', eraAte: null, deNovoNoCanal: true });
    await rodar(t);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });
    expect((await canalNoEstado(t, 'food99')).reabertura).toEqual({ situacao: 'reaberta', erro: null });
    expect((await pausas.estado(t, null, new Date(Date.now() + 11 * 60_000))).canais.find((c) => c.canal === 'food99')!.reabertura).toBeUndefined();
    // Reaberta: um novo clique não muda nada nem vai à auditoria.
    registros.length = 0;
    await pausas.reabrir(gestor, null, 'food99');
    expect(registros).toEqual([]);

    // Controle (a recusa ao PAUSAR já aparecia): a pausa recusada mostra o erro na própria pausa, sem reabertura.
    resposta99 = () => ({ errno: 56101, errmsg: 'Incorrect store status' });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    await rodar(t);
    const recusada = await canalNoEstado(t, 'food99');
    expect(recusada.pausa!.externo).toMatchObject({ situacao: 'erro' });
    expect(recusada.reabertura).toBeUndefined();
    // e, vencido o tempo da pausa que a 99 nunca aceitou, não há reabertura a mostrar (a 99 nunca foi pausada pelo Regem)
    await q(`update pausa_canal set ate = now() - interval '1 second' where tenant_id = $1`, [t]);
    expect((await canalNoEstado(t, 'food99')).reabertura).toBeUndefined();
  });

  it('ERR-1849: a 99 "até o fim do dia" vai até a loja fechar (00:30) — e a pausa antiga de 23:59 não reabre com a loja aberta', async () => {
    // O caso de 19/12/2026: a loja entrega das 19:00 às 00:30; pausou a 99 até o fim do dia às 19:33 por falta de luz e o
    // Regem reabriu às 23:59 — no meio do horário — e entrou o pedido das 00:03. Horas em São Paulo (UTC−3).
    const sp = (iso: string) => new Date(`${iso}-03:00`);
    const piloto = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dia: d, abre: '19:00', fecha: '00:30', ativo: true }));
    const { t, gestor } = await loja({ com99: true });
    await q(`update cardapio_config set horarios = $2::jsonb where tenant_id = $1`, [t, JSON.stringify(piloto)]);
    corpos99 = [];
    const clique = sp('2026-12-19T19:33:00');
    const est = await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { fimDoDia: true } }, clique);
    const p = est.canais.find((c) => c.canal === 'food99')!.pausa!;
    expect(p.ate).toBe(sp('2026-12-20T00:30:00').toISOString());
    expect(p.fimDoDia).toBe(true);
    // a prévia do diálogo recebe a mesma conta
    expect((await pausas.estado(t, null, sp('2026-12-19T20:00:00'))).fimDoDia99).toBe(sp('2026-12-20T00:30:00').toISOString());
    await nosCanais.processar({ tenantIds: [t], agora: clique });
    expect(corpos99).toEqual([{ auth_token: 'tk99-da-loja', store_status: 3, pause_reason_code: 1005, pause_time: 4 }]);
    // às 23:59 nada sai: a pausa ainda vale
    await nosCanais.processar({ tenantIds: [t], agora: sp('2026-12-19T23:59:30') });
    expect(corpos99).toHaveLength(1);

    // A pausa feita por um servidor de loja SEM esta versão termina às 23:59 (a regra antiga): a nuvem não reabre com a loja
    // aberta — o fim passa para as 00:30, nada vai à 99, e a auditoria diz.
    await q(`update pausa_canal set ate = $2, modalidade_ate = $2 where tenant_id = $1 and canal = 'food99'`, [t, sp('2026-12-19T23:59:00')]);
    await nosCanais.processar({ tenantIds: [t], agora: sp('2026-12-19T23:59:30') });
    expect(corpos99).toHaveLength(1);
    const adiada = await linha(t, 'food99');
    expect(new Date(adiada.ate).toISOString()).toBe(sp('2026-12-20T00:30:00').toISOString());
    expect(adiada.externo_situacao).toBe('aplicada');
    expect(registros.filter((r) => r.tenantId === t && r.acao === 'adiou_a_reabertura_no_canal').map((r) => r.detalhe)).toEqual([
      { canal: 'food99', de: sp('2026-12-19T23:59:00').toISOString(), para: sp('2026-12-20T00:30:00').toISOString(), motivo: 'loja_aberta' },
    ]);
    const noPainel = (await pausas.estado(t, null, sp('2026-12-20T00:10:00'))).canais.find((c) => c.canal === 'food99')!.pausa!;
    expect(noPainel.fimDoDia).toBe(true); // a modalidade foi junto com o fim novo
    // 00:10: ainda pausada; 00:30:30, a loja fechou: aí reabre (a 99 volta sozinha no próximo horário)
    await nosCanais.processar({ tenantIds: [t], agora: sp('2026-12-20T00:10:00') });
    expect(corpos99).toHaveLength(1);
    await nosCanais.processar({ tenantIds: [t], agora: sp('2026-12-20T00:30:30') });
    expect(corpos99).toHaveLength(2);
    expect(corpos99[1]).toMatchObject({ store_status: 1 });
    expect((await linha(t, 'food99')).externo_situacao).toBe('reaberta');
  });

  it('ERR-1939: a loja que já tinha aberto no app da 99 antes do fim — no fim nada vai à 99 (fechada de novo por lá, segue fechada) e o "até o fim do dia" não se adia; o "Reabrir agora" continua pedindo', async () => {
    const sp = (iso: string) => new Date(`${iso}-03:00`);
    const { t, gestor, shop99 } = await loja({ com99: true });
    const piloto = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '19:00', fecha: '00:30', ativo: true }));
    await q(`update cardapio_config set horarios = $2::jsonb where tenant_id = $1`, [t, JSON.stringify(piloto)]);
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { fimDoDia: true } }, sp('2026-12-19T19:33:00'));
    await nosCanais.processar({ tenantIds: [t], agora: sp('2026-12-19T19:33:00') });
    // O fim às 23:59, com a loja aberta, é o caso que o ERR-1849 adia; e a 99 avisou que a loja abriu.
    await q(`update pausa_canal set ate = $2, modalidade_ate = $2, externo_erro = $3 where tenant_id = $1 and canal = 'food99'`, [t, sp('2026-12-19T23:59:00'), PAUSA_SAIU_DA_99]);
    corpos99 = [];
    registros.length = 0;
    await nosCanais.processar({ tenantIds: [t], agora: sp('2026-12-19T23:59:30') });
    expect(corpos99).toEqual([]);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
    expect(registros.map((r) => [r.acao, r.detalhe.nota])).toEqual([['reabriu_no_canal', 'a_loja_ja_tinha_aberto_na_99']]);

    // O clique da equipe no painel é um pedido de agora: a 99 recebe o "Set Store Online".
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    await rodar(t);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada', externo_id: marca(shop99, 3) });
    await q(`update pausa_canal set externo_erro = $2 where tenant_id = $1`, [t, PAUSA_SAIU_DA_99]);
    corpos99 = [];
    registros.length = 0;
    const clique = new Date();
    await pausas.reabrir(gestor, null, 'food99', clique);
    await rodar(t);
    expect(corpos99).toEqual([{ auth_token: 'tk99-da-loja', store_status: 1 }]);
    expect(registros.find((r) => r.acao === 'reabriu_canal')?.detalhe).toMatchObject({ canal: 'food99', em: clique.toISOString() });
  });

  it('ERR-1255: a pausa acaba FORA do horário da loja na 99 (58001 ao reabrir) — reaberta, sem "Continua pausado no canal"; ao pausar, a recusa em português', async () => {
    // O caso de 03/12/2026: a pausa de 30 min (00:25) acabou às 00:55, com a loja já fora do horário na 99; a 99 respondeu
    // 58001 ("Illegal business hours") ao store_status 1 e o painel ficou com a faixa vermelha até a manhã. Pela doc 1949 a
    // pausa guarda o horário e a 99 volta sozinha no próximo horário de funcionamento: não há o que reabrir.
    const { t, gestor, shop99 } = await loja({ com99: true });
    const foraDoHorario = (corpo: any) =>
      corpo.store_status === 1 ? { errno: 58001, errmsg: 'Horário de funcionamento inválido' } : { errno: 0, errmsg: 'ok', data: {} };

    // (1) o tempo acabou fora do horário
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    await rodar(t);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada', externo_id: marca(shop99, 3) });
    resposta99 = foraDoHorario;
    registros.length = 0;
    await q(`update pausa_canal set ate = now() - interval '1 second' where tenant_id = $1`, [t]);
    expect(await rodar(t)).toBe(1);
    expect(corpos99[corpos99.length - 1]).toEqual({ auth_token: 'tk99-da-loja', store_status: 1 });
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
    expect((await canalNoEstado(t, 'food99')).reabertura).toEqual({ situacao: 'reaberta', erro: null }); // sem a faixa de erro
    expect(registros.map((r) => r.acao)).toEqual(['reabriu_no_canal']);
    expect(registros[0].detalhe).toMatchObject({ canal: 'food99', erro: null, nota: 'fora_do_horario_na_99' });
    expect(await rodar(t)).toBe(0); // nada mais a fazer: não martela a 99

    // (2) reaberta à mão antes do fim, já fora do horário: o mesmo
    resposta99 = () => ({ errno: 0, errmsg: 'ok', data: {} });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    await rodar(t);
    resposta99 = foraDoHorario;
    await pausas.reabrir(gestor, null, 'food99');
    await rodar(t);
    expect(await linha(t, 'food99')).toMatchObject({ ate: null, externo_situacao: 'reaberta', externo_id: null, externo_erro: null });

    // (3) a linha que a versão anterior deixou em erro: o "Reabrir agora" da faixa resolve
    await q(
      `update pausa_canal set externo_situacao = 'erro', externo_id = 'pause_time:3',
              externo_erro = 'A 99 recusou (código 58001): Horário de funcionamento inválido.' where tenant_id = $1`,
      [t],
    );
    expect((await canalNoEstado(t, 'food99')).reabertura).toMatchObject({ situacao: 'erro' });
    await pausas.reabrir(gestor, null, 'food99');
    await rodar(t);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
    expect((await canalNoEstado(t, 'food99')).reabertura).toEqual({ situacao: 'reaberta', erro: null });

    // (4) ao PAUSAR fora do horário a 99 também recusa. ERR-1849: não é erro de vez — a pausa fica "pausando" com a frase
    // e a rotina tenta de novo; quando a 99 abre, ela entra (a pausa do dia especial sai 1 hora antes da abertura).
    resposta99 = () => ({ errno: 58001, errmsg: 'Horário de funcionamento inválido' });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    await rodar(t);
    expect((await canalNoEstado(t, 'food99')).pausa!.externo).toEqual({
      situacao: 'pausando',
      erro: 'A 99 está fora do horário de funcionamento agora (código 58001): o Regem pausa a 99 assim que ela abrir.',
    });
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: null, externo_id: null }); // nada ficou na 99
    // a 99 abriu: a volta seguinte (passada a espera de 1 min) pausa
    resposta99 = () => ({ errno: 0, errmsg: 'ok', data: {} });
    await rodarDepois(t, 2);
    expect((await canalNoEstado(t, 'food99')).pausa!.externo).toEqual({ situacao: 'aplicada', erro: null });
  });

  it('a 99: estender usa o tempo dela mais perto do fim pedido e leva de novo; até o fim do dia não estende', async () => {
    const { t, gestor } = await loja({ com99: true });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    await rodar(t);
    // faltam ~10 min + 10 = ~20 → 20 min a partir de agora
    const est = await pausas.estender(gestor, null, 'food99', 10);
    const p = est.canais.find((c) => c.canal === 'food99')!.pausa!;
    expect(Math.round((new Date(p.ate).getTime() - Date.now()) / 60_000)).toBe(20);
    expect(p.externo!.situacao).toBe('pausando');
    await rodar(t);
    expect(corpos99[1]).toMatchObject({ store_status: 3, pause_time: 2 });
    expect(registros.find((r) => r.acao === 'estendeu_canal')?.detalhe).toMatchObject({ canal: 'food99', minutos: 10 });
    // faltando 3 min, +10 = 13 → o tempo da 99 mais perto é 10 (pela regra do cardápio seriam 13, que a 99 não aceita)
    await q(`update pausa_canal set ate = now() + interval '3 minutes' where tenant_id = $1 and canal = 'food99'`, [t]);
    const est2 = await pausas.estender(gestor, null, 'food99', 10);
    expect(Math.round((new Date(est2.canais.find((c) => c.canal === 'food99')!.pausa!.ate).getTime() - Date.now()) / 60_000)).toBe(10);
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'fechando', tempo99: { fimDoDia: true } }).catch((e) => {
      // perto da meia-noite não há "fim do dia": o teste não depende da hora
      expect(String(e.message)).toMatch(/fim do dia/);
    });
    const r = await linha(t, 'food99');
    if (new Date(r.ate).getTime() - Date.now() > 35 * 60_000) {
      await rodar(t);
      expect(corpos99[corpos99.length - 1]).toMatchObject({ store_status: 3, pause_time: 4, pause_reason_code: 1004 });
      await expect(pausas.estender(gestor, null, 'food99', 10)).rejects.toThrow('A 99 já está pausada até o fim do dia.');
    }
  });

  it('INT-R1-22 (rodada 3): 10 min às 23:49:00 em ponto vai à 99 como 10 min (código 1) e estende; o fim do dia no mesmo clique vai 4', async () => {
    // 23:49:00 em ponto no Rio. Antes: o fim (23:59:00 em ponto) era lido como "até o fim do dia" — ia o código 4 e o
    // "+10 min" era recusado. Agora a modalidade escolhida fica gravada com o fim (mig 540) e é ela que vale.
    const clique = new Date('2026-11-11T02:49:00.000Z');
    const modalidade = async (t: string) =>
      (await q(`select ate, modalidade, modalidade_ate from pausa_canal where tenant_id = $1 and canal = 'food99'`, [t]))[0];
    const { t, gestor } = await loja({ com99: true });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } }, clique);
    // o fim é o mesmo do "até o fim do dia" (23:59:00 em ponto) — a modalidade gravada é o que separa
    expect(new Date((await modalidade(t)).ate).toISOString()).toBe('2026-11-11T02:59:00.000Z');
    await nosCanais.processar({ tenantIds: [t], agora: clique });
    expect(corpos99).toEqual([{ auth_token: 'tk99-da-loja', store_status: 3, pause_reason_code: 1005, pause_time: 1 }]); // antes: 4
    // "+10 min" às 23:50: 9 + 10 = 19 → 20 min a partir de agora (antes: "A 99 já está pausada até o fim do dia.")
    const umMinuto = new Date(clique.getTime() + 60_000);
    await pausas.estender(gestor, null, 'food99', 10, umMinuto);
    const e = await modalidade(t);
    expect(new Date(e.ate).toISOString()).toBe('2026-11-11T03:10:00.000Z');
    expect(e.modalidade).toBe('duracao');
    expect(new Date(e.modalidade_ate).getTime()).toBe(new Date(e.ate).getTime());
    await nosCanais.processar({ tenantIds: [t], agora: umMinuto });
    expect(corpos99[1]).toMatchObject({ store_status: 3, pause_time: 2 });

    // "Até o fim do dia" no mesmo clique: código 4 e não estende.
    corpos99 = [];
    const fim = await loja({ com99: true });
    await pausas.pausar(fim.gestor, null, { canais: ['food99'], motivo: 'fechando', tempo99: { fimDoDia: true } }, clique);
    expect((await modalidade(fim.t)).modalidade).toBe('fim_do_dia');
    await nosCanais.processar({ tenantIds: [fim.t], agora: clique });
    expect(corpos99).toEqual([{ auth_token: 'tk99-da-loja', store_status: 3, pause_reason_code: 1004, pause_time: 4 }]);
    await expect(pausas.estender(fim.gestor, null, 'food99', 10, umMinuto)).rejects.toThrow('A 99 já está pausada até o fim do dia.');

    // A linha antiga (sem a modalidade) segue a regra de antes: o fim de 23:59:00 em ponto é o fim do dia.
    corpos99 = [];
    await q(`update pausa_canal set modalidade = null, modalidade_ate = null, externo_situacao = null where tenant_id = $1 and canal = 'food99'`, [t]);
    await nosCanais.processar({ tenantIds: [t], agora: clique });
    await q(`update pausa_canal set ate = '2026-11-11T02:59:00.000Z', externo_situacao = null where tenant_id = $1 and canal = 'food99'`, [t]);
    await nosCanais.processar({ tenantIds: [t], agora: clique });
    expect(corpos99.map((c) => c.pause_time)).toEqual([2, 4]);
  });

  // ───────────────────────── o iFood (pelo Orzuni) ─────────────────────────

  it('iFood: disponível só com a ligação viva da loja, o direito e o ORZUNI_LIGADO; com várias lojas, pede a loja', async () => {
    const semDireito = await loja({ comIfood: true, direito: false });
    expect(await canalNoEstado(semDireito.t, 'ifood')).toMatchObject({ disponivel: false });
    const { t, lojas } = await loja({ comIfood: true, lojas: 2 });
    expect(await canalNoEstado(t, 'ifood')).toMatchObject({ disponivel: true }); // a única ligada
    expect(await canalNoEstado(t, 'ifood', lojas[0])).toMatchObject({ disponivel: true });
    expect(await canalNoEstado(t, 'ifood', lojas[1])).toMatchObject({ disponivel: false });
    await q(`insert into orzuni_ligacao (tenant_id, unidade_id, segredo_cifrado, prefixo) values ($1, $2, $3, 'dms_lg_orzuni_teste')`, [t, lojas[1], cifrar('dms_lg_orzuni_outra')]);
    expect(await canalNoEstado(t, 'ifood')).toMatchObject({ disponivel: false, motivo: 'Escolha a loja no topo da tela para pausar o iFood dela.' });
    process.env.ORZUNI_LIGADO = 'false';
    try {
      expect(await canalNoEstado(t, 'ifood', lojas[0])).toMatchObject({ disponivel: false });
    } finally {
      process.env.ORZUNI_LIGADO = 'true';
    }
  });

  it('iFood: pausar cria a pausa (início agora, fim = a volta, descrição "(pelo Regem)") com a ligação da loja e as permissões da pausa; estender remove e cria; reabrir remove', async () => {
    const { t, lojas, segredo, gestor } = await loja({ comIfood: true });
    await pausas.pausar(gestor, null, { canais: ['cardapio', 'ifood'], motivo: 'entregador', tempo: { minutos: 30 } });
    const ate = new Date((await linha(t, 'ifood')).ate);
    expect(await rodar(t)).toBe(1);
    expect(chamadas).toHaveLength(1);
    const c = chamadas[0];
    expect(c.ferramenta).toBe('interrupcao_criar');
    expect(c.ligacao).toBe(segredo);
    expect(c.args).toMatchObject({ fim: ate.toISOString(), descricao: 'Estamos sem entregador no momento (pelo Regem)' });
    expect(Math.abs(Date.parse(c.args.inicio) - Date.now())).toBeLessThan(10_000);
    expect(c.args.chaveIdempotencia).toMatch(/^dms_[0-9a-f]{48}$/);
    expect(escopos).toEqual(['loja.ler loja.escrever']); // as permissões da pausa, não as do preço
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada', externo_id: 'int-1' });
    // a pausa do iFood fica na loja da ligação
    expect((await q(`select unidade_id from pausa_canal where tenant_id = $1 and canal = 'ifood'`, [t]))[0].unidade_id).toBe(lojas[0]);
    expect((await q(`select id from pausa_canal where tenant_id = $1 and canal = 'ifood'`, [t]))[0].id).toBe(idPausaDoCanal(t, lojas[0], 'ifood'));

    await pausas.estender(gestor, null, 'ifood', 10);
    await rodar(t);
    expect(chamadas.slice(1).map((x) => [x.ferramenta, x.args.interrupcao_id ?? x.args.fim])).toEqual([
      ['interrupcao_remover', 'int-1'],
      ['interrupcao_criar', new Date((await linha(t, 'ifood')).ate).toISOString()],
    ]);
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada', externo_id: 'int-2' });

    await pausas.reabrir(gestor, null, 'ifood');
    await rodar(t);
    expect(chamadas[3]).toMatchObject({ ferramenta: 'interrupcao_remover', args: { interrupcao_id: 'int-2' } });
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });
    // o cardápio digital não vai a canal nenhum
    expect(chamadas).toHaveLength(4);

    // pausar de NOVO com a pausa lá (troca o motivo e o fim): a velha sai antes da nova — senão o iFood recusaria a sobreposta
    await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 15 } });
    await rodar(t);
    const primeira = (await linha(t, 'ifood')).externo_id;
    await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'cozinha', tempo: { minutos: 60 } });
    await rodar(t);
    expect(chamadas.slice(-2).map((x) => [x.ferramenta, x.args.interrupcao_id ?? x.args.descricao])).toEqual([
      ['interrupcao_remover', primeira],
      ['interrupcao_criar', 'Estamos com um problema na cozinha (pelo Regem)'],
    ]);
  });

  it('iFood: a sobreposta DO REGEM com o mesmo fim é adotada; com outro fim sai e entra a nova; a de FORA do Regem vira erro: acertar a de lá ou fechar a loja no Gestor; se já cobre a nossa, até quando vai', async () => {
    const { t, gestor } = await loja({ comIfood: true });
    await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
    const ate = new Date((await linha(t, 'ifood')).ate).toISOString();
    responder = (c) =>
      c.ferramenta === 'interrupcao_criar'
        ? recusa('Já existe uma pausa que cobre parte desse período no iFood.', {
            situacao: 'recusado', repetido: false, codigo: 'interrupcao_sobreposta', pode_repetir: false,
            interrupcao: { id: 'int-nossa', inicio: c.args.inicio, fim: ate, descricao: 'Estamos com muitos pedidos agora (pelo Regem)' },
          })
        : ok(c);
    await rodar(t);
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada', externo_id: 'int-nossa' });
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['interrupcao_criar']);

    // nossa, com OUTRO fim (uma pausa antiga do Regem): sai e entra a nova, com outra chave
    const b = await loja({ comIfood: true });
    await pausas.pausar(b.gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
    chamadas = [];
    let primeira = true;
    responder = (c) => {
      if (c.ferramenta === 'interrupcao_criar' && primeira) {
        primeira = false;
        return recusa('sobreposta', {
          situacao: 'recusado', codigo: 'interrupcao_sobreposta', pode_repetir: false,
          interrupcao: { id: 'int-antiga', inicio: c.args.inicio, fim: new Date(Date.now() + 5 * 3600_000).toISOString(), descricao: 'Perto de fechar (pelo Regem)' },
        });
      }
      return ok(c);
    };
    await rodar(b.t);
    expect(chamadas.map((c) => [c.ferramenta, c.args.interrupcao_id ?? null])).toEqual([
      ['interrupcao_criar', null],
      ['interrupcao_remover', 'int-antiga'],
      ['interrupcao_criar', null],
    ]);
    expect(chamadas[2].args.chaveIdempotencia).not.toBe(chamadas[0].args.chaveIdempotencia);
    expect((await linha(b.t, 'ifood')).externo_situacao).toBe('aplicada');

    // de FORA do Regem (feita no Gestor): não se toca. ERR-1939: a que já vale e vai até o nosso fim, ou além, deixa a loja parada
    // lá — o texto diz até quando, e não há o que avisar; a que acaba antes, ou ainda não começou, segue pedindo a equipe.
    const cobre = (ate: string) => `o iFood já está pausado até ${ate} por uma pausa feita fora do Regem; para reabrir antes, use o Gestor de Pedidos do iFood.`;
    const naoCobre = (ate: string) =>
      `O iFood já tem uma pausa feita fora do Regem${ate} e não aceita outra por cima. No Gestor de Pedidos do iFood, deixe uma pausa que cubra o tempo todo ou feche a loja.`;
    for (const [inicio, fim, erro, aviso] of [
      ['17:30:00', '20:00:00', cobre('20:00'), null],
      ['18:01:00', '18:28:30', cobre('18:28'), null], // no limite das folgas (1 min no começo, 1 min e meio no fim)
      ['17:30:00', '18:28:29', naoCobre(' até 18:28'), 'recusada'],
      ['18:01:01', '20:00:00', naoCobre(' até 20:00'), 'recusada'],
      ['17:30:00', 'sem hora', naoCobre(''), 'recusada'], // o fim que não deu para ler não diz que cobre
    ] as const) {
      const c3 = await loja({ comIfood: true });
      await pausas.pausar(c3.gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } }, AS_18); // até as 18:30
      chamadas = [];
      responder = () =>
        recusa('sobreposta', {
          situacao: 'recusado', codigo: 'interrupcao_sobreposta', pode_repetir: false,
          interrupcao: { id: 'int-do-gestor', inicio: `2026-12-24T${inicio}-03:00`, fim: `2026-12-24T${fim}-03:00`, descricao: 'Pausa' },
        });
      await nosCanais.processar({ tenantIds: [c3.t], agora: AS_18 });
      expect(chamadas.map((c) => c.ferramenta)).toEqual(['interrupcao_criar']);
      expect(await linha(c3.t, 'ifood')).toMatchObject({ externo_situacao: 'erro', externo_id: null, externo_erro: erro });
      expect(problemaDaPausaNoCanal(await linhaInteira(c3.t, 'ifood'), aos(600))?.causa ?? null).toBe(aviso);
    }
  });

  it('iFood: a pausa do Regem que acabou de sair e ele ainda mostra não é "feita fora do Regem" nem vale como a nova: a volta seguinte põe a nova', async () => {
    // O iFood que demora a esquecer: enquanto `demora`, a criação é recusada pela pausa que o Regem acabou de tirar.
    let demora = true;
    const saiu = new Map<string | null, PausaLa>();
    const demorado = (c: Chamada) => {
      const tirada = (noIfood.get(c.ligacao) ?? []).find((p) => p.id === c.args.interrupcao_id);
      if (c.ferramenta === 'interrupcao_remover' && tirada) saiu.set(c.ligacao, tirada);
      const la = saiu.get(c.ligacao);
      if (c.ferramenta !== 'interrupcao_criar' || !la || !demora) return ok(c);
      return recusa('Já existe uma pausa que cobre parte desse período no iFood.', {
        situacao: 'recusado', repetido: false, codigo: 'interrupcao_sobreposta', pode_repetir: false,
        interrupcao: { ...la, inicio: `${la.inicio}-03:00`, fim: `${la.fim}-03:00` },
      });
    };
    for (const [caso, mudar] of [
      ['estender', (g: any) => pausas.estender(g, null, 'ifood', 10)],
      // o mesmo fim: antes, a que tinha acabado de sair era adotada, e a tela dizia "pausado" com a loja aberta
      ['pausar de novo', (g: any) => pausas.pausar(g, null, { canais: ['ifood'], motivo: 'cozinha', tempo: { minutos: 30 } })],
    ] as const) {
      const { t, gestor, segredo } = await loja({ comIfood: true });
      responder = demorado;
      demora = true;
      await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
      await rodar(t);
      const velha = (await linha(t, 'ifood')).externo_id;
      expect(velha).toMatch(/^int-/);

      await mudar(gestor);
      await rodar(t);
      const meio = await linha(t, 'ifood');
      expect({ caso, ...meio }).toMatchObject({ caso, externo_situacao: null, externo_erro: IFOOD_AINDA_MOSTRA_A_ANTERIOR });
      expect(meio.externo_id).toMatch(/^tentativa:/); // a pausa pode ter ficado lá: a reabertura confere
      expect((await canalNoEstado(t, 'ifood')).pausa!.externo).toEqual({ situacao: 'pausando', erro: IFOOD_AINDA_MOSTRA_A_ANTERIOR });

      demora = false;
      await rodarDepois(t, 2);
      const nova = await linha(t, 'ifood');
      expect({ caso, ...nova }).toMatchObject({ caso, externo_situacao: 'aplicada', externo_erro: null });
      expect(nova.externo_id).toMatch(/^int-/);
      expect(nova.externo_id).not.toBe(velha);
      expect(noIfood.get(segredo)).toEqual([expect.objectContaining({ id: nova.externo_id, fim: relogioDaLoja(new Date(nova.ate)) })]);
    }

    // DUAS pausas antigas do Regem lá (respostas que se perderam): sai uma por volta, e nenhuma vira "feita fora do Regem".
    const b = await loja({ comIfood: true });
    const antiga = (id: string, horas: number): PausaLa => ({
      id, inicio: relogioDaLoja(new Date()), fim: relogioDaLoja(new Date(Date.now() + horas * 3600_000)), descricao: 'Perto de fechar (pelo Regem)',
    });
    noIfood.set(b.segredo, [antiga('int-a', 4), antiga('int-b', 5)]);
    responder = (c) => {
      const la = noIfood.get(c.ligacao)?.[0];
      if (c.ferramenta !== 'interrupcao_criar' || !la) return ok(c);
      return recusa('sobreposta', { situacao: 'recusado', codigo: 'interrupcao_sobreposta', pode_repetir: false, interrupcao: { ...la, inicio: `${la.inicio}-03:00`, fim: `${la.fim}-03:00` } });
    };
    await pausas.pausar(b.gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
    await rodar(b.t);
    expect(await linha(b.t, 'ifood')).toMatchObject({ externo_situacao: null, externo_erro: IFOOD_AINDA_MOSTRA_A_ANTERIOR });
    await rodarDepois(b.t, 2);
    expect(await linha(b.t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada', externo_id: expect.stringMatching(/^int-\d+$/), externo_erro: null });
    expect(noIfood.get(b.segredo)).toHaveLength(1);
  });

  it('iFood: sem loja.escrever (ferramenta "não encontrada") = erro de permissão; recém-criada repete; a pausa que mudou no meio não grava a situação', async () => {
    const { t, gestor } = await loja({ comIfood: true });
    await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 15 } });
    responder = () => ({ erroRpc: { code: -32602, message: 'Tool interrupcao_criar not found' } });
    await rodar(t);
    expect(await linha(t, 'ifood')).toMatchObject({
      externo_situacao: 'erro',
      externo_erro: 'A chave da loja no Orzuni não tem a permissão de pausar a loja (loja.escrever).',
    });

    // recém-criada (ao remover para estender): repete
    responder = (c) => ok(c);
    await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 15 } });
    await rodar(t);
    expect((await linha(t, 'ifood')).externo_id).toMatch(/^int-/);
    responder = (c) =>
      c.ferramenta === 'interrupcao_remover'
        ? recusa('A pausa foi criada há pouco — aguarde alguns instantes para removê-la.', { situacao: 'recusado', codigo: 'interrupcao_recem_criada', pode_repetir: true })
        : ok(c);
    await pausas.estender(gestor, null, 'ifood', 10);
    await rodar(t);
    const l = await linha(t, 'ifood');
    expect(l).toMatchObject({ externo_situacao: null, externo_erro: 'A pausa foi criada há pouco — aguarde alguns instantes para removê-la.' });
    expect(l.externo_id).toMatch(/^int-/); // a pausa velha continua lá, e vai sair na próxima

    // a remoção recusada DE VEZ deixa a pausa velha lá ('erro', com o id): reabrir volta a "a fazer" e a rotina a remove
    {
      const b = await loja({ comIfood: true });
      await pausas.pausar(b.gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
      responder = (c) => ok(c);
      await rodar(b.t);
      const velha = (await linha(b.t, 'ifood')).externo_id;
      responder = (c) =>
        c.ferramenta === 'interrupcao_remover' ? recusa('O iFood recusou.', { situacao: 'recusado', codigo: 'erro_qualquer', pode_repetir: false }) : ok(c);
      await pausas.estender(b.gestor, null, 'ifood', 10);
      await rodar(b.t);
      expect(await linha(b.t, 'ifood')).toMatchObject({ externo_situacao: 'erro', externo_id: velha });
      responder = (c) => ok(c);
      chamadas = [];
      await pausas.reabrir(b.gestor, null, 'ifood');
      await rodar(b.t);
      expect(chamadas.map((c) => [c.ferramenta, c.args.interrupcao_id])).toEqual([['interrupcao_remover', velha]]);
      expect(await linha(b.t, 'ifood')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });
      responder = (c) => ok(c);
    }

    // a pausa muda ENQUANTO a chamada sai: o id do canal fica, a situação não — a volta seguinte remove e cria de novo
    expect(await rodar(t)).toBe(0); // a recusa passageira espera 1 min
    chamadas = [];
    responder = (c) => ({
      ...ok(c),
      antes: c.ferramenta === 'interrupcao_criar' ? () => pausas.estender(gestor, null, 'ifood', 10).then(() => undefined) : undefined,
    });
    await rodarDepois(t, 2);
    const meio = await linha(t, 'ifood');
    expect(meio.externo_situacao).toBeNull();
    const criado = meio.externo_id;
    expect(criado).toMatch(/^int-/);
    responder = (c) => ok(c);
    await rodar(t);
    expect(chamadas.slice(-2).map((c) => [c.ferramenta, c.args.interrupcao_id ?? null])).toEqual([
      ['interrupcao_remover', criado],
      ['interrupcao_criar', null],
    ]);
    expect(chamadas[chamadas.length - 1].args.fim).toBe(new Date((await linha(t, 'ifood')).ate).toISOString());
    expect((await linha(t, 'ifood')).externo_situacao).toBe('aplicada');
  });

  // ───────────────────────── o vínculo da 99 e a leitura que falha ─────────────────────────

  it('INT-R1-45: a 99 ligada a OUTRA loja depois da pausa — a reabertura da loja A não vai à B nem diz "reaberta"; ligada de volta, reabre', async () => {
    // O cenário do auditor (R1, 03/12): a 99 da empresa ligada à loja A; o gestor pausa a A e liga a integração à loja B pelo
    // fluxo dele ("Conectar com 99Food" com a B no topo). Antes: a reabertura pendente da A saía para a integração de AGORA
    // (a B) e a linha da A ficava "reaberta"; trocando antes da 1ª pausa, a pausa ia para a B.
    const { t, lojas, gestor, shop99 } = await loja({ com99: true, lojas: 2, loja99: 0 });
    const [A, B] = lojas;
    await pausas.pausar(gestor, A, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    expect((await q(`select unidade_id from pausa_canal where tenant_id = $1 and canal = 'food99'`, [t]))[0].unidade_id).toBe(A);
    await rodar(t);
    expect(corpos99).toEqual([{ auth_token: 'tk99-da-loja', store_status: 3, pause_reason_code: 1005, pause_time: 3 }]);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada' });

    // O gestor liga a 99 à loja B (o "Conectar com 99Food" grava a loja na integração; o token segue o mesmo).
    await food99.conectar(t, B);
    expect((await q(`select unidade_id from integracao where tenant_id = $1 and canal = '99food'`, [t]))[0].unidade_id).toBe(B);
    // A reabertura pendente da A (o "Reabrir agora" do painel da A).
    registros.length = 0;
    await pausas.reabrir(gestor, A, 'food99');
    expect(await rodar(t)).toBe(1);
    expect(corpos99).toHaveLength(1); // nada saiu: nem para a B (a integração de agora), nem como "reaberta"
    expect(await linha(t, 'food99')).toMatchObject({ ate: null, externo_situacao: 'erro', externo_erro: VINCULO_DA_99_MUDOU_NA_REABERTURA });
    // a pendência identificada: a marca guarda a loja da 99 onde a pausa ficou
    expect((await linha(t, 'food99')).externo_id).toBe(marca(shop99, 3));
    expect(registros.find((r) => r.acao === 'canal_recusou_a_pausa')?.detalhe).toMatchObject({ canal: 'food99', nota: 'vinculo_da_99_mudou' });
    // O painel da loja A mostra a recusa com o motivo (a 99 agora é da B: não dá para pausar a A daqui).
    const naA = await canalNoEstado(t, 'food99', A);
    expect(naA).toMatchObject({ disponivel: false, motivo: 'A 99 desta empresa é de outra loja.' });
    expect(naA.reabertura).toEqual({ situacao: 'erro', erro: VINCULO_DA_99_MUDOU_NA_REABERTURA });
    expect(await rodar(t)).toBe(0); // não martela

    // O gestor liga a 99 de volta à A: o mesmo "Reabrir agora" reabre — na loja da 99 onde a pausa ficou.
    await food99.conectar(t, A);
    await pausas.reabrir(gestor, A, 'food99');
    await rodar(t);
    expect(corpos99).toHaveLength(2);
    expect(corpos99[1]).toEqual({ auth_token: 'tk99-da-loja', store_status: 1 });
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
  });

  it('INT-R1-45: a 99 ligada a OUTRA loja ANTES da 1ª ida à 99 — a pausa da loja A não pausa a B', async () => {
    const { t, lojas, gestor } = await loja({ com99: true, lojas: 2, loja99: 0 });
    const [A, B] = lojas;
    await pausas.pausar(gestor, A, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    await food99.conectar(t, B);
    registros.length = 0;
    await rodar(t);
    expect(corpos99).toEqual([]); // antes: a pausa saía para a 99 da integração de agora (a B)
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'erro', externo_id: null, externo_erro: VINCULO_DA_99_MUDOU_NA_PAUSA });
    expect((await canalNoEstado(t, 'food99', A)).pausa!.externo).toEqual({ situacao: 'erro', erro: VINCULO_DA_99_MUDOU_NA_PAUSA });
    expect(registros.find((r) => r.acao === 'canal_recusou_a_pausa')?.detalhe).toMatchObject({ nota: 'vinculo_da_99_mudou' });
    // Controle: a B pausa a dela normalmente (a 99 de agora).
    await pausas.pausar(gestor, B, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    await rodar(t);
    expect(corpos99).toHaveLength(1);
    expect((await q(`select externo_situacao from pausa_canal where tenant_id = $1 and unidade_id = $2`, [t, B]))[0].externo_situacao).toBe('aplicada');
  });

  it('INT-R1-45: a mesma loja ligada a OUTRA loja da 99 — a reabertura não abre a loja da 99 que o Regem não pausou; a marca antiga (sem a loja) segue pela loja do Regem', async () => {
    const { t, gestor, shop99 } = await loja({ com99: true });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 20 } });
    await rodar(t);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada' });
    // A integração passa a outra loja da 99 (o vínculo confirmado de outra loja autorizada), com o token válido.
    await q(`update integracao set merchant_id = $2 where tenant_id = $1 and canal = '99food'`, [t, `shop-outra-${randomUUID().slice(0, 6)}`]);
    await pausas.reabrir(gestor, null, 'food99');
    await rodar(t);
    expect(corpos99).toHaveLength(1); // a outra loja da 99 não recebe o "Set Store Online"
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'erro', externo_erro: VINCULO_DA_99_MUDOU_NA_REABERTURA });
    expect((await linha(t, 'food99')).externo_id).toBe(marca(shop99, 2));

    // A linha da versão anterior (a marca sem a loja da 99 e sem a loja do clique, mig 551): confere só a loja do Regem — a
    // reabertura segue como antes.
    await q(`update pausa_canal set externo_id = 'pause_time:2', loja_externa = null, loja_externa_em = null where tenant_id = $1 and canal = 'food99'`, [t]);
    await pausas.reabrir(gestor, null, 'food99');
    await rodar(t);
    expect(corpos99[corpos99.length - 1]).toEqual({ auth_token: 'tk99-da-loja', store_status: 1 });
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });
  });

  it('INT-R1-55: a leitura que FALHA (a integração da 99, as ligações do Orzuni) é "não li" com o motivo — a pausa recusa com 503 sem gravar e a nova consulta vale', async () => {
    // O cenário do auditor: sem integração × com a leitura da 99 e a do Orzuni falhando de passagem davam o MESMO resultado
    // (disponível falso, motivo nulo) e a pausa dizia "não está ligada".
    const sem = await loja();
    const semNada = await nosCanais.canaisExternos(sem.t, sem.lojas[0]);
    expect(semNada.food99).toEqual({ disponivel: false, unidadeId: null, motivo: null });
    expect(semNada.ifood).toEqual({ disponivel: false, unidadeId: null, motivo: null });

    const { t, lojas, gestor, shop99 } = await loja({ com99: true, comIfood: true });
    const lerIntegracao = food99.integracaoDoTenant.bind(food99);
    const lerLigacoes = orzuni.lojasLigadas.bind(orzuni);
    food99.integracaoDoTenant = async () => {
      throw new Error('o banco não respondeu');
    };
    orzuni.lojasLigadas = async () => {
      throw new Error('o banco não respondeu');
    };
    try {
      const falhou = await nosCanais.canaisExternos(t, lojas[0]);
      expect(falhou.food99).toEqual({ disponivel: false, unidadeId: null, motivo: NAO_LI_A_99, naoLido: true });
      expect(falhou.ifood).toEqual({ disponivel: false, unidadeId: null, motivo: NAO_LI_O_IFOOD, naoLido: true });
      // o painel leva o "não li" ao diálogo
      expect(await canalNoEstado(t, 'food99', lojas[0])).toMatchObject({ disponivel: false, motivo: NAO_LI_A_99, naoLido: true });
      // a pausa não vira "a integração está desligada": 503 com o motivo, e nada gravado
      const recusa = pausas.pausar(gestor, lojas[0], { canais: ['cardapio', 'food99'], motivo: 'pedidos', tempo: { minutos: 30 }, tempo99: { minutos: 10 } });
      await expect(recusa).rejects.toMatchObject({ status: 503, message: NAO_LI_A_99 });
      await expect(pausas.pausar(gestor, lojas[0], { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } })).rejects.toMatchObject({
        status: 503,
        message: NAO_LI_O_IFOOD,
      });
      expect(await q(`select 1 from pausa_canal where tenant_id = $1`, [t])).toEqual([]);
      // a rota da loja leva o "não li" ao servidor da loja
      expect((await nosCanais.canaisExternosParaALoja(t, lojas[0], null)).food99).toMatchObject({ naoLido: true, motivo: NAO_LI_A_99 });
    } finally {
      food99.integracaoDoTenant = lerIntegracao;
      orzuni.lojasLigadas = lerLigacoes;
    }
    // A nova consulta (o "Tentar de novo"): os dois de volta.
    const deNovo = await nosCanais.canaisExternos(t, lojas[0]);
    // (com a loja da 99 de agora, que a pausa grava com a intenção — mig 551)
    expect(deNovo.food99).toEqual({ disponivel: true, unidadeId: null, motivo: null, lojaExterna: lojaDa99NaMarca(shop99) });
    expect(deNovo.ifood).toEqual({ disponivel: true, unidadeId: lojas[0], motivo: null });
    await pausas.pausar(gestor, lojas[0], { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    expect((await linha(t, 'food99')).externo_situacao).toBeNull();
  });

  // ───────────────────────── rodada 2: a loja da 99 do clique e o relógio de cada linha ─────────────────────────

  const loja99Gravada = async (t: string) =>
    (await q(`select loja_externa, loja_externa_em, pausado_em from pausa_canal where tenant_id = $1 and canal = 'food99'`, [t]))[0];

  it('INT-R1-45 (rodada 2): a loja da 99 troca entre o CLIQUE e a 1ª ida (mesma loja do Regem) — a pausa não sai com o token da loja nova e, ao vencer, não a reabre', async () => {
    // O cenário do auditor (R2, 04/12): a mesma loja do Regem ligada à loja A da 99; pausa agendada; antes do 1º envio a
    // ligação é salva com a loja B. Antes (#1631): sem a marca ainda, só a loja do Regem se conferia — a pausa saiu com o
    // token da B e, ao vencer, reabriu a B.
    const { t, gestor, shop99 } = await loja({ com99: true });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 20 } });
    // antes da 1ª ida, a integração passa à loja B da 99 (o mesmo token válido; a mesma loja do Regem)
    await q(`update integracao set merchant_id = $2 where tenant_id = $1 and canal = '99food'`, [t, `shop-B-${randomUUID().slice(0, 6)}`]);
    registros.length = 0;
    expect(await rodar(t)).toBe(1);
    expect(corpos99).toEqual([]); // a loja B não recebe a pausa da A
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'erro', externo_id: null, externo_erro: VINCULO_DA_99_MUDOU_NA_PAUSA });
    // o clique guardou a loja da 99 ligada QUANDO a pessoa pausou (a A), amarrada ao `pausado_em` da intenção
    const g = await loja99Gravada(t);
    expect(g.loja_externa).toBe(lojaDa99NaMarca(shop99));
    expect(new Date(g.loja_externa_em).getTime()).toBe(new Date(g.pausado_em).getTime());
    expect(registros.find((r) => r.acao === 'canal_recusou_a_pausa')?.detalhe).toMatchObject({ nota: 'vinculo_da_99_mudou' });
    // ao vencer (ou reabrir à mão): nada vai à B — a 99 nunca foi pausada pelo Regem
    await q(`update pausa_canal set ate = now() - interval '1 second' where tenant_id = $1`, [t]);
    await pausas.reabrir(gestor, null, 'food99');
    await rodar(t);
    expect(corpos99).toEqual([]);
    // controle: pausar de novo com a B ligada grava a B e vai à B
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    await rodar(t);
    expect(corpos99).toHaveLength(1);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada' });
  });

  it('INT-R1-45 (rodada 2): a pausa ANTIGA, sem a loja do clique (ou mudada por um servidor sem a 551), segue a regra de antes — a loja do Regem e a marca', async () => {
    const { t, gestor } = await loja({ com99: true });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 20 } });
    // a linha de antes da 551: sem a loja
    await q(`update pausa_canal set loja_externa = null, loja_externa_em = null where tenant_id = $1`, [t]);
    await rodar(t);
    expect(corpos99).toHaveLength(1);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada' });
    // pausada de novo por um servidor de loja sem a 551: o `pausado_em` mudou e a loja ficou velha — não vale (não bloqueia)
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'cozinha', tempo99: { minutos: 30 } });
    await q(`update pausa_canal set loja_externa = $2, pausado_em = pausado_em + interval '1 second' where tenant_id = $1`, [t, 'ffffffffffffffff']);
    await rodar(t);
    expect(corpos99).toHaveLength(2);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada' });
  });

  it('INT-R1-45 (rodada 2): o servidor da loja grava a loja da 99 que a nuvem informou com a intenção', async () => {
    const { t, lojas, gestor } = await loja();
    process.env.EDGE_MODE = 'true';
    process.env.CLOUD_API = 'https://nuvem.exemplo.test/api/v1';
    process.env.SYNC_TOKEN = 'token-do-servidor';
    try {
      const naLoja = new PausaDoCanalService(db, auditoria, nosCanais);
      const resumo = lojaDa99NaMarca('shop-da-nuvem');
      naLoja.buscar = (async () =>
        json(200, {
          tenantId: t,
          ifood: { disponivel: false, unidadeId: null, motivo: null },
          food99: { disponivel: true, unidadeId: lojas[0], motivo: null, lojaExterna: resumo },
        })) as typeof fetch;
      await naLoja.pausar(gestor, lojas[0], { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
      const g = await loja99Gravada(t);
      expect(g.loja_externa).toBe(resumo);
      expect(new Date(g.loja_externa_em).getTime()).toBe(new Date(g.pausado_em).getTime());
      // a nuvem que manda lixo no lugar do resumo: nula (a regra de antes), nunca o texto que veio
      const lixo = new PausaDoCanalService(db, auditoria, nosCanais);
      lixo.buscar = (async () =>
        json(200, { tenantId: t, ifood: { disponivel: false }, food99: { disponivel: true, unidadeId: lojas[0], motivo: null, lojaExterna: 'shop-real-123' } })) as typeof fetch;
      await lixo.pausar(gestor, lojas[0], { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 20 } });
      expect((await loja99Gravada(t)).loja_externa).toBeNull();
    } finally {
      delete process.env.EDGE_MODE;
    }
  });

  it('INT-R1-62: a pausa da 99 que VENCE enquanto o iFood do mesmo lote responde não é iniciada — o relógio é o de cada linha', async () => {
    // O cenário do auditor: iFood e 99 na mesma loja; a pausa da 99 vence em 4 s; o envio do iFood dura 6 s no relógio
    // simulado. Antes: a hora do INÍCIO do lote valia para todas as linhas e o fechamento da 99 saía 2 s depois do fim.
    const { t, lojas, gestor } = await loja({ com99: true, comIfood: true });
    await pausas.pausar(gestor, lojas[0], { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
    await pausas.pausar(gestor, lojas[0], { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    const t0 = Date.now();
    let passou = 0;
    const relogio = () => new Date(t0 + passou);
    // a 99 vence em 4 s (a linha do iFood fica primeiro no lote: `updated_at` mais antigo)
    await q(`update pausa_canal set ate = $2::timestamptz, modalidade_ate = $2::timestamptz where tenant_id = $1 and canal = 'food99'`, [t, new Date(t0 + 4000).toISOString()]);
    responder = (c) => ({ ...ok(c), antes: async () => void (passou += 6000) }); // o iFood leva 6 s
    expect(await nosCanais.processar({ tenantIds: [t], relogio })).toBe(2);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['interrupcao_criar']);
    expect(corpos99).toEqual([]); // nenhum fechamento da 99 depois do fim
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null }); // reconciliada: nada a reabrir
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada' });
    // e a conferência logo antes do envio: o prazo vencido na própria ida à 99 não manda o `setStatus`
    const r = await food99.situacaoDaLoja(t, { pausar: { pauseTime: 1, motivo: 1005 } }, undefined, { ate: new Date(t0), relogio });
    expect(r).toMatchObject({ ok: false, venceu: true });
    expect(corpos99).toEqual([]);
  });

  // ───────────────────────── INT-R1-72: a resposta da pausa que se perdeu ─────────────────────────

  /**
   * A pausa da 99 cuja resposta não chegou (INT-R1-72): a 99 recebe o `setStatus` (o corpo fica em `corpos99`) e a conexão cai
   * antes da resposta. `saiuEm` = quando saiu (o detalhe da loja mostra o fim que a 99 daria a partir daí).
   */
  async function pausa99Perdida(minutos = 30) {
    const l = await loja({ com99: true });
    await pausas.pausar(l.gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos } });
    let saiuEm = 0;
    resposta99 = () => {
      saiuEm = Date.now();
      throw new Error('a conexão caiu antes da resposta da 99');
    };
    await rodar(l.t);
    resposta99 = () => ({ errno: 0, errmsg: 'ok', data: {} });
    return { ...l, saiuEm };
  }
  /** O detalhe da loja da 99 pausada até `fimMs` (`store_unavailable_end_time` em segundos — doc 1943, `situacao-99.ts`). */
  const pausadaAte = (fimMs: number) => () => ({
    errno: 0,
    errmsg: 'ok',
    data: { biz_status: 1, sub_biz_status: 2, store_unavailable_end_time: Math.round(fimMs / 1000) },
  });
  const ULTIMO_FECHAMENTO = { auth_token: 'tk99-da-loja', store_status: 3, pause_reason_code: 1005, pause_time: 3 };

  it('INT-R1-72: a 99 aplicou a pausa e a resposta se perdeu; reaberta 10 s depois — o Regem confere o detalhe da loja e manda o "Set Store Online" (antes: "reaberta" sem mandar nada, com a 99 pausada)', async () => {
    // O cenário do auditor: a 99 recebe o fechamento e a resposta se perde (a conexão cai); o gestor reabre 10 s depois. Antes,
    // a falha sem resposta não deixava marca — igual à pausa que nunca saiu — e a reabertura gravava "reaberta" sem mandar o
    // `store_status` 1: a loja ficava pausada na 99 por 30 min e o painel dizia que estava aberta.
    const { t, gestor, saiuEm } = await pausa99Perdida(30);
    expect(corpos99).toEqual([ULTIMO_FECHAMENTO]);
    const l = await linha(t, 'food99');
    expect(l).toMatchObject({ externo_situacao: null, externo_erro: 'A 99 não respondeu agora — o Regem tenta de novo.' });
    expect(l.externo_id).toMatch(/^tentativa:\d+:\d+:3@[0-9a-f]{16}$/); // a tentativa durável: a pausa pode estar na 99
    expect((await canalNoEstado(t, 'food99')).pausa!.externo).toEqual({ situacao: 'pausando', erro: 'A 99 não respondeu agora — o Regem tenta de novo.' });

    // 10 s depois o gestor reabre: o painel diz "conferindo" (antes: nenhuma reabertura a mostrar — o canal parecia aberto).
    const resposta = (await pausas.reabrir(gestor, null, 'food99')).canais.find((c) => c.canal === 'food99')!;
    expect(resposta).toMatchObject({ pausa: null, reabertura: { situacao: 'conferindo', erro: null } });

    // A 99 mostra a loja pausada com o fim que a tentativa daria (30 min a partir do envio): é a do Regem — reabre.
    detalhe99 = pausadaAte(saiuEm + 30 * 60_000 + 5_000);
    registros.length = 0;
    expect(await rodar(t)).toBe(1);
    expect(leituras99).toEqual(['tk99-da-loja']);
    expect(corpos99).toEqual([ULTIMO_FECHAMENTO, { auth_token: 'tk99-da-loja', store_status: 1 }]);
    expect(await linha(t, 'food99')).toMatchObject({ ate: null, externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
    expect((await canalNoEstado(t, 'food99')).reabertura).toEqual({ situacao: 'reaberta', erro: null });
    expect(registros.find((r) => r.acao === 'reabriu_no_canal')?.detalhe).toMatchObject({ canal: 'food99', nota: 'tentativa_conferida' });
    expect(await rodar(t)).toBe(0);

    // Controle: com a resposta entregue, a reabertura vai direto, sem ler o detalhe (a marca de sempre).
    const b = await loja({ com99: true });
    await pausas.pausar(b.gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    await rodar(b.t);
    expect(await linha(b.t, 'food99')).toMatchObject({ externo_situacao: 'aplicada', externo_id: marca(b.shop99, 3) });
    leituras99 = [];
    await pausas.reabrir(b.gestor, null, 'food99');
    await rodar(b.t);
    expect(leituras99).toEqual([]);
    expect(corpos99[corpos99.length - 1]).toEqual({ auth_token: 'tk99-da-loja', store_status: 1 });
    expect(await linha(b.t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });
  });

  it.each([
    ['aberta, dentro do tempo de a 99 aplicar', { sub_biz_status: 1 }, CONFERIR_AINDA_NAO_APARECE],
    ['fora do horário, dentro do tempo de a 99 aplicar', { sub_biz_status: 5 }, CONFERIR_AINDA_NAO_APARECE],
    ['pausada com OUTRO fim (a pausa do app da 99)', 'outro-fim', CONFERIR_99_PAUSADA_COM_OUTRO_FIM],
    ['pausada sem o fim', { sub_biz_status: 2 }, CONFERIR_99_PAUSADA_SEM_CONFIRMAR],
    ['desconectada', { sub_biz_status: 4 }, conferirComALoja99('desconectada')],
    ['bloqueada', { sub_biz_status: 6 }, conferirComALoja99('bloqueada')],
    ['sem entregador', { sub_biz_status: 7 }, conferirComALoja99('sem_entregador')],
    ['a leitura que cai', 'cai', CONFERIR_NAO_LEU_A_99],
    ['a leitura recusada (errno)', 'errno', CONFERIR_NAO_LEU_A_99],
    ['o detalhe sem situação reconhecível', {}, CONFERIR_NAO_LEU_A_99],
  ] as [string, any, string][])('INT-R1-72: a 99 — %s: nada sai e o painel segue "conferindo" com o motivo, nunca "reaberta"', async (_nome, dado, motivo) => {
    const { t, gestor, saiuEm } = await pausa99Perdida(30);
    detalhe99 =
      dado === 'outro-fim'
        ? pausadaAte(saiuEm + 2 * 3600_000)
        : dado === 'cai'
          ? () => {
              throw new Error('a leitura caiu');
            }
          : dado === 'errno'
            ? () => ({ errno: 10001, errmsg: 'System error' })
            : () => ({ errno: 0, errmsg: 'ok', data: dado });
    await pausas.reabrir(gestor, null, 'food99');
    expect(await rodar(t)).toBe(1);
    expect(leituras99).toHaveLength(1);
    expect(corpos99).toEqual([ULTIMO_FECHAMENTO]); // nenhum "Set Store Online" ao que pode não ser do Regem
    const l = await linha(t, 'food99');
    expect(l).toMatchObject({ ate: null, externo_situacao: null, externo_erro: motivo });
    expect(l.externo_id).toMatch(/^tentativa:/);
    expect((await canalNoEstado(t, 'food99')).reabertura).toEqual({ situacao: 'conferindo', erro: motivo });
    expect(await rodar(t)).toBe(0); // confere de novo depois de 1 min, sem martelar
  });

  it('INT-R1-72: a 99 — a tentativa que não ficou termina "reaberta" sem comando; fechada à mão é a recusa; a série vencida termina sem ler; ligada a outra loja, nada é lido', async () => {
    // Aberta passado o tempo de a 99 aplicar: a pausa do Regem não está lá — nada a reabrir.
    {
      const { t, gestor } = await pausa99Perdida(30);
      const n = corpos99.length;
      await pausas.reabrir(gestor, null, 'food99');
      await rodar(t);
      expect((await linha(t, 'food99')).externo_erro).toBe(CONFERIR_AINDA_NAO_APARECE);
      registros.length = 0;
      await rodarDepois(t, 3);
      expect(corpos99).toHaveLength(n);
      expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
      expect(registros.find((r) => r.acao === 'reabriu_no_canal')?.detalhe).toMatchObject({ nota: 'tentativa_nao_ficou' });
    }
    // Fora do horário na 99 passado o tempo de aplicar: a 99 segue o horário dela e abre sozinha (ERR-1255) — reaberta.
    {
      const { t, gestor } = await pausa99Perdida(30);
      const n = corpos99.length;
      detalhe99 = () => ({ errno: 0, errmsg: 'ok', data: { sub_biz_status: 5 } });
      await pausas.reabrir(gestor, null, 'food99');
      registros.length = 0;
      await rodarDepois(t, 3);
      expect(corpos99).toHaveLength(n);
      expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });
      expect(registros.find((r) => r.acao === 'reabriu_no_canal')?.detalhe).toMatchObject({ nota: 'fora_do_horario_na_99' });
    }
    // Fechada à mão no app da 99: pela regra da 99 só reabre por lá — a recusa de vez, com a tentativa (o "Reabrir agora" confere de novo).
    {
      const { t, gestor } = await pausa99Perdida(30);
      const n = corpos99.length;
      detalhe99 = () => ({ errno: 0, errmsg: 'ok', data: { biz_status: 2, sub_biz_status: 3 } });
      await pausas.reabrir(gestor, null, 'food99');
      await rodar(t);
      expect(corpos99).toHaveLength(n);
      const l = await linha(t, 'food99');
      const fechada = 'a loja está FECHADA no app da 99 e, pela regra da 99, só reabre por lá: abra a loja no app da 99.';
      expect(l).toMatchObject({ externo_situacao: 'erro', externo_erro: fechada });
      expect(l.externo_id).toMatch(/^tentativa:/);
      expect((await canalNoEstado(t, 'food99')).reabertura).toEqual({ situacao: 'erro', erro: fechada });
      expect(await rodar(t)).toBe(0);
    }
    // A pausa acabou sozinha e a série inteira já venceu (30 min + a folga): nada a conferir nem a reabrir.
    {
      const { t } = await pausa99Perdida(30);
      const n = corpos99.length;
      leituras99 = [];
      registros.length = 0;
      await rodarDepois(t, 34);
      expect(leituras99).toEqual([]);
      expect(corpos99).toHaveLength(n);
      expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });
      expect(registros.find((r) => r.acao === 'reabriu_no_canal')?.detalhe).toMatchObject({ nota: 'tentativa_ja_acabou' });
    }
    // A 99 ligada a outra loja depois da tentativa (INT-R1-45): a conferência não lê nem abre a loja nova.
    {
      const { t, gestor } = await pausa99Perdida(30);
      const n = corpos99.length;
      await q(`update integracao set merchant_id = $2 where tenant_id = $1 and canal = '99food'`, [t, `shop-outra-${randomUUID().slice(0, 6)}`]);
      leituras99 = [];
      await pausas.reabrir(gestor, null, 'food99');
      await rodar(t);
      expect(leituras99).toEqual([]);
      expect(corpos99).toHaveLength(n);
      const l = await linha(t, 'food99');
      expect(l).toMatchObject({ externo_situacao: 'erro', externo_erro: VINCULO_DA_99_MUDOU_NA_REABERTURA });
      expect(l.externo_id).toMatch(/^tentativa:/);
    }
  });

  /**
   * O iFood de mentira COM ESTADO (INT-R1-72): `interrupcao_criar` aplica a pausa (uma por chave de idempotência, como o
   * Orzuni) e, com `perder`, a resposta não chega (as tentativas do cliente caem); `interrupcoes_listar` devolve as pausas da
   * loja (ou o que `listar` mandar); `interrupcao_remover` tira.
   */
  function ifoodComEstado(la: any[]) {
    const est: { perder: boolean; listar: null | ((c: Chamada) => ReturnType<typeof responder>) } = { perder: true, listar: null };
    let n = 0;
    responder = (c) => {
      if (c.ferramenta === 'interrupcao_criar') {
        if (!la.some((p) => p.chave === c.args.chaveIdempotencia))
          la.push({ id: `int-perdida-${++n}`, inicio: c.args.inicio, fim: c.args.fim, descricao: c.args.descricao, chave: c.args.chaveIdempotencia });
        if (!est.perder) return ok(c);
        return {
          antes: async () => {
            throw new Error('a resposta do Orzuni se perdeu no caminho');
          },
        };
      }
      if (c.ferramenta === 'interrupcoes_listar') {
        if (est.listar) return est.listar(c);
        const interrupcoes = la.map((p) => ({ id: p.id, inicio: p.inicio, fim: p.fim, descricao: p.descricao }));
        return { result: { content: [{ type: 'text', text: 'as pausas da loja' }], structuredContent: { interrupcoes } } };
      }
      if (c.ferramenta === 'interrupcao_remover') {
        const i = la.findIndex((p) => p.id === c.args.interrupcao_id);
        if (i >= 0) la.splice(i, 1);
      }
      return ok(c);
    };
    return est;
  }

  it('INT-R1-72: o iFood aplicou a pausa e a resposta se perdeu; reaberto 10 s depois — o Regem lê as pausas da loja e tira SÓ a dele; a feita no Gestor fica', async () => {
    // O cenário do auditor no iFood: `interrupcao_criar` aplicado e a resposta perdida; antes, a reabertura terminava
    // "reaberta" sem `interrupcao_remover` — a loja ficava pausada no iFood até o fim da pausa.
    const { t, gestor } = await loja({ comIfood: true });
    const doGestor = {
      id: 'int-do-gestor',
      inicio: new Date(Date.now() + 3 * 3600_000).toISOString(),
      fim: new Date(Date.now() + 4 * 3600_000).toISOString(),
      descricao: 'Reforma da cozinha',
    };
    const la: any[] = [{ ...doGestor }];
    ifoodComEstado(la);
    await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
    await rodar(t);
    // O iFood ficou com a pausa do Regem; o Regem não recebeu a resposta (as tentativas do cliente, com a mesma chave, caíram).
    expect(chamadas.length).toBeGreaterThan(0);
    expect(chamadas.every((c) => c.ferramenta === 'interrupcao_criar')).toBe(true);
    expect(new Set(chamadas.map((c) => c.args.chaveIdempotencia)).size).toBe(1);
    expect(la).toHaveLength(2);
    const nossa = la[1];
    expect(nossa.descricao).toMatch(/\(pelo Regem\)$/);
    const l = await linha(t, 'ifood');
    expect(l).toMatchObject({ externo_situacao: null, externo_erro: 'O Orzuni não respondeu agora — o Regem tenta de novo.' });
    expect(l.externo_id).toMatch(/^tentativa:\d+:\d+:-$/);

    // 10 s depois o gestor reabre: "conferindo" (antes: nenhuma reabertura a mostrar).
    chamadas = [];
    const resposta = (await pausas.reabrir(gestor, null, 'ifood')).canais.find((c) => c.canal === 'ifood')!;
    expect(resposta).toMatchObject({ pausa: null, reabertura: { situacao: 'conferindo', erro: null } });
    expect(await rodar(t)).toBe(1);
    expect(chamadas.map((c) => [c.ferramenta, c.args.interrupcao_id ?? null])).toEqual([
      ['interrupcoes_listar', null],
      ['interrupcao_remover', nossa.id],
    ]);
    expect(la).toEqual([doGestor]); // a feita no Gestor de Pedidos não se toca
    // Ainda no tempo de a chamada perdida chegar: confere mais uma vez antes de dizer "reaberta".
    expect(await linha(t, 'ifood')).toMatchObject({ ate: null, externo_situacao: null, externo_erro: CONFERIR_SAIU_CONFERE_DE_NOVO });
    expect((await canalNoEstado(t, 'ifood')).reabertura).toEqual({ situacao: 'conferindo', erro: CONFERIR_SAIU_CONFERE_DE_NOVO });

    chamadas = [];
    registros.length = 0;
    await rodarDepois(t, 3);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['interrupcoes_listar']);
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
    expect(registros.find((r) => r.acao === 'reabriu_no_canal')?.detalhe).toMatchObject({ canal: 'ifood', nota: 'tentativa_conferida' });
    expect(la).toEqual([doGestor]);
  });

  it('INT-R1-72: o iFood — a lista que não vem (o Orzuni caiu, a resposta sem a lista) deixa "conferindo" sem tocar em nada; quando vem, a pausa do Regem sai', async () => {
    const { t, gestor } = await loja({ comIfood: true });
    const la: any[] = [];
    const est = ifoodComEstado(la);
    await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
    await rodar(t);
    expect(la).toHaveLength(1);
    await pausas.reabrir(gestor, null, 'ifood');

    // O Orzuni não responde à leitura: "não li" ≠ "nenhuma pausa" (V37).
    est.listar = () => ({
      antes: async () => {
        throw new Error('o Orzuni caiu');
      },
    });
    chamadas = [];
    await rodar(t);
    expect(chamadas.length).toBeGreaterThan(0);
    expect(chamadas.every((c) => c.ferramenta === 'interrupcoes_listar')).toBe(true);
    const caiu = 'não deu para conferir no iFood se a pausa do Regem ficou lá: O Orzuni não respondeu agora — o Regem tenta de novo.';
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: null, externo_erro: caiu });
    expect((await canalNoEstado(t, 'ifood')).reabertura).toEqual({ situacao: 'conferindo', erro: caiu });
    expect(la).toHaveLength(1);

    // A resposta sem a lista também não é "nenhuma pausa".
    est.listar = () => ({ result: { content: [{ type: 'text', text: 'ok' }], structuredContent: {} } });
    await rodarDepois(t, 3);
    expect(await linha(t, 'ifood')).toMatchObject({
      externo_situacao: null,
      externo_erro: 'não deu para conferir no iFood se a pausa do Regem ficou lá: O Orzuni respondeu sem a lista de pausas — o Regem confere de novo.',
    });
    expect(la).toHaveLength(1);

    // A lista volta: a pausa do Regem sai e, passado o tempo de a chamada perdida chegar, termina na mesma volta.
    est.listar = null;
    chamadas = [];
    registros.length = 0;
    await rodarDepois(t, 5);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['interrupcoes_listar', 'interrupcao_remover']);
    expect(la).toEqual([]);
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
    expect(registros.find((r) => r.acao === 'reabriu_no_canal')?.detalhe).toMatchObject({ nota: 'tentativa_conferida' });
  });

  it('ERR-1939: a resposta se perdeu e a lista do iFood demora a mostrar a pausa — a reabertura espera a lista e tira a pausa; a que não ficou termina em 6 min', async () => {
    const semNada = () => ({ result: { content: [{ type: 'text', text: 'ok' }], structuredContent: { interrupcoes: [] } } });
    {
      const { t, gestor } = await loja({ comIfood: true });
      const la: any[] = [];
      const est = ifoodComEstado(la);
      await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
      await rodar(t);
      expect(la).toHaveLength(1);
      await pausas.reabrir(gestor, null, 'ifood');
      est.listar = semNada; // está lá, e a lista ainda não mostra
      await rodarDepois(t, 3);
      expect((await canalNoEstado(t, 'ifood')).reabertura).toEqual({ situacao: 'conferindo', erro: CONFERIR_AINDA_NAO_APARECE });
      est.listar = null;
      registros.length = 0;
      await rodarDepois(t, 5);
      expect(la).toEqual([]);
      expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
      expect(registros.find((r) => r.acao === 'reabriu_no_canal')?.detalhe).toMatchObject({ nota: 'tentativa_conferida' });
    }
    // A chamada que nunca chegou ao iFood: aos 5 min ainda confere; aos 7, não há o que reabrir.
    {
      const { t, gestor } = await loja({ comIfood: true });
      const est = ifoodComEstado([]);
      est.listar = semNada;
      await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
      await rodar(t);
      await pausas.reabrir(gestor, null, 'ifood');
      await rodarDepois(t, 5);
      expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: null, externo_erro: CONFERIR_AINDA_NAO_APARECE });
      registros.length = 0;
      await rodarDepois(t, 7);
      expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
      expect(registros.find((r) => r.acao === 'reabriu_no_canal')?.detalhe).toMatchObject({ nota: 'tentativa_nao_ficou' });
    }
  });

  // ───────────────────────── ERR-1939: a pausa que o iFood aceitou e que não valeu ─────────────────────────

  /** A volta da conferência `s` segundos depois do clique das 18:00, em uma empresa ou em várias. */
  const conferir = (t: string | string[], s: number) => {
    agoraNoIfood = () => aos(s);
    return nosCanais.conferirAplicadas({ tenantIds: [t].flat(), agora: aos(s) });
  };
  /** A loja pausada no iFood das 18:00 às 20:00, já vista pela conferência (é daí que os tempos dela contam). */
  async function pausadaAs18() {
    const l = await loja({ comIfood: true });
    await pausas.pausar(l.gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { ate: '20:00' } }, AS_18);
    await nosCanais.processar({ tenantIds: [l.t], agora: AS_18 });
    expect(await conferir(l.t, 0)).toBe(0);
    return l;
  }
  const erroDe = async (t: string, canal = 'ifood') => (await linha(t, canal)).externo_erro;
  const noPainel = async (t: string, s: number) => (await pausas.estado(t, null, aos(s))).canais.find((c) => c.canal === 'ifood')!.pausa!.externo;
  /** O detalhe de cada registro da ação, sem a hora em que a conferência viu (`em`): quem precisa dela a confere à parte. */
  const daAuditoria = (acao: string) => registros.filter((r) => r.acao === acao).map((r) => ({ ...r.detalhe, em: undefined }));
  /** Os registros, menos o de que a lista mostrou a pausa: há um por pausa, e os testes dele são à parte. */
  const semAVista = () => registros.filter((r) => r.acao !== 'pausa_no_canal_conferida');
  const ATE_AS_20 = '2026-12-24T23:00:00.000Z'; // 20:00 em São Paulo
  /** O que a loja lê quando a pausa das 18:00 às 20:00 ficou gravada das 21:00 às 23:00. */
  const FICOU_PARA_AS_21 =
    'A pausa ficou no iFood com outro horário (das 21:00 às 23:00; o certo é até 20:00): a loja pode estar recebendo pedidos lá. Feche a loja no Gestor de Pedidos do iFood.';

  it('ERR-1939: o iFood guardou a pausa das 18:00 para as 21:00 — a linha diz na hora que a loja pode estar vendendo; nada se refaz e, no fim, a pausa sai', async () => {
    hora = 'descarta';
    const { t, segredo } = await pausadaAs18();
    // O Regem manda instantes (ISO com Z): quem converte para a hora da loja é o Orzuni.
    expect(chamadas.map((c) => c.args)).toEqual([expect.objectContaining({ inicio: '2026-12-24T21:00:00.000Z', fim: ATE_AS_20 })]);
    const l = await linha(t, 'ifood');
    expect(l).toMatchObject({ externo_situacao: 'aplicada', externo_erro: FICOU_PARA_AS_21 });
    expect(await noPainel(t, 1)).toEqual({ situacao: 'aplicada', erro: FICOU_PARA_AS_21, problema: true });
    expect(problemaDaPausaNoCanal(await linhaInteira(t, 'ifood'), aos(1))).toEqual({ causa: 'outra_hora', texto: FICOU_PARA_AS_21 });
    expect(daAuditoria('pausou_no_canal')).toEqual([{ canal: 'ifood', ate: ATE_AS_20, erro: FICOU_PARA_AS_21, causa: 'outra_hora' }]);

    // A conferência acha o mesmo na lista: o texto já está lá — nem gravação nem registro a mais, e ela só lê (a loja, nem isso:
    // antes das 21:00 ela estaria aberta de qualquer jeito).
    chamadas = [];
    registros.length = 0;
    for (const s of [30, 330, 630]) expect(await conferir(t, s)).toBe(1);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['interrupcoes_listar', 'interrupcoes_listar', 'interrupcoes_listar']);
    expect(await linha(t, 'ifood')).toEqual(l); // nem o carimbo mudou
    expect(semAVista()).toEqual([]);

    // No fim, a pausa com o problema escrito sai do iFood como qualquer outra.
    chamadas = [];
    await nosCanais.processar({ tenantIds: [t], agora: aos(7200) });
    expect(chamadas.map((c) => [c.ferramenta, c.args.interrupcao_id])).toEqual([['interrupcao_remover', l.externo_id]]);
    expect(noIfood.get(segredo)).toEqual([]);
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
  });

  it('ERR-1939: com o Orzuni que devolve o próprio pedido, a pausa parece certa — e a lista do iFood a desmente em 30 s (antes, ninguém lia)', async () => {
    // A noite de 24/12/2026: "Pausado no iFood pelo Regem" no painel, e três pedidos entrando.
    hora = 'calada';
    const { t, lojas } = await pausadaAs18();
    expect(await noPainel(t, 1)).toEqual({ situacao: 'aplicada', erro: null });
    registros.length = 0;
    expect(await conferir(t, 29)).toBe(0);
    expect(await conferir(t, 30)).toBe(1);
    expect(await noPainel(t, 31)).toEqual({ situacao: 'aplicada', erro: FICOU_PARA_AS_21, problema: true });
    expect(semAVista()).toEqual([
      expect.objectContaining({
        tenantId: t,
        unidadeId: lojas[0],
        atorPerfil: 'sistema',
        acao: 'pausa_no_canal_nao_vale',
        origem: 'orzuni',
        detalhe: {
          canal: 'ifood',
          ate: ATE_AS_20,
          causa: 'outra_hora',
          erro: FICOU_PARA_AS_21,
          em: aos(30).toISOString(),
          inicioNoIfood: '2026-12-25T00:00:00.000Z', // 21:00 em São Paulo
          fimNoIfood: '2026-12-25T02:00:00.000Z',
        },
      }),
    ]);
  });

  it('ERR-1939: a pausa que no iFood só começa às 18:05 — o texto sai quando ela começa (com o registro), e a loja só se lê 3 min depois do início gravado', async () => {
    const { t, segredo } = await pausadaAs18();
    noIfood.get(segredo)![0].inicio = '2026-12-24T18:05:00';
    chamadas = [];
    registros.length = 0;
    await conferir(t, 30);
    expect(await erroDe(t)).toBe(textoDaPausaComOutraHora({ inicio: aos(300), fim: aos(7200), ate: aos(7200) }));
    await conferir(t, 330);
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada', externo_erro: null });
    expect(daAuditoria('pausa_no_canal_voltou_a_valer')).toEqual([
      { canal: 'ifood', ate: ATE_AS_20, causa: 'outra_hora', erro: null, inicioNoIfood: aos(300).toISOString(), fimNoIfood: ATE_AS_20 },
    ]);
    expect(await conferir(t, 479)).toBe(0);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['interrupcoes_listar', 'interrupcoes_listar']);
    await conferir(t, 480);
    expect(chamadas.map((c) => c.ferramenta)).toContain('loja_status_ler');
  });

  it('ERR-1939: horário certo e loja fechada no iFood — nenhum texto e nenhuma criação; lê a lista aos 30 s, a loja aos 3 min, e depois de 5 em 5; um registro só, o de que a lista a mostrou', async () => {
    const { t, lojas } = await pausadaAs18();
    const antes = await linha(t, 'ifood');
    registros.length = 0;
    const lidas: Array<[number, string[]]> = [];
    for (let s = 15; s <= 15 * 60; s += 15) {
      chamadas = [];
      await conferir(t, s); // a rotina passa a cada 15 s
      if (chamadas.length) lidas.push([s, chamadas.map((c) => c.ferramenta).sort()]);
    }
    const aLojaEALista = ['interrupcoes_listar', 'loja_status_ler'];
    expect(lidas).toEqual([
      [30, ['interrupcoes_listar']],
      [180, aLojaEALista],
      [480, aLojaEALista],
      [780, aLojaEALista],
    ]);
    expect(await linha(t, 'ifood')).toEqual(antes);
    expect(antes).toMatchObject({ externo_situacao: 'aplicada', externo_erro: null });
    const detalhe = { canal: 'ifood', ate: ATE_AS_20, em: aos(30).toISOString(), idNoIfood: antes.externo_id, inicioNoIfood: AS_18.toISOString(), fimNoIfood: ATE_AS_20 };
    expect(registros).toEqual([expect.objectContaining({ tenantId: t, unidadeId: lojas[0], acao: 'pausa_no_canal_conferida', origem: 'orzuni', detalhe })]);
  });

  it('ERR-1939: a loja ABERTA no iFood com a pausa certa — uma leitura não conclui, duas com 1 min entre elas dizem para fechar no Gestor; lida fechada, o texto sai', async () => {
    const { t } = await pausadaAs18();
    await conferir(t, 30);
    chamadas = [];
    registros.length = 0;
    lojaAberta = true;
    await conferir(t, 180);
    expect(await erroDe(t)).toBeNull(); // o iFood demora a mudar a situação da loja
    lojaAberta = false;
    await conferir(t, 240); // fechou: a conta recomeça
    lojaAberta = true;
    await conferir(t, 540);
    expect(await erroDe(t)).toBeNull();
    expect(await conferir(t, 599)).toBe(0);
    await conferir(t, 600);
    expect(await noPainel(t, 600)).toEqual({ situacao: 'aplicada', erro: PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD, problema: true });
    await conferir(t, 900); // segue aberta: o registro é um só
    const daConferencia = { canal: 'ifood', ate: ATE_AS_20, causa: 'aberta_no_canal', inicioNoIfood: AS_18.toISOString(), fimNoIfood: ATE_AS_20 };
    expect(daAuditoria('pausa_no_canal_nao_vale')).toEqual([{ ...daConferencia, erro: PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD }]);

    lojaAberta = false; // a equipe fechou a loja no Gestor
    await conferir(t, 1200);
    expect(await noPainel(t, 1200)).toEqual({ situacao: 'aplicada', erro: null });
    expect(daAuditoria('pausa_no_canal_voltou_a_valer')).toEqual([{ ...daConferencia, erro: null }]);
    expect(chamadas.map((c) => c.ferramenta)).not.toContain('interrupcao_criar');
    expect(chamadas.map((c) => c.ferramenta)).not.toContain('interrupcao_remover');
  });

  it('ERR-1939: a leitura que falha não conta, não escreve e não apaga o problema escrito — e volta em 1 min', async () => {
    const { t, segredo } = await pausadaAs18();
    registros.length = 0;
    const resposta = (s: any) => ({ result: { content: [{ type: 'text', text: 'ok' }], structuredContent: s } });
    /** Troca só a resposta de uma leitura (as outras seguem como o iFood está). */
    const trocar = (ferramenta: string, r: () => ReturnType<typeof responder>) => void (responder = (c) => (c.ferramenta === ferramenta ? r() : ok(c)));
    const cai = () => ({
      antes: async () => {
        throw new Error('o Orzuni caiu');
      },
    });

    // Sem problema escrito: a lista que cai, a que vem sem a lista e a loja sem o "aberta" não dizem nada.
    trocar('interrupcoes_listar', cai);
    expect(await conferir(t, 30)).toBe(1);
    expect(await conferir(t, 89)).toBe(0);
    trocar('interrupcoes_listar', () => resposta({}));
    expect(await conferir(t, 90)).toBe(1);
    trocar('loja_status_ler', () => resposta({ detalhe: null, status: null }));
    expect(await conferir(t, 180)).toBe(1);
    trocar('loja_status_ler', () => resposta({ status: { aberta: 'sim' } }));
    expect(await conferir(t, 240)).toBe(1);
    expect(await erroDe(t)).toBeNull();
    expect(semAVista()).toEqual([]);

    // Com a loja aberta escrita: nem a queda, nem a lista que não vem, nem a hora que não se lê a apagam.
    responder = (c) => ok(c);
    lojaAberta = true;
    await conferir(t, 300);
    await conferir(t, 360);
    expect(await erroDe(t)).toBe(PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD);
    responder = cai;
    expect(await conferir(t, 660)).toBe(1);
    trocar('loja_status_ler', () => resposta({ status: {} }));
    expect(await conferir(t, 720)).toBe(1);
    expect(await erroDe(t)).toBe(PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD);
    trocar('interrupcoes_listar', cai); // lida fechada, mesmo sem a lista: é ela que desmente o texto
    lojaAberta = false;
    expect(await conferir(t, 780)).toBe(1);
    expect(await erroDe(t)).toBeNull();

    // Com o horário errado escrito: só a lista o desmente — nem a queda dela, nem a hora que não dá para ler, nem a loja aberta.
    responder = (c) => ok(c);
    const [la] = noIfood.get(segredo)!;
    la.fim = '2026-12-24T19:00:00';
    await conferir(t, 840);
    const ateAs19 = textoDaPausaComOutraHora({ inicio: AS_18, fim: aos(3600), ate: aos(7200) });
    expect(await erroDe(t)).toBe(ateAs19);
    trocar('interrupcoes_listar', cai);
    lojaAberta = true;
    expect(await conferir(t, 1140)).toBe(1);
    expect(await conferir(t, 1200)).toBe(1); // aberta em duas leituras, mas o texto do horário já diz mais
    responder = (c) => ok(c);
    la.fim = 'amanhã';
    lojaAberta = false;
    expect(await conferir(t, 1260)).toBe(1);
    expect(await erroDe(t)).toBe(ateAs19);
    la.fim = '2026-12-24T20:00:00';
    await conferir(t, 1560);
    expect(await erroDe(t)).toBeNull();
  });

  it('ERR-1939: a pausa que sumiu da lista — a equipe reabriu no Gestor: só o texto, sem aviso e sem pausar de novo (V25); uma ausência só não conclui', async () => {
    const { t, segredo } = await pausadaAs18();
    chamadas = [];
    registros.length = 0;
    const [nossa] = noIfood.get(segredo)!.splice(0);
    await conferir(t, 30); // a lista pode atrasar: ainda não conclui
    noIfood.get(segredo)!.push(nossa);
    expect(await conferir(t, 119)).toBe(0);
    await conferir(t, 120); // estava só atrasada
    expect(await erroDe(t)).toBeNull();

    noIfood.set(segredo, []); // agora saiu de verdade
    await conferir(t, 180);
    expect(await erroDe(t)).toBeNull();
    responder = () => ({ result: { content: [{ type: 'text', text: 'ok' }], structuredContent: {} } });
    await conferir(t, 210); // a leitura que falha não é a segunda ausência
    expect(await erroDe(t)).toBeNull();
    responder = (c) => ok(c);
    await conferir(t, 270);
    expect(await noPainel(t, 270)).toEqual({ situacao: 'aplicada', erro: PAUSA_SAIU_DO_IFOOD, reaberto: true }); // sem `problema`: foi a equipe
    const l = await linhaInteira(t, 'ifood');
    expect(problemaDaPausaNoCanal(l, aos(270))).toBeNull();
    expect(pausaReabertaPelaEquipe(l)).toBe(true);
    expect(daAuditoria('pausa_no_canal_nao_vale')).toEqual([
      { canal: 'ifood', ate: ATE_AS_20, causa: 'saiu_do_canal', erro: PAUSA_SAIU_DO_IFOOD, inicioNoIfood: null, fimNoIfood: null },
    ]);
    // O Regem não pausa de novo: nem a conferência nem o envio criam nada até o fim — e aí a volta de sempre fecha a linha.
    for (const s of [570, 870, 1170]) await conferir(t, s);
    expect(await nosCanais.processar({ tenantIds: [t], agora: aos(1170) })).toBe(0);
    expect(chamadas.map((c) => c.ferramenta)).not.toContain('interrupcao_criar');
    expect(daAuditoria('pausa_no_canal_nao_vale')).toHaveLength(1);
    await nosCanais.processar({ tenantIds: [t], agora: aos(7200) });
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
  });

  it('ERR-1939: a lista do iFood demora a mostrar a pausa — até aparecer, ninguém "reabriu a loja"; depois de aparecer, sumir volta a dizer isso', async () => {
    const { t, segredo } = await pausadaAs18();
    registros.length = 0;
    lojaAberta = false; // a pausa já vale lá: só a lista está atrasada
    const [nossa] = noIfood.get(segredo)!.splice(0);
    const lidas: number[] = [];
    for (let s = 15; s <= 240; s += 15) if (await conferir(t, s)) lidas.push(s);
    expect(lidas).toEqual([30, 120, 180, 240]);
    expect(await erroDe(t)).toBeNull();
    noIfood.get(segredo)!.push(nossa); // 4 a 5 min depois, a lista mostra
    expect(await conferir(t, 300)).toBe(1);
    expect(await erroDe(t)).toBeNull();
    expect(semAVista()).toEqual([]);

    noIfood.set(segredo, []); // agora alguém a tirou
    await conferir(t, 600);
    expect(await erroDe(t)).toBeNull();
    await conferir(t, 630);
    expect(await erroDe(t)).toBe(PAUSA_SAIU_DO_IFOOD);
    expect(pausaReabertaPelaEquipe(await linhaInteira(t, 'ifood'))).toBe(true);
  });

  it('ERR-1939: a pausa que o iFood aceitou e nunca aplicou — fora da lista e com a loja aberta, avisa em 6 min; não é "a equipe reabriu", e nada se refaz', async () => {
    const { t, segredo } = await pausadaAs18();
    noIfood.set(segredo, []); // aceita, e nada ficou lá: a loja segue aberta
    chamadas = [];
    registros.length = 0;
    for (let s = 15; s <= 345; s += 15) await conferir(t, s);
    expect(await erroDe(t)).toBeNull();
    await conferir(t, 360);
    expect(await noPainel(t, 360)).toEqual({ situacao: 'aplicada', erro: PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD, problema: true });
    const l = await linhaInteira(t, 'ifood');
    expect(pausaReabertaPelaEquipe(l)).toBe(false);
    expect(problemaDaPausaNoCanal(l, aos(360))).toEqual({ causa: 'aberta_no_canal', texto: PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD });
    const daConferencia = { canal: 'ifood', ate: ATE_AS_20, causa: 'aberta_no_canal', inicioNoIfood: null, fimNoIfood: null };
    expect(daAuditoria('pausa_no_canal_nao_vale')).toEqual([{ ...daConferencia, erro: PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD }]);

    lojaAberta = false; // a equipe fechou a loja no Gestor
    await conferir(t, 660);
    expect(await erroDe(t)).toBeNull();
    expect(daAuditoria('pausa_no_canal_voltou_a_valer')).toEqual([{ ...daConferencia, erro: null }]);
    expect(new Set(chamadas.map((c) => c.ferramenta))).toEqual(new Set(['interrupcoes_listar', 'loja_status_ler'])); // só leu
  });

  // ── a API que reinicia no meio (todo deploy) ──
  const naHora = (s: PausaNosCanaisService, t: string, segundos: number) => {
    agoraNoIfood = () => aos(segundos);
    return s.conferirAplicadas({ tenantIds: [t], agora: aos(segundos) });
  };
  /** Um processo novo da API: a memória do anterior se perdeu, e o que ele registrou está no banco (a auditoria de verdade). */
  const processoNovo = (banco: any = db) => new PausaNosCanaisService(banco, food99, orzuni, new AuditoriaService(db));
  /** A linha gravada na hora simulada: o carimbo do banco é o de hoje, e a noite do teste é a de 24/12. */
  const carimbar = async (t: string, quando: Date) => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`set local regem.sync = 'on'`);
      await c.query(`update pausa_canal set updated_at = $2 where tenant_id = $1`, [t, quando]);
      await c.query('commit');
    } finally {
      c.release();
    }
  };
  const conferidas = async (t: string) =>
    (await q(`select detalhe ->> 'idNoIfood' as id from audit_log where tenant_id = $1 and acao = 'pausa_no_canal_conferida' order by created_at`, [t])).map((x) => x.id);

  it('ERR-1939: a API reinicia e a equipe tira a pausa no Gestor nesse meio tempo — a auditoria lembra que ela tinha aparecido: "alguém reabriu", nunca "a loja continua ABERTA, feche"', async () => {
    const { t, segredo } = await pausadaAs18();
    const id = (await linha(t, 'ifood')).externo_id;
    const antes = processoNovo();
    for (const s of [0, 30, 180, 480]) await naHora(antes, t, s);
    expect(await conferidas(t)).toEqual([id]); // um registro por pausa, não um por leitura
    noIfood.set(segredo, []);

    const depois = processoNovo();
    const textos: Array<string | null> = [];
    for (let s = 510; s < 630; s += 15) {
      await naHora(depois, t, s);
      textos.push(await erroDe(t));
    }
    expect(new Set(textos)).toEqual(new Set([null]));
    await naHora(depois, t, 630);
    const l = await linhaInteira(t, 'ifood');
    expect(l).toMatchObject({ externo_situacao: 'aplicada', externo_erro: PAUSA_SAIU_DO_IFOOD });
    expect(pausaReabertaPelaEquipe(l)).toBe(true);
    expect(problemaDaPausaNoCanal(l, aos(630))).toBeNull(); // não há aviso para fechar o que a equipe acabou de abrir
    const [nota] = await q(`select detalhe ->> 'causa' as causa, detalhe ->> 'em' as em from audit_log where tenant_id = $1 and acao = 'pausa_no_canal_nao_vale'`, [t]);
    expect(nota).toEqual({ causa: 'saiu_do_canal', em: aos(630).toISOString() });
  });

  it('ERR-1939: o reinício não recomeça os tempos — com a linha gravada há 5 min, lê na primeira volta e conclui 30 s depois; a pausa que continua lá não ganha outro registro', async () => {
    const { t, segredo } = await pausadaAs18();
    const antes = processoNovo();
    for (const s of [0, 30]) await naHora(antes, t, s);
    await carimbar(t, AS_18);
    const comPausa = processoNovo();
    expect(await naHora(comPausa, t, 300)).toBe(1);
    expect(await erroDe(t)).toBeNull();
    expect(await conferidas(t)).toHaveLength(1);

    noIfood.set(segredo, []);
    const depois = processoNovo();
    expect(await naHora(depois, t, 330)).toBe(1);
    expect(await erroDe(t)).toBeNull();
    expect(await naHora(depois, t, 345)).toBe(0);
    expect(await naHora(depois, t, 360)).toBe(1);
    expect(await erroDe(t)).toBe(PAUSA_SAIU_DO_IFOOD);
  });

  it('ERR-1939: a API reiniciou e a auditoria não pôde ser lida — nada se conclui da pausa fora da lista, e a pergunta se repete até a resposta vir', async () => {
    const { t, segredo } = await pausadaAs18();
    const antes = processoNovo();
    for (const s of [0, 30]) await naHora(antes, t, s);
    await carimbar(t, AS_18);
    noIfood.set(segredo, []);
    const dialeto = new PgDialect();
    let caiu = 0;
    let fora = true;
    const semAuditoria = new Proxy(db, {
      get: (alvo, nome) => {
        if (nome !== 'execute') return Reflect.get(alvo, nome);
        return async (consulta: any) => {
          if (fora && /from audit_log/.test(dialeto.sqlToQuery(consulta).sql)) {
            caiu++;
            throw new Error('a auditoria não respondeu');
          }
          return alvo.execute(consulta);
        };
      },
    });
    const depois = processoNovo(semAuditoria);
    for (let s = 300; s <= 1200; s += 15) await naHora(depois, t, s);
    expect(caiu).toBeGreaterThan(5);
    expect(await erroDe(t)).toBeNull(); // a loja está aberta lá há 15 min, e ainda não se sabe quem a abriu
    fora = false;
    for (let s = 1215; s <= 1290; s += 15) await naHora(depois, t, s);
    expect(await erroDe(t)).toBe(PAUSA_SAIU_DO_IFOOD);
  });

  it('ERR-1939: a lista para de vir com a loja aberta — da pausa que já apareceu nada se conclui (a equipe pode ter reaberto); da que nunca apareceu, a loja aberta avisa', async () => {
    const semLista = (c: Chamada) =>
      c.ferramenta === 'interrupcoes_listar'
        ? {
            antes: async () => {
              throw new Error('o Orzuni caiu');
            },
          }
        : ok(c);
    const a = await pausadaAs18();
    await conferir(a.t, 30); // apareceu
    noIfood.set(a.segredo, []); // a equipe a tirou, e a lista não chega para dizer
    responder = semLista;
    registros.length = 0;
    for (let s = 45; s <= 900; s += 15) await conferir(a.t, s);
    expect(await erroDe(a.t)).toBeNull();
    expect(registros).toEqual([]);
    responder = (c) => ok(c);
    for (let s = 915; s <= 1020; s += 15) await conferir(a.t, s);
    expect(await erroDe(a.t)).toBe(PAUSA_SAIU_DO_IFOOD);

    const b = await pausadaAs18();
    responder = semLista;
    lojaAberta = true;
    for (let s = 15; s <= 300; s += 15) await conferir(b.t, s);
    expect(await erroDe(b.t)).toBe(PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD);
  });

  it('ERR-1939: a API que reinicia sem o registro de que a pausa apareceu (a de antes desta versão) não conclui "a equipe reabriu" do que não viu; o que já estava escrito fica, sem registro novo', async () => {
    const a = await pausadaAs18();
    const b = await pausadaAs18();
    for (const s of [30, 180]) await conferir([a.t, b.t], s); // as duas na lista
    for (const x of [a, b]) noIfood.set(x.segredo, []);
    for (const s of [480, 510]) await conferir(b.t, s); // na b, a conta de antes do reinício conclui
    expect(await erroDe(b.t)).toBe(PAUSA_SAIU_DO_IFOOD);
    registros.length = 0;
    const reiniciada = new PausaNosCanaisService(db, food99, orzuni, auditoria);
    const daNova = (s: number) => {
      agoraNoIfood = () => aos(s);
      return reiniciada.conferirAplicadas({ tenantIds: [a.t, b.t], agora: aos(s) });
    };
    for (let s = 520; s < 520 + 360; s += 15) await daNova(s);
    expect(await erroDe(a.t)).toBeNull();
    await daNova(520 + 360);
    expect(await erroDe(a.t)).toBe(PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD); // a loja aberta é o que se viu: avisa
    expect(await erroDe(b.t)).toBe(PAUSA_SAIU_DO_IFOOD);
    expect(registros.map((r) => [r.tenantId, r.acao])).toEqual([[a.t, 'pausa_no_canal_nao_vale']]);
  });

  it('ERR-1939: um texto por vez, na ordem saiu da lista > outro horário > loja aberta', async () => {
    const { t, segredo } = await pausadaAs18();
    registros.length = 0;
    const [la] = noIfood.get(segredo)!;
    la.fim = '2026-12-24T23:00:00'; // só o fim ficou errado
    lojaAberta = true;
    for (const s of [30, 180, 240]) await conferir(t, s);
    expect(await erroDe(t)).toBe(textoDaPausaComOutraHora({ inicio: AS_18, fim: aos(5 * 3600), ate: aos(7200) }));
    la.fim = '2026-12-24T20:00:00'; // passou a bater, e a loja segue aberta
    await conferir(t, 540);
    expect(await erroDe(t)).toBe(PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD);
    noIfood.set(segredo, []);
    await conferir(t, 840); // fora da lista uma vez: o texto de antes fica
    expect(await erroDe(t)).toBe(PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD);
    await conferir(t, 870);
    expect(await erroDe(t)).toBe(PAUSA_SAIU_DO_IFOOD);
    expect(daAuditoria('pausa_no_canal_nao_vale').map((d) => d.causa)).toEqual(['outra_hora', 'aberta_no_canal', 'saiu_do_canal']);
  });

  it('ERR-1939: a pausa que mudou enquanto a conferência lia não é tocada; a que mudou enquanto era criada não herda o texto da outra', async () => {
    hora = 'calada';
    const { t, segredo, gestor } = await pausadaAs18();
    registros.length = 0;
    /** Algo muda na pausa entre a leitura do iFood e a resposta. */
    const noMeio = (ferramenta: string, mudar: () => Promise<unknown>) =>
      void (responder = (c) => ({ ...ok(c), antes: c.ferramenta === ferramenta ? () => mudar().then(() => undefined) : undefined }));

    noMeio('interrupcoes_listar', () => pausas.estender(gestor, null, 'ifood', 10, aos(30)));
    expect(await conferir(t, 30)).toBe(1);
    const estendida = await linha(t, 'ifood');
    expect(new Date(estendida.ate)).toEqual(aos(7800));
    expect(estendida).toMatchObject({ externo_situacao: null, externo_erro: null });
    expect(daAuditoria('pausa_no_canal_nao_vale')).toEqual([]);

    // A rotina leva a nova, e a conta recomeça com ela. Refeita no meio da leitura (já aplicada, com outro id): também não.
    responder = (c) => ok(c);
    await nosCanais.processar({ tenantIds: [t], agora: aos(31) });
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada', externo_erro: null });
    expect(noIfood.get(segredo)).toHaveLength(1); // a velha saiu
    expect(await conferir(t, 40)).toBe(0);
    expect(await conferir(t, 69)).toBe(0);
    noMeio('interrupcoes_listar', () => q(`update pausa_canal set externo_id = 'int-refeita' where tenant_id = $1`, [t]));
    expect(await conferir(t, 70)).toBe(1);
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada', externo_id: 'int-refeita', externo_erro: null });
    responder = (c) => ok(c);
    expect(await conferir(t, 75)).toBe(0); // a refeita é outra pausa: a conta recomeça nela
    // Reaberta no meio: o mesmo.
    await q(`update pausa_canal set externo_id = $2 where tenant_id = $1`, [t, noIfood.get(segredo)![0].id]);
    expect(await conferir(t, 80)).toBe(0);
    noMeio('interrupcoes_listar', () => pausas.reabrir(gestor, null, 'ifood', aos(110)));
    expect(await conferir(t, 110)).toBe(1);
    expect(await linha(t, 'ifood')).toMatchObject({ ate: null, externo_situacao: null, externo_erro: null });
    expect(daAuditoria('pausa_no_canal_nao_vale')).toEqual([]);

    // Estendida enquanto o iFood respondia com o horário errado: o texto é da pausa velha. E não é falha: a volta seguinte sai já.
    hora = 'descarta';
    const b = await loja({ comIfood: true });
    await pausas.pausar(b.gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { ate: '20:00' } }, AS_18);
    noMeio('interrupcao_criar', () => pausas.estender(b.gestor, null, 'ifood', 10, aos(1)));
    await nosCanais.processar({ tenantIds: [b.t], agora: AS_18 });
    const meio = await linha(b.t, 'ifood');
    expect(meio).toMatchObject({ externo_situacao: null, externo_erro: null });
    expect(meio.externo_id).toMatch(/^int-/); // a que ficou lá: sai na volta seguinte
    hora = 'certa';
    responder = (c) => ok(c);
    expect(await nosCanais.processar({ tenantIds: [b.t], agora: aos(2) })).toBe(1);
    expect(await linha(b.t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada', externo_erro: null });
    expect(noIfood.get(b.segredo)!.map((p) => p.fim)).toEqual(['2026-12-24T20:10:00']);
  });

  it('ERR-1939: a conferência só lê a pausa do iFood que o Regem diz aplicada e que ainda vale; a que sai da lista recomeça a conta', async () => {
    const { t } = await pausadaAs18();
    const id = (await linha(t, 'ifood')).externo_id;
    chamadas = [];
    for (const mudanca of [
      `externo_situacao = null`,
      `externo_situacao = 'erro'`,
      `externo_situacao = 'reaberta'`,
      `externo_id = null`,
      `externo_id = 'tentativa:1:2:-'`, // a resposta que se perdeu: não é id de pausa
      `canal = 'food99'`,
      `ate = null`,
    ]) {
      await q(`update pausa_canal set ${mudanca} where tenant_id = $1`, [t]);
      expect(await conferir(t, 40)).toBe(0);
      await q(`update pausa_canal set canal = 'ifood', externo_situacao = 'aplicada', externo_id = $2, ate = $3 where tenant_id = $1`, [t, id, aos(7200)]);
    }
    expect(chamadas).toEqual([]);
    expect(await conferir(t, 40)).toBe(0); // vista de novo agora
    expect(await conferir(t, 69)).toBe(0);
    expect(await conferir(t, 70)).toBe(1);
    // No último minuto e meio não lê mais: a pausa certa pode acabar lá com essa folga antes da nossa.
    expect(await conferir(t, 7200 - 91)).toBe(1);
    lojaAberta = true;
    expect(await conferir(t, 7200 - 30)).toBe(0);
    expect(await erroDe(t)).toBeNull();
  });

  it('ERR-1939: duas empresas não se misturam — cada uma pela sua ligação, e o texto e o registro só na que tem o problema', async () => {
    const certa = await pausadaAs18();
    hora = 'calada';
    const errada = await pausadaAs18();
    chamadas = [];
    registros.length = 0;
    // A volta de uma empresa não esquece a conta da outra.
    expect(await conferir(certa.t, 29)).toBe(0);
    expect(await conferir([certa.t, errada.t], 30)).toBe(2);
    expect(chamadas.map((c) => c.ligacao).sort()).toEqual([certa.segredo, errada.segredo].sort());
    expect(await erroDe(certa.t)).toBeNull();
    expect(await erroDe(errada.t)).toBe(FICOU_PARA_AS_21);
    expect(semAVista().map((r) => [r.tenantId, r.unidadeId, r.acao])).toEqual([[errada.t, errada.lojas[0], 'pausa_no_canal_nao_vale']]);
  });

  it('ERR-1939: 23 lojas pausadas — 20 por volta, a que esperou mais primeiro; nenhuma fica de fora, nem com todas as leituras falhando', async () => {
    const { t, lojas, gestor } = await loja({ comIfood: true, lojas: 23 });
    for (const [i, u] of lojas.entries()) {
      if (i) await q(`insert into orzuni_ligacao (tenant_id, unidade_id, segredo_cifrado, prefixo) values ($1, $2, $3, 'dms_lg_orzuni_teste')`, [t, u, cifrar(`dms_lg_orzuni_loja-${i}`)]);
      await pausas.pausar(gestor, u, { canais: ['ifood'], motivo: 'pedidos', tempo: { ate: '20:00' } }, AS_18);
    }
    for (let v = 0; v < 3; v++) await nosCanais.processar({ tenantIds: [t], agora: AS_18 }); // 20 por volta também no envio
    expect((await q(`select count(*)::int as n from pausa_canal where tenant_id = $1 and externo_situacao = 'aplicada'`, [t]))[0].n).toBe(23);
    expect(await conferir(t, 0)).toBe(0);
    /** Uma volta: quantas leu e quais (pela ligação, na ordem). */
    const volta = async (s: number) => {
      chamadas = [];
      const n = await conferir(t, s);
      return { n, quais: [...new Set(chamadas.map((c) => c.ligacao))] };
    };
    const primeira = await volta(30);
    expect([primeira.n, primeira.quais.length]).toEqual([20, 20]);
    // Aos 3 min todas estão vencidas, e a leitura não traz nada: as três que esperam desde os 30 s vão na frente.
    responder = () => ({ result: { content: [{ type: 'text', text: 'ok' }], structuredContent: {} } });
    const segunda = await volta(180);
    expect(segunda.n).toBe(20);
    expect(segunda.quais.slice(0, 3).filter((x) => primeira.quais.includes(x))).toEqual([]);
    const terceira = await volta(195);
    expect(terceira.n).toBe(3);
    expect(new Set([...segunda.quais, ...terceira.quais]).size).toBe(23);
    expect((await volta(239)).n).toBe(0); // a que falhou espera 1 min
    expect((await volta(240)).n).toBe(20);
    expect((await q(`select count(*)::int as n from pausa_canal where tenant_id = $1 and externo_situacao = 'aplicada' and externo_erro is null`, [t]))[0].n).toBe(23);
  });

  it('ERR-1939: a leitura presa não segura o envio da outra pausa, e as voltas da conferência não se acumulam', async () => {
    const a = await pausadaAs18();
    const b = await loja({ comIfood: true });
    await pausas.pausar(b.gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 60 } }, AS_18);
    chamadas = [];
    let soltar!: () => void;
    const presa = new Promise<void>((r) => (soltar = r));
    responder = (c) => ({ ...ok(c), antes: c.ligacao === a.segredo ? () => presa : undefined });
    const volta = conferir(a.t, 30);
    try {
      for (let i = 0; i < 1000 && !chamadas.length; i++) await new Promise((r) => setTimeout(r, 5));
      expect(chamadas.map((c) => c.ferramenta)).toEqual(['interrupcoes_listar']); // a de `a`, esperando a resposta
      expect(await conferir(a.t, 45)).toBe(0);
      expect(await nosCanais.processar({ tenantIds: [b.t], agora: aos(45) })).toBe(1);
      expect(await linha(b.t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada' });
    } finally {
      soltar(); // senão a volta presa seguraria os testes seguintes
    }
    expect(await volta).toBe(1);
    expect(await conferir(a.t, 180)).toBe(1); // solta, a volta seguinte roda
  });

  it('ERR-1939: a conferência nunca rejeita (V3) — o banco que cai, a leitura que lança e a auditoria que falha não derrubam a volta nem as outras lojas', async () => {
    const semBanco = { execute: async () => Promise.reject(new Error('o banco caiu')) };
    const quebrado = new PausaNosCanaisService(semBanco as any, food99, orzuni, auditoria);
    expect(await quebrado.conferirAplicadas({ tenantIds: [randomUUID()] })).toBe(0);
    (quebrado as any).db = db; // o banco voltou: a guarda não ficou presa
    hora = 'calada';
    const a = await pausadaAs18();
    const b = await pausadaAs18();
    expect(await quebrado.conferirAplicadas({ tenantIds: [a.t], agora: aos(0) })).toBe(0);
    expect(await quebrado.conferirAplicadas({ tenantIds: [a.t], agora: aos(30) })).toBe(1);
    expect(await erroDe(a.t)).toBe(FICOU_PARA_AS_21);
    await q(`update pausa_canal set externo_erro = null where tenant_id = $1`, [a.t]);

    const ler = orzuni.pausasDaLoja.bind(orzuni);
    const registrar = auditoria.registrar;
    orzuni.pausasDaLoja = async (t, u) => (t === a.t ? Promise.reject(new Error('a leitura lançou')) : ler(t, u));
    auditoria.registrar = async () => Promise.reject(new Error('a auditoria caiu'));
    try {
      expect(await conferir([a.t, b.t], 30)).toBe(2);
    } finally {
      orzuni.pausasDaLoja = ler;
      auditoria.registrar = registrar;
    }
    expect(await erroDe(a.t)).toBeNull();
    expect(await erroDe(b.t)).toBe(FICOU_PARA_AS_21); // gravado, com ou sem o registro
    expect(await conferir(a.t, 89)).toBe(0);
    expect(await conferir(a.t, 90)).toBe(1); // a que falhou volta em 1 min
    expect(await erroDe(a.t)).toBe(FICOU_PARA_AS_21);
  });

  it('ERR-1939: a conferência é só da nuvem, e vai pela mesma rotina de 15 s do envio', async () => {
    const { t } = await pausadaAs18();
    chamadas = [];
    try {
      process.env.EDGE_MODE = 'true';
      expect(await conferir(t, 30)).toBe(0);
    } finally {
      delete process.env.EDGE_MODE;
    }
    expect(chamadas).toEqual([]);

    const daRotina = new PausaNosCanaisService(db, food99, orzuni, auditoria);
    const feitas: string[] = [];
    daRotina.acordar = async () => void feitas.push('envio');
    daRotina.conferirAplicadas = async () => feitas.push('conferência');
    const ambiente = process.env.NODE_ENV;
    try {
      daRotina.rotina();
      expect(feitas).toEqual([]); // nos testes ela não corre sozinha
      process.env.NODE_ENV = 'production';
      daRotina.rotina();
      expect(feitas).toEqual(['envio', 'conferência']);
      process.env.EDGE_MODE = 'true';
      daRotina.rotina();
      expect(feitas).toHaveLength(2);
    } finally {
      process.env.NODE_ENV = ambiente;
      delete process.env.EDGE_MODE;
    }
  });

  // ───────────────────────── ERR-1939: a hora que o iFood devolve ─────────────────────────

  it('ERR-1939: o Orzuni devolve instantes — com deslocamento, com Z ou sem fuso (a hora da loja); o que não dá para ler é nulo, e só o booleano diz se confere', async () => {
    const { t, lojas } = await loja({ comIfood: true });
    const pedido = { inicio: AS_18, fim: aos(7200), descricao: 'x (pelo Regem)' };
    const criar = (chave: string) => orzuni.criar(t, lojas[0], { ...pedido, chave: [chave] });
    const certo = { inicio: AS_18.toISOString(), fim: ATE_AS_20 };
    expect(await criar('certa')).toEqual({ ok: true, id: expect.stringMatching(/^int-/), ...certo, confere: true });
    hora = 'descarta';
    expect(await criar('descarta')).toMatchObject({ ok: true, inicio: '2026-12-25T00:00:00.000Z', fim: '2026-12-25T02:00:00.000Z', confere: false });
    hora = 'calada';
    expect(await criar('calada')).toMatchObject({ ok: true, ...certo, confere: null }); // o eco: não se sabe
    const vem = (s: any) => void (responder = (c) => (c.ferramenta === 'loja_status_ler' ? ok(c) : { result: { content: [{ type: 'text', text: 'ok' }], structuredContent: s } }));
    vem({ interrupcao_id: 7, inicio: '2026-12-24 18:00', fim: '2026-02-30T20:00:00', confere: 'true' });
    expect(await criar('estranha')).toEqual({ ok: true, id: '7', inicio: null, fim: null, confere: null });

    vem({
      interrupcoes: [
        { id: 1, inicio: '2026-12-24T18:00:00-03:00', fim: '2026-12-24T20:00:00', descricao: 'com e sem o fuso' },
        { id: 'b', inicio: '2026-12-24T21:00:00Z', fim: 'amanhã', descricao: null },
      ],
    });
    const lidas = [
      { id: '1', ...certo, descricao: 'com e sem o fuso' },
      { id: 'b', inicio: certo.inicio, fim: null, descricao: null },
    ];
    expect(await orzuni.pausasDaLoja(t, lojas[0])).toEqual({ ok: true, pausas: lidas });
    expect((await orzuni.situacaoAgora(t, lojas[0]))!.pausas).toEqual([{ ...lidas[0], id: 1 }, lidas[1]]);
    responder = () =>
      recusa('sobreposta', { codigo: 'interrupcao_sobreposta', interrupcao: { id: 'x', inicio: '2026-12-24T18:00:00', fim: '2026-12-24T20:00:00-0300', descricao: null } });
    expect(await criar('sobreposta')).toMatchObject({ ok: false, repetir: false, sobreposta: { id: 'x', ...certo, descricao: null } });
    // Sem dizer QUAL pausa já vale lá, não se sabe se ela segura a loja: incerto, e a rotina tenta de novo.
    for (const interrupcao of [undefined, null, {}, { inicio: '2026-12-24T18:00:00' }]) {
      responder = () => recusa('sobreposta', { codigo: 'interrupcao_sobreposta', pode_repetir: false, interrupcao });
      expect(await criar('sobreposta')).toEqual({ ok: false, repetir: true, erro: expect.stringContaining('não mostrou qual') });
    }
  });

  it('ERR-1939: a pausa do Regem que já está no iFood, lida sem o fuso — com o mesmo fim é adotada; a que só começa às 18:30 deixaria a loja aberta até lá: sai, e entra a nova', async () => {
    // A nuvem roda em UTC: lida por `Date.parse`, a hora da loja errava 3 horas, e a pausa certa era tirada e refeita.
    for (const [inicio, foi] of [
      ['2026-12-24T17:59:40', ['interrupcao_criar']],
      ['2026-12-24T18:30:00', ['interrupcao_criar', 'interrupcao_remover', 'interrupcao_criar']],
    ] as const) {
      const { t, gestor } = await loja({ comIfood: true });
      let primeira = true;
      responder = (c) => {
        if (c.ferramenta !== 'interrupcao_criar' || !primeira) return ok(c);
        primeira = false;
        return recusa('sobreposta', {
          situacao: 'recusado', codigo: 'interrupcao_sobreposta', pode_repetir: false,
          interrupcao: { id: 'int-nossa', inicio, fim: '2026-12-24T20:00:00', descricao: 'Estamos com muitos pedidos agora (pelo Regem)' },
        });
      };
      chamadas = [];
      await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { ate: '20:00' } }, AS_18);
      await nosCanais.processar({ tenantIds: [t], agora: AS_18 });
      expect(chamadas.map((c) => c.ferramenta)).toEqual(foi);
      const l = await linha(t, 'ifood');
      expect(l).toMatchObject({ externo_situacao: 'aplicada', externo_erro: null });
      expect(l.externo_id === 'int-nossa').toBe(foi.length === 1);
    }
  });

  it('ERR-1939: a reabertura que confere a lista sem o fuso tira a pausa do Regem que ficou no iFood (em UTC, ela parecia já ter acabado)', async () => {
    const { t, gestor } = await loja({ comIfood: true });
    const la: any[] = [];
    const est = ifoodComEstado(la);
    await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
    await rodar(t); // a resposta se perde (INT-R1-72)
    est.listar = () => {
      const interrupcoes = la.map((p) => ({ id: p.id, inicio: relogioDaLoja(new Date(p.inicio)), fim: relogioDaLoja(new Date(p.fim)), descricao: p.descricao }));
      return { result: { content: [{ type: 'text', text: 'as pausas da loja' }], structuredContent: { interrupcoes } } };
    };
    await pausas.reabrir(gestor, null, 'ifood');
    chamadas = [];
    await rodar(t);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['interrupcoes_listar', 'interrupcao_remover']);
    expect(la).toEqual([]);
  });

  // ───────────────────────── ERR-1939: o canal que não confirma a pausa ─────────────────────────

  /** A loja que pausou a 99 por 30 min, com a 99 respondendo sempre `errno` (em 24/12/2026, por mais de 4 horas). */
  async function a99SemConfirmar(errno = 10102) {
    const l = await loja({ com99: true });
    resposta99 = () => ({ errno, errmsg: 'Authorization expired' });
    await pausas.pausar(l.gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    await rodar(l.t);
    return l;
  }
  const a99Mostra = (sub_biz_status: number) => () => ({ errno: 0, errmsg: 'ok', data: { sub_biz_status } });
  const POR_ENQUANTO = 'A 99 não confirmou agora (código 10102) — o Regem tenta de novo.';
  const SEM_CONFIRMAR_ABERTA =
    'A 99 não confirmou a pausa há mais de 10 minutos (código 10102) e mostra a loja ABERTA: feche a loja no app da 99 (para voltar a vender, abra a loja por lá: o Regem não reabre).';

  it('ERR-1939: a 99 há mais de 10 min sem confirmar a pausa — a linha diz o código e como a loja está lá, com um registro por texto; confirmou, o texto sai', async () => {
    const { t, shop99 } = await a99SemConfirmar();
    expect(await erroDe(t, 'food99')).toBe(POR_ENQUANTO);
    await rodarDepois(t, 9);
    expect((await canalNoEstado(t, 'food99')).pausa!.externo).toEqual({ situacao: 'pausando', erro: POR_ENQUANTO });
    expect(leituras99).toEqual([]); // a loja só se lê quando o texto depende dela
    expect(daAuditoria('canal_nao_confirmou_a_pausa')).toEqual([]);

    // Conta desde a PRIMEIRA falha, e a 99 mostra a loja aberta: pode estar entrando pedido.
    await rodarDepois(t, 11);
    expect(leituras99).toEqual(['tk99-da-loja']);
    expect((await canalNoEstado(t, 'food99')).pausa!.externo).toEqual({ situacao: 'pausando', erro: SEM_CONFIRMAR_ABERTA, problema: true });
    expect(problemaDaPausaNoCanal(await linhaInteira(t, 'food99'), new Date())).toEqual({ causa: 'sem_confirmacao', texto: SEM_CONFIRMAR_ABERTA });
    const ate = new Date((await linha(t, 'food99')).ate).toISOString();
    const registro = { canal: 'food99', ate, erro: SEM_CONFIRMAR_ABERTA, causa: 'sem_confirmacao', codigo: 10102, lojaNa99: 'aberta' };
    expect(daAuditoria('canal_nao_confirmou_a_pausa')).toEqual([registro]);
    await rodarDepois(t, 13);
    expect(corpos99).toHaveLength(4); // a rotina segue tentando pausar
    expect(daAuditoria('canal_nao_confirmou_a_pausa')).toHaveLength(1);

    // A leitura da loja que cai: nem "aberta" nem "fechada".
    detalhe99 = () => {
      throw new Error('a leitura caiu');
    };
    await rodarDepois(t, 15);
    const naoLeu =
      'A 99 não confirmou a pausa há mais de 10 minutos (código 10102): a loja pode estar recebendo pedidos lá. Feche a loja no app da 99 (para voltar a vender, abra a loja por lá: o Regem não reabre).';
    expect(await erroDe(t, 'food99')).toBe(naoLeu);
    detalhe99 = a99Mostra(1);
    await rodarDepois(t, 17); // de novo aberta: o texto volta, o registro não
    expect(await erroDe(t, 'food99')).toBe(SEM_CONFIRMAR_ABERTA);
    expect(daAuditoria('canal_nao_confirmou_a_pausa')).toEqual([registro, { canal: 'food99', ate, erro: naoLeu, causa: 'sem_confirmacao', codigo: 10102 }]);

    resposta99 = () => ({ errno: 0, errmsg: 'ok', data: {} });
    await rodarDepois(t, 19);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada', externo_id: marca(shop99, 1), externo_erro: null });
  });

  it.each([
    [2, 'pausada'],
    [3, 'fechada'],
    [4, 'desconectada'],
    [5, 'fora do horário'],
    [6, 'bloqueada'],
    [7, 'sem entregador'],
  ])('ERR-1939: a 99 sem confirmar, mas com a loja parada lá (sub_biz_status %i: %s) — não entram pedidos: o texto diz isso e não é problema; aberta, passa a ser', async (situacao, comoMostra) => {
    const { t } = await a99SemConfirmar();
    detalhe99 = a99Mostra(situacao);
    await rodarDepois(t, 11);
    const erro = `A 99 não confirmou a pausa (código 10102), mas mostra a loja ${comoMostra}: não entram pedidos por lá agora. O Regem tenta de novo.`;
    expect((await canalNoEstado(t, 'food99')).pausa!.externo).toEqual({ situacao: 'pausando', erro });
    expect(problemaDaPausaNoCanal(await linhaInteira(t, 'food99'), new Date())).toBeNull();
    expect(daAuditoria('canal_nao_confirmou_a_pausa')).toEqual([expect.objectContaining({ erro, codigo: 10102 })]);
    detalhe99 = a99Mostra(1);
    await rodarDepois(t, 13);
    expect((await canalNoEstado(t, 'food99')).pausa!.externo).toEqual({ situacao: 'pausando', erro: SEM_CONFIRMAR_ABERTA, problema: true });
  });

  it('ERR-1939: só conta a falha SEGUIDA, e da pausa — a 99 que ainda não abriu (58001) zera a conta, e a reabertura que falha não é "não confirmou a pausa"', async () => {
    const { t } = await a99SemConfirmar();
    const semAbrir = () => ({ errno: 58001, errmsg: 'Horário de funcionamento inválido' });
    const recusando = resposta99;
    resposta99 = semAbrir;
    await rodarDepois(t, 8);
    expect(await erroDe(t, 'food99')).toBe(PAUSA_ESPERA_A_99_ABRIR);
    resposta99 = recusando;
    await rodarDepois(t, 11); // a 1ª da nova sequência
    expect(await erroDe(t, 'food99')).toBe(POR_ENQUANTO);
    await rodarDepois(t, 20);
    expect(await erroDe(t, 'food99')).toBe(POR_ENQUANTO);
    await rodarDepois(t, 22);
    expect(await erroDe(t, 'food99')).toBe(SEM_CONFIRMAR_ABERTA);

    // A 99 fechada pelo horário dela, a noite toda: ela responde, e a pausa entra quando abrir — nada a avisar.
    leituras99 = [];
    registros.length = 0;
    const b = await a99SemConfirmar(58001);
    for (const min of [11, 22]) await rodarDepois(b.t, min);
    expect((await canalNoEstado(b.t, 'food99')).pausa!.externo).toEqual({ situacao: 'pausando', erro: PAUSA_ESPERA_A_99_ABRIR });
    expect(leituras99).toEqual([]);
    expect(daAuditoria('canal_nao_confirmou_a_pausa')).toEqual([]);

    // A pausa que a 99 confirmou, e a reabertura que ela não confirma: o problema é outro, e o texto é o da reabertura.
    const c = await loja({ com99: true });
    resposta99 = () => ({ errno: 0, errmsg: 'ok', data: {} });
    await pausas.pausar(c.gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    await rodar(c.t);
    await pausas.reabrir(c.gestor, null, 'food99');
    resposta99 = recusando;
    await rodar(c.t);
    await rodarDepois(c.t, 11);
    expect((await canalNoEstado(c.t, 'food99')).reabertura).toEqual({ situacao: 'reabrindo', erro: POR_ENQUANTO });
    expect(daAuditoria('canal_nao_confirmou_a_pausa')).toEqual([]);
  });

  it('ERR-1939: a API que reinicia no meio não desdiz o problema nem repete o registro (a conta é da memória; o que já se concluiu está na linha)', async () => {
    const { t } = await a99SemConfirmar();
    /** A volta num processo novo, `min` minutos depois. */
    const reiniciada = (min: number) =>
      new PausaNosCanaisService(db, food99, orzuni, auditoria).processar({ tenantIds: [t], agora: new Date(Date.now() + min * 60_000) });
    await reiniciada(11);
    expect(await erroDe(t, 'food99')).toBe(POR_ENQUANTO); // antes de concluir, só recomeça a conta
    await rodarDepois(t, 13);
    expect(await erroDe(t, 'food99')).toBe(SEM_CONFIRMAR_ABERTA);
    await reiniciada(15);
    expect(await erroDe(t, 'food99')).toBe(SEM_CONFIRMAR_ABERTA);
    expect(daAuditoria('canal_nao_confirmou_a_pausa')).toHaveLength(1);
  });

  // O `auth_token` guardado que a 99 deixa de aceitar antes do prazo dele: a pausa repetia com o mesmo até o prazo acabar.
  const SO_O_NOVO = (c: { auth_token: string }) =>
    c.auth_token === 'tk99-novo' ? { errno: 0, errmsg: 'ok', data: {} } : { errno: 10102, errmsg: 'The shop authorization info has expired.' };
  const enviosA99 = () => corpos99.map((c) => [c.auth_token, c.store_status]);
  const tokenGuardado = async (t: string) => (await q(`select token from integracao where tenant_id = $1 and canal = '99food'`, [t]))[0].token;

  it('ERR-1939: a 99 não aceita mais o acesso guardado (código 10102) — o Regem pega outro e a pausa entra na mesma volta; a reabertura também', async () => {
    const { t, gestor, shop99 } = await loja({ com99: true });
    acesso99 = 'tk99-novo';
    resposta99 = SO_O_NOVO;
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    await rodar(t);
    expect(enviosA99()).toEqual([
      ['tk99-da-loja', 3],
      ['tk99-novo', 3],
    ]);
    expect(corpos99[1]).toEqual({ ...corpos99[0], auth_token: 'tk99-novo' });
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada', externo_id: marca(shop99, 3), externo_erro: null });
    expect(await tokenGuardado(t)).toBe('tk99-novo'); // a próxima ida já sai com ele

    corpos99 = [];
    await q(`update integracao set token = 'tk99-da-loja' where tenant_id = $1`, [t]);
    await pausas.reabrir(gestor, null, 'food99');
    await rodar(t);
    expect(enviosA99()).toEqual([
      ['tk99-da-loja', 1],
      ['tk99-novo', 1],
    ]);
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null, externo_erro: null });
  });

  it('ERR-1939: a leitura da loja recusada pelo acesso velho lê com o novo — sem isso, a loja já fechada na 99 sairia como "pode estar recebendo pedidos"', async () => {
    const { t } = await a99SemConfirmar(10001); // a 99 não confirma a pausa por outro motivo
    acesso99 = 'tk99-novo';
    detalhe99 = (token) => (token === 'tk99-novo' ? a99Mostra(3)() : SO_O_NOVO({ auth_token: token }));
    await rodarDepois(t, 11);
    expect(leituras99).toEqual(['tk99-da-loja', 'tk99-novo']);
    expect(await erroDe(t, 'food99')).toBe(
      'A 99 não confirmou a pausa (código 10001), mas mostra a loja fechada: não entram pedidos por lá agora. O Regem tenta de novo.',
    );
  });

  it('ERR-1939: a 99 recusa também o acesso novo, ou não dá nenhum — no máximo dois envios por volta, e o código fica no texto', async () => {
    const { t, gestor, shop99 } = await loja({ com99: true });
    acesso99 = 'tk99-novo';
    resposta99 = () => SO_O_NOVO({ auth_token: 'nenhum serve' });
    await pausas.pausar(gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    await rodar(t);
    expect(enviosA99()).toEqual([
      ['tk99-da-loja', 3],
      ['tk99-novo', 3],
    ]);
    expect(await erroDe(t, 'food99')).toBe(POR_ENQUANTO);
    await rodarDepois(t, 2); // a 99 devolve o mesmo acesso: repetir com ele não muda nada
    expect(corpos99).toHaveLength(3);

    acesso99 = null;
    await rodarDepois(t, 4);
    expect(corpos99).toHaveLength(4);
    expect(await erroDe(t, 'food99')).toBe(POR_ENQUANTO);
    await rodarDepois(t, 6); // sem acesso nenhum, nada sai: o código é o do Regem sem autorização da 99
    expect(corpos99).toHaveLength(4);
    expect(await erroDe(t, 'food99')).toBe('A 99 não confirmou agora (código 10100) — o Regem tenta de novo.');

    acesso99 = 'tk99-novo';
    resposta99 = SO_O_NOVO;
    await rodarDepois(t, 8); // faltam 22 min: a 99 fica pausada por 20
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: 'aplicada', externo_id: marca(shop99, 2), externo_erro: null });
  });

  it('ERR-1939: a pausa reaberta, ou acabada, enquanto o acesso novo vinha — o segundo envio não sai', async () => {
    acesso99 = 'tk99-novo';
    resposta99 = SO_O_NOVO;
    const a = await loja({ com99: true });
    await pausas.pausar(a.gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 30 } });
    noAcesso99 = async () => void (await pausas.reabrir(a.gestor, null, 'food99'));
    await rodar(a.t);
    expect(enviosA99()).toEqual([['tk99-da-loja', 3]]);
    expect(await linha(a.t, 'food99')).toMatchObject({ ate: null, externo_situacao: null, externo_erro: null });
    // A 99 recusou o único envio e mostra a loja aberta: passado o tempo de ela aplicar, a reabertura conclui sem mandar nada.
    await rodarDepois(a.t, 3);
    expect(enviosA99()).toEqual([['tk99-da-loja', 3]]);
    expect(await linha(a.t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });

    corpos99 = [];
    const b = await loja({ com99: true });
    await pausas.pausar(b.gestor, null, { canais: ['food99'], motivo: 'pedidos', tempo99: { minutos: 10 } });
    let agora = new Date();
    noAcesso99 = async () => void (agora = new Date(agora.getTime() + 11 * 60_000));
    await nosCanais.processar({ tenantIds: [b.t], relogio: () => agora });
    expect(enviosA99()).toEqual([['tk99-da-loja', 3]]);
    expect(await linha(b.t, 'food99')).toMatchObject({ externo_situacao: null, externo_erro: POR_ENQUANTO });
    await rodarDepois(b.t, 14);
    expect(enviosA99()).toEqual([['tk99-da-loja', 3]]);
    expect(await linha(b.t, 'food99')).toMatchObject({ externo_situacao: 'reaberta', externo_id: null });
  });

  it('ERR-1939: o iFood há mais de 10 min sem confirmar (o Orzuni fora do ar) — o texto manda fechar no Gestor; a resposta que volta o tira', async () => {
    const { t, gestor } = await loja({ comIfood: true });
    responder = () => ({
      antes: async () => {
        throw new Error('o Orzuni caiu');
      },
    });
    await pausas.pausar(gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 60 } });
    await rodar(t);
    await rodarDepois(t, 9);
    expect(await erroDe(t)).toBe('O Orzuni não respondeu agora — o Regem tenta de novo.');
    await rodarDepois(t, 11);
    const erro = 'O iFood não confirmou a pausa há mais de 10 minutos: a loja pode estar recebendo pedidos lá. Feche a loja no Gestor de Pedidos do iFood.';
    expect((await canalNoEstado(t, 'ifood')).pausa!.externo).toEqual({ situacao: 'pausando', erro, problema: true });
    expect(daAuditoria('canal_nao_confirmou_a_pausa')).toEqual([{ canal: 'ifood', ate: new Date((await linha(t, 'ifood')).ate).toISOString(), erro, causa: 'sem_confirmacao' }]);
    expect(new Set(chamadas.map((c) => c.ferramenta))).toEqual(new Set(['interrupcao_criar']));
    responder = (c) => ok(c);
    await rodarDepois(t, 13);
    expect(await linha(t, 'ifood')).toMatchObject({ externo_situacao: 'aplicada', externo_erro: null });
  });

  // ───────────────────────── a rota da loja e o servidor da loja ─────────────────────────

  it('a rota da loja: a empresa vem do token; a loja pedida só vale se for da empresa', async () => {
    const a = await loja({ comIfood: true, lojas: 2 });
    const b = await loja({ comIfood: true });
    const daOutra = await nosCanais.canaisExternosParaALoja(a.t, b.lojas[0], null);
    expect(daOutra.tenantId).toBe(a.t);
    expect(daOutra.ifood).toMatchObject({ disponivel: true, unidadeId: a.lojas[0] }); // a loja de fora foi ignorada
    expect((await nosCanais.canaisExternosParaALoja(a.t, a.lojas[1], null)).ifood).toMatchObject({ disponivel: false });
    expect((await nosCanais.canaisExternosParaALoja(a.t, 'nao-e-uuid', a.lojas[0])).ifood).toMatchObject({ disponivel: true, unidadeId: a.lojas[0] });
  });

  it('servidor da loja: pergunta à nuvem com o token e guarda 1 min; sem a nuvem, os dois indisponíveis com "sem conexão"; a rotina não roda', async () => {
    const { t, lojas, gestor } = await loja();
    process.env.EDGE_MODE = 'true';
    process.env.CLOUD_API = 'https://nuvem.exemplo.test/api/v1';
    process.env.SYNC_TOKEN = 'token-do-servidor';
    try {
      const naLoja = new PausaDoCanalService(db, auditoria, nosCanais);
      const pedidos: Array<{ url: string; token: string | null }> = [];
      naLoja.buscar = (async (url: any, init: any) => {
        pedidos.push({ url: String(url), token: new Headers(init?.headers ?? {}).get('x-sync-token') });
        return json(200, { tenantId: t, ifood: { disponivel: true, unidadeId: lojas[0], motivo: null }, food99: { disponivel: false, unidadeId: null, motivo: null } });
      }) as typeof fetch;
      const e1 = await naLoja.estado(t, lojas[0]);
      expect(e1.canais.map((c) => [c.canal, c.disponivel])).toEqual([
        ['cardapio', true],
        ['ifood', true],
        ['food99', false],
      ]);
      expect(pedidos).toEqual([{ url: `https://nuvem.exemplo.test/api/v1/delivery/pausas/canais/loja?unidade=${lojas[0]}`, token: 'token-do-servidor' }]);
      await naLoja.estado(t, lojas[0]);
      expect(pedidos).toHaveLength(1); // guardado
      // pausar o iFood no servidor da loja grava a linha (o sync leva à nuvem); a rotina não roda aqui
      await naLoja.pausar(gestor, lojas[0], { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 15 } });
      expect(acordou).toBe(0);
      expect(await nosCanais.processar({ tenantIds: [t] })).toBe(0);
      expect((await linha(t, 'ifood')).externo_situacao).toBeNull();
      // outra empresa na resposta (servidor reaproveitado): nada de ninguém
      const outra = new PausaDoCanalService(db, auditoria, nosCanais);
      outra.buscar = (async () => json(200, { tenantId: randomUUID(), ifood: { disponivel: true, unidadeId: lojas[0] } })) as typeof fetch;
      expect((await outra.estado(t, lojas[0])).canais.find((c) => c.canal === 'ifood')!.disponivel).toBe(false);
      // sem a nuvem: "sem conexão", não "não tem"
      const semNuvem = new PausaDoCanalService(db, auditoria, nosCanais);
      semNuvem.buscar = (async () => {
        throw new Error('rede caiu');
      }) as typeof fetch;
      const e3 = await semNuvem.estado(t, lojas[0]);
      expect(e3.canais.find((c) => c.canal === 'ifood')).toMatchObject({
        disponivel: false,
        motivo: 'Sem conexão com a nuvem agora: o iFood e a 99 só pausam pelo Regem com internet.',
        naoLido: true, // INT-R1-55: "não li", não "desligado" — a pausa recusa com 503
      });
      await expect(semNuvem.pausar(gestor, lojas[0], { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 15 } })).rejects.toMatchObject({ status: 503 });
      // INT-R1-55: a nuvem que não conseguiu conferir a 99 manda o "não li": o servidor da loja o mantém e guarda só 15 s.
      const naoLiNaNuvem = new PausaDoCanalService(db, auditoria, nosCanais);
      let perguntas = 0;
      naoLiNaNuvem.buscar = (async () => {
        perguntas++;
        return json(200, { tenantId: t, ifood: { disponivel: false, unidadeId: null, motivo: null }, food99: { disponivel: false, unidadeId: null, motivo: NAO_LI_A_99, naoLido: true } });
      }) as typeof fetch;
      expect((await naoLiNaNuvem.estado(t, lojas[0])).canais.find((c) => c.canal === 'food99')).toMatchObject({ disponivel: false, motivo: NAO_LI_A_99, naoLido: true });
      expect((await naoLiNaNuvem.estado(t, lojas[0])).canais.find((c) => c.canal === 'ifood')!.naoLido).toBeUndefined();
      expect(perguntas).toBe(1);
      const agora = Date.now();
      const relogio = jest.spyOn(Date, 'now').mockReturnValue(agora + 20_000); // passou dos 15 s: pergunta de novo
      try {
        await naoLiNaNuvem.estado(t, lojas[0]);
        expect(perguntas).toBe(2);
      } finally {
        relogio.mockRestore();
      }
    } finally {
      delete process.env.EDGE_MODE;
    }
  });
});
