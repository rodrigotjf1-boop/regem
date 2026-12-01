// Regem — AGENTE DE IMPRESSÃO (modo nuvem). Roda na máquina do caixa SEM o edge
// completo (sem Postgres/sync locais). Puxa os jobs de impressão da NUVEM
// (GET /impressao/pendentes, auth por x-sync-token) e imprime na térmica local:
//   - rede: TCP RAW 9100;
//   - local (USB/Windows): spooler RAW via raw-print.ps1 (mesmo do worker do edge).
// Reusa o escpos.mjs (negrito/fonte/corte preservados). Best-effort: se a nuvem
// cair, tenta no próximo ciclo.
//
// Config (env ou .env ao lado): CLOUD_API + SYNC_TOKEN (o token do tenant/loja).
import net from 'net';
import { spawn } from 'child_process';
import { readFileSync, existsSync } from 'fs';
import { hostname } from 'os';
import { fileURLToPath } from 'url';
import { renderEscpos, LISTAR_IMPRESSORAS_PS, nomesDasImpressoras, enviarRawWindows, memoriaDeImpressos, retomadaDoCupom, relogioMonotono, depoisDoCupom, reservaConferida, corpoDoAvisoDoAgente, avisoAceito, daTentativa, enviarTcpComEntrega, SEM_RECIBO_NO_DISCO } from './escpos.mjs';

