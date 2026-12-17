import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { LicencaService } from './licenca.service';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { hashCodigoReauth } from './reauth-instalacao';
import { escolherServidorDaLoja } from './servidor-da-loja';
import { of } from 'rxjs';
import { LicencaController } from './licenca.controller';
import { LicenseInterceptor } from './license.interceptor';
import { SyncTokenGuard } from '../sync/sync-token.guard';
import { DistribuicaoService } from '../distribuicao/distribuicao.service';
import { gerarSegredoBase32, verificarTotp } from '../distribuicao/totp';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A chave de licença não entra no teste: o que se prova é QUAL equipamento a instalação e a
// re-autorização usam, não a assinatura do lease. O conteúdo que iria assinado fica guardado para a
// renovação conferir o prazo (ERR-466).
jest.mock('./lease', () => ({
  ...jest.requireActual('./lease'),
  licencaConfigurada: () => true,
  assinarLease: (p: any) => {
    (globalThis as any).__ultimoLease = p;
    return 'lease-de-teste';
  },
}));

// QUAL `servidor_local` É O DESTA INSTALAÇÃO (ERR-108) — contra o Postgres de verdade.
//
// O piloto tem 6 `servidor_local`: servidores de loja, sobras de instalação que nunca
// sincronizaram, e a credencial do GoGeM (que também é um `servidor_local`). A instalação pegava
// "o primeiro" e religava todos; a re-autorização girava o mais recente — que podia ser o do
// GoGeM, e aí a venda do totem e o cardápio dele paravam com 401.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('servidor-da-loja.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const SENHA = 'Senha-Da-Dona-1';
const MIG = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');

