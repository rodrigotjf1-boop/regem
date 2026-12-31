import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { PerguntaDoPerfilProcessor } from './pergunta-do-perfil.processor';
import { WhatsappProvedorService } from './whatsapp-provedor.service';
import { linkDaPrivacidade } from './links-do-robo';
import {
  OPCOES_DO_PERFIL,
  TEXTO_DEPOIS_DO_PERFIL,
  VERSAO_DA_PERGUNTA,
  perguntaNaFicha,
  portaoDoPerfil,
  reservarPergunta,
  textoDaPerguntaDoPerfil,
} from '../perfil-cliente/pergunta-do-perfil';
import { clienteFoiAvisado } from '../perfil-cliente/aviso-do-perfil';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PERGUNTA DO PERFIL PELO WHATSAPP (pedido do dono de 30/12/2026; mig 665), contra o Postgres real: quem recebe, uma pergunta por
// cliente, a resposta gravada com o texto lido, a mudança de ideia e o ajuste. As tabelas só da nuvem (e uma cópia da `pedido_envio`,
// que a 665 ganha um índice) sobem num schema SÓ DESTE TESTE, sem chave para as compartilhadas (LIC-088, ERR-451).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pergunta-do-perfil-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const MIGS = join(__dirname, '../../../../database/migrations');
const semFkCompartilhada = (s: string) =>
  s.replace(/\s+references\s+(empresa|unidade|cliente|cupom)\s*\(\s*id\s*\)(\s+on\s+delete\s+(cascade|set null))?/gi, '');
const LINK = linkDaPrivacidade();

