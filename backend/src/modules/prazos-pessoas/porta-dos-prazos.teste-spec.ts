import { Global, type INestApplication, Module, RequestMethod, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import type { AuthUser } from '../../auth/auth-user';
import { CloudOnlyGuard } from '../../common/cloud-only.guard';
import { DRIZZLE } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PontoService } from '../ponto/ponto.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { PrazosPessoasModule } from './prazos-pessoas.module';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS — os prazos das pessoas e a gorjeta pela porta da API, com os guardas de verdade: os controladores e os serviços do módulo, o
// banco e a trilha da spec e, no lugar dos outros módulos, só o que esta frente usa deles (o ponto e o WhatsApp). O módulo inteiro, com os que
// ele importa, sobe no `app-sobe.spec.ts` (V81).

export type Como = { vai?: string; consulta?: Record<string, string>; corpo?: object; loja?: string };
export type Dita = { rota: string; status: number; corpo: any };
export type Pedir = (u: AuthUser, rota: string, como?: Como) => Promise<{ status: number; corpo: any }>;

/** O que a porta respondeu, guardado com um nome para o roteiro de tela (`doRoteiro`: `common/respostas-do-roteiro.teste-spec.ts`). */
export function guardarPeloNome(doRoteiro: (nome: string, resposta: unknown) => void, pedir: Pedir) {
  /** A porta respondeu que sim. */
  const certo = async (nome: string, u: AuthUser, rota: string, como: Como = {}): Promise<any> => {
    const { status, corpo } = await pedir(u, rota, como);
    expect([nome, status, corpo?.code ?? null]).toEqual([nome, 200, null]);
    doRoteiro(nome, corpo);
    return corpo;
  };
  /** A porta recusou: a tela decide pelo código do HTTP e pelo `code`, então os dois ficam guardados. */
  const recusa = async (nome: string, code: string, u: AuthUser, rota: string, como: Como = {}): Promise<any> => {
    const { status, corpo } = await pedir(u, rota, como);
    expect([nome, corpo?.code]).toEqual([nome, code]);
    doRoteiro(nome, { status, corpo });
    return corpo;
  };
  return { certo, recusa };
}

/** Cada rota como o controlador a declara, sem o começo dele: a rota nova entra sozinha nas provas. */
export const rotasDe = (C: new (...a: any[]) => object): string[] =>
  Object.getOwnPropertyNames(C.prototype).flatMap((nome) => {
    const metodo = nome === 'constructor' ? null : (C.prototype as any)[nome];
    const caminho = metodo && Reflect.getMetadata(PATH_METADATA, metodo);
    return typeof caminho === 'string' ? [`${RequestMethod[Reflect.getMetadata(METHOD_METADATA, metodo)]} /${caminho.replace(/^\//, '')}`] : [];
  });

export async function subirOsPrazos(o: { db: any; auditoria: AuditoriaService; ponto?: object; whatsapp?: object }): Promise<INestApplication> {
  @Global()
  @Module({ providers: [{ provide: DRIZZLE, useValue: o.db }, { provide: AuditoriaService, useValue: o.auditoria }], exports: [DRIZZLE, AuditoriaService] })
  class InfraTeste {}
  @Module({
    imports: [InfraTeste, JwtModule.register({ global: true, secret: 'segredo-do-teste-dos-prazos' })],
    controllers: Reflect.getMetadata('controllers', PrazosPessoasModule),
    providers: [
      ...Reflect.getMetadata('providers', PrazosPessoasModule), { provide: PontoService, useValue: o.ponto ?? {} }, { provide: WhatsappService, useValue: o.whatsapp ?? {} },
      { provide: APP_GUARD, useClass: CloudOnlyGuard },
    ],
  })
  class AppTeste {}
  const nova = await NestFactory.create(AppTeste, { logger: false });
  nova.setGlobalPrefix('api/v1');
  nova.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await nova.listen(0, '127.0.0.1');
  return nova;
}

/** Quem chama as rotas de um controlador: a sessão é a da pessoa, e `loja` é a escolhida no topo do app. */
export function chamadorDe(app: () => INestApplication, base: string) {
  const chamar = async (u: AuthUser | null, rota: string, { vai = '', consulta = {}, corpo, loja }: Como = {}, onde = app()): Promise<Response> => {
    const [metodo, caminho] = rota.split(' ');
    const sessao =
      u && onde.get(JwtService).sign({ sub: u.colaboradorId, tenant: u.tenantId, cat: u.categoria, perm: u.permissoes, uni: u.unidadeId ?? undefined, nome: u.nome });
    const arquivo = corpo instanceof FormData;
    return fetch(`${await onde.getUrl()}/api/v1/${base}${caminho.replace(/:\w+/, vai)}?${new URLSearchParams(consulta)}`, {
      method: metodo,
      headers: {
        ...(sessao ? { authorization: `Bearer ${sessao}` } : {}), ...(loja ? { 'x-unidade-id': loja } : {}), ...(corpo && !arquivo ? { 'content-type': 'application/json' } : {}),
      },
      ...(corpo ? { body: arquivo ? corpo : JSON.stringify(corpo) } : {}),
    });
  };
  const pedir = async (u: AuthUser | null, rota: string, como: Como = {}, onde = app()): Promise<Dita> => {
    const r = await chamar(u, rota, como, onde);
    const texto = await r.text();
    return { rota, status: r.status, corpo: /^[[{]/.test(texto) ? JSON.parse(texto) : texto };
  };
  return { chamar, pedir };
}
