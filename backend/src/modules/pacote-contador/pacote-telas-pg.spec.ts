import { Logger, Module, type CanActivate, type ExecutionContext, type INestApplication } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { AuthUser } from '../../auth/auth-user';
import { RolesGuard } from '../../auth/roles.guard';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { PIN, PIN_ERRADO, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { ModuloService } from '../modulo/modulo.service';
import { PacoteAjustesService } from './pacote-ajustes.service';
import { as, DEZEMBRO, HOJE, montarPacote, SEGREDOS, type CasaDoPacote } from './pacote-banco.teste-spec';
import { cenasDoPacote, type Pessoa } from './pacote-cena.teste-spec';
import { PacoteCorrecaoService } from './pacote-correcao.service';
import { PacoteEnvioService } from './pacote-envio.service';
import { PacoteLojaService } from './pacote-loja.service';
import { PacoteMesService } from './pacote-mes.service';
import { PacoteMesesService } from './pacote-meses.service';
import { PacotePaginaService } from './pacote-pagina.service';
import { PacotePessoasService } from './pacote-pessoas.service';
import { PacotePublicoController } from './pacote-publico.controller';
import type { Cuida, ParteId } from './pacote.partes';
import { PacoteController } from './pacote.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS QUE A TELA RECEBE: a história do pacote contada pelas duas portas de verdade, com o papel, a conferência do corpo e o Postgres no meio. Cada resposta fica
// em `frontend/roteiros/pacote-contador-respostas.json` com um nome, e é dela que saem o roteiro da tela e o `check:pacote-contador` (ERR-1919): nenhum dos dois inventa um
// formato. Fora da gravação, cada rodada confere que os campos ainda são os mesmos.
//
// Para gravar de novo, esta spec inteira com GRAVAR_RESPOSTAS=1 e TEST_PG_URL. As marcas ("versao", "marca") e os códigos mudam a cada gravação: o roteiro os lê da
// própria resposta (ERR-2058). O que cada porta faz com o que recebe está nas outras specs da pasta.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(240_000);

/** O correio de mentira troca o `fetch` de todos por um que só conhece o do e-mail: o da porta é este. */
const daRede = globalThis.fetch;
/** A sessão nasce outra a cada vez, e não é da tela: no arquivo vai uma que não abre nada. */
const SESSAO_DE_MENTIRA = 'sessao-que-nao-abre-nada';
/** Seis números que não são os do código. */
const outroCodigo = (certo: string): string => (certo === '000000' ? '111111' : '000000');

comBanco('o que a tela recebe (Postgres, pelas portas)', () => {
  const p = montarPacote('pacote_telas');
  const { q, correio } = p;
  const { sairAs, comparar } = cenasDoPacote(p);
  const doRoteiro = respostasDoRoteiro('pacote-contador-respostas.json');
  const guardas = Reflect.getMetadata(GUARDS_METADATA, PacoteController);
  const logados = new Map<string, AuthUser>();
  let app: INestApplication;
  let endereco = '';

  beforeAll(async () => {
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation(() => undefined);
    await p.subir();
    // Só o login é do teste: o papel é conferido pelo guarda de verdade.
    const login: CanActivate = {
      canActivate: (ctx: ExecutionContext) => {
        const r = ctx.switchToHttp().getRequest();
        r.user = logados.get(r.headers['x-teste']);
        return !!r.user;
      },
    };
    Reflect.defineMetadata(GUARDS_METADATA, [login, RolesGuard], PacoteController);
    const usar = (provide: unknown, useValue: unknown) => ({ provide: provide as string, useValue });
    @Module({
      controllers: [PacoteController, PacotePublicoController],
      providers: [
        usar(PacoteMesService, p.mes), usar(PacoteEnvioService, p.envio), usar(PacoteCorrecaoService, p.correcao), usar(PacoteLojaService, p.loja),
        usar(PacoteMesesService, p.meses), usar(PacotePaginaService, p.pagina), usar(PacoteAjustesService, p.ajustes), usar(PacotePessoasService, p.pessoas),
      ],
    })
    class SoAsPortas {}
    app = await NestFactory.create(SoAsPortas, { logger: false });
    await app.listen(0, '127.0.0.1');
    endereco = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    Reflect.defineMetadata(GUARDS_METADATA, guardas, PacoteController);
    await app?.close();
    await p.descer();
    jest.restoreAllMocks();
  });
  afterEach(() => p.irPara(HOJE));

  type Como = { corpo?: unknown; sessao?: string };
  const pedir = async (u: AuthUser | null, rota: string, { corpo, sessao }: Como = {}): Promise<{ status: number; corpo: any }> => {
    if (u) logados.set(u.colaboradorId, u);
    const [method, caminho] = rota.split(' ');
    const r = await daRede(`${endereco}/${u ? 'pacote-contador' : 'publico/pacote'}/${caminho}`, {
      method,
      headers: { ...(u ? { 'x-teste': u.colaboradorId } : {}), ...(sessao ? { 'x-pacote-sessao': sessao } : {}), ...(corpo === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
    });
    return { status: r.status, corpo: JSON.parse(await r.text()) };
  };
  /** A porta respondeu que sim, e a resposta fica guardada com este nome (sem nome, ela só leva a história adiante). */
  const certo = async (nome: string | null, u: AuthUser | null, rota: string, como: Como = {}): Promise<any> => {
    const { status, corpo } = await pedir(u, rota, como);
    expect([nome ?? rota, status, corpo?.code ?? null]).toEqual([nome ?? rota, 200, null]);
    if (nome) doRoteiro(nome, 'sessao' in corpo ? { ...corpo, sessao: SESSAO_DE_MENTIRA } : corpo);
    return corpo;
  };
  /** A porta recusou: a tela decide pelo código do HTTP, pelo `code` e pelo que vem em `details`. */
  const recusa = async (nome: string, code: string, u: AuthUser | null, rota: string, como: Como = {}): Promise<any> => {
    const { status, corpo } = await pedir(u, rota, como);
    expect([nome, status >= 400, corpo?.code]).toEqual([nome, true, code]);
    doRoteiro(nome, { status, corpo });
    return corpo;
  };
  /** Várias leituras do mesmo tipo, cada uma com a chave dela. */
  const varias = async (nome: string, u: AuthUser, quais: readonly (readonly [chave: string, rota: string])[]): Promise<Record<string, any>> => {
    const lidas: Record<string, any> = {};
    for (const [chave, rota] of quais) lidas[chave] = await certo(null, u, rota);
    doRoteiro(nome, lidas);
    return lidas;
  };
  const asPartes = (nome: string, u: AuthUser, doMes: any, mes = DEZEMBRO) => varias(nome, u, doMes.partes.map((x: any) => [x.id, `GET mes/${mes}/partes/${x.id}`]));

  /** A empresa do desenho: a Sofia é a presidente, e a Marina, a gerente da Loja Centro. */
  const empresa = async (): Promise<{ casa: CasaDoPacote; sofia: AuthUser; marina: AuthUser }> => {
    const casa = await p.novaEmpresa();
    await q(`update empresa set nome = 'Burger da Praça' where id = $1`, [casa.t]);
    await q(`update colaborador set nome = 'Sofia Prado' where id = $1`, [casa.paulo.colaboradorId]);
    const marina = await casa.pessoa('Marina Alves', 'gerente', false, { ver_valores: true });
    return { casa, sofia: { ...casa.paulo, nome: 'Sofia Prado' } as AuthUser, marina: { ...marina, unidadeId: casa.centro } as AuthUser };
  };
  /** Uma pessoa do escritório, pela porta: ela entra com o PIN e digita os dois códigos. O número leva o "55" que o cadastro põe. */
  const escolher = async (u: AuthUser, nome: string, cuida: Cuida, final: string, guardarComo: string | null = null): Promise<Pessoa> => {
    const [email, whatsapp] = [`${nome.split(' ')[0].toLowerCase()}@contabilhorizonte.exemplo`, `21 5555-01${final}`];
    const { pessoa } = await certo(guardarComo, u, 'POST pessoas', { corpo: { chave: randomUUID(), nome, cuida, email, whatsapp, pin: PIN } });
    const numero = `5521555501${final}`;
    await certo(null, null, `POST ${correio.enderecoPara(email)}/contato`, { corpo: correio.codigosPara(email, numero) });
    return { id: pessoa.id, email, whatsapp: numero, endereco: '' };
  };
  const mandar = async (u: AuthUser, mes: string, guardarComo: string | null = null): Promise<any> => {
    const { envio } = await certo(null, u, `GET mes?mes=${mes}`);
    return certo(guardarComo, u, `POST mes/${mes}/mandar`, { corpo: { chave: randomUUID(), versao: envio.versao, pin: PIN, ...(envio.digite ? { confirmacao: envio.digite } : {}) } });
  };
  /** Entre um código e outro passa um minuto, e aqui o relógio está parado. */
  const passouUmMinuto = (casa: CasaDoPacote) => q(`update pacote_envio set codigo_pedido_em = codigo_pedido_em - interval '61 seconds' where tenant_id = $1`, [casa.t]);
  /** Pede o código e abre a página. */
  const abrir = async (casa: CasaDoPacote, x: Pessoa, guardarComo: string | null = null): Promise<any> => {
    await passouUmMinuto(casa);
    await certo(null, null, `POST ${x.endereco}/codigo`);
    return certo(guardarComo, null, `POST ${x.endereco}/abrir`, { corpo: { codigo: correio.codigoPara(x.whatsapp) } });
  };

  it('a primeira vez: o formulário, o contador que já está no cadastro e a página em que o contato se confere', async () => {
    const { casa, sofia, marina } = await empresa();
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    await certo('porta', marina, 'GET disponivel');
    await certo('mês · primeira vez', sofia, 'GET mes');
    await certo('mês · primeira vez · gerente', marina, 'GET mes');
    await certo('meses · antes do primeiro', sofia, 'GET meses');
    await certo('ajustes · sem ninguém', sofia, 'GET ajustes');

    // O contador do ponto já está no cadastro, sem o e-mail.
    await casa.contador('Rita Moraes', null);
    const { primeiraVez } = await certo('mês · primeira vez · do cadastro', sofia, 'GET mes');
    await certo('ajustes · do cadastro', sofia, 'GET ajustes');
    const dela = { cuida: 'tudo', email: 'rita@contabilhorizonte.exemplo', cadastro: primeiraVez.sugestao.marca };
    await recusa('recusa · PIN errado', 'PIN_ERRADO', sofia, 'POST pessoas', { corpo: { ...dela, chave: randomUUID(), pin: PIN_ERRADO } });
    await recusa('recusa · o cadastro mudou', 'MUDOU', sofia, 'POST pessoas', { corpo: { ...dela, chave: randomUUID(), cadastro: '0123456789ab', pin: PIN } });
    await certo('feito · pessoa do cadastro', sofia, 'POST pessoas', { corpo: { ...dela, chave: randomUUID(), pin: PIN } });

    // Ninguém conferido ainda: a tela mostra as partes e diz por que o pacote não sai.
    await certo('mês · ninguém conferido', sofia, 'GET mes');
    await certo('ajustes · esperando os códigos', sofia, 'GET ajustes');
    const pagina = correio.enderecoPara(dela.email);
    const codigos = correio.codigosPara(dela.email, correio.whatsapps.at(-1)!.numero);
    await certo('página · contato', null, `GET ${pagina}`);
    await recusa('recusa · códigos do contato', 'CODIGO_ERRADO', null, `POST ${pagina}/contato`, { corpo: { ...codigos, codigoEmail: outroCodigo(codigos.codigoEmail) } });
    await certo('feito · contato conferido', null, `POST ${pagina}/contato`, { corpo: codigos });
    await recusa('recusa · link vencido', 'LINK_VENCIDO', null, `GET ${'A'.repeat(32)}`);
  });

  it('dezembro inteiro: o que falta, o envio com o PIN, a página do escritório, a pergunta, a cobrança e a correção', async () => {
    const { casa, sofia, marina } = await empresa();
    const { helena } = await p.semearDezembro(casa);
    const rita = await escolher(sofia, 'Rita Moraes', 'fiscal', '42', 'feito · pessoa nova');
    const paulo = await escolher(sofia, 'Paulo Siqueira', 'folha', '87');

    // ─── Antes do envio ───
    const comFalta = await certo('mês · com falta', sofia, 'GET mes');
    await varias('filtros do mês', sofia, ['situacao=falta', 'situacao=pronta', 'busca=notas', 'busca=nada+com+isto', 'lado=folha', 'situacao=falta&lado=fiscal', 'busca=ponto&lado=fiscal'].map((x) => [x, `GET mes?${x}`]));
    await asPartes('partes · com falta', sofia, comFalta);
    await certo('sem nota · com falta', sofia, `GET mes/${DEZEMBRO}/sem-nota`);
    await varias('como vê · com falta', sofia, [rita, paulo].map((x) => [x.id === rita.id ? 'rita' : 'paulo', `GET mes/${DEZEMBRO}/contador/${x.id}`]));
    const daMarina = await certo('gerente · com falta', marina, 'GET mes');
    await varias('filtros do gerente', marina, ['situacao=falta', 'busca=ponto', 'busca=nada+com+isto'].map((x) => [x, `GET mes?${x}`]));
    await asPartes('gerente · partes com falta', marina, daMarina);

    await certo('feito · pedido à gerência', sofia, `POST mes/${DEZEMBRO}/pedir`, { corpo: { chave: randomUUID() } });
    await certo('mês · pedido à gerência', sofia, 'GET mes');
    await certo('gerente · com o pedido', marina, 'GET mes');

    const toque = { chave: randomUUID(), versao: comFalta.envio.versao, pin: PIN, confirmacao: comFalta.envio.digite };
    const total = comFalta.envio.quantas;
    await recusa('recusa · número diferente', 'NUMERO_DIFERENTE', sofia, `POST mes/${DEZEMBRO}/mandar`, { corpo: { ...toque, confirmacao: `enviar ${total + 1}` } });
    const venda = await casa.noBalcao(casa.norte, '2026-12-30', '12:00', 5, 'dinheiro');
    await recusa('recusa · o mês mudou', 'MUDOU', sofia, `POST mes/${DEZEMBRO}/mandar`, { corpo: toque });
    await q('delete from comanda where id = $1', [venda]);
    correio.limpar();
    await certo('feito · mandado', sofia, `POST mes/${DEZEMBRO}/mandar`, { corpo: toque });
    for (const x of [rita, paulo]) x.endereco = correio.enderecoPara(x.email);
    await recusa('recusa · já mandado', 'JA_MANDADO', sofia, `POST mes/${DEZEMBRO}/mandar`, { corpo: { ...toque, chave: randomUUID() } });

    // ─── Mandado: a página de cada um ───
    const mandado = await certo('mês · mandado', sofia, 'GET mes');
    await asPartes('partes · mandadas', sofia, mandado);
    await varias('como vê · mandado', sofia, [rita, paulo].map((x) => [x.id === rita.id ? 'rita' : 'paulo', `GET mes/${DEZEMBRO}/contador/${x.id}`]));
    await certo('sem nota · mandado', sofia, `GET mes/${DEZEMBRO}/sem-nota`);
    await certo('gerente · mandado', marina, 'GET mes');
    await certo('página · código', null, `GET ${rita.endereco}`);
    await certo('página · código a caminho', null, `POST ${rita.endereco}/codigo`);
    await recusa('recusa · outro código cedo', 'ESPERE', null, `POST ${rita.endereco}/codigo`);
    await recusa('recusa · código errado', 'CODIGO_ERRADO', null, `POST ${rita.endereco}/abrir`, { corpo: { codigo: outroCodigo(correio.codigoPara(rita.whatsapp)) } });
    const daRita = await abrir(casa, rita, 'página · aberta');
    await certo('página · de volta', null, `GET ${rita.endereco}`, { sessao: daRita.sessao });
    const doPaulo = await abrir(casa, paulo, 'página · aberta · folha');

    await certo('página · pergunta', null, `POST ${rita.endereco}/pergunta`, { sessao: daRita.sessao, corpo: { chave: randomUUID(), texto: 'Falta a nota 1.204 do atacado?' } });
    const comPergunta = await certo('mês · com pergunta', sofia, 'GET mes');
    const [pergunta] = comPergunta.perguntas;
    await certo('feito · resposta', sofia, `POST mes/${DEZEMBRO}/perguntas/${pergunta.id}/responder`, { corpo: { versao: pergunta.versao, texto: 'Está na relação das notas de compra, na segunda folha.' } });
    await recusa('recusa · a pergunta mudou', 'MUDOU', sofia, `POST mes/${DEZEMBRO}/perguntas/${pergunta.id}/responder`, { corpo: { versao: pergunta.versao, texto: 'Outra resposta.' } });
    await certo('página · respondida', null, `GET ${rita.endereco}`, { sessao: daRita.sessao });
    await certo('página · recebi', null, `POST ${rita.endereco}/recebi`, { sessao: daRita.sessao });

    const doMandado = (m: any, x: Pessoa) => m.mandado.pessoas.find((y: any) => y.id === x.id);
    const { cobrar, outro } = doMandado(await certo('mês · falta um confirmar', sofia, 'GET mes'), paulo);
    await certo('feito · cobrança', sofia, `POST mes/${DEZEMBRO}/cobrar`, { corpo: { chave: randomUUID(), pessoaId: paulo.id, texto: cobrar.texto } });
    await certo('mês · cobrado hoje', sofia, 'GET mes');
    const antigo = paulo.endereco;
    correio.limpar();
    await certo('feito · outro link', sofia, `POST mes/${DEZEMBRO}/link`, { corpo: { chave: randomUUID(), pessoaId: paulo.id, partes: outro.partes } });
    paulo.endereco = correio.enderecoPara(paulo.email);
    await certo('página · trocado', null, `GET ${antigo}`);
    await recusa('recusa · sessão vencida', 'SESSAO_VENCIDA', null, `POST ${antigo}/recebi`, { sessao: doPaulo.sessao });
    await certo(null, null, `POST ${paulo.endereco}/recebi`, { sessao: (await abrir(casa, paulo)).sessao });
    const recebido = await certo('mês · recebido', sofia, 'GET mes');
    await asPartes('partes · recebidas', sofia, recebido);

    // ─── O ponto mudou depois ───
    await casa.bateu(helena, casa.centro, '2026-12-03', [['23:00', 'saida']]);
    await sairAs({ helena }, '2026-12-01', '23:30');
    await comparar({ casa });
    const mudou = await certo('mês · mudou depois', sofia, 'GET mes');
    await varias('partes · mudou depois', sofia, [['ponto', `GET mes/${DEZEMBRO}/partes/ponto`]]);
    await certo('gerente · mudou depois', marina, 'GET mes');
    await varias('gerente · partes mudou depois', marina, [['ponto', `GET mes/${DEZEMBRO}/partes/ponto`]]);
    await varias('meses · mudou depois', sofia, [['todos', 'GET meses']]);
    correio.limpar();
    await certo('feito · correção', sofia, `POST mes/${DEZEMBRO}/correcao`, { corpo: { chave: randomUUID(), versao: mudou.correcao.versao, pin: PIN } });
    paulo.endereco = correio.enderecoPara(paulo.email);
    await certo('mês · correção mandada', sofia, 'GET mes');
    await varias('partes · correção mandada', sofia, [['ponto', `GET mes/${DEZEMBRO}/partes/ponto`]]);
    const comCorrecao = await abrir(casa, paulo, 'página · com a correção');
    await certo('página · recebi a correção', null, `POST ${paulo.endereco}/recebi`, { sessao: comCorrecao.sessao });
    await certo('mês por dentro · com correção', sofia, `GET meses/${DEZEMBRO}`);

    // ─── Os ajustes e quem recebe ───
    const ajustes = await certo('ajustes', sofia, 'GET ajustes');
    const { versao } = ajustes.ajustes;
    await certo('feito · ajustes', sofia, 'PATCH ajustes', { corpo: { versao, validade: 3, cobranca: '5' } });
    await recusa('recusa · os ajustes mudaram', 'MUDOU', sofia, 'PATCH ajustes', { corpo: { versao, extrato: false } });
    await certo('ajustes · depois de mudar', sofia, 'GET ajustes');
    const [r] = ajustes.pessoas;
    await recusa('recusa · e-mail repetido', 'EMAIL_REPETIDO', sofia, 'POST pessoas', { corpo: { chave: randomUUID(), nome: 'Ivo Braga', cuida: 'tudo', email: paulo.email, whatsapp: '21 5555-0177', pin: PIN } });
    const corrigido = await certo('feito · nome corrigido', sofia, `PATCH pessoas/${r.id}`, { corpo: { versao: r.versao, nome: 'Rita Moraes Lima' } });
    await recusa('recusa · a pessoa mudou', 'MUDOU', sofia, `PATCH pessoas/${r.id}`, { corpo: { versao: r.versao, nome: 'Rita M. Lima' } });
    const trocado = await certo('feito · contato trocado', sofia, `PATCH pessoas/${r.id}`, { corpo: { versao: corrigido.pessoa.versao, email: 'rita.lima@contabilhorizonte.exemplo', whatsapp: '21 5555-0143', pin: PIN } });
    await q(`update pacote_contato set criado_em = criado_em - interval '61 seconds' where tenant_id = $1`, [casa.t]);
    await certo('feito · códigos de novo', sofia, `POST pessoas/${r.id}/codigos`, { corpo: { versao: trocado.pessoa.versao } });
    await certo('feito · pessoa tirada', sofia, `POST pessoas/${r.id}/remover`, { corpo: { versao: (await certo(null, sofia, 'GET ajustes')).pessoas.find((x: any) => x.id === r.id).versao } });
  });

  it('o link que parou, o que venceu e o código que não saiu; e quem entrou na lista depois do envio', async () => {
    const { casa, sofia } = await empresa();
    const [rita, paulo] = [await escolher(sofia, 'Rita Moraes', 'fiscal', '42'), await escolher(sofia, 'Paulo Siqueira', 'folha', '87')];
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    await mandar(sofia, DEZEMBRO);
    for (const x of [rita, paulo]) x.endereco = correio.enderecoPara(x.email);

    // Fora das 24 horas do WhatsApp oficial o código não sai: a página dá o "oi" pronto.
    await casa.peloOficial();
    await q(`update cardapio_config set wa_cloud_numero = '+55 21 5555-0100' where tenant_id = $1`, [casa.t]);
    await certo('página · o código não saiu', null, `POST ${paulo.endereco}/codigo`);
    await casa.por('whatsapp_mensagem', { telefone: paulo.whatsapp, direcao: 'entrada', texto: 'oi' });
    await certo(null, null, `POST ${paulo.endereco}/codigo`);
    const errado = { corpo: { codigo: outroCodigo(correio.codigoPara(paulo.whatsapp)) } };
    for (let i = 0; i < 4; i++) await pedir(null, `POST ${paulo.endereco}/abrir`, errado);
    await recusa('recusa · o código parou o link', 'CODIGO_PARADO', null, `POST ${paulo.endereco}/abrir`, errado);
    await certo('página · parou', null, `GET ${paulo.endereco}`);

    await q('update pacote_envio set aberturas = 10 where tenant_id = $1 and pessoa_id = $2', [casa.t, rita.id]);
    await certo('página · esgotou', null, `GET ${rita.endereco}`);
    await q(`update pacote_envio set vence_em = clock_timestamp() - interval '1 second' where tenant_id = $1 and pessoa_id = $2`, [casa.t, rita.id]);
    await certo('página · venceu', null, `GET ${rita.endereco}`);
    await certo('feito · pediu outro link', null, `POST ${rita.endereco}/outro-link`);
    await certo('página · venceu, já pediu', null, `GET ${rita.endereco}`);
    await casa.recebe('Ivo Braga', 'tudo', as('2027-01-04', '08:00'));
    const [ivo] = (await certo('mês · com avisos', sofia, 'GET mes')).mandado.faltaMandar;
    await certo('feito · mandado a quem faltava', sofia, `POST mes/${DEZEMBRO}/link`, { corpo: { chave: randomUUID(), pessoaId: ivo.id, partes: ivo.partes, pin: PIN } });
    await certo('mês · mandado a quem faltava', sofia, 'GET mes');

    // O código do contato novo também não sai fora das 24 horas: a página dela dá o "oi", e os ajustes dizem por quê.
    const nara = { nome: 'Nara Lopes', cuida: 'folha', email: 'nara@contabilhorizonte.exemplo', whatsapp: '21 5555-0166' };
    await certo(null, sofia, 'POST pessoas', { corpo: { chave: randomUUID(), ...nara, pin: PIN } });
    await certo('página · contato sem o código', null, `GET ${correio.enderecoPara(nara.email)}`);
    await certo('ajustes · o código não saiu', sofia, 'GET ajustes');
  });

  it('os meses mandados, com o pacote de dezembro pronto e sem nada faltando', async () => {
    const { casa, sofia, marina } = await empresa();
    const tarde = await casa.por('turno', { unidade_id: casa.centro, nome: 'Tarde', hora_inicio: '16:00', hora_fim: '22:00' });
    const helena = await casa.daEquipe('Helena Castro', casa.centro, 'Atendente');
    const trabalhou = async (dia: string) => {
      for (const pessoa of [helena, marina.colaboradorId]) {
        await casa.naEscala(pessoa, casa.centro, tarde, dia);
        await casa.bateu(pessoa, casa.centro, dia, [['16:00', 'entrada'], ['22:00', 'saida']]);
      }
    };
    await casa.por('fiscal_config', { unidade_id: casa.centro, ativo: true, ambiente: '1', uf: 'SP', crt: 1, cnpj: '11444777000161' });
    let numero = 200;
    const vendeu = async (dia: string, reais: number) => casa.nota(await casa.noBalcao(casa.centro, dia, '12:00', reais, 'dinheiro'), ++numero, reais, as(dia, '12:01'));
    for (const dia of ['2026-10-10', '2026-11-10', '2026-12-10']) await vendeu(dia, 480);
    for (const dia of ['2026-10-20', '2026-11-20', '2026-12-21', '2026-12-22']) await trabalhou(dia);
    await casa.extrato(casa.centro, '4821', '2026-10-01', '2026-12-31');
    await casa.extrato(casa.norte, '7730', '2026-10-01', '2026-12-31');
    await q(`update colaborador set jornada_tipo = '5x2' where id = $1`, [marina.colaboradorId]);
    for (const loja of [casa.centro, casa.norte]) {
      const farinha = await casa.por('item_estoque', { nome: 'Farinha de trigo', unidade_medida: 'kg', unidade_id: loja });
      const contagem = await casa.por('contagem_execucao', { lista_id: await casa.por('contagem_lista', { nome: 'Contagem do ano', unidade_id: loja }), data: '2026-12-31', status: 'concluida', concluida_em: as('2026-12-31', '23:00') });
      await casa.por('contagem_item', { execucao_id: contagem, item_id: farinha, saldo_sistema: 10, contado: 10, contado_em: as('2026-12-31', '22:50') });
      await q(`insert into estoque_snapshot (tenant_id, unidade_id, item_id, data, saldo, custo_medio) values ($1, $2, $3, '2026-12-31', 10, 5)`, [casa.t, loja, farinha]);
    }

    // Outubro foi e os dois confirmaram. Novembro foi, o ponto mudou depois, e falta um confirmar a correção.
    await p.irPara('2026-11-03');
    const quem = [await escolher(sofia, 'Rita Moraes', 'fiscal', '42'), await escolher(sofia, 'Paulo Siqueira', 'folha', '87')];
    const foi = async (mes: string) => {
      correio.limpar();
      await mandar(sofia, mes);
      for (const x of quem) {
        x.endereco = correio.enderecoPara(x.email);
        await certo(null, null, `POST ${x.endereco}/recebi`, { sessao: (await abrir(casa, x)).sessao });
      }
    };
    await foi('2026-10');
    await p.irPara('2026-12-02');
    await foi('2026-11');
    await p.irPara('2026-12-04');
    await sairAs({ helena }, '2026-11-20', '23:00');
    await comparar({ casa }, '2026-11');
    const { correcao } = await certo(null, sofia, 'GET mes?mes=2026-11');
    await certo(null, sofia, 'POST mes/2026-11/correcao', { corpo: { chave: randomUUID(), versao: correcao.versao, pin: PIN } });

    await p.irPara(HOJE);
    const pronto = await certo('mês · pronto', sofia, 'GET mes');
    expect([pronto.situacao, pronto.partes.filter((x: any) => x.situacao === 'falta').map((x: any) => [x.id, x.porque])]).toEqual(['pronto', []]);
    await certo('gerente · pronto', marina, 'GET mes');
    await asPartes('partes · prontas', sofia, pronto);
    await varias('como vê · pronto', sofia, quem.map((x, i) => [i ? 'paulo' : 'rita', `GET mes/${DEZEMBRO}/contador/${x.id}`]));
    await varias('meses', sofia, ['todos', 'a_mandar', 'esperando', 'recebido', 'com_correcao'].map((x) => [x, x === 'todos' ? 'GET meses' : `GET meses?situacao=${x}`]));
    await varias('meses por dentro', sofia, ['2026-10', '2026-11'].map((x) => [x, `GET meses/${x}`]));
    await certo('mês · novembro, já mandado', sofia, 'GET mes?mes=2026-11');
    await certo('feito · mandado sem o número', sofia, `POST mes/${DEZEMBRO}/mandar`, { corpo: { chave: randomUUID(), versao: pronto.envio.versao, pin: PIN } });
    await certo('mês · mandado sem o número', sofia, 'GET mes');
  });

  it('o item do menu é só do gerente que não chega ao pacote por Contas a pagar, e só com a peça ligada', async () => {
    const { sofia, marina } = await empresa();
    const marcas = (u: unknown) => new ModuloService(p.db, p.auditoria).meus(u as AuthUser);
    const comFinanceiro = { ...marina, permissoes: { ...marina.permissoes, financeiro: true } };
    const lidas = await Promise.all([sofia, marina, comFinanceiro, { ...marina, categoria: 'supervisao' }].map(marcas));
    expect(lidas.map((m) => m.pacote_contador)).toEqual([undefined, true, undefined, undefined]);
    delete process.env.PACOTE_DO_CONTADOR;
    try {
      expect(Object.keys(await marcas(marina))).not.toContain('pacote_contador');
    } finally {
      process.env.PACOTE_DO_CONTADOR = '1';
    }
  });

  it('nada do que a tela recebe leva o motivo de um afastamento, de uma saída ou de um cancelamento, nem o endereço de um link', async () => {
    const { casa, sofia, marina } = await empresa();
    await p.semearDezembro(casa, '11444777000161');
    await escolher(sofia, 'Rita Moraes', 'tudo', '42');
    correio.limpar();
    const partes: ParteId[] = (await certo(null, sofia, 'GET mes')).partes.map((x: any) => x.id);
    const antes = await Promise.all([pedir(sofia, 'GET mes'), pedir(marina, 'GET mes'), ...partes.map((x) => pedir(sofia, `GET mes/${DEZEMBRO}/partes/${x}`))]);
    await mandar(sofia, DEZEMBRO);
    const link = correio.enderecoPara('rita@contabilhorizonte.exemplo');
    const depois = await Promise.all([pedir(sofia, 'GET mes'), pedir(sofia, 'GET meses'), pedir(sofia, `GET meses/${DEZEMBRO}`), pedir(null, `GET ${link}`), pedir(marina, 'GET mes')]);
    const tudo = JSON.stringify([antes, depois]);
    for (const segredo of [...Object.values(SEGREDOS), link, PIN]) expect([segredo.length, tudo.includes(segredo)]).toEqual([segredo.length, false]);
  });
});
