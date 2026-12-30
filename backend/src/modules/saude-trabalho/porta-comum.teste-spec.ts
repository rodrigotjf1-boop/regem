import { Global, type INestApplication, Module, RequestMethod, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { CloudOnlyGuard } from '../../common/cloud-only.guard';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { DRIZZLE } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { correioDeMentira } from '../pacote-contador/pacote-correio.teste-spec';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { WhatsappDeMentira, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { SaudeTrabalhoModule } from './saude-trabalho.module';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS: a porta da API, com os guardas de verdade, para as provas que chegam por ela (`porta-pg`, `porta-da-loja-pg`) e para as
// respostas do roteiro de tela. O WhatsApp e o Resend são de mentira: nenhuma mensagem sai daqui.

export type Como = { vai?: string[]; consulta?: Record<string, string>; corpo?: object; loja?: string };
export type Dita = { rota: string; status: number; corpo: any };
export type Pedir = (u: AuthUser | null, rota: string, como?: Como, onde?: INestApplication) => Promise<Dita>;

/** Cada rota como o controller a declara: a rota nova entra sozinha nas provas. */
const CONTROLLERS: Array<new (...a: any[]) => object> = Reflect.getMetadata('controllers', SaudeTrabalhoModule);
export const rotasDe = (base: string): string[] =>
  CONTROLLERS.filter((C) => Reflect.getMetadata(PATH_METADATA, C) === base).flatMap((C) =>
    Object.getOwnPropertyNames(C.prototype).flatMap((nome) => {
      const metodo = nome === 'constructor' ? null : C.prototype[nome as keyof typeof C.prototype];
      const caminho = metodo && Reflect.getMetadata(PATH_METADATA, metodo);
      return typeof caminho === 'string' ? [`${RequestMethod[Reflect.getMetadata(METHOD_METADATA, metodo)]} ${`/${base}/${caminho}`.replace(/\/+$/, '').replace(/\/{2,}/g, '/')}`] : [];
    }),
  );

export const FOTO = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a lista assinada')]);
export const envio = (campos: Record<string, string>, bytes?: Buffer, nome = 'lista.png'): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, v);
  if (bytes) f.append('arquivo', new Blob([new Uint8Array(bytes)]), nome);
  return f;
};
export const toque = (versao = '0'.repeat(24)) => ({ versao, pedido: randomUUID() });
export const recusadas = (ditas: Dita[]) => ditas.filter((d) => d.status !== 200).map((d) => [d.rota, d.status, d.corpo.code ?? d.corpo.message]);
/** O que a pessoa lê numa resposta: todo texto com mais de uma palavra. */
export const frases = (v: any): string[] => (typeof v === 'string' ? (v.includes(' ') ? [v] : []) : v && typeof v === 'object' ? Object.values(v).flatMap(frases) : []);

/** O corpo como a tela o monta, sem o que muda a cada toque: o estado que a pessoa viu, a chave dele e o PIN. Do arquivo, só que ele foi. */
const corpoDaTela = (corpo: object | undefined): Record<string, unknown> => {
  const campos = corpo instanceof FormData ? [...corpo].map(([k, v]) => [k, typeof v === 'string' ? v : true]) : Object.entries(corpo ?? {});
  return Object.fromEntries(campos.filter(([k]) => !['versao', 'pedido', 'pin'].includes(k as string)));
};

/**
 * Guarda em `frontend/roteiros/<arquivo>` o que a porta respondeu, cada resposta com um nome. `chamadas` fica com o corpo de cada gravação que
 * alguém fez logado: a simulação do roteiro pode exigir que a tela mande o mesmo.
 */
export function gravadorDaPorta(arquivo: string, pedir: Pedir) {
  const guardar = respostasDoRoteiro(arquivo);
  const chamadas: Record<string, { rota: string; corpo: Record<string, unknown> }> = {};
  const chamar = async (nome: string, u: AuthUser | null, rota: string, como: Como): Promise<Dita> => {
    const ids = [...(como.vai ?? [])];
    if (u && rota.startsWith('POST')) chamadas[nome] = { rota: rota.replace(/:\w+/g, () => ids.shift()!), corpo: corpoDaTela(como.corpo) };
    return pedir(u, rota, como);
  };
  return {
    guardar, chamadas,
    /** A porta respondeu que sim. */
    certo: async (nome: string, u: AuthUser | null, rota: string, como: Como = {}): Promise<any> => {
      const { status, corpo } = await chamar(nome, u, rota, como);
      expect([nome, status, corpo?.code ?? null]).toEqual([nome, 200, null]);
      guardar(nome, corpo);
      return corpo;
    },
    /** A porta recusou: a tela decide pelo número do HTTP e pelo `code`, então os dois ficam guardados. */
    recusa: async (nome: string, code: string | undefined, u: AuthUser | null, rota: string, como: Como = {}): Promise<any> => {
      const { status, corpo } = await chamar(nome, u, rota, como);
      expect([nome, status < 400, corpo?.code]).toEqual([nome, false, code]);
      guardar(nome, { status, corpo });
      return corpo;
    },
    /** Várias leituras da mesma rota, cada uma com o nome dela. */
    varias: async (nome: string, u: AuthUser, rota: string, quais: ReadonlyArray<readonly [string, Como]>): Promise<Record<string, any>> => {
      const lidas: Record<string, any> = {};
      for (const [chave, como] of quais) {
        const { status, corpo } = await pedir(u, rota, como);
        expect([nome, chave, status]).toEqual([nome, chave, 200]);
        lidas[chave] = corpo;
      }
      guardar(nome, lidas);
      return lidas;
    },
  };
}

