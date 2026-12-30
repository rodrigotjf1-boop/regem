import { Module, RequestMethod, type CanActivate, type ExecutionContext, type INestApplication } from '@nestjs/common';
import { GUARDS_METADATA, HEADERS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { NestFactory } from '@nestjs/core';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { get, type IncomingMessage } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { join } from 'node:path';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { ROTAS_ABERTAS } from '../../common/rotas-abertas.teste-spec';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { MAPA_DO_REGEM } from '../mister/mapa/mapa-do-regem';
import { PacoteAjustesService } from './pacote-ajustes.service';
import { PacoteBaixarService, type Entrega } from './pacote-baixar.service';
import { PacoteCorrecaoService } from './pacote-correcao.service';
import { PacoteEnvioService } from './pacote-envio.service';
import { PacoteGuiasService } from './pacote-guias.service';
import { PacoteLojaService } from './pacote-loja.service';
import { PacoteMesService } from './pacote-mes.service';
import { PacoteMesesService } from './pacote-meses.service';
import { PacotePaginaService } from './pacote-pagina.service';
import { PacotePessoasService } from './pacote-pessoas.service';
import { PacotePublicoController } from './pacote-publico.controller';
import { fechou, linkVencido } from './pacote.comum';
import { PacoteController } from './pacote.controller';
import { BYTES_POR_ARQUIVO, BYTES_POR_VEZ } from './pacote.volta';
import { PodeMandarDeVolta } from './pacote.volta-envio';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PORTAS DO PACOTE DO CONTADOR (mig 631): as da empresa, com login e papel, e as da página do escritório, sem login. A lista de cada uma, quem entra, os limites e, por
// HTTP, o que chega ao serviço. O que cada serviço faz com isso está nas specs com o Postgres.

type Porta = typeof PacoteController | typeof PacotePublicoController;
const rotasDe = (porta: Porta) => {
  const proto = porta.prototype as any;
  return Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').map((n) => {
    const do_ = (chave: string) => Reflect.getMetadata(chave, proto[n]);
    const caminho = do_(PATH_METADATA) as string;
    return {
      rota: `${RequestMethod[do_(METHOD_METADATA)]} ${caminho}`,
      papeis: (do_(ROLES_KEY) ?? Reflect.getMetadata(ROLES_KEY, porta)) as string[] | undefined,
      porMinuto: do_('THROTTLER:LIMITdefault') as number | undefined,
      cabecalhos: Object.fromEntries(((do_(HEADERS_METADATA) ?? []) as { name: string; value: string }[]).map((h) => [h.name, h.value])),
    };
  });
};
const DA_EMPRESA = rotasDe(PacoteController);
const DA_PAGINA = rotasDe(PacotePublicoController);
/** Como ela aparece no mapa do Regem e na lista das abertas. */
const naApi = (raiz: string, rota: string): string => rota.replace(' ', ` /api/v1/${raiz}/`).replace(/:(\w+)/g, '{$1}');

