// Gera a mini-CA + certificado local do edge (HTTPS na LAN, sem internet).
// O cert cobre regem.local, localhost, 127.0.0.1 e o IP passado. O instalador
// confia o CA no Windows de cada equipamento cliente -> HTTPS valido (SW + camera)
// sem aviso. Feito em Node puro (node-forge) para NAO depender de openssl no PATH.
//
//   node edge/gen-cert.mjs <IP-do-servidor>          (ex.: node edge/gen-cert.mjs 192.168.1.2)
//   node edge/gen-cert.mjs <IP-do-servidor> --novo   gera um conjunto novo mesmo se o atual serve
//
// Saida em edge/certs/: ca.pem (confiar nos clientes), server.crt, server.key
// (apontar EDGE_TLS_CERT/EDGE_TLS_KEY para eles). EDGE_CERT_DIR troca a pasta (teste).
//
// REINSTALACAO NA MESMA MAQUINA: se o conjunto atual ainda serve, ele FICA. Os aparelhos da
// loja (caixas, totem, KDS) confiam NESTA CA - trocar obrigaria cada um a confiar de novo, e o
// totem a ser pareado de novo. Antes toda (re)instalacao gerava CA nova. Serve quando: os tres
// arquivos existem e abrem, o certificado foi assinado por esta CA, a chave e a dele, os dois JA
// valem (o inicio da validade nao esta no futuro) e nenhum dos dois vence em menos de 60 dias.
// Qualquer falha -> conjunto novo, com o motivo no log, e o anterior guardado em certs/anterior-*.
// O inicio da validade (EDGE-R1-53): um conjunto gerado com o relogio adiantado (3 dias) era MANTIDO
// depois de a hora ser corrigida - o certificado so valeria dali a 2 dias e nenhum aparelho com a
// hora certa o aceitava (o icone do servidor dizia "o certificado nao e o da loja").
// A chave privada da CA NAO e guardada de proposito: quem a tivesse emitiria certificado
// para QUALQUER site nos aparelhos que confiam nela. Por isso o IP do certificado nao pode ser
// trocado sem CA nova - e por isso o IP NAO e mais motivo de troca (parear sem reinstalar, pedido
// do dono de 22/10/2026): os aparelhos falam pelo NOME regem.local (coberto pelo certificado) e
// conferem o certificado por ele, nunca pelo IP. Trocar a CA porque o roteador deu outro IP ao
// servidor derrubava TODOS os PCs da loja (erro de certificado no navegador; a estacao "nao e o
// servidor desta loja") ate cada um ser reinstalado. Quando o conjunto e trocado de verdade, a
// saida traz "CERT-TROCADO: <motivo>" para o instalador avisar o dono.
import { randomBytes } from 'crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { networkInterfaces } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import forge from 'node-forge';

const args = process.argv.slice(2);
const novo = args.includes('--novo');
const ip = (args.find((a) => !a.startsWith('--')) || '').trim();
const dir = process.env.EDGE_CERT_DIR || join(dirname(fileURLToPath(import.meta.url)), 'certs');
const ARQUIVOS = ['ca.pem', 'server.crt', 'server.key'];
const DIAS_MINIMOS = 60;
const dia = (d) => d.toISOString().slice(0, 10);
const quando = (d) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
mkdirSync(dir, { recursive: true });

function ipsDoCertificado(crt) {
  const san = crt.getExtension('subjectAltName');
  return (san?.altNames ?? []).filter((a) => a.type === 7 && a.ip && a.ip !== '127.0.0.1').map((a) => a.ip);
}

function ipsDaMaquina() {
  const ips = new Set();
  for (const lista of Object.values(networkInterfaces())) {
    for (const a of lista ?? []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) ips.add(a.address);
    }
  }
  return ips;
}

