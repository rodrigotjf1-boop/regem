import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ATUALIZAÇÃO E A REVERSÃO DO SERVIDOR DA LOJA — auditoria do edge, PDF 345cb252 (07/12/2026), frente H:
// EDGE-R1-119 — a reversão aprovava o conjunto sem a web guardada (dist da 1.0.0, web da 2.0.0, fase "ok").
// EDGE-R1-123 — a reversão recusada antes da troca ("Nada para reverter") ligava os quatro serviços, o Sync parado também.
// EDGE-R1-87  — a atualização seguia com o RegemEdgeSync que o Windows não parou: a API subia na 2.0.0, o Sync ficava no
//               processo da 1.0.0 e a saúde aprovava.
// EDGE-R1-88  — a saúde só olhava o /ping: com o /entrar da web em 500 o tempo todo, a versão era aprovada.
// EDGE-R1-89  — o pedido de instalação vencido (16 min) era apagado e esquecido: a tarefa atrasada baixava a versão do canal.
// EDGE-R1-98  — a poda dos backups escolhia pelo nome (o relógio): com o relógio recuando, ia embora a cópia da 2→3.
// EDGE-R1-99  — o registro do serviço de impressão que ficou pela metade passava como "presente" na tentativa seguinte.
// Os scripts rodam INTEIROS no PowerShell 5.1 (ou as funções saem do próprio arquivo pela árvore do analisador) com o
// Windows, o NSSM, o relógio, o canal da nuvem e o download simulados — nada toca serviço, tarefa ou instalação de verdade.
// EDGE_DO_TESTE: outra pasta com os mesmos scripts (ex.: os da versão antiga, para provar que o teste reprova neles).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const REVERTER = join(EDGE, 'reverter.ps1');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
const COMUM = join(EDGE, 'atualizacao-comum.ps1');
const SAUDE = join(EDGE, 'saude-local.mjs');
jest.setTimeout(300_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`scripts-do-edge-pdf345.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;

const aspas = (s: string) => `'${s.replace(/'/g, "''")}'`;
const carregar = (script: string, nome: string) =>
  [
    `$t = $null; $e = $null`,
    `$ast = [System.Management.Automation.Language.Parser]::ParseFile(${aspas(script)}, [ref]$t, [ref]$e)`,
    `$f = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq ${aspas(nome)} }, $true)`,
    `if (-not $f) { throw 'FALTA a funcao ${nome}' }`,
    `. ([ScriptBlock]::Create($f.Extent.Text))`,
  ].join('\r\n');

let pasta = '';
let bin = '';
beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'regem-edge-pdf345-'));
  bin = join(pasta, 'bin');
  mkdirSync(bin, { recursive: true });
  // O "node" que a saúde chama: responde como o /ping de verdade (a versão é o APP_VERSION do .env.local da raiz) e sai como o
  // saude-local.mjs (1 = outra versão). Com a porta da web (o 3º argumento), anota a porta consultada e simula a página de
  // entrada: WEB_500_NA=<versão> faz o /entrar responder 500 enquanto essa versão estiver no ar (sai 4, como o de verdade).
  const ping = join(bin, 'ping-falso.js');
  writeFileSync(
    ping,
    [
      "const fs = require('fs'); const path = require('path');",
      'const [, , saude, , esperada, portaWeb] = process.argv;',
      'const raiz = path.dirname(path.dirname(saude));',
      "let v = '1';",
      "try { const m = fs.readFileSync(path.join(raiz, '.env.local'), 'utf8').match(/^APP_VERSION=(.*)$/m); if (m) v = m[1].trim(); } catch {}",
      'if (esperada && v !== esperada) { console.log(v); process.exit(1); }',
      'if (portaWeb) {',
      "  try { fs.appendFileSync(path.join(raiz, 'web-consultada.log'), portaWeb + '\\n'); } catch {}",
      "  if (process.env.WEB_500_NA && process.env.WEB_500_NA === v) { console.log('web-http-500'); process.exit(4); }",
      '}',
      'console.log(v);',
      'process.exit(0);',
    ].join('\n'),
  );
  writeFileSync(join(bin, 'node.cmd'), `@"${process.execPath}" "${ping}" %*\r\n`);
  // O NSSM falso anota cada chamada (a ordem de parar/subir) no arquivo do caso e aceita tudo.
  writeFileSync(join(bin, 'nssm.cmd'), '@echo %1 %2 >> "%NSSM_LOG%"\r\n@exit /b 0\r\n');
  // O servidor do pacote (o download de verdade, por HTTP): um processo à parte, porque o roteiro roda com o jest parado.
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
});
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

const rodar = (nome: string, linhas: string[], env: Record<string, string> = {}): any => {
  const roteiro = join(pasta, `${nome}.ps1`);
  // Com BOM: o caminho longo da pasta de teste pode ter acento ("Usuário") e o PowerShell 5.1 lê o .ps1 sem BOM como ANSI.
  writeFileSync(roteiro, '﻿' + ["$ErrorActionPreference = 'Stop'", ...linhas].join('\r\n'));
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
  if (!m) throw new Error(`o roteiro ${nome} não respondeu:\n${r.stdout}\n${r.stderr}`);
  return JSON.parse(m[1]);
};

const TODOS = { RegemEdgeApi: 'Running', RegemEdgeSync: 'Running', RegemEdgeImpressao: 'Running', RegemEdgeWeb: 'Running' };

