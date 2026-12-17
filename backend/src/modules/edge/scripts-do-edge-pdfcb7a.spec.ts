import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CÓPIA DO BANCO ANTES DA ATUALIZAÇÃO — auditoria do Edge R5, PDF cb7ad9c3 (10/12/2026):
// EDGE-R5-14 — com o pg_dump saindo 0 e o arquivo cortado depois do índice, a leitura integral do pg_restore recusava a cópia (rc=1),
//              mas o atualizar.ps1 só anotava "seguindo sem backup de banco": parava e subia os 4 serviços, aplicava as migrations,
//              trocava a API e a web, gravava APP_VERSION=2.0.0 e terminava "ok" — sem nenhuma cópia do banco que restaure. O R4
//              (#1705) provou só a FUNÇÃO (a Backup-DoBanco devolvia a recusa), não o efeito dela no fluxo.
// O atualizar.ps1 roda INTEIRO no PowerShell 5.1 (o arnês do scripts-do-edge-pdf6062.spec: o Windows, o NSSM, o relógio, o canal e
// o download simulados) com o pg_dump e o pg_restore de DUBLÊ no PATH: o pg_dump copia o arquivo de REGEM_TESTE_DUMP para o --file e
// sai 0; o pg_restore repassa ao de verdade (a leitura integral é a de verdade). O dump com dados sai de um esquema criado pelo psql
// no banco de teste.
// EDGE_DO_TESTE: outra pasta com os mesmos scripts (ex.: os de cb7ad9c3, para provar que o teste reprova neles).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
jest.setTimeout(300_000);

const PS = 'powershell.exe';
const noWindows = process.platform === 'win32';
const temPs = noWindows && spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
const CSC = process.env.SystemRoot ? join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe') : '';
const temCsc = temPs && !!CSC && existsSync(CSC);

/** O pg_restore (e o pg_dump, o psql) de verdade desta máquina, da maior versão instalada. */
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
const podeRodar = temCsc && !!PG_RESTORE && !!PG_DUMP && !!PSQL && !!process.env.TEST_PG_URL;
if (!podeRodar) console.warn('scripts-do-edge-pdfcb7a.spec: sem PowerShell 5.1, csc, as ferramentas do PostgreSQL ou TEST_PG_URL — a atualização fica PULADA');
const comDados = podeRodar ? it : it.skip;

// O dublê do pg_dump e do pg_restore (o mesmo .exe, que age pelo próprio nome) — o do backup-diario-r1.spec.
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

const aspas = (s: string) => `'${s.replace(/'/g, "''")}'`;

let pasta = '';
let longa = '';
let bin = '';
let pgbin = '';
beforeAll(() => {
  // `bin` no caminho CURTO do Windows: o cmd.exe lê o .cmd na página de código do console (o "á" de "Usuário"). Os casos no LONGO.
  pasta = mkdtempSync(join(tmpdir(), 'regem-edge-cb7a-'));
  longa = realpathSync.native(pasta);
  bin = join(pasta, 'bin');
  pgbin = join(pasta, 'pgbin');
  mkdirSync(bin, { recursive: true });
  mkdirSync(pgbin, { recursive: true });
  // O "node" que a saúde chama: responde como o /ping (a versão é o APP_VERSION do .env.local da raiz) e sai como o saude-local.mjs.
  const ping = join(bin, 'ping-falso.js');
  writeFileSync(
    ping,
    [
      "const fs = require('fs'); const path = require('path');",
      'const [, , saude, , esperada] = process.argv;',
      'const raiz = path.dirname(path.dirname(saude));',
      "let v = '1';",
      "try { const m = fs.readFileSync(path.join(raiz, '.env.local'), 'utf8').match(/^APP_VERSION=(.*)$/m); if (m) v = m[1].trim(); } catch {}",
      'if (esperada && v !== esperada) { console.log(v); process.exit(1); }',
      'console.log(v);',
      'process.exit(0);',
    ].join('\n'),
  );
  writeFileSync(join(bin, 'node.cmd'), `@"${process.execPath}" "${ping}" %*\r\n`);
  writeFileSync(join(bin, 'nssm.cmd'), '@echo %1 %2 >> "%NSSM_LOG%"\r\n@exit /b 0\r\n');
  writeFileSync(
    join(pasta, 'srv.js'),
    [
      "const http = require('http'); const fs = require('fs');",
      'const [, , arquivo, portaArq] = process.argv;',
      'const s = http.createServer((req, res) => {',
      "  try { const b = fs.readFileSync(arquivo); res.writeHead(200, { 'content-length': b.length }); res.end(b); }",
      '  catch { res.writeHead(404); res.end(); }',
      '});',
      "s.listen(0, '127.0.0.1', () => fs.writeFileSync(portaArq, String(s.address().port)));",
    ].join('\n'),
  );
  if (!podeRodar) return;
  writeFileSync(join(pasta, 'duble.cs'), DUBLE_CS);
  execFileSync(CSC, ['-nologo', '-target:exe', `-out:${join(pgbin, 'pg_dump.exe')}`, join(pasta, 'duble.cs')], { stdio: 'pipe' });
  writeFileSync(join(pgbin, 'pg_restore.exe'), readFileSync(join(pgbin, 'pg_dump.exe')));
});
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

