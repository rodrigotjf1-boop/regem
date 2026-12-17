import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { BadRequestException, Logger } from '@nestjs/common';
import * as schema from '../../db/schema';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { RoboRespostaService } from './robo-resposta.service';
import { WhatsappService } from './whatsapp.service';
import { FOTO_FORA_DO_PRAZO, WhatsappCloudService } from './whatsapp-cloud.service';
import { FOTO_FORA_DA_JANELA, FOTO_SEM_CONFIRMACAO, FOTO_SO_NO_WHATSAPP, META_NAO_ACEITOU_A_FOTO, NAO_E_FOTO } from './foto-para-mandar';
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
/** As fotos que a Meta de mentira guarda, pelo id da mídia (a figurinha do teste "venceu": não está aqui). */
const FOTOS_DA_META: Record<string, Buffer> = { '1234567890385': Buffer.from([0xff, 0xd8, 0xff, 0xe0]) };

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
  // A foto da equipe na Meta (Fase 2): as subidas a `/media` e a falha que o teste liga.
  const subidas: Array<{ tipo: string; auth: string | string[] | null; corpo: string }> = [];
  let fotoNaMeta: 'aceita' | 'recusa-subida' | 'sem-resposta' = 'aceita';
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
          if (u.pathname.endsWith('/media')) {
            // A foto da equipe (Fase 2): o que subiu, para o teste conferir; a recusa da subida, quando o teste liga.
            subidas.push({ tipo: String(req.headers['content-type'] ?? ''), auth: req.headers.authorization ?? null, corpo });
            if (fotoNaMeta === 'recusa-subida') return j(400, { error: { message: '(#100) Param file must be a file with one of the following types', code: 100 } });
            return j(200, { id: `midia-${++n}` });
          }
          // A foto da equipe sem resposta da Meta ao mandar: a conexão cai depois do pedido (pode ter saído).
          if (u.pathname.endsWith('/messages') && fotoNaMeta === 'sem-resposta' && json?.type === 'image') {
            aMeta.push({ caminho: u.pathname, corpo: json, wamid: null });
            req.socket.destroy();
            return;
          }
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
          // A FOTO: os metadados da mídia (a URL temporária no domínio da Meta), só com o Bearer.
          const midia = /^\/graph\/v[\d.]+\/(\d+)$/.exec(u.pathname);
          if (req.method === 'GET' && midia) {
            aMeta.push({ caminho: u.pathname, corpo: { auth: req.headers.authorization ?? null }, wamid: null });
            if (req.headers.authorization !== 'Bearer token-da-meta-de-mentira') return j(401, { error: { message: 'sem token' } });
            if (midia[1] === '5555555555385') return j(500, { error: { message: 'erro passageiro da Meta', code: 2 } });
            // A resposta de verdade da Meta ao id que ela já apagou: 400 com o erro 100 (o "objeto não existe").
            if (midia[1] === '6666666666385')
              return j(400, { error: { message: "(#100) Unsupported get request. Object with ID '6666666666385' does not exist", code: 100, error_subcode: 33 } });
            if (!FOTOS_DA_META[midia[1]]) return j(404, { error: { message: 'mídia vencida' } });
            return j(200, { url: `https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=${midia[1]}`, mime_type: 'image/jpeg', file_size: 4, id: midia[1] });
          }
          return j(404, { error: { message: 'rota desconhecida' } });
        }
        // O binário da foto (o `lookaside.fbsbx.com` desviado para cá): também exige o Bearer.
        if (u.pathname.startsWith('/fbsbx/')) {
          aMeta.push({ caminho: `${u.pathname}${u.search}`, corpo: { auth: req.headers.authorization ?? null }, wamid: null });
          if (req.headers.authorization !== 'Bearer token-da-meta-de-mentira') return j(401, { error: { message: 'sem token' } });
          const foto = FOTOS_DA_META[u.searchParams.get('mid') ?? ''];
          if (!foto) return j(404, { error: { message: 'mídia vencida' } });
          res.statusCode = 200;
          res.setHeader('content-type', 'image/jpeg');
          return res.end(foto);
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
        // A NUVEM, para o servidor da loja: o `whatsapp/da-loja/midia` de verdade (a foto da caixa no servidor da loja).
        if (u.pathname === '/nuvem/whatsapp/da-loja/midia') {
          aNuvem.push({ caminho: `${u.pathname}${u.search}`, token: req.headers['x-sync-token'] as string, empresa: req.headers['x-regem-empresa'] as string });
          const edge = process.env.EDGE_MODE;
          delete process.env.EDGE_MODE; // este pedaço é a NUVEM respondendo
          try {
            const p = u.searchParams;
            return j(200, await daLoja.midia({ tenantId: req.headers['x-regem-empresa'] } as any, p.get('id') ?? '', p.get('jid') ?? '', p.get('fromMe') ?? ''));
          } catch (e: any) {
            return j(Number(e?.status) || 500, { message: String(e?.message ?? e) });
          } finally {
            if (edge === undefined) delete process.env.EDGE_MODE;
            else process.env.EDGE_MODE = edge;
          }
        }
        // A NUVEM, para o servidor da loja: o `whatsapp/da-loja/enviar-foto` de verdade (a foto da equipe no servidor da loja).
        if (u.pathname === '/nuvem/whatsapp/da-loja/enviar-foto') {
          aNuvem.push({ caminho: u.pathname, token: req.headers['x-sync-token'] as string, empresa: req.headers['x-regem-empresa'] as string });
          const edge = process.env.EDGE_MODE;
          delete process.env.EDGE_MODE; // este pedaço é a NUVEM respondendo
          try {
            return j(201, await daLoja.enviarFoto({ tenantId: req.headers['x-regem-empresa'] } as any, json, req.headers['x-regem-usuario'] as string));
          } catch (e: any) {
            return j(Number(e?.status) || 500, { message: String(e?.message ?? e) });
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
      if (s.startsWith('https://lookaside.fbsbx.com/')) return fetchOriginal(s.replace('https://lookaside.fbsbx.com', `${base}/fbsbx`), init);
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
    subidas.length = 0;
    fotoNaMeta = 'aceita';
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

  it('API oficial: a FOTO do cliente aparece na caixa e no caso ("imagem", não "[mídia]") e abre pela Meta — só a da própria empresa; o servidor da loja repassa; a Evolution segue igual', async () => {
    const FOTO = '1234567890385';
    // O cliente mandou uma foto e uma figurinha (a entrada da Meta grava o tipo e o id da mídia); outra empresa tem uma foto também.
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid, midia_id) values
         ($1, $2, 'entrada', 'image', null, 'wamid.FOTO385', $3),
         ($1, $2, 'entrada', 'sticker', null, 'wamid.FIGURINHA385', '2222222222385'),
         ($1, $2, 'entrada', 'image', null, 'wamid.FOTOSEMID385', null),
         ($1, $2, 'entrada', 'audio', null, 'wamid.AUDIO385', '3333333333385'),
         ($1, $2, 'entrada', 'image', 'veio errado', 'wamid.FOTOMETAFORA385', '5555555555385'),
         ($1, $2, 'entrada', 'image', null, 'wamid.FOTOVENCIDA100385', '6666666666385'),
         ($4, $2, 'entrada', 'image', null, 'wamid.FOTODAOUTRA385', '4444444444385')`,
      [TC, TEL, FOTO, T2],
    );
    const lista: any[] = (await caixa.mensagens(usuario(TC), TEL)) as any;
    const tipoDe = (id: string) => lista.find((m) => m.id === id)?.midia;
    // O nome da tela (o da Evolution): antes vinha "image", e a miniatura caía em "[mídia]".
    expect([tipoDe('wamid.FOTO385'), tipoDe('wamid.FIGURINHA385'), tipoDe('wamid.AUDIO385')]).toEqual(['imagem', 'figurinha', 'audio']);
    for (const m of lista) expect(Object.keys(m).sort()).toEqual(['doRobo', 'fromMe', 'id', 'midia', 'midiaKey', 'status', 'texto', 'timestamp']);

    // "Toque para ver a imagem": a tela manda o id da mensagem; o servidor acha a mídia desta empresa e baixa na Meta com o Bearer.
    const foto: any = await caixa.midia(usuario(TC), 'wamid.FOTO385', JID, 'false');
    expect(foto).toEqual({ dataUrl: `data:image/jpeg;base64,${FOTOS_DA_META[FOTO].toString('base64')}` });
    expect(aMeta.map((m) => [m.caminho, m.corpo?.auth])).toEqual([
      [`/graph/v25.0/${FOTO}`, 'Bearer token-da-meta-de-mentira'],
      [`/fbsbx/whatsapp_business/attachments/?mid=${FOTO}`, 'Bearer token-da-meta-de-mentira'],
    ]);
    aMeta.length = 0;

    // A foto de OUTRA empresa, pedida por esta: não acha, e nada vai à Meta (o id da mídia nunca vem da tela — ERR-585).
    await expect(caixa.midia(usuario(TC), 'wamid.FOTODAOUTRA385', JID, 'false')).rejects.toThrow('Mensagem não encontrada.');
    // Sem o id da mídia guardado, e o áudio (não é miniatura): recusa com o motivo, sem ir à Meta.
    // 404: tentar de novo não muda nada (a tela só oferece "tentar de novo" fora do 404).
    await expect(caixa.midia(usuario(TC), 'wamid.FOTOSEMID385', JID, 'false')).rejects.toMatchObject({ status: 404, message: 'Esta mensagem não guardou a foto.' });
    await expect(caixa.midia(usuario(TC), 'wamid.AUDIO385', JID, 'false')).rejects.toThrow('Só a foto tem miniatura.');
    await expect(caixa.midia(usuario(TC), '', JID, 'false')).rejects.toThrow('Mídia inválida.');
    expect(aMeta).toEqual([]);
    // A mídia que a Meta já não guarda (passou dos 7 dias): o motivo em português e 404 (antes, o JSON da Meta na tela).
    await expect(caixa.midia(usuario(TC), 'wamid.FIGURINHA385', JID, 'false')).rejects.toMatchObject({ status: 404, message: FOTO_FORA_DO_PRAZO });
    await expect(caixa.midia(usuario(TC), 'wamid.FOTOVENCIDA100385', JID, 'false')).rejects.toMatchObject({ status: 404, message: FOTO_FORA_DO_PRAZO });
    // A Meta com erro passageiro: "não entregou agora" (400 — a tela oferece "tentar de novo"), sem o corpo da Meta.
    await expect(caixa.midia(usuario(TC), 'wamid.FOTOMETAFORA385', JID, 'false')).rejects.toMatchObject({ status: 400, message: 'A Meta não entregou a foto agora.' });
    // O robô (proxy da mídia) segue com a resposta de antes para a mídia vencida.
    await expect(cloud.baixarMidia(SENHA, PHONE, '2222222222385')).rejects.toThrow(/Falha ao consultar a mídia \(404\)/);
    aMeta.length = 0;

    // O SERVIDOR DA LOJA: a caixa repassa à nuvem (`whatsapp/da-loja/midia`) e a foto volta igual.
    process.env.EDGE_MODE = 'true';
    const pelaLoja: any = await caixa.midia(usuario(TC), 'wamid.FOTO385', JID, 'false');
    delete process.env.EDGE_MODE;
    expect(pelaLoja).toEqual(foto);
    expect(aNuvem).toEqual([
      { caminho: `/nuvem/whatsapp/da-loja/midia?id=wamid.FOTO385&jid=${encodeURIComponent(JID)}&fromMe=false`, token: 'tok-do-servidor-da-loja-385', empresa: TC },
    ]);

    // A loja da EVOLUTION: segue pelo getBase64FromMediaMessage, como sempre.
    const daEvolution: any = await caixa.midia(usuario(TE), '3EB0FOTO385', JID, 'false');
    expect(daEvolution).toEqual({ dataUrl: `data:image/png;base64,${Buffer.from('foto-da-evolution').toString('base64')}` });
    expect(aEvolution).toEqual([
      { caminho: `/evo/chat/getBase64FromMediaMessage/${INST}`, corpo: { message: { key: { id: '3EB0FOTO385', remoteJid: JID, fromMe: false } }, convertToMp4: false }, id: null },
    ]);
  });

  // ERR-1769 (11/12/2026): o cardápio ao número do dono saiu fora das 24 h, a Meta devolveu 131047 pelo webhook e a caixa
  // dizia "enviado". A lista de conversas traz a janela de cada uma pelo relógio do BANCO (Postgres de verdade, V6/V144).
  it('API oficial: a lista de conversas traz a janela de 24 h (aberta, fechada, nunca escreveu) pelo relógio do banco; a falha da Meta chega à tela', async () => {
    const FECHADA = '5521966660385';
    const NUNCA = '5521955550385';
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid, status, criado_em) values
         ($1, $2, 'entrada', 'text', 'Tem combo?', 'wamid.J1', null, now() - interval '1 hour'),
         ($1, $2, 'saida', 'text', 'Tem sim!', 'wamid.J2', 'read', now() - interval '59 minutes'),
         ($1, $3, 'entrada', 'text', 'Pode me enviar o cardápio?', 'wamid.J3', null, now() - interval '25 hours'),
         ($1, $3, 'saida', 'document', 'Cardápio · Loja', 'wamid.J4',
            'failed: 131047 Re-engagement message Message failed to send because more than 24 hours have passed since the customer last replied to this number.',
            now() - interval '2 minutes'),
         ($1, $4, 'saida', 'text', 'Seu pedido saiu', 'wamid.J5', 'delivered', now() - interval '30 hours')`,
      [TC, TEL, FECHADA, NUNCA],
    );
    const [{ agora }] = await q(`select extract(epoch from now())::float8 as agora`);
    const lista: any[] = (await caixa.conversas(usuario(TC))) as any;
    const de = (t: string) => lista.find((c) => c.telefone === t);
    const perto = (a: number, b: number) => Math.abs(a - b) < 5;

    expect(de(TEL).janela).toBe('aberta');
    expect(perto(de(TEL).ultimaEntrada, agora - 3600)).toBe(true);
    expect(perto(de(TEL).janelaAte, agora + 23 * 3600)).toBe(true);
    expect(de(FECHADA).janela).toBe('fechada');
    expect(perto(de(FECHADA).janelaAte, agora - 3600)).toBe(true);
    // Nunca escreveu, e a varredura pegou o histórico inteiro da empresa: fechada (só modelo aprovado chega).
    expect(de(NUNCA)).toMatchObject({ janela: 'fechada', ultimaEntrada: null, janelaAte: null });
    // A recusa da Meta (gravada pelo webhook) chega à tela no `status` da mensagem — é o que a bolha mostra como "não saiu".
    const msgs: any[] = (await caixa.mensagens(usuario(TC), FECHADA)) as any;
    expect(msgs.find((m) => m.id === 'wamid.J4')?.status).toMatch(/^failed: 131047 /);
  });

  // A FOTO DA EQUIPE AO CLIENTE (Fase 2 do protótipo `regem-foto-na-conversa.html`, aprovado em 11/12/2026 com as recomendadas).
  it('mandar foto pela API oficial: a janela de 24 h conferida no servidor (o número sem o 9 também), a foto sobe à Meta e vai pelo id, grava "imagem" e cala o robô; as recusas não mandam nada; sem resposta = "não deu para confirmar"', async () => {
    const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const foto = `data:image/jpeg;base64,${JPG.toString('base64')}`;
    const FECHADA = '5521977770385';
    // O cliente escreveu há 1 hora — gravado SEM o 9, como o `wa_id` de muitos celulares; o outro, há 25 horas.
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid, criado_em) values
         ($1, '552188880385', 'entrada', 'text', 'veio com cebola', 'wamid.F2A', now() - interval '1 hour'),
         ($1, $2, 'entrada', 'text', 'oi', 'wamid.F2B', now() - interval '25 hours')`,
      [TC, FECHADA],
    );
    expect(await cloud.clienteEscreveuNasUltimas24h(TC, TEL)).toBe(true);
    expect(await cloud.clienteEscreveuNasUltimas24h(TC, FECHADA)).toBe(false);
    expect(await cloud.clienteEscreveuNasUltimas24h(T2, TEL)).toBe(false); // a mensagem é de outra empresa

    const r: any = await caixa.enviarFoto(usuario(TC), { numero: TEL, foto, legenda: '  Saindo agora, sem cebola 🍔  ' });
    expect(r).toEqual({ ok: true, id: expect.stringMatching(/^wamid\./) });
    // A subida: multipart com o Bearer, a foto como "foto.jpg" do tipo certo.
    expect(subidas).toHaveLength(1);
    expect(subidas[0].tipo).toMatch(/^multipart\/form-data; boundary=/);
    expect(subidas[0].auth).toBe('Bearer token-da-meta-de-mentira');
    expect(subidas[0].corpo).toMatch(/name="messaging_product"\s+whatsapp/);
    expect(subidas[0].corpo).toMatch(/name="type"\s+image\/jpeg/);
    expect(subidas[0].corpo).toContain('filename="foto.jpg"');
    // A mensagem pelo id da mídia, com a legenda limpa (o corpo da doc da Meta, "Image messages").
    const enviada = aMeta.filter((m) => m.caminho.endsWith('/messages'));
    expect(enviada.map((m) => m.corpo)).toEqual([
      { messaging_product: 'whatsapp', to: TEL, type: 'image', image: { id: expect.stringMatching(/^midia-\d+$/), caption: 'Saindo agora, sem cebola 🍔' } },
    ]);
    const idDaMidia = enviada[0].corpo.image.id;
    // Gravada como foto da loja (o id da mídia guardado): a conversa a mostra como "imagem", com a legenda.
    expect(await q(`select direcao, tipo, texto, midia_id, wamid from whatsapp_mensagem where tenant_id = $1 and direcao = 'saida'`, [TC])).toEqual([
      { direcao: 'saida', tipo: 'image', texto: 'Saindo agora, sem cebola 🍔', midia_id: idDaMidia, wamid: r.id },
    ]);
    const lista: any[] = (await caixa.mensagens(usuario(TC), TEL)) as any;
    expect(lista.find((m) => m.id === r.id)).toMatchObject({ fromMe: true, midia: 'imagem', texto: 'Saindo agora, sem cebola 🍔' });
    // FC-4: o robô fica calado nesta conversa, como depois do texto da equipe.
    expect(await q(`select motivo from robo_pausa where tenant_id = $1 and telefone = $2`, [TC, TEL])).toEqual([{ motivo: 'atendente' }]);

    // FC-3: fora das 24 h (e quem nunca escreveu), recusa com o motivo — nada sobe nem sai.
    subidas.length = 0;
    aMeta.length = 0;
    await expect(caixa.enviarFoto(usuario(TC), { numero: FECHADA, foto })).rejects.toMatchObject({ status: 400, message: FOTO_FORA_DA_JANELA });
    await expect(caixa.enviarFoto(usuario(TC), { numero: '5521966660385', foto })).rejects.toMatchObject({ status: 400, message: FOTO_FORA_DA_JANELA });
    // Não é foto (o PDF, mesmo dito "image/jpeg"), base64 quebrado e a chave do chat da ponte: recusa antes de tudo.
    const pdf = `data:image/jpeg;base64,${Buffer.from('%PDF-1.4 cardapio').toString('base64')}`;
    await expect(caixa.enviarFoto(usuario(TC), { numero: TEL, foto: pdf })).rejects.toMatchObject({ status: 400, message: NAO_E_FOTO });
    await expect(caixa.enviarFoto(usuario(TC), { numero: TEL, foto: 'isto não é base64!' })).rejects.toMatchObject({ status: 400, message: NAO_E_FOTO });
    await expect(caixa.enviarFoto(usuario(TC), { numero: 'chat:99food-123', foto })).rejects.toMatchObject({ status: 400, message: FOTO_SO_NO_WHATSAPP });
    expect(subidas).toEqual([]);
    expect(aMeta).toEqual([]);

    // A Meta recusa a subida: nada sai (nem a mensagem é pedida), nada grava, o robô não é calado de novo.
    await q(`delete from robo_pausa where tenant_id = $1`, [TC]);
    fotoNaMeta = 'recusa-subida';
    await expect(caixa.enviarFoto(usuario(TC), { numero: TEL, foto })).rejects.toMatchObject({ status: 400, message: META_NAO_ACEITOU_A_FOTO });
    expect(aMeta).toEqual([]);
    // A Meta recusa a mensagem (a resposta veio: nada saiu).
    fotoNaMeta = 'aceita';
    metaAceitaAte = 0;
    await expect(caixa.enviarFoto(usuario(TC), { numero: TEL, foto })).rejects.toMatchObject({ status: 400, message: META_NAO_ACEITOU_A_FOTO });
    // Pediu a mensagem e a conexão caiu: pode ter saído — 503 e "não deu para confirmar", nunca "nada foi mandado" (V142).
    metaAceitaAte = null;
    fotoNaMeta = 'sem-resposta';
    await expect(caixa.enviarFoto(usuario(TC), { numero: TEL, foto })).rejects.toMatchObject({ status: 503, message: FOTO_SEM_CONFIRMACAO });
    expect(await q(`select count(*)::int as n from whatsapp_mensagem where tenant_id = $1 and direcao = 'saida'`, [TC])).toEqual([{ n: 1 }]);
    expect(await q(`select count(*)::int as n from robo_pausa where tenant_id = $1`, [TC])).toEqual([{ n: 0 }]);
  });

  it('mandar foto pela Evolution (sem a janela de 24 h) e pelo servidor da loja (repassa à nuvem, que confere e manda)', async () => {
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('resto-do-png')]);
    const r: any = await caixa.enviarFoto(usuario(TE), { jid: JID, foto: PNG.toString('base64'), legenda: 'Olha o pedido' });
    expect(r).toEqual({ ok: true, id: expect.stringMatching(/^3EB0/) });
    expect(aEvolution).toEqual([
      {
        caminho: `/evo/message/sendMedia/${INST}`,
        corpo: { number: TEL, mediatype: 'image', mimetype: 'image/png', media: PNG.toString('base64'), fileName: 'foto.png', caption: 'Olha o pedido' },
        id: r.id,
      },
    ]);
    expect(await q(`select motivo from robo_pausa where tenant_id = $1 and telefone = $2`, [TE, TEL])).toEqual([{ motivo: 'atendente' }]);

    // O SERVIDOR DA LOJA: repassa à nuvem (`whatsapp/da-loja/enviar-foto`) com o token dele; a nuvem confere a janela e manda.
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid, criado_em) values ($1, $2, 'entrada', 'text', 'oi', 'wamid.F2C', now() - interval '5 minutes')`,
      [TC, TEL],
    );
    const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43]);
    process.env.EDGE_MODE = 'true';
    const pelaLoja: any = await caixa.enviarFoto(usuario(TC), { numero: TEL, foto: JPG.toString('base64') });
    delete process.env.EDGE_MODE;
    expect(pelaLoja).toEqual({ ok: true, id: expect.stringMatching(/^wamid\./) });
    expect(aNuvem).toEqual([{ caminho: '/nuvem/whatsapp/da-loja/enviar-foto', token: 'tok-do-servidor-da-loja-385', empresa: TC }]);
    expect(subidas).toHaveLength(1);
    expect(aMeta.filter((m) => m.caminho.endsWith('/messages')).map((m) => m.corpo.image)).toEqual([{ id: expect.stringMatching(/^midia-\d+$/) }]);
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
      await q(apagarEsquemaDeTeste(vazio));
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
});
