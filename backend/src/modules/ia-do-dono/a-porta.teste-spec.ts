import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { ValidationPipe, type Type } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { opcoesDeCors } from '../../common/cors';
import { hojeISO, somarDias } from '../../common/data';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { TelemetriaExceptionFilter } from '../../common/telemetria-exception.filter';
import { DRIZZLE } from '../../db/drizzle.module';
import { ROTAS_FORA_DO_PREFIXO } from '../integracao-api/ligacao.regras';
import { comPin, ligarAsChaves, PIN } from '../mister/autorizacoes/semente.teste-spec';
import type { Bancada, CasaDeTeste } from '../mister/quadro/bancada.teste-spec';
import { CLIENTES, emissor } from './enderecos';
import { IaDoDonoController } from './ia-do-dono.controller';
import type { Assunto, Ia } from './ligacao.contas';
import { VERSAO_NOVA } from './protocolo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS da porta da IA do dono (não roda sozinho): o aplicativo inteiro atendendo por HTTP, como o `main.ts` o sobe, e um cliente que faz o que o
// servidor do Claude e o do ChatGPT fazem. As rotas da tela vão pelo controlador, com a pessoa já entrada.

export { PIN };
export const recusou = async (fazer: () => Promise<unknown>): Promise<[number, string]> => {
  const e: any = await fazer().then(() => null, (x) => x);
  if (typeof e?.getResponse !== 'function') throw e ?? new Error('não recusou');
  return [e.getStatus(), e.getResponse()?.code ?? ''];
};

export interface Volta { status: number; corpo: any; texto: string; cabecalhos: Headers }
export interface PortaDeTeste {
  /** Um pedido HTTP. `caminho` a partir da raiz, ou o endereço público inteiro. */
  pedir: (metodo: string, caminho: string, o?: { cabecalhos?: Record<string, string>; corpo?: string }) => Promise<Volta>;
  /** A peça do aplicativo que atende por HTTP. */
  peca: <T>(classe: Type<T>) => T;
  fechar: () => Promise<void>;
}

const ip = (): string => `203.0.113.${randomInt(1, 250)}, 198.51.${randomInt(1, 250)}.${randomInt(1, 250)}`;

export async function abrirAPorta(url: string): Promise<PortaDeTeste> {
  const antes = { url: process.env.DATABASE_URL, jwt: process.env.JWT_SECRET };
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET ??= 'teste-da-porta-da-ia';
  const { AppModule } = await import('../../app.module');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false, abortOnError: false, rawBody: true });
  process.env.DATABASE_URL = antes.url;
  if (antes.jwt === undefined) delete process.env.JWT_SECRET;
  const pool = (app.get(DRIZZLE, { strict: false }) as any).$client as Pool;
  (pool as any).options.max = 4;
  app.set('trust proxy', 1);
  app.set('query parser', 'extended');
  app.useBodyParser('json', { limit: '10mb' });
  app.useBodyParser('urlencoded', { limit: '10mb', extended: true });
  app.useGlobalFilters(new TelemetriaExceptionFilter(app.get(HttpAdapterHost).httpAdapter));
  app.enableCors(opcoesDeCors('https://app.exemplo.com'));
  app.setGlobalPrefix('api/v1', { exclude: ROTAS_FORA_DO_PREFIXO });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  // Só as rotas: nenhuma rotina começa sozinha, e nada sai para fora.
  (app as any).callInitHook = async () => undefined;
  (app as any).callBootstrapHook = async () => undefined;
  await app.listen(0, '127.0.0.1');
  const base = (await app.getUrl()).replace(/\/$/, '');

  return {
    peca: (classe) => app.get(classe, { strict: false }),
    pedir: async (metodo, caminho, o = {}) => {
      const aqui = caminho.startsWith('http') ? caminho.replace(new URL(caminho).origin, base) : `${base}${caminho}`;
      const r = await fetch(aqui, { method: metodo, headers: { 'x-forwarded-for': ip(), ...o.cabecalhos }, body: o.corpo, redirect: 'manual' });
      const texto = await r.text();
      let corpo: any = null;
      try {
        corpo = JSON.parse(texto);
      } catch {
        // Não é JSON: quem confere olha o texto.
      }
      return { status: r.status, corpo, texto, cabecalhos: r.headers };
    },
    fechar: async () => {
      await app.close().catch(() => undefined);
      await pool.end().catch(() => undefined);
    },
  };
}

// ── o que a IA faz ──

export const provaNova = () => {
  const verificador = randomBytes(32).toString('base64url');
  return { verificador, desafio: createHash('sha256').update(verificador).digest('base64url') };
};
export const pedidoDe = (ia: Ia, endereco: string, desafio: string, o: Record<string, unknown> = {}): Record<string, unknown> => ({
  response_type: 'code', client_id: CLIENTES[ia].id, redirect_uri: CLIENTES[ia].volta, code_challenge: desafio, code_challenge_method: 'S256', resource: endereco, scope: 'consultar', state: 'estado-da-ia', ...o,
});

export interface Acesso { access_token: string; refresh_token: string; expires_in: number; token_type: string; scope: string }
export interface LigacaoDeTeste { id: string; ia: Ia; endereco: string; dona: AuthUser }