descrever('a pergunta do perfil (Postgres)', () => {
  const SCHEMA = `teste_pergunta_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = new Pool({ connectionString: URL_PG });
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public`, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const enviados: any[] = [];
  let falhar = false;
  const cloud: any = {
    enviarOpcoes: async (t: string, para: string, texto: string, opcoes: any[]) => {
      if (falhar) throw new Error('a Meta recusou');
      enviados.push({ t, para, texto, opcoes });
      await q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto) values ($1,$2,'saida','interactive',$3)`, [t, para, texto]);
    },
  };
  const rotina = new PerguntaDoPerfilProcessor(db, cloud);
  const auditados: any[] = [];
  const ajustes = new WhatsappProvedorService(db, { registrar: async (a: any) => void auditados.push(a) } as any, {} as any, {} as any);
  const empresas: string[] = [];
  const antes = process.env.PERFIL_SO_COM_AVISO;
  // Cada arquivo na sua transação, com a trava da empresa, e a 344 só quando falta a tabela (ERR-539).
  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        if (!(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(semFkCompartilhada(readFileSync(join(MIGS, arq), 'utf8'))));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    await admin.query(`create schema ${SCHEMA}`);
    await pool.query('create table pedido_envio (like public.pedido_envio including defaults)');
    for (const m of [
      '215_whatsapp_mensagem.sql',
      '342_robo_pausa_e_config.sql',
      '344_robo_carrinho.sql',
      '347_aviso_de_atraso.sql',
      '349_lembrete_do_carrinho.sql',
      '363_robo_mudanca_do_pedido.sql',
      '459_perfil_do_cliente.sql',
      '463_cliente_evento_sensibilidade.sql',
      '466_cardapio_interacao.sql',
      '489_cliente_aviso_perfil.sql',
      '665_pergunta_do_perfil.sql',
      '665_pergunta_do_perfil.sql', // idempotente: roda de novo sem erro
    ])
      await aplicar(m);
    await pool.query('alter table robo_config add column if not exists conferir_entrega boolean not null default false');
  }, 60_000);
  beforeEach(() => {
    process.env.PERFIL_SO_COM_AVISO = '1';
    enviados.length = 0;
    auditados.length = 0;
    falhar = false;
  });
  afterAll(async () => {
    if (antes === undefined) delete process.env.PERFIL_SO_COM_AVISO;
    else process.env.PERFIL_SO_COM_AVISO = antes;
    if (empresas.length) await pool.query('delete from public.empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    await pool.end();
    await admin.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    await admin.end();
  }, 60_000);

  let seq = 0;
  /** A loja: a API oficial, o módulo ligado e a pergunta ligada (ou não). */
  async function loja(o: { provedor?: string; pergunta?: boolean; modulo?: boolean } = {}) {
    const t = (await q(`insert into empresa (nome) values ('teste pergunta do perfil') returning id`))[0].id as string;
    empresas.push(t);
    const provedor = o.provedor ?? 'cloud';
    await q(`insert into cardapio_config (tenant_id, token, ativo, robo_ativo, provedor, wa_cloud_phone_id) values ($1,$2,true,true,$3,$4)`, [
      t,
      `tk-${randomUUID()}`,
      provedor,
      provedor === 'cloud' ? `pn-${randomUUID().slice(0, 8)}` : null,
    ]);
    await q(`insert into robo_config (tenant_id, pergunta_perfil) values ($1,$2)`, [t, o.pergunta ?? true]);
    await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, null, 'perfil_cliente', $2)`, [t, o.modulo ?? true]);
    return t;
  }
  type Pessoa = { id: string; noPedido: string; naConversa: string };
  async function pessoa(t: string, o: { escreveuMin?: number | null } = {}): Promise<Pessoa> {
    const noPedido = `2198${String(++seq).padStart(7, '0')}`; // o cadastro e o pedido guardam sem o 55
    const naConversa = `55${noPedido}`; // a conversa, com
    const id = (await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Cliente de Teste',$2) returning id`, [t, noPedido]))[0].id as string;
    if (o.escreveuMin !== null) await fala(t, naConversa, 'entrada', 'oi', o.escreveuMin ?? 10);
    return { id, noPedido, naConversa };
  }
  const fala = (t: string, telefone: string, direcao: string, texto: string, min = 0) =>
    q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, criado_em) values ($1,$2,$3,'text',$4, now() - make_interval(mins => $5))`, [t, telefone, direcao, texto, min]);
  const pedido = async (t: string, p: Pessoa, o: { min?: number; canal?: string; tipo?: string; status?: string; telefone?: string } = {}) =>
    (
      await q(
        `insert into pedido_externo (tenant_id, canal, external_id, tipo, status, cliente_nome, cliente_telefone, cliente_id, total, confirmado_em)
         values ($1,$2,$3,$4,$5,'Cliente de Teste',$6,$7,50, now() - make_interval(mins => $8)) returning id`,
        [t, o.canal ?? 'cardapio', `e2e-${randomUUID()}`, o.tipo ?? 'entrega', o.status ?? 'confirmado', o.telefone ?? p.noPedido, p.id, o.min ?? 6],
      )
    )[0].id as string;
  const meus = (t: string) => enviados.filter((e) => e.t === t);
  const responder = (t: string, p: Pessoa, texto: string, opcaoId: string | null = null) => portaoDoPerfil(db, { tenantId: t, telefone: p.naConversa, texto, opcaoId, link: LINK });
  const naoAnalisar = async (p: Pessoa) =>
    (await q(`select valor from cliente_escolha where cliente_id = $1 and escolha = 'nao_analisar' order by em desc limit 1`, [p.id]))[0]?.valor ?? null;
  const avisos = (p: Pessoa) => q(`select versao, resposta, origem, texto from cliente_aviso_perfil where cliente_id = $1 order by em`, [p.id]);

  it('quem recebe: o pedido do cardápio aceito há pouco, com a conversa aberta e parada; todo o resto fica de fora', async () => {
    const t = await loja();
    const sim: string[] = [];
    const nao: Record<string, string> = {};
    sim.push(await pedido(t, await pessoa(t)));
    sim.push(await pedido(t, await pessoa(t), { status: 'pronto' }));
    sim.push(await pedido(t, await pessoa(t), { status: 'despachado', min: 40 }));
    sim.push(await pedido(t, await pessoa(t), { tipo: 'retirada' }));
    nao.anotaai = await pedido(t, await pessoa(t), { canal: 'anotaai' });
    nao.ifood = await pedido(t, await pessoa(t), { canal: 'ifood' });
    nao.cedo = await pedido(t, await pessoa(t), { min: 1 });
    nao.tarde = await pedido(t, await pessoa(t), { min: 120 });
    nao.semAceite = await pedido(t, await pessoa(t), { status: 'novo' });
    nao.concluido = await pedido(t, await pessoa(t), { status: 'concluido' });
    nao.cancelado = await pedido(t, await pessoa(t), { status: 'cancelado' });
    nao.retiradaPronta = await pedido(t, await pessoa(t), { tipo: 'retirada', status: 'pronto' });
    nao.semConversa = await pedido(t, await pessoa(t, { escreveuMin: null }));
    nao.conversaVelha = await pedido(t, await pessoa(t, { escreveuMin: 25 * 60 }));
    const falando = await pessoa(t);
    await fala(t, falando.naConversa, 'saida', 'seu pedido foi aceito', 1);
    nao.conversaAndando = await pedido(t, falando);
    // Pediu para outra pessoa: o telefone do pedido não é o do cadastro de quem estava com a conta aberta.
    const outra = await pessoa(t);
    nao.telefoneDeOutraPessoa = await pedido(t, await pessoa(t), { telefone: outra.noPedido });
    const montando = await pessoa(t);
    await q(`insert into robo_carrinho (tenant_id, telefone, telefone_chave, status) values ($1,$2,$3,'aberto')`, [t, montando.naConversa, montando.noPedido]);
    nao.montandoOutroPedido = await pedido(t, montando);
    const jaViu = await pessoa(t);
    await q(`insert into cliente_aviso_perfil (tenant_id, cliente_id, versao, texto, resposta, origem) values ($1,$2,'2026-11-22','x','continuou','cardapio_entrada')`, [t, jaViu.id]);
    nao.jaViuNoCardapio = await pedido(t, jaViu);
    const naoQuer = await pessoa(t);
    await q(`insert into cliente_escolha (tenant_id, cliente_id, escolha, valor, origem, texto) values ($1,$2,'nao_analisar',true,'cardapio_perfil','x')`, [t, naoQuer.id]);
    nao.pediuParaNaoAnalisar = await pedido(t, naoQuer);
    for (const [nome, o] of Object.entries({ desligada: { pergunta: false }, semModulo: { modulo: false }, porQrCode: { provedor: 'evolution' } })) {
      const l = await loja(o);
      nao[nome] = await pedido(l, await pessoa(l));
    }
    const ids = (await rotina.candidatos()).map((c) => c.pedidoId);
    for (const id of sim) expect(ids).toContain(id);
    expect(Object.keys(nao).filter((k) => ids.includes(nao[k]))).toEqual([]);
  });

  it('manda uma vez, no número da conversa, com o texto e os dois botões; a volta seguinte não repete', async () => {
    const t = await loja();
    const p = await pessoa(t);
    const id = await pedido(t, p);
    await rotina.perguntar();
    expect(meus(t)).toEqual([{ t, para: p.naConversa, texto: textoDaPerguntaDoPerfil(LINK), opcoes: OPCOES_DO_PERFIL }]);
    expect(await q(`select destino, acao, resultado, motivo from pedido_envio where pedido_id = $1`, [id])).toEqual([
      { destino: 'cliente_whatsapp', acao: 'perguntar_perfil', resultado: 'enviado', motivo: null },
    ]);
    await q(`update whatsapp_mensagem set criado_em = now() - interval '10 minutes' where tenant_id = $1`, [t]);
    await pedido(t, p); // outro pedido no mesmo dia
    await rotina.perguntar();
    expect(meus(t)).toHaveLength(1);
  });

  it('duas réplicas ao mesmo tempo, com dois pedidos do mesmo cliente: uma pergunta só', async () => {
    const t = await loja();
    const p = await pessoa(t);
    const a = await pedido(t, p);
    const b = await pedido(t, p);
    const reservas = await Promise.all([a, b, a, b].map((pedidoId) => reservarPergunta(db, { tenantId: t, unidadeId: null, pedidoId, clienteId: p.id })));
    expect(reservas.filter(Boolean)).toHaveLength(1);
  });

  it('sem resposta: de novo só depois de 7 dias, noutro pedido, e no máximo duas vezes', async () => {
    const t = await loja();
    const p = await pessoa(t);
    const cabe = async () => (await rotina.candidatos()).some((c) => c.clienteId === p.id);
    const perguntadoHa = async (dias: number) => {
      const id = await pedido(t, p, { status: 'concluido' });
      await q(`insert into pedido_envio (tenant_id, pedido_id, destino, acao, resultado, criado_em) values ($1,$2,'cliente_whatsapp','perguntar_perfil','enviado', now() - make_interval(days => $3))`, [t, id, dias]);
    };
    await pedido(t, p);
    await perguntadoHa(6);
    expect(await cabe()).toBe(false);
    await q(`update pedido_envio set criado_em = now() - interval '8 days' where tenant_id = $1`, [t]);
    expect(await cabe()).toBe(true);
    await perguntadoHa(30);
    expect(await cabe()).toBe(false);
  });

  it('a Meta recusou: fica "falhou" e não gasta a vez do cliente — o próximo pedido pergunta', async () => {
    const t = await loja();
    const p = await pessoa(t);
    const id = await pedido(t, p);
    falhar = true;
    await rotina.perguntar();
    expect(await q(`select resultado, motivo from pedido_envio where pedido_id = $1`, [id])).toEqual([{ resultado: 'falhou', motivo: 'a Meta recusou' }]);
    falhar = false;
    await rotina.perguntar();
    expect(meus(t)).toEqual([]); // o mesmo pedido não tenta de novo
    await pedido(t, p);
    await rotina.perguntar();
    expect(meus(t)).toHaveLength(1);
  });

  it('com alguém da equipe na conversa, não pergunta; e sem a regra do aviso, a rotina nem procura', async () => {
    const t = await loja();
    const p = await pessoa(t);
    await pedido(t, p);
    await q(`insert into atendimento_chamado (tenant_id, tipo, telefone, status) values ($1,'humano',$2,'aberto')`, [t, p.naConversa]);
    await rotina.perguntar();
    expect(meus(t)).toEqual([]);
    delete process.env.PERFIL_SO_COM_AVISO;
    const outra = await loja();
    await pedido(outra, await pessoa(outra));
    expect(await rotina.perguntar()).toBe(0);
  });

  it('"Concordo": a prova com o texto que ele leu, o perfil liberado, e nenhuma permissão de oferta', async () => {
    const t = await loja();
    const p = await pessoa(t);
    await pedido(t, p);
    await rotina.perguntar();
    expect(await clienteFoiAvisado(db, t, p.id)).toBe(false);
    expect(await responder(t, p, 'Concordo', 'perfil_concordo')).toEqual({ tratou: true, responder: TEXTO_DEPOIS_DO_PERFIL.continuou, resposta: 'continuou' });
    expect(await avisos(p)).toEqual([{ versao: VERSAO_DA_PERGUNTA, resposta: 'continuou', origem: 'whatsapp', texto: textoDaPerguntaDoPerfil(LINK) }]);
    expect(await clienteFoiAvisado(db, t, p.id)).toBe(true);
    expect(await q(`select escolha from cliente_escolha where cliente_id = $1`, [p.id])).toEqual([]);
    expect(await q(`select 1 from marketing_consentimento where tenant_id = $1`, [t]).catch(() => [])).toEqual([]);
    // Tocou de novo: nada muda e a frase não se repete.
    expect(await responder(t, p, 'Concordo', 'perfil_concordo')).toEqual({ tratou: true, responder: null, resposta: 'continuou' });
    expect(await avisos(p)).toHaveLength(1);
  });

  it('"Não quero": vale como "não quero ser analisado" e apaga o perfil na hora; mudou de ideia, volta', async () => {
    const t = await loja();
    const p = await pessoa(t);
    await pedido(t, p);
    await rotina.perguntar();
    await q(`insert into cliente_perfil (cliente_id, tenant_id, ultimo_pedido_em, calculado_em, camadas) values ($1,$2,now(),now(),'{}'::jsonb)`, [p.id, t]);
    expect(await responder(t, p, 'Não quero', 'perfil_nao')).toMatchObject({ tratou: true, responder: TEXTO_DEPOIS_DO_PERFIL.recusou });
    expect(await naoAnalisar(p)).toBe(true);
    expect(await q(`select 1 from cliente_perfil where cliente_id = $1`, [p.id])).toEqual([]);
    expect(await responder(t, p, 'Concordo', 'perfil_concordo')).toMatchObject({ responder: TEXTO_DEPOIS_DO_PERFIL.continuou });
    expect(await naoAnalisar(p)).toBe(false);
    expect(await responder(t, p, 'Não quero', 'perfil_nao')).toMatchObject({ responder: TEXTO_DEPOIS_DO_PERFIL.recusou });
    expect(await naoAnalisar(p)).toBe(true);
  });

  it('escreveu em vez de tocar: vale se a pergunta foi a última mensagem da loja; depois de outra mensagem, não', async () => {
    const t = await loja();
    const p = await pessoa(t);
    await pedido(t, p);
    expect(await responder(t, p, 'sim')).toMatchObject({ tratou: false }); // nada foi perguntado
    await rotina.perguntar();
    expect(await responder(t, p, 'por que vocês querem isso?')).toMatchObject({ tratou: false }); // vai ao atendente
    await fala(t, p.naConversa, 'saida', 'Quer que eu coloque mais uma coca?');
    await q(`update whatsapp_mensagem set criado_em = criado_em + interval '1 second' where tenant_id = $1 and texto like 'Quer que eu%'`, [t]);
    expect(await responder(t, p, 'sim')).toMatchObject({ tratou: false }); // o "sim" é da coca
    await q(`delete from whatsapp_mensagem where tenant_id = $1 and texto like 'Quer que eu%'`, [t]);
    expect(await responder(t, p, 'sim, concordo')).toMatchObject({ tratou: true, resposta: 'continuou' });
    expect(await avisos(p)).toHaveLength(1);
  });

  it('o botão vale mesmo sem o registro da pergunta (90 dias, ou a resposta da Meta perdida); sem cadastro, não grava nada', async () => {
    const t = await loja();
    const p = await pessoa(t);
    expect(await responder(t, p, 'Concordo', 'perfil_concordo')).toMatchObject({ tratou: true, responder: TEXTO_DEPOIS_DO_PERFIL.continuou });
    expect(await avisos(p)).toHaveLength(1);
    const sem: Pessoa = { id: randomUUID(), noPedido: '21900000001', naConversa: '5521900000001' };
    expect(await responder(t, sem, 'Concordo', 'perfil_concordo')).toMatchObject({ tratou: true, responder: TEXTO_DEPOIS_DO_PERFIL.recusou });
    expect(await avisos(sem)).toEqual([]);
  });

  it('a resposta de uma loja não muda o cadastro do mesmo telefone noutra empresa', async () => {
    const [a, b] = [await loja(), await loja()];
    const pa = await pessoa(a);
    await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Mesmo Telefone',$2)`, [b, pa.noPedido]);
    await pedido(a, pa);
    await rotina.perguntar();
    await responder(a, pa, 'Concordo', 'perfil_concordo');
    expect((await q(`select distinct tenant_id from cliente_aviso_perfil where tenant_id = any($1::uuid[])`, [[a, b]])).map((x: any) => x.tenant_id)).toEqual([a]);
  });

  it('o plano: as mensagens pelo índice do telefone e as perguntas do cliente pelo índice do pedido, sem ler a tabela inteira', async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('set local enable_seqscan = off');
      const r: any = await drizzle(c).execute(sql`explain ${PerguntaDoPerfilProcessor.consulta()}`);
      const plano = (r.rows ?? r).map((l: any) => l['QUERY PLAN']).join('\n');
      expect(plano).toMatch(/whatsapp_mensagem_tenant_tel_idx[^\n]*\n\s*Index Cond: [^\n]*\(telefone = f\.forma\)/);
      expect(plano).toContain('uq_pedido_envio_perguntar_perfil');
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  });

  it('o ajuste: nasce desligado, só verdadeiro/falso, não mexe nos outros, vai à auditoria, e a tela lê o texto e os números', async () => {
    const t = await loja({ pergunta: false });
    const ator: any = { tenantId: t, colaboradorId: null, categoria: 'presidente' };
    const ler = async () => (await ajustes.roboConfig(t)).perguntaPerfil;
    expect(await ler()).toEqual({
      ligada: false,
      texto: textoDaPerguntaDoPerfil(LINK),
      opcoes: ['Concordo', 'Não quero'],
      regra: true,
      modulo: true,
      perguntados: 0,
      concordaram: 0,
      naoQuiseram: 0,
    });
    await expect(ajustes.salvarRoboConfig(ator, { perguntaPerfil: 'sim' })).rejects.toThrow();
    await ajustes.salvarRoboConfig(ator, { lembreteCarrinho: true });
    const r = await ajustes.salvarRoboConfig(ator, { perguntaPerfil: true });
    expect(r).toMatchObject({ lembreteCarrinho: true, perguntaPerfil: { ligada: true } });
    expect(auditados.map((a) => a.acao)).toContain('pergunta_perfil_ligada');
    const [sim, nao, calado] = [await pessoa(t), await pessoa(t), await pessoa(t)];
    for (const p of [sim, nao, calado]) await pedido(t, p);
    await rotina.perguntar();
    await responder(t, sim, 'Concordo', 'perfil_concordo');
    await responder(t, nao, 'Não quero', 'perfil_nao');
    expect(await ler()).toMatchObject({ perguntados: 3, concordaram: 1, naoQuiseram: 1 });
    const ficha = await perguntaNaFicha(db, t, calado.id);
    expect(ficha?.ligada).toBe(true);
    expect(Date.now() - new Date(ficha!.perguntadoEm!).getTime()).toBeLessThan(60_000);
    expect((await perguntaNaFicha(db, t, randomUUID()))?.perguntadoEm).toBeNull();
  });
});