let dumpsCb7a: { inteiro: string; metade: string } | null = null;
/** Um arquivo custom COM DADOS e a primeira metade dele (o índice inteiro, os dados cortados) — a cópia do auditor. */
function dumps() {
  if (dumpsCb7a) return dumpsCb7a;
  const url = String(process.env.TEST_PG_URL);
  const esquema = `teste_cb7a_${process.pid}`;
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
  dumpsCb7a = { inteiro, metade };
  return dumpsCb7a;
}

/** Decifra a cópia com a DPAPI desta máquina: devolve os bytes ou null (decifrar falhou). */
let nDec = 0;
function decifrar(arquivo: string): Buffer | null {
  const saida = join(pasta, `decifrado-${++nDec}.bin`);
  const r = spawnSync(
    PS,
    [
      '-NoProfile', '-Command',
      `Add-Type -AssemblyName System.Security; $b = [IO.File]::ReadAllBytes(${aspas(arquivo)}); ` +
        `try { [IO.File]::WriteAllBytes(${aspas(saida)}, [Security.Cryptography.ProtectedData]::Unprotect($b, $null, 'LocalMachine')); exit 0 } catch { exit 3 }`,
    ],
    { encoding: 'utf8' },
  );
  return r.status === 0 ? readFileSync(saida) : null;
}

const rodar = (nome: string, linhas: string[], env: Record<string, string> = {}): any => {
  const roteiro = join(pasta, `${nome}.ps1`);
  // Com BOM: o caminho longo da pasta de teste pode ter acento ("Usuário") e o PowerShell 5.1 lê o .ps1 sem BOM como ANSI.
  writeFileSync(roteiro, '\uFEFF' + ["$ErrorActionPreference = 'Stop'", ...linhas].join('\r\n'));
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], { encoding: 'utf8', env: { ...process.env, ...env } });
  const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
  if (!m) throw new Error(`o roteiro ${nome} não respondeu:\n${r.stdout}\n${r.stderr}`);
  return JSON.parse(m[1]);
};

// O Windows de mentira: os 4 serviços rodando, a parada confirmada; o relógio anda 7 s a cada leitura; as tarefas não registram nada.
const windowsFalso = [
  "$global:estados = @{ 'RegemEdgeApi' = 'Running'; 'RegemEdgeSync' = 'Running'; 'RegemEdgeImpressao' = 'Running'; 'RegemEdgeWeb' = 'Running' }",
  'function Get-Service { param([string]$Name, $ErrorAction)',
  '  if (-not $global:estados.ContainsKey($Name)) { return $null }',
  '  $o = [pscustomobject]@{ Name = $Name; Status = $global:estados[$Name] }',
  '  $o | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value { param($a, $b) }',
  '  return $o }',
  'function Start-Sleep { param($Seconds, $Milliseconds) }',
  '$global:relogio = [DateTime]::new(2026, 12, 10, 10, 0, 0)',
  'function Get-Date { param($Format) $global:relogio = $global:relogio.AddSeconds(7); if ($Format) { return $global:relogio.ToString($Format) } return $global:relogio }',
  ...['New-ScheduledTaskAction', 'New-ScheduledTaskPrincipal', 'New-ScheduledTaskSettingsSet', 'New-ScheduledTaskTrigger', 'Register-ScheduledTask'].map((n) => `function ${n} { }`),
];

