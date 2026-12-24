import 'reflect-metadata';
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import { CanActivate, Controller, ExecutionContext, Get, INestApplication, Injectable, Module, Query } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, NestFactory } from '@nestjs/core';
import { defer, lastValueFrom, of } from 'rxjs';
import { RlsInterceptor } from './rls.interceptor';
import { empresaNoBanco } from '../db/pool-com-empresa';
import { caminhoComEmpresaPara, caminhoLigado, empresasDoCaminhoComEmpresa } from '../db/tenant-context';
import { DistribuidorGuard } from './distribuidor.guard';

/* eslint-disable @typescript-eslint/no-explicit-any */

const A = '0b7a1c2e-3f4d-4a5b-8c6d-7e8f9a0b1c2d';
const B = '1c8b2d3f-4a5e-4b6c-9d7e-8f9a0b1c2d3e';

describe('o caminho com a separação por empresa no banco (A18, E1)', () => {
  it('desligado sem a variável; liga pela lista de empresas ou por "*"; no servidor da loja não existe', () => {
    expect(caminhoComEmpresaPara(A, {})).toBe(false);
    expect(caminhoComEmpresaPara(A, { RLS_EMPRESAS: '   ' })).toBe(false);
    expect(caminhoComEmpresaPara(A, { RLS_EMPRESAS: '*' })).toBe(true);
    expect(caminhoComEmpresaPara(A, { RLS_EMPRESAS: ` ${A.toUpperCase()} , lixo` })).toBe(true);
    expect(caminhoComEmpresaPara(B, { RLS_EMPRESAS: A })).toBe(false);
    expect(caminhoComEmpresaPara(undefined, { RLS_EMPRESAS: '*' })).toBe(false);
    expect(caminhoComEmpresaPara('nao-e-uuid', { RLS_EMPRESAS: '*' })).toBe(false);
    // o segundo db só nasce com alguma empresa de verdade na lista
    expect([{}, { RLS_EMPRESAS: ' lixo ,' }, { RLS_EMPRESAS: A }, { RLS_EMPRESAS: '*' }].map((e) => caminhoLigado(e))).toEqual([false, false, true, true]);
    // o servidor da loja tem uma empresa só e não tem o papel no banco: a variável posta ali não liga nada
    for (const loja of ['true', '1', ' TRUE ']) {
      expect(caminhoComEmpresaPara(A, { RLS_EMPRESAS: '*', EDGE_MODE: loja })).toBe(false);
      expect(caminhoLigado({ RLS_EMPRESAS: '*', EDGE_MODE: loja })).toBe(false);
    }
    expect(empresasDoCaminhoComEmpresa('lixo, ,')).toEqual(new Set());
    expect(empresasDoCaminhoComEmpresa('*')).toBe('*');
  });

  describe('o interceptador', () => {
    const antes = { ...process.env };
    beforeAll(() => {
      delete process.env.EDGE_MODE;
      process.env.RLS_EMPRESAS = A;
    });
    afterAll(() => {
      for (const k of ['EDGE_MODE', 'RLS_EMPRESAS']) {
        if (antes[k] === undefined) delete process.env[k];
        else process.env[k] = antes[k];
      }
    });

    const contexto = (user: any, tipo = 'http', resto: any = {}) =>
      ({ getType: () => tipo, switchToHttp: () => ({ getRequest: () => ({ user, ...resto }) }) }) as any;
    // o tratador lê a empresa DEPOIS de um await: o contexto acompanha o que o pedido dispara
    const tratador = { handle: () => defer(async () => (await new Promise((r) => setTimeout(r, 5)), empresaNoBanco() ?? null)) };
    const rodar = (user: any, tipo?: string) => lastValueFrom(new RlsInterceptor().intercept(contexto(user, tipo), tratador));

    it('a empresa da lista roda com ela no contexto; as outras, o pedido sem empresa e o que não é HTTP passam reto', async () => {
      expect(await rodar({ tenantId: A })).toBe(A);
      expect(await rodar({ tenantId: B })).toBeNull();
      expect(await rodar(undefined)).toBeNull();
      expect(await rodar({ tenantId: A }, 'ws')).toBeNull();
      // e nada fica no contexto depois do pedido
      expect(empresaNoBanco()).toBeUndefined();
    });

    it('a rota da distribuição age sobre outras empresas com o token da dela: a marca do guarda tira o pedido do caminho', async () => {
      const guarda = (dist: boolean) =>
        new DistribuidorGuard({ select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ dist }] }) }) }) } as any);
      const req: any = { user: { tenantId: A } };
      const ctx = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) } as any;
      const passar = () => lastValueFrom(new RlsInterceptor().intercept(ctx, tratador));
      expect(await passar()).toBe(A); // sem o guarda, a empresa da lista vai pelo caminho
      await expect(guarda(false).canActivate(ctx)).rejects.toThrow('distribuição');
      expect(await passar()).toBe(A); // o guarda que recusa não marca nada
      await expect(guarda(true).canActivate(ctx)).resolves.toBe(true);
      expect(await passar()).toBeNull();
      // e a marca é do pedido: o seguinte, sem o guarda, volta ao caminho
      expect(await lastValueFrom(new RlsInterceptor().intercept(contexto({ tenantId: A }), tratador))).toBe(A);
    });

    it('a resposta do tratador passa inteira (vários valores, na ordem)', async () => {
      const varios = { handle: () => of(1, 2, 3) };
      const vistos: number[] = [];
      await new Promise<void>((fim) =>
        new RlsInterceptor().intercept(contexto({ tenantId: A }), varios).subscribe({ next: (v) => vistos.push(v), complete: () => fim() }),
      );
      expect(vistos).toEqual([1, 2, 3]);
    });
  });
});

