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
import { AtendenteMemoriaService } from '../atendente/atendente-memoria.service';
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
/**
 * Os outros arquivos da Meta de mentira (22/12/2026 — o áudio, o vídeo e o documento abrem na tela): os bytes, o tipo que a
 * Meta DECLARA e, quando o teste quer, o `file_size` dos metadados (sem ele, o tamanho dos bytes).
 */
const OGG = Buffer.concat([Buffer.from('OggS', 'latin1'), Buffer.alloc(12, 1)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(8)]);
const PDF = Buffer.from('%PDF-1.7\n%conteudo', 'latin1');
const HTML = Buffer.from('<html><script>alert(1)</script></html>', 'latin1');
const DOCX = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(12)]);
const TIPO_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ARQUIVOS_DA_META: Record<string, { bytes: Buffer; mime: string; tamanho?: number }> = {
  '3333333333385': { bytes: OGG, mime: 'audio/ogg; codecs=opus' },
  '7000000001385': { bytes: MP4, mime: 'video/mp4' },
  '7000000002385': { bytes: PDF, mime: 'application/pdf' },
  '7000000003385': { bytes: HTML, mime: 'application/pdf' }, // diz que é PDF e é uma página
  '7000000004385': { bytes: DOCX, mime: TIPO_DOCX },
  '7000000005385': { bytes: PDF, mime: 'image/jpeg' }, // "foto" que é um PDF
  '7000000006385': { bytes: OGG, mime: 'audio/ogg', tamanho: 17 * 1024 * 1024 }, // passa dos 16 MB
};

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
  // As conversas do `findChats` e a mídia do `getBase64FromMediaMessage` da Evolution (cada teste monta as suas).
  let chatsDaEvolution: any[] = [];
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  let midiaDaEvolution: { bytes: Buffer; mime: string } = { bytes: PNG, mime: 'image/png' };
  // A mídia GRANDE da Evolution (V127): o corpo sai em pedaços, e o teste confere que a leitura parou antes do fim.
  let grandeDaEvolution: { total: number; enviado: number; fechou: boolean; terminou: boolean } | null = null;
  // A Evolution que falha ao entregar a mídia agora (passageira).
  let falhaDaMidiaDaEvolution = false;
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
            const arquivo = ARQUIVOS_DA_META[midia[1]];
            if (arquivo)
              return j(200, {
                url: `https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=${midia[1]}`,
                mime_type: arquivo.mime,
                file_size: arquivo.tamanho ?? arquivo.bytes.length,
                id: midia[1],
              });
            if (!FOTOS_DA_META[midia[1]]) return j(404, { error: { message: 'mídia vencida' } });
            return j(200, { url: `https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=${midia[1]}`, mime_type: 'image/jpeg', file_size: 4, id: midia[1] });
          }
          return j(404, { error: { message: 'rota desconhecida' } });
        }
        // O binário da foto (o `lookaside.fbsbx.com` desviado para cá): também exige o Bearer.
        if (u.pathname.startsWith('/fbsbx/')) {
          aMeta.push({ caminho: `${u.pathname}${u.search}`, corpo: { auth: req.headers.authorization ?? null }, wamid: null });
          if (req.headers.authorization !== 'Bearer token-da-meta-de-mentira') return j(401, { error: { message: 'sem token' } });
          const arquivo = ARQUIVOS_DA_META[u.searchParams.get('mid') ?? ''];
          if (arquivo) {
            res.statusCode = 200;
            res.setHeader('content-type', arquivo.mime);
            return res.end(arquivo.bytes);
          }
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
            if (falhaDaMidiaDaEvolution) return j(500, { message: 'erro passageiro da Evolution' });
            const g = grandeDaEvolution;
            if (g) {
              // Sem Content-Length (em pedaços): só a leitura com corte para antes do fim.
              res.statusCode = 200;
              res.setHeader('content-type', 'application/json');
              res.on('close', () => {
                g.fechou = true;
              });
              res.write('{"mimetype":"video/mp4","base64":"');
              const pedaco = Buffer.alloc(256 * 1024, 0x41);
              const escrever = () => {
                while (g.enviado < g.total) {
                  if (res.destroyed) return;
                  g.enviado += pedaco.length;
                  if (!res.write(pedaco)) {
                    res.once('drain', escrever);
                    return;
                  }
                }
                g.terminou = true;
                res.end('"}');
              };
              escrever();
              return;
            }
            return j(200, { base64: midiaDaEvolution.bytes.toString('base64'), mimetype: midiaDaEvolution.mime });
          }
          // A lista de conversas da Evolution (o `findChats` devolve TODAS — a busca filtra no Regem).
          if (u.pathname.startsWith('/evo/chat/findChats/')) {
            aEvolution.push({ caminho: u.pathname, corpo: json, id: null });
            return j(200, chatsDaEvolution);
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
            return j(Number(e?.status) || 500, typeof e?.getResponse === 'function' && typeof e.getResponse() === 'object' ? e.getResponse() : { message: String(e?.message ?? e) });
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
        // A NUVEM, para o servidor da loja: o `whatsapp/da-loja/conversas` de verdade (a lista e a busca no servidor da loja).
        if (u.pathname === '/nuvem/whatsapp/da-loja/conversas') {
          aNuvem.push({ caminho: `${u.pathname}${u.search}`, token: req.headers['x-sync-token'] as string, empresa: req.headers['x-regem-empresa'] as string });
          const edge = process.env.EDGE_MODE;
          delete process.env.EDGE_MODE; // este pedaço é a NUVEM respondendo
          try {
            return j(200, await daLoja.conversas({ tenantId: req.headers['x-regem-empresa'] } as any, u.searchParams.get('busca') ?? undefined));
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
    chatsDaEvolution = [];
    midiaDaEvolution = { bytes: PNG, mime: 'image/png' };
    grandeDaEvolution = null;
    falhaDaMidiaDaEvolution = false;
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
    // Desde 22/12/2026 a resposta diz também o tipo conferido pelos bytes e o tamanho.
    const foto: any = await caixa.midia(usuario(TC), 'wamid.FOTO385', JID, 'false');
    expect(foto).toEqual({ dataUrl: `data:image/jpeg;base64,${FOTOS_DA_META[FOTO].toString('base64')}`, mime: 'image/jpeg', bytes: 4 });
    expect(aMeta.map((m) => [m.caminho, m.corpo?.auth])).toEqual([
      [`/graph/v25.0/${FOTO}`, 'Bearer token-da-meta-de-mentira'],
      [`/fbsbx/whatsapp_business/attachments/?mid=${FOTO}`, 'Bearer token-da-meta-de-mentira'],
    ]);
    aMeta.length = 0;

    // A foto de OUTRA empresa, pedida por esta: não acha, e nada vai à Meta (o id da mídia nunca vem da tela — ERR-585).
    await expect(caixa.midia(usuario(TC), 'wamid.FOTODAOUTRA385', JID, 'false')).rejects.toThrow('Mensagem não encontrada.');
    // Sem o id da mídia guardado: recusa com o motivo, sem ir à Meta.
    // 404: tentar de novo não muda nada (a tela só oferece "tentar de novo" fora do 404).
    await expect(caixa.midia(usuario(TC), 'wamid.FOTOSEMID385', JID, 'false')).rejects.toMatchObject({ status: 404, message: 'Esta mensagem não guardou a foto.' });
    await expect(caixa.midia(usuario(TC), '', JID, 'false')).rejects.toThrow('Mídia inválida.');
    expect(aMeta).toEqual([]);
    // O ÁUDIO abre (22/12/2026 — antes "Só a foto tem miniatura."): a tela toca o OGG, com o tipo pelos bytes.
    const audio: any = await caixa.midia(usuario(TC), 'wamid.AUDIO385', JID, 'false');
    expect(audio).toEqual({ dataUrl: `data:audio/ogg;base64,${OGG.toString('base64')}`, mime: 'audio/ogg', bytes: OGG.length });
    aMeta.length = 0;
    // A mídia que a Meta já não guarda (passou dos 7 dias): o motivo em português e 404 (antes, o JSON da Meta na tela).
    await expect(caixa.midia(usuario(TC), 'wamid.FIGURINHA385', JID, 'false')).rejects.toMatchObject({
      status: 404,
      message: 'A Meta guarda a figurinha que o cliente manda por 7 dias, e esta já passou do prazo.',
    });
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

    // A loja da EVOLUTION: segue pelo getBase64FromMediaMessage, como sempre (com o tipo pelos bytes e o tamanho).
    const daEvolution: any = await caixa.midia(usuario(TE), '3EB0FOTO385', JID, 'false');
    expect(daEvolution).toEqual({ dataUrl: `data:image/png;base64,${PNG.toString('base64')}`, mime: 'image/png', bytes: PNG.length });
    expect(aEvolution).toEqual([
      { caminho: `/evo/chat/getBase64FromMediaMessage/${INST}`, corpo: { message: { key: { id: '3EB0FOTO385', remoteJid: JID, fromMe: false } }, convertToMp4: false }, id: null },
    ]);
  });

  // A BUSCA (22/12/2026 — o dono, no primeiro dia de produção da Mister Burguer só com o Regem: "o filtro não pega a pesquisa de
  // um contato por número ou nome"): a lista só trazia as conversas das últimas 500 mensagens (a loja troca 1.100 em dois dias)
  // e a tela filtrava só elas — e o nome, sem algarismo, casava com todas.
  it('API oficial: a busca acha em TODO o histórico — pelo nome do contato, pelo nome do cadastro (com acento) e pelo número com e sem o 9 e o 55; curta = [], longa = 400; o servidor da loja repassa', async () => {
    const VELHO = '5521976540385'; // falou há 10 dias, com o nome no WhatsApp
    const DO_CADASTRO = '5521933330385'; // sem nome no WhatsApp; o cadastro tem
    const SEM_O_9 = '552187650385'; // a Meta mandou o número sem o 9
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, nome_contato, wamid, criado_em) values
         ($1, $2, 'entrada', 'text', 'Vocês abrem no domingo?', 'Zé da Esquina', 'wamid.B1', now() - interval '10 days'),
         ($1, $2, 'saida', 'text', 'Abrimos sim!', null, 'wamid.B2', now() - interval '10 days' + interval '1 minute'),
         ($1, $3, 'entrada', 'image', 'olha isso', null, 'wamid.B3', now() - interval '8 days'),
         ($1, $4, 'entrada', 'text', 'Oi', 'Beto', 'wamid.B4', now() - interval '9 days'),
         ($5, $2, 'entrada', 'text', 'Outra empresa', 'Zé da Esquina', 'wamid.B5', now() - interval '1 day')`,
      [TC, VELHO, DO_CADASTRO, SEM_O_9, T2],
    );
    // 520 mensagens MAIS NOVAS de 40 outros números: as três conversas acima saem da lista de sempre (as últimas 500).
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid, criado_em)
       select $1, '55219100' || lpad((g % 40)::text, 5, '0'), 'entrada', 'text', 'msg ' || g, 'wamid.R' || g, now() - make_interval(secs => g)
         from generate_series(1, 520) g`,
      [TC],
    );
    await q(`insert into cliente (tenant_id, nome, telefone) values ($1, 'Joaquina Conceição', '(21) 93333-0385')`, [TC]);
    try {
      const semBusca: any[] = (await caixa.conversas(usuario(TC))) as any;
      expect(semBusca.length).toBe(40);
      expect(semBusca.some((c) => [VELHO, DO_CADASTRO, SEM_O_9].includes(c.telefone))).toBe(false);
      const chaves = Object.keys(semBusca[0]).sort();
      const busca = async (t: string) => (await caixa.conversas(usuario(TC), t)) as any[];

      // Pelo nome no WhatsApp, sem acento, só desta empresa, no MESMO formato da lista.
      const ze = await busca('ze da');
      expect(ze.map((c) => c.telefone)).toEqual([VELHO]);
      expect(ze[0]).toMatchObject({ nome: 'Zé da Esquina', ultimaMensagem: 'Abrimos sim!', janela: 'fechada' });
      expect(Object.keys(ze[0]).sort()).toEqual(chaves);
      // A janela da conversa achada sai das linhas DELA (a última entrada é a de 10 dias atrás, não "nunca escreveu").
      const [{ dezDias }] = await q(`select extract(epoch from now() - interval '10 days')::float8 as "dezDias"`);
      expect(Math.abs(ze[0].ultimaEntrada - dezDias)).toBeLessThan(5);
      // Pelo nome do CADASTRO, com acento: a conversa sem nome no WhatsApp ganha o nome do cliente; a prévia diz que é foto.
      const joaquina = await busca('CONCEIÇÃO');
      expect(joaquina.map((c) => c.telefone)).toEqual([DO_CADASTRO]);
      expect(joaquina[0]).toMatchObject({ nome: 'Joaquina Conceição', ultimaMensagem: '📷 Foto · olha isso' });
      // Pelo número: com sinais, sem o 55, sem o 9 (dos dois lados), e um pedaço (da mais recente para a mais antiga).
      expect((await busca('(21) 97654-0385')).map((c) => c.telefone)).toEqual([VELHO]);
      expect((await busca('2176540385')).map((c) => c.telefone)).toEqual([VELHO]);
      expect((await busca('21 98765-0385')).map((c) => c.telefone)).toEqual([SEM_O_9]);
      expect((await busca('0385')).map((c) => c.telefone)).toEqual([DO_CADASTRO, SEM_O_9, VELHO]);
      expect(await busca('ninguém com esse nome')).toEqual([]);
      // Curta demais não vai ao banco; longa demais é 400 com o motivo (V158).
      expect(await busca('a')).toEqual([]);
      expect(await busca('12')).toEqual([]);
      await expect(busca('x'.repeat(61))).rejects.toMatchObject({ status: 400, message: 'A busca aceita até 60 letras.' });
      // V74: a troca de acentos do JS (`semAcento`) é a mesma do `translate` do banco.
      const { ACENTOS, SEM_ACENTOS, semAcento } = await import('./conversa-na-tela');
      const [{ t }] = await q(`select lower(translate($1::text, $2::text, $3::text)) as t`, [`${ACENTOS} Zé`, ACENTOS, SEM_ACENTOS]);
      expect(t).toBe(semAcento(`${ACENTOS} Zé`));

      // O SERVIDOR DA LOJA: a caixa repassa a busca à nuvem (`whatsapp/da-loja/conversas?busca=`) e a resposta volta igual.
      process.env.EDGE_MODE = 'true';
      const pelaLoja = await busca('ze da');
      delete process.env.EDGE_MODE;
      expect(pelaLoja).toEqual(JSON.parse(JSON.stringify(ze)));
      // o token do servidor da loja (o SYNC_TOKEN que o `beforeAll` pôs) — pela variável, não o texto (o gitleaks do CI o leria como segredo)
      expect(aNuvem).toEqual([{ caminho: '/nuvem/whatsapp/da-loja/conversas?busca=ze+da', token: process.env.SYNC_TOKEN, empresa: TC }]);
    } finally {
      await q(`delete from cliente where tenant_id = $1`, [TC]);
    }
  });

  // Revisão de 22/12/2026: (1) o cadastro era cortado em 500 clientes ANTES de cruzar com as conversas — a busca curta ("ri")
  // perdia a conversa do cliente que não estava entre os 500 mais atualizados (V39); (2) o número com o DDD casava OUTRO DDD
  // pelos 8 últimos — o caso do Atendimento podia abrir (e mandar mensagem a) a conversa de outra pessoa.
  it('API oficial: a busca pelo cadastro cruza com as conversas ANTES de qualquer corte (600 clientes casam, só um tem conversa) e o número com o DDD não casa outro DDD pelos 8 últimos', async () => {
    const RITA = '5521987770385'; // a conversa da cliente do cadastro, atualizada há um ano
    const OUTRO_DDD = '5511987770385'; // os mesmos 8 últimos, outra pessoa
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, nome_contato, wamid, criado_em) values
         ($1, $2, 'entrada', 'text', 'Quero um lanche', null, 'wamid.RITA1', now() - interval '2 days'),
         ($1, $3, 'entrada', 'text', 'Oi', 'Paulo', 'wamid.OUTRO1', now() - interval '1 day')`,
      [TC, RITA, OUTRO_DDD],
    );
    // 600 clientes que casam com "ri", todos mais atualizados que a Rita e nenhum com conversa.
    await q(
      `insert into cliente (tenant_id, nome, telefone, atualizado_em)
       select $1, 'Ricardo ' || g, '(31) 98' || lpad(g::text, 7, '0'), now() from generate_series(1, 600) g`,
      [TC],
    );
    await q(`insert into cliente (tenant_id, nome, telefone, atualizado_em) values ($1, 'Rita Antiga', '(21) 98777-0385', now() - interval '1 year')`, [TC]);
    try {
      const busca = async (t: string) => ((await caixa.conversas(usuario(TC), t)) as any[]).map((c) => c.telefone);
      const ri = (await caixa.conversas(usuario(TC), 'ri')) as any[];
      expect(ri.map((c) => c.telefone)).toEqual([RITA]);
      expect(ri[0].nome).toBe('Rita Antiga');
      // Com o DDD: só o próprio número, em qualquer forma (com e sem o 55 e o 9) — nunca o 11 com o mesmo final.
      expect(await busca('(21) 98777-0385')).toEqual([RITA]);
      expect(await busca('21 8777-0385')).toEqual([RITA]); // sem o 9
      expect(await busca('5521987770385')).toEqual([RITA]);
      // Sem o DDD, os 8 últimos continuam valendo (é o que a pessoa digitou): os dois aparecem, da mais recente.
      expect(await busca('8777-0385')).toEqual([OUTRO_DDD, RITA]);
    } finally {
      await q(`delete from cliente where tenant_id = $1`, [TC]);
    }
  });

  it('API oficial: a busca usa o índice (empresa, telefone, data) nas duas consultas, pelo nome e pelo número — nunca "= any" na 2ª coluna (V85); o plano conferido pelo nome', async () => {
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, nome_contato, wamid)
       select $1, '5521976' || lpad(g::text, 6, '0'), 'entrada', 'text', 'oi', 'Cliente ' || g, 'wamid.P' || g from generate_series(1, 30) g`,
      [TC],
    );
    for (const termo of ['0000', 'cliente 1']) {
      const capturas: Array<{ sql: string; params: unknown[] }> = [];
      const comLog: any = drizzle(pool, { schema, logger: { logQuery: (sql: string, params: unknown[]) => void capturas.push({ sql, params }) } });
      const achadas = await new WhatsappCloudService(comLog).listarConversas(TC, termo);
      expect(achadas.length).toBeGreaterThan(0);
      const porTelefone = capturas.find((c) => /por_tel/.test(c.sql));
      const linhas = capturas.find((c) => /cross join lateral/.test(c.sql));
      expect(porTelefone).toBeDefined();
      expect(linhas).toBeDefined();
      expect(linhas!.sql).not.toMatch(/= any\(/i);
      // Tabela pequena: sem a varredura sequencial, o plano mostra se a condição usa o índice (V166 — o NOME no plano).
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query('set local enable_seqscan = off');
        for (const cap of [porTelefone!, linhas!]) {
          const plano = (await c.query(`explain (format json) ${cap.sql}`, cap.params as any[])).rows[0]['QUERY PLAN'];
          expect(JSON.stringify(plano)).toContain('whatsapp_mensagem_tenant_tel_idx');
        }
      } finally {
        await c.query('rollback').catch(() => {});
        c.release();
      }
    }
  });

  // A MÍDIA (22/12/2026 — o dono: "mídias não estão aparecendo na conversa"): só a foto abria; o resto era "[mídia]", e a
  // fala com botão aparecia como "[mídia] · Ver cardápio".
  it('API oficial: o vídeo, o documento e o áudio abrem com o tipo pelos BYTES; a "foto" que é PDF, o arquivo de 17 MB (sem baixar) e a mensagem sem arquivo não abrem; cada tipo tem o seu nome na conversa e na lista', async () => {
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid, midia_id, criado_em) values
         ($1, $2, 'entrada', 'video', 'olha o vídeo', 'wamid.VIDEO385', '7000000001385', now() - interval '12 minutes'),
         ($1, $2, 'entrada', 'document', 'Nota', 'wamid.PDF385', '7000000002385', now() - interval '11 minutes'),
         ($1, $2, 'entrada', 'document', null, 'wamid.HTML385', '7000000003385', now() - interval '10 minutes'),
         ($1, $2, 'entrada', 'document', null, 'wamid.DOCX385', '7000000004385', now() - interval '9 minutes'),
         ($1, $2, 'entrada', 'image', null, 'wamid.FOTOPDF385', '7000000005385', now() - interval '8 minutes'),
         ($1, $2, 'entrada', 'audio', null, 'wamid.AUDIOGRANDE385', '7000000006385', now() - interval '7 minutes'),
         ($1, $2, 'saida', 'interactive', 'Ver cardápio', 'wamid.BOTAO385', null, now() - interval '6 minutes'),
         ($1, $2, 'entrada', 'location', '[localização] -22.9,-43.1', 'wamid.LOCAL385', null, now() - interval '5 minutes'),
         ($1, $2, 'entrada', 'reaction', null, 'wamid.REACAO385', null, now() - interval '4 minutes'),
         ($1, $2, 'entrada', 'order', null, 'wamid.ORDER385', null, now() - interval '3 minutes'),
         ($1, $2, 'entrada', 'unsupported', null, 'wamid.NAOREPASSOU385', null, now() - interval '2 minutes')`,
      [TC, TEL],
    );
    const lista: any[] = (await caixa.mensagens(usuario(TC), TEL)) as any;
    const de = (id: string) => lista.find((m) => m.id === id);
    expect(
      Object.fromEntries(
        ['VIDEO', 'PDF', 'FOTOPDF', 'AUDIOGRANDE', 'BOTAO', 'LOCAL', 'REACAO', 'ORDER', 'NAOREPASSOU'].map((k) => [k, de(`wamid.${k}385`)?.midia]),
      ),
    ).toEqual({
      VIDEO: 'video',
      PDF: 'documento',
      FOTOPDF: 'imagem',
      AUDIOGRANDE: 'audio',
      BOTAO: null, // a fala com botão é TEXTO (antes, "[mídia] · Ver cardápio")
      LOCAL: 'localizacao',
      REACAO: 'reacao',
      ORDER: 'outro',
      NAOREPASSOU: 'nao_suportada',
    });
    expect(de('wamid.BOTAO385').texto).toBe('Ver cardápio');
    // A lista de conversas: a última foi a que a Meta não repassou — diz isso (antes, vazio).
    const conversa = ((await caixa.conversas(usuario(TC))) as any[]).find((c) => c.telefone === TEL);
    expect(conversa.ultimaMensagem).toBe('⚠️ Mensagem que o WhatsApp não repassou');

    const abrir = (id: string) => caixa.midia(usuario(TC), id, JID, 'false') as Promise<any>;
    const como = (b: Buffer, mime: string) => ({ dataUrl: `data:${mime};base64,${b.toString('base64')}`, mime, bytes: b.length });
    expect(await abrir('wamid.VIDEO385')).toEqual(como(MP4, 'video/mp4'));
    expect(await abrir('wamid.PDF385')).toEqual(como(PDF, 'application/pdf'));
    expect(await abrir('wamid.HTML385')).toEqual(como(HTML, 'application/octet-stream')); // "PDF" que é página: só baixa
    expect(await abrir('wamid.DOCX385')).toEqual(como(DOCX, TIPO_DOCX));
    await expect(abrir('wamid.FOTOPDF385')).rejects.toMatchObject({ status: 400, message: 'A foto que chegou não é do tipo que a mensagem diz — não abre aqui.' });
    aMeta.length = 0;
    // 17 MB nos metadados: recusa ANTES de baixar o arquivo (V127) — à Meta, só o pedido dos metadados.
    await expect(abrir('wamid.AUDIOGRANDE385')).rejects.toMatchObject({
      status: 400,
      message: 'O áudio passa de 16 MB e não abre aqui — veja no WhatsApp do celular da loja.',
    });
    expect(aMeta.map((m) => m.caminho)).toEqual(['/graph/v25.0/7000000006385']);
    aMeta.length = 0;
    // O que não é arquivo não vai à Meta.
    for (const id of ['wamid.NAOREPASSOU385', 'wamid.BOTAO385', 'wamid.LOCAL385', 'wamid.ORDER385'])
      await expect(abrir(id)).rejects.toMatchObject({ status: 400, message: 'Esta mensagem não tem arquivo para abrir.' });
    expect(aMeta).toEqual([]);

    // O SERVIDOR DA LOJA: o documento chega igual pela nuvem.
    process.env.EDGE_MODE = 'true';
    const pelaLoja = await abrir('wamid.PDF385');
    delete process.env.EDGE_MODE;
    expect(pelaLoja).toEqual(como(PDF, 'application/pdf'));
    expect(aNuvem.map((a) => a.caminho)).toEqual([`/nuvem/whatsapp/da-loja/midia?id=wamid.PDF385&jid=${encodeURIComponent(JID)}&fromMe=false`]);

    // A recusa DEFINITIVA leva o código MIDIA_NAO_ABRE (a tela não oferece "tentar de novo" — revisão de 22/12/2026), também
    // pela loja; a passageira (a Meta não entregou agora) vai sem ele, e a tela oferece.
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid, midia_id) values ($1, $2, 'entrada', 'video', null, 'wamid.PASSAGEIRA385', '5555555555385')`,
      [TC, TEL],
    );
    const recusa = async (id: string) => {
      const e: any = await abrir(id).then(
        () => null,
        (x) => x,
      );
      const r = e?.getResponse?.();
      return { status: e?.status ?? null, code: (r && typeof r === 'object' ? r.code : null) ?? null, message: e?.message ?? null };
    };
    expect(await recusa('wamid.AUDIOGRANDE385')).toMatchObject({ status: 400, code: 'MIDIA_NAO_ABRE' });
    expect(await recusa('wamid.FOTOPDF385')).toMatchObject({ status: 400, code: 'MIDIA_NAO_ABRE' });
    expect(await recusa('wamid.BOTAO385')).toMatchObject({ status: 400, code: 'MIDIA_NAO_ABRE' });
    expect(await recusa('wamid.PASSAGEIRA385')).toEqual({ status: 400, code: null, message: 'A Meta não entregou o vídeo agora.' });
    process.env.EDGE_MODE = 'true';
    const pelaLojaDefinitiva = await recusa('wamid.AUDIOGRANDE385');
    const pelaLojaPassageira = await recusa('wamid.PASSAGEIRA385');
    delete process.env.EDGE_MODE;
    expect(pelaLojaDefinitiva).toMatchObject({ status: 400, code: 'MIDIA_NAO_ABRE', message: 'O áudio passa de 16 MB e não abre aqui — veja no WhatsApp do celular da loja.' });
    expect(pelaLojaPassageira).toMatchObject({ status: 400, code: null });
  });

  it('Evolution: a busca filtra a lista inteira (findChats) pelo nome, pelo nome do cadastro e pelo número; a mídia da tela vem com o tipo pelos bytes; o robô segue com a de sempre', async () => {
    chatsDaEvolution = [
      { remoteJid: '5521976540385@s.whatsapp.net', pushName: 'Zé da Esquina', lastMessage: { messageTimestamp: 100, message: { conversation: 'oi' } } },
      { remoteJid: '5521933330385@s.whatsapp.net', lastMessage: { messageTimestamp: 200, message: { audioMessage: {} } } },
      { remoteJid: '5521912340385@s.whatsapp.net', pushName: 'Beto', lastMessage: { messageTimestamp: 300, message: { conversation: 'tudo bem?' } } },
      { remoteJid: '120363000000000385@g.us', pushName: 'Grupo da Zélia', lastMessage: { messageTimestamp: 400, message: { conversation: 'oi' } } },
      // A cliente do cadastro atualizada há um ano e outra pessoa com os mesmos 8 últimos noutro DDD (revisão de 22/12/2026).
      { remoteJid: '5521987770385@s.whatsapp.net', lastMessage: { messageTimestamp: 50, message: { conversation: 'quero um lanche' } } },
      { remoteJid: '5511987770385@s.whatsapp.net', pushName: 'Paulo', lastMessage: { messageTimestamp: 60, message: { conversation: 'oi' } } },
    ];
    await q(`insert into cliente (tenant_id, nome, telefone) values ($1, 'Joaquina Conceição', '21933330385')`, [TE]);
    // 600 clientes que casam com "ri", mais atualizados que a Rita e sem conversa: o cadastro cruza com a lista ANTES de cortar.
    await q(
      `insert into cliente (tenant_id, nome, telefone, atualizado_em)
       select $1, 'Ricardo ' || g, '(31) 98' || lpad(g::text, 7, '0'), now() from generate_series(1, 600) g`,
      [TE],
    );
    await q(`insert into cliente (tenant_id, nome, telefone, atualizado_em) values ($1, 'Rita Antiga', '21987770385', now() - interval '1 year')`, [TE]);
    try {
      const busca = async (t?: string) => ((await caixa.conversas(usuario(TE), t)) as any[]).map((c) => c.telefone);
      expect(await busca()).toEqual(['5521912340385', '5521933330385', '5521976540385', '5511987770385', '5521987770385']);
      expect(await busca('zé')).toEqual(['5521976540385']);
      expect(await busca('conceicao')).toEqual(['5521933330385']);
      expect(await busca('ri')).toEqual(['5521987770385']);
      expect(await busca('(21) 9123')).toEqual(['5521912340385']);
      expect(await busca('3333-0385')).toEqual(['5521933330385']); // sem o DDD: os 8 últimos
      // Com o DDD: só o próprio número (com e sem o 9) — nunca o 11 com o mesmo final.
      expect(await busca('(21) 98777-0385')).toEqual(['5521987770385']);
      expect(await busca('21 8777-0385')).toEqual(['5521987770385']);
      expect(await busca('8777-0385')).toEqual(['5511987770385', '5521987770385']);
      expect(await busca('a')).toEqual([]);
      await expect(caixa.conversas(usuario(TE), 'x'.repeat(61))).rejects.toMatchObject({ status: 400 });

      midiaDaEvolution = { bytes: OGG, mime: 'audio/ogg; codecs=opus' };
      expect(await caixa.midia(usuario(TE), '3EB0AUDIO385', JID, 'false')).toEqual({
        dataUrl: `data:audio/ogg;base64,${OGG.toString('base64')}`,
        mime: 'audio/ogg',
        bytes: OGG.length,
      });
      // Diz que é PDF e é uma página: a tela recebe "só para baixar", nunca um tipo que o navegador abre.
      midiaDaEvolution = { bytes: HTML, mime: 'application/pdf' };
      expect(await caixa.midia(usuario(TE), '3EB0DOC385', JID, 'false')).toMatchObject({ mime: 'application/octet-stream', bytes: HTML.length });
      // O robô (a leitura do áudio e da foto pela IA) segue no `midia` de sempre, sem a camada da tela.
      expect(await evolution.midia(TE, '3EB0DOC385', JID, false)).toEqual({ dataUrl: `data:application/pdf;base64,${HTML.toString('base64')}` });

      // O ARQUIVO GRANDE (V127, revisão de 22/12/2026): 48 MB em base64 — a leitura para ao passar do teto, ANTES de juntar o
      // corpo inteiro na memória da nuvem; a recusa é definitiva (MIDIA_NAO_ABRE). Antes, o corpo era lido inteiro e só
      // depois recusado.
      const g = { total: 48 * 1024 * 1024, enviado: 0, fechou: false, terminou: false };
      grandeDaEvolution = g;
      const e: any = await caixa.midia(usuario(TE), '3EB0VIDEO385', JID, 'false').then(
        () => null,
        (x) => x,
      );
      expect(e?.status).toBe(400);
      expect(e?.getResponse?.()).toMatchObject({ code: 'MIDIA_NAO_ABRE', message: 'O arquivo passa de 16 MB e não abre aqui — veja no WhatsApp do celular da loja.' });
      for (let i = 0; i < 100 && !g.fechou; i++) await new Promise((ok) => setTimeout(ok, 20));
      expect(g.terminou).toBe(false);
      expect(g.enviado).toBeLessThan(40 * 1024 * 1024);
      grandeDaEvolution = null;
      // A Evolution que falhou agora: passageira, sem o código (a tela oferece tentar de novo).
      falhaDaMidiaDaEvolution = true;
      const passageira: any = await caixa.midia(usuario(TE), '3EB0FALHA385', JID, 'false').then(
        () => null,
        (x) => x,
      );
      expect(passageira?.status).toBe(400);
      expect(passageira?.getResponse?.()?.code ?? null).toBeNull();
    } finally {
      await q(`delete from cliente where tenant_id = $1`, [TE]);
    }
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

  // 25/12/2026: a equipe respondeu pela tela e encerrou o caso; o atendente voltou dizendo "a equipe já foi avisada". A memória dele só
  // tem as falas dele: o que a loja mandou depois sai do histórico da API oficial, sem as mensagens dele (a marca da mig 385).
  it('o que aconteceu depois da última resposta do atendente: a loja e o cliente, sem as falas dele, e o caso encerrado', async () => {
    const memoria = new AtendenteMemoriaService(db);
    const FONE = '5521955550385';
    const ultima = new Date(Date.now() - 20 * 60_000);
    const msg = (min: number, direcao: string, texto: string, wamid: string, status: string | null = null, fone = FONE, t = TC) =>
      q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid, status, criado_em) values ($1,$2,$3,'text',$4,$5,$6, now() - make_interval(mins => $7))`, [t, fone, direcao, texto, wamid, status, min]);
    try {
      await msg(25, 'saida', 'antes da última resposta', 'wamid.dep0');
      await msg(15, 'saida', 'fala do atendente', 'wamid.dep1');
      await q(`insert into whatsapp_do_robo (tenant_id, mensagem_id, telefone) values ($1, 'wamid.dep1', $2)`, [TC, FONE]);
      await msg(12, 'saida', 'Oi, é da loja: já troquei o lanche', 'wamid.dep2', 'read');
      await msg(11, 'saida', 'esta não saiu', 'wamid.dep3', 'failed');
      await msg(10, 'entrada', 'obrigada', 'wamid.dep4');
      await msg(9, 'saida', 'de outra pessoa', 'wamid.dep5', null, '5521955550386');
      await msg(9, 'saida', 'de outra empresa', 'wamid.dep6', null, FONE, T2);
      let t = await memoria.oQueAconteceuDepois(TC, FONE, ultima);
      expect(t).toContain('a loja: "Oi, é da loja: já troquei o lanche"');
      for (const fora of ['antes da última resposta', 'fala do atendente', 'esta não saiu', 'de outra', 'obrigada', 'encerrou o caso']) expect(t).not.toContain(fora);
      // o caso encerrado depois da última resposta (o telefone do caso em outro formato); o aviso que não cala fica de fora
      await q(
        `insert into atendimento_chamado (tenant_id, telefone, tipo, status, resolvido_em, detalhe) values
           ($1, '(21) 95555-0385', 'erro', 'resolvido', now() - interval '8 minutes', null),
           ($1, $2, 'outro', 'resolvido', now() - interval '1 minute', '{"naoCala": true}'::jsonb)`,
        [TC, FONE],
      );
      t = await memoria.oQueAconteceuDepois(TC, FONE, ultima);
      expect(t).toMatch(/- \d{2}:\d{2}: a equipe encerrou o caso desta conversa\./);
      // depois de tudo isso, o atendente já respondeu: não há nada de novo
      expect(await memoria.oQueAconteceuDepois(TC, FONE, new Date())).toBe('');
      // sem resposta anterior, valem as últimas horas
      expect(await memoria.oQueAconteceuDepois(TC, FONE, null)).toContain('antes da última resposta');
      expect(await memoria.oQueAconteceuDepois(TC, '', null)).toBe('');
      // ERR-2057: o caso que segue aberto vai junto (o telefone em outro formato), mesmo sem nada de novo da loja; o recado e o aviso
      // que não cala ficam de fora — ali a conversa sempre seguiu com o atendente.
      await q(
        `insert into atendimento_chamado (tenant_id, telefone, tipo, status, detalhe) values
           ($1, $2, 'humano', 'aberto', '{"recado": {"ate": "2099-01-01T00:00:00Z"}}'::jsonb),
           ($1, $2, 'humano', 'aberto', '{"responsavel": {"assunto": "vaga"}}'::jsonb),
           ($1, $2, 'outro', 'aberto', '{"naoCala": true}'::jsonb)`,
        [TC, FONE],
      );
      expect(await memoria.oQueAconteceuDepois(TC, FONE, new Date())).toBe('');
      await q(`insert into atendimento_chamado (tenant_id, telefone, tipo, status, criado_em) values ($1, '(21) 95555-0385', 'humano', 'aberto', now() - interval '20 minutes')`, [TC]);
      t = await memoria.oQueAconteceuDepois(TC, FONE, new Date());
      expect(t).toMatch(/^CASO ABERTO COM A EQUIPE .*a equipe foi chamada às \d{2}:\d{2}/);
      expect(t).toContain('ninguém da equipe respondeu ainda');
    } finally {
      await q(`delete from whatsapp_mensagem where wamid like 'wamid.dep%'`);
      await q(`delete from whatsapp_do_robo where mensagem_id like 'wamid.dep%'`);
      await q(`delete from atendimento_chamado where tenant_id = $1`, [TC]);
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
