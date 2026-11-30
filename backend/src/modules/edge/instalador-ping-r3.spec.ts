import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import * as https from 'node:https';
import * as net from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as forge from 'node-forge';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R3-06 (auditoria do edge, rodada 3, 29/11/2026): o fim do instalador dizia "OK - API respondeu" com o /ping devolvendo
// 500 ou 404 — o `Testa-Ping` caía no teste de porta TCP sempre que a resposta não era 200 nem 503 (a porta aberta = "no ar").
// Agora, havendo resposta HTTP, só o 200 vale (o status vai para a frase); o teste de porta só roda quando NÃO houve resposta
// HTTP e volta 'tcp' ("conectividade TCP"), nunca "a API respondeu". A função sai do próprio instalar-tudo.ps1 pela árvore do
// analisador e roda no PowerShell 5.1 contra servidores HTTPS de teste (nada toca o Windows de verdade).
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const INSTALAR_TUDO = join(EDGE, 'instalar-tudo.ps1');
jest.setTimeout(120_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`instalador-ping-r3.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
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

function certificado() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  const c = forge.pki.createCertificate();
  c.publicKey = forge.pki.publicKeyFromPem(publicKey);
  c.serialNumber = '03';
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 86_400_000);
  c.setSubject([{ name: 'commonName', value: 'regem.local' }]);
  c.setIssuer([{ name: 'commonName', value: 'regem.local' }]);
  c.sign(forge.pki.privateKeyFromPem(privateKey), forge.md.sha256.create());
  return { key: privateKey, cert: forge.pki.certificateToPem(c) };
}

const ouvir = (srv: net.Server) =>
  new Promise<number>((ok, erro) => {
    srv.once('error', erro);
    srv.listen(0, '127.0.0.1', () => ok((srv.address() as net.AddressInfo).port));
  });

describe('instalador: o teste da API no fim (EDGE-R3-06)', () => {
  const servidores: net.Server[] = [];
  let pasta = '';
  beforeAll(() => {
    pasta = mkdtempSync(join(tmpdir(), 'regem-ping-r3-'));
  });
  afterAll(() => {
    for (const s of servidores) s.close();
    rmSync(pasta, { recursive: true, force: true });
  });

  comPs('só o 200 é "API respondeu"; 500/404/503 voltam falha com o status; sem resposta HTTP e porta aberta é "conectividade TCP"', async () => {
    const tls = certificado();
    const comStatus = async (status: number) => {
      const s = https.createServer(tls, (_req, res) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ regem: status === 200 }));
      });
      servidores.push(s);
      return ouvir(s);
    };
    const p200 = await comStatus(200);
    const p500 = await comStatus(500);
    const p404 = await comStatus(404);
    const p503 = await comStatus(503);
    // Aceita a conexão e fecha sem responder nada (o TLS do PowerShell que não fecha com o certificado da loja).
    const mudo = net.createServer((s) => s.destroy());
    servidores.push(mudo);
    const pTcp = await ouvir(mudo);
    // Uma porta sem ninguém.
    const vazio = net.createServer();
    const pMorta = await ouvir(vazio);
    await new Promise((r) => vazio.close(r));

    const roteiro = join(pasta, 'ping.ps1');
    writeFileSync(
      roteiro,
      [
        "$ErrorActionPreference = 'Stop'",
        '$script:ditos = @()',
        'function Diga($m) { $script:ditos += ,"$m" }',
        '[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12',
        // A MESMA conferência do certificado do instalador (o `{ $true }` não roda no PowerShell 5.1: sem Runspace no thread).
        carregar(INSTALAR_TUDO, 'Confiar-NoLocal'),
        'if (-not (Confiar-NoLocal)) { throw "Confiar-NoLocal falhou" }',
        carregar(INSTALAR_TUDO, 'Testa-Ping'),
        carregar(INSTALAR_TUDO, 'Mensagem-DoPing'),
        // O delegado aceita o certificado próprio só no próprio PC; fora dele, só o válido.
        '$erroNome = [System.Net.Security.SslPolicyErrors]::RemoteCertificateNameMismatch',
        '$conf = @{',
        "  local = [RegemConfiaNoLocal]::Conferir([System.Net.WebRequest]::Create('https://localhost:3002/api/v1/ping'), $null, $null, $erroNome);",
        "  loopback = [RegemConfiaNoLocal]::Conferir([System.Net.WebRequest]::Create('https://127.0.0.1:3002/'), $null, $null, $erroNome);",
        "  fora = [RegemConfiaNoLocal]::Conferir([System.Net.WebRequest]::Create('https://api.exemplo.com.br/'), $null, $null, $erroNome);",
        "  foraValido = [RegemConfiaNoLocal]::Conferir([System.Net.WebRequest]::Create('https://api.exemplo.com.br/'), $null, $null, [System.Net.Security.SslPolicyErrors]::None)",
        '}',
        '$res = @{}',
        `foreach ($par in @(@('200', ${p200}), @('500', ${p500}), @('404', ${p404}), @('503', ${p503}), @('tcp', ${pTcp}), @('morta', ${pMorta}))) {`,
        '  $script:StatusDoPing = $null',
        '  $r = Testa-Ping $par[1]',
        '  $res[$par[0]] = @{ r = "$r"; st = $script:StatusDoPing }',
        '}',
        '$msg = @{',
        "  ok = (Mensagem-DoPing $true $false 200 3002 'C:\\logs');",
        "  tcp = (Mensagem-DoPing $false $true $null 3002 'C:\\logs');",
        "  st500 = (Mensagem-DoPing $false $false 500 3002 'C:\\logs');",
        "  nada = (Mensagem-DoPing $false $false $null 3002 'C:\\logs')",
        '}',
        "'RESULTADO=' + (ConvertTo-Json @{ res = $res; msg = $msg; ditos = $script:ditos; conf = $conf } -Compress -Depth 5)",
      ].join('\r\n'),
    );
    const saida = await new Promise<{ codigo: number; texto: string }>((ok) => {
      const p = spawn(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roteiro], { stdio: ['ignore', 'pipe', 'pipe'] });
      let texto = '';
      p.stdout.on('data', (d) => (texto += d));
      p.stderr.on('data', (d) => (texto += d));
      p.on('close', (codigo) => ok({ codigo: codigo ?? -1, texto }));
    });
    const m = saida.texto.match(/RESULTADO=(.*)/);
    if (!m) throw new Error(`o roteiro não respondeu:\n${saida.texto}`);
    const r = JSON.parse(m[1]);
    // antes: o `{ $true }` não rodava (sem Runspace) — o HTTPS falhava sempre e tudo virava teste de porta
    expect(r.res['200']).toEqual({ r: 'ok', st: 200 });
    expect(r.conf).toEqual({ local: true, loopback: true, fora: false, foraValido: true });
    // antes: $true pelo teste de porta — e o instalador dizia "OK - API respondeu"
    expect(r.res['500']).toEqual({ r: 'falha', st: 500 });
    expect(r.res['404']).toEqual({ r: 'falha', st: 404 });
    expect(r.res['503']).toEqual({ r: 'falha', st: 503 });
    expect(r.res.tcp).toEqual({ r: 'tcp', st: null });
    expect(r.res.morta).toEqual({ r: 'falha', st: null });
    expect(r.ditos.join('\n')).toMatch(/BANCO local esta fora \(503 no \/ping\)/);
    expect(r.msg.ok).toBe('OK - API respondeu (porta 3002).');
    expect(r.msg.tcp).toMatch(/^AVISO: a porta 3002 aceita conexao \(conectividade TCP\)/);
    expect(r.msg.tcp).not.toMatch(/API respondeu/);
    expect(r.msg.st500).toMatch(/respondeu HTTP 500 no \/ping \(o esperado e 200\)/);
    expect(r.msg.nada).toMatch(/^AVISO: API \(porta 3002\) ainda nao respondeu/);
  });
});
