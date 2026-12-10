import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS SCRIPTS DO SERVIDOR DA LOJA (auditoria do edge, rodada 2, 29/11/2026):
// EDGE-R2-06 — a reversão manual que falhava no 2º script do edge deixava o 1º na versão anterior (a cópia não entrava no
//   diário) e a tela dizia "o servidor seguiu na versão atual".
// EDGE-R2-07 — o backup da atualização num Start-Job: o job termina "Completed" mesmo com o pg_dump saindo com erro, e o
//   arquivo pela metade ia para a cifra com "Backup do banco OK".
// EDGE-R2-08 — no prazo de 120 s, `Get-Process pg_dump | Stop-Process` encerrava TODO pg_dump (o do backup diário também).
// EDGE-R2-09 — o "Pronto" do instalar-servicos conferia um serviço de cada vez: a API que caía enquanto o Web terminava a
//   partida não era olhada de novo.
// EDGE-R2-13 — a reversão sem dump dizia "A cópia do banco ficou guardada no servidor".
// EDGE-R2-18 — a rotação dos logs, o reinício e as dependências só no instalador novo; a atualização e a reinstalação que
//   preserva o Postgres não aplicavam.
// As funções saem do próprio script pela árvore do analisador do PowerShell e rodam com SUBSTITUTOS (serviços, nssm,
// pg_dump, pg_restore) numa pasta de teste — nada toca o Windows de verdade.
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const REVERTER = join(EDGE, 'reverter.ps1');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
const INSTALAR_SERVICOS = join(EDGE, 'instalar-servicos.ps1');
const INSTALAR_TUDO = join(EDGE, 'instalar-tudo.ps1');
const SERVICOS_DO_WINDOWS = join(EDGE, 'servicos-do-windows.ps1');
jest.setTimeout(180_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`scripts-do-edge-r2.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;

const aspas = (s: string) => `'${s.replace(/'/g, "''")}'`;
// Carrega UMA função do script (pela árvore do analisador) no escopo do roteiro.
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
  pasta = mkdtempSync(join(tmpdir(), 'regem-edge-r2-'));
});
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

/** Roda um roteiro PowerShell e devolve o objeto que ele escreve em RESULTADO=<json>. */
const rodar = (nome: string, linhas: string[]): any => {
  const roteiro = join(pasta, `${nome}.ps1`);
  writeFileSync(roteiro, ["$ErrorActionPreference = 'Stop'", ...linhas].join('\r\n'));
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], { encoding: 'utf8' });
  const m = String(r.stdout ?? '').match(/RESULTADO=(.*)/);
  if (!m) throw new Error(`o roteiro ${nome} não respondeu:\n${r.stdout}\n${r.stderr}`);
  return JSON.parse(m[1]);
};