// Por que o conjunto atual NAO serve - ou null quando serve.
function motivoParaTrocar() {
  if (!ARQUIVOS.every((n) => existsSync(join(dir, n)))) return 'nao havia certificado nesta maquina';
  let ca;
  let crt;
  let key;
  try {
    ca = forge.pki.certificateFromPem(readFileSync(join(dir, 'ca.pem'), 'utf8'));
    crt = forge.pki.certificateFromPem(readFileSync(join(dir, 'server.crt'), 'utf8'));
    key = forge.pki.privateKeyFromPem(readFileSync(join(dir, 'server.key'), 'utf8'));
  } catch (e) {
    return `arquivos do certificado ilegiveis (${e.message})`;
  }
  let assinado = false;
  try { assinado = ca.verify(crt); } catch { /* emissor diferente */ }
  if (!assinado) return 'o certificado nao foi assinado por esta CA';
  if (key.n.compareTo(crt.publicKey.n) !== 0 || key.e.compareTo(crt.publicKey.e) !== 0) {
    return 'a chave nao e a deste certificado';
  }
  // O INICIO da validade da cadeia (EDGE-R1-53): o que ainda nao vale com a hora de agora e trocado - com a hora certa,
  // o conjunto novo vale desde ontem. A troca imprime CERT-TROCADO e o instalador orienta o dono a confiar de novo (V71).
  const agoraMs = Date.now();
  if (crt.validity.notBefore.getTime() > agoraMs) {
    return `o certificado so vale a partir de ${quando(crt.validity.notBefore)} (foi gerado com o relogio adiantado)`;
  }
  if (ca.validity.notBefore.getTime() > agoraMs) {
    return `a CA so vale a partir de ${quando(ca.validity.notBefore)} (foi gerada com o relogio adiantado)`;
  }
  const limite = agoraMs + DIAS_MINIMOS * 24 * 3600 * 1000;
  if (crt.validity.notAfter.getTime() < limite) return `o certificado vence em ${dia(crt.validity.notAfter)}`;
  if (ca.validity.notAfter.getTime() < limite) return `a CA vence em ${dia(ca.validity.notAfter)}`;
  // O IP nao e motivo de troca (ver o topo): so anota, para o log, quando o do certificado nao e mais desta maquina.
  const doCert = ipsDoCertificado(crt);
  const daMaquina = ipsDaMaquina();
  if (doCert.length && daMaquina.size && !doCert.some((x) => daMaquina.has(x))) {
    notaDoIp = `o IP do certificado (${doCert.join(', ')}) nao e mais desta maquina - MANTIDO: os aparelhos usam o nome regem.local`;
  }
  return null;
}
let notaDoIp = '';

const havia = ARQUIVOS.some((n) => existsSync(join(dir, n)));
const motivo = novo ? 'pedido um certificado novo (--novo)' : motivoParaTrocar();

if (!motivo) {
  const crt = forge.pki.certificateFromPem(readFileSync(join(dir, 'server.crt'), 'utf8'));
  const doCert = ipsDoCertificado(crt);
  console.log(`Certificado MANTIDO em ${dir} - caixas, totem e KDS seguem confiando nele.`);
  console.log(`- IP: ${doCert.join(', ') || '(sem IP)'}; vale ate ${dia(crt.validity.notAfter)}`);
  if (notaDoIp) console.log(`- ${notaDoIp}`);
  process.exit(0);
}

const anos = (base, n) => { const d = new Date(base); d.setFullYear(d.getFullYear() + n); return d; };
const agora = new Date();
const ontem = new Date(agora.getTime() - 24 * 3600 * 1000); // margem p/ relogio adiantado do cliente

// Numero de serie UNICO (ERR-307): antes toda CA era "Regem Edge CA" com serie 01 (e todo certificado, serie 02) - o
// Windows tratava as CAs de trocas anteriores como a mesma e usava a errada. 16 bytes aleatorios, positivo e SEM zero na
// frente (1o byte entre 0x40 e 0x7f): com o 1o byte zero (1 em 128) o DER encurta a serie para 15 bytes (ERR-324).
const serieUnica = () => { const b = randomBytes(16); b[0] = 0x40 | (b[0] & 0x3f); return b.toString('hex'); };

