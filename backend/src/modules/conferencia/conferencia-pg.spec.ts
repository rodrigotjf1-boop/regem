import { readFileSync } from 'fs';
import { join } from 'path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { MODULO_CONFERIR_APPS } from '../../common/conferir-apps';
import { hojeISO, somarDias } from '../../common/data';
import { MODULO_PRECOS_NA_99 } from '../../common/precos-na-99';
import { Food99Service } from '../integracoes/food99/food99.service';
import { ConferirAppsService } from '../distribuicao/conferir-apps.service';
import { ConferenciaService } from './conferencia.service';
import { previaDoLigar } from './conferencia.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "Conferir com os apps" (R3 F4a; mig 405) no Postgres de verdade, com o Orzuni e a 99 falsos: a leitura guardada (ao
// abrir, no máximo uma automática por dia, o "Ler agora"), a vez de ler (duas telas juntas = uma leitura), a falha, as
// ações (usar o preço do app em massa e numa query, mandar o do Regem à fila do app, tirar o "Está no", ignorar e desfazer)
// e o servidor da loja pedindo à nuvem.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('conferencia-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const MIG = (n: string) => join(__dirname, '..', '..', '..', '..', 'database', 'migrations', n);
// Só nuvem (o banco do CI é de loja): a fila do iFood (370 → 400, na ordem da nuvem), a da 99 (402, 404) e a 405.
const SO_NUVEM = [
  '370_orzuni_envio.sql',
  '371_orzuni_ocultar_pausa.sql',
  '399_onde_vende_sem_ocultar_no_ifood.sql',
  '400_orzuni_nome_descricao_codigo.sql',
  '542_orzuni_marcar_soma.sql', // INT-R4-06: o orzuni_marcar que soma com a linha em envio (ERR-273: junto da 400)
  '402_food99_envio.sql',
  '404_food99_envio_opcao.sql',
];

