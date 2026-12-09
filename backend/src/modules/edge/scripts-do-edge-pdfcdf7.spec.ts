import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ATUALIZAÇÃO E A VOLTA DO SERVIDOR DA LOJA — auditoria do edge, PDF cdf7a7e3 (09/12/2026), frente C:
// EDGE-R1-87 (reteste) — com o NSSM devolvendo erro no stop/start, o RegemEdgeSync seguindo Running e o Get-Service NULO nas
//                         duas leituras da parada, o `if ($svc)` pulava o serviço: ele contava como parado e a volta completa
//                         terminava "ok" na 1.0.0 com o Sync no processo da 2.0.0.
// Os scripts rodam INTEIROS no PowerShell 5.1 (ou as funções saem do próprio arquivo pela árvore do analisador) com o Windows, o
// NSSM, o relógio, o canal da nuvem e o download simulados — nada toca serviço, tarefa ou instalação de verdade.
// EDGE_DO_TESTE: outra pasta com os mesmos scripts (ex.: os de cdf7a7e3, para provar que o teste reprova neles).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const REVERTER = join(EDGE, 'reverter.ps1');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
const COMUM = join(EDGE, 'atualizacao-comum.ps1');
jest.setTimeout(300_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`scripts-do-edge-pdfcdf7.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;

const aspas = (s: string) => `'${s.replace(/'/g, "''")}'`;

let pasta = '';
let bin = '';
beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'regem-edge-cdf7-'));
  bin = join(pasta, 'bin');
  mkdirSync(bin, { recursive: true });
  // O "node" que a saúde chama: responde como o /ping de verdade (a versão é o APP_VERSION do .env.local da raiz) e sai como o
  // saude-local.mjs (1 = outra versão, 0 = a esperada).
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
  // O NSSM falso anota cada chamada (a ordem de parar/subir) no arquivo do caso; NSSM_FALHA_EM=<servico> devolve erro (rc 1) no
  // stop/start desse serviço — como o NSSM de verdade quando o Windows recusa (o Svc não confere o código, como antes).
  writeFileSync(join(bin, 'nssm.cmd'), '@echo %1 %2 >> "%NSSM_LOG%"\r\n@if "%2"=="%NSSM_FALHA_EM%" exit /b 1\r\n@exit /b 0\r\n');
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
  writeFileSync(roteiro, '\uFEFF' + ["$ErrorActionPreference = 'Stop'", ...linhas].join('\r\n'));
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], {
    encoding: 'utf8',
    env: { ...process.env, NSSM_FALHA_EM: 'nenhum', ...env },
  });
  const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
  if (!m) throw new Error(`o roteiro ${nome} não respondeu:\n${r.stdout}\n${r.stderr}`);
  return JSON.parse(m[1]);
};

const TODOS = { RegemEdgeApi: 'Running', RegemEdgeSync: 'Running', RegemEdgeImpressao: 'Running', RegemEdgeWeb: 'Running' };

// O Windows de mentira. `estados`: os serviços que a enumeração devolve (com o Status e o WaitForStatus que o Parar-Servicos
// chama); o WaitForStatus dos de `recusam` LANÇA (o serviço não parou no prazo). `nulos`: quantas leituras SEGUIDAS do serviço
// devolvem $null (o Windows sem resposta — o cenário do auditor). `ausentes`: o serviço não existe — o MESMO erro do cmdlet de
// verdade (NoServiceFoundForGivenName), respeitando o -ErrorAction de quem chama. `negados`: a consulta lança outro erro.
type Win = { estados?: Record<string, string>; recusam?: string[]; nulos?: Record<string, number>; ausentes?: string[]; negados?: string[] };
const lista = (xs: string[] = []) => `@(${xs.map(aspas).join(', ')})`;
const mapa = (o: Record<string, string | number> = {}) =>
  `@{ ${Object.entries(o).map(([k, v]) => `${aspas(k)} = ${typeof v === 'number' ? v : aspas(v)}`).join('; ')} }`;