// O Windows de mentira: os serviços que a enumeração devolve (com o Status e o WaitForStatus que o Parar-Servicos chama); o
// WaitForStatus dos de `recusam` LANÇA, como o de verdade quando o serviço não para no prazo.
const windowsFalso = (estados: Record<string, string>, recusam: string[] = []) => [
  `$global:estados = @{ ${Object.entries(estados).map(([k, v]) => `${aspas(k)} = ${aspas(v)}`).join('; ')} }`,
  `$global:recusaParar = @(${recusam.map(aspas).join(', ')})`,
  'function Get-Service { param([string]$Name, $ErrorAction)',
  '  if (-not $global:estados.ContainsKey($Name)) { return $null }',
  '  $o = [pscustomobject]@{ Name = $Name; Status = $global:estados[$Name] }',
  "  $o | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value { param($a, $b) if ($global:recusaParar -contains $this.Name) { throw 'Tempo limite da operacao (simulado)' } }",
  '  return $o }',
  'function Start-Sleep { param($Seconds, $Milliseconds) }',
];
// O relógio de mentira: anda 7 s a cada leitura (os prazos de 150 s da saúde terminam sem esperar de verdade).
const relogioFalso = [
  '$global:relogio = [DateTime]::new(2026, 12, 7, 10, 0, 0)',
  'function Get-Date { param($Format) $global:relogio = $global:relogio.AddSeconds(7); if ($Format) { return $global:relogio.ToString($Format) } return $global:relogio }',
];
// As tarefas do Windows de mentira (a atualização registra RegemEdgeUpdate, RegemEdgeRollback e RegemEdgeBackup).
const tarefasFalsas = ['New-ScheduledTaskAction', 'New-ScheduledTaskPrincipal', 'New-ScheduledTaskSettingsSet', 'New-ScheduledTaskTrigger', 'Register-ScheduledTask'].map(
  (n) => `function ${n} { }`,
);

