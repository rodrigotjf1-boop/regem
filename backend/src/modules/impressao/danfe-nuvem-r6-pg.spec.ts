import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FiscalService } from '../fiscal/fiscal.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria da Impressão, RODADA 6 (01/12/2026) — IMP-R6-10, 2ª parte: a DANFE emitida PELA NUVEM para a loja sem servidor local
// (a fila da nuvem). A impressora que imprimiu o cupom da venda passou a ser só etiquetadora ZPL; a loja tem outra caixa ESC/POS
// ativa — a DANFE ia para a ZPL (o histórico vencia, conferindo só `ativo`) e o PC mandava ESC/POS. Agora a mesma regra do
// servidor da loja (`SQL_DANFE_ALVO`): o destino do cupom anterior só vale se AGORA imprime cupom; sem nenhuma que sirva, a DANFE
// fica na fila com ERRO e o motivo (o "Reimprimir" a leva a uma de cupom). Postgres real, como NUVEM (sem EDGE_MODE), com a loja
// sem servidor ativo (`edgeAtivo` = false: o banco de teste é de loja, sem as tabelas da batida). Empresa própria deste arquivo.
jest.mock('../../common/edge-ativo', () => ({ ...jest.requireActual('../../common/edge-ativo'), edgeAtivo: async () => false }));

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('danfe-nuvem-r6-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('IMP-R6-10 na nuvem: a DANFE vai à caixa que imprime cupom agora (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const fiscal = new FiscalService(db, { registrar: async () => undefined } as any);
  const antes = process.env.EDGE_MODE;
  const T = randomUUID();
  const [U, U_SO] = [randomUUID(), randomUUID()];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const impressora = async (loja: string, nome: string, extra: { padrao?: boolean; idadeSeg?: number } = {}) => {
    const id = randomUUID();
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, host, faz_cupom, padrao, created_at)
       values ($1,$2,$3,$4,$5,'impressora',true,'10.0.8.1',true,$6, now() - make_interval(secs => $7))`,
      [id, T, loja, nome, 'tok-' + id, extra.padrao ?? false, extra.idadeSeg ?? 0],
    );
    return id;
  };
  /** Uma venda da loja cujo cupom já saiu na impressora `imp`. */
  const vendaComCupomEm = async (loja: string, imp: string) => {
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status) values ($1,$2,'fechada') returning id`, [T, loja]))[0].id as string;
    await q(`insert into impressao_job (tenant_id, unidade_id, equipamento_id, comanda_id, via, conteudo, status) values ($1,$2,$3,$4,'cliente','CUPOM','impresso')`, [
      T, loja, imp, cmd,
    ]);
    return cmd;
  };
  const viraEtiquetadora = (id: string, lingua: string) =>
    q(`update equipamento set linguagem_etiqueta = $2, faz_etiqueta = true, faz_cupom = false, padrao = false where id = $1`, [id, lingua]);
  const nota = (comandaId: string, unidadeId: string) => ({
    serie: 1, numero: 77, ambiente: '2', valorTotal: 10, chave: 'x', protocolo: null, qrcode: '', unidadeId, comandaId,
  });
  const itens: any[] = [{ quantidade: 1, descricao: 'Burger', precoUnitario: 10 }];
  const danfes = async (cmd: string) =>
    q(`select equipamento_id::text as imp, status, erro from impressao_job where tenant_id = $1 and comanda_id = $2 and via = 'fiscal'`, [T, cmd]);

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    await q(`insert into empresa (id, nome) values ($1,'danfe nuvem r6')`, [T]);
    for (const [u, nome] of [[U, 'Loja'], [U_SO, 'Loja só etiquetadora']]) await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,$3)`, [u, T, nome]);
  });
  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    for (const t of ['impressao_job', 'comanda', 'equipamento', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('IMP-R6-10 (nuvem): a impressora do cupom virou ZPL — a DANFE vai à caixa ESC/POS da loja; a do cupom ainda de bobina continua valendo', async () => {
    const antiga = await impressora(U, 'Caixa', { padrao: true, idadeSeg: 100 });
    const outra = await impressora(U, 'Caixa 2', { idadeSeg: 50 });
    const venda = await vendaComCupomEm(U, antiga);
    await viraEtiquetadora(antiga, 'zpl');
    await (fiscal as any).imprimirDanfe(T, nota(venda, U), itens);
    // Antes: a DANFE pendente na ZPL (a antiga impressora do cupom).
    expect(await danfes(venda)).toEqual([{ imp: outra, status: 'pendente', erro: null }]);
    // Controle: o cupom saiu numa bobina que continua bobina (não a 1ª da reserva) — o histórico vale.
    const terceira = await impressora(U, 'Caixa 3');
    const venda2 = await vendaComCupomEm(U, terceira);
    await (fiscal as any).imprimirDanfe(T, nota(venda2, U), itens);
    expect(await danfes(venda2)).toEqual([{ imp: terceira, status: 'pendente', erro: null }]);
  });

  it('IMP-R6-10 (nuvem): sem nenhuma que imprima cupom — a DANFE fica com ERRO e o motivo (recuperável), nunca pendente na etiquetadora', async () => {
    const so = await impressora(U_SO, 'Argox');
    const venda = await vendaComCupomEm(U_SO, so);
    await viraEtiquetadora(so, 'epl');
    await (fiscal as any).imprimirDanfe(T, nota(venda, U_SO), itens);
    // Antes: pendente na Argox (EPL), para o PC mandar ESC/POS.
    expect(await danfes(venda)).toEqual([
      { imp: so, status: 'erro', erro: 'A Argox é etiquetadora (EPL) e não imprime o cupom. Escolha uma impressora de cupom (ESC/POS) da loja.' },
    ]);
  });
});
