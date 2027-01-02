import { BadRequestException } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { codigoDoDia } from '../../common/numero-do-dia.teste-spec';
import { assinarConversa } from '../../common/conversa-do-robo';
import { assinarCliente } from '../cliente/cliente-token';
import { CashbackService } from '../cashback/cashback.service';
import { FichasService } from '../fichas/fichas.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ProdutoService } from '../produto/produto.service';
import { VendasService } from '../vendas/vendas.service';
import { CardapioService } from './cardapio.service';
import { BEBIDA_SO_NA_LOJA_AO_ATENDENTE, BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE } from './robo-bebida';
import { RoboPedidoService } from './robo-pedido.service';
import { maisPedidosDoMenu } from './robo-mais-pedidos';
import { situacaoAgoraParaAsInstrucoes } from './situacao-agora';
import { DiasEspeciaisService } from './dias-especiais.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { agoraEmSaoPaulo } from '../../common/horario-da-data';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { CIENCIA_NA_CONVERSA, CIENCIA_NO_CARDAPIO, PROVA_DO_CARDAPIO } from '../perfil-cliente/ciencia-no-pedido';
import { emSaoPaulo } from '../../common/pedido-agendado';
import { pedidoDaFerramenta } from '../atendente/atendente-ferramentas';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { hojeISO, somarDias } from '../../common/data';
import { esquecerBuscasDoMapa, relogioDaBusca } from '../../common/geocode';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO PELO WHATSAPP DE PONTA A PONTA contra o Postgres real (Fase 5, F3/F4 — mig 344; F5 — mig 345): a conversa
// monta o pedido no carrinho do Regem conduzida pelo `proximo` (escolha obrigatória → adicionais e observação do item →
// "mais alguma coisa?" → entrega → referência → nome → pagamento → troco), o Regem manda o RESUMO PARA CONFERIR com os
// botões, e o "Pode registrar" registra pelo MESMO caminho do cardápio online (`receberPedido`) — sem a IA carregar a
// versão. As 344/345 são só da nuvem: o banco do CI é o de uma loja, então o teste aplica os arquivos (duas vezes:
// idempotentes). A entrada do pedido (`DeliveryService.ingest`) é trocada por uma gravação simples.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('robo-pedido-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

// A 349 (lembrete do carrinho) põe `lembrado_em`, que o `select()` do carrinho lê, e altera o ajuste do robô (342); a 352
// ("chegou tudo certo?") põe a coluna que a leitura dos ajustes do robô lê; a 361 (pedido igual), `repetido_versao`, que o
// `select()` do carrinho também lê (ERR-273).
const MIGRATIONS = [
  '344_robo_carrinho.sql',
  '345_robo_carrinho_conducao.sql',
  '342_robo_pausa_e_config.sql',
  '349_lembrete_do_carrinho.sql',
  '352_conferir_entrega.sql',
  '361_robo_carrinho_repetido.sql',
  '363_robo_mudanca_do_pedido.sql', // a mudança do pedido feito (`mudanca`) e o "O robô faz mudanças simples"
  '379_horario_da_equipe.sql', // o horário da equipe (o chamado do robô fora do horário vira recado)
  '431_robo_carrinho_confirmacao.sql', // a confirmação do cliente (`confirmado_versao`), que o `select()` do carrinho lê
  '489_cliente_aviso_perfil.sql', // a prova do aviso do perfil: a ciência no pedido (31/12/2026)
].map((m) => join(__dirname, '../../../../database/migrations', m));
const SENHA = 'senha-do-robo-de-teste';
const CELULAR = '5521987654321';
// "amanhã (sexta)" como o `quandoDoAgendado` escreve (11ª rodada, 03/12/2026): estes testes rodam com o relógio de verdade, então
// o dia da semana de amanhã sai do Intl, em São Paulo — conta independente da do Regem.
const AMANHA = `amanhã (${new Intl.DateTimeFormat('pt-BR', { weekday: 'long', timeZone: 'America/Sao_Paulo' })
  .format(new Date(Date.now() + 24 * 60 * 60 * 1000))
  .replace('-feira', '')})`;

