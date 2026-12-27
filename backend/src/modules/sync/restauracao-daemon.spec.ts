/* eslint-disable @typescript-eslint/no-explicit-any */

// A RESTAURAÇÃO NO SERVIDOR DA LOJA com o daemon de verdade (`edge/sync-daemon.mjs`) — auditoria do Edge, PDF 345cb252 (07/12/2026),
// frente E. O banco da loja fica atrás de um proxy TCP do teste (fechado, aberto, ou que DERRUBA a conexão logo depois de o banco
// confirmar uma gravação — a resposta perdida), e a nuvem é falsa (o arquivo da restauração é montado aqui):
//  • EDGE-R1-121 — o serviço reiniciou depois de uma restauração interrompida (restaurando=1, pedido=0) com o Postgres fora SÓ no
//    começo: a limpeza do boot se perdia e, depois de três ciclos bons, o painel seguia "restaurando" e recusava outro pedido;
//  • EDGE-R1-95 — a resposta do banco se perde logo depois de ele confirmar `restaurar_solicitado = 0`: a restauração saía antes de
//    baixar o arquivo e ficavam restaurando=1 e pedido=0 — presos;
//  • EDGE-R1-97 — a falha SÓ ao gravar `restaurado_em` (ou ao soltar a marca) depois do COMMIT: os dados ficavam no banco e a
//    restauração constava como falha (e, no 2º caso, presa em "restaurando").
//  • ERR-2060 (27/12/2026) — a instalação com banco novo: a carga trazia as vendas da noite e a rotina da impressão as mandava ao
//    papel de novo (335 cupons), porque a memória do que já saiu é só da máquina.
// O estado é conferido pela API de verdade (`EdgeService.statusRestauracao`/`solicitarRestauracao`) no mesmo banco.
// `sync_state` não tem empresa e o daemon mexe nele: banco PRÓPRIO com as migrations do instalador (V6, ERR-329/ERR-451/ERR-990).
// Prova no código antigo: `SYNC_DAEMON_DO_TESTE=<cópia do daemon de 345cb252 NA MESMA pasta>` — os casos do auditor reprovam e os
// controles passam.
import { spawn, ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo, Server as ServidorTcp, Socket, connect, createServer as criarServidorTcp } from 'node:net';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { EdgeService } from '../edge/edge.service';
import { bancoDaLojaDesde } from '../../common/banco-da-loja';
import { EdgeImpressaoProcessor } from '../vendas/edge-impressao.processor';

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('restauracao-daemon.spec: sem TEST_PG_URL — a parte com banco foi PULADA');

jest.setTimeout(240_000);

const RAIZ = join(__dirname, '..', '..', '..');
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(RAIZ, 'edge', 'sync-daemon.mjs');
const APLICAR = join(RAIZ, 'scripts', 'apply-all-local.mjs');
const NOME_LOJA = `regem_rest_daemon_${process.pid}_${Date.now()}`;
const URL_LOJA = URL_PG
  ? (() => {
      const u = new URL(URL_PG);
      u.pathname = `/${NOME_LOJA}`;
      return u.toString();
    })()
  : '';
const MOTIVO_DO_REINICIO = 'a restauração anterior foi interrompida (o serviço reiniciou no meio) — peça de novo se precisar';
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
let lojaCriada = false;

async function noBancoGeral(texto: string) {
  const c = new Client({ connectionString: URL_PG });
  await c.connect();
  try {
    await c.query(texto);
  } finally {
    await c.end();
  }
}

