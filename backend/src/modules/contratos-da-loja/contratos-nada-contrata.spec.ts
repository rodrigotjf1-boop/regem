import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type CanActivate, Controller, type ExecutionContext, type INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { NestFactory } from '@nestjs/core';
import { getMetadataStorage } from 'class-validator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { contratosDaLojaLigado } from '../../common/contratos-da-loja';
import { alcanca, arquivosDe, curto, FALA_COM_A_REDE, ler, QUEM_MOVE_DINHEIRO, rotasDe, SRC } from '../../common/o-que-carrega.teste-spec';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { MAPA_DO_REGEM } from '../mister/mapa/mapa-do-regem';
import { TAREFAS_ABERTAS } from '../mister/mapa/tarefas-abertas';
import { ContratosAjustesService } from './contratos-ajustes.service';
import { ContratosDaLojaController } from './contratos-da-loja.controller';
import { ContratosGravacaoService } from './contratos-gravacao.service';
import { ContratosPastaService } from './contratos-pasta.service';
import { ContratosPinService } from './contratos-pin.service';
import { ContratosRecadosService } from './contratos-recados.service';
import { ContratosDaLojaService } from './contratos.service';
import * as Portas from './dto/contratos-da-loja.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "O REGEM NÃO ASSINA, NÃO RENOVA E NÃO CANCELA CONTRATO" (CX-10 a CX-14, protótipo `mockups/regem-caixa-e-contratos.html`), e nada aqui paga. O que sai
// daqui é um pedido escrito, à empresa do cadastro, ou a pasta, ao advogado do cadastro, e só depois de a pessoa escrever "enviar" e o número. Este
// teste guarda isso sem subir o app: as rotas (lista fechada, cada uma com o que faz), os corpos, os arquivos, o mapa do Mister e a chave. Rota nova
// reprova aqui até alguém escrever o que ela faz.

