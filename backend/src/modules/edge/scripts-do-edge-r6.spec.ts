import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS SCRIPTS DO SERVIDOR DA LOJA — auditoria do edge, RODADA 6 (02/12/2026):
// EDGE-R6-01 — a reversão com banco chamava o pg_restore com --clean --if-exists SEM transação única: com uma falha tardia, as
//   instruções anteriores ficavam (a primeira tabela com a venda antiga, a segunda com a linha atual) e os serviços subiam
//   assim. Provado com o reverter.ps1 INTEIRO no PowerShell 5.1 e o pg_restore/pg_dump DE VERDADE contra um Postgres de verdade
//   (a mesma versão do servidor — V69); serviços, NSSM e /ping falsos.
// EDGE-R6-02 — o daemon/a tela autorizavam a 1.30.17 e o atualizar.ps1 escolhia a versão do canal ao começar: com o canal
//   promovido no meio, instalava a 1.30.18. O atualizar.ps1 INTEIRO com o pedido de verdade e o canal com respostas controladas;
//   o ensaio para na preparação (o pacote não existe).
// EDGE_DO_TESTE: outra pasta com os mesmos scripts (ex.: os da versão antiga, para provar que o teste reprova neles).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const REVERTER = join(EDGE, 'reverter.ps1');
const ATUALIZAR = join(EDGE, 'atualizar.ps1');
jest.setTimeout(180_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`scripts-do-edge-r6.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
const comPs = temPs && process.platform === 'win32' ? it : it.skip;
const URL_PG = process.env.TEST_PG_URL;

const aspas = (s: string) => `'${s.replace(/'/g, "''")}'`;

let pasta = '';
let bin = '';
beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'regem-edge-r6-'));
  // O "node" que a saúde chama: responde como o /ping de verdade (a versão é o APP_VERSION do .env.local da raiz) e sai como o
  // saude-local.mjs (1 = outra versão, 0 = a esperada).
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
  // O NSSM falso anota cada chamada (a ordem de parar/subir) e aceita tudo.
  writeFileSync(join(bin, 'nssm.cmd'), `@echo %1 %2 >> "${join(pasta, 'nssm.log')}"\r\n@exit /b 0\r\n`);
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

// O Windows de mentira: os quatro serviços rodando (objeto com Status e o WaitForStatus que o Parar-Servicos chama).
const windowsFalso = [
  "$global:estados = @{ 'RegemEdgeApi' = 'Running'; 'RegemEdgeSync' = 'Running'; 'RegemEdgeImpressao' = 'Running'; 'RegemEdgeWeb' = 'Running' }",
  'function Get-Service { param([string]$Name, $ErrorAction)',
  '  if (-not $global:estados.ContainsKey($Name)) { return $null }',
  '  $o = [pscustomobject]@{ Name = $Name; Status = $global:estados[$Name] }',
  '  $o | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value { param($a, $b) }',
  '  return $o }',
  'function Start-Sleep { param($Seconds, $Milliseconds) }',
];

// ===================================== EDGE-R6-01 =====================================
// As ferramentas do Postgres da MESMA versão do servidor (V69): PG_BIN_DO_TESTE, senão a instalação padrão do Windows.
async function binDoPostgres(): Promise<string | null> {
  if (!URL_PG || process.platform !== 'win32') return null;
  const c = new Client({ connectionString: URL_PG });
  await c.connect();
  let maior = 0;
  try {
    maior = Math.floor(Number((await c.query('show server_version_num')).rows[0].server_version_num) / 10000);
  } finally {
    await c.end();
  }
  for (const d of [process.env.PG_BIN_DO_TESTE, `C:\\Program Files\\PostgreSQL\\${maior}\\bin`]) {
    if (!d || !existsSync(join(d, 'pg_restore.exe')) || !existsSync(join(d, 'pg_dump.exe'))) continue;
    const v = spawnSync(join(d, 'pg_restore.exe'), ['--version'], { encoding: 'utf8' }).stdout ?? '';
    if (new RegExp(`\\b${maior}\\.`).test(v)) return d;
  }
  return null;
}

