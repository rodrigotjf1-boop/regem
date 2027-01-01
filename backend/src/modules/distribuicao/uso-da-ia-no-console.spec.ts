import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { DistribuicaoController } from './distribuicao.controller';
import { DistribuicaoGuard, PerfilDistGuard } from './distribuicao.guard';
import { segredoDaDistribuicao } from './segredo-da-distribuicao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUEM LÊ O DETALHE DO USO DA IA (D-AG-79): a Diretoria e o Técnico da DMS, pelos guardas da própria rota. A conta de loja é recusada, seja qual for o
// perfil dela: o modelo, os tokens e o que as outras empresas gastam são da distribuição.
describe('GET /distribuicao/mister/uso-da-ia', () => {
  const rota = (DistribuicaoController.prototype as any).usoDaIaNasEmpresas;
  const jwt = new JwtService({});
  const antes = { lojas: process.env.JWT_SECRET, propria: process.env.DIST_JWT_SECRET };
  let perfil = 'tecnico';
  const conta = { porId: async (id: string) => ({ id, nome: 'Pessoa da DMS', perfil }) } as any;

  beforeAll(() => {
    process.env.JWT_SECRET = 'segredo-das-lojas-de-teste';
    delete process.env.DIST_JWT_SECRET;
  });
  afterAll(() => {
    for (const [k, v] of [['JWT_SECRET', antes.lojas], ['DIST_JWT_SECRET', antes.propria]] as const) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });

  /** Passa pelos guardas que a rota declara, na ordem dela. */
  async function pedir(token: string | null): Promise<'entrou' | 'sem entrada' | 'perfil recusado'> {
    const req: any = { headers: token ? { authorization: `Bearer ${token}` } : {} };
    const ctx: any = { switchToHttp: () => ({ getRequest: () => req }), getHandler: () => rota, getClass: () => DistribuicaoController };
    const guardas = Reflect.getMetadata('__guards__', rota) as unknown[];
    expect(guardas).toEqual([DistribuicaoGuard, PerfilDistGuard]);
    try {
      for (const g of [new DistribuicaoGuard(jwt, conta), new PerfilDistGuard(new Reflector())]) if (!(await g.canActivate(ctx))) return 'perfil recusado';
      return 'entrou';
    } catch (e) {
      if (e instanceof UnauthorizedException) return 'sem entrada';
      if (e instanceof ForbiddenException) return 'perfil recusado';
      throw e;
    }
  }
  const daDms = () => jwt.sign({ sub: 'dms-1', escopo: 'distribuicao' }, { secret: segredoDaDistribuicao() });

  it('a conta de loja é recusada, até a do presidente, e mesmo com o escopo escrito no token dela', async () => {
    const daLoja = (mais: object) => jwt.sign({ sub: 'pessoa-1', tenantId: 'empresa-1', categoria: 'presidente', ...mais }, { secret: process.env.JWT_SECRET });
    expect([await pedir(daLoja({})), await pedir(daLoja({ escopo: 'distribuicao' })), await pedir(null)]).toEqual(['sem entrada', 'sem entrada', 'sem entrada']);
  });

  it('entram a Diretoria e o Técnico; o Financeiro, não', async () => {
    const r: Record<string, string> = {};
    for (perfil of ['diretoria', 'tecnico', 'financeiro']) r[perfil] = await pedir(daDms());
    expect(r).toEqual({ diretoria: 'entrou', tecnico: 'entrou', financeiro: 'perfil recusado' });
  });
});
