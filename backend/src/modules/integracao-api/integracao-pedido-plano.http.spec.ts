jest.mock('../../common/mailer', () => ({
  ...jest.requireActual('../../common/mailer'),
  enviarEmail: jest.fn(async () => true),
}));

import 'reflect-metadata';
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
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
import { AutorizacaoLojaModule } from './autorizacao-loja.module';
import { AUTORIZACAO_LOJA } from './escopos';
import { ROTAS_FORA_DO_PREFIXO } from './ligacao.regras';
import { AgentesService } from '../agentes/agentes.service';
import { MarketingPedidoPlanoIntegracaoService } from './marketing-pedido-plano-integracao.service';
import { BASE_TIPO_PROBLEMA } from './problema';
import type { QuemTocou } from '../mister/mister-entrada.service';
import type { MisterNumeroService } from '../mister/mister-numero.service';
import { lerPedidosDaPessoa, MisterPedidoPlanoService } from '../mister/mister-pedido-plano.service';
import { TEXTOS_DO_PEDIDO_DE_PLANO as T } from '../mister/mister-pedido-plano';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DE PLANO PELO MISTER (P55, mig 603) — contra o Postgres real e por HTTP de verdade, como o
// `integracao-marketing-resumo.http.spec`: o Nest com o corpo cru, o `ValidationPipe` global (V100) e os guards de produção; a
// ligação nasce pelo CLIQUE de ponta a ponta, com um DMS ID de mentira que assina de verdade (ES384). O aviso ao Liame vai a
// um receptor local que confere a assinatura como o destino confere. O Mister fala por um número FALSO (nenhum teste fala com
// a Meta).
//
// As tabelas da porta, do aviso (304), do Mister (417, 419) e a `marketing_pedido_plano` são só da NUVEM e o banco do CI é o de
// uma loja: vêm das migrations de verdade num schema só deste teste, sem as chaves estrangeiras para as tabelas compartilhadas
// (LIC-088). A 304 pede a `integracao_versao` (296) só na guarda: aqui ela entra vazia, porque o aviso do pedido não a usa. A
// 603 é aplicada duas vezes, com a conferência dela (idempotente).
//
// O que se prova: a permissão nasce desligada e o "pede mais" a libera pelo botão; sem ela, as três rotas recusam com o código
// próprio; o Mister pede só pelo presidente, com a marca e com o acesso liberado, um aberto por loja (o 23505); o aviso assinado;
// a lista que não marca, a busca que marca uma vez, a outra loja que não acha (V75); a resposta — o formato, o tamanho, a
// repetição, o conflito, o prazo; o desfecho só a quem pediu (D-PC-102), uma vez; o lembrete do dia de decidir uma vez, pelo
// índice (V84); o "Lembrar amanhã", o "Deixar para lá" e o "Pedir de novo"; "Para você" só da pessoa; e o "Parar de receber".

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('integracao-pedido-plano.http.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

const MIGS = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');
const mig = (n: string) => readFileSync(join(MIGS, n), 'utf8');
const semFkCompartilhada = (s: string) =>
  s.replace(/\s+references\s+(empresa|unidade|colaborador)\s*\(\s*id\s*\)(\s+on\s+delete\s+(cascade|set\s+null))?/gi, '');

// Identificadores visivelmente fictícios: o repositório é público.
const APP_LIAME = 'aplicativo-liame-de-teste';
const KID = 'chave-de-teste-pedido-plano';
const VOLTA = 'https://liame.teste/v1/oauth/callback';
const SENHA = 'senha-certa-do-teste';
const LEITURAS = 'pedidos.ler cupons.ler';
const COM_O_PLANO = `${LEITURAS} marketing.resumo.enviar marketing.plano.atender`;
const LISTA = '/integracao/marketing/pedidos-de-plano';
const LINK = 'https://app.agencialiame.com/planos/novo';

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
        scope: o.permissoes ?? COM_O_PLANO,
        iat: agora,
        exp: agora + 3600,
        jti: randomUUID(),
      });
      const assinatura = sign('sha384', Buffer.from(`${cabeca}.${corpo}`), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
      return `${cabeca}.${corpo}.${assinatura}`;
    },
  };
}

type Recebido = { caminho: string; cabecalhos: IncomingHttpHeaders; corpo: string };

