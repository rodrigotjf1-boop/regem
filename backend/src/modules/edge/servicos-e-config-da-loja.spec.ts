import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS SERVIÇOS E A CONFIGURAÇÃO DO SERVIDOR DA LOJA (auditoria dos serviços do edge, rodada 1, 28/11/2026):
// EDGE-R1-05 — o instalar-servicos.ps1 dizia "Pronto. Serviços … ativos" sem conferir a partida;
// EDGE-R1-06 — o caminho do script ia ao AppParameters do NSSM sem aspas (pasta com espaço = serviço que não sobe);
// EDGE-R1-07 — o backup diário preferia o pg_dump do PATH ao embutido (outra versão do PostgreSQL no PC = backup falhando);
// EDGE-R1-08 — o proxy do app respondia 502 sem registrar a causa;
// EDGE-R1-09 — a batida media o disco C mesmo com a instalação noutro volume;
// EDGE-R1-10 — o .env.local era gravado em ASCII: o caminho com acento virava "?".
const EDGE = join(__dirname, '..', '..', '..', 'edge');
jest.setTimeout(120_000);

/** Carrega um módulo .mjs SEM import do edge pelo texto (o molde do tcp-taxas.spec: o jest daqui não importa ESM). */
function carregarMjs(arquivo: string): Record<string, any> {
  const fonte = readFileSync(join(EDGE, arquivo), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((m) => m[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}

const PS = 'powershell.exe';
const noWindows = process.platform === 'win32';
const temPs = noWindows && spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn('servicos-e-config-da-loja.spec: sem o Windows PowerShell — a execução dos .ps1 fica PULADA');
const comPs = temPs ? it : it.skip;

/** Roda `corpo` num roteiro do PowerShell 5.1 com as funções `funcoes` extraídas de `script` pelo AST. Devolve o stdout. */
function rodarPs(pasta: string, script: string, funcoes: string[], corpo: string[], extra: string[] = []): string {
  const roteiro = join(pasta, `roteiro-${Math.random().toString(36).slice(2)}.ps1`);
  writeFileSync(
    roteiro,
    [
      'param([string]$Script)',
      "$ErrorActionPreference = 'Stop'",
      '$t = $null; $e = $null',
      '$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$t, [ref]$e)',
      ...funcoes.flatMap((nome) => [
        `$f = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq '${nome}' }, $true)`,
        `if (-not $f) { throw 'funcao ${nome} nao encontrada' }`,
        '. ([ScriptBlock]::Create($f.Extent.Text))',
      ]),
      ...corpo,
    ].join('\r\n'),
    'utf8',
  );
  // Com BOM: sem ele o PowerShell 5.1 lê o roteiro na página de código do Windows e o acento do caminho vira lixo.
  writeFileSync(roteiro, '﻿' + readFileSync(roteiro, 'utf8'), 'utf8');
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro, '-Script', script, ...extra], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`PowerShell saiu com ${r.status}: ${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

describe('os serviços e a configuração do servidor da loja — no PowerShell 5.1', () => {
  let pasta = '';
  beforeAll(() => {
    pasta = mkdtempSync(join(tmpdir(), 'regem-servicos-'));
  });
  afterAll(() => rmSync(pasta, { recursive: true, force: true }));

  comPs('EDGE-R1-06: numa pasta com espaço, o NSSM recebe o script relativo (sem espaço) e a pasta inteira no AppDirectory', () => {
    // Um "nssm" de mentira que grava os argumentos como o programa os recebe (a linha de comando lida como o C).
    const grava = join(pasta, 'argumentos.jsonl');
    writeFileSync(join(pasta, 'rec.js'), `require('fs').appendFileSync(${JSON.stringify(grava)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
    writeFileSync(join(pasta, 'nssm.cmd'), `@"${process.execPath}" "${join(pasta, 'rec.js')}" %*\r\n`);
    const raiz = join(pasta, 'Arquivos de Programas', 'regem edge', 'backend');
    mkdirSync(join(raiz, 'dist'), { recursive: true });
    writeFileSync(join(raiz, 'dist', 'main.js'), 'process.exit(0)\n');
    rodarPs(pasta, join(EDGE, 'instalar-servicos.ps1'), ['Svc'], [
      `$Nssm = '${join(pasta, 'nssm.cmd')}'`,
      `$nodeExe = '${process.execPath}'`,
      'function Write-Host($m) { }',
      // a política dos serviços mora no arquivo comum (EDGE-R2-18): o Svc a chama
      `. '${join(EDGE, 'servicos-do-windows.ps1')}'`,
      `Svc 'RegemTeste' 'dist\\main.js' '${raiz}'`,
    ]);
    const chamadas = readFileSync(grava, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const valor = (campo: string) => chamadas.find((a: string[]) => a[0] === 'set' && a[2] === campo)?.[3];
    expect(valor('AppParameters')).toBe('dist\\main.js');
    expect(valor('AppDirectory')).toBe(raiz); // a pasta com espaço chega inteira, num argumento só
    // O serviço sobe assim: o node na pasta do AppDirectory abre o script relativo.
    expect(spawnSync(process.execPath, [valor('AppParameters')], { cwd: valor('AppDirectory') }).status).toBe(0);
  });

  comPs('EDGE-R1-05: a conferência da partida aponta o serviço parado e o que não existe, com o código da partida', () => {
    const saida = rodarPs(pasta, join(EDGE, 'instalar-servicos.ps1'), ['Servicos-QueNaoSubiram'], [
      // O Get-Service de mentira (a função vence o cmdlet): a API rodando, o Web parado, o Sync nem registrado.
      "function Get-Service($Name, $ErrorAction) { $e = @{ 'RegemEdgeApi' = 'Running'; 'RegemEdgeWeb' = 'Stopped' }; if ($e.ContainsKey($Name)) { return [pscustomobject]@{ Status = $e[$Name] } }; return $null }",
      "$r = @(Servicos-QueNaoSubiram @('RegemEdgeApi', 'RegemEdgeWeb', 'RegemEdgeSync') @{ 'RegemEdgeWeb' = 1 } 1 0)",
      "Write-Output ('FALHAS=' + ($r -join ' | '))",
    ]);
    expect(saida).toContain('FALHAS=RegemEdgeWeb (Stopped - partida rc=1) | RegemEdgeSync (nao registrado)');
  });

  comPs('EDGE-R1-07: o backup usa o pg_dump EMBUTIDO mesmo com outro no PATH; sem o embutido, o do sistema', () => {
    const base = join(pasta, 'regem-edge');
    mkdirSync(join(base, 'pgsql', 'bin'), { recursive: true });
    writeFileSync(join(base, 'pgsql', 'bin', 'pg_dump.exe'), '');
    const sistema = join(pasta, 'postgres-do-sistema');
    mkdirSync(sistema, { recursive: true });
    writeFileSync(join(sistema, 'pg_dump.cmd'), '@exit /b 0\r\n');
    const saida = rodarPs(pasta, join(EDGE, 'backup.ps1'), ['Escolher-PgDump'], [
      'function Reg($m) { }',
      `$env:Path = '${sistema};' + $env:Path`,
      `Write-Output ('COM=' + (Escolher-PgDump '${base}'))`,
      `Write-Output ('SEM=' + (Escolher-PgDump '${join(pasta, 'sem-embutido')}'))`,
    ]);
    expect(saida).toContain(`COM=${join(base, 'pgsql', 'bin', 'pg_dump.exe')}`); // antes: o do PATH
    expect(saida).toContain(`SEM=${join(sistema, 'pg_dump.cmd')}`);
  });

  comPs('EDGE-R1-10: o proteger-env.ps1 regrava o .env.local sem perder o acento do caminho do certificado', () => {
    const env = join(pasta, '.env.local');
    writeFileSync(env, 'PORT=3001\r\nEDGE_TLS_CERT=C:\\Usuário\\certs\\server.crt\r\n', 'utf8');
    const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(EDGE, 'proteger-env.ps1'), '-EnvFile', env], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    const gravado = readFileSync(env);
    expect(gravado.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(false); // sem BOM (viraria parte da 1ª chave)
    expect(gravado.toString('utf8')).toContain('EDGE_TLS_CERT=C:\\Usuário\\certs\\server.crt'); // antes: "Usu?rio"
  });
});

describe('as peças amarradas (EDGE-R1-05, 08, 09, 10)', () => {
  it('EDGE-R1-05: o "Pronto … ativos" só sai sem serviço parado', () => {
    const s = readFileSync(join(EDGE, 'instalar-servicos.ps1'), 'utf8');
    const confere = s.indexOf('$naoSubiram = @(Servicos-QueNaoSubiram $script:ServicosNode $script:partida 15 2)');
    const pronto = s.indexOf('Pronto. Serviços RegemEdgeApi');
    expect(confere).toBeGreaterThan(-1);
    expect(pronto).toBeGreaterThan(confere);
    // O trecho entre a conferência e o "Pronto." termina no ramo de quando nada falhou — nenhum parado e (EDGE-R5-09) nenhum
    // fora do boot.
    expect(s.slice(confere, pronto)).toMatch(/if \(\$naoSubiram\.Count -gt 0\) \{[\s\S]*\}\r?\nif \(\$naoSubiram\.Count -eq 0 -and \$foraDoBoot\.Count -eq 0\) \{\s*Write-Host "`n$/);
  });

  it('EDGE-R1-06: os quatro serviços Node (e a impressão regravada na atualização) com o script RELATIVO à raiz', () => {
    const s = readFileSync(join(EDGE, 'instalar-servicos.ps1'), 'utf8');
    for (const [nome, script] of [['RegemEdgeApi', 'dist\\main.js'], ['RegemEdgeSync', 'edge\\sync-daemon.mjs'], ['RegemEdgeImpressao', 'edge\\impressao-daemon.mjs'], ['RegemEdgeWeb', 'edge\\edge-web.mjs']])
      expect(s).toContain(`Svc "${nome}" '${script}' $Raiz`);
    expect(s).not.toMatch(/Svc "RegemEdge\w+" "\$Raiz\\/); // antes: o caminho absoluto, partido no espaço
    // A atualização registra pelo Garantir-ServicoImpressao (EDGE-R1-56): o nome padrão é o RegemEdgeImpressao.
    const atu = readFileSync(join(EDGE, 'atualizar.ps1'), 'utf8');
    expect(atu).toContain("[string]$Nome = 'RegemEdgeImpressao'");
    expect(atu).toContain("@('set', $Nome, 'AppParameters', 'edge\\impressao-daemon.mjs')");
  });

  it('EDGE-R1-10: o instalador grava o .env.local em UTF-8 sem BOM (e lê em UTF-8)', () => {
    const s = readFileSync(join(EDGE, 'instalar-tudo.ps1'), 'utf8');
    expect(s).not.toContain('Set-Content -Path $envLocal -Encoding ascii');
    expect(s).toContain('[System.IO.File]::WriteAllText($envLocal, $textoDoEnv, (New-Object System.Text.UTF8Encoding($false)))');
    expect(s).toMatch(/function Ler-EnvLocal\(\$arquivo\) \{[\s\S]{0,200}Get-Content \$arquivo -Encoding UTF8/);
  });

  it('EDGE-R1-08: as duas falhas do proxy (página e tempo real) vão ao log com limite', async () => {
    // A página passa pelo miolo encaminhar-ao-app.mjs (EDGE-R1-65, prompt único); o tempo real continua no edge-web.
    const s = readFileSync(join(EDGE, 'edge-web.mjs'), 'utf8') + readFileSync(join(EDGE, 'encaminhar-ao-app.mjs'), 'utf8');
    expect(s.match(/registrarFalha\(/g)?.length).toBe(2);
    expect(s).not.toMatch(/up\.on\('error', \(\) =>/); // nenhum erro do proxy calado
    const { criarLogComLimite } = carregarMjs('log-com-limite.mjs');
    const linhas: string[] = [];
    let agora = 1_000_000;
    let mono = 0;
    const registrar = criarLogComLimite({
      janelaMs: 30_000,
      escrever: (l: string) => linhas.push(l),
      agora: () => agora,
      monotonico: () => mono,
      agendar: () => undefined, // o fechamento pelo temporizador é o caso da rodada 2, abaixo
    });
    expect(registrar('proxy ECONNREFUSED', 'antes da resposta de GET /pdv')).toBe(true);
    for (let i = 0; i < 5; i++) registrar('proxy ECONNREFUSED', 'de novo');
    expect(registrar('proxy ECONNRESET', 'outra causa')).toBe(true); // outro tipo não espera a janela
    agora += 30_000;
    mono += 30_000;
    expect(registrar('proxy ECONNREFUSED', 'depois da janela')).toBe(true);
    expect(linhas).toHaveLength(4);
    expect(linhas[0]).toContain('proxy ECONNREFUSED: antes da resposta de GET /pdv');
    expect(linhas[2]).toContain('proxy ECONNREFUSED: +5 igual(is) entre'); // o resumo da janela que fechou
    expect(linhas[3]).toContain('proxy ECONNREFUSED: depois da janela');
  });

  // EDGE-R2-20 (rodada 2): o resumo saía grudado na PRÓXIMA falha (uma hora depois, "+39 nos últimos 30 s" de outro
  // incidente), sumia se o tipo não voltava, e o relógio do Windows corrigido para trás calava o tipo.
  it('EDGE-R2-20: o resumo sai quando a janela fecha, com início e fim reais; relógio para trás não cala', async () => {
    const { criarLogComLimite } = carregarMjs('log-com-limite.mjs');
    const linhas: string[] = [];
    let agora = Date.parse('2026-11-29T10:00:00.000Z');
    let mono = 5_000;
    const fechamentos: Array<() => void> = [];
    const registrar = criarLogComLimite({
      janelaMs: 30_000,
      escrever: (l: string) => linhas.push(l),
      agora: () => agora,
      monotonico: () => mono,
      agendar: (fn: () => void) => { fechamentos.push(fn); },
    });
    // O pico: 40 falhas iguais em 139 ms; o app volta e o tipo NÃO reaparece.
    registrar('proxy ECONNREFUSED', 'pico');
    for (let i = 0; i < 39; i++) { agora += 3; mono += 3; registrar('proxy ECONNREFUSED', 'de novo'); }
    expect(linhas).toHaveLength(1);
    fechamentos.forEach((f) => f()); // a janela fecha (30 s depois): o resumo sai sozinho, com o período do pico
    expect(linhas).toHaveLength(2);
    expect(linhas[1]).toContain('+39 igual(is) entre 2026-11-29T10:00:00.000Z e 2026-11-29T10:00:00.117Z');
    // Uma hora depois, outro incidente: a linha dele não carrega o volume do pico.
    agora += 3_600_000;
    mono += 3_600_000;
    registrar('proxy ECONNREFUSED', 'outro incidente');
    expect(linhas[2]).toMatch(/proxy ECONNREFUSED: outro incidente$/);
    // O relógio do Windows volta 1 hora: a janela segue pelo monotônico — 31 s depois sai de novo.
    agora -= 3_600_000;
    mono += 31_000;
    expect(registrar('proxy ECONNREFUSED', 'depois do ajuste do relógio')).toBe(true);
  });

  it('EDGE-R1-09: a batida mede o disco da unidade da instalação e diz qual', async () => {
    const { unidadeDaInstalacao } = carregarMjs('disco-da-instalacao.mjs');
    expect(unidadeDaInstalacao('D:\\regem-edge\\backend')).toBe('D');
    expect(unidadeDaInstalacao('e:/regem/backend')).toBe('E');
    expect(unidadeDaInstalacao('/srv/regem')).toBe('C');
    expect(unidadeDaInstalacao(undefined)).toBe('C');
    const d = readFileSync(join(EDGE, 'sync-daemon.mjs'), 'utf8');
    expect(d).toContain('const DISCO_DA_INSTALACAO = unidadeDaInstalacao(process.cwd());');
    expect(d).toContain('$pd=Get-PSDrive ${DISCO_DA_INSTALACAO} -EA SilentlyContinue;');
    // EDGE-R2-14: unidade que não respondeu = SEM medição (null), nunca 0 MB (`[int]($null/1MB)` dava 0).
    expect(d).toContain('$d=if($pd){[int]($pd.Free/1MB)}else{$null}');
    expect(d).not.toContain('[int]((Get-PSDrive');
    expect(d).not.toContain('Get-PSDrive C -EA');
    expect(d).toContain('discoUnidade: DISCO_DA_INSTALACAO');
  });
});