export function clienteDaIa(b: Bancada, porta: () => PortaDeTeste) {
  const naTela = (metodo: string, user: AuthUser, o: { body?: unknown; params?: Record<string, string>; query?: unknown } = {}) => pelaRota(b.peca(IaDoDonoController), metodo, { user, ...o });

  const ligar = async (quem: AuthUser, o: { ia?: Ia; dona?: AuthUser; assuntos?: Assunto[] } = {}): Promise<LigacaoDeTeste> => {
    const ia = o.ia ?? 'claude', dona = o.dona ?? quem;
    const r = await naTela('criar', quem, { body: { id: randomUUID(), ia, pessoaId: dona.colaboradorId, assuntos: o.assuntos ?? ['vendas', 'pedidos', 'estoque', 'contas'], entendi: true, pin: PIN } });
    return { id: r.id, ia, endereco: r.endereco, dona };
  };
  /** A página de autorizar, até o código. */
  const autorizar = async (l: LigacaoDeTeste, o: { desafio?: string; pedido?: Record<string, unknown> } = {}): Promise<{ codigo: string; verificador: string; volta: URL }> => {
    const p = provaNova();
    const { irPara } = await naTela('autorizar', l.dona, { body: { ...pedidoDe(l.ia, l.endereco, o.desafio ?? p.desafio, o.pedido), resposta: 'autorizar' } });
    const volta = new URL(irPara);
    return { codigo: volta.searchParams.get('code') as string, verificador: p.verificador, volta };
  };
  const formulario = (campos: Record<string, string>) =>
    porta().pedir('POST', `${emissor()}/token`, { cabecalhos: { 'content-type': 'application/x-www-form-urlencoded' }, corpo: new URLSearchParams(campos).toString() });
  const trocar = (l: LigacaoDeTeste, codigo: string, verificador: string, o: Record<string, string> = {}) =>
    formulario({ grant_type: 'authorization_code', client_id: CLIENTES[l.ia].id, redirect_uri: CLIENTES[l.ia].volta, code: codigo, code_verifier: verificador, resource: l.endereco, ...o });
  const renovar = (l: LigacaoDeTeste, renovacao: string, o: Record<string, string> = {}) =>
    formulario({ grant_type: 'refresh_token', client_id: CLIENTES[l.ia].id, refresh_token: renovacao, resource: l.endereco, ...o });
  /** Da ligação ao acesso, pelo caminho inteiro. */
  const entrar = async (l: LigacaoDeTeste): Promise<Acesso> => {
    const { codigo, verificador } = await autorizar(l);
    const r = await trocar(l, codigo, verificador);
    if (r.status !== 200) throw new Error(`a troca respondeu ${r.status}: ${r.texto}`);
    return r.corpo;
  };

  const mandar = (endereco: string, acesso: string | null, corpo: unknown, cabecalhos: Record<string, string> = {}) =>
    porta().pedir('POST', endereco, {
      cabecalhos: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(acesso ? { authorization: `Bearer ${acesso}` } : {}), ...cabecalhos },
      corpo: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
    });
  /** Como a versão de 2026 pede: a versão, o método e o nome no cabeçalho e no corpo. */
  const metodo = (endereco: string, acesso: string | null, method: string, params: Record<string, unknown> = {}) =>
    mandar(endereco, acesso, { jsonrpc: '2.0', id: 7, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': VERSAO_NOVA } } }, {
      'mcp-protocol-version': VERSAO_NOVA, 'mcp-method': method, ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}),
    });
  /** Uma consulta. `dados` só quando respondeu; `texto` é o que a IA lê. */
  const consultar = async (l: { endereco: string }, acesso: string, name: string, args: Record<string, unknown> = {}): Promise<{ status: number; ok: boolean; dados: any; texto: string; erro: number | null }> => {
    const r = await metodo(l.endereco, acesso, 'tools/call', { name, arguments: args });
    const resultado = r.corpo?.result;
    return { status: r.status, ok: resultado?.isError === false, dados: resultado?.structuredContent ?? null, texto: resultado?.content?.[0]?.text ?? r.corpo?.error?.message ?? r.texto, erro: r.corpo?.error?.code ?? null };
  };
  const lidas = (ligacaoId: string): Promise<any[]> => b.q('select assunto, titulo, desfecho, motivo, saiu, linhas, fora, quantas, limite from ia_dono_consulta where ligacao_id = $1 order by em, ordem', [ligacaoId]);
  const linha = async (id: string): Promise<any> => (await b.q('select * from ia_dono_ligacao where id = $1', [id]))[0];
  /** Muda o começo e o fim da ligação, em dias a partir de hoje: o tempo que passou. A guarda da tabela não deixa ninguém fazer isto na loja. */
  const noPrazo = async (id: string, desde: number, ate: number): Promise<void> => {
    const hoje = hojeISO();
    await b.q(`begin; set local session_replication_role = replica; update ia_dono_ligacao set desde = '${somarDias(hoje, desde)}', ate = '${somarDias(hoje, ate)}' where id = '${id}'; commit`);
  };
  const trilha = (tenantId: string): Promise<any[]> => b.q(`select acao, detalhe, entidade_id, actor_id, unidade_id from audit_log where tenant_id = $1 and acao like '%ia_do_dono%' order by seq`, [tenantId]);
  return { naTela, ligar, autorizar, trocar, renovar, entrar, mandar, metodo, consultar, formulario, lidas, linha, noPrazo, trilha };
}
export type ClienteDaIa = ReturnType<typeof clienteDaIa>;

/** A empresa com o PIN de aprovação do presidente. */
export async function casaComPin(b: Bancada, lojas = 2): Promise<CasaDeTeste> {
  const casa = await b.novaCasa(lojas);
  await comPin(b, casa.presidente);
  return casa;
}

/** A chave da porta e a cifra das frases, só enquanto a prova roda. */
export function abrirAChave(): () => void {
  const volta = ligarAsChaves(), antes = process.env.IA_DO_DONO;
  process.env.IA_DO_DONO = '1';
  return () => {
    volta();
    if (antes === undefined) delete process.env.IA_DO_DONO;
    else process.env.IA_DO_DONO = antes;
  };
}
