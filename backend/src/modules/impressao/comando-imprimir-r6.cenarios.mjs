// A IMPRESSÃO NO SERVIDOR DA LOJA CONTRA O POSTGRES — auditoria da Impressão, rodada 6 (02/12/2026).
// Roda em Node puro (os módulos do edge são ESM; o jest é CommonJS) dentro do esquema que o `comando-imprimir-r6.spec.ts` montou
// com as migrations reais da fila: o spec passa o endereço (TEST_PG_URL) e, em CENARIO_PG (JSON), o esquema, os ids e o `item`.
// Cada execução é uma "nova instância" do servidor da loja (sem recibo, sem espera na memória — só o que o banco guarda). Imprime UM
// JSON na última linha do stdout. `CENARIO_EDGE` (opcional): outra pasta com os módulos do edge (a versão antiga, para a prova).
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

const c = JSON.parse(process.env.CENARIO_PG || '{}');
// O worker roda sempre da pasta `edge` do repositório (precisa dos módulos ao lado e do `pg`); `c.daemon` escolhe o arquivo.
const EDGE_DO_REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'edge');
const EDGE = c.edge || EDGE_DO_REPO;
const cmd = await import(pathToFileURL(join(EDGE, 'comando-imprimir.mjs')).href);
const fila = await import(pathToFileURL(join(EDGE, 'impressao-fila.mjs')).href);
const pool = new pg.Pool({ connectionString: process.env.TEST_PG_URL, options: `-c search_path=${c.schema}`, max: 2 });
// A consulta com os pontos de intercalação do auditor: `antes(sql)` e `depois(sql, r)` rodam em volta de cada instrução, em ordem.
const ganchos = { antes: null, depois: null };
const query = async (s, p) => {
  if (ganchos.antes) await ganchos.antes(s);
  const r = await pool.query(s, p);
  if (ganchos.depois) await ganchos.depois(s, r);
  return r;
};
const sem = () => { ganchos.antes = null; ganchos.depois = null; };
const r = {};
const agora = Date.now();
const ativar = (id, ativo) => pool.query(`update equipamento set ativo = $2 where id = $1`, [id, ativo]);
const danfes = async () =>
  (await pool.query(`select equipamento_id::text as imp, status from impressao_job where via = 'fiscal' order by criado_em, id`)).rows;
const padrao = (id) => pool.query(`update equipamento set padrao = (id = $1::uuid) where id = any($2::uuid[])`, [id, [c.p1, c.p2]]);

