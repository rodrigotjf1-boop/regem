import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ATUALIZAÇÃO E A VOLTA DO SERVIDOR DA LOJA — auditoria do edge, PDF cdf7a7e3 (09/12/2026), frente C:
// EDGE-R1-87 (reteste) — com o NSSM devolvendo erro no stop/start, o RegemEdgeSync seguindo Running e o Get-Service NULO nas
//                         duas leituras da parada, o `if ($svc)` pulava o serviço: ele contava como parado e a volta completa
//                         terminava "ok" na 1.0.0 com o Sync no processo da 2.0.0.
// EDGE-R2-23            — a cópia de volta sem web\.next\static\chunks\entrar.js passava: o inventário só guardava o 1º nível
//                         da pasta web e a saúde só olhava o HTML do /entrar (200) — a volta devolvia 0 e a tela de entrada
//                         ficava quebrada (o JS dava 404).
// Os scripts rodam INTEIROS no PowerShell 5.1 (ou as funções saem do próprio arquivo pela árvore do analisador) com o Windows, o
// NSSM, o relógio, o canal da nuvem e o download simulados — nada toca serviço, tarefa ou instalação de verdade.
// EDGE_DO_TESTE: outra pasta com os mesmos scripts (ex.: os de cdf7a7e3, para provar que o teste reprova neles).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const REVERTER = join(EDGE, 'reverter.ps1');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
const COMUM = join(EDGE, 'atualizacao-comum.ps1');
const SAUDE = join(EDGE, 'saude-local.mjs');
jest.setTimeout(300_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`scripts-do-edge-pdfcdf7.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;

const aspas = (s: string) => `'${s.replace(/'/g, "''")}'`;
// Uma função do script, tirada do próprio arquivo pela árvore do analisador do PowerShell.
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
// `montar` acrescenta à instalação (raiz) e ao pacote o que o caso precisa antes de empacotar.
async function atualizarDe(nome: string, w: Win = {}, env: Record<string, string> = {}, montar?: (raiz: string, pacote: string) => void) {
  // O caminho LONGO: com o nome curto do Windows (C:\Users\USURIO~2), o Remove-Item do 5.1 recusa até um arquivo que existe.
  const caso = join(realpathSync.native(pasta), `atu-${nome}`);
  const { raiz, pacote } = montarLoja(caso);
  if (montar) montar(raiz, pacote);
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

// A web de um build do Next como a loja recebe (o standalone): o server.js, o .next com o BUILD_ID e as listas do build, o HTML
// pré-renderizado do /entrar (que referencia em /_next/static/... o que carrega — também dentro do texto do RSC, com a aspa
// escapada), a página no servidor e os estáticos. O entrar.js é o JS da página de entrada (o arquivo que o auditor tirou da
// cópia); o painel-*.js é de OUTRA página (fica fora do manifesto da entrada).
const ENTRAR_JS = ['.next', 'static', 'chunks', 'entrar.js'];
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
        '/painel/page': [`static/chunks/painel-${v}.js`],
      },
    }),
  );
  escrever(
    join(web, '.next', 'build-manifest.json'),
    JSON.stringify({ rootMainFiles: [`static/chunks/webpack-${v}.js`, `static/chunks/main-app-${v}.js`], polyfillFiles: ['static/chunks/polyfills.js'], pages: {} }),
  );
  escrever(
    join(web, '.next', 'server', 'app', 'entrar.html'),
    `<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/css/app-${v}.css"/><link rel="preload" as="script" href="/_next/static/chunks/webpack-${v}.js"/></head>` +
      `<body><script src="/_next/static/chunks/webpack-${v}.js" async=""></script><script src="/_next/static/chunks/entrar.js" async=""></script>` +
      `<script>self.__next_f.push([1,"0:[\\"/_next/static/chunks/main-app-${v}.js\\"]"])</script></body></html>`,
  );
  escrever(join(web, '.next', 'server', 'app', 'entrar', 'page.js'), `// pagina ${v}\n`);
  escrever(join(web, '.next', 'server', 'chunks', '123.js'), `// chunk ${v}\n`);
  escrever(join(web, '.next', 'server', 'webpack-runtime.js'), `// runtime ${v}\n`);
  for (const f of [`chunks/webpack-${v}.js`, 'chunks/entrar.js', `chunks/main-app-${v}.js`, 'chunks/polyfills.js', `css/app-${v}.css`, `chunks/painel-${v}.js`]) {
    escrever(join(web, '.next', 'static', ...f.split('/')), `/* ${f} ${v} */\n`);
  }
}
const sha256 = (arq: string) => createHash('sha256').update(readFileSync(arq)).digest('hex').toUpperCase();