const escrever = (arq: string, conteudo: string) => {
  mkdirSync(join(arq, '..'), { recursive: true });
  writeFileSync(arq, conteudo);
};
const linhas = (arq: string) => (existsSync(arq) ? readFileSync(arq, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []);
const partidas = (nssm: string[]) => nssm.filter((l) => l.startsWith('start')).map((l) => l.split(/\s+/)[1]);
const paradas = (nssm: string[]) => nssm.filter((l) => l.startsWith('stop')).map((l) => l.split(/\s+/)[1]);

// A web de um build do Next como a loja recebe (a do scripts-do-edge-pdf6062.spec): a página de entrada e o JS dela, com conteúdo.
function webDoNext(web: string, v: string) {
  escrever(join(web, 'index.html'), v);
  escrever(join(web, 'server.js'), `// servidor ${v}\n`);
  escrever(join(web, '.next', 'BUILD_ID'), `build-${v}`);
  escrever(
    join(web, '.next', 'app-build-manifest.json'),
    JSON.stringify({
      pages: {
        '/entrar/page': [`static/chunks/webpack-${v}.js`, 'static/chunks/entrar.js'],
        '/layout': [`static/chunks/webpack-${v}.js`, `static/css/app-${v}.css`],
      },
    }),
  );
  escrever(join(web, '.next', 'build-manifest.json'), JSON.stringify({ rootMainFiles: [`static/chunks/webpack-${v}.js`], polyfillFiles: [], pages: {} }));
  escrever(
    join(web, '.next', 'server', 'app', 'entrar.html'),
    `<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/css/app-${v}.css"/></head>` +
      `<body><script src="/_next/static/chunks/webpack-${v}.js" async=""></script><script src="/_next/static/chunks/entrar.js" async=""></script></body></html>`,
  );
  escrever(join(web, '.next', 'server', 'app', 'entrar', 'page.js'), `// pagina ${v}\n`);
  for (const f of [`chunks/webpack-${v}.js`, `css/app-${v}.css`]) escrever(join(web, '.next', 'static', ...f.split('/')), `/* ${f} ${v} */\n`);
  escrever(join(web, '.next', 'static', 'chunks', 'entrar.js'), 'document.querySelector("form").onsubmit=entrar;\n');
}

// A instalação da loja na v1 — agora COM o banco no .env.local (a atualização faz a cópia dele) — e o pacote da v2.
function montarLoja(caso: string) {
  const raiz = join(caso, 'backend');
  escrever(join(raiz, 'dist', 'main.js'), 'v1');
  escrever(join(raiz, 'node_modules', 'pg', 'package.json'), '{"v":1}');
  escrever(join(raiz, 'package.json'), '{"versao":"1.0.0"}');
  escrever(join(raiz, 'scripts', 'apply-all-local.mjs'), 'process.exit(0);\n');
  escrever(join(raiz, 'edge', 'saude-local.mjs'), '// v1\n');
  webDoNext(join(raiz, 'web'), 'v1');
  escrever(join(raiz, '.env.local'), 'APP_VERSION=1.0.0\r\nPORT=3002\r\nCLOUD_API=https://nuvem.teste/api/v1\r\nEDGE_DATABASE_URL=postgresql://teste@127.0.0.1:9/nada\r\n');
  mkdirSync(join(raiz, 'logs'), { recursive: true });
  const pacote = join(caso, 'pacote');
  escrever(join(pacote, 'dist', 'main.js'), 'v2');
  escrever(join(pacote, 'web', 'node_modules', 'next', 'package.json'), '{}');
  webDoNext(join(pacote, 'web'), 'v2');
  escrever(join(pacote, 'node_modules', 'pg', 'package.json'), '{"v":2}');
  escrever(join(pacote, 'package.json'), '{"versao":"2.0.0"}');
  escrever(join(pacote, 'scripts', 'apply-all-local.mjs'), 'process.exit(0);\n');
  escrever(join(pacote, 'edge', 'saude-local.mjs'), '// v2\n');
  return { raiz, pacote };
}

async function servirPacote(arquivo: string) {
  const portaArq = `${arquivo}.porta`;
  const filho = spawn(process.execPath, [join(pasta, 'srv.js'), arquivo, portaArq], { stdio: 'ignore' });
  let porta = 0;
  for (let i = 0; i < 200 && !porta; i++) {
    await new Promise((r) => setTimeout(r, 50));
    if (existsSync(portaArq)) porta = Number(readFileSync(portaArq, 'utf8')) || 0;
  }
  if (!porta) throw new Error('o servidor do pacote não subiu');
  return { porta, parar: () => filho.kill() };
}

// O atualizar.ps1 INTEIRO da v1 para a v2, com a cópia do banco pelo dublê (o pg_dump "grava" `dump` e sai 0).
async function atualizarDe(nome: string, dump: string) {
  const caso = join(longa, `atu-${nome}`);
  const { raiz, pacote } = montarLoja(caso);
  const zip = join(caso, 'pacote.zip');
  const srv = await servirPacote(zip);
  try {
    const r = rodar(
      `atu-${nome}`,
      [
        `Compress-Archive -Path (Join-Path ${aspas(pacote)} '*') -DestinationPath ${aspas(zip)} -Force`,
        `$sha = (Get-FileHash -LiteralPath ${aspas(zip)} -Algorithm SHA256).Hash.ToLower()`,
        ...windowsFalso,
        // o pg_dump e o pg_restore de dublê vêm antes de qualquer PostgreSQL instalado na máquina
        `$env:Path = ${aspas(pgbin)} + ';' + ${aspas(bin)} + ';' + $env:Path`,
        `$env:NSSM_LOG = ${aspas(join(caso, 'nssm.log'))}`,
        `$global:info = [pscustomobject]@{ atualizar = $true; ultima = '2.0.0'; url = 'http://127.0.0.1:${srv.porta}/pacote.zip'; sha256 = $sha }`,
        '$global:telemetria = @()',
        'function Invoke-RestMethod { param($Uri, $Headers, $TimeoutSec, $Method, $Body, $ContentType)',
        "  if (\"$Uri\" -like '*/edge/update-check*') { return $global:info }",
        "  if (\"$Uri\" -like '*/edge/telemetria/*') { $global:telemetria += , ([string]$Body) }",
        '  return $null }',
        '$falhou = $null',
        `try { & ${aspas(ATUALIZAR)} -Raiz ${aspas(raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
        `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
        `$av = ([IO.File]::ReadAllLines(${aspas(join(raiz, '.env.local'))}) | Where-Object { $_ -like 'APP_VERSION=*' })`,
        `$log = (Get-ChildItem -LiteralPath ${aspas(join(raiz, 'logs'))} -Filter 'atualizar-*.log' | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join ''`,
        '$o = @{ falhou = $falhou; fase = $st.fase; erro = $st.erro; acao = $st.acaoFinal; app = "$av"; log = $log; telemetria = (@($global:telemetria) -join "`n")',
        `  dist = [IO.File]::ReadAllText(${aspas(join(raiz, 'dist', 'main.js'))}); web = [IO.File]::ReadAllText(${aspas(join(raiz, 'web', 'index.html'))}) }`,
        "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
      ],
      { REGEM_TESTE_DUMP: dump, REGEM_TESTE_DUMP_RC: '0', REGEM_TESTE_PG_RESTORE: PG_RESTORE ?? '' },
    );
    const nssm = linhas(join(caso, 'nssm.log'));
    const pastas = readdirSync(raiz).filter((n) => /^(backup|falhou)-/.test(n)).sort();
    return { ...r, nssm, pastas, raiz, caso };
  } finally {
    srv.parar();
  }
}

describe('EDGE-R5-14: a cópia do banco de antes da atualização recusada pela leitura integral PARA a atualização', () => {
  const MOTIVO = 'a copia nao passou na leitura integral do pg_restore (rc=1)';

  comDados('o cenário do auditor — o pg_dump sai 0 com o arquivo cortado depois do índice: nenhum serviço parado, nada trocado, a 1.0.0 segue', async () => {
    const { metade } = dumps();
    const r = await atualizarDe('cortada', metade);
    // Antes: fase "ok", APP_VERSION=2.0.0, a API e a web da 2.0.0, os 4 serviços parados e religados e as migrations aplicadas — sem
    // nenhuma cópia do banco ("seguindo sem backup de banco").
    expect(r).toMatchObject({ fase: 'erro', app: 'APP_VERSION=1.0.0', dist: 'v1', web: 'v1' });
    const erro = `backup do banco RECUSADO (${MOTIVO}) - a atualizacao foi interrompida ANTES de parar os servicos (nenhum servico parado, nada trocado)`;
    expect(r.erro).toBe(erro);
    expect(r.falhou).toBe(erro);
    expect(r.acao).toBe(
      `A atualizacao NAO foi aplicada: a copia do banco feita antes dela foi recusada pela leitura integral do pg_restore (${MOTIVO}). ` +
        'Sem uma copia que restaure, nenhum servico foi parado e nada foi alterado: o servidor segue na versao 1.0.0. Tente de novo; ' +
        'se persistir, fale com o suporte (o banco ou o disco deste servidor pode estar com defeito).',
    );
    // O motivo próprio também na telemetria (antes: nenhuma falha a contar).
    expect(r.telemetria).toMatch(/"tipo":"update_backup_recusado"/);
    expect(r.telemetria).toContain(MOTIVO);
    // Nada parou, nada subiu, nada trocou: os diretórios da instalação são os da 1.0.0.
    expect(paradas(r.nssm)).toEqual([]);
    expect(partidas(r.nssm)).toEqual([]);
    expect(r.log).not.toMatch(/Parando servicos|Trocando o conjunto|Aplicando migrations|seguindo sem backup de banco/);
    expect(readFileSync(join(r.raiz, 'edge', 'saude-local.mjs'), 'utf8')).toBe('// v1\n');
    expect(readFileSync(join(r.raiz, 'node_modules', 'pg', 'package.json'), 'utf8')).toBe('{"v":1}');
    expect(readFileSync(join(r.raiz, 'package.json'), 'utf8')).toBe('{"versao":"1.0.0"}');
    // A pasta da cópia desta tentativa e a preparação (com o dump em texto puro) não ficam para trás.
    expect(r.pastas).toEqual([]);
    expect(existsSync(join(r.caso, 'atualizacao-2.0.0'))).toBe(false);
  });

  comDados('controle: o MESMO dump inteiro — a cópia vale (cifrada, decifra no dump de origem) e a atualização chega à 2.0.0', async () => {
    const { inteiro } = dumps();
    const r = await atualizarDe('inteira', inteiro);
    expect(r).toMatchObject({ fase: 'ok', app: 'APP_VERSION=2.0.0', dist: 'v2', web: 'v2' });
    expect(r.falhou).toBeNull();
    expect(r.log).toContain('Backup do banco OK (cifrado, conferido pelo pg_restore).');
    expect(r.telemetria).not.toMatch(/update_backup_recusado/);
    expect(paradas(r.nssm)).toHaveLength(4);
    expect(r.pastas).toHaveLength(1);
    expect(decifrar(join(r.raiz, r.pastas[0], 'db.dump.enc'))?.equals(readFileSync(inteiro))).toBe(true);
  });
});
