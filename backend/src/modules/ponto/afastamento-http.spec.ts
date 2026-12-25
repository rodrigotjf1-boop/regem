import 'reflect-metadata';
import { randomUUID } from 'crypto';
import { Global, INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { perfilPadrao } from '../../auth/permissoes';
import { CloudOnlyGuard } from '../../common/cloud-only.guard';
import { hojeISO, somarDias } from '../../common/data';
import { DRIZZLE } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { AfastamentoController } from './afastamento.controller';
import { AfastamentoService } from './afastamento.service';
import { PontoController } from './ponto.controller';
import { PontoService } from './ponto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AFASTAMENTO E O AJUSTE SEM A FOTO (LD-9), PELA PORTA DE VERDADE: os guardas reais (sessão, perfil, permissão e "só na
// nuvem"), o mesmo ValidationPipe do `main.ts` e os dois controladores na ordem do módulo. O banco é de mentira e não acha
// ninguém: quem passa pelos guardas chega ao "não achei essa pessoa"; quem não passa para antes. A gravação de verdade está em
// `vencimentos/leitor/leitor-pg.spec.ts`.
const PESSOA = randomUUID();
const LOJA = randomUUID();

describe('ponto/afastamentos e ponto/ajuste — as rotas de verdade', () => {
  let app: INestApplication;
  let base = '';
  let jwt: JwtService;
  let acessoTotal = false;
  const ajustes: any[] = [];
  const auditoria: any[] = [];
  const instrucoes: any[] = [];
  const edgeDeAntes = process.env.EDGE_MODE;

  const db: any = {
    execute: async (s: any) => {
      // a leitura do "Perdi o celular" é do guarda de sessão, não do serviço
      if (!JSON.stringify(s.queryChunks).includes('sessao_corte')) instrucoes.push(s);
      return { rows: [] };
    },
    transaction: async (f: any) => f(db),
    select: (campos: any) => {
      const linhas = 'expiraEm' in campos ? [{ encerradaEm: null, expiraEm: new Date(Date.now() + 3_600_000), bloq: false, total: acessoTotal }] : [];
      const cadeia: any = { from: () => cadeia, leftJoin: () => cadeia, where: async () => linhas };
      return cadeia;
    },
  };

  const montar = async () => {
    @Global()
    @Module({
      providers: [
        { provide: DRIZZLE, useValue: db },
        { provide: AuditoriaService, useValue: { registrar: async (e: any) => void auditoria.push(e) } },
      ],
      exports: [DRIZZLE, AuditoriaService],
    })
    class InfraTeste {}
    @Module({
      imports: [InfraTeste, JwtModule.register({ secret: 'segredo-do-teste-do-afastamento' })],
      controllers: [AfastamentoController, PontoController],
      providers: [
        { provide: APP_GUARD, useClass: CloudOnlyGuard },
        AfastamentoService,
        { provide: PontoService, useValue: { criarAjuste: async (...a: any[]) => (ajustes.push(a), { id: 'gravado' }) } },
      ],
    })
    class AppTeste {}
    const a = await NestFactory.create(AppTeste, { logger: false });
    a.setGlobalPrefix('api/v1');
    a.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await a.listen(0, '127.0.0.1');
    return a;
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    app = await montar();
    base = await app.getUrl();
    jwt = app.get(JwtService);
  });
  afterAll(async () => {
    if (edgeDeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeDeAntes;
    await app?.close();
  });
  beforeEach(() => {
    ajustes.length = auditoria.length = instrucoes.length = 0;
  });

  const token = (cat: string, permissoes: any = {}) =>
    jwt.sign({ sub: randomUUID(), tenant: randomUUID(), cat, perm: { ...perfilPadrao(cat).permissoes, ...permissoes }, uni: cat === 'presidente' ? undefined : LOJA, nome: `Pessoa ${cat}` });
  const tokenDoSuporte = () => jwt.sign({ sub: `sup:${randomUUID()}`, tenant: randomUUID(), cat: 'suporte', sessao: randomUUID(), impBy: randomUUID(), nome: 'Téc. Lima' });
  const chamar = async (metodo: 'GET' | 'POST', caminho: string, quem: string | null, corpo?: unknown, onde = base, cabecalho: Record<string, string> = {}) => {
    const r = await fetch(`${onde}/api/v1/ponto/${caminho}`, {
      method: metodo,
      headers: { 'content-type': 'application/json', ...(quem ? { authorization: `Bearer ${quem}` } : {}), ...cabecalho },
      ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
    });
    return { status: r.status, corpo: (await r.json()) as any };
  };
  const pedido = (mais: any = {}) => ({ colaboradorId: PESSOA, primeiroDia: somarDias(hojeISO(), -1), dias: 3, ...mais });
  const daPrevia = (mais: any = {}) => `afastamentos/previa?${new URLSearchParams({ ...pedido(mais), dias: String(mais.dias ?? 3) })}`;

  describe('a foto do atestado saiu do ajuste do ponto', () => {
    const ajuste = { colaboradorId: PESSOA, data: '2026-12-23', tipo: 'atestado', justificativa: 'Afastamento de 1 dia' };

    it.each([['com o endereço da foto', 'https://exemplo.invalid/foto.jpg'], ['vazia', ''], ['nula', null]])('%s: 400 com a frase, e nada é gravado', async (_n, atestadoRef) => {
      const r = await chamar('POST', 'ajuste', token('presidente'), { ...ajuste, atestadoRef });
      expect(r.status).toBe(400);
      expect(r.corpo).toMatchObject({ code: 'PONTO_SEM_FOTO_DO_ATESTADO', message: 'O ponto não guarda mais a foto do atestado. Anote só o primeiro dia e quantos dias.' });
      expect(ajustes).toEqual([]);
    });

    it('sem a foto, o ajuste de sempre passa, com os mesmos campos', async () => {
      const r = await chamar('POST', 'ajuste', token('presidente'), ajuste);
      expect(r).toMatchObject({ status: 201, corpo: { id: 'gravado' } });
      expect(ajustes).toHaveLength(1);
      expect({ ...ajustes[0][3] }).toEqual(ajuste);
    });

    it('com o ajuste vão quem fez e a loja em uso: a que o presidente escolheu, nenhuma em "Todas", e a do gerente, com qualquer cabeçalho', async () => {
      const escolhida = randomUUID();
      const casos: [string, Record<string, string>, string | null][] = [
        [token('presidente'), {}, null],
        [token('presidente'), { 'x-unidade-id': 'todas' }, null],
        [token('presidente'), { 'x-unidade-id': escolhida }, escolhida],
        [token('gerente'), { 'x-unidade-id': escolhida }, LOJA],
      ];
      for (const [quem, cabecalho] of casos) expect((await chamar('POST', 'ajuste', quem, ajuste, base, cabecalho)).status).toBe(201);
      expect(ajustes.map(([empresa, autor, perfil, , loja]) => [empresa, autor, perfil, loja])).toEqual(
        casos.map(([quem, , loja]) => {
          const { tenant, sub, cat } = jwt.decode(quem) as any;
          return [tenant, sub, cat, loja];
        }),
      );
    });

    it('o técnico da DMS com o acesso total ajusta sem o id de colaborador, que ele não tem', async () => {
      acessoTotal = true;
      expect((await chamar('POST', 'ajuste', tokenDoSuporte(), ajuste)).status).toBe(201);
      expect(ajustes[0].slice(1, 3)).toEqual([null, 'suporte']);
    });
  });

  describe('quem anota e quem vê', () => {
    it('sem sessão: 401; execução e supervisão: 403, mesmo com a permissão da área', async () => {
      expect((await chamar('GET', 'afastamentos', null)).status).toBe(401);
      for (const cat of ['execucao', 'supervisao']) {
        const quem = token(cat, { ponto_gerencial: true, ponto: { ver: true, criar: true, editar: true, excluir: true } });
        for (const [metodo, caminho, corpo] of [['GET', 'afastamentos'], ['GET', 'afastamentos/pessoas'], ['GET', daPrevia()], ['POST', 'afastamentos', pedido()]] as const) {
          expect([cat, caminho, (await chamar(metodo, caminho, quem, corpo)).status]).toEqual([cat, caminho, 403]);
        }
      }
      expect(instrucoes).toEqual([]);
    });

    it('o presidente e o gerente passam: chegam à pessoa que o banco não achou', async () => {
      for (const quem of [token('presidente'), token('gerente')]) {
        expect(await chamar('GET', 'afastamentos', quem)).toMatchObject({ status: 200, corpo: { quantos: 0, itens: [] } });
        expect(await chamar('GET', 'afastamentos/pessoas', quem)).toEqual({ status: 200, corpo: { pessoas: [] } });
        for (const r of [await chamar('GET', daPrevia(), quem), await chamar('POST', 'afastamentos', quem, pedido())]) {
          expect(r).toMatchObject({ status: 404, corpo: { code: 'AFASTAMENTO_SEM_PESSOA', message: 'Não achei essa pessoa nesta loja.' } });
        }
      }
      expect(auditoria).toEqual([]);
    });

    it('o gerente sem "Gerenciamento de ponto" não vê; sem "editar" no ponto, não anota', async () => {
      const semArea = token('gerente', { ponto_gerencial: false });
      expect((await chamar('GET', 'afastamentos', semArea)).status).toBe(403);
      expect((await chamar('GET', 'afastamentos/pessoas', semArea)).status).toBe(403);
      expect((await chamar('GET', daPrevia(), semArea)).status).toBe(403);
      const soVe = token('gerente', { ponto: { ver: true, criar: false, editar: false, excluir: false } });
      expect((await chamar('GET', 'afastamentos', soVe)).status).toBe(200);
      expect((await chamar('POST', 'afastamentos', soVe, pedido())).status).toBe(403);
    });

    it('o técnico da DMS: só com o acesso total que o presidente liberou', async () => {
      acessoTotal = false;
      const minimo = tokenDoSuporte();
      for (const r of [await chamar('GET', 'afastamentos', minimo), await chamar('GET', 'afastamentos/pessoas', minimo), await chamar('GET', daPrevia(), minimo), await chamar('POST', 'afastamentos', minimo, pedido())]) {
        expect(r.status).toBe(403);
        expect(r.corpo.message).toContain('Só o presidente e a gerência da loja veem os afastamentos.');
      }
      expect(instrucoes).toEqual([]);
      acessoTotal = true;
      expect((await chamar('GET', 'afastamentos', tokenDoSuporte())).status).toBe(200);
    });
  });

  describe('o corpo e a consulta', () => {
    it.each(['motivo', 'atestadoRef', 'cid'])('"%s" no corpo: 400 com o nome (o pipe não descarta calado), antes do banco', async (campo) => {
      const r = await chamar('POST', 'afastamentos', token('presidente'), pedido({ [campo]: 'gripe' }));
      expect(r).toMatchObject({ status: 400, corpo: { code: 'AFASTAMENTO_INVALIDO' } });
      expect(r.corpo.message).toContain(`"${campo}"`);
      expect(r.corpo.message).not.toContain('gripe');
      expect(instrucoes).toEqual([]);
    });

    it('a quantidade em texto vale na consulta da prévia e não vale no corpo', async () => {
      expect((await chamar('GET', daPrevia({ dias: 3 }), token('presidente'))).status).toBe(404);
      expect(await chamar('POST', 'afastamentos', token('presidente'), pedido({ dias: '3' }))).toMatchObject({ status: 400, corpo: { message: 'Digite de 1 a 180 dias.' } });
      expect((await chamar('GET', daPrevia({ dias: 181 }), token('presidente'))).status).toBe(400);
      expect((await chamar('GET', 'afastamentos?pagina=2', token('presidente'))).status).toBe(400);
    });
  });

  it('no servidor da loja as rotas do afastamento não existem (404), e a recusa da foto continua', async () => {
    process.env.EDGE_MODE = 'true';
    const daLoja = await montar();
    try {
      const onde = await daLoja.getUrl();
      const quem = daLoja.get(JwtService).sign({ sub: randomUUID(), tenant: randomUUID(), cat: 'presidente' });
      expect((await chamar('GET', 'afastamentos', quem, undefined, onde)).status).toBe(404);
      expect((await chamar('POST', 'afastamentos', quem, pedido(), onde)).status).toBe(404);
      expect(instrucoes).toEqual([]);
      const r = await chamar('POST', 'ajuste', quem, { colaboradorId: PESSOA, data: '2026-12-23', tipo: 'atestado', justificativa: 'Afastamento', atestadoRef: 'x' }, onde);
      expect(r).toMatchObject({ status: 400, corpo: { code: 'PONTO_SEM_FOTO_DO_ATESTADO' } });
    } finally {
      delete process.env.EDGE_MODE;
      await daLoja.close();
    }
  });
});
