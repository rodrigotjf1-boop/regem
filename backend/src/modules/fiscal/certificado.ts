import * as forge from 'node-forge';
import { cnpjLimpo, FORMA_DO_CNPJ } from '../../common/cnpj';

// LEITURA DO CERTIFICADO DIGITAL A1 (.pfx / PKCS#12) DA LOJA.
//
// O .pfx vem da autoridade certificadora com a CADEIA inteira (o certificado da empresa e os
// das autoridades acima dele). O certificado que assina é o que casa com a CHAVE PRIVADA do
// arquivo — por isso a escolha é pela chave, e não pelo primeiro da lista (em alguns .pfx o
// primeiro é o da autoridade, e assinar com ele é rejeição certa).
//
// O que sai daqui para o banco é só o PÚBLICO (titular, CNPJ, série, validade); a chave e o
// certificado em PEM ficam em memória, para a assinatura (etapa B do P2).

export interface CertificadoA1 {
  titular: string; // razão social, como está no certificado
  cnpj: string; // 14 dígitos
  serial: string; // número de série (hex), para identificar este certificado entre renovações
  validoDe: Date;
  validoAte: Date;
  chavePrivadaPem: string;
  certificadoPem: string;
}

export class CertificadoInvalido extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'CertificadoInvalido';
  }
}

const soDig = (s: unknown) => String(s ?? '').replace(/\D/g, '');

// ICP-Brasil: no e-CNPJ o CN é "RAZÃO SOCIAL:CNPJ". Como segunda fonte, o CNPJ também vem no
// otherName 2.16.76.1.3.3 do subjectAltName (DOC-ICP-04).
function cnpjDoCertificado(cert: forge.pki.Certificate): string {
  const cn = String(cert.subject.getField('CN')?.value ?? '');
  const doCn = soDig(cn.split(':').pop());
  if (doCn.length === 14) return doCn;
  // O e-CNPJ de empresa com o CNPJ com letras (IN RFB 2.229/2024): as 14 posições depois do ":", em maiúscula.
  // Só no formato "RAZÃO SOCIAL:CNPJ" — um CN sem os dois-pontos não é lido como CNPJ alfanumérico.
  const alfa = cn.includes(':') ? cnpjLimpo(cn.split(':').pop()) : '';
  if (/[A-Z]/.test(alfa) && FORMA_DO_CNPJ.test(alfa)) return alfa;
  const san: any = cert.getExtension('subjectAltName');
  for (const nome of san?.altNames ?? []) {
    const doSan = cnpjDoOtherName(nome);
    if (doSan) return doSan;
  }
  return '';
}

// O otherName do CNPJ da pessoa jurídica na ICP-Brasil (DOC-ICP-04): o valor, em 14 posições, carrega o CNPJ.
const OID_CNPJ_ICP_BRASIL = '2.16.76.1.3.3';

// O node-forge entrega o otherName (tipo 0) como a LISTA ASN.1 que veio no certificado — [OID, [0] { valor }] —, nunca
// como texto (ele só traduz os tipos 1, 2, 6, 7 e 8). Por isso a leitura antiga, que esperava texto, nunca achava o
// CNPJ por aqui, e o `soDig` ainda apagava as letras do CNPJ alfanumérico. Só o OID do CNPJ conta: o 2.16.76.1.3.4
// (os dados do responsável, com a data de nascimento e o CPF) nunca é lido como CNPJ.
function cnpjDoOtherName(nome: any): string {
  if (nome?.type !== 0) return '';
  if (typeof nome.value === 'string') {
    // Forma antiga, em texto: o CNPJ com letras inteiro, ou os 14 últimos dígitos.
    const c = cnpjLimpo(nome.value);
    if (FORMA_DO_CNPJ.test(c)) return c;
    const d = soDig(nome.value);
    return d.length >= 14 ? d.slice(-14) : '';
  }
  const partes: any[] = Array.isArray(nome.value) ? nome.value : [];
  let oid = '';
  try {
    oid = partes[0]?.type === forge.asn1.Type.OID ? forge.asn1.derToOid(partes[0].value) : '';
  } catch {
    return '';
  }
  if (oid !== OID_CNPJ_ICP_BRASIL) return '';
  // [0] EXPLICIT → o valor (OCTET STRING, PrintableString ou UTF8String, conforme a autoridade).
  let valor = partes[1];
  for (let i = 0; i < 4 && valor && Array.isArray(valor.value); i++) valor = valor.value[0];
  const c = cnpjLimpo(typeof valor?.value === 'string' ? valor.value : '');
  return FORMA_DO_CNPJ.test(c) ? c : '';
}

