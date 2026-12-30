import { randomUUID } from 'node:crypto';
import { URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { montarCaixa } from './caixa-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS TABELAS DO CAIXA DOS PRÓXIMOS DIAS (mig 648) contra o Postgres: a migration roda duas vezes, a tabela só abre para a API, o que é prova não
// muda depois de gravado, e o banco recusa a anotação que não faz sentido.
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('migration-do-caixa-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const TABELAS = ['bc_juro', 'caixa_dias_ajuste', 'caixa_dias_data', 'caixa_dias_previsao', 'caixa_dias_proposta', 'caixa_dias_retirada', 'caixa_dias_saldo'];
/** O código que o Postgres dá à recusa: 23514 = a conferência da tabela, 23505 = já existe uma, P0001 = o gatilho. */
const recusou = (p: Promise<unknown>): Promise<string> => p.then(() => 'passou', (e: any) => String(e.code));

descrever('as tabelas do caixa dos próximos dias', () => {
  const caixa = montarCaixa('mig');
  let t = '';
  beforeAll(async () => {
    await caixa.subir();
    t = (await caixa.empresa()).t;
  });
  afterAll(caixa.descer);

  it('a migration roda duas vezes sem mudar nada, e a conferência dela mostra as sete tabelas inteiras', async () => {
    await caixa.q(`update bc_juro set de = '2026-12-08', ate = '2026-12-14', ano_centesimos = 1646, bancos = 15, lida_em = now() where tipo = 'antecipar'`);
    const r = await caixa.outraVez('648_caixa_dos_proximos_dias.sql');
    const de = (oQue: string) => Object.fromEntries(r.filter((l) => l.o_que === oQue).map((l) => [l.nome, l.detalhe]));
    expect(de('tabela')).toEqual(Object.fromEntries(TABELAS.map((x) => [x, 'rls=true'])));
    expect(de('colunas')).toEqual({
      bc_juro: '9', caixa_dias_ajuste: '20', caixa_dias_data: '17', caixa_dias_previsao: '6', caixa_dias_proposta: '15', caixa_dias_retirada: '10', caixa_dias_saldo: '8',
    });
    expect(Object.keys(de('gatilho'))).toEqual(['trg_caixa_dias_previsao_so_acrescenta', 'trg_caixa_dias_saldo_so_acrescenta']);
    // As quatro taxas, uma vez só cada uma, com a que já tinha sido lida.
    expect(de('juros')).toEqual({ bc_juro: '4' });
    expect(await caixa.q(`select tipo, codigo, ano_centesimos from bc_juro order by tipo`)).toEqual([
      { tipo: 'antecipar', codigo: '303101', ano_centesimos: 1646 }, { tipo: 'especial', codigo: '216101', ano_centesimos: null },
      { tipo: 'garantida', codigo: '217101', ano_centesimos: null }, { tipo: 'giro', codigo: '210101', ano_centesimos: null },
    ]);
  });

  it('nenhuma das sete abre porta para a API pública do banco', async () => {
    const abertas = await caixa.q(
      `select p.tablename from pg_policies p where p.schemaname = $1 and p.tablename = any($2::text[]) and not ('regem_rls' = any(p.roles))`, [caixa.SCHEMA, TABELAS],
    );
    expect(abertas).toEqual([]);
  });

  it('o saldo digitado e a previsão guardada não mudam depois de gravados', async () => {
    await caixa.q(`insert into caixa_dias_saldo (id, tenant_id, centavos, dia) values ($1, $2, -12345, '2027-01-29')`, [randomUUID(), t]);
    await caixa.q(`insert into caixa_dias_previsao (tenant_id, feita_em, saldo_em, saldo_de, saldos) values ($1, '2027-01-29', '2027-01-28', 'extrato', '{100,200}')`, [t]);
    expect(await recusou(caixa.q(`update caixa_dias_saldo set centavos = 1 where tenant_id = $1`, [t]))).toBe('P0001');
    expect(await recusou(caixa.q(`update caixa_dias_previsao set saldos = '{1,2}' where tenant_id = $1`, [t]))).toBe('P0001');
    // Uma por dia, com um número para cada dia, até noventa dias à frente.
    const outra = (dia: string, saldos: string) => recusou(caixa.q(`insert into caixa_dias_previsao (tenant_id, feita_em, saldo_em, saldo_de, saldos) values ($1, $2, $2, 'digitado', $3)`, [t, dia, saldos]));
    expect(await outra('2027-01-29', '{1}')).toBe('23505');
    expect(await outra('2027-01-30', '{}')).toBe('23514');
    expect(await outra('2027-01-30', '{1,NULL}')).toBe('23514');
    expect(await outra('2027-01-30', `{${Array.from({ length: 92 }, () => '1').join(',')}}`)).toBe('23514');
    expect(await outra('2027-01-30', `{${Array.from({ length: 91 }, () => '1').join(',')}}`)).toBe('passou');
  });

  it('a mesma saída muda de dia uma vez só, sempre para depois, e nunca é uma obrigação da agenda de impostos', async () => {
    const muda = (x: { de?: string; para?: string; deOnde?: string; centavos?: number } = {}) =>
      recusou(
        caixa.q(
          `insert into caixa_dias_data (id, tenant_id, chave, de_onde, nome, de, para, centavos, total_centavos) values ($1, $2, 'costume:loja:carne', $3, 'Carne', $4, $5, $6, 820000)`,
          [randomUUID(), t, x.deOnde ?? 'costume', x.de ?? '2027-02-09', x.para ?? '2027-02-11', x.centavos ?? 820_000],
        ),
      );
    expect(await muda({ para: '2027-02-09' })).toBe('23514');
    expect(await muda({ deOnde: 'agenda' })).toBe('23514');
    expect(await muda({ centavos: 820_001 })).toBe('23514');
    expect(await muda()).toBe('passou');
    expect(await muda({ para: '2027-02-12' })).toBe('23505');
    await caixa.q(`update caixa_dias_data set desfeita_em = now() where tenant_id = $1`, [t]);
    expect(await muda({ para: '2027-02-12' })).toBe('passou');
  });

  it('a taxa do Banco Central vale inteira: a taxa, a semana e a hora da leitura juntas', async () => {
    expect(await recusou(caixa.q(`update bc_juro set ano_centesimos = 1700 where tipo = 'giro'`))).toBe('23514');
    expect(await recusou(caixa.q(`update bc_juro set erro = 'a página não respondeu', tentou_em = now() where tipo = 'giro'`))).toBe('passou');
  });
});
