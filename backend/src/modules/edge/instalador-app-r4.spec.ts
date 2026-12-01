import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import * as https from 'node:https';
import * as net from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as forge from 'node-forge';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R4-06 (auditoria do edge, rodada 4, 30/11/2026): o fim do instalador dizia "OK - app no ar" quando só a PORTA do app
// respondia — com a página devolvendo HTTP 200 e com ela devolvendo 500, bastava a porta aceitar a conexão (`Testa-Porta`).
// Agora `Testa-App` consulta a página de entrada (/entrar, a do atalho da loja) por https://localhost:<porta> — o mesmo
// endereço do atalho, com a conferência do certificado local do `Confiar-NoLocal` —: só o 200 com conteúdo é "app no ar"; o
// status recusado e a porta aberta sem página têm frase própria. As funções saem do próprio instalar-tudo.ps1 pela árvore do
// analisador e rodam no PowerShell 5.1 contra servidores HTTPS de teste (nada toca o Windows de verdade).
// EDGE_DO_TESTE: outra pasta com o instalar-tudo.ps1 (ex.: o da versão antiga, para provar que o teste reprova nele).
const EDGE = process.env.EDGE_DO_TESTE || join(__dirname, '..', '..', '..', 'edge');
const INSTALAR_TUDO = join(EDGE, 'instalar-tudo.ps1');
jest.setTimeout(120_000);

const PS = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const temPs = spawnSync(PS, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' }).status === 0;
if (!temPs) console.warn(`instalador-app-r4.spec: sem ${PS} — a execução do PowerShell fica PULADA`);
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
  c.serialNumber = '04';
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

describe('instalador: o teste do app no fim (EDGE-R4-06)', () => {
  const servidores: net.Server[] = [];
  let pasta = '';
  beforeAll(() => {
    pasta = mkdtempSync(join(tmpdir(), 'regem-app-r4-'));
  });
  afterAll(() => {
    for (const s of servidores) s.close();
    rmSync(pasta, { recursive: true, force: true });
  });

  comPs('só a página de entrada com 200 e conteúdo é "app no ar"; 500, 502, 200 vazio, porta muda e porta morta não', async () => {
    const tls = certificado();
    const caminhos: string[] = [];
    // A página de entrada responde `status` com `corpo`; qualquer outro caminho, 404 (o teste prova que consulta /entrar).
    const pagina = async (status: number, corpo: string) => {
      const s = https.createServer(tls, (req, res) => {
        caminhos.push(String(req.url));
        if ((req.url || '').split('?')[0] !== '/entrar') {
          res.writeHead(404, { 'content-type': 'text/plain' });
          return res.end('nao encontrado');
        }
        res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
        res.end(corpo);
      });
      servidores.push(s);
      return ouvir(s);
    };
    const p200 = await pagina(200, '<!doctype html><html><body>Regem - entrar</body></html>');
    const p500 = await pagina(500, 'Internal Server Error');
    const p502 = await pagina(502, 'App iniciando, tente de novo em instantes.'); // o proxy do edge-web sem o Next
    const pVazia = await pagina(200, '');
    // Aceita a conexão e fecha sem responder nada.
    const mudo = net.createServer((s) => s.destroy());
    servidores.push(mudo);
    const pTcp = await ouvir(mudo);
    const vazio = net.createServer();
    const pMorta = await ouvir(vazio);
    await new Promise((r) => vazio.close(r));

    const roteiro = join(pasta, 'app.ps1');
    writeFileSync(
      roteiro,
      [
        "$ErrorActionPreference = 'Stop'",
        'function Diga($m) { }',
        '[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12',
        carregar(INSTALAR_TUDO, 'Confiar-NoLocal'),
        'if (-not (Confiar-NoLocal)) { throw "Confiar-NoLocal falhou" }',
        carregar(INSTALAR_TUDO, 'Testa-Porta'),
        carregar(INSTALAR_TUDO, 'Testa-App'),
        carregar(INSTALAR_TUDO, 'Mensagem-DoApp'),
        '$res = @{}',
        `foreach ($par in @(@('200', ${p200}), @('500', ${p500}), @('502', ${p502}), @('vazia', ${pVazia}), @('tcp', ${pTcp}), @('morta', ${pMorta}))) {`,
        '  $r = Testa-App $par[1]',
        '  $res[$par[0]] = @{ r = "$r"; st = $script:StatusDoApp; msg = (Mensagem-DoApp $r $script:StatusDoApp 3001 "C:\\logs") }',
        '}',
        "'RESULTADO=' + (ConvertTo-Json @{ res = $res } -Compress -Depth 5)",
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
    const r = JSON.parse(m[1]).res;
    expect(r['200']).toMatchObject({ r: 'ok', st: 200, msg: 'OK - app no ar (porta 3001): a pagina de entrada respondeu.' });
    expect(caminhos).toContain('/entrar');
    expect(caminhos.filter((c) => c !== '/entrar')).toEqual([]);
    // antes: a porta aceitava a conexão → "OK - app no ar (porta 3001)." com o 500 também
    expect(r['500']).toMatchObject({ r: 'falha', st: 500 });
    expect(r['500'].msg).toBe('AVISO: o app (porta 3001) respondeu HTTP 500 na pagina de entrada (o esperado e 200); veja o log RegemEdgeWeb.err.log em C:\\logs.');
    expect(r['502']).toMatchObject({ r: 'falha', st: 502 });
    expect(r.vazia).toMatchObject({ r: 'vazia', st: 200 });
    expect(r.vazia.msg).toMatch(/^AVISO: a porta 3001 do app responde, mas a pagina de entrada veio VAZIA/);
    expect(r.tcp).toMatchObject({ r: 'tcp', st: null });
    expect(r.tcp.msg).toMatch(/^AVISO: a porta 3001 do app aceita conexao, mas a pagina de entrada nao respondeu por HTTPS daqui/);
    expect(r.morta).toMatchObject({ r: 'fechada', st: null });
    expect(r.morta.msg).toMatch(/^AVISO: app \(porta 3001\) ainda nao subiu/);
    for (const k of ['500', '502', 'vazia', 'tcp', 'morta']) expect(r[k].msg).not.toMatch(/no ar/);
  });

  it('o fim do instalador usa a página (não mais só a porta) e espera com prazo (roda também no CI)', () => {
    const s = readFileSync(INSTALAR_TUDO, 'utf8');
    expect(s).not.toMatch(/if \(Testa-Porta \$PortaWeb\) \{ \$okWeb = \$true/);
    expect(s).not.toMatch(/Diga "OK - app no ar \(porta \$PortaWeb\)\."/);
    expect(s).toMatch(/\$resApp = Testa-App \$PortaWeb/);
    expect(s).toMatch(/\$fimApp = \(Get-Date\)\.AddSeconds\(60\)/);
    expect(s).toMatch(/Diga \(Mensagem-DoApp \$resApp \$script:StatusDoApp \$PortaWeb \$logDir\)/);
    // a conferência do certificado local vem ANTES (o mesmo delegate compilado do /ping)
    expect(s.indexOf('if (-not (Confiar-NoLocal))')).toBeLessThan(s.indexOf('$resApp = Testa-App $PortaWeb'));
    // o trecho novo em ASCII (o arquivo tem BOM e acentos de antes; o trecho não depende disso)
    const trecho = s.slice(s.indexOf('# EDGE-R4-06'), s.indexOf('Diga (Mensagem-DoApp'));
    expect(trecho.length).toBeGreaterThan(100);
    expect([...trecho].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
  });
});
