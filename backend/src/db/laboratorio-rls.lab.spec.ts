import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import * as http from 'node:http';
import * as net from 'node:net';
import { Client, Pool } from 'pg';
import { hojeISO } from '../common/data';
import { semearVolume } from './laboratorio-rls-volume.teste-spec';
import { PAPEL_DA_BARREIRA } from './pool-com-empresa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LABORATÓRIO DA SEGUNDA BARREIRA (AG0, A18, etapas E2 e E3; docs/rls-multitenant.md, "Relatório da E2" e "Relatório da E3").
//
// FORA DO CI: só roda com LAB_RLS_URL, a conexão de SUPERUSUÁRIO de um banco de teste LOCAL montado como o da nuvem
// (todas as migrations, também as só da nuvem: `apply-all-local.mjs` sem EDGE_MODE). Recusa qualquer outro endereço.
//
// O que ele faz:
//  1. confere que o banco tem a migration 615 e usa o papel e as regras DE VERDADE (na E2 ele montava as próprias): a função
//     `barreira_por_empresa()` roda de novo e diz o que faltava; a tabela sem regra está fechada, e o toque nela aparece
//     no relatório como recusa do banco;
//  2. sobe a API inteira (o AppModule) com o caminho com a empresa ligado e a rede de fora bloqueada;
//  3. cria duas empresas pelo caminho do código (o cadastro pendente gravado aqui; o passo do código pela rota) e
//     aplica o assistente de início — o da empresa A já pelo caminho com a empresa, o da B pelo de sempre;
//  4. chama cada rota GET sem parâmetro no caminho, como a empresa A: sem a barreira, com a barreira e sem de novo
//     (a segunda leitura sem a barreira diz se a resposta muda sozinha);
//  5. com a barreira, cada leitura do papel com a empresa roda de novo pela conexão de sempre: se a de sempre devolve
//     MAIS linhas, a consulta lia fora da empresa (ou uma linha sem empresa, ou uma filha de outra empresa);
//  6. anota as recusas do banco (42501 e as outras), a consulta fora do contexto (`SemEmpresaNoBanco`), a chamada à
//     rede de fora e as idas ao banco de cada pedido nos dois caminhos.
// Com `LAB_RLS_VOLUME` (a E4, antes das lojas), a empresa A ganha o volume de uma loja de verdade — clientes, vendas, pedidos e mensagens
// inventados, `laboratorio-rls-volume.teste-spec.ts` —, e cada leitura do caminho é explicada pelo banco nos dois lados: quantos blocos ela toca sem e
// com a separação. É a conta que não depende do relógio; a que toca muito mais com a separação perdeu o índice.
// Grava o relatório em LAB_RLS_SAIDA (JSON). Não reprova por achado: o relatório é o resultado.

const URL_LAB = process.env.LAB_RLS_URL;
const SAIDA = process.env.LAB_RLS_SAIDA;
/** O volume da empresa A: 1 = o de uma loja piloto (20 mil vendas em 5 meses); 0, o padrão = as poucas linhas do assistente. */
const VOLUME = Number(process.env.LAB_RLS_VOLUME ?? 0) || 0;
/** As idas simuladas da medida do tempo, em ms (`LAB_RLS_ATRASOS`; vazio = sem a medida, só as respostas e as recusas). */
const ATRASOS = (process.env.LAB_RLS_ATRASOS ?? '0,2,5').split(',').map((x) => x.trim()).filter(Boolean).map(Number);
/** Quantas vezes cada rota é chamada de cada jeito na medida do tempo (`LAB_RLS_VEZES`, ímpar: vale a mediana). */
const VEZES = Math.max(1, Number(process.env.LAB_RLS_VEZES ?? 3) || 3);
/** A conexão física do caminho com a empresa: o login é o mesmo dos dois caminhos, então a marca vai na conexão. */
const DO_CAMINHO = Symbol('lab.conexaoDoCaminho');
const descrever = URL_LAB && SAIDA ? describe : describe.skip;
if (!URL_LAB || !SAIDA) console.warn('laboratorio-rls: sem LAB_RLS_URL e LAB_RLS_SAIDA — PULADO (só roda à mão; docs/rls-multitenant.md)');

jest.setTimeout(45 * 60_000);

type Modo = 'sem' | 'com';
type Contagem = { direto: number; diretoTransacao: number; rls: number; rlsTransacao: number };
const idasDe = (c: Contagem) => c.direto + c.diretoTransacao + c.rls + c.rlsTransacao;
const soma = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const quantil = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0;
};

const rotaDoPedido = new AsyncLocalStorage<string>();
const LOCAIS = new Set([undefined, '', 'localhost', '127.0.0.1', '::1']);
const corta = (s: unknown, n = 400) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** As tabelas citadas numa consulta (o `from`, o `join`, o `update` e o `into`), para agrupar os achados. */
function tabelasDa(texto: string): string[] {
  const achadas = new Set<string>();
  for (const m of texto.matchAll(/\b(?:from|join|update|into)\s+(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?/gi)) achadas.add(m[1].toLowerCase());
  return [...achadas].filter((t) => !['select', 'lateral', 'unnest', 'jsonb_array_elements', 'generate_series'].includes(t)).sort();
}

/** A resposta sem o que muda sozinho entre duas leituras (a hora), para comparar os dois caminhos. */
function impressaoDoCorpo(texto: string): string {
  const semHora = texto.replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, 'H');
  return createHash('sha256').update(semHora).digest('hex').slice(0, 16);
}

