import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { IfoodService } from './ifood.service';
import { IfoodPoller } from './ifood.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R2-05 (auditoria de Integrações, rodada 2, 30/11/2026; persiste na R3): o ENCERRAMENTO da disputa do iFood (HSS) que
// chega sem a abertura (HSD) gravada. A gravação da abertura falhou (o HSD ficou sem confirmação e vai voltar), o HSS chegou:
// `registrarEncerramento` não achava o caso, devolvia falso e o HSS era confirmado mesmo assim; na repetição do HSD, o caso
// ABRIA (com prazo, para a loja responder) apesar de a disputa já ter terminado. Pelo poller de verdade, com o serviço de
// verdade e o Postgres real; o iFood é de mentira (a lista de eventos e a confirmação de leitura).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ifood-disputa-ordem-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const PEDIDO = `ord-${randomUUID().slice(0, 8)}`;
const hsd = (disputa: string, id = `hsd-${disputa}`) => ({
  id,
  code: 'HSD',
  fullCode: 'HANDSHAKE_DISPUTE',
  orderId: PEDIDO,
  createdAt: '2026-11-30T20:00:00.000Z',
  metadata: {
    id: disputa,
    action: 'CANCELLATION',
    handshakeType: 'AFTER_DELIVERY',
    message: 'Faltou a batata.',
    expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    timeoutAction: 'ACCEPT_CANCELLATION',
    alternatives: [{ id: 'alt-1', type: 'REFUND', metadata: { maxAmount: { currency: 'BRL', value: '1290' } } }],
  },
});
const hss = (disputa: string | null, status = 'ACCEPTED', id = `hss-${disputa}`) => ({
  id,
  code: 'HSS',
  fullCode: 'HANDSHAKE_SETTLEMENT',
  orderId: PEDIDO,
  createdAt: '2026-11-30T20:05:00.000Z',
  metadata: { ...(disputa ? { disputeId: disputa } : {}), status, reason: 'cliente' },
});