const windowsFalso = (w: Win = {}) => [
  `$global:estados = ${mapa(w.estados ?? TODOS)}`,
  `$global:recusaParar = ${lista(w.recusam)}`,
  `$global:nulos = ${mapa(w.nulos)}`,
  `$global:ausentes = ${lista(w.ausentes)}`,
  `$global:negados = ${lista(w.negados)}`,
  'function Get-Service { param([string]$Name, $ErrorAction)',
  '  if ($global:nulos.ContainsKey($Name) -and $global:nulos[$Name] -gt 0) { $global:nulos[$Name] = $global:nulos[$Name] - 1; return $null }',
  "  if ($global:negados -contains $Name) { throw 'Acesso negado ao gerenciador de servicos (simulado)' }",
  "  if ($global:ausentes -contains $Name) { $ea = if ($ErrorAction) { $ErrorAction } else { 'Continue' }; return (Microsoft.PowerShell.Management\\Get-Service -Name ('RegemTesteInexistente' + (Get-Random)) -ErrorAction $ea) }",
  '  if (-not $global:estados.ContainsKey($Name)) { return $null }',
  '  $o = [pscustomobject]@{ Name = $Name; Status = $global:estados[$Name] }',
  "  $o | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value { param($a, $b) if ($global:recusaParar -contains $this.Name) { throw 'Tempo limite da operacao (simulado)' } }",
  '  return $o }',
  'function Start-Sleep { param($Seconds, $Milliseconds) }',
];
// O relógio de mentira: anda 7 s a cada leitura (os prazos de 150 s da saúde terminam sem esperar de verdade).
const relogioFalso = [
  '$global:relogio = [DateTime]::new(2026, 12, 9, 10, 0, 0)',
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
const partidas = (nssm: string[]) => nssm.filter((l) => l.startsWith('start')).map((l) => l.split(/\s+/)[1]);
const paradas = (nssm: string[]) => nssm.filter((l) => l.startsWith('stop')).map((l) => l.split(/\s+/)[1]);

// A instalação da loja na v1 e o pacote da v2 — como o atualizar.ps1 espera (os obrigatórios e a web com o next).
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

// O atualizar.ps1 INTEIRO da v1 para a v2: o canal oferece a 2.0.0 com o pacote de verdade (zip + SHA-256), servido por HTTP.
async function atualizarDe(nome: string, w: Win = {}, env: Record<string, string> = {}) {
  // O caminho LONGO: com o nome curto do Windows (C:\Users\USURIO~2), o Remove-Item do 5.1 recusa até um arquivo que existe.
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
        ...windowsFalso(w),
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
        `  dist = [IO.File]::ReadAllText(${aspas(join(raiz, 'dist', 'main.js'))}); web = [IO.File]::ReadAllText(${aspas(join(raiz, 'web', 'index.html'))}) }`,
        "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
      ],
      env,
    );
    const nssm = linhas(join(caso, 'nssm.log'));
    const pastas = readdirSync(raiz).filter((n) => /^(backup|falhou)-/.test(n)).sort();
    return { ...r, nssm, pastas, raiz, caso };
  } finally {
    srv.parar();
  }
}

