import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RedeLocalService } from './rede-local.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// I-L1 (auditoria do edge, PDF 345cb252 — o EDGE-R1-125 na loja JÁ instalada, 08/12/2026): o instalador passou a dar à API a
// porta pública do app (EDGE_WEB_PORT = a PORT do RegemEdgeWeb), mas só a instalação NOVA a recebia. A loja já instalada com
// -PortaWeb 3443 seguia com a API sem a variável — a tela "Endereço na rede" mandava copiar a 3001 —, e a atualização é o
// caminho pelo qual a loja recebe correção. Agora a atualização lê a porta do app no RegemEdgeWeb (como a saúde dela lê) e,
// se a API usa outra, grava o EDGE_WEB_PORT mesclado com as outras variáveis dela, com os serviços parados pela troca (a API
// lê na partida que a troca já faz); a gravação recusada vira aviso e a atualização segue.
// O atualizar.ps1 roda INTEIRO da 1.0.0 para a 2.0.0 no PowerShell 5.1 (o molde do scripts-do-edge-pdf345.spec.ts: o canal,
// o download por HTTP, o relógio, o Windows, o NSSM e o registro dos serviços simulados); a mescla, pelo
// Ajustar-TodosOsServicos de verdade. Nada toca serviço, registro ou instalação de verdade.
// EDGE_DO_TESTE: a pasta do atualizar.ps1 e do atualizacao-comum.ps1 INSTALADOS (os que a tarefa da loja roda).
// EDGE_DO_PACOTE: a pasta do servicos-do-windows.ps1 do PACOTE (o da versão nova — o atualizar.ps1 instalado o carrega depois
// de copiar os scripts, EDGE-R2-18). Sem elas, as do repositório. Na prova: as cópias antigas nas duas reprovam; o
// atualizar.ps1 da 1.30.18 (o da loja) com o pacote novo passa — o passo vale já na atualização que o traz.
const EDGE_REPO = join(__dirname, '..', '..', '..', 'edge');
const EDGE = process.env.EDGE_DO_TESTE || EDGE_REPO;
const EDGE_PACOTE = process.env.EDGE_DO_PACOTE || EDGE;
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
const COMUM = join(EDGE, 'atualizacao-comum.ps1');
const SERVICOS = join(EDGE_PACOTE, 'servicos-do-windows.ps1');
jest.setTimeout(300_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`porta-do-app-atualizacao-r1.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;

const aspas = (s: string) => `'${s.replace(/'/g, "''")}'`;
type Valor = string | string[];
type Chaves = Record<string, Valor>;
/** Os valores de um serviço no registro como hashtable do PowerShell (a lista = REG_MULTI_SZ). */
const hashPs = (o: Chaves) =>
  `@{ ${Object.entries(o)
    .map(([k, v]) => `${aspas(k)} = ${Array.isArray(v) ? `[string[]]@(${v.map(aspas).join(', ')})` : aspas(v)}`)
    .join('; ')} }`;
const NODE_DO_REGEM = ['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb'];
const API = 'C:\\regem-edge\\node\\node.exe';

let pasta = '';
let bin = '';
beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'regem-porta-atualizacao-'));
  bin = join(pasta, 'bin');
  mkdirSync(bin, { recursive: true });
  // O "node" que a saúde chama: responde como o /ping (a versão é o APP_VERSION do .env.local da raiz).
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
  // O NSSM falso (o do porta-do-app-r1.spec.ts): anota cada chamada INTEIRA e aceita; a chamada que começa por NSSM_FALHA
  // ("set RegemEdgeApi AppEnvironmentExtra") sai 5, como o Windows recusando.
  writeFileSync(join(bin, 'nssm.cmd'), ['@>>"%NSSM_LOG%" echo %*', '@if /i "%1 %2 %3"=="%NSSM_FALHA%" exit /b 5', '@exit /b 0'].join('\r\n') + '\r\n');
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
  writeFileSync(roteiro, '\ufeff' + ["$ErrorActionPreference = 'Stop'", ...linhas].join('\r\n'));
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 240_000,
  });
  const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
  if (!m) throw new Error(`o roteiro ${nome} não respondeu:\n${r.stdout}\n${r.stderr}`);
  return JSON.parse(m[1]);
};

