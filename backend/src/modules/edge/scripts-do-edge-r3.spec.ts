import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS SCRIPTS DO SERVIDOR DA LOJA — auditoria do edge, RODADA 3 (29/11/2026):
// EDGE-R2-07 (parcial) — sem o pg_restore para conferir, o backup da atualização dizia "Backup do banco OK" com um pg_dump que
//   saiu 0 e gravou bytes ilegíveis. Agora a cópia criada e não conferida é "NAO VERIFICADA", nunca "OK".
// EDGE-R2-18 (parcial) — o Windows recusou SÓ o AppRotateOnline da Impressão (rc=5) e a atualização dizia "conferidos". Agora
//   cada `nssm set` confere o código de saída, tenta de novo e a recusa vira "política pendente".
// EDGE-R3-03 — com um arquivo de MESMO NOME no destino, a orientação da reversão apontava para ele, não para a cópia do banco.
//   Agora o destino é exclusivo e a cópia do banco vai copiada → conferida (SHA-256) → só então a origem sai.
// EDGE-R3-04 — o web.tar do backup antigo era extraído DIRETO na pasta web: o tar interrompido deixava o app pela metade e o
//   desfazer não devolvia a web atual; o tar válido seguido de um erro deixava o site numa versão e o resto na outra — e os
//   serviços subiam assim. Agora extrai à parte, confere o conjunto e só então troca (com entrada no diário).
// As funções saem do próprio script pela árvore do analisador do PowerShell e rodam com SUBSTITUTOS numa pasta de teste — nada
// toca o Windows de verdade.
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const REVERTER = join(EDGE, 'reverter.ps1');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
const COMUM = join(EDGE, 'atualizacao-comum.ps1');
const SERVICOS_DO_WINDOWS = join(EDGE, 'servicos-do-windows.ps1');
jest.setTimeout(180_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`scripts-do-edge-r3.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;
const TAR = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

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
  pasta = mkdtempSync(join(tmpdir(), 'regem-edge-r3-'));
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

describe('as peças nos scripts — rodada 3 (rodam também no CI)', () => {
  it('EDGE-R2-07: sem o pg_restore, a atualização não diz mais "Backup do banco OK"', () => {
    const s = readFileSync(ATUALIZAR, 'utf8');
    expect(s).not.toMatch(/sem pg_restore para conferir/);
    expect(s).toMatch(/StartsWith\('NAO-VERIFICADA'\)/);
    expect(s).toMatch(/NAO VERIFICADO \(sem o pg_restore neste servidor para conferir a copia\)/);
  });

  it('EDGE-R2-18: "conferidos" só sem pendência; com a rotação do Postgres recusada, ele não reinicia', () => {
    const s = readFileSync(ATUALIZAR, 'utf8');
    const ajuste = s.indexOf('Ajustar-TodosOsServicos $script:nssmExe $Raiz');
    const conferidos = s.indexOf('Diga "Servicos: rotacao dos logs, reinicio e dependencias conferidos."');
    expect(ajuste).toBeGreaterThan(-1);
    expect(s.slice(ajuste, conferidos)).toMatch(/if \(\$pendServicos\.Count\) \{ Diga \(Texto-DasPendenciasDosServicos\) \}\s*else \{/);
    expect(s).toMatch(/if \(\$pgPendente\) \{/);
    // nenhum `nssm set` sem conferir o código de saída no arquivo dos serviços: o único é o do auxiliar que confere
    expect(readFileSync(SERVICOS_DO_WINDOWS, 'utf8').match(/& \$nssmExe set [^\r\n]*/g)).toEqual([
      '& $nssmExe set $servico $parametro @valores 2>&1 | Out-Null',
    ]);
  });

  it('EDGE-R3-04: o web.tar não é mais extraído direto na web, e o catch não sobe os serviços com o conjunto incompleto', () => {
    const s = readFileSync(REVERTER, 'utf8');
    expect(s).not.toMatch(/& \$tarExe -xf \$webTar -C \$webAtual/);
    expect(s).toMatch(/Restaurar-WebDoTar \$webTar \$Raiz \$desfeito \$diario \$tarExe/);
    const pegar = s.indexOf('Diga "ERRO no rollback: $erro"');
    const bloco = s.slice(pegar, s.indexOf('finally {', pegar));
    expect(pegar).toBeGreaterThan(-1);
    // Subir-Servicos só no ramo em que tudo foi desfeito
    expect(bloco).toMatch(/if \(\$naoDesfeitos\.Count\) \{[\s\S]*PARADOS[\s\S]*\} else \{\s*Subir-Servicos/);
  });

  it('os scripts que o PowerShell 5.1 lê sem BOM seguem em ASCII', () => {
    for (const f of [REVERTER, ATUALIZAR, SERVICOS_DO_WINDOWS]) {
      expect([...readFileSync(f, 'utf8')].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
    }
  });
});

describe('EDGE-R2-10 (rodada 3): o progresso leva o id da tentativa do pedido', () => {
  const status = (nome: string, pedido: string | null) => {
    const logs = join(pasta, `r210-${nome}`, 'logs');
    mkdirSync(logs, { recursive: true });
    if (pedido !== null) writeFileSync(join(logs, 'update-pedido.json'), pedido);
    return rodar(`r210-${nome}`, [
      `$script:statusFile = ${aspas(join(logs, 'update-status.json'))}`,
      '$script:Utf8SemBom = New-Object System.Text.UTF8Encoding($false)',
      '$script:tentativa = $null; $script:tentativaLida = $false',
      carregar(COMUM, 'Ler-TentativaDoPedido'),
      carregar(COMUM, 'Grava-Status'),
      "Grava-Status @{ fase = 'baixando'; estagio = 'baixando'; pct = 5 }",
      '$um = [IO.File]::ReadAllText($script:statusFile) | ConvertFrom-Json',
      "Grava-Status @{ fase = 'ok'; estagio = 'ok'; pct = 100 }",
      '$dois = [IO.File]::ReadAllText($script:statusFile) | ConvertFrom-Json',
      `$o = @{ um = $um.tentativa; dois = $dois.tentativa; pedidoFicou = (Test-Path -LiteralPath ${aspas(join(logs, 'update-pedido.json'))}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
  };

  comPs('o pedido recente: o id vai em CADA status e o arquivo do pedido é consumido (não serve a outra execução)', () => {
    const r = status('recente', JSON.stringify({ tentativa: 'T-123', em: new Date().toISOString(), tipo: 'instalar' }));
    // antes: o status não tinha id nenhum — a tela só tinha a hora do pedido com 2 s de folga
    expect(r).toEqual({ um: 'T-123', dois: 'T-123', pedidoFicou: false });
  });

  comPs('o pedido velho (mais de 15 min) não é desta execução; sem pedido, nada (a tela usa a regra sem o id)', () => {
    const velho = status('velho', JSON.stringify({ tentativa: 'T-velho', em: new Date(Date.now() - 20 * 60_000).toISOString() }));
    expect(velho).toEqual({ um: null, dois: null, pedidoFicou: false });
    expect(status('sem', null)).toEqual({ um: null, dois: null, pedidoFicou: false });
  });
});

