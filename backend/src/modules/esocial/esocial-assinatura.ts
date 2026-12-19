import { SignedXml } from 'xml-crypto';

// A ASSINATURA DO EVENTO DO eSOCIAL (XML-DSig), com o e-CNPJ da DMS — a procuradora da loja no e-CAC.
//
// O padrão é o do MOD v1.16, item 7.9 ("Padrão de assinatura digital"), e o mesmo que a prova de 15/12/2026 fez passar na
// produção restrita com a versão do xml-crypto instalada:
//   • enveloped, a `<Signature>` como último filho da raiz `<eSocial>` do evento;
//   • referência ao documento INTEIRO pela URI vazia (`URI=""`, o `isEmptyUri`) — o eSocial não usa `#Id` na referência;
//   • transforms: enveloped-signature + C14N 1.0 inclusiva; SignatureMethod RSA-SHA256; DigestMethod SHA-256;
//   • KeyInfo com o certificado do assinante.
// Fonte: https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/996775-manualorientacaodesenvolvedoresocialv1-16.pdf

export const ALG_ESOCIAL = {
  C14N: 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
  ENVELOPED: 'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
  RSA_SHA256: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
  SHA256: 'http://www.w3.org/2001/04/xmlenc#sha256',
} as const;

export interface ChaveDoAssinante {
  chavePrivadaPem: string;
  certificadoPem: string;
}

/** Assina o evento (`<eSocial xmlns=…><evtX Id=…>…</evtX></eSocial>`, numa linha só, sem a declaração). */
export function assinarEventoEsocial(xml: string, chave: ChaveDoAssinante): string {
  if (/<Signature[\s>]/.test(xml)) throw new Error('O evento já está assinado.');
  if (!/^<eSocial xmlns="http:\/\/www\.esocial\.gov\.br\/schema\/evt\/[A-Za-z]+\/v_S_\d\d_\d\d_\d\d">/.test(xml))
    throw new Error('O XML não começa pelo <eSocial> de um evento.');
  if (/[\r\n\t]/.test(xml)) throw new Error('O XML tem quebras de linha/tabulação — não assino.');
  const sig = new SignedXml({
    privateKey: chave.chavePrivadaPem,
    publicCert: chave.certificadoPem,
    signatureAlgorithm: ALG_ESOCIAL.RSA_SHA256,
    canonicalizationAlgorithm: ALG_ESOCIAL.C14N,
  });
  sig.addReference({
    xpath: '/*',
    transforms: [ALG_ESOCIAL.ENVELOPED, ALG_ESOCIAL.C14N],
    digestAlgorithm: ALG_ESOCIAL.SHA256,
    isEmptyUri: true,
  });
  sig.computeSignature(xml, { location: { reference: '/*', action: 'append' } });
  return sig.getSignedXml();
}

/** Confere a assinatura com o certificado dado (o do assinante), sem confiar no KeyInfo do próprio XML. */
export function assinaturaDoEventoConfere(xmlAssinado: string, certificadoPem: string): boolean {
  const assinatura = /<Signature\b[\s\S]*<\/Signature>/.exec(xmlAssinado);
  if (!assinatura) return false;
  try {
    const v = new SignedXml({ publicCert: certificadoPem, getCertFromKeyInfo: () => null });
    v.loadSignature(assinatura[0]);
    return v.checkSignature(xmlAssinado);
  } catch {
    return false;
  }
}
