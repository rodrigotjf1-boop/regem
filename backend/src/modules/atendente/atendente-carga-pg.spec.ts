import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { ChildProcess, spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Pool } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A NOITE SIMULADA DO ATENDENTE (A2 do `docs/plano-atendente-no-regem.md`, antes da operação): o Regem INTEIRO de pé (o
// AppModule, como na nuvem), um banco local montado como o da nuvem, a distância até o banco simulada por um proxy que atrasa
// cada pacote, a Evolution e a IA de mentira. Cada cliente manda as mensagens pelo webhook da Evolution (a mesma porta da
// produção), espera a resposta, pensa e manda a próxima — do "boa noite" ao "Pode registrar". A IA de mentira chama as
// ferramentas de verdade (o carrinho, a entrega, o pagamento e o registro gravam no banco) e devolve na resposta as marcas
// das mensagens que recebeu: assim se confere que nenhuma mensagem fica sem resposta, nenhuma é respondida duas vezes e
// nenhuma conversa recebe o que é de outra (nem de outra loja).
// SÓ RODA COM `CARGA_ATENDENTE=1` E `TEST_PG_URL` (fica fora do CI: é pesado e usa portas e processos locais).
// Variáveis: CARGA_CLIENTES (60), CARGA_JANELA_S (120 — em quantos segundos os clientes chegam), CARGA_ATRASO_MS (60 por
// sentido ≈ Boston ↔ São Paulo; 1 ≈ a API em São Paulo; 0 = sem o proxy), CARGA_SAIDA (onde gravar o relatório em JSON).
// Banco: vazio, montado como o da NUVEM (`DATABASE_URL=<banco> node scripts/apply-all-local.mjs`, sem EDGE_MODE).
// Ex.: TEST_PG_URL=<banco> CARGA_ATENDENTE=1 CARGA_CLIENTES=60 npm test -- src/modules/atendente/atendente-carga-pg.spec.ts --runInBand --forceExit
const URL_PG = process.env.TEST_PG_URL;
const LIGADA = !!URL_PG && process.env.CARGA_ATENDENTE === '1';
const descrever = LIGADA ? describe : describe.skip;
jest.setTimeout(60 * 60 * 1000);

const CLIENTES = Number(process.env.CARGA_CLIENTES ?? 60);
const JANELA_MS = Number(process.env.CARGA_JANELA_S ?? 120) * 1000;
const ATRASO_MS = Number(process.env.CARGA_ATRASO_MS ?? 60);
const IA_MS: [number, number] = [1300, 3000];
const PENSAR_MS: [number, number] = [4000, 12000];
const EVOLUTION_MS = 250;
const ESPERA_RESPOSTA_MS = 170_000;
const SENHA = `senha-carga-${randomUUID()}`;
/** Os telefones de cada rodada começam diferente (o banco de teste é reaproveitado entre rodadas). */
const PREFIXO = String(100 + Math.floor(Math.random() * 900));
const AVISO_DO_QUE_CHEGOU = '[o cliente mandou mais mensagens enquanto você preparava a resposta';

// ── sorteio repetível (a mesma noite a cada rodada) ─────────────────────────────────────────────────────────────────────
let semente = 20261129;
const sortear = () => {
  semente = (semente * 1103515245 + 12345) % 2147483648;
  return semente / 2147483648;
};
const entre = ([a, b]: [number, number]) => a + Math.floor(sortear() * (b - a));
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const o = [...xs].sort((a, b) => a - b);
  return o[Math.min(o.length - 1, Math.floor((p / 100) * o.length))];
};
const resumo = (xs: number[]) => ({ n: xs.length, p50: pct(xs, 50), p90: pct(xs, 90), p99: pct(xs, 99), max: xs.length ? Math.max(...xs) : null });

// ── a IA de mentira ─────────────────────────────────────────────────────────────────────────────────────────────────────
type Passo = { nome: string; entrada: any };
const blocosDe = (m: any): any[] => (typeof m?.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m?.content) ? m.content : []);

