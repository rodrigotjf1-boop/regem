// A IMPRESSÃO NO SERVIDOR DA LOJA CONTRA O POSTGRES — auditoria da Impressão, rodada 6 (01/12/2026), frente E.
// Roda em Node puro (os `edge/*.mjs` são ESM; o jest é CommonJS) dentro do esquema que o `impressao-r6-edge.spec.ts` montou com as
// migrations reais da fila: o spec passa o endereço (TEST_PG_URL) e, em CENARIO_PG (JSON), o esquema e o `item`. Imprime UM JSON
// na última linha do stdout.
//  • 'nao-serve' (IMP-R6-03): o cupom gravado em ESC/POS e a impressora que virou ZPL/EPL antes da reserva (`SQL_NAO_SERVE`);
//  • 'matriz' (IMP-R6-03): documento × linguagem × nome, para o spec comparar com a regra da API;
//  • 'danfe' (IMP-R6-10): a DANFE da venda cuja impressora do cupom virou etiquetadora;
//  • 'estacao' (IMP-R6-03): o "Reimprimir o último" da estação com a impressora que virou etiquetadora.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import * as fila from '../../../edge/impressao-fila.mjs';
import * as cmd from '../../../edge/comando-imprimir.mjs';
import { alvoDaReimpressaoOuRecusa } from '../../../edge/escpos.mjs';

