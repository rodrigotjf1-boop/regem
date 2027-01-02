import { randomUUID } from 'crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDB } from '../db/drizzle.module';
import type { AuthUser } from './auth-user';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A SESSÃO DO APLICATIVO DO MISTER (App F1, mig 674; `docs/plano-app-mister.md`).
//
// Quem entra no aplicativo prova que tem o telefone (o código no WhatsApp) e, daí em diante, que tem a chave guardada naquele
// celular. Nada disso é a senha do Regem. Por isso a sessão é marcada (`so: 'app_mister'`, com o celular em `app`) e curta:
//  • o `JwtAuthGuard` só a aceita nas rotas do próprio aplicativo (`/mister/app/…`): ela nunca abre o resto da API;
//  • o tempo real não a aceita (`tokenAbreOTempoReal` recusa todo token com `so`);
//  • a cada chamada o celular é conferido: desligado, ou com o WhatsApp da pessoa desligado do Mister, cai na hora.

/** A marca no token da sessão que só serve ao aplicativo do Mister. */
export const SESSAO_DO_APP_DO_MISTER = 'app_mister';
/** Meia hora: o aplicativo renova sozinho, assinando outro desafio com a chave do celular. */
export const SESSAO_DO_APP_VALE_S = 30 * 60;

const ROTAS_DO_APP = /^\/api\/v1\/mister\/app(?:\/|$)/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O pedido é uma das rotas do aplicativo? (o caminho sem a consulta) */
export function rotaDoAppDoMister(req: { originalUrl?: string; url?: string }): boolean {
  const caminho = String(req?.originalUrl ?? req?.url ?? '').split('?')[0];
  return ROTAS_DO_APP.test(caminho) && !/(?:^|\/)\.\.?(?:\/|$)|%2e|%2f|\\/i.test(caminho);
}

/**
 * O celular `a` vale? Não foi desligado, e o WhatsApp da pessoa (`v`) está ligado ao Mister com o MESMO número e desde a mesma
 * ligação: quem desligou e ligou de novo entra de novo no aplicativo. É a única régua: a guarda, a renovação e as listas usam esta.
 */
export const aparelhoVale = (a: SQL = sql`a`, v: SQL = sql`v`): SQL =>
  sql`(${a}.desligado_em is null and ${v}.tenant_id = ${a}.tenant_id and ${v}.colaborador_id = ${a}.colaborador_id
       and ${v}.telefone = ${a}.telefone and ${v}.ligado_em is not null and ${a}.criado_em >= ${v}.ligado_em)`;

/** Por quanto tempo a resposta do banco vale na guarda. O desligado NESTE processo vale na hora (`esquecerAparelhos`). */
const CONFERIDO_MS = 10_000;
const LIMPAR_ACIMA_DE = 5_000;
const conferidos = new Map<string, { vale: boolean; ate: number }>();

/** Desligou um celular: a próxima chamada de qualquer um confere no banco. */
export function esquecerAparelhos(): void {
  conferidos.clear();
}

/**
 * O celular deste token ainda vale? Fecha na dúvida: token sem o celular, sem a tabela (o servidor da loja) ou com o banco fora
 * do ar não passa. O aplicativo tenta de novo; quem está com um celular perdido, não.
 */
export async function aparelhoDoTokenVale(db: DrizzleDB, payload: any): Promise<boolean> {
  const app = payload?.app;
  if (typeof app !== 'string' || !UUID_RE.test(app) || !UUID_RE.test(String(payload?.sub ?? '')) || !UUID_RE.test(String(payload?.tenant ?? ''))) return false;
  const k = `${app}|${payload.sub}|${payload.tenant}`.toLowerCase();
  const agora = Date.now();
  const lido = conferidos.get(k);
  if (lido && lido.ate > agora) return lido.vale;
  try {
    const r: any = await db.execute(sql`
      select 1 from app_mister_aparelho a join mister_vinculo v on ${aparelhoVale()}
       where a.id = ${app}::uuid and a.tenant_id = ${payload.tenant}::uuid and a.colaborador_id = ${payload.sub}::uuid`);
    const vale = ((r.rows ?? r) as any[]).length > 0;
    if (conferidos.size > LIMPAR_ACIMA_DE) for (const [c, x] of conferidos) if (x.ate <= agora) conferidos.delete(c);
    conferidos.set(k, { vale, ate: agora + CONFERIDO_MS });
    return vale;
  } catch {
    return false;
  }
}

/** O token da sessão do aplicativo. O `jti` é o que "Sair" encerra no servidor (V97). */
export function assinarSessaoDoApp(jwt: { sign(payload: any, o?: any): string }, user: AuthUser, aparelhoId: string): string {
  return jwt.sign(
    {
      so: SESSAO_DO_APP_DO_MISTER,
      app: aparelhoId,
      jti: randomUUID(),
      sub: user.colaboradorId,
      tenant: user.tenantId,
      cat: user.categoria,
      setor: user.setorId ?? null,
      uni: user.unidadeId ?? null,
      perm: user.permissoes ?? null,
      nome: user.nome ?? null,
      func: user.funcaoNome ?? null,
    },
    { expiresIn: SESSAO_DO_APP_VALE_S },
  );
}
