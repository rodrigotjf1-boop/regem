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
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
  let estado = { v: 2, resultados: {}, conflitos: {} };
  try {
    if (existsSync(arquivo)) {
      const lido = JSON.parse(readFileSync(arquivo, 'utf8')) || {};
      if (lido.v === 2) estado = { ...estado, ...lido, resultados: lido.resultados || {}, conflitos: lido.conflitos || {} };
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
      gravar();
    },
    emConflito: (id) => Object.prototype.hasOwnProperty.call(estado.conflitos, id),
    conflitos: () => Object.entries(estado.conflitos).map(([id, r]) => ({ id, r })),
  };
}

/**
 * O agente: `api(caminho, {method, body})` chama a API (lança `ErroDaApi` no HTTP de erro e qualquer erro na rede),
 * `cobrar(pag)` fala com o pinpad, `resultados` guarda o que ainda não chegou à API.
 */
export function criarAgenteTef({ api, cobrar, resultados, log = console }) {
  let emCurso = false;

  async function entregar(id, r) {
    try {
      await api(`/tef/${id}/resultado`, { method: 'POST', body: r });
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
      let pend = [];
      try {
        pend = (await api('/tef/pendentes')) ?? [];
      } catch (e) {
        log.error('poll falhou:', e?.message ?? e);
        return;
      }
      for (const pag of pend) {
        if (resultados.tem(pag.id)) continue; // já cobrado: só falta entregar
        if (resultados.emConflito?.(pag.id)) continue; // já cobrado e em conciliação: nunca vai de novo à maquininha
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