const c = JSON.parse(process.env.CENARIO_PG || '{}');
const r = {};
const pool = c.semBanco ? null : new pg.Pool({ connectionString: process.env.TEST_PG_URL, options: `-c search_path=${c.schema}`, max: 1 });
const query = (s, p) => pool.query(s, p);
const impressora = async (loja, nome, linguagem, extra = {}) => {
  const id = randomUUID();
  await query(
    `insert into equipamento (id, tenant_id, unidade_id, nome, tipo, host, faz_cupom, faz_producao, faz_etiqueta, linguagem_etiqueta, padrao, created_at)
     values ($1,$2,$3,$4,'impressora','10.0.7.1',$5,$6,$7,$8,$9, now() - make_interval(secs => $10))`,
    [id, c.tenant, loja, nome, extra.fazCupom ?? true, extra.fazProducao ?? false, extra.fazEtiqueta ?? false, linguagem, extra.padrao ?? false, extra.idadeSeg ?? 0],
  );
  return id;
};
const job = async (loja, imp, via, conteudo, extra = {}) => {
  const id = randomUUID();
  await query(
    `insert into impressao_job (id, tenant_id, unidade_id, equipamento_id, comanda_id, via, conteudo, status, claim_por, claim_ate)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [id, c.tenant, loja, imp, extra.comanda ?? null, via, conteudo, extra.status ?? 'pendente', extra.claimPor ?? null, extra.claimAte ?? null],
  );
  return id;
};
const linha = async (id) => (await query(`select status, erro, equipamento_id::text as imp from impressao_job where id = $1`, [id])).rows[0];

try {
  // ---- IMP-R6-03: o cupom na fila e o cadastro que vira ZPL antes da reserva do servidor da loja ----
  if (c.item === 'nao-serve') {
    const loja = randomUUID();
    const caixa = await impressora(loja, 'Caixa', 'escpos');
    const bobina = await impressora(loja, 'Bobina 2', 'escpos');
    const zebra = await impressora(loja, 'Zebra', 'zpl', { fazCupom: false, fazEtiqueta: true });
    const cupom = await job(loja, caixa, 'cliente', 'CUPOM DO PEDIDO 12');
    const emCurso = await job(loja, caixa, 'cliente', 'CUPOM DO PEDIDO 13', { status: 'enviando', claimPor: 'outro', claimAte: new Date(Date.now() + 60_000) });
    const naBobina = await job(loja, bobina, 'cliente', 'CUPOM DO PEDIDO 14');
    const etiqueta = await job(loja, zebra, 'etiqueta', '@ETIQUETA:60x40\nPRODUTO');
    // O cadastro passa a identificar a mesma impressora como ZPL (a edição normal de Equipamentos, no servidor da loja).
    await query(`update equipamento set linguagem_etiqueta = 'zpl', faz_etiqueta = true, faz_cupom = false where id = $1`, [caixa]);
    // (Sem a conferência — o código de antes — nada é encerrado e a reserva segue: é o que a prova no antigo mostra.)
    r.encerrados = fila.SQL_NAO_SERVE ? (await query(fila.SQL_NAO_SERVE, [loja])).rowCount : null;
    r.reservados = (await query(fila.SQL_RESERVAR, [`r6e-${process.pid}`, loja, []])).rows.map((x) => ({ id: x.id, ini: String(x.conteudo).slice(0, 2), linguagem: x.linguagem }));
    r.cupom = { id: cupom, ...(await linha(cupom)) };
    r.emCurso = { id: emCurso, ...(await linha(emCurso)) };
    r.naBobina = naBobina;
    r.etiqueta = etiqueta;
  }

  // ---- IMP-R6-03: a matriz documento × linguagem × nome (o spec compara com `documento-da-impressora.ts`) ----
  if (c.item === 'matriz') {
    const loja = randomUUID();
    r.casos = [];
    for (const [doc, via, conteudo] of [['cupom', 'cliente', 'CUPOM'], ['producao', 'producao', 'PEDIDO 9'], ['etiqueta', 'etiqueta', '@ETIQUETA:40x40\nX']]) {
      // A coluna não aceita nulo: o desconhecido ('tspl') vale ESC/POS, como no renderizador.
      for (const lingua of ['escpos', 'zpl', 'epl', 'ZPL', 'tspl']) {
        for (const nome of ['Zebra', '']) {
          const imp = await impressora(loja, nome, lingua);
          const id = await job(loja, imp, via, conteudo);
          r.casos.push({ doc, via, conteudo, lingua, nome, id });
        }
      }
    }
    if (fila.SQL_NAO_SERVE) await query(fila.SQL_NAO_SERVE, [loja]);
    for (const k of r.casos) Object.assign(k, await linha(k.id));
  }

  // ---- IMP-R6-10: a DANFE da venda cuja impressora do cupom passou a ser só etiquetadora ZPL ----
  if (c.item === 'danfe') {
    const rodar = (loja, comandaId) =>
      cmd.enfileirarDanfeDoComando({
        query, minha: loja, dados: { conteudo: 'DANFE NFC-e 77', comandaId }, comandoId: randomUUID(), agora: Date.now(),
        semDestinoDesde: new Map(), recibos: new Map(),
      });
    const danfeDa = async (comandaId) => (await query(`select equipamento_id::text as imp from impressao_job where via = 'fiscal' and comanda_id = $1`, [comandaId])).rows;
    // O cenário do auditor: o cupom já impresso na "Caixa"; ela vira etiquetadora ZPL; a loja tem outra caixa ESC/POS ativa.
    const loja = randomUUID();
    const antiga = await impressora(loja, 'Caixa', 'escpos', { padrao: true, idadeSeg: 100 });
    const outra = await impressora(loja, 'Caixa 2', 'escpos', { idadeSeg: 50 });
    const venda = randomUUID();
    await job(loja, antiga, 'cliente', 'CUPOM', { comanda: venda, status: 'impresso' });
    await query(`update equipamento set linguagem_etiqueta = 'zpl', faz_etiqueta = true, faz_cupom = false, padrao = false where id = $1`, [antiga]);
    r.mudou = await rodar(loja, venda);
    r.mudouDanfe = await danfeDa(venda);
    r.antiga = antiga;
    r.outra = outra;
    // Controle: a impressora do cupom continua de bobina → a DANFE vai nela (o histórico vale, mesmo não sendo a 1ª da reserva).
    const terceira = await impressora(loja, 'Caixa 3', 'escpos');
    r.terceira = terceira;
    const venda2 = randomUUID();
    await job(loja, terceira, 'cliente', 'CUPOM', { comanda: venda2, status: 'impresso' });
    r.controle = await rodar(loja, venda2);
    r.controleDanfe = await danfeDa(venda2);
    // Sem nenhuma que sirva antes do 1º aceite (a loja só com a etiquetadora): espera, nada gravado.
    const lojaSo = randomUUID();
    const so = await impressora(lojaSo, 'Caixa única', 'escpos');
    const venda3 = randomUUID();
    await job(lojaSo, so, 'cliente', 'CUPOM', { comanda: venda3, status: 'impresso' });
    await query(`update equipamento set linguagem_etiqueta = 'epl', faz_etiqueta = true, faz_cupom = false where id = $1`, [so]);
    r.semDestino = await rodar(lojaSo, venda3);
    r.semDestinoDanfe = await danfeDa(venda3);
  }

  // ---- IMP-R6-03: o "Reimprimir o último" da estação (sem banco) ----
  if (c.item === 'estacao') {
    r.casos = [];
    for (const conteudo of ['CUPOM DO PEDIDO 12', '@ETIQUETA:60x40\nPRODUTO']) {
      for (const linguagem of ['escpos', 'zpl', 'epl', 'EPL', null]) {
        const lista = [{ id: 'imp-1', nome: 'Caixa', ativo: true, conexao: 'rede', host: '10.0.0.1', porta: 9100, linguagem }];
        const d = alvoDaReimpressaoOuRecusa({ conteudo, impressora: 'Caixa', linguagem: 'escpos' }, lista, 'imp-1', { batidaOk: true, listaEm: 0, agora: 0 });
        r.casos.push({ conteudo, linguagem, recusa: d.recusa ?? null, alvoLinguagem: d.alvo?.linguagem ?? null });
      }
    }
  }
} finally {
  if (pool) await pool.end();
}
console.log(JSON.stringify(r));
