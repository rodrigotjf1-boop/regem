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

/** Reinstalação com os quatro serviços já registrados como MANUAIS; `recusar` = os que o Windows não deixa virar automáticos. */
const instalar = (nome: string, recusar: string[]): any => {
  const d = join(pasta, nome);
  const raiz = join(d, 'regem-edge', 'backend');
  mkdirSync(raiz, { recursive: true });
  mkdirSync(join(d, 'regem-edge', 'node'), { recursive: true });
  writeFileSync(join(d, 'regem-edge', 'node', 'node.exe'), ''); // o script só confere que existe
  for (const s of recusar) writeFileSync(join(d, `recusar-${s}.txt`), 'sim');
  // O NSSM falso: anota os argumentos; "set <servico> Start ..." sai 5 para o recusado e, aceito, deixa o automático gravado
  // (auto-<servico>.txt) — que o Get-Service falso devolve como o modo de início efetivo.
  const nssm = join(d, 'nssm.cmd');
  writeFileSync(
    nssm,
    [
      `@>>"${join(d, 'nssm.log')}" echo %*`,
      '@if not "%1"=="set" exit /b 0',
      '@if not "%3"=="Start" exit /b 0',
      `@if exist "${d}\\recusar-%2.txt" exit /b 5`,
      `@>"${d}\\auto-%2.txt" echo sim`,
      '@exit /b 0',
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
