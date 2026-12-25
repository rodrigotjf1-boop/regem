import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD, PAUSA_SAIU_DO_IFOOD, textoDaPausaComOutraHora, textoSemConfirmacao } from '../../common/pausa-do-canal';
import { Food99Service } from '../integracoes/food99/food99.service';
import { CardapioService } from './cardapio.service';
import { RoboConsultasController } from './robo-consultas.controller';
import { SituacaoNoAplicativoService } from './situacao-no-aplicativo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LOJA ESTÁ ATENDENDO AGORA? — contra Postgres (TEST_PG_URL), pelos caminhos de verdade: o aviso `shopStatus` da 99
// (`Food99Service.processarWebhook`) grava a situação na integração; o `CardapioService.situacaoConferida` (o que o
// `consultar_loja` do atendente usa) lê a 99, a pausa do Regem e o servidor da loja — e só o que já está no banco.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('situacao-da-loja-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const LOJA99 = `loja-${randomUUID().slice(0, 8)}`;
const SENHA = 'senha-do-robo-de-teste';
const PID = `PID-CONF-${randomUUID().slice(0, 8)}`;
const horaDaLoja = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
const aviso = (data: Record<string, unknown>, ts: number) =>
  JSON.stringify({ app_id: 123, app_shop_id: LOJA99, type: 'shopStatus', timestamp: ts, data });

