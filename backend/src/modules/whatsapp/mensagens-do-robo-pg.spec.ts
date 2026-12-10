import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { BadRequestException, Logger } from '@nestjs/common';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { RoboRespostaService } from './robo-resposta.service';
import { WhatsappService } from './whatsapp.service';
import { FOTO_FORA_DO_PRAZO, WhatsappCloudService } from './whatsapp-cloud.service';
import { WhatsappProvedorService } from './whatsapp-provedor.service';
import { WhatsappCaixaController } from './whatsapp-caixa.controller';
import { WhatsappDaLojaController } from './whatsapp-da-loja.controller';
import { linkDoCardapioDaLoja } from './links-do-robo';
import { comMarcaDoRobo, esquecerAvisoDaMarca, limparMarcasDoRobo, marcarDoRobo } from './mensagens-do-robo';
import { conversasDoAtendente } from '../atendimento/desempenho-do-atendente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "CORRIGIR NO WHATSAPP" (mig 385), contra o Postgres real, uma META e uma EVOLUTION DE MENTIRA locais (nada sai para fora):
// a resposta do robô (`publico/bot/responder`) anota o id de cada mensagem que SAIU — texto, botões, lista, menu numerado,
// botão de link, voz e enquete, nas duas vias —; a equipe (a caixa de conversas) NÃO anota; a caixa (`GET
// /whatsapp/mensagens`, nas duas vias e pelo servidor da loja) devolve `doRobo` só na mensagem que a loja mandou e que está
// anotada NESTA empresa; o que já saiu fica anotado mesmo se o envio seguinte falhar; sem a 385 nada quebra (todas `false`, um
// aviso só); a limpeza dos 30 dias. Aplica as migrations só da nuvem (o banco do CI é o de uma loja — ERR-329) com a trava da
// empresa na frente (ERR-377) e a repetição da corrida (ERR-405).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mensagens-do-robo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const SENHA = 'senha-do-robo-corrigir-whatsapp';
// O número da API oficial e o cliente, próprios deste spec (o phone id é único entre as lojas).
const PHONE = '109000000000385';
const TEL = '5521988880385';
const JID = `${TEL}@s.whatsapp.net`;

