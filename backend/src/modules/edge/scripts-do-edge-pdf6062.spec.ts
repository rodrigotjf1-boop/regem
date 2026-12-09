import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ATUALIZAÇÃO E A VOLTA DO SERVIDOR DA LOJA — auditoria do edge, PDF 6062b7b7 (09/12/2026), frente C:
// EDGE-R2-23 (reteste) — com o JS da página de entrada (web\.next\static\chunks\entrar.js) JÁ VAZIO (0 bytes) quando o
//                        inventário foi criado, o manifesto gravava o SHA-256 do vazio, a volta aceitava a cópia ("confere") e a
//                        sonda aceitava o HTTP 200 de ZERO bytes — o botão "Entrar" ficava sem ação.
// EDGE-R1-123 (reaberto) — com o RegemEdgeSync PARADO para manutenção, a web recusando a parada e SÓ a 1ª leitura do Sync sem
//                        resposta (o Get-Service nulo), o "não sei = rodando" o punha na lista de quem a operação parou e a
//                        compensação da volta recusada mandava "start" nele: o Sync terminava EM EXECUÇÃO.
// Os scripts rodam INTEIROS no PowerShell 5.1 (ou as funções saem do próprio arquivo pela árvore do analisador) com o Windows, o
// NSSM, o relógio, o canal da nuvem e o download simulados — nada toca serviço, tarefa ou instalação de verdade.
// EDGE_DO_TESTE: outra pasta com os mesmos scripts (ex.: os de 6062b7b7, para provar que o teste reprova neles).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const REVERTER = join(EDGE, 'reverter.ps1');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
const COMUM = join(EDGE, 'atualizacao-comum.ps1');
const SAUDE = join(EDGE, 'saude-local.mjs');
jest.setTimeout(300_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`scripts-do-edge-pdf6062.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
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
let longa = '';
let bin = '';
beforeAll(() => {
  // `bin` no caminho CURTO do Windows (C:\Users\USURIO~2): o cmd.exe lê o .cmd na página de código do console e o "á" de
  // "Usuário" no caminho do node falso não chegaria inteiro. Os casos no caminho LONGO (`longa`): com o nome curto, o
  // Remove-Item do 5.1 recusa até um arquivo que existe.
  pasta = mkdtempSync(join(tmpdir(), 'regem-edge-6062-'));
  longa = realpathSync.native(pasta);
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
  // O NSSM falso anota cada chamada (a ordem de parar/subir) no arquivo do caso.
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
  writeFileSync(roteiro, '\uFEFF' + ["$ErrorActionPreference = 'Stop'", ...linhas].join('\r\n'));
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], { encoding: 'utf8', env: { ...process.env, ...env } });
  const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
  if (!m) throw new Error(`o roteiro ${nome} não respondeu:\n${r.stdout}\n${r.stderr}`);
  return JSON.parse(m[1]);
};

const TODOS = { RegemEdgeApi: 'Running', RegemEdgeSync: 'Running', RegemEdgeImpressao: 'Running', RegemEdgeWeb: 'Running' };

// O Windows de mentira. `estados`: os serviços que a enumeração devolve (com o Status e o WaitForStatus que o Parar-Servicos
// chama); o WaitForStatus dos de `recusam` LANÇA (o serviço não parou no prazo). `leituras`: o que as PRIMEIRAS leituras de um
// serviço devolvem, uma por chamada do Get-Service, em ordem — null = o Windows sem resposta (nulo), 'negado' = a consulta lança
// outro erro, um texto = o objeto com esse Status; esgotada a lista, vale `estados`.
type Win = { estados?: Record<string, string>; recusam?: string[]; leituras?: Record<string, (string | null)[]> };
const lista = (xs: string[] = []) => `@(${xs.map(aspas).join(', ')})`;
const windowsFalso = (w: Win = {}) => [
  `$global:estados = @{ ${Object.entries(w.estados ?? TODOS).map(([k, v]) => `${aspas(k)} = ${aspas(v)}`).join('; ')} }`,
  `$global:recusaParar = ${lista(w.recusam)}`,
  '$global:leituras = @{}',
  ...Object.entries(w.leituras ?? {}).map(
    ([k, xs]) => `$global:leituras[${aspas(k)}] = [System.Collections.ArrayList]@(${xs.map((x) => (x === null ? "'(nulo)'" : aspas(x))).join(', ')})`,
  ),
  '$global:consultas = [System.Collections.ArrayList]@()',
  'function Get-Service { param([string]$Name, $ErrorAction)',
  '  [void]$global:consultas.Add($Name)',
  '  $st = $null',
  '  if ($global:leituras.ContainsKey($Name) -and $global:leituras[$Name].Count) { $st = [string]$global:leituras[$Name][0]; $global:leituras[$Name].RemoveAt(0) }',
  "  if ($st -eq '(nulo)') { return $null }",
  "  if ($st -eq 'negado') { throw 'Acesso negado ao gerenciador de servicos (simulado)' }",
  '  if (-not $st) { if (-not $global:estados.ContainsKey($Name)) { return $null }; $st = $global:estados[$Name] }',
  '  $o = [pscustomobject]@{ Name = $Name; Status = $st }',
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

// A web de um build do Next como a loja recebe (o standalone): o server.js, o .next com o BUILD_ID e as listas do build, o HTML
// pré-renderizado do /entrar (que referencia em /_next/static/... o que carrega), a página no servidor e os estáticos. O
// entrar.js é o JS da página de entrada (o que o auditor deixou VAZIO); 50 bytes, como o íntegro do teste do botão.
const ENTRAR_JS = ['.next', 'static', 'chunks', 'entrar.js'];
const ENTRAR_REL = '.next\\static\\chunks\\entrar.js';
const JS_INTEIRO = 'document.querySelector("form").onsubmit=entrar;\n'; // 50 bytes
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
  escrever(join(web, ...ENTRAR_JS), JS_INTEIRO);
}

// A instalação da loja na v1 (a web do Next) e o pacote da v2 — como o atualizar.ps1 espera.
function montarLoja(caso: string) {
  const raiz = join(caso, 'backend');
  escrever(join(raiz, 'dist', 'main.js'), 'v1');
  escrever(join(raiz, 'node_modules', 'pg', 'package.json'), '{"v":1}');
  escrever(join(raiz, 'package.json'), '{"versao":"1.0.0"}');
  escrever(join(raiz, 'scripts', 'apply-all-local.mjs'), 'process.exit(0);\n');
  escrever(join(raiz, 'edge', 'saude-local.mjs'), '// v1\n');
  escrever(join(raiz, '.env.local'), 'APP_VERSION=1.0.0\r\nPORT=3002\r\nCLOUD_API=https://nuvem.teste/api/v1\r\n');
  mkdirSync(join(raiz, 'logs'), { recursive: true });
  webDoNext(join(raiz, 'web'), 'v1');
  const pacote = join(caso, 'pacote');
  escrever(join(pacote, 'dist', 'main.js'), 'v2');
  escrever(join(pacote, 'web', 'node_modules', 'next', 'package.json'), '{}');
  escrever(join(pacote, 'node_modules', 'pg', 'package.json'), '{"v":2}');
  escrever(join(pacote, 'package.json'), '{"versao":"2.0.0"}');
  escrever(join(pacote, 'scripts', 'apply-all-local.mjs'), 'process.exit(0);\n');
  escrever(join(pacote, 'edge', 'saude-local.mjs'), '// v2\n');
  webDoNext(join(pacote, 'web'), 'v2');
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
// `montar` muda a instalação (raiz) e o pacote antes de empacotar.
async function atualizarDe(nome: string, w: Win = {}, montar?: (raiz: string, pacote: string) => void) {
  const caso = join(longa, `atu-${nome}`);
  const { raiz, pacote } = montarLoja(caso);
  if (montar) montar(raiz, pacote);
  const zip = join(caso, 'pacote.zip');
  const srv = await servirPacote(zip);
  try {
    const r = rodar(`atu-${nome}`, [
      // o pacote primeiro, antes dos substitutos (o módulo do Compress-Archive veria o Get-Date de mentira)
      `Compress-Archive -Path (Join-Path ${aspas(pacote)} '*') -DestinationPath ${aspas(zip)} -Force`,
      `$sha = (Get-FileHash -LiteralPath ${aspas(zip)} -Algorithm SHA256).Hash.ToLower()`,
      ...windowsFalso(w),
      ...relogioFalso,
      ...tarefasFalsas,
      `$env:Path = ${aspas(bin)} + ';' + $env:Path`,
      `$env:NSSM_LOG = ${aspas(join(caso, 'nssm.log'))}`,
      `$global:info = [pscustomobject]@{ atualizar = $true; ultima = '2.0.0'; url = 'http://127.0.0.1:${srv.porta}/pacote.zip'; sha256 = $sha }`,
      'function Invoke-RestMethod { param($Uri, $Headers, $TimeoutSec, $Method, $Body, $ContentType)',
      "  if (\"$Uri\" -like '*/edge/update-check*') { return $global:info }",
      '  return $null }',
      '$falhou = $null',
      `try { & ${aspas(ATUALIZAR)} -Raiz ${aspas(raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
      `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
      `$av = ([IO.File]::ReadAllLines(${aspas(join(raiz, '.env.local'))}) | Where-Object { $_ -like 'APP_VERSION=*' })`,
      `$log = (Get-ChildItem -LiteralPath ${aspas(join(raiz, 'logs'))} -Filter 'atualizar-*.log' | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join ''`,
      `$o = @{ falhou = $falhou; fase = $st.fase; erro = $st.erro; acao = $st.acaoFinal; app = "$av"; log = $log`,
      `  dist = [IO.File]::ReadAllText(${aspas(join(raiz, 'dist', 'main.js'))}); web = [IO.File]::ReadAllText(${aspas(join(raiz, 'web', 'index.html'))}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    const nssm = linhas(join(caso, 'nssm.log'));
    const pastas = readdirSync(raiz).filter((n) => /^(backup|falhou)-/.test(n)).sort();
    return { ...r, nssm, pastas, raiz, caso };
  } finally {
    srv.parar();
  }
}

// O reverter.ps1 INTEIRO numa raiz de teste: a v2 instalada (código, a web do Next, APP_VERSION) e o backup da v1 associado à
// instalação da v2 (versao.txt + instalacao.json), a web da cópia também do Next. `inventario`: 'atual' pelo
// Gravar-InventarioDoBackup de VERDADE (o do atualizar.ps1, com o comum deste script), 'formato1' como um atualizar.ps1 anterior
// ao manifesto; sem ele, nenhum. `antesDoInventario`/`depois`: o que muda na cópia antes e depois do inventário.
type Rev = {
  win?: Win;
  semWeb?: boolean;
  inventario?: 'atual' | 'formato1';
  antesDoInventario?: (raiz: string, bak: string) => void;
  depois?: (raiz: string, bak: string) => void;
};
function reverterDe(nome: string, o: Rev = {}) {
  const caso = join(longa, `rev-${nome}`);
  const raiz = join(caso, 'backend');
  const bak = join(raiz, 'backup-20261209-010000');
  escrever(join(raiz, 'dist', 'main.js'), 'v2');
  escrever(join(raiz, '.env.local'), 'APP_VERSION=2.0.0\r\nPORT=3002\r\n');
  mkdirSync(join(raiz, 'logs'), { recursive: true });
  escrever(join(bak, 'dist', 'main.js'), 'v1');
  escrever(join(bak, 'package.json'), '{"versao":"1.0.0"}');
  writeFileSync(join(bak, 'versao.txt'), '1.0.0');
  writeFileSync(join(bak, 'instalacao.json'), JSON.stringify({ de: '1.0.0', para: '2.0.0', seq: 1 }));
  if (o.semWeb) {
    escrever(join(raiz, 'web', 'index.html'), 'v2');
    escrever(join(bak, 'web', 'index.html'), 'v1');
  } else {
    webDoNext(join(raiz, 'web'), 'v2');
    webDoNext(join(bak, 'web'), 'v1');
  }
  if (o.antesDoInventario) o.antesDoInventario(raiz, bak);
  if (o.inventario === 'atual') {
    rodar(`inv-${nome}`, [
      `. ${aspas(COMUM)}`,
      carregar(ATUALIZAR, 'Gravar-InventarioDoBackup'),
      `$null = Gravar-InventarioDoBackup ${aspas(bak)} ${aspas(bak)} ${aspas(bak)}`,
      "Write-Output 'RESULTADO={}'",
    ]);
  } else if (o.inventario === 'formato1') {
    const partes = [
      { item: 'dist', tipo: 'pasta', nomes: readdirSync(join(bak, 'dist')).sort() },
      { item: 'web', tipo: 'pasta', nomes: readdirSync(join(bak, 'web')).sort() },
    ];
    writeFileSync(join(bak, 'inventario.json'), JSON.stringify({ formato: 1, partes, webBuildId: 'build-v1' }));
  }
  if (o.depois) o.depois(raiz, bak);
  return { ...rodarReverter(nome, raiz, caso, o), raiz, bak };
}
// Roda o reverter.ps1 numa raiz já montada (também a que o atualizar.ps1 deixou). `nssmLog`: o arquivo do NSSM falso no caso.
function rodarReverter(nome: string, raiz: string, caso: string, o: Rev = {}, nssmLog = 'nssm.log') {
  const r = rodar(`rev-${nome}`, [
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
  ]);
  return { ...r, nssm: linhas(join(caso, nssmLog)) };
}

const ANTES_DE_PARAR = / - a reversao foi interrompida ANTES de parar os servicos e de trocar qualquer arquivo; o servidor segue na versao 2\.0\.0\./;

// ===================================== EDGE-R2-23 (reteste) =====================================
describe('EDGE-R2-23 (reteste): a cópia com o JS da página de entrada VAZIO não serve para voltar', () => {
  const VAZIO = `o arquivo web\\${ENTRAR_REL} esta vazio (0 bytes) (a pagina de entrada /entrar precisa dele com conteudo)`;
  const re = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  comPs('o cenário do auditor — o entrar.js já VAZIO quando a atualização guardou a cópia: a volta para ANTES de parar e a 2.0.0 segue', async () => {
    const r = await atualizarDe('entrar-vazio', {}, (raiz) => writeFileSync(join(raiz, 'web', ...ENTRAR_JS), ''));
    // a atualização segue (ela troca justamente a versão quebrada) e diz no log que a cópia não serve para voltar
    expect(r).toMatchObject({ fase: 'ok', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.pastas).toHaveLength(1);
    expect(r.log).toContain(`(aviso) a copia da versao atual em ${r.pastas[0]} NAO serve para voltar: ${VAZIO}.`);
    const bak = join(r.raiz, r.pastas[0]);
    // o inventário registra a cópia como NÃO recuperável, com o nome do arquivo (o SHA-256 do vazio continua no manifesto)
    const inv = JSON.parse(readFileSync(join(bak, 'inventario.json'), 'utf8'));
    expect(inv).toMatchObject({ formato: 2, recuperavel: false, naoRecuperavel: [VAZIO] });
    const rev = rodarReverter('entrar-vazio', r.raiz, r.caso, {}, 'nssm-rev.log');
    // antes: rc 0, fase "ok", a web da 1.0.0 no lugar com o entrar.js de 0 bytes (o botão "Entrar" sem ação)
    expect(rev).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(rev.falhou).toMatch(new RegExp(`^o backup ${r.pastas[0]} esta incompleto \\(${re(VAZIO)}\\)${ANTES_DE_PARAR.source} Fale com o suporte\\.$`));
    expect(rev.nssm).toEqual([]);
    expect(readFileSync(join(r.raiz, 'web', ...ENTRAR_JS), 'utf8')).toBe(JS_INTEIRO);
  });

  // As funções de verdade (o arquivo comum inteiro) sobre uma web do Next: o inventário e a conferência da cópia.
  const conferir = (nome: string, mexer: string[]) => {
    const dir = join(pasta, `unit-${nome}`);
    const web = join(dir, 'web');
    webDoNext(web, 'v1');
    return rodar(`unit-${nome}`, [
      `. ${aspas(COMUM)}`,
      ...mexer,
      `$inv = Inventario-DasPartes ${aspas(dir)} @('web')`,
      // como o reverter.ps1 lê o inventario.json que o atualizar.ps1 gravou
      '$inv = ConvertTo-Json -InputObject $inv -Depth 6 -Compress | ConvertFrom-Json',
      `$res = [ordered]@{ recuperavel = $inv.recuperavel; naoRecuperavel = @($inv.naoRecuperavel); faltas = @(Conferir-Partes ${aspas(dir)} $inv) }`,
      "Write-Output ('RESULTADO=' + (ConvertTo-Json -Compress -Depth 5 -InputObject $res))",
    ]);
  };
  const arq = (nome: string, ...p: string[]) => aspas(join(pasta, `unit-${nome}`, 'web', ...p));
  const grava = (nome: string, p: string[], bytes: string) => `[IO.File]::WriteAllBytes(${arq(nome, ...p)}, [byte[]]@(${bytes}))`;

  comPs('a mesma régua no inventário e na conferência: vazio, só espaços (com o BOM) e HTML no lugar do JS — um motivo por arquivo, com o nome', () => {
    const vazio = conferir('vazio', [grava('vazio', ENTRAR_JS, '')]);
    expect(vazio).toEqual({ recuperavel: false, naoRecuperavel: [VAZIO], faltas: [VAZIO] });
    const espacos = conferir('espacos', [grava('espacos', ENTRAR_JS, '0xEF, 0xBB, 0xBF, 32, 13, 10, 9, 32')]);
    expect(espacos.faltas).toEqual([`o arquivo web\\${ENTRAR_REL} esta so com espacos (8 bytes) (a pagina de entrada /entrar precisa dele com conteudo)`]);
    expect(espacos.recuperavel).toBe(false);
    const html = conferir('html', [`[IO.File]::WriteAllText(${arq('html', ...ENTRAR_JS)}, "  <!DOCTYPE html><html><body>404</body></html>")`]);
    expect(html.faltas).toEqual([`o arquivo web\\${ENTRAR_REL} esta com uma pagina HTML no lugar do script (a pagina de entrada /entrar precisa dele com conteudo)`]);
    // o HTML pré-renderizado do /entrar vazio também (a página sem nada para mostrar)
    const pagina = conferir('pagina', [grava('pagina', ['.next', 'server', 'app', 'entrar.html'], '')]);
    expect(pagina.faltas).toContain('o arquivo web\\.next\\server\\app\\entrar.html esta vazio (0 bytes) (a pagina de entrada /entrar precisa dele com conteudo)');
  });

  comPs('a cópia registrada como NÃO recuperável não volta nem com o arquivo trocado depois: o motivo do registro vai junto', () => {
    const r = conferir('trocado', [
      grava('trocado', ENTRAR_JS, ''),
      `$inv0 = Inventario-DasPartes ${aspas(join(pasta, 'unit-trocado'))} @('web')`,
      `[IO.File]::WriteAllText(${arq('trocado', ...ENTRAR_JS)}, 'alert(1);')`,
      // o inventário é o de ANTES da troca do arquivo
      'function Inventario-DasPartes { return $inv0 }',
    ]);
    expect(r.faltas).toEqual([
      `o arquivo web\\${ENTRAR_REL} nao confere (SHA-256 diferente do guardado)`,
      `${VAZIO} (ja estava assim quando a copia foi guardada)`,
    ]);
  });

  comPs('controles: o JS íntegro de 50 bytes e o CSS sem regra nenhuma (fica só com a presença e o SHA-256) — a cópia é recuperável', () => {
    expect(conferir('inteira', [])).toEqual({ recuperavel: true, naoRecuperavel: [], faltas: [] });
    expect(conferir('css-vazio', [grava('css-vazio', ['.next', 'static', 'css', 'app-v1.css'], '')])).toEqual({ recuperavel: true, naoRecuperavel: [], faltas: [] });
  });

  comPs('a cópia de um atualizar.ps1 anterior (inventário sem o manifesto, ou sem inventário) com o entrar.js vazio: para ANTES de parar', () => {
    for (const [nome, inventario] of [
      ['vazio-formato1', 'formato1'],
      ['vazio-sem-inventario', undefined],
    ] as const) {
      const r = reverterDe(nome, { inventario, depois: (_raiz, bak) => writeFileSync(join(bak, 'web', ...ENTRAR_JS), '') });
      // antes: "ok" na 1.0.0 com o entrar.js de 0 bytes
      expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
      expect(r.falhou).toContain(VAZIO);
      expect(r.falhou).toMatch(ANTES_DE_PARAR);
      expect(r.nssm).toEqual([]);
    }
  });

  comPs('DEPOIS de restaurar: a web que volta do web.tar (cópia muito antiga) com o entrar.js vazio desfaz a troca e a 2.0.0 segue', () => {
    const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const r = reverterDe('vazio-tar', {
      depois: (_raiz, bak) => {
        writeFileSync(join(bak, 'web', ...ENTRAR_JS), '');
        const t = spawnSync(tar, ['-cf', join(bak, 'web.tar'), '-C', join(bak, 'web'), '.'], { encoding: 'utf8' });
        if (t.status !== 0) throw new Error(`tar: ${t.stderr}`);
        rmSync(join(bak, 'web'), { recursive: true, force: true });
      },
    });
    // antes: "ok" — o entrar.js existia (0 bytes)
    expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.falhou).toBe(`o conjunto da versao 1.0.0 nao ficou inteiro no lugar (${VAZIO})`);
    expect(r.log).toMatch(/Desfazendo o que o rollback ja tinha trocado/);
    expect(readFileSync(join(r.raiz, 'web', ...ENTRAR_JS), 'utf8')).toBe(JS_INTEIRO);
  });

  comPs('controle: com a cópia inteira (o manifesto conferido antes e depois), a volta troca e termina "ok" na 1.0.0', () => {
    const r = reverterDe('inteira', { inventario: 'atual' });
    expect(r).toMatchObject({ rc: 0, fase: 'ok', erro: null, dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
  });

  // A saúde de verdade (saude-local.mjs) contra uma API e uma web locais de mentira — roda também no CI (só o node).
  describe('a sonda depois de subir: o JS que a página de entrada carrega tem de vir com conteúdo', () => {
    const HTML =
      '<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/css/app.css"/></head><body>' +
      '<script src="/_next/static/chunks/webpack.js" async=""></script><script src="/_next/static/chunks/entrar.js?v=2" async=""></script></body></html>';
    const ouvir = (s: Server) => new Promise<number>((ok) => s.listen(0, '127.0.0.1', () => ok((s.address() as AddressInfo).port)));
    async function sondar(corpos: Record<string, string>) {
      const api = createServer((req, res) => {
        if (req.url === '/api/v1/ping') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ regem: true, versao: '2.0.0', banco: true }));
        } else {
          res.writeHead(404);
          res.end();
        }
      });
      const web = createServer((req, res) => {
        const u = req.url || '';
        if (u === '/entrar') {
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end(HTML);
        } else if (u.startsWith('/_next/static/')) {
          const corpo = u in corpos ? corpos[u] : '/* ok */';
          res.writeHead(200, { 'content-length': Buffer.byteLength(corpo) });
          res.end(corpo);
        } else {
          res.writeHead(404);
          res.end();
        }
      });
      const [pa, pw] = [await ouvir(api), await ouvir(web)];
      try {
        return await new Promise<{ codigo: number | null; saida: string }>((ok) => {
          const p = spawn(process.execPath, [SAUDE, String(pa), '2.0.0', String(pw)]);
          let out = '';
          p.stdout.on('data', (c) => (out += c));
          p.on('close', (codigo) => ok({ codigo, saida: out.trim().split(/\r?\n/).pop() || '' }));
        });
      } finally {
        api.closeAllConnections();
        web.closeAllConnections();
        api.close();
        web.close();
      }
    }
    const JS = '/_next/static/chunks/entrar.js?v=2';

    it('o cenário do auditor — o entrar.js responde 200 com ZERO bytes: reprova pelo nome (código 4)', async () => {
      // antes: 0 com "2.0.0" — só o status era conferido
      expect(await sondar({ [JS]: '' })).toEqual({ codigo: 4, saida: `web-recurso-vazio ${JS}` });
    });

    it('só espaços (com o BOM) também é vazio; o HTML no lugar do script reprova como "html"', async () => {
      expect(await sondar({ [JS]: '\uFEFF \r\n\t ' })).toEqual({ codigo: 4, saida: `web-recurso-vazio ${JS}` });
      expect(await sondar({ [JS]: '\n<!DOCTYPE html><html><body>nao achei</body></html>' })).toEqual({ codigo: 4, saida: `web-recurso-html ${JS}` });
    });

    it('controles: o JS íntegro de 50 bytes passa; o CSS sem regra nenhuma fica só com o 200', async () => {
      expect(await sondar({ [JS]: JS_INTEIRO })).toEqual({ codigo: 0, saida: '2.0.0' });
      expect(await sondar({ '/_next/static/css/app.css': '' })).toEqual({ codigo: 0, saida: '2.0.0' });
    });
  });

  comPs('a frase da saúde nomeia o JS que veio vazio (ou com HTML no lugar)', () => {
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
    // antes: "... nao respondeu em 5 s" — sem dizer que o arquivo veio vazio
    expect(frase('web-recurso-vazio /_next/static/chunks/entrar.js')).toBe(`${daWeb} veio VAZIO (HTTP 200 sem conteudo) em 5 s`);
    expect(frase('web-recurso-html /_next/static/chunks/entrar.js')).toBe(`${daWeb} veio com uma pagina HTML no lugar do script em 5 s`);
  });
});

// ===================================== EDGE-R1-123 (reaberto) =====================================
describe('EDGE-R1-123 (reaberto): o serviço sem estado inicial conhecido nunca recebe "start" da compensação', () => {
  // O cenário do auditor: o Sync PARADO para manutenção, a web que o Windows não para no prazo e SÓ a 1ª leitura do Sync sem
  // resposta (nula) — a 2ª já responde "Stopped".
  const SYNC_PARADO = { ...TODOS, RegemEdgeSync: 'Stopped' };
  const AUDITOR: Win = { estados: SYNC_PARADO, recusam: ['RegemEdgeWeb'], leituras: { RegemEdgeSync: [null] } };
  // Inconclusivo: as DUAS leituras de antes da parada sem resposta.
  const DUAS_NULAS: Win = { estados: SYNC_PARADO, recusam: ['RegemEdgeWeb'], leituras: { RegemEdgeSync: [null, null] } };
  const SEM_ESTADO = 'nao deu para consultar no Windows o estado de RegemEdgeSync (o Windows nao devolveu o servico) antes da parada, tambem na 2a consulta';

  comPs('o cenário do auditor na volta: consulta de novo, o Sync parado fica parado — a compensação religa só a API e a impressão', () => {
    const r = reverterDe('sync-manutencao', { inventario: 'atual', win: AUDITOR });
    expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.falhou).toBe('o Windows nao parou RegemEdgeWeb em 45 s - a reversao foi interrompida ANTES de trocar qualquer arquivo; o servidor segue na versao 2.0.0.');
    // antes: ['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao'] — o Sync da manutenção terminava EM EXECUÇÃO
    expect(partidas(r.nssm)).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao']);
    expect(r.log).toContain('(aviso) nao deu para consultar RegemEdgeSync no Windows antes da parada (o Windows nao devolveu o servico) - consultando de novo.');
    expect(r.log).toContain('Religando so o que esta operacao parou: RegemEdgeApi, RegemEdgeImpressao.');
  });

  comPs('o mesmo na atualização: a troca não acontece e o Sync parado fica parado', async () => {
    const r = await atualizarDe('sync-manutencao', AUDITOR);
    expect(r).toMatchObject({ fase: 'erro', dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
    expect(r.erro).toBe('o Windows nao parou RegemEdgeWeb em 45 s - a troca nao foi feita (nenhum arquivo movido)');
    expect(r.pastas).toEqual([]);
    // antes: com o RegemEdgeSync
    expect(partidas(r.nssm)).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao']);
  });

  comPs('inconclusivo também na 2ª consulta: a volta para ANTES de parar qualquer serviço — nenhum "stop", nenhum "start"', () => {
    for (const [nome, leituras, motivo] of [
      ['sync-sem-estado', [null, null], 'o Windows nao devolveu o servico'],
      ['sync-negado', ['negado', 'negado'], 'Acesso negado ao gerenciador de servicos (simulado)'],
    ] as const) {
      const r = reverterDe(nome, { inventario: 'atual', win: { ...DUAS_NULAS, leituras: { RegemEdgeSync: [...leituras] } } });
      expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
      expect(r.falhou).toBe(
        `nao deu para consultar no Windows o estado de RegemEdgeSync (${motivo}) antes da parada, tambem na 2a consulta - ` +
          'a reversao foi interrompida ANTES de parar os servicos e de trocar qualquer arquivo; o servidor segue na versao 2.0.0.',
      );
      expect(r.log).toContain('NENHUM servico foi parado');
      expect(r.log).toContain('Nenhum servico a religar');
      // antes: os quatro "stop" e a compensação religando a API e a impressão (o "não sei" entrava como rodando)
      expect(r.nssm).toEqual([]);
    }
  });

  comPs('inconclusivo também na 2ª consulta na atualização: para ANTES de parar, a 1.0.0 segue e a tela diz o porquê', async () => {
    const r = await atualizarDe('sync-sem-estado', DUAS_NULAS);
    expect(r).toMatchObject({ fase: 'erro', dist: 'v1', web: 'v1', app: 'APP_VERSION=1.0.0' });
    expect(r.erro).toBe(`${SEM_ESTADO} - a atualizacao foi interrompida ANTES de parar os servicos (nenhum servico parado, nenhum arquivo movido)`);
    expect(r.acao).toBe(
      `A atualizacao NAO foi aplicada: ${SEM_ESTADO}. Sem saber se ele estava rodando, nenhum servico foi parado e nada foi alterado: ` +
        'o servidor segue na versao 1.0.0. Tente de novo; se persistir, reinicie o computador e fale com o suporte.',
    );
    expect(r.log).not.toMatch(/Trocando o conjunto/);
    expect(r.pastas).toEqual([]);
    expect(paradas(r.nssm)).toEqual([]);
    expect(partidas(r.nssm)).toEqual([]);
  });

  // O Parar-Servicos de verdade (o arquivo comum inteiro) com o sc.exe de mentira.
  const parar = (nome: string, w: Win, antes: string[] = [], depois: string[] = []) =>
    rodar(`r123-${nome}`, [
      `. ${aspas(COMUM)}`,
      ...windowsFalso(w),
      '$global:ditos = @()',
      'function Diga($m) { $global:ditos += , [string]$m }',
      'function Svc($acao, $nome) { }',
      'function sc.exe { "[SC] OpenService FALHA 1060" }',
      ...antes,
      'Parar-Servicos',
      ...depois,
      '$res = [ordered]@{ parou = @($script:ServicosQueEstaOperacaoParou); naoPararam = @($script:ServicosQueNaoPararam)',
      '  semEstado = @($script:ServicosSemEstadoInicial); frase = (Frase-DaParadaNaoConfirmada); ditos = @($global:ditos); consultas = @($global:consultas) }',
      "Write-Output ('RESULTADO=' + (ConvertTo-Json -Compress -Depth 4 -InputObject $res))",
    ]);

  comPs('a 2ª consulta decide: "Running" entra na compensação (confirmado em execução); "Stopped" fica de fora', () => {
    const parado = parar('parado', { estados: SYNC_PARADO, leituras: { RegemEdgeSync: [null] } });
    // antes: o Sync na lista (o "não sei" tratado como rodando)
    expect(parado.parou).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao', 'RegemEdgeWeb']);
    expect(parado).toMatchObject({ naoPararam: [], semEstado: [] });
    // a leitura de antes da parada foi repetida, e só a do Sync
    expect(parado.consultas.filter((c: string) => c === 'RegemEdgeSync')).toHaveLength(3);
    expect(parado.consultas.filter((c: string) => c === 'RegemEdgeApi')).toHaveLength(2);
    const rodando = parar('rodando', { leituras: { RegemEdgeSync: [null, 'Running'] } });
    expect(rodando).toMatchObject({ parou: ['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb'], naoPararam: [], semEstado: [], frase: '' });
  });

  comPs('nas paradas SEGUINTES da operação (o desfazer), o "não sei" é parado e conferido e a lista da compensação não muda', () => {
    const r = parar(
      'desfazer',
      { leituras: { RegemEdgeSync: [null, null] } },
      ["$script:ServicosQueEstaOperacaoParou = @('RegemEdgeApi', 'RegemEdgeImpressao', 'RegemEdgeWeb')"],
    );
    expect(r).toMatchObject({ parou: ['RegemEdgeApi', 'RegemEdgeImpressao', 'RegemEdgeWeb'], naoPararam: [], semEstado: [], frase: '' });
    expect(r.ditos.join('\n')).toContain('de novo nao deu para consultar RegemEdgeSync no Windows antes da parada (o Windows nao devolveu o servico) - parado e conferido mesmo assim');
  });

  comPs('controle (EDGE-R1-87): a leitura de CONFIRMAÇÃO que lança e o serviço que não para no prazo ficam os dois na lista, cada um com o motivo', () => {
    const r = parar('misto', { recusam: ['RegemEdgeApi'], leituras: { RegemEdgeWeb: ['Running', 'negado'] } });
    expect([...r.naoPararam].sort()).toEqual(['RegemEdgeApi', 'RegemEdgeWeb']);
    expect(r.parou).toContain('RegemEdgeWeb');
    expect(r.frase).toBe('o Windows nao parou RegemEdgeApi em 45 s e nao deu para consultar RegemEdgeWeb no Windows para confirmar a parada');
  });

  comPs('controle (EDGE-R1-87): o Sync rodando antes e SEM resposta na confirmação — a volta para antes da troca e ele não recebe "start"', () => {
    const r = reverterDe('sync-nulo-confirmacao', { inventario: 'atual', win: { leituras: { RegemEdgeSync: ['Running', null] } } });
    expect(r).toMatchObject({ fase: 'erro', dist: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.falhou).toBe(
      'nao deu para consultar RegemEdgeSync no Windows para confirmar a parada - a reversao foi interrompida ANTES de trocar qualquer arquivo; o servidor segue na versao 2.0.0.',
    );
    expect(paradas(r.nssm)).toHaveLength(4);
    expect(partidas(r.nssm)).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao', 'RegemEdgeWeb']);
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
});
