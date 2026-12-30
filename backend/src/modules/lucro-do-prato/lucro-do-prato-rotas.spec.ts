import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { CustoQueMudouService } from './custo-que-mudou.service';
import { LucroAjustesService } from './lucro-ajustes.service';
import { LucroDoPratoController } from './lucro-do-prato.controller';
import { LucroDoPratoService } from './lucro-do-prato.service';
import { LucroPinService } from './lucro-pin.service';
import { LucroPrecoService } from './lucro-preco.service';
import { LucroReajusteService } from './lucro-reajuste.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ROTAS DO LUCRO DE CADA PRATO (mig 645): só na nuvem, com login, papel e permissão, e nenhuma responde com a chave desligada. O serviço
// confere de novo quem é presidente: as specs com Postgres chamam por dentro, sem o guarda.

const proto = LucroDoPratoController.prototype as any;
const daRota = (chave: string, metodo: string) => Reflect.getMetadata(chave, proto[metodo]) ?? Reflect.getMetadata(chave, LucroDoPratoController);
const ROTAS = Object.getOwnPropertyNames(proto)
  .filter((n) => n !== 'constructor')
  .map((metodo) => ({
    metodo,
    rota: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, proto[metodo])]} ${Reflect.getMetadata(PATH_METADATA, proto[metodo])}`,
    quem: (daRota(ROLES_KEY, metodo) as string[]).join(', '),
    perm: daRota(REQUIRE_PERM, metodo).modulo as string,
    porMinuto: Reflect.getMetadata('THROTTLER:LIMITdefault', proto[metodo]) as number | undefined,
  }));

describe('as rotas do lucro de cada prato', () => {
  it('só na nuvem: o módulo fora do servidor da loja, e a trava na classe', () => {
    expect(CLOUD_ONLY_MODULES).toContain('LucroDoPratoModule');
    expect(Reflect.getMetadata(CLOUD_ONLY, LucroDoPratoController)).toBe(true);
    expect(Reflect.getMetadata(PATH_METADATA, LucroDoPratoController)).toBe('lucro-do-prato');
    expect(Reflect.getMetadata(GUARDS_METADATA, LucroDoPratoController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
  });

  it('o gerente lê a tela e confere a nota; preço, volta, adiar e ajustes são do presidente', () => {
    const deQuem: Record<string, string[]> = {};
    for (const r of ROTAS) (deQuem[r.quem] ??= []).push(r.rota);
    expect(deQuem).toEqual({
      'presidente, gerente': ['GET disponivel', 'GET /', 'POST notas/conferir'],
      presidente: [
        'POST deixar', 'POST previa', 'POST mudancas', 'GET mudancas', 'GET mudancas/:id', 'POST mudancas/:id/volta/previa', 'POST mudancas/:id/volta', 'GET reajuste', 'GET pin',
        'GET ajustes', 'PUT ajustes',
      ],
    });
    expect([...new Set(ROTAS.map((r) => r.perm))]).toEqual(['loja']);
  });

  it('toda gravação tem limite por minuto; a prévia, que a tela pede a cada preço digitado, tem folga', () => {
    const limite = (r: (typeof ROTAS)[number]) => (/previa$/.test(r.rota) ? 90 : 30);
    expect(ROTAS.filter((r) => !r.rota.startsWith('GET') && !(r.porMinuto && r.porMinuto <= limite(r))).map((r) => r.rota)).toEqual([]);
  });

  it('o preço só muda pelo caminho que já muda o preço: nada daqui escreve no produto', () => {
    const arquivos = readdirSync(__dirname, { recursive: true, encoding: 'utf8' }).filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts'));
    expect(arquivos.length).toBeGreaterThan(12);
    const codigo = arquivos.map((a) => [a.replace(/\\/g, '/'), readFileSync(join(__dirname, a), 'utf8')] as const);
    const quem = (r: RegExp) => codigo.filter(([, t]) => r.test(t)).map(([a]) => a);
    expect(quem(/\b(insert into|update|delete from) (produto|produto_variacao|item_estoque|ficha_tecnica|orzuni_envio|food99_envio)\b/i)).toEqual([]);
    expect(quem(/\bproduto\.gravarPrecos\(/)).toEqual(['lucro-preco.service.ts']);
    expect(quem(/\bpin\.conferir\(/)).toEqual(['lucro-preco.service.ts']);
  });
});

describe('a chave de ligar', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, LUCRO_DO_PRATO: process.env.LUCRO_DO_PRATO };
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    delete process.env.LUCRO_DO_PRATO;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  it('desligada de fábrica, e nunca no servidor da loja', () => {
    const com = (valor?: string, naLoja = false) => {
      if (valor === undefined) delete process.env.LUCRO_DO_PRATO;
      else process.env.LUCRO_DO_PRATO = valor;
      if (naLoja) process.env.EDGE_MODE = 'true';
      return lucroDoPratoLigado();
    };
    expect([com(), com('0'), com('true'), com('1'), com('1', true)]).toEqual([false, false, false, true, false]);
  });

  it('desligada, toda porta recusa antes de ler o corpo ou o banco', async () => {
    // Sem banco nenhum por trás: quem passasse da chave quebraria com outro erro.
    const nada = null as any;
    const preco = new LucroPrecoService(nada, nada, nada, nada);
    const reajuste = new LucroReajusteService(nada, nada);
    const porta = new LucroDoPratoController(new LucroDoPratoService(nada, nada, preco, nada, reajuste), preco, new LucroAjustesService(nada, nada), new LucroPinService(nada, nada), reajuste, new CustoQueMudouService(nada, nada, nada)) as any;
    const quem = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
    for (const { metodo } of ROTAS.filter((r) => r.metodo !== 'disponivel')) {
      const recusa = await (async () => porta[metodo](quem, null, 'id', {}))().then(() => 'passou', (e: any) => e?.response?.code ?? String(e));
      expect([metodo, recusa]).toEqual([metodo, 'LUCRO_DESLIGADO']);
    }
    expect(porta.disponivel()).toEqual({ ligado: false });
  });
});