export function portaDeTeste(banco: BancoDaSaude) {
  const zap = new WhatsappDeMentira();
  const correio = correioDeMentira();
  // O correio de mentira toma o lugar do `fetch`; a prova chega à porta pelo de verdade.
  const { fetch } = globalThis;
  let app: INestApplication | undefined;
  let jwt: JwtService;

  /** Os controllers e os serviços do módulo de verdade, com o banco e a trilha da spec. */
  const subir = async (): Promise<INestApplication> => {
    const deFora = [
      { provide: WhatsappCloudService, useValue: zap }, { provide: WhatsappService, useValue: correio.porQr },
      { provide: VencimentosService, useValue: new VencimentosService(banco.db, banco.auditoria) },
      { provide: AlertaKdsService, useValue: new AlertaKdsService(banco.db, { emit: () => true } as any) },
    ];
    @Global()
    @Module({ providers: [{ provide: DRIZZLE, useValue: banco.db }, { provide: AuditoriaService, useValue: banco.auditoria }], exports: [DRIZZLE, AuditoriaService] })
    class InfraTeste {}
    @Module({
      imports: [InfraTeste, JwtModule.register({ global: true, secret: 'segredo-do-teste-da-saude' })],
      controllers: CONTROLLERS,
      providers: [...Reflect.getMetadata('providers', SaudeTrabalhoModule), ...deFora, { provide: APP_GUARD, useClass: CloudOnlyGuard }],
    })
    class AppTeste {}
    const nova = await NestFactory.create(AppTeste, { logger: false });
    nova.setGlobalPrefix('api/v1');
    nova.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await nova.listen(0, '127.0.0.1');
    return nova;
  };

  const chamar = async (u: AuthUser | null, rota: string, { vai = [], consulta = {}, corpo, loja }: Como = {}, onde: INestApplication = app!): Promise<Response> => {
    const [metodo, caminho] = rota.split(' ');
    const partes = [...vai];
    const sessao = u && jwt.sign({ sub: u.colaboradorId, tenant: u.tenantId, cat: u.categoria, perm: u.permissoes, uni: u.unidadeId ?? undefined, nome: u.nome });
    const arquivo = corpo instanceof FormData;
    return fetch(`${await onde.getUrl()}/api/v1${caminho.replace(/:\w+/g, () => encodeURIComponent(partes.shift() ?? 'x'))}?${new URLSearchParams(consulta)}`, {
      method: metodo,
      headers: { ...(sessao ? { authorization: `Bearer ${sessao}` } : {}), ...(loja ? { 'x-unidade-id': loja } : {}), ...(corpo && !arquivo ? { 'content-type': 'application/json' } : {}) },
      ...(corpo ? { body: arquivo ? corpo : JSON.stringify(corpo) } : {}),
    });
  };

  return {
    zap, correio, subir, chamar,
    abrir: async (): Promise<void> => {
      app = await subir();
      jwt = app.get(JwtService);
    },
    fechar: async (): Promise<void> => app?.close(),
    pedir: (async (u, rota, como = {}, onde) => {
      const r = await chamar(u, rota, como, onde);
      const texto = await r.text();
      return { rota, status: r.status, corpo: /^[[{]/.test(texto) ? JSON.parse(texto) : texto };
    }) as Pedir,
    /** A sessão de uma pessoa da equipe. */
    sessaoDe: (id: string): AuthUser => ({ tenantId: banco.T, colaboradorId: id, categoria: 'execucao', nome: 'Quem entrou', permissoes: {}, unidadeId: banco.centro.id }) as unknown as AuthUser,
    /** O código do link que foi na última mensagem. */
    codigoDaMensagem: (): string => {
      const { conteudo } = zap.saidas.at(-1)!;
      return conteudo.botoes?.urlSufixo ?? /\/t\/(\S+)$/.exec(conteudo.texto)![1];
    },
  };
}