descrever('INT-R2-05 — o encerramento da disputa do iFood sem a abertura (Postgres)', () => {
  let pool: Pool;
  let ifood: any;
  let poller: IfoodPoller;
  let pedidoId: string;
  const T = randomUUID();
  const ig: any = { id: randomUUID(), tenantId: T, unidadeId: null, merchantId: 'm-1', config: {} };
  const avisos: Array<{ ev: string; p: any }> = [];
  const confirmados: string[] = [];
  const anotados: string[] = [];
  let lote: any[] = [];
  let falharAbertura = 0;
  let anotarGrava = true;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const casos = () => q(`select * from atendimento_chamado where tenant_id = $1 order by criado_em`, [T]);
  const volta = async (eventos: any[]) => {
    lote = eventos;
    confirmados.length = 0;
    await poller.tick();
    return [...confirmados];
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    const db: any = drizzle(pool, { schema });
    ifood = new IfoodService(db, { emit: (ev: string, p: any) => avisos.push({ ev, p }) } as any);
    ifood.integracoesAtivas = async () => [ig];
    ifood.polling = async () => lote;
    ifood.acknowledge = async (_ig: any, evs: any[]) => {
      confirmados.push(...evs.map((e) => e.id));
      return { confirmados: evs.length, pendentes: 0, falhas: [] };
    };
    ifood.anotarEventoNaoTratado = async (_ig: any, ev: any) => (anotados.push(ev.id), anotarGrava);
    // "Interromper a gravação da abertura": a falha de banco no registro do HSD (o evento fica sem confirmação e volta).
    const real = ifood.registrarDisputa.bind(ifood);
    ifood.registrarDisputa = async (...a: any[]) => {
      if (falharAbertura > 0) {
        falharAbertura--;
        throw new Error('conexão perdida no meio da gravação');
      }
      return real(...a);
    };
    poller = new IfoodPoller(ifood, {} as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste iFood disputa fora de ordem')`, [T]);
    const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [T]);
    ig.unidadeId = loja;
    [{ id: pedidoId }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, external_id, display_id, numero, cliente_nome)
       values ($1,$2,'ifood','delivery','[]',54.8,'concluido',$3,'4521',12,'Ana P.') returning id`,
      [T, loja, PEDIDO],
    );
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['atendimento_chamado', 'pedido_externo', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });
  beforeEach(async () => {
    delete process.env.EDGE_MODE;
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    avisos.length = 0;
    anotados.length = 0;
    falharAbertura = 0;
    anotarGrava = true;
    await q(`delete from atendimento_chamado where tenant_id = $1`, [T]);
  });
  afterEach(() => jest.restoreAllMocks());

  it('o cenário do auditor: a abertura falha, o encerramento chega e é GRAVADO antes de confirmado; a abertura repetida não abre nada', async () => {
    falharAbertura = 1;
    // Volta 1: o HSD não grava (fica sem confirmação); o HSS chega no mesmo lote.
    expect(await volta([hsd('d-1'), hss('d-1')])).toEqual(['hss-d-1']);
    let cs = await casos();
    // O encerramento ficou gravado, correlacionado à disputa e ao pedido — já resolvido (antes: nada gravado, só o ACK).
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ tipo: 'disputa', canal: 'ifood', externo_id: 'd-1', status: 'resolvido', decisao: 'aceito', prazo_em: null, pedido_id: pedidoId, pedido_numero: '12' });
    expect(cs[0].detalhe.encerramento).toMatchObject({ status: 'ACCEPTED' });
    // Volta 2: o iFood repete o HSD — confirmado, mas o caso continua resolvido, sem prazo, e nada "abre" na central.
    expect(await volta([hsd('d-1')])).toEqual(['hsd-d-1']);
    cs = await casos();
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ status: 'resolvido', decisao: 'aceito', prazo_em: null, mensagem: 'Faltou a batata.' });
    // A abertura tardia completou o caso com o que o iFood mandou (a tela mostra a fala e o resultado).
    expect(cs[0].detalhe.disputa).toMatchObject({ id: 'd-1', acaoAutomatica: 'ACCEPT_CANCELLATION' });
    expect(cs[0].detalhe.encerramento).toMatchObject({ status: 'ACCEPTED' });
    expect(avisos.filter((a) => a.ev === 'atendimento.novo')).toHaveLength(0);
  });

  it('ordem contrária (controle): a abertura abre o caso com prazo; o encerramento o resolve; as repetições não mudam nada', async () => {
    expect(await volta([hsd('d-2')])).toEqual(['hsd-d-2']);
    let [c] = await casos();
    expect(c).toMatchObject({ status: 'aberto', externo_id: 'd-2' });
    expect(c.prazo_em).not.toBeNull();
    expect(avisos.filter((a) => a.ev === 'atendimento.novo')).toHaveLength(1);
    expect(await volta([hss('d-2', 'EXPIRED')])).toEqual(['hss-d-2']);
    [c] = await casos();
    expect(c).toMatchObject({ status: 'resolvido', decisao: 'expirou', prazo_em: null, mensagem: 'Faltou a batata.' });
    // O iFood repete os dois, nas duas ordens: um caso só, resolvido, com a decisão de antes.
    expect(await volta([hss('d-2', 'EXPIRED'), hsd('d-2')])).toEqual(['hss-d-2', 'hsd-d-2']);
    expect(await volta([hsd('d-2'), hss('d-2', 'EXPIRED')])).toEqual(['hsd-d-2', 'hss-d-2']);
    const cs = await casos();
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ status: 'resolvido', decisao: 'expirou', prazo_em: null });
    expect(avisos.filter((a) => a.ev === 'atendimento.novo')).toHaveLength(1);
  });

  it('o encerramento repetido ANTES da abertura não duplica; depois a abertura só completa', async () => {
    expect(await volta([hss('d-3', 'REJECTED'), hss('d-3', 'REJECTED', 'hss-d-3-de-novo')])).toEqual(['hss-d-3', 'hss-d-3-de-novo']);
    expect(await volta([hsd('d-3')])).toEqual(['hsd-d-3']);
    const cs = await casos();
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ status: 'resolvido', decisao: 'recusado', prazo_em: null });
  });

  // INT-R1-83 (auditoria de Integrações d8e23ffe, 09/12/2026): o HSS de MAIS TEMPO como no "Guia de negociação" do iFood
  // (`selectedDisputeAlternative.metadata.additionalTimeMinutes`) gravava os minutos NULOS — o Regem lia só
  // `additionalTimeInMinutes`. Os dois caminhos: o caso criado JÁ resolvido (sem a abertura) e o caso aberto que o HSS resolve.
  const hssMaisTempo = (disputa: string, meta: Record<string, unknown>) => ({
    id: `hss-${disputa}`,
    code: 'HSS',
    fullCode: 'HANDSHAKE_SETTLEMENT',
    orderId: PEDIDO,
    createdAt: '2026-12-09T20:05:00.000Z',
    metadata: { disputeId: disputa, status: 'ALTERNATIVE_REPLIED', selectedDisputeAlternative: { id: 'alt-9', type: 'ADDITIONAL_TIME', metadata: meta } },
  });

  it('INT-R1-83: o HSS de mais tempo guarda os 10 minutos do campo da doc — no caso criado resolvido e no caso aberto que ele resolve', async () => {
    // Sem a abertura: o encerramento cria o caso já resolvido.
    expect(await volta([hssMaisTempo('d-6', { additionalTimeReason: 'HIGH_STORE_DEMAND', additionalTimeMinutes: 10 })])).toEqual(['hss-d-6']);
    // Com a abertura antes: o encerramento atualiza o caso aberto.
    expect(await volta([hsd('d-7')])).toEqual(['hsd-d-7']);
    expect(await volta([hssMaisTempo('d-7', { additionalTimeReason: 'HIGH_STORE_DEMAND', additionalTimeMinutes: 10 })])).toEqual(['hss-d-7']);
    // A grafia da página "Plataforma de negociação" (`additionalTimeInMinutes`) continua valendo.
    expect(await volta([hssMaisTempo('d-8', { reason: 'HIGH_STORE_DEMAND', additionalTimeInMinutes: 30 })])).toEqual(['hss-d-8']);
    const porDisputa = Object.fromEntries((await casos()).map((c: any) => [c.externo_id, c]));
    expect(porDisputa['d-6']).toMatchObject({ status: 'resolvido', decisao: 'proposta_aceita' });
    expect(porDisputa['d-6'].detalhe.encerramento.proposta).toEqual({ tipo: 'ADDITIONAL_TIME', centavos: null, minutos: 10 });
    expect(porDisputa['d-7']).toMatchObject({ status: 'resolvido', decisao: 'proposta_aceita', mensagem: 'Faltou a batata.' });
    expect(porDisputa['d-7'].detalhe.encerramento.proposta).toEqual({ tipo: 'ADDITIONAL_TIME', centavos: null, minutos: 10 });
    expect(porDisputa['d-8'].detalhe.encerramento.proposta).toEqual({ tipo: 'ADDITIONAL_TIME', centavos: null, minutos: 30 });
  });

  it('o encerramento sem o id da disputa: a forma vai à telemetria ANTES da confirmação; não gravou → sem confirmação', async () => {
    anotarGrava = false;
    expect(await volta([hss(null, 'ACCEPTED', 'hss-sem-id')])).toEqual([]);
    anotarGrava = true;
    expect(await volta([hss(null, 'ACCEPTED', 'hss-sem-id')])).toEqual(['hss-sem-id']);
    expect(anotados).toEqual(['hss-sem-id', 'hss-sem-id']);
    expect(await casos()).toHaveLength(0);
  });
});