describe('EDGE-R2-07: Backup-DoBanco sem o pg_restore', () => {
  comPs('o pg_dump sai 0 com bytes ilegíveis e não há pg_restore → "NAO-VERIFICADA", a cópia fica (antes: vazio = "OK")', () => {
    const d = join(pasta, 'falsos-r207');
    mkdirSync(d, { recursive: true });
    const dump = join(d, 'pg_dump_ilegivel.cmd');
    writeFileSync(dump, ['@echo off', 'set A=%~3', 'set F=%A:~7%', 'echo LIXO ILEGIVEL> "%F%"', 'exit /b 0'].join('\r\n'));
    const arq = join(pasta, 'r207.dump');
    const r = rodar('r207', [
      carregar(ATUALIZAR, 'Backup-DoBanco'),
      `$motivo = Backup-DoBanco ${aspas(dump)} $null 'postgresql://x@127.0.0.1:1/x' ${aspas(arq)} 120000`,
      `Write-Output ('RESULTADO=' + (@{ motivo = $motivo; arquivo = (Test-Path -LiteralPath ${aspas(arq)}) } | ConvertTo-Json -Compress))`,
    ]);
    expect(r.motivo).toMatch(/^NAO-VERIFICADA: a copia foi criada, mas nao foi conferida/);
    expect(r.arquivo).toBe(true);
  });
});

