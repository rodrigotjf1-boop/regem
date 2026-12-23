import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ConferirEntregaProcessor } from './conferir-entrega.processor';
import { OPCOES_DA_CONFERENCIA, TEXTO_DEPOIS_DA_RESPOSTA, portaoDaConferencia, textoDaPergunta } from './conferir-entrega';
import { WhatsappProvedorService } from './whatsapp-provedor.service';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { ConfirmacaoDaFichaService } from '../vagas/confirmacao-da-ficha.service';
import { pausarPeloAtendente } from './robo-pausa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "CHEGOU TUDO CERTO?" DEPOIS DA ENTREGA (B1; mig 352), contra o Postgres real: quem recebe, a janela de 24 h, UMA
// pergunta por pedido, as três respostas (agradece; caso normal; caso urgente) e o ajuste. As tabelas do robô são só da
// nuvem: o teste aplica as migrations (o banco do CI é o de uma loja).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('conferir-entrega-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const NO_PEDIDO = '21987654321'; // o pedido guarda sem o 55
const NA_CONVERSA = '5521987654321'; // a conversa, com

descrever('"chegou tudo certo?" (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const enviados: any[] = [];
  let falhar = false;
  const cloud: any = {
    enviarOpcoes: async (t: string, para: string, texto: string, opcoes: any[]) => {
      if (falhar) throw new Error('a Meta recusou');
      enviados.push({ t, para, texto, opcoes });
    },
  };
  const rotina = new ConferirEntregaProcessor(db, cloud);
  const avisos: any[] = [];
  const emitir = (ev: string, p: any) => void avisos.push({ ev, p });
  const auditados: any[] = [];
  const ajustes = new WhatsappProvedorService(db, { registrar: async (a: any) => void auditados.push(a) } as any, {} as any, {} as any);
  const empresas: string[] = [];

  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        // A 344 com a `robo_carrinho` pronta não roda: o índice e o `alter` travariam a tabela duas vezes (ERR-539).
        if (!(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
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
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('215_whatsapp_mensagem.sql'), 'utf8'))));
    // A 363 (a mudança do pedido feito) altera o carrinho e o ajuste do robô (ERR-273: o `select()` do carrinho lê tudo).
    // A 379: o caso do "não chegou" fora do horário da equipe vira recado (ERR-273).
    for (const m of [
      '342_robo_pausa_e_config.sql',
      '344_robo_carrinho.sql',
      '347_aviso_de_atraso.sql',
      '349_lembrete_do_carrinho.sql',
      '352_conferir_entrega.sql',
      '363_robo_mudanca_do_pedido.sql',
      '431_robo_carrinho_confirmacao.sql', // a confirmação do cliente (`confirmado_versao`), que o `select()` do carrinho lê
      '379_horario_da_equipe.sql',
    ])
      await aplicar(m);
  });
  beforeEach(() => {
    enviados.length = 0;
    avisos.length = 0;
    falhar = false;
  });
  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['pedido_envio', 'atendimento_chamado', 'robo_pausa', 'robo_config', 'whatsapp_mensagem', 'pedido_externo', 'cardapio_config'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /** A loja: API oficial (ou não), com a pergunta ligada (ou não). */
  async function loja(o: { provedor?: string; conferir?: boolean } = {}) {
    const t = (await q(`insert into empresa (nome) values ('teste chegou tudo certo') returning id`))[0].id as string;
    empresas.push(t);
    await q(`insert into cardapio_config (tenant_id, token, ativo, robo_ativo, provedor, wa_cloud_phone_id) values ($1,$2,true,true,$3,$4)`, [
      t,
      `tk-${randomUUID()}`,
      o.provedor ?? 'cloud',
      (o.provedor ?? 'cloud') === 'cloud' ? `pn-${randomUUID().slice(0, 8)}` : null,
    ]);
    await q(`insert into robo_config (tenant_id, conferir_entrega) values ($1,$2)`, [t, o.conferir ?? true]);
    return t;
  }
  /** O pedido concluído há `min` minutos. */
  async function pedido(t: string, o: { min?: number; canal?: string; tipo?: string; status?: string; telefone?: string } = {}) {
    return (
      await q(
        `insert into pedido_externo (tenant_id, canal, external_id, numero, tipo, status, cliente_nome, cliente_telefone, total, concluido_em)
         values ($1,$2,$3,(floor(random()*90000)+10000)::int,$4,$5,'Renata Lima',$6,50, now() - make_interval(mins => $7)) returning id, numero`,
        [t, o.canal ?? 'cardapio', `e2e-${randomUUID()}`, o.tipo ?? 'entrega', o.status ?? 'concluido', o.telefone ?? NO_PEDIDO, o.min ?? 30],
      )
    )[0] as { id: string; numero: number };
  }
  /** O cliente escreveu à loja há `horas` horas (a janela da Meta). */
  const escreveu = (t: string, horas = 1) =>
    q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, criado_em) values ($1,$2,'entrada','text','oi', now() - make_interval(hours => $3))`, [
      t,
      NA_CONVERSA,
      horas,
    ]);
  const envios = (pedidoId: string) => q(`select acao, resultado, motivo from pedido_envio where pedido_id = $1 order by criado_em`, [pedidoId]);
  const meus = (t: string) => enviados.filter((e) => e.t === t);

  it('quem pode receber: entrega dos canais da loja, concluída há 20 min a 3 h, loja da API oficial com a pergunta ligada, conversa ABERTA', async () => {
    const t = await loja();
    const ok = await pedido(t);
    await escreveu(t);
    const ifood = await pedido(t, { canal: 'ifood' });
    const n99 = await pedido(t, { canal: '99food' });
    // O Anota Aí também fica de fora (decisão 9 da avaliação do pedido, 18/11/2026): o contato com o cliente é dele.
    const anotaai = await pedido(t, { canal: 'anotaai' });
    const retirada = await pedido(t, { tipo: 'retirada' });
    const cedo = await pedido(t, { min: 10 });
    const tarde = await pedido(t, { min: 200 });
    const aCaminho = await pedido(t, { status: 'despachado' });
    const semConversa = await pedido(t, { telefone: '21911112222' }); // o cliente nunca escreveu à loja (ERR-360)
    const qr = await loja({ provedor: 'evolution' });
    const daQr = await pedido(qr);
    await escreveu(qr);
    const desligada = await loja({ conferir: false });
    const daDesligada = await pedido(desligada);
    await escreveu(desligada);
    const lista = await rotina.candidatos();
    const ids = lista.map((c) => c.id);
    expect(ids).toContain(ok.id);
    expect(lista.find((c) => c.id === ok.id)?.para).toBe(NA_CONVERSA);
    for (const fora of [ifood, n99, anotaai, retirada, cedo, tarde, aCaminho, semConversa, daQr, daDesligada]) expect(ids).not.toContain(fora.id);
  });

  it('ERR-1891: a entrega marcada mais de 2 h depois da saída (no acerto) não recebe a pergunta; marcada na hora, recebe', async () => {
    const t = await loja();
    await escreveu(t);
    const naHora = await pedido(t);
    const noAcerto = await pedido(t);
    const semSaida = await pedido(t);
    await q(`update pedido_externo set despachado_em = concluido_em - interval '40 minutes', entregue_em = concluido_em where id = $1`, [naHora.id]);
    await q(`update pedido_externo set despachado_em = concluido_em - interval '3 hours', entregue_em = concluido_em where id = $1`, [noAcerto.id]);
    const ids = (await rotina.candidatos()).map((c) => c.id);
    expect(ids).toContain(naHora.id);
    expect(ids).toContain(semSaida.id);
    expect(ids).not.toContain(noAcerto.id);
  });

  it('ERR-360: 210 pedidos de quem não escreveu à loja não tomam a vez — o pedido mais novo, com a conversa aberta, recebe a pergunta', async () => {
    const t = await loja();
    await q(
      `insert into pedido_externo (tenant_id, canal, external_id, numero, tipo, status, cliente_nome, cliente_telefone, total, concluido_em)
       select $1, 'cardapio', 'e2e-' || gen_random_uuid(), 100000 + g, 'entrega', 'concluido', 'Sem Conversa', '2197' || lpad(g::text, 7, '0'), 50,
              now() - interval '2 hours' - make_interval(secs => g)
         from generate_series(1, 210) g`,
      [t],
    );
    const novo = await pedido(t, { min: 30 });
    await escreveu(t);
    expect((await rotina.candidatos()).map((c) => c.id)).toContain(novo.id);
    await rotina.perguntar();
    expect(await envios(novo.id)).toEqual([{ acao: 'conferir_entrega', resultado: 'enviado', motivo: null }]);
    expect(meus(t)).toHaveLength(1);
  });

  it('o plano: a conversa de cada pedido pelo índice das mensagens, com as formas do número na condição dele (LIC-113)', async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('set local enable_seqscan = off');
      const r: any = await drizzle(c).execute(sql`explain ${ConferirEntregaProcessor.consulta()}`);
      const plano = (r.rows ?? r).map((l: any) => l['QUERY PLAN']).join('\n');
      // Por IGUALDADE com cada forma: assim entra na condição do índice também no Postgres 16 (o do CI — ERR-361).
      expect(plano).toMatch(/whatsapp_mensagem_tenant_tel_idx[^\n]*\n\s*Index Cond: [^\n]*\(telefone = f\.forma\)/);
      expect(plano).not.toMatch(/Filter: [^\n]*\(telefone = /);
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  });

  it('pergunta UMA vez, pelo número da conversa (com 55), com os 3 botões — só com a janela de 24 h aberta', async () => {
    const t = await loja();
    const p = await pedido(t);
    await rotina.perguntar();
    expect(meus(t)).toEqual([]); // o cliente não escreveu nas últimas 24 h: não pergunta (e tenta na volta seguinte)
    expect(await envios(p.id)).toEqual([]);
    await escreveu(t, 30); // há 30 h: ainda fora
    await rotina.perguntar();
    expect(meus(t)).toEqual([]);
    await escreveu(t, 2);
    await rotina.perguntar();
    expect(meus(t)).toEqual([{ t, para: NA_CONVERSA, texto: textoDaPergunta('Renata Lima', String(p.numero)), opcoes: OPCOES_DA_CONFERENCIA }]);
    expect(await envios(p.id)).toEqual([{ acao: 'conferir_entrega', resultado: 'enviado', motivo: null }]);
    await rotina.perguntar();
    expect(meus(t)).toHaveLength(1); // a volta seguinte não repete
  });

  it('duas rotinas com a mesma lista (duas réplicas da API): a pergunta sai UMA vez (índice da mig 352)', async () => {
    const t = await loja();
    await pedido(t);
    await escreveu(t);
    const lista = await rotina.candidatos(); // as duas leram antes de qualquer uma gravar
    await rotina.perguntar();
    const corrida = new ConferirEntregaProcessor(db, cloud);
    (corrida as any).candidatos = async () => lista;
    await corrida.perguntar();
    expect(meus(t)).toHaveLength(1);
  });

  it('com alguém da equipe na conversa (caso aberto), não pergunta', async () => {
    const t = await loja();
    await pedido(t);
    await escreveu(t);
    await q(`insert into atendimento_chamado (tenant_id, tipo, telefone, status) values ($1,'humano',$2,'aberto')`, [t, NA_CONVERSA]);
    await rotina.perguntar();
    expect(meus(t)).toEqual([]);
  });

  it('a Meta recusou: fica "falhou" e não pergunta de novo', async () => {
    const t = await loja();
    const p = await pedido(t);
    await escreveu(t);
    falhar = true;
    await rotina.perguntar();
    expect(await envios(p.id)).toEqual([{ acao: 'conferir_entrega', resultado: 'falhou', motivo: 'a Meta recusou' }]);
    falhar = false;
    await rotina.perguntar();
    expect(meus(t)).toEqual([]);
  });

  it('"Não chegou" (botão): caso URGENTE ligado ao pedido, com o resumo; a resposta é gravada uma vez só', async () => {
    const t = await loja();
    const p = await pedido(t);
    await escreveu(t);
    await rotina.perguntar();
    const r = await portaoDaConferencia(db, emitir, { tenantId: t, telefone: NA_CONVERSA, nome: 'Renata', texto: 'Não chegou', opcaoId: 'conferir_nao_chegou' });
    expect(r).toMatchObject({ tratou: true, responder: TEXTO_DEPOIS_DA_RESPOSTA.nao_chegou, pedidoId: p.id, resposta: 'nao_chegou' });
    const [caso] = await q(`select tipo, prioridade, pedido_id, detalhe from atendimento_chamado where tenant_id = $1`, [t]);
    expect(caso).toMatchObject({ tipo: 'erro', prioridade: 'urgente', pedido_id: p.id });
    expect(caso.detalhe.robo.motivo).toBe(`Pedido #${p.numero} não chegou (o pedido está como concluído)`);
    expect(avisos.map((a) => a.ev)).toContain('atendimento.novo');
    expect((await envios(p.id)).map((e) => [e.acao, e.motivo])).toEqual([
      ['conferir_entrega', null],
      ['conferir_entrega_resposta', 'nao_chegou'],
    ]);
    // a mensagem seguinte do cliente não é mais a resposta: vai ao robô (o caso aberto cala o robô)
    expect(await portaoDaConferencia(db, emitir, { tenantId: t, telefone: NA_CONVERSA, texto: 'Não chegou' })).toMatchObject({ tratou: false });
  });

  it('"Não chegou" FORA do horário da equipe (mig 379): o caso vira recado e o cliente ouve quando a equipe volta — nada de "em instantes"', async () => {
    const t = await loja();
    // a equipe no horário da loja, e a única janela daqui a 3 dias: agora está fora
    const daqui3 = new Date(Date.now() + 3 * 86_400_000);
    const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }).format(daqui3));
    await q(`update robo_config set equipe_atende = 'loja' where tenant_id = $1`, [t]);
    await q(`update cardapio_config set horarios = $2::jsonb where tenant_id = $1`, [t, JSON.stringify([{ dia, ativo: true, abre: '10:00', fecha: '11:00' }])]);
    await pedido(t);
    await escreveu(t);
    await rotina.perguntar();
    const r = await portaoDaConferencia(db, emitir, { tenantId: t, telefone: NA_CONVERSA, texto: 'Não chegou', opcaoId: 'conferir_nao_chegou' });
    expect(r.tratou).toBe(true);
    expect(r.responder).toMatch(/^Poxa! Nossa equipe volta (na|no) .+ às 09:30\. Já deixei o seu recado aqui/);
    expect(r.responder).not.toContain('em instantes');
    const [caso] = await q(`select detalhe from atendimento_chamado where tenant_id = $1`, [t]);
    expect(caso.detalhe.recado).toBeTruthy();
  });

  it('"Tudo certo" (por escrito): só agradece, sem caso; "Tive um problema": caso normal', async () => {
    const t = await loja();
    const p1 = await pedido(t);
    await escreveu(t);
    await rotina.perguntar();
    expect(await portaoDaConferencia(db, emitir, { tenantId: t, telefone: NO_PEDIDO, texto: 'tudo certo!' })).toMatchObject({
      tratou: true,
      responder: TEXTO_DEPOIS_DA_RESPOSTA.ok,
      pedidoId: p1.id,
    });
    expect(await q(`select 1 from atendimento_chamado where tenant_id = $1`, [t])).toEqual([]);

    const t2 = await loja();
    await pedido(t2);
    await escreveu(t2);
    await rotina.perguntar();
    expect(await portaoDaConferencia(db, emitir, { tenantId: t2, telefone: NA_CONVERSA, texto: 'Tive um problema' })).toMatchObject({
      tratou: true,
      resposta: 'problema',
    });
    const [caso] = await q(`select prioridade from atendimento_chamado where tenant_id = $1`, [t2]);
    expect(caso.prioridade).toBe('normal');
  });

  it('não é a resposta: texto longo, cliente sem pergunta, ou pergunta de mais de 6 h', async () => {
    const t = await loja();
    const p = await pedido(t);
    await escreveu(t);
    await rotina.perguntar();
    expect(await portaoDaConferencia(db, emitir, { tenantId: t, telefone: NA_CONVERSA, texto: 'chegou frio e faltou a coca, quero o dinheiro de volta' })).toMatchObject({ tratou: false });
    expect(await portaoDaConferencia(db, emitir, { tenantId: t, telefone: '5521911112222', texto: 'não chegou' })).toMatchObject({ tratou: false });
    await q(`update pedido_envio set criado_em = now() - interval '7 hours' where pedido_id = $1`, [p.id]);
    expect(await portaoDaConferencia(db, emitir, { tenantId: t, telefone: NA_CONVERSA, texto: 'não chegou' })).toMatchObject({ tratou: false });
  });

  it('o ajuste: nasce desligado; liga e desliga só com verdadeiro/falso (V15), o resto fica (V16), e vai à auditoria', async () => {
    const t = (await q(`insert into empresa (nome) values ('teste ajuste conferir') returning id`))[0].id as string;
    empresas.push(t);
    const ator: any = { tenantId: t, colaboradorId: null, categoria: 'gerente' };
    expect((await ajustes.roboConfig(t)).conferirEntrega).toBe(false);
    await expect(ajustes.salvarRoboConfig(ator, { conferirEntrega: 'sim' })).rejects.toThrow();
    const r = await ajustes.salvarRoboConfig(ator, { conferirEntrega: true });
    expect(r).toMatchObject({ conferirEntrega: true, lembreteCarrinho: false, avisoAtraso: false });
    expect(auditados.map((a) => a.acao)).toContain('conferir_entrega_ligado');
    await ajustes.salvarRoboConfig(ator, { lembreteCarrinho: true });
    expect((await ajustes.roboConfig(t)).conferirEntrega).toBe(true); // o ausente mantém
  });

  // ── a confirmação da ficha de vagas (F3 parte b de Vagas, mig 427) ──
  // Mora aqui porque usa a MESMA janela de 24 h e as mesmas tabelas só-nuvem do WhatsApp (215, 342) que esta spec já
  // aplica (ERR-451: a cadeia quente não se reaplica noutra spec). As da vaga (389, 397, 427) são de tabelas frias.
  describe('a confirmação da ficha de vagas', () => {
    const textos: any[] = [];
    let falharFicha = false;
    const cloudDaFicha: any = {
      enviarTexto: async (t: string, para: string, texto: string) => {
        if (falharFicha) throw new Error('a Meta recusou');
        textos.push({ t, para, texto });
      },
    };
    const confirmacao = new ConfirmacaoDaFichaService(db, cloudDaFicha);
    beforeAll(async () => {
      for (const m of ['389_vagas_e_candidatos.sql', '397_candidato_distancia.sql', '427_candidato_confirmacao.sql']) await aplicar(m);
    });
    beforeEach(() => {
      textos.length = 0;
      falharFicha = false;
    });
    afterAll(async () => {
      if (empresas.length) {
        await pool.query(`delete from candidato where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
        await pool.query(`delete from unidade where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      }
    });
    /** Uma ficha que chegou há `min` minutos, pela origem dada. */
    async function ficha(t: string, o: { origem?: string; min?: number; telefone?: string; nome?: string } = {}) {
      const [u] = await q(`select id from unidade where tenant_id = $1 limit 1`, [t]);
      const unidade = u?.id ?? (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]))[0].id;
      return (
        await q(
          `insert into candidato (tenant_id, unidade_id, protocolo, nome, nascimento, telefone, tipo_vaga, experiencia, estuda, grau_estudo, escola,
                                  cursos_situacao, trabalhando, comeca, consentimento_em, consentimento_versao, expurgo_em, origem, recebido_em)
           values ($1, $2, $3, $4, '2000-01-01', $5, 'fixa', 'primeiro', false, 'medio', 'Escola Teste', 'nunca', false, 'imediato',
                   now(), 'guarda-v1', current_date + 180, $6, now() - make_interval(mins => $7))
           returning id, protocolo`,
          [t, unidade, randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase(), o.nome ?? 'Renata Lima Teste', o.telefone ?? NO_PEDIDO, o.origem ?? 'whatsapp', o.min ?? 1],
        )
      )[0] as { id: string; protocolo: string };
    }
    const situacao = async (id: string) => (await q(`select confirmacao from candidato where id = $1`, [id]))[0].confirmacao;

    it('a ficha do robô com a conversa aberta recebe "Recebemos sua ficha nº …" uma vez, e o histórico guarda', async () => {
      const t = await loja();
      await escreveu(t);
      const f = await ficha(t);
      expect(await confirmacao.confirmar()).toMatchObject({ enviadas: 1, falhas: 0 });
      const meusTextos = textos.filter((x) => x.t === t);
      expect(meusTextos).toEqual([{ t, para: NA_CONVERSA, texto: expect.stringMatching(/^Recebemos sua ficha nº [A-Z0-9]{3}-[A-Z0-9]{3}, Renata! /) }]);
      expect(await situacao(f.id)).toBe('enviada');
      expect((await q(`select tipo, texto from candidato_evento where candidato_id = $1`, [f.id]))).toEqual([{ tipo: 'comunicacao', texto: 'Confirmação da ficha enviada pelo WhatsApp' }]);
      // Uma vez só: a volta seguinte não manda de novo.
      await confirmacao.confirmar();
      expect(textos.filter((x) => x.t === t)).toHaveLength(1);
    });

    it('duas réplicas com a mesma lista: a vez decide, a ficha sai uma vez só', async () => {
      const t = await loja();
      await escreveu(t);
      const f = await ficha(t);
      const outraReplica = new ConfirmacaoDaFichaService(db, cloudDaFicha);
      const lista = (await confirmacao.candidatas()).filter((c: any) => c.id === f.id);
      expect(lista).toHaveLength(1);
      await confirmacao.tratar(lista);
      await outraReplica.tratar(lista); // a lista velha: a ficha já foi tratada
      expect(textos.filter((x) => x.t === t)).toHaveLength(1);
      expect(await situacao(f.id)).toBe('enviada');
    });

    it('não confirma: outra origem, sem a conversa aberta, loja fora da API oficial; alguém da equipe na conversa', async () => {
      const t = await loja();
      await escreveu(t);
      const doQr = await ficha(t, { origem: 'salao' });
      const t2 = await loja({ provedor: 'evolution' });
      await escreveu(t2);
      const evolution = await ficha(t2);
      const t3 = await loja();
      await escreveu(t3, 30); // a conversa fechou (mais de 24 h)
      const fechada = await ficha(t3);
      const t4 = await loja();
      await escreveu(t4);
      await pausarPeloAtendente(db, { tenantId: t4, telefone: NA_CONVERSA, motivo: 'atendente' });
      const pausada = await ficha(t4);
      await confirmacao.confirmar();
      expect(textos.filter((x) => [t, t2, t3, t4].includes(x.t))).toEqual([]);
      expect(await situacao(doQr.id)).toBeNull(); // não é do robô: nunca entra
      expect(await situacao(evolution.id)).toBeNull(); // espera os 10 min e sai como sem_conversa
      expect(await situacao(fechada.id)).toBeNull();
      expect(await situacao(pausada.id)).toBe('equipe_na_conversa');
    });

    it('a ficha do robô que esperou mais de 10 min sem a conversa sai da fila; a falha da Meta fica anotada', async () => {
      const t = await loja();
      const velha = await ficha(t, { min: 11 });
      await confirmacao.confirmar();
      expect(await situacao(velha.id)).toBe('sem_conversa');
      const t2 = await loja();
      await escreveu(t2);
      const f = await ficha(t2);
      falharFicha = true;
      expect(await confirmacao.confirmar()).toMatchObject({ falhas: 1 });
      expect(await situacao(f.id)).toBe('falhou');
      falharFicha = false;
      await confirmacao.confirmar();
      expect(textos.filter((x) => x.t === t2)).toEqual([]); // a falha não se repete sozinha
    });
  });
});