/** O que a rota faz. Não existem as opções "assina", "renova", "contrata", "cancela", "transfere" e "paga": se um dia precisar, a decisão é do dono. */
type Efeito = 'lê' | 'ajusta' | 'anota o que a pessoa disse' | 'desfaz uma anotação' | 'guarda um papel' | 'prepara o texto, e nada sai' | 'manda, com "enviar" e o número' | 'manda, com "enviar", o número e o PIN' | 'fecha o que foi mandado';
const SO_O_PRESIDENTE = ['presidente'];
const OS_DOIS = ['presidente', 'gerente'];
const R = '/contratos-da-loja';
const ROTAS: [rota: string, efeito: Efeito, quem: string[]][] = [
  [`GET ${R}`, 'lê', OS_DOIS],
  [`GET ${R}/encerrados`, 'lê', OS_DOIS],
  [`GET ${R}/pin`, 'lê', OS_DOIS],
  [`GET ${R}/:id`, 'lê', OS_DOIS],
  [`GET ${R}/opcoes`, 'lê', SO_O_PRESIDENTE],
  [`GET ${R}/ajustes`, 'lê', SO_O_PRESIDENTE],
  [`GET ${R}/:id/vendas-por-aplicativo`, 'lê', SO_O_PRESIDENTE],
  [`GET ${R}/:id/pasta`, 'lê', SO_O_PRESIDENTE],
  [`POST ${R}/:id/pasta/arquivo`, 'lê', SO_O_PRESIDENTE],
  [`PUT ${R}/ajustes`, 'ajusta', SO_O_PRESIDENTE],
  [`POST ${R}`, 'anota o que a pessoa disse', SO_O_PRESIDENTE],
  [`PUT ${R}/:id`, 'anota o que a pessoa disse', SO_O_PRESIDENTE],
  [`POST ${R}/:id/papel`, 'guarda um papel', SO_O_PRESIDENTE],
  [`POST ${R}/:id/conferir`, 'anota o que a pessoa disse', SO_O_PRESIDENTE],
  [`POST ${R}/:id/data`, 'anota o que a pessoa disse', SO_O_PRESIDENTE],
  [`POST ${R}/:id/lembrete`, 'anota o que a pessoa disse', SO_O_PRESIDENTE],
  [`POST ${R}/:id/certificado`, 'anota o que a pessoa disse', SO_O_PRESIDENTE],
  [`POST ${R}/:id/reajuste`, 'anota o que a pessoa disse', SO_O_PRESIDENTE],
  [`POST ${R}/:id/reajuste/:reajusteId/desfazer`, 'desfaz uma anotação', SO_O_PRESIDENTE],
  [`POST ${R}/:id/exclusividade`, 'anota o que a pessoa disse', SO_O_PRESIDENTE],
  // Anotar que acabou não avisa a empresa, e a tela diz isso.
  [`POST ${R}/:id/encerrar`, 'anota o que a pessoa disse', SO_O_PRESIDENTE],
  [`POST ${R}/:id/voltar`, 'desfaz uma anotação', SO_O_PRESIDENTE],
  [`POST ${R}/:id/quedas`, 'anota o que a pessoa disse', OS_DOIS],
  [`POST ${R}/:id/quedas/:quedaId/tirar`, 'desfaz uma anotação', OS_DOIS],
  // Quem responde ao aplicativo é a pessoa, no Portal dele: daqui sai só o texto.
  [`GET ${R}/:id/resposta`, 'prepara o texto, e nada sai', SO_O_PRESIDENTE],
  [`POST ${R}/recados/compra`, 'prepara o texto, e nada sai', SO_O_PRESIDENTE],
  [`POST ${R}/:id/recado/:qual`, 'prepara o texto, e nada sai', OS_DOIS],
  // Um pedido por escrito, também o de cancelar: quem cancela é a empresa, e esse pede o PIN sempre (`recados-pg.teste-spec.ts`).
  [`POST ${R}/recados/mandar`, 'manda, com "enviar" e o número', OS_DOIS],
  [`POST ${R}/recados/:envioId/resolver`, 'anota o que a pessoa disse', OS_DOIS],
  [`POST ${R}/recados/:envioId/resposta`, 'anota o que a pessoa disse', OS_DOIS],
  [`POST ${R}/:id/pasta/mandar`, 'manda, com "enviar", o número e o PIN', SO_O_PRESIDENTE],
  // O lembrete vai a quem já recebeu a pasta, com o mesmo link, uma vez por dia.
  [`POST ${R}/:id/pasta/:pastaId/lembrar`, 'manda, com "enviar", o número e o PIN', SO_O_PRESIDENTE],
  [`POST ${R}/:id/pasta/:pastaId/parar`, 'fecha o que foi mandado', SO_O_PRESIDENTE],
];
const PROMETE_DEMAIS = /paga(r|mento)?(\/|$)|transfer|pix|remessa|antecip|contratar|assina|renova|cancela|rescind|aceitar|fechar/i;

const NOSSOS = arquivosDe(__dirname);
const daqui = (arquivo: string) => `modules/contratos-da-loja/${arquivo}`;
const campos = (Classe: new () => object) => [...new Set(getMetadataStorage().getTargetValidationMetadatas(Classe, '', true, false).map((m) => m.propertyName))].sort();
const metodos = Object.getOwnPropertyNames(ContratosDaLojaController.prototype).filter((n) => n !== 'constructor');
const doMetodo = (chave: string, nome: string) => Reflect.getMetadata(chave, (ContratosDaLojaController.prototype as any)[nome]);

