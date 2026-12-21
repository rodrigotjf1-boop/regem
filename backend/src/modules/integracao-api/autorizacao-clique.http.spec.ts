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
import { Global, INestApplication, Module } from '@nestjs/common';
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
import { ClienteDmsId, ClienteHub, type ItemDeParada } from '../../dms/integracao-dms';
import { AutorizacaoLojaModule } from './autorizacao-loja.module';
import { AUTORIZACAO_LOJA } from './escopos';
import { HubDmsService } from './hub-dms.service';
import { IntegracaoTokenService } from './integracao-token.service';
import { ROTAS_FORA_DO_PREFIXO } from './ligacao.regras';
import { BASE_TIPO_PROBLEMA } from './problema';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AUTORIZAÇÃO POR CLIQUE (Hub DMS, F3, parte C; mig 336) — contra o Postgres real e por HTTP de verdade (Nest com os
// guards globais de produção: limite por IP e CloudOnly). O lado do aplicativo vem com o token de um DMS ID de mentira
// que assina de verdade (ES384, como o `dms-id.http.spec`); o lado do presidente, com a sessão do Regem (JWT, como o
// `autorizacao-loja.http.spec`). Os casos espelham os do RegemCast (`autorizacao.pg.spec`, B1), com o que é do Regem:
// o presidente, a senha bcrypt, as lojas e uma ligação por loja.
//
// As tabelas da integração são só da NUVEM e o banco do CI é o de uma loja: a 295, a 303, a 329 e a 336 vêm das
// migrations de verdade, num schema só deste teste, sem as chaves estrangeiras para `empresa`/`unidade` compartilhadas
// (LIC-088, ERR-109). A auditoria é de mentira, mas grava numa cópia do `audit_log` no schema do teste: é de lá que
// "Aplicativos conectados" lê o histórico.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('autorizacao-clique.http.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

const MIGS = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');
const mig = (n: string) => readFileSync(join(MIGS, n), 'utf8');
const semFkCompartilhada = (s: string) =>
  s.replace(/\s+references\s+(empresa|unidade)\s*\(\s*id\s*\)(\s+on\s+delete\s+cascade)?/gi, '');

// Identificadores visivelmente fictícios: o repositório é público.
const APP_LIAME = 'aplicativo-liame-de-teste';
const APP_FAROL = 'aplicativo-farol-de-teste';
// O Farol (F6 do hub, 15/11): as três leituras da página de 01/10, com o endereço de volta dela (o console dele).
const VOLTA_FAROL = 'https://farol.teste/api/regem/retorno';
const LEITURAS_DO_FAROL = 'catalogo.ler fichas.ler producao.ler';
// O GoGeM (F6, 15/11): o totem também usa o clique — fica na lista da porta sem teste próprio aqui (ver credencial-totem.spec).
const APP_GOGEM = 'aplicativo-gogem-de-teste';
const VOLTA_GOGEM = 'https://gogem.teste/integracoes/regem/volta';
const TOTEM = 'totem.catalogo.ler totem.produtos.pausar totem.vendas.lancar';
const APP_FORA = 'aplicativo-fora-da-lista';
// O RegemCast (F6 do hub, 15/11): o clique da EMPRESA INTEIRA, com o endereço de volta da ficha dele.
const APP_REGEMCAST = 'aplicativo-regemcast-de-teste';
const VOLTA_REGEMCAST = 'https://cast.teste/integracoes/regem/volta';
const LEITURAS_DO_REGEMCAST = 'pedidos.ler clientes.ler clientes.telefone.ler vendas.99food.ler';
// O Orzuni (F6 do hub): só o clique, com o endereço de volta da ficha dele e as duas leituras do cardápio.
// O RegeMBoard (F6, 15/11; mig 429): o menu nas TVs, loja por loja, só leitura — o catálogo e o que está esgotado.
const APP_REGEMBOARD = 'aplicativo-regemboard-de-teste';
const VOLTA_REGEMBOARD = 'https://board.teste/integracoes/regem/volta';
const DISPONIBILIDADE = 'catalogo.ler catalogo.disponibilidade.ler';
const APP_ORZUNI = 'aplicativo-orzuni-de-teste';
const VOLTA_ORZUNI = 'https://orzuni.teste/importar/volta';
const LEITURAS_DO_ORZUNI = 'catalogo.ler catalogo.ifood.ler';
const KID = 'chave-de-teste';
const VOLTA = 'https://liame.teste/v1/oauth/callback';
const SENHA = 'senha-certa-do-teste';
const FORMATO_LIGACAO = /^dms_lg_regem_[A-Za-z0-9_-]{43}_[A-Za-z0-9_-]{6}$/;
const TODAS = 'pedidos.ler clientes.anonimizacao.ler cupons.ler cupons.uso.ler custos.ler cupons.criar clientes.telefone.ler';

type DmsIdFalso = { servidor: Server; emissor: string; emitir(o?: { aplicativo?: string; destino?: string; permissoes?: string }): string };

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
      const aplicativo = o.aplicativo ?? APP_LIAME;
      const corpo = b64({
        iss: emissor,
        aud: o.destino ?? recurso(),
        sub: aplicativo,
        client_id: aplicativo,
        scope: o.permissoes ?? TODAS,
        iat: agora,
        exp: agora + 3600,
        jti: randomUUID(),
      });
      const assinatura = sign('sha384', Buffer.from(`${cabeca}.${corpo}`), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
      return `${cabeca}.${corpo}.${assinatura}`;
    },
  };
}

