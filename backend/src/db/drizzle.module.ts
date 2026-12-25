import { Global, Module, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import './contrato-do-banco'; // antes do db: o erro e as datas saem como o Postgres os mandou
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { rootCertificates } from 'node:tls';
import * as schema from './schema';
import { SUPABASE_CA } from './supabase-ca';
import { PAPEL_DA_BARREIRA, PoolComEmpresa, conferirBarreira, empresaNoBanco } from './pool-com-empresa';
import { caminhoLigado } from './tenant-context';

export const DRIZZLE = Symbol('DRIZZLE');
export type DrizzleDB = NodePgDatabase<typeof schema>;

/* eslint-disable @typescript-eslint/no-explicit-any */
// A separação por empresa dentro do banco (AG0, A18, E1 e E3; docs/rls-multitenant.md). Com empresa em `RLS_EMPRESAS`, o db
// injetado vira um PROXY: o pedido que está no caminho com a empresa (o `RlsInterceptor` pôs a empresa no contexto)
// usa o db do papel sem bypass (`PoolComEmpresa`, uma transação curta por consulta); todo o resto (rotinas, console,
// sync, webhooks, aparelhos, guardas) usa o db de sempre. Assim NENHUM serviço muda: `this.db.select()` vai pelo
// caminho certo sozinho.
export function comCaminhoPorEmpresa(deSempre: DrizzleDB, comEmpresa: DrizzleDB): DrizzleDB {
  return new Proxy(deSempre as any, {
    get(target, prop) {
      const ativo = empresaNoBanco() ? (comEmpresa as any) : target;
      const val = Reflect.get(ativo, prop, ativo);
      return typeof val === 'function' ? val.bind(ativo) : val;
    },
  }) as DrizzleDB;
}

type SslOpt = false | { ca?: string[]; rejectUnauthorized: boolean };

// SSL da conexão, CONDICIONAL — sem quebrar o edge (Postgres local, sem a CA da
// Supabase). Controlado por DB_SSL:
//   disable      → sem TLS (default do edge/local).
//   require      → TLS, mas NÃO verifica a cadeia (só cifra — escape hatch).
//   verify-full  → TLS + verifica a cadeia (padrão da NUVEM). Confia na CA da
//                  Supabase embutida MAIS as raízes públicas do sistema, então
//                  vale tanto para a conexão direta (self-signed da Supabase)
//                  quanto para o pooler/Supavisor (cert de CA pública).
// Sem DB_SSL, INFERE pelo host: *.supabase.co / *.pooler.supabase.com → verify-full;
// qualquer outro (localhost, IP do edge) → disable. DB_SSL_CA (PEM) troca a CA.
export function resolverSsl(connStr?: string): SslOpt {
  const modo = (process.env.DB_SSL || '').toLowerCase().trim();
  let host = '';
  try {
    host = new URL(connStr ?? '').hostname.toLowerCase();
  } catch {
    /* string sem host parseável — trata como local */
  }
  const ehSupabase = /\.supabase\.(co|com)$/.test(host) || host.includes('pooler.supabase');
  const efetivo = modo || (ehSupabase ? 'verify-full' : 'disable');
  if (efetivo === 'disable') return false;
  if (efetivo === 'require') return { rejectUnauthorized: false };
  // verify-full (default): confia na CA da Supabase + raízes públicas do sistema.
  const ca = [process.env.DB_SSL_CA?.trim() || SUPABASE_CA, ...rootCertificates];
  return { ca, rejectUnauthorized: true };
}

@Global()
@Module({
  providers: [
    {
      provide: DRIZZLE,
      inject: [ConfigService],
      useFactory: (config: ConfigService): DrizzleDB => {
        const connectionString = config.get<string>('DATABASE_URL');
        const ssl = resolverSsl(connectionString);
        new Logger('DrizzleModule').log(
          `Conexão Postgres — TLS: ${ssl ? (ssl.rejectUnauthorized ? 'verify-full' : 'require (sem verificação)') : 'off'}`,
        );
        const pool = new Pool({ connectionString, ...(ssl ? { ssl } : {}) });
        // RESILIÊNCIA (auditoria ago/2026): uma conexão OCIOSA do pool que recebe erro
        // emite 'error' NO POOL — e sem handler o Node faz throw e DERRUBA o processo
        // inteiro. Acontece toda vez que o Postgres reinicia (57P01 "terminating
        // connection due to administrator command" — no edge a cada install/update; na
        // nuvem quando a Supabase encerra conexões ociosas). O pg já descarta a conexão
        // morta e abre outra na próxima query; aqui só logamos para NÃO derrubar o app.
        pool.on('error', (err: any) => {
          new Logger('DrizzleModule').warn(
            `Pool Postgres: conexão ociosa caiu (${err?.code ?? err?.message ?? err}) — descartada; app segue no ar.`,
          );
        });
        const realDb = drizzle(pool, { schema });
        // Sem empresa em `RLS_EMPRESAS` (o padrão, e sempre no servidor da loja): o db de sempre, caminho idêntico ao de antes.
        if (!caminhoLigado()) return realDb;
        const poolRls = new PoolComEmpresa({ connectionString, ...(ssl ? { ssl } : {}) });
        poolRls.on('error', (err: any) => {
          new Logger('DrizzleModule').warn(`Pool com a empresa: conexão ociosa caiu (${err?.code ?? err?.message ?? err}) — descartada; app segue no ar.`);
        });
        // A conferência não segura o boot: o que faltar aparece no log, e a consulta sem o papel ou sem a regra é recusada pelo banco.
        void conferirBarreira(pool).then(
          (b) => {
            const log = new Logger('DrizzleModule');
            if (!b.existe || !b.pode) {
              log.error(`Separação por empresa no banco: o papel ${PAPEL_DA_BARREIRA} ${b.existe ? 'não pode ser assumido pela API' : 'não existe'} (falta a migration 615). Os pedidos das empresas de RLS_EMPRESAS vão falhar: esvazie a variável ou aplique a migration.`);
            } else if (b.semRegra.length) {
              log.warn(`Separação por empresa no banco: ${b.semRegra.length} tabela(s) sem a regra (${b.semRegra.join(', ')}). Rode select * from public.barreira_por_empresa().`);
            } else log.log('Separação por empresa no banco: caminho pronto (vale para as empresas de RLS_EMPRESAS).');
          },
          (e: any) => new Logger('DrizzleModule').warn(`Separação por empresa no banco: não consegui conferir as regras (${e?.message ?? e}).`),
        );
        return comCaminhoPorEmpresa(realDb, drizzle(poolRls, { schema }));
      },
    },
  ],
  exports: [DRIZZLE],
})
export class DrizzleModule {}
