jest.mock('../../common/mailer', () => ({
  ...jest.requireActual('../../common/mailer'),
  enviarEmail: jest.fn(async () => true),
}));

import 'reflect-metadata';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Global, INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { DRIZZLE } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { apagarEsquemaDeTeste, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { CfThrottlerGuard } from '../../common/cf-throttler.guard';
import { CloudOnlyGuard } from '../../common/cloud-only.guard';
import { enviarEmail } from '../../common/mailer';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { AutorizacaoLojaModule } from './autorizacao-loja.module';
import { AUTORIZACAO_LOJA } from './escopos';
import { IntegracaoTokenService } from './integracao-token.service';
import { ROTAS_FORA_DO_PREFIXO } from './ligacao.regras';
import { MarketingResumoIntegracaoService } from './marketing-resumo-integracao.service';
import { avisoDoMarketing, resumoCompleto } from './marketing-resumo.teste-spec';
import { BASE_TIPO_PROBLEMA } from './problema';
import { type EscopoDoMister, MisterFerramentasService } from '../mister/mister-ferramentas.service';
import { NAO_MEDIDO, situacaoDaLoja } from '../mister/mister-marketing';
import { AVISOS_DO_LIAME_POR_LOJA, lerAjustesDoMarketing, lerMarketingDasLojas, lerMarketingParaAvisos } from '../mister/mister-marketing.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RESUMO DO MARKETING PELA PORTA (PC11a do `docs/plano-mister-marketing.md`, mig 541) — contra o Postgres real e por HTTP de
// verdade: o Nest com o corpo cru (`rawBody`), o `ValidationPipe` global da API (V100) e os guards globais de produção; a
// ligação nasce pelo CLIQUE de ponta a ponta (o pedido do Liame, a tela, a senha do presidente e a troca), com um DMS ID de
// mentira que assina de verdade (ES384), como o `autorizacao-clique.http.spec`.
//
// As tabelas da porta e a `marketing_resumo` são só da NUVEM e o banco do CI é o de uma loja: vêm das migrations de verdade
// num schema só deste teste, sem as chaves estrangeiras para `empresa`/`unidade` compartilhadas (LIC-088). A 541 é aplicada
// duas vezes, com a conferência dela (idempotente).
//
// O que se prova: a permissão nasce desligada e sem ela a rota recusa com o código próprio; o "pede mais" da ligação que já
// existe (o caso do piloto); a gravação, a repetição igual, o mais novo vence, a corrida; o tamanho; o formato (o campo
// proibido e o link de fora, pelo pipe global); a régua de acesso (V75); o aviso; a rotina da guarda (D-PC-49). E a PC11b: o Mister
// lê o resumo guardado pela régua de agora (V130) — os quatro estados por loja, o gerente só com o ajuste e sem C e D, a mig 558.
// E a PC11c: o "Parar de receber o resumo" por HTTP (tira só a permissão do marketing, a porta passa a recusar, auditado), a leitura
// dos avisos do Mister pela régua de agora (`lerMarketingParaAvisos`) e o cartão do Resumo do gerente sem C e D.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('integracao-marketing-resumo.http.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

const MIGS = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');
const mig = (n: string) => readFileSync(join(MIGS, n), 'utf8');
const semFkCompartilhada = (s: string) => s.replace(/\s+references\s+(empresa|unidade)\s*\(\s*id\s*\)(\s+on\s+delete\s+cascade)?/gi, '');

// Identificadores visivelmente fictícios: o repositório é público.
const APP_LIAME = 'aplicativo-liame-de-teste';
const KID = 'chave-de-teste-marketing';
const VOLTA = 'https://liame.teste/v1/oauth/callback';
const SENHA = 'senha-certa-do-teste';
const LEITURAS = 'pedidos.ler cupons.ler';
const COM_O_RESUMO = `${LEITURAS} marketing.resumo.enviar`;
const RESUMO = '/integracao/marketing/resumo';

type DmsIdFalso = { servidor: Server; emissor: string; emitir(o?: { permissoes?: string }): string };

/** O DMS ID de mentira: a chave ES384, as chaves públicas por HTTP e a emissão do token. */
async function subirDmsIdFalso(recurso: () => string): Promise<DmsIdFalso> {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-384' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'ES384' };
  const servidor = createServer((req, res) => {
    if (req.url !== '/oidc/jwks') {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  const emissor = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/oidc`;
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  return {
    servidor,
    emissor,
    emitir(o = {}) {
      const agora = Math.floor(Date.now() / 1000);
      const cabeca = b64({ alg: 'ES384', typ: 'at+jwt', kid: KID });
      const corpo = b64({
        iss: emissor,
        aud: recurso(),
        sub: APP_LIAME,
        client_id: APP_LIAME,
        scope: o.permissoes ?? COM_O_RESUMO,
        iat: agora,
        exp: agora + 3600,
        jti: randomUUID(),
      });
      const assinatura = sign('sha384', Buffer.from(`${cabeca}.${corpo}`), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
      return `${cabeca}.${corpo}.${assinatura}`;
    },
  };
}

/** O instante de agora menos `segundos`, em ISO (o teste é relativo ao relógio: a rota recusa o futuro e o de 13 meses). */
const haSegundos = (segundos: number) => new Date(Date.now() - segundos * 1000).toISOString();

descrever('o resumo do marketing pela porta (PC11a)', () => {
  const SCHEMA = `teste_marketing_resumo_${process.pid}_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public`, max: 8 });
  const db = drizzle(pool) as any;
  const registros: any[] = [];
  const auditoria = { registrar: async (e: any) => void registros.push(e) } as unknown as AuditoriaService;
  const tokensSvc = new IntegracaoTokenService(db, auditoria);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const dist = { sub: randomUUID(), nome: 'Diretoria Teste', perfil: 'diretoria' };
  const email = enviarEmail as unknown as jest.Mock;
  const ENV = [
    'EDGE_MODE', 'TRUST_CLOUDFLARE', 'APP_URL', 'ACEITAR_INTEGRACOES', 'INTEGRACAO_LIAME_LINKS',
    'DMS_ID_LIGADO', 'DMS_ID_EMISSOR', 'DMS_ID_RECURSO', 'DMS_ID_APLICATIVOS',
    'AUTORIZACAO_POR_CLIQUE', 'AUTORIZACAO_DMS_RAZAO_SOCIAL', 'AUTORIZACAO_DMS_CNPJ', AUTORIZACAO_LOJA.liame.envRedirect,
  ];
  const original: Record<string, string | undefined> = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  let app: INestApplication;
  let origem = '';
  let jwt: JwtService;
  let dmsId: DmsIdFalso;
  let servico: MarketingResumoIntegracaoService;
  let ip = 0;

  @Global()
  @Module({
    imports: [JwtModule.register({ secret: 'segredo-so-deste-teste', signOptions: { expiresIn: '1h' } })],
    providers: [{ provide: DRIZZLE, useValue: db }, { provide: AuditoriaService, useValue: auditoria }, JwtAuthGuard, RolesGuard],
    exports: [DRIZZLE, AuditoriaService, JwtModule, JwtAuthGuard, RolesGuard],
  })
  class InfraTeste {}

  @Module({
    imports: [InfraTeste, ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }]), AutorizacaoLojaModule],
    providers: [
      { provide: APP_GUARD, useClass: CfThrottlerGuard },
      { provide: APP_GUARD, useClass: CloudOnlyGuard },
    ],
  })
  class AppTeste {}

  type Pessoa = { id: string; tenant: string; nome: string; cat: string };
  const sessao = (p: Pessoa) => jwt.sign({ sub: p.id, tenant: p.tenant, cat: p.cat, nome: p.nome });

  const chamar = (caminho: string, o: { quem?: Pessoa; token?: string; ligacao?: string; corpo?: any; form?: boolean; cru?: string } = {}) =>
    fetch(`${origem}/api/v1${caminho}`, {
      method: o.corpo === undefined && o.cru === undefined ? 'GET' : 'POST',
      headers: {
        'cf-connecting-ip': `10.9.${Math.floor(++ip / 250)}.${ip % 250}`,
        ...(o.corpo === undefined && o.cru === undefined ? {} : { 'content-type': o.form ? 'application/x-www-form-urlencoded' : 'application/json' }),
        ...(o.quem ? { authorization: `Bearer ${sessao(o.quem)}` } : o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(o.ligacao ? { 'DMS-Ligacao': o.ligacao } : {}),
      },
      body: o.cru !== undefined ? o.cru : o.corpo === undefined ? undefined : o.form ? new URLSearchParams(o.corpo).toString() : JSON.stringify(o.corpo),
    });

  /** O Liame manda o resumo pela ligação. Devolve o status, o corpo e o cabeçalho da repetição. */
  async function enviar(ligacao: string, corpo: any, o: { cru?: string; permissoes?: string } = {}) {
    const r = await chamar(RESUMO, { token: dmsId.emitir({ permissoes: o.permissoes }), ligacao, ...(o.cru !== undefined ? { cru: o.cru } : { corpo }) });
    const c: any = await r.json().catch(() => null);
    return { status: r.status, c, repetido: r.headers.get('idempotent-replayed') === 'true', tipo: r.headers.get('content-type'), desafio: r.headers.get('www-authenticate') };
  }

  async function empresa(nome: string, lojas: string[]) {
    const [e] = await q(`insert into empresa (nome) values ($1) returning id`, [`${nome} ${randomUUID().slice(0, 6)}`]);
    empresas.push(e.id);
    const ids: string[] = [];
    for (const [i, l] of lojas.entries()) {
      const [u] = await q(`insert into unidade (tenant_id, nome, tipo) values ($1, $2, $3) returning id`, [e.id, l, i === 0 ? 'matriz' : 'filial']);
      ids.push(u.id);
    }
    const [f] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidência', 'presidente') returning id`, [e.id]);
    const [c] = await q(
      `insert into colaborador (tenant_id, nome, funcao_id, senha_hash, email) values ($1, 'Presidente Teste', $2, $3, $4) returning id`,
      [e.id, f.id, bcrypt.hashSync(SENHA, 4), `presidente-${randomUUID().slice(0, 8)}@exemplo.test`],
    );
    return { tenant: e.id as string, lojas: ids, pres: { id: c.id as string, tenant: e.id as string, nome: 'Presidente Teste', cat: 'presidente' } as Pessoa };
  }
  type Emp = Awaited<ReturnType<typeof empresa>>;

  /** O clique de ponta a ponta: o pedido do Liame, a tela, a senha do presidente e a troca. Devolve a tela e a ligação. */
  async function clique(e: Emp, o: { escopo: string; opcionais: string[]; loja?: string }) {
    const verificador = randomBytes(48).toString('base64url');
    const corpoPedido = {
      response_type: 'code',
      redirect_uri: VOLTA,
      scope: o.escopo,
      state: randomBytes(24).toString('base64url'),
      code_challenge: createHash('sha256').update(verificador, 'ascii').digest('base64url'),
      code_challenge_method: 'S256',
      conta_nome: 'Conta do Liame',
      conta_email: 'conta@liame.exemplo',
    };
    const p = await chamar('/integracao/autorizacao/pedido', { token: dmsId.emitir(), corpo: corpoPedido, form: true });
    expect(p.status).toBe(201);
    const numero = ((await p.json()) as any).request_uri as string;
    const tela: any = await (await chamar(`/integracoes/autorizacao?${new URLSearchParams({ client_id: APP_LIAME, request_uri: numero })}`, { quem: e.pres })).json();
    const a = await chamar('/integracoes/autorizacao', {
      quem: e.pres,
      corpo: { clientId: APP_LIAME, requestUri: numero, senha: SENHA, lojas: [o.loja ?? e.lojas[0]], opcionais: o.opcionais, confirmoOutraEmpresa: true },
    });
    expect(a.status).toBe(200);
    const codigo = new URL(((await a.json()) as any).redirect).searchParams.get('code');
    const t = await chamar('/integracao/autorizacao/token', {
      token: dmsId.emitir(),
      corpo: { grant_type: 'authorization_code', code: codigo, code_verifier: verificador, redirect_uri: VOLTA },
    });
    const c: any = await t.json();
    expect(t.status).toBe(200);
    return { tela: tela.tela, ligacao: c.lojas[0].ligacao as string, permissoes: c.lojas[0].permissoes as string[], acessoId: '' };
  }

  /** O acesso ativo (o id da ligação) da loja com o Liame. */
  const acessoDa = async (e: Emp) =>
    (await q(`select id from integracao_token_loja where tenant_id = $1 and unidade_id = $2 and cliente = 'liame' and revogado_em is null`, [e.tenant, e.lojas[0]]))[0]?.id as string;
  const linhas = (e: Emp) =>
    q(`select tipo, referencia, gerado_em, situacao_aviso, ligacao_id, blocos, sem_permissao_desde from marketing_resumo where tenant_id = $1 order by tipo, referencia`, [e.tenant]);

  /** Um resumo da semana gerado há `segundos`. */
  const semana = (segundos = 60, mudar: (r: any) => void = () => undefined) => {
    const r = resumoCompleto();
    r.gerado_em = haSegundos(segundos);
    mudar(r);
    return r;
  };

  let A: Emp; // o Liame ligado SEM o resumo (o piloto, antes da PC11a) e depois com ele, pelo "pede mais"
  let B: Emp; // ligada já com o resumo (a ligação nova)
  let C: Emp; // outra empresa, para a rotina não tocar nela
  let ligacaoA = '';
  let ligacaoB = '';

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // a porta é da NUVEM
    delete process.env.INTEGRACAO_LIAME_LINKS; // os links pelo endereço de produção do Liame
    process.env.TRUST_CLOUDFLARE = 'true';
    process.env.APP_URL = 'https://app.regem.teste';
    process.env[AUTORIZACAO_LOJA.liame.envRedirect] = VOLTA;
    process.env.AUTORIZACAO_POR_CLIQUE = 'true';
    process.env.AUTORIZACAO_DMS_RAZAO_SOCIAL = 'DMS Exemplo Ltda';
    process.env.AUTORIZACAO_DMS_CNPJ = '33444555000100';
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(`create table ${SCHEMA}.audit_log (like public.audit_log including defaults)`);
    for (const m of ['295_integracao_token_loja.sql', '303_integracao_autorizacao.sql', '329_integracao_ligacao.sql', '336_integracao_autorizacao_clique.sql']) {
      await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig(m))));
    }
    // A 541 como vai para a nuvem — a conferência dela, linha a linha — e de novo: tem de ser idempotente.
    for (let vez = 0; vez < 2; vez++) {
      const r = (await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig('541_marketing_resumo.sql'))))) as unknown as any[];
      const conferencia = r[r.length - 1].rows;
      expect(conferencia).toHaveLength(7);
      if (conferencia.some((l: any) => l.ok !== true)) throw new Error(`conferência da 541: ${JSON.stringify(conferencia)}`);
    }
    const [fk] = await q(
      `select count(*)::int n from pg_constraint c join pg_namespace s on s.oid = c.connamespace
        where s.nspname = $1 and c.contype = 'f' and c.confrelid in ('public.empresa'::regclass, 'public.unidade'::regclass)`,
      [SCHEMA],
    );
    if (fk.n) throw new Error('as cópias das tabelas ainda apontam para empresa/unidade compartilhadas');

    A = await empresa('Brasa', ['Brasa Centro']);
    B = await empresa('Lanche', ['Lanche Único']);
    C = await empresa('Outra', ['Outra Loja']);

    dmsId = await subirDmsIdFalso(() => `${origem}/api/v1/integracao`);
    process.env.DMS_ID_LIGADO = 'true';
    process.env.DMS_ID_EMISSOR = dmsId.emissor;
    process.env.DMS_ID_APLICATIVOS = JSON.stringify({ liame: APP_LIAME });
    // Como o `main.ts`: o corpo cru, o limite do corpo e o pipe global (whitelist + transform).
    app = await NestFactory.create(AppTeste, { logger: false, rawBody: true });
    (app as any).useBodyParser('json', { limit: '10mb' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('api/v1', { exclude: ROTAS_FORA_DO_PREFIXO });
    await app.listen(0, '127.0.0.1');
    origem = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
    process.env.DMS_ID_RECURSO = `${origem}/api/v1/integracao`;
    jwt = app.get(JwtService);
    servico = app.get(MarketingResumoIntegracaoService);

    ligacaoA = (await clique(A, { escopo: LEITURAS, opcionais: [] })).ligacao;
    ligacaoB = (await clique(B, { escopo: COM_O_RESUMO, opcionais: ['marketing.resumo.enviar'] })).ligacao;
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((ok) => dmsId?.servidor.close(ok));
    for (const [k, v] of Object.entries(original)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    await pool.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    await pool.end();
  }, 120_000);

  // ───────────────────────────── a permissão ─────────────────────────────

  it('nasce desligada: a tela nova a traz no grupo "envia", desligada; autorizar sem ligá-la não a dá', async () => {
    const e = await empresa('Nova', ['Nova Loja']);
    const { tela, permissoes } = await clique(e, { escopo: COM_O_RESUMO, opcionais: [] });
    expect(tela.modo).toBe('nova');
    expect(tela.versao).toBe(3);
    expect(tela.envia.map((p: any) => [p.id, p.opcional, p.grava])).toEqual([
      ['marketing.resumo.enviar', true, 'O Liame só guarda este resumo para o Mister ler; não muda nada da loja.'],
    ]);
    expect(tela.opcionais.map((p: any) => p.id)).not.toContain('marketing.resumo.enviar');
    expect(tela.naoPode.map((n: any) => n.rotulo)).toContain('Falar pelo Mister');
    expect(permissoes).toEqual(['pedidos.ler', 'cupons.ler']);
    const [prova] = await q(`select texto_versao, opcionais_desligados, texto->'envia' as envia from integracao_autorizacao where tenant_id = $1`, [e.tenant]);
    expect(prova.texto_versao).toBe(3);
    expect(prova.opcionais_desligados).toEqual(['marketing.resumo.enviar']);
    expect(prova.envia.map((p: any) => [p.id, p.ligada])).toEqual([['marketing.resumo.enviar', false]]);
  });

  it('sem a permissão, a rota recusa com o código próprio (403 permissao-retirada) e nada é gravado', async () => {
    const r = await enviar(ligacaoA, semana());
    expect(r.status).toBe(403);
    expect(r.tipo).toMatch(/application\/problem\+json/);
    expect(r.c.type).toBe(`${BASE_TIPO_PROBLEMA}permissao-retirada`);
    expect(r.c.detail).toMatch(/não liberou ou tirou o envio do resumo do marketing/);
    expect(r.desafio).toMatch(/insufficient_scope/);
    expect(await linhas(A)).toEqual([]);
    // As outras leituras da mesma ligação seguem.
    expect((await chamar('/integracao/loja', { token: dmsId.emitir(), ligacao: ligacaoA })).status).toBe(200);
  });

  it('a ligação de antes (o piloto) segue lendo; o "pede mais" do resumo: só ele em "O que muda", o "Liberar o resumo" o libera e a troca soma', async () => {
    email.mockClear();
    // P49 (D-PC-40): sem chave — a página não manda nada para ela; o servidor libera pelo botão que a TELA dele nomeou.
    const { tela, ligacao, permissoes } = await clique(A, { escopo: COM_O_RESUMO, opcionais: [] });
    expect(tela.modo).toBe('mais');
    expect(tela.novas.map((p: any) => [p.id, p.grava !== null, p.noBotao])).toEqual([['marketing.resumo.enviar', true, true]]);
    expect(tela.botoes).toEqual({ autorizar: 'Liberar o resumo', cancelar: 'Agora não' });
    const [prova] = await q(
      `select escopos, opcionais_desligados, texto->'novas' as novas from integracao_autorizacao where tenant_id = $1 order by criado_em desc limit 1`,
      [A.tenant],
    );
    expect([prova.escopos, prova.opcionais_desligados]).toEqual([['pedidos.ler', 'cupons.ler', 'marketing.resumo.enviar'], []]);
    expect(prova.novas.map((p: any) => [p.id, p.ligada])).toEqual([['marketing.resumo.enviar', true]]);
    expect(permissoes).toEqual(['pedidos.ler', 'cupons.ler', 'marketing.resumo.enviar']);
    // A ligação antiga foi trocada pela nova (o que ela liberava continua, somado).
    expect((await chamar('/integracao/loja', { token: dmsId.emitir(), ligacao: ligacaoA })).status).toBe(401);
    ligacaoA = ligacao;
    expect((await chamar('/integracao/loja', { token: dmsId.emitir(), ligacao: ligacaoA })).status).toBe(200);
    // O e-mail aos presidentes diz o que o Liame passou a fazer (sai depois da troca, sem esperar por ela).
    const assunto = 'O Liame passou a mandar o resumo do marketing na Brasa Centro';
    const ate = Date.now() + 5_000;
    while (Date.now() < ate && !email.mock.calls.some((c: any[]) => c[1] === assunto)) await new Promise((r) => setTimeout(r, 50));
    expect(email.mock.calls.map((c: any[]) => c[1])).toContain(assunto);
  });

  it('o "pede mais" com outra opcional junto: o resumo vem pelo botão; a outra só com a chave ligada (#943)', async () => {
    const e = await empresa('Junto', ['Junto Loja']);
    await clique(e, { escopo: LEITURAS, opcionais: [] });
    const comAsDuas = `${LEITURAS} clientes.audiencias.ler marketing.resumo.enviar`;
    const sem = await clique(e, { escopo: comAsDuas, opcionais: [] });
    expect(sem.tela.novas.map((p: any) => [p.id, p.noBotao])).toEqual([['clientes.audiencias.ler', false], ['marketing.resumo.enviar', true]]);
    expect(sem.tela.botoes.autorizar).toBe('Liberar o resumo');
    expect(sem.permissoes).toEqual(['pedidos.ler', 'cupons.ler', 'marketing.resumo.enviar']);
    const com = await clique(e, { escopo: comAsDuas, opcionais: ['clientes.audiencias.ler'] });
    expect(com.permissoes).toEqual(['pedidos.ler', 'cupons.ler', 'clientes.audiencias.ler', 'marketing.resumo.enviar']);
  });

  // ───────────────────────────── a gravação ─────────────────────────────

  it('grava o resumo da loja da ligação, com a ligação, o período, a hora de geração e os blocos; recebido_em é a hora real', async () => {
    const corpo = semana(120);
    const r = await enviar(ligacaoB, corpo);
    expect(r.status).toBe(200);
    expect(r.repetido).toBe(false);
    expect(r.c).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      tipo: 'semana',
      referencia: '2026-11-23',
      gerado_em: new Date(corpo.gerado_em).toISOString().replace('Z', '000Z'),
      recebido_em: expect.stringMatching(/Z$/),
      situacao: 'gravado',
    });
    const [l] = await q(`select * from marketing_resumo where id = $1`, [r.c.id]);
    expect(l).toMatchObject({ tenant_id: B.tenant, unidade_id: B.lojas[0], cliente: 'liame', ligacao_id: await acessoDa(B), tipo: 'semana', formato: 1, situacao_aviso: null, sem_permissao_desde: null });
    expect(l.blocos).toEqual(corpo.blocos);
    expect(new Date(l.recebido_em).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(registros.some((x) => x.acao === 'integracao.marketing_resumo_gravado' && x.entidadeId === r.c.id && x.detalhe.novo === true)).toBe(true);
  });

  it('a repetição igual responde o que a primeira fez (Idempotent-Replayed) e não vira duas linhas', async () => {
    const corpo = semana(110, (x) => (x.referencia = x.periodo.de = '2026-11-16', (x.periodo.ate = '2026-11-22')));
    const um = await enviar(ligacaoB, corpo);
    const dois = await enviar(ligacaoB, corpo);
    // A mesma mensagem com as chaves em outra ordem também é a mesma.
    const tres = await enviar(ligacaoB, Object.fromEntries(Object.entries(corpo).reverse()));
    expect(um.status).toBe(200);
    expect([dois.status, dois.repetido, tres.status, tres.repetido]).toEqual([200, true, 200, true]);
    expect(dois.c).toEqual(um.c);
    expect(tres.c).toEqual(um.c);
    expect((await linhas(B)).filter((l: any) => l.referencia === '2026-11-16')).toHaveLength(1);
  });

  it('o mais novo pela hora de geração vence; o mais velho volta "ignorado"; a mesma hora com outro conteúdo é 409', async () => {
    const ref = (x: any) => ((x.referencia = x.periodo.de = '2026-11-09'), (x.periodo.ate = '2026-11-15'));
    const velho = semana(100, ref);
    const novo = semana(50, (x) => (ref(x), (x.blocos.vendas.pedidos = 99)));
    expect((await enviar(ligacaoB, velho)).c.situacao).toBe('gravado');
    const n = await enviar(ligacaoB, novo);
    expect([n.status, n.c.situacao]).toEqual([200, 'gravado']);
    const atrasado = await enviar(ligacaoB, velho);
    expect([atrasado.status, atrasado.repetido, atrasado.c.situacao, atrasado.c.gerado_em]).toEqual([200, false, 'ignorado', n.c.gerado_em]);
    const [l] = (await linhas(B)).filter((x: any) => x.referencia === '2026-11-09');
    expect(l.blocos.vendas.pedidos).toBe(99);
    // A mesma hora de geração com outro número: conflito, e a guardada não muda.
    const mesmaHora = JSON.parse(JSON.stringify(novo));
    mesmaHora.blocos.vendas.pedidos = 98;
    const c = await enviar(ligacaoB, mesmaHora);
    expect([c.status, c.c.type]).toEqual([409, `${BASE_TIPO_PROBLEMA}resumo-em-conflito`]);
    expect((await linhas(B)).find((x: any) => x.referencia === '2026-11-09').blocos.vendas.pedidos).toBe(99);
  });

  it('a corrida: dois envios da mesma referência ao mesmo tempo deixam UMA linha, a mais nova; o mesmo envio em dobro também', async () => {
    const ref = (x: any) => ((x.referencia = x.periodo.de = '2026-11-02'), (x.periodo.ate = '2026-11-08'));
    const a = semana(40, (x) => (ref(x), (x.blocos.vendas.pedidos = 1)));
    const b = semana(30, (x) => (ref(x), (x.blocos.vendas.pedidos = 2)));
    const rs = await Promise.all([enviar(ligacaoB, a), enviar(ligacaoB, b), enviar(ligacaoB, a), enviar(ligacaoB, b)]);
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    const doDia = (await linhas(B)).filter((x: any) => x.referencia === '2026-11-02');
    expect(doDia).toHaveLength(1);
    expect(doDia[0].blocos.vendas.pedidos).toBe(2);
  });

  // ───────────────────────────── o tamanho e o formato ─────────────────────────────

  it('acima de 64 KB: 413 corpo-grande antes de conferir o formato; nada gravado', async () => {
    const corpo = semana(20, (x) => (x.referencia = x.periodo.de = '2026-10-26', (x.periodo.ate = '2026-11-01')));
    const cru = JSON.stringify({ ...corpo, enchimento: 'a'.repeat(64 * 1024) });
    const r = await enviar(ligacaoB, null, { cru });
    expect([r.status, r.c.type]).toEqual([413, `${BASE_TIPO_PROBLEMA}corpo-grande`]);
    expect((await linhas(B)).filter((x: any) => x.referencia === '2026-10-26')).toEqual([]);
    // Abaixo do limite, o mesmo campo a mais cai no formato (422), não no tamanho.
    expect((await enviar(ligacaoB, { ...corpo, enchimento: 'a' })).status).toBe(422);
  });

  it('pelo pipe global da API: o campo proibido (cliente, comentário, Direct) e o link de fora do Liame são recusados com 422; nada gravado', async () => {
    const ref = (x: any) => ((x.referencia = x.periodo.de = '2026-10-19'), (x.periodo.ate = '2026-10-25'));
    const sobra = /should not exist/;
    const casos: [string, (x: any) => void, RegExp][] = [
      ['cliente', (x) => (x.cliente = { nome: 'Fulano', telefone: '+5521999998888' }), /property cliente should not exist/],
      ['comentário', (x) => (x.blocos.desempenho.comentarios_texto = ['adorei']), sobra],
      ['Direct', (x) => (x.blocos.avisos.itens[0].mensagem_direct = 'oi'), sobra],
      ['link do Instagram', (x) => (x.blocos.plano.link = 'https://www.instagram.com/p/abc'), /link só do endereço do Liame/],
      ['telefone no texto', (x) => (x.blocos.sugestoes.itens[0].texto = 'Ligue (21) 99999-8888'), /telefone/],
    ];
    for (const [nome, mudar, re] of casos) {
      const r = await enviar(ligacaoB, semana(15, (x) => (ref(x), mudar(x))));
      expect([nome, r.status, r.c.type]).toEqual([nome, 422, `${BASE_TIPO_PROBLEMA}formato-invalido`]);
      expect([nome, re.test(r.c.detail)]).toEqual([nome, true]);
    }
    expect((await linhas(B)).filter((x: any) => x.referencia === '2026-10-19')).toEqual([]);
  });

  it('a versão do formato que o Regem não conhece: 422 formato-nao-suportado', async () => {
    const r = await enviar(ligacaoB, semana(15, (x) => (x.formato = 2)));
    expect([r.status, r.c.type]).toEqual([422, `${BASE_TIPO_PROBLEMA}formato-nao-suportado`]);
  });

  // ───────────────────────────── o aviso ─────────────────────────────

  it('o aviso abre e fecha pela mesma referência, guardando a situação; o mais novo vence', async () => {
    const abre = avisoDoMarketing({ gerado_em: haSegundos(90) });
    expect((await enviar(ligacaoB, abre)).c.situacao).toBe('gravado');
    const fecha = avisoDoMarketing({ gerado_em: haSegundos(10) });
    fecha.aviso = { ...fecha.aviso, situacao: 'fechado', ate: haSegundos(10) };
    expect((await enviar(ligacaoB, fecha)).c.situacao).toBe('gravado');
    const [l] = (await linhas(B)).filter((x: any) => x.tipo === 'aviso');
    expect(l).toMatchObject({ referencia: 'conta-desconectada:instagram:2026-11-30', situacao_aviso: 'fechado' });
    expect(l.blocos.aviso).toMatchObject({ tipo: 'conta_desconectada', situacao: 'fechado' });
  });

  it('AG3 (D-AG-19): o plano acabando aceita o dia de decidir e o guarda; dia que não existe, 422; sem o campo, como antes', async () => {
    const plano = (decidir_ate: unknown, referencia: string) => {
      const x = avisoDoMarketing({ referencia, gerado_em: haSegundos(60) });
      x.aviso = { tipo: 'plano_acabando', situacao: 'aberto', desde: haSegundos(60), prazo: '2026-12-28T03:00:00Z', decidir_ate };
      if (decidir_ate === undefined) delete x.aviso.decidir_ate;
      return x;
    };
    expect((await enviar(ligacaoB, plano('2026-12-22', 'plano-acabando:p1'))).c.situacao).toBe('gravado');
    expect((await enviar(ligacaoB, plano(undefined, 'plano-acabando:p2'))).c.situacao).toBe('gravado');
    const guardado = (await linhas(B)).find((x: any) => x.referencia === 'plano-acabando:p1');
    expect(guardado.blocos.aviso).toMatchObject({ tipo: 'plano_acabando', decidir_ate: '2026-12-22' });
    for (const torto of ['2026-02-30', '22/12/2026', '2026-12-22T03:00:00Z', 20261222]) {
      const r = await enviar(ligacaoB, plano(torto, 'plano-acabando:p3'));
      expect([torto, r.status, r.c.type]).toEqual([torto, 422, `${BASE_TIPO_PROBLEMA}formato-invalido`]);
    }
    expect((await linhas(B)).filter((x: any) => x.referencia === 'plano-acabando:p3')).toEqual([]);
  });

  // ───────────────────────────── a régua de acesso (V75) ─────────────────────────────

  it('a régua das outras portas: loja apagada, empresa apagada, ligação revogada e acesso noutra empresa → 401; permissão tirada → 403', async () => {
    const e = await empresa('Régua', ['Régua Loja']);
    const { ligacao } = await clique(e, { escopo: COM_O_RESUMO, opcionais: ['marketing.resumo.enviar'] });
    const acesso = await acessoDa(e);
    const ref = (d: string, a: string) => (x: any) => ((x.referencia = x.periodo.de = d), (x.periodo.ate = a));
    expect((await enviar(ligacao, semana(30, ref('2026-10-12', '2026-10-18')))).status).toBe(200);
    const tenta = async () => (await enviar(ligacao, semana(5, ref('2026-10-05', '2026-10-11')))).status;

    await q(`update unidade set deleted_at = now() where id = $1`, [e.lojas[0]]);
    expect(await tenta()).toBe(401);
    await q(`update unidade set deleted_at = null where id = $1`, [e.lojas[0]]);

    await q(`update empresa set deleted_at = now() where id = $1`, [e.tenant]);
    expect(await tenta()).toBe(401);
    await q(`update empresa set deleted_at = null where id = $1`, [e.tenant]);

    // O acesso apontando para a loja de OUTRA empresa: a loja não é da empresa do acesso.
    await q(`update integracao_token_loja set unidade_id = $2 where id = $1`, [acesso, C.lojas[0]]);
    expect(await tenta()).toBe(401);
    await q(`update integracao_token_loja set unidade_id = $2 where id = $1`, [acesso, e.lojas[0]]);

    // A permissão tirada (o "Parar de receber o resumo" da PC11c, D-PC-48): o código próprio.
    await q(`update integracao_token_loja set escopos = array_remove(escopos, 'marketing.resumo.enviar') where id = $1`, [acesso]);
    const tirada = await enviar(ligacao, semana(5, ref('2026-10-05', '2026-10-11')));
    expect([tirada.status, tirada.c.type]).toEqual([403, `${BASE_TIPO_PROBLEMA}permissao-retirada`]);
    await q(`update integracao_token_loja set escopos = array_append(escopos, 'marketing.resumo.enviar') where id = $1`, [acesso]);
    expect(await tenta()).toBe(200);

    // O token do DMS ID sem a permissão (o Liame não a pediu): a ligação sozinha não basta.
    const semNoToken = await enviar(ligacao, semana(4, ref('2026-09-28', '2026-10-04')), { permissoes: LEITURAS });
    expect([semNoToken.status, semNoToken.c.type]).toEqual([403, `${BASE_TIPO_PROBLEMA}permissao-retirada`]);

    await q(`update integracao_ligacao set revogado_em = now() where id = $1`, [acesso]);
    expect(await tenta()).toBe(401);
    // Só as duas gravações aceitas ficaram.
    expect((await linhas(e)).map((l: any) => l.referencia)).toEqual(['2026-10-05', '2026-10-12']);
  });

  it('o console da distribuição não dá a permissão no token antigo (rgm_it_): só pelo clique', async () => {
    await expect(
      tokensSvc.emitir(
        { tenantId: C.tenant, unidadeId: C.lojas[0], cliente: 'liame', autorizadoPor: C.pres.id, escopos: ['pedidos.ler', 'marketing.resumo.enviar'], evidencia: 'teste' },
        dist,
      ),
    ).rejects.toThrow(/marketing\.resumo\.enviar/);
  });

  // ───────────────────────────── a rotina da guarda (D-PC-49) ─────────────────────────────

  it('a rotina: marca a loja que perdeu a permissão e apaga 30 dias depois; 13 meses pela geração; desmarca a que voltou; não toca outra empresa', async () => {
    const e = await empresa('Guarda', ['Guarda Loja']);
    const { ligacao } = await clique(e, { escopo: COM_O_RESUMO, opcionais: ['marketing.resumo.enviar'] });
    const acesso = await acessoDa(e);
    expect((await enviar(ligacao, semana(30))).status).toBe(200);
    expect((await enviar(ligacao, avisoDoMarketing({ gerado_em: haSegundos(20) }))).status).toBe(200);
    // Uma linha de 14 meses (gravada direto: a rota não aceita gerado_em tão velho) e a de outra empresa, sem acesso nenhum.
    const velha = (tenant: string, loja: string, ref: string) =>
      q(
        `insert into marketing_resumo (tenant_id, unidade_id, cliente, ligacao_id, tipo, referencia, periodo_de, periodo_ate, formato, gerado_em, blocos, conteudo_hash)
         values ($1, $2, 'liame', $3, 'semana', $4::text, $4::date, $4::date + 6, 1, now() - interval '14 months', '{}'::jsonb, repeat('0', 64))`,
        [tenant, loja, randomUUID(), ref],
      );
    await velha(e.tenant, e.lojas[0], '2025-09-01');
    await velha(C.tenant, C.lojas[0], '2025-09-01');

    // Com a permissão viva: só a de 13 meses sai.
    expect(await servico.limpar(e.tenant)).toEqual({ desmarcadas: 0, marcadas: 0, apagadas: 1 });
    expect((await linhas(e)).map((l: any) => l.referencia)).toEqual(['conta-desconectada:instagram:2026-11-30', '2026-11-23']);

    // A loja tira a permissão: a rotina marca e NÃO apaga antes dos 30 dias.
    await q(`update integracao_token_loja set escopos = array_remove(escopos, 'marketing.resumo.enviar') where id = $1`, [acesso]);
    expect(await servico.limpar(e.tenant)).toEqual({ desmarcadas: 0, marcadas: 2, apagadas: 0 });
    expect((await linhas(e)).every((l: any) => l.sem_permissao_desde !== null)).toBe(true);

    // Voltou a liberar antes dos 30 dias: desmarca.
    await q(`update integracao_token_loja set escopos = array_append(escopos, 'marketing.resumo.enviar') where id = $1`, [acesso]);
    expect(await servico.limpar(e.tenant)).toEqual({ desmarcadas: 2, marcadas: 0, apagadas: 0 });

    // Revogou a ligação: marca; 31 dias depois, apaga.
    await q(`update integracao_ligacao set revogado_em = now() where id = $1`, [acesso]);
    expect((await servico.limpar(e.tenant)).marcadas).toBe(2);
    await q(`update marketing_resumo set sem_permissao_desde = now() - interval '29 days' where tenant_id = $1`, [e.tenant]);
    expect((await servico.limpar(e.tenant)).apagadas).toBe(0);
    await q(`update marketing_resumo set sem_permissao_desde = now() - interval '31 days' where tenant_id = $1`, [e.tenant]);
    expect(await servico.limpar(e.tenant)).toEqual({ desmarcadas: 0, marcadas: 0, apagadas: 2 });
    expect(await linhas(e)).toEqual([]);
    // A outra empresa ficou como estava (a rotina do teste é só desta empresa — V32).
    expect(await linhas(C)).toHaveLength(1);
  });

  // ───────────────────────────── PC11c: "Parar de receber o resumo" (D-PC-48) ─────────────────────────────

  const pararDeReceber = async (quem: Pessoa, acesso: string, corpo: any) => {
    const r = await chamar(`/aplicativos-conectados/${acesso}/parar-de-receber`, { quem, corpo });
    return { status: r.status, c: (await r.json().catch(() => null)) as any };
  };
  const escoposDe = async (acesso: string) => [...((await q(`select escopos from integracao_token_loja where id = $1`, [acesso]))[0].escopos as string[])].sort();
  const retiradas = (acesso: string) => registros.filter((x) => x.acao === 'integracao.permissao_retirada' && x.entidadeId === acesso);

  it('PC11c · "Parar de receber o resumo": tira SÓ o resumo, o acesso segue vivo, a porta passa a recusar, auditado; as recusas antes de gravar; repetido = jaRetirada', async () => {
    const e = await empresa('Parar', ['Parar Loja']);
    const { ligacao } = await clique(e, { escopo: COM_O_RESUMO, opcionais: ['marketing.resumo.enviar'] });
    const acesso = await acessoDa(e);
    expect((await enviar(ligacao, semana(30))).status).toBe(200);
    const TODAS = ['cupons.ler', 'marketing.resumo.enviar', 'pedidos.ler'];
    expect(await escoposDe(acesso)).toEqual(TODAS);

    // Aplicativos conectados: o "Envia ao Regem" com a hora do último resumo de cada tipo (o da semana chegou; o do dia, ainda não).
    const naLista = async () => {
      const r = await chamar('/aplicativos-conectados', { quem: e.pres });
      expect(r.status).toBe(200);
      const c: any = await r.json();
      return c.aplicativos.find((a: any) => a.cliente === 'liame').acessos.find((x: any) => x.id === acesso);
    };
    const antes = await naLista();
    expect(antes.envia.resumo).toMatchObject({ lido: true, dia: null });
    expect(antes.envia.resumo.semana).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    // As recusas, todas antes de gravar (V158): campo a mais, outra permissão, corpo vazio, id torto, o acesso de outra empresa e o
    // gerente (a rota é do presidente). Nada muda e nada vai para a auditoria.
    const gerente: Pessoa = { id: randomUUID(), tenant: e.tenant, nome: 'Gerente Teste', cat: 'gerente' };
    const MKT = { permissao: 'marketing.resumo.enviar' };
    expect((await pararDeReceber(e.pres, acesso, { ...MKT, escopos: [] })).status).toBe(400);
    expect((await pararDeReceber(e.pres, acesso, { permissao: 'pedidos.ler' })).status).toBe(400);
    expect((await pararDeReceber(e.pres, acesso, {})).status).toBe(400);
    expect((await pararDeReceber(e.pres, 'nao-e-um-id', MKT)).status).toBe(400);
    const deB = await acessoDa(B);
    const escoposDeB = await escoposDe(deB);
    expect((await pararDeReceber(e.pres, deB, MKT)).status).toBe(404);
    expect(await escoposDe(deB)).toEqual(escoposDeB);
    expect((await pararDeReceber(gerente, acesso, MKT)).status).toBe(403);
    expect(await escoposDe(acesso)).toEqual(TODAS);
    expect(retiradas(acesso)).toHaveLength(0);

    // O presidente para: sai só o resumo; o acesso continua vivo (as leituras seguem).
    const feito = await pararDeReceber(e.pres, acesso, MKT);
    expect([feito.status, feito.c.ok, feito.c.jaRetirada]).toEqual([200, true, false]);
    expect([...feito.c.escopos].sort()).toEqual(['cupons.ler', 'pedidos.ler']);
    expect(await escoposDe(acesso)).toEqual(['cupons.ler', 'pedidos.ler']);
    expect((await q(`select revogado_em from integracao_token_loja where id = $1`, [acesso]))[0].revogado_em).toBeNull();
    expect(retiradas(acesso)).toEqual([
      expect.objectContaining({
        tenantId: e.tenant,
        unidadeId: e.lojas[0],
        atorId: e.pres.id,
        atorPerfil: 'presidente',
        detalhe: expect.objectContaining({ cliente: 'liame', permissao: 'marketing.resumo.enviar', por: 'loja' }),
      }),
    ]);
    // O Liame manda o resumo seguinte: a porta recusa com o código próprio.
    const outra = semana(5, (r) => ((r.referencia = r.periodo.de = '2026-11-16'), (r.periodo.ate = '2026-11-22')));
    const tirada = await enviar(ligacao, outra);
    expect([tirada.status, tirada.c.type]).toEqual([403, `${BASE_TIPO_PROBLEMA}permissao-retirada`]);
    // A lista já não mostra o "Envia ao Regem".
    expect(await naLista()).not.toHaveProperty('envia');
    // Repetido: idempotente, sem auditoria nova.
    const de2 = await pararDeReceber(e.pres, acesso, MKT);
    expect([de2.status, de2.c.jaRetirada]).toEqual([200, true]);
    expect(retiradas(acesso)).toHaveLength(1);
    // A guarda (D-PC-49) passa a contar os 30 dias do que ficou guardado.
    expect(await servico.limpar(e.tenant)).toEqual({ desmarcadas: 0, marcadas: 1, apagadas: 0 });

    // A única permissão do acesso → 409 ("Revogar"); o acesso revogado → 409. Nada muda.
    await q(`update integracao_token_loja set escopos = array['marketing.resumo.enviar'] where id = $1`, [acesso]);
    expect((await pararDeReceber(e.pres, acesso, MKT)).status).toBe(409);
    expect(await escoposDe(acesso)).toEqual(['marketing.resumo.enviar']);
    await q(`update integracao_token_loja set escopos = array['pedidos.ler', 'marketing.resumo.enviar'], revogado_em = now() where id = $1`, [acesso]);
    expect((await pararDeReceber(e.pres, acesso, MKT)).status).toBe(409);
    expect(await escoposDe(acesso)).toEqual(['marketing.resumo.enviar', 'pedidos.ler']);
    expect(retiradas(acesso)).toHaveLength(1);
  });

  // ───────────────────────────── PC11c: o que os avisos do Mister leem (a régua de agora, V130) ─────────────────────────────

  it('PC11c · a leitura dos avisos: só a loja liberada AGORA, o aviso aberto pela chave, o fechado sai, o teto por loja marcado', async () => {
    const e = await empresa('Avisos', ['Avisos Loja']);
    const { ligacao } = await clique(e, { escopo: COM_O_RESUMO, opcionais: ['marketing.resumo.enviar'] });
    const acesso = await acessoDa(e);
    const ler = () => lerMarketingParaAvisos(db, [e.tenant]);

    // Liberada e sem resumo: a liberação conta ("o Liame parou" mede dela), sem o último resumo.
    let l = await ler();
    expect(l.lojas).toEqual([expect.objectContaining({ tenantId: e.tenant, unidadeId: e.lojas[0], loja: 'Avisos Loja', daLoja: true, ultimoResumo: null })]);
    expect(l.lojas[0].liberadoEm).toBeInstanceOf(Date);
    expect([l.avisos, l.lojasNoTeto]).toEqual([[], []]);

    // O resumo e o aviso aberto, pela porta.
    expect((await enviar(ligacao, semana(60))).status).toBe(200);
    expect((await enviar(ligacao, avisoDoMarketing({ gerado_em: haSegundos(50) }))).status).toBe(200);
    l = await ler();
    expect(l.lojas[0].ultimoResumo).toBeInstanceOf(Date);
    expect(l.avisos.map((a) => [a.loja, a.referencia, (a.aviso as any).tipo])).toEqual([['Avisos Loja', 'conta-desconectada:instagram:2026-11-30', 'conta_desconectada']]);
    // AG0, B4: o fuso cadastrado da loja vem junto (o último dia do plano e as 9h do aviso do plano acabando são os da loja).
    expect(l.avisos[0].fuso).toBe('America/Sao_Paulo');
    await q(`update unidade set timezone = 'America/Manaus' where id = $1`, [e.lojas[0]]);
    expect((await ler()).avisos[0].fuso).toBe('America/Manaus');
    await q(`update unidade set timezone = 'America/Sao_Paulo' where id = $1`, [e.lojas[0]]);
    // O Liame fecha pela MESMA chave: o aviso sai da leitura (a volta do Mister o fecha como resolvido).
    const fecha = avisoDoMarketing({ gerado_em: haSegundos(40) });
    fecha.aviso = { ...fecha.aviso, situacao: 'fechado', ate: haSegundos(40) };
    expect((await enviar(ligacao, fecha)).status).toBe(200);
    expect((await ler()).avisos).toEqual([]);

    // O teto: um aberto a mais do que a leitura leva → os mais novos e a loja marcada (o que ficou de fora não é "resolvido").
    for (let i = 0; i <= AVISOS_DO_LIAME_POR_LOJA; i++)
      await q(
        `insert into marketing_resumo (tenant_id, unidade_id, cliente, ligacao_id, tipo, referencia, formato, gerado_em, blocos, situacao_aviso, conteudo_hash)
         values ($1, $2, 'liame', $3, 'aviso', $4, 1, now() - make_interval(mins => $5::int),
                 jsonb_build_object('aviso', jsonb_build_object('tipo', 'aprovacao_pendente', 'situacao', 'aberto')), 'aberto', repeat('0', 64))`,
        [e.tenant, e.lojas[0], acesso, `aprovacao-pendente:${i}`, i + 1],
      );
    l = await ler();
    expect(l.avisos).toHaveLength(AVISOS_DO_LIAME_POR_LOJA);
    expect(l.avisos.map((a) => a.referencia)).not.toContain(`aprovacao-pendente:${AVISOS_DO_LIAME_POR_LOJA}`);
    expect(l.lojasNoTeto).toEqual([`${e.tenant}|${e.lojas[0]}`]);

    // A régua de agora: a permissão tirada, o acesso vencido, a loja apagada, a empresa apagada e a ligação revogada → a loja sai,
    // com tudo o que ficou guardado dela.
    const fora = async (porque: string) => expect([porque, await ler()]).toEqual([porque, { lojas: [], avisos: [] }]);
    await q(`update integracao_token_loja set escopos = array_remove(escopos, 'marketing.resumo.enviar') where id = $1`, [acesso]);
    await fora('permissão tirada');
    await q(`update integracao_token_loja set escopos = array_append(escopos, 'marketing.resumo.enviar') where id = $1`, [acesso]);
    await q(`update integracao_token_loja set expira_em = now() - interval '1 minute' where id = $1`, [acesso]);
    await fora('acesso vencido');
    await q(`update integracao_token_loja set expira_em = null where id = $1`, [acesso]);
    await q(`update unidade set deleted_at = now() where id = $1`, [e.lojas[0]]);
    await fora('loja apagada');
    await q(`update unidade set deleted_at = null where id = $1`, [e.lojas[0]]);
    await q(`update empresa set deleted_at = now() where id = $1`, [e.tenant]);
    await fora('empresa apagada');
    await q(`update empresa set deleted_at = null where id = $1`, [e.tenant]);
    expect((await ler()).lojas).toHaveLength(1);
    await q(`update integracao_ligacao set revogado_em = now() where id = $1`, [acesso]);
    await fora('ligação revogada');
    // Outra empresa nunca entra pela lista de empresas pedida.
    expect((await lerMarketingParaAvisos(db, [C.tenant])).lojas).toEqual([]);
  });

  // ───────────────────────────── PC11b: o Mister lê o resumo guardado ─────────────────────────────
  // Aqui, e não numa spec nova: as tabelas da porta e a `marketing_resumo` já vêm desta cadeia (ERR-451). A leitura do Mister, o
  // ajuste do gerente (migs 440 e 558, também só da nuvem) e a consulta pelo serviço de verdade, com os resumos gravados pela porta.
  describe('PC11b · o Mister lê o resumo guardado (a régua de agora, a loja do gerente, o corte de C e D)', () => {
    let M: Emp;
    const lig: Record<string, string> = {};
    let ferramentas: MisterFerramentasService;
    const lojasDe = (e: Emp, nomes: string[]) => e.lojas.map((id, i) => ({ id, nome: nomes[i] }));
    const NOMES = ['M Bangu', 'M Centro', 'M Méier', 'M Penha', 'M Tijuca'];
    const escopo = (o: Partial<EscopoDoMister>): EscopoDoMister => ({
      tenantId: M.tenant,
      colaboradorId: M.pres.id,
      empresa: 'M',
      nome: 'Pessoa Teste',
      nivel: 'presidente',
      lojas: lojasDe(M, NOMES),
      lojaUnica: false,
      presa: null,
      semLoja: false,
      permissoes: {} as any,
      verValores: true,
      ...o,
    });
    const ajuste = (gerente: boolean, noResumo = true) =>
      q(
        `insert into mister_conversa_config (tenant_id, marketing_gerente, marketing_no_resumo) values ($1, $2, $3)
         on conflict (tenant_id) do update set marketing_gerente = excluded.marketing_gerente, marketing_no_resumo = excluded.marketing_no_resumo`,
        [M.tenant, gerente, noResumo],
      );

    beforeAll(async () => {
      await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig('440_mister_conversa_config.sql'))));
      // As lojas em ordem de nome, como o escopo do Mister lista.
      M = await empresa('Marketing', NOMES);
      // Bangu: sem o Liame. Centro e Tijuca: com o resumo. Méier: o Liame sem a permissão. Penha: liberada, sem resumo ainda.
      lig.centro = (await clique(M, { escopo: COM_O_RESUMO, opcionais: ['marketing.resumo.enviar'], loja: M.lojas[1] })).ligacao;
      lig.meier = (await clique(M, { escopo: LEITURAS, opcionais: [], loja: M.lojas[2] })).ligacao;
      lig.penha = (await clique(M, { escopo: COM_O_RESUMO, opcionais: ['marketing.resumo.enviar'], loja: M.lojas[3] })).ligacao;
      lig.tijuca = (await clique(M, { escopo: COM_O_RESUMO, opcionais: ['marketing.resumo.enviar'], loja: M.lojas[4] })).ligacao;
      // Centro: a semana de 23/11 e, gerada DEPOIS, a semana de 16/11 (o período mais novo vence, não a geração); a atualização do dia.
      expect((await enviar(lig.centro, semana(120))).status).toBe(200);
      const anterior = semana(60, (r) => {
        r.referencia = '2026-11-16';
        r.periodo = { de: '2026-11-16', ate: '2026-11-22' };
      });
      expect((await enviar(lig.centro, anterior)).status).toBe(200);
      const dia = semana(30, (r) => {
        r.tipo = 'dia';
        r.referencia = '2026-11-30';
        r.periodo = { de: '2026-11-30', ate: '2026-11-30' };
        r.blocos.desempenho.seguidores_ganhos = null; // o Liame ainda não mediu: chega null e sai "não medido"
      });
      expect((await enviar(lig.centro, dia)).status).toBe(200);
      expect((await enviar(lig.tijuca, semana(90))).status).toBe(200);
      ferramentas = new (MisterFerramentasService as any)(db, null, null, null, null, null, null, null, null, null, null);
    });

    it('os ajustes (mig 558): sem as colunas, o padrão; a migration idempotente com a conferência; sem linha, o padrão; a linha vale', async () => {
      // Sem a 558: o leitor cai no padrão (o gerente não vê; o resumo da semana leva), nunca no erro.
      expect(await lerAjustesDoMarketing(db, M.tenant)).toEqual({ gerente: false, noResumo: true });
      for (let vez = 0; vez < 2; vez++) {
        const r = (await repetirNaCorridaDeCatalogo(() => pool.query(mig('558_mister_marketing_ajustes.sql')))) as unknown as any[];
        const conferencia = r[r.length - 1].rows;
        expect(conferencia).toHaveLength(2);
        if (conferencia.some((l: any) => l.ok !== true)) throw new Error(`conferência da 558: ${JSON.stringify(conferencia)}`);
      }
      expect(await lerAjustesDoMarketing(db, M.tenant)).toEqual({ gerente: false, noResumo: true });
      await ajuste(true, false);
      expect(await lerAjustesDoMarketing(db, M.tenant)).toEqual({ gerente: true, noResumo: false });
      await ajuste(false, true);
      expect(await lerAjustesDoMarketing(db, M.tenant)).toEqual({ gerente: false, noResumo: true });
    });

    it('a leitura: os quatro estados por loja, o período mais novo de cada tipo, só das lojas liberadas', async () => {
      const l = await lerMarketingDasLojas(db, M.tenant, lojasDe(M, NOMES));
      expect(l.map((x) => [x.loja, situacaoDaLoja(x)])).toEqual([
        ['M Bangu', 'sem_liame'],
        ['M Centro', 'recebendo'],
        ['M Méier', 'sem_permissao'],
        ['M Penha', 'esperando_primeiro'],
        ['M Tijuca', 'recebendo'],
      ]);
      const centro = l[1];
      expect(centro.semana).toMatchObject({ tipo: 'semana', periodoDe: '2026-11-23', periodoAte: '2026-11-29' });
      expect(centro.semana!.geradoEm).toBeInstanceOf(Date);
      expect(centro.dia).toMatchObject({ tipo: 'dia', periodoDe: '2026-11-30', periodoAte: '2026-11-30' });
      expect((centro.dia!.blocos as any).desempenho.seguidores_ganhos).toBeNull();
      expect(l[3].liberadoEm).toBeInstanceOf(Date);
      expect(l[2].liberadoEm).toBeNull();
      // Outra empresa não aparece nem pela loja (o tenant vem do escopo).
      expect(await lerMarketingDasLojas(db, C.tenant, lojasDe(M, NOMES))).toEqual([]);
    });

    it('a consulta do presidente: as lojas somadas, C e D em reais, o "não medido", a data e o link do Liame em "abrir"', async () => {
      const r = await ferramentas.executar(escopo({}), 'marketing_da_loja', {});
      expect(r.ok).toBe(true);
      const lojas = r.dados.lojas as any[];
      expect(lojas.map((x) => x.situacao)).toEqual(['sem_liame', 'recebendo', 'sem_permissao', 'esperando_primeiro', 'recebendo']);
      expect(lojas[1].semana).toMatchObject({ periodo: '23/11 a 29/11', velho: false });
      expect(lojas[1].semana.geradoPeloLiameEm).toMatch(/^\p{L}+, \d{2}\/\d{2}, \d{2}:\d{2}$/u);
      expect(lojas[1].semana.vendas).toMatchObject({ pedidos: 14, receita: 672 });
      expect(lojas[1].atualizacaoDoDia.desempenho.seguidoresGanhos).toBe(NAO_MEDIDO);
      expect((r.dados.somado as any).semana).toMatchObject({ lojas: ['M Centro', 'M Tijuca'], vendas: { pedidos: 28, receita: 1344 } });
      expect(r.abrir?.length).toBeGreaterThan(0);
      expect(JSON.stringify(r.dados)).not.toMatch(/https?:\/\//);
    });

    it('a loja do gerente e o ajuste lido a cada uso (V130): não liberado → nada; liberado → só a loja dele, sem C e D', async () => {
      const gerente = escopo({ nivel: 'gerente', lojas: [{ id: M.lojas[1], nome: 'M Centro' }], presa: M.lojas[1], verValores: true });
      await ajuste(false);
      expect((await ferramentas.executar(gerente, 'marketing_da_loja', {})).dados).toMatchObject({ situacao: 'gerente_nao_liberado' });
      await ajuste(true);
      const r = await ferramentas.executar(gerente, 'marketing_da_loja', {});
      const lojas = r.dados.lojas as any[];
      expect(lojas.map((x) => x.loja)).toEqual(['M Centro']);
      expect(lojas[0].semana).not.toHaveProperty('vendas');
      expect(lojas[0].semana).not.toHaveProperty('campanhas');
      expect(semSorteio(r.dados)).not.toContain('672');
      expect(r.dados.semDinheiro).toMatch(/presidente/);
      // A outra loja, pedida pelo nome: recusa (a régua das consultas).
      const outra = await ferramentas.executar(gerente, 'marketing_da_loja', { loja: 'M Tijuca' });
      expect(outra).toEqual({ ok: false, dados: { erro: 'Esta pessoa só consulta a loja M Centro.' } });
      // O presidente desliga de novo: a próxima pergunta já não vê (nada guardado entre as perguntas).
      await ajuste(false);
      expect((await ferramentas.executar(gerente, 'marketing_da_loja', {})).dados).toMatchObject({ situacao: 'gerente_nao_liberado' });
    });

    it('PC11c · o cartão do Resumo pela leitura de verdade: o presidente com os pedidos (C); o gerente só com o ajuste e nunca com C', async () => {
      const centro = [{ id: M.lojas[1], nome: 'M Centro' }];
      const agora = new Date();
      // O presidente, só a loja Centro: recebendo, com os pedidos do resumo mais novo (a atualização do dia).
      const pres: any = await ferramentas.cartaoParaATela(escopo({ lojas: centro }), agora);
      expect(pres).toMatchObject({ situacao: 'recebendo', comDinheiro: true, lojas: [{ loja: 'M Centro', situacao: 'recebendo' }], periodo: '30/11 a 30/11' });
      expect(pres.numeros.pedidos).toBe(14);
      // O gerente sem o ajuste: só a situação, nada da loja (o corte é no servidor).
      const gerente = escopo({ nivel: 'gerente', lojas: centro, presa: M.lojas[1], verValores: true });
      await ajuste(false);
      expect(await ferramentas.cartaoParaATela(gerente, agora)).toMatchObject({
        situacao: 'gerente_nao_liberado',
        comDinheiro: false,
        lojas: [],
        numeros: null,
        periodo: null,
        ultimoDaSemana: null,
        ultimoDoDia: null,
        abrir: [],
      });
      // Com o ajuste: os números do marketing sem os pedidos — mesmo vendo valores no resto do Regem.
      await ajuste(true);
      const g: any = await ferramentas.cartaoParaATela(gerente, agora);
      expect(g).toMatchObject({ situacao: 'recebendo', comDinheiro: false, gerenteVe: true, periodo: '30/11 a 30/11' });
      expect(g.numeros.pedidos).toBeNull();
      // O presidente sem "Ver valores em R$" também fica sem os pedidos.
      expect(((await ferramentas.cartaoParaATela(escopo({ lojas: centro, verValores: false }), agora)) as any).numeros.pedidos).toBeNull();
      await ajuste(false);
    });

    it('a régua de agora: a loja que perdeu a permissão ou a ligação não mostra o que ficou guardado', async () => {
      const tijuca = (await q(`select id from integracao_token_loja where tenant_id = $1 and unidade_id = $2 and revogado_em is null`, [M.tenant, M.lojas[4]]))[0].id;
      await q(`update integracao_token_loja set escopos = array_remove(escopos, 'marketing.resumo.enviar') where id = $1`, [tijuca]);
      let l = await lerMarketingDasLojas(db, M.tenant, lojasDe(M, NOMES));
      expect([situacaoDaLoja(l[4]), l[4].semana]).toEqual(['sem_permissao', null]);
      await q(`update integracao_token_loja set escopos = array_append(escopos, 'marketing.resumo.enviar') where id = $1`, [tijuca]);
      await q(`update integracao_ligacao set revogado_em = now() where id = $1`, [tijuca]);
      l = await lerMarketingDasLojas(db, M.tenant, lojasDe(M, NOMES));
      expect([situacaoDaLoja(l[4]), l[4].semana]).toEqual(['sem_liame', null]);
      // A linha guardada continua lá (a rotina apaga em 30 dias, D-PC-49): é a leitura que não a mostra.
      expect((await q(`select count(*)::int n from marketing_resumo where tenant_id = $1 and unidade_id = $2`, [M.tenant, M.lojas[4]]))[0].n).toBe(1);
    });

    it('o bloco do resumo da semana: só com a consulta ligada, o ajuste e um resumo para a pessoa', async () => {
      const antes = process.env.MISTER_MARKETING;
      try {
        delete process.env.MISTER_MARKETING;
        expect(await ferramentas.marketingNoResumo(escopo({}))).toBe(false);
        process.env.MISTER_MARKETING = '1';
        await ajuste(false, true);
        expect(await ferramentas.marketingNoResumo(escopo({}))).toBe(true);
        // O gerente sem o ajuste dele: sem bloco; com ele, a loja dele recebendo: com bloco.
        const gerente = escopo({ nivel: 'gerente', lojas: [{ id: M.lojas[1], nome: 'M Centro' }], presa: M.lojas[1] });
        expect(await ferramentas.marketingNoResumo(gerente)).toBe(false);
        await ajuste(true, true);
        expect(await ferramentas.marketingNoResumo(gerente)).toBe(true);
        // "Marketing no resumo da semana" desligado: sem bloco para ninguém.
        await ajuste(true, false);
        expect(await ferramentas.marketingNoResumo(escopo({}))).toBe(false);
        // Só lojas sem resumo para mostrar: sem bloco.
        await ajuste(true, true);
        expect(await ferramentas.marketingNoResumo(escopo({ lojas: [{ id: M.lojas[3], nome: 'M Penha' }] }))).toBe(false);
      } finally {
        if (antes === undefined) delete process.env.MISTER_MARKETING;
        else process.env.MISTER_MARKETING = antes;
      }
    });
  });
});