// O Windows de mentira: os quatro serviços node rodando (com o WaitForStatus que o Parar-Servicos chama).
const windowsFalso = [
  `$global:estados = @{ ${NODE_DO_REGEM.map((s) => `${aspas(s)} = 'Running'`).join('; ')} }`,
  'function Get-Service { param([string]$Name, $ErrorAction)',
  '  if (-not $global:estados.ContainsKey($Name)) { return $null }',
  '  $o = [pscustomobject]@{ Name = $Name; Status = $global:estados[$Name] }',
  '  $o | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value { param($a, $b) }',
  '  return $o }',
  'function Start-Sleep { param($Seconds, $Milliseconds) }',
];
// O registro dos serviços de mentira: HKLM:\SYSTEM\CurrentControlSet\Services\<servico>\Parameters sai de $global:registro. O
// que não está lá não existe (o MESMO erro do cmdlet de verdade numa máquina sem o serviço: ItemNotFoundException); 'NEGADO'
// recusa a leitura; o valor pedido por -Name que falta também falha. Fora dessa chave, o cmdlet de verdade.
const registroFalso = [
  'function Get-ItemProperty { param([string]$LiteralPath, [string]$Path, $Name, $ErrorAction)',
  '  $p = if ($LiteralPath) { $LiteralPath } else { $Path }',
  "  $pre = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\'",
  '  if ($p.StartsWith($pre, [StringComparison]::OrdinalIgnoreCase)) {',
  "    $partes = $p.Substring($pre.Length).Split('\\')",
  "    if ($partes.Count -ne 2 -or $partes[1] -ne 'Parameters' -or -not $global:registro.ContainsKey($partes[0])) {",
  "      throw [System.Management.Automation.ItemNotFoundException]::new((\"Nao existe o caminho '{0}' (registro simulado)\" -f $p)) }",
  '    $h = $global:registro[$partes[0]]',
  "    if ($h -is [string]) { throw [System.UnauthorizedAccessException]::new((\"Acesso negado a '{0}' (registro simulado)\" -f $p)) }",
  "    if ($Name -and -not $h.ContainsKey([string]$Name)) { throw (\"A propriedade {0} nao existe em '{1}' (registro simulado)\" -f $Name, $p) }",
  '    return [pscustomobject]$h',
  '  }',
  '  return (Microsoft.PowerShell.Management\\Get-ItemProperty @PSBoundParameters) }',
];
// O relógio de mentira: anda 7 s a cada leitura (os prazos da saúde terminam sem esperar de verdade).
const relogioFalso = [
  '$global:relogio = [DateTime]::new(2026, 12, 8, 10, 0, 0)',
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

// A loja na 1.0.0 (com o servicos-do-windows.ps1 instalado) e o pacote da 2.0.0 com o servicos-do-windows.ps1 da versão nova.
function montarLoja(caso: string) {
  const raiz = join(caso, 'backend');
  escrever(join(raiz, 'dist', 'main.js'), 'v1');
  escrever(join(raiz, 'web', 'index.html'), 'v1');
  escrever(join(raiz, 'web', '.next', 'BUILD_ID'), 'build-v1');
  escrever(join(raiz, 'node_modules', 'pg', 'package.json'), '{"v":1}');
  escrever(join(raiz, 'package.json'), '{"versao":"1.0.0"}');
  escrever(join(raiz, 'scripts', 'apply-all-local.mjs'), 'process.exit(0);\n');
  escrever(join(raiz, 'edge', 'saude-local.mjs'), '// v1\n');
  if (existsSync(join(EDGE, 'servicos-do-windows.ps1'))) copyFileSync(join(EDGE, 'servicos-do-windows.ps1'), join(raiz, 'edge', 'servicos-do-windows.ps1'));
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
  copyFileSync(SERVICOS, join(pacote, 'edge', 'servicos-do-windows.ps1'));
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

// O atualizar.ps1 INTEIRO da 1.0.0 para a 2.0.0, com o registro dos serviços da loja e o NSSM que recusa `falhaNssm`.
async function atualizarDe(nome: string, registro: Record<string, Chaves>, falhaNssm = '') {
  // O caminho LONGO: com o nome curto do Windows (C:\Users\USURIO~2), o Remove-Item do 5.1 recusa até um arquivo que existe.
  const caso = join(realpathSync.native(pasta), `atu-${nome}`);
  const { raiz, pacote } = montarLoja(caso);
  const zip = join(caso, 'pacote.zip');
  const srv = await servirPacote(zip);
  try {
    const r = rodar(`atu-${nome}`, [
      // o pacote primeiro, antes dos substitutos (o módulo do Compress-Archive veria o Get-Date de mentira)
      `Compress-Archive -Path (Join-Path ${aspas(pacote)} '*') -DestinationPath ${aspas(zip)} -Force`,
      `$sha = (Get-FileHash -LiteralPath ${aspas(zip)} -Algorithm SHA256).Hash.ToLower()`,
      ...windowsFalso,
      `$global:registro = @{ ${Object.entries(registro).map(([s, h]) => `${aspas(s)} = ${hashPs(h)}`).join('; ')} }`,
      ...registroFalso,
      ...relogioFalso,
      ...tarefasFalsas,
      `$env:Path = ${aspas(bin)} + ';' + $env:Path`,
      `$env:NSSM_LOG = ${aspas(join(caso, 'nssm.log'))}`,
      `$env:NSSM_FALHA = ${aspas(falhaNssm)}`,
      `$global:info = [pscustomobject]@{ atualizar = $true; ultima = '2.0.0'; url = 'http://127.0.0.1:${srv.porta}/pacote.zip'; sha256 = $sha }`,
      'function Invoke-RestMethod { param($Uri, $Headers, $TimeoutSec, $Method, $Body, $ContentType)',
      "  if (\"$Uri\" -like '*/edge/update-check*') { return $global:info }",
      '  return $null }',
      '$falhou = $null',
      `try { & ${aspas(ATUALIZAR)} -Raiz ${aspas(raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
      `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
      `$av = ([IO.File]::ReadAllLines(${aspas(join(raiz, '.env.local'))}) | Where-Object { $_ -like 'APP_VERSION=*' })`,
      `$log = (Get-ChildItem -LiteralPath ${aspas(join(raiz, 'logs'))} -Filter 'atualizar-*.log' | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join ''`,
      `$o = @{ falhou = $falhou; fase = $st.fase; erro = $st.erro; app = "$av"; log = $log; dist = [IO.File]::ReadAllText(${aspas(join(raiz, 'dist', 'main.js'))}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    return { ...r, nssm: linhas(join(caso, 'nssm.log')) as string[] };
  } finally {
    srv.parar();
  }
}

/** As variáveis da API depois da atualização: a última lista que o NSSM gravou nela (o `set` troca a lista inteira) ou, sem
 *  gravação, a que já estava no registro. */
const envDaApi = (nssm: string[], antes: string[]): Record<string, string> => {
  const pre = 'set RegemEdgeApi AppEnvironmentExtra ';
  const sets = nssm.filter((l) => l.startsWith(pre));
  const lista = sets.length ? sets[sets.length - 1].slice(pre.length).trim().split(/\s+/) : antes;
  const env: Record<string, string> = {};
  for (const par of lista) {
    const i = par.indexOf('=');
    if (i > 0) env[par.slice(0, i)] = par.slice(i + 1);
  }
  return env;
};
/** A porta do app que a API informa (o `/edge/rede`, que a tela "Endereço na rede" e os PCs leem) com estas variáveis. */
const portaQueAApiInforma = async (env: Record<string, string>) => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, EDGE_WEB_PORT: process.env.EDGE_WEB_PORT };
  try {
    delete process.env.EDGE_WEB_PORT;
    if (env.EDGE_WEB_PORT !== undefined) process.env.EDGE_WEB_PORT = env.EDGE_WEB_PORT;
    process.env.EDGE_MODE = 'true';
    const rede = await new RedeLocalService({ execute: async () => ({ rows: [] }) } as any).ler('t1');
    return rede.portas.app;
  } finally {
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
};
const conta = (nssm: string[], linha: string) => nssm.filter((l) => l === linha).length;

describe('I-L1: a atualização dá à API a porta do app da loja já instalada', () => {
  const OUTRA = ['NODE_OPTIONS=--max-old-space-size=512'];
  const WEB_3443 = { AppEnvironmentExtra: ['PORT=3443', 'WEB_INNER_PORT=3011'] };

  comPs('o cenário: o app na 3443 e a API sem EDGE_WEB_PORT — depois da atualização a API tem a 3443 (e a variável que já tinha), gravada com os serviços parados, sem reinício a mais', async () => {
    const r = await atualizarDe('porta-3443', { RegemEdgeWeb: WEB_3443, RegemEdgeApi: { Application: API, AppEnvironmentExtra: OUTRA } });
    expect(r).toMatchObject({ falhou: null, fase: 'ok', dist: 'v2', app: 'APP_VERSION=2.0.0' });
    const sets = r.nssm.filter((l) => l.startsWith('set RegemEdgeApi AppEnvironmentExtra'));
    // antes: nenhuma gravação — a API seguia sem a variável e informava a 3001
    expect(sets).toEqual(['set RegemEdgeApi AppEnvironmentExtra NODE_OPTIONS=--max-old-space-size=512 EDGE_WEB_PORT=3443']);
    const api = envDaApi(r.nssm, OUTRA);
    expect(api).toEqual({ NODE_OPTIONS: '--max-old-space-size=512', EDGE_WEB_PORT: '3443' });
    expect(await portaQueAApiInforma(api)).toBe(3443);
    // a API PARADA pela troca e uma partida só (a da troca): ela lê a variável nessa partida, sem reinício a mais
    expect([conta(r.nssm, 'stop RegemEdgeApi'), conta(r.nssm, 'start RegemEdgeApi')]).toEqual([1, 1]);
    expect(r.nssm.filter((l) => /^restart /.test(l))).toEqual([]);
    const iSet = r.nssm.indexOf(sets[0]);
    expect(r.nssm.indexOf('stop RegemEdgeApi')).toBeLessThan(iSet);
    expect(iSet).toBeLessThan(r.nssm.indexOf('start RegemEdgeApi'));
    // o RegemEdgeWeb não é tocado (a porta é dele)
    expect(r.nssm.filter((l) => l.startsWith('set RegemEdgeWeb AppEnvironmentExtra'))).toEqual([]);
    expect(r.log).toMatch(/Porta do app \(3443\) gravada na API \(EDGE_WEB_PORT\)/);
  });

  // O controle: passa no código antigo e no novo.
  comPs('controle — a loja na porta padrão (PORT=3001 no RegemEdgeWeb, a API sem a variável): nada muda', async () => {
    const r = await atualizarDe('porta-padrao', {
      RegemEdgeWeb: { AppEnvironmentExtra: ['PORT=3001', 'WEB_INNER_PORT=3011'] },
      RegemEdgeApi: { Application: API },
    });
    expect(r).toMatchObject({ falhou: null, fase: 'ok', dist: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.nssm.filter((l) => /^set RegemEdge(Api|Web) AppEnvironmentExtra/.test(l))).toEqual([]);
    expect(await portaQueAApiInforma(envDaApi(r.nssm, []))).toBe(3001);
    expect([conta(r.nssm, 'stop RegemEdgeApi'), conta(r.nssm, 'start RegemEdgeApi')]).toEqual([1, 1]);
    expect(r.log).not.toMatch(/Porta do app|EDGE_WEB_PORT/);
  });

  comPs('o NSSM recusa a gravação (rc=5, nas duas tentativas): aviso no fim e a atualização segue — a 2.0.0 no ar', async () => {
    const r = await atualizarDe(
      'nssm-recusa',
      { RegemEdgeWeb: WEB_3443, RegemEdgeApi: { Application: API, AppEnvironmentExtra: OUTRA } },
      'set RegemEdgeApi AppEnvironmentExtra',
    );
    expect(r).toMatchObject({ falhou: null, fase: 'ok', dist: 'v2', app: 'APP_VERSION=2.0.0' });
    const tentativa = 'set RegemEdgeApi AppEnvironmentExtra NODE_OPTIONS=--max-old-space-size=512 EDGE_WEB_PORT=3443';
    // antes: nenhuma tentativa e nenhum aviso — a loja nem sabia que a API ficou na 3001
    expect(r.nssm.filter((l) => l.startsWith('set RegemEdgeApi AppEnvironmentExtra'))).toEqual([tentativa, tentativa]);
    expect(r.log).toMatch(/\(aviso\) o Windows recusou parte da politica dos servicos - pendente: RegemEdgeApi AppEnvironmentExtra \(rc=5\)\. Fica para a proxima atualizacao/);
    expect(r.log).toMatch(/\(aviso\) a porta do app \(3443\) NAO foi gravada na API \(EDGE_WEB_PORT\)/);
    expect(r.log).not.toMatch(/Porta do app \(3443\) gravada/);
    expect([conta(r.nssm, 'stop RegemEdgeApi'), conta(r.nssm, 'start RegemEdgeApi')]).toEqual([1, 1]);
  });
});

// ============ a mescla, caso a caso (o Ajustar-TodosOsServicos de verdade; o NSSM, o Windows e o registro de mentira) ============
// web/api: null = a chave do serviço não existe no registro; 'NEGADO' = a leitura recusada.
type Caso = { nome: string; servicos?: string[]; web: Chaves | 'NEGADO' | null; api: Chaves | null; falha?: boolean };
const CASOS: Caso[] = [
  {
    nome: 'mescla',
    web: { AppEnvironmentExtra: ['PORT=3443', 'WEB_INNER_PORT=3011'] },
    api: { Application: API, AppEnvironmentExtra: ['A=1', 'B=c d', 'EDGE_WEB_PORT=3001', '', 'C=2', ' EDGE_WEB_PORT = 9'] },
  },
  { nome: 'web-sem-port', web: { AppEnvironmentExtra: ['WEB_INNER_PORT=3011'] }, api: { Application: API, AppEnvironmentExtra: ['EDGE_WEB_PORT=3443'] } },
  {
    nome: 'em-dia',
    web: { AppEnvironmentExtra: ['PORT=3443', 'WEB_INNER_PORT=3011'] },
    api: { Application: API, AppEnvironmentExtra: ['NODE_OPTIONS=--max-old-space-size=512', 'EDGE_WEB_PORT=3443'] },
  },
  { nome: 'padrao', web: { AppEnvironmentExtra: ['PORT=3001', 'WEB_INNER_PORT=3011'] }, api: { Application: API } },
  { nome: 'sem-web', servicos: ['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao'], web: null, api: { Application: API } },
  // o RegemEdgeWeb listado pelo Windows, mas sem a chave dele no registro (não é um serviço do NSSM — a máquina de teste dos
  // outros specs que chamam o Ajustar-TodosOsServicos): não há porta a conferir
  { nome: 'web-sem-chave', web: null, api: { Application: API, AppEnvironmentExtra: ['EDGE_WEB_PORT=3443'] } },
  { nome: 'api-ilegivel', web: { AppEnvironmentExtra: ['PORT=3443'] }, api: null },
  { nome: 'web-negado', web: 'NEGADO', api: { Application: API, AppEnvironmentExtra: ['A=1'] } },
  { nome: 'aspas', web: { AppEnvironmentExtra: ['PORT=3443'] }, api: { Application: API, AppEnvironmentExtra: ['A=1', 'X="a b"'] } },
  { nome: 'barra', web: { AppEnvironmentExtra: ['PORT=3443'] }, api: { Application: API, AppEnvironmentExtra: ['P=C:\\a b\\'] } },
  { nome: 'nssm-recusa', web: { AppEnvironmentExtra: ['PORT=3443'] }, api: { Application: API }, falha: true },
];
let mescla: any = null;
const casosDaMescla = () =>
  (mescla ??= rodar('mescla', [
    `. ${aspas(SERVICOS)}`,
    '$global:ditos = @(); $global:chamadas = @(); $global:falha = $false; $global:servicos = @(); $global:registro = @{}',
    'function Diga($m) { $global:ditos += , [string]$m }',
    'function Start-Sleep { param($Seconds, $Milliseconds) }',
    'function Get-Service { param([string]$Name, $ErrorAction)',
    "  if ($global:servicos -contains $Name) { return [pscustomobject]@{ Name = $Name; Status = 'Stopped' } }",
    '  return $null }',
    ...registroFalso,
    // o NSSM: anota cada chamada com os argumentos como chegam (um a um) e recusa a gravação da lista da API quando pedido
    'function NssmFalso {',
    '  $global:chamadas += , ([string[]]$args)',
    "  if ($global:falha -and $args[0] -eq 'set' -and $args[1] -eq 'RegemEdgeApi' -and $args[2] -eq 'AppEnvironmentExtra') { $global:LASTEXITCODE = 5; return }",
    '  $global:LASTEXITCODE = 0 }',
    '$res = [ordered]@{}',
    ...CASOS.map((c) =>
      [
        `$global:servicos = @(${(c.servicos ?? NODE_DO_REGEM).map(aspas).join(', ')}); $global:registro = @{}`,
        c.web === 'NEGADO' ? "$global:registro['RegemEdgeWeb'] = 'NEGADO'" : c.web ? `$global:registro['RegemEdgeWeb'] = ${hashPs(c.web)}` : '',
        c.api ? `$global:registro['RegemEdgeApi'] = ${hashPs(c.api)}` : '',
        `$global:chamadas = @(); $global:ditos = @(); $global:falha = $${c.falha ? 'true' : 'false'}`,
        "Ajustar-TodosOsServicos 'NssmFalso' 'C:\\regem-edge\\backend'",
        "$sets = @($global:chamadas | Where-Object { $_[0] -eq 'set' -and $_[1] -eq 'RegemEdgeApi' -and $_[2] -eq 'AppEnvironmentExtra' } | ForEach-Object { (@($_) | Select-Object -Skip 3) -join '|' })",
        `$res[${aspas(c.nome)}] = @{ sets = $sets; pend = [string](Texto-DasPendenciasDosServicos); ditos = @($global:ditos) }`,
      ]
        .filter(Boolean)
        .join('\r\n'),
    ),
    "Write-Output ('RESULTADO=' + ($res | ConvertTo-Json -Compress -Depth 5))",
  ]));

describe('I-L1: a mescla na lista da API (o Ajustar-TodosOsServicos de verdade)', () => {
  comPs('grava SÓ o EDGE_WEB_PORT: as outras variáveis ficam como estão, na mesma ordem, e as cópias velhas dele saem', () => {
    const c = casosDaMescla();
    // antes: nenhuma gravação na lista da API
    expect(c.mescla.sets).toEqual(['A=1|B=c d|C=2|EDGE_WEB_PORT=3443']);
    expect(c.mescla.pend).toBe('');
    expect(c.mescla.ditos).toEqual(expect.arrayContaining([expect.stringMatching(/^Porta do app \(3443\) gravada na API \(EDGE_WEB_PORT\)/)]));
    // o RegemEdgeWeb sem PORT ouve na 3001 (o padrão do edge-web): a API que estava com a 3443 volta à 3001
    expect(c['web-sem-port'].sets).toEqual(['EDGE_WEB_PORT=3001']);
  });

  comPs('em dia não grava nada — a 2ª atualização, a porta padrão sem a variável, sem o RegemEdgeWeb (ou sem a chave dele)', () => {
    const c = casosDaMescla();
    for (const n of ['em-dia', 'padrao', 'sem-web', 'web-sem-chave']) expect([n, c[n].sets, c[n].pend, c[n].ditos]).toEqual([n, [], '', []]);
  });

  comPs('sem ler a lista da API (ou a porta no RegemEdgeWeb), ou com um valor que o PowerShell 5.1 passaria alterado: nada gravado, pendência com o motivo', () => {
    const c = casosDaMescla();
    for (const n of ['api-ilegivel', 'web-negado', 'aspas', 'barra']) {
      expect([n, c[n].sets]).toEqual([n, []]);
      expect([n, c[n].pend]).toEqual([n, expect.stringMatching(/pendente: RegemEdgeApi EDGE_WEB_PORT \(nada gravado: /)]);
    }
    expect(c['api-ilegivel'].pend).toMatch(/RegemEdgeApi\\Parameters/);
    expect(c['web-negado'].pend).toMatch(/Acesso negado a '.*RegemEdgeWeb\\Parameters'/);
    expect(c.aspas.pend).toMatch(/aspas ou barra no fim/);
    expect(c.barra.pend).toMatch(/aspas ou barra no fim/);
    expect(c.aspas.ditos).toEqual(expect.arrayContaining([expect.stringMatching(/^\(aviso\) nao conferi a porta do app na API/)]));
  });

  comPs('o NSSM recusa as duas tentativas: pendência com o código e o aviso', () => {
    const c = casosDaMescla();
    expect(c['nssm-recusa'].sets).toEqual(['EDGE_WEB_PORT=3443', 'EDGE_WEB_PORT=3443']);
    expect(c['nssm-recusa'].pend).toMatch(/pendente: RegemEdgeApi AppEnvironmentExtra \(rc=5\)/);
    expect(c['nssm-recusa'].ditos).toEqual(expect.arrayContaining([expect.stringMatching(/^\(aviso\) a porta do app \(3443\) NAO foi gravada na API/)]));
  });
});

// ===================================== as peças (roda também no CI) =====================================
describe('I-L1: as peças nos scripts e no serviço (roda também no CI)', () => {
  it('o ajuste está no Ajustar-TodosOsServicos, grava pelo Gravar-ParametroNssm e lê a porta do app como a saúde lê', () => {
    const s = readFileSync(SERVICOS, 'utf8');
    // ASCII puro (o 5.1 lê .ps1 sem BOM como ANSI)
    expect([...s].filter((ch) => ch.charCodeAt(0) > 127)).toEqual([]);
    expect(s.slice(s.indexOf('function Ajustar-TodosOsServicos'))).toMatch(/\[void\]\(Ajustar-PortaDoAppNaApi \$nssmExe\)/);
    expect(s).toMatch(/Gravar-ParametroNssm \$nssmExe RegemEdgeApi AppEnvironmentExtra @lista/);
    const daPorta = "'^\\s*PORT\\s*=\\s*(\\d+)\\s*$'";
    expect(s).toContain(daPorta);
    expect(readFileSync(COMUM, 'utf8')).toContain(daPorta);
    // a variável gravada é a que o serviço da rede lê
    expect(readFileSync(join(__dirname, 'rede-local.service.ts'), 'utf8')).toContain('app: Number(process.env.EDGE_WEB_PORT) || 3001');
  });

  it('o atualizar.ps1 carrega o servicos-do-windows.ps1 do pacote DEPOIS de copiar os scripts e ajusta entre a parada e a partida da troca', () => {
    const a = readFileSync(ATUALIZAR, 'utf8').replace(/\r\n/g, '\n');
    const troca = a.indexOf('# ================= TROCA');
    expect(troca).toBeGreaterThan(-1);
    const pontos = [
      a.indexOf('  Parar-Servicos\n', troca),
      a.indexOf('Copy-Item $_.FullName (Join-Path $edgeAtual $_.Name) -Force', troca),
      a.indexOf("$servicosDoWindows = Join-Path $edgeAtual 'servicos-do-windows.ps1'", troca),
      a.indexOf('Ajustar-TodosOsServicos $script:nssmExe $Raiz', troca),
      a.indexOf('  Subir-Servicos\n', troca),
    ];
    expect(pontos.every((p) => p > troca)).toBe(true);
    expect([...pontos].sort((x, y) => x - y)).toEqual(pontos);
  });
});