describe('as peças nos scripts (rodam também no CI)', () => {
  it('EDGE-R2-08: a atualização não encerra mais pg_dump pelo NOME (o do backup diário também caía)', () => {
    const s = readFileSync(ATUALIZAR, 'utf8');
    expect(s).not.toMatch(/Get-Process pg_dump/);
    expect(s).not.toMatch(/Start-Job -ScriptBlock \{ param\(\$exe, \$file, \$conn\)/);
    expect(s).toMatch(/taskkill\.exe \/PID \$p\.Id \/T \/F/);
    expect(s).toMatch(/\$falhaBk = Backup-DoBanco \$pgdump\.Source/);
  });

  it('EDGE-R2-13: a reversão não tem mais a frase fixa "A copia do banco ficou guardada no servidor; fale"', () => {
    const s = readFileSync(REVERTER, 'utf8');
    expect(s).not.toMatch(/A copia do banco ficou guardada no servidor; fale/);
    expect(s).toMatch(/\$orientacao = Orientacao-BancoNaoRestaurado \$copiaGuardada/);
  });

  it('EDGE-R2-06: a sobreposição dos scripts do edge entra no diário e o catch desfaz pelo diário', () => {
    const s = readFileSync(REVERTER, 'utf8');
    const sobrepor = s.indexOf("Sobrepor-ScriptsDoEdge $edgeBak (Join-Path $Raiz 'edge')");
    const versao = s.indexOf("$diario.Add(@{ item = 'APP_VERSION'; acao = 'gravado'; de = $versaoAtual })");
    expect(sobrepor).toBeGreaterThan(-1);
    expect(versao).toBeGreaterThan(sobrepor);
    expect(s).toMatch(/\$naoDesfeitos = @\(Desfazer-Diario \$diario/);
  });

  it('EDGE-R2-18: o instalador e a atualização usam a MESMA configuração dos serviços (servicos-do-windows.ps1)', () => {
    const tudo = readFileSync(INSTALAR_TUDO, 'utf8');
    const serv = readFileSync(INSTALAR_SERVICOS, 'utf8');
    const atu = readFileSync(ATUALIZAR, 'utf8');
    // a rotação do log do Postgres nos TRÊS caminhos (inclusive o RegemEdgePg que já existia na reinstalação)
    expect(tudo.match(/Ajustar-ServicoPg \$nssm \$logDir/g)?.length).toBe(3);
    expect(tudo).not.toMatch(/AppRotateBytes 10485760/);
    expect(serv).toMatch(/Ajustar-ServicoNode \$Nssm \$nome \$cwd/);
    expect(serv).not.toMatch(/AppRotateBytes 10485760/);
    // na atualização, depois de copiar os scripts novos e ANTES de subir os serviços
    const copia = atu.indexOf("Get-ChildItem -LiteralPath (Join-Path $novo 'edge') -File -ErrorAction SilentlyContinue | ForEach-Object {");
    const ajuste = atu.indexOf('Ajustar-TodosOsServicos $script:nssmExe $Raiz');
    const sobe = atu.indexOf('Diga "Subindo servicos..."; Prog "subindo" 80');
    expect(copia).toBeGreaterThan(-1);
    expect(ajuste).toBeGreaterThan(copia);
    expect(sobe).toBeGreaterThan(ajuste);
  });

  it('os scripts que o PowerShell 5.1 lê sem BOM seguem em ASCII', () => {
    for (const f of [REVERTER, ATUALIZAR, SERVICOS_DO_WINDOWS]) {
      expect([...readFileSync(f, 'utf8')].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
    }
  });
});

describe('EDGE-R2-09: Servicos-QueNaoSubiram confere o GRUPO a cada volta', () => {
  const conferir = (nome: string, sequencias: Record<string, string[]>) =>
    rodar(nome, [
      // Get-Service falso: cada serviço devolve o próximo estado da sua sequência (o último se repete).
      `$script:seq = @{ ${Object.entries(sequencias).map(([s, v]) => `'${s}' = @(${v.map((x) => `'${x}'`).join(', ')})`).join('; ')} }`,
      '$script:vez = @{}',
      'function Get-Service { param([string]$Name, $ErrorAction)',
      '  $i = [int]$script:vez[$Name]; $script:vez[$Name] = $i + 1',
      '  $l = $script:seq[$Name]; $st = $l[[Math]::Min($i, $l.Count - 1)]',
      '  return [pscustomobject]@{ Status = $st } }',
      'function Start-Sleep { param($Seconds) }',
      carregar(INSTALAR_SERVICOS, 'Servicos-QueNaoSubiram'),
      "$r = @(Servicos-QueNaoSubiram @('RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb') @{} 15 2)",
      "Write-Output ('RESULTADO=' + (ConvertTo-Json -Compress -InputObject @($r)))",
    ]);

  comPs('a API passa na 1ª leitura e cai enquanto o Web termina a partida → NÃO sai "Pronto" (o caso da auditoria)', () => {
    const r = conferir('servicos-api-cai', {
      RegemEdgeApi: ['Running', 'Stopped'],
      RegemEdgeSync: ['Running'],
      RegemEdgeImpressao: ['Running'],
      RegemEdgeWeb: ['StartPending', 'Running'],
    });
    expect(r).toEqual(['RegemEdgeApi (Stopped)']);
  });

  comPs('os quatro de pé na 1ª leitura e a API cai na leitura de CONFIRMAÇÃO → NÃO sai "Pronto"', () => {
    // Conferência da rodada 2: sem a segunda leitura do grupo logo antes de responder, a 1ª volta (os quatro Running) já
    // devolvia "todos de pé".
    const r = conferir('servicos-cai-na-confirmacao', {
      RegemEdgeApi: ['Running', 'Stopped'],
      RegemEdgeSync: ['Running'],
      RegemEdgeImpressao: ['Running'],
      RegemEdgeWeb: ['Running'],
    });
    expect(r).toEqual(['RegemEdgeApi (Stopped)']);
  });

  comPs('controles: os quatro rodando → vazio; o Web que demora e sobe → vazio', () => {
    const todos = { RegemEdgeApi: ['Running'], RegemEdgeSync: ['Running'], RegemEdgeImpressao: ['Running'], RegemEdgeWeb: ['Running'] };
    expect(conferir('servicos-todos', todos)).toEqual([]);
    expect(conferir('servicos-web-demora', { ...todos, RegemEdgeWeb: ['StartPending', 'StartPending', 'Running'] })).toEqual([]);
  });
});

describe('EDGE-R2-07 e R2-08: Backup-DoBanco', () => {
  const falsos = () => {
    const d = join(pasta, 'falsos');
    mkdirSync(d, { recursive: true });
    // pg_dump falso: grava "PARCIAL" no --file e sai com o código pedido; o "lento" fica 20 s esperando.
    const dump = (nome: string, rc: number, lento = false) => {
      const f = join(d, `${nome}.cmd`);
      writeFileSync(
        f,
        // no .cmd o "=" também separa: --format=custom vira %1 e %2, e o "--file=..." (entre aspas) chega no %3
        ['@echo off', 'set A=%~3', 'set F=%A:~7%', lento ? 'ping -n 20 127.0.0.1 >nul' : '', 'echo PARCIAL> "%F%"', `exit /b ${rc}`].join('\r\n'),
      );
      return f;
    };
    const restore = (rc: number) => {
      const f = join(d, `pg_restore_${rc}.cmd`);
      writeFileSync(f, `@exit /b ${rc}\r\n`);
      return f;
    };
    return { dump, restore, d };
  };

  const backup = (nome: string, dumpExe: string, restoreExe: string | null, prazoMs = 120000, extra: string[] = []) =>
    rodar(nome, [
      carregar(ATUALIZAR, 'Backup-DoBanco'),
      `$arq = ${aspas(join(pasta, `${nome}.dump`))}`,
      ...extra,
      `$motivo = Backup-DoBanco ${aspas(dumpExe)} ${restoreExe ? aspas(restoreExe) : '$null'} 'postgresql://x@127.0.0.1:1/x' $arq ${prazoMs}`,
      '$fim = @{ motivo = $motivo; arquivo = (Test-Path -LiteralPath $arq) }',
      ...(extra.length ? ['$fim.irmaoVivo = -not $irmao.HasExited', 'try { Stop-Process -Id $irmao.Id -Force } catch {}'] : []),
      "Write-Output ('RESULTADO=' + ($fim | ConvertTo-Json -Compress))",
    ]);

  comPs('pg_dump com erro (rc=1) que deixou arquivo pela metade → motivo e a cópia apagada (antes: "Backup do banco OK")', () => {
    const f = falsos();
    expect(backup('bk-rc1', f.dump('pg_dump_rc1', 1), f.restore(0))).toEqual({ motivo: 'o pg_dump terminou com erro (rc=1)', arquivo: false });
  });

  // EDGE-R1-85, reteste (auditoria do Edge R4, PDF 5de9a416): a conferência é a leitura INTEGRAL (o índice só não basta) — o
  // caso do dump cortado com o pg_restore de verdade está no backup-diario-r1.spec.
  comPs('pg_dump ok mas o pg_restore não lê a cópia inteira → motivo e a cópia apagada', () => {
    const f = falsos();
    expect(backup('bk-lista-ruim', f.dump('pg_dump_ok', 0), f.restore(1))).toEqual({
      motivo: 'a copia nao passou na leitura integral do pg_restore (rc=1)',
      arquivo: false,
    });
  });

  comPs('controle: pg_dump ok e conferido → vazio e a cópia fica', () => {
    const f = falsos();
    expect(backup('bk-ok', f.dump('pg_dump_ok', 0), f.restore(0))).toEqual({ motivo: '', arquivo: true });
  });

  comPs('prazo vencido → encerra SÓ o pg_dump desta atualização; outro "pg_dump" da máquina (o backup diário) segue vivo', () => {
    const f = falsos();
    // O "backup diário": um programa inofensivo (o ping do Windows) com o NOME pg_dump.exe, rodando ao mesmo tempo.
    const irmaoDir = join(f.d, 'irmao');
    mkdirSync(irmaoDir, { recursive: true });
    const irmaoExe = join(irmaoDir, 'pg_dump.exe');
    if (!existsSync(irmaoExe)) copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'PING.EXE'), irmaoExe);
    const r = backup('bk-prazo', f.dump('pg_dump_lento', 0, true), f.restore(0), 2000, [
      `$irmao = Start-Process -FilePath ${aspas(irmaoExe)} -ArgumentList '-n 40 127.0.0.1' -PassThru -WindowStyle Hidden`,
    ]);
    expect(r).toEqual({ motivo: 'o pg_dump passou de 2 s e foi encerrado', arquivo: false, irmaoVivo: true });
  });
});

describe('EDGE-R2-06: a sobreposição dos scripts do edge tem volta', () => {
  comPs('a cópia que falha no 2º script → a volta deixa os scripts como estavam (o 1º volta, o novo sai) e desfaz versão e marca', () => {
    const raiz = join(pasta, 'reverter-06');
    const aqui = join(raiz, 'edge');
    const bak = join(raiz, 'backup-x', 'edge');
    mkdirSync(aqui, { recursive: true });
    mkdirSync(bak, { recursive: true });
    for (const n of ['a.ps1', 'b.ps1']) writeFileSync(join(aqui, n), `v3 ${n}`);
    for (const n of ['a.ps1', 'b.ps1', 'c.ps1']) writeFileSync(join(bak, n), `v2 ${n}`);
    writeFileSync(join(raiz, 'versao.txt'), '3.0.0');
    const marca = join(raiz, 'update-revertida.txt');
    const r = rodar('reverter-06', [
      "$script:FicamNaVersaoAtual = @('reverter.ps1', 'atualizacao-comum.ps1', 'saude-local.mjs')",
      '$script:Utf8SemBom = New-Object System.Text.UTF8Encoding($false)',
      'function Diga($m) { }',
      'function Mover($de, $para) { Move-Item -LiteralPath $de $para -Force }',
      `function Grava-AppVersion($envFile, $v) { [IO.File]::WriteAllText(${aspas(join(raiz, 'versao.txt'))}, $v) }`,
      carregar(REVERTER, 'Sobrepor-ScriptsDoEdge'),
      carregar(REVERTER, 'Desfazer-Diario'),
      '$diario = New-Object System.Collections.Generic.List[object]',
      // o Windows segura o b.ps1 (aberto por outro programa, que deixa ler mas não escrever): guardar a cópia dele passa,
      // sobrepor falha - a falha cai DEPOIS da entrada do diário, como na auditoria
      `$trava = [IO.File]::Open(${aspas(join(aqui, 'b.ps1'))}, 'Open', 'Read', 'Read')`,
      '$falhou = $false',
      `try { Sobrepor-ScriptsDoEdge ${aspas(bak)} ${aspas(aqui)} ${aspas(join(raiz, 'revertido', 'edge-atual'))} $diario } catch { $falhou = $true }`,
      '$trava.Close()',
      // o que o rollback faria depois: grava a versão e a marca - e também entram no diário
      "$diario.Add(@{ item = 'APP_VERSION'; acao = 'gravado'; de = '3.0.0' })",
      `Grava-AppVersion 'x' '2.0.0'`,
      `$diario.Add(@{ item = 'update-revertida.txt'; acao = 'marcado'; arquivo = ${aspas(marca)}; antes = $null })`,
      `[IO.File]::WriteAllText(${aspas(marca)}, '3.0.0')`,
      `$nao = @(Desfazer-Diario $diario ${aspas(raiz)} 'nada' 'nada' ${aspas(aqui)} 'x')`,
      '$o = @{ falhou = $falhou; naoDesfeitos = $nao.Count',
      `  a = [IO.File]::ReadAllText(${aspas(join(aqui, 'a.ps1'))}); b = [IO.File]::ReadAllText(${aspas(join(aqui, 'b.ps1'))})`,
      `  c = (Test-Path -LiteralPath ${aspas(join(aqui, 'c.ps1'))}); versao = [IO.File]::ReadAllText(${aspas(join(raiz, 'versao.txt'))})`,
      `  marca = (Test-Path -LiteralPath ${aspas(marca)}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    expect(r).toEqual({ falhou: true, naoDesfeitos: 0, a: 'v3 a.ps1', b: 'v3 b.ps1', c: false, versao: '3.0.0', marca: false });
  });

  comPs('controle: sem falha, os três scripts ficam na versão anterior e passam na conferência', () => {
    const raiz = join(pasta, 'reverter-06-ok');
    const aqui = join(raiz, 'edge');
    const bak = join(raiz, 'backup-x', 'edge');
    mkdirSync(aqui, { recursive: true });
    mkdirSync(bak, { recursive: true });
    for (const n of ['a.ps1', 'b.ps1']) writeFileSync(join(aqui, n), `v3 ${n}`);
    for (const n of ['a.ps1', 'b.ps1', 'c.ps1', 'reverter.ps1']) writeFileSync(join(bak, n), `v2 ${n}`);
    writeFileSync(join(aqui, 'reverter.ps1'), 'v3 reverter.ps1');
    const r = rodar('reverter-06-ok', [
      "$script:FicamNaVersaoAtual = @('reverter.ps1', 'atualizacao-comum.ps1', 'saude-local.mjs')",
      carregar(REVERTER, 'Sobrepor-ScriptsDoEdge'),
      '$diario = New-Object System.Collections.Generic.List[object]',
      `Sobrepor-ScriptsDoEdge ${aspas(bak)} ${aspas(aqui)} ${aspas(join(raiz, 'revertido', 'edge-atual'))} $diario`,
      `$o = @{ a = [IO.File]::ReadAllText(${aspas(join(aqui, 'a.ps1'))}); c = [IO.File]::ReadAllText(${aspas(join(aqui, 'c.ps1'))})`,
      `  reverter = [IO.File]::ReadAllText(${aspas(join(aqui, 'reverter.ps1'))}); novos = @($diario[0].novos) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    // o reverter.ps1 (em uso) fica na versão atual; o c.ps1 que só a anterior tem é anotado como novo
    expect(r).toEqual({ a: 'v2 a.ps1', c: 'v2 c.ps1', reverter: 'v3 reverter.ps1', novos: ['c.ps1'] });
  });
});

describe('EDGE-R2-13: a orientação só diz "guardada" com a cópia conferida', () => {
  comPs('sem cópia (ou com o caminho que não existe) → "NAO ha copia"; com o arquivo → "ficou guardada"', () => {
    const copia = join(pasta, 'backup-db.dump.enc');
    writeFileSync(copia, 'x');
    const r = rodar('orientacao-13', [
      carregar(REVERTER, 'Orientacao-BancoNaoRestaurado'),
      `$o = @{ semCopia = (Orientacao-BancoNaoRestaurado $null); caminhoQueNaoExiste = (Orientacao-BancoNaoRestaurado ${aspas(join(pasta, 'nao-existe.enc'))})`,
      `  comCopia = (Orientacao-BancoNaoRestaurado ${aspas(copia)}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    expect(r.semCopia).toMatch(/NAO ha copia do banco desta versao/);
    expect(r.semCopia).not.toMatch(/ficou guardada/);
    expect(r.caminhoQueNaoExiste).toMatch(/NAO ha copia do banco desta versao/);
    expect(r.comCopia).toMatch(/A copia do banco ficou guardada no servidor/);
  });
});

// Conferência da rodada 2 (30/11/2026): o -ComBanco passa pelo FLUXO nos quatro casos (o motivo, onde a cópia ficou, a
// orientação) — antes só a orientação era testada, com 3 entradas. DP-5: a falha ao mover a cópia do banco era engolida e a
// pasta do backup apagada em seguida, com a cópia dentro.
describe('EDGE-R2-13 e DP-5: o -ComBanco nos quatro casos, com uma pasta de backup de teste', () => {
  const COMUM = join(EDGE, 'atualizacao-comum.ps1');
  const caso = (nome: string, o: { dump: boolean; pgRestoreRc: number | null; url: boolean; travarDump?: boolean }) => {
    const raiz = join(pasta, `combanco-${nome}`);
    const bak = join(raiz, 'backup-20261130-000000');
    const desfeito = join(raiz, 'revertido-20261130-000100');
    mkdirSync(join(bak, 'edge'), { recursive: true });
    mkdirSync(desfeito, { recursive: true });
    writeFileSync(join(bak, 'versao.txt'), '1.30.16');
    if (o.dump) writeFileSync(join(bak, 'db.dump.enc'), 'copia cifrada');
    let restore = '$null';
    if (o.pgRestoreRc !== null) {
      const f = join(raiz, 'pg_restore.cmd');
      writeFileSync(f, `@exit /b ${o.pgRestoreRc}\r\n`);
      restore = aspas(f);
    }
    const r = rodar(`combanco-${nome}`, [
      'function Diga($m) { }',
      'function Start-Sleep { param($Seconds) }',
      'function Decifrar-Arquivo($de, $para) { Copy-Item -LiteralPath $de $para }',
      carregar(COMUM, 'Mover'),
      carregar(COMUM, 'Apagar-Pasta'),
      carregar(REVERTER, 'Restaurar-Banco'),
      carregar(REVERTER, 'Restaurar-BancoDoBackup'),
      carregar(REVERTER, 'Destino-Exclusivo'), // EDGE-R3-03: o destino exclusivo e a cópia conferida
      carregar(REVERTER, 'Mover-Conferido'),
      carregar(REVERTER, 'Guardar-SobrasDoBackup'),
      carregar(REVERTER, 'Orientacao-BancoNaoRestaurado'),
      `$b = Restaurar-BancoDoBackup ${aspas(bak)} ${restore} ${o.url ? "'postgresql://x@127.0.0.1:1/x'" : '$null'}`,
      // o antivírus segura a cópia do banco na hora de guardá-la (aberta sem compartilhar)
      o.travarDump ? `$trava = [IO.File]::Open(${aspas(join(bak, 'db.dump.enc'))}, 'Open', 'Read', 'None')` : '',
      `$copia = Guardar-SobrasDoBackup ${aspas(bak)} ${aspas(desfeito)} $b.nome`,
      o.travarDump ? '$trava.Close()' : '',
      '$o = @{ falha = $b.falha; tentou = $b.tentou; copia = $copia; orientacao = (Orientacao-BancoNaoRestaurado $copia)',
      `  backupFicou = (Test-Path -LiteralPath ${aspas(bak)}); sobras = @(Get-ChildItem -LiteralPath ${aspas(desfeito)} | ForEach-Object { $_.Name } | Sort-Object) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    return { r, bak, desfeito };
  };

  comPs('sem a cópia do banco → o motivo é a cópia e a orientação diz que NÃO há cópia; o backup vazio sai', () => {
    const { r } = caso('sem-dump', { dump: false, pgRestoreRc: 0, url: true });
    expect(r.falha).toBe('nao ha copia do banco (dump) desta versao');
    expect(r.tentou).toBe(false);
    expect(r.copia).toBeNull();
    expect(r.orientacao).toMatch(/NAO ha copia do banco desta versao/);
    expect(r.backupFicou).toBe(false);
    expect(r.sobras).toEqual(['backup-edge', 'backup-versao.txt']);
  });

  comPs('com a cópia e sem o pg_restore → o motivo é o pg_restore e a orientação aponta a cópia guardada em revertido-*', () => {
    const { r, desfeito } = caso('sem-pgrestore', { dump: true, pgRestoreRc: null, url: true });
    expect(r.falha).toBe('o pg_restore nao esta nesta maquina');
    expect(r.copia).toBe(join(desfeito, 'backup-db.dump.enc'));
    expect(r.orientacao).toContain(`A copia do banco ficou guardada no servidor (${join(desfeito, 'backup-db.dump.enc')})`);
    expect(r.backupFicou).toBe(false);
  });

  comPs('com a cópia e o pg_restore, sem a conexão → o motivo é a conexão; a cópia guardada', () => {
    const { r, desfeito } = caso('sem-conexao', { dump: true, pgRestoreRc: 0, url: false });
    expect(r.falha).toBe('a conexao do banco nao esta configurada');
    expect(r.tentou).toBe(false);
    expect(r.copia).toBe(join(desfeito, 'backup-db.dump.enc'));
  });

  comPs('o pg_restore termina com erro (rc=1) → o motivo diz o rc; a cópia guardada', () => {
    const { r, desfeito } = caso('restore-rc1', { dump: true, pgRestoreRc: 1, url: true });
    // EDGE-R6-01: o motivo diz também que a transação única não aplicou nada.
    expect(r.falha).toBe('o pg_restore terminou com erro (rc=1); a restauracao roda numa transacao unica: nada foi aplicado e o banco ficou como estava');
    expect(r.tentou).toBe(true);
    expect(r.copia).toBe(join(desfeito, 'backup-db.dump.enc'));
    expect(r.orientacao).toMatch(/A copia do banco ficou guardada no servidor/);
  });

  comPs('controle: o pg_restore restaura (rc=0) → sem motivo; as sobras vão para revertido-*', () => {
    const { r } = caso('restore-ok', { dump: true, pgRestoreRc: 0, url: true });
    expect(r.falha).toBe('');
    expect(r.backupFicou).toBe(false);
    expect(r.sobras).toEqual(['backup-db.dump.enc', 'backup-edge', 'backup-versao.txt']);
  });

  comPs('DP-5: a cópia do banco presa (antivírus) não se move → a pasta do backup FICA e a orientação aponta onde a cópia está', () => {
    const { r, bak } = caso('dump-preso', { dump: true, pgRestoreRc: 1, url: true, travarDump: true });
    // antes: `catch {}` e a pasta apagada logo depois — a cópia ia junto e a tela dizia "NAO ha copia do banco desta versao"
    expect(r.backupFicou).toBe(true);
    expect(existsSync(join(bak, 'db.dump.enc'))).toBe(true);
    expect(r.copia).toBe(join(bak, 'db.dump.enc'));
    expect(r.orientacao).toContain(`A copia do banco ficou guardada no servidor (${join(bak, 'db.dump.enc')})`);
    expect(r.sobras).toEqual(['backup-edge', 'backup-versao.txt']); // o resto foi guardado normalmente
  });
});

describe('EDGE-R2-18: Ajustar-TodosOsServicos (servicos-do-windows.ps1)', () => {
  comPs('loja antiga: os 4 serviços node e o Postgres recebem rotação online, reinício e dependências', () => {
    const d = join(pasta, 'nssm-18');
    mkdirSync(d, { recursive: true });
    const nssm = join(d, 'nssm.cmd');
    const log = join(d, 'nssm.log');
    // o redirecionamento ANTES do echo: no fim ("... 1>> log") o "1" virava o número do canal e sumia da linha
    writeFileSync(nssm, `@>>"${log}" echo %*\r\n`);
    const r = rodar('servicos-18', [
      // os 5 serviços existem (Get-Service falso)
      'function Get-Service { param([string]$Name, $ErrorAction) return [pscustomobject]@{ Name = $Name; Status = "Stopped" } }',
      `. ${aspas(SERVICOS_DO_WINDOWS)}`,
      `Ajustar-TodosOsServicos ${aspas(nssm)} 'C:\\loja\\backend'`,
      `Write-Output ('RESULTADO=' + (ConvertTo-Json -Compress -InputObject @([IO.File]::ReadAllLines(${aspas(log)}))))`,
    ]);
    const linhas = (r as string[]).map((l) => l.trim());
    for (const s of ['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao', 'RegemEdgeWeb']) {
      expect(linhas).toContain(`set ${s} AppRotateOnline 1`);
      expect(linhas).toContain(`set ${s} AppRotateBytes 10485760`);
      expect(linhas).toContain(`set ${s} AppExit Default Restart`);
    }
    expect(linhas).toContain('set RegemEdgePg AppRotateOnline 1');
    expect(linhas).toContain('set RegemEdgePg AppRotateBytes 10485760');
    for (const s of ['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeImpressao']) expect(linhas).toContain(`set ${s} DependOnService RegemEdgePg`);
    expect(linhas).toContain('set RegemEdgeWeb DependOnService RegemEdgeApi');
  });

  // Conferência da rodada 2: o NSSM só lê a rotação na PARTIDA e a atualização não para o Postgres — o log dele seguia sem
  // limite até o Windows reiniciar. Reinicia SÓ quando a rotação ainda não estava gravada (uma vez na vida da loja).
  const reiniciarPg = (nome: string, registro: string) => {
    const d = join(pasta, `nssm-18-${nome}`);
    mkdirSync(d, { recursive: true });
    const nssm = join(d, 'nssm.cmd');
    const log = join(d, 'nssm.log');
    writeFileSync(nssm, `@>>"${log}" echo %*\r\n`);
    const pronto = join(d, 'pg_isready.cmd');
    writeFileSync(pronto, '@exit /b 0\r\n');
    const r = rodar(`servicos-18-${nome}`, [
      'function Get-Service { param([string]$Name, $ErrorAction) return [pscustomobject]@{ Name = $Name; Status = "Running" } }',
      'function Start-Sleep { param($Seconds) }',
      // o processo do serviço não se lê aqui (rodada 4: sem ele, vale o código de saída da parada e da partida)
      'function Get-CimInstance { param($ClassName, $Filter, $ErrorAction) return $null }',
      registro,
      `. ${aspas(SERVICOS_DO_WINDOWS)}`,
      // a ordem do atualizar.ps1: lê ANTES de gravar, grava, e só então reinicia
      '$antes = Pg-SemRotacaoGravada',
      `Ajustar-TodosOsServicos ${aspas(nssm)} 'C:\\loja\\backend'`,
      `$m = if ($antes) { Reiniciar-PgParaOLog ${aspas(nssm)} ${aspas(pronto)} 'postgresql://x@127.0.0.1:1/x' 5 } else { 'nao reiniciou' }`,
      `$o = @{ antes = $antes; m = $m; linhas = @([IO.File]::ReadAllLines(${aspas(log)}) | ForEach-Object { $_.Trim() }) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    return r as { antes: boolean; m: string; linhas: string[] };
  };

  comPs('o Postgres sem a rotação gravada reinicia UMA vez, depois dos ajustes, e espera o pg_isready', () => {
    const r = reiniciarPg('sem', 'function Get-ItemProperty { param($LiteralPath, $ErrorAction) return [pscustomobject]@{ AppStdout = "x" } }');
    expect(r.antes).toBe(true);
    expect(r.m).toBe('');
    const ajuste = r.linhas.indexOf('set RegemEdgePg AppRotateBytes 10485760');
    expect(ajuste).toBeGreaterThan(-1);
    expect(r.linhas.slice(ajuste)).toEqual(expect.arrayContaining(['stop RegemEdgePg', 'start RegemEdgePg']));
    expect(r.linhas.indexOf('stop RegemEdgePg')).toBeLessThan(r.linhas.indexOf('start RegemEdgePg'));
  });

  comPs('controles: com a rotação já gravada, ou sem conseguir ler o registro, o Postgres NÃO reinicia', () => {
    const gravada = reiniciarPg(
      'gravada',
      'function Get-ItemProperty { param($LiteralPath, $ErrorAction) return [pscustomobject]@{ AppRotateOnline = 1; AppRotateBytes = 10485760 } }',
    );
    expect(gravada.antes).toBe(false);
    expect(gravada.linhas).not.toContain('stop RegemEdgePg');
    const semLer = reiniciarPg('sem-ler', 'function Get-ItemProperty { param($LiteralPath, $ErrorAction) throw "sem acesso" }');
    expect(semLer.antes).toBe(false);
    expect(semLer.linhas).not.toContain('stop RegemEdgePg');
  });
});

describe('EDGE-R2-18: a atualização lê a rotação do Postgres ANTES de gravar e só reinicia depois (roda também no CI)', () => {
  it('a ordem no atualizar.ps1: Pg-SemRotacaoGravada → Ajustar-TodosOsServicos → Reiniciar-PgParaOLog', () => {
    const atu = readFileSync(ATUALIZAR, 'utf8');
    const le = atu.indexOf('(Pg-SemRotacaoGravada)');
    const ajuste = atu.indexOf('Ajustar-TodosOsServicos $script:nssmExe $Raiz');
    const reinicia = atu.indexOf('Reiniciar-PgParaOLog $script:nssmExe');
    const sobe = atu.indexOf('Diga "Subindo servicos..."; Prog "subindo" 80');
    expect(le).toBeGreaterThan(-1);
    expect(ajuste).toBeGreaterThan(le);
    expect(reinicia).toBeGreaterThan(ajuste);
    expect(sobe).toBeGreaterThan(reinicia);
    expect(atu.slice(ajuste, reinicia)).toMatch(/if \(\$pgReiniciar\) \{/); // só quando a rotação acabou de ser gravada
  });
});
