import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EntregadorService } from './entregador.service';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import * as geocodeMod from '../../common/geocode';
import { portaoDaPortaria } from '../../common/aviso-da-portaria';
import { rotuloDoAviso } from '../../common/aviso-ao-entregador';
import { sinaisConferidosPeloRegem } from '../atendimento/sinais-do-caso';
import { avisoDeChegadaDaLoja, avisoDeChegadaDosPedidos } from '../../common/aviso-de-chegada';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ENTREGADOR E O CLIENTE (pedido do dono, 09/11/2026), do lado do EntregadorService, contra o Postgres de verdade (V6):
//  • a lista do app traz COMO LIGAR (iFood: central + localizador; 99: celular com "+"), se o pedido tem o chat da
//    plataforma, se o WhatsApp da loja vale para o cliente (99 só com o ajuste) e a última fala do cliente no chat;
//  • "compartilhar minha posição": a posição do toque; sem ela, a última do GPS (10 min); sem nenhuma, recusa;
//  • a cerca de 70 m: iFood/99 SEM a posição no pedido só procura no mapa o endereço com rua e número.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contato-do-entregador-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

descrever('o entregador e o cliente: ligação, chat, WhatsApp e posição (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  let ligado99 = false;
  const posicoes: any[] = [];
  // O aviso de chegada pela oficial (o de 70 m) e o da PORTARIA (mig 527): `portariaDaOficial` = null faz de conta que a loja é
  // por QR (Evolution) — quem chama manda o aviso de sempre.
  const oficiais: string[] = [];
  const portarias: { id: string; min: number }[] = [];
  let portariaDaOficial: { saiu: boolean } | null = { saiu: true };
  const delivery: any = {
    cliente99Ligado: async () => ligado99,
    avisarPosicaoDoEntregador: async (_t: string, id: string, pos: any) => {
      posicoes.push({ id, pos });
      return { saiu: true };
    },
    avisarChegada: async (_t: string, id: string) => (oficiais.push(id), { saiu: true }),
    avisarChegadaNaPortaria: async (_t: string, id: string, _contato: any, min: number) => (portarias.push({ id, min }), portariaDaOficial),
  };
  const chegadas: string[] = [];
  const avisosDoChat: any = { enfileirarChegando: async (_t: string, id: string) => (chegadas.push(id), 'enfileirado') };
  const ultimas = new Map<string, { texto: string; em: string }>();
  const chat: any = { ultimasDoCliente: async () => ultimas };
  const svc: any = new EntregadorService(db, delivery, {} as any, undefined, avisosDoChat, chat);
  const T = randomUUID();
  let carlos: string;
  let osrmAntes: string | undefined;
  const eu = () => ({ tenantId: T, colaboradorId: carlos, funcaoNome: 'Entregador', categoria: 'execucao', nome: 'Carlos' }) as any;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    osrmAntes = process.env.OSRM_URL;
    delete process.env.OSRM_URL; // sem o OSRM: o aviso da portaria vai pela distância em linha reta
    // 208 (o "compartilhar contato" que o aviso lê), 391 (o aviso ao entregador) e 527 (o aviso da portaria).
    // + 202 (`entregador_config`, os minutos da portaria que o atendente lê — F6 da 10ª rodada), antes da 527 que a acrescenta.
    for (const arq of ['201_entregador_chegada.sql', '222_entregador_posicao_latest.sql', '208_entregador_preferencia.sql', '391_avisos_ao_entregador.sql', '202_entregador_pagamento.sql', '527_aviso_portaria.sql'])
      await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8'))));
    await q(`insert into empresa (id, nome) values ($1, 'teste contato do entregador')`, [T]);
    [{ id: carlos }] = await q(`insert into colaborador (tenant_id, nome, status) values ($1, 'Carlos Moto', 'ativo') returning id`, [T]);
  });
  beforeEach(async () => {
    ligado99 = false;
    posicoes.length = 0;
    chegadas.length = 0;
    oficiais.length = 0;
    portarias.length = 0;
    portariaDaOficial = { saiu: true };
    ultimas.clear();
    await q(`delete from entregador_aviso where tenant_id = $1`, [T]);
    await q(`delete from entregador_chegada where tenant_id = $1`, [T]);
    await q(`delete from pedido_externo where tenant_id = $1`, [T]);
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (osrmAntes !== undefined) process.env.OSRM_URL = osrmAntes;
    for (const tab of ['entregador_aviso', 'entregador_chegada', 'entregador_posicao', 'entregador_config', 'pedido_externo', 'cardapio_config', 'colaborador'])
      await q(`delete from ${tab} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  async function pedido(o: { canal: string; tel: string; raw: any; rua?: string | null; numero?: string | null; referencia?: string | null }) {
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, raw, entregador_id,
                                   endereco_rua, endereco_numero, endereco_bairro, endereco, endereco_referencia, despachado_em)
       values ($1,$2,'4821','MARIA SILVA',$3,'entrega','[]'::jsonb,50,'despachado',$4::jsonb,$5,$6,$7,'Penha',$8,$9, now()) returning id`,
      [T, o.canal, o.tel, JSON.stringify(o.raw), carlos, o.rua ?? null, o.numero ?? null, [o.rua, o.numero, 'Penha'].filter(Boolean).join(', '), o.referencia ?? null],
    );
    return id as string;
  }

  it('a lista do app: como ligar, o chat da plataforma, o WhatsApp da loja e a última fala do cliente no chat', async () => {
    const ifood = await pedido({
      canal: 'ifood',
      tel: '08007050000',
      raw: { delivery: { deliveredBy: 'MERCHANT' }, customer: { phone: { number: '08007050000', localizer: '12345678', localizerExpiration: '2026-11-10T02:30:00Z' } } },
    });
    const n99 = await pedido({ canal: '99food', tel: '+55 21987654321', raw: { delivery_type: 2 } });
    const card = await pedido({ canal: 'cardapio', tel: '21987654321', raw: {} });
    ultimas.set(ifood, { texto: 'Estou descendo', em: '2026-11-09T23:00:00.000Z' });
    let lista = await svc.pedidos(eu());
    const de = (id: string) => lista.find((p: any) => p.id === id);
    expect(de(ifood)).toMatchObject({
      ligacao: { tipo: 'central', numero: '08007050000', localizador: '12345678' },
      chatDaPlataforma: true,
      whatsappCliente: false, // iFood nunca (ERR-342)
      ultimaNoChat: { texto: 'Estou descendo' },
    });
    expect(de(n99)).toMatchObject({ ligacao: { tipo: 'direto', numero: '+5521987654321' }, chatDaPlataforma: true, whatsappCliente: false, ultimaNoChat: null });
    expect(de(card)).toMatchObject({ ligacao: { tipo: 'direto', numero: '21987654321' }, chatDaPlataforma: false, whatsappCliente: true });
    // a logo da loja só no pedido do cardápio; sem logo cadastrada, nenhuma (o app usa a do Regem)
    expect(de(card).logoDaLoja).toBeNull();
    await q(`insert into cardapio_config (tenant_id, token, ativo, logo_ref) values ($1,$2,true,'https://exemplo.supabase.co/storage/v1/object/public/midia/logo.png')`, [T, `tk-${randomUUID()}`]);
    lista = await svc.pedidos(eu());
    expect(lista.find((p: any) => p.id === card).logoDaLoja).toBe('https://exemplo.supabase.co/storage/v1/object/public/midia/logo.png');
    expect(lista.find((p: any) => p.id === ifood).logoDaLoja).toBeNull();
    // com o ajuste da 99 ligado, o "não consigo falar" e a posição valem para o cliente da 99
    ligado99 = true;
    lista = await svc.pedidos(eu());
    expect(lista.find((p: any) => p.id === n99).whatsappCliente).toBe(true);
    expect(lista.find((p: any) => p.id === ifood).whatsappCliente).toBe(false);
  });

  // A TRIAGEM, T1c (Q2 do atendente): a posição do entregador e o endereço geocodificado pela cerca de chegada viram sinal do
  // caso — aqui porque esta spec já monta as tabelas da nuvem (201 e 222; ERR-451).
  it('triagem T1c — o entregador na porta (Imediato) e o item faltando com ele ainda perto (Muito urgente); no servidor da loja, nada', async () => {
    const id = await pedido({ canal: 'cardapio', tel: '21987650001', raw: {}, rua: 'Rua A', numero: '10' });
    await q(`insert into entregador_chegada (tenant_id, pedido_id, lat, lng) values ($1, $2, -22.83, -43.28)`, [T, id]);
    const posicao = (lat: number, segAtras = 20) =>
      q(
        `insert into entregador_posicao (colaborador_id, tenant_id, lat, lng, atualizado_em) values ($1, $2, $3, -43.28, now() - make_interval(secs => $4))
         on conflict (colaborador_id) do update set lat = excluded.lat, lng = excluded.lng, atualizado_em = excluded.atualizado_em`,
        [carlos, T, lat, segAtras],
      );
    const codigos = async (textos: string[] = []) => (await sinaisConferidosPeloRegem(db, T, { pedidoId: id, textos })).map((s) => s.codigo);
    // ~100 m do endereço, há 20 s, com o pedido na rua: na porta
    await posicao(-22.8291);
    expect(await codigos()).toEqual(['entregador_na_porta']);
    // a posição de 4 min atrás não vale; longe (~500 m), também não
    await posicao(-22.8291, 240);
    expect(await codigos()).toEqual([]);
    await posicao(-22.8255);
    expect(await codigos()).toEqual([]);
    // entregue há 5 min, o entregador a ~400 m (o "Entregador perto" padrão é 500 m) e a conversa fala do item faltando: ainda perto
    await q(`update pedido_externo set status = 'concluido', concluido_em = now() - interval '5 minutes' where id = $1`, [id]);
    await posicao(-22.8264);
    expect(await codigos(['Motivo: veio faltando a batata'])).toEqual(['item_faltando_perto']);
    expect(await codigos(['Motivo: quer a nota fiscal'])).toEqual([]);
    // no servidor da loja (V1 — a cerca de chegada é só da nuvem): nenhuma leitura da posição
    process.env.EDGE_MODE = 'true';
    try {
      expect(await codigos(['Motivo: veio faltando a batata'])).toEqual([]);
    } finally {
      delete process.env.EDGE_MODE;
    }
    // de outra empresa: nada
    expect(await sinaisConferidosPeloRegem(db, randomUUID(), { pedidoId: id, textos: ['faltou'] })).toEqual([]);
    // a posição sai: o "sem nenhuma, recusa" do compartilhar conta com o entregador sem posição
    await q(`delete from entregador_posicao where tenant_id = $1`, [T]);
  });

  it('compartilhar minha posição: a do toque; sem ela, a última do GPS; sem nenhuma, recusa; pedido de outro, recusa', async () => {
    const id = await pedido({ canal: 'cardapio', tel: '21987654321', raw: {} });
    expect(await svc.compartilharPosicao(eu(), id, { lat: -22.83, lng: -43.28, precisao: 12 })).toEqual({ ok: true });
    expect(posicoes.at(-1)).toEqual({ id, pos: { lat: -22.83, lng: -43.28, precisao: 12 } });
    await expect(svc.compartilharPosicao(eu(), id, null)).rejects.toThrow('Não consegui pegar a sua posição');
    await q(
      `insert into entregador_posicao (colaborador_id, tenant_id, lat, lng, atualizado_em) values ($1,$2,-22.84,-43.29, now())
       on conflict (colaborador_id) do update set lat = -22.84, lng = -43.29, atualizado_em = now()`,
      [carlos, T],
    );
    expect(await svc.compartilharPosicao(eu(), id, { lat: 'x' })).toEqual({ ok: true });
    expect(posicoes.at(-1)).toEqual({ id, pos: { lat: -22.84, lng: -43.29 } });
    await expect(svc.compartilharPosicao({ ...eu(), colaboradorId: randomUUID() }, id, { lat: 1, lng: 1 })).rejects.toThrow('não está atribuído a você');
  });

  it('a cerca de 70 m no iFood/99 sem a posição no pedido: só procura no mapa o endereço com rua e número', async () => {
    const procurados: string[] = [];
    jest.spyOn(geocodeMod, 'geocode').mockImplementation(async (end: string) => {
      procurados.push(end);
      return { lat: -22.83, lng: -43.28 };
    });
    svc.configPagamento = async () => ({ raioChegadaM: 70 });
    const semNumero = await pedido({ canal: 'ifood', tel: '08007050000', raw: { delivery: { deliveredBy: 'MERCHANT' } }, rua: 'Rua Guaíba', numero: null });
    const completo = await pedido({ canal: 'ifood', tel: '08007050000', raw: { delivery: { deliveredBy: 'MERCHANT' } }, rua: 'Rua Guaíba', numero: '375' });
    const daPlataforma = await pedido({ canal: '99food', tel: '+55 21987654321', raw: { delivery_type: 2, receive_address: { poi_lat: -22.83, poi_lng: -43.28, coordinate_type: 'wgs84' } } });
    await svc.checarChegada(eu(), -22.83, -43.28);
    // o incompleto não foi procurado e não avisa; o completo foi procurado e avisou; o da 99 usou a posição do pedido
    expect(procurados).toEqual(['Rua Guaíba, 375, Penha']);
    expect(chegadas.sort()).toEqual([completo, daPlataforma].sort());
    expect((await q(`select lat from entregador_chegada where pedido_id = $1`, [semNumero]))[0]).toEqual({ lat: null });
  });

  // O AVISO DA PORTARIA (Q5, mig 527; pedido do dono, 29/11/2026): o endereço de prédio é avisado minutos antes, perguntando se
  // o cliente pode aguardar na portaria — no lugar do aviso de 70 m. Sem o OSRM (este teste), pela distância em linha reta.
  const DESTINO = { lat: -22.83, lng: -43.28 };
  const A_500M: [number, number] = [-22.83 + 0.0045, -43.28]; // ~500 m em linha reta → 2 min (300 m por minuto)
  const A_4KM: [number, number] = [-22.83 + 0.036, -43.28];

  it('portaria: o prédio é avisado N minutos antes, UMA vez (dois pings juntos), e não recebe o de 70 m; a casa recebe o de 70 m', async () => {
    jest.spyOn(geocodeMod, 'geocode').mockImplementation(async () => DESTINO);
    svc.configPagamento = async () => ({ raioChegadaM: 70, avisoPortariaMin: 3 });
    const predio = await pedido({ canal: 'cardapio', tel: '21987654321', raw: {}, rua: 'Rua A', numero: '10', referencia: 'apto 302, bloco B' });
    const casa = await pedido({ canal: 'cardapio', tel: '21987650000', raw: {}, rua: 'Rua A', numero: '12', referencia: 'casa 2, portão azul' });
    // longe (4 km): ninguém
    await svc.checarChegada(eu(), ...A_4KM);
    expect(portarias).toEqual([]);
    // a ~500 m: o prédio (2 min ≤ 3), uma vez só mesmo com dois pings ao mesmo tempo; a casa ainda não (fora dos 70 m)
    await Promise.all([svc.checarChegada(eu(), ...A_500M), svc.checarChegada(eu(), ...A_500M)]);
    expect(portarias).toEqual([{ id: predio, min: 2 }]);
    expect(oficiais).toEqual([]);
    // na porta: a casa recebe o aviso de sempre; o prédio, nada de novo
    await svc.checarChegada(eu(), DESTINO.lat, DESTINO.lng);
    await svc.checarChegada(eu(), DESTINO.lat, DESTINO.lng);
    expect(oficiais).toEqual([casa]);
    expect(portarias).toHaveLength(1);
    const [ch] = await q(`select avisada, portaria_avisada_em from entregador_chegada where pedido_id = $1`, [predio]);
    expect(ch.avisada).toBe(true);
    expect(ch.portaria_avisada_em).not.toBeNull();
    const [chCasa] = await q(`select avisada, portaria_avisada_em from entregador_chegada where pedido_id = $1`, [casa]);
    expect(chCasa).toEqual({ avisada: true, portaria_avisada_em: null });
  });

  it('portaria desligada: o prédio recebe o aviso de 70 m de sempre; iFood fica de fora da portaria; loja por QR recebe o de sempre', async () => {
    jest.spyOn(geocodeMod, 'geocode').mockImplementation(async () => DESTINO);
    // desligado (0): nada a 500 m; o de 70 m na porta
    svc.configPagamento = async () => ({ raioChegadaM: 70, avisoPortariaMin: 0 });
    const predio = await pedido({ canal: 'cardapio', tel: '21987654321', raw: {}, rua: 'Rua A', numero: '10', referencia: 'apto 302' });
    await svc.checarChegada(eu(), ...A_500M);
    expect(portarias).toEqual([]);
    await svc.checarChegada(eu(), DESTINO.lat, DESTINO.lng);
    expect(oficiais).toEqual([predio]);
    // ligado: o iFood (o app dele avisa) não entra na portaria — o de 70 m vai pelo chat da plataforma
    await q(`delete from entregador_chegada where tenant_id = $1`, [T]);
    await q(`delete from pedido_externo where tenant_id = $1`, [T]);
    oficiais.length = 0;
    svc.configPagamento = async () => ({ raioChegadaM: 70, avisoPortariaMin: 3 });
    const ifood = await pedido({ canal: 'ifood', tel: '08007050000', raw: { delivery: { deliveredBy: 'MERCHANT' } }, rua: 'Rua A', numero: '10', referencia: 'apto 302' });
    await svc.checarChegada(eu(), ...A_500M);
    expect(portarias).toEqual([]);
    await svc.checarChegada(eu(), DESTINO.lat, DESTINO.lng);
    expect(chegadas).toEqual([ifood]);
    // a loja por QR (Evolution — a oficial devolve null): o prédio recebe o aviso de chegada de sempre, na hora da portaria
    await q(`delete from entregador_chegada where tenant_id = $1`, [T]);
    await q(`delete from pedido_externo where tenant_id = $1`, [T]);
    portariaDaOficial = null;
    const porQr = await pedido({ canal: 'cardapio', tel: '21987654321', raw: {}, rua: 'Rua A', numero: '10', referencia: 'bl 2 ap 101' });
    await svc.checarChegada(eu(), ...A_500M);
    expect(portarias).toEqual([{ id: porQr, min: 2 }]);
    expect(oficiais).toEqual([porQr]);
  });

  it('portaria: a resposta vai ao app do entregador — o botão o Regem responde; o texto livre soma ao recado e segue ao robô; depois de 30 min, não', async () => {
    const predio = await pedido({ canal: 'cardapio', tel: '21987654321', raw: {}, rua: 'Rua A', numero: '10', referencia: 'apto 302' });
    await q(`insert into entregador_chegada (tenant_id, pedido_id, lat, lng, avisada, portaria_avisada_em) values ($1, $2, -22.83, -43.28, true, now())`, [T, predio]);
    // o telefone da conversa vem com o 55; o do pedido, sem — a chave do telefone liga os dois
    let r = await portaoDaPortaria(db, { tenantId: T, telefone: '5521987654321', texto: 'Aguardo na portaria' });
    expect(r).toMatchObject({ tratou: true, pedidoId: predio });
    expect(r.responder).toContain('esperar na portaria');
    r = await portaoDaPortaria(db, { tenantId: T, telefone: '5521987654321', texto: 'é o apto 302, interfone 3' });
    expect(r).toEqual({ tratou: false, pedidoId: predio });
    const avisos = await q(`select origem, motivo, texto, visto_em from entregador_aviso where pedido_id = $1`, [predio]);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ origem: 'robo', motivo: 'outro', visto_em: null });
    expect(avisos[0].texto).toBe('O cliente vai aguardar na portaria.\nO cliente escreveu: "é o apto 302, interfone 3"');
    expect(rotuloDoAviso('robo', 'outro')).toBe('Resposta ao aviso da portaria');
    expect(rotuloDoAviso('atendimento', 'outro')).toBe('Recado do atendimento');
    // o botão da mensagem normal chega pelo id
    expect(await portaoDaPortaria(db, { tenantId: T, telefone: '5521987654321', texto: '', opcaoId: 'portaria_aguardo' })).toMatchObject({ tratou: true });

    // "Deixe na portaria" (o dono, 30/11: o entregador não é obrigado a subir — deixar só se já está pago), conferido na hora
    // da resposta: este pedido é pago na entrega (sem `pago`, sem parcela pré-paga) → o cliente fica sabendo e o entregador
    // recebe "receba antes", SEM o código.
    await q(`update pedido_externo set codigo_entrega = '7391' where id = $1`, [predio]);
    r = await portaoDaPortaria(db, { tenantId: T, telefone: '5521987654321', texto: '', opcaoId: 'portaria_deixar' });
    expect(r).toMatchObject({ tratou: true, pedidoId: predio });
    expect(r.responder).toContain('pago na entrega');
    let [recado] = await q(`select texto from entregador_aviso where pedido_id = $1`, [predio]);
    expect(recado.texto).toContain('NÃO está pago');
    expect(recado.texto).not.toContain('7391');
    // pago (o Pix confirmado marca `pago`): o entregador recebe o pedido de deixar com o código para concluir
    await q(`update pedido_externo set pago = true where id = $1`, [predio]);
    r = await portaoDaPortaria(db, { tenantId: T, telefone: '5521987654321', texto: 'Deixe na portaria' });
    expect(r).toMatchObject({ tratou: true, pedidoId: predio });
    expect(r.responder).toContain('deixar o seu pedido na portaria');
    [recado] = await q(`select texto from entregador_aviso where pedido_id = $1`, [predio]);
    expect(recado.texto).toContain('DEIXAR NA PORTARIA (o pedido já está pago). Código de entrega para concluir: 7391.');
    // outro telefone: nada; depois de 30 min do aviso: nada
    expect(await portaoDaPortaria(db, { tenantId: T, telefone: '5521911112222', texto: 'Aguardo na portaria' })).toEqual({ tratou: false, pedidoId: null });
    await q(`update entregador_chegada set portaria_avisada_em = now() - interval '31 minutes' where pedido_id = $1`, [predio]);
    expect(await portaoDaPortaria(db, { tenantId: T, telefone: '5521987654321', texto: 'Aguardo na portaria' })).toEqual({ tratou: false, pedidoId: null });
  });

  // F6 da 10ª rodada da avaliação (03/12/2026 — o dono: "detectar quando um pedido está com um entregador; se não estiver
  // ligado, não tem aviso; ligado e em rota, pela lógica o app está em uso"): o que o ATENDENTE sabe do aviso "chegando", pelas
  // MESMAS condições da cerca (`checarChegada`): o entregador da loja no pedido, a posição dos últimos 10 min, o destino com
  // coordenadas, o aviso ainda não dado, e a loja com por onde mandar (oficial ou n8n).
  it('o atendente sabe do aviso "chegando": app ligado e em rota avisa; GPS parado, sem destino, sem entregador ou sem por onde mandar, não', async () => {
    const webhookAntes = process.env.OTP_WEBHOOK_URL;
    delete process.env.OTP_WEBHOOK_URL;
    try {
      await q(`delete from cardapio_config where tenant_id = $1`, [T]);
      await q(`delete from entregador_posicao where tenant_id = $1`, [T]);
      await q(`delete from entregador_config where tenant_id = $1`, [T]);
      await q(`insert into cardapio_config (tenant_id, token, ativo, provedor) values ($1,$2,true,'evolution')`, [T, `tk-${randomUUID()}`]);
      await q(`insert into entregador_posicao (colaborador_id, tenant_id, lat, lng, atualizado_em) values ($1,$2,-22.84,-43.29, now())`, [carlos, T]);
      const casa = await pedido({ canal: 'cardapio', tel: '21987654321', raw: {}, rua: 'Rua A', numero: '12', referencia: 'casa 2' });
      const predio = await pedido({ canal: 'cardapio', tel: '21987650000', raw: {}, rua: 'Rua A', numero: '10', referencia: 'apto 302, bloco B' });
      const jaAvisado = await pedido({ canal: 'cardapio', tel: '21987651111', raw: {}, rua: 'Rua B', numero: '1' });
      const semDestino = await pedido({ canal: 'cardapio', tel: '21987652222', raw: {}, rua: 'Rua C', numero: '2' });
      const semEntregador = await pedido({ canal: 'cardapio', tel: '21987653333', raw: {}, rua: 'Rua D', numero: '3' });
      const naCozinha = await pedido({ canal: 'cardapio', tel: '21987654444', raw: {}, rua: 'Rua E', numero: '4' });
      const ifood = await pedido({ canal: 'ifood', tel: '08007050000', raw: { delivery: { deliveredBy: 'MERCHANT' } }, rua: 'Rua F', numero: '5' });
      await q(`update pedido_externo set entregador_id = null where id = $1`, [semEntregador]);
      await q(`update pedido_externo set status = 'confirmado', entregador_id = null, despachado_em = null where id = $1`, [naCozinha]);
      for (const [id, lat, avisada] of [
        [casa, -22.83, false],
        [predio, -22.83, false],
        [jaAvisado, -22.83, true],
        [semDestino, null, false],
      ] as const)
        await q(`insert into entregador_chegada (tenant_id, pedido_id, lat, lng, avisada) values ($1,$2,$3,$4,$5)`, [T, id, lat, lat == null ? null : -43.28, avisada]);
      const lista = [
        { id: casa, status: 'despachado', tipo: 'entrega', canal: 'cardapio', enderecoReferencia: 'casa 2' },
        { id: predio, status: 'despachado', tipo: 'entrega', canal: 'cardapio', enderecoReferencia: 'apto 302, bloco B' },
        { id: jaAvisado, status: 'despachado', tipo: 'entrega', canal: 'cardapio' },
        { id: semDestino, status: 'despachado', tipo: 'entrega', canal: 'cardapio' },
        { id: semEntregador, status: 'despachado', tipo: 'entrega', canal: 'cardapio' },
        { id: naCozinha, status: 'confirmado', tipo: 'entrega', canal: 'cardapio', enderecoReferencia: 'apto 101' },
        { id: ifood, status: 'despachado', tipo: 'entrega', canal: 'ifood' },
      ];
      const situacoes = async () => Object.fromEntries([...(await avisoDeChegadaDosPedidos(db, T, lista)).entries()]);

      // A loja por QR sem o n8n (nem o global): o aviso não tem por onde sair — nunca promete. O iFood avisa pelo app dele.
      const semPorOnde = await situacoes();
      expect(Object.keys(semPorOnde).sort()).toEqual([casa, predio, jaAvisado, semDestino, semEntregador, naCozinha].sort());
      expect(new Set(Object.values(semPorOnde).map((a: any) => a.situacao))).toEqual(new Set(['semAviso']));
      expect(await avisoDeChegadaDaLoja(db, T, null)).toEqual({ lojaAvisaQuandoChega: false, minutosAntesNoPredio: null });

      // A API oficial, com a portaria de 3 min: o app ligado e em rota avisa (o prédio, 3 min antes); já dado; sem destino e sem
      // entregador no pedido, nada; ainda na cozinha, "quando sair" (a loja usa o app).
      await q(`update cardapio_config set provedor = 'cloud' where tenant_id = $1`, [T]);
      await q(`insert into entregador_config (tenant_id, aviso_portaria_min) values ($1, 3)`, [T]);
      expect(await situacoes()).toEqual({
        [casa]: { situacao: 'vaiAvisar', minutosAntes: null },
        [predio]: { situacao: 'vaiAvisar', minutosAntes: 3 },
        [jaAvisado]: { situacao: 'jaAvisado', minutosAntes: null },
        [semDestino]: { situacao: 'semAviso', minutosAntes: null },
        [semEntregador]: { situacao: 'semAviso', minutosAntes: null },
        [naCozinha]: { situacao: 'quandoSair', minutosAntes: 3 },
      });
      expect(await avisoDeChegadaDaLoja(db, T, null)).toEqual({ lojaAvisaQuandoChega: true, minutosAntesNoPredio: 3 });

      // O app parou de mandar a posição há 15 min (desligado): quem está na rua fica sem aviso; o já dado continua dado.
      await q(`update entregador_posicao set atualizado_em = now() - interval '15 minutes' where colaborador_id = $1`, [carlos]);
      const parado = await situacoes();
      expect([parado[casa].situacao, parado[predio].situacao, parado[jaAvisado].situacao]).toEqual(['semAviso', 'semAviso', 'jaAvisado']);
      expect(parado[naCozinha].situacao).toBe('quandoSair'); // usou o app nos últimos 7 dias

      // Ninguém usa o app há mais de 7 dias: antes de sair, também não promete.
      await q(`update entregador_posicao set atualizado_em = now() - interval '8 days' where colaborador_id = $1`, [carlos]);
      expect((await situacoes())[naCozinha].situacao).toBe('semAviso');
      expect(await avisoDeChegadaDaLoja(db, T, null)).toEqual({ lojaAvisaQuandoChega: false, minutosAntesNoPredio: null });
    } finally {
      if (webhookAntes !== undefined) process.env.OTP_WEBHOOK_URL = webhookAntes;
      await q(`delete from entregador_posicao where tenant_id = $1`, [T]);
      await q(`delete from entregador_config where tenant_id = $1`, [T]);
      await q(`delete from cardapio_config where tenant_id = $1`, [T]);
    }
  });
});