if (URL_PG) {
  beforeAll(async () => {
    await noBancoGeral(`create database "${NOME_LOJA}"`);
    lojaCriada = true;
    const mig = await new Promise<{ codigo: number; saida: string }>((resolve) => {
      const p = spawn(process.execPath, [APLICAR], {
        env: { ...process.env, DATABASE_URL: URL_LOJA, EDGE_MODE: 'true' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let saida = '';
      p.stdout.on('data', (d) => (saida += d));
      p.stderr.on('data', (d) => (saida += d));
      p.on('close', (codigo) => resolve({ codigo: codigo ?? -1, saida }));
    });
    if (mig.codigo !== 0) throw new Error(`as migrations do banco da loja falharam:\n${mig.saida.slice(-2000)}`);
  }, 300_000);

  afterAll(async () => {
    if (lojaCriada) await noBancoGeral(`drop database if exists "${NOME_LOJA}" with (force)`).catch(() => undefined);
  });
}

// ── O proxy do banco ───────────────────────────────────────────────────────────────────────────────────────────────────────

type Proxy = {
  porta: number;
  /** false = recusa (derruba) toda conexão nova: o Postgres "fora". */
  aberto: boolean;
  /**
   * Derruba a conexão UMA vez, no instante em que o servidor diz "pronto, fora de transação" (ReadyForQuery 'I') depois de uma
   * conversa cujo texto do cliente casa com a regra: o banco confirmou a gravação e a resposta não chega (V142).
   */
  derrubarNaConfirmacao: ((doCliente: string) => boolean) | null;
  derrubadas: number;
  recusadas: number;
  fechar: () => Promise<void>;
};

async function proxyDoBanco(): Promise<Proxy> {
  const alvo = new URL(URL_LOJA);
  const sockets = new Set<Socket>();
  const px: Proxy = {
    porta: 0,
    aberto: true,
    derrubarNaConfirmacao: null,
    derrubadas: 0,
    recusadas: 0,
    fechar: async () => undefined,
  };
  const srv: ServidorTcp = criarServidorTcp((cli) => {
    sockets.add(cli);
    cli.on('close', () => sockets.delete(cli));
    cli.on('error', () => undefined);
    if (!px.aberto) {
      px.recusadas++;
      cli.destroy();
      return;
    }
    const pg = connect(Number(alvo.port || 5432), alvo.hostname);
    sockets.add(pg);
    pg.on('close', () => sockets.delete(pg));
    let doCliente = ''; // o que o cliente mandou desde o último ReadyForQuery 'I'
    let pendente = Buffer.alloc(0); // bytes do servidor ainda não emoldurados
    cli.on('data', (b: Buffer) => {
      doCliente += b.toString('latin1');
      pg.write(b);
    });
    pg.on('data', (b: Buffer) => {
      pendente = Buffer.concat([pendente, b]);
      let i = 0;
      let ate = 0;
      // Mensagem do servidor: tipo (1 byte) + tamanho (4, conta ele mesmo) — sem SSL, toda resposta é emoldurada assim.
      while (pendente.length - i >= 5) {
        const tipo = pendente[i];
        const tam = pendente.readUInt32BE(i + 1);
        if (pendente.length - i < 1 + tam) break;
        if (tipo === 0x5a && pendente[i + 5] === 0x49) {
          // 'Z' (ReadyForQuery) com 'I': acabou uma conversa fora de transação (o autocommit ou o COMMIT)
          if (px.derrubarNaConfirmacao?.(doCliente)) {
            px.derrubarNaConfirmacao = null;
            px.derrubadas++;
            cli.destroy();
            pg.destroy();
            return;
          }
          doCliente = '';
        }
        i += 1 + tam;
        ate = i;
      }
      if (ate > 0) {
        cli.write(pendente.subarray(0, ate));
        pendente = pendente.subarray(ate);
      }
    });
    pg.on('error', () => cli.destroy());
    cli.on('error', () => pg.destroy());
    pg.on('close', () => cli.destroy());
    cli.on('close', () => pg.destroy());
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  px.porta = (srv.address() as AddressInfo).port;
  px.fechar = () =>
    new Promise<void>((ok) => {
      for (const s of sockets) s.destroy();
      srv.close(() => ok());
    });
  return px;
}

function urlPeloProxy(px: Proxy): string {
  const u = new URL(URL_LOJA);
  u.hostname = '127.0.0.1';
  u.port = String(px.porta);
  return u.toString();
}

// ── A nuvem falsa ──────────────────────────────────────────────────────────────────────────────────────────────────────────

type Nuvem = { srv: Server; url: string; pedidos: string[] };

async function nuvemFalsa(op: { snapshot?: () => Buffer | null; aoPedir?: (caminho: string) => void } = {}): Promise<Nuvem> {
  const pedidos: string[] = [];
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      pedidos.push(caminho);
      op.aoPedir?.(caminho);
      const json = (status: number, corpo: any) => {
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(corpo));
      };
      if (caminho === '/sync/push') return json(201, { serverTime: new Date().toISOString(), resultado: {} });
      if (caminho === '/sync/conferir-envio') return json(200, { faltam: [], porAlvo: true });
      if (caminho === '/sync/pull') return json(200, { tabelas: {}, cursores: {} });
      if (caminho === '/sync/snapshot') {
        const arq = op.snapshot?.() ?? null;
        if (!arq) return json(404, { statusCode: 404, message: 'sem arquivo de restauração no teste' });
        // Como a nuvem manda: gzip como corpo OPACO (octet-stream), sem Content-Encoding.
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
        res.end(arq);
        return;
      }
      if (caminho === '/sync/pedidos-pendentes') return req.method === 'GET' ? json(200, { pedidos: [] }) : json(201, { tabelas: {} });
      if (caminho === '/edge/telemetria') return json(201, {});
      if (caminho.startsWith('/edge/comandos')) return json(200, []);
      return json(200, {});
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, pedidos, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1` };
}

/** O arquivo da restauração: uma linha de `cliente` (ou as linhas de outra tabela), com ou sem o marcador de fim. */
function arquivoDeRestauracao(linha: any, comFim = true, tabela = 'cliente'): Buffer {
  const linhas = (Array.isArray(linha) ? linha : [linha]).map((l) => JSON.stringify(l));
  const ndjson = [JSON.stringify({ __t: tabela }), ...linhas, ...(comFim ? [JSON.stringify({ __fim: true })] : [])].join('\n') + '\n';
  return gzipSync(Buffer.from(ndjson, 'utf8'));
}

// ── O daemon ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

function ambiente(banco: string, cloud: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    EDGE_DATABASE_URL: banco,
    DATABASE_URL: banco,
    CLOUD_API: cloud,
    SYNC_TOKEN: 'token-do-servidor',
    SYNC_FETCH_RETRIES: '1',
    SYNC_FETCH_TIMEOUT_MS: '8000',
    SYNC_PEDIDOS_INTERVALO_MS: '0', // sem a conferência rápida ao lado: o teste olha só o ciclo
    EDGE_UNIDADE_ID: '',
    ...extra,
  };
}

function umCiclo(banco: string, cloud: string): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [DAEMON, '--um-ciclo'], { env: ambiente(banco, cloud), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    const prazo = setTimeout(() => p.kill(), 150_000);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

/** O SERVIÇO (sem `--um-ciclo`, com o boot de verdade), até `ciclosBons` linhas "sync ok"; depois é encerrado. */
function servicoAte(banco: string, cloud: string, ciclosBons: number): { p: ChildProcess; fim: Promise<{ saida: string; bons: number }> } {
  const p = spawn(process.execPath, [DAEMON], {
    env: ambiente(banco, cloud, { SYNC_INTERVAL_MS: '1500', SYNC_INTERVAL_MAX_MS: '3000' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let saida = '';
  let bons = 0;
  const fim = new Promise<{ saida: string; bons: number }>((resolve) => {
    const prazo = setTimeout(() => p.kill(), 120_000);
    const ler = (d: Buffer) => {
      saida += d;
      bons = (saida.match(/sync ok — /g) ?? []).length;
      if (bons >= ciclosBons) p.kill();
    };
    p.stdout!.on('data', ler);
    p.stderr!.on('data', ler);
    p.on('close', () => {
      clearTimeout(prazo);
      resolve({ saida, bons });
    });
  });
  return { p, fim };
}

descrever('restauração no servidor da loja com o daemon de verdade (EDGE-R1-95, EDGE-R1-97, EDGE-R1-121)', () => {
  const pool = new Pool({ connectionString: URL_LOJA || undefined, max: 3 });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const api = () => {
    const s: any = new EdgeService(drizzle(pool) as any);
    s.garanteEdge = () => undefined;
    return s;
  };
  const gravarEstado = (chave: string, valor: string) =>
    q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [chave, valor]);
  const estado = async (): Promise<Record<string, string>> =>
    Object.fromEntries((await q(`select chave, valor from sync_state where chave like 'restaur%' or chave like 'restore%'`)).map((l: any) => [l.chave, l.valor ?? '']));
  let empresa = '';

  beforeAll(async () => {
    empresa = (await q(`insert into empresa (nome) values ('Teste da restauração do servidor da loja (EDGE-R1)') returning id`))[0].id;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    // Sem reconciliação pós-atualização e sem a semeadura da instalação nova; o envio de cada tabela com o cursor no fim.
    await gravarEstado('reconciliacao_pos_1_29_v1', 'feito');
    await gravarEstado('push_instalacao_nova', 'feito');
    await q(
      `insert into sync_state (chave, valor)
       select 'push_' || t.table_name, $1 from (select distinct table_name from information_schema.columns
                                                where table_schema = current_schema() and column_name = 'tenant_id') t
       union all
       select 'push_' || t.table_name || '__id', 'ffffffff-ffff-ffff-ffff-ffffffffffff'
         from (select distinct table_name from information_schema.columns
                where table_schema = current_schema() and column_name = 'tenant_id') t
       on conflict (chave) do update set valor = excluded.valor`,
      [FUTURO],
    );
    // A falha simulada de UMA gravação do `sync_state` (EDGE-R1-97): a 1ª vez que (chave, valor) casa, e só ela (a sequência não
    // volta com o rollback). ENABLE ALWAYS: vale também na carga, que roda com session_replication_role = replica.
    await q(`create table if not exists zz_rest_falha (chave text, valor text)`);
    await q(`create sequence if not exists zz_rest_falha_seq`);
    await q(`create or replace function zz_rest_falha() returns trigger language plpgsql as $f$
             begin
               if exists (select 1 from zz_rest_falha f where f.chave = new.chave and (f.valor is null or f.valor = new.valor)) then
                 if nextval('zz_rest_falha_seq') = 1 then
                   raise exception 'zz: falha simulada ao gravar % = %', new.chave, new.valor;
                 end if;
               end if;
               return new;
             end
             $f$`);
    await q(`drop trigger if exists zz_rest_falha on sync_state`);
    await q(`create trigger zz_rest_falha before insert or update on sync_state for each row execute function zz_rest_falha()`);
    await q(`alter table sync_state enable always trigger zz_rest_falha`);
  });

  afterAll(async () => {
    await q(`drop trigger if exists zz_rest_falha on sync_state`).catch(() => undefined);
    await pool.end();
  });

  const CHAVES_DO_TESTE = ['restaurar_solicitado', 'restaurando', 'restauracao_tentativa', 'restaurado_em', 'restore_progresso', 'restore_erro'];
  beforeEach(async () => {
    await q(`delete from zz_rest_falha`);
    await q(`alter sequence zz_rest_falha_seq restart with 1`);
    await q(`delete from sync_state where chave = any($1::text[]) or chave = 'sync_falhando_desde'`, [CHAVES_DO_TESTE]);
    // O envio do cliente com o cursor no fim de novo (a restauração anterior o posicionou na linha dela).
    await gravarEstado('push_cliente', FUTURO);
    await gravarEstado('push_cliente__id', 'ffffffff-ffff-ffff-ffff-ffffffffffff');
    await q(`delete from cliente where tenant_id = $1`, [empresa]);
  });

  const umCliente = () => ({ id: randomUUID(), tenant_id: empresa, nome: 'Cliente da restauração', atualizado_em: '2026-12-07T12:00:00.000Z' });
  const noBanco = async (id: string) => (await q(`select id::text from cliente where id = $1`, [id])).length === 1;

  // ── EDGE-R1-121 ────────────────────────────────────────────────────────────────────────────────────────────────────────

  async function reinicioComRestauracaoInterrompida(bancoForaNoComeco: boolean) {
    await gravarEstado('restaurando', '1');
    await gravarEstado('restaurar_solicitado', '0');
    const px = await proxyDoBanco();
    px.aberto = !bancoForaNoComeco;
    // O banco volta no 1º contato com a nuvem — o boot (ensureState e a limpeza) já passou; nada do boot fala com a nuvem.
    const nuvem = await nuvemFalsa({ aoPedir: () => (px.aberto = true) });
    try {
      const { fim } = servicoAte(urlPeloProxy(px), nuvem.url, 3);
      const r = await fim;
      return { ...r, recusadas: px.recusadas };
    } finally {
      nuvem.srv.close();
      await px.fechar();
    }
  }

  it('EDGE-R1-121 (o caso do auditor): banco fora SÓ no começo → depois de três ciclos bons o painel fica livre, com a interrupção informada', async () => {
    const r = await reinicioComRestauracaoInterrompida(true);
    expect(r.saida).toMatch(/ensureState falhou no boot/); // o banco estava fora no começo
    expect(r.recusadas).toBeGreaterThanOrEqual(2);
    expect(r.bons).toBeGreaterThanOrEqual(3);
    // antes: { restaurando: true, livre: false, erro: null } e o novo pedido "já em andamento"
    expect(await api().statusRestauracao()).toMatchObject({ solicitado: false, restaurando: false, livre: true, erro: MOTIVO_DO_REINICIO });
    expect(await api().solicitarRestauracao()).toEqual({ ok: true });
  });

  it('EDGE-R1-121 (controle): com o banco no ar desde o começo, os mesmos três ciclos terminam livres e com a interrupção informada', async () => {
    const r = await reinicioComRestauracaoInterrompida(false);
    expect(r.bons).toBeGreaterThanOrEqual(3);
    expect(await api().statusRestauracao()).toMatchObject({ solicitado: false, restaurando: false, livre: true, erro: MOTIVO_DO_REINICIO });
  });

  // ── EDGE-R1-95 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('EDGE-R1-95 (o caso do auditor): a resposta do banco se perde logo depois de confirmar o pedido consumido → a restauração segue e termina', async () => {
    const linha = umCliente();
    await gravarEstado('restaurar_solicitado', '1');
    await gravarEstado('restaurando', '0');
    const px = await proxyDoBanco();
    // A gravação que consome o pedido (`restaurar_solicitado` = 0): a conexão cai depois que o banco confirma — no código de antes
    // a gravação solta, no novo o COMMIT da transação que pega o pedido.
    px.derrubarNaConfirmacao = (t) => t.includes('restaurar_solicitado') && /insert into sync_state|update sync_state/i.test(t);
    const nuvem = await nuvemFalsa({ snapshot: () => arquivoDeRestauracao(linha) });
    try {
      const r = await umCiclo(urlPeloProxy(px), nuvem.url);
      expect(px.derrubadas).toBe(1); // a resposta perdida aconteceu
      expect(r.saida).toMatch(/sync ok — /);
      // antes: restaurando=true, livre=false, sem baixar o arquivo; o novo pedido recebia "já em andamento"
      expect(nuvem.pedidos).toContain('/sync/snapshot');
      expect(await noBanco(linha.id)).toBe(true);
      const st = await api().statusRestauracao();
      expect(st).toMatchObject({ solicitado: false, restaurando: false, livre: true, erro: null });
      expect(st.restauradoEm).toEqual(expect.any(String));
    } finally {
      nuvem.srv.close();
      await px.fechar();
    }
  });

  // ── EDGE-R1-97 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  async function restaurarCom(op: { falha?: [string, string | null]; comFim?: boolean }) {
    const linha = umCliente();
    await gravarEstado('restaurar_solicitado', '1');
    await gravarEstado('restaurando', '0');
    if (op.falha) await q(`insert into zz_rest_falha (chave, valor) values ($1, $2)`, op.falha);
    const nuvem = await nuvemFalsa({ snapshot: () => arquivoDeRestauracao(linha, op.comFim !== false) });
    try {
      const r = await umCiclo(URL_LOJA, nuvem.url);
      return { r, linha, aplicada: await noBanco(linha.id), st: await api().statusRestauracao(), e: await estado() };
    } finally {
      nuvem.srv.close();
    }
  }

  it('EDGE-R1-97 (o caso do auditor): a falha SÓ ao gravar a data → nada aplicado e a falha dita (nunca "falhou" com os dados no banco)', async () => {
    const { r, aplicada, st } = await restaurarCom({ falha: ['restaurado_em', null] });
    expect(r.saida).toMatch(/zz: falha simulada ao gravar restaurado_em/);
    expect(st.erro).toMatch(/zz: falha simulada ao gravar restaurado_em/);
    expect(st.restauradoEm).toBeNull();
    // antes: a linha ficava no banco (COMMIT antes da data) e a restauração constava como falha
    expect(aplicada).toBe(false);
    expect(st).toMatchObject({ solicitado: false, restaurando: false, livre: true });
  });

  it('EDGE-R1-97 (a mesma família): a falha ao soltar a marca no fim → nada aplicado, a falha dita e o painel livre (nunca preso em "restaurando")', async () => {
    const { aplicada, st } = await restaurarCom({ falha: ['restaurando', '0'] });
    expect(st.erro).toMatch(/zz: falha simulada ao gravar restaurando = 0/);
    // antes: a linha e a data no banco, o erro gravado e `restaurando = 1` — "já em andamento" para sempre
    expect(aplicada).toBe(false);
    expect(st.restauradoEm).toBeNull();
    expect(st).toMatchObject({ solicitado: false, restaurando: false, livre: true });
  });

  it('EDGE-R1-97 (controle: arquivo incompleto): só o rollback — nada aplicado, a falha dita, o painel livre', async () => {
    const { aplicada, st } = await restaurarCom({ comFim: false });
    expect(aplicada).toBe(false);
    expect(st.erro).toMatch(/snapshot incompleto/);
    expect(st).toMatchObject({ solicitado: false, restaurando: false, livre: true, restauradoEm: null });
  });

  it('EDGE-R1-97 (controle: tudo certo): a linha, a data e o total entram juntos; sem erro; o painel livre', async () => {
    const { r, aplicada, st, e } = await restaurarCom({});
    expect(r.saida).toMatch(/Restore \(snapshot\) CONCLUÍDO — 1 linha\(s\) aplicadas/);
    expect(aplicada).toBe(true);
    expect(st).toMatchObject({ solicitado: false, restaurando: false, livre: true, erro: null, progresso: 1 });
    expect(st.restauradoEm).toEqual(expect.any(String));
    expect(e.restaurar_solicitado).toBe('0');
  });

  it('EDGE-R1-97 (falha DEPOIS da carga, no cursor de envio): segue concluída — a falha posterior é aviso, não falha da restauração', async () => {
    const { r, aplicada, st } = await restaurarCom({ falha: ['push_cliente', null] });
    const disparou = (await q(`select is_called from zz_rest_falha_seq`))[0].is_called;
    expect(disparou).toBe(true); // a falha aconteceu (no posicionamento depois do commit)
    expect(r.saida).not.toMatch(/sync FALHOU|Restore \(snapshot\) FALHOU/);
    expect(aplicada).toBe(true);
    expect(st).toMatchObject({ restaurando: false, livre: true, erro: null });
    expect(st.restauradoEm).toEqual(expect.any(String));
  });

  // ── ERR-2060: a instalação com banco novo não reimprime a noite ──────────────────────────────────────────

  describe('ERR-2060 — a carga num banco novo e o papel', () => {
    const MIN = 60_000;
    const antes = (min: number) => new Date(Date.now() - min * MIN).toISOString();
    const venda = (aberta: number, fechada: number) => ({
      id: randomUUID(), tenant_id: empresa, status: 'fechada', total: '10.00',
      aberta_em: antes(aberta), created_at: antes(aberta), fechada_em: antes(fechada), updated_at: antes(fechada),
    });
    const daNoite = () => venda(181, 180); // o servidor anterior imprimiu
    const duranteAInstalacao = () => venda(6, 5); // feita na nuvem, com o servidor parado
    const mesaPagaDepois = () => venda(200, 2); // aberta antes e paga na nuvem depois

    /** O que a rotina de verdade manda ao papel agora (a montagem da via é outra peça: aqui só importa QUAIS vendas). */
    async function noPapel(): Promise<string[]> {
      const antesDoTeste = { modo: process.env.EDGE_MODE, loja: process.env.EDGE_UNIDADE_ID };
      process.env.EDGE_MODE = 'true';
      process.env.EDGE_UNIDADE_ID = '';
      try {
        const saiu: string[] = [];
        const vendas: any = { materializarImpressaoLocal: async (_t: string, id: string) => (saiu.push(id), { enfileirados: 1, aviso: null }) };
        await new EdgeImpressaoProcessor(drizzle(pool) as any, vendas).processar();
        return saiu;
      } finally {
        if (antesDoTeste.modo === undefined) delete process.env.EDGE_MODE; else process.env.EDGE_MODE = antesDoTeste.modo;
        if (antesDoTeste.loja === undefined) delete process.env.EDGE_UNIDADE_ID; else process.env.EDGE_UNIDADE_ID = antesDoTeste.loja;
      }
    }
    async function carregar(linhas: any[]) {
      await gravarEstado('restaurar_solicitado', '1');
      await gravarEstado('restaurando', '0');
      const nuvem = await nuvemFalsa({ snapshot: () => arquivoDeRestauracao(linhas, true, 'comanda') });
      try {
        const r = await umCiclo(URL_LOJA, nuvem.url);
        expect(r.saida).toMatch(new RegExp(`Restore \\(snapshot\\) CONCLUÍDO — ${linhas.length} linha`));
      } finally {
        nuvem.srv.close();
      }
    }
    const bancoNovo = () => q(`delete from sync_state where chave in ('batida_epoca', 'banco_desde')`);

    beforeEach(async () => {
      await gravarEstado('push_comanda', FUTURO);
      await gravarEstado('push_comanda__id', 'ffffffff-ffff-ffff-ffff-ffffffffffff');
      await q(`delete from impressao_edge_feito`);
      await q(`delete from comanda where tenant_id = $1`, [empresa]);
    });

    it('banco novo: as vendas da noite não voltam ao papel; a feita durante a instalação e a mesa paga depois saem', async () => {
      await bancoNovo();
      const noite = [daNoite(), daNoite(), daNoite()];
      const durante = duranteAInstalacao();
      const mesa = mesaPagaDepois();
      await carregar([...noite, durante, mesa]);
      expect((await noPapel()).sort()).toEqual([durante.id, mesa.id].sort()); // antes: as cinco
      expect(await noPapel()).toEqual([]); // e uma vez só
    });

    it('o banco que já existia fica sem a marca: a venda feita na nuvem numa queda longa continua saindo', async () => {
      await bancoNovo();
      await gravarEstado('batida_epoca', randomUUID());
      const queda = daNoite();
      await carregar([queda]);
      expect(await bancoDaLojaDesde(drizzle(pool) as any)).toBeNull();
      expect(await noPapel()).toEqual([queda.id]);
    });

    it('a marca é gravada uma vez: outra restauração, dias depois, não a muda', async () => {
      await bancoNovo();
      await gravarEstado('banco_desde', '2026-12-01T10:00:00Z');
      await carregar([daNoite()]);
      expect(await bancoDaLojaDesde(drizzle(pool) as any)).toBe('2026-12-01T10:00:00.000Z');
      expect(await noPapel()).toHaveLength(1);
    });

    it('com o banco fora no começo do serviço, a restauração grava a marca antes de as vendas entrarem', async () => {
      await bancoNovo();
      await gravarEstado('restaurar_solicitado', '1');
      await gravarEstado('restaurando', '0');
      const px = await proxyDoBanco();
      px.aberto = false;
      const nuvem = await nuvemFalsa({ aoPedir: () => (px.aberto = true), snapshot: () => arquivoDeRestauracao([daNoite()], true, 'comanda') });
      try {
        const r = await servicoAte(urlPeloProxy(px), nuvem.url, 2).fim;
        expect(r.saida).toMatch(/ensureState falhou no boot/);
        expect(r.saida).toMatch(/Restore \(snapshot\) CONCLUÍDO — 1 linha/);
      } finally {
        nuvem.srv.close();
        await px.fechar();
      }
      expect(await bancoDaLojaDesde(drizzle(pool) as any)).toEqual(expect.any(String));
      expect(await noPapel()).toEqual([]);
    });
  });
});
