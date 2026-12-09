import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS SCRIPTS DO SERVIDOR DA LOJA — auditoria do edge, RODADA 5 (01/12/2026):
// EDGE-R5-03 — a saúde depois de atualizar/reverter aprovava com o RegemEdgeSync AUSENTE da lista do Windows (só o listado
//   como parado reprovava): a atualização e a reversão terminavam "ok" sem o serviço de sincronização.
// As funções saem do próprio script pela árvore do analisador do PowerShell (ou o script roda inteiro) com SUBSTITUTOS numa
// pasta de teste — nada toca serviço, tarefa ou pasta de instalação de verdade.
// EDGE_DO_TESTE: outra pasta com os mesmos scripts (ex.: os da versão antiga, para provar que o teste reprova neles).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const REVERTER = join(EDGE, 'reverter.ps1');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
const COMUM = join(EDGE, 'atualizacao-comum.ps1');
jest.setTimeout(180_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`scripts-do-edge-r5.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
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
  pasta = mkdtempSync(join(tmpdir(), 'regem-edge-r5-'));
  // O "node" que a saúde chama: responde como o /ping de verdade — a versão é o APP_VERSION do .env.local da raiz (o
  // edge.service devolve process.env.APP_VERSION) — e sai como o saude-local.mjs (1 = outra versão, 0 = a esperada).
  bin = join(pasta, 'bin');
  mkdirSync(bin, { recursive: true });
  const ping = join(bin, 'ping-falso.js');
  writeFileSync(
    ping,
    [
      "const fs = require('fs'); const path = require('path');",
      'const [, , saude, , esperada] = process.argv;',
      'const raiz = path.dirname(path.dirname(saude));',
      "let v = '1';",
      "try { const m = fs.readFileSync(path.join(raiz, '.env.local'), 'utf8').match(/^APP_VERSION=(.*)$/m); if (m) v = m[1].trim(); } catch {}",
      'console.log(v);',
      'process.exit(esperada && v !== esperada ? 1 : 0);',
    ].join('\n'),
  );
  writeFileSync(join(bin, 'node.cmd'), `@"${process.execPath}" "${ping}" %*\r\n`);
  // O NSSM falso: aceita tudo (parar/subir não toca serviço nenhum).
  writeFileSync(join(bin, 'nssm.cmd'), '@exit /b 0\r\n');
});
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

const rodar = (nome: string, linhas: string[]): any => {
  const roteiro = join(pasta, `${nome}.ps1`);
  writeFileSync(roteiro, ["$ErrorActionPreference = 'Stop'", ...linhas].join('\r\n'));
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], { encoding: 'utf8' });
  const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
  if (!m) throw new Error(`o roteiro ${nome} não respondeu:\n${r.stdout}\n${r.stderr}`);
  return JSON.parse(m[1]);
};

// O Windows de mentira: os serviços que a enumeração devolve (um objeto com Status e o WaitForStatus que o Parar-Servicos
// chama); o que não está no mapa NÃO é listado ($null, como o Get-Service com -ErrorAction SilentlyContinue).
const windowsFalso = (estados: Record<string, string>) => [
  `$global:estados = @{ ${Object.entries(estados).map(([k, v]) => `${aspas(k)} = ${aspas(v)}`).join('; ')} }`,
  'function Get-Service { param([string]$Name, $ErrorAction)',
  '  if (-not $global:estados.ContainsKey($Name)) { return $null }',
  '  $o = [pscustomobject]@{ Name = $Name; Status = $global:estados[$Name] }',
  '  $o | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value { param($a, $b) }',
  '  return $o }',
  'function Start-Sleep { param($Seconds, $Milliseconds) }',
];

const TODOS = { RegemEdgeApi: 'Running', RegemEdgeSync: 'Running', RegemEdgeImpressao: 'Running', RegemEdgeWeb: 'Running' };
const SEM_SYNC = { RegemEdgeApi: 'Running', RegemEdgeImpressao: 'Running', RegemEdgeWeb: 'Running' };

describe('EDGE-R5-03: a saúde exige a PRESENÇA e o estado de cada serviço obrigatório', () => {
  // A função de verdade (atualizacao-comum.ps1), a API respondendo na versão esperada.
  const saude = (nome: string, estados: Record<string, string>) => {
    const raiz = join(pasta, `saude-${nome}`);
    mkdirSync(join(raiz, 'edge'), { recursive: true });
    writeFileSync(join(raiz, '.env.local'), 'APP_VERSION=3.0.0\r\n');
    return rodar(`saude-${nome}`, [
      ...windowsFalso(estados),
      `$script:Raiz = ${aspas(raiz)}; $script:nodeExe = ${aspas(join(bin, 'node.cmd'))}`,
      // a lista dos obrigatórios é a do próprio arquivo (a atribuição do topo, pela árvore do analisador)
      `$t = $null; $e = $null; $ac = [System.Management.Automation.Language.Parser]::ParseFile(${aspas(COMUM)}, [ref]$t, [ref]$e)`,
      "$lista = $ac.Find({ param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$script:Servicos' }, $false)",
      '. ([ScriptBlock]::Create($lista.Extent.Text))',
      carregar(COMUM, 'Checar-Saude'),
      "$m = Checar-Saude 3001 '3.0.0' 5",
      "Write-Output ('RESULTADO=' + (ConvertTo-Json -Compress -InputObject @{ motivo = $m }))",
    ]);
  };

  comPs('o cenário do auditor: API e Web respondem, os outros rodam, o Windows NÃO lista o RegemEdgeSync → reprova pelo nome', () => {
    // antes: $null (aprovado) — o `if ($svc -and ...)` pulava o serviço que não veio
    expect(saude('ausente', SEM_SYNC).motivo).toMatch(/servico obrigatorio RegemEdgeSync nao foi encontrado/);
  });

  comPs('controles: o Sync listado como parado reprova pelo nome; os quatro rodando aprovam', () => {
    expect(saude('parado', { ...TODOS, RegemEdgeSync: 'Stopped' }).motivo).toBe("o servico RegemEdgeSync esta 'Stopped'");
    expect(saude('ativo', TODOS).motivo).toBeNull();
  });

  comPs('o Checar-Saude não aprova sem a versão esperada (qualquer versão passava) — EDGE-R5-08', () => {
    const raiz = join(pasta, 'saude-sem-versao');
    mkdirSync(join(raiz, 'edge'), { recursive: true });
    writeFileSync(join(raiz, '.env.local'), 'APP_VERSION=3.0.0\r\n');
    const r = rodar('saude-sem-versao', [
      ...windowsFalso(TODOS),
      `$script:Raiz = ${aspas(raiz)}; $script:nodeExe = ${aspas(join(bin, 'node.cmd'))}`,
      "$script:Servicos = @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb')",
      carregar(COMUM, 'Checar-Saude'),
      "$m = Checar-Saude 3001 '' 5",
      "Write-Output ('RESULTADO=' + (ConvertTo-Json -Compress -InputObject @{ motivo = $m }))",
    ]);
    // antes: $null (aprovado) — o saude-local.mjs sem a versão esperada sai 0 para qualquer /ping
    expect(r.motivo).toMatch(/a versao esperada nao foi informada/);
  });
});

// O reverter.ps1 INTEIRO numa raiz de teste: a v3 instalada (código, site e APP_VERSION), o backup da v2. Por padrão, o
// backup associado à instalação da v3; `bk` monta o LEGADO (sem a associação), com ou sem versao.txt e o log que o identifica.
type Bk = { versao?: string; associado?: boolean; log?: string };
const reverter = (nome: string, estados: Record<string, string>, bk: Bk = { versao: '2.0.0', associado: true }) => {
  const caso = join(pasta, `rev-${nome}`);
  const raiz = join(caso, 'backend');
  const bak = join(raiz, 'backup-20261130-010000');
  for (const d of [join(raiz, 'dist'), join(raiz, 'web'), join(raiz, 'logs'), join(bak, 'dist'), join(bak, 'web')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(raiz, 'dist', 'main.js'), 'v3');
  writeFileSync(join(bak, 'dist', 'main.js'), 'v2');
  writeFileSync(join(raiz, 'web', 'index.html'), 'v3');
  writeFileSync(join(bak, 'web', 'index.html'), 'v2');
  writeFileSync(join(raiz, '.env.local'), 'APP_VERSION=3.0.0\r\nPORT=3001\r\n');
  if (bk.versao) writeFileSync(join(bak, 'versao.txt'), bk.versao);
  if (bk.associado) writeFileSync(join(bak, 'instalacao.json'), JSON.stringify({ de: bk.versao, para: '3.0.0', seq: 1 }));
  if (bk.log) writeFileSync(join(raiz, 'logs', 'atualizar-20261130-010000.log'), bk.log);
  return rodar(`rev-${nome}`, [
    ...windowsFalso(estados),
    `$env:Path = ${aspas(bin)} + ';' + $env:Path`,
    '$falhou = $null',
    `try { & ${aspas(REVERTER)} -Raiz ${aspas(raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
    '$rc = $LASTEXITCODE',
    `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
    `$av = ([IO.File]::ReadAllLines(${aspas(join(raiz, '.env.local'))}) | Where-Object { $_ -like 'APP_VERSION=*' })`,
    `$o = @{ rc = $rc; falhou = $falhou; fase = $st.fase; erro = $st.erro; versao = $st.versao; app = "$av"`,
    `  codigo = [IO.File]::ReadAllText(${aspas(join(raiz, 'dist', 'main.js'))}); web = [IO.File]::ReadAllText(${aspas(join(raiz, 'web', 'index.html'))}) }`,
    "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
  ]);
};

describe('EDGE-R5-03 na reversão: o reverter.ps1 de verdade não termina "ok" sem o Sync', () => {
  comPs('a reversão (reverter.ps1 de verdade) com o Sync ausente → erro com o nome e código de saída 2; com os quatro → ok', () => {
    const r = reverter('ausente', SEM_SYNC);
    // antes: fase "ok", código 0 — "Versao anterior restaurada e servicos no ar." sem o Sync
    // EDGE-R1-87, reteste (PDF cdf7a7e3): o Sync que o Windows não devolve (Get-Service nulo) nunca conta como parado — a
    // reversão para ANTES de trocar qualquer arquivo (até a cdf7a7e3 ela trocava e só a saúde reprovava, com código 2).
    expect(r).toMatchObject({ fase: 'erro', codigo: 'v3', app: 'APP_VERSION=3.0.0' });
    // EDGE-R1-123, reaberto (PDF 6062b7b7): sem resposta também na 2ª consulta de antes da parada — para ANTES de parar.
    expect(r.erro).toMatch(/nao deu para consultar no Windows o estado de RegemEdgeSync \(o Windows nao devolveu o servico\) antes da parada, tambem na 2a consulta/);
    expect(reverter('parado', { ...TODOS, RegemEdgeSync: 'Stopped' })).toMatchObject({ rc: 2, fase: 'erro', erro: "o servico RegemEdgeSync esta 'Stopped'" });
    expect(reverter('ativo', TODOS)).toMatchObject({ rc: 0, fase: 'ok', erro: null, versao: '2.0.0', codigo: 'v2', app: 'APP_VERSION=2.0.0' });
  });

  it('a atualização usa a MESMA saúde e reprova com o motivo — na ida e na volta (roda no CI)', () => {
    const atu = readFileSync(ATUALIZAR, 'utf8');
    expect(atu).toMatch(/\$motivo = Checar-Saude \$porta \$script:versaoNova 150\r?\n\s*if \(\$motivo\) \{ throw "Saude reprovada: \$motivo\." \}/);
    expect(atu).toMatch(/\$motivoVolta = Checar-Saude \$porta \$versaoAtual 150\r?\n\s*if \(\$motivoVolta\) \{/);
    const comum = readFileSync(COMUM, 'utf8');
    expect(comum).not.toMatch(/if \(\$svc -and \$svc\.Status -ne 'Running'\)/);
    for (const f of [REVERTER, ATUALIZAR, COMUM]) expect([...readFileSync(f, 'utf8')].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
  });
});

// EDGE-R5-08 — a reversão de um backup LEGADO sem versao.txt e sem o log que o identificasse recompunha os arquivos da v2,
// CONSERVAVA o APP_VERSION=3.0.0 e registrava 100% e sucesso com a versão nula. Agora a versão do conjunto se identifica
// ANTES da troca; sem ela, a reversão para sem mexer em nada.
describe('EDGE-R5-08: a reversão só troca o código com a versão do backup identificada (código e APP_VERSION juntos)', () => {
  comPs('o cenário do auditor: v3 instalada, backup legado com backend e web da v2, sem versao.txt e sem log → para ANTES da troca', () => {
    const r = reverter('legado-sem-versao', TODOS, {});
    // antes: fase "ok", código e site da v2, APP_VERSION=3.0.0 e versão nula
    expect(r).toMatchObject({ fase: 'erro', versao: null, codigo: 'v3', web: 'v3', app: 'APP_VERSION=3.0.0' });
    expect(r.falhou).toMatch(/nao deu para identificar a versao guardada no backup backup-20261130-010000/);
    expect(r.erro).toMatch(/interrompida ANTES de trocar qualquer arquivo; o servidor segue na versao 3\.0\.0/);
  });

  comPs('controles: com o versao.txt ou com o log da atualização que o gravou → termina coerente (v2 / v2)', () => {
    expect(reverter('legado-com-versao', TODOS, { versao: '2.0.0' })).toMatchObject({
      rc: 0, fase: 'ok', versao: '2.0.0', codigo: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0',
    });
    const log = '[01:00:00] Backup em C:\\regem-edge\\backend\\backup-20261130-010000\r\n[01:00:01] Versao instalada: 2.0.0\r\n';
    expect(reverter('legado-com-log', TODOS, { log })).toMatchObject({
      rc: 0, fase: 'ok', versao: '2.0.0', codigo: 'v2', web: 'v2', app: 'APP_VERSION=2.0.0',
    });
  });

  it('a reversão identifica a versão antes de parar os serviços e a saúde sempre confere a versão (roda no CI)', () => {
    const rev = readFileSync(REVERTER, 'utf8');
    const confere = rev.indexOf('if (-not (Chave-DaVersao $script:alvo)) {');
    const parar = rev.indexOf('  Parar-Servicos\r\n  # Nome exclusivo');
    expect(confere).toBeGreaterThan(-1);
    expect(parar === -1 ? rev.indexOf('  Parar-Servicos\n  # Nome exclusivo') : parar).toBeGreaterThan(confere);
    expect(rev).toContain('$motivo = Checar-Saude $porta $script:alvo 150');
    expect(rev).not.toContain("Checar-Saude $porta '' 150");
  });
});
