import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Controller, Module, RequestMethod, type CanActivate, type ExecutionContext, type INestApplication } from '@nestjs/common';
import { GUARDS_METADATA, INTERCEPTORS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { NestFactory } from '@nestjs/core';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { ENVIO_DO_ACORDO, LIMITE_DO_ACORDO, nomeDoArquivo } from '../contratacao/arquivo-do-acordo';
import { MAPA_DO_REGEM } from '../mister/mapa/mapa-do-regem';
import { TAREFAS_ABERTAS } from '../mister/mapa/tarefas-abertas';
import { ACOES, ACOES_DO_MISTER } from '../mister/mister-acoes';
import { ACOES_DA_CONCILIACAO } from '../mister/mister-acoes-recebiveis';
import { ehConsulta, FERRAMENTAS } from '../mister/mister-agente.regras';
import { ConciliacaoAjustesService } from './conciliacao-ajustes.service';
import { ConciliacaoDecisoesService } from './conciliacao-decisoes.service';
import { ConciliacaoPinService } from './conciliacao-pin.service';
import { ConciliacaoTaxasService } from './conciliacao-taxas.service';
import { ConciliacaoController } from './conciliacao.controller';
import { ConciliacaoService } from './conciliacao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONCILIAÇÃO NÃO PAGA, NÃO TRANSFERE, NÃO ANTECIPA E NÃO ABRE CONTESTAÇÃO: provado pelas rotas, pelo que a pasta importa e grava, e pelo
// que o Mister alcança. Rota, tabela ou importação nova aparece aqui antes de ir ao ar: as listas são fechadas de propósito.

const proto = ConciliacaoController.prototype as any;
const ROTAS = Object.getOwnPropertyNames(proto)
  .filter((n) => n !== 'constructor')
  .map((n) => ({
    metodo: n,
    rota: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, proto[n])]} ${Reflect.getMetadata(PATH_METADATA, proto[n])}`,
    papeis: (Reflect.getMetadata(ROLES_KEY, proto[n]) ?? Reflect.getMetadata(ROLES_KEY, ConciliacaoController)) as string[],
    permissao: Reflect.getMetadata(REQUIRE_PERM, proto[n]) as { modulo: string } | undefined,
    porMinuto: Reflect.getMetadata('THROTTLER:LIMITdefault', proto[n]) as number | undefined,
  }));
/** As que mexem na conta ou no combinado: nenhuma passa sem o PIN de aprovação. */
const COM_PIN = ['POST aceitar', 'POST casar', 'POST desfazer', 'POST meses/:mes/fechar', 'POST meses/:mes/reabrir', 'POST reconhecer', 'POST taxas'];
/** As que só anotam ou ajustam. Ligar o resumo à contabilidade pede o PIN no serviço. */
const SEM_PIN = ['POST anotar', 'POST golpe', 'POST golpe/desfazer', 'PUT ajustes'];
const LEITURAS = ['GET /', 'GET ajustes', 'GET disponivel', 'GET meses', 'GET pin', 'GET pix', 'GET recebivel', 'GET taxas', 'GET taxas/:id/contrato'];
const TIRA_DINHEIRO = /pag(a|o|ar|amento)\b|transfer|antecip|saque|contest|pix_envi/i;

/** O que os arquivos importam, e as tabelas que eles gravam, sem o que está em comentário. */
const importados = (textos: readonly string[]): string[] => textos.flatMap((t) => [...t.matchAll(/from '([^']+)'/g)].map((m) => m[1]));
const semComentario = (textos: readonly string[]): string => textos.map((t) => t.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')).join('\n');
const tabelasGravadas = (sql: string): string[] =>
  [...new Set([...sql.matchAll(/\b(?:insert\s+into|update)\s+([a-z]\w+)/gi)].map((m) => m[1].toLowerCase()).filter((t) => t !== 'set' && t !== 'of'))].sort();
/** CN-18: o extrato não sai do Regem. Nada aqui abre conexão para fora. */
const CONEXAO_PARA_FORA = /\b(fetch|axios|undici|XMLHttpRequest|WebSocket)\b\s*[.(]|require\(/;

describe('as rotas da conciliação', () => {
  it('são estas vinte, e nenhuma é de pagar, transferir, antecipar ou contestar', () => {
    expect(ROTAS.map((r) => r.rota).sort()).toEqual([...LEITURAS, ...COM_PIN, ...SEM_PIN].sort());
    expect(ROTAS.filter((r) => TIRA_DINHEIRO.test(r.rota) || TIRA_DINHEIRO.test(r.metodo))).toEqual([]);
  });

  it('só na nuvem, com login, papel e permissão; o gerente, só as taxas da loja dele (CN-13 e CN-17)', () => {
    expect(CLOUD_ONLY_MODULES).toContain('ConciliacaoModule');
    expect(Reflect.getMetadata(CLOUD_ONLY, ConciliacaoController)).toBe(true);
    expect(Reflect.getMetadata(GUARDS_METADATA, ConciliacaoController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
    expect(ROTAS.filter((r) => r.papeis.join() !== 'presidente').map((r) => [r.rota, r.papeis])).toEqual([['GET disponivel', ['presidente', 'gerente']], ['GET taxas', ['presidente', 'gerente']]]);
    expect(ROTAS.filter((r) => r.permissao).map((r) => [r.rota, r.permissao])).toEqual([['GET taxas', { modulo: 'formas_pagamento' }]]);
  });

  it('toda gravação tem limite por minuto', () => {
    expect(ROTAS.filter((r) => !r.rota.startsWith('GET')).filter((r) => !(r.porMinuto && r.porMinuto <= 10))).toEqual([]);
  });

  it('o Mister não passa pelas rotas: cada uma tem a linha no mapa, e nenhuma é uma tarefa aberta a ele', () => {
    const noMapa = new Map(MAPA_DO_REGEM.filter((f) => /\/api\/v1\/conciliacao(\/|$)/.test(f.rota)).map((f) => [f.rota.replace('/api/v1/conciliacao', '').replace(/ \/?/, ' ').replace(/ $/, ' /').replace(/\{(\w+)\}/g, ':$1'), f.marca]));
    expect([...noMapa.keys()].sort()).toEqual(ROTAS.map((r) => r.rota).sort());
    expect([...noMapa].filter(([, marca]) => marca === 'pin').map(([rota]) => rota).sort()).toEqual(COM_PIN);
    expect([...noMapa].filter(([, marca]) => marca === 'botao')).toEqual([]);
    expect(TAREFAS_ABERTAS.filter((t) => t.rota.includes('/conciliacao'))).toEqual([]);
  });
});

describe('o que o Mister alcança', () => {
  const pasta = join(__dirname, '..', 'mister');
  const arquivos = readdirSync(pasta).filter((a) => /recebiveis[\w.-]*\.ts$/.test(a) && !a.endsWith('spec.ts')).sort();
  const textos = arquivos.map((a) => readFileSync(join(pasta, a), 'utf8'));

  it('duas consultas que só leem, e duas propostas que só andam com o PIN de aprovação do presidente', () => {
    const daArea = FERRAMENTAS.map((f) => f.name).filter((n) => /concilia|repasse|recebive|diferenca/.test(n));
    expect(daArea).toEqual(['conciliacao_do_periodo', 'conciliacao_do_banco']);
    expect(daArea.filter((n) => !ehConsulta(n) || TIRA_DINHEIRO.test(n))).toEqual([]);
    expect(ACOES_DO_MISTER.filter((a) => /concilia|repasse|recebive|diferenca|golpe/.test(a))).toEqual([...ACOES_DA_CONCILIACAO]);
    expect(ACOES_DA_CONCILIACAO.map((a) => [a, ACOES[a].nivel, ACOES[a].permissao, TIRA_DINHEIRO.test(a)])).toEqual([
      ['aceitar_diferenca', 'pin', 'conciliacao', false],
      ['fechar_conciliacao', 'pin', 'conciliacao', false],
    ]);
  });

  it('decide só pela proposta autorizada; o que faz sem PIN é anotar, e o que grava é o aviso', () => {
    expect(arquivos).toEqual([
      'mister-acoes-recebiveis.ts', 'mister-avisos-recebiveis.ts', 'mister-recebiveis-avaliacao.ts', 'mister-recebiveis-avisos.service.ts', 'mister-recebiveis-conversa.ts',
      'mister-recebiveis-ferramentas.ts', 'mister-recebiveis.service.ts',
    ]);
    const codigo = semComentario(textos);
    const chama = (parte: string) => [...new Set([...codigo.matchAll(new RegExp(`\\.\\s*${parte}\\s*\\.\\s*(\\w+)\\(`, 'g'))].map((m) => m[1]))].sort();
    expect([chama('decisoes'), chama('leitura'), chama('taxas')]).toEqual([['aceitarPelaProposta', 'anotar', 'fecharPelaProposta'], ['mes', 'meses', 'recebivel'], ['doMes']]);
    expect(tabelasGravadas(codigo)).toEqual(['mister_aviso']);
    expect([/\b(delete\s+from|truncate)\b/i.exec(codigo)?.[0] ?? null, CONEXAO_PARA_FORA.exec(codigo)?.[0] ?? null]).toEqual([null, null]);
    const deOutraArea = new Set(importados(textos).filter((i) => i.startsWith('../') && !i.startsWith('../../') && !i.startsWith('../conciliacao/')));
    expect([...deOutraArea].sort()).toEqual(['../fiscal-conferencia/fiscal-conferencia.textos', '../modulo/modulo.service']);
  });
});

describe('o que a pasta alcança', () => {
  const arquivos = readdirSync(__dirname, { recursive: true, encoding: 'utf8' }).filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts'));
  const textos = arquivos.map((a) => [a, readFileSync(join(__dirname, a), 'utf8')] as const);

  it('nenhum serviço que pague, transfira, fale com um canal ou com a IA: a lista do que ela importa de fora é fechada', () => {
    expect(arquivos.length).toBeGreaterThanOrEqual(21);
    const deFora = new Set(importados(textos.map(([, t]) => t)).filter((i) => i.startsWith('../') && !i.startsWith('../../') && i !== '../conciliacao.regras'));
    expect([...deFora].sort()).toEqual([
      '../auditoria/auditoria.service', '../banco-repasses/banco-repasses.regras', '../banco-repasses/casar-pelo-valor', '../banco-repasses/mascara', '../contratacao/arquivo-do-acordo',
      '../contratacao/contratacao.controller', '../convocacao/dto/oferta.dto', '../delivery/acerto-entregador', '../fiscal-conferencia/fiscal-conferencia.textos',
      '../integracoes/food99/food99-repasses.regras', '../mister/mister-aprovacao', '../mister/mister-aprovacao.service', '../perfil-cliente/calendario-regra',
    ]);
    const pacotes = new Set(importados(textos.map(([, t]) => t)).filter((i) => !i.startsWith('.')));
    expect([...pacotes].sort()).toEqual(['@nestjs/common', '@nestjs/schedule', '@nestjs/throttler', 'class-transformer', 'class-validator', 'drizzle-orm', 'node:crypto']);
    // O e-mail, só o do resumo do mês fechado, com os totais.
    for (const [a, t] of textos) expect([a, CONEXAO_PARA_FORA.exec(t)?.[0] ?? null]).toEqual([a, null]);
    expect(textos.filter(([, t]) => /common\/mailer|enviarEmail/.test(t)).map(([a]) => a)).toEqual(['conciliacao-resumo.service.ts']);
  });

  it('grava só nas tabelas dela e na marca de casado do extrato e do repasse da 99; nada é apagado', () => {
    const sql = semComentario(textos.map(([, t]) => t));
    expect(tabelasGravadas(sql)).toEqual([
      'banco_lancamento', 'conciliacao_ajuste', 'conciliacao_casamento', 'conciliacao_config', 'conciliacao_fechamento', 'conciliacao_fechamento_item', 'conciliacao_marca', 'conciliacao_mes', 'conciliacao_pin',
      'repasse_99_semana', 'taxa_combinada',
    ]);
    expect(/\b(delete\s+from|truncate)\b/i.exec(sql)?.[0] ?? null).toBeNull();
  });
});

const ID = 'bbbbbbbb-0000-4000-8000-000000000001';
const V = '0'.repeat(16);
const PDF = Buffer.from('%PDF-1.4\n% contrato inventado\n%%EOF');

describe('a chave de ligar e a porta de cada rota', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, CONCILIACAO: process.env.CONCILIACAO };
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    delete process.env.CONCILIACAO;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  it.each([['desligada', {}], ['no servidor da loja, mesmo ligada', { CONCILIACAO: '1', EDGE_MODE: 'true' }]])('%s, toda rota recusa com o motivo, antes de ler o pedido, o banco ou o PIN', async (_nome, env) => {
    Object.assign(process.env, env);
    // Sem banco nenhum por trás: quem passasse da chave quebraria com outro erro.
    const nada = null as any;
    const pins = new ConciliacaoPinService(nada, nada);
    const decisoes: any = new ConciliacaoDecisoesService(nada, pins, nada);
    const porta: any = new ConciliacaoController(new ConciliacaoService(nada), decisoes, new ConciliacaoTaxasService(nada, pins, nada), new ConciliacaoAjustesService(nada, pins, nada), pins);
    const quem = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
    const recusa = (onde: any, metodo: string, ...com: unknown[]) => (async () => onde[metodo](quem, ...com))().then(() => 'passou', (e) => e?.response?.code ?? String(e));
    for (const { metodo } of ROTAS.filter((r) => r.metodo !== 'disponivel')) expect([metodo, await recusa(porta, metodo, null, {}, {})]).toEqual([metodo, 'CONCILIACAO_INDISPONIVEL']);
    // A porta do Mister também: nem a proposta é lida.
    for (const metodo of ['aceitarPelaProposta', 'fecharPelaProposta']) expect([metodo, await recusa(decisoes, metodo, ID)]).toEqual([metodo, 'CONCILIACAO_INDISPONIVEL']);
    expect(porta.disponivel()).toEqual({ disponivel: false });
  });

  describe('por HTTP, com a conciliação ligada', () => {
    const chamadas: any[][] = [];
    const falso = (...metodos: string[]) => Object.fromEntries(metodos.map((m) => [m, (...args: any[]) => (chamadas.push([m, ...args]), { chegou: m })]));
    let app: INestApplication;
    let base = '';

    beforeAll(async () => {
      const quemEntra: CanActivate = {
        canActivate: (ctx: ExecutionContext) => {
          ctx.switchToHttp().getRequest().user = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
          return true;
        },
      };
      // O controlador de verdade, só sem o login: os guardas têm o teste deles.
      @Controller('conciliacao')
      class PortaDoTeste extends ConciliacaoController {}
      Reflect.defineMetadata(GUARDS_METADATA, [quemEntra], PortaDoTeste);
      @Module({
        controllers: [PortaDoTeste],
        providers: [
          { provide: ConciliacaoService, useValue: falso('mes', 'recebivel', 'meses', 'pix') },
          { provide: ConciliacaoDecisoesService, useValue: falso('aceitar', 'reconhecer', 'casar', 'desfazer', 'fechar', 'reabrir', 'anotar', 'marcarGolpe', 'desmarcarGolpe') },
          { provide: ConciliacaoTaxasService, useValue: { ...falso('doMes', 'salvar'), contrato: async () => ({ nome: 'contrato de adesão.pdf', bytes: PDF }) } },
          { provide: ConciliacaoAjustesService, useValue: falso('ler', 'salvar') },
          { provide: ConciliacaoPinService, useValue: falso('pagina') },
        ],
      })
      class ModuloDoTeste {}
      app = await NestFactory.create(ModuloDoTeste, { logger: false });
      await app.listen(0, '127.0.0.1');
      base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}/conciliacao`;
    });
    afterAll(() => app?.close());
    beforeEach(() => {
      process.env.CONCILIACAO = '1';
      chamadas.length = 0;
    });

    const pedir = async (metodo: string, caminho: string, corpo?: unknown) => {
      const r = await fetch(base + caminho, { method: metodo, ...(corpo === undefined ? {} : corpo instanceof FormData ? { body: corpo } : { body: JSON.stringify(corpo), headers: { 'content-type': 'application/json' } }) });
      return { status: r.status, cabecalhos: r.headers, corpo: (await r.json().catch(() => null)) as any };
    };
    const linha = { mes: '2026-12', chave: `99:${ID}` };
    const decisao = { ...linha, pin: '730951' };

    it.each<[string, string, Record<string, unknown> | undefined, string]>([
      ['GET', '?mes=2026-12&situacao=naocaiu&canal=99&busca=loja&pagina=2', undefined, 'mes'],
      ['GET', `/recebivel?mes=2026-12&chave=99:${ID}`, undefined, 'recebivel'],
      ['GET', '/pix?busca=1187', undefined, 'pix'],
      ['GET', '/taxas?mes=2026-12', undefined, 'doMes'],
      ['POST', '/aceitar', { ...decisao, versao: V, motivo: 'Conferi' }, 'aceitar'],
      ['POST', '/reconhecer', { ...decisao, versao: V }, 'reconhecer'],
      ['POST', '/casar', { ...decisao, versao: V, lancamentoId: ID, motivo: 'Veio com desconto' }, 'casar'],
      ['POST', '/desfazer', { ...decisao, tipo: 'ajuste', id: ID, motivo: 'Errei a linha' }, 'desfazer'],
      ['POST', '/meses/2026-11/fechar', { versao: V, pin: '730951' }, 'fechar'],
      ['POST', '/meses/2026-11/reabrir', { motivo: 'Chegou outro extrato', pin: '730951' }, 'reabrir'],
      ['POST', '/anotar', { ...linha, tipo: 'perguntei' }, 'anotar'],
      ['POST', '/golpe', { pedidoId: ID, devolvidoEm: '2026-12-19' }, 'marcarGolpe'],
      ['POST', '/golpe/desfazer', { mes: '2026-12', chave: `golpe:${ID}` }, 'desmarcarGolpe'],
      ['PUT', '/ajustes', { diasDeEspera: 7, lembrarFecharDia: null }, 'salvar'],
    ])('%s %s: chega inteiro ao serviço, e o campo a mais ou a falta do PIN param na porta', async (metodo, caminho, corpo, chegou) => {
      const certo = await pedir(metodo, caminho, corpo);
      expect([certo.status, certo.corpo]).toEqual([200, { chegou }]);
      expect(chamadas).toHaveLength(1);
      if (corpo) expect(chamadas[0].at(-1)).toEqual(corpo);
      else expect(certo.cabecalhos.get('cache-control')).toBe('no-store');

      const aMais = await pedir(metodo, corpo ? caminho : `${caminho}&tenantId=${ID}`, corpo && { ...corpo, tenantId: ID });
      expect([aMais.status, aMais.corpo.code]).toEqual([400, 'CORPO_INVALIDO']);
      if (corpo?.pin) {
        const { pin: _pin, ...semPin } = corpo;
        expect((await pedir(metodo, caminho, semPin)).status).toBe(400);
        expect((await pedir(metodo, caminho, { ...corpo, pin: 730951 })).status).toBe(400);
      }
      expect(chamadas).toHaveLength(1);
    });

    it('o valor fora da lista é recusado com o nome do campo', async () => {
      const recusas: [string, string, unknown, string][] = [
        ['GET', '?mes=2026-13', undefined, 'mes'], ['GET', '?situacao=pago', undefined, 'situacao'], ['GET', '?canal=rappi', undefined, 'canal'], ['GET', '?pagina=0', undefined, 'pagina'], ['GET', '/recebivel?mes=2026-12&chave=a%20b', undefined, 'chave'],
        ['POST', '/aceitar', { ...decisao, versao: V, motivo: '  a ' }, 'motivo'], ['POST', '/aceitar', { ...decisao, versao: 'velha', motivo: 'Conferi' }, 'versao'], ['POST', '/anotar', { ...linha, tipo: 'pago' }, 'tipo'],
        ['POST', '/anotar', { ...linha, tipo: 'perguntei', tirar: 'sim' }, 'tirar'], ['PUT', '/ajustes', { diasDeEspera: 4 }, 'diasDeEspera'], ['PUT', '/ajustes', { resumoContadora: null }, 'resumoContadora'], ['POST', '/golpe/desfazer', { mes: '2026-12', chave: `99:${ID}` }, 'chave'],
      ];
      for (const [metodo, caminho, corpo, campo] of recusas) {
        const r = await pedir(metodo, caminho, corpo);
        expect([caminho, r.status, r.corpo.message]).toEqual([caminho, 400, expect.stringMatching(new RegExp(`^${campo}:`))]);
      }
      expect(chamadas).toEqual([]);
    });

    describe('o combinado com o contrato', () => {
      const CAMPOS = { unidadeId: ID, forma: 'credito', quemCobra: ' Maquininha A ', taxaCentesimos: '249', prazoDias: '30', valeDesde: '2026-12-01', versao: V, pin: '730951' };
      const formulario = (campos: Record<string, string>, arquivo?: Buffer, nome = 'contrato de adesão.pdf') => {
        const f = new FormData();
        for (const [k, v] of Object.entries(campos)) f.append(k, v);
        if (arquivo) f.append('file', new Blob([new Uint8Array(arquivo)], { type: 'application/pdf' }), nome);
        return f;
      };

      it('usa o envio da casa, e os campos chegam conferidos, com o PDF e o nome dele', async () => {
        expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.salvarTaxa)).toEqual([...ENVIO_DO_ACORDO]);
        expect((await pedir('POST', '/taxas', formulario(CAMPOS, PDF))).status).toBe(200);
        const [, , dto, arquivo] = chamadas[0];
        expect({ ...dto }).toEqual({ ...CAMPOS, quemCobra: 'Maquininha A' });
        expect([nomeDoArquivo(arquivo.originalname), Buffer.compare(arquivo.buffer, PDF)]).toEqual(['contrato de adesão.pdf', 0]);
        expect((await pedir('POST', '/taxas', formulario(CAMPOS))).status).toBe(200);
        expect(chamadas[1][3]).toBeUndefined();
      });

      it('o campo a mais, a taxa com vírgula e o arquivo grande param na porta', async () => {
        const status = async (f: FormData) => {
          const r = await pedir('POST', '/taxas', f);
          return [r.status, r.corpo.code];
        };
        expect(await status(formulario({ ...CAMPOS, tenantId: ID }, PDF))).toEqual([400, 'CORPO_INVALIDO']);
        expect(await status(formulario({ ...CAMPOS, taxaCentesimos: '2,49' }))).toEqual([400, 'CORPO_INVALIDO']);
        expect(await status(formulario(CAMPOS, Buffer.alloc(LIMITE_DO_ACORDO + 1, 0x20)))).toEqual([413, 'ACORDO_ARQUIVO_GRANDE']);
        expect(chamadas).toEqual([]);
      });

      it('o contrato baixa como arquivo, com o nome inteiro, e nunca abre como página', async () => {
        const r = await fetch(`${base}/taxas/${ID}/contrato`);
        expect(Buffer.compare(Buffer.from(await r.arrayBuffer()), PDF)).toBe(0);
        expect([r.status, r.headers.get('content-type'), r.headers.get('x-content-type-options'), r.headers.get('cache-control')]).toEqual([200, 'application/pdf', 'nosniff', 'no-store']);
        expect(r.headers.get('content-disposition')).toBe(`attachment; filename="contrato de ades_o.pdf"; filename*=UTF-8''contrato%20de%20ades%C3%A3o.pdf`);
        expect((await fetch(`${base}/taxas/nao-e-um-id/contrato`)).status).toBe(400);
      });
    });
  });
});