/** Um CNPJ numérico válido (os dois dígitos verificadores pela regra da Receita). */
function cnpjDeTeste(): string {
  const base = Array.from({ length: 12 }, () => randomInt(0, 10));
  const dv = (ns: number[]) => {
    const pesos = ns.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = ns.reduce((s, n, i) => s + n * pesos[i], 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(base);
  const d2 = dv([...base, d1]);
  return [...base, d1, d2].join('');
}

descrever('laboratório da segunda barreira (A18, E2)', () => {
  let superPool: Pool;
  let comparacao: Pool;
  let app: any;
  let porta = 0;
  let medir = false;
  let compararLigado = true;
  let atrasoMs = 0;
  let modoAtual: Modo = 'sem';
  const contagens = new Map<string, Contagem>();
  const diferencas = new Map<string, { tabelas: string[]; texto: string; rotas: Set<string>; vezes: number; rls: number; direto: number }>();
  const erros = new Map<string, { codigo: string; mensagem: string; texto: string; rotas: Set<string>; vezes: number }>();
  const semEmpresa = new Map<string, { onde: string; rotas: Set<string>; vezes: number }>();
  const redeBloqueada = new Map<string, Set<string>>();
  const puladas = { trava: 0, cteQueGrava: 0, funcaoComEfeito: 0, falhaNaComparacao: 0, falhaNoPlano: 0 };
  type Plano = { blocos: number; ms: number };
  const planos = new Map<string, { tabelas: string[]; texto: string; rotas: Set<string>; sem: Plano; com: Plano }>();
  const restaurar: (() => void)[] = [];

  // A rota sai do contexto assíncrono do pedido. Limite da medida (ERR-1820): o pg-pool atende a consulta que esperou
  // conexão no contexto de quem DEVOLVEU a conexão, então no caminho de sempre, com o pool cheio, ela conta para outra
  // rota (ou nenhuma). O caminho com a empresa espera a conexão com `await` e conta certo. O tempo é pelo relógio.
  const chaveDaRota = () => rotaDoPedido.getStore() || '';
  const contar = (rota: string, lado: keyof Contagem) => {
    const k = `${modoAtual}|${rota}`;
    const c = contagens.get(k) ?? { direto: 0, diretoTransacao: 0, rls: 0, rlsTransacao: 0 };
    c[lado]++;
    contagens.set(k, c);
  };
  // As consultas de cada rodada de cada rota (o começo do texto), para a rota que muda de contagem entre os caminhos.
  const textos = new Map<string, string[]>();
  const tabelasNoCaminho = new Map<string, Set<string>>();
  const guardarTexto = (rota: string, texto: string | undefined) => {
    const k = `${modoAtual}|${rota}`;
    const l = textos.get(k) ?? [];
    l.push(String(texto ?? '(sem texto)').replace(/\s+/g, ' ').trim().slice(0, 140));
    textos.set(k, l);
  };
  /** O que a lista `a` tem a mais que a `b` (como conjunto com repetição). */
  const aMais = (a: string[], b: string[]) => {
    const resto = new Map<string, number>();
    for (const t of b) resto.set(t, (resto.get(t) ?? 0) + 1);
    const fora: string[] = [];
    for (const t of a) {
      const n = resto.get(t) ?? 0;
      if (n > 0) resto.set(t, n - 1);
      else fora.push(t);
    }
    return fora;
  };

  function anotarDiferenca(rota: string, texto: string, rls: number, direto: number) {
    const t = corta(texto, 600);
    const d = diferencas.get(t) ?? { tabelas: tabelasDa(t), texto: t, rotas: new Set<string>(), vezes: 0, rls, direto };
    d.rotas.add(rota);
    d.vezes++;
    diferencas.set(t, d);
  }
  function anotarErro(rota: string, texto: unknown, e: any) {
    const codigo = String(e?.code ?? e?.name ?? 'sem código');
    const mensagem = corta(e?.message, 240);
    const k = `${codigo}|${mensagem}`;
    const x = erros.get(k) ?? { codigo, mensagem, texto: corta(texto, 400), rotas: new Set<string>(), vezes: 0 };
    x.rotas.add(rota);
    x.vezes++;
    erros.set(k, x);
  }

  /** A rede de fora fica bloqueada: só o próprio computador (o banco de teste e a API do laboratório). */
  function bloquearRedeDeFora() {
    const original = net.Socket.prototype.connect;
    (net.Socket.prototype as any).connect = function (this: net.Socket, ...args: any[]) {
      let o = args[0];
      if (Array.isArray(o)) o = o[0];
      let host: string | undefined;
      let caminho: string | undefined;
      if (o && typeof o === 'object') {
        host = o.host;
        caminho = o.path;
      } else if (typeof o === 'number' || (typeof o === 'string' && /^\d+$/.test(o))) host = typeof args[1] === 'string' ? args[1] : undefined;
      else if (typeof o === 'string') caminho = o;
      if (!caminho && !LOCAIS.has(host)) {
        const rota = chaveDaRota() || '(fora de um pedido)';
        const s = redeBloqueada.get(String(host)) ?? new Set<string>();
        s.add(rota);
        redeBloqueada.set(String(host), s);
        process.nextTick(() => this.destroy(new Error(`laboratório: rede de fora bloqueada (${host})`)));
        return this;
      }
      return (original as any).apply(this, args);
    };
    restaurar.push(() => (net.Socket.prototype.connect = original));
  }

  /** Cada consulta de um pedido: contada pelo lado (o papel com a empresa ou a conexão de sempre); a leitura com a
   * empresa roda de novo pela de sempre, e a recusa do banco fica anotada. */
  /** A leitura com a empresa roda de novo pela conexão de sempre. A comparação espera a leitura: a de sempre vê o mesmo
   * instante (a gravação que vem depois no mesmo pedido ainda não aconteceu). O que a transação aberta gravou e não
   * confirmou só a leitura com a empresa vê — a de sempre devolve MENOS, e isso não é achado. Fica de fora a leitura
   * que trava, grava ou mexe em algo (repeti-la por outra conexão esperaria a trava da primeira para sempre). */
  async function comparar(rota: string, texto: string | undefined, valores: any, rowMode: any, r: any) {
    if (!compararLigado || typeof texto !== 'string') return;
    const t = texto.trim();
    if (!/^(select|with)\b/i.test(t) || /set_config\(/i.test(t)) return;
    if (/\bfor\s+(update|share|no\s+key\s+update|key\s+share)\b/i.test(t)) puladas.trava++;
    else if (/^with\b/i.test(t) && /\b(insert\s+into|update\s+\S+\s+set|delete\s+from)\b/i.test(t)) puladas.cteQueGrava++;
    else if (/pg_advisory|pg_try_advisory|nextval\s*\(|setval\s*\(|pg_notify\s*\(|pg_sleep/i.test(t)) puladas.funcaoComEfeito++;
    else {
      const nRls = Array.isArray(r?.rows) ? r.rows.length : Number(r?.rowCount ?? 0);
      try {
        const rb: any = await comparacao.query({ text: t, values: valores, rowMode } as any);
        if (rb.rows.length > nRls) anotarDiferenca(rota, t, nRls, rb.rows.length);
      } catch {
        puladas.falhaNaComparacao++;
      }
      if (VOLUME) await compararPlano(rota, t, valores);
    }
  }

  /** Quantos blocos a mesma leitura toca sem e com a separação (uma vez por texto e por rota: os valores mudam pouco dentro dela). */
  async function compararPlano(rota: string, texto: string, valores: any) {
    const chave = `${rota}|${texto}`;
    if (planos.has(chave)) return;
    const explicar = async (comPapel: boolean): Promise<Plano> => {
      const c = await comparacao.connect();
      try {
        await c.query('begin read only');
        await c.query('set local max_parallel_workers_per_gather = 0');
        if (comPapel) await c.query(`select set_config('app.tenant', $1, true), set_config('role', $2, true)`, [empresas.A.id, PAPEL_DA_BARREIRA]);
        const { rows } = await c.query({ text: `explain (analyze, buffers, timing off, format json) ${texto}`, values: valores } as any);
        const x = rows[0]['QUERY PLAN'][0];
        return { blocos: x.Plan['Shared Hit Blocks'] + x.Plan['Shared Read Blocks'], ms: Math.round((x['Execution Time'] + x['Planning Time']) * 10) / 10 };
      } finally {
        await c.query('rollback').catch(() => undefined);
        c.release();
      }
    };
    try {
      planos.set(chave, { tabelas: tabelasDa(texto), texto: corta(texto, 900), rotas: new Set([rota]), sem: await explicar(false), com: await explicar(true) });
    } catch {
      puladas.falhaNoPlano++;
    }
  }

  function vigiarConsultas() {
    const original = Client.prototype.query as any;
    (Client.prototype as any).query = function (this: any, cfg: any, values?: any, cb?: any) {
      const params = this.connectionParameters ?? {};
      const daComparacao = params.application_name === 'lab-comparacao';
      if (daComparacao) return original.call(this, cfg, values, cb);
      const rota = medir ? chaveDaRota() : undefined;
      const ehRls = this[DO_CAMINHO] === true;
      const texto: string | undefined = typeof cfg === 'string' ? cfg : cfg?.text;
      if (rota) {
        const deTransacao = typeof texto === 'string' && /^\s*(begin|commit|rollback)\b/i.test(texto);
        contar(rota, ehRls ? (deTransacao ? 'rlsTransacao' : 'rls') : deTransacao ? 'diretoTransacao' : 'direto');
        guardarTexto(rota, texto);
        // As tabelas que o caminho com a empresa toca: a E3 decide pela lista quais das sem regra por empresa ele lê.
        if (ehRls && typeof texto === 'string') {
          for (const t of tabelasDa(texto)) {
            const s = tabelasNoCaminho.get(t) ?? new Set<string>();
            s.add(rota);
            tabelasNoCaminho.set(t, s);
          }
        }
      }
      const comparando = !!rota && ehRls;
      if (atrasoMs <= 0 && !comparando) return original.call(this, cfg, values, cb);
      const valores = Array.isArray(values) ? values : typeof cfg === 'string' ? undefined : cfg?.values;
      // A ida simulada (cada chamada é uma ida e volta ao banco: a resposta chega `atrasoMs` depois) e, na leitura com a
      // empresa, a comparação — nas três formas de chamar: a promessa, a função de retorno (a do `pool.query` do caminho
      // de sempre) e o objeto que o pg executa (a consulta numa ida só do caminho com a empresa).
      const esperar = () => (atrasoMs > 0 ? new Promise((ok) => setTimeout(ok, atrasoMs)) : Promise.resolve());
      const aoResponder = async (r: any) => {
        await esperar();
        if (comparando) await comparar(rota!, texto, valores, cfg?.rowMode, r);
        return r;
      };
      const aoFalhar = async (e: any) => {
        await esperar();
        if (comparando) anotarErro(rota!, texto, e);
        throw e;
      };
      const embrulhar = (f: (...a: any[]) => void) => (e: any, r: any) =>
        void (e ? aoFalhar(e) : aoResponder(r)).then(
          (r2) => f(null, r2),
          (e2) => f(e2),
        );
      if (cfg && typeof cfg.submit === 'function' && typeof cfg.callback === 'function') cfg.callback = embrulhar(cfg.callback);
      else if (typeof values === 'function') values = embrulhar(values);
      else if (typeof cb === 'function') cb = embrulhar(cb);
      const res = original.call(this, cfg, values, cb);
      if (res && typeof res.then === 'function') return res.then(aoResponder, aoFalhar);
      return res;
    };
    restaurar.push(() => ((Client.prototype as any).query = original));
  }

  async function vigiarSemEmpresa() {
    const { PoolComEmpresa, SemEmpresaNoBanco } = await import('./pool-com-empresa');
    for (const metodo of ['query', 'connect'] as const) {
      const original = (PoolComEmpresa.prototype as any)[metodo];
      (PoolComEmpresa.prototype as any)[metodo] = function (this: any, ...args: any[]) {
        // O pool abre a conexão física na primeira consulta: a marca entra antes dela.
        if (!this[DO_CAMINHO]) {
          this[DO_CAMINHO] = true;
          this.on('connect', (client: any) => (client[DO_CAMINHO] = true));
        }
        const rota = chaveDaRota() || '(fora de um pedido)';
        const anotar = (e: any) => {
          if (!(e instanceof SemEmpresaNoBanco)) return;
          const onde = corta(String(e.stack ?? '').split('\n').filter((l) => /src[\\/]/.test(l) && !/pool-com-empresa|laboratorio-rls/.test(l)).slice(0, 4).join(' | '), 500);
          const k = `${metodo}|${onde}`;
          const x = semEmpresa.get(k) ?? { onde: `${metodo}: ${onde || '(sem linha do código no rastro)'}`, rotas: new Set<string>(), vezes: 0 };
          x.rotas.add(rota);
          x.vezes++;
          semEmpresa.set(k, x);
        };
        try {
          const r = original.apply(this, args);
          if (r && typeof r.then === 'function') r.then(undefined, anotar);
          return r;
        } catch (e) {
          anotar(e);
          throw e;
        }
      };
      restaurar.push(() => ((PoolComEmpresa.prototype as any)[metodo] = original));
    }
  }

  /** O papel e as regras de verdade: a migration 615 já rodou neste banco, e a função completa o que faltar. */
  async function lerRegras() {
    const { rows } = await superPool.query(`select to_regprocedure('public.barreira_por_empresa(text,text)') is not null as ok`);
    if (!rows[0].ok) throw new Error('laboratório: o banco não tem a migration 615 (monte com todas as migrations, sem EDGE_MODE)');
    const { rows: postasAgora } = await superPool.query('select * from public.barreira_por_empresa()');
    const { rows: classificacao } = await superPool.query(
      `select c.relname::text as tabela,
              coalesce((select string_agg(p.polname::text, ' + ' order by p.polname) from pg_policy p
                         where p.polrelid = c.oid and (select r.oid from pg_roles r where r.rolname = $1) = any (p.polroles)), 'fechada') as regra
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p')
        order by 1`,
      [PAPEL_DA_BARREIRA],
    );
    return { classificacao: classificacao as { tabela: string; regra: string }[], postasAgora };
  }

  /** Um pedido à API do laboratório (pelo próprio computador), com a marca da rota para a contagem. */
  function chamar(metodo: string, caminho: string, opcoes: { token?: string; corpo?: unknown; rota?: string; unidade?: string } = {}) {
    return new Promise<{ status: number; corpo: string; ms: number }>((resolve) => {
      const corpo = opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo);
      const inicio = process.hrtime.bigint();
      const req = http.request(
        {
          host: '127.0.0.1',
          port: porta,
          method: metodo,
          path: caminho,
          headers: {
            'cf-connecting-ip': `10.${randomInt(0, 255)}.${randomInt(0, 255)}.${randomInt(1, 255)}`,
            'x-lab-rota': opcoes.rota ?? `${metodo} ${caminho}`,
            ...(opcoes.token ? { authorization: `Bearer ${opcoes.token}` } : {}),
            ...(opcoes.unidade ? { 'x-unidade-id': opcoes.unidade } : {}),
            ...(corpo ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(corpo) } : {}),
          },
          timeout: 20_000,
        },
        (res) => {
          const partes: Buffer[] = [];
          res.on('data', (p) => partes.push(p));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, corpo: Buffer.concat(partes).toString('utf8'), ms: Number(process.hrtime.bigint() - inicio) / 1e6 }));
          res.on('error', () => resolve({ status: -2, corpo: '', ms: Number(process.hrtime.bigint() - inicio) / 1e6 }));
        },
      );
      req.on('timeout', () => req.destroy(new Error('prazo')));
      req.on('error', () => resolve({ status: -1, corpo: '', ms: Number(process.hrtime.bigint() - inicio) / 1e6 }));
      if (corpo) req.write(corpo);
      req.end();
    });
  }

  const empresas: Record<'A' | 'B', { id: string; unidade: string; token: string; claims: any }> = {} as any;
  let jwt: any;

  async function criarEmpresa(rotulo: 'A' | 'B') {
    const bcrypt = await import('bcryptjs');
    const email = `lab-${rotulo.toLowerCase()}-${randomUUID().slice(0, 8)}@exemplo.test`;
    const usuario = `lab_${rotulo.toLowerCase()}_${randomBytes(3).toString('hex')}`;
    const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const cnpj = cnpjDeTeste();
    const payload = {
      empresaNome: `Laboratório ${rotulo}`,
      cnpj,
      nome: `Pessoa ${rotulo}`,
      email,
      usuario,
      senhaHash: await bcrypt.hash(randomBytes(12).toString('hex'), 4),
      endereco: null,
    };
    await superPool.query(
      `insert into cadastro_pendente (email, cnpj, codigo_hash, payload, expira_em) values ($1, $2, $3, $4, now() + interval '15 minutes')`,
      [email, cnpj, await bcrypt.hash(codigo, 4), JSON.stringify(payload)],
    );
    const r = await chamar('POST', '/api/v1/auth/verificar-cadastro', { corpo: { email, codigo }, rota: `cadastro ${rotulo}` });
    if (r.status >= 300) throw new Error(`o cadastro da empresa ${rotulo} não passou: ${r.status} ${corta(r.corpo, 200)}`);
    const { access_token, user } = JSON.parse(r.corpo);
    const { rows } = await superPool.query(`select id from unidade where tenant_id = $1 order by (tipo = 'matriz') desc, id limit 1`, [user.tenantId]);
    empresas[rotulo] = { id: user.tenantId, unidade: rows[0]?.id, token: access_token, claims: jwt.decode(access_token) };
  }

  /** Uma sessão nova da mesma pessoa (o mesmo conteúdo do token do login, outro número): se uma rota encerrar a
   * sessão, as seguintes não viram 401 à toa. */
  function sessaoNova(rotulo: 'A' | 'B') {
    const { jti: _j, iat: _i, exp: _e, ...resto } = empresas[rotulo].claims;
    empresas[rotulo].token = jwt.sign({ ...resto, jti: randomUUID() }, { expiresIn: '12h' });
  }

  async function aplicarAssistente(rotulo: 'A' | 'B') {
    const e = empresas[rotulo];
    const bp = await chamar('GET', '/api/v1/onboarding/blueprint?ramo=food_service', { token: e.token, rota: `assistente ${rotulo}` });
    const modelo = JSON.parse(bp.corpo);
    const corpo = {
      unidadeId: e.unidade,
      ramo: 'food_service',
      setores: modelo.setores.map((s: any) => s.nome),
      funcoes: modelo.setores.flatMap((s: any) => s.funcoes.map((f: any) => f.nome)),
      escalas: modelo.escalas,
      criarInsumos: true,
    };
    return chamar('POST', '/api/v1/onboarding/wizard', { token: e.token, corpo, rota: `POST /api/v1/onboarding/wizard (${rotulo})`, unidade: e.unidade });
  }

  /** As gravações de dinheiro, documento e pessoa pela rota, como a tela faz (a A com a barreira, a B sem). */
  async function fluxosDeGravacao(rotulo: 'A' | 'B', m: Modo) {
    modo(m);
    sessaoNova(rotulo);
    const e = empresas[rotulo];
    const passos: { passo: string; status: number; corpo?: string }[] = [];
    const chave = () => `lab-${randomBytes(6).toString('hex')}`;
    const passo = async (nome: string, metodo: string, caminho: string, corpo: unknown) => {
      const r = await chamar(metodo, caminho, { token: e.token, corpo, rota: `${nome} (${rotulo})`, unidade: e.unidade });
      passos.push({ passo: nome, status: r.status, corpo: r.status >= 300 ? corta(r.corpo, 240) : undefined });
      if (r.status >= 300) return null;
      try {
        return JSON.parse(r.corpo || 'null');
      } catch {
        return null;
      }
    };
    const hoje = hojeISO();
    const forn = await passo('fornecedor', 'POST', '/api/v1/fornecedores', { nome: 'Fornecedor do laboratório', chave: chave() });
    const tit = await passo('conta a pagar', 'POST', '/api/v1/financeiro/titulos', {
      tipo: 'pagar', descricao: 'Conta do laboratório', valor: 123.45, vencimento: hoje, fornecedorId: forn?.id, unidadeId: e.unidade, chave: chave(),
    });
    if (tit?.id) await passo('pagar a conta', 'POST', `/api/v1/financeiro/titulos/${tit.id}/pagar`, { chave: chave() });
    const receber = await passo('conta a receber', 'POST', '/api/v1/financeiro/titulos', {
      tipo: 'receber', descricao: 'Recebimento do laboratório', valor: 50, vencimento: hoje, unidadeId: e.unidade, chave: chave(),
    });
    if (receber?.id) await passo('receber a conta', 'POST', `/api/v1/financeiro/titulos/${receber.id}/pagar`, { chave: chave() });
    const funcao = (await superPool.query(`select id from funcao where tenant_id = $1 and categoria <> 'presidente' order by nome limit 1`, [e.id])).rows[0]?.id;
    await passo('pessoa', 'POST', '/api/v1/colaboradores', { nome: 'Pessoa do laboratório', funcaoId: funcao, vinculo: 'clt', unidadeId: e.unidade });
    const item = (await superPool.query(`select id, unidade_medida from item_estoque where tenant_id = $1 order by nome limit 1`, [e.id])).rows[0];
    await passo('desperdício', 'POST', '/api/v1/desperdicios', {
      descricao: 'Perda do laboratório', itemId: item?.id, quantidade: 1, unidadeMedida: item?.unidade_medida ?? 'un', motivo: 'vencido', unidadeId: e.unidade, chave: chave(),
    });
    const doc = await passo('documento', 'POST', '/api/v1/documentos', { tipo: 'comunicado', titulo: 'Comunicado do laboratório', unidadeId: e.unidade, conteudo: { texto: 'teste' } });
    if (doc?.id) {
      await passo('publicar o documento', 'POST', `/api/v1/documentos/${doc.id}/publicar`, {});
      await passo('ciência do documento', 'POST', `/api/v1/documentos/${doc.id}/ciencia`, {});
    }
    const ck = await passo('checklist', 'POST', '/api/v1/checklists', { unidadeId: e.unidade, nome: 'Abertura do laboratório' });
    if (ck?.id) await passo('item do checklist', 'POST', `/api/v1/checklists/${ck.id}/itens`, { descricao: 'Conferir a geladeira', ordem: 1 });
    await passo('abrir o caixa de entregas', 'POST', '/api/v1/financeiro/caixa/abrir', { origem: 'delivery', valorAbertura: 100 });
    return passos;
  }

  function modo(m: Modo) {
    modoAtual = m;
    process.env.RLS_EMPRESAS = m === 'com' ? empresas.A?.id ?? '' : '';
  }

  beforeAll(async () => {
    const u = new URL(URL_LAB as string);
    if (!['localhost', '127.0.0.1'].includes(u.hostname) || !/^\/regem_[a-z0-9_]+$/.test(u.pathname)) {
      throw new Error('laboratório: LAB_RLS_URL precisa ser um banco de teste local (regem_…)');
    }
    superPool = new Pool({ connectionString: URL_LAB, max: 4 });
    const cmp = new URL(URL_LAB as string);
    cmp.searchParams.set('application_name', 'lab-comparacao');
    comparacao = new Pool({ connectionString: cmp.toString(), max: 4 });

    process.env.DATABASE_URL = URL_LAB;
    process.env.RLS_EMPRESAS = randomUUID(); // só para o segundo db nascer com a API: cada pedido liga e desliga em `modo`
    process.env.ROTINAS_DESLIGADAS = '1';
    process.env.JWT_SECRET = randomBytes(32).toString('hex');
    process.env.TRUST_CLOUDFLARE = 'true';
    delete process.env.EDGE_MODE;
    const { JwtService } = await import('@nestjs/jwt');
    jwt = new JwtService({ secret: process.env.JWT_SECRET });

    bloquearRedeDeFora();
    vigiarConsultas();
    await vigiarSemEmpresa();
  });

  afterAll(async () => {
    try {
      if (app) await app.close();
    } catch {
      /* segue a limpeza */
    }
    for (const r of restaurar.reverse()) r();
    await comparacao?.end();
    await superPool?.end();
  });

  it('roda as rotas sem e com a barreira e grava o relatório', async () => {
    const inicio = Date.now();
    const { classificacao, postasAgora } = await lerRegras();

    const { NestFactory } = await import('@nestjs/core');
    const { ValidationPipe } = await import('@nestjs/common');
    const { AppModule } = await import('../app.module');
    const { ROTAS_FORA_DO_PREFIXO } = await import('../modules/integracao-api/ligacao.regras');
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    app.use((req: any, _res: any, next: any) => rotaDoPedido.run(String(req.headers['x-lab-rota'] ?? ''), next));
    app.set('trust proxy', 1);
    app.setGlobalPrefix('api/v1', { exclude: ROTAS_FORA_DO_PREFIXO });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    porta = app.getHttpServer().address().port;

    // As duas empresas e o assistente: o da A já pelo caminho com a empresa (as gravações do assistente passam
    // pelas políticas), o da B pelo de sempre.
    modo('sem');
    await criarEmpresa('A');
    await criarEmpresa('B');
    medir = true;
    modo('com');
    const assistenteA = await aplicarAssistente('A');
    modo('sem');
    const assistenteB = await aplicarAssistente('B');
    const gravacoesA = await fluxosDeGravacao('A', 'com');
    const gravacoesB = await fluxosDeGravacao('B', 'sem');
    medir = false;
    const volume = VOLUME ? await semearVolume(superPool, empresas.A.id, empresas.A.unidade, VOLUME) : null;
    medir = true;

    const express = app.getHttpAdapter().getInstance();
    const pilha: any[] = express._router?.stack ?? express.router?.stack ?? [];
    const todas: { metodo: string; caminho: string }[] = [];
    for (const camada of pilha) {
      if (!camada.route) continue;
      for (const metodo of Object.keys(camada.route.methods)) todas.push({ metodo: metodo.toUpperCase(), caminho: String(camada.route.path) });
    }
    const gets = todas.filter((r) => r.metodo === 'GET');
    const semParametro = gets.filter((r) => !r.caminho.includes(':') && !r.caminho.includes('*'));

    const porRota: any[] = [];
    for (const r of semParametro) {
      const rota = `GET ${r.caminho}`;
      const ler = async (m: Modo, rodada: string) => {
        modo(m);
        sessaoNova('A');
        const x = await chamar('GET', r.caminho, { token: empresas.A.token, rota: `${rota}#${rodada}`, unidade: empresas.A.unidade });
        return { status: x.status, impressao: impressaoDoCorpo(x.corpo), ms: x.ms, corpo: x.corpo };
      };
      const sem1 = await ler('sem', 's1');
      const com = await ler('com', 'c');
      const sem2 = await ler('sem', 's2');
      const instavel = sem1.status !== sem2.status || sem1.impressao !== sem2.impressao;
      const zero: Contagem = { direto: 0, diretoTransacao: 0, rls: 0, rlsTransacao: 0 };
      const c = contagens.get(`com|${rota}#c`) ?? zero;
      const s = contagens.get(`sem|${rota}#s1`) ?? zero;
      porRota.push({
        rota,
        status: { sem: sem1.status, com: com.status, semDeNovo: sem2.status },
        mesmaResposta: !instavel && sem1.status === com.status && sem1.impressao === com.impressao,
        instavel,
        corpoComBarreira: com.status >= 500 || com.status !== sem1.status ? corta(com.corpo, 300) : undefined,
        idas: { sem: idasDe(s), com: idasDe(c), detalheSem: s, detalheCom: c },
        // A rota que muda de contagem: as consultas que só uma das rodadas fez, e as idas da segunda rodada sem a
        // separação (se ela der como a com, a diferença é da ordem das rodadas — um cache —, não do caminho).
        ...(Math.abs(idasDe(c) - idasDe(s)) >= 4
          ? {
              consultas: {
                soNaComBarreira: aMais(textos.get(`com|${rota}#c`) ?? [], textos.get(`sem|${rota}#s1`) ?? []).slice(0, 40),
                soNaPrimeiraSem: aMais(textos.get(`sem|${rota}#s1`) ?? [], textos.get(`com|${rota}#c`) ?? []).slice(0, 40),
                idasNaSegundaSem: idasDe(contagens.get(`sem|${rota}#s2`) ?? zero),
              },
            }
          : {}),
      });
    }
    medir = false;

    const comResposta = porRota.filter((p) => p.status.sem === 200 && p.status.com === 200);
    const extras = comResposta.map((p) => p.idas.com - p.idas.sem).sort((a, b) => a - b);

    // A medida do tempo, sem a comparação: cada rota que respondeu 200 nos dois caminhos, `VEZES` em cada um
    // (alternando quem vai primeiro), com a ida ao banco simulada em 0, 2 e 5 ms. Vale a mediana de cada rota. O p95 é o tempo de
    // UMA rota, e o relógio do Windows anda de ~15 ms: a soma de todas é o que diz se o caminho novo pesa.
    compararLigado = false;
    const tempo: Record<string, unknown> = {};
    for (const atraso of ATRASOS) {
      atrasoMs = atraso;
      const porModo: Record<Modo, number[]> = { sem: [], com: [] };
      const razoes: number[] = [];
      for (const p of comResposta) {
        const caminho = String(p.rota).slice(4);
        const vezes: Record<Modo, number[]> = { sem: [], com: [] };
        for (let i = 0; i < VEZES; i++) {
          for (const m of (i % 2 ? ['com', 'sem'] : ['sem', 'com']) as Modo[]) {
            modo(m);
            sessaoNova('A');
            const x = await chamar('GET', caminho, { token: empresas.A.token, rota: `medida ${p.rota}`, unidade: empresas.A.unidade });
            vezes[m].push(x.ms);
          }
        }
        const semMs = quantil(vezes.sem, 0.5);
        const comMs = quantil(vezes.com, 0.5);
        porModo.sem.push(semMs);
        porModo.com.push(comMs);
        if (semMs > 0) razoes.push(comMs / semMs);
      }
      const p95Sem = quantil(porModo.sem, 0.95);
      const p95Com = quantil(porModo.com, 0.95);
      tempo[`ida de ${atraso} ms`] = {
        pedidos: porModo.sem.length,
        semBarreiraMs: { p50: Math.round(quantil(porModo.sem, 0.5) * 10) / 10, p95: Math.round(p95Sem * 10) / 10 },
        comBarreiraMs: { p50: Math.round(quantil(porModo.com, 0.5) * 10) / 10, p95: Math.round(p95Com * 10) / 10 },
        pioraNoP95: p95Sem > 0 ? `${Math.round((p95Com / p95Sem - 1) * 1000) / 10}%` : null,
        somaMs: { sem: Math.round(soma(porModo.sem)), com: Math.round(soma(porModo.com)) },
        pioraNaSoma: `${Math.round((soma(porModo.com) / soma(porModo.sem) - 1) * 1000) / 10}%`,
        vezes: VEZES,
        razaoPorRota: { p50: Math.round(quantil(razoes, 0.5) * 100) / 100, p95: Math.round(quantil(razoes, 0.95) * 100) / 100 },
      };
    }
    atrasoMs = 0;

    const medidos = [...planos.values()].map((p) => ({ ...p, rotas: [...p.rotas], aMais: p.com.blocos - p.sem.blocos }));
    const relatorio = {
      geradoEm: new Date().toISOString(),
      volume,
      // A leitura que toca mais de 30% e mais de 50 blocos (400 KB) além do que tocava: perdeu um índice, ou mudou de plano.
      planos: VOLUME
        ? {
            comparados: medidos.length,
            blocos: { sem: medidos.reduce((t, p) => t + p.sem.blocos, 0), com: medidos.reduce((t, p) => t + p.com.blocos, 0) },
            ms: { sem: Math.round(medidos.reduce((t, p) => t + p.sem.ms, 0)), com: Math.round(medidos.reduce((t, p) => t + p.com.ms, 0)) },
            piores: medidos.filter((p) => p.aMais > 50 && p.com.blocos > p.sem.blocos * 1.3).sort((a, b) => b.aMais - a.aMais).slice(0, 80),
            maisLentas: [...medidos].sort((a, b) => b.com.ms - a.com.ms).slice(0, 25),
          }
        : undefined,
      duracaoSegundos: Math.round((Date.now() - inicio) / 1000),
      papel: PAPEL_DA_BARREIRA,
      regrasPostasAgora: postasAgora,
      rotas: {
        total: todas.length,
        get: gets.length,
        getSemParametro: semParametro.length,
        getComParametroNaoChamadas: gets.length - semParametro.length,
        outrosMetodosNaoChamados: todas.length - gets.length,
      },
      assistente: {
        A_comBarreira: { status: assistenteA.status, corpo: assistenteA.status >= 300 ? corta(assistenteA.corpo, 300) : undefined },
        B_semBarreira: { status: assistenteB.status, corpo: assistenteB.status >= 300 ? corta(assistenteB.corpo, 300) : undefined },
      },
      gravacoes: { A_comBarreira: gravacoesA, B_semBarreira: gravacoesB },
      resumo: {
        rotasChamadas: porRota.length,
        mesmaResposta: porRota.filter((p) => p.mesmaResposta).length,
        instaveis: porRota.filter((p) => p.instavel).length,
        statusDiferente: porRota.filter((p) => p.status.sem !== p.status.com).length,
        erro5xxSoComBarreira: porRota.filter((p) => p.status.com >= 500 && p.status.sem < 500).length,
        leiturasQueLiamFora: diferencas.size,
        recusasDoBanco: erros.size,
        consultasForaDoContexto: semEmpresa.size,
        chamadasARedeDeFora: redeBloqueada.size,
        comparacoesPuladas: puladas,
        idasExtrasPorPedido: { p50: quantil(extras, 0.5), p95: quantil(extras, 0.95), max: extras[extras.length - 1] ?? 0, pedidos: extras.length },
        rotasInstaveis: porRota.filter((p) => p.instavel).map((p) => p.rota),
        tempo,
      },
      leiturasQueLiamFora: [...diferencas.values()]
        .map((d) => ({ ...d, rotas: [...d.rotas].sort() }))
        .sort((a, b) => b.rotas.length - a.rotas.length),
      recusasDoBanco: [...erros.values()].map((x) => ({ ...x, rotas: [...x.rotas].sort() })),
      consultasForaDoContexto: [...semEmpresa.values()].map((x) => ({ ...x, rotas: [...x.rotas].sort() })),
      redeDeFora: [...redeBloqueada.entries()].map(([host, rotas]) => ({ host, rotas: [...rotas].sort() })),
      classificacao,
      // As de regra especial e as fechadas que o caminho com a empresa tocou (a fechada tocada é uma recusa do banco).
      semRegraPorEmpresaNoCaminho: classificacao
        .filter((x) => x.regra !== 'barreira_empresa')
        .map((x) => ({ tabela: x.tabela, regra: x.regra, rotas: [...(tabelasNoCaminho.get(x.tabela) ?? [])].sort().slice(0, 8) })),
      porRota,
    };
    writeFileSync(SAIDA as string, JSON.stringify(relatorio, null, 2));
    expect(porRota.length).toBeGreaterThan(0);
  });
});
