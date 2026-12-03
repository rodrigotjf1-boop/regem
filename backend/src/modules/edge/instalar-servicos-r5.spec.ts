import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R5-09 (auditoria do edge, rodada 5, 01/12/2026) — numa reinstalação com o RegemEdgeSync já registrado como MANUAL, o
// Windows deixou-o rodar mas RECUSOU a mudança para automático (a gravação do NSSM saiu 5): os quatro serviços apareceram
// rodando e o instalar-servicos.ps1 terminou "ativos e no boot" com o Sync manual. Agora o fim lê o modo de início efetivo de
// cada serviço e diz quem ficou fora do boot (nome, modo e o código da gravação), também ao dono.
// O instalar-servicos.ps1 roda INTEIRO numa pasta de teste com o NSSM, o Get-Service e o firewall de mentira — nada toca
// serviço, tarefa ou regra de firewall de verdade (sem o edge\atualizar.ps1 na raiz, as tarefas nem são registradas).
// EDGE_DO_TESTE: outra pasta com os mesmos scripts (ex.: os da versão antiga, para provar que o teste reprova neles).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const INSTALAR_SERVICOS = join(EDGE, 'instalar-servicos.ps1');
jest.setTimeout(180_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`instalar-servicos-r5.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;

const aspas = (s: string) => `'${s.replace(/'/g, "''")}'`;
const NODE_DO_REGEM = ['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb'];

let pasta = '';
beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'regem-servicos-r5-'));
});
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

/** Reinstalação com os quatro serviços já registrados como MANUAIS; `recusar` = os que o Windows não deixa virar automáticos;
 * `demorando` = os que o NSSM responde "SERVICE_START_PENDING" na partida (stderr + saída 1) e que sobem mesmo assim. */
const instalar = (nome: string, recusar: string[], demorando: string[] = []): any => {
  const d = join(pasta, nome);
  const raiz = join(d, 'regem-edge', 'backend');
  mkdirSync(raiz, { recursive: true });
  mkdirSync(join(d, 'regem-edge', 'node'), { recursive: true });
  writeFileSync(join(d, 'regem-edge', 'node', 'node.exe'), ''); // o script só confere que existe
  for (const s of recusar) writeFileSync(join(d, `recusar-${s}.txt`), 'sim');
  for (const s of demorando) writeFileSync(join(d, `demorando-${s}.txt`), 'sim');
  // O NSSM falso: anota os argumentos; "set <servico> Start ..." sai 5 para o recusado e, aceito, deixa o automático gravado
  // (auto-<servico>.txt) — que o Get-Service falso devolve como o modo de início efetivo. "start <servico>" demorando: a
  // frase que o NSSM de verdade escreveu no stderr no servidor da loja em 03/12/2026 (ERR-1268) e a saída 1.
  const nssm = join(d, 'nssm.cmd');
  writeFileSync(
    nssm,
    [
      `@>>"${join(d, 'nssm.log')}" echo %*`,
      `@if "%1"=="start" if exist "${d}\\demorando-%2.txt" goto demorando`,
      '@if not "%1"=="set" exit /b 0',
      '@if not "%3"=="Start" exit /b 0',
      `@if exist "${d}\\recusar-%2.txt" exit /b 5`,
      `@>"${d}\\auto-%2.txt" echo sim`,
      '@exit /b 0',
      ':demorando',
      '@echo %2: Unexpected status SERVICE_START_PENDING in response to START control. 1>&2',
      '@exit /b 1',
    ].join('\r\n') + '\r\n',
  );
  const roteiro = join(d, 'roteiro.ps1');
  writeFileSync(
    roteiro,
    [
      "$ErrorActionPreference = 'Stop'",
      `$global:d = ${aspas(d)}`,
      '$global:aoDono = @()',
      // os quatro existem e RODAM (o Windows aceitou a partida); o modo de início é o que o NSSM conseguiu gravar
      'function Get-Service { param([string]$Name, $ErrorAction)',
      `  if ($Name -notin @(${NODE_DO_REGEM.map(aspas).join(', ')})) { return $null }`,
      "  $tipo = if ([IO.File]::Exists((Join-Path $global:d \"auto-$Name.txt\"))) { 'Automatic' } else { 'Manual' }",
      "  return [pscustomobject]@{ Name = $Name; Status = 'Running'; StartType = $tipo } }",
      'function Start-Sleep { param($Seconds, $Milliseconds) }',
      'function New-NetFirewallRule { }',
      'function Avisar-Dono($m) { $global:aoDono += "$m" }',
      `$saida = @(& ${aspas(INSTALAR_SERVICOS)} -Raiz ${aspas(raiz)} -Nssm ${aspas(nssm)} *>&1 | ForEach-Object { "$_" })`,
      "$o = @{ saida = ($saida -join \"`n\"); aoDono = @($global:aoDono) }",
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ].join('\r\n'),
  );
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], { encoding: 'utf8' });
  const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
  if (!m) throw new Error(`o roteiro ${nome} não respondeu:\n${r.stdout}\n${r.stderr}`);
  const res = JSON.parse(m[1]);
  res.automaticos = NODE_DO_REGEM.filter((s) => existsSync(join(d, `auto-${s}.txt`)));
  res.nssm = readFileSync(join(d, 'nssm.log'), 'utf8');
  return res;
};

