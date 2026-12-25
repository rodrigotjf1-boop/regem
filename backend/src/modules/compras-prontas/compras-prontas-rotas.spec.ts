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
import { comprasProntasLigada } from '../../common/compras-prontas';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { ComprasAjustesService } from './compras-ajustes.service';
import { ComprasProntasController } from './compras-prontas.controller';
import { ConabRotina } from './conab.rotina';
import { ContaDaLojaService } from './conta-da-loja.service';
import { PedidosProntosRotina } from './pedidos-prontos.rotina';
import { PedidosProntosService } from './pedidos-prontos.service';
import { PrecosService } from './precos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ROTAS DE COMPRAS PRONTAS (mig 623): só na nuvem, com login, papel e permissão. O serviço confere de novo quem é presidente e quem vê
// valores: as specs com Postgres chamam por dentro, sem o guarda.

const proto = ComprasProntasController.prototype as any;
const daRota = (chave: string, metodo: string) => Reflect.getMetadata(chave, proto[metodo]) ?? Reflect.getMetadata(chave, ComprasProntasController);
const ROTAS = Object.getOwnPropertyNames(proto)
  .filter((n) => n !== 'constructor')
  .map((metodo) => {
    const perm = daRota(REQUIRE_PERM, metodo);
    return {
      metodo,
      rota: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, proto[metodo])]} ${Reflect.getMetadata(PATH_METADATA, proto[metodo])}`,
      quem: `${daRota(ROLES_KEY, metodo).join(', ')} · ${[perm.modulo, perm.acao].filter(Boolean).join(' ')}`,
      porMinuto: Reflect.getMetadata('THROTTLER:LIMITdefault', proto[metodo]) as number | undefined,
    };
  });

describe('as rotas de compras prontas', () => {
  it('só na nuvem: o módulo fora do servidor da loja, e a trava na classe', () => {
    expect(CLOUD_ONLY_MODULES).toContain('ComprasProntasModule');
    expect(Reflect.getMetadata(CLOUD_ONLY, ComprasProntasController)).toBe(true);
    expect(Reflect.getMetadata(GUARDS_METADATA, ComprasProntasController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
  });

  it('quem lê, quem muda e quem ajusta', () => {
    const deQuem: Record<string, string[]> = {};
    for (const r of ROTAS) (deQuem[r.quem] ??= []).push(r.rota);
    expect(deQuem).toEqual({
      'presidente, gerente, supervisao · estoque ver': ['GET disponivel', 'GET pedidos', 'POST pedidos/refazer', 'GET pedidos/:id', 'GET precos', 'GET precos/:itemId', 'GET precos/:itemId/mercado'],
      'presidente, gerente, supervisao · estoque criar': [
        'POST pedidos/:id/quantidades', 'POST pedidos/:id/voltar', 'POST pedidos/:id/abrir', 'POST precos/:itemId/mercado', 'POST precos/:itemId/de-proposito',
      ],
      'presidente · estoque ver': ['GET ajustes', 'POST ajustes'],
      'presidente, gerente, supervisao · cadastros': ['GET fornecedores/:id/entrega'],
      'presidente, gerente · cadastros': ['POST fornecedores/:id/entrega'],
    });
  });

  it('toda gravação tem limite por minuto', () => {
    expect(ROTAS.filter((r) => r.rota.startsWith('POST') && !(r.porMinuto && r.porMinuto <= 30)).map((r) => r.rota)).toEqual([]);
  });

  it('nada daqui manda pedido nem muda o contato do fornecedor', () => {
    const arquivos = readdirSync(__dirname, { recursive: true, encoding: 'utf8' }).filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts'));
    expect(arquivos.length).toBeGreaterThan(15);
    const codigo = arquivos.map((a) => [a, readFileSync(join(__dirname, a), 'utf8')] as const);
    for (const [a, texto] of codigo) {
      // Nem WhatsApp, nem e-mail, nem fila de saída, nem IA.
      expect([a, [...texto.matchAll(/from '([^']+)'/g)].map((m) => m[1]).filter((i) => /whatsapp|mailer|evolution|mensag|anthropic|ia-empresa|fetch-externo/.test(i))]).toEqual([a, []]);
      expect([a, /\b(insert into|update|delete from) (fornecedor|item_estoque|movimento_estoque)\b/i.test(texto)]).toEqual([a, false]);
    }
    // Do pedido de sempre, uma função só: a que cria a lista.
    const pedidos = codigo.find(([a]) => a === 'pedidos-prontos.service.ts')![1];
    expect([...new Set([...pedidos.matchAll(/this\.compras\s*\.\s*(\w+)/g)].map((m) => m[1]))]).toEqual(['createLista']);
    // A rede, só na leitura da Conab, e pelo caminho que confere o endereço.
    expect(codigo.filter(([, t]) => /\bfetch\(|buscarUrlPublica/.test(t)).map(([a]) => a)).toEqual(['conab.rotina.ts']);
  });
});

describe('a chave de ligar', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, COMPRAS_PRONTAS: process.env.COMPRAS_PRONTAS };
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    delete process.env.COMPRAS_PRONTAS;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  it('desligada de fábrica, e nunca no servidor da loja', () => {
    expect(comprasProntasLigada()).toBe(false);
    process.env.COMPRAS_PRONTAS = '0';
    expect(comprasProntasLigada()).toBe(false);
    process.env.COMPRAS_PRONTAS = '1';
    expect(comprasProntasLigada()).toBe(true);
    process.env.EDGE_MODE = 'true';
    expect(comprasProntasLigada()).toBe(false);
  });

  it('desligada, toda porta recusa antes de ler o corpo ou o banco, e as rotinas nem começam', async () => {
    // Sem banco nenhum por trás: quem passasse da chave quebraria com outro erro.
    const nada = null as any;
    const conta = new ContaDaLojaService(nada);
    const porta: any = new ComprasProntasController(
      new PedidosProntosService(nada, conta, nada, nada), new PrecosService(nada, nada), new ComprasAjustesService(nada, nada),
    );
    const quem = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
    for (const { metodo } of ROTAS.filter((r) => r.metodo !== 'disponivel')) {
      const recusa = await (async () => porta[metodo](quem, null, 'id', {}))().then(() => 'passou', (e) => e?.response?.code ?? String(e));
      expect([metodo, recusa]).toEqual([metodo, 'COMPRAS_DESLIGADAS']);
    }
    expect(porta.disponivel()).toEqual({ ligado: false });
    await expect(new PedidosProntosRotina(nada, conta).rodar()).resolves.toBeUndefined();
    await expect(new ConabRotina(nada).rodar()).resolves.toBeUndefined();
  });
});
