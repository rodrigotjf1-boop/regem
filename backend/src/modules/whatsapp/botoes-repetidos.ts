import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * OS BOTÕES REPETIDOS (teste do dono, 29/11/2026: "apresentou resumo para conferência, porém repetiu os botões duas
 * vezes"). O Regem manda SOZINHO o resumo para conferir com "Pode registrar / Pôr observação / Quero mudar algo"; a
 * instrução diz ao atendente para não pôr OPCOES nessa resposta, mas o modelo às vezes põe — e o cliente recebe os mesmos
 * três botões duas vezes. A resposta do atendente sai SEM os botões quando os MESMOS botões (os mesmos títulos, na mesma
 * ordem) já saíram para este cliente depois da última mensagem dele: o texto vai, os botões de cima continuam valendo.
 * Vale para qualquer par de botões repetidos na mesma vez, não só o resumo.
 *
 * Só a API oficial guarda o que saiu (`whatsapp_mensagem`, só na nuvem): na Evolution e no servidor da loja nada muda.
 */

const normal = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Os títulos do menu gravado com a mensagem de botões ("texto\n1) Pode registrar\n2) …"), normalizados, na ordem. */
export function titulosDoMenuGravado(texto: unknown): string[] {
  const linhas = String(texto ?? '').split('\n');
  const out: { n: number; titulo: string }[] = [];
  for (let i = linhas.length - 1; i >= 0; i--) {
    const m = /^(\d{1,2})\) (.+)$/.exec(linhas[i].trim());
    if (!m) break;
    out.unshift({ n: Number(m[1]), titulo: normal(m[2]) });
  }
  // Os números têm de ser 1, 2, 3… em sequência — senão não é o menu das opções (é texto que começa com "1)").
  return out.every((o, i) => o.n === i + 1) ? out.map((o) => o.titulo) : [];
}

/** Os mesmos títulos, na mesma ordem (sem acento, sem diferença de maiúsculas e espaços). */
export function mesmosBotoes(titulos: readonly string[], gravados: readonly string[]): boolean {
  if (!titulos.length || titulos.length !== gravados.length) return false;
  return titulos.every((t, i) => normal(t) === gravados[i]);
}

/**
 * Os botões da resposta já saíram para este cliente depois da última mensagem dele (até 10 min)? Leitura que falha não
 * segura nada (os botões vão, como antes) — o motivo fica no log de quem chama.
 */
export async function botoesJaEnviados(
  db: { execute: (q: any) => Promise<any> },
  tenantId: string,
  telefone: string,
  titulos: readonly string[],
): Promise<boolean> {
  if (!titulos.length || ehServidorLocal()) return false;
  const r: any = await db.execute(sql`
    select texto from whatsapp_mensagem s
     where s.tenant_id = ${tenantId}::uuid and s.telefone = ${telefone} and s.direcao = 'saida' and s.tipo = 'interactive'
       and s.criado_em > now() - interval '10 minutes'
       and s.criado_em > coalesce(
             (select max(e.criado_em) from whatsapp_mensagem e
               where e.tenant_id = ${tenantId}::uuid and e.telefone = ${telefone} and e.direcao = 'entrada'),
             '-infinity'::timestamptz)
     order by s.criado_em desc
     limit 5`);
  const linhas: any[] = r?.rows ?? r ?? [];
  return linhas.some((l) => mesmosBotoes(titulos, titulosDoMenuGravado(l?.texto)));
}
