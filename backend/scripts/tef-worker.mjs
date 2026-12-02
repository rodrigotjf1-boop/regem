// Agente TEF (Fase I) — roda no SERVIDOR LOCAL (edge). Puxa as cobranças
// pendentes e as processa na maquininha/pinpad via o provedor (SiTef/PayGo/
// Stone). Reporta o resultado (aprovado/negado + NSU) de volta à API.
//
// Uso:
//   REGEM_API=http://localhost:3001/api/v1 \
//   REGEM_SYNC_TOKEN=<token do equipamento servidor_local> \
//   node scripts/tef-worker.mjs
//
// Sem pinpad real, use TEF_DRYRUN=1 para aprovar automaticamente (teste).
// O provedor real (chamada ao pinpad) é o "plug" — implementar em `cobrar()`: ele devolve { status: 'aprovado' | 'negado',
// nsu, ... } e só LANÇA erro quando nada foi cobrado (o erro vira "negado").
//
// Auditoria do Financeiro, rodada 2 (29/11/2026):
//  • FIN-R2-27 — um ciclo de cada vez (o `setInterval` começava outro enquanto o pinpad ainda esperava o cartão) e a lista
//    vem RESERVADA pela API (`processando`): a mesma cobrança não vai duas vezes à maquininha.
//  • FIN-R2-26 — a falha ao ENTREGAR o resultado à API não é recusa do cartão: antes, o "aprovado" que não chegou virava um
//    "negado" (cartão cobrado, venda perdida). Agora o resultado é guardado em arquivo ANTES de entregar e é repetido, com o
//    mesmo NSU, até a API confirmar — também depois de reiniciar o agente.
//  • FIN-R2-26, rodada 3 — 401/403 na entrega não descartam o comprovante (repete), e a recusa definitiva (400, 404, 409…)
//    guarda o comprovante nos `conflitos` do arquivo para a conciliação, em vez de jogá-lo fora.
//  • FIN-R3-02, rodada 3 — o lote da reserva fica no disco antes de pedir (a repetição recebe as mesmas), o recebimento é
//    confirmado antes do pinpad e a cobrança marcada "em cobrança" não vai duas vezes à maquininha se o agente cair no meio.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Os campos do resultado que vão à API (rodada 13 — a porta do TEF, `backend/src/modules/tef/porta-do-tef.ts` › `CAMPOS_DA_PORTA.resultado`):
 * a situação, o NSU, a autorização, a bandeira e a mensagem. O resto do que o provedor devolver não sai daqui.
 */
export function camposDoResultado(r) {
  const corpo = {};
  for (const k of ['status', 'nsu', 'autorizacao', 'bandeira', 'mensagem']) {
    let v = r?.[k];
    if (v === undefined) continue;
    // O provedor pode devolver o NSU ou a autorização em número: vai como texto (a API também converte — o agente antigo manda cru).
    if (typeof v === 'number' && k !== 'status') v = String(v);
    // A mensagem de erro do provedor pode ser longa: vai o começo (a API guarda até 1.000 caracteres).
    if (k === 'mensagem' && typeof v === 'string' && v.length > 1000) v = v.slice(0, 1000);
    corpo[k] = v;
  }
  return corpo;
}

/** Erro de HTTP da API, com o código (4xx = a API recusou de vez; o resto = repetir). */
export class ErroDaApi extends Error {
  constructor(caminho, status) {
    super(`${caminho} → ${status}`);
    this.status = status;
  }
}

/**
 * Os resultados já obtidos na maquininha que a API ainda não confirmou, num arquivo JSON (gravação atômica). E os que a API
 * recusou DE VEZ (FIN-R2-26, rodada 3): ficam guardados em `conflitos`, com o motivo, para a conciliação — nunca descartados.
 * O arquivo da versão anterior (só o mapa dos resultados) é lido como os resultados.
 */