describe('EDGE-R6-01: a reversão com banco não deixa o banco pela metade', () => {
  let pgBin: string | null = null;
  const bancos: string[] = [];
  beforeAll(async () => {
    pgBin = await binDoPostgres();
    if (!pgBin && URL_PG) console.warn('scripts-do-edge-r6.spec: sem o pg_restore da versão do servidor — EDGE-R6-01 PULADO');
  });
  afterAll(async () => {
    if (!URL_PG || !bancos.length) return;
    const c = new Client({ connectionString: URL_PG });
    await c.connect();
    try {
      for (const b of bancos) await c.query(`drop database if exists "${b}" with (force)`);
    } finally {
      await c.end();
    }
  });

  const urlDe = (nome: string) => {
    const u = new URL(URL_PG!);
    u.pathname = `/${nome}`;
    return u.toString();
  };
  async function sql(url: string, texto: string): Promise<any[]> {
    const c = new Client({ connectionString: url });
    await c.connect();
    try {
      return (await c.query(texto)).rows;
    } finally {
      await c.end();
    }
  }

  // O banco da loja na v2 (a cópia guardada pelo atualizar.ps1) e depois na v3 (a venda recente, o cliente mudado e — com
  // `dependencia` — a tabela nova da v3 que referencia uma tabela da v2: o DROP dela falha no meio da restauração).
  async function montar(nome: string, dependencia: boolean) {
    const banco = `regem_r6_restaurar_${nome}_${process.pid}_${Date.now()}`;
    bancos.push(banco);
    await sql(URL_PG!, `create database "${banco}"`);
    const url = urlDe(banco);
    await sql(url, `create table cliente (id int primary key, nome text); create table venda (id int primary key, valor numeric)`);
    await sql(url, `insert into cliente values (1, 'Ana'); insert into venda values (1, 10)`);
    const caso = join(pasta, `rev-${nome}`);
    const raiz = join(caso, 'backend');
    const bak = join(raiz, 'backup-20261201-010000');
    for (const d of [join(raiz, 'dist'), join(raiz, 'web'), join(raiz, 'logs'), join(bak, 'dist'), join(bak, 'web')]) mkdirSync(d, { recursive: true });
    const dump = spawnSync(join(pgBin!, 'pg_dump.exe'), ['--format=custom', `--file=${join(bak, 'db.dump')}`, url], { encoding: 'utf8' });
    if (dump.status !== 0) throw new Error(`pg_dump falhou: ${dump.stderr}`);
    // a v3 em uso: a venda recente e o cliente mudado (e a tabela nova que depende do cliente)
    await sql(url, `insert into venda values (2, 99); update cliente set nome = 'Ana Atual'`);
    if (dependencia) await sql(url, `create table fidelidade (id int primary key, cliente_id int references cliente(id)); insert into fidelidade values (1, 1)`);
    writeFileSync(join(raiz, 'dist', 'main.js'), 'v3');
    writeFileSync(join(bak, 'dist', 'main.js'), 'v2');
    writeFileSync(join(raiz, 'web', 'index.html'), 'v3');
    writeFileSync(join(bak, 'web', 'index.html'), 'v2');
    writeFileSync(join(raiz, '.env.local'), `APP_VERSION=3.0.0\r\nPORT=3001\r\nEDGE_DATABASE_URL=${url}\r\n`);
    writeFileSync(join(bak, 'versao.txt'), '2.0.0');
    writeFileSync(join(bak, 'instalacao.json'), JSON.stringify({ de: '2.0.0', para: '3.0.0', seq: 1 }));
    return { url, raiz };
  }

  function reverterComBanco(nome: string, raiz: string) {
    rmSync(join(pasta, 'nssm.log'), { force: true });
    const r = rodar(`rev-${nome}`, [
      ...windowsFalso,
      `$env:Path = ${aspas(bin)} + ';' + ${aspas(pgBin!)} + ';' + $env:Path`,
      '$falhou = $null',
      `try { & ${aspas(REVERTER)} -Raiz ${aspas(raiz)} -ComBanco *> $null } catch { $falhou = $_.Exception.Message }`,
      '$rc = $LASTEXITCODE',
      `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
      `$av = ([IO.File]::ReadAllLines(${aspas(join(raiz, '.env.local'))}) | Where-Object { $_ -like 'APP_VERSION=*' })`,
      `$o = @{ rc = $rc; falhou = $falhou; fase = $st.fase; erro = $st.erro; acao = $st.acaoFinal; app = "$av"; codigo = [IO.File]::ReadAllText(${aspas(join(raiz, 'dist', 'main.js'))}) }`,
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
    const nssm = existsSync(join(pasta, 'nssm.log')) ? readFileSync(join(pasta, 'nssm.log'), 'utf8').split(/\r?\n/).filter(Boolean) : [];
    return { ...r, nssm };
  }

  comPs('o cenário do auditor — falha tardia no meio da restauração: o banco fica INTEIRO como estava (a venda recente não some)', async () => {
    if (!pgBin) return;
    const { url, raiz } = await montar('falha', true);
    const r = reverterComBanco('falha', raiz);
    // antes: venda = só a antiga (a recente sumiu) e cliente = a linha atual — o banco pela metade, e os serviços subiam assim
    expect(await sql(url, 'select id, valor::int as valor from venda order by id')).toEqual([{ id: 1, valor: 10 }, { id: 2, valor: 99 }]);
    expect(await sql(url, 'select nome from cliente')).toEqual([{ nome: 'Ana Atual' }]);
    expect(await sql(url, 'select count(*)::int as n from fidelidade')).toEqual([{ n: 1 }]);
    // O programa anterior voltou (a reversão só do código, que a v3 aceita) e o fim diz que o banco NÃO foi restaurado.
    expect(r).toMatchObject({ rc: 2, fase: 'erro', codigo: 'v2', app: 'APP_VERSION=2.0.0' });
    expect(r.erro).toMatch(/^banco nao restaurado: o pg_restore terminou com erro \(rc=1\)/);
    expect(r.erro).toMatch(/transacao unica: nada foi aplicado e o banco ficou como estava/);
    expect(r.acao).toMatch(/o banco NAO foi restaurado/);
    // Os serviços só sobem DEPOIS do resultado da restauração (parar → … → subir), com o banco inteiro.
    expect(r.nssm.filter((l: string) => l.startsWith('start')).length).toBe(4);
    expect(r.nssm.findIndex((l: string) => l.startsWith('start'))).toBeGreaterThan(r.nssm.findIndex((l: string) => l.startsWith('stop')));
  });

  comPs('controle íntegro: sem a falha, a transação grava o conjunto inteiro (as duas tabelas da cópia) e a reversão termina ok', async () => {
    if (!pgBin) return;
    const { url, raiz } = await montar('integro', false);
    const r = reverterComBanco('integro', raiz);
    expect(await sql(url, 'select id, valor::int as valor from venda order by id')).toEqual([{ id: 1, valor: 10 }]);
    expect(await sql(url, 'select nome from cliente')).toEqual([{ nome: 'Ana' }]);
    expect(r).toMatchObject({ rc: 0, fase: 'ok', erro: null, codigo: 'v2', app: 'APP_VERSION=2.0.0' });
  });

  it('o comando de restauração é UMA transação com falha imediata (roda no CI)', () => {
    const rev = readFileSync(REVERTER, 'utf8');
    const funcao = /function Restaurar-Banco\([\s\S]*?\r?\n\}\r?\n/.exec(rev)?.[0] ?? '';
    expect(funcao).toMatch(/--clean --if-exists --no-owner --single-transaction --exit-on-error --dbname \$url \$dump/);
    expect([...rev].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
  });
});

// ===================================== EDGE-R6-02 =====================================
// O atualizar.ps1 INTEIRO: o pedido de verdade (logs\update-pedido.json, como a tela e o daemon gravam) e o canal da nuvem com
// respostas controladas (Invoke-RestMethod falso). O pacote não existe — o ensaio para na preparação, como o do auditor.
describe('EDGE-R6-02: o atualizador instala só a versão pedida', () => {
  type Canal = { pedida?: string | null; ultima: string; atualizar?: boolean };
  const atualizarCom = (nome: string, o: Canal): any => {
    const raiz = join(pasta, `atu-${nome}`, 'backend');
    mkdirSync(join(raiz, 'logs'), { recursive: true });
    mkdirSync(join(raiz, 'edge'), { recursive: true });
    writeFileSync(join(raiz, '.env.local'), 'APP_VERSION=1.30.16\r\nPORT=3001\r\nCLOUD_API=https://nuvem.teste/api/v1\r\n');
    if (o.pedida !== undefined) {
      const pedido = { tentativa: `tent-${nome}`, em: new Date().toISOString(), tipo: 'instalar', ...(o.pedida ? { versao: o.pedida } : {}) };
      writeFileSync(join(raiz, 'logs', 'update-pedido.json'), JSON.stringify(pedido));
    }
    return rodar(`atu-${nome}`, [
      ...windowsFalso,
      `$global:ultima = ${aspas(o.ultima)}; $global:atualizar = ${o.atualizar === false ? '$false' : '$true'}; $global:telemetria = @()`,
      'function Invoke-RestMethod { param($Uri, $Headers, $TimeoutSec, $Method, $Body, $ContentType)',
      "  if (\"$Uri\" -like '*/edge/update-check*') { return [pscustomobject]@{ atualizar = $global:atualizar; ultima = $global:ultima; url = 'nao-e-um-endereco'; sha256 = 'abc' } }",
      '  $global:telemetria += , ([string]$Body); return $null }',
      '$falhou = $null',
      `try { & ${aspas(ATUALIZAR)} -Raiz ${aspas(raiz)} *> $null } catch { $falhou = $_.Exception.Message }`,
      `$st = [IO.File]::ReadAllText(${aspas(join(raiz, 'logs', 'update-status.json'))}) | ConvertFrom-Json`,
      `$log = (Get-ChildItem -LiteralPath ${aspas(join(raiz, 'logs'))} -Filter 'atualizar-*.log' | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join ''`,
      '$o = @{ falhou = $falhou; fase = $st.fase; erro = $st.erro; versao = $st.versao; tentativa = $st.tentativa; acao = $st.acaoFinal; log = $log; telemetria = (@($global:telemetria) -join "`n") }',
      "Write-Output ('RESULTADO=' + ($o | ConvertTo-Json -Compress))",
    ]);
  };

  comPs('o cenário do auditor — a 1.30.17 autorizada e o canal promovido para a 1.30.18: para ANTES de baixar, com o motivo', () => {
    const r = atualizarCom('promovido', { pedida: '1.30.17', ultima: '1.30.18' });
    // antes: "Nova versao: 1.30.18. Baixando o pacote..." — a tarefa escolhia a versão do canal depois do disparo
    expect(r.log).not.toMatch(/Nova versao: 1\.30\.18/);
    expect(r.log).not.toMatch(/Baixando o pacote/);
    expect(r).toMatchObject({ fase: 'erro', versao: '1.30.17', tentativa: 'tent-promovido' });
    expect(r.erro).toMatch(/a versao pedida \(1\.30\.17\) nao e mais a que o canal oferece a esta loja - agora o canal oferece a 1\.30\.18; nada foi baixado/);
    expect(r.acao).toMatch(/A versao 1\.30\.17 pedida nao esta mais disponivel .*Nada foi baixado nem alterado/);
    expect(r.telemetria).toMatch(/"tipo":"update_versao_indisponivel"/);
  });

  comPs('controle — o canal estável na 1.30.17: segue com a versão pedida (e o ensaio para no pacote que não existe)', () => {
    const r = atualizarCom('estavel', { pedida: '1.30.17', ultima: '1.30.17' });
    expect(r.log).toMatch(/Versao pedida: 1\.30\.17 - a mesma que o canal oferece\./);
    expect(r.log).toMatch(/Nova versao: 1\.30\.17\. Baixando o pacote/);
    expect(r).toMatchObject({ fase: 'erro', versao: '1.30.17' });
    expect(r.erro).toMatch(/o download nao terminou/);
  });

  comPs('a versão pedida saiu do canal (nenhuma atualização oferecida): para com o motivo, nunca "já está na última"', () => {
    const r = atualizarCom('recolhida', { pedida: '1.30.17', ultima: '1.30.16', atualizar: false });
    expect(r.fase).toBe('erro'); // antes: "ok" — "Ja esta na ultima versao liberada"
    expect(r.erro).toMatch(/o canal nao oferece mais atualizacao para esta loja \(a ultima liberada e a 1\.30\.16\)/);
  });

  comPs('pedido sem a versão (API/daemon de um pacote anterior): vale a do canal, como antes — e o log diz isso', () => {
    const r = atualizarCom('pedido-antigo', { pedida: null, ultima: '1.30.18' });
    expect(r.log).toMatch(/\(aviso\) o pedido nao traz a versao/);
    expect(r.log).toMatch(/Nova versao: 1\.30\.18\. Baixando o pacote/);
  });

  it('os dois scripts seguem em ASCII (o PowerShell 5.1 lê sem BOM) — roda no CI', () => {
    for (const f of [ATUALIZAR, join(EDGE, 'atualizacao-comum.ps1')]) expect([...readFileSync(f, 'utf8')].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
  });
});
