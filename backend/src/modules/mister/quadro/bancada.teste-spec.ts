import 'reflect-metadata';
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplicationContext, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Client, Pool } from 'pg';
import type { AuthUser } from '../../../auth/auth-user';
import { perfilPadrao, type Permissoes } from '../../../auth/permissoes';
import { DRIZZLE } from '../../../db/drizzle.module';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do quadro das áreas, do perfil e da voz única (não roda sozinho). O aplicativo INTEIRO, como sobe na nuvem, contra um banco
// com todas as migrations: o quadro chama os serviços de umas vinte telas, e montá-los à mão provaria outra coisa. Sem `init`: nenhuma
// rotina começa sozinha e nada sai para fora.

/** Todas as peças que o quadro sabe ler. */
export const CHAVES = [
  'AGENDA_OBRIGACOES', 'AVALIACOES_COM_RESPOSTA', 'CERTIDOES_E_CAIXAS', 'COMPRAS_PRONTAS', 'CONCILIACAO', 'CONTAS_CONFERIDAS', 'FISCAL_CONFERENCIA',
  'FISCALIZACAO', 'MISTER_MARKETING', 'NOTAS_SEFAZ', 'PRAZOS_DAS_PESSOAS', 'REGRAS_DO_SALAO', 'SAUDE_E_SEGURANCA', 'SEGURANCA_DOS_ALIMENTOS',
] as const;

export interface CasaDeTeste {
  tenantId: string;
  lojas: { id: string; nome: string }[];
  presidente: AuthUser;
}

export interface Bancada {
  app: INestApplicationContext;
  q: (texto: string, valores?: any[]) => Promise<any[]>;
  /** A peça, de qualquer módulo. */
  peca: <T>(classe: Type<T>) => T;
  /** Uma linha, com o que a tabela exige e o teste não disse preenchido pelo catálogo. */
  inserir: (tabela: string, valores: Record<string, any>) => Promise<any>;
  novaCasa: (lojas?: number) => Promise<CasaDeTeste>;
  /** Com o perfil de fábrica do nível. `permissoes` muda o perfil, que é um só por nível na empresa: vale para todos dela. */
  pessoa: (casa: CasaDeTeste, nivel: 'presidente' | 'gerente', o?: { loja?: string | null; permissoes?: Permissoes; nome?: string }) => Promise<AuthUser>;
  /** As consultas que o aplicativo fez enquanto `fazer` corria. */
  contar: <T>(fazer: () => Promise<T>) => Promise<{ valor: T; consultas: number; textos: string[] }>;
  fechar: () => Promise<void>;
}

const FALTAM = `
  select a.attname as nome, format_type(a.atttypid, null) as tipo
    from pg_attribute a join pg_class c on c.oid = a.attrelid
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname = $1 and a.attnum > 0 and not a.attisdropped
     and a.attnotnull and not (a.atthasdef or a.attidentity <> '' or a.attgenerated <> '')`;

const LETRAS = 'abcdefghijlmnoprstuvxz';
export const letras = (n: number): string => Array.from({ length: n }, () => LETRAS[randomInt(LETRAS.length)]).join('');
const DA_BANCADA = 'bancada-do-quadro';

function doTipo(tipo: string): any {
  if (tipo === 'uuid') return randomUUID();
  if (/^jsonb?$/.test(tipo)) return '{}';
  if (/^(text|character|citext)/.test(tipo)) return letras(12);
  if (tipo === 'boolean') return false;
  if (tipo === 'date' || tipo.startsWith('timestamp')) return new Date();
  if (tipo.startsWith('time')) return '12:00';
  return 1;
}