/** A vez de agora: os textos do cliente desta resposta e as ferramentas já feitas nela (com o resultado). */
function vezDeAgora(messages: any[]) {
  let i = messages.length - 1;
  for (; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    const bl = blocosDe(m);
    const texto = bl.filter((b) => b?.type === 'text').map((b) => String(b.text)).join('\n');
    if (!bl.some((b) => b?.type === 'tool_result') && !texto.startsWith(AVISO_DO_QUE_CHEGOU)) break;
  }
  const textos: string[] = [];
  const pedidos: Record<string, Passo> = {};
  const feitas: Array<Passo & { dados: any; ok: boolean }> = [];
  for (const m of messages.slice(Math.max(0, i))) {
    for (const b of blocosDe(m)) {
      if (m.role === 'user' && b?.type === 'text') textos.push(String(b.text));
      if (m.role === 'assistant' && b?.type === 'tool_use') pedidos[b.id] = { nome: b.name, entrada: b.input };
      if (m.role === 'user' && b?.type === 'tool_result') {
        let dados: any = null;
        try {
          dados = JSON.parse(String(b.content));
        } catch {
          dados = String(b.content);
        }
        const p = pedidos[b.tool_use_id];
        feitas.push({ nome: p?.nome, entrada: p?.entrada, dados, ok: !b.is_error });
      }
    }
  }
  return { textos, feitas };
}

const vazio = { produto: '', versao: '', adicionais: '', tirarAdicionais: '', quantidade: 0, observacao: '', linha: 0 };
const mexer = (e: any): Passo => ({ nome: 'mexer_no_pedido', entrada: { ...vazio, ...e } });
const entrega = (e: any): Passo => ({ nome: 'definir_entrega', entrada: { tipo: '', endereco: 0, rua: '', numero: '', bairro: '', referencia: '', localizacao: '', ...e } });

