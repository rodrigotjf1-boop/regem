// Worker de IMPRESSAO do servidor local (edge). Roda ao lado do backend/Postgres
// locais. Estrategia de maior qualidade e menor risco:
//   - LISTEN 'impressao_nova' (Postgres NOTIFY) -> imprime NA HORA que o job entra;
//   - POLL de 3s como rede de seguranca (caso uma notificacao se perca);
//   - quando ha fila, DRENA em rajada ate esvaziar (sem esperar o proximo tick).
// Envia o ticket por TCP RAW (porta 9100) para o IP da impressora, com retry/
// backoff (3 tentativas). So marca 'erro' depois de esgotar as tentativas.
//
// Config por env (herda do .env.local do edge, como os outros daemons):
//   EDGE_DATABASE_URL   banco do servidor local (fonte da fila)
//   PRINT_POLL_MS       intervalo do poll de seguranca (default 3000)
//   PRINT_PORTA_PADRAO  porta TCP padrao das impressoras (default 9100)
import pg from 'pg';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import { renderEscpos, enviarRawWindows, depoisDoCupom } from './escpos.mjs';
import {
  SQL_RESERVAR, SQL_OUTRA_LOJA, SQL_RENOVAR, SQL_IMPRESSO, SQL_ERRO, SQL_ERRO_DEFINITIVO,
  SQL_DEVOLVER, SQL_STATUS, SQL_INTERROMPIDO, SQL_ESTADO, SQL_IMPRESSO_SEM_REGISTRO, SQL_LIMPAR_SEM_RESPOSTA,
  SQL_NAO_SERVE,
} from './impressao-fila.mjs';
import { imprimirRedeComEstado, estadoParaAnotar } from './impressora-estado.mjs';
import { registroLocal } from './impressos-sem-registro.mjs';

// Servico do Windows nao tem shell que exporte envs: carrega o .env.local na mao
// e DECIFRA os enc: DPAPI (senao a EDGE_DATABASE_URL fica cifrada -> pg 28P01).
import { carregarEnvLocal } from './decifrar-env.mjs';
carregarEnvLocal(import.meta.url);

function req(k) {
  const v = process.env[k];
  if (!v) {
    console.error(`Falta a env ${k}`);
    process.exit(1);
  }
  return v;
}

const EDGE_DB = req('EDGE_DATABASE_URL');
const POLL_MS = Number(process.env.PRINT_POLL_MS || 3000);
const PORTA_PADRAO = Number(process.env.PRINT_PORTA_PADRAO || 9100);
const TENTATIVAS = 3;
const AUTO_RETRY_CAP = 5; // rounds de re-tentativa automática (P2) antes de 'erro' terminal
const WORKER_ID = `edge-${randomUUID().slice(0, 8)}`; // identifica a reserva (claim) deste worker

const pool = new pg.Pool({ connectionString: EDGE_DB });
// Resiliencia (auditoria ago/2026): Postgres reiniciado (57P01, a cada install/update)
// emite 'error' na conexao OCIOSA do pool -> SEM handler o Node derruba o daemon. So
// logamos; o pg descarta a conexao morta e reabre na proxima query.
pool.on('error', (e) => console.error(`[impressao] pool: conexao ociosa caiu (${e?.code ?? e?.message}) - descartada, segue no ar`));
const mask = EDGE_DB.replace(/:[^:@/]*@/, ':****@');

// Rede de seguranca do PROCESSO (E1): sem estes handlers, uma promise rejeitada / excecao nao
// tratada (ex.: erro de DB no drain) DERRUBA o servico em silencio. unhandledRejection: loga e
// segue. uncaughtException: estado desconhecido -> loga e SAI (1) p/ o NSSM reiniciar limpo
// (AppThrottle no instalar-servicos.ps1 evita crash-loop).
process.on('unhandledRejection', (e) => console.error(`[unhandledRejection] ${e?.stack ?? e?.message ?? e}`));
process.on('uncaughtException', (e) => {
  console.error(`[uncaughtException] ${e?.stack ?? e?.message ?? e}`);
  process.exit(1);
});