// O reverter.ps1 INTEIRO numa raiz de teste: a v2 instalada (código, web com o build, APP_VERSION) e o backup da v1 associado
// à instalação da v2 (o formato atual: versao.txt + instalacao.json). `montar` acrescenta à instalação e à cópia o que o caso
// precisa ANTES do roteiro (a raiz e a pasta do backup).
type Rev = { win?: Win; env?: Record<string, string>; antes?: string[]; montar?: (raiz: string, bak: string) => void };
function reverterDe(nome: string, o: Rev = {}) {
  const caso = join(realpathSync.native(pasta), `rev-${nome}`);
  const raiz = join(caso, 'backend');
  const bak = join(raiz, 'backup-20261209-010000');
  escrever(join(raiz, 'dist', 'main.js'), 'v2');
  escrever(join(raiz, 'web', 'index.html'), 'v2');
  escrever(join(raiz, 'web', '.next', 'BUILD_ID'), 'build-v2');
  escrever(join(raiz, '.env.local'), 'APP_VERSION=2.0.0\r\nPORT=3002\r\n');
  mkdirSync(join(raiz, 'logs'), { recursive: true });
  escrever(join(bak, 'dist', 'main.js'), 'v1');
  escrever(join(bak, 'package.json'), '{"versao":"1.0.0"}');
  escrever(join(bak, 'web', 'index.html'), 'v1');
  escrever(join(bak, 'web', '.next', 'BUILD_ID'), 'build-v1');
  writeFileSync(join(bak, 'versao.txt'), '1.0.0');
  writeFileSync(join(bak, 'instalacao.json'), JSON.stringify({ de: '1.0.0', para: '2.0.0', seq: 1 }));
  if (o.montar) o.montar(raiz, bak);
  const r = rodar(
    `rev-${nome}`,
    [
      ...(o.antes ?? []),
      ...windowsFalso(o.win),
      ...relogioFalso,
      `$env:Path = ${aspas(bin)} + ';' + $env:Path`,
      `$env:NSSM_LOG = ${aspas(join(caso, 'nssm.log'))}`,
      '$falhou = $null',
      `try { & ${aspas(REVERTER)} -Raiz ${aspas(raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
      '$rc = $LASTEXITCODE',
      `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
      `$av = ([IO.File]::ReadAllLines(${aspas(join(raiz, '.env.local'))}) | Where-Object { $_ -like 'APP_VERSION=*' })`,
      `$log = (Get-ChildItem -LiteralPath ${aspas(join(raiz, 'logs'))} -Filter 'reverter-*.log' | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join ''`,
      `$o = @{ rc = $rc; falhou = $falhou; fase = $st.fase; erro = $st.erro; acao = $st.acaoFinal; app = "$av"; log = $log`,
      `  dist = [IO.File]::ReadAllText(${aspas(join(raiz, 'dist', 'main.js'))}); web = [IO.File]::ReadAllText(${aspas(join(raiz, 'web', 'index.html'))}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ],
    o.env ?? {},
  );
  const nssm = linhas(join(caso, 'nssm.log'));
  return { ...r, nssm, raiz, bak };
}

// ===================================== EDGE-R1-87 (reteste) =====================================
describe('EDGE-R1-87 (reteste): o serviço que o Windows não deixa consultar nunca conta como parado', () => {
  // O cenário do auditor: o NSSM devolve erro no stop/start do Sync, o Sync segue Running e o Get-Service devolve NULO nas duas
  // leituras da parada (a de "quem estava rodando" e a da confirmação) — depois volta a responder (Running, no mesmo processo).
  const SYNC_SEM_RESPOSTA: Win = { nulos: { RegemEdgeSync: 2 } };
  const NSSM_RECUSA_SYNC = { NSSM_FALHA_EM: 'RegemEdgeSync' };

  comPs('o cenário do auditor — a volta 2.0.0 → 1.0.0 com o Sync sem resposta nas duas leituras: nada é trocado, a 2.0.0 segue', () => {
    const r = reverterDe('sync-nulo', { win: SYNC_SEM_RESPOSTA, env: NSSM_RECUSA_SYNC });
    // antes: rc 0, fase "ok", dist e APP_VERSION da 1.0.0 — com o Sync no processo da 2.0.0 (nunca parou)
    expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.falhou).toMatch(
      /^nao deu para consultar RegemEdgeSync no Windows para confirmar a parada - a reversao foi interrompida ANTES de trocar qualquer arquivo; o servidor segue na versao 2\.0\.0\.$/,
    );
    expect(r.log).toMatch(/\(aviso\) nao deu para consultar RegemEdgeSync no Windows antes da parada \(o Windows nao devolveu o servico\) - tratado como rodando\./);
    expect(r.log).toMatch(/\(aviso\) nao deu para consultar RegemEdgeSync no Windows depois da parada \(o Windows nao devolveu o servico\) - a parada NAO esta confirmada\./);
    expect(r.log).not.toMatch(/Versao anterior restaurada/);
    expect(paradas(r.nssm)).toHaveLength(4);
    // a compensação religa o que a reversão parou e se confirmou parado; o Sync (parada não confirmada) não recebe "start"
    expect(partidas(r.nssm).sort()).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao', 'RegemEdgeWeb']);
  });

  comPs('o mesmo na atualização 1.0.0 → 2.0.0: a troca não acontece e a 1.0.0 segue no ar', async () => {
    const r = await atualizarDe('sync-nulo', SYNC_SEM_RESPOSTA, NSSM_RECUSA_SYNC);
    // antes: fase "ok" com a API na 2.0.0 e o Sync no processo da 1.0.0
    expect(r).toMatchObject({ fase: 'erro', dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
    expect(r.erro).toMatch(/RegemEdgeSync .*- a troca nao foi feita \(nenhum arquivo movido\)/);
    expect(r.log).toMatch(/\(aviso\) nao deu para consultar RegemEdgeSync no Windows depois da parada/);
    expect(r.log).not.toMatch(/Trocando o conjunto/);
    expect(partidas(r.nssm).sort()).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao', 'RegemEdgeWeb']);
    expect(r.pastas).toEqual([]);
  });

  // As funções de verdade (o arquivo comum inteiro, carregado como o script carrega) com o sc.exe e o Get-Process de mentira.
  const pararEConferir = (nome: string, w: Win, depois: string[]) => {
    const raiz = join(pasta, `unit-${nome}`);
    escrever(join(raiz, '.env.local'), 'APP_VERSION=2.0.0\r\n');
    mkdirSync(join(raiz, 'edge'), { recursive: true });
    return rodar(`unit-${nome}`, [
      `. ${aspas(COMUM)}`,
      ...windowsFalso(w),
      '$global:ditos = @()',
      'function Diga($m) { $global:ditos += , [string]$m }',
      'function Svc($acao, $nome) { }',
      `$script:Raiz = ${aspas(raiz)}; $script:nodeExe = ${aspas(join(bin, 'node.cmd'))}`,
      '$global:pids = @{ RegemEdgeApi = 100; RegemEdgeSync = 200; RegemEdgeImpressao = 300; RegemEdgeWeb = 400 }',
      '$global:inicios = @{}; foreach ($p in 100, 200, 300, 400) { $global:inicios[$p] = [DateTime]::new(2026, 12, 9, 8, 0, 0) }',
      'function sc.exe { $n = $args[1]; if ($global:pids.ContainsKey($n)) { "        PID                : $($global:pids[$n])" } else { "[SC] OpenService FALHA 1060" } }',
      "function Get-Process { param($Id, $ErrorAction) if (-not $global:inicios.ContainsKey([int]$Id)) { throw 'sem o processo' } return [pscustomobject]@{ Id = [int]$Id; StartTime = $global:inicios[[int]$Id] } }",
      'Parar-Servicos',
      '$res = [ordered]@{ parou = @($script:ServicosQueEstaOperacaoParou); naoPararam = @($script:ServicosQueNaoPararam); processos = @($script:ProcessosAntesDaParada.Keys | Sort-Object) }',
      ...depois,
      '$res.ditos = @($global:ditos)',
      "Write-Output ('RESULTADO=' + (ConvertTo-Json -Compress -Depth 4 -InputObject $res))",
    ]);
  };

  comPs('"quem estava rodando" sem resposta conta como rodando: o processo dele fica anotado e a saúde reprova o MESMO processo', () => {
    // só a 1ª leitura sem resposta; a 2ª devolve o serviço e a parada se confirma — mas o Windows não o parou de verdade: ele
    // "sobe" no MESMO processo (pid 200, mesmo início)
    const r = pararEConferir('rodando-desconhecido', { nulos: { RegemEdgeSync: 1 } }, [
      '$global:pids = @{ RegemEdgeApi = 101; RegemEdgeSync = 200; RegemEdgeImpressao = 301; RegemEdgeWeb = 401 }',
      'foreach ($p in 101, 301, 401) { $global:inicios[$p] = [DateTime]::new(2026, 12, 9, 10, 5, 0) }',
      "$res.saude = Checar-Saude 3002 '2.0.0' 5 3001",
    ]);
    // antes: o Sync fora de "quem estava rodando" e sem o processo anotado — a saúde aprovava ($null)
    expect(r.parou).toEqual(['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb']);
    expect(r.processos).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao', 'RegemEdgeSync', 'RegemEdgeWeb']);
    expect(r.naoPararam).toEqual([]);
    expect(r.saude).toMatch(/^o servico RegemEdgeSync segue no MESMO processo de antes da parada \(pid@inicio 200@\d+\) - nao reiniciou/);
  });

  comPs('o que o Windows diz que NÃO existe não trava (o RegemEdgeImpressao de um edge antigo); a consulta que lança, sim', () => {
    const ausente = pararEConferir('ausente', { ausentes: ['RegemEdgeImpressao'] }, ['$res.frase = Frase-DaParadaNaoConfirmada']);
    expect(ausente.parou).toEqual(['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeWeb']);
    expect(ausente.naoPararam).toEqual([]);
    expect(ausente.frase).toBe('');
    // a consulta que lança outro erro (acesso negado) e o serviço que não para no prazo: os dois ficam na lista, cada um com o motivo
    const misto = pararEConferir('misto', { negados: ['RegemEdgeWeb'], recusam: ['RegemEdgeApi'] }, ['$res.frase = Frase-DaParadaNaoConfirmada']);
    expect(misto.naoPararam.sort()).toEqual(['RegemEdgeApi', 'RegemEdgeWeb']);
    expect(misto.parou).toContain('RegemEdgeWeb');
    expect(misto.frase).toBe('o Windows nao parou RegemEdgeApi em 45 s e nao deu para consultar RegemEdgeWeb no Windows para confirmar a parada');
    expect(misto.ditos.join('\n')).toMatch(/nao deu para consultar RegemEdgeWeb no Windows depois da parada \(Acesso negado ao gerenciador de servicos \(simulado\)\)/);
  });

  comPs('controle: com os quatro respondendo, a volta troca e termina "ok" na 1.0.0', () => {
    expect(reverterDe('controle')).toMatchObject({ rc: 0, fase: 'ok', erro: null, dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
  });
});

// ===================================== a forma dos scripts (roda no CI) =====================================
describe('os scripts da atualização e da volta (roda também no CI)', () => {
  it('seguem em ASCII (o PowerShell 5.1 lê sem BOM)', () => {
    for (const f of [REVERTER, ATUALIZAR, COMUM]) expect([...readFileSync(f, 'utf8')].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
  });

  comPs('o PowerShell 5.1 analisa os três sem erro', () => {
    const r = rodar('analise', [
      '$erros = @{}',
      ...[REVERTER, ATUALIZAR, COMUM].map(
        (f) => `$t = $null; $e = $null; $null = [System.Management.Automation.Language.Parser]::ParseFile(${aspas(f)}, [ref]$t, [ref]$e); $erros[${aspas(f.split(/[\\/]/).pop() as string)}] = @($e).Count`,
      ),
      "Write-Output ('RESULTADO=' + ($erros | ConvertTo-Json -Compress))",
    ]);
    expect(r).toEqual({ 'reverter.ps1': 0, 'atualizar.ps1': 0, 'atualizacao-comum.ps1': 0 });
  });

  it('a parada só se confirma com o objeto do Windows: nenhum `if ($svc)` que pula o serviço sem resposta', () => {
    const comum = readFileSync(COMUM, 'utf8').replace(/\r\n/g, '\n');
    const ini = comum.indexOf('function Parar-Servicos {');
    const fim = comum.indexOf('\n}\n', ini);
    const corpo = comum.slice(ini, fim);
    expect(ini).toBeGreaterThan(-1);
    expect(corpo).not.toMatch(/if \(\$svc\)/);
    expect(corpo).not.toMatch(/Get-Service -Name \$s -ErrorAction SilentlyContinue/);
  });
});