// ---- CA raiz (auto-assinada) ----
const caKeys = forge.pki.rsa.generateKeyPair(2048);
const caCert = forge.pki.createCertificate();
caCert.publicKey = caKeys.publicKey;
caCert.serialNumber = serieUnica();
caCert.validity.notBefore = ontem;
caCert.validity.notAfter = anos(agora, 10);
const caSubject = [{ name: 'commonName', value: 'Regem Edge CA' }];
caCert.setSubject(caSubject);
caCert.setIssuer(caSubject);
caCert.setExtensions([
  { name: 'basicConstraints', cA: true },
  { name: 'keyUsage', keyCertSign: true, cRLSign: true },
  // O identificador da chave: o certificado do servidor aponta para ESTA CA (authorityKeyIdentifier), e o Windows acha
  // a emissora certa mesmo com outra de mesmo nome no cofre (ERR-307).
  { name: 'subjectKeyIdentifier' },
]);
caCert.sign(caKeys.privateKey, forge.md.sha256.create());

// ---- Certificado do servidor (assinado pela CA) ----
const altNames = [
  { type: 2, value: 'regem.local' }, // 2 = DNS
  { type: 2, value: 'localhost' },
  { type: 7, ip: '127.0.0.1' },      // 7 = IP
];
if (ip) altNames.push({ type: 7, ip });

const srvKeys = forge.pki.rsa.generateKeyPair(2048);
const srvCert = forge.pki.createCertificate();
srvCert.publicKey = srvKeys.publicKey;
srvCert.serialNumber = serieUnica();
srvCert.validity.notBefore = ontem;
srvCert.validity.notAfter = anos(agora, 10);
srvCert.setSubject([{ name: 'commonName', value: 'regem.local' }]);
srvCert.setIssuer(caSubject);
srvCert.setExtensions([
  { name: 'basicConstraints', cA: false },
  { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
  { name: 'extKeyUsage', serverAuth: true },
  { name: 'subjectAltName', altNames },
  { name: 'subjectKeyIdentifier' },
  { name: 'authorityKeyIdentifier', keyIdentifier: caCert.generateSubjectKeyIdentifier().getBytes() },
]);
srvCert.sign(caKeys.privateKey, forge.md.sha256.create());

// O conjunto anterior vai para certs/anterior-<data>: se a troca foi engano, o suporte o
// devolve e os aparelhos voltam a confiar sem mexer em nenhum deles.
if (havia) {
  const guarda = join(dir, `anterior-${agora.toISOString().replace(/[-:]/g, '').slice(0, 15)}`);
  mkdirSync(guarda, { recursive: true });
  for (const n of ARQUIVOS) if (existsSync(join(dir, n))) renameSync(join(dir, n), join(guarda, n));
}

writeFileSync(join(dir, 'ca.pem'), forge.pki.certificateToPem(caCert));
writeFileSync(join(dir, 'server.crt'), forge.pki.certificateToPem(srvCert));
writeFileSync(join(dir, 'server.key'), forge.pki.privateKeyToPem(srvKeys.privateKey));

console.log(`Certificado NOVO em ${dir} (motivo: ${motivo}).`);
// O marcador que o instalador procura para avisar o dono (so quando havia um conjunto: troca de verdade).
if (havia) console.log(`CERT-TROCADO: ${motivo}`);
console.log(`- SAN: regem.local, localhost, 127.0.0.1${ip ? `, ${ip}` : ''}`);
if (havia) {
  console.log('- Os aparelhos que confiavam no certificado anterior precisam confiar neste: abra /ca.pem neles');
  console.log('  (ou rode o instalador em modo cliente) e pareie de novo o totem. O anterior ficou em certs\\anterior-*.');
} else {
  console.log('- Confie o ca.pem no Windows dos clientes (certlm.msc -> Autoridades de Certificacao Raiz Confiaveis).');
}
console.log('- No edge: EDGE_TLS_CERT=server.crt  EDGE_TLS_KEY=server.key');