// Impressora de REDE (TCP RAW 9100): envio com o estado antes e depois, em impressora-estado.mjs.
// Duas esperas: CONECTAR (3 s — impressora desligada/IP errado não responde nada, e esperar 8 s
// por tentativa travava a fila dela por ~25 s por job) e ENVIAR (8 s parada no meio da conexão —
// uma impressora ligada e lenta, ou sem papel segurando o buffer, ainda tem folga).
const CONECTAR_MS = Number(process.env.PRINT_CONECTAR_MS || 3000);

// Imprime bytes crus numa impressora instalada no WINDOWS (USB/local) pelo NOME.
// Usa o spooler em modo RAW (via raw-print.ps1 → winspool WritePrinter), que NÃO
// rasteriza: os comandos ESC/POS (negrito, fonte dupla, corte) chegam intactos.
const RAW_PS1 = fileURLToPath(new URL('./raw-print.ps1', import.meta.url));
// IMP-R2-09 (auditoria de Impressão, rodada 2): COM PRAZO — o PowerShell que nunca terminava prendia a fila desta impressora.
// Passado o prazo, a via conta como saída incerta (não repete; "confira a via") e a fila segue. Ver escpos.mjs.
function enviarWindows(dispositivo, buffer) {
  return enviarRawWindows({ ps1: RAW_PS1, dispositivo, buffer });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// O cupom que SAIU e não foi registrado (IMP-R1-03): guardado num arquivo ao lado dos logs do serviço até gravar.
// Rodada 2: com uma pasta de RESERVA fora da do serviço — vale a primeira que gravar.
const saiuSemRegistro = registroLocal(join(process.cwd(), 'logs', 'impressao-saiu-sem-registro.json'), {
  reserva: join(tmpdir(), 'regem-impressao-saiu-sem-registro.json'),
});

// Marca 'impresso' com insistência: o papel JÁ saiu — se esta gravação falhar e o job voltar
// para a fila, ele sai de novo. Três tentativas curtas; se nenhuma entrar, o id fica guardado
// (`saiuSemRegistro`) e é gravado antes do próximo trabalho — o mesmo cupom não sai de novo.
// Devolve true quando gravou.
async function marcarImpresso(id) {
  for (let t = 1; t <= 3; t++) {
    try {
      const r = await pool.query(SQL_IMPRESSO, [id, WORKER_ID]);
      if (!r.rowCount) {
        // A reserva venceu no meio do envio (o cupom demorou): o papel saiu — grava pelo caminho sem a reserva.
        const s = await pool.query(SQL_IMPRESSO_SEM_REGISTRO, [id]);
        if (!s.rowCount) console.error(`  ! job ${id.slice(0, 8)} impresso, mas já tinha saído da fila por outro caminho`);
      }
      saiuSemRegistro.tirar(id);
      return true;
    } catch (e) {
      if (t === 3) {
        // IMP-R1-03, rodada 2: os dois casos são DIFERENTES — em disco, sobrevive ao reinício; só na memória, não.
        if (saiuSemRegistro.guardar(id)) {
          console.error(`  ! job ${id.slice(0, 8)} impresso, mas não consegui gravar: ${e.message} — guardado em disco para gravar depois (não sai de novo)`);
        } else {
          console.error(
            `  !! job ${id.slice(0, 8)} impresso, não gravei no banco (${e.message}) NEM no disco — guardado só na memória: ` +
              'se o serviço reiniciar antes de o banco ou o disco voltar, este cupom pode sair de novo. Tentando o disco a cada ciclo.',
          );
        }
      } else await sleep(300 * t);
    }
  }
  return false;
}
// Grava os cupons que saíram e ficaram sem registro (IMP-R1-03), antes de pegar trabalho novo. Banco fora: tenta na próxima.
async function gravarSaidasSemRegistro() {
  // O que ficou só na memória (o disco falhou): tenta o disco de novo antes de qualquer coisa.
  if (saiuSemRegistro.pendenteDeDisco() && saiuSemRegistro.persistir()) {
    console.error('  ! os cupons que saíram sem registro agora estão guardados em disco');
  }
  for (const id of saiuSemRegistro.lista()) {
    try {
      await pool.query(SQL_IMPRESSO_SEM_REGISTRO, [id]);
      saiuSemRegistro.tirar(id);
    } catch {
      return;
    }
  }
}
// Os dois marcadores de erro NUNCA estouram: uma exceção aqui subia até o `ouvir()`, que
// abria um SEGUNDO cliente LISTEN com o primeiro ainda conectado. Só gravam com a reserva deste
// worker (IMP-R1-04): o erro atrasado de quem perdeu a reserva não reabre o cupom de outro.
// `parcial` (IMP-R1-07): parte das vias já saiu — o cupom volta com a marca de reimpressão.
async function marcarErro(id, msg, parcial = false) {
  try {
    await pool.query(SQL_ERRO, [id, String(msg || 'falha').slice(0, 400), AUTO_RETRY_CAP, WORKER_ID, !!parcial]);
  } catch (e) {
    console.error(`  ! não gravei o erro do job ${id.slice(0, 8)}: ${e.message} (a reserva vence e ele volta)`);
  }
}
async function marcarErroDefinitivo(id, msg) {
  try {
    await pool.query(SQL_ERRO_DEFINITIVO, [id, String(msg).slice(0, 400), WORKER_ID]);
  } catch (e) {
    console.error(`  ! não gravei o erro do job ${id.slice(0, 8)}: ${e.message}`);
  }
}
// A impressora imprimiu certo: o aviso de "sem resposta" sai (IMP-R1-24). Best-effort.
async function limparSemResposta(equipamentoId) {
  if (!equipamentoId) return;
  try {
    const r = await pool.query(SQL_LIMPAR_SEM_RESPOSTA, [equipamentoId]);
    if (r.rowCount) estadoAnotado.delete(equipamentoId);
  } catch { /* sem a mig 324: segue */ }
}

// Estado da impressora (mig 269) — best-effort: banco antigo sem a tabela não atrapalha a impressão.
async function registrarEstado(equipamentoId, saiu, erro) {
  if (!equipamentoId) return;
  try {
    await pool.query(SQL_STATUS, [equipamentoId, !!saiu, saiu ? null : String(erro || 'falha').slice(0, 300)]);
  } catch { /* sem a mig 269: segue sem o estado */ }
}

// O que a impressora respondeu (mig 324): só grava quando MUDA — uma gravação por mudança de
// estado, não por cupom. Best-effort: banco sem a 324 segue imprimindo.
const estadoAnotado = new Map(); // equipamento_id → 'estado|detalhe'
async function anotarEstado(equipamentoId, estado, detalhe) {
  if (!equipamentoId || !estado) return;
  const chave = `${estado}|${detalhe ?? ''}`;
  if (estadoAnotado.get(equipamentoId) === chave) return;
  try {
    await pool.query(SQL_ESTADO, [equipamentoId, estado, detalhe ? String(detalhe).slice(0, 200) : null]);
    estadoAnotado.set(equipamentoId, chave);
    if (estado !== 'pronta') console.error(`  impressora ${String(equipamentoId).slice(0, 8)}: ${detalhe || estado}`);
  } catch { /* sem a mig 324: segue sem o estado */ }
}

// Cupom que parou no meio: volta para a fila inteiro, com a marca de reimpressão, sem gastar
// tentativa (SQL_INTERROMPIDO). Nunca estoura: no pior caso a reserva vence e ele volta sem marca.
async function marcarInterrompido(id, motivo) {
  try {
    await pool.query(SQL_INTERROMPIDO, [id, WORKER_ID, String(motivo || 'parou no meio').slice(0, 80)]);
  } catch (e) {
    console.error(`  ! não marquei o job ${id.slice(0, 8)} como interrompido: ${e.message} (a reserva vence e ele volta)`);
  }
}

// Renova a reserva de UM job e diz se ele ainda é deste worker (SQL_RENOVAR). Falha do banco = não sabe = não imprime (a reserva
// vence e quem pegar retoma, marcado). Chamada antes do lote e antes de CADA via (IMP-R6-12).
async function renovarPosse(job) {
  try {
    const r = await pool.query(SQL_RENOVAR, [job.id, WORKER_ID]);
    return r.rowCount > 0;
  } catch (e) {
    console.error(`  job ${job.id.slice(0, 8)} — não renovei a reserva (${e.message}); fica para o próximo ciclo`);
    return false;
  }
}

// Imprime um job com retry/backoff. Devolve 'ok' (saiu), 'config' (erro de cadastro — não é
// a impressora que caiu), 'falha' (a impressora não recebeu), 'parada' (a impressora respondeu
// que não está pronta, ou parou no meio — sem papel, tampa aberta, erro) ou 'perdida' (a reserva
// não é mais deste worker; não imprimiu).
async function imprimirJob(job) {
  const local = job.conexao === 'local';
  // Erro de CONFIGURAÇÃO não melhora tentando de novo: vai direto para 'erro' com o motivo.
  if (!job.conexao && !job.host && !job.dispositivo) {
    await marcarErroDefinitivo(job.id, 'impressora não encontrada (removida ou sem cadastro)');
    console.error(`  job ${job.id.slice(0, 8)} — impressora inexistente`);
    return 'config';
  }
  // Desativada no cadastro: não imprime o que ficou na fila dela (antes saía mesmo assim —
  // medido). O gestor redireciona pelo "Imprimir em…".
  if (job.ativo === false) {
    await marcarErroDefinitivo(job.id, 'impressora desativada — use "Imprimir em…" para outra');
    console.error(`  job ${job.id.slice(0, 8)} — impressora "${job.impressora || '?'}" desativada`);
    return 'config';
  }
  if (local && !job.dispositivo) {
    await marcarErroDefinitivo(job.id, 'impressora local sem nome do Windows');
    await registrarEstado(job.equipamento_id, false, 'sem nome do Windows no cadastro');
    console.error(`  job ${job.id.slice(0, 8)} — impressora "${job.impressora || '?'}" local sem nome`);
    return 'config';
  }
  if (!local && !job.host) {
    await marcarErroDefinitivo(job.id, 'impressora de rede sem IP configurado');
    await registrarEstado(job.equipamento_id, false, 'sem IP no cadastro');
    console.error(`  job ${job.id.slice(0, 8)} — impressora "${job.impressora || '?'}" sem IP`);
    return 'config';
  }
  // A reserva do lote pode ter vencido enquanto os jobs anteriores esperavam uma impressora
  // fora do ar: renova ESTE job agora; se ele não é mais nosso, não imprime.
  if (!(await renovarPosse(job))) return 'perdida';
  // Este cupom JÁ saiu e a confirmação não tinha gravado (IMP-R1-03): grava agora, sem imprimir de novo.
  if (saiuSemRegistro.tem(job.id)) {
    await marcarImpresso(job.id);
    console.log(`  ✓ job ${job.id.slice(0, 8)} já tinha saído — registrado agora, sem imprimir de novo`);
    return 'ok';
  }
  const vias = Math.max(1, Number(job.vias) || 1);
  const buffer = renderEscpos(job.conteudo, job.largura || 80, job.linguagem, job.codepage);
  const alvo = local ? `win:${job.dispositivo}` : `${job.impressora || job.host}:${job.porta || PORTA_PADRAO}`;
  let ultimoErro = null;
  let enviadas = 0; // via-a-via: uma via que já saiu NÃO é reimpressa no retry
  // REDE: pergunta o estado antes de cada via e confere depois (impressora-estado.mjs). Impressora
  // que não informa estado imprime como sempre. `parada` = não estava pronta ou parou no meio.
  let parada = null;
  let incerta = false; // IMP-R1-09: a impressora recebeu e a conexão caiu antes de confirmar
  let travou = false; // DP-2: o Windows não terminou o envio no prazo — a impressora pausa depois deste cupom
  let perdeu = false; // IMP-R6-12: a reserva passou a outro (a estação) no meio das vias
  for (let t = 1; t <= TENTATIVAS && enviadas < vias && !parada && !perdeu; t++) {
    try {
      while (enviadas < vias) {
        // IMP-R6-12 (rodada 6): a posse era conferida UMA vez, antes do lote — num cupom de 4 vias USB a reserva de 120 s vencia
        // depois da 3ª, a impressora passava à estação, a estação assumia e imprimia as vias de recuperação, e este servidor ainda
        // mandava a 4ª como ORIGINAL. Agora renova e confere ANTES de cada via (e de cada tentativa): cada via leva no máximo o
        // prazo do envio (USB 60 s, rede ~12 s), menos que a reserva; perdida a reserva, para na hora — não confirma nem dá erro.
        if (!(await renovarPosse(job))) {
          perdeu = true;
          break;
        }
        if (local) {
          const w = await enviarWindows(job.dispositivo, buffer);
          if (w?.incerta) {
            // IMP-R1-08: a via conta como saída (não repete sozinha) e fica o aviso "confira a via".
            incerta = true;
            await anotarEstado(job.equipamento_id, 'sem_resposta', w.detalhe);
          }
          if (w?.travou) travou = true;
        } else {
          const r = await imprimirRedeComEstado({
            host: job.host, porta: job.porta || PORTA_PADRAO, buffer, conectarMs: CONECTAR_MS,
          });
          // IMP-R2-14: uma via já incerta neste cupom não tem o aviso apagado pelo "pronta" da via seguinte.
          const anotarComo = estadoParaAnotar(incerta, r);
          if (anotarComo) await anotarEstado(job.equipamento_id, anotarComo, r.detalhe);
          if (r.incerta) incerta = true;
          if (!r.saiu) {
            parada = r;
            break;
          }
        }
        enviadas++;
      }
    } catch (e) {
      ultimoErro = e.message;
      if (t < TENTATIVAS) await sleep(500 * t); // backoff 0.5s, 1s
    }
  }
  if (perdeu) {
    // Não é mais deste servidor: quem tem a reserva agora cuida (a estação retoma com a marca de recuperação). Nada se grava aqui
    // — nem "impresso" nem erro: a gravação sem a reserva tiraria o cupom de quem o assumiu.
    console.error(`  ? job ${job.id.slice(0, 8)} -> ${alvo}: a reserva passou a outro no meio (${enviadas}/${vias} vias) — parei, não confirmo`);
    return 'perdida';
  }
  if (parada) {
    // Parou no meio do cupom, ou depois de uma das vias: o cupom volta INTEIRO, com a marca de
    // reimpressão (decisão do dono). Não estava pronta antes de começar: volta como estava — nada
    // saiu. Nos dois casos sem gastar tentativa; a fila desta impressora pausa até ela voltar.
    if (parada.motivo === 'interrompido' || enviadas > 0) {
      await marcarInterrompido(job.id, parada.detalhe || parada.estado);
      console.error(`  ⏸ job ${job.id.slice(0, 8)} interrompido em ${alvo} (${parada.detalhe}) — volta inteiro, com a marca de reimpressão`);
    } else {
      // Sem log aqui: a cada 5 s a fila confere de novo, e o estado já é anotado quando muda.
      await pool.query(SQL_DEVOLVER, [job.id, WORKER_ID]).catch(() => {});
    }
    return 'parada';
  }
  if (enviadas >= vias) {
    // Fora do laço de envio: falha AO GRAVAR não pode virar reenvio do papel.
    await marcarImpresso(job.id);
    await registrarEstado(job.equipamento_id, true);
    // Entrega incerta (IMP-R1-09): fica o aviso "confira a via" que o envio anotou; senão, o cupom certo tira o "sem resposta".
    if (incerta) console.error(`  ? job ${job.id.slice(0, 8)} -> ${alvo}: a impressora recebeu e a entrega não foi confirmada — confira a via`);
    else await limparSemResposta(job.equipamento_id);
    console.log(`  ✓ job ${job.id.slice(0, 8)} -> ${alvo}` + (vias > 1 ? ` (${vias} vias)` : ''));
    return travou ? 'travou' : 'ok';
  }
  // Parte das vias saiu e o resto falhou (IMP-R1-07): volta com a marca de reimpressão (o conjunto sai de novo, marcado).
  await marcarErro(job.id, ultimoErro, enviadas > 0);
  await registrarEstado(job.equipamento_id, false, ultimoErro);
  if (!local) await anotarEstado(job.equipamento_id, 'sem_resposta', ultimoErro);
  console.error(`  ✗ job ${job.id.slice(0, 8)} falhou apos ${TENTATIVAS} tentativas (${enviadas}/${vias} vias): ${ultimoErro}`);
  return 'falha';
}

// F2 (roteamento por loja): unidade DESTE edge. Setada → só imprime os jobs DELA e os "da
// rede", e só em impressoras DELA ou sem loja (ver SQL_RESERVAR). Vazio (1 loja / edge
// antigo) → sem filtro de loja, comportamento de sempre.
const EDGE_UNIDADE = (process.env.EDGE_UNIDADE_ID || '').trim() || null;
async function pendentes() {
  await gravarSaidasSemRegistro(); // IMP-R1-03: o que saiu sem registro grava antes de pegar trabalho novo
  if (EDGE_UNIDADE) {
    const r = await pool.query(SQL_OUTRA_LOJA, [EDGE_UNIDADE]);
    if (r.rowCount) console.error(`  ${r.rowCount} job(s) apontando para impressora de OUTRA loja — encerrados com erro (redirecione pelo painel)`);
  }
  // IMP-R6-03 (rodada 6): a impressora que virou etiquetadora ZPL/EPL não recebe o cupom que já estava na fila — erro com o motivo.
  const ns = await pool.query(SQL_NAO_SERVE, [EDGE_UNIDADE]);
  if (ns.rowCount) console.error(`  ${ns.rowCount} job(s) numa impressora que não os imprime mais (etiquetadora) — encerrados com erro (reimprima em outra pelo painel)`);
  const r = await pool.query(SQL_RESERVAR, [WORKER_ID, EDGE_UNIDADE, foraDaReserva()]);
  return r.rows;
}

// ===== UMA FILA POR IMPRESSORA (em paralelo) + DISJUNTOR =====
// Antes: uma fila só para todas as impressoras, um job de cada vez. Impressora desligada prendia
// o worker ~25 s por job — medido: via da COZINHA esperou 77 s atrás de três cupons de um caixa
// desligado. Agora cada impressora tem a sua fila (ordem de chegada dentro dela) e as filas andam
// ao mesmo tempo; o que acontece com uma não atrasa as outras — como o spooler do Windows/CUPS.
//
// DISJUNTOR: a impressora que não recebeu um job fica "fora do ar" por 30 s (dobra a cada nova
// falha, até 5 min). Enquanto isso: os jobs dela que estavam na fila voltam para a fila do banco
// sem contar tentativa, e a reserva não pega jobs dela. Vencido o prazo, UM job testa: saiu →
// fecha o disjuntor; não saiu → reabre mais longo. Sem isso, cada job de uma impressora sem
// papel gastaria as suas tentativas uma a uma e iria para 'erro' antes de alguém trocar o papel.
const DISJUNTOR_MIN_MS = 30_000;
const DISJUNTOR_MAX_MS = 5 * 60_000;
const filas = new Map(); // equipamento_id → { jobs: [], rodando: bool }
const disjuntor = new Map(); // equipamento_id → { ate: ms, falhas: n }

function foraDaReserva() {
  const agora = Date.now();
  const ids = [];
  // A fila do trabalho SEM impressora tem a chave '-' (`job.equipamento_id || '-'`): ela não entra na lista — a lista vai ao
  // SQL como `$3::uuid[]` e o '-' derrubava a reserva inteira com erro de conversão enquanto esse trabalho estivesse na fila.
  for (const [id, f] of filas) if (id !== '-' && (f.rodando || f.jobs.length)) ids.push(id);
  for (const [id, d] of disjuntor) if (d.ate > agora) ids.push(id);
  return ids;
}

// Impressora que RESPONDEU que não está pronta (sem papel, tampa aberta, papel preso): a pausa é
// curta e fixa — ela está ligada, e o operador pode trocar a bobina a qualquer momento; esperar até
// 5 min (o disjuntor de quem não responde) deixaria a fila parada depois do conserto.
const PAUSA_PARADA_MS = Number(process.env.PRINT_PAUSA_PARADA_MS || 5000);

function abrirDisjuntor(id, parada = false) {
  const d = disjuntor.get(id) ?? { falhas: 0, ate: 0 };
  if (parada) {
    d.ate = Date.now() + PAUSA_PARADA_MS;
    disjuntor.set(id, d);
    return;
  }
  d.falhas++;
  const ms = Math.min(DISJUNTOR_MAX_MS, DISJUNTOR_MIN_MS * 2 ** (d.falhas - 1));
  d.ate = Date.now() + ms;
  disjuntor.set(id, d);
  console.error(`  impressora ${id.slice(0, 8)} fora do ar — pausa de ${ms / 1000}s (as outras seguem)`);
}

async function rodarFila(chave) {
  const f = filas.get(chave);
  if (!f || f.rodando) return;
  f.rodando = true;
  try {
    while (f.jobs.length) {
      const job = f.jobs.shift();
      let r;
      try {
        r = await imprimirJob(job);
      } catch (e) {
        // Rede de segurança: um job com problema inesperado não derruba a fila da impressora.
        console.error(`  job ${String(job.id).slice(0, 8)} — erro inesperado: ${e?.message ?? e}`);
        continue;
      }
      // DP-2: a via que travou no Windows conta como saída (incerta), mas a impressora pausa como a que não respondeu.
      const depois = depoisDoCupom(r);
      if (depois.fecharPausa) disjuntor.delete(chave);
      if (depois.pausa && chave !== '-') {
        abrirDisjuntor(chave, depois.pausa === 'parada');
        // Os que esperavam a vez nesta impressora voltam para o banco sem gastar tentativa.
        if (depois.devolverResto) {
          for (const resto of f.jobs.splice(0)) {
            await pool.query(SQL_DEVOLVER, [resto.id, WORKER_ID]).catch(() => {});
          }
        }
      }
    }
  } finally {
    f.rodando = false;
    if (!f.jobs.length) filas.delete(chave);
    drenar(); // a impressora ficou livre: pega o próximo dela (e o que mais houver)
  }
}

let drenando = false;
let repetir = false;

// Drena a fila ate esvaziar (rajada). Reentrante: se chega notificacao durante
// a drenagem, marca para repetir ao terminar (nunca roda duas ao mesmo tempo).
async function drenar() {
  if (drenando) {
    repetir = true;
    return;
  }
  drenando = true;
  try {
    for (;;) {
      let fila;
      try {
        fila = await pendentes();
      } catch (e) {
        console.error(`[${new Date().toISOString()}] erro ao ler a fila: ${e.message}`);
        break;
      }
      if (!fila.length) break;
      // Distribui nas filas das impressoras e deixa cada uma andar sozinha. A reserva seguinte
      // já exclui as impressoras que receberam jobs agora (foraDaReserva).
      const tocadas = new Set();
      for (const job of fila) {
        const chave = job.equipamento_id || '-';
        const f = filas.get(chave) ?? { jobs: [], rodando: false };
        f.jobs.push(job);
        filas.set(chave, f);
        tocadas.add(chave);
      }
      for (const chave of tocadas) rodarFila(chave);
    }
  } finally {
    drenando = false;
    if (repetir) {
      repetir = false;
      drenar();
    }
  }
}

// LISTEN dedicado (client separado do pool) com reconexao automatica. UM cliente por vez:
// antes, uma falha na drenagem inicial (dentro do mesmo try) agendava outro ouvir() com este
// cliente ainda conectado — cada falha somava um LISTEN que nunca era fechado.
let ouvinte = null;
let reconectando = false;
function reconectar(motivo) {
  if (reconectando) return;
  reconectando = true;
  const velho = ouvinte;
  ouvinte = null;
  if (velho) velho.end().catch(() => {});
  console.error(`  LISTEN caiu: ${motivo} — reconectando em 3s`);
  setTimeout(() => {
    reconectando = false;
    ouvir();
  }, 3000);
}
async function ouvir() {
  const client = new pg.Client({ connectionString: EDGE_DB });
  client.on('notification', () => drenar());
  client.on('error', (e) => reconectar(e.message));
  client.on('end', () => {
    if (ouvinte === client) reconectar('conexão encerrada');
  });
  try {
    await client.connect();
    await client.query('LISTEN impressao_nova');
    ouvinte = client;
    console.log('  LISTEN impressao_nova ativo (impressao instantanea)');
  } catch (e) {
    client.end().catch(() => {});
    reconectar(`falha no LISTEN: ${e.message}`);
    return;
  }
  drenar(); // pega o que ja estava na fila ao subir (fora do try: não mexe no LISTEN)
}

console.log(`Worker de impressao — edge=${mask} poll=${POLL_MS}ms porta_padrao=${PORTA_PADRAO}` + (EDGE_UNIDADE ? ` loja=${EDGE_UNIDADE.slice(0, 8)}` : ''));
await ouvir();
setInterval(drenar, POLL_MS); // rede de seguranca