descrever('o pedido de plano pelo Mister (P55)', () => {
  const SCHEMA = `teste_pedido_plano_${process.pid}_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public`, max: 8 });
  const db = drizzle(pool) as any;
  const registros: any[] = [];
  const auditoria = { registrar: async (e: any) => void registros.push(e) } as unknown as AuditoriaService;
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const ENV = [
    'EDGE_MODE', 'TRUST_CLOUDFLARE', 'APP_URL', 'ACEITAR_INTEGRACOES', 'INTEGRACAO_LIAME_LINKS', 'INTEGRACAO_LIAME_WEBHOOK_URLS',
    'SEGREDOS_CHAVE', 'MISTER_PEDIDO_DE_PLANO', 'DMS_ID_LIGADO', 'DMS_ID_EMISSOR', 'DMS_ID_RECURSO', 'DMS_ID_APLICATIVOS',
    'AUTORIZACAO_POR_CLIQUE', 'AUTORIZACAO_DMS_RAZAO_SOCIAL', 'AUTORIZACAO_DMS_CNPJ', AUTORIZACAO_LOJA.liame.envRedirect,
  ];
  const original: Record<string, string | undefined> = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  let app: INestApplication;
  let origem = '';
  let jwt: JwtService;
  let dmsId: DmsIdFalso;
  let porta: MarketingPedidoPlanoIntegracaoService;
  let ip = 0;

  // O número do Mister FALSO: guarda o que sairia pelo WhatsApp.
  const enviadas: { para: string; texto: string; botoes: { id: string; titulo: string }[] }[] = [];
  const numero = {
    enviar: async (para: string, r: any) => {
      enviadas.push({ para, texto: String(r?.texto ?? ''), botoes: r?.botoes ?? [] });
      return { wamid: `wamid.teste.${enviadas.length}` };
    },
    semJanela: async () => false,
  } as unknown as MisterNumeroService;
  const mister = new MisterPedidoPlanoService(db, numero, auditoria);

  // O receptor do aviso (o "Liame"): guarda o que chegou.
  const recebidos: Recebido[] = [];
  let receptor: Server;
  let baseReceptor = '';
  let statusDoReceptor = 202;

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

  type Pessoa = { id: string; tenant: string; nome: string; cat: string; telefone: string };
  const sessao = (p: Pessoa) => jwt.sign({ sub: p.id, tenant: p.tenant, cat: p.cat, nome: p.nome });

  const chamar = (
    caminho: string,
    o: { quem?: Pessoa; token?: string; ligacao?: string; corpo?: any; form?: boolean; cru?: string; metodo?: string } = {},
  ) =>
    fetch(`${origem}/api/v1${caminho}`, {
      method: o.metodo ?? (o.corpo === undefined && o.cru === undefined ? 'GET' : 'POST'),
      headers: {
        'cf-connecting-ip': `10.8.${Math.floor(++ip / 250)}.${ip % 250}`,
        ...(o.corpo === undefined && o.cru === undefined ? {} : { 'content-type': o.form ? 'application/x-www-form-urlencoded' : 'application/json' }),
        ...(o.quem ? { authorization: `Bearer ${sessao(o.quem)}` } : o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(o.ligacao ? { 'DMS-Ligacao': o.ligacao } : {}),
      },
      body: o.cru !== undefined ? o.cru : o.corpo === undefined ? undefined : o.form ? new URLSearchParams(o.corpo).toString() : JSON.stringify(o.corpo),
    });

  /** O Liame chama a porta pela ligação. */
  async function liame(ligacao: string, caminho: string, o: { corpo?: any; cru?: string; metodo?: string } = {}) {
    const r = await chamar(caminho, { token: dmsId.emitir(), ligacao, ...o });
    const c: any = await r.json().catch(() => null);
    return { status: r.status, c, repetido: r.headers.get('idempotent-replayed') === 'true' };
  }

  let telefones = 0;
  async function pessoa(tenant: string, nome: string, cat: 'presidente' | 'gerente', comWhatsapp = true): Promise<Pessoa> {
    const [f] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [tenant, `${cat} ${randomUUID().slice(0, 6)}`, cat]);
    const [c] = await q(
      `insert into colaborador (tenant_id, nome, funcao_id, senha_hash, email) values ($1, $2, $3, $4, $5) returning id`,
      [tenant, nome, f.id, bcrypt.hashSync(SENHA, 4), `${cat}-${randomUUID().slice(0, 8)}@exemplo.test`],
    );
    // Telefone fictício (faixa reservada de teste).
    const telefone = `5500900${String(++telefones).padStart(6, '0')}`;
    if (comWhatsapp) {
      await q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now(), now())`, [
        tenant,
        c.id,
        telefone,
      ]);
    }
    return { id: c.id, tenant, nome, cat, telefone };
  }

  async function empresa(nome: string) {
    const [e] = await q(`insert into empresa (nome) values ($1) returning id`, [`${nome} ${randomUUID().slice(0, 6)}`]);
    empresas.push(e.id);
    const [u] = await q(`insert into unidade (tenant_id, nome, tipo, timezone) values ($1, $2, 'matriz', 'America/Sao_Paulo') returning id`, [e.id, `${nome} Loja`]);
    const pres = await pessoa(e.id, 'Carla Presidente', 'presidente');
    return { tenant: e.id as string, loja: u.id as string, pres };
  }
  type Emp = Awaited<ReturnType<typeof empresa>>;

  /** O clique de ponta a ponta: o pedido do Liame, a tela, a senha do presidente e a troca. */
  async function clique(e: Emp, o: { escopo: string; opcionais: string[] }) {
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
    const numeroDoPedido = ((await p.json()) as any).request_uri as string;
    const tela: any = await (await chamar(`/integracoes/autorizacao?${new URLSearchParams({ client_id: APP_LIAME, request_uri: numeroDoPedido })}`, { quem: e.pres })).json();
    const a = await chamar('/integracoes/autorizacao', {
      quem: e.pres,
      corpo: { clientId: APP_LIAME, requestUri: numeroDoPedido, senha: SENHA, lojas: [e.loja], opcionais: o.opcionais, confirmoOutraEmpresa: true },
    });
    expect(a.status).toBe(200);
    const codigo = new URL(((await a.json()) as any).redirect).searchParams.get('code');
    const t = await chamar('/integracao/autorizacao/token', {
      token: dmsId.emitir(),
      corpo: { grant_type: 'authorization_code', code: codigo, code_verifier: verificador, redirect_uri: VOLTA },
    });
    const c: any = await t.json();
    expect(t.status).toBe(200);
    return { tela: tela.tela, ligacao: c.lojas[0].ligacao as string, permissoes: c.lojas[0].permissoes as string[] };
  }

  const acessoDa = async (e: Emp) =>
    (await q(`select id from integracao_token_loja where tenant_id = $1 and unidade_id = $2 and cliente = 'liame' and revogado_em is null`, [e.tenant, e.loja]))[0]?.id as string;

  /** O resumo da semana mais novo da loja, com o plano de agora (o "igual" sai dele). */
  async function resumoComPlano(e: Emp, inicio: string, fim: string, horasAtras = 1) {
    const acesso = await acessoDa(e);
    const blocos = {
      plano: {
        objetivo: 'engajamento',
        inicio,
        fim,
        formatos: [
          { formato: 'reels', planejados: 4, publicados: 2 },
          { formato: 'carrossel', planejados: 3, publicados: 3 },
        ],
      },
      vendas: { produto_destacado: { nome: 'Hambúrguer da casa' } },
    };
    await q(
      `insert into marketing_resumo (tenant_id, unidade_id, cliente, ligacao_id, tipo, referencia, periodo_de, periodo_ate, formato, gerado_em, blocos, conteudo_hash)
       values ($1, $2, 'liame', $3, 'semana', $4::text, $4::text::date, $5::date, 1, now() - make_interval(hours => $6), $7::jsonb, $8)`,
      [e.tenant, e.loja, acesso, inicio, fim, horasAtras, JSON.stringify(blocos), createHash('sha256').update(randomUUID()).digest('hex')],
    );
  }

  async function avisoAcabando(e: Emp) {
    const [a] = await q(
      `insert into mister_aviso (tenant_id, unidade_id, tipo, chave, titulo, dados) values ($1, $2, 'marketing_plano_acabando', $3, 'O plano acaba em 3 dias', $4::jsonb) returning id`,
      [e.tenant, e.loja, `plano:${randomUUID()}`, JSON.stringify({ decidirAte: '2099-01-01' })],
    );
    return a.id as string;
  }

  const quem = (p: Pessoa, nivel: 'presidente' | 'gerente' = p.cat as any): QuemTocou =>
    ({ telefone: p.telefone, vinculos: [{ tenantId: p.tenant, colaboradorId: p.id, unidadeId: null, nivel, empresa: 'Empresa Teste' }], wamid: null }) as QuemTocou;
  const pedidos = (e: Emp) => q(`select * from marketing_pedido_plano where tenant_id = $1 order by criado_em, id`, [e.tenant]);
  const ultimaPara = (p: Pessoa) => [...enviadas].reverse().find((m) => m.para === p.telefone);

  function subirReceptor(): Promise<void> {
    receptor = createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on('data', (d) => partes.push(d));
      req.on('end', () => {
        recebidos.push({ caminho: req.url ?? '', cabecalhos: req.headers, corpo: Buffer.concat(partes).toString('utf8') });
        res.writeHead(statusDoReceptor, { 'content-type': 'application/json' });
        res.end('{"status":"accepted"}');
      });
    });
    return new Promise((ok) =>
      receptor.listen(0, '127.0.0.1', () => {
        baseReceptor = `http://127.0.0.1:${(receptor.address() as any).port}/v1/inbox/regem/`;
        ok();
      }),
    );
  }

  /** A assinatura conferida como o destino confere (implementação à parte da do Regem). */
  function assinaturaConfere(r: Recebido, segredo: string): boolean {
    const id = String(r.cabecalhos['webhook-id'] ?? '');
    const ts = String(r.cabecalhos['webhook-timestamp'] ?? '');
    const chave = Buffer.from(segredo.slice('whsec_'.length), 'base64');
    const esperado = `v1,${createHmac('sha256', chave).update(`${id}.${ts}.${r.corpo}`).digest('base64')}`;
    return !!id && Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) < 300 && r.cabecalhos['webhook-signature'] === esperado;
  }

  let A: Emp; // o Liame ligado com o resumo e os pedidos de plano
  let B: Emp; // ligado só com as leituras (sem a permissão)
  let C: Emp; // outra empresa com a permissão (a régua da porta, V75)
  let ligacaoA = '';
  let ligacaoB = '';
  let ligacaoC = '';
  const SEGREDO_A = `whsec_${randomBytes(32).toString('base64')}`;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // a porta e o Mister são da NUVEM
    delete process.env.ACEITAR_INTEGRACOES;
    delete process.env.INTEGRACAO_LIAME_LINKS; // os links pelo endereço de produção do Liame
    process.env.TRUST_CLOUDFLARE = 'true';
    process.env.APP_URL = 'https://app.regem.teste';
    process.env[AUTORIZACAO_LOJA.liame.envRedirect] = VOLTA;
    process.env.AUTORIZACAO_POR_CLIQUE = 'true';
    process.env.AUTORIZACAO_DMS_RAZAO_SOCIAL = 'DMS Exemplo Ltda';
    process.env.AUTORIZACAO_DMS_CNPJ = '33444555000100';
    process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
    process.env.MISTER_PEDIDO_DE_PLANO = '1';
    await subirReceptor();
    process.env.INTEGRACAO_LIAME_WEBHOOK_URLS = baseReceptor;

    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(`create table ${SCHEMA}.audit_log (like public.audit_log including defaults)`);
    for (const m of ['295_integracao_token_loja.sql', '303_integracao_autorizacao.sql', '329_integracao_ligacao.sql', '336_integracao_autorizacao_clique.sql']) {
      await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig(m))));
    }
    // A 304 só confere a `integracao_versao` na guarda (o aviso de frescor a lê; o do pedido, não).
    await pool.query(`create table ${SCHEMA}.integracao_versao (id uuid primary key default gen_random_uuid())`);
    for (const m of ['304_integracao_webhook.sql', '417_mister_numero_e_entrada.sql', '419_mister_avisos.sql']) {
      await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig(m))));
    }
    await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig('541_marketing_resumo.sql'))));
    // A 603 como vai para a nuvem — a conferência dela, linha a linha — e de novo: tem de ser idempotente.
    for (let vez = 0; vez < 2; vez++) {
      const r = (await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig('603_marketing_pedido_plano.sql'))))) as unknown as any[];
      const conferencia = r[r.length - 1].rows;
      expect(conferencia).toHaveLength(7);
      if (conferencia.some((l: any) => l.ok !== true)) throw new Error(`conferência da 603: ${JSON.stringify(conferencia)}`);
    }
    const [fk] = await q(
      `select count(*)::int n from pg_constraint c join pg_namespace s on s.oid = c.connamespace
        where s.nspname = $1 and c.contype = 'f' and c.confrelid in ('public.empresa'::regclass, 'public.unidade'::regclass, 'public.colaborador'::regclass)`,
      [SCHEMA],
    );
    if (fk.n) throw new Error('as cópias das tabelas ainda apontam para empresa/unidade/colaborador compartilhadas');

    A = await empresa('Brasa');
    B = await empresa('Lanche');
    C = await empresa('Outra');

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
    porta = app.get(MarketingPedidoPlanoIntegracaoService);

    ligacaoA = (await clique(A, { escopo: COM_O_PLANO, opcionais: ['marketing.resumo.enviar', 'marketing.plano.atender'] })).ligacao;
    ligacaoB = (await clique(B, { escopo: LEITURAS, opcionais: [] })).ligacao;
    ligacaoC = (await clique(C, { escopo: COM_O_PLANO, opcionais: ['marketing.plano.atender'] })).ligacao;
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((ok) => dmsId?.servidor.close(ok));
    await new Promise((ok) => receptor?.close(ok));
    for (const [k, v] of Object.entries(original)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    await pool.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    await pool.end();
  }, 120_000);

  // ───────────────────────────── a permissão ─────────────────────────────

  it('nasce desligada: na tela nova vem no grupo "envia", desligada; autorizar sem ligá-la não a dá', async () => {
    const e = await empresa('Nova');
    const { tela, permissoes } = await clique(e, { escopo: COM_O_PLANO, opcionais: [] });
    expect(tela.modo).toBe('nova');
    expect(tela.envia.map((p: any) => [p.id, p.opcional, p.noBotao])).toEqual([
      ['marketing.resumo.enviar', true, false],
      ['marketing.plano.atender', true, false],
    ]);
    expect(permissoes).toEqual(['pedidos.ler', 'cupons.ler']);
    const [prova] = await q(`select texto_versao, opcionais_desligados from integracao_autorizacao where tenant_id = $1`, [e.tenant]);
    expect(prova.texto_versao).toBe(3);
    expect([...prova.opcionais_desligados].sort()).toEqual(['marketing.plano.atender', 'marketing.resumo.enviar']);
  });

  it('o "pede mais" na loja já ligada: o botão "Liberar os pedidos de plano" a libera, sem chave', async () => {
    const e = await empresa('Mais');
    await clique(e, { escopo: LEITURAS, opcionais: [] });
    const { tela, permissoes } = await clique(e, { escopo: `${LEITURAS} marketing.plano.atender`, opcionais: [] });
    expect(tela.modo).toBe('mais');
    expect(tela.novas.map((p: any) => [p.id, p.noBotao])).toEqual([['marketing.plano.atender', true]]);
    expect(tela.botoes.autorizar).toBe('Liberar os pedidos de plano');
    expect(permissoes).toEqual(['pedidos.ler', 'cupons.ler', 'marketing.plano.atender']);
  });

  it('sem a permissão, as três rotas recusam com o código próprio (403 permissao-retirada) e nada muda', async () => {
    const id = randomUUID();
    for (const [caminho, o] of [
      [LISTA, {}],
      [`${LISTA}/${id}`, {}],
      [`${LISTA}/${id}/resposta`, { corpo: { situacao: 'ja_havia' } }],
    ] as const) {
      const r = await liame(ligacaoB, caminho, o as any);
      expect([caminho, r.status, r.c?.type]).toEqual([caminho, 403, `${BASE_TIPO_PROBLEMA}permissao-retirada`]);
    }
    // As outras leituras da mesma ligação seguem.
    expect((await chamar('/integracao/loja', { token: dmsId.emitir(), ligacao: ligacaoB })).status).toBe(200);
  });

  // ───────────────────────────── o Mister pede ─────────────────────────────

  it('o Mister pede: só o presidente, só com a marca e com o acesso liberado; o pedido leva só os campos', async () => {
    await resumoComPlano(A, '2027-01-11', '2027-02-10');
    const aviso = await avisoAcabando(A);
    const gerente = await pessoa(A.tenant, 'Gil Gerente', 'gerente');

    // O gerente: a régua do nível (D-PC-97), sem gravar nada.
    expect(await mister.tocou(`pla:i:${aviso}`, quem(gerente))).toBe(true);
    expect(ultimaPara(gerente)?.texto).toBe(T.soPresidente);
    // A marca desligada: nada.
    delete process.env.MISTER_PEDIDO_DE_PLANO;
    expect(await mister.tocou(`pla:i:${aviso}`, quem(A.pres))).toBe(true);
    expect(ultimaPara(A.pres)?.texto).toBe(T.desligado);
    process.env.MISTER_PEDIDO_DE_PLANO = '1';
    expect(await pedidos(A)).toEqual([]);
    // O botão de outra empresa: não acha (nunca o aviso de outra).
    expect(await mister.tocou(`pla:i:${aviso}`, quem(C.pres))).toBe(false);

    expect(await mister.tocou(`pla:i:${aviso}`, quem(A.pres))).toBe(true);
    expect(ultimaPara(A.pres)?.texto).toBe(
      'Pedi um igual ao Liame: de 11/02 a 13/03, 7 postagens (4 Reels, 3 carrosséis). O Liame está montando, e eu aviso quando ficar pronto. Nada é publicado sem você aprovar lá.',
    );
    const [p] = await pedidos(A);
    expect(p).toMatchObject({
      unidade_id: A.loja,
      cliente: 'liame',
      pedido_por: A.pres.id,
      nome_de_quem_pediu: 'Carla',
      aviso_id: aviso,
      formatos: [{ formato: 'reels', quantidade: 4 }, { formato: 'carrossel', quantidade: 3 }],
      objetivo: 'engajamento',
      produto_destaque: 'Hambúrguer da casa',
      situacao: 'aguardando',
    });
    const [dias] = await q(`select to_char(periodo_de, 'YYYY-MM-DD') as de, to_char(periodo_ate, 'YYYY-MM-DD') as ate from marketing_pedido_plano where id = $1`, [p.id]);
    expect(dias).toEqual({ de: '2027-02-11', ate: '2027-03-13' });
    expect(new Date(p.vence_em).getTime() - new Date(p.criado_em).getTime()).toBeGreaterThan(59 * 60_000);
    expect(registros.some((x) => x.acao === 'mister.pedido_plano.criado' && x.entidadeId === p.id)).toBe(true);
  });

  it('o segundo toque não vira dois planos: "já há um pedido em andamento" (o índice único, V24)', async () => {
    const aviso = await avisoAcabando(A);
    expect(await mister.tocou(`pla:i:${aviso}`, quem(A.pres))).toBe(true);
    expect(ultimaPara(A.pres)?.texto).toMatch(/^Já há um pedido de plano em andamento: Carla pediu às \d{2}:\d{2}, de 11\/02 a 13\/03\./);
    expect(await pedidos(A)).toHaveLength(1);
  });

  it('a loja sem a permissão: o Mister não pede e diz como liberar', async () => {
    await resumoComPlano(B, '2027-01-11', '2027-02-10');
    const r = await mister.pedir({ tenantId: B.tenant, unidadeId: B.loja, colaboradorId: B.pres.id });
    expect(r).toEqual({ criado: false, texto: T.naoLiberado });
    expect(await pedidos(B)).toEqual([]);
  });

  // Os agentes do hub (fase 3): o Mister parado naquela loja não pede nada ao Liame, e no WhatsApp não fala. Na outra loja, segue.
  it('com o Mister parado na loja, o toque não pede nada e ele não fala; a loja que não parou segue; quando volta, nada sai atrasado', async () => {
    await resumoComPlano(C, '2027-01-11', '2027-02-10');
    const aviso = await avisoAcabando(C);
    const agentes = new AgentesService(db);
    (mister as any).travas = { misterParado: (o: any) => agentes.parado('mister', o), pedirVez: async () => ({ pode: true }) };
    try {
      agentes.doHub()!.aoLerLista({ versao: 1, itens: [{ nivel: 'agente', produto: 'regem', alvo: 'mister', loja: C.loja }] } as any);
      const antes = enviadas.length;
      expect(await mister.tocou(`pla:i:${aviso}`, quem(C.pres))).toBe(true);
      expect(await mister.pedir({ tenantId: C.tenant, unidadeId: C.loja, colaboradorId: C.pres.id })).toMatchObject({ criado: false, parado: true });
      expect(await pedidos(C)).toEqual([]);
      expect(enviadas).toHaveLength(antes);
      // A loja da empresa A não parou: a resposta de sempre ("já há um pedido em andamento").
      expect(await mister.pedir({ tenantId: A.tenant, unidadeId: A.loja, colaboradorId: A.pres.id })).toMatchObject({ criado: false, texto: expect.stringMatching(/^Já há um pedido/) });
      agentes.doHub()!.aoLerLista({ versao: 2, itens: [] } as any);
      await mister.rotina(C.tenant);
      expect(await pedidos(C)).toEqual([]);
      expect(enviadas).toHaveLength(antes);
    } finally {
      (mister as any).travas = undefined;
    }
  });

  // ───────────────────────────── o aviso ao Liame ─────────────────────────────

  it('o aviso: sem endereço registrado, fica para depois; registrado, sai assinado, só gatilho, uma vez', async () => {
    const [p] = await pedidos(A);
    expect(await porta.avisarDevidos(A.tenant)).toBe(0);
    const [depois] = await q(`select aviso_proximo_em > now() + interval '4 minutes' as adiado, aviso_enviado_em from marketing_pedido_plano where id = $1`, [p.id]);
    expect(depois).toEqual({ adiado: true, aviso_enviado_em: null });

    const reg = await liame(ligacaoA, '/integracao/webhook', { metodo: 'PUT', corpo: { url: `${baseReceptor}conexao-a`, segredo: SEGREDO_A } });
    expect(reg.status).toBe(200);
    await q(`update marketing_pedido_plano set aviso_proximo_em = now() where id = $1`, [p.id]);
    expect(await porta.avisarDevidos(A.tenant)).toBe(1);
    const chegou = recebidos.filter((r) => r.caminho === '/v1/inbox/regem/conexao-a');
    expect(chegou).toHaveLength(1);
    expect(JSON.parse(chegou[0].corpo)).toEqual({ tipo: 'marketing.plano.pedido', id: p.id, loja_id: A.loja });
    expect(chegou[0].cabecalhos['webhook-id']).toBe(`pedido-plano-${p.id}`);
    expect(assinaturaConfere(chegou[0], SEGREDO_A)).toBe(true);
    expect(await porta.avisarDevidos(A.tenant)).toBe(0);
    const [feito] = await q(`select aviso_proximo_em, aviso_enviado_em is not null as enviado, aviso_ultimo_http from marketing_pedido_plano where id = $1`, [p.id]);
    expect(feito).toEqual({ aviso_proximo_em: null, enviado: true, aviso_ultimo_http: 202 });
  });

  it('a porta do Liame recusou o aviso (403, 409, 422): conta como recusa do Mister naquela loja; fora do ar, não', async () => {
    const [p] = await pedidos(A);
    const agentes = new AgentesService(db);
    const recusa = jest.spyOn(agentes, 'recusa');
    (porta as any).agentes = agentes;
    try {
      for (const [status, vezes] of [[403, 1], [409, 2], [422, 3], [503, 3], [202, 3]] as const) {
        statusDoReceptor = status;
        await q(`update marketing_pedido_plano set aviso_proximo_em = now() where id = $1`, [p.id]);
        expect(await porta.avisarDevidos(A.tenant)).toBe(status === 202 ? 1 : 0);
        expect(recusa).toHaveBeenCalledTimes(vezes);
      }
      expect(recusa).toHaveBeenLastCalledWith('mister', { tenantId: A.tenant, unidadeId: A.loja });
      expect(agentes.doHub()!.relatorio().numeros.find((n) => n.agente === 'mister')).toMatchObject({ loja: A.loja, recusas: 3 });
    } finally {
      statusDoReceptor = 202;
      (porta as any).agentes = undefined;
    }
  });

  // ───────────────────────────── a lista e a busca ─────────────────────────────

  it('a lista traz o aberto da loja (só os campos) e não marca; a busca marca "buscado" uma vez e dá mais 1 hora', async () => {
    const [p] = await pedidos(A);
    const lista = await liame(ligacaoA, LISTA);
    expect(lista.status).toBe(200);
    expect(lista.c.pedidos).toHaveLength(1);
    expect(lista.c.pedidos[0]).toEqual({
      id: p.id,
      loja_id: A.loja,
      situacao: 'aguardando',
      pedido_em: expect.stringMatching(/Z$/),
      vence_em: expect.stringMatching(/Z$/),
      buscado_em: null,
      pedido_por: { nome: 'Carla' },
      periodo: { inicio: '2027-02-11', fim: '2027-03-13' },
      formatos: [{ formato: 'reels', quantidade: 4 }, { formato: 'carrossel', quantidade: 3 }],
      objetivo: 'engajamento',
      produto_destaque: 'Hambúrguer da casa',
    });
    expect(JSON.stringify(lista.c)).not.toContain(A.pres.id);
    expect((await pedidos(A))[0].buscado_em).toBeNull();

    // O prazo encurtado (o Liame demorou 50 min para buscar): a busca dá mais 1 hora a partir de agora.
    await q(`update marketing_pedido_plano set vence_em = now() + interval '10 minutes' where id = $1`, [p.id]);
    const um = await liame(ligacaoA, `${LISTA}/${p.id}`);
    expect(um.status).toBe(200);
    expect(um.c).toMatchObject({ id: p.id, situacao: 'buscado', buscado_em: expect.stringMatching(/Z$/) });
    expect(new Date(um.c.vence_em).getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    const dois = await liame(ligacaoA, `${LISTA}/${p.id}`);
    expect([dois.status, dois.c.buscado_em, dois.c.vence_em]).toEqual([200, um.c.buscado_em, um.c.vence_em]);
  });

  it('o pedido de outra loja não se acha (404, sem dizer que existe — V75); o número torto também', async () => {
    const [p] = await pedidos(A);
    for (const caminho of [`${LISTA}/${p.id}`, `${LISTA}/nao-e-um-numero`]) {
      const r = await liame(ligacaoC, caminho);
      expect([r.status, r.c?.type]).toEqual([404, `${BASE_TIPO_PROBLEMA}pedido-nao-encontrado`]);
    }
    const r = await liame(ligacaoC, `${LISTA}/${p.id}/resposta`, { corpo: { situacao: 'ja_havia' } });
    expect(r.status).toBe(404);
    expect((await liame(ligacaoC, LISTA)).c).toEqual({ pedidos: [] });
  });

  // ───────────────────────────── a resposta ─────────────────────────────

  const PRONTO = {
    situacao: 'pronto',
    plano: { inicio: '2027-02-11', fim: '2027-03-13', postagens: 7, custo_usd: 0.42, fotos_faltando: 2, decidir_ate: '2027-02-09', link: LINK },
  };

  it('a resposta fora do formato é recusada antes de gravar (422 e 413), com o motivo', async () => {
    const [p] = await pedidos(A);
    const caminho = `${LISTA}/${p.id}/resposta`;
    const fora = [
      { ...PRONTO, extra: 1 },
      { situacao: 'nao_deu' },
      { situacao: 'nao_deu', motivo: 'deu ruim' },
      { situacao: 'pronto' },
      { ...PRONTO, plano: { ...PRONTO.plano, link: 'https://exemplo.invalid/plano' } },
      { ...PRONTO, plano: { ...PRONTO.plano, decidir_ate: '2027-02-30' } },
      { situacao: 'pronto', plano: PRONTO.plano, quem_pediu: 'Bia' },
    ];
    for (const corpo of fora) {
      const r = await liame(ligacaoA, caminho, { corpo });
      expect([JSON.stringify(corpo), r.status, r.c?.type]).toEqual([JSON.stringify(corpo), 422, `${BASE_TIPO_PROBLEMA}formato-invalido`]);
    }
    const grande = await liame(ligacaoA, caminho, { cru: JSON.stringify({ situacao: 'ja_havia', quem_pediu: 'x'.repeat(9000) }) });
    expect(grande.status).toBe(413);
    expect((await pedidos(A))[0].situacao).toBe('buscado');
  });

  it('o pronto grava a resposta conferida e o dia de decidir às 9h da loja; a repetição igual devolve o mesmo; outra é 409', async () => {
    const [p] = await pedidos(A);
    const caminho = `${LISTA}/${p.id}/resposta`;
    const r = await liame(ligacaoA, caminho, { corpo: PRONTO });
    expect(r.status).toBe(200);
    expect(r.repetido).toBe(false);
    expect(r.c).toEqual({ id: p.id, situacao: 'pronto', respondido_em: expect.stringMatching(/Z$/) });
    const [g] = await pedidos(A);
    expect(g).toMatchObject({ situacao: 'pronto', motivo: null, resposta: { situacao: 'pronto', plano: PRONTO.plano, quem_pediu: null } });
    expect(new Date(g.decidir_em).toISOString()).toBe('2027-02-09T12:00:00.000Z');
    expect(registros.some((x) => x.acao === 'integracao.pedido_plano_respondido' && x.entidadeId === p.id)).toBe(true);

    const de_novo = await liame(ligacaoA, caminho, { cru: JSON.stringify({ plano: PRONTO.plano, situacao: 'pronto' }) });
    expect([de_novo.status, de_novo.repetido, de_novo.c]).toEqual([200, true, r.c]);
    const outra = await liame(ligacaoA, caminho, { corpo: { situacao: 'nao_deu', motivo: 'outro' } });
    expect([outra.status, outra.c.type]).toEqual([409, `${BASE_TIPO_PROBLEMA}resposta-em-conflito`]);
    // A lista não traz mais o respondido; a busca o devolve como está.
    expect((await liame(ligacaoA, LISTA)).c).toEqual({ pedidos: [] });
    expect((await liame(ligacaoA, `${LISTA}/${p.id}`)).c.situacao).toBe('pronto');
  });

  // ───────────────────────────── o desfecho, só a quem pediu ─────────────────────────────

  it('o desfecho vai SÓ a quem pediu (D-PC-102), uma vez, com a régua de agora', async () => {
    const outro = await pessoa(A.tenant, 'Dora Presidente', 'presidente');
    const antes = enviadas.length;
    expect(await mister.contarDesfechos(A.tenant)).toBe(1);
    const novas = enviadas.slice(antes);
    expect(novas.map((m) => m.para)).toEqual([A.pres.telefone]);
    expect(novas[0].texto).toBe(`O plano novo está pronto: 7 postagens, de 11/02 a 13/03. Custou US$ 0,42.\n\nFaltam 2 fotos. Você vê e aprova no Liame: ${LINK}`);
    expect(novas.some((m) => m.para === outro.telefone)).toBe(false);
    expect(await mister.contarDesfechos(A.tenant)).toBe(0);
    expect((await pedidos(A))[0]).toMatchObject({ contado_por: 'whatsapp' });
    // "Para você": o cartão é só de quem pediu.
    expect((await lerPedidosDaPessoa(db, A.tenant, A.pres.id, [A.loja])).map((x) => x.situacao)).toEqual(['pronto']);
    expect(await lerPedidosDaPessoa(db, A.tenant, outro.id, [A.loja])).toEqual([]);
    expect(await lerPedidosDaPessoa(db, A.tenant, A.pres.id, [B.loja])).toEqual([]);
  });

  it('o lembrete do dia de decidir: antes das 9h da loja ninguém o pega; no dia, uma vez; o aprovado e o dia passado só saem da fila', async () => {
    const [p] = await pedidos(A);
    const antes = enviadas.length;
    // 08:00 de São Paulo: ainda não chegou (o índice não o traz, nada se marca).
    expect(await mister.lembrarNoDiaDeDecidir(A.tenant, new Date('2027-02-09T11:00:00Z'))).toBe(0);
    expect((await pedidos(A))[0].lembrete_em).toBeNull();
    // 10:00: sai, uma vez.
    expect(await mister.lembrarNoDiaDeDecidir(A.tenant, new Date('2027-02-09T13:00:00Z'))).toBe(1);
    expect(await mister.lembrarNoDiaDeDecidir(A.tenant, new Date('2027-02-09T13:05:00Z'))).toBe(0);
    expect(enviadas.slice(antes)).toEqual([
      {
        para: A.pres.telefone,
        texto: `Hoje é o dia de decidir o plano novo (de 11/02 a 13/03): ele ainda espera a sua aprovação no Liame. Sem aprovação, nada é publicado.\n\n${LINK}`,
        botoes: [],
      },
    ]);

    // O aprovado (o resumo mais novo já mostra o plano novo como o de agora): marca e não manda.
    await q(`update marketing_pedido_plano set lembrete_em = null where id = $1`, [p.id]);
    await resumoComPlano(A, '2027-02-11', '2027-03-13', 0);
    expect(await mister.lembrarNoDiaDeDecidir(A.tenant, new Date('2027-02-09T13:00:00Z'))).toBe(0);
    expect((await pedidos(A))[0].lembrete_em).not.toBeNull();
    // O dia que passou sem lembrete: marca e não manda (nunca um lembrete atrasado).
    await q(`update marketing_pedido_plano set lembrete_em = null where id = $1`, [p.id]);
    await q(`delete from marketing_resumo where tenant_id = $1 and referencia = '2027-02-11'`, [A.tenant]);
    expect(await mister.lembrarNoDiaDeDecidir(A.tenant, new Date('2027-02-10T13:00:00Z'))).toBe(0);
    expect((await pedidos(A))[0].lembrete_em).not.toBeNull();
    expect(enviadas.length).toBe(antes + 1);
  });

  // ───────────────────────────── não deu, lembrar amanhã, deixar para lá ─────────────────────────────

  it('o "não deu": a frase do Regem e os botões; "Lembrar amanhã" volta uma vez; "Deixar para lá" encerra; outro presidente não mexe', async () => {
    const r = await mister.pedir({ tenantId: A.tenant, unidadeId: A.loja, colaboradorId: A.pres.id });
    expect(r.criado).toBe(true);
    const resposta = await liame(ligacaoA, `${LISTA}/${r.id}/resposta`, { corpo: { situacao: 'nao_deu', motivo: 'limite_do_mes' } });
    expect(resposta.status).toBe(200);
    expect(await mister.contarDesfechos(A.tenant)).toBe(1);
    const msg = ultimaPara(A.pres)!;
    expect(msg.texto).toContain('O plano não ficou pronto: o limite de pedidos do mês no Liame acabou.');
    expect(msg.botoes.map((b) => [b.id, b.titulo])).toEqual([
      [`pla:n:${r.id}`, 'Pedir de novo'],
      [`pla:l:${r.id}`, 'Lembrar amanhã'],
      [`pla:nao:${r.id}`, 'Deixar para lá'],
    ]);

    // Outro presidente da mesma empresa não responde pelo pedido dela (D-PC-102).
    const outro = await pessoa(A.tenant, 'Eva Presidente', 'presidente');
    expect(await mister.tocou(`pla:nao:${r.id}`, quem(outro))).toBe(false);

    expect(await mister.tocou(`pla:l:${r.id}`, quem(A.pres))).toBe(true);
    expect(ultimaPara(A.pres)?.texto).toMatch(/^Combinado: eu lembro amanhã, .+, às 9h\.$/);
    const [marcado] = await q(`select lembrar_em > now() as depois from marketing_pedido_plano where id = $1`, [r.id]);
    expect(marcado.depois).toBe(true);
    await q(`update marketing_pedido_plano set lembrar_em = now() - interval '1 second' where id = $1`, [r.id]);
    expect(await mister.lembrarAmanha(A.tenant)).toBe(1);
    expect(ultimaPara(A.pres)?.texto).toBe('Ontem o plano novo não ficou pronto. Quer pedir de novo?');
    expect(await mister.lembrarAmanha(A.tenant)).toBe(0);

    expect(await mister.tocou(`pla:nao:${r.id}`, quem(A.pres))).toBe(true);
    expect(ultimaPara(A.pres)?.texto).toBe(T.deixado);
    const [fim] = await q(`select encerrado_em is not null as encerrado from marketing_pedido_plano where id = $1`, [r.id]);
    expect(fim.encerrado).toBe(true);
    expect(await mister.tocou(`pla:n:${r.id}`, quem(A.pres))).toBe(true);
    expect(ultimaPara(A.pres)?.texto).toBe(T.naoAchei);
  });

  // ───────────────────────────── o prazo ─────────────────────────────

  it('o vencido: a busca dá 410, a resposta 409, o Mister conta e oferece pedir de novo — com os mesmos campos', async () => {
    const r = await mister.pedir({ tenantId: A.tenant, unidadeId: A.loja, colaboradorId: A.pres.id });
    expect(r.criado).toBe(true);
    await q(`update marketing_pedido_plano set vence_em = now() - interval '1 second' where id = $1`, [r.id]);
    expect(await porta.vencer(A.tenant)).toBe(1);
    expect(await porta.vencer(A.tenant)).toBe(0);
    const busca = await liame(ligacaoA, `${LISTA}/${r.id}`);
    expect([busca.status, busca.c.type]).toEqual([410, `${BASE_TIPO_PROBLEMA}pedido-vencido`]);
    const tarde = await liame(ligacaoA, `${LISTA}/${r.id}/resposta`, { corpo: { situacao: 'ja_havia' } });
    expect([tarde.status, tarde.c.type]).toEqual([409, `${BASE_TIPO_PROBLEMA}pedido-vencido`]);

    expect(await mister.contarDesfechos(A.tenant)).toBe(1);
    const msg = ultimaPara(A.pres)!;
    expect(msg.texto).toMatch(/^O Liame não respondeu na última hora, e eu cancelei o pedido do plano/);
    expect(msg.botoes.map((b) => b.titulo)).toEqual(['Pedir de novo', 'Lembrar amanhã']);

    expect(await mister.tocou(`pla:n:${r.id}`, quem(A.pres))).toBe(true);
    const todos = await pedidos(A);
    const novo = todos[todos.length - 1];
    const velho = todos.find((x: any) => x.id === r.id);
    expect(novo).toMatchObject({ situacao: 'aguardando', pedido_por: A.pres.id });
    expect(novo.id).not.toBe(r.id);
    expect(novo.formatos).toEqual(velho.formatos);
    expect(velho.encerrado_em).not.toBeNull();
  });

  // ───────────────────────────── "Parar de receber" ─────────────────────────────

  it('"Parar os pedidos de plano": tira só esta permissão; a porta recusa, o Mister não pede e não diz "ficou pronto"', async () => {
    const acesso = await acessoDa(A);
    const [aberto] = (await pedidos(A)).filter((x: any) => x.situacao === 'aguardando');
    // Aplicativos conectados: o "Envia ao Regem" mostra que o Liame atende os pedidos de plano.
    const naLista = async () => {
      const r = await chamar('/aplicativos-conectados', { quem: A.pres });
      expect(r.status).toBe(200);
      const l: any = await r.json();
      return l.aplicativos.find((a: any) => a.cliente === 'liame').acessos.find((y: any) => y.id === acesso);
    };
    expect((await naLista()).envia).toMatchObject({ pedidosDePlano: true });
    const parar = await chamar(`/aplicativos-conectados/${acesso}/parar-de-receber`, { quem: A.pres, corpo: { permissao: 'marketing.plano.atender' } });
    expect(parar.status).toBe(200);
    const c: any = await parar.json();
    expect([c.ok, c.jaRetirada, [...c.escopos].sort()]).toEqual([true, false, ['cupons.ler', 'marketing.resumo.enviar', 'pedidos.ler']]);
    expect(registros.some((x) => x.acao === 'integracao.permissao_retirada' && x.detalhe.permissao === 'marketing.plano.atender')).toBe(true);

    expect((await liame(ligacaoA, LISTA)).status).toBe(403);
    expect(await mister.liberado(A.tenant, A.loja)).toBe(false);
    expect((await mister.pedir({ tenantId: A.tenant, unidadeId: A.loja, colaboradorId: A.pres.id })).texto).toBe(T.naoLiberado);

    // O pedido que já esperava e fica "pronto" (gravado à mão, como se o Liame respondesse antes de perder o acesso): o Mister
    // não o conta, porque o acesso já não tem a permissão (a régua de agora).
    await q(
      `update marketing_pedido_plano set situacao = 'pronto', resposta = '{"situacao":"pronto","plano":null}'::jsonb, resposta_hash = $2,
              respondido_em = now(), fechado_em = now() where id = $1`,
      [aberto.id, 'a'.repeat(64)],
    );
    const antes = enviadas.length;
    expect(await mister.contarDesfechos(A.tenant)).toBe(0);
    expect(enviadas.length).toBe(antes);
    expect((await q(`select contado_por from marketing_pedido_plano where id = $1`, [aberto.id]))[0].contado_por).toBe('ninguem');

    // Aplicativos conectados: o "Envia ao Regem" sem os pedidos de plano (o resumo continua).
    const depois = await naLista();
    expect(depois.envia?.pedidosDePlano).toBeUndefined();
    expect(depois.envia?.resumo).toBeDefined();
  });

  it('a guarda: apaga só o de mais de 13 meses, só da empresa da rotina (V32)', async () => {
    await q(`update marketing_pedido_plano set criado_em = now() - interval '14 months' where tenant_id = $1 and situacao = 'pronto'`, [A.tenant]);
    // Um velho da outra empresa: a rotina do teste é só da empresa A.
    await q(
      `insert into marketing_pedido_plano (tenant_id, unidade_id, cliente, pedido_por, nome_de_quem_pediu, periodo_de, periodo_ate, formatos,
                                          situacao, criado_em, vence_em, fechado_em)
       values ($1, $2, 'liame', $3, 'Rita', '2025-01-01', '2025-01-31', '[{"formato":"reels","quantidade":2}]'::jsonb,
               'vencido', now() - interval '14 months', now() - interval '14 months', now() - interval '14 months')`,
      [C.tenant, C.loja, C.pres.id],
    );
    const ficam = (await pedidos(A)).filter((x: any) => x.situacao !== 'pronto').length;
    expect(ficam).toBeGreaterThan(0);
    expect(await porta.limpar(A.tenant)).toBe(2);
    expect((await pedidos(A)).map((x: any) => x.situacao).sort()).toEqual(['nao_deu', 'vencido']);
    expect(await pedidos(C)).toHaveLength(1);
  });
});
