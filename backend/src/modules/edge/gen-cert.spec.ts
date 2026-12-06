import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/no-explicit-any */
const forge = require('node-forge');

// Certificado HTTPS do servidor da loja (edge/gen-cert.mjs). Os aparelhos da loja (caixas,
// totem, KDS) confiam NESTA CA — a reinstalação na MESMA máquina tem de mantê-la. Antes toda
// instalação gerava CA nova e cada aparelho precisava confiar de novo (ERR-111).
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const ARQUIVOS = ['ca.pem', 'server.crt', 'server.key'];
const FORA = '203.0.113.7'; // TEST-NET-3: nunca é IP de uma máquina de verdade

jest.setTimeout(120_000);

const pastas: string[] = [];
const pasta = () => {
  const d = mkdtempSync(join(tmpdir(), 'regem-cert-'));
  pastas.push(d);
  return d;
};
afterAll(() => pastas.forEach((d) => rmSync(d, { recursive: true, force: true })));

function gerar(dir: string, ...args: string[]): string {
  const r = spawnSync(process.execPath, [join(EDGE, 'gen-cert.mjs'), ...args], {
    env: { ...process.env, EDGE_CERT_DIR: dir },
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`gen-cert saiu com ${r.status}: ${r.stderr}`);
  return r.stdout;
}
/**
 * O gen-cert com o relógio DESTA máquina deslocado (o PC da loja com a hora errada): um preload troca o `Date` do processo
 * filho — o código do gerador roda como está, sem gancho de teste.
 */
function gerarComRelogio(dir: string, desvioMs: number, ...args: string[]): string {
  const preload = join(pasta(), 'relogio.cjs');
  writeFileSync(
    preload,
    [
      'const Real = Date;',
      `const desvio = ${desvioMs};`,
      'class Desviado extends Real {',
      '  constructor(...a) { if (a.length === 0) super(Real.now() + desvio); else super(...a); }',
      '  static now() { return Real.now() + desvio; }',
      '}',
      'globalThis.Date = Desviado;',
    ].join('\n'),
  );
  const r = spawnSync(process.execPath, ['--require', preload, join(EDGE, 'gen-cert.mjs'), ...args], {
    env: { ...process.env, EDGE_CERT_DIR: dir },
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`gen-cert (relógio deslocado) saiu com ${r.status}: ${r.stderr}`);
  return r.stdout;
}
const conteudo = (dir: string) => ARQUIVOS.map((n) => readFileSync(join(dir, n), 'utf8')).join('\n');
const ipsDoCert = (dir: string): string[] => {
  const crt = forge.pki.certificateFromPem(readFileSync(join(dir, 'server.crt'), 'utf8'));
  return (crt.getExtension('subjectAltName')?.altNames ?? []).filter((a: any) => a.type === 7).map((a: any) => a.ip);
};
const ipsDaMaquina = () =>
  Object.values(networkInterfaces())
    .flat()
    .filter((a: any) => a && (a.family === 'IPv4' || a.family === 4) && !a.internal)
    .map((a: any) => a.address as string);
const copia = (de: string) => {
  const d = pasta();
  cpSync(de, d, { recursive: true });
  return d;
};

describe('certificado do servidor da loja (edge/gen-cert.mjs)', () => {
  let semIp: string; // conjunto válido, gerado sem IP
  let outro: string; // outro conjunto válido (outra CA)

  beforeAll(() => {
    semIp = pasta();
    gerar(semIp);
    outro = pasta();
    gerar(outro);
  });

  // ERR-307: toda CA era "Regem Edge CA" com série 01 (e todo certificado, 02) — o Windows do servidor tratava as CAs de
  // trocas anteriores como a mesma e usava a errada. Agora a série é única e o certificado aponta para a SUA CA pela chave.
  it('cada conjunto com número de série único, e o certificado do servidor aponta para a CA dele pela chave (SKI/AKI)', () => {
    const ler = (dir: string, n: string) => forge.pki.certificateFromPem(readFileSync(join(dir, n), 'utf8'));
    const [ca1, srv1, ca2] = [ler(semIp, 'ca.pem'), ler(semIp, 'server.crt'), ler(outro, 'ca.pem')];
    expect(ca1.serialNumber).not.toBe(ca2.serialNumber);
    expect(ca1.serialNumber).not.toBe(srv1.serialNumber);
    for (const s of [ca1.serialNumber, srv1.serialNumber, ca2.serialNumber]) {
      expect(s).toMatch(/^[4-7][0-9a-f]{31}$/); // 16 bytes, positivo e sem zero na frente
    }
    // ERR-324: com o 1º byte sorteado zero (1 em 128) a série saía com 15 bytes e este teste falhava de vez em quando.
    expect(readFileSync(join(EDGE, 'gen-cert.mjs'), 'utf8')).toMatch(/b\[0\] = 0x40 \| \(b\[0\] & 0x3f\)/);
    expect(ca1.subject.getField('CN').value).toBe('Regem Edge CA'); // o nome fica (a estação confere por ele — D4)
    const ski = (ca1.getExtension('subjectKeyIdentifier') as any)?.subjectKeyIdentifier;
    // O forge não decodifica o authorityKeyIdentifier ao ler: SEQUENCE { [0] keyIdentifier } pelos bytes da extensão.
    const aki = forge.asn1.fromDer((srv1.getExtension('authorityKeyIdentifier') as any)?.value ?? '') as any;
    expect(ski).toMatch(/^[0-9a-f]{40}$/);
    expect(forge.util.bytesToHex(aki.value[0].value)).toBe(ski);
    expect(ca1.verify(srv1)).toBe(true);
  });

  it('instalação nova gera o conjunto; reinstalar na mesma máquina o MANTÉM', () => {
    const d = pasta();
    const primeira = gerar(d);
    expect(primeira).toContain('Certificado NOVO');
    expect(primeira).toContain('nao havia certificado nesta maquina');
    const antes = conteudo(d);
    const segunda = gerar(d);
    expect(segunda).toContain('Certificado MANTIDO');
    expect(conteudo(d)).toBe(antes);
    expect(readdirSync(d).some((n) => n.startsWith('anterior-'))).toBe(false);
  });

  it('PC com duas placas de rede: a detecção pegou a outra, mas o IP do certificado ainda é desta máquina — mantém', () => {
    const ip = ipsDaMaquina()[0];
    if (!ip) return console.warn('gen-cert.spec: máquina sem IPv4 de rede — caso das duas placas PULADO');
    const d = pasta();
    gerar(d, ip);
    expect(ipsDoCert(d)).toContain(ip);
    const antes = conteudo(d);
    expect(gerar(d, FORA)).toContain('Certificado MANTIDO');
    expect(conteudo(d)).toBe(antes);
  });

  // Parear sem reinstalar (pedido do dono de 22/10/2026): o roteador deu outro IP ao servidor e a reinstalação trocava a
  // CA — TODOS os PCs da loja paravam (erro de certificado no navegador; a estação "não é o servidor desta loja") até
  // cada um ser reinstalado. Os aparelhos falam pelo NOME regem.local e conferem o certificado por ele: o IP não é mais
  // motivo de troca.
  it('IP que não é desta máquina (o roteador deu outro ao servidor): MANTÉM o conjunto, com a nota no log', () => {
    // Certificado sem IP e o instalador passando um: antes trocava para incluir o IP; agora fica.
    const d = copia(semIp);
    const antes = conteudo(d);
    const saida = gerar(d, FORA);
    expect(saida).toContain('Certificado MANTIDO');
    expect(saida).not.toContain('CERT-TROCADO');
    expect(conteudo(d)).toBe(antes);
    expect(readdirSync(d).some((n) => n.startsWith('anterior-'))).toBe(false);

    // Certificado com um IP que não é de nenhuma placa desta máquina: fica, e o log diz por quê.
    const d2 = pasta();
    expect(gerar(d2, FORA)).toContain('Certificado NOVO'); // instalação nova (sem conjunto): sem marcador de troca
    expect(ipsDoCert(d2)).toContain(FORA);
    const antes2 = conteudo(d2);
    const denovo = gerar(d2, FORA);
    expect(denovo).toContain('Certificado MANTIDO');
    expect(conteudo(d2)).toBe(antes2);
    if (ipsDaMaquina().length) expect(denovo).toContain(`o IP do certificado (${FORA}) nao e mais desta maquina - MANTIDO: os aparelhos usam o nome regem.local`);
  });

  it('troca de verdade (havia um conjunto): o marcador CERT-TROCADO para o instalador avisar o dono; instalação nova, sem ele', () => {
    const d0 = pasta();
    expect(gerar(d0)).not.toContain('CERT-TROCADO');
    const d = copia(semIp);
    const antes = conteudo(d);
    const saida = gerar(d, '--novo');
    expect(saida).toContain('CERT-TROCADO: pedido um certificado novo (--novo)');
    expect(saida).toContain('precisam confiar neste');
    const guardada = readdirSync(d).find((n) => n.startsWith('anterior-'));
    expect(guardada).toBeDefined();
    expect(ARQUIVOS.map((n) => readFileSync(join(d, guardada!, n), 'utf8')).join('\n')).toBe(antes);
  });

  it('certificado de outra CA, chave trocada ou arquivo ilegível: conjunto novo, com o motivo', () => {
    const d1 = copia(semIp);
    copyFileSync(join(outro, 'ca.pem'), join(d1, 'ca.pem'));
    expect(gerar(d1)).toContain('CERT-TROCADO: o certificado nao foi assinado por esta CA');

    const d2 = copia(semIp);
    copyFileSync(join(outro, 'server.key'), join(d2, 'server.key'));
    expect(gerar(d2)).toContain('a chave nao e a deste certificado');

    const d3 = copia(semIp);
    writeFileSync(join(d3, 'server.crt'), 'isto nao e um certificado');
    expect(gerar(d3)).toContain('arquivos do certificado ilegiveis');
  });

  it('vencendo em menos de 60 dias: conjunto novo', () => {
    const d = pasta();
    const caKeys = forge.pki.rsa.generateKeyPair(2048);
    const ca = forge.pki.createCertificate();
    ca.publicKey = caKeys.publicKey;
    ca.serialNumber = '01';
    ca.validity.notBefore = new Date(Date.now() - 86_400_000);
    ca.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
    const nomeCa = [{ name: 'commonName', value: 'Regem Edge CA' }];
    ca.setSubject(nomeCa);
    ca.setIssuer(nomeCa);
    ca.setExtensions([{ name: 'basicConstraints', cA: true }]);
    ca.sign(caKeys.privateKey, forge.md.sha256.create());
    const srvKeys = forge.pki.rsa.generateKeyPair(2048);
    const srv = forge.pki.createCertificate();
    srv.publicKey = srvKeys.publicKey;
    srv.serialNumber = '02';
    srv.validity.notBefore = new Date(Date.now() - 86_400_000);
    srv.validity.notAfter = new Date(Date.now() + 30 * 86_400_000); // vence em 30 dias
    srv.setSubject([{ name: 'commonName', value: 'regem.local' }]);
    srv.setIssuer(nomeCa);
    srv.sign(caKeys.privateKey, forge.md.sha256.create());
    writeFileSync(join(d, 'ca.pem'), forge.pki.certificateToPem(ca));
    writeFileSync(join(d, 'server.crt'), forge.pki.certificateToPem(srv));
    writeFileSync(join(d, 'server.key'), forge.pki.privateKeyToPem(srvKeys.privateKey));
    expect(gerar(d)).toMatch(/Certificado NOVO .*o certificado vence em \d{4}-\d{2}-\d{2}/);
  });

  // EDGE-R1-53 (auditoria do edge, R1 do prompt único): gerado com o relógio 3 dias ADIANTADO e a hora corrigida, o
  // gerador dizia "MANTIDO" — o certificado só valeria dali a 48 h e nenhum aparelho com a hora certa o aceitava.
  it('EDGE-R1-53: gerado com o relógio 3 dias adiantado e a hora corrigida, troca — o conjunto novo já vale agora', () => {
    const d = pasta();
    const ler = (n: string) => forge.pki.certificateFromPem(readFileSync(join(d, n), 'utf8'));
    expect(gerarComRelogio(d, 3 * 86_400_000)).toContain('Certificado NOVO');
    // O cenário do auditor: com a hora certa, faltam ~48 h para o início da validade.
    const faltam = ler('server.crt').validity.notBefore.getTime() - Date.now();
    expect(faltam).toBeGreaterThan(47 * 3_600_000);
    expect(faltam).toBeLessThan(49 * 3_600_000);
    const antes = conteudo(d);

    const saida = gerar(d); // a hora corrigida
    expect(saida).toContain('Certificado NOVO');
    expect(saida).not.toContain('Certificado MANTIDO');
    expect(saida).toMatch(/CERT-TROCADO: o certificado so vale a partir de \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC \(foi gerado com o relogio adiantado\)/);
    expect(saida).toContain('precisam confiar neste'); // a orientação aos aparelhos
    const agora = Date.now();
    for (const n of ['ca.pem', 'server.crt']) {
      expect(ler(n).validity.notBefore.getTime()).toBeLessThanOrEqual(agora);
      expect(ler(n).validity.notAfter.getTime()).toBeGreaterThan(agora + 60 * 86_400_000);
    }
    expect(ler('ca.pem').verify(ler('server.crt'))).toBe(true);
    // O anterior fica guardado, e a próxima reinstalação com a hora certa MANTÉM o novo.
    const guardada = readdirSync(d).find((n) => n.startsWith('anterior-'));
    expect(guardada).toBeDefined();
    expect(ARQUIVOS.map((n) => readFileSync(join(d, guardada!, n), 'utf8')).join('\n')).toBe(antes);
    expect(gerar(d)).toContain('Certificado MANTIDO');
  });

  it('EDGE-R1-53: a CA que ainda não vale (o certificado do servidor, sim) também troca o conjunto', () => {
    const d = pasta();
    const caKeys = forge.pki.rsa.generateKeyPair(2048);
    const ca = forge.pki.createCertificate();
    ca.publicKey = caKeys.publicKey;
    ca.serialNumber = '4a';
    ca.validity.notBefore = new Date(Date.now() + 2 * 86_400_000); // só vale daqui a 2 dias
    ca.validity.notAfter = new Date(Date.now() + 3650 * 86_400_000);
    const nomeCa = [{ name: 'commonName', value: 'Regem Edge CA' }];
    ca.setSubject(nomeCa);
    ca.setIssuer(nomeCa);
    ca.setExtensions([{ name: 'basicConstraints', cA: true }]);
    ca.sign(caKeys.privateKey, forge.md.sha256.create());
    const srvKeys = forge.pki.rsa.generateKeyPair(2048);
    const srv = forge.pki.createCertificate();
    srv.publicKey = srvKeys.publicKey;
    srv.serialNumber = '4b';
    srv.validity.notBefore = new Date(Date.now() - 86_400_000);
    srv.validity.notAfter = new Date(Date.now() + 3650 * 86_400_000);
    srv.setSubject([{ name: 'commonName', value: 'regem.local' }]);
    srv.setIssuer(nomeCa);
    srv.sign(caKeys.privateKey, forge.md.sha256.create());
    writeFileSync(join(d, 'ca.pem'), forge.pki.certificateToPem(ca));
    writeFileSync(join(d, 'server.crt'), forge.pki.certificateToPem(srv));
    writeFileSync(join(d, 'server.key'), forge.pki.privateKeyToPem(srvKeys.privateKey));
    expect(gerar(d)).toMatch(/CERT-TROCADO: a CA so vale a partir de \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
  });

  it('--novo troca o conjunto mesmo quando ele ainda serve', () => {
    const d = copia(semIp);
    const antes = conteudo(d);
    const saida = gerar(d, '--novo');
    expect(saida).toContain('pedido um certificado novo (--novo)');
    expect(conteudo(d)).not.toBe(antes);
  });
});
