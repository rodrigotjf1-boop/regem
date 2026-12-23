import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DeliveryService } from './delivery.service';
import { AvisoDeAtrasoProcessor } from './aviso-de-atraso.processor';
import { WhatsappProvedorService } from '../whatsapp/whatsapp-provedor.service';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { prazoParaOAcompanhar } from '../../common/prazo-do-pedido';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AVISO AUTOMÁTICO DE ATRASO contra o Postgres real (Bloco 5 do plano do robô; mig 347): quem entra (a loja que
// ligou, no WhatsApp oficial; o pedido do cardápio próprio, em andamento, além do tempo prometido + tolerância), uma vez
// só por pedido — também com duas rotinas ao mesmo tempo —, e o salvar do ajuste (o ausente mantém; só true/false). As
// tabelas são só da nuvem (215, 342, 347 e os modelos): o teste aplica os arquivos (o banco do CI é o de uma loja).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('aviso-de-atraso-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const daTabelaDeModelos = (arq: string) =>
  readFileSync(MIG(arq), 'utf8')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => /whatsapp_template/.test(s) && !/alter table campanha/i.test(s));

descrever('aviso automático de atraso (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const saidas: any[] = [];
  const oficial = {
    enviarTexto: async (_t: string, para: string, texto: string) => void saidas.push({ como: 'texto', para, texto }),
    enviarLink: async (_t: string, para: string, corpo: string) => void saidas.push({ como: 'link', para, texto: corpo }),
    enviarTemplate: async (_t: string, para: string, nome: string, _i: string, params: string[]) => void saidas.push({ como: 'modelo', para, nome, params }),
  } as any;
  // Os opcionais do construtor na ordem: cardapioWeb, ifood, food99, anotaai, gogemAviso, auditoria, oficial.
  const delivery: any = new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => true }, { flashPedidos: () => undefined },
    undefined, undefined, undefined, undefined, undefined, undefined, oficial);
  const rotina = new AvisoDeAtrasoProcessor(db, delivery);
  const auditados: any[] = [];
  const ajustes = new WhatsappProvedorService(db, { registrar: async (a: any) => void auditados.push(a) } as any, {} as any, {} as any);
  const empresas: string[] = [];

  /** Uma migration numa transação só — de novo quando o DDL corre com o de outra spec no mesmo banco (ERR-194). */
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
    for (const s of [...daTabelaDeModelos('227_whatsapp_template.sql'), ...daTabelaDeModelos('236_whatsapp_template_evento.sql')])
      await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(s)));
    // A 349 (lembrete do carrinho) e a 352 ("chegou tudo certo?") põem colunas que a leitura dos ajustes do robô lê; a 349
    // altera o carrinho da 344 (ERR-273: toda migration nova da robo_config entra nesta lista).
    for (const m of [
      '342_robo_pausa_e_config.sql',
      '347_aviso_de_atraso.sql',
      '347_aviso_de_atraso.sql',
      '344_robo_carrinho.sql',
      '349_lembrete_do_carrinho.sql',
      '352_conferir_entrega.sql',
      '363_robo_mudanca_do_pedido.sql', // a mudança do pedido feito (`mudanca`), que o `select()` do carrinho lê
      '431_robo_carrinho_confirmacao.sql', // a confirmação do cliente (`confirmado_versao`), que o `select()` do carrinho lê
    ])
      await aplicar(m);
  });
  beforeEach(() => {
    saidas.length = 0;
  });
  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['pedido_aviso_atraso', 'pedido_envio', 'pedido_notificacao', 'pedido_externo', 'whatsapp_mensagem', 'whatsapp_template', 'robo_config', 'cardapio_config', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /** Uma loja: o WhatsApp da loja, o tempo prometido (entrega 40, retirada 20) e o aviso (ligado com 10 min ou não). */
  async function loja(provedor: 'cloud' | 'evolution', aviso: boolean, tel = '5521987654321') {
    const t = (await q(`insert into empresa (nome) values ('teste aviso de atraso') returning id`))[0].id as string;
    empresas.push(t);
    await q(
      `insert into cardapio_config (tenant_id, token, ativo, provedor, wa_cloud_phone_id, tempo_entrega_min, tempo_retirada_min)
       values ($1,$2,true,$3,$4,40,20)`,
      [t, `tk-${randomUUID()}`, provedor, `ph-${randomUUID().slice(0, 12)}`],
    );
    await q(`insert into robo_config (tenant_id, aviso_atraso, aviso_atraso_tolerancia_min) values ($1,$2,10)`, [t, aviso]);
    await q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto, criado_em) values ($1,$2,'entrada','oi', now() - interval '1 hour')`, [t, tel]);
    return t;
  }
  /** Um pedido que entrou `min` minutos atrás. */
  const pedido = async (t: string, min: number, extra: { tipo?: string; status?: string; canal?: string; agendado?: boolean; display?: string } = {}) =>
    (
      await q(
        `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, criado_em, agendamento)
         values ($1,$2,$3,'Rodrigo Teste','21987654321',$4,'[]'::jsonb,30,$5, now() - make_interval(mins => $6), $7) returning id`,
        [t, extra.canal ?? 'cardapio', extra.display ?? String(min), extra.tipo ?? 'entrega', extra.status ?? 'confirmado', min, extra.agendado ? new Date(Date.now() + 3600_000) : null],
      )
    )[0].id as string;

  it('avisa UMA vez o pedido que passou do prometido + tolerância; o resto não entra', async () => {
    const t = await loja('cloud', true);
    const atrasado = await pedido(t, 55, { display: '55' }); // entrega: 40 + 10 = 50 → atrasado
    await pedido(t, 45); // entrega, ainda no prazo
    const retirada = await pedido(t, 35, { tipo: 'retirada', display: 'R35' }); // retirada: 20 + 10 = 30 → atrasada
    await pedido(t, 40, { tipo: 'retirada', status: 'pronto' }); // pronta: o cliente já foi avisado
    const prontaNaLoja = await pedido(t, 60, { status: 'pronto', display: 'P60' }); // entrega pronta, ainda na loja → atrasada
    // Já saiu com o entregador: o cliente tem o "saiu" com a previsão e o rastreio — e a loja que marca a entrega no acerto
    // deixa o pedido "a caminho" por horas (29 de 30 avisos da noite de 22/12 saíram assim — ERR-1900).
    await pedido(t, 90, { status: 'despachado' });
    await pedido(t, 90, { status: 'concluido' }); // já entregue
    await pedido(t, 90, { canal: 'ifood' }); // o iFood avisa pelo app dele
    await pedido(t, 90, { agendado: true }); // agendado
    await pedido(t, 60 * 7); // de 7 horas atrás: fora da varredura
    const desligada = await loja('cloud', false);
    await pedido(desligada, 90);
    const qr = await loja('evolution', true);
    await pedido(qr, 90);

    const ids = (await rotina.pedidosAtrasados()).filter((p) => empresas.includes(p.tenantId)).map((p) => p.id);
    expect(ids.sort()).toEqual([atrasado, retirada, prontaNaLoja].sort());
    expect(await rotina.avisarAtrasados()).toBeGreaterThanOrEqual(3);
    const nossos = saidas.filter((s) => s.para === '5521987654321');
    expect(nossos.map((s) => s.texto).sort()).toEqual(
      [
        '*Pedido atrasando*\nSeu pedido #55 está levando mais tempo que o previsto. Pedimos desculpas — já estamos correndo para concluir. 🙏',
        '*Pedido atrasando*\nSeu pedido #R35 está levando mais tempo que o previsto. Pedimos desculpas — já estamos correndo para concluir. 🙏',
        '*Pedido atrasando*\nSeu pedido #P60 está levando mais tempo que o previsto. Pedimos desculpas — já estamos correndo para concluir. 🙏',
      ].sort(),
    );
    // A segunda volta não avisa de novo.
    saidas.length = 0;
    await rotina.avisarAtrasados();
    expect(saidas.filter((s) => s.para === '5521987654321')).toEqual([]);
    expect(await q(`select count(*)::int as n from pedido_aviso_atraso where tenant_id = $1`, [t])).toEqual([{ n: 3 }]);
  });

  it('ERR-808: a loja sem config própria nem da rede NÃO pega o tempo prometido (nem o WhatsApp) de outra filial', async () => {
    const t = (await q(`insert into empresa (nome) values ('teste atraso duas filiais') returning id`))[0].id as string;
    empresas.push(t);
    const [a, b] = await Promise.all(
      ['Filial A', 'Filial B'].map(async (nome) => (await q(`insert into unidade (tenant_id, nome) values ($1,$2) returning id`, [t, nome]))[0].id as string),
    );
    // Só a filial B tem config (WhatsApp oficial, entrega prometida em 10 min). A filial A não tem a dela nem a da rede.
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, provedor, wa_cloud_phone_id, tempo_entrega_min, tempo_retirada_min)
       values ($1,$2,$3,true,'cloud',$4,10,10)`,
      [t, b, `tk-${randomUUID()}`, `ph-${randomUUID().slice(0, 12)}`],
    );
    await q(`insert into robo_config (tenant_id, aviso_atraso, aviso_atraso_tolerancia_min) values ($1,true,10)`, [t]);
    const ins = (unidade: string, display: string) =>
      q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, criado_em)
         values ($1,$2,'cardapio',$3,'Ana','21965432109','entrega','[]'::jsonb,30,'confirmado', now() - interval '30 minutes') returning id`,
        [t, unidade, display],
      ).then((x) => x[0].id as string);
    const daA = await ins(a, 'A30');
    const daB = await ins(b, 'B30'); // B: 10 + 10 = 20 min → atrasado
    const ids = (await rotina.pedidosAtrasados()).filter((p) => p.tenantId === t).map((p) => p.id);
    expect(ids).toEqual([daB]); // antes: [daA, daB] — a A pegava os 10 min (e o WhatsApp) da B
    expect(ids).not.toContain(daA);
  });

  it('duas rotinas ao mesmo tempo (duas réplicas da API): o cliente recebe o aviso uma vez só', async () => {
    const t = await loja('cloud', true, '5521976543210');
    await q(`update pedido_externo set status = 'concluido' where tenant_id = any($1::uuid[])`, [empresas]); // só o novo conta
    await q(
      `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, criado_em)
       values ($1,'cardapio','77','Ana','21976543210','entrega','[]'::jsonb,30,'pronto', now() - interval '80 minutes')`,
      [t],
    );
    const outra = new AvisoDeAtrasoProcessor(db, delivery);
    await Promise.all([rotina.avisarAtrasados(), outra.avisarAtrasados()]);
    expect(saidas.filter((s) => s.para === '5521976543210')).toHaveLength(1);
  });

  it('salvar o ajuste: nasce desligado; o que não vem fica como estava; só true/false e as tolerâncias da lista', async () => {
    const t = (await q(`insert into empresa (nome) values ('teste ajuste do atraso') returning id`))[0].id as string;
    empresas.push(t);
    const ator: any = { tenantId: t, colaboradorId: randomUUID(), categoria: 'gerente' };
    expect(await ajustes.roboConfig(t)).toMatchObject({ pausaMinutos: 60, avisoAtraso: false, avisoAtrasoToleranciaMin: 10, opcoesToleranciaAtraso: [0, 5, 10, 15, 20, 30] });
    expect(await ajustes.salvarRoboConfig(ator, { pausaMinutos: 30 })).toMatchObject({ pausaMinutos: 30, avisoAtraso: false });
    expect(await ajustes.salvarRoboConfig(ator, { avisoAtraso: true })).toMatchObject({ pausaMinutos: 30, avisoAtraso: true, avisoAtrasoToleranciaMin: 10 });
    expect(await ajustes.salvarRoboConfig(ator, { avisoAtrasoToleranciaMin: 15 })).toMatchObject({ pausaMinutos: 30, avisoAtraso: true, avisoAtrasoToleranciaMin: 15 });
    await expect(ajustes.salvarRoboConfig(ator, { avisoAtraso: 'sim' })).rejects.toThrow('avisoAtraso');
    await expect(ajustes.salvarRoboConfig(ator, { avisoAtrasoToleranciaMin: 7 })).rejects.toThrow('avisoAtrasoToleranciaMin');
    await expect(ajustes.salvarRoboConfig(ator, {})).rejects.toThrow('Nada para salvar');
    expect(auditados.filter((a) => a.tenantId === t).map((a) => a.acao)).toEqual(['robo_pausa_alterada', 'aviso_atraso_ligado', 'aviso_atraso_tolerancia_alterada']);
  });

  // Q3 / C3 (30/11/2026): o prazo que o ATENDENTE recebe no "cadê meu pedido?" sai da MESMA conta do aviso — o prometido da
  // loja (entrega 40, retirada 20), a tolerância dela e se o aviso já saiu. Fica nesta spec porque ela já monta as tabelas só
  // da nuvem (342, 347) — ERR-451.
  /** A entrada gravada do pedido + `min` minutos — a hora prometida que o prazo devolve. */
  const entradaMais = async (id: string, min: number) =>
    new Date(new Date((await q(`select criado_em from pedido_externo where id = $1`, [id]))[0].criado_em).getTime() + min * 60_000);

  it('o prazo para o atendente (C3): o prometido por tipo, a tolerância da loja, o aviso que já saiu; sem agendamento', async () => {
    const t = await loja('cloud', false); // o aviso automático desligado: o prazo do atendente vale do mesmo jeito
    await q(`update robo_config set aviso_atraso_tolerancia_min = 15 where tenant_id = $1`, [t]);
    const entrega = await pedido(t, 55);
    const retirada = await pedido(t, 10, { tipo: 'retirada' });
    const ifood = await pedido(t, 55, { canal: 'ifood' });
    const agendado = await pedido(t, 55, { agendado: true });
    await q(`insert into pedido_aviso_atraso (pedido_id, tenant_id) values ($1,$2)`, [entrega, t]);
    const prazos = await prazoParaOAcompanhar(db, t, [{ id: entrega }, { id: retirada }, { id: ifood }, { id: agendado }, { id: 'nao-e-uuid' }]);
    expect(prazos.get(entrega)).toEqual({
      prometidoMin: 40,
      prometidoAte: await entradaMais(entrega, 40),
      fonte: 'loja',
      toleranciaMin: 15,
      lojaAvisouOAtraso: true,
      avisaSozinhoSeAtrasar: false,
      cozinhaCheia: false,
      chovendo: false,
    });
    expect(prazos.get(retirada)).toEqual({
      prometidoMin: 20,
      prometidoAte: await entradaMais(retirada, 20),
      fonte: 'loja',
      toleranciaMin: 15,
      lojaAvisouOAtraso: false,
      avisaSozinhoSeAtrasar: false,
      cozinhaCheia: false,
      chovendo: false,
    });
    expect(prazos.has(ifood)).toBe(false); // o iFood sem a hora prometida no pedido: sem prazo (não inventar)
    expect(prazos.has(agendado)).toBe(false); // o agendado tem o horário dele
    expect(prazos.size).toBe(2);

    // Outra empresa não lê o pedido desta, nem com o id certo (filtro de empresa).
    const outra = await loja('cloud', false, '5521911112222');
    expect((await prazoParaOAcompanhar(db, outra, [{ id: entrega }])).size).toBe(0);

    // Sem robo_config: a tolerância padrão da mig 347 (10). A loja sem o tempo informado (0): sem prazo — não inventar.
    const semAjuste = await loja('cloud', false, '5521933334444');
    await q(`delete from robo_config where tenant_id = $1`, [semAjuste]);
    const p1 = await pedido(semAjuste, 30);
    expect((await prazoParaOAcompanhar(db, semAjuste, [{ id: p1 }])).get(p1)).toEqual({
      prometidoMin: 40,
      prometidoAte: await entradaMais(p1, 40),
      fonte: 'loja',
      toleranciaMin: 10,
      lojaAvisouOAtraso: false,
      avisaSozinhoSeAtrasar: false,
      cozinhaCheia: false,
      chovendo: false,
    });
    await q(`update cardapio_config set tempo_entrega_min = 0 where tenant_id = $1`, [semAjuste]);
    expect((await prazoParaOAcompanhar(db, semAjuste, [{ id: p1 }])).size).toBe(0);
  });

  // F2 do tempo estimado (06/12/2026): o iFood, a 99 e o Anota Aí mandam no pedido a hora que prometeram ao cliente (a
  // regra única de `common/promessa-do-canal.ts`, a mesma da rotina). O aviso automático de atraso continua só do cardápio.
  it('o prazo para o atendente (F2): a hora que o app prometeu — iFood, 99 e Anota Aí; o agendado, sem fuso ou fora de 5 a 240 min, não', async () => {
    const t = await loja('cloud', true, '5521944445555'); // o aviso automático LIGADO: mesmo assim, no app quem avisa é o app
    // A entrada em segundo cheio: a 99 manda a hora em segundos.
    const entrou = new Date(Math.floor((Date.now() - 30 * 60_000) / 1000) * 1000);
    const mais = (min: number) => new Date(entrou.getTime() + min * 60_000);
    const doApp = async (canal: string, tipo: string, raw: unknown, display: string) =>
      (
        await q(
          `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, criado_em, raw)
           values ($1,$2,$3,'Ana Teste','21987654321',$4,'[]'::jsonb,30,'confirmado',$5,$6::jsonb) returning id`,
          [t, canal, display, tipo, entrou, JSON.stringify(raw)],
        )
      )[0].id as string;
    const ifood = await doApp('ifood', 'entrega', { delivery: { deliveredBy: 'MERCHANT', deliveryDateTime: mais(50).toISOString() } }, 'IF1');
    const ifoodRetirada = await doApp('ifood', 'retirada', { takeout: { takeoutDateTime: mais(25).toISOString() } }, 'IF2');
    const n99 = await doApp('99food', 'entrega', { delivery_type: 2, expected_arrived_eta: Math.floor(mais(45).getTime() / 1000) }, 'N1');
    const anota = await doApp('anotaai', 'entrega', { time_max: mais(60).toISOString() }, 'AN1');
    const agendadoIfood = await doApp('ifood', 'entrega', { orderTiming: 'SCHEDULED', delivery: { deliveryDateTime: mais(50).toISOString() } }, 'IF3');
    const semFuso = await doApp('ifood', 'entrega', { delivery: { deliveryDateTime: mais(50).toISOString().replace(/\.\d{3}Z$/, '') } }, 'IF4');
    const longe = await doApp('ifood', 'entrega', { delivery: { deliveryDateTime: mais(300).toISOString() } }, 'IF5');
    const prazos = await prazoParaOAcompanhar(db, t, [ifood, ifoodRetirada, n99, anota, agendadoIfood, semFuso, longe].map((id) => ({ id })));
    const doCanal = (fonte: string, min: number) => ({
      prometidoMin: min,
      prometidoAte: mais(min),
      fonte,
      toleranciaMin: 10,
      lojaAvisouOAtraso: false,
      avisaSozinhoSeAtrasar: false, // o aviso automático é do cardápio próprio
      cozinhaCheia: false,
      chovendo: false,
    });
    expect(prazos.get(ifood)).toEqual(doCanal('ifood', 50));
    expect(prazos.get(ifoodRetirada)).toEqual(doCanal('ifood', 25));
    expect(prazos.get(n99)).toEqual(doCanal('99food', 45));
    expect(prazos.get(anota)).toEqual(doCanal('anotaai', 60));
    expect([prazos.has(agendadoIfood), prazos.has(semFuso), prazos.has(longe)]).toEqual([false, false, false]);
    expect(prazos.size).toBe(4);
  });

  // C2 da 4ª rodada da avaliação (02/12/2026): o atendente prometia "se atrasar eu aviso". Agora o prazo diz se o aviso automático
  // VAI sair — a MESMA condição do processador (V74): o aviso ligado, a API oficial e o telefone do cliente no pedido.
  it('o prazo diz se o Regem avisa sozinho o atraso: ligado + API oficial + telefone; QR, desligado ou sem telefone, não', async () => {
    const ligada = await loja('cloud', true, '5521955556666');
    const comTelefone = await pedido(ligada, 10);
    const semTelefone = await pedido(ligada, 10, { display: 'S10' });
    await q(`update pedido_externo set cliente_telefone = null where id = $1`, [semTelefone]);
    const daLigada = await prazoParaOAcompanhar(db, ligada, [{ id: comTelefone }, { id: semTelefone }]);
    expect(daLigada.get(comTelefone)).toMatchObject({ avisaSozinhoSeAtrasar: true });
    expect(daLigada.get(semTelefone)).toMatchObject({ avisaSozinhoSeAtrasar: false });
    // Já saiu com o entregador, ou a retirada já pronta: a rotina não avisa mais — o atendente não promete (V74, ERR-1900).
    const naRua = await pedido(ligada, 10, { status: 'despachado', display: 'D10' });
    const retiradaPronta = await pedido(ligada, 10, { tipo: 'retirada', status: 'pronto', display: 'RP10' });
    const daRua = await prazoParaOAcompanhar(db, ligada, [{ id: naRua }, { id: retiradaPronta }]);
    expect(daRua.get(naRua)).toMatchObject({ avisaSozinhoSeAtrasar: false });
    expect(daRua.get(retiradaPronta)).toMatchObject({ avisaSozinhoSeAtrasar: false });

    const porQr = await loja('evolution', true, '5521977778888');
    const doQr = await pedido(porQr, 10);
    expect((await prazoParaOAcompanhar(db, porQr, [{ id: doQr }])).get(doQr)).toMatchObject({ avisaSozinhoSeAtrasar: false });

    const desligada = await loja('cloud', false, '5521999990001');
    const daDesligada = await pedido(desligada, 10);
    expect((await prazoParaOAcompanhar(db, desligada, [{ id: daDesligada }])).get(daDesligada)).toMatchObject({ avisaSozinhoSeAtrasar: false });
  });

  it('o prazo para o atendente (C3): a config da loja do pedido → a da empresa; a de OUTRA filial nunca (V59, ERR-808)', async () => {
    const t = (await q(`insert into empresa (nome) values ('teste prazo por loja') returning id`))[0].id as string;
    empresas.push(t);
    const [a, b] = await Promise.all(
      ['Filial A', 'Filial B'].map(async (nome) => (await q(`insert into unidade (tenant_id, nome) values ($1,$2) returning id`, [t, nome]))[0].id as string),
    );
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, provedor, tempo_entrega_min, tempo_retirada_min) values ($1,$2,$3,true,'cloud',25,10)`,
      [t, a, `tk-${randomUUID()}`],
    );
    const doPedido = async (unidade: string) =>
      (
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, criado_em)
           values ($1,$2,'cardapio','1','Ana','21976543210','entrega','[]'::jsonb,30,'confirmado', now()) returning id`,
          [t, unidade],
        )
      )[0].id as string;
    const daA = await doPedido(a);
    const daB = await doPedido(b);
    const so = await prazoParaOAcompanhar(db, t, [{ id: daA }, { id: daB }]);
    expect(so.get(daA)).toMatchObject({ prometidoMin: 25 });
    expect(so.has(daB)).toBe(false); // a Filial B sem config própria nem da empresa: o tempo da A não vale para ela
    // Com a config da empresa (sem loja), a B herda a da empresa; a A continua com a dela.
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, provedor, tempo_entrega_min, tempo_retirada_min) values ($1,null,$2,true,'cloud',50,15)`,
      [t, `tk-${randomUUID()}`],
    );
    const com = await prazoParaOAcompanhar(db, t, [{ id: daA }, { id: daB }]);
    expect(com.get(daA)).toMatchObject({ prometidoMin: 25 });
    expect(com.get(daB)).toMatchObject({ prometidoMin: 50 });
  });
});
