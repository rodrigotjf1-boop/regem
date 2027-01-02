import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { AuthUser } from '../../../auth/auth-user';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { esquecerAparelhos } from '../../../auth/sessao-do-app-do-mister';
import { tokenAbreOTempoReal } from '../../../auth/sessao-do-ponto';

import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import { type BancoDaNuvem, bancoDaNuvem } from '../../dados-da-loja/banco-da-nuvem.teste-spec';
import { desligarVinculo } from '../mister-desligar';
import { MisterAgenteService } from '../mister-agente.service';
import { MisterConversaTelaService } from '../mister-conversa-tela.service';
import { MisterEntradaService } from '../mister-entrada.service';
import { MisterFilaService } from '../mister-fila.service';
import { FalhaDoEnvioDoMister, MisterNumeroService } from '../mister-numero.service';
import { MisterVinculoSegurancaService } from '../mister-vinculo-seguranca.service';
import { abrirABancada, type Bancada, type CasaDeTeste } from '../quadro/bancada.teste-spec';
import { DRIZZLE } from '../../../db/drizzle.module';
import { AppMisterCelularesService } from './app-mister-celulares.service';
import { AppMisterConsoleService } from './app-mister-console';
import { AppMisterEntradaService } from './app-mister-entrada.service';
import { SoDoAppDoMisterGuard } from './app-mister.controller';
import { FRASE_DA_ENTRADA, oQueOCelularAssina } from './app-mister.regras';
import { AppMisterService } from './app-mister.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O APLICATIVO DO MISTER com o Postgres de verdade e o aplicativo da nuvem inteiro (mig 674): a entrada pelo número, o código no WhatsApp, a chave do
// celular, a sessão que só abre as rotas dele, e o que ela mostra. O WhatsApp é de mentira: nada sai. Tudo inventado.

jest.setTimeout(60_000);
const descrever = process.env.TEST_PG_URL ? describe : describe.skip;
if (!process.env.TEST_PG_URL) console.warn('app-mister-pg.spec: sem TEST_PG_URL — PULADO');