// O inventário como um atualizar.ps1 ANTERIOR a esta correção gravava (formato 1: os nomes do 1º nível de cada pasta, o SHA-256
// de cada arquivo e o build da web — sem o manifesto da página de entrada).
function inventarioFormato1(bak: string) {
  const partes = [
    { item: 'dist', tipo: 'pasta', nomes: readdirSync(join(bak, 'dist')).sort() },
    { item: 'package.json', tipo: 'arquivo', sha256: sha256(join(bak, 'package.json')) },
    { item: 'web', tipo: 'pasta', nomes: readdirSync(join(bak, 'web')).sort() },
  ];
  writeFileSync(join(bak, 'inventario.json'), JSON.stringify({ formato: 1, partes, webBuildId: readFileSync(join(bak, 'web', '.next', 'BUILD_ID'), 'utf8').trim() }));
}

// O reverter.ps1 INTEIRO numa raiz de teste: a v2 instalada (código, web com o build, APP_VERSION) e o backup da v1 associado
// à instalação da v2 (o formato atual: versao.txt + instalacao.json). `montar` acrescenta à instalação e à cópia o que o caso
// precisa ANTES do roteiro (a raiz e a pasta do backup). `web`: as duas webs são builds do Next (webDoNext). `inventario`: o
// inventario.json da cópia — 'atual' pelo Gravar-InventarioDoBackup de VERDADE (o do atualizar.ps1, com o comum deste
// script), 'formato1' como um atualizar.ps1 anterior; sem ele, nenhum (cópia muito antiga). `depois`: o que muda na cópia
// DEPOIS do inventário (o arquivo que some ou muda).
type Rev = {
  win?: Win;
  env?: Record<string, string>;
  antes?: string[];
  montar?: (raiz: string, bak: string) => void;
  web?: boolean;
  inventario?: 'atual' | 'formato1';
  depois?: (raiz: string, bak: string) => void;
};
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
  if (o.web) {
    webDoNext(join(raiz, 'web'), 'v2');
    webDoNext(join(bak, 'web'), 'v1');
  }
  if (o.montar) o.montar(raiz, bak);
  if (o.inventario === 'atual') {
    // as partes que a troca guardaria (o laço da troca): as que o "pacote" traz e existem na pasta — aqui, a própria cópia
    rodar(`inv-${nome}`, [`. ${aspas(COMUM)}`, carregar(ATUALIZAR, 'Gravar-InventarioDoBackup'), `$null = Gravar-InventarioDoBackup ${aspas(bak)} ${aspas(bak)} ${aspas(bak)}`, "Write-Output 'RESULTADO={}'"]);
  } else if (o.inventario === 'formato1') inventarioFormato1(bak);
  if (o.depois) o.depois(raiz, bak);
  return { ...rodarReverter(nome, raiz, caso, o), raiz, bak };
}
// Roda o reverter.ps1 numa raiz já montada (também a que o atualizar.ps1 deixou). `nssmLog`: o arquivo do NSSM falso no caso.
function rodarReverter(nome: string, raiz: string, caso: string, o: Rev = {}, nssmLog = 'nssm.log') {
  const r = rodar(
    `rev-${nome}`,
    [
      ...(o.antes ?? []),
      ...windowsFalso(o.win),
      ...relogioFalso,
      `$env:Path = ${aspas(bin)} + ';' + $env:Path`,
      `$env:NSSM_LOG = ${aspas(join(caso, nssmLog))}`,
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
  return { ...r, nssm: linhas(join(caso, nssmLog)) };
}

// ===================================== EDGE-R1-87 (reteste) =====================================
describe('EDGE-R1-87 (reteste): o serviço que o Windows não deixa consultar nunca conta como parado', () => {
  // O cenário do auditor: o NSSM devolve erro no stop/start do Sync, o Sync segue Running e o Get-Service devolve NULO nas duas
  // leituras da parada (a de "quem estava rodando" e a da confirmação) — depois volta a responder (Running, no mesmo processo).
  const SYNC_SEM_RESPOSTA: Win = { nulos: { RegemEdgeSync: 2 } };
  const NSSM_RECUSA_SYNC = { NSSM_FALHA_EM: 'RegemEdgeSync' };

  // EDGE-R1-123, reaberto (PDF 6062b7b7): as duas leituras nulas agora são a de antes da parada e a 2ª consulta dela — sem o
  // estado inicial, a operação para ANTES de parar qualquer serviço (nenhum "stop", nenhum "start"). A leitura de CONFIRMAÇÃO
  // nula (o caminho de antes) segue coberta no scripts-do-edge-pdf6062.spec.ts.
  const SEM_ESTADO = 'nao deu para consultar no Windows o estado de RegemEdgeSync (o Windows nao devolveu o servico) antes da parada, tambem na 2a consulta';

  comPs('o cenário do auditor — a volta 2.0.0 → 1.0.0 com o Sync sem resposta nas duas leituras: nada é trocado, a 2.0.0 segue', () => {
    const r = reverterDe('sync-nulo', { win: SYNC_SEM_RESPOSTA, env: NSSM_RECUSA_SYNC });
    // antes: rc 0, fase "ok", dist e APP_VERSION da 1.0.0 — com o Sync no processo da 2.0.0 (nunca parou)
    expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.falhou).toBe(
      `${SEM_ESTADO} - a reversao foi interrompida ANTES de parar os servicos e de trocar qualquer arquivo; o servidor segue na versao 2.0.0.`,
    );
    expect(r.log).toMatch(/\(aviso\) nao deu para consultar RegemEdgeSync no Windows antes da parada \(o Windows nao devolveu o servico\) - consultando de novo\./);
    expect(r.log).toContain('NENHUM servico foi parado');
    expect(r.log).not.toMatch(/Versao anterior restaurada/);
    // nada parado, nada religado (o Sync sem estado conhecido nunca recebe "start")
    expect(paradas(r.nssm)).toEqual([]);
    expect(partidas(r.nssm)).toEqual([]);
  });

  comPs('o mesmo na atualização 1.0.0 → 2.0.0: a troca não acontece e a 1.0.0 segue no ar', async () => {
    const r = await atualizarDe('sync-nulo', SYNC_SEM_RESPOSTA, NSSM_RECUSA_SYNC);
    // antes: fase "ok" com a API na 2.0.0 e o Sync no processo da 1.0.0
    expect(r).toMatchObject({ fase: 'erro', dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
    // o motivo de verdade (a mesma frase do reverter): não "nao parou em 45 s", que o Windows nem devolveu o serviço
    expect(r.erro).toBe(`${SEM_ESTADO} - a atualizacao foi interrompida ANTES de parar os servicos (nenhum servico parado, nenhum arquivo movido)`);
    expect(r.acao).toMatch(new RegExp(`^A atualizacao NAO foi aplicada: ${SEM_ESTADO.replace(/[()]/g, '\\$&')}\\. Sem saber se ele estava rodando`));
    expect(r.log).toMatch(/\(aviso\) de novo nao deu para consultar no Windows o estado de RegemEdgeSync/);
    expect(r.log).not.toMatch(/Trocando o conjunto/);
    expect(partidas(r.nssm)).toEqual([]);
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
    // só a 1ª leitura sem resposta; a 2ª (desde o EDGE-R1-123 reaberto, a 2ª consulta de antes da parada) devolve o serviço
    // rodando e a parada se confirma — mas o Windows não o parou de verdade: ele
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
    // a consulta que lança outro erro (acesso negado) em TODAS as leituras: trava — desde o EDGE-R1-123 reaberto (PDF 6062b7b7),
    // ANTES de parar qualquer serviço (o estado inicial dele não se sabe nem na 2ª consulta). A consulta que lança só na
    // CONFIRMAÇÃO, junto com o serviço que não para no prazo, segue coberta no scripts-do-edge-pdf6062.spec.ts.
    const misto = pararEConferir('misto', { negados: ['RegemEdgeWeb'], recusam: ['RegemEdgeApi'] }, ['$res.frase = Frase-DaParadaNaoConfirmada']);
    expect(misto.naoPararam).toEqual(['RegemEdgeWeb']);
    expect(misto.parou).toEqual([]);
    expect(misto.frase).toBe(
      'nao deu para consultar no Windows o estado de RegemEdgeWeb (Acesso negado ao gerenciador de servicos (simulado)) antes da parada, tambem na 2a consulta',
    );
    expect(misto.ditos.join('\n')).toMatch(/NENHUM servico foi parado/);
  });

  comPs('controle: com os quatro respondendo, a volta troca e termina "ok" na 1.0.0', () => {
    expect(reverterDe('controle')).toMatchObject({ rc: 0, fase: 'ok', erro: null, dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
  });
});

// ===================================== EDGE-R2-23 =====================================
describe('EDGE-R2-23: a volta só aprova com os arquivos de que a página de entrada precisa', () => {
  const ENTRAR_REL = '.next\\static\\chunks\\entrar.js';
  const PRECISA = /falta o arquivo web\\\.next\\static\\chunks\\entrar\.js \(a pagina de entrada \/entrar precisa dele\)/;
  const REFERENCIA = /falta o arquivo web\\\.next\\static\\chunks\\entrar\.js \(a pagina de entrada \/entrar o referencia\)/;
  const ANTES_DE_PARAR = / - a reversao foi interrompida ANTES de parar os servicos e de trocar qualquer arquivo; o servidor segue na versao 2\.0\.0\./;

  comPs('o cenário do auditor — a cópia que a atualização guardou, sem web\\.next\\static\\chunks\\entrar.js: a volta para ANTES de parar e a 2.0.0 segue', async () => {
    const r = await atualizarDe('entrar-js', {}, {}, (raiz, pacote) => {
      webDoNext(join(raiz, 'web'), 'v1');
      webDoNext(join(pacote, 'web'), 'v2');
    });
    expect(r).toMatchObject({ fase: 'ok', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.pastas).toHaveLength(1);
    const bak = join(r.raiz, r.pastas[0]);
    rmSync(join(bak, 'web', ...ENTRAR_JS));
    const rev = rodarReverter('entrar-js', r.raiz, r.caso, {}, 'nssm-rev.log');
    // antes: rc 0, fase "ok", a web da 1.0.0 no lugar SEM o entrar.js (o /entrar 200, o JS dele 404)
    expect(rev).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(rev.falhou).toMatch(new RegExp(`^o backup ${r.pastas[0]} esta incompleto \\(${PRECISA.source}\\)${ANTES_DE_PARAR.source}`));
    expect(rev.nssm).toEqual([]);
    expect(existsSync(join(r.raiz, 'web', ...ENTRAR_JS))).toBe(true);
    // o manifesto da página de entrada foi no inventário que a própria atualização gravou na cópia: o caminho e o SHA-256
    const inv = JSON.parse(readFileSync(join(bak, 'inventario.json'), 'utf8'));
    const web = inv.partes.find((p: any) => p.item === 'web');
    expect(inv.formato).toBe(2);
    const shaDaV1 = createHash('sha256').update('/* chunks/entrar.js v1 */\n').digest('hex').toUpperCase();
    expect(web.arquivos.find((a: any) => a.c === ENTRAR_REL)).toEqual({ c: ENTRAR_REL, sha256: shaDaV1 });
  });

  comPs('o manifesto: os caminhos relativos e o SHA-256 do que o /entrar referencia e do necessário para servir; a conferência DEPOIS de restaurar nomeia o que falta (até 5)', () => {
    // o caminho LONGO (o Remove-Item do 5.1 recusa o nome curto C:\Users\USURIO~2)
    const dir = join(realpathSync.native(pasta), 'unit-manifesto');
    const web = join(dir, 'web');
    webDoNext(web, 'v1');
    const some = [
      ENTRAR_JS,
      ['.next', 'static', 'chunks', 'webpack-v1.js'],
      ['.next', 'static', 'chunks', 'main-app-v1.js'],
      ['.next', 'static', 'chunks', 'polyfills.js'],
      ['.next', 'static', 'css', 'app-v1.css'],
      ['.next', 'server', 'chunks', '123.js'],
      ['.next', 'server', 'app', 'entrar', 'page.js'],
    ];
    const esperados = [
      'server.js',
      '.next\\BUILD_ID',
      '.next\\app-build-manifest.json',
      '.next\\build-manifest.json',
      '.next\\server\\webpack-runtime.js',
      '.next\\server\\chunks\\123.js',
      '.next\\server\\app\\entrar.html',
      '.next\\server\\app\\entrar\\page.js',
      '.next\\static\\chunks\\webpack-v1.js',
      ENTRAR_REL,
      '.next\\static\\chunks\\main-app-v1.js',
      '.next\\static\\chunks\\polyfills.js',
      '.next\\static\\css\\app-v1.css',
    ];
    // o SHA-256 de cada um, ANTES de o roteiro apagar os sete
    const shaDe = Object.fromEntries(esperados.map((c) => [c, sha256(join(web, ...c.split('\\')))]));
    const r = rodar('unit-manifesto', [
      `. ${aspas(COMUM)}`,
      `$inv = Inventario-DasPartes ${aspas(dir)} @('web')`,
      // como o reverter.ps1 lê o inventario.json que o atualizar.ps1 gravou
      '$inv = ConvertTo-Json -InputObject $inv -Depth 6 -Compress | ConvertFrom-Json',
      '$res = [ordered]@{ formato = $inv.formato; arquivos = @($inv.partes[0].arquivos) }',
      `$res.inteiro = @(Conferir-Partes ${aspas(dir)} $inv)`,
      `Remove-Item -LiteralPath ${aspas(join(web, ...ENTRAR_JS))}`,
      `$res.semEntrar = @(Conferir-Partes ${aspas(dir)} $inv)`,
      ...some.slice(1).map((s) => `Remove-Item -LiteralPath ${aspas(join(web, ...s))}`),
      `$res.semSete = @(Conferir-Partes ${aspas(dir)} $inv)`,
      "Write-Output ('RESULTADO=' + (ConvertTo-Json -Compress -Depth 5 -InputObject $res))",
    ]);
    expect(r.formato).toBe(2);
    // antes: nenhum manifesto (o inventário guardava só "index.html", "server.js" e ".next" — o 1º nível)
    expect(r.arquivos.map((a: any) => a.c).sort()).toEqual([...esperados].sort());
    for (const a of r.arquivos) expect(a.sha256).toBe(shaDe[a.c]);
    // o JS de outra página (painel) e o index.html antigo ficam fora
    expect(r.arquivos.map((a: any) => a.c)).not.toContain('.next\\static\\chunks\\painel-v1.js');
    expect(r.inteiro).toEqual([]);
    expect(r.semEntrar).toEqual([`falta o arquivo web\\${ENTRAR_REL} (a pagina de entrada /entrar precisa dele)`]);
    expect(r.semSete).toHaveLength(6);
    expect(r.semSete[5]).toBe('e mais 2 arquivo(s) da pagina de entrada');
  });

  comPs('o arquivo que está lá mas mudou: a volta para pelo SHA-256, antes de parar', () => {
    const r = reverterDe('entrada-trocada', { web: true, inventario: 'atual', depois: (_raiz, bak) => writeFileSync(join(bak, 'web', ...ENTRAR_JS), '/* outro */\n') });
    expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.falhou).toMatch(/esta incompleto \(o arquivo web\\\.next\\static\\chunks\\entrar\.js nao confere \(SHA-256 diferente do guardado\)\)/);
    expect(r.falhou).toMatch(ANTES_DE_PARAR);
    expect(r.nssm).toEqual([]);
  });

  comPs('a cópia de um atualizar.ps1 anterior (inventário sem o manifesto, ou sem inventário): a presença vem das referências da própria web guardada', () => {
    const tira = (_raiz: string, bak: string) => rmSync(join(bak, 'web', ...ENTRAR_JS));
    for (const [nome, inventario] of [
      ['entrada-formato1', 'formato1'],
      ['entrada-sem-inventario', undefined],
    ] as const) {
      const r = reverterDe(nome, { web: true, inventario, depois: tira });
      // antes: "ok" na 1.0.0 com a web sem o entrar.js
      expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
      expect(r.falhou).toMatch(REFERENCIA);
      expect(r.falhou).toMatch(ANTES_DE_PARAR);
      expect(r.nssm).toEqual([]);
    }
  });

  comPs('DEPOIS de restaurar: a web que volta do web.tar (cópia muito antiga) sem o entrar.js desfaz a troca e a 2.0.0 segue', () => {
    const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const r = reverterDe('entrada-tar', {
      web: true,
      depois: (_raiz, bak) => {
        rmSync(join(bak, 'web', ...ENTRAR_JS));
        const t = spawnSync(tar, ['-cf', join(bak, 'web.tar'), '-C', join(bak, 'web'), '.'], { encoding: 'utf8' });
        if (t.status !== 0) throw new Error(`tar: ${t.stderr}`);
        rmSync(join(bak, 'web'), { recursive: true, force: true });
      },
    });
    // antes: "ok" — sem inventário, bastava a web ter vindo do tar
    expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.falhou).toMatch(new RegExp(`^o conjunto da versao 1\\.0\\.0 nao ficou inteiro no lugar \\(${REFERENCIA.source}\\)$`));
    expect(r.log).toMatch(/Desfazendo o que o rollback ja tinha trocado/);
    expect(existsSync(join(r.raiz, 'web', ...ENTRAR_JS))).toBe(true);
    // a troca foi desfeita: os quatro voltam a rodar (os que esta reversão parou)
    expect(partidas(r.nssm).sort()).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao', 'RegemEdgeSync', 'RegemEdgeWeb']);
  });

  comPs('controle: com a cópia inteira (manifesto conferido antes e depois), a volta troca e termina "ok" na 1.0.0', () => {
    const r = reverterDe('entrada-inteira', { web: true, inventario: 'atual' });
    expect(r).toMatchObject({ rc: 0, fase: 'ok', erro: null, dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
    expect(readFileSync(join(r.raiz, 'web', ...ENTRAR_JS), 'utf8')).toBe('/* chunks/entrar.js v1 */\n');
  });

  // A saúde de verdade (saude-local.mjs) contra uma API e uma web locais de mentira — roda também no CI (só o node).
  describe('a saúde depois de subir confere o que a página de entrada carrega', () => {
    const HTML =
      '<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/css/app.css"/></head><body>' +
      '<script src="/_next/static/chunks/webpack.js" async=""></script><script src="/_next/static/chunks/entrar.js" async=""></script></body></html>';
    const ouvir = (s: Server) => new Promise<number>((ok) => s.listen(0, '127.0.0.1', () => ok((s.address() as AddressInfo).port)));
    async function sondar(falta: string[], corta: string[]) {
      const api = createServer((req, res) => {
        if (req.url === '/api/v1/ping') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ regem: true, versao: '2.0.0', banco: true }));
        } else {
          res.writeHead(404);
          res.end();
        }
      });
      const pedidos: string[] = [];
      const web = createServer((req, res) => {
        const u = req.url || '';
        pedidos.push(u);
        if (u === '/entrar') {
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end(HTML);
        } else if (corta.includes(u)) req.socket.destroy();
        else if (u.startsWith('/_next/static/') && !falta.includes(u)) {
          res.writeHead(200);
          res.end('/* ok */');
        } else {
          res.writeHead(404);
          res.end();
        }
      });
      const [pa, pw] = [await ouvir(api), await ouvir(web)];
      try {
        const r = await new Promise<{ codigo: number | null; saida: string }>((ok) => {
          const p = spawn(process.execPath, [SAUDE, String(pa), '2.0.0', String(pw)]);
          let out = '';
          p.stdout.on('data', (c) => (out += c));
          p.on('close', (codigo) => ok({ codigo, saida: out.trim().split(/\r?\n/).pop() || '' }));
        });
        return { ...r, pedidos };
      } finally {
        api.closeAllConnections();
        web.closeAllConnections();
        api.close();
        web.close();
      }
    }

    it('o /entrar 200 com o JS dele 404: reprova pelo nome do arquivo (código 4)', async () => {
      // antes: 0 com "2.0.0" — só o HTML era conferido
      expect(await sondar(['/_next/static/chunks/entrar.js'], [])).toMatchObject({ codigo: 4, saida: 'web-recurso-404 /_next/static/chunks/entrar.js' });
    });

    it('o arquivo que derruba a conexão: reprova como sem resposta', async () => {
      expect(await sondar([], ['/_next/static/chunks/entrar.js'])).toMatchObject({ codigo: 4, saida: 'web-recurso-sem-resposta /_next/static/chunks/entrar.js' });
    });

    it('controle: tudo 200 — passa, e cada referência foi pedida uma vez', async () => {
      const r = await sondar([], []);
      expect(r).toMatchObject({ codigo: 0, saida: '2.0.0' });
      expect(r.pedidos.filter((u) => u.startsWith('/_next/')).sort()).toEqual(['/_next/static/chunks/entrar.js', '/_next/static/chunks/webpack.js', '/_next/static/css/app.css']);
    });
  });

  comPs('a frase da saúde nomeia o arquivo que a página carrega e não respondeu', () => {
    writeFileSync(join(bin, 'saude-falsa.cmd'), '@echo %SAUDE_SAIDA%\r\n@exit /b %SAUDE_RC%\r\n');
    const raiz = join(pasta, 'unit-saude');
    mkdirSync(join(raiz, 'edge'), { recursive: true });
    const frase = (saida: string) =>
      rodar(
        'unit-saude',
        [
          `. ${aspas(COMUM)}`,
          ...relogioFalso,
          'function Start-Sleep { param($Seconds, $Milliseconds) }',
          `$script:Raiz = ${aspas(raiz)}; $script:nodeExe = ${aspas(join(bin, 'saude-falsa.cmd'))}`,
          "Write-Output ('RESULTADO=' + (ConvertTo-Json -Compress -InputObject @{ f = (Checar-Saude 3002 '2.0.0' 5 3001) }))",
        ],
        { SAUDE_SAIDA: saida, SAUDE_RC: '4' },
      ).f;
    const daWeb = 'a pagina de entrada da web local (porta 3001, /entrar) respondeu, mas o arquivo /_next/static/chunks/entrar.js que ela carrega';
    // antes: "... nao respondeu em 5 s" — sem dizer que a página respondeu nem qual arquivo faltou
    expect(frase('web-recurso-404 /_next/static/chunks/entrar.js')).toBe(`${daWeb} respondeu HTTP 404 (o esperado e 200) em 5 s`);
    expect(frase('web-recurso-sem-resposta /_next/static/chunks/entrar.js')).toBe(`${daWeb} nao respondeu em 5 s`);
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
