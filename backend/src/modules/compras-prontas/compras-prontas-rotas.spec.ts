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
import { ComprasPinService } from './compras-pin.service';
import { ComprasProntasController } from './compras-prontas.controller';
import { ConabRotina } from './conab.rotina';
import { ContaDaLojaService } from './conta-da-loja.service';
import { CotacoesService } from './cotacao/cotacoes.service';
import { DiferencasService } from './entregas/diferencas.service';
import { EntregasController } from './entregas/entregas.controller';
import { FornecedoresDasComprasController } from './entregas/fornecedores.controller';
import { FornecedoresDasComprasService } from './entregas/fornecedores.service';
import { EnviosRotina } from './envio/envios.rotina';
import { EnviosService } from './envio/envios.service';
import { ModeloDoPedidoService } from './envio/modelo.service';
import { PedidosProntosRotina } from './pedidos-prontos.rotina';
import { PedidosProntosService } from './pedidos-prontos.service';
import { PrecosService } from './precos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ROTAS DE COMPRAS PRONTAS (migs 623 e 635): só na nuvem, com login, papel e permissão. O serviço confere de novo quem é presidente, quem
// manda e quem vê valores: as specs com Postgres chamam por dentro, sem o guarda.

const PORTAS = [ComprasProntasController, EntregasController, FornecedoresDasComprasController];
const ROTAS = PORTAS.flatMap((Porta) => {
  const proto = Porta.prototype as any;
  const daRota = (chave: string, metodo: string) => Reflect.getMetadata(chave, proto[metodo]) ?? Reflect.getMetadata(chave, Porta);
  return Object.getOwnPropertyNames(proto)
    .filter((n) => n !== 'constructor')
    .map((metodo) => {
      const perm = daRota(REQUIRE_PERM, metodo);
      return {
        porta: Porta.name,
        metodo,
        rota: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, proto[metodo])]} ${Reflect.getMetadata(PATH_METADATA, proto[metodo])}`,
        quem: `${daRota(ROLES_KEY, metodo).join(', ')} · ${[perm.modulo, perm.acao].filter(Boolean).join(' ')}`,
        porMinuto: Reflect.getMetadata('THROTTLER:LIMITdefault', proto[metodo]) as number | undefined,
      };
    });
});

describe('as rotas de compras prontas', () => {
  it('só na nuvem: o módulo fora do servidor da loja, e a trava na classe', () => {
    expect(CLOUD_ONLY_MODULES).toContain('ComprasProntasModule');
    for (const Porta of PORTAS) {
      expect([Porta.name, Reflect.getMetadata(CLOUD_ONLY, Porta)]).toEqual([Porta.name, true]);
      expect(Reflect.getMetadata(PATH_METADATA, Porta)).toBe('compras-prontas');
      expect(Reflect.getMetadata(GUARDS_METADATA, Porta)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
    }
  });

  it('quem lê, quem muda, quem manda e quem ajusta', () => {
    const deQuem: Record<string, string[]> = {};
    for (const r of ROTAS) (deQuem[r.quem] ??= []).push(r.rota);
    expect(deQuem).toEqual({
      'presidente, gerente, supervisao · estoque ver': [
        'GET disponivel', 'GET pedidos', 'POST pedidos/refazer', 'GET pedidos/:id', 'GET precos', 'GET precos/:itemId', 'GET precos/:itemId/mercado',
        'GET cotacoes', 'GET cotacoes/preparar/:itemId', 'GET cotacoes/:id', 'GET diferencas', 'GET diferencas/:id',
      ],
      'presidente, gerente, supervisao · estoque criar': [
        'POST pedidos/:id/quantidades', 'POST pedidos/:id/voltar', 'POST pedidos/:id/abrir', 'POST envios/:id/resposta', 'POST precos/:itemId/mercado',
        'POST precos/:itemId/de-proposito', 'POST cotacoes', 'POST cotacoes/:id/propostas/:texto/ler', 'POST cotacoes/:id/propostas/:texto',
        'POST cotacoes/:id/pedir', 'POST cotacoes/:id/encerrar', 'POST diferencas/:id/conferir', 'POST diferencas/:id/foto',
      ],
      'presidente · estoque criar': [
        'POST diferencas/:id/falo', 'POST diferencas/:id/resposta', 'POST diferencas/:id/acertar', 'POST diferencas/:id/reabrir', 'POST diferencas/:id/abater',
        'POST diferencas/:id/desfazer-abate',
      ],
      'presidente, gerente · estoque criar': [
        'POST pedidos/:id/pedir-ao-presidente', 'POST envios/previa', 'POST envios', 'POST envios/:id/resolver', 'POST fornecedores/:id/recado',
      ],
      'presidente, gerente · estoque ver': ['GET pin'],
      'presidente · estoque ver': ['GET ajustes', 'POST ajustes', 'GET modelo', 'POST modelo'],
      'presidente, gerente, supervisao · cadastros': ['GET fornecedores/:id/entrega', 'GET fornecedores', 'GET fornecedores/:id'],
      'presidente, gerente · cadastros': [
        'POST fornecedores/:id/entrega', 'POST fornecedores/:id/aceite', 'POST fornecedores/:id/ficha', 'POST fornecedores/:id/licenca', 'POST fornecedores/:id/licenca/tirar',
      ],
      'presidente · cadastros': ['POST fornecedores/:id/contato'],
    });
  });

  it('toda gravação tem limite por minuto', () => {
    // A tela repete o mesmo toque enquanto não sabe no que deu: a prévia e o envio têm folga, e a repetição não manda de novo.
    const folga = ['POST envios/previa', 'POST envios'];
    const passa = (r: (typeof ROTAS)[number]) => !!r.porMinuto && r.porMinuto <= (folga.includes(r.rota) ? 60 : 30);
    expect(ROTAS.filter((r) => r.rota.startsWith('POST') && !passa(r)).map((r) => r.rota)).toEqual([]);
  });

  it('a mensagem ao fornecedor sai de um lugar só, e o cadastro dele só muda na troca de contato', () => {
    const arquivos = readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
      .map((a) => a.replace(/\\/g, '/'))
      .filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts'));
    expect(arquivos.length).toBeGreaterThan(30);
    const codigo = arquivos.map((a) => [a, readFileSync(join(__dirname, a), 'utf8')] as const);
    const quem = (r: RegExp) => codigo.filter(([, t]) => r.test(t)).map(([a]) => a).sort();
    for (const [a, texto] of codigo)
      expect([a, /\b(insert into|update|delete from) (fornecedor|item_estoque|movimento_estoque)\b/i.test(texto)]).toEqual([a, false]);
    // O contato, pelo serviço do cadastro e com o PIN; nenhuma outra porta dele se abre daqui.
    expect(quem(/\bthis\.cadastro\s*\.\s*mudarContato\(/)).toEqual(['entregas/fornecedores.service.ts']);
    expect(quem(/\bthis\.cadastro\s*\.\s*(?!mudarContato\()\w+/)).toEqual([]);
    expect(quem(/import \{[^}]*\bFornecedorService\b[^}]*\} from/)).toEqual(['entregas/fornecedores.service.ts']);
    // Quem conhece o WhatsApp e o e-mail: a entrega (que manda), os canais (que dizem se dá) e o modelo que a Meta aprova.
    expect(quem(/from '[^']*(whatsapp|mailer|evolution|fetch-externo)[^']*'/)).toEqual([
      'compras-prontas.module.ts', 'envio/canais.ts', 'envio/entrega.service.ts', 'envio/modelo.service.ts',
    ]);
    expect(quem(/\bmandarEmail\(|\.enviar(Texto|Documento|DocumentoPdf|ModeloComPdf|Modelo)?\(/)).toEqual(['envio/entrega.service.ts']);
    // E quem pede a entrega: só o toque da pessoa. A rotina completa o pedido e nunca manda.
    expect(quem(/\.entregarTodas\(/)).toEqual(['envio/envios.service.ts']);
    expect(quem(/import \{[^}]*\bEntregaService\b[^}]*\} from/)).toEqual(['compras-prontas.module.ts', 'envio/envios.service.ts']);
    // Do pedido de sempre, só o que cria a lista e o que a marca como enviada.
    expect(quem(/\bcompras\s*\.\s*(?!createLista|marcarEnviado|map|every|flatMap|length)\w+\(/)).toEqual([]);
    // A rede, só na leitura da Conab, e pelo caminho que confere o endereço.
    expect(quem(/\bfetch\(|buscarUrlPublica/)).toEqual(['conab.rotina.ts']);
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
    const pedidos = new PedidosProntosService(nada, conta, nada, nada);
    const diferencas = new DiferencasService(nada, nada, nada, nada);
    const envios = new EnviosService(nada, pedidos, nada, nada, nada, nada, diferencas);
    const portas: Record<string, any> = {
      ComprasProntasController: new ComprasProntasController(
        pedidos, new PrecosService(nada, nada), new ComprasAjustesService(nada, nada, nada), envios,
        new ComprasPinService(nada, nada), new ModeloDoPedidoService(nada, nada, nada), new CotacoesService(nada, conta, nada, nada),
      ),
      EntregasController: new EntregasController(diferencas),
      FornecedoresDasComprasController: new FornecedoresDasComprasController(new FornecedoresDasComprasService(nada, nada, nada, diferencas, envios, nada, nada)),
    };
    const quem = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
    for (const { porta, metodo } of ROTAS.filter((r) => r.metodo !== 'disponivel')) {
      const recusa = await (async () => portas[porta][metodo](quem, null, 'id', {}))().then(() => 'passou', (e) => e?.response?.code ?? String(e));
      expect([metodo, recusa]).toEqual([metodo, 'COMPRAS_DESLIGADAS']);
    }
    expect(portas.ComprasProntasController.disponivel()).toEqual({ ligado: false });
    await expect(new PedidosProntosRotina(nada, conta).rodar()).resolves.toBeUndefined();
    await expect(new EnviosRotina(nada, nada).rodar()).resolves.toBeUndefined();
    await expect(new ConabRotina(nada).rodar()).resolves.toBeUndefined();
  });
});