try {
  // ---- IMP-R6-01: a impressora desativada na gravação e REATIVADA antes da consulta que explica por que não gravou ----
  if (c.item === 'imprimir-cadastro-muda') {
    const criadoEm = new Date(agora - 60_000).toISOString();
    const recibos = new Map(); // o recibo do servidor da loja: gravado só quando a resposta é ok (como o sync-daemon)
    const rodar = async (equipamentoId, comandoId) => {
      const resposta = await cmd.enfileirarImprimirDoComando({
        query, minha: c.loja, dados: { equipamentoId, via: 'etiqueta', conteudo: '@ETIQUETA:40x40\n@BPRODUTO X' }, comandoId, criadoEm,
        agora, agoraLocal: agora, recibos, vistoSemImpressora: new Map(),
      });
      if (resposta.ok) recibos.set(String(comandoId), agora);
      return resposta;
    };
    const trabalhos = async (imp) => (await pool.query(`select count(*)::int as n from impressao_job where equipamento_id = $1`, [imp])).rows[0].n;
    const ehAGravacao = (s) => s === fila.SQL_JOB_DO_COMANDO;

    // O auditor: desativada quando o comando tenta gravar; o cadastro a reativa ANTES da consulta que explica.
    await ativar(c.etqR6, false);
    let uma = true;
    ganchos.depois = async (s) => {
      if (ehAGravacao(s) && uma) { uma = false; await ativar(c.etqR6, true); }
    };
    const cmdReativa = randomUUID();
    r.reativada = await rodar(c.etqR6, cmdReativa);
    sem();
    r.reativadaTrabalhos = await trabalhos(c.etqR6);
    // A repetição do mesmo comando (a confirmação à nuvem se perdeu): com o recibo, não grava outra.
    r.repeticao = await rodar(c.etqR6, cmdReativa);
    r.repeticaoTrabalhos = await trabalhos(c.etqR6);
    // Uma ordem NOVA depois da reativação grava o seu (controle do auditor).
    r.novaOrdem = await rodar(c.etqR6, randomUUID());
    r.novaOrdemTrabalhos = await trabalhos(c.etqR6);
    await pool.query(`delete from impressao_job where equipamento_id = $1`, [c.etqR6]);

    // Desativação DEPOIS da gravação: o trabalho está na fila (o worker dá o erro "desativada" no painel) — "enfileirado".
    uma = true;
    ganchos.depois = async (s) => {
      if (ehAGravacao(s) && uma) { uma = false; await ativar(c.etqR6, false); }
    };
    r.desativadaDepois = await rodar(c.etqR6, randomUUID());
    sem();
    r.desativadaDepoisTrabalhos = await trabalhos(c.etqR6);
    await pool.query(`delete from impressao_job where equipamento_id = $1`, [c.etqR6]);
    // Continua desativada: erro com o motivo, nada gravado (o de sempre).
    r.desativada = await rodar(c.etqR6, randomUUID());
    r.desativadaTrabalhos = await trabalhos(c.etqR6);
    await ativar(c.etqR6, true);

    // Filial diferente: de OUTRA loja na gravação, passa a esta antes da explicação → grava (é desta loja agora).
    await pool.query(`update equipamento set unidade_id = $2 where id = $1`, [c.filialR6, c.lojaOutra]);
    uma = true;
    ganchos.depois = async (s) => {
      if (ehAGravacao(s) && uma) { uma = false; await pool.query(`update equipamento set unidade_id = $2 where id = $1`, [c.filialR6, c.loja]); }
    };
    r.filialMudou = await rodar(c.filialR6, randomUUID());
    sem();
    r.filialMudouTrabalhos = await trabalhos(c.filialR6);
    await pool.query(`delete from impressao_job where equipamento_id = $1`, [c.filialR6]);
    await pool.query(`update equipamento set unidade_id = $2 where id = $1`, [c.filialR6, c.lojaOutra]);
    r.filial = await rodar(c.filialR6, randomUUID()); // continua de outra loja: erro com o motivo
    r.filialTrabalhos = await trabalhos(c.filialR6);

    // O cadastro que vai e volta a CADA instrução (desativada na gravação, ativa na explicação): nunca "feito" com a fila vazia — o
    // comando fica sem confirmar e volta no próximo ciclo.
    ganchos.antes = async (s) => { if (ehAGravacao(s)) await ativar(c.etqR6, false); };
    ganchos.depois = async (s) => { if (ehAGravacao(s)) await ativar(c.etqR6, true); };
    const cmdVaiEVolta = randomUUID();
    r.vaiEVolta = await rodar(c.etqR6, cmdVaiEVolta);
    sem();
    r.vaiEVoltaTrabalhos = await trabalhos(c.etqR6);
    r.vaiEVoltaRecibo = recibos.has(cmdVaiEVolta);
    await ativar(c.etqR6, true);
    await pool.query(`delete from impressao_job where equipamento_id = any($1::uuid[])`, [[c.etqR6, c.filialR6]]);
  }

  // ---- IMP-R6-04: a DANFE gravada pela versão ANTERIOR (id = comando + impressora) e a padrão trocada na atualização ----
  if (c.item === 'danfe-versao-anterior') {
    const rodarAtual = (comandoId) =>
      cmd.enfileirarDanfeDoComando({
        query, minha: c.loja, dados: { conteudo: 'DANFE NFC-e 789', comandaId: null }, comandoId, agora,
        semDestinoDesde: new Map(), recibos: new Map(), // o agente anterior não deixava recibo da DANFE
      });
    // O agente ANTERIOR (rodada 4): a DANFE sem comanda na padrão de então (Caixa 1), com o id "comando + impressora" — impressa, e a
    // confirmação à nuvem se perdeu.
    const gravarComoAnterior = (comandoId, imp) =>
      pool.query(
        `insert into impressao_job (id, tenant_id, unidade_id, equipamento_id, via, conteudo, status, impresso_em)
         values ($1, $2, $3, $4, 'fiscal', 'DANFE NFC-e 789', 'impresso', now())`,
        [cmd.idDoJobDoComando(comandoId, imp), c.tenant, c.loja, imp],
      );
    // O auditor: atualizado o agente, a padrão passa a ser a Caixa 2 e a mesma ordem volta.
    await padrao(c.p1);
    const um = randomUUID();
    await gravarComoAnterior(um, c.p1);
    await padrao(c.p2);
    r.trocada = await rodarAtual(um);
    r.trocadaDanfes = await danfes();
    await pool.query(`delete from impressao_job where via = 'fiscal'`);
    // Controle: mantida a padrão na atualização — um trabalho (já era assim).
    await padrao(c.p1);
    const dois = randomUUID();
    await gravarComoAnterior(dois, c.p1);
    r.mantida = await rodarAtual(dois);
    r.mantidaDanfes = await danfes();
    await pool.query(`delete from impressao_job where via = 'fiscal'`);
    // A impressora da 1ª via APAGADA depois (o trabalho guarda o id dela — sem chave estrangeira): a repetição continua segura.
    const apagada = randomUUID();
    const tres = randomUUID();
    await pool.query(
      `insert into impressao_job (id, tenant_id, unidade_id, equipamento_id, via, conteudo, status) values ($1,$2,$3,$4,'fiscal','DANFE 3','impresso')`,
      [cmd.idDoJobDoComando(tres, apagada), c.tenant, c.loja, apagada],
    );
    r.apagada = await rodarAtual(tres);
    r.apagadaDanfes = (await danfes()).length;
    await pool.query(`delete from impressao_job where via = 'fiscal'`);
    // Uma ordem NOVA (outro comando) com a DANFE antiga de outro comando na fila: grava a sua (o id antigo é DESTE comando).
    await gravarComoAnterior(randomUUID(), c.p1);
    r.outraOrdem = await rodarAtual(randomUUID());
    r.outraOrdemDanfes = (await danfes()).length;
    await pool.query(`delete from impressao_job where via = 'fiscal'`);
    await padrao(c.p1);
  }

  // ---- IMP-R6-05: o erro dado aos 21 min, a confirmação perdida, a impressora ativada e o relógio acertado PARA TRÁS ----
  if (c.item === 'danfe-relogio') {
    const min = 60_000;
    const rodar = (comandoId, t, mapa) =>
      cmd.enfileirarDanfeDoComando({
        query, minha: c.lojaVazia, dados: { conteudo: 'DANFE 456', comandaId: null }, comandoId, agora: agora + t * min,
        semDestinoDesde: mapa, recibos: new Map(),
      });
    // O que o sync-daemon grava no sync_state (`danfe_esperando`) e lê de volta ao subir de novo.
    const reiniciar = (mapa, t) => cmd.recibosDoTexto(cmd.recibosParaTexto(mapa, agora + t * min));
    const um = randomUUID();
    let mapa = new Map();
    r.t0 = await rodar(um, 0, mapa);
    r.t19 = await rodar(um, 19, mapa);
    r.t21 = await rodar(um, 21, mapa); // o erro — e a confirmação se perde
    mapa = reiniciar(mapa, 21); // o serviço reinicia (o que ficou gravado)
    // Uma impressora de cupom é ativada na loja e o relógio deste PC volta ao minuto 10.
    await pool.query(
      `insert into equipamento (id, tenant_id, unidade_id, nome, tipo, host, faz_cupom) values ($1, $2, $3, 'Nova', 'impressora', '10.0.5.9', true)`,
      [c.novaCupom, c.tenant, c.lojaVazia],
    );
    r.t10 = await rodar(um, 10, mapa); // antes: { ok: true, resultado: 'DANFE enfileirada' } — e uma via
    r.t10Danfes = (await danfes()).length;
    r.t22 = await rodar(um, 22, mapa); // sem o recuo (controle do auditor): o erro
    r.t22Danfes = (await danfes()).length;
    // A nuvem aceitou a confirmação: tudo do comando sai (o sync-daemon chama o mesmo) — o comando não volta mais.
    r.esqueceu = typeof cmd.esquecerDanfeDoComando === 'function' ? cmd.esquecerDanfeDoComando(mapa, um) : null;
    r.restouDoComando = [...mapa.keys()].filter((k) => k.includes(um));
    // Uma ordem NOVA, com a impressora já ativa: o comportamento dela (sai na hora).
    r.novaOrdem = await rodar(randomUUID(), 10, mapa);
    r.novaOrdemDanfes = (await danfes()).length;
    await pool.query(`delete from impressao_job where via = 'fiscal'`);
    await pool.query(`delete from equipamento where id = $1`, [c.novaCupom]);

    // O relógio que volta ANTES do prazo: a espera só se alonga — nem erro nem via.
    const dois = randomUUID();
    const m2 = new Map();
    r.antesT0 = await rodar(dois, 0, m2);
    r.antesT15 = await rodar(dois, 15, m2);
    r.antesVolta5 = await rodar(dois, 5, m2);
    r.antesDanfes = (await danfes()).length;
  }

  // ---- IMP-R6-12: o servidor da loja não manda outra via ORIGINAL depois que a estação assume o cupom ----
  // O worker de verdade (`edge/impressao-daemon.mjs`, um processo) contra uma impressora de rede falsa: cada cupom tem 4 vias; na 3ª
  // via de cada um, a bancada faz o que o auditor fez, no ponto entre duas vias.
  //  • A (o achado): a reserva vence, a impressora passa à estação e a estação assume e imprime as 4 vias de recuperação;
  //  • B (controle): a impressora passa à estação SEM a reserva vencer (a estação não consegue assumir);
  //  • C (controle): a reserva vence e ninguém assume.
  if (c.item === 'posse-entre-vias') {
    const LETRAS = ['A', 'B', 'C'];
    const eventos = [];
    const original = { A: 0, B: 0, C: 0 };
    const estacaoAssumiu = {};
    const MARCA = fila.MARCA_REIMPRESSAO;
    const reservaVence = (job) => pool.query(`update impressao_job set claim_ate = now() - interval '1 second' where id = $1`, [job]);
    const passaAEstacao = (imp) => pool.query(`update equipamento set estacao_id = $2 where id = $1`, [imp, c.estacao]);
    // A reserva da ESTAÇÃO — a mesma da API (`producao-pedido.service.ts › jobsPendentes`): só o vencido; volta com a marca.
    const estacaoReserva = (job) =>
      pool.query(
        `update impressao_job
            set status = 'enviando', claim_ate = now() + interval '120 seconds',
                claim_por = 'estacao:' || $2::text || '#' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
                conteudo = case when status <> 'enviando' or conteudo like '@CB *** REIMPRESS%' then conteudo
                                else $3::text || E'\\n' || '@C entrega anterior sem confirmação' || E'\\n' || conteudo end
          where id = $1 and ((status = 'pendente' and (claim_ate is null or claim_ate < now())) or (status = 'enviando' and claim_ate < now()))
          returning id`,
        [job, c.estacao, MARCA],
      );
    const jobs = {};
    const imps = { A: c.impA, B: c.impB, C: c.impC };
    const naTerceira = {
      A: async () => {
        await reservaVence(jobs.A);
        await passaAEstacao(imps.A);
        const tomou = (await estacaoReserva(jobs.A)).rowCount > 0;
        estacaoAssumiu.A = tomou;
        if (tomou) for (let v = 1; v <= 4; v++) eventos.push('A: estação via de recuperação');
      },
      B: async () => {
        await passaAEstacao(imps.B);
        estacaoAssumiu.B = (await estacaoReserva(jobs.B)).rowCount > 0;
      },
      C: async () => {
        await reservaVence(jobs.C);
        estacaoAssumiu.C = false;
      },
    };
    const feitos = {};
    // A impressora de rede falsa: responde o estado (DLE EOT n → "pronta"); o cupom de cada letra é reconhecido pelo texto. Na 3ª
    // via de cada letra, segura a resposta do estado DEPOIS do cupom até a bancada agir (o worker espera esse tempo).
    const srv = net.createServer((sock) => {
      let recebido = Buffer.alloc(0);
      let letra = null;
      let acao = null;
      sock.on('error', () => undefined);
      sock.on('data', async (buf) => {
        recebido = Buffer.concat([recebido, buf]);
        const perguntas = [];
        for (let i = 0; i < buf.length - 2; i++) if (buf[i] === 0x10 && buf[i + 1] === 0x04 && buf[i + 2] >= 1 && buf[i + 2] <= 4) perguntas.push(i);
        const texto = recebido.toString('latin1');
        if (!letra) {
          letra = LETRAS.find((l) => texto.includes(`CUPOM ${l} PROVA`)) ?? null;
          if (letra) {
            const marcada = texto.includes('REIMPRESS');
            if (!marcada) original[letra]++;
            eventos.push(`${letra}: servidor ${marcada ? 'via marcada' : 'via ORIGINAL'} ${original[letra]}`);
            if (!marcada && original[letra] === 3 && !feitos[letra]) {
              feitos[letra] = true;
              acao = naTerceira[letra]().then(() => eventos.push(`${letra}: bancada agiu`));
            }
          }
        }
        if (perguntas.length) {
          if (acao) await acao;
          for (let k = 0; k < perguntas.length; k++) if (!sock.destroyed) sock.write(Buffer.from([0x12]));
        }
      });
    });
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    const porta = srv.address().port;
    for (const l of LETRAS) {
      await pool.query(
        `insert into equipamento (id, tenant_id, unidade_id, nome, tipo, conexao, host, porta, faz_cupom, ativo)
         values ($1, $2, $3, $4, 'impressora', 'rede', '127.0.0.1', $5, true, true)`,
        [imps[l], c.tenant, c.loja, `Caixa ${l}`, porta],
      );
    }
    // Os três cupons de 4 vias (as vias do trabalho, mig 327) — o worker reserva e manda; cada impressora tem a sua fila.
    for (const l of LETRAS) {
      jobs[l] = (
        await pool.query(
          `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, vias) values ($1, $2, $3, 'cliente', $4, 4) returning id`,
          [c.tenant, c.loja, imps[l], `@CB CUPOM ${l} PROVA\nX-Burger 1`],
        )
      ).rows[0].id;
    }
    const pasta = mkdtempSync(join(tmpdir(), 'regem-r6-posse-'));
    const url = new URL(process.env.TEST_PG_URL);
    url.searchParams.set('options', `-c search_path=${c.schema}`);
    const env = { ...process.env, EDGE_DATABASE_URL: url.toString(), PRINT_POLL_MS: '400', EDGE_UNIDADE_ID: '', PRINT_PAUSA_PARADA_MS: '5000' };
    const daemon = spawn(process.execPath, [join(EDGE_DO_REPO, c.daemon || 'impressao-daemon.mjs')], { env, cwd: pasta, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    daemon.stdout.on('data', (d) => (log += d));
    daemon.stderr.on('data', (d) => (log += d));
    const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
    // Fim: as três letras passaram da 3ª via e o worker não mexe mais (4 s sem conexão nova depois da última ação), ou 40 s.
    const inicio = Date.now();
    let ultimaMudanca = Date.now();
    let antes = '';
    while (Date.now() - inicio < 40_000) {
      await esperar(250);
      const agoraEv = eventos.join('|');
      if (agoraEv !== antes) { antes = agoraEv; ultimaMudanca = Date.now(); }
      if (LETRAS.every((l) => feitos[l]) && Date.now() - ultimaMudanca > 4000) break;
    }
    daemon.kill();
    await esperar(300);
    srv.close();
    rmSync(pasta, { recursive: true, force: true });
    const situacao = async (l) => {
      const j = (await pool.query(`select status, claim_por from impressao_job where id = $1`, [jobs[l]])).rows[0];
      return { status: j.status, dono: String(j.claim_por ?? '').startsWith('estacao:') ? 'estacao' : j.claim_por ? 'servidor' : null };
    };
    r.eventos = eventos;
    r.originais = original;
    r.estacaoAssumiu = estacaoAssumiu;
    r.situacao = { A: await situacao('A'), B: await situacao('B'), C: await situacao('C') };
    // Na sequência do A, a posição da 1ª via de recuperação da estação e das originais do servidor.
    const doA = eventos.filter((e) => e.startsWith('A:'));
    r.originalDepoisDaEstacao = doA.slice(doA.findIndex((e) => e.includes('estação'))).filter((e) => e.includes('via ORIGINAL')).length;
    if (doA.findIndex((e) => e.includes('estação')) < 0) r.originalDepoisDaEstacao = null;
    r.log = log.split('\n').filter((l) => /job|reserva|LISTEN|erro|Error/i.test(l)).slice(-30);
    await pool.query(`delete from impressao_job where id = any($1::uuid[])`, [Object.values(jobs)]);
    await pool.query(`delete from impressora_status where equipamento_id = any($1::uuid[])`, [Object.values(imps)]).catch(() => undefined);
    await pool.query(`delete from equipamento where id = any($1::uuid[])`, [Object.values(imps)]);
  }
} finally {
  await pool.end();
}
console.log(JSON.stringify(r));
