import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { PonteChatGuard, type PonteCtx } from './ponte-chat.guard';
import { PonteChatService } from './ponte-chat.service';
import { CHAMEI_A_EQUIPE } from './robo-do-chat';
import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { chaveDoChat } from '../../common/conversa-do-robo';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { doisPedidosSql, recadoDaEntregaNoChat } from './recado-da-entrega';
import { type CorpoDoRecadoACozinha, SEM_RETORNO, recadoDaCozinhaNoChat } from './recado-da-cozinha';
import { mudancasPedidasNoApp, textoDoCaso } from './mudanca-pelo-app';
import { TRIAGEM_PADRAO, casoDaLinha, nivelAgora } from '../../common/triagem';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { DeliveryService } from '../delivery/delivery.service';
import { abrirCasoDoCancelamentoNa99 } from '../integracoes/food99/food99-cancelamento';
import { registrarCancelamentoParcial } from '../integracoes/food99/food99-parcial';
import { registrarAlteracaoIfood, registrarPedidoDeEnderecoIfood } from '../integracoes/ifood/ifood-alterado';
import { registrarCancelamentoRecusadoIfood } from '../integracoes/ifood/ifood-cancelamento';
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
    // "O robô faz mudanças simples" (mig 363), que a ponte lê: só a coluna — a migration inteira pede a cadeia do `robo_carrinho`.
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa('alter table robo_config add column if not exists muda_pedido boolean not null default true;')));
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

  // ───── CH-9 a CH-13 (`mockups/regem-chat-ponte-como-whatsapp.html`): o recado à cozinha e o pedido de mudança pelo app do iFood ─────
  // Com os serviços de verdade: o pedido do iFood é aceito e vira venda, cartão e via; o que se confere é o que a cozinha, a tela da
  // loja, o cliente e a Central recebem. Cada cenário numa empresa própria (a loja com impressora, só com KDS, com servidor ligado).
  describe('CH-9 a CH-13 — o recado à cozinha e o pedido de mudança pelo app do iFood', () => {
    const SEGREDO = 'segredo-da-cozinha-teste';
    let segredoAntes: string | undefined;
    const empresas: string[] = [];
    const sinais: Array<{ e: string; d: any }> = [];
    const avisa = { emit: (e: string, d: any) => (sinais.push({ e, d }), true) } as any;
    const dosSinais = (e: string) => sinais.filter((s) => s.e === e).map((s) => s.d);
    const auditoria = { registrar: async () => undefined } as any;
    const semEfeito = new Proxy({}, { get: () => async () => undefined }) as any; // cashback e fidelidade
    const producao = new ProducaoPedidoService(db, auditoria, avisa);
    const vendas = new VendasService(db, auditoria, avisa, producao, new FiscalService(db, auditoria), {} as any);
    const entregas = new DeliveryService(db, vendas, producao, semEfeito, semEfeito, avisa, { flashPedidos: () => undefined } as any);
    const ponteDaLoja = new PonteChatService(db, avisa, entregas);

    beforeAll(async () => {
      segredoAntes = process.env.BOT_RESOLVER_SECRET;
      process.env.BOT_RESOLVER_SECRET = SEGREDO;
      // "Servidor da loja ligado" e a fila de comandos dele são da nuvem (o banco do CI é de loja — V44).
      await pool
        .query(
          `create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid,
             recebido_em timestamptz not null default now())`,
        )
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
      if (!(await q(`select to_regclass(current_schema() || '.edge_comando') is not null as ok`))[0].ok) {
        await aplicar('124_edge_release_comando.sql');
        await aplicar('269_impressora_status_codepage_comando_destino.sql');
      }
    });
    afterAll(async () => {
      if (segredoAntes === undefined) delete process.env.BOT_RESOLVER_SECRET;
      else process.env.BOT_RESOLVER_SECRET = segredoAntes;
      if (!empresas.length) return;
      for (const t of ['entrega_recado', 'atendimento_chamado', 'chat_plataforma_msg', 'chat_ponte', 'robo_config', 'pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido', 'pedido_externo',
        'lancamento_caixa', 'comanda', 'edge_status', 'edge_heartbeat', 'edge_comando', 'delivery_config', 'modulo_ativacao', 'equipamento', 'produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }, 120_000);

    // ── a loja, o pedido aceito e o que se lê de cada lado ──
    type Loja = { t: string; u: string; impressora: string | null; ponte: PonteCtx; aparelho: (tipo: string, nome: string) => Promise<string> };
    async function lojaNova(o: { impressora?: boolean; kds?: boolean; mudaPedido?: boolean; robo?: boolean } = {}): Promise<Loja> {
      const [{ id: t }] = await q(`insert into empresa (nome) values ('teste recado à cozinha') returning id`);
      empresas.push(t);
      const [{ id: u }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]);
      await q(
        `insert into produto (tenant_id, codigo, nome, preco_venda, vai_para_producao)
         values ($1, 'XS1', 'X-Salada de teste', 20, true), ($1, 'BT1', 'Batata de teste', 10, true)`,
        [t],
      );
      const aparelho = async (tipo: string, nome: string) =>
        (
          await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1, $2, $3, $4, $5, true) returning id`, [t, u, tipo, nome, `tok-${randomUUID()}`])
        )[0].id as string;
      const impressora = o.impressora ? await aparelho('impressora', 'Cozinha') : null;
      if (impressora)
        await q(`update equipamento set conexao = 'rede', host = '10.0.0.11', porta = 9100, papel = 'producao', faz_producao = true, padrao = true where id = $1`, [impressora]);
      if (o.kds) await aparelho('kds', 'KDS da cozinha');
      await q(
        `insert into robo_config (tenant_id, chat_ponte_ligada, chat_robo_responde, chat_aviso_saiu, chat_aviso_chegando, chat_aviso_obrigado, muda_pedido)
         values ($1, true, $2, false, false, false, $3)`,
        [t, o.robo ?? true, o.mudaPedido ?? true],
      );
      const ctx: PonteCtx = { id: await aparelho('ponte_chat', 'Ponte da loja'), tenantId: t, unidadeId: u, nome: 'Ponte da loja' };
      await ponteDaLoja.estado(ctx, { plataformas: { ifood: { logado: true } }, versao: '0.8.1', maquina: 'PC-LOJA' });
      return { t, u, impressora, ponte: ctx, aparelho };
    }
    /** O pedido do iFood aceito de verdade: X-Salada (com a observação "Bem passado", que veio do canal) e batata. */
    async function pedidoAceito(l: Loja, o: { tipo?: 'entrega' | 'retirada' } = {}) {
      const ext = `cz-${randomUUID().slice(0, 8)}`;
      const itens = [
        { codigo: 'XS1', descricao: 'X-Salada de teste', quantidade: 1, precoUnitario: 20, observacao: 'Bem passado' },
        { codigo: 'BT1', descricao: 'Batata de teste', quantidade: 1, precoUnitario: 10 },
      ];
      const [{ id }] = await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total)
         values ($1, $2, 'ifood', $3, '4821', 'MARIA SILVA', $4, 'novo', $5::jsonb, 30) returning id`,
        [l.t, l.u, ext, o.tipo ?? 'entrega', JSON.stringify(itens)],
      );
      expect(await entregas.materializarSeNovoExterno(l.t, 'ifood', ext)).toBe('aceito');
      const [{ comanda_id: comandaId }] = await q(`select comanda_id from pedido_externo where id = $1`, [id]);
      // A via da venda pode ser gravada em segundo plano: espera por ela antes de medir o que o recado imprime (ERR-255).
      for (let i = 0; l.impressora && i < 100 && !(await vias(comandaId)).length; i++) await new Promise((r) => setTimeout(r, 100));
      return { id: id as string, ext, comandaId: comandaId as string };
    }
    /** As datas chegam em texto nesta conexão (o drizzle troca o leitor de tipos do pg). */
    const instante = (v: unknown) => new Date(String(v)).getTime();
    const vias = (comandaId: string) =>
      q(`select conteudo from impressao_job where comanda_id = $1 and via = 'producao' order by criado_em, id`, [comandaId]).then((r) => r.map((x: any) => x.conteudo as string));
    const cartoes = (comandaId: string) => q(`select id, status, obs, alterado_em, updated_at from producao_pedido where comanda_id = $1 order by criado_em, id`, [comandaId]);
    /** A observação de cada item dos cartões da venda, pelo nome do item. */
    const notas = async (comandaId: string): Promise<Record<string, string | null>> =>
      Object.fromEntries(
        (
          await q(`select i.descricao, i.observacao from producao_pedido_item i join producao_pedido p on p.id = i.pedido_id where p.comanda_id = $1`, [comandaId])
        ).map((r: any) => [r.descricao, r.observacao]),
      );
    /** A venda e o pedido como estão: a nuvem nunca escreve neles por causa de um recado (a venda em dobro do ERR-1921). */
    const vendaEPedido = async (p: { id: string; comandaId: string }) =>
      JSON.stringify([
        await q(`select id, descricao, quantidade, preco_unitario, observacao, updated_at from comanda_item where comanda_id = $1 order by id`, [p.comandaId]),
        await q(`select status, total, updated_at from comanda where id = $1`, [p.comandaId]),
        await q(`select status, itens, observacao, total, updated_at from pedido_externo where id = $1`, [p.id]),
      ]);
    const naTela = (pedidoId: string) => q(`select texto from entrega_recado where pedido_id = $1 order by criado_em, id`, [pedidoId]).then((r) => r.map((x: any) => x.texto as string));
    const casosDoPedido = (pedidoId: string) => q(`select * from atendimento_chamado where pedido_id = $1 order by criado_em, id`, [pedidoId]);
    const roboDisse = (pedidoId: string) =>
      q(`select texto from chat_plataforma_msg where pedido_id = $1 and autor = 'robo' order by criado_em, id`, [pedidoId]).then((r) => r.map((x: any) => x.texto as string));
    /** O nível que a fila mostra agora (1 = Imediato), pela mesma conta da tela. */
    const nivelNaFila = async (casoId: string) => {
      const [c] = await q(
        `select nivel, tipo, prioridade, sinais, nivel_desde as "nivelDesde", criado_em as "criadoEm", prazo_em as "prazoEm", pego_em as "pegoEm",
                aguardando_desde as "aguardandoDesde", responsavel_id as "responsavelId", nivel_manual as "nivelManual", detalhe
           from atendimento_chamado where id = $1`,
        [casoId],
      );
      return nivelAgora(casoDaLinha(c), new Date(), TRIAGEM_PADRAO).nivel;
    };
    let k = 0;
    /** Falas do cliente pela ponte, num lote só (`id`: a mesma mensagem de novo). */
    const diz = (l: Loja, ext: string, textos: string | string[], id?: string) =>
      ponteDaLoja.receber(l.ponte, {
        mensagens: [textos].flat().map((texto) => ({ canal: 'ifood', id: id ?? `cz-${++k}-${randomUUID().slice(0, 6)}`, pedido: { externo: ext }, cliente: 'Maria S.', autor: 'cliente', texto })),
      });
    /** A ferramenta `recado_para_a_cozinha`, pela chave da conversa (a primeira fala do cliente). */
    const recado = async (l: Loja, ext: string, corpo: Partial<CorpoDoRecadoACozinha>) => {
      const [m] = await q(`select id from chat_plataforma_msg where tenant_id = $1 and pedido_externo = $2 and autor = 'cliente' order by criado_em, id limit 1`, [l.t, ext]);
      return recadoDaCozinhaNoChat(db, avisa.emit, (o) => entregas.recadoNaCozinha(o), SEGREDO, chaveDoChat(String(m.id)), { recado: '', item: '', pedido: '', ...corpo });
    };

    it('CH-9 — em produção: a nota só no item dito, o cartão "alterado", a via nova e a tela da loja; a venda não muda; o 2º recado leva o 1º; repetido não faz nada', async () => {
      const l = await lojaNova({ impressora: true, kds: true });
      const p = await pedidoAceito(l);
      await diz(l, p.ext, 'Obrigada!');
      const intocada = await vendaEPedido(p);
      const [antes] = await cartoes(p.comandaId);
      expect(await cartoes(p.comandaId)).toHaveLength(1);
      expect(await vias(p.comandaId)).toHaveLength(1);
      sinais.length = 0;

      expect(await recado(l, p.ext, { recado: '  Sem   picles ', item: 'x-salada' })).toEqual({
        ok: true,
        foiPara: 'cozinha',
        jaEstava: false,
        numero: '4821',
        mensagem: 'Recado gravado no cartão da cozinha, no pedido #4821. Diga ao cliente que você avisou a cozinha — não prometa que ainda dá tempo.' + SEM_RETORNO,
      });
      // o item dito, depois do que já estava escrito; o outro item, como estava
      let n = await notas(p.comandaId);
      expect(n['X-Salada de teste']).toMatch(/^Bem passado; CLIENTE PEDIU \d{2}:\d{2}: Sem picles$/);
      expect(n['Batata de teste']).toBeNull();
      // o cartão com o aviso de pedido alterado (o som e o "Visto" de sempre); a mudança desce à loja pelo sync (`updated_at`)
      const [c1] = await cartoes(p.comandaId);
      expect(c1).toMatchObject({ id: antes.id, status: 'recebido', obs: 'ALTERADO' });
      expect(antes.alterado_em).toBeNull();
      expect(instante(c1.alterado_em)).toBeGreaterThan(0);
      expect(instante(c1.updated_at)).toBeGreaterThan(instante(antes.updated_at));
      // a via nova, inteira, com o destaque e a nota no item
      let papel = await vias(p.comandaId);
      expect(papel).toHaveLength(2);
      for (const trecho of ['@CBD4 PEDIDO\n@CBD4 ALTERADO', 'O CLIENTE PEDIU - ', '@B X-Salada de teste\n@BD SEM PICLES', 'Batata de teste']) expect(papel[1]).toContain(trecho);
      expect(papel[1]).not.toContain('NO PEDIDO TODO');
      // a tela da loja e os avisos às telas, uma vez cada
      expect(await naTela(p.id)).toEqual(['PARA A COZINHA: x-salada: Sem picles']);
      expect(dosSinais('producao.evento')).toEqual([expect.objectContaining({ tenantId: l.t, unidadeId: l.u, pedidoId: antes.id, tipo: 'atualizado' })]);
      expect(dosSinais('entrega.recado')).toEqual([expect.objectContaining({ tenantId: l.t, unidadeId: l.u, pedidoId: p.id })]);

      // o 2º recado, sem dizer de qual item: em todos; o 1º continua, também na via que manda jogar a anterior fora
      expect(await recado(l, p.ext, { recado: 'Manda ketchup' })).toMatchObject({ ok: true, foiPara: 'cozinha', jaEstava: false });
      n = await notas(p.comandaId);
      expect(n['X-Salada de teste']).toMatch(/^Bem passado; CLIENTE PEDIU \d{2}:\d{2}: Sem picles; CLIENTE PEDIU \d{2}:\d{2} \(pedido todo\): Manda ketchup$/);
      expect(n['Batata de teste']).toMatch(/^CLIENTE PEDIU \d{2}:\d{2} \(pedido todo\): Manda ketchup$/);
      const [c2] = await cartoes(p.comandaId);
      expect(instante(c2.alterado_em)).toBeGreaterThan(instante(c1.alterado_em)); // o aviso volta mesmo com o "Visto" dado no 1º
      papel = await vias(p.comandaId);
      expect(papel).toHaveLength(3);
      expect(papel[2]).toContain('@B NO PEDIDO TODO\n@BD MANDA KETCHUP');
      expect(papel[2].toUpperCase()).toContain('SEM PICLES');

      // a IA chamou de novo com o mesmo recado: nada se repete, e a resposta diz que a cozinha já tem
      sinais.length = 0;
      expect(await recado(l, p.ext, { recado: 'Sem picles', item: 'x-salada' })).toMatchObject({
        ok: true,
        foiPara: 'cozinha',
        jaEstava: true,
        mensagem: expect.stringContaining('A cozinha já tinha esse recado, no pedido #4821.'),
      });
      expect(await notas(p.comandaId)).toEqual(n);
      expect((await cartoes(p.comandaId))[0]).toEqual(c2);
      expect(await vias(p.comandaId)).toHaveLength(3);
      expect(await naTela(p.id)).toHaveLength(2);
      expect(sinais).toEqual([]);
      // a venda e o pedido, como estavam
      expect(await vendaEPedido(p)).toBe(intocada);
    });

    it('CH-9 — o "Pronto" da tela que ainda não viu o recado é recusado (409); com o cartão relido, passa', async () => {
      const l = await lojaNova({ kds: true });
      const p = await pedidoAceito(l);
      await diz(l, p.ext, 'Obrigada!');
      const [{ id: cartao }] = await cartoes(p.comandaId);
      await recado(l, p.ext, { recado: 'Sem cebola' });
      const [{ alterado_em: revisao }] = await cartoes(p.comandaId);
      await expect(producao.avancar(l.t, null as any, cartao, undefined, undefined, 'recebido', null)).rejects.toBeInstanceOf(ConflictException);
      expect((await cartoes(p.comandaId))[0].status).toBe('recebido');
      await producao.avancar(l.t, null as any, cartao, undefined, undefined, 'recebido', new Date(revisao).toISOString());
      expect((await cartoes(p.comandaId))[0].status).not.toBe('recebido');
    });

    it('CH-9 — "avisei a cozinha" só com quem veja: o KDS ligado basta; sem KDS e sem impressora, ou com o módulo desligado, o recado é da tela da loja', async () => {
      const soKds = await lojaNova({ kds: true });
      const a = await pedidoAceito(soKds);
      await diz(soKds, a.ext, 'Obrigada!');
      expect(await recado(soKds, a.ext, { recado: 'Sem cebola' })).toMatchObject({ ok: true, foiPara: 'cozinha' });
      expect(await vias(a.comandaId)).toEqual([]);

      await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, null, 'kds', false)`, [soKds.t]);
      const b = await pedidoAceito(soKds);
      await diz(soKds, b.ext, 'Obrigada!');
      const nada = await lojaNova();
      const c = await pedidoAceito(nada);
      await diz(nada, c.ext, 'Obrigada!');
      for (const [l, p] of [[soKds, b], [nada, c]] as const) {
        expect(await recado(l, p.ext, { recado: 'Sem cebola' })).toEqual({
          ok: true,
          foiPara: 'loja',
          jaEstava: false,
          numero: '4821',
          mensagem: 'O recado foi para a tela da loja, no pedido #4821. Diga ao cliente que você avisou a loja — não diga que a cozinha já viu nem prometa que ainda dá tempo.' + SEM_RETORNO,
        });
        expect(await naTela(p.id)).toEqual(['PARA A COZINHA: Sem cebola']);
      }
    });

    it('CH-10 e CH-11 — pronto: a tela da loja, com o cartão como estava; já saiu, já acabou, ou a loja desligou as mudanças: recusa com o motivo e nada gravado', async () => {
      const l = await lojaNova({ impressora: true, kds: true });
      const situacao = async (o: { tipo?: 'entrega' | 'retirada'; pedido?: string; cartao?: string }) => {
        const p = await pedidoAceito(l, { tipo: o.tipo });
        await diz(l, p.ext, 'Obrigada!');
        if (o.cartao) await q(`update producao_pedido set status = $2 where comanda_id = $1`, [p.comandaId, o.cartao]);
        if (o.pedido) await q(`update pedido_externo set status = $2 where id = $1`, [p.id, o.pedido]);
        return { ...p, antes: JSON.stringify([await cartoes(p.comandaId), await notas(p.comandaId), await vias(p.comandaId)]) };
      };
      const intacta = async (p: { comandaId: string; antes: string }) =>
        expect(JSON.stringify([await cartoes(p.comandaId), await notas(p.comandaId), await vias(p.comandaId)])).toBe(p.antes);

      const pronto = await situacao({ pedido: 'pronto', cartao: 'pronto' });
      expect(await recado(l, pronto.ext, { recado: 'Manda ketchup' })).toMatchObject({
        ok: true,
        foiPara: 'loja',
        mensagem: 'O pedido #4821 já está pronto: o recado foi para a tela da loja. Diga ao cliente que o pedido já está pronto e que você pediu para a loja ver se ainda dá — não prometa.' + SEM_RETORNO,
      });
      await intacta(pronto);
      expect(await naTela(pronto.id)).toEqual(['PARA A COZINHA: Manda ketchup']);

      // a cozinha acabou de marcar "Pronto" e o pedido ainda diz "em produção": não há cartão a avisar, e ninguém diz que avisou
      const quase = await situacao({ cartao: 'pronto' });
      expect(await recado(l, quase.ext, { recado: 'Manda ketchup' })).toMatchObject({ ok: true, foiPara: 'loja', mensagem: expect.stringContaining('você avisou a loja') });
      await intacta(quase);

      // a retirada esperando no balcão também se chama "despachado": a comida ainda está na loja
      const noBalcao = await situacao({ tipo: 'retirada', pedido: 'despachado', cartao: 'entregue' });
      expect(await recado(l, noBalcao.ext, { recado: 'Manda ketchup' })).toMatchObject({ ok: true, foiPara: 'loja' });
      await intacta(noBalcao);

      for (const [o, motivo] of [
        [{ pedido: 'despachado', cartao: 'entregue' }, 'ja_saiu'],
        [{ pedido: 'concluido', cartao: 'entregue' }, 'pedido_encerrado'],
        [{ pedido: 'cancelado', cartao: 'cancelado' }, 'pedido_encerrado'],
      ] as const) {
        const p = await situacao(o);
        expect(await recado(l, p.ext, { recado: 'Manda ketchup' })).toMatchObject({ ok: false, motivo, numero: '4821' });
        await intacta(p);
        expect(await naTela(p.id)).toEqual([]);
      }

      const semMudanca = await lojaNova({ impressora: true, kds: true, mudaPedido: false });
      const p = await pedidoAceito(semMudanca);
      await diz(semMudanca, p.ext, 'Obrigada!');
      expect(await recado(semMudanca, p.ext, { recado: 'Sem cebola' })).toMatchObject({ ok: false, motivo: 'com_a_equipe', mensagem: expect.stringContaining('não diga que avisou a cozinha') });
      expect(await naTela(p.id)).toEqual([]);
      expect((await cartoes(p.comandaId))[0].obs).not.toBe('ALTERADO');
      expect(await vias(p.comandaId)).toHaveLength(1);
    });

    it('CH-9 — a loja com servidor ligado: a via vai por UM comando, ao servidor vivo, e nada entra na fila da nuvem', async () => {
      const l = await lojaNova({ impressora: true, kds: true });
      const p = await pedidoAceito(l); // a venda nasce antes: com o servidor ligado, quem aceita é ele
      await diz(l, p.ext, 'Obrigada!');
      await l.aparelho('servidor_local', 'Servidor antigo'); // cadastrado e sem batida
      const vivo = await l.aparelho('servidor_local', 'Servidor da loja');
      await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, recebido_em) values ($1, $2, $3, '1.30.23', now())`, [vivo, l.t, l.u]);
      expect(await recado(l, p.ext, { recado: 'Sem picles', item: 'x-salada' })).toMatchObject({ ok: true, foiPara: 'cozinha', jaEstava: false });
      const comandos = await q(`select comando, status, equipamento_id, dados from edge_comando where tenant_id = $1`, [l.t]);
      expect(comandos).toEqual([
        {
          comando: 'imprimir',
          status: 'pendente',
          equipamento_id: vivo,
          dados: { equipamentoId: l.impressora, via: 'producao', comandaId: p.comandaId, pedidoId: null, vias: null, conteudo: expect.stringContaining('@BD SEM PICLES') },
        },
      ]);
      expect(await vias(p.comandaId)).toHaveLength(1); // só a da venda
      expect((await notas(p.comandaId))['X-Salada de teste']).toMatch(/CLIENTE PEDIU \d{2}:\d{2}: Sem picles$/);
    });

    it('CH-11 — alergia: o recado vai à cozinha e a resposta manda chamar também a equipe, sem garantir nada', async () => {
      const l = await lojaNova({ impressora: true });
      const p = await pedidoAceito(l);
      await diz(l, p.ext, 'Obrigada!');
      const r = await recado(l, p.ext, { recado: 'Sem camarão, sou alérgica' });
      expect(r).toMatchObject({ ok: true, foiPara: 'cozinha' });
      expect(r.mensagem).toContain('chame também a equipe agora');
      expect(r.mensagem).toContain('não garanta');
    });

    it('CH-8 — dois pedidos do cliente na 99: pergunta de qual é, e o recado só entra no escolhido', async () => {
      const l = await lojaNova({ kds: true });
      const uid = `uid-${randomUUID().slice(0, 8)}`;
      const na99 = async (numero: string, minAtras: number) => {
        const p = await pedidoAceito(l);
        await q(`update pedido_externo set canal = '99food', display_id = $2, raw = $3::jsonb, criado_em = now() - make_interval(mins => $4::int) where id = $1`, [
          p.id,
          numero,
          JSON.stringify({ receive_address: { uid }, delivery_type: 2 }),
          minAtras,
        ]);
        return p;
      };
      const antigo = await na99('7001', 20);
      const novo = await na99('7002', 1);
      const [m] = await q(
        `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_id, pedido_numero, cliente_nome, direcao, autor, texto, estado)
         values ($1, $2, '99food', $3, '7002', 'Maria', 'entrada', 'cliente', 'Sem cebola', 'recebida') returning id`,
        [l.t, l.u, novo.id],
      );
      const passa = (pedido: string) =>
        recadoDaCozinhaNoChat(db, avisa.emit, (o) => entregas.recadoNaCozinha(o), SEGREDO, chaveDoChat(String(m.id)), { recado: 'Sem cebola', item: '', pedido });
      expect(await passa('')).toMatchObject({ ok: false, motivo: 'dois_pedidos', pedidos: ['7001', '7002'] });
      expect(await passa('9999')).toMatchObject({ ok: false, motivo: 'pedido_nao_achado' });
      for (const p of [antigo, novo]) expect((await notas(p.comandaId))['Batata de teste']).toBeNull();
      expect(await passa('7001')).toMatchObject({ ok: true, foiPara: 'cozinha', numero: '7001' });
      expect((await notas(antigo.comandaId))['Batata de teste']).toMatch(/Sem cebola$/);
      expect((await notas(novo.comandaId))['Batata de teste']).toBeNull();
    });

    // ── o pedido oficial, feito pela tela do pedido no app do iFood ──

    const OBSERVACAO = 'Quero adicionar observação do pedido: Tirar picles';
    const ITENS = 'Quero alterar itens do pedido: trocar a batata por uma coca';

    it('CH-12 e CH-13 — a observação pedida pelo app: caso próprio com 5 minutos, a cozinha avisada na hora, um toque só; a mesma mensagem de novo não faz nada', async () => {
      const l = await lojaNova({ impressora: true, kds: true });
      const p = await pedidoAceito(l);
      sinais.length = 0;
      const id = `of-${randomUUID()}`;
      expect(await diz(l, p.ext, OBSERVACAO, id)).toMatchObject({ recebidas: 1, casosNovos: 1, casosSomados: 0, roboRespondeu: 1 });

      const casos = await casosDoPedido(p.id);
      expect(casos).toHaveLength(1); // o caso da mudança, e nenhum da conversa
      const [caso] = casos;
      expect(caso).toMatchObject({ tipo: 'mudanca', canal: 'ifood', status: 'aberto', prioridade: 'normal', pedido_numero: '4821', unidade_id: l.u, responsavel_id: null });
      const [m] = await q(`select criado_em from chat_plataforma_msg where tenant_id = $1 and externo_msg_id = $2`, [l.t, id]);
      expect(Math.abs(instante(caso.prazo_em) - instante(m.criado_em) - 5 * 60_000)).toBeLessThanOrEqual(1);
      expect(caso.mensagem).toBe(textoDoCaso(caso.detalhe.mudancaPeloApp));
      expect(caso.mensagem).toContain('A cozinha já foi avisada: o recado está no cartão do pedido.');
      expect(caso.detalhe).toMatchObject({ plataforma: 'ifood', mudancaPeloApp: { tipo: 'observacao', pedido: 'Tirar picles', cozinha: 'cozinha' } });
      expect(await nivelNaFila(caso.id)).toBe(1); // o prazo do iFood: Imediato

      const n = await notas(p.comandaId);
      expect(n['X-Salada de teste']).toMatch(/^Bem passado; CLIENTE PEDIU \d{2}:\d{2} \(pedido todo\): Tirar picles$/);
      expect(n['Batata de teste']).toMatch(/^CLIENTE PEDIU \d{2}:\d{2} \(pedido todo\): Tirar picles$/);
      expect((await vias(p.comandaId))[1]).toContain('@BD TIRAR PICLES');
      expect(await naTela(p.id)).toEqual(['PARA A COZINHA (o cliente pediu pelo app do iFood): Tirar picles']);
      expect(await roboDisse(p.id)).toEqual(['Oi, Maria! Recebemos a sua observação e já avisamos a loja. A resposta chega pelo app do iFood em alguns minutos.']);
      // o caso toca uma vez, já dizendo o que foi feito
      expect(dosSinais('atendimento.novo')).toEqual([{ tenantId: l.t, chamado: expect.objectContaining({ id: caso.id, mensagem: caso.mensagem }) }]);

      sinais.length = 0;
      expect(await diz(l, p.ext, OBSERVACAO, id)).toMatchObject({ recebidas: 0, repetidas: 1, casosNovos: 0 });
      expect(await casosDoPedido(p.id)).toHaveLength(1);
      expect(await notas(p.comandaId)).toEqual(n);
      expect(sinais).toEqual([]);
    });

    it('CH-12 — duas pontes trazem a mesma mensagem ao mesmo tempo: um caso, uma nota, um toque', async () => {
      const l = await lojaNova({ kds: true });
      const p = await pedidoAceito(l);
      sinais.length = 0;
      const id = `of-${randomUUID()}`;
      await Promise.all([diz(l, p.ext, OBSERVACAO, id), diz(l, p.ext, OBSERVACAO, id)]);
      expect(await casosDoPedido(p.id)).toHaveLength(1);
      expect((await notas(p.comandaId))['Batata de teste']!.match(/CLIENTE PEDIU/g)).toHaveLength(1);
      expect(dosSinais('atendimento.novo')).toHaveLength(1);
      expect(await roboDisse(p.id)).toHaveLength(1);
    });

    it('CH-13 — a troca de itens pedida pelo app: a cozinha não é avisada, porque só muda se a loja aceitar', async () => {
      const l = await lojaNova({ impressora: true, kds: true });
      const p = await pedidoAceito(l);
      const antes = JSON.stringify([await cartoes(p.comandaId), await notas(p.comandaId), await vias(p.comandaId)]);
      expect(await diz(l, p.ext, ITENS)).toMatchObject({ casosNovos: 1, roboRespondeu: 1 });
      const [caso] = await casosDoPedido(p.id);
      expect(caso.detalhe.mudancaPeloApp).toMatchObject({ tipo: 'itens', pedido: 'trocar a batata por uma coca', cozinha: null });
      expect(caso.mensagem).toContain('A cozinha não foi avisada: ela só muda o pedido se a loja aceitar.');
      expect(JSON.stringify([await cartoes(p.comandaId), await notas(p.comandaId), await vias(p.comandaId)])).toBe(antes);
      expect(await naTela(p.id)).toEqual([]);
      expect(await roboDisse(p.id)).toEqual(['Oi, Maria! Recebemos o seu pedido de mudança e já avisamos a loja. A resposta chega pelo app do iFood em alguns minutos.']);
    });

    it('CH-12 — a alergia escrita na observação: o caso nasce com o sinal e o nível da triagem, como no WhatsApp', async () => {
      const l = await lojaNova({ kds: true });
      const p = await pedidoAceito(l);
      await diz(l, p.ext, 'Quero adicionar observação do pedido: sou alérgica a camarão');
      const [caso] = await casosDoPedido(p.id);
      expect((caso.sinais ?? []).map((s: any) => s.codigo)).toContain('alergia_com_pedido');
      expect(caso.nivel).toBe(2);
    });

    it('CH-12 — sem a venda ainda (o pedido acabou de chegar): o recado fica na tela da loja, e o caso manda conferir com a cozinha', async () => {
      const l = await lojaNova({ impressora: true, kds: true });
      const ext = `cz-${randomUUID().slice(0, 8)}`;
      const [{ id }] = await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, total) values ($1, $2, 'ifood', $3, '4821', 'MARIA SILVA', 'entrega', 'novo', 30) returning id`,
        [l.t, l.u, ext],
      );
      await diz(l, ext, OBSERVACAO);
      const [caso] = await casosDoPedido(id);
      expect(caso.detalhe.mudancaPeloApp.cozinha).toBe('loja');
      expect(caso.mensagem).toContain('O recado está no Painel do Delivery, e não na cozinha: veja com ela se ainda dá.');
      expect(await naTela(id)).toHaveLength(1);
    });

    it('CH-12 — a loja que desligou as mudanças pelo robô: a cozinha não recebe nada, e o caso diz que ela NÃO foi avisada', async () => {
      const l = await lojaNova({ impressora: true, kds: true, mudaPedido: false });
      const p = await pedidoAceito(l);
      await diz(l, p.ext, OBSERVACAO);
      const [caso] = await casosDoPedido(p.id);
      expect(caso.detalhe.mudancaPeloApp.cozinha).toBe('nao');
      expect(caso.mensagem).toContain('A cozinha NÃO foi avisada: passe o recado a ela.');
      expect(await naTela(p.id)).toEqual([]);
      expect((await notas(p.comandaId))['Batata de teste']).toBeNull();
    });

    it('CH-12 — o robô desligado: o caso e a cozinha do mesmo jeito, sem resposta ao cliente e sem outro caso', async () => {
      const l = await lojaNova({ kds: true, robo: false });
      const p = await pedidoAceito(l);
      expect(await diz(l, p.ext, OBSERVACAO)).toEqual({ recebidas: 1, repetidas: 0, recusadas: 0, casosNovos: 1, casosSomados: 0 });
      expect((await casosDoPedido(p.id)).map((c: any) => c.tipo)).toEqual(['mudanca']);
      expect(await roboDisse(p.id)).toEqual([]);
      expect((await notas(p.comandaId))['Batata de teste']).toMatch(/Tirar picles$/);
    });

    it('CH-12 — o pedido já saiu: não há o que aceitar, e a mensagem segue a conversa comum (chama a equipe)', async () => {
      const l = await lojaNova({ kds: true });
      const p = await pedidoAceito(l);
      await q(`update pedido_externo set status = 'despachado', despachado_em = now() where id = $1`, [p.id]);
      expect(await diz(l, p.ext, OBSERVACAO)).toMatchObject({ casosNovos: 1 });
      expect((await casosDoPedido(p.id)).map((c: any) => c.tipo)).toEqual(['chat']);
      expect(await roboDisse(p.id)).toEqual([CHAMEI_A_EQUIPE]);
      expect((await notas(p.comandaId))['Batata de teste']).toBeNull();
    });

    it('CH-12 — junto de uma pergunta no mesmo lote: o caso da mudança, e a pergunta tem a resposta dela', async () => {
      const l = await lojaNova({ kds: true });
      const p = await pedidoAceito(l);
      await diz(l, p.ext, [OBSERVACAO, 'Cadê meu pedido?']);
      expect((await casosDoPedido(p.id)).map((c: any) => c.tipo)).toEqual(['mudanca']);
      const ditos = await roboDisse(p.id);
      expect(ditos).toHaveLength(1);
      expect(ditos[0]).toMatch(/pedido/i);
      expect(ditos[0]).not.toContain('Recebemos a sua observação');
    });

    it('CH-12 — quem pega o caso fica com a conversa: sem ninguém, o robô segue; pego, ele se cala e a fala nova toca no mesmo caso, com o texto dele; resolvido, ele volta', async () => {
      const l = await lojaNova({ kds: true });
      const p = await pedidoAceito(l);
      await diz(l, p.ext, OBSERVACAO);
      const [aberto] = await casosDoPedido(p.id);
      expect(aberto.detalhe).toMatchObject({ naoCala: true, chat: { chave: `ext:${p.ext}`, pedidoExterno: p.ext } });
      // ninguém pegou: a conversa segue com o robô, e o caso não vira o da conversa
      expect(await diz(l, p.ext, 'Cadê meu pedido?')).toMatchObject({ casosNovos: 0, casosSomados: 0, roboRespondeu: 1 });

      // uma pessoa pegou e aguarda o cliente: ele escreveu, volta para ela — e o robô não fala por cima
      await q(`update atendimento_chamado set responsavel_id = $2, pego_em = now(), aguardando_desde = now() where id = $1`, [aberto.id, ana]);
      const ditos = await roboDisse(p.id);
      sinais.length = 0;
      expect(await diz(l, p.ext, 'Cadê meu pedido?')).toMatchObject({ casosNovos: 0, casosSomados: 1, roboRespondeu: 0 });
      expect(await roboDisse(p.id)).toEqual(ditos);
      const [pego, ...outros] = await casosDoPedido(p.id);
      expect(outros).toEqual([]);
      expect(pego).toMatchObject({ id: aberto.id, status: 'aberto', responsavel_id: ana, aguardando_desde: null, mensagem: aberto.mensagem });
      expect(instante(pego.detalhe.chat.ultimaEm)).toBeGreaterThan(instante(aberto.detalhe.chat.ultimaEm));
      expect(dosSinais('atendimento.mudou')).toEqual([{ tenantId: l.t, id: aberto.id, motivo: 'cliente_escreveu_no_chat' }]);

      // resolvido: o robô volta à conversa (as duas falas dele desta hora saem da conta: a 3ª da mesma hora é da equipe)
      await q(`update atendimento_chamado set status = 'resolvido', resolvido_em = now() where id = $1`, [aberto.id]);
      await q(`update chat_plataforma_msg set criado_em = criado_em - interval '2 hours' where pedido_id = $1 and autor = 'robo'`, [p.id]);
      expect(await diz(l, p.ext, 'Cadê meu pedido?')).toMatchObject({ casosNovos: 0, casosSomados: 0, roboRespondeu: 1 });
    });

    // As outras portas do mesmo caso: a INTEGRAÇÃO abre o "Mudança no pedido" sem haver mensagem no chat. Cada uma pela função dela.
    const EVENTO = (o: object = {}) => ({ id: randomUUID(), createdAt: new Date().toISOString(), ...o });
    it.each<[string, 'ifood' | '99food', (ig: { tenantId: string; unidadeId: string }, ext: string) => Promise<{ aberto: boolean }>]>([
      [
        'a 99 tirou um item',
        '99food',
        (ig, ext) => registrarCancelamentoParcial(db, avisa.emit, ig, ext, { cancelado: false, tirados: [{ mdu: 'B1', nome: 'Batata de teste', quantidade: 1, pedido: 2 }], devolvido: 10 }),
      ],
      ['a 99 não aceitou o cancelamento', '99food', (ig, ext) => abrirCasoDoCancelamentoNa99(db, avisa.emit, ig, ext, 20)],
      [
        'o iFood tirou um item',
        'ifood',
        (ig, ext) =>
          registrarAlteracaoIfood(db, avisa.emit, ig, ext, { items: [{ uniqueId: 'x', name: 'X-Salada de teste', quantity: 1 }] }, EVENTO({ metadata: { changes: [{ changeType: 'DELETE_ITEMS' }] } })),
      ],
      ['o cliente pediu outro endereço ao iFood', 'ifood', (ig, ext) => registrarPedidoDeEnderecoIfood(db, avisa.emit, ig, ext, EVENTO())],
      [
        'o iFood recusou o cancelamento',
        'ifood',
        (ig, ext) => registrarCancelamentoRecusadoIfood(db, avisa.emit, ig, EVENTO({ orderId: ext, metadata: { CANCELLATION_REQUESTED_EVENT_ID: 'evento-A' } })),
      ],
    ])('ERR-1974 — %s: sem ninguém, a conversa segue com o robô; quem pega o caso fica com ela, e a fala nova volta para a pessoa', async (_porta, canal, abre) => {
      const l = await lojaNova({ kds: true });
      const p = await pedidoAceito(l);
      const uid = String(randomInt(1e11, 2e14)); // só dígitos, como a ponte manda (`clienteDa99`)
      if (canal === '99food') {
        await q(`update pedido_externo set canal = '99food', raw = $2::jsonb where id = $1`, [p.id, JSON.stringify({ receive_address: { uid }, delivery_type: 2 })]);
        await ponteDaLoja.estado(l.ponte, { plataformas: { '99food': { logado: true } }, versao: '0.8.1', maquina: 'PC-LOJA' });
      }
      /** A fala como a ponte a manda: o iFood diz o pedido; a 99 diz só o cliente. */
      const pergunta = () =>
        ponteDaLoja.receber(l.ponte, {
          mensagens: [{ canal, id: randomUUID(), pedido: canal === '99food' ? { cliente99: uid } : { externo: p.ext }, cliente: 'Maria S.', autor: 'cliente', texto: 'Cadê meu pedido?' }],
        });

      expect(await abre({ tenantId: l.t, unidadeId: l.u }, p.ext)).toMatchObject({ aberto: true });
      const [aberto] = await casosDoPedido(p.id);
      expect(aberto).toMatchObject({ tipo: 'mudanca', canal, status: 'aberto', responsavel_id: null });
      expect(await pergunta()).toMatchObject({ casosNovos: 0, casosSomados: 0, roboRespondeu: 1 });

      await q(`update atendimento_chamado set responsavel_id = $2, pego_em = now(), aguardando_desde = now() where id = $1`, [aberto.id, ana]);
      const ditos = await roboDisse(p.id);
      sinais.length = 0;
      expect(await pergunta()).toMatchObject({ casosNovos: 0, casosSomados: 1, roboRespondeu: 0 });
      expect(await roboDisse(p.id)).toEqual(ditos);
      const [pego, ...outros] = await casosDoPedido(p.id);
      expect(outros).toEqual([]);
      expect(pego).toMatchObject({ id: aberto.id, status: 'aberto', responsavel_id: ana, aguardando_desde: null, mensagem: aberto.mensagem });
      expect(pego.detalhe).toMatchObject(aberto.detalhe); // o que a integração escreveu continua no caso
      expect(dosSinais('atendimento.mudou')).toEqual([{ tenantId: l.t, id: aberto.id, motivo: 'cliente_escreveu_no_chat' }]);
    });

    it('CH-12 — a rotina de cada minuto: fecha o que não tem mais o que fazer, tira o prazo vencido do que fica e não mexe no caso de quem já pegou', async () => {
      const l = await lojaNova({ kds: true });
      const abrir = async (texto: string, minAtras: number) => {
        const p = await pedidoAceito(l);
        await diz(l, p.ext, texto);
        const [c] = await casosDoPedido(p.id);
        await q(`update atendimento_chamado set criado_em = criado_em - make_interval(mins => $2::int), prazo_em = prazo_em - make_interval(mins => $2::int) where id = $1`, [c.id, minAtras]);
        return { ...p, caso: c.id as string };
      };
      const novo = await abrir(OBSERVACAO, 1); // dentro do prazo: fica como está
      const avisada = await abrir(OBSERVACAO, 11); // a cozinha avisada e o prazo passou: fecha
      const vencido = await abrir(ITENS, 11); // a troca de itens sem resposta: fica, sem o prazo
      const saiu = await abrir(ITENS, 2); // o pedido saiu: fecha
      await q(`update pedido_externo set status = 'despachado' where id = $1`, [saiu.id]);
      const velho = await abrir(ITENS, 181); // ninguém fechou e o pedido não andou: fecha
      const pego = await abrir(OBSERVACAO, 30); // está com uma pessoa: não mexe
      await q(`update atendimento_chamado set responsavel_id = $2, pego_em = now() where id = $1`, [pego.caso, ana]);
      const comum = await pedidoAceito(l); // o caso da conversa não é desta rotina
      await diz(l, comum.ext, 'Veio errado, um absurdo');
      await q(`update atendimento_chamado set criado_em = now() - interval '5 hours' where pedido_id = $1`, [comum.id]);
      sinais.length = 0;

      expect(await ponteDaLoja.mudancasPeloApp(l.t)).toBe(4);
      const agora = Object.fromEntries((await q(`select * from atendimento_chamado where tenant_id = $1`, [l.t])).map((c: any) => [c.id, c]));
      expect(agora[novo.caso]).toMatchObject({ status: 'aberto', prazo_em: expect.any(String) });
      expect(agora[avisada.caso]).toMatchObject({ status: 'resolvido', prazo_em: null, detalhe: { fechouSozinho: 'a cozinha foi avisada e o prazo do iFood passou' } });
      expect(agora[avisada.caso].resolvido_em).not.toBeNull();
      expect(agora[saiu.caso]).toMatchObject({ status: 'resolvido', detalhe: { fechouSozinho: 'o pedido saiu da loja' } });
      expect(agora[velho.caso]).toMatchObject({ status: 'resolvido', detalhe: { fechouSozinho: 'passaram 3 horas' } });
      expect(agora[vencido.caso]).toMatchObject({ status: 'aberto', prazo_em: null });
      expect(agora[vencido.caso].mensagem).toMatch(/O prazo do iFood para responder era até \d{2}:\d{2}: sem a resposta da loja, o pedido segue como estava\./);
      expect(await nivelNaFila(vencido.caso)).toBeGreaterThan(1); // deixou de ser "Imediato"
      expect(agora[pego.caso]).toMatchObject({ status: 'aberto', prazo_em: expect.any(String) });
      expect((await casosDoPedido(comum.id))[0].status).toBe('aberto');
      expect(dosSinais('atendimento.mudou').map((d) => [d.id, d.motivo]).sort()).toEqual(
        [avisada, saiu, velho, vencido].map((x) => [x.caso, 'mudanca_pelo_app']).sort(),
      );
      // a volta seguinte não tem nada a fazer: nenhum aviso repetido
      sinais.length = 0;
      expect(await ponteDaLoja.mudancasPeloApp(l.t)).toBe(0);
      expect(sinais).toEqual([]);
    });

    it('CH-12 — o que o atendente virtual lê: o que o cliente pediu, o que foi feito e quem responde; de 3 horas atrás, nada', async () => {
      const l = await lojaNova({ kds: true });
      const p = await pedidoAceito(l);
      await diz(l, p.ext, OBSERVACAO);
      await diz(l, p.ext, ITENS);
      const lido = (await mudancasPedidasNoApp(db, l.t, [p.id])).get(p.id)!;
      expect(lido).toMatch(/^Às \d{2}:\d{2} o cliente pediu pelo app do iFood a observação: "Tirar picles"\. O recado já está com a cozinha; a loja responde pelo app do iFood até \d{2}:\d{2}\. Às \d{2}:\d{2} o cliente pediu/);
      expect(lido).toContain('para mudar os itens: "trocar a batata por uma coca"');
      expect(await mudancasPedidasNoApp(db, T, [p.id])).toEqual(new Map()); // outra empresa não lê
      await q(`update atendimento_chamado set criado_em = now() - interval '4 hours' where tenant_id = $1`, [l.t]);
      expect(await mudancasPedidasNoApp(db, l.t, [p.id])).toEqual(new Map());
    });
  });
});
