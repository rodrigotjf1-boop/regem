import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O BACKUP DIÁRIO DO SERVIDOR DA LOJA (auditoria do Edge, PDF 345cb252, frente G):
// EDGE-R1-122 — o marcador `ultimo-backup.json` ocupado na troca: a falha da tentativa ficava só no log e a saúde repetia o
//               sucesso anterior (data antiga, erro nulo) até uma tentativa seguinte com o arquivo livre.
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const BACKUP = join(EDGE, 'backup.ps1');
const MODULO = join(EDGE, 'marcador-backup.mjs');
jest.setTimeout(240_000);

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

/** Uma cópia como o backup.ps1 deixa: o arquivo e (opcional) o marcador apontando para ela. */
function gravarCopia(dirBk: string, nome: string, conteudo: Buffer, emIso: string, opcoes: { marcador?: boolean } = {}) {
  writeFileSync(join(dirBk, nome), conteudo);
  const t = Math.floor(Date.parse(emIso) / 1000); // segundo inteiro: a data volta exata depois de mexer no arquivo
  utimesSync(join(dirBk, nome), t, t);
  if (opcoes.marcador !== false)
    writeFileSync(join(dirBk, 'ultimo-backup.json'), JSON.stringify({ ok: true, em: emIso, duracao_s: 2, arquivo: nome, bytes: conteudo.length, erro: null }));
}

describe('a leitura do backup — resultado pendente (qualquer sistema)', () => {
  let raiz: string;
  beforeEach(() => {
    raiz = mkdtempSync(join(tmpdir(), 'regem-bkr1-'));
  });
  afterEach(() => rmSync(raiz, { recursive: true, force: true }));

  const T0 = Date.parse('2026-12-04T06:00:00.000Z');
  const cifrada = Buffer.alloc(310, 0x5a); // o tamanho da cópia cifrada do auditor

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

// ── O backup.ps1 de verdade, no PowerShell 5.1, numa instalação simulada (Windows) ─────────────────────────────────────
const PS = 'powershell.exe';
const noWindows = process.platform === 'win32';
const temPs = noWindows && spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
const CSC = process.env.SystemRoot ? join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe') : '';
const temCsc = temPs && !!CSC && existsSync(CSC);
if (!temCsc) console.warn('backup-diario-r1.spec: sem PowerShell 5.1 ou csc — a execução do backup.ps1 fica PULADA');
const comBackup = temCsc ? it : it.skip;

// O dublê do pg_dump EMBUTIDO (pgsql\bin): copia o arquivo de REGEM_TESTE_DUMP para o --file e sai com REGEM_TESTE_DUMP_RC.
const DUBLE_CS = [
  'using System;',
  'using System.IO;',
  'static class Duble {',
  '  static int Main(string[] args) {',
  '    string destino = null;',
  '    for (int i = 0; i < args.Length; i++) {',
  '      if (args[i] == "--file" && i + 1 < args.Length) destino = args[i + 1];',
  '      else if (args[i].StartsWith("--file=")) destino = args[i].Substring(7);',
  '    }',
  '    string origem = Environment.GetEnvironmentVariable("REGEM_TESTE_DUMP");',
  '    if (destino != null && !string.IsNullOrEmpty(origem)) File.Copy(origem, destino, true);',
  '    string rc = Environment.GetEnvironmentVariable("REGEM_TESTE_DUMP_RC");',
  '    return string.IsNullOrEmpty(rc) ? 0 : int.Parse(rc);',
  '  }',
  '}',
].join('\r\n');

describe('o backup.ps1 de verdade — EDGE-R1-122 (PowerShell 5.1)', () => {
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
    // O que o pg_dump dublê deixa no --file antes de sair com erro.
    ruim = join(pasta, 'ruim.dump');
    writeFileSync(ruim, Buffer.from('PGDMP', 'ascii'));
  });
  afterAll(() => rmSync(pasta, { recursive: true, force: true }));

  type Inst = { base: string; backend: string; backups: string; temp: string };
  let n = 0;
  function instalacao(): Inst {
    const base = join(pasta, `loja-${++n}`, 'regem-edge');
    const backend = join(base, 'backend');
    const temp = join(pasta, `loja-${n}`, 'temp');
    mkdirSync(join(base, 'pgsql', 'bin'), { recursive: true });
    mkdirSync(backend, { recursive: true });
    mkdirSync(temp, { recursive: true });
    writeFileSync(join(backend, '.env.local'), 'EDGE_DATABASE_URL=postgresql://teste@127.0.0.1:9/nada\r\n');
    copyFileSync(duble, join(base, 'pgsql', 'bin', 'pg_dump.exe'));
    return { base, backend, backups: join(base, 'backups'), temp };
  }
  function rodarBackup(inst: Inst, dump: string, rc = 0) {
    return spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', BACKUP, '-Raiz', inst.backend, '-MinimoLivreMb', '0'], {
      encoding: 'utf8',
      env: { ...process.env, TEMP: inst.temp, TMP: inst.temp, REGEM_TESTE_DUMP: dump, REGEM_TESTE_DUMP_RC: String(rc) },
    });
  }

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
