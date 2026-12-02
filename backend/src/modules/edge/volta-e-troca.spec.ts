import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VOLTA E A TROCA DA ATUALIZAÇÃO DO SERVIDOR DA LOJA (auditoria dos serviços do edge, rodada 1, 28/11/2026):
// EDGE-R1-03 — o reverter.ps1 -ComBanco com o pg_restore terminando com erro (rc ≠ 0) só anotava o rc no log e terminava
//   "Versao anterior restaurada" se a API antiga respondesse à saúde: o banco podia ter ficado pela metade e a tela dizia ok.
// EDGE-R1-04 — o atualizar.ps1 só registrava a sobreposição dos scripts do edge no diário DEPOIS do laço de cópia: a cópia que
//   falhava no meio (o 1º script já sobreposto) ficava fora da volta automática.
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const REVERTER = join(EDGE, 'reverter.ps1');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
jest.setTimeout(120_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`volta-e-troca.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;

describe('a volta e a troca da atualização — as peças', () => {
  it('EDGE-R1-03: a reversão só diz "restaurada" sem falha do banco (o pg_restore com erro vira status de erro)', () => {
    const s = readFileSync(REVERTER, 'utf8');
    // O -ComBanco numa função (conferência da rodada 2, R2-13): o motivo dela vai para `$falhaDoBanco`, que decide o final.
    expect(s).toMatch(/try \{ \$falhaDoBanco = Restaurar-Banco \$pgrestore \$url \$dump \}/);
    const chamada = s.indexOf('$banco = Restaurar-BancoDoBackup $bak.FullName');
    expect(s.indexOf('$falhaDoBanco = $banco.falha', chamada)).toBeGreaterThan(chamada);
    const decide = s.indexOf('if ($falhaDoBanco) {', chamada);
    const ok = s.indexOf('Versao anterior restaurada e servicos no ar.');
    expect(chamada).toBeGreaterThan(-1);
    expect(decide).toBeGreaterThan(chamada);
    expect(ok).toBeGreaterThan(decide); // o "ok" fica no último ramo, depois da falha do banco e da saúde
    expect(s.slice(decide, ok)).toMatch(/Prog "erro" 100 'erro' "banco nao restaurado: \$falhaDoBanco"/);
    // Sem dump nem pg_restore, o -ComBanco também não termina "restaurada" — e o motivo diz QUAL faltou (EDGE-R2-13).
    expect(s).toMatch(/\$falhaDoBanco = if \(-not \$nomeDoDump\) \{ 'nao ha copia do banco \(dump\) desta versao' \}/);
    expect(s).toMatch(/elseif \(-not \$pgrestore\) \{ 'o pg_restore nao esta nesta maquina' \}/);
  });

  it('EDGE-R1-04: a entrada "sobreposto" do diário vem ANTES da primeira cópia dos scripts do edge, com os arquivos novos', () => {
    const s = readFileSync(ATUALIZAR, 'utf8');
    const entrada = s.indexOf("$diario.Add(@{ item = 'edge'; acao = 'sobreposto'; novos = $novosNoEdge })");
    const copia = s.indexOf("Get-ChildItem -LiteralPath (Join-Path $novo 'edge') -File -ErrorAction SilentlyContinue | ForEach-Object {");
    expect(entrada).toBeGreaterThan(-1);
    expect(copia).toBeGreaterThan(entrada);
    // A volta tira os arquivos que só a versão nova trouxe (rodada 4: um por um, a falha anotada e o conjunto conferido no fim
    // — scripts-do-edge-r4.spec.ts, EDGE-R1-04).
    expect(s).toMatch(/foreach \(\$n in @\(\$d\.novos\)\) \{[\s\S]{0,200}\[System\.IO\.File\]::Delete\(\(Join-Path \$edgeAtual \$n\)\)/);
  });

  it('os dois scripts seguem em ASCII (o PowerShell 5.1 lê sem BOM)', () => {
    for (const f of [REVERTER, ATUALIZAR]) expect([...readFileSync(f, 'utf8')].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
  });
});

describe('Restaurar-Banco de verdade no PowerShell (EDGE-R1-03)', () => {
  let pasta = '';
  beforeAll(() => {
    pasta = mkdtempSync(join(tmpdir(), 'regem-volta-'));
  });
  afterAll(() => rmSync(pasta, { recursive: true, force: true }));

  /** Extrai `Restaurar-Banco` do reverter.ps1 e roda com um pg_restore falso que sai com `rc`. Devolve o texto que ela retorna. */
  const restaurar = (rc: number) => {
    const falso = join(pasta, `pg_restore_${rc}.cmd`);
    writeFileSync(falso, `@exit /b ${rc}\r\n`);
    const roteiro = join(pasta, `roteiro_${rc}.ps1`);
    writeFileSync(
      roteiro,
      [
        'param([string]$Script, [string]$Falso)',
        "$ErrorActionPreference = 'Stop'",
        'function Diga($m) { }',
        '$t = $null; $e = $null',
        '$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$t, [ref]$e)',
        "$f = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Restaurar-Banco' }, $true)",
        '. ([ScriptBlock]::Create($f.Extent.Text))',
        "$r = Restaurar-Banco $Falso 'postgresql://x@127.0.0.1:1/x' 'nada.dump'",
        "Write-Output ('RESULTADO=[' + $r + ']')",
      ].join('\r\n'),
    );
    const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro, '-Script', REVERTER, '-Falso', falso], { encoding: 'utf8' });
    const m = String(r.stdout ?? '').match(/RESULTADO=\[(.*)\]/);
    if (!m) throw new Error(`o roteiro não respondeu: ${r.stdout}\n${r.stderr}`);
    return m[1];
  };

  comPs('pg_restore com erro (rc=1) → o motivo da falha; rc=0 → vazio (restaurou)', () => {
    // EDGE-R6-01: o motivo diz também que a transação única não aplicou nada.
    expect(restaurar(1)).toBe('o pg_restore terminou com erro (rc=1); a restauracao roda numa transacao unica: nada foi aplicado e o banco ficou como estava');
    expect(restaurar(0)).toBe('');
  });
});
