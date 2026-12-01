import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS SCRIPTS DO SERVIDOR DA LOJA — auditoria do edge, RODADA 4 (30/11/2026):
// EDGE-R4-02 — a reversão escolhia o backup pelo NOME da pasta (a data do relógio): com o relógio recuado entre duas
//   atualizações (a v1 guardada às 02h, a v2 à 01h), "voltar uma versão" a partir da v3 carregava a v1. Agora o backup grava
//   a ASSOCIAÇÃO com a instalação que o produziu (instalacao.json) e a reversão escolhe o da versão ATIVA por ela; cópia
//   legada (sem a associação) pela maior versão guardada abaixo da ativa — nunca pelo relógio.
// EDGE-R3-03 (parcial) — no cruzamento com o relógio recuado, a reversão guardou a ÚNICA cópia do banco na pasta das 03:04 e
//   depois a PODOU porque uma reversão anterior tinha nome das 04:04: com -ComBanco e sem o pg_restore, o fim dizia que não
//   havia cópia. Agora a pasta desta reversão nunca é podada e o caminho é conferido de novo antes do resultado.
// As funções saem do próprio script pela árvore do analisador do PowerShell e rodam com SUBSTITUTOS numa pasta de teste — nada
// toca o Windows de verdade.
// EDGE_DO_TESTE: outra pasta com os mesmos scripts (ex.: os da versão antiga, para provar que o teste reprova neles).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const REVERTER = join(EDGE, 'reverter.ps1');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
const COMUM = join(EDGE, 'atualizacao-comum.ps1');
const SERVICOS_DO_WINDOWS = join(EDGE, 'servicos-do-windows.ps1');
jest.setTimeout(180_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`scripts-do-edge-r4.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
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
beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'regem-edge-r4-'));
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

// Um backup com código para voltar (a pasta dist) e, opcionalmente, a versão guardada e a associação.
const backup = (raiz: string, nome: string, o: { versao?: string; de?: string; para?: string; seq?: number }) => {
  const d = join(raiz, nome);
  mkdirSync(join(d, 'dist'), { recursive: true });
  writeFileSync(join(d, 'dist', 'main.js'), `// ${o.versao ?? 'sem versao'}`);
  if (o.versao) writeFileSync(join(d, 'versao.txt'), o.versao);
  if (o.para) writeFileSync(join(d, 'instalacao.json'), JSON.stringify({ de: o.de ?? o.versao, para: o.para, seq: o.seq ?? 1 }));
  return d;
};

// A escolha do reverter.ps1, com as funções de verdade.
const escolher = (nome: string, raiz: string, versaoAtual: string) =>
  rodar(nome, [
    carregar(REVERTER, 'Chave-DaVersao'),
    carregar(REVERTER, 'Escolher-BackupDaReversao'),
    `$b = Escolher-BackupDaReversao ${aspas(raiz)} ${aspas(versaoAtual)}`,
    '$o = @{ nome = $(if ($b) { $b.Name } else { $null }); versao = $(if ($b -and (Test-Path -LiteralPath (Join-Path $b.FullName "versao.txt"))) { [IO.File]::ReadAllText((Join-Path $b.FullName "versao.txt")).Trim() } else { $null })',
    '  como = $script:ComoEscolheu; motivo = $script:SemBackupMotivo }',
    "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
  ]);

