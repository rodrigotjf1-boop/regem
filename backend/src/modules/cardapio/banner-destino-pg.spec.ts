import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO, somarDias } from '../../common/data';
import { CashbackService } from '../cashback/cashback.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DESTINO E O PERÍODO DO BANNER (fase B3 do `docs/plano-clube-e-banner.md`; mig 482) — contra Postgres (TEST_PG_URL),
// pelas portas de verdade: `setBanners` (a tela de Banners) e `menu` (o cardápio público).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('banner-destino-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('o destino e o período do banner (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const eventos = { emit: () => true } as any;
  const auditoria = { registrar: async () => undefined } as any;
  const cardapio = new CardapioService(db, {} as any, {} as any, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any, auditoria);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const IMG = 'https://exemplo.com/banner.jpg';
  /** Os ids da lista gravada agora, na ordem — o que a tela leu (PROMO-R1-20/21). */
  const lidosDe = async (t: string) => (await q(`select id from banner where tenant_id = $1 order by ordem`, [t])).map((r: any) => r.id as string);
  /** O salvar da tela que acabou de ler a lista (o caminho comum). */
  const salvar = async (t: string, u: string | null, lista: any[]) => cardapio.setBanners(t, u, lista, await lidosDe(t));

  beforeAll(async () => {
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['banner', 'cardapio_config', 'unidade']) await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query(`delete from vaga_pagina where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function loja() {
    const t = (await q(`insert into empresa (nome) values ('teste banner destino') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const token = `tk-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo) values ($1,$2,$3,true,'retirada')`, [t, u, token]);
    return { t, u, token };
  }

  it('toda recusa antes de apagar: o destino e o período errados não mexem nos banners de hoje', async () => {
    const l = await loja();
    await salvar(l.t, l.u,[{ imagemRef: IMG, link: 'clube:premios' }]);
    await expect(
      salvar(l.t, l.u,[
        { imagemRef: IMG, link: 'vagas' },
        { imagemRef: IMG, link: 'http://sem-https.com' },
      ]),
    ).rejects.toThrow('Banner 2: o link externo precisa começar com https://.');
    await expect(salvar(l.t, l.u,[{ imagemRef: IMG, apareceDe: '2026-12-10', apareceAte: '2026-12-01' }])).rejects.toThrow(
      'Banner 1: "até" vem antes de "aparece de".',
    );
    const ficou = await q(`select link from banner where tenant_id = $1`, [l.t]);
    expect(ficou).toEqual([{ link: 'clube:premios' }]);
  });

  it('o cardápio público só mostra o banner no período; "vagas" vira o endereço da página de vagas da loja', async () => {
    const l = await loja();
    const hoje = hojeISO();
    const lista = await salvar(l.t, l.u,[
      { imagemRef: IMG, titulo: 'Clube', link: 'clube:premios', apareceDe: somarDias(hoje, -1), apareceAte: somarDias(hoje, 5) },
      { imagemRef: IMG, titulo: 'Vagas', link: 'vagas' },
      { imagemRef: IMG, titulo: 'Futuro', link: 'https://exemplo.com/promo', apareceDe: somarDias(hoje, 2) },
    ]);
    expect(lista.map((b: any) => [b.link, b.apareceDe, b.apareceAte])).toEqual([
      ['clube:premios', somarDias(hoje, -1), somarDias(hoje, 5)],
      ['vagas', null, null],
      ['https://exemplo.com/promo', somarDias(hoje, 2), null],
    ]);
    // A página de vagas é só da nuvem (mig 389): com ela ligada, o link leva o código; sem a tabela, o banner fica sem ação.
    const [{ existe }] = await q(`select to_regclass('vaga_pagina') is not null as existe`);
    const codigo = `vagas${randomUUID().slice(0, 8)}`;
    if (existe) await q(`insert into vaga_pagina (tenant_id, unidade_id, codigo, ligada) values ($1,$2,$3,true)`, [l.t, l.u, codigo]);
    const m: any = await cardapio.menu(l.token);
    expect(m.banners).toEqual([
      { imagemRef: IMG, titulo: 'Clube', link: 'clube:premios' },
      { imagemRef: IMG, titulo: 'Vagas', link: existe ? `vagas:${codigo}` : null },
    ]);
    // a página desligada: o banner de vagas fica sem ação
    if (existe) {
      await q(`update vaga_pagina set ligada = false where tenant_id = $1`, [l.t]);
      const m2: any = await cardapio.menu(l.token);
      expect(m2.banners[1]).toEqual({ imagemRef: IMG, titulo: 'Vagas', link: null });
    }
  });

  it('B2 (mig 485): o texto por cima e a descrição gravam, voltam na lista e chegam ao cardápio; vazio não vai', async () => {
    const l = await loja();
    const lista = await salvar(l.t, l.u,[
      { imagemRef: IMG, textoTitulo: '  Sextou   com bacon ', textoChamada: 'Duplo bacon', descricao: 'Hambúrguer duplo', feitoComIa: true },
      { imagemRef: IMG, titulo: 'Sem texto', textoTitulo: '   ' },
    ]);
    expect(lista.map((b: any) => [b.textoTitulo, b.textoChamada, b.descricao, b.feitoComIa])).toEqual([
      ['Sextou com bacon', 'Duplo bacon', 'Hambúrguer duplo', true],
      [null, null, null, false],
    ]);
    const m: any = await cardapio.menu(l.token);
    expect(m.banners).toEqual([
      { imagemRef: IMG, titulo: null, link: null, textoTitulo: 'Sextou com bacon', textoChamada: 'Duplo bacon', descricao: 'Hambúrguer duplo' },
      { imagemRef: IMG, titulo: 'Sem texto', link: null },
    ]);
  });

  it('mig 487: o GIF grava, volta na lista e chega ao cardápio ao lado da imagem parada; sem GIF, o campo não vai', async () => {
    const l = await loja();
    const GIF_DO_BANNER = 'https://midia.exemplo.test/storage/v1/object/public/midia/t/b.gif';
    const lista = await salvar(l.t, l.u,[
      { imagemRef: IMG, imagemAnimadaRef: ` ${GIF_DO_BANNER} ` },
      { imagemRef: IMG, imagemAnimadaRef: '' },
    ]);
    expect(lista.map((b: any) => b.imagemAnimadaRef)).toEqual([GIF_DO_BANNER, null]);
    const m: any = await cardapio.menu(l.token);
    expect(m.banners[0]).toEqual({ imagemRef: IMG, titulo: null, link: null, imagemAnimadaRef: GIF_DO_BANNER });
    expect(m.banners[1]).toEqual({ imagemRef: IMG, titulo: null, link: null });
  });

  it('mig 487: o que não é um GIF por https é recusado antes de apagar os banners de hoje', async () => {
    const l = await loja();
    await salvar(l.t, l.u,[{ imagemRef: IMG, textoTitulo: 'Fica' }]);
    for (const torto of ['http://midia.exemplo.test/b.gif', 'https://midia.exemplo.test/b.png', 'javascript:alert(1)//.gif', `https://m.test/${'x'.repeat(500)}.gif`]) {
      await expect(salvar(l.t, l.u,[{ imagemRef: IMG, imagemAnimadaRef: torto }])).rejects.toThrow('Banner 1: a animação precisa ser um GIF');
    }
    expect(await q(`select texto_titulo from banner where tenant_id = $1`, [l.t])).toEqual([{ texto_titulo: 'Fica' }]);
  });

  it('B2: o texto longo demais é recusado antes de apagar os banners de hoje', async () => {
    const l = await loja();
    await salvar(l.t, l.u,[{ imagemRef: IMG, textoTitulo: 'Fica' }]);
    await expect(salvar(l.t, l.u,[{ imagemRef: IMG, textoTitulo: 'x'.repeat(61) }])).rejects.toThrow('Banner 1: o título passa de 60 letras.');
    await expect(salvar(l.t, l.u,[{ imagemRef: IMG, descricao: 'x'.repeat(201) }])).rejects.toThrow('Banner 1: o texto para leitor de tela passa de 200 letras.');
    expect(await q(`select texto_titulo from banner where tenant_id = $1`, [l.t])).toEqual([{ texto_titulo: 'Fica' }]);
  });

  it('o período que já passou some do cardápio; o banner desligado também', async () => {
    const l = await loja();
    const hoje = hojeISO();
    await salvar(l.t, l.u,[
      { imagemRef: IMG, titulo: 'Passou', apareceAte: somarDias(hoje, -1) },
      { imagemRef: IMG, titulo: 'Desligado', ativo: false },
      { imagemRef: IMG, titulo: 'Hoje', apareceDe: hoje, apareceAte: hoje },
    ]);
    const m: any = await cardapio.menu(l.token);
    expect(m.banners.map((b: any) => b.titulo)).toEqual(['Hoje']);
  });

  it('aceita até 6 banners, na ordem, e o cardápio mostra os 6; o 7º não entra', async () => {
    const l = await loja();
    const varios = (n: number) => Array.from({ length: n }, (_, i) => ({ imagemRef: IMG, titulo: `B${i + 1}` }));
    const seis = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6'];
    const lista = await salvar(l.t, l.u,varios(6));
    expect(lista.map((b: any) => [b.titulo, b.ordem])).toEqual(seis.map((t, i) => [t, i]));
    const m: any = await cardapio.menu(l.token);
    expect(m.banners.map((b: any) => b.titulo)).toEqual(seis);
    const comSete = await salvar(l.t, l.u,varios(7));
    expect(comSete.map((b: any) => b.titulo)).toEqual(seis);
    expect(await q(`select count(*)::int as n from banner where tenant_id = $1`, [l.t])).toEqual([{ n: 6 }]);
  });

  // ───── auditoria de Promoções R1 (04/12/2026): o salvar troca a lista inteira, então confere a lista que a tela LEU ─────
  const titulos = async (t: string) => (await q(`select titulo from banner where tenant_id = $1 order by ordem`, [t])).map((r: any) => r.titulo);

  it('PROMO-R1-21: duas pessoas editam a partir da mesma leitura — a segunda recebe 409 e a alteração da primeira fica', async () => {
    const l = await loja();
    await salvar(l.t, l.u, [
      { imagemRef: IMG, titulo: 'A' },
      { imagemRef: IMG, titulo: 'B' },
    ]);
    // As duas sessões leem a mesma lista.
    const sessao1 = await cardapio.listarBanners(l.t);
    const sessao2 = await cardapio.listarBanners(l.t);
    // A primeira muda o banner A e salva.
    await cardapio.setBanners(l.t, l.u, sessao1.map((b: any) => (b.titulo === 'A' ? { ...b, titulo: 'A editado' } : b)), sessao1.map((b: any) => b.id));
    // A segunda muda só o B, a partir do que estava na tela: antes, A voltava ao conteúdo de antes.
    await expect(
      cardapio.setBanners(l.t, l.u, sessao2.map((b: any) => (b.titulo === 'B' ? { ...b, titulo: 'B editado' } : b)), sessao2.map((b: any) => b.id)),
    ).rejects.toMatchObject({ status: 409, response: { code: 'BANNERS_MUDARAM' } });
    expect(await titulos(l.t)).toEqual(['A editado', 'B']);
    // Recarregada a lista, a segunda refaz a sua alteração e as duas ficam.
    const recarregada = await cardapio.listarBanners(l.t);
    await cardapio.setBanners(l.t, l.u, recarregada.map((b: any) => (b.titulo === 'B' ? { ...b, titulo: 'B editado' } : b)), recarregada.map((b: any) => b.id));
    expect(await titulos(l.t)).toEqual(['A editado', 'B editado']);
  });

  it('PROMO-R1-20: a tela que não conseguiu ler a lista (lista vazia) não apaga os banners de hoje', async () => {
    const l = await loja();
    await salvar(l.t, l.u, [
      { imagemRef: IMG, titulo: 'Um' },
      { imagemRef: IMG, titulo: 'Dois' },
    ]);
    // A leitura falhou: a tela ficou com a lista vazia e o salvar mandava essa lista como a nova.
    await expect(cardapio.setBanners(l.t, l.u, [], [])).rejects.toMatchObject({ status: 409 });
    expect(await titulos(l.t)).toEqual(['Um', 'Dois']);
  });

  it('sem a lista lida (a tela antiga) ou com ela fora do formato: 400 antes de mexer em qualquer coisa', async () => {
    const l = await loja();
    await salvar(l.t, l.u, [{ imagemRef: IMG, titulo: 'Fica' }]);
    for (const torto of [undefined, null, 'abc', [123], ['nao-e-uuid'], Array.from({ length: 51 }, () => randomUUID())])
      await expect(cardapio.setBanners(l.t, l.u, [{ imagemRef: IMG, titulo: 'Novo' }], torto)).rejects.toMatchObject({ status: 400 });
    expect(await titulos(l.t)).toEqual(['Fica']);
  });

  // ───── auditoria de Promoções R1b (06/12/2026), frente C ─────
  // PROMO-R1-49: a loja A sem página, B e C com a página ligada — o banner de vagas do cardápio de A abria a página de B (a
  // primeira pelo código). A da própria loja vem primeiro; a de outra loja só quando é a ÚNICA ligada da empresa.
  it('PROMO-R1-49: o banner de vagas abre a página da loja do cardápio; de outra loja só se for a única ligada da empresa', async () => {
    // A página de vagas é só da nuvem (mig 389): o banco do CI (de loja) não a tem — esta spec a monta, como as das vagas
    // (a trava da empresa primeiro, ERR-377).
    const mig = readFileSync(join(__dirname, '../../../../database/migrations', '389_vagas_e_candidatos.sql'), 'utf8');
    await repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        if (!(await migrationJaCriada(c, '389_vagas_e_candidatos.sql'))) await c.query(comTravaDaEmpresa(mig));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
    const a = await loja();
    const novaLoja = async (nome: string) => (await q(`insert into unidade (tenant_id, nome) values ($1,$2) returning id`, [a.t, nome]))[0].id as string;
    const b = await novaLoja('Loja B');
    const c = await novaLoja('Loja C');
    const sufixo = randomUUID().slice(0, 8);
    // Os códigos em ordem: o de B vem antes do de C (era o que o banner de A abria).
    const codB = `b-vagas-${sufixo}`;
    const codC = `c-vagas-${sufixo}`;
    const codA = `z-vagas-${sufixo}`; // depois de B e C no alfabeto: a loja decide, não a ordem
    await q(`insert into vaga_pagina (tenant_id, unidade_id, codigo, ligada) values ($1,$2,$3,true), ($1,$4,$5,true)`, [a.t, b, codB, c, codC]);
    await salvar(a.t, a.u, [{ imagemRef: IMG, titulo: 'Vagas', link: 'vagas' }]);
    // O cardápio de B (o controle do auditor) e o da empresa inteira (sem loja).
    const tokenB = `tk-${randomUUID()}`;
    const tokenEmpresa = `tk-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo) values ($1,$2,$3,true,'retirada'), ($1,null,$4,true,'retirada')`, [a.t, b, tokenB, tokenEmpresa]);
    const linkDe = async (token: string) => ((await cardapio.menu(token)) as any).banners[0].link;

    // A sem página, duas alternativas (B e C): nenhuma — antes, `vagas:<B>`.
    expect(await linkDe(a.token)).toBeNull();
    expect(await linkDe(tokenEmpresa)).toBeNull();
    // A própria B: a dela (com a C também ligada).
    expect(await linkDe(tokenB)).toBe(`vagas:${codB}`);

    // Desligada a C, a B é a única ligada da empresa: o banner de A e o da empresa inteira abrem a dela.
    await q(`update vaga_pagina set ligada = false where codigo = $1`, [codC]);
    expect(await linkDe(a.token)).toBe(`vagas:${codB}`);
    expect(await linkDe(tokenEmpresa)).toBe(`vagas:${codB}`);

    // A ganha a própria página (e a C volta): o banner de A abre a de A, mesmo com B e C ligadas e com os códigos delas antes
    // do de A no alfabeto (a ordem não decide — a loja decide).
    await q(`update vaga_pagina set ligada = true where codigo = $1`, [codC]);
    await q(`insert into vaga_pagina (tenant_id, unidade_id, codigo, ligada) values ($1,$2,$3,true)`, [a.t, a.u, codA]);
    expect(await linkDe(a.token)).toBe(`vagas:${codA}`);
    expect(await linkDe(tokenB)).toBe(`vagas:${codB}`);
    // A página de A desligada: volta a não abrir nada (B e C são duas alternativas).
    await q(`update vaga_pagina set ligada = false where codigo = $1`, [codA]);
    expect(await linkDe(a.token)).toBeNull();
  });

  it('dois salvar ao mesmo tempo, da mesma leitura: um grava, o outro recebe 409 (a trava por empresa e a releitura depois dela)', async () => {
    const l = await loja();
    await salvar(l.t, l.u, [{ imagemRef: IMG, titulo: 'Base' }]);
    const lidos = await lidosDe(l.t);
    // Uma conexão segura a trava dos banners desta empresa: os dois salvar ficam esperando atrás dela.
    const aux = await pool.connect();
    try {
      await aux.query('begin');
      await aux.query(`select pg_advisory_xact_lock(hashtext($1), 0)`, [`banners:${l.t}`]);
      const [{ pid }] = (await aux.query('select pg_backend_pid() as pid')).rows;
      const um = cardapio.setBanners(l.t, l.u, [{ imagemRef: IMG, titulo: 'Um' }], lidos).then(() => 'ok', (e: any) => e?.status);
      const outro = cardapio.setBanners(l.t, l.u, [{ imagemRef: IMG, titulo: 'Outro' }], lidos).then(() => 'ok', (e: any) => e?.status);
      for (let i = 0; i < 200; i++) {
        const [{ n }] = (await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid])) as any[];
        if (n >= 2) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      expect((await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]))[0].n).toBe(2);
      await aux.query('commit');
      const resultados = (await Promise.all([um, outro])).sort();
      expect(resultados).toEqual([409, 'ok']);
    } finally {
      aux.release();
    }
    const ficou = await titulos(l.t);
    expect(ficou.length).toBe(1);
    expect(['Um', 'Outro']).toContain(ficou[0]);
  });
});