descrever('"Corrigir no WhatsApp": a marca da fala do robô (Postgres + Meta e Evolution de mentira)', () => {
  let pool: Pool;
  let db: any;
  let TC: string; // a loja na API oficial
  let TE: string; // a loja na Evolution
  let T2: string; // outra empresa
  let TOKC = '';
  let INST = '';
  let evolution: WhatsappService;
  let cloud: WhatsappCloudService;
  let provedores: WhatsappProvedorService;
  let robo: RoboRespostaService;
  let caixa: WhatsappCaixaController;
  let daLoja: WhatsappDaLojaController;
  let servidor: Server;
  let base = '';
  const soquetes = new Set<Socket>();
  const aMeta: Array<{ caminho: string; corpo: any; wamid: string | null }> = [];
  const aEvolution: Array<{ caminho: string; corpo: any; id: string | null }> = [];
  const aNuvem: Array<{ caminho: string; token: string | undefined; empresa: string | undefined }> = [];
  // Os registros que o `findMessages` da Evolution devolve (cada teste monta os seus).
  let registrosDaEvolution: any[] = [];
  // A Meta recusa as mensagens depois de N aceitas (nulo = aceita todas).
  let metaAceitaAte: number | null = null;
  // As fotos que a Meta de mentira ainda guarda (id da mídia → arquivo); a que não está aqui já saiu do prazo.
  const fotosDaMeta = new Map<string, { bytes: Buffer; mime: string }>();
  let foraDaMetaCom404 = false;
  let n = 0;
  const fetchOriginal = global.fetch;
  const antes: Record<string, string | undefined> = {};
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const r: any = await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const marcas = async (tenant: string) =>
    (await q(`select mensagem_id, telefone from whatsapp_do_robo where tenant_id = $1 order by criado_em, mensagem_id`, [tenant])).map(
      (l) => l.mensagem_id as string,
    );
  const linhasDasMarcas = (tenant: string) => q(`select * from whatsapp_do_robo where tenant_id = $1 order by criado_em`, [tenant]);
  const responderCloud = (extra: any) => robo.responder(SENHA, { phoneNumberId: PHONE, para: '+55 (21) 98888-0385', ...extra });
  const responderEvo = (extra: any) => robo.responder(SENHA, { instancia: INST, para: JID, ...extra });
  const usuario = (tenantId: string) => ({ tenantId, colaboradorId: null }) as any;
  const wamidsDaMeta = () => aMeta.filter((m) => m.caminho.endsWith('/messages') && m.wamid).map((m) => m.wamid as string);
  const porTexto = (lista: any[], trecho: string) => lista.find((m) => String(m.texto ?? '').includes(trecho));

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    for (const m of ['215_whatsapp_mensagem.sql', '342_robo_pausa_e_config.sql', '385_mensagem_do_robo_no_whatsapp.sql']) await aplicar(m);
    servidor = createServer((req, res) => {
      let corpo = '';
      req.on('data', (c) => (corpo += c));
      req.on('end', async () => {
        const u = new URL(req.url ?? '/', 'http://x');
        const j = (s: number, b: any) => {
          res.statusCode = s;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(b));
        };
        const json = /json/i.test(String(req.headers['content-type'] ?? '')) && corpo ? JSON.parse(corpo) : null;
        // A META (Graph): o upload da voz e as mensagens (o wamid volta em `messages[0].id`, como na doc da Meta).
        if (u.pathname.startsWith('/graph/')) {
          if (u.pathname.endsWith('/media')) return j(200, { id: `midia-${++n}` });
          if (u.pathname.endsWith('/messages')) {
            const aceitas = aMeta.filter((m) => m.caminho.endsWith('/messages') && m.wamid).length;
            if (metaAceitaAte !== null && aceitas >= metaAceitaAte) {
              aMeta.push({ caminho: u.pathname, corpo: json, wamid: null });
              return j(400, { error: { message: '(#131047) Re-engagement message', code: 131047 } });
            }
            const wamid = `wamid.HBgN385${++n}${randomBytes(4).toString('hex').toUpperCase()}`;
            aMeta.push({ caminho: u.pathname, corpo: json, wamid });
            return j(200, { messaging_product: 'whatsapp', contacts: [{ input: json?.to, wa_id: json?.to }], messages: [{ id: wamid, message_status: 'accepted' }] });
          }
          // A FOTO DA CONVERSA (09/12): o GET do id da mídia devolve a URL temporária na CDN; a que a Meta já apagou, o
          // erro 100 do objeto que não existe (o 404 também vale — `foraDaMetaCom404`).
          const daMidia = /^\/graph\/v[\d.]+\/(\d{5,32})$/.exec(u.pathname);
          if (daMidia && req.method === 'GET') {
            aMeta.push({ caminho: u.pathname, corpo: { auth: req.headers.authorization ?? null }, wamid: null });
            const f = fotosDaMeta.get(daMidia[1]);
            if (!f) {
              if (foraDaMetaCom404) return j(404, { error: { message: 'Not found' } });
              return j(400, { error: { message: `(#100) Unsupported get request. Object with ID '${daMidia[1]}' does not exist`, code: 100, error_subcode: 33 } });
            }
            return j(200, { url: `https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=${daMidia[1]}`, mime_type: f.mime, file_size: f.bytes.length, id: daMidia[1] });
          }
          return j(404, { error: { message: 'rota desconhecida' } });
        }
        // A CDN da Meta (o arquivo da URL temporária): só com o Bearer, como a de verdade.
        if (u.pathname.startsWith('/lookaside/')) {
          aMeta.push({ caminho: `${u.pathname}${u.search}`, corpo: { auth: req.headers.authorization ?? null }, wamid: null });
          const f = fotosDaMeta.get(u.searchParams.get('mid') ?? '');
          if (!f || req.headers.authorization !== 'Bearer token-da-meta-de-mentira') return j(401, { error: { message: 'sem o Bearer' } });
          res.statusCode = 200;
          res.setHeader('content-type', f.mime);
          return res.end(f.bytes);
        }
        // A EVOLUTION: os envios devolvem a mensagem com `key.id` (a v2); o findMessages devolve os registros do teste.
        if (u.pathname.startsWith('/evo/')) {
          if (req.headers.apikey !== 'chave-da-evolution') return j(401, { message: 'Unauthorized' });
          if (u.pathname.startsWith('/evo/message/send')) {
            const id = `3EB0${randomBytes(8).toString('hex').toUpperCase()}`;
            aEvolution.push({ caminho: u.pathname, corpo: json, id });
            return j(201, { key: { remoteJid: `${json?.number}@s.whatsapp.net`, fromMe: true, id }, status: 'PENDING', messageTimestamp: Math.floor(Date.now() / 1000) });
          }
          if (u.pathname.startsWith('/evo/chat/findMessages/')) {
            aEvolution.push({ caminho: u.pathname, corpo: json, id: null });
            return j(200, { messages: { total: registrosDaEvolution.length, records: registrosDaEvolution } });
          }
          if (u.pathname.startsWith('/evo/chat/getBase64FromMediaMessage/')) {
            aEvolution.push({ caminho: u.pathname, corpo: json, id: null });
            return j(200, { base64: Buffer.from('foto-da-evolution').toString('base64'), mimetype: 'image/png' });
          }
          return j(404, { message: 'rota desconhecida' });
        }
        // A NUVEM, para o servidor da loja: o `whatsapp/da-loja/midia` de verdade (a foto da conversa, 09/12).
        if (u.pathname === '/nuvem/whatsapp/da-loja/midia') {
          aNuvem.push({ caminho: `${u.pathname}${u.search}`, token: req.headers['x-sync-token'] as string, empresa: req.headers['x-regem-empresa'] as string });
          const edge = process.env.EDGE_MODE;
          delete process.env.EDGE_MODE; // este pedaço é a NUVEM respondendo
          try {
            const p = u.searchParams;
            return j(200, await daLoja.midia({ tenantId: req.headers['x-regem-empresa'] } as any, p.get('id') ?? '', p.get('jid') ?? '', p.get('fromMe') ?? ''));
          } catch (e: any) {
            return j(Number(e?.getStatus?.() ?? 500), { message: String(e?.message ?? e) });
          } finally {
            if (edge === undefined) delete process.env.EDGE_MODE;
            else process.env.EDGE_MODE = edge;
          }
        }
        // A NUVEM, para o servidor da loja: o `whatsapp/da-loja/mensagens` de verdade (o controlador da nuvem).
        if (u.pathname === '/nuvem/whatsapp/da-loja/mensagens') {
          aNuvem.push({ caminho: `${u.pathname}${u.search}`, token: req.headers['x-sync-token'] as string, empresa: req.headers['x-regem-empresa'] as string });
          const edge = process.env.EDGE_MODE;
          delete process.env.EDGE_MODE; // este pedaço é a NUVEM respondendo
          try {
            return j(200, await daLoja.mensagens({ tenantId: req.headers['x-regem-empresa'] } as any, u.searchParams.get('jids') ?? '', ''));
          } catch (e: any) {
            return j(500, { message: String(e?.message ?? e) });
          } finally {
            if (edge === undefined) delete process.env.EDGE_MODE;
            else process.env.EDGE_MODE = edge;
          }
        }
        return j(404, { message: 'rota desconhecida' });
      });
    });
    servidor.on('connection', (s) => {
      soquetes.add(s);
      s.on('close', () => soquetes.delete(s));
    });
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', () => ok()));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    // A Graph tem endereço fixo no serviço: só ela é desviada para a Meta de mentira; o resto passa.
    global.fetch = ((url: any, init: any) => {
      const s = String(url);
      if (s.startsWith('https://lookaside.fbsbx.com/')) return fetchOriginal(s.replace('https://lookaside.fbsbx.com', `${base}/lookaside`), init);
      return fetchOriginal(s.startsWith('https://graph.facebook.com/') ? s.replace('https://graph.facebook.com', `${base}/graph`) : url, init);
    }) as any;
    const env: Record<string, string> = {
      BOT_RESOLVER_SECRET: SENHA,
      WA_CLOUD_TOKEN: 'token-da-meta-de-mentira',
      EVOLUTION_API_URL: `${base}/evo`,
      EVOLUTION_API_KEY: 'chave-da-evolution',
      CARDAPIO_PUBLIC_URL: 'https://app.teste',
      APP_URL: 'https://app.teste',
      CLOUD_API: `${base}/nuvem`,
      SYNC_TOKEN: 'tok-do-servidor-da-loja-385',
    };
    for (const [k, v] of Object.entries(env)) {
      antes[k] = process.env[k];
      process.env[k] = v;
    }
    antes.EDGE_MODE = process.env.EDGE_MODE;
    delete process.env.EDGE_MODE;
    const auditoria = { registrar: async () => undefined } as any;
    evolution = new WhatsappService(db);
    cloud = new WhatsappCloudService(db);
    provedores = new WhatsappProvedorService(db, auditoria, evolution, cloud);
    robo = new RoboRespostaService(db, evolution, cloud);
    caixa = new WhatsappCaixaController(evolution, provedores, cloud);
    daLoja = new WhatsappDaLojaController(evolution, provedores, cloud);
    [{ id: TC }] = await q(`insert into empresa (nome) values ('teste corrigir no whatsapp — oficial') returning id`);
    [{ id: TE }] = await q(`insert into empresa (nome) values ('teste corrigir no whatsapp — evolution') returning id`);
    [{ id: T2 }] = await q(`insert into empresa (nome) values ('outra empresa do corrigir no whatsapp') returning id`);
    TOKC = `tok-wa385-${TC.slice(0, 8)}`;
    INST = `inst-wa385-${TE.slice(0, 8)}`;
    await q(
      `insert into cardapio_config (tenant_id, token, ativo, nome_publico, robo_ativo, provedor, wa_cloud_phone_id)
       values ($1, $2, true, 'Burger da Praça', true, 'cloud', $3)`,
      [TC, TOKC, PHONE],
    );
    await q(
      `insert into cardapio_config (tenant_id, token, ativo, nome_publico, robo_ativo, provedor, evolution_instancia)
       values ($1, $2, true, 'Pizza do Largo', true, 'evolution', $3)`,
      [TE, `tok-wa385-${TE.slice(0, 8)}`, INST],
    );
  });
  afterAll(async () => {
    global.fetch = fetchOriginal;
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
    for (const s of soquetes) s.destroy();
    if (servidor) await new Promise<void>((ok) => servidor.close(() => ok()));
    for (const t of [TC, TE, T2].filter(Boolean)) await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    await pool.end();
  });
  beforeEach(async () => {
    delete process.env.EDGE_MODE;
    aMeta.length = 0;
    aEvolution.length = 0;
    aNuvem.length = 0;
    registrosDaEvolution = [];
    metaAceitaAte = null;
    esquecerAvisoDaMarca();
    await q(`delete from whatsapp_do_robo where tenant_id in ($1, $2, $3)`, [TC, TE, T2]);
    await q(`delete from whatsapp_mensagem where tenant_id in ($1, $2, $3)`, [TC, TE, T2]);
    await q(`delete from robo_pausa where tenant_id in ($1, $2, $3)`, [TC, TE, T2]);
  });

  it('a 385 de novo: idempotente, e a conferência no mesmo Run vem toda ok', async () => {
    const r: any = await aplicar('385_mensagem_do_robo_no_whatsapp.sql');
    const conferencia = (Array.isArray(r) ? r[r.length - 1] : r).rows;
    expect(conferencia.length).toBe(5);
    expect(conferencia.filter((l: any) => l.ok !== true)).toEqual([]);
  });

  it('API oficial: o texto do robô sai e fica marcado (wamid, empresa, telefone); a equipe manda pela caixa e NÃO marca; a lista diz quem é quem', async () => {
    expect(await responderCloud({ texto: 'Olá! Sou o atendente virtual. Posso ajudar?' })).toEqual({ ok: true, enviado: true, enviados: ['texto'] });
    const [wamidRobo] = wamidsDaMeta();
    expect(aMeta[0]).toMatchObject({ caminho: `/graph/v25.0/${PHONE}/messages`, corpo: { to: TEL, type: 'text', text: { body: 'Olá! Sou o atendente virtual. Posso ajudar?' } } });
    const [l] = await linhasDasMarcas(TC);
    expect(l).toMatchObject({ tenant_id: TC, mensagem_id: wamidRobo, telefone: TEL });
    expect((await q(`select clock_timestamp() - criado_em < interval '1 minute' as recente from whatsapp_do_robo where tenant_id = $1`, [TC]))[0].recente).toBe(true);
    // A EQUIPE pela caixa de conversas: sai pela mesma Cloud, devolve o id, mas não é fala do robô.
    const daEquipe: any = await caixa.enviar(usuario(TC), { numero: TEL, texto: 'Aqui é a Ana, já vejo o seu pedido.' });
    expect(daEquipe).toMatchObject({ ok: true, id: expect.stringMatching(/^wamid\./) });
    expect(await marcas(TC)).toEqual([wamidRobo]);
    // O cliente escreveu (entrada) — e, de propósito, o id dele marcado nesta empresa: não é a loja que mandou.
    await q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid) values ($1, $2, 'entrada', 'text', 'Oi, quero um combo', 'wamid.CLIENTE385')`, [TC, TEL]);
    await q(`insert into whatsapp_do_robo (tenant_id, mensagem_id, telefone) values ($1, 'wamid.CLIENTE385', $2)`, [TC, TEL]);
    // A mensagem da equipe marcada em OUTRA empresa: não vale aqui.
    await q(`insert into whatsapp_do_robo (tenant_id, mensagem_id, telefone) values ($1, $2, $3)`, [T2, daEquipe.id, TEL]);
    const lista: any[] = (await caixa.mensagens(usuario(TC), TEL)) as any;
    expect(lista).toHaveLength(3);
    expect(porTexto(lista, 'Sou o atendente virtual')).toMatchObject({ id: wamidRobo, fromMe: true, doRobo: true });
    expect(porTexto(lista, 'Aqui é a Ana')).toMatchObject({ id: daEquipe.id, fromMe: true, doRobo: false });
    expect(porTexto(lista, 'quero um combo')).toMatchObject({ id: 'wamid.CLIENTE385', fromMe: false, doRobo: false });
    // Nada mais muda na mensagem: os mesmos campos de antes + `doRobo`.
    for (const m of lista) expect(Object.keys(m).sort()).toEqual(['doRobo', 'fromMe', 'id', 'midia', 'midiaKey', 'status', 'texto', 'timestamp']);
  });

  it('API oficial: botões, lista, menu numerado, botão de link e voz — cada mensagem que saiu fica marcada', async () => {
    const ops = (k: number) => Array.from({ length: k }, (_, i) => ({ titulo: `Opção ${i + 1}` }));
    expect(await responderCloud({ texto: 'Como prefere?', opcoes: ops(3) })).toMatchObject({ enviados: ['botoes'] });
    expect(await responderCloud({ texto: 'Escolha o lanche:', opcoes: ops(5) })).toMatchObject({ enviados: ['lista'] });
    expect(await responderCloud({ texto: 'Escolha o sabor:', opcoes: ops(11) })).toMatchObject({ enviados: ['menu_numerado'] });
    expect(await responderCloud({ texto: `Veja o cardápio: ${linkDoCardapioDaLoja(TOKC)}` })).toMatchObject({ enviados: ['botao_link'] });
    expect(await responderCloud({ texto: 'E também por escrito.', audio: { base64: Buffer.from('OggS-voz').toString('base64'), mime: 'audio/ogg' } })).toMatchObject({
      enviados: ['voz', 'texto'],
    });
    const enviadas = wamidsDaMeta();
    expect(enviadas).toHaveLength(6);
    expect(aMeta.filter((m) => m.caminho.endsWith('/messages')).map((m) => m.corpo?.type)).toEqual(['interactive', 'interactive', 'text', 'interactive', 'audio', 'text']);
    expect([...(await marcas(TC))].sort()).toEqual([...enviadas].sort());
    // E a caixa marca todas como do robô.
    const lista: any[] = (await provedores.mensagens(TC, TEL)) as any;
    expect(lista).toHaveLength(6);
    expect(lista.every((m) => m.fromMe === true && m.doRobo === true)).toBe(true);
  });

  // Teste do dono (29/11/2026): o Regem mandou sozinho o resumo para conferir com os três botões, e a resposta do atendente
  // veio com os MESMOS botões — o cliente recebeu os botões duas vezes (`botoes-repetidos.ts`).
  it('API oficial: os mesmos botões que já saíram depois da última mensagem do cliente não saem de novo; o texto sai', async () => {
    const CONF = [{ titulo: 'Pode registrar' }, { titulo: 'Pôr observação' }, { titulo: 'Quero mudar algo' }];
    const tipos = () => aMeta.filter((m) => m.caminho.endsWith('/messages')).map((m) => m.corpo?.type);
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, criado_em)
       values ($1, $2, 'entrada', 'interactive', 'Pix', clock_timestamp() - interval '20 seconds')`,
      [TC, TEL],
    );
    // O resumo que o Regem manda sozinho (o caminho do `robo-pedido`: o enviarOpcoes da API oficial, que grava o que saiu).
    await cloud.enviarOpcoes(TC, TEL, 'Confere o pedido:\n1x Numero 07\nTotal R$ 24,00', CONF);
    // A resposta do atendente com os mesmos botões (até com outra grafia): sai só o texto.
    const mesmos = [{ titulo: 'Pode registrar' }, { titulo: 'Por observacao' }, { titulo: 'Quero mudar algo' }];
    expect(await responderCloud({ texto: 'Confere aí e me diz se está tudo certo 👆', opcoes: mesmos })).toMatchObject({ enviados: ['texto'] });
    // Botões DIFERENTES na mesma vez saem.
    expect(await responderCloud({ texto: 'Mais alguma coisa?', opcoes: [{ titulo: 'Sim' }, { titulo: 'Não' }] })).toMatchObject({ enviados: ['botoes'] });
    // O cliente respondeu: os mesmos botões voltam a sair.
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, criado_em)
       values ($1, $2, 'entrada', 'text', 'Quero mudar', clock_timestamp())`,
      [TC, TEL],
    );
    expect(await responderCloud({ texto: 'Confere de novo 👆', opcoes: CONF })).toMatchObject({ enviados: ['botoes'] });
    expect(tipos()).toEqual(['interactive', 'text', 'interactive', 'interactive']);
    // Só botões, sem texto nem voz: vão como vieram (a resposta não fica vazia).
    expect(await responderCloud({ opcoes: CONF })).toMatchObject({ enviados: ['botoes'] });
  });

  it('Evolution: o envio devolve o key.id; texto, menu numerado, enquete e voz do robô ficam marcados; a equipe não; a lista (findMessages) diz quem é quem', async () => {
    expect(await responderEvo({ texto: 'Olá! Sou o atendente virtual.' })).toEqual({ ok: true, enviado: true, enviados: ['texto'] });
    expect(await responderEvo({ texto: 'Como prefere?', opcoes: [{ titulo: 'Entrega' }, { titulo: 'Retirada' }] })).toMatchObject({ enviados: ['menu_numerado'] });
    expect(await responderEvo({ texto: 'Qual tamanho?', opcoes: [{ titulo: 'Média' }, { titulo: 'Grande' }], opcoesComo: 'enquete' })).toMatchObject({ enviados: ['enquete'] });
    expect(await responderEvo({ audio: { base64: Buffer.from('mp3-voz').toString('base64') } })).toMatchObject({ enviados: ['voz'] });
    const doRobo = aEvolution.map((e) => e.id as string);
    expect(aEvolution.map((e) => e.caminho)).toEqual([
      `/evo/message/sendText/${INST}`,
      `/evo/message/sendText/${INST}`,
      `/evo/message/sendPoll/${INST}`,
      `/evo/message/sendWhatsAppAudio/${INST}`,
    ]);
    expect([...(await marcas(TE))].sort()).toEqual([...doRobo].sort());
    expect((await linhasDasMarcas(TE)).every((l) => l.telefone === TEL)).toBe(true);
    // O contrato novo do envio da Evolution: `{ ok, id }` com o key.id (e o envio direto não marca nada).
    const direto = await evolution.enviar(TE, TEL, 'teste do contrato');
    expect(direto).toEqual({ ok: true, id: aEvolution[aEvolution.length - 1].id });
    // A EQUIPE pela caixa: devolve o id, não marca.
    const daEquipe: any = await caixa.enviar(usuario(TE), { jid: JID, texto: 'Aqui é a Ana.' });
    expect(daEquipe).toEqual({ ok: true, id: aEvolution[aEvolution.length - 1].id });
    expect([...(await marcas(TE))].sort()).toEqual([...doRobo].sort());
    // A lista da Evolution: as do robô, a da equipe (marcada em OUTRA empresa) e a do cliente (marcada aqui, de propósito).
    await q(`insert into whatsapp_do_robo (tenant_id, mensagem_id) values ($1, $2), ($3, 'CLIENTE385EVO')`, [T2, daEquipe.id, TE]);
    const reg = (id: string, fromMe: boolean, texto: string, ts: number) => ({ key: { id, fromMe, remoteJid: JID }, message: { conversation: texto }, messageTimestamp: ts });
    registrosDaEvolution = [
      reg('CLIENTE385EVO', false, 'Oi, tem pizza de calabresa?', 100),
      reg(doRobo[0], true, 'Olá! Sou o atendente virtual.', 101),
      reg(doRobo[1], true, 'Como prefere? 1) Entrega 2) Retirada', 102),
      reg(daEquipe.id, true, 'Aqui é a Ana.', 103),
    ];
    const lista: any[] = (await caixa.mensagens(usuario(TE), JID)) as any;
    expect(aEvolution[aEvolution.length - 1]).toMatchObject({ caminho: `/evo/chat/findMessages/${INST}`, corpo: { where: { key: { remoteJid: JID } } } });
    expect(lista.map((m) => [m.texto, m.fromMe, m.doRobo])).toEqual([
      ['Oi, tem pizza de calabresa?', false, false],
      ['Olá! Sou o atendente virtual.', true, true],
      ['Como prefere? 1) Entrega 2) Retirada', true, true],
      ['Aqui é a Ana.', true, false],
    ]);
  });

  it('servidor da loja: a caixa repassa à nuvem (whatsapp/da-loja) e a marca chega igual; no servidor da loja a leitura nem vai ao banco', async () => {
    await responderCloud({ texto: 'Olá! Sou o atendente virtual (pela loja).' });
    await caixa.enviar(usuario(TC), { numero: TEL, texto: 'Aqui é o Edu, da loja.' });
    process.env.EDGE_MODE = 'true';
    const lista: any[] = (await caixa.mensagens(usuario(TC), TEL)) as any;
    expect(aNuvem).toEqual([{ caminho: `/nuvem/whatsapp/da-loja/mensagens?jids=${TEL}`, token: 'tok-do-servidor-da-loja-385', empresa: TC }]);
    expect(porTexto(lista, 'pela loja')).toMatchObject({ fromMe: true, doRobo: true });
    expect(porTexto(lista, 'Aqui é o Edu')).toMatchObject({ fromMe: true, doRobo: false });
    // V1: rodando como servidor da loja, a marca não é lida (a tabela é só da nuvem) — todas `false`, sem consulta.
    const semBanco: any = { execute: async () => Promise.reject(new Error('não devia consultar')) };
    const avisos: string[] = [];
    expect(await comMarcaDoRobo(semBanco, TC, [{ id: 'x', fromMe: true }], { warn: (m) => avisos.push(m) })).toEqual([{ id: 'x', fromMe: true, doRobo: false }]);
    expect(await marcarDoRobo(semBanco, TC, TEL, ['wamid.X385'], { warn: (m) => avisos.push(m) })).toBe(0);
    expect(avisos).toEqual([]);
  });

  it('o que já saiu fica marcado mesmo se o envio seguinte falhar (a voz saiu, a Meta recusou o texto); a resposta falha como antes', async () => {
    metaAceitaAte = 1;
    await expect(responderCloud({ texto: 'Segue por escrito.', audio: { base64: Buffer.from('OggS-voz').toString('base64') } })).rejects.toThrow(BadRequestException);
    const [voz] = wamidsDaMeta();
    expect(aMeta.filter((m) => m.caminho.endsWith('/messages')).map((m) => [m.corpo?.type, !!m.wamid])).toEqual([
      ['audio', true],
      ['text', false],
    ]);
    expect(await marcas(TC)).toEqual([voz]);
  });

  it('a gravação repetida não duplica (on conflict) e id vazio, nulo ou de outro tipo não grava', async () => {
    const avisos: string[] = [];
    const log = { warn: (m: string) => avisos.push(m) };
    expect(await marcarDoRobo(db, TC, '+55 21 98888-0385', ['wamid.A385', 'wamid.A385', null, '', '   ', 42 as any, 'wamid.B385'], log)).toBe(2);
    expect(await marcarDoRobo(db, TC, TEL, ['wamid.A385', 'wamid.B385'], log)).toBe(0);
    expect((await linhasDasMarcas(TC)).map((l) => [l.mensagem_id, l.telefone]).sort()).toEqual([
      ['wamid.A385', TEL],
      ['wamid.B385', TEL],
    ]);
    expect(await marcarDoRobo(db, TC, TEL, [null, ''], log)).toBe(0);
    expect(avisos).toEqual([]);
  });

  it('sem a 385 (banco que ainda não tem a tabela): o robô responde igual, a caixa abre com doRobo false em todas e o aviso sai UMA vez', async () => {
    // Um esquema só com o que o caminho lê (visões das tabelas de verdade), SEM a whatsapp_do_robo: o Postgres responde
    // 42P01 de verdade quando o código a procura.
    const [{ s: principal }] = await q(`select current_schema() as s`);
    const vazio = `sem385_${randomBytes(4).toString('hex')}`;
    await q(`create schema ${vazio}`);
    for (const t of ['cardapio_config', 'robo_pausa', 'robo_config', 'atendimento_chamado'])
      await q(`create view ${vazio}.${t} as select * from "${principal}".${t}`);
    const poolSem385 = new Pool({ connectionString: URL_PG, options: `-c search_path=${vazio}` });
    const avisos = jest.spyOn(Logger.prototype, 'warn');
    const erros = jest.spyOn(Logger.prototype, 'error');
    try {
      const dbSem385: any = drizzle(poolSem385, { schema });
      const roboSem385 = new RoboRespostaService(dbSem385, evolution, cloud);
      const caixaSem385 = new WhatsappProvedorService(dbSem385, { registrar: async () => undefined } as any, evolution, cloud);
      expect(await roboSem385.responder(SENHA, { phoneNumberId: PHONE, para: TEL, texto: 'Olá! (banco sem a 385)' })).toEqual({ ok: true, enviado: true, enviados: ['texto'] });
      expect(await roboSem385.responder(SENHA, { phoneNumberId: PHONE, para: TEL, texto: 'De novo (banco sem a 385)' })).toMatchObject({ enviado: true });
      const lista: any[] = (await caixaSem385.mensagens(TC, TEL)) as any;
      expect(lista).toHaveLength(2);
      expect(lista.every((m) => m.fromMe === true && m.doRobo === false)).toBe(true);
      const daLimpeza: string[] = [];
      expect(await limparMarcasDoRobo(dbSem385, { warn: (m) => daLimpeza.push(m) })).toBe(0);
      expect(daLimpeza).toEqual([]); // a limpeza sem a tabela fica quieta
      const daMarca = avisos.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('mig 385'));
      expect(daMarca).toHaveLength(1);
      expect(erros).not.toHaveBeenCalled();
      // Nada foi marcado no banco de verdade.
      expect(await marcas(TC)).toEqual([]);
    } finally {
      avisos.mockRestore();
      erros.mockRestore();
      await poolSem385.end();
      await q(`drop schema ${vazio} cascade`);
    }
  });

  // O DESEMPENHO DO ATENDENTE (D1, `regem-desempenho-atendente.html`, DS-2): a conversa é um cliente num dia em que o
  // atendente respondeu (as marcas desta tabela); passou à equipe = o mesmo cliente com um caso do atendente no mesmo dia;
  // com ação = pedido do robô, mudança ou cancelamento pelo cliente no mesmo dia. O telefone casa pela chave (V85).
  it('desempenho do atendente: conversas por cliente e dia, clientes, passou à equipe, com ação, por dia e o pico', async () => {
    const A = '5521988880385';
    const B = '5521977770385';
    const C = '5521966660385';
    await q(
      `insert into whatsapp_do_robo (tenant_id, mensagem_id, telefone, criado_em) values
         ($1, 'd1-a1', $2, clock_timestamp()), ($1, 'd1-a2', '+55 (21) 98888-0385', clock_timestamp()),
         ($1, 'd1-b1', $3, clock_timestamp()), ($1, 'd1-c1', $4, clock_timestamp()),
         ($1, 'd1-a3', $2, clock_timestamp() - interval '1 day'),
         ($1, 'd1-velha', $2, clock_timestamp() - interval '31 days'),
         ($5, 'd1-outra', $2, clock_timestamp())`,
      [TC, A, B, C, T2],
    );
    // B passou à equipe hoje (o caso do atendente leva o resumo `robo`); o caso da EQUIPE (sem `robo`) não conta
    await q(`insert into atendimento_chamado (tenant_id, telefone, tipo, detalhe) values ($1, '21977770385', 'humano', '{"robo": {"motivo": "quer falar"}}'::jsonb)`, [TC]);
    await q(`insert into atendimento_chamado (tenant_id, telefone, tipo, detalhe) values ($1, $2, 'humano', '{}'::jsonb)`, [TC, C]);
    // C fez um pedido pelo robô hoje (a ação); o de A ontem foi pelo cardápio (não é do robô)
    await q(`insert into pedido_externo (tenant_id, cliente_telefone, client_ref) values ($1, $2, 'robo-whatsapp-d1c')`, [TC, C]);
    await q(`insert into pedido_externo (tenant_id, cliente_telefone, client_ref, criado_em) values ($1, $2, 'cardapio-d1a', clock_timestamp() - interval '1 day')`, [TC, A]);
    try {
      const j = { de: new Date(Date.now() - 3 * 86400_000).toISOString(), ate: new Date(Date.now() + 60_000).toISOString() };
      const r = await conversasDoAtendente(db, TC, j);
      expect(r).toMatchObject({ conversas: 4, clientes: 3, passaram: 1, comAcao: 1 });
      expect(r.porDia).toHaveLength(2);
      expect(r.porDia[1]).toMatchObject({ conversas: 3, passaram: 1 });
      expect(r.pico).toMatchObject({ conversas: 3 });
      // o período pedido de 40 dias só lê os 30 que a nuvem guarda (a de 31 dias não entra)
      const quarenta = { de: new Date(Date.now() - 40 * 86400_000).toISOString(), ate: j.ate };
      expect((await conversasDoAtendente(db, TC, quarenta)).conversas).toBe(4);
      // fora do período: nada, e o pico fica vazio
      const antes = { de: new Date(Date.now() - 3 * 86400_000).toISOString(), ate: new Date(Date.now() - 2 * 86400_000).toISOString() };
      expect(await conversasDoAtendente(db, TC, antes)).toEqual({ conversas: 0, clientes: 0, passaram: 0, comAcao: 0, porDia: [], pico: null });
    } finally {
      await q(`delete from atendimento_chamado where tenant_id = $1`, [TC]);
      await q(`delete from pedido_externo where tenant_id = $1`, [TC]);
    }
  });

  it('a limpeza (rotina de 6 h da nuvem): as marcas com mais de 30 dias saem; as de 29 dias e as de agora ficam; no servidor da loja não roda', async () => {
    await q(
      `insert into whatsapp_do_robo (tenant_id, mensagem_id, telefone, criado_em) values
         ($1, 'wamid.VELHA385', $2, now() - interval '31 days'),
         ($1, 'wamid.QUASE385', $2, now() - interval '29 days'),
         ($1, 'wamid.AGORA385', $2, now()),
         ($3, 'VELHA385EVO', $2, now() - interval '45 days')`,
      [TC, TEL, TE],
    );
    process.env.EDGE_MODE = 'true';
    await cloud.expurgarHistorico();
    expect(await limparMarcasDoRobo(db, { warn: () => undefined })).toBe(0);
    expect((await marcas(TC)).sort()).toEqual(['wamid.AGORA385', 'wamid.QUASE385', 'wamid.VELHA385']);
    delete process.env.EDGE_MODE;
    await cloud.expurgarHistorico();
    expect((await marcas(TC)).sort()).toEqual(['wamid.AGORA385', 'wamid.QUASE385']);
    expect(await marcas(TE)).toEqual([]);
  });

  // A FOTO DA CONVERSA (09/12/2026, pedido do dono: "o cliente envia foto do erro no pedido e não conseguimos visualizar"): na
  // API oficial a caixa dizia `midia: 'image'` (a tela entende 'imagem') e o `GET whatsapp/midia` só ia à Evolution. Aqui no
  // mesmo banco e na mesma Meta de mentira deste arquivo (ERR-451: nada de outra spec reaplicando a 215).
  describe('a foto da conversa na caixa, no caso e no app (API oficial)', () => {
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    const gravar = async (tenant: string, l: { wamid: string | null; tipo: string; texto?: string | null; midia?: string | null; saida?: boolean }) =>
      (
        await q(
          `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, midia_id, wamid) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [tenant, TEL, l.saida ? 'saida' : 'entrada', l.tipo, l.texto ?? null, l.midia ?? null, l.wamid],
        )
      )[0].id as string;
    const pedidosAMeta = () => aMeta.filter((m) => !m.caminho.endsWith('/messages') && !m.caminho.endsWith('/media'));
    const erro = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e: any) {
        return { status: Number(e?.getStatus?.() ?? 0), mensagem: String(e?.response?.message ?? e?.message ?? '') };
      }
      throw new Error('devia recusar');
    };
    beforeEach(() => {
      fotosDaMeta.clear();
      foraDaMetaCom404 = false;
    });

    it('a caixa diz o tipo no vocabulário da tela: foto e figurinha com a mídia guardada; áudio, vídeo e documento; o print do robô por link, botões, modelo e texto voltam como texto', async () => {
      await gravar(TC, { wamid: 'wamid.FOTO38500001', tipo: 'image', texto: '', midia: '1385000001' });
      await gravar(TC, { wamid: 'wamid.FOTO38500002', tipo: 'image', texto: 'veio sem o bacon', midia: '1385000002' });
      await gravar(TC, { wamid: 'wamid.FIGU38500003', tipo: 'sticker', midia: '1385000003' });
      await gravar(TC, { wamid: 'wamid.AUDI38500004', tipo: 'audio', midia: '1385000004' });
      await gravar(TC, { wamid: 'wamid.VIDE38500005', tipo: 'video', midia: '1385000005' });
      await gravar(TC, { wamid: 'wamid.DOCU38500006', tipo: 'document', texto: 'cardapio.pdf', midia: '1385000006', saida: true });
      await gravar(TC, { wamid: 'wamid.PRIN38500007', tipo: 'image', texto: '[imagem] Passo 1', saida: true });
      await gravar(TC, { wamid: 'wamid.BOTA38500008', tipo: 'interactive', texto: 'Ver cardápio', saida: true });
      await gravar(TC, { wamid: 'wamid.MODE38500009', tipo: 'template', texto: 'Seu pedido saiu', saida: true });
      await gravar(TC, { wamid: 'wamid.TEXT38500010', tipo: 'text', texto: 'oi' });
      const lista: any[] = await caixa.mensagens(usuario(TC), JID);
      const midiaDe = (id: string) => lista.find((m) => m.id === id)?.midia;
      expect(lista).toHaveLength(10);
      expect(midiaDe('wamid.FOTO38500001')).toBe('imagem');
      expect(lista.find((m) => m.id === 'wamid.FOTO38500002')).toMatchObject({ midia: 'imagem', texto: 'veio sem o bacon' });
      expect(midiaDe('wamid.FIGU38500003')).toBe('figurinha');
      expect(midiaDe('wamid.AUDI38500004')).toBe('audio');
      expect(midiaDe('wamid.VIDE38500005')).toBe('video');
      expect(midiaDe('wamid.DOCU38500006')).toBe('documento');
      for (const id of ['wamid.PRIN38500007', 'wamid.BOTA38500008', 'wamid.MODE38500009', 'wamid.TEXT38500010']) expect(midiaDe(id)).toBeNull();
    });

    it('a foto abre pela Meta com o Bearer (a URL temporária e o arquivo), achada pela mensagem desta empresa; a linha sem wamid abre pelo id', async () => {
      await gravar(TC, { wamid: 'wamid.FOTO38500011', tipo: 'image', midia: '1385000011' });
      const semWamid = await gravar(TC, { wamid: null, tipo: 'sticker', midia: '1385000012' });
      fotosDaMeta.set('1385000011', { bytes: JPEG, mime: 'image/jpeg' });
      fotosDaMeta.set('1385000012', { bytes: Buffer.from('RIFF0000WEBP'), mime: 'image/webp' });
      expect(await caixa.midia(usuario(TC), 'wamid.FOTO38500011', JID, 'false')).toEqual({ dataUrl: `data:image/jpeg;base64,${JPEG.toString('base64')}` });
      expect(pedidosAMeta().map((m) => [m.caminho.replace(/^\/graph\/v[\d.]+/, '/graph'), m.corpo.auth])).toEqual([
        ['/graph/1385000011', 'Bearer token-da-meta-de-mentira'],
        ['/lookaside/whatsapp_business/attachments/?mid=1385000011', 'Bearer token-da-meta-de-mentira'],
      ]);
      expect((await caixa.midia(usuario(TC), semWamid, JID, 'false')).dataUrl).toBe(`data:image/webp;base64,${Buffer.from('RIFF0000WEBP').toString('base64')}`);
    });

    it('o id da mídia nunca vem de quem pede: a mensagem de outra empresa não abre (e a Meta nem é chamada); id fora do formato, texto e o print sem mídia são recusados', async () => {
      await gravar(TC, { wamid: 'wamid.FOTO38500021', tipo: 'image', midia: '1385000021' });
      await gravar(TC, { wamid: 'wamid.TEXT38500022', tipo: 'text', texto: 'oi' });
      await gravar(TC, { wamid: 'wamid.PRIN38500023', tipo: 'image', texto: '[imagem] Passo 2', saida: true });
      fotosDaMeta.set('1385000021', { bytes: JPEG, mime: 'image/jpeg' });
      expect(await erro(cloud.fotoDaConversa(T2, 'wamid.FOTO38500021'))).toEqual({ status: 404, mensagem: 'Mensagem não encontrada nesta conversa.' });
      for (const ruim of ['1385000021', '../1385000021', 'wamid.', 'qualquer coisa']) {
        expect(await erro(cloud.fotoDaConversa(TC, ruim))).toEqual({ status: 400, mensagem: 'Mensagem inválida.' });
      }
      expect(await erro(cloud.fotoDaConversa(TC, 'wamid.TEXT38500022'))).toEqual({ status: 400, mensagem: 'Esta mensagem não é uma foto.' });
      expect(await erro(cloud.fotoDaConversa(TC, 'wamid.PRIN38500023'))).toEqual({ status: 400, mensagem: 'Esta mensagem não é uma foto.' });
      expect(pedidosAMeta()).toEqual([]);
    });

    it('a foto que a Meta já apagou (7 dias): o motivo na tela, pelo erro 100 e pelo 404; o arquivo que não é imagem é recusado; o robô (baixarMidia) segue com o 400 de antes', async () => {
      await gravar(TC, { wamid: 'wamid.FOTO38500031', tipo: 'image', midia: '1385000031' });
      await gravar(TC, { wamid: 'wamid.FOTO38500032', tipo: 'image', midia: '1385000032' });
      expect(await erro(caixa.midia(usuario(TC), 'wamid.FOTO38500031', JID, 'false'))).toEqual({ status: 404, mensagem: FOTO_FORA_DO_PRAZO });
      foraDaMetaCom404 = true;
      expect(await erro(caixa.midia(usuario(TC), 'wamid.FOTO38500031', JID, 'false'))).toEqual({ status: 404, mensagem: FOTO_FORA_DO_PRAZO });
      foraDaMetaCom404 = false;
      fotosDaMeta.set('1385000032', { bytes: Buffer.from('%PDF-1.4'), mime: 'application/pdf' });
      expect(await erro(caixa.midia(usuario(TC), 'wamid.FOTO38500032', JID, 'false'))).toEqual({ status: 400, mensagem: 'Esta mensagem não é uma foto.' });
      const doRobo = await erro(cloud.baixarMidia(SENHA, PHONE, '1385000031'));
      expect(doRobo.status).toBe(400);
      expect(doRobo.mensagem).toMatch(/^Falha ao consultar a mídia \(400\): /);
    });

    it('pelo servidor da loja: a foto vem da nuvem (whatsapp/da-loja/midia) com o token do servidor, e o motivo do prazo chega igual', async () => {
      await gravar(TC, { wamid: 'wamid.FOTO38500041', tipo: 'image', midia: '1385000041' });
      await gravar(TC, { wamid: 'wamid.FOTO38500042', tipo: 'image', midia: '1385000042' });
      fotosDaMeta.set('1385000041', { bytes: JPEG, mime: 'image/jpeg' });
      process.env.EDGE_MODE = 'true';
      expect(await caixa.midia(usuario(TC), 'wamid.FOTO38500041', JID, 'false')).toEqual({ dataUrl: `data:image/jpeg;base64,${JPEG.toString('base64')}` });
      expect(await erro(caixa.midia(usuario(TC), 'wamid.FOTO38500042', JID, 'false'))).toEqual({ status: 404, mensagem: FOTO_FORA_DO_PRAZO });
      expect(aNuvem.map((x) => [x.caminho.split('?')[0], x.token, x.empresa])).toEqual([
        ['/nuvem/whatsapp/da-loja/midia', 'tok-do-servidor-da-loja-385', TC],
        ['/nuvem/whatsapp/da-loja/midia', 'tok-do-servidor-da-loja-385', TC],
      ]);
    });

    it('a loja da Evolution segue pela Evolution (o id e o jid da mensagem), sem tocar na Meta', async () => {
      expect(await caixa.midia(usuario(TE), '3EB0FOTO385', JID, 'false')).toEqual({
        dataUrl: `data:image/png;base64,${Buffer.from('foto-da-evolution').toString('base64')}`,
      });
      expect(aEvolution.map((x) => [x.caminho.startsWith('/evo/chat/getBase64FromMediaMessage/'), x.corpo?.message?.key?.id])).toEqual([[true, '3EB0FOTO385']]);
      expect(pedidosAMeta()).toEqual([]);
    });
  });
});
