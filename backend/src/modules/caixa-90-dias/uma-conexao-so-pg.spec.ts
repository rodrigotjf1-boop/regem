import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { AGORA, montarCaixa } from './caixa-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// UMA CONEXÃO SÓ (V136), como a de Contas a pagar: com a transação aberta, o que consultar ou auditar por fora dela não acha conexão livre e
// falha em 3 segundos. Em produção isso só aparece com o pool cheio. Cada caminho que grava no caixa passa por aqui.

jest.setTimeout(60_000);

(URL_PG ? describe : describe.skip)('o caixa dos próximos dias com uma conexão só (Postgres)', () => {
  const caixa = montarCaixa('caixaumaconexao', { conexoes: 1 });
  const { porta, db, q } = caixa;
  beforeAll(() => caixa.subir(), 180_000);
  afterAll(() => caixa.descer(), 60_000);

  it('a prova enxerga: quem consulta por fora da transação aberta não acha conexão', async () => {
    const porFora = db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1`);
      await db.execute(sql`select 1`);
    });
    await expect(porFora).rejects.toThrow();
    await expect(db.transaction((tx: any) => tx.execute(sql`select 1`))).resolves.toBeTruthy();
  });

  it('ler, dizer o saldo, combinar a data, pôr a proposta, dizer a retirada, os lembretes, os ajustes e a previsão do dia', async () => {
    const e = await caixa.doDesenho();
    await caixa.extrato(e, e.centro, { linhas: [{ dia: '2027-01-05', centavos: -400_000, tipo: 'retirada_dono' }] });
    const lido: any = await porta.ler(e.paulo, {});
    const { chave, para, centavos } = lido.conta.opcoes.find((o: any) => o.chave === 'compra-1').mudanca;
    const [mudanca, proposta] = [randomUUID(), randomUUID()];
    const [{ id: retirada }] = await q(`select id::text as id from banco_lancamento where tenant_id = $1 and tipo = 'retirada_dono'`, [e.t]);
    const feito = [
      await porta.mudarData(e.paulo, { id: mudanca, opcao: 'compra-1', chave, para, centavos }),
      await porta.desfazerData(e.paulo, mudanca),
      await porta.dizerSaldo(e.paulo, { id: randomUUID(), centavos: 1_000_000 }),
      await porta.porProposta(e.paulo, { id: proposta, deQuem: 'Banco Exemplo', valorCentavos: 3_000_000, vezes: 12, juroMesMilesimos: 2300, seguroCentavos: 0, tarifaCentavos: 0, impostoCentavos: null }),
      await porta.tirarProposta(e.paulo, proposta),
      await porta.dizerRetirada(e.paulo, retirada, { oQueE: 'lucro', quemId: e.paulo.colaboradorId, versao: 0 }),
      await porta.lembrete(e.paulo, { qual: 'registrato' }),
    ];
    expect(feito).toEqual(feito.map(() => ({ ok: true })));
    const { versao }: any = await porta.ajustes(e.paulo);
    expect(await porta.mudarAjustes(e.paulo, { versao, dias: 60 })).toMatchObject({ ok: true });
    expect([await porta.apoio(e.paulo), await porta.credito(e.paulo)]).toEqual([expect.objectContaining({ socios: expect.anything() }), expect.objectContaining({ propostas: expect.anything() })]);
    expect(await caixa.rotina.volta(new Date(AGORA), e.t)).toMatchObject({ guardadas: 1, falharam: 0 });
    expect(await porta.previsao(e.paulo)).toMatchObject({ completas: 0 });
  });
});