describe('EDGE-R4-02: a reversão escolhe o backup da versão ATIVA, não o de nome mais novo', () => {
  comPs('o cenário do auditor pelo atualizar.ps1 de verdade: v1 guardada às 02h, v2 à 01h (relógio recuado) → da v3 volta à v2', () => {
    const raiz = join(pasta, 'r402-assoc');
    mkdirSync(raiz, { recursive: true });
    // As duas atualizações gravam o backup pela função do atualizar.ps1; o relógio devolve 02h e depois 01h.
    const r = rodar('r402-assoc-gravar', [
      '$script:Utf8SemBom = New-Object System.Text.UTF8Encoding($false)',
      "$script:relogio = New-Object System.Collections.Queue; $script:relogio.Enqueue('20261130-020000'); $script:relogio.Enqueue('20261130-010000')",
      "function Get-Date { param($Format) if ($Format -eq 'o') { return '2026-11-30T00:00:00.0000000-03:00' } return $script:relogio.Dequeue() }",
      carregar(ATUALIZAR, 'Novo-BackupDaVersao'),
      `$um = Novo-BackupDaVersao ${aspas(raiz)} '1.0.0' '2.0.0'`,
      `$dois = Novo-BackupDaVersao ${aspas(raiz)} '2.0.0' '3.0.0'`,
      "$o = @{ um = (Split-Path -Leaf $um); dois = (Split-Path -Leaf $dois); j1 = [IO.File]::ReadAllText((Join-Path $um 'instalacao.json')) | ConvertFrom-Json; j2 = [IO.File]::ReadAllText((Join-Path $dois 'instalacao.json')) | ConvertFrom-Json }",
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    expect(r.um).toBe('backup-20261130-020000');
    expect(r.dois).toBe('backup-20261130-010000');
    expect(r.j1).toMatchObject({ de: '1.0.0', para: '2.0.0', seq: 1 });
    expect(r.j2).toMatchObject({ de: '2.0.0', para: '3.0.0', seq: 2 }); // a ordem não vem do relógio
    for (const n of [r.um, r.dois]) mkdirSync(join(raiz, n, 'dist'));
    const e = escolher('r402-assoc', raiz, '3.0.0');
    // antes: pelo nome, o das 02h — a v1 (dist, site e APP_VERSION 1.0.0)
    expect(e).toMatchObject({ nome: 'backup-20261130-010000', versao: '2.0.0' });
    expect(e.como).toMatch(/instalacao da versao 3\.0\.0/);
    // Depois de voltar à v2 (o backup da v3 consumido), a próxima reversão segue a associação: a v1.
    rmSync(join(raiz, 'backup-20261130-010000'), { recursive: true, force: true });
    expect(escolher('r402-assoc-2', raiz, '2.0.0')).toMatchObject({ nome: 'backup-20261130-020000', versao: '1.0.0' });
  });

  comPs('cópias LEGADAS (sem a associação, como as lojas têm hoje): a maior versão guardada abaixo da ativa', () => {
    const raiz = join(pasta, 'r402-legado');
    backup(raiz, 'backup-20261130-020000', { versao: '1.0.0' });
    backup(raiz, 'backup-20261130-010000', { versao: '2.0.0' });
    const e = escolher('r402-legado', raiz, '3.0.0');
    // antes: o das 02h (a v1)
    expect(e).toMatchObject({ nome: 'backup-20261130-010000', versao: '2.0.0' });
    expect(e.como).toMatch(/maior versao guardada abaixo da ativa/);
  });

  comPs('a associação de OUTRA instalação nunca vale; sem versão em lugar nenhum (até a 1.29.x), o nome como antes', () => {
    // A v4 entrou pelo instalador (.exe), que não deixa backup: o backup que existe é o da instalação da v2.
    const outra = join(pasta, 'r402-outra');
    backup(outra, 'backup-20261130-020000', { versao: '1.0.0', para: '2.0.0' });
    const e = escolher('r402-outra', outra, '4.0.0');
    expect(e.nome).toBeNull();
    expect(e.motivo).toMatch(/Nenhum backup da versao ativa \(4\.0\.0\)/);
    // A mesma versão instalada de novo: vale o maior número de ordem.
    const repetida = join(pasta, 'r402-repetida');
    backup(repetida, 'backup-20261130-030000', { versao: '2.0.0', para: '3.0.0', seq: 4 });
    backup(repetida, 'backup-20261130-010000', { versao: '3.0.0', para: '3.0.0', seq: 5 });
    expect(escolher('r402-repetida', repetida, '3.0.0').nome).toBe('backup-20261130-010000');
    // Controle do formato mais antigo (sem versao.txt): não há outra informação — o nome.
    const antiga = join(pasta, 'r402-antiga');
    backup(antiga, 'backup-20260101-010000', {});
    backup(antiga, 'backup-20260201-010000', {});
    expect(escolher('r402-antiga', antiga, '1.29.9')).toMatchObject({ nome: 'backup-20260201-010000', versao: null });
    // Nenhum backup: a frase de sempre.
    const vazia = join(pasta, 'r402-vazia');
    mkdirSync(vazia, { recursive: true });
    expect(escolher('r402-vazia', vazia, '3.0.0').motivo).toMatch(/^Nenhum backup com versao anterior em /);
  });

  comPs('a poda depois da atualização não leva o backup que ela acabou de criar (o nome "mais velho" pelo relógio recuado)', () => {
    const raiz = join(pasta, 'r402-poda');
    backup(raiz, 'backup-20261130-030000', { versao: '0.9.0' });
    backup(raiz, 'backup-20261130-020000', { versao: '1.0.0' });
    const atual = backup(raiz, 'backup-20261130-010000', { versao: '2.0.0', para: '3.0.0' });
    rodar('r402-poda', [
      'function Diga($m) { }',
      carregar(COMUM, 'Apagar-Pasta'),
      carregar(COMUM, 'Podar'),
      `Podar ${aspas(raiz)} 'backup-*' 2 ${aspas(atual)}`,
      "Write-Output 'RESULTADO={}'",
    ]);
    // antes: ficavam o das 03h e o das 02h — o backup desta atualização (o da v2) ia embora
    expect(readdirSync(raiz).sort()).toEqual(['backup-20261130-010000', 'backup-20261130-030000']);
  });

  it('as chamadas nos scripts (roda também no CI)', () => {
    const rev = readFileSync(REVERTER, 'utf8');
    const atu = readFileSync(ATUALIZAR, 'utf8');
    expect(rev).not.toMatch(/Sort-Object Name -Descending \| Select-Object -First 1\r?\n\s*if \(-not \$bak\)/);
    expect(rev).toMatch(/\$bak = Escolher-BackupDaReversao \$Raiz \$versaoAtual/);
    expect(atu).toMatch(/\$bakDir = Novo-BackupDaVersao \$Raiz \$versaoAtual \$script:versaoNova/);
    expect(atu).toMatch(/Podar \$Raiz 'backup-\*' 2 \$bakDir/);
    for (const f of [REVERTER, ATUALIZAR, COMUM]) expect([...readFileSync(f, 'utf8')].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
  });
});

// EDGE-R1-04 (parcial) — a volta da troca no atualizar.ps1: interromper a cópia do 2º script deixava a volta devolver os dois à
// v2 (ok); mas com uma SEGUNDA falha ao devolver o 1º, ficavam um script v3, um v2 e o arquivo novo — e a atualização anotava
// só um aviso e subia os serviços. Agora cada falha é anotada, o CONJUNTO é conferido e, fora do lugar, os serviços não sobem.
describe('EDGE-R1-04 (rodada 4): a volta da troca confere o conjunto dos scripts e não sobe os serviços com ele misturado', () => {
  // O estado do auditor: a cópia dos scripts novos foi interrompida no 2º (b-dois ficou na v2), o 1º (a-um) e o novo (1-novo)
  // já estavam na v3; a pasta dist já tinha sido trocada.
  const montar = (nome: string) => {
    const raiz = join(pasta, `r104-${nome}`);
    const bakDir = join(raiz, 'backup-20261130-010000');
    const stage = join(raiz, 'stage');
    const edge = join(raiz, 'edge');
    for (const d of [join(bakDir, 'edge'), join(bakDir, 'dist'), join(raiz, 'dist'), edge, stage]) mkdirSync(d, { recursive: true });
    writeFileSync(join(bakDir, 'dist', 'main.js'), 'v2');
    writeFileSync(join(raiz, 'dist', 'main.js'), 'v3');
    writeFileSync(join(bakDir, 'edge', 'a-um.ps1'), 'v2 um');
    writeFileSync(join(bakDir, 'edge', 'b-dois.ps1'), 'v2 dois');
    writeFileSync(join(edge, 'a-um.ps1'), 'v3 um');
    writeFileSync(join(edge, 'b-dois.ps1'), 'v2 dois');
    writeFileSync(join(edge, '1-novo.ps1'), 'v3 novo');
    return { raiz, bakDir, stage, edge };
  };
  const desfazer = (nome: string, m: ReturnType<typeof montar>, travar: boolean) =>
    rodar(`r104-${nome}`, [
      'function Diga($m) { }',
      'function Start-Sleep { param($Seconds) }',
      'function Grava-AppVersion($a, $b) { }',
      carregar(COMUM, 'Mover'),
      carregar(ATUALIZAR, 'Conferir-ScriptsDoEdge'),
      carregar(ATUALIZAR, 'Desfazer-Troca'),
      '$diario = New-Object System.Collections.Generic.List[object]',
      "$diario.Add(@{ item = 'dist'; acao = 'guardado' })",
      "$diario.Add(@{ item = 'dist'; acao = 'instalado' })",
      "$diario.Add(@{ item = 'edge'; acao = 'sobreposto'; novos = @('1-novo.ps1') })",
      // a SEGUNDA falha: o 1º script preso (lê-se, não se grava) na hora de devolvê-lo
      travar ? `$trava = [IO.File]::Open(${aspas(join(m.edge, 'a-um.ps1'))}, 'Open', 'Read', 'Read')` : '',
      `$fora = @(Desfazer-Troca $diario ${aspas(m.raiz)} ${aspas(m.bakDir)} ${aspas(m.stage)} ${aspas(m.edge)} 'C:\\nao-existe\\.env.local' '2.0.0')`,
      travar ? '$trava.Close()' : '',
      `$e = ${aspas(m.edge)}`,
      '$o = @{ fora = @($fora); um = [IO.File]::ReadAllText((Join-Path $e "a-um.ps1")); dois = [IO.File]::ReadAllText((Join-Path $e "b-dois.ps1"))',
      `  novo = (Test-Path -LiteralPath (Join-Path $e "1-novo.ps1")); dist = [IO.File]::ReadAllText(${aspas(join(m.raiz, 'dist', 'main.js'))}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);

  comPs('a 2ª falha (o 1º script preso na volta) → a lista diz qual; o resto volta inteiro (o novo sai, a dist volta)', () => {
    const r = desfazer('preso', montar('preso'), true);
    // antes: a cópia parava no 1º, o novo ficava e a volta não devolvia nada para quem chama (os serviços subiam)
    expect(r.fora).toEqual(['edge\\a-um.ps1']);
    expect(r.um).toBe('v3 um');
    expect(r.dois).toBe('v2 dois');
    expect(r.novo).toBe(false);
    expect(r.dist).toBe('v2');
  });

  comPs('controle: sem a 2ª falha → lista vazia e o conjunto inteiro na v2', () => {
    const r = desfazer('ok', montar('ok'), false);
    expect(r).toEqual({ fora: [], um: 'v2 um', dois: 'v2 dois', novo: false, dist: 'v2' });
  });

  it('o catch do atualizar.ps1 só sobe os serviços com o conjunto de volta inteiro (roda no CI)', () => {
    const s = readFileSync(ATUALIZAR, 'utf8');
    const ini = s.indexOf('Diga "Voltando a versao anterior (conjunto inteiro)..."');
    const bloco = s.slice(ini, s.indexOf('Prog "erro" 100', ini));
    expect(ini).toBeGreaterThan(-1);
    expect(bloco).toMatch(/\$naoDesfeitos = @\(Desfazer-Troca \$diario \$Raiz \$bakDir \$stage \$edgeAtual \$envFile \$versaoAtual\)/);
    expect(bloco).toMatch(/if \(\$naoDesfeitos\.Count\) \{[\s\S]*PARADOS[\s\S]*\} else \{\s*Subir-Servicos/);
    expect(bloco.match(/Subir-Servicos/g)).toHaveLength(1);
  });
});

// EDGE-R2-18 (parcial) — no Postgres já ativo, a política do log foi gravada mas a PARADA foi recusada: o processo antigo
// seguiu Running, o pg_isready respondeu, a função terminou sem aviso e a atualização deu a rotação por valendo; a seguinte,
// vendo a política no registro, não repetiu. Agora a parada e a partida conferem o código de saída, o processo do serviço
// tem de MUDAR e a necessidade de reiniciar fica num marcador até o reinício efetivo.
describe('EDGE-R2-18 (rodada 4): o Postgres que não reiniciou de verdade fica pendente até reiniciar', () => {
  comPs('três atualizações com o bloco do atualizar.ps1 de verdade: a parada recusada → pendente; a seguinte reinicia; a outra não', () => {
    const d = join(pasta, 'r218');
    const logs = join(d, 'logs');
    const bin = join(d, 'bin');
    mkdirSync(logs, { recursive: true });
    mkdirSync(bin, { recursive: true });
    const nssm = join(d, 'nssm.cmd');
    // O NSSM falso: anota os argumentos; com recusar-parada.txt, a parada do Postgres sai 5 (o Windows recusou); sem ela, a
    // partida troca o processo do serviço (pid.txt).
    writeFileSync(
      nssm,
      [
        `@>>"${join(d, 'nssm.log')}" echo %*`,
        `@if exist "${join(d, 'recusar-parada.txt')}" if "%1 %2"=="stop RegemEdgePg" exit /b 5`,
        `@if "%1 %2"=="start RegemEdgePg" if not exist "${join(d, 'recusar-parada.txt')}" >"${join(d, 'pid.txt')}" echo 2222`,
        '@exit /b 0',
      ].join('\r\n') + '\r\n',
    );
    writeFileSync(join(d, 'pid.txt'), '1111');
    writeFileSync(join(d, 'recusar-parada.txt'), 'sim');
    writeFileSync(join(bin, 'pg_isready.cmd'), '@exit /b 0\r\n');
    const marcador = join(logs, 'pg-rotacao-pendente.txt');
    const r = rodar('r218', [
      '$script:ditos = @()',
      'function Diga($m) { $script:ditos += "$m" }',
      'function Start-Sleep { param($Seconds) }',
      // os serviços existem e rodam; o processo do serviço vem do pid.txt; o registro diz se a política já estava gravada
      'function Get-Service { param([string]$Name, $ErrorAction) return [pscustomobject]@{ Name = $Name; Status = "Running" } }',
      `function Get-CimInstance { param($ClassName, $Filter, $ErrorAction) return [pscustomobject]@{ ProcessId = [int]([IO.File]::ReadAllText(${aspas(join(d, 'pid.txt'))}).Trim()) } }`,
      '$script:gravada = $false',
      'function Get-ItemProperty { param($LiteralPath, $ErrorAction) if ($script:gravada) { return [pscustomobject]@{ AppRotateOnline = 1; AppRotateBytes = 10485760 } } return [pscustomobject]@{ AppStdout = "x" } }',
      `$env:Path = ${aspas(bin)} + ';' + $env:Path`,
      // o que o atualizar.ps1 tem no escopo quando chega a este passo
      `$script:nssmExe = ${aspas(nssm)}; $script:logDir = ${aspas(logs)}; $Raiz = 'C:\\loja\\backend'; $edgeAtual = ${aspas(EDGE)}`,
      "$cfg = @{ EDGE_DATABASE_URL = 'postgresql://x@127.0.0.1:1/x' }",
      // o bloco do atualizar.ps1 que carrega o servicos-do-windows.ps1 (o try mais interno que o cita)
      `$t = $null; $e = $null; $ast = [System.Management.Automation.Language.Parser]::ParseFile(${aspas(ATUALIZAR)}, [ref]$t, [ref]$e)`,
      "$bloco = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.TryStatementAst] -and $n.Extent.Text.Contains('servicos-do-windows.ps1') }, $true) | Sort-Object { $_.Extent.Text.Length })[0]",
      '$passo = [ScriptBlock]::Create($bloco.Extent.Text)',
      `$marca = ${aspas(marcador)}`,
      `$nlog = ${aspas(join(d, 'nssm.log'))}`,
      '$res = @()',
      'foreach ($vez in 1..3) {',
      '  $script:ditos = @()',
      '  . $passo',
      '  $res += , @{ ditos = @($script:ditos); marcador = (Test-Path -LiteralPath $marca); paradas = @([IO.File]::ReadAllLines($nlog) | Where-Object { $_.Trim() -eq "stop RegemEdgePg" }).Count }',
      // depois da 1ª: a política ficou no registro; a parada passa a ser aceita (a 2ª atualização)
      `  if ($vez -eq 1) { $script:gravada = $true; [IO.File]::Delete(${aspas(join(d, 'recusar-parada.txt'))}) }`,
      '}',
      "Write-Output ('RESULTADO=' + (ConvertTo-Json -InputObject @($res) -Compress -Depth 5))",
    ]);
    const [um, dois, tres] = r as Array<{ ditos: string[]; marcador: boolean; paradas: number }>;
    // 1ª: a parada recusada (rc=5) e o mesmo processo no ar → aviso, nunca "reiniciado"; a pendência fica anotada
    // antes: "Postgres reiniciado uma vez: a rotacao do log dele vale a partir de agora." e nada anotado
    expect(um.paradas).toBe(1);
    expect(um.ditos.join('\n')).toMatch(/\(aviso\) o Postgres NAO reiniciou \(parada rc=5, partida rc=0\): o mesmo processo segue no ar/);
    expect(um.ditos.join('\n')).not.toMatch(/Postgres reiniciado uma vez/);
    expect(um.marcador).toBe(true);
    // 2ª: a política já está no registro, mas o reinício não se confirmou → reinicia de novo; o processo muda → confirmado
    // antes: a política no registro bastava para não repetir — o log seguia sem limite
    expect(dois.paradas).toBe(2);
    expect(dois.ditos.join('\n')).toMatch(/Postgres reiniciado uma vez: a rotacao do log dele vale a partir de agora\./);
    expect(dois.marcador).toBe(false);
    // 3ª: nada pendente → não reinicia
    expect(tres.paradas).toBe(2);
    expect(tres.marcador).toBe(false);
  });

  comPs('o processo que não dá para ler: vale o código de saída — a parada recusada fica pendente, a aceita confirma', () => {
    const d = join(pasta, 'r218-sem-pid');
    mkdirSync(d, { recursive: true });
    const pronto = join(d, 'pg_isready.cmd');
    writeFileSync(pronto, '@exit /b 0\r\n');
    const marcador = join(d, 'pg-rotacao-pendente.txt');
    const caso = (nome: string, rcParada: number) => {
      const nssm = join(d, `nssm-${nome}.cmd`);
      writeFileSync(nssm, `@if "%1 %2"=="stop RegemEdgePg" exit /b ${rcParada}\r\n@exit /b 0\r\n`);
      return rodar(`r218-sem-pid-${nome}`, [
        'function Start-Sleep { param($Seconds) }',
        'function Get-Service { param([string]$Name, $ErrorAction) return [pscustomobject]@{ Name = $Name; Status = "Running" } }',
        'function Get-CimInstance { param($ClassName, $Filter, $ErrorAction) throw "sem WMI" }',
        `. ${aspas(SERVICOS_DO_WINDOWS)}`,
        `$m = Reiniciar-PgParaOLog ${aspas(nssm)} ${aspas(pronto)} 'postgresql://x@127.0.0.1:1/x' 5 ${aspas(marcador)}`,
        `Write-Output ('RESULTADO=' + (@{ m = $m; marcador = (Test-Path -LiteralPath ${aspas(marcador)}) } | ConvertTo-Json -Compress))`,
      ]);
    };
    const recusada = caso('recusada', 5);
    expect(recusada.m).toMatch(/^nao deu para confirmar o reinicio do Postgres \(parada rc=5, partida rc=0\)/);
    expect(recusada.marcador).toBe(true);
    const aceita = caso('aceita', 0);
    expect(aceita).toEqual({ m: '', marcador: false });
  });
});

describe('EDGE-R3-03 (rodada 4): a pasta desta reversão, com a cópia do banco, não é podada', () => {
  comPs('o cenário do auditor: a reversão das 03:04 (relógio recuado) com uma anterior das 04:04, -ComBanco e sem o pg_restore', () => {
    const raiz = join(pasta, 'r303');
    const bak = join(raiz, 'backup-20261130-020000');
    mkdirSync(join(bak, 'edge'), { recursive: true });
    writeFileSync(join(bak, 'versao.txt'), '2.0.0');
    writeFileSync(join(bak, 'db.dump.enc'), 'A UNICA COPIA DO BANCO');
    // Uma reversão ANTERIOR, feita com o relógio ainda adiantado.
    mkdirSync(join(raiz, 'revertido-20261130-040400', 'backup-edge'), { recursive: true });
    const desfeito = join(raiz, 'revertido-20261130-030400');
    mkdirSync(desfeito, { recursive: true });
    const r = rodar('r303-poda', [
      'function Diga($m) { }',
      'function Start-Sleep { param($Seconds) }',
      carregar(COMUM, 'Mover'),
      carregar(COMUM, 'Apagar-Pasta'),
      carregar(COMUM, 'Podar'),
      carregar(REVERTER, 'Restaurar-Banco'),
      carregar(REVERTER, 'Restaurar-BancoDoBackup'),
      carregar(REVERTER, 'Destino-Exclusivo'),
      carregar(REVERTER, 'Mover-Conferido'),
      carregar(REVERTER, 'Guardar-SobrasDoBackup'),
      carregar(REVERTER, 'Orientacao-BancoNaoRestaurado'),
      // o pg_restore não está nesta máquina
      `$b = Restaurar-BancoDoBackup ${aspas(bak)} $null 'postgresql://x@127.0.0.1:1/x'`,
      `$copia = Guardar-SobrasDoBackup ${aspas(bak)} ${aspas(desfeito)} $b.nome`,
      // a MESMA chamada do reverter.ps1
      `$Raiz = ${aspas(raiz)}; $desfeito = ${aspas(desfeito)}`,
      "Podar $Raiz 'revertido-*' 1 $desfeito",
      '$o = @{ falha = $b.falha; copia = $copia; existe = (Test-Path -LiteralPath $copia); orientacao = (Orientacao-BancoNaoRestaurado $copia) }',
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    expect(r.falha).toBe('o pg_restore nao esta nesta maquina');
    // antes: a poda pelo nome ficava com a das 04:04 e apagava a das 03:04 — com a única cópia do banco dentro
    expect(r.copia).toBe(join(desfeito, 'backup-db.dump.enc'));
    expect(r.existe).toBe(true);
    expect(readFileSync(r.copia, 'utf8')).toBe('A UNICA COPIA DO BANCO');
    expect(r.orientacao).toContain(`A copia do banco ficou guardada no servidor (${join(desfeito, 'backup-db.dump.enc')})`);
    expect(existsSync(join(raiz, 'revertido-20261130-040400'))).toBe(false); // a regra de ficar 1 segue valendo
  });

  it('o reverter.ps1 poda preservando a pasta desta reversão e confere o caminho de novo antes do resultado (roda no CI)', () => {
    const s = readFileSync(REVERTER, 'utf8');
    const guardar = s.indexOf('$copiaGuardada = Guardar-SobrasDoBackup $bak.FullName $desfeito $nomeDoDump');
    const podar = s.indexOf("Podar $Raiz 'revertido-*' 1 $desfeito");
    const confere = s.indexOf('if ($copiaGuardada -and -not (Test-Path -LiteralPath $copiaGuardada))');
    const orienta = s.indexOf('$orientacao = Orientacao-BancoNaoRestaurado $copiaGuardada');
    expect(guardar).toBeGreaterThan(-1);
    expect(podar).toBeGreaterThan(guardar);
    expect(confere).toBeGreaterThan(podar);
    expect(orienta).toBeGreaterThan(confere);
    expect(s).toMatch(/\$desfeito = Destino-Exclusivo \(Join-Path \$Raiz \("revertido-/);
  });
});
