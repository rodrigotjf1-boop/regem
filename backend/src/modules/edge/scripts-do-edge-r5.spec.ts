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

  // O reverter.ps1 INTEIRO numa raiz de teste: a v3 instalada, o backup da v2 (associado à instalação da v3).
  const reverter = (nome: string, estados: Record<string, string>) => {
    const caso = join(pasta, `rev-${nome}`);
    const raiz = join(caso, 'backend');
    const bak = join(raiz, 'backup-20261130-010000');
    mkdirSync(join(raiz, 'dist'), { recursive: true });
    mkdirSync(join(bak, 'dist'), { recursive: true });
    writeFileSync(join(raiz, 'dist', 'main.js'), 'v3');
    writeFileSync(join(bak, 'dist', 'main.js'), 'v2');
    writeFileSync(join(raiz, '.env.local'), 'APP_VERSION=3.0.0\r\nPORT=3001\r\n');
    writeFileSync(join(bak, 'versao.txt'), '2.0.0');
    writeFileSync(join(bak, 'instalacao.json'), JSON.stringify({ de: '2.0.0', para: '3.0.0', seq: 1 }));
    return rodar(`rev-${nome}`, [
      ...windowsFalso(estados),
      `$env:Path = ${aspas(bin)} + ';' + $env:Path`,
      '$falhou = $null',
      `try { & ${aspas(REVERTER)} -Raiz ${aspas(raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
      '$rc = $LASTEXITCODE',
      `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
      `$av = ([IO.File]::ReadAllLines(${aspas(join(raiz, '.env.local'))}) | Where-Object { $_ -like 'APP_VERSION=*' })`,
      `$o = @{ rc = $rc; falhou = $falhou; fase = $st.fase; erro = $st.erro; versao = $st.versao; app = "$av"; codigo = [IO.File]::ReadAllText(${aspas(join(raiz, 'dist', 'main.js'))}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
  };

  comPs('a reversão (reverter.ps1 de verdade) com o Sync ausente → erro com o nome e código de saída 2; com os quatro → ok', () => {
    const r = reverter('ausente', SEM_SYNC);
    // antes: fase "ok", código 0 — "Versao anterior restaurada e servicos no ar." sem o Sync
    expect(r).toMatchObject({ rc: 2, fase: 'erro', codigo: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.erro).toMatch(/RegemEdgeSync/);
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
