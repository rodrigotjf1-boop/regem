import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import * as https from 'node:https';
import * as net from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as forge from 'node-forge';

// EDGE-R3-06, parte 2 (conferência da rodada 3 do edge, 30/11/2026): o `confiar-certificado.ps1` — o script que os OUTROS PCs
// Windows da loja baixam do servidor (`/confiar-certificado.ps1`) para passar a confiar nele — usava o mesmo
// `ServerCertificateValidationCallback = { $true }` que o instalador. No PowerShell 5.1 o scriptblock não roda (o .NET confere
// o certificado noutro thread, sem Runspace): o download do ca.pem falhava SEMPRE ("A conexão subjacente estava fechada") e o
// script nunca funcionou. Agora a conferência é um delegate compilado que aceita só o certificado emitido pela "Regem Edge CA",
// e o arquivo baixado só vai para a Raiz Confiável se for a CA do Regem (V71). As funções saem do próprio script pela árvore do
// analisador e rodam no PowerShell 5.1 contra servidores HTTPS de teste (nada é instalado no Windows).
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const SCRIPT = join(EDGE, 'confiar-certificado.ps1');
jest.setTimeout(120_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`confiar-certificado-r3.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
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

type Par = { chave: forge.pki.rsa.PrivateKey; pem: string; cert: forge.pki.Certificate };
let serie = 10;
function chaves() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  return { pub: forge.pki.publicKeyFromPem(publicKey), priv: forge.pki.privateKeyFromPem(privateKey), privPem: privateKey };
}
function autoridade(nome: string): Par & { privPem: string } {
  const k = chaves();
  const c = forge.pki.createCertificate();
  c.publicKey = k.pub;
  c.serialNumber = (serie++).toString(16).padStart(2, '0');
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 86_400_000);
  c.setSubject([{ name: 'commonName', value: nome }]);
  c.setIssuer([{ name: 'commonName', value: nome }]);
  c.setExtensions([{ name: 'basicConstraints', cA: true, critical: true }]);
  c.sign(k.priv, forge.md.sha256.create());
  return { chave: k.priv, pem: forge.pki.certificateToPem(c), cert: c, privPem: k.privPem };
}
function doServidor(ca: Par): { key: string; cert: string } {
  const k = chaves();
  const c = forge.pki.createCertificate();
  c.publicKey = k.pub;
  c.serialNumber = (serie++).toString(16).padStart(2, '0');
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 86_400_000);
  c.setSubject([{ name: 'commonName', value: 'regem.local' }]);
  c.setIssuer(ca.cert.subject.attributes);
  c.setExtensions([{ name: 'basicConstraints', cA: false }]);
  c.sign(ca.chave, forge.md.sha256.create());
  return { key: k.privPem, cert: forge.pki.certificateToPem(c) };
}

const ouvir = (srv: net.Server) =>
  new Promise<number>((ok, erro) => {
    srv.once('error', erro);
    srv.listen(0, '127.0.0.1', () => ok((srv.address() as net.AddressInfo).port));
  });

describe('confiar-certificado.ps1: o download do ca.pem no PowerShell 5.1 (EDGE-R3-06, parte 2)', () => {
  const servidores: net.Server[] = [];
  let pasta = '';
  beforeAll(() => {
    pasta = mkdtempSync(join(tmpdir(), 'regem-confiar-r3-'));
  });
  afterAll(() => {
    for (const s of servidores) s.close();
    rmSync(pasta, { recursive: true, force: true });
  });

  it('o script não usa mais o scriptblock como conferência do certificado', () => {
    const texto = readFileSync(SCRIPT, 'utf8');
    expect(texto).not.toMatch(/ServerCertificateValidationCallback\s*=\s*\{/);
    expect(texto).toMatch(/\[RegemConfiaNaCaDaLoja\]::Delegado/);
    // o .ps1 do edge é ASCII (V19)
    expect(/[^\x00-\x7F]/.test(texto)).toBe(false);
  });

  comPs('baixa a CA do servidor da loja, recusa o servidor de outra CA e recusa o arquivo que não é a CA do Regem', async () => {
    const regem = autoridade('Regem Edge CA');
    const outra = autoridade('Outra CA');
    const servir = async (tls: { key: string; cert: string }, corpo: string) => {
      const s = https.createServer(tls, (_req, res) => {
        res.writeHead(200, { 'content-type': 'application/x-pem-file' });
        res.end(corpo);
      });
      servidores.push(s);
      return ouvir(s);
    };
    const tlsDaLoja = doServidor(regem);
    const pLoja = await servir(tlsDaLoja, regem.pem); // o servidor da loja: certificado da Regem Edge CA, serve a CA
    const pOutra = await servir(doServidor(outra), outra.pem); // um servidor com certificado de OUTRA CA
    const pArquivoErrado = await servir(doServidor(regem), outra.pem); // certificado certo, mas o arquivo não é a CA do Regem
    const pFolha = await servir(doServidor(regem), tlsDaLoja.cert); // o arquivo é um certificado de servidor, não de autoridade

    const roteiro = join(pasta, 'confiar.ps1');
    writeFileSync(
      roteiro,
      [
        "$ErrorActionPreference = 'Stop'",
        '[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12',
        carregar(SCRIPT, 'Preparar-DownloadDaCa'),
        carregar(SCRIPT, 'Conferir-CaBaixada'),
        'if (-not (Preparar-DownloadDaCa)) { throw "Preparar-DownloadDaCa falhou" }',
        '$res = @{}',
        `foreach ($par in @(@('loja', ${pLoja}), @('outra', ${pOutra}), @('arquivoErrado', ${pArquivoErrado}), @('folha', ${pFolha}))) {`,
        `  $dest = Join-Path ${aspas(pasta)} ($par[0] + '.crt')`,
        '  try {',
        "    Invoke-WebRequest -Uri ('https://127.0.0.1:' + $par[1] + '/ca.pem') -OutFile $dest -UseBasicParsing",
        '    $p = Conferir-CaBaixada $dest',
        "    if ($p) { $res[$par[0]] = 'recusado: ' + $p } else { $res[$par[0]] = 'ok' }",
        "  } catch { $res[$par[0]] = 'falhou: ' + $_.Exception.Message }",
        '}',
        "'RESULTADO=' + (ConvertTo-Json $res -Compress)",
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
    // antes: o `{ $true }` não rodava no PowerShell 5.1 e o download falhava sempre ("A conexão subjacente estava fechada")
    expect(r.loja).toBe('ok');
    // o servidor com certificado de outra CA não entrega nada
    expect(r.outra).toMatch(/^falhou: /);
    // o arquivo baixado que não é a CA do Regem nunca vai para a Raiz Confiável
    expect(r.arquivoErrado).toMatch(/^recusado: o certificado baixado nao e a CA do Regem/);
    expect(r.folha).toMatch(/^recusado: /);
  });
});
