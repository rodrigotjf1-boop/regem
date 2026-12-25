import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { PonteChatGuard, type PonteCtx } from './ponte-chat.guard';
import { PonteChatService } from './ponte-chat.service';
import { CHAMEI_A_EQUIPE } from './robo-do-chat';
import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { chaveDoChat } from '../../common/conversa-do-robo';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { doisPedidosSql, recadoDaEntregaNoChat } from './recado-da-entrega';
import { RecadosDaEntregaService } from './recados-da-entrega.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ROBÔ NO CHAT DO iFOOD E DA 99 (ponte do chat, Etapa 3), contra o Postgres real, pelo caminho de verdade: a ponte
// entrega a fala do cliente (`receber`) e o robô decide — responde o "cadê meu pedido?" com o dado do pedido (sem caso),
// chama a equipe no resto (o caso nasce com o resumo dele, e o cliente recebe "já chamei a equipe" uma vez), fica quieto
// com o caso aberto e não faz nada no agradecimento. As tabelas da ponte são só da nuvem: o teste aplica as migrations,
// com a trava da empresa na frente (ERR-377).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('robo-do-chat-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

descrever('o robô no chat do iFood e da 99 (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const equipamentos = new EquipamentoService(db, { registrar: async () => {} } as any);
  const ponte = new PonteChatService(db, { emit: () => undefined } as any, { horaPrevistaDoPedido: async () => '20h32' } as any);
  const guarda = new PonteChatGuard(equipamentos);
  const T = randomUUID();
  let loja: string;
  let ana: string;
  let delivery: { id: string; segredo: string };

  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const entrar = async (p: { id: string; segredo: string }): Promise<PonteCtx> => {
    const req: any = { headers: { 'x-terminal-id': p.id, 'x-terminal-secret': p.segredo } };
    await guarda.canActivate({ switchToHttp: () => ({ getRequest: () => req }) } as any);
    return req.ponteChat;
  };
  // Os avisos automáticos DESLIGADOS nesta empresa: a rotina dos avisos (`enfileirarDaVolta`, que o spec dos avisos roda
  // no mesmo banco, ao mesmo tempo no CI) varre TODAS as empresas e punha o "saiu" no pedido despachado deste teste (ERR-383).
  const ajustar = (ligada: boolean, robo: boolean) =>
    q(
      `insert into robo_config (tenant_id, chat_ponte_ligada, chat_robo_responde, chat_aviso_saiu, chat_aviso_chegando, chat_aviso_obrigado)
       values ($1, $2, $3, false, false, false)
       on conflict (tenant_id) do update set chat_ponte_ligada = $2, chat_robo_responde = $3,
         chat_aviso_saiu = false, chat_aviso_chegando = false, chat_aviso_obrigado = false`,
      [T, ligada, robo],
    );
  async function pedido(ext: string, o: { status?: string; tipo?: string; raw?: any; minAtras?: number } = {}) {
    return (
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, numero, tipo, status, cliente_nome, total, raw, despachado_em)
         values ($1, $2, 'ifood', $3, '4821', (floor(random()*90000)+10000)::int, $4, $5, 'MARIA SILVA', 50, $6::jsonb,
                 case when $5 = 'despachado' then now() - make_interval(mins => $7::int) end) returning id`,
        [T, loja, ext, o.tipo ?? 'entrega', o.status ?? 'despachado', JSON.stringify(o.raw ?? {}), o.minAtras ?? 5],
      )
    )[0].id as string;
  }
  let n = 0;
  const fala = async (ext: string, texto: string, autor = 'cliente') =>
    ponte.receber(await entrar(delivery), { mensagens: [{ canal: 'ifood', id: `rb-${++n}-${randomUUID().slice(0, 6)}`, pedido: { externo: ext }, cliente: 'Maria S.', autor, texto }] });
  const doRobo = (ext: string) =>
    q(`select texto, estado from chat_plataforma_msg where tenant_id = $1 and pedido_externo = $2 and autor = 'robo' order by criado_em, id`, [T, ext]).then((r) =>
      r.map((x: any) => x.texto),
    );
  const casosDo = (ext: string) => q(`select * from atendimento_chamado where tenant_id = $1 and tipo = 'chat' and detalhe #>> '{chat,chave}' = $2 order by criado_em`, [T, `ext:${ext}`]);

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    for (const m of ['342_robo_pausa_e_config.sql', '366_ponte_do_chat.sql', '367_chat_ordem_e_indices.sql', '368_ponte_pausada.sql', '379_horario_da_equipe.sql', '382_treinar_atendente.sql', '383_atendente_no_chat.sql', '391_avisos_ao_entregador.sql', '571_recado_da_entrega.sql'])
      await aplicar(m);
    await q(`insert into empresa (id, nome) values ($1, 'teste robô do chat')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: ana }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, status) values ($1, 'Ana', $2, 'ativo') returning id`, [T, loja]);
    const criado = await equipamentos.criar(T, ana, 'gerente', { tipo: 'ponte_chat', nome: 'Ponte do delivery', unidadeId: loja } as any);
    const { codigo } = await equipamentos.gerarCodigo(T, criado.id, ana, 'gerente');
    const p = await equipamentos.parearPorCodigo(codigo, 'PC delivery', 'ponte_chat');
    delivery = { id: p.terminalId as string, segredo: p.segredo as string };
  });
  // O sinal de vida da ponte (logada no iFood): o robô só fala no canal em que algum PC ENVIA (a regra do `pegar`).
  const sinal = async (plataformas: any = { ifood: { logado: true } }) => ponte.estado(await entrar(delivery), { plataformas, versao: '0.6.0', maquina: 'CX-DELIVERY' });
  beforeEach(async () => {
    delete process.env.EDGE_MODE;
    await ajustar(true, true);
    await sinal();
  });
  afterAll(async () => {
    delete process.env.EDGE_MODE;
    for (const tab of ['entrega_recado', 'entregador_aviso', 'entregador_posicao', 'atendimento_chamado', 'chat_plataforma_msg', 'chat_ponte', 'robo_config', 'pedido_externo', 'equipamento', 'colaborador', 'unidade'])
      await q(`delete from ${tab} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  it('responde o "cadê" com o dado do pedido, sem caso; a 3ª pergunta na hora chama a equipe ("já chamei" uma vez); depois fica quieto', async () => {
    await pedido('r-a', { status: 'despachado', minAtras: 5 });
    expect(await fala('r-a', 'Cadê meu pedido?')).toMatchObject({ recebidas: 1, casosNovos: 0, roboRespondeu: 1 });
    expect(await fala('r-a', 'Já saiu?')).toMatchObject({ casosNovos: 0, roboRespondeu: 1 });
    let ditos = await doRobo('r-a');
    expect(ditos).toHaveLength(2);
    for (const d of ditos) expect(d).toMatch(/^Oi, Maria! Seu pedido saiu às \d{2}h\d{2} e chega por volta das 20h32\.$/);
    expect(await casosDo('r-a')).toHaveLength(0);
    // a 3ª na mesma hora: é de uma pessoa
    expect(await fala('r-a', 'Vai demorar?')).toMatchObject({ casosNovos: 1, roboRespondeu: 0 });
    const [caso] = await casosDo('r-a');
    expect(caso).toMatchObject({ status: 'aberto', prioridade: 'normal', mensagem: 'Vai demorar?' });
    expect(caso.detalhe.robo).toMatchObject({ motivo: 'Perguntou de novo pelo pedido (o robô já respondeu)', quer: 'Vai demorar?', jaFez: 'Avisou o cliente no chat que chamou a equipe da loja' });
    ditos = await doRobo('r-a');
    expect(ditos.slice(2)).toEqual([CHAMEI_A_EQUIPE]);
    // com o caso aberto, o robô fica quieto: a fala soma no caso e nada sai dele
    expect(await fala('r-a', 'Alô?')).toMatchObject({ casosNovos: 0, casosSomados: 1, roboRespondeu: 0 });
    expect(await doRobo('r-a')).toHaveLength(3);
  });

  it('a ordem da conversa: a pergunta do cliente vem ANTES da resposta do robô gravada na mesma transação (ERR-379)', async () => {
    await pedido('r-ordem', { status: 'despachado', minAtras: 5 });
    await fala('r-ordem', 'Cadê meu pedido?'); // a pergunta e a resposta: a mesma transação
    await fala('r-ordem', 'Veio errado, um absurdo'); // a reclamação e o "já chamei a equipe": a mesma transação
    const linhas = await q(
      `select autor, texto, criado_em > lag(criado_em) over (order by criado_em, id) as depois
         from chat_plataforma_msg where tenant_id = $1 and pedido_externo = 'r-ordem' order by criado_em, id`,
      [T],
    );
    expect(linhas.map((l: any) => [l.autor, l.texto])).toEqual([
      ['cliente', 'Cadê meu pedido?'],
      ['robo', expect.stringMatching(/^Oi, Maria! Seu pedido saiu às/)],
      ['cliente', 'Veio errado, um absurdo'],
      ['robo', CHAMEI_A_EQUIPE],
    ]);
    expect(linhas.slice(1).map((l: any) => l.depois)).toEqual([true, true, true]); // a hora de cada linha, nunca repetida
  });

  it('o cliente perguntou pelo pedido no chat com ele a caminho (mig 391): o entregador do pedido fica sabendo no app — o robô responde igual', async () => {
    const [{ id: zeca }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, status) values ($1, 'Zeca Moto', $2, 'ativo') returning id`, [T, loja]);
    const id = await pedido('r-av', { status: 'despachado', minAtras: 5 });
    await q(`update pedido_externo set entregador_id = $2 where id = $1`, [id, zeca]);
    expect(await fala('r-av', 'Cadê meu pedido?')).toMatchObject({ roboRespondeu: 1 });
    await fala('r-av', 'Tá demorando demais');
    expect(
      (await q(`select origem, motivo, colaborador_id from entregador_aviso where pedido_id = $1 order by criado_em`, [id])).map((a: any) => [a.origem, a.motivo, a.colaborador_id]),
    ).toEqual([
      ['robo', 'onde_esta', zeca],
      ['robo', 'demora', zeca],
    ]);
    // de novo, com o aviso ainda aberto: não repete
    await fala('r-av', 'cadê??');
    expect(await q(`select count(*)::int as n from entregador_aviso where pedido_id = $1`, [id])).toEqual([{ n: 2 }]);
  });

  it('o ENTREGADOR conversando pelo app (09/11/2026): o robô fica quieto e a fala vai ao caso; passados 15 min, ou a fala de outro da equipe, ele responde', async () => {
    const [{ id: carlos }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, status) values ($1, 'Carlos Moto', $2, 'ativo') returning id`, [T, loja]);
    const comEntregador = async (ext: string) => {
      const id = await pedido(ext, { status: 'despachado', minAtras: 5 });
      await q(`update pedido_externo set entregador_id = $2 where id = $1`, [id, carlos]);
      return id;
    };
    const escreve = (id: string, ext: string, autorId: string, minAtras: number) =>
      q(
        `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_id, pedido_externo, direcao, autor, autor_id, texto, estado, criado_em)
         values ($1,$2,'ifood',$3,$4,'saida','equipe',$5,'Entregador: Estou na portaria','enviada', now() - make_interval(mins => $6::int))`,
        [T, loja, id, ext, autorId, minAtras],
      );
    // há 5 min: a pergunta do cliente é para o entregador — o robô não responde, o caso recebe a fala
    const a = await comEntregador('r-ent-a');
    await escreve(a, 'r-ent-a', carlos, 5);
    expect(await fala('r-ent-a', 'Cadê meu pedido?')).toMatchObject({ casosNovos: 1, roboRespondeu: 0 });
    expect(await doRobo('r-ent-a')).toEqual([]);
    // há 16 min: a conversa dele acabou — o robô volta a responder
    const b = await comEntregador('r-ent-b');
    await escreve(b, 'r-ent-b', carlos, 16);
    expect(await fala('r-ent-b', 'Cadê meu pedido?')).toMatchObject({ casosNovos: 0, roboRespondeu: 1 });
    // a fala de OUTRA pessoa da equipe não é a do entregador do pedido: não cala o robô
    const c = await comEntregador('r-ent-c');
    await escreve(c, 'r-ent-c', ana, 2);
    expect(await fala('r-ent-c', 'Cadê meu pedido?')).toMatchObject({ roboRespondeu: 1 });
  });

  it('o entregador da plataforma: acompanhar pelo app; a retirada pronta: já pode retirar', async () => {
    await pedido('r-b', { status: 'despachado', raw: { delivery: { deliveredBy: 'IFOOD' } } });
    await fala('r-b', 'Cadê meu pedido?');
    expect(await doRobo('r-b')).toEqual(['Oi, Maria! Seu pedido já saiu com o entregador do iFood. Dá para acompanhar pelo app do iFood.']);
    await pedido('r-d', { status: 'pronto', tipo: 'retirada' });
    await fala('r-d', 'Já está pronto? Que horas posso pegar?');
    expect(await doRobo('r-d')).toEqual(['Oi, Maria! Seu pedido está pronto: já pode retirar na loja.']);
  });

  it('reclamação com raiva: o caso nasce URGENTE com o resumo do robô, e o cliente recebe "já chamei a equipe"', async () => {
    await pedido('r-e', { status: 'despachado' });
    expect(await fala('r-e', 'Cadê meu pedido? Isso é um absurdo')).toMatchObject({ casosNovos: 1, roboRespondeu: 0 });
    const [caso] = await casosDo('r-e');
    expect(caso.prioridade).toBe('urgente');
    expect(caso.detalhe.robo).toMatchObject({ humor: 'chateado', motivo: 'Mensagem no chat do iFood' });
    expect(await doRobo('r-e')).toEqual([CHAMEI_A_EQUIPE]);
    // com o caso aberto, nem o "cadê" (que ele saberia responder) faz o robô falar: a equipe está na conversa
    expect(await fala('r-e', 'Cadê meu pedido?')).toMatchObject({ casosNovos: 0, casosSomados: 1, roboRespondeu: 0 });
    expect(await doRobo('r-e')).toEqual([CHAMEI_A_EQUIPE]);
  });

  it('agradecimento: nada (nem resposta, nem caso); pedido entregue que "não chegou": chama a equipe', async () => {
    await pedido('r-f', { status: 'despachado' });
    expect(await fala('r-f', 'Obrigada!')).toMatchObject({ recebidas: 1, casosNovos: 0, roboRespondeu: 0 });
    expect(await doRobo('r-f')).toEqual([]);
    expect(await casosDo('r-f')).toHaveLength(0);
    await pedido('r-g', { status: 'entregue' });
    expect(await fala('r-g', 'Ainda não chegou')).toMatchObject({ casosNovos: 1, roboRespondeu: 0 });
    expect((await casosDo('r-g'))[0].detalhe.robo.motivo).toBe('Perguntou pelo pedido (o robô não tem como dizer)');
  });

  it('ninguém envia pelo canal (sem login, pausada, a 99 só lendo): o robô não fala — o caso nasce com o resumo, sem "já chamei a equipe"', async () => {
    // sem login no iFood: nenhum PC envia
    await sinal({ ifood: { logado: false } });
    await pedido('r-sem', { status: 'despachado', minAtras: 5 });
    expect(await fala('r-sem', 'Cadê meu pedido?')).toMatchObject({ recebidas: 1, casosNovos: 1, roboRespondeu: 0 });
    expect(await doRobo('r-sem')).toEqual([]);
    const [caso] = await casosDo('r-sem');
    expect(caso.detalhe.robo).toMatchObject({ motivo: 'Perguntou pelo pedido', jaFez: 'Não respondeu: nenhum PC da ponte envia pelo chat do iFood agora' });
    // cliente chateado: o caso nasce urgente, mesmo sem envio
    await pedido('r-sem2', { status: 'despachado' });
    expect(await fala('r-sem2', 'Isso é um absurdo')).toMatchObject({ casosNovos: 1, roboRespondeu: 0 });
    expect((await casosDo('r-sem2'))[0].prioridade).toBe('urgente');
    expect(await doRobo('r-sem2')).toEqual([]);
    // o agradecimento segue sem caso (não precisa enviar nada)
    await pedido('r-sem3', { status: 'despachado' });
    expect(await fala('r-sem3', 'Obrigada!')).toMatchObject({ casosNovos: 0 });
    // pausada no PC: também não envia
    await ponte.estado(await entrar(delivery), { plataformas: { ifood: { logado: true } }, pausada: true });
    await pedido('r-pausa', { status: 'despachado', minAtras: 5 });
    expect(await fala('r-pausa', 'Cadê meu pedido?')).toMatchObject({ casosNovos: 1, roboRespondeu: 0 });
    // a 99 só lendo (4a): a ponte lê, mas não envia pela 99 — o robô não responde a 99
    await sinal({ ifood: { logado: true }, '99food': { logado: false, lendo: true } });
    const [{ id: p99 }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, numero, tipo, status, cliente_nome, total, raw, despachado_em)
       values ($1, $2, '99food', '9100000000000003441', '900002', 43600, 'entrega', 'despachado', 'MARIA SILVA', 50,
               jsonb_build_object('receive_address', jsonb_build_object('uid', 900000000000123::numeric)), now() - interval '5 minutes') returning id`,
      [T, loja],
    );
    const r99 = await ponte.receber(await entrar(delivery), {
      mensagens: [{ canal: '99food', id: `99-${randomUUID().slice(0, 8)}`, pedido: { cliente99: '900000000000123' }, cliente: 'Maria', autor: 'cliente', texto: 'Cadê meu pedido?' }],
    });
    expect(r99).toMatchObject({ recebidas: 1, casosNovos: 1, roboRespondeu: 0 });
    expect(await q(`select count(*)::int as n from chat_plataforma_msg where tenant_id = $1 and pedido_id = $2 and autor = 'robo'`, [T, p99])).toEqual([{ n: 0 }]);
    // e o iFood, que ela envia, o robô segue respondendo
    await pedido('r-volta', { status: 'despachado', minAtras: 5 });
    expect(await fala('r-volta', 'Cadê meu pedido?')).toMatchObject({ casosNovos: 0, roboRespondeu: 1 });
  });

  it('o robô desligado: a Etapa 2 (o caso nasce, nada sai do robô); a fala da loja nunca aciona o robô', async () => {
    await ajustar(true, false);
    await pedido('r-h', { status: 'despachado' });
    const r = await fala('r-h', 'Cadê meu pedido?');
    expect(r).toMatchObject({ casosNovos: 1 });
    expect(r).not.toHaveProperty('roboRespondeu');
    expect(await doRobo('r-h')).toEqual([]);
    expect((await casosDo('r-h'))[0].detalhe.robo).toBeUndefined();
    await ajustar(true, true);
    await pedido('r-i', { status: 'despachado' });
    expect(await fala('r-i', 'Cadê meu pedido?', 'loja')).toMatchObject({ recebidas: 1, casosNovos: 0, roboRespondeu: 0 });
    expect(await doRobo('r-i')).toEqual([]);
  });

  // ───── HORÁRIO DA EQUIPE (mig 379): fora do horário da loja da conversa, o caso novo nasce como RECADO ─────
  const FUSO = 'America/Sao_Paulo';
  const daqui3 = new Date(Date.now() + 3 * 86_400_000);
  const semanaSp = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: FUSO, weekday: 'short' }).format(daqui3));
  const VOLTA = new Date(`${daqui3.toLocaleDateString('en-CA', { timeZone: FUSO })}T09:30:00-03:00`); // 30 min antes das 10:00
  const foraDoHorario = async (fn: () => Promise<void>, textoFora: string | null = null) => {
    await q(`update robo_config set equipe_atende = 'loja', equipe_fora_texto = $2 where tenant_id = $1`, [T, textoFora]);
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, horarios) values ($1, $2, $3, true, $4::jsonb)`, [
      T,
      loja,
      `tok-chat-${randomUUID()}`,
      JSON.stringify([{ dia: semanaSp, ativo: true, abre: '10:00', fecha: '11:00' }]),
    ]);
    try {
      await fn();
    } finally {
      await q(`update robo_config set equipe_atende = 'sempre', equipe_fora_texto = null where tenant_id = $1`, [T]);
      await q(`delete from cardapio_config where tenant_id = $1`, [T]);
    }
  };

  it('fora do horário (pedido concluído): o caso nasce RECADO e no lugar do "já chamei" vai a frase de quando a equipe volta', () =>
    foraDoHorario(async () => {
      await pedido('r-noite', { status: 'concluido' });
      expect(await fala('r-noite', 'Veio errado, um absurdo')).toMatchObject({ casosNovos: 1 });
      const [caso] = await casosDo('r-noite');
      expect(caso.detalhe.recado).toMatchObject({ ate: VOLTA.toISOString() });
      expect(caso.detalhe.robo).toMatchObject({ humor: 'chateado' }); // o resumo do robô vai junto
      const ditos = await doRobo('r-noite');
      expect(ditos).toHaveLength(1);
      expect(ditos[0]).toMatch(/^Nossa equipe volta (na|no) .+ às 09:30\. Já deixei o seu recado aqui/);
      expect(ditos[0]).not.toBe(CHAMEI_A_EQUIPE);
      // o recado NÃO cala o robô: o agradecimento é "nada" (com um caso comum, ele ficaria quieto e a fala somaria)
      expect(await fala('r-noite', 'Obrigada!')).toMatchObject({ casosNovos: 0, casosSomados: 0 });
      // o que ele não resolve soma no recado (não abre outro, não repete a frase)
      expect(await fala('r-noite', 'Quero o reembolso')).toMatchObject({ casosNovos: 0, casosSomados: 1 });
      expect(await doRobo('r-noite')).toHaveLength(1);
    }));

  it('fora do horário, a frase da loja com contato não sai no chat: vai a padrão (a trava da plataforma)', () =>
    foraDoHorario(async () => {
      await pedido('r-noite-2', { status: 'entregue' });
      await fala('r-noite-2', 'Não chegou nada');
      const [d] = await doRobo('r-noite-2');
      expect(d).toMatch(/^Nossa equipe volta /);
      expect(d).not.toMatch(/whats/i);
    }, 'Chama no WhatsApp! Voltamos {volta}.'));

  it('fora do horário com o pedido EM ANDAMENTO: conta como horário — caso comum na fila e o "já chamei"', () =>
    foraDoHorario(async () => {
      await pedido('r-andamento', { status: 'despachado' });
      expect(await fala('r-andamento', 'Veio errado, um absurdo')).toMatchObject({ casosNovos: 1 });
      const [caso] = await casosDo('r-andamento');
      expect(caso.detalhe.recado).toBeUndefined();
      expect(await doRobo('r-andamento')).toEqual([CHAMEI_A_EQUIPE]);
    }));

  it('fora do horário com o robô desligado (Etapa 2): o caso nasce RECADO e nada sai do robô', () =>
    foraDoHorario(async () => {
      await ajustar(true, false);
      await pedido('r-noite-3', { status: 'concluido' });
      expect(await fala('r-noite-3', 'Faltou o refri')).toMatchObject({ casosNovos: 1 });
      expect((await casosDo('r-noite-3'))[0].detalhe.recado).toMatchObject({ ate: VOLTA.toISOString() });
      expect(await doRobo('r-noite-3')).toEqual([]);
    }));

  // ───── Q9 (`mockups/regem-chat-ponte-como-whatsapp.html`, CH-2, CH-3 e CH-8): o recado do cliente à entrega pelo chat ─────
  // A ferramenta `recado_para_a_entrega` pelo caminho de verdade: a conversa sai da chave `chat:` da fala gravada pelo
  // `receber`; o recado vai ao app do entregador da loja marcado (o aviso da 391) ou à tela da loja (a 571); grava uma vez.
  describe('Q9 — o recado do cliente à entrega pelo chat (F2a/F2b, mig 571)', () => {
    const SEGREDO = 'segredo-do-robo-teste';
    let segredoAntes: string | undefined;
    const emitidos: Array<{ e: string; d: any }> = [];
    const emitir = (e: string, d: any) => emitidos.push({ e, d });
    beforeAll(() => {
      segredoAntes = process.env.BOT_RESOLVER_SECRET;
      process.env.BOT_RESOLVER_SECRET = SEGREDO;
    });
    afterAll(() => {
      if (segredoAntes === undefined) delete process.env.BOT_RESOLVER_SECRET;
      else process.env.BOT_RESOLVER_SECRET = segredoAntes;
    });
    const chaveDaFala = async (ext: string) => {
      const [m] = await q(`select id from chat_plataforma_msg where tenant_id = $1 and pedido_externo = $2 and autor = 'cliente' order by criado_em, id limit 1`, [T, ext]);
      return chaveDoChat(String(m.id));
    };
    const recado = (chave: string, corpo: Partial<{ recado: string; querFalar: boolean; pedido: string }>) =>
      recadoDaEntregaNoChat(db, emitir, SEGREDO, chave, { recado: '', querFalar: false, pedido: '', ...corpo });
    const recadosDe = (pedidoId: string) =>
      q(`select texto, quer_falar, canal, unidade_id, visto_em from entrega_recado where tenant_id = $1 and pedido_id = $2 order by criado_em, id`, [T, pedidoId]);
    const avisosDe = (pedidoId: string) =>
      q(`select texto, origem, motivo, colaborador_id from entregador_aviso where tenant_id = $1 and pedido_id = $2 order by criado_em, id`, [T, pedidoId]);

    it('sem entregador marcado (a Eclética, CH-4): à tela da loja, grava uma vez e toca uma vez; "quer falar" é outro recado', async () => {
      const id = await pedido('rc-a', { status: 'despachado' });
      await fala('rc-a', 'Oi');
      const chave = await chaveDaFala('rc-a');
      emitidos.length = 0;
      expect(await recado(chave, { recado: '  Moro nos fundos,  o portão é azul ' })).toMatchObject({ ok: true, foiPara: 'loja', jaEstava: false, numero: '4821' });
      expect(await recadosDe(id)).toEqual([{ texto: 'Moro nos fundos, o portão é azul', quer_falar: false, canal: 'ifood', unidade_id: loja, visto_em: null }]);
      expect(emitidos).toEqual([{ e: 'entrega.recado', d: expect.objectContaining({ tenantId: T, pedidoId: id, unidadeId: loja }) }]);
      // a IA chamou de novo com o mesmo recado: não grava outro e não toca de novo
      expect(await recado(chave, { recado: 'Moro nos fundos, o portão é azul' })).toMatchObject({ ok: true, foiPara: 'loja', jaEstava: true });
      expect(await recadosDe(id)).toHaveLength(1);
      expect(emitidos).toHaveLength(1);
      // CH-3: só quer falar com o entregador — nunca telefone; vira recado na tela
      expect(await recado(chave, { querFalar: true })).toMatchObject({ ok: true, foiPara: 'loja', jaEstava: false });
      expect((await recadosDe(id))[1]).toMatchObject({ texto: 'O cliente quer falar com o entregador.', quer_falar: true });
      expect(await avisosDe(id)).toEqual([]); // ninguém marcado: nada ao app
    });

    /** O app do entregador mandou a posição há tantos minutos: até 10, está ligado (ERR-1943). */
    const appHa = (min: number) =>
      q(
        `insert into entregador_posicao (colaborador_id, tenant_id, lat, lng, atualizado_em) values ($1, $2, -22.9, -43.2, now() - make_interval(mins => $3::int))
         on conflict (colaborador_id) do update set atualizado_em = excluded.atualizado_em`,
        [ana, T, min],
      );

    it('saiu com o entregador da loja marcado e o app dele FECHADO: à tela da loja, que passa a ele — nada fica num app que ninguém abre (ERR-1943)', async () => {
      const id = await pedido('rc-b0', { status: 'despachado' });
      await q(`update pedido_externo set entregador_id = $2 where id = $1`, [id, ana]);
      await fala('rc-b0', 'Oi');
      const chave = await chaveDaFala('rc-b0');
      await appHa(11);
      expect(await recado(chave, { recado: 'Estou na portaria' })).toMatchObject({ ok: true, foiPara: 'loja', jaEstava: false });
      expect((await recadosDe(id)).map((x: any) => x.texto)).toEqual(['Estou na portaria']);
      expect(await avisosDe(id)).toEqual([]);
    });

    it('saiu com o entregador da loja marcado e o app dele aberto: ao app dele (o aviso de sempre), uma vez; nada na tela da loja', async () => {
      await appHa(0);
      const id = await pedido('rc-b', { status: 'despachado' });
      await q(`update pedido_externo set entregador_id = $2 where id = $1`, [id, ana]);
      await fala('rc-b', 'Oi');
      const chave = await chaveDaFala('rc-b');
      expect(await recado(chave, { recado: 'Estou na portaria' })).toMatchObject({ ok: true, foiPara: 'entregador', jaEstava: false });
      expect(await avisosDe(id)).toEqual([{ texto: 'Recado do cliente do pedido #4821: Estou na portaria', origem: 'atendimento', motivo: 'outro', colaborador_id: ana }]);
      expect(await recado(chave, { recado: 'Estou na portaria' })).toMatchObject({ ok: true, foiPara: 'entregador', jaEstava: true });
      expect(await avisosDe(id)).toHaveLength(1);
      expect(await recadosDe(id)).toEqual([]);
    });

    it('não dá — entregue, retirada, entregador do iFood: a recusa com o motivo e nada gravado', async () => {
      const casos: Array<[string, any, string]> = [
        ['rc-c1', { status: 'entregue' }, 'pedido_encerrado'],
        ['rc-c2', { status: 'pronto', tipo: 'retirada' }, 'retirada'],
        ['rc-c3', { status: 'despachado', raw: { delivery: { deliveredBy: 'IFOOD' } } }, 'entregador_da_plataforma'],
      ];
      for (const [ext, o, motivo] of casos) {
        const id = await pedido(ext, o);
        await fala(ext, 'Oi');
        expect(await recado(await chaveDaFala(ext), { recado: 'Moro nos fundos' })).toMatchObject({ ok: false, motivo, numero: '4821' });
        expect(await recadosDe(id)).toEqual([]);
        expect(await avisosDe(id)).toEqual([]);
      }
    });

    it('sem recado nem "quer falar": a recusa; senha errada 401; a chave que não existe 404', async () => {
      await pedido('rc-d', { status: 'despachado' });
      await fala('rc-d', 'Oi');
      const chave = await chaveDaFala('rc-d');
      expect(await recado(chave, { recado: '   ' })).toMatchObject({ ok: false, motivo: 'sem_recado' });
      await expect(recadoDaEntregaNoChat(db, emitir, 'errada', chave, { recado: 'x', querFalar: false, pedido: '' })).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(recado(chaveDoChat(randomUUID()), { recado: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('CH-8 — dois pedidos do cliente na 99: pergunta qual; o número dele escolhe; o de outro cliente e o encerrado não contam', async () => {
      const uid = `uid-${randomUUID().slice(0, 8)}`;
      const p99 = async (display: string, status: string, u: string, minAtras: number) =>
        (
          await q(
            `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, numero, tipo, status, cliente_nome, total, raw, criado_em)
             values ($1, $2, '99food', $3, $4, (floor(random()*90000)+10000)::int, 'entrega', $5, 'MARIA', 30, $6::jsonb,
                     now() - make_interval(mins => $7::int)) returning id`,
            [T, loja, `99-${display}-${randomUUID().slice(0, 6)}`, display, status, JSON.stringify({ receive_address: { uid: u }, delivery_type: 2 }), minAtras],
          )
        )[0].id as string;
      const antigo = await p99('7001', 'confirmado', uid, 30);
      const novo = await p99('7002', 'despachado', uid, 0);
      await p99('7003', 'confirmado', `outro-${uid}`, 0);
      await p99('7004', 'entregue', uid, 60);
      // a fala da 99 ligada ao pedido mais recente do cliente (a regra do receber)
      const [m] = await q(
        `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_id, pedido_numero, cliente_nome, direcao, autor, texto, estado)
         values ($1, $2, '99food', $3, '7002', 'Maria', 'entrada', 'cliente', 'Deixa na portaria', 'recebida') returning id`,
        [T, loja, novo],
      );
      const chave = chaveDoChat(String(m.id));
      // a MESMA conta no pedido que a IA lê (roboNoLote) e na ferramenta (V74)
      const dois = async (id: string) => {
        const r: any = await db.execute(sql`select ${doisPedidosSql('pe')} as d from pedido_externo pe where pe.id = ${id}::uuid`);
        return (r.rows ?? r)[0].d;
      };
      expect(await dois(novo)).toBe(true);
      expect(await dois(antigo)).toBe(true);
      const r: any = await recado(chave, { recado: 'Deixa na portaria' });
      expect(r).toMatchObject({ ok: false, motivo: 'dois_pedidos', pedidos: ['7001', '7002'] });
      expect(await recado(chave, { recado: 'Deixa na portaria', pedido: '9999' })).toMatchObject({ ok: false, motivo: 'pedido_nao_achado' });
      expect(await recado(chave, { recado: 'Deixa na portaria', pedido: '7003' })).toMatchObject({ ok: false, motivo: 'pedido_nao_achado' }); // de outro cliente
      expect(await recado(chave, { recado: 'Deixa na portaria', pedido: '#7001' })).toMatchObject({ ok: true, foiPara: 'loja', numero: '7001' });
      expect(await recadosDe(antigo)).toHaveLength(1);
      expect(await recadosDe(novo)).toEqual([]);
      // o outro saiu de andamento: um pedido só, sem pergunta
      await q(`update pedido_externo set status = 'entregue' where id = $1`, [antigo]);
      expect(await dois(novo)).toBe(false);
      expect(await recado(chave, { recado: 'Deixa na portaria' })).toMatchObject({ ok: true, foiPara: 'loja', numero: '7002' });
    });

    it('a 571: a conferência no mesmo Run vem toda ok, e aplicada de novo não muda nada', async () => {
      await aplicar('571_recado_da_entrega.sql');
      const texto = readFileSync(MIG('571_recado_da_entrega.sql'), 'utf8');
      const marca = texto.indexOf('-- Conferência no MESMO Run');
      expect(marca).toBeGreaterThan(0);
      const conf = await q(texto.slice(texto.indexOf('\n', marca) + 1));
      expect(conf).toHaveLength(4);
      for (const l of conf) expect(l.ok).toBe(true);
    });

    describe('F2b — o recado na tela da loja (Painel do Delivery e "Quem leva?")', () => {
      const sinais: Array<{ e: string; d: any }> = [];
      const auditados: any[] = [];
      const tela = new RecadosDaEntregaService(
        db,
        { registrar: async (x: any) => void auditados.push(x) } as any,
        { emit: (e: string, d: any) => sinais.push({ e, d }) } as any,
      );
      const gerente = (o: Record<string, unknown> = {}) => ({ colaboradorId: ana, tenantId: T, categoria: 'gerente', ...o }) as any;
      // Um recado gravado direto (como o atendente grava): a loja, o pedido e o texto.
      const gravar = async (pedidoId: string, texto: string, unidade: string | null) =>
        (
          await q(
            `insert into entrega_recado (tenant_id, unidade_id, pedido_id, canal, texto) values ($1, $2, $3, 'ifood', $4) returning id`,
            [T, unidade, pedidoId, texto],
          )
        )[0].id as string;
      let lojaB: string;
      const ids: Record<string, string> = {};
      const pedidos: Record<string, string> = {};
      beforeAll(async () => {
        [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
        pedidos.a = await pedido('rf-a');
        await fala('rf-a', 'Oi');
        expect(await recado(await chaveDaFala('rf-a'), { recado: 'Portão azul, interfone quebrado' })).toMatchObject({ ok: true, foiPara: 'loja' });
        [{ id: ids.a }] = await q(`select id from entrega_recado where pedido_id = $1`, [pedidos.a]);
        pedidos.b = await pedido('rf-b');
        await q(`update pedido_externo set unidade_id = $2 where id = $1`, [pedidos.b, lojaB]);
        ids.b = await gravar(pedidos.b, 'Casa dos fundos', lojaB);
        pedidos.semLoja = await pedido('rf-s');
        await q(`update pedido_externo set unidade_id = null where id = $1`, [pedidos.semLoja]);
        ids.semLoja = await gravar(pedidos.semLoja, 'Ao lado da farmácia', null);
        pedidos.cancelado = await pedido('rf-c', { status: 'cancelado' });
        ids.cancelado = await gravar(pedidos.cancelado, 'Deixa no vizinho', loja);
        pedidos.velho = await pedido('rf-v');
        ids.velho = await gravar(pedidos.velho, 'Recado de ontem', loja);
        await q(`update entrega_recado set criado_em = now() - interval '13 hours' where id = $1`, [ids.velho]);
      });
      const nossos = (r: { recados: Array<{ id: string }> }) => r.recados.map((x) => x.id).filter((id) => Object.values(ids).includes(id));

      it('a leitura: a loja e o pedido sem loja (a régua da lista do Painel); nunca outra loja, o encerrado nem o de 13 h atrás', async () => {
        const naLoja = await tela.abertos(gerente(), loja);
        expect(naLoja.lido).toBe(true);
        expect(nossos(naLoja).sort()).toEqual([ids.a, ids.semLoja].sort());
        expect(naLoja.recados.find((r) => r.id === ids.a)).toEqual({
          id: ids.a,
          pedidoId: pedidos.a,
          numero: '4821',
          canal: 'ifood',
          texto: 'Portão azul, interfone quebrado',
          querFalar: false,
          criadoEm: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
        });
        // o presidente em "todas as lojas": as duas lojas
        expect(nossos(await tela.abertos(gerente({ categoria: 'presidente' }), null)).sort()).toEqual([ids.a, ids.b, ids.semLoja].sort());
        // a conta sem loja (NIL) não vê nada — nem o sem loja (fail-closed)
        expect(await tela.abertos(gerente(), NIL_UUID)).toEqual({ lido: true, recados: [] });
        // a outra empresa não vê nada desta
        expect(nossos(await tela.abertosNaEmpresa(randomUUID(), null))).toEqual([]);
        await expect(tela.abertos(gerente(), 'loja-x')).rejects.toBeInstanceOf(BadRequestException);
      });

      it('"Visto": grava uma vez com quem marcou, audita e dá o sinal; o 2º toque devolve quem marcou; outra loja/empresa = 404', async () => {
        sinais.length = 0;
        auditados.length = 0;
        expect(await tela.visto(gerente(), loja, ids.a, {})).toEqual({ ok: true, id: ids.a, jaEstava: false, vistoEm: expect.any(String), vistoPor: 'Ana' });
        expect(await q(`select visto_por, visto_por_nome from entrega_recado where id = $1`, [ids.a])).toEqual([{ visto_por: ana, visto_por_nome: 'Ana' }]);
        expect(sinais).toEqual([{ e: 'entrega.recado', d: { tenantId: T, unidadeId: loja, pedidoId: pedidos.a, id: ids.a } }]);
        expect(auditados).toEqual([
          expect.objectContaining({ tenantId: T, atorId: ana, tipo: 'delivery', acao: 'recado_da_entrega_visto', entidadeId: ids.a, origem: 'web' }),
        ]);
        // a outra tela tocou "Visto" no mesmo recado: nada grava, nada toca, a resposta diz quem marcou
        expect(await tela.visto(gerente(), loja, ids.a, undefined)).toMatchObject({ ok: true, jaEstava: true, vistoPor: 'Ana' });
        expect(sinais).toHaveLength(1);
        expect(auditados).toHaveLength(1);
        expect(nossos(await tela.abertos(gerente(), loja))).toEqual([ids.semLoja]);
        // de outra loja, de outra empresa, que não existe, id inválido: 404; corpo com campo: 400
        await expect(tela.visto(gerente(), loja, ids.b, {})).rejects.toBeInstanceOf(NotFoundException);
        await expect(tela.vistoNaEmpresa(randomUUID(), null, ids.b, { id: null, nome: null, perfil: 'gerente' }, 'web')).rejects.toBeInstanceOf(NotFoundException);
        await expect(tela.visto(gerente(), loja, randomUUID(), {})).rejects.toBeInstanceOf(NotFoundException);
        await expect(tela.visto(gerente(), loja, 'abc', {})).rejects.toBeInstanceOf(NotFoundException);
        await expect(tela.visto(gerente(), loja, ids.semLoja, { pedidoId: pedidos.semLoja })).rejects.toBeInstanceOf(BadRequestException);
        await expect(tela.visto(gerente(), NIL_UUID, ids.semLoja, {})).rejects.toBeInstanceOf(BadRequestException);
        expect(await q(`select visto_em from entrega_recado where id = any($1::uuid[])`, [[ids.b, ids.semLoja]])).toEqual([{ visto_em: null }, { visto_em: null }]);
        // depois do "Visto", o mesmo recado de novo é recado novo (o índice único vale só para o aberto)
        expect(await recado(await chaveDaFala('rf-a'), { recado: 'Portão azul, interfone quebrado' })).toMatchObject({ ok: true, foiPara: 'loja', jaEstava: false });
      });

      it('o "Visto" vindo do servidor da loja: quem marcou pelo cadastro da empresa; o de outra empresa não vale; campo a mais 400', async () => {
        await expect(tela.vistoVindoDaLoja(T, { id: ids.b, unidade: lojaB, atorId: ana, atorPerfil: 'gerente', atorNome: 'Outro' })).rejects.toBeInstanceOf(
          BadRequestException,
        );
        await expect(tela.vistoVindoDaLoja(T, { id: ids.b, unidade: loja, atorId: ana })).rejects.toBeInstanceOf(NotFoundException);
        expect(await tela.vistoVindoDaLoja(T, { id: ids.b, unidade: lojaB, atorId: randomUUID(), atorPerfil: 'gerente' })).toMatchObject({
          ok: true,
          jaEstava: false,
          vistoPor: null,
        });
        expect(await q(`select visto_por, visto_por_nome from entrega_recado where id = $1`, [ids.b])).toEqual([{ visto_por: null, visto_por_nome: null }]);
        expect(await tela.vistoVindoDaLoja(T, { id: ids.semLoja, unidade: null, atorId: ana, atorPerfil: 'gerente' })).toMatchObject({ jaEstava: false, vistoPor: 'Ana' });
        expect(auditados.at(-1)).toMatchObject({ origem: 'servidor_loja', atorId: ana });
      });
    });
  });
});
