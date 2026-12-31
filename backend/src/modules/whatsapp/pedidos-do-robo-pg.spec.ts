import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { assinarConversa } from '../../common/conversa-do-robo';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { WhatsappService } from './whatsapp.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS PEDIDOS QUE O ROBÔ VÊ SÃO OS DO CLIENTE DA CONVERSA (16/11/2026 — o documento "Atendente virtual — Mister Burguer" do
// dono: "separação de acesso: vincular ferramentas ao cliente e à loja no servidor" e "não revele informações de outros
// clientes"), contra o Postgres real:
//  • a lista (`publico/bot/pedidos`) casa pela CHAVE do telefone — antes, os últimos 8 dígitos com `ilike`: o mesmo número
//    noutro DDD trazia os pedidos de outra pessoa; o telefone gravado com +55, parênteses e traço continua casando;
//  • com a FICHA da conversa, o telefone é o dela (nunca o parâmetro que a IA escreve); a ficha de outra empresa não vale;
//  • o status pelo número (`publico/bot/pedido-status`) só acha o pedido do telefone da conversa — o de outro cliente volta
//    como "não achei", igual a um número que não existe (antes, sem casar o telefone, valia o 1º da lista); o Direct (`ig:`)
//    não vê pedido.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pedidos-do-robo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const SENHA = 'senha-do-robo-pedidos';
const CLIENTE = '5521987654321'; // o cliente da conversa
const VIZINHO = '11987654321'; // os mesmos 8 últimos dígitos, outro DDD: outra pessoa