interface Celular {
  privada: KeyObject;
  publica: string;
}
const novoCelular = (): Celular => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { privada: privateKey, publica: (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64') };
};
const ANDROID = { nome: 'Galaxy de teste', sistema: 'android', versao: '1.0.0+1' };
const assinar = (c: Celular, aparelhoId: string, desafio: string): string => sign('sha256', Buffer.from(oQueOCelularAssina(aparelhoId, desafio)), c.privada).toString('base64');

let sequencia = 10_000_000 + Math.floor(Math.random() * 80_000_000);
/** O número como a pessoa digita e como o WhatsApp o escreve. */
const novoNumero = () => {
  const fim = String(sequencia++).padStart(8, '0');
  return { digitado: `(21) 9${fim.slice(0, 4)}-${fim.slice(4)}`, noWhatsapp: `55219${fim}`, chave: `219${fim}` };
};

const recusado = async (p: Promise<unknown>): Promise<{ status: number; code?: string; restam?: number; message: string }> => {
  try {
    await p;
  } catch (e: any) {
    if (!(e instanceof HttpException)) throw e;
    const r: any = e.getResponse();
    return { status: e.getStatus(), code: r.code, restam: r.restam, message: r.message };
  }
  throw new Error('devia recusar');
};

descrever('o aplicativo do Mister (Postgres)', () => {
  let banco: BancoDaNuvem;
  let b: Bancada;
  let entrada: AppMisterEntradaService;
  let app: AppMisterService;
  let numero: MisterNumeroService;
  let mandadas: { para: string; texto: string }[];
  let peloModelo: { para: string; codigo: string }[];
  let modeloAprovado = false;
  let noAr = true;
  const antes = process.env.APP_DO_MISTER;
  // As respostas que as telas do Regem leem (`frontend/roteiros/app-do-mister.mjs`). Para gravar de novo: GRAVAR_RESPOSTAS=1.
  const doRoteiro = respostasDoRoteiro('app-do-mister-respostas.json');
  // E as que o aplicativo lê: o teste dele (`app-mister/test/respostas_do_servidor_test.dart`) monta cada tela com elas (ERR-1919).
  const doApp = respostasDoRoteiro('../../app-mister/test/apoio/respostas-do-servidor.json');

  beforeAll(async () => {
    banco = await bancoDaNuvem('appmister');
    process.env.APP_DO_MISTER = '1';
    b = await abrirABancada(banco.url, { conexoes: 4 });
    entrada = b.peca(AppMisterEntradaService);
    app = b.peca(AppMisterService);
    numero = b.peca(MisterNumeroService);
    entrada.onModuleInit();
    const lido = { provedor: 'oficial', situacao: 'conectado', numero: '+55 21 5555-0100', phoneId: 'telefone-de-teste', wabaId: null };
    jest.spyOn(numero, 'ler').mockImplementation(async () => ({ ...lido, ligado: noAr }) as any);
    jest.spyOn(numero, 'enviar').mockImplementation(async (para: string, r: any) => {
      mandadas.push({ para, texto: r.texto });
      return { wamid: null } as any;
    });
    jest.spyOn(numero, 'enviarCodigoPeloModelo').mockImplementation(async (para: string, codigo: string) => {
      if (!modeloAprovado) throw new FalhaDoEnvioDoMister('modelo_nao_aprovado');
      peloModelo.push({ para, codigo });
      return { wamid: null };
    });
  }, 420_000);
  afterAll(async () => {
    jest.restoreAllMocks();
    await b?.fechar();
    await banco?.fechar();
    if (antes === undefined) delete process.env.APP_DO_MISTER;
    else process.env.APP_DO_MISTER = antes;
  }, 60_000);
  beforeEach(() => {
    mandadas = [];
    peloModelo = [];
    modeloAprovado = false;
    noAr = true;
    esquecerAparelhos();
  });

  // ── as peças da prova ──

  const ligar = (u: AuthUser, tel: string, o: { janela?: boolean; ligadoHaDias?: number } = {}) =>
    b.q(
      `insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em)
       values ($1, $2, $3, clock_timestamp() - make_interval(days => $4), case when $5 then clock_timestamp() else clock_timestamp() - interval '30 hours' end)`,
      [u.tenantId, u.colaboradorId, tel, o.ligadoHaDias ?? 1, o.janela ?? true],
    );
  const liberar = (T: string, sim = true) =>
    b.q(`insert into app_mister_empresa (tenant_id, liberado, liberado_em) values ($1, $2, now()) on conflict (tenant_id) do update set liberado = excluded.liberado`, [T, sim]);
  const casa = async (lojas = 1, o: { janela?: boolean } = {}): Promise<CasaDeTeste & { tel: ReturnType<typeof novoNumero> }> => {
    const c = await b.novaCasa(lojas);
    const tel = novoNumero();
    await ligar(c.presidente, tel.noWhatsapp, o);
    await liberar(c.tenantId);
    return { ...c, tel };
  };
  const pedidoNoBanco = async (id: string) => (await b.q(`select * from app_mister_codigo where id = $1`, [id]))[0];
  /** O pedido sai sem esperar a resposta: a prova espera a situação mudar. */
  const ateSair = async (id: string) => {
    for (let i = 0; i < 200; i++) {
      const p = await pedidoNoBanco(id);
      if (p.situacao !== 'pedido') {
        // A situação muda antes do envio: espera a mensagem também.
        if (p.situacao !== 'enviado' || mandadas.length || peloModelo.length) return p;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('o código não saiu');
  };
  const codigoDa = (texto: string): string => /\*(\d{6})\*/.exec(texto)![1];
  const pedir = async (tel: string): Promise<{ pedido: string; codigo: string }> => {
    mandadas = [];
    const { pedido } = await entrada.entrar({ telefone: tel });
    await ateSair(pedido);
    return { pedido, codigo: codigoDa(mandadas[0].texto) };
  };
  const entrar = async (tel: string, celular = novoCelular()) => {
    const { pedido, codigo } = await pedir(tel);
    const r = await entrada.codigo({ pedido, codigo, chavePublica: celular.publica, aparelho: ANDROID });
    return { celular, empresas: r.empresas, id: r.empresas[0]?.aparelhoId };
  };
  const sessao = async (celular: Celular, id: string) => {
    const { desafio } = await entrada.desafio({ aparelhoId: id });
    return entrada.sessao({ aparelhoId: id, desafio, assinatura: assinar(celular, id, desafio) });
  };
  const passar = async (token: string, caminho: string): Promise<AuthUser> => {
    const req: any = { method: 'GET', originalUrl: caminho, headers: { authorization: `Bearer ${token}` } };
    await new JwtAuthGuard(b.peca(JwtService), b.peca(DRIZZLE as any)).canActivate({ switchToHttp: () => ({ getRequest: () => req }) } as any);
    return req.user;
  };
  const noApp = (u: AuthUser, id: string): AuthUser => ({ ...u, celularDoMister: id });
  const vender = (c: CasaDeTeste, loja: string, total: number, quando: Date) =>
    b.q(
      `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em) values ($1, $2, 'fechada', $3, 'dinheiro', $4::timestamptz - interval '10 minutes', $4::timestamptz)`,
      [c.tenantId, loja, total, quando.toISOString()],
    );

  // ── a migration ──

  it('a 674 roda de novo sem mexer no que já existe, e a conferência dela vem inteira certa', async () => {
    const texto = readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'database', 'migrations', '674_app_do_mister.sql'), 'utf8');
    for (let vez = 0; vez < 2; vez++) {
      const r: any = await (b.peca(DRIZZLE as any) as any).$client.query(texto);
      const conferencia = r[r.length - 1].rows;
      expect(conferencia).toHaveLength(5);
      expect(conferencia.filter((l: any) => l.ok !== true)).toEqual([]);
    }
  });

  // ── o número ──

  it('o número de ninguém recebe a mesma resposta, não recebe código e gasta as tentativas igual', async () => {
    const c = await casa();
    const ninguem = novoNumero();
    const a = await entrada.entrar({ telefone: c.tel.digitado });
    await ateSair(a.pedido);
    doApp('entrar', { ...a, final: '0101' });
    const d = await entrada.entrar({ telefone: ninguem.digitado });
    expect((await ateSair(d.pedido)).situacao).toBe('sem_dono');
    expect(Object.keys(d)).toEqual(Object.keys(a));
    expect({ ...d, pedido: null, final: null }).toEqual({ ...a, pedido: null, final: null });
    expect(a.conversa).toBe(`https://wa.me/552155550100?text=${encodeURIComponent(FRASE_DA_ENTRADA)}`);
    expect(mandadas.map((m) => m.para)).toEqual([c.tel.noWhatsapp]);

    const errar = (pedido: string) => recusado(entrada.codigo({ pedido, codigo: '000000', chavePublica: novoCelular().publica, aparelho: ANDROID }));
    await b.q(`update app_mister_codigo set codigo_hash = 'outro' where id = $1`, [a.pedido]);
    for (const restam of [2, 1]) {
      const [x, y] = [await errar(a.pedido), await errar(d.pedido)];
      expect(x).toEqual(y);
      expect(x).toMatchObject({ status: 400, code: 'CODIGO_ERRADO', restam });
    }
    expect([await errar(a.pedido), await errar(d.pedido)].map((x) => [x.status, x.code])).toEqual([[410, 'CODIGO_VENCIDO'], [410, 'CODIGO_VENCIDO']]);
  });

  it('o número errado é recusado antes de gravar, e o teto de pedidos vale também para os que chegam juntos', async () => {
    for (const telefone of ['', '123', 'abc', null, { a: 1 }, '2133334444', '00000000000']) expect(await recusado(entrada.entrar({ telefone }))).toMatchObject({ status: 400, code: 'NUMERO' });
    const t = novoNumero();
    const r = await Promise.allSettled(Array.from({ length: 8 }, () => entrada.entrar({ telefone: t.digitado })));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(5);
    expect(await recusado(entrada.entrar({ telefone: `+${t.noWhatsapp}` }))).toMatchObject({ status: 429, code: 'DEMAIS' });
    expect((await b.q(`select count(*)::int as n from app_mister_codigo where telefone = $1`, [t.chave]))[0].n).toBe(5);
  });

  it('desligado para todos, ninguém pede código', async () => {
    delete process.env.APP_DO_MISTER;
    try {
      expect(await recusado(entrada.entrar({ telefone: novoNumero().digitado }))).toMatchObject({ status: 409, code: 'FORA_DO_AR' });
    } finally {
      process.env.APP_DO_MISTER = '1';
    }
    noAr = false;
    expect(await recusado(entrada.entrar({ telefone: novoNumero().digitado }))).toMatchObject({ status: 409, code: 'FORA_DO_AR' });
  });

  // ── o código ──

  it('o código certo entra uma vez só; no banco fica o resumo, nunca o código', async () => {
    const c = await casa();
    const { pedido, codigo } = await pedir(c.tel.digitado);
    expect(JSON.stringify(await pedidoNoBanco(pedido))).not.toContain(codigo);
    const celular = novoCelular();
    const dto = { pedido, codigo, chavePublica: celular.publica, aparelho: ANDROID };
    const juntas = await Promise.allSettled([entrada.codigo(dto), entrada.codigo(dto)]);
    expect(juntas.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    doApp('codigo', (juntas.find((x) => x.status === 'fulfilled') as any).value);
    const [e] = (juntas.find((x) => x.status === 'fulfilled') as any).value.empresas;
    expect(e).toMatchObject({ nivel: 'presidente', nivelNome: 'Presidente', lojas: [{ id: c.lojas[0].id, nome: c.lojas[0].nome }] });
    expect(await recusado(entrada.codigo(dto))).toMatchObject({ status: 410 });
    expect(await b.q(`select nome, sistema, telefone from app_mister_aparelho where tenant_id = $1`, [c.tenantId])).toEqual([{ nome: 'Galaxy de teste', sistema: 'android', telefone: c.tel.noWhatsapp }]);
    const [trilha] = await b.q(`select acao, origem from audit_log where tenant_id = $1 and acao = 'app_mister_entrou'`, [c.tenantId]);
    expect(trilha).toEqual({ acao: 'app_mister_entrou', origem: 'app' });
  });

  it('errou três vezes, o certo não entra mais; vencido também não; e a chave que não é de celular não gasta tentativa', async () => {
    const c = await casa();
    const um = await pedir(c.tel.digitado);
    const errado = um.codigo === '111111' ? '222222' : '111111';
    const com = (pedido: string, codigo: string, chavePublica = novoCelular().publica) => entrada.codigo({ pedido, codigo, chavePublica, aparelho: ANDROID });
    const rsa = (generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64');
    for (const chave of ['', 'AAAA', rsa.slice(0, 390)]) expect(await recusado(com(um.pedido, um.codigo, chave))).toMatchObject({ status: 400, code: 'APARELHO' });
    expect((await recusado(com(um.pedido, errado))).restam).toBe(2);
    expect((await recusado(com(um.pedido, errado))).restam).toBe(1);
    expect(await recusado(com(um.pedido, errado))).toMatchObject({ status: 410 });
    expect(await recusado(com(um.pedido, um.codigo))).toMatchObject({ status: 410 });
    const dois = await pedir(c.tel.digitado);
    await b.q(`update app_mister_codigo set vence_em = clock_timestamp() - interval '1 second' where id = $1`, [dois.pedido]);
    expect(await recusado(com(dois.pedido, dois.codigo))).toMatchObject({ status: 410, code: 'CODIGO_VENCIDO' });
  });

  it('fora das 24 horas: pelo modelo aprovado; sem ele, o código sai quando a pessoa escreve ao Mister', async () => {
    const c = await casa(1, { janela: false });
    modeloAprovado = true;
    const a = await entrada.entrar({ telefone: c.tel.digitado });
    expect((await ateSair(a.pedido)).situacao).toBe('enviado');
    expect([mandadas.length, peloModelo.length, peloModelo[0].para]).toEqual([0, 1, c.tel.noWhatsapp]);

    modeloAprovado = false;
    peloModelo = [];
    const d = await entrada.entrar({ telefone: c.tel.digitado });
    for (let i = 0; i < 100 && (await pedidoNoBanco(d.pedido)).situacao !== 'esperando'; i++) await new Promise((r) => setTimeout(r, 25));
    expect(await pedidoNoBanco(d.pedido)).toMatchObject({ situacao: 'esperando', codigo_hash: null, enviado_em: null });

    // A frase do link: o código sai, e ela não vira pergunta ao Mister.
    const chegou = await b.peca(MisterEntradaService).receber({ telefone: c.tel.noWhatsapp, texto: `${FRASE_DA_ENTRADA}.`, wamid: `w-${d.pedido}` } as any);
    expect(chegou).toBe('codigo_do_app');
    expect(mandadas).toHaveLength(1);
    expect((await pedidoNoBanco(d.pedido)).situacao).toBe('enviado');
    expect(await b.q(`select 1 from mister_pergunta where tenant_id = $1`, [c.tenantId])).toEqual([]);
    const r = await entrada.codigo({ pedido: d.pedido, codigo: codigoDa(mandadas[0].texto), chavePublica: novoCelular().publica, aparelho: ANDROID });
    expect(r.empresas).toHaveLength(1);
  });

  it('outra mensagem também solta o código que esperava, e segue para o Mister; a frase sem pedido diz o que fazer', async () => {
    const c = await casa(1, { janela: false });
    const d = await entrada.entrar({ telefone: c.tel.digitado });
    for (let i = 0; i < 100 && (await pedidoNoBanco(d.pedido)).situacao !== 'esperando'; i++) await new Promise((r) => setTimeout(r, 25));
    const receber = (texto: string, w: string) => b.peca(MisterEntradaService).receber({ telefone: c.tel.noWhatsapp, texto, wamid: `${w}-${d.pedido}` } as any);
    expect(await receber('quanto vendi ontem?', 'a')).toBe('pergunta');
    expect(mandadas.map((m) => /é o código para entrar/.test(m.texto))).toEqual([true]);
    // O código já saiu: a frase não manda outro.
    expect(await receber(FRASE_DA_ENTRADA, 'b')).toBe('codigo_do_app');
    expect(mandadas).toHaveLength(1);
    await b.q(`update app_mister_codigo set situacao = 'usado' where id = $1`, [d.pedido]);
    await receber(FRASE_DA_ENTRADA, 'c');
    expect(mandadas[1].texto).toContain('Receber o código');
  });

  it('a empresa sem a liberação não aparece; o número de duas empresas entra nas duas, com um celular para cada', async () => {
    const c = await casa();
    const outra = await b.novaCasa();
    await ligar(outra.presidente, c.tel.noWhatsapp);
    const um = await entrar(c.tel.digitado);
    expect(um.empresas.map((e) => e.aparelhoId)).toHaveLength(1);
    await liberar(outra.tenantId);
    const dois = await entrar(c.tel.digitado, um.celular);
    expect(dois.empresas).toHaveLength(2);
    expect(new Set(dois.empresas.map((e) => e.aparelhoId)).size).toBe(2);
    // Entrou de novo no mesmo celular: o registro de antes sai.
    expect(await b.q(`select desligado_por from app_mister_aparelho where id = $1`, [um.id])).toEqual([{ desligado_por: 'trocou' }]);
    await liberar(c.tenantId, false);
    await liberar(outra.tenantId, false);
    expect((await entrar(c.tel.digitado)).empresas).toEqual([]);
  });

  it('no sexto celular, o que está há mais tempo sem uso sai', async () => {
    const c = await casa();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await entrar(c.tel.digitado)).id);
    await b.q(`update app_mister_aparelho set usado_em = clock_timestamp() - interval '3 days' where id = $1`, [ids[2]]);
    await b.q(`delete from app_mister_codigo where telefone = $1`, [c.tel.chave]);
    const { id, celular } = await entrar(c.tel.digitado);
    const u = await passar((await sessao(celular, id)).token, '/api/v1/mister/app/eu');
    const { aparelhos } = await app.aparelhos(u);
    expect(aparelhos.map((a) => a.id).sort()).toEqual([id, ...ids.filter((x) => x !== ids[2])].sort());
    expect(aparelhos.filter((a) => a.este).map((a) => a.id)).toEqual([id]);
  });

  // ── a sessão ──

  it('a assinatura do celular abre a entrada; o desafio vale uma vez, e a chave de outro não serve', async () => {
    const c = await casa();
    const { celular, id } = await entrar(c.tel.digitado);
    const { desafio } = await entrada.desafio({ aparelhoId: id });
    const dto = { aparelhoId: id, desafio, assinatura: assinar(celular, id, desafio) };
    const s = await entrada.sessao(dto);
    expect(s.valeSegundos).toBe(1800);
    expect(await recusado(entrada.sessao(dto))).toMatchObject({ status: 401, code: 'ASSINATURA' });
    const d2 = (await entrada.desafio({ aparelhoId: id })).desafio;
    expect(await recusado(entrada.sessao({ aparelhoId: id, desafio: d2, assinatura: assinar(novoCelular(), id, d2) }))).toMatchObject({ status: 401, code: 'ASSINATURA' });
    // O desafio gasto pela assinatura errada não volta.
    expect(await recusado(entrada.sessao({ aparelhoId: id, desafio: d2, assinatura: assinar(celular, id, d2) }))).toMatchObject({ code: 'ASSINATURA' });
    const d3 = (await entrada.desafio({ aparelhoId: id })).desafio;
    await b.q(`update app_mister_aparelho set desafio_ate = clock_timestamp() - interval '1 second' where id = $1`, [id]);
    expect(await recusado(entrada.sessao({ aparelhoId: id, desafio: d3, assinatura: assinar(celular, id, d3) }))).toMatchObject({ code: 'ASSINATURA' });
    // O celular que não existe recebe um desafio igual, e só depois sabe que não vale.
    const nenhum = '00000000-0000-4000-8000-000000000000';
    expect((await entrada.desafio({ aparelhoId: nenhum })).desafio).toHaveLength(desafio.length);
    expect(await recusado(entrada.sessao({ aparelhoId: nenhum, desafio, assinatura: dto.assinatura }))).toMatchObject({ status: 401, code: 'APARELHO_DESLIGADO' });
  });

  it('a entrada do aplicativo só abre as rotas dele, e nunca o tempo real', async () => {
    const c = await casa();
    const { celular, id } = await entrar(c.tel.digitado);
    const { token } = await sessao(celular, id);
    const u = await passar(token, '/api/v1/mister/app/inicio?loja=todas');
    expect(u).toMatchObject({ tenantId: c.tenantId, colaboradorId: c.presidente.colaboradorId, categoria: 'presidente', celularDoMister: id });
    for (const caminho of ['/api/v1/mister/para-voce', '/api/v1/financeiro/titulos', '/api/v1/mister/app/../para-voce', '/api/v1/mister/app/%2e%2e/para-voce', '/api/v1/mister/aplicativo', '/api/v1/publico/mister/app'])
      expect(await recusado(passar(token, caminho))).toMatchObject({ status: 403 });
    expect(tokenAbreOTempoReal(b.peca(JwtService).decode(token) as any)).toBe(false);
    // Uma marca que esta versão não conhece nunca vale como a sessão geral.
    const estranha = b.peca(JwtService).sign({ sub: u.colaboradorId, tenant: u.tenantId, cat: 'presidente', so: 'outra_coisa' });
    expect(await recusado(passar(estranha, '/api/v1/financeiro/titulos'))).toMatchObject({ status: 403 });
    // E quem entrou com a senha não usa a porta do aplicativo.
    const guarda = new SoDoAppDoMisterGuard(entrada);
    const com = (user: any) => guarda.canActivate({ switchToHttp: () => ({ getRequest: () => ({ user }) }) } as any);
    expect(await recusado(com(c.presidente))).toMatchObject({ status: 403, code: 'SO_DO_APP' });
    expect(await com(u)).toBe(true);
    await liberar(c.tenantId, false);
    expect(await recusado(com(u))).toMatchObject({ status: 403, code: 'SEM_APP' });
  });

  it('desligou o WhatsApp do Mister, o aplicativo cai junto; ligado de novo, pede o código', async () => {
    const c = await casa();
    const { celular, id } = await entrar(c.tel.digitado);
    const { token } = await sessao(celular, id);
    await desligarVinculo(b.peca(DRIZZLE as any), { tenantId: c.tenantId, colaboradorId: c.presidente.colaboradorId, motivo: 'pessoa' });
    esquecerAparelhos();
    expect(await recusado(passar(token, '/api/v1/mister/app/eu'))).toMatchObject({ status: 401 });
    expect(await recusado(sessao(celular, id))).toMatchObject({ status: 401, code: 'APARELHO_DESLIGADO' });
    await b.q(`update mister_vinculo set telefone = $2, ligado_em = clock_timestamp(), ultima_entrada_em = clock_timestamp() where tenant_id = $1`, [c.tenantId, c.tel.noWhatsapp]);
    expect(await recusado(sessao(celular, id))).toMatchObject({ status: 401, code: 'APARELHO_DESLIGADO' });
    const de = await entrar(c.tel.digitado, celular);
    expect((await sessao(celular, de.id)).token).toBeTruthy();
    // Trocou de número no Mister: o celular de antes não serve.
    await b.q(`update mister_vinculo set telefone = $2 where tenant_id = $1`, [c.tenantId, novoNumero().noWhatsapp]);
    expect(await recusado(sessao(celular, de.id))).toMatchObject({ code: 'APARELHO_DESLIGADO' });
  });

  it('sem abrir por 60 dias pede o código; sem a liberação, sem o módulo ou sem o nível, diz o motivo', async () => {
    const c = await casa();
    const { celular, id } = await entrar(c.tel.digitado);
    await b.q(`update mister_vinculo set ligado_em = clock_timestamp() - interval '90 days' where tenant_id = $1`, [c.tenantId]);
    await b.q(`update app_mister_aparelho set criado_em = clock_timestamp() - interval '80 days', usado_em = clock_timestamp() - interval '61 days' where id = $1`, [id]);
    expect(await recusado(sessao(celular, id))).toMatchObject({ status: 401, code: 'PRECISA_DO_CODIGO' });
    await b.q(`update app_mister_aparelho set usado_em = clock_timestamp() where id = $1`, [id]);
    await liberar(c.tenantId, false);
    expect(await recusado(sessao(celular, id))).toMatchObject({ status: 403, code: 'SEM_APP' });
    await liberar(c.tenantId);
    await b.q(`update colaborador set status = 'bloqueado' where id = $1`, [c.presidente.colaboradorId]);
    expect(await recusado(sessao(celular, id))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    await b.q(`update colaborador set status = 'ativo' where id = $1`, [c.presidente.colaboradorId]);
    expect((await sessao(celular, id)).token).toBeTruthy();
  });

  // ── o que ele mostra ──

  it('quem é, o aceite e os ajustes: só valor conhecido, e dois celulares não se apagam', async () => {
    const c = await casa(2);
    const u = noApp(c.presidente, (await entrar(c.tel.digitado)).id);
    expect(await app.eu(u)).toMatchObject({
      nivel: 'presidente', lojas: c.lojas, podeTodas: true, verValores: true, pinPendente: false, aceitouEm: null, versaoDoAceite: '1', misterNoAr: true,
      ajustes: { lojaAoAbrir: null, favoritas: [], tema: 'celular', letra: 'normal' }, aparelho: { nome: 'Galaxy de teste' },
    });
    doApp('eu · antes do aceite', await app.eu(u));
    expect(await recusado(app.exigirAceite(u))).toMatchObject({ status: 403, code: 'FALTA_O_ACEITE' });
    expect(await recusado(app.aceite(u, { versao: '9' }))).toMatchObject({ status: 409 });
    const { aceitouEm } = await app.aceite(u, { versao: '1' });
    doApp('aceite', { aceitouEm });
    expect((await app.aceite(u, { versao: '1' })).aceitouEm).toBe(aceitouEm);
    await app.exigirAceite(u);
    await Promise.all([app.ajustes(u, { tema: 'escuro' }), app.ajustes(u, { letra: 'maior' }), app.ajustes(u, { favoritas: [c.lojas[1].id], lojaAoAbrir: c.lojas[1].id })]);
    expect((await app.eu(u)).ajustes).toEqual({ lojaAoAbrir: c.lojas[1].id, favoritas: [c.lojas[1].id], tema: 'escuro', letra: 'maior' });
    doApp('eu', await app.eu(u));
    doApp('ajustes', await app.ajustes(u, { letra: 'maior' }));
    for (const errado of [{ tema: 'roxo' }, { outro: 1 }, { lojaAoAbrir: '00000000-0000-4000-8000-000000000000' }, { favoritas: 'x' }, [], null])
      expect(await recusado(app.ajustes(u, errado))).toMatchObject({ status: 400, code: 'AJUSTE' });
  });

  it('a tela inicial: as vendas até agora ao lado das da semana passada até a mesma hora, só da loja aberta, e o caixa', async () => {
    const c = await casa(2);
    const u = noApp(c.presidente, (await entrar(c.tel.digitado)).id);
    const agora = new Date();
    const [A, B] = c.lojas.map((l) => l.id);
    const semana = 7 * 24 * 3_600_000;
    // Um minuto depois da meia-noite não há "antes de agora" no dia: a prova usa o próprio minuto.
    await vender(c, A, 100.1, agora);
    await vender(c, A, 50.2, agora);
    await vender(c, B, 999, agora);
    await vender(c, A, 80, new Date(agora.getTime() - semana));
    // Da semana passada, depois desta hora: não entra (se ainda for o mesmo dia, entraria na conta do dia inteiro).
    await vender(c, A, 500, new Date(agora.getTime() - semana + 2 * 60_000));
    const r = await app.inicio(u, A);
    expect(r.loja).toEqual(c.lojas[0]);
    expect(r.vendas).toMatchObject({ situacao: 'ok', vendas: 2, centavos: 15_030, comparacao: { vendas: 1, centavos: 8_000, diferencaCentavos: 7_030 } });
    expect(r.vendas.frase).toMatch(/^R\$\s150,30 em 2 pedidos até \d{2}h/);
    expect(r.vendas.comparacao!.rotulo).toMatch(/passad[ao] até \d{2}h/);
    expect(r.turno).toMatchObject({ situacao: 'fechado', abertos: 0 });
    expect(r.sugestoes).toEqual(['Como foi ontem?', 'O que vence esta semana?', 'O que está acabando no estoque?']);
    await b.inserir('caixa_sessao', { tenant_id: c.tenantId, unidade_id: A, status: 'aberta', aberta_em: agora });
    expect((await app.inicio(u, A)).turno).toMatchObject({ situacao: 'aberto', abertos: 1 });
    doApp('inicio', await app.inicio(u, A));
    expect((await app.inicio(u, B)).turno.situacao).toBe('fechado');
    const todas = await app.inicio(u, 'todas');
    expect([todas.loja, todas.vendas.centavos]).toEqual([null, 114_930]);
    doApp('inicio · todas', todas);
    const asLojas = await app.lojas(u);
    doApp('lojas', asLojas);
    const { lojas } = asLojas;
    expect(lojas.map((l) => [l.id, l.vendas.centavos, l.vendas.comparacao, l.turnoAberto])).toEqual([[A, 15_030, null, true], [B, 99_900, null, false]]);
    expect(await recusado(app.inicio(u, '00000000-0000-4000-8000-000000000000'))).toMatchObject({ status: 400, code: 'LOJA' });
  });

  it('o gerente vê só a loja dele; sem ver valores, só a quantidade; com o PIN da empresa vencido, os valores esperam', async () => {
    const c = await casa(2);
    const [A, B] = c.lojas.map((l) => l.id);
    const g = await b.pessoa(c, 'gerente', { loja: A, permissoes: { relatorios_vendas: true, ver_financeiro: false } as any });
    const tel = novoNumero();
    await ligar(g, tel.noWhatsapp);
    const agora = new Date();
    await vender(c, A, 40, agora);
    await vender(c, B, 70, agora);
    const u = noApp(g, (await entrar(tel.digitado)).id);
    const r = await app.inicio(u, undefined);
    expect(r.loja?.id).toBe(A);
    expect(r.vendas).toMatchObject({ situacao: 'sem_valores', vendas: 1, centavos: null, comparacao: null });
    expect(JSON.stringify(r.vendas)).not.toContain('R$');
    doApp('inicio · sem valores', r);
    doApp('eu · gerente', await app.eu(u));
    expect(await recusado(app.inicio(u, B))).toMatchObject({ code: 'LOJA' });

    await b.pessoa(c, 'gerente', { permissoes: { relatorios_vendas: false } as any });
    expect((await app.inicio(u, A)).vendas).toMatchObject({ situacao: 'sem_dado', vendas: null });

    // A empresa pede o PIN de tempos em tempos no WhatsApp: no aplicativo é a mesma régua; na tela do Regem, não.
    const p = noApp(c.presidente, (await entrar(c.tel.digitado)).id);
    await b.q(`insert into mister_conversa_config (tenant_id, pin_a_cada_h) values ($1, 24) on conflict (tenant_id) do update set pin_a_cada_h = 24`, [c.tenantId]);
    expect(await app.eu(p)).toMatchObject({ verValores: false, pinPendente: true });
    expect((await app.inicio(p, A)).vendas.situacao).toBe('sem_valores');
    await b.q(`update mister_vinculo set pin_ate = clock_timestamp() + interval '1 hour' where tenant_id = $1 and colaborador_id = $2`, [c.tenantId, p.colaboradorId]);
    expect(await app.eu(p)).toMatchObject({ verValores: true, pinPendente: false });
  });

  // ── a conversa ──

  it('a pergunta do aplicativo entra na mesma fila, com a loja aberta; a resposta fica na tela e o bloco diz onde a pessoa está', async () => {
    const c = await casa(2);
    const u = noApp(c.presidente, (await entrar(c.tel.digitado)).id);
    const conversa = b.peca(MisterConversaTelaService);
    const chave = '11111111-1111-4111-8111-111111111111';
    doApp('conversa · mandou', await conversa.mandar(u, { texto: 'quanto vendi hoje?', chave, loja: c.lojas[1].id }));
    doApp('conversa · respondendo', await conversa.ler(u, undefined));
    await conversa.mandar(u, { texto: 'quanto vendi hoje?', chave, loja: c.lojas[1].id });
    const gravadas = await b.q(`select id::text as id, origem, chave, loja_do_app from mister_pergunta where tenant_id = $1`, [c.tenantId]);
    expect(gravadas).toEqual([{ id: expect.any(String), origem: 'tela', chave: `app:${u.colaboradorId}:${chave}`, loja_do_app: c.lojas[1].id }]);
    expect(await recusado(conversa.mandar(u, { texto: 'e ontem?', chave: '22222222-2222-4222-8222-222222222222', loja: 'outra' }))).toMatchObject({ status: 400 });

    // O banco é só deste arquivo: o que outro caso deixou na fila sai antes, para a pega ser a desta conversa.
    await b.q(`delete from mister_pergunta where situacao = 'na_fila' and tenant_id <> $1`, [c.tenantId]);
    const fila = b.peca(MisterFilaService);
    const lote = (await fila.pegar())!;
    expect(lote.map((p) => [p.tenantId, p.doApp, p.origem])).toEqual([[c.tenantId, true, 'tela']]);
    const agente = b.peca(MisterAgenteService) as any;
    const visto: any[] = [];
    const responder = jest.spyOn(agente, 'responder').mockImplementation(async (...a: any[]) => {
      visto.push(a);
      return { texto: 'Foram 3 pedidos.', motivo: null, resultados: [], contexto: '', trilha: {}, anexos: [], imagens: [], links: [], abrir: [], botoes: [], propostas: [], graficos: [], mensagens: [] };
    });
    // O envio do número guarda no eco, como o de verdade: aqui ele só anota.
    const comEco = jest.spyOn(numero, 'comEco').mockImplementation(async (_t: any, f: any) => ({ valor: await f(), respostas: [{ texto: 'Foram 3 pedidos.' }] }) as any);
    try {
      await agente.tratar(lote);
    } finally {
      responder.mockRestore();
      comEco.mockRestore();
    }
    expect(visto[0][3]).toMatchObject({ naTela: true, noApp: { loja: c.lojas[1].nome } });
    await app.aceite(u, { versao: '1' });
    const lida = await conversa.ler(u, undefined);
    doApp('conversa', lida);
    expect(lida.mensagens.map((m) => [m.de, m.texto])).toEqual([['pessoa', 'quanto vendi hoje?'], ['mister', 'Foram 3 pedidos.']]);

    // Denunciar: só uma resposta desta pessoa, e fica o id e o motivo.
    const m = lida.mensagens[1].id;
    await app.denunciar(u, { mensagem: m, motivo: 'número errado' });
    await app.denunciar(u, { mensagem: m, motivo: ' o número\nestá errado ' });
    expect(await b.q(`select mensagem, motivo from app_mister_denuncia where tenant_id = $1`, [c.tenantId])).toEqual([{ mensagem: m, motivo: 'o número está errado' }]);
    const alheia = await casa();
    const v = noApp(alheia.presidente, (await entrar(alheia.tel.digitado)).id);
    expect(await recusado(app.denunciar(v, { mensagem: m, motivo: 'x' }))).toMatchObject({ status: 404 });
    for (const mensagem of ['x', `q:${m.slice(2)}`, `r:' or 1=1`, null]) expect(await recusado(app.denunciar(u, { mensagem, motivo: 'x' }))).toMatchObject({ status: 400 });
  });

  // ── os celulares e a saída ──

  it('sair e desligar valem na hora; o presidente desliga o de outra pessoa pela tela do Regem, e o gerente só o dele', async () => {
    const c = await casa();
    const g = await b.pessoa(c, 'gerente', { loja: c.lojas[0].id });
    const tel = novoNumero();
    await ligar(g, tel.noWhatsapp);
    const [p1, p2, g1] = [await entrar(c.tel.digitado), await entrar(c.tel.digitado), await entrar(tel.digitado)];
    const tokens = { p1: (await sessao(p1.celular, p1.id)).token, p2: (await sessao(p2.celular, p2.id)).token, g1: (await sessao(g1.celular, g1.id)).token };
    const vale = (t: string) => passar(t, '/api/v1/mister/app/eu').then(() => true, () => false);
    expect([await vale(tokens.p1), await vale(tokens.p2), await vale(tokens.g1)]).toEqual([true, true, true]);

    doApp('desafio', { ...(await entrada.desafio({ aparelhoId: p1.id })), desafio: 'o-desafio' });
    doApp('sessao', { ...(await sessao(p1.celular, p1.id)), token: 'o-token' });
    doApp('aparelhos', await app.aparelhos(noApp(c.presidente, p1.id)));
    await app.sair(noApp(c.presidente, p1.id), b.peca(JwtService).decode(tokens.p1));
    expect([await vale(tokens.p1), await vale(tokens.p2)]).toEqual([false, true]);
    expect(await recusado(app.desligar(noApp(g, g1.id), p2.id))).toMatchObject({ status: 404 });

    const celulares = b.peca(AppMisterCelularesService);
    const lista = await celulares.daEmpresa(c.presidente);
    expect(lista.ativo).toBe(true);
    expect(lista.celulares.map((x) => x.id).sort()).toEqual([p2.id, g1.id].sort());
    expect(JSON.stringify(lista)).not.toMatch(/telefone|chave/);
    doRoteiro('celulares · presidente', lista);
    expect((await celulares.daEmpresa(g)).celulares.map((x) => x.id)).toEqual([g1.id]);
    expect(await recusado(celulares.desligar(g, p2.id))).toMatchObject({ status: 404 });
    await celulares.desligar(c.presidente, g1.id);
    expect(await vale(tokens.g1)).toBe(false);
    expect(await recusado(sessao(g1.celular, g1.id))).toMatchObject({ code: 'APARELHO_DESLIGADO' });
    const alheia = await casa();
    expect(await recusado(celulares.desligar(alheia.presidente, p2.id))).toMatchObject({ status: 404 });
    await liberar(c.tenantId, false);
    expect(await celulares.daEmpresa(c.presidente)).toEqual({ ativo: false, celulares: [] });
    doRoteiro('celulares · sem o aplicativo', await celulares.daEmpresa(c.presidente));
  });

  it('apagar a conta tira o que o aplicativo guarda, e só isso', async () => {
    const c = await casa();
    const { id, celular } = await entrar(c.tel.digitado);
    const { token } = await sessao(celular, id);
    const u = noApp(c.presidente, id);
    await app.aceite(u, { versao: '1' });
    expect(await recusado(app.excluirConta(u, {}))).toMatchObject({ status: 400 });
    await app.excluirConta(u, { confirmo: 'excluir' });
    for (const t of ['app_mister_aparelho', 'app_mister_pessoa', 'app_mister_denuncia']) expect(await b.q(`select 1 from ${t} where tenant_id = $1`, [c.tenantId])).toEqual([]);
    expect(await b.q(`select 1 from app_mister_codigo where telefone = $1`, [c.tel.chave])).toEqual([]);
    expect(await b.q(`select telefone from mister_vinculo where tenant_id = $1`, [c.tenantId])).toEqual([{ telefone: c.tel.noWhatsapp }]);
    expect(await recusado(passar(token, '/api/v1/mister/app/eu'))).toMatchObject({ status: 401 });
  });

  it('abrir o aplicativo conta como conversa: o WhatsApp de quem só usa o aplicativo não vence em 60 dias', async () => {
    const c = await casa();
    const d = await casa();
    const { id } = await entrar(c.tel.digitado);
    for (const T of [c.tenantId, d.tenantId]) await b.q(`update mister_vinculo set ligado_em = clock_timestamp() - interval '100 days', ultima_entrada_em = clock_timestamp() - interval '70 days' where tenant_id = $1`, [T]);
    const seguranca = b.peca(MisterVinculoSegurancaService);
    expect(await seguranca.vencer([c.tenantId, d.tenantId])).toBe(1);
    expect(await b.q(`select tenant_id::text as t from mister_vinculo where tenant_id = any($1::uuid[]) and ligado_em is not null`, [[c.tenantId, d.tenantId]])).toEqual([{ t: c.tenantId }]);
    await b.q(`update app_mister_aparelho set usado_em = clock_timestamp() - interval '61 days', criado_em = clock_timestamp() - interval '90 days' where id = $1`, [id]);
    expect(await seguranca.vencer([c.tenantId])).toBe(1);
  });

  it('o console libera com a situação que a tela mostrou, e só vê contagens', async () => {
    const c = await casa();
    const consola = b.peca(AppMisterConsoleService);
    await liberar(c.tenantId, false);
    const autor = { nome: 'Pessoa da DMS' } as any;
    const liberou = await consola.liberar(c.tenantId, { liberado: true, visto: false }, autor);
    expect(liberou.empresa).toMatchObject({ id: c.tenantId, liberado: true, pessoas: 0, celulares: 0 });
    doRoteiro('console · liberou', liberou);
    expect(await recusado(consola.liberar(c.tenantId, { liberado: true, visto: false }, autor))).toMatchObject({ status: 409, code: 'MUDOU' });
    expect(await recusado(consola.liberar(c.tenantId, { liberado: 'sim', visto: true }, autor))).toMatchObject({ status: 400 });
    await entrar(c.tel.digitado);
    await b.q(`insert into app_mister_denuncia (tenant_id, colaborador_id, mensagem, motivo) values ($1, $2, $3, 'o número está errado')`, [c.tenantId, c.presidente.colaboradorId, `r:${c.tenantId}`]);
    const [nome] = await b.q(`select nome from empresa where id = $1`, [c.tenantId]);
    const tela = await consola.tela(nome.nome);
    expect(tela.empresas).toEqual([expect.objectContaining({ id: c.tenantId, pessoas: 1, celulares: 1, naSemana: 1 })]);
    expect(JSON.stringify(tela)).not.toMatch(/Galaxy|telefone/);
    doRoteiro('console · pelo nome', tela);
  });

  it('a limpeza apaga os pedidos de código de dois dias atrás', async () => {
    const t = novoNumero();
    const [v] = await b.q(`insert into app_mister_codigo (telefone, criado_em, vence_em) values ($1, clock_timestamp() - interval '3 days', clock_timestamp() - interval '3 days') returning id`, [t.chave]);
    const [n] = await b.q(`insert into app_mister_codigo (telefone, vence_em) values ($1, clock_timestamp()) returning id`, [t.chave]);
    await entrada.limpar();
    expect(await b.q(`select id from app_mister_codigo where id = any($1::uuid[])`, [[v.id, n.id]])).toEqual([{ id: n.id }]);
  });

});
