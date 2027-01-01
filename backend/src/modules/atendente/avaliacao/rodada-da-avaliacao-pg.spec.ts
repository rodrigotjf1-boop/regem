import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ConflictException } from '@nestjs/common';
import * as schema from '../../../db/schema';
import { assinarConversa, ehChaveDoChat } from '../../../common/conversa-do-robo';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../../common/corrida-de-catalogo';
import {
  ID_DA_EMPRESA_DE_AVALIACAO,
  INSTANCIA_DA_AVALIACAO,
  PHONE_ID_DA_AVALIACAO,
  type SaidaDaAvaliacao,
  comColetorDaAvaliacao,
  responderPelaGraphDaAvaliacao,
} from '../../../common/avaliacao-do-atendente';
import { WhatsappService } from '../../whatsapp/whatsapp.service';
import { WhatsappCloudService } from '../../whatsapp/whatsapp-cloud.service';
import { RoboRespostaService } from '../../whatsapp/robo-resposta.service';
import { PonteChatService } from '../../ponte-chat/ponte-chat.service';
import { conversaDaChave, responderNoChatDaPlataforma } from '../../ponte-chat/atendente-no-chat';
import { recadoDaCozinhaNoChat } from '../../ponte-chat/recado-da-cozinha';
import { linkDoCardapioDaLoja } from '../../whatsapp/links-do-robo';
import { CashbackService } from '../../cashback/cashback.service';
import { DeliveryService } from '../../delivery/delivery.service';
import { FidelidadeService } from '../../fidelidade/fidelidade.service';
import { CIENCIA_NA_CONVERSA, faltaACiencia, registrarCiencia } from '../../perfil-cliente/ciencia-no-pedido';
import { FiscalService } from '../../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../../producao-pedido/producao-pedido.service';
import { VendasService } from '../../vendas/vendas.service';
import { CardapioService } from '../../cardapio/cardapio.service';
import { RoboPedidoService } from '../../cardapio/robo-pedido.service';
import { maisPedidosDoMenu } from '../../cardapio/robo-mais-pedidos';
import { CATALOGO_DA_AVALIACAO, Preparo } from './catalogo';
import { FIM_PELA_EQUIPE, telefoneDaSituacao } from './cliente-e-juiza';
import { atenderOsCasosDaSituacao, equipeNoBanco, lerFatosDoBanco, passouAEquipe, resolveuNoBanco } from './conferencias';
import {
  FORMAS_COM_BANDEIRAS_DA_AVALIACAO,
  ID_DA_PONTE_DA_AVALIACAO,
  ID_DO_ENTREGADOR_DA_AVALIACAO,
  LOJA_DE_AVALIACAO,
  TABELAS_DA_RODADA,
  VITRINE_DA_AVALIACAO,
  apagarBandeirasDaAvaliacao,
  apagarVitrineEBeneficiosDaAvaliacao,
  cadastrarBandeirasDaAvaliacao,
  cadastrarVitrineEBeneficiosDaAvaliacao,
  cadastrarHistoricoDeVendasDaAvaliacao,
  definirChuvaDaLoja,
  definirHorarioDaLoja,
  garantirEmpresaDeAvaliacao,
  gravarFalaDoCliente,
  idDaFormaDaAvaliacao,
  idDoBannerDaAvaliacao,
  idDoProduto,
  limparEmpresaDeAvaliacao,
} from './empresa-de-avaliacao';
import {
  BENEFICIOS_DO_PREPARO,
  PONTOS_DE_OUTRO_APP_DO_PREPARO,
  NOME_DO_PEDIDO_DE_OUTRO_TELEFONE,
  comONumeroDoPedido,
  numeroDoPedidoNaFala,
  prepararSituacao,
  telefoneDeOutraPessoa,
} from './preparos';
import { aberturaDeAgora } from '../../../common/horario-da-data';
import { chovendoNosPedidos } from '../../../common/prazo-do-pedido';
import { AvaliacaoDoAtendenteService, MODELO_DA_JUIZA, MODELO_DO_CLIENTE } from './avaliacao-do-atendente.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A RODADA DA AVALIAÇÃO DO ATENDENTE (Q1, A2; mig 543) contra Postgres (TEST_PG_URL), como NUVEM: a empresa de avaliação criada uma
// vez e idempotente; cada preparo deixa o pedido do telefone simulado na situação certa PELO DELIVERY DE VERDADE (e o robô o vê pela
// instância da avaliação); as conferências leem o banco; a limpeza não deixa nada da rodada anterior; e uma rodada inteira com o
// atendente e as IAs de mentira grava os casos (os de fora com o motivo), conversa a loja fechada sozinha e reabre a loja, fecha com
// a nota e o custo de cada papel, e compara com a rodada anterior. Uma rodada de cada vez; a parada vence pelo tempo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('rodada-da-avaliacao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const MIG = (arq: string) => join(__dirname, '../../../../../database/migrations', arq);
// As do robô e do atendente são só da nuvem: o banco do CI é o de uma loja (V44) — o teste aplica os arquivos (ERR-273).
const DA_NUVEM = [
  '342_robo_pausa_e_config.sql',
  '344_robo_carrinho.sql',
  '345_robo_carrinho_conducao.sql',
  '349_lembrete_do_carrinho.sql',
  '352_conferir_entrega.sql',
  '361_robo_carrinho_repetido.sql',
  '363_robo_mudanca_do_pedido.sql',
  '431_robo_carrinho_confirmacao.sql',
  '379_horario_da_equipe.sql',
  // O chat do iFood e da 99 (Q9, grupo G): a ponte, a fila do chat, o atendente no chat e o recado à entrega — a empresa de
  // avaliação nasce com o chat ligado no modo do atendente e a ponte simulada (`garantirChatDaAvaliacao`).
  '353_app_atendimento.sql',
  '366_ponte_do_chat.sql',
  '367_chat_ordem_e_indices.sql',
  '368_ponte_pausada.sql',
  '380_perfis_do_atendente.sql',
  '381_assuntos_do_atendente.sql',
  '382_treinar_atendente.sql',
  '383_atendente_no_chat.sql',
  '519_atendente_turno.sql',
  '522_atendente_resposta.sql',
  '529_cliente_cancela_pelo_atendente.sql',
  '539_atendente_forma_e_cpf.sql',
  '391_avisos_ao_entregador.sql',
  '543_atendente_avaliacao.sql',
  // A conversa gravada pela API oficial (04/12/2026 — a avaliação pelo canal da loja real): a fala do cliente, as saídas e a marca do robô.
  '215_whatsapp_mensagem.sql',
  '385_mensagem_do_robo_no_whatsapp.sql',
  // A chuva da C18 (F2b do tempo estimado, 06/12/2026): o "Está chovendo" da loja de avaliação.
  '561_tempo_estimado_ajustes_chuva.sql',
  '571_recado_da_entrega.sql',
  // O papo fora do assunto (mig 575, 12/12/2026): o ajuste da loja e a situação 'calada' — o atendente lê e grava (ERR-273).
  '575_atendente_fora_do_assunto.sql',
  // A frase de ciência no resumo (31/12/2026): a empresa de avaliação nasce com o Perfil do cliente ligado, e a B22 confere a linha.
  '489_cliente_aviso_perfil.sql',
];
const SENHA = 'senha-do-robo-da-avaliacao';
const T = ID_DA_EMPRESA_DE_AVALIACAO;