// Pela pilha de verdade do Nest (guarda → interceptador global → controlador), num servidor numa porta livre: é o
// `InterceptorsConsumer` do Nest que decide se o contexto chega ao controlador, e o tratador falso acima não passa por ele.
@Injectable()
class GuardaDoTeste implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const e = req.headers['x-empresa'];
    if (e) req.user = { tenantId: String(e) };
    return true;
  }
}

@Controller('t')
class ControladorDoTeste {
  @Get()
  async ver(@Query('espera') espera?: string) {
    await new Promise((r) => setTimeout(r, Number(espera) || 0));
    await Promise.resolve();
    const depois = await new Promise<string | null>((r) => setImmediate(() => r(empresaNoBanco() ?? null)));
    return { empresa: depois };
  }
}

@Module({
  controllers: [ControladorDoTeste],
  providers: [
    { provide: APP_GUARD, useClass: GuardaDoTeste },
    { provide: APP_INTERCEPTOR, useClass: RlsInterceptor },
  ],
})
class ModuloDoTeste {}

describe('o interceptador pela pilha de verdade do Nest (A18, E1)', () => {
  const C = '2d9c3e4f-5b6f-4c7d-8e9f-a0b1c2d3e4f5'; // fora da lista
  const antes = { ...process.env };
  let app: INestApplication;
  let porta = 0;

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    process.env.RLS_EMPRESAS = `${A},${B}`;
    app = await NestFactory.create(ModuloDoTeste, { logger: false });
    await app.listen(0, '127.0.0.1');
    porta = (app.getHttpServer().address() as AddressInfo).port;
  });
  afterAll(async () => {
    await app?.close();
    for (const k of ['EDGE_MODE', 'RLS_EMPRESAS']) {
      if (antes[k] === undefined) delete process.env[k];
      else process.env[k] = antes[k];
    }
  });

  const pedir = (empresa: string | undefined, espera: number) =>
    new Promise<{ empresa: string | null }>((fim, falha) => {
      const req = http.get(
        { host: '127.0.0.1', port: porta, path: `/t?espera=${espera}`, headers: empresa ? { 'x-empresa': empresa } : {} },
        (res) => {
          let corpo = '';
          res.setEncoding('utf8');
          res.on('data', (p) => (corpo += p));
          res.on('end', () => (res.statusCode === 200 ? fim(JSON.parse(corpo)) : falha(new Error(`${res.statusCode}: ${corpo}`))));
        },
      );
      req.on('error', falha);
    });

  it('cada pedido vê a própria empresa depois de await, mesmo com vários ao mesmo tempo; sem login ou fora da lista, nenhuma', async () => {
    const r = await Promise.all([
      pedir(A, 40),
      pedir(B, 5),
      pedir(undefined, 20),
      pedir(A, 1),
      pedir(C, 15),
      pedir(B, 30),
    ]);
    expect(r.map((x) => x.empresa)).toEqual([A, B, null, A, null, B]);
    expect(empresaNoBanco()).toBeUndefined();
  });
});