describe('as rotas do pacote do contador', () => {
  it('só na nuvem: o módulo fora do servidor da loja, a trava nas duas portas, e nenhum outro módulo o traz junto', () => {
    expect(CLOUD_ONLY_MODULES).toContain('PacoteContadorModule');
    expect([PacoteController, PacotePublicoController].map((c) => Reflect.getMetadata(CLOUD_ONLY, c))).toEqual([true, true]);
    const SRC = join(__dirname, '../..');
    const quemTraz = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((a) => a.endsWith('.module.ts') && readFileSync(join(SRC, a), 'utf8').includes('PacoteContadorModule'));
    expect(quemTraz.map((a) => a.replace(/\\/g, '/')).sort()).toEqual(['app.module.ts', 'modules/pacote-contador/pacote-contador.module.ts']);
  });

  it('as da empresa pedem login e papel: o gerente só lê o mês e as partes, e o resto é só do presidente', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, PacoteController)).toEqual([JwtAuthGuard, RolesGuard]);
    const doGerente = DA_EMPRESA.filter((r) => r.papeis!.includes('gerente'));
    expect(doGerente.map((r) => [r.rota, r.papeis!.join()])).toEqual([
      ['GET disponivel', 'presidente,gerente'], ['GET mes', 'presidente,gerente'], ['GET mes/:mes/partes/:parte', 'presidente,gerente'],
    ]);
    const doPresidente = DA_EMPRESA.filter((r) => !r.papeis!.includes('gerente'));
    expect(doPresidente.map((r) => r.rota).sort()).toEqual([
      'GET ajustes', 'GET guias', 'GET guias/:id/arquivo', 'GET mes/:mes/baixar', 'GET mes/:mes/contador/:pessoaId', 'GET mes/:mes/sem-nota', 'GET meses', 'GET meses/:mes',
      'PATCH ajustes', 'PATCH pessoas/:id',
      'POST guias/:id/abrir', 'POST guias/:id/conferir', 'POST guias/:id/da-folha', 'POST guias/:id/devolver', 'POST guias/:id/reabrir', 'POST mes/:mes/cobrar', 'POST mes/:mes/correcao', 'POST mes/:mes/link', 'POST mes/:mes/mandar', 'POST mes/:mes/pedir', 'POST mes/:mes/perguntas/:id/responder',
      'POST pessoas', 'POST pessoas/:id/codigos', 'POST pessoas/:id/remover',
    ]);
    expect(doPresidente.every((r) => r.papeis!.join() === 'presidente')).toBe(true);
  });

  it('o que grava, o que manda e o que monta arquivo tem limite por minuto; e nada do que se lê fica guardado no caminho', () => {
    const pesadas = DA_EMPRESA.filter((r) => !r.rota.startsWith('GET') || r.rota.endsWith('/baixar'));
    expect([pesadas.length, pesadas.filter((r) => !(r.porMinuto! <= 10))]).toEqual([17, []]);
    const lidas = DA_EMPRESA.filter((r) => r.rota.startsWith('GET') && r.rota !== 'GET disponivel');
    expect(lidas.filter((r) => r.cabecalhos['Cache-Control'] !== 'no-store')).toEqual([]);
  });

  it('a página do escritório não tem login: cada rota tem o seu limite, e o que ela responde não fica no caminho, não leva o endereço adiante nem entra em busca', () => {
    // A única guarda é a de quem manda arquivo: confere a sessão e a vez antes de ele ser lido.
    expect([PacotePublicoController, ...Object.values(Object.getOwnPropertyDescriptors(PacotePublicoController.prototype)).map((d) => d.value)]
      .flatMap((x) => Reflect.getMetadata(GUARDS_METADATA, x) ?? [])).toEqual([PodeMandarDeVolta]);
    expect(DA_PAGINA.map((r) => [r.rota, r.porMinuto])).toEqual([
      ['GET :endereco', 30], ['POST :endereco/codigo', 5], ['POST :endereco/abrir', 10], ['POST :endereco/outro-link', 5], ['POST :endereco/recebi', 10],
      ['POST :endereco/pergunta', 5], ['POST :endereco/guias', 6], ['GET :endereco/arquivos/:id', 20], ['GET :endereco/tudo', 5], ['POST :endereco/contato', 10],
    ]);
    for (const r of DA_PAGINA) expect([r.rota, r.cabecalhos]).toEqual([r.rota, { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' }]);
  });

  it('cada rota está no mapa do Regem uma vez, e nenhuma é feita pelo Mister; as da página estão na lista das abertas', () => {
    const doMapa = MAPA_DO_REGEM.filter((f) => /\/api\/v1\/(pacote-contador|publico\/pacote)\//.test(f.rota));
    const [daEmpresa, daPagina] = [DA_EMPRESA.map((r) => naApi('pacote-contador', r.rota)), DA_PAGINA.map((r) => naApi('publico/pacote', r.rota))];
    expect(doMapa.map((f) => f.rota).sort()).toEqual([...daEmpresa, ...daPagina].sort());
    expect(doMapa.filter((f) => f.marca !== (daPagina.includes(f.rota) || f.rota.endsWith('/disponivel') ? 'interna' : 'tela'))).toEqual([]);
    expect(ROTAS_ABERTAS.flatMap((g) => g.rotas).filter((r) => r.includes('/pacote'))).toEqual([...daPagina].sort());
  });
});

describe('pela porta', () => {
  const ID = '22222222-2222-4222-8222-222222222222';
  const LOJA = '33333333-3333-4333-8333-333333333333';
  const ENDERECO = 'e'.repeat(32);
  const SESSAO = 's'.repeat(43);
  const CORPO = { chave: ID, texto: 'Falta o extrato.' };
  const PAULO = { tenantId: 'empresa', colaboradorId: 'paulo', categoria: 'presidente', unidadeId: null };
  const MARINA = { tenantId: 'empresa', colaboradorId: 'marina', categoria: 'gerente', unidadeId: LOJA };
  const DA_PORTA = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' };

  const chamadas: unknown[][] = [];
  const falso = (nome: string, ...metodos: string[]) =>
    Object.fromEntries(metodos.map((m) => [m, (...args: unknown[]): unknown => (chamadas.push([`${nome}.${m}`, ...args]), { chegou: true })])) as Record<string, (...a: any[]) => any>;
  const meses = falso('meses', 'lista', 'porDentro', 'tudo');
  const pagina = falso('pagina', 'ver', 'codigo', 'abrir', 'pedirOutro', 'recebi', 'perguntar', 'arquivo', 'tudo', 'comoOContadorVe', 'vezDeMandar', 'mandarDeVolta');
  const guias = falso('guias', 'lista', 'baixar', 'abrir', 'conferir', 'devolver', 'reabrir', 'guardarNaFolha');
  const guardas = Reflect.getMetadata(GUARDS_METADATA, PacoteController);
  let app: INestApplication;
  let porta = 0;
  let conexoes: Socket[] = [];

  beforeAll(async () => {
    // Só o login é do teste: o papel é conferido pelo guarda de verdade.
    const login: CanActivate = {
      canActivate: (ctx: ExecutionContext) => {
        const r = ctx.switchToHttp().getRequest();
        r.user = r.headers['x-teste'] === 'gerente' ? MARINA : PAULO;
        return true;
      },
    };
    Reflect.defineMetadata(GUARDS_METADATA, [login, RolesGuard], PacoteController);
    const usar = (provide: unknown, useValue: unknown) => ({ provide: provide as string, useValue });
    @Module({
      controllers: [PacoteController, PacotePublicoController],
      providers: [
        usar(PacoteMesService, falso('mes', 'ver', 'parte', 'semNota')), usar(PacoteEnvioService, falso('envio', 'mandar', 'outroLink', 'cobrar')),
        usar(PacoteCorrecaoService, falso('correcao', 'mandar')), usar(PacoteLojaService, falso('loja', 'pedir', 'responder')),
        usar(PacoteMesesService, meses), usar(PacotePaginaService, pagina), usar(PacoteAjustesService, falso('ajustes', 'ver', 'mudar')),
        usar(PacotePessoasService, falso('pessoas', 'criar', 'mudar', 'mandarCodigos', 'remover', 'confirmar')), usar(PacoteGuiasService, guias), PodeMandarDeVolta,
      ],
    })
    class SoAsPortas {}
    app = await NestFactory.create(SoAsPortas, { logger: false });
    await app.listen(0, '127.0.0.1');
    porta = (app.getHttpServer().address() as AddressInfo).port;
    app.getHttpServer().on('connection', (s: Socket) => conexoes.push(s));
  });
  afterAll(async () => {
    Reflect.defineMetadata(GUARDS_METADATA, guardas, PacoteController);
    await app?.close();
  });
  beforeEach(() => {
    chamadas.length = 0;
    conexoes = [];
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.PACOTE_DO_CONTADOR;
  });

  const pedir = async (rota: string, corpo?: unknown, cabecalhos: Record<string, string> = {}) => {
    const [method, caminho] = rota.split(' ');
    const r = await fetch(`http://127.0.0.1:${porta}/${caminho}`, {
      method, headers: { ...cabecalhos, ...(corpo ? { 'content-type': 'application/json' } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined,
    });
    return { status: r.status, cabecalhos: r.headers, bytes: Buffer.from(await r.arrayBuffer()) };
  };
  const doJson = (b: Buffer) => JSON.parse(b.toString('utf8'));

  /** A rota como a tela a chama, e o que chega ao serviço. */
  const DO_PRESIDENTE: [string, unknown, unknown[]][] = [
    ['GET pacote-contador/mes?mes=2026-12&situacao=falta', null, ['mes.ver', PAULO, LOJA, { mes: '2026-12', situacao: 'falta' }]],
    ['GET pacote-contador/mes/2026-12/partes/ponto', null, ['mes.parte', PAULO, LOJA, '2026-12', 'ponto']],
    ['GET pacote-contador/mes/2026-12/sem-nota?pagina=2', null, ['mes.semNota', PAULO, '2026-12', { pagina: '2' }]],
    [`GET pacote-contador/mes/2026-12/contador/${ID}`, null, ['pagina.comoOContadorVe', PAULO, '2026-12', ID]],
    ['POST pacote-contador/mes/2026-12/mandar', CORPO, ['envio.mandar', PAULO, '2026-12', CORPO]],
    ['POST pacote-contador/mes/2026-12/link', CORPO, ['envio.outroLink', PAULO, '2026-12', CORPO]],
    ['POST pacote-contador/mes/2026-12/cobrar', CORPO, ['envio.cobrar', PAULO, '2026-12', CORPO]],
    ['POST pacote-contador/mes/2026-12/correcao', CORPO, ['correcao.mandar', PAULO, '2026-12', CORPO]],
    ['POST pacote-contador/mes/2026-12/pedir', CORPO, ['loja.pedir', PAULO, '2026-12', CORPO]],
    [`POST pacote-contador/mes/2026-12/perguntas/${ID}/responder`, CORPO, ['loja.responder', PAULO, '2026-12', ID, CORPO]],
    ['GET pacote-contador/meses?situacao=recebido', null, ['meses.lista', PAULO, { situacao: 'recebido' }]],
    ['GET pacote-contador/meses/2026-12', null, ['meses.porDentro', PAULO, '2026-12']],
    ['GET pacote-contador/ajustes', null, ['ajustes.ver', PAULO]],
    ['PATCH pacote-contador/ajustes', CORPO, ['ajustes.mudar', PAULO, CORPO]],
    ['POST pacote-contador/pessoas', CORPO, ['pessoas.criar', PAULO, CORPO]],
    [`PATCH pacote-contador/pessoas/${ID}`, CORPO, ['pessoas.mudar', PAULO, ID, CORPO]],
    [`POST pacote-contador/pessoas/${ID}/codigos`, CORPO, ['pessoas.mandarCodigos', PAULO, ID, CORPO]],
    [`POST pacote-contador/pessoas/${ID}/remover`, CORPO, ['pessoas.remover', PAULO, ID, CORPO]],
    ['GET pacote-contador/guias', null, ['guias.lista', PAULO]],
    [`POST pacote-contador/guias/${ID}/abrir`, null, ['guias.abrir', PAULO, LOJA, ID]],
    [`POST pacote-contador/guias/${ID}/conferir`, CORPO, ['guias.conferir', PAULO, LOJA, ID, CORPO]],
    [`POST pacote-contador/guias/${ID}/devolver`, CORPO, ['guias.devolver', PAULO, ID, CORPO]],
    [`POST pacote-contador/guias/${ID}/reabrir`, CORPO, ['guias.reabrir', PAULO, ID, CORPO]],
    [`POST pacote-contador/guias/${ID}/da-folha`, CORPO, ['guias.guardarNaFolha', PAULO, ID, CORPO]],
  ];

  it('o que o presidente toca chega ao serviço com o que ele mandou; do gerente passam só as três de ler, com a loja dele', async () => {
    expect(DO_PRESIDENTE.length + 3).toBe(DA_EMPRESA.length); // e mais as duas de arquivo e a de saber se a peça existe
    for (const [rota, corpo, chegou] of DO_PRESIDENTE) {
      chamadas.length = 0;
      const r = await pedir(rota, corpo, { 'x-unidade-id': LOJA });
      expect([rota, r.status, chamadas]).toEqual([rota, 200, [chegou]]);
    }
    const passaram: unknown[] = [];
    for (const [rota, corpo] of [...DO_PRESIDENTE, ['GET pacote-contador/mes/2026-12/baixar', null], [`GET pacote-contador/guias/${ID}/arquivo`, null]] as [string, unknown][]) {
      chamadas.length = 0;
      const r = await pedir(rota, corpo, { 'x-teste': 'gerente', 'x-unidade-id': ID });
      if (r.status === 200) passaram.push(...chamadas);
      else expect([rota, r.status, chamadas]).toEqual([rota, 403, []]);
    }
    expect(passaram).toEqual([['mes.ver', MARINA, LOJA, { mes: '2026-12', situacao: 'falta' }], ['mes.parte', MARINA, LOJA, '2026-12', 'ponto']]);
  });

  it('a peça desligada diz que não existe; ligada, diz que existe, também ao gerente', async () => {
    const disponivel = async () => doJson((await pedir('GET pacote-contador/disponivel', null, { 'x-teste': 'gerente' })).bytes);
    expect(await disponivel()).toEqual({ disponivel: false });
    process.env.PACOTE_DO_CONTADOR = '1';
    expect(await disponivel()).toEqual({ disponivel: true });
  });

  it('a página do escritório: a sessão vai no cabeçalho, e o que não tem sessão chega sem ela; a recusa do serviço leva os mesmos cabeçalhos', async () => {
    const codigos = { codigoEmail: '482913', codigoWhatsapp: '730951' };
    const daPagina: [string, unknown, unknown[]][] = [
      ['GET', null, ['pagina.ver', ENDERECO, SESSAO]],
      ['POST /codigo', null, ['pagina.codigo', ENDERECO]],
      ['POST /abrir', { codigo: '482913' }, ['pagina.abrir', ENDERECO, { codigo: '482913' }]],
      ['POST /outro-link', null, ['pagina.pedirOutro', ENDERECO]],
      ['POST /recebi', null, ['pagina.recebi', ENDERECO, SESSAO]],
      ['POST /pergunta', CORPO, ['pagina.perguntar', ENDERECO, SESSAO, CORPO]],
      ['POST /contato', codigos, ['pessoas.confirmar', ENDERECO, codigos]],
    ];
    expect(daPagina.length + 3).toBe(DA_PAGINA.length); // e mais as duas de baixar e a de mandar
    for (const [qual, corpo, chegou] of daPagina) {
      chamadas.length = 0;
      const [metodo, fim = ''] = qual.split(' ');
      const r = await pedir(`${metodo} publico/pacote/${ENDERECO}${fim}`, corpo, { 'x-pacote-sessao': SESSAO });
      expect([qual, r.status, chamadas]).toEqual([qual, 200, [chegou]]);
      expect(Object.fromEntries(r.cabecalhos)).toMatchObject(DA_PORTA);
    }
    chamadas.length = 0;
    await pedir(`GET publico/pacote/${ENDERECO}`);
    expect(chamadas).toEqual([['pagina.ver', ENDERECO, undefined]]);

    jest.spyOn(pagina, 'ver').mockRejectedValue(linkVencido());
    const recusa = await pedir(`GET publico/pacote/${ENDERECO}`);
    expect([recusa.status, doJson(recusa.bytes).code]).toEqual([404, 'LINK_VENCIDO']);
    expect(Object.fromEntries(recusa.cabecalhos)).toMatchObject(DA_PORTA);
  });

  describe('o que o escritório manda de volta', () => {
    const PDF = Buffer.from('%PDF-1.4 guia');
    const mandar = async (arquivos: [string, Buffer][], campos: Record<string, string> = { tipo: 'guia' }, cabecalhos: Record<string, string> = { 'x-pacote-sessao': SESSAO }) => {
      const corpo = new FormData();
      for (const [k, v] of Object.entries(campos)) corpo.append(k, v);
      for (const [nome, bytes] of arquivos) corpo.append('arquivos', new Blob([new Uint8Array(bytes)]), nome);
      const r = await fetch(`http://127.0.0.1:${porta}/publico/pacote/${ENDERECO}/guias`, { method: 'POST', headers: cabecalhos, body: corpo });
      return { status: r.status, cabecalhos: Object.fromEntries(r.headers), corpo: (await r.json()) as any };
    };
    const quais = () => chamadas.map((c) => c[0]);

    it('a vez se toma antes, e os arquivos chegam com o nome inteiro, o acento e os bytes', async () => {
      const r = await mandar([['relação de dezembro.pdf', PDF], ['b.pdf', PDF]]);
      expect([r.status, quais(), chamadas[0]]).toEqual([200, ['pagina.vezDeMandar', 'pagina.mandarDeVolta'], ['pagina.vezDeMandar', ENDERECO, SESSAO]]);
      const [, endereco, sessao, campos, arquivos] = chamadas[1] as [string, string, string, Record<string, string>, { originalname: string; buffer: Buffer }[]];
      expect([endereco, sessao, { ...campos }, arquivos.map((a) => [a.originalname, a.buffer.equals(PDF)])]).toEqual([ENDERECO, SESSAO, { tipo: 'guia' }, [['relação de dezembro.pdf', true], ['b.pdf', true]]]);
      expect(r.cabecalhos).toMatchObject(DA_PORTA);
    });

    it('sem a vez, nada se lê; e o tamanho anunciado acima do limite para antes da ida ao banco', async () => {
      jest.spyOn(pagina, 'vezDeMandar').mockImplementation(async (...a) => { chamadas.push(['pagina.vezDeMandar', ...a]); throw fechou(); });
      const r = await mandar([['a.pdf', PDF]], { tipo: 'guia' }, {});
      expect([r.status, r.corpo.code, chamadas]).toEqual([403, 'SESSAO_VENCIDA', [['pagina.vezDeMandar', ENDERECO, undefined]]]);
      chamadas.length = 0;
      const grande = await mandar(Array.from({ length: 6 }, (_, i): [string, Buffer] => [`${i}.pdf`, Buffer.alloc(Math.ceil(BYTES_POR_VEZ / 6) + 1)]));
      expect([grande.status, grande.corpo, chamadas]).toEqual([413, expect.objectContaining({ code: 'ARQUIVO_GRANDE', message: 'Cada arquivo tem de ter até 10 MB, e são até 5 por vez. Nenhum chegou.' }), []]);
    });

    it('o sexto arquivo, o que passa de 10 MB e o campo a mais param no multer, com a frase da página; o de 10 MB certos passa', async () => {
      const seis = await mandar(Array.from({ length: 6 }, (_, i): [string, Buffer] => [`${i}.pdf`, PDF]));
      expect([seis.status, seis.corpo.code, seis.corpo.message]).toEqual([400, 'ENVIO_INVALIDO', 'São até 5 arquivos por vez. Nenhum chegou.']);
      const onze = await mandar([['pequeno.pdf', PDF], ['onze.pdf', Buffer.alloc(11 * 1024 * 1024)]]);
      expect([onze.status, onze.corpo.code]).toEqual([413, 'ARQUIVO_GRANDE']);
      const campos = await mandar([['a.pdf', PDF]], { tipo: 'guia', empresa: 'outra' });
      expect([campos.status, campos.corpo.code]).toEqual([400, 'ENVIO_INVALIDO']);
      expect(quais().filter((x) => x === 'pagina.mandarDeVolta')).toEqual([]);
      expect((await mandar([['dez.pdf', Buffer.alloc(BYTES_POR_ARQUIVO)]])).status).toBe(200);
      expect(quais().at(-1)).toBe('pagina.mandarDeVolta');
    });
  });

  describe('o arquivo', () => {
    const soltar = jest.fn();
    beforeEach(() => soltar.mockClear());
    const emBytes = (nome: string): Entrega => ({ baixa: { nome, mime: 'application/pdf', bytes: Buffer.from('%PDF-1.4') }, soltar });
    const emPedacos = (pedacos: AsyncIterable<Buffer>): Entrega => ({ baixa: { nome: 'pacote-de-dezembro-2026.zip', mime: 'application/zip', pedacos }, soltar });
    const comSessao = { 'x-pacote-sessao': SESSAO };
    const abrir = (caminho: string): Promise<IncomingMessage> =>
      new Promise((ok, falhou) => get({ host: '127.0.0.1', port: porta, path: `/${caminho}`, headers: comSessao, agent: false }, ok).on('error', falhou));

    it('sai com o nome, o tipo e o tamanho, e a vaga volta quando ele acaba, inteiro ou em pedaços', async () => {
      jest.spyOn(pagina, 'arquivo').mockImplementation(async (...a) => (chamadas.push(['pagina.arquivo', ...a]), emBytes('relação das notas.pdf')));
      const um = await pedir(`GET publico/pacote/${ENDERECO}/arquivos/${ID}`, null, comSessao);
      expect([um.status, um.bytes.toString(), chamadas]).toEqual([200, '%PDF-1.4', [['pagina.arquivo', ENDERECO, SESSAO, ID]]]);
      expect(Object.fromEntries(um.cabecalhos)).toMatchObject({ ...DA_PORTA, 'content-type': 'application/pdf', 'content-length': '8' });
      expect(decodeURIComponent(um.cabecalhos.get('content-disposition')!)).toContain('relação das notas.pdf');
      expect(soltar).toHaveBeenCalledTimes(1);

      const pedacos = async function* () { yield Buffer.from('PK'); yield Buffer.from('fim'); };
      jest.spyOn(pagina, 'tudo').mockImplementation(async (...a) => (chamadas.push(['pagina.tudo', ...a]), emPedacos(pedacos())));
      const tudo = await pedir(`GET publico/pacote/${ENDERECO}/tudo`, null, comSessao);
      expect([tudo.status, tudo.bytes.toString(), chamadas.at(-1), tudo.cabecalhos.get('content-type')]).toEqual([200, 'PKfim', ['pagina.tudo', ENDERECO, SESSAO], 'application/zip']);
      expect(soltar).toHaveBeenCalledTimes(2);

      jest.spyOn(meses, 'tudo').mockImplementation(async (...a) => (chamadas.push(['meses.tudo', ...a]), emPedacos(pedacos())));
      const daTela = await pedir('GET pacote-contador/mes/2026-12/baixar');
      expect([daTela.bytes.toString(), chamadas.at(-1), daTela.cabecalhos.get('cache-control')]).toEqual(['PKfim', ['meses.tudo', PAULO, '2026-12'], 'no-store']);
      expect(soltar).toHaveBeenCalledTimes(3);

      jest.spyOn(guias, 'baixar').mockImplementation(async (...a) => (chamadas.push(['guias.baixar', ...a]), emBytes('holerites.pdf')));
      const guia = await pedir(`GET pacote-contador/guias/${ID}/arquivo`);
      expect([guia.bytes.toString(), chamadas.at(-1), guia.cabecalhos.get('cache-control'), guia.cabecalhos.get('content-type')]).toEqual(['%PDF-1.4', ['guias.baixar', PAULO, ID], 'no-store', 'application/pdf']);
    });

    it('quem vai embora no meio solta a vaga, e nada mais se monta', async () => {
      let [montados, parou] = [0, false];
      const semFim = async function* () {
        try {
          for (;;) { montados++; yield Buffer.alloc(64 * 1024); await new Promise(setImmediate); }
        } finally { parou = true; }
      };
      const solta = new Promise<void>((ok) => soltar.mockImplementationOnce(ok));
      jest.spyOn(pagina, 'tudo').mockResolvedValue(emPedacos(semFim()));
      const r = await abrir(`publico/pacote/${ENDERECO}/tudo`);
      await once(r, 'data');
      r.destroy();
      await solta;
      while (!parou) await new Promise(setImmediate);
      const ate = montados;
      await new Promise((ok) => setTimeout(ok, 50));
      expect([soltar.mock.calls.length, montados]).toEqual([1, ate]);
    });

    it('quem foi embora antes de ele ficar pronto também', async () => {
      const lido = jest.fn();
      let pronto!: (e: Entrega) => void;
      const chegou = new Promise<void>((ok) => jest.spyOn(pagina, 'tudo').mockImplementation(() => (ok(), new Promise<Entrega>((e) => { pronto = e; }))));
      const pedido = get({ host: '127.0.0.1', port: porta, path: `/publico/pacote/${ENDERECO}/tudo`, headers: comSessao, agent: false });
      pedido.on('error', () => undefined);
      await chegou;
      const caiu = once(conexoes[0], 'close');
      pedido.destroy();
      await caiu;
      const solta = new Promise<void>((ok) => soltar.mockImplementationOnce(ok));
      pronto(emPedacos({ [Symbol.asyncIterator]: () => ({ next: async () => (lido(), { done: true, value: undefined }) }) }));
      await solta;
      expect([soltar.mock.calls.length, lido.mock.calls]).toEqual([1, []]);
    });

    it('a primeira leitura que falha é uma recusa com motivo; a do meio derruba a conexão, e nunca um arquivo cortado com cara de inteiro', async () => {
      const quebra = async function* (depois: number) {
        for (let i = 0; i < depois; i++) yield Buffer.alloc(64 * 1024);
        throw Object.assign(new Error('select segredo'), { code: '57P01' });
      };
      const baixar = new PacoteBaixarService(null as never, null as never, null as never);
      const log = jest.spyOn((baixar as any).log, 'error').mockImplementation(() => undefined);
      const doZip = (depois: number) => baixar.naVaga('2026-12', 'link:x', async () => ({ nome: 'x.zip', mime: 'application/zip', pedacos: quebra(depois) }));
      const tomar = jest.spyOn(baixar.vagas, 'tomar').mockReturnValue(soltar);

      jest.spyOn(pagina, 'tudo').mockImplementation(() => doZip(0));
      const r = await pedir(`GET publico/pacote/${ENDERECO}/tudo`, null, comSessao);
      expect([r.status, doJson(r.bytes)]).toEqual([503, expect.objectContaining({ code: 'NAO_BAIXOU', message: 'Não consegui montar o arquivo agora. Tente de novo daqui a pouco.' })]);
      expect([tomar.mock.calls, soltar.mock.calls.length, log.mock.calls]).toEqual([[['link:x']], 1, [['Um arquivo do pacote de 2026-12 não saiu: 57P01']]]);

      jest.spyOn(pagina, 'tudo').mockImplementation(() => doZip(2));
      await expect(pedir(`GET publico/pacote/${ENDERECO}/tudo`, null, comSessao)).rejects.toThrow();
      expect(soltar).toHaveBeenCalledTimes(2);
    });
  });
});