/** O que a IA faria com o que o cliente disse (por palavras — o bastante para conduzir o pedido como a de verdade). */
function plano(texto: string): Passo[] {
  const t = texto.toLowerCase();
  const p: Passo[] = [];
  const quero = /quero (\d+) ([^#\n]+?)\s*(#|\n|$)/.exec(t);
  if (quero) p.push({ nome: 'ver_pedido', entrada: { motivo: 'começar o pedido' } }, mexer({ acao: 'adicionar', produto: quero[2].trim(), quantidade: Number(quero[1]) }));
  const mais = /\be (um|uma) ([^#\n]+?)\s*(#|\n|$)/.exec(t);
  if (mais) p.push(mexer({ acao: 'adicionar', produto: mais[2].trim(), quantidade: 1 }));
  if (/só isso/.test(t)) p.push(mexer({ acao: 'fechar' }));
  if (/capricha/.test(t)) p.push(mexer({ acao: 'observacao_do_pedido', observacao: 'capricha' }));
  const end = /entrega na ([^,#\n]+), (\d+), ([^#\n]+?)\s*(#|\n|$)/.exec(t);
  if (end) p.push(entrega({ tipo: 'entrega', rua: end[1].trim(), numero: end[2], bairro: end[3].trim() }));
  const ref = /referência ([^#\n]+?)\s*(#|\n|$)/.exec(t);
  if (ref) p.push(entrega({ referencia: ref[1].trim() }));
  const nome = /meu nome é ([^#\n]+?)\s*(#|\n|$)/.exec(texto);
  if (nome) p.push({ nome: 'definir_nome', entrada: { nome: nome[1].trim() } });
  const troco = /dinheiro, troco pra (\d+)/.exec(t);
  if (troco) p.push({ nome: 'definir_pagamento', entrada: { forma: 'dinheiro', troco: troco[1], semTroco: false } });
  if (/pode registrar/.test(t)) p.push({ nome: 'ver_pedido', entrada: { motivo: 'registrar' } }, { nome: 'registrar_pedido', entrada: { versao: 0 } });
  return p;
}

const problemasDaIa: string[] = [];

/** A próxima resposta da IA para esta conversa com o modelo. */
function respostaDaIa(pedido: any): { conteudo: any[]; parou: string; texto: string } {
  const { textos, feitas } = vezDeAgora(pedido.messages ?? []);
  const texto = textos.join('\n');
  const passos = plano(texto);
  let j = 0;
  for (let k = 0; k < passos.length; k++) {
    const s = passos[k];
    if (j < feitas.length && feitas[j].nome === s.nome) {
      const f = feitas[j++];
      // A recusa vem também DENTRO de uma resposta 200 (`{ ok: false, motivo }`) — conta como problema.
      if (!f.ok || f.dados?.ok === false) problemasDaIa.push(`${s.nome}(${s.entrada?.acao ?? ''}) recusada: ${String(f.dados?.motivo ?? '')} ${String(f.dados?.mensagem ?? JSON.stringify(f.dados)).slice(0, 140)}`);
      const campo = String(f.dados?.pedido?.proximo?.campo ?? '');
      // O Regem conduz: um lanche pede os extras ("Não, obrigado" conclui).
      if (s.nome === 'mexer_no_pedido' && s.entrada.acao === 'adicionar' && /^extras/.test(campo)) passos.splice(k + 1, 0, mexer({ acao: 'concluir' }));
      continue;
    }
    if (s.nome === 'registrar_pedido') s.entrada.versao = Number(feitas.find((f) => f.nome === 'ver_pedido')?.dados?.pedido?.versao ?? 0);
    const id = `toolu_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    return { conteudo: [{ type: 'tool_use', id, name: s.nome, input: s.entrada }], parou: 'tool_use', texto: '' };
  }
  const marcas = [...new Set(texto.match(/#c\d+m\d+b?/g) ?? [])];
  const reg = feitas.find((f) => f.nome === 'registrar_pedido');
  const frase = reg ? (reg.ok && reg.dados?.ok !== false ? 'Pedido registrado!' : `Não consegui registrar (${JSON.stringify(reg.dados).slice(0, 120)})`) : 'Certo!';
  const t = `${frase} ${marcas.join(' ')}`.trim();
  return { conteudo: [{ type: 'text', text: t }], parou: 'end_turn', texto: t };
}

// ── a noite ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface Envio {
  t: number;
  caminho: string;
  instancia: string;
  numero: string;
  texto: string;
}

descrever('a noite simulada do atendente (carga)', () => {
  const direto = new Pool({ connectionString: URL_PG, max: 4 });
  const q = async (s: string, p: any[] = []) => (await direto.query(s, p)).rows;
  const envios: Envio[] = [];
  const avisos: string[] = [];
  let evolution: Server;
  let proxy: ChildProcess | null = null;
  let app: any;
  let base = '';
  const lojas: Array<{ t: string; instancia: string; principal: string; bebida: string }> = [];

  beforeAll(async () => {
    // A Evolution de mentira: guarda o que sai e responde como a 2.3.x (o id do envio), depois de ~250 ms.
    let n = 0;
    evolution = createServer((req, res) => {
      let corpo = '';
      req.on('data', (c) => (corpo += c));
      req.on('end', () => {
        const caminho = String(req.url ?? '');
        let j: any = {};
        try {
          j = JSON.parse(corpo || '{}');
        } catch {
          j = {};
        }
        const numero = String(j.number ?? '').replace(/\D/g, '');
        if (caminho.startsWith('/message/send')) {
          const texto = String(j.text ?? j.name ?? j.caption ?? '') + (Array.isArray(j.values) ? ` [${j.values.join(' | ')}]` : '');
          envios.push({ t: Date.now(), caminho: caminho.split('/')[2] ?? caminho, instancia: decodeURIComponent(caminho.split('/')[3] ?? ''), numero, texto });
        }
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ key: { id: `EV${++n}`, remoteJid: `${numero}@s.whatsapp.net`, fromMe: true }, status: 'PENDING' }));
        }, EVOLUTION_MS);
      });
    });
    await new Promise<void>((r) => evolution.listen(0, '127.0.0.1', () => r()));
    const portaEvolution = (evolution.address() as AddressInfo).port;

    // A distância até o banco: o proxy que atrasa cada pacote nos dois sentidos.
    const pg = new URL(URL_PG!);
    let urlDoApp = URL_PG!;
    if (ATRASO_MS > 0) {
      const portaProxy = 20000 + Math.floor(Math.random() * 20000);
      const script = process.env.CARGA_PROXY || join(__dirname, '../../../scripts/atraso-tcp.mjs');
      proxy = spawn(process.execPath, [script, String(portaProxy), pg.hostname, pg.port || '5432', String(ATRASO_MS)], { stdio: ['ignore', 'pipe', 'inherit'] });
      await new Promise<void>((r, f) => {
        proxy!.stdout!.on('data', (d) => String(d).includes('pronto') && r());
        proxy!.on('exit', (c) => f(new Error(`proxy saiu (${c})`)));
      });
      const u = new URL(URL_PG!);
      u.hostname = '127.0.0.1';
      u.port = String(portaProxy);
      urlDoApp = u.toString();
    }

    Object.assign(process.env, {
      DATABASE_URL: urlDoApp,
      JWT_SECRET: `jwt-carga-${randomUUID()}`,
      CLIENTE_TOKEN_SECRET: `cliente-carga-${randomUUID()}`,
      BOT_RESOLVER_SECRET: SENHA,
      ATENDENTE_NO_REGEM: '1',
      ATENDENTE_CANAIS: '',
      EVOLUTION_API_URL: `http://127.0.0.1:${portaEvolution}`,
      EVOLUTION_API_KEY: 'chave-de-mentira',
      PIX_SIMULADO: 'true',
      NODE_ENV: 'test',
    });
    delete process.env.EDGE_MODE;
    delete process.env.N8N_ROBO_WEBHOOK_URL;
    delete process.env.N8N_BOT_CLOUD_WEBHOOK_URL;

    // As duas lojas (como a do `robo-pedido-pg.spec`): lanches e pizzas, entrega por bairro, dinheiro e Pix.
    for (const [nome, principal, preco, bebida, precoBebida] of [
      ['Lanchonete Carga A', 'X-Bacon', 25.9, 'Coca lata', 6],
      ['Pizzaria Carga B', 'Pizza Calabresa', 49.9, 'Guaraná 2L', 12],
    ] as const) {
      const t = (await q(`insert into empresa (nome) values ($1) returning id`, [nome]))[0].id as string;
      const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]))[0].id as string;
      const cat = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Lanches') returning id`, [t]))[0].id as string;
      const beb = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Bebidas') returning id`, [t]))[0].id as string;
      const instancia = `carga-${randomUUID().slice(0, 8)}`;
      await q(
        `insert into cardapio_config (tenant_id, unidade_id, token, ativo, aberto, modo, tipo_delivery, tipo_retirada, area_modo, pedido_minimo, pagamentos,
           evolution_instancia, tempo_entrega_min, provedor, robo_ativo, nome_publico)
         values ($1,$2,$3,true,true,'retirada',true,true,'bairro',20,'["pix","entrega"]'::jsonb,$4,40,'evolution',true,$5)`,
        [t, u, `tk-${randomUUID()}`, instancia, nome],
      );
      await q(`insert into cardapio_bairro (tenant_id, unidade_id, nome, taxa) values ($1,$2,'Centro',5)`, [t, u]);
      for (const [p, v, c] of [
        [principal, preco, cat],
        [bebida, precoBebida, beb],
      ] as const)
        await q(`insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque, disponivel_cardapio) values ($1,$2,$3,$4,false,false,true)`, [t, p, c, v]);
      lojas.push({ t, instancia, principal: principal.toLowerCase(), bebida: bebida.toLowerCase() });
    }
    // Banco de teste reaproveitado: a resposta que uma rodada anterior deixou pela metade (o teste encerrado no meio) seria
    // retomada nesta, com a ficha de outra senha — fecha antes de começar.
    await q(`update atendente_resposta set situacao = 'falhou' where situacao = 'respondendo'`).catch(() => {});
    await q(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`).catch(() => {});

    // O Regem inteiro, como na nuvem (o import depois das variáveis: há quem as leia ao carregar).
    const { NestFactory } = await import('@nestjs/core');
    const { AppModule } = await import('../../app.module');
    const { IaEmpresaService } = await import('../ia/ia-empresa.service');
    const guardar = (nivel: string) => (m: any, ...r: any[]) => avisos.push(`${nivel} ${[m, ...r].map((x) => (typeof x === 'string' ? x : x?.message ?? JSON.stringify(x))).join(' ').slice(0, 300)}`);
    app = await NestFactory.create(AppModule, {
      logger: { log: () => undefined, error: guardar('ERRO'), warn: guardar('AVISO'), debug: () => undefined, verbose: () => undefined, fatal: guardar('FATAL') } as any,
      abortOnError: false,
    });
    const ia = app.get(IaEmpresaService);
    ia.pedir = async (_t: string, p: any) => {
      await dormir(entre(IA_MS));
      const r = respostaDaIa(p);
      return { ...r, recusou: false, origem: 'distribuicao', uso: { entrada: 8, cacheEscrita: 3000, cacheLeitura: 28000, saida: 300 } };
    };
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  });

  afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    proxy?.kill();
    evolution?.close();
    await direto.end();
  });

  it('do "boa noite" ao "Pode registrar", com todos os clientes ao mesmo tempo', async () => {
    const { DRIZZLE } = await import('../../db/drizzle.module');
    const { AtendenteService } = await import('./atendente.service');
    const db: any = app.get(DRIZZLE);
    const pool: any = db.$client ?? db.session?.client ?? null; // drizzle 0.33: o pool fica na sessão
    const vagas: any = (app.get(AtendenteService) as any).vagas;
    const atraso = monitorEventLoopDelay({ resolution: 20 });
    atraso.enable();
    const amostras: Array<{ t: number; esperaPool: number; conexoes: number; livres: number; fila: number }> = [];
    const amostrador = setInterval(() => amostras.push({ t: Date.now(), esperaPool: pool?.waitingCount ?? -1, conexoes: pool?.totalCount ?? -1, livres: vagas?.livres ?? -1, fila: vagas?.espera?.length ?? -1 }), 250);

    const mandados: Array<{ cliente: number; marca: string; t: number; texto: string; numero: string }> = [];
    const latencias: Record<string, number[]> = { primeira: [], meio: [], noMeioDaResposta: [], registrar: [] };
    const semResposta: string[] = [];
    const clientes: Array<{ i: number; numero: string; loja: number; terminou: boolean; ms: number }> = [];
    const inicio = Date.now();

    async function mandar(i: number, numero: string, loja: number, texto: string, id = `M${randomUUID().replace(/-/g, '').slice(0, 16)}`) {
      const inst = lojas[loja].instancia;
      const corpo = { event: 'messages.upsert', instance: inst, data: { key: { remoteJid: `${numero}@s.whatsapp.net`, fromMe: false, id }, pushName: `Cliente ${i}`, message: { conversation: texto } } };
      const res = await fetch(`${base}/publico/whatsapp/evolution/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-regem-evolution': createHmac('sha256', SENHA).update(`evolution:${inst}`).digest('hex') },
        body: JSON.stringify(corpo),
      });
      if (res.status !== 200) avisos.push(`WEBHOOK ${res.status} cliente ${i}`);
      const marca = (texto.match(/#c\d+m\d+b?/) ?? [''])[0];
      mandados.push({ cliente: i, marca, t: Date.now(), texto, numero });
      return id;
    }
    async function esperar(numero: string, achar: (e: Envio) => boolean, desde: number): Promise<number | null> {
      const fim = Date.now() + ESPERA_RESPOSTA_MS;
      while (Date.now() < fim) {
        const e = envios.find((x) => x.numero === numero && x.t >= desde && achar(x));
        if (e) return e.t;
        await dormir(150);
      }
      return null;
    }

    async function cliente(i: number) {
      await dormir(Math.floor((i / CLIENTES) * JANELA_MS));
      const loja = i % 2;
      const L = lojas[loja];
      const numero = `55219${PREFIXO}${String(100000 + i).slice(1)}`; // 13 dígitos; o prefixo muda a cada rodada
      const reg = { i, numero, loja, terminou: false, ms: 0 };
      clientes.push(reg);
      const t0 = Date.now();
      const juntar = i % 4 === 1; // manda o pedido em duas mensagens seguidas
      const noMeio = i % 5 === 2; // escreve de novo enquanto a resposta é preparada
      const repetida = i % 20 === 7; // a Evolution entrega a mesma mensagem duas vezes
      const roteiro = [
        `boa noite #c${i}m1`,
        `quero 2 ${L.principal} #c${i}m2`,
        `e ${loja === 0 ? 'uma' : 'um'} ${L.bebida} #c${i}m3`,
        `só isso #c${i}m4`,
        `entrega na Rua A, 10, Centro #c${i}m5`,
        `referência portão azul #c${i}m6`,
        `meu nome é Cliente ${i} #c${i}m7`,
        `dinheiro, troco pra 200 #c${i}m8`,
      ];
      for (let k = 0; k < roteiro.length; k++) {
        const texto = roteiro[k];
        const marca = (texto.match(/#c\d+m\d+/) ?? [''])[0];
        const t = Date.now();
        const id = await mandar(i, numero, loja, texto);
        if (k === 1 && juntar) {
          await dormir(800);
          await mandar(i, numero, loja, `por favor #c${i}m2b`);
        }
        if (k === 6 && repetida) {
          await dormir(1500);
          await mandar(i, numero, loja, texto, id);
        }
        let extra: Promise<void> | null = null;
        if (k === 3 && noMeio) {
          extra = (async () => {
            await dormir(4500);
            const te = Date.now();
            await mandar(i, numero, loja, `ah, e capricha #c${i}m4b`);
            const r = await esperar(numero, (e) => e.texto.includes(`#c${i}m4b`), te);
            if (r == null) semResposta.push(`#c${i}m4b`);
            else latencias.noMeioDaResposta.push(r - te);
          })();
        }
        const r = await esperar(numero, (e) => e.texto.includes(marca + ' ') || e.texto.endsWith(marca), t);
        if (extra) await extra;
        if (r == null) {
          semResposta.push(marca);
          reg.ms = Date.now() - t0;
          return;
        }
        (k === 0 ? latencias.primeira : latencias.meio).push(r - t);
        await dormir(entre(PENSAR_MS));
      }
      const t = Date.now();
      await mandar(i, numero, loja, 'Pode registrar');
      const r = await esperar(numero, (e) => /Pedido registrado!|Não consegui registrar/.test(e.texto), t);
      if (r == null) semResposta.push(`#c${i}registrar`);
      else latencias.registrar.push(r - t);
      reg.terminou = r != null;
      reg.ms = Date.now() - t0;
    }

    await Promise.all(Array.from({ length: CLIENTES }, (_, k) => cliente(k + 1)));
    await dormir(5000);
    clearInterval(amostrador);
    atraso.disable();
    const duracao = Date.now() - inicio;

    // ── a conferência ───────────────────────────────────────────────────────────────────────────────────────────────────
    const doNumero = new Map(clientes.map((c) => [c.numero, c.i]));
    const misturadas: string[] = [];
    const respondidas = new Map<string, number>();
    for (const e of envios) {
      for (const m of e.texto.match(/#c\d+m\d+b?/g) ?? []) {
        const dono = Number(/#c(\d+)m/.exec(m)![1]);
        if (doNumero.get(e.numero) !== dono) misturadas.push(`${m} foi para o cliente ${doNumero.get(e.numero) ?? e.numero}`);
        respondidas.set(m, (respondidas.get(m) ?? 0) + 1);
      }
    }
    const emDobro = [...respondidas.entries()].filter(([, n]) => n > 1).map(([m, n]) => `${m} ×${n}`);
    const marcasMandadas = [...new Set(mandados.map((m) => m.marca).filter(Boolean))];
    const perdidas = marcasMandadas.filter((m) => !respondidas.has(m));
    const tenants = lojas.map((l) => l.t);
    const pedidos = await q(
      `select tenant_id, cliente_telefone, total, itens::text as itens from pedido_externo where tenant_id = any($1::uuid[])`,
      [tenants],
    );
    // O pedido guarda o telefone sem o 55: compara pelos 11 últimos dígitos.
    const pelos11 = new Map(clientes.map((c) => [c.numero.slice(-11), c.i]));
    const pedidoErrado = pedidos.filter((p: any) => {
      const i = pelos11.get(String(p.cliente_telefone).replace(/\D/g, '').slice(-11));
      if (i == null) return true;
      const L = lojas[i % 2];
      return p.tenant_id !== L.t || !String(p.itens).toLowerCase().includes(L.principal);
    });
    const turnos = await q(`select trilha from atendente_turno where tenant_id = any($1::uuid[])`, [tenants]);
    const respostas = await q(`select situacao, count(*)::int as n from atendente_resposta where tenant_id = any($1::uuid[]) group by 1`, [tenants]).catch((e) => [{ erro: e.message }]);
    const tr = turnos.map((r: any) => r.trilha ?? {});
    const porFerramenta: Record<string, number[]> = {};
    for (const x of tr) for (const f of x.ferramentas ?? []) (porFerramenta[f.nome] ??= []).push(f.ms);
    const contagemAvisos: Record<string, number> = {};
    for (const a of avisos) {
      const k = a.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, '<uuid>').replace(/\d{6,}/g, '<n>').slice(0, 160);
      contagemAvisos[k] = (contagemAvisos[k] ?? 0) + 1;
    }

    const relatorio = {
      configuracao: { clientes: CLIENTES, janelaS: JANELA_MS / 1000, atrasoPorSentidoMs: ATRASO_MS, iaMs: IA_MS, pensarMs: PENSAR_MS, simultaneas: Number(process.env.ATENDENTE_SIMULTANEOS ?? 30) },
      duracaoS: Math.round(duracao / 1000),
      clientesQueTerminaram: clientes.filter((c) => c.terminou).length,
      mensagensMandadas: mandados.length,
      enviosDoRegem: envios.length,
      pedidosRegistrados: pedidos.length,
      conferencia: { misturadas: misturadas.slice(0, 20), nMisturadas: misturadas.length, emDobro: emDobro.slice(0, 20), nEmDobro: emDobro.length, perdidas: perdidas.slice(0, 20), nPerdidas: perdidas.length, semResposta: semResposta.slice(0, 20), nSemResposta: semResposta.length, pedidoErrado: pedidoErrado.length },
      clienteEspera: {
        primeiraMensagem: resumo(latencias.primeira),
        noMeio: resumo(latencias.meio),
        escreveuNoMeioDaResposta: resumo(latencias.noMeioDaResposta),
        podeRegistrar: resumo(latencias.registrar),
      },
      motor: {
        respostas: tr.length,
        ms: resumo(tr.map((x: any) => x.ms)),
        msInstrucoes: resumo(tr.map((x: any) => x.msInstrucoes)),
        msContexto: resumo(tr.map((x: any) => x.msContexto)),
        msResposta: resumo(tr.map((x: any) => x.msResposta)),
        ferramentas: Object.fromEntries(Object.entries(porFerramenta).map(([k, v]) => [k, resumo(v)])),
        travas: tr.filter((x: any) => x.trava).length,
        falhas: tr.filter((x: any) => x.falha).map((x: any) => x.falha),
        chegaramNoMeio: tr.reduce((s: number, x: any) => s + (x.chegaramNoMeio ?? 0), 0),
        situacoes: respostas,
      },
      recursos: {
        esperaPeloBancoMax: Math.max(...amostras.map((a) => a.esperaPool)),
        esperaPeloBancoP90: pct(amostras.map((a) => a.esperaPool), 90),
        esperaPeloBancoP99: pct(amostras.map((a) => a.esperaPool), 99),
        segundosComFilaNoBanco: Math.round(amostras.filter((a) => a.esperaPool > 0).length / 4),
        segundosComFilaNoBancoDe5: Math.round(amostras.filter((a) => a.esperaPool >= 5).length / 4),
        conexoesMax: Math.max(...amostras.map((a) => a.conexoes)),
        respostasAoMesmoTempoMax: Math.max(...amostras.map((a) => 30 - a.livres + 0)),
        filaDoMotorMax: Math.max(...amostras.map((a) => a.fila)),
        atrasoDoProcessoP99Ms: Math.round(atraso.percentile(99) / 1e6),
        atrasoDoProcessoMaxMs: Math.round(atraso.max / 1e6),
      },
      problemasDaIa: [...new Set(problemasDaIa)].slice(0, 15),
      avisos: Object.entries(contagemAvisos).sort((a, b) => b[1] - a[1]).slice(0, 25),
    };
    const saida = process.env.CARGA_SAIDA;
    if (saida) writeFileSync(saida, JSON.stringify(relatorio, null, 2));
    console.log(JSON.stringify(relatorio, null, 2));

    expect(relatorio.conferencia.nMisturadas).toBe(0);
    expect(relatorio.conferencia.nPerdidas).toBe(0);
    expect(relatorio.conferencia.nEmDobro).toBe(0);
    expect(relatorio.conferencia.pedidoErrado).toBe(0);
    expect(relatorio.clientesQueTerminaram).toBe(CLIENTES);
  });
});