describe('EDGE-R2-18: o nssm que recusa um parâmetro', () => {
  comPs('recusa só o AppRotateOnline da Impressão (rc=5): tenta de novo, fica pendente e a frase diz qual — os outros gravados', () => {
    const d = join(pasta, 'nssm-r218');
    mkdirSync(d, { recursive: true });
    const nssm = join(d, 'nssm.cmd');
    const log = join(d, 'nssm.log');
    writeFileSync(
      nssm,
      [`@>>"${log}" echo %*`, '@if "%2 %3"=="RegemEdgeImpressao AppRotateOnline" exit /b 5', '@exit /b 0'].join('\r\n') + '\r\n',
    );
    const r = rodar('servicos-r218', [
      'function Get-Service { param([string]$Name, $ErrorAction) return [pscustomobject]@{ Name = $Name; Status = "Stopped" } }',
      `. ${aspas(SERVICOS_DO_WINDOWS)}`,
      `Ajustar-TodosOsServicos ${aspas(nssm)} 'C:\\loja\\backend'`,
      '$pend = @($script:PendenciasDosServicos)',
      '$texto = Texto-DasPendenciasDosServicos',
      '$depois = @($script:PendenciasDosServicos).Count',
      `$o = @{ pend = $pend; texto = $texto; depois = $depois; linhas = @([IO.File]::ReadAllLines(${aspas(log)}) | ForEach-Object { $_.Trim() }) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    // antes: a função terminava normalmente e a atualização dizia "conferidos" — sem lista nenhuma
    expect(r.pend).toEqual(['RegemEdgeImpressao AppRotateOnline (rc=5)']);
    expect(r.texto).toBe(
      '(aviso) o Windows recusou parte da politica dos servicos - pendente: RegemEdgeImpressao AppRotateOnline (rc=5). Fica para a proxima atualizacao ou reinstalacao.',
    );
    expect(r.depois).toBe(0); // a frase zera a lista
    expect(r.linhas.filter((l: string) => l === 'set RegemEdgeImpressao AppRotateOnline 1')).toHaveLength(2); // tentou de novo
    for (const s of ['RegemEdgeApi', 'RegemEdgeSync', 'RegemEdgeWeb', 'RegemEdgePg']) expect(r.linhas).toContain(`set ${s} AppRotateOnline 1`);
  });

  comPs('controle: o nssm aceita tudo → nenhuma pendência e a frase vazia', () => {
    const d = join(pasta, 'nssm-r218-ok');
    mkdirSync(d, { recursive: true });
    const nssm = join(d, 'nssm.cmd');
    writeFileSync(nssm, '@exit /b 0\r\n');
    const r = rodar('servicos-r218-ok', [
      'function Get-Service { param([string]$Name, $ErrorAction) return [pscustomobject]@{ Name = $Name; Status = "Stopped" } }',
      `. ${aspas(SERVICOS_DO_WINDOWS)}`,
      `Ajustar-TodosOsServicos ${aspas(nssm)} 'C:\\loja\\backend'`,
      "Write-Output ('RESULTADO=' + (@{ n = @($script:PendenciasDosServicos).Count; texto = (Texto-DasPendenciasDosServicos) } | ConvertTo-Json -Compress))",
    ]);
    expect(r).toEqual({ n: 0, texto: '' });
  });
});

describe('EDGE-R3-03: a cópia do banco guardada na reversão, com um arquivo de mesmo nome no destino', () => {
  comPs('o arquivo de mesmo nome fica intacto, a cópia vai para um destino exclusivo conferido e a orientação aponta ELA', () => {
    const raiz = join(pasta, 'r303');
    const bak = join(raiz, 'backup-20261130-000000');
    const desfeito = join(raiz, 'revertido-20261130-000100');
    mkdirSync(join(bak, 'edge'), { recursive: true });
    mkdirSync(desfeito, { recursive: true });
    writeFileSync(join(bak, 'versao.txt'), '1.30.16');
    writeFileSync(join(bak, 'db.dump.enc'), 'A COPIA DO BANCO QUE TEM DE FICAR');
    // Alguém deixou um arquivo com o MESMO nome no destino.
    writeFileSync(join(desfeito, 'backup-db.dump.enc'), 'outro arquivo, de antes');
    const r = rodar('r303', [
      'function Diga($m) { }',
      'function Start-Sleep { param($Seconds) }',
      carregar(COMUM, 'Mover'),
      carregar(COMUM, 'Apagar-Pasta'),
      carregar(REVERTER, 'Destino-Exclusivo'),
      carregar(REVERTER, 'Mover-Conferido'),
      carregar(REVERTER, 'Guardar-SobrasDoBackup'),
      `$copia = Guardar-SobrasDoBackup ${aspas(bak)} ${aspas(desfeito)} 'db.dump.enc'`,
      `$o = @{ copia = $copia; conteudo = [IO.File]::ReadAllText($copia); impostor = [IO.File]::ReadAllText(${aspas(join(desfeito, 'backup-db.dump.enc'))}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    // antes: o caminho devolvido era o do arquivo de mesmo nome — a orientação mandava ao arquivo ERRADO
    expect(r.conteudo).toBe('A COPIA DO BANCO QUE TEM DE FICAR');
    expect(r.impostor).toBe('outro arquivo, de antes');
    expect(r.copia).not.toBe(join(desfeito, 'backup-db.dump.enc'));
    expect(existsSync(r.copia)).toBe(true);
  });
});

describe('EDGE-R3-04: a web do backup antigo (web.tar)', () => {
  // O app da versão atual (v3) e o web.tar da anterior (v2), criado com o tar do Windows.
  const montar = (nome: string, tarCortado: boolean) => {
    const raiz = join(pasta, `r304-${nome}`);
    const desfeito = join(raiz, 'revertido-20261130-000100');
    mkdirSync(join(raiz, 'web', '_next'), { recursive: true });
    mkdirSync(desfeito, { recursive: true });
    writeFileSync(join(raiz, 'web', 'index.html'), 'v3 index');
    writeFileSync(join(raiz, 'web', '_next', 'app.js'), 'v3 app');
    const origem = join(raiz, 'web-v2');
    mkdirSync(join(origem, '_next'), { recursive: true });
    writeFileSync(join(origem, 'index.html'), 'v2 index');
    // conteúdo grande o bastante para o tar cortado perder arquivos
    writeFileSync(join(origem, '_next', 'app.js'), `v2 app ${'x'.repeat(200_000)}`);
    writeFileSync(join(origem, 'server.js'), 'v2 server');
    const tar = join(raiz, 'web.tar');
    const c = spawnSync(TAR, ['-cf', tar, '-C', origem, '.'], { encoding: 'utf8' });
    if (c.status !== 0) throw new Error(`tar: ${c.stderr}`);
    if (tarCortado) {
      const bytes = readFileSync(tar);
      writeFileSync(tar, bytes.subarray(0, Math.floor(bytes.length / 3)));
    }
    return { raiz, desfeito, tar };
  };
  const fluxo = (nome: string, m: ReturnType<typeof montar>, depois: string[]) =>
    rodar(nome, [
      'function Diga($m) { }',
      'function Start-Sleep { param($Seconds) }',
      'function Grava-AppVersion($a, $b) { }',
      carregar(COMUM, 'Mover'),
      carregar(COMUM, 'Apagar-Pasta'),
      carregar(REVERTER, 'Destino-Exclusivo'),
      carregar(REVERTER, 'Restaurar-WebDoTar'),
      carregar(REVERTER, 'Desfazer-Diario'),
      '$diario = New-Object System.Collections.Generic.List[object]',
      '$erro = $null',
      `try { Restaurar-WebDoTar ${aspas(m.tar)} ${aspas(m.raiz)} ${aspas(m.desfeito)} $diario ${aspas(TAR)} } catch { $erro = $_.Exception.Message }`,
      ...depois,
      `$web = ${aspas(join(m.raiz, 'web'))}`,
      '$o = @{ erro = $erro; diario = @($diario | ForEach-Object { "$($_.item):$($_.acao)" })',
      '  index = $(if (Test-Path -LiteralPath (Join-Path $web "index.html")) { [IO.File]::ReadAllText((Join-Path $web "index.html")) } else { $null })',
      '  server = (Test-Path -LiteralPath (Join-Path $web "server.js")); naoDesfeitos = @($naoDesfeitos) }',
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);

  comPs('tar interrompido → erro e a web ATUAL intacta, sem tocar no diário (antes: index.html sumia)', () => {
    const m = montar('cortado', true);
    const r = fluxo('r304-cortado', m, ['$naoDesfeitos = @()']);
    expect(r.erro).toMatch(/web\.tar do backup/);
    expect(r.index).toBe('v3 index');
    expect(r.diario).toEqual([]);
    expect(readdirSync(m.desfeito)).toEqual([]); // a extração à parte foi apagada
  });

  comPs('tar válido e um erro DEPOIS → o desfazer devolve a web ATUAL inteira (antes: o site ficava na anterior)', () => {
    const m = montar('desfazer', false);
    const r = fluxo('r304-desfazer', m, [
      // o passo seguinte da reversão falhou: o catch desfaz pelo diário
      `$naoDesfeitos = @(Desfazer-Diario $diario ${aspas(m.raiz)} 'C:\\nao-existe' ${aspas(m.desfeito)} 'C:\\nao-existe' 'C:\\nao-existe')`,
    ]);
    expect(r.erro).toBeNull();
    expect(r.diario).toEqual(['web:afastado', 'web:extraido']);
    expect(r.naoDesfeitos).toEqual([]);
    expect(r.index).toBe('v3 index');
    expect(r.server).toBe(false); // nada da anterior ficou na web
  });

  comPs('controle: tar válido e sem erro → a web é a da versão anterior, inteira', () => {
    const m = montar('ok', false);
    const r = fluxo('r304-ok', m, ['$naoDesfeitos = @()']);
    expect(r.erro).toBeNull();
    expect(r.index).toBe('v2 index');
    expect(r.server).toBe(true);
  });
});
