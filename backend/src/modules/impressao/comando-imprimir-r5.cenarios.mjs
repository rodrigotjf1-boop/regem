// OS COMANDOS DE IMPRESSÃO DA NUVEM NO SERVIDOR DA LOJA CONTRA O POSTGRES — auditoria da Impressão, rodada 5 (01/12/2026).
// Roda em Node puro (o comando-imprimir.mjs é ESM; o jest é CommonJS) dentro do esquema que o `comando-imprimir-r5.spec.ts`
// montou com as migrations reais da fila: o spec passa o endereço (TEST_PG_URL) e, em CENARIO_PG (JSON), o esquema, os ids e o
// `item` a rodar. Cada execução é uma "nova instância" do servidor da loja (sem recibo, sem espera na memória — só o que o
// banco guarda). Imprime UM JSON na última linha do stdout.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import * as cmd from '../../../edge/comando-imprimir.mjs';

const c = JSON.parse(process.env.CENARIO_PG || '{}');
const pool = new pg.Pool({ connectionString: process.env.TEST_PG_URL, options: `-c search_path=${c.schema}`, max: 1 });
const query = (s, p) => pool.query(s, p);
const r = {};
const agora = Date.now();
const danfes = async () =>
  (await query(`select equipamento_id::text as imp, status from impressao_job where via = 'fiscal' order by criado_em, id`)).rows;
const padrao = (id) => query(`update equipamento set padrao = (id = $1::uuid) where id = any($2::uuid[])`, [id, [c.p1, c.p2]]);

try {
  // ---- IMP-R4-08: a DANFE sem comanda, a impressora padrão TROCADA entre a 1ª entrega e a repetição ----
  if (c.item === 'danfe-padrao') {
    await padrao(c.p1);
    const comandoId = randomUUID();
    const rodar = (extra = {}) =>
      cmd.enfileirarDanfeDoComando({
        query, minha: c.loja, dados: { conteudo: 'DANFE NFC-e 123', comandaId: null }, comandoId, agora,
        semDestinoDesde: new Map(), recibos: new Map(), ...extra,
      });
    r.primeira = await rodar();
    r.repetida = await rodar(); // a mesma impressora padrão: um trabalho (já era assim)
    r.depoisDaRepetida = await danfes();
    // O auditor: a 1ª via impressa, a padrão trocada, a mesma ordem reentregue (a confirmação à nuvem se perdeu).
    await query(`update impressao_job set status = 'impresso', impresso_em = now() where via = 'fiscal'`);
    await padrao(c.p2);
    r.depoisDaTroca = await rodar();
    r.fim = await danfes();
    // O comando com RECIBO (este servidor já o tratou) não grava nada, nem procura impressora.
    r.comRecibo = await rodar({ recibos: new Map([[comandoId, agora - 1000]]) });
    r.fimComRecibo = await danfes();
    await query(`delete from impressao_job where via = 'fiscal'`);

    // A DANFE gravada pela versão ANTERIOR (id = comando + impressora) também segura a repetição depois da atualização.
    const antigo = randomUUID();
    await query(
      `insert into impressao_job (id, tenant_id, unidade_id, equipamento_id, via, conteudo, status)
       values ($1, $2, $3, $4, 'fiscal', 'DANFE antiga', 'impresso')`,
      [cmd.idDoJobDoComando(antigo, c.p2), c.tenant, c.loja, c.p2],
    );
    r.legado = await cmd.enfileirarDanfeDoComando({
      query, minha: c.loja, dados: { conteudo: 'DANFE antiga', comandaId: null }, comandoId: antigo, agora,
      semDestinoDesde: new Map(), recibos: new Map(),
    });
    r.fimLegado = await danfes();
    await query(`delete from impressao_job where via = 'fiscal'`);
    await padrao(c.p1);
  }
} finally {
  await pool.end();
}
console.log(JSON.stringify(r));