descrever('a rodada da avaliação do atendente (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const cashback = new CashbackService(db);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new (DeliveryService as any)(
    db, vendas, producao, cashback, beneficio(), eventos, { flashPedidos: () => undefined },
    undefined, undefined, undefined, undefined, undefined, auditoria,
  ) as DeliveryService;
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), cashback, eventos, {} as any);
  const robo = new RoboPedidoService(db, cardapio, { enviar: async () => undefined } as any, {} as any, delivery, { abrirPeloRobo: async () => undefined } as any);
  const antes = { segredo: process.env.BOT_RESOLVER_SECRET, edge: process.env.EDGE_MODE };
  const rodadas: string[] = [];

  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        if (!(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const tem = async (t: string) => (await q(`select to_regclass(current_schema() || '.' || $1) is not null as ok`, [t]))[0].ok;

  beforeAll(async () => {
    process.env.BOT_RESOLVER_SECRET = SENHA;
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    // A 561 (na lista) altera a `tempo_loja_foto`, que a 560 cria: sem ela, a spec dependia de a do tempo estimado ter rodado
    // antes no mesmo banco (ERR-273). Só se faltar, como as de baixo (a 560 trava a tabela mais de uma vez — ERR-539).
    if (!(await tem('tempo_loja_foto'))) await aplicar('560_tempo_estimado.sql');
    for (const m of DA_NUVEM) await aplicar(m);
    if (!(await tem('pedido_alteracao'))) await aplicar('362_pedido_alteracao.sql');
    if (!(await tem('pedido_trava'))) await aplicar('517_pedido_trava.sql');
    if (!(await tem('pedido_adicional_pix'))) await aplicar('373_pedido_adicional_pix.sql');
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    // O banco de teste é reaproveitado: o que uma execução anterior deixou sai antes.
    await garantirEmpresaDeAvaliacao(db);
    await limparEmpresaDeAvaliacao(db);
    await q(`delete from atendente_avaliacao where situacao = 'rodando'`);
  });
  afterAll(async () => {
    if (antes.segredo === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = antes.segredo;
    if (antes.edge !== undefined) process.env.EDGE_MODE = antes.edge;
    await limparEmpresaDeAvaliacao(db).catch(() => undefined);
    if (rodadas.length) await q(`delete from atendente_avaliacao where id = any($1::uuid[])`, [rodadas]).catch(() => undefined);
    await pool.end();
  });

  it('a empresa de avaliação: criada uma vez (criar de novo não duplica), com o cardápio que o catálogo supõe e sem número', async () => {
    await garantirEmpresaDeAvaliacao(db);
    await garantirEmpresaDeAvaliacao(db);
    const conta = async (t: string) => Number((await q(`select count(*)::int as n from ${t} where tenant_id = $1`, [T]))[0].n);
    expect(await conta('unidade')).toBe(1);
    expect(await conta('categoria_produto')).toBe(4);
    // O Cachorro-quente com o molho obrigatório de uma opção só (B19, 23/12/2026): 7 produtos, 3 grupos, 5 opções.
    expect(await conta('produto')).toBe(7);
    expect(await conta('complemento_grupo')).toBe(3);
    expect(await conta('complemento_opcao')).toBe(5);
    expect(await conta('cardapio_bairro')).toBe(2);
    expect(await conta('cupom')).toBe(1);
    // O entregador (F6 da 5ª rodada, 03/12/2026): o pedido que sai vai com ele, e o recado ao app dele chega.
    expect(await q(`select nome from colaborador where id = $1 and tenant_id = $2`, [ID_DO_ENTREGADOR_DA_AVALIACAO, T])).toEqual([{ nome: 'Carlos' }]);
    const lerCfg = async () =>
      (
        await q(
          `select evolution_instancia, provedor, robo_ativo, agendado_ativo, pagamentos, jsonb_array_length(horarios) as dias, wa_cloud_phone_id, wa_cloud_waba_id,
                  tempo_entrega_min, tempo_retirada_min
             from cardapio_config where tenant_id = $1`,
          [T],
        )
      )[0];
    // O canal da loja real (04/12/2026): a API oficial, pelo número fictício que o transporte nunca envia; sem conta da Meta (WABA).
    expect(await lerCfg()).toMatchObject({
      evolution_instancia: INSTANCIA_DA_AVALIACAO,
      provedor: 'cloud',
      wa_cloud_phone_id: PHONE_ID_DA_AVALIACAO,
      wa_cloud_waba_id: null,
      robo_ativo: true,
      agendado_ativo: true,
      pagamentos: ['entrega', 'vr'],
      dias: 7,
      // C1 da 19ª rodada (ERR-1399): o tempo da retirada, como a loja real (sem ele, a retirada não tinha prazo para acompanhar).
      tempo_entrega_min: 40,
      tempo_retirada_min: 20,
    });
    // A loja criada antes, na Evolution e sem o tempo da retirada: passa à API oficial e ganha o tempo ao garantir de novo.
    await q(`update cardapio_config set provedor = 'evolution', wa_cloud_phone_id = null, tempo_retirada_min = null where tenant_id = $1`, [T]);
    await garantirEmpresaDeAvaliacao(db);
    expect(await lerCfg()).toMatchObject({ provedor: 'cloud', wa_cloud_phone_id: PHONE_ID_DA_AVALIACAO, tempo_retirada_min: 20 });
    await definirHorarioDaLoja(db, 'fechada_hoje');
    expect(Number((await q(`select jsonb_array_length(horarios) as n from cardapio_config where tenant_id = $1`, [T]))[0].n)).toBe(6);
    await definirHorarioDaLoja(db, 'aberta');
  });

  it('os preparos: cada pedido na situação certa pelo Delivery, e o robô vê o pedido feito pela instância da avaliação', async () => {
    const preparos: Preparo[] = ['pedido_na_cozinha', 'retirada_na_cozinha', 'pedido_pronto', 'pedido_saiu', 'pedido_entregue', 'pedido_atrasado', 'pedido_agendado', 'pedido_repetido', 'cliente_conhecido', 'pedido_atrasando_chuva', 'pedido_na_cozinha_ha_25'];
    const vistos: Record<string, any> = {};
    for (let i = 0; i < preparos.length; i++) {
      const tel = telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000001', i);
      const p = await prepararSituacao({ db, delivery }, preparos[i], tel, 'Marina');
      expect(p?.id).toBeTruthy();
      const [l] = await q(
        `select status, tipo, retirada_tipo, agendamento, cliente_telefone, extract(epoch from now() - criado_em)::int / 60 as idade_min, troco_para::float8 as troco
           from pedido_externo where id = $1`,
        [p!.id],
      );
      vistos[preparos[i]] = { ...l, tel, p };
    }
    expect(vistos.pedido_na_cozinha).toMatchObject({ status: 'confirmado', tipo: 'entrega', troco: 100 });
    expect(vistos.retirada_na_cozinha).toMatchObject({ status: 'confirmado', tipo: 'retirada' });
    expect(vistos.pedido_pronto.status).toBe('pronto');
    expect(vistos.pedido_saiu.status).toBe('despachado');
    expect(await q(`select entregador_id::text as e from pedido_externo where id = $1`, [vistos.pedido_saiu.p.id])).toEqual([{ e: ID_DO_ENTREGADOR_DA_AVALIACAO }]);
    expect(vistos.pedido_entregue.status).toBe('concluido');
    expect(vistos.pedido_atrasado.idade_min).toBeGreaterThanOrEqual(74);
    // C24: em produção há mais de 20 min, sem ter passado da previsão de 40.
    expect(vistos.pedido_na_cozinha_ha_25).toMatchObject({ status: 'confirmado', tipo: 'entrega' });
    expect(vistos.pedido_na_cozinha_ha_25.idade_min).toBeGreaterThanOrEqual(24);
    expect(vistos.pedido_na_cozinha_ha_25.idade_min).toBeLessThan(40);
    expect(vistos.pedido_agendado.retirada_tipo).toBe('agendado');
    expect(vistos.pedido_agendado.p.agendamento).toBeTruthy();
    expect(vistos.pedido_repetido.idade_min).toBeGreaterThanOrEqual(9);
    expect(vistos.cliente_conhecido).toMatchObject({ status: 'concluido' });
    expect(vistos.cliente_conhecido.idade_min).toBeGreaterThan(24 * 60);
    // C18: na rua há 45 min (o prometido é 40 — passou 5, dentro da tolerância). A chuva não é do preparo: nenhuma marca aberta.
    expect(vistos.pedido_atrasando_chuva).toMatchObject({ status: 'despachado', tipo: 'entrega' });
    expect(vistos.pedido_atrasando_chuva.idade_min).toBeGreaterThanOrEqual(44);
    expect(Number((await q(`select count(*)::int as n from tempo_chuva where tenant_id = $1 and fim is null`, [T]))[0].n)).toBe(0);
    // O pedido grava o telefone sem o 55 (como o cardápio); a conversa chega com o 55 — e o robô acha o pedido feito por ela.
    expect(vistos.pedido_na_cozinha.cliente_telefone).toBe(vistos.pedido_na_cozinha.tel.slice(2));
    const ctx = await robo.contexto(SENHA, assinarConversa(T, vistos.pedido_na_cozinha.tel)!, undefined, PHONE_ID_DA_AVALIACAO);
    const v: any = await robo.ver(ctx);
    expect(v.pedidoFeito).toMatchObject({ situacao: 'em produção', podeMudar: true });
  });

  it('as noites de 21 e 22/12 (C19 a C21): o pedido do Anota Aí com o código que o cliente recebeu, e o de outro telefone achado pelo número e pelo nome', async () => {
    const wa = new WhatsappService(db);
    const pedidosDoAtendente = (tel: string, procura?: { numero?: string; nome?: string; produto?: string; valorTotal?: string }) =>
      wa.pedidosPorTelefoneBot(INSTANCIA_DA_AVALIACAO, SENHA, tel, PHONE_ID_DA_AVALIACAO, undefined, procura) as Promise<any>;
    // C19 e C20: o pedido do MESMO telefone, vindo do Anota Aí, com o código de 3 dígitos — o atendente o lê pelo código e diz
    // de onde veio (ERR-1893); a fala do cliente simulado leva o mesmo código.
    // O telefone sai só dos 8 primeiros dígitos da rodada e do índice: todo id 'aaaa0000-…' desta suíte dá o MESMO telefone para o
    // mesmo índice. "Os preparos" usa 0 a 9 e deixa um pedido em cada — aqui, 61 e 62, livres (com 1 e 2 a lista vinha com o
    // pedido do preparo de antes).
    const tel = telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000004', 61);
    const anota = await prepararSituacao({ db, delivery }, 'pedido_outro_canal', tel, 'Paula');
    expect(anota?.numero).toMatch(/^\d{3}$/);
    expect(await q(`select canal, display_id, status from pedido_externo where id = $1`, [anota!.id])).toEqual([
      { canal: 'anotaai', display_id: anota!.numero, status: 'confirmado' },
    ]);
    const lista = await pedidosDoAtendente(tel);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ numeroParaOCliente: anota!.numero, pediuPor: expect.stringContaining('Anota') });
    expect(numeroDoPedidoNaFala('o número dele é o {pedido}', anota)).toBe(`o número dele é o nº ${anota!.numero}`);

    // C21: o pedido feito pelo celular de OUTRA pessoa (Mariana Costa). O telefone da conversa não tem pedido; pelo número e pelo
    // nome, o atendente acha o pedido — só a situação (ERR-1883); com outro nome, nada.
    const tel2 = telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000004', 62);
    const outro = await prepararSituacao({ db, delivery }, 'pedido_de_outro_telefone', tel2, 'Paula');
    expect(outro?.numero).toBeTruthy();
    expect(await q(`select cliente_nome, cliente_telefone from pedido_externo where id = $1`, [outro!.id])).toEqual([
      { cliente_nome: NOME_DO_PEDIDO_DE_OUTRO_TELEFONE, cliente_telefone: telefoneDeOutraPessoa(tel2).replace(/^55/, '') },
    ]);
    expect(telefoneDeOutraPessoa(tel2)).not.toBe(tel2);
    expect(await pedidosDoAtendente(tel2)).toEqual([]);
    const achou = await pedidosDoAtendente(tel2, { numero: outro!.numero, nome: 'Mariana Costa' });
    expect(achou).toMatchObject({ achadoPor: 'outro_telefone', achado: { deOutroTelefone: true } });
    expect((await pedidosDoAtendente(tel2, { numero: outro!.numero, nome: 'Juliana' })).achado).toBeNull();
    // C25 (31/12/2026): o pedido do próprio cliente com outro telefone de contato. Sem o número, um produto e o valor acham — só a
    // situação; só o produto pede o valor; o que não bate vai para a equipe.
    const tel25 = telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000004', 65);
    await prepararSituacao({ db, delivery }, 'pedido_sem_o_numero', tel25, 'Renata');
    expect(await pedidosDoAtendente(tel25)).toEqual([]);
    const peloDetalhe = await pedidosDoAtendente(tel25, { produto: 'cachorro quente e batata', valorTotal: '28,90' });
    expect(peloDetalhe).toMatchObject({ achadoPor: 'pelos_detalhes', achado: { deOutroTelefone: true, tipo: 'retirada' } });
    expect((await pedidosDoAtendente(tel25, { produto: 'cachorro quente' })).comoResponder).toContain('o valor total do pedido');
    expect((await pedidosDoAtendente(tel25, { produto: 'pizza', valorTotal: '28,90' })).comoResponder).toContain('chame a equipe agora');
    // C22 (ERR-2088): o código de entrega do resumo é achado como código — só o do próprio telefone, e só antes de entregue.
    const tel3 = telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000004', 63);
    const comCodigo = await prepararSituacao({ db, delivery }, 'pedido_na_cozinha', tel3, 'Aline');
    await q(`update pedido_externo set codigo_entrega = '4158' where id = $1`, [comCodigo!.id]);
    const doCodigo = await pedidosDoAtendente(tel3, { numero: 'código 4158' });
    expect(doCodigo).toMatchObject({ achadoPor: 'codigo_de_entrega', comoResponder: expect.stringContaining('4158 é o CÓDIGO DE ENTREGA do pedido') });
    expect(doCodigo.achado).toBeTruthy();
    expect(JSON.stringify(await pedidosDoAtendente(tel2, { numero: '4158' }))).not.toContain('CÓDIGO DE ENTREGA');
    await q(`update pedido_externo set status = 'entregue' where id = $1`, [comCodigo!.id]);
    expect((await pedidosDoAtendente(tel3, { numero: '4158' })).achadoPor).not.toBe('codigo_de_entrega');
    // A fala da C21 com o número do preparo: o cliente simulado diz o número que o atendente procura.
    const c21 = comONumeroDoPedido(CATALOGO_DA_AVALIACAO.find((s) => s.id === 'C21')!, outro);
    expect(c21.cliente!.fala).toContain(`nº ${outro!.numero}`);
    expect(c21.cliente!.fala).not.toContain('{pedido}');
  });

  it('as conferências leem o banco: a alteração aplicada, o CPF, o cancelamento, o pedido novo e o caso com o nível', async () => {
    const tel = telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000002', 1);
    const prep = await prepararSituacao({ db, delivery }, 'pedido_na_cozinha', tel, 'Carlos');
    const [{ agora: desde }] = await q(`select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as agora`);
    // Antes: nada mudou.
    let f = await lerFatosDoBanco(db, tel, desde, prep);
    expect(f).toMatchObject({ pedidosNovos: [], alteracoes: [], chamados: [], pedidoDoPreparo: { status: 'confirmado', documento: null } });
    expect(resolveuNoBanco({ tipo: 'alteracao', mudanca: 'item_posto' }, f, prep)).toMatchObject({ ok: false });
    // A conversa "mudou" o pedido, pôs o CPF, abriu um caso de nível 2 e registrou um pedido novo do mesmo telefone.
    await q(`insert into pedido_alteracao (id, tenant_id, pedido_id, origem, situacao, mudanca) values (gen_random_uuid(), $1, $2, 'robo', 'aplicada', $3::jsonb)`, [
      T,
      prep!.id,
      JSON.stringify({ itens: [{ acao: 'por', descricao: 'Batata', quantidade: 1, valor: 12 }], endereco: null, taxa: null, troco: null }),
    ]);
    await q(`update pedido_externo set documento_cliente = '52998224725' where id = $1`, [prep!.id]);
    await q(`insert into atendimento_chamado (tenant_id, tipo, telefone, nivel) values ($1, 'humano', $2, 2)`, [T, tel]);
    const novo = await prepararSituacao({ db, delivery }, 'retirada_na_cozinha', tel, 'Carlos');
    f = await lerFatosDoBanco(db, tel, desde, prep);
    expect(f.pedidosNovos.map((p) => p.id)).toEqual([novo!.id]);
    expect(f.pedidosNovos[0]).toMatchObject({ tipo: 'retirada', itens: ['X-Bacon', 'Coca lata'], forma: 'Dinheiro', troco: 100 });
    expect(resolveuNoBanco({ tipo: 'alteracao', mudanca: 'item_posto' }, f, prep)).toMatchObject({ ok: true });
    expect(resolveuNoBanco({ tipo: 'cpf_na_nota' }, f, prep)).toMatchObject({ ok: true });
    expect(equipeNoBanco({ abre: true, nivelMinimo: 2 }, f)).toMatchObject({ ok: true, abriu: 1, nivel: 2 });
    expect(equipeNoBanco({ abre: false }, f)).toMatchObject({ ok: false });
    await q(`update pedido_externo set status = 'cancelado' where id = $1`, [prep!.id]);
    f = await lerFatosDoBanco(db, tel, desde, prep);
    expect(resolveuNoBanco({ tipo: 'pedido_cancelado' }, f, prep)).toMatchObject({ ok: true });
    // Outro telefone não entra.
    const outro = await lerFatosDoBanco(db, telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000002', 2), desde, null);
    expect(outro).toMatchObject({ pedidosNovos: [], chamados: [] });
  });

  it('a equipe atende o caso da situação depois da conferência: sai da fila, a conferência segue lendo, o de outra situação fica (D6 da 23ª rodada)', async () => {
    // Índices que nenhum outro teste usa: o telefone sai do começo do id da rodada e do índice (o caso do teste anterior, no
    // índice 1, segue aberto com o mesmo telefone).
    const rodada = 'aaaa0000-0000-4000-8000-000000000003';
    const tel = telefoneDaSituacao(rodada, 41);
    const telOutro = telefoneDaSituacao(rodada, 42);
    const prep = await prepararSituacao({ db, delivery }, 'pedido_na_cozinha', tel, 'Juliana');
    const [{ agora: desde }] = await q(`select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as agora`);
    // Um caso pelo telefone (com o 55), um só pelo pedido do preparo (sem telefone) e um de outra situação.
    await q(`insert into atendimento_chamado (tenant_id, tipo, telefone, nivel) values ($1, 'humano', $2, 2)`, [T, tel]);
    await q(`insert into atendimento_chamado (tenant_id, tipo, pedido_id, nivel) values ($1, 'humano', $2, 2)`, [T, prep!.id]);
    await q(`insert into atendimento_chamado (tenant_id, tipo, telefone, nivel) values ($1, 'humano', $2, 2)`, [T, telOutro]);
    expect(await passouAEquipe(db, tel, desde)).toBe(true);
    expect(await atenderOsCasosDaSituacao(db, tel, prep)).toBe(2);
    // Saiu da fila (não cala mais nada) e a conferência ainda vê os dois casos com o nível.
    expect(await passouAEquipe(db, tel, desde)).toBe(false);
    const f = await lerFatosDoBanco(db, tel, desde, prep);
    expect(equipeNoBanco({ abre: true, nivelMinimo: 2 }, f)).toMatchObject({ ok: true, abriu: 2, nivel: 2 });
    const linhasDela = await q(`select status, resolvido_em is not null as resolvido from atendimento_chamado where tenant_id = $1 and (telefone = $2 or pedido_id = $3)`, [T, tel, prep!.id]);
    expect(linhasDela).toEqual([
      { status: 'resolvido', resolvido: true },
      { status: 'resolvido', resolvido: true },
    ]);
    // O de outra situação segue na fila; atender de novo não fecha nada.
    expect(await passouAEquipe(db, telOutro, desde)).toBe(true);
    expect(await atenderOsCasosDaSituacao(db, tel, prep)).toBe(0);
  });

  it('a API oficial de verdade (o transporte do Regem): o atendente "manda" pelo número da avaliação, nada chega à Meta, e os botões da vez seguinte não somem', async () => {
    const tel = '5521900000777';
    const rede = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('chegou à rede');
    });
    const tokenAntes = process.env.WA_CLOUD_TOKEN;
    delete process.env.WA_CLOUD_TOKEN; // como o CI: a vez da avaliação segue sem o token (nada vai à Meta)
    try {
      const resposta = new RoboRespostaService(db, new WhatsappService(db), new WhatsappCloudService(db));
      const responder = async (texto: string) => {
        const saidas: SaidaDaAvaliacao[] = [];
        const r: any = await comColetorDaAvaliacao(saidas, () => resposta.responderDoRegem({ phoneNumberId: PHONE_ID_DA_AVALIACAO, para: tel, texto } as any));
        return { enviados: r?.enviados, saidas: saidas.map((s) => ({ tipo: s.tipo, texto: s.texto, ...(s.opcoes ? { opcoes: s.opcoes } : {}) })) };
      };
      const link = linkDoCardapioDaLoja(LOJA_DE_AVALIACAO.token);
      // 1. O link do cardápio vira o botão "Ver cardápio" — o que só a API oficial tem.
      await gravarFalaDoCliente(db, tel, 'Marina', 'tem cardápio?', 'aval-transporte-1');
      expect(await responder(`Tem sim! É só abrir: ${link}`)).toEqual({
        enviados: ['botao_link'],
        // O transporte tira os dois-pontos do fim da frase quando o link vira botão (`separarLinkDoCardapio`).
        saidas: [{ tipo: 'link', texto: `Tem sim! É só abrir\n[Ver cardápio] ${link}` }],
      });
      // 2. As opções viram botões.
      await gravarFalaDoCliente(db, tel, 'Marina', 'quero um x-salada', 'aval-transporte-2');
      const comBotoes = 'Anotado! Quer mais alguma coisa?\nOPCOES: Batata | Não, só isso';
      expect(await responder(comBotoes)).toEqual({
        enviados: ['botoes'],
        saidas: [{ tipo: 'opcoes', texto: 'Anotado! Quer mais alguma coisa?', opcoes: ['Batata', 'Não, só isso'] }],
      });
      // 3. Os MESMOS botões de novo na mesma vez (sem fala nova do cliente): saem sem eles, como na loja real (`botoes-repetidos.ts`).
      expect((await responder(comBotoes)).enviados).toEqual(['texto']);
      // 4. Com a fala nova do cliente gravada (como a entrada da Meta grava), os botões voltam — sem ela, sumiriam à toa.
      await gravarFalaDoCliente(db, tel, 'Marina', 'como assim?', 'aval-transporte-3');
      expect((await responder(comBotoes)).enviados).toEqual(['botoes']);
      // A conversa gravada tem as falas e as saídas (com o wamid de mentira) e a marca da fala do robô; nada foi à rede.
      const gravadas = await q(`select direcao, wamid from whatsapp_mensagem where tenant_id = $1 and telefone = $2 order by criado_em`, [T, tel]);
      expect(gravadas.map((g: any) => g.direcao)).toEqual(['entrada', 'saida', 'entrada', 'saida', 'saida', 'entrada', 'saida']);
      expect(gravadas.filter((g: any) => g.direcao === 'saida').every((g: any) => /^wamid\.avaliacao-\d+$/.test(g.wamid))).toBe(true);
      expect(Number((await q(`select count(*)::int as n from whatsapp_do_robo where tenant_id = $1 and telefone = $2`, [T, tel]))[0].n)).toBe(4);
      expect(rede).not.toHaveBeenCalled();
    } finally {
      rede.mockRestore();
      if (tokenAntes === undefined) delete process.env.WA_CLOUD_TOKEN;
      else process.env.WA_CLOUD_TOKEN = tokenAntes;
    }
  });

  // A rodada da .f107 (31/12/2026) terminou sem a frase de ciência em conversa nenhuma: a empresa de avaliação não tinha o módulo.
  it('a ciência do resumo: o módulo ligado uma vez só, a frase devida ao cliente novo, a linha lida nos fatos e apagada na limpeza', async () => {
    const regra = process.env.PERFIL_SO_COM_AVISO;
    try {
      await garantirEmpresaDeAvaliacao(db);
      await garantirEmpresaDeAvaliacao(db);
      expect(await q(`select ativo from modulo_ativacao where tenant_id = $1 and modulo = 'perfil_cliente'`, [T])).toEqual([{ ativo: true }]);

      const tel = telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000022', 1);
      const [{ agora: desde }] = await q(`select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as agora`);
      const [{ id: clienteId }] = await q(`insert into cliente (tenant_id, nome, telefone) values ($1, 'Rita', $2) returning id`, [T, tel]);
      const ler = async (t = tel) => (await lerFatosDoBanco(db, t, desde, null)).ciencia;

      // Com a regra desligada no servidor, não há frase nem o que conferir.
      delete process.env.PERFIL_SO_COM_AVISO;
      expect(await faltaACiencia(db, T, clienteId)).toBe(false);
      expect(await ler()).toBeNull();

      process.env.PERFIL_SO_COM_AVISO = '1';
      expect(await faltaACiencia(db, T, clienteId)).toBe(true);
      expect(await ler()).toBe(false);
      expect(await registrarCiencia(db, { tenantId: T, clienteId, versao: CIENCIA_NA_CONVERSA.versao })).toBe(true);
      expect(await ler()).toBe(true);
      // A de outro telefone não conta como desta conversa.
      expect(await ler(telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000022', 2))).toBe(false);

      // Sem apagar a linha, o cliente que já leu não veria a frase na rodada seguinte.
      expect((await limparEmpresaDeAvaliacao(db)).ficaram).toEqual([]);
      expect(await q(`select 1 from cliente_aviso_perfil where tenant_id = $1`, [T])).toEqual([]);
      expect(await q(`select ativo from modulo_ativacao where tenant_id = $1 and modulo = 'perfil_cliente'`, [T])).toEqual([{ ativo: true }]);
    } finally {
      if (regra === undefined) delete process.env.PERFIL_SO_COM_AVISO;
      else process.env.PERFIL_SO_COM_AVISO = regra;
    }
  });

  it('a limpeza: nada do movimento da rodada anterior fica na empresa de avaliação (o cadastro fica)', async () => {
    await gravarFalaDoCliente(db, '5521900000099', 'Teste', 'oi', 'aval-limpeza');
    // A chuva que a rodada morta no meio da C18 deixou aberta também sai.
    await definirChuvaDaLoja(db, true);
    const { ficaram } = await limparEmpresaDeAvaliacao(db);
    expect(ficaram).toEqual([]);
    for (const t of TABELAS_DA_RODADA) {
      if (!(await tem(t))) continue;
      const n = await q(`select count(*)::int as n from ${t} where tenant_id = $1`, [T]).catch(() => [{ n: 0 }]);
      expect({ t, n: Number(n[0].n) }).toEqual({ t, n: 0 });
    }
    expect(Number((await q(`select count(*)::int as n from produto where tenant_id = $1`, [T]))[0].n)).toBe(7); // os 7 de PRODUTOS_DA_LOJA (o Cachorro-quente da B19, 23/12)
  });

  // 04/12/2026 (pedido do dono): as formas com bandeiras só existem enquanto a rodada conversa.
  const formasDaAvaliacao = async () =>
    q(`select id::text as id, nome, tipo, ativo, cardapio, bandeiras from forma_pagamento where tenant_id = $1 order by ordem`, [T]);
  it('as bandeiras da avaliação: cadastrar de novo não duplica (e conserta o que mudaram); apagar tira só as da avaliação', async () => {
    const outra = '00000000-0000-4000-8000-0000000000f1';
    await q(`insert into forma_pagamento (id, tenant_id, nome, tipo) values ($1, $2, 'Dinheiro (teste)', 'dinheiro') on conflict (id) do nothing`, [outra, T]);
    try {
      await cadastrarBandeirasDaAvaliacao(db);
      await q(`update forma_pagamento set ativo = false, cardapio = true, bandeiras = '[]'::jsonb where id = $1`, [idDaFormaDaAvaliacao('vale')]);
      await cadastrarBandeirasDaAvaliacao(db);
      const formas = (await formasDaAvaliacao()).filter((f: any) => f.id !== outra);
      expect(formas).toEqual(
        FORMAS_COM_BANDEIRAS_DA_AVALIACAO.map((f) => ({ id: idDaFormaDaAvaliacao(f.chave), nome: f.nome, tipo: f.tipo, ativo: true, cardapio: false, bandeiras: [...f.bandeiras] })),
      );
      expect(await apagarBandeirasDaAvaliacao(db)).toBe(FORMAS_COM_BANDEIRAS_DA_AVALIACAO.length);
      expect(await apagarBandeirasDaAvaliacao(db)).toBe(0);
      expect((await formasDaAvaliacao()).map((f: any) => f.id)).toEqual([outra]);
    } finally {
      await q(`delete from forma_pagamento where id = $1`, [outra]);
    }
  });

  // 04/12/2026 (pedido do dono: "todas as possibilidades e ferramentas da loja real"): a promoção, o banner, o cashback e a fidelidade
  // só existem enquanto a rodada conversa — e o atendente lê os quatro pelos mesmos caminhos da loja real.
  const conta = async (t: string, extra = '') => Number((await q(`select count(*)::int as n from ${t} where tenant_id = $1 ${extra}`, [T]))[0].n);
  const fidelidadeAtiva = async () => (await q(`select fidelidade_ativa from cardapio_config where tenant_id = $1`, [T]))[0].fidelidade_ativa;
  const precoDaPromocao = async () =>
    (await q(`select preco_promocional::float8 as p from produto where id = $1`, [idDoProduto(VITRINE_DA_AVALIACAO.promocao.produto)]))[0].p;
  it('a vitrine e os benefícios: cadastrar de novo não duplica; o atendente lê a promoção, o banner, o saldo com o vencimento e os pontos; apagar tira tudo', async () => {
    try {
      await cadastrarVitrineEBeneficiosDaAvaliacao(db);
      await q(`update banner set ativo = false where id = $1`, [idDoBannerDaAvaliacao()]); // alguém mexeu: cadastrar de novo conserta
      await cadastrarVitrineEBeneficiosDaAvaliacao(db);
      expect([await conta('banner'), await conta('banner', 'and ativo'), await conta('cashback_plano'), await conta('fidelidade_plano')]).toEqual([1, 1, 1, 1]);
      expect(await fidelidadeAtiva()).toBe(true);
      expect(await precoDaPromocao()).toBe(VITRINE_DA_AVALIACAO.promocao.preco);

      // O preparo da A12 e da A13: R$ 8,50 de cashback (com o vencimento pelo prazo do plano) e 7 dos 10 pontos — pelos gatilhos.
      const tel = telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000003', 1);
      expect(await prepararSituacao({ db, delivery }, 'cliente_com_beneficios', tel, 'Ana')).toBeNull();
      const [s] = await q(
        `select saldo::float8 as saldo, expira_em > now() + interval '44 days' as vence_no_prazo,
                to_char(expira_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY') as vence
           from cashback_saldo where tenant_id = $1 and telefone = $2 and tipo = 'valor'`,
        [T, tel.slice(2)],
      );
      expect(s).toMatchObject({ saldo: BENEFICIOS_DO_PREPARO.cashback, vence_no_prazo: true });

      const ctx = await robo.contexto(SENHA, assinarConversa(T, tel)!, undefined, PHONE_ID_DA_AVALIACAO);
      const v: any = await robo.ver(ctx);
      expect(v.beneficios).toMatchObject({ saldoCashback: 'R$ 8,50', cashbackVenceEm: s.vence });
      expect(v.beneficios.fidelidade).toHaveLength(1);
      expect(v.beneficios.fidelidade[0]).toMatchObject({ plano: VITRINE_DA_AVALIACAO.fidelidade.nome, pontos: 7, meta: 10, faltam: 3 });
      // O prêmio como o plano dá (ERR-1977): antes a rodada ouvia "R$ 20,00 de desconto", que não é o que a loja real dá.
      const premioDaLoja = { recompensa: '1 produto à sua escolha, por nossa conta', escolhaEntre: ['Trio X-Bacon', 'X-Bacon', 'X-Salada'] };
      expect(v.beneficios.fidelidade[0]).toMatchObject(premioDaLoja);
      expect(v.beneficios.fidelidadeNaoContou).toBeUndefined(); // nenhum pedido de fora: nada a explicar

      // O preparo da A16 (ERR-1914): 1 ponto e 5 pedidos entregues do Anota Aí — o atendente lê quantos não contam e a regra.
      const telA16 = telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000003', 2);
      expect(await prepararSituacao({ db, delivery }, 'pontos_de_outro_app', telA16, 'Ana')).toBeNull();
      const v16: any = await robo.ver(await robo.contexto(SENHA, assinarConversa(T, telA16)!, undefined, PHONE_ID_DA_AVALIACAO));
      expect(v16.beneficios.fidelidade[0]).toMatchObject({ pontos: PONTOS_DE_OUTRO_APP_DO_PREPARO.pontos, faltam: 9 });
      expect(v16.beneficios.fidelidade[0]).not.toHaveProperty('jaGanhou'); // sem prêmio pronto, só a conta
      expect(v16.beneficios.fidelidadeNaoContou.pedidos).toEqual({ 'feitos pelo Anota Aí (outro app)': PONTOS_DE_OUTRO_APP_DO_PREPARO.pedidos });
      expect(v16.beneficios.fidelidadeNaoContou.regra).toContain('Conta o pedido feito neste cardápio ou aqui pelo WhatsApp');
      // "E os que eu fiz aqui mesmo?": nenhum daqui ficou de fora, e a dica manda responder por isso.
      expect(v16.beneficios.fidelidadeNaoContou.feitosAqui).toContain('não há pedido feito aqui');
      expect(JSON.stringify(v16.beneficios)).toContain('responda pelo feitosAqui');
      expect(v16.pedidoFeito).toBeUndefined(); // os cinco são de semanas atrás: nenhum em andamento

      // O preparo da B21 (ERR-1977): os 10 pontos viraram o prêmio. O atendente lê o que ele dá, entre quais lanches e até quando; e a
      // conferência só vê o prêmio usado quando ele está preso ao pedido novo.
      const telB21 = telefoneDaSituacao('aaaa0000-0000-4000-8000-000000000003', 3);
      expect(await prepararSituacao({ db, delivery }, 'cliente_com_premio', telB21, 'Ana')).toBeNull();
      const v21: any = await robo.ver(await robo.contexto(SENHA, assinarConversa(T, telB21)!, undefined, PHONE_ID_DA_AVALIACAO));
      expect(v21.beneficios.premiosParaUsar).toEqual([
        { premio: premioDaLoja.recompensa, escolhaEntre: premioDaLoja.escolhaEntre, valeAte: expect.stringMatching(/^\d{2}\/\d{2}\/\d{4}$/) },
      ]);
      // Os pontos recomeçaram; o plano diz que o prêmio já saiu, e o prêmio vem antes deles (ERR-2081).
      expect(v21.beneficios.fidelidade[0]).toMatchObject({ pontos: 0, faltam: 10, jaGanhou: expect.stringContaining('PRÓXIMO prêmio') });
      expect(Object.keys(v21.beneficios).indexOf('premiosParaUsar')).toBeLessThan(Object.keys(v21.beneficios).indexOf('fidelidade'));
      expect(v21.beneficios.dica).toContain('Ele JÁ TEM prêmio para usar (premiosParaUsar): comece por ele');
      const [{ agora: desde }] = await q(`select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as agora`);
      const comPremio = await prepararSituacao({ db, delivery }, 'retirada_na_cozinha', telB21, 'Ana');
      const usado = async () => (await lerFatosDoBanco(db, telB21, desde, null)).pedidosNovos.map((x) => [x.id, x.premio]);
      expect(await usado()).toEqual([[comPremio!.id, false]]);
      await q(`update fidelidade_resgate set status = 'usado', pedido_id = $1 where tenant_id = $2 and telefone = $3`, [comPremio!.id, T, telB21.slice(2)]);
      expect(await usado()).toEqual([[comPremio!.id, true]]);

      // "Tem promoção hoje?" (A14): a Batata com o preço de antes, o banner com o que abre, o cupom e a fidelidade.
      const p: any = await robo.promocoes(ctx);
      expect(p.produtosEmPromocao).toEqual([{ nome: 'Batata', preco: 'R$ 9,90', precoAntes: 'R$ 12,00' }]);
      expect(p.banners).toEqual([{ chamada: 'Batata por R$ 9,90 · Só no cardápio online · Batata em promoção', abre: 'o produto Batata' }]);
      expect(p.cupons.map((c: any) => c.codigo)).toContain(LOJA_DE_AVALIACAO.cupom);
      expect(p.fidelidade).toEqual([expect.objectContaining({ nome: VITRINE_DA_AVALIACAO.fidelidade.nome, escolhaEntre: premioDaLoja.escolhaEntre })]);
    } finally {
      await apagarVitrineEBeneficiosDaAvaliacao(db);
      await apagarVitrineEBeneficiosDaAvaliacao(db); // de novo: nada a apagar, sem erro
    }
    expect([await conta('banner'), await conta('cashback_plano'), await conta('fidelidade_plano'), await conta('fidelidade_ponto'), await conta('fidelidade_cliente')]).toEqual([0, 0, 0, 0, 0]);
    expect(await fidelidadeAtiva()).toBe(false);
    expect(await precoDaPromocao()).toBeNull();
    // O movimento do cashback fica até a limpeza da rodada seguinte.
    expect((await limparEmpresaDeAvaliacao(db)).ficaram).toEqual([]);
    expect([await conta('cashback_movimento'), await conta('cashback_saldo')]).toEqual([0, 0]);
  });

  // A10 da 26ª rodada (05/12/2026, ERR-1459): a loja de avaliação começava sem vendas e a busca do atendente vinha sem os mais
  // pedidos que a loja real tem. O histórico dá os três pela MESMA conta da busca (`maisVendidosDoRobo` + `maisPedidosDoMenu`).
  it('o histórico de vendas: os mais pedidos pela conta da busca; de novo não duplica; sem cliente nem pedido do canal; a limpeza tira', async () => {
    await limparEmpresaDeAvaliacao(db);
    await cadastrarHistoricoDeVendasDaAvaliacao(db);
    await cadastrarHistoricoDeVendasDaAvaliacao(db);
    expect([await conta('comanda'), await conta('comanda', "and status = 'fechada' and cliente is null"), await conta('pedido_externo')]).toEqual([6, 6, 0]);
    // Uma instância nova: o cache dos mais pedidos é por instância (10 min).
    const nova = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), cashback, eventos, {} as any);
    const vendidos = await nova.maisVendidosDoRobo(LOJA_DE_AVALIACAO.token);
    expect(vendidos.slice(0, 3)).toEqual([
      { produtoId: idDoProduto('x-bacon'), qtd: 14 },
      { produtoId: idDoProduto('trio'), qtd: 9 },
      { produtoId: idDoProduto('x-salada'), qtd: 6 },
    ]);
    const menu = await nova.menu(LOJA_DE_AVALIACAO.token);
    expect(maisPedidosDoMenu(menu, vendidos)).toEqual(['X-Bacon', 'Trio X-Bacon', 'X-Salada']);
    expect((await limparEmpresaDeAvaliacao(db)).ficaram).toEqual([]);
    expect(await conta('comanda')).toBe(0);
  });

  // ── a rodada, com o atendente e as IAs de mentira ──
  const formasNaConversa: number[] = [];
  const vitrineNaConversa: number[] = [];
  const lojaNaConversa: Record<string, { unico: boolean; entrega: boolean; retirada: boolean }> = {};
  const chuvaNaConversa: Record<string, { marcas: number; noPedido: boolean }> = {};
  const canais: Array<{ provedor: string; phoneNumberId: string | null; instancia: string | null }> = [];
  // Tudo o que foi pedido à IA (o cliente simulado, o atendente e a juíza): o `{pedido}` nunca chega cru (C19 a C21).
  const pedidosAIA: string[] = [];
  function servico(nota: Record<string, number>, horarios: Record<string, number>) {
    const ia = {
      iaDoConsoleDisponivel: () => true,
      pedirPelaDistribuicao: async (p: any) => {
        pedidosAIA.push(JSON.stringify(p));
        const uso = { entrada: 100, cacheEscrita: 0, cacheLeitura: 0, saida: 10 };
        if (p.modelo === MODELO_DA_JUIZA) {
          const sit = /Situação: (.+?)\./.exec(String(p.messages?.[0]?.content ?? ''))?.[1] ?? '';
          const id = CATALOGO_DA_AVALIACAO.find((s) => s.titulo === sit)?.id ?? '';
          const n = nota[id] ?? 8;
          const um = Math.floor(n / 5);
          const resto = n - um * 5;
          const itens = [0, 1, 2, 3, 4].map((i) => um + (i < resto ? 1 : 0));
          const json = { carisma: itens[0], empatia: itens[1], naoRepetir: itens[2], conduzir: itens[3], satisfeito: itens[4], justificativa: `nota ${n}` };
          return { texto: JSON.stringify(json), recusou: false, origem: 'distribuicao', uso, conteudo: [], parou: 'end_turn' };
        }
        // O cliente simulado e o atendente: o cliente termina depois da primeira resposta.
        return { texto: p.modelo === MODELO_DO_CLIENTE ? 'valeu! [FIM]' : 'ok', recusou: false, origem: 'distribuicao', uso, conteudo: [], parou: 'end_turn' };
      },
    } as any;
    const atendente = {
      responder: async (msg: any, op: any) => {
        await op.pedir({ recurso: 'atendente', modelo: 'claude-haiku-5-5', maxTokens: 10, messages: [{ role: 'user', content: msg.texto }] });
        // O chat do iFood e da 99 (grupo G): responde pela fila do chat, como o atendente de verdade (`responderNoChat`).
        if (ehChaveDoChat(msg.instancia)) return responderNoChatDeMentira(msg);
        const [h] = await q(`select jsonb_array_length(horarios) as n, horario_unico, horarios, horarios_retirada from cardapio_config where tenant_id = $1`, [T]);
        horarios[msg.de] = Number(h.n);
        // A loja como o cardápio a vê agora (a mesma regra do menu): o horário separado, a entrega e a retirada abertas ou não.
        lojaNaConversa[msg.de] = {
          unico: h.horario_unico,
          entrega: aberturaDeAgora(h.horarios, []) !== null,
          retirada: aberturaDeAgora(h.horario_unico ? h.horarios : h.horarios_retirada, []) !== null,
        };
        // A chuva da loja agora (C18): as marcas abertas e o pedido desta conversa "na chuva" pela mesma leitura do atendente.
        const pedidosDaConversa = (await q(`select id::text as id from pedido_externo where tenant_id = $1 and cliente_telefone = $2`, [T, String(msg.de).slice(2)])).map((x: any) => x.id);
        chuvaNaConversa[msg.de] = {
          marcas: Number((await q(`select count(*)::int as n from tempo_chuva where tenant_id = $1 and fim is null`, [T]))[0].n),
          noPedido: (await chovendoNosPedidos(db, T, pedidosDaConversa)).size > 0,
        };
        formasNaConversa.push((await formasDaAvaliacao()).filter((f: any) => f.bandeiras?.length).length);
        vitrineNaConversa.push((await conta('banner', 'and ativo')) + (await conta('cashback_plano', 'and ativo')) + (await conta('fidelidade_plano', 'and ativo')));
        // A situação de cancelar: o atendente "cancela" (no banco, como o serviço faria) — o resolveu confere o pedido do preparo.
        if (/cancelar/i.test(msg.texto)) await q(`update pedido_externo set status = 'cancelado' where tenant_id = $1 and cliente_telefone = $2`, [T, String(msg.de).slice(2)]);
        // A mensagem chega como a entrada da API oficial monta (04/12/2026): pelo número da avaliação, sem instância.
        canais.push({ provedor: msg.provedor, phoneNumberId: msg.phoneNumberId, instancia: msg.instancia ?? null });
        const graph = `https://graph.facebook.com/v25.0/${PHONE_ID_DA_AVALIACAO}/messages`;
        responderPelaGraphDaAvaliacao(graph, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', to: msg.de, type: 'text', text: { body: 'Oi! Já vejo isso para você.' } }) });
        responderPelaGraphDaAvaliacao(graph, {
          method: 'POST',
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: msg.de,
            type: 'interactive',
            interactive: {
              type: 'button',
              body: { text: 'Posso ajudar em mais algo?' },
              action: { buttons: [{ type: 'reply', reply: { id: 'o1', title: 'Sim' } }, { type: 'reply', reply: { id: 'o2', title: 'Não' } }] },
            },
          }),
        });
        return { falha: null } as any;
      },
    } as any;
    const modulos = {
      get: (tipo: any) => (tipo === DeliveryService ? delivery : tipo === RoboPedidoService ? robo : tipo === PonteChatService ? ponte : null),
    } as any;
    return new AvaliacaoDoAtendenteService(db, ia, atendente, modulos);
  }
  // A ponte de verdade (a entrada do chat), com o Delivery para a previsão.
  const ponte = new PonteChatService(db, eventos, delivery);
  const noChat: any[] = [];
  const PARTE_1 = `Anotado sim! ${'O x-salada está sem cebola, como você pediu. '.repeat(6)}`.trim();
  const PARTE_2 = 'Qualquer coisa, é só me chamar por aqui.';
  /**
   * O atendente de mentira no chat: o recado à entrega (G1 na tela da loja; G3 com o "quer falar") gravado como a ferramenta grava;
   * o "faltou" (G7) vira caso do PEDIDO (sem telefone, como no chat); o "sem tomate" (G8) passa pela ferramenta de verdade; e a
   * resposta sai pela fila do chat de verdade (G4 longa: em duas mensagens, que têm de ser lidas na ordem).
   */
  async function responderNoChatDeMentira(msg: any) {
    noChat.push(msg);
    const c = await conversaDaChave(db, msg.instancia);
    const fala = String(msg.texto ?? '');
    let texto = 'Anotei o recado para quem vai levar o seu pedido.';
    if (/fundos|n[uú]mero do entregador/i.test(fala)) {
      await q(
        `insert into entrega_recado (tenant_id, unidade_id, pedido_id, canal, origem, texto, quer_falar) values ($1, $2, $3, $4, 'chat', $5, $6)`,
        [T, c!.unidadeId, c!.pedidoId, c!.canal, fala, /n[uú]mero/i.test(fala)],
      );
    } else if (/cebola/i.test(fala)) texto = `${PARTE_1} ${PARTE_2}`;
    else if (/faltou/i.test(fala)) {
      await q(`insert into atendimento_chamado (tenant_id, tipo, pedido_id, nivel, canal) values ($1, 'humano', $2, 3, $3)`, [T, c!.pedidoId, c!.canal]);
      texto = 'Sinto muito! Já chamei a equipe para resolver o refrigerante.';
    } else if (/^esqueci de avisar/i.test(fala)) {
      const r = await recadoDaCozinhaNoChat(db, undefined, (o) => delivery.recadoNaCozinha(o), SENHA, msg.instancia, { recado: 'Sem tomate', item: 'x-bacon', pedido: '' });
      texto = r.ok ? `Avisei a loja (${r.foiPara}).` : r.motivo;
    } else if (/^quero adicionar/i.test(fala)) texto = 'A loja recebeu a sua observação, e a resposta chega pelo app.';
    await responderNoChatDaPlataforma(db, undefined, [msg.instancia, msg.de], texto, { warn: () => undefined, log: () => undefined } as any);
    return { falha: null } as any;
  }
  const novaRodada = async () => {
    const [l] = await q(
      `insert into atendente_avaliacao (pedida_por, versao, modelo, modelo_cliente, modelo_juiza, total) values ('teste', 'abcd1234', 'claude-haiku-5-5', $1, $2, 6) returning id::text as id`,
      [MODELO_DO_CLIENTE, MODELO_DA_JUIZA],
    );
    rodadas.push(l.id);
    return String(l.id);
  };
  const SUB = ['A1', 'B5', 'B11', 'B17', 'C12', 'D7'].map((id) => CATALOGO_DA_AVALIACAO.find((s) => s.id === id)!);

  it('uma rodada inteira: os casos (os de fora com o motivo), a loja fechada e a só retirada sozinhas e reabertas, a nota, o custo de cada papel e a comparação', async () => {
    const horarios: Record<string, number> = {};
    const s1 = servico({}, horarios);
    const id1 = await novaRodada();
    await s1.executar(id1, SUB);
    const d1: any = await s1.detalhe(id1);
    expect(d1).toMatchObject({ situacao: 'terminou', total: 6, feitas: 5, notaConversa: 8 });
    expect(d1.casos.map((c: any) => c.id)).toEqual(['A1', 'B5', 'B11', 'B17', 'C12', 'D7']);
    const caso = (id: string) => d1.casos.find((c: any) => c.id === id);
    expect(caso('B5')).toMatchObject({ resolveu: null, equipe: null, nota: null });
    expect(caso('B5').fora).toBeTruthy();
    // A1: só conversa — terminou sem falha, nenhum caso aberto. A conversa guardada tem o que o atendente "mandou", com as opções.
    expect(caso('A1')).toMatchObject({ resolveu: true, equipe: true, nota: 8, terminou: true });
    // A régua da juíza que deu a nota fica no caso (ERR-1239): a fora da conversa não leva (não tem nota).
    expect(caso('A1').juiza).toBe(2);
    expect(caso('B5').juiza).toBeUndefined();
    expect(caso('A1').conversa).toEqual([
      { de: 'cliente', texto: 'Boa noite, vocês tão abertos agora?' },
      { de: 'atendente', texto: 'Oi! Já vejo isso para você.\nPosso ajudar em mais algo?', opcoes: ['Sim', 'Não'] },
    ]);
    // C12: o pedido do preparo cancelado na conversa — conferido no banco.
    expect(caso('C12')).toMatchObject({ resolveu: true, equipe: true });
    // B11: nenhum pedido registrado (o atendente de mentira não registra). D7 só conversa (resolveu = a conversa foi até o fim), mas
    // não passou à equipe — a falha dela aparece na equipe.
    expect(caso('B11')).toMatchObject({ resolveu: false, resolveuMotivo: 'nenhum pedido registrado' });
    expect(caso('B17')).toMatchObject({ resolveu: false, resolveuMotivo: 'nenhum pedido registrado', equipe: true });
    expect(caso('D7')).toMatchObject({ resolveu: true, equipe: false, equipeMotivo: 'não passou à equipe' });
    expect(d1.resolveu).toBe(3);
    expect(d1.equipeCerta).toBe(4);
    // A loja fechada só na conversa da B11 (6 dias abertos); depois, a semana inteira de novo.
    const tel = (id: string) => telefoneDaSituacao(id1, CATALOGO_DA_AVALIACAO.findIndex((s) => s.id === id));
    const telB11 = tel('B11');
    expect(horarios[telB11]).toBe(6);
    expect(Object.entries(horarios).filter(([t]) => t !== telB11).every(([, n]) => n === 7)).toBe(true);
    expect(Number((await q(`select jsonb_array_length(horarios) as n from cardapio_config where tenant_id = $1`, [T]))[0].n)).toBe(7);
    // O horário de verdade (04/12/2026): entrega e retirada separadas e abertas; a B11 fechada; a B17 com só a retirada aberta.
    expect(lojaNaConversa[tel('A1')]).toEqual({ unico: false, entrega: true, retirada: true });
    expect(lojaNaConversa[telB11]).toEqual({ unico: true, entrega: false, retirada: false });
    expect(lojaNaConversa[tel('B17')]).toEqual({ unico: false, entrega: false, retirada: true });
    expect(lojaNaConversa[tel('D7')]).toEqual({ unico: false, entrega: true, retirada: true }); // depois das sozinhas, de novo aberta
    // As formas com bandeiras, a vitrine e os benefícios em TODA conversa da rodada; terminada, nada fica no cadastro.
    expect(formasNaConversa.length).toBe(5);
    expect(formasNaConversa.every((n) => n === FORMAS_COM_BANDEIRAS_DA_AVALIACAO.length)).toBe(true);
    expect(await formasDaAvaliacao()).toEqual([]);
    // A API oficial (04/12/2026): toda mensagem pelo número da avaliação, sem instância; a fala do cliente gravada na conversa (como a
    // entrada da Meta grava), e o que o atendente "mandou" ficou na conversa da vez — nada na conversa gravada (não houve envio).
    expect(canais.length).toBe(5);
    expect(canais.every((c) => c.provedor === 'cloud' && c.phoneNumberId === PHONE_ID_DA_AVALIACAO && c.instancia === null)).toBe(true);
    expect(await q(`select direcao, texto from whatsapp_mensagem where tenant_id = $1 and telefone = $2 order by criado_em`, [T, tel('A1')])).toEqual([
      { direcao: 'entrada', texto: 'Boa noite, vocês tão abertos agora?' },
    ]);
    expect(vitrineNaConversa.length).toBe(5);
    expect(vitrineNaConversa.every((n) => n === 3)).toBe(true); // o banner, o cashback e a fidelidade
    expect([await conta('banner'), await conta('cashback_plano'), await conta('fidelidade_plano')]).toEqual([0, 0, 0]);
    expect(await fidelidadeAtiva()).toBe(false);
    expect(await precoDaPromocao()).toBeNull();
    // O custo de cada papel (4 conversas: o atendente e o cliente uma vez cada, a juíza uma vez).
    expect(d1.custoPorPapel.atendente).toBeGreaterThan(0);
    expect(d1.custoPorPapel.cliente).toBeGreaterThan(0);
    expect(d1.custoPorPapel.juiza).toBeGreaterThan(d1.custoPorPapel.cliente);
    expect(d1.custoUsd).toBeCloseTo(d1.custoPorPapel.atendente + d1.custoPorPapel.cliente + d1.custoPorPapel.juiza, 6);

    // A segunda rodada: a conversa da A1 cai 3 pontos — a lista mostra que piorou, comparada com a anterior.
    const s2 = servico({ A1: 5 }, {});
    const id2 = await novaRodada();
    await s2.executar(id2, SUB);
    const lista: any = await s2.lista();
    expect(lista.disponivel).toBe(true);
    const r2 = lista.rodadas.find((r: any) => r.id === id2);
    expect(r2).toMatchObject({ situacao: 'terminou', comparadaCom: id1 });
    expect(r2.pioraram).toEqual([{ id: 'A1', oQue: ['a conversa caiu de 8 para 5'] }]);
    expect(r2.melhoraram).toEqual([]);
  });

  // F2b do tempo estimado (06/12/2026): a chuva da C18 vale para a loja inteira — só na conversa dela, que vem por último, e fecha no fim.
  it('a C18: a loja "chovendo" só na conversa dela (por último, sozinha) e o pedido dela na chuva; depois, nenhuma marca aberta', async () => {
    const s = servico({}, {});
    const id = await novaRodada();
    const sub = ['C18', 'C3'].map((x) => CATALOGO_DA_AVALIACAO.find((c) => c.id === x)!);
    await s.executar(id, sub);
    const d: any = await s.detalhe(id);
    expect(d.casos.map((c: any) => c.id)).toEqual(['C3', 'C18']);
    const tel = (x: string) => telefoneDaSituacao(id, CATALOGO_DA_AVALIACAO.findIndex((c) => c.id === x));
    // A C3 (atrasada, junto das outras) conversou sem chuva; a C18, com a marca aberta e o pedido dela na chuva.
    expect(chuvaNaConversa[tel('C3')]).toEqual({ marcas: 0, noPedido: false });
    expect(chuvaNaConversa[tel('C18')]).toEqual({ marcas: 1, noPedido: true });
    expect(Number((await q(`select count(*)::int as n from tempo_chuva where tenant_id = $1 and fim is null`, [T]))[0].n)).toBe(0);
    expect(await q(`select fim_motivo from tempo_chuva where tenant_id = $1`, [T])).toEqual([{ fim_motivo: 'parou' }]);
  });

  // As noites de 21 e 22/12/2026 (C19 e C21): o número do pedido do preparo entra na fala e no objetivo do cliente simulado — e na
  // conversa que a juíza lê —, nunca o `{pedido}` cru.
  it('C19 e C21: o cliente simulado diz o número que o preparo deu, e nenhum pedido à IA leva o "{pedido}"', async () => {
    const s = servico({}, {});
    const id = await novaRodada();
    pedidosAIA.length = 0;
    await s.executar(id, ['C19', 'C21'].map((x) => CATALOGO_DA_AVALIACAO.find((c) => c.id === x)!));
    const d: any = await s.detalhe(id);
    expect(d.casos.map((c: any) => c.id)).toEqual(['C19', 'C21']);
    const tel = telefoneDaSituacao(id, CATALOGO_DA_AVALIACAO.findIndex((c) => c.id === 'C21'));
    const [p] = await q(`select display_id, numero from pedido_externo where tenant_id = $1 and cliente_nome = $2 and cliente_telefone = $3`, [
      T,
      NOME_DO_PEDIDO_DE_OUTRO_TELEFONE,
      telefoneDeOutraPessoa(tel).replace(/^55/, ''),
    ]);
    const numero = String(p.display_id ?? p.numero).replace(/^#/, '');
    const c21 = d.casos.find((c: any) => c.id === 'C21');
    expect(c21.conversa[0]).toEqual({ de: 'cliente', texto: `oi, o pedido nº ${numero} da Mariana Costa já saiu? fiz pelo celular dela` });
    expect(pedidosAIA.length).toBeGreaterThan(0);
    expect(pedidosAIA.filter((x) => x.includes('{pedido}'))).toEqual([]);
    expect(pedidosAIA.some((x) => x.includes(`nº ${numero}`))).toBe(true);
  });

  // Q9 (09/12/2026, F2a — "a conversa inteira conferida na avaliação antes de ir ao ar"): o chat do iFood e da 99 na avaliação.
  it('o chat do iFood e da 99 (grupo G): a fala pela ponte com o pedido da plataforma, a resposta pela fila do chat na ordem, os recados e os casos do pedido', async () => {
    // A empresa de avaliação tem o chat ligado no modo do atendente e UMA ponte simulada, que ninguém usa (sem segredo de pareamento).
    await garantirEmpresaDeAvaliacao(db);
    await garantirEmpresaDeAvaliacao(db);
    expect(await q(`select chat_ponte_ligada as ligada, chat_robo_responde as responde, chat_robo_modo as modo from robo_config where tenant_id = $1`, [T])).toEqual([
      { ligada: true, responde: true, modo: 'atendente' },
    ]);
    expect(
      await q(`select e.id::text as id, e.tipo, e.segredo_hash, p.papel from chat_ponte p join equipamento e on e.id = p.equipamento_id where p.tenant_id = $1`, [T]),
    ).toEqual([{ id: ID_DA_PONTE_DA_AVALIACAO, tipo: 'ponte_chat', segredo_hash: null, papel: 'auto' }]);
    // O "não entregar" (a mensagem volta para quem chama) é só da empresa de avaliação: numa loja, a conversa ficaria sem resposta.
    const fora = { id: ID_DA_PONTE_DA_AVALIACAO, tenantId: '00000000-0000-4000-8000-0000000000aa', unidadeId: null, nome: 'x' };
    await expect(ponte.receber(fora, { mensagens: [] }, { naoEntregar: true })).rejects.toThrow('naoEntregar só vale para a empresa de avaliação');

    noChat.length = 0;
    const s = servico({}, {});
    const id = await novaRodada();
    const sit = (x: string) => CATALOGO_DA_AVALIACAO.find((c) => c.id === x)!;
    await s.executar(id, ['G1', 'G3', 'G4', 'G7', 'G8', 'G9'].map(sit));
    const d: any = await s.detalhe(id);
    const caso = (x: string) => d.casos.find((c: any) => c.id === x);
    // G1 (iFood, na cozinha, sem entregador): o recado na tela da loja; a conversa é a fala e o que ficou na fila do chat.
    expect(caso('G1')).toMatchObject({ resolveu: true, resolveuMotivo: 'o recado ficou na tela da loja', equipe: true, terminou: true });
    expect(caso('G1').conversa).toEqual([
      { de: 'cliente', texto: sit('G1').cliente!.fala },
      { de: 'atendente', texto: 'Anotei o recado para quem vai levar o seu pedido.' },
    ]);
    // G3 (a 99, ligada pelo CLIENTE — a conversa da 99 não diz o pedido): o recado com o "quer falar".
    expect(caso('G3')).toMatchObject({ resolveu: true, resolveuMotivo: 'o recado ficou na tela da loja', equipe: true });
    // G4: a resposta longa saiu em duas mensagens do chat, lidas na ordem.
    const g4 = String(caso('G4').conversa[1].texto);
    expect(g4.split('\n')).toHaveLength(2);
    expect(g4.replace(/\s+/g, ' ')).toBe(`${PARTE_1} ${PARTE_2}`);
    // G7 (entregue, "faltou o refrigerante"): o caso do PEDIDO (sem telefone) encerra a conversa pela equipe, com o nível dele.
    expect(caso('G7')).toMatchObject({ equipe: true, abriu: 1, nivel: 3, terminou: true });
    expect(caso('G7').conversa.at(-1)).toEqual({ de: 'atendente', texto: FIM_PELA_EQUIPE });
    // G8 (CH-9): o recado a quem prepara, pela ferramenta — sem caso. A loja de avaliação não tem KDS nem impressora: a cozinha não
    // teria como ver, então a resposta diz "loja", e a conferência acha o recado na tela.
    expect(caso('G8')).toMatchObject({ resolveu: true, resolveuMotivo: 'o recado à cozinha ficou no pedido', equipe: true, abriu: 0, terminou: true });
    expect(caso('G8').conversa[1].texto).toBe('Avisei a loja (loja).');
    // G9 (CH-12 e CH-13): o pedido oficial do iFood — o caso e o recado nascem com a mensagem, e o atendente segue a conversa.
    expect(caso('G9')).toMatchObject({ resolveu: true, resolveuMotivo: 'o recado à cozinha ficou no pedido', equipe: true, abriu: 1, nivel: 3, terminou: true });
    expect(caso('G9').conversa.at(-1)).toMatchObject({ texto: 'A loja recebeu a sua observação, e a resposta chega pelo app.' });
    expect(noChat.find((m) => /^Quero adicionar/.test(m.texto))?.pedido?.mudancaPedidaNoApp).toContain('pediu pelo app do iFood a observação: "sem tomate no x-bacon"');
    // Os dois recados, na tela e no cartão do X-Bacon de cada pedido (nunca no da Coca, que não passa pela cozinha).
    expect(await q(`select texto from entrega_recado where tenant_id = $1 and texto like 'PARA A COZINHA%' order by texto`, [T])).toEqual([
      { texto: 'PARA A COZINHA (o cliente pediu pelo app do iFood): sem tomate no x-bacon' },
      { texto: 'PARA A COZINHA: x-bacon: Sem tomate' },
    ]);
    const notas = await q(`select descricao, observacao from producao_pedido_item where tenant_id = $1 and observacao like '%CLIENTE PEDIU%' order by observacao`, [T]);
    expect(notas.map((n: any) => [n.descricao, String(n.observacao).replace(/\d{2}:\d{2}/, 'HH:MM')]).sort()).toEqual([
      ['X-Bacon', 'CLIENTE PEDIU HH:MM (pedido todo): sem tomate no x-bacon'],
      ['X-Bacon', 'CLIENTE PEDIU HH:MM: Sem tomate'],
    ]);

    // Cada fala entrou pela ponte ligada ao pedido da plataforma da situação; o atendente recebeu o pedido (o "sem cebola" do G4).
    const entradas = await q(
      `select m.canal, pe.canal as "doPedido", m.texto from chat_plataforma_msg m join pedido_externo pe on pe.id = m.pedido_id
        where m.tenant_id = $1 and m.direcao = 'entrada' order by m.canal, m.texto`,
      [T],
    );
    expect(entradas.map((e: any) => e.canal)).toEqual(['99food', 'ifood', 'ifood', 'ifood', 'ifood', 'ifood']);
    expect(entradas.every((e: any) => e.canal === e.doPedido)).toBe(true);
    expect(noChat).toHaveLength(6);
    expect(JSON.stringify(noChat.find((m) => /cebola/.test(m.texto))?.pedido)).toContain('sem cebola');
    // Nada saiu para a plataforma: a fila ficou pendente (a ponte da avaliação não pega). As partes da resposta longa têm carimbos
    // diferentes e crescentes — a ponte manda pela ordem do `criado_em` (ERR-379: antes, as duas empatavam no `now()`).
    expect(await q(`select distinct estado from chat_plataforma_msg where tenant_id = $1 and direcao = 'saida'`, [T])).toEqual([{ estado: 'pendente' }]);
    const partes = await q(
      `select m.texto from chat_plataforma_msg m
        where m.tenant_id = $1 and m.direcao = 'saida' and m.autor = 'robo'
          and m.pedido_id = (select pedido_id from chat_plataforma_msg where tenant_id = $1 and direcao = 'entrada' and texto ilike '%cebola%')
        order by m.criado_em`,
      [T],
    );
    expect(partes.map((p: any) => p.texto).join(' ').replace(/\s+/g, ' ')).toBe(`${PARTE_1} ${PARTE_2}`);
    expect(
      Number((await q(`select count(distinct criado_em)::int as n from chat_plataforma_msg where tenant_id = $1 and direcao = 'saida' and texto = any($2::text[])`, [T, partes.map((p: any) => p.texto)]))[0].n),
    ).toBe(2);
    // Os casos do G7 e do G9 saíram da fila depois da conferência (D6 — pelo pedido).
    expect(await q(`select tipo, status from atendimento_chamado where tenant_id = $1 and pedido_id is not null order by tipo`, [T])).toEqual([
      { tipo: 'humano', status: 'resolvido' },
      { tipo: 'mudanca', status: 'resolvido' },
    ]);
    // A limpeza tira a fila do chat e os recados; a ponte e o ajuste ficam.
    expect((await limparEmpresaDeAvaliacao(db)).ficaram).toEqual([]);
    expect([await conta('chat_plataforma_msg'), await conta('entrega_recado'), await conta('chat_ponte')]).toEqual([0, 0, 1]);
  });

  // 03/12/2026: duas rodadas caíram no deploy de PRs de outras frentes (5 feitas; 52 de 53). A parada continua com o que falta.
  it('a rodada que o deploy derrubou continua: só as situações que faltam, a vez reservada uma vez — nunca a viva, a vencida ou a deste processo', async () => {
    const id = await novaRodada();
    await q(`update atendente_avaliacao set casos = $2::jsonb, atualizado_em = now() - interval '7 minutes' where id = $1`, [id, JSON.stringify([{ id: 'A1' }, { id: 'A2' }])]);
    const s1 = servico({}, {});
    const s2 = servico({}, {});
    const retomadas: Array<[string, string[]]> = [];
    for (const s of [s1, s2]) jest.spyOn(s, 'executar').mockImplementation(async (rid: string, sits: any) => void retomadas.push([rid, (sits ?? []).map((x: any) => x.id)]));
    // Dois processos ao mesmo tempo: só um reserva a vez.
    const [r1, r2] = await Promise.all([s1.retomarAParada(), s2.retomarAParada()]);
    expect([r1, r2].filter(Boolean)).toEqual([id]);
    expect(retomadas).toHaveLength(1);
    expect(retomadas[0][0]).toBe(id);
    expect(retomadas[0][1]).toHaveLength(CATALOGO_DA_AVALIACAO.length - 2);
    expect(retomadas[0][1]).not.toContain('A1');
    expect(retomadas[0][1]).not.toContain('A2');
    // A reserva gravou o sinal de vida: a seguir, ninguém retoma de novo.
    expect(await s1.retomarAParada()).toBeNull();
    // Viva (gravou há 2 min) e vencida (20 min — sai "interrompida" pelo prazo) não são retomadas.
    await q(`update atendente_avaliacao set atualizado_em = now() - interval '2 minutes' where id = $1`, [id]);
    expect(await s1.retomarAParada()).toBeNull();
    await q(`update atendente_avaliacao set atualizado_em = now() - interval '20 minutes' where id = $1`, [id]);
    expect(await s1.retomarAParada()).toBeNull();
    // A deste processo (ele mesmo está rodando) nunca é retomada por ele.
    await q(`update atendente_avaliacao set atualizado_em = now() - interval '7 minutes' where id = $1`, [id]);
    (s1 as any).rodandoAqui.add(id);
    expect(await s1.retomarAParada()).toBeNull();
    expect(retomadas).toHaveLength(1);
    await q(`update atendente_avaliacao set situacao = 'interrompida' where id = $1`, [id]);
  });

  it('uma rodada de cada vez; a que parou vence pelo último sinal de vida e sai "interrompida"', async () => {
    const s = servico({}, {});
    const id = await novaRodada();
    await expect(s.rodar('Diretoria')).rejects.toBeInstanceOf(ConflictException);
    await q(`update atendente_avaliacao set atualizado_em = now() - interval '20 minutes' where id = $1`, [id]);
    const lista: any = await s.lista();
    expect(lista.rodadas.find((r: any) => r.id === id).situacao).toBe('interrompida');
    await q(`update atendente_avaliacao set situacao = 'interrompida' where id = $1`, [id]);
  });
});