descrever('qual servidor_local é o desta instalação (ERR-108)', () => {
  // A licença (`ativacao` completa, `reautorizacao_edge`) é só da NUVEM (migs 082 e 220), e o banco
  // do CI é montado como servidor de loja. As duas vêm das migrations de verdade, num schema só
  // deste teste, na frente do `public` — o resto (empresa, equipamento…) é o de sempre, e nenhuma
  // outra spec enxerga as cópias.
  const SCHEMA = `teste_licenca_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public` });
  const db = drizzle(pool) as any;
  const equip = new EquipamentoService(db, { registrar: async () => {} } as any);
  const svc = new LicencaService(db, equip, {} as any);
  (svc as any).statusConta = async () => ({ ativa: true });
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const edgeOriginal = process.env.EDGE_MODE;

  // Sem a FK para a `empresa` COMPARTILHADA: com ela, o `delete from empresa` em cascata das outras
  // specs passava por estas cópias, e o `drop schema` do fim entrava em impasse com ele (deadlock).
  const semFkParaEmpresa = (s: string) =>
    s.replace(/\s+references\s+empresa\s*\(\s*id\s*\)(\s+on\s+delete\s+cascade)?/gi, '');

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // instalação e re-autorização são da NUVEM
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(semFkParaEmpresa(readFileSync(join(MIG, '082_licenca_revenda.sql'), 'utf8')));
    await pool.query(semFkParaEmpresa(readFileSync(join(MIG, '220_edge_reautorizacao_instalacao.sql'), 'utf8')));
    // A auditoria do console (só da nuvem, mig 123): a trava e o "liberar máquina" gravam nela junto do efeito.
    await pool.query(readFileSync(join(MIG, '123_distribuicao_auth.sql'), 'utf8'));
    const [fk] = await q(
      `select count(*)::int n from pg_constraint c join pg_namespace s on s.oid = c.connamespace
        where s.nspname = $1 and c.contype = 'f' and c.confrelid = 'public.empresa'::regclass`,
      [SCHEMA],
    );
    if (fk.n) throw new Error('as cópias da licença ainda apontam para a empresa compartilhada — ajuste semFkParaEmpresa');
  }, 60_000);
  afterAll(async () => {
    if (edgeOriginal !== undefined) process.env.EDGE_MODE = edgeOriginal;
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]);
    await pool.query(apagarEsquemaDeTeste(SCHEMA));
    await pool.end();
  }, 120_000);

  async function servidor(
    t: string,
    u: string | null,
    nome: string,
    o: { pushDiasAtras?: number; criadoDiasAtras: number; integrador?: string; fingerprint?: string; ativo?: boolean },
  ) {
    const token = randomBytes(24).toString('hex');
    const [e] = await q(
      `insert into equipamento (tenant_id, unidade_id, nome, tipo, token, ativo, integrador, fingerprint,
                                last_push_ts, created_at)
       values ($1,$2,$3,'servidor_local',$4,$5,$6,$7,
               case when $8::int is null then null else now() - make_interval(days => $8::int) end,
               now() - make_interval(days => $9::int))
       returning id`,
      [t, u, nome, token, o.ativo ?? true, o.integrador ?? null, o.fingerprint ?? null, o.pushDiasAtras ?? null, o.criadoDiasAtras],
    );
    return { id: e.id as string, token };
  }

  /** O piloto: 3 servidores de loja (um da rede), 2 sobras que nunca sincronizaram e o GoGeM. */
  async function piloto() {
    const t = (await q(`insert into empresa (nome) values ('Teste servidor da loja') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Mister Burguer Steakhouse') returning id`, [t]))[0].id;
    const u2 = (await q(`insert into unidade (tenant_id, nome) values ($1,'Outra loja') returning id`, [t]))[0].id;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Dona','presidente') returning id`, [t]))[0].id;
    const email = `dona-${randomUUID()}@teste.regem`;
    await q(`insert into colaborador (tenant_id, nome, funcao_id, email, senha_hash) values ($1,'Dona',$2,$3,$4)`, [
      t,
      funcao,
      email,
      await bcrypt.hash(SENHA, 4),
    ]);
    const s = {
      lojaTeste: await servidor(t, u, 'Servidor loja teste', { pushDiasAtras: 2, criadoDiasAtras: 20 }),
      rodrigo: await servidor(t, u, 'Rodrigo server', { pushDiasAtras: 22, criadoDiasAtras: 30 }),
      rede: await servidor(t, null, 'Mister Burguer ', { pushDiasAtras: 24, criadoDiasAtras: 40 }),
      sobra1: await servidor(t, u, 'Mister Burguer Steakhouse', { criadoDiasAtras: 10 }),
      gogem: await servidor(t, u, 'Mister Burguer Steakhouse', { criadoDiasAtras: 12, integrador: 'gogem' }),
      sobra2: await servidor(t, u, 'Servidor mister', { criadoDiasAtras: 1 }),
    };
    return { t, u, u2, email, s };
  }

  /** Uma empresa com um servidor em cada loja (A e B), cada um com a ativação da SUA máquina (EDGE-R1-52 e os laterais). */
  async function duasLojas() {
    const t = (await q(`insert into empresa (nome, trial_ate) values ('Teste duas ativacoes', now() + interval '90 days') returning id`))[0].id as string;
    empresas.push(t);
    const u1 = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja A') returning id`, [t]))[0].id as string;
    const u2 = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja B') returning id`, [t]))[0].id as string;
    const eA = await servidor(t, u1, 'Servidor da loja A', { pushDiasAtras: 0, criadoDiasAtras: 5, fingerprint: 'fp-maquina-a' });
    const eB = await servidor(t, u2, 'Servidor da loja B', { pushDiasAtras: 0, criadoDiasAtras: 3, fingerprint: 'fp-maquina-b' });
    const [aA] = await q(
      `insert into ativacao (tenant_id, token_hash, plano, status, device_fingerprint, criado_em, ativado_em)
       values ($1, $2, 'completo', 'ativado', 'fp-maquina-a', now() - interval '5 days', now() - interval '5 days') returning id`,
      [t, randomUUID()],
    );
    const [aB] = await q(
      `insert into ativacao (tenant_id, token_hash, plano, status, device_fingerprint, criado_em, ativado_em)
       values ($1, $2, 'completo', 'ativado', 'fp-maquina-b', now() - interval '3 days', now() - interval '3 days') returning id`,
      [t, randomUUID()],
    );
    return { t, u1, u2, eA, eB, aA: aA.id as string, aB: aB.id as string };
  }

  const equipamentoDe = async (id: string) => (await q(`select * from equipamento where id = $1`, [id]))[0];

  it('sem máquina ligada: o servidor de LOJA com o push mais recente — nunca o do GoGeM nem a sobra que nunca sincronizou', async () => {
    const p = await piloto();
    expect((await escolherServidorDaLoja(db, p.t, { unidadeId: p.u }))?.id).toBe(p.s.lojaTeste.id);
  });

  it('a máquina ligada (fingerprint) vence o push mais recente', async () => {
    const p = await piloto();
    await q(`update equipamento set fingerprint = 'fp-maquina-rodrigo' where id = $1`, [p.s.rodrigo.id]);
    const e = await escolherServidorDaLoja(db, p.t, { fingerprint: 'fp-maquina-rodrigo', unidadeId: p.u });
    expect(e?.id).toBe(p.s.rodrigo.id);
  });

  it('outra loja: só o servidor dela ou o da rede — nunca o de outra loja', async () => {
    const p = await piloto();
    expect((await escolherServidorDaLoja(db, p.t, { unidadeId: p.u2 }))?.id).toBe(p.s.rede.id);
  });

  it('empresa só com a credencial do GoGeM e sobras: nenhum servidor para reusar', async () => {
    const t = (await q(`insert into empresa (nome) values ('Só GoGeM') returning id`))[0].id as string;
    empresas.push(t);
    await servidor(t, null, 'GoGeM', { criadoDiasAtras: 5, integrador: 'gogem' });
    await servidor(t, null, 'Sobra', { criadoDiasAtras: 1 });
    expect(await escolherServidorDaLoja(db, t, {})).toBeNull();
  });

  it('instalar: reusa o servidor de loja e o liga à máquina — sem religar os desativados, o do GoGeM fica como está', async () => {
    const p = await piloto();
    await q(`update equipamento set ativo = false, revogado_em = now() where id = any($1::uuid[])`, [
      [p.s.sobra1.id, p.s.rodrigo.id],
    ]);
    const r: any = await svc.instalarSelfService({ email: p.email, senha: SENHA, fingerprint: `fp-${randomUUID()}`, unidadeId: p.u });

    expect(r.syncToken).toBe(p.s.lojaTeste.token);
    const escolhido = await equipamentoDe(p.s.lojaTeste.id);
    expect(escolhido.ativo).toBe(true);
    expect(escolhido.fingerprint).toMatch(/^fp-/); // ligado a esta máquina: a próxima instalação o acha
    // Antes: "update ... where tenant and tipo='servidor_local'" religava TODOS.
    expect((await equipamentoDe(p.s.sobra1.id)).ativo).toBe(false);
    expect((await equipamentoDe(p.s.rodrigo.id)).ativo).toBe(false);
    const gogem = await equipamentoDe(p.s.gogem.id);
    expect(gogem.token).toBe(p.s.gogem.token);
    expect(gogem.fingerprint).toBeNull();
    expect((await q(`select count(*)::int n from equipamento where tenant_id = $1 and tipo = 'servidor_local'`, [p.t]))[0].n).toBe(6);
  });

  it('servidor DESATIVADO de outra máquina não volta a valer numa instalação (pode ser a máquina roubada)', async () => {
    const p = await piloto();
    await q(`update equipamento set ativo = false, revogado_em = now() where id = $1`, [p.s.lojaTeste.id]);
    const r: any = await svc.instalarSelfService({ email: p.email, senha: SENHA, fingerprint: `fp-${randomUUID()}`, unidadeId: p.u });

    expect(r.syncToken).not.toBe(p.s.lojaTeste.token);
    expect(r.syncToken).toBe(p.s.rodrigo.token); // o servidor de loja ATIVO da mesma loja
    expect((await equipamentoDe(p.s.lojaTeste.id)).ativo).toBe(false);
  });

  it('a MESMA máquina reinstalando cura o servidor dela, mesmo desativado', async () => {
    const p = await piloto();
    const fp = `fp-${randomUUID()}`;
    await q(`update equipamento set ativo = false, revogado_em = now(), fingerprint = $2 where id = $1`, [p.s.lojaTeste.id, fp]);
    const r: any = await svc.instalarSelfService({ email: p.email, senha: SENHA, fingerprint: fp, unidadeId: p.u });

    expect(r.syncToken).toBe(p.s.lojaTeste.token);
    const curado = await equipamentoDe(p.s.lojaTeste.id);
    expect(curado.ativo).toBe(true);
    expect(curado.revogado_em).toBeNull();
  });

  it('instalar numa empresa só com a credencial do GoGeM: cria um servidor novo e não toca no do GoGeM', async () => {
    const t = (await q(`insert into empresa (nome) values ('Instalação nova') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]))[0].id;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Dona','presidente') returning id`, [t]))[0].id;
    const email = `dona-${randomUUID()}@teste.regem`;
    await q(`insert into colaborador (tenant_id, nome, funcao_id, email, senha_hash) values ($1,'Dona',$2,$3,$4)`, [
      t,
      funcao,
      email,
      await bcrypt.hash(SENHA, 4),
    ]);
    const gogem = await servidor(t, u, 'GoGeM', { criadoDiasAtras: 3, integrador: 'gogem' });

    const r: any = await svc.instalarSelfService({ email, senha: SENHA, fingerprint: `fp-${randomUUID()}` });

    expect(r.syncToken).not.toBe(gogem.token);
    const todos = await q(`select id, token, fingerprint from equipamento where tenant_id = $1 and tipo = 'servidor_local'`, [t]);
    expect(todos).toHaveLength(2);
    const novo = todos.find((e: any) => e.id !== gogem.id);
    expect(novo.token).toBe(r.syncToken);
    expect(novo.fingerprint).toMatch(/^fp-/);
    expect((await equipamentoDe(gogem.id)).token).toBe(gogem.token);
  });

  it('re-autorizar: gira o token do servidor da máquina ANTIGA — nunca o do GoGeM, mesmo sendo ele o mais novo', async () => {
    const p = await piloto();
    // O GoGeM passa a ser o servidor_local MAIS RECENTE — o que a rotação antiga pegava.
    await q(`update equipamento set created_at = now() where id = $1`, [p.s.gogem.id]);
    await q(`update equipamento set fingerprint = 'fp-maquina-antiga' where id = $1`, [p.s.rodrigo.id]);
    await q(
      `insert into ativacao (tenant_id, token_hash, status, device_fingerprint, reauth_ativo, reauth_metodo)
       values ($1,$2,'ativado','fp-maquina-antiga',true,'email')`,
      [p.t, randomUUID()],
    );
    await q(
      `insert into reautorizacao_edge (tenant_id, unidade_id, fingerprint_novo, metodo, codigo_hash, expira_em, status)
       values ($1,$2,'fp-maquina-nova','email',$3, now() + interval '5 minutes','pendente')`,
      [p.t, p.u, hashCodigoReauth('123456')],
    );

    const r: any = await svc.reautorizarConfirmar({ email: p.email, senha: SENHA, fingerprint: 'fp-maquina-nova', codigo: '123456' });

    const movido = await equipamentoDe(p.s.rodrigo.id);
    expect(movido.token).toBe(r.syncToken);
    expect(movido.token).not.toBe(p.s.rodrigo.token);
    expect(movido.fingerprint).toBe('fp-maquina-nova');
    expect(r.unidadeId).toBe(p.u);
    expect((await equipamentoDe(p.s.gogem.id)).token).toBe(p.s.gogem.token); // o GoGeM segue vendendo
    expect((await equipamentoDe(p.s.lojaTeste.id)).token).toBe(p.s.lojaTeste.token);
  });

  it('pedido de re-autorização: a loja vem do servidor que vai ser movido', async () => {
    const p = await piloto();
    await q(`update equipamento set unidade_id = $2 where id = $1`, [p.s.lojaTeste.id, p.u2]);
    await q(`update equipamento set fingerprint = 'fp-da-loja-2' where id = $1`, [p.s.lojaTeste.id]);
    await q(
      `insert into ativacao (tenant_id, token_hash, status, device_fingerprint, reauth_ativo, reauth_metodo)
       values ($1,$2,'ativado','fp-da-loja-2',true,'email')`,
      [p.t, randomUUID()],
    );

    await svc.reautorizarSolicitar({ email: p.email, senha: SENHA, fingerprint: 'fp-outra-maquina' });

    const [pedido] = await q(`select unidade_id from reautorizacao_edge where tenant_id = $1`, [p.t]);
    expect(pedido.unidade_id).toBe(p.u2);
  });

  // ERR-466: a ativação copia o fim do teste da conta no dia da instalação; o "Liberar" do console e a assinatura mudam
  // só a CONTA (`empresa.trial_ate`). A renovação conferia a data velha da ativação: em 21/11/2026 o servidor da loja
  // travaria (lic_ativa = 0, toda gravação recusada) com a conta valendo até fevereiro.
  it('renovar: a conta estendida estende a licença do servidor; a conta nunca encurta; bloqueada segue recusada', async () => {
    const t = (await q(`insert into empresa (nome, trial_ate) values ('Teste licenca do servidor', now() + interval '90 days') returning id`))[0].id as string;
    empresas.push(t);
    await q(
      `insert into ativacao (tenant_id, token_hash, plano, trial, validade_ate, status, device_fingerprint)
       values ($1, $2, 'completo', true, now() - interval '1 day', 'ativado', 'fp-servidor')`,
      [t, randomUUID()],
    );
    const lease = () => (globalThis as any).__ultimoLease;
    const [conta] = await q(`select trial_ate from empresa where id = $1`, [t]);

    // A data da ativação já passou, a conta vale mais 90 dias (o caso da loja): renova, com o prazo da conta.
    (globalThis as any).__ultimoLease = null;
    expect(await svc.renovarLease(t, 'fp-servidor')).toEqual({ ativo: true, lease: 'lease-de-teste' });
    expect(lease().exp).toBe(new Date(conta.trial_ate).getTime());

    // O console estende mais 30 dias (a MESMA conta do `liberarLicenca`): o servidor acompanha.
    await q(`update empresa set trial_ate = greatest(coalesce(trial_ate, now()), now()) + make_interval(0, 0, 0, 30) where id = $1`, [t]);
    const [estendida] = await q(`select trial_ate from empresa where id = $1`, [t]);
    expect(await svc.renovarLease(t, 'fp-servidor')).toMatchObject({ ativo: true });
    expect(lease().exp).toBe(new Date(estendida.trial_ate).getTime());

    // As duas datas passaram: expirada, como antes.
    await q(`update empresa set trial_ate = now() - interval '2 days' where id = $1`, [t]);
    expect(await svc.renovarLease(t, 'fp-servidor')).toEqual({ ativo: false, motivo: 'expirada' });

    // A conta encurtada (o cancelamento da assinatura põe trial_ate = agora) não encurta o servidor.
    await q(`update ativacao set validade_ate = now() + interval '5 days' where tenant_id = $1`, [t]);
    const [ativ] = await q(`select validade_ate from ativacao where tenant_id = $1`, [t]);
    await q(`update empresa set trial_ate = now() where id = $1`, [t]);
    expect(await svc.renovarLease(t, 'fp-servidor')).toMatchObject({ ativo: true });
    expect(lease().exp).toBe(new Date(ativ.validade_ate).getTime());

    // Conta sem limite (legado): servidor sem prazo.
    await q(`update empresa set trial_ate = null where id = $1`, [t]);
    expect(await svc.renovarLease(t, 'fp-servidor')).toMatchObject({ ativo: true });
    expect(lease().exp).toBeNull();

    // A conta bloqueada pela distribuição continua cortando, e a máquina errada também.
    expect(await svc.renovarLease(t, 'fp-de-outra-maquina')).toEqual({ ativo: false, motivo: 'fingerprint_divergente' });
    await q(`update empresa set status = 'bloqueado' where id = $1`, [t]);
    expect(await svc.renovarLease(t, 'fp-servidor')).toEqual({ ativo: false, motivo: 'revogada' });
  });

  // EDGE-R1-52: a renovação pegava "a" ativação da empresa (`limit(1)` sem papel — V33). Com DUAS ativações válidas (um
  // servidor por loja), o servidor B recebia a de A e voltava `fingerprint_divergente`; o daemon de B gravava
  // `lic_ativa = 0` na hora (com 30 dias de tolerância restantes) e o interceptor do servidor B recusava toda gravação
  // comum com 402. Agora a renovação vai pela ativação da máquina do EQUIPAMENTO autenticado (o token).
  describe('renovar com duas ativações da mesma empresa (EDGE-R1-52)', () => {
    const FONTE_DAEMON = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');
    // A função de verdade do servidor da loja (`licenca()` do sync-daemon), com o GRACE_MS dela; o resto é injetado.
    function licencaDoDaemon(dep: { fetchT: any; estado: Map<string, string>; token: string; fp: string; nomeDoPc: string }) {
      const ini = FONTE_DAEMON.indexOf('const GRACE_MS =');
      const inicioFuncao = FONTE_DAEMON.indexOf('async function licenca()');
      const fim = FONTE_DAEMON.indexOf('\n}\n', inicioFuncao);
      if (ini < 0 || inicioFuncao < ini || fim < 0) throw new Error('sync-daemon.mjs mudou: GRACE_MS / licenca() não encontrados');
      // O `pool` do daemon: a gravação de várias chaves numa instrução (`gravarEstados`, EDGE-R1-103) grava os pares no mesmo
      // mapa do `setState` (o daemon de antes não o usa aqui).
      const pool = {
        query: async (texto: string, params: any[] = []) => {
          if (!/insert into sync_state/i.test(texto)) throw new Error(`consulta inesperada no teste: ${texto}`);
          for (let i = 0; i + 1 < params.length; i += 2) dep.estado.set(String(params[i]), String(params[i + 1]));
          return { rows: [] };
        },
      };
      const fabrica = new Function(
        'fetchT', 'getState', 'setState', 'CLOUD', 'TOKEN', 'fingerprintForte', 'hostname', 'process', 'pool',
        `${FONTE_DAEMON.slice(ini, fim + 2)}\nreturn licenca;`,
      );
      return fabrica(
        dep.fetchT,
        async (k: string, d: string) => (dep.estado.has(k) ? dep.estado.get(k) : d),
        async (k: string, v: string) => void dep.estado.set(k, String(v)),
        'https://nuvem.teste/api/v1',
        dep.token,
        () => dep.fp,
        () => dep.nomeDoPc,
        { env: {} },
        pool,
      ) as () => Promise<void>;
    }
    /** O `sync_state` do servidor da loja como o banco o devolve (uma linha por chave) — para o `statusEdge` de verdade. */
    const comoSyncState = (estado: Map<string, string>) => ({
      execute: async () => ({
        rows: ['lic_ativa', 'lic_motivo'].filter((k) => estado.has(k)).map((chave) => ({ chave, valor: estado.get(chave) })),
      }),
    });

    const controller = new LicencaController(svc);
    const guarda = new SyncTokenGuard(equip);
    // O caminho da nuvem de verdade: a guarda do token (qual equipamento é), o controlador e o serviço.
    async function renovarPelaRota(token: string, fp: string | undefined, fpLegado: string | undefined) {
      const req: any = { headers: { 'x-sync-token': token }, originalUrl: '/api/v1/edge/lease' };
      const ctx: any = {
        switchToHttp: () => ({ getRequest: () => req }),
        getHandler: () => (LicencaController.prototype as any).lease,
        getClass: () => LicencaController,
      };
      await guarda.canActivate(ctx);
      return controller.lease(req.sync, fp, fpLegado);
    }

    const lease = () => (globalThis as any).__ultimoLease;

    it('cada servidor renova pela ativação da SUA máquina; o vínculo de cada uma continua conferido', async () => {
      const p = await duasLojas();

      (globalThis as any).__ultimoLease = null;
      expect(await renovarPelaRota(p.eA.token, 'fp-maquina-a', 'PC-A')).toEqual({ ativo: true, lease: 'lease-de-teste' });
      expect(lease().fp).toBe('fp-maquina-a');
      (globalThis as any).__ultimoLease = null;
      // Antes: B recebia a ativação de A → { ativo: false, motivo: 'fingerprint_divergente' }.
      expect(await renovarPelaRota(p.eB.token, 'fp-maquina-b', 'PC-B')).toEqual({ ativo: true, lease: 'lease-de-teste' });
      expect(lease().fp).toBe('fp-maquina-b');

      // O anti-clone continua de pé em CADA máquina: o token de B num clone, ou na máquina de A, não renova.
      expect(await renovarPelaRota(p.eB.token, 'fp-clone', 'PC-CLONE')).toEqual({ ativo: false, motivo: 'fingerprint_divergente' });
      expect(await renovarPelaRota(p.eB.token, 'fp-maquina-a', 'PC-A')).toEqual({ ativo: false, motivo: 'fingerprint_divergente' });
      expect(await renovarPelaRota(p.eA.token, 'fp-maquina-b', 'PC-B')).toEqual({ ativo: false, motivo: 'fingerprint_divergente' });

      // A ativação de B suspensa pela distribuição corta só B — nunca empresta a de A.
      await q(`update ativacao set status = 'suspenso' where id = $1`, [p.aB]);
      expect(await renovarPelaRota(p.eB.token, 'fp-maquina-b', 'PC-B')).toEqual({ ativo: false, motivo: 'sem_licenca_ativa' });
      expect(await renovarPelaRota(p.eA.token, 'fp-maquina-a', 'PC-A')).toMatchObject({ ativo: true });
      // Nem uma ativação ativa ainda sem máquina empresta a licença à máquina cuja ativação está suspensa.
      await q(`insert into ativacao (tenant_id, token_hash, status) values ($1, $2, 'ativado')`, [p.t, randomUUID()]);
      expect(await renovarPelaRota(p.eB.token, 'fp-maquina-b', 'PC-B')).toEqual({ ativo: false, motivo: 'sem_licenca_ativa' });
      await q(`delete from ativacao where tenant_id = $1 and device_fingerprint is null`, [p.t]);
      await q(`update ativacao set status = 'ativado' where id = $1`, [p.aB]);

      // Migração do esquema legado (nome do PC) com DUAS ativações: casa pela de B e re-vincula SÓ a de B.
      await q(`update ativacao set device_fingerprint = 'PC-B' where id = $1`, [p.aB]);
      await q(`update equipamento set fingerprint = null where id = $1`, [p.eB.id]);
      expect(await renovarPelaRota(p.eB.token, 'fp-maquina-b', 'PC-B')).toMatchObject({ ativo: true });
      const vinculos = await q(`select id, device_fingerprint from ativacao where tenant_id = $1`, [p.t]);
      expect(Object.fromEntries(vinculos.map((v: any) => [v.id, v.device_fingerprint]))).toEqual({
        [p.aA]: 'fp-maquina-a',
        [p.aB]: 'fp-maquina-b',
      });
    });

    it('no servidor B: a renovação mantém a licença e a tolerância de 30 dias, e a gravação comum passa (sem 402)', async () => {
      const p = await duasLojas();
      const estado = new Map<string, string>();
      const DIA = 86_400_000;
      // B estava em dia: licença ativa e 30 dias de tolerância (menos uma hora) pela frente.
      estado.set('lic_ativa', '1');
      estado.set('lic_grace_ate', String(Date.now() + 30 * DIA - 3_600_000));
      let offline = false;
      const chamadas: string[] = [];
      const fetchT = async (url: string, opts: any) => {
        chamadas.push(url);
        if (offline) throw new Error('rede indisponível');
        const h = opts.headers;
        const corpo = await renovarPelaRota(h['x-sync-token'], h['x-sync-fp'], h['x-sync-fp-legacy']);
        return { ok: true, json: async () => corpo };
      };
      const licenca = licencaDoDaemon({ fetchT, estado, token: p.eB.token, fp: 'fp-maquina-b', nomeDoPc: 'PC-B' });

      const antes = Date.now();
      await licenca();
      expect(chamadas).toEqual(['https://nuvem.teste/api/v1/edge/lease']);
      // Antes: lic_ativa = '0' na hora.
      expect(estado.get('lic_ativa')).toBe('1');
      expect(Number(estado.get('lic_grace_ate'))).toBeGreaterThanOrEqual(antes + 30 * DIA);
      expect(estado.get('lic_lease')).toBe('lease-de-teste');

      // O interceptor do servidor B (EDGE_MODE) lê a marca gravada e deixa a gravação comum passar.
      const anterior = process.env.EDGE_MODE;
      process.env.EDGE_MODE = 'true';
      try {
        const doServidor = new LicencaService(comoSyncState(estado) as any, equip, {} as any);
        const intercept = (i: LicenseInterceptor) =>
          i.intercept(
            { switchToHttp: () => ({ getRequest: () => ({ method: 'POST', originalUrl: '/api/v1/comanda' }) }) } as any,
            { handle: () => of('gravou') },
          );
        await expect(intercept(new LicenseInterceptor(doServidor))).resolves.toBeDefined();

        // A tolerância continua valendo: sem internet, segue ativa até o fim dela; passou, corta.
        offline = true;
        await licenca();
        expect(estado.get('lic_ativa')).toBe('1');
        estado.set('lic_grace_ate', String(Date.now() - 1000));
        await licenca();
        expect(estado.get('lic_ativa')).toBe('0');
        await expect(intercept(new LicenseInterceptor(doServidor))).rejects.toMatchObject({ status: 402 });
      } finally {
        if (anterior === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = anterior;
      }
    });

    // Lateral da frente C: a resposta HTTP de ERRO da nuvem (401 do token revogado ou girado pelo "mover", 5xx da nuvem
    // fora) não passava por conferência nenhuma — só a queda da rede conferia a tolerância. Com o token revogado, a marca
    // `lic_ativa = 1` de antes ficava valendo PARA SEMPRE. Agora é "sem renovação", como a queda da rede.
    it('resposta de erro da nuvem (401, 500, 503) conta como sem renovação: vale a tolerância e corta no fim dela', async () => {
      const DIA = 86_400_000;
      for (const status of [401, 500, 503]) {
        const estado = new Map<string, string>([
          ['lic_ativa', '1'],
          ['lic_grace_ate', String(Date.now() + 5 * DIA)],
        ]);
        const fetchT = async () => ({ ok: false, status, json: async () => ({ message: 'Token de sync inválido' }) });
        const licenca = licencaDoDaemon({ fetchT, estado, token: 'token-revogado', fp: 'fp-x', nomeDoPc: 'PC-X' });

        await licenca();
        expect(estado.get('lic_ativa')).toBe('1'); // dentro da tolerância: a loja segue vendendo
        expect(Number(estado.get('lic_grace_ate'))).toBeLessThan(Date.now() + 6 * DIA); // e o erro não estica a tolerância

        estado.set('lic_grace_ate', String(Date.now() - 1000));
        await licenca();
        expect([status, estado.get('lic_ativa')]).toEqual([status, '0']); // antes: '1' para sempre
      }
    });

    it('servidor que nunca renovou (sem a marca da tolerância): a resposta de erro e a queda da rede começam a contar — nunca ativo para sempre', async () => {
      const DIA = 86_400_000;
      for (const falha of ['401', 'sem-rede']) {
        const estado = new Map<string, string>();
        const fetchT = async () => {
          if (falha === 'sem-rede') throw new Error('rede indisponível');
          return { ok: false, status: 401, json: async () => ({}) };
        };
        const licenca = licencaDoDaemon({ fetchT, estado, token: 'token-revogado', fp: 'fp-x', nomeDoPc: 'PC-X' });

        const antes = Date.now();
        await licenca();
        expect(estado.get('lic_ativa')).toBeUndefined(); // ainda não corta (a mesma liberação de antes do 1º ciclo)
        const ate = Number(estado.get('lic_grace_ate'));
        expect(ate).toBeGreaterThanOrEqual(antes + 30 * DIA);
        await licenca();
        expect(Number(estado.get('lic_grace_ate'))).toBe(ate); // conta da 1ª falha, não recomeça

        estado.set('lic_grace_ate', String(Date.now() - 1000));
        await licenca();
        expect([falha, estado.get('lic_ativa')]).toEqual([falha, '0']);
      }
    });

    it('a renovação que dá certo depois do erro estica a tolerância e volta a ativar', async () => {
      const estado = new Map<string, string>([
        ['lic_ativa', '0'],
        ['lic_grace_ate', String(Date.now() - 1000)],
      ]);
      let resposta: any = { ok: false, status: 503, json: async () => ({}) };
      const licenca = licencaDoDaemon({ fetchT: async () => resposta, estado, token: 't', fp: 'fp-x', nomeDoPc: 'PC-X' });
      await licenca();
      expect(estado.get('lic_ativa')).toBe('0');
      resposta = { ok: true, status: 200, json: async () => ({ ativo: true, lease: 'a.e30.b' }) };
      const antes = Date.now();
      await licenca();
      expect(estado.get('lic_ativa')).toBe('1');
      expect(Number(estado.get('lic_grace_ate'))).toBeGreaterThanOrEqual(antes + 30 * 86_400_000);
    });

    // EDGE-R1-103 (auditoria do Edge, PDF 345cb252): todo 402 dizia "Seu teste do Regem expirou. Assine para reativar." — também a
    // empresa com a assinatura paga e o acesso bloqueado pela distribuição. Agora o daemon grava o MOTIVO da recusa junto da marca
    // e o 402 do servidor (e o da nuvem) diz o motivo de verdade. O caminho inteiro: a nuvem recusa a renovação → o `licenca()` de
    // verdade do daemon grava → o `statusEdge` de verdade lê → o interceptor responde.
    it('EDGE-R1-103: a empresa bloqueada pela distribuição — o 402 do servidor e o da nuvem dizem o bloqueio, nunca "seu teste expirou"', async () => {
      const p = await duasLojas();
      const DIA = 86_400_000;
      const estado = new Map<string, string>([
        ['lic_ativa', '1'],
        ['lic_grace_ate', String(Date.now() + 30 * DIA)],
      ]);
      let offline = false;
      const fetchT = async (_url: string, opts: any) => {
        if (offline) throw new Error('rede indisponível');
        const h = opts.headers;
        const corpo = await renovarPelaRota(h['x-sync-token'], h['x-sync-fp'], h['x-sync-fp-legacy']);
        return { ok: true, json: async () => corpo };
      };
      const licenca = licencaDoDaemon({ fetchT, estado, token: p.eB.token, fp: 'fp-maquina-b', nomeDoPc: 'PC-B' });
      const anterior = process.env.EDGE_MODE;
      const gravar = (i: LicenseInterceptor, user?: any) =>
        i.intercept(
          { switchToHttp: () => ({ getRequest: () => ({ method: 'POST', originalUrl: '/api/v1/comanda', user }) }) } as any,
          { handle: () => of('gravou') },
        );
      const recusa = async (pr: Promise<any>) => {
        try {
          await pr;
          return null;
        } catch (e: any) {
          return { status: e.getStatus?.(), ...(e.getResponse?.() ?? {}) };
        }
      };
      const BLOQUEIO = 'O acesso desta empresa ao Regem está bloqueado pela distribuição. Fale com o suporte para reativar.';
      try {
        // A distribuição bloqueia a empresa (o "Revogar" do console) — a assinatura continua paga.
        await q(`update empresa set status = 'bloqueado' where id = $1`, [p.t]);
        await licenca();
        expect([estado.get('lic_ativa'), estado.get('lic_motivo')]).toEqual(['0', 'revogada']);

        process.env.EDGE_MODE = 'true';
        const doServidor = new LicencaService(comoSyncState(estado) as any, equip, {} as any);
        // Antes: { licenca: 'expirado', message: 'Seu teste do Regem expirou. Assine para reativar.' }.
        expect(await recusa(gravar(new LicenseInterceptor(doServidor)))).toEqual({ status: 402, licenca: 'bloqueado', message: BLOQUEIO });

        // Sem rede e com a tolerância vencida, o motivo da nuvem continua (não vira "sem renovação").
        offline = true;
        estado.set('lic_grace_ate', String(Date.now() - 1000));
        await licenca();
        expect([estado.get('lic_ativa'), estado.get('lic_motivo')]).toEqual(['0', 'revogada']);

        // Na nuvem, o status da conta de verdade: o mesmo bloqueio.
        delete process.env.EDGE_MODE;
        const daNuvem = new LicencaService(db, equip, {} as any);
        expect(await recusa(gravar(new LicenseInterceptor(daNuvem), { tenantId: p.t }))).toEqual({ status: 402, licenca: 'bloqueado', message: BLOQUEIO });

        // A distribuição desbloqueia e a rede volta: a renovação limpa o motivo junto da marca e a gravação passa.
        await q(`update empresa set status = 'ativo' where id = $1`, [p.t]);
        offline = false;
        await licenca();
        expect([estado.get('lic_ativa'), estado.get('lic_motivo')]).toEqual(['1', '']);
        process.env.EDGE_MODE = 'true';
        await expect(gravar(new LicenseInterceptor(doServidor))).resolves.toBeDefined();

        // O servidor ativo que fica sem renovar até o fim da tolerância: "sem renovar", com os dias — nunca "assine".
        offline = true;
        estado.set('lic_grace_ate', String(Date.now() - 1000));
        await licenca();
        expect([estado.get('lic_ativa'), estado.get('lic_motivo')]).toEqual(['0', 'sem_renovacao']);
        const semRenovar = await recusa(gravar(new LicenseInterceptor(doServidor)));
        expect(semRenovar).toMatchObject({ status: 402, licenca: 'sem_renovacao' });
        expect(semRenovar?.message).toMatch(/^Este servidor está há mais de 30 dias sem renovar a licença com a nuvem\./);
      } finally {
        if (anterior === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = anterior;
        await q(`update empresa set status = 'ativo' where id = $1`, [p.t]);
      }
    });

    // Lateral da frente C: a batida gravava o histórico (`edge_heartbeat.ativacao_id`) na ativação "da empresa"
    // (`limit(1)` sem papel, V33) — a batida do servidor B ia para a ativação de A.
    it('a batida grava o histórico na ativação DA MÁQUINA de cada servidor; sem máquina conhecida, sem ativação (nunca a de outra loja)', async () => {
      // A `edge_heartbeat` deste schema é a da mig 082: as colunas que a batida grava e vieram depois.
      for (const [col, tipo] of [['unidade_id', 'uuid'], ['fingerprint', 'text'], ['saude', 'jsonb']])
        await q(`alter table edge_heartbeat add column if not exists ${col} ${tipo}`);
      const p = await duasLojas();
      const historico = async () =>
        q(`select ativacao_id, unidade_id from edge_heartbeat where tenant_id = $1 order by recebido_em, id`, [p.t]);
      try {
        await svc.heartbeat(p.t, p.u1, { versao: '1', estado: 'sync_ok', fingerprint: 'fp-maquina-a' }, p.eA.id);
        await svc.heartbeat(p.t, p.u2, { versao: '1', estado: 'sync_ok', fingerprint: 'fp-maquina-b' }, p.eB.id);
        expect(await historico()).toEqual([
          { ativacao_id: p.aA, unidade_id: p.u1 },
          { ativacao_id: p.aB, unidade_id: p.u2 },
        ]);

        // Um servidor sem a máquina gravada, que informa uma máquina sem ativação: o histórico fica sem ativação.
        await q(`delete from edge_heartbeat where tenant_id = $1`, [p.t]);
        const eC = await servidor(p.t, p.u2, 'Servidor sem maquina', { pushDiasAtras: 0, criadoDiasAtras: 1 });
        await svc.heartbeat(p.t, null, { versao: '1', estado: 'sync_ok', fingerprint: 'fp-desconhecida' }, eC.id);
        // Edge antigo, sem a máquina gravada: vale a que ele informa.
        await q(`update edge_heartbeat set recebido_em = now() - interval '1 hour' where tenant_id = $1`, [p.t]);
        await svc.heartbeat(p.t, null, { versao: '1', estado: 'sync_ok', fingerprint: 'fp-maquina-b' }, eC.id);
        expect((await historico()).map((h: any) => h.ativacao_id)).toEqual([null, p.aB]);
      } finally {
        await q(`delete from edge_status where tenant_id = $1`, [p.t]);
      }
    });

    // EDGE-R1-107 (auditoria do Edge, PDF 345cb252): a janela de 30 min da amostra era da empresa e da loja — na troca do servidor
    // da loja (a máquina nova na mesma loja, a velha ainda batendo), a batida de uma suprimia a amostra da outra e o histórico
    // guardava uma só. Agora a janela é da MÁQUINA.
    it('EDGE-R1-107: dois servidores na MESMA loja — cada batida com a sua amostra, na ativação da sua máquina', async () => {
      for (const [col, tipo] of [['unidade_id', 'uuid'], ['fingerprint', 'text'], ['saude', 'jsonb']])
        await q(`alter table edge_heartbeat add column if not exists ${col} ${tipo}`);
      const p = await duasLojas();
      try {
        // A máquina nova (B) instalada na loja A, com a velha (A) ainda batendo; depois as duas de novo dentro dos 30 min.
        const batida = (fp: string) => ({ versao: '1', estado: 'sync_ok', comSaude: true, fingerprint: fp });
        await svc.heartbeat(p.t, p.u1, batida('fp-maquina-a'), p.eA.id);
        await svc.heartbeat(p.t, p.u1, batida('fp-maquina-b'), p.eB.id);
        await svc.heartbeat(p.t, p.u1, batida('fp-maquina-a'), p.eA.id);
        await svc.heartbeat(p.t, p.u1, batida('fp-maquina-b'), p.eB.id);
        const h = await q(`select ativacao_id, unidade_id, fingerprint from edge_heartbeat where tenant_id = $1 order by recebido_em, id`, [p.t]);
        // Antes: só a da máquina A.
        expect(h).toEqual([
          { ativacao_id: p.aA, unidade_id: p.u1, fingerprint: 'fp-maquina-a' },
          { ativacao_id: p.aB, unidade_id: p.u1, fingerprint: 'fp-maquina-b' },
        ]);
      } finally {
        await q(`delete from edge_status where tenant_id = $1`, [p.t]);
      }
    });
  });

  // Lateral da frente C, 2ª parte: a instalação passou a criar UMA ativação por servidor de loja. O que é da EMPRESA (a trava
  // da instalação, o método e o app autenticador) tem de valer em todas; o que é de UM servidor (validade, versão, saúde,
  // "online", a loja) vem da máquina dele. Cada teste reprova no código de antes (lido de "a ativação mais recente" ou gravado
  // só numa ativação). As chamadas com a assinatura nova vão por `as any`: a prova no código antigo roda o mesmo arquivo.
  describe('várias ativações por empresa: app autenticador, tela, frota e console (lateral da frente C)', () => {
    const DIST: any = new DistribuicaoService(db, {} as any, { registrar: async () => {} } as any);
    const autor = { id: randomUUID(), nome: 'Tecnico de teste', perfil: 'tecnico' };
    const comEdge: any = new LicencaService(db, equip, { atualizacao: async (v: string) => ({ atualizar: false, ultima: v }) } as any);
    const lic: any = svc;
    const ativacoes = (t: string) =>
      q(
        `select id, reauth_ativo, reauth_metodo, reauth_totp_secret, device_fingerprint from ativacao where tenant_id = $1 order by criado_em`,
        [t],
      );

    afterAll(async () => {
      if (empresas.length) await q(`delete from edge_status where tenant_id = any($1::uuid[])`, [empresas]);
    });

    // O código de 6 dígitos que o app autenticador mostra agora (RFC 6238, a mesma conta do `totp.ts`).
    function codigoDoApp(segredo: string, agora = Date.now()) {
      const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
      let bits = '';
      for (const ch of segredo.toUpperCase()) {
        const v = B32.indexOf(ch);
        if (v >= 0) bits += v.toString(2).padStart(5, '0');
      }
      const bytes: number[] = [];
      for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
      const passo = Math.floor(agora / 30_000);
      const buf = Buffer.alloc(8);
      buf.writeUInt32BE(Math.floor(passo / 2 ** 32), 0);
      buf.writeUInt32BE(passo >>> 0, 4);
      const h = createHmac('sha1', Buffer.from(bytes)).update(buf).digest();
      const off = h[h.length - 1] & 0x0f;
      const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
      return (bin % 1_000_000).toString().padStart(6, '0');
    }

    /** O `edge_status` de um servidor: a batida de `minutos` atrás, com a cópia em dia. */
    async function status(t: string, u: string, equipamentoId: string, fp: string, versao: string, minutos: number) {
      const quando = new Date(Date.now() - minutos * 60_000).toISOString();
      await q(
        `insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, estado, fingerprint, disco_livre_mb, saude, recebido_em)
         values ($1, $2, $3, $4, 'sync_ok', $5, 40960, $6::jsonb, $7::timestamptz)
         on conflict (equipamento_id) do update
           set versao = excluded.versao, fingerprint = excluded.fingerprint, unidade_id = excluded.unidade_id,
               saude = excluded.saude, recebido_em = excluded.recebido_em`,
        [equipamentoId, t, u, versao, fp, JSON.stringify({ backup: { ok: true, em: quando, mb: 2 }, fimDeCicloEm: quando }), quando],
      );
    }

    it('o app autenticador é da empresa: o segredo e o método vão para TODAS as ativações (pela loja e pela frota)', async () => {
      const p = await duasLojas();
      // Pela tela da loja (presidente): antes o QR ia só para a ativação mais recente (a de B) e o "mover" da loja A seguia
      // só com o e-mail.
      const { secret } = await lic.minhaReauthTotpIniciar(p.t);
      expect(verificarTotp(secret, codigoDoApp(secret))).toBe(true); // a conta do teste é a do servidor
      expect((await ativacoes(p.t)).map((a: any) => a.reauth_totp_secret)).toEqual([secret, secret]);
      await expect(lic.minhaReauthTotpConfirmar(p.t, '12345')).rejects.toThrow(/Código inválido/);
      expect((await ativacoes(p.t)).map((a: any) => [a.reauth_metodo, a.reauth_ativo])).toEqual([
        ['email', false],
        ['email', false],
      ]);
      expect(await lic.minhaReauthTotpConfirmar(p.t, codigoDoApp(secret))).toEqual({ ok: true });
      expect((await ativacoes(p.t)).map((a: any) => [a.reauth_metodo, a.reauth_ativo])).toEqual([
        ['totp', true],
        ['totp', true],
      ]);

      // Pela frota da distribuição (o id da linha da loja A, a mais antiga): o mesmo, em todas.
      const novo = await lic.reauthTotpIniciar(p.aA);
      expect((await ativacoes(p.t)).map((a: any) => a.reauth_totp_secret)).toEqual([novo.secret, novo.secret]);

      // Ativações de antes desta correção, com o segredo numa só: o código dele liga todas, todas com ele.
      const antigo = gerarSegredoBase32();
      await q(`update ativacao set reauth_totp_secret = null, reauth_metodo = 'email', reauth_ativo = false where tenant_id = $1`, [p.t]);
      await q(`update ativacao set reauth_totp_secret = $2 where id = $1`, [p.aA, antigo]);
      expect(await lic.reauthTotpConfirmar(p.aB, codigoDoApp(antigo))).toEqual({ ok: true });
      expect((await ativacoes(p.t)).map((a: any) => [a.reauth_totp_secret, a.reauth_metodo, a.reauth_ativo])).toEqual([
        [antigo, 'totp', true],
        [antigo, 'totp', true],
      ]);

      // Empresa sem servidor instalado: a mesma recusa de antes.
      const vazia = (await q(`insert into empresa (nome) values ('Teste sem servidor') returning id`))[0].id as string;
      empresas.push(vazia);
      await expect(lic.minhaReauthTotpIniciar(vazia)).rejects.toThrow(/ainda não tem servidor local instalado/);
    });

    it('a trava pela frota e pelo console: o mesmo efeito em todas as ativações; o app autenticador só com o segredo em todas', async () => {
      const p = await duasLojas();
      await q(`update ativacao set reauth_ativo = false, reauth_metodo = 'email' where tenant_id = $1`, [p.t]);
      // Pela frota (a linha da loja A): antes ligava só a de A.
      expect(await lic.reauthConfig(p.aA, { ativo: true, metodo: 'email' })).toEqual({ ok: true, reauthAtivo: true, reauthMetodo: 'email' });
      expect((await ativacoes(p.t)).map((a: any) => a.reauth_ativo)).toEqual([true, true]);
      // Pelo console: desliga todas.
      expect(await DIST.trava(p.t, { ativo: false, metodo: 'email' }, autor)).toMatchObject({ reauthAtivo: false, reauthMetodo: 'email' });
      expect((await ativacoes(p.t)).map((a: any) => a.reauth_ativo)).toEqual([false, false]);

      // O app autenticador como método: nenhum dos dois caminhos aceita sem o segredo em TODAS (antes o console aceitava sem
      // segredo nenhum, e a frota olhava só a ativação do id).
      await q(`update ativacao set reauth_totp_secret = $2 where id = $1`, [p.aA, gerarSegredoBase32()]);
      await expect(DIST.trava(p.t, { ativo: true, metodo: 'totp' }, autor)).rejects.toThrow(/app autenticador/);
      await expect(lic.reauthConfig(p.aA, { ativo: true, metodo: 'totp' })).rejects.toThrow(/app autenticador/);
      expect((await ativacoes(p.t)).map((a: any) => [a.reauth_ativo, a.reauth_metodo])).toEqual([
        [false, 'email'],
        [false, 'email'],
      ]);

      // O corpo sem "ativo" não mexe na trava (V15) — antes, o console a DESLIGAVA em todas.
      await q(`update ativacao set reauth_ativo = true where tenant_id = $1`, [p.t]);
      await expect(DIST.trava(p.t, {}, autor)).rejects.toThrow(/"ativo"/);
      await expect(lic.reauthConfig(p.aB, {})).rejects.toThrow(/"ativo"/);
      expect((await ativacoes(p.t)).map((a: any) => a.reauth_ativo)).toEqual([true, true]);

      // A auditoria do console: só a mudança feita, com as ativações tocadas.
      const aud = await q(`select acao, detalhe from distribuicao_auditoria where alvo = $1 order by criado_em`, [p.t]);
      expect(aud).toEqual([{ acao: 'trava_instalacao_desligou', detalhe: { metodo: 'email', ativacoes: 2 } }]);
    });

    it('liberar máquina: só a pedida; sem o pedido, a única vinculada — com duas, 409 e nada muda', async () => {
      const p = await duasLojas();
      const maquinas = async (t: string) => (await ativacoes(t)).map((a: any) => a.device_fingerprint);
      // Antes: soltava as duas (e o anti-clone das duas lojas).
      await expect(DIST.liberarMaquina(p.t, autor, {})).rejects.toThrow(/2 máquinas \(Loja A, Loja B\)/);
      expect(await maquinas(p.t)).toEqual(['fp-maquina-a', 'fp-maquina-b']);

      expect(await DIST.liberarMaquina(p.t, autor, { ativacaoId: p.aB })).toEqual({ ok: true, ativacaoId: p.aB });
      expect(await maquinas(p.t)).toEqual(['fp-maquina-a', null]);
      // Agora uma só vinculada: sem o pedido, solta ela (o caso de sempre, a empresa com um servidor).
      expect(await DIST.liberarMaquina(p.t, autor, {})).toEqual({ ok: true, ativacaoId: p.aA });
      expect(await maquinas(p.t)).toEqual([null, null]);

      // A ativação de OUTRA empresa não se solta por esta; id que não é UUID e campo de fora: recusa antes de gravar.
      const outra = await duasLojas();
      await expect(DIST.liberarMaquina(p.t, autor, { ativacaoId: outra.aA })).rejects.toThrow(/não é desta empresa/);
      await expect(DIST.liberarMaquina(p.t, autor, { ativacaoId: 'x' })).rejects.toThrow(/ativacaoId/);
      await expect(DIST.liberarMaquina(p.t, autor, { tenantId: outra.t })).rejects.toThrow(/Campo não aceito: tenantId/);
      expect(await maquinas(outra.t)).toEqual(['fp-maquina-a', 'fp-maquina-b']);

      const aud = await q(`select acao, detalhe from distribuicao_auditoria where alvo = $1 order by criado_em`, [p.t]);
      expect(aud).toEqual([
        { acao: 'equipamento_liberado', detalhe: { ativacaoId: p.aB } },
        { acao: 'equipamento_liberado', detalhe: { ativacaoId: p.aA } },
      ]);
    });

    it('a tela "Servidor local" e o "o que vence" do Mister: o servidor DA LOJA em uso; sem a loja, o que mais pede atenção', async () => {
      const p = await duasLojas();
      // A: sem notícia há 2 h, versão velha; B: bateu agora. B é a ativação mais recente e o último status da empresa.
      await status(p.t, p.u1, p.eA.id, 'fp-maquina-a', '1.30.10', 120);
      await status(p.t, p.u2, p.eB.id, 'fp-maquina-b', '1.30.17', 0);
      const ctl: any = new LicencaController(svc);
      // Antes: a loja A via o servidor de B (versão, "online", a saúde).
      expect(await ctl.meuServidor({ tenantId: p.t }, p.u1)).toMatchObject({ ativacaoId: p.aA, instalado: true, versao: '1.30.10', online: false });
      expect(await ctl.meuServidor({ tenantId: p.t }, p.u2)).toMatchObject({ ativacaoId: p.aB, instalado: true, versao: '1.30.17', online: true });
      // Na rede (o presidente sem loja; a tela tem uma linha só): o que mais pede atenção — A, sem notícia.
      const naRede = await lic.minhaLojaServidor(p.t, null);
      expect(naRede).toMatchObject({ ativacaoId: p.aA, versao: '1.30.10', online: false });
      expect(naRede.medicao.desatualizada).toBe(true);
      expect(naRede).not.toHaveProperty('ativacaoAte');
      expect(naRede).not.toHaveProperty('saude');
      // Uma loja SEM servidor não mostra o de outra loja; o cabeçalho que não é UUID não quebra (nem mostra outra loja).
      const u3 = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja C') returning id`, [p.t]))[0].id as string;
      expect(await lic.minhaLojaServidor(p.t, u3)).toEqual({ instalado: false });
      expect(await lic.minhaLojaServidor(p.t, 'nao-e-uuid')).toEqual({ instalado: false });

      // O Mister: a validade e a versão DO SERVIDOR da loja; sem a loja, a licença que vence primeiro. A conta vale 90 dias.
      await q(`update ativacao set validade_ate = now() + interval '200 days' where id = $1`, [p.aA]);
      await q(`update ativacao set validade_ate = now() + interval '10 days' where id = $1`, [p.aB]);
      const dias = (d: Date) => Math.round((new Date(d).getTime() - Date.now()) / 86_400_000);
      const deA = await comEdge.vencimentoDoServidor(p.t, p.u1);
      expect([deA.versao, dias(deA.validaAte)]).toEqual(['1.30.10', 200]);
      const deB = await comEdge.vencimentoDoServidor(p.t, p.u2);
      expect([deB.versao, dias(deB.validaAte)]).toEqual(['1.30.17', 90]);
      const pior = await comEdge.vencimentoDoServidor(p.t);
      expect([pior.versao, dias(pior.validaAte)]).toEqual(['1.30.17', 90]);
    });

    it('a frota: cada linha com o status e a loja DA MÁQUINA dela (antes, o último servidor da empresa em todas)', async () => {
      const p = await duasLojas();
      await status(p.t, p.u1, p.eA.id, 'fp-maquina-a', '1.30.10', 120);
      await status(p.t, p.u2, p.eB.id, 'fp-maquina-b', '1.30.17', 0);
      const [semMaquina] = await q(`insert into ativacao (tenant_id, token_hash, status) values ($1, $2, 'emitido') returning id`, [
        p.t,
        randomUUID(),
      ]);
      const porId = Object.fromEntries((await svc.frota()).map((l: any) => [l.id, l]));
      expect(porId[p.aA]).toMatchObject({ versao: '1.30.10', unidadeId: p.u1, online: false, vinculado: true });
      expect(porId[p.aB]).toMatchObject({ versao: '1.30.17', unidadeId: p.u2, online: true, vinculado: true });
      // A ativação ainda sem máquina numa empresa com outras: sem status (nunca o servidor de outra loja).
      expect(porId[semMaquina.id]).toMatchObject({ versao: null, heartbeatEm: null, online: false, vinculado: false });

      // A empresa com UMA ativação segue vendo o servidor dela, mesmo com o vínculo antigo (o nome do PC) — a reserva.
      const t1 = (await q(`insert into empresa (nome) values ('Teste uma ativacao') returning id`))[0].id as string;
      empresas.push(t1);
      const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja unica') returning id`, [t1]))[0].id as string;
      const e = await servidor(t1, u, 'Servidor antigo', { pushDiasAtras: 0, criadoDiasAtras: 40 });
      const [unica] = await q(
        `insert into ativacao (tenant_id, token_hash, status, device_fingerprint) values ($1, $2, 'ativado', 'PC-DA-LOJA') returning id`,
        [t1, randomUUID()],
      );
      await status(t1, u, e.id, 'fp-forte-da-loja', '1.30.16', 0);
      const deNovo = Object.fromEntries((await svc.frota()).map((l: any) => [l.id, l]));
      expect(deNovo[unica.id]).toMatchObject({ versao: '1.30.16', unidadeId: u, online: true });
      expect(await lic.minhaLojaServidor(t1, null)).toMatchObject({ ativacaoId: unica.id, versao: '1.30.16', online: true });
    });
  });
});
