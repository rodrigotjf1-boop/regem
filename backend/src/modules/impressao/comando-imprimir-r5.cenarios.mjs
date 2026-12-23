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

  // ---- IMP-R4-09 (1): o comando "imprimir" (a etiqueta de validade feita na nuvem) para um equipamento DESATIVADO ----
  if (c.item === 'imprimir-destino') {
    const criadoEm = new Date(agora - 60_000).toISOString();
    const rodar = (equipamentoId, comandoId = randomUUID(), extra = {}) =>
      cmd.enfileirarImprimirDoComando({
        query, minha: c.loja, dados: { equipamentoId, via: 'etiqueta', conteudo: '@ETIQUETA:40x40\n@BPRODUTO X' }, comandoId, criadoEm,
        agora, agoraLocal: agora, recibos: new Map(), vistoSemImpressora: new Map(), ...extra,
      });
    const etiquetas = async () =>
      (await query(`select equipamento_id::text as imp, count(*)::int as n from impressao_job where via = 'etiqueta' group by 1 order by 1`)).rows;
    r.desativada = await rodar(c.inativa);
    r.outraLoja = await rodar(c.outraLoja);
    r.naoDesceu = await rodar(randomUUID());
    const um = randomUUID();
    r.ativa = await rodar(c.etq, um);
    r.ativaDeNovo = await rodar(c.etq, um);
    // O trabalho gravado ANTES de desativarem: a repetição do mesmo comando segue "já estava na fila" (não vira erro).
    await query(`update equipamento set ativo = false where id = $1`, [c.etq]);
    r.desativadaDepois = await rodar(c.etq, um);
    r.outroComandoDesativada = await rodar(c.etq);
    await query(`update equipamento set ativo = true where id = $1`, [c.etq]);
    r.trabalhos = await etiquetas();
    await query(`delete from impressao_job where via = 'etiqueta'`);
  }

  // ---- Revisão de 22/12/2026 (achado 4): as VIAS da regra do papel do caixa no comando "imprimir" ----
  if (c.item === 'imprimir-vias') {
    const criadoEm = new Date(agora - 60_000).toISOString();
    r.gravadas = {};
    for (const [nome, vias] of [['dois', 2], ['texto', '2'], ['nove', 9], ['letra', 'x'], ['nulo', null], ['sem', undefined]]) {
      const dados = { equipamentoId: c.p1, via: 'cliente', conteudo: `CAIXA ${nome}` };
      if (vias !== undefined) dados.vias = vias;
      const resp = await cmd.enfileirarImprimirDoComando({
        query, minha: c.loja, dados, comandoId: randomUUID(), criadoEm, agora, agoraLocal: agora, recibos: new Map(), vistoSemImpressora: new Map(),
      });
      const job = (await query(`select vias from impressao_job where conteudo = $1`, [`CAIXA ${nome}`])).rows[0];
      r.gravadas[nome] = { ok: resp.ok, vias: job ? job.vias : 'sem trabalho' };
    }
    r.limites = [0, 1, 5, 6, 2.5, '', true].map((v) => cmd.viasDoComando({ vias: v }));
    await query(`delete from impressao_job where conteudo like 'CAIXA %'`);
  }

  // ---- IMP-R4-09 (2): a DANFE sem impressora de cupom — o serviço reiniciado no minuto 19 e a confirmação do erro perdida ----
  if (c.item === 'danfe-espera') {
    const min = 60_000;
    const comandoId = randomUUID();
    const rodar = (t, mapa) =>
      cmd.enfileirarDanfeDoComando({
        query, minha: c.lojaVazia, dados: { conteudo: 'DANFE 456', comandaId: null }, comandoId, agora: agora + t * min,
        semDestinoDesde: mapa, recibos: new Map(),
      });
    const antes = new Map();
    r.t0 = await rodar(0, antes);
    // O que o sync-daemon grava no sync_state (`danfe_esperando`) e lê de volta ao subir de novo.
    const gravado = cmd.recibosParaTexto(antes, agora);
    const depois = cmd.recibosDoTexto(gravado); // reiniciado no minuto 19
    r.t19 = await rodar(19, depois);
    r.t21 = await rodar(21, depois); // o processo contínuo devolveria erro aqui — o reiniciado também
    r.t22 = await rodar(22, depois); // a confirmação do erro se perdeu: o comando volta — e o erro se repete
    // A impressora de cupom cadastrada DEPOIS do prazo: a resposta já dada não muda (até a nuvem aceitar a confirmação).
    await query(
      `insert into equipamento (id, tenant_id, unidade_id, nome, tipo, host, faz_cupom) values ($1, $2, $3, 'Nova', 'impressora', '10.0.5.9', true)`,
      [c.novaCupom, c.tenant, c.lojaVazia],
    );
    r.t23 = await rodar(23, depois);
    r.anotado = depois.has(comandoId);
    r.danfes = await danfes();
    await query(`delete from equipamento where id = $1`, [c.novaCupom]);
  }

  // ---- IMP-R4-11: o teste que o Mister pede ("testar_impressora") numa etiquetadora ZPL/EPL ----
  if (c.item === 'teste-etiqueta') {
    const { renderEscpos } = await import('../../../edge/escpos.mjs');
    const quando = new Date(agora);
    const rodar = (soEsta) =>
      cmd.enfileirarTesteDoComando({
        query, minha: c.loja, soEsta, comandoId: randomUUID(), criadoEm: new Date(agora - 60_000).toISOString(), agora,
        recibos: new Map(), vistoSemImpressora: new Map(), quando,
      });
    const ultimo = async (imp) =>
      (await query(`select conteudo from impressao_job where equipamento_id = $1 and via = 'teste' order by criado_em desc limit 1`, [imp])).rows[0]
        ?.conteudo ?? null;
    // O que a impressora RECEBE — pelo mesmo renderizador do servidor da loja (`edge/escpos.mjs`).
    const recebe = (conteudo, linguagem) => {
      const buf = renderEscpos(conteudo, 80, linguagem, null);
      const t = buf.toString('latin1');
      return {
        escposInit: buf.includes(Buffer.from([0x1b, 0x40])),
        zpl: t.startsWith('^XA') && t.includes('^XZ'),
        epl: /^\r?\nN\r?\n|^N\r?\n/.test(t) && /\bP1\b/.test(t),
        bytes: buf.length,
      };
    };
    const testar = async (imp, linguagem) => {
      const resposta = await rodar(imp);
      const conteudo = await ultimo(imp);
      return { resposta, conteudo, recebe: conteudo ? recebe(conteudo, linguagem) : null };
    };
    r.hoje = cmd.hojeNaOperacao(quando);
    // A base sem a tabela do modelo (servidor antigo): o tamanho padrão do montador.
    r.semModelo = await testar(c.etq, 'zpl');
    // Com o modelo da empresa (60x40, clássico).
    await query(`create table etiqueta_template (id uuid primary key default gen_random_uuid(), tenant_id uuid, padrao boolean,
      tamanho text, campos jsonb, codigo_tipo text, modelo text)`);
    await query(`insert into etiqueta_template (tenant_id, padrao, tamanho, campos, codigo_tipo, modelo) values ($1, true, '60x40', null, 'code128', 'classico')`, [
      c.tenant,
    ]);
    r.zpl = await testar(c.etq, 'zpl');
    r.epl = await testar(c.epl, 'epl');
    r.cupom = await testar(c.p1, 'escpos'); // a impressora de caixa: o teste de texto de sempre
    await query(`drop table etiqueta_template`);
    await query(`delete from impressao_job where via = 'teste'`);
    // A cópia da regra do painel, para o spec comparar com a da API, caso a caso.
    r.copias = (c.casos ?? []).map(({ template, imp }) => ({ eh: cmd.ehDeEtiqueta(imp), texto: cmd.etiquetaDeTeste(template, imp, c.hojeFixo) }));
  }
} finally {
  await pool.end();
}
console.log(JSON.stringify(r));