/**
 * O CNPJ de um certificado em PEM pela MESMA leitura do A1 (o CN "RAZÃO:CNPJ", senão o otherName da ICP-Brasil). Serve para
 * conferir quem assinou um XML recebido (a nota do fornecedor). Vazio quando não acha ou o PEM não abre.
 */
export function cnpjDoCertificadoPem(pem: string): string {
  try {
    return cnpjDoCertificado(forge.pki.certificateFromPem(pem));
  } catch {
    return '';
  }
}

function titularDoCertificado(cert: forge.pki.Certificate): string {
  const cn = String(cert.subject.getField('CN')?.value ?? '');
  return cn.includes(':') ? cn.slice(0, cn.lastIndexOf(':')).trim() : cn.trim();
}

/** Abre o .pfx com a senha. Erros com mensagem clara e SEM repetir a senha. */
export function lerCertificadoA1(pfx: Buffer, senha: string): CertificadoA1 {
  if (!pfx?.length) throw new CertificadoInvalido('Arquivo do certificado vazio.');
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(pfx.toString('binary')));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, senha ?? '');
  } catch (e: any) {
    const m = String(e?.message ?? '');
    if (/password|MAC could not be verified|Invalid/i.test(m))
      throw new CertificadoInvalido('Senha do certificado incorreta.');
    if (/Unsupported|not supported|OID/i.test(m))
      throw new CertificadoInvalido(
        'O formato de proteção deste .pfx não é suportado. Exporte o certificado de novo ' +
          'marcando a criptografia "TripleDES-SHA1" e tente outra vez.',
      );
    throw new CertificadoInvalido('O arquivo enviado não é um certificado A1 (.pfx) válido.');
  }

  const chaves = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ]
    .map((b) => b.key as forge.pki.rsa.PrivateKey | undefined)
    .filter((k): k is forge.pki.rsa.PrivateKey => !!k);
  if (!chaves.length)
    throw new CertificadoInvalido('O .pfx não traz a chave privada — sem ela não há como assinar.');
  const chave = chaves[0];

  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])
    .map((b) => b.cert)
    .filter((c): c is forge.pki.Certificate => !!c);
  // O certificado da loja é o que tem a MESMA chave pública da chave privada.
  const cert = certs.find((c) => {
    const pub = c.publicKey as forge.pki.rsa.PublicKey;
    return pub?.n && pub.n.equals(chave.n) && pub.e.equals(chave.e);
  });
  if (!cert)
    throw new CertificadoInvalido('O .pfx não traz o certificado correspondente à chave privada.');

  const cnpj = cnpjDoCertificado(cert);
  if (cnpj.length !== 14)
    throw new CertificadoInvalido(
      'Não encontrei o CNPJ neste certificado — ele precisa ser um e-CNPJ (A1) da empresa.',
    );

  return {
    titular: titularDoCertificado(cert),
    cnpj,
    serial: String(cert.serialNumber ?? '').toUpperCase(),
    validoDe: cert.validity.notBefore,
    validoAte: cert.validity.notAfter,
    chavePrivadaPem: forge.pki.privateKeyToPem(chave),
    certificadoPem: forge.pki.certificateToPem(cert),
  };
}

/**
 * Serve para ESTE emitente, AGORA? Devolve os problemas (vazio = pode usar).
 *
 * A SEFAZ compara a RAIZ do CNPJ (8 primeiros dígitos) do certificado com a do emitente —
 * rejeição 213 "CNPJ-Base do Emitente difere do CNPJ-Base do Certificado Digital". Por isso a
 * filial pode usar o certificado da matriz, mas não o de outra empresa.
 */
export function problemasDoCertificado(
  c: Pick<CertificadoA1, 'cnpj' | 'validoDe' | 'validoAte'>,
  cnpjEmitente: string | null | undefined,
  agora: Date = new Date(),
): string[] {
  const p: string[] = [];
  // A raiz são as 8 primeiras posições — no CNPJ com letras também (sem a pontuação, em maiúscula).
  const emit = cnpjLimpo(cnpjEmitente);
  const doCert = cnpjLimpo(c.cnpj);
  if (FORMA_DO_CNPJ.test(emit) && doCert.slice(0, 8) !== emit.slice(0, 8))
    p.push(
      `O certificado é do CNPJ ${doCert.slice(0, 8)}…, e o emitente configurado é ${emit.slice(0, 8)}… ` +
        '(a SEFAZ rejeita: a raiz do CNPJ tem de ser a mesma).',
    );
  if (agora < c.validoDe) p.push('O certificado ainda não está na validade.');
  if (agora > c.validoAte) p.push('O certificado está vencido.');
  return p;
}

/** Dias até vencer (negativo = vencido). Para o aviso na tela. */
export function diasParaVencer(validoAte: Date, agora: Date = new Date()): number {
  return Math.floor((validoAte.getTime() - agora.getTime()) / 86_400_000);
}
