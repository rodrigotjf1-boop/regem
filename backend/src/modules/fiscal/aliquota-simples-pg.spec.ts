import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { FiscalService } from './fiscal.service';
import { AliquotaSimplesService } from './aliquota-simples.service';
import { precisaRefazer, rbt12PeloRegem } from './aliquota-simples';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ALÍQUOTA DO SIMPLES DA COMPETÊNCIA, contra o Postgres (mig 601): a RBT12 pelas vendas que contam das lojas do mesmo CNPJ
// (a gorjeta fora), só com os 12 meses cobertos; a do PGDAS-D da mesma competência vencendo; o salvar da configuração que
// confere os campos e refaz a foto; e a rotina que refaz na virada do mês e não regrava à toa.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('aliquota-simples-pg.spec: sem TEST_PG_URL — PULADO');

descrever('a alíquota do Simples da competência, contra o Postgres', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool) as any;
  const fiscal = new FiscalService(db, { registrar: async () => {} } as any);
  const rotina = new AliquotaSimplesService(db);
  const empresas: string[] = [];

  /** Uma empresa com as lojas e a configuração fiscal da empresa inteira (CNPJ do Simples, RJ). */
  async function empresa(lojas: number, cnpj = '11222333000181') {
    const e = await pool.query(`insert into empresa (nome) values ('Teste IBS/CBS') returning id`);
    const t = e.rows[0].id as string;
    empresas.push(t);
    const us: string[] = [];
    for (let i = 0; i < lojas; i++)
      us.push((await pool.query(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, `Loja ${i + 1}`])).rows[0].id);
    await pool.query(
      `insert into fiscal_config (tenant_id, unidade_id, ativo, ambiente, crt, regime, cnpj, uf)
       values ($1, null, true, '1', 1, 'simples', $2, 'RJ')`,
      [t, cnpj],
    );
    return { t, us };
  }
  /** Uma venda de balcão fechada no instante dado (com a taxa de serviço embutida, se houver). */
  const venda = (t: string, u: string, quando: string, total: number, servicoPct = 0) =>
    pool.query(
      `insert into comanda (tenant_id, unidade_id, status, total, taxa_servico_pct, fechada_em)
       values ($1, $2, 'fechada', $3, $4, $5)`,
      [t, u, total, servicoPct, quando],
    );
  /** Uma venda por mês, de fev/2026 a fev/2027 (a de fev/2026 prova que o Regem cobre a janela de 03/2027). */
  async function anoDeVendas(t: string, u: string, valor: number) {
    for (let m = 0; m < 13; m++) {
      const d = new Date(Date.UTC(2026, 1 + m, 15, 15, 0, 0));
      await venda(t, u, d.toISOString(), valor);
    }
  }
  const cfgDe = async (t: string) =>
    (await pool.query(
      `select id, tenant_id, unidade_id, crt, cnpj, uf, ibscbs_rbt12_pgdas::text as ibscbs_rbt12_pgdas, ibscbs_rbt12_pgdas_comp,
              ibscbs_aliquota, updated_at from fiscal_config where tenant_id = $1 and unidade_id is null`,
      [t],
    )).rows[0];

  afterAll(async () => {
    for (const t of empresas) await pool.query('delete from empresa where id = $1', [t]);
    await pool.end();
  });

  it('a RBT12 soma as vendas das lojas do mesmo CNPJ nos 12 meses antes, sem a gorjeta, no fuso da UF', async () => {
    const { t, us } = await empresa(2);
    await anoDeVendas(t, us[0], 1000);
    await anoDeVendas(t, us[1], 500);
    // A gorjeta fica fora: R$ 110 com 10% de serviço = R$ 100 de faturamento.
    await venda(t, us[0], '2026-06-20T15:00:00Z', 110, 10);
    // Fora da janela de 03/2027 (01/03/2026 a 28/02/2027 no RJ): 28/02/2026 23:30 no RJ e 01/03/2027 00:10 no RJ.
    await venda(t, us[0], '2026-03-01T02:30:00Z', 9999);
    await venda(t, us[0], '2027-03-01T03:10:00Z', 9999);
    const r = await rbt12PeloRegem(db, { tenant_id: t, cnpj: '11.222.333/0001-81', uf: 'RJ' }, '2027-03');
    // 12 meses na janela (mar/2026 a fev/2027) × 1.500 + 100.
    expect(r).toEqual({ valor: '18100.00', motivo: null });
  });

  it('sem venda antes da janela, ou com mês faltando, não chuta: pede a do PGDAS-D', async () => {
    const a = await empresa(1);
    await venda(a.t, a.us[0], '2026-11-10T15:00:00Z', 100);
    const semHistorico = await rbt12PeloRegem(db, { tenant_id: a.t, cnpj: '11222333000181', uf: 'RJ' }, '2027-03');
    expect(semHistorico.valor).toBeNull();
    expect(semHistorico.motivo).toMatch(/PGDAS-D da competência 03\/2027/);

    const b = await empresa(1);
    await anoDeVendas(b.t, b.us[0], 100);
    await pool.query(`delete from comanda where tenant_id = $1 and fechada_em between '2026-07-01' and '2026-07-31'`, [b.t]);
    const comBuraco = await rbt12PeloRegem(db, { tenant_id: b.t, cnpj: '11222333000181', uf: 'RJ' }, '2027-03');
    expect(comBuraco).toEqual({ valor: null, motivo: expect.stringMatching(/em 1 dos 12 meses/) });
  });

  it('o salvar confere os campos, guarda a RBT12 do PGDAS-D e refaz a foto (que vence a do Regem)', async () => {
    const { t, us } = await empresa(1);
    await anoDeVendas(t, us[0], 1000);
    // Fora da lista, um sem o outro, valor que não é dinheiro: 400 antes de gravar.
    await expect(fiscal.setConfig(t, null, { ibscbsRegime: 'outro' })).rejects.toThrow(/Regime do IBS\/CBS inválido/);
    await expect(fiscal.setConfig(t, null, { ibscbsAtivSn: '02' })).rejects.toThrow(/Atividade do Simples inválida/);
    await expect(fiscal.setConfig(t, null, { ibscbsRbt12Pgdas: '500000' })).rejects.toThrow(/junto com a competência/);
    await expect(fiscal.setConfig(t, null, { ibscbsRbt12Pgdas: '5,00,0', ibscbsRbt12PgdasComp: '2027-03' })).rejects.toThrow(/valor em reais/);
    await expect(fiscal.setConfig(t, null, { ibscbsRbt12Pgdas: '-1', ibscbsRbt12PgdasComp: '2027-03' })).rejects.toThrow(/maior que zero/);
    await expect(fiscal.setConfig(t, null, { ibscbsRbt12Pgdas: '500000', ibscbsRbt12PgdasComp: '2027-13' })).rejects.toThrow(/AAAA-MM/);
    // Uma foto de outra competência não serve; o salvar sempre refaz com o mês de agora.
    const salvo: any = await fiscal.setConfig(t, null, { ibscbsRbt12Pgdas: '500000,00', ibscbsRbt12PgdasComp: '2027-03' });
    expect(salvo.ibscbsRbt12Pgdas).toBe('500000.00');
    expect(salvo.ibscbsRbt12PgdasComp).toBe('2027-03');
    expect(salvo.ibscbsAliquota).toMatchObject({ competencia: expect.stringMatching(/^\d{4}-\d{2}$/) });
    // Apagar: os dois vazios.
    const limpo: any = await fiscal.setConfig(t, null, { ibscbsRbt12Pgdas: '', ibscbsRbt12PgdasComp: '' });
    expect(limpo.ibscbsRbt12Pgdas).toBeNull();
    expect(limpo.ibscbsRbt12PgdasComp).toBeNull();
    // A foto nunca vem do corpo.
    await fiscal.setConfig(t, null, { ibscbsAliquota: { competencia: '2099-01', pCBSSN: '9.9999' } });
    expect((await cfgDe(t)).ibscbs_aliquota.competencia).not.toBe('2099-01');
  });

  it('a rotina: na virada da competência grava a foto nova; no meio do mês, com a foto em dia, não regrava', async () => {
    const { t, us } = await empresa(1);
    await anoDeVendas(t, us[0], 1000); // RBT12 de 03/2027 = 12.000 → 1ª faixa
    await pool.query(
      `update fiscal_config set ibscbs_rbt12_pgdas = 500000, ibscbs_rbt12_pgdas_comp = '2027-04' where tenant_id = $1`,
      [t],
    );
    const virada = new Date('2027-03-01T03:05:00Z'); // 01/03/2027 00:05 no RJ
    await rotina.umaVolta(virada, t);
    const f1 = (await cfgDe(t)).ibscbs_aliquota;
    expect(f1).toMatchObject({ competencia: '2027-03', origem: 'regem', rbt12: '12000.00', faixa: 1, pCBSSN: '0.6132', pIBSSN: '0.0068', motivo: null });

    // No meio do mês a foto está em dia: nada muda (nem o updated_at, que desceria à loja à toa).
    const antes = (await cfgDe(t)).updated_at;
    const meio = new Date('2027-03-15T15:00:00Z');
    expect(precisaRefazer(await cfgDe(t), meio)).toBe(false);
    await rotina.umaVolta(meio, t);
    expect((await cfgDe(t)).updated_at).toEqual(antes);

    // Em abril, a RBT12 do PGDAS-D informada para 04/2027 vence a do Regem.
    await rotina.umaVolta(new Date("2027-04-01T03:05:00Z"), t);
    expect((await cfgDe(t)).ibscbs_aliquota).toMatchObject({ competencia: '2027-04', origem: 'pgdas', faixa: 3, pCBSSN: '1.0314' });
  });

  it('a emissão de produção depois de 01/03/2027 sem a foto do mês é recusada antes de reservar o número', async () => {
    const { t } = await empresa(1);
    const decidir = (agora: Date) =>
      (fiscal as any).ibscbsDaEmissao(
        { crt: 1, ambiente: '1', uf: 'RJ', ibscbs_regime: 'sn_sem_regular', ibscbs_ativ_sn: '01', ibscbs_aliquota: null },
        agora,
        [{ descricao: 'X-Salada', cClassTrib: '200047', quantidade: 1, precoUnitario: 10 }],
      );
    expect(decidir(new Date('2027-02-28T15:00:00Z'))).toBeNull();
    expect(() => decidir(new Date('2027-03-01T15:00:00Z'))).toThrow(/Nenhuma nota foi emitida/);
    expect(t).toBeTruthy();
  });
});