descrever('os pedidos que o robô vê (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const wa = new WhatsappService(db);
  const antes = process.env.BOT_RESOLVER_SECRET;
  const empresas: string[] = [];
  let T = '';
  let INST = '';

  async function pedido(tenant: string, displayId: string, telefone: string) {
    await q(
      `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status)
       values ($1,'cardapio',$2,$3,'Cliente',$4,'retirada','[]'::jsonb,30,'entrega','confirmado')`,
      [tenant, `ref-${randomUUID()}`, displayId, telefone],
    );
  }

  beforeAll(async () => {
    process.env.BOT_RESOLVER_SECRET = SENHA;
    T = (await q(`insert into empresa (nome) values ('teste pedidos do robo') returning id`))[0].id;
    empresas.push(T);
    INST = `inst-${randomUUID()}`;
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, evolution_instancia) values ($1, null, $2, true, 'Loja', $3)`,
      [T, `tok-${randomUUID()}`, INST],
    );
    await pedido(T, '9101', '21987654321'); // do cliente
    await pedido(T, '9102', '+55 (21) 98765-4321'); // do cliente, escrito de outro jeito
    await pedido(T, '9103', VIZINHO); // do vizinho de outro DDD
  });
  afterAll(async () => {
    if (antes === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = antes;
    for (const t of ['pedido_envio', 'pedido_alteracao', 'pedido_externo', 'cardapio_config']) await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
    await q('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    await pool.end();
  });

  const numeros = (r: any[]) => r.map((p: any) => String(p.displayId ?? p.numero)).sort();

  it('a lista casa pela CHAVE do telefone: o vizinho de outro DDD não aparece; o número com +55 e máscara aparece', async () => {
    expect(numeros(await wa.pedidosPorTelefoneBot(INST, SENHA, CLIENTE))).toEqual(['9101', '9102']);
    expect(numeros(await wa.pedidosPorTelefoneBot(INST, SENHA, '552187654321'))).toEqual(['9101', '9102']); // sem o 9
    expect(numeros(await wa.pedidosPorTelefoneBot(INST, SENHA, `55${VIZINHO}`))).toEqual(['9103']);
    expect(await wa.pedidosPorTelefoneBot(INST, SENHA, '87654321')).toEqual([]); // sem DDD: não casa ninguém
  });

  it('com a FICHA da conversa, o telefone é o dela — nunca o parâmetro; a ficha de outra empresa não vale', async () => {
    expect(numeros(await wa.pedidosPorTelefoneBot(INST, SENHA, `55${VIZINHO}`, '', assinarConversa(T, CLIENTE)))).toEqual(['9101', '9102']);
    expect(numeros(await wa.pedidosPorTelefoneBot(INST, SENHA, `55${VIZINHO}`, '', assinarConversa(randomUUID(), CLIENTE)))).toEqual(['9103']);
    expect(numeros(await wa.pedidosPorTelefoneBot(INST, SENHA, '', '', assinarConversa(T, CLIENTE)))).toEqual(['9101', '9102']);
  });

  it('o status pelo número só acha o pedido do telefone da conversa; o de outro volta como "não achei"', async () => {
    expect(await wa.statusPedidoBot(INST, SENHA, CLIENTE, '9101')).toMatchObject({ encontrado: true, numero: '9101' });
    const doVizinho: any = await wa.statusPedidoBot(INST, SENHA, CLIENTE, '9103');
    const inexistente: any = await wa.statusPedidoBot(INST, SENHA, CLIENTE, '9999');
    expect(doVizinho).toEqual({ encontrado: false, texto: 'Não achei o pedido Nº 9103. Confere o número do pedido?' });
    expect(inexistente.encontrado).toBe(false);
    // a ficha manda: o parâmetro com o número do vizinho não abre o pedido dele
    expect(await wa.statusPedidoBot(INST, SENHA, `55${VIZINHO}`, '9101', '', assinarConversa(T, CLIENTE))).toMatchObject({ encontrado: true });
    expect(await wa.statusPedidoBot(INST, SENHA, `55${VIZINHO}`, '9103', '', assinarConversa(T, CLIENTE))).toMatchObject({ encontrado: false });
    // sem telefone nenhum (o fluxo antigo): o mais recente com o número, como antes
    expect(await wa.statusPedidoBot(INST, SENHA, '', '9103')).toMatchObject({ encontrado: true });
  });

  // A noite de 27/12/2026: o cliente pôs um item, o total subiu e a lista de itens ainda não mostrava — o atendente voltou atrás.
  it('a mudança que o cliente fez vai com o pedido dele, com o desfecho; o pedido de outro telefone nunca leva a do dono', async () => {
    const TEL = '21987650077';
    await pedido(T, '9301', TEL);
    const [{ id }] = await q(`select id from pedido_externo where tenant_id = $1 and display_id = '9301'`, [T]);
    const lista = async (tel = TEL) => (await wa.pedidosPorTelefoneBot(INST, SENHA, tel)) as any[];
    expect((await lista())[0]).not.toHaveProperty('mudancasDoCliente');
    await q(
      `insert into pedido_alteracao (id, tenant_id, pedido_id, origem, situacao, mudanca, pedido_do_cliente) values ($1,$2,$3,'robo','aplicada','{}'::jsonb,'➕ 1 Coca — R$ 15,00')`,
      [randomUUID(), T, id],
    );
    expect((await lista())[0].mudancasDoCliente).toEqual([
      { mudanca: '➕ 1 Coca — R$ 15,00', pedidaAs: expect.stringMatching(/^\d\dh\d\d$/), situacao: expect.stringContaining('já entrou no pedido') },
    ]);
    for (const p of await lista(CLIENTE)) expect(p).not.toHaveProperty('mudancasDoCliente');
    const [{ id: outro }] = await q(`select id from pedido_externo where tenant_id = $1 and display_id = '9101'`, [T]);
    expect(String(outro)).not.toBe(String(id));
  });

  // A noite de 23/12/2026 (ERR-1909): o servidor da loja aceita, o cliente recebe "pedido aceito" na hora e a situação daqui só muda
  // no ciclo do sync. O "cadê meu pedido?" logo depois não volta atrás ("recebemos, ele entra em preparo já já").
  it('o "novo" que a loja já aceitou (o aviso do aceite passou por aqui) está em produção, na lista e pelo número; os outros seguem como estão', async () => {
    const TEL = '21987650031';
    const novo = async (display: string, statusPagamento = 'na_entrega') =>
      (
        await q(
          `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status, status_pagamento)
           values ($1,'cardapio',$2,$3,'Cliente',$4,'retirada','[]'::jsonb,30,'entrega','novo',$5) returning id`,
          [T, `ref-${randomUUID()}`, display, TEL, statusPagamento],
        )
      )[0].id as string;
    const aceito = await novo('9201');
    await novo('9202');
    const aguardando = await novo('9203', 'aguardando');
    const aviso = (id: string, acao: string) =>
      q(`insert into pedido_envio (tenant_id, pedido_id, destino, acao, resultado) values ($1,$2,'cliente_whatsapp',$3,'enviado')`, [T, id, acao]);
    await aviso(aceito, 'confirmado');
    await aviso(aguardando, 'resumo_do_pedido'); // outro envio não é aceite
    const lista: any[] = await wa.pedidosPorTelefoneBot(INST, SENHA, TEL);
    const textos = Object.fromEntries(lista.map((p) => [String(p.displayId), p.statusTexto]));
    expect(textos['9201']).toContain('EM PRODUÇÃO');
    expect(textos['9202']).toContain('Recebemos seu pedido!');
    expect(textos['9203']).toContain('aguardando a confirmação do pagamento PIX');
    const pelo: any = await wa.pedidosPorTelefoneBot(INST, SENHA, TEL, '', undefined, { numero: '9201' });
    expect(pelo).toMatchObject({ achadoPor: 'deste_telefone', achado: { displayId: '9201' } });
    expect(pelo.achado.statusTexto).toContain('EM PRODUÇÃO');
  });

  // 22/12/2026 — regra do dono: "priorizar a numeração do pedido do primeiro número; o pedido externo só procurando quando o
  // cliente é do pedido externo" (`common/pedido-pelo-numero.ts`). Antes: `display_id = n OR numero = n`, os 5 mais recentes
  // de QUALQUER cliente e o telefone depois.
  it('o número na ordem do dono: o pedido do Regem primeiro; o código da outra plataforma só sem ele; o telefone antes do limite', async () => {
    const TEL = '21987650011';
    const SEM_PEDIDO = '21987650012';
    const ins = (canal: string, numero: number | null, display: string, status: string, minutos: number, tel = TEL) =>
      q(
        `insert into pedido_externo (tenant_id, canal, client_ref, display_id, numero, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status, criado_em)
         values ($1,$2,$3,$4,$5,'Cliente',$6,'retirada','[]'::jsonb,30,'entrega',$7, now() - make_interval(mins => $8::int))`,
        [T, canal, `ref-${randomUUID()}`, display, numero, tel, status, minutos],
      );
    await ins('cardapio', 22, '126', 'confirmado', 30); // o pedido 22 do Regem
    await ins('anotaai', 23, '22', 'despachado', 5); // o Anota AI de código 22, mais novo
    await ins('anotaai', 24, '205', 'pronto', 20); // só o pedido externo tem o 205…
    for (let i = 0; i < 5; i++) await ins('cardapio', null, '205', 'novo', i, `2198765010${i}`); // …e cinco senhas 205 de outros, mais novas
    await ins('ifood', 25, '0189', 'pronto', 3); // o código do iFood com zero à esquerda
    await ins('manual', 189, '#189', 'novo', 1); // e o pedido 189 do Regem, mais novo
    const status = async (tel: string, n: string) => {
      const r: any = await wa.statusPedidoBot(INST, SENHA, tel, n);
      return r.encontrado ? r.status : 'não achei';
    };
    // O pedido 22 do Regem e o do Anota AI de código 22: o do Regem, mesmo o do Anota AI sendo mais novo.
    expect(await status(TEL, '22')).toBe('confirmado');
    // Só o externo tem o número: o externo — o telefone vai na consulta, as cinco senhas 205 mais novas de outros não o escondem.
    expect(await status(TEL, '205')).toBe('pronto');
    // "0189" é o código do iFood, nunca o pedido 189 do dia; "189" é o pedido 189.
    expect(await status(TEL, '0189')).toBe('pronto');
    expect(await status(TEL, '189')).toBe('novo');
    // Outro telefone: "não achei", nas duas etapas.
    expect(await status(SEM_PEDIDO, '22')).toBe('não achei');
    expect(await status(SEM_PEDIDO, '0189')).toBe('não achei');
  });

  // O NÚMERO QUE O CLIENTE DISSE NO ATENDENTE (22/12/2026, a primeira noite da loja-piloto em produção): a cliente escreveu de
  // OUTRO telefone "acabei de fazer o pedido Nº 98" e o atendente respondeu com o último pedido do telefone da conversa, de
  // seis dias antes. Agora: este telefone pela ordem do dono; sem nada aqui, outro telefone nas últimas 12 h, só com o nome
  // conferido e só a situação; sem o nome, a mesma resposta de "não existe".
  it('o número dito: deste telefone; de outro só com o nome (o dito ou o do perfil) e só a situação; sem nome ou com outro, "não achei"', async () => {
    const T4 = (await q(`insert into empresa (nome) values ('teste numero dito') returning id`))[0].id;
    empresas.push(T4);
    const INST4 = `inst-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, evolution_instancia) values ($1, null, $2, true, 'Loja 4', $3)`, [
      T4,
      `tok-${randomUUID()}`,
      INST4,
    ]);
    const CONVERSA = '21987650031';
    const OUTRO_TEL = '21987650032';
    const ins = (o: { display: string; numero: number; tel: string; nome: string; horas: number; status?: string }) =>
      q(
        `insert into pedido_externo (tenant_id, canal, client_ref, display_id, numero, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status,
           endereco, entregador_nome, rastreio_token, criado_em)
         values ($1,'cardapio',$2,$3,$4,$5,$6,'entrega','[{"nome":"Lanche de teste"}]'::jsonb,52.9,'entrega',$7,'Rua Exemplo, 1','Entregador Exemplo',$8,
           now() - make_interval(mins => ($9::numeric * 60)::int))`,
        [T4, `ref-${randomUUID()}`, o.display, o.numero, o.nome, o.tel, o.status ?? 'confirmado', `rastreio-${randomUUID()}`, o.horas],
      );
    await ins({ display: '7001', numero: 5, tel: CONVERSA, nome: 'Bella Souza', horas: 6 * 24, status: 'concluido' }); // o de seis dias antes
    await ins({ display: '55', numero: 12, tel: CONVERSA, nome: 'Bella Souza', horas: 1 }); // um deste telefone
    await ins({ display: '98', numero: 34, tel: OUTRO_TEL, nome: 'Bella Souza', horas: 0.2 }); // o "Nº 98", de outro telefone
    await ins({ display: '77', numero: 40, tel: OUTRO_TEL, nome: 'Bella Souza', horas: 13 }); // de outro telefone, há mais de 12 h
    const buscar = (numero: string, nome = '', nomeDoPerfil = '') => wa.pedidosPorTelefoneBot(INST4, SENHA, `55${CONVERSA}`, '', undefined, { numero, nome, nomeDoPerfil });

    // Deste telefone: o pedido do número (não o mais recente), com a situação.
    const deste: any = await buscar('Nº 55');
    expect(deste).toMatchObject({ achadoPor: 'deste_telefone', achado: { displayId: '55', statusTexto: expect.any(String) } });
    expect(deste.achado.maisRecente).toBeUndefined();
    expect(deste.comoResponder).toContain('É o pedido Nº 55 deste cliente');
    expect(deste.pedidosDesteTelefone.map((p: any) => p.displayId)).toEqual(['55', '7001']);

    // De outro telefone, sem nome nenhum: "não achei" e pergunta o nome — nada do pedido.
    const semNome: any = await buscar('98');
    expect(semNome).toMatchObject({ achado: null, achadoPor: null });
    expect(semNome.comoResponder).toContain('Não achei o pedido Nº 98 neste telefone');
    expect(semNome.comoResponder).toContain('Pergunte, numa mensagem só, em nome de quem o pedido foi feito, um produto que ele pediu e o valor total do pedido');
    expect(semNome.comoResponder).toContain('Não diga se existe ou não um pedido com esses dados');

    // Com o nome dito, e com o nome do perfil do WhatsApp: só a situação do pedido.
    for (const r of [await buscar('98', 'Bella'), await buscar('pedido 98', '', 'Bella S.')]) {
      expect(r).toMatchObject({ achadoPor: 'outro_telefone', achado: { displayId: '98', numero: 34, status: 'confirmado', deOutroTelefone: true } });
      expect(Object.keys(r.achado).sort()).toEqual(['criadoEmTexto', 'deOutroTelefone', 'displayId', 'numero', 'status', 'statusTexto', 'tipo']);
      const json = semSorteio(r.achado);
      for (const proibido of ['rastreio', '/r/', 'Rua Exemplo', 'Entregador Exemplo', '52.9', 'Lanche de teste', OUTRO_TEL, 'Bella']) expect(json).not.toContain(proibido);
      expect(r.comoResponder).toContain('O pedido Nº 98 foi feito por outro telefone');
    }
    // A senha do dia também acha (sem código igual): "34" é o mesmo pedido.
    expect(await buscar('34', 'Bella')).toMatchObject({ achadoPor: 'outro_telefone', achado: { displayId: '98' } });

    // O nome que não confere e o pedido de mais de 12 h: a mesma resposta de "não existe".
    const outroNome: any = await buscar('98', 'Carla');
    const antigo: any = await buscar('77', 'Bella');
    const inexistente: any = await buscar('4321', 'Bella');
    for (const r of [outroNome, antigo, inexistente]) {
      expect(r).toMatchObject({ achado: null, achadoPor: null });
      expect(r.comoResponder).toContain('Pergunte, numa mensagem só, um produto que ele pediu e o valor total do pedido');
    }
    expect(outroNome.comoResponder.replace('98', 'X')).toBe(inexistente.comoResponder.replace('4321', 'X'));

    // Sem número, a lista de sempre; número sem algarismo, "não entendi".
    expect(Array.isArray(await buscar(''))).toBe(true);
    expect(await buscar('o meu pedido')).toMatchObject({ achado: null, comoResponder: expect.stringContaining('Não entendi o número do pedido') });
  });

  // 31/12/2026 (pedido do dono): "provavelmente ele fez o pedido e colocou outro número de contato ou digitou número incorreto" — o que
  // ele pediu e o valor total acham o pedido; sem isso, ou sem achar, o atendimento.
  it('o pedido que não aparece neste telefone: um produto e o valor, ou o telefone que ele pôs e um detalhe — só a situação', async () => {
    const T5 = (await q(`insert into empresa (nome) values ('teste pedido pelos detalhes') returning id`))[0].id;
    empresas.push(T5);
    const INST5 = `inst-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, evolution_instancia) values ($1, null, $2, true, 'Loja 5', $3)`, [T5, `tok-${randomUUID()}`, INST5]);
    const CONVERSA = '21987650111';
    const ERRADO = '21987650112'; // o que ele pôs no pedido, com um dígito trocado
    const ins = (o: { display: string; tel: string; nome: string; itens: unknown; total: number; taxa?: number; horas?: number; status?: string; canal?: string; tenant?: string }) =>
      q(
        `insert into pedido_externo (tenant_id, canal, client_ref, display_id, numero, cliente_nome, cliente_telefone, tipo, itens, total, taxa_entrega, forma_pagamento, status, endereco, rastreio_token, criado_em)
         values ($1,$2,$3,$4,$5,$6,$7,'entrega',$8::jsonb,$9,$10,'entrega',$11,'Rua Exemplo, 1',$12, now() - make_interval(mins => ($13::numeric * 60)::int))`,
        [o.tenant ?? T5, o.canal ?? 'cardapio', `ref-${randomUUID()}`, o.display, Number(o.display), o.nome, o.tel, JSON.stringify(o.itens), o.total, o.taxa ?? 0, o.status ?? 'confirmado', `rastreio-${randomUUID()}`, o.horas ?? 0.5],
      );
    const XTUDO = [{ descricao: 'TRIO X-Tudo (batata grande, refrigerante lata)', quantidade: 1 }];
    await ins({ display: '301', tel: ERRADO, nome: 'Rafael Souza', itens: XTUDO, total: 61.9, taxa: 7 });
    await ins({ display: '302', tel: '21900000302', nome: 'Carla Lima', itens: [{ descricao: 'Milk shake', quantidade: 2 }], total: 61.9 }); // o mesmo valor, outro produto
    await ins({ display: '303', tel: '21900000303', nome: 'Davi Reis', itens: XTUDO, total: 88 }); // o mesmo produto, outro valor
    await ins({ display: '304', tel: '21900000304', nome: 'Eva Antiga', itens: [{ nome: 'Açaí 500 ml', complementosItens: [{ descricao: 'Granola' }] }], total: 33.5, horas: 13 }); // há mais de 12 h
    await ins({ display: '305', tel: '21900000305', nome: 'Totem', itens: [{ descricao: 'Pudim' }], total: 19, canal: 'totem' });
    await ins({ display: '306', tel: '21900000306', nome: 'De outra empresa', itens: [{ descricao: 'Pastel de queijo' }], total: 21, tenant: T });
    for (const nome of ['Bia Alves', 'Caio Nunes']) await ins({ display: nome === 'Bia Alves' ? '307' : '308', tel: nome === 'Bia Alves' ? '21900000307' : '21900000308', nome, itens: [{ descricao: 'X-Bacon' }], total: 29.9 });
    const buscar = (p: Record<string, unknown>) => wa.pedidosPorTelefoneBot(INST5, SENHA, `55${CONVERSA}`, '', undefined, p as any) as Promise<any>;

    // Um produto e o valor: do jeito que ele fala, com ou sem os centavos, e quem diz só o dos itens (sem a taxa de R$ 7).
    for (const p of [
      { produto: 'x-tudo', valorTotal: '61,90' },
      { produto: 'um xtudo e uma coca', valorTotal: 'R$ 61.90' },
      { produto: 'trio x tudo', valorTotal: '62 reais' },
      { produto: 'X Tudo', valorTotal: '54,90' },
      { numero: '999', produto: 'x-tudo', valorTotal: '61,90' },
    ]) {
      const r = await buscar(p);
      expect([p, r.achadoPor, r.achado?.displayId]).toEqual([p, 'pelos_detalhes', '301']);
      expect(Object.keys(r.achado).sort()).toEqual(['criadoEmTexto', 'deOutroTelefone', 'displayId', 'numero', 'status', 'statusTexto', 'tipo']);
      expect(r.comoResponder).toContain('bate com o que o cliente disse: o Nº 301, de ');
      const json = semSorteio(r);
      for (const proibido of ['rastreio', '/r/', 'Rua Exemplo', '61.9', 'TRIO', 'Rafael', ERRADO]) expect(json).not.toContain(proibido);
    }
    // O telefone que ele pôs: com um detalhe do pedido, sim; sozinho ou com o nome, não abre nada (qualquer conhecido sabe os dois).
    expect(await buscar({ telefoneDoPedido: '(21) 98765-0112', valorTotal: '61,90' })).toMatchObject({ achadoPor: 'pelos_detalhes', achado: { displayId: '301' } });
    expect(await buscar({ telefoneDoPedido: '98765-0112', produto: 'x-tudo' })).toMatchObject({ achadoPor: 'pelos_detalhes', achado: { displayId: '301' } }); // sem o DDD
    for (const p of [{ telefoneDoPedido: ERRADO }, { telefoneDoPedido: ERRADO, nome: 'Rafael' }]) {
      const r = await buscar(p);
      expect(r).toMatchObject({ achado: null, achadoPor: null });
      expect(r.comoResponder).toContain('um produto que ele pediu e o valor total do pedido');
      expect(semSorteio(r)).not.toContain('301');
    }
    // O número com um detalhe vale como o número com o nome.
    expect(await buscar({ numero: '301', valorTotal: '61,90' })).toMatchObject({ achadoPor: 'outro_telefone', achado: { displayId: '301' } });
    // Falta um dos dois: pergunta só o que falta.
    const soOProduto = await buscar({ produto: 'x-tudo', nome: 'Rafael' });
    expect(soOProduto.comoResponder).toContain('Pergunte, numa mensagem só, o valor total do pedido, e consulte');
    // Nada bate — o produto de um com o valor do outro, o nome que não confere, o de 13 horas atrás, o do totem, o de outra empresa: a
    // mesma resposta, e a equipe.
    const respostas: string[] = [];
    for (const p of [
      { produto: 'pizza', valorTotal: '61,90' },
      { produto: 'x-tudo', valorTotal: '61,90', nome: 'Juliana' },
      { produto: 'açaí', valorTotal: '33,50' },
      { produto: 'pudim', valorTotal: '19' },
      { produto: 'pastel', valorTotal: '21' },
      { produto: 'x-tudo', valorTotal: '61,50' },
    ]) {
      const r = await buscar(p);
      expect([p, r.achado]).toEqual([p, null]);
      respostas.push(r.comoResponder);
    }
    expect(new Set(respostas).size).toBe(1);
    expect(respostas[0]).toContain('chame a equipe agora (chamar_atendente, tipo humano)');
    // Dois pedidos iguais: não escolhe um; pergunta o nome, sem dizer que há dois — e o nome separa.
    const dois = await buscar({ produto: 'x-bacon', valorTotal: '29,90' });
    expect(dois).toMatchObject({ achado: null });
    expect(dois.comoResponder).toContain('Pergunte, numa mensagem só, em nome de quem o pedido foi feito, e consulte');
    expect(dois.comoResponder).not.toMatch(/mais de um|dois pedidos/i);
    expect(await buscar({ produto: 'x-bacon', valorTotal: '29,90', nome: 'Caio' })).toMatchObject({ achadoPor: 'pelos_detalhes', achado: { displayId: '308' } });
    expect(await buscar({ produto: 'x-bacon', valorTotal: '29,90', nomeDoPerfil: 'Bia' })).toMatchObject({ achadoPor: 'pelos_detalhes', achado: { displayId: '307' } });
    // Só o nome não é procura (C26 da rodada da .f108, ERR-2144): sem pedido neste telefone, a resposta diz que nada foi procurado e o
    // que falta — a MESMA haja ou não um pedido com esse nome (há um do Caio, nenhum do Rafael).
    const soNome: any[] = [];
    for (const nome of ['Rafael', 'Caio']) {
      const r: any = await buscar({ nome });
      expect(r).toMatchObject({ achado: null, achadoPor: null, pedidosDesteTelefone: [] });
      soNome.push(r.comoResponder);
    }
    expect(soNome[0]).toContain('não diga que procurou pelo nome');
    expect(soNome[0]).toContain('Pergunte, numa mensagem só, um produto que ele pediu e o valor total do pedido');
    expect(soNome[1]).toBe(soNome[0]);
    // O nome do perfil não é o que ele disse: sem mais nada, a lista de sempre.
    expect(await buscar({ nomeDoPerfil: 'Rafael' })).toEqual([]);
    // O DELE vem antes: com um pedido neste telefone que bate, nunca o de outra pessoa com o mesmo lanche e o mesmo valor (o Nº 301).
    await ins({ display: '309', tel: CONVERSA, nome: 'Rafael Souza', itens: XTUDO, total: 61.9, taxa: 7, horas: 20 }); // de ontem: é da lista
    for (const p of [{ produto: 'x-tudo', valorTotal: '61,90' }, { valorTotal: '62' }, { produto: 'x-tudo' }]) {
      const r = await buscar(p);
      expect([p, r.achadoPor, r.achado?.displayId, r.achado?.deOutroTelefone]).toEqual([p, 'deste_telefone', '309', undefined]);
      expect(semSorteio(r.achado)).toContain('/r/'); // é dele: com o acompanhamento, como em "cadê meu pedido"
      expect(r.achado).not.toHaveProperty('ordem');
    }
    // Com um pedido neste telefone, só o nome continua sendo a lista dele, com o acompanhar.
    expect(await buscar({ nome: 'Rafael' })).toMatchObject([{ displayId: '309' }]);
    // O que ele contou não bate com o deste telefone: segue para os outros, e o dele nunca entra no lugar.
    expect(await buscar({ produto: 'milk shake', valorTotal: '61,90' })).toMatchObject({ achadoPor: 'pelos_detalhes', achado: { displayId: '302' } });
    expect(await buscar({ produto: 'pizza', valorTotal: '61,90' })).toMatchObject({ achado: null, pedidosDesteTelefone: [{ displayId: '309' }] });
  });

  it('o Direct (`ig:`) e o Messenger (`fb:`) não veem pedido pelo número', async () => {
    for (const tel of ['ig:17841400000000001', 'fb:2400000000000001'])
      expect(await wa.statusPedidoBot(INST, SENHA, tel, '9101')).toMatchObject({ encontrado: false });
  });

  // 26/11/2026: o nome do entregador ia ao robô sem a permissão dele — agora a regra do rastreio
  // (`common/entregador-para-o-cliente.ts`): o da loja só com "compartilhar contato"; o da plataforma, como veio.
  it('o nome do entregador da loja só vai ao robô com a permissão dele; o da plataforma vai como veio', async () => {
    // Sem a tabela da permissão (só da nuvem, mig 208 — o banco do teste é o da loja): ninguém compartilhou, o nome não vai.
    const semTabela = !(await q(`select to_regclass('entregador_preferencia') as t`))[0].t;
    if (semTabela) {
      const T0 = (await q(`insert into empresa (nome) values ('teste entregador sem tabela') returning id`))[0].id;
      empresas.push(T0);
      const INST0 = `inst-${randomUUID()}`;
      await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, evolution_instancia) values ($1, null, $2, true, 'Loja 0', $3)`, [
        T0,
        `tok-${randomUUID()}`,
        INST0,
      ]);
      await q(
        `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status, entregador_id, entregador_nome)
         values ($1,'cardapio',$2,'8001','Cliente','21987654321','entrega','[]'::jsonb,30,'entrega','despachado',$3,'Carlos da loja'),
                ($1,'cardapio',$4,'8002','Cliente','21987654321','entrega','[]'::jsonb,30,'entrega','despachado',null,'Entregador iFood')`,
        [T0, `ref-${randomUUID()}`, randomUUID(), `ref-${randomUUID()}`],
      );
      const sem: any[] = await wa.pedidosPorTelefoneBot(INST0, SENHA, CLIENTE);
      expect(sem.map((p) => [String(p.displayId), p.entregadorNome]).sort()).toEqual([['8001', null], ['8002', 'Entregador iFood']]);
      expect(sem.every((p) => !('entregadorId' in p))).toBe(true); // o id do entregador não sai
      // A tabela como a mig 208 cria (outra suíte do mesmo banco pode criar junto: a repetida não conta).
      await q(
        `create table if not exists entregador_preferencia (colaborador_id uuid primary key, tenant_id uuid not null,
           compartilha_contato boolean not null default false, atualizado_em timestamptz not null default now())`,
      ).catch((e: any) => {
        if (!['42P07', '23505'].includes(e?.code)) throw e;
      });
    }
    const T2 = (await q(`insert into empresa (nome) values ('teste entregador do robo') returning id`))[0].id;
    empresas.push(T2);
    const INST2 = `inst-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, evolution_instancia) values ($1, null, $2, true, 'Loja 2', $3)`, [
      T2,
      `tok-${randomUUID()}`,
      INST2,
    ]);
    const semPermissao = randomUUID();
    const comPermissao = randomUUID();
    const deOutraEmpresa = randomUUID();
    await q(`insert into entregador_preferencia (colaborador_id, tenant_id, compartilha_contato) values ($1,$2,false), ($3,$2,true), ($4,$5,true)`, [
      semPermissao,
      T2,
      comPermissao,
      deOutraEmpresa,
      T, // a permissão é de OUTRA empresa: não vale aqui
    ]);
    const despachado = (displayId: string, nome: string, entregadorId: string | null) =>
      q(
        `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status, entregador_id, entregador_nome)
         values ($1,'cardapio',$2,$3,'Cliente',$4,'entrega','[]'::jsonb,30,'entrega','despachado',$5,$6)`,
        [T2, `ref-${randomUUID()}`, displayId, '21987654321', entregadorId, nome],
      );
    await despachado('8101', 'Carlos da loja', semPermissao);
    await despachado('8102', 'Bruna da loja', comPermissao);
    await despachado('8103', 'Rafa de outra empresa', deOutraEmpresa);
    await despachado('8104', 'Entregador iFood', null);
    const lista: any[] = await wa.pedidosPorTelefoneBot(INST2, SENHA, CLIENTE);
    const nomeDe = (n: string) => lista.find((p) => String(p.displayId) === n)?.entregadorNome ?? null;
    expect(nomeDe('8101')).toBeNull();
    expect(nomeDe('8102')).toBe('Bruna da loja');
    expect(nomeDe('8103')).toBeNull();
    expect(nomeDe('8104')).toBe('Entregador iFood');
    await q(`delete from entregador_preferencia where colaborador_id = any($1::uuid[])`, [[semPermissao, comPermissao, deOutraEmpresa]]);
  });

  // 26/11/2026 — "cadê meu pedido?" com a previsão real (item 1 do plano das leituras do Mister): o pedido em andamento traz
  // o `acompanhar`; a previsão vem do Delivery (a função que ele entrega ao subir); o token e a saída não saem.
  // 07/12/2026 — A VEZ DO CLIENTE (pedido do dono, `delivery/vez-do-cliente.ts`): a 2ª parada com a 1ª ainda na rua espera a vez
  // (sem previsão, e a conta nem é pedida); a 1ª entregue, é a vez dela. Nunca a parada ("a sua é a 2ª de 3").
  it('o pedido em andamento traz o acompanhar: horas, a vez do cliente, a previsão na vez dele e o link; nem token nem parada', async () => {
    const T3 = (await q(`insert into empresa (nome) values ('teste acompanhar do robo') returning id`))[0].id;
    empresas.push(T3);
    const INST3 = `inst-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, evolution_instancia) values ($1, null, $2, true, 'Loja 3', $3)`, [
      T3,
      `tok-${randomUUID()}`,
      INST3,
    ]);
    const saida = randomUUID();
    const entregador = randomUUID();
    // o do cliente: saiu, 2ª parada de uma saída com 3 pedidos do mesmo entregador (os outros dois são de outras pessoas)
    const meu = (
      await q(
        `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status,
           criado_em, confirmado_em, despachado_em, saida_id, ordem_parada, rastreio_token, entregador_id)
         values ($1,'cardapio',$2,'7301','Cliente','21987654321','entrega','[]'::jsonb,30,'entrega','despachado',
           now() - interval '40 minutes', now() - interval '39 minutes', now() - interval '10 minutes', $3, 2, 'rastreio-do-teste', $4)
         returning id`,
        [T3, `ref-${randomUUID()}`, saida, entregador],
      )
    )[0].id;
    const outros: Record<string, string> = {};
    for (const [d, ordem] of [['7302', 1], ['7303', 3]] as const)
      outros[d] = (
        await q(
          `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status,
             despachado_em, saida_id, ordem_parada, entregador_id)
           values ($1,'cardapio',$2,$3,'Outro','21911112222','entrega','[]'::jsonb,30,'entrega','despachado',now() - interval '10 minutes',$4,$5,$6)
           returning id`,
          [T3, `ref-${randomUUID()}`, d, saida, ordem, entregador],
        )
      )[0].id;
    const pedidas: string[] = [];
    wa.definirPrevisaoDoPedido(async (_t, id) => {
      pedidas.push(id);
      return '20h35';
    });
    try {
      // A 1ª parada ainda na rua: o do cliente espera a vez — sem previsão (nem pedida ao Delivery) e sem parada.
      const lista: any[] = await wa.pedidosPorTelefoneBot(INST3, SENHA, CLIENTE);
      expect(lista.map((p) => String(p.displayId))).toEqual(['7301']);
      const a = lista[0].acompanhar;
      expect(a).toMatchObject({ quemEntrega: 'loja', esperaAVez: true, avisaNaVez: false, chegaPorVoltaDe: null, contatoDoEntregador: null });
      expect(a.saiuAs).toMatch(/^\d{2}h\d{2}$/);
      expect(a.aceitoAs).toMatch(/^\d{2}h\d{2}$/);
      expect(a.linkAcompanhar).toMatch(/\/r\/rastreio-do-teste$/);
      expect(pedidas).toEqual([]);
      const json = JSON.stringify(lista);
      // + a loja e o endereço que a conta do aviso "chegando" lê (F6, 03/12): não saem ao robô. Nem a parada (07/12).
      for (const proibido of ['rastreioToken', 'saidaId', 'ordemParada', '"raw"', saida, 'unidadeId', 'enderecoReferencia', '"endereco"', 'parada', 'suaEntrega'])
        expect(json).not.toContain(proibido);
      // O entregador entregou a 1ª: é a vez do cliente — a previsão vem (só do pedido dele).
      await q(`update pedido_externo set status = 'entregue' where id = $1`, [outros['7302']]);
      // O código de entrega (ERR-2111): a IA sabe que há um e onde o cliente o vê; o número não vai a ela.
      const codigo = (await q(`update pedido_externo set codigo_entrega = '483921' where id = $1 returning codigo_entrega`, [meu]))[0].codigo_entrega;
      const naVez: any[] = await wa.pedidosPorTelefoneBot(INST3, SENHA, CLIENTE);
      expect(naVez[0].acompanhar.codigoNaEntrega).toBe('naPagina');
      expect(JSON.stringify(naVez)).not.toContain(codigo);
      expect(JSON.stringify(naVez)).not.toContain('codigoEntrega');
      expect(naVez[0].acompanhar).toMatchObject({ esperaAVez: false, chegaPorVoltaDe: '20h35' });
      expect(pedidas).toEqual([meu]);
    } finally {
      wa.definirPrevisaoDoPedido(async () => null);
    }
    // Sem a função do Delivery (servidor da loja, testes): sem previsão — o robô não inventa.
    const semPrevisao: any[] = await wa.pedidosPorTelefoneBot(INST3, SENHA, CLIENTE);
    expect(semPrevisao[0].acompanhar.chegaPorVoltaDe).toBeNull();
    // A loja que desligou o código: o pedido sem código diz que não precisa.
    await q(`update pedido_externo set codigo_entrega = null where id = $1`, [meu]);
    expect(((await wa.pedidosPorTelefoneBot(INST3, SENHA, CLIENTE)) as any[])[0].acompanhar.codigoNaEntrega).toBe('semCodigo');
  });
});
