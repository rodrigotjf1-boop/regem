import { sql } from 'drizzle-orm';
import { ChaveSegredosAusente, decifrar, decifrarBytes } from '../../common/cifra-segredo';
import { foraDaEmpresa } from '../../db/pool-com-empresa';
import { CertificadoInvalido, lerCertificadoA1, problemasDoCertificado } from '../fiscal/certificado';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O e-CNPJ A1 DA DMS — quem assina e transmite o S-2190 e o S-2200 em nome da loja, pela procuração do e-CAC (frente 2 da
// contratação, mig 585). É da DISTRIBUIÇÃO: só o Console da DMS envia; a loja nunca vê nem manda certificado. Fica CIFRADO
// (o `.pfx` e a senha, `common/cifra-segredo.ts`) e só é decifrado na hora de assinar — nunca vai a log nem a resposta.

export interface CertificadoDaDmsAberto {
  cnpj: string;
  titular: string;
  validoDe: Date;
  validoAte: Date;
  chavePrivadaPem: string;
  certificadoPem: string;
}

export type AberturaDoCertificado =
  | { ok: true; cert: CertificadoDaDmsAberto }
  | { ok: false; motivo: 'sem_certificado' | 'sem_chave' | 'invalido' | 'vencido' };

/** Abre o certificado da DMS para assinar AGORA (decifra, lê o `.pfx`, confere a validade). */
export async function abrirCertificadoDaDms(conn: any, agora: Date = new Date()): Promise<AberturaDoCertificado> {
  // O certificado é da DISTRIBUIÇÃO: fora do caminho com a separação por empresa no banco (A18), que não o enxerga.
  const r: any = await foraDaEmpresa(conn, conn, (c: any) => c.execute(sql`select pfx_cifrado, senha_cifrada from esocial_certificado_dms where id = 1`));
  const x = (r?.rows ?? r ?? [])[0];
  if (!x) return { ok: false, motivo: 'sem_certificado' };
  try {
    const a1 = lerCertificadoA1(decifrarBytes(String(x.pfx_cifrado)), decifrar(String(x.senha_cifrada)));
    if (problemasDoCertificado(a1, null, agora).length) return { ok: false, motivo: 'vencido' };
    return {
      ok: true,
      cert: {
        cnpj: a1.cnpj,
        titular: a1.titular,
        validoDe: a1.validoDe,
        validoAte: a1.validoAte,
        chavePrivadaPem: a1.chavePrivadaPem,
        certificadoPem: a1.certificadoPem,
      },
    };
  } catch (e) {
    if (e instanceof ChaveSegredosAusente) return { ok: false, motivo: 'sem_chave' };
    if (e instanceof CertificadoInvalido) return { ok: false, motivo: 'invalido' };
    // Decifrar com a chave errada (outra instalação) também cai aqui: o certificado não abre.
    return { ok: false, motivo: 'invalido' };
  }
}

/** O que o Console mostra do certificado: só o PÚBLICO (nunca o `.pfx`, a senha ou a chave). */
export async function situacaoDoCertificadoDaDms(conn: any): Promise<{
  enviado: boolean;
  cnpj: string | null;
  titular: string | null;
  validoDe: string | null;
  validoAte: string | null;
  enviadoPor: string | null;
  enviadoEm: string | null;
}> {
  const r: any = await foraDaEmpresa(conn, conn, (c: any) => c.execute(sql`
    select cnpj, titular, valido_de, valido_ate, enviado_por, enviado_em from esocial_certificado_dms where id = 1`));
  const x = (r?.rows ?? r ?? [])[0];
  const iso = (v: any) => (v ? new Date(v).toISOString() : null);
  if (!x) return { enviado: false, cnpj: null, titular: null, validoDe: null, validoAte: null, enviadoPor: null, enviadoEm: null };
  return {
    enviado: true,
    cnpj: x.cnpj,
    titular: x.titular,
    validoDe: iso(x.valido_de),
    validoAte: iso(x.valido_ate),
    enviadoPor: x.enviado_por,
    enviadoEm: iso(x.enviado_em),
  };
}
