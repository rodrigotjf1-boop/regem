// O COMANDO "TESTAR IMPRESSORA" CONTRA O POSTGRES (IMP-R4-08 e IMP-R4-09 da auditoria da Impressão, rodada 4, 30/11/2026).
// Roda em Node puro (o comando-imprimir.mjs é ESM; o jest é CommonJS) dentro do esquema que o impressao-fila.spec.ts montou com
// as migrations reais da fila: o spec passa o endereço (TEST_PG_URL), o esquema e os ids em CENARIO_PG (JSON) e confere a
// resposta e as linhas gravadas. Imprime UM JSON na última linha do stdout.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { enfileirarTesteDoComando, PRAZO_IMPRESSORA_DESCER_MS } from '../../../edge/comando-imprimir.mjs';

const c = JSON.parse(process.env.CENARIO_PG || '{}');
const pool = new pg.Pool({ connectionString: process.env.TEST_PG_URL, options: `-c search_path=${c.schema}`, max: 1 });
const query = (s, p) => pool.query(s, p);
const r = {};
const agora = Date.now();
const criadoEm = new Date(agora - 60_000).toISOString();
const quando = new Date(agora);
// Cada execução é uma "nova instância" do servidor da loja: sem o recibo gravado (a gravação dele falhou ou ainda não houve) —
// só o id tirado do comando e da impressora segura a repetição.
const rodar = (soEsta, comandoId, extra = {}) =>
  enfileirarTesteDoComando({ query, minha: c.loja, soEsta, comandoId, criadoEm, agora, recibos: new Map(), vistoSemImpressora: new Map(), quando, ...extra });
const testes = async () =>
  (await query(`select equipamento_id::text as imp, count(*)::int as n from impressao_job where via = 'teste' group by 1 order by 1`)).rows;

try {
  // ---- IMP-R4-08: o teste de UMA impressora, com a confirmação perdida — a 2ª execução não grava outra via ----
  const um = randomUUID();
  r.umPrimeira = await rodar(c.ativa1, um);
  r.umDeNovo = await rodar(c.ativa1, um);
  r.depoisDoUm = await testes();
  // Outro comando (o botão clicado de novo) é outra via.
  r.outroComando = await rodar(c.ativa1, randomUUID());
  r.depoisDoOutro = await testes();
  await query(`delete from impressao_job where via = 'teste'`);

  // ---- IMP-R4-08: o teste de TODAS as impressoras da loja (as duas ativas; a desativada e a da outra loja ficam de fora) ----
  const todas = randomUUID();
  r.todasPrimeira = await rodar(null, todas);
  r.todasDeNovo = await rodar(null, todas);
  r.depoisDeTodas = await testes();
  // O comando com RECIBO (o servidor já o tratou) não grava nada, nem procura.
  r.comRecibo = await rodar(null, todas, { recibos: new Map([[todas, agora - 1000]]) });
  r.depoisDoRecibo = await testes();
  await query(`delete from impressao_job where via = 'teste'`);

  // ---- IMP-R4-09: sem destino — ERRO com o motivo (nunca "executado" com zero vias) ou espera a que ainda não desceu ----
  r.desativada = await rodar(c.inativa, randomUUID());
  r.outraLoja = await rodar(c.outraLoja, randomUUID());
  const ausente = randomUUID();
  const visto = new Map();
  r.naoDesceu = await rodar(ausente, randomUUID(), { vistoSemImpressora: visto });
  r.naoDesceuNoPrazo = await rodar(ausente, randomUUID(), { vistoSemImpressora: visto, agora: agora + PRAZO_IMPRESSORA_DESCER_MS });
  // A loja sem nenhuma impressora ativa ("testar todas"): erro com o motivo.
  r.lojaSoDesativada = await enfileirarTesteDoComando({
    query, minha: c.lojaSoDesativada, soEsta: null, comandoId: randomUUID(), criadoEm, agora, recibos: new Map(), vistoSemImpressora: new Map(), quando,
  });
  r.lojaSemImpressora = await enfileirarTesteDoComando({
    query, minha: c.lojaVazia, soEsta: null, comandoId: randomUUID(), criadoEm, agora, recibos: new Map(), vistoSemImpressora: new Map(), quando,
  });
  r.depoisDosSemDestino = await testes();
} finally {
  await pool.end();
}
console.log(JSON.stringify(r));