describe('nada aqui assina, renova, contrata, cancela ou paga', () => {
  const antes = { CONTRATOS_DA_LOJA: process.env.CONTRATOS_DA_LOJA, EDGE_MODE: process.env.EDGE_MODE };
  beforeEach(() => {
    delete process.env.CONTRATOS_DA_LOJA;
    delete process.env.EDGE_MODE;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  describe('as rotas', () => {
    it('são estas, cada uma com o que faz e com quem pode', () => {
      const deVerdade = [...rotasDe([ContratosDaLojaController])].map(([rota, papeis]) => [rota, papeis]);
      const ordem = (a: any[], b: any[]) => (a[0] < b[0] ? -1 : 1);
      expect(deVerdade.sort(ordem)).toEqual(ROTAS.map(([rota, , quem]) => [rota, quem]).sort(ordem));
    });
    it('nenhum endereço fala em assinar, renovar, contratar, cancelar ou pagar', () => {
      expect(ROTAS.filter(([rota]) => PROMETE_DEMAIS.test(rota))).toEqual([]);
      for (const r of ['/x/assinar', '/x/renovar', '/x/contratar', '/x/cancelar', '/x/pagar', '/x/pix']) expect([r, PROMETE_DEMAIS.test(r)]).toEqual([r, true]);
    });
    it('só na nuvem, com a sessão e o papel conferidos em todas', () => {
      expect(CLOUD_ONLY_MODULES).toContain('ContratosDaLojaModule');
      expect(Reflect.getMetadata(CLOUD_ONLY, ContratosDaLojaController)).toBe(true);
      expect(Reflect.getMetadata(GUARDS_METADATA, ContratosDaLojaController)).toEqual([JwtAuthGuard, RolesGuard]);
      for (const nome of metodos) expect([nome, doMetodo(GUARDS_METADATA, nome)]).toEqual([nome, undefined]);
    });
    it('as que mandam ou levam arquivo param em vinte por minuto', () => {
      expect(metodos.filter((nome) => doMetodo('THROTTLER:LIMITdefault', nome) !== undefined).map((nome) => [nome, doMetodo('THROTTLER:LIMITdefault', nome), doMetodo('THROTTLER:TTLdefault', nome)]).sort()).toEqual(
        ['baixarPasta', 'mandarPasta', 'mandarRecado', 'papel'].map((nome) => [nome, 20, 60000]),
      );
    });
    it('nenhum corpo diz a quem mandar: o contato é o do cadastro, e a tela só devolve a marca dele', () => {
      const DESTINO = /mail|fone|whats|contato|destin|chavePix|banco|conta$/i;
      const Classes = Object.entries(Portas).filter(([nome]) => nome.endsWith('Dto')) as [string, new () => object][];
      expect(Classes.length).toBeGreaterThan(12);
      expect(Classes.flatMap(([nome, C]) => campos(C).filter((c) => DESTINO.test(c)).map((c) => `${nome}.${c}`))).toEqual([]);
      expect(campos(Portas.MandarPastaDto)).toEqual(['chave', 'escrito', 'itens', 'para', 'pin', 'visto']);
      expect(campos(Portas.AjustesDto)).toEqual(['conferirReajuste', 'primeiroAviso', 'versao']);
    });
  });

  describe('os arquivos', () => {
    it('nada que a pasta carrega move dinheiro', () => {
      expect(QUEM_MOVE_DINHEIRO.filter((a) => !existsSync(join(SRC, a)))).toEqual([]);
      const alcancados = alcanca(join(__dirname, 'contratos-da-loja.module.ts'));
      expect(alcancados.size).toBeGreaterThan(100); // a varredura andou de verdade
      expect(NOSSOS.filter((a) => !alcancados.has(a)).map(curto)).toEqual([]); // e passou por todos os daqui
      expect(QUEM_MOVE_DINHEIRO.filter((a) => alcancados.has(join(SRC, a))).map((a) => alcancados.get(join(SRC, a)))).toEqual([]);
    });
    it('nenhum arquivo daqui fala com a rede nem escreve endereço de fora: quem envia é o caminho das compras e o do pacote', () => {
      expect(NOSSOS.filter((a) => FALA_COM_A_REDE.test(ler(a).texto)).map(curto)).toEqual([]);
      expect(NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(/https?:\/\/([\w.-]+)/g)].map((m) => `${curto(a)}: ${m[1]}`))).toEqual([]);
      const quemManda = (texto: RegExp) => NOSSOS.filter((a) => texto.test(ler(a).texto)).map(curto);
      expect(quemManda(/\bavulso\.(mandar|levar|lembrar)\(/)).toEqual([daqui('contratos-pasta.service.ts')]);
      expect(quemManda(/\bentrega\.\w+\(/)).toEqual([daqui('contratos-recados.service.ts')]);
    });
    it('grava só nas tabelas dele e no rascunho do recado, e não apaga linha nenhuma', () => {
      const gravadas = NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(/\b(?:insert\s+into|update)\s+([a-z]\w+)/g)].map((m) => m[1]).filter((t) => t !== 'set'));
      expect([...new Set(gravadas)].sort()).toEqual([
        'compra_rascunho', 'contrato_loja', 'contrato_loja_ajuste', 'contrato_loja_evento', 'contrato_loja_pasta', 'contrato_loja_pin', 'contrato_loja_queda', 'contrato_loja_reajuste', 'contrato_loja_recado',
      ]);
      expect(NOSSOS.filter((a) => /\b(delete\s+from|truncate)\s+[a-z]/i.test(ler(a).texto)).map(curto)).toEqual([]);
      expect(NOSSOS.filter((a) => /\b(db|tx|ex)\s*\.\s*(insert|update|delete)\(/.test(ler(a).texto)).map(curto)).toEqual([]);
    });
  });

  describe('o Mister', () => {
    const daArea = MAPA_DO_REGEM.filter((f) => /\/api\/v1\/contratos-da-loja(\/|$)/.test(f.rota));
    it('no mapa do Regem, a área é da tela: ele aponta o lugar e não faz nada por estas rotas', () => {
      expect(daArea.map((f) => f.rota.replace('/api/v1', '').replace(/\{(\w+)\}/g, ':$1')).sort()).toEqual(ROTAS.map(([rota]) => rota).sort());
      expect(daArea.filter((f) => f.marca !== 'tela').map((f) => [f.rota, f.marca])).toEqual([]);
      expect(TAREFAS_ABERTAS.filter((t) => t.rota.includes('/contratos-da-loja'))).toEqual([]);
      expect(daArea.filter((f) => /\b(assinar|renovar|contratar|pagar|transferir)\b/i.test(f.frase))).toEqual([]);
    });
  });

  describe('a chave de ligar', () => {
    it('desligada de fábrica; só o "1" liga, e nunca no servidor da loja', () => {
      for (const valor of [undefined, '', '0', 'true', 'sim', ' 1']) {
        if (valor !== undefined) process.env.CONTRATOS_DA_LOJA = valor;
        expect([valor, contratosDaLojaLigado()]).toEqual([valor, false]);
      }
      process.env.CONTRATOS_DA_LOJA = '1';
      expect(contratosDaLojaLigado()).toBe(true);
      process.env.EDGE_MODE = 'true';
      expect(contratosDaLojaLigado()).toBe(false);
    });
    it('a chave é lida por uma função só', () => {
      const leem = [...arquivosDe(join(SRC, 'modules')), ...arquivosDe(join(SRC, 'common'))].filter((a) => /env\s*(\.\s*|\[\s*['"])CONTRATOS_DA_LOJA/.test(ler(a).texto));
      expect(leem.map(curto)).toEqual(['common/contratos-da-loja.ts']);
    });
    it('desligada ou no servidor da loja, a lista diz que está desligada e toda outra porta recusa, antes de ler o pedido ou o banco', async () => {
      // Sem banco nenhum por trás: quem passasse da chave quebraria com outro erro.
      const nada = (n: number) => Array(n).fill(null) as any[];
      const novo = (C: any) => new C(...nada(C.length));
      const porta: any = new ContratosDaLojaController(
        novo(ContratosDaLojaService), novo(ContratosGravacaoService), novo(ContratosAjustesService), novo(ContratosRecadosService), novo(ContratosPinService), novo(ContratosPastaService),
      );
      const paulo = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
      for (const env of [{}, { CONTRATOS_DA_LOJA: '1', EDGE_MODE: 'true' }]) {
        Object.assign(process.env, env);
        expect(await porta.listar(paulo, null)).toEqual({ ligada: false });
        for (const nome of metodos.filter((n) => n !== 'listar')) {
          const args = Array((ContratosDaLojaController.prototype as any)[nome].length - 1).fill(null);
          // A resposta à proposta lê a consulta antes de chamar o serviço: ela só escolhe entre três textos.
          const recusa = await (async () => porta[nome](paulo, ...(nome === 'resposta' ? [null, 'x', { qual: 'negociar' }] : args)))().then(() => 'passou', (e) => [e?.getStatus?.(), e?.response?.code ?? String(e)]);
          expect([nome, recusa]).toEqual([nome, [409, 'CONTRATOS_DESLIGADOS']]);
        }
      }
    });
  });

  // O controlador de verdade, com os serviços trocados: prova o endereço, a ordem dos argumentos (o contrato, o reajuste, a queda, o envio e a pasta
  // são cinco números parecidos) e que o corpo passa inteiro pelo `ValidationPipe` do app (V100), com o campo a mais, para o serviço recusar dizendo qual.
  describe('por HTTP', () => {
    const paulo = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
    const no: Record<string, string> = Object.fromEntries(['id', 'reajusteId', 'quedaId', 'envioId', 'pastaId'].map((n) => [n, randomUUID()]));
    no.qual = 'boleto';
    const corpo = { versao: '1', campoAMais: 'x', centavos: 1234 };
    const chegou: unknown[][] = [];
    /** Um serviço de mentira: anota o que recebeu e responde com o nome do método. */
    const falso = (nome: string) =>
      new Proxy({}, {
        get: (_, metodo) =>
          typeof metodo !== 'string' || metodo === 'then' || metodo.startsWith('on') || metodo.startsWith('before')
            ? undefined
            : (u: unknown, ...args: unknown[]) => {
                chegou.push([`${nome}.${metodo}`, u, ...args.filter((a) => a !== null && a !== undefined)]);
                return metodo === 'baixar' ? { bytes: Buffer.from('zip'), mime: 'application/zip', nome: 'Pasta.zip' } : { chegou: metodo };
              },
      });
    let app: INestApplication;
    let base = '';

    beforeAll(async () => {
      const entra: CanActivate = {
        canActivate: (ctx: ExecutionContext) => {
          ctx.switchToHttp().getRequest().user = { ...paulo };
          return true;
        },
      };
      @Controller('contratos-da-loja')
      class PortaDoTeste extends ContratosDaLojaController {}
      Reflect.defineMetadata(GUARDS_METADATA, [entra], PortaDoTeste);
      @Module({
        controllers: [PortaDoTeste],
        providers: [
          { provide: ContratosDaLojaService, useValue: falso('contratos') },
          { provide: ContratosGravacaoService, useValue: falso('gravacao') },
          { provide: ContratosAjustesService, useValue: falso('ajustes') },
          { provide: ContratosRecadosService, useValue: falso('recados') },
          { provide: ContratosPinService, useValue: falso('pin') },
          { provide: ContratosPastaService, useValue: falso('pasta') },
        ],
      })
      class ModuloDoTeste {}
      app = await NestFactory.create(ModuloDoTeste, { logger: false });
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true })); // como no `main.ts`
      await app.listen(0, '127.0.0.1');
      base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
    });
    afterAll(() => app?.close());

    // A rota como está na lista, e o que o serviço recebe depois da pessoa e da loja.
    const CASOS: [string, string, unknown[]][] = [
      [`GET ${R}`, 'contratos.listar', []],
      [`GET ${R}/encerrados`, 'contratos.encerrados', []],
      [`GET ${R}/pin`, 'pin.pagina', []],
      [`GET ${R}/:id`, 'contratos.detalhe', [no.id]],
      [`GET ${R}/opcoes`, 'contratos.opcoes', []],
      [`GET ${R}/ajustes`, 'ajustes.ler', []],
      [`GET ${R}/:id/vendas-por-aplicativo`, 'contratos.vendasPorAplicativo', [no.id]],
      [`GET ${R}/:id/resposta`, 'contratos.resposta', [no.id, 'negociar']],
      [`GET ${R}/:id/pasta`, 'pasta.abrir', [no.id]],
      [`PUT ${R}/ajustes`, 'ajustes.mudar', [corpo]],
      [`POST ${R}`, 'gravacao.guardar', [corpo]],
      [`PUT ${R}/:id`, 'gravacao.mudarDados', [no.id, corpo]],
      [`POST ${R}/:id/papel`, 'gravacao.ligarPapel', [no.id, corpo]],
      [`POST ${R}/:id/conferir`, 'gravacao.conferir', [no.id, corpo]],
      [`POST ${R}/:id/data`, 'gravacao.corrigirData', [no.id, corpo]],
      [`POST ${R}/:id/lembrete`, 'gravacao.lembrar', [no.id, corpo]],
      [`POST ${R}/:id/certificado`, 'gravacao.certificado', [no.id, corpo]],
      [`POST ${R}/:id/reajuste`, 'gravacao.conferirBoleto', [no.id, corpo]],
      [`POST ${R}/:id/reajuste/:reajusteId/desfazer`, 'gravacao.desfazerBoleto', [no.id, no.reajusteId, corpo]],
      [`POST ${R}/:id/exclusividade`, 'gravacao.fazerConta', [no.id, corpo]],
      [`POST ${R}/:id/quedas`, 'gravacao.anotarQueda', [no.id, corpo]],
      [`POST ${R}/:id/quedas/:quedaId/tirar`, 'gravacao.tirarQueda', [no.id, no.quedaId]],
      [`POST ${R}/:id/encerrar`, 'gravacao.encerrar', [no.id, corpo]],
      [`POST ${R}/:id/voltar`, 'gravacao.voltar', [no.id, corpo]],
      [`POST ${R}/recados/compra`, 'recados.abrirDaCompra', [corpo]],
      [`POST ${R}/recados/mandar`, 'recados.mandar', [corpo]],
      [`POST ${R}/recados/:envioId/resolver`, 'recados.resolver', [no.envioId, corpo]],
      [`POST ${R}/recados/:envioId/resposta`, 'recados.responderam', [no.envioId, corpo]],
      [`POST ${R}/:id/recado/:qual`, 'recados.abrir', [no.id, 'boleto']],
      [`POST ${R}/:id/pasta/arquivo`, 'pasta.baixar', [no.id, corpo]],
      [`POST ${R}/:id/pasta/mandar`, 'pasta.mandar', [no.id, corpo]],
      [`POST ${R}/:id/pasta/:pastaId/lembrar`, 'pasta.lembrar', [no.id, no.pastaId]],
      [`POST ${R}/:id/pasta/:pastaId/parar`, 'pasta.parar', [no.id, no.pastaId]],
    ];
    it('a lista abaixo passa por todas as rotas', () => {
      expect(CASOS.map(([rota]) => rota).sort()).toEqual(ROTAS.map(([rota]) => rota).sort());
    });
    it.each(CASOS)('%s chega em `%s`, com o endereço e o corpo inteiros', async (rota, metodo, args) => {
      chegou.length = 0;
      const [verbo, caminho] = rota.split(' ');
      const r = await fetch(`${base}${caminho.replace(/:(\w+)/g, (_, n) => no[n])}${rota.endsWith('/resposta') && verbo === 'GET' ? '?qual=negociar' : ''}`, {
        method: verbo, headers: { 'content-type': 'application/json' }, body: verbo === 'GET' ? undefined : JSON.stringify(corpo),
      });
      expect(chegou).toEqual([[metodo, paulo, ...args]]);
      expect([r.status, await r.text()]).toEqual([200, metodo === 'pasta.baixar' ? 'zip' : JSON.stringify({ chegou: metodo.split('.')[1] })]);
      if (metodo === 'pasta.baixar') expect([r.headers.get('cache-control'), r.headers.get('content-type')]).toEqual(['no-store', 'application/zip']);
    });
  });
});
