// Daemon de sync do SERVIDOR LOCAL (edge). Roda ao lado do backend local:
//  - PULL: baixa o controle da nuvem e aplica no banco local (upsert por id, LWW natural
//          porque a nuvem manda o estado atual; soft-delete vem em deleted_at).
//  - PUSH: sobe o operacional (append-only) do banco local para a nuvem.
// Cursores ficam numa tabela local `sync_state`. Intervalo configurável.
//
// Config por env:
//   EDGE_DATABASE_URL   banco do servidor local (fonte da verdade da LAN)
//   CLOUD_API           base da API da nuvem, ex.: https://api.dmsregem.com/api/v1
//   SYNC_TOKEN          token do equipamento 'servidor_local' (header x-sync-token)
//   SYNC_INTERVAL_MS    intervalo entre ciclos (default 60000 = 1 min)
import pg from 'pg';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { join, dirname } from 'path';
import { createHash, createHmac } from 'node:crypto';
import zlib from 'node:zlib';
import { Readable, pipeline } from 'node:stream';
import dns from 'node:dns';
// Preferir IPv4 nas resoluções DNS. Num SERVIÇO do Windows o IPv6 costuma NÃO rotear
// (o processo do USUÁRIO conecta por IPv6 e dá 200; o do serviço falha) → o daemon
// batia "fetch failed" a cada ciclo enquanto o fetch manual funcionava. IPv4 p/
// Cloudflare é universal; Happy Eyeballs ainda tenta IPv6 como fallback. Junto com o
// retry do fetchT (socket morto reusado do pool), elimina o "fetch failed" em série.
dns.setDefaultResultOrder('ipv4first');

const pExecFile = promisify(execFile);

// LOG com carimbo de data/hora ISO em TODA linha. Sem isto, o arquivo rolante mistura
// linhas de tentativas ANTIGAS (restore/pull de instalações anteriores) com as novas e
// ninguém sabe se um "restore concluído" foi antes ou depois de uma atualização — a
// leitura no PowerShell vira adivinhação (nos custou tempo em 01/09). Prefixa [ISO] uma
// vez; as chamadas param de repetir o carimbo à mão (evita duplicar).
for (const _m of ['log', 'warn', 'error']) {
  const _orig = console[_m].bind(console);
  console[_m] = (...a) => _orig(`[${new Date().toISOString()}]`, ...a);
}

// Rodando como servico do Windows nao ha shell que exporte as envs. A API usa
// @nestjs/config + secure-env; este daemon faz o equivalente E DECIFRA os enc:
// DPAPI — senao a EDGE_DATABASE_URL fica cifrada e o pg conecta como a conta da
// maquina (28P01 "password authentication failed for user <MAQUINA>$").
import { carregarEnvLocal } from './decifrar-env.mjs';
import { lerStatusDoBackup } from './marcador-backup.mjs';
import { criarReconciliacao } from './sync-reconciliacao.mjs';
import {
  SQL_SEM_RESPONDER,
  SQL_FILA_POR_IMPRESSORA, SQL_IMPRESSORAS_COM_AVISO, SQL_ESTACOES, SQL_IMPRESSORA_EXISTE,
} from './impressao-fila.mjs';
import {
  agoraDaNuvem,
  chaveDoErroDaDanfe,
  ehFalhaPassageira,
  enfileirarDanfeDoComando,
  enfileirarImprimirDoComando,
  enfileirarTesteDoComando,
  esperaDoTexto,
  esperaParaTexto,
  esquecerDanfeDoComando,
  gravarSeMudou,
  impressorasQueEsperam,
  percorrerPaginasDeComandos,
  recibosDoTexto,
  recibosParaTexto,
  repetirSePassageira,
} from './comando-imprimir.mjs';
import { SQL_ALTERACAO_PEDIDA, paramsDaAlteracaoPedida } from './alteracao-pedida.mjs';
import { reiniciarServicoDeImpressao } from './comando-reiniciar-impressao.mjs';
import {
  ehTempoEsgotado, motivoDoAdiamento, loteDepoisDoTempoEsgotado, loteDepoisDoSucesso, adiamentoViraFalha,
  telemetriaDaFalhaDoCiclo,
} from './sync-push-ritmo.mjs';
// A conexão com a nuvem (1.30.16): UM agente do undici para todas as chamadas — keep-alive de 60 s e abertura de 3 s
// com nova tentativa na hora. As regras ficam em rede-regras.mjs (testadas); o fetch do pacote usa o agente explícito.
import { Agent as AgenteDoUndici, fetch as fetchDoUndici, buildConnector as conectorDoUndici } from 'undici';
import { opcoesDoAgente, ehFalhaDeAbertura, pausaAntesDeTentarDeNovo, anotarBatidaDaRede, relogioDaMedida } from './rede-regras.mjs';
// ERR-616 (1.30.16): na tabela com chave de negócio, a loja adota o id da nuvem em vez de pular a linha (23505).
import { sqlAdotarIdDaNuvem } from './pull-chave-de-negocio.mjs';
// Os contadores TCP do Windows (1.30.16): vão na batida só como INFORMAÇÃO — são do PC inteiro (a rede local entra junto);
// o alerta de rede usa o que o próprio sync viu da nuvem (conexoesNuvem, contado no agente).
import { contadoresTcp, taxasTcp } from './tcp-taxas.mjs';
import { unidadeDaInstalacao } from './disco-da-instalacao.mjs';
import { passoDoAgendamento, reservarVez, liberarVez, gravarPedido, apagarPedidoDe, dispararTarefa, travaDaAgenda, sinalDeVidaDoAtualizador } from './reserva-atualizacao.mjs';
import { sqlCustoDaNuvem, abrirFotografia, entradasNoModo, lotesDasEntradas, paginaMenor, TETO_ENTRADAS_POR_ENVIO } from './custo-da-nuvem.mjs';
import { sqlCancelarCartoesSemItens, sqlMesclaDoKds, valorMescladoDoKds } from './mescla-do-kds.mjs';
import { criarMemoriaDoContato, proximaAnotacao } from './contato-nuvem.mjs';
import {
  criarLeitorDeLinhas, SQL_MARCAS_DO_SNAPSHOT, SQL_MARCAR_LOTE, SQL_SEM_MARCAS, paramsDoLote, sqlCursorDoRecebimento,
  sqlCursorDoEnvio,
} from './snapshot-carga.mjs';
import { conferirAMarca, gravarOResultado, novaTentativa, pegarOPedido } from './restauracao-estado.mjs';
import {
  PEDIDOS_INTERVALO_MS as PEDIDOS_INTERVALO_PADRAO_MS, PAUSA_SEM_ROTA_MS, LIMITE_POR_ID,
  proximaConferencia, motivoParaEsperar, avisarFalha, listaDaNuvem,
  CHAVE_DA_POSICAO, posicaoDaLista, proximaPosicao, juntarListas, pagamentosDaLista,
} from './sync-pedidos-rapido.mjs';
import { SQL_BANCO_DESDE, SQL_CONTAGEM_DA_IMPRESSAO, SQL_TIPO_DO_ID, consultaDasLinhasPorId } from './sync-consultas.mjs';
carregarEnvLocal(import.meta.url);

const EDGE_DB = req('EDGE_DATABASE_URL');
const CLOUD = req('CLOUD_API').replace(/\/$/, '');
const TOKEN = req('SYNC_TOKEN');
const INTERVAL = Number(process.env.SYNC_INTERVAL_MS || 60000);

// fetch COM TIMEOUT (AbortSignal.timeout). Sem isto, uma nuvem lenta ou em 502 deixa
// o fetch PENDURADO indefinidamente; como o ciclo é serial (trava cicloRodando), isso
// CONGELA o daemon inteiro — todos os ticks seguintes viram "pulando este tick" e o
// sync para por completo (incidente 25/08: congelado desde 22/08). Com timeout, o
// fetch lança, o ciclo termina/libera e o próximo tick tenta de novo. 45s cobre pull/
// push/restore grandes; ajustável por SYNC_FETCH_TIMEOUT_MS.
const FETCH_TIMEOUT_MS = Number(process.env.SYNC_FETCH_TIMEOUT_MS || 45000);
// Restore puxa páginas GRANDES (1000 linhas/tabela) do banco na nuvem (Oregon, latência)
// → estourava os 45s, o cursor não avançava e o restore travava na mesma página. Timeout
// próprio, folgado. Ajustável por SYNC_RESTORE_TIMEOUT_MS.
const RESTORE_TIMEOUT_MS = Number(process.env.SYNC_RESTORE_TIMEOUT_MS || 120000);
// Snapshot (Trilha A): download de UM arquivo (todo o transacional da janela) — janela
// larga. Ajustável por SYNC_SNAPSHOT_TIMEOUT_MS.
const SNAPSHOT_TIMEOUT_MS = Number(process.env.SYNC_SNAPSHOT_TIMEOUT_MS || 300000);
// Envio (push) de um lote: até 90 s — o lote que cai no "linha a linha" na nuvem passava dos 45 s, a resposta não vinha a
// tempo e o envio era repetido em cima da própria trava (ERR-278). Abaixo dos 100 s do proxy da nuvem e dos 120 s da trava.
// Ajustável por SYNC_PUSH_TIMEOUT_MS.
const PUSH_TIMEOUT_MS = Number(process.env.SYNC_PUSH_TIMEOUT_MS || 90000);
// Conferência rápida dos pedidos (ERR-280): a cada ~30 s, pelo id. SYNC_PEDIDOS_INTERVALO_MS ajusta; 0 desliga (o pedido
// volta a descer só pelo ciclo). Cada pergunta tem 20 s: uma nuvem lenta não segura a próxima.
const PEDIDOS_INTERVALO_MS = Number(process.env.SYNC_PEDIDOS_INTERVALO_MS || PEDIDOS_INTERVALO_PADRAO_MS);
const CONFERENCIA_TIMEOUT_MS = 20000;
const FETCH_TENTATIVAS = Number(process.env.SYNC_FETCH_RETRIES || 3);

// Extrai a CAUSA real de um erro de fetch. O undici aninha o motivo em e.cause[.cause]
// (ex.: TypeError "fetch failed" → cause AggregateError → cause Error ECONNRESET). Sem
// isto o daemon logava só "fetch failed" e a gente ficava HORAS caçando no escuro.
function causaErro(e) {
  const partes = [];
  let cur = e;
  for (let i = 0; i < 5 && cur; i++) {
    const cod = cur.code || cur.errno || (cur.name && cur.name !== 'Error' ? cur.name : '');
    const msg = cur.message ? String(cur.message).slice(0, 140) : '';
    const t = [cod, msg].filter(Boolean).join(' ');
    if (t && !partes.includes(t)) partes.push(t);
    cur = cur.cause;
  }
  return partes.join(' <- ') || String(e);
}

// Erro de rede TRANSITÓRIO → vale re-tentar. O daemon é um processo LONGO: o pool do
// undici acumula sockets keep-alive que a nuvem/Cloudflare já fechou por ociosidade; a
// 1ª tentativa pega o socket morto (ECONNRESET / "fetch failed"), a 2ª abre um novo.
// Sem retry, o ciclo inteiro falhava e NADA sincronizava (o restore concluía só quando
// o pool estava quente). Também cobre IPv6 instável e resets pontuais do CDN.
function ehTransitorio(e) {
  return /fetch failed|terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EPIPE|UND_ERR|socket hang up|other side closed|aborted due to timeout|operation was aborted|TimeoutError/i.test(causaErro(e));
}

// Gateway transitório do Cloudflare/origem (502/503/504): comum quando a origem está
// sob carga ou o edge reconecta com backlog. Re-tentável — MAS só para requisições
// IDEMPOTENTES (GET: pull/restore). O push é POST: re-enviar em 5xx arriscaria
// DUPLO-APPLY, então NÃO re-tenta aqui — o ciclo re-tenta no próximo tick e a nuvem
// deduplica por seq. Na última tentativa devolve a resposta 5xx (o chamador loga o corpo).
const GATEWAY_5XX = new Set([502, 503, 504]);
// O agente ÚNICO (1.30.16): o mesmo para pull, envio, restore, snapshot, conferência dos pedidos e o resto — a conexão
// aberta num serve ao seguinte. Ver rede-regras.mjs. O conector CONTA cada conexão que abriu para a nuvem e as que falharam
// ao abrir (prazo, recusa, rede, TLS); o fetchT conta as novas tentativas — é a medida de rede da batida (conexoesNuvem).
const contagemNuvem = { aberturas: 0, falhas: 0, novasTentativas: 0 };
const OPCOES_NUVEM = opcoesDoAgente(process.env);
const conectarNaNuvem = conectorDoUndici(OPCOES_NUVEM.connect);
const AGENTE_NUVEM = new AgenteDoUndici({
  ...OPCOES_NUVEM,
  connect: (opcoes, pronto) => {
    contagemNuvem.aberturas += 1;
    conectarNaNuvem(opcoes, (erro, socket) => {
      if (erro) contagemNuvem.falhas += 1;
      pronto(erro, socket);
    });
  },
});
// EDGE-R1-100 (auditoria do Edge, 07/12/2026 — V106, reincidência do ERR-525): o prazo `ms` é TOTAL, somadas as tentativas e as
// pausas. Antes cada tentativa recebia o prazo inteiro: a conferência rápida dos pedidos, com 20 s prometidos por pergunta, ocupava
// 61,8 s numa rede lenta (três vezes 20 s e as pausas de 0,6 e 1,2 s) — e o ciclo espera por ela antes do recebimento. Agora o fim
// é fixado ao entrar, pelo relógio MONOTÔNICO (`performance.now()`: o acerto do relógio do Windows não o estica nem encurta); a nova
// tentativa recebe só o que sobrou, e a pausa que não cabe no que sobrou não acontece — no 502/503/504 fica a resposta do gateway
// (quem chama a vê, como na `chamada-a-nuvem.ts` da API). A primeira tentativa recebe o prazo inteiro, como antes.
async function fetchT(url, opts = {}, ms = FETCH_TIMEOUT_MS) {
  const metodo = (opts.method || 'GET').toUpperCase();
  const idempotente = metodo === 'GET' || metodo === 'HEAD';
  const fim = performance.now() + Math.max(0, Number(ms) || 0);
  const restante = () => Math.floor(fim - performance.now());
  let ultimo;
  let esgotou = false;
  for (let tent = 1; tent <= FETCH_TENTATIVAS; tent++) {
    const prazo = restante();
    if (prazo <= 0) {
      esgotou = true;
      break;
    }
    try {
      const res = await fetchDoUndici(url, { ...opts, dispatcher: AGENTE_NUVEM, signal: AbortSignal.timeout(prazo) });
      if (idempotente && GATEWAY_5XX.has(res.status) && tent < FETCH_TENTATIVAS) {
        const pausa = 600 * tent;
        if (restante() <= pausa) return res; // sem tempo para a pausa e outra tentativa: fica esta resposta
        ultimo = new Error(`HTTP ${res.status} (gateway)`);
        // EDGE-R1-115: a nova tentativa pelo gateway também entra na medida da batida (`conexoesNuvem.novasTentativas`) — antes
        // só a do erro de transporte contava, e a rede que respondia 502/503/504 parecia limpa. As falhas de ABERTURA seguem à
        // parte (o conector conta), e o 5xx não é falha de abertura: a conexão abriu e a resposta veio.
        contagemNuvem.novasTentativas += 1;
        await new Promise((r) => setTimeout(r, pausa));
        continue;
      }
      return res;
    } catch (e) {
      ultimo = e;
      const causa = causaErro(e);
      // A ABERTURA da conexão falhou (1.30.16): o pedido nem saiu — tenta de novo NA HORA, inclusive o envio (POST).
      const abertura = ehFalhaDeAbertura(causa);
      // Envio (POST) que passou do tempo NÃO se repete: a nuvem provavelmente recebeu e ainda está aplicando — repetir só
      // batia na trava dele (429) e o ciclo inteiro falhava (ERR-278). O lote volta no próximo ciclo.
      if (!abertura && !idempotente && ehTempoEsgotado(causa)) break;
      if ((!abertura && !ehTransitorio(e)) || tent === FETCH_TENTATIVAS) break;
      const pausa = pausaAntesDeTentarDeNovo(causa, tent); // 0 na abertura; 0,6 s × n no resto (socket novo)
      // A pausa e a tentativa depois dela só se cabem no que sobrou do prazo total.
      if (restante() <= pausa) {
        esgotou = true;
        break;
      }
      contagemNuvem.novasTentativas += 1;
      if (pausa) await new Promise((r) => setTimeout(r, pausa));
    }
  }
  // Propaga a mensagem JÁ com a causa real (a telemetria/log param de esconder o motivo).
  const fimDoPrazo = esgotou ? ` (prazo total de ${Math.round(Number(ms) / 100) / 10} s esgotado)` : '';
  const err = new Error(`${ultimo?.message || 'fetch falhou'} | causa: ${causaErro(ultimo)}${fimDoPrazo}`);
  err.cause = ultimo;
  throw err;
}

// Assinatura do push (espelha backend/src/modules/sync/sync-sig.ts — MANTER IGUAL).
// A chave HMAC é derivada do token do dispositivo. Qualquer mudança aqui tem que ser
// refletida no TS, senão a nuvem rejeita a assinatura.
function stableSync(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableSync).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableSync(v[k])).join(',') + '}';
}
function chaveSync(token) {
  return createHash('sha256').update('regem-sync-v1|' + token).digest('hex');
}
function assinarSync(token, seq, ts, lotes) {
  return createHmac('sha256', chaveSync(token)).update(`${seq}.${ts}.${stableSync(lotes)}`).digest('hex');
}

// Fingerprint FORTE (P1): hash do MachineGuid do Windows (estável por instalação,
// bem mais forte que o nome do PC). MESMO cálculo do instalador (instalar-tudo.ps1).
// Fallback = hostname (esquema legado); a nuvem migra transparente (x-sync-fp-legacy).
import { execSync } from 'child_process';
import { hostname } from 'os';
function fingerprintForte() {
  try {
    const out = execSync('reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid', { encoding: 'utf8', windowsHide: true });
    const mg = (out.match(/MachineGuid\s+REG_SZ\s+([\w-]+)/i) || [])[1];
    if (mg) return createHash('sha256').update(mg.toUpperCase()).digest('hex');
  } catch { /* fallback abaixo */ }
  return hostname();
}

// Operacional que sobe (espelha as tabelas 'sobe' do sync-config da nuvem).
// v2: transacionais primeiro (pais antes dos filhos p/ FK) por updated_at (LWW).
const PUSH_TABLES = [
  // CADASTRO DA LOJA (fase 3B, decisão do dono de 23/10/2026: "sobe também, com travas"). Era só da nuvem: o que se
  // editava aqui ficava só aqui e se perdia na reinstalação. A nuvem aplica as TRAVAS no push (nada de presidente, de
  // acesso pela nuvem, de loja nova/apagada; bloqueio/exclusão de lá não se desfaz). PRIMEIRO da lista: quase tudo o que
  // sobe aponta para loja, setor, função, colaborador ou turno. Pai antes do filho.
  { tabela: 'unidade', cursor: 'updated_at' },
  { tabela: 'setor', cursor: 'updated_at' },
  { tabela: 'funcao', cursor: 'updated_at' },
  { tabela: 'perfil_acesso', cursor: 'updated_at' },
  { tabela: 'colaborador', cursor: 'updated_at' },
  { tabela: 'turno', cursor: 'updated_at' },
  { tabela: 'etiqueta', cursor: 'updated_at' },
  { tabela: 'funcao_setor', cursor: 'created_at' },
  { tabela: 'colaborador_funcao', cursor: 'created_at' },
  { tabela: 'kds_alerta_config', cursor: 'updated_at' },
  { tabela: 'tipo_ocorrencia', cursor: 'updated_at' },
  { tabela: 'ficha_tecnica', cursor: 'updated_at' },
  { tabela: 'ficha_ingrediente', cursor: 'updated_at' },
  // Catálogo (bidirecional): sobe do edge p/ o cardápio ONLINE (nuvem) por LWW.
  // Ordem = pais antes dos filhos (FK na nuvem; daemon ainda tem retry de 23503).
  { tabela: 'categoria_produto', cursor: 'updated_at' },
  { tabela: 'produto', cursor: 'updated_at' },
  // "Também aparece em" (mig 610): as outras categorias do produto, editadas aqui, sobem. Depois de produto e categoria (FK).
  { tabela: 'produto_categoria_extra', cursor: 'updated_at' },
  // Variação e combo do produto (fase 3B): editados aqui, sobem. Depois de produto (FK).
  { tabela: 'produto_variacao', cursor: 'updated_at' },
  { tabela: 'produto_combo_item', cursor: 'updated_at' },
  // Pausa por estoque POR LOJA (mig 260): a loja calcula a própria pausa aqui. Depois de produto.
  { tabela: 'produto_pausa_estoque', cursor: 'updated_at' },
  { tabela: 'cardapio_config', cursor: 'updated_at' },
  // Configs espelhadas (P1, mig 181): impressoras/terminais e cupom/perfis sobem
  // (backup + volta num banco novo). equipamento FILTRADO: nunca 'servidor_local'.
  // `estacao_impressao` (mig 324): pareada aqui, sobe como as impressoras.
  // `tela_senhas` (decisão do dono, 24/10/2026): a TV de senhas também sobe — volta pareada depois de reinstalar.
  // `atendimento` (mig 353) NÃO sobe: o celular do app "Regem Atendimento" nasce, pareia e é revogado só na nuvem (a
  // tela daqui só o mostra) — desce como cópia (FORA_DO_ENVIO_SEGURO, abaixo).
  { tabela: 'equipamento', cursor: 'updated_at', filtro: "tipo in ('impressora','pdv','salao','ponto_baixa','kds','estacao_impressao','tela_senhas')" },
  { tabela: 'delivery_config', cursor: 'updated_at' },
  { tabela: 'etiqueta_template', cursor: 'updated_at' },
  { tabela: 'opcao', cursor: 'updated_at' },
  { tabela: 'complemento', cursor: 'updated_at' },
  { tabela: 'complemento_item', cursor: 'updated_at' },
  { tabela: 'produto_complemento', cursor: 'updated_at' },
  { tabela: 'complemento_grupo', cursor: 'updated_at' },
  { tabela: 'complemento_opcao', cursor: 'updated_at' },
  // ── PARIDADE (mig 272/273) — o que a loja produz e nunca subia ───────────────────────
  // Espelha a mesma ordem do sync-config da nuvem (pai antes do filho). Config e cadastro
  // primeiro; os documentos que dependem de comanda/caixa ficam lá embaixo.
  { tabela: 'produto_sugestao', cursor: 'created_at' },
  { tabela: 'produto_faixa_preco', cursor: 'created_at' },
  { tabela: 'produto_destino_producao', cursor: 'created_at' },
  { tabela: 'setor_destino_producao', cursor: 'created_at' },
  { tabela: 'complemento_destino_producao', cursor: 'created_at' },
  { tabela: 'opcao_destino_producao', cursor: 'created_at' },
  { tabela: 'entitlement', cursor: 'updated_at' },
  { tabela: 'janela_pico', cursor: 'updated_at' },
  { tabela: 'contador', cursor: 'updated_at' },
  { tabela: 'categoria_item', cursor: 'updated_at' },
  { tabela: 'forma_pagamento', cursor: 'updated_at' },
  { tabela: 'kds_cor_config', cursor: 'updated_at' },
  // O mapa que o painel mandou para cada KDS (mig 338): marcado aqui, sobe. Depois de equipamento (FK).
  { tabela: 'kds_tela_ajuste', cursor: 'updated_at' },
  // A pausa dos pedidos por canal (mig 392): pausada no painel daqui, sobe — o cardápio online e o atendente estão na nuvem.
  { tabela: 'pausa_canal', cursor: 'updated_at' },
  // Os dias especiais do horário da loja (mig 512): cadastrados no painel daqui, sobem — o cardápio online e o atendente
  // estão na nuvem.
  { tabela: 'horario_especial', cursor: 'updated_at' },
  { tabela: 'tef_config', cursor: 'updated_at' },
  { tabela: 'mesa', cursor: 'updated_at' },
  { tabela: 'documento_controlado', cursor: 'updated_at' },
  { tabela: 'ciencia', cursor: 'created_at' },
  { tabela: 'checklist', cursor: 'updated_at' },
  { tabela: 'checklist_item', cursor: 'updated_at' },
  { tabela: 'pop', cursor: 'updated_at' },
  { tabela: 'tarefa_def', cursor: 'updated_at' },
  { tabela: 'tarefa_instancia', cursor: 'updated_at' }, // id da chave de negócio (mig 277)
  { tabela: 'escala_alocacao', cursor: 'updated_at' },
  { tabela: 'guia', cursor: 'updated_at' },
  { tabela: 'guia_passo', cursor: 'created_at' },
  { tabela: 'comunicado', cursor: 'updated_at' },
  { tabela: 'comunicado_leitura', cursor: 'created_at' },
  { tabela: 'clima_pesquisa', cursor: 'updated_at' },
  { tabela: 'clima_resposta', cursor: 'created_at' },
  { tabela: 'clima_participacao', cursor: 'created_at' },
  { tabela: 'escala_regra', cursor: 'updated_at' },
  { tabela: 'dia_especial', cursor: 'updated_at' },
  { tabela: 'vistoria', cursor: 'updated_at' },
  { tabela: 'ocorrencia', cursor: 'updated_at' },
  { tabela: 'pedido_manutencao', cursor: 'updated_at' },
  // As medidas da cozinha (mig 622): anotadas aqui, com ou sem internet, sobem com a hora delas; o id vem de quem anotou.
  { tabela: 'aparelho', cursor: 'updated_at' },
  { tabela: 'cozinha_config', cursor: 'updated_at' },
  { tabela: 'cozinha_rotina', cursor: 'updated_at' },
  { tabela: 'cozinha_esfriamento', cursor: 'updated_at' },
  { tabela: 'cozinha_medida', cursor: 'updated_at' },
  { tabela: 'cozinha_decisao', cursor: 'updated_at' },
  { tabela: 'cozinha_oleo', cursor: 'updated_at' },
  { tabela: 'cozinha_amostra', cursor: 'updated_at' },
  // A manutenção preventiva (mig 627): o que foi feito aqui, com ou sem internet, sobe com a hora de quem anotou.
  { tabela: 'manutencao_config', cursor: 'updated_at' },
  { tabela: 'manutencao_servico', cursor: 'updated_at' },
  { tabela: 'manutencao_registro', cursor: 'updated_at' },
  { tabela: 'aparelho_parada', cursor: 'updated_at' },
  // A prova da entrada de cada destilado (mig 635): a chave da nota, as fotos, o lote e as duas pessoas, anotados aqui no recebimento.
  { tabela: 'destilado_entrada', cursor: 'updated_at' },
  // O que a loja respondeu no fim do dia e o alimento doado (mig 673), anotados aqui com ou sem internet.
  { tabela: 'lixo_resposta', cursor: 'updated_at' },
  { tabela: 'doacao_alimento', cursor: 'updated_at' },
  { tabela: 'atendimento_chamado', cursor: 'atualizado_em' },
  // O "São dois pedidos" do pedido igual (mig 360): confirmado aqui, sobe; a linha tem o id pela chave do pedido.
  { tabela: 'pedido_repetido_ok', cursor: 'updated_at' },
  // Quem pede para retirar e não busca (mig 629): o pedido cancelado aqui com esse motivo e o "Liberar"/"Bloquear" dado aqui
  // sobem; os ids são o do pedido e a chave do cliente, os mesmos dos dois lados.
  { tabela: 'retirada_nao_buscada', cursor: 'updated_at' },
  { tabela: 'retirada_cliente', cursor: 'updated_at' },
  // O histórico do pedido alterado (mig 362): alterado aqui, sobe; o id vem de quem pediu a alteração.
  { tabela: 'pedido_alteracao', cursor: 'updated_at' },
  // A trava do pedido em alteração (mig 517): o "Liberar o pedido" dado aqui sobe (a nuvem descarta a mudança e avisa o
  // cliente); o id é o da mudança do robô.
  { tabela: 'pedido_trava', cursor: 'updated_at' },
  // Os avisos do KDS mostrados aqui e o "Ciente" dado aqui (mig 412): sobem para o histórico da nuvem.
  { tabela: 'alerta_kds', cursor: 'updated_at' },
  { tabela: 'alerta_estoque', cursor: 'atualizado_em' },
  { tabela: 'cupom_uso', cursor: 'created_at' }, // o estorno feito aqui precisa voltar o uso
  // Dinheiro do cliente (mig 274). O SALDO não sobe: é recalculado do extrato por gatilho
  // dos dois lados — número sincronizado por última-escrita faria um crédito apagar o outro.
  { tabela: 'cashback_plano', cursor: 'atualizado_em' },
  { tabela: 'cashback_produto_valor', cursor: 'criado_em' },
  { tabela: 'cashback_movimento', cursor: 'criado_em' },
  { tabela: 'cashback_vale', cursor: 'atualizado_em' },
  { tabela: 'fidelidade_plano', cursor: 'atualizado_em' },
  { tabela: 'fidelidade_ponto', cursor: 'atualizado_em' },
  { tabela: 'fidelidade_resgate', cursor: 'atualizado_em' },
  { tabela: 'fidelidade_ajuste', cursor: 'criado_em' },
  // Cadastros bidirecionais (LWW): compra/recebimento no edge cria/edita fornecedor
  // e insumo localmente — precisam SUBIR (fornecedor antes de item_estoque por FK).
  { tabela: 'fornecedor', cursor: 'updated_at' },
  { tabela: 'item_estoque', cursor: 'updated_at' },
  // Custo médio/mínimo POR LOJA (mig 257): o recebimento e a produção daqui ponderam o
  // custo da loja. Depois de item_estoque (FK).
  { tabela: 'item_estoque_unidade', cursor: 'updated_at' },
  // Filhas do insumo (mig 272): fornecedores do item e conversão de unidade de compra.
  { tabela: 'item_fornecedor', cursor: 'created_at' },
  { tabela: 'item_conversao', cursor: 'created_at' },
  // DOCUMENTOS DE ESTOQUE (mig 243): nascem AQUI (Recebimento/Contagem/Compras/
  // Desperdício rodam no edge) e nunca subiam — a nuvem via o movimento de estoque mas
  // não a nota, a contagem nem a perda que o originou; e a CONTA A PAGAR criada pelo
  // recebimento não chegava ao Financeiro. Depois de fornecedor/item_estoque por FK,
  // e pai antes de filho dentro do bloco.
  { tabela: 'recebimento', cursor: 'updated_at' },
  { tabela: 'recebimento_item', cursor: 'updated_at' },
  { tabela: 'lote', cursor: 'updated_at' },
  { tabela: 'desperdicio', cursor: 'updated_at' },
  // Etiqueta de validade (mig 245): depois de desperdicio — a vencida vira perda.
  { tabela: 'etiqueta_validade', cursor: 'updated_at' },
  { tabela: 'contagem_lista', cursor: 'updated_at' },
  { tabela: 'contagem_lista_item', cursor: 'updated_at' },
  { tabela: 'contagem_execucao', cursor: 'updated_at' },
  { tabela: 'contagem_item', cursor: 'updated_at' },
  { tabela: 'compra_lista', cursor: 'updated_at' },
  { tabela: 'compra_item', cursor: 'updated_at' },
  { tabela: 'titulo_financeiro', cursor: 'updated_at' },
  // Cliente do cardápio/CRM (bidirecional): cliente identificado no balcão sobe.
  // ANTES de pedido_externo (FK na nuvem: pedido_externo.cliente_id → cliente.id).
  // Cursor = atualizado_em (a tabela não tem updated_at).
  { tabela: 'cliente', cursor: 'atualizado_em' },
  { tabela: 'cliente_endereco', cursor: 'atualizado_em' }, // endereço salvo do cliente (mig 276)
  { tabela: 'cardapio_bairro', cursor: 'atualizado_em' }, // frete por bairro (mig 276)
  { tabela: 'cardapio_area_entrega', cursor: 'atualizado_em' }, // área desenhada no mapa (mig 425)
  { tabela: 'caixa_sessao', cursor: 'updated_at' },
  { tabela: 'comanda', cursor: 'updated_at' },
  { tabela: 'comanda_item', cursor: 'updated_at' },
  // Complementos do item (mig 262): nunca subiam. Depois de comanda_item (FK).
  { tabela: 'comanda_item_complemento', cursor: 'created_at' },
  // PARIDADE (mig 272): documentos que dependem da comanda/caixa.
  { tabela: 'comanda_pagamento', cursor: 'created_at' },
  { tabela: 'acerto_subpdv', cursor: 'updated_at' },
  { tabela: 'nota_fiscal', cursor: 'updated_at' }, // NFC-e emitida no PDV local
  // Inutilização de numeração (mig 282): é comprovante fiscal, guarda de 5 anos, e é o que
  // prova ao Fisco que o buraco na sequência foi regularizado. Sobe junto com a nota.
  { tabela: 'fiscal_inutilizacao', cursor: 'updated_at' },
  // Eventos da NFC-e (mig 284): o cancelamento por substituição é comprovante fiscal e
  // precisa subir junto com a nota que ele cancela.
  { tabela: 'fiscal_evento', cursor: 'updated_at' },
  { tabela: 'ordem_producao', cursor: 'updated_at' },
  { tabela: 'producao_pedido', cursor: 'updated_at' },
  { tabela: 'producao_pedido_item', cursor: 'updated_at' },
  { tabela: 'pedido_externo', cursor: 'updated_at' },
  // Pagamento dividido (mig 230/262): nunca subia. Depois do pedido (FK).
  { tabela: 'pedido_externo_pagamento', cursor: 'created_at' },
  { tabela: 'movimento_estoque', cursor: 'created_at' },
  // De qual lote saiu cada baixa (mig 248) — append-only, acompanha o ledger.
  { tabela: 'movimento_lote', cursor: 'created_at' },
  { tabela: 'ponto_marcacao', cursor: 'created_at' },
  { tabela: 'ponto_ajuste', cursor: 'created_at' }, // depois da marcação que ele ajusta (FK)
  { tabela: 'pagamento_tef', cursor: 'atualizado_em' },
  // Pelo `updated_at` (mig 413): o "Cobrar e entregar" aponta o lançamento da venda para o caixa de quem recebeu, e o
  // pedido alterado muda o valor — pela data de criação a mudança nunca subia. Banco sem a coluna (mig 413 ainda não
  // entrou) cai no envio por id, como toda tabela sem a coluna do cursor.
  { tabela: 'lancamento_caixa', cursor: 'updated_at' },
  { tabela: 'audit_log', cursor: 'created_at' },
  // Exclusões físicas feitas aqui (mig 262). POR ÚLTIMO: chegam à nuvem depois das linhas.
  { tabela: 'sync_exclusao', cursor: 'created_at' },
];

// Tabelas do SNAPSHOT (espelha TABELAS_RESTORE do backend) + a coluna de cursor de cada.
// Ao FIM do restore posicionamos o pull_cursores destas com a marca-d'água REAL do banco
// local — assim o ciclo seguinte NÃO re-baixa os 60 dias que o snapshot já trouxe (o
// -Limpar zera o cursor p/ 1970 → crawl de dezenas de ciclos até "hoje"). SÓ estas 9: o
// catálogo/controle fica de FORA (não vem no snapshot) e segue baixando pelo PISO global
// (pull_cursor=1970), por isso NUNCA mexemos no pull_cursor global aqui.
const SNAPSHOT_TABELAS = [
  ['cliente', 'atualizado_em'],
  ['caixa_sessao', 'updated_at'],
  ['comanda', 'updated_at'],
  ['comanda_item', 'updated_at'],
  ['comanda_item_complemento', 'created_at'],
  ['comanda_pagamento', 'created_at'],
  ['producao_pedido', 'updated_at'],
  ['producao_pedido_item', 'updated_at'],
  ['pedido_externo', 'updated_at'],
  ['pedido_externo_pagamento', 'created_at'],
  ['lancamento_caixa', 'created_at'],
  ['movimento_estoque', 'created_at'],
];
// A coluna do cursor de RECEBIMENTO de cada tabela do snapshot e a do ENVIO (a do PUSH_TABLES — pode ser outra: o
// lancamento_caixa baixa por created_at e sobe por updated_at). EDGE-R1-32.
const CURSOR_DO_RECEBIMENTO = new Map(SNAPSHOT_TABELAS);
const COLUNA_DO_ENVIO = new Map(PUSH_TABLES.map((t) => [t.tabela, t.cursor]));

// TIMEOUTS: sem isto, uma conexão/consulta ao Postgres local congestionado ou com
// lock preso PENDURA o daemon PARA SEMPRE (ele empaca na 1ª query — ensureState — e
// nunca chega a "sync ok"; o serviço fica reiniciando). Com timeout, a query lança,
// a blindagem cataloga e o próximo tick tenta de novo — nunca mais pendura.
const pool = new pg.Pool({
  connectionString: EDGE_DB,
  connectionTimeoutMillis: 15000, // desiste de CONECTAR após 15s (banco não pronto)
  query_timeout: 30000,           // desiste de uma QUERY após 30s (lock preso)
  statement_timeout: 30000,       // idem, no lado do servidor
  idleTimeoutMillis: 30000,
  // Toda conexão do daemon nasce marcada como "aplicação de sync" (mig 259) — parâmetro de
  // ABERTURA da conexão. Antes era um `c.query(set_config...)` no evento 'connect' sem esperar,
  // e o pool já entregava a mesma conexão para outra consulta: o pg avisa "Calling client.query()
  // when the client is already executing a query" (será erro no pg@9) — reproduzido set/2026.
  options: '-c regem.sync=on',
});
// Resiliencia (auditoria ago/2026): o Postgres reiniciado (57P01, a cada install/
// update) emite 'error' na conexao OCIOSA do pool -> SEM handler o Node derruba o
// daemon. So logamos; o pg descarta a conexao morta e reabre na proxima query.
pool.on('error', (e) => console.error(`[sync] pool: conexao ociosa caiu (${e?.code ?? e?.message}) - descartada, segue no ar`));
// Toda conexão do daemon é "aplicação de sync" (mig 259): o gatilho de updated_at mantém o
// carimbo que veio da nuvem. Sem isto ele trocava pela hora local, a linha voltava à nuvem
// como mais nova e ficava indo e voltando a cada ciclo (e podia vencer uma edição real).
// O daemon não faz edição de negócio — só aplica o que veio e grava sync_state/fila de
// impressão, que não têm esse gatilho.
// (a marca `regem.sync=on` vai na abertura da conexão — ver `options` do pool acima)
const colCache = new Map();
// Reconciliação pós-atualização (ver sync-reconciliacao.mjs): colunas/tabelas que a nuvem
// mandou enquanto este servidor ainda não as tinha.
const recon = criarReconciliacao({
  query: (sql, params) => pool.query(sql, params),
  getState: (k, d) => getState(k, d),
  setState: (k, v) => setState(k, v),
  colunas: (t) => colunas(t),
});

function req(k) {
  const v = process.env[k];
  if (!v) {
    console.error(`Falta a env ${k}`);
    process.exit(1);
  }
  return v;
}
const q = (id) => '"' + String(id).replace(/"/g, '') + '"';
const coerce = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);

async function colunas(tabela) {
  if (colCache.has(tabela)) return colCache.get(tabela);
  const r = await pool.query(
    `select column_name from information_schema.columns where table_schema='public' and table_name=$1`,
    [tabela],
  );
  const set = new Set(r.rows.map((x) => x.column_name));
  colCache.set(tabela, set);
  return set;
}

// DES-R1-04 (auditoria de desempenho, rodada 1, 05/12/2026): as linhas pelos ids comparando a coluna no tipo dela — o `id`
// convertido em texto lia a tabela inteira a cada lote (`sync-consultas.mjs`). O tipo do `id` se lê uma vez por tabela; sem a
// tabela (ou a coluna), o caminho pelo texto, e lê de novo na próxima vez. Quem está numa transação (a fotografia do insumo)
// resolve o tipo ANTES de abri-la (V136).
const tipoDoIdCache = new Map();
async function tipoDoId(tabela) {
  if (tipoDoIdCache.has(tabela)) return tipoDoIdCache.get(tabela);
  const tipo = (await pool.query(SQL_TIPO_DO_ID, [tabela])).rows[0]?.udt_name ?? null;
  if (tipo) tipoDoIdCache.set(tabela, tipo);
  return tipo;
}
async function linhasPorId(exec, tabela, tipo, ids) {
  const c = consultaDasLinhasPorId(tabela, tipo, ids);
  return (await exec.query(c.texto, c.valores)).rows;
}

async function ensureState() {
  await pool.query(
    `create table if not exists sync_state (chave text primary key, valor text)`,
  );
  await pool.query(SQL_BANCO_DESDE);
}
async function getState(k, d) {
  const r = await pool.query('select valor from sync_state where chave=$1', [k]);
  return r.rows[0]?.valor ?? d;
}
async function setState(k, v) {
  await pool.query(
    `insert into sync_state(chave,valor) values($1,$2)
     on conflict(chave) do update set valor=$2`,
    [k, v],
  );
}

// Estados TERMINAIS que o pull NUNCA deve reverter por uma linha mais velha da
// nuvem (exceção do LWW — prioridade LOCAL): uma comanda fechada/cancelada no
// edge não volta pra 'aberta' por um delta atrasado/materialização tardia da nuvem.
// O cartão do KDS também (auditoria do KDS, 20/10/2026): entregue ou cancelado não volta à fila.
// E o caso da central de atendimento (mig 350): resolvido aqui não reabre por uma cópia da nuvem ainda aberta (o robô somou
// uma mensagem lá antes de o resolvido subir). Na nuvem, o resolvido que sobe daqui vence (sync.service, `resolvidoVence`).
// E a ORDEM DE PRODUÇÃO encerrada (ERR-075, V60): concluída aqui sem internet — com a entrada no estoque —, não volta a
// "pendência crítica" pela rotina da nuvem que marcou a cópia dela depois. As encerradas são as de
// `OrdemProducaoService.ENCERRADAS` (o ordem-encerrada.spec confere). Entre duas encerradas, a data.
// E o CAIXA FECHADO (FIN-R2-28, auditoria do Financeiro, 29/11/2026): fechado aqui sem internet, não volta a "aberto" por uma
// cópia da nuvem com a data mais nova (lá a sessão ainda aberta recebeu um carimbo depois) — a gaveta conferida reabria e a
// data do fechamento sumia. Na nuvem, o fechado que sobe daqui vence (sync.service, `fechadoDoCaixaVence`).
const ESTADOS_TERMINAIS = { comanda: ['fechada', 'cancelada'], producao_pedido: ['entregue', 'cancelado'], atendimento_chamado: ['resolvido'], ordem_producao: ['concluida_total', 'concluida_parcial', 'nao_concluida', 'cancelada'], caixa_sessao: ['fechada'] };

// Quando a linha da nuvem sobrescreve a local (pull e restore, linha a linha e em lote):
//  • LWW: só se a da nuvem for ESTRITAMENTE mais nova (updated_at);
//  • estado terminal local (comanda fechada/cancelada, cartão entregue/cancelado) não reabre; e o
//    cartão CANCELADO vence o entregue: o canal cancelou enquanto a cozinha batia "entregue" — a venda
//    foi desfeita, e o cartão diz isso (o mesmo vale no push: sync.service, `naoReabreCartao`);
//  • REVOGAÇÃO é absorvente (ERR-235): equipamento revogado na nuvem entra aqui mesmo que a cópia
//    local pareça mais nova — o terminal em uso renova o updated_at local a cada requisição, e o
//    LWW sozinho deixava a revogação sem descer (e a loja a devolvia "ativa" para a nuvem).
//    E o contrário: equipamento revogado aqui não volta a ativo por uma cópia antiga — só por um
//    pareamento novo depois da revogação ("Trocar máquina" gera código; o PC pareia de novo);
//  • ESTADO FINAL DO PEDIDO DE CANAL e CARTÃO CANCELADO vencem pela PRECEDÊNCIA, não pela data (auditoria do KDS,
//    11/11/2026, O3 e O14) — ver os blocos abaixo; a mesma regra no push (sync.service, `finalDoPedido*` e
//    `canceladoDoCartaoVence`).
function condicaoSobrescrever(tabela, cols) {
  const cond = [];
  // Quantas passagens por estação o cartão tem (`producao_pedido.estacoes`, mig 334) — vazio ou torto conta zero. Aqui dentro
  // porque a função é avaliada sozinha pelos testes.
  const nPassagens = (expr) => `jsonb_array_length(case when jsonb_typeof(${expr}) = 'array' then ${expr} else '[]'::jsonb end)`;
  // `a` está numa etapa MAIS ADIANTADA que `b` na MESMA estação — as mesmas passagens e o mesmo destino, as duas em andamento
  // (KDS-R4-02). Aqui dentro pelo mesmo motivo do `nPassagens`. O MESMO texto no envio (sync.service).
  const etapaNaMesmaEstacao = (a, b) => {
    const etapa = (t) => `(case ${t}.status when 'recebido' then 1 when 'preparo' then 2 when 'pronto' then 3 else 0 end)`;
    return (
      `${a}.status in ('recebido','preparo','pronto') and ${b}.status in ('recebido','preparo','pronto')` +
      ` and ${nPassagens(`${a}.estacoes`)} = ${nPassagens(`${b}.estacoes`)}` +
      ` and ${a}.destino_equipamento_id is not distinct from ${b}.destino_equipamento_id and ${etapa(a)} > ${etapa(b)}`
    );
  };
  // O PRODUTO TIRADO DE VENDA: a linha da pausa por loja com ESTE motivo é uma trava que nasce e morre só na nuvem, com o PIN. O MESMO
  // texto do `MOTIVO_FORA_DE_VENDA` (`src/common/fora-de-venda.ts`; o `common/fora-de-venda.spec.ts` confere os dois). Aqui dentro pelo
  // mesmo motivo do `nPassagens`.
  const foraDeVenda = (t) => `(${t}.pausado and ${t}.deleted_at is null and coalesce(${t}.motivo, '') = 'Tirado de venda: volta com o PIN')`;
  const revogacao = tabela === 'equipamento' && cols.has('revogado_em');
  // CADASTRO DA LOJA (fase 3B): o que a NUVEM excluiu (`deleted_at`) ou bloqueou/desligou (colaborador) vale AQUI mesmo
  // com a cópia local "mais nova" — a loja pode ter mexido na pessoa antes de o bloqueio descer. A nuvem recusa a cópia
  // da loja (travas do push); sem isto, a pessoa seguiria ativa neste servidor para sempre. Mesma lista do
  // `TABELAS_CADASTRO_DA_LOJA` do sync-config (o cadastro-sobe-com-travas.spec confere); fica aqui dentro porque a
  // função é avaliada sozinha pelos testes.
  const cadastro = [
    'unidade', 'setor', 'funcao', 'perfil_acesso', 'colaborador', 'turno', 'etiqueta', 'kds_alerta_config',
    'ficha_tecnica', 'tipo_ocorrencia', 'funcao_setor', 'colaborador_funcao', 'ficha_ingrediente', 'produto_variacao',
    'produto_combo_item',
  ].includes(tabela);
  if (cols.has('updated_at')) {
    const maisNova = `${q(tabela)}.updated_at < excluded.updated_at`;
    const vence = [maisNova];
    if (revogacao) vence.push(`(excluded.revogado_em is not null and ${q(tabela)}.revogado_em is null)`);
    if (cadastro && cols.has('deleted_at')) vence.push(`(excluded.deleted_at is not null and ${q(tabela)}.deleted_at is null)`);
    if (cadastro && tabela === 'colaborador' && cols.has('status'))
      vence.push(`(excluded.status <> 'ativo' and ${q(tabela)}.status = 'ativo')`);
    // A VENDA CANCELADA É FINAL (mig 626, 26/12/2026): vence a "fechada" daqui mesmo mais velha — o pedido de cancelamento
    // gravado aqui segundos depois de a nuvem cancelar deixava a venda "fechada" nesta loja para sempre. Mesma regra no envio
    // (sync.service, `vendaCanceladaVence`).
    if (tabela === 'comanda' && cols.has('status')) vence.push(`(excluded.status = 'cancelada' and ${q(tabela)}.status <> 'cancelada')`);
    // PEDIDO DE CANAL — PRECEDÊNCIA DOS ESTADOS FINAIS: concluido > cancelado > os demais (auditoria do KDS, 11/11/2026,
    // O3). O canal cancela NA NUVEM (ainda sem venda lá) e este servidor, que ainda não recebeu o cancelamento, aceita
    // segundos depois: a cópia daqui fica "confirmado", com venda e cartão na cozinha e a data MAIS NOVA. Pela data o
    // cancelamento não descia nunca — a cozinha fazia um pedido cancelado e a venda ficava de pé. Agora o 'cancelado' da
    // nuvem entra mesmo mais velho (menos sobre o 'concluido', que vence o cancelamento — o `refletirStatusExterno` da
    // nuvem já ignora o cancelamento de pedido concluído), e o 'concluido' da nuvem entra mesmo mais velho sobre o
    // 'cancelado' daqui. Quem desfaz a venda e o cartão daqui é o `EdgePedidosProcessor` (desfazerCanceladosQueDesceram).
    // O 'concluido' vence também o 'entregue' (ERR-2110): a nuvem grava "entregue" quando o canal dá a entrega por terminada, e a
    // finalização feita aqui no mesmo instante não se perde pela data. Mesma regra no envio (sync.service, `finalDoPedidoVence`).
    if (tabela === 'pedido_externo' && cols.has('status')) {
      vence.push(`(excluded.status = 'cancelado' and ${q(tabela)}.status not in ('cancelado','concluido'))`);
      vence.push(`(excluded.status = 'concluido' and ${q(tabela)}.status in ('cancelado','entregue'))`);
    }
    // CARTÃO CANCELADO VENCE, MESMO MAIS VELHO (auditoria do KDS, 11/11/2026, O14; ERR-262): o canal cancelou e a venda
    // foi desfeita lá enquanto a cozinha daqui mexia no cartão (ou batia "entregue") — a data daqui fica mais nova e, só
    // pelo LWW, o cancelamento não descia. Cancelado vence entregue e vence a fila, nos dois lados.
    if (tabela === 'producao_pedido' && cols.has('status')) {
      vence.push(`(excluded.status = 'cancelado' and ${q(tabela)}.status <> 'cancelado')`);
    }
    // O CARTÃO NÃO VOLTA DE ESTAÇÃO (auditoria do KDS, rodada 2, KDS-R2-04): a Chapa terminou aqui sem internet e o cartão
    // passou à Montagem (uma passagem a mais em `estacoes`); a cópia da nuvem, ainda na Chapa e com o relógio à frente,
    // descia pela data e apagava a passagem. As passagens só crescem (o avanço só anda para a frente): a cópia com MAIS
    // passagens vence, mesmo mais velha. Mesma regra no envio (sync.service, `estacaoAdianteVence`).
    if (tabela === 'producao_pedido' && cols.has('status') && cols.has('estacoes')) {
      vence.push(`(${nPassagens('excluded.estacoes')} > ${nPassagens(`${q(tabela)}.estacoes`)} and ${q(tabela)}.status not in ('entregue','cancelado'))`);
      // EMPATE TOTAL (KDS-R2-04): o mesmo número de passagens e a mesma data, com o conteúdo diferente — pela data nenhuma
      // cópia vencia e as pontas ficavam diferentes para sempre. O MESMO desempate do envio (sync.service, `ordemDoCartao`):
      // a situação mais adiantada; depois, o maior resumo (situação, estação, passagens) — sem data (o texto dela depende do
      // fuso da sessão).
      if (cols.has('destino_equipamento_id')) {
        const ordemDoCartao = (t) =>
          `(case ${t}.status when 'recebido' then 1 when 'preparo' then 2 when 'pronto' then 3 when 'entregue' then 4 when 'cancelado' then 5 else 0 end, md5(concat_ws('|', ${t}.status, ${t}.destino_equipamento_id::text, ${t}.estacoes::text)))`;
        vence.push(
          `(excluded.updated_at = ${q(tabela)}.updated_at and ${nPassagens('excluded.estacoes')} = ${nPassagens(`${q(tabela)}.estacoes`)} and ${ordemDoCartao('excluded')} > ${ordemDoCartao(q(tabela))})`,
        );
        // NA MESMA ESTAÇÃO, A ETAPA SÓ ANDA (auditoria do KDS, rodada 4 — KDS-R4-02): a Chapa daqui deu o Visto e iniciou o preparo;
        // a cópia da nuvem, ainda "recebido", ganhou um Visto depois (a data dela ficou mais nova) e descia pela data — o cartão
        // voltava de "em preparo" para "recebido" nas duas pontas. Com as MESMAS passagens e a MESMA estação, a etapa mais
        // adiantada (recebido < em preparo < pronto) vence mesmo mais velha; a menos adiantada não desfaz a daqui (abaixo). O
        // Visto, a alteração e o começo do preparo se mesclam à parte (`mescla-do-kds.mjs`). O MESMO texto no envio
        // (sync.service, `etapaAdianteVence`).
        vence.push(`(${etapaNaMesmaEstacao('excluded', q(tabela))})`);
      }
    }
    // O ITEM TIRADO DO PEDIDO NÃO VOLTA À PRODUÇÃO (KDS-R1-03): o "removido" da nuvem vence mesmo mais velho. Nenhum caminho
    // tira um item de "removido". Mesma regra no envio (sync.service, `removidoVence`).
    if (tabela === 'producao_pedido_item' && cols.has('status')) {
      vence.push(`(excluded.status = 'removido' and ${q(tabela)}.status <> 'removido')`);
    }
    // O FIM DA TRAVA DO PEDIDO VENCE, MESMO MAIS VELHO (mig 517): o cliente confirmou, desistiu ou a trava venceu na nuvem
    // — desce mesmo com a data daqui mais nova (a trava ativa daqui não segura o pedido depois do fim).
    if (tabela === 'pedido_trava' && cols.has('situacao')) {
      vence.push(`(excluded.situacao <> 'ativa' and ${q(tabela)}.situacao = 'ativa')`);
    }
    // O TIRADO DE VENDA E A VOLTA DELE VÊM DA NUVEM, SEM OLHAR A DATA: o recálculo do estoque daqui pode ter mexido na linha depois de a
    // nuvem travar, e o "voltar a vender" de lá vale mesmo com a cópia daqui mais nova. Mesma regra no envio (sync.service).
    if (tabela === 'produto_pausa_estoque' && cols.has('motivo')) {
      vence.push(foraDeVenda('excluded'), foraDeVenda(q(tabela)));
    }
    // O "CIENTE" DO AVISO DO KDS VENCE, MESMO MAIS VELHO (mig 412): dado na nuvem, desce mesmo com a data daqui mais nova.
    if (tabela === 'alerta_kds' && cols.has('ciente_em')) {
      vence.push(`(excluded.ciente_em is not null and ${q(tabela)}.ciente_em is null)`);
    }
    // A ORDEM DE PRODUÇÃO ENCERRADA NA NUVEM ENTRA, MESMO MAIS VELHA (ERR-075, V60), sobre a daqui ainda aberta — a rotina
    // daqui pode ter marcado "pendência crítica" depois. Mesma regra no envio (sync.service, `encerradaVence`).
    if (tabela === 'ordem_producao' && cols.has('status')) {
      const lst = ESTADOS_TERMINAIS.ordem_producao.map((s) => `'${s}'`).join(',');
      vence.push(`(excluded.status in (${lst}) and ${q(tabela)}.status not in (${lst}))`);
    }
    // O CAIXA FECHADO NA NUVEM ENTRA, MESMO MAIS VELHO (FIN-R2-28), sobre o daqui ainda aberto. Entre dois fechados, a data.
    if (tabela === 'caixa_sessao' && cols.has('status')) {
      vence.push(`(excluded.status = 'fechada' and ${q(tabela)}.status <> 'fechada')`);
      // DOIS FECHADOS COM A MESMA DATA (FIN-R3-12): pela data nenhum vencia e loja e nuvem ficavam com contagens diferentes
      // para sempre. O MESMO desempate do envio (sync.service, `ordemDoFechamento`): o fechamento mais tarde vence; na mesma
      // hora, o maior resumo da contagem. A contagem que perde fica na auditoria daqui (gatilho da migration do FIN-R3-12).
      // Rodada 4: o resumo leva também o esperado e a diferença (no total e por forma) — com a mesma contagem e o esperado
      // diferente, os dois lados ficavam com diferenças distintas. O MESMO texto do envio.
      const ordemDoFechamento = (t) =>
        `(coalesce(${t}.fechada_em, '-infinity'::timestamptz), md5(concat_ws('|', ${t}.valor_informado::text, ${t}.valores_informados::text, ${t}.valor_esperado::text, ${t}.diferenca::text, ${t}.esperado_por_forma::text, ${t}.diferenca_por_forma::text, ${t}.obs, ${t}.fechada_por_id::text)))`;
      const doResumo = ['fechada_em', 'valor_informado', 'valores_informados', 'valor_esperado', 'diferenca', 'esperado_por_forma', 'diferenca_por_forma', 'obs', 'fechada_por_id'];
      if (doResumo.every((c) => cols.has(c)))
        vence.push(
          `(excluded.status = 'fechada' and ${q(tabela)}.status = 'fechada' and excluded.updated_at = ${q(tabela)}.updated_at and ${ordemDoFechamento('excluded')} > ${ordemDoFechamento(q(tabela))})`,
        );
    }
    cond.push(vence.length > 1 ? `(${vence.join(' or ')})` : maisNova);
  }
  if (revogacao && cols.has('pareamento_codigo') && cols.has('pareado_em')) {
    cond.push(
      `not (${q(tabela)}.revogado_em is not null and excluded.revogado_em is null` +
        ` and excluded.pareamento_codigo is null` +
        ` and (excluded.pareado_em is null or excluded.pareado_em <= ${q(tabela)}.revogado_em))`,
    );
  }
  // PEDIDO DE CANAL SÓ AVANÇA (`refletirStatusExterno`): o que a loja já tirou de "novo" (aceitou, cancelou) não volta a
  // "novo" por uma cópia da nuvem. Com o relógio daqui atrasado, o aceite sai com data ANTERIOR a uma versão da nuvem que
  // o pull ainda vai trazer (a conferência rápida grava sem andar o cursor — ERR-280): pela data a nuvem venceria, o
  // pedido voltaria a "novo, sem venda" e o `EdgePedidosProcessor` aceitaria de novo — venda em dobro. O cancelamento
  // desce (não é "novo"). Mesma regra no envio para a nuvem (sync.service, `naoVoltaANovo`).
  if (tabela === 'pedido_externo' && cols.has('status')) {
    cond.push(`not (${q(tabela)}.status <> 'novo' and excluded.status = 'novo')`);
    // E o estado final daqui não sai por uma cópia de precedência menor (auditoria do KDS, 11/11/2026, O3): o
    // 'cancelado' só por 'concluido'; o 'concluido' não por 'cancelado' nem por 'entregue' (ERR-2110: o "entregue" que a nuvem
    // grava pelo aviso do canal não desfaz a finalização daqui). O 'concluido' segue saindo para "em rota" ou
    // "pronto" pela data — é o `voltarPedido` (reabrir um concluído por engano), caminho legítimo.
    cond.push(`not (${q(tabela)}.status = 'cancelado' and excluded.status not in ('cancelado','concluido'))`);
    cond.push(`not (${q(tabela)}.status = 'concluido' and excluded.status in ('cancelado','entregue'))`);
  }
  // ALTERAÇÃO DO PEDIDO DECIDIDA AQUI NÃO VOLTA A "PEDIDA" (mig 362): quem decide (aplicada | recusada) é este servidor; a
  // cópia "pedida" da nuvem — mais nova pela data com o relógio daqui atrasado — faria o EdgeAlteracoesProcessor aplicar
  // DE NOVO (item em dobro). Mesma regra no envio para a nuvem (sync.service, `naoVoltaAPedida` e `decisaoVence`).
  if (tabela === 'pedido_alteracao' && cols.has('situacao')) {
    cond.push(`not (${q(tabela)}.situacao <> 'pedida' and excluded.situacao = 'pedida')`);
  }
  // A TRAVA DO PEDIDO ENCERRADA AQUI NÃO VOLTA A "ATIVA" (mig 517): o "Liberar o pedido" dado aqui com o relógio atrasado
  // sai com data ANTERIOR à da trava que a nuvem criou — pela data, a cópia "ativa" da nuvem voltaria e o pedido ficaria
  // preso de novo. Mesma regra no envio para a nuvem (sync.service, `travaNaoReabre`).
  if (tabela === 'pedido_trava' && cols.has('situacao')) {
    cond.push(`not (${q(tabela)}.situacao <> 'ativa' and excluded.situacao = 'ativa')`);
  }
  // E o "Ciente" dado AQUI não se desfaz por uma cópia sem ele (mig 412). Mesma regra no envio (sync.service).
  if (tabela === 'alerta_kds' && cols.has('ciente_em')) {
    cond.push(`not (${q(tabela)}.ciente_em is not null and excluded.ciente_em is null)`);
  }
  // A passagem dada AQUI não se desfaz por uma cópia da nuvem com MENOS passagens (KDS-R2-04), a não ser que ela traga o
  // estado final (entregue/cancelado, regra própria abaixo). Mesma regra no envio (sync.service, `naoVoltaEstacao`).
  if (tabela === 'producao_pedido' && cols.has('status') && cols.has('estacoes')) {
    cond.push(`not (${nPassagens(`${q(tabela)}.estacoes`)} > ${nPassagens('excluded.estacoes')} and excluded.status not in ('entregue','cancelado'))`);
    // E a etapa dada AQUI na mesma estação não volta por uma cópia menos adiantada (KDS-R4-02). Mesma regra no envio
    // (sync.service, `naoVoltaEtapa`).
    if (cols.has('destino_equipamento_id')) cond.push(`not (${etapaNaMesmaEstacao(q(tabela), 'excluded')})`);
  }
  // E o item que a loja tirou ("removido") não volta por uma cópia da nuvem sem a remoção (KDS-R1-03).
  if (tabela === 'producao_pedido_item' && cols.has('status')) {
    cond.push(`not (${q(tabela)}.status = 'removido' and excluded.status <> 'removido')`);
  }
  const terminais = ESTADOS_TERMINAIS[tabela];
  if (terminais && cols.has('status')) {
    const lst = terminais.map((s) => `'${s}'`).join(',');
    cond.push(`not (${q(tabela)}.status in (${lst}) and excluded.status not in (${lst}))`);
    if (tabela === 'producao_pedido') cond.push(`not (${q(tabela)}.status = 'cancelado' and excluded.status <> 'cancelado')`);
    // A venda cancelada aqui não volta a "fechada" por um pedido de cancelamento feito na nuvem antes de a cancelada subir.
    if (tabela === 'comanda') cond.push(`not (${q(tabela)}.status = 'cancelada' and excluded.status <> 'cancelada')`);
  }
  return cond.length ? ` where ${cond.join(' and ')}` : '';
}

// O valor de cada coluna quando a linha da nuvem sobrescreve a daqui (pull e restore). Em geral, o da nuvem. A exceção:
// O VÍNCULO DO PEDIDO COM A VENDA DAQUI não se apaga (auditoria do KDS, 11/11/2026, O3). O canal cancela na nuvem antes
// de o aceite daqui subir: a cópia cancelada da nuvem vem com `comanda_id` vazio (lá a venda nunca existiu) e, copiada
// por cima, soltava a venda e o cartão daqui do pedido — ninguém mais os achava para desfazer. Nenhum caminho do app
// esvazia o `comanda_id` de um pedido (a reserva do aceite só volta com ele vazio): vazio na nuvem = "lá não sei", não
// "desfiz o vínculo".
function valorDaNuvem(tabela, k, cols) {
  if (tabela === 'pedido_externo' && k === 'comanda_id') return `coalesce(excluded.${q(k)}, ${q(tabela)}.${q(k)})`;
  // O Visto do cartão e o "Ciente" do aviso se mesclam coluna a coluna (KDS-R1-18/R1-28, `mescla-do-kds.mjs`). `cols` = as
  // colunas daqui: o recibo do Visto por evento (mig 536, KDS-R1-02) e o tempo da alteração entram só se a tabela os tem.
  return valorMescladoDoKds(tabela, k, cols) ?? `excluded.${q(k)}`;
}

// O cartão que a mescla deixou sem nenhum item vivo é cancelado na MESMA transação (KDS-R4-03, `sqlCancelarCartoesSemItens`):
// os cartões dos itens (ou os cartões) que acabaram de chegar. A fila do KDS daqui relê a cada 30 s.
async function cancelarCartoesSemItens(tabela, rows, exec, cols) {
  if (tabela !== 'producao_pedido_item' && tabela !== 'producao_pedido') return;
  if (tabela === 'producao_pedido_item' && !cols.has('pedido_id')) return;
  const ids = rows.map((r) => (tabela === 'producao_pedido' ? r?.id : r?.pedido_id)).filter((x) => x != null);
  const cancelar = sqlCancelarCartoesSemItens(ids);
  if (!cancelar) return;
  const r = await exec.query(cancelar.text, cancelar.values);
  if (r?.rowCount) console.log(`Sync: ${r.rowCount} cartão(ões) do KDS sem item vivo depois da mescla — cancelado(s) (KDS-R4-03).`);
}

// exec = executor da query: `pool` no pull/restore normal; um CLIENT de transação no
// restore por snapshot (carga atômica com FK desligada). Default = pool (retrocompatível).
// condicaoExtra = mais uma condição (SQL constante deste arquivo, nunca do usuário) para sobrescrever a linha que já
// existe aqui — a conferência rápida dos pedidos só mexe no pedido que a loja ainda não tocou (ERR-280).
async function upsertLocal(tabela, row, exec = pool, condicaoExtra = null) {
  const cols = await colunas(tabela);
  const keys = Object.keys(row).filter((k) => cols.has(k));
  if (!keys.includes('id')) return;
  const setCols = keys.filter((k) => k !== 'id');
  const ph = keys.map((_, i) => `$${i + 1}`);
  const vals = keys.map((k) => coerce(row[k]));
  // Append puro (sem colunas mutáveis) → insere ou ignora.
  if (!setCols.length) {
    await exec.query(
      `insert into ${q(tabela)} (${keys.map(q).join(',')}) values (${ph.join(',')})
       on conflict (id) do nothing`,
      vals,
    );
    return;
  }
  const setSql = `do update set ${setCols.map((k) => `${q(k)}=${valorDaNuvem(tabela, k, cols)}`).join(',')}`;
  // LWW no PULL: só sobrescreve o local se a linha da nuvem for ESTRITAMENTE mais
  // nova (updated_at). Antes o update era incondicional → uma linha velha da nuvem
  // apagava um estado mais recente do edge (causa do dashboard/espelho inconsistente).
  // Exceções (estado terminal, revogação) em `condicaoSobrescrever`.
  const base = condicaoSobrescrever(tabela, cols);
  const whereSql = condicaoExtra ? (base ? `${base} and (${condicaoExtra})` : ` where ${condicaoExtra}`) : base;
  const r = await exec.query(
    `insert into ${q(tabela)} (${keys.map(q).join(',')}) values (${ph.join(',')})
     on conflict (id) ${setSql}${whereSql}`,
    vals,
  );
  // O custo médio da nuvem vale mesmo com a linha daqui mais nova (EST-R2-01, `custo-da-nuvem.mjs`).
  const custo = sqlCustoDaNuvem(tabela, [row]);
  if (custo) await exec.query(custo.text, custo.values);
  // O Visto e o "Ciente" da cópia mais velha da nuvem entram só nessas colunas (KDS-R1-18/R1-28, `mescla-do-kds.mjs`).
  const mescla = cols.has('visto_em') || cols.has('ciente_em') ? sqlMesclaDoKds(tabela, [row], cols) : null;
  if (mescla) await exec.query(mescla.text, mescla.values);
  await cancelarCartoesSemItens(tabela, [row], exec, cols);
  return r?.rowCount ?? 0; // 0 = a cópia daqui era mais nova (ou terminal): nada mudou
}

// Só CRIA a linha que falta aqui; a que já existe fica como está (`on conflict do nothing`). Para o que a conferência
// rápida dos pedidos traz junto (ERR-280): ela devolve a linha inteira a cada vez, e sobrescrever um cadastro de cliente
// ou um pagamento desfaria o que a loja mudou e ainda não subiu — atualizar continua sendo do pull.
async function inserirSeFaltar(tabela, row, exec = pool) {
  const cols = await colunas(tabela);
  const keys = Object.keys(row).filter((k) => cols.has(k));
  if (!keys.includes('id')) return 0;
  const r = await exec.query(
    `insert into ${q(tabela)} (${keys.map(q).join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')})
     on conflict (id) do nothing`,
    keys.map((k) => coerce(row[k])),
  );
  return r?.rowCount ?? 0;
}

// Upsert em LOTE (INSERT multi-linha) — 1 request por bloco no lugar de 1 por linha.
// A carga do snapshot tem dezenas de milhares de linhas: row-a-row levava ~10 min; o lote
// leva segundos. Mesma regra LWW do upsertLocal (não sobrescreve local mais novo) +
// exceção de estado terminal. Assume colunas consistentes no bloco (o snapshot manda select *).
async function upsertLote(tabela, rows, exec = pool) {
  if (!rows?.length) return 0;
  const cols = await colunas(tabela);
  const keys = Object.keys(rows[0]).filter((k) => cols.has(k));
  if (!keys.includes('id')) return 0;
  const setCols = keys.filter((k) => k !== 'id');
  const ph = [];
  const vals = [];
  let i = 1;
  for (const row of rows) {
    ph.push('(' + keys.map(() => `$${i++}`).join(',') + ')');
    for (const k of keys) vals.push(coerce(row[k]));
  }
  let setSql;
  if (!setCols.length) {
    setSql = 'do nothing';
  } else {
    setSql = `do update set ${setCols.map((k) => `${q(k)}=${valorDaNuvem(tabela, k, cols)}`).join(',')}${condicaoSobrescrever(tabela, cols)}`;
  }
  await exec.query(
    `insert into ${q(tabela)} (${keys.map(q).join(',')}) values ${ph.join(',')} on conflict (id) ${setSql}`,
    vals,
  );
  // O custo médio da nuvem vale mesmo com a linha daqui mais nova (EST-R2-01, `custo-da-nuvem.mjs`).
  const custo = sqlCustoDaNuvem(tabela, rows);
  if (custo) await exec.query(custo.text, custo.values);
  const mescla = cols.has('visto_em') || cols.has('ciente_em') ? sqlMesclaDoKds(tabela, rows, cols) : null;
  if (mescla) await exec.query(mescla.text, mescla.values);
  await cancelarCartoesSemItens(tabela, rows, exec, cols);
  return rows.length;
}

// Reparos de UMA VEZ no mapa de cursores. Cada entrada é aplicada no máximo uma vez por
// instalação (marca em sync_state) e serve para casos em que a NUVEM passou a mandar algo
// que o edge precisa reler do começo — o cursor já gravado impediria sozinho.
//
// ledger_completo_v1: `movimento_estoque` era puxado com a janela de 60 dias. Como o SALDO
// é a soma de TODO o ledger, o edge nascia com saldo errado pelo tamanho do histórico que
// ficou de fora. A janela foi removida na nuvem, mas o cursor gravado aqui aponta para
// "60 dias atrás" e o histórico anterior nunca viria. Rebobinamos uma vez; o catch-up é
// paginado (1000 linhas/ciclo) e some sozinho quando alcança o presente.
// reparo_item_fornecedor_chave_v1 (ERR-616, 1.30.16): os vínculos produto × fornecedor recusados por 23505 foram pulados
// e o cursor andou. Com a adoção do id da nuvem, a tabela desce de novo uma vez (está em TABELAS_DESDE_ZERO: sem cursor,
// a nuvem recomeça do zero) — o que já está aqui é regravado igual e os que faltavam entram.
// reparo_vinculos_de_funcao_v1 (ERR-2034): o mesmo com a função de cada pessoa, o setor de cada função e o "Peça também".
const REPAROS_CURSOR = [
  { marca: 'reparo_ledger_completo_v1', tabelas: ['movimento_estoque'] },
  { marca: 'reparo_item_fornecedor_chave_v1', tabelas: ['item_fornecedor'] },
  { marca: 'reparo_vinculos_de_funcao_v1', tabelas: ['colaborador_funcao', 'funcao_setor', 'produto_sugestao'] },
];

async function repararCursores(cursores) {
  let mudou = false;
  for (const r of REPAROS_CURSOR) {
    if ((await getState(r.marca, '')) === 'feito') continue;
    for (const t of r.tabelas) {
      if (cursores[t]) {
        delete cursores[t]; // sem cursor próprio → a nuvem recomeça do zero (TABELAS_DESDE_ZERO)
        mudou = true;
      }
    }
    await setState(r.marca, 'feito');
    if (mudou) console.log(`Sync: cursor rebobinado (${r.marca}) — rebaixando o histórico de ${r.tabelas.join(', ')}.`);
  }
  if (mudou) await setState('pull_cursores', JSON.stringify(cursores));
  return cursores;
}

// Linhas por INSERT no pull em lote. 200 × ~60 colunas fica longe do limite de 65.535
// parâmetros do Postgres, mesmo na tabela mais larga (produto).
const LOTE_PULL = Number(process.env.SYNC_PULL_LOTE || 200);

// RELÓGIO: a regra "a mais nova vence" compara o updated_at gravado pelo relógio DESTE PC com
// o da nuvem. PC atrasado → a edição feita aqui parece velha e perde; adiantado → vence o que
// não devia. O pull devolve o cabeçalho HTTP `Date` da nuvem: medimos o desvio a cada ciclo,
// guardamos em sync_state (vai no heartbeat de saúde) e avisamos quando passa do limite.
const RELOGIO_LIMITE_S = Number(process.env.SYNC_RELOGIO_LIMITE_S || 120);
let relogioAvisadoEm = 0;
async function verificarRelogio(res, enviadoEm) {
  try {
    const hdr = res.headers.get('date');
    if (!hdr) return;
    const servidor = new Date(hdr).getTime();
    if (!Number.isFinite(servidor)) return;
    // Meio do caminho entre envio e resposta: desconta a latência. O cabeçalho tem precisão de
    // segundo, então só desvios de alguns segundos para cima significam alguma coisa.
    const local = (enviadoEm + Date.now()) / 2;
    const desvio = Math.round((local - servidor) / 1000);
    await setState('relogio_desvio_s', String(desvio));
    if (Math.abs(desvio) > RELOGIO_LIMITE_S && Date.now() - relogioAvisadoEm > 30 * 60 * 1000) {
      relogioAvisadoEm = Date.now();
      const msg = `relógio deste servidor está ${Math.abs(desvio)}s ${desvio > 0 ? 'ADIANTADO' : 'ATRASADO'} em relação à nuvem — acerte a data/hora do Windows (sincronizar com time.windows.com); com o relógio errado, edições podem ser descartadas pelo sync`;
      console.warn(`  ⚠️ ${msg}`);
      await reportarTelemetria('sync', 'relogio_desvio', msg);
    }
  } catch { /* best-effort */ }
}

// A TV de senhas entrou no envio em 24/10/2026 (decisão do dono — parear sem reinstalar). A que JÁ existia aqui ficou
// para trás do cursor do envio (o filtro a deixava de fora) e não subiria nunca: numa reinstalação do servidor ela se
// perderia de novo. UMA vez: carimba as TVs com a hora de agora, e o próximo envio as leva (no ciclo normal e no
// --descarregar do instalador). Marca em `sync_state` ('tv_no_envio'). Nunca rejeita (V3): falhou, tenta na próxima.
async function subirTelasDeSenhasUmaVez() {
  try {
    if ((await getState('tv_no_envio', '')) === 'feito') return;
    const r = await pool.query(`update equipamento set updated_at = now() where tipo = 'tela_senhas'`);
    await setState('tv_no_envio', 'feito');
    if (r.rowCount) console.log(`Sync: ${r.rowCount} TV(s) de senhas marcada(s) para subir à nuvem (uma vez).`);
  } catch (e) {
    console.warn(`Sync: não marcou as TVs de senhas para subir (tenta na próxima partida): ${e?.message ?? e}`);
  }
}

async function semearPushInstalacaoNova(cursores) {
  if ((await getState('push_instalacao_nova', '')) === 'feito') return;
  const temCursor = Object.keys(cursores).length > 0 || (await getState('pull_cursor', '')) !== '';
  let vazio = !temCursor;
  for (const t of PUSH_TABLES) {
    if (!vazio) break;
    if (!(await colunas(t.tabela)).size) continue;
    const r = await pool.query(`select exists(select 1 from ${q(t.tabela)}) as tem`);
    if (r.rows[0]?.tem) vazio = false;
  }
  if (vazio) {
    const agora = (await pool.query(`select now()::text as t`)).rows[0].t;
    for (const t of PUSH_TABLES) await setState(`push_${t.tabela}`, `${agora}|00000000-0000-0000-0000-000000000000`);
    console.log('Sync: instalação nova — o push começa agora (o que descer da nuvem não volta).');
  }
  await setState('push_instalacao_nova', 'feito');
}

// EDGE-R1-117 (auditoria do Edge, 07/12/2026): o mapa de cursores do recebimento era lido dentro de um `try` que engolia
// QUALQUER falha e seguia com o mapa vazio. Uma falha passageira só nessa leitura (o cancelamento 57014) mandava o pedido sem
// as posições: a tabela no meio de uma carga (1.000 de 1.001 produtos) partia do piso global — já depois dela —, nada descia,
// e o mapa regravado no fim saía SEM a posição dela: o resto nunca mais descia. Agora a falha da LEITURA sobe (o recebimento
// não roda; o próximo ciclo lê de novo o mapa gravado); só a AUSÊNCIA da chave é "instalação sem posição"; o conteúdo
// ilegível (só por edição à mão: não é JSON, não é um objeto, posição que não é texto) vem marcado — e o recebimento recomeça
// do começo, com o piso também (a regra da mais nova não deixa a cópia velha vencer: nada fica para trás).
async function lerCursoresDoPull() {
  const bruto = await getState('pull_cursores', null);
  if (bruto == null || bruto === '') return { cursores: {}, ilegivel: null };
  let v;
  try {
    v = JSON.parse(bruto);
  } catch (e) {
    return { cursores: {}, ilegivel: `não é JSON: ${e?.message ?? e}` };
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return { cursores: {}, ilegivel: 'não é um objeto' };
  const errada = Object.keys(v).find((t) => typeof v[t] !== 'string');
  if (errada) return { cursores: {}, ilegivel: `a posição de ${errada} não é texto` };
  return { cursores: v, ilegivel: null };
}

async function pull() {
  let desde = await getState('pull_cursor', '1970-01-01T00:00:00Z');
  // Keyset por tabela: mapa tabela→"<ts>|<id>" no sync_state. Enviamos SEMPRE o param
  // `cursores` (mesmo {} no 1º pull) p/ optar pelo caminho keyset da nuvem — assim cada
  // tabela avança pela sua própria posição e nenhuma "pula". `desde` (cursor legado)
  // segue como PISO p/ tabelas ainda sem entrada no mapa (migração sem re-pull do zero).
  // EDGE-R1-117: a falha da leitura derruba o recebimento (nada é gravado; o mapa fica como estava).
  const lido = await lerCursoresDoPull();
  let cursores = lido.cursores;
  if (lido.ilegivel) {
    desde = '1970-01-01T00:00:00Z';
    const msg = `o mapa de cursores do recebimento está ilegível (${lido.ilegivel}) — recomeçando todas as tabelas do começo`;
    console.warn(`  ⚠ Sync: ${msg}`);
    await reportarTelemetria('sync', 'pull_cursores_ilegivel', msg); // nunca rejeita; nenhuma transação aberta aqui
  }
  // Nunca deixa um reparo derrubar o ciclo de sync — na falha, segue com o cursor atual.
  try {
    cursores = await repararCursores(cursores);
  } catch (e) {
    console.warn(`Sync: reparo de cursor falhou (segue normal): ${e.message}`);
  }
  // Instalação nova: o que vai descer da nuvem não pode voltar a subir (na carga inicial de uma
  // loja de teste, 6.900 linhas eram devolvidas no primeiro ciclo — a nuvem ignorava, mas o
  // tráfego e a carga eram reais). Só vale com o banco COMPLETAMENTE vazio e sem nenhum
  // cursor: não existe linha local a preservar. Uma vez por instalação.
  try {
    await semearPushInstalacaoNova(cursores);
  } catch (e) {
    console.warn(`Sync: não posicionou o push da instalação nova (segue normal): ${e.message}`);
  }
  await subirTelasDeSenhasUmaVez();
  // Reconciliação: semeia a transição da 1.29.0 (uma vez), promove o que a atualização
  // acabou de criar e rebobina as tabelas enfileiradas. Falha aqui não derruba o pull.
  try {
    await recon.semear();
    await recon.promoverAusentes();
  } catch (e) {
    console.warn(`Sync: reconciliação não preparou (segue normal): ${e.message}`);
  }
  // EDGE-R1-55: o rebobinamento à parte — a falha de cima não o impede; e a que impedir o daqui não fecha tabela nenhuma (o
  // `concluirPull` só conta como rebobinada a tabela pedida desde o começo nesta leitura).
  try {
    cursores = await recon.prepararCursores(cursores);
  } catch (e) {
    console.warn(`Sync: reconciliação não rebobinou (segue normal; tenta no próximo): ${e.message}`);
  }
  const qs =
    `desde=${encodeURIComponent(desde)}` +
    `&cursores=${encodeURIComponent(JSON.stringify(cursores))}`;
  const enviadoEm = Date.now();
  const res = await fetchT(`${CLOUD}/sync/pull?${qs}`, {
    headers: { 'x-sync-token': TOKEN },
  });
  if (!res.ok) throw new Error(`pull HTTP ${res.status}: ${await res.text()}`);
  await verificarRelogio(res, enviadoEm);
  const data = await res.json();
  // UMA conexão reservada para aplicar a resposta inteira. No pg.Pool, a consulta que FALHA
  // descarta a conexão (`release(err)`) e a próxima abre outra — ~250 ms no Windows. Linha que
  // falha por vínculo (pai fora da janela, ainda não chegou) pagava uma reconexão cada: 12
  // grupos de complemento levavam 3 s e uma página de pedidos, mais de 30 s. Erro numa conexão
  // reservada não a derruba. A marca `regem.sync` vem do evento 'connect' do pool.
  const cli = await pool.connect();
  // DES-R1-30 (auditoria de desempenho, rodada 2, 05/12/2026): os avisos da telemetria que a aplicação decide (reinicializar,
  // linha descartada, linha ignorada, fila da reconciliação ilegível) ficam guardados aqui e saem DEPOIS do commit, com a conexão
  // já devolvida ao pool. Antes saíam no meio da transação: a conexão reservada e a transação aberta (com as travas das linhas da
  // página e do `sync_state`) esperavam a rede — até o prazo do envio, 45 s. A transação que volta não avisa nada (o ciclo seguinte
  // aplica a página de novo e avisa então); a falha do envio não desfaz nada.
  const avisos = [];
  let n;
  try {
    // TRANSAÇÃO na aplicação: o PowerSync só troca de estado num ponto consistente e o
    // SymmetricDS mantém a transação de origem dentro do lote. Aqui, sem transação, quem
    // consultava o banco local no meio da aplicação via estado pela metade (comanda sem
    // itens, pedido sem pagamento). Um erro volta tudo e o ciclo seguinte reaplica — o
    // cursor só avança no fim, então nada se perde.
    await cli.query('begin');
    n = await aplicarPull(data, cursores, cli, avisos);
    await cli.query('commit');
  } catch (e) {
    try { await cli.query('rollback'); } catch { /* ignore */ }
    throw e;
  } finally {
    cli.release();
  }
  await enviarAvisosGuardados(avisos);
  return n;
}

// DES-R1-30: os avisos guardados durante uma transação, na ordem em que foram decididos — só depois do commit, fora dela. Nunca
// rejeita (V3): a telemetria é o melhor esforço e o que foi gravado fica.
async function enviarAvisosGuardados(avisos) {
  for (const avisar of avisos) {
    try { await avisar(); } catch { /* best-effort */ }
  }
}

// LIMPEZA DE ESCOPO (uma vez por instalação): a nuvem passou a mandar só o transacional
// DESTA loja, mas o que desceu antes continua aqui. Electric e PowerSync removem do cliente o
// que sai do recorte; fazemos o mesmo, em uma passada. Só roda quando o servidor tem loja
// definida e a empresa tem mais de uma. As filhas somem por cascata; a sessão do daemon está
// marcada como sync, então isto NÃO gera registro de exclusão (é limpeza local, não exclusão
// de negócio).
const TABELAS_ESCOPO_LOJA = [
  'comanda', 'caixa_sessao', 'lancamento_caixa', 'producao_pedido', 'pedido_externo',
  'movimento_estoque', 'desperdicio', 'recebimento', 'lote', 'etiqueta_validade',
  'contagem_lista', 'compra_lista', 'titulo_financeiro',
];
async function limparEscopoDeOutrasLojas() {
  if ((await getState('limpeza_escopo_v1', '')) === 'feito') return;
  const minha = (process.env.EDGE_UNIDADE_ID || '').trim();
  if (!minha) return; // servidor sem loja definida: não há o que separar
  const u = await pool.query('select count(*)::int as n from unidade where deleted_at is null');
  if ((u.rows[0]?.n ?? 0) < 2) { await setState('limpeza_escopo_v1', 'feito'); return; }
  let total = 0;
  for (const t of TABELAS_ESCOPO_LOJA) {
    const cols = await colunas(t);
    if (!cols.has('unidade_id')) continue;
    try {
      const r = await pool.query(
        `delete from ${q(t)} where ${q('unidade_id')} is not null and ${q('unidade_id')} <> $1`,
        [minha],
      );
      total += r.rowCount ?? 0;
    } catch (e) {
      console.warn(`  limpeza de escopo em ${t}: ${e.code || ''} ${e.message}`);
    }
  }
  await setState('limpeza_escopo_v1', 'feito');
  if (total) console.log(`Sync: ${total} linha(s) de OUTRAS lojas removidas deste servidor (escopo por loja).`);
}

// REENVIO DOS LANÇAMENTOS DO CAIXA (uma vez por instalação; mig 413). Até a 413 o lançamento subia só ao nascer: o
// caixa e a forma que o "Cobrar e entregar" põe depois (e o valor do pedido alterado) ficavam só aqui — a nuvem tinha
// lançamentos de venda sem caixa. Os que ESTE servidor apontou para um caixa ganham a data de agora e sobem uma vez; na
// nuvem a cópia mais nova vence (LWW). Só os com caixa: o sem caixa daqui pode ser a cópia velha de um que a nuvem mexeu.
// Roda quando a coluna existe — com a 413 ainda por entrar, tenta no próximo ciclo. O texto é lido pelo
// `lancamento-caixa-sobe.spec.ts`, que o roda num Postgres de verdade.
const SQL_REENVIO_CAIXA = `update lancamento_caixa set updated_at = clock_timestamp()
   where sessao_id is not null and comanda_id is not null and tipo = 'entrada' and categoria = 'venda'
     and created_at >= now() - interval '180 days'`;
async function reenviarLancamentosDoCaixa() {
  if ((await getState('reenvio_lancamento_caixa_v1', '')) === 'feito') return;
  if (!(await colunas('lancamento_caixa')).has('updated_at')) return;
  const r = await pool.query(SQL_REENVIO_CAIXA);
  await setState('reenvio_lancamento_caixa_v1', 'feito');
  if (r.rowCount) console.log(`Sync: ${r.rowCount} lançamento(s) do caixa marcados para subir de novo (caixa e forma — mig 413).`);
}

// ── O PEDIDO QUE CHEGA ANTES DO CLIENTE (EDGE-R1-54, auditoria do Edge, Rodada 1 do prompt único, 04/12/2026) ──────────────
// O pedido P chegava numa página e o cliente C dele só na seguinte: P entrava com `cliente_id` nulo (o recebimento não pode
// travar no pedido — nome e telefone vêm nele) e NADA guardava o vínculo: com C já aqui, P seguia sem cliente para sempre
// (histórico do cliente, cashback e fidelidade pelo cadastro, telefone para o aviso). Agora o vínculo fica na `sync_fila`
// (tipo 'vinculo', o mesmo caminho das linhas que esperam o pai — V147: linha durável até o desfecho), gravado junto com o
// pedido, e cada recebimento completa SÓ a referência (`cliente_id`, onde ainda nula) quando C existe aqui — na transação do
// cursor e com a sessão marcada como sync (`regem.sync=on`: o carimbo `updated_at` não muda, o pedido não volta a subir por
// isso e nada do que a loja mexeu nele é tocado). O desfecho tira o vínculo da fila: o pedido ligado (por aqui ou por outra
// versão), o pedido que não existe mais, ou a nuvem mandando o pedido com OUTRO cliente ou nenhum (o cliente esquecido na nuvem
// é desvinculado antes de apagado — o vínculo velho não fica esperando para sempre).
const VINCULO_PENDENTE = 'vinculo';

/** Guarda o vínculo do pedido que entrou sem o cliente (na conexão da transação que gravou o pedido). */
async function guardarVinculoPendente(exec, row) {
  await gravarNaFila(
    exec,
    VINCULO_PENDENTE,
    [{ tabela: 'pedido_externo', id: row.id, conteudo: { cliente_id: String(row.cliente_id), tenant_id: row.tenant_id ?? null }, tentativas: 0 }],
    `on conflict (tipo, tabela, registro_id) do update set conteudo = excluded.conteudo, atualizado_em = now()`,
  );
}

/**
 * Completa os vínculos pendentes cujo cliente já está aqui e tira da fila os que tiveram desfecho. `pedidosDaPagina` = as linhas de
 * `pedido_externo` desta resposta (a versão da nuvem que diz outro cliente, ou nenhum, desfaz o vínculo antigo). Na transação do
 * recebimento, num ponto de salvamento: a falha do banco (recurso) derruba a página; outra falha fica no log e o vínculo continua
 * na fila para o próximo recebimento. Devolve quantos pedidos ganharam o cliente.
 */
async function completarVinculosPendentes(cli, pedidosDaPagina) {
  const daPagina = (Array.isArray(pedidosDaPagina) ? pedidosDaPagina : []).filter((p) => p?.id);
  await cli.query('savepoint sp_vinculo');
  try {
    if (daPagina.length) {
      await cli.query(
        `delete from sync_fila f
           using unnest($2::uuid[], $3::uuid[]) as x(id, cliente)
          where f.tipo = $1 and f.tabela = 'pedido_externo' and f.registro_id = x.id
            and (x.cliente is null or (f.conteudo->>'cliente_id')::uuid is distinct from x.cliente)`,
        [VINCULO_PENDENTE, daPagina.map((p) => String(p.id)), daPagina.map((p) => (p.cliente_id ? String(p.cliente_id) : null))],
      );
    }
    // Um comando só: o `update` liga o que pode, o `delete` tira da fila o ligado agora e o que não espera mais nada (o pedido
    // sumiu ou já tem cliente). As duas partes leem a mesma fotografia — o ligado agora sai pelo `feito`.
    const r = await cli.query(
      `with pend as (
         select f.registro_id as pedido_id, (f.conteudo->>'cliente_id')::uuid as cliente_id
           from sync_fila f
          where f.tipo = $1 and f.tabela = 'pedido_externo'
       ), feito as (
         update pedido_externo p set cliente_id = pend.cliente_id
           from pend
          where p.id = pend.pedido_id and p.cliente_id is null
            and exists (select 1 from cliente c where c.id = pend.cliente_id and c.tenant_id = p.tenant_id)
         returning p.id
       ), saiu as (
         delete from sync_fila f
          using pend
          where f.tipo = $1 and f.tabela = 'pedido_externo' and f.registro_id = pend.pedido_id
            and (pend.pedido_id in (select id from feito)
                 or not exists (select 1 from pedido_externo p where p.id = pend.pedido_id and p.cliente_id is null))
         returning f.registro_id
       )
       select (select count(*)::int from feito) as ligados, (select count(*)::int from saiu) as sairam`,
      [VINCULO_PENDENTE],
    );
    await cli.query('release savepoint sp_vinculo');
    return r.rows[0]?.ligados ?? 0;
  } catch (e) {
    try { await cli.query('rollback to savepoint sp_vinculo'); } catch { /* a transação já caiu: a falha original sobe */ }
    if (ehErroDeRecurso(e)) throw e;
    if (e?.code !== '42P01') console.warn(`  vínculos pendentes não completados (tenta no próximo recebimento): ${e.code || ''} ${e.message}`);
    return 0;
  }
}

// ── CARGA GRANDE SEM ESGOTAR O POSTGRES (ERR-132) ───────────────────────────────────────
// No Postgres, cada gravação que FALHA dentro de um ponto de salvamento e é desfeita deixa uma
// entrada na tabela de travas até o fim da transação-mãe. A primeira carga do zero traz
// milhares de filhos antes do pai (páginas de 1.000 por tabela), cada um tentado e desfeito — e
// umas 13 mil na mesma transação esgotam a tabela ("53200 out of shared memory", reproduzido no
// Postgres 17 da loja). Tudo passava a falhar, o ciclo inteiro voltava e o seguinte repetia a
// mesma página: o servidor da loja piloto nunca recebeu a loja (30/09/2026). Passou deste teto
// de tentativas desfeitas, o que já entrou é gravado (commit) e a aplicação segue numa transação
// nova. O cursor é gravado na ÚLTIMA parte, junto com as linhas: um ciclo que cai no meio
// reaplica a página, e o upsert pela regra da mais nova não duplica nada.
const TETO_DESFEITAS = Math.max(1, Number(process.env.SYNC_TETO_DESFEITAS || 1000));

// Falta de RECURSO do banco (53: memória, travas, disco), conexão caída (08), conflito de
// transação (40), objeto ocupado (55), cancelamento/desligamento (57), E/S (58) ou erro interno
// (XX) não é defeito DA LINHA. Tratado como "linha veneno", a linha era pulada e o cursor
// avançava sem ela — perda. Derruba o ciclo: tudo volta e o próximo tenta de novo (ERR-132).
function ehErroDeRecurso(e) {
  return /^(08|40|53|55|57|58|XX)/.test(String(e?.code ?? ''));
}

// A transação da aplicação do pull: pontos de salvamento contados; passou do teto de
// desfeitos, grava o que já entrou e abre outra.
function transacaoDoPull(cli) {
  const tx = {
    desfeitas: 0,
    partes: 1,
    async tentar(fn) {
      await cli.query('savepoint sp_sync');
      try {
        await fn();
        await cli.query('release savepoint sp_sync');
      } catch (e) {
        await cli.query('rollback to savepoint sp_sync');
        tx.desfeitas++;
        throw e;
      }
    },
    async aliviar() {
      if (tx.desfeitas < TETO_DESFEITAS) return;
      await cli.query('commit');
      await cli.query('begin');
      tx.desfeitas = 0;
      tx.partes++;
    },
  };
  return tx;
}

// Estado gravado DENTRO da transação da aplicação (o cursor anda junto com as linhas).
async function gravarEstadoNa(cli, k, v) {
  await cli.query(
    `insert into sync_state(chave,valor) values($1,$2)
     on conflict(chave) do update set valor=$2`,
    [k, v],
  );
}

// `avisos`: a lista do `pull` — os avisos da telemetria entram nela e saem depois do commit (DES-R1-30), nunca daqui.
async function aplicarPull(data, cursores, cli, avisos) {
  let aplicadas = 0;
  let pendentes = []; // linhas cujo pai (FK) ainda não chegou → retry
  const falhas = [];  // linhas com erro DURO (coluna/valor) → pular, NÃO travar o pull
  const tx = transacaoDoPull(cli); // pontos de salvamento contados; grava em partes (ERR-132)
  // EDGE-R1-55/71: a fila da reconciliação lida pela conexão da TRANSAÇÃO (era pelo pool, e qualquer falha virava "fila vazia":
  // a página entrava sem as colunas em reconciliação). A falha de LEITURA derruba a página (volta inteira no próximo ciclo); o
  // conteúdo ilegível (só por edição à mão) não para o recebimento — segue sem copiar as colunas e nada se fecha (o
  // `concluirPull` também não lê), com o envio adiado (`push`) e o aviso na telemetria.
  const naTx = estadoNaTransacao(cli);
  let fila = {};
  try {
    fila = await recon.fila(naTx);
  } catch (e) {
    if (e?.filaIlegivel !== 'conteudo') throw e;
    console.error(`  ⚠ ${e.message} — o recebimento segue sem as colunas em reconciliação; o envio espera`);
    const motivo = e.message;
    avisos.push(() => reportarTelemetria('sync', 'reconciliacao_ilegivel', motivo)); // depois do commit (DES-R1-30)
  }
  // Upsert normal + as colunas em reconciliação (se a tabela está na fila).
  const aplicar = async (tabela, row) => {
    await upsertLocal(tabela, row, cli);
    await recon.aplicarLinha(fila, tabela, row, cli);
  };
  // ERR-616 (1.30.16): a linha recusada por 23505 numa tabela com chave de negócio — a mesma chave aqui com outro id —
  // entra adotando o id da nuvem (tira a cópia local, grava a da nuvem) num ponto de salvamento NOVO (o que falhou já foi
  // desfeito). true = entrou; false = não era o caso (ou falhou de novo: segue como erro duro, com o erro original).
  let adotadas = 0;
  const entrarPelaChave = async (tabela, row, e) => {
    if (e?.code !== '23505') return false;
    const adotar = sqlAdotarIdDaNuvem(tabela, row);
    if (!adotar) return false;
    try {
      await tx.tentar(async () => {
        await cli.query(adotar.text, adotar.values);
        await aplicar(tabela, row);
      });
    } catch (e2) {
      if (ehErroDeRecurso(e2)) throw e2;
      return false;
    }
    adotadas++;
    return true;
  };
  // O que a nuvem mandou e este servidor não tem (tabela → null, ou → colunas).
  const ausentes = {};
  for (const [tabela, rows] of Object.entries(data.tabelas)) {
    const locais = await colunas(tabela);
    if (!locais.size) {
      // Tabela que ainda não existe aqui (atualização pendente): antes a linha era
      // descartada em silêncio, contada como aplicada, e o cursor AVANÇAVA — o histórico
      // nunca mais descia. Agora não aplica nem avança; entra na reconciliação quando a
      // tabela for criada.
      if (rows.length) ausentes[tabela] = null;
      if (data.cursores) delete data.cursores[tabela];
      continue;
    }
    const faltando = rows.length ? Object.keys(rows[0]).filter((k) => !locais.has(k)) : [];
    if (faltando.length) ausentes[tabela] = faltando;
    // EM LOTE: um INSERT por bloco (mesma regra da mais nova e de estado terminal do
    // upsertLocal). Linha a linha eram até 1.000 idas ao banco por tabela por ciclo — numa
    // recarga grande o ciclo inteiro ficava parado aqui. Se o bloco falhar (pai ainda não
    // chegou, linha "veneno", id repetido na página), cai no linha a linha para isolar.
    // Bloco que falha é dividido ao meio até isolar as linhas ruins (bloco de 1 = linha a
    // linha), para poucas linhas com pai ausente não jogarem a página inteira no caminho lento.
    // Cada tentativa roda em PONTO DE SALVAMENTO: dentro de uma transação, um erro aborta
    // tudo até o ponto salvo — sem isso a primeira linha ruim derrubaria a resposta inteira.
    const aplicarBloco = async (bloco) => {
      if (bloco.length > 1) {
        try {
          await tx.tentar(async () => {
            await upsertLote(tabela, bloco, cli);
            for (const row of bloco) await recon.aplicarLinha(fila, tabela, row, cli);
          });
          aplicadas += bloco.length;
          return;
        } catch (e) {
          if (ehErroDeRecurso(e)) throw e; // o banco, não a linha: derruba o ciclo
          const meio = Math.ceil(bloco.length / 2);
          await aplicarBloco(bloco.slice(0, meio));
          await aplicarBloco(bloco.slice(meio));
          return;
        }
      }
      const row = bloco[0];
      try {
        await tx.tentar(() => aplicar(tabela, row));
        aplicadas++;
      } catch (e) {
        if (ehErroDeRecurso(e)) throw e;
        if (e.code === '23503') pendentes.push([tabela, row]);
        else if (await entrarPelaChave(tabela, row, e)) aplicadas++;
        else falhas.push([tabela, row, e]);
      }
    };
    for (let i = 0; i < rows.length; i += LOTE_PULL) {
      await aplicarBloco(rows.slice(i, i + LOTE_PULL));
      await tx.aliviar();
    }
  }
  // ÓRFÃOS DE CICLOS ANTERIORES: linha que chegou antes do pai (pedido de produção antes da
  // comanda que vem na página seguinte, numa carga grande). Antes as 3 tentativas eram só
  // NESTE ciclo: a linha era descartada, o cursor avançava e ela nunca mais descia (27 pedidos
  // de produção perdidos na carga inicial de uma loja de teste). Agora fica numa fila e é
  // retentada nos próximos ciclos — o mesmo que o restore já fazia.
  // Fila em TABELA (mig 264), não mais um texto JSON dentro de uma linha de sync_state
  // reescrito a cada ciclo: dá para indexar, contar e diagnosticar.
  // EDGE-R2-05 (auditoria do edge, rodada 3): lida pela conexão da TRANSAÇÃO (era por outra conexão do pool, e qualquer falha
  // virava "fila vazia" — com um órfão novo chegando, o `delete` abaixo apagava os 5.000 antigos e o cursor andava).
  const orfaosAntes = (await lerFilaNaTransacao(cli, 'orfao', 'tabela, registro_id::text as registro_id, conteudo, tentativas')).map(
    (x) => ({ tabela: x.tabela, registroId: x.registro_id, row: x.conteudo, n: x.tentativas }),
  );
  const tentativas = new Map(); // row.id → nº de ciclos em que já falhou
  const deCiclosAnteriores = new Set();
  for (const o of orfaosAntes) {
    if (!o?.tabela || !o?.row?.id) continue;
    pendentes.push([o.tabela, o.row]);
    tentativas.set(o.row.id, Number(o.n) || 0);
    deCiclosAnteriores.add(o.row.id);
  }
  // Reprocessa dependências fora de ordem (pais já aplicados neste ciclo). O órfão de ciclo
  // anterior tenta UMA vez por ciclo: o pai dele só chega com uma página nova, que já foi
  // aplicada acima — tentar de novo aqui só somava tentativas desfeitas (ERR-132).
  for (let passe = 0; passe < 3 && pendentes.length; passe++) {
    const resta = [];
    for (const [tabela, row] of pendentes) {
      if (passe > 0 && deCiclosAnteriores.has(row.id)) {
        resta.push([tabela, row]);
        continue;
      }
      try {
        await tx.tentar(() => aplicar(tabela, row));
        aplicadas++;
      } catch (e) {
        if (ehErroDeRecurso(e)) throw e;
        if (e.code === '23503') resta.push([tabela, row]);
        else if (await entrarPelaChave(tabela, row, e)) aplicadas++;
        else falhas.push([tabela, row, e]);
      }
      await tx.aliviar();
    }
    pendentes = resta;
  }
  // ÓRFÃOS de pedido_externo: se o cliente_id nunca desceu (cliente ausente na nuvem
  // ou fora de ordem no pull paginado), o pedido ficava ETERNAMENTE sem entrar e
  // inflava o log do Postgres com erros de FK a cada ciclo. Inserimos o pedido com
  // cliente_id=NULL (o cliente é OPCIONAL — nome/telefone já vêm no próprio pedido).
  // Assim o pedido ENTRA no edge e o pull para de chocar nele.
  // EDGE-R1-54: e o vínculo fica guardado (`sync_fila` 'vinculo'), na MESMA gravação — quando o cliente chegar, o pedido ganha a
  // referência (`completarVinculosPendentes`, abaixo). Antes o pedido seguia sem o cliente para sempre.
  if (pendentes.length) {
    const resta2 = [];
    for (const [tabela, row] of pendentes) {
      if (tabela === 'pedido_externo' && row.cliente_id) {
        try {
          await tx.tentar(async () => {
            await upsertLocal(tabela, { ...row, cliente_id: null }, cli);
            await guardarVinculoPendente(cli, row);
          });
          aplicadas++;
          continue;
        } catch (e) {
          if (ehErroDeRecurso(e)) throw e; // cai no resta2 abaixo se for da linha
        }
      }
      resta2.push([tabela, row]);
    }
    pendentes = resta2;
  }
  // EDGE-R1-54: o cliente que chegou nesta página (ou antes) completa o pedido que entrou sem ele — na transação do cursor.
  const ligados = await completarVinculosPendentes(cli, data.tabelas?.pedido_externo);
  if (ligados) console.log(`  ${ligados} pedido(s) ganharam o cliente que chegou depois deles (vínculo pendente — EDGE-R1-54)`);
  // Guarda os que ainda não entraram para os próximos ciclos. Depois de 20 ciclos o pai não vai
  // chegar (ex.: lançamento de caixa de sessão fora da janela de 60 dias): descarta com aviso.
  // A linha guardada é a da nuvem; se uma versão mais nova chegar antes, a regra da mais nova
  // impede a velha de sobrescrevê-la.
  const LIMITE_CICLOS = 20;
  const guardar = [];
  const descartar = [];
  const vistos = new Set();
  for (const [tabela, row] of pendentes) {
    if (vistos.has(row.id)) continue;
    vistos.add(row.id);
    const n = (tentativas.get(row.id) ?? 0) + 1;
    if (n > LIMITE_CICLOS) descartar.push({ tabela, row, n });
    else guardar.push({ tabela, row, n });
  }
  const descartados = descartar.length;
  // ERR-617 (1.30.16): a linha que não entrou em 20 ciclos não some mais calada — em 23/11 foram 16 estornos de caixa
  // (o lançamento original, de antes da janela de 60 dias, a loja nunca teve). Fica guardada em `sync_fila` como
  // 'descartado' (a linha inteira, para conferir e decidir) e a distribuição recebe os ids na telemetria. Não volta a
  // ser tentada sozinha: a decisão é de quem confere.
  if (descartados) {
    // Todas, sem o teto de 5.000 (EDGE-R2-05), na MESMA transação do cursor. Continua o melhor esforço (o aviso abaixo sai mesmo
    // assim): num ponto de salvamento, para a falha daqui não derrubar a transação do recebimento.
    await cli.query('savepoint sp_descartado');
    try {
      await gravarNaFila(cli, 'descartado', descartar.map((d) => ({ tabela: d.tabela, id: d.row.id, conteudo: d.row, tentativas: d.n })),
        'on conflict (tipo, tabela, registro_id) do nothing');
      await cli.query('release savepoint sp_descartado');
    } catch (e) {
      await cli.query('rollback to savepoint sp_descartado');
      if (ehErroDeRecurso(e)) throw e;
    }
    const ids = descartar.slice(0, 20).map((d) => `${d.tabela}:${d.row.id}`).join(', ');
    const msgDescartadas = `${descartados} linha(s) sem o pai em ${LIMITE_CICLOS} ciclos (guardadas em sync_fila 'descartado'): ${ids}`;
    avisos.push(() => reportarTelemetria('sync', 'pull_linha_descartada', msgDescartadas)); // depois do commit (DES-R1-30)
  }
  if (guardar.length || orfaosAntes.length) {
    // EDGE-R2-05 (auditoria do edge, rodada 2, 29/11/2026): eram só as 5.000 primeiras (`slice(0, 5000)`) e o cursor da página
    // andava logo depois — a 5.001ª linha que esperava o pai sumia: quando o pai chegasse, ela já não estava em lugar nenhum.
    // Agora TODAS, em lote e na MESMA transação que grava o cursor (o cursor só anda com a fila gravada).
    // Rodada 3: saem só as que FORAM LIDAS acima (todas tratadas agora: entraram, foram descartadas ou voltam abaixo com a
    // contagem nova) — antes era a fila inteira (`where tipo = 'orfao'`).
    await tirarDaFila(cli, 'orfao', orfaosAntes.map((o) => ({ tabela: o.tabela, id: o.registroId })));
    await gravarNaFila(cli, 'orfao', guardar.map((g) => ({ tabela: g.tabela, id: g.row.id, conteudo: g.row, tentativas: g.n })),
      `on conflict (tipo, tabela, registro_id) do update set conteudo = excluded.conteudo,
         tentativas = excluded.tentativas, atualizado_em = now()`);
  }
  if (guardar.length) console.warn(`  ${guardar.length} linha(s) aguardando o pai (FK) — nova tentativa no próximo ciclo`);
  if (descartados) console.warn(`  ${descartados} linha(s) descartada(s): o pai não chegou em ${LIMITE_CICLOS} ciclos (fora da janela ou ausente na nuvem) — guardadas em sync_fila 'descartado' e avisadas na telemetria`);
  if (adotadas) console.log(`  ${adotadas} linha(s) com a chave de negócio repetida entraram com o id da nuvem (ERR-616)`);
  // Exclusões feitas na nuvem (mig 262): apaga a mesma linha aqui, DEPOIS de aplicar as linhas
  // desta resposta. A sessão do daemon é marcada como sync, então não gera registro de volta.
  try {
    await aplicarExclusoes(data.tabelas?.sync_exclusao ?? [], cli);
  } catch (e) {
    // a fila não lida derruba a página (EDGE-R2-05): nada some; a cópia pendente não tirada também (EDGE-R4-01)
    if (ehErroDeRecurso(e) || e?.leituraDaFila || e?.copiasPendentes) throw e;
    console.warn(`  exclusões não aplicadas (tenta no próximo ciclo): ${e.message}`);
  }
  // RESILIÊNCIA: um registro "veneno" (coluna/tipo/valor que o edge não aceita — ex.:
  // coluna @cloud-only ainda não migrada) NÃO pode abortar o pull inteiro. Antes o
  // `throw e` interrompia o laço, o cursor não avançava e NADA descia (nem catálogo,
  // nem pedidos) — o pipe de sync ficava permanentemente travado na 1ª linha ruim.
  // Agora pulamos a linha, seguimos aplicando o resto, avançamos o cursor e mandamos
  // telemetria com a causa (a distribuição vê e cria a migration que falta).
  if (falhas.length) {
    const amostra = falhas.slice(0, 5).map(([t, , e]) => `${t}: ${e.code || ''} ${e.message}`).join(' | ');
    console.error(`  ⚠ ${falhas.length} linha(s) IGNORADA(s) no pull (erro duro): ${amostra}`);
    const msgIgnoradas = `${falhas.length} linha(s): ${amostra}`;
    avisos.push(() => reportarTelemetria('sync', 'pull_linha_ignorada', msgIgnoradas)); // depois do commit (DES-R1-30)
  }
  // Carga grande gravada em partes (ERR-132): só um aviso — nada muda para quem usa.
  if (tx.partes > 1) {
    console.log(`  pull: carga grande gravada em ${tx.partes} partes (${TETO_DESFEITAS} tentativas desfeitas por parte)`);
  }
  // Keyset: mescla as posições por tabela devolvidas pela nuvem (nuvem nova). Preserva
  // as entradas que já tínhamos (uma tabela sem novidade não vem no retorno). Gravado NA
  // transação: o cursor só anda junto com as linhas (antes ia por outra conexão, antes do
  // commit — se o commit falhasse, o cursor já tinha andado e as linhas se perdiam).
  if (data.cursores && typeof data.cursores === 'object') {
    await gravarEstadoNa(cli, 'pull_cursores', JSON.stringify({ ...cursores, ...data.cursores }));
  }
  // Mantém o cursor legado (piso p/ tabelas novas + compat caso o daemon seja rebaixado).
  if (data.proximoCursor) await gravarEstadoNa(cli, 'pull_cursor', data.proximoCursor);
  // A nuvem avisa que este servidor está mais atrasado que a janela de retenção das exclusões
  // (mig 265): dados apagados lá podem não ter mais registro, e seguir no delta deixaria linha
  // fantasma para sempre. O caminho é recomeçar pelo arquivo (restauração), que o próprio
  // ciclo dispara — e o push sobe o que é local antes, então nada se perde.
  if (data.reinicializar && (await getState('reinicializando', '0')) !== '1') {
    // Ressincronização completa: rebobina TODOS os cursores para o começo (é o que a nuvem
    // faria num reprovisionamento) e pede o arquivo do transacional. Sem rebobinar, os
    // cursores velhos continuariam velhos depois do arquivo e a nuvem pediria reinicialização
    // a cada ciclo — laço de restauração. Na MESMA transação dos cursores acima (a ordem das
    // gravações vale; por outra conexão, o commit do cursor mesclado desfazia o rebobinar).
    await gravarEstadoNa(cli, 'reinicializando', '1');
    await gravarEstadoNa(cli, 'pull_cursores', '{}');
    await gravarEstadoNa(cli, 'pull_cursor', '1970-01-01T00:00:00Z');
    await gravarEstadoNa(cli, 'restaurar_solicitado', '1');
    await gravarEstadoNa(cli, 'reinicializado_em', new Date().toISOString());
    const msg = 'servidor local atrasado além da janela de retenção — ressincronizando do começo + restauração por arquivo';
    console.warn(`  ⚠️ ${msg}`);
    // DES-R1-30: o aviso sai só com o rebobinar CONFIRMADO, depois do commit e com a conexão devolvida (`pull`).
    avisos.push(() => reportarTelemetria('sync', 'reinicializar', msg));
    return aplicadas; // o ciclo seguinte já baixa tudo com os cursores zerados
  }
  if (!data.reinicializar && (await getState('reinicializando', '0')) === '1') {
    await gravarEstadoNa(cli, 'reinicializando', '0'); // voltou à janela: volta ao delta normal
  }
  // EDGE-R1-55: o que falta registrar e o FIM da reconciliação (a fila e a volta do cursor do envio) gravam NA transação da
  // página, cada um num ponto de salvamento: confirmam junto com as linhas — a falha da confirmação mantém a tarefa pendente —
  // e a falha de um deles desfaz só o dele (a tabela fecha numa leitura seguinte); a falta de recurso do banco derruba a página.
  await noPontoDeSalvamento(cli, 'sp_recon_ausentes', () => recon.registrarAusentes(ausentes, naTx),
    'Sync: reconciliação não registrou o que falta (tenta no próximo)');
  await noPontoDeSalvamento(cli, 'sp_recon_fim', () => recon.concluirPull(data.tabelas, naTx, cursores),
    'Sync: reconciliação não registrou o fim do pull (tenta no próximo)');
  return aplicadas;
}

// O estado do sync (`sync_state`) pela conexão de uma TRANSAÇÃO — para a reconciliação ler e gravar junto com a página
// (EDGE-R1-55). Dentro da transação a tabela existe (o recebimento acabou de ler o cursor nela).
function estadoNaTransacao(cli) {
  return {
    query: (sql, params) => cli.query(sql, params),
    getState: async (k, d) => (await cli.query('select valor from sync_state where chave=$1', [k])).rows[0]?.valor ?? d,
    setState: (k, v) => gravarEstadoNa(cli, k, v),
  };
}

// Roda `fn` num ponto de salvamento da transação: a falha desfaz só o que ela gravou e vira aviso; a falta de recurso do banco
// (ERR-132) sobe e derruba a transação inteira.
async function noPontoDeSalvamento(cli, nome, fn, aviso) {
  await cli.query(`savepoint ${nome}`);
  try {
    await fn();
    await cli.query(`release savepoint ${nome}`);
  } catch (e) {
    await cli.query(`rollback to savepoint ${nome}`);
    if (ehErroDeRecurso(e)) throw e;
    console.warn(`${aviso}: ${e?.message ?? e}`);
  }
}

// Aplica exclusões recebidas. Só em tabela que existe aqui e tem tenant_id; a nuvem só gera
// registro para tabela sincronizada. Apagar o pai antes do filho sem cascata dá 23503 (ex.:
// cliente "esquecido" cujo pedido ainda não chegou desvinculado): fica na `sync_fila` ('exclusao')
// e é retentado nos próximos ciclos até o vínculo sumir (EDGE-R5-01: antes, até 50 vezes).
const EXCLUSAO_AVISO_CICLOS = 50;
// EDGE-R2-04 (auditoria do edge, rodada 2, 29/11/2026): `exec` é a conexão da TRANSAÇÃO do recebimento. A exclusão recusada
// por um filho (23503) abortava a transação inteira: a exclusão seguinte, independente, dava 25P02 (e era "descartada" no
// log), a gravação do cursor também — a página voltava inteira e, no ciclo seguinte, o mesmo bloqueio de novo: o recebimento
// parava ali para sempre. Agora cada exclusão roda num PONTO DE SALVAMENTO (só a bloqueada é desfeita e vai para a fila) e a
// fila é gravada na MESMA transação que grava o cursor.
async function aplicarExclusoes(novas, exec = pool, emTransacao = exec !== pool) {
  // EDGE-R2-05 (rodada 3): pela conexão da transação, e só a ausência da tabela vale como fila vazia (ver `lerFilaNaTransacao`).
  // EDGE-R4-01: o `conteudo` guarda também QUANDO a exclusão aconteceu (`em`) — a ordem contra a cópia pendente (abaixo).
  const fila = (await lerFilaNaTransacao(exec, 'exclusao', 'tabela, registro_id::text as registro_id, conteudo, tentativas', emTransacao)).map(
    (x) => ({ tabela: x.tabela, id: x.registro_id, tenant: x.conteudo?.tenant ?? null, em: x.conteudo?.em ?? null, n: x.tentativas }),
  );
  // Uma linha só por (tabela, id): a `sync_exclusao` da nuvem não tem índice único (apagar, recriar e apagar de novo grava
  // duas) — a mesma exclusão vinha da fila E da página, ou duas vezes na página. Bloqueadas as duas, entravam duas vezes no
  // MESMO `insert ... on conflict do update` da fila (21000, "cannot affect row a second time"): a transação do recebimento
  // abortava, o cursor dava 25P02 e o recebimento parava em todo ciclo (regressão do EDGE-R2-04/05). Fica a de mais
  // tentativas e o tenant de quem o trouxe.
  const porLinha = new Map();
  for (const x of [...fila, ...novas.map((x) => ({ tabela: x.tabela, id: x.registro_id, tenant: x.tenant_id, em: quandoTexto(x.created_at), n: 0 }))]) {
    const k = `${x.tabela}|${String(x.id).toLowerCase()}`;
    const antes = porLinha.get(k);
    // A exclusão MAIS NOVA da linha (apagar, recriar e apagar de novo): a cópia pendente de antes dela não vale.
    porLinha.set(k, antes ? { ...antes, tenant: antes.tenant ?? x.tenant, em: maisNovo(antes.em, x.em), n: Math.max(antes.n ?? 0, x.n ?? 0) } : x);
  }
  const todas = [...porLinha.values()];
  if (!todas.length) return;
  const resta = [];
  const aplicadas = []; // as exclusões tratadas agora: as cópias pendentes delas saem da fila (EDGE-R4-01)
  for (const x of todas) {
    if (!x?.tabela || !x?.id || x.tabela === 'sync_exclusao' || x.tabela === 'sync_state') continue;
    const cols = await colunas(x.tabela);
    if (!cols.has('tenant_id')) continue;
    aplicadas.push(x);
    if (emTransacao) await exec.query('savepoint sp_exclusao');
    try {
      // Sem o tenant (fila relida da tabela), apaga pelo id — que é único e veio da nuvem.
      await exec.query(
        x.tenant
          ? `delete from ${q(x.tabela)} where ${q('id')} = $1 and ${q('tenant_id')} = $2`
          : `delete from ${q(x.tabela)} where ${q('id')} = $1`,
        x.tenant ? [x.id, x.tenant] : [x.id],
      );
      if (emTransacao) await exec.query('release savepoint sp_exclusao');
    } catch (e) {
      if (emTransacao) await exec.query('rollback to savepoint sp_exclusao');
      if (ehErroDeRecurso(e)) throw e; // o banco, não a linha: derruba o ciclo (ERR-132)
      // EDGE-R5-01 (auditoria do edge, rodada 5, 01/12/2026): no 51º ciclo a exclusão bloqueada por um vínculo SAÍA da fila
      // ("descartada") — liberado o vínculo depois disso, a linha excluída na nuvem ficava aqui para sempre. Agora a
      // bloqueada por vínculo (23503) fica na fila até o desfecho (V147), sem teto de tentativas: entra no ciclo em que o
      // vínculo sumir. Ao passar de `EXCLUSAO_AVISO_CICLOS` ela é sinalizada no log e na saúde da batida
      // (`exclusoesBloqueadas`), para a distribuição ver o impedimento.
      if (e.code === '23503') {
        const n = (x.n ?? 0) + 1;
        if (n % EXCLUSAO_AVISO_CICLOS === 0)
          console.warn(`  exclusão ${x.tabela}/${x.id} bloqueada há ${n} ciclos por um vínculo (${e.constraint || e.message}) — continua na fila e entra quando o vínculo sumir`);
        resta.push({ ...x, n });
      } else console.warn(`  exclusão ${x.tabela}/${x.id} descartada: ${e.code || ''} ${e.message}`);
    }
  }
  if (resta.length || fila.length) {
    // Todas (sem o teto de 5.000 — EDGE-R2-05) e pela conexão da transação: o cursor só anda com a fila gravada. Saem só as
    // que foram LIDAS acima (rodada 3) — as que continuam bloqueadas voltam abaixo, com a tentativa contada.
    await tirarDaFila(exec, 'exclusao', fila);
    await gravarNaFila(exec, 'exclusao', resta.map((x) => ({ tabela: x.tabela, id: x.id, conteudo: { tenant: x.tenant ?? null, em: x.em ?? null }, tentativas: x.n ?? 0 })),
      `on conflict (tipo, tabela, registro_id) do update set conteudo = excluded.conteudo, tentativas = excluded.tentativas, atualizado_em = now()`);
  }
  // EDGE-R4-01: as cópias da mesma linha que ESPERAM o pai (órfãs) ou foram guardadas sem ele (descartadas), na MESMA transação
  // que apagou a linha e grava o cursor.
  try {
    await tirarCopiasPendentes(exec, aplicadas);
  } catch (e) {
    e.copiasPendentes = true; // não engolir: a cópia que ficasse na fila entraria quando o pai chegasse (a página volta inteira)
    throw e;
  }
}

// EDGE-R4-01 (auditoria do edge, rodada 4, 30/11/2026): um pagamento excluído na nuvem REAPARECIA na loja. O pagamento de R$ 17
// chegou antes do pedido e foi para a fila de órfãos (`sync_fila` 'orfao'); a página seguinte trouxe a EXCLUSÃO dele — o
// `aplicarExclusoes` apagava só na tabela de destino (zero linhas: ele não estava lá) e a cópia continuava na fila; quando o
// pedido chegou, a fila tentou de novo e a loja INSERIU o pagamento já excluído. Agora a exclusão tira da fila, pelo id, pela
// tabela e pela empresa, as cópias que ainda esperam ('orfao') e as guardadas sem o pai ('descartado'), na transação do cursor
// (uma queda antes do commit desfaz tudo: a página volta inteira e a exclusão chega de novo). A ORDEM DOS EVENTOS vale: a cópia
// com a versão MAIS NOVA que a exclusão é uma recriação posterior (a linha voltou a existir na nuvem depois de apagada) e fica;
// a de versão igual ou anterior, ou sem versão legível, sai ("a exclusão vence", como na nuvem). A exclusão da fila de
// bloqueadas sem a data (gravada por um daemon anterior) também vence.
const COLUNAS_DA_VERSAO_DA_COPIA = ['updated_at', 'atualizado_em', 'created_at', 'criado_em'];
const UUID_DA_FILA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function quandoTexto(v) {
  if (v == null || v === '') return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
function maisNovo(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}
// A última mudança da cópia que espera: a maior das datas de versão que ela traz (ms), ou null.
function versaoDaCopia(conteudo) {
  let v = null;
  for (const c of COLUNAS_DA_VERSAO_DA_COPIA) {
    const t = conteudo && conteudo[c] != null ? Date.parse(String(conteudo[c])) : NaN;
    if (Number.isFinite(t) && (v == null || t > v)) v = t;
  }
  return v;
}
async function tirarCopiasPendentes(exec, exclusoes) {
  const porLinha = new Map();
  for (const x of exclusoes ?? []) {
    if (!x?.tabela || !UUID_DA_FILA.test(String(x.id ?? ''))) continue;
    porLinha.set(`${x.tabela}|${String(x.id).toLowerCase()}`, x);
  }
  if (!porLinha.size) return 0;
  const lista = [...porLinha.values()];
  const tirar = { orfao: [], descartado: [] };
  const BLOCO = 1000;
  for (let i = 0; i < lista.length; i += BLOCO) {
    const b = lista.slice(i, i + BLOCO);
    const r = await exec.query(
      `select f.tipo, f.tabela, f.registro_id::text as registro_id, f.conteudo
         from sync_fila f
         join unnest($1::text[], $2::uuid[]) as x(tabela, registro_id) on f.tabela = x.tabela and f.registro_id = x.registro_id
        where f.tipo in ('orfao', 'descartado')`,
      [b.map((x) => String(x.tabela)), b.map((x) => String(x.id))],
    );
    for (const c of r.rows) {
      const x = porLinha.get(`${c.tabela}|${String(c.registro_id).toLowerCase()}`);
      if (!x) continue;
      const daCopia = c.conteudo?.tenant_id;
      // Outra empresa com o mesmo id não é a mesma linha.
      if (x.tenant && daCopia && String(daCopia).toLowerCase() !== String(x.tenant).toLowerCase()) continue;
      const em = x.em ? Date.parse(x.em) : NaN;
      const versao = versaoDaCopia(c.conteudo);
      if (Number.isFinite(em) && versao != null && versao > em) continue; // recriada depois da exclusão: fica
      tirar[c.tipo]?.push({ tabela: c.tabela, id: c.registro_id });
    }
  }
  await tirarDaFila(exec, 'orfao', tirar.orfao);
  await tirarDaFila(exec, 'descartado', tirar.descartado);
  const n = tirar.orfao.length + tirar.descartado.length;
  if (n) console.log(`  ${n} cópia(s) pendente(s) de linha(s) excluída(s) na nuvem saíram da fila (EDGE-R4-01)`);
  return n;
}

// Envia UM request de push (assina + POST). Isolado p/ o push mandar em páginas
// menores (evita 413 "request entity too large" quando há muita linha acumulada). Devolve a resposta da nuvem.
async function enviarLote(lote) {
  return enviarLotes([lote]);
}

// O mesmo request com a lista pronta — vazia, ele só prova que a nuvem aceita a credencial
// (`conferirCredencial`).
async function enviarLotes(lotes) {
  // Normaliza via JSON round-trip ANTES de assinar E enviar: assim a nuvem (que
  // recebe o JSON já parseado) assina exatamente a mesma representação (Date→ISO etc.).
  const lotesN = JSON.parse(JSON.stringify(lotes));
  const seq = (Number(await getState('push_seq', '0')) || 0) + 1;
  const ts = new Date().toISOString();
  const sig = assinarSync(TOKEN, seq, ts, lotesN);
  const res = await fetchT(`${CLOUD}/sync/push`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-sync-token': TOKEN,
      'x-sync-seq': String(seq),
      'x-sync-ts': ts,
      'x-sync-sig': sig,
    },
    body: JSON.stringify({ lotes: lotesN }),
  }, PUSH_TIMEOUT_MS);
  if (!res.ok) {
    const err = new Error(`push HTTP ${res.status}: ${await res.text()}`);
    err.status = res.status; // p/ o push classificar definitivo (4xx) × transitório (5xx/429)
    throw err;
  }
  await setState('push_seq', String(seq)); // só avança o seq após sucesso
  return lerRespostaDoEnvio(res);
}

// A resposta da nuvem (`resultado` por tabela, com os `pendentes` — CAR-F-03).
// EDGE-R3-02 (auditoria do edge, rodada 3, 29/11/2026): a conexão que caía DURANTE a leitura do corpo, depois do 200, virava
// `null` aqui — o reenvio lia "nenhum pendente" e TIRAVA da fila o pagamento que a nuvem tinha devolvido em `pendentes` (o
// pai ainda não chegara); o envio normal andava o cursor do mesmo jeito. Agora a falha de transporte e o corpo incompleto
// (JSON que não fecha) são uma confirmação INDETERMINADA: sobe um erro sem `status` — o reenvio deixa o bloco na fila, o
// envio não anda o cursor e o lote volta no próximo ciclo (a nuvem aplica de novo sem duplicar). Só o corpo VAZIO, lido
// inteiro, é a nuvem antiga que responde sem corpo: aí, como antes, `null`.
async function lerRespostaDoEnvio(res) {
  let texto;
  try {
    texto = await res.text();
  } catch (e) {
    const err = new Error(`push: a resposta da nuvem caiu no meio (confirmação indeterminada — o lote volta): ${causaErro(e)}`);
    err.indeterminada = true;
    err.cause = e;
    throw err;
  }
  if (!String(texto ?? '').trim()) return null;
  try {
    return JSON.parse(texto);
  } catch (e) {
    const err = new Error(`push: a resposta da nuvem veio incompleta (${String(texto).length} byte(s); confirmação indeterminada — o lote volta)`);
    err.indeterminada = true;
    err.cause = e;
    throw err;
  }
}

// ===== REENVIO DAS LINHAS QUE ESPERAM O PAI (CAR-F-03 da revisão de 25/11/2026) =====
// A nuvem recusa a linha cujo pai ainda não chegou (23503: o pagamento de um pedido que ficou visível aqui DEPOIS de a
// tabela dos pedidos ser lida neste ciclo) e diz quais foram (`pendentes`). Antes o cursor da tabela andava assim mesmo e a
// linha nunca mais subia — o pedido chegava à nuvem quitado, sem o detalhe das formas. Agora ela fica na `sync_fila`
// (tipo 'reenvio') e sobe de novo no FIM de cada envio, depois de as tabelas-pai terem subido. Até 50 tentativas.
const REENVIO_MAX_TENTATIVAS = 50;

// Grava itens na `sync_fila` em lote (um INSERT por bloco, `unnest` das listas), SEM teto: antes cada lista era cortada em
// 5.000 (`slice(0, 5000)`) e o cursor andava assim mesmo — a 5.001ª linha que esperava o pai (no envio e no recebimento),
// a exclusão bloqueada e a linha descartada sumiam caladas (EDGE-R2-05, auditoria do edge, rodada 2, 29/11/2026).
// `itens` = [{ tabela, id, conteudo (objeto|null), tentativas }]. `conflito` = o `on conflict ...` da chamada.
// A fila do recebimento (órfãos, exclusões) lida pela conexão da TRANSAÇÃO que grava o cursor (EDGE-R2-05, auditoria do edge,
// rodada 3, 29/11/2026). Era lida por OUTRA conexão do pool e qualquer falha (a conexão que caiu — 08006 —, o banco ocupado)
// virava "fila vazia": com um órfão novo na página, o `delete` da fila inteira apagava os 5.000 antigos e o cursor andava — só o
// novo voltava a ser tentado. Agora só a AUSÊNCIA da tabela (42P01, banco anterior à mig 264) vale como fila vazia; qualquer
// outra falha sobe e a página volta inteira (nada apagado, o cursor parado). Num ponto de salvamento: o 42P01 não derruba a
// transação. `exec` sem transação (`emTransacao` falso) lê direto.
async function lerFilaNaTransacao(exec, tipo, colunasSql, emTransacao = true) {
  if (emTransacao) await exec.query('savepoint sp_ler_fila');
  try {
    // `colunasSql` é constante de quem chama (não é entrada de usuário).
    const r = await exec.query(`select ${colunasSql} from sync_fila where tipo = $1`, [tipo]);
    if (emTransacao) await exec.query('release savepoint sp_ler_fila');
    return r.rows;
  } catch (e) {
    if (emTransacao) {
      try { await exec.query('rollback to savepoint sp_ler_fila'); } catch { /* a transação já caiu: a falha original sobe */ }
    }
    if (e?.code === '42P01') return [];
    e.leituraDaFila = true; // quem chama não engole: sem saber o que está na fila, a página não se grava
    throw e;
  }
}

// Tira da fila só as linhas dadas ({ tabela, id }) — as que foram lidas e tratadas; nunca a fila inteira do tipo (EDGE-R2-05).
async function tirarDaFila(exec, tipo, itens) {
  const validos = (itens ?? []).filter((x) => x?.tabela && x?.id);
  const BLOCO = 5000;
  for (let i = 0; i < validos.length; i += BLOCO) {
    const b = validos.slice(i, i + BLOCO);
    await exec.query(
      `delete from sync_fila f
         using unnest($2::text[], $3::uuid[]) as x(tabela, registro_id)
        where f.tipo = $1 and f.tabela = x.tabela and f.registro_id = x.registro_id`,
      [tipo, b.map((x) => String(x.tabela)), b.map((x) => String(x.id))],
    );
  }
}

async function gravarNaFila(exec, tipo, itens, conflito) {
  const BLOCO = 500;
  for (let i = 0; i < itens.length; i += BLOCO) {
    const b = itens.slice(i, i + BLOCO);
    await exec.query(
      `insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas)
       select $1, x.tabela, x.registro_id::uuid, coalesce(x.conteudo, '{}'::jsonb), x.tentativas
         from unnest($2::text[], $3::text[], $4::jsonb[], $5::int[]) as x(tabela, registro_id, conteudo, tentativas)
       ${conflito}`,
      [
        tipo,
        b.map((x) => x.tabela),
        b.map((x) => String(x.id)),
        b.map((x) => (x.conteudo == null ? null : JSON.stringify(x.conteudo))),
        b.map((x) => Number(x.tentativas) || 0),
      ],
    );
  }
}

async function guardarPendentes(tabela, resposta) {
  const ids = resposta?.resultado?.[tabela]?.pendentes;
  if (!Array.isArray(ids) || !ids.length) return 0;
  // Sem teto (EDGE-R2-05): o cursor do envio anda logo depois — a pendente que não fosse gravada aqui não subiria nunca.
  await gravarNaFila(pool, 'reenvio', ids.map((id) => ({ tabela, id, conteudo: null, tentativas: 0 })),
    'on conflict (tipo, tabela, registro_id) do nothing');
  console.warn(`  push: ${ids.length} linha(s) de ${tabela} esperam o pai na nuvem — sobem de novo no fim do envio`);
  return ids.length;
}

// As tabelas cujo envio ESPERA a reconciliação (o `updated_at` local é artificial — `sync-reconciliacao.mjs`). As filas
// (`reenvio`, `recusada`, `reenvio_esgotado`) as deixam de fora JÁ NA CONSULTA: antes liam "os primeiros 1.000 por tabela" e
// pulavam os da tabela em espera depois — 1.000 dela na frente e a linha de outra tabela nunca era tentada (EDGE-R2-12, V84).
async function tabelasEmEspera(fila) {
  const lista = [];
  for (const t of Object.keys(fila ?? {})) if ((await recon.modoPush(t, fila)) === 'esperar') lista.push(t);
  return lista;
}

// Divide as linhas em blocos de até `maxLinhas` E até `maxBytes` de JSON (uma linha maior que o teto vai sozinha): o
// reenvio dos que esperavam o pai mandava ATÉ 1.000 linhas numa requisição só — mil pedidos de ~12 KiB passavam dos 10 MiB
// que a API aceita, a requisição era recusada inteira em todo ciclo e as mil ficavam na fila para sempre (EDGE-R2-03).
const REENVIO_MAX_BYTES = Number(process.env.SYNC_PUSH_MAX_BYTES || 4 * 1024 * 1024);
function emBlocos(linhas, maxLinhas, maxBytes = REENVIO_MAX_BYTES) {
  const blocos = [];
  let atual = [];
  let bytes = 0;
  for (const l of linhas) {
    const tam = Buffer.byteLength(JSON.stringify(l));
    if (atual.length && (atual.length >= maxLinhas || bytes + tam > maxBytes)) {
      blocos.push(atual);
      atual = [];
      bytes = 0;
    }
    atual.push(l);
    bytes += tam;
  }
  if (atual.length) blocos.push(atual);
  return blocos;
}

// EDGE-R1-80 (auditoria do edge, PDF 345cb252, 07/12/2026): a VERSÃO da linha viajava em MILISSEGUNDO — o `Date` do pg pelo
// JSON — e o banco guarda MICROSSEGUNDO. A comanda editada na nuvem às 15:00:00.123100 e aqui às .123900 (o mesmo milissegundo)
// subia como .123: a nuvem comparava .123100 < .123000, IGNORAVA a edição daqui (a mais nova) e ficava com o texto antigo; a
// conferência por id mandava o mesmo .123 e dizia "nada falta" (a descarga liberava apagar o banco com a edição). Agora cada
// coluna de versão sai do banco como TEXTO com o microssegundo, em UTC (`2026-12-07T15:00:00.123900Z`: o Postgres e o
// `Date.parse` leem), na MESMA consulta do conteúdo — nunca relida depois: outra leitura casaria o conteúdo velho com a versão
// nova — e viaja assim no envio, nos reenvios e nas duas conferências: o mesmo valor que a nuvem compara no desempate (V66).
const COLUNAS_DE_VERSAO_DO_ENVIO = ['updated_at', 'atualizado_em', 'created_at', 'criado_em'];
const AUX_VERSAO_INTEGRAL = '__versao_integral_';
const versaoIntegralSql = (expr) => `to_char((${expr})::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
// `, to_char(...) as "__versao_integral_<coluna>"` — uma por coluna de versão que a tabela tem (`locais`). `apelido`: o da
// subconsulta.
function versoesIntegraisNoSelect(locais, apelido = null) {
  return COLUNAS_DE_VERSAO_DO_ENVIO.filter((c) => locais?.has(c))
    .map((c) => `, ${versaoIntegralSql(apelido ? `${apelido}.${q(c)}` : q(c))} as ${q(AUX_VERSAO_INTEGRAL + c)}`)
    .join('');
}
// A linha como sobe: cada coluna de versão com o texto integral lido junto; as auxiliares saem (uma cópia).
function comVersaoIntegral(row) {
  const c = { ...row };
  for (const k of Object.keys(c)) {
    if (!k.startsWith(AUX_VERSAO_INTEGRAL)) continue;
    const col = k.slice(AUX_VERSAO_INTEGRAL.length);
    if (c[k] != null && col in c) c[col] = c[k];
    delete c[k];
  }
  return c;
}
// As linhas pelo id (`linhasPorId`) com a versão integral, numa consulta só (subconsulta: o mesmo instantâneo). `locais` = as
// colunas da tabela, lidas ANTES (quem está numa transação não usa o pool dentro dela — V136).
async function linhasPorIdComVersao(exec, tabela, tipo, ids, locais) {
  const extras = versoesIntegraisNoSelect(locais, 'x');
  if (!extras) return linhasPorId(exec, tabela, tipo, ids);
  const c = consultaDasLinhasPorId(tabela, tipo, ids);
  return (await exec.query(`select x.*${extras} from (${c.texto}) x`, c.valores)).rows.map(comVersaoIntegral);
}

async function reenviarPendentes(fila) {
  let r;
  try {
    // A tabela em espera fica de fora da consulta (EDGE-R2-12) e os menos tentados por último vêm primeiro (a que continua
    // esperando o pai ganha `atualizado_em` novo e vai para o fim): mil que não sobem não seguram as outras.
    r = await pool.query(
      `select tabela, registro_id, tentativas from sync_fila
        where tipo = 'reenvio' and tabela <> all($1::text[])
        order by atualizado_em, tabela, registro_id limit 1000`,
      [await tabelasEmEspera(fila)],
    );
  } catch (e) {
    // Só o banco antigo SEM a fila (42P01) é "nada a reenviar". EDGE-R1-92 (auditoria do edge, PDF 345cb252, 07/12/2026): qualquer
    // falha da leitura (57014 tempo esgotado, conexão caída, trava) também virava 0 — o mesmo retorno da fila vazia — e o ciclo
    // registrava "sync ok" com as linhas que esperavam o pai paradas na fila. Agora a falha sobe: o ciclo registra a falha (saúde,
    // `sync_falhando_desde`) e tenta de novo no próximo; na descarga, sai 1 e o banco fica (V140, como o EDGE-R1-71).
    if (e?.code === '42P01') return 0;
    throw new Error(`reenvio: a fila dos que esperam o pai (sync_fila) não pôde ser lida — ${e?.message ?? e}`, { cause: e });
  }
  if (!r.rows.length) return 0;
  const porTabela = new Map();
  for (const x of r.rows) {
    if (!porTabela.has(x.tabela)) porTabela.set(x.tabela, []);
    porTabela.get(x.tabela).push(x);
  }
  const PUSH_MAX = Number(process.env.SYNC_PUSH_MAX_LINHAS || 200);
  let total = 0;
  for (const [tabela, todosItens] of porTabela) {
    const modo = await recon.modoPush(tabela, fila);
    if (modo === 'esperar') continue;
    const tirar = Array.isArray(modo) ? modo : null;
    const ids = todosItens.map((x) => String(x.registro_id));
    const todasLinhas = (await linhasPorIdComVersao(pool, tabela, await tipoDoId(tabela), ids, await colunas(tabela))).map((row) => {
      const c = { ...row };
      if (tirar) for (const k of tirar) delete c[k];
      return c;
    });
    const achadasTodas = new Set(todasLinhas.map((l) => String(l.id)));
    // A que não existe mais aqui sai da fila (não há o que levar) — todas numa escrita só (DES-R1-03).
    await tirarDaFila(
      pool,
      'reenvio',
      todosItens.filter((x) => !achadasTodas.has(String(x.registro_id))).map((x) => ({ tabela, id: String(x.registro_id) })),
    );
    // A linha que a nuvem recusa pelo CONTEÚDO (4xx — 422 de uma linha "veneno", 413 da linha maior que o limite da API):
    // vira 'recusada' (trava a reinstalação com o motivo certo, como no envio normal) e sai do reenvio. A falha ao gravar a
    // recusa sobe (EDGE-R1-02): a linha continua no reenvio.
    const recusar = async (id, e) => {
      console.error(`[reenvio dead-letter] ${tabela} id=${id} — recusada pela nuvem (HTTP ${e?.status}): ${String(e?.message ?? '').slice(0, 160)}`);
      await guardarRecusada(tabela, id, e?.status, e?.message);
      await pool.query(`delete from sync_fila where tipo = 'reenvio' and tabela = $1 and registro_id = $2`, [tabela, id]);
    };
    // EDGE-R2-03: em blocos do tamanho do envio normal (linhas E bytes), cada resposta tratada com o seu bloco.
    for (const bloco of emBlocos(todasLinhas, PUSH_MAX)) {
    // Os envios deste bloco: o bloco inteiro; recusado pelo conteúdo, linha a linha (só a recusada fica de fora).
    const envios = [];
    try {
      envios.push({ linhas: bloco, resposta: await enviarLote({ tabela, linhas: bloco }) });
    } catch (e) {
      // 5xx, rede, 401, 408, 429: o bloco fica na fila, do jeito que estava, para o próximo ciclo.
      if (!recusaDoConteudo(e)) {
        console.warn(`  reenvio de ${tabela} (${bloco.length} linha(s)) fica para o próximo ciclo: ${e?.message ?? e}`);
        continue;
      }
      // DP-3 (conferência da rodada 2 do edge, 30/11/2026): o 4xx do conteúdo caía no mesmo `continue` — sem isolar, sem
      // contar tentativa: uma linha "veneno" segurava as outras do bloco para sempre (o cursor já tinha passado delas; só o
      // reenvio as leva), e a descarga travava dizendo "esperam o pai na nuvem".
      if (bloco.length === 1) {
        await recusar(String(bloco[0].id), e);
        continue;
      }
      console.warn(`  reenvio de ${tabela}: bloco de ${bloco.length} linha(s) recusado (HTTP ${e.status}) — linha a linha para isolar a recusada`);
      for (const linha of bloco) {
        try {
          envios.push({ linhas: [linha], resposta: await enviarLote({ tabela, linhas: [linha] }) });
        } catch (e1) {
          if (!recusaDoConteudo(e1)) {
            console.warn(`  reenvio de ${tabela}: o resto do bloco fica para o próximo ciclo: ${e1?.message ?? e1}`);
            break;
          }
          await recusar(String(linha.id), e1);
        }
      }
    }
    for (const { linhas, resposta } of envios) {
    const achadas = new Set(linhas.map((l) => String(l.id)));
    const itens = todosItens.filter((x) => achadas.has(String(x.registro_id)));
    const aindaPendentes = new Set((resposta?.resultado?.[tabela]?.pendentes ?? []).map(String));
    // DES-R1-03 (auditoria de desempenho, rodada 1, 05/12/2026): uma escrita POR LINHA na fila — mil confirmações eram mil
    // `delete`, justamente ao drenar o acúmulo. Agora cada resposta separa as linhas em três grupos e grava cada grupo numa
    // escrita só, com as mesmas regras de antes: a confirmada sai; a que ainda espera o pai ganha uma tentativa (a conta é a
    // de cada linha: `tentativas + 1` no banco); a que chega à 50ª vira 'reenvio_esgotado'.
    const confirmadas = [];
    const maisUmaTentativa = [];
    const esgotadas = [];
    for (const x of itens) {
      const id = String(x.registro_id);
      if (!aindaPendentes.has(id)) confirmadas.push({ tabela, id });
      else if ((x.tentativas ?? 0) + 1 < REENVIO_MAX_TENTATIVAS) maisUmaTentativa.push(id);
      else esgotadas.push(id);
    }
    await tirarDaFila(pool, 'reenvio', confirmadas);
    if (maisUmaTentativa.length) {
      await pool.query(
        `update sync_fila f set tentativas = f.tentativas + 1, atualizado_em = now()
           from unnest($2::uuid[]) as x(registro_id)
          where f.tipo = 'reenvio' and f.tabela = $1 and f.registro_id = x.registro_id`,
        [tabela, maisUmaTentativa],
      );
    }
    if (esgotadas.length) {
      // EDGE-R1-01 (auditoria do edge, 28/11/2026): a linha que esgotou o reenvio NUNCA chegou à nuvem. Antes ela saía da fila
      // e o --descarregar do instalador liberava apagar o banco com ela. Agora fica marcada ('reenvio_esgotado') até subir ou
      // alguém intervir — e trava o apagamento.
      for (const id of esgotadas)
        console.warn(`  reenvio ${tabela}/${id} esgotado depois de ${REENVIO_MAX_TENTATIVAS} tentativas: o pai não chegou à nuvem — fica na fila (trava a reinstalação limpa)`);
      await pool.query(
        `delete from sync_fila f using unnest($2::uuid[]) as x(registro_id)
          where f.tipo = 'reenvio_esgotado' and f.tabela = $1 and f.registro_id = x.registro_id`,
        [tabela, esgotadas],
      );
      await pool.query(
        `update sync_fila f set tipo = 'reenvio_esgotado', atualizado_em = now()
           from unnest($2::uuid[]) as x(registro_id)
          where f.tipo = 'reenvio' and f.tabela = $1 and f.registro_id = x.registro_id`,
        [tabela, esgotadas],
      );
    }
    total += linhas.length;
    } // fim de cada envio do bloco (DP-3)
    } // fim do bloco (EDGE-R2-03)
  }
  return total;
}

// Cursor do push = "<ISO>|<id>" (keyset composto). Compat: cursores antigos são só o ISO —
// parseia como {ts, id=nil} (re-envia no máx. as linhas do mesmo ts uma vez; a nuvem deduplica).
function parseCursorPush(s) {
  const str = String(s ?? '');
  const i = str.indexOf('|');
  if (i < 0) return { ts: str || '1970-01-01T00:00:00Z', id: '00000000-0000-0000-0000-000000000000' };
  return { ts: str.slice(0, i), id: str.slice(i + 1) || '00000000-0000-0000-0000-000000000000' };
}

// A nuvem recusou por causa do CONTEÚDO do lote (4xx) — e só aí vale isolar linha a linha. Fora
// disso o envio PARA: 5xx/rede/429/408 são passageiros (o lote volta no próximo ciclo), e o 401 é
// recusa da REQUISIÇÃO inteira — credencial trocada ou revogada (o servidor da loja foi para outra
// máquina), assinatura, relógio. Tratado como "linha veneno", o 401 voltava em cada linha, uma
// requisição por linha do banco inteiro, e o cursor AVANÇAVA sem nada ter subido: o
// --descarregar do instalador levou 14 min assim na loja, em 29/09 (ERR-123).
function recusaDoConteudo(e) {
  const st = e?.status;
  return typeof st === 'number' && st >= 400 && st < 500 && st !== 401 && st !== 408 && st !== 429;
}

// A frase da nuvem ("Token de sync inválido.") no lugar do JSON cru do erro do push.
function motivoDaNuvem(e) {
  const bruto = String(e?.message ?? '').replace(/^push HTTP \d+:\s*/, '');
  try {
    const j = JSON.parse(bruto);
    const m = Array.isArray(j?.message) ? j.message.join('; ') : j?.message;
    if (m) return `HTTP ${e?.status}: ${m}`;
  } catch { /* não era JSON */ }
  return `HTTP ${e?.status}: ${bruto.slice(0, 160)}`;
}

// Reenvia um lote REJEITADO (4xx do conteúdo) linha a linha, isolando a "veneno": as boas sobem;
// a que ainda falhar 4xx é logada (DEAD-LETTER) e pulada; 5xx/rede/401 no meio → para (o cursor já
// persistido reflete o progresso, retoma no próximo ciclo). Persiste o cursor por linha PROCESSADA.
let deadLetters = 0; // linhas puladas por 4xx (o --descarregar não pode apagar o banco com isso)
// O envio desta rodada ficou para o próximo ciclo (429 "em curso" ou passou do tempo — `sync-push-ritmo.mjs`, ERR-278):
// { tabela, motivo } ou null. O ciclo não conta como falha; o --descarregar NÃO apaga o banco com isso.
let envioAdiado = null;
// Lote de cada tabela depois de um envio que passou do tempo (metade, até o piso); volta a crescer quando dá certo.
const loteDaTabela = new Map();
async function enviarLinhaALinha(t, linhas, enviadas, chave, cursorDe) {
  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    try {
      await guardarPendentes(t.tabela, await enviarLote({ tabela: t.tabela, linhas: [enviadas[i]] })); // CAR-F-03
    } catch (e) {
      const st = e?.status;
      if (!recusaDoConteudo(e)) throw e; // para; retoma no próximo ciclo sem perder posição
      deadLetters++;
      console.error(
        `[push dead-letter] ${t.tabela} id=${linha.id} cursor=${cursorDe(linha)} — PULADA (HTTP ${st}): ${String(e?.message ?? '').slice(0, 160)}`,
      );
      await guardarRecusada(t.tabela, linha.id, st, e?.message); // EDGE-R1-02: a lembrança dura além deste processo
    }
    await setState(chave, cursorDe(linha));
  }
}

// EDGE-R1-02 (auditoria do edge, 28/11/2026): a linha recusada pela nuvem (4xx do conteúdo) é PULADA e o cursor anda. Antes só
// o contador `deadLetters`, EM MEMÓRIA, lembrava dela — e o --descarregar do instalador roda num processo NOVO: contava 0 e
// liberava apagar o banco com a linha que nunca chegou à nuvem. Agora ela fica na `sync_fila` (tipo 'recusada'; tabela local,
// descartável, não sincroniza) até subir — o --descarregar tenta de novo e não libera o apagamento enquanto sobrar alguma.
// EDGE-R1-02, reteste da rodada 2 (29/11/2026): a falha AO GRAVAR a recusa era engolida aqui (só um log) e o chamador andava
// o cursor assim mesmo — a linha recusada ficava sem lembrança nenhuma: o processo seguinte (o --descarregar do instalador)
// contava 0 e liberava apagar o banco. Agora a falha SOBE: o cursor não anda (o `setState` vem depois) e a linha é enviada de
// novo no próximo ciclo, quando a recusa é gravada. Gravar a lembrança vem SEMPRE antes de andar o cursor.
async function guardarRecusada(tabela, id, status, motivo) {
  try {
    await pool.query(
      `insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas)
       values ('recusada', $1, $2, $3::jsonb, 1)
       on conflict (tipo, tabela, registro_id) do update
         set tentativas = sync_fila.tentativas + 1, conteudo = excluded.conteudo, atualizado_em = now()`,
      [tabela, String(id), JSON.stringify({ status: status ?? null, motivo: String(motivo ?? '').slice(0, 300) })],
    );
  } catch (e) {
    console.error(`  [push dead-letter] não consegui guardar a recusa de ${tabela}/${id} na fila — o cursor NÃO anda: ${e?.message ?? e}`);
    throw e;
  }
}

// O que a fila ainda prende — e o apagamento do banco não pode acontecer com isso (EDGE-R1-01 e EDGE-R1-02):
// 'reenvio' (espera o pai na nuvem), 'reenvio_esgotado' (desistiu de esperar) e 'recusada' (a nuvem recusou o conteúdo).
// Sem a fila (banco anterior à mig 264) não há nada nela; qualquer outro erro sobe (não conseguir contar BLOQUEIA).
const FILA_QUE_PRENDE = ['reenvio', 'reenvio_esgotado', 'recusada'];
async function linhasPresasNaFila() {
  try {
    const r = await pool.query(
      `select tipo, tabela, count(*)::int as n from sync_fila where tipo = any($1::text[]) group by 1, 2 order by 1, 2`,
      [FILA_QUE_PRENDE],
    );
    return r.rows;
  } catch (e) {
    if (e?.code === '42P01') return [];
    throw e;
  }
}

// Uma tentativa EXPLÍCITA das linhas recusadas e das que esgotaram o reenvio (usada pelo --descarregar): a que a nuvem aceita
// agora sai da fila; a que ela ainda recusa (ou ainda espera o pai) fica, com a tentativa contada. Falha de rede/5xx/401 sobe.
// Só as que entraram na fila ANTES de `antesDe` (as recusadas agora mesmo, neste envio, não se repetem na hora).
async function reprocessarFilaPresa(fila, antesDe) {
  // EDGE-R2-12: a tabela em espera fica fora JÁ na consulta, e as páginas seguem por (tabela, registro_id) até o fim — antes
  // eram sempre "os primeiros 1.000 por tabela": mil de uma tabela em espera (pulados um a um) e a de outra tabela, depois
  // dela na ordem, nunca era tentada.
  const emEspera = await tabelasEmEspera(fila);
  const linhas = [];
  let depoisDe = { tabela: '', id: '00000000-0000-0000-0000-000000000000', tipo: '' };
  for (;;) {
    let r;
    try {
      r = await pool.query(
        `select tipo, tabela, registro_id from sync_fila
          where tipo in ('recusada', 'reenvio_esgotado') and atualizado_em < $1
            and tabela <> all($2::text[])
            and (tabela, registro_id, tipo) > ($3::text, $4::uuid, $5::text)
          order by tabela, registro_id, tipo limit 1000`,
        [antesDe, emEspera, depoisDe.tabela, depoisDe.id, depoisDe.tipo],
      );
    } catch (e) {
      if (e?.code === '42P01') return 0;
      throw e;
    }
    if (!r.rows.length) break;
    linhas.push(...r.rows);
    const ultima = r.rows[r.rows.length - 1];
    depoisDe = { tabela: String(ultima.tabela), id: String(ultima.registro_id), tipo: String(ultima.tipo) };
    if (r.rows.length < 1000) break;
  }
  let subiram = 0;
  for (const x of linhas) {
    const tabela = String(x.tabela);
    const id = String(x.registro_id);
    if (!/^[a-z_][a-z0-9_]*$/.test(tabela) || !PUSH_TABLES.some((t) => t.tabela === tabela)) continue; // só tabela que sobe
    const modo = await recon.modoPush(tabela, fila);
    if (modo === 'esperar') continue;
    const tirar = Array.isArray(modo) ? modo : null;
    // DES-R1-26 (auditoria de desempenho, rodada 2, 05/12/2026): a linha pelo id no TIPO da coluna (`linhasPorId`, a chave
    // primária, como o reenvio do DES-R1-04) — o `id` convertido em texto lia a tabela inteira para cada linha presa (60 mil
    // comandas por pendência). O id fora da forma canônica do uuid não casava pelo texto e continua sem casar (sai da fila como
    // "não existe mais aqui"); id de outro tipo segue pelo texto, como antes.
    // EDGE-R1-80 (lateral C-L1, 08/12/2026): com a versão INTEIRA lida na mesma consulta do conteúdo (`linhasPorIdComVersao`) —
    // pelo `Date` do pg ela subia cortada no milissegundo (.123900 → .123) e a nuvem, com .123100, ficava com a dela.
    const achada = (await linhasPorIdComVersao(pool, tabela, await tipoDoId(tabela), [id], await colunas(tabela)))[0];
    if (!achada) {
      // A linha não existe mais aqui: não há o que levar à nuvem.
      await pool.query(`delete from sync_fila where tipo = $1 and tabela = $2 and registro_id = $3`, [x.tipo, tabela, id]);
      continue;
    }
    const linha = { ...achada };
    if (tirar) for (const k of tirar) delete linha[k];
    try {
      const resposta = await enviarLote({ tabela, linhas: [linha] });
      const esperaPai = (resposta?.resultado?.[tabela]?.pendentes ?? []).map(String).includes(id);
      if (esperaPai) {
        await pool.query(
          `update sync_fila set tentativas = tentativas + 1, atualizado_em = now() where tipo = $1 and tabela = $2 and registro_id = $3`,
          [x.tipo, tabela, id],
        );
        continue;
      }
      await pool.query(`delete from sync_fila where tipo = $1 and tabela = $2 and registro_id = $3`, [x.tipo, tabela, id]);
      subiram++;
    } catch (e) {
      if (!recusaDoConteudo(e)) throw e;
      await guardarRecusada(tabela, id, e?.status, e?.message);
      if (x.tipo !== 'recusada')
        await pool.query(`delete from sync_fila where tipo = $1 and tabela = $2 and registro_id = $3`, [x.tipo, tabela, id]);
    }
  }
  return subiram;
}

// Relógio MUITO fora trava o envio: a regra "a mais nova vence" compara o updated_at gravado
// pelo relógio DESTE PC com o da nuvem. Com horas de diferença, cada linha enviada pode
// descartar em silêncio a versão certa do outro lado (é o problema que os relógios lógicos
// híbridos resolvem). Preferimos SEGURAR o envio e gritar a corromper o histórico; o pull
// continua, então a loja segue recebendo.
const RELOGIO_TRAVA_S = Number(process.env.SYNC_RELOGIO_TRAVA_S || 900);
async function relogioConfiavel() {
  const d = Number(await getState('relogio_desvio_s', '0')) || 0;
  if (Math.abs(d) <= RELOGIO_TRAVA_S) return true;
  console.error(
    `  ⛔ envio SUSPENSO: relógio ${Math.abs(d)}s ${d > 0 ? 'adiantado' : 'atrasado'} — acerte a data/hora do Windows; nada é enviado até normalizar (o recebimento continua).`,
  );
  try { await reportarTelemetria('sync', 'relogio_trava', `push suspenso: desvio de ${d}s`); } catch { /* best-effort */ }
  return false;
}

async function push(limiteMs = null) {
  envioAdiado = null;
  if (!(await relogioConfiavel())) return 0;
  // Páginas pequenas: cada tabela sobe em blocos de PUSH_MAX linhas, UM request por
  // bloco. Menos chance de 413 e progresso persistido (o cursor só avança após o
  // request do bloco dar certo — se cair no meio, retoma de onde parou).
  const PUSH_MAX = Number(process.env.SYNC_PUSH_MAX_LINHAS || 200);
  // TIME-BOX: o push NÃO pode monopolizar o ciclo. Sem isto, empurrar um backlog grande
  // (ex.: re-push das ~25k linhas do snapshot) rodava minutos numa chamada só e o PULL não
  // rodava nesse tempo → pedido novo não descia. Fatia de 20s por ciclo; o cursor persiste
  // (setState por bloco), então o próximo ciclo continua de onde parou.
  const PUSH_LIMITE_MS = limiteMs ?? Number(process.env.SYNC_PUSH_LIMITE_MS || 20000);
  const push_inicio = Date.now();
  let total = 0;
  let fila;
  try {
    fila = await recon.fila();
  } catch (e) {
    // EDGE-R1-71 (auditoria do edge, rodada 1 do prompt único, 04/12/2026): a falha na leitura da fila da reconciliação virava
    // "fila vazia" — a tabela que espera a reconciliação subia inteira com o valor local (por cima do da nuvem) e o cursor
    // andava. Sem saber o que espera, NADA sobe agora: o envio fica para o próximo ciclo, com todos os cursores parados (a
    // descarga sai 1). Só a tabela de estado ausente (42P01) vale como fila vazia (`sync-reconciliacao.mjs`).
    envioAdiado = { tabela: 'o envio de todas as tabelas', motivo: `a fila da reconciliação não pôde ser lida — ${e?.message ?? e}` };
    console.warn(`  push: ${envioAdiado.tabela} fica para o próximo ciclo (${envioAdiado.motivo})`);
    return 0;
  }
  for (const t of PUSH_TABLES) {
    const locais = await colunas(t.tabela);
    if (!locais.size) continue;
    // Reconciliação em curso nesta tabela: espera, ou sobe sem as colunas que este servidor
    // ainda não recebeu da nuvem (senão sobrescreveria a nuvem com vazio).
    const modo = await recon.modoPush(t.tabela, fila);
    if (modo === 'esperar') continue;
    const tirar = Array.isArray(modo) ? modo : null;
    // EDGE-R1-80: as versões vão com o microssegundo lido na mesma consulta (`comVersaoIntegral`).
    const versoesIntegrais = versoesIntegraisNoSelect(locais);
    const semColunas = (rows) =>
      rows.map((row) => {
        const c = comVersaoIntegral(row);
        delete c.__kc_push; // auxiliar do cursor, não é coluna
        if (tirar) for (const k of tirar) delete c[k];
        return c;
      });
    // Banco sem a coluna de cursor (instalação antiga: ex. compra_item antes da mig 243, no
    // --descarregar do instalador) → keyset só por id, com estado próprio.
    const porId = !locais.has(t.cursor);
    const chave = porId ? `push_${t.tabela}__id` : `push_${t.tabela}`;
    // Cursor em TEXTO do próprio Postgres (precisão de microssegundo). Antes passava por Date
    // do JS (milissegundo): a última linha de cada página tinha valor maior que o cursor
    // truncado e era REENVIADA em todo ciclo, para sempre.
    const cursorDe = (row) => (porId ? String(row.id) : `${row.__kc_push}|${row.id}`);
    let cur = await getState(chave, porId ? '' : '1970-01-01T00:00:00Z');
    // EDGE-R2-02: o teto de 10.000 páginas (2 milhões de linhas no lote padrão) também valia no --descarregar, que roda
    // sem limite de tempo — a tabela parava no teto com linha depois do cursor e o instalador recebia 0 ("tudo na nuvem").
    // Sem limite de tempo (a descarga) não há teto de páginas: o keyset sempre anda e a trava abaixo para se não andar.
    const maxPaginas = Number.isFinite(PUSH_LIMITE_MS) ? Number(process.env.SYNC_PUSH_MAX_PAGINAS || 10000) : Number.POSITIVE_INFINITY;
    for (let pagina = 0; pagina < maxPaginas; pagina++) {
      const cursorNoComeco = cur;
      const filtro = t.filtro ? ` and (${t.filtro})` : ''; // constante do PUSH_TABLES, não é entrada de usuário
      // O lote desta tabela: o de sempre, ou menor depois de um envio que passou do tempo (ERR-278).
      const lim = Math.min(PUSH_MAX, loteDaTabela.get(t.tabela) ?? PUSH_MAX);
      let r;
      // O cadastro de insumo e as entradas dos insumos novos na MESMA fotografia, para subirem juntos (`custo-da-nuvem.mjs`).
      const foto = t.tabela === 'item_estoque' && !porId ? await abrirFotografia(pool) : null;
      if (porId) {
        r = await pool.query(
          `select *${versoesIntegrais} from ${q(t.tabela)} where ${q('id')}::text > $1${filtro} order by ${q('id')}::text asc limit $2`,
          [cur, lim],
        );
      } else {
        const { ts, id } = parseCursorPush(cur);
        // Keyset COMPOSTO (cursor, id) — mesma forma expandida/sargável do PULL da nuvem. SEM o
        // desempate por id, ≥PUSH_MAX linhas com o MESMO timestamp na fronteira da página eram
        // PULADAS pra sempre (perda silenciosa): now()=início da tx → uma transação grande
        // (audit_log, movimento_estoque, comanda_item…) gera muitos timestamps idênticos.
        r = await (foto ?? pool).query(
          `select *, ${q(t.cursor)}::text as __kc_push${versoesIntegrais} from ${q(t.tabela)}
             where (${q(t.cursor)} > $1::timestamptz
                    or (${q(t.cursor)} = $1::timestamptz and ${q('id')} > $2))${filtro}
             order by ${q(t.cursor)} asc, ${q('id')} asc limit $3`,
          [ts, id, lim],
        );
      }
      // As entradas dos insumos novos vão TODAS nesta requisição, em lotes (EST-R2-01, rodada 4 — `custo-da-nuvem.mjs`). Passou do
      // teto por requisição: lê a página de novo com a metade dos insumos (a fotografia já soltou a conexão); um insumo sozinho
      // acima do teto sobe como antes, com aviso.
      let entradasDosNovos = [];
      if (foto) {
        const lidas = await foto.lerEntradasDosNovos(r.rows, parseCursorPush(cur).ts);
        const menor = lidas.excedeu ? paginaMenor(r.rows.length) : null;
        if (menor) {
          loteDaTabela.set(t.tabela, menor);
          pagina--;
          continue;
        }
        if (lidas.excedeu)
          console.warn(`  push: item_estoque — as entradas de um insumo novo passam de ${TETO_ENTRADAS_POR_ENVIO}; o cadastro sobe sem elas`);
        entradasDosNovos = entradasNoModo(lidas.linhas, await recon.modoPush('movimento_estoque', fila));
      }
      if (!r.rows.length) break;
      const enviadas = semColunas(r.rows);
      // 429 "em curso" ou o envio passou do tempo: o lote fica para o próximo ciclo, com o cursor parado — não é falha
      // (ERR-278). Passou do tempo: a próxima tentativa desta tabela vai com a metade das linhas.
      const adiar = (e) => {
        const motivo = motivoDoAdiamento(e?.status, causaErro(e));
        if (!motivo) return false;
        if (ehTempoEsgotado(causaErro(e))) loteDaTabela.set(t.tabela, loteDepoisDoTempoEsgotado(lim));
        envioAdiado = { tabela: t.tabela, motivo };
        console.warn(`  push: ${t.tabela} fica para o próximo ciclo (${motivo}; lote de ${lim}) — ${total} linha(s) já enviada(s)`);
        return true;
      };
      try {
        const resposta = entradasDosNovos.length
          ? await enviarLotes([{ tabela: t.tabela, linhas: enviadas }, ...lotesDasEntradas(entradasDosNovos)])
          : await enviarLote({ tabela: t.tabela, linhas: enviadas });
        // As linhas que a nuvem recusou por falta do pai vão para o reenvio ANTES de o cursor andar (CAR-F-03).
        await guardarPendentes(t.tabela, resposta);
        if (entradasDosNovos.length) await guardarPendentes('movimento_estoque', resposta);
        const ultima = r.rows[r.rows.length - 1]; // ordenado pelo keyset → a última é o máximo
        cur = cursorDe(ultima);
        await setState(chave, cur);
        if (lim < PUSH_MAX) loteDaTabela.set(t.tabela, loteDepoisDoSucesso(lim, PUSH_MAX));
      } catch (e) {
        const st = e?.status;
        if (adiar(e)) return total;
        // 5xx/rede ou 401 (credencial/requisição recusada): para e re-tenta o LOTE no próximo ciclo, sem mexer no
        // cursor (ERR-123).
        if (!recusaDoConteudo(e)) throw e;
        // DEFINITIVO (4xx do conteúdo): o lote tem uma linha "veneno" que travava a tabela + as posteriores.
        // Isola linha a linha (as boas sobem; a veneno vira dead-letter e é pulada) — não bloqueia
        // o resto do sync (vendas de outras tabelas continuam subindo).
        console.warn(`  push: lote de ${t.tabela} rejeitado (HTTP ${st}) — reenviando linha a linha p/ isolar a veneno`);
        try {
          await enviarLinhaALinha(t, r.rows, enviadas, chave, cursorDe);
        } catch (e2) {
          if (adiar(e2)) return total;
          throw e2;
        }
        cur = await getState(chave, cur); // recarrega o cursor avançado pelo row-by-row
      }
      total += r.rows.length;
      // O cursor TEM de andar a cada página (o keyset garante); se não andou, parar — sem isto, sem teto de páginas, seria um
      // laço sem fim. O que ficou depois do cursor a conferência da descarga acusa (`linhasDepoisDoCursor`).
      if (cur === cursorNoComeco) throw new Error(`push: o cursor de ${t.tabela} não andou na página ${pagina + 1} — envio interrompido`);
      if (Date.now() - push_inicio > PUSH_LIMITE_MS) {
        console.log(`  push: fatia de ${PUSH_LIMITE_MS}ms atingida (${total} linha(s)) — libera o ciclo; continua no próximo`);
        return total;
      }
      if (r.rows.length < lim) break; // última página desta tabela
    }
  }
  // As que esperavam o pai: sobem DEPOIS de todas as tabelas (o pai já subiu neste envio) — CAR-F-03.
  total += await reenviarPendentes(fila);
  // EDGE-R1-51: o que o cursor já passou e não chegou à nuvem (a transação que confirmou depois de outra mais nova já ter subido)
  // — a conferência pelo id, de tempos em tempos, só na operação normal e só com o envio em dia (a descarga confere tudo).
  if (Number.isFinite(PUSH_LIMITE_MS)) total += await conferirEnvioContinuo(fila);
  return total;
}

const GRACE_MS = (Number(process.env.LICENSE_GRACE_DAYS) || 30) * 86400000;

// Várias chaves do `sync_state` numa instrução só — várias linhas no mesmo `insert … on conflict`: tudo ou nada. Com `setState`
// soltos, a falha no meio deixava a marca nova com o motivo de antes (EDGE-R1-103) ou a versão nova com as notas e o endereço da
// anterior (K-L1, a mistura do EDGE-R1-126). A mesma forma do `EdgeService.gravarOferta` da API.
async function gravarEstados(valores) {
  const chaves = Object.keys(valores);
  if (!chaves.length) return;
  const linhas = chaves.map((_, i) => `($${2 * i + 1}, $${2 * i + 2})`).join(', ');
  await pool.query(
    `insert into sync_state(chave,valor) values ${linhas} on conflict(chave) do update set valor=excluded.valor`,
    chaves.flatMap((k) => [k, String(valores[k] ?? '')]),
  );
}

// SEM RENOVAÇÃO (sem rede, ou a nuvem respondeu erro): mantém o status até o fim da tolerância, contada da última
// renovação; passou, desativa. Quem nunca renovou começa a contar agora — antes, sem a marca, nunca cortava.
// EDGE-R1-103: desativa com o MOTIVO "sem renovação" (a loja lê "confira a internet", não "assine"); a recusa que a nuvem já deu
// (revogada, expirada…) continua sendo o motivo — o servidor bloqueado que perdeu a rede não vira "sem renovação".
let licencaUltimoErro = null;
async function licencaSemRenovacao() {
  const graceAte = Number(await getState('lic_grace_ate', '0'));
  if (!graceAte) await setState('lic_grace_ate', String(Date.now() + GRACE_MS));
  else if (Date.now() > graceAte && (await getState('lic_ativa', '')) !== '0')
    await gravarEstados({ lic_ativa: '0', lic_motivo: 'sem_renovacao' });
}

// Licença: busca o lease na nuvem, guarda local com GRACE (offline continua até
// vencer o grace) e detecta rollback de relógio (não pode voltar no tempo).
async function licenca() {
  try {
    // x-sync-fp = fingerprint FORTE (hash do MachineGuid); x-sync-fp-legacy = nome do PC.
    // A nuvem nega renovar se divergir do preso na ativação (anti-clone) e migra do
    // legado pro forte de forma transparente.
    const res = await fetchT(`${CLOUD}/edge/lease`, {
      headers: { 'x-sync-token': TOKEN, 'x-sync-fp': fingerprintForte(), 'x-sync-fp-legacy': hostname() },
    });
    if (res.ok) {
      const j = await res.json();
      licencaUltimoErro = null;
      if (j.ativo && j.lease) {
        // anti-rollback: guarda o maior "srv" já visto.
        try {
          const payload = JSON.parse(Buffer.from(j.lease.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
          const srvMax = Number(await getState('lic_srv_max', '0'));
          if (payload.srv && payload.srv >= srvMax) await setState('lic_srv_max', String(payload.srv));
          else if (Date.now() < srvMax) console.warn('  ⚠️ relógio local voltou no tempo (rollback)');
        } catch { /* ignore */ }
        // O lease, a marca, o motivo (limpo) e a tolerância juntos (EDGE-R1-103).
        await gravarEstados({ lic_lease: j.lease, lic_ativa: '1', lic_motivo: '', lic_grace_ate: String(Date.now() + GRACE_MS) });
      } else {
        // Suspensa/expirada/revogada/máquina errada: a marca e o MOTIVO que a nuvem deu, juntos (EDGE-R1-103) — o 402 do servidor
        // diz o motivo de verdade; antes, todo bloqueio virava "Seu teste do Regem expirou. Assine para reativar.".
        await gravarEstados({ lic_ativa: '0', lic_motivo: String(j?.motivo ?? '').trim().slice(0, 40) });
      }
      return;
    }
    // Resposta de ERRO (401 do token revogado ou girado pelo "mover", 5xx da nuvem fora do ar): é "sem renovação", como
    // a queda da rede. Antes este caminho não conferia nada, e a marca de antes (`lic_ativa = 1`) valia para sempre.
    if (licencaUltimoErro !== res.status) {
      licencaUltimoErro = res.status;
      console.warn(`  ⚠️ licença: a nuvem respondeu ${res.status} — vale a tolerância de ${Math.round(GRACE_MS / 86400000)} dias`);
    }
  } catch {
    // Offline (ou resposta ilegível): o mesmo "sem renovação" abaixo.
  }
  await licencaSemRenovacao();
}

// Fase E-D: pergunta à nuvem se há versão nova. NÃO aplica sozinho (troca de
// binário/serviço é do instalador) — só registra e loga um aviso claro para o
// operador. Guarda em sync_state pra a UI/painel poder mostrar depois.
// K-L1 (lateral da frente J — a mistura do EDGE-R1-126): a oferta inteira (versão, endereço, notas, recolhimento) e QUANDO foi
// obtida vão numa instrução só, como a verificação da tela (`EdgeService.gravarOferta`): eram quatro `setState` soltos a cada
// batida, sem a data — a falha no meio deixava a versão nova com as notas e o endereço da anterior, e a tela lia a mistura. Sem
// versão nova, o endereço e as notas também saem. O aviso da nuvem (EDGE-R1-106: a versão publicada com a assinatura vencida)
// vai ao log quando muda.
let ultimoAvisoDaAtualizacao = '';

// EDGE-R2-27 (auditoria do Edge R2, PDF cdf7a7e3): a revisão da oferta = o `ts` que a nuvem põe na resposta (o instante em que a
// DISTRIBUIÇÃO montou a oferta, no relógio dela — não o do Windows da loja, que volta); sem `ts` legível, o instante em que esta
// verificação começou. A MESMA regra da API (`edge.service.ts › revisaoDaOferta`).
function revisaoDaOferta(info, inicioMs) {
  const ms = typeof info?.ts === 'string' ? Date.parse(info.ts) : NaN;
  return Number.isFinite(ms) && ms > 0 ? Math.trunc(ms) : Math.trunc(inicioMs);
}

// EDGE-R2-27: a oferta numa instrução só (K-L1) e SÓ se for a mais nova — a resposta atrasada de uma verificação mais velha (a
// carona da batida, o check periódico ou o botão da tela, pela API) não sobrescreve a oferta e o recolhimento de uma mais nova. A
// linha da revisão guardada é travada (`for update`) na mesma instrução; a MESMA gravação do `EdgeService.gravarOferta` da API.
// Devolve false = uma oferta mais nova já estava guardada.
async function gravarOfertaDaAtualizacao(valores, revisaoMs) {
  // A linha da revisão existe antes (a trava precisa de uma linha: sem ela, duas primeiras verificações juntas não se esperariam).
  await pool.query(`insert into sync_state(chave,valor) values('update_oferta_revisao','') on conflict(chave) do nothing`);
  const todas = { ...valores, update_oferta_revisao: String(revisaoMs) };
  const chaves = Object.keys(todas);
  const linhas = chaves.map((_, i) => `($${2 * i + 1}, $${2 * i + 2})`).join(', ');
  const r = await pool.query(
    `with guardada as materialized (
       select valor from sync_state where chave = 'update_oferta_revisao' for update
     )
     insert into sync_state(chave,valor)
     select v.chave, v.valor from (values ${linhas}) as v(chave, valor)
      where not exists (
        select 1 from guardada g
         where (case when g.valor ~ '^[0-9]{1,15}$' then g.valor::bigint end) > $${2 * chaves.length + 1}::bigint)
     on conflict(chave) do update set valor=excluded.valor
     returning chave`,
    [...chaves.flatMap((k) => [k, String(todas[k] ?? '')]), String(revisaoMs)],
  );
  return r.rows.length > 0;
}

async function updateCheck(jaRecebido) {
  try {
    const atual = process.env.APP_VERSION || '1';
    const inicioMs = Date.now(); // EDGE-R2-27: a revisão de reserva, se a resposta vier sem o `ts` da nuvem
    let j = jaRecebido;
    if (!j) {
      // Com o token do servidor: a nuvem decide se esta loja já está na fatia do release
      // (distribuição escalonada — piloto/percentual).
      const res = await fetchT(`${CLOUD}/edge/update-check?versao=${encodeURIComponent(atual)}`, {
        headers: { 'x-sync-token': TOKEN },
      });
      if (!res.ok) return;
      j = await res.json();
    }
    const gravou = await gravarOfertaDaAtualizacao(
      {
        update_disponivel: j.atualizar ? String(j.ultima ?? '') : '',
        update_url: j.atualizar ? String(j.url ?? '') : '',
        update_notas: j.atualizar ? String(j.notas ?? '') : '',
        update_atual_recolhida: j.versaoAtualRecolhida ? '1' : '',
        update_verificado_em: new Date().toISOString(),
      },
      revisaoDaOferta(j, inicioMs),
    );
    // Uma oferta mais nova já estava guardada (EDGE-R2-27): esta resposta não vale — nem para o log.
    if (!gravou) return;
    if (j.atualizar)
      console.warn(`  ⬆️ atualização disponível: ${atual} → ${j.ultima}${j.url ? ` (${j.url})` : ''}. Rode a atualização do edge quando a loja estiver fechada.`);
    const aviso = typeof j.aviso === 'string' ? j.aviso.trim() : '';
    if (aviso && aviso !== ultimoAvisoDaAtualizacao) console.warn(`  ⚠️ atualização: ${aviso}`);
    ultimoAvisoDaAtualizacao = aviso;
  } catch { /* best-effort: sem rede, ignora */ }
}

// Instalação AGENDADA pelo gestor (tela Servidor → "Agendar"): chegada a hora, dispara a
// tarefa RegemEdgeUpdate — mas só com a loja PARADA (sem caixa aberto nas últimas 16 h nem
// pedido em produção nas últimas 3 h; a mesma regra da API). Ocupada: espera e tenta de novo
// a cada ciclo, por até 12 h depois do horário; aí desiste e registra (o gestor reagenda).
// Auditoria do edge, rodada 4 (o passo inteiro em `reserva-atualizacao.mjs › passoDoAgendamento`, com teste): a VEZ reservada
// com a tela antes do disparo (EDGE-R4-03); a versão agendada — outra não é instalada pelo horário antigo (EDGE-R4-07); o
// horário só sai com a PARTIDA confirmada e a recusa do Agendador o preserva para o próximo ciclo (EDGE-R4-08).
const AGENDA_TOLERANCIA_MS = 12 * 3600 * 1000;
async function atualizacaoAgendada() {
  try {
    const loja = process.env.EDGE_UNIDADE_ID || null;
    await passoDoAgendamento({
      getState,
      setState,
      consulta: (texto, params) => pool.query(texto, params),
      pastaLogs: join(process.cwd(), 'logs'),
      exec: pExecFile,
      toleranciaMs: AGENDA_TOLERANCIA_MS,
      log: console,
      telemetria: (tipo, msg) => reportarTelemetria('update', tipo, msg),
      agora: () => Date.now(),
      // A trava da agenda, a MESMA da API (EDGE-R5-04): adquirir a tentativa e limpar a agenda só com ela.
      comATrava: travaDaAgenda(pool),
      // O sinal de vida do atualizador quando o carimbo do progresso está no futuro (EDGE-R5-07).
      sinalDeVida: () => sinalDeVidaDoAtualizador(pExecFile),
      // A loja está operando? (a mesma regra da API — `EdgeService.operacaoEmAndamento`; o atualizacao-edge.spec confere o SQL)
      operacao: async () => {
        const r = await pool.query(
          `select
             (select count(*)::int from caixa_sessao
               where status = 'aberta' and aberta_em > now() - interval '16 hours'
                 and ($1::uuid is null or unidade_id = $1::uuid or unidade_id is null)) as caixas,
             (select count(*)::int from producao_pedido
               where status in ('recebido', 'preparo') and created_at > now() - interval '3 hours'
                 and ($1::uuid is null or unidade_id = $1::uuid or unidade_id is null)) as pedidos`,
          [loja],
        );
        return r.rows[0] ?? null; // sem a linha = não medido (EDGE-R5-02), nunca "loja livre"
      },
    });
  } catch (e) {
    console.warn(`  atualizacaoAgendada: ${e?.message ?? e}`);
  }
}

// O comando remoto "rollback" da distribuição (EDGE-R4-03): a mesma vez da tela e do agendamento — antes disparava a tarefa sem
// consultar nada, junto com uma instalação pedida no mesmo instante. Sem a vez ou com a recusa do Agendador: erro com o motivo
// (a nuvem mostra no console); sem resposta do Agendador: pedido, sem a confirmação.
async function reverterPeloComando() {
  const pastaLogs = join(process.cwd(), 'logs');
  const consulta = (texto, params) => pool.query(texto, params);
  const r = await reservarVez(consulta, 'reverter', 'comando', { pastaLogs });
  if (!r.ok) throw new Error(`uma ${r.reserva?.tipo === 'reverter' ? 'reversão' : 'atualização'} já foi pedida neste servidor e está começando — não disparei outra`);
  const { tentativa, em } = r.reserva;
  gravarPedido(pastaLogs, { tentativa, em, tipo: 'reverter' });
  const res = await dispararTarefa(pExecFile, 'RegemEdgeRollback');
  if (res.situacao === 'recusado') {
    await liberarVez(consulta, tentativa);
    apagarPedidoDe(pastaLogs, tentativa);
    throw new Error(`o Agendador do Windows recusou o disparo: ${res.erro}`);
  }
  return res.situacao === 'ok' ? 'rollback disparado' : 'rollback pedido (o Agendador não respondeu no prazo)';
}

// Fingerprint é estável por instalação → cacheia (evita reg query a cada heartbeat).
let _fpCache = null;
function fpEdge() {
  if (_fpCache === null) { try { _fpCache = fingerprintForte(); } catch { _fpCache = ''; } }
  return _fpCache || null;
}

// Status dos 5 serviços Windows + disco livre, numa SÓ chamada powershell COM TIMEOUT.
// O ciclo é serial: um powershell pendurado congelaria o sync (mesma disciplina do
// fetchT/pool). Best-effort: falha → null (a saúde some, o heartbeat continua).
// A unidade da instalação (EDGE-R1-09): o disco livre medido é o desta unidade — antes, sempre o C.
// Unidade que não respondeu = SEM medição (null), nunca 0: `[int]($null/1MB)` dava 0 MB e a tela da loja e o
// console acendiam "acabando o espaço" num disco que só não foi lido (EDGE-R2-14).
const DISCO_DA_INSTALACAO = unidadeDaInstalacao(process.cwd());
async function statusServicosEDisco() {
  try {
    const { stdout } = await pExecFile('powershell', [
      '-NoProfile', '-NonInteractive', '-Command',
      // + os contadores TCP do Windows (1.30.16 — análise de rede): brutos, somados desde que o Windows ligou, IPv4 + IPv6
      `$s=Get-Service RegemEdgeApi,RegemEdgeWeb,RegemEdgeSync,RegemEdgeImpressao,RegemEdgePg -EA SilentlyContinue|ForEach-Object{$_.Name+'='+$_.Status};$pd=Get-PSDrive ${DISCO_DA_INSTALACAO} -EA SilentlyContinue;$d=if($pd){[int]($pd.Free/1MB)}else{$null};$t=@(Get-CimInstance Win32_PerfRawData_Tcpip_TCPv4 -EA SilentlyContinue)+@(Get-CimInstance Win32_PerfRawData_Tcpip_TCPv6 -EA SilentlyContinue);$tcp=@{abertas=($t|Measure-Object ConnectionsActive -Sum).Sum;falhas=($t|Measure-Object ConnectionFailures -Sum).Sum;enviados=($t|Measure-Object SegmentsSentPersec -Sum).Sum;retransmitidos=($t|Measure-Object SegmentsRetransmittedPersec -Sum).Sum};@{servicos=@($s);discoLivreMb=$d;tcp=$tcp}|ConvertTo-Json -Compress`,
    ], { timeout: 8000, windowsHide: true, encoding: 'utf8', maxBuffer: 1 << 20 });
    const o = JSON.parse(stdout);
    const servicos = {};
    for (const l of [].concat(o.servicos || [])) {
      const [nome, est] = String(l).split('=');
      if (nome) servicos[nome.replace(/^RegemEdge/i, '').toLowerCase()] = (est || '').trim();
    }
    for (const s of ['api', 'web', 'sync', 'impressao', 'pg']) if (!(s in servicos)) servicos[s] = 'ausente';
    return { servicos, discoLivreMb: Number.isFinite(o.discoLivreMb) ? o.discoLivreMb : null, tcp: contadoresTcp(o.tcp) };
  } catch { return { servicos: null, discoLivreMb: null, tcp: null }; }
}

// A leitura anterior dos contadores TCP (na memória: a taxa é a diferença entre duas batidas — tcp-taxas.mjs).
let tcpAnterior = null;
// As contagens das conexões com a nuvem por batida (a janela de 30 min do resumoDaJanela).
const historicoNuvem = [];

// Saúde rica — só no heartbeat de FIM de ciclo. Cada coleta é best-effort; nada pode
// derrubar o heartbeat (já best-effort).
async function coletarSaude() {
  const sd = await statusServicosEDisco();
  const saude = { servicos: sd.servicos, discoUnidade: DISCO_DA_INSTALACAO }; // a unidade do discoLivreMb (EDGE-R1-09)
  try { saude.uptimeS = Math.round(process.uptime()); } catch { /* */ }
  try {
    const os = await import('node:os');
    saude.ramLivreMb = Math.round(os.freemem() / 1048576);
    saude.ramTotalMb = Math.round(os.totalmem() / 1048576);
  } catch { /* */ }
  try {
    const d = await getState('relogio_desvio_s', '');
    if (d !== '') saude.relogioDesvioS = Number(d); // + adiantado, − atrasado (segundos)
  } catch { /* */ }
  // A rede (1.30.16). (1) conexoesNuvem — o que o PRÓPRIO sync viu da nuvem nos últimos 30 min (aberturas, falhas de
  // abertura e novas tentativas, contadas no agente): é o que o vigia usa (regra rede_instavel) e o selo "rede" do console.
  // (2) tcp — os contadores TCP do Windows, só como INFORMAÇÃO: são do PC inteiro e a rede local entra junto (rede-regras.mjs).
  // EDGE-R5-12: a idade das batidas pelo relógio MONOTÔNICO — acertar o relógio do Windows não apaga o tráfego recente.
  try {
    saude.conexoesNuvem = anotarBatidaDaRede(historicoNuvem, contagemNuvem, relogioDaMedida());
  } catch { /* */ }
  try {
    if (sd.tcp) {
      const agora = relogioDaMedida(); // o intervalo entre duas leituras, também sem o salto do relógio (EDGE-R5-12)
      saude.tcp = taxasTcp(tcpAnterior?.contadores, sd.tcp, tcpAnterior ? agora - tcpAnterior.em : 0);
      tcpAnterior = { contadores: sd.tcp, em: agora };
    }
  } catch { /* */ }
  // Conferência rápida dos pedidos (ERR-280): quando deu certo pela última vez e as falhas seguidas — o console vê se ela
  // parou (o pedido então desce só pelo ciclo).
  saude.conferenciaPedidos = {
    okEm: conferenciaOkEm ? conferenciaOkEm.toISOString() : null,
    falhas: conferenciaFalhasSeguidas,
    intervaloMs: PEDIDOS_INTERVALO_MS,
  };
  try {
    saude.restaurando = (await getState('restaurando', '0')) === '1';
    saude.restoreProgresso = Number(await getState('restore_progresso', '0')) || 0;
  } catch { /* */ }
  try {
    const r = await pool.query("select count(*)::int n from equipamento where tipo = 'impressora'");
    saude.impressoraConfigurada = (r.rows?.[0]?.n ?? 0) > 0;
  } catch { /* */ }
  try {
    // Fila de impressão (P4): erros terminais + pendentes acumulados — observabilidade no console. Só as situações que entram
    // nos contadores (DES-R1-20, auditoria de desempenho, rodada 1): o histórico de impressos fica de fora (`sync-consultas.mjs`).
    const r = await pool.query(SQL_CONTAGEM_DA_IMPRESSAO);
    saude.impressaoErros = r.rows?.[0]?.erros ?? 0;
    saude.impressaoPendentes = r.rows?.[0]?.pend ?? 0;
  } catch { /* */ }
  try {
    // Impressoras que pararam de responder (mig 269) — o console mostra qual, desde quando e por quê.
    const minha = (process.env.EDGE_UNIDADE_ID || '').trim() || null;
    const r = await pool.query(SQL_SEM_RESPONDER, [minha]);
    saude.impressorasSemResponder = r.rows.map((x) => ({
      id: x.id, nome: x.nome, desde: x.desde, erro: x.erro ? String(x.erro).slice(0, 120) : null, falhas: x.falhas,
    }));
    const f = await pool.query(SQL_FILA_POR_IMPRESSORA, [minha]);
    saude.filaPorImpressora = f.rows;
  } catch { /* banco sem a mig 269 */ }
  try {
    // O que as impressoras de rede RESPONDERAM (mig 324): sem papel, tampa aberta, papel preso…
    const minha = (process.env.EDGE_UNIDADE_ID || '').trim() || null;
    const r = await pool.query(SQL_IMPRESSORAS_COM_AVISO, [minha]);
    saude.impressorasComAviso = r.rows.map((x) => ({
      id: x.id, nome: x.nome, estado: x.estado, detalhe: x.detalhe ? String(x.detalhe).slice(0, 120) : null, desde: x.desde,
    }));
  } catch { /* banco sem a mig 324 */ }
  try {
    // Estações de impressão da loja e o último sinal de cada uma (mig 325).
    const minha = (process.env.EDGE_UNIDADE_ID || '').trim() || null;
    const r = await pool.query(SQL_ESTACOES, [minha]);
    if (r.rows.length) saude.estacoes = r.rows;
  } catch { /* banco sem a mig 325 */ }
  try {
    // O endereço do servidor na rede e os PCs ligados a ele agora (conexão PC ↔ servidor): a API da
    // loja mede/anota e guarda em sync_state; a nuvem mostra em "Servidor local" e em Equipamentos.
    const rede = await getState('rede_info', '');
    if (rede) saude.rede = JSON.parse(rede);
    const presenca = await getState('presenca', '');
    if (presenca) saude.presenca = JSON.parse(presenca);
  } catch { /* API antiga, sem as chaves */ }
  // ── SAÚDE DO BANCO LOCAL ────────────────────────────────────────────────────
  // Três números que ninguém enxergava e que explicam as duas formas de a loja parar:
  //  • tamanho do banco — cresce para sempre (nada é expurgado) até encher o disco;
  //  • corrupção de página — com checksums ligados o Postgres CONTA a falha em vez de
  //    servir dado podre em silêncio; contador > 0 é incidente, não curiosidade;
  //  • contador de transações — Postgres sem manutenção PARA DE ACEITAR ESCRITA quando
  //    ele se esgota (a loja simplesmente não vende mais). 100% = parada.
  try {
    const r = await pool.query(
      `select pg_database_size(current_database())::bigint as bytes,
              (select coalesce(sum(checksum_failures), 0)::bigint from pg_stat_database) as falhas_checksum,
              (select round(100.0 * max(age(datfrozenxid)) / 2000000000, 1) from pg_database) as pct_transacoes`,
    );
    const x = r.rows?.[0] ?? {};
    saude.bancoMb = Math.round(Number(x.bytes || 0) / 1048576);
    saude.bancoFalhasChecksum = Number(x.falhas_checksum || 0);
    saude.bancoPctTransacoes = x.pct_transacoes == null ? null : Number(x.pct_transacoes);
  } catch { /* sem permissão/versão antiga: segue sem os números */ }
  // ── BACKUP ──────────────────────────────────────────────────────────────────
  // Lido do arquivo que o backup.ps1 grava (não do banco): se o Postgres estiver fora, o
  // backup do dia anterior ainda precisa ser reportado. Sem isto a nuvem não tinha como
  // saber que uma loja passou meses sem backup — foi o que aconteceu. A leitura (com o BOM do backup.ps1 antigo —
  // ERR-305) está em marcador-backup.mjs, testada.
  saude.backup = lerStatusDoBackup(join(dirname(process.cwd()), 'backups'));
  // EDGE-R1-60: a MESMA medição fica guardada aqui (`sync_state`, chave do `licenca/saude-do-servidor.ts`) para o painel do
  // PRÓPRIO servidor — a rota local `edge/saude` lê sem depender da nuvem (sem internet a batida não chega lá, e o dono via
  // "não deu para ver a saúde" com o disco e a cópia medidos aqui). Com a data: medição velha aparece como velha.
  try {
    await setState('saude_do_painel', JSON.stringify({
      medidoEm: saude.backup?.medidoEm ?? new Date().toISOString(),
      backup: saude.backup,
      discoLivreMb: sd.discoLivreMb ?? null,
      bancoMb: saude.bancoMb ?? null,
      bancoFalhasChecksum: saude.bancoFalhasChecksum ?? null,
      bancoPctTransacoes: saude.bancoPctTransacoes ?? null,
    }));
  } catch { /* best-effort: o painel local mostra a medição anterior, com a data dela */ }
  // Dado que só existe aqui (ver --pendencias): a nuvem passa a saber ANTES de alguém
  // mandar reinstalar a loja. Varrer ~90 tabelas é caro, então roda a cada 6h e o
  // resultado fica guardado — o heartbeat manda sempre o último apurado.
  try {
    const ULTIMO = 'pendencias_ultimo_ms';
    const CACHE = 'pendencias_cache';
    const agora = Date.now();
    const quando = Number(await getState(ULTIMO, '0')) || 0;
    if (agora - quando > 6 * 60 * 60 * 1000) {
      const pend = await pendenciasLocais(false); // só "tem dado?", sem contar
      await setState(CACHE, JSON.stringify(pend.map((p) => p.tabela)));
      await setState(ULTIMO, String(agora));
    }
    const cache = await getState(CACHE, '');
    if (cache) saude.pendenciasLocais = JSON.parse(cache);
  } catch { /* best-effort */ }
  // As linhas que ainda não estão na nuvem e travam a reinstalação limpa (EDGE-R1-01/02): só a contagem por tipo — a consulta é
  // pela chave da fila, barata. A distribuição vê antes de alguém mandar reinstalar.
  try {
    const presas = await linhasPresasNaFila();
    if (presas.length) {
      saude.filaPresa = presas.reduce((acc, p) => ({ ...acc, [p.tipo]: (acc[p.tipo] ?? 0) + p.n }), {});
    }
  } catch { /* best-effort */ }
  // EDGE-R5-01: as exclusões recebidas da nuvem que um vínculo daqui segura há mais de `EXCLUSAO_AVISO_CICLOS` ciclos (continuam
  // na fila até o vínculo sumir) — o impedimento chega à distribuição.
  try {
    const r = await pool.query(`select count(*)::int as n from sync_fila where tipo = 'exclusao' and tentativas >= $1`, [EXCLUSAO_AVISO_CICLOS]);
    if (r.rows[0]?.n) saude.exclusoesBloqueadas = r.rows[0].n;
  } catch { /* best-effort (sem a fila: banco anterior à mig 264) */ }
  return { saude, discoLivreMb: sd.discoLivreMb };
}

// EDGE-R3-11 (auditoria do Edge R3, PDF 6062b7b7): o IDENTIFICADOR DO CICLO de cada batida completa. Duas completas entregues fora
// de ordem (a de 75 s antes, sync ok e 12.000 MB, chegando depois da seguinte, HTTP 502 e 256 MB) faziam a nuvem trocar o estado, o
// erro e o disco pelos velhos. Agora a nuvem só troca a medição por uma mais nova (`batida-do-servidor.ts › cicloDaBatida`):
// `epoca` = este banco da loja (nasce uma vez no `sync_state`; o banco recriado ganha outra) e `seq` = a sequência gravada no
// `sync_state` numa instrução só — o maior entre a gravada + 1, o relógio em ms e a última que este processo mandou + 1: o relógio
// do Windows que volta não a faz voltar, e a cópia do banco restaurada (que a voltaria) anda pelo relógio. Sem o banco, segue da
// última deste processo (só na memória); sem nenhuma ainda, a batida vai sem o ciclo (a nuvem aceita, como a do daemon antigo).
let ultimoCicloDaBatida = null; // { epoca, seq } — o último que este processo mandou
async function cicloDaBatida() {
  const agoraMs = Date.now();
  try {
    const r = await pool.query(
      `with epoca as (
         insert into sync_state(chave, valor) values ('batida_epoca', gen_random_uuid()::text)
         on conflict (chave) do update
           set valor = case when sync_state.valor ~ '^[0-9A-Za-z-]{8,64}$' then sync_state.valor else excluded.valor end
         returning valor
       ), seq as (
         insert into sync_state(chave, valor) values ('batida_seq', greatest($1::bigint, $2::bigint + 1)::text)
         on conflict (chave) do update
           set valor = greatest((case when sync_state.valor ~ '^[0-9]{1,15}$' then sync_state.valor::bigint else 0 end) + 1,
                                $1::bigint, $2::bigint + 1)::text
         returning valor
       )
       select (select valor from epoca) as epoca, (select valor from seq) as seq`,
      [String(Math.trunc(agoraMs)), String(ultimoCicloDaBatida?.seq ?? 0)],
    );
    const epoca = String(r.rows[0]?.epoca || '');
    const seq = Number(r.rows[0]?.seq);
    if (!epoca || !Number.isSafeInteger(seq) || seq <= 0) throw new Error('o ciclo da batida veio ilegível');
    ultimoCicloDaBatida = { epoca, seq };
  } catch {
    if (!ultimoCicloDaBatida) return null;
    ultimoCicloDaBatida = { epoca: ultimoCicloDaBatida.epoca, seq: Math.max(ultimoCicloDaBatida.seq + 1, Math.trunc(agoraMs)) };
  }
  return { ...ultimoCicloDaBatida };
}

async function heartbeat(pullN, pushN, erro, comSaude, { presenca = false } = {}) {
  try {
    // EDGE-R1-127: o "último sync" é o fim do último ciclo CONCLUÍDO com sucesso (`marcarSync(true)` → `sync_ultimo_ok`), nunca a
    // hora desta batida — a do ciclo que falhou mandava "agora" junto com o erro e a frota via o sync em dia. A hora da batida
    // vai à parte (`batidaEm`, o mesmo relógio): a nuvem conta a idade pela diferença, no relógio dela. Sem a leitura (banco
    // fora), vai sem o último sync e a nuvem mantém o que tinha.
    let ultimoOk = null;
    try { ultimoOk = (await getState('sync_ultimo_ok', '')) || null; } catch { /* a nuvem guarda o que tinha */ }
    const corpo = {
      versao: process.env.APP_VERSION || '1',
      comSaude: !!comSaude, // a nuvem só anexa comandos/atualização na batida do fim do ciclo
      estado: erro ? 'erro' : 'sync_ok',
      ultimoSync: ultimoOk,
      batidaEm: new Date().toISOString(),
      clientes: Number(process.env.EDGE_CLIENTES || 0) || null,
      erro: erro || null,
      unidadeId: process.env.EDGE_UNIDADE_ID || null, // saúde/roteamento POR LOJA (F1)
    };
    // EDGE-R1-108: a batida antecipada e a de antes da restauração são só PRESENÇA ("estou vivo"): a nuvem não troca por ela o
    // estado nem o erro do ciclo anterior e não grava com ela a amostra de 30 min (que ficava sem a saúde e sem o disco).
    if (presenca) corpo.presenca = true;
    if (comSaude) {
      // Só no fim do ciclo (60s): fingerprint + status dos serviços + disco/ram/restore.
      corpo.fingerprint = fpEdge();
      const { saude, discoLivreMb } = await coletarSaude();
      // + desde quando o sync falha sem parar: a nuvem só conta como vivo quem sincroniza.
      corpo.saude = { ...(saude ?? {}), syncFalhandoDesde: falhandoDesde ? falhandoDesde.toISOString() : null };
      // EDGE-R3-11: a ordem desta medição (a nuvem não troca a mais nova por esta se ela chegar atrasada).
      let ciclo = null;
      try { ciclo = await cicloDaBatida(); } catch { /* sem o ciclo: a nuvem aceita, como a do daemon antigo */ }
      if (ciclo) corpo.saude.ciclo = ciclo;
      if (discoLivreMb != null) corpo.discoLivreMb = discoLivreMb;
      // As impressoras que ainda não desceram para cá (IMP-R1-06): a nuvem deixa os comandos delas de fora da carona.
      const esperando = await impressorasEsperandoAgora().catch(() => []);
      if (esperando.length) corpo.impressorasEsperando = esperando;
    }
    const res = await fetchT(`${CLOUD}/edge/heartbeat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sync-token': TOKEN },
      body: JSON.stringify(corpo),
    });
    // O CONTATO é a batida respondida, não o ciclo de envio (EDGE-R1-34): com a batida em 200 e o recebimento andando, uma falha
    // isolada de envio marcava "falhando" e a faixa dizia que a loja estava sem a nuvem enquanto os pedidos chegavam.
    await anotarContatoNuvem(res.ok);
    // A nuvem manda comandos pendentes e aviso de atualização JUNTO (2 requisições a menos
    // por ciclo). Edge contra nuvem antiga não recebe nada e cai nos endpoints de sempre.
    if (res.ok) return await res.json().catch(() => null);
  } catch {
    /* heartbeat é best-effort */
    await anotarContatoNuvem(false);
  }
  return null;
}

// O ícone do servidor (bandeja.service.ts) mostra "nuvem sincronizada há N s" ou "sem sincronizar com a nuvem há N min":
// a cada batida, o último contato bom e desde quando falha ficam em `sync_state.nuvem_contato`. Nunca rejeita (V3).
// As durações vêm do relógio MONOTÔNICO deste processo (EDGE-R1-34, `contato-nuvem.mjs`): o acerto da hora do Windows não
// esconde mais uma queda real nem antecipa a faixa.
const memoriaDoContato = criarMemoriaDoContato();
async function anotarContatoNuvem(ok) {
  try {
    let atual = {};
    try { atual = JSON.parse(await getState('nuvem_contato', '{}')) || {}; } catch { atual = {}; }
    const v = proximaAnotacao({ ok, atual, agora: Date.now(), mono: performance.now(), memoria: memoriaDoContato });
    await setState('nuvem_contato', JSON.stringify(v));
  } catch { /* best-effort: sem o banco, o ícone diz "sem informação" */ }
}

// A MARCA "restaurando" QUE PODE TER SOBRADO (EDGE-R1-95 e EDGE-R1-121, `restauracao-estado.mjs`): o reinício do processo no
// meio de uma restauração, o começo sem a confirmação do banco, ou a carga que falhou sem conseguir soltar a marca. Antes a
// limpeza do reinício rodava UMA vez, no boot, e o banco fora naquele instante a perdia para sempre: o painel dizia "já em
// andamento" e recusava outro pedido enquanto o processo vivesse. Agora fica aqui até a transação que a resolve (com o motivo)
// confirmar — o ciclo confere de novo a cada volta até o banco responder.
let restauracaoPresa = null; // { modo: 'reinicio' | 'incerta' | 'falhou', tentativa?, em?, motivo? }
const ACAO_NA_MARCA = {
  liberou: 'a marca "restaurando" que tinha sobrado saiu (o motivo fica no painel)',
  voltou_para_a_fila: 'o começo não tinha sido confirmado e nada foi carregado — o pedido voltou à fila',
  carga_entrou: 'a resposta do banco ao fim da carga se perdeu, mas a carga entrou — concluída',
};
/** Confere a marca presa; nunca rejeita (V3). Devolve a ação, ou null quando o banco não respondeu (fica para o próximo ciclo). */
async function soltarAMarca(presa) {
  try {
    const acao = await conferirAMarca(pool, presa);
    if (restauracaoPresa === presa) restauracaoPresa = null;
    if (acao !== 'nada') console.warn(`Restauração (${presa.modo}): ${ACAO_NA_MARCA[acao] ?? acao}.`);
    return acao;
  } catch (e) {
    restauracaoPresa = presa;
    console.warn(`Restauração: não consegui conferir a marca "restaurando" agora (${causaErro(e)}) — confiro de novo no próximo ciclo.`);
    return null;
  }
}
async function conferirRestauracaoPresa() {
  if (restauracaoPresa) await soltarAMarca(restauracaoPresa);
}

// Restore por SNAPSHOT (Trilha A) — robusto. Baixa /sync/snapshot (NDJSON gzip, corpo
// OPACO → gunzip explícito) com TODO o transacional da loja (escopado pelo token) e carrega
// numa TRANSAÇÃO com session_replication_role=replica (FK/triggers OFF → sem ordem
// pai/filho, fim do "sem pai (FK)"). Substitui o restore linha-a-linha; se falhar, o
// chamador loga e o gestor re-dispara. Só COMMITA se recebeu o __fim (parcial = rollback).
async function restaurarSnapshot() {
  // O COMEÇO numa transação só, na vez do pedido (EDGE-R1-95/96, `pegarOPedido`): consome o pedido e marca a execução (com a
  // tentativa) juntos, travando a mesma linha que a API trava ao pedir. Antes eram quatro gravações soltas antes do `try`: a
  // resposta perdida da que soltava o pedido saía daqui com `restaurando = 1` e o pedido consumido — presos enquanto o processo
  // vivesse; e um pedido repetido no meio virava uma 2ª restauração.
  const tentativa = novaTentativa();
  const pego = await pegarOPedido(pool, tentativa);
  if (pego.incerta) {
    // Nem a releitura respondeu: o próximo ciclo confere a marca desta tentativa e, se ficou, devolve o pedido à fila.
    restauracaoPresa = { modo: 'incerta', tentativa };
    console.warn(`Restore: não deu para confirmar o começo (${causaErro(pego.erro)}) — confiro no próximo ciclo.`);
    return 0;
  }
  if (!pego.pegou) {
    if (pego.erro) throw pego.erro; // o começo não entrou (a releitura conferiu): o pedido segue na fila para o próximo ciclo
    return 0; // nada pedido, ou outra restauração já marcada
  }
  if (pego.confirmadoNaReleitura) {
    console.warn(`Restore: a resposta do banco ao começo se perdeu (${causaErro(pego.erro)}), mas a releitura mostra esta restauração marcada — segue.`);
  }
  console.log('Restore (snapshot): baixando o arquivo da nuvem…');
  let total = 0, em = null, confirmada = false;
  try {
    // O serviço que subiu com o banco fora não gravou quando ele nasceu (ERR-2060): grava aqui, antes de as vendas chegarem.
    await pool.query(SQL_BANCO_DESDE);
    const res = await fetchT(`${CLOUD}/sync/snapshot`, { headers: { 'x-sync-token': TOKEN } }, SNAPSHOT_TIMEOUT_MS);
    if (!res.ok) throw new Error(`snapshot HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const gunzip = zlib.createGunzip();
    // `pipeline`, nunca `.pipe()` (ERR-234): se o download cai no meio (conexão resetada, ou o
    // prazo de 5 min vence durante o corpo), o erro chega ao `for await` abaixo e a carga volta.
    // Com `.pipe()` o erro da origem não passava ao descompactador, o pega-tudo do processo o
    // engolia, e o `for await` esperava para sempre — o servidor ficou mudo por 2 h (14/10/2026).
    pipeline(Readable.fromWeb(res.body), gunzip, () => { /* o erro sai pelo for await */ });
    const client = await pool.connect();
    let fimOk = false, tabelaAtual = null, conexaoFalhou = false;
    // As tabelas do snapshot VAZIAS antes da carga (EDGE-R1-32): só nelas o cursor de ENVIO é posicionado ao fim — nas outras ele
    // fica como estava. Antes, a base contava como "vazia" só sem comanda e sem pedido externo, e uma entrada de estoque só da
    // loja ficava atrás do cursor de envio. ANTES do `begin`: um erro aqui (tabela ausente) não pode envenenar a carga.
    const vaziasAntes = new Set();
    try {
      for (const [tb] of SNAPSHOT_TABELAS) {
        try {
          const _c = await client.query(`select not exists(select 1 from ${q(tb)}) as vazia`);
          if (_c.rows?.[0]?.vazia === true) vaziasAntes.add(tb);
        } catch { /* tabela ausente: não posiciona o envio dela */ }
      }
      await client.query('begin');
      // FK/triggers OFF durante a carga (o postgres local é superuser). O arquivo entra em
      // qualquer ordem — acaba o "sem pai (FK)" e a dependência de ordem pai→filho.
      await client.query('set session_replication_role = replica');
      // Quais linhas vieram do snapshot (EDGE-R1-32): os cursores do fim saem delas, não da maior linha do banco local.
      await client.query(SQL_MARCAS_DO_SNAPSHOT);
      // Carga em LOTE: acumula linhas por tabela e grava em blocos (upsertLote) — 1 request
      // por bloco no lugar de 1 por linha (row-a-row levava ~10 min; lote leva segundos).
      const LOTE = 500;
      let buf = [];
      const flush = async () => {
        if (!tabelaAtual || !buf.length) return;
        total += await upsertLote(tabelaAtual, buf, client);
        await client.query(SQL_MARCAR_LOTE, paramsDoLote(tabelaAtual, buf, CURSOR_DO_RECEBIMENTO.get(tabelaAtual)));
        buf = [];
        console.log(`  snapshot: ${total} linha(s)…`);
        try { await setState('restore_progresso', String(total)); } catch { /* best-effort */ }
      };
      const aplicar = async (linha) => {
        if (!linha) return;
        const obj = JSON.parse(linha);
        if (obj.__fim) { fimOk = true; await flush(); return; }
        if (obj.__t) { await flush(); tabelaAtual = obj.__t; return; } // fecha a tabela anterior
        if (tabelaAtual) { buf.push(obj); if (buf.length >= LOTE) await flush(); }
      };
      // O UTF-8 decodificado aos poucos (EDGE-R1-33): o "ã" partido entre dois blocos do gunzip virava dois U+FFFD.
      const leitor = criarLeitorDeLinhas();
      for await (const chunk of gunzip) {
        for (const linha of leitor.empurrar(chunk)) await aplicar(linha);
      }
      for (const linha of leitor.fim()) await aplicar(linha);
      await flush(); // último bloco
      if (!fimOk) throw new Error('snapshot incompleto (sem marcador __fim) — carga descartada');
      // EDGE-R1-97: o resultado (a data, o total, o erro limpo e `restaurando = 0`) entra na MESMA transação dos dados. Antes a
      // data era gravada DEPOIS do commit: a falha só dela (ou de soltar a marca) mandava o rollback de uma carga já confirmada e
      // a restauração constava como falha com os dados no banco. A data desta carga (`em`) é também por onde um commit sem
      // resposta se confere (V142): se ela está no banco, a carga entrou.
      em = new Date().toISOString();
      await gravarOResultado(client, { em, total });
      await client.query('commit');
      confirmada = true;
      console.log(`Restore (snapshot) CONCLUÍDO — ${total} linha(s) aplicadas.`);
      // SEED dos cursores (fecha a Solução A): o snapshot já trouxe TODO o transacional.
      // Sem posicionar, o -Limpar deixa o cursor em 1970 e o próximo ciclo RE-BAIXA/RE-ENVIA
      // os 60 dias que o snapshot carregou (crawl lento + backlog de push de 20s/ciclo) antes
      // de chegar no pedido de HOJE. No formato keyset da nuvem ("<cursor::text>|<id>"). Roda APÓS o commit (sem transação → um
      // erro numa tabela não envenena nada) e usa o `client` só p/ ler. Falha aqui = segue no crawl normal.
      // EDGE-R1-32: os cursores saem das linhas DO SNAPSHOT (marcadas na carga), nunca da maior linha do banco local — esta podia
      // ser uma linha só da loja (o envio a pulava para sempre) ou mais nova que uma mudança da nuvem (o recebimento a pulava):
      //  • recebimento = a maior linha do snapshot (o ponto que a nuvem confirmou);
      //  • envio (só nas tabelas vazias antes da carga) = a maior linha do snapshot ANTES da primeira que não veio dele.
      try {
        // D-L1 (lateral da frente A na auditoria do Edge, 07/12/2026 — o defeito do EDGE-R1-117): o mapa era lido num `try` que
        // seguia com `{}` em qualquer falha, e uma falha passageira SÓ nessa leitura regravava o mapa com as tabelas do snapshot —
        // as posições das outras (o catálogo no meio de uma carga) se perdiam. Agora pela régua do recebimento (`lerCursoresDoPull`):
        // a falha da leitura cai no aviso abaixo sem gravar nada (os cursores ficam como estavam e a restauração segue concluída
        // — o resultado já entrou na transação da carga); o mapa ilegível (só por edição à mão) não é regravado — o recebimento o
        // trata, recomeçando do começo, e o envio é posicionado do mesmo jeito.
        const lido = await lerCursoresDoPull();
        const _cur = { ...lido.cursores };
        let _n = 0, _envio = 0;
        for (const [tb] of SNAPSHOT_TABELAS) {
          let receb;
          try {
            receb = await client.query(sqlCursorDoRecebimento(q(tb)), [tb]);
          } catch { continue; } // tabela/coluna ausente → deixa baixar pelo piso (seguro)
          if (receb.rows?.length) {
            _cur[tb] = `${receb.rows[0].kc}|${receb.rows[0].id}`;
            _n++;
          }
          const colunaDoEnvio = COLUNA_DO_ENVIO.get(tb);
          if (vaziasAntes.has(tb) && colunaDoEnvio) {
            try {
              const envio = await client.query(sqlCursorDoEnvio(q(tb), q(colunaDoEnvio)), [tb]);
              // Sem linha segura (a primeira só da loja vem antes de tudo do snapshot): o cursor fica onde estava e o envio
              // manda do começo — reenviar o que a nuvem já tem é inofensivo; pular o que só a loja tem, não.
              if (envio.rows?.length) {
                await setState(`push_${tb}`, `${envio.rows[0].kc}|${envio.rows[0].id}`);
                _envio++;
              }
            } catch { /* banco sem a coluna do envio: o envio dela é por id e segue como estava */ }
          }
        }
        if (lido.ilegivel) {
          console.warn(`Restore: o mapa de cursores do recebimento está ilegível (${lido.ilegivel}) — fica como está (o recebimento recomeça do começo); envio posicionado em ${_envio} tabela(s).`);
        } else {
          await setState('pull_cursores', JSON.stringify(_cur));
          console.log(`Restore: cursores posicionados (recebimento em ${_n} tabela(s), envio em ${_envio}) — próximo ciclo baixa só o novo.`);
        }
      } catch (e) {
        console.warn(`Restore: não posicionou cursores (segue no crawl normal): ${e.message}`);
      }
    } catch (e) {
      conexaoFalhou = true;
      try { await client.query('rollback'); } catch { /* ignore */ }
      throw e;
    } finally {
      try { await client.query('set session_replication_role = origin'); } catch { /* ignore */ }
      try { await client.query(SQL_SEM_MARCAS); } catch { /* a conexão volta ao pool sem a tabela das marcas */ }
      client.release(conexaoFalhou ? true : undefined); // a que falhou sai do pool: pode ter caído no meio
    }
    // Push do pendente por último — best-effort, NUNCA trava o download.
    try { await push(); } catch (e) { console.warn(`  push pós-snapshot (best-effort): ${e.message}`); }
    return total;
  } catch (e) {
    // Depois do commit confirmado nada mais é falha da restauração (os cursores e o envio têm o seu próprio aviso).
    if (confirmada) {
      console.warn(`Restore: concluída; o que veio depois falhou (${causaErro(e)}) — segue no próximo ciclo.`);
      return total;
    }
    // A carga não terminou, ou o commit ficou sem resposta: a marca sai com o motivo — e, se a data desta carga está no banco, o
    // commit entrou e não é falha (EDGE-R1-97, V142). Sem o banco agora, o próximo ciclo confere (`restauracaoPresa`).
    const acao = await soltarAMarca({ modo: 'falhou', tentativa, em, motivo: String(causaErro(e)).slice(0, 500) });
    if (acao === 'carga_entrou') {
      // Os cursores ficam como estavam (a conexão com as marcas da carga caiu): o recebimento segue pelo caminho normal.
      try { await push(); } catch (e2) { console.warn(`  push pós-snapshot (best-effort): ${e2.message}`); }
      return total;
    }
    throw e;
  }
}

// Telemetria (Frente A): reporta erro do daemon à nuvem, com dedup em memória
// (5 min) e best-effort. Assim a distribuição vê erros de sync/DB do edge (ex.:
// coluna faltando) para reparar + publicar update.
// DES-R1-37 (auditoria de desempenho, rodada 2, 05/12/2026): a chave que passou da janela não servia para mais nada e nunca saía
// do `Map` — uma por mensagem distinta (o id de cada linha descartada vai no texto): 2.880 chaves em 90 noites, crescendo enquanto
// o processo vivesse. Agora o `Map` fica na ordem do último envio (a chave renovada vai para o fim) e, a cada aviso, sai do começo
// a chave sem envio há 1 h. Os mesmos envios nos mesmos instantes: a chave fora da janela enviaria do mesmo jeito, e a folga de
// 55 min além da janela deixa igual até com o relógio do Windows voltando até 55 min (a regra de antes calava a mensagem até o
// relógio alcançar a hora do último envio; a chave que saísse logo no fim da janela mandaria de novo). A chave "do futuro" (o
// relógio voltou depois do envio dela) nunca sai — ainda cala a mensagem, como antes — e é pulada: não trava a limpeza das outras.
const JANELA_DA_TELEMETRIA_MS = 5 * 60 * 1000;
const RETENCAO_DA_TELEMETRIA_MS = 60 * 60 * 1000;
const _telemEnviados = new Map();
// `nivel`: 'error' (o padrão de sempre) ou 'warn' (a falha passageira do ciclo, `telemetriaDaFalhaDoCiclo`). O tipo entra na
// chave da janela: o aviso de uma falha não cala o erro da MESMA falha que segue na 3ª volta (10/12/2026).
async function reportarTelemetria(origem, tipo, mensagem, nivel = 'error') {
  try {
    const chave = origem + '|' + tipo + '|' + String(mensagem).replace(/\d+/g, '#').slice(0, 120);
    const agora = Date.now();
    for (const [k, enviadoEm] of _telemEnviados) {
      if (enviadoEm > agora) continue; // o relógio voltou: a "do futuro" fica e a limpeza segue pelas de depois
      if (agora - enviadoEm < RETENCAO_DA_TELEMETRIA_MS) break; // daqui em diante, todas mais novas
      _telemEnviados.delete(k);
    }
    if (agora - (_telemEnviados.get(chave) ?? 0) < JANELA_DA_TELEMETRIA_MS) return;
    _telemEnviados.delete(chave); // a renovada vai para o fim: a ordem do Map é a do último envio
    _telemEnviados.set(chave, agora);
    await fetchT(`${CLOUD}/edge/telemetria`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sync-token': TOKEN },
      body: JSON.stringify({ origem, tipo, nivel: nivel === 'warn' ? 'warn' : 'error', mensagem: String(mensagem).slice(0, 2000), versao: process.env.APP_VERSION ?? null }),
    });
  } catch { /* best-effort */ }
}

// Comando 'imprimir_danfe' (nuvem→edge, mig 269): a NFC-e foi emitida na nuvem para uma venda
// desta loja, mas a impressora está aqui. A nuvem manda o texto pronto; aqui escolhemos a
// impressora com a MESMA regra da nuvem: a que imprimiu o cupom desta venda; senão uma de cupom
// da loja (a padrão primeiro). Não duplica: se a comanda já tem DANFE na fila local, não repete.
// Rodada 4 (IMP-R4-08/09): o id do trabalho vem do comando e da impressora (o comando que volta não grava outra DANFE, mesmo sem
// comanda); sem impressora de cupom ativa o comando ESPERA até 20 min e depois vira erro com o motivo — antes era "executado"
// ("sem impressora de cupom nesta loja") e a DANFE nunca saía, nem com a impressora reativada. Devolve { ok, resultado } ou
// { esperar: true } (`respostaDaDanfe`).
// Rodada 5 (IMP-R4-08): o id do trabalho é só do COMANDO (`idDaDanfeDoComando`) — trocar a impressora padrão entre a 1ª entrega
// e a repetição não grava outra DANFE —, e o comando tratado deixa RECIBO, como o teste e o "imprimir" (`enfileirarDanfeDoComando`).
const danfeSemDestinoDesde = new Map();
// Rodada 5 (IMP-R4-09): o início da espera de cada DANFE sem impressora fica GRAVADO (o reinício do serviço no minuto 19 recomeçava
// os 20 min) e, passado o prazo, a anotação fica — o erro se repete a cada entrega — até a nuvem aceitar a confirmação (a que se
// perdia fazia o comando voltar a esperar). Só a confirmação aceita tira a anotação (`tratarPaginaDeComandos`).
const CHAVE_ESPERA_DANFE = 'danfe_esperando';
let esperaDanfeCarregada = false;
let esperaDanfeGravada = '{}';
async function carregarEsperaDanfe() {
  if (esperaDanfeCarregada) return;
  for (const [id, desde] of recibosDoTexto(await getState(CHAVE_ESPERA_DANFE, '{}'))) if (!danfeSemDestinoDesde.has(id)) danfeSemDestinoDesde.set(id, desde);
  esperaDanfeGravada = recibosParaTexto(danfeSemDestinoDesde, Date.now());
  esperaDanfeCarregada = true;
}
// Devolve true quando o que está na memória ficou gravado (IMP-R6-05: o erro dado só vai à nuvem gravado).
async function gravarEsperaDanfe() {
  const texto = recibosParaTexto(danfeSemDestinoDesde, Date.now());
  esperaDanfeGravada = await gravarSeMudou({
    texto,
    gravado: esperaDanfeGravada,
    gravar: (t) => setState(CHAVE_ESPERA_DANFE, t),
    aoFalhar: (e) => console.error(`  ! não gravei a espera das DANFEs (${e?.message ?? e}) — tento de novo no próximo ciclo`),
  });
  return esperaDanfeGravada === texto;
}
async function imprimirDanfeLocal(dados, comandoId) {
  await carregarRecibos();
  await carregarEsperaDanfe();
  const resposta = await enfileirarDanfeDoComando({
    query: (s, p) => pool.query(s, p),
    minha: (process.env.EDGE_UNIDADE_ID || '').trim() || null,
    dados,
    comandoId,
    agora: Date.now(),
    semDestinoDesde: danfeSemDestinoDesde,
    recibos: recibosDeComandos,
  });
  const gravada = await gravarEsperaDanfe(); // o início (ou o desfecho) gravado ANTES de responder à nuvem
  // Rodada 6 (IMP-R6-05): o erro do prazo vale por estar ANOTADO com o comando (não pela hora deste PC). Sem a anotação no banco, a
  // confirmação não sai: perdida a confirmação e reiniciado o serviço, o desfecho seria recalculado pela hora — volta no ciclo seguinte.
  if (resposta.ok === false && danfeSemDestinoDesde.has(chaveDoErroDaDanfe(comandoId)) && !gravada) {
    return { esperar: true, motivo: 'o erro da DANFE ainda não ficou gravado neste servidor' };
  }
  if (resposta.ok && comandoId) {
    recibosDeComandos.set(String(comandoId), Date.now());
    await gravarRecibos();
  }
  return resposta;
}

// Comando 'testar_impressora' (nuvem→edge): a impressora vive na LAN (a nuvem não a
// alcança direto), então a nuvem manda um comando e o EDGE imprime um teste em CADA
// impressora configurada localmente. Reusa a fila local (impressao_job) — o worker de
// impressão pega via LISTEN/poll e envia por TCP 9100 / winspool. Só o edge tem a
// config de impressora (equipamento é edge-local). Retorna quantas foram enfileiradas.
// Comando 'imprimir' (nuvem→edge, mig 269): etiqueta de validade, ordem de produção ou via de
// etapa do KDS criada pelo app da NUVEM para esta loja. Antes ia para a fila da nuvem, que
// ninguém lê aqui — reproduzido: a etiqueta ficava 'pendente' para sempre.
// O id do trabalho vem do comando (IMP-R1-05) e a impressora que ainda não desceu deixa o comando sem confirmar até 20 min
// (IMP-R1-06) — `comando-imprimir.mjs`. Devolve { ok, resultado } ou { esperar: true }. Enquanto espera, a impressora vai à
// nuvem (`impressorasEsperandoAgora`, na batida e na busca dos comandos) e os comandos dela ficam de fora da vez dos outros.
const impressoraFaltandoDesde = new Map();
// O início da espera de cada impressora fica GRAVADO (IMP-R1-06, rodada 2): o reinício do serviço não recomeça os 20 min.
const CHAVE_ESPERA_IMPRESSORA = 'impressoras_esperando';
let esperaCarregada = false;
let esperaGravada = '{}';
async function carregarEsperaGravada() {
  if (esperaCarregada) return;
  const gravada = esperaDoTexto(await getState(CHAVE_ESPERA_IMPRESSORA, '{}'));
  for (const [id, desde] of gravada) if (!impressoraFaltandoDesde.has(id)) impressoraFaltandoDesde.set(id, desde);
  esperaGravada = esperaParaTexto(impressoraFaltandoDesde);
  esperaCarregada = true;
}
async function gravarEspera() {
  // IMP-R1-06 (rodada 3): a cópia "gravada" só muda quando o banco confirma — antes a falha era dada por gravada e nunca se
  // repetia (`gravarSeMudou`); falhou, tenta de novo na próxima volta (que chama isto a cada ciclo).
  esperaGravada = await gravarSeMudou({
    texto: esperaParaTexto(impressoraFaltandoDesde),
    gravado: esperaGravada,
    gravar: (t) => setState(CHAVE_ESPERA_IMPRESSORA, t),
    aoFalhar: (e) => console.error(`  ! não gravei a espera das impressoras (${e?.message ?? e}) — tento de novo no próximo ciclo`),
  });
}
async function impressorasEsperandoAgora() {
  await carregarEsperaGravada();
  if (!impressoraFaltandoDesde.size) return [];
  return impressorasQueEsperam({
    vistoSemImpressora: impressoraFaltandoDesde,
    agora: Date.now(),
    existe: async (id) => (await pool.query(SQL_IMPRESSORA_EXISTE, [id])).rowCount > 0,
  });
}
// O RECIBO de cada comando "imprimir" tratado aqui (IMP-R1-05, conferência da rodada 2): gravado antes da confirmação à nuvem e
// tirado quando ela a aceita. O comando que volta (a confirmação se perdeu) é reconhecido pelo recibo, com qualquer idade.
const CHAVE_RECIBOS_IMPRIMIR = 'impressao_comandos_tratados';
const recibosDeComandos = new Map();
let recibosCarregados = false;
let recibosGravados = '{}';
async function carregarRecibos() {
  if (recibosCarregados) return;
  for (const [id, em] of recibosDoTexto(await getState(CHAVE_RECIBOS_IMPRIMIR, '{}'))) if (!recibosDeComandos.has(id)) recibosDeComandos.set(id, em);
  recibosGravados = recibosParaTexto(recibosDeComandos, Date.now());
  recibosCarregados = true;
}
async function gravarRecibos() {
  const texto = recibosParaTexto(recibosDeComandos, Date.now());
  if (texto === recibosGravados) return;
  try {
    await setState(CHAVE_RECIBOS_IMPRIMIR, texto);
    recibosGravados = texto;
  } catch (e) {
    console.error(`  ! não gravei o recibo dos comandos de impressão (${e?.message ?? e}) — vale na memória até gravar`);
  }
}
// A hora da NUVEM para as 48 h do comando (IMP-R1-05, rodada 4): o relógio daqui corrigido pelo desvio que o recebimento mede a
// cada ciclo (`verificarRelogio`, cabeçalho `Date`). Sem o banco ou sem medida: o relógio daqui, como antes.
async function agoraNaNuvem() {
  let desvio = '';
  try { desvio = await getState('relogio_desvio_s', ''); } catch { /* sem banco: o relógio daqui */ }
  return agoraDaNuvem(Date.now(), desvio === '' ? NaN : desvio);
}
async function imprimirDaNuvem(d, comandoId, criadoEm) {
  // Sem impressora ou sem texto: ERRO com o motivo (IMP-R4-09) — era "executado" sem nada sair. O comando repetido (com recibo)
  // não imprime de novo; o de mais de 48 h SEM recibo volta como ERRO (IMP-R1-05; as 48 h pela hora da nuvem, rodada 4).
  // Rodada 5 (IMP-R4-09): a impressora desativada ou de outra loja é ERRO com o motivo — antes o trabalho ficava na fila dela e o
  // comando, "enfileirado" (`enfileirarImprimirDoComando`, comando-imprimir.mjs, com teste).
  await carregarRecibos();
  const resposta = await enfileirarImprimirDoComando({
    query: (s, p) => pool.query(s, p),
    minha: (process.env.EDGE_UNIDADE_ID || '').trim() || null,
    dados: d,
    comandoId,
    criadoEm,
    agora: await agoraNaNuvem(),
    agoraLocal: Date.now(),
    recibos: recibosDeComandos,
    vistoSemImpressora: impressoraFaltandoDesde,
  });
  if (resposta.ok && comandoId) {
    recibosDeComandos.set(String(comandoId), Date.now());
    await gravarRecibos();
  }
  return resposta;
}

// Comando 'alterar_pedido' (nuvem→loja, mig 362): a alteração do pedido pedida na tela da nuvem ou pelo robô. Grava a
// linha "pedida" aqui (o id é o da nuvem); quem aplica é o EdgeAlteracoesProcessor do servidor, pelo mesmo `alterar` da
// equipe, e a decisão sobe pelo sincronismo. Se a linha já desceu pelo pull, não grava de novo.
async function gravarAlteracaoPedida(d) {
  const params = paramsDaAlteracaoPedida(d);
  if (!params) return 'sem os dados da alteração';
  const r = await pool.query(SQL_ALTERACAO_PEDIDA, params);
  return r.rowCount ? 'alteração recebida: o servidor aplica' : 'a alteração já estava aqui';
}

// Só as impressoras DESTA loja (e as sem loja). As de todas as lojas descem para cá (config da rede): testar as da outra loja
// mandava papel para um IP que aqui é outro aparelho — e o job ficava pendente para sempre, inflando `impressaoPendentes` na saúde
// do servidor. Rodada 4 (IMP-R4-08/09, `enfileirarTesteDoComando` em comando-imprimir.mjs): o id de cada via vem do comando e da
// impressora (o comando que volta não imprime outra via); sem destino é ERRO com o motivo (ou espera a impressora que ainda não
// desceu, como o "imprimir"); recibo e 48 h pela hora da nuvem como no "imprimir". Devolve { ok, resultado } ou { esperar: true }.
async function enfileirarTesteLocal(soEsta, comandoId, criadoEm) {
  await carregarRecibos();
  const resposta = await enfileirarTesteDoComando({
    query: (s, p) => pool.query(s, p),
    minha: (process.env.EDGE_UNIDADE_ID || '').trim() || null,
    soEsta: soEsta ?? null, // só a impressora clicada no painel, se veio
    comandoId,
    criadoEm,
    agora: await agoraNaNuvem(),
    recibos: recibosDeComandos,
    vistoSemImpressora: impressoraFaltandoDesde,
  });
  if (resposta.ok && comandoId) {
    recibosDeComandos.set(String(comandoId), Date.now());
    await gravarRecibos();
  }
  return resposta;
}

// Comandos remotos (Fase 4): a distribuição enfileira (ex.: rollback); o edge busca
// e executa localmente. Best-effort; confirma o resultado na nuvem.
// A página de comandos: as impressoras que esperam vão de fora (IMP-R1-06) e `depois` pede a seguinte (IMP-R2-13).
async function buscarComandos(depois) {
  const esperando = await impressorasEsperandoAgora().catch(() => []);
  const params = [];
  if (esperando.length) params.push(`esperando=${esperando.map(encodeURIComponent).join(',')}`);
  if (depois) params.push(`depois=${encodeURIComponent(depois)}`);
  const res = await fetchT(`${CLOUD}/edge/comandos${params.length ? `?${params.join('&')}` : ''}`, { headers: { 'x-sync-token': TOKEN } });
  if (!res.ok) return null;
  return res.json();
}

// A posição da varredura das páginas de comandos entre os ciclos (IMP-R2-13, rodada 3): o ciclo que parou no teto de páginas
// continua dali no ciclo seguinte (a página da batida é tratada antes, nunca descartada).
const posicaoDosComandos = { depois: null };
async function verificarComandos(jaRecebidos) {
  try {
    await carregarEsperaGravada();
    await gravarEspera(); // a gravação que falhou no ciclo anterior se repete mesmo sem comando (IMP-R1-06)
    await carregarEsperaDanfe();
    await gravarEsperaDanfe(); // idem para a espera das DANFEs (IMP-R4-09, rodada 5)
    // A página inteira ficou esperando (impressoras ausentes além das 50 da lista): a próxima, depois do último (IMP-R2-13) —
    // o laço em `percorrerPaginasDeComandos` (comando-imprimir.mjs, com teste).
    await percorrerPaginasDeComandos({
      primeira: jaRecebidos,
      cursor: posicaoDosComandos,
      buscar: buscarComandos,
      tratar: async (cmds) => {
        const esperaram = await tratarPaginaDeComandos(cmds);
        await gravarEspera();
        return esperaram;
      },
    });
  } catch { /* sem rede — tenta no próximo ciclo */ }
}

// Os comandos que gravam trabalho na fila de impressão (id do trabalho tirado do comando — a repetição não duplica).
const COMANDOS_QUE_IMPRIMEM = new Set(['imprimir', 'testar_impressora', 'imprimir_danfe']);
// Trata uma página de comandos; devolve quantos ficaram esperando (sem confirmar).
async function tratarPaginaDeComandos(cmds) {
  let esperaram = 0;
  {
    for (const c of cmds) {
      let ok = true, resultado = '';
      try {
        if (c.comando === 'rollback') {
          resultado = await reverterPeloComando(); // com a vez reservada (EDGE-R4-03)
        } else if (c.comando === 'testar_impressora' || c.comando === 'imprimir_danfe') {
          // IMP-R4-08/09 (rodada 4): o id de cada via vem do comando (a repetição não imprime outra); sem destino é ERRO com o
          // motivo ou ESPERA (sem confirmar) — nunca "executado" com zero vias. A gravação se repete na falha passageira.
          const r = await repetirSePassageira(() =>
            c.comando === 'testar_impressora'
              ? enfileirarTesteLocal(c.dados?.equipamentoId ?? null, c.id, c.criadoEm)
              : imprimirDanfeLocal(c.dados, c.id),
          );
          if (r.esperar) {
            console.log(`comando ${c.comando} ${String(c.id).slice(0, 8)} espera ${r.motivo ?? 'a impressora'} (sem confirmar) — volta no próximo ciclo`);
            esperaram++;
            continue;
          }
          ok = r.ok;
          resultado = r.resultado;
        } else if (c.comando === 'imprimir') {
          // IMP-R3-05 (rodada 3): o conflito passageiro do banco (40001, impasse, conexão) na gravação do trabalho virava ERRO
          // confirmado à nuvem. Agora a gravação se repete (o id do trabalho vem do comando: não duplica) e, se ainda falhar
          // assim, o comando fica sem confirmar (cai no `catch` abaixo e volta no próximo ciclo).
          const r = await repetirSePassageira(() => imprimirDaNuvem(c.dados, c.id, c.criadoEm));
          if (r.esperar) {
            // A impressora ainda não desceu para este servidor (IMP-R1-06), ou o cadastro dela mudou no meio da gravação (IMP-R6-01):
            // sem confirmar — o comando volta no próximo ciclo.
            console.log(`comando imprimir ${String(c.id).slice(0, 8)} espera: ${r.motivo ?? `a impressora ${String(c.dados?.equipamentoId).slice(0, 8)} chegar a este servidor`}`);
            esperaram++;
            continue;
          }
          ok = r.ok;
          resultado = r.resultado;
        } else if (c.comando === 'alterar_pedido') {
          resultado = await gravarAlteracaoPedida(c.dados);
        } else if (c.comando === 'reiniciar_impressao') {
          // F4.4 do Mister: o presidente autorizou pelo WhatsApp; a nuvem confere depois se a impressora voltou a responder.
          resultado = await reiniciarServicoDeImpressao(pExecFile);
        } else {
          resultado = 'ignorado';
        }
      } catch (e) {
        // A falha passageira do comando "imprimir" não é a resposta dele (IMP-R3-05): sem confirmar, com a causa no log. Rodada 4:
        // também o teste e a DANFE (o id do trabalho vem do comando — repetir não duplica).
        if (COMANDOS_QUE_IMPRIMEM.has(c.comando) && ehFalhaPassageira(e)) {
          console.error(`comando ${c.comando} ${String(c.id).slice(0, 8)}: falha passageira do banco (${e?.code ?? ''} ${String(e?.message ?? e).slice(0, 120)}) — fica para o próximo ciclo`);
          esperaram++;
          continue;
        }
        ok = false; resultado = String(e.message).slice(0, 200);
      }
      const ack = await fetchT(`${CLOUD}/edge/comandos/${c.id}/ack`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-sync-token': TOKEN },
        body: JSON.stringify({ ok, resultado }),
      }).catch(() => null);
      // A nuvem aceitou a confirmação: o comando não volta mais — o recibo dele sai (IMP-R1-05; o teste também, rodada 4).
      if (COMANDOS_QUE_IMPRIMEM.has(c.comando) && ack?.ok && recibosDeComandos.delete(String(c.id))) await gravarRecibos();
      // A espera/desfecho da DANFE sai só quando a nuvem aceita a confirmação (IMP-R4-09, rodada 5; o desfecho anotado, IMP-R6-05).
      if (c.comando === 'imprimir_danfe' && ack?.ok && esquecerDanfeDoComando(danfeSemDestinoDesde, c.id)) await gravarEsperaDanfe();
      console.log(`comando ${c.comando} -> ${ok ? 'ok' : 'erro'}: ${resultado}`);
    }
  }
  return esperaram;
}

// ===== CONFERÊNCIA RÁPIDA DOS PEDIDOS (ERR-280) =====
// A cada ~30 s, fora do ciclo: a nuvem diz quais pedidos desta loja este servidor precisa ter (os que esperam a loja e os
// que mudaram nos últimos 5 min — id e versão); o que falta aqui, ou está mais velho, é pedido PELO ID e gravado com a
// regra do pull. Não depende do cursor: um pedido com data anterior ao cursor (o eco do envio com o relógio daqui
// adiantado, uma gravação que terminou tarde na nuvem) nunca desceria pelo pull. Depois de gravado, o
// `EdgePedidosProcessor` aceita em até 15 s, como o que desce pelo ciclo.
let gravandoDaNuvem = false; // pull ou restauração gravando aqui: a conferência espera a próxima vez
let bancoPronto = false; // a empresa já está aqui (instalação nova: só depois da primeira carga)
let conferenciaEmCurso = null; // a promessa da conferência em curso — o ciclo espera por ela antes do pull
let conferenciaFalhasSeguidas = 0;
let conferenciaContinuacaoFalhas = 0; // EDGE-R2-24: as falhas seguidas só da continuação da lista (a 1ª página foi conferida)
let conferenciaPausadaAte = 0;
let conferenciaOkEm = null;
// EDGE-R1-81: a posição da lista paginada como está gravada (`CHAVE_DA_POSICAO`); undefined = ainda não lida neste processo.
let posicaoGravada;
// Grava de onde a próxima conferência continua. A falha não perde nada: a próxima relê a mesma página.
async function guardarPosicaoDaLista(posicao) {
  if (posicao === posicaoGravada) return;
  try {
    await setState(CHAVE_DA_POSICAO, posicao);
    posicaoGravada = posicao;
  } catch (e) {
    console.warn(`pedidos: não gravei a posição da lista (${causaErro(e)}) — a próxima conferência relê a mesma página`);
  }
}
// O pedido que a LOJA já tocou (aceitou, cancelou) a conferência NUNCA sobrescreve — nem escolhe para pedir. Com o
// relógio daqui atrasado (−11 s na loja em 22/10), o aceite sai com data ANTERIOR a uma mudança recente da nuvem
// (pagamento aprovado, por exemplo): pela data, a versão da nuvem pareceria mais nova, a conferência a traria de volta
// como "novo, sem venda" e o `EdgePedidosProcessor` aceitaria de novo — venda em dobro. O pull não faz isso (o cursor não
// reaplica a versão que já trouxe). O que a loja já tocou segue só pelo pull, como antes.
const PEDIDO_AINDA_NAO_TOCADO = "pedido_externo.status = 'novo' and pedido_externo.comanda_id is null";

// EDGE-R1-91: o pagamento que a LOJA apagou (refez a divisão do pagamento; a exclusão está em `sync_exclusao` e ainda não subiu)
// não volta pela conferência — o pedido pelo id devolve os pagamentos da nuvem, inclusive o que daqui saiu. Lido pela conexão
// da transação da gravação; a falha da leitura derruba o lote (volta inteiro na próxima conferência). Linha sem id ou empresa
// em forma de uuid passa adiante: a gravação a recusa e a avisa, como antes.
const UUID_DA_LINHA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function semOsApagadosAqui(cli, rows) {
  const lista = Array.isArray(rows) ? rows : [];
  const conferir = lista.filter((x) => UUID_DA_LINHA.test(String(x?.id ?? '')) && UUID_DA_LINHA.test(String(x?.tenant_id ?? '')));
  if (!conferir.length) return lista;
  const r = await cli.query(
    `select x.id::text as id
       from unnest($1::uuid[], $2::uuid[]) as x(id, tenant)
      where exists (select 1 from sync_exclusao e
                     where e.tenant_id = x.tenant and e.tabela = 'pedido_externo_pagamento' and e.registro_id = x.id)`,
    [conferir.map((x) => x.id), conferir.map((x) => x.tenant_id)],
  );
  if (!r.rows.length) return lista;
  const apagados = new Set(r.rows.map((x) => x.id));
  console.log(`  conferência de pedidos: ${apagados.size} pagamento(s) que a loja apagou não volta(m)`);
  return lista.filter((x) => !apagados.has(String(x?.id ?? '').toLowerCase()));
}

// Grava o que a conferência trouxe numa transação: o cliente e o pagamento que FALTAM (só cria — `inserirSeFaltar`) e o
// pedido com a regra do pull (a mais nova vence, colunas em reconciliação). NUNCA mexe no cursor nem fecha
// reconciliação: é um pedaço do que o pull traria, não o pull (fechar a tabela com uma resposta parcial a daria por
// completa). Linha com erro do próprio dado é pulada e avisada; erro de recurso do banco derruba e tenta na próxima vez.
async function gravarPedidosDaNuvem(tabelas, soPeloPagamento = new Set()) {
  const pedidos = Array.isArray(tabelas?.pedido_externo) ? tabelas.pedido_externo : [];
  if (!pedidos.length) return { gravados: 0, pagamentos: 0, foraDoCursor: 0 };
  let gravados = 0;
  let pagamentos = 0;
  const falhas = [];
  // Lateral do DES-R1-30 (auditoria de desempenho, rodada 2, 05/12/2026): o aviso da fila da reconciliação ilegível fica guardado
  // aqui e sai DEPOIS do commit, com a conexão devolvida, como no `pull()` — antes saía com a transação do lote aberta (as travas
  // dos pedidos esperando a rede, até 45 s) e mesmo quando o commit voltava. A transação que volta não avisa (a próxima
  // conferência relê a fila e avisa então); a falha do envio não desfaz nada.
  const avisos = [];
  const cli = await pool.connect();
  try {
    await cli.query('begin');
    const tx = transacaoDoPull(cli);
    // Lateral do EDGE-R1-71 (auditoria do edge, rodada 1 do prompt único, 04/12/2026): a fila da reconciliação lida pela conexão
    // da TRANSAÇÃO, como no `aplicarPull` — era `catch { fila = {} }` pelo pool: "não li" virava "nada em reconciliação" e o lote
    // entrava sem saber o que esperava. A falha de LEITURA derruba o lote (volta inteiro na próxima conferência, ~30 s, e o pull
    // segue trazendo os pedidos); o conteúdo ilegível (só por edição à mão) segue sem as colunas em reconciliação, com o aviso.
    let fila = {};
    try {
      fila = await recon.fila(estadoNaTransacao(cli));
    } catch (e) {
      if (e?.filaIlegivel !== 'conteudo') throw e;
      console.error(`  ⚠ conferência de pedidos: ${e.message} — o lote segue sem as colunas em reconciliação`);
      const motivo = e.message;
      avisos.push(() => reportarTelemetria('sync', 'reconciliacao_ilegivel', motivo)); // depois do commit (DES-R1-30)
    }
    const criar = async (tabela, rows) => {
      let n = 0;
      for (const row of Array.isArray(rows) ? rows : []) {
        try {
          let k = 0;
          await tx.tentar(async () => {
            k = await inserirSeFaltar(tabela, row, cli);
          });
          n += k;
        } catch (e) {
          if (ehErroDeRecurso(e)) throw e;
          falhas.push([tabela, e]);
        }
      }
      return n;
    };
    await criar('cliente', tabelas.cliente); // antes do pedido: a chave estrangeira cliente_id
    for (const row of pedidos) {
      try {
        await tx.tentar(async () => {
          // A trava vai NA gravação (atômica): o aceite pode ter acontecido entre a comparação e aqui.
          const n = await upsertLocal('pedido_externo', row, cli, PEDIDO_AINDA_NAO_TOCADO);
          gravados += n;
          if (n) await recon.aplicarLinha(fila, 'pedido_externo', row, cli);
        });
      } catch (e) {
        if (ehErroDeRecurso(e)) throw e;
        if (e.code === '23503' && row.cliente_id) {
          // O cliente não chegou (nem nesta resposta): entra sem ele, como no pull — nome e telefone vêm no pedido. O vínculo
          // fica guardado na mesma gravação e o recebimento o completa quando o cliente chegar (EDGE-R1-54).
          try {
            await tx.tentar(async () => {
              const n = await upsertLocal('pedido_externo', { ...row, cliente_id: null }, cli, PEDIDO_AINDA_NAO_TOCADO);
              await guardarVinculoPendente(cli, row);
              gravados += n;
            });
            continue;
          } catch (e2) {
            if (ehErroDeRecurso(e2)) throw e2;
            falhas.push(['pedido_externo', e2]);
            continue;
          }
        }
        falhas.push(['pedido_externo', e]);
      }
    }
    pagamentos = await criar('pedido_externo_pagamento', await semOsApagadosAqui(cli, tabelas.pedido_externo_pagamento));
    await cli.query('commit');
  } catch (e) {
    try { await cli.query('rollback'); } catch { /* ignore */ }
    throw e;
  } finally {
    cli.release();
  }
  await enviarAvisosGuardados(avisos);
  if (falhas.length) {
    const amostra = falhas.slice(0, 3).map(([t, e]) => `${t}: ${e.code || ''} ${e.message}`).join(' | ');
    console.error(`  ⚠ conferência de pedidos: ${falhas.length} linha(s) não gravada(s) — ${amostra}`);
    await reportarTelemetria('sync', 'conferencia_pedidos_linha', `${falhas.length} linha(s): ${amostra}`);
  }
  // O pedido que veio só pelo pagamento (EDGE-R1-91) já estava aqui na versão da nuvem: não é o pedido que o pull deixou para trás.
  return { gravados, pagamentos, foraDoCursor: await contarForaDoCursor(pedidos.filter((p) => !soPeloPagamento.has(String(p?.id)))) };
}

// Quantos dos pedidos que a conferência trouxe estavam ATRÁS do cursor do pull — o pull já tinha passado da versão deles
// e nunca os traria (o ERR-280 acontecendo). Vai para a telemetria: é a prova, ou não, de que isso ocorre na loja.
// Comparação no Postgres, com a versão completa (`__v`, microssegundo) e a mesma ordem do keyset da nuvem.
// D-L2 (lateral da frente A na auditoria do Edge, 07/12/2026 — V153): a leitura do mapa caía num `try` que devolvia 0 em
// qualquer falha — a telemetria dizia "nenhum atrás do cursor" quando NÃO MEDIU. Agora o mapa é lido pela régua do recebimento
// (`lerCursoresDoPull`): a falha da leitura, o mapa ilegível ou a comparação que falhou dão `null` (não medido); só o mapa lido
// sem posição do pedido é zero medido (o pull não passou de nenhum).
async function contarForaDoCursor(pedidos) {
  try {
    const lido = await lerCursoresDoPull();
    if (lido.ilegivel) {
      console.warn(`  conferência de pedidos: o mapa de cursores do recebimento está ilegível (${lido.ilegivel}) — não medi quantos estavam atrás dele`);
      return null;
    }
    const cur = String(lido.cursores.pedido_externo ?? '');
    if (!cur) return 0;
    const p = cur.indexOf('|');
    const ts = p >= 0 ? cur.slice(0, p) : cur;
    const cid = p >= 0 ? cur.slice(p + 1) : '';
    const comVersao = pedidos.filter((x) => x?.__v && x?.id);
    if (!comVersao.length) return 0;
    const r = await pool.query(
      `select count(*)::int as n from unnest($1::timestamptz[], $2::uuid[]) as x(v, id)
        where x.v < $3::timestamptz or (x.v = $3::timestamptz and ($4 = '' or x.id <= nullif($4, '')::uuid))`,
      [comVersao.map((x) => x.__v), comVersao.map((x) => x.id), ts, cid],
    );
    return r.rows[0]?.n ?? 0;
  } catch (e) {
    // Só observação: nunca derruba a conferência — e nunca vira zero.
    console.warn(`  conferência de pedidos: não deu para medir quantos estavam atrás do cursor do pull (${causaErro(e)})`);
    return null;
  }
}

// Uma conferência. Nunca rejeita (V3): o laço e o modo de teste só olham o resultado.
async function conferirPedidos({ forcar = false } = {}) {
  if (!bancoPronto && !gravandoDaNuvem) {
    try {
      bancoPronto = (await pool.query('select exists (select 1 from empresa) as ok')).rows[0]?.ok === true;
    } catch { /* banco fora agora: espera a próxima */ }
  }
  const esperar = forcar
    ? null
    : motivoParaEsperar({ gravandoDaNuvem, bancoPronto, pausadoAte: conferenciaPausadaAte });
  if (esperar) return { esperou: esperar };
  try {
    const res = await fetchT(`${CLOUD}/sync/pedidos-pendentes`, { headers: { 'x-sync-token': TOKEN } }, CONFERENCIA_TIMEOUT_MS);
    if (res.status === 404) {
      // Nuvem antes do deploy (ou servidor apontado para outra loja local): o pedido segue pelo ciclo.
      conferenciaPausadaAte = Date.now() + PAUSA_SEM_ROTA_MS;
      return { semRota: true };
    }
    if (!res.ok) throw new Error(`lista dos pedidos HTTP ${res.status}: ${String(await res.text()).slice(0, 200)}`);
    const corpo = await res.json();
    let { ids, versoes } = listaDaNuvem(corpo);
    const corpos = [corpo]; // as páginas lidas (os pagamentos de cada pedido vêm nelas — EDGE-R1-91)
    // EDGE-R1-81 (auditoria do Edge, 07/12/2026 — V84): a lista parava nos 500 primeiros e, com 501 esperando a loja, o mais
    // antigo nunca era visto. Agora, com mais de uma página, vem também uma CONTINUAÇÃO a partir da posição guardada (ou logo
    // depois da 1ª página): a 1ª — onde entra o pedido novo — é lida toda vez, e a continuação anda uma página por conferência
    // até o fim e recomeça. Sem `proximo` (tudo coube, ou a nuvem é de antes da paginação) é como antes.
    let posicao = null; // de onde a próxima conferência continua: null = não mexer; '' = logo depois da 1ª página
    // EDGE-R2-24 (auditoria do Edge R2, 09/12/2026 — V84, V140): a continuação que falhava (503, sem rede, corpo torto) saía
    // por um `throw` ANTES de a 1ª página ser conferida — os pedidos que faltavam nela também não vinham (zero consultas locais,
    // zero pedidos pelo id). Agora a falha da continuação fica só nela: a 1ª página é conferida e aplicada do mesmo jeito, a
    // posição guardada não anda (a próxima conferência tenta a mesma continuação) e a falha sai à parte no resultado e no log.
    let continuacao = null; // a causa da falha da continuação (null = deu certo ou não precisou)
    const depoisDaPrimeira = proximaPosicao(corpo);
    if (depoisDaPrimeira) {
      const lida = await getState(CHAVE_DA_POSICAO, ''); // a falha da leitura derruba a conferência — "não li" não é "do começo"
      posicaoGravada = lida;
      const guardada = posicaoDaLista(lida);
      try {
        const res2 = await fetchT(
          `${CLOUD}/sync/pedidos-pendentes?apos=${encodeURIComponent(guardada ?? depoisDaPrimeira)}`,
          { headers: { 'x-sync-token': TOKEN } },
          CONFERENCIA_TIMEOUT_MS,
        );
        if (!res2.ok) {
          // A posição que a nuvem recusou sai: a próxima continua logo depois da 1ª página.
          if (res2.status === 400 && guardada) await guardarPosicaoDaLista('');
          throw new Error(`lista dos pedidos (continuação) HTTP ${res2.status}: ${String(await res2.text()).slice(0, 200)}`);
        }
        const corpo2 = await res2.json();
        const lista2 = listaDaNuvem(corpo2); // o corpo torto falha aqui, antes de entrar na lista e nos pagamentos
        corpos.push(corpo2);
        ({ ids, versoes } = juntarListas({ ids, versoes }, lista2));
        posicao = proximaPosicao(corpo2) ?? ''; // o fim da lista: a próxima continua logo depois da 1ª página
      } catch (e) {
        continuacao = causaErro(e);
      }
      if (continuacao) {
        conferenciaContinuacaoFalhas++;
        if (conferenciaContinuacaoFalhas === 1 || conferenciaContinuacaoFalhas % 10 === 0) {
          console.warn(
            `pedidos: a continuação da lista falhou (${conferenciaContinuacaoFalhas}× seguida(s)) — a 1ª página é conferida ` +
              `do mesmo jeito e a posição fica para a próxima: ${continuacao}`,
          );
        }
        if (avisarFalha(conferenciaContinuacaoFalhas)) {
          await reportarTelemetria(
            'sync', 'conferencia_pedidos_continuacao_falhando',
            `${conferenciaContinuacaoFalhas} falhas seguidas na continuação da lista: ${continuacao}`,
          );
        }
      } else {
        if (conferenciaContinuacaoFalhas > 0) {
          console.log(`pedidos: a continuação da lista voltou (${conferenciaContinuacaoFalhas} falha(s) antes)`);
        }
        conferenciaContinuacaoFalhas = 0;
      }
    } else if (posicaoGravada) {
      posicao = ''; // a lista voltou a caber numa página: a posição velha sai
    }
    let gravados = 0;
    let foraDoCursor = 0;
    let faltavam = 0;
    let tudoPedido = true; // todos os que faltavam couberam neste pedido pelo id
    if (ids.length) {
      // O que falta aqui ou está mais velho — no Postgres, com a versão inteira (a nuvem manda como o pull manda).
      // Falta aqui, ou está mais velho E a loja ainda não tocou nele (`PEDIDO_AINDA_NAO_TOCADO`). Na ordem da lista: o que
      // espera a loja vem primeiro (a nuvem ordena).
      // EDGE-R1-91 (V66): e o pedido que está aqui, mas a que falta um PAGAMENTO da lista — o que a loja apagou (refez a
      // divisão; a exclusão ainda não subiu, `sync_exclusao`) não conta. Também no pedido que a loja já tocou: dele só
      // entra o pagamento que falta (a linha do pedido continua protegida na gravação).
      const pg = pagamentosDaLista(...corpos);
      const r = await pool.query(
        `with falta_pagamento as (
           select distinct y.pedido
             from unnest($3::uuid[], $4::uuid[]) as y(pedido, pagamento)
             join pedido_externo p on p.id = y.pedido
            where not exists (select 1 from pedido_externo_pagamento pp where pp.id = y.pagamento)
              and not exists (select 1 from sync_exclusao e
                               where e.tenant_id = p.tenant_id and e.tabela = 'pedido_externo_pagamento' and e.registro_id = y.pagamento)
         )
         select x.id::text as id,
                (pedido_externo.id is not null and not coalesce(pedido_externo.updated_at < x.v and ${PEDIDO_AINDA_NAO_TOCADO}, false))
                  as so_pagamento
           from unnest($1::uuid[], $2::timestamptz[]) with ordinality as x(id, v, ordem)
           left join pedido_externo on pedido_externo.id = x.id
          where pedido_externo.id is null
             or (pedido_externo.updated_at < x.v and ${PEDIDO_AINDA_NAO_TOCADO})
             or x.id in (select pedido from falta_pagamento)
          order by x.ordem`,
        [ids, versoes, pg.pedidos, pg.pagamentos],
      );
      const faltam = r.rows.map((x) => x.id).slice(0, LIMITE_POR_ID);
      const soPeloPagamento = new Set(r.rows.slice(0, LIMITE_POR_ID).filter((x) => x.so_pagamento).map((x) => x.id));
      tudoPedido = r.rows.length <= LIMITE_POR_ID;
      faltavam = faltam.length;
      if (faltam.length) {
        const res2 = await fetchT(`${CLOUD}/sync/pedidos-pendentes`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sync-token': TOKEN },
          body: JSON.stringify({ ids: faltam }),
        }, CONFERENCIA_TIMEOUT_MS);
        if (!res2.ok) throw new Error(`pedidos pelo id HTTP ${res2.status}: ${String(await res2.text()).slice(0, 200)}`);
        const data = await res2.json();
        let pagamentos = 0;
        ({ gravados, pagamentos, foraDoCursor } = await gravarPedidosDaNuvem(data?.tabelas ?? {}, soPeloPagamento));
        console.log(
          `pedidos: ${gravados} pedido(s) gravado(s) pela conferência rápida (faltavam ${faltam.length})` +
            (foraDoCursor ? ` — ${foraDoCursor} estava(m) ATRÁS do cursor do pull (não desceria(m) por ele)` : '') +
            (pagamentos ? `; ${pagamentos} pagamento(s) que faltava(m) aqui` : '') +
            (soPeloPagamento.size ? ` (${soPeloPagamento.size} pedido(s) já estava(m) aqui: pedido(s) só pelo pagamento)` : ''),
        );
        if (foraDoCursor) {
          await reportarTelemetria(
            'sync', 'pedido_fora_do_cursor',
            `${foraDoCursor} pedido(s) atrás do cursor do pull trazido(s) pela conferência rápida (ERR-280)`,
          );
        }
      }
    }
    // A posição só anda com a página tratada inteira (V84): sobrando faltantes além do teto do pedido pelo id, a mesma
    // continuação volta na próxima conferência (o que já chegou não é pedido de novo).
    if (posicao != null && tudoPedido) await guardarPosicaoDaLista(posicao);
    if (conferenciaFalhasSeguidas > 0) console.log(`pedidos: conferência rápida voltou (${conferenciaFalhasSeguidas} falha(s) antes)`);
    conferenciaFalhasSeguidas = 0;
    conferenciaOkEm = new Date();
    return { lista: ids.length, faltavam, gravados, foraDoCursor, ...(continuacao ? { continuacao: { erro: continuacao } } : {}) };
  } catch (e) {
    conferenciaFalhasSeguidas++;
    const causa = causaErro(e);
    // Uma linha na 1ª falha e a cada 10 — o ciclo segue trazendo os pedidos; a conferência não enche o log a cada 30 s.
    if (conferenciaFalhasSeguidas === 1 || conferenciaFalhasSeguidas % 10 === 0) {
      console.warn(`pedidos: conferência rápida falhou (${conferenciaFalhasSeguidas}× seguida(s)): ${causa}`);
    }
    if (avisarFalha(conferenciaFalhasSeguidas)) {
      await reportarTelemetria('sync', 'conferencia_pedidos_falhando', `${conferenciaFalhasSeguidas} falhas seguidas: ${causa}`);
    }
    return { erro: causa };
  }
}

// O laço da conferência: setTimeout encadeado (nunca dois ao mesmo tempo) com espalhamento de ±20%.
function agendarConferencia() {
  if (!(PEDIDOS_INTERVALO_MS > 0)) return;
  setTimeout(async () => {
    conferenciaEmCurso = conferirPedidos().catch(() => undefined);
    try { await conferenciaEmCurso; } finally { conferenciaEmCurso = null; }
    agendarConferencia();
  }, proximaConferencia(PEDIDOS_INTERVALO_MS));
}

// Trava de reentrância: se um ciclo demora mais que o intervalo (ex.: push preso em
// timeout 524 da origem), o setInterval NÃO pode disparar outro por cima — senão viram
// pushes CONCORRENTES (seq fora de ordem, dados duplicados) que sobrecarregam a nuvem
// e causam 502 em cascata. Um ciclo por vez; o próximo tick pula se ainda está rodando.
let cicloRodando = false;
let cicloAnteriorMs = 0;
let falhasSeguidas = 0;
let adiamentosSeguidos = 0; // ciclos seguidos com o envio adiado (ERR-278): muitos viram falha
// Desde quando o sync está falhando sem parar (null = sincronizando). Vai na batida (saúde):
// a nuvem deixa de contar como "vivo" o servidor que bate mas não sincroniza e resgata os
// pedidos online dele (ERR-132 — o servidor em laço batia a cada ciclo e segurava os pedidos).
// Guardado em sync_state para sobreviver ao reinício do serviço.
let falhandoDesde = null;
async function marcarSync(ok, causa) {
  try {
    if (ok) {
      falhandoDesde = null;
      await setState('sync_falhando_desde', '');
      await setState('sync_ultimo_ok', new Date().toISOString());
    } else {
      if (!falhandoDesde) {
        falhandoDesde = new Date();
        await setState('sync_falhando_desde', falhandoDesde.toISOString());
      }
      await setState('sync_ultimo_erro', `${new Date().toISOString()} ${causa}`.slice(0, 500));
    }
  } catch { /* best-effort: a falta de recurso que derrubou o sync pode derrubar isto também */ }
}
async function lerFalhandoDesde() {
  try {
    const v = await getState('sync_falhando_desde', '');
    const t = v ? new Date(v) : null;
    falhandoDesde = t && !isNaN(t.getTime()) ? t : null;
  } catch { /* segue sem */ }
}
async function ciclo() {
  if (cicloRodando) {
    console.warn(`ciclo anterior ainda em execução — pulando este tick`);
    return;
  }
  cicloRodando = true;
  let erro = null, p = 0, u = 0;
  try {
    // HEARTBEAT CEDO (liveness): antes das operações longas (pull/push grandes ou um
    // RESTORE de estado). Antes, o heartbeat só saía no FIM do ciclo (linha ~490); um
    // restore de minutos atrasava o "estou vivo" além do limite de 3min → a NUVEM
    // considerava o edge OFFLINE e MATERIALIZAVA o pedido novo lá (setando comanda_id)
    // ou o CloudFallbackProcessor o assumia → ao descer com comanda_id preenchido, o
    // EdgePedidosProcessor (que só pega comanda_id NULL) nunca materializava local:
    // "o pedido não entra no servidor edge". O ping antecipado mantém a nuvem deferindo.
    // Batida ANTECIPADA só quando ela importa: restauração pedida ou ciclo anterior longo
    // (a nuvem precisa saber que a loja está viva antes de uma operação demorada). Fora
    // disso é uma requisição por minuto por loja sem função — em 5.000 lojas, 83 por segundo.
    const precisaPingCedo =
      cicloAnteriorMs > 30000 || (await getState('restaurar_solicitado', '0')) === '1';
    if (precisaPingCedo) await heartbeat(0, 0, null, false, { presenca: true }); // só presença (EDGE-R1-108)
    const inicioCiclo = Date.now();
    // Antes de qualquer troca: tira do banco o que é de OUTRA loja (uma vez por instalação).
    // Rodando depois do push, a loja chegaria a empurrar linhas que vai apagar na sequência.
    try { await limparEscopoDeOutrasLojas(); } catch (e) { console.warn(`limpeza de escopo: ${e.message}`); }
    try { await reenviarLancamentosDoCaixa(); } catch (e) { console.warn(`reenvio dos lançamentos do caixa: ${e.message}`); }
    try {
      // A conferência rápida dos pedidos em curso termina antes: as duas gravando as mesmas linhas se travariam (ERR-280).
      if (conferenciaEmCurso) await conferenciaEmCurso;
      gravandoDaNuvem = true;
      try {
        p = await pull();
      } finally {
        gravandoDaNuvem = false;
      }
      u = await push();
      // Envio adiado (429 "em curso" ou passou do tempo, ERR-278): o pull rodou e o resto subiu — não é falha, não estica
      // o intervalo nem tira o servidor de "vivo" para a nuvem. Adiado muitos ciclos seguidos vira falha.
      if (envioAdiado) {
        adiamentosSeguidos++;
        if (adiamentoViraFalha(adiamentosSeguidos)) {
          throw new Error(`envio adiado ${adiamentosSeguidos} ciclos seguidos — ${envioAdiado.tabela}: ${envioAdiado.motivo}`);
        }
      } else {
        adiamentosSeguidos = 0;
      }
      falhasSeguidas = 0;
      console.log(`sync ok — pull ${p} linha(s), push ${u} linha(s)${envioAdiado ? ` (${envioAdiado.tabela} fica para o próximo ciclo: ${envioAdiado.motivo})` : ''}`);
      await marcarSync(true);
    } catch (e) {
      erro = e.message;
      falhasSeguidas++;
      const causa = causaErro(e);
      console.error(`sync FALHOU: ${causa}`);
      await marcarSync(false, causa);
      // Rede caída ou impasse do banco da loja, que o ciclo seguinte refaz: aviso até a 3ª seguida; depois, erro (achados
      // do vigia de 10/12/2026 — `telemetriaDaFalhaDoCiclo`).
      const { tipo, nivel } = telemetriaDaFalhaDoCiclo(causa, falhasSeguidas);
      await reportarTelemetria('sync', tipo, causa, nivel);
    }
    // A marca "restaurando" que sobrou (reinício do serviço com o banco fora, começo sem confirmação, falha sem soltar a marca):
    // conferida a cada ciclo até o banco responder — antes da pergunta do pedido, que o 'incerta' pode devolver à fila
    // (EDGE-R1-121, EDGE-R1-95). Nunca rejeita.
    await conferirRestauracaoPresa();
    // Restauração sob demanda (botão do app grava a flag em sync_state).
    if ((await getState('restaurar_solicitado', '0')) === '1') {
      await heartbeat(p, u, erro, false, { presenca: true }); // ping ANTES do restore longo (mantém a nuvem deferindo; só presença)
      // RESTORE = SNAPSHOT (arquivo). A paginação linha-a-linha foi APOSENTADA (frágil a
      // 502-por-lote/FK/cursor, "não carregava local" — decisão do gestor 01/09). Baixa UM
      // arquivo da nuvem e carrega numa transação com FK desligada. Sem fallback pro
      // page-by-page: se falhar, loga/telemetra e o gestor re-dispara (a flag já foi consumida).
      if (conferenciaEmCurso) await conferenciaEmCurso;
      gravandoDaNuvem = true; // a conferência rápida dos pedidos espera a carga (ERR-280)
      try {
        await restaurarSnapshot();
      } catch (e) {
        const causa = causaErro(e);
        console.error(`Restore (snapshot) FALHOU: ${causa}`);
        try { await setState('restore_erro', String(causa).slice(0, 500)); } catch { /* best-effort */ }
        await reportarTelemetria('sync', 'snapshot_erro', causa);
      } finally {
        gravandoDaNuvem = false;
      }
    }
    await licenca();
    // Batida RICA do fim do ciclo: traz de carona os comandos pendentes e o aviso de
    // atualização, então as duas consultas separadas só acontecem se a nuvem não mandar nada.
    const resposta = await heartbeat(p, u, erro, true);
    await verificarComandos(resposta?.comandos);
    if (resposta?.atualizacao) await updateCheck(resposta.atualizacao);
    else {
      // Nuvem antiga (sem carona): mantém as janelas de abertura e o check periódico.
      await updateCheckSeJanela();
      await updateCheckPeriodico();
    }
    await atualizacaoAgendada();
    cicloAnteriorMs = Date.now() - inicioCiclo;
  } catch (e) {
    // BLINDAGEM: NENHUM erro de ciclo pode derrubar o daemon. O try interno cobre só
    // pull/push; um throw de licenca/verificarComandos/updateCheck/heartbeat (aqui fora)
    // subia até o `await ciclo()` do boot e CRASHAVA o processo → NSSM reiniciava em loop
    // e nunca chegava a "sync ok". Agora loga + telemetria e segue no próximo tick.
    console.error(`ciclo ERRO (blindado): ${causaErro(e)}`);
    try { await reportarTelemetria('sync', 'ciclo_erro', causaErro(e)); } catch { /* best-effort */ }
  } finally {
    cicloRodando = false; // libera SEMPRE — mesmo com erro, o próximo tick pode rodar
  }
}

// Hora/dia locais no fuso do Brasil (as janelas seguem o relógio da loja).
function spParts() {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  return {
    data: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    dia: d.getDay(), // 0=domingo..6=sábado (igual ao cadastro de horários)
    minutos: d.getHours() * 60 + d.getMinutes(),
  };
}

// Minutos desde a meia-noite da ABERTURA de hoje (cardapio_config.horarios).
// Sem horário cadastrado para o dia → padrão 04:00 (240).
async function aberturaHojeMin(diaSemana) {
  try {
    const r = await pool.query('select horarios from cardapio_config limit 1');
    const arr = Array.isArray(r.rows[0]?.horarios) ? r.rows[0].horarios : [];
    const h = arr.find((x) => Number(x.dia) === diaSemana && x.ativo && x.abre);
    if (h && /^\d{1,2}:\d{2}$/.test(h.abre)) {
      const [hh, mm] = h.abre.split(':').map(Number);
      return hh * 60 + mm;
    }
  } catch {
    /* sem tabela/linha → cai no padrão */
  }
  return 240; // 04:00
}

// ─────────────────────────────────────────────────────────────────────────────
// PENDÊNCIAS: o que existe SÓ aqui e não tem como voltar da nuvem.
//
// O --descarregar sobe as tabelas de PUSH_TABLES. Ele sai 0 mesmo quando o banco
// guarda dado de uma tabela que NINGUÉM sincroniza (NFC-e, tarefa, checklist,
// vistoria, escala…) — e o instalador apaga o banco confiando nesse 0. Isto aqui
// fecha esse buraco: antes de liberar o apagamento, varre o banco e exige que toda
// tabela com dado da loja esteja em uma destas três situações:
//   • sobe (está em PUSH_TABLES — o --descarregar acabou de enviar);
//   • volta da nuvem (catálogo/controle que o pull rebaixa, listado abaixo);
//   • é descartável (fila de trabalho da máquina, recalculável).
// Qualquer outra com pelo menos uma linha BLOQUEIA o apagamento. A regra é ao
// contrário de uma lista de proibidas de propósito: tabela nova que ninguém
// classificou trava o wipe em vez de ser apagada em silêncio.
// ─────────────────────────────────────────────────────────────────────────────

// Volta da nuvem no pull (direção 'desce' no sync-config): apagar é seguro.
// O cadastro da loja (unidade … produto_combo_item, tipo_ocorrencia, os vínculos) também SOBE desde a fase 3B
// (PUSH_TABLES): o --descarregar manda a edição feita aqui antes de apagar, e o pull a traz de volta.
const VOLTA_DA_NUVEM = new Set([
  'empresa', 'unidade', 'setor', 'funcao', 'perfil_acesso', 'colaborador', 'turno',
  'etiqueta', 'kds_alerta_config', 'ficha_tecnica', 'ficha_ingrediente', 'produto_variacao',
  'produto_combo_item', 'bot_regra', 'feriado', 'tipo_ocorrencia',
  // Paridade (mig 272): vínculos de cadastro, módulos, cupom e encomenda também são
  // master na nuvem. Tem de bater com a direção declarada no sync-config — o teste
  // pendencias-wipe.spec.ts falha se as duas listas se separarem.
  'funcao_setor', 'colaborador_funcao', 'modulo_ativacao', 'cupom',
  'encomenda_regra_sinal', 'encomenda_recorrencia', 'banner',
  // Fiscal (mig 278): a configuração do emitente é master na nuvem e DESCE — sem ela a
  // loja não tem CNPJ, endereço nem CSC para montar o cupom. A NFC-e passou a voltar
  // também: é guarda obrigatória de 5 anos do emitente, e é dela que a numeração se
  // recupera num banco novo (sem as notas de volta, o contador reiniciaria em 1 e
  // repetiria chave de acesso).
  'fiscal_config', 'nota_fiscal',
  // A inutilização também volta: sem ela, um banco novo não saberia que aquela faixa já foi
  // regularizada e a tela pediria o pedido de novo (a SEFAZ devolveria 563).
  'fiscal_inutilizacao', 'fiscal_evento',
  // O entregador do pedido de marketplace como o canal vê (mig 294): só a nuvem escreve, só desce.
  'pedido_logistica',
  // O "Cheguei" do cliente da retirada (mig 354): só a nuvem escreve, só desce.
  'pedido_chegada',
  // A espera do pedido de retirada pronto (mig 629): só a nuvem escreve, só desce.
  'retirada_espera',
  // Os tipos de sangria e o tipo dito depois (mig 640): só a nuvem escreve, só descem.
  'tipo_sangria', 'sangria_correcao',
  // O aviso na hora de lançar (mig 658, Regras do salão): só a nuvem escreve, só desce.
  'salao_na_conta',
  // A foto certa de cada tarefa (mig 654): só a nuvem escreve, só desce.
  'foto_certa',
  // O ajuste do lixo, o lote que se usa antes e a mudança em teste (mig 673): só a nuvem escreve, só descem.
  'lixo_ajuste', 'lote_primeiro', 'lixo_mudanca',
  // O "Perdi o celular" (Mister v6, M6c, mig 473): o corte das sessões de uma pessoa — só a nuvem escreve, só desce.
  'sessao_corte',
  // O sinal da escala de cada pessoa (mig 577: o domingo a cada 2 semanas das empregadas, CLT art. 386) — só a nuvem escreve
  // (o PUT dos dados pessoais), só desce.
  'colaborador_regra_trabalho',
  // O turno oferecido aos intermitentes (mig 589): só as contagens — só a nuvem escreve (a oferta e as respostas), só desce.
  'turno_oferecido',
]);

// DONA É A NUVEM (regra de distribuição): licença, telemetria, campanhas, credenciais de
// integração e o app do entregador. A cópia local, quando existe, é criada só para as
// consultas não quebrarem — o dado verdadeiro está na nuvem, então apagar não perde nada.
const SO_NUVEM = new Set([
  'ativacao', 'revenda', 'reautorizacao_edge', 'cadastro_pendente', 'edge_heartbeat', 'suporte_sessao',
  'telemetria_evento', 'api_client', 'webhook_subscription', 'integracao', 'integracao_token',
  'campanha', 'campanha_envio', 'marketing_optout', 'whatsapp_numero', 'whatsapp_template', 'whatsapp_mensagem',
  // O histórico do consentimento de marketing (mig 300, @cloud-only): só a nuvem grava (o SAIR, o checkout do cardápio).
  'marketing_consentimento',
  'cliente_otp', 'cliente_link', 'cardapio_evento', 'cardapio_senha_seq', 'pedido_notificacao', 'bot_atendimento',
  'entregador_dispositivo', 'entregador_chegada', 'entregador_localizacao', 'entregador_posicao', 'entregador_fila',
  'entregador_config', 'entregador_saida', 'entregador_fechamento', 'entregador_perfil_pagamento', 'entregador_preferencia',
  'edge_comando', 'edge_release', 'no_local',
  // Fechamento mensal do ponto: a nuvem tem o histórico inteiro, o servidor local só a
  // janela de espelho (~60 dias) — fechar o mês aqui daria um mês incompleto. O cron e a
  // rota que o geram passaram a ser só-nuvem; a cópia local, se existir de uma versão
  // antiga, é justamente a errada e não faz falta.
  'ponto_fechamento',
  // Certificado A1 e CSC (mig 279). A cópia-MESTRA fica na nuvem, cifrada com a chave dela.
  // NUNCA sincroniza: cada lado cifra com a SUA `SEGREDOS_CHAVE`, então o valor de um banco
  // não abre no outro. Hoje a loja NÃO tem cópia (as rotas de cadastro são só-nuvem); a
  // entrega à loja, cifrada com a chave DELA, é a etapa seguinte do P2. Apagar a cópia local
  // numa reinstalação não perde nada — a mestra está na nuvem.
  'fiscal_credencial',
  // A conferência fiscal dos produtos (mig 614, @cloud-only): a lista mandada ao contador, o que ele respondeu, o PIN de quem
  // corrige, os ajustes e a nota de teste de cada loja. O código corrigido desce como qualquer mudança do cadastro (a tabela
  // `produto`); a conferência em si só existe na nuvem. A `fiscal_ncm` (a descrição de cada NCM) nem empresa tem.
  'fiscal_conferencia_lote', 'fiscal_conferencia_evento', 'fiscal_conferencia_pin', 'fiscal_conferencia_ajuste',
  'fiscal_conferencia_loja', 'fiscal_ncm',
  // Robô de WhatsApp (mig 342, @cloud-only): a pausa do robô numa conversa e o ajuste da loja. O robô e a caixa de
  // conversas só existem na nuvem (a loja usa a caixa repassando para ela) — a loja não tem estas tabelas.
  'robo_pausa', 'robo_config',
  // Gerente no WhatsApp (mig 375, @cloud-only): o WhatsApp ligado de cada gestor e os avisos que saíram para ele. Os
  // webhooks do WhatsApp e a rotina dos avisos só existem na nuvem — a loja não tem estas tabelas.
  'gestor_whatsapp', 'aviso_gestor_whatsapp',
  // O pedido em montagem na conversa do robô (mig 344, @cloud-only). Registrado, vira pedido pelo caminho do cardápio
  // online e desce à loja como qualquer pedido — o carrinho em si nunca vai.
  'robo_carrinho',
  // "Já avisei este pedido do atraso" (mig 347, @cloud-only): o aviso automático sai pelo WhatsApp oficial, só da nuvem.
  'pedido_aviso_atraso',
  // "Já mandei este aviso ao cliente da 99" (mig 388, @cloud-only): o rastreio da 99 sai pelo WhatsApp da loja, só da
  // nuvem — a loja não tem esta tabela.
  'pedido_aviso_99',
  // As fotos do cliente lidas pela IA (mig 442, @cloud-only): o limite por dia e a última descrição. A leitura e o robô
  // moram na nuvem — a loja não tem esta tabela.
  'robo_foto_lida',
  // Os avisos ao entregador (mig 391, @cloud-only): o app do entregador fala com a nuvem; o Atendimento do servidor da
  // loja pede à nuvem — a loja não tem esta tabela.
  'entregador_aviso',
  // O recado do cliente à entrega sem entregador marcado (mig 571, @cloud-only — F2b da Q9): o atendente do chat grava na
  // nuvem; o Painel do Delivery do servidor da loja pede à nuvem — a loja não tem esta tabela.
  'entrega_recado',
  // "Já avisei este cliente nesta pausa" (mig 395, @cloud-only): o atendente recebe as mensagens na nuvem; a loja não
  // tem esta tabela.
  'pausa_aviso_cliente',
  // "Disponível / Ocupado: embalando" de quem atende pelo app "Regem Atendimento" (mig 353, @cloud-only): o app fala
  // com a nuvem (decisão do dono, 02/11/2026); a loja não tem esta tabela.
  'atendimento_presenca',
  // A ponte do chat do iFood e da 99 (mig 366, @cloud-only): o programa da ponte fala com a nuvem; as mensagens do chat
  // e a presença de cada ponte moram lá — a loja não tem estas tabelas.
  'chat_ponte', 'chat_plataforma_msg',
  // O Instagram Direct (mig 377, @cloud-only): o aviso da Meta chega na nuvem e o acesso da conta mora lá (cifrado) —
  // a loja não tem estas tabelas; a conversa do caso, ela pede à nuvem.
  'instagram_conta', 'instagram_mensagem', 'instagram_contato',
  // Os comentários dos posts do Instagram (mig 384, @cloud-only — F6 do atendente virtual): o aviso `comments` da Meta
  // chega na nuvem e a resposta sai de lá; a loja não tem a tabela (a tela do servidor da loja pede à nuvem).
  'instagram_comentario',
  // As marcações do Instagram (mig 387, @cloud-only): a menção no story e o @ da loja no post de outra pessoa chegam no aviso
  // da Meta, na nuvem; a IA e a resposta saem de lá; a loja não tem a tabela (a tela do servidor da loja pede à nuvem).
  'instagram_marcacao',
  // O Messenger do Facebook (mig 386, @cloud-only — a última fase do atendente virtual): o aviso da Meta chega na nuvem, o
  // acesso da página mora lá (cifrado) e a escolha da página também; a loja não tem estas tabelas (pede à nuvem).
  'messenger_conta', 'messenger_mensagem', 'messenger_contato', 'messenger_escolha',
  // A marca da fala do atendente virtual no WhatsApp (mig 385, @cloud-only — "Corrigir no WhatsApp"): a resposta do robô e
  // a caixa de conversas moram na nuvem; a loja não tem a tabela (a caixa do servidor da loja pede à nuvem).
  'whatsapp_do_robo',
  // Treinar o atendente (mig 382, @cloud-only): a conversa de teste com o robô, as mensagens dela e o que a loja ensinou
  // ao atendente — o robô e as instruções moram na nuvem; a loja não tem estas tabelas.
  'atendente_teste', 'atendente_teste_msg', 'atendente_conhecimento',
  // As automáticas de Delivery › Marketing (mig 356, @cloud-only): os ajustes e o que cada uma mandou — o WhatsApp e o
  // cardápio moram na nuvem; a loja não tem estas tabelas.
  'relacionamento_config', 'relacionamento_envio',
  // O aniversário do cliente e as regras de cupom (pessoal, "só aniversariantes") — mig 357, @cloud-only: o cadastro de
  // clientes, o cardápio e o robô moram na nuvem; a loja não tem estas tabelas.
  'cliente_aniversario', 'cupom_regra',
  // O pedido de avaliação no Google depois da entrega (mig 365, @cloud-only): sai pelo WhatsApp oficial, só da nuvem; o
  // toque no link também chega lá. A loja não tem esta tabela.
  'avaliacao_pedida',
  // A nota do pedido pelo cliente (mig 453, @cloud-only): a página do pedido (`/r/…`) só roda na nuvem; Delivery ›
  // Avaliações, no servidor da loja, pede à nuvem. A loja não tem esta tabela.
  'pedido_avaliacao',
  // O formulário da nota no WhatsApp oficial (mig 456, @cloud-only): a DMS cria e publica na conta da loja pela nuvem —
  // só ela fala com a Meta. A loja não tem esta tabela.
  'whatsapp_flow',
  // O perfil do cliente (mig 459, @cloud-only; F1a do docs/plano-perfil-cliente.md): o perfil calculado, as escolhas do
  // cliente sobre os próprios dados, o que ele contou e a última volta da rotina — o perfil é calculado e servido pela
  // nuvem (o robô, as campanhas e o cardápio moram lá). A loja não tem estas tabelas.
  'cliente_perfil', 'cliente_escolha', 'cliente_declarado', 'perfil_cliente_execucao',
  // A prova do aviso do perfil (mig 489, @cloud-only): o cardápio, onde o cliente responde, mora na nuvem.
  'cliente_aviso_perfil',
  // O calendário da loja (mig 461, @cloud-only; F2 do mesmo plano): os eventos que a loja cadastra em Delivery › Clientes
  // › Calendário de eventos e a cópia por loja e dia que a rotina noturna da nuvem grava. A loja não tem estas tabelas.
  'evento_loja', 'calendario_loja_dia',
  // O que move cada cliente (mig 463, @cloud-only; F3 parte 2): a sensibilidade a eventos, medida na rotina da nuvem.
  'cliente_evento_sensibilidade',
  // Os cliques do cardápio (mig 466, @cloud-only; F4): anônimos por sessão, apagados aos 90 dias — o cardápio mora na nuvem.
  'cardapio_interacao',
  // O Pulso (mig 470, @cloud-only; F7 parte 4): a cópia dos eventos da base nacional, o estado da leitura e o clima por
  // município — dado da distribuição, sem empresa; quem lê o Pulso é a nuvem.
  'pulso_evento', 'pulso_estado', 'clima_municipio_dia',
  // O freio do "viu e não pediu" na conversa (mig 481, @cloud-only; F7 parte 4d): quando o lembrete foi entregue ao
  // atendente virtual — quem monta o cartão do cliente é a nuvem.
  'cliente_lembrete_viu',
  // O Clube de recompra (mig 471, @cloud-only; A0 do docs/plano-clube-e-banner.md): a configuração da empresa e o catálogo
  // de prêmios — o clube roda na nuvem (a rotina olha os pedidos entregues que sobem da loja). A loja não tem estas tabelas.
  // O direito de cada cliente (mig 474, A1): o prêmio que ganhou, com o cupom pessoal — dado por uma rotina da nuvem.
  'clube_config', 'clube_premio', 'clube_direito',
  // iFood pelo Orzuni (mig 370, @cloud-only): a ligação de cada loja com o Orzuni (segredo cifrado com a chave da nuvem) e
  // a fila do envio — só a nuvem fala com o Orzuni; a edição feita na loja chega lá pelo sincronismo e enfileira lá.
  'orzuni_ligacao', 'orzuni_envio',
  // O clique Regem → Orzuni (mig 416, @cloud-only): o pedido de autorização em curso (o verificador do PKCE cifrado com a
  // chave da nuvem). Só a nuvem pede e troca o código; a loja não tem esta tabela.
  'orzuni_clique_pedido',
  // A fila do envio à 99, item a item (mig 402, @cloud-only; R3 F2): só a nuvem fala com a 99 (o auth_token é dela); a
  // edição feita na loja chega lá pelo sincronismo do produto e enfileira lá. A loja não tem esta tabela.
  'food99_envio',
  // "Conferir com os apps" (mig 405, @cloud-only; R3 F4a): a última leitura do iFood (pelo Orzuni) e da 99 de cada loja e o
  // "Ignorar" das linhas — só a nuvem lê os apps (as credenciais são dela); a tela do servidor da loja pede à nuvem.
  'conferencia_app_leitura', 'conferencia_app_ignorado',
  // "％ Taxas e margem" de cada loja (mig 407, @cloud-only; R3 F5): o que a calculadora de preço usa; os números das vendas
  // saem da nuvem na hora. A tela do servidor da loja pede à nuvem.
  'catalogo_taxas',
  // O estorno do Pix no cancelamento (mig 372, @cloud-only): a rotina da nuvem pede o estorno ao gateway (o token é da
  // nuvem); o cancelamento feito na loja chega lá pelo sincronismo do pedido. A loja não tem esta tabela.
  'pedido_estorno',
  // O Pix do item que o robô põe no pedido já pago (mig 373, @cloud-only): o robô, o gateway e a rotina moram na nuvem; a
  // mudança paga desce à loja como alteração "pedida" (comando do servidor), nunca esta tabela.
  'pedido_adicional_pix',
  // A devolução PARCIAL do Pix (mig 557, @cloud-only): o item tirado do pedido pago volta ao cliente pelo gateway (o token é
  // da nuvem). A alteração aplicada na loja sobe pelo `pedido_alteracao` e a rotina da nuvem enfileira lá; a loja não tem
  // esta tabela.
  'pedido_devolucao_pix',
  // O tempo estimado automático (mig 560, @cloud-only — F1, modo sombra): a rotina da nuvem mede cada loja de 5 em 5 min pelos
  // pedidos que já sobem pelo envio; a foto, o resumo por hora, os níveis, os episódios e a promessa de cada pedido moram lá.
  // A loja não tem estas tabelas.
  'tempo_loja_foto',
  'tempo_loja_hora',
  'tempo_loja_aprendizado',
  'tempo_episodio',
  'pedido_prazo',
  // Os ajustes do tempo estimado de cada loja e as marcas de chuva (mig 561, @cloud-only — F2b): a rotina e o atendente moram
  // na nuvem; o painel do servidor da loja pede à nuvem (`tempo-agora.service.ts`). A loja não tem estas tabelas.
  'tempo_loja_ajuste',
  'tempo_chuva',
  // A vez do cliente na entrega (mig 568, @cloud-only): o pedido que saiu fora da vez espera ali o aviso "o entregador está
  // indo até você" — a rotina e o WhatsApp oficial moram na nuvem; a loja só diz, no aviso de "saiu", se o pedido espera a vez.
  // A loja não tem esta tabela.
  'pedido_aviso_vez',
  // Vagas e candidatos (mig 389, @cloud-only): a página pública de vagas e as fichas que chegam por ela moram na nuvem;
  // a loja não tem estas tabelas (Pessoas › Candidatos é tela da nuvem).
  'vaga_pagina',
  'vaga_qr',
  'candidato',
  'candidato_experiencia',
  'candidato_curso',
  'candidato_evento',
  // As aberturas da página de vagas por dia e origem (mig 430, @cloud-only): somadas pela página pública, na nuvem.
  'vaga_abertura',
  // A fila do aviso da vaga pelo número de marketing (mig 438, @cloud-only): quem manda é a rotina da NUVEM.
  'vaga_aviso',
  // A pré-entrevista pelo atendente (mig 580, @cloud-only): o andamento da conversa, a decisão da gerente (2 anos) e os
  // ajustes de Pessoas › Contratação — o WhatsApp e a ficha moram na nuvem; a loja não tem estas tabelas.
  'pre_entrevista',
  'candidato_decisao',
  'contratacao_ajuste',
  // A vaga CLT que nasce da Escala (mig 581, @cloud-only): o turno em aberto que se repete, a vaga com o salário em número, o
  // piso da função e o acordo coletivo da 12x36 com o PDF — a rotina e a tela são da nuvem; a loja não tem estas tabelas.
  'vaga',
  'turno_em_aberto',
  'funcao_piso',
  'acordo_coletivo',
  // A admissão, o contrato e o eSocial (migs 583 a 585, @cloud-only): o link seguro, os documentos cifrados, o envelope do
  // contrato, os envios ao eSocial e o e-CNPJ da DMS — tudo mora na nuvem; a loja só recebe os sinais da
  // `colaborador_regra_trabalho` (menor de 18 e admissão pendente, mig 582), que já desce.
  'admissao',
  'admissao_documento',
  'admissao_evento',
  'contrato_envelope',
  'esocial_empresa',
  'esocial_estabelecimento',
  'esocial_funcao',
  'esocial_envio',
  'esocial_certificado_dms',
  // O turno oferecido e a convocação (mig 590, @cloud-only): quem foi avisado e o que respondeu, o link da página do
  // trabalhador, a convocação com o prazo e a multa e o histórico dela — tudo na nuvem; a loja só recebe as contagens do
  // `turno_oferecido` (mig 589), que já desce.
  'turno_oferecido_aviso',
  'trabalhador_link',
  'convocacao',
  'convocacao_evento',
  // A conta do dia do intermitente (mig 591, @cloud-only): a conta de cada turno, o pagamento lançado com o comprovante e o recibo
  // cifrados, o histórico e o vale-transporte do turno — a rotina, a tela e a página da pessoa são da nuvem.
  'conta_do_dia',
  'conta_do_dia_lancamento',
  'conta_do_dia_evento',
  'vale_transporte_do_turno',
  // As regras da escala de cada loja (mig 604, @cloud-only; fase E1 da escala montada pela conversa): a conferência e a montagem
  // rodam na nuvem; a loja recebe só as alocações publicadas, pelo caminho de sempre.
  'escala_regra_loja',
  // Cada "Montar a escala" (mig 606, @cloud-only; fase E2): o pedido, a prévia e o que foi publicado. O montador roda na nuvem.
  'escala_montagem',
  // A conversa com a IA (mig 606, @cloud-only; fase E4): o liga/desliga de cada loja e as mensagens usadas no dia.
  'escala_conversa',
  // O entregador intermitente e o MEI prestador (mig 594, @cloud-only): com que ele entrega e o CNPJ, a pasta do motofrete cifrada, o
  // substituto, o km das saídas, o pedido oferecido e a NFS-e. O app do entregador e as telas são da nuvem; a loja pede a ela.
  'entregador_cadastro',
  'entregador_substituto',
  'entregador_documento',
  'entregador_km',
  'entregador_oferta',
  'entregador_nfse',
  // O vigia do servidor da loja (mig 414, @cloud-only): os episódios de incidente que a NUVEM abre a partir do sinal dos
  // servidores. A rotina só roda na nuvem — a loja não tem esta tabela.
  'vigia_incidente',
  // IA por empresa (mig 415, @cloud-only): a chave de IA do lojista (cifrada com a chave da NUVEM — nunca desce para a
  // loja) e o medidor de uso. Quem fala com o modelo é a nuvem — a loja não tem estas tabelas.
  'ia_credencial',
  'ia_uso_dia',
  // O Mister (mig 417, @cloud-only): o telefone ligado a cada gestor, o estado da conversa e o registro das mensagens
  // recebidas pelo número da DISTRIBUIÇÃO. Quem atende o número é a nuvem — a loja não tem estas tabelas.
  'mister_vinculo',
  'mister_conversa',
  'mister_mensagem',
  // As perguntas ao Mister (mig 418, @cloud-only): a fila e a trilha do agente de IA. Quem responde é a nuvem.
  'mister_pergunta',
  // O diário do Mister (mig 592, @cloud-only): cada decisão de mandar ou segurar uma mensagem (o teto contra enxurrada). Quem
  // manda é a nuvem — a loja não tem esta tabela.
  'mister_diario',
  // As ordens e os sinais de cada pessoa ao Mister (mig 595, @cloud-only): o horário de ficar quieto, o "não me mande isso", o
  // que ela fez com o que ele mandou e a conversa na tela. Quem responde é a nuvem — a loja não tem estas tabelas.
  'mister_preferencia',
  'mister_calado',
  'mister_sinal',
  'mister_tela',
  'mister_decisao',
  // O aplicativo do Mister (mig 674, @cloud-only): a liberação por empresa, o código da entrada, os celulares e os ajustes de cada
  // pessoa e a resposta denunciada. Ele só fala com a nuvem — a loja não tem estas tabelas.
  'app_mister_empresa',
  'app_mister_codigo',
  'app_mister_aparelho',
  'app_mister_pessoa',
  'app_mister_denuncia',
  // O que o Mister aprendeu de cada pessoa (mig 657, @cloud-only): só ela lê, e quem responde é a nuvem.
  'mister_perfil',
  'mister_perfil_linha',
  'mister_perfil_mudanca',
  // O PIN só para aprovar pelo Mister (mig 598, @cloud-only): o resumo dele e a frase cifrada nunca descem ao computador da loja.
  'mister_aprovacao',
  // O que o Mister mandou (mig 574, @cloud-only): para a resposta que cita uma mensagem chegar à IA com o texto. Só nuvem.
  'mister_enviada',
  // O atendente virtual no Regem (mig 519, @cloud-only): a memória da conversa e a trilha de cada resposta. Quem responde
  // ao cliente é a nuvem — a loja não tem esta tabela.
  'atendente_turno',
  // As respostas em andamento do atendente (mig 522, @cloud-only): para retomar a que parou num reinício da API. Só nuvem.
  'atendente_resposta',
  // O contador diário do atendente (mig 544, @cloud-only, D2 do desempenho): por empresa, loja, canal e dia, recalculado pela
  // rotina da nuvem a partir das respostas — sem texto de cliente. Só nuvem.
  'atendente_dia',
  // O resumo do marketing que o Liame grava pela porta de integração (mig 541, PC11a, @cloud-only): quem recebe e quem o
  // Mister lê é a nuvem — a loja não tem esta tabela.
  'marketing_resumo',
  // O que os outros sistemas da DMS viram e mandaram ao Mister (mig 671, @cloud-only): quem recebe, conta à pessoa e faz é a nuvem — a loja não
  // tem estas tabelas.
  'sugestao_de_fora',
  'sugestao_de_fora_recusa',
  // O pedido do próximo plano de conteúdo feito ao Mister (mig 603, P55, @cloud-only): quem guarda, avisa o Liame, recebe a
  // resposta e conta a quem pediu é a nuvem — a loja não tem esta tabela.
  'marketing_pedido_plano',
  // Os avisos do Mister (mig 419, @cloud-only): para onde vai cada tipo e os episódios com a trilha. Quem avisa é a nuvem.
  'mister_aviso_regra',
  'mister_aviso',
  // Os relatórios do Mister (mig 420, @cloud-only): o horário de cada um e cada envio. Quem faz e manda é a nuvem.
  'mister_relatorio_regra',
  'mister_relatorio',
  // As propostas do Mister (mig 428, @cloud-only): o procedimento proposto para um aviso, a autorização e a conferência.
  // Quem propõe, executa e confere é a nuvem.
  'mister_proposta',
  // O que o Mister pode fazer sem perguntar (mig 651, @cloud-only): a frase que o presidente assinou, a loja que saiu dela, cada uso, o que foi
  // oferecido ou pedido, os ajustes, e os cancelamentos do dia que já ocupam o limite do atendente. Quem confere, faz e conta é a nuvem.
  'mister_autorizacao',
  'mister_autorizacao_fora',
  'mister_autorizacao_uso',
  'mister_autorizacao_oferta',
  'mister_autorizacao_ajuste',
  'atendente_cancela_dia',
  // A loja nos assistentes de IA e o Regem na IA do dono (mig 655): quem chegou por um assistente, o que o gerente pediu, e a porta de consulta,
  // que só existe na nuvem.
  'assistente_chegada',
  'assistente_vitrine',
  'assistente_pedido',
  // O que se leu do Google de cada loja, e o que o presidente mandou corrigir lá (mig 669).
  'assistente_google',
  'assistente_google_correcao',
  'ia_dono_ajuste',
  'ia_dono_ligacao',
  'ia_dono_codigo',
  'ia_dono_token',
  'ia_dono_consulta',
  // Os documentos por foto do Mister (mig 439, @cloud-only): o boleto ou a conta que chegou pelo WhatsApp do Mister, o
  // que foi lido e a conta a pagar criada. Quem lê e lança é a nuvem (a conta a pagar desce pelo sync de sempre).
  'mister_documento',
  // Os ajustes da conversa do Mister por empresa (mig 440, @cloud-only): ligar a leitura de documentos e o modo do boleto.
  'mister_conversa_config',
  // O de-para dos produtos da nota do fornecedor para os insumos (mig 441, @cloud-only): a memória da nota por foto.
  'mister_de_para',
  // Os apelidos da empresa (versão 9, O2, mig 503, @cloud-only): o nome que a empresa usa para um insumo. Quem lê e grava é o
  // Mister, na nuvem — a loja não tem esta tabela.
  'mister_apelido',
  // Os links para encaminhar um relatório a quem não tem usuário (mig 443, @cloud-only): a foto do relatório, só leitura.
  'mister_link_publico',
  // O rascunho do recado no mural que espera o "Publicar" (mig 444, @cloud-only). O comunicado publicado desce pelo sync.
  'mister_recado',
  // A memória do Mister (versão 4, M4b, mig 449, @cloud-only): o que ele sabe da empresa e de cada pessoa — só a nuvem
  // conversa com o Mister; a loja não tem esta tabela.
  'mister_memoria',
  // O "fica de olho" e o lembrete do Mister (versão 4, M4d, mig 452, @cloud-only): quem olha a cada minuto e manda pelo
  // número do Mister é a nuvem — a loja não tem esta tabela.
  'mister_vigia',
  // As regras de aviso de cada pessoa e os envios delas (versão 6, M6e, mig 472, @cloud-only): quem avalia a cada minuto e
  // manda pelo número do Mister é a nuvem — a loja não tem estas tabelas.
  'mister_regra',
  'mister_regra_envio',
  // A lista de compras montada pela conversa (versão 6, M6g, mig 475, @cloud-only): o Mister roda na nuvem — a loja não tem
  // esta tabela (a lista criada vai para `compra_lista`, que sincroniza como sempre).
  'mister_lista_compra',
  // Os padrões que o Mister percebe e as respostas às sugestões (versão 6, M6f parte 2, mig 478, @cloud-only): a volta e o
  // envio são da nuvem — a loja não tem esta tabela.
  'mister_padrao',
  // O que o presidente informa na conversa (versão 7, V7f, mig 492, @cloud-only): saldo, folha e custo de campanha. Quem conversa
  // e guarda é a nuvem — a loja não tem esta tabela.
  'mister_dado_informado',
  // O que o Mister aprendeu pela tarefa feita (versão 10, C7, mig 508, @cloud-only): os exemplos da empresa. Quem conversa e
  // aprende é a nuvem — a loja não tem esta tabela.
  'mister_aprendizado',
  // O gasto do WhatsApp oficial (mig 445, @cloud-only): o que a Meta informa por dia e por modelo, e a situação da
  // leitura de cada conta. Quem lê a Meta é a nuvem — a loja não tem estas tabelas.
  'whatsapp_gasto',
  'whatsapp_gasto_modelo',
  'whatsapp_gasto_leitura',
  // Financeiro › Banco e repasses (R1 da versão 8 do Mister, mig 499, @cloud-only): o extrato do banco, só do presidente e só na
  // nuvem. A loja não tem estas tabelas.
  'banco_empresa',
  'banco_conta',
  'banco_importacao',
  'banco_lancamento',
  'banco_regra',
  // Contas a pagar com a conferência de quem recebe (mig 613, @cloud-only; fase C1, CB-15): cada cobrança que chegou, a prova da baixa,
  // a trilha, "Quem cobra de verdade" e como cada fornecedor recebe (a conta do banco e a chave Pix, cifradas) — a conta e o Pix de
  // fornecedor nunca descem ao computador da loja. O título a pagar e o cadastro do fornecedor seguem no sync de sempre.
  'conta_pagar_ajuste',
  'fornecedor_recebe',
  'fornecedor_recebe_historico',
  'quem_cobra',
  'conta_todo_mes',
  'conta_pagar',
  'conta_pagar_evento',
  'conta_pagar_baixa',
  'conta_pagar_pin',
  // A agenda de impostos e obrigações (mig 620, @cloud-only; fase O1, AO-16): o que a pessoa disse ou fez de cada obrigação, a guia que
  // chegou (o Pix cifrado), a trilha, as respostas da empresa, o mês conferido com o contador e os ajustes. A folha e o contato do
  // contador não descem ao computador da loja. A guia lançada é um título a pagar, e ele segue no sync de sempre.
  'obrigacao_ajuste',
  'obrigacao',
  'obrigacao_guia',
  'obrigacao_evento',
  'obrigacao_pergunta',
  'obrigacao_mes',
  // O pacote do contador (fase P1, mig 631, @cloud-only): quem recebe no escritório, o retrato de cada mês, os links, os recibos, a
  // correção, os arquivos cifrados e a fila dos recados. Só a nuvem monta, manda e lê: os dados da equipe e o contato do escritório não
  // descem ao computador da loja.
  'pacote_ajuste',
  'pacote_pessoa',
  'pacote_contato',
  'pacote_mes',
  'pacote_parte',
  'pacote_correcao',
  'pacote_mudanca',
  'pacote_envio',
  'pacote_abertura',
  'pacote_recibo',
  'pacote_pergunta',
  'pacote_arquivo',
  'pacote_recado',
  'pacote_pedido',
  'pacote_volta',
  'pacote_evento',
  'pacote_pin',
  // Um papel que vai ao escritório fora do mês (mig 642): o do acidente de trabalho. Cifrado, e só a nuvem manda.
  'pacote_avulso',
  // Os repasses da 99 pela Financial API (R4a da versão 8 do Mister, mig 549, @cloud-only): a fatura de cada pedido, os
  // repasses semanais e a situação da leitura. Quem lê a 99 é a nuvem — a loja não tem estas tabelas.
  'repasse_99_pedido',
  'repasse_99_semana',
  'repasse_99_leitura',
  // O DMS Graph (mig 450, @cloud-only): a ligação da EMPRESA com o Graph (segredo cifrado com a chave da nuvem) e o pedido
  // do clique em curso. Quem lê a foto do cliente e fala com o Graph é a nuvem — a loja não tem estas tabelas.
  'graph_ligacao',
  'graph_clique_pedido',
  // Os dados pessoais do colaborador (mig 576, @cloud-only): CPF, sexo e nascimento — só o presidente e o gerente leem, pela
  // rota da nuvem. Não sincroniza: o que a escala da loja precisa desce como o SINAL (`colaborador_regra_trabalho`, mig 577).
  // A loja não tem esta tabela.
  'colaborador_dados_pessoais',
  // A cabeça da corrente da auditoria da NUVEM (mig 586): só a nuvem escreve; no servidor da loja a tabela existe e fica
  // vazia (a loja continua a corrente dela pela última linha). Nunca sincroniza.
  'audit_cadeia_cabeca',
  // O ponto oficial pela Secullum (mig 588, @cloud-only): a ligação (a credencial CIFRADA com a chave da nuvem), as lojas
  // ligadas com o tipo do relógio, a cópia das pessoas, das batidas, dos cartões e do cálculo, a fila do cálculo e o teto
  // de chamadas. Quem fala com a Secullum é a nuvem — a loja não tem estas tabelas.
  'secullum_ligacao',
  'secullum_loja',
  'secullum_pessoa',
  'secullum_marcacao',
  'secullum_cartao',
  'secullum_cartao_lido',
  'secullum_leitura',
  'secullum_calculo',
  'secullum_calculo_fila',
  'secullum_chamada',
  // A parte 2 (PS-4 e PS-5, a mesma 588): os períodos em que cada loja teve o ponto oficial ligado e a marcação do terminal
  // feita sem internet depois da ligação, recusada quando chegou à nuvem. Só a nuvem grava e lê; a marca que DESCE para a loja
  // é a linha `ponto_oficial` de `modulo_ativacao` (já classificada em VOLTA_DA_NUVEM).
  'secullum_loja_periodo',
  'ponto_marcacao_recusada',
  // Vencimentos e cofre de documentos (fase V1, mig 602): os papéis da loja com o último dia seguro e a trilha de cada um.
  // Só a nuvem grava e lê (VD-8): no servidor da loja a tela diz que precisa de internet.
  'vencimento_papel',
  'vencimento_evento',
  // As certidões, as caixas do governo e o Diário da Justiça (fase G1, mig 621, @cloud-only): o que a empresa guarda, o que o
  // presidente disse que olhou, as publicações e o advogado. Só a nuvem grava e lê (CG-15): são do presidente, e o servidor da
  // loja não recebe nada disto.
  'certidao',
  'certidao_documento',
  'certidao_pendencia',
  'certidao_dependencia',
  'governo_caixa_olhada',
  'governo_bc_item',
  'governo_ajuste',
  'advogado',
  'diario_publicacao',
  'diario_leitura',
  'governo_tarefa',
  'governo_evento',
  'governo_pin',
  // O cardápio de papel (mig 616): cada folha que a loja baixou, com os preços que ela escreveu. Só a nuvem grava e lê: no
  // servidor da loja a tela aponta o endereço da nuvem.
  'cardapio_papel',
  // As notas de compra pela SEFAZ (fase N1, mig 612, @cloud-only; NS-12): a fila de cada CNPJ, as notas, as respostas, os
  // eventos, a autorização da Ciência e o uso do certificado. Só a nuvem busca na SEFAZ e responde (o certificado só abre
  // lá); no servidor da loja a tela diz que precisa de internet.
  'nota_compra_fila',
  'nota_compra',
  'nota_compra_resposta',
  'nota_compra_evento',
  'nota_compra_ciencia',
  'fiscal_certificado_uso',
  // Leitor de documentos (fase LD1, mig 617): a ficha e as datas de cada papel, a caixa do presidente, o consumo por mês, os
  // ajustes da leitura e o afastamento anotado. Só a nuvem grava e lê (LD-13). O abono dos dias escalados desce ao servidor da
  // loja pelo `ponto_ajuste`, como os de sempre.
  'vencimento_ficha',
  'vencimento_data',
  'vencimento_mandado',
  'vencimento_consumo',
  'vencimento_leitura_ajuste',
  'ponto_afastamento',
  // Dados pessoais e câmeras da loja (fase CD1, mig 624): os ajustes, o pedido de cada pessoa com a prova, o que aconteceu, o código
  // no telefone do cadastro, a cópia cifrada e o teto do PIN. Só a nuvem grava e lê; a limpeza dos dados desce à loja pelas tabelas
  // de sempre.
  'dados_ajuste',
  'dados_pedido',
  'dados_pedido_evento',
  'dados_codigo',
  'dados_arquivo',
  'dados_pin',
  // As câmeras da loja, a folha do que ela guarda e o caso de vazamento (fases CD2 e CD3, mig 634, @cloud-only): o que a loja combinou de
  // cada câmera (nunca a imagem), a conferência da folha, o caso com o registro de 5 anos, os envios e as fotos cifradas.
  'dados_camera_loja',
  'dados_camera',
  'dados_camera_quem',
  'dados_camera_placa',
  'dados_folha_conferida',
  'dados_caso',
  'dados_caso_evento',
  'dados_caso_envio',
  'dados_anexo',
  // O que o presidente respondeu de cada Pix transferido (mig 639, @cloud-only): a conta é dele, e a loja não tem esta tabela.
  'pix_transferido_resposta',
  // Quando o fiscal chega (fases QF1 e QF2, mig 633): os ajustes, a visita, o caso de cada papel, o que ele apontou, as fotos e o que
  // aconteceu. Só a nuvem grava e lê, como os Vencimentos: o papel é do presidente. O que ele apontou desce à loja como tarefa, pela
  // `tarefa_def` e a `tarefa_instancia` de sempre.
  'fiscalizacao_ajuste',
  'fiscalizacao_visita',
  'fiscalizacao_caso',
  'fiscalizacao_ponto',
  'fiscalizacao_foto',
  'fiscalizacao_evento',
  // A pasta para quem responde ao fiscal (fase QF3, mig 644): o que a pessoa pôs e tirou, cada envio, a liberação do dado de cliente, a
  // história e o teto do PIN. Com ela, o arquivo que vai pelo link do pacote e a fila do e-mail ao advogado. Só a nuvem grava e lê.
  'fiscalizacao_pasta',
  'fiscalizacao_pasta_envio',
  'fiscalizacao_pasta_cliente',
  'fiscalizacao_pasta_evento',
  'fiscalizacao_pin',
  'pacote_avulso_arquivo',
  'pacote_recado_de_fora',
  // A conciliação de vendas, taxas e banco (fase CN1, mig 619, @cloud-only; CN-17): os ajustes, a taxa combinada com o contrato,
  // o que cada canal informou, e o que a pessoa decidiu (o casamento, o ajuste, a marca e o mês fechado). O extrato do banco só
  // existe na nuvem (mig 499), e só ela grava e lê.
  'conciliacao_config',
  'conciliacao_pin',
  'taxa_combinada',
  'conciliacao_informado',
  'conciliacao_informado_item',
  'conciliacao_casamento',
  'conciliacao_ajuste',
  'conciliacao_marca',
  'conciliacao_mes',
  'conciliacao_fechamento',
  'conciliacao_fechamento_item',
  // Prazos das pessoas e sindicato (fase D1, mig 625): os dados que faltavam de cada pessoa, o histórico do que foi feito e
  // adiado, o comprovante da rescisão, as férias combinadas, a convenção que cada loja segue, os ajustes e o teto do PIN. Só a
  // nuvem grava e lê. As férias combinadas descem ao servidor da loja pelo `dia_especial`, como as marcadas na Escala.
  'prazo_pessoa_dados',
  'prazo_pessoa_evento',
  'prazo_pessoa_comprovante',
  'prazo_pessoa_ferias',
  'prazo_pessoa_convencao',
  'prazo_pessoa_convencao_loja',
  'prazo_pessoa_ajuste',
  'prazo_pessoa_pin',
  // A gorjeta do mês (fase D4, mig 636): como cada loja divide, os pontos de cada função, o mês fechado com a parte de cada um, o
  // histórico e quem vê o quê. Só a nuvem soma a venda das duas pontas e lê o ponto oficial: a loja não tem estas tabelas.
  'gorjeta_regra',
  'gorjeta_funcao',
  'gorjeta_fechamento',
  'gorjeta_parte',
  'gorjeta_evento',
  'gorjeta_ajuste',
  // Saúde e segurança do trabalho (fase SS1, mig 632): os ajustes, a clínica de cada loja, o que cada grupo de funções pede, o grupo de
  // cada função, e de cada pessoa o exame (só a data), a mudança de função marcada, os treinos, o equipamento entregue, a foto do papel
  // assinado e a mensagem à clínica. Só a nuvem grava e lê: a pessoa confirma pelo Meu Dia ou pela página dela, também na nuvem.
  'sst_ajuste',
  'sst_clinica',
  'sst_grupo',
  'sst_funcao_grupo',
  'sst_exame',
  'sst_mudanca',
  'sst_treino',
  'sst_entrega',
  'sst_papel',
  'sst_marcacao',
  // A loja e o acidente (fases SS2 a SS4, mig 642): o dia do programa de riscos, as ações com dono, a pessoa da prevenção, o aviso da vacina
  // no mural, quem entrou na câmara fria, o texto que prometia pressa, o acidente (sem nada do que o médico escreveu), as fotos e o teto de
  // PIN errado. O acidente é dado de saúde: não desce ao computador da loja.
  'sst_programa',
  'sst_acao',
  'sst_nomeacao',
  'sst_mural',
  'sst_camara',
  'sst_texto',
  'sst_acidente',
  'sst_foto',
  'sst_pin',
  // O pedido pronto, o preço, o envio e a cotação (Compras e fornecedores, mig 623, @cloud-only): os ajustes, os dias de entrega de
  // cada fornecedor (fora de `fornecedor`, que sincroniza), o que a pessoa disse de cada insumo, os rascunhos, o que saiu a cada
  // fornecedor e o preço público da Conab. Só a nuvem faz a conta e manda; o pedido vira `compra_lista`, que desce para a loja como sempre.
  'compra_ajuste',
  'compra_fornecedor',
  'compra_insumo',
  'compra_cotacao',
  'compra_rascunho',
  'compra_rascunho_item',
  'compra_rascunho_loja',
  'compra_envio',
  // O que chegou diferente e a licença de cada fornecedor (mig 635, no bloco que só roda na nuvem): saem dos recebimentos que a loja manda.
  'compra_diferenca',
  'compra_licenca',
  'compra_pin',
  'conab_preco',
  'conab_leitura',
  // O lucro de cada prato (mig 645, @cloud-only): os ajustes, o preço mudado por lá (para poder voltar), o prato que a pessoa deixou como
  // está, o custo de antes de cada um e o que a nota mudou. Só a nuvem faz a conta; o preço novo desce pelo `produto`, como sempre.
  'lucro_ajuste',
  'lucro_mudanca',
  'lucro_mudanca_item',
  'lucro_adiado',
  'lucro_custo_base',
  'lucro_custo_mudou',
  'lucro_inflacao',
  'lucro_pin',
  // O vale, a maquininha e as contas de consumo (mig 659, @cloud-only): a mensagem à operadora do vale, a iluminação da rua de cada conta, o
  // contrato e as quedas da internet, e as duas leituras do relógio da água. Só a nuvem confere, manda e escuta a batida do servidor da loja.
  'lucro_reclamacao',
  'lucro_iluminacao',
  'lucro_internet',
  'lucro_internet_queda',
  'lucro_relogio',
  // A loja certa em todos os aplicativos (mig 646, @cloud-only): o que está diferente do cadastro em cada aplicativo, a última leitura de cada
  // coisa, os ajustes e o teto do PIN. Só a nuvem lê o iFood e a 99; a pausa e o preço que se arrumam descem pelo `produto`, como sempre.
  'aplicativo_achado',
  'aplicativo_leitura',
  'aplicativo_ajuste',
  'aplicativo_pin',
  // Os cancelamentos para contestar (mig 661, @cloud-only): só o que a pessoa disse de cada pedido. A lista, a prova e o prazo saem do pedido.
  'aplicativo_contestacao',
  // A escolha do presidente para a bebida alcoólica no cardápio digital (mig 661, @cloud-only). O cardápio digital e o atendente vivem na nuvem;
  // a resposta "este produto é bebida alcoólica" desce pelo `produto` (mig 666), porque a via do entregador da loja precisa dela.
  'bebida_internet',
  // Segurança dos alimentos, a equipe, os recolhidos e o caso do cliente que passou mal (fases S3 a S5, mig 637, @cloud-only): os ajustes,
  // quem mexe com a comida, o curso, o que foi mandado para Tarefas, as pias, os procedimentos assinados, a lista da Anvisa, a conferência
  // do lote e quem tirou um prato de venda. Só a nuvem grava e lê. O que a loja precisa desce pelas tabelas de sempre: a tarefa, o documento
  // e a trava do prato, que é uma linha de `produto_pausa_estoque`.
  'alimentos_config',
  'alimentos_funcao',
  'sst_curso',
  'alimentos_mandado',
  'alimentos_fora_da_comida',
  'alimentos_pia',
  'alimentos_procedimento',
  'alimentos_assinatura',
  'alimentos_pin',
  'anvisa_aviso',
  'anvisa_leitura',
  'alimentos_recolhido',
  'alimentos_cruzamento',
  'alimentos_lote',
  'alimentos_caso_passo',
  'alimentos_fora_de_venda',
  // Manutenção preventiva, as fases M2 e M3 (mig 641, @cloud-only): os ajustes da conta e da queda, o que se anota de cada aparelho (o conserto com
  // o preço, o preço de um novo, a decisão), os orçamentos, o caso de quem queimou com a luz e qual foto a pessoa mandou ao Mister. A ficha, a
  // agenda e o pedido de conserto continuam sincronizando como antes.
  'manutencao_ajuste',
  'aparelho_anotacao',
  'manutencao_orcamento',
  'manutencao_orcamento_empresa',
  'queda_de_luz',
  'caso_de_luz',
  'caso_de_luz_passo',
  'manutencao_foto_da_conversa',
  // As avaliações com resposta (mig 647, @cloud-only): as do iFood e do Google, a ligação de cada loja com o Google, o clique em curso e o
  // teto de PIN errado. O acesso aos dois lugares mora na nuvem, e a resposta sai de lá.
  'avaliacao_externa',
  'avaliacao_google',
  'avaliacao_google_pedido',
  'avaliacao_pin',
  // Quem teve problema e o registro do mês (mig 662, @cloud-only): o que a loja conferiu de um pedido, o livro das desculpas com o limite, os
  // ajustes, a reclamação anotada à mão, o dia e o assunto da avaliação do Google e o que se fez do motivo que se repete.
  'avaliacao_problema',
  'avaliacao_desculpa',
  'avaliacao_ajuste',
  'avaliacao_reclamacao',
  'avaliacao_registro',
  'avaliacao_motivo_decisao',
  // As regras do salão (mig 649, @cloud-only): o que a loja faz, a foto de cada placa, a noite de show, o curso da equipe e o que se decidiu de
  // cada cobrança. A loja só precisa do aviso na hora de lançar, que desce por `salao_na_conta`.
  'salao_config',
  'salao_placa_foto',
  'salao_noite',
  'salao_curso',
  'salao_cobranca',
  // Conferir pela foto e pelo caixa (mig 654; a migration roda nas duas pontas, e estas quatro ficam vazias na loja): a comparação de cada foto, o
  // que foi para a tela da cozinha, o turno que fugiu do comum e os ajustes. A loja só precisa da foto certa, que desce.
  'foto_conferida',
  'foto_recado',
  'caixa_caso',
  'camera_foto_ajuste',
  // O recorte do balcão e como está cada câmera (mig 667, @cloud-only): a imagem vem do Farol direto para a nuvem, e só o presidente a abre, lá.
  'caixa_recorte',
  'caixa_recorte_ajuste',
  'camera_leitura',
  // mig 663 — a aula de 2 minutos com quem recebe e quem fez, a reclamação de som e o recado a um colega: a aula chega pelo celular da pessoa, que já
  // fala com a nuvem, e o resto é do presidente e do gerente.
  'treino_config',
  'treino_aula',
  'treino_quem',
  'salao_som',
  'salao_recado',
  // O caixa dos próximos dias e o custo do dinheiro (mig 648, @cloud-only): os ajustes, o saldo digitado, a previsão guardada de cada dia, a data
  // combinada, as propostas de crédito, o que é cada retirada de sócio e os juros do Banco Central. Só o presidente vê, e só na nuvem.
  'caixa_dias_ajuste',
  'caixa_dias_saldo',
  'caixa_dias_previsao',
  'caixa_dias_data',
  'caixa_dias_proposta',
  'caixa_dias_retirada',
  'bc_juro',
  // O dólar do Banco Central (mig 672, @cloud-only): uma linha, dado público. A tela "IA e uso" do Mister, que mostra em reais, é só da nuvem.
  'bc_dolar',
  // As campanhas com teto (mig 650, @cloud-only): o teto do mês e a conta dele, o livro de cada mensagem, a proposta da semana e o teto do
  // PIN. As mensagens de marketing saem pela nuvem, e a conta delas mora lá.
  'campanha_teto',
  'campanha_teto_mes',
  'campanha_teto_reserva',
  'campanha_gasto',
  'campanha_proposta',
  'campanha_pin',
  // As vagas em ordem (mig 664, @cloud-only): a vaga aberta, o convite para a entrevista, os horários e os ajustes. As fichas moram na nuvem.
  'vaga_aberta',
  'entrevista_convite',
  'entrevista_horario',
  'vaga_ajuste',
  // Os contratos da loja (mig 660, @cloud-only): o contrato, o reajuste, as quedas da internet, os recados, a pasta do advogado, a história, os
  // ajustes e o teto do PIN. É uma parte de Vencimentos, e o recado e a pasta saem pela nuvem.
  'contrato_loja',
  'contrato_loja_reajuste',
  'contrato_loja_queda',
  'contrato_loja_recado',
  'contrato_loja_pasta',
  'contrato_loja_evento',
  'contrato_loja_ajuste',
  'contrato_loja_pin',
  // Quanto preparar (mig 653, @cloud-only): os ajustes, o que a pessoa disse de cada item e de cada dia, a previsão de cada dia e a conta do
  // dia já feita. Só a nuvem faz a conta; a ordem que a pessoa abre é uma `ordem_producao`, e desce à loja como as outras.
  'preparo_ajuste',
  'preparo_item',
  'preparo_dia',
  'preparo_previsao',
  'preparo_loja',
  // O entregador de fora (mig 656, @cloud-only): os ajustes, cada serviço em cada loja, os preços, o que a loja disse de um pedido pronto, as
  // corridas com os pedidos e os avisos do serviço, e o teto do PIN. Só a nuvem fala com o serviço de entrega; o pedido que sai e o que é
  // entregue descem pelo `pedido_externo`, como sempre.
  'entrega_fora_ajuste',
  'entrega_fora_servico',
  'entrega_fora_preco',
  'entrega_fora_recado',
  'entrega_fora_corrida',
  'entrega_fora_corrida_pedido',
  'entrega_fora_evento',
  'entrega_fora_pin',
]);

// LEGADO SEM USO: tabelas criadas nas migrations de fundação (002/003) para recursos que
// nunca foram construídos — não estão no `schema.ts`, nenhum serviço as lê ou escreve e
// elas nunca recebem linha. Ficavam FORA de toda lista e, por desenho, uma tabela não
// classificada BLOQUEIA a reinstalação: bastaria uma linha aparecer ali para travar a
// loja sem ninguém entender por quê. Classificadas para tirar a trava do acaso. Candidatas
// a serem removidas por migration quando alguém confirmar que não há dado nelas em nuvem
// nenhuma.
const LEGADO_SEM_USO = new Set([
  'ausencia', 'colaborador_unidade', 'equipe', 'equipe_membro',
]);

// Descartável: fila/estado de trabalho desta máquina ou dado recalculável. Apagar
// não perde informação de negócio — e sincronizar de volta causaria efeito colateral
// (a fila de impressão voltaria a imprimir pedido velho).
const DESCARTAVEL = new Set([
  // Fila de impressão desta máquina (com reserva por lease): descer de volta faria a
  // impressora cuspir pedido antigo, e quebraria a guarda anti-reimpressão do edge.
  'impressao_job', 'impressao_edge_feito',
  // Infraestrutura do próprio sincronismo e estado da máquina (mig 264 e 269).
  'sync_exclusao', 'sync_fila', 'sync_dead_letter', 'sync_marcador', 'edge_status', 'impressora_status',
  // Último sinal de cada estação de impressão (mig 325): estado de operação, refeito na batida.
  'estacao_status',
  // Fotografia diária do estoque: é SOMA de `movimento_estoque` + custo do insumo, e as
  // duas sincronizam. Recalculável pela rotina diária (o custo histórico pode divergir —
  // decisão registrada em docs/paridade-sync-tabelas.md §4).
  'estoque_snapshot',
  // Contador da senha do balcão: gerador de sequência com trava, por máquina. Sincronizar
  // faria o número andar para trás e a loja emitir senha repetida; reinicia todo dia.
  'senha_contador',
  // Saldo de cashback e pontos de fidelidade: CACHE recalculado do extrato por gatilho
  // (mig 274). O extrato (`cashback_movimento`, `fidelidade_ponto`, `fidelidade_resgate`)
  // é que sincroniza — número sincronizado por última-escrita apagaria crédito.
  'cashback_saldo', 'fidelidade_cliente',
  // Contador da numeração fiscal DESTE ponto de emissão (mig 278). Cada lado é dono do
  // seu: a loja emite na série dela, a nuvem na dela, e sincronizar o número por
  // última-escrita faria a sequência andar para trás e repetir chave de acesso. Num banco
  // novo ele se refaz sozinho a partir do maior número já emitido na série — por isso
  // `nota_fiscal` precisa VOLTAR (lista acima).
  'fiscal_serie',
  // Estado da contingência off-line DESTE ponto de emissão (mig 286): "estou sem SEFAZ agora".
  // Quem está sem internet é a máquina; sincronizar por última-escrita faria a nuvem, que está
  // bem, desligar a contingência da loja que continua fora do ar. As notas emitidas nela estão
  // em `nota_fiscal`, que sobe e volta — apagar este estado não perde nada.
  'fiscal_contingencia',
  // Tabela do IBPT (Lei 12.741, mig 291/292): a da distribuição e a PRÓPRIA da empresa (token do
  // lojista — por isso o `tenant_id`) são cópias da nuvem e voltam pelo canal próprio delas
  // (`IbptService.sincronizarDaNuvem`, 90 s depois de a API subir), não pelo sync. A nota guarda
  // os valores que usou (`nota_fiscal.tributos_aprox`) — apagar a tabela não perde nada.
  'ibpt_versao',
  // Registro dos envios do pedido (mig 305): o diário do que ESTA máquina tentou mandar ao canal
  // e ao cliente, com o resultado. Só mostra — ninguém reenvia a partir dele —, tem guarda de
  // 90 dias e não sincroniza (cada servidor registra o que ele mesmo tentou). Apagar numa
  // reinstalação perde só o histórico de diagnóstico; o pedido e o status dele sobem e voltam.
  'pedido_envio',
]);

// FILA DE SAÍDA (mig 289): avisos DESTA máquina para sistemas integrados — hoje, o pedido de
// estorno ao GoGeM quando uma venda do totem é cancelada no Regem. Não sincroniza (quem grava é
// quem envia; sincronizar faria a outra ponta mandar de novo). Por isso o que AINDA NÃO SAIU é
// dado que só existe aqui, e TRAVA o apagamento: pedido de estorno não pode sumir num banco
// apagado. O que já foi entregue (ou recusado, com alerta) é histórico — não trava.
const FILA_DE_SAIDA = new Set([
  'aviso_integracao',
  // A baixa do estoque pendente do pedido concluído (mig 531, EST-R2-06): trabalho DESTA máquina (quem baixa é quem guarda);
  // a pendência aberta ('pendente') é a baixa que ainda falta — não pode sumir num banco apagado.
  'estoque_baixa_pendente',
  // O estorno dos benefícios (cashback e pontos) do pedido cancelado que ainda falta (PROMO-R1-02): trabalho DESTA máquina (quem
  // cancelou é quem estorna); a pendência aberta ('pendente') é dinheiro do cliente a devolver — não pode sumir num banco apagado.
  'beneficio_estorno_pendente',
]);
const FILA_DE_SAIDA_PENDENTE = "status in ('pendente', 'enviando', 'aguardando_integracao')";

// Tabela que SOBE SÓ EM PARTE (o `filtro` do PUSH_TABLES — hoje, o equipamento por tipo): as linhas FORA do filtro não
// sobem. Só não travam o apagamento as que voltam da nuvem ou são, por desenho, só desta máquina (abaixo). Antes a tabela
// inteira contava como "sobe" e o equipamento de tipo fora da lista — o Terminal de Ponto, a que as marcações e o NSR
// apontam — sumia calado numa reinstalação (ERR-306; plano do dono de 25/10/2026: reinstalar não perde pareamento).
const FORA_DO_ENVIO_SEGURO = {
  // servidor_local: o próprio servidor (a nuvem o devolve pelo fingerprint, no provisionamento); totem: nasce na nuvem
  // (distribuição) e desce no pull (sync-config); atendimento (mig 353): o celular do app "Regem Atendimento" nasce e
  // pareia na nuvem e desce no pull — a cópia daqui volta numa reinstalação; ponte_chat (mig 366): o programa da ponte do
  // chat do iFood e da 99, igual ao celular do app — nasce, pareia e é revogado só na nuvem.
  equipamento: "tipo in ('servidor_local','totem','atendimento','ponte_chat')",
};

// ===== CONFERÊNCIA FINAL POR ID (EDGE-R3-01, auditoria do edge, rodada 3, 29/11/2026) =====
// O cursor do envio anda pela data (e pelo id nas tabelas sem a coluna): a linha gravada com data ANTERIOR a ele nunca subia.
// Acontece de verdade: `now()` é o início da transação — duas transações a 67 ms uma da outra, a 1ª confirma DEPOIS de a 2ª já
// ter subido (o cursor passou da data da 1ª); o relógio do Windows que volta 45 s; o id aleatório menor nas tabelas sem a
// coluna do cursor (banco antigo). A descarga conferia só "o que está depois do cursor" e saía 0: o instalador apagava o banco
// com a linha que nunca chegou à nuvem. Agora, antes de liberar, pergunta à nuvem PELO ID, tabela por tabela, o que ela não
// tem (ou tem mais velho) e reenvia — sem depender do cursor. A volta é o envio de sempre: o que a nuvem decidir (a mais nova
// vence, as travas do cadastro, a exclusão vence) vale; o pai que falta vai para o reenvio e a recusa vai para a fila, e as
// duas travam a limpeza. Tabela que espera a reconciliação não sobe: faltando linha nela, a descarga trava. Sem migration:
// o mesmo vale para os bancos já instalados.
const CONFERENCIA_POR_PAGINA = Math.max(1, Math.min(2000, Number(process.env.SYNC_CONFERENCIA_POR_PAGINA || 2000)));
// `sync_exclusao` (EDGE-R3-01, rodada 4): a rodada 3 conferia só as exclusões de até 25 dias — a nuvem as guarda 30 (mig 265) e a
// mais velha "faltaria" para sempre (e o reenvio voltaria a apagar). A de 26 dias que o cursor pulou nunca era perguntada: a
// descarga saía 0 com a linha ainda na nuvem. Agora TODAS vão, com a linha alvo de cada uma (a tabela e o id): a nuvem decide
// pelo alvo (`conferirExclusoesPeloAlvo`) — a que está lá não volta (nunca aplicada duas vezes); a que não está volta só se a
// linha ainda existe lá (nunca perdida); a linha recriada depois da exclusão fica. A nuvem ANTIGA (sem o `porAlvo` na resposta)
// só decide pelo id: a de até 25 dias segue como antes; a mais velha que ela diz faltar não se prova (pode ter saído pela
// retenção) — a descarga para (sai 1) em vez de reenviar ou liberar.
const CONFERENCIA_EXCLUSAO_PELO_ID_ATE_DIAS = 25;
const CONFERENCIA_EXTRAS = { sync_exclusao: ', tabela as alvo_tabela, registro_id::text as alvo_id' }; // constantes

// A versão como o envio a manda — o texto com o microssegundo (`versaoIntegralSql`, EDGE-R1-80) — a mesma que a nuvem gravou.
const versaoDoEnvio = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

// Uma página: os ids que a nuvem não tem ou tem mais velhos. É só leitura: o 429 (o limite por IP da nuvem) espera e tenta de
// novo; 404 = nuvem sem a conferência — trava (não dá para provar que está tudo lá); 401 sobe com o status (sai 4).
// `esperar429` falso (a conferência contínua da operação normal, EDGE-R1-51): o 429 não espera — sobe e a conferência continua
// no próximo ciclo (o ciclo não pode ficar parado minutos esperando). O erro leva `httpStatus` (404 = nuvem sem a rota).
// `cortadas` (um Set, opcional; achado do vigia de 10/12/2026): recebe os ids que a nuvem diz faltar SÓ porque a cópia dela
// tem a versão cortada no milissegundo (enviada por um servidor da loja de antes da 1.30.19) — `cortadasNoMilissegundo` da
// resposta. Eles seguem em `faltam` (o reenvio alinha a versão); servem para a conferência não chamar de lacuna o efeito da
// troca de versão. A nuvem antiga não manda a lista: nenhum id entra.
async function perguntarOQueFalta(tabela, coluna, ids, versoes, alvos = null, { esperar429 = true, cortadas = null } = {}) {
  // EDGE-R3-01 (rodada 4): nas exclusões, a linha alvo de cada uma (listas paralelas a `ids`).
  const corpo = alvos
    ? { tabela, coluna, ids, versoes, alvoTabelas: alvos.map((a) => a.tabela), alvoIds: alvos.map((a) => a.id) }
    : { tabela, coluna, ids, versoes };
  for (let tent = 1; ; tent++) {
    const res = await fetchT(`${CLOUD}/sync/conferir-envio`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sync-token': TOKEN },
      body: JSON.stringify(corpo),
    }, CONFERENCIA_TIMEOUT_MS);
    if (res.status === 429 && tent < 8 && esperar429) {
      await res.text().catch(() => '');
      await new Promise((r) => setTimeout(r, 5000 * tent));
      continue;
    }
    if (!res.ok) {
      const corpo = String(await res.text().catch(() => '')).slice(0, 200);
      const err = new Error(
        res.status === 404
          ? 'a nuvem ainda não tem a conferência final por id (/sync/conferir-envio) — não dá para provar que tudo chegou'
          : `conferência de ${tabela} HTTP ${res.status}: ${corpo}`,
      );
      err.status = res.status === 401 ? 401 : undefined; // só o 401 muda o código de saída (4); o resto é falha (1)
      err.httpStatus = res.status;
      throw err;
    }
    const j = await lerRespostaDoEnvio(res); // corpo interrompido/incompleto = sem resposta (EDGE-R3-02)
    if (!Array.isArray(j?.faltam)) throw new Error(`conferência de ${tabela}: a nuvem respondeu sem a lista do que falta`);
    const daPagina = new Set(ids);
    const faltam = j.faltam.map(String).filter((id) => daPagina.has(id));
    if (cortadas && Array.isArray(j.cortadasNoMilissegundo)) {
      const queFaltam = new Set(faltam);
      for (const id of j.cortadasNoMilissegundo.map(String)) if (queFaltam.has(id)) cortadas.add(id);
    }
    if (alvos && j.porAlvo !== true) {
      // Nuvem antiga: decidiu só pelo id. A exclusão mais velha que ela diz faltar pode ter saído pela retenção dela (chegou e
      // foi aplicada) — reenviar seria aplicar duas vezes; liberar perderia a que nunca chegou. Não se prova: para aqui.
      const limite = Date.now() - CONFERENCIA_EXCLUSAO_PELO_ID_ATE_DIAS * 86400000;
      const velhas = faltam.filter((id) => {
        const i = ids.indexOf(id);
        const t = Date.parse(String(versoes?.[i] ?? ''));
        return !Number.isFinite(t) || t <= limite;
      });
      if (velhas.length) {
        throw new Error(
          `a nuvem ainda não confere as exclusões pela linha alvo (/sync/conferir-envio) — ${velhas.length} exclusão(ões) com mais de ` +
            `${CONFERENCIA_EXCLUSAO_PELO_ID_ATE_DIAS} dias não se provam (EDGE-R3-01)`,
        );
      }
    }
    return faltam;
  }
}

// Reenvia, pelo envio de sempre, as linhas que a nuvem disse que faltam (em blocos do envio). O cadastro de insumo vai com as
// entradas dele, na mesma fotografia e na mesma requisição (`custo-da-nuvem.mjs`): o insumo falta na nuvem, então as entradas
// dele também — sem isso, chegariam depois e o custo seria ponderado duas vezes. Recusa do conteúdo (4xx): isola linha a linha e
// guarda a recusada na fila (trava a limpeza). Rede, 5xx, 401: sobe.
async function reenviarOQueFalta(tabela, ids, tirar, fila) {
  const PUSH_MAX = Number(process.env.SYNC_PUSH_MAX_LINHAS || 200);
  const sem = (row) => {
    const c = { ...row };
    if (tirar) for (const k of tirar) delete c[k];
    return c;
  };
  let reenviadas = 0;
  // O tipo do id ANTES da fotografia (DES-R1-04, V136): dentro dela, só a conexão dela. As colunas também (EDGE-R1-80: a versão
  // integral sai na mesma consulta do conteúdo).
  const tipo = await tipoDoId(tabela);
  const locais = await colunas(tabela);
  // Insumos em partes pequenas: as entradas deles vão juntas e têm teto por requisição (`TETO_ENTRADAS_POR_ENVIO`).
  const PARTE = tabela === 'item_estoque' ? 20 : 1000;
  const partes = [];
  for (let i = 0; i < ids.length; i += PARTE) partes.push(ids.slice(i, i + PARTE));
  while (partes.length) {
    const parte = partes.shift();
    let linhas;
    let entradas = [];
    if (tabela === 'item_estoque') {
      const foto = await abrirFotografia(pool); // a falha da leitura já devolve a conexão
      linhas = await linhasPorIdComVersao(foto, tabela, tipo, parte, locais);
      // EDGE-R5-05 (auditoria do edge, rodada 5, 01/12/2026): o MESMO agrupamento do envio normal. Acima do teto por requisição
      // a parte se divide ao meio (um insumo sozinho acima dele sobe sem as entradas, com aviso, como no envio normal).
      const lidas = await foto.lerEntradasDosNovos(linhas, '1970-01-01T00:00:00Z');
      if (lidas.excedeu && parte.length > 1) {
        const meio = Math.ceil(parte.length / 2);
        partes.unshift(parte.slice(0, meio), parte.slice(meio));
        continue;
      }
      if (lidas.excedeu)
        console.warn(`  conferência: item_estoque ${parte[0]} — as entradas do insumo passam de ${TETO_ENTRADAS_POR_ENVIO}; o cadastro sobe sem elas`);
      entradas = entradasNoModo(lidas.linhas, await recon.modoPush('movimento_estoque', fila));
    } else {
      linhas = await linhasPorIdComVersao(pool, tabela, tipo, parte, locais);
    }
    // EDGE-R5-05: as entradas em lotes internos de `TETO_ENTRADAS_DOS_NOVOS` na MESMA requisição do cadastro (`lotesDasEntradas`,
    // como o envio normal). Antes iam num lote ÚNICO: com 5.001 entradas a nuvem recusava (no máximo 5.000 linhas por lote —
    // `sync/dto/push.dto.ts`), o reparo isolava a linha, recusava de novo e marcava o cadastro válido como 'recusada'.
    const enviar = async (bloco, comEntradas) => {
      const resposta = comEntradas.length
        ? await enviarLotes([{ tabela, linhas: bloco.map(sem) }, ...lotesDasEntradas(comEntradas)])
        : await enviarLote({ tabela, linhas: bloco.map(sem) });
      await guardarPendentes(tabela, resposta);
      if (comEntradas.length) await guardarPendentes('movimento_estoque', resposta);
    };
    for (const bloco of emBlocos(linhas, PUSH_MAX)) {
      const idsDoBloco = new Set(bloco.map((l) => String(l.id)));
      const doBloco = entradas.filter((m) => idsDoBloco.has(String(m.item_id)));
      try {
        await enviar(bloco, doBloco);
        reenviadas += bloco.length;
      } catch (e) {
        if (!recusaDoConteudo(e)) throw e;
        for (const linha of bloco) {
          try {
            await enviar([linha], doBloco.filter((m) => String(m.item_id) === String(linha.id)));
            reenviadas++;
          } catch (e1) {
            if (!recusaDoConteudo(e1)) throw e1;
            console.error(`[conferência dead-letter] ${tabela} id=${linha.id} — recusada pela nuvem (HTTP ${e1?.status}): ${String(e1?.message ?? '').slice(0, 160)}`);
            await guardarRecusada(tabela, linha.id, e1?.status, e1?.message);
          }
        }
      }
    }
  }
  return reenviadas;
}

// A conferência inteira. Devolve { conferidas, reenviadas, presas: [{ tabela, linhas, faltamNaNuvem: true }] } — `presas` são
// as tabelas que esperam a reconciliação com linha que falta na nuvem (não sobem agora: travam).
async function conferirEnvioPorId(fila) {
  const resultado = { conferidas: 0, reenviadas: 0, presas: [] };
  const vistas = new Set();
  for (const t of PUSH_TABLES) {
    if (vistas.has(t.tabela)) continue;
    vistas.add(t.tabela);
    const locais = await colunas(t.tabela);
    if (!locais.size || !locais.has('id')) continue;
    const modo = await recon.modoPush(t.tabela, fila);
    const coluna = locais.has(t.cursor) ? t.cursor : null; // sem a coluna (banco antigo): confere só se existe
    const filtros = [t.filtro].filter(Boolean).map((f) => ` and (${f})`).join(''); // constantes
    // As exclusões vão com a linha alvo de cada uma (EDGE-R3-01, rodada 4) — todas, sem o corte de 25 dias.
    const extras = CONFERENCIA_EXTRAS[t.tabela] && locais.has('tabela') && locais.has('registro_id') ? CONFERENCIA_EXTRAS[t.tabela] : '';
    const faltam = [];
    const cortadas = new Set();
    let depoisDe = null;
    for (;;) {
      // Pelo texto do id em ordem binária (`collate "C"`): a mesma ordem na comparação e no `order by`, qualquer que seja o
      // tipo da coluna.
      const r = await pool.query(
        `select ${q('id')}::text as id${coluna ? `, ${versaoIntegralSql(q(coluna))} as v` : ''}${extras} from ${q(t.tabela)}
          where ($1::text is null or ${q('id')}::text collate "C" > $1::text collate "C")${filtros}
          order by ${q('id')}::text collate "C" limit $2`,
        [depoisDe, CONFERENCIA_POR_PAGINA],
      );
      if (!r.rows.length) break;
      const ids = r.rows.map((x) => x.id);
      const alvos = extras ? r.rows.map((x) => ({ tabela: x.alvo_tabela, id: x.alvo_id })) : null;
      faltam.push(
        ...(await perguntarOQueFalta(t.tabela, coluna, ids, coluna ? r.rows.map((x) => versaoDoEnvio(x.v)) : null, alvos, { cortadas })),
      );
      resultado.conferidas += ids.length;
      depoisDe = ids[ids.length - 1];
      if (r.rows.length < CONFERENCIA_POR_PAGINA) break;
    }
    if (!faltam.length) continue;
    if (modo === 'esperar') {
      resultado.presas.push({ tabela: t.tabela, linhas: faltam.length, faltamNaNuvem: true });
      continue;
    }
    const lacunas = faltam.length - cortadas.size;
    console.warn(`descarregar: ${t.tabela}: ${textoDoQueFalta(lacunas, cortadas.size)} — reenviando pelo id`);
    resultado.reenviadas += await reenviarOQueFalta(t.tabela, faltam, Array.isArray(modo) ? modo : null, fila);
    // Chegando aqui o reenvio deu certo (a falha sobe e a recusada fica na fila): o reparo funcionou — aviso, não erro. E só a
    // lacuna de verdade: a cópia da nuvem cortada no milissegundo é o efeito da troca de versão, não linha que não chegou
    // (achado do vigia de 10/12/2026: 11 "erros" numa descarga que não perdeu nada).
    if (lacunas > 0) {
      try {
        await reportarTelemetria('sync', 'descarga_faltava_na_nuvem', `${t.tabela}: ${lacunas} linha(s) que o cursor do envio já tinha passado não estavam na nuvem (ou estavam mais velhas) — reenviada(s) pela conferência final (EDGE-R3-01)`, 'warn');
      } catch { /* best-effort */ }
    }
  }
  return resultado;
}

// A frase do log das duas conferências: a lacuna de verdade (a linha que não chegou ou chegou mais velha) separada da cópia da
// nuvem cortada no milissegundo (enviada por um servidor da loja de antes da 1.30.19 — só o microssegundo as separa).
function textoDoQueFalta(lacunas, cortadas) {
  const partes = [];
  if (lacunas > 0) partes.push(`${lacunas} linha(s) que o cursor do envio já tinha passado NÃO estavam na nuvem (ou estavam mais velhas)`);
  if (cortadas > 0) partes.push(`${cortadas} linha(s) com a versão da nuvem cortada no milissegundo (enviada por um servidor de antes da 1.30.19)`);
  return partes.join('; ');
}

// ===== CONFERÊNCIA CONTÍNUA POR ID (EDGE-R1-51, auditoria do edge, rodada 1 do prompt único, 04/12/2026) =====
// A conferência final por id (EDGE-R3-01, acima) só rodava na DESCARGA da reinstalação. Na operação normal, o pagamento cuja
// transação começou ANTES de outro e confirmou DEPOIS de o envio do outro já ter andado o cursor (`now()` = início da
// transação) ficava atrás do cursor: a loja com dois pagamentos e a nuvem com um, até uma reinstalação (V66: cursor por data
// não garante entrega). Agora, a cada `SYNC_CONFERENCIA_CONTINUA_MS` (10 min), as tabelas de DINHEIRO são conferidas pelo id
// com a nuvem — a mesma rota (`POST /sync/conferir-envio`) — e o que falta lá (ou está mais velho) sobe pelo envio de sempre:
// a nuvem decide com as regras dela (a mais nova vence, o estado final, a exclusão vence); nada é forçado. NUNCA anda o
// cursor do envio. Olha só o que o cursor JÁ PASSOU (o que está depois dele o envio normal leva), desde o começo da última
// passada completa menos a margem (`SYNC_CONFERENCIA_CONTINUA_MARGEM_S`, 30 min: a transação mais longa e o relógio que
// volta cabem nela — o relógio fora de 15 min já suspende o envio). A PRIMEIRA passada de cada tabela confere a tabela
// inteira (o que ficou para trás antes desta versão). Prazo por ciclo (`SYNC_CONFERENCIA_CONTINUA_LIMITE_MS`) e a posição
// gravada em `sync_state` (`conferencia_envio_<tabela>`): a passada grande continua no ciclo seguinte. 429, rede, nuvem sem
// a rota (404 — pausa de 30 min): fica para depois, sem derrubar o ciclo. Tabela que espera a reconciliação não sobe agora
// (a descarga trava com ela); tabela sem a coluna do cursor (banco antigo) fica para a conferência da descarga. Sem migration.
const CONFERENCIA_CONTINUA_TABELAS = new Set([
  'caixa_sessao', 'comanda', 'comanda_item', 'comanda_item_complemento', 'comanda_pagamento', 'acerto_subpdv',
  'nota_fiscal', 'fiscal_inutilizacao', 'fiscal_evento', 'pedido_externo', 'pedido_externo_pagamento', 'pagamento_tef',
  'lancamento_caixa', 'titulo_financeiro', 'cupom_uso', 'cashback_movimento', 'cashback_vale', 'fidelidade_ponto',
  'fidelidade_resgate', 'fidelidade_ajuste',
]);
// Número da env: vazia ou ilegível = o padrão (V58); 0 desliga onde a função aceita.
const numeroDaEnv = (nome, padrao) => {
  const v = process.env[nome];
  const n = v === undefined || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? n : padrao;
};
const CONFERENCIA_CONTINUA_MS = numeroDaEnv('SYNC_CONFERENCIA_CONTINUA_MS', 10 * 60_000);
const CONFERENCIA_CONTINUA_MARGEM_S = Math.max(0, numeroDaEnv('SYNC_CONFERENCIA_CONTINUA_MARGEM_S', 30 * 60));
const CONFERENCIA_CONTINUA_LIMITE_MS = Math.max(1000, numeroDaEnv('SYNC_CONFERENCIA_CONTINUA_LIMITE_MS', 10_000));
const ZERO_ID = '00000000-0000-0000-0000-000000000000';
let conferenciaContinuaEm = 0; // a última rodada INTEIRA (memória: no reinício do serviço, roda no primeiro ciclo)
let conferenciaContinuaPausadaAte = 0;
let conferenciaContinuaFalhas = 0;

// O estado da passada de uma tabela: { okEm (início da última passada completa), passada: { inicio, piso, pos } }. Ilegível =
// recomeça do zero (confere a tabela inteira — o lado seguro).
async function lerPassadaDaConferencia(chave) {
  const bruto = await getState(chave, '');
  if (!bruto) return {};
  try {
    const v = JSON.parse(bruto);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

// EDGE-R1-82 (auditoria do edge, PDF 345cb252, 07/12/2026): a rodada recomeçava SEMPRE na primeira tabela. Com o prazo de 10 s
// e a resposta da 1ª (comanda) levando 11 s, o prazo estourava logo depois dela: em seis ciclos a comanda foi conferida seis
// vezes e a comanda_item nenhuma (a posição dela nem chegou a ser gravada). Agora a rodada guarda a tabela em que parou
// (`conferencia_envio__rodada`, ao lado da posição dentro de cada tabela, `conferencia_envio_<tabela>`) e o ciclo seguinte
// continua dali até cobrir todas — cada ciclo faz ao menos uma consulta, mesmo que ela passe do prazo; só então a rodada fecha e
// a próxima (depois do intervalo) recomeça da primeira. Estado ilegível ou tabela que saiu da lista = recomeça da primeira.
const CHAVE_DA_RODADA = 'conferencia_envio__rodada';

// Uma rodada. Nunca rejeita (o envio já foi feito; a conferência é o reparo dele). Devolve quantas linhas reenviou.
async function conferirEnvioContinuo(fila) {
  if (!(CONFERENCIA_CONTINUA_MS > 0)) return 0;
  const comeco = Date.now();
  if (comeco - conferenciaContinuaEm < CONFERENCIA_CONTINUA_MS || comeco < conferenciaContinuaPausadaAte) return 0;
  let reenviadas = 0;
  try {
    const lista = PUSH_TABLES.filter((t) => CONFERENCIA_CONTINUA_TABELAS.has(t.tabela));
    const parou = (await lerPassadaDaConferencia(CHAVE_DA_RODADA)).proxima;
    const daqui = Math.max(0, parou ? lista.findIndex((t) => t.tabela === parou) : 0);
    for (const t of lista.slice(daqui)) {
      const locais = await colunas(t.tabela);
      if (!locais.has('id') || !locais.has(t.cursor)) continue;
      const modo = await recon.modoPush(t.tabela, fila);
      if (modo === 'esperar') continue;
      const cursor = await getState(`push_${t.tabela}`, '');
      if (!cursor) continue; // o envio desta tabela nunca andou: tudo está depois do cursor
      const { ts: cursorTs, id: cursorId } = parseCursorPush(cursor);
      const chave = `conferencia_envio_${t.tabela}`;
      const est = await lerPassadaDaConferencia(chave);
      if (!est.passada) {
        // O piso pelo relógio do BANCO (o mesmo que carimba as linhas): o começo da última passada completa menos a margem.
        const r = await pool.query(
          `select now()::text as agora, ($1::timestamptz - make_interval(secs => $2::int))::text as piso`,
          [est.okEm ?? null, Math.round(CONFERENCIA_CONTINUA_MARGEM_S)],
        );
        est.passada = { inicio: r.rows[0].agora, piso: est.okEm ? r.rows[0].piso : null, pos: null };
        await setState(chave, JSON.stringify(est));
      }
      const filtro = t.filtro ? ` and (${t.filtro})` : ''; // constante do PUSH_TABLES
      for (;;) {
        if (Date.now() - comeco > CONFERENCIA_CONTINUA_LIMITE_MS) {
          // Continua no próximo ciclo — DESTA tabela (EDGE-R1-82), na posição gravada dela.
          await setState(CHAVE_DA_RODADA, JSON.stringify({ proxima: t.tabela }));
          return reenviadas;
        }
        const p = est.passada;
        const pos = p.pos ? parseCursorPush(p.pos) : null;
        // Keyset (coluna do cursor, id) como o envio; só o que o cursor do envio já passou.
        const r = await pool.query(
          `select ${q('id')}::text as id, ${versaoIntegralSql(q(t.cursor))} as v, ${q(t.cursor)}::text as kc from ${q(t.tabela)}
            where ($1::timestamptz is null or ${q(t.cursor)} >= $1::timestamptz)
              and ($2::timestamptz is null or ${q(t.cursor)} > $2::timestamptz
                   or (${q(t.cursor)} = $2::timestamptz and ${q('id')} > $3))
              and (${q(t.cursor)} < $4::timestamptz or (${q(t.cursor)} = $4::timestamptz and ${q('id')} <= $5))${filtro}
            order by ${q(t.cursor)} asc, ${q('id')} asc limit $6`,
          [p.piso, pos ? pos.ts : null, pos ? pos.id : ZERO_ID, cursorTs, cursorId, CONFERENCIA_POR_PAGINA],
        );
        if (r.rows.length) {
          const ids = r.rows.map((x) => x.id);
          const versoes = r.rows.map((x) => versaoDoEnvio(x.v));
          const cortadas = new Set();
          const faltam = await perguntarOQueFalta(t.tabela, t.cursor, ids, versoes, null, { esperar429: false, cortadas });
          if (faltam.length) {
            const lacunas = faltam.length - cortadas.size;
            console.warn(`  conferência do envio: ${t.tabela}: ${textoDoQueFalta(lacunas, cortadas.size)} — reenviando pelo id (EDGE-R1-51)`);
            reenviadas += await reenviarOQueFalta(t.tabela, faltam, Array.isArray(modo) ? modo : null, fila);
            // O reparo funcionou (a falha do reenvio sobe para o `catch` da rodada): aviso, e só da lacuna de verdade (achado
            // do vigia de 10/12/2026 — como na conferência final).
            if (lacunas > 0) {
              try {
                await reportarTelemetria('sync', 'envio_faltava_na_nuvem', `${t.tabela}: ${lacunas} linha(s) que o cursor do envio já tinha passado não estavam na nuvem (ou estavam mais velhas) — reenviada(s) pela conferência contínua (EDGE-R1-51)`, 'warn');
              } catch { /* best-effort */ }
            }
          }
          const ultima = r.rows[r.rows.length - 1];
          p.pos = `${ultima.kc}|${ultima.id}`;
        }
        if (r.rows.length < CONFERENCIA_POR_PAGINA) {
          est.okEm = p.inicio; // passada completa: a próxima começa daqui menos a margem
          delete est.passada;
          await setState(chave, JSON.stringify(est));
          break;
        }
        await setState(chave, JSON.stringify(est)); // a posição: a passada grande continua de onde parou
      }
    }
    // A rodada cobriu todas as tabelas (EDGE-R1-82): fecha — a próxima, depois do intervalo, recomeça da primeira.
    if (parou) await setState(CHAVE_DA_RODADA, '');
    conferenciaContinuaEm = Date.now();
    if (conferenciaContinuaFalhas) console.log(`  conferência do envio voltou (${conferenciaContinuaFalhas} falha(s) antes)`);
    conferenciaContinuaFalhas = 0;
  } catch (e) {
    conferenciaContinuaFalhas++;
    if (e?.httpStatus === 404) conferenciaContinuaPausadaAte = Date.now() + PAUSA_SEM_ROTA_MS;
    if (conferenciaContinuaFalhas === 1 || conferenciaContinuaFalhas % 10 === 0) {
      console.warn(`  conferência do envio fica para o próximo ciclo (${conferenciaContinuaFalhas}× seguida(s)): ${causaErro(e)}`);
    }
    if (avisarFalha(conferenciaContinuaFalhas)) {
      try { await reportarTelemetria('sync', 'conferencia_envio_falhando', `${conferenciaContinuaFalhas} falhas seguidas: ${causaErro(e)}`); } catch { /* best-effort */ }
    }
  }
  return reenviadas;
}

// O que ainda está DEPOIS do cursor do envio, nas tabelas que sobem (EDGE-R2-01 e EDGE-R2-02, auditoria do edge, rodada 2,
// 29/11/2026). `pendenciasLocais` pula as tabelas que sobem ("o --descarregar acabou de enviar") — mas o envio pode não ter
// levado tudo: a tabela que ESPERA a reconciliação de colunas não sobe nada (`modoPush` = 'esperar'), e o envio que parasse
// num teto também deixaria linha depois do cursor. Antes o --descarregar saía 0 assim e o instalador apagava o banco.
// Devolve [{ tabela, linhas, espera }] (só as que têm linha). Não conseguir contar BLOQUEIA (linhas = -1).
async function linhasDepoisDoCursor(fila) {
  const resto = [];
  for (const t of PUSH_TABLES) {
    const locais = await colunas(t.tabela);
    if (!locais.size) continue;
    const porId = !locais.has(t.cursor);
    const chave = porId ? `push_${t.tabela}__id` : `push_${t.tabela}`;
    const cur = await getState(chave, porId ? '' : '1970-01-01T00:00:00Z');
    const filtro = t.filtro ? ` and (${t.filtro})` : ''; // constante do PUSH_TABLES (o que fica fora, `pendenciasLocais` conta)
    const espera = (await recon.modoPush(t.tabela, fila)) === 'esperar';
    try {
      let r;
      if (porId) {
        r = await pool.query(`select count(*)::int as n from ${q(t.tabela)} where ${q('id')}::text > $1${filtro}`, [cur]);
      } else {
        const { ts, id } = parseCursorPush(cur);
        r = await pool.query(
          `select count(*)::int as n from ${q(t.tabela)}
            where (${q(t.cursor)} > $1::timestamptz or (${q(t.cursor)} = $1::timestamptz and ${q('id')} > $2))${filtro}`,
          [ts, id],
        );
      }
      const n = r.rows[0]?.n ?? 0;
      if (n > 0) resto.push({ tabela: t.tabela, linhas: n, espera });
    } catch (e) {
      resto.push({ tabela: t.tabela, linhas: -1, espera, erro: e?.message });
    }
  }
  return resto;
}

// DP-2 (conferência da rodada 2 do edge, 30/11/2026 — vizinho do EDGE-R2-01): a tabela em reconciliação cujo `updated_at` é
// real sobe SEM as colunas que este servidor ainda não recebeu da nuvem (`modoPush` devolve a lista) e o cursor anda; o envio
// completo só acontece quando o RECEBIMENTO da tabela termina (`concluirPull` volta o cursor a `desde`) — e o --descarregar
// não recebe. O que mudou AQUI depois da atualização (um lote recebido, o vencimento de uma compra) tinha nessas colunas o
// único valor que existe: a descarga saía 0 e o instalador apagava o banco com ele. Conta, por tabela que sobe sem colunas,
// as linhas mudadas depois de `desde` (sem a coluna do cursor, todas). Devolve [{ tabela, linhas, semColunas }];
// não conseguir contar BLOQUEIA (linhas = -1).
async function linhasSemAsColunasNovas(fila) {
  const resto = [];
  const vistas = new Set();
  for (const t of PUSH_TABLES) {
    if (vistas.has(t.tabela)) continue;
    vistas.add(t.tabela);
    const modo = await recon.modoPush(t.tabela, fila);
    if (!Array.isArray(modo)) continue;
    const locais = await colunas(t.tabela);
    if (!locais.size) continue;
    const desde = fila?.[t.tabela]?.desde;
    const filtro = t.filtro ? ` and (${t.filtro})` : ''; // constante do PUSH_TABLES
    try {
      const r = locais.has(t.cursor) && desde
        ? await pool.query(`select count(*)::int as n from ${q(t.tabela)} where ${q(t.cursor)} > $1::timestamptz${filtro}`, [desde])
        : await pool.query(`select count(*)::int as n from ${q(t.tabela)} where true${filtro}`);
      const n = r.rows[0]?.n ?? 0;
      if (n > 0) resto.push({ tabela: t.tabela, linhas: n, semColunas: modo });
    } catch (e) {
      resto.push({ tabela: t.tabela, linhas: -1, semColunas: modo, erro: e?.message });
    }
  }
  return resto;
}

// EDGE-R2-11: o --descarregar não faz o recebimento, então o desvio do relógio guardado é o do ÚLTIMO ciclo — com a hora
// do Windows já corrigida, ele seguia travando a descarga. Se o guardado trava, mede de novo agora pela leitura pública
// `/ping` (o cabeçalho `Date` da nuvem, a mesma conta do recebimento). Falhou a medida: o guardado continua valendo (trava).
async function medirRelogioAgora() {
  const d = Number(await getState('relogio_desvio_s', '0')) || 0;
  if (Math.abs(d) <= RELOGIO_TRAVA_S) return;
  try {
    const enviadoEm = Date.now();
    const res = await fetchT(`${CLOUD}/ping`, { headers: { 'x-sync-token': TOKEN } }, CONFERENCIA_TIMEOUT_MS);
    await verificarRelogio(res, enviadoEm);
  } catch (e) {
    console.warn(`  relógio: não consegui medir de novo com a nuvem (${causaErro(e)}) — vale o desvio guardado`);
  }
}

// Tabelas com dado da loja que NÃO sobem nem voltam. Devolve [{ tabela, linhas }].
// `contar=false` troca o count(*) por "existe alguma linha?" — é o modo usado no sinal de
// saúde, que roda o tempo todo; o count completo fica para a hora de decidir apagar.
async function pendenciasLocais(contar = true) {
  const sobe = new Set(PUSH_TABLES.map((t) => t.tabela));
  const filtroDoEnvio = new Map(PUSH_TABLES.filter((t) => t.filtro).map((t) => [t.tabela, t.filtro]));
  const r = await pool.query(
    `select table_name from information_schema.columns
      where table_schema = current_schema() and column_name = 'tenant_id'
      order by table_name`,
  );
  const pendentes = [];
  for (const row of r.rows) {
    const t = row.table_name;
    if (!/^[a-z_][a-z0-9_]*$/.test(t)) continue; // nome fora do padrão: não interpolar
    let filtro = '';
    let rotulo = t;
    if (sobe.has(t)) {
      // Sobe inteira: o --descarregar acabou de enviar. Sobe em parte: conta o que ficou de fora (constantes do daemon,
      // não entrada de usuário).
      const parcial = filtroDoEnvio.get(t);
      if (!parcial) continue;
      const seguro = FORA_DO_ENVIO_SEGURO[t];
      filtro = ` where not (${parcial})${seguro ? ` and not (${seguro})` : ''}`;
      rotulo = `${t} (fora do envio)`;
    } else if (VOLTA_DA_NUVEM.has(t) || SO_NUVEM.has(t) || DESCARTAVEL.has(t) || LEGADO_SEM_USO.has(t)) {
      continue;
    } else if (FILA_DE_SAIDA.has(t)) {
      // Fila de saída: só conta o que ainda não saiu (o histórico entregue não prende o banco).
      filtro = ` where ${FILA_DE_SAIDA_PENDENTE}`;
    }
    try {
      const c = contar
        ? await pool.query(`select count(*)::int as n from "${t}"${filtro}`)
        : await pool.query(`select 1 as n from "${t}"${filtro} limit 1`);
      const n = contar ? (c.rows[0]?.n ?? 0) : c.rowCount;
      if (n > 0) pendentes.push({ tabela: rotulo, linhas: contar ? n : -2 }); // -2 = "tem dado", sem contar
    } catch (e) {
      // Não conseguir contar é motivo para BLOQUEAR, não para liberar.
      pendentes.push({ tabela: rotulo, linhas: -1, erro: e.message });
    }
  }
  return pendentes;
}

// Verificação periódica: a cada ~10 min pergunta à nuvem se há versão nova. O
// daemon roda a cada INTERVAL (30s), então guardamos o último check em sync_state
// e só refazemos passados 10 min. Assim o aviso de atualização aparece rápido no
// app, sem depender só das janelas de abertura.
const UPDATE_INTERVALO_MS = 10 * 60 * 1000;
async function updateCheckPeriodico() {
  try {
    const ultimo = Number(await getState('upd_ultimo_check', '0')) || 0;
    if (Date.now() - ultimo < UPDATE_INTERVALO_MS) return;
    await setState('upd_ultimo_check', String(Date.now()));
    await updateCheck();
  } catch (e) {
    console.warn(`  updateCheckPeriodico: ${e.message}`);
  }
}

// Verifica no máx. 2x/dia: uma nos 10 primeiros minutos após abrir e outra ~30min
// depois. Marca a janela já verificada no dia (sync_state) para não repetir.
async function updateCheckSeJanela() {
  try {
    const { data, dia, minutos } = spParts();
    const ab = await aberturaHojeMin(dia);
    const naJanelaA = minutos >= ab && minutos <= ab + 10;
    const naJanelaB = minutos >= ab + 29 && minutos <= ab + 31;
    if (naJanelaA && (await getState('upd_janela_a', '')) !== data) {
      await setState('upd_janela_a', data);
      await updateCheck();
    } else if (naJanelaB && (await getState('upd_janela_b', '')) !== data) {
      await setState('upd_janela_b', data);
      await updateCheck();
    }
  } catch (e) {
    console.warn(`  updateCheckSeJanela: ${e.message}`);
  }
}

console.log(
  `Daemon de sync — edge=${EDGE_DB.replace(/:[^:@/]*@/, ':****@')} cloud=${CLOUD} intervalo=${INTERVAL}ms` +
    ` conferência de pedidos=${PEDIDOS_INTERVALO_MS > 0 ? `${PEDIDOS_INTERVALO_MS}ms` : 'desligada'}`,
);

// BLINDAGEM GLOBAL: um erro assíncrono solto (ex.: Postgres ainda em recuperação no
// boot → 57P03 no ensureState; rejeição sem catch) NÃO pode matar o processo. Sem isto,
// o daemon caía e o NSSM reiniciava em loop (dezenas de "Daemon de sync —" sem "sync ok").
process.on('unhandledRejection', (e) => console.error(`[unhandledRejection] ${e?.message ?? e}`));
process.on('uncaughtException', (e) => console.error(`[uncaughtException] ${e?.message ?? e}`));

// --descarregar (usado pelo INSTALADOR antes de apagar o banco local numa reinstalação
// limpa): sobe para a nuvem TUDO o que ainda não subiu e sai. Código de saída 0 = tudo na
// nuvem; 1 = falha de rede/nuvem, envio suspenso pelo relógio, ou o envio de uma tabela ficou
// para depois (429 "em curso" ou passou do tempo — ERR-278); 2 = alguma linha foi
// recusada (dead-letter) agora OU antes (a `sync_fila` 'recusada'), espera o pai na nuvem ('reenvio') ou esgotou
// o reenvio ('reenvio_esgotado') — EDGE-R1-01/02 —, ou ficou linha local DEPOIS do cursor de uma tabela que sobe (a tabela
// espera a reconciliação de colunas, ou o envio parou antes do fim) — EDGE-R2-01/02 —, ou subiu SEM as colunas novas da
// reconciliação depois de mudar aqui (DP-2); 3 = há dado que não vai para a nuvem; 4 = a nuvem recusou ESTE
// servidor (401: credencial trocada/revogada, relógio). Qualquer coisa diferente de 0 → o
// instalador NÃO apaga o banco.
//
// Por quê: o .exe reinstala limpo e os dados voltam da nuvem — premissa que só vale se tudo
// que nasceu na loja já subiu. Tabelas que entraram na lista de push depois da versão
// instalada (documentos de estoque, etiquetas…) nunca subiram; apagar o banco as perderia.
if (process.argv.includes('--descarregar')) {
  let codigo = 0;
  try {
    await ensureState();
    // O desvio guardado é o do último ciclo: se ele trava, mede de novo agora (EDGE-R2-11).
    await medirRelogioAgora();
    // Relógio fora: o push fica SUSPENSO e devolve 0 linha — sair 0 daqui apagaria o banco com
    // tudo ainda nele.
    if (!(await relogioConfiavel())) {
      throw new Error('envio suspenso pelo relógio deste computador — nada foi enviado');
    }
    // A credencial antes de tudo (ERR-123). Um banco sem nada novo a enviar não faz requisição
    // nenhuma: sem esta conferência, o servidor com a credencial recusada (loja movida para
    // outra máquina) saía 0 e o banco era apagado com o que nunca chegou à nuvem.
    await enviarLotes([]);
    // A TV de senhas que já existia aqui sobe antes de o instalador apagar o banco (ver `subirTelasDeSenhasUmaVez`).
    await subirTelasDeSenhasUmaVez();
    const inicioDoEnvio = new Date();
    const n = await push(Number.POSITIVE_INFINITY);
    // As recusadas e as esgotadas de OUTRO processo (o daemon que rodou antes): uma tentativa explícita agora; o que ficar
    // preso na fila trava o apagamento (EDGE-R1-01 e EDGE-R1-02).
    // EDGE-R1-71: a fila ilegível NÃO vale como vazia (a tabela em espera pareceria normal: a conferência a reenviaria por cima
    // da nuvem e a do DP-2 não a contaria) — a falha sobe: sai 1 e o banco fica.
    const filaRecon = envioAdiado ? {} : await recon.fila();
    // EDGE-R3-01: a conferência final PELO ID — o que o cursor pulou (gravado com data anterior a ele) sobe agora. A falha dela
    // (rede, nuvem sem a rota, resposta incompleta) sobe: sai 1 e o banco fica.
    let conferencia = null;
    if (!envioAdiado && !deadLetters) {
      conferencia = await conferirEnvioPorId(filaRecon);
      // O que voltou esperando o pai (`pendentes`) sobe de novo depois dos pais, como no fim do envio (CAR-F-03).
      if (conferencia.reenviadas) await reenviarPendentes(filaRecon);
      console.log(
        `descarregar: conferência final pelo id — ${conferencia.conferidas} linha(s) conferida(s) na nuvem` +
          (conferencia.reenviadas ? `, ${conferencia.reenviadas} reenviada(s) (estavam atrás do cursor do envio)` : ''),
      );
    }
    if (!envioAdiado) await reprocessarFilaPresa(filaRecon, inicioDoEnvio);
    const presas = await linhasPresasNaFila();
    // EDGE-R2-01/02: o que o envio NÃO levou (tabela em reconciliação, envio que parou antes do fim) — conferido depois de
    // enviar, pelo cursor de cada tabela que sobe.
    const depoisDoCursor = envioAdiado || deadLetters || presas.length ? [] : await linhasDepoisDoCursor(filaRecon);
    // DP-2: o que subiu SEM as colunas novas (reconciliação em curso) e mudou aqui depois da atualização.
    if (!envioAdiado && !deadLetters && !presas.length) depoisDoCursor.push(...(await linhasSemAsColunasNovas(filaRecon)));
    // EDGE-R3-01: o que falta na nuvem numa tabela que espera a reconciliação (não sobe agora).
    if (!envioAdiado && !deadLetters && !presas.length && conferencia?.presas.length) depoisDoCursor.push(...conferencia.presas);
    if (envioAdiado) {
      // O envio de uma tabela ficou para depois (429 "em curso" ou passou do tempo): nem tudo chegou — o banco fica.
      console.error(
        `descarregar: ${n} linha(s) enviadas, mas o envio de ${envioAdiado.tabela} ficou pendente (${envioAdiado.motivo}) — NÃO apagar o banco.`,
      );
      codigo = 1;
    } else if (deadLetters) {
      console.error(`descarregar: ${n} linha(s) enviadas, mas ${deadLetters} recusada(s) pela nuvem — NÃO apagar o banco.`);
      codigo = 2;
    } else if (presas.length) {
      // EDGE-R1-01/02: linha que espera o pai, que esgotou o reenvio ou que a nuvem recusou antes (noutro processo) ainda não
      // está na nuvem — apagar o banco a perderia.
      console.error(`descarregar: ${n} linha(s) enviadas, mas há linhas que ainda NÃO estão na nuvem — NÃO apagar o banco:`);
      const nomes = { reenvio: 'esperam o pai na nuvem', reenvio_esgotado: 'esgotaram o reenvio (o pai não chegou)', recusada: 'recusadas pela nuvem' };
      for (const p of presas) console.error(`  • ${p.tabela}: ${p.n} ${nomes[p.tipo] ?? p.tipo}`);
      codigo = 2;
    } else if (depoisDoCursor.length) {
      console.error(`descarregar: ${n} linha(s) enviadas, mas há linhas locais que o envio ainda NÃO levou — NÃO apagar o banco:`);
      for (const p of depoisDoCursor) {
        const quanto = p.linhas < 0 ? `não consegui contar (${p.erro})` : `${p.linhas} linha(s)`;
        const porque = p.faltamNaNuvem
          ? 'NÃO estão na nuvem (o cursor do envio já tinha passado delas) e a tabela espera a reconciliação de colunas depois da atualização (deixe o sincronismo rodar até terminar e tente de novo)'
          : p.semColunas
          ? `mudaram aqui depois da atualização e subiram SEM as colunas novas (${p.semColunas.join(', ')}) — a reconciliação ainda não terminou (deixe o sincronismo rodar até terminar e tente de novo)`
          : p.espera
          ? 'a tabela espera a reconciliação de colunas depois da atualização (deixe o sincronismo rodar até terminar e tente de novo)'
          : 'o envio parou antes do fim (tente de novo)';
        console.error(`  • ${p.tabela}: ${quanto} — ${porque}`);
      }
      codigo = 2;
    } else {
      // Enviar tudo o que SOBE não basta: pode haver dado de uma tabela que ninguém
      // sincroniza. Aí o banco só existe aqui, e apagá-lo é perda definitiva.
      const pend = await pendenciasLocais();
      if (pend.length) {
        console.error(
          `descarregar: ${n} linha(s) enviadas, mas ESTE SERVIDOR guarda dado que não vai para a nuvem — NÃO apagar o banco:`,
        );
        for (const p of pend) {
          console.error(`  • ${p.tabela}: ${p.linhas < 0 ? `não consegui contar (${p.erro})` : `${p.linhas} registro(s)`}`);
        }
        codigo = 3;
      } else {
        console.log(`descarregar: ${n} linha(s) enviadas — tudo o que é local está na nuvem.`);
      }
    }
  } catch (e) {
    if (e?.status === 401) {
      console.error(
        `descarregar: a nuvem RECUSOU este servidor (${motivoDaNuvem(e)}) — a loja pode ter ido para outra máquina, ` +
          'ou o relógio está errado. Nada foi enviado; NÃO apagar o banco.',
      );
      codigo = 4;
    } else {
      console.error(`descarregar FALHOU: ${causaErro(e)}`);
      codigo = 1;
    }
  }
  try { await pool.end(); } catch { /* ignore */ }
  process.exit(codigo);
}

// --pendencias: só relata (não envia nada). Usado no diagnóstico e pelo instalador
// quando não há como rodar o --descarregar (ex.: configuração antiga ilegível).
// 0 = nada preso aqui; 3 = há dado que não vai para a nuvem; 1 = não consegui verificar.
if (process.argv.includes('--pendencias')) {
  let codigo = 0;
  try {
    const pend = await pendenciasLocais();
    if (pend.length) {
      console.error('Dado que existe SÓ neste servidor (não sobe e não volta da nuvem):');
      for (const p of pend) {
        console.error(`  • ${p.tabela}: ${p.linhas < 0 ? `não consegui contar (${p.erro})` : `${p.linhas} registro(s)`}`);
      }
      codigo = 3;
    } else {
      console.log('Nada preso: tudo o que é local sobe para a nuvem ou volta dela.');
    }
  } catch (e) {
    console.error(`pendencias FALHOU: ${causaErro(e)}`);
    codigo = 1;
  }
  try { await pool.end(); } catch { /* ignore */ }
  process.exit(codigo);
}

// --conferir-pedidos: UMA conferência rápida dos pedidos (ERR-280) e sai — para teste e diagnóstico ("o pedido X está
// na nuvem e não chegou aqui?"). Não espera nada (nem o banco ter a empresa): é pedido explícito.
// 0 = conferiu (com ou sem pedido trazido); 1 = falhou (a causa vai na saída).
if (process.argv.includes('--conferir-pedidos')) {
  try { await ensureState(); } catch (e) { console.error(`ensureState: ${causaErro(e)}`); }
  const r = await conferirPedidos({ forcar: true });
  console.log(`conferir-pedidos: ${JSON.stringify(r)}`);
  try { await pool.end(); } catch { /* ignore */ }
  process.exit(r?.erro ? 1 : 0);
}

// --um-ciclo: roda UM ciclo completo (pull, push, restauração pedida, batida) e sai — para teste
// e diagnóstico; o serviço segue no agendamento normal. 0 = sincronizou; 1 = o sync falhou.
if (process.argv.includes('--um-ciclo')) {
  try { await ensureState(); } catch (e) { console.error(`ensureState: ${causaErro(e)}`); }
  await lerFalhandoDesde();
  await ciclo();
  const sincronizou = falhasSeguidas === 0;
  try { await pool.end(); } catch { /* ignore */ }
  process.exit(sincronizou ? 0 : 1);
}

// ensureState e o 1º ciclo NÃO podem crashar o boot (ex.: PG recuperando = 57P03).
// Se falharem, loga e segue — o setInterval reexecuta o ciclo quando o PG estabilizar.
// AGENDAMENTO com ESPALHAMENTO e RECUO, no lugar do setInterval fixo:
//  • espalhamento (±20%): sem ele, todas as lojas batem no mesmo instante do minuto e, depois
//    de uma queda da nuvem, voltam todas juntas — o primeiro minuto concentra tudo (é o
//    "thundering herd" que os SDKs de Firestore e Couchbase evitam com recuo aleatório);
//  • recuo progressivo enquanto a nuvem não responde (até 5 min), em vez de insistir a cada
//    minuto com 3 tentativas cada — a loja offline parava de ajudar e só gerava carga.
// Loja saudável mantém o ciclo de sempre: o pedido de delivery desce pelo pull.
const INTERVALO_MAX_MS = Number(process.env.SYNC_INTERVAL_MAX_MS || 300000);
function proximoIntervalo() {
  const base = falhasSeguidas > 0
    ? Math.min(INTERVAL * Math.pow(2, Math.min(falhasSeguidas, 5)), INTERVALO_MAX_MS)
    : INTERVAL;
  return Math.round(base * (0.8 + Math.random() * 0.4));
}
async function agendar() {
  try { await ciclo(); } catch (e) { console.error(`ciclo falhou (segue): ${e?.message ?? e}`); }
  setTimeout(agendar, proximoIntervalo());
}

try { await ensureState(); } catch (e) { console.error(`ensureState falhou no boot (segue): ${e?.message ?? e}`); }
await lerFalhandoDesde();
// Nenhuma restauração está em andamento quando o processo começa: a marca `restaurando` que ficou
// de uma restauração interrompida (o serviço caiu, o PC reiniciou) prendia o botão "Restaurar
// agora" em "já em andamento" e a saúde em "restaurando" para sempre (ERR-234). Ela sai junto com o
// pedido, com o motivo ("peça de novo" — não roda sozinha), numa transação só (`conferirAMarca`, modo
// 'reinicio'). EDGE-R1-121: com o banco fora AGORA, a conferência fica marcada e o ciclo a repete até o
// banco responder e a transação confirmar — antes ela se perdia aqui e a marca ficava enquanto o processo vivesse.
// Só o serviço confere: o `--um-ciclo` (acima) roda ao lado dele e não pode soltar a marca de uma restauração dele em curso.
restauracaoPresa = { modo: 'reinicio' };
await conferirRestauracaoPresa();
// Primeiro ciclo com atraso aleatório curto: 5.000 lojas voltando juntas depois de uma queda
// não podem bater no mesmo segundo.
setTimeout(agendar, Math.round(Math.random() * Math.min(INTERVAL, 15000)));
// A conferência rápida dos pedidos (ERR-280), no seu próprio ritmo (~30 s), ao lado do ciclo.
agendarConferencia();