/** `conexoes`: o tamanho do pool do aplicativo. Com 2, quem segura uma e pede outra trava aqui, e não na nuvem. */
export async function abrirABancada(url: string, { conexoes = 2 }: { conexoes?: number } = {}): Promise<Bancada> {
  const antes = Object.fromEntries([...CHAVES, 'DATABASE_URL', 'JWT_SECRET', 'EDGE_MODE'].map((c) => [c, process.env[c]]));
  for (const c of CHAVES) process.env[c] = '1';
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET ??= 'teste-do-quadro';
  delete process.env.EDGE_MODE;
  const { AppModule } = await import('../../../app.module');
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  const doApp = (app.get(DRIZZLE, { strict: false }) as any).$client as Pool;
  (doApp as any).options.max = conexoes;

  const pool = new Pool({ connectionString: url, max: 2, application_name: DA_BANCADA });
  const q = async (texto: string, valores: any[] = []): Promise<any[]> => (await pool.query(texto, valores)).rows;
  const colunas = new Map<string, { nome: string; tipo: string }[]>();
  const inserir: Bancada['inserir'] = async (tabela, valores) => {
    if (!colunas.has(tabela)) colunas.set(tabela, await q(FALTAM, [tabela]));
    const tudo = { ...valores };
    for (const c of colunas.get(tabela)!) if (!(c.nome in tudo)) tudo[c.nome] = doTipo(c.tipo);
    const nomes = Object.keys(tudo);
    const r = await q(
      `insert into ${tabela} (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')}) returning *`,
      nomes.map((n) => tudo[n]),
    ).catch((e) => Promise.reject(new Error(`semear ${tabela}: ${e.message}`)));
    return r[0];
  };

  const pessoa: Bancada['pessoa'] = async (casa, nivel, o = {}) => {
    const f = await inserir('funcao', { tenant_id: casa.tenantId, nome: `Função ${letras(8)}`, categoria: nivel });
    const permissoes = { ...perfilPadrao(nivel).permissoes, ...o.permissoes } as Permissoes;
    const [p] = await q(
      `insert into perfil_acesso (tenant_id, nome, nivel, permissoes) values ($1, $2, $3, $4)
       on conflict (tenant_id, nivel) do update set permissoes = excluded.permissoes returning id`,
      [casa.tenantId, `Perfil ${letras(8)}`, nivel, JSON.stringify(permissoes)],
    );
    const nome = o.nome ?? `Pessoa ${letras(8)}`;
    const c = await inserir('colaborador', { tenant_id: casa.tenantId, nome, funcao_id: f.id, perfil_acesso_id: p.id, unidade_id: o.loja ?? null, status: 'ativo' });
    return { tenantId: casa.tenantId, colaboradorId: c.id, unidadeId: o.loja ?? null, categoria: nivel, nome, permissoes };
  };
  const novaCasa: Bancada['novaCasa'] = async (quantas = 1) => {
    const e = await inserir('empresa', { nome: `Empresa ${letras(10)}` });
    const lojas: CasaDeTeste['lojas'] = [];
    for (let i = 0; i < quantas; i++) {
      const u = await inserir('unidade', { tenant_id: e.id, nome: `Loja ${'ABCDE'[i]} ${letras(6)}` });
      lojas.push({ id: u.id, nome: u.nome });
    }
    const casa = { tenantId: e.id, lojas } as CasaDeTeste;
    await inserir('modulo_ativacao', { tenant_id: e.id, modulo: 'mister', ativo: true });
    casa.presidente = await pessoa(casa, 'presidente');
    return casa;
  };

  const contar: Bancada['contar'] = async (fazer) => {
    const textos: string[] = [];
    const original = Client.prototype.query;
    (Client.prototype as any).query = function (this: any, ...a: any[]) {
      if (this.connectionParameters?.application_name !== DA_BANCADA) textos.push(String(typeof a[0] === 'string' ? a[0] : (a[0]?.text ?? '')));
      return (original as any).apply(this, a);
    };
    try {
      const valor = await fazer();
      return { valor, consultas: textos.length, textos };
    } finally {
      Client.prototype.query = original;
    }
  };

  return {
    app, q, inserir, novaCasa, pessoa, contar,
    peca: (classe) => app.get(classe, { strict: false }),
    fechar: async () => {
      await app.close().catch(() => undefined);
      await doApp.end().catch(() => undefined);
      await pool.end();
      for (const [c, v] of Object.entries(antes)) {
        if (v === undefined) delete process.env[c];
        else process.env[c] = v;
      }
    },
  };
}
