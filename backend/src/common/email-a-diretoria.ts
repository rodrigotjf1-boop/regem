import { sql } from 'drizzle-orm';
import { foraDaEmpresa } from '../db/pool-com-empresa';
import { enviarEmail } from './mailer';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O E-MAIL À DIRETORIA DA DMS: cada pessoa da Diretoria ativa no console da distribuição recebe o seu. É o aviso de quem precisa
// AGIR no programa (o chat que parou de enviar — ERR-1942): o Console › Avisos só mostra a quem o abre. Nunca leva dado de
// cliente. Nunca lança; quem chama grava o resultado e decide se tenta de novo.

export interface EmailPronto {
  assunto: string;
  html: string;
  texto: string;
}

/** `sem_chave`: este servidor não manda e-mail (`RESEND_API_KEY` vazia) — não é falha, e não há o que tentar de novo. */
export type ResultadoDoEmail = 'enviado' | 'parcial' | 'falhou' | 'sem_chave';

export const escaparHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** O console da distribuição (o e-mail leva só o link: o resto fica atrás do login). */
export const enderecoDoConsole = (): string => `${String(process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/+$/, '')}/distribuicao`;

export async function emailADiretoria(db: any, e: EmailPronto, enviar: typeof enviarEmail = enviarEmail): Promise<ResultadoDoEmail> {
  if (!process.env.RESEND_API_KEY?.trim()) return 'sem_chave';
  let destinos: string[];
  try {
    // Quem recebe é da distribuição, nunca de uma loja: a leitura sai da empresa do pedido, se houver uma (mig 615).
    const r: any = await foraDaEmpresa(db, db, (c: any) =>
      c.execute(sql`select email from usuario_distribuicao where ativo = true and perfil = 'diretoria' and email is not null order by email`),
    );
    destinos = ((r?.rows ?? r ?? []) as any[]).map((x) => String(x.email));
  } catch {
    return 'falhou';
  }
  let ok = 0;
  for (const para of destinos) if (await enviar(para, e.assunto, e.html, e.texto).catch(() => false)) ok++;
  if (!ok) return 'falhou';
  return ok === destinos.length ? 'enviado' : 'parcial';
}