descrever('pedido pelo WhatsApp (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fichas = new FichasService(db);
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, fichas) as ProdutoService;
  // A entrada do pedido de sempre, reduzida ao que o teste lê: grava a linha e o aceite muda a situação. As opções de cada
  // aceite ficam anotadas (um aviso só no aceite, 05/12/2026: o pedido do robô vai com `avisoNoResumo`).
  const opcoesDosAceites: any[] = [];
  const codigoNovo = codigoDoDia();
  const delivery = {
    ingest: async (tenantId: string, unidadeId: string | null, canal: string, n: any, x: any) =>
      (
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, endereco,
             endereco_rua, endereco_numero, endereco_referencia, endereco_bairro, itens, total, forma_pagamento, taxa_entrega, desconto,
             troco_para, valor_bruto, observacao, status, agendamento, retirada_tipo, status_pagamento, documento_cliente)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19,$20,$21,'novo',$22,$23,$24,$25) returning *`,
          [tenantId, unidadeId, canal, x.clientRef, codigoNovo(tenantId, n.displayId), n.cliente, n.clienteTelefone, n.tipo, n.endereco ?? null, x.enderecoRua ?? null,
            x.enderecoNumero ?? null, x.enderecoReferencia ?? null, x.enderecoBairro ?? null, JSON.stringify(n.itens), n.total, n.formaPagamento,
            x.taxaEntrega ?? 0, x.desconto ?? 0, x.trocoPara ?? null, n.valorBruto ?? null, x.observacao ?? null,
            // O pedido agendado (mig 455, D4c): o horário e a marca, como o Delivery grava.
            x.agendamento ? new Date(x.agendamento) : null, x.retiradaTipo ?? null,
            // A situação do pagamento como o Delivery grava (`extra.statusPagamento`, senão "na entrega" — V108): o pedido no Pix
            // nasce "aguardando".
            x.statusPagamento ?? 'na_entrega',
            // O CPF da nota (mig 285; C14/E4 P1c): o Delivery grava só os dígitos de `extra.documentoCliente` (V108).
            String(x.documentoCliente ?? '').replace(/\D/g, '') || null],
        )
      ).map((r: any) => ({ ...r, id: r.id, displayId: r.display_id, status: r.status, unidadeId: r.unidade_id }))[0],
    aceitar: async (_t: string, _u: any, id: string, opcoes?: any) => {
      opcoesDosAceites.push(opcoes ?? null);
      return q(`update pedido_externo set status = 'confirmado' where id = $1`, [id]);
    },
    // O aceite automático do Delivery depois do limite da janela do agendado (este falso, como o `ingest` acima, não aceita
    // na entrada: o aceite que o teste lê é o do cardápio).
    aceitarSeAutomatico: async (_t: string, _u: any, row: any) => row,
    // D4c: o agendado registrado — o cancelamento e o aviso do "horário mudou" (o teste lê só a situação e o horário).
    cancelarSistema: async (_t: string, id: string) => q(`update pedido_externo set status = 'cancelado' where id = $1`, [id]),
    avisarHorarioDoAgendado: async () => undefined,
  } as any;
  // A fidelidade e o cashback de verdade: o robô pergunta, desconta e registra pelas contas deles (Bloco 1b).
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any);
  // Os envios: a Evolution (o QR — opções em menu numerado) e a API oficial (texto e botões).
  const enviados: { para: string; texto: string; opcoes?: string[] }[] = [];
  const whats = { enviar: async (_t: string, para: string, texto: string) => void enviados.push({ para, texto }) } as any;
  const oficial = {
    enviarTexto: async (_t: string, para: string, texto: string) => void enviados.push({ para, texto }),
    enviarOpcoes: async (_t: string, para: string, texto: string, ops: any[]) => void enviados.push({ para, texto, opcoes: ops.map((o) => o.titulo) }),
  } as any;
  const robo = new RoboPedidoService(db, cardapio, whats, oficial);
  const empresas: string[] = [];
  const antes = { segredo: process.env.BOT_RESOLVER_SECRET, edge: process.env.EDGE_MODE, cliente: process.env.CLIENTE_TOKEN_SECRET, pix: process.env.PIX_SIMULADO };

  // Cada migration numa transação, repetida na corrida de catálogo do banco dividido do CI (lock timeout ou impasse —
  // ERR-405): a 342 e as seguintes trazem `lock_timeout` de 5 s.
  async function aplicarMigrations() {
    for (const m of MIGRATIONS)
      await repetirNaCorridaDeCatalogo(async () => {
        const c = await pool.connect();
        try {
          await c.query('begin');
          // A 344 com a `robo_carrinho` pronta não roda: o índice e o `alter` travariam a tabela duas vezes (ERR-539).
          if (!(await migrationJaCriada(c, m))) await c.query(comTravaDaEmpresa(readFileSync(m, 'utf8')));
          await c.query('commit');
        } catch (e) {
          await c.query('rollback').catch(() => {});
          throw e;
        } finally {
          c.release();
        }
      });
  }

  beforeAll(async () => {
    process.env.BOT_RESOLVER_SECRET = SENHA;
    process.env.PIX_SIMULADO = 'true'; // as lojas daqui têm o Pix online sem um gateway de verdade
    // O pedido do cardápio assina o token do cliente no fim (o CI não tem JWT_SECRET).
    if (!process.env.JWT_SECRET && !antes.cliente) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    delete process.env.EDGE_MODE; // como NUVEM
    await aplicarMigrations();
    await aplicarMigrations(); // idempotentes
    // A nuvem pergunta se a loja tem servidor ligado (tabelas só da nuvem): sem linha, não tem.
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  beforeEach(() => {
    enviados.length = 0;
  });
  afterAll(async () => {
    if (antes.segredo === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = antes.segredo;
    if (antes.edge !== undefined) process.env.EDGE_MODE = antes.edge;
    if (antes.pix === undefined) delete process.env.PIX_SIMULADO;
    else process.env.PIX_SIMULADO = antes.pix;
    if (antes.cliente === undefined) delete process.env.CLIENTE_TOKEN_SECRET;
    else process.env.CLIENTE_TOKEN_SECRET = antes.cliente;
    if (empresas.length) {
      for (const t of ['retirada_nao_buscada', 'robo_carrinho', 'cupom_uso', 'cupom', 'cashback_vale', 'cashback_movimento', 'cashback_saldo', 'cashback_plano',
        'fidelidade_resgate', 'fidelidade_cliente', 'fidelidade_plano', 'cliente_endereco', 'pedido_envio', 'pedido_externo', 'cliente', 'cardapio_senha_seq', 'cardapio_bairro', 'cardapio_config',
        'complemento_opcao', 'complemento_grupo', 'produto_complemento', 'complemento_item', 'complemento', 'opcao', 'produto_variacao', 'produto',
        'categoria_produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  // ── a loja de teste: X-Bacon (R$ 25,90; adicional Bacon extra +R$ 4), Trio X-Bacon (R$ 34,90; refri obrigatório),
  //    Coca lata (R$ 6, em Bebidas). Entrega por bairro (Centro R$ 5), retirada, mínimo R$ 20, Pix online e "pagar na
  //    entrega". `provedor` = a via do WhatsApp da loja (Evolution: menu numerado; oficial: botões).
  async function loja(provedor: 'evolution' | 'cloud' = 'evolution') {
    const t = (await q(`insert into empresa (nome) values ('teste pedido pelo whatsapp') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const cat = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Lanches') returning id`, [t]))[0].id as string;
    const bebidas = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Bebidas') returning id`, [t]))[0].id as string;
    const token = `tk-${randomUUID()}`;
    const instancia = `inst-${randomUUID().slice(0, 8)}`;
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, aberto, modo, tipo_delivery, tipo_retirada, area_modo, pedido_minimo, pagamentos,
         evolution_instancia, tempo_entrega_min, provedor)
       values ($1,$2,$3,true,true,'retirada',true,true,'bairro',20,'["pix","entrega"]'::jsonb,$4,40,$5)`,
      [t, u, token, instancia, provedor],
    );
    await q(`insert into cardapio_bairro (tenant_id, unidade_id, nome, taxa) values ($1,$2,'Centro',5)`, [t, u]);
    const produto = async (nome: string, preco: number, categoria = cat) =>
      (await q(
        `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque, disponivel_cardapio)
         values ($1,$2,$3,$4,false,false,true) returning id`,
        [t, nome, categoria, preco],
      ))[0].id as string;
    const xbacon = await produto('X-Bacon', 25.9);
    const trio = await produto('Trio X-Bacon', 34.9);
    await produto('Coca lata', 6, bebidas);
    const opcao = async (nome: string, codigoPdv: string | null = null) => ((await produtos.criarOpcaoCatalogo(t, { nome, codigoPdv })) as any).id as string;
    const adic: any = await produtos.criarComplemento(t, {
      nome: 'Adicionais', regra: 'varias_com_repeticao', max: 3, itens: [{ opcaoId: await opcao('Bacon extra', 'A1'), preco: 4 }],
    });
    await produtos.setProdutoComplementos(t, xbacon, [adic.id]);
    const refri: any = await produtos.criarComplemento(t, {
      nome: 'Escolha o refri', regra: 'uma', obrigatorio: true,
      itens: [{ opcaoId: await opcao('Coca-Cola', 'R1'), preco: 0 }, { opcaoId: await opcao('Guaraná', 'R2'), preco: 0 }],
    });
    await produtos.setProdutoComplementos(t, trio, [refri.id]);
    const conversa = (tel = CELULAR) => assinarConversa(t, tel)!;
    const ctx = (tel = CELULAR) => robo.contexto(SENHA, conversa(tel), instancia);
    // A mensagem do cliente chegando pelo WhatsApp (mig 431): o anotador da confirmação vê cada uma antes da IA.
    const responder = (texto: string, tipo = 'interactive', tel = CELULAR) => robo.anotarConfirmacao({ tenantId: t, de: tel, tipo, texto });
    return { t, u, token, instancia, ctx, conversa, responder };
  }

  const campo = (r: any) => r?.pedido?.proximo?.campo;

  it('de ponta a ponta: o Regem conduz, manda o resumo para conferir e o "Pode registrar" registra sem a IA carregar a versão', async () => {
    const l = await loja();
    const c = await l.ctx();
    const visto: any = await robo.ver(c);
    expect(visto.cliente).toMatchObject({ conhecido: false, nome: null });
    expect(visto.enderecosSalvos).toEqual([]);
    expect(visto.pedido.proximo.campo).toBe('itens');
    expect(visto.chaveDaMemoria).toBeUndefined(); // ERR-629: sem cadastro, a memória fica na chave de sempre

    // X-Bacon já com o adicional: os extras dele não se perguntam de novo.
    let r: any = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'xbacon', adicionais: ['bacon'] });
    expect(r.ok).toBe(true);
    expect(r.pedido.itens[0]).toMatchObject({ linha: 1, quantidade: 1, item: 'X-Bacon (Bacon extra)', total: 'R$ 29,90' });
    expect(campo(r)).toBe('mais_algo');
    // O trio pede o refri — com TODAS as opções e como responder.
    r = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'trio x-bacon' });
    expect(r.pedido.proximo).toMatchObject({ campo: 'linha 2', linha: 2, opcoes: ['Coca-Cola', 'Guaraná'] });
    expect(r.pedido.podeRegistrar).toBe(false);
    // O erro do teste do dono: a escolha chega como um novo "adicionar" do trio → COMPLETA o trio, não cria outro.
    r = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'Trio X-Bacon', adicionais: 'Guaraná' });
    expect(r.pedido.itens).toHaveLength(2);
    expect(r.pedido.itens[1]).toMatchObject({ linha: 2, item: 'Trio X-Bacon (Guaraná)', total: 'R$ 34,90', faltaEscolher: [] });
    // Agora os extras do trio (é lanche): adicional (não tem) ou observação; "Não, obrigado" conclui.
    expect(r.pedido.proximo).toMatchObject({ campo: 'extras 2', opcoes: ['Pôr observação', 'Não, obrigado'] });
    r = await robo.mexerNosItens(c, { acao: 'concluir' });
    // "Mais alguma coisa?" com a bebida? O trio já tem refri → sem sugestão de bebida (nem sobremesa/porção na loja).
    expect(r.pedido.proximo).toMatchObject({ campo: 'mais_algo', opcoes: ['Não, só isso'] });
    r = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'pizza' });
    expect(r).toMatchObject({ ok: false, motivo: 'produto_nao_encontrado' });
    r = await robo.mexerNosItens(c, { acao: 'fechar' });
    // Cliente novo, sem endereço salvo: entrega ou retirada.
    expect(r.pedido.proximo).toMatchObject({ campo: 'tipo', opcoes: ['Entrega', 'Retirar na loja'] });

    // Bairro fora da lista: "não cobre a região" (e a retirada como saída); depois o Centro, com a taxa e o complemento.
    r = await robo.definirEntrega(c, { tipo: 'entrega', rua: 'Rua A', numero: '10', bairro: 'Barra da Tijuca' });
    expect(r).toMatchObject({ ok: false, motivo: 'fora_da_area', mensagem: 'Infelizmente nosso delivery não cobre a região.', alternativa: 'O cliente pode retirar na loja.' });
    // Antes do não, a pergunta: o nome dito pode ser uma ladeira ou um morro de um bairro que a loja atende (27/12/2026).
    expect(r).toMatchObject({ nomeDito: 'Barra da Tijuca', bairrosAtendidos: expect.arrayContaining(['Centro']), antesDeRecusar: expect.stringContaining('em que bairro fica') });
    r = await robo.definirEntrega(c, { tipo: 'entrega', rua: 'Rua A', numero: '10', bairro: 'centro' });
    expect(r.pedido.entrega).toMatchObject({ tipo: 'entrega', endereco: 'Rua A, 10 · Centro', taxa: 'R$ 5,00', foraDaArea: false });
    expect(r.pedido.falta.map((f: any) => f.campo)).toEqual(['referencia', 'nome', 'pagamento']);
    r = await robo.definirEntrega(c, { referencia: 'casa 2, portão azul' });
    expect(r.pedido.entrega.endereco).toBe('Rua A, 10 · Centro · ref: casa 2, portão azul');
    expect(r.pedido.total).toBe('R$ 69,80');

    // Pagamento: o Pix online é aceito pela conversa (26/11 — antes era "só pelo link") e o cliente muda de ideia para o
    // dinheiro; "Dinheiro" com "sem troco" que a IA marcou SOZINHA não vale (o teste do dono); só o troco chega depois, sem
    // repetir a forma; troco menor que o total não vale.
    // Duas formas de uma vez: a montagem leva uma, e a resposta diz o caminho inteiro (28/12/2026). Nada é gravado.
    r = await robo.definirPagamento(c, { forma: 'Pix 20 e o resto em dinheiro' });
    expect(r).toMatchObject({ ok: false, motivo: 'duas_formas' });
    expect(r.comoResponder).toContain('acao = pedido_pagamento');
    expect(r.pedido.pagamento?.forma ?? null).toBeNull();
    r = await robo.definirPagamento(c, { forma: 'quero pagar no pix' });
    expect(r.ok).not.toBe(false);
    expect(r.pedido.pagamento.forma).toBe('Pix (pague agora, pelo código que mandamos)');
    r = await robo.definirPagamento(c, { forma: 'Dinheiro', semTroco: true });
    expect(r.pedido.falta.map((f: any) => f.campo)).toEqual(['nome', 'troco']);
    r = await robo.definirPagamento(c, { troco: '50' });
    expect(r.pedido.avisos).toContain('O troco para R$ 50,00 não cobre o total de R$ 69,80: pergunte de novo.');
    expect(r.pedido.falta.map((f: any) => f.campo)).toContain('troco');
    r = await robo.definirNome(c, { nome: 'Ana Maria' });
    expect(r.pedido.proximo).toMatchObject({ campo: 'troco', opcoes: ['R$ 100', 'R$ 150', 'Não preciso de troco'] });
    expect(enviados).toHaveLength(0);
    r = await robo.definirPagamento(c, { troco: 'R$ 100,00' });

    // Completo: o Regem MANDA o resumo para conferir (aqui pela Evolution: menu numerado) e marca a versão vista.
    expect(r.pedido).toMatchObject({ podeRegistrar: true, falta: [], nome: 'Ana Maria', resumoEnviado: true, pagamento: { forma: 'Dinheiro (pago na entrega)', troco: 'troco para R$ 100,00' } });
    expect(r.pedido.proximo.campo).toBe('confirmar');
    expect(r.pedido.proximo.pergunta).toContain('JÁ FOI ENVIADO');
    expect(enviados).toHaveLength(1);
    for (const pedaco of ['🧾 *Confere o seu pedido:*', '*1x X-Bacon* — R$ 29,90', '   + Guaraná', 'Ref.: casa 2, portão azul', '*troco de R$ 30,20*', '1) Pode registrar', '2) Pôr observação', '3) Quero mudar algo'])
      expect(enviados[0].texto).toContain(pedaco);
    const [car] = await q(`select versao, resumo_versao, itens_fechados from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]);
    expect(car.resumo_versao).toBe(car.versao);
    expect(car.itens_fechados).toBe(true);

    // A IA repete a mesma chamada: nada muda, a versão fica e o resumo não sai de novo.
    r = await robo.definirPagamento(c, { forma: 'Dinheiro', troco: '100' });
    expect(r.pedido.versao).toBe(car.versao);
    expect(enviados).toHaveLength(1);

    // "Pôr observação": a observação do pedido muda a versão e o Regem manda o resumo de novo, com ela.
    r = await robo.mexerNosItens(c, { acao: 'observacao_do_pedido', observacao: 'interfone ruim, ligar ao chegar' });
    expect(r.pedido.observacao).toBe('interfone ruim, ligar ao chegar');
    expect(enviados).toHaveLength(2);
    expect(enviados[1].texto).toContain('📝 *Observação do pedido*\ninterfone ruim, ligar ao chegar');

    // A CONFIRMAÇÃO É DO CLIENTE (mig 431 — o documento do dono de 16/11): a IA chamar registrar sem o cliente ter
    // confirmado o resumo não registra; "obrigado", figurinha, áudio e o "sim" de antes do resumo novo não confirmam.
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: false, motivo: 'confirmar' });
    expect(await l.responder('obrigado', 'text')).toBe(false);
    expect(await l.responder('👍', 'text')).toBe(false);
    expect(await l.responder('sim', 'audio')).toBe(false);
    expect(await l.responder('sim', 'sticker')).toBe(false);
    expect(await l.responder('sim, mas tira a cebola', 'text')).toBe(false);
    expect(await l.responder('Pode registrar', 'interactive', '5521900000000')).toBe(false); // outro número: outro carrinho
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: false, motivo: 'confirmar' });
    expect(await q(`select count(*)::int as n from pedido_externo where tenant_id = $1`, [l.t])).toEqual([{ n: 0 }]);
    // Sem a confirmação, o pedido diz que o resumo foi e o que cada resposta faz.
    expect(((await robo.ver(c)) as any).pedido.proximo).toMatchObject({ campo: 'confirmar', pergunta: expect.stringContaining('JÁ FOI ENVIADO') });
    // o toque em "Pode registrar" do resumo DESTA versão: anota (uma vez só)
    expect(await l.responder('Pode registrar')).toBe(true);
    // B13 da 2ª rodada da .f108 (ERR-2150): confirmado, o próprio pedido manda registrar — o atendente não pergunta de novo.
    expect(((await robo.ver(c)) as any).pedido.proximo).toMatchObject({ campo: 'confirmar', confirmado: true, pergunta: expect.stringContaining('O CLIENTE JÁ CONFIRMOU este resumo. Chame registrar_pedido AGORA') });
    // ERR-2158: o "1" era a escolha de outro menu — a anotação sai (só a deste cliente), o registro volta a esperar, e o sim novo vale.
    expect(await robo.naoEraConfirmacao(l.t, '5521900000000')).toBe(false);
    expect(await robo.naoEraConfirmacao(l.t, CELULAR)).toBe(true);
    expect(((await robo.ver(c)) as any).pedido.proximo.confirmado).toBeUndefined();
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: false, motivo: 'confirmar' });
    expect(await robo.naoEraConfirmacao(l.t, CELULAR)).toBe(false);
    expect(await l.responder('Pode registrar')).toBe(true);
    expect(await l.responder('Pode registrar')).toBe(false);
    const [conf] = await q(`select versao, confirmado_versao from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]);
    expect(conf.confirmado_versao).toBe(conf.versao);

    // O registro recusado (a loja fechou no meio) apaga a confirmação: o pedido não manda "registre agora" ao lado do motivo, e só um
    // sim novo registra (ERR-2150).
    const recusou = jest.spyOn(cardapio, 'receberPedido').mockRejectedValueOnce(new BadRequestException('A loja fechou agora.'));
    const recusado: any = await robo.registrar(c, {});
    recusou.mockRestore();
    expect(recusado).toMatchObject({ ok: false, motivo: 'nao_registrado' });
    expect(recusado.pedido.proximo.pergunta).toContain('JÁ FOI ENVIADO');
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: false, motivo: 'confirmar' });
    expect(await l.responder('Pode registrar')).toBe(true);

    // "Pode registrar": a versão que a IA manda não conta mais (no teste ela chutava "7") — vale a do resumo enviado.
    const reg: any = await robo.registrar(c, { versao: 7 });
    expect(reg).toMatchObject({ ok: true, aceito: true, resumoEnviado: true, resumo: null });
    const [ped] = await q(`select * from pedido_externo where tenant_id = $1`, [l.t]);
    expect(Number(ped.total)).toBeCloseTo(69.8, 2);
    expect(ped).toMatchObject({ tipo: 'entrega', canal: 'cardapio', forma_pagamento: 'entrega', endereco_rua: 'Rua A', endereco_bairro: 'Centro', endereco_referencia: 'casa 2, portão azul', status: 'confirmado' });
    expect(Number(ped.troco_para)).toBe(100);
    expect(ped.observacao).toBe('interfone ruim, ligar ao chegar'); // mig 346: vai para o pedido (painel, via, entregador)
    expect(ped.client_ref).toMatch(/^robo-whatsapp-/);
    expect(reg.numero).toBe(ped.display_id);
    // O resumo final por escrito, com o número, os itens, o total, o pagamento, o troco e a observação do pedido.
    expect(enviados).toHaveLength(3);
    expect(enviados[2].para).toBe(CELULAR);
    for (const pedaco of [`*Pedido nº ${ped.display_id} registrado!*`, '*1x X-Bacon* — R$ 29,90', '   + Bacon extra', '   + Guaraná', '💰 *Total: R$ 69,80*', 'Dinheiro (pago na entrega)', '*troco de R$ 30,20*', '📝 *Observação do pedido*', 'aceito e já está em produção'])
      expect(enviados[2].texto).toContain(pedaco);
    // UM AVISO SÓ NO ACEITE (regra do dono, 05/12/2026): o aceite na hora vai com `avisoNoResumo` (o Delivery não manda o "em
    // produção" nem o código à parte), o resumo leva o código de entrega e a linha do tempo do pedido registra o aviso.
    expect(opcoesDosAceites.at(-1)).toEqual({ avisoNoResumo: true });
    expect(ped.codigo_entrega).toMatch(/^\d{4}$/); // nasce com o pedido (mig 209/212)
    expect(enviados[2].texto.split('\n').at(-1)).toBe(`🔑 Código de entrega: *${ped.codigo_entrega}*. Informe ao entregador quando ele chegar.`);
    let registro: any[] = [];
    for (let i = 0; i < 20 && !registro.length; i++) {
      registro = await q(`select destino, acao, resultado, motivo from pedido_envio where pedido_id = $1`, [ped.id]);
      if (!registro.length) await new Promise((ok) => setTimeout(ok, 50));
    }
    expect(registro).toEqual([{ destino: 'cliente_whatsapp', acao: 'confirmado', resultado: 'enviado', motivo: 'no resumo do pedido, pelo atendente' }]);
    // O cliente ficou no cadastro com o número com o nono dígito, e o endereço novo foi guardado.
    const clientes = await q(`select id, nome, telefone from cliente where tenant_id = $1`, [l.t]);
    expect(clientes).toEqual([expect.objectContaining({ nome: 'Ana Maria', telefone: '21987654321' })]);
    expect(await q(`select logradouro, numero, bairro, referencia from cliente_endereco where tenant_id = $1`, [l.t])).toEqual([
      { logradouro: 'Rua A', numero: '10', bairro: 'Centro', referencia: 'casa 2, portão azul' },
    ]);
    expect((await q(`select status from robo_carrinho where tenant_id = $1`, [l.t])).map((x: any) => x.status)).toEqual(['registrado']);

    // Registrar de novo não cria outro pedido; a próxima conversa já acha o cliente e o endereço salvo.
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: false, motivo: 'sem_pedido' });
    expect(await q(`select count(*)::int as n from pedido_externo where tenant_id = $1`, [l.t])).toEqual([{ n: 1 }]);
    const depois: any = await robo.ver(c);
    expect(depois.cliente).toEqual({ conhecido: true, nome: 'Ana Maria' });
    expect(depois.enderecosSalvos).toEqual([{ n: 1, endereco: 'Rua A, 10 · Centro · ref: casa 2, portão azul' }]);
    expect(depois.ultimoEndereco).toBe(1);
    // ERR-629: a chave da memória é a do último pedido — o pedido seguinte começa sem a conversa deste.
    expect(depois.chaveDaMemoria).toBe(String(ped.id).replace(/-/g, '').slice(0, 12));
    // O WhatsApp sem o nono dígito é o MESMO cliente (ERR-134).
    const sem9: any = await robo.ver(await l.ctx('552187654321'));
    expect(sem9.cliente).toEqual({ conhecido: true, nome: 'Ana Maria' });
  });

  // A NOITE SIMULADA DO ATENDENTE (29/11/2026): a ferramenta do atendente manda TODOS os campos, com "" no que não muda (como o
  // n8n) — o corpo daqui é o que `pedidoDaFerramenta` monta. A referência dita sozinha (o passo que o Regem conduz: "definir_entrega
  // com referencia = o que o cliente disse") voltava "Falta a rua e o número": o "" da rua passava por cima da rua de antes.
  it('a referência dita sozinha pela ferramenta do atendente (os outros campos vazios) mantém o endereço', async () => {
    const l = await loja();
    const c = await l.ctx();
    const conversa = { instancia: l.instancia, phoneNumberId: '', de: CELULAR, nome: '', cardapioToken: l.token, ficha: '' };
    const corpo = (entrada: any) => (pedidoDaFerramenta('definir_entrega', entrada, conversa) as any).corpo;
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'xbacon', adicionais: ['bacon'] });
    await robo.mexerNosItens(c, { acao: 'fechar' });
    let r: any = await robo.definirEntrega(c, corpo({ tipo: 'entrega', endereco: 0, rua: 'Rua A', numero: '10', bairro: 'centro', referencia: '', localizacao: '' }));
    expect(r.pedido.falta.map((f: any) => f.campo)).toContain('referencia');
    r = await robo.definirEntrega(c, corpo({ tipo: '', endereco: 0, rua: '', numero: '', bairro: '', referencia: 'casa 2, portão azul', localizacao: '' }));
    expect(r.ok).not.toBe(false);
    expect(r.pedido.entrega).toMatchObject({ tipo: 'entrega', endereco: 'Rua A, 10 · Centro · ref: casa 2, portão azul' });
    expect(r.pedido.falta.map((f: any) => f.campo)).not.toContain('referencia');
    // Endereço novo continua pedindo rua E número: só o número (rua vazia) não vale.
    r = await robo.definirEntrega(c, corpo({ tipo: 'entrega', endereco: 0, rua: '', numero: '20', bairro: '', referencia: '', localizacao: '' }));
    expect(r).toMatchObject({ ok: false, motivo: 'endereco' });
  });

  // C14/E4, P1c (CPF-1, CPF-2, CPF-5 — `mockups/regem-forma-pagamento-cpf.html`): o CPF na nota no pedido em MONTAGEM. Anota no
  // carrinho sem versão nova (o resumo que o cliente confere continua valendo), a forma que muda depois não o perde, e o registro o
  // leva pelo MESMO campo do checkout do cardápio (pedido + cadastro). Na loja que não emite pelo Regem, o registro avisa a equipe
  // pelo caso que não cala (o Delivery e o Atendimento aqui só dizem "não emite" e guardam o caso).
  it('C14/E4 P1c — o CPF na nota no pedido em montagem: sem versão nova; o registro leva ao pedido e ao cadastro; a equipe avisada', async () => {
    const avisos: any[] = [];
    const roboDoCpf = new RoboPedidoService(
      db, cardapio, whats, oficial,
      { lojaEmiteNota: async () => false } as any,
      { abrirPeloRobo: async (tenantId: string, unidadeId: string | null, d: any) => void avisos.push({ tenantId, unidadeId, ...d }) } as any,
    );
    const l = await loja();
    const c = await l.ctx();
    await roboDoCpf.mexerNosItens(c, { acao: 'adicionar', produto: 'xbacon', adicionais: ['bacon'] });
    await roboDoCpf.mexerNosItens(c, { acao: 'fechar' });
    await roboDoCpf.definirEntrega(c, { tipo: 'entrega', rua: 'Rua A', numero: '10', bairro: 'centro' });
    await roboDoCpf.definirEntrega(c, { referencia: 'casa 2' });
    await roboDoCpf.definirNome(c, { nome: 'Ana Maria' });
    let r: any = await roboDoCpf.definirPagamento(c, { forma: 'Dinheiro', troco: '100' });
    expect(r.pedido).toMatchObject({ podeRegistrar: true, resumoEnviado: true });
    const linha = async () => (await q(`select versao, resumo_versao, pagamento from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]))[0];
    const antes = await linha();

    // o dígito errado: pede de novo, nada anotado
    r = await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: '123.456.789-00' });
    expect(r).toMatchObject({ ok: false, motivo: 'cpf' });
    expect(enviados[enviados.length - 1].texto).toBe('Esse CPF não confere 🤔 Pode mandar os 11 números de novo?');
    expect((await linha()).pagamento.cpf).toBeUndefined();

    r = await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: 'coloca cpf 529.982.247-25 na nota' });
    expect(r).toMatchObject({ ok: true, pedido: { cpfNaNota: '***.982.247-**', podeRegistrar: true } });
    expect(enviados[enviados.length - 1].texto).toBe('Anotado! CPF na nota: ***.982.247-** ✅\nConfere o pedido aí em cima e toque em "Pode registrar".');
    expect(enviados.some((e: any) => e.texto.includes('529.982.247-25'))).toBe(false);
    const depois = await linha();
    expect(depois.versao).toBe(antes.versao); // o resumo que o cliente confere continua valendo
    expect(depois.resumo_versao).toBe(antes.resumo_versao);
    expect(depois.pagamento).toMatchObject({ forma: antes.pagamento.forma, cpf: '52998224725' });

    // a forma muda depois: o CPF fica
    await roboDoCpf.definirPagamento(c, { forma: 'Dinheiro', troco: '50' });
    expect((await linha()).pagamento.cpf).toBe('52998224725');

    expect(await l.responder('Pode registrar')).toBe(true);
    const reg: any = await roboDoCpf.registrar(c, {});
    expect(reg).toMatchObject({ ok: true });
    const [ped] = await q(`select id, documento_cliente, cliente_id, display_id from pedido_externo where tenant_id = $1`, [l.t]);
    expect(ped.documento_cliente).toBe('52998224725');
    const [cli] = await q(`select cpf from cliente where id = $1`, [ped.cliente_id]);
    expect(cli.cpf).toBe('52998224725');
    // CPF-5: a loja não emite pelo Regem — o aviso que não cala, Não urgente, com o CPF escondido na mensagem e por extenso no resumo
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ tipo: 'outro', pedidoId: ped.id, nivel: 5, naoCala: true, resumo: { quer: 'Pôr na nota o CPF 529.982.247-25' } });
    expect(avisos[0].mensagem).toContain('***.982.247-**');
    expect(avisos[0].mensagem).not.toContain('529.982.247-25');
  });

  it('registrar sem o cliente ter recebido o resumo desta versão: o Regem manda agora e espera a confirmação', async () => {
    const l = await loja();
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 4 });
    await robo.mexerNosItens(c, { acao: 'fechar' });
    await robo.definirEntrega(c, { tipo: 'retirada' });
    await robo.definirNome(c, { nome: 'Caio' });
    await robo.definirPagamento(c, { forma: 'Cartão na retirada' });
    expect(enviados).toHaveLength(1); // o resumo saiu quando ficou completo
    await q(`update robo_carrinho set resumo_versao = null where tenant_id = $1 and status = 'aberto'`, [l.t]); // como se não tivesse saído
    const r: any = await robo.registrar(c, {});
    expect(r).toMatchObject({ ok: false, motivo: 'conferir' });
    expect(enviados).toHaveLength(2);
    expect(await q(`select count(*)::int as n from pedido_externo where tenant_id = $1`, [l.t])).toEqual([{ n: 0 }]);
    // pela Evolution o resumo vem em menu numerado: o "1" digitado confirma
    expect(await l.responder('1', 'text')).toBe(true);
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: true });
  });

  it('quem deixou 3 retiradas sem buscar (migs 629 e 630): pelo WhatsApp, na loja que ligou o ajuste, só no Pix, com o motivo; de fábrica, só a entrega', async () => {
    const l = await loja();
    await q(`update cardapio_config set retirada_bloqueia = true, retirada_bloqueado_paga_antes = true where tenant_id = $1`, [l.t]);
    for (let i = 0; i < 3; i++)
      await q(`insert into retirada_nao_buscada (id, tenant_id, unidade_id, telefone_chave, canal) values ($1,$2,$3,$4,'cardapio')`, [randomUUID(), l.t, l.u, CELULAR.slice(2)]);
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 4 });
    await robo.mexerNosItens(c, { acao: 'fechar' });
    let r: any = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r)).toContain('não foram buscados'); // a IA sabe o porquê antes de perguntar o pagamento
    await robo.definirNome(c, { nome: 'Caio' });
    r = await robo.definirPagamento(c, { forma: 'Dinheiro', semTroco: true });
    expect(r).toMatchObject({ ok: false, motivo: 'forma', mensagem: expect.stringContaining('Pix') });
    expect(JSON.stringify(r.formas)).not.toMatch(/dinheiro|cart/i);
    r = await robo.definirPagamento(c, { forma: 'pix' });
    expect(r.ok).toBe(true);
    expect(await l.responder('Pode registrar')).toBe(true);
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: true });
    expect(await q(`select tipo, status_pagamento from pedido_externo where tenant_id = $1`, [l.t])).toEqual([{ tipo: 'retirada', status_pagamento: 'aprovado' }]);

    await q(`update cardapio_config set retirada_bloqueado_paga_antes = default where tenant_id = $1`, [l.t]);
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 5 });
    r = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r).toMatchObject({ ok: false, motivo: 'retirada_indisponivel', mensagem: expect.stringContaining('pedir para entregar') });
    r = await robo.definirEntrega(c, { tipo: 'entrega', rua: 'Rua A', numero: '10', bairro: 'centro' });
    expect(r.ok).toBe(true);
  });

  it('a confirmação vale para o resumo que o cliente viu: mudou o pedido depois do "sim", o sim antigo não registra (mig 431)', async () => {
    const l = await loja();
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 4 });
    await robo.mexerNosItens(c, { acao: 'fechar' });
    await robo.definirEntrega(c, { tipo: 'retirada' });
    await robo.definirNome(c, { nome: 'Caio' });
    await robo.definirPagamento(c, { forma: 'Cartão na retirada' });
    // o "sim" ANTES do resumo (a resposta a outra pergunta) não vale: o resumo desta versão ainda não tinha saído
    await q(`update robo_carrinho set resumo_versao = null where tenant_id = $1 and status = 'aberto'`, [l.t]);
    expect(await l.responder('sim', 'text')).toBe(false);
    await q(`update robo_carrinho set resumo_versao = versao where tenant_id = $1 and status = 'aberto'`, [l.t]);
    // o cliente confirma, e logo depois corrige a quantidade ("na verdade, duas"): a versão sobe e o Regem manda o resumo novo
    expect(await l.responder('Sim, pode registrar por favor', 'text')).toBe(true);
    const antes = enviados.length;
    const r: any = await robo.mexerNosItens(c, { acao: 'alterar', linha: 1, quantidade: 2 });
    expect(r.pedido.itens[0]).toMatchObject({ quantidade: 2 });
    expect(enviados.length).toBe(antes + 1); // o resumo novo
    const [car] = await q(`select versao, resumo_versao, confirmado_versao from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]);
    expect(car.resumo_versao).toBe(car.versao);
    expect(car.confirmado_versao).toBeNull(); // o resumo novo zerou a confirmação
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: false, motivo: 'confirmar' });
    expect(await q(`select count(*)::int as n from pedido_externo where tenant_id = $1`, [l.t])).toEqual([{ n: 0 }]);
    // o "sim" ao resumo NOVO registra — com a quantidade nova
    expect(await l.responder('isso mesmo', 'text')).toBe(true);
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: true });
    const [ped] = await q(`select itens from pedido_externo where tenant_id = $1`, [l.t]);
    expect(ped.itens[0]).toMatchObject({ quantidade: 2 });
  });

  // ── PEDIDO IGUAL EM ATÉ 30 MIN (mig 360/361; pedido do dono, 03/11/2026 — decisão 1) ──
  const recusaDe = async (p: Promise<any>) => {
    try {
      await p;
      return null;
    } catch (e: any) {
      return { status: e?.getStatus?.(), corpo: e?.getResponse?.() } as { status: number; corpo: any };
    }
  };

  it('pedido IGUAL (cardápio): recusa com a pergunta (409) — os dados do outro só com prova (V79); o "sim" grava sem marca', async () => {
    const l = await loja();
    const [{ id: coca }] = await q(`select id from produto where tenant_id = $1 and nome = 'Coca lata'`, [l.t]);
    const pedir = (o: any = {}) =>
      cardapio.receberPedido(l.token, {
        clientRef: `ref-${randomUUID()}`,
        cliente: 'Marina',
        telefone: '21976543210',
        tipo: 'retirada',
        formaPagamento: 'entrega',
        itens: [{ produtoId: coca, quantidade: 4 }],
        ...o,
      }) as Promise<any>;
    const r1 = await pedir();
    expect(r1.pedidoId).toBeTruthy();
    // o mesmo pedido de novo, só com o telefone digitado: a pergunta, sem nada do outro pedido
    const semProva = await recusaDe(pedir());
    expect(semProva).toMatchObject({ status: 409, corpo: { code: 'PEDIDO_REPETIDO', details: { minutos: 30 } } });
    expect(semProva!.corpo.details.numero).toBeUndefined();
    expect(semProva!.corpo.message).not.toMatch(/\d\d:\d\d|nº/);
    // com a prova (o link de Sua conta): o número que o cliente recebeu, a hora e a situação
    const [{ cliente_id }] = await q(`select cliente_id from pedido_externo where id = $1`, [r1.pedidoId]);
    const comProva = await recusaDe(pedir({ clienteToken: assinarCliente(cliente_id, l.t) }));
    expect(comProva!.corpo.details).toMatchObject({ numero: r1.displayId, hora: expect.stringMatching(/^\d\d:\d\d$/), situacao: expect.any(String) });
    expect(comProva!.corpo.message).toContain(`nº ${r1.displayId}`);
    // nada foi gravado nas recusas (nem a senha andou para um pedido que não existe)
    expect(await q(`select count(*)::int as n from pedido_externo where tenant_id = $1`, [l.t])).toEqual([{ n: 1 }]);
    // "true" em texto não confirma (V15); o "sim" de verdade grava — e SEM a marca (o cliente já respondeu)
    expect((await recusaDe(pedir({ confirmarRepetido: 'true' })))?.status).toBe(409);
    const r2 = await pedir({ confirmarRepetido: true });
    expect(r2.pedidoId).toBeTruthy();
    expect((await q(`select repetido_de from pedido_externo where id = $1`, [r2.pedidoId]))[0].repetido_de).toBeNull();
    // outra quantidade não é igual; o número escrito de outro jeito (+55, sem o 9) é o MESMO cliente
    expect((await pedir({ itens: [{ produtoId: coca, quantidade: 5 }] })).pedidoId).toBeTruthy();
    expect((await recusaDe(pedir({ telefone: '+55 (21) 97654-3210' })))?.corpo?.code).toBe('PEDIDO_REPETIDO');
    // com o ajuste desligado, nada pergunta
    await q(`update cardapio_config set pedido_repetido_ativo = false where tenant_id = $1`, [l.t]);
    expect((await pedir()).pedidoId).toBeTruthy();
  });

  it('a ciência no pedido: enviar pelo cardápio grava a frase que a tela mostrou; pelo WhatsApp, a frase vai no resumo só de quem não a recebeu', async () => {
    const regra = process.env.PERFIL_SO_COM_AVISO;
    process.env.PERFIL_SO_COM_AVISO = '1';
    try {
      const l = await loja();
      const avisos = (tel: string) =>
        q(
          `select a.versao, a.texto, a.resposta, a.origem from cliente_aviso_perfil a join cliente c on c.id = a.cliente_id
            where a.tenant_id = $1 and c.telefone = $2 order by a.em`,
          [l.t, tel],
        );
      const [{ id: coca }] = await q(`select id from produto where tenant_id = $1 and nome = 'Coca lata'`, [l.t]);
      let n = 3;
      const pedir = (telefone: string, ciencia?: unknown) =>
        cardapio.receberPedido(l.token, {
          clientRef: `ref-${randomUUID()}`, cliente: 'Marina', telefone, tipo: 'retirada', formaPagamento: 'entrega', ciencia,
          itens: [{ produtoId: coca, quantidade: ++n }],
        }) as Promise<any>;
      // O módulo "Perfil do cliente" desligado: o cardápio não diz nada, e nada se grava.
      expect(((await cardapio.menu(l.token)) as any).loja.ciencia).toBeNull();
      expect((await pedir('21976543210', CIENCIA_NO_CARDAPIO.versao)).pedidoId).toBeTruthy();
      expect(await avisos('21976543210')).toEqual([]);

      await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, null, 'perfil_cliente', true)`, [l.t]);
      expect(((await cardapio.menu(l.token)) as any).loja.ciencia).toEqual(CIENCIA_NO_CARDAPIO);
      // A página antiga (sem a frase) e uma versão inventada: o pedido entra, e nada se grava.
      await pedir('21976543210');
      await pedir('21976543210', '2099-01-01-pedido');
      expect(await avisos('21976543210')).toEqual([]);
      // A frase que o servidor mostra hoje: grava com o texto DELE; o segundo pedido não repete a linha.
      await pedir('21976543210', CIENCIA_NO_CARDAPIO.versao);
      await pedir('21976543210', CIENCIA_NO_CARDAPIO.versao);
      expect(await avisos('21976543210')).toEqual([
        { versao: CIENCIA_NO_CARDAPIO.versao, texto: PROVA_DO_CARDAPIO, resposta: 'continuou', origem: 'cardapio_pedido' },
      ]);

      // Pelo atendente: o número novo recebe a frase no resumo, e o registro grava.
      const pelaConversa = async (tel: string, quantidade: number) => {
        enviados.length = 0;
        const c = await l.ctx(tel);
        await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade });
        await robo.mexerNosItens(c, { acao: 'fechar' });
        await robo.definirEntrega(c, { tipo: 'retirada' });
        await robo.definirNome(c, { nome: 'Caio' });
        await robo.definirPagamento(c, { forma: 'Cartão na retirada' });
        const resumo = enviados.map((e) => e.texto).join('\n');
        expect(resumo).toContain('Confere o seu pedido');
        expect(await l.responder('1', 'text', tel)).toBe(true);
        expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: true });
        return resumo;
      };
      expect(await pelaConversa(CELULAR, 4)).toContain(CIENCIA_NA_CONVERSA.texto);
      const [{ telefone }] = await q(`select telefone from cliente where tenant_id = $1 and telefone <> '21976543210'`, [l.t]);
      expect(await avisos(telefone)).toEqual([{ ...CIENCIA_NA_CONVERSA, resposta: 'continuou', origem: 'whatsapp' }]);
      // Já recebeu (aqui ou pelo cardápio): o resumo seguinte vem sem a frase.
      expect(await pelaConversa(CELULAR, 7)).not.toContain('fica ciente');
      expect(await pelaConversa('21976543210', 9)).not.toContain('fica ciente');
      expect((await avisos('21976543210')).length).toBe(1);
      // Quem só leu o aviso de novembro (sem falar das ofertas) recebe a frase nova.
      await q(`update cliente_aviso_perfil set versao = '2026-11-22' where tenant_id = $1 and origem = 'whatsapp'`, [l.t]);
      expect(await pelaConversa(CELULAR, 11)).toContain(CIENCIA_NA_CONVERSA.texto);
      expect((await avisos(telefone)).map((a: any) => a.versao)).toEqual(['2026-11-22', CIENCIA_NA_CONVERSA.versao]);
    } finally {
      if (regra === undefined) delete process.env.PERFIL_SO_COM_AVISO;
      else process.env.PERFIL_SO_COM_AVISO = regra;
    }
  });

  it('pedido IGUAL (robô): o resumo pergunta se são dois; o "Sim" registra; o igual que chega DEPOIS do resumo é perguntado no registrar', async () => {
    const l = await loja();
    const c = await l.ctx();
    const montar = async () => {
      await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 4 });
      await robo.mexerNosItens(c, { acao: 'fechar' });
      await robo.definirEntrega(c, { tipo: 'retirada' });
      await robo.definirNome(c, { nome: 'Caio' });
      await robo.definirPagamento(c, { forma: 'Cartão na retirada' });
    };
    const ultimo = () => enviados[enviados.length - 1].texto;
    const pedidos = async () => (await q(`select count(*)::int as n from pedido_externo where tenant_id = $1`, [l.t]))[0].n;
    // o primeiro: o resumo de sempre
    await montar();
    expect(ultimo()).not.toContain('pedido igual');
    expect(ultimo()).toContain('Pode registrar');
    expect(await l.responder('Pode registrar')).toBe(true);
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: true });
    // o mesmo pedido de novo: o resumo vem com o aviso e os botões do pedido igual, e a versão fica marcada
    await montar();
    expect(ultimo()).toContain('Você já fez um pedido igual hoje');
    expect(ultimo()).toContain('Sim, quero os dois');
    expect(ultimo()).toContain('Não, foi repetido');
    expect(ultimo()).not.toContain('Pode registrar');
    const [car] = await q(`select versao, resumo_versao, repetido_versao from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]);
    expect(car.repetido_versao).toBe(car.versao);
    const visao: any = await robo.ver(c);
    expect(visao.pedido.proximo.opcoes).toEqual(['Sim, quero os dois', 'Não, foi repetido', 'Quero mudar algo']);
    expect(visao.pedido.proximo.comoResponder).toContain('cancelar_pedido');
    // "Sim, quero os dois" → registrar_pedido: o segundo entra
    expect(await l.responder('Sim, quero os dois')).toBe(true);
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: true });
    expect(await pedidos()).toBe(2);
    // um igual que aparece DEPOIS do resumo (a pergunta não foi desta versão): o registrar pergunta agora e não grava
    await montar();
    await q(`update robo_carrinho set repetido_versao = null where tenant_id = $1 and status = 'aberto'`, [l.t]);
    expect(await l.responder('Pode registrar')).toBe(true); // o cliente confirmou o resumo de antes do aviso
    const n0 = enviados.length;
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: false, motivo: 'repetido' });
    expect(enviados.length).toBe(n0 + 1);
    expect(ultimo()).toContain('Você já fez um pedido igual hoje');
    expect(await pedidos()).toBe(2);
    // o "Pode registrar" de ANTES do aviso não vale para o segundo pedido (mig 431): o reenvio zerou a confirmação — antes,
    // a IA podia registrar o segundo sem o cliente escolher "Sim, quero os dois"
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: false, motivo: 'confirmar' });
    expect(await pedidos()).toBe(2);
    expect(await l.responder('Sim, quero os dois')).toBe(true);
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: true }); // o "Sim" desta versão
    expect(await pedidos()).toBe(3);
  });

  it('o último endereço usado vem primeiro, com os outros e o "Cadastrar novo"; pedido mínimo; retirada com cartão', async () => {
    const l = await loja();
    const c = await l.ctx();
    const [cli] = await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Bruno','21987654321') returning id`, [l.t]);
    const bairro = (await q(`select id from cardapio_bairro where tenant_id = $1`, [l.t]))[0].id;
    await q(
      `insert into cliente_endereco (tenant_id, cliente_id, logradouro, numero, bairro, bairro_id, complemento, principal) values ($1,$2,'Rua B','20','Centro',$3,'apto 101',true)`,
      [l.t, cli.id, bairro],
    );
    await q(
      `insert into cliente_endereco (tenant_id, cliente_id, logradouro, numero, bairro, bairro_id, referencia, principal) values ($1,$2,'Rua C','30','Centro',$3,'casa azul',false)`,
      [l.t, cli.id, bairro],
    );
    // O último pedido de entrega foi na Rua C (a 2ª da lista: a principal é a Rua B).
    await q(
      `insert into pedido_externo (tenant_id, canal, display_id, cliente_id, cliente_nome, tipo, endereco_rua, endereco_numero, itens, total, status)
       values ($1,'cardapio','1',$2,'Bruno','entrega','Rua C','30','[]'::jsonb,10,'concluido')`,
      [l.t, cli.id],
    );
    let r: any = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata' });
    // Bebida não pede adicional nem observação; e já tem bebida: nada a sugerir nesta loja. B10 da 15ª rodada (.f72): com a entrega
    // abaixo do mínimo, o "mais alguma coisa?" oferece o item que completa o valor (o mesmo do `minimoDaEntrega` abaixo).
    expect(r.pedido.proximo).toMatchObject({ campo: 'mais_algo', opcoes: ['X-Bacon — R$ 25,90', 'Não, só isso'] });
    expect(r.pedido.proximo.pergunta).toContain('faltam R$ 14,00 do pedido mínimo (a retirada não tem mínimo)');
    // B10 da 14ª rodada (.f70): abaixo do mínimo da entrega já na primeira anotação, com o item que completa o valor — sem porção nem
    // sobremesa nesta loja, o mais barato que cobre os R$ 14,00 (o X-Bacon; a Coca não cobre) — e a retirada sem mínimo.
    expect(r.pedido.minimoDaEntrega).toEqual({
      pedidoMinimo: 'R$ 20,00',
      faltam: 'R$ 14,00',
      completa: 'X-Bacon — R$ 25,90 (o pedido fica R$ 31,90)',
      retiradaSemMinimo: true,
      comoDizer: expect.stringContaining('o que ele recusou não volta'), // ERR-2209
    });
    r = await robo.mexerNosItens(c, { acao: 'fechar' });
    expect(r.pedido.proximo).toMatchObject({ campo: 'endereco', opcoes: ['Sim, nesse', 'Outro endereço', 'Retirar na loja'] });
    expect(r.pedido.proximo.pergunta).toContain('Rua C, 30');
    expect(r.pedido.proximo.comoResponder).toContain('endereco = 2');
    expect(r.pedido.enderecosParaEscolher).toEqual([
      'Endereço 1 — Rua B, 20 · Centro · ref: apto 101',
      'Endereço 2 — Rua C, 30 · Centro · ref: casa azul',
      'Cadastrar novo endereço',
    ]);
    r = await robo.definirEntrega(c, { tipo: 'entrega', endereco: 2 });
    expect(r.pedido.entrega).toMatchObject({ endereco: 'Rua C, 30 · Centro · ref: casa azul', taxa: 'R$ 5,00' });
    expect(r.pedido.nome).toBe('Bruno'); // do cadastro
    expect(r.pedido.falta.map((f: any) => f.campo)).toEqual(['minimo', 'pagamento']);
    expect(r.pedido.falta[0].pergunta).toBe(
      'O pedido mínimo para entrega é R$ 20,00 em itens (faltam R$ 14,00). Sugira este item, que completa o valor, uma vez só: X-Bacon — R$ 25,90 (o pedido fica R$ 31,90). ' +
        'Se ele já recusou este item na conversa, não ofereça de novo: diga só que sem o mínimo a entrega não sai e ofereça a retirada na loja, que não tem mínimo, ou deixar para depois.',
    );
    r = await robo.definirEntrega(c, { tipo: 'retirada' });
    // Na retirada não há mínimo: o campo some.
    expect(r.pedido.minimoDaEntrega).toBeUndefined();
    r = await robo.definirPagamento(c, { forma: 'cartão' });
    expect(r.pedido).toMatchObject({ entrega: { tipo: 'retirada' }, falta: [], podeRegistrar: true, pagamento: { forma: 'Cartão na retirada (maquininha)', troco: null } });
    expect((await robo.definirEntrega(c, { tipo: 'entrega', endereco: 7 })) as any).toMatchObject({ ok: false, motivo: 'endereco' });
  });

  // Bloco 1 do plano de 31/10/2026 (pedido do dono): "no primeiro contato, verificar se o cliente já está no sistema e os
  // últimos pedidos para indicar repetir"; o upsell antes de confirmar (a troca pelo trio; o que o cliente costuma pedir).
  it('Bloco 1: o cliente conhecido repete o último pedido; o lanche sozinho oferece o trio; a sugestão pelo histórico', async () => {
    const l = await loja();
    const c = await l.ctx();
    const [cli] = await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Carla','21987654321') returning id`, [l.t]);
    const menu: any = await (robo as any).cardapio.menu(l.token);
    const xb = menu.produtos.find((p: any) => p.nome === 'X-Bacon');
    const bacon = xb.grupos.flatMap((g: any) => g.opcoes).find((o: any) => o.nome === 'Bacon extra');
    const coca = menu.produtos.find((p: any) => p.nome === 'Coca lata');
    const [guarana] = await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque, disponivel_cardapio)
       values ($1,'Guaraná lata',$2,5.5,false,false,true) returning id`,
      [l.t, coca.categoriaId],
    );
    await q(
      `insert into pedido_externo (tenant_id, canal, display_id, cliente_id, cliente_nome, tipo, itens, total, status, criado_em)
       values ($1,'cardapio','7',$2,'Carla','retirada',$3::jsonb,63.3,'concluido', now() - interval '2 days')`,
      [l.t, cli.id, JSON.stringify([
        { produtoId: xb.id, opcaoIds: [bacon.id], quantidade: 2, descricao: 'X-Bacon' },
        { produtoId: guarana.id, opcaoIds: [], quantidade: 1, descricao: 'Guaraná lata' },
      ])],
    );
    let v: any = await robo.ver(c);
    expect(v.emCurso).toBe(false);
    expect(v.ultimoPedido).toMatchObject({ numero: '7', itens: ['2x X-Bacon', '1x Guaraná lata'], comoRepetir: 'mexer_no_pedido com acao = repetir' });
    // Teste do dono (19/11): a data vai junto, sempre; sem cancelado depois, não fala de "chegou a sair".
    const quando = v.ultimoPedido.quando as string;
    expect(quando).toMatch(/^\d{2}\/\d{2}$/);
    expect(v.ultimoPedido.comoFalar).toContain(`O seu último pedido, de ${quando}, foi 2x X-Bacon, 1x Guaraná lata.`);
    expect(v.ultimoPedido.canceladosDepois).toBeUndefined();
    // Dois pedidos MAIS NOVOS cancelados (e um cancelado mais velho, que não conta): o último que saiu continua o nº 7, agora
    // como "o último que chegou a sair".
    for (const [n, quandoSql] of [['8', '1 day'], ['9', '2 hours'], ['6', '5 days']])
      await q(
        `insert into pedido_externo (tenant_id, canal, display_id, cliente_id, cliente_nome, tipo, itens, total, status, criado_em)
         values ($1,'cardapio',$2,$3,'Carla','retirada','[]'::jsonb,10,'cancelado', now() - $4::interval)`,
        [l.t, n, cli.id, quandoSql],
      );
    v = await robo.ver(c);
    expect(v.ultimoPedido).toMatchObject({ numero: '7', canceladosDepois: 2 });
    expect(v.ultimoPedido.comoFalar).toContain(`O último pedido seu que chegou a sair, de ${quando}, foi 2x X-Bacon, 1x Guaraná lata.`);

    // Repetir é pedir igual: os itens com o adicional, sem a pergunta dos extras; o "mais alguma coisa?" vem com o trio.
    let r: any = await robo.mexerNosItens(c, { acao: 'repetir' });
    expect(r.ok).toBe(true);
    expect(r.pedido.itens.map((i: any) => [i.linha, i.quantidade, i.item])).toEqual([
      [1, 2, 'X-Bacon (Bacon extra)'],
      [2, 1, 'Guaraná lata'],
    ]);
    expect(r.pedido.proximo).toMatchObject({ campo: 'mais_algo', opcoes: ['Trocar pelo Trio X-Bacon — +R$ 9,00', 'Não, só isso'] });
    expect(r.pedido.proximo.comoResponder).toContain('acao = trocar_pelo_trio e linha = 1');
    // Com o pedido em montagem: continuar — não oferece repetir de novo.
    v = await robo.ver(c);
    expect(v).toMatchObject({ emCurso: true });
    expect(v.ultimoPedido).toBeUndefined();

    // A troca pelo trio: o item vira o trio (mesma quantidade); o adicional que o trio não tem sai; o refri é perguntado.
    r = await robo.mexerNosItens(c, { acao: 'trocar_pelo_trio', linha: 1 });
    expect(r.pedido.itens[0]).toMatchObject({ linha: 1, quantidade: 2, item: 'Trio X-Bacon' });
    expect(r.pedido.proximo).toMatchObject({ campo: 'linha 1', opcoes: ['Coca-Cola', 'Guaraná'] });
    // ERR-2036: o adicional que saiu com a troca vai no aviso — antes ele sumia calado do pedido.
    expect(r.aviso).toBe('Avise o cliente: o Trio X-Bacon não tem Bacon extra — com a troca, saiu do item.');

    // Outro pedido da mesma cliente (sem bebida): a sugestão traz primeiro a bebida que ela costuma pedir.
    await robo.cancelar(c);
    r = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'x-bacon', adicionais: 'bacon' });
    expect(r.pedido.proximo).toMatchObject({
      campo: 'mais_algo',
      opcoes: ['Trocar pelo Trio X-Bacon — +R$ 9,00', 'Guaraná lata — R$ 5,50', 'Coca lata — R$ 6,00', 'Não, só isso'],
    });
  });

  // Item 5 do plano das leituras do Mister (o "pode" do dono, 27/11/2026): "tem promoção? tem cupom?" — os cupons que ESTE
  // cliente pode usar agora, pelo mesmo filtro da sugestão do fechamento do cardápio (`cuponsDisponiveis`).
  it('as promoções do cliente da conversa: o cupom aberto aparece com o desconto e o mínimo; o desligado e o vencido não', async () => {
    const l = await loja();
    const c = await l.ctx();
    await q(`insert into cupom (tenant_id, codigo, tipo, valor, minimo, teto_desconto, ativo) values ($1,'ABERTO','percentual',10,30,15,true)`, [l.t]);
    await q(`insert into cupom (tenant_id, codigo, tipo, valor, ativo) values ($1,'DESLIGADO','valor',5,false)`, [l.t]);
    await q(`insert into cupom (tenant_id, codigo, tipo, valor, ativo, validade) values ($1,'VENCIDO','valor',5,true, current_date - 3)`, [l.t]);
    const r: any = await robo.promocoes(c);
    // A condição escrita (A7 da 5ª rodada, 03/12/2026): a lista já vem conferida para o cliente da conversa.
    expect(r.cupons).toEqual([
      { codigo: 'ABERTO', desconto: '10% de desconto (até R$ 15,00)', pedidoMinimo: 'R$ 30,00', condicao: 'vale para este cliente em pedido a partir de R$ 30,00' },
    ]);
    expect(r.fidelidade).toEqual([]); // a loja sem fidelidade ligada
    expect(r.comoResponder).toContain('Liste o que veio');
  });

  // Os dias especiais (H1, mig 512; protótipo aprovado em 27/11/2026): o dia fechado HOJE fecha o cardápio e o robô pela
  // MESMA regra; o cadastro recusa o dia que se cruza; editar e excluir valem na hora; tudo vai à auditoria.
  it('dias especiais: hoje fechado fecha o cardápio e o robô; o dia que se cruza é recusado; editar e excluir valem na hora', async () => {
    const l = await loja();
    const c = await l.ctx();
    const hoje = agoraEmSaoPaulo().dia;
    const dias = new DiasEspeciaisService(db, new AuditoriaService(db));
    const quem: any = { tenantId: l.t, colaboradorId: null, categoria: 'presidente' };
    expect(((await cardapio.menu(l.token)) as any).abertaAgora).toBe(true); // sem horário cadastrado: o dia inteiro

    const criado: any = await dias.criar(quem, l.u, { data: hoje, nome: 'Natal de teste', funcionamento: 'fechada' });
    let menu: any = await cardapio.menu(l.token);
    expect(menu.abertaAgora).toBe(false);
    expect(menu.abertoPorTipo).toEqual({ entrega: false, retirada: false, local: false });
    expect(menu.diasEspeciais.hoje).toEqual({ nome: 'Natal de teste', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'todos' });
    expect(menu.diasEspeciais.proximos.map((p: any) => p.nome)).toEqual(['Natal de teste']);
    // o robô recusa a retirada pela mesma regra (a recusa traz o pedido como está)
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'Coca lata', quantidade: 1 });
    expect((await robo.definirEntrega(c, { tipo: 'retirada' })) as any).toMatchObject({ ok: false, motivo: 'fechado' });

    // o mesmo dia de novo: recusado (409), com o nome do que já existe
    await expect(dias.criar(quem, l.u, { data: hoje, nome: 'Outro', funcionamento: 'fechada' })).rejects.toThrow(/Já há um dia especial em .*\(Natal de teste\)/);
    const lista: any = await dias.listar(l.t, l.u);
    expect(lista.contagem).toEqual({ proximos: 1, passados: 0 });
    expect(lista.itens[0]).toMatchObject({ id: criado.id, nome: 'Natal de teste', funcionamento: 'fechada', agendados: 0, avisoAntes: true });

    // outro horário que cobre o dia inteiro: aberto de novo; excluir: o horário da semana (aqui, o dia inteiro)
    await dias.editar(quem, criado.id, { data: hoje, nome: 'Natal de teste', funcionamento: 'horario', abre: '00:00', fecha: '23:59' });
    menu = await cardapio.menu(l.token);
    expect(menu.abertoPorTipo.retirada).toBe(true);
    expect(menu.fechaAs).toEqual({ entrega: '23:59', retirada: '23:59' });
    // só a entrega fechada (ERR-1981): a retirada segue aberta, e o cardápio diz a que horário o dia vale
    await dias.editar(quem, criado.id, { funcionamento: 'fechada', conjunto: 'entrega' });
    menu = await cardapio.menu(l.token);
    expect(menu.tipos).toMatchObject({ delivery: true, retirada: true });
    expect(menu.abertoPorTipo).toMatchObject({ entrega: false, retirada: true });
    expect(menu.diasEspeciais.hoje).toEqual({ nome: 'Natal de teste', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'entrega' });
    // a mesma loja sem retirada: o dia da entrega é o da loja toda
    await q(`update cardapio_config set tipo_retirada = false, tipo_local = false where tenant_id = $1`, [l.t]);
    expect(((await cardapio.menu(l.token)) as any).diasEspeciais.hoje).toMatchObject({ conjunto: 'todos' });
    await q(`update cardapio_config set tipo_retirada = true where tenant_id = $1`, [l.t]);
    await dias.excluir(quem, criado.id);
    expect(((await cardapio.menu(l.token)) as any).diasEspeciais).toEqual({ hoje: null, aviso: null, proximos: [] });
    expect((await robo.definirEntrega(c, { tipo: 'retirada' })) as any).toMatchObject({ ok: true });
    const acoes = (await q(`select acao from audit_log where tenant_id = $1 and entidade_tipo = 'horario_especial' order by seq`, [l.t])).map((x: any) => x.acao);
    expect(acoes).toEqual(['dia_especial_criado', 'dia_especial_alterado', 'dia_especial_alterado', 'dia_especial_excluido']);
  });

  // 26/12/2026, o dono: "horário normal ele tinha que entender que é o que já está cadastrado na data. Não dá para cadastrar uma
  // hora para delivery e uma para retirada pela caixa". Um dia só na tela; o cardápio lê a hora de cada um.
  it('dias especiais: uma hora para o delivery e outra para a retirada na mesma caixa; o horário normal é o cadastrado de cada um', async () => {
    const l = await loja();
    const hoje = agoraEmSaoPaulo().dia;
    const dias = new DiasEspeciaisService(db, new AuditoriaService(db));
    const quem: any = { tenantId: l.t, colaboradorId: null, categoria: 'presidente' };
    const todoDia = (fecha: string) => JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((d) => ({ dia: d, abre: '00:00', fecha, ativo: true })));
    await q(`update cardapio_config set horarios = $2::jsonb, horarios_retirada = $3::jsonb, horario_unico = false where tenant_id = $1`, [l.t, todoDia('23:56'), todoDia('23:57')]);
    const fechaAs = async () => ((await cardapio.menu(l.token)) as any).fechaAs;
    const noBanco = async () =>
      (await q(`select conjunto, fecha, nome, feriado_chave from horario_especial where tenant_id = $1 and deleted_at is null order by conjunto`, [l.t])).map((x: any) => [x.conjunto, x.fecha, x.nome, x.feriado_chave].join(' '));
    const daLista = async () => {
      const r: any = await dias.listar(l.t, l.u);
      return { proximos: r.contagem.proximos, itens: r.itens.map((x: any) => ({ id: x.id, conjunto: x.conjunto, fecha: x.fecha, retirada: x.retirada })) };
    };

    // "Horário normal": o que já está cadastrado para o dia, o do delivery e o da retirada
    const criado: any = await dias.criar(quem, l.u, { data: hoje, nome: 'Festa de teste', funcionamento: 'normal', feriadoChave: 'festa' });
    expect(await fechaAs()).toEqual({ entrega: '23:56', retirada: '23:57' });

    // Uma hora para cada: duas linhas no banco, um dia na lista, e o cardápio com a de cada um
    const horas = { funcionamento: 'horario', abre: '00:00', fecha: '23:58', abreRetirada: '00:00', fechaRetirada: '23:59' };
    await dias.editar(quem, criado.id, horas);
    expect(await noBanco()).toEqual(['entrega 23:58 Festa de teste festa', 'retirada 23:59 Festa de teste festa']);
    expect(await daLista()).toEqual({ proximos: 1, itens: [{ id: criado.id, conjunto: 'todos', fecha: '23:58', retirada: { abre: '00:00', fecha: '23:59' } }] });
    expect(await fechaAs()).toEqual({ entrega: '23:58', retirada: '23:59' });
    expect(((await cardapio.menu(l.token)) as any).diasEspeciais.hoje).toMatchObject({ conjunto: 'entrega', fecha: '23:58', retirada: { fecha: '23:59' } });

    // Mudar só o nome (o Mister) muda o dia todo; outro dia na mesma data continua recusado
    await dias.editar(quem, criado.id, { nome: 'Festa da rua' });
    expect(await noBanco()).toEqual(['entrega 23:58 Festa da rua festa', 'retirada 23:59 Festa da rua festa']);
    await expect(dias.criar(quem, l.u, { data: hoje, nome: 'Outro', funcionamento: 'fechada', conjunto: 'retirada' })).rejects.toThrow(/Já há um dia especial/);

    // As duas iguais voltam a ser um horário só; "só o delivery" deixa a retirada no de sempre
    await dias.editar(quem, criado.id, { ...horas, fechaRetirada: '23:58' });
    expect(await noBanco()).toEqual(['todos 23:58 Festa da rua festa']);
    await dias.editar(quem, criado.id, horas);
    await dias.editar(quem, criado.id, { funcionamento: 'horario', conjunto: 'entrega', abreRetirada: null, fechaRetirada: null });
    expect(await noBanco()).toEqual(['entrega 23:58 Festa da rua festa']);
    expect(await fechaAs()).toEqual({ entrega: '23:58', retirada: '23:57' });

    // Excluir o dia tira os dois
    await dias.editar(quem, criado.id, { ...horas, conjunto: 'todos' });
    expect(await noBanco()).toHaveLength(2);
    await dias.excluir(quem, criado.id);
    expect(await noBanco()).toEqual([]);
    expect(await fechaAs()).toEqual({ entrega: '23:56', retirada: '23:57' });
    const novo: any = await dias.criar(quem, l.u, { data: hoje, nome: 'Nova', ...horas });
    expect(await daLista()).toMatchObject({ proximos: 1, itens: [{ id: novo.id, retirada: { fecha: '23:59' } }] });
  });

  // H2b: o Mister (C4) muda o dia especial mandando só o que muda — o serviço mantém o resto (V16): o período, a pausa, o
  // aviso, o "vale para" e o feriado ligado não voltam ao padrão.
  it('dias especiais: mudar só o nome ou só a hora mantém o resto; virar "outro horário" sem as horas é recusado', async () => {
    const l = await loja();
    const hoje = agoraEmSaoPaulo().dia;
    const dia = (n: number) => q(`select to_char($1::date + $2::int, 'YYYY-MM-DD') as d`, [hoje, n]).then((r) => r[0].d as string);
    const [d10, d12] = [await dia(10), await dia(12)];
    const dias = new DiasEspeciaisService(db, new AuditoriaService(db));
    const quem: any = { tenantId: l.t, colaboradorId: null, categoria: 'presidente' };
    const criado: any = await dias.criar(quem, l.u, {
      data: d10, dataFim: d12, nome: 'Reforma de teste', funcionamento: 'fechada', conjunto: 'entrega', avisoAntes: false, pausarCanais: false, feriadoChave: 'escala:teste',
    });
    const linha = async () =>
      (await q(`select to_char(data_fim, 'YYYY-MM-DD') as fim, nome, funcionamento, abre, fecha, conjunto, aviso_antes, pausar_canais, feriado_chave from horario_especial where id = $1`, [criado.id]))[0];
    await dias.editar(quem, criado.id, { nome: 'Reforma da cozinha de teste' });
    expect(await linha()).toEqual({ fim: d12, nome: 'Reforma da cozinha de teste', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'entrega', aviso_antes: false, pausar_canais: false, feriado_chave: 'escala:teste' });
    // virar "outro horário" sem as horas: recusado (nada muda)
    await expect(dias.editar(quem, criado.id, { funcionamento: 'horario' })).rejects.toThrow(/hora em que abre/);
    await dias.editar(quem, criado.id, { funcionamento: 'horario', abre: '18:00', fecha: '21:00' });
    // depois, só a hora de fechar: a de abrir fica
    await dias.editar(quem, criado.id, { fecha: '22:00' });
    expect(await linha()).toMatchObject({ fim: d12, funcionamento: 'horario', abre: '18:00', fecha: '22:00', conjunto: 'entrega', aviso_antes: false, pausar_canais: false });
  });

  // H2a: os feriados sem resposta — o da Escala (o de uma pessoa não conta), o do calendário do Marketing (só da nuvem: no
  // banco sem a tabela, `fontes.calendario` é falso), a janela de 10 e de 60 dias, e o que o dia especial já respondeu
  // (o "horário normal" também, decisão 9) não volta.
  it('feriados sem resposta: Escala e calendário na janela; o respondido (até o horário normal) sai; o de uma pessoa não entra', async () => {
    const l = await loja();
    const hoje = agoraEmSaoPaulo().dia;
    const dia = (n: number) => q(`select to_char($1::date + $2::int, 'YYYY-MM-DD') as d`, [hoje, n]).then((r) => r[0].d as string);
    const [d5, d8, d20] = [await dia(5), await dia(8), await dia(20)];
    const dias = new DiasEspeciaisService(db, new AuditoriaService(db));
    const quem: any = { tenantId: l.t, colaboradorId: null, categoria: 'presidente' };
    await q(`insert into dia_especial (tenant_id, unidade_id, data, tipo, nome) values ($1,$2,$3,'feriado','Feriado da Escala de teste')`, [l.t, l.u, d5]);
    await q(`insert into dia_especial (tenant_id, unidade_id, data, tipo, nome) values ($1,null,$2,'feriado','Feriado respondido de teste')`, [l.t, d8]);
    await q(`insert into dia_especial (tenant_id, unidade_id, data, tipo, nome) values ($1,$2,$3,'feriado','Feriado longe de teste')`, [l.t, l.u, d20]);
    const pessoa = (await q(`select id from colaborador where tenant_id = $1 limit 1`, [l.t]))[0]?.id ?? null;
    if (pessoa) await q(`insert into dia_especial (tenant_id, unidade_id, colaborador_id, data, tipo, nome) values ($1,$2,$3,$4,'feriado','Folga de uma pessoa')`, [l.t, l.u, pessoa, d5]);
    await q(`insert into dia_especial (tenant_id, unidade_id, data, tipo, nome) values ($1,$2,$3,'evento','Evento que não é feriado')`, [l.t, l.u, d8]);
    const temCalendario = !!(await q(`select to_regclass('evento_loja') as t`))[0].t;
    if (temCalendario) await q(`insert into evento_loja (tenant_id, unidade_id, nome, tipo, dia) values ($1,$2,'Aniversário da cidade de teste','feriado_municipal',$3)`, [l.t, l.u, await dia(3)]);

    const daLoja = (r: any) => r.itens.filter((f: any) => f.origem === 'escala' || f.origem === 'calendario');
    let r: any = await dias.semResposta(l.t, l.u);
    expect(r.fontes).toEqual({ calendario: temCalendario });
    expect(daLoja(r).map((f: any) => `${f.data} ${f.nome} ${f.origem}`)).toEqual([
      ...(temCalendario ? [`${await dia(3)} Aniversário da cidade de teste calendario`] : []),
      `${d5} Feriado da Escala de teste escala`,
      `${d8} Feriado respondido de teste escala`,
      `${d20} Feriado longe de teste escala`,
    ]);
    expect(daLoja(r)[temCalendario ? 1 : 0]).toMatchObject({ normal: 'o dia inteiro' }); // a loja de teste não tem horário da semana
    // um horário para o delivery e outro para a retirada (ERR-1980): a pergunta diz os dois
    const todoDia = (abre: string, fecha: string) => JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((d) => ({ dia: d, abre, fecha, ativo: true })));
    await q(`update cardapio_config set horarios = $2::jsonb, horarios_retirada = $3::jsonb, horario_unico = false where tenant_id = $1`, [l.t, todoDia('18:00', '23:00'), todoDia('18:00', '01:00')]);
    expect(daLoja(await dias.semResposta(l.t, l.u))[temCalendario ? 1 : 0]).toMatchObject({ normal: '18:00 às 23:00 no delivery e 18:00 às 01:00 na retirada' });
    // a janela da faixa (10 dias) não traz o de 20
    r = await dias.semResposta(l.t, l.u, 10);
    expect(daLoja(r).map((f: any) => f.data)).not.toContain(d20);
    // "Horário normal" no dia 8 responde (decisão 9) — com a chave do feriado gravada
    const d8chave = daLoja(await dias.semResposta(l.t, l.u)).find((f: any) => f.data === d8).chave;
    await dias.criar(quem, l.u, { data: d8, nome: 'Feriado respondido de teste', funcionamento: 'normal', feriadoChave: d8chave });
    r = await dias.semResposta(l.t, l.u);
    expect(daLoja(r).map((f: any) => f.data)).toEqual([...(temCalendario ? [await dia(3)] : []), d5, d20]);
    expect((await q(`select feriado_chave from horario_especial where tenant_id = $1 and data = $2`, [l.t, d8]))[0].feriado_chave).toBe(d8chave);
  });

  // D3 da noite de 22/12/2026 (a recomendada do levantamento): o cliente que já tinha itens quando a loja fechou termina o
  // pedido até 10 min depois — o tipo, o resumo e o registro pela MESMA regra; quem começou depois do fechamento, não; o
  // cardápio online (sem como provar quando o pedido começou) segue recusando.
  it('D3: o pedido que começou antes do fechamento termina até 10 min depois; o que começou depois, não', async () => {
    const l = await loja();
    const c = await l.ctx();
    // A loja fechou há 5 min — o mesmo horário todos os dias, para não depender do dia da semana nem da meia-noite.
    const agora = Date.now();
    const fecha = emSaoPaulo(new Date(agora - 5 * 60_000)).hora;
    const abre = emSaoPaulo(new Date(agora - 3 * 3600_000)).hora;
    const semana = JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre, fecha, ativo: true })));
    await q(`update cardapio_config set horarios = $2::jsonb, horarios_retirada = $2::jsonb where tenant_id = $1`, [l.t, semana]);
    expect(((await cardapio.menu(l.token)) as any).abertoPorTipo.retirada).toBe(false);

    // Começou DEPOIS do fechamento (o item acabou de entrar, com o carimbo de agora): fechou, fechou.
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'Coca lata', quantidade: 1 });
    const [car] = await q(`select itens from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]);
    expect(Date.parse(car.itens[0].em)).toBeGreaterThan(agora - 60_000);
    expect((await robo.definirEntrega(c, { tipo: 'retirada' })) as any).toMatchObject({ ok: false, motivo: 'fechado' });

    // O item entrou há 8 min (antes de fechar): termina — o tipo com o aviso, o resumo sem a trava e o registro.
    await q(`update robo_carrinho set itens = jsonb_set(itens, '{0,em}', to_jsonb($2::text)) where tenant_id = $1 and status = 'aberto'`, [
      l.t,
      new Date(agora - 8 * 60_000).toISOString(),
    ]);
    const r: any = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r).toMatchObject({ ok: true, aviso: expect.stringContaining(`A loja fechou às ${fecha}, mas este pedido começou antes`) });
    await robo.definirNome(c, { nome: 'Ana Maria' });
    // O troco dito pelo cliente (o "sem troco" que a IA marca sozinha não vale — o teste de ponta a ponta).
    const pago: any = await robo.definirPagamento(c, { forma: 'Dinheiro', troco: 'não preciso' });
    expect(pago.pedido).toMatchObject({ falta: [], podeRegistrar: true });
    expect(await l.responder('Pode registrar')).toBe(true); // o resumo foi para conferir: não ficou travado
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: true });
    const [ped] = await q(`select tipo, canal from pedido_externo where tenant_id = $1`, [l.t]);
    expect(ped).toEqual({ tipo: 'retirada', canal: 'cardapio' });

    // O cardápio online, na mesma hora: a regra de sempre (não manda quando os itens entraram).
    await expect(
      cardapio.receberPedido(l.token, { tipo: 'retirada', cliente: 'Cliente', telefone: '21987650000', formaPagamento: 'entrega', itens: [{ produtoId: car.itens[0].produtoId, quantidade: 1 }] } as any),
    ).rejects.toThrow(/fechada no momento/);
  });

  // 02/01/2027: a loja pausou 4 vezes numa noite, e quem estava montando o pedido ouvia "pedidos pausados" no último passo.
  it('a PAUSA no meio do pedido: quem já montava termina em 10 min, com o aviso; quem começou depois, não', async () => {
    const l = await loja();
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'Coca lata', quantidade: 1 });
    const pausar = (haMin: number) =>
      q(
        `insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, pausado_em)
         values (gen_random_uuid(), $1, null, 'cardapio', now() + interval '20 minutes', 'pedidos', now() - make_interval(secs => $2))
         on conflict do nothing`,
        [l.t, haMin * 60],
      );
    const entrou = (haMin: number) =>
      q(`update robo_carrinho set itens = jsonb_set(itens, '{0,em}', to_jsonb($2::text)) where tenant_id = $1 and status = 'aberto'`, [
        l.t,
        new Date(Date.now() - haMin * 60_000).toISOString(),
      ]);
    await pausar(5);
    // O item entrou depois da pausa: pausados, com o motivo.
    await entrou(1);
    expect((await robo.definirEntrega(c, { tipo: 'retirada' })) as any).toMatchObject({ ok: false, motivo: 'fechado', mensagem: expect.stringContaining('Pedidos pausados agora') });
    // Entrou antes: termina.
    await entrou(8);
    const r: any = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r).toMatchObject({ ok: true, aviso: expect.stringMatching(/^A loja pausou os pedidos às \d\d:\d\d, mas este pedido começou antes: dá para terminar até \d\d:\d\d\./) });
    await robo.definirNome(c, { nome: 'Ana Maria' });
    const pago: any = await robo.definirPagamento(c, { forma: 'Dinheiro', troco: 'não preciso' });
    expect(pago.pedido).toMatchObject({ falta: [], podeRegistrar: true, terminaDepoisDoFechamento: expect.stringContaining('A loja pausou os pedidos') });
    expect(await l.responder('Pode registrar')).toBe(true);
    // Passou dos 10 minutos entre o resumo e o "pode": o registro confere de novo e recusa.
    await q(`update pausa_canal set pausado_em = now() - interval '11 minutes' where tenant_id = $1`, [l.t]);
    await entrou(15);
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: false });
    expect(await q(`select count(*)::int as n from pedido_externo where tenant_id = $1`, [l.t])).toEqual([{ n: 0 }]);
    // Dentro do prazo, registra.
    await q(`update pausa_canal set pausado_em = now() - interval '5 minutes' where tenant_id = $1`, [l.t]);
    await robo.ver(c);
    await l.responder('Pode registrar');
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: true });
  });

  // A noite de 25/12/2026: R$ 43,50 perdidos às 00:31. Com o pedido AGENDADO ligado, a condução via "nenhum tipo aberto" e trocava o
  // pedido pronto para registrar pela pergunta do horário de amanhã — a tolerância só valia para o tipo já escolhido, e não nela.
  it('a tolerância do fechamento com o pedido agendado ligado: o pedido segue até registrar, sem perguntar horário', async () => {
    const l = await loja();
    const c = await l.ctx();
    const agora = Date.now();
    const fecha = emSaoPaulo(new Date(agora - 5 * 60_000)).hora;
    const abre = emSaoPaulo(new Date(agora - 3 * 3600_000)).hora;
    const semana = JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre, fecha, ativo: true })));
    await q(
      `update cardapio_config set horarios = $2::jsonb, horarios_retirada = $2::jsonb, agendado_ativo = true, agendado_antecedencia_min = 45,
         agendado_dias = 1, agendado_limite_janela = 4 where tenant_id = $1`,
      [l.t, semana],
    );
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'Coca lata', quantidade: 4 });
    // O item acabou de entrar (depois do fechamento): a pergunta é o horário, como sempre.
    let r: any = await robo.mexerNosItens(c, { acao: 'fechar' });
    expect(r.pedido.proximo).toMatchObject({ campo: 'horario' });
    expect(r.pedido).not.toHaveProperty('terminaDepoisDoFechamento');
    // Entrou há 8 min (antes de fechar), ainda sem dizer se é entrega ou retirada: segue, com até quando.
    await q(`update robo_carrinho set itens = jsonb_set(itens, '{0,em}', to_jsonb($2::text)) where tenant_id = $1 and status = 'aberto'`, [
      l.t,
      new Date(agora - 8 * 60_000).toISOString(),
    ]);
    r = await robo.mexerNosItens(c, { acao: 'fechar' });
    expect(r.pedido.proximo).toMatchObject({ campo: 'tipo' });
    expect(r.pedido.terminaDepoisDoFechamento).toContain(`A loja fechou às ${fecha}, mas este pedido começou antes`);
    await robo.definirEntrega(c, { tipo: 'retirada' });
    await robo.definirNome(c, { nome: 'Ana Maria' });
    r = await robo.definirPagamento(c, { forma: 'Dinheiro', troco: 'não preciso' });
    expect(r.pedido).toMatchObject({ falta: [], podeRegistrar: true });
    expect(await l.responder('Pode registrar')).toBe(true);
    expect((await robo.registrar(c, {})) as any).toMatchObject({ ok: true });
    expect(await q(`select tipo, retirada_tipo from pedido_externo where tenant_id = $1`, [l.t])).toEqual([{ tipo: 'retirada', retirada_tipo: expect.not.stringMatching('agendado') }]);
  });

  // 25/12/2026: um bairro da loja se chama "… (Parcial Consultar area)" e está com a taxa zerada; o cliente ouviu "R$ 0,00".
  it('o bairro atendido só em parte: sem a taxa no cadastro, a equipe confirma; com a taxa, o pedido segue com o aviso', async () => {
    const l = await loja();
    const c = await l.ctx();
    await q(`insert into cardapio_bairro (tenant_id, unidade_id, nome, taxa) values ($1,$2,'Vila Exemplo (Parcial Consultar area)',0), ($1,$2,'Jardim Teste (Parcial)',14)`, [l.t, l.u]);
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'Coca lata', quantidade: 4 });
    let r: any = await robo.definirEntrega(c, { tipo: 'entrega', rua: 'Rua A', numero: '10', bairro: 'Vila Exemplo' });
    expect(r).toMatchObject({ ok: false, motivo: 'bairro_a_confirmar', bairro: 'Vila Exemplo' });
    expect(r.comoResponder).toContain('chamar_atendente (tipo outro) com o endereço (Rua A, 10, Vila Exemplo)');
    r = await robo.definirEntrega(c, { tipo: 'entrega', rua: 'Rua A', numero: '10', bairro: 'jardim teste' });
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r)).toContain('a loja entrega só em parte do bairro Jardim Teste');
    expect(JSON.stringify(r)).not.toContain('(Parcial)');
    expect(JSON.stringify(r.pedido)).toContain('R$ 14,00');
  });

  // ERR-629 (teste do dono, 27/11): o atendente seguiu com o horário e as formas de pagamento que tinha na memória. As
  // instruções passam a trazer a situação de AGORA, lida do menu — até que horas cada tipo recebe, pelo conjunto do tipo.
  it('a situação de agora: até que horas a entrega e a retirada recebem (cada uma pelo seu horário) e o Pix nas formas', async () => {
    const l = await loja();
    const dia = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })).getDay();
    await q(
      `update cardapio_config set horario_unico = false, horarios = $2::jsonb, horarios_retirada = $3::jsonb where tenant_id = $1`,
      [l.t, JSON.stringify([{ dia, abre: '00:00', fecha: '23:59', ativo: true }]), JSON.stringify([{ dia, abre: '00:00', fecha: '23:58', ativo: true }])],
    );
    const menu: any = await cardapio.menu(l.token);
    expect(menu.fechaAs).toEqual({ entrega: '23:59', retirada: '23:58' });
    const bloco = situacaoAgoraParaAsInstrucoes(menu, null);
    expect(bloco).toContain('- Entrega: aberta, recebe pedido até 23:59.');
    expect(bloco).toContain('- Retirada: aberta, recebe pedido até 23:58.');
    expect(bloco).toContain('- Formas de pagamento pela conversa agora: Pix, Dinheiro, Cartão na entrega.');
    // A loja muda o horário: a mensagem seguinte já lê o novo (o menu não guarda nada).
    await q(`update cardapio_config set horarios_retirada = $2::jsonb where tenant_id = $1`, [l.t, JSON.stringify([{ dia: (dia + 1) % 7, abre: '19:00', fecha: '23:00', ativo: true }])]);
    const depois = situacaoAgoraParaAsInstrucoes(await cardapio.menu(l.token), null);
    expect(depois).toMatch(/- Retirada: fechada agora \(abre .*19:00\)\./);
  });

  // A noite de 23/12/2026 (ERR-1914): "cadê os meus pontos?" — só com o número, a IA o repetiu três vezes e inventou o motivo.
  it('ERR-1914: o ver_pedido diz quais pedidos ficaram fora dos pontos e por quê; sem nenhum de fora, ou se a leitura falhar, só os pontos', async () => {
    const l = await loja();
    const tel = '21987654321';
    const [{ id: cli }] = await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Dora',$2) returning id`, [l.t, tel]);
    await q(`update cardapio_config set fidelidade_ativa = true, fidelidade_intervalo_horas = 3 where tenant_id = $1`, [l.t]);
    await q(
      `insert into fidelidade_plano (tenant_id, nome, qualificador_tipo, pontos_meta, recompensa_tipo, recompensa_valor, criado_em)
       values ($1,'Cartão','qualquer',10,'valor_fixo',5, now() - interval '30 days')`,
      [l.t],
    );
    const c = await l.ctx(); // o contexto leva a configuração da loja: só depois de ligar a fidelidade
    const beneficios = async () => ((await robo.ver(c)) as any).beneficios;
    const antes = await beneficios();
    expect(antes.fidelidade).toEqual([expect.objectContaining({ plano: 'Cartão', pontos: 0, meta: 10, faltam: 10 })]);
    expect(antes).not.toHaveProperty('fidelidadeNaoContou');
    expect(antes.dica).not.toContain('fidelidadeNaoContou');

    // Dois do Anota Aí (um só ligado ao cadastro, com o telefone da central) e um cancelado do cardápio.
    for (const [canal, status, telefone, cliente] of [
      ['anotaai', 'entregue', '08000001234', cli],
      ['anotaai', 'entregue', tel, null],
      ['cardapio', 'cancelado', tel, cli],
    ])
      await q(
        `insert into pedido_externo (tenant_id, canal, status, tipo, itens, total, cliente_nome, cliente_telefone, cliente_id, criado_em)
         values ($1,$2,$3,'entrega','[]'::jsonb,40,'Dora',$4,$5, now() - interval '9 days')`,
        [l.t, canal, status, telefone, cliente],
      );
    const b = await beneficios();
    expect(b.fidelidade[0].pontos).toBe(0);
    expect(b.fidelidadeNaoContou).toEqual({
      pedidos: { 'feitos pelo Anota Aí (outro app)': 2, cancelados: 1 },
      regra: 'Conta o pedido feito neste cardápio ou aqui pelo WhatsApp, que não foi cancelado, com pelo menos 3 h entre um que conta e o outro.',
    });
    expect(b.dica).toContain('Só fale disto se o cliente perguntar');
    expect(b.dica).toContain('o motivo é o fidelidadeNaoContou');
    // A leitura do motivo que falha não tira o saldo: o atendente só fica sem o motivo (e a instrução manda passar à equipe).
    const aviso = jest.spyOn((cardapio as any).logger, 'warn').mockImplementation(() => undefined);
    const falha = jest.spyOn((cardapio as any).fidelidade, 'pedidosForaDaConta').mockRejectedValueOnce(new Error('o banco caiu'));
    const semMotivo = await beneficios();
    falha.mockRestore();
    aviso.mockRestore();
    expect(semMotivo.fidelidade).toHaveLength(1);
    expect(semMotivo).not.toHaveProperty('fidelidadeNaoContou');
  });

  // Bloco 1b do plano de 31/10/2026 (pedido do dono): "antes do pagamento verificar saldo e perguntar se quer usar para
  // desconto no pedido"; o cupom só quando o cliente fala; o resumo com o desconto e o cashback que o pedido dá.
  it('Bloco 1b: o cashback perguntado antes do pagamento; o cupom que o cliente diz; o resumo e o pedido com o desconto e o ganho', async () => {
    const l = await loja();
    const c = await l.ctx();
    const tel = '21987654321';
    await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Dora',$2)`, [l.t, tel]);
    // Plano de 10% sobre o total; R$ 8,00 de saldo (o saldo é a soma do extrato — gatilho da mig 274); cupom de R$ 5 (mínimo R$ 20).
    await q(`insert into cashback_plano (tenant_id, tipo, ativo, status, percentual, base) values ($1,'valor',true,'ativo',10,'total')`, [l.t]);
    await q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem) values ($1,$2,'valor',8,'credito')`, [l.t, tel]);
    await q(`insert into cupom (tenant_id, codigo, tipo, valor, minimo, ativo) values ($1,'BEMVINDO','valor',5,20,true)`, [l.t]);

    // "Quanto tenho de cashback?": ver_pedido traz o saldo (o robô não abre a conversa com isso).
    const v: any = await robo.ver(c);
    expect(v.beneficios).toMatchObject({ saldoCashback: 'R$ 8,00' });
    expect(v.beneficios.cashbackVenceEm).toBeUndefined(); // o crédito sem plano não vence
    // "Até quando vale?" (A12, 04/12/2026): com o vencimento, o dia em São Paulo (02h UTC do dia 16 ainda é dia 15 lá).
    await q(`update cashback_saldo set expira_em = '2099-01-16 02:00:00+00' where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [l.t, tel]);
    expect(((await robo.ver(c)) as any).beneficios).toMatchObject({ saldoCashback: 'R$ 8,00', cashbackVenceEm: '15/01/2099' });
    await q(`update cashback_saldo set expira_em = null where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [l.t, tel]);

    let r: any = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'xbacon', adicionais: ['bacon'] }); // R$ 29,90
    r = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata' }); // + R$ 6,00
    expect(r.pedido.falta.map((f: any) => f.campo)).not.toContain('cashback'); // com os itens abertos, ainda não
    r = await robo.mexerNosItens(c, { acao: 'fechar' });
    r = await robo.definirEntrega(c, { tipo: 'retirada' });
    // Depois do nome (do cadastro) e antes do pagamento: o cashback, com o total que fica.
    expect(r.pedido.falta.map((f: any) => f.campo)).toEqual(['cashback', 'pagamento']);
    expect(r.pedido.proximo).toMatchObject({ campo: 'cashback', opcoes: ['Usar meu cashback — −R$ 8,00', 'Guardar para depois'] });
    expect(r.pedido.proximo.pergunta).toContain('o total fica R$ 27,90');
    expect(r.pedido.total).toBe('R$ 35,90'); // nada descontado antes de ele dizer

    // O cupom que o cliente disse: o errado volta com o motivo; o certo entra (em maiúsculas) e o cashback pergunta sobre o resto.
    r = await robo.mexerNosItens(c, { acao: 'usar_cupom', observacao: 'NAOEXISTE' });
    expect(r).toMatchObject({ ok: false, motivo: 'cupom' });
    expect(r.mensagem).toContain('Cupom inválido');
    r = await robo.mexerNosItens(c, { acao: 'usar_cupom', observacao: 'cupom bemvindo' });
    expect(r.ok).toBe(true);
    expect(r.pedido.descontos).toEqual([{ rotulo: 'Cupom BEMVINDO', valor: '−R$ 5,00' }]);
    expect(r.pedido.total).toBe('R$ 30,90');
    expect(r.pedido.proximo.campo).toBe('cashback');
    expect(r.pedido.proximo.pergunta).toContain('o total fica R$ 22,90');

    r = await robo.mexerNosItens(c, { acao: 'usar_cashback' });
    expect(r.pedido.descontos).toEqual([
      { rotulo: 'Cupom BEMVINDO', valor: '−R$ 5,00' },
      { rotulo: 'Cashback', valor: '−R$ 8,00' },
    ]);
    expect(r.pedido).toMatchObject({ total: 'R$ 22,90', cashbackGanho: 'R$ 2,29' }); // 10% de R$ 22,90
    expect(r.pedido.proximo.campo).toBe('pagamento');
    r = await robo.definirPagamento(c, { forma: 'cartão' });
    expect(r.pedido).toMatchObject({ podeRegistrar: true, total: 'R$ 22,90', cupom: 'BEMVINDO' });
    const conferir = enviados[enviados.length - 1].texto;
    for (const pedaco of ['Cupom BEMVINDO: −R$ 5,00', 'Cashback: −R$ 8,00', '💰 *Total: R$ 22,90*', '🎁 Com este pedido você ganha *R$ 2,29* de cashback.'])
      expect(conferir).toContain(pedaco);

    // Registrado pela conta do cardápio: o mesmo total, o saldo gasto, o uso do cupom e o resumo com o ganho.
    expect(await l.responder('Pode registrar')).toBe(true);
    const reg: any = await robo.registrar(c, {});
    expect(reg.ok).toBe(true);
    const [ped] = await q(`select total, desconto from pedido_externo where tenant_id = $1`, [l.t]);
    expect(Number(ped.total)).toBeCloseTo(22.9, 2);
    expect(Number(ped.desconto)).toBeCloseTo(13, 2);
    const [saldo] = await q(`select saldo from cashback_saldo where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [l.t, tel]);
    expect(Number(saldo.saldo)).toBeCloseTo(0, 2);
    expect(await q(`select count(*)::int as n from cupom_uso where tenant_id = $1`, [l.t])).toEqual([{ n: 1 }]);
    const final = enviados[enviados.length - 1].texto;
    expect(final).toContain('Desconto: −R$ 13,00');
    expect(final).toContain('🎁 Você ganha *R$ 2,29* de cashback com este pedido');
  });

  it('Bloco 1b: o prêmio da fidelidade vem antes do cashback; "Guardar para depois" guarda o saldo e a forma não apaga as escolhas', async () => {
    const l = await loja();
    await q(`update cardapio_config set fidelidade_ativa = true where tenant_id = $1`, [l.t]);
    const c = await l.ctx();
    const tel = '21987654321';
    await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Edu',$2)`, [l.t, tel]);
    const [plano] = await q(
      `insert into fidelidade_plano (tenant_id, nome, pontos_meta, recompensa_tipo, recompensa_valor) values ($1,'Clube do lanche',10,'valor_fixo',5) returning id`,
      [l.t],
    );
    const [premio] = await q(`insert into fidelidade_resgate (tenant_id, plano_id, telefone) values ($1,$2,$3) returning id`, [l.t, plano.id, tel]);
    await q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem) values ($1,$2,'valor',3,'credito')`, [l.t, tel]);

    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 4 }); // R$ 24,00
    await robo.mexerNosItens(c, { acao: 'fechar' });
    let r: any = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r.pedido.falta.map((f: any) => f.campo)).toEqual(['premio', 'cashback', 'pagamento']);
    expect(r.pedido.proximo).toMatchObject({ campo: 'premio', opcoes: ['Usar o prêmio — R$ 5,00 de desconto', 'Deixar para depois'] });

    r = await robo.mexerNosItens(c, { acao: 'usar_premio' });
    expect(r.ok).toBe(true);
    expect(r.pedido.descontos).toEqual([{ rotulo: 'Desconto plano fidelidade', valor: '−R$ 5,00' }]);
    expect(r.pedido.total).toBe('R$ 19,00');
    expect(r.pedido.cashbackGanho).toBeUndefined(); // a loja não tem plano de cashback
    // O prêmio ganho foi resgatado agora (o passo do "Resgatar" do cardápio); o cashback pergunta sobre o resto.
    expect((await q(`select status from fidelidade_resgate where id = $1`, [premio.id]))[0].status).toBe('resgatado');
    expect(r.pedido.proximo).toMatchObject({ campo: 'cashback', opcoes: ['Usar meu cashback — −R$ 3,00', 'Guardar para depois'] });

    r = await robo.mexerNosItens(c, { acao: 'guardar_cashback' });
    expect(r.pedido).toMatchObject({ total: 'R$ 19,00' });
    expect(r.pedido.proximo.campo).toBe('pagamento');
    r = await robo.definirPagamento(c, { forma: 'cartão' });
    expect(r.pedido).toMatchObject({ podeRegistrar: true, total: 'R$ 19,00' });
    expect(r.pedido.falta).toEqual([]);

    expect(await l.responder('Pode registrar')).toBe(true);
    const reg: any = await robo.registrar(c, {});
    expect(reg.ok).toBe(true);
    const [ped] = await q(`select id, total from pedido_externo where tenant_id = $1`, [l.t]);
    expect(Number(ped.total)).toBeCloseTo(19, 2);
    expect(await q(`select status, pedido_id from fidelidade_resgate where id = $1`, [premio.id])).toEqual([{ status: 'usado', pedido_id: ped.id }]);
    // O saldo guardado continua inteiro.
    expect(Number((await q(`select saldo from cashback_saldo where tenant_id = $1 and tipo = 'valor'`, [l.t]))[0].saldo)).toBeCloseTo(3, 2);
  });

  // O PRÊMIO QUE É UM PRODUTO (25/12/2026, ERR-1977 e ERR-1978): o plano da loja-piloto dá 100% num dos trios marcados. O atendente dizia
  // só "100% OFF em produtos selecionados"; "quero usar o meu prêmio" sem o produto no pedido virava uma recusa; e o pedido que o prêmio
  // cobria inteiro pedia a forma de pagamento — no Pix, esperava uma cobrança de R$ 0,00 que não existe.
  it('ERR-1977: "quero usar o meu prêmio" sem nada no pedido — qual lanche, ele de graça e o pedido registrado sem perguntar pagamento', async () => {
    const l = await loja();
    await q(`update cardapio_config set fidelidade_ativa = true where tenant_id = $1`, [l.t]);
    const idDe = async (nome: string) => (await q(`select id from produto where tenant_id = $1 and nome = $2`, [l.t, nome]))[0].id as string;
    const [plano] = await q(
      `insert into fidelidade_plano (tenant_id, nome, pontos_meta, recompensa_tipo, recompensa_valor, recompensa_produtos)
       values ($1,'A cada 10 pedidos',10,'percentual_produtos',100,$2::jsonb) returning id`,
      [l.t, JSON.stringify([await idDe('X-Bacon'), await idDe('Trio X-Bacon')])],
    );
    const clienteComPremio = async (tel: string, nome: string) => {
      await q(`insert into cliente (tenant_id, nome, telefone) values ($1,$2,$3)`, [l.t, nome, tel]);
      return (await q(`insert into fidelidade_resgate (tenant_id, plano_id, telefone) values ($1,$2,$3) returning id`, [l.t, plano.id, tel]))[0].id as string;
    };
    const umLanche = '1 produto à sua escolha, por nossa conta';
    const premio = await clienteComPremio('21987654321', 'Edu');
    const c = await l.ctx();

    // "O que eu ganhei?": o prêmio como ele é, entre quais produtos, e a regra da entrega.
    const visto: any = await robo.ver(c);
    expect(visto.beneficios.premiosParaUsar).toEqual([{ premio: umLanche, escolhaEntre: ['Trio X-Bacon', 'X-Bacon'] }]);
    expect(visto.beneficios.dica).toContain('nunca virado em um valor em reais');
    expect(visto.beneficios.dica).toContain('Na entrega, usar o prêmio pede R$ 20,00 em itens');

    // Nada no pedido ainda: a próxima pergunta é qual deles; "deixar para depois" volta ao pedido e o prêmio continua com ele.
    let r: any = await robo.mexerNosItens(c, { acao: 'usar_premio' });
    expect(r.ok).toBe(true);
    expect(r.pedido.proximo).toMatchObject({ campo: 'premio_produto', opcoes: ['Trio X-Bacon', 'X-Bacon', 'Deixar para depois'] });
    r = await robo.mexerNosItens(c, { acao: 'guardar_premio' });
    expect(campo(r)).toBe('itens');
    expect((await robo.ver(c) as any).beneficios.premiosParaUsar).toHaveLength(1);

    r = await robo.mexerNosItens(c, { acao: 'usar_premio' });
    r = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'X-Bacon', quantidade: 1 });
    expect(campo(r)).toBe('extras 1');
    r = await robo.mexerNosItens(c, { acao: 'concluir' });
    expect(campo(r)).toBe('mais_algo');
    await robo.mexerNosItens(c, { acao: 'fechar' });
    r = await robo.definirEntrega(c, { tipo: 'retirada' });
    // O lanche saiu por conta da loja e não sobrou nada: sem pagamento nem troco, o Regem já mandou o resumo.
    expect(r.pedido).toMatchObject({ total: 'R$ 0,00', falta: [], podeRegistrar: true, pagamento: null, resumoEnviado: true });
    expect(r.pedido.descontos).toEqual([{ rotulo: 'Desconto plano fidelidade (X-Bacon)', valor: '−R$ 25,90' }]);
    expect(r.pedido.nadaAPagar).toContain('não há o que pagar');
    expect(enviados).toHaveLength(1);
    expect(enviados[0].texto).toContain('Nada a pagar neste pedido 🎉');

    expect(await l.responder('Pode registrar')).toBe(true);
    const reg: any = await robo.registrar(c, {});
    expect(reg.ok).toBe(true);
    const [ped] = await q(`select id, total::float8 as total, desconto::float8 as desconto, forma_pagamento, status_pagamento, status from pedido_externo where tenant_id = $1`, [l.t]);
    expect(ped).toMatchObject({ total: 0, desconto: 25.9, forma_pagamento: 'a_combinar', status_pagamento: 'na_entrega', status: 'confirmado' });
    expect(enviados[1].texto).toContain('💳 *Pagamento*\nNada a pagar neste pedido 🎉');
    expect(await q(`select status, pedido_id from fidelidade_resgate where id = $1`, [premio])).toEqual([{ status: 'usado', pedido_id: ped.id }]);

    // Outro cliente, com o lanche já no pedido e um adicional pago: a pergunta diz o que sai de graça, e o bacon continua a pagar.
    enviados.length = 0;
    const premio2 = await clienteComPremio('21987650002', 'Bia');
    const c2 = await l.ctx('5521987650002');
    await robo.mexerNosItens(c2, { acao: 'adicionar', produto: 'X-Bacon', adicionais: ['bacon'] });
    await robo.mexerNosItens(c2, { acao: 'fechar' });
    r = await robo.definirEntrega(c2, { tipo: 'retirada' });
    expect(r.pedido.proximo).toMatchObject({ campo: 'premio', opcoes: [`Usar o prêmio — ${umLanche}`, 'Deixar para depois'] });
    expect(r.pedido.proximo.pergunta).toContain('(neste pedido, o X-Bacon sai por conta da loja (−R$ 25,90))');
    r = await robo.mexerNosItens(c2, { acao: 'usar_premio' });
    expect(r.pedido).toMatchObject({ total: 'R$ 4,00', proximo: { campo: 'pagamento' } });
    expect(r.pedido.nadaAPagar).toBeUndefined();
    r = await robo.definirPagamento(c2, { forma: 'cartão' });
    expect(r.pedido).toMatchObject({ podeRegistrar: true, total: 'R$ 4,00' });
    expect(await l.responder('Pode registrar', 'interactive', '5521987650002')).toBe(true);
    expect(((await robo.registrar(c2, {})) as any).ok).toBe(true);
    const [ped2] = await q(`select p.total::float8 as total, r.status from fidelidade_resgate r join pedido_externo p on p.id = r.pedido_id and p.tenant_id = r.tenant_id where r.id = $1`, [premio2]);
    expect(ped2).toEqual({ total: 4, status: 'usado' });
  });

  // Caminho A dos adicionais (aprovado pelo dono em 31/10/2026): os botões do WhatsApp são de escolha única.
  it('caminho A: "2 bacon" entra duas vezes; a lista mostra quantos já tem; o molho que não repete entra uma vez e o Regem avisa', async () => {
    const l = await loja();
    const c = await l.ctx();
    // Um lanche com uma etapa de molhos que NÃO repete.
    const [cat] = await q(`select id from categoria_produto where tenant_id = $1 and nome = 'Lanches'`, [l.t]);
    const [burguer] = await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque, disponivel_cardapio)
       values ($1,'Burguer da casa',$2,30,false,false,true) returning id`,
      [l.t, cat.id],
    );
    const maio: any = await produtos.criarOpcaoCatalogo(l.t, { nome: 'Maionese verde', codigoPdv: 'M1' });
    const molhos: any = await produtos.criarComplemento(l.t, { nome: 'Molhos', regra: 'varias', max: 2, itens: [{ opcaoId: maio.id, preco: 1 }] });
    await produtos.setProdutoComplementos(l.t, burguer.id, [molhos.id]);

    // A quantidade dita: duas vezes o bacon (a etapa repete), sem aviso.
    let r: any = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'xbacon', adicionais: '2 bacon' });
    expect(r.pedido.itens[0]).toMatchObject({ item: 'X-Bacon (2x Bacon extra)', total: 'R$ 33,90' });
    expect(r.aviso).toBeUndefined();
    // O molho que não repete: entra uma vez e volta o aviso (antes ia calado).
    r = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'burguer da casa', adicionais: '2 maionese verde' });
    expect(r.aviso).toContain('Maionese verde vai uma vez só');
    expect(r.pedido.itens[1]).toMatchObject({ item: 'Burguer da casa (Maionese verde)', total: 'R$ 31,00' });

    // Um adicional por toque: o bacon fica na lista com quantos já tem, e tocar de novo põe mais um.
    await robo.cancelar(c);
    r = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'xbacon' });
    expect(r.pedido.proximo).toMatchObject({ campo: 'extras 1' });
    expect(r.pedido.proximo.opcoes[0]).toBe('Bacon extra — +R$ 4,00');
    r = await robo.mexerNosItens(c, { acao: 'escolher', linha: 1, adicionais: 'Bacon extra — +R$ 4,00' });
    expect(r.pedido.proximo.opcoes[0]).toBe('Bacon extra (1) — +R$ 4,00');
    expect(r.pedido.proximo.pergunta).toContain('tocar de novo põe mais um');
    r = await robo.mexerNosItens(c, { acao: 'escolher', linha: 1, adicionais: 'Bacon extra (1) — +R$ 4,00' });
    expect(r.pedido.itens[0]).toMatchObject({ item: 'X-Bacon (2x Bacon extra)', total: 'R$ 33,90' });
    expect(r.pedido.proximo.opcoes[0]).toBe('Bacon extra (2) — +R$ 4,00');
  });

  it('API oficial: o resumo para conferir vai com os 3 botões; o que passa do limite vai em texto + botões', async () => {
    const l = await loja('cloud');
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 4 });
    await robo.mexerNosItens(c, { acao: 'fechar' });
    await robo.definirEntrega(c, { tipo: 'retirada' });
    await robo.definirNome(c, { nome: 'Dani' });
    await robo.definirPagamento(c, { forma: 'Dinheiro', troco: 'não preciso' });
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toMatchObject({ opcoes: ['Pode registrar', 'Pôr observação', 'Quero mudar algo'] });
    expect(enviados[0].texto).toContain('Sem troco');
    // Uma observação bem longa empurra o texto acima de 1000: o resumo vai em texto e os botões, logo depois.
    await robo.mexerNosItens(c, { acao: 'observacao_do_pedido', observacao: 'x'.repeat(300) });
    for (let i = 0; i < 12; i++) await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'x-bacon', observacao: `lanche ${i} sem cebola e bem passado` });
    await robo.mexerNosItens(c, { acao: 'fechar' });
    const ultimos = enviados.slice(-2);
    expect(ultimos[0].opcoes).toBeUndefined();
    expect(ultimos[0].texto.length).toBeGreaterThan(1000);
    expect(ultimos[1]).toMatchObject({ texto: 'Está tudo certo? 👇', opcoes: ['Pode registrar', 'Pôr observação', 'Quero mudar algo'] });
  });

  // B11 da 11ª rodada (ERR-1269): a IA pôs "agendar: sexta 10:00" como observação do lanche — o resumo mostrou o horário no
  // item, ao lado do "Agendado para amanhã, 10:45". O horário não entra como observação: o item fica sem ela e a IA recebe
  // o aviso de marcar pelo agendar; na observação do pedido, recusa com o mesmo caminho.
  it('o horário do pedido escrito como observação não entra: nem no item (com o aviso), nem no pedido (recusa)', async () => {
    const l = await loja();
    const c = await l.ctx();
    let r: any = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'x-bacon', observacao: 'agendar: sexta 10:00' });
    expect(r.ok).toBe(true);
    expect(r.pedido.itens[0].observacao).toBeNull();
    expect(r.aviso).toContain('acao = agendar e observacao = o dia e a hora');
    r = await robo.mexerNosItens(c, { acao: 'alterar', linha: 1, observacao: 'Agendado para sexta às 10h' });
    expect(r.ok).toBe(true);
    expect(r.pedido.itens[0].observacao).toBeNull();
    expect(r.aviso).toContain('não entram na observação do item (ficou sem ela)');
    // Observação de verdade continua entrando, sem aviso.
    r = await robo.mexerNosItens(c, { acao: 'alterar', linha: 1, observacao: 'sem cebola' });
    expect(r.pedido.itens[0].observacao).toBe('sem cebola');
    expect(r.aviso).toBeUndefined();
    r = await robo.mexerNosItens(c, { acao: 'observacao_do_pedido', observacao: 'para sexta 10:00' });
    expect(r).toMatchObject({ ok: false, motivo: 'horario_na_observacao' });
    expect(r.mensagem).toContain('não entram na observação do pedido');
    expect(r.pedido.observacao ?? null).toBeNull();
    // E o "para viagem" do pedido continua sendo observação.
    r = await robo.mexerNosItens(c, { acao: 'observacao_do_pedido', observacao: 'para viagem, sem talher' });
    expect(r.pedido.observacao).toBe('para viagem, sem talher');
  });

  // Os mais pedidos da loja para o atendente (.f67, o "2 pode" do dono — B4 da 11ª rodada: "o mais pedido da casa" sem fonte): a
  // regra do Relatórios › Ranking de produtos — as comandas das vendas que contam (aqui, as da loja: fechadas, nos últimos 30 dias
  // pela `fechada_em`), só a loja do cardápio —, por produto, para casar com o cardápio. O pedido de canal: o teste seguinte.
  it('os mais vendidos da loja nos últimos 30 dias: só comanda fechada, só esta loja, por produto, guardados por uma hora', async () => {
    const l = await loja();
    const cadastrados: any[] = await q(`select id, nome from produto where tenant_id = $1`, [l.t]);
    const id = (nome: string) => cadastrados.find((p) => p.nome === nome).id as string;
    const outra = (await q(`insert into unidade (tenant_id, nome) values ($1,'Outra loja') returning id`, [l.t]))[0].id as string;
    const comanda = async (unidade: string, status: string, fechadaHaDias: number, itens: [string, number][]) => {
      const c = (
        await q(
          `insert into comanda (tenant_id, unidade_id, status, fechada_em) values ($1,$2,$3, now() - make_interval(days => $4::int)) returning id`,
          [l.t, unidade, status, fechadaHaDias],
        )
      )[0].id as string;
      for (const [nome, qtd] of itens)
        await q(
          `insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1,$2,$3,$4,$5,10)`,
          [l.t, c, id(nome), nome, qtd],
        );
    };
    await comanda(l.u, 'fechada', 1, [['X-Bacon', 6], ['Coca lata', 2]]);
    await comanda(l.u, 'fechada', 10, [['Trio X-Bacon', 4], ['Coca lata', 3]]);
    await comanda(l.u, 'cancelada', 2, [['Trio X-Bacon', 50]]); // cancelada: fora
    await comanda(outra, 'fechada', 2, [['Coca lata', 70]]); // outra loja da empresa: fora
    await comanda(l.u, 'fechada', 40, [['Trio X-Bacon', 80]]); // há 40 dias: fora
    const vendidos = await cardapio.maisVendidosDoRobo(l.token);
    expect(vendidos).toEqual([
      { produtoId: id('X-Bacon'), qtd: 6 },
      { produtoId: id('Coca lata'), qtd: 5 },
      { produtoId: id('Trio X-Bacon'), qtd: 4 },
    ]);
    // Com o cardápio de agora: o trio (4) fica abaixo do mínimo de 5.
    expect(maisPedidosDoMenu(await cardapio.menu(l.token), vendidos)).toEqual(['X-Bacon', 'Coca lata']);
    // Guardado por uma hora: a venda de agora entra na próxima leitura, não nesta.
    await comanda(l.u, 'fechada', 0, [['Trio X-Bacon', 30]]);
    expect(await cardapio.maisVendidosDoRobo(l.token)).toEqual(vendidos);
    // Token que não existe: lista vazia, sem erro (o atendente segue sem o dado).
    expect(await cardapio.maisVendidosDoRobo(`tk-${randomUUID()}`)).toEqual([]);
  });

  // LATERAL L1 DA AUDITORIA DE RELATÓRIOS R1 (08/12/2026, o REL-R1-03 no atendente): a conta do robô era a antiga — toda comanda
  // FECHADA — e somava a comanda do pedido que o canal CANCELOU (a comanda segue "fechada"; o canal só muda o pedido). O atendente
  // podia chamar de "o mais pedido da casa" o que o canal cancelou. Agora as comandas são as das vendas que contam
  // (`comandasQueContam`), as do Relatórios › Ranking de produtos: a da loja e a do pedido que vale entram; a do cancelado, não.
  it('L1: os mais pedidos do atendente sem a comanda do pedido que o canal cancelou; a comanda da loja e a do pedido que vale entram', async () => {
    const l = await loja();
    const cadastrados: any[] = await q(`select id, nome from produto where tenant_id = $1`, [l.t]);
    const id = (nome: string) => cadastrados.find((p) => p.nome === nome).id as string;
    /** Uma comanda FECHADA há N dias e, se pedir, o pedido de canal dela, que chegou no mesmo instante. */
    const venda = async (haDias: number, itens: [string, number][], pedido: string | null) => {
      const c = (
        await q(
          `insert into comanda (tenant_id, unidade_id, status, fechada_em) values ($1,$2,'fechada', now() - make_interval(days => $3::int)) returning id`,
          [l.t, l.u, haDias],
        )
      )[0].id as string;
      for (const [nome, qtd] of itens)
        await q(
          `insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1,$2,$3,$4,$5,10)`,
          [l.t, c, id(nome), nome, qtd],
        );
      if (pedido)
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, comanda_id, criado_em)
           values ($1,$2,'ifood','entrega',$3,100,$4, now() - make_interval(days => $5::int))`,
          [l.t, l.u, pedido, c, haDias],
        );
    };
    await venda(1, [['X-Bacon', 6]], null); // a venda da loja (balcão): entra
    await venda(3, [['Coca lata', 7]], 'concluido'); // o pedido que vale: entra
    await venda(2, [['Trio X-Bacon', 50]], 'cancelado'); // o pedido que o CANAL cancelou, a comanda ainda "fechada": fora
    const vendidos = await cardapio.maisVendidosDoRobo(l.token);
    // No código antigo: o Trio (50) em primeiro — o cancelado era "o mais pedido".
    expect(vendidos).toEqual([
      { produtoId: id('Coca lata'), qtd: 7 },
      { produtoId: id('X-Bacon'), qtd: 6 },
    ]);
    expect(maisPedidosDoMenu(await cardapio.menu(l.token), vendidos)).toEqual(['Coca lata', 'X-Bacon']);
    // A MESMA conta do Relatórios › Ranking de produtos, no mesmo recorte (a loja do cardápio, os 30 dias até hoje).
    const hoje = hojeISO();
    const ranking: any = await new RelatoriosService(db, {} as any).rankingProdutos(l.t, somarDias(hoje, -29), hoje, false, l.u);
    expect(ranking.itens.map((i: any) => ({ produtoId: i.produtoId, qtd: i.qtd }))).toEqual(vendidos);
  });

  // A ferramenta do n8n descreve só adicionar/alterar/remover/limpar: a IA pode não usar as ações novas. Nada pode
  // ficar em ciclo por isso.
  it('a IA que não usa as ações novas: "Não, obrigado" como observação ou adicional conclui; a entrega fecha o "mais alguma coisa?"', async () => {
    const l = await loja();
    const c = await l.ctx();
    let r: any = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'x-bacon' });
    expect(r.pedido.proximo.campo).toBe('extras 1');
    r = await robo.mexerNosItens(c, { acao: 'alterar', linha: 1, observacao: 'Não, obrigado' });
    expect(r.pedido.itens[0].observacao).toBeNull(); // não virou observação
    expect(r.pedido.proximo.campo).toBe('mais_algo');
    r = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'trio x-bacon', adicionais: 'coca-cola' });
    expect(r.pedido.proximo.campo).toBe('extras 2');
    r = await robo.mexerNosItens(c, { acao: 'escolher', adicionais: 'Não, obrigado' });
    expect(r.pedido.proximo.campo).toBe('mais_algo');
    // A IA foi direto para a entrega sem chamar "fechar": o "mais alguma coisa?" conta como respondido.
    r = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r.pedido.falta.map((f: any) => f.campo)).not.toContain('mais_algo');
    // Ação que o Regem não conhece: recusa explicada (200), não erro.
    r = await robo.mexerNosItens(c, { acao: 'trocar_tudo' });
    expect(r).toMatchObject({ ok: false, motivo: 'acao' });
    expect(r.pedido.itens).toHaveLength(2);
  });

  it('com o adicional ou a observação do item ainda por perguntar, ir para a entrega NÃO pula a pergunta', async () => {
    const l = await loja();
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'x-bacon' });
    const r: any = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r.pedido.proximo.campo).toBe('extras 1');
  });

  it('duas mensagens ao mesmo tempo: um carrinho só, com os dois itens', async () => {
    const l = await loja();
    const c = await l.ctx();
    await Promise.all([
      robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata' }),
      robo.mexerNosItens(c, { acao: 'adicionar', produto: 'x-bacon' }),
    ]);
    const carrinhos = await q(`select itens, versao from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]);
    expect(carrinhos).toHaveLength(1);
    expect(carrinhos[0].itens.map((i: any) => i.linha).sort()).toEqual([1, 2]);
    expect(carrinhos[0].versao).toBe(2);
    // O mesmo item de novo soma na linha (como o carrinho do cardápio).
    const r: any = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 2 });
    expect(r.pedido.itens.find((i: any) => i.item === 'Coca lata')).toMatchObject({ quantidade: 3, total: 'R$ 18,00' });
  });

  it('carrinho parado há mais de 12 h vence; ficha de outra loja ou mexida não entra', async () => {
    const l = await loja();
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata' });
    await q(`update robo_carrinho set atualizado_em = now() - interval '13 hours' where tenant_id = $1`, [l.t]);
    const r: any = await robo.ver(c);
    expect(r.pedido.itens).toEqual([]);
    expect((await q(`select status from robo_carrinho where tenant_id = $1`, [l.t])).map((x: any) => x.status)).toEqual(['cancelado']);

    const outra = await loja();
    await expect(robo.contexto(SENHA, outra.conversa(), l.instancia)).rejects.toThrow('Conversa não reconhecida');
    await expect(robo.contexto(SENHA, `${l.conversa()}x`, l.instancia)).rejects.toThrow('Conversa não reconhecida');
    await expect(robo.contexto('senha-errada', l.conversa(), l.instancia)).rejects.toThrow('Não autorizado');
  });

  // O RESUMO DO PEDIDO JÁ FEITO (o dono, 24/12/2026): só o pedido DESTE telefone — os itens, o endereço e os valores são dele; o
  // de outro telefone não sai nem pelo número. Sem número, o em andamento vem antes do encerrado mais novo. O mesmo resumo não
  // sai duas vezes em seguida (a mensagem pronta do cardápio repetida).
  const pedidoGravado = async (
    l: { t: string; u: string },
    display: string,
    status: string,
    minutosAtras: number,
    { telefone = '21987654321', statusPagamento = 'aprovado' }: { telefone?: string; statusPagamento?: string } = {},
  ) =>
    (
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, client_ref, display_id, numero, cliente_nome, cliente_telefone, tipo, itens, total,
           forma_pagamento, status, status_pagamento, criado_em)
         values ($1,$2,'cardapio',$3,$4,$5,'Cliente Teste',$6,'retirada',$7::jsonb,31.9,'pix',$8,$9, now() - make_interval(mins => $10::int))
         returning id`,
        [l.t, l.u, `ref-${randomUUID()}`, display, Number(display), telefone, JSON.stringify([{ descricao: 'X-Bacon (Bacon extra)', quantidade: 1, precoUnitario: 29.9 }]), status, statusPagamento, minutosAtras],
      )
    )[0].id as string;

  it('o resumo do pedido feito: só deste telefone, o em andamento primeiro, gravado no registro de envio e sem repetir', async () => {
    const l = await loja();
    const c = await l.ctx();
    await pedidoGravado(l, '98', 'confirmado', 30);
    await pedidoGravado(l, '90', 'concluido', 5); // mais novo, mas já encerrado
    await pedidoGravado(l, '99', 'confirmado', 3, { telefone: '21911112222' }); // de OUTRO telefone

    const r1: any = await robo.resumoDoPedidoFeito(c, { numero: '' });
    expect(r1).toMatchObject({ ok: true, numero: '98', situacao: 'aceito e em produção' });
    expect(enviados).toHaveLength(1);
    expect(enviados[0].para).toBe(CELULAR);
    for (const pedaco of ['🧾 *Resumo do seu pedido nº 98*', '*1x X-Bacon* — R$ 29,90', '   + Bacon extra', '🏪 *Retirada na loja*', 'Pix — pago ✅'])
      expect(enviados[0].texto).toContain(pedaco);
    expect(r1.jaMandou).toBe(enviados[0].texto);
    expect(await q(`select acao, resultado from pedido_envio where tenant_id = $1 and destino = 'cliente_whatsapp'`, [l.t])).toEqual([{ acao: 'resumo_do_pedido', resultado: 'enviado' }]);

    // A mensagem pronta repetida em seguida: não sai de novo — e a IA responde algo (nada saiu nesta vez).
    const repetida: any = await robo.resumoDoPedidoFeito(c, { numero: '98', chegada: true });
    expect(repetida).toMatchObject({ ok: true, numero: '98', situacao: 'aceito e em produção', jaMandadoHaPouco: true });
    expect(repetida.orientacao).toContain('diga numa frase que o resumo está logo acima e a situação do pedido');
    expect(enviados).toHaveLength(1);
    // O encerrado, pelo número: sai.
    expect(await robo.resumoDoPedidoFeito(c, { numero: '90' })).toMatchObject({ ok: true, numero: '90', situacao: 'entregue' });
    expect(enviados).toHaveLength(2);
    // O de outro telefone: nada sai, nem os itens nem o endereço.
    expect(await robo.resumoDoPedidoFeito(c, { numero: '99' })).toMatchObject({ ok: false, motivo: 'sem_pedido' });
    expect(enviados).toHaveLength(2);
    // Outro telefone sem pedido: nada.
    expect(await robo.resumoDoPedidoFeito(await l.ctx('5521900000000'), {})).toMatchObject({ ok: false, motivo: 'sem_pedido' });
    // V158: campo a mais é recusado antes de ler.
    await expect(robo.resumoDoPedidoFeito(c, { numero: '98', telefone: '21911112222' })).rejects.toThrow('Campos que o resumo não aceita');
  });

  // Quem "acabou de pedir" por OUTRO telefone não recebe o resumo do pedido antigo deste: sem o número, a chegada só vale para a
  // última hora; com o número da mensagem pronta, ou quando o cliente pergunta "o que eu pedi?", o pedido mais antigo serve.
  it('a chegada sem o número só manda o pedido da última hora; com o número, ou a pedido do cliente, o mais antigo serve', async () => {
    const l = await loja();
    const c = await l.ctx();
    await pedidoGravado(l, '98', 'concluido', 90);
    const semNumero: any = await robo.resumoDoPedidoFeito(c, { numero: '', chegada: true });
    expect(semNumero).toMatchObject({ ok: false, motivo: 'sem_pedido' });
    expect(semNumero.mensagem).toContain('Este telefone não tem pedido feito na última hora: nada foi mandado.');
    expect(enviados).toHaveLength(0);
    expect(await robo.resumoDoPedidoFeito(c, { numero: '98', chegada: true })).toMatchObject({ ok: true, numero: '98', situacao: 'entregue' });
    expect(enviados).toHaveLength(1);

    const l2 = await loja();
    const c2 = await l2.ctx();
    await pedidoGravado(l2, '97', 'concluido', 90);
    expect(await robo.resumoDoPedidoFeito(c2, { numero: '' })).toMatchObject({ ok: true, numero: '97' });
    // O pedido recém-feito: a chegada sem o número acha.
    await pedidoGravado(l2, '101', 'confirmado', 2);
    expect(await robo.resumoDoPedidoFeito(c2, { numero: '', chegada: true })).toMatchObject({ ok: true, numero: '101' });
    // De ontem, nem a pedido.
    const l3 = await loja();
    await pedidoGravado(l3, '55', 'concluido', 25 * 60);
    const deOntem: any = await robo.resumoDoPedidoFeito(await l3.ctx(), { numero: '' });
    expect(deOntem).toMatchObject({ ok: false, motivo: 'sem_pedido' });
    expect(deOntem.mensagem).toContain('não tem pedido nas últimas 24 horas');
  });

  // V170: o pedido que espera o Pix não chegou à loja. E a noite de 23/12/2026 (ERR-1909): o servidor da loja aceita, o aviso
  // "pedido aceito" sai na hora pela nuvem e a situação só sobe no ciclo do sync — o resumo não volta atrás do aviso.
  it('a situação do resumo: o que espera o Pix não está na loja; o "novo" que a loja já aceitou sai como aceito', async () => {
    const l = await loja();
    const c = await l.ctx();
    await pedidoGravado(l, '110', 'novo', 2, { statusPagamento: 'aguardando' });
    expect(await robo.resumoDoPedidoFeito(c, { numero: '110', chegada: true })).toMatchObject({
      ok: true,
      situacao: 'aguardando o pagamento do Pix — assim que ele cair, o pedido vai para a loja',
    });
    expect(enviados[0].texto).toContain('Pix — aguardando o pagamento');
    expect(enviados[0].texto).not.toMatch(/a loja vai aceitar|em produção/);

    const pago = await pedidoGravado(l, '111', 'novo', 1);
    expect(await robo.resumoDoPedidoFeito(c, { numero: '111', chegada: true })).toMatchObject({ situacao: 'recebido — a loja vai aceitar em instantes' });
    // O aviso do aceite passou por aqui (o cliente já leu "pedido aceito"); a linha daqui ainda diz "novo".
    await q(`delete from pedido_envio where pedido_id = $1`, [pago]);
    await q(`insert into pedido_envio (tenant_id, pedido_id, destino, acao, resultado) values ($1,$2,'cliente_whatsapp','confirmado','enviado')`, [l.t, pago]);
    expect(await robo.resumoDoPedidoFeito(c, { numero: '111', chegada: true })).toMatchObject({ situacao: 'aceito e em produção' });
    expect(enviados[2].texto).toContain('📍 *Situação:* aceito e em produção');
    expect(await q(`select status from pedido_externo where id = $1`, [pago])).toEqual([{ status: 'novo' }]); // só a leitura muda
  });

  it('o cliente desiste: o pedido em montagem é cancelado e nada vai para a loja', async () => {
    const l = await loja();
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'x-bacon' });
    expect(await robo.cancelar(c)).toEqual({ ok: true, feito: 'pedido em montagem cancelado' });
    expect((await robo.ver(c)).pedido.itens).toEqual([]);
    expect(await q(`select count(*)::int as n from pedido_externo where tenant_id = $1`, [l.t])).toEqual([{ n: 0 }]);
  });

  // O pedido do dono de 26/11/2026: "mandei áudio pedindo para pagar em Pix e o atendente não conseguiu" — o Pix online era
  // "só pelo link" fora do agendado. Agora, na loja que cobra Pix, ele vem nas opções do pagamento e, ao registrar, o Regem
  // gera a cobrança pelo caminho da página do pedido e manda o código sozinho; o pedido nasce aguardando o pagamento.
  it('pedido normal no Pix pela conversa: o Pix nas opções, "quero pagar no Pix" serve e o código sai sozinho ao registrar', async () => {
    const l = await loja();
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 4 });
    await robo.mexerNosItens(c, { acao: 'fechar' });
    let r: any = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r.ok).toBe(true);
    r = await robo.definirNome(c, { nome: 'Bia' });
    // O Pix é a primeira opção (a ordem das formas do cardápio), com o detalhe de que se paga agora pelo código.
    expect(r.pedido.proximo).toMatchObject({ campo: 'pagamento' });
    expect(r.pedido.proximo.opcoes).toEqual([
      'Pix — pague agora, pelo código que mandamos',
      'Dinheiro — pago na retirada',
      'Cartão na retirada — débito ou crédito na maquininha',
    ]);
    r = await robo.definirPagamento(c, { forma: 'quero pagar no pix' });
    expect(r.pedido).toMatchObject({ podeRegistrar: true, resumoEnviado: true });

    expect(await l.responder('Pode registrar')).toBe(true);
    const espiao = jest
      .spyOn(cardapio, 'pagarPedidoPublico')
      .mockResolvedValueOnce({ ok: true, statusPagamento: 'aguardando', pix: { qrCode: '00020126PIX-NORMAL', qrCodeBase64: null, ticketUrl: null } } as any);
    const antesDoRegistro = enviados.length;
    const reg: any = await robo.registrar(c, {});
    const cobrancas = [...espiao.mock.calls]; // o `mockRestore` apaga as chamadas
    espiao.mockRestore();
    expect(reg).toMatchObject({ ok: true, pixEnviado: true });
    expect(reg.orientacao).toContain('o pedido segue para a loja quando o Pix entrar');
    const [ped] = await q(`select * from pedido_externo where tenant_id = $1`, [l.t]);
    expect(ped).toMatchObject({ tipo: 'retirada', forma_pagamento: 'pix', status_pagamento: 'aguardando', agendamento: null });
    // A cobrança pelo caminho da página do pedido, uma vez, para ESTE pedido.
    expect(cobrancas).toEqual([[l.token, ped.id]]);
    const depois = enviados.slice(antesDoRegistro).map((e) => e.texto);
    expect(depois).toHaveLength(3); // o resumo final, o texto do Pix e o código
    expect(depois[1]).toContain('Aqui está o Pix de R$ 24,00');
    expect(depois[1]).toContain('Assim que o pagamento cair, o pedido segue para a loja.');
    expect(depois[1]).not.toContain('horário marcado');
    expect(depois[2]).toBe('00020126PIX-NORMAL');
  });

  // D4c (mig 455 — protótipo, parte 2, G4 e G5): a loja FECHADA hoje (só abre amanhã), com "Aceitar pedido agendado"
  // ligado e o Pix online no cardápio. O Regem pergunta o horário com os livres, o atendente marca, a retirada passa,
  // só o Pix serve, o resumo mostra o horário e o registro grava o agendamento e manda o código Pix sozinho.
  it('pedido agendado pelo atendente: a loja fechada pergunta o horário, só o Pix, o resumo com o horário e o Pix ao registrar', async () => {
    const l = await loja();
    const amanha = (emSaoPaulo(new Date()).semana + 1) % 7;
    await q(
      `update cardapio_config set horarios = $2::jsonb, agendado_ativo = true, agendado_antecedencia_min = 45, agendado_dias = 1,
         agendado_limite_janela = 4 where tenant_id = $1`,
      [l.t, JSON.stringify([{ dia: amanha, ativo: true, abre: '00:00', fecha: '23:59' }])],
    );
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 4 });
    let r: any = await robo.mexerNosItens(c, { acao: 'fechar' });
    // Fechada agora: a pergunta é o horário, com os livres de amanhã (no máximo 9).
    expect(r.pedido.proximo).toMatchObject({ campo: 'horario' });
    const opcoes: string[] = r.pedido.proximo.opcoes;
    expect(opcoes.length).toBeGreaterThan(0);
    expect(opcoes.length).toBeLessThanOrEqual(9);
    // A hora de 01 a 11 vem com "da manhã" (ERR-1249): o rótulo volta ao mesmo horário, sem a dúvida.
    expect(opcoes.every((o) => /^Amanhã \d{2}:\d{2}( da manhã)?$/.test(o))).toBe(true);
    const horaDe = (o: string) => (/\d{2}:\d{2}/.exec(o) as RegExpExecArray)[0];
    // Sem horário, a retirada fechada não passa; hoje não tem horário (a loja não abre).
    expect(await robo.definirEntrega(c, { tipo: 'retirada' })).toMatchObject({ ok: false, motivo: 'fechado' });
    expect(await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'hoje 20:00' })).toMatchObject({ ok: false, motivo: 'horario' });
    expect(await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'no almoço' })).toMatchObject({ ok: false, motivo: 'horario' });
    // O toque na primeira opção marca; a retirada passa.
    r = await robo.mexerNosItens(c, { acao: 'agendar', observacao: opcoes[0] });
    expect(r.ok).toBe(true);
    expect(r.pedido.agendadoPara).toBe(`${AMANHA}, ${horaDe(opcoes[0])}`);
    r = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r.ok).toBe(true);
    await robo.definirNome(c, { nome: 'Bia' });
    // G5: só o Pix — o dinheiro não serve.
    r = await robo.definirPagamento(c, { forma: 'dinheiro' });
    expect(r).toMatchObject({ ok: false });
    expect(r.pedido.proximo).toMatchObject({ campo: 'pagamento', opcoes: ['Pix — pague agora, pelo código que mandamos'] });
    r = await robo.definirPagamento(c, { forma: 'Pix — pague agora, pelo código que mandamos' });
    expect(r.pedido).toMatchObject({ podeRegistrar: true, resumoEnviado: true });
    expect(enviados[enviados.length - 1].texto).toContain(`🕒 *Agendado para ${AMANHA}, ${horaDe(opcoes[0])}*`);

    // "Pode registrar": grava o agendamento e a marca; o Pix sai sozinho (texto e, numa mensagem só, o código).
    expect(await l.responder('Pode registrar')).toBe(true);
    const espiao = jest
      .spyOn(cardapio, 'pagarPedidoPublico')
      .mockResolvedValueOnce({ ok: true, statusPagamento: 'aguardando', pix: { qrCode: '00020126PIX-DE-TESTE', qrCodeBase64: null, ticketUrl: null } } as any);
    const antesDoRegistro = enviados.length;
    const reg: any = await robo.registrar(c, {});
    espiao.mockRestore();
    expect(reg).toMatchObject({ ok: true, pixEnviado: true });
    expect(reg.orientacao).toContain('O código Pix JÁ FOI ENVIADO');
    const [ped] = await q(`select * from pedido_externo where tenant_id = $1`, [l.t]);
    expect(ped).toMatchObject({ tipo: 'retirada', forma_pagamento: 'pix', retirada_tipo: 'agendado' });
    expect(emSaoPaulo(new Date(ped.agendamento)).hora).toBe(horaDe(opcoes[0]));
    const depois = enviados.slice(antesDoRegistro).map((e) => e.texto);
    expect(depois).toHaveLength(3); // o resumo final, o texto do Pix e o código
    expect(depois[1]).toContain('Aqui está o Pix de R$ 24,00');
    expect(depois[2]).toBe('00020126PIX-DE-TESTE');

    // C11 da rodada das 19h37 de 31/12/2026: pago e aceito pela loja, mas a cozinha só começa amanhã — o `ver_pedido` não diz "em produção".
    await q(`update pedido_externo set status = 'confirmado', status_pagamento = 'pago' where id = $1`, [ped.id]);
    const situacao = ((await robo.ver(c)) as any).pedidoFeito.situacao;
    expect(situacao).toContain('AGENDADO');
    expect(situacao).toContain('Ainda não está em produção');
    await q(`update pedido_externo set status = $2, status_pagamento = $3 where id = $1`, [ped.id, ped.status, ped.status_pagamento]);

    // G6 pela conversa: o horário do pedido registrado muda pelo serviço da página (o aviso "horário mudou" sai de lá).
    const outro = opcoes.find((o) => o !== opcoes[0]) ?? opcoes[0];
    r = await robo.mexerNosItens(c, { acao: 'pedido_horario', observacao: 'no almoço' });
    expect(r).toMatchObject({ ok: false, motivo: 'horario' });
    r = await robo.mexerNosItens(c, { acao: 'pedido_horario', observacao: outro });
    expect(r).toMatchObject({ ok: true, numero: String(ped.display_id), agendadoPara: `${AMANHA}, ${horaDe(outro)}` });
    const [mudou] = await q(`select agendamento from pedido_externo where id = $1`, [ped.id]);
    expect(emSaoPaulo(new Date(mudou.agendamento)).hora).toBe(horaDe(outro));
    // Cancelar: sem o "Sim, cancelar" do cliente, só a pergunta com os botões; com ele, cancela pelo serviço da página.
    r = await robo.mexerNosItens(c, { acao: 'cancelar_agendado' });
    expect(r).toMatchObject({ ok: false, motivo: 'confirmar_cancelamento', opcoes: ['Sim, cancelar', 'Não, manter'] });
    expect((await q(`select status from pedido_externo where id = $1`, [ped.id]))[0].status).not.toBe('cancelado');
    r = await robo.mexerNosItens(c, { acao: 'cancelar_agendado', observacao: 'Sim, cancelar' });
    expect(r).toMatchObject({ ok: true, cancelado: true });
    expect((await q(`select status from pedido_externo where id = $1`, [ped.id]))[0].status).toBe('cancelado');
    // Nada mais agendado deste número.
    expect(await robo.mexerNosItens(c, { acao: 'pedido_horario', observacao: outro })).toMatchObject({ ok: false, motivo: 'sem_agendado' });
  });

  // Regra do dono (28/11/2026, teste no celular): "agendar para as 8 horas" numa loja que atende à noite é 20:00 — o
  // atendente tinha entendido 8 da manhã. O Regem escolhe a leitura pelo horário de atendimento (no agendar E no mudar o
  // horário do registrado) e diz ao atendente o horário entendido.
  it('"8 horas" vale pelo horário de atendimento: a loja da noite agenda às 20:00 e muda "9 horas" para 21:00', async () => {
    const l = await loja();
    const amanha = (emSaoPaulo(new Date()).semana + 1) % 7;
    await q(
      `update cardapio_config set horarios = $2::jsonb, agendado_ativo = true, agendado_antecedencia_min = 45, agendado_dias = 1,
         agendado_limite_janela = 4 where tenant_id = $1`,
      [l.t, JSON.stringify([{ dia: amanha, ativo: true, abre: '18:00', fecha: '23:59' }])],
    );
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 4 });
    // "8 horas": a loja não atende às 08:00 → 20:00, e o atendente recebe o que o cliente disse e o que ficou.
    let r: any = await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'amanhã às 8 horas' });
    expect(r.ok).toBe(true);
    expect(r.pedido.agendadoPara).toBe(`${AMANHA}, 20:00`);
    expect(JSON.stringify(r)).toContain('O cliente disse 08:00; pelo horário de atendimento da loja, ficou 20:00');
    // "8 da manhã" dito com todas as letras: não vira 20:00 — a recusa da loja fechada, com os livres mais perto.
    r = await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'amanhã 8 da manhã' });
    expect(r).toMatchObject({ ok: false, motivo: 'horario' });
    expect(r.sugestoes?.length).toBeGreaterThan(0);
    expect(r.pedido.agendadoPara).toBe(`${AMANHA}, 20:00`); // ficou como estava

    r = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r.ok).toBe(true);
    await robo.definirNome(c, { nome: 'Bia' });
    r = await robo.definirPagamento(c, { forma: 'Pix — pague agora, pelo código que mandamos' });
    expect(r.pedido).toMatchObject({ podeRegistrar: true, resumoEnviado: true });
    expect(await l.responder('Pode registrar')).toBe(true);
    const espiao = jest
      .spyOn(cardapio, 'pagarPedidoPublico')
      .mockResolvedValueOnce({ ok: true, statusPagamento: 'aguardando', pix: { qrCode: '00020126PIX-8H', qrCodeBase64: null, ticketUrl: null } } as any);
    const reg: any = await robo.registrar(c, {});
    espiao.mockRestore();
    expect(reg).toMatchObject({ ok: true });
    const [ped] = await q(`select * from pedido_externo where tenant_id = $1`, [l.t]);
    expect(emSaoPaulo(new Date(ped.agendamento)).hora).toBe('20:00');

    // Mudar o horário do registrado: "9 horas" também é 21:00.
    r = await robo.mexerNosItens(c, { acao: 'pedido_horario', observacao: 'amanhã 9 horas' });
    expect(r).toMatchObject({ ok: true, agendadoPara: `${AMANHA}, 21:00` });
    // C11 da 21ª rodada (ERR-1407): a hora em que a cozinha começa vem do Regem (a do aviso), antes das 21:00.
    expect(r.cozinhaComecaAs).toMatch(/^\d{2}:\d{2}$/);
    expect(r.cozinhaComecaAs < '21:00').toBe(true);
    expect(r.orientacao).toContain('cozinhaComecaAs');
    // ERR-2073: o aviso já levou tudo; pedir "confirme" fazia a IA repetir o dia e a hora logo embaixo dele (C11 em cinco rodadas).
    expect(r.orientacao).toContain('só uma despedida curta, sem número, dia nem hora');
    const [mudou] = await q(`select agendamento from pedido_externo where id = $1`, [ped.id]);
    expect(emSaoPaulo(new Date(mudou.agendamento)).hora).toBe('21:00');

    // C11 da rodada das 22h35 de 31/12/2026: a hora sem o dia é a do dia do PEDIDO — era lida como hoje, com a loja fechada, e recusada.
    r = await robo.mexerNosItens(c, { acao: 'pedido_horario', observacao: 'Sim, mudar para 21h30' });
    expect(r).toMatchObject({ ok: true, mudou: true, agendadoPara: `${AMANHA}, 21:30` });
  });

  // C11 da rodada das 22h35 de 31/12/2026, pelo serviço do cardápio: a madrugada dita à noite, na virada do ano, com a ocupação do dia dela.
  it('"02h15" dito às 22:40 numa loja que atende até as 5 marca a madrugada que vem, e o limite dela conta', async () => {
    const l = await loja();
    await q(
      `update cardapio_config set horarios = $2::jsonb, agendado_ativo = true, agendado_antecedencia_min = 45, agendado_dias = 1,
         agendado_limite_janela = 2 where tenant_id = $1`,
      [l.t, JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, ativo: true, abre: '19:30', fecha: '05:00' })))],
    );
    jest.useFakeTimers({
      now: new Date('2026-12-31T22:40:00-03:00'),
      doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    try {
      expect(await cardapio.horarioParaORobo(l.token, '02h15', 'retirada')).toMatchObject({ ok: true, valor: '2027-01-01T02:15' });
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, status, tipo, retirada_tipo, agendamento)
         select $1, $2, 'cardapio', $3 || n, 'confirmado', 'retirada', 'agendado', '2027-01-01T02:15:00-03:00' from generate_series(1, 2) n`,
        [l.t, l.u, `teste-${randomUUID()}`],
      );
      expect(await cardapio.horarioParaORobo(l.token, '02h15', 'retirada')).toMatchObject({
        ok: false,
        motivo: 'esgotada',
        sugestoes: ['Amanhã 02:00 da manhã', 'Amanhã 02:30 da manhã'],
      });
    } finally {
      jest.useRealTimers();
    }
  });

  // B16 da rodada das 22h35 de 31/12/2026: "desisti" com o pedido ainda em montagem. A IA mandou cancelar o pedido FEITO, ouviu "não
  // achei pedido", disse "cancelei" ao cliente, e o carrinho seguiu aberto com o X-Bacon.
  it('cancelar o pedido feito de quem só tem pedido em montagem cancela o que está em montagem, e diz isso à IA', async () => {
    const l = await loja();
    const c = await l.ctx();
    // Sem nada em montagem: a recusa de sempre.
    expect(await robo.mexerNosItens(c, { acao: 'cancelar_pedido_feito' })).toMatchObject({ ok: false, motivo: 'sem_pedido' });
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 2 });
    const r: any = await robo.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar: desisti' });
    expect(r).toMatchObject({ ok: true, cancelado: true, feito: 'pedido em montagem cancelado' });
    expect(r.orientacao).toContain('EM MONTAGEM');
    expect((await q(`select status from robo_carrinho where tenant_id = $1`, [l.t])).map((x: any) => x.status)).toEqual(['cancelado']);
    // Com um pedido de outro canal em andamento, a resposta é sobre ele, e o que está em montagem fica.
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 1 });
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, numero, status, tipo, cliente_telefone)
       values ($1, $2, 'ifood', $3, '4321', '7', 'confirmado', 'entrega', $4)`,
      [l.t, l.u, `teste-${randomUUID()}`, CELULAR],
    );
    const outro: any = await robo.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar' });
    expect(outro.ok).toBe(false);
    expect(outro.motivo).not.toBe('sem_pedido');
    expect(await q(`select 1 from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t])).toHaveLength(1);
  });

  it('"8 horas" com a loja atendendo de manhã e à noite: o atendente pergunta, com as duas opções, e a escolhida marca', async () => {
    const l = await loja();
    const amanha = (emSaoPaulo(new Date()).semana + 1) % 7;
    await q(
      `update cardapio_config set horarios = $2::jsonb, agendado_ativo = true, agendado_antecedencia_min = 45, agendado_dias = 1,
         agendado_limite_janela = 4 where tenant_id = $1`,
      [l.t, JSON.stringify([{ dia: amanha, ativo: true, abre: '07:00', fecha: '23:59' }])],
    );
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 2 });
    let r: any = await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'amanhã 8 horas' });
    expect(r).toMatchObject({ ok: false, motivo: 'horario', sugestoes: ['Amanhã 08:00 da manhã', 'Amanhã 20:00'] });
    expect(r.comoResponder).toContain('de manhã ou à noite');
    expect(r.pedido.agendadoPara ?? null).toBeNull(); // nada marcado
    // O toque em cada opção marca sem perguntar de novo.
    r = await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'Amanhã 08:00 da manhã' });
    expect(r.ok).toBe(true);
    expect(r.pedido.agendadoPara).toBe(`${AMANHA}, 08:00`);
    r = await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'Amanhã 20:00' });
    expect(r.pedido.agendadoPara).toBe(`${AMANHA}, 20:00`);
  });

  // ERR-1249 (a 8ª rodada da avaliação, 03/12/2026 — B11): "sexta às 10:00" numa loja que abre às 10:00 — a dúvida oferecia
  // "10:00 da manhã" (sem vaga: a cozinha começaria antes de abrir), escolhida vinha "não está livre, 10:45 ou 11:00?", e o
  // "Amanhã 10:45" escolhido voltava como "10:45 da manhã ou 22:45?".
  it('a dúvida de manhã ou à noite oferece só horário com vaga, e a opção escolhida marca sem perguntar de novo', async () => {
    const l = await loja();
    const amanha = (emSaoPaulo(new Date()).semana + 1) % 7;
    await q(
      `update cardapio_config set horarios = $2::jsonb, agendado_ativo = true, agendado_antecedencia_min = 45, agendado_dias = 1,
         agendado_limite_janela = 4 where tenant_id = $1`,
      [l.t, JSON.stringify([{ dia: amanha, ativo: true, abre: '10:00', fecha: '23:59' }])],
    );
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 2 });
    let r: any = await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'amanhã às 10:00' });
    expect(r).toMatchObject({ ok: false, motivo: 'horario', sugestoes: ['Amanhã 10:45 da manhã', 'Amanhã 22:00'] });
    expect(r.mensagem).toContain('às 10:00 não há vaga — o mais perto é 10:45');
    expect(r.mensagem).not.toMatch(/^A loja atende às/);
    expect(r.pedido.agendadoPara ?? null).toBeNull();
    // A opção da manhã, como veio: marca de primeira — sem "10:45 da manhã ou 22:45?".
    r = await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'Amanhã 10:45 da manhã' });
    expect(r.ok).toBe(true);
    expect(r.pedido.agendadoPara).toBe(`${AMANHA}, 10:45`);
  });

  // Teste do dono (29/11/2026): "amanhã às 19h30" dito ANTES de "entrega ou retirada", numa loja que abre às 19:00 — o
  // Regem conferia como entrega (40 min de preparo → o primeiro é 19:45) e recusava, e a retirada (20 min) cabia. E
  // "onze e meia" por extenso não era entendido.
  it('o horário dito antes do tipo: serve só para retirar fica, com o aviso; a entrega depois recusa e a retirada passa', async () => {
    const l = await loja();
    const amanha = (emSaoPaulo(new Date()).semana + 1) % 7;
    await q(
      `update cardapio_config set horarios = $2::jsonb, agendado_ativo = true, agendado_antecedencia_min = 45, agendado_dias = 1,
         agendado_limite_janela = 4, tempo_entrega_min = 40, tempo_retirada_min = 20, tipo_retirada = true where tenant_id = $1`,
      [l.t, JSON.stringify([{ dia: amanha, ativo: true, abre: '19:00', fecha: '23:59' }])],
    );
    const c = await l.ctx();
    // A consulta já diz ao atendente para passar a hora ao sistema (com a loja aceitando agendar e nada marcado).
    expect((await robo.ver(c)).comoAgendar).toContain('mexer_no_pedido com acao = agendar');
    // LIC-758 (.f65): a orientação diz o que fazer, sem as frases proibidas escritas.
    expect((await robo.ver(c)).comoAgendar).toContain('quem diz se o horário serve (e se é de dia ou de noite) é a resposta do sistema');
    expect((await robo.ver(c)).comoAgendar).not.toMatch(/nunca diga/i);
    // A hora antes dos itens e do tipo: serve para a retirada, não para a entrega — fica, com o aviso e os da entrega.
    let r: any = await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'amanhã às 19h30' });
    expect(r.ok).toBe(true);
    expect(r.pedido.agendadoPara).toBe(`${AMANHA}, 19:30`);
    expect(JSON.stringify(r)).toContain('este horário serve só para RETIRAR na loja');
    expect(JSON.stringify(r)).toContain('para entrega, os mais perto são Amanhã 19:45');
    expect((await robo.ver(c)).comoAgendar).toBeUndefined(); // já marcado
    await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata', quantidade: 2 });
    // A entrega confere o horário marcado de novo: não serve — nada muda, com os horários da entrega.
    r = await robo.definirEntrega(c, { tipo: 'entrega' });
    expect(r).toMatchObject({ ok: false, motivo: 'horario', mensagem: 'O horário das 19:30 não está disponível para entrega.' });
    expect(r.sugestoes).toContain('Amanhã 19:45');
    expect(r.comoResponder).toContain('(serve para retirada)');
    expect(r.comoResponder).toContain('retirar na loja no horário marcado');
    expect(r.pedido.agendadoPara).toBe(`${AMANHA}, 19:30`);
    // A retirada passa no horário marcado.
    r = await robo.definirEntrega(c, { tipo: 'retirada' });
    expect(r.ok).toBe(true);
    expect(r.pedido.agendadoPara).toBe(`${AMANHA}, 19:30`);
    // Com o tipo escolhido, a hora que só serve para o outro tipo é recusada (não fica "só para retirar").
    r = await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'amanhã às 19h15' });
    expect(r).toMatchObject({ ok: false, motivo: 'horario' }); // a retirada começa às 19:00 + 20 min → 19:30
    // Por extenso: "onze e meia" numa loja da noite é 23:30.
    r = await robo.mexerNosItens(c, { acao: 'agendar', observacao: 'amanhã às onze e meia' });
    expect(r.ok).toBe(true);
    expect(r.pedido.agendadoPara).toBe(`${AMANHA}, 23:30`);
  });

  // Q4 (30/11/2026 — o dono: "atendente entender localização e conseguir auxiliar cadastro de endereço através de
  // localização enviada no WhatsApp… perguntar e confirmar ao final… ponto de referência é importante pedir"): só a
  // localização volta com a rua mais perto pelo NOSSO OSRM (de mentira aqui) e o que falta perguntar; nada fica gravado; com
  // as respostas, o endereço entra com o ponto do cliente. Na loja por distância, fora da área responde antes de perguntar.
  it('Q4: só a localização — a rua pelo mapa e o que perguntar, nada gravado; com as respostas entra com o ponto; fora da área antes', async () => {
    const antesOsrm = process.env.OSRM_URL;
    process.env.OSRM_URL = 'http://osrm.teste';
    const pedidas: string[] = [];
    const espiao = jest.spyOn(global, 'fetch').mockImplementation((async (url: any) => {
      const u = new URL(String(url));
      pedidas.push(u.pathname);
      if (u.hostname === 'osrm.teste' && u.pathname.startsWith('/nearest/v1/driving/'))
        return new Response(JSON.stringify({ code: 'Ok', waypoints: [{ name: 'Rua das Flores', distance: 12.5, location: [-43.17, -22.9] }] }), { status: 200 });
      throw new Error('sem rede no teste'); // rota e geocodificador: caem no plano B (linha reta)
    }) as any);
    try {
      const l = await loja();
      const c = await l.ctx();
      const conversa = { instancia: l.instancia, phoneNumberId: '', de: CELULAR, nome: '', cardapioToken: l.token, ficha: '' };
      const corpo = (entrada: any) => (pedidoDaFerramenta('definir_entrega', entrada, conversa) as any).corpo;
      const vazio = { tipo: 'entrega', endereco: 0, rua: '', numero: '', bairro: '', referencia: '' };
      await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'xbacon', adicionais: ['bacon'] });
      await robo.mexerNosItens(c, { acao: 'fechar' });

      // loja por bairro: a rua do mapa, e o bairro entra no que perguntar
      let r: any = await robo.definirEntrega(c, corpo({ ...vazio, localizacao: '[localização] -22.9068,-43.1729' }));
      expect(r).toMatchObject({ ok: false, motivo: 'endereco', pelaLocalizacao: { rua: 'Rua das Flores' } });
      expect(r.pelaLocalizacao.atende).toBeUndefined(); // por bairro, o ponto não decide a área
      expect(r.perguntar).toEqual(expect.arrayContaining(['se é na Rua das Flores', 'o número', 'o ponto de referência', 'o bairro']));
      expect(pedidas.filter((p) => p.startsWith('/nearest/v1/driving/-43.1729,-22.9068'))).toHaveLength(1); // lng,lat
      const [antesDasRespostas] = (await q(`select entrega from robo_carrinho where tenant_id = $1`, [l.t])) as any[];
      expect(antesDasRespostas?.entrega?.rua ?? null).toBeNull(); // nada gravado: nem a rua do mapa

      // as respostas do cliente com a mesma localização: entra, com o ponto dele
      r = await robo.definirEntrega(
        c,
        corpo({ ...vazio, rua: 'Rua das Flores', numero: '45', bairro: 'centro', referencia: 'apto 302, em frente à padaria', localizacao: '[localização] -22.9068,-43.1729' }),
      );
      expect(r.ok).not.toBe(false);
      expect(r.pedido.entrega).toMatchObject({ tipo: 'entrega', endereco: 'Rua das Flores, 45 · Centro · ref: apto 302, em frente à padaria' });
      const [car] = (await q(`select entrega from robo_carrinho where tenant_id = $1 order by atualizado_em desc limit 1`, [l.t])) as any[];
      expect([Number(car?.entrega?.lat), Number(car?.entrega?.lng)]).toEqual([-22.9068, -43.1729]);

      // depois do endereço dito, outra localização sozinha não apaga a rua (como antes): não volta a perguntar
      r = await robo.definirEntrega(c, corpo({ ...vazio, localizacao: '[localização] -22.9100,-43.1800' }));
      expect(r.ok).not.toBe(false);

      // loja por distância: fora da última faixa, o "não cobre" vem ANTES de perguntar o número
      const l2 = await loja();
      await q(`update cardapio_config set area_modo = 'raio', end_lat = -22.9068, end_lng = -43.1729, raios = '[{"ateKm":3,"taxa":5}]'::jsonb where tenant_id = $1`, [l2.t]);
      const c2 = await l2.ctx();
      const conversa2 = { ...conversa, instancia: l2.instancia, cardapioToken: l2.token };
      const corpo2 = (entrada: any) => (pedidoDaFerramenta('definir_entrega', entrada, conversa2) as any).corpo;
      await robo.mexerNosItens(c2, { acao: 'adicionar', produto: 'xbacon', adicionais: ['bacon'] });
      await robo.mexerNosItens(c2, { acao: 'fechar' });
      espiao.mockImplementation((async (url: any) => {
        const u = new URL(String(url));
        if (u.pathname.startsWith('/nearest/')) return new Response(JSON.stringify({ code: 'Ok', waypoints: [{ name: 'Av. Longe', distance: 5 }] }), { status: 200 });
        throw new Error('sem rede no teste');
      }) as any);
      r = await robo.definirEntrega(c2, corpo2({ ...vazio, localizacao: '[localização] -23.0500,-43.5000' })); // ~ 40 km em linha reta
      expect(r).toMatchObject({ ok: false, motivo: 'fora_da_area' });
      // dentro da faixa: atende, e o bairro NÃO entra no que perguntar (a área é pelo ponto)
      r = await robo.definirEntrega(c2, corpo2({ ...vazio, localizacao: '[localização] -22.9100,-43.1750' }));
      expect(r).toMatchObject({ ok: false, motivo: 'endereco', pelaLocalizacao: { rua: 'Av. Longe', atende: true } });
      expect(r.perguntar).not.toContain('o bairro');
      // o OSRM fora: a recusa diz que falta a rua — sem inventar nome
      espiao.mockImplementation((async () => {
        throw new Error('OSRM fora');
      }) as any);
      r = await robo.definirEntrega(c2, corpo2({ ...vazio, localizacao: '[localização] -22.9100,-43.1750' }));
      expect(r).toMatchObject({ ok: false, motivo: 'endereco', pelaLocalizacao: { rua: null, atende: true } });
      expect(r.perguntar[0]).toBe('a rua');
    } finally {
      espiao.mockRestore();
      if (antesOsrm === undefined) delete process.env.OSRM_URL;
      else process.env.OSRM_URL = antesOsrm;
    }
  });

  // A BEBIDA ALCOÓLICA PELA INTERNET (AP4): o cardápio digital já sem ela, como o `menu` a entrega na loja que escolheu (provado em
  // `bebida-do-cardapio-pg.spec.ts`). O atendente tem de saber o motivo em toda ferramenta: nunca "acabou", nunca "não achei".
  describe('a bebida alcoólica que saiu da internet', () => {
    const comAEscolha = async (l: Awaited<ReturnType<typeof loja>>) => {
      const cat = (await q(`select id from categoria_produto where tenant_id = $1 and nome = 'Bebidas'`, [l.t]))[0].id;
      const cerveja = (await q(
        `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque, disponivel_cardapio) values ($1,'Cerveja long neck',$2,12,false,false,true) returning id`,
        [l.t, cat],
      ))[0].id as string;
      const deVerdade = cardapio.menu.bind(cardapio);
      let como: 'vende' | 'fora' | 'so_retirada' = 'vende';
      const espia = jest.spyOn(cardapio, 'menu').mockImplementation(async (...a: any[]) => {
        const m: any = await (deVerdade as any)(...a);
        const bebida = { aviso: 'Só para maiores de 18 anos.', soRetirada: como === 'so_retirada' };
        const doCardapio = m.produtos.filter((p: any) => como !== 'fora' || p.id !== cerveja).map((p: any) => (p.id === cerveja ? { ...p, bebidaAlcoolica: bebida } : p));
        return { ...m, produtos: doCardapio, robo: { ...m.robo, bebida: { como, fora: como === 'fora' ? [{ id: cerveja, nome: 'Cerveja long neck' }] : [] } } };
      });
      return { virou: (c: typeof como) => void (como = c), fim: () => espia.mockRestore() };
    };

    it('na loja que tirou: o motivo ao pedir, ao pedir pelo nome genérico e no pedido montado antes; o resto segue', async () => {
      const l = await loja();
      const b = await comAEscolha(l);
      try {
        const c = await l.ctx();
        expect(((await robo.ver(c)) as any).bebidaAlcoolica).toBeUndefined();
        await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'xbacon', adicionais: ['bacon'] });
        let r: any = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'cerveja long neck' });
        expect(r.pedido.itens).toHaveLength(2);

        b.virou('fora');
        const visto: any = await robo.ver(c);
        expect(visto.bebidaAlcoolica).toContain('é vendida só na loja');
        expect(visto.pedido.avisos).toContain(`O item 2 (Cerveja long neck) sai do pedido. ${BEBIDA_SO_NA_LOJA_AO_ATENDENTE}`);
        expect(visto.pedido.podeRegistrar).toBe(false);
        for (const produto of ['cerveja long neck', 'uma cerveja', 'chope'])
          expect(await robo.mexerNosItens(c, { acao: 'adicionar', produto })).toMatchObject({ ok: false, motivo: 'bebida', mensagem: BEBIDA_SO_NA_LOJA_AO_ATENDENTE });
        // O que não é bebida continua com a resposta de sempre.
        expect(await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'pizza' })).toMatchObject({ ok: false, motivo: 'produto_nao_encontrado' });
        r = await robo.mexerNosItens(c, { acao: 'remover', linha: 2 });
        expect(r.pedido.itens).toHaveLength(1);
        expect(r.pedido.avisos.join(' ')).not.toContain('Bebida alcoólica');
        r = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'coca lata' });
        expect(r.ok).not.toBe(false);
      } finally {
        b.fim();
      }
    });

    it('na loja que só retira: com a entrega escolhida ela não entra; para retirar, entra', async () => {
      const l = await loja();
      const b = await comAEscolha(l);
      try {
        const c = await l.ctx();
        b.virou('so_retirada');
        expect(((await robo.ver(c)) as any).bebidaAlcoolica).toContain('RETIRAR');
        await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'xbacon', adicionais: ['bacon'] });
        await robo.mexerNosItens(c, { acao: 'fechar' });
        await robo.definirEntrega(c, { tipo: 'entrega', rua: 'Rua A', numero: '10', bairro: 'centro' });
        expect(await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'cerveja long neck' })).toMatchObject({ ok: false, motivo: 'bebida', mensagem: BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE });
        await robo.definirEntrega(c, { tipo: 'retirada' });
        const r: any = await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'cerveja long neck' });
        expect(r.pedido.itens.map((i: any) => i.item)).toContain('Cerveja long neck');
      } finally {
        b.fim();
      }
    });
  });

  // A revisão de 22/12 (ERR-1873): a rua fora do mapa com o bairro na área — a recusa da referência não grava o endereço; ela
  // devolve a rua, o número e o bairro escritos, e a chamada que segue o `comoResponder` entra pela área do bairro.
  it('rua fora do mapa: a recusa da referência leva o endereço escrito e a chamada seguinte entra pela área do bairro', async () => {
    const l = await loja();
    const quadrado: [number, number][] = [[-10.4, -40.4], [-10.4, -40.1], [-10.6, -40.1], [-10.6, -40.4]];
    await cardapio.setAreas(l.t, l.u, [{ nome: 'Área de teste', poligono: quadrado, taxa: 6, ativo: true }], { id: null, perfil: 'presidente' });
    await q(`update cardapio_config set area_modo = 'mapa', end_lat = -10.5, end_lng = -40.25 where tenant_id = $1`, [l.t]);
    esquecerBuscasDoMapa();
    const esperarAntes = relogioDaBusca.esperar;
    relogioDaBusca.esperar = async () => undefined;
    // o mapa falso: a rua não existe; o bairro "Jardim Um" fica inteiro no meio da área (desde 22/12/2026 o mapa manda o
    // contorno, GeoJSON em [lng, lat]); o "Jardim Cortado" passa da borda de cima da área
    const quadradoEm = (lat: number, lng: number, meio: number) => ({
      type: 'Polygon',
      coordinates: [[[lng - meio, lat - meio], [lng + meio, lat - meio], [lng + meio, lat + meio], [lng - meio, lat + meio], [lng - meio, lat - meio]]],
    });
    const espiao = jest.spyOn(global, 'fetch').mockImplementation((async (url: any) => {
      const busca = new URL(String(url)).searchParams.get('q') ?? '';
      const achou = busca.startsWith('Jardim Um')
        ? [{ lat: '-10.5', lon: '-40.25', geojson: quadradoEm(-10.5, -40.25, 0.005) }]
        : busca.startsWith('Jardim Cortado')
          ? [{ lat: '-10.42', lon: '-40.25', geojson: quadradoEm(-10.42, -40.25, 0.05) }]
          : [];
      return new Response(JSON.stringify(achou), { status: 200 });
    }) as any);
    try {
      const c = await l.ctx();
      const conversa = { instancia: l.instancia, phoneNumberId: '', de: CELULAR, nome: '', cardapioToken: l.token, ficha: '' };
      const corpo = (entrada: any) => (pedidoDaFerramenta('definir_entrega', entrada, conversa) as any).corpo;
      const vazio = { tipo: 'entrega', endereco: 0, rua: '', numero: '', bairro: '', referencia: '' };
      await robo.mexerNosItens(c, { acao: 'adicionar', produto: 'xbacon', adicionais: ['bacon'] });
      await robo.mexerNosItens(c, { acao: 'fechar' });
      // O bairro cortado pelas áreas (22/12/2026): o centro está na área, mas a área pega só uma parte do bairro — pede a
      // localização e diz isso, sem nunca "não entregamos".
      let r: any = await robo.definirEntrega(c, corpo({ ...vazio, rua: 'Rua Sem Mapa', numero: '10', bairro: 'Jardim Cortado', referencia: 'portão azul' }));
      expect(r).toMatchObject({ ok: false, motivo: 'localizacao', precisa: 'localizacao', coberturaDoBairro: 'parte' });
      expect(JSON.stringify(r)).toContain('pega só uma parte do bairro');
      r = await robo.definirEntrega(c, corpo({ ...vazio, rua: 'Rua Sem Mapa', numero: '10', bairro: 'Jardim Um' }));
      expect(r).toMatchObject({ ok: false, motivo: 'referencia', peloBairro: 'Jardim Um', tem: { rua: 'Rua Sem Mapa', numero: '10', bairro: 'Jardim Um' } });
      expect(r.comoResponder).toContain('rua = "Rua Sem Mapa", numero = "10", bairro = "Jardim Um"');
      r = await robo.definirEntrega(c, corpo({ ...vazio, rua: 'Rua Sem Mapa', numero: '10', bairro: 'Jardim Um', referencia: 'portão azul' }));
      expect(r.ok).not.toBe(false);
      expect(r.pedido.entrega.endereco).toContain('Rua Sem Mapa, 10');
    } finally {
      espiao.mockRestore();
      relogioDaBusca.esperar = esperarAntes;
      esquecerBuscasDoMapa();
    }
  });
});
