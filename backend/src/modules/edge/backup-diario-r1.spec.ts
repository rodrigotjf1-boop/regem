import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { backupDoLojista } from '../licenca/saude-do-servidor';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O BACKUP DIÁRIO DO SERVIDOR DA LOJA (auditoria do Edge, PDF 345cb252, frente G):
// EDGE-R1-122 — o marcador `ultimo-backup.json` ocupado na troca: a falha da tentativa ficava só no log e a saúde repetia o
//               sucesso anterior (data antiga, erro nulo) até uma tentativa seguinte com o arquivo livre;
// EDGE-R1-86  — um bit trocado na cópia cifrada (decifrar passa a falhar) seguia "cópia confirmada" — nada guardava uma soma;
// EDGE-R1-85  — o pg_dump que sai 0 com 18 bytes ilegíveis virava cópia cifrada "ok" — nada conferia o conteúdo.
// Auditoria do Edge R5 (PDF cb7ad9c3): EDGE-R5-15 (a reconferência também quando a diária falha) e a pendência da marca antiga
// ("verificada" só pelo índice, de uma versão anterior, não confirma a cópia). No fim do arquivo.
// Auditoria do Edge R6 (PDF 4019f579): o reteste do EDGE-R5-15 (o PostgreSQL do sistema com a falha antes da escolha das
// ferramentas) e o EDGE-R6-05 (a reserva de espaço medida antes de toda decifragem). No fim do arquivo.
// Auditoria do Edge R7 (PDF f37aa0c3): o EDGE-R7-01 (a reserva comparada em bytes, sem o MB arredondado). No fim do arquivo.
// EDGE_DO_TESTE: outra pasta com os mesmos scripts (ex.: os de cb7ad9c3, para provar que os testes novos reprovam neles).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const BACKUP = join(EDGE, 'backup.ps1');
const MODULO = join(EDGE, 'marcador-backup.mjs');
const LADO = '.integridade.json';
jest.setTimeout(240_000);

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Roda a leitura de verdade (ESM) num Node à parte: o jest roda em CommonJS. `corpo` = os passos, com `args`. */
function rodarLeitura(corpo: string, args: string[]): any {
  const pasta = mkdtempSync(join(tmpdir(), 'regem-bkr1-run-'));
  try {
    const runner = join(pasta, 'run.mjs');
    writeFileSync(
      runner,
      `import { lerStatusDoBackup } from ${JSON.stringify(pathToFileURL(MODULO).href)};\n` +
        `import { readFileSync, writeFileSync, utimesSync } from 'node:fs';\n` +
        `const args = process.argv.slice(2);\n${corpo}\n`,
    );
    const r = spawnSync(process.execPath, [runner, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`o módulo falhou: ${r.stderr}`);
    return JSON.parse(r.stdout.trim());
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}
const ler = (dirBk: string, agoraMs: number) =>
  rodarLeitura('console.log(JSON.stringify(lerStatusDoBackup(args[0], Number(args[1]))));', [dirBk, String(agoraMs)]);

/**
 * Uma cópia como o backup.ps1 novo deixa: o arquivo, a soma ao lado (conferida = `leitura: 'integral'`) e (opcional) o marcador
 * apontando para ela. `marcaAntiga`: o registro como a versão que conferia só o índice gravava (`verificada: true`, sem a `leitura`).
 */
function gravarCopia(
  dirBk: string,
  nome: string,
  conteudo: Buffer,
  emIso: string,
  opcoes: { marcador?: boolean; verificada?: boolean; marcaAntiga?: boolean } = {},
) {
  writeFileSync(join(dirBk, nome), conteudo);
  const t = Math.floor(Date.parse(emIso) / 1000); // segundo inteiro: a data volta exata depois de mexer no arquivo
  utimesSync(join(dirBk, nome), t, t);
  const verificada = opcoes.verificada !== false;
  const motivo = verificada ? null : 'a copia foi criada, mas nao foi conferida (sem o pg_restore neste servidor)';
  const leitura = verificada && !opcoes.marcaAntiga ? { leitura: 'integral' } : {};
  writeFileSync(join(dirBk, nome + LADO), JSON.stringify({ sha256: sha(conteudo), bytes: conteudo.length, verificada, ...leitura, motivo, em: emIso }));
  if (opcoes.marcador !== false)
    writeFileSync(join(dirBk, 'ultimo-backup.json'), JSON.stringify({ ok: true, em: emIso, duracao_s: 2, arquivo: nome, bytes: conteudo.length, erro: null }));
}

/** Troca UM bit no fim do arquivo (a avaria do auditor). `manterData`: devolve a data de antes (a avaria do disco não a muda). */
function trocarUmBit(arquivo: string, manterData = false) {
  const b = readFileSync(arquivo);
  b[b.length - 1] ^= 0x01;
  writeFileSync(arquivo, b);
  if (manterData) {
    const t = Math.floor(Date.parse('2026-12-04T06:00:00.000Z') / 1000);
    utimesSync(arquivo, t, t);
  }
}

describe('a leitura do backup — soma de integridade, resultado pendente e cópia não conferida (qualquer sistema)', () => {
  let raiz: string;
  beforeEach(() => {
    raiz = mkdtempSync(join(tmpdir(), 'regem-bkr1-'));
  });
  afterEach(() => rmSync(raiz, { recursive: true, force: true }));

  const T0 = Date.parse('2026-12-04T06:00:00.000Z');
  const cifrada = Buffer.alloc(310, 0x5a); // o tamanho da cópia cifrada do auditor

  it('EDGE-R1-86: UM bit trocado no fim da cópia cifrada — deixa de ser "cópia confirmada" (era ok=true e problema=null)', () => {
    gravarCopia(raiz, 'db-20261204-030000.dump.enc', cifrada, '2026-12-04T06:00:00.000Z');
    const antes = ler(raiz, T0);
    expect(antes).toMatchObject({ ok: true, problema: null, copia: { arquivo: 'db-20261204-030000.dump.enc', integridade: 'conferida', verificadaEm: new Date(T0).toISOString() } });

    trocarUmBit(join(raiz, 'db-20261204-030000.dump.enc'));
    const depois = ler(raiz, T0 + 60_000);
    expect(depois).toMatchObject({ ok: false, problema: 'corrompida', copia: null, horas: null, mb: null });
    expect(depois.erro).toMatch(/integridade/);
  });

  it('EDGE-R1-86: com uma cópia anterior íntegra, ela é a última confirmada (com a data dela e a da conferência)', () => {
    gravarCopia(raiz, 'db-20261203-030000.dump.enc', Buffer.alloc(300, 1), '2026-12-03T06:00:00.000Z', { marcador: false });
    gravarCopia(raiz, 'db-20261204-030000.dump.enc', cifrada, '2026-12-04T06:00:00.000Z');
    trocarUmBit(join(raiz, 'db-20261204-030000.dump.enc'));
    expect(ler(raiz, T0)).toMatchObject({
      ok: false, problema: 'corrompida', em: '2026-12-04T06:00:00.000Z', horas: 24,
      copia: { arquivo: 'db-20261203-030000.dump.enc', integridade: 'conferida', verificadaEm: new Date(T0).toISOString() },
    });
  });

  it('EDGE-R1-86: a conferência é periódica — no mesmo processo a soma vale 6 h; a avaria sem mudar a data aparece na seguinte', () => {
    gravarCopia(raiz, 'db-20261204-030000.dump.enc', cifrada, '2026-12-04T06:00:00.000Z');
    const arq = join(raiz, 'db-20261204-030000.dump.enc');
    const [r1, r2, r3] = rodarLeitura(
      [
        'const t0 = Number(args[2]);',
        'const r1 = lerStatusDoBackup(args[0], t0);',
        // a avaria do disco: o conteúdo muda, a data e o tamanho não
        'const b = readFileSync(args[1]); b[b.length - 1] ^= 1; writeFileSync(args[1], b);',
        'const t = Math.floor(Date.parse("2026-12-04T06:00:00.000Z") / 1000); utimesSync(args[1], t, t);',
        'const r2 = lerStatusDoBackup(args[0], t0 + 3600e3);',
        'const r3 = lerStatusDoBackup(args[0], t0 + 6 * 3600e3 + 60e3);',
        'console.log(JSON.stringify([r1, r2, r3]));',
      ].join('\n'),
      [raiz, arq, String(T0)],
    );
    expect(r1).toMatchObject({ ok: true, copia: { integridade: 'conferida', verificadaEm: new Date(T0).toISOString() } });
    // 1 h depois: a conferência de 1 h atrás, com a DATA dela (o painel mostra "integridade conferida às 03:00").
    expect(r2).toMatchObject({ ok: true, copia: { integridade: 'conferida', verificadaEm: new Date(T0).toISOString() } });
    // 6 h depois: conferida de novo — a avaria aparece.
    expect(r3).toMatchObject({ ok: false, problema: 'corrompida', copia: null });
  });

  it('EDGE-R1-86: a cópia sem soma (feita antes desta versão) segue confirmada pelo tamanho, dita "sem_soma" e sem data de conferência', () => {
    writeFileSync(join(raiz, 'db-20261204-030000.dump.enc'), cifrada);
    writeFileSync(join(raiz, 'ultimo-backup.json'), JSON.stringify({ ok: true, em: '2026-12-04T06:00:00.000Z', arquivo: 'db-20261204-030000.dump.enc', bytes: 310 }));
    expect(ler(raiz, T0)).toMatchObject({ ok: true, problema: null, copia: { integridade: 'sem_soma', verificadaEm: null } });
    // O registro da soma estragado não confirma a cópia.
    writeFileSync(join(raiz, 'db-20261204-030000.dump.enc' + LADO), '{ "sha256": ');
    expect(ler(raiz, T0)).toMatchObject({ ok: false, problema: 'ilegivel', copia: null });
  });

  it('EDGE-R1-85: a cópia gravada sem a conferência do pg_restore não é cópia confirmada ("nao_verificada"), nem como reserva', () => {
    gravarCopia(raiz, 'db-20261203-030000.dump.enc', Buffer.alloc(300, 1), '2026-12-03T06:00:00.000Z', { marcador: false, verificada: false });
    gravarCopia(raiz, 'db-20261204-030000.dump.enc', cifrada, '2026-12-04T06:00:00.000Z', { verificada: false });
    const r = ler(raiz, T0);
    expect(r).toMatchObject({ ok: false, problema: 'nao_verificada', copia: null });
    expect(r.erro).toMatch(/pg_restore/);
  });

  it('pendência do R5: o registro "verificada" SEM a marca da leitura integral (a versão que conferia só o índice) não confirma a cópia — nem como reserva', () => {
    gravarCopia(raiz, 'db-20261203-030000.dump.enc', Buffer.alloc(300, 1), '2026-12-03T06:00:00.000Z', { marcador: false, marcaAntiga: true });
    gravarCopia(raiz, 'db-20261204-030000.dump.enc', cifrada, '2026-12-04T06:00:00.000Z', { marcaAntiga: true });
    const r = ler(raiz, T0);
    // Antes: ok=true, problema=null e a cópia "conferida" (o índice lido bastava).
    expect(r).toMatchObject({ ok: false, problema: 'nao_verificada', copia: null });
    expect(r.erro).toMatch(/não foi conferida pela leitura integral do pg_restore \(conferida só pelo índice/);
    // Controle: a MESMA cópia com a marca da leitura integral é a confirmada.
    gravarCopia(raiz, 'db-20261204-030000.dump.enc', cifrada, '2026-12-04T06:00:00.000Z');
    expect(ler(raiz, T0)).toMatchObject({ ok: true, problema: null, copia: { arquivo: 'db-20261204-030000.dump.enc', integridade: 'conferida' } });
  });

  it('pendência do R5: sem o registro ao lado, a soma do MARCADOR com a marca antiga também não confirma a cópia', () => {
    writeFileSync(join(raiz, 'db-20261204-030000.dump.enc'), cifrada);
    const marcador = { ok: true, em: '2026-12-04T06:00:00.000Z', arquivo: 'db-20261204-030000.dump.enc', bytes: cifrada.length, sha256: sha(cifrada), verificada: true, aviso: null };
    writeFileSync(join(raiz, 'ultimo-backup.json'), JSON.stringify(marcador));
    expect(ler(raiz, T0)).toMatchObject({ ok: false, problema: 'nao_verificada', copia: null }); // antes: ok=true
    writeFileSync(join(raiz, 'ultimo-backup.json'), JSON.stringify({ ...marcador, leitura: 'integral' }));
    expect(ler(raiz, T0)).toMatchObject({ ok: true, problema: null, copia: { arquivo: 'db-20261204-030000.dump.enc', integridade: 'conferida' } });
  });

  it('EDGE-R1-122: o resultado que não entrou no marcador (pendente) é o da ÚLTIMA tentativa, separado da última cópia confirmada', () => {
    gravarCopia(raiz, 'db-20261203-030000.dump.enc', cifrada, '2026-12-03T06:00:00.000Z');
    // A 2ª tentativa falhou e o marcador estava ocupado: o resultado ficou no pendente.
    writeFileSync(
      join(raiz, 'ultimo-backup.pendente.json'),
      JSON.stringify({ ok: false, em: '2026-12-04T06:00:00.000Z', duracao_s: 1, arquivo: null, bytes: 0, erro: 'pg_dump falhou (rc=7).' }),
    );
    const r = ler(raiz, T0);
    expect(r).toMatchObject({
      ok: false, problema: 'falhou', erro: 'pg_dump falhou (rc=7).', em: '2026-12-04T06:00:00.000Z', horas: 24,
      copia: { arquivo: 'db-20261203-030000.dump.enc', em: '2026-12-03T06:00:00.000Z' },
    });
    // Um pendente MAIS VELHO que o marcador (volta de versão) não vence o marcador.
    writeFileSync(
      join(raiz, 'ultimo-backup.pendente.json'),
      JSON.stringify({ ok: false, em: '2026-12-02T06:00:00.000Z', arquivo: null, bytes: 0, erro: 'antigo' }),
    );
    expect(ler(raiz, T0)).toMatchObject({ ok: true, problema: null, em: '2026-12-03T06:00:00.000Z' });
    // Pendente ilegível: o resultado da última tentativa é desconhecido — nunca o sucesso anterior.
    writeFileSync(join(raiz, 'ultimo-backup.pendente.json'), '{ "ok": tr');
    expect(ler(raiz, T0)).toMatchObject({ ok: false, problema: 'ilegivel', copia: { arquivo: 'db-20261203-030000.dump.enc' } });
  });
});

describe('a saúde que a loja vê (licenca/saude-do-servidor) — EDGE-R1-85, 86 e 122', () => {
  const agora = Date.parse('2026-12-04T12:00:00.000Z');
  it('os motivos novos chegam à tela (antes viravam "falhou"); a integridade, a conferência e a tentativa vêm à parte da cópia', () => {
    const copia = { em: '2026-12-03T06:00:00.000Z', arquivo: 'db-20261203-030000.dump.enc', mb: 3, integridade: 'conferida', verificadaEm: '2026-12-04T09:00:00.000Z' };
    expect(backupDoLojista({ ok: false, em: '2026-12-04T06:00:00.000Z', problema: 'corrompida', erro: 'a cópia não confere com a soma', copia }, agora)).toEqual({
      ok: false, em: '2026-12-03T06:00:00.000Z', horas: 30, mb: 3, problema: 'corrompida', tentativaEm: '2026-12-04T06:00:00.000Z',
      integridade: 'conferida', verificadaEm: '2026-12-04T09:00:00.000Z',
    });
    expect(backupDoLojista({ ok: false, em: '2026-12-04T06:00:00.000Z', problema: 'nao_verificada', erro: 'sem o pg_restore', copia: null }, agora)).toMatchObject({
      ok: false, problema: 'nao_verificada', em: null,
    });
    // A cópia sem a soma (feita antes dela): sem data de conferência. O daemon antigo (sem o campo): nada inventado.
    const semSoma = { ok: true, em: '2026-12-04T06:00:00.000Z', problema: null, copia: { em: '2026-12-04T06:00:00.000Z', mb: 2, integridade: 'sem_soma', verificadaEm: null } };
    expect(backupDoLojista(semSoma, agora)).toMatchObject({ ok: true, integridade: 'sem_soma', verificadaEm: null });
    const antigo = backupDoLojista({ ok: true, em: '2026-12-04T06:00:00.000Z', horas: 0, mb: 2, erro: null }, agora);
    expect(antigo).not.toHaveProperty('integridade');
    expect(antigo).not.toHaveProperty('verificadaEm');
  });
});

// ── O backup.ps1 de verdade, no PowerShell 5.1, numa instalação simulada (Windows) ─────────────────────────────────────
const PS = 'powershell.exe';
const noWindows = process.platform === 'win32';
const temPs = noWindows && spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
const CSC = process.env.SystemRoot ? join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe') : '';
const temCsc = temPs && !!CSC && existsSync(CSC);

/** O pg_restore (e o pg_dump) de verdade desta máquina, da maior versão instalada — o auditor usou o 18.4. */
function binarioDoPostgres(nome: string): string | null {
  if (!noWindows) return null;
  const raizPg = 'C:\\Program Files\\PostgreSQL';
  try {
    const versoes = readdirSync(raizPg).filter((v) => /^\d+$/.test(v)).sort((a, b) => Number(b) - Number(a));
    for (const v of versoes) if (existsSync(join(raizPg, v, 'bin', `${nome}.exe`))) return join(raizPg, v, 'bin', `${nome}.exe`);
  } catch {
    /* sem PostgreSQL instalado */
  }
  return null;
}
const PG_RESTORE = binarioDoPostgres('pg_restore');
const PG_DUMP = binarioDoPostgres('pg_dump');
const PSQL = binarioDoPostgres('psql');
if (!temCsc || !PG_RESTORE) console.warn('backup-diario-r1.spec: sem PowerShell 5.1, csc ou pg_restore — a execução do backup.ps1 fica PULADA');
const comBackup = temCsc && PG_RESTORE ? it : it.skip;
const comBanco = temCsc && PG_RESTORE && PG_DUMP && process.env.TEST_PG_URL ? it : it.skip;
// EDGE-R1-85, reteste (R4): o dump COM DADOS (o índice no começo do arquivo, os blocos de dados depois) sai de um esquema criado
// pelo psql no banco de teste.
const comDados = temCsc && PG_RESTORE && PG_DUMP && PSQL && process.env.TEST_PG_URL ? it : it.skip;
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
const INSTALAR_TUDO = join(EDGE, 'instalar-tudo.ps1');

// Os dublês do pg_dump e do pg_restore EMBUTIDOS (pgsql\bin): o mesmo .exe, que age pelo próprio nome. O pg_dump copia o arquivo
// de REGEM_TESTE_DUMP para o --file e sai com REGEM_TESTE_DUMP_RC; o pg_restore repassa os argumentos ao de verdade.
const DUBLE_CS = [
  'using System;',
  'using System.Diagnostics;',
  'using System.IO;',
  'using System.Text;',
  'static class Duble {',
  '  static int Main(string[] args) {',
  '    string eu = Path.GetFileNameWithoutExtension(Process.GetCurrentProcess().MainModule.FileName).ToLowerInvariant();',
  '    if (eu == "pg_dump") {',
  '      string destino = null;',
  '      for (int i = 0; i < args.Length; i++) {',
  '        if (args[i] == "--file" && i + 1 < args.Length) destino = args[i + 1];',
  '        else if (args[i].StartsWith("--file=")) destino = args[i].Substring(7);',
  '      }',
  '      string origem = Environment.GetEnvironmentVariable("REGEM_TESTE_DUMP");',
  '      if (destino != null && !string.IsNullOrEmpty(origem)) File.Copy(origem, destino, true);',
  '      string rc = Environment.GetEnvironmentVariable("REGEM_TESTE_DUMP_RC");',
  '      return string.IsNullOrEmpty(rc) ? 0 : int.Parse(rc);',
  '    }',
  '    string real = Environment.GetEnvironmentVariable("REGEM_TESTE_PG_RESTORE");',
  '    if (string.IsNullOrEmpty(real)) return 99;',
  '    StringBuilder linha = new StringBuilder();',
  '    foreach (string a in args) { if (linha.Length > 0) linha.Append(\' \'); linha.Append(\'"\').Append(a.Replace("\\"", "\\\\\\"")).Append(\'"\'); }',
  '    ProcessStartInfo psi = new ProcessStartInfo(real, linha.ToString());',
  '    psi.UseShellExecute = false;',
  '    using (Process p = Process.Start(psi)) { p.WaitForExit(); return p.ExitCode; }',
  '  }',
  '}',
].join('\r\n');

describe('o backup.ps1 de verdade — EDGE-R1-85, 86 e 122 (PowerShell 5.1)', () => {
  let pasta = '';
  let duble = '';
  let ruim = '';
  beforeAll(() => {
    // Caminho longo (sem o "~" do nome curto do Windows): é o que a tarefa diária usa.
    pasta = realpathSync.native(mkdtempSync(join(tmpdir(), 'regem-bkr1-ps-')));
    if (!temCsc) return;
    writeFileSync(join(pasta, 'duble.cs'), DUBLE_CS);
    duble = join(pasta, 'duble.exe');
    execFileSync(CSC, ['-nologo', '-target:exe', `-out:${duble}`, join(pasta, 'duble.cs')], { stdio: 'pipe' });
    // Os 18 bytes do auditor: o começo de um arquivo custom (assinatura + versão 1.16 + formato) e nada mais.
    ruim = join(pasta, 'ruim.dump');
    writeFileSync(ruim, Buffer.concat([Buffer.from('PGDMP', 'ascii'), Buffer.from([1, 16, 0, 4, 8, 1, 0, 0, 0, 0, 0, 0, 0])]));
  });
  afterAll(() => rmSync(pasta, { recursive: true, force: true }));

  // `sistema`: a instalação com o PostgreSQL do SISTEMA — o pg_dump (e o pg_restore) num diretório que vai à frente do PATH.
  type Inst = { base: string; backend: string; backups: string; temp: string; sistema?: string };
  let n = 0;
  function instalacao(comPgRestore = true): Inst {
    const base = join(pasta, `loja-${++n}`, 'regem-edge');
    const backend = join(base, 'backend');
    const temp = join(pasta, `loja-${n}`, 'temp');
    mkdirSync(join(base, 'pgsql', 'bin'), { recursive: true });
    mkdirSync(backend, { recursive: true });
    mkdirSync(temp, { recursive: true });
    writeFileSync(join(backend, '.env.local'), 'EDGE_DATABASE_URL=postgresql://teste@127.0.0.1:9/nada\r\n');
    copyFileSync(duble, join(base, 'pgsql', 'bin', 'pg_dump.exe'));
    if (comPgRestore) copyFileSync(duble, join(base, 'pgsql', 'bin', 'pg_restore.exe'));
    return { base, backend, backups: join(base, 'backups'), temp };
  }
  /** A instalação com o PostgreSQL do SISTEMA (EDGE-R5-15, reteste do R6): sem o pgsql\bin embutido; o pg_dump (e o pg_restore,
   * se pedido) num diretório que o `ambiente` põe à frente do PATH — o Escolher-PgDump acha pelo Get-Command. */
  function instalacaoDoSistema(comPgRestore: boolean): Inst {
    const inst = instalacao(false);
    rmSync(join(inst.base, 'pgsql'), { recursive: true, force: true });
    const sistema = join(inst.base, '..', 'postgres-do-sistema', 'bin');
    mkdirSync(sistema, { recursive: true });
    copyFileSync(duble, join(sistema, 'pg_dump.exe'));
    if (comPgRestore) copyFileSync(duble, join(sistema, 'pg_restore.exe'));
    return { ...inst, sistema };
  }
  function ambiente(inst: Inst, dump: string, rc = 0) {
    const env: NodeJS.ProcessEnv = { ...process.env, TEMP: inst.temp, TMP: inst.temp, REGEM_TESTE_DUMP: dump, REGEM_TESTE_DUMP_RC: String(rc), REGEM_TESTE_PG_RESTORE: PG_RESTORE ?? '' };
    if (inst.sistema) {
      // No Windows a chave é "Path": acrescentar "PATH" ao lado deixaria duas, e qual vale fica a cargo do sistema.
      const chave = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
      env[chave] = `${inst.sistema};${env[chave] ?? ''}`;
    }
    return env;
  }
  /** `extra` com `-MinimoLivreMb` troca a reserva do teste (0) — o PowerShell recusa o mesmo parâmetro duas vezes. */
  function rodarBackup(inst: Inst, dump: string, rc = 0, extra: string[] = []) {
    const minimo = extra.includes('-MinimoLivreMb') ? [] : ['-MinimoLivreMb', '0'];
    return spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', BACKUP, '-Raiz', inst.backend, ...minimo, ...extra], {
      encoding: 'utf8',
      env: ambiente(inst, dump, rc),
    });
  }
  /** Decifra a cópia com a DPAPI desta máquina: devolve os bytes ou null (decifrar falhou). */
  function decifrar(arquivo: string): Buffer | null {
    const saida = join(pasta, `decifrado-${++n}.bin`);
    const r = spawnSync(
      PS,
      [
        '-NoProfile', '-Command',
        `Add-Type -AssemblyName System.Security; $b = [IO.File]::ReadAllBytes('${arquivo}'); ` +
          `try { [IO.File]::WriteAllBytes('${saida}', [Security.Cryptography.ProtectedData]::Unprotect($b, $null, 'LocalMachine')); exit 0 } catch { exit 3 }`,
      ],
      { encoding: 'utf8' },
    );
    return r.status === 0 ? readFileSync(saida) : null;
  }
  const copiasDiarias = (inst: Inst) => (existsSync(inst.backups) ? readdirSync(inst.backups).filter((f) => /^db-.+\.dump\.enc$/.test(f)) : []);

  comBackup('EDGE-R1-85: o pg_dump grava 18 bytes e sai 0 — o pg_restore embutido recusa e o backup é FALHA (era cópia cifrada "ok")', () => {
    const inst = instalacao();
    const r = rodarBackup(inst, ruim);
    expect(r.status).not.toBe(0);
    expect(copiasDiarias(inst)).toEqual([]); // nada cifrado, nada na retenção
    expect(readdirSync(inst.temp).filter((f) => /^regem-bak-/.test(f))).toEqual([]); // o dump em texto puro não fica para trás
    const marcador = JSON.parse(readFileSync(join(inst.backups, 'ultimo-backup.json'), 'utf8'));
    expect(marcador).toMatchObject({ ok: false, erro: expect.stringMatching(/pg_restore \(rc=1\)/) });
    expect(ler(inst.backups, Date.now())).toMatchObject({ ok: false, problema: 'falhou', copia: null });
    expect(readFileSync(join(inst.backend, 'logs', 'backup.log'), 'utf8')).toMatch(/FALHOU: .*pg_restore/);
  });

  comBackup('EDGE-R1-85: sem o pg_restore embutido, a cópia fica mas é "nao_verificada" — nunca cópia confirmada', () => {
    const inst = instalacao(false);
    const r = rodarBackup(inst, ruim);
    expect(r.status).toBe(0);
    expect(copiasDiarias(inst)).toHaveLength(1);
    const st = ler(inst.backups, Date.now());
    expect(st).toMatchObject({ ok: false, problema: 'nao_verificada', copia: null });
    expect(st.erro).toMatch(/pg_restore/);
    expect(readFileSync(join(inst.backend, 'logs', 'backup.log'), 'utf8')).toMatch(/NAO VERIFICADA/);
  });

  comBanco('EDGE-R1-86: backup de um arquivo custom que o pg_restore lista; um bit trocado na cópia cifrada — a saúde deixa de confirmar', () => {
    // O arquivo custom de verdade: o banco "postgres" (vazio) desta máquina, só o esquema.
    const valido = join(pasta, 'valido.dump');
    const urlPostgres = String(process.env.TEST_PG_URL).replace(/\/[^/?]+(\?|$)/, '/postgres$1');
    execFileSync(PG_DUMP as string, ['--format=custom', '--schema-only', '--file', valido, urlPostgres], { stdio: 'pipe', timeout: 60_000 });
    expect(spawnSync(PG_RESTORE as string, ['--list', valido]).status).toBe(0);

    const inst = instalacao();
    const r = rodarBackup(inst, valido);
    if (r.status !== 0) throw new Error(`backup saiu ${r.status}: ${r.stdout}\n${r.stderr}`);
    const [nome] = copiasDiarias(inst);
    const copia = join(inst.backups, nome);
    expect(decifrar(copia)?.equals(readFileSync(valido))).toBe(true); // a 1ª decifragem recupera o legível
    const lado = JSON.parse(readFileSync(copia + LADO, 'utf8'));
    expect(lado).toMatchObject({ sha256: sha(readFileSync(copia)), bytes: readFileSync(copia).length, verificada: true, leitura: 'integral' });
    expect(ler(inst.backups, Date.now())).toMatchObject({ ok: true, problema: null, copia: { arquivo: nome, integridade: 'conferida' } });

    trocarUmBit(copia);
    expect(decifrar(copia)).toBeNull(); // decifrar agora falha
    const depois = ler(inst.backups, Date.now());
    expect(depois).toMatchObject({ ok: false, problema: 'corrompida', copia: null }); // antes: ok=true, problema=null
  });

  comBackup('EDGE-R1-122: o marcador ocupado na tentativa que falha (pg_dump rc=7) — a saúde diz a falha na hora, com a cópia confirmada à parte', async () => {
    const inst = instalacao();
    mkdirSync(inst.backups, { recursive: true });
    // O backup válido de antes (como o backup.ps1 deixa).
    gravarCopia(inst.backups, 'db-20261203-030000.dump.enc', Buffer.alloc(310, 7), '2026-12-03T06:00:00.000Z');
    const marcador = join(inst.backups, 'ultimo-backup.json');

    // O arquivo do resultado aberto para leitura SEM permitir substituição, por outro processo, durante a tentativa.
    const segura = spawn(PS, ['-NoProfile', '-Command', `$f = [IO.File]::Open('${marcador}', 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('PRESO'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()`], { stdio: ['pipe', 'pipe', 'pipe'] });
    await new Promise<void>((ok, falha) => {
      segura.stdout.on('data', (d) => String(d).includes('PRESO') && ok());
      segura.on('exit', (c) => falha(new Error(`quem segura o marcador saiu antes (${c})`)));
    });
    let r: ReturnType<typeof rodarBackup>;
    try {
      r = rodarBackup(inst, ruim, 7);
    } finally {
      segura.stdin.write('\n');
      await new Promise((ok) => segura.on('exit', ok));
    }
    expect(r.status).not.toBe(0);
    expect(readFileSync(join(inst.backend, 'logs', 'backup.log'), 'utf8')).toMatch(/FALHOU: pg_dump falhou \(rc=7\)/);

    // Arquivo liberado, sem nova tentativa: a saúde diz a FALHA desta tentativa (antes: o sucesso anterior, erro nulo).
    const depois = ler(inst.backups, Date.now());
    expect(depois).toMatchObject({ ok: false, problema: 'falhou', erro: 'pg_dump falhou (rc=7).', copia: { arquivo: 'db-20261203-030000.dump.enc', em: '2026-12-03T06:00:00.000Z' } });
    expect(Date.parse(depois.em)).toBeGreaterThan(Date.parse('2026-12-03T06:00:00.000Z'));

    // A 3ª tentativa idêntica com o arquivo livre troca o marcador e o pendente sai.
    const r3 = rodarBackup(inst, ruim, 7);
    expect(r3.status).not.toBe(0);
    expect(existsSync(join(inst.backups, 'ultimo-backup.pendente.json'))).toBe(false);
    expect(JSON.parse(readFileSync(marcador, 'utf8'))).toMatchObject({ ok: false, erro: 'pg_dump falhou (rc=7).' });
  });

  (temPs ? it : it.skip)('EDGE-R1-122: ocupado só por um instante — a troca é repetida e entra no marcador (sem pendente)', () => {
    const dir = join(pasta, `troca-${++n}`);
    mkdirSync(dir, { recursive: true });
    const marcador = join(dir, 'ultimo-backup.json');
    writeFileSync(marcador, JSON.stringify({ ok: true, em: '2026-12-03T06:00:00.000Z', arquivo: 'x', bytes: 1, erro: null }));
    const roteiro = join(dir, 'roteiro.ps1');
    writeFileSync(
      roteiro,
      [
        'param([string]$Script, [string]$Pasta)',
        "$ErrorActionPreference = 'Stop'",
        '$t = $null; $e = $null',
        '$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$t, [ref]$e)',
        "foreach ($nome in @('Reg', 'Gravar-Resultado')) {",
        '  $f = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $nome }, $true)',
        '  . ([ScriptBlock]::Create($f.Extent.Text))',
        '}',
        "$logFile = Join-Path $Pasta 'backup.log'",
        "$marcador = Join-Path $Pasta 'ultimo-backup.json'",
        '$inicio = Get-Date',
        // Ocupado (leitura sem permitir substituição) e liberado na 1ª espera entre as tentativas.
        "$script:preso = [IO.File]::Open($marcador, 'Open', 'Read', 'Read')",
        '$script:esperas = 0',
        'function Start-Sleep { param($Milliseconds) $script:esperas++; if ($script:preso) { $script:preso.Close(); $script:preso = $null } }',
        "Gravar-Resultado $false 'pg_dump falhou (rc=7).' $null 0",
        "Write-Output ('ESPERAS=' + $script:esperas)",
      ].join('\r\n'),
    );
    const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro, '-Script', BACKUP, '-Pasta', dir], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`PowerShell saiu com ${r.status}: ${r.stdout}\n${r.stderr}`);
    expect(r.stdout).toContain('ESPERAS=1');
    expect(JSON.parse(readFileSync(marcador, 'utf8'))).toMatchObject({ ok: false, erro: 'pg_dump falhou (rc=7).' }); // antes: o sucesso anterior
    expect(existsSync(join(dir, 'ultimo-backup.pendente.json'))).toBe(false);
    expect(existsSync(marcador + '.tmp')).toBe(false);
  });

  // ── EDGE-R2-22 (auditoria do Edge R2, PDF cdf7a7e3) ───────────────────────────────────────────────────────────────────
  // Sem o pg_restore ao lado do pg_dump, o backup saía 0 com o dump de hoje (truncado) "não verificado" e a retenção apagava a
  // última cópia CONFERIDA (de 16 dias, -Reter 14): a pasta ficava sem nenhuma cópia que restaura. E a cópia "não verificada" seguia
  // assim para sempre, mesmo depois que o pg_restore voltava.
  const DIA = 24 * 3600e3;
  /** O nome que o backup.ps1 dá à cópia de `dias` atrás (db-yyyyMMdd-HHmmss, hora local) e a data dela. */
  function deDiasAtras(dias: number) {
    const d = new Date(Date.now() - dias * DIA);
    const p = (x: number) => String(x).padStart(2, '0');
    const nome = `db-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.dump.enc`;
    return { nome, iso: d.toISOString() };
  }
  const ladoDe = (inst: Inst, nome: string) => JSON.parse(readFileSync(join(inst.backups, nome + LADO), 'utf8'));
  const linhasDoLog = (inst: Inst, re: RegExp) => readFileSync(join(inst.backend, 'logs', 'backup.log'), 'utf8').split(/\r?\n/).filter((l) => re.test(l));
  /** Roda o backup e envelhece a cópia nova (e o registro ao lado) para `dias` atrás — como se fosse de uma execução anterior. */
  function executarEEnvelhecer(inst: Inst, dump: string, dias: number, extra: string[] = []): string {
    const antes = new Set(copiasDiarias(inst));
    const r = rodarBackup(inst, dump, 0, extra);
    if (r.status !== 0) throw new Error(`backup saiu ${r.status}: ${r.stdout}\n${r.stderr}`);
    const [nova] = copiasDiarias(inst).filter((f) => !antes.has(f));
    const alvo = deDiasAtras(dias);
    renameSync(join(inst.backups, nova), join(inst.backups, alvo.nome));
    renameSync(join(inst.backups, nova + LADO), join(inst.backups, alvo.nome + LADO));
    const t = Math.floor(Date.parse(alvo.iso) / 1000);
    utimesSync(join(inst.backups, alvo.nome), t, t);
    return alvo.nome;
  }
  /** Um arquivo custom que o pg_restore lista: o banco "postgres" (vazio) desta máquina, só o esquema. */
  function dumpValido(): string {
    const valido = join(pasta, 'valido-r2.dump');
    if (!existsSync(valido)) {
      const urlPostgres = String(process.env.TEST_PG_URL).replace(/\/[^/?]+(\?|$)/, '/postgres$1');
      execFileSync(PG_DUMP as string, ['--format=custom', '--schema-only', '--file', valido, urlPostgres], { stdio: 'pipe', timeout: 60_000 });
    }
    expect(spawnSync(PG_RESTORE as string, ['--list', valido]).status).toBe(0);
    return valido;
  }

  comBackup('EDGE-R2-22: sem o pg_restore e com o dump de hoje truncado, a retenção NÃO apaga a última cópia conferida (16 dias, -Reter 14)', () => {
    const inst = instalacao(false);
    mkdirSync(inst.backups, { recursive: true });
    const conferida16 = deDiasAtras(16);
    const conferida17 = deDiasAtras(17);
    const naoVerificada20 = deDiasAtras(20);
    gravarCopia(inst.backups, conferida16.nome, Buffer.alloc(310, 7), conferida16.iso, { marcador: false });
    gravarCopia(inst.backups, conferida17.nome, Buffer.alloc(310, 8), conferida17.iso, { marcador: false });
    gravarCopia(inst.backups, naoVerificada20.nome, Buffer.alloc(310, 9), naoVerificada20.iso, { marcador: false, verificada: false });

    const r = rodarBackup(inst, ruim, 0, ['-Reter', '14']);
    if (r.status !== 0) throw new Error(`backup saiu ${r.status}: ${r.stdout}\n${r.stderr}`);
    const antigas = [conferida16.nome, conferida17.nome, naoVerificada20.nome];
    const hoje = copiasDiarias(inst).filter((f) => !antigas.includes(f));
    expect(hoje).toHaveLength(1);
    // A de hoje continua "não verificada", com o aviso de antes.
    expect(ladoDe(inst, hoje[0])).toMatchObject({ verificada: false, motivo: expect.stringMatching(/pg_restore/) });
    expect(linhasDoLog(inst, /NAO VERIFICADA/).length).toBeGreaterThan(0);
    // A última conferida FICA, com a soma ao lado (antes: apagada). A conferida mais velha e a não verificada passadas da
    // retenção saem, como sempre.
    expect(copiasDiarias(inst).sort()).toEqual([conferida16.nome, hoje[0]].sort());
    expect(existsSync(join(inst.backups, conferida16.nome + LADO))).toBe(true);
    expect(existsSync(join(inst.backups, conferida17.nome + LADO))).toBe(false);
    expect(linhasDoLog(inst, new RegExp(`${conferida16.nome.replace(/\./g, '\\.')}.*FICA`))).toHaveLength(1);
    // A saúde: a execução de hoje é "nao_verificada" e a última cópia confirmada é a de 16 dias (antes: nenhuma).
    expect(ler(inst.backups, Date.now())).toMatchObject({
      ok: false, problema: 'nao_verificada', copia: { arquivo: conferida16.nome, integridade: 'conferida' },
    });
  });

  comBanco('EDGE-R2-22: com o pg_restore de volta, a execução seguinte confere as cópias "não verificadas"; a conferida de 16 dias só sai com a substituta conferida', () => {
    const valido = dumpValido();
    const inst = instalacao(false);
    mkdirSync(inst.backups, { recursive: true });
    const conferida16 = deDiasAtras(16);
    gravarCopia(inst.backups, conferida16.nome, Buffer.alloc(310, 7), conferida16.iso, { marcador: false });

    // Duas execuções sem o pg_restore: uma cópia legível e uma truncada, as duas "não verificadas".
    const boa = executarEEnvelhecer(inst, valido, 2);
    const truncada = executarEEnvelhecer(inst, ruim, 1);
    expect(ladoDe(inst, boa)).toMatchObject({ verificada: false });
    expect(ladoDe(inst, truncada)).toMatchObject({ verificada: false });
    expect(copiasDiarias(inst)).toContain(conferida16.nome); // sem substituta conferida, a de 16 dias fica

    // O pg_restore volta ao pgsql\bin (a atualização trouxe a pasta inteira).
    copyFileSync(duble, join(inst.base, 'pgsql', 'bin', 'pg_restore.exe'));
    const r = rodarBackup(inst, valido);
    if (r.status !== 0) throw new Error(`backup saiu ${r.status}: ${r.stdout}\n${r.stderr}`);
    // A legível passa a conferida (a soma e o tamanho de antes); a truncada é recusada, com o motivo, e não volta a ser conferida.
    expect(ladoDe(inst, boa)).toMatchObject({ verificada: true, leitura: 'integral', motivo: null, sha256: sha(readFileSync(join(inst.backups, boa))) });
    expect(ladoDe(inst, truncada)).toMatchObject({ verificada: false, recusada: true, motivo: expect.stringMatching(/pg_restore/) });
    // A de hoje foi conferida: a de 16 dias (agora substituída) sai pela retenção, como sempre.
    expect(copiasDiarias(inst)).not.toContain(conferida16.nome);
    // O dump decifrado para a conferência (texto puro) não fica no TEMP.
    expect(readdirSync(inst.temp).filter((f) => /^regem-bak-/.test(f))).toEqual([]);

    // A leitura passa a confirmar a cópia conferida depois: sem a de hoje, a última confirmada é a legível (antes: nenhuma).
    const [hoje] = copiasDiarias(inst).filter((f) => f !== boa && f !== truncada);
    rmSync(join(inst.backups, hoje));
    rmSync(join(inst.backups, hoje + LADO));
    expect(ler(inst.backups, Date.now())).toMatchObject({ copia: { arquivo: boa, integridade: 'conferida' } });

    // A execução seguinte não confere de novo a já conferida nem a recusada.
    const r2 = rodarBackup(inst, valido);
    if (r2.status !== 0) throw new Error(`backup saiu ${r2.status}: ${r2.stdout}\n${r2.stderr}`);
    expect(linhasDoLog(inst, new RegExp(`${truncada.replace(/\./g, '\\.')}.*RECUSADA`))).toHaveLength(1);
    expect(linhasDoLog(inst, new RegExp(`${boa.replace(/\./g, '\\.')}.*conferida agora`))).toHaveLength(1);
  });

  // ── EDGE-R2-22, reteste (auditoria do Edge R3, PDF 6062b7b7) ─────────────────────────────────────────────────────────────
  // A única cópia boa (16 dias, -Reter 14) e a de hoje sem o pg_restore (não verificada). Com o registro ao lado da boa LEGÍVEL, ela
  // fica (o caso acima). Com o MESMO registro aberto por outro programa SEM compartilhamento, a busca pulava a cópia ("não
  // confirmada") e a retenção a APAGAVA — só a nova, não verificada, ficava na pasta.
  /** Abre o arquivo num PowerShell à parte (outro programa) e o segura até o `soltar()`. `compartilhar` = o FileShare dele. */
  async function segurar(arquivo: string, compartilhar: 'None' | 'Read'): Promise<() => Promise<void>> {
    const p = spawn(
      PS,
      ['-NoProfile', '-Command', `$f = [IO.File]::Open('${arquivo}', 'Open', 'Read', '${compartilhar}'); [Console]::Out.WriteLine('PRESO'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()`],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const saiu = new Promise<void>((ok) => p.on('exit', () => ok()));
    await new Promise<void>((ok, falha) => {
      p.stdout.on('data', (d) => String(d).includes('PRESO') && ok());
      p.on('exit', (c) => falha(new Error(`quem segura ${arquivo} saiu antes (${c})`)));
    });
    return async () => {
      p.stdin.write('\n');
      await saiu;
    };
  }
  const nomeNaRegex = (nome: string) => nome.replace(/\./g, '\\.');

  comBackup('EDGE-R2-22 (R3): o registro ao lado da ÚNICA cópia conferida preso por outro programa (FileShare.None) — a poda é SUSPENSA e a cópia fica (era apagada)', async () => {
    const inst = instalacao(false);
    mkdirSync(inst.backups, { recursive: true });
    const conferida16 = deDiasAtras(16);
    const boa = Buffer.alloc(310, 7);
    gravarCopia(inst.backups, conferida16.nome, boa, conferida16.iso, { marcador: false });
    // A soma do arquivo antigo confere com a do registro (como o auditor conferiu).
    expect(ladoDe(inst, conferida16.nome)).toMatchObject({ sha256: sha(readFileSync(join(inst.backups, conferida16.nome))), verificada: true });

    const soltar = await segurar(join(inst.backups, conferida16.nome + LADO), 'None');
    let r: ReturnType<typeof rodarBackup>;
    try {
      r = rodarBackup(inst, ruim, 0, ['-Reter', '14']);
    } finally {
      await soltar();
    }
    if (r.status !== 0) throw new Error(`backup saiu ${r.status}: ${r.stdout}\n${r.stderr}`);
    const [hoje] = copiasDiarias(inst).filter((f) => f !== conferida16.nome);
    expect(ladoDe(inst, hoje)).toMatchObject({ verificada: false });
    // A boa FICA, com o registro intacto (antes: apagada — só a nova, não verificada, na pasta).
    expect(copiasDiarias(inst).sort()).toEqual([conferida16.nome, hoje].sort());
    expect(ladoDe(inst, conferida16.nome)).toMatchObject({ sha256: sha(boa), bytes: boa.length, verificada: true });
    // O aviso da suspensão no log, com o registro que não deu para ler.
    const avisos = linhasDoLog(inst, /retencao SUSPENSA/);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(new RegExp(`nao deu para ler o registro de integridade de ${nomeNaRegex(conferida16.nome)}`));
    // Solto o registro, a saúde confirma a de 16 dias como a última cópia (antes: nenhuma).
    expect(ler(inst.backups, Date.now())).toMatchObject({ ok: false, problema: 'nao_verificada', copia: { arquivo: conferida16.nome, integridade: 'conferida' } });

    // A execução seguinte, com o registro livre: a leitura é conclusiva — a boa é a protegida (o caso da #1695), sem nova suspensão.
    const r2 = rodarBackup(inst, ruim, 0, ['-Reter', '14']);
    if (r2.status !== 0) throw new Error(`backup saiu ${r2.status}: ${r2.stdout}\n${r2.stderr}`);
    expect(copiasDiarias(inst)).toContain(conferida16.nome);
    expect(linhasDoLog(inst, /retencao SUSPENSA/)).toHaveLength(1);
    expect(linhasDoLog(inst, new RegExp(`${nomeNaRegex(conferida16.nome)}.*FICA`))).toHaveLength(1);
  });

  comBackup('EDGE-R2-22 (R3): a ÚNICA cópia conferida presa por outro programa (a soma não dá para ler) — a poda é suspensa e o registro dela fica', async () => {
    const inst = instalacao(false);
    mkdirSync(inst.backups, { recursive: true });
    const conferida16 = deDiasAtras(16);
    const boa = Buffer.alloc(310, 7);
    gravarCopia(inst.backups, conferida16.nome, boa, conferida16.iso, { marcador: false });

    const soltar = await segurar(join(inst.backups, conferida16.nome), 'None');
    let r: ReturnType<typeof rodarBackup>;
    try {
      r = rodarBackup(inst, ruim, 0, ['-Reter', '14']);
    } finally {
      await soltar();
    }
    if (r.status !== 0) throw new Error(`backup saiu ${r.status}: ${r.stdout}\n${r.stderr}`);
    // A cópia e o registro dela ficam (antes: a cópia presa ficava, mas o registro saía — e ela virava "de antes da soma").
    expect(copiasDiarias(inst)).toContain(conferida16.nome);
    expect(ladoDe(inst, conferida16.nome)).toMatchObject({ sha256: sha(boa), verificada: true });
    const avisos = linhasDoLog(inst, /retencao SUSPENSA/);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(new RegExp(`nao deu para ler a copia ${nomeNaRegex(conferida16.nome)} para conferir a soma`));
    expect(ler(inst.backups, Date.now())).toMatchObject({ copia: { arquivo: conferida16.nome, integridade: 'conferida' } });
  });

  // ── EDGE-R3-10 (auditoria do Edge R3, PDF 6062b7b7) ─────────────────────────────────────────────────────────────────────
  // Sem cópia conferida, o arquivo de um backup VENCIDO aberto para leitura por outro programa durante a retenção: o Windows o
  // preservava (o Remove-Item falhava calado) e a linha seguinte tirava o registro de integridade dele. A saúde passava a mostrá-lo
  // como a última cópia ("de antes da soma", 384 h) — e o pg_restore recusa os 18 bytes dele.
  comBackup('EDGE-R3-10: a cópia VENCIDA aberta por outro programa não sai — o registro dela FICA e a saúde não a mostra como a última (era "sem_soma", 384 h)', async () => {
    const inst = instalacao(false);
    // A cópia vencida: um backup de verdade sem o pg_restore (o dump truncado de 18 bytes, cifrado), envelhecido para 16 dias.
    const vencida = executarEEnvelhecer(inst, ruim, 16);
    expect(ladoDe(inst, vencida)).toMatchObject({ verificada: false });
    // O pg_restore de verdade recusa o conteúdo dela (código 1).
    const claro = decifrar(join(inst.backups, vencida));
    expect(claro?.length).toBe(18);
    const arqClaro = join(pasta, `vencida-${++n}.dump`);
    writeFileSync(arqClaro, claro as Buffer);
    expect(spawnSync(PG_RESTORE as string, ['--list', arqClaro]).status).toBe(1);

    const soltar = await segurar(join(inst.backups, vencida), 'Read');
    let r: ReturnType<typeof rodarBackup>;
    try {
      r = rodarBackup(inst, ruim, 0, ['-Reter', '14']);
    } finally {
      await soltar();
    }
    if (r.status !== 0) throw new Error(`backup saiu ${r.status}: ${r.stdout}\n${r.stderr}`);
    const [hoje] = copiasDiarias(inst).filter((f) => f !== vencida);
    // O Windows preservou a cópia em uso; o registro dela FICA, ainda "não verificada" (antes: apagado).
    expect(copiasDiarias(inst).sort()).toEqual([vencida, hoje].sort());
    expect(ladoDe(inst, vencida)).toMatchObject({ verificada: false });
    expect(linhasDoLog(inst, new RegExp(`${nomeNaRegex(vencida)} passou da retencao de 14d mas nao saiu da pasta`))).toHaveLength(1);
    // A saúde: nenhuma cópia confirmada (antes: a vencida, "sem_soma", 384 h).
    expect(ler(inst.backups, Date.now())).toMatchObject({ ok: false, problema: 'nao_verificada', copia: null, horas: null });

    // A execução seguinte, com a cópia livre, repete a limpeza: ela e o registro saem (o controle do auditor: o campo vazio).
    const r2 = rodarBackup(inst, ruim, 0, ['-Reter', '14']);
    if (r2.status !== 0) throw new Error(`backup saiu ${r2.status}: ${r2.stdout}\n${r2.stderr}`);
    expect(copiasDiarias(inst)).not.toContain(vencida);
    expect(existsSync(join(inst.backups, vencida + LADO))).toBe(false);
    expect(ler(inst.backups, Date.now())).toMatchObject({ copia: null });
  });

  (temPs ? it : it.skip)('EDGE-R3-10: Apagar-Copia — a cópia presa fica com o registro (volta o motivo); a livre e a que nem foi criada levam o registro', async () => {
    const dir = join(pasta, `apagar-${++n}`);
    mkdirSync(dir, { recursive: true });
    const presa = join(dir, 'db-20261120-030000.dump.enc');
    const livre = join(dir, 'db-20261121-030000.dump.enc');
    const naoCriada = join(dir, 'db-20261122-030000.dump.enc'); // a gravação que falhou antes de criar a cópia: só o registro
    for (const c of [presa, livre]) writeFileSync(c, Buffer.alloc(10, 1));
    for (const c of [presa, livre, naoCriada]) writeFileSync(c + LADO, JSON.stringify({ sha256: 'a'.repeat(64), bytes: 10, verificada: true }));
    const roteiro = join(dir, 'roteiro.ps1');
    writeFileSync(
      roteiro,
      [
        'param([string]$Script, [string]$Presa, [string]$Livre, [string]$NaoCriada)',
        "$ErrorActionPreference = 'Stop'",
        '$t = $null; $e = $null',
        '$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$t, [ref]$e)',
        "$f = $ast.Find({ param($x) $x -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $x.Name -eq 'Apagar-Copia' }, $true)",
        '. ([ScriptBlock]::Create($f.Extent.Text))',
        "Write-Output ('PRESA=[' + (Apagar-Copia $Presa) + ']')",
        "Write-Output ('LIVRE=[' + (Apagar-Copia $Livre) + ']')",
        "Write-Output ('NAOCRIADA=[' + (Apagar-Copia $NaoCriada) + ']')",
      ].join('\r\n'),
    );
    const soltar = await segurar(presa, 'Read');
    let r: ReturnType<typeof spawnSync>;
    try {
      r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro, '-Script', BACKUP, '-Presa', presa, '-Livre', livre, '-NaoCriada', naoCriada], { encoding: 'utf8' });
    } finally {
      await soltar();
    }
    if (r.status !== 0) throw new Error(`PowerShell saiu com ${r.status}: ${r.stdout}\n${r.stderr}`);
    const saida = String(r.stdout);
    expect(saida).toMatch(/PRESA=\[[^\]\r\n]+\]/); // o motivo de ter ficado
    expect(saida).toContain('LIVRE=[]');
    expect(saida).toContain('NAOCRIADA=[]');
    // A presa e o registro dela ficam; a livre sai com o registro; o registro da que nem foi criada sai.
    expect(existsSync(presa)).toBe(true);
    expect(existsSync(presa + LADO)).toBe(true);
    expect(existsSync(livre)).toBe(false);
    expect(existsSync(livre + LADO)).toBe(false);
    expect(existsSync(naoCriada + LADO)).toBe(false);
  });

  // ── EDGE-R1-85, reteste (auditoria do Edge R4, PDF 5de9a416) ───────────────────────────────────────────────────────────
  // O "--list" lê só o ÍNDICE, que fica no começo do arquivo custom: o dump cortado na metade (o auditor: 62.355 de 124.711 bytes,
  // o pg_dump saindo 0) passava, virava cópia "verificada" e a retenção apagava a última cópia boa (16 dias, -Reter 14). A leitura
  // integral (`pg_restore --exit-on-error --file NUL`) devolve 0 no íntegro e 1 no cortado. A mesma régua vale para a cópia de
  // antes da atualização (atualizar.ps1) e para a cópia final antes da reinstalação (instalar-tudo.ps1).
  let dumpsR4: { inteiro: string; metade: string } | null = null;
  /** Um arquivo custom COM DADOS e a primeira metade dele (o índice inteiro, os dados cortados). */
  function dumpsComDados() {
    if (dumpsR4) return dumpsR4;
    const url = String(process.env.TEST_PG_URL);
    const esquema = `teste_bkr4_${process.pid}`;
    const psql = (sql: string) => execFileSync(PSQL as string, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', url, '-c', sql], { stdio: 'pipe', timeout: 60_000 });
    const inteiro = join(pasta, 'com-dados.dump');
    psql(
      `${apagarEsquemaDeTeste(esquema)}; create schema ${esquema}; ` +
        `create table ${esquema}.linhas as select g as id, md5(g::text) || md5((g * 7)::text) as texto from generate_series(1, 4000) g`,
    );
    try {
      execFileSync(PG_DUMP as string, ['--format=custom', `--schema=${esquema}`, '--file', inteiro, url], { stdio: 'pipe', timeout: 60_000 });
    } finally {
      psql(apagarEsquemaDeTeste(esquema));
    }
    const b = readFileSync(inteiro);
    const metade = join(pasta, 'com-dados-metade.dump');
    writeFileSync(metade, b.subarray(0, Math.floor(b.length / 2)));
    // A premissa do achado, com o pg_restore de verdade: o índice da metade se lê; a leitura integral só passa no inteiro.
    const leituraIntegral = (f: string) => spawnSync(PG_RESTORE as string, ['--exit-on-error', '--file', 'NUL', f]).status;
    expect(spawnSync(PG_RESTORE as string, ['--list', metade]).status).toBe(0);
    expect(leituraIntegral(inteiro)).toBe(0);
    expect(leituraIntegral(metade)).toBe(1);
    dumpsR4 = { inteiro, metade };
    return dumpsR4;
  }
  /**
   * Carrega UMA função de um script (pela árvore do analisador do PowerShell) e roda as linhas; devolve o RESULTADO=<json>. Os
   * caminhos chegam como parâmetros ($A, $B, $C): a pasta de teste tem acento ("Usuário") e o PowerShell 5.1 lê o roteiro sem BOM
   * no código de página do Windows.
   */
  function rodarFuncao(script: string, nome: string, linhas: string[], args: string[], env: NodeJS.ProcessEnv = process.env): any {
    const roteiro = join(pasta, `funcao-${++n}.ps1`);
    writeFileSync(
      roteiro,
      [
        'param([string]$Script, [string]$Nome, [string]$A, [string]$B, [string]$C)',
        "$ErrorActionPreference = 'Stop'",
        '$t = $null; $e = $null',
        '$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$t, [ref]$e)',
        '$f = $ast.Find({ param($x) $x -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $x.Name -eq $Nome }, $true)',
        "if (-not $f) { throw ('FALTA a funcao ' + $Nome) }",
        '. ([ScriptBlock]::Create($f.Extent.Text))',
        ...linhas,
      ].join('\r\n'),
    );
    const [a = '', b = '', c = ''] = args;
    const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro, '-Script', script, '-Nome', nome, '-A', a, '-B', b, '-C', c], {
      encoding: 'utf8',
      env,
    });
    const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
    if (!m) throw new Error(`o roteiro de ${nome} não respondeu (${r.status}):\n${r.stdout}\n${r.stderr}`);
    return JSON.parse(m[1]);
  }

  comDados('EDGE-R1-85, reteste (R4): o dump cortado na metade — o --list passa, a leitura integral recusa: o backup é FALHA e a cópia conferida de 16 dias FICA (-Reter 14)', () => {
    const { inteiro, metade } = dumpsComDados();
    const inst = instalacao();
    mkdirSync(inst.backups, { recursive: true });
    const conferida16 = deDiasAtras(16);
    gravarCopia(inst.backups, conferida16.nome, Buffer.alloc(310, 7), conferida16.iso, { marcador: false });

    const r = rodarBackup(inst, metade, 0, ['-Reter', '14']);
    // Antes: saía 0, a cópia cortada ficava "verificada" e a de 16 dias saía pela retenção.
    expect(r.status).not.toBe(0);
    expect(copiasDiarias(inst)).toEqual([conferida16.nome]);
    expect(ladoDe(inst, conferida16.nome)).toMatchObject({ verificada: true });
    // O motivo no resultado e no log; o dump em texto puro não fica no TEMP.
    const marcador = JSON.parse(readFileSync(join(inst.backups, 'ultimo-backup.json'), 'utf8'));
    expect(marcador).toMatchObject({ ok: false, erro: expect.stringMatching(/leitura integral do pg_restore \(rc=1\)/) });
    expect(linhasDoLog(inst, /FALHOU: .*leitura integral do pg_restore \(rc=1\)/)).toHaveLength(1);
    expect(readdirSync(inst.temp).filter((f) => /^regem-bak-/.test(f))).toEqual([]);
    // A saúde: a tentativa de hoje falhou e a última cópia confirmada segue a de 16 dias.
    expect(ler(inst.backups, Date.now())).toMatchObject({ ok: false, problema: 'falhou', copia: { arquivo: conferida16.nome, integridade: 'conferida' } });

    // Controle: o MESMO dump inteiro passa, vira a cópia conferida de hoje (decifra no dump de origem) e só então a de 16 dias sai.
    const r2 = rodarBackup(inst, inteiro, 0, ['-Reter', '14']);
    if (r2.status !== 0) throw new Error(`backup saiu ${r2.status}: ${r2.stdout}\n${r2.stderr}`);
    const copias = copiasDiarias(inst);
    expect(copias).toHaveLength(1);
    expect(copias[0]).not.toBe(conferida16.nome);
    expect(ladoDe(inst, copias[0])).toMatchObject({ verificada: true, leitura: 'integral' });
    expect(decifrar(join(inst.backups, copias[0]))?.equals(readFileSync(inteiro))).toBe(true);
    expect(ler(inst.backups, Date.now())).toMatchObject({ ok: true, problema: null, copia: { arquivo: copias[0], integridade: 'conferida' } });
  });

  comDados('EDGE-R1-85, reteste (R4): a cópia cortada gravada sem o pg_restore — com ele de volta, a conferência posterior a RECUSA (era "verificada" pelo índice)', () => {
    const { inteiro, metade } = dumpsComDados();
    const inst = instalacao(false);
    const cortada = executarEEnvelhecer(inst, metade, 1);
    expect(ladoDe(inst, cortada)).toMatchObject({ verificada: false });

    copyFileSync(duble, join(inst.base, 'pgsql', 'bin', 'pg_restore.exe'));
    const r = rodarBackup(inst, inteiro);
    if (r.status !== 0) throw new Error(`backup saiu ${r.status}: ${r.stdout}\n${r.stderr}`);
    expect(ladoDe(inst, cortada)).toMatchObject({
      verificada: false,
      recusada: true,
      motivo: expect.stringMatching(/leitura integral do pg_restore \(rc=1\)/),
    });
    expect(linhasDoLog(inst, new RegExp(`${nomeNaRegex(cortada)}.*RECUSADA`))).toHaveLength(1);
    expect(readdirSync(inst.temp).filter((f) => /^regem-bak-/.test(f))).toEqual([]);
  });

  comDados('EDGE-R1-85, reteste (R4): a cópia de antes da atualização (atualizar.ps1) cortada na metade — recusada pela leitura integral e apagada (era cópia válida)', () => {
    const { inteiro, metade } = dumpsComDados();
    const bin = join(pasta, `atualizar-${++n}`);
    mkdirSync(bin, { recursive: true });
    copyFileSync(duble, join(bin, 'pg_dump.exe'));
    copyFileSync(duble, join(bin, 'pg_restore.exe'));
    const copiar = (dump: string) =>
      rodarFuncao(
        ATUALIZAR,
        'Backup-DoBanco',
        [
          "$motivo = Backup-DoBanco $A $B 'postgresql://x@127.0.0.1:1/x' $C 120000",
          "Write-Output ('RESULTADO=' + (@{ motivo = $motivo; arquivo = (Test-Path -LiteralPath $C) } | ConvertTo-Json -Compress))",
        ],
        [join(bin, 'pg_dump.exe'), join(bin, 'pg_restore.exe'), join(pasta, `antes-da-atualizacao-${++n}.dump`)],
        { ...process.env, REGEM_TESTE_DUMP: dump, REGEM_TESTE_DUMP_RC: '0', REGEM_TESTE_PG_RESTORE: PG_RESTORE ?? '' },
      );
    expect(copiar(metade)).toEqual({ motivo: 'a copia nao passou na leitura integral do pg_restore (rc=1)', arquivo: false });
    expect(copiar(inteiro)).toEqual({ motivo: '', arquivo: true });
  });

  comDados('EDGE-R1-85, reteste (R4): a cópia final antes da reinstalação (instalar-tudo.ps1) só é guardada depois da leitura integral', () => {
    const { inteiro, metade } = dumpsComDados();
    const r = rodarFuncao(
      INSTALAR_TUDO,
      'Ler-CopiaInteira',
      ["Write-Output ('RESULTADO=' + (@{ metade = (Ler-CopiaInteira $A $B); inteiro = (Ler-CopiaInteira $A $C) } | ConvertTo-Json -Compress))"],
      [PG_RESTORE as string, metade, inteiro],
    );
    expect(r).toEqual({ metade: 'a copia nao passou na leitura integral do pg_restore (rc=1)', inteiro: '' });
    // O bloco da cópia final confere ANTES de cifrar e gravar; recusada, não é guardada (o aviso diz o motivo).
    const s = readFileSync(INSTALAR_TUDO, 'utf8');
    const bloco = s.slice(s.indexOf('regem-reinstalar-'), s.indexOf('pre-reinstalacao-'));
    const leitura = bloco.search(/\$recusaD\s*=\s*Ler-CopiaInteira\s+\$pgRestoreD\s+\$tmpDump/);
    expect(leitura).toBeGreaterThan(0);
    expect(bloco.indexOf('ProtectedData]::Protect(')).toBeGreaterThan(leitura);
    expect(bloco).toMatch(/if\s*\(\$recusaD\)\s*\{\s*Diga\s*\("\s*\(aviso\) a copia final do banco NAO foi guardada: \{0\}/);
  });

  // ── EDGE-R5-15 (auditoria do Edge R5, PDF cb7ad9c3) ─────────────────────────────────────────────────────────────────────
  // Sem o pg_restore, duas cópias recentes (uma íntegra, uma cortada) ficam "não verificadas". Com ele de volta e a diária FALHANDO
  // (outro dump cortado; o pg_dump com erro), a conferência das anteriores só rodava no sucesso: elas ficavam não verificadas e a
  // saúde mostrava a falha e NENHUMA cópia, com a íntegra legível na pasta.
  for (const [caso, falha] of [
    ['outro dump cortado', 'metade'],
    ['o pg_dump com erro (rc=7)', 'rc7'],
  ] as const) {
    comDados(`EDGE-R5-15: com a diária falhando (${caso}), as cópias anteriores são lidas inteiras — a íntegra vira a confirmada, a cortada é recusada e o erro de hoje fica`, () => {
      const { inteiro, metade } = dumpsComDados();
      const inst = instalacao(false);
      const integra = executarEEnvelhecer(inst, inteiro, 2);
      const cortada = executarEEnvelhecer(inst, metade, 1);
      expect(ladoDe(inst, integra)).toMatchObject({ verificada: false });
      expect(ladoDe(inst, cortada)).toMatchObject({ verificada: false });

      copyFileSync(duble, join(inst.base, 'pgsql', 'bin', 'pg_restore.exe'));
      // -Reter 1: as duas passaram da retenção — no caminho da falha nenhuma cópia sai por idade.
      const r = falha === 'metade' ? rodarBackup(inst, metade, 0, ['-Reter', '1']) : rodarBackup(inst, inteiro, 7, ['-Reter', '1']);
      expect(r.status).not.toBe(0);
      const erroDeHoje = falha === 'metade' ? /^a copia nao passou na leitura integral do pg_restore \(rc=1\)\.$/ : /^pg_dump falhou \(rc=7\)\.$/;
      // O erro desta tentativa fica no resultado (a conferência das anteriores não o troca).
      expect(JSON.parse(readFileSync(join(inst.backups, 'ultimo-backup.json'), 'utf8'))).toMatchObject({ ok: false, erro: expect.stringMatching(erroDeHoje) });
      // Antes: as duas seguiam "não verificadas".
      expect(ladoDe(inst, integra)).toMatchObject({ verificada: true, leitura: 'integral', motivo: null, sha256: sha(readFileSync(join(inst.backups, integra))) });
      expect(ladoDe(inst, cortada)).toMatchObject({ verificada: false, recusada: true, motivo: expect.stringMatching(/leitura integral do pg_restore \(rc=1\)/) });
      expect(linhasDoLog(inst, new RegExp(`${nomeNaRegex(integra)}, gravada sem o pg_restore, foi conferida agora pela leitura integral`))).toHaveLength(1);
      expect(linhasDoLog(inst, new RegExp(`${nomeNaRegex(cortada)}.*RECUSADA`))).toHaveLength(1);
      // Nenhuma cópia saiu e o dump decifrado para a conferência (texto puro) não fica no TEMP.
      expect(copiasDiarias(inst).sort()).toEqual([integra, cortada].sort());
      expect(readdirSync(inst.temp).filter((f) => /^regem-bak-/.test(f))).toEqual([]);
      // A saúde: a falha de hoje, com a íntegra como a última cópia confirmada (antes: nenhuma cópia).
      const st = ler(inst.backups, Date.now());
      expect(st).toMatchObject({ ok: false, problema: 'falhou', copia: { arquivo: integra, integridade: 'conferida' } });
      expect(st.erro).toMatch(erroDeHoje);
    });
  }

  // ── Pendência do R5 (PDF cb7ad9c3): a marca "verificada" de uma versão anterior que conferia só o ÍNDICE ───────────────────
  // O auditor: a versão do R4 marcou "verificadas" a íntegra de 16 dias e a cortada de 15 (o --list passa nas duas). Sem o pg_restore,
  // com -Reter 14, a retenção guardou a cortada (a "confirmada" mais nova), apagou a íntegra e a saúde mostrou a cortada "conferida".
  /** Regrava o registro ao lado como a versão que conferia só o índice: "verificada", sem a marca da leitura integral. */
  function marcarComoAntiga(inst: Inst, nome: string) {
    const l = ladoDe(inst, nome);
    writeFileSync(join(inst.backups, nome + LADO), JSON.stringify({ sha256: l.sha256, bytes: l.bytes, verificada: true, motivo: null, em: l.em }));
  }

  comDados('pendência do R5: a íntegra de 16 dias e a cortada de 15 "verificadas" só pelo índice — a poda é SUSPENSA e a saúde não confirma nenhuma; com o pg_restore de volta, a íntegra vira a confirmada e a cortada é recusada', () => {
    const { inteiro, metade } = dumpsComDados();
    const inst = instalacao(false);
    // -Reter 30 no preparo: com o padrão (14), a gravação da cortada já podaria a íntegra de 16 dias (ainda sem a marca).
    const integra16 = executarEEnvelhecer(inst, inteiro, 16, ['-Reter', '30']);
    const cortada15 = executarEEnvelhecer(inst, metade, 15, ['-Reter', '30']);
    marcarComoAntiga(inst, integra16);
    marcarComoAntiga(inst, cortada15);

    // Sem o pg_restore: a diária de hoje (os 18 bytes, não verificada), -Reter 14.
    const r = rodarBackup(inst, ruim, 0, ['-Reter', '14']);
    if (r.status !== 0) throw new Error(`backup saiu ${r.status}: ${r.stdout}\n${r.stderr}`);
    const [hoje] = copiasDiarias(inst).filter((f) => f !== integra16 && f !== cortada15);
    // Antes: a íntegra de 16 dias saía (a cortada era a "confirmada" mais nova e ficava).
    expect(copiasDiarias(inst).sort()).toEqual([integra16, cortada15, hoje].sort());
    const avisos = linhasDoLog(inst, /retencao SUSPENSA/);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(new RegExp(`a copia ${nomeNaRegex(cortada15)} foi conferida so pelo indice \\(pg_restore --list\\) por uma versao anterior`));
    // A saúde: nenhuma cópia confirmada (antes: a cortada de 15 dias, "conferida").
    expect(ler(inst.backups, Date.now())).toMatchObject({ ok: false, problema: 'nao_verificada', copia: null });

    // O pg_restore volta e a diária falha (o pg_dump com erro): as duas da marca antiga são lidas inteiras agora.
    copyFileSync(duble, join(inst.base, 'pgsql', 'bin', 'pg_restore.exe'));
    const r2 = rodarBackup(inst, inteiro, 7, ['-Reter', '14']);
    expect(r2.status).not.toBe(0);
    expect(ladoDe(inst, integra16)).toMatchObject({ verificada: true, leitura: 'integral', motivo: null });
    expect(ladoDe(inst, cortada15)).toMatchObject({ verificada: false, recusada: true, motivo: expect.stringMatching(/leitura integral do pg_restore \(rc=1\)/) });
    expect(linhasDoLog(inst, new RegExp(`${nomeNaRegex(integra16)}, conferida so pelo indice .* foi conferida agora pela leitura integral`))).toHaveLength(1);
    expect(copiasDiarias(inst)).toEqual(expect.arrayContaining([integra16, cortada15]));
    expect(ler(inst.backups, Date.now())).toMatchObject({ ok: false, problema: 'falhou', copia: { arquivo: integra16, integridade: 'conferida' } });
  });

  // ── Auditoria do Edge R6 (PDF 4019f579) ──────────────────────────────────────────────────────────────────────────────────────
  // EDGE-R5-15, reteste: com o PostgreSQL do SISTEMA (o pg_dump e o pg_restore no PATH, sem o embutido) e a falha ANTES da escolha das
  // ferramentas (o .env.local que não dá para ler), o tratamento da falha só procurava o pg_restore EMBUTIDO: as duas cópias pendentes
  // seguiam sem classificação e a saúde mostrava a falha e nenhuma cópia.
  comDados('EDGE-R5-15 (R6): com o PostgreSQL do sistema e o .env.local que não dá para ler, as cópias pendentes são lidas inteiras pela mesma busca do caminho principal — a íntegra vira a confirmada, a cortada é recusada e o erro de hoje fica', async () => {
    const { inteiro, metade } = dumpsComDados();
    const inst = instalacaoDoSistema(false);
    const integra = executarEEnvelhecer(inst, inteiro, 2);
    const cortada = executarEEnvelhecer(inst, metade, 1);
    expect(ladoDe(inst, integra)).toMatchObject({ verificada: false });
    expect(ladoDe(inst, cortada)).toMatchObject({ verificada: false });
    // O pg_restore volta AO LADO do pg_dump do sistema; o embutido não existe.
    copyFileSync(duble, join(inst.sistema as string, 'pg_restore.exe'));
    expect(existsSync(join(inst.base, 'pgsql'))).toBe(false);

    const soltar = await segurar(join(inst.backend, '.env.local'), 'None');
    let r: ReturnType<typeof rodarBackup>;
    try {
      r = rodarBackup(inst, inteiro);
    } finally {
      await soltar();
    }
    expect(r.status).not.toBe(0);
    const marcador = JSON.parse(readFileSync(join(inst.backups, 'ultimo-backup.json'), 'utf8'));
    expect(marcador).toMatchObject({ ok: false, arquivo: null });
    expect(marcador.erro).toMatch(/\.env\.local/); // o erro desta tentativa (a leitura do .env.local) fica
    // Antes: as duas seguiam "não verificadas" (sem classificação).
    expect(ladoDe(inst, integra)).toMatchObject({ verificada: true, leitura: 'integral', motivo: null, sha256: sha(readFileSync(join(inst.backups, integra))) });
    expect(ladoDe(inst, cortada)).toMatchObject({ verificada: false, recusada: true, motivo: expect.stringMatching(/leitura integral do pg_restore \(rc=1\)/) });
    expect(linhasDoLog(inst, new RegExp(`${nomeNaRegex(integra)}, gravada sem o pg_restore, foi conferida agora pela leitura integral`))).toHaveLength(1);
    expect(copiasDiarias(inst).sort()).toEqual([integra, cortada].sort());
    expect(readdirSync(inst.temp).filter((f) => /^regem-bak-/.test(f))).toEqual([]);
    // A saúde: a falha de hoje, com a íntegra como a última cópia confirmada (antes: nenhuma cópia).
    const st = ler(inst.backups, Date.now());
    expect(st).toMatchObject({ ok: false, problema: 'falhou', copia: { arquivo: integra, integridade: 'conferida' } });
    expect(st.erro).toMatch(/\.env\.local/);
  });

  // EDGE-R6-05: a reserva de espaço do TEMP só era medida no caminho principal — com a falha ANTES da medição (o .env.local), a
  // conferência decifrava as cópias pendentes no TEMP sem medir. A reserva impossível (99.999.999 MB) faz o papel do disco sem lugar.
  comDados('EDGE-R6-05: com o .env.local que não dá para ler, a conferência mede a reserva de espaço ANTES de decifrar — sem lugar nada é decifrado e fica para a próxima; com lugar, a mesma falha confere', async () => {
    const { inteiro, metade } = dumpsComDados();
    const inst = instalacao(false);
    const integra = executarEEnvelhecer(inst, inteiro, 2);
    const cortada = executarEEnvelhecer(inst, metade, 1);
    copyFileSync(duble, join(inst.base, 'pgsql', 'bin', 'pg_restore.exe'));
    const ladosAntes = [ladoDe(inst, integra), ladoDe(inst, cortada)];
    expect(ladosAntes).toEqual([expect.objectContaining({ verificada: false }), expect.objectContaining({ verificada: false })]);
    const semLugar = ['-MinimoLivreMb', '99999999'];
    const marcadorArq = join(inst.backups, 'ultimo-backup.json');
    const avisoSemLugar = /conferencia das copias nao verificadas fica para a proxima execucao: espaco livre insuficiente em .* para decifrar/;

    // Controle (o auditor, com o .env.local legível): a medição do caminho principal para o backup e a conferência fica para depois.
    const r0 = rodarBackup(inst, inteiro, 0, semLugar);
    expect(r0.status).not.toBe(0);
    expect(JSON.parse(readFileSync(marcadorArq, 'utf8'))).toMatchObject({ ok: false, erro: expect.stringMatching(/espaco livre insuficiente/) });
    expect([ladoDe(inst, integra), ladoDe(inst, cortada)]).toEqual(ladosAntes);

    // O cenário: o .env.local que não dá para ler — a falha vem ANTES da medição do caminho principal, com a mesma reserva.
    const soltar = await segurar(join(inst.backend, '.env.local'), 'None');
    let r: ReturnType<typeof rodarBackup>;
    try {
      r = rodarBackup(inst, inteiro, 0, semLugar);
    } finally {
      await soltar();
    }
    expect(r.status).not.toBe(0);
    expect(JSON.parse(readFileSync(marcadorArq, 'utf8')).erro).toMatch(/\.env\.local/);
    // Antes: as duas eram decifradas no TEMP e classificadas (a íntegra conferida, a cortada recusada) sem medir o espaço.
    expect([ladoDe(inst, integra), ladoDe(inst, cortada)]).toEqual(ladosAntes);
    expect(linhasDoLog(inst, /foi conferida agora|RECUSADA na conferencia/)).toEqual([]);
    expect(linhasDoLog(inst, avisoSemLugar)).toHaveLength(2); // o controle e o cenário
    expect(readdirSync(inst.temp).filter((f) => /^regem-bak-/.test(f))).toEqual([]);
    expect(copiasDiarias(inst).sort()).toEqual([integra, cortada].sort());

    // Com lugar (a reserva do teste, 0), a MESMA falha confere as duas: o adiamento era só pelo espaço.
    const soltar2 = await segurar(join(inst.backend, '.env.local'), 'None');
    try {
      rodarBackup(inst, inteiro);
    } finally {
      await soltar2();
    }
    expect(ladoDe(inst, integra)).toMatchObject({ verificada: true, leitura: 'integral', motivo: null });
    expect(ladoDe(inst, cortada)).toMatchObject({ verificada: false, recusada: true });
  });

  // ── Auditoria do Edge R7 (PDF f37aa0c3) ──────────────────────────────────────────────────────────────────────────────────────
  // EDGE-R7-01: o espaço livre era arredondado para MB inteiro ([int] arredonda para o mais próximo) e a conta comparava MB com MB —
  // com a reserva de 1024 MB e 1.074.370.970 bytes livres (1024,6 MB → 1025), a cópia de 930.054 bytes era decifrada faltando
  // 300.685 bytes da reserva. O dublê do Get-PSDrive (uma função global, que vence o cmdlet no backup.ps1 chamado de dentro do
  // invólucro) devolve o espaço livre exato em bytes (REGEM_TESTE_LIVRE; 'nulo' = a unidade sem medida); nada muda no script.
  const MB = 1024 * 1024;
  const INVOLUCRO_LIVRE = [
    '# Dublê do Get-PSDrive para o teste do EDGE-R7-01: o Free da unidade sai de REGEM_TESTE_LIVRE (bytes; nulo = sem medida).',
    'param([string]$Alvo, [string]$Raiz, [int]$MinimoLivreMb)',
    'function global:Get-PSDrive {',
    '  [CmdletBinding()] param([Parameter(Position = 0)][string[]]$Name)',
    '  $v = $env:REGEM_TESTE_LIVRE',
    "  $livre = if ($v -eq 'nulo') { $null } else { [int64]$v }",
    '  return [pscustomobject]@{ Name = $Name[0]; Free = $livre }',
    '}',
    '& $Alvo -Raiz $Raiz -MinimoLivreMb $MinimoLivreMb',
  ].join('\r\n');
  /** O backup.ps1 de verdade, com o espaço livre do TEMP em `livre` bytes (ou 'nulo') e a reserva de `reservaMb`. */
  function rodarComLivre(inst: Inst, dump: string, livre: number | 'nulo', reservaMb: number) {
    const involucro = join(pasta, 'com-livre.ps1');
    if (!existsSync(involucro)) writeFileSync(involucro, INVOLUCRO_LIVRE);
    return spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', involucro, '-Alvo', BACKUP, '-Raiz', inst.backend, '-MinimoLivreMb', String(reservaMb)], {
      encoding: 'utf8',
      env: { ...ambiente(inst, dump), REGEM_TESTE_LIVRE: String(livre) },
    });
  }
  /** Um "dump" de `bytes` bytes aleatórios: sem o pg_restore vira cópia não verificada; lido pelo pg_restore, é recusado. */
  function dumpAleatorio(bytes: number): string {
    const arq = join(pasta, `aleatorio-${++n}.dump`);
    writeFileSync(arq, randomBytes(bytes));
    return arq;
  }

  comBackup('EDGE-R7-01: na conferência das cópias pendentes, a reserva e o tamanho da cópia são comparados em BYTES — 1 byte a menos adia (antes, o MB arredondado decifrava), a unidade sem medida adia, e com o espaço exato a cópia é lida', () => {
    const inst = instalacao(false);
    const pendente = executarEEnvelhecer(inst, dumpAleatorio(700_000), 1);
    expect(ladoDe(inst, pendente)).toMatchObject({ verificada: false });
    const c = statSync(join(inst.backups, pendente)).size;
    // A premissa do achado: a cópia cifrada passa de meio MB (o arredondamento cobre o que falta) e cabe em 1 MB (o teto da conta antiga).
    expect(c).toBeGreaterThan(MB / 2 + 1);
    expect(c).toBeLessThan(MB);
    copyFileSync(duble, join(inst.base, 'pgsql', 'bin', 'pg_restore.exe'));
    // O caminho da falha (o .env.local que não existe) roda a conferência das pendentes — como no cenário do auditor.
    rmSync(join(inst.backend, '.env.local'));
    const reserva = 1024;
    const ladoAntes = ladoDe(inst, pendente);
    const decifrou = /foi conferida agora|RECUSADA na conferencia/;

    // 1 byte abaixo da reserva + a cópia: adia (antes: 1024 MB + c − 1 virava 1025 MB, "cabia", e a cópia era decifrada).
    rodarComLivre(inst, dumpAleatorio(1024), reserva * MB + c - 1, reserva);
    expect(linhasDoLog(inst, decifrou)).toEqual([]);
    expect(ladoDe(inst, pendente)).toEqual(ladoAntes);
    const adiou = linhasDoLog(inst, /conferencia das copias nao verificadas fica para a proxima execucao: espaco livre insuficiente em .* para decifrar/);
    expect(adiou).toHaveLength(1);
    expect(adiou[0]).toContain(`${reserva * MB + c - 1} bytes livres, precisa de ${reserva * MB + c} bytes`);
    expect(readdirSync(inst.temp).filter((f) => /^regem-bak-/.test(f))).toEqual([]);

    // A unidade que não informa o espaço livre: falha de medição — adia, nunca "0" nem "tem espaço".
    rodarComLivre(inst, dumpAleatorio(1024), 'nulo', reserva);
    expect(linhasDoLog(inst, decifrou)).toEqual([]);
    expect(linhasDoLog(inst, /fica para a proxima execucao: nao consegui medir o espaco livre do TEMP \(a unidade .* nao informou o espaco livre\)/)).toHaveLength(1);
    expect(ladoDe(inst, pendente)).toEqual(ladoAntes);

    // Com o espaço exato (a reserva + a cópia), a mesma falha lê a cópia: o adiamento era só pelo byte que faltava.
    rodarComLivre(inst, dumpAleatorio(1024), reserva * MB + c, reserva);
    expect(linhasDoLog(inst, /RECUSADA na conferencia/)).toHaveLength(1);
    expect(ladoDe(inst, pendente)).toMatchObject({ verificada: false, recusada: true, motivo: expect.stringMatching(/leitura integral do pg_restore/) });
    expect(readdirSync(inst.temp).filter((f) => /^regem-bak-/.test(f))).toEqual([]);
  });

  comBackup('EDGE-R7-01: no caminho principal, a reserva é comparada em BYTES — 1 byte abaixo dela o backup NÃO roda (antes, 1023,99 MB arredondava para 1024 e o pg_dump rodava); com a reserva exata, roda', () => {
    const inst = instalacao(true);
    const reserva = 1024;
    const marcadorArq = join(inst.backups, 'ultimo-backup.json');

    const r = rodarComLivre(inst, dumpAleatorio(1024), reserva * MB - 1, reserva);
    expect(r.status).not.toBe(0);
    expect(linhasDoLog(inst, /iniciando pg_dump/)).toEqual([]);
    const marcador = JSON.parse(readFileSync(marcadorArq, 'utf8'));
    expect(marcador).toMatchObject({ ok: false, arquivo: null });
    expect(marcador.erro).toContain(`espaco livre insuficiente em`);
    expect(marcador.erro).toContain(`(${reserva * MB - 1} bytes livres, minimo ${reserva} MB = ${reserva * MB} bytes) - backup NAO feito`);
    expect(copiasDiarias(inst)).toEqual([]);

    // A unidade sem medida também não deixa o backup rodar (o motivo é a medição, não "0 MB").
    rodarComLivre(inst, dumpAleatorio(1024), 'nulo', reserva);
    expect(linhasDoLog(inst, /iniciando pg_dump/)).toEqual([]);
    expect(JSON.parse(readFileSync(marcadorArq, 'utf8')).erro).toMatch(/a unidade .* nao informou o espaco livre/);

    // Com a reserva exata, passa da medição e o pg_dump roda (o "dump" aleatório depois é recusado pela leitura integral).
    rodarComLivre(inst, dumpAleatorio(1024), reserva * MB, reserva);
    expect(linhasDoLog(inst, new RegExp(`iniciando pg_dump .*\\(livre em .* ${reserva} MB\\)`))).toHaveLength(1);
  });

  (temPs ? it : it.skip)('o atualizar.ps1 e o instalar-tudo.ps1 seguem legíveis pelo PowerShell 5.1 (ASCII, ou UTF-8 com BOM) e sem erro de sintaxe', () => {
    for (const [script, funcao] of [[ATUALIZAR, 'Backup-DoBanco'], [INSTALAR_TUDO, 'Ler-CopiaInteira']]) {
      const bytes = readFileSync(script);
      // Sem o BOM, o 5.1 lê no código de página do Windows: aí só ASCII. O instalar-tudo.ps1 é UTF-8 com BOM de propósito.
      const comBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
      if (!comBom) expect([...bytes.toString('utf8')].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
      const r = rodarFuncao(script, funcao, ["Write-Output ('RESULTADO=' + (@{ erros = $e.Count } | ConvertTo-Json -Compress))"], []);
      expect(r).toEqual({ erros: 0 });
    }
  });

  (temPs ? it : it.skip)('o backup.ps1 segue em ASCII e o PowerShell 5.1 o lê sem erro de sintaxe', () => {
    expect([...readFileSync(BACKUP, 'utf8')].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
    const r = spawnSync(
      PS,
      ['-NoProfile', '-Command', `$t = $null; $e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${BACKUP}', [ref]$t, [ref]$e); Write-Output ('ERROS=' + $e.Count)`],
      { encoding: 'utf8' },
    );
    expect(r.stdout).toContain('ERROS=0');
  });
});