export function resultadosEmArquivo(arquivo) {
  // `lote` e `emCobranca` (FIN-R3-02): o lote pedido à API (gravado ANTES do pedido) e as cobranças mandadas ao pinpad que
  // ainda não têm resultado — o agente que cai no meio não manda a mesma cobrança de novo à maquininha.
  let estado = { v: 2, resultados: {}, conflitos: {}, lote: null, emCobranca: {} };
  try {
    if (existsSync(arquivo)) {
      const lido = JSON.parse(readFileSync(arquivo, 'utf8')) || {};
      if (lido.v === 2)
        estado = { ...estado, ...lido, resultados: lido.resultados || {}, conflitos: lido.conflitos || {}, emCobranca: lido.emCobranca || {} };
      else estado.resultados = lido;
    }
  } catch {
    // Arquivo ilegível: guarda a cópia ao lado em vez de perder o que ele tinha (o NSU de uma aprovação).
    try {
      renameSync(arquivo, `${arquivo}.ilegivel-${Date.now()}`);
    } catch {
      /* sem o arquivo, nada a guardar */
    }
  }
  const mapa = estado.resultados;
  const gravar = () => {
    writeFileSync(`${arquivo}.tmp`, JSON.stringify(estado));
    renameSync(`${arquivo}.tmp`, arquivo);
  };
  return {
    lista: () => Object.entries(mapa).map(([id, r]) => ({ id, r })),
    tem: (id) => Object.prototype.hasOwnProperty.call(mapa, id),
    guardar: (id, r) => {
      mapa[id] = r;
      delete estado.emCobranca[id];
      gravar();
    },
    tirar: (id) => {
      if (!(id in mapa)) return;
      delete mapa[id];
      gravar();
    },
    /** A API recusou de vez: sai da fila de entrega e fica guardado, com o motivo, para a conciliação. */
    conflito: (id, r, motivo) => {
      estado.conflitos[id] = { ...r, motivo, em: new Date().toISOString() };
      delete mapa[id];
      delete estado.emCobranca[id];
      gravar();
    },
    emConflito: (id) => Object.prototype.hasOwnProperty.call(estado.conflitos, id),
    conflitos: () => Object.entries(estado.conflitos).map(([id, r]) => ({ id, r })),
    lote: () => estado.lote ?? null,
    novoLote: (lote) => {
      estado.lote = lote;
      gravar();
      return lote;
    },
    fecharLote: () => {
      if (estado.lote == null) return;
      estado.lote = null;
      gravar();
    },
    marcarEmCobranca: (id) => {
      estado.emCobranca[id] = new Date().toISOString();
      gravar();
    },
    emCobranca: (id) => Object.prototype.hasOwnProperty.call(estado.emCobranca, id),
  };
}

/**
 * O agente: `api(caminho, {method, body})` chama a API (lança `ErroDaApi` no HTTP de erro e qualquer erro na rede),
 * `cobrar(pag)` fala com o pinpad, `resultados` guarda o que ainda não chegou à API.
 */