descrever('a loja está atendendo agora? (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  let U: string;
  let token: string;
  let edgeTemEquipamento = false;
  const food99 = new Food99Service(db, {} as any, { emit: () => true } as any);
  const cardapio = new CardapioService(db, {} as any, {} as any, {} as any, {} as any, {} as any, { emit: () => true } as any, {} as any);
  const sign = process.env.FOOD99_REQUIRE_SIGN;
  const senhaAntes = process.env.BOT_RESOLVER_SECRET;
  const config = async () => (await q(`select config from integracao where tenant_id = $1 and canal = '99food'`, [T]))[0].config;

  beforeAll(async () => {
    process.env.FOOD99_REQUIRE_SIGN = 'false'; // o teste não assina o aviso (a assinatura tem os seus testes)
    process.env.BOT_RESOLVER_SECRET = SENHA; // a senha do robô de teste (o consultar_loja pela rota)
    delete process.env.EDGE_MODE;
    // `edge_status` é só da nuvem: o banco do CI (de loja) não tem — cria a forma mínima, como as outras specs.
    await pool
      .query(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    edgeTemEquipamento = (await q(`select 1 from information_schema.columns where table_name = 'edge_status' and column_name = 'equipamento_id'`)).length > 0;
    await q(`insert into empresa (id, nome) values ($1, 'teste loja conferida')`, [T]);
    [{ id: U }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja de teste') returning id`, [T]);
    token = `tk-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo, wa_cloud_phone_id) values ($1,$2,$3,true,'retirada',$4)`, [T, U, token, PID]);
    await q(
      `insert into integracao (tenant_id, canal, ativo, merchant_id, client_id, client_secret, config) values ($1,'99food',true,$2,'app','segredo','{"tokenExp":1}')`,
      [T, LOJA99],
    );
  });
  afterAll(async () => {
    if (sign === undefined) delete process.env.FOOD99_REQUIRE_SIGN;
    else process.env.FOOD99_REQUIRE_SIGN = sign;
    if (senhaAntes === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = senhaAntes;
    for (const t of ['pedido_externo', 'edge_status', 'pausa_canal', 'forma_pagamento', 'integracao', 'cardapio_config', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });
  beforeEach(async () => {
    await q(`delete from pedido_externo where tenant_id = $1`, [T]);
    await q(`delete from pausa_canal where tenant_id = $1`, [T]);
    await q(`delete from edge_status where tenant_id = $1`, [T]);
    await q(`update integracao set config = '{"tokenExp":1}'::jsonb where tenant_id = $1`, [T]);
  });
  const batida = (minutosAtras: number) =>
    edgeTemEquipamento
      ? q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values (gen_random_uuid(), $1, $2, now() - ($3 || ' minutes')::interval)`, [T, U, String(minutosAtras)])
      : q(`insert into edge_status (tenant_id, unidade_id, recebido_em) values ($1, $2, now() - ($3 || ' minutes')::interval)`, [T, U, String(minutosAtras)]);

  it('o aviso shopStatus grava a situação; um aviso mais velho não desfaz o mais novo; outras chaves ficam', async () => {
    const agora = Math.floor(Date.now() / 1000);
    expect(await food99.processarWebhook(aviso({ biz_status: 2, sub_biz_status: 3 }, agora))).toEqual({ errno: 0, errmsg: 'ok' });
    let c = await config();
    expect(c.tokenExp).toBe(1); // V82: só a chave dela
    expect(c.situacaoDaLoja).toMatchObject({ estado: 'fechada', fonte: 'aviso', em: new Date(agora * 1000).toISOString() });
    await food99.processarWebhook(aviso({ biz_status: 1, sub_biz_status: 1 }, agora - 60)); // chegou atrasado
    c = await config();
    expect(c.situacaoDaLoja.estado).toBe('fechada');
    await food99.processarWebhook(aviso({ biz_status: 1, sub_biz_status: 1 }, agora + 60));
    expect((await config()).situacaoDaLoja.estado).toBe('aberta');
  });

  it('a quinta sem luz: a 99 desconectada e o servidor da loja sem sinal → fechada (com o cardápio "aberto")', async () => {
    await food99.processarWebhook(aviso({ biz_status: 1, sub_biz_status: 4 }, Math.floor(Date.now() / 1000)));
    await batida(25);
    const s = await cardapio.situacaoConferida(token, true);
    expect(s).toMatchObject({ veredito: 'fechada', servidorDaLoja: 'sem_sinal', motivo: 'um imprevisto na loja' });
  });

  it('pela rota do consultar_loja (o que o atendente lê): a 99 fechada dentro do horário → abertaAgora false', async () => {
    const rota = new RoboConsultasController(cardapio);
    const antes: any = await rota.loja(undefined, PID, undefined, SENHA);
    expect(antes.abertaAgora).toBe(true); // sem horário cadastrado o cardápio está aberto
    expect(antes.situacaoConferida).toMatchObject({ veredito: 'aberta', canais: [] });
    await food99.processarWebhook(aviso({ biz_status: 2, sub_biz_status: 3 }, Math.floor(Date.now() / 1000)));
    const depois: any = await rota.loja(undefined, PID, undefined, SENHA);
    expect(depois.abertaAgora).toBe(false);
    expect(depois.proximaAbertura).toBeNull();
    expect(depois.situacaoConferida).toMatchObject({ veredito: 'fechada', canais: [{ nome: '99', situacao: 'fechada' }] });
    expect(depois.situacaoConferida.comoResponder).toContain('Nunca diga que estamos abertos');
  });

  // A loja no iFood ou na 99 (05/12/2026, pedido do dono): só com o aplicativo perguntado o consultar_loja traz o noAplicativo.
  // Aqui a 99 não responde na hora (o detalhe da loja é de fora): vale o último aviso guardado; o iFood sem o Orzuni: a pausa
  // do Regem. As consultas da 99 guardada e da pausa rodam contra o Postgres (V6).
  it('pela rota do consultar_loja com o aplicativo: a 99 pelo aviso guardado, o iFood pela pausa do Regem, outro = não conferimos', async () => {
    const naHora = { situacaoAgora: jest.fn(async () => null) };
    const rota = new RoboConsultasController(cardapio, new SituacaoNoAplicativoService(db, naHora as any, undefined));
    const sem: any = await rota.loja(undefined, PID, undefined, SENHA);
    expect(sem).not.toHaveProperty('noAplicativo');
    expect(naHora.situacaoAgora).not.toHaveBeenCalled();

    await food99.processarWebhook(aviso({ biz_status: 2, sub_biz_status: 2 }, Math.floor(Date.now() / 1000)));
    const na99: any = await rota.loja(undefined, PID, undefined, SENHA, '', '99 Food');
    expect(naHora.situacaoAgora).toHaveBeenCalledWith(T, U, expect.any(Date));
    expect(na99.noAplicativo).toMatchObject({ aplicativo: '99', situacao: 'pausada', conferidoAgora: false });
    expect(na99.noAplicativo.comoResponder).toContain('A loja está pausada no 99 agora');

    // O iFood: sem pausa e sem o Orzuni, não sei; com a pausa do Regem aplicada, pausada até o fim (a que falhou no canal não).
    expect(((await rota.loja(undefined, PID, undefined, SENHA, '', 'iFood')) as any).noAplicativo.situacao).toBe('nao_sei');
    const ate = new Date(Date.now() + 20 * 60_000);
    await q(`insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, externo_situacao) values (gen_random_uuid(),$1,$2,'ifood',$3,'energia','erro')`, [T, U, ate.toISOString()]);
    // Outra instância: a leitura de um minuto do iFood ("não sei" não fica guardada, mas a rota nova começa sem nada).
    const rota2 = new RoboConsultasController(cardapio, new SituacaoNoAplicativoService(db, naHora as any, undefined));
    expect(((await rota2.loja(undefined, PID, undefined, SENHA, '', 'ifood')) as any).noAplicativo.situacao).toBe('nao_sei');
    await q(`update pausa_canal set externo_situacao = 'aplicada' where tenant_id = $1`, [T]);
    const rota3 = new RoboConsultasController(cardapio, new SituacaoNoAplicativoService(db, naHora as any, undefined));
    const noIfood: any = await rota3.loja(undefined, PID, undefined, SENHA, '', 'ifood');
    expect(noIfood.noAplicativo).toMatchObject({ aplicativo: 'iFood', situacao: 'pausada', conferidoAgora: false });
    expect(noIfood.noAplicativo.ate).toMatch(/^(amanhã )?às \d\d:\d\d$/);

    expect(((await rota.loja(undefined, PID, undefined, SENHA, '', 'Rappi')) as any).noAplicativo).toMatchObject({ aplicativo: 'Rappi', situacao: 'nao_conferimos' });
    // Sem o serviço (a rota montada só com o cardápio): "não deu para conferir", nunca derruba o consultar_loja.
    expect(((await new RoboConsultasController(cardapio).loja(undefined, PID, undefined, SENHA, '', '99')) as any).noAplicativo.situacao).toBe('nao_sei');
  });

  // ERR-1939 (24/12, a véspera de Natal): a pausa "aplicada" que não valia no iFood fazia o atendente dizer "pausada até…" com a
  // loja aberta lá. Com o problema escrito pela conferência, ou desfeita pela equipe no Gestor de Pedidos, a resposta é "não sei".
  it('a pausa do iFood com problema lá, ou desfeita pela equipe, não vira "pausada até…" (ERR-1939)', async () => {
    const naHora = { situacaoAgora: jest.fn(async () => null) };
    // Uma instância por leitura: a resposta "pausada" fica guardada por um minuto.
    const noIfood = async () => {
      const rota = new RoboConsultasController(cardapio, new SituacaoNoAplicativoService(db, naHora as any, undefined));
      return ((await rota.loja(undefined, PID, undefined, SENHA, '', 'ifood')) as any).noAplicativo;
    };
    const ate = new Date(Date.now() + 20 * 60_000);
    await q(`insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, externo_situacao) values (gen_random_uuid(),$1,$2,'ifood',$3,'energia','aplicada')`, [T, U, ate.toISOString()]);
    expect(await noIfood()).toMatchObject({ aplicativo: 'iFood', situacao: 'pausada' });

    const outraHora = textoDaPausaComOutraHora({ inicio: new Date(Date.now() + 180 * 60_000), fim: new Date(ate.getTime() + 180 * 60_000), ate });
    const semConfirmacao = textoSemConfirmacao('ifood', { codigo: null, aberta: null });
    for (const [situacao, texto] of [
      ['aplicada', outraHora],
      ['aplicada', PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD],
      ['aplicada', PAUSA_SAIU_DO_IFOOD],
      [null, semConfirmacao],
    ]) {
      await q(`update pausa_canal set externo_situacao = $2, externo_erro = $3 where tenant_id = $1`, [T, situacao, texto]);
      expect((await noIfood()).situacao).toBe('nao_sei');
    }
    // A pausa que ainda está indo, com a falha de agora que a rotina repete, continua como antes.
    await q(`update pausa_canal set externo_situacao = null, externo_erro = 'O iFood não respondeu agora — o Regem tenta de novo.' where tenant_id = $1`, [T]);
    expect((await noIfood()).situacao).toBe('pausada');

    // Duas pausas valendo (a da empresa inteira, desfeita, e a desta loja, que vale lá): vale a que segura o iFood.
    await q(`update pausa_canal set externo_situacao = 'aplicada', externo_erro = null where tenant_id = $1`, [T]);
    await q(
      `insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, externo_situacao, externo_erro) values (gen_random_uuid(),$1,null,'ifood',$2,'cozinha','aplicada',$3)`,
      [T, new Date(Date.now() + 90 * 60_000).toISOString(), PAUSA_SAIU_DO_IFOOD],
    );
    expect(await noIfood()).toMatchObject({ situacao: 'pausada', ate: expect.stringContaining(horaDaLoja(ate)) });
  });

  // As bandeiras (protótipo `regem-bandeiras-pagamento.html`, aprovado em 03/12/2026): o que a loja marca em Cadastros › Formas
  // de pagamento chega ao consultar_loja em cada tipo de pedido — o vale alimentação junto do vale refeição (os dois do tipo Vale).
  it('pela rota do consultar_loja: as bandeiras de cada forma e a resposta para a perguntada (cartão e os dois vales)', async () => {
    const rota = new RoboConsultasController(cardapio);
    const [{ pagamentos: pagamentosAntes }] = await q(`select pagamentos from cardapio_config where tenant_id = $1`, [T]);
    await q(`update cardapio_config set pagamentos = '["entrega","vr"]'::jsonb where tenant_id = $1`, [T]);
    const forma = (nome: string, tipo: string, ordem: number, bandeiras: string[], ativo = true) =>
      q(`insert into forma_pagamento (tenant_id, nome, tipo, ativo, ordem, bandeiras) values ($1,$2,$3,$4,$5,$6::jsonb)`, [T, nome, tipo, ativo, ordem, JSON.stringify(bandeiras)]);
    try {
      await forma('Dinheiro', 'dinheiro', 1, []);
      await forma('Crédito', 'credito', 2, ['Visa', 'Elo']);
      await forma('Débito', 'debito', 3, []);
      await forma('Vale refeição', 'vr', 4, ['Alelo', 'Pluxee (antiga Sodexo)']);
      await forma('Vale alimentação', 'vr', 5, ['Ticket']);
      await forma('Vale velho', 'vr', 6, ['Caju'], false); // inativa: fora
      const sodexo: any = await rota.loja(undefined, PID, undefined, SENHA, 'Sodexo');
      const r = sodexo.atende.entrega;
      expect(r.bandeiras).toEqual([
        { forma: 'Crédito', aceitas: ['Visa', 'Elo'] },
        { forma: 'Débito', aceitas: 'não informado' },
        { forma: 'Vale refeição', aceitas: ['Alelo', 'Pluxee (antiga Sodexo)'] },
        { forma: 'Vale alimentação', aceitas: ['Ticket'] },
      ]);
      expect(r.bandeira).toEqual({
        perguntada: 'Sodexo',
        resultado: 'passa',
        formas: [
          { forma: 'Vale refeição', resultado: 'passa' },
          { forma: 'Vale alimentação', resultado: 'naoPassa', aceitas: ['Ticket'] },
        ],
      });
      expect(((await rota.loja(undefined, PID, undefined, SENHA, 'ticket alimentação')) as any).atende.entrega.bandeira.resultado).toBe('passa');
      expect(((await rota.loja(undefined, PID, undefined, SENHA, 'Caju')) as any).atende.entrega.bandeira.resultado).toBe('naoPassa');
      expect(((await rota.loja(undefined, PID, undefined, SENHA, 'Amex')) as any).atende.entrega.bandeira.resultado).toBe('naoInformado');
      // Sem bandeira perguntada: só a lista (o "quais vales vocês aceitam?").
      const sem: any = await rota.loja(undefined, PID, undefined, SENHA);
      expect(sem.atende.entrega.bandeira).toBeUndefined();
      expect(sem.atende.entrega.bandeiras).toHaveLength(4);
    } finally {
      await q(`delete from forma_pagamento where tenant_id = $1`, [T]);
      await q(`update cardapio_config set pagamentos = $2::jsonb where tenant_id = $1`, [T, JSON.stringify(pagamentosAntes)]);
    }
  });

  it('a 99 aberta: aberta; o cardápio fechado pelo horário não muda nada', async () => {
    await food99.processarWebhook(aviso({ biz_status: 1, sub_biz_status: 1 }, Math.floor(Date.now() / 1000)));
    await batida(1);
    expect((await cardapio.situacaoConferida(token, true)).veredito).toBe('aberta');
    expect((await cardapio.situacaoConferida(token, false)).veredito).toBeNull();
  });

  // ERR-1873 (22/12, a primeira noite de uma loja com o atendente no Regem): a 99 ainda fechada no começo do expediente, nenhum
  // pedido nos 30 min e o servidor da loja com sinal — o atendente dizia "não estamos atendendo" por meia hora.
  it('a 99 fechada pela plataforma com o servidor da loja com sinal: aberta; a pausa do Regem no iFood fecha (ERR-1873)', async () => {
    await food99.processarWebhook(aviso({ biz_status: 2, sub_biz_status: 3 }, Math.floor(Date.now() / 1000)));
    await batida(1);
    const s = await cardapio.situacaoConferida(token, true);
    expect(s).toMatchObject({ veredito: 'aberta', servidorDaLoja: 'ok', canais: [{ nome: '99', situacao: 'fechada' }] });
    const ate = new Date(Date.now() + 20 * 60_000).toISOString();
    await q(`insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, externo_situacao) values (gen_random_uuid(),$1,$2,'ifood',$3,'energia','aplicada')`, [T, U, ate]);
    expect((await cardapio.situacaoConferida(token, true)).veredito).toBe('fechada');
  });

  // A revisão de 22/12 (ERR-1873): a pausa que o REGEM fez na 99 volta pelo shopStatus da própria 99 — ela continua sendo a
  // pausa do Regem e fecha o atendimento mesmo com o servidor da loja com sinal (só a 99 fechada por ela mesma não fecha).
  it('a pausa do Regem só na 99, avisada de volta pela 99, fecha mesmo com o servidor com sinal (ERR-1873)', async () => {
    const ate = new Date(Date.now() + 30 * 60_000).toISOString();
    await q(`insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, externo_situacao) values (gen_random_uuid(),$1,$2,'food99',$3,'energia','aplicada')`, [T, U, ate]);
    await food99.processarWebhook(aviso({ biz_status: 2, sub_biz_status: 2 }, Math.floor(Date.now() / 1000)));
    await batida(1);
    const s = await cardapio.situacaoConferida(token, true);
    expect(s.veredito).toBe('fechada');
    expect(s.canais).toEqual([expect.objectContaining({ nome: '99', situacao: expect.stringContaining('pausada pelo Regem') })]);
    // A 99 reabriu por ela (o aviso mais novo diz aberta): um aplicativo aberto basta, com ou sem a pausa gravada.
    await food99.processarWebhook(aviso({ biz_status: 1, sub_biz_status: 1 }, Math.floor(Date.now() / 1000) + 1));
    expect((await cardapio.situacaoConferida(token, true)).veredito).toBe('aberta');
  });

  it('situação da 99 com mais de 12 h não conta; sem aplicativo e o servidor sem sinal → incerta', async () => {
    const velha = new Date(Date.now() - 13 * 3_600_000).toISOString();
    await q(`update integracao set config = config || jsonb_build_object('situacaoDaLoja', jsonb_build_object('estado','fechada','em',$2::text)) where tenant_id = $1`, [T, velha]);
    await batida(30);
    const s = await cardapio.situacaoConferida(token, true);
    expect(s.veredito).toBe('incerta');
    expect(s.canais).toEqual([]);
  });

  it('a pausa do Regem no iFood e na 99 fecha; a que falhou no canal não conta', async () => {
    const ate = new Date(Date.now() + 20 * 60_000).toISOString();
    await q(`insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, externo_situacao) values (gen_random_uuid(),$1,$2,'ifood',$3,'energia','aplicada')`, [T, U, ate]);
    await q(`insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, externo_situacao) values (gen_random_uuid(),$1,$2,'food99',$3,'energia','erro')`, [T, U, ate]);
    let s = await cardapio.situacaoConferida(token, true);
    expect(s.veredito).toBe('fechada');
    expect(s.canais.map((c) => c.nome)).toEqual(['iFood']); // a da 99 falhou lá: a 99 segue aberta (não se sabe dela)
    expect(s.motivo).toBe('Sem energia ou internet');
    // A 99 diz que está aberta: um aplicativo aberto basta.
    await food99.processarWebhook(aviso({ biz_status: 1, sub_biz_status: 1 }, Math.floor(Date.now() / 1000)));
    s = await cardapio.situacaoConferida(token, true);
    expect(s.veredito).toBe('aberta');
  });

  // ERR-1939: o veredito é da LOJA. A pausa que não pegou no iFood continua fechando (quem pausou quis parar de vender); a que a
  // equipe desfez no Gestor de Pedidos não é mais pausa.
  it('a pausa que não pegou no iFood continua fechando a loja; a que a equipe desfez lá, não (ERR-1939)', async () => {
    const ate = new Date(Date.now() + 20 * 60_000).toISOString();
    await batida(1);
    await q(
      `insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, externo_situacao, externo_erro) values (gen_random_uuid(),$1,$2,'ifood',$3,'energia','aplicada',$4)`,
      [T, U, ate, PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD],
    );
    expect(await cardapio.situacaoConferida(token, true)).toMatchObject({ veredito: 'fechada', motivo: 'Sem energia ou internet' });
    await q(`update pausa_canal set externo_erro = $2 where tenant_id = $1`, [T, PAUSA_SAIU_DO_IFOOD]);
    const s = await cardapio.situacaoConferida(token, true);
    expect(s.veredito).toBe('aberta');
    expect(s.canais).toEqual([]);
  });

  // ERR-1476 (sábado 05/12, 21:16): a 99 pausada era o único aplicativo que diz a situação e fechava o veredito, com a loja
  // vendendo pela Anota Aí e pelo iFood. O pedido ACEITO há pouco por outro canal diz que a loja está atendendo.
  it('a 99 pausada e a loja vendendo por outro canal: aberta; o pedido novo, o cancelado, o velho e o da própria 99 não contam (ERR-1476)', async () => {
    const pedido = (canal: string, status: string, minutosAtras: number, unidade: string | null = U) =>
      q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, criado_em)
         values ($1, $2, $3, 'entrega', '[]'::jsonb, 10, $4, now() - ($5 || ' minutes')::interval)`,
        [T, unidade, canal, status, String(minutosAtras)],
      );
    await food99.processarWebhook(aviso({ biz_status: 1, sub_biz_status: 2 }, Math.floor(Date.now() / 1000)));
    // a loja sem servidor: com o servidor com sinal a 99 sozinha já não fecha (ERR-1873)
    // só a 99 pausada, nenhum pedido: fechada (como antes)
    expect((await cardapio.situacaoConferida(token, true)).veredito).toBe('fechada');
    // o que NÃO prova que a loja está atendendo: o pedido ainda "novo" (ninguém aceitou), o cancelado, o de 40 min e o da 99
    await pedido('ifood', 'novo', 2);
    await pedido('anotaai', 'cancelado', 3);
    await pedido('anotaai', 'concluido', 40);
    await pedido('99food', 'confirmado', 5);
    expect((await cardapio.situacaoConferida(token, true)).veredito).toBe('fechada');
    // o pedido da Anota Aí aceito há 4 min: a loja está vendendo — aberta, com a 99 pausada na lista
    await pedido('anotaai', 'confirmado', 4);
    const s = await cardapio.situacaoConferida(token, true);
    expect(s.veredito).toBe('aberta');
    expect(s.canais).toEqual([{ nome: '99', situacao: 'pausada' }]);
    // o servidor da loja sem sinal (a quinta sem luz): o pedido de antes da queda não vale
    await q(`delete from edge_status where tenant_id = $1`, [T]);
    await batida(25);
    expect((await cardapio.situacaoConferida(token, true)).veredito).toBe('fechada');
  });

  it('o "vendendo agora" é da empresa do cardápio e da loja dele (ou sem loja): o pedido de outra empresa ou de outra loja não abre (ERR-1476)', async () => {
    await food99.processarWebhook(aviso({ biz_status: 1, sub_biz_status: 2 }, Math.floor(Date.now() / 1000)));
    // a loja sem servidor (com sinal, a 99 sozinha já não fecha — ERR-1873)
    const T2 = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'outra empresa')`, [T2]);
    const [{ id: U2 }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Outra loja') returning id`, [T]);
    try {
      await q(`insert into pedido_externo (tenant_id, canal, tipo, itens, total, status) values ($1, 'ifood', 'entrega', '[]'::jsonb, 10, 'confirmado')`, [T2]);
      await q(`insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status) values ($1, $2, 'ifood', 'entrega', '[]'::jsonb, 10, 'confirmado')`, [T, U2]);
      expect((await cardapio.situacaoConferida(token, true)).veredito).toBe('fechada');
      // sem loja (pedido da empresa): conta, como a regra "da loja OU sem loja" (V4)
      await q(`insert into pedido_externo (tenant_id, canal, tipo, itens, total, status) values ($1, 'ifood', 'entrega', '[]'::jsonb, 10, 'despachado')`, [T]);
      expect((await cardapio.situacaoConferida(token, true)).veredito).toBe('aberta');
    } finally {
      await q(`delete from pedido_externo where tenant_id = $1`, [T2]);
      await q(`delete from empresa where id = $1`, [T2]).catch(() => {});
      await q(`delete from pedido_externo where tenant_id = $1 and unidade_id = $2`, [T, U2]);
      await q(`delete from unidade where id = $1`, [U2]);
    }
  });

  it('o "vendendo agora" usa a hora do BANCO: com o relógio da API 2 s atrás, o pedido aceito agora conta (ERR-1506)', async () => {
    await food99.processarWebhook(aviso({ biz_status: 1, sub_biz_status: 2 }, Math.floor(Date.now() / 1000)));
    // a loja sem servidor: com o servidor com sinal a 99 sozinha já não fecha (ERR-1873), e o "vendendo" não seria posto à prova
    // Só o `Date` fica falso (2 s atrás do banco: a API e o banco em máquinas diferentes); os relógios do pg e do jest seguem.
    jest.useFakeTimers({
      now: Date.now() - 2000,
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'],
    });
    try {
      await q(`insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status) values ($1, $2, 'anotaai', 'entrega', '[]'::jsonb, 10, 'confirmado')`, [T, U]);
      // Antes: `criado_em <= <a hora da API>` deixava de fora o pedido gravado pelo relógio do banco — "fechada" com a loja vendendo.
      expect((await cardapio.situacaoConferida(token, true)).veredito).toBe('aberta');
    } finally {
      jest.useRealTimers();
    }
  });

  it('a rotina relê o detalhe só quando falta ou passou de 6 h; a falha não repete na volta seguinte', async () => {
    const ig: any = (await food99.integracoesAtivas()).find((x: any) => x.tenantId === T);
    let leituras = 0;
    let resposta: any = null;
    (food99 as any).shopDetail = async () => {
      leituras++;
      return resposta;
    };
    const agora = new Date();
    expect(await food99.atualizarSituacaoSeVelha(ig, agora)).toBeNull(); // falhou (null) — e marcou a tentativa
    resposta = { biz_status: 2, sub_biz_status: 5 };
    expect(await food99.atualizarSituacaoSeVelha(ig, new Date(agora.getTime() + 60_000))).toBeNull(); // menos de 30 min
    expect(leituras).toBe(1);
    const depois = new Date(agora.getTime() + 31 * 60_000);
    expect((await food99.atualizarSituacaoSeVelha(ig, depois))?.estado).toBe('fora_do_horario');
    expect((await config()).situacaoDaLoja).toMatchObject({ estado: 'fora_do_horario', fonte: 'leitura' });
    expect(await food99.atualizarSituacaoSeVelha(ig, new Date(depois.getTime() + 3_600_000))).toBeNull(); // fresca: nem tenta
    expect(leituras).toBe(2);
  });
});