const escrever = (arq: string, conteudo: string) => {
  mkdirSync(join(arq, '..'), { recursive: true });
  writeFileSync(arq, conteudo);
};
const linhas = (arq: string) => (existsSync(arq) ? readFileSync(arq, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []);

// A instalação da loja na v1 (código, dependências, scripts, web com o build do Next) e o pacote da v2 — como o atualizar.ps1
// espera (os obrigatórios e a web com o next).
function montarLoja(caso: string) {
  const raiz = join(caso, 'backend');
  escrever(join(raiz, 'dist', 'main.js'), 'v1');
  escrever(join(raiz, 'web', 'index.html'), 'v1');
  escrever(join(raiz, 'web', '.next', 'BUILD_ID'), 'build-v1');
  escrever(join(raiz, 'node_modules', 'pg', 'package.json'), '{"v":1}');
  escrever(join(raiz, 'package.json'), '{"versao":"1.0.0"}');
  escrever(join(raiz, 'scripts', 'apply-all-local.mjs'), 'process.exit(0);\n');
  escrever(join(raiz, 'edge', 'saude-local.mjs'), '// v1\n');
  escrever(join(raiz, '.env.local'), 'APP_VERSION=1.0.0\r\nPORT=3002\r\nCLOUD_API=https://nuvem.teste/api/v1\r\n');
  mkdirSync(join(raiz, 'logs'), { recursive: true });
  const pacote = join(caso, 'pacote');
  escrever(join(pacote, 'dist', 'main.js'), 'v2');
  escrever(join(pacote, 'web', 'index.html'), 'v2');
  escrever(join(pacote, 'web', '.next', 'BUILD_ID'), 'build-v2');
  escrever(join(pacote, 'web', 'node_modules', 'next', 'package.json'), '{}');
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

type Atu = { estados?: Record<string, string>; recusam?: string[]; web500na?: string };
// O atualizar.ps1 INTEIRO da v1 para a v2: o canal oferece a 2.0.0 com o pacote de verdade (zip + SHA-256), servido por HTTP.
async function atualizarDe(nome: string, o: Atu = {}) {
  // O caminho LONGO: com o nome curto do Windows (C:\Users\USURIO~2), o Remove-Item do 5.1 recusa até um arquivo que existe
  // ("Nao existe um objeto no caminho especificado") — na loja a raiz é C:\regem-edge\backend, sem nome curto.
  const caso = join(realpathSync.native(pasta), `atu-${nome}`);
  const { raiz, pacote } = montarLoja(caso);
  const zip = join(caso, 'pacote.zip');
  const srv = await servirPacote(zip);
  try {
    const r = rodar(
      `atu-${nome}`,
      [
        // o pacote primeiro, antes dos substitutos (o módulo do Compress-Archive veria o Get-Date de mentira)
        `Compress-Archive -Path (Join-Path ${aspas(pacote)} '*') -DestinationPath ${aspas(zip)} -Force`,
        `$sha = (Get-FileHash -LiteralPath ${aspas(zip)} -Algorithm SHA256).Hash.ToLower()`,
        ...windowsFalso(o.estados ?? TODOS, o.recusam ?? []),
        ...relogioFalso,
        ...tarefasFalsas,
        `$env:Path = ${aspas(bin)} + ';' + $env:Path`,
        `$env:NSSM_LOG = ${aspas(join(caso, 'nssm.log'))}`,
        `$global:info = [pscustomobject]@{ atualizar = $true; ultima = '2.0.0'; url = 'http://127.0.0.1:${srv.porta}/pacote.zip'; sha256 = $sha }`,
        '$global:telemetria = @()',
        'function Invoke-RestMethod { param($Uri, $Headers, $TimeoutSec, $Method, $Body, $ContentType)',
        "  if (\"$Uri\" -like '*/edge/update-check*') { return $global:info }",
        '  $global:telemetria += , ([string]$Body); return $null }',
        '$falhou = $null',
        `try { & ${aspas(ATUALIZAR)} -Raiz ${aspas(raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
        `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
        `$av = ([IO.File]::ReadAllLines(${aspas(join(raiz, '.env.local'))}) | Where-Object { $_ -like 'APP_VERSION=*' })`,
        `$log = (Get-ChildItem -LiteralPath ${aspas(join(raiz, 'logs'))} -Filter 'atualizar-*.log' | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join ''`,
        `$o = @{ falhou = $falhou; fase = $st.fase; erro = $st.erro; acao = $st.acaoFinal; app = "$av"; log = $log`,
        `  dist = [IO.File]::ReadAllText(${aspas(join(raiz, 'dist', 'main.js'))}); web = [IO.File]::ReadAllText(${aspas(join(raiz, 'web', 'index.html'))})`,
        '  telemetria = (@($global:telemetria) -join "`n") }',
        "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
      ],
      o.web500na ? { WEB_500_NA: o.web500na } : {},
    );
    const nssm = linhas(join(caso, 'nssm.log'));
    const pastas = readdirSync(raiz).filter((n) => /^(backup|falhou)-/.test(n)).sort();
    return { ...r, nssm, pastas, raiz, caso };
  } finally {
    srv.parar();
  }
}

type Rev = {
  estados?: Record<string, string>;
  recusam?: string[];
  semBackup?: boolean;
  semWebNoBackup?: boolean;
  web500na?: string;
  // antes de reverter: o inventário gravado pela função de verdade do atualizar.ps1 e, depois dele, o que muda na cópia
  inventario?: boolean;
  depoisDoInventario?: (bak: string) => void;
};
// O reverter.ps1 INTEIRO numa raiz de teste: a v2 instalada (código, web com o build, APP_VERSION) e o backup da v1 associado
// à instalação da v2 (o formato atual: versao.txt + instalacao.json).
function reverterDe(nome: string, o: Rev = {}) {
  const caso = join(pasta, `rev-${nome}`);
  const raiz = join(caso, 'backend');
  const bak = join(raiz, 'backup-20261207-010000');
  escrever(join(raiz, 'dist', 'main.js'), 'v2');
  escrever(join(raiz, 'web', 'index.html'), 'v2');
  escrever(join(raiz, 'web', '.next', 'BUILD_ID'), 'build-v2');
  escrever(join(raiz, '.env.local'), 'APP_VERSION=2.0.0\r\nPORT=3002\r\n');
  mkdirSync(join(raiz, 'logs'), { recursive: true });
  if (!o.semBackup) {
    escrever(join(bak, 'dist', 'main.js'), 'v1');
    escrever(join(bak, 'package.json'), '{"versao":"1.0.0"}');
    if (!o.semWebNoBackup) {
      escrever(join(bak, 'web', 'index.html'), 'v1');
      escrever(join(bak, 'web', '.next', 'BUILD_ID'), 'build-v1');
    }
    writeFileSync(join(bak, 'versao.txt'), '1.0.0');
    writeFileSync(join(bak, 'instalacao.json'), JSON.stringify({ de: '1.0.0', para: '2.0.0', seq: 1 }));
  }
  const antes: string[] = [];
  if (o.inventario) {
    // o inventário como o atualizar.ps1 grava: as partes que a troca guardou (aqui, as que estão na cópia)
    antes.push(
      '$script:Utf8SemBom = New-Object System.Text.UTF8Encoding($false)',
      "$script:ItensDaVersao = @('dist', 'node_modules', 'web', 'scripts', 'database', 'package.json', 'package-lock.json', 'dist-manifest.json', 'version.txt')",
      carregar(COMUM, 'BuildId-DaWeb'),
      carregar(COMUM, 'Sha256-DoArquivo'),
      // EDGE-R2-23 (PDF cdf7a7e3): o inventario leva o manifesto da pagina de entrada (Arquivos-DaEntrada)
      carregar(COMUM, 'Arquivos-DaEntrada'),
      // EDGE-R2-23, reteste (PDF 6062b7b7): o inventario confere o CONTEUDO da pagina de entrada (Conferir-EntradaDaWeb)
      ...['Exige-ConteudoNaEntrada', 'Motivo-SemConteudo', 'Falta-ConteudoNaEntrada', 'Conferir-EntradaDaWeb'].map((f) => carregar(COMUM, f)),
      carregar(COMUM, 'Inventario-DasPartes'),
      carregar(ATUALIZAR, 'Gravar-InventarioDoBackup'),
      `$null = Gravar-InventarioDoBackup ${aspas(bak)} ${aspas(bak)} ${aspas(bak)}`,
    );
  }
  if (o.inventario && o.depoisDoInventario) {
    const r0 = rodar(`rev-${nome}-inv`, [...antes, "Write-Output 'RESULTADO={}'"]);
    expect(r0).toEqual({});
    o.depoisDoInventario(bak);
    antes.length = 0;
  }
  const r = rodar(
    `rev-${nome}`,
    [
      ...antes,
      ...windowsFalso(o.estados ?? TODOS, o.recusam ?? []),
      ...relogioFalso,
      `$env:Path = ${aspas(bin)} + ';' + $env:Path`,
      `$env:NSSM_LOG = ${aspas(join(caso, 'nssm.log'))}`,
      '$falhou = $null',
      `try { & ${aspas(REVERTER)} -Raiz ${aspas(raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
      '$rc = $LASTEXITCODE',
      `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
      `$av = ([IO.File]::ReadAllLines(${aspas(join(raiz, '.env.local'))}) | Where-Object { $_ -like 'APP_VERSION=*' })`,
      `$o = @{ rc = $rc; falhou = $falhou; fase = $st.fase; erro = $st.erro; acao = $st.acaoFinal; app = "$av"`,
      `  dist = [IO.File]::ReadAllText(${aspas(join(raiz, 'dist', 'main.js'))}); web = [IO.File]::ReadAllText(${aspas(join(raiz, 'web', 'index.html'))}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ],
    o.web500na ? { WEB_500_NA: o.web500na } : {},
  );
  const nssm = linhas(join(caso, 'nssm.log'));
  return { ...r, nssm, raiz, bak };
}
const partidas = (nssm: string[]) => nssm.filter((l) => l.startsWith('start')).map((l) => l.split(/\s+/)[1]);
const paradas = (nssm: string[]) => nssm.filter((l) => l.startsWith('stop'));

// ===================================== EDGE-R1-119 =====================================
describe('EDGE-R1-119: a reversão só aprova com o conjunto inteiro — a web também', () => {
  comPs('o cenário do auditor — cópia atual (1.0.0 → 2.0.0) sem a pasta web: para ANTES de parar os serviços, nada muda', () => {
    const r = reverterDe('sem-web', { semWebNoBackup: true });
    // antes: fase "ok", dist da 1.0.0 e web da 2.0.0 (o site de uma versão com a API da outra)
    expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.falhou).toMatch(/o backup backup-20261207-010000 esta incompleto \(falta a pasta web\) - a reversao foi interrompida ANTES de parar os servicos/);
    expect(r.nssm).toEqual([]); // nenhuma parada e nenhuma partida
  });

  comPs('controle: com a pasta web na cópia, dist e web voltam juntos à 1.0.0', () => {
    expect(reverterDe('com-web')).toMatchObject({ rc: 0, fase: 'ok', erro: null, dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
  });

  comPs('com o inventário do atualizar.ps1: a parte guardada que mudou (ou a web de outro build) para antes de parar', () => {
    const integro = reverterDe('inv-integro', { inventario: true });
    expect(integro).toMatchObject({ rc: 0, fase: 'ok', dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
    const mexido = reverterDe('inv-mexido', {
      inventario: true,
      depoisDoInventario: (bak) => writeFileSync(join(bak, 'package.json'), '{"versao":"9.9.9"}'),
    });
    expect(mexido).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(mexido.falhou).toMatch(/o arquivo package\.json nao confere \(SHA-256 diferente do guardado\)/);
    expect(mexido.nssm).toEqual([]);
    const outroBuild = reverterDe('inv-outro-build', {
      inventario: true,
      depoisDoInventario: (bak) => writeFileSync(join(bak, 'web', '.next', 'BUILD_ID'), 'build-outro'),
    });
    expect(outroBuild.falhou).toMatch(/a web nao e a guardada \(build build-outro, o guardado e build-v1\)/);
    expect(outroBuild).toMatchObject({ dist: 'v2', web: 'v2' });
    const semArquivo = reverterDe('inv-sem-pasta', {
      inventario: true,
      depoisDoInventario: (bak) => rmSync(join(bak, 'web'), { recursive: true, force: true }),
    });
    expect(semArquivo.falhou).toMatch(/falta a pasta web/);
    expect(semArquivo).toMatchObject({ dist: 'v2', web: 'v2', nssm: [] });
  });
});

// ===================================== EDGE-R1-123 =====================================
describe('EDGE-R1-123: a reversão recusada não liga o que estava parado', () => {
  const PARADO = { ...TODOS, RegemEdgeSync: 'Stopped' };

  comPs('o cenário do auditor — Sync parado, 2.0.0 sem cópia elegível: "Nada para reverter" sem parar nem ligar nada', () => {
    const r = reverterDe('nada', { estados: PARADO, semBackup: true });
    expect(r.fase).toBe('erro');
    expect(r.falhou).toMatch(/Nada para reverter/);
    expect(paradas(r.nssm)).toEqual([]);
    // antes: QUATRO partidas — o Sync ia de Stopped para Running
    expect(partidas(r.nssm)).toEqual([]);
  });

  comPs('a compensação depois de parar religa SÓ o que a reversão parou (o Sync parado antes fica parado)', () => {
    // a Web não para no prazo (EDGE-R1-87): nada é trocado; Api e Impressão voltam; Sync (parado antes) e Web (não parou), não
    const r = reverterDe('compensa', { estados: PARADO, recusam: ['RegemEdgeWeb'] });
    expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.falhou).toMatch(/o Windows nao parou RegemEdgeWeb em 45 s - a reversao foi interrompida ANTES de trocar qualquer arquivo/);
    expect(partidas(r.nssm).sort()).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao']);
  });
});

// ===================================== EDGE-R1-87 =====================================
describe('EDGE-R1-87: a troca só acontece com a parada confirmada de todos', () => {
  comPs('o cenário do auditor — o Windows recusa SÓ a parada do Sync: nada é trocado, os parados voltam, o motivo vai à tela', async () => {
    const r = await atualizarDe('sync-preso', { recusam: ['RegemEdgeSync'] });
    // antes: fase "ok" e a API na 2.0.0 com o Sync no processo da 1.0.0
    expect(r).toMatchObject({ fase: 'erro', dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
    expect(r.erro).toMatch(/o Windows nao parou RegemEdgeSync em 45 s - a troca nao foi feita \(nenhum arquivo movido\)/);
    expect(r.acao).toMatch(/A atualizacao NAO foi aplicada: o Windows nao parou RegemEdgeSync/);
    expect(r.log).not.toMatch(/Trocando o conjunto/);
    expect(paradas(r.nssm)).toHaveLength(4);
    expect(partidas(r.nssm).sort()).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao', 'RegemEdgeWeb']);
    // o backup desta tentativa (sem nada guardado) não fica para tomar o lugar de uma cópia de verdade na poda
    expect(r.pastas).toEqual([]);
    expect(r.telemetria).toMatch(/"tipo":"update_falha"/);
  });

  comPs('controle: com os quatro parados, a troca acontece e a 2.0.0 fica no ar', async () => {
    const r = await atualizarDe('normal');
    expect(r).toMatchObject({ fase: 'ok', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(partidas(r.nssm)).toEqual(['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb']);
    // o inventário das partes guardadas (EDGE-R1-119) vai no backup que a atualização deixou
    expect(r.pastas).toHaveLength(1);
    const inv = JSON.parse(readFileSync(join(r.raiz, r.pastas[0], 'inventario.json'), 'utf8'));
    expect(inv.webBuildId).toBe('build-v1');
    expect(inv.partes.map((p: any) => p.item).sort()).toEqual(['dist', 'node_modules', 'package.json', 'scripts', 'web']);
    // e a reversão do ciclo inteiro: com a web guardada, volta; sem ela, para antes de parar (o inventário diz que faltou)
    rmSync(join(r.raiz, r.pastas[0], 'web'), { recursive: true, force: true });
    const rev = rodar('ciclo-reverter', [
      ...windowsFalso(TODOS),
      ...relogioFalso,
      `$env:Path = ${aspas(bin)} + ';' + $env:Path`,
      `$env:NSSM_LOG = ${aspas(join(r.caso, 'nssm-rev.log'))}`,
      '$falhou = $null',
      `try { & ${aspas(REVERTER)} -Raiz ${aspas(r.raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
      `$o = @{ falhou = $falhou; dist = [IO.File]::ReadAllText(${aspas(join(r.raiz, 'dist', 'main.js'))}); web = [IO.File]::ReadAllText(${aspas(join(r.raiz, 'web', 'index.html'))}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    expect(rev.falhou).toMatch(/esta incompleto \(falta a pasta web\)/);
    expect(rev).toMatchObject({ dist: 'v2', web: 'v2' });
    expect(linhas(join(r.caso, 'nssm-rev.log'))).toEqual([]);
  });

  comPs('a partida confere a troca do processo: o serviço que segue no MESMO processo de antes da parada reprova pelo nome', () => {
    const raiz = join(pasta, 'processo');
    escrever(join(raiz, '.env.local'), 'APP_VERSION=2.0.0\r\n');
    mkdirSync(join(raiz, 'edge'), { recursive: true });
    const r = rodar('processo', [
      ...windowsFalso(TODOS),
      'function Diga($m) { }',
      'function Svc($acao, $nome) { }',
      "$script:Servicos = @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb')",
      `$script:Raiz = ${aspas(raiz)}; $script:nodeExe = ${aspas(join(bin, 'node.cmd'))}`,
      // o sc.exe e o Get-Process de mentira: o PID de cada serviço e o início de cada processo
      '$global:pids = @{ RegemEdgeApi = 100; RegemEdgeSync = 200; RegemEdgeImpressao = 300; RegemEdgeWeb = 400 }',
      '$global:inicios = @{}; foreach ($p in 100, 200, 300, 400) { $global:inicios[$p] = [DateTime]::new(2026, 12, 7, 8, 0, 0) }',
      'function sc.exe { $n = $args[1]; if ($global:pids.ContainsKey($n)) { "        PID                : $($global:pids[$n])" } else { "[SC] OpenService FALHA 1060" } }',
      "function Get-Process { param($Id, $ErrorAction) if (-not $global:inicios.ContainsKey([int]$Id)) { throw 'sem o processo' } return [pscustomobject]@{ Id = [int]$Id; StartTime = $global:inicios[[int]$Id] } }",
      carregar(COMUM, 'Processo-DoServico'),
      // EDGE-R1-87, reteste (PDF cdf7a7e3): a parada consulta cada servico pela Consultar-Servico (presente, ausente, desconhecido)
      carregar(COMUM, 'Consultar-Servico'),
      carregar(COMUM, 'Parar-Servicos'),
      carregar(COMUM, 'Checar-Saude'),
      'Parar-Servicos',
      // a partida: Api, Impressão e Web em processos novos; o Sync no MESMO (o Windows não o parou de verdade)
      '$global:pids = @{ RegemEdgeApi = 101; RegemEdgeSync = 200; RegemEdgeImpressao = 301; RegemEdgeWeb = 401 }',
      'foreach ($p in 101, 301, 401) { $global:inicios[$p] = [DateTime]::new(2026, 12, 7, 10, 5, 0) }',
      "$mesmo = Checar-Saude 3002 '2.0.0' 5 3001",
      // o mesmo NÚMERO reaproveitado por outro processo (início diferente) é processo novo
      '$global:inicios[200] = [DateTime]::new(2026, 12, 7, 10, 5, 1)',
      "$novo = Checar-Saude 3002 '2.0.0' 5 3001",
      "Write-Output ('RESULTADO=' + (ConvertTo-Json -Compress -InputObject @{ mesmo = $mesmo; novo = $novo }))",
    ]);
    expect(r.mesmo).toMatch(/^o servico RegemEdgeSync segue no MESMO processo de antes da parada \(pid@inicio 200@\d+\) - nao reiniciou/);
    expect(r.novo).toBeNull();
  });
});

// ===================================== EDGE-R1-88 =====================================
describe('EDGE-R1-88: a saúde exige a página de entrada da web', () => {
  comPs('o cenário do auditor — /ping na 2.0.0, quatro serviços de pé e o /entrar em 500 o tempo todo: reprova e volta à 1.0.0', async () => {
    const r = await atualizarDe('web-500', { web500na: '2.0.0' });
    // antes: fase "ok" — só o /ping era consultado (duas vezes)
    expect(r).toMatchObject({ fase: 'erro', dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
    expect(r.erro).toMatch(/^Saude reprovada: a pagina de entrada da web local \(porta 3001, \/entrar\) respondeu HTTP 500 \(o esperado e 200 com a pagina\) em 150 s\.$/);
    expect(r.acao).toMatch(/voltou para a versao 1\.0\.0 e esta funcionando/);
    const consultadas = linhas(join(r.raiz, 'web-consultada.log'));
    expect(consultadas.length).toBeGreaterThan(0);
    expect(consultadas.every((p) => p === '3001')).toBe(true);
    expect(r.pastas).toEqual([expect.stringMatching(/^falhou-/)]);
  });

  comPs('a reversão usa o mesmo verificador: a versão anterior com o /entrar em 500 não termina "ok"', () => {
    const r = reverterDe('web-500', { web500na: '1.0.0' });
    expect(r).toMatchObject({ rc: 2, fase: 'erro', dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
    expect(r.erro).toMatch(/a pagina de entrada da web local \(porta 3001, \/entrar\) respondeu HTTP 500/);
  });

  // O saude-local.mjs de verdade contra uma API e uma web de mentira (HTTP) — roda também no CI.
  describe('o saude-local.mjs', () => {
    let api: Server;
    let web: Server;
    let portaApi = 0;
    let portaWeb = 0;
    let respostaWeb = { status: 500, corpo: 'erro interno' };
    const pedidosWeb: string[] = [];
    const ouvir = (s: Server) => new Promise<number>((res) => s.listen(0, '127.0.0.1', () => res((s.address() as AddressInfo).port)));
    beforeAll(async () => {
      api = createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ regem: true, versao: '2.0.0', banco: true }));
      });
      web = createServer((req, res) => {
        pedidosWeb.push(String(req.url));
        res.writeHead(respostaWeb.status, { 'content-type': 'text/html' });
        res.end(respostaWeb.corpo);
      });
      portaApi = await ouvir(api);
      portaWeb = await ouvir(web);
    });
    afterAll(async () => {
      await new Promise((r) => api.close(r));
      await new Promise((r) => web.close(r));
    });
    const saude = (...args: string[]) =>
      new Promise<{ codigo: number; saida: string }>((resolve) =>
        execFile(process.execPath, [SAUDE, ...args], { timeout: 60_000 }, (err: any, stdout) =>
          resolve({ codigo: err ? Number(err.code) : 0, saida: String(stdout).trim() }),
        ),
      );

    it('com a porta da web: 500 → sai 4 com o status; 200 com a página → 0; 200 vazia → 4', async () => {
      respostaWeb = { status: 500, corpo: 'erro interno' };
      // antes: 0 com "2.0.0" — a web não era consultada
      expect(await saude(String(portaApi), '2.0.0', String(portaWeb))).toEqual({ codigo: 4, saida: 'web-http-500' });
      expect(pedidosWeb).toContain('/entrar');
      respostaWeb = { status: 200, corpo: '<html><body>Entrar</body></html>' };
      expect(await saude(String(portaApi), '2.0.0', String(portaWeb))).toEqual({ codigo: 0, saida: '2.0.0' });
      respostaWeb = { status: 200, corpo: '   ' };
      expect(await saude(String(portaApi), '2.0.0', String(portaWeb))).toEqual({ codigo: 4, saida: 'web-vazia' });
    });

    it('a web fora do ar → 4 "web-sem-resposta"; a versão errada decide antes da web (1); sem a porta da web, como antes', async () => {
      const fechada = createServer();
      const p = await ouvir(fechada);
      await new Promise((r) => fechada.close(r));
      expect(await saude(String(portaApi), '2.0.0', String(p))).toEqual({ codigo: 4, saida: 'web-sem-resposta' });
      respostaWeb = { status: 500, corpo: 'erro interno' };
      expect(await saude(String(portaApi), '3.0.0', String(portaWeb))).toEqual({ codigo: 1, saida: '2.0.0' });
      // o atualizar.ps1 de um pacote anterior chama com dois argumentos: nada muda para ele
      expect(await saude(String(portaApi), '2.0.0')).toEqual({ codigo: 0, saida: '2.0.0' });
    });
  });
});

// ===================================== EDGE-R1-89 =====================================
describe('EDGE-R1-89: o pedido vencido não vira execução manual', () => {
  // O atualizar.ps1 INTEIRO com o pedido de verdade (logs\update-pedido.json) e o canal oferecendo a 1.2.0; o ensaio para no
  // download (o pacote não existe), como o do auditor.
  const atualizarCom = (nome: string, pedido: { versao: string; minutos: number } | null) => {
    const raiz = join(pasta, `ped-${nome}`, 'backend');
    mkdirSync(join(raiz, 'logs'), { recursive: true });
    mkdirSync(join(raiz, 'edge'), { recursive: true });
    writeFileSync(join(raiz, '.env.local'), 'APP_VERSION=1.0.0\r\nPORT=3002\r\nCLOUD_API=https://nuvem.teste/api/v1\r\n');
    const arqPedido = join(raiz, 'logs', 'update-pedido.json');
    if (pedido) {
      const em = new Date(Date.now() - pedido.minutos * 60_000).toISOString();
      writeFileSync(arqPedido, JSON.stringify({ tentativa: `tent-${nome}`, em, tipo: 'instalar', versao: pedido.versao }));
    }
    const r = rodar(`ped-${nome}`, [
      ...windowsFalso(TODOS),
      '$global:telemetria = @()',
      'function Invoke-RestMethod { param($Uri, $Headers, $TimeoutSec, $Method, $Body, $ContentType)',
      "  if (\"$Uri\" -like '*/edge/update-check*') { return [pscustomobject]@{ atualizar = $true; ultima = '1.2.0'; url = 'nao-e-um-endereco'; sha256 = 'abc' } }",
      '  $global:telemetria += , ([string]$Body); return $null }',
      '$falhou = $null',
      `try { & ${aspas(ATUALIZAR)} -Raiz ${aspas(raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
      `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
      `$log = (Get-ChildItem -LiteralPath ${aspas(join(raiz, 'logs'))} -Filter 'atualizar-*.log' | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join ''`,
      '$o = @{ falhou = $falhou; fase = $st.fase; erro = $st.erro; versao = $st.versao; tentativa = $st.tentativa; acao = $st.acaoFinal; log = $log; telemetria = (@($global:telemetria) -join "`n") }',
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    return { ...r, pedidoFicou: existsSync(arqPedido) };
  };

  comPs('o cenário do auditor — o pedido da 1.1.0 com 16 min e o canal na 1.2.0: para ANTES de baixar, a tentativa marcada como vencida', () => {
    const r = atualizarCom('vencido', { versao: '1.1.0', minutos: 16 });
    // antes: o leitor apagava o pedido, esquecia o alvo e baixava a 1.2.0 ("Nova versao: 1.2.0. Baixando o pacote...")
    expect(r.log).not.toMatch(/Nova versao: 1\.2\.0/);
    expect(r.log).not.toMatch(/Baixando o pacote/);
    expect(r.log).not.toMatch(/consultando a nuvem/);
    expect(r).toMatchObject({ fase: 'erro', versao: '1.1.0', tentativa: 'tent-vencido', pedidoFicou: false });
    expect(r.erro).toMatch(/^o pedido de instalar a versao 1\.1\.0 venceu \(feito ha 16 min; vale por 15 min\) - nada foi baixado; e preciso confirmar de novo$/);
    expect(r.acao).toMatch(/Nada foi baixado nem alterado\. Abra a tela Servidor, confira a versao e peca de novo\./);
    expect(r.telemetria).toMatch(/"tipo":"update_pedido_vencido"/);
  });

  comPs('controles: o pedido de 1 min recusa a 1.2.0 (a versão pedida); sem pedido (à mão), vale a do canal', () => {
    const recente = atualizarCom('recente', { versao: '1.1.0', minutos: 1 });
    expect(recente.erro).toMatch(/a versao pedida \(1\.1\.0\) nao e mais a que o canal oferece/);
    expect(recente.tentativa).toBe('tent-recente');
    const manual = atualizarCom('manual', null);
    expect(manual.log).toMatch(/Nova versao: 1\.2\.0\. Baixando o pacote/);
  });
});

// ===================================== EDGE-R1-98 =====================================
describe('EDGE-R1-98: a poda escolhe pela ordem da instalação, não pelo relógio', () => {
  const backup = (raiz: string, nome: string, o: { de?: string; para?: string; seq?: number; versao: string }) => {
    escrever(join(raiz, nome, 'dist', 'main.js'), `// ${o.versao}`);
    writeFileSync(join(raiz, nome, 'versao.txt'), o.versao);
    if (o.para) writeFileSync(join(raiz, nome, 'instalacao.json'), JSON.stringify({ de: o.de ?? o.versao, para: o.para, seq: o.seq }));
  };
  const podarEEscolher = (nome: string, raiz: string, preservar: string, versoes: string[]) =>
    rodar(nome, [
      'function Diga($m) { }',
      carregar(COMUM, 'Apagar-Pasta'),
      carregar(COMUM, 'Podar'),
      carregar(REVERTER, 'Chave-DaVersao'),
      carregar(REVERTER, 'Escolher-BackupDaReversao'),
      `Podar ${aspas(raiz)} 'backup-*' 2 ${aspas(join(raiz, preservar))}`,
      '$achou = @{}',
      ...versoes.map((v) => `$b = Escolher-BackupDaReversao ${aspas(raiz)} ${aspas(v)}; $achou[${aspas(v)}] = $(if ($b) { $b.Name } else { $null })`),
      "Write-Output ('RESULTADO=' + ($achou | ConvertTo-Json -Compress))",
    ]);

  comPs('o cenário do auditor — 1→2 às 03h (seq 1), 2→3 às 02h (seq 2), 3→4 à 01h (seq 3); poda de 2: ficam a 3 e a 2', () => {
    const raiz = join(pasta, 'poda-seq');
    backup(raiz, 'backup-20261207-030000', { versao: '1.0.0', para: '2.0.0', seq: 1 });
    backup(raiz, 'backup-20261207-020000', { versao: '2.0.0', para: '3.0.0', seq: 2 });
    backup(raiz, 'backup-20261207-010000', { versao: '3.0.0', para: '4.0.0', seq: 3 });
    const r = podarEEscolher('poda-seq', raiz, 'backup-20261207-010000', ['4.0.0', '3.0.0']);
    // antes: ficavam a 3 e a 1 (o das 03h) — no estado 3, "voltar uma versão" não achava a cópia
    expect(readdirSync(raiz).sort()).toEqual(['backup-20261207-010000', 'backup-20261207-020000']);
    expect(r).toEqual({ '4.0.0': 'backup-20261207-010000', '3.0.0': 'backup-20261207-020000' });
  });

  comPs('as cópias antigas sem a ordem têm a vez DEPOIS das que a têm (entre si, pelo nome)', () => {
    const raiz = join(pasta, 'poda-legado');
    backup(raiz, 'backup-20261207-050000', { versao: '0.9.0' }); // legada: sem instalacao.json, nome "mais novo"
    backup(raiz, 'backup-20261207-020000', { versao: '1.0.0', para: '2.0.0', seq: 1 });
    backup(raiz, 'backup-20261207-010000', { versao: '2.0.0', para: '3.0.0', seq: 2 });
    podarEEscolher('poda-legado', raiz, 'backup-20261207-010000', []);
    expect(readdirSync(raiz).sort()).toEqual(['backup-20261207-010000', 'backup-20261207-020000']);
    // só legadas além da preservada: pelo nome, como antes
    const raiz2 = join(pasta, 'poda-so-legado');
    backup(raiz2, 'backup-20261207-030000', { versao: '0.8.0' });
    backup(raiz2, 'backup-20261207-020000', { versao: '0.9.0' });
    backup(raiz2, 'backup-20261207-010000', { versao: '1.0.0', para: '2.0.0', seq: 1 });
    podarEEscolher('poda-so-legado', raiz2, 'backup-20261207-010000', []);
    expect(readdirSync(raiz2).sort()).toEqual(['backup-20261207-010000', 'backup-20261207-030000']);
  });
});

// ===================================== EDGE-R1-99 =====================================
describe('EDGE-R1-99: o registro do serviço de impressão que ficou pela metade é completado', () => {
  comPs('o cenário do auditor — o NSSM registra e recusa o AppParameters; na tentativa seguinte, os parâmetros que faltam são gravados', () => {
    const chave = `HKCU:\\Software\\RegemTesteEdgePdf345\\${process.pid}-${Date.now()}`;
    const raizDoTeste = 'HKCU:\\Software\\RegemTesteEdgePdf345';
    const r = rodar('impressao', [
      'try {',
      "function Diga($m) { $global:ditos += , $m }",
      '$global:ditos = @()',
      carregar(ATUALIZAR, 'Estado-DoServico'),
      carregar(ATUALIZAR, 'Garantir-ServicoImpressao'),
      `$global:chave = ${aspas(chave + '\\RegemEdgeImpressao')}`,
      '$global:registrados = @{}; $global:chamadas = @(); $global:falhaEm = $null',
      // o Windows: o serviço existe depois do "install"; antes, o Get-Service de verdade recusa (o erro de "não existe")
      'function Get-Service { param([string]$Name, $ErrorAction)',
      "  if ($global:registrados.ContainsKey($Name)) { return [pscustomobject]@{ Name = $Name; Status = 'Stopped' } }",
      "  Microsoft.PowerShell.Management\\Get-Service -Name ('RegemTesteInexistente' + (Get-Random)) -ErrorAction Stop }",
      // o NSSM: grava a configuração onde o de verdade grava (a chave do serviço) e recusa a chamada de $falhaEm
      'function NssmFalso {',
      "  $global:chamadas += , ($args -join ' ')",
      "  if ($global:falhaEm -and (($args -join ' ') -like $global:falhaEm)) { $global:LASTEXITCODE = 5; return }",
      "  $par = Join-Path $global:chave 'Parameters'",
      "  if ($args[0] -eq 'install') { $global:registrados[$args[1]] = 1; New-Item -Path $par -Force | Out-Null; New-ItemProperty -Path $par -Name Application -Value $args[2] -Force | Out-Null }",
      "  elseif ($args[0] -eq 'set' -and $args[2] -ne 'Start') { New-ItemProperty -Path $par -Name $args[2] -Value $args[3] -Force | Out-Null }",
      '  $global:LASTEXITCODE = 0 }',
      "$raizDaLoja = 'C:\\regem-edge\\backend'",
      '$res = [ordered]@{}',
      "$global:falhaEm = 'set * AppParameters *'",
      "try { $res.primeira = Garantir-ServicoImpressao 'NssmFalso' 'C:\\node\\node.exe' $raizDaLoja 'RegemEdgeImpressao' $global:chave } catch { $res.primeira = 'LANCOU: ' + $_.Exception.Message }",
      '$res.chamadas1 = @($global:chamadas); $global:chamadas = @(); $global:falhaEm = $null',
      "try { $res.segunda = Garantir-ServicoImpressao 'NssmFalso' 'C:\\node\\node.exe' $raizDaLoja 'RegemEdgeImpressao' $global:chave } catch { $res.segunda = 'LANCOU: ' + $_.Exception.Message }",
      '$res.chamadas2 = @($global:chamadas); $global:chamadas = @()',
      "$p = Get-ItemProperty -LiteralPath (Join-Path $global:chave 'Parameters')",
      '$res.appParameters = "$($p.AppParameters)"; $res.appDirectory = "$($p.AppDirectory)"; $res.application = "$($p.Application)"',
      "try { $res.terceira = Garantir-ServicoImpressao 'NssmFalso' 'C:\\node\\node.exe' $raizDaLoja 'RegemEdgeImpressao' $global:chave } catch { $res.terceira = 'LANCOU: ' + $_.Exception.Message }",
      '$res.chamadas3 = @($global:chamadas)',
      "Write-Output ('RESULTADO=' + ($res | ConvertTo-Json -Compress))",
      '} finally {',
      // a chave de teste sai sempre (e a raiz dela, se nenhum outro caso a usa)
      `  Remove-Item -LiteralPath ${aspas(chave)} -Recurse -Force -ErrorAction SilentlyContinue`,
      `  if (-not @(Get-ChildItem -LiteralPath ${aspas(raizDoTeste)} -ErrorAction SilentlyContinue).Count) { Remove-Item -LiteralPath ${aspas(raizDoTeste)} -Force -ErrorAction SilentlyContinue }`,
      '}',
    ]);
    expect(r.primeira).toMatch(/^LANCOU: nao consegui registrar o servico RegemEdgeImpressao: 'nssm set AppParameters' saiu com 5$/);
    expect(r.chamadas1).toEqual(['install RegemEdgeImpressao C:\\node\\node.exe', 'set RegemEdgeImpressao AppParameters edge\\impressao-daemon.mjs']);
    // antes: "presente", sem nenhuma chamada — AppParameters e AppDirectory vazios
    expect(r.segunda).toBe('registrado');
    expect(r.chamadas2).toEqual([
      'set RegemEdgeImpressao AppParameters edge\\impressao-daemon.mjs',
      'set RegemEdgeImpressao AppDirectory C:\\regem-edge\\backend',
      'set RegemEdgeImpressao Start SERVICE_AUTO_START',
    ]);
    expect(r).toMatchObject({ appParameters: 'edge\\impressao-daemon.mjs', appDirectory: 'C:\\regem-edge\\backend', application: 'C:\\node\\node.exe' });
    // controle: o registro completo é "presente", sem chamada nenhuma (o valor que existe nunca é trocado)
    expect(r.terceira).toBe('presente');
    expect(r.chamadas3 ?? []).toEqual([]);
  });
});

// ===================================== a forma dos scripts (roda no CI) =====================================
describe('os scripts da atualização (roda também no CI)', () => {
  it('seguem em ASCII (o PowerShell 5.1 lê sem BOM) e a saúde passa a porta da web ao saude-local.mjs', () => {
    for (const f of [REVERTER, ATUALIZAR, COMUM]) expect([...readFileSync(f, 'utf8')].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
    const comum = readFileSync(COMUM, 'utf8');
    expect(comum).toMatch(/& \$script:nodeExe \$saude \$porta \$versao \$portaWeb 2>\$null/);
    // a parada recusada não vira só um aviso: o nome fica anotado para quem chama não mover arquivo nenhum
    expect(comum).toMatch(/catch \{ Diga "\(aviso\) \$s nao parou em 45s \(estado: \$\(\$svc\.Status\)\)\."; \$script:ServicosQueNaoPararam \+= \$s \}/);
    const atu = readFileSync(ATUALIZAR, 'utf8').replace(/\r\n/g, '\n');
    const parar = atu.indexOf('  Parar-Servicos\n  # EDGE-R1-87');
    expect(parar).toBeGreaterThan(-1);
    expect(atu.indexOf('if (@($script:ServicosQueNaoPararam).Count) {', parar)).toBeLessThan(atu.indexOf('$trocou = $true', parar));
    // o pedido vencido para antes de consultar o canal
    expect(atu.indexOf('if ($script:pedidoVencido) {')).toBeLessThan(atu.indexOf('Invoke-RestMethod -Uri ("{0}/edge/update-check'));
  });
});