const esperarAte = async (cond: () => boolean | Promise<boolean>, ms = 5_000) => {
  const ate = Date.now() + ms;
  while (Date.now() < ate) {
    if (await cond()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

/**
 * Quantas sessões estão presas, direta ou indiretamente (uma atrás da outra), atrás da conexão de pid `$1` (a que o
 * teste segura). No CI, os arquivos de teste rodam em paralelo no MESMO banco: contar "qualquer espera de trava do
 * banco" pegava a espera de outro teste e soltava a trava antes de a chamada deste chegar nela (ERR-298).
 */
const SQL_PRESOS_POR = `with recursive presos as (
    select pid from pg_stat_activity where $1::int = any(pg_blocking_pids(pid))
    union
    select a.pid from pg_stat_activity a join presos p on p.pid = any(pg_blocking_pids(a.pid))
  ) select count(*)::int as n from presos`;

/** Um CNPJ fictício: a raiz inventada, a filial e dígitos verificadores que não conferem. */
const cnpjFicticio = (raiz: string, filial = '0001') => `${raiz}${filial}00`;
const raizNova = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));

descrever('autorização por clique (Hub DMS, F3, parte C)', () => {
  const SCHEMA = `teste_clique_${process.pid}_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public`, max: 8 });
  const db = drizzle(pool) as any;
  const registros: any[] = [];
  const auditoria = {
    registrar: async (e: any) => {
      registros.push(e);
      await pool
        .query(
          `insert into audit_log (tenant_id, unidade_id, actor_tipo, actor_id, actor_perfil, tipo, acao, entidade_tipo, entidade_id, detalhe, origem)
           values ($1, $2, coalesce($3, 'usuario'), $4, $5, $6, $7, $8, $9, $10, coalesce($11, 'web'))`,
          [e.tenantId, e.unidadeId ?? null, e.atorTipo ?? null, e.atorId ?? null, e.atorPerfil ?? null, e.tipo ?? null, e.acao, e.entidadeTipo ?? null, e.entidadeId ?? null, e.detalhe ? JSON.stringify(e.detalhe) : null, e.origem ?? null],
        )
        .catch(() => {});
    },
  } as unknown as AuditoriaService;
  const tokensSvc = new IntegracaoTokenService(db, auditoria);
  const empresas: string[] = [];
  const segredos: string[] = []; // todo número, código e segredo em claro deste teste — nenhum pode estar no banco
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const dist = { sub: randomUUID(), nome: 'Diretoria Teste', perfil: 'diretoria' };
  const email = enviarEmail as unknown as jest.Mock;
  const ENV = [
    'EDGE_MODE', 'TRUST_CLOUDFLARE', 'CARDAPIO_PUBLIC_URL', 'APP_URL', 'ACEITAR_INTEGRACOES',
    'DMS_ID_LIGADO', 'DMS_ID_EMISSOR', 'DMS_ID_RECURSO', 'DMS_ID_APLICATIVOS',
    'AUTORIZACAO_POR_CLIQUE', 'AUTORIZACAO_DMS_RAZAO_SOCIAL', 'AUTORIZACAO_DMS_CNPJ',
    AUTORIZACAO_LOJA.liame.envRedirect, AUTORIZACAO_LOJA.liame.envSegredo, 'INTEGRACAO_ORZUNI_REDIRECT_URIS', 'INTEGRACAO_REGEMCAST_REDIRECT_URIS', 'INTEGRACAO_GOGEM_REDIRECT_URIS',
    'INTEGRACAO_REGEMBOARD_REDIRECT_URIS',
    AUTORIZACAO_LOJA.farol.envRedirect,
  ];
  const original: Record<string, string | undefined> = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  let app: INestApplication;
  let origem = '';
  let jwt: JwtService;
  let dmsId: DmsIdFalso;
  let hub: HubDmsService;
  let ip = 0;

  @Global()
  @Module({
    imports: [JwtModule.register({ secret: 'segredo-so-deste-teste', signOptions: { expiresIn: '1h' } })],
    providers: [{ provide: DRIZZLE, useValue: db }, { provide: AuditoriaService, useValue: auditoria }, JwtAuthGuard, RolesGuard],
    exports: [DRIZZLE, AuditoriaService, JwtModule, JwtAuthGuard, RolesGuard],
  })
  class InfraTeste {}

  @Module({
    imports: [InfraTeste, ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }]), AutorizacaoLojaModule],
    providers: [
      { provide: APP_GUARD, useClass: CfThrottlerGuard },
      { provide: APP_GUARD, useClass: CloudOnlyGuard },
    ],
  })
  class AppTeste {}

  type Pessoa = { id: string; tenant: string; nome: string; cat: string };
  const sessao = (p: Pessoa) => jwt.sign({ sub: p.id, tenant: p.tenant, cat: p.cat, nome: p.nome });

  /** Uma chamada. `quem`: a sessão do Regem; `token`: o do DMS ID; `ligacao`: o `DMS-Ligacao`; `form`: corpo em formulário. */
  const chamar = (
    caminho: string,
    o: { quem?: Pessoa; token?: string | null; ligacao?: string; corpo?: any; form?: boolean; ip?: string } = {},
  ) =>
    fetch(`${origem}/api/v1${caminho}`, {
      method: o.corpo === undefined ? 'GET' : 'POST',
      headers: {
        'cf-connecting-ip': o.ip ?? `10.7.${Math.floor(++ip / 250)}.${ip % 250}`,
        ...(o.corpo === undefined ? {} : { 'content-type': o.form ? 'application/x-www-form-urlencoded' : 'application/json' }),
        ...(o.quem ? { authorization: `Bearer ${sessao(o.quem)}` } : o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(o.ligacao ? { 'DMS-Ligacao': o.ligacao } : {}),
      },
      body: o.corpo === undefined ? undefined : o.form ? new URLSearchParams(o.corpo).toString() : JSON.stringify(o.corpo),
    });

  async function empresa(nome: string, lojas: string[], raiz = raizNova()) {
    const [e] = await q(`insert into empresa (nome, cnpj) values ($1, $2) returning id, nome`, [`${nome} ${randomUUID().slice(0, 6)}`, cnpjFicticio(raiz)]);
    empresas.push(e.id);
    const ids: string[] = [];
    for (const [i, l] of lojas.entries()) {
      const [u] = await q(
        `insert into unidade (tenant_id, nome, tipo, created_at) values ($1, $2, $3, now() - make_interval(mins => $4)) returning id`,
        [e.id, l, i === 0 ? 'matriz' : 'filial', 100 - i],
      );
      ids.push(u.id);
    }
    return { tenant: e.id as string, nome: e.nome as string, lojas: ids, raiz };
  }
  type Emp = Awaited<ReturnType<typeof empresa>>;

  async function pessoa(tenant: string, nome: string, cat: string, o: { perfilId?: string | null; email?: string | null } = {}): Promise<Pessoa> {
    const [f] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [tenant, `${nome} (função)`, cat]);
    const [c] = await q(
      `insert into colaborador (tenant_id, nome, funcao_id, perfil_acesso_id, email, senha_hash) values ($1, $2, $3, $4, $5, $6) returning id`,
      [tenant, nome, f.id, o.perfilId ?? null, o.email ?? null, bcrypt.hashSync(SENHA, 4)],
    );
    return { id: c.id, tenant, nome, cat };
  }

  /** O Liame empurra o pedido (em formulário, como na RFC 9126). */
  async function pedir(o: { token?: string | null; mudar?: Record<string, string>; contaCnpj?: string | null } = {}) {
    const verificador = randomBytes(48).toString('base64url');
    const state = randomBytes(24).toString('base64url');
    const corpo: Record<string, string> = {
      response_type: 'code',
      redirect_uri: VOLTA,
      scope: TODAS,
      state,
      code_challenge: createHash('sha256').update(verificador, 'ascii').digest('base64url'),
      code_challenge_method: 'S256',
      conta_nome: 'Conta do Liame',
      conta_email: 'conta@liame.exemplo',
      ...(o.contaCnpj ? { conta_cnpj: o.contaCnpj } : {}),
      ...(o.mudar ?? {}),
    };
    const r = await chamar('/integracao/autorizacao/pedido', { token: o.token === undefined ? dmsId.emitir() : o.token, corpo, form: true });
    const c: any = await r.json().catch(() => null);
    const numero = r.status === 201 ? (c.request_uri as string) : null;
    if (numero) segredos.push(numero);
    return { r, c, numero, verificador, state };
  }

  const tela = (quem: Pessoa, numero: string | null, clientId = APP_LIAME) =>
    chamar(`/integracoes/autorizacao?${new URLSearchParams({ client_id: clientId, request_uri: numero ?? '' })}`, { quem });

  async function autorizar(
    quem: Pessoa,
    numero: string | null,
    o: { senha?: string; lojas: string[]; opcionais?: string[]; confirmo?: boolean; ip?: string; clientId?: string },
  ) {
    const r = await chamar('/integracoes/autorizacao', {
      quem,
      ip: o.ip,
      // A conta do pedido de teste vem sem CNPJ, e sem CNPJ é outra empresa (Padrão §3): por padrão, confirma.
      corpo: { clientId: o.clientId ?? APP_LIAME, requestUri: numero, senha: o.senha ?? SENHA, lojas: o.lojas, opcionais: o.opcionais ?? [], confirmoOutraEmpresa: o.confirmo ?? true },
    });
    const c: any = await r.json().catch(() => null);
    const volta = r.status === 200 ? new URL(c.redirect) : null;
    const codigo = volta?.searchParams.get('code') ?? null;
    if (codigo) segredos.push(codigo);
    return { r, c, volta, codigo };
  }

  const trocar = (codigo: string | null, verificador: string, o: { token?: string; mais?: Record<string, any> } = {}) =>
    chamar('/integracao/autorizacao/token', {
      token: o.token ?? dmsId.emitir(),
      corpo: { grant_type: 'authorization_code', code: codigo, code_verifier: verificador, redirect_uri: VOLTA, ...(o.mais ?? {}) },
    });

  /** Pedido, autorização e troca, de ponta a ponta. Devolve as lojas ligadas. */
  async function ligar(quem: Pessoa, lojas: string[], opcionais: string[] = []) {
    const p = await pedir();
    const a = await autorizar(quem, p.numero, { lojas, opcionais });
    expect(a.r.status).toBe(200);
    const t = await trocar(a.codigo, p.verificador);
    const c: any = await t.json();
    expect(t.status).toBe(200);
    for (const l of c.lojas) segredos.push(l.ligacao);
    return c.lojas as any[];
  }

  /** O token antigo da loja (o do console da distribuição), em claro. */
  async function tokenDoConsole(e: Emp, loja: string, quem: Pessoa, escopos = ['pedidos.ler', 'cupons.ler']) {
    const t = (await tokensSvc.emitir({ tenantId: e.tenant, unidadeId: loja, cliente: 'liame', autorizadoPor: quem.id, escopos, evidencia: 'teste' }, dist)) as any;
    segredos.push(t.token);
    return t as { id: string; token: string };
  }

  const lerLoja = (ligacao: string) => chamar('/integracao/loja', { token: dmsId.emitir(), ligacao });

  function pararNoHub(itens: ItemDeParada[]) {
    (hub as any).cliente = new ClienteHub({
      url: 'https://hub.exemplo.test',
      recurso: 'https://hub.exemplo.test/api/v1',
      dmsId: new ClienteDmsId({ emissor: 'https://id.exemplo.test/oidc', aplicativo: 'app-regem-teste', segredo: 'segredo-de-teste-1234567' }),
      produto: 'regem',
      versao: 'teste',
      listaInicial: { versao: 1, itens },
    });
  }

  let A: Emp; // duas lojas
  let B: Emp; // uma loja
  let C: Emp; // presidente sem "Ver valores em R$"
  let presA: Pessoa;
  let gerenteA: Pessoa;
  let presA2: Pessoa;
  let presB: Pessoa;
  let presC: Pessoa;

  beforeAll(async () => {
    process.env.EDGE_MODE = '';
    delete process.env.EDGE_MODE; // a autorização é da NUVEM
    process.env.TRUST_CLOUDFLARE = 'true';
    process.env.CARDAPIO_PUBLIC_URL = 'https://cardapio.teste';
    process.env.APP_URL = 'https://app.regem.teste';
    process.env[AUTORIZACAO_LOJA.liame.envRedirect] = VOLTA;
    process.env.INTEGRACAO_ORZUNI_REDIRECT_URIS = VOLTA_ORZUNI;
    process.env.INTEGRACAO_REGEMCAST_REDIRECT_URIS = VOLTA_REGEMCAST;
    process.env.INTEGRACAO_GOGEM_REDIRECT_URIS = VOLTA_GOGEM;
    process.env.INTEGRACAO_REGEMBOARD_REDIRECT_URIS = VOLTA_REGEMBOARD;
    process.env[AUTORIZACAO_LOJA.farol.envRedirect] = VOLTA_FAROL;
    process.env.AUTORIZACAO_POR_CLIQUE = 'true';
    process.env.AUTORIZACAO_DMS_RAZAO_SOCIAL = 'DMS Exemplo Ltda';
    process.env.AUTORIZACAO_DMS_CNPJ = '33444555000100';
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(`create table ${SCHEMA}.audit_log (like public.audit_log including defaults)`);
    for (const m of ['295_integracao_token_loja.sql', '303_integracao_autorizacao.sql', '329_integracao_ligacao.sql']) {
      await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig(m))));
    }
    // Da 302, só o acesso SEM loja (o do RegemCast, a empresa inteira). O resto dela (os gatilhos no cadastro de clientes,
    // que é compartilhado) fica com a spec do RegemCast, que aplica a cadeia inteira (ERR-451).
    const acessoSemLoja = mig('302_integracao_regemcast.sql').match(
      /alter table integracao_token_loja alter column unidade_id drop not null;[\s\S]*?check \(unidade_id is not null or cliente = 'regemcast'\);/,
    );
    if (!acessoSemLoja) throw new Error('a 302 mudou: o trecho do acesso sem loja não foi achado');
    await repetirNaCorridaDeCatalogo(() => pool.query(acessoSemLoja[0]));
    // A 336 como vai para a nuvem — a conferência dela, linha a linha — e de novo: tem de ser idempotente.
    for (let vez = 0; vez < 2; vez++) {
      const r = (await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig('336_integracao_autorizacao_clique.sql'))))) as unknown as any[];
      const conferencia = r[r.length - 1].rows;
      expect(conferencia).toHaveLength(9);
      if (conferencia.some((l: any) => l.ok !== true)) throw new Error(`conferência da 336: ${JSON.stringify(conferencia)}`);
    }
    // A 398: o escopo dos canais da Central, que o Liame leva sempre (sem ela, a trava antiga recusa — ERR-273).
    await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig('398_integracao_canais_atendimento.sql'))));
    // A 426 como vai para a nuvem — a conferência dela — e de novo: o índice da empresa inteira (o RegemCast).
    for (let vez = 0; vez < 2; vez++) {
      const r = (await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(mig('426_integracao_clique_empresa.sql'))))) as unknown as any[];
      const conferencia = r[r.length - 1].rows;
      expect(conferencia).toHaveLength(2);
      if (conferencia.some((l: any) => l.ok !== true)) throw new Error(`conferência da 426: ${JSON.stringify(conferencia)}`);
    }
    // Da 429, só as travas de escopo (o escopo da disponibilidade do RegeMBoard). O resto dela (os gatilhos em produto, opção
    // e pausa da loja, que são compartilhadas) fica com a spec dos avisos de retrato, que aplica a cadeia (ERR-451).
    const travasDaDisponibilidade = mig('429_integracao_disponibilidade.sql').match(
      /alter table integracao_token_loja drop constraint if exists ck_integracao_token_loja_escopos;[\s\S]*?'catalogo\.disponibilidade\.ler'\]::text\[\]\s*\);[\s\S]*?'catalogo\.disponibilidade\.ler'\]::text\[\]\s*\);/,
    );
    if (!travasDaDisponibilidade) throw new Error('a 429 mudou: o trecho das travas de escopo não foi achado');
    await repetirNaCorridaDeCatalogo(() => pool.query(travasDaDisponibilidade[0]));
    const [fk] = await q(
      `select count(*)::int n from pg_constraint c join pg_namespace s on s.oid = c.connamespace
        where s.nspname = $1 and c.contype = 'f' and c.confrelid in ('public.empresa'::regclass, 'public.unidade'::regclass)`,
      [SCHEMA],
    );
    if (fk.n) throw new Error('as cópias das tabelas de integração ainda apontam para empresa/unidade compartilhadas');

    A = await empresa('Brasa', ['Brasa Centro', 'Brasa Praia']);
    B = await empresa('Lanche', ['Lanche Único']);
    C = await empresa('Sem Reais', ['Sem Reais Loja']);
    presA = await pessoa(A.tenant, 'Paulo Presidente', 'presidente', { email: 'paulo@brasa.exemplo' });
    presA2 = await pessoa(A.tenant, 'Marta Presidente', 'presidente', { email: 'marta@brasa.exemplo' });
    gerenteA = await pessoa(A.tenant, 'Bia Gerente', 'gerente');
    presB = await pessoa(B.tenant, 'Presidente B', 'presidente');
    const [semReais] = await q(
      `insert into perfil_acesso (tenant_id, nome, nivel, permissoes) values ($1, 'Presidente sem R$', 'presidente', $2) returning id`,
      [C.tenant, JSON.stringify({ dashboard: true, ver_financeiro: false })],
    );
    presC = await pessoa(C.tenant, 'Presidente C', 'presidente', { perfilId: semReais.id });

    dmsId = await subirDmsIdFalso(() => `${origem}/api/v1/integracao`);
    process.env.DMS_ID_LIGADO = 'true';
    process.env.DMS_ID_EMISSOR = dmsId.emissor;
    process.env.DMS_ID_APLICATIVOS = JSON.stringify({
      liame: APP_LIAME, farol: APP_FAROL, orzuni: APP_ORZUNI, regemcast: APP_REGEMCAST, gogem: APP_GOGEM, regemboard: APP_REGEMBOARD,
    });
    app = await NestFactory.create(AppTeste, { logger: false });
    app.setGlobalPrefix('api/v1', { exclude: ROTAS_FORA_DO_PREFIXO });
    await app.listen(0, '127.0.0.1');
    origem = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
    process.env.DMS_ID_RECURSO = `${origem}/api/v1/integracao`;
    jwt = app.get(JwtService);
    hub = app.get(HubDmsService);
  });

  afterEach(() => {
    (hub as any).cliente = null;
    delete process.env.ACEITAR_INTEGRACOES;
    process.env.AUTORIZACAO_POR_CLIQUE = 'true';
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((ok) => dmsId?.servidor.close(ok));
    // Nenhum segredo em claro ficou no banco (nem no texto guardado, nem na auditoria).
    const tudo = JSON.stringify(await q(`select * from integracao_autorizacao`)) + JSON.stringify(await q(`select * from integracao_pedido`)) + JSON.stringify(registros);
    const vazou = segredos.filter((s) => tudo.includes(s));
    for (const [k, v] of Object.entries(original)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]);
    await pool.query(apagarEsquemaDeTeste(SCHEMA));
    await pool.end();
    expect(vazou).toEqual([]);
  }, 120_000);

  // ───────────────────────────── o pedido empurrado ─────────────────────────────

  describe('o pedido empurrado', () => {
    it('com o token do DMS ID, em formulário, devolve o número (uso único, 10 minutos) e guarda só o resumo dele', async () => {
      const p = await pedir({ contaCnpj: '44.555.666/0001-00' });
      expect(p.r.status).toBe(201);
      expect(p.r.headers.get('cache-control')).toBe('no-store');
      expect(p.c).toEqual({ request_uri: expect.stringMatching(/^urn:ietf:params:oauth:request_uri:rgm_[A-Za-z0-9_-]{43}$/), expires_in: 600 });
      const [g] = await q(
        `select cliente, aplicativo, numero_hash, redirect_uri, necessarias, opcionais, conta_que_pede, usado_em,
                extract(epoch from (vence_em - criado_em))::int as vale_seg
           from integracao_pedido where numero_hash = $1`,
        [createHash('sha256').update(p.numero as string).digest('hex')],
      );
      expect(g).toMatchObject({
        cliente: 'liame',
        aplicativo: APP_LIAME,
        redirect_uri: VOLTA,
        necessarias: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler'],
        opcionais: ['clientes.telefone.ler', 'custos.ler', 'cupons.criar'],
        conta_que_pede: { nome: 'Conta do Liame', cnpj: '44555666000100', email: 'conta@liame.exemplo', marca: null },
        usado_em: null,
        vale_seg: 600,
      });
    });

    it('sem token: 401 em problem+json, com o desafio do Bearer e os metadados do recurso', async () => {
      const p = await pedir({ token: null });
      expect(p.r.status).toBe(401);
      expect(p.r.headers.get('content-type')).toContain('application/problem+json');
      expect(p.r.headers.get('www-authenticate')).toContain(`resource_metadata="${origem}/.well-known/oauth-protected-resource/api/v1/integracao"`);
    });

    it('token para outro destino: 401; aplicativo fora da lista: 401 cliente-invalido; campo errado: 400 com a frase', async () => {
      expect((await pedir({ token: dmsId.emitir({ destino: 'https://outro.exemplo/api' }) })).r.status).toBe(401);
      // Desde o GoGeM (F6, 15/11), todos os aplicativos da lista da porta usam o clique: o de fora recebe a mesma recusa.
      const fora = await pedir({ token: dmsId.emitir({ aplicativo: APP_FORA }) });
      expect(fora.r.status).toBe(401);
      expect(fora.c).toMatchObject({ type: `${BASE_TIPO_PROBLEMA}cliente-invalido`, detail: 'Este aplicativo não usa a autorização por clique do Regem.' });
      const torto = await pedir({ mudar: { redirect_uri: 'https://ataque.exemplo/cb' } });
      expect(torto.r.status).toBe(400);
      expect(torto.c).toMatchObject({ type: `${BASE_TIPO_PROBLEMA}parametro-invalido`, detail: 'redirect_uri não é um endereço de volta cadastrado para este aplicativo.' });
    });

    it('desligada: 404 antes do token; a chave própria desligada e o Liame parado no hub: 503 integracao-parada', async () => {
      process.env.AUTORIZACAO_POR_CLIQUE = 'false';
      expect((await pedir({ token: null })).r.status).toBe(404);
      process.env.AUTORIZACAO_POR_CLIQUE = 'true';
      process.env.ACEITAR_INTEGRACOES = 'false';
      const chave = await pedir();
      expect(chave.r.status).toBe(503);
      expect(chave.c).toMatchObject({ type: `${BASE_TIPO_PROBLEMA}integracao-parada` });
      // A chave própria vale antes do token (Padrão §10): sem token nenhum, também 503.
      expect((await pedir({ token: null })).r.status).toBe(503);
      delete process.env.ACEITAR_INTEGRACOES;
      pararNoHub([{ nivel: 'aplicativo', produto: null, alvo: 'liame' }]);
      expect((await pedir()).r.status).toBe(503);
    });
  });

  // ───────────────────────────── a página ─────────────────────────────

  describe('a página', () => {
    it('para o presidente, a tela inteira: as lojas dele sem marcar (C-2), o custo desligado e a mesma empresa pela raiz (C-3)', async () => {
      const p = await pedir({ contaCnpj: cnpjFicticio(A.raiz, '0002') });
      const r = await tela(presA, p.numero);
      expect(r.status).toBe(200);
      expect(r.headers.get('cache-control')).toBe('no-store');
      const c: any = await r.json();
      expect(c).toMatchObject({ situacao: 'escolha', aplicativo: { cliente: 'liame', nome: 'Liame', inicio: 'https://app.agencialiame.com' }, pessoa: { nome: 'Paulo Presidente' } });
      expect(c.tela.titulo).toBe('O Liame quer ler as vendas das suas lojas');
      expect(c.tela.lojas.map((l: any) => [l.id, l.marcada, l.conectadaDesde])).toEqual([[A.lojas[0], false, null], [A.lojas[1], false, null]]);
      expect(c.tela.contaQuePede.outraEmpresa).toBe(false);
      expect(c.tela.confirmacao).toBeNull();
      expect(c.tela.opcionais.map((o: any) => [o.id, o.disponivel])).toEqual([['custos.ler', true], ['cupons.criar', true]]);
      expect(c.tela.dadosDosClientes.map((o: any) => o.id)).toEqual(['clientes.telefone.ler']);
      expect(c.tela.aplicativo).toMatchObject({ empresa: 'DMS Exemplo Ltda', cnpj: '33.444.555/0001-00' });
      expect(JSON.stringify(c)).not.toContain(B.lojas[0]);
    });

    it('quem não é presidente vê a recusa; pedido torto, de outro aplicativo ou já usado é inválido; parado é pausado; desligada é indisponível', async () => {
      const p = await pedir();
      expect(await (await tela(gerenteA, p.numero)).json()).toEqual({
        situacao: 'nao_presidente',
        aplicativo: { cliente: 'liame', nome: 'Liame', inicio: 'https://app.agencialiame.com' },
        pessoa: { nome: 'Bia Gerente', nivel: 'gerente' },
      });
      expect(await (await tela(presA, 'urn:ietf:params:oauth:request_uri:rgm_torto')).json()).toMatchObject({ situacao: 'invalido', aplicativo: { nome: 'Liame' } });
      expect(await (await tela(presA, p.numero, APP_FORA)).json()).toEqual({ situacao: 'invalido', aplicativo: null });
      pararNoHub([{ nivel: 'geral', produto: null, alvo: null }]);
      expect((await (await tela(presA, p.numero)).json()).situacao).toBe('pausado');
      (hub as any).cliente = null;
      process.env.AUTORIZACAO_POR_CLIQUE = 'false';
      expect(await (await tela(presA, p.numero)).json()).toEqual({ situacao: 'indisponivel' });
    });
  });

  // ───────────────────────────── autorizar ─────────────────────────────

  describe('autorizar', () => {
    it('devolve o endereço cadastrado com o código, o state e o iss, grava a prova com o texto e gasta o pedido', async () => {
      const p = await pedir({ contaCnpj: cnpjFicticio(A.raiz, '0003') });
      const a = await autorizar(presA, p.numero, { lojas: [A.lojas[1]], opcionais: ['cupons.criar'] });
      expect(a.r.status).toBe(200);
      expect(`${a.volta?.origin}${a.volta?.pathname}`).toBe(VOLTA);
      expect(a.volta?.searchParams.get('state')).toBe(p.state);
      expect(a.volta?.searchParams.get('iss')).toBe(origem);
      expect(a.codigo).toMatch(/^rgm_ac_[A-Za-z0-9_-]{43}$/);
      const [prova] = await q(
        `select a.lojas, a.escopos, a.autorizado_por_nome, a.outra_empresa, a.opcionais_desligados, a.texto_versao, a.texto, a.conta_que_pede,
                p.usado_em is not null as pedido_gasto
           from integracao_autorizacao a join integracao_pedido p on p.id = a.pedido_id
          where a.codigo_hash = $1`,
        [createHash('sha256').update(a.codigo as string).digest('hex')],
      );
      expect(prova).toMatchObject({
        lojas: [A.lojas[1]],
        escopos: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler', 'cupons.criar'],
        autorizado_por_nome: 'Paulo Presidente',
        outra_empresa: false,
        opcionais_desligados: ['clientes.telefone.ler', 'custos.ler'],
        texto_versao: 3,
        pedido_gasto: true,
      });
      expect(prova.texto.titulo).toBe('O Liame quer ler as vendas das suas lojas');
      expect(prova.texto.lojas.map((l: any) => l.marcada)).toEqual([false, true]);
      expect(prova.texto.opcionais.map((o: any) => [o.id, o.ligada])).toEqual([['custos.ler', false], ['cupons.criar', true]]);
      const aud = registros.find((x) => x.acao === 'integracao.autorizacao_concedida' && x.detalhe?.via === 'clique' && x.entidadeId);
      expect(aud?.detalhe).toMatchObject({ cliente: 'liame', textoVersao: 2, outraEmpresa: false, autorizadoPor: 'Paulo Presidente' });
      // O pedido gasto não serve de novo.
      expect((await autorizar(presA, p.numero, { lojas: [A.lojas[1]] })).r.status).toBe(410);
    });

    it('o gerente recebe 403 e nada é gravado; recusar volta com access_denied, state e iss e gasta o pedido', async () => {
      const p = await pedir();
      const g = await autorizar(gerenteA, p.numero, { lojas: [A.lojas[0]] });
      expect(g.r.status).toBe(403);
      expect((await q(`select count(*)::int n from integracao_pedido where numero_hash = $1 and usado_em is null`, [createHash('sha256').update(p.numero as string).digest('hex')]))[0].n).toBe(1);
      const r = await chamar('/integracoes/autorizacao/recusar', { quem: gerenteA, corpo: { clientId: APP_LIAME, requestUri: p.numero } });
      expect(r.status).toBe(200);
      const volta = new URL(((await r.json()) as any).redirect);
      expect(Object.fromEntries(volta.searchParams)).toEqual({ error: 'access_denied', state: p.state, iss: origem });
      expect((await chamar('/integracoes/autorizacao/recusar', { quem: gerenteA, corpo: { clientId: APP_LIAME, requestUri: p.numero } })).status).toBe(410);
      expect(registros.some((x) => x.acao === 'integracao.autorizacao_recusada')).toBe(true);
    });

    it('outra empresa só autoriza com a confirmação; a opcional que não foi pedida e o custo sem "Ver valores em R$" são recusados', async () => {
      const p = await pedir({ contaCnpj: '44.555.666/0001-00' });
      const sem = await autorizar(presA, p.numero, { lojas: [A.lojas[0]], confirmo: false });
      expect(sem.r.status).toBe(400);
      expect(sem.c.message).toBe('Marque a confirmação para ligar a conta de outra empresa.');
      // A recusa não gastou o pedido: com a confirmação, passa.
      const com = await autorizar(presA, p.numero, { lojas: [A.lojas[0]], confirmo: true });
      expect(com.r.status).toBe(200);
      const [prova] = await q(`select outra_empresa, texto from integracao_autorizacao where codigo_hash = $1`, [createHash('sha256').update(com.codigo as string).digest('hex')]);
      expect(prova.outra_empresa).toBe(true);
      expect(prova.texto.confirmouOutraEmpresa).toBe(true);

      const p2 = await pedir({ mudar: { scope: 'pedidos.ler cupons.ler' } });
      expect((await autorizar(presA, p2.numero, { lojas: [A.lojas[0]], opcionais: ['custos.ler'] })).r.status).toBe(400);

      const p3 = await pedir();
      const custo = await autorizar(presC, p3.numero, { lojas: [C.lojas[0]], opcionais: ['custos.ler'] });
      expect(custo.r.status).toBe(400);
      expect(custo.c.message).toContain('Ver valores em R$');
      const telaC: any = await (await tela(presC, p3.numero)).json();
      expect(telaC.tela.opcionais[0]).toMatchObject({ id: 'custos.ler', disponivel: false });
    });

    it('cinco senhas erradas em 15 minutos travam a autorização (423), e travada nem a senha certa passa; a página mostra a trava', async () => {
      const p = await pedir();
      const status: number[] = [];
      const frases: string[] = [];
      for (let i = 0; i < 5; i++) {
        const a = await autorizar(presA2, p.numero, { lojas: [A.lojas[0]], senha: 'errada' });
        status.push(a.r.status);
        frases.push(a.c.message);
      }
      expect(status).toEqual([422, 422, 422, 422, 423]);
      expect(frases[0]).toBe('Senha incorreta. Nada foi autorizado. Mais 4 senhas erradas travam a autorização por 15 minutos.');
      expect(frases[3]).toBe('Senha incorreta. Nada foi autorizado. Mais uma senha errada trava a autorização por 15 minutos.');
      expect(frases[4]).toBe('A autorização está travada por 15 minutos: foram cinco senhas erradas seguidas. Nada foi liberado.');
      expect((await autorizar(presA2, p.numero, { lojas: [A.lojas[0]] })).r.status).toBe(423);
      expect(await (await tela(presA2, p.numero)).json()).toMatchObject({ situacao: 'travada', minutos: 15 });
      // O pedido não foi gasto e a senha do colaborador não mudou: a entrada no Regem segue normal.
      expect((await q(`select count(*)::int n from integracao_pedido where numero_hash = $1 and usado_em is null`, [createHash('sha256').update(p.numero as string).digest('hex')]))[0].n).toBe(1);
      const [c] = await q(`select senha_hash from colaborador where id = $1`, [presA2.id]);
      expect(bcrypt.compareSync(SENHA, c.senha_hash)).toBe(true);
      await q(`delete from senha_tentativa where porta = 'confirmacao' and chave = $1`, [presA2.id]);
    });

    it('a senha errada mais velha que 15 minutos não conta para a trava; a certa zera a conta', async () => {
      await q(
        `insert into senha_tentativa (porta, chave, erros, ultimo_erro_em) values ('confirmacao', $1, 4, now() - interval '16 minutes')
         on conflict (porta, chave) do update set erros = 4, ultimo_erro_em = now() - interval '16 minutes', travada_ate = null`,
        [presA2.id],
      );
      const p = await pedir();
      const a = await autorizar(presA2, p.numero, { lojas: [A.lojas[0]], senha: 'errada' });
      expect(a.r.status).toBe(422);
      expect(a.c.message).toContain('Mais 4 senhas erradas');
      expect((await autorizar(presA2, p.numero, { lojas: [A.lojas[0]] })).r.status).toBe(200);
      expect((await q(`select count(*)::int n from senha_tentativa where porta = 'confirmacao' and chave = $1`, [presA2.id]))[0].n).toBe(0);
    });

    it('V98: senhas ao mesmo tempo, a uma errada da trava, de endereços diferentes: só UMA é conferida; as outras a trava recusa (423) sem conferir', async () => {
      await q(
        `insert into senha_tentativa (porta, chave, erros, ultimo_erro_em) values ('confirmacao', $1, 4, now())
         on conflict (porta, chave) do update set erros = 4, ultimo_erro_em = now(), travada_ate = null`,
        [presA2.id],
      );
      const p = await pedir();
      const antes = registros.length;
      // Cada chamada sai de um endereço (o limite por IP não as segura): é a conta que tem de contar.
      const respostas = await Promise.all(
        Array.from({ length: 10 }, (_, i) => autorizar(presA2, p.numero, { lojas: [A.lojas[0]], senha: `errada-${i}`, ip: `10.9.3.${i + 1}` })),
      );
      expect(respostas.map((a) => a.r.status)).toEqual(Array(10).fill(423));
      // Só a vez reservada conferiu a senha — e foi à auditoria como a que travou; as outras nem chegaram à senha.
      expect(registros.slice(antes).filter((e) => e.entidadeId === presA2.id).map((e) => e.acao)).toEqual(['integracao.autorizacao_travada']);
      const [linha] = await q(`select erros, travada_ate > now() as travada from senha_tentativa where porta = 'confirmacao' and chave = $1`, [presA2.id]);
      expect(linha).toEqual({ erros: 5, travada: true });
      // A página mostra a trava; a senha CERTA também não passa enquanto ela dura.
      expect(await (await tela(presA2, p.numero)).json()).toMatchObject({ situacao: 'travada', minutos: 15 });
      expect((await autorizar(presA2, p.numero, { lojas: [A.lojas[0]] })).r.status).toBe(423);
      await q(`delete from senha_tentativa where porta = 'confirmacao' and chave = $1`, [presA2.id]);
    });

    it('pedido vencido: a página o mostra como inválido e autorizar dá 410, mesmo com a senha certa; a senha errada nele conta', async () => {
      const p = await pedir();
      await q(`update integracao_pedido set vence_em = now() - interval '1 second', criado_em = now() - interval '11 minutes' where numero_hash = $1`, [
        createHash('sha256').update(p.numero as string).digest('hex'),
      ]);
      expect((await (await tela(presB, p.numero)).json()).situacao).toBe('invalido');
      expect((await autorizar(presB, p.numero, { lojas: [B.lojas[0]] })).r.status).toBe(410);
      expect((await autorizar(presB, p.numero, { lojas: [B.lojas[0]], senha: 'errada' })).r.status).toBe(422);
      await q(`delete from senha_tentativa where porta = 'confirmacao' and chave = $1`, [presB.id]);
    });

    it('duas autorizações do mesmo pedido ao mesmo tempo: uma passa, a outra recebe 410', async () => {
      const p = await pedir();
      const aux = await pool.connect();
      try {
        const pidDoAux = (await aux.query('select pg_backend_pid() as pid')).rows[0].pid as number;
        await aux.query('begin');
        await aux.query(`select id from integracao_pedido where numero_hash = $1 for update`, [createHash('sha256').update(p.numero as string).digest('hex')]);
        const uma = autorizar(presB, p.numero, { lojas: [B.lojas[0]], ip: '10.8.0.1' });
        const outra = autorizar(presB, p.numero, { lojas: [B.lojas[0]], ip: '10.8.0.2' });
        // As duas esperam a linha do pedido (a trava da autorização), atrás desta conexão; solta.
        const esperando = await esperarAte(async () => {
          const [w] = await q(SQL_PRESOS_POR, [pidDoAux]);
          return w.n >= 2;
        });
        expect(esperando).toBe(true);
        await aux.query('commit');
        const status = [(await uma).r.status, (await outra).r.status].sort();
        expect(status).toEqual([200, 410]);
      } finally {
        aux.release();
      }
    });
  });

  // ───────────────────────────── a troca do código ─────────────────────────────

  describe('a troca do código', () => {
    it('entrega o segredo da ligação de cada loja, a ligação lê a loja pela via do DMS ID e os presidentes recebem o e-mail', async () => {
      email.mockClear();
      const p = await pedir();
      const a = await autorizar(presA, p.numero, { lojas: A.lojas });
      const t = await trocar(a.codigo, p.verificador);
      expect(t.status).toBe(200);
      expect(t.headers.get('cache-control')).toBe('no-store');
      const c: any = await t.json();
      expect(c.lojas.map((l: any) => [l.loja_id, l.prefixo.startsWith('dms_lg_regem_'), FORMATO_LIGACAO.test(l.ligacao)])).toEqual([
        [A.lojas[0], true, true],
        [A.lojas[1], true, true],
      ]);
      for (const l of c.lojas) segredos.push(l.ligacao);
      expect(c.lojas[0]).toMatchObject({ loja_nome: 'Brasa Centro', permissoes: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler'] });
      expect(c.lojas[0]).not.toHaveProperty('token');
      const linhas = await q(
        `select t.unidade_id, t.autorizado_via, t.autorizacao_id is not null as do_clique, l.aplicativo
           from integracao_token_loja t join integracao_ligacao l on l.id = t.id
          where t.tenant_id = $1 and t.revogado_em is null order by t.unidade_id`,
        [A.tenant],
      );
      expect(linhas.every((l) => l.autorizado_via === 'autorizacao_loja' && l.do_clique && l.aplicativo === APP_LIAME)).toBe(true);
      const loja = await lerLoja(c.lojas[1].ligacao);
      expect(loja.status).toBe(200);
      expect(((await loja.json()) as any).loja_id).toBe(A.lojas[1]);
      expect(await esperarAte(() => email.mock.calls.length >= 2)).toBe(true);
      expect(email.mock.calls.map((x: any[]) => x[1])).toEqual([
        'O Liame foi autorizado nas lojas Brasa Centro e Brasa Praia',
        'O Liame foi autorizado nas lojas Brasa Centro e Brasa Praia',
      ]);
      expect(email.mock.calls.map((x: any[]) => x[0]).sort()).toEqual(['marta@brasa.exemplo', 'paulo@brasa.exemplo']);
    });

    it('o código usado de novo é recusado e desliga o que ele criou', async () => {
      const p = await pedir();
      const a = await autorizar(presB, p.numero, { lojas: [B.lojas[0]] });
      const t1: any = await (await trocar(a.codigo, p.verificador)).json();
      segredos.push(t1.lojas[0].ligacao);
      expect((await lerLoja(t1.lojas[0].ligacao)).status).toBe(200);
      const t2 = await trocar(a.codigo, p.verificador);
      expect(t2.status).toBe(400);
      expect(await t2.json()).toMatchObject({ type: `${BASE_TIPO_PROBLEMA}autorizacao-invalida`, detail: 'Código de autorização inválido, vencido ou já usado.' });
      expect((await lerLoja(t1.lojas[0].ligacao)).status).toBe(401);
      expect(registros.some((x) => x.acao === 'integracao.ligacao_revogada' && x.detalhe?.motivo === 'codigo_reutilizado')).toBe(true);
    });

    it('verificador errado ou endereço diferente gastam o código: a segunda tentativa, mesmo certa, não liga nada', async () => {
      for (const errado of [{ code_verifier: randomBytes(48).toString('base64url') }, { redirect_uri: 'https://liame.teste/v1/oauth/outro' }]) {
        const p = await pedir();
        const a = await autorizar(presB, p.numero, { lojas: [B.lojas[0]] });
        const antes = await q(`select count(*)::int n from integracao_ligacao where tenant_id = $1`, [B.tenant]);
        expect((await trocar(a.codigo, p.verificador, { mais: errado })).status).toBe(400);
        expect((await trocar(a.codigo, p.verificador)).status).toBe(400);
        expect(await q(`select count(*)::int n from integracao_ligacao where tenant_id = $1`, [B.tenant])).toEqual(antes);
      }
    });

    it('quem autorizou deixou de ser presidente antes da troca: recusada e nada liga', async () => {
      const ex = await pessoa(B.tenant, 'Ex Presidente', 'presidente');
      const p = await pedir();
      const a = await autorizar(ex, p.numero, { lojas: [B.lojas[0]] });
      await q(`update funcao set categoria = 'gerente' where id = (select funcao_id from colaborador where id = $1)`, [ex.id]);
      const antes = await q(`select count(*)::int n from integracao_ligacao where tenant_id = $1`, [B.tenant]);
      expect((await trocar(a.codigo, p.verificador)).status).toBe(400);
      expect(await q(`select count(*)::int n from integracao_ligacao where tenant_id = $1`, [B.tenant])).toEqual(antes);
    });

    it('o Liame parado no hub depois do clique: a troca é recusada (503) e nada liga; código de aplicativo fora da lista: 401', async () => {
      const p = await pedir();
      const a = await autorizar(presB, p.numero, { lojas: [B.lojas[0]] });
      pararNoHub([{ nivel: 'aplicativo', produto: null, alvo: 'liame' }]);
      const antes = await q(`select count(*)::int n from integracao_ligacao where tenant_id = $1`, [B.tenant]);
      expect((await trocar(a.codigo, p.verificador)).status).toBe(503);
      expect(await q(`select count(*)::int n from integracao_ligacao where tenant_id = $1`, [B.tenant])).toEqual(antes);
      (hub as any).cliente = null;
      expect((await trocar(a.codigo, p.verificador, { token: dmsId.emitir({ aplicativo: APP_FORA }) })).status).toBe(401);
    });

    it('código vencido não liga', async () => {
      const p = await pedir();
      const a = await autorizar(presB, p.numero, { lojas: [B.lojas[0]] });
      await q(`update integracao_autorizacao set expira_em = now() - interval '1 second', criado_em = now() - interval '11 minutes' where codigo_hash = $1`, [
        createHash('sha256').update(a.codigo as string).digest('hex'),
      ]);
      expect((await trocar(a.codigo, p.verificador)).status).toBe(400);
    });

    it('a loja que já lia pelo token do console: a troca soma, o token antigo e a ligação dele param de valer', async () => {
      const e = await empresa('Soma', ['Soma Loja']);
      const pres = await pessoa(e.tenant, 'Presidente Soma', 'presidente');
      const antigo = await tokenDoConsole(e, e.lojas[0], pres, ['pedidos.ler', 'custos.ler']);
      // A troca automática (parte A) já tinha dado uma ligação a esse token.
      const auto = await chamar('/integracao/dms-id/ligacao', { token: dmsId.emitir(), corpo: { token_integracao: antigo.token } });
      expect(auto.status).toBe(200);
      const ligacaoAntiga = ((await auto.json()) as any).ligacao as string;
      segredos.push(ligacaoAntiga);
      const [l] = await ligar(pres, e.lojas, ['cupons.criar']);
      expect(l.permissoes).toEqual(['pedidos.ler', 'custos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler', 'cupons.criar']);
      expect((await chamar('/integracao/loja', { token: antigo.token })).status).toBe(401);
      expect((await lerLoja(ligacaoAntiga)).status).toBe(401);
      expect((await lerLoja(l.ligacao)).status).toBe(200);
      // A troca automática com o token antigo não traz nada de volta.
      expect((await chamar('/integracao/dms-id/ligacao', { token: dmsId.emitir(), corpo: { token_integracao: antigo.token } })).status).toBe(401);
    });

    it('pedir mais uma permissão numa loja já ligada: a tela "pede mais", a loja soma num acesso novo e os presidentes recebem "passou a receber"', async () => {
      const e = await empresa('Mais', ['Mais Loja']);
      const pres = await pessoa(e.tenant, 'Presidente Mais', 'presidente', { email: 'pres@mais.exemplo' });
      email.mockClear();
      const [antes] = await ligar(pres, e.lojas);
      // O e-mail da primeira ligação sai sem esperar: espera ele chegar antes de limpar.
      expect(await esperarAte(() => email.mock.calls.length >= 1)).toBe(true);
      email.mockClear();
      const p = await pedir();
      const t: any = await (await tela(pres, p.numero)).json();
      expect(t.tela.modo).toBe('mais');
      expect(t.tela.titulo).toBe('O Liame pede mais 3 permissões');
      const a = await autorizar(pres, p.numero, { lojas: e.lojas, opcionais: ['clientes.telefone.ler'] });
      const c: any = await (await trocar(a.codigo, p.verificador)).json();
      segredos.push(c.lojas[0].ligacao);
      expect(c.lojas[0].permissoes).toEqual(['pedidos.ler', 'clientes.telefone.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler']);
      expect((await lerLoja(antes.ligacao)).status).toBe(401);
      expect((await lerLoja(c.lojas[0].ligacao)).status).toBe(200);
      expect(await esperarAte(() => email.mock.calls.length >= 1)).toBe(true);
      expect(email.mock.calls[0][1]).toBe('O Liame passou a receber o telefone do cliente na Mais Loja');
    });

    it('a corrida que só o índice único decide: a troca que chega no meio de outra da mesma loja é recusada (400, nunca 500) e fica UM acesso ativo', async () => {
      const e = await empresa('Corrida', ['Corrida Loja']);
      const pres = await pessoa(e.tenant, 'Presidente Corrida', 'presidente');
      const p = await pedir();
      const a = await autorizar(pres, p.numero, { lojas: e.lojas });
      const [aut] = await q(`select id from integracao_autorizacao where codigo_hash = $1`, [createHash('sha256').update(a.codigo as string).digest('hex')]);
      const aux = await pool.connect();
      try {
        const pidDoAux = (await aux.query('select pg_backend_pid() as pid')).rows[0].pid as number;
        // Outra troca da mesma loja no meio (a linha nova dela ainda não está gravada).
        await aux.query('begin');
        await aux.query(
          `insert into integracao_token_loja (tenant_id, unidade_id, cliente, prefixo, token_hash, escopos, autorizado_por, autorizado_por_nome, autorizado_via, autorizacao_id)
           values ($1, $2, 'liame', 'rgm_it_Cor01', $3, '{pedidos.ler}', $4, 'Presidente Corrida', 'autorizacao_loja', $5)`,
          [e.tenant, e.lojas[0], randomBytes(32).toString('hex'), pres.id, aut.id],
        );
        const troca = trocar(a.codigo, p.verificador);
        // a troca deste teste presa no índice único, atrás desta conexão (não uma espera qualquer do banco)
        const esperando = await esperarAte(async () => {
          const [w] = await q(SQL_PRESOS_POR, [pidDoAux]);
          return w.n >= 1;
        });
        expect(esperando).toBe(true);
        await aux.query('commit');
        const r = await troca;
        expect(r.status).toBe(400);
        expect(await r.json()).toMatchObject({ detail: 'Outra autorização desta loja terminou agora mesmo. Peça a autorização de novo.' });
      } finally {
        aux.release();
      }
      expect((await q(`select count(*)::int n from integracao_token_loja where unidade_id = $1 and revogado_em is null`, [e.lojas[0]]))[0].n).toBe(1);
    });
  });

  // ───────────────────────────── Aplicativos conectados e o fluxo de 01/10 ─────────────────────────────

  describe('Aplicativos conectados e o fluxo de 01/10', () => {
    it('mostra o acesso do clique com o texto guardado e o histórico, e revogar corta a ligação', async () => {
      const e = await empresa('Conectados', ['Conectados Loja']);
      const pres = await pessoa(e.tenant, 'Presidente Conectados', 'presidente');
      const [l] = await ligar(pres, e.lojas, ['cupons.criar']);
      const r: any = await (await chamar('/aplicativos-conectados', { quem: pres })).json();
      const acesso = r.aplicativos.find((x: any) => x.cliente === 'liame').acessos[0];
      // A conta do pedido de teste vem sem CNPJ: é outra empresa, confirmada no clique.
      expect(acesso).toMatchObject({ ativo: true, via: 'clique', lojaId: e.lojas[0], autorizacao: { por: 'Presidente Conectados', versao: 3, outraEmpresa: true } });
      expect(acesso.autorizacao.contaQuePede).toEqual({ nome: 'Conta do Liame', cnpj: null, email: 'conta@liame.exemplo', marca: null });
      expect(acesso.autorizacao.texto.titulo).toBe('O Liame quer ler as vendas da sua loja');
      expect(acesso.historico.map((h: any) => h.texto)).toEqual(['Presidente Conectados autorizou com a senha (texto versão 3).', 'A ligação foi entregue ao Liame.']);
      expect((await chamar(`/aplicativos-conectados/${acesso.id}/revogar`, { quem: pres, corpo: {} })).status).toBe(200);
      expect((await lerLoja(l.ligacao)).status).toBe(401);
    });

    it('com a chave ligada, a troca sem o token do DMS ID segue a de 01/10, e a limpeza dela não apaga a prova do clique', async () => {
      process.env[AUTORIZACAO_LOJA.liame.envSegredo] = randomBytes(32).toString('base64url');
      const e = await empresa('Velha', ['Velha Loja']);
      const pres = await pessoa(e.tenant, 'Presidente Velha', 'presidente');
      // Uma prova do clique "velha" (vencida há dias): a limpeza da página de 01/10 não pode levá-la.
      const [velha] = await q(
        `insert into integracao_autorizacao (tenant_id, cliente, codigo_hash, desafio, redirect_uri, lojas, escopos, autorizado_por, autorizado_por_nome,
                                             criado_em, expira_em, texto_versao, texto)
         values ($1, 'liame', $2, $3, $4, $5::uuid[], '{pedidos.ler}', $6, 'Presidente Velha', now() - interval '3 days', now() - interval '3 days' + interval '10 minutes', 1, '{"titulo":"x"}')
         returning id`,
        [e.tenant, randomBytes(32).toString('hex'), 'a'.repeat(43), VOLTA, `{${e.lojas[0]}}`, pres.id],
      );
      const verificador = randomBytes(48).toString('base64url');
      const r = await chamar('/integracao-autorizacao', {
        quem: pres,
        corpo: {
          cliente: 'liame', redirect_uri: VOLTA, state: randomBytes(24).toString('base64url'),
          code_challenge: createHash('sha256').update(verificador, 'ascii').digest('base64url'), code_challenge_method: 'S256',
          lojas: e.lojas, custo: false, cupom: false,
        },
      });
      expect(r.status).toBe(200);
      const codigo = new URL(((await r.json()) as any).redirect).searchParams.get('code') as string;
      segredos.push(codigo);
      const t = await chamar('/integracao/autorizacao/token', {
        corpo: { code: codigo, code_verifier: verificador, redirect_uri: VOLTA, client_id: 'liame', client_secret: process.env[AUTORIZACAO_LOJA.liame.envSegredo] },
      });
      expect(t.status).toBe(200);
      const c: any = await t.json();
      segredos.push(c.lojas[0].token);
      expect(c.lojas[0].token).toMatch(/^rgm_it_/);
      expect((await q(`select count(*)::int n from integracao_autorizacao where id = $1`, [velha.id]))[0].n).toBe(1);
    });

    it('o código do CLIQUE não vale na troca de 01/10 (A-04): é recusado sem ser gasto, e a troca certa ainda liga com o vínculo', async () => {
      process.env[AUTORIZACAO_LOJA.liame.envSegredo] = randomBytes(32).toString('base64url');
      const p = await pedir();
      const a = await autorizar(presB, p.numero, { lojas: [B.lojas[0]] });
      const contar = () => q(`select count(*)::int n from integracao_token_loja where tenant_id = $1`, [B.tenant]);
      const antes = await contar();
      // A troca de 01/10 (sem o token do DMS ID), com o segredo de cliente, o verificador e o endereço CERTOS.
      const velha = await chamar('/integracao/autorizacao/token', {
        corpo: { code: a.codigo, code_verifier: p.verificador, redirect_uri: VOLTA, client_id: 'liame', client_secret: process.env[AUTORIZACAO_LOJA.liame.envSegredo] },
      });
      expect(velha.status).toBe(400);
      expect(await contar()).toEqual(antes); // nenhum token `rgm_it_` nasceu sem o vínculo
      // O código não foi gasto: a troca do clique ainda vale, e o acesso nasce com o `autorizacao_id`.
      const t = await trocar(a.codigo, p.verificador);
      expect(t.status).toBe(200);
      const c: any = await t.json();
      segredos.push(c.lojas[0].ligacao);
      const [acesso] = await q(
        `select autorizacao_id is not null as com_vinculo from integracao_token_loja where tenant_id = $1 and unidade_id = $2 and revogado_em is null`,
        [B.tenant, B.lojas[0]],
      );
      expect(acesso).toEqual({ com_vinculo: true });
    });
  });

  // ───────────────────────────── o Orzuni (F6 do hub) ─────────────────────────────

  describe('o Orzuni: o clique de quem lê o cardápio (F6 do hub)', () => {
    const ORZUNI = { cliente: 'orzuni', nome: 'Orzuni', inicio: 'https://app.orzuni.com', le: 'o cardápio' };
    const tokenDoOrzuni = () => dmsId.emitir({ aplicativo: APP_ORZUNI, permissoes: LEITURAS_DO_ORZUNI });
    const pedirPeloOrzuni = (mudar: Record<string, string> = {}) =>
      pedir({
        token: tokenDoOrzuni(),
        mudar: { redirect_uri: VOLTA_ORZUNI, scope: LEITURAS_DO_ORZUNI, conta_nome: 'Lanchonete da Olga', conta_email: 'olga@orzuni.exemplo', ...mudar },
      });
    const trocarPeloOrzuni = (codigo: string | null, verificador: string) =>
      trocar(codigo, verificador, { token: tokenDoOrzuni(), mais: { redirect_uri: VOLTA_ORZUNI } });
    const lerPeloOrzuni = (caminho: string, ligacao: string) => chamar(caminho, { token: tokenDoOrzuni(), ligacao });

    it('o pedido: as duas leituras e o endereço de volta da ficha dele; vendas e endereço de outro aplicativo são recusados', async () => {
      expect((await pedirPeloOrzuni()).r.status).toBe(201);
      const vendas = await pedirPeloOrzuni({ scope: 'catalogo.ler pedidos.ler' });
      expect(vendas.r.status).toBe(400);
      expect(vendas.c.detail).toBe('A permissão "pedidos.ler" não pode ser pedida por este aplicativo na autorização por clique.');
      const doLiame = await pedirPeloOrzuni({ redirect_uri: VOLTA });
      expect(doLiame.r.status).toBe(400);
      expect(doLiame.c.detail).toBe('redirect_uri não é um endereço de volta cadastrado para este aplicativo.');
      // E o contrário: o Liame não volta para o endereço do Orzuni, nem pede o preço do iFood.
      expect((await pedir({ mudar: { redirect_uri: VOLTA_ORZUNI } })).r.status).toBe(400);
      expect((await pedir({ mudar: { scope: 'pedidos.ler catalogo.ifood.ler' } })).r.status).toBe(400);
    });

    it('a página: o título do cardápio, as duas leituras com o motivo, nenhuma opcional e o que ele não pode; ao gerente diz "o cardápio"', async () => {
      const e = await empresa('Cardapio', ['Cardapio Loja']);
      const pres = await pessoa(e.tenant, 'Olga Presidente', 'presidente');
      const gerente = await pessoa(e.tenant, 'Gil Gerente', 'gerente');
      const p = await pedirPeloOrzuni();
      const c: any = await (await tela(pres, p.numero, APP_ORZUNI)).json();
      expect(c.situacao).toBe('escolha');
      expect(c.aplicativo).toEqual(ORZUNI);
      expect(c.tela.titulo).toBe('O Orzuni quer ler o cardápio da sua loja');
      expect(c.tela.abertura).toBe(
        'O Orzuni monta no iFood os produtos que estão no Regem e ainda faltam lá. Ele só lê o que estiver listado aqui; não muda pedido, ' +
          'preço nem cardápio no Regem. Você veio de app.orzuni.com e volta para lá ao terminar.',
      );
      expect(c.tela.necessarias.map((x: any) => [x.id, x.rotulo])).toEqual([
        ['catalogo.ler', 'Produtos e adicionais'],
        ['catalogo.ifood.ler', 'Preço do iFood'],
      ]);
      expect(c.tela.necessarias.every((x: any) => x.frase.length > 20 && x.motivo.startsWith('Para '))).toBe(true);
      expect(c.tela.opcionais).toEqual([]);
      expect(c.tela.dadosDosClientes).toEqual([]);
      expect(c.tela.naoPode.map((x: any) => x.rotulo)).toEqual([
        'Mudar pedido, preço ou cardápio no Regem',
        'Ver os outros preços',
        'Ver vendas e clientes',
        'Ver o resto da operação',
        'Entrar no seu Regem',
      ]);
      // A conta do Orzuni não tem CNPJ: conta como outra empresa, e o presidente confirma (Padrão §3).
      expect(c.tela.confirmacao.titulo).toBe('A conta que pede é de outra empresa');
      expect(c.tela.confirmacao.rotulo).toBe('Contratei a Lanchonete da Olga e quero ligar a conta dela às lojas marcadas');
      expect(c.tela.aplicativo.detalhes).toContain('orzuni.teste');
      const g: any = await (await tela(gerente, p.numero, APP_ORZUNI)).json();
      expect(g).toEqual({ situacao: 'nao_presidente', aplicativo: ORZUNI, pessoa: { nome: 'Gil Gerente', nivel: 'gerente' } });
    });

    it('de ponta a ponta: o presidente autoriza, o Orzuni troca o código e lê pela ligação, só ele; os presidentes recebem o e-mail', async () => {
      const e = await empresa('Importa', ['Importa Loja']);
      const pres = await pessoa(e.tenant, 'Ivo Presidente', 'presidente', { email: 'ivo@importa.exemplo' });
      email.mockClear();
      const p = await pedirPeloOrzuni();
      // Sem a confirmação de outra empresa, nada liga.
      expect((await autorizar(pres, p.numero, { lojas: e.lojas, clientId: APP_ORZUNI, confirmo: false })).r.status).toBe(400);
      const a = await autorizar(pres, p.numero, { lojas: e.lojas, clientId: APP_ORZUNI });
      expect(a.r.status).toBe(200);
      expect(`${a.volta?.origin}${a.volta?.pathname}`).toBe(VOLTA_ORZUNI);
      expect(a.volta?.searchParams.get('state')).toBe(p.state);
      expect(a.volta?.searchParams.get('iss')).toBe(origem);

      const t = await trocarPeloOrzuni(a.codigo, p.verificador);
      expect(t.status).toBe(200);
      const { lojas } = (await t.json()) as any;
      expect(lojas).toHaveLength(1);
      segredos.push(lojas[0].ligacao);
      expect(lojas[0]).toMatchObject({ loja_id: e.lojas[0], permissoes: ['catalogo.ler', 'catalogo.ifood.ler'] });
      expect(lojas[0].ligacao).toMatch(FORMATO_LIGACAO);

      // A ligação vale com o token do Orzuni, e só com ele; e não abre as vendas.
      const loja = await lerPeloOrzuni('/integracao/loja', lojas[0].ligacao);
      expect(loja.status).toBe(200);
      expect(((await loja.json()) as any).loja_id).toBe(e.lojas[0]);
      expect((await lerLoja(lojas[0].ligacao)).status).toBe(401); // com o token do Liame
      expect((await lerPeloOrzuni('/integracao/pedidos', lojas[0].ligacao)).status).toBe(403);

      // A prova: o acesso do clique em Aplicativos conectados, com o texto que o presidente leu.
      const r: any = await (await chamar('/aplicativos-conectados', { quem: pres })).json();
      const acesso = r.aplicativos.find((x: any) => x.cliente === 'orzuni').acessos[0];
      expect(acesso).toMatchObject({ ativo: true, via: 'clique', lojaId: e.lojas[0], autorizacao: { por: 'Ivo Presidente', versao: 3, outraEmpresa: true } });
      expect(acesso.autorizacao.texto.titulo).toBe('O Orzuni quer ler o cardápio da sua loja');

      expect(await esperarAte(() => email.mock.calls.length >= 1)).toBe(true);
      expect(email.mock.calls[0][0]).toBe('ivo@importa.exemplo');
      expect(email.mock.calls[0][1]).toBe('O Orzuni foi autorizado na loja Importa Loja');
      expect(JSON.stringify(email.mock.calls[0])).toContain('produtos e adicionais e pre');
    });

    it('a loja que já tinha a chave colada do Orzuni: depois do clique a chave antiga para de valer e a ligação lê', async () => {
      const e = await empresa('Chave', ['Chave Loja']);
      const pres = await pessoa(e.tenant, 'Caio Presidente', 'presidente');
      const antiga = (await tokensSvc.emitir(
        { tenantId: e.tenant, unidadeId: e.lojas[0], cliente: 'orzuni', autorizadoPor: pres.id, escopos: ['catalogo.ler', 'catalogo.ifood.ler'], evidencia: 'teste' },
        dist,
      )) as any;
      segredos.push(antiga.token);
      expect((await chamar('/integracao/loja', { token: antiga.token })).status).toBe(200);

      const p = await pedirPeloOrzuni();
      const a = await autorizar(pres, p.numero, { lojas: e.lojas, clientId: APP_ORZUNI });
      expect(a.r.status).toBe(200);
      const t = await trocarPeloOrzuni(a.codigo, p.verificador);
      expect(t.status).toBe(200);
      const { lojas } = (await t.json()) as any;
      segredos.push(lojas[0].ligacao);

      expect((await chamar('/integracao/loja', { token: antiga.token })).status).toBe(401);
      expect((await lerPeloOrzuni('/integracao/loja', lojas[0].ligacao)).status).toBe(200);
    });
  });

  // ───────────────────────────── o Farol (F6 do hub) ─────────────────────────────

  describe('o Farol: o clique de quem lê o cardápio, as fichas e a fila (F6 do hub)', () => {
    const tokenDoFarol = () => dmsId.emitir({ aplicativo: APP_FAROL, permissoes: LEITURAS_DO_FAROL });
    const pedirPeloFarol = (mudar: Record<string, string> = {}) =>
      pedir({
        token: tokenDoFarol(),
        mudar: { redirect_uri: VOLTA_FAROL, scope: LEITURAS_DO_FAROL, conta_nome: 'Hamburgueria do Teste', conta_email: 'diretoria@farol.exemplo', ...mudar },
      });
    const trocarPeloFarol = (codigo: string | null, verificador: string) =>
      trocar(codigo, verificador, { token: tokenDoFarol(), mais: { redirect_uri: VOLTA_FAROL } });
    const lerPeloFarol = (caminho: string, ligacao: string) => chamar(caminho, { token: tokenDoFarol(), ligacao });

    it('o pedido: as três leituras e a volta da página de 01/10; vendas, preço do iFood e a volta de outro aplicativo são recusados', async () => {
      expect((await pedirPeloFarol()).r.status).toBe(201);
      for (const fora of ['pedidos.ler', 'catalogo.ifood.ler', 'custos.ler']) {
        const r = await pedirPeloFarol({ scope: `catalogo.ler ${fora}` });
        expect(r.r.status).toBe(400);
        expect(r.c.detail).toBe(`A permissão "${fora}" não pode ser pedida por este aplicativo na autorização por clique.`);
      }
      expect((await pedirPeloFarol({ redirect_uri: VOLTA_ORZUNI })).r.status).toBe(400);
      // E o contrário: o Orzuni não volta para o console do Farol.
      expect((await pedir({ token: dmsId.emitir({ aplicativo: APP_ORZUNI, permissoes: LEITURAS_DO_ORZUNI }), mudar: { redirect_uri: VOLTA_FAROL, scope: LEITURAS_DO_ORZUNI } })).r.status).toBe(400);
    });

    it('de ponta a ponta: o presidente autoriza, o Farol troca o código e lê as fichas pela ligação, só ele; não abre as vendas', async () => {
      const e = await empresa('Montagem', ['Montagem Loja']);
      const pres = await pessoa(e.tenant, 'Rui Presidente', 'presidente');
      const p = await pedirPeloFarol();
      const c: any = await (await tela(pres, p.numero, APP_FAROL)).json();
      expect(c.tela.titulo).toBe('O Farol quer ler o cardápio, as fichas técnicas e a fila da cozinha da sua loja');
      expect(c.tela.necessarias.map((x: any) => x.id)).toEqual(['catalogo.ler', 'fichas.ler', 'producao.ler']);
      expect(c.tela.confirmacao.titulo).toBe('A conta que pede é de outra empresa');

      const a = await autorizar(pres, p.numero, { lojas: e.lojas, clientId: APP_FAROL });
      expect(a.r.status).toBe(200);
      expect(`${a.volta?.origin}${a.volta?.pathname}`).toBe(VOLTA_FAROL);
      expect(a.volta?.searchParams.get('iss')).toBe(origem);
      const t = await trocarPeloFarol(a.codigo, p.verificador);
      expect(t.status).toBe(200);
      const { lojas } = (await t.json()) as any;
      segredos.push(lojas[0].ligacao);
      expect(lojas[0]).toMatchObject({ loja_id: e.lojas[0], permissoes: ['catalogo.ler', 'fichas.ler', 'producao.ler'] });

      for (const caminho of ['/integracao/catalogo', '/integracao/fichas', '/integracao/producao']) {
        expect((await lerPeloFarol(caminho, lojas[0].ligacao)).status).toBe(200);
      }
      expect((await lerPeloFarol('/integracao/pedidos', lojas[0].ligacao)).status).toBe(403);
      expect((await lerLoja(lojas[0].ligacao)).status).toBe(401); // com o token do Liame

      const r: any = await (await chamar('/aplicativos-conectados', { quem: pres })).json();
      const acesso = r.aplicativos.find((x: any) => x.cliente === 'farol').acessos[0];
      expect(acesso).toMatchObject({ ativo: true, via: 'clique', lojaId: e.lojas[0], autorizacao: { por: 'Rui Presidente', outraEmpresa: true } });
    });

    it('a loja que já tinha a chave da página de 01/10: depois do clique a chave antiga para de valer e a ligação lê', async () => {
      const e = await empresa('Antiga', ['Antiga Loja']);
      const pres = await pessoa(e.tenant, 'Lia Presidente', 'presidente');
      const antiga = (await tokensSvc.emitir(
        { tenantId: e.tenant, unidadeId: e.lojas[0], cliente: 'farol', autorizadoPor: pres.id, escopos: ['catalogo.ler', 'fichas.ler', 'producao.ler'], evidencia: 'teste' },
        dist,
      )) as any;
      segredos.push(antiga.token);
      expect((await chamar('/integracao/fichas', { token: antiga.token })).status).toBe(200);

      const p = await pedirPeloFarol();
      const a = await autorizar(pres, p.numero, { lojas: e.lojas, clientId: APP_FAROL });
      expect(a.r.status).toBe(200);
      const t = await trocarPeloFarol(a.codigo, p.verificador);
      expect(t.status).toBe(200);
      const { lojas } = (await t.json()) as any;
      segredos.push(lojas[0].ligacao);

      expect((await chamar('/integracao/fichas', { token: antiga.token })).status).toBe(401);
      expect((await lerPeloFarol('/integracao/fichas', lojas[0].ligacao)).status).toBe(200);
    });
  });

  // ───────────────────────────── o RegemCast: a empresa inteira (F6 do hub) ─────────────────────────────

  describe('o RegemCast: o clique da empresa inteira (F6 do hub)', () => {
    const TODAS_DO_REGEMCAST = ['pedidos.ler', 'clientes.telefone.ler', 'clientes.ler', 'vendas.99food.ler'];
    const tokenDoRegemcast = () => dmsId.emitir({ aplicativo: APP_REGEMCAST, permissoes: LEITURAS_DO_REGEMCAST });
    // A conta do RegemCast com a mesma raiz de CNPJ da empresa (a recomendação do plano: sem "outra empresa").
    const pedirPeloRegemcast = (raiz: string | null, mudar: Record<string, string> = {}) =>
      pedir({
        token: tokenDoRegemcast(),
        contaCnpj: raiz ? cnpjFicticio(raiz) : null,
        mudar: { redirect_uri: VOLTA_REGEMCAST, scope: LEITURAS_DO_REGEMCAST, conta_nome: 'Conta no RegemCast', conta_email: 'dono@cast.exemplo', ...mudar },
      });
    const trocarPeloRegemcast = (codigo: string | null, verificador: string) =>
      trocar(codigo, verificador, { token: tokenDoRegemcast(), mais: { redirect_uri: VOLTA_REGEMCAST } });
    const lerPeloRegemcast = (caminho: string, ligacao: string) => chamar(caminho, { token: tokenDoRegemcast(), ligacao });
    const autorizarEmpresa = (quem: Pessoa, numero: string | null, lojas: string[], opcionais: string[] = []) =>
      autorizar(quem, numero, { lojas, opcionais, clientId: APP_REGEMCAST, confirmo: false });

    it('o pedido: as leituras da empresa e a volta da ficha dele; cupom, custo, cardápio e a volta de outro aplicativo são recusados', async () => {
      expect((await pedirPeloRegemcast(null)).r.status).toBe(201);
      // Sem a 99 (o dono não autorizou a 99 no RegemCast): o pedido vale do mesmo jeito.
      expect((await pedirPeloRegemcast(null, { scope: 'pedidos.ler clientes.ler clientes.telefone.ler' })).r.status).toBe(201);
      for (const fora of ['cupons.ler', 'custos.ler', 'catalogo.ler']) {
        const r = await pedirPeloRegemcast(null, { scope: `pedidos.ler ${fora}` });
        expect(r.r.status).toBe(400);
        expect(r.c.detail).toBe(`A permissão "${fora}" não pode ser pedida por este aplicativo na autorização por clique.`);
      }
      expect((await pedirPeloRegemcast(null, { redirect_uri: VOLTA_ORZUNI })).r.status).toBe(400);
    });

    it('a página: a empresa inteira no lugar das caixas, os dados de cliente com o selo, a 99 opcional e desligada', async () => {
      const e = await empresa('Cast', ['Cast Centro', 'Cast Praia']);
      const pres = await pessoa(e.tenant, 'Caio Presidente', 'presidente');
      const p = await pedirPeloRegemcast(e.raiz);
      const c: any = await (await tela(pres, p.numero, APP_REGEMCAST)).json();
      expect(c.situacao).toBe('escolha');
      expect(c.tela.titulo).toBe('O RegemCast quer ler os clientes e as compras da sua empresa');
      expect(c.tela.modo).toBe('nova');
      expect(c.tela.ajudaLojas).toBeNull();
      expect(c.tela.lojas.map((l: any) => l.marcada)).toEqual([true, true]);
      expect(c.tela.empresaInteira).toEqual({
        titulo: 'A empresa inteira',
        ajuda: 'O RegemCast lê a empresa toda, como as campanhas: uma ligação só, para todas as lojas.',
        nome: e.nome,
        resumo: '2 lojas hoje',
        lojas: 'Cast Centro (matriz) e Cast Praia. As lojas que abrirem depois entram sozinhas.',
        aviso: 'A ligação é da empresa: não dá para deixar uma loja de fora. Para parar, revogue a ligação.',
        ja: null,
      });
      expect(c.tela.necessarias.map((x: any) => [x.id, x.dadoPessoal])).toEqual([
        ['pedidos.ler', false],
        ['clientes.telefone.ler', true],
        ['clientes.ler', true],
      ]);
      expect(c.tela.necessarias[2].motivo).toBe('Para mandar a campanha só a quem aceitou receber, e respeitar na hora quem recusou.');
      expect(c.tela.opcionais).toEqual([]);
      expect(c.tela.dadosDosClientes.map((x: any) => [x.id, x.opcional, x.semEla])).toEqual([
        ['vendas.99food.ler', true, 'Desligado: as campanhas não contam os pedidos da 99. O resto funciona.'],
      ]);
      expect(c.tela.contaQuePede.outraEmpresa).toBe(false);
      expect(c.tela.confirmacao).toBeNull();
      expect(c.tela.botoes.autorizar).toBe('Autorizar a empresa');
      expect(c.tela.nota).toMatch(/^A empresa ganha uma ligação só, que vai direto do Regem para o RegemCast/);
      expect(c.tela.rodape).toContain('a empresa e o que foi liberado');
    });

    it('de ponta a ponta: todas as lojas ou nada; UMA ligação sem loja, que lê os clientes da empresa (e a loja aberta depois); o e-mail diz "a empresa"', async () => {
      const e = await empresa('Campanha', ['Campanha Centro', 'Campanha Praia']);
      const pres = await pessoa(e.tenant, 'Cris Presidente', 'presidente', { email: 'cris@campanha.exemplo' });
      email.mockClear();
      const p = await pedirPeloRegemcast(e.raiz);
      // A ligação é da empresa: a página mandou as lojas de hoje, todas. Uma só é recusada, e o pedido continua valendo.
      const parte = await autorizarEmpresa(pres, p.numero, [e.lojas[0]]);
      expect(parte.r.status).toBe(409);
      expect(parte.c.message).toBe('As lojas da empresa mudaram desde que a página abriu. Recarregue e confira de novo.');
      const a = await autorizarEmpresa(pres, p.numero, e.lojas);
      expect(a.r.status).toBe(200);
      expect(`${a.volta?.origin}${a.volta?.pathname}`).toBe(VOLTA_REGEMCAST);
      expect(a.volta?.searchParams.get('state')).toBe(p.state);
      expect(a.volta?.searchParams.get('iss')).toBe(origem);

      const t = await trocarPeloRegemcast(a.codigo, p.verificador);
      expect(t.status).toBe(200);
      const { lojas } = (await t.json()) as any;
      expect(lojas).toHaveLength(1);
      segredos.push(lojas[0].ligacao);
      expect(lojas[0]).toMatchObject({ loja_id: null, empresa_id: e.tenant, permissoes: ['pedidos.ler', 'clientes.telefone.ler', 'clientes.ler'] });
      expect(lojas[0].lojas.map((l: any) => l.id).sort()).toEqual([...e.lojas].sort());
      expect(lojas[0].ligacao).toMatch(FORMATO_LIGACAO);
      const ativos = await q(`select unidade_id, cliente from integracao_token_loja where tenant_id = $1 and revogado_em is null`, [e.tenant]);
      expect(ativos).toEqual([{ unidade_id: null, cliente: 'regemcast' }]);

      // A ligação lê a empresa pela via do DMS ID, só com o token do RegemCast, com o que a empresa liberou E o token tem;
      // não abre as fichas. (A rota dos clientes precisa da cadeia inteira da 302: está na spec do RegemCast.)
      const loja = await lerPeloRegemcast('/integracao/loja', lojas[0].ligacao);
      expect(loja.status).toBe(200);
      expect((await loja.json()) as any).toMatchObject({ empresa_id: e.tenant, escopos: ['pedidos.ler', 'clientes.telefone.ler', 'clientes.ler'] });
      expect((await lerPeloRegemcast('/integracao/fichas', lojas[0].ligacao)).status).toBe(403);
      expect((await lerLoja(lojas[0].ligacao)).status).toBe(401); // com o token do Liame

      // "As lojas que abrirem depois entram sozinhas": a loja nova aparece na hora, sem autorizar de novo.
      const [nova] = await q(`insert into unidade (tenant_id, nome, tipo) values ($1, 'Campanha Shopping', 'filial') returning id`, [e.tenant]);
      const depois: any = await (await lerPeloRegemcast('/integracao/loja', lojas[0].ligacao)).json();
      expect(depois.lojas.map((l: any) => l.id)).toContain(nova.id);

      // A prova: o acesso sem loja em Aplicativos conectados, com todas as lojas marcadas no texto que o presidente leu.
      const r: any = await (await chamar('/aplicativos-conectados', { quem: pres })).json();
      const cast = r.aplicativos.find((x: any) => x.cliente === 'regemcast');
      expect(cast).toMatchObject({ abrangencia: 'empresa', ativos: 1 });
      expect(cast.acessos[0]).toMatchObject({ ativo: true, via: 'clique', lojaId: null, autorizacao: { por: 'Cris Presidente', versao: 3, outraEmpresa: false } });
      expect(cast.acessos[0].autorizacao.texto.lojas.map((l: any) => l.marcada)).toEqual([true, true]);
      expect(cast.acessos[0].autorizacao.texto.empresaInteira.resumo).toBe('2 lojas hoje');

      expect(await esperarAte(() => email.mock.calls.length >= 1)).toBe(true);
      expect(email.mock.calls[0][0]).toBe('cris@campanha.exemplo');
      expect(email.mock.calls[0][1]).toBe(`O RegemCast foi autorizado na empresa ${e.nome}`);
      expect(email.mock.calls[0][3]).toContain('a ler a empresa inteira (Campanha Centro, Campanha Praia e as lojas que abrirem depois) no Regem');
      expect(email.mock.calls[0][3]).toContain('Ficou desligado: vendas da 99Food.');
    });

    it('a empresa que já tinha a chave do console: a página diz desde quando, a troca soma (a 99 da chave continua) e a chave para de valer', async () => {
      const e = await empresa('Chave', ['Chave Loja']);
      const pres = await pessoa(e.tenant, 'Gil Presidente', 'presidente');
      const antiga = (await tokensSvc.emitir({ tenantId: e.tenant, cliente: 'regemcast', autorizadoPor: pres.id, escopos: TODAS_DO_REGEMCAST, evidencia: 'teste' }, dist)) as any;
      segredos.push(antiga.token);
      expect((await chamar('/integracao/loja', { token: antiga.token })).status).toBe(200);

      const p = await pedirPeloRegemcast(e.raiz);
      const c: any = await (await tela(pres, p.numero, APP_REGEMCAST)).json();
      expect(c.tela.empresaInteira.ja.permissoes.map((x: any) => x.id)).toEqual(TODAS_DO_REGEMCAST);
      expect(c.tela.empresaInteira.ja.frase).toMatch(/^O RegemCast já lê a empresa desde \d{2}\/\d{2}\/\d{4}\. O que já foi liberado continua valendo; autorizar soma/);
      const a = await autorizarEmpresa(pres, p.numero, e.lojas); // a 99 desligada no clique
      expect(a.r.status).toBe(200);
      const t = await trocarPeloRegemcast(a.codigo, p.verificador);
      expect(t.status).toBe(200);
      const { lojas } = (await t.json()) as any;
      segredos.push(lojas[0].ligacao);
      expect(lojas[0].permissoes).toEqual(TODAS_DO_REGEMCAST);

      expect((await chamar('/integracao/loja', { token: antiga.token })).status).toBe(401);
      const pelaLigacao = await lerPeloRegemcast('/integracao/loja', lojas[0].ligacao);
      expect(pelaLigacao.status).toBe(200);
      expect(((await pelaLigacao.json()) as any).escopos).toEqual(TODAS_DO_REGEMCAST);
      const [velho] = await q(`select motivo_revogacao from integracao_token_loja where id = $1`, [antiga.id]);
      expect(velho.motivo_revogacao).toBe('trocado pela autorização por clique');
    });

    it('a corrida que só o índice da 426 decide: a troca que chega no meio de outra da mesma empresa é recusada (400, nunca 500) e fica UM acesso ativo', async () => {
      const e = await empresa('Disputa', ['Disputa Loja']);
      const pres = await pessoa(e.tenant, 'Presidente Disputa', 'presidente');
      const p = await pedirPeloRegemcast(e.raiz);
      const a = await autorizarEmpresa(pres, p.numero, e.lojas);
      const [aut] = await q(`select id from integracao_autorizacao where codigo_hash = $1`, [createHash('sha256').update(a.codigo as string).digest('hex')]);
      const aux = await pool.connect();
      try {
        const pidDoAux = (await aux.query('select pg_backend_pid() as pid')).rows[0].pid as number;
        // Outra troca da mesma empresa no meio (a linha nova dela, sem loja, ainda não está gravada).
        await aux.query('begin');
        await aux.query(
          `insert into integracao_token_loja (tenant_id, unidade_id, cliente, prefixo, token_hash, escopos, autorizado_por, autorizado_por_nome, autorizado_via, autorizacao_id)
           values ($1, null, 'regemcast', 'rgm_it_Cor02', $2, '{pedidos.ler}', $3, 'Presidente Disputa', 'autorizacao_loja', $4)`,
          [e.tenant, randomBytes(32).toString('hex'), pres.id, aut.id],
        );
        const troca = trocarPeloRegemcast(a.codigo, p.verificador);
        // a troca deste teste presa no índice único, atrás desta conexão (não uma espera qualquer do banco — ERR-298)
        const esperando = await esperarAte(async () => {
          const [w] = await q(SQL_PRESOS_POR, [pidDoAux]);
          return w.n >= 1;
        });
        expect(esperando).toBe(true);
        await aux.query('commit');
        const r = await troca;
        expect(r.status).toBe(400);
        expect(await r.json()).toMatchObject({ detail: 'Outra autorização desta empresa terminou agora mesmo. Peça a autorização de novo.' });
      } finally {
        aux.release();
      }
      const [n] = await q(`select count(*)::int n from integracao_token_loja where tenant_id = $1 and unidade_id is null and revogado_em is null`, [e.tenant]);
      expect(n.n).toBe(1);
    });
  });

  // ───────────────────────────── o GoGeM: o totem, que lança venda (F6 do hub) ─────────────────────────────

  describe('o GoGeM: o clique do totem, loja por loja (F6 do hub)', () => {
    const tokenDoGogem = () => dmsId.emitir({ aplicativo: APP_GOGEM, permissoes: TOTEM });

    it('de ponta a ponta: a página diz que lança venda, o presidente marca a loja do totem e a troca entrega a ligação dela', async () => {
      const e = await empresa('Totem', ['Totem Centro', 'Totem Praia']);
      const pres = await pessoa(e.tenant, 'Tito Presidente', 'presidente', { email: 'tito@totem.exemplo' });
      email.mockClear();
      const p = await pedir({ token: tokenDoGogem(), contaCnpj: cnpjFicticio(e.raiz), mudar: { redirect_uri: VOLTA_GOGEM, scope: TOTEM, conta_nome: 'Totem no GoGeM' } });
      expect(p.r.status).toBe(201);
      // Leitura da porta e a volta de outro aplicativo não entram no pedido do totem.
      expect((await pedir({ token: tokenDoGogem(), mudar: { redirect_uri: VOLTA_GOGEM, scope: 'totem.catalogo.ler pedidos.ler' } })).r.status).toBe(400);
      expect((await pedir({ token: tokenDoGogem(), mudar: { redirect_uri: VOLTA_REGEMCAST, scope: TOTEM } })).r.status).toBe(400);

      const c: any = await (await tela(pres, p.numero, APP_GOGEM)).json();
      expect(c.tela.titulo).toBe('O GoGeM quer ler o cardápio e lançar as vendas do totem das suas lojas');
      expect(c.tela.necessarias.map((x: any) => x.rotulo)).toEqual(['Cardápio do totem', 'Pausar produtos no totem', 'Lançar a venda do totem']);
      expect(c.tela.lojas.map((l: any) => l.marcada)).toEqual([false, false]);
      expect(c.tela.confirmacao).toBeNull(); // a conta com a mesma raiz de CNPJ

      const a = await autorizar(pres, p.numero, { lojas: [e.lojas[0]], clientId: APP_GOGEM, confirmo: false });
      expect(a.r.status).toBe(200);
      expect(`${a.volta?.origin}${a.volta?.pathname}`).toBe(VOLTA_GOGEM);
      const t = await trocar(a.codigo, p.verificador, { token: tokenDoGogem(), mais: { redirect_uri: VOLTA_GOGEM } });
      expect(t.status).toBe(200);
      const { lojas } = (await t.json()) as any;
      expect(lojas).toHaveLength(1);
      segredos.push(lojas[0].ligacao);
      expect(lojas[0]).toMatchObject({ loja_id: e.lojas[0], permissoes: TOTEM.split(' ') });
      const [acesso] = await q(`select cliente, unidade_id from integracao_token_loja where tenant_id = $1 and revogado_em is null`, [e.tenant]);
      expect(acesso).toEqual({ cliente: 'gogem', unidade_id: e.lojas[0] });

      // A ligação do totem não lê nada da porta (as rotas do totem são provadas na credencial-totem.spec).
      expect((await chamar('/integracao/pedidos', { token: tokenDoGogem(), ligacao: lojas[0].ligacao })).status).toBe(403);
      expect(await esperarAte(() => email.mock.calls.length >= 1)).toBe(true);
      expect(email.mock.calls[0][1]).toBe('O GoGeM foi autorizado na loja Totem Centro');
      expect(email.mock.calls[0][3]).toContain('O GoGeM pode ver: cardápio do totem, pausar produtos no totem e lançar a venda do totem.');
    });
  });

  // ───────────────────────────── o RegeMBoard: o menu nas TVs (F6 do hub, mig 429) ─────────────────────────────

  describe('o RegeMBoard: o clique do menu nas TVs, loja por loja e só leitura (F6 do hub)', () => {
    const tokenDoBoard = () => dmsId.emitir({ aplicativo: APP_REGEMBOARD, permissoes: DISPONIBILIDADE });

    it('de ponta a ponta: a página diz que só lê, o presidente marca a loja da TV e a troca entrega a ligação dela', async () => {
      const e = await empresa('Telão', ['Telão Centro', 'Telão Praia']);
      const pres = await pessoa(e.tenant, 'Tânia Presidente', 'presidente', { email: 'tania@telao.exemplo' });
      email.mockClear();
      const p = await pedir({ token: tokenDoBoard(), contaCnpj: cnpjFicticio(e.raiz), mudar: { redirect_uri: VOLTA_REGEMBOARD, scope: DISPONIBILIDADE, conta_nome: 'Telão no RegeMBoard' } });
      expect(p.r.status).toBe(201);
      // Leitura de vendas e a volta de outro aplicativo não entram no pedido do RegeMBoard.
      expect((await pedir({ token: tokenDoBoard(), mudar: { redirect_uri: VOLTA_REGEMBOARD, scope: 'catalogo.ler pedidos.ler' } })).r.status).toBe(400);
      expect((await pedir({ token: tokenDoBoard(), mudar: { redirect_uri: VOLTA_GOGEM, scope: DISPONIBILIDADE } })).r.status).toBe(400);

      const c: any = await (await tela(pres, p.numero, APP_REGEMBOARD)).json();
      expect(c.tela.titulo).toBe('O RegeMBoard quer ler o cardápio e o que está esgotado das suas lojas');
      expect(c.tela.necessarias.map((x: any) => x.rotulo)).toEqual(['Produtos e adicionais', 'O que está esgotado agora']);
      expect(c.tela.lojas.map((l: any) => l.marcada)).toEqual([false, false]);

      const a = await autorizar(pres, p.numero, { lojas: [e.lojas[0]], clientId: APP_REGEMBOARD, confirmo: false });
      expect(a.r.status).toBe(200);
      expect(`${a.volta?.origin}${a.volta?.pathname}`).toBe(VOLTA_REGEMBOARD);
      const t = await trocar(a.codigo, p.verificador, { token: tokenDoBoard(), mais: { redirect_uri: VOLTA_REGEMBOARD } });
      expect(t.status).toBe(200);
      const { lojas } = (await t.json()) as any;
      expect(lojas).toHaveLength(1);
      segredos.push(lojas[0].ligacao);
      expect(lojas[0]).toMatchObject({ loja_id: e.lojas[0], permissoes: DISPONIBILIDADE.split(' ') });
      const [acesso] = await q(`select cliente, unidade_id, escopos from integracao_token_loja where tenant_id = $1 and revogado_em is null`, [e.tenant]);
      expect(acesso).toEqual({ cliente: 'regemboard', unidade_id: e.lojas[0], escopos: DISPONIBILIDADE.split(' ') });

      // A ligação lê o catálogo e não as vendas.
      expect((await chamar('/integracao/pedidos', { token: tokenDoBoard(), ligacao: lojas[0].ligacao })).status).toBe(403);
      expect(await esperarAte(() => email.mock.calls.length >= 1)).toBe(true);
      expect(email.mock.calls[0][1]).toBe('O RegeMBoard foi autorizado na loja Telão Centro');
    });
  });
});
