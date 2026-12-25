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
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { conferenciaFiscalDisponivel } from './fiscal-conferencia.comum';
import { FiscalConferenciaController } from './fiscal-conferencia.controller';
import { FiscalConferenciaAjustesService } from './fiscal-conferencia-ajustes.service';
import { FiscalConferenciaContadorService } from './fiscal-conferencia-contador.service';
import { FiscalConferenciaCorrecaoService } from './fiscal-conferencia-correcao.service';
import { FiscalConferenciaDentroForaService } from './fiscal-conferencia-dentro-fora.service';
import { FiscalConferenciaNotaTesteService } from './fiscal-conferencia-nota-teste.service';
import { FiscalConferenciaPedidoService } from './fiscal-conferencia-pedido.service';
import { FiscalConferenciaPinService } from './fiscal-conferencia-pin.service';
import { FiscalConferenciaService } from './fiscal-conferencia.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ROTAS DA CONFERÊNCIA FISCAL (mig 614): só na nuvem, com login, a permissão "Notas fiscais" e o papel; quem age é só o presidente
// (FR-3). O serviço confere o papel de novo: a `fiscal-conferencia-pg.spec.ts` chama por dentro, sem o guarda.

const proto = FiscalConferenciaController.prototype as any;
const ROTAS = Object.getOwnPropertyNames(proto)
  .filter((n) => n !== 'constructor')
  .map((n) => ({
    metodo: n,
    rota: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, proto[n])]} ${Reflect.getMetadata(PATH_METADATA, proto[n])}`,
    papeis: (Reflect.getMetadata(ROLES_KEY, proto[n]) ?? Reflect.getMetadata(ROLES_KEY, FiscalConferenciaController)) as string[],
    porMinuto: Reflect.getMetadata('THROTTLER:LIMITdefault', proto[n]) as number | undefined,
  }));

describe('as rotas da conferência fiscal', () => {
  it('só na nuvem: o módulo fora do servidor da loja, e a trava na classe', () => {
    expect(CLOUD_ONLY_MODULES).toContain('FiscalConferenciaModule');
    expect(Reflect.getMetadata(CLOUD_ONLY, FiscalConferenciaController)).toBe(true);
  });

  it('login, papel e a permissão "Notas fiscais" em todas', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, FiscalConferenciaController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
    expect(Reflect.getMetadata(REQUIRE_PERM, FiscalConferenciaController)).toEqual({ modulo: 'fiscal' });
  });

  it('o gerente só lê e pede ao presidente, e nenhuma rota de dinheiro é dele', () => {
    const doGerente = ROTAS.filter((r) => r.papeis.includes('gerente')).map((r) => r.rota);
    expect(doGerente.sort()).toEqual(['GET /', 'GET disponivel', 'GET lojas', 'GET ncm', 'GET produtos/:id', 'GET regras', 'POST produtos/:id/pedir']);
    const doPresidente = ROTAS.filter((r) => !r.papeis.includes('gerente'));
    expect(doPresidente.map((r) => r.rota).sort()).toEqual([
      'GET ajustes', 'GET bebidas', 'GET bebidas/planilha', 'GET contador/listas/:id/planilha', 'GET dentro-ou-fora',
      'GET dentro-ou-fora/planilha', 'GET lojas/:id/nota-de-teste', 'GET pin', 'POST ajustes', 'POST contador/mandar',
      'POST contador/planilha', 'POST contador/resposta', 'POST corrigir-varios', 'POST lojas/:id/nota-de-teste',
      'POST produtos/:id/corrigir', 'POST produtos/:id/nao-se-aplica', 'POST produtos/:id/voltar',
    ]);
    expect(doPresidente.every((r) => r.papeis.join() === 'presidente')).toBe(true);
  });

  it('toda gravação tem limite por minuto; a de vários e a que chama a SEFAZ são as mais curtas', () => {
    const limites = Object.fromEntries(ROTAS.filter((r) => r.rota.startsWith('POST')).map((r) => [r.rota, r.porMinuto]));
    expect(Object.values(limites).every((n) => n !== undefined && n <= 10)).toBe(true);
    expect(limites['POST corrigir-varios']).toBe(5);
    expect(limites['POST lojas/:id/nota-de-teste']).toBe(3);
  });

  it('da emissão, só a nota de teste: nada mais daqui importa o serviço fiscal, a SEFAZ nem a IA', () => {
    const arquivos = readdirSync(__dirname, { recursive: true, encoding: 'utf8' }).filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts'));
    expect(arquivos.length).toBeGreaterThan(20);
    const SO_ELES: Record<string, string[]> = {
      'fiscal-conferencia.module.ts': ['../fiscal/fiscal.module'], 'fiscal-conferencia-nota-teste.service.ts': ['../fiscal/fiscal.service'],
    };
    for (const a of arquivos) {
      const importados = [...readFileSync(join(__dirname, a), 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1]);
      expect([a, importados.filter((i) => /fiscal\.(service|module|controller)|transmitter|certificado-|anthropic|ia-empresa/.test(i))]).toEqual([a, SO_ELES[a] ?? []]);
    }
    // Do serviço da emissão, uma função só: a que não toca a configuração, a numeração nem as notas da loja (FR-8).
    const doTeste = readFileSync(join(__dirname, 'fiscal-conferencia-nota-teste.service.ts'), 'utf8');
    expect([...doTeste.matchAll(/this\.fiscal\s*\.\s*(\w+)/g)].map((m) => m[1])).toEqual(['emitirNotaDeTeste']);
  });
});

describe('a chave de ligar', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, FISCAL_CONFERENCIA: process.env.FISCAL_CONFERENCIA };
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    delete process.env.FISCAL_CONFERENCIA;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  it('desligada de fábrica, e nunca no servidor da loja', () => {
    expect(conferenciaFiscalDisponivel()).toBe(false);
    expect(conferenciaFiscalDisponivel({ FISCAL_CONFERENCIA: '0' })).toBe(false);
    for (const v of ['1', 'true', ' SIM ']) expect(conferenciaFiscalDisponivel({ FISCAL_CONFERENCIA: v })).toBe(true);
    process.env.EDGE_MODE = 'true';
    expect(conferenciaFiscalDisponivel({ FISCAL_CONFERENCIA: '1' })).toBe(false);
  });

  it('desligada, toda porta recusa com o motivo, antes de ler o pedido, o banco ou o PIN', async () => {
    // Sem banco nenhum por trás: quem passasse da chave quebraria com outro erro.
    const nada = null as any;
    const pins = new FiscalConferenciaPinService(nada, nada);
    const pedidos = new FiscalConferenciaPedidoService(nada, nada, nada);
    const porta: any = new FiscalConferenciaController(
      new FiscalConferenciaService(nada, nada, pedidos), new FiscalConferenciaContadorService(nada, nada),
      new FiscalConferenciaCorrecaoService(nada, nada, nada, pins), pins, new FiscalConferenciaAjustesService(nada, nada),
      new FiscalConferenciaNotaTesteService(nada, nada, nada, nada), new FiscalConferenciaDentroForaService(nada, nada), pedidos,
    );
    const quem = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
    for (const { metodo } of ROTAS.filter((r) => r.metodo !== 'disponivel')) {
      const recusa = await (async () => porta[metodo](quem, null, {}, {}))().then(() => 'passou', (e) => e?.response?.code ?? String(e));
      expect([metodo, recusa]).toEqual([metodo, 'CONFERENCIA_INDISPONIVEL']);
    }
    expect(porta.disponivel()).toEqual({ disponivel: false });
  });
});
