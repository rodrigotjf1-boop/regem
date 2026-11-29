import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS INSTALADORES DA IMPRESSÃO (IMP-R1-19, auditoria de Impressão, 28/11/2026): o NSSM recusava a partida do serviço e o
// instalador do agente dizia "instalado e iniciado" (saindo com 0); o da estação terminava só com o resultado do pareamento,
// sem dizer que o serviço não subiu. E o resultado da estação saía por Write-Host — no PowerShell 5.1 ele não entra na
// saída que o instalar-tudo.ps1 lê, e o aviso de "não pareada" nunca disparava.
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const ler = (arq: string) => readFileSync(join(EDGE, arq), 'utf8');
jest.setTimeout(120_000);

const PS = 'powershell.exe';
const temPs = process.platform === 'win32' && spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn('instaladores-impressao.spec: sem o Windows PowerShell — a execução dos .ps1 fica PULADA');
const comPs = temPs ? it : it.skip;

/** Roda `corpo` no PowerShell 5.1 com a função `funcao` extraída de `script` pelo AST (o molde do servicos-e-config-da-loja). */
function rodarFuncao(pasta: string, script: string, funcao: string, corpo: string[]): string {
  const roteiro = join(pasta, `roteiro-${Math.random().toString(36).slice(2)}.ps1`);
  writeFileSync(
    roteiro,
    '﻿' +
      [
        'param([string]$Script)',
        "$ErrorActionPreference = 'Stop'",
        '$t = $null; $e = $null',
        '$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$t, [ref]$e)',
        `$f = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq '${funcao}' }, $true)`,
        `if (-not $f) { throw 'funcao ${funcao} nao encontrada' }`,
        '. ([ScriptBlock]::Create($f.Extent.Text))',
        ...corpo,
      ].join('\r\n'),
    'utf8',
  );
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro, '-Script', script], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`PowerShell saiu com ${r.status}: ${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

describe('os instaladores da impressão conferem o serviço (IMP-R1-19) — no PowerShell 5.1', () => {
  let pasta = '';
  beforeAll(() => {
    pasta = mkdtempSync(join(tmpdir(), 'regem-instaladores-impressao-'));
  });
  afterAll(() => rmSync(pasta, { recursive: true, force: true }));

  for (const arq of ['instalar-estacao-impressao.ps1', 'instalar-agente-impressao.ps1']) {
    comPs(`IMP-R1-19: ${arq} — o estado do serviço depois da partida: rodando, parado ou nem registrado`, () => {
      const saida = rodarFuncao(pasta, join(EDGE, arq), 'Estado-DoServico', [
        // O Get-Service de mentira (a função vence o cmdlet).
        "function Get-Service($Name, $ErrorAction) { $e = @{ 'Rodando' = 'Running'; 'Parado' = 'Stopped' }; if ($e.ContainsKey($Name)) { return [pscustomobject]@{ Status = $e[$Name] } }; return $null }",
        "Write-Output ('A=' + (Estado-DoServico 'Rodando' 2 0))",
        "Write-Output ('B=' + (Estado-DoServico 'Parado' 2 0))",
        "Write-Output ('C=' + (Estado-DoServico 'Sumido' 2 0))",
      ]);
      expect(saida).toContain('A=Running');
      expect(saida).toContain('B=Stopped');
      expect(saida).toContain('C=nao registrado');
    });

    comPs(`${arq} parseia no Windows PowerShell 5.1`, () => {
      const r = spawnSync(
        PS,
        ['-NoProfile', '-Command', `$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${join(EDGE, arq)}',[ref]$t,[ref]$e);$e.Count`],
        { encoding: 'utf8' },
      );
      expect(r.stdout.trim()).toBe('0');
    });
  }
});

describe('as amarrações dos instaladores da impressão (IMP-R1-19)', () => {
  it('estação: a falha do serviço sai numa linha própria ANTES do resultado, e o resultado é a última saída (Write-Output)', () => {
    const s = ler('instalar-estacao-impressao.ps1');
    const confere = s.indexOf('$estadoSvc = Estado-DoServico $servico 10 2');
    const parado = s.indexOf('Write-Output ("SERVICO-PARADO:');
    const fim = s.lastIndexOf('Write-Output $resultado');
    expect(confere).toBeGreaterThan(-1);
    expect(parado).toBeGreaterThan(confere);
    expect(fim).toBeGreaterThan(parado);
    expect(s).not.toMatch(/Write-Host \$resultado/); // antes: não chegava ao instalar-tudo.ps1
    expect(/[^\x00-\x7f]/.test(s)).toBe(false); // .ps1 em ASCII (V19)
  });

  it('instalar-tudo.ps1 avisa o dono quando a estação diz SERVICO-PARADO', () => {
    const s = ler('instalar-tudo.ps1');
    expect(s).toMatch(/\$paradoEst = @\(\$saidaEst\) \| Where-Object \{ "\$_" -like 'SERVICO-PARADO\*' \}/);
    expect(s).toMatch(/if \(\$paradoEst\) \{\s*Avisar-Dono/);
  });

  it('agente: sem o serviço rodando, avisa e sai com 1 — o "OK!" só depois da conferência', () => {
    const s = ler('instalar-agente-impressao.ps1');
    const confere = s.indexOf("$estado = Estado-DoServico 'RegemImpressoraAgente' 10 2");
    const ok = s.indexOf('Write-Host "OK! Servico RegemImpressoraAgente');
    expect(confere).toBeGreaterThan(-1);
    expect(ok).toBeGreaterThan(confere);
    expect(s.slice(confere, ok)).toMatch(/if \(\$estado -ne 'Running'\) \{[\s\S]*exit 1\s*\}/);
  });
});