export function criarAgenteTef({ api, cobrar, resultados, log = console, gerarLote = randomUUID }) {
  let emCurso = false;

  async function entregar(id, r) {
    try {
      // Só os campos que a API grava no resultado (rodada 13 — a porta do TEF): o que mais o provedor devolver fica no arquivo, não
      // vai à API. (A API ignora o campo a mais do agente ANTIGO, copiado à mão — mas este não depende disso.)
      await api(`/tef/${id}/resultado`, { method: 'POST', body: camposDoResultado(r) });
      resultados.tirar(id);
      return 'entregue';
    } catch (e) {
      const s = e?.status;
      // 401/403 NÃO são resposta sobre o pagamento (FIN-R2-26, rodada 3): a API recusou o TOKEN agora (servidor reiniciando,
      // token renovado, relógio). Antes o comprovante da aprovação era descartado aqui — o cartão cobrado e a venda sem o
      // pagamento. Agora fica guardado e vai de novo, como a queda de rede.
      const recusaDeVez = s && s >= 400 && s < 500 && ![401, 403, 408, 429].includes(s);
      if (recusaDeVez) {
        // A API recusou o resultado de vez (outro resultado já gravado, pagamento que não existe): repetir não muda. O
        // comprovante NÃO se descarta — vai para os conflitos do arquivo, com o NSU, para a conciliação no painel TEF.
        // (Sem onde guardar os conflitos, o comprovante fica na fila de entrega — repetir é melhor que perder.)
        if (typeof resultados.conflito === 'function') resultados.conflito(id, r, `${s} ${e?.message ?? ''}`.trim());
        log.error(`TEF ${id}: a API recusou o resultado ${r.status}${r.nsu ? ` NSU ${r.nsu}` : ''} (${e.message}) — guardado para conciliar; confira no painel TEF`);
        return 'conflito';
      }
      log.error(`TEF ${id}: o resultado ${r.status} não chegou à API (${e?.message ?? e}) — repete no próximo ciclo`);
      return 'pendente';
    }
  }

  async function tick() {
    if (emCurso) return;
    emCurso = true;
    try {
      // Primeiro o que a maquininha já respondeu e a API ainda não confirmou.
      for (const { id, r } of resultados.lista()) await entregar(id, r);
      // O LOTE (FIN-R3-02): gravado no disco ANTES de pedir — se a resposta se perde, o próximo ciclo pede o MESMO lote e a
      // API devolve as cobranças que já reservou para ele (antes elas ficavam "processando" sem agente nenhum).
      let lote = typeof resultados.lote === 'function' ? resultados.lote() : null;
      if (!lote && typeof resultados.novoLote === 'function') lote = resultados.novoLote(gerarLote());
      let pend = [];
      try {
        pend = (await api(`/tef/pendentes${lote ? `?lote=${encodeURIComponent(lote)}` : ''}`)) ?? [];
      } catch (e) {
        log.error('poll falhou:', e?.message ?? e);
        return;
      }
      // Confirma o recebimento ANTES do pinpad: só vai à maquininha o que a API confirmou para este lote (a reserva que
      // venceu voltou para a fila e pode estar com outro agente). API sem a confirmação (versão anterior, 404): como antes.
      let confirmadas = null;
      const novas = pend.filter((p) => !resultados.tem(p.id) && !resultados.emConflito?.(p.id));
      if (lote && novas.length) {
        try {
          const r = await api(`/tef/lote/${encodeURIComponent(lote)}/recebido`, { method: 'POST', body: { ids: novas.map((p) => p.id) } });
          confirmadas = new Set(r?.confirmadas ?? []);
        } catch (e) {
          if (e?.status !== 404) {
            log.error(`TEF: a confirmação do lote não chegou à API (${e?.message ?? e}) — repete no próximo ciclo, com o mesmo lote`);
            return;
          }
        }
      }
      // A que a API não confirmou NESTE pedido fica para a próxima volta, com o MESMO lote (FIN-R3-02, reteste da rodada 6): antes
      // o lote fechava mesmo assim e a cobrança ficava "processando" sem ninguém até vencer. Se a reserva venceu de verdade, a
      // repetição do lote já não a traz.
      let sobrou = false;
      for (const pag of pend) {
        if (resultados.tem(pag.id)) continue; // já cobrado: só falta entregar
        if (resultados.emConflito?.(pag.id)) continue; // já cobrado e em conciliação: nunca vai de novo à maquininha
        if (confirmadas && !confirmadas.has(pag.id)) {
          sobrou = true;
          continue;
        }
        if (resultados.emCobranca?.(pag.id)) {
          // O agente parou NO MEIO desta cobrança (caiu com o pinpad esperando o cartão): o cliente pode ter pagado. Não vai
          // de novo à maquininha — fica guardada para conciliar, e a cobrança segue "processando" até o gestor conferir.
          resultados.conflito?.(pag.id, { status: 'desconhecido' }, 'o agente parou no meio da cobrança — confira na maquininha');
          log.error(`TEF ${pag.id}: o agente parou no meio desta cobrança — NÃO foi de novo à maquininha; confira na maquininha e no painel TEF`);
          continue;
        }
        resultados.marcarEmCobranca?.(pag.id); // antes do pinpad: se o agente cair agora, a cobrança não vai duas vezes
        log.log(`processando ${pag.forma} ${pag.valor} (job ${String(pag.id).slice(0, 8)})…`);
        let r;
        try {
          r = await cobrar(pag);
        } catch (e) {
          r = { status: 'negado', mensagem: e?.message ?? String(e) }; // o PROVEDOR falhou sem cobrar
        }
        resultados.guardar(pag.id, r); // antes de entregar: se a rede cair agora, o resultado não se perde
        const como = await entregar(pag.id, r);
        log.log(`  → ${r.status}${r.nsu ? ` NSU ${r.nsu}` : ''}${como === 'entregue' ? '' : ` (${como})`}`);
      }
      // Tudo o que este lote trouxe ficou resolvido aqui (guardado, entregue ou em conciliação): o próximo pedido usa um lote
      // novo. Lote que não trouxe nada — ou que ainda tem cobrança sem confirmação — continua o mesmo.
      if (lote && pend.length && !sobrou) resultados.fecharLote?.();
    } finally {
      emCurso = false;
    }
  }

  return { tick };
}

// PLUG DO PROVEDOR: aqui entra a chamada ao pinpad (SiTef/PayGo/Stone SDK),
// aguardando o cliente inserir/aproximar o cartão. Devolve o resultado.
function cobrarNoProvedor(dryrun) {
  return async function cobrar() {
    if (dryrun) {
      return {
        status: 'aprovado',
        nsu: String(Date.now()).slice(-9),
        autorizacao: '123456',
        bandeira: 'VISA',
        mensagem: 'DRYRUN',
      };
    }
    throw new Error('Provedor TEF não configurado (plugue o SDK do pinpad).');
  };
}

function main() {
  const API = process.env.REGEM_API ?? 'http://localhost:3001/api/v1';
  const TOKEN = process.env.REGEM_SYNC_TOKEN;
  const POLL = Number(process.env.TEF_POLL_MS ?? 2000);
  const DRYRUN = process.env.TEF_DRYRUN === '1';
  const ARQUIVO = process.env.TEF_RESULTADOS_ARQ ?? join(dirname(fileURLToPath(import.meta.url)), 'tef-worker-resultados.json');
  if (!TOKEN) {
    console.error('Defina REGEM_SYNC_TOKEN (token do equipamento servidor_local).');
    process.exit(1);
  }
  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-sync-token': TOKEN },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new ErroDaApi(path, res.status);
    try {
      return await res.json();
    } catch {
      return null;
    }
  }
  const agente = criarAgenteTef({ api, cobrar: cobrarNoProvedor(DRYRUN), resultados: resultadosEmArquivo(ARQUIVO) });
  console.log(`tef-worker: API=${API} poll=${POLL}ms dryrun=${DRYRUN}`);
  setInterval(() => agente.tick().catch((e) => console.error(e)), POLL);
  agente.tick();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