descrever('Conferir com os apps (Postgres real, Orzuni e 99 falsos)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const auditados: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditados.push(e) } as any;
  const empresas: string[] = [];

  // ── o Orzuni falso (a leitura do iFood) ───────────────────────────────────────────────────────────────────────
  let cardapioIfood: any = { itens: [] };
  let complementosIfood: any = { grupos: [] };
  let falhaIfood: string | null = null;
  let esperarIfood: Promise<void> | null = null;
  let leiturasIfood = 0;
  const semLigacao = new Set<string>();
  const orzuni = {
    disponivel: async (_t: string, u: string) => (semLigacao.has(u) ? { ok: false, motivo: 'Esta loja não está ligada ao Orzuni.' } : { ok: true }),
    lerCardapio: async () => {
      leiturasIfood++;
      if (esperarIfood) await esperarIfood;
      if (falhaIfood) return { ok: false, repetir: true, erro: falhaIfood };
      return { ok: true, cardapio: JSON.parse(JSON.stringify(cardapioIfood)), complementos: JSON.parse(JSON.stringify(complementosIfood)) };
    },
  };
  // ── a 99 falsa ────────────────────────────────────────────────────────────────────────────────────────────────
  const food99 = new Food99Service(db, null as any);
  let cardapio99: any = { items: [] };
  let leituras99 = 0;
  food99.cardapioDaLoja = (async () => {
    leituras99++;
    return { errno: 0, errmsg: 'ok', data: JSON.parse(JSON.stringify(cardapio99)) };
  }) as any;

  const svc = new ConferenciaService(db, auditoria, orzuni as any, food99);
  const gestor = { id: null as string | null, perfil: 'gerente' };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    for (const m of SO_NUVEM) await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG(m), 'utf8'))));
    const r = (await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('405_conferencia_com_os_apps.sql'), 'utf8'))))) as unknown as any[];
    const conferencia = (Array.isArray(r) ? r[r.length - 1] : r).rows;
    if (conferencia.length !== 4 || conferencia.some((l: any) => l.ok !== true)) throw new Error(`conferência da 405: ${JSON.stringify(conferencia)}`);
    // Da 646, só a coluna do prazo do "Ignorar" (o resto dela é de "Arrumar nos aplicativos", que tem a spec dele).
    const prazo = /^alter table conferencia_app_ignorado add column.*$/m.exec(readFileSync(MIG('646_lojas_nos_aplicativos.sql'), 'utf8'))![0];
    await repetirNaCorridaDeCatalogo(() => pool.query(prazo));
    // 406 (R3 F4b): a guarda dos gatilhos do produto ao ligar — a conferência tem de vir toda `ok`.
    const r406 = (await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('406_ligar_produto_ao_app.sql'), 'utf8'))))) as unknown as any[];
    const conferencia406 = (Array.isArray(r406) ? r406[r406.length - 1] : r406).rows;
    if (conferencia406.length !== 2 || conferencia406.some((l: any) => l.ok !== true)) throw new Error(`conferência da 406: ${JSON.stringify(conferencia406)}`);
  });

  afterAll(async () => {
    if (empresas.length) {
      for (const t of [
        'conferencia_app_leitura',
        'conferencia_app_ignorado',
        'orzuni_envio',
        'orzuni_ligacao',
        'food99_envio',
        'produto',
        'opcao',
        'integracao',
        'entitlement',
        'colaborador',
        'funcao',
        'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  beforeEach(() => {
    auditados.length = 0;
    leiturasIfood = 0;
    leituras99 = 0;
    falhaIfood = null;
    esperarIfood = null;
    semLigacao.clear();
    cardapioIfood = {
      itens: [
        { pdv: '2051', nome: 'X-Bacon', categoria: 'Burgers', preco: 39.9, promo: null, status: 'no_ar', ordem: 0 },
        { pdv: '2052', nome: 'X-Salada', categoria: 'Burgers', preco: 29.9, promo: null, status: 'no_ar', ordem: 1 },
        { pdv: '3000', nome: 'Combo do app', categoria: 'Combos', preco: 59.9, promo: null, status: 'no_ar', ordem: 2 },
      ],
    };
    complementosIfood = {
      grupos: [{ id: 'g1', nome: 'Adicionais', opcoes: [{ id: 'o1', nome: 'Bacon extra', preco: 7, status: 'AVAILABLE', pdv: 'A01' }], itens: [] }],
    };
    cardapio99 = {
      categories: [{ category_name: 'Burgers', app_item_ids: ['2051'] }],
      items: [
        { app_item_id: '2051', item_name: 'X-Bacon', price: 4490, status: 1, is_sold_separately: true },
        { app_item_id: 'A01', item_name: 'Bacon extra', price: 600, status: 1, is_sold_separately: false },
      ],
      modifier_groups: [{ app_modifier_group_id: 'mg1', modifier_group_name: 'Adicionais', app_mg_items: [{ app_item_id: 'A01', price: 650 }] }],
    };
  });

  // ── a empresa de teste ──────────────────────────────────────────────────────────────────────────────────────────
  async function empresa(o: { conferir?: boolean; lojas?: number; com99?: boolean } = {}) {
    const t = (await q(`insert into empresa (nome) values ('teste conferir com os apps') returning id`))[0].id as string;
    empresas.push(t);
    const lojas: string[] = [];
    for (let i = 0; i < (o.lojas ?? 1); i++) lojas.push((await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, `Loja ${i + 1}`]))[0].id);
    const direitos = ['ifood_pelo_orzuni', MODULO_PRECOS_NA_99, ...(o.conferir === false ? [] : [MODULO_CONFERIR_APPS])];
    for (const m of direitos) await q(`insert into entitlement (id, tenant_id, modulo, ativo) values (md5('entitlement' || $1 || $2)::uuid, $1::uuid, $2, true)`, [t, m]);
    for (const u of lojas)
      await q(`insert into orzuni_ligacao (tenant_id, unidade_id, segredo_cifrado, prefixo) values ($1, $2, 'v1:falso', 'dms_lg_orzuni_x')`, [t, u]);
    if (o.com99 !== false)
      await q(
        `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, client_id, client_secret, token, config)
         values ($1, $2, '99food', true, 'shop-x', 'app', 'segredo', 'tk', '{}'::jsonb)`,
        [t, lojas[0]],
      );
    const produto = async (cols: Record<string, any>) => {
      const c = { tenant_id: t, preco_venda: 30, ...cols };
      const k = Object.keys(c);
      return (await q(`insert into produto (${k.join(',')}) values (${k.map((_, i) => `$${i + 1}`).join(',')}) returning id`, Object.values(c)))[0].id as string;
    };
    const p = {
      xbacon: await produto({ nome: 'X-Bacon', codigo: '2051', preco_ifood: 39.9, no_ifood: true, preco_99: 44.9, na_99: true }),
      xsalada: await produto({ nome: 'X-Salada', codigo: '2052', preco_ifood: 32.9, no_ifood: true }),
      hotdog: await produto({ nome: 'Hot dog', codigo: '2080', preco_ifood: 19.9, no_ifood: true }),
    };
    const bacon = (await q(`insert into opcao (tenant_id, nome, codigo_pdv, preco_ifood, preco_99) values ($1, 'Bacon extra', 'A01', 6, 6) returning id`, [t]))[0].id as string;
    return { t, lojas, p, bacon };
  }
  const leitura = (t: string, canal = 'ifood') => q(`select * from conferencia_app_leitura where tenant_id = $1 and canal = $2`, [t, canal]).then((r) => r[0]);
  const envelhecer = (t: string, intervalo: string) => q(`update conferencia_app_leitura set lido_em = now() - $2::interval where tenant_id = $1`, [t, intervalo]);
  const situacoes = (linhas: any[]) => Object.fromEntries(linhas.map((l) => [l.nome, l.situacao]));

  it('desligada: 403; app inválido: 400; empresa com duas lojas sem escolher: 409 pedindo a loja', async () => {
    const off = await empresa({ conferir: false });
    await expect(svc.conferir(off.t, null, 'ifood', false)).rejects.toMatchObject({ status: 403 });
    expect(await svc.ligada(off.t)).toBe(false);
    const on = await empresa({ lojas: 2 });
    expect(await svc.ligada(on.t)).toBe(true);
    await expect(svc.conferir(on.t, null, 'keeta', false)).rejects.toMatchObject({ status: 400 });
    await expect(svc.conferir(on.t, null, 'ifood', false)).rejects.toMatchObject({ status: 409, response: { code: 'ESCOLHA_A_LOJA' } });
    await expect(svc.conferir(on.t, '00000000-0000-4000-8000-000000000000', 'ifood', false)).rejects.toMatchObject({ status: 404 });
    expect(leiturasIfood).toBe(0);
  });

  it('abrir lê o iFood UMA vez e guarda; abrir de novo não lê; "Ler agora" lê (salvo segundos depois); sozinha, depois de 24 h', async () => {
    const e = await empresa();
    const r = await svc.conferir(e.t, null, 'ifood', false);
    expect(leiturasIfood).toBe(1);
    expect(r).toMatchObject({ estado: 'ok', loja: { id: e.lojas[0], nome: 'Loja 1' }, lendoAgora: false, erro: null });
    expect(r.lidoEm).toEqual(expect.any(String));
    expect(situacoes(r.itens)).toEqual({ 'X-Bacon': 'igual', 'X-Salada': 'preco', 'Combo do app': 'soApp', 'Hot dog': 'soRegem' });
    expect(r.opcoes).toEqual([expect.objectContaining({ nome: 'Bacon extra', situacao: 'preco', precos: [7], regem: expect.objectContaining({ id: e.bacon, preco: 6 }) })]);
    // O botão de cada app: o iFood com 4 a resolver; a 99 ligada e ainda sem leitura (nunca lida por aqui).
    expect(r.canais).toEqual({ ifood: { ligado: true, motivo: null, pendentes: 4 }, '99food': { ligado: true, motivo: null, pendentes: null } });
    expect(leituras99).toBe(0);
    // A leitura guardada: o cardápio do app no formato do Regem.
    const g = await leitura(e.t);
    expect(g.itens).toHaveLength(3);
    expect(g.lendo_desde).toBeNull();

    await svc.conferir(e.t, null, 'ifood', false);
    await svc.conferir(e.t, null, 'ifood', true); // "Ler agora" logo depois: devolve a que acabou de chegar
    expect(leiturasIfood).toBe(1);
    await envelhecer(e.t, '1 minute');
    await svc.conferir(e.t, null, 'ifood', true);
    expect(leiturasIfood).toBe(2);
    await envelhecer(e.t, '23 hours');
    await svc.conferir(e.t, null, 'ifood', false);
    expect(leiturasIfood).toBe(2);
    await envelhecer(e.t, '25 hours');
    await svc.conferir(e.t, null, 'ifood', false);
    expect(leiturasIfood).toBe(3);
  });

  it('o resumo da leitura guardada (o Mister): não lê o app; a mesma conta da tela; nunca lida; desligada', async () => {
    const e = await empresa();
    // Antes de qualquer leitura: os dois apps ligados e nunca lidos — e o resumo NÃO lê o app.
    expect(await svc.resumoGuardado(e.t, e.lojas[0])).toEqual({
      ligada: true,
      loja: { id: e.lojas[0], nome: 'Loja 1' },
      canais: {
        ifood: { ligado: true, motivo: null, lidoEm: null, ultimaLeituraFalhou: null, aResolver: null, porSituacao: null, exemplos: [] },
        '99food': { ligado: true, motivo: null, lidoEm: null, ultimaLeituraFalhou: null, aResolver: null, porSituacao: null, exemplos: [] },
      },
    });
    expect(leiturasIfood).toBe(0);
    // Depois da leitura da tela: as mesmas 4 a resolver do botão do iFood, por situação, com os exemplos.
    const tela = await svc.conferir(e.t, null, 'ifood', false);
    const r: any = await svc.resumoGuardado(e.t, e.lojas[0]);
    expect(leiturasIfood).toBe(1);
    expect(r.canais.ifood.aResolver).toBe(tela.canais.ifood.pendentes);
    expect(r.canais.ifood).toMatchObject({ ligado: true, lidoEm: tela.lidoEm, aResolver: 4, porSituacao: { soNoApp: 1, soNoRegem: 1, precoDiferente: 2, naoLigaPeloCodigo: 0 } });
    expect(r.canais.ifood.exemplos).toEqual(
      expect.arrayContaining([
        { tipo: 'produto', nome: 'X-Salada', codigoPdv: '2052', situacao: 'preco', motivo: 'precoDiferente', precoNoApp: [29.9], precoNoRegem: 32.9 },
        { tipo: 'complemento', nome: 'Bacon extra', codigoPdv: 'A01', situacao: 'preco', motivo: 'precoDiferente', precoNoApp: [7], precoNoRegem: 6 },
      ]),
    );
    expect(r.canais.ifood.exemplos.map((x: any) => x.nome)).not.toContain('X-Bacon'); // igual não é exemplo
    // Ignorada pela tela, sai da conta (como no botão).
    await svc.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:3000', nome: 'Combo do app' }, gestor);
    expect(((await svc.resumoGuardado(e.t, e.lojas[0])) as any).canais.ifood.aResolver).toBe(3);
    expect(leiturasIfood).toBe(1);
    // Sem a 99 na loja: o motivo, sem leitura.
    const sem99 = await empresa({ com99: false });
    expect(((await svc.resumoGuardado(sem99.t, sem99.lojas[0])) as any).canais['99food']).toMatchObject({ ligado: false, motivo: expect.stringContaining('não está conectada à 99'), lidoEm: null });
    // Desligada na empresa; loja de outra empresa.
    const off = await empresa({ conferir: false });
    expect(await svc.resumoGuardado(off.t, off.lojas[0])).toEqual({ ligada: false });
    expect(await svc.resumoGuardado(e.t, off.lojas[0])).toEqual({ ligada: true, loja: null, canais: null });
  });

  it('duas telas juntas fazem UMA leitura: a outra recebe "lendo" (sem leitura anterior) ou a anterior com "lendo agora"', async () => {
    const e = await empresa();
    let soltar!: () => void;
    esperarIfood = new Promise<void>((ok) => (soltar = ok));
    const a = svc.conferir(e.t, null, 'ifood', false);
    await new Promise((ok) => setTimeout(ok, 300));
    const b = await svc.conferir(e.t, null, 'ifood', false);
    expect(b).toMatchObject({ estado: 'lendo', lendoAgora: true, itens: [] });
    soltar();
    expect((await a).estado).toBe('ok');
    expect(leiturasIfood).toBe(1);
    // Com leitura anterior: a segunda tela vê a lista de antes, com o aviso.
    await envelhecer(e.t, '2 minutes');
    esperarIfood = new Promise<void>((ok) => (soltar = ok));
    const c = svc.conferir(e.t, null, 'ifood', true);
    await new Promise((ok) => setTimeout(ok, 300));
    const d = await svc.conferir(e.t, null, 'ifood', true);
    expect(d).toMatchObject({ estado: 'ok', lendoAgora: true });
    expect(d.itens).toHaveLength(4);
    soltar();
    await c;
    expect(leiturasIfood).toBe(2);
    // A vez de ler vencida (processo morto no meio) não trava a loja.
    await q(`update conferencia_app_leitura set lendo_desde = now() - interval '3 minutes', lido_em = now() - interval '2 minutes' where tenant_id = $1`, [e.t]);
    esperarIfood = null;
    expect((await svc.conferir(e.t, null, 'ifood', true)).lendoAgora).toBe(false);
    expect(leiturasIfood).toBe(3);
  });

  it('a leitura que falha: sem anterior, "semLeitura" com o motivo; com anterior, a lista de antes e o erro; a automática espera', async () => {
    const e = await empresa();
    falhaIfood = 'O Orzuni não respondeu agora. Nada foi mudado; tente de novo em instantes.';
    const r = await svc.conferir(e.t, null, 'ifood', false);
    expect(r).toMatchObject({ estado: 'semLeitura', motivo: falhaIfood, itens: [], erro: null });
    expect((await leitura(e.t)).lendo_desde).toBeNull();
    await svc.conferir(e.t, null, 'ifood', false); // a automática não tenta de novo logo depois do erro
    expect(leiturasIfood).toBe(1);
    falhaIfood = null;
    expect((await svc.conferir(e.t, null, 'ifood', true)).estado).toBe('ok'); // o botão tenta na hora
    await envelhecer(e.t, '1 minute');
    falhaIfood = 'O Orzuni está no limite de leituras agora. Tente de novo em um minuto.';
    const depois = await svc.conferir(e.t, null, 'ifood', true);
    expect(depois).toMatchObject({ estado: 'ok', erro: falhaIfood });
    expect(depois.itens).toHaveLength(4);
    expect(depois.erroEm! > depois.lidoEm!).toBe(true);
  });

  it('sem a ligação do app na loja: "semLigacao" com o motivo, sem ler; a 99 de outra loja não vale nesta', async () => {
    const e = await empresa({ lojas: 2 });
    semLigacao.add(e.lojas[0]);
    const r = await svc.conferir(e.t, e.lojas[0], 'ifood', true);
    expect(r).toMatchObject({ estado: 'semLigacao', motivo: 'Esta loja não está ligada ao Orzuni.', itens: [] });
    expect(r.canais.ifood).toEqual({ ligado: false, motivo: 'Esta loja não está ligada ao Orzuni.', pendentes: null });
    expect(leiturasIfood).toBe(0);
    const outra = await svc.conferir(e.t, e.lojas[1], '99food', true);
    expect(outra).toMatchObject({ estado: 'semLigacao', motivo: expect.stringMatching(/não está conectada à 99/) });
    expect(leituras99).toBe(0);
    // Sem o "Preço e pausa na 99", a 99 não é conferida (o Regem não tem o preço de lá).
    await q(`update entitlement set ativo = false where tenant_id = $1 and modulo = $2`, [e.t, MODULO_PRECOS_NA_99]);
    expect((await svc.conferir(e.t, e.lojas[0], '99food', true)).motivo).toMatch(/Preço e pausa na 99/);
  });

  it('99: lê pelo item/list; usar o preço da 99 grava o `preco_99`; mandar o do Regem enfileira a opção na 99', async () => {
    const e = await empresa();
    const r = await svc.conferir(e.t, null, '99food', false);
    expect(leituras99).toBe(1);
    expect(situacoes(r.itens)).toEqual({ 'X-Bacon': 'igual' });
    expect(r.opcoes).toEqual([expect.objectContaining({ nome: 'Bacon extra', situacao: 'preco', precos: [6.5], grupos: ['Adicionais'] })]);
    const u = await svc.usarPrecoDoApp(e.t, null, { canal: '99food', tipo: 'opcao', lidoEm: r.lidoEm, linhas: [{ chave: 'pdv:A01', preco: 6.5, regemId: e.bacon }] }, gestor);
    expect(u).toMatchObject({ feitos: 1, recusas: [] });
    expect((await q(`select preco_99::text as p from opcao where id = $1`, [e.bacon]))[0].p).toBe('6.50');
    // O gatilho da opção (mig 404) põe o preço novo na fila da 99.
    const daOpcao = () => q(`select tipo, situacao, versao from food99_envio where tenant_id = $1 and alvo = 'opcao'`, [e.t]);
    const [depoisDeUsar] = await daOpcao();
    expect(depoisDeUsar).toMatchObject({ tipo: 'preco_item', situacao: 'pendente' });
    // O Regem volta a R$ 6,00 (a fila sobe para a versão 2) e o envio termina; a leitura guardada segue com R$ 6,50 lá.
    await q(`update food99_envio set situacao = 'feito' where tenant_id = $1`, [e.t]);
    await q(`update opcao set preco_99 = 6 where id = $1`, [e.bacon]);
    await q(`update food99_envio set situacao = 'feito' where tenant_id = $1`, [e.t]);
    const m = await svc.mandarPrecoAoApp(e.t, null, { canal: '99food', tipo: 'opcao', chave: 'pdv:A01' }, gestor);
    expect(m.frase).toMatch(/R\$ 6,00 vai à 99 agora/);
    expect(await daOpcao()).toEqual([{ tipo: 'preco_item', situacao: 'pendente', versao: depoisDeUsar.versao + 2 }]);
  });

  it('usar o preço do iFood em massa: uma query, só o que difere, UMA auditoria com o de → para de cada um', async () => {
    const e = await empresa();
    cardapioIfood.itens.push({ pdv: '2090', nome: 'Batata', categoria: 'Porções', preco: 18, promo: null, status: 'no_ar', ordem: 3 });
    const batata = (await q(`insert into produto (tenant_id, nome, codigo, preco_venda, no_ifood) values ($1, 'Batata', '2090', 15, true) returning id`, [e.t]))[0]
      .id as string; // sem preço no iFood
    const lida = await svc.conferir(e.t, null, 'ifood', false);
    // Alguém muda o preço do X-Salada no Regem depois da leitura: "usar o do app" ainda vale (é o que a pessoa pediu), e a
    // auditoria guarda o "de" verdadeiro (o da hora da gravação), não o da tela.
    await q(`update produto set preco_ifood = 33.9 where id = $1`, [e.p.xsalada]);
    const r = await svc.usarPrecoDoApp(
      e.t,
      null,
      {
        canal: 'ifood',
        tipo: 'item',
        lidoEm: lida.lidoEm,
        linhas: [
          { chave: 'pdv:2052', preco: 29.9, regemId: e.p.xsalada },
          { chave: 'pdv:2090', preco: 18, regemId: batata },
          { chave: 'pdv:2051', preco: 39.9, regemId: e.p.xbacon },
          { chave: 'regem:x', preco: 1, regemId: e.p.hotdog },
        ],
      },
      gestor,
    );
    expect(r.feitos).toBe(2);
    expect(r.recusas.map((x: any) => x.chave).sort()).toEqual(['pdv:2051', 'regem:x']);
    expect(r.recusas.find((x: any) => x.chave === 'pdv:2051').motivo).toMatch(/não está com o preço diferente/);
    expect((await q(`select preco_ifood::text as p from produto where tenant_id = $1 and codigo = '2090'`, [e.t]))[0].p).toBe('18.00');
    expect((await q(`select preco_ifood::text as p from produto where id = $1`, [e.p.xsalada]))[0].p).toBe('29.90');
    expect(auditados).toEqual([
      expect.objectContaining({
        tenantId: e.t,
        unidadeId: e.lojas[0],
        acao: 'conferencia_usou_preco_do_app',
        detalhe: expect.objectContaining({
          canal: 'ifood',
          tipo: 'item',
          loja: 'Loja 1',
          itens: expect.arrayContaining([
            expect.objectContaining({ nome: 'Batata', de: null, para: 18 }),
            expect.objectContaining({ nome: 'X-Salada', de: 33.9, para: 29.9 }),
          ]),
        }),
      }),
    ]);
    // O gatilho do iFood (mig 400) põe o preço na fila desta loja (vai voltar "sem mudança": é o mesmo de lá).
    expect((await q(`select tipo from orzuni_envio where tenant_id = $1 and tipo = 'preco_item'`, [e.t])).length).toBeGreaterThanOrEqual(1);
    const corpo = (linhas: unknown, extra: Record<string, unknown> = {}) => ({ canal: 'ifood', tipo: 'item', lidoEm: lida.lidoEm, linhas, ...extra });
    const x = e.p.xsalada;
    await expect(svc.usarPrecoDoApp(e.t, null, corpo([]), gestor)).rejects.toMatchObject({ status: 400 });
    await expect(svc.usarPrecoDoApp(e.t, null, corpo([{ chave: 'x', preco: 1, regemId: x }]), gestor)).rejects.toMatchObject({ status: 400 });
    // V158: o preço aprovado é número de verdade, até 2 casas; a mesma linha duas vezes e a leitura ausente recusam antes de gravar.
    for (const preco of ['29.90', -1, 29.999, null])
      await expect(svc.usarPrecoDoApp(e.t, null, corpo([{ chave: 'pdv:2052', preco, regemId: x }]), gestor)).rejects.toMatchObject({ status: 400 });
    await expect(
      svc.usarPrecoDoApp(e.t, null, corpo([{ chave: 'pdv:2052', preco: 1, regemId: x }, { chave: 'pdv:2052', preco: 1, regemId: x }]), gestor),
    ).rejects.toMatchObject({ status: 400 });
    await expect(svc.usarPrecoDoApp(e.t, null, corpo([{ chave: 'pdv:2052', preco: 29.9, regemId: x }], { lidoEm: undefined }), gestor)).rejects.toMatchObject({ status: 400 });
    // INT-R1-77: o produto aprovado é um id de verdade (nem texto qualquer, nem vazio).
    for (const regemId of ['p1', '', null, 7])
      await expect(svc.usarPrecoDoApp(e.t, null, corpo([{ chave: 'pdv:2052', preco: 29.9, regemId }]), gestor)).rejects.toMatchObject({ status: 400 });
    // A tela de antes (só as chaves, sem o preço aprovado): 409 pedindo para ler de novo — nunca o preço de agora calado.
    await expect(svc.usarPrecoDoApp(e.t, null, { canal: 'ifood', tipo: 'item', chaves: ['pdv:2052'] }, gestor)).rejects.toMatchObject({
      status: 409,
      response: { code: 'CONFIRME_O_PRECO' },
    });
    // INT-R1-77: a tela da INT-R1-59 (o preço sem o produto): 409 pedindo para ler de novo — nunca o produto que tem o código agora.
    await expect(svc.usarPrecoDoApp(e.t, null, corpo([{ chave: 'pdv:2052', preco: 29.9 }]), gestor)).rejects.toMatchObject({
      status: 409,
      response: { code: 'CONFIRME_O_PRODUTO' },
    });
  });

  it('INT-R1-77: a tela aprovou R$ 25 para o Hambúrguer A (código 101) e o 101 passou ao Hambúrguer B — nada grava em ninguém; relido, grava no B', async () => {
    const e = await empresa();
    cardapioIfood.itens.push({ pdv: '101', nome: 'Hambúrguer', categoria: 'Burgers', preco: 25, promo: null, status: 'no_ar', ordem: 3 });
    const novo = async (nome: string, codigo: string | null, preco: number) =>
      (await q(`insert into produto (tenant_id, nome, codigo, preco_venda, preco_ifood, no_ifood) values ($1, $2, $3, 30, $4, true) returning id`, [e.t, nome, codigo, preco]))[0]
        .id as string;
    const a = await novo('Hambúrguer A', '101', 19);
    const b = await novo('Hambúrguer B', null, 14);
    const tela = await svc.conferir(e.t, null, 'ifood', false);
    const vista = tela.itens.find((l: any) => l.chave === 'pdv:101')!;
    expect(vista).toMatchObject({ situacao: 'preco', precos: [25], regem: { id: a, nome: 'Hambúrguer A', preco: 19 } });
    // O cadastro muda com a confirmação aberta: o A libera o 101 e o B fica com ele.
    await q(`update produto set codigo = '100' where id = $1`, [a]);
    await q(`update produto set codigo = '101' where id = $1`, [b]);
    // A confirmação original, no formato da tela (o preço e o produto que a linha mostrava).
    const r = await svc.usarPrecoDoApp(e.t, null, { canal: 'ifood', tipo: 'item', lidoEm: tela.lidoEm, linhas: [{ chave: 'pdv:101', preco: 25, regemId: a }] }, gestor);
    // Antes: { feitos: 1, leituraMudou: false } — o A ficava em R$ 19 e o B passava a R$ 25.
    expect(r).toMatchObject({ feitos: 0, gravados: [], leituraMudou: false });
    expect(r.recusas).toEqual([expect.objectContaining({ chave: 'pdv:101', codigo: 'PRODUTO_MUDOU', regemIdAgora: b, regemNomeAgora: 'Hambúrguer B' })]);
    const precos = async () =>
      Object.fromEntries((await q(`select nome, preco_ifood::text as p from produto where id = any($1::uuid[])`, [[a, b]])).map((x: any) => [x.nome, x.p]));
    expect(await precos()).toEqual({ 'Hambúrguer A': '19.00', 'Hambúrguer B': '14.00' });
    expect(auditados.filter((x) => x.acao === 'conferencia_usou_preco_do_app')).toEqual([]);
    // Em lote também: a linha do A vai recusada e a outra linha do lote segue.
    const lote = await svc.usarPrecoDoApp(
      e.t,
      null,
      {
        canal: 'ifood',
        tipo: 'item',
        lidoEm: tela.lidoEm,
        linhas: [
          { chave: 'pdv:101', preco: 25, regemId: a },
          { chave: 'pdv:2052', preco: 29.9, regemId: e.p.xsalada },
        ],
      },
      gestor,
    );
    expect(lote).toMatchObject({ feitos: 1, gravados: [expect.objectContaining({ chave: 'pdv:2052', regemId: e.p.xsalada })] });
    expect(lote.recusas.map((x: any) => x.codigo)).toEqual(['PRODUTO_MUDOU']);
    expect(await precos()).toEqual({ 'Hambúrguer A': '19.00', 'Hambúrguer B': '14.00' });
    // A tela relê e mostra o B: confirmado para o B, grava no B — o que a pessoa viu.
    const relida = await svc.conferir(e.t, null, 'ifood', false);
    expect(relida.itens.find((l: any) => l.chave === 'pdv:101')).toMatchObject({ regem: { id: b, preco: 14 } });
    const ok = await svc.usarPrecoDoApp(e.t, null, { canal: 'ifood', tipo: 'item', lidoEm: relida.lidoEm, linhas: [{ chave: 'pdv:101', preco: 25, regemId: b }] }, gestor);
    expect(ok).toMatchObject({ feitos: 1, gravados: [{ chave: 'pdv:101', regemId: b, nome: 'Hambúrguer B', de: 14, para: 25 }] });
    expect(await precos()).toEqual({ 'Hambúrguer A': '19.00', 'Hambúrguer B': '25.00' });
  });

  it('INT-R1-59: a tela confirma os R$ 24 que mostra e outra sessão já leu R$ 32 — nada grava, a recusa traz os R$ 32; confirmado de novo, grava o que o servidor diz', async () => {
    const e = await empresa();
    cardapioIfood.itens.push({ pdv: '2095', nome: 'Combo da casa', categoria: 'Combos', preco: 24, promo: null, status: 'no_ar', ordem: 3 });
    const prod = (await q(`insert into produto (tenant_id, nome, codigo, preco_venda, preco_ifood, no_ifood) values ($1, 'Combo da casa', '2095', 30, 20, true) returning id`, [e.t]))[0].id;
    const primeira = await svc.conferir(e.t, null, 'ifood', false);
    expect(primeira.itens.find((l: any) => l.chave === 'pdv:2095')).toMatchObject({ situacao: 'preco', precos: [24], regem: { preco: 20 } });
    // Outra sessão lê de novo: agora R$ 32 no iFood.
    cardapioIfood.itens = cardapioIfood.itens.map((i: any) => (i.pdv === '2095' ? { ...i, preco: 32 } : i));
    await envelhecer(e.t, '1 hour');
    const outra = await svc.conferir(e.t, null, 'ifood', true);
    expect(outra.itens.find((l: any) => l.chave === 'pdv:2095')).toMatchObject({ precos: [32] });
    // A primeira tela confirma os R$ 24 que ainda mostra.
    const r = await svc.usarPrecoDoApp(e.t, null, { canal: 'ifood', tipo: 'item', lidoEm: primeira.lidoEm, linhas: [{ chave: 'pdv:2095', preco: 24, regemId: prod }] }, gestor);
    // Antes: gravava R$ 32 e a tela dizia "R$ 24".
    expect(r).toMatchObject({ feitos: 0, gravados: [], leituraMudou: true });
    expect(r.recusas).toEqual([expect.objectContaining({ chave: 'pdv:2095', codigo: 'PRECO_MUDOU', precoAgora: 32 })]);
    expect((await q(`select preco_ifood::text as p from produto where id = $1`, [prod]))[0].p).toBe('20.00');
    // Confirmado de novo com o valor de agora: grava, e a resposta diz o que FOI gravado (a tela escreve a frase com isso).
    const ok = await svc.usarPrecoDoApp(e.t, null, { canal: 'ifood', tipo: 'item', lidoEm: outra.lidoEm, linhas: [{ chave: 'pdv:2095', preco: 32, regemId: prod }] }, gestor);
    expect(ok).toMatchObject({ feitos: 1, recusas: [], leituraMudou: false, gravados: [{ chave: 'pdv:2095', regemId: prod, de: 20, para: 32 }] });
    expect((await q(`select preco_ifood::text as p from produto where id = $1`, [prod]))[0].p).toBe('32.00');
  });

  it('mandar o preço do Regem ao iFood: volta à fila do Orzuni DESTA loja (item e opção); só com preço diferente e preenchido', async () => {
    const e = await empresa({ lojas: 2 });
    await svc.conferir(e.t, e.lojas[0], 'ifood', false);
    await q(`delete from orzuni_envio where tenant_id = $1`, [e.t]);
    await svc.mandarPrecoAoApp(e.t, e.lojas[0], { canal: 'ifood', tipo: 'item', chave: 'pdv:2052' }, gestor);
    await svc.mandarPrecoAoApp(e.t, e.lojas[0], { canal: 'ifood', tipo: 'opcao', chave: 'pdv:A01' }, gestor);
    expect(await q(`select unidade_id, tipo, ref_id from orzuni_envio where tenant_id = $1 order by tipo`, [e.t])).toEqual([
      { unidade_id: e.lojas[0], tipo: 'preco_item', ref_id: e.p.xsalada },
      { unidade_id: e.lojas[0], tipo: 'preco_opcao', ref_id: e.bacon },
    ]);
    expect(auditados.map((a) => a.acao)).toEqual(['conferencia_mandou_preco_ao_app', 'conferencia_mandou_preco_ao_app']);
    await expect(svc.mandarPrecoAoApp(e.t, e.lojas[0], { canal: 'ifood', tipo: 'item', chave: 'pdv:2051' }, gestor)).rejects.toMatchObject({ status: 409 });
    // Sem ter lido o app nesta loja, nada a mandar.
    await expect(svc.mandarPrecoAoApp(e.t, e.lojas[1], { canal: 'ifood', tipo: 'item', chave: 'pdv:2052' }, gestor)).rejects.toMatchObject({
      status: 409,
      response: { message: expect.stringMatching(/Ler agora/) },
    });
  });

  it('tirar o "Está no iFood": só a linha "só no Regem"; ignorar e desfazer por loja e app, auditados', async () => {
    const e = await empresa();
    await svc.conferir(e.t, null, 'ifood', false);
    await expect(svc.tirarDoApp(e.t, null, { canal: 'ifood', chave: `regem:${e.p.xbacon}` }, gestor)).rejects.toMatchObject({ status: 409 });
    expect(await svc.tirarDoApp(e.t, null, { canal: 'ifood', chave: `regem:${e.p.hotdog}` }, gestor)).toEqual({ ok: true, mudou: true });
    expect((await q(`select no_ifood from produto where id = $1`, [e.p.hotdog]))[0].no_ifood).toBe(false);
    expect(situacoes((await svc.conferir(e.t, null, 'ifood', false)).itens)).not.toHaveProperty('Hot dog');

    expect(await svc.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:3000', nome: 'Combo do app' }, gestor)).toEqual({ ok: true, ignorada: true });
    await svc.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:3000', nome: 'Combo do app' }, gestor); // repetir não duplica
    const r = await svc.conferir(e.t, null, 'ifood', false);
    expect(situacoes(r.itens)['Combo do app']).toBe('ignorada');
    expect(r.canais.ifood.pendentes).toBe(2); // X-Salada (preço) e a opção Bacon extra
    expect((await svc.conferir(e.t, null, '99food', false)).itens.every((l) => l.situacao !== 'ignorada')).toBe(true); // por app
    await svc.desfazer(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:3000' }, gestor);
    expect(situacoes((await svc.conferir(e.t, null, 'ifood', false)).itens)['Combo do app']).toBe('soApp');
    expect(auditados.map((a) => a.acao)).toEqual(['conferencia_tirou_do_app', 'conferencia_ignorou', 'conferencia_desfez_ignorar']);
    await expect(svc.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'qualquer' }, gestor)).rejects.toMatchObject({ status: 400 });
  });

  it('o "Ignorar" com prazo (mig 646) vale até o dia dito, volta a aparecer depois, e uma escolha nova vale mesmo com a antiga vencida', async () => {
    const e = await empresa();
    await svc.conferir(e.t, null, 'ifood', false);
    const loja = e.lojas[0];
    const linha = { canal: 'ifood', tipo: 'item', chave: 'pdv:3000', nome: 'Combo do app' };
    const lidas = leiturasIfood;
    const situacao = async () => situacoes((await svc.itensGuardados(e.t, loja)).ifood.itens)['Combo do app'];
    const daqui = somarDias(hojeISO(), 30);
    for (const ate of ['2020-01-01', '2027-02-30', 'amanhã', 30]) await expect(svc.ignorar(e.t, null, { ...linha, ate }, gestor)).rejects.toMatchObject({ status: 400 });
    await svc.ignorar(e.t, null, { ...linha, ate: daqui }, gestor);
    expect(await situacao()).toBe('ignorada');
    expect(auditados.at(-1)).toMatchObject({ acao: 'conferencia_ignorou', detalhe: { ate: daqui } });
    await q("update conferencia_app_ignorado set ate = ($2::date - 1) where tenant_id = $1", [e.t, hojeISO()]);
    expect(await situacao()).toBe('soApp');
    await svc.ignorar(e.t, null, linha, gestor);
    expect(await situacao()).toBe('ignorada');
    expect(await q('select ate from conferencia_app_ignorado where tenant_id = $1', [e.t])).toEqual([{ ate: null }]);
    expect(leiturasIfood).toBe(lidas); // `itensGuardados` nunca chama o app
  });

  it('INT-R1-42: dois "Combo" sem código em categorias diferentes — ignorar um esconde só ele; o "Ignorar" de chave antiga vale só na mesma loja, app e tipo', async () => {
    const e = await empresa({ lojas: 2 });
    const loja = e.lojas[0];
    cardapioIfood.itens.push(
      { pdv: '', nome: 'Combo', categoria: 'Combos', preco: 24, promo: null, status: 'no_ar', ordem: 3 },
      { pdv: '', nome: 'Combo', categoria: 'Promoções', preco: 32, promo: null, status: 'no_ar', ordem: 4 },
    );
    const combos = async () => (await svc.conferir(e.t, loja, 'ifood', false)).itens.filter((l: any) => l.nome === 'Combo');
    const antes = await combos();
    expect(antes.map((l: any) => l.situacao)).toEqual(['naoLiga', 'naoLiga']);
    const primeira = antes.find((l: any) => l.precos[0] === 24)!;
    await svc.ignorar(e.t, loja, { canal: 'ifood', tipo: 'item', chave: primeira.chave, nome: 'Combo' }, gestor);
    const depois = await combos();
    // Antes: as duas "ignoradas" (a mesma chave `nome:combo`).
    expect(depois.find((l: any) => l.precos[0] === 24)).toMatchObject({ situacao: 'ignorada' });
    expect(depois.find((l: any) => l.precos[0] === 32)).toMatchObject({ situacao: 'naoLiga' });
    await svc.desfazer(e.t, loja, { canal: 'ifood', tipo: 'item', chave: primeira.chave }, gestor);

    // O "Ignorar" gravado antes da correção (`nome:combo`), com um "Combo" só na leitura: vale na loja, no app e no tipo dele.
    cardapioIfood.itens = cardapioIfood.itens.filter((i: any) => !(i.nome === 'Combo' && i.categoria === 'Promoções'));
    await envelhecer(e.t, '1 hour');
    await svc.conferir(e.t, loja, 'ifood', true);
    const antiga = (u: string, canal: string, tipo: string) =>
      q(`insert into conferencia_app_ignorado (tenant_id, unidade_id, canal, tipo, chave, nome) values ($1, $2, $3, $4, 'nome:combo', 'Combo')`, [e.t, u, canal, tipo]);
    await antiga(e.lojas[1], 'ifood', 'item');
    await antiga(loja, '99food', 'item');
    await antiga(loja, 'ifood', 'opcao');
    expect((await combos())[0]).toMatchObject({ situacao: 'naoLiga', chave: 'nome:combos|combo' });
    await antiga(loja, 'ifood', 'item');
    expect((await combos())[0]).toMatchObject({ situacao: 'ignorada', chave: 'nome:combo' });
    // O "Desfazer" acha o registro antigo pela chave que a linha leva.
    await svc.desfazer(e.t, loja, { canal: 'ifood', tipo: 'item', chave: 'nome:combo' }, gestor);
    expect((await combos())[0]).toMatchObject({ situacao: 'naoLiga', chave: 'nome:combos|combo' });
  });

  it('(r2-7) o mesmo item em duas categorias do iFood: o "Ignorar" da linha segue com as categorias mudando; o "Desfazer" tira os de antes, por categoria', async () => {
    const e = await empresa();
    const ms = (categoria: string, ordem: number) => ({ pdv: 'MS1', nome: 'Milk-shake', categoria, preco: 18, promo: null, status: 'no_ar', ordem });
    // Outro nome com o mesmo código: o código continua repetido no app, e a linha do Milk-shake é a juntada.
    const morango = { pdv: 'MS1', nome: 'Milk-shake de morango', categoria: 'Bebidas', preco: 20, promo: null, status: 'no_ar', ordem: 30 };
    const ler = async (...categorias: string[]) => {
      cardapioIfood.itens = cardapioIfood.itens.filter((i: any) => i.pdv !== 'MS1').concat(categorias.map((c, i) => ms(c, 10 + i)), morango);
      await envelhecer(e.t, '1 hour');
      return milkshake(true);
    };
    const milkshake = async (lerAgora = false) => (await svc.conferir(e.t, null, 'ifood', lerAgora)).itens.find((l: any) => l.nome === 'Milk-shake');
    const gravadas = async () => (await q(`select chave from conferencia_app_ignorado where tenant_id = $1 order by chave`, [e.t])).map((r) => r.chave);

    expect(await ler('Bebidas', 'Sobremesas')).toMatchObject({ chave: 'pdv:MS1|milk-shake', situacao: 'naoLiga', grupos: ['Bebidas', 'Sobremesas'] });
    // Os "Ignorar" de antes da mig 610, um por categoria (cada aparição era uma linha): os dois escondem a linha juntada.
    const loja = (await q(`select id from unidade where tenant_id = $1`, [e.t]))[0].id;
    for (const chave of ['pdv:MS1|milk-shake|bebidas', 'pdv:MS1|milk-shake|sobremesas'])
      await q(`insert into conferencia_app_ignorado (tenant_id, unidade_id, canal, tipo, chave, nome) values ($1, $2, 'ifood', 'item', $3, 'Milk-shake')`, [e.t, loja, chave]);
    expect(await milkshake()).toMatchObject({ situacao: 'ignorada', chave: 'pdv:MS1|milk-shake|bebidas', outrasChavesDoIgnorar: ['pdv:MS1|milk-shake|sobremesas'] });
    // O "Desfazer" tira os dois — antes, tirava um e o outro ficava gravado.
    await svc.desfazer(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:MS1|milk-shake|bebidas' }, gestor);
    expect(await gravadas()).toEqual([]);
    expect(await milkshake()).toMatchObject({ situacao: 'naoLiga', chave: 'pdv:MS1|milk-shake' });
    expect(auditados.at(-1)).toMatchObject({
      acao: 'conferencia_desfez_ignorar',
      detalhe: { chave: 'pdv:MS1|milk-shake|bebidas', chaves: ['pdv:MS1|milk-shake|bebidas', 'pdv:MS1|milk-shake|sobremesas'] },
    });

    // Ignorar agora (a chave da linha, sem a categoria) e o app mudar as categorias: reordenar, tirar de uma, criar uma de nome menor.
    await svc.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:MS1|milk-shake', nome: 'Milk-shake' }, gestor);
    for (const categorias of [['Sobremesas', 'Bebidas'], ['Sobremesas'], ['Bebidas', 'Sobremesas', 'Açaí']]) {
      expect([categorias, await ler(...categorias)]).toEqual([categorias, expect.objectContaining({ situacao: 'ignorada', chave: 'pdv:MS1|milk-shake' })]);
      expect(await gravadas()).toEqual(['pdv:MS1|milk-shake']);
    }
  });

  it('(r3-5) o "Desfazer" com a tela de antes de o app reordenar (e tirar de uma categoria): tira TODOS os da mesma linha, e a resposta diz se ela ainda está escondida', async () => {
    const e = await empresa();
    const ms = (categoria: string, ordem: number) => ({ pdv: 'MS1', nome: 'Milk-shake', categoria, preco: 18, promo: null, status: 'no_ar', ordem });
    const morango = { pdv: 'MS1', nome: 'Milk-shake de morango', categoria: 'Bebidas', preco: 20, promo: null, status: 'no_ar', ordem: 30 };
    const ler = async (...categorias: string[]) => {
      cardapioIfood.itens = cardapioIfood.itens.filter((i: any) => i.pdv !== 'MS1').concat(categorias.map((c, i) => ms(c, 10 + i)), morango);
      await envelhecer(e.t, '1 hour');
      return milkshake(true);
    };
    const milkshake = async (lerAgora = false) => (await svc.conferir(e.t, null, 'ifood', lerAgora)).itens.find((l: any) => l.nome === 'Milk-shake');
    const gravadas = async () => (await q(`select chave from conferencia_app_ignorado where tenant_id = $1 order by chave`, [e.t])).map((r) => r.chave);
    const loja = (await q(`select id from unidade where tenant_id = $1`, [e.t]))[0].id;
    const deAntes = async (...chaves: string[]) => {
      for (const chave of chaves)
        await q(`insert into conferencia_app_ignorado (tenant_id, unidade_id, canal, tipo, chave, nome) values ($1, $2, 'ifood', 'item', $3, 'Milk-shake')`, [e.t, loja, chave]);
    };

    // A tela mostrou a linha com a chave de Bebidas (a 1ª categoria no app).
    await ler('Bebidas', 'Sobremesas');
    await deAntes('pdv:MS1|milk-shake|bebidas', 'pdv:MS1|milk-shake|sobremesas');
    expect(await milkshake()).toMatchObject({ situacao: 'ignorada', chave: 'pdv:MS1|milk-shake|bebidas' });
    // Antes do clique, o app reordenou: agora a linha mostra a de Sobremesas, e a de Bebidas é "a outra".
    expect(await ler('Sobremesas', 'Bebidas')).toMatchObject({ situacao: 'ignorada', chave: 'pdv:MS1|milk-shake|sobremesas' });
    // O "Desfazer" da tela antiga (a de Bebidas): tira as duas — antes, tirava uma e a linha seguia escondida.
    await expect(svc.desfazer(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:MS1|milk-shake|bebidas' }, gestor)).resolves.toEqual({ ok: true, ignorada: false });
    expect(await gravadas()).toEqual([]);
    expect(await milkshake()).toMatchObject({ situacao: 'naoLiga', chave: 'pdv:MS1|milk-shake' });

    // O app tirou o item de Bebidas: a chave de Bebidas não aparece mais em linha nenhuma, e ainda assim acha a de Sobremesas.
    await deAntes('pdv:MS1|milk-shake|bebidas', 'pdv:MS1|milk-shake|sobremesas');
    expect(await ler('Sobremesas')).toMatchObject({ situacao: 'ignorada', chave: 'pdv:MS1|milk-shake|sobremesas' });
    await expect(svc.desfazer(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:MS1|milk-shake|bebidas' }, gestor)).resolves.toEqual({ ok: true, ignorada: false });
    expect(await gravadas()).toEqual([]);
    expect(await milkshake()).toMatchObject({ situacao: 'naoLiga' });

    // O "Ignorar" do morango (outra linha, o mesmo código) fica.
    const doMorango = (await svc.conferir(e.t, null, 'ifood', false)).itens.find((l: any) => l.nome === 'Milk-shake de morango')!;
    await svc.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: doMorango.chave, nome: doMorango.nome }, gestor);
    await deAntes('pdv:MS1|milk-shake|sobremesas');
    await svc.desfazer(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:MS1|milk-shake|sobremesas' }, gestor);
    expect(await gravadas()).toEqual([doMorango.chave]);
  });

  it('(r3-4) ligar a um produto INATIVO: 409 com o motivo e o caminho para reativar, nada gravado; reativado, liga', async () => {
    const e = await empresa();
    const lida = await svc.conferir(e.t, null, 'ifood', false);
    const pelaTela = (chave: string, produtoId: string) => {
      const l = lida.itens.find((x: any) => x.chave === chave)!;
      return { canal: 'ifood', chave, produtoId, lidoEm: lida.lidoEm, previa: previaDoLigar(l) };
    };
    // A cópia que o "Juntar" inativou (ou qualquer produto inativo): o Ligar daria a ela o código do app.
    const inativo = (await q(`insert into produto (tenant_id, nome, preco_venda, ativo) values ($1, 'Combo (cópia)', 50, false) returning id`, [e.t]))[0].id;
    auditados.length = 0;
    await expect(svc.ligar(e.t, null, pelaTela('pdv:3000', inativo), gestor)).rejects.toMatchObject({
      status: 409,
      response: { code: 'PRODUTO_INATIVO', message: expect.stringContaining('ative o produto antes de ligar (Cadastros › Cardápio, "Reativar")') },
    });
    expect(await q(`select codigo, no_ifood, preco_ifood from produto where id = $1`, [inativo])).toEqual([{ codigo: null, no_ifood: false, preco_ifood: null }]);
    expect(auditados.filter((a) => a.acao === 'conferencia_ligou_ao_app')).toEqual([]);
    await q(`update produto set ativo = true where id = $1`, [inativo]);
    await expect(svc.ligar(e.t, null, pelaTela('pdv:3000', inativo), gestor)).resolves.toMatchObject({ frase: expect.stringContaining('código 3000') });
  });

  it('INT-R1-42 (rodada 2): os dois "Combo" iguais não se ignoram (409); o "Ignorar" que a leitura nova tornou ambíguo sai, com a trilha; o "Combo#2" só se esconde sozinho', async () => {
    const e = await empresa();
    cardapioIfood.itens.push(
      { pdv: '', nome: 'Combo', categoria: 'Combos', preco: 24, promo: null, status: 'no_ar', ordem: 3 },
      { pdv: '', nome: 'Combo#2', categoria: 'Combos', preco: 44, promo: null, status: 'no_ar', ordem: 4 },
    );
    const combos = async (ler = false) => (await svc.conferir(e.t, null, 'ifood', ler)).itens.filter((l: any) => l.nome.startsWith('Combo') && l.nome !== 'Combo do app');
    // Um "Combo" só: ignorado (chave única).
    const um = (await combos()).find((l: any) => l.precos[0] === 24)!;
    await svc.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: um.chave, nome: 'Combo' }, gestor);
    expect((await combos()).find((l: any) => l.precos[0] === 24)).toMatchObject({ situacao: 'ignorada' });

    // A releitura traz um segundo "Combo" igual (R$ 32): os dois ficam ambíguos — o "Ignorar" de antes SAI (a escolha se refaz).
    cardapioIfood.itens.push({ pdv: '', nome: 'Combo', categoria: 'Combos', preco: 32, promo: null, status: 'no_ar', ordem: 5 });
    auditados.length = 0;
    await envelhecer(e.t, '1 hour');
    const depois = await combos(true);
    expect(depois.filter((l: any) => l.nome === 'Combo').map((l: any) => [l.precos[0], l.situacao, l.ambigua]).sort()).toEqual([
      [24, 'naoLiga', true],
      [32, 'naoLiga', true],
    ]);
    expect(await q(`select chave from conferencia_app_ignorado where tenant_id = $1`, [e.t])).toEqual([]);
    expect(auditados).toEqual([
      expect.objectContaining({ acao: 'conferencia_ignorar_ambiguo_saiu', detalhe: expect.objectContaining({ canal: 'ifood', itens: [expect.objectContaining({ chave: um.chave })] }) }),
    ]);
    // Ignorar um dos dois: 409 com o motivo — nada é gravado.
    const de32 = depois.find((l: any) => l.precos[0] === 32)!;
    await expect(svc.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: de32.chave, nome: 'Combo' }, gestor)).rejects.toMatchObject({
      status: 409,
      response: { code: 'LINHA_AMBIGUA' },
    });
    expect(await q(`select chave from conferencia_app_ignorado where tenant_id = $1`, [e.t])).toEqual([]);
    // O "Combo#2" tem chave própria (o `#` escapado): ignorá-lo esconde só ele.
    const combo2 = depois.find((l: any) => l.nome === 'Combo#2')!;
    expect(combo2.chave).toBe('nome:combos|combo%232');
    await svc.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: combo2.chave, nome: 'Combo#2' }, gestor);
    expect((await combos()).filter((l: any) => l.situacao === 'ignorada').map((l: any) => l.precos[0])).toEqual([44]);
    // Uma chave que a leitura não tem: 409 (leia de novo), nunca um "Ignorar" solto.
    await expect(svc.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'nome:combos|combo#9', nome: 'x' }, gestor)).rejects.toMatchObject({ status: 409 });
  });

  it('ligar a um produto: o produto ganha o código do app e copia o "Está no", o preço e a pausa — nada vai a este app', async () => {
    const e = await empresa({ lojas: 2 });
    cardapioIfood.itens.push({ pdv: '2090', nome: 'Batata do app', categoria: 'Porções', preco: 18, promo: null, status: 'pausado', ordem: 3 });
    const semCodigo = (await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, 'Combo da casa', 50) returning id`, [e.t]))[0].id;
    const daOutraLoja = (await q(`insert into produto (tenant_id, unidade_id, nome, preco_venda) values ($1, $2, 'Da loja 2', 10) returning id`, [e.t, e.lojas[1]]))[0].id;
    let lida = await svc.conferir(e.t, e.lojas[0], 'ifood', false);
    await q(`delete from orzuni_envio where tenant_id = $1`, [e.t]);
    await q(`delete from food99_envio where tenant_id = $1`, [e.t]);
    // O corpo como a gaveta manda (INT-R1-86): a prévia da linha que ela mostrou e a leitura dela.
    const pelaTela = (chave: string, produtoId?: string) => {
      const l = lida.itens.find((x: any) => x.chave === chave);
      return { canal: 'ifood', chave, produtoId, lidoEm: lida.lidoEm, previa: l ? previaDoLigar(l) : { pdv: chave.replace(/^pdv:/, ''), preco: null, pausado: false } };
    };

    // "Ligar a um produto": o produto sem código vira o combo do app (código, "Está no iFood", preço; não pausado lá).
    const r = await svc.ligar(e.t, e.lojas[0], pelaTela('pdv:3000', semCodigo), gestor);
    expect(r.frase).toBe('"Combo da casa" está ligado a "Combo do app" do iFood (código 3000). Nada mudou no iFood.');
    expect(await q(`select codigo, no_ifood, preco_ifood::text as p, canais_pausados from produto where id = $1`, [semCodigo])).toEqual([
      { codigo: '3000', no_ifood: true, p: '59.90', canais_pausados: [] },
    ]);
    // "Corrigir o código": o hot dog (só no Regem, 2080) vira a batata do app, que está PAUSADA lá — a pausa vem junto.
    await svc.ligar(e.t, e.lojas[0], pelaTela('pdv:2090', e.p.hotdog), gestor);
    expect(await q(`select codigo, preco_ifood::text as p, canais_pausados from produto where id = $1`, [e.p.hotdog])).toEqual([
      { codigo: '2090', p: '18.00', canais_pausados: ['ifood'] },
    ]);
    // Nada foi à fila do iFood (a marca da transação cala o gatilho dele — mig 406).
    expect(await q(`select tipo from orzuni_envio where tenant_id = $1`, [e.t])).toEqual([]);
    const linhas = (await svc.conferir(e.t, e.lojas[0], 'ifood', false)).itens;
    expect(situacoes(linhas)).toMatchObject({ 'Combo do app': 'igual', 'Batata do app': 'igual' });
    expect(linhas.find((x) => x.nome === 'Hot dog')).toBeUndefined();
    expect(auditados.filter((a) => a.acao === 'conferencia_ligou_ao_app').map((a) => a.detalhe)).toEqual([
      expect.objectContaining({ canal: 'ifood', nome: 'Combo da casa', codigo: { de: null, para: '3000' }, preco: { de: null, para: 59.9 }, pausado: { de: false, para: false } }),
      expect.objectContaining({ nome: 'Hot dog', codigo: { de: '2080', para: '2090' }, preco: { de: 19.9, para: 18 }, pausado: { de: false, para: true } }),
    ]);

    // O código vale para todos os canais: o X-Bacon (também na 99) ligado a outro item do iFood muda de código, e o gatilho
    // da 99 segue como sempre (o produto passa a ligar ao item da 99 com o código novo).
    cardapioIfood.itens.push({ pdv: '4000', nome: 'Bacon duplo do app', categoria: 'Burgers', preco: 49.9, promo: null, status: 'no_ar', ordem: 4 });
    await q(`update conferencia_app_leitura set lido_em = now() - interval '1 minute' where tenant_id = $1`, [e.t]);
    lida = await svc.conferir(e.t, e.lojas[0], 'ifood', true);
    await svc.ligar(e.t, e.lojas[0], pelaTela('pdv:4000', e.p.xbacon), gestor);
    expect(await q(`select tipo from orzuni_envio where tenant_id = $1`, [e.t])).toEqual([]);
    expect((await q(`select tipo from food99_envio where tenant_id = $1 order by tipo`, [e.t])).map((x) => x.tipo)).toEqual(['preco_item', 'status_item']);

    // Recusas: a linha que não está "só no app", o produto de outra loja, sem produto.
    await expect(svc.ligar(e.t, e.lojas[0], pelaTela('pdv:2052', semCodigo), gestor)).rejects.toMatchObject({ status: 409 });
    cardapioIfood.itens.push({ pdv: '5000', nome: 'Novo do app', categoria: 'Burgers', preco: 10, promo: null, status: 'no_ar', ordem: 5 });
    await q(`update conferencia_app_leitura set lido_em = now() - interval '1 minute' where tenant_id = $1`, [e.t]);
    lida = await svc.conferir(e.t, e.lojas[0], 'ifood', true);
    await expect(svc.ligar(e.t, e.lojas[0], pelaTela('pdv:5000', daOutraLoja), gestor)).rejects.toMatchObject({ status: 404 });
    await expect(svc.ligar(e.t, e.lojas[0], pelaTela('pdv:5000'), gestor)).rejects.toMatchObject({ status: 400 });
    // Outro produto ganhou o código depois da leitura: a linha deixa de estar "só no app" e a ligação é recusada.
    await q(`insert into produto (tenant_id, nome, codigo, preco_venda) values ($1, 'Pegou o 5000', '5000', 10)`, [e.t]);
    await expect(svc.ligar(e.t, e.lojas[0], pelaTela('pdv:5000', semCodigo), gestor)).rejects.toMatchObject({ status: 409 });
    expect((await q(`select codigo from produto where id = $1`, [semCodigo]))[0].codigo).toBe('3000');
  });

  it('INT-R1-86: a prévia mostrou a Batata 909 a R$ 14 e disponível; outra leitura trouxe R$ 22 e pausado — o Ligar da gaveta antiga não grava; com a prévia nova, grava', async () => {
    const e = await empresa();
    cardapioIfood.itens.push({ pdv: '909', nome: 'Batata do app', categoria: 'Porções', preco: 14, promo: null, status: 'no_ar', ordem: 3 });
    const batata = (await q(`insert into produto (tenant_id, nome, preco_venda, preco_ifood) values ($1, 'Batata', 12, 16) returning id`, [e.t]))[0].id as string;
    const tela = await svc.conferir(e.t, null, 'ifood', false);
    const naGaveta = tela.itens.find((x: any) => x.chave === 'pdv:909')!;
    expect(naGaveta).toMatchObject({ situacao: 'soApp', precos: [14], pausado: false });
    const vista = previaDoLigar(naGaveta);
    expect(vista).toEqual({ pdv: '909', preco: 14, pausado: false });
    // Antes da confirmação, outra leitura válida: o mesmo código, agora R$ 22 e pausado no iFood.
    cardapioIfood.itens = cardapioIfood.itens.map((i: any) => (i.pdv === '909' ? { ...i, preco: 22, status: 'pausado' } : i));
    await envelhecer(e.t, '1 hour');
    const outra = await svc.conferir(e.t, null, 'ifood', true);
    expect(outra.itens.find((x: any) => x.chave === 'pdv:909')).toMatchObject({ precos: [22], pausado: true });
    // A solicitação da gaveta original: antes gravava a Batata a R$ 22 e pausada no iFood ("sucesso").
    const original = { canal: 'ifood', chave: 'pdv:909', produtoId: batata, lidoEm: tela.lidoEm, previa: vista };
    await expect(svc.ligar(e.t, null, original, gestor)).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'PREVIA_MUDOU',
        message: expect.stringMatching(/agora R\$ 22,00, pausado, código 909 — você viu R\$ 14,00, disponível, código 909/),
        details: { mudou: ['preco', 'pausa'], agora: { pdv: '909', preco: 22, pausado: true }, vista },
      },
    });
    expect(await q(`select codigo, no_ifood, preco_ifood::text as p, canais_pausados from produto where id = $1`, [batata])).toEqual([
      { codigo: null, no_ifood: false, p: '16.00', canais_pausados: [] },
    ]);
    expect(auditados.filter((x) => x.acao === 'conferencia_ligou_ao_app')).toEqual([]);
    // A tela relê e mostra a prévia nova: ligado com o que a pessoa viu agora (R$ 22 e pausado).
    const ok = await svc.ligar(e.t, null, { ...original, lidoEm: outra.lidoEm, previa: previaDoLigar(outra.itens.find((x: any) => x.chave === 'pdv:909')!) }, gestor);
    expect(ok).toMatchObject({ ok: true, leituraMudou: false });
    expect(await q(`select codigo, no_ifood, preco_ifood::text as p, canais_pausados from produto where id = $1`, [batata])).toEqual([
      { codigo: '909', no_ifood: true, p: '22.00', canais_pausados: ['ifood'] },
    ]);
  });

  it('INT-R1-86: o corpo do Ligar (V158) — sem a prévia, a tela de antes (409 CONFIRME_A_PREVIA); prévia ou leitura inválidas, 400 — nada grava', async () => {
    const e = await empresa();
    const prod = (await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, 'Sem código', 12) returning id`, [e.t]))[0].id as string;
    const tela = await svc.conferir(e.t, null, 'ifood', false);
    const previa = previaDoLigar(tela.itens.find((x: any) => x.chave === 'pdv:3000')!);
    const corpo = (extra: Record<string, unknown>) => ({ canal: 'ifood', chave: 'pdv:3000', produtoId: prod, lidoEm: tela.lidoEm, previa, ...extra });
    await expect(svc.ligar(e.t, null, { canal: 'ifood', chave: 'pdv:3000', produtoId: prod }, gestor)).rejects.toMatchObject({
      status: 409,
      response: { code: 'CONFIRME_A_PREVIA' },
    });
    for (const p of [null, 'x', { ...previa, pdv: '' }, { ...previa, preco: '59.90' }, { ...previa, preco: 59.999 }, { ...previa, preco: -1 }, { ...previa, pausado: 'nao' }])
      await expect(svc.ligar(e.t, null, corpo({ previa: p }), gestor)).rejects.toMatchObject({ status: 400 });
    await expect(svc.ligar(e.t, null, corpo({ lidoEm: undefined }), gestor)).rejects.toMatchObject({ status: 400 });
    await expect(svc.ligar(e.t, null, corpo({ lidoEm: 'ontem' }), gestor)).rejects.toMatchObject({ status: 400 });
    // O código da prévia diferente do da linha (outra linha na gaveta): 409 com a prévia nova.
    await expect(svc.ligar(e.t, null, corpo({ previa: { ...previa, pdv: '3001' } }), gestor)).rejects.toMatchObject({
      status: 409,
      response: { code: 'PREVIA_MUDOU', details: { mudou: ['codigo'] } },
    });
    expect((await q(`select codigo from produto where id = $1`, [prod]))[0].codigo).toBeNull();
  });

  it('marcar os que batem pelo código: "sem a marca" vira marcado e copia a pausa e o preço em branco — nada vai a app nenhum', async () => {
    const e = await empresa({ lojas: 2 });
    cardapioIfood.itens.push(
      { pdv: '2090', nome: 'Batata do app', categoria: 'Porções', preco: 18, promo: null, status: 'pausado', ordem: 3 },
      { pdv: '2091', nome: 'Onion do app', categoria: 'Porções', preco: 19.9, promo: null, status: 'no_ar', ordem: 4 },
      { pdv: '2092', nome: 'Cheddar do app', categoria: 'Burgers', preco: 34.9, promo: null, status: 'no_ar', ordem: 5 },
      { pdv: '2093', nome: 'Kids do app', categoria: 'Combos', preco: 29.9, promo: null, status: 'no_ar', ordem: 6 },
    );
    const produto = async (cols: Record<string, any>) => {
      const c = { tenant_id: e.t, preco_venda: 25, ...cols };
      const k = Object.keys(c);
      return (await q(`insert into produto (${k.join(',')}) values (${k.map((_, i) => `$${i + 1}`).join(',')}) returning id`, Object.values(c)))[0].id as string;
    };
    // Os produtos do cadastro antigo: com o código certo e SEM a marca "Está no iFood".
    const batata = await produto({ nome: 'Batata', codigo: '2090', na_99: true, preco_99: 20 });
    const onion = await produto({ nome: 'Onion', codigo: ' 2091 ', pausado_estoque: true, canais_pausados: JSON.stringify(['ifood']) });
    const cheddar = await produto({ nome: 'Cheddar', codigo: '2092', preco_ifood: 33.9 });
    const kids = await produto({ nome: 'Kids', codigo: '2093', ativo: false });
    // Esgotado pelo estoque só nesta loja (mig 260): o diálogo do "Marcar" avisa.
    await q(
      `insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado) values (md5($1::text || $2::text)::uuid, $3, $1::uuid, $2::uuid, true)`,
      [cheddar, e.lojas[0], e.t],
    );
    const r = await svc.conferir(e.t, e.lojas[0], 'ifood', false);
    expect(situacoes(r.itens)).toMatchObject({ 'Batata do app': 'semMarca', 'Onion do app': 'semMarca', 'Cheddar do app': 'semMarca', 'Kids do app': 'semMarca' });
    expect(r.itens.find((l) => l.nome === 'Kids do app')).toMatchObject({ motivo: 'inativoNoRegem', regem: { id: kids, ativo: false } });
    expect(r.itens.find((l) => l.nome === 'Batata do app')).toMatchObject({ motivo: null, pausado: true, precos: [18], regem: { id: batata, preco: null } });
    // Esgotado pelo estoque: em todas as lojas (Onion, a coluna) ou só nesta (Cheddar); a Batata não.
    expect(r.itens.find((l) => l.nome === 'Onion do app')!.regem).toMatchObject({ esgotado: true });
    expect(r.itens.find((l) => l.nome === 'Cheddar do app')!.regem).toMatchObject({ esgotado: true });
    expect(r.itens.find((l) => l.nome === 'Batata do app')!.regem).not.toHaveProperty('esgotado');
    // O aviso de Produtos e preços: só os que a marcação pega (o inativo fica de fora); a 99 ainda não foi lida.
    expect(await svc.semMarca(e.t, e.lojas[0])).toEqual({ canais: { ifood: { semMarca: 3, lidoEm: r.lidoEm }, '99food': null } });
    expect(((await svc.resumoGuardado(e.t, e.lojas[0])) as any).canais.ifood.porSituacao).toMatchObject({ semAMarca: 4 });
    await q(`delete from orzuni_envio where tenant_id = $1`, [e.t]);
    await q(`delete from food99_envio where tenant_id = $1`, [e.t]);

    const m = await svc.marcarPeloCodigo(e.t, e.lojas[0], { canal: 'ifood', chaves: ['pdv:2090', 'pdv:2091', 'pdv:2092', 'pdv:2093', 'pdv:2051', 'pdv:9999'] }, gestor);
    expect(m.feitos).toBe(3);
    expect(Object.fromEntries(m.recusas.map((x: any) => [x.chave, x.motivo]))).toEqual({
      'pdv:2093': '"Kids" está inativo no Regem: ative o produto antes de marcar.',
      'pdv:2051': '"X-Bacon" não está na situação "Sem a marca".',
      'pdv:9999': 'Não está na última leitura do app — leia de novo.',
    });
    const estado = (id: string) => q(`select no_ifood, na_99, preco_ifood::text as pi, preco_99::text as p99, canais_pausados from produto where id = $1`, [id]).then((x) => x[0]);
    // A pausa do app vem (pausado lá = pausado no Regem para o iFood; no ar lá tira a pausa do iFood); o preço do app só no
    // preço em branco — o do Regem preenchido fica; a 99 não muda.
    expect(await estado(batata)).toEqual({ no_ifood: true, na_99: true, pi: '18.00', p99: '20.00', canais_pausados: ['ifood'] });
    expect(await estado(onion)).toEqual({ no_ifood: true, na_99: false, pi: '19.90', p99: null, canais_pausados: [] });
    expect(await estado(cheddar)).toEqual({ no_ifood: true, na_99: false, pi: '33.90', p99: null, canais_pausados: [] });
    expect((await estado(kids)).no_ifood).toBe(false);
    // NADA foi a app nenhum: o gatilho do iFood calado pela marca da transação (mig 406), o da 99 sem nada a mandar.
    expect(await q(`select tipo from orzuni_envio where tenant_id = $1`, [e.t])).toEqual([]);
    expect(await q(`select tipo from food99_envio where tenant_id = $1`, [e.t])).toEqual([]);
    expect(auditados.filter((a) => a.acao === 'conferencia_marcou_pelo_codigo')).toEqual([
      expect.objectContaining({
        tenantId: e.t,
        unidadeId: e.lojas[0],
        detalhe: expect.objectContaining({
          canal: 'ifood',
          loja: 'Loja 1',
          itens: expect.arrayContaining([
            { id: batata, nome: 'Batata', preco: { de: null, para: 18 }, pausado: { de: false, para: true } },
            { id: onion, nome: 'Onion', preco: { de: null, para: 19.9 }, pausado: { de: true, para: false } },
            { id: cheddar, nome: 'Cheddar', preco: { de: 33.9, para: 33.9 }, pausado: { de: false, para: false } },
          ]),
        }),
      }),
    ]);
    // Depois de marcar: a lista volta às situações de sempre; marcar de novo não faz nada; o aviso zera.
    expect(situacoes((await svc.conferir(e.t, e.lojas[0], 'ifood', false)).itens)).toMatchObject({
      'Batata do app': 'igual',
      'Onion do app': 'igual',
      'Cheddar do app': 'preco',
      'Kids do app': 'semMarca',
    });
    expect((await svc.marcarPeloCodigo(e.t, e.lojas[0], { canal: 'ifood', chaves: ['pdv:2090'] }, gestor)).feitos).toBe(0);
    expect(((await svc.semMarca(e.t, e.lojas[0])) as any).canais.ifood.semMarca).toBe(0);
    // E agora o preço que muda no Regem VAI ao iFood (a marca ligada).
    await q(`update produto set preco_ifood = 19 where id = $1`, [batata]);
    // (o produto é de todas as lojas: vai à fila de cada loja ligada ao Orzuni)
    expect(await q(`select distinct tipo, ref_id from orzuni_envio where tenant_id = $1`, [e.t])).toEqual([{ tipo: 'preco_item', ref_id: batata }]);

    // Alguém mexe no produto entre a leitura e a gravação: a gravação condicional deixa de fora, com o motivo.
    cardapioIfood.itens.push({ pdv: '2094', nome: 'Molho do app', categoria: 'Porções', preco: 3, promo: null, status: 'no_ar', ordem: 7 });
    const molho = await produto({ nome: 'Molho', codigo: '2094' });
    await envelhecer(e.t, '1 minute');
    await svc.conferir(e.t, e.lojas[0], 'ifood', true);
    const original = (svc as any).contextoDaAcao.bind(svc);
    (svc as any).contextoDaAcao = async (...a: any[]) => {
      const ctx = await original(...a);
      await q(`update produto set codigo = '2095' where id = $1`, [molho]);
      return ctx;
    };
    try {
      const corrida = await svc.marcarPeloCodigo(e.t, e.lojas[0], { canal: 'ifood', chaves: ['pdv:2094'] }, gestor);
      expect(corrida).toMatchObject({ feitos: 0, recusas: [{ chave: 'pdv:2094', motivo: 'O código de "Molho" mudou no Regem depois da leitura — leia o iFood de novo.' }] });
    } finally {
      (svc as any).contextoDaAcao = original;
    }
    expect((await estado(molho)).no_ifood).toBe(false);

    // A 99: a sua marca e o seu preço; o iFood não muda.
    cardapio99.items.push({ app_item_id: '2091', item_name: 'Onion', price: 1990, status: 1, is_sold_separately: true });
    cardapio99.categories[0].app_item_ids.push('2091');
    const r99 = await svc.conferir(e.t, e.lojas[0], '99food', false);
    expect(situacoes(r99.itens)).toMatchObject({ Onion: 'semMarca' });
    await q(`delete from orzuni_envio where tenant_id = $1`, [e.t]);
    expect((await svc.marcarPeloCodigo(e.t, e.lojas[0], { canal: '99food', chaves: ['pdv:2091'] }, gestor)).feitos).toBe(1);
    expect(await estado(onion)).toEqual({ no_ifood: true, na_99: true, pi: '19.90', p99: '19.90', canais_pausados: [] });
    expect(await q(`select tipo from food99_envio where tenant_id = $1`, [e.t])).toEqual([]);
    expect(await q(`select tipo from orzuni_envio where tenant_id = $1`, [e.t])).toEqual([]);

    // Pedido inválido: sem linha, chave inválida.
    await expect(svc.marcarPeloCodigo(e.t, e.lojas[0], { canal: 'ifood', chaves: [] }, gestor)).rejects.toMatchObject({ status: 400 });
    await expect(svc.marcarPeloCodigo(e.t, e.lojas[0], { canal: 'ifood', chaves: ['x'] }, gestor)).rejects.toMatchObject({ status: 400 });
  });

  it('as fotos (F6): a de cada app pela última leitura, por produto; "Mandar esta foto à 99" põe a foto na fila da 99', async () => {
    const e = await empresa();
    cardapioIfood.itens[0].imagem = 'https://static.ifood-static.com.br/x-bacon.jpg';
    cardapio99.items[0].head_img = 'https://img.99app.com/x-bacon.png';
    // Sem leitura: nada (a tela não diz nada das fotos).
    expect(await svc.fotos(e.t, null)).toEqual({ canais: { ifood: null, '99food': null } });
    await svc.conferir(e.t, null, 'ifood', false);
    await svc.conferir(e.t, null, '99food', false);
    const f = await svc.fotos(e.t, null);
    expect(f.canais.ifood!.porProduto).toEqual({ [e.p.xbacon]: 'https://static.ifood-static.com.br/x-bacon.jpg', [e.p.xsalada]: null });
    expect(f.canais['99food']!.porProduto).toEqual({ [e.p.xbacon]: 'https://img.99app.com/x-bacon.png' });
    expect(f.canais.ifood!.lidoEm).toEqual(expect.any(String));
    // Sem a conferência ligada: vazio.
    await q(`update entitlement set ativo = false where tenant_id = $1 and modulo = $2`, [e.t, MODULO_CONFERIR_APPS]);
    expect(await svc.fotos(e.t, null)).toEqual({ canais: { ifood: null, '99food': null } });
    await q(`update entitlement set ativo = true where tenant_id = $1 and modulo = $2`, [e.t, MODULO_CONFERIR_APPS]);

    // Mandar a foto à 99: só com o endereço público da nuvem; sem foto, foto ainda local e fora da 99 = 409 com o porquê.
    await expect(svc.mandarFotoA99(e.t, null, { produtoId: e.p.xbacon }, gestor)).rejects.toMatchObject({ status: 409, response: { message: expect.stringMatching(/não tem foto no Regem/) } });
    await q(`update produto set imagem_ref = '/api/v1/publico/midia/t/x.jpg' where id = $1`, [e.p.xbacon]);
    await expect(svc.mandarFotoA99(e.t, null, { produtoId: e.p.xbacon }, gestor)).rejects.toMatchObject({ status: 409, response: { message: expect.stringMatching(/só no servidor da loja/) } });
    await expect(svc.mandarFotoA99(e.t, null, { produtoId: e.p.xsalada }, gestor)).rejects.toMatchObject({ status: 409, response: { message: expect.stringMatching(/não está na 99/) } });
    await q(`update produto set imagem_ref = 'https://projeto.supabase.co/storage/v1/object/public/midia/t/x.jpg' where id = $1`, [e.p.xbacon]);
    await q(`delete from food99_envio where tenant_id = $1`, [e.t]);
    const r = await svc.mandarFotoA99(e.t, null, { produtoId: e.p.xbacon }, gestor);
    expect(r.frase).toMatch(/A foto de "X-Bacon" vai à 99 agora/);
    expect(await q(`select tipo, dados from food99_envio where tenant_id = $1 and ref_id = $2`, [e.t, e.p.xbacon])).toEqual([{ tipo: 'cadastro_item', dados: { foto: true } }]);
    expect(auditados.find((a) => a.acao === 'mandou_foto_a_99')).toMatchObject({ detalhe: expect.objectContaining({ nome: 'X-Bacon' }) });
  });

  it('"Usar esta foto no Regem" (R3 G1): a foto do app da ÚLTIMA leitura vem para o armazenamento; o produto não muda aqui', async () => {
    const e = await empresa();
    cardapioIfood.itens[0].imagem = 'https://static.ifood-static.com.br/x-bacon.jpg';
    cardapio99.items[0].head_img = 'https://img.99app.com/x-bacon.png';
    const subidas: Buffer[] = [];
    const midia = { uploadBuffer: async (_t: string, b: Buffer) => (subidas.push(b), { url: 'https://projeto.supabase.co/storage/v1/object/public/midia/t/nova.jpg' }) };
    const comFoto = new ConferenciaService(db, auditoria, orzuni as any, food99, undefined, midia as any);
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60)]);
    const baixados: string[] = [];
    comFoto.baixarFotoDoApp = async (url: string) => {
      baixados.push(url);
      if (url.endsWith('.jpg')) return new Response(new Uint8Array(jpg), { status: 200 });
      return new Response('não é imagem nenhuma', { status: 200 });
    };
    // Sem leitura: não há foto do app para usar.
    await expect(comFoto.usarFotoDoApp(e.t, null, { canal: 'ifood', produtoId: e.p.xbacon }, gestor)).rejects.toMatchObject({
      status: 409,
      response: { message: expect.stringMatching(/última leitura não tem foto deste produto no iFood/) },
    });
    await comFoto.conferir(e.t, null, 'ifood', false);
    await comFoto.conferir(e.t, null, '99food', false);
    const imagemAntes = (await q(`select imagem_ref from produto where id = $1`, [e.p.xbacon]))[0].imagem_ref;
    auditados.length = 0;
    const r = await comFoto.usarFotoDoApp(e.t, null, { canal: 'ifood', produtoId: e.p.xbacon, url: 'http://169.254.169.254/' }, gestor);
    expect(r).toEqual({
      ok: true,
      url: 'https://projeto.supabase.co/storage/v1/object/public/midia/t/nova.jpg',
      frase: 'A foto no iFood está no campo da foto: salve o produto para ela ficar no Regem.',
    });
    // O endereço baixado é o da leitura (o `url` do pedido é ignorado); a foto subida é a do app; o produto não mudou.
    expect(baixados).toEqual(['https://static.ifood-static.com.br/x-bacon.jpg']);
    expect(subidas).toEqual([jpg]);
    expect((await q(`select imagem_ref from produto where id = $1`, [e.p.xbacon]))[0].imagem_ref).toBe(imagemAntes);
    expect(auditados.map((a) => [a.acao, a.detalhe.canal, a.detalhe.id])).toEqual([['usou_foto_do_app', 'ifood', e.p.xbacon]]);
    // A 99 manda um arquivo que não é imagem: 409 com o porquê, nada sobe.
    await expect(comFoto.usarFotoDoApp(e.t, null, { canal: '99food', produtoId: e.p.xbacon }, gestor)).rejects.toMatchObject({
      status: 409,
      response: { message: expect.stringMatching(/não é JPG, PNG, WEBP nem GIF/) },
    });
    expect(subidas).toHaveLength(1);
    // Produto sem foto no app (o X-Salada no iFood) e pedido sem app: recusas antes de baixar.
    await expect(comFoto.usarFotoDoApp(e.t, null, { canal: 'ifood', produtoId: e.p.xsalada }, gestor)).rejects.toMatchObject({ status: 409 });
    await expect(comFoto.usarFotoDoApp(e.t, null, { produtoId: e.p.xbacon }, gestor)).rejects.toMatchObject({ status: 400 });
    expect(baixados).toHaveLength(2);
  });

  it('R3 G3 — a foto do COMPLEMENTO: a dos apps pela leitura, "Usar esta no Regem" e "Mandar à 99" (a fila com o alvo da opção)', async () => {
    const e = await empresa();
    complementosIfood.grupos[0].opcoes[0].imagem = 'https://static.ifood-static.com.br/bacon.jpg';
    cardapio99.items[1].head_img = 'https://img.99app.com/bacon.png';
    const midia = { uploadBuffer: async () => ({ url: 'https://projeto.supabase.co/storage/v1/object/public/midia/t/bacon.jpg' }) };
    const comFoto = new ConferenciaService(db, auditoria, orzuni as any, food99, undefined, midia as any);
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60)]);
    const baixados: string[] = [];
    comFoto.baixarFotoDoApp = async (url: string) => (baixados.push(url), new Response(new Uint8Array(jpg), { status: 200 }));
    await comFoto.conferir(e.t, null, 'ifood', false);
    await comFoto.conferir(e.t, null, '99food', false);
    const f = await comFoto.fotos(e.t, null);
    expect(f.canais.ifood!.porOpcao).toEqual({ [e.bacon]: 'https://static.ifood-static.com.br/bacon.jpg' });
    expect(f.canais['99food']!.porOpcao).toEqual({ [e.bacon]: 'https://img.99app.com/bacon.png' });
    // "Usar esta no Regem" com a opção: o endereço da leitura da 99; a frase fala do complemento.
    auditados.length = 0;
    const u = await comFoto.usarFotoDoApp(e.t, null, { canal: '99food', opcaoId: e.bacon }, gestor);
    expect(u).toMatchObject({ ok: true, url: 'https://projeto.supabase.co/storage/v1/object/public/midia/t/bacon.jpg', frase: expect.stringMatching(/salve o complemento/) });
    expect(baixados).toEqual(['https://img.99app.com/bacon.png']);
    expect(auditados.map((a) => [a.acao, a.detalhe.alvo, a.detalhe.id])).toEqual([['usou_foto_do_app', 'opcao', e.bacon]]);
    // "Mandar à 99" com a opção: sem foto e foto local = 409; com o endereço público, a fila da 99 com o alvo da opção.
    await expect(comFoto.mandarFotoA99(e.t, null, { opcaoId: e.bacon }, gestor)).rejects.toMatchObject({ status: 409, response: { message: expect.stringMatching(/não tem foto no Regem/) } });
    await q(`update opcao set imagem_ref = '/api/v1/publico/midia/t/b.jpg' where id = $1`, [e.bacon]);
    await expect(comFoto.mandarFotoA99(e.t, null, { opcaoId: e.bacon }, gestor)).rejects.toMatchObject({ status: 409, response: { message: expect.stringMatching(/só no servidor da loja/) } });
    await q(`update opcao set imagem_ref = 'https://projeto.supabase.co/storage/v1/object/public/midia/t/bacon.jpg' where id = $1`, [e.bacon]);
    await q(`delete from food99_envio where tenant_id = $1`, [e.t]);
    const m = await comFoto.mandarFotoA99(e.t, null, { opcaoId: e.bacon }, gestor);
    expect(m.frase).toMatch(/A foto de "Bacon extra" vai à 99 agora/);
    expect(await q(`select tipo, alvo, situacao from food99_envio where tenant_id = $1 and ref_id = $2`, [e.t, e.bacon])).toEqual([
      { tipo: 'cadastro_item', alvo: 'opcao', situacao: 'pendente' },
    ]);
    expect(auditados.find((a) => a.acao === 'mandou_foto_a_99')).toMatchObject({ detalhe: expect.objectContaining({ alvo: 'opcao', nome: 'Bacon extra' }) });
  });

  it('vindo do servidor da loja (na nuvem): quem agiu tem de ser da gestão e ativo; o servidor de uma loja não confere outra', async () => {
    const e = await empresa({ lojas: 2 });
    const funcao = async (cat: string) => (await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [e.t, `F ${cat}`, cat]))[0].id;
    const gerente = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Gerente', $2) returning id`, [e.t, await funcao('gerente')]))[0].id;
    const caixa = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Caixa', $2) returning id`, [e.t, await funcao('execucao')]))[0].id;
    const r = await svc.conferirVindoDaLoja(e.t, e.lojas[0], { canal: 'ifood' });
    expect(r).toMatchObject({ tenantId: e.t, estado: 'ok', loja: { id: e.lojas[0] } });
    await expect(svc.conferirVindoDaLoja(e.t, e.lojas[0], { canal: 'ifood', unidade: e.lojas[1] })).rejects.toMatchObject({ status: 403 });
    await expect(svc.agirVindoDaLoja(e.t, e.lojas[0], 'ignorar', { canal: 'ifood', tipo: 'item', chave: 'pdv:3000', atorId: caixa })).rejects.toMatchObject({ status: 403 });
    await expect(svc.agirVindoDaLoja(e.t, e.lojas[0], 'ignorar', { canal: 'ifood', tipo: 'item', chave: 'pdv:3000' })).rejects.toMatchObject({ status: 403 });
    expect(await svc.agirVindoDaLoja(e.t, e.lojas[0], 'ignorar', { canal: 'ifood', tipo: 'item', chave: 'pdv:3000', atorId: gerente })).toEqual({ ok: true, ignorada: true });
    expect(auditados[0]).toMatchObject({ atorId: gerente, atorPerfil: 'gerente', unidadeId: e.lojas[0] });
    await expect(svc.agirVindoDaLoja(e.t, e.lojas[0], 'apagar-tudo', { atorId: gerente })).rejects.toMatchObject({ status: 404 });
  });

  it('no servidor da loja: pede à nuvem (GET e POST com quem agiu); sem conexão, "semConexao" ou 503; a recusa da nuvem volta como veio', async () => {
    const e = await empresa();
    const pedidos: { url: string; init: any }[] = [];
    let resposta: () => Promise<any> = async () => new Response(JSON.stringify({ tenantId: e.t, estado: 'ok', itens: [], opcoes: [] }), { status: 200 });
    const local = new ConferenciaService(db, auditoria, orzuni as any, food99);
    local.buscarNaNuvem = (async (url: any, init: any) => {
      pedidos.push({ url: String(url), init });
      return resposta();
    }) as any;
    const antes = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
    Object.assign(process.env, { EDGE_MODE: 'true', CLOUD_API: 'https://nuvem.teste/api/v1', SYNC_TOKEN: 'tk-servidor' });
    try {
      const r = await local.conferir(e.t, e.lojas[0], 'ifood', true);
      expect(r).toEqual({ estado: 'ok', itens: [], opcoes: [] });
      expect(pedidos[0].url).toBe(`https://nuvem.teste/api/v1/catalogo/conferencia/loja?canal=ifood&unidade=${e.lojas[0]}&ler=1`);
      expect(pedidos[0].init.headers['x-sync-token']).toBe('tk-servidor');
      expect(leiturasIfood).toBe(0); // a loja nunca lê o app

      resposta = async () => new Response(JSON.stringify({ tenantId: e.t, ok: true, ignorada: true }), { status: 200 });
      expect(await local.ignorar(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:3000' }, { id: 'c0000000-0000-4000-8000-000000000001', perfil: 'gerente' })).toEqual({
        ok: true,
        ignorada: true,
      });
      expect(pedidos[1].url).toBe('https://nuvem.teste/api/v1/catalogo/conferencia/loja/ignorar');
      expect(JSON.parse(pedidos[1].init.body)).toEqual({ canal: 'ifood', tipo: 'item', chave: 'pdv:3000', unidade: null, atorId: 'c0000000-0000-4000-8000-000000000001' });
      expect(await q(`select 1 from conferencia_app_ignorado where tenant_id = $1`, [e.t])).toHaveLength(0); // nada gravado na loja

      resposta = async () => new Response(JSON.stringify({ statusCode: 409, message: 'Leia o iFood antes ("Ler agora").' }), { status: 409 });
      await expect(local.mandarPrecoAoApp(e.t, null, { canal: 'ifood', tipo: 'item', chave: 'pdv:2052' }, gestor)).rejects.toMatchObject({
        status: 409,
        response: { message: 'Leia o iFood antes ("Ler agora").' },
      });

      resposta = async () => {
        throw new TypeError('fetch failed');
      };
      expect(await local.conferir(e.t, null, 'ifood', false)).toMatchObject({ estado: 'semConexao', motivo: expect.stringMatching(/Sem conexão com a nuvem/) });
      await expect(local.usarPrecoDoApp(e.t, null, { canal: 'ifood', tipo: 'item', chaves: ['pdv:2052'] }, gestor)).rejects.toMatchObject({ status: 503 });
      // A nuvem que responde por outra empresa não vale.
      resposta = async () => new Response(JSON.stringify({ tenantId: '00000000-0000-4000-8000-000000000000', estado: 'ok', itens: [], opcoes: [] }), { status: 200 });
      expect((await local.conferir(e.t, null, 'ifood', false)).estado).toBe('semConexao');
    } finally {
      for (const [k, v] of Object.entries(antes)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('o console da distribuição: o painel e a liberação (auditada só quando muda)', async () => {
    const e = await empresa({ conferir: false });
    const c = new ConferirAppsService(db, auditoria);
    await svc.conferir(e.t, null, 'ifood', false).catch(() => {});
    expect(await c.painel(e.t)).toMatchObject({ liberado: false, ifood: { liberado: true, lojasLigadas: 1 }, n99: { liberado: true, conectada: true }, leituras: [] });
    expect(await c.liberacao({ tenantId: e.t, ligar: true }, { nome: 'Diretoria' })).toEqual({ tenantId: e.t, liberado: true });
    await c.liberacao({ tenantId: e.t, ligar: true }, { nome: 'Diretoria' });
    expect(auditados.map((a) => a.acao)).toEqual(['ligou_conferir_apps']);
    await svc.conferir(e.t, null, 'ifood', false);
    expect((await c.painel(e.t)).leituras).toEqual([expect.objectContaining({ loja: 'Loja 1', canal: 'ifood', itens: 3, opcoes: 1, erro: null })]);
    await expect(c.liberacao({ tenantId: e.t, ligar: 'sim' as any }, {})).rejects.toMatchObject({ status: 400 });
  });
});