describe('EDGE-R5-09: o instalador só diz "no boot" com o início automático LIDO de cada serviço', () => {
  comPs('o cenário do auditor: o Windows recusa (rc=5) o automático do Sync manual → aviso com o nome, nunca "ativos e no boot"', () => {
    const r = instalar('sync-recusado', ['RegemEdgeSync']);
    expect(r.nssm).toMatch(/set RegemEdgeSync Start SERVICE_AUTO_START/);
    expect(r.automaticos).toEqual(['RegemEdgeApi', 'RegemEdgeImpressao', 'RegemEdgeWeb']);
    // antes: "Pronto. Serviços RegemEdgeApi + RegemEdgeSync + ... ativos e no boot." e nada ao dono
    expect(r.saida).not.toMatch(/ativos e no boot/);
    expect(r.saida).toMatch(/NAO vao subir sozinhos quando o computador ligar[^\n]*: RegemEdgeSync \(Manual - gravacao do inicio automatico rc=5\)\./);
    expect(r.saida).toMatch(/Servicos rodando agora, mas fora do boot: RegemEdgeSync \(Manual - gravacao do inicio automatico rc=5\)\./);
    expect(r.aoDono).toHaveLength(1);
    expect(r.aoDono[0]).toMatch(/sem o inicio automatico \(RegemEdgeSync \(Manual - gravacao do inicio automatico rc=5\)\)/);
  });

  comPs('controle: a gravação aceita → os quatro automáticos e o "ativos e no boot", sem aviso', () => {
    const r = instalar('todos-aceitos', []);
    expect(r.automaticos).toEqual(NODE_DO_REGEM);
    expect(r.saida).toMatch(/ativos e no boot/);
    expect(r.saida).not.toMatch(/fora do boot|NAO vao subir sozinhos/);
    expect(r.aoDono).toEqual([]);
  });

  it('as peças no script (roda também no CI)', () => {
    const s = readFileSync(INSTALAR_SERVICOS, 'utf8');
    // a gravação do automático guarda o código de saída (antes: `| Out-Null` sem conferir)
    expect(s).not.toMatch(/& \$Nssm set \$nome Start SERVICE_AUTO_START \| Out-Null/);
    expect(s).toMatch(/\$script:inicioRc\[\$nome\] = \$LASTEXITCODE/);
    const le = s.indexOf('$foraDoBoot = @(Servicos-ForaDoBoot $script:ServicosNode $script:inicioRc)');
    const pronto = s.indexOf('ativos e no boot.');
    expect(le).toBeGreaterThan(-1);
    expect(pronto).toBeGreaterThan(le);
    expect(s.slice(le, pronto)).toMatch(/if \(\$naoSubiram\.Count -eq 0 -and \$foraDoBoot\.Count -eq 0\) \{\s*Write-Host "`nPronto\. Servi/);
  });
});

// ERR-1268 (instalação da 1.30.17 no servidor da loja, 03/12/2026): a API demorou a subir, o NSSM escreveu "RegemEdgeApi:
// Unexpected status SERVICE_START_PENDING in response to START control." no stderr e saiu 1. A partida era `& $Nssm start $s
// 2>&1` com o $ErrorActionPreference = 'Stop' do topo: no PowerShell 5.1 o stderr redirecionado vira erro e derrubou o script
// — "Nao foi possivel concluir a instalacao do Regem Edge", a API no ar e o Sync, a Impressão e o Web parados (a loja sem o
// app), e as tarefas de atualizar e reverter sem registro.
describe('ERR-1268: o "SERVICE_START_PENDING" do NSSM na partida não derruba o instalador', () => {
  comPs('a API demora a subir (stderr + saída 1) → os outros três são ligados e o fim diz "ativos e no boot", sem aviso', () => {
    // antes: o roteiro nem respondia (o script morria na API) e Sync, Impressão e Web ficavam sem o "start"
    const r = instalar('api-demorando', [], ['RegemEdgeApi']);
    for (const s of NODE_DO_REGEM) expect(r.nssm).toMatch(new RegExp(`^start ${s}\\s*$`, 'm'));
    expect(r.saida).toMatch(/ativos e no boot/);
    expect(r.saida).not.toMatch(/NAO estao rodando/);
    expect(r.aoDono).toEqual([]);
  });

  comPs('Chamar-Nssm com o Stop: devolve o código (1 com o stderr, 0 sem, -1 sem o programa), nunca lança e devolve o Stop', () => {
    const d = join(pasta, 'chamar-nssm');
    mkdirSync(d, { recursive: true });
    const falso = join(d, 'nssm.cmd');
    writeFileSync(
      falso,
      [
        '@if "%2"=="Demorando" goto demorando',
        '@exit /b 0',
        ':demorando',
        '@echo %2: Unexpected status SERVICE_START_PENDING in response to START control. 1>&2',
        '@exit /b 1',
      ].join('\r\n') + '\r\n',
    );
    const roteiro = join(d, 'roteiro.ps1');
    writeFileSync(
      roteiro,
      [
        "$ErrorActionPreference = 'Stop'",
        `. ${aspas(join(EDGE, 'servicos-do-windows.ps1'))}`,
        `$a = Chamar-Nssm ${aspas(falso)} start Demorando`,
        `$b = Chamar-Nssm ${aspas(falso)} start Normal`,
        `$c = Chamar-Nssm ${aspas(join(d, 'nao-existe.exe'))} start Qualquer`,
        "Write-Output ('RESULTADO=' + (@{ a = $a; b = $b; c = $c; ea = \"$ErrorActionPreference\" } | ConvertTo-Json -Compress))",
      ].join('\r\n'),
    );
    const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], { encoding: 'utf8' });
    const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
    if (!m) throw new Error(`o roteiro do Chamar-Nssm não respondeu:\n${r.stdout}\n${r.stderr}`);
    expect(JSON.parse(m[1])).toEqual({ a: 1, b: 0, c: -1, ea: 'Stop' });
  });

  it('as peças nos scripts (roda também no CI)', () => {
    const servicos = readFileSync(INSTALAR_SERVICOS, 'utf8');
    expect(servicos).not.toMatch(/& \$Nssm start/);
    expect(servicos).toMatch(/\$script:partida\[\$s\] = Chamar-Nssm \$Nssm start \$s/);
    // nenhuma partida do NSSM com o stderr redirecionado e sem proteção no instalar-tudo (as três do Postgres)
    const tudo = readFileSync(join(EDGE, 'instalar-tudo.ps1'), 'utf8');
    expect(tudo).not.toMatch(/& \$nssm start [^\r\n]*2>/);
    expect(tudo.match(/Chamar-Nssm \$nssm start RegemEdgePg/g)).toHaveLength(3);
    const comum = readFileSync(join(EDGE, 'servicos-do-windows.ps1'), 'utf8');
    expect(comum).toMatch(/function Chamar-Nssm\(\$nssmExe, \$acao, \$servico\) \{\s*\$rc = \$null\s*\$ea = \$ErrorActionPreference; \$ErrorActionPreference = 'Continue'/);
    // o servicos-do-windows.ps1 segue ASCII puro (o PowerShell 5.1 lê .ps1 sem BOM como ANSI)
    expect(/[^\x00-\x7F]/.test(comum)).toBe(false);
  });
});
