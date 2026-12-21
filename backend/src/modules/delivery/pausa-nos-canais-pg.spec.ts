import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { cifrar } from '../../common/cifra-segredo';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { idPausaDoCanal } from '../../common/id-deterministico';
import { lojaDa99NaMarca, marcaDa99, VINCULO_DA_99_MUDOU_NA_PAUSA, VINCULO_DA_99_MUDOU_NA_REABERTURA } from '../../common/pausa-do-canal';
import { Food99Service } from '../integracoes/food99/food99.service';
import { OrzuniPausaService } from '../orzuni/orzuni-pausa.service';
import { PausaDoCanalService } from './pausa-do-canal.service';
import {
  CONFERIR_99_PAUSADA_COM_OUTRO_FIM,
  CONFERIR_99_PAUSADA_SEM_CONFIRMAR,
  CONFERIR_AINDA_NAO_APARECE,
  CONFERIR_NAO_LEU_A_99,
  CONFERIR_SAIU_CONFERE_DE_NOVO,
  NAO_LI_A_99,
  NAO_LI_O_IFOOD,
  PausaNosCanaisService,
  conferirComALoja99,
} from './pausa-nos-canais.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PAUSA NO iFOOD E NA 99 (F5 da pausa por canal) contra o Postgres real, com a 99, o DMS ID e a porta do Orzuni DE
// MENTIRA (nada sai para fora): o gestor pausa no painel → a rotina da nuvem leva ao canal e anota o resultado na linha.
// A 99 recebe o CORPO do exemplo da doc 1949 ("Business Pause" / "Set Store Online"); o iFood, `interrupcao_criar` e
// `interrupcao_remover` no formato do contrato 1.1.0 do Orzuni (o `structuredContent` com `interrupcao_id`; a recusa
// `interrupcao_sobreposta` com `interrupcao`). A 370/371 são só da nuvem (o banco do CI é de loja — ERR-329), com a trava
// da empresa na frente (ERR-377).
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
  let detalhe99: () => any = () => ({ errno: 0, errmsg: 'ok', data: { sub_biz_status: 1 } });
  // ── o DMS ID e a porta do Orzuni de mentira (o `buscar` do serviço) ──────────────────────────────────────────────
  type Chamada = { ferramenta: string; args: any; ligacao: string | null };
  let chamadas: Chamada[] = [];
  let escopos: string[] = [];
  let responder: (c: Chamada) => { result?: any; antes?: () => Promise<void>; erroRpc?: { code: number; message: string } } = (c) => ok(c);
  const json = (status: number, corpo: any) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
  let seq = 0;
  /** A resposta de sucesso do Orzuni (o `ResultadoEscrita` com os `dados` no nível de cima do envelope). */
  function ok(c: Chamada) {
    const s =
      c.ferramenta === 'interrupcao_criar'
        ? { situacao: 'aplicado', repetido: false, interrupcao_id: `int-${++seq}`, inicio: c.args.inicio, fim: c.args.fim, descricao: c.args.descricao }
        : { situacao: 'aplicado', repetido: false, interrupcao_id: c.args.interrupcao_id, removida: true };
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
        leituras99.push(u.searchParams.get('auth_token') ?? '');
        return json(200, detalhe99());
      }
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
    responder = (c) => ok(c);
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
    expect(await linha(t, 'food99')).toMatchObject({ externo_situacao: null, externo_erro: 'A 99 não respondeu agora — o Regem tenta de novo.' });
    expect((await canalNoEstado(t, 'food99')).pausa!.externo).toEqual({ situacao: 'pausando', erro: 'A 99 não respondeu agora — o Regem tenta de novo.' });
    expect(await rodar(t)).toBe(0); // dentro do minuto de espera
    expect(corpos99).toHaveLength(1);
    resposta99 = () => ({ errno: 56101, errmsg: 'Incorrect store status' });
    await rodarDepois(t, 2);
    expect(corpos99).toHaveLength(2);
    expect(await linha(t, 'food99')).toMatchObject({
      externo_situacao: 'erro',
      externo_erro: 'A 99 não aceitou: a loja está FECHADA no app da 99 — abra a loja lá e pause de novo.',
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

  it('iFood: a sobreposta DO REGEM com o mesmo fim é adotada; com outro fim sai e entra a nova; a de FORA do Regem vira erro "reabra no Gestor"', async () => {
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

    // de FORA do Regem (feita no Gestor): não se toca
    const c3 = await loja({ comIfood: true });
    await pausas.pausar(c3.gestor, null, { canais: ['ifood'], motivo: 'pedidos', tempo: { minutos: 30 } });
    chamadas = [];
    responder = (c) =>
      recusa('sobreposta', {
        situacao: 'recusado', codigo: 'interrupcao_sobreposta', pode_repetir: false,
        interrupcao: { id: 'int-do-gestor', inicio: c.args.inicio, fim: new Date(Date.now() + 2 * 3600_000).toISOString(), descricao: 'Pausa' },
      });
    await rodar(c3.t);
    expect(chamadas.map((c) => c.ferramenta)).toEqual(['interrupcao_criar']);
    const l3 = await linha(c3.t, 'ifood');
    expect(l3.externo_situacao).toBe('erro');
    expect(l3.externo_erro).toMatch(/^O iFood já tem uma pausa feita fora do Regem até .+ — reabra no Gestor de Pedidos e pause de novo\.$/);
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