// Serviço do Windows não exporta envs: carrega o .env ao lado, se houver.
const _envFile = fileURLToPath(new URL('./.env', import.meta.url));
if (existsSync(_envFile)) {
  for (const l of readFileSync(_envFile, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

const CLOUD = (process.env.CLOUD_API || '').replace(/\/$/, '');
const TOKEN = process.env.SYNC_TOKEN || '';
const POLL = Number(process.env.PRINT_POLL_MS || 3000);
const PORTA_PADRAO = Number(process.env.PRINT_PORTA_PADRAO || 9100);
const TENTATIVAS = 3;
if (!CLOUD || !TOKEN) {
  console.error('Agente de impressao: falta CLOUD_API e/ou SYNC_TOKEN (env ou .env ao lado).');
  process.exit(1);
}
const RAW_PS1 = fileURLToPath(new URL('./raw-print.ps1', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Rede de seguranca do PROCESSO (E1): sem estes handlers uma excecao nao tratada derruba o
// agente em silencio. unhandledRejection: loga e segue. uncaughtException: loga e SAI (1) p/ o
// NSSM reiniciar (AppThrottle evita crash-loop).
process.on('unhandledRejection', (e) => console.error(`[print-agent][unhandledRejection] ${e?.stack ?? e?.message ?? e}`));
process.on('uncaughtException', (e) => {
  console.error(`[print-agent][uncaughtException] ${e?.stack ?? e?.message ?? e}`);
  process.exit(1);
});

// --- envio para a impressora (idêntico ao worker do edge) ---
// Duas esperas: CONECTAR (3 s — impressora desligada não responde nada) e ENVIAR (8 s).
// IMP-R3-03 (rodada 3): a via que a impressora recebeu e cuja conexão não fechou volta `{ incerta }` — não se repete (antes saía
// 3 vezes). Só o que não foi entregue rejeita (e ganha nova tentativa). Ver `enviarTcpComEntrega` (escpos.mjs).
const CONECTAR_MS = Number(process.env.PRINT_CONECTAR_MS || 3000);
function enviarTcp(host, porta, buffer) {
  const r = enviarTcpComEntrega({ host, porta: porta || PORTA_PADRAO, buffer, conectarMs: CONECTAR_MS, conectar: (o) => net.createConnection(o) });
  return r.then((w) => {
    if (w.incerta) console.error(`  ? rede:${host}: ${w.detalhe}`);
    return w;
  });
}
// IMP-R2-09 (auditoria de Impressão, rodada 2): COM PRAZO — o PowerShell que nunca terminava prendia a fila desta impressora.
// Passado o prazo, a via conta como saída incerta (não repete; "confira a via") e a fila segue. Ver escpos.mjs.
async function enviarWindows(dispositivo, buffer) {
  const r = await enviarRawWindows({ ps1: RAW_PS1, dispositivo, buffer });
  if (r.incerta) console.error(`  ? win:${dispositivo}: ${r.detalhe}`);
  return r;
}

// --- identidade desta máquina ---
// O token é o da LOJA (os caixas dividem). Para o job de impressora USB ir só para a máquina
// onde ela está instalada, o agente diz QUEM é e QUAIS impressoras o Windows dele tem.
const MAQUINA = (process.env.AGENTE_MAQUINA || hostname() || '').trim().slice(0, 120) || null;
let dispositivos = null; // null = não consegui listar (a nuvem cai no comportamento antigo)
let dispositivosEm = 0;
function listarImpressorasWindows() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', LISTAR_IMPRESSORAS_PS], // IMP-R1-18: nomes em base64 do UTF-8
      { windowsHide: true },
    );
    let out = '';
    const t = setTimeout(() => { child.kill(); resolve(null); }, 15000);
    child.stdout.on('data', (d) => (out += d.toString()));
    child.on('error', () => { clearTimeout(t); resolve(null); });
    child.on('close', (code) => {
      clearTimeout(t);
      resolve(code === 0 ? nomesDasImpressoras(out) : null);
    });
  });
}
// Lista fixa pelo .env (suporte: Windows onde o Get-Printer não responde). Nomes separados por '|'.
const FIXAS = (process.env.AGENTE_IMPRESSORAS || '').split('|').map((s) => s.trim()).filter(Boolean);
async function atualizarDispositivos() {
  if (FIXAS.length) { dispositivos = FIXAS; return; }
  if (Date.now() - dispositivosEm < 5 * 60 * 1000) return; // a lista muda raramente
  const l = await listarImpressorasWindows();
  if (l) dispositivos = l;
  dispositivosEm = Date.now();
}

// --- memória do que JÁ saiu no papel ---
// Se o papel sai mas as 3 confirmações falham (rede instável), o job fica reservado, a reserva
// vence em 120 s e ele volta — e saía de novo. Aqui guardamos os ids impressos (2 dias): se um
// deles volta, só confirmamos, sem imprimir.
// Arquivo de LINHAS ("id<TAB>ms"): cada impressão ACRESCENTA uma linha — antes o arquivo inteiro
// (até 5 mil ids) era reescrito a cada ticket. Quando passa de 10 mil linhas, é compactado uma
// vez (só os ids dos últimos 2 dias, no máximo 5 mil).
const MEMORIA = fileURLToPath(new URL('./.impressos.log', import.meta.url));
// IMP-R2-07 e IMP-R1-07 (auditoria de Impressão, rodada 2): a memória compartilhada (escpos.mjs) — a compactação não tira o
// que ainda pode voltar (as 48 h inteiras) e guarda quantas vias saíram quando o resto falha.
// Rodada 4 (IMP-R4-06, IMP-R2-07, IMP-R1-07): o recibo guarda a entrega incerta, cada via é anotada ANTES de sair (sem a anotação
// no disco, a via não sai) e o reinício no meio da série não repete a via interrompida — ver `retomadaDoCupom`.
const memoria = memoriaDeImpressos(MEMORIA);
function lembrarImpresso(id, incerta = null) {
  memoria.lembrar(id, { incerta });
}

// --- API da nuvem ---
async function api(path, opts = {}) {
  return fetch(`${CLOUD}${path}`, {
    ...opts,
    headers: { 'x-sync-token': TOKEN, 'content-type': 'application/json', ...(opts.headers || {}) },
  });
}
// Devolve true quando a nuvem ACEITOU o aviso (2xx e não "ignorado").
async function marcar(job, ok, erro, definitivo = false, parcial = false, incerta = null) {
  const id = job.id;
  const path = `/impressao/${id}/${ok ? 'impresso' : 'erro'}`;
  // `parcial` (IMP-R1-07): parte das vias já saiu — a fila devolve o cupom com a marca de reimpressão. `maquina` também no ERRO
  // (IMP-R1-04, conferência da rodada 2): sem ela, o erro atrasado deste agente soltava a reserva vigente de outro. `tentativa`
  // (IMP-R3-02, rodada 3): a marca desta reserva — o POST repetido abaixo não conta outra tentativa na nuvem. `incerta`
  // (IMP-R3-03): saiu sem confirmação — a nuvem anota "confira a via" na impressora.
  const body = JSON.stringify(corpoDoAvisoDoAgente({ ok, maquina: MAQUINA, erro, definitivo, parcial, tentativa: job.tentativa, incerta }));
  // ACK com RETRY: a nuvem reserva o job (120 s). Se este POST falhar, o job volta quando a
  // reserva vence — a memória acima evita que ele saia de novo no papel.
  for (let t = 1; t <= 3; t++) {
    try {
      const res = await api(path, { method: 'POST', body, signal: AbortSignal.timeout(15000) });
      if (res.ok) return avisoAceito(res.status, await res.json().catch(() => null));
    } catch {
      /* rede — tenta de novo */
    }
    if (t < 3) await sleep(400 * t);
  }
  console.error(`  ! ACK '${ok ? 'impresso' : 'erro'}' falhou p/ job ${String(id).slice(0, 8)} — ele volta após a reserva${ok ? ' (não reimprime: está na memória)' : ''}`);
  return false;
}
// O "impresso" aceito pela nuvem: a memória dá o id por confirmado (sai com 48 h; o sem confirmação fica 35 dias — IMP-R2-07).
async function confirmarImpresso(job, incerta = null) {
  if (await marcar(job, true, null, false, false, incerta)) memoria.confirmado(job.id);
}

// IMP-R2-10 (conferência da rodada 2): a reserva conferida na nuvem antes da 1ª via e a cada 60 s (`reservaConferida`).
// Nuvem antiga sem a rota → o relógio monotônico de antes. Com a marca da tentativa (rodada 3): só a reserva DESTA vez.
const compatDaReserva = { semRotaEm: null };
async function renovarReserva(job) {
  const res = await api(`/impressao/${job.id}/renovar`, { method: 'POST', body: JSON.stringify({ maquina: MAQUINA, ...daTentativa(job) }), signal: AbortSignal.timeout(10000) });
  const corpo = await res.json().catch(() => null);
  return { status: res.status, ok: corpo?.ok === true };
}

// Devolve à fila da nuvem SEM gastar tentativa (a impressora dele acabou de cair).
async function devolver(job) {
  try { await api(`/impressao/${job.id}/devolver`, { method: 'POST', body: JSON.stringify({ maquina: MAQUINA, ...daTentativa(job) }), signal: AbortSignal.timeout(15000) }); }
  catch { /* a reserva vence em 120 s e ele volta sozinho */ }
}

// Reserva da nuvem = 120 s. Job que chegou há mais que isto (menos folga) pode já ter sido
// repassado a outro agente: não imprime, deixa voltar.
const RESERVA_UTIL_MS = 100 * 1000;

// Devolve 'ok' | 'travou' (saiu incerto: o Windows não terminou no prazo — DP-2) | 'config' (erro de cadastro) | 'falha' (a
// impressora não recebeu) | 'pulado' (a reserva não é mais deste agente).
async function imprimirJob(job, recebidoEm) {
  // Já saiu (as confirmações se perderam): só confirma — com a incerteza guardada no recibo, se a entrega foi incerta
  // (IMP-R4-06: sem ela, a nuvem voltava a impressora a "pronta").
  if (memoria.tem(job.id)) { await confirmarImpresso(job, memoria.incerta(job.id)); return 'ok'; }
  // IMP-R2-10: a reserva conferida na nuvem (`reservaConferida`); sem a rota, o tempo de espera pelo relógio que só anda para a
  // frente — o Windows ajustando a hora para trás fazia 125 s de espera virarem 35 s.
  const reservaMinha = reservaConferida({ renovar: () => renovarReserva(job), recebidoEm, compat: compatDaReserva, utilMs: RESERVA_UTIL_MS });
  if (!(await reservaMinha())) return 'pulado';
  const local = job.conexao === 'local';
  // Erro de CONFIGURAÇÃO: definitivo (não adianta 5 rodadas de nova tentativa).
  if (!job.conexao && !job.host && !job.dispositivo) { await marcar(job, false, 'impressora não encontrada (removida ou sem cadastro)', true); return 'config'; }
  if (job.ativo === false) { await marcar(job, false, 'impressora desativada — use "Imprimir em…" para outra', true); return 'config'; }
  if (local && !job.dispositivo) { await marcar(job, false, 'impressora local sem nome do Windows', true); return 'config'; }
  if (!local && !job.host) { await marcar(job, false, 'impressora de rede sem IP', true); return 'config'; }
  if (local && dispositivos && !dispositivos.includes(job.dispositivo)) {
    await marcar(job, false, `impressora "${job.dispositivo}" não está instalada na máquina ${MAQUINA}`);
    return 'falha';
  }
  // IMP-R1-07: parte das vias já saiu numa vez anterior e os avisos à nuvem se perderam (o cupom voltou SEM a marca de
  // reimpressão) — sai só o que faltava. Com a marca, a nuvem soube e o conjunto volta marcado (decisão do dono). Rodada 4: a via
  // que começou e não se sabe se saiu (o programa parou no meio) conta como saída incerta — não se repete (`retomadaDoCupom`).
  const ret = retomadaDoCupom({ conteudo: job.conteudo, vias: job.vias, jaSairam: memoria.parcial(job.id), interrompida: memoria.interrompida(job.id) });
  const vias = ret.vias;
  const buffer = renderEscpos(job.conteudo, job.largura || 80, job.linguagem, job.codepage);
  const enviar = local ? () => enviarWindows(job.dispositivo, buffer) : () => enviarTcp(job.host, job.porta, buffer);
  let ultimoErro = null;
  let enviadas = 0; // via-a-via: uma via que já saiu NÃO é reimpressa no retry
  let travou = false; // DP-2: o Windows não terminou o envio no prazo (a via conta como saída incerta)
  let incerta = ret.incerta; // IMP-R3-03: a via foi entregue e a impressora (ou o Windows) não confirmou — saiu, mas "confira a via"
  let perdeu = false; // IMP-R2-10: a reserva passou a outro no meio das vias
  let semRecibo = false; // IMP-R2-07 (rodada 4): a anotação da via não ficou no disco — a via não sai
  for (let t = 1; t <= TENTATIVAS && enviadas < vias && !perdeu && !semRecibo; t++) {
    try {
      while (enviadas < vias) {
        if (!(await reservaMinha())) { perdeu = true; break; }
        // Rodada 4 (IMP-R1-07/IMP-R2-07): a via só sai com a anotação "começou" NO DISCO; depois dela, o progresso.
        if (!memoria.comecarVia(job.id, ret.base + enviadas + 1)) { semRecibo = true; break; }
        let w;
        try {
          w = await enviar();
        } catch (e) {
          memoria.lembrarParcial(job.id, ret.base + enviadas); // não foi entregue: a via que "começou" não saiu
          throw e;
        }
        if (w?.travou) travou = true;
        if (w?.incerta) incerta = w.detalhe || 'entrega sem confirmação — confira a via';
        enviadas++;
        memoria.lembrarParcial(job.id, ret.base + enviadas);
      }
    } catch (e) {
      ultimoErro = e.message;
      if (t < TENTATIVAS) await sleep(500 * t);
    }
  }
  if (perdeu) {
    // Não é mais deste agente: não confirma nem dá erro (o dono da reserva cuida). As vias que já saíram ficam anotadas.
    if (enviadas > 0) memoria.lembrarParcial(job.id, ret.base + enviadas);
    console.error(`  ? ${String(job.id).slice(0, 8)}: a reserva passou a outro no meio (${enviadas}/${vias} vias) — não confirmo`);
    return 'pulado';
  }
  if (enviadas >= vias) {
    lembrarImpresso(job.id, incerta); // ANTES do ACK: se o ACK falhar, a volta do job não imprime de novo (e repete a incerteza)
    // Entrega incerta (IMP-R3-03): confirma como saída (não repete) e diz à nuvem — o painel mostra "confira a via".
    await confirmarImpresso(job, incerta);
    console.log(`  ✓ ${String(job.id).slice(0, 8)} -> ${local ? 'win:' + job.dispositivo : (job.impressora || job.host)}` + (vias > 1 ? ` (${vias} vias)` : ''));
    return travou ? 'travou' : 'ok';
  }
  if (semRecibo) ultimoErro = SEM_RECIBO_NO_DISCO;
  // Parte das vias saiu (IMP-R1-07): ANTES do aviso, anota quantas (somando as de uma volta anterior) — se o aviso se perder,
  // a volta imprime só o resto.
  if (enviadas > 0) memoria.lembrarParcial(job.id, ret.base + enviadas);
  await marcar(job, false, ultimoErro, false, enviadas > 0); // parte das vias saiu: volta marcado (IMP-R1-07)
  console.error(`  ✗ ${String(job.id).slice(0, 8)} falhou (${enviadas}/${vias} vias): ${ultimoErro}`);
  return 'falha';
}

// ===== UMA FILA POR IMPRESSORA (em paralelo) + DISJUNTOR — igual ao worker do servidor local =====
// Impressora desligada não segura as outras: cada impressora anda sozinha, e a que não recebeu
// fica "fora do ar" 30 s (dobra até 5 min) — os jobs dela voltam à nuvem sem gastar tentativa e
// não são pedidos de novo até o prazo vencer.
const DISJUNTOR_MIN_MS = 30_000;
const DISJUNTOR_MAX_MS = 5 * 60_000;
const filas = new Map(); // equipamentoId → { jobs: [], rodando }
const disjuntor = new Map(); // equipamentoId → { ate, falhas }
function foraDaReserva() {
  const agora = Date.now();
  const ids = [];
  for (const [id, f] of filas) if (id !== '-' && (f.rodando || f.jobs.length)) ids.push(id);
  for (const [id, d] of disjuntor) if (d.ate > agora) ids.push(id);
  return ids;
}
async function rodarFila(chave) {
  const f = filas.get(chave);
  if (!f || f.rodando) return;
  f.rodando = true;
  try {
    while (f.jobs.length) {
      const { job, recebidoEm } = f.jobs.shift();
      let r;
      try { r = await imprimirJob(job, recebidoEm); }
      catch (e) { console.error(`  job ${String(job.id).slice(0, 8)} — erro inesperado: ${e?.message ?? e}`); continue; }
      // DP-2: a via que travou no Windows conta como saída (incerta), mas a impressora pausa como a que não respondeu.
      const depois = depoisDoCupom(r);
      if (depois.fecharPausa) disjuntor.delete(chave);
      if (depois.pausa && chave !== '-') {
        const d = disjuntor.get(chave) ?? { falhas: 0, ate: 0 };
        d.falhas++;
        const ms = Math.min(DISJUNTOR_MAX_MS, DISJUNTOR_MIN_MS * 2 ** (d.falhas - 1));
        d.ate = Date.now() + ms;
        disjuntor.set(chave, d);
        console.error(`  impressora ${chave.slice(0, 8)} ${r === 'travou' ? 'travou no Windows' : 'fora do ar'} — pausa de ${ms / 1000}s (as outras seguem)`);
        if (depois.devolverResto) for (const resto of f.jobs.splice(0)) await devolver(resto.job);
      }
    }
  } finally {
    f.rodando = false;
    if (!f.jobs.length) filas.delete(chave);
  }
}

// ESPERA LONGA: a requisição fica aberta até 25 s na nuvem e volta na hora em que entra um job.
// Antes: uma consulta a cada 3 s (20/min por agente; 1.667/s com 5 mil lojas).
// Nuvem antiga (sem o POST) → cai na consulta de sempre, a cada PRINT_POLL_MS.
const ESPERA_SEG = 25;
let modoAntigo = false;
async function buscar() {
  if (!modoAntigo) {
    await atualizarDispositivos();
    const res = await api('/impressao/pendentes', {
      method: 'POST',
      body: JSON.stringify({ maquina: MAQUINA, dispositivos, espera: ESPERA_SEG, excluir: foraDaReserva() }),
      signal: AbortSignal.timeout((ESPERA_SEG + 20) * 1000),
    });
    if (res.status === 404 || res.status === 405) {
      modoAntigo = true;
      console.warn('  nuvem sem espera longa — usando a consulta a cada poucos segundos');
    } else {
      if (!res.ok) throw new Error(`pendentes HTTP ${res.status}`);
      return res.json();
    }
  }
  const res = await api('/impressao/pendentes', { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`pendentes HTTP ${res.status}`);
  return res.json();
}

let falhas = 0;
async function ciclo() {
  try {
    const jobs = await buscar();
    const recebidoEm = relogioMonotono();
    // Distribui nas filas das impressoras e volta a esperar na hora — cada fila anda sozinha.
    const tocadas = new Set();
    for (const j of jobs) {
      const chave = j.equipamentoId || '-';
      const f = filas.get(chave) ?? { jobs: [], rodando: false };
      f.jobs.push({ job: j, recebidoEm });
      filas.set(chave, f);
      tocadas.add(chave);
    }
    for (const chave of tocadas) rodarFila(chave);
    // Nuvem antiga (sem espera longa) no modo antigo: espera as filas antes de consultar de novo.
    if (modoAntigo) while (filas.size) await sleep(200);
    falhas = 0;
    // Espera longa: volta a esperar na hora. Modo antigo: o intervalo de sempre.
    if (modoAntigo) await sleep(POLL);
  } catch (e) {
    // Nuvem fora / rede — não derruba o agente; recua (3 s → 60 s) em vez de insistir.
    falhas++;
    console.error(`  ciclo do agente falhou (nuvem/rede): ${String(e?.message ?? e).slice(0, 160)}`);
    await sleep(Math.min(60000, POLL * 2 ** Math.min(falhas - 1, 5)));
  }
}

const mask = CLOUD;
console.log(`Agente de impressao Regem — nuvem=${mask} maquina=${MAQUINA ?? '?'}`);
(async () => { for (;;) await ciclo(); })();
