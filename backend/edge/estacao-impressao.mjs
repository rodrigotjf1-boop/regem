// ESTAÇÃO DE IMPRESSÃO (fase 1 da central de impressão, 15/10/2026).
//
// O serviço que roda em cada PC com impressora — PDV, PC do delivery, PC da cozinha — e imprime SÓ
// as impressoras ligadas nele ("Ligada em", `equipamento.estacao_id`). Antes, no modo local, o
// servidor da loja imprimia toda a fila pelo Windows dele, e a impressora USB de outro PC nunca saía.
//
// Fala com o servidor da loja pela rede (modo local, sem depender da internet) ou com a nuvem (loja
// sem servidor), com a credencial da estação (X-Estacao-Id + X-Estacao-Segredo), recebida ao parear
// pelo código de 6 dígitos. Nunca usa o token do servidor da loja (a lição do ERR-232).
//   • impressora de REDE: pergunta o estado antes e confere depois (impressora-estado.mjs) — sem
//     papel/tampa aberta = o cupom espera; parou no meio = volta inteiro, marcado;
//   • impressora USB (instalada neste Windows): spooler, pelo raw-print.ps1.
//
// Config (`.env.local` na pasta de instalação, gravado pelo pareamento; o segredo cifrado com o
// DPAPI desta máquina):
//   REGEM_API        https://<ip-do-servidor>:3002/api/v1  (ou a API da nuvem)
//   REGEM_CA         ca.pem do servidor da loja (o certificado é da própria loja)
//   ESTACAO_ID, ESTACAO_SEGREDO, ESTACAO_NOME
// Uso:
//   node edge/estacao-impressao.mjs --parear <codigo> --servidor <ip>   (loja com servidor)
//   node edge/estacao-impressao.mjs --parear <codigo> [--api <url>]     (loja sem servidor: a nuvem)
//   node edge/estacao-impressao.mjs --parear --servidor <ip>            (o código vem em ESTACAO_CODIGO:
//                                                                        o instalador não o põe na linha)
//   node edge/estacao-impressao.mjs --baixar-ca --servidor <ip ou nome> (o instalador: a CA da loja antes
//                                                                        de parear — ERR-249)
//   node edge/estacao-impressao.mjs                                     (serviço)
//
// PAINEL LOCAL (PR 4): o ícone na bandeja fala com o serviço por HTTP só em 127.0.0.1
// (ESTACAO_PAINEL_PORTA, 17311), com a chave de `painel.key` na pasta de dados — estado das
// impressoras, os últimos cupons, a fila ANTIGA (mig 326: mais de 10 min espera a decisão),
// imprimir teste, reimprimir o último, pausar, e parear com um código novo (ESTACAO_SERVIDOR /
// ESTACAO_API_PAREAR, gravados pelo instalador no serviço).
//
// CONEXÃO COM O SERVIDOR (parte 2, 20/10/2026): "Regem neste PC" vai em todo PC cliente, mesmo sem
// impressora (D1). Procura o servidor quando ele some (o roteador pode trocar o IP dele), só aceita o
// da loja (certificado pelo nome regem.local) e anota regem.local no hosts do Windows quando a rede não
// resolve o nome (D2). Painel: POST /testar, /procurar, /servidor { endereco, usar } e /parear a qualquer
// momento; /estado traz `conexao`. Testes: ESTACAO_HOSTS_ARQ, ESTACAO_REDE_TESTE, ESTACAO_API_NUVEM,
// ESTACAO_PROCURAR_MS, ESTACAO_VIGIA_MS.
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir, hostname, networkInterfaces } from 'node:os';
import { join, dirname } from 'node:path';
import { X509Certificate, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  renderEscpos, LISTAR_IMPRESSORAS_PS, nomesDasImpressoras, enviarRawWindows, memoriaDeImpressos, retomadaDoCupom, relogioMonotono,
  alvoDaReimpressaoOuRecusa, depoisDoCupom, reservaConferida, avisoAceito, daTentativa, SEM_RECIBO_NO_DISCO, leituraMaisNova,
  idsDaDecisaoDaFilaAntiga,
} from './escpos.mjs';
import { imprimirRedeComEstado, estadoParaAnotar } from './impressora-estado.mjs';
import { carregarEnvArquivo } from './decifrar-env.mjs';
import { comMarcaDeReimpressao, naVezDaImpressora, resumoDoCupom } from './impressao-fila.mjs';
import { conteudoDoTesteDaEstacao } from './comando-imprimir.mjs';
import { NOME_DO_SERVIDOR, acharServidor, ehIpv4, enderecoDigitado, enderecosDaRede, hostsComServidor, ipNoHosts } from './achar-servidor.mjs';

const EDGE_DIR = dirname(fileURLToPath(import.meta.url));
const RAIZ = process.env.ESTACAO_RAIZ || dirname(EDGE_DIR); // pasta de instalação
const ENV_ARQ = join(RAIZ, '.env.local');
const VERSAO = process.env.APP_VERSION || 'dev';
const MAQUINA = (hostname() || '').slice(0, 120);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ===== HTTP (sem dependência): o certificado do servidor da loja é da própria loja (ca.pem) =====
// `servername`: o nome que o certificado tem de ter. Com a CA da loja vai sempre `regem.local` (o
// gen-cert sempre o põe): assim a estação fala com o servidor pelo IP NOVO — o certificado foi emitido
// para o IP da instalação — e continua conferindo que é o servidor DA LOJA (outra CA é recusada).
function chamar(metodo, url, corpo, { ca, inseguro = false, timeoutMs = 15000, headers = {}, servername } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const dados = corpo === undefined ? null : Buffer.from(JSON.stringify(corpo));
    const req = mod.request(
      u,
      {
        method: metodo,
        headers: { ...(dados ? { 'content-type': 'application/json', 'content-length': dados.length } : {}), ...headers },
        ...(u.protocol === 'https:' ? { ca: ca || undefined, rejectUnauthorized: !inseguro, ...(servername ? { servername } : {}) } : {}),
      },
      (res) => {
        const partes = [];
        const ip = String(res.socket?.remoteAddress || '').replace(/^::ffff:/, '') || null;
        res.on('data', (c) => partes.push(c));
        res.on('end', () => {
          const texto = Buffer.concat(partes).toString('utf8');
          let json = null;
          try { json = texto ? JSON.parse(texto) : null; } catch { /* não é JSON */ }
          resolve({ status: res.statusCode, json, texto, ip });
        });
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`sem resposta em ${timeoutMs / 1000} s`)));
    req.on('error', reject);
    if (dados) req.write(dados);
    req.end();
  });
}

// ===== PAREAMENTO (o instalador chama uma vez) =====
// Confiança no primeiro uso, como o instalador do PC cliente: o servidor entrega o certificado da loja
// em /ca.pem; daqui em diante a estação só aceita o servidor assinado por ele.
async function lerCaDoServidor(servidor) {
  const portaWeb = process.env.REGEM_PORTA_WEB || '3001';
  let r;
  try {
    r = await chamar('GET', `https://${servidor}:${portaWeb}/ca.pem`, undefined, { inseguro: true, timeoutMs: 10000 });
  } catch (e) {
    throw new Error(`não consegui falar com o servidor da loja em ${servidor} (${e?.code || e?.message || e}). Confira o endereço e se ele está ligado.`);
  }
  const ca = r.status === 200 && /BEGIN CERTIFICATE/.test(r.texto) ? r.texto : null;
  if (!ca) throw new Error(`O servidor ${servidor} não entregou o certificado da loja. Confira o endereço e se ele está ligado.`);
  return ca;
}
function guardarCa(ca) {
  mkdirSync(join(RAIZ, 'certs'), { recursive: true });
  const arq = join(RAIZ, 'certs', 'servidor-ca.pem');
  writeFileSync(arq, ca);
  return arq;
}

// D4 (decisão do dono, 24/10/2026 — parear sem reinstalar): no PC de um servidor NOVO (certificado novo), o "Parear com
// codigo..." do ícone renova também a confiança do WINDOWS — para o navegador deste PC abrir o Regem sem erro de
// certificado, sem reinstalar o PC. É a mesma confiança que o instalador dá (o certificado da loja na rede da loja), e só
// depois de o servidor ACEITAR o código (prova de que é o servidor desta loja), só se a CA mudou e só se ela é uma CA
// "Regem Edge CA". O serviço da estação roda como sistema: importa em LocalMachine\Root sem pedir confirmação.
// ESTACAO_CONFIAR_CA_ARQ (só teste): grava a CA nesse arquivo em vez de mexer no Windows.
function ehCaDaLoja(caPem) {
  try {
    const x = new X509Certificate(caPem);
    return x.ca === true && /CN=Regem Edge CA/.test(x.subject);
  } catch {
    return false;
  }
}
function confiarCaNoWindows(caArq) {
  const destinoDeTeste = process.env.ESTACAO_CONFIAR_CA_ARQ;
  if (destinoDeTeste) {
    writeFileSync(destinoDeTeste, readFileSync(caArq));
    return true;
  }
  if (process.platform !== 'win32') return false;
  const certutil = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'certutil.exe');
  execFileSync(certutil, ['-addstore', '-f', 'Root', caArq], { stdio: 'pipe', timeout: 30_000 });
  return true;
}

async function parear(codigo, { servidor, api }) {
  let base;
  let ca = null;
  if (servidor) {
    const portaApi = process.env.REGEM_PORTA_API || '3002';
    base = `https://${servidor}:${portaApi}/api/v1`;
    ca = await lerCaDoServidor(servidor);
  } else {
    base = (api || 'https://api.dmsregem.com/api/v1').replace(/\/$/, '');
  }
  // O tipo vai junto (parear sem reinstalar, 22/10/2026): o código de um caixa digitado aqui é recusado SEM ser gasto —
  // antes ele era gasto e trocava o segredo do caixa. A conferência de baixo fica para o servidor antigo, que não lê o tipo.
  const r = await chamar('POST', `${base}/publico/terminal/parear`, { codigo: String(codigo), fingerprint: MAQUINA, tipo: 'estacao_impressao' }, ca ? { ca, servername: NOME_DO_SERVIDOR } : {});
  if (r.status >= 400) throw new Error(r.json?.message || `o servidor recusou o código (HTTP ${r.status})`);
  if (r.json?.tipo !== 'estacao_impressao') {
    throw new Error('Este código é de outro tipo de equipamento. No Regem, gere o código na ESTAÇÃO DE IMPRESSÃO.');
  }
  mkdirSync(RAIZ, { recursive: true });
  // A CA de antes (a deste PC): mudou = servidor novo → o Windows passa a confiar na nova (D4, acima).
  const arqCa = join(RAIZ, 'certs', 'servidor-ca.pem');
  const caAntes = existsSync(arqCa) ? readFileSync(arqCa, 'utf8').trim() : null;
  const caArq = ca ? guardarCa(ca) : null;
  let caRenovada = false;
  if (ca && caArq && caAntes !== ca.trim() && ehCaDaLoja(ca)) {
    try {
      caRenovada = confiarCaNoWindows(caArq);
    } catch (e) {
      console.warn(`  a estação pareou, mas o Windows não aceitou o certificado novo da loja (${e?.message ?? e}) — o navegador deste PC pode mostrar erro de certificado; rode o instalador no modo Cliente.`);
    }
  }
  const linhas = [
    `REGEM_API=${base}`,
    caArq ? `REGEM_CA=${caArq}` : null,
    `ESTACAO_ID=${r.json.terminalId}`,
    `ESTACAO_SEGREDO=${r.json.segredo}`,
    `ESTACAO_NOME=${String(r.json.nome || '').replace(/[\r\n]/g, ' ')}`,
  ].filter(Boolean);
  writeFileSync(ENV_ARQ, linhas.join('\r\n') + '\r\n');
  // Windows: o segredo vira `enc:` (DPAPI desta máquina) — copiar o arquivo para outro PC não serve.
  if (process.platform === 'win32' && !process.env.ESTACAO_SEM_CIFRA) {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(EDGE_DIR, 'proteger-env.ps1'), '-EnvFile', ENV_ARQ],
      { stdio: 'inherit' },
    );
  }
  console.log(`Estação de impressão pareada: ${r.json.nome}${caRenovada ? ' (o Windows passou a confiar no certificado novo da loja)' : ''}`);
  return { caRenovada };
}

// ===== IMPRESSORA USB (spooler do Windows) =====
const RAW_PS1 = join(EDGE_DIR, 'raw-print.ps1');
// IMP-R2-09 (auditoria de Impressão, rodada 2): COM PRAZO — o PowerShell que nunca terminava prendia a fila desta impressora.
// Passado o prazo, a via conta como saída incerta (não repete; "confira a via") e a fila segue. Ver escpos.mjs.
function enviarWindows(dispositivo, buffer) {
  return enviarRawWindows({ ps1: RAW_PS1, dispositivo, buffer });
}
// As impressoras deste Windows: vão na batida (o "Ligada em" mostra o que existe neste PC).
let impressorasDoWindows = [];
let listadasEm = 0;
function listarImpressorasWindows() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    // IMP-R1-18: os nomes em base64 do UTF-8 — com acento, a página de código do console os entortava.
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', LISTAR_IMPRESSORAS_PS], { windowsHide: true });
    let out = '';
    const t = setTimeout(() => { child.kill(); resolve(null); }, 15000);
    child.stdout.on('data', (d) => (out += d.toString()));
    child.on('error', () => { clearTimeout(t); resolve(null); });
    child.on('close', (code) => { clearTimeout(t); resolve(code === 0 ? nomesDasImpressoras(out) : null); });
  });
}
async function atualizarImpressorasWindows() {
  if (Date.now() - listadasEm < 5 * 60_000) return;
  const l = await listarImpressorasWindows();
  if (l) impressorasDoWindows = l;
  listadasEm = Date.now();
}

// ===== MEMÓRIA DO QUE JÁ SAIU (2 dias) =====
// O papel sai e a confirmação falha (rede): a reserva vence e o cupom volta. Aqui ele só é
// confirmado, sem sair de novo. Uma linha por cupom; compacta acima de 10 mil linhas.
const MEMORIA = join(RAIZ, '.estacao-impressos.log');
// IMP-R2-07 e IMP-R1-07 (auditoria de Impressão, rodada 2): a memória compartilhada (escpos.mjs) — a compactação não tira
// o que ainda pode voltar (as 48 h inteiras) e guarda quantas vias saíram quando o resto falha.
let memoria = null;
function carregarMemoria() {
  memoria = memoriaDeImpressos(MEMORIA);
}
// Rodada 4 (IMP-R4-06, IMP-R2-07, IMP-R1-07): o recibo guarda a entrega incerta; cada via é anotada antes de sair.
function lembrarImpresso(id, incerta = null) {
  memoria.lembrar(id, { incerta });
}
// O "impresso" aceito pelo servidor: a memória dá o id por confirmado (sai com 48 h; o sem confirmação fica 35 dias — IMP-R2-07).
// Os avisos levam a marca da TENTATIVA (`daTentativa(job)` — IMP-R3-02, rodada 3): o aviso repetido ou atrasado de uma reserva
// antiga não vale para a de agora. Servidor antigo: ignora o campo.
async function confirmarImpresso(job) {
  const r = await avisar(`/impressao/${job.id}/impresso`, { ...daTentativa(job) });
  if (r && avisoAceito(r.status, r.json)) memoria.confirmado(job.id);
}

// ===== API (servidor da loja ou nuvem), com a credencial da estação =====
let API = '';
let CA = null;
let CRED = {};
// Com a CA da loja, o nome conferido é sempre regem.local: a estação fala com o servidor por um IP
// novo (o roteador trocou) e continua aceitando só o servidor DA LOJA.
const doServidor = () => (CA ? { ca: CA, servername: NOME_DO_SERVIDOR } : {});
function api(metodo, caminho, corpo, timeoutMs) {
  return chamar(metodo, `${API}${caminho}`, corpo, { ...doServidor(), timeoutMs, headers: CRED });
}
async function avisar(caminho, corpo) {
  // Confirmação com nova tentativa: se não chegar, a reserva vence (2 min) e o cupom volta — a
  // memória acima impede que ele saia de novo no papel.
  for (let t = 1; t <= 3; t++) {
    try {
      const r = await api('POST', caminho, corpo, 15000);
      if (r.status < 500) return r;
    } catch { /* rede: de novo */ }
    if (t < 3) await sleep(400 * t);
  }
  console.error(`  ! não consegui avisar ${caminho} — a reserva vence e o cupom volta`);
  return null;
}

// O que cada impressora desta estação respondeu — vai na batida (o servidor grava só quando muda).
const estados = new Map(); // equipamentoId → { estado, detalhe }
function anotar(id, estado, detalhe) {
  if (id && estado) estados.set(id, { estado, detalhe: detalhe ?? null });
}

// ===== CONEXÃO COM O SERVIDOR DA LOJA (conexão PC ↔ servidor, parte 2 — plano do dono de 20/10/2026) =====
// O roteador pode dar outro IP ao servidor quando ele reinicia (DHCP). Quando a fila falha 2 vezes
// seguidas, a estação procura o servidor (achar-servidor.mjs): o endereço configurado → regem.local →
// o último IP que funcionou → o IP que o servidor informou à nuvem → a rede deste PC. Só aceita quem
// apresenta o certificado DA LOJA com o nome regem.local. Achou por IP (o nome não respondeu aqui):
// anota `IP regem.local` no arquivo hosts do Windows (D2) — o app deste PC continua no mesmo endereço,
// com o pareamento e a fila offline.
const CONEXAO_ARQ = join(RAIZ, 'conexao.json');
const HOSTS_ARQ = process.env.ESTACAO_HOSTS_ARQ || join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts');
const API_NUVEM = (process.env.ESTACAO_API_NUVEM || 'https://api.dmsregem.com/api/v1').replace(/\/$/, '');
const PROCURAR_A_CADA_MS = Number(process.env.ESTACAO_PROCURAR_MS || 2 * 60_000);
const conexao = {
  configurado: null, // o servidor do pareamento (REGEM_API) ou o digitado em "Trocar endereço"
  alvo: null, // o endereço em uso agora
  ip: null, // o IP que respondeu por último
  como: null, // configurado | nome | ultimo-ip | nuvem | varredura | digitado
  ultimaResposta: null,
  latenciaMs: null,
  versaoServidor: null,
  buscando: false,
  busca: null, // a última busca: { em, motivo, duracaoMs, achou, como, passos }
  hosts: null, // a linha do Regem no hosts deste PC: { ip, em }
  hostsErro: null,
  // EDGE-R4-05: o endereço confirmado que NÃO ficou gravado no .env.local ({ endereco, motivo, em }) — vale só até o serviço
  // reiniciar; o ícone avisa e oferece tentar de novo. Some quando a gravação dá certo (ou um pareamento regrava o arquivo).
  naoSalvo: null,
};
let portaApi = process.env.REGEM_PORTA_API || '3002';
let ultimoIp = null; // o último IP que respondeu (fica em conexao.json: a busca começa por ele)
let procuradoEm = 0;
let buscaEmAndamento = null;
// A GERAÇÃO da conexão (EDGE-R3-05, auditoria do edge, rodada 3): sobe quando quem está no PC CONFIRMA um endereço ("Trocar
// endereço do servidor" com usar, "Parear com código"). A busca automática guarda a geração em que começou e só aplica o que
// achou se ela ainda é a atual — antes, a resposta atrasada do endereço antigo (.10) voltava a fila, o endereço em uso e o
// hosts para .10 depois de o operador confirmar .11 (e o REGEM_API ficava .11).
let geracaoDaConexao = 0;
const modoLocal = () => !!CA; // fala com o servidor da loja; na nuvem não há o que procurar

function lerConexaoSalva() {
  try {
    const s = JSON.parse(readFileSync(CONEXAO_ARQ, 'utf8'));
    if (ehIpv4(s?.ultimoIp)) ultimoIp = s.ultimoIp;
  } catch { /* primeira vez */ }
  try {
    const ip = ipNoHosts(readFileSync(HOSTS_ARQ, 'latin1'));
    if (ip) conexao.hosts = { ip, em: null };
  } catch { /* sem hosts */ }
}
function salvarConexao() {
  try { writeFileSync(CONEXAO_ARQ, JSON.stringify({ ultimoIp, alvo: conexao.alvo, como: conexao.como, em: new Date().toISOString() })); } catch { /* disco: segue */ }
}

// O endereço que a estação usa: o do REGEM_API (pareada) ou o do instalador (ainda sem pareamento).
function iniciarConexao() {
  let host = null;
  if (API) {
    try {
      const u = new URL(API);
      host = u.hostname;
      portaApi = u.port || (u.protocol === 'https:' ? '443' : '80'); // a nuvem vem sem porta
    } catch { /* REGEM_API ilegível: fica sem endereço */ }
  } else {
    host = process.env.ESTACAO_SERVIDOR ? enderecoDigitado(process.env.ESTACAO_SERVIDOR) : null;
    // Ainda sem pareamento: a CA que o instalador deixou na pasta (o teste confere a loja com ela).
    const caArq = join(RAIZ, 'certs', 'servidor-ca.pem');
    if (!CA && existsSync(caArq)) {
      try { CA = readFileSync(caArq, 'utf8'); } catch { /* sem CA: o teste não confere */ }
    }
  }
  conexao.configurado = host;
  conexao.alvo = host;
  conexao.como = host ? 'configurado' : null;
}

function apontarPara(host) {
  conexao.alvo = host;
  if (API) API = `https://${host}:${portaApi}/api/v1`;
}

function motivoDaFalha(e) {
  const c = String(e?.code || '');
  if (c === 'ECONNREFUSED') return 'o PC respondeu, mas o Regem não está aberto nele';
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 'a rede não encontrou esse nome';
  if (c === 'EHOSTUNREACH' || c === 'ENETUNREACH') return 'a rede deste PC não alcança esse endereço';
  if (/CERT|SIGNATURE|SELF_SIGNED|ALTNAME|UNABLE_TO_VERIFY/i.test(c)) return 'respondeu, mas não é o servidor desta loja (o certificado é de outro)';
  if (c === 'ECONNRESET') return 'a conexão caiu no meio';
  if (c === 'ETIMEDOUT' || /sem resposta em/.test(String(e?.message))) return 'ninguém respondeu nesse endereço';
  return String(e?.message || c || e).slice(0, 160);
}

/**
 * O servidor da loja responde em `host`? Com a CA da loja: só vale o certificado dela com o nome
 * regem.local (`conferido: true`). Sem a CA (estação nunca pareada): só diz se um servidor Regem
 * responde ali (`conferido: false`) — o pareamento confere depois. Estação de loja SEM servidor
 * (pareada na nuvem): testa a nuvem do Regem, com o certificado público (`nuvem: true`). Nunca rejeita.
 */
async function testarHost(host, timeoutMs = 3000) {
  const inicio = Date.now();
  const nuvem = !!API && !CA;
  try {
    const opc = CA ? { ca: CA, servername: NOME_DO_SERVIDOR, timeoutMs } : nuvem ? { timeoutMs } : { inseguro: true, timeoutMs };
    const r = await chamar('GET', `https://${host}:${portaApi}/api/v1/ping`, undefined, opc);
    // 503 = o servidor está de pé sem o banco: é ele, e a tela dele mostra o problema.
    if (r.json?.regem !== true || (!nuvem && r.json?.edge === false)) return { ok: false, motivo: 'respondeu, mas não é o servidor Regem da loja' };
    return { ok: true, conferido: !!CA || nuvem, nuvem, ms: Date.now() - inicio, ip: r.ip, versao: r.json?.versao ?? null, banco: r.json?.banco !== false };
  } catch (e) {
    return { ok: false, motivo: motivoDaFalha(e) };
  }
}

// EDGE-R5-10 (auditoria do edge, rodada 5): `geracao` = a da conexão quando a medição SAIU. O "Testar conexão" do .10 que
// respondia depois de o operador confirmar .12 pintava o IP, a versão e a latência do .10 no painel (o endereço em uso ficava
// .12) — e o ícone preenche o próximo "Trocar endereço" com esse IP. Confirmada outra troca depois da saída, a medição não
// pinta nada (devolve false); quem chama captura a geração ANTES de esperar a resposta.
function marcarResposta(t, geracao) {
  if (geracao !== geracaoDaConexao) return false;
  conexao.ultimaResposta = new Date().toISOString();
  if (t?.ip) {
    conexao.ip = t.ip;
    if (ehIpv4(t.ip)) ultimoIp = t.ip;
  }
  if (Number.isFinite(t?.ms)) conexao.latenciaMs = t.ms;
  if (t?.versao) conexao.versaoServidor = t.versao;
  return true;
}

// O IP do servidor que a nuvem conhece (o servidor manda a cada minuto). Precisa da credencial da
// estação e da internet; sem uma das duas, a busca segue pela rede.
async function perguntarNuvem() {
  if (!CRED['x-estacao-id']) return null;
  try {
    const r = await chamar('GET', `${API_NUVEM}/impressao/estacao/servidor`, undefined, { headers: CRED, timeoutMs: 8000 });
    return r.status === 200 && ehIpv4(r.json?.ip) ? r.json.ip : null;
  } catch {
    return null;
  }
}

function redeParaProcurar() {
  // Teste: ESTACAO_REDE_TESTE="127.0.0.2,127.0.0.3" troca a rede deste PC por esta lista.
  if (process.env.ESTACAO_REDE_TESTE) return process.env.ESTACAO_REDE_TESTE.split(',').map((s) => s.trim()).filter(ehIpv4);
  return enderecosDaRede(networkInterfaces());
}

/**
 * D2: anota `IP regem.local` no arquivo hosts deste PC (só a linha do Regem; as outras ficam). O app
 * deste PC abre por regem.local: com a linha, ele acha o servidor no IP novo sem mudar de endereço.
 * Sem permissão: a estação segue pelo IP e o ícone avisa.
 */
function anotarHosts(ip) {
  if (process.platform !== 'win32' && !process.env.ESTACAO_HOSTS_ARQ) return false;
  try {
    let texto = '';
    // latin1: lê e grava byte a byte (o hosts pode ter acento em ANSI) — nada além da linha do Regem muda.
    try { texto = readFileSync(HOSTS_ARQ, 'latin1'); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
    const novo = hostsComServidor(texto, ip);
    if (novo !== texto) {
      writeFileSync(HOSTS_ARQ, novo, 'latin1');
      if (process.platform === 'win32' && !process.env.ESTACAO_HOSTS_ARQ) {
        try { execFileSync('ipconfig.exe', ['/flushdns'], { windowsHide: true, stdio: 'ignore', timeout: 10_000 }); } catch { /* o cache vence sozinho */ }
      }
      console.log(`  anotado no arquivo de nomes deste PC: ${ip} ${NOME_DO_SERVIDOR}`);
    }
    conexao.hosts = { ip, em: new Date().toISOString() };
    conexao.hostsErro = null;
    return true;
  } catch (e) {
    conexao.hostsErro = e?.code === 'EPERM' || e?.code === 'EACCES'
      ? 'sem permissão para gravar o arquivo de nomes (hosts) deste PC'
      : String(e?.message ?? e).slice(0, 160);
    console.error(`  não consegui anotar ${NOME_DO_SERVIDOR} no hosts (${conexao.hostsErro}) — a estação segue pelo IP`);
    return false;
  }
}

// Passa a usar `host` (achado pela busca ou digitado). Achou por IP e o nome não responde aqui → anota
// no hosts; se o endereço configurado é o nome e ele passa a responder, a estação volta para ele.
// `geracao`: a da busca que achou (EDGE-R3-05) — confirmada outra troca depois dela, nada se aplica (nem depois de cada
// espera: o endereço, o hosts e o arquivo da conexão ficam com a troca confirmada). Devolve false se descartou.
async function usarServidor(host, como, teste, geracao = geracaoDaConexao) {
  const vale = () => geracao === geracaoDaConexao;
  const descartar = () => {
    console.warn(`  servidor da loja: o resultado da busca (${host}, ${como}) chegou depois de uma troca confirmada — descartado`);
    return false;
  };
  if (!vale()) return descartar();
  const antes = conexao.alvo;
  apontarPara(host);
  conexao.como = como;
  marcarResposta(teste, geracao);
  if (ehIpv4(host)) {
    // A busca só chega ao último IP, à nuvem ou à varredura depois de o nome falhar; quando o IP é o
    // configurado ou o digitado, o nome é testado agora (com o nome respondendo, o hosts fica como está).
    const nomeFalhou = ['ultimo-ip', 'nuvem', 'varredura'].includes(como) || !(await testarHost(NOME_DO_SERVIDOR)).ok;
    if (!vale()) return descartar();
    if (nomeFalhou && anotarHosts(host) && conexao.configurado === NOME_DO_SERVIDOR) {
      const deNovo = await testarHost(NOME_DO_SERVIDOR);
      if (!vale()) return descartar();
      if (deNovo.ok) {
        apontarPara(NOME_DO_SERVIDOR);
        marcarResposta(deNovo, geracao);
      }
    }
  }
  salvarConexao();
  if (antes !== conexao.alvo) console.log(`  servidor da loja: ${antes || '(nenhum)'} -> ${conexao.alvo} (${como}${conexao.ip ? `, IP ${conexao.ip}` : ''})`);
  return true;
}

/**
 * Procura o servidor (uma busca de cada vez; a automática no máximo a cada 2 min). Achou outro
 * endereço: a estação passa a usá-lo. Nunca rejeita (é chamada com `void`).
 */
function procurar(motivo, { forcar = false, peloIcone = false } = {}) {
  if (!CA) return Promise.resolve(null); // nuvem, ou sem a CA da loja: não há como conferir quem responde
  if (buscaEmAndamento) return buscaEmAndamento;
  if (!forcar && Date.now() - procuradoEm < PROCURAR_A_CADA_MS) return Promise.resolve(null);
  procuradoEm = Date.now();
  const inicio = Date.now();
  const passos = [];
  conexao.buscando = true;
  // `peloIcone`: o ícone mostra o resultado na própria ação (sem o aviso do Windows repetido).
  conexao.busca = { em: new Date().toISOString(), motivo, peloIcone, duracaoMs: null, achou: null, como: null, passos };
  const geracao = geracaoDaConexao; // EDGE-R3-05: só vale se ninguém confirmar outro endereço até ela terminar
  buscaEmAndamento = (async () => {
    try {
      const achados = new Map();
      const r = await acharServidor({
        configurado: conexao.configurado,
        ultimoIp,
        nuvem: perguntarNuvem,
        rede: redeParaProcurar(),
        passos,
        testar: async (host) => {
          const t = await testarHost(host, ehIpv4(host) ? 1500 : 3000);
          if (t.ok) achados.set(host, t);
          return t.ok;
        },
      });
      Object.assign(conexao.busca, { duracaoMs: Date.now() - inicio, achou: r.host, como: r.como });
      if (r.host) {
        if (!(await usarServidor(r.host, r.como, achados.get(r.host), geracao))) {
          conexao.busca.descartada = true;
          return { ...r, host: null, descartada: true };
        }
      } else console.error(`  procurei o servidor da loja (${motivo}) e não achei — ${passos.length} tentativas`);
      return r;
    } catch (e) {
      console.error(`  a busca do servidor falhou: ${e?.message ?? e}`);
      return null;
    } finally {
      conexao.buscando = false;
      buscaEmAndamento = null;
    }
  })();
  return buscaEmAndamento;
}

// "Testar conexão" do ícone: testa o endereço em uso; sem resposta (e com a CA da loja), procura.
async function testarAgora() {
  const alvo = conexao.alvo;
  if (!alvo) return { ok: false, motivo: 'a estação não sabe o endereço do servidor — digite o endereço ou pareie com um código' };
  const geracao = geracaoDaConexao; // EDGE-R5-10: a troca confirmada no meio do teste vence a resposta dele
  const t = await testarHost(alvo);
  if (geracao !== geracaoDaConexao) {
    // Nem pinta o painel nem procura: o endereço em uso é o confirmado. O ícone diz que o teste foi do endereço anterior.
    console.warn(`  servidor da loja: a medição de ${alvo} chegou depois de uma troca confirmada — descartada`);
    return { ...t, alvo, descartado: true, agora: conexao.alvo };
  }
  if (t.ok) {
    marcarResposta(t, geracao);
    return { ...t, alvo };
  }
  if (!CA) return { ...t, alvo };
  const r = await procurar('teste pelo ícone', { forcar: true, peloIcone: true });
  return { ...t, alvo, busca: conexao.busca, achou: r?.host ?? null, agora: conexao.alvo };
}

// "Procurar o servidor" do ícone: a busca inteira agora, sem esperar os 2 min da automática.
async function procurarPeloPainel() {
  if (!CA) throw new Error('Sem o certificado da loja neste PC não dá para conferir quem responde. Pareie com um código e o endereço do servidor.');
  const r = await procurar('pedido pelo ícone', { forcar: true, peloIcone: true });
  return { achou: r?.host ?? null, como: r?.como ?? null, agora: conexao.alvo, busca: conexao.busca, hosts: conexao.hosts, hostsErro: conexao.hostsErro };
}

// "Trocar endereço do servidor" (emergência): testa o endereço digitado e, com `usar`, passa a usá-lo e
// o grava como o configurado (fica depois de reiniciar).
async function trocarServidor(endereco, usar) {
  if (API && !CA) throw new Error('Esta estação fala com a nuvem do Regem (loja sem servidor): não há endereço de servidor para trocar.');
  const host = enderecoDigitado(endereco);
  if (!host) throw new Error('Digite o IP do servidor (ex.: 192.168.0.30) ou o nome dele na rede.');
  const t = await testarHost(host, 4000);
  if (!t.ok) return { ok: false, endereco: host, motivo: t.motivo };
  if (!usar) return { ...t, endereco: host };
  // A troca CONFIRMADA invalida a busca em curso (EDGE-R3-05): a resposta atrasada do endereço antigo não volta a valer. O
  // configurado já é o novo — uma busca que comece agora testa ele primeiro.
  geracaoDaConexao++;
  if (!API) {
    // Sem pareamento: o endereço vale para o próximo "Parear com código" (o pareamento confere a loja).
    conexao.configurado = host;
    conexao.alvo = host;
    conexao.como = 'digitado';
    return { ...t, endereco: host, usado: true };
  }
  conexao.configurado = host;
  await usarServidor(host, 'digitado', t);
  // EDGE-R4-05 (auditoria do edge, rodada 4): a troca devolvia `usado: true` mesmo quando o Windows recusava gravar o
  // endereço no .env.local — a estação usava o novo em memória, a partida seguinte voltava ao antigo, só o log avisava e o
  // ícone fechava a janela como sucesso. Agora o resultado da GRAVAÇÃO vai na resposta (`salvo`, `salvoErro`) e no estado do
  // painel (`conexao.naoSalvo`): o ícone diz "vale só até o serviço reiniciar" e oferece tentar de novo.
  const gravado = gravarEnderecoNoEnv(host);
  return {
    ...t, endereco: host, usado: true, salvo: gravado.ok, ...(gravado.ok ? {} : { salvoErro: gravado.motivo }),
    agora: conexao.alvo, hosts: conexao.hosts, hostsErro: conexao.hostsErro,
  };
}

// O endereço digitado vira o REGEM_API do `.env.local` (só esta linha muda; o segredo cifrado fica). Devolve { ok } ou
// { ok: false, motivo } — sem gravar, o endereço vale só até o serviço reiniciar (EDGE-R4-05).
function gravarEnderecoNoEnv(host) {
  try {
    const nova = `REGEM_API=https://${host}:${portaApi}/api/v1`;
    const linhas = readFileSync(ENV_ARQ, 'utf8').split(/\r?\n/);
    const i = linhas.findIndex((l) => l.startsWith('REGEM_API='));
    if (i >= 0) linhas[i] = nova;
    else linhas.unshift(nova);
    writeFileSync(ENV_ARQ, linhas.join('\r\n'));
    process.env.REGEM_API = nova.slice('REGEM_API='.length);
    conexao.configurado = host;
    conexao.naoSalvo = null;
    return { ok: true };
  } catch (e) {
    const c = String(e?.code || '');
    const motivo = c === 'EPERM' || c === 'EACCES'
      ? 'o Windows não deixou gravar a configuração deste PC (sem permissão no arquivo .env.local)'
      : c === 'EBUSY'
        ? 'o arquivo de configuração deste PC (.env.local) estava em uso'
        : String(e?.message ?? e).slice(0, 160);
    conexao.naoSalvo = { endereco: host, motivo, em: new Date().toISOString() };
    console.error(`  não consegui gravar o endereço novo em ${ENV_ARQ} (${e?.message ?? e}) — vale até reiniciar`);
    return { ok: false, motivo };
  }
}

// ===== O QUE O PAINEL DO PC MOSTRA (o ícone na bandeja) =====
let impressorasDaEstacao = []; // vem na resposta da batida: as impressoras ligadas nesta estação
let modeloDaEtiquetaDaEstacao = null; // IMP-R6-06: o modelo da etiqueta da empresa, na mesma batida (o teste da etiquetadora)
const ultimoDe = new Map(); // equipamentoId → o último cupom que saiu nela ("Reimprimir o último")
const recentes = []; // os últimos 30 cupons desta estação, o mais novo primeiro
let retidos = []; // fila ANTIGA (mig 326): mais de 10 min, esperando a decisão de quem está no PC
let retidosEm = null;
const contato = { ok: false, em: null, erro: null }; // a última conversa com o servidor
const pausaManual = new Set(); // "Pausar esta impressora" no ícone
function registrar(job, situacao) {
  recentes.unshift({
    id: job.id,
    em: new Date().toISOString(),
    impressora: job.impressora || job.dispositivo || job.host || '',
    resumo: resumoDoCupom(job.conteudo),
    situacao, // impresso | interrompido | esperando | falhou | teste | reimpresso | incerto (enviado sem confirmação — IMP-R3-07)
  });
  recentes.splice(30);
}

const TENTATIVAS = 3;
const RESERVA_UTIL_MS = 100_000; // a reserva é de 120 s: depois disto pode ter ido para outra

// IMP-R2-10 (conferência da rodada 2): a reserva conferida no servidor antes da 1ª via e a cada 60 s (`reservaConferida`).
// Servidor antigo sem a rota → o relógio monotônico de antes.
const compatDaReserva = { semRotaEm: null };
async function renovarReserva(job) {
  const r = await api('POST', `/impressao/${job.id}/renovar`, { ...daTentativa(job) }, 10000);
  return { status: r.status, ok: r.json?.ok === true };
}

// Devolve 'ok' | 'travou' (saiu incerto: o Windows não terminou no prazo — DP-2) | 'config' | 'falha' (não recebeu) |
// 'parada' (respondeu: sem papel, tampa…) | 'pulado' (a reserva não é mais desta estação).
async function imprimirJob(job, recebidoEm) {
  if (memoria.tem(job.id)) {
    // Já saiu (as confirmações se perderam): só confirma. A entrega incerta guardada no recibo volta ao estado da impressora
    // (IMP-R4-06, rodada 4) — o reinício esvaziava o estado e a batida não dizia mais "confira a via".
    const jaIncerta = memoria.incerta(job.id);
    if (jaIncerta) anotar(job.equipamentoId, 'sem_resposta', jaIncerta);
    await confirmarImpresso(job);
    return 'ok';
  }
  // IMP-R2-10: a reserva conferida no servidor (`reservaConferida`); sem a rota, o tempo de espera pelo relógio que só anda para
  // a frente — o ajuste da hora do Windows não alonga a reserva.
  const reservaMinha = reservaConferida({ renovar: () => renovarReserva(job), recebidoEm, compat: compatDaReserva, utilMs: RESERVA_UTIL_MS });
  if (!(await reservaMinha())) return 'pulado';
  const local = job.conexao === 'local';
  const definitivo = (motivo) => { registrar(job, 'falhou'); return avisar(`/impressao/${job.id}/erro`, { erro: motivo, definitivo: true, ...daTentativa(job) }); };
  if (job.ativo === false) { await definitivo('impressora desativada — use "Imprimir em…" para outra'); return 'config'; }
  if (local && !job.dispositivo) { await definitivo('impressora USB sem o nome do Windows no cadastro'); return 'config'; }
  if (!local && !job.host) { await definitivo('impressora de rede sem IP'); return 'config'; }
  if (local && impressorasDoWindows.length && !impressorasDoWindows.includes(job.dispositivo)) {
    await avisar(`/impressao/${job.id}/erro`, { erro: `a impressora "${job.dispositivo}" não está instalada no PC ${MAQUINA}`, ...daTentativa(job) });
    anotar(job.equipamentoId, 'erro', 'não está instalada neste PC');
    registrar(job, 'falhou');
    return 'falha';
  }
  // IMP-R1-07: parte das vias já saiu numa vez anterior e os avisos ao servidor se perderam (o cupom voltou SEM a marca de
  // reimpressão) — sai só o que faltava. Com a marca, o servidor soube e o conjunto volta marcado (decisão do dono). Rodada 4: a
  // via que começou e não se sabe se saiu (o programa parou no meio) conta como saída incerta — não se repete (`retomadaDoCupom`).
  const ret = retomadaDoCupom({ conteudo: job.conteudo, vias: job.vias, jaSairam: memoria.parcial(job.id), interrompida: memoria.interrompida(job.id) });
  const vias = ret.vias;
  const buffer = renderEscpos(job.conteudo, job.largura || 80, job.linguagem, job.codepage);
  let enviadas = 0;
  let ultimoErro = null;
  let parada = null;
  let incerta = ret.incerta; // IMP-R1-08: o Windows recebeu a via e não confirmou o fim — saiu, mas "confira a via"
  let travou = false; // DP-2: o Windows não terminou o envio no prazo (a via conta como saída incerta)
  let perdeu = false; // IMP-R2-10: a reserva passou a outro no meio das vias
  let semRecibo = false; // IMP-R2-07 (rodada 4): a anotação da via não ficou no disco — a via não sai
  for (let t = 1; t <= TENTATIVAS && enviadas < vias && !parada && !perdeu && !semRecibo; t++) {
    try {
      while (enviadas < vias) {
        if (!(await reservaMinha())) { perdeu = true; break; }
        // Rodada 4 (IMP-R1-07/IMP-R2-07): a via só sai com a anotação "começou" NO DISCO; depois dela, o progresso de CADA via
        // (antes só no fim da série ou na falha — o programa morto entre a 1ª e a 2ª imprimia as duas de novo).
        if (!memoria.comecarVia(job.id, ret.base + enviadas + 1)) { semRecibo = true; break; }
        try {
          if (local) {
            const w = await enviarWindows(job.dispositivo, buffer);
            if (w?.incerta) incerta = w.detalhe;
            if (w?.travou) travou = true;
          } else {
            const r = await imprimirRedeComEstado({ host: job.host, porta: job.porta || 9100, buffer });
            // IMP-R2-14: a via "pronta" depois de uma incerta não apaga o aviso de conferir a primeira.
            const anotarComo = estadoParaAnotar(!!incerta, r);
            if (anotarComo) anotar(job.equipamentoId, anotarComo, r.detalhe);
            if (r.incerta) incerta = r.detalhe;
            if (!r.saiu) { parada = r; memoria.lembrarParcial(job.id, ret.base + enviadas); break; } // esta via não saiu
          }
        } catch (e) {
          memoria.lembrarParcial(job.id, ret.base + enviadas); // não foi entregue: a via que "começou" não saiu
          throw e;
        }
        enviadas++;
        memoria.lembrarParcial(job.id, ret.base + enviadas);
      }
    } catch (e) {
      ultimoErro = e.message;
      if (t < TENTATIVAS) await sleep(500 * t);
    }
  }
  if (perdeu) {
    // Não é mais desta estação: não confirma nem dá erro (o dono da reserva cuida). As vias que já saíram ficam anotadas.
    if (enviadas > 0) memoria.lembrarParcial(job.id, ret.base + enviadas);
    console.error(`  ? ${String(job.id).slice(0, 8)}: a reserva passou a outro no meio (${enviadas}/${vias} vias) — não confirmo`);
    return 'pulado';
  }
  if (parada) {
    if (parada.motivo === 'interrompido' || enviadas > 0) {
      // IMP-R1-07 (rodada 3): a 1ª via saiu e a impressora ficou sem papel ANTES da 2ª — os avisos de interrupção se perdiam e
      // a memória ficava sem as vias que já tinham saído: a volta sem a marca imprimia o conjunto inteiro de novo como original.
      // Agora, ANTES do aviso, este PC anota as vias que saíram (como no caminho do erro, mais abaixo); com a marca, o conjunto
      // sai de novo, marcado (decisão do dono — `viasDaRetomada`).
      if (enviadas > 0) memoria.lembrarParcial(job.id, ret.base + enviadas);
      await avisar(`/impressao/${job.id}/interrompido`, { motivo: parada.detalhe || parada.estado, ...daTentativa(job) });
      console.error(`  ⏸ ${String(job.id).slice(0, 8)} interrompido (${parada.detalhe}) — volta inteiro, marcado`);
      registrar(job, 'interrompido');
    } else {
      await avisar(`/impressao/${job.id}/devolver`, { ...daTentativa(job) });
      registrar(job, 'esperando');
    }
    return 'parada';
  }
  if (enviadas >= vias) {
    lembrarImpresso(job.id, incerta); // ANTES da confirmação (com a incerteza — IMP-R4-06)
    await confirmarImpresso(job);
    // A via interrompida no meio (rodada 4) é incerta também na impressora de rede (a de agora pode ter saído "pronta").
    if (local || ret.incerta) anotar(job.equipamentoId, incerta ? 'sem_resposta' : 'pronta', incerta);
    if (incerta) console.error(`  ? ${String(job.id).slice(0, 8)} -> ${local ? 'usb:' + job.dispositivo : job.impressora || job.host}: ${incerta}`);
    // IMP-R4-07 (rodada 4): o histórico do cupom AUTOMÁTICO dizia "impresso" com a própria estação pedindo conferência (o manual
    // já dizia "incerto" — IMP-R3-07): agora a entrega incerta chega ao histórico e ao ícone ("confira a via").
    registrar(job, incerta ? 'incerto' : 'impresso');
    if (job.equipamentoId) {
      ultimoDe.set(job.equipamentoId, {
        conteudo: job.conteudo, largura: job.largura, linguagem: job.linguagem, codepage: job.codepage,
        conexao: job.conexao, dispositivo: job.dispositivo, host: job.host, porta: job.porta, impressora: job.impressora,
      });
    }
    console.log(`  ✓ ${String(job.id).slice(0, 8)} -> ${local ? 'usb:' + job.dispositivo : job.impressora || job.host}` + (vias > 1 ? ` (${vias} vias)` : ''));
    return travou ? 'travou' : 'ok';
  }
  // Parte das vias saiu e o resto falhou (IMP-R1-07): a fila devolve com a marca de reimpressão. ANTES do aviso, este PC
  // anota quantas saíram (somando as de uma volta anterior): se o aviso se perder, a volta imprime só o resto.
  if (semRecibo) ultimoErro = SEM_RECIBO_NO_DISCO; // rodada 4: nada saiu por falta do recibo — a impressora não tem culpa
  if (enviadas > 0) memoria.lembrarParcial(job.id, ret.base + enviadas);
  await avisar(`/impressao/${job.id}/erro`, { erro: ultimoErro, ...(enviadas > 0 ? { parcial: true } : {}), ...daTentativa(job) });
  if (!semRecibo) anotar(job.equipamentoId, local ? 'erro' : 'sem_resposta', ultimoErro);
  registrar(job, 'falhou');
  console.error(`  ✗ ${String(job.id).slice(0, 8)} não saiu (${enviadas}/${vias} vias): ${ultimoErro}`);
  return 'falha';
}

// ===== UMA FILA POR IMPRESSORA + PAUSA (como o servidor da loja) =====
// Parada (respondeu sem papel/tampa aberta): confere de novo em 5 s. Não respondeu: 30 s, dobrando
// até 5 min. Os cupons que esperavam voltam para a fila sem gastar tentativa.
const PAUSA_PARADA_MS = Number(process.env.PRINT_PAUSA_PARADA_MS || 5000);
const filas = new Map();
const pausa = new Map();
// Só as PAUSADAS ficam de fora da próxima espera. A impressora que está imprimindo continua
// recebendo: o cupom novo entra na fila dela aqui e sai na vez dele. Excluí-la também (como o agente
// antigo) segurava o cupom seguinte até a espera longa inteira acabar — medido: ~20 s de atraso
// para o segundo cupom da mesma impressora.
function foraDaReserva() {
  const agora = Date.now();
  const ids = [...pausaManual]; // pausada no ícone: fica de fora até alguém retomar
  for (const [id, p] of pausa) if (p.ate > agora) ids.push(id);
  return ids;
}
async function rodarFila(chave) {
  const f = filas.get(chave);
  if (!f || f.rodando) return;
  f.rodando = true;
  try {
    while (f.jobs.length) {
      // Pausada no ícone enquanto o cupom chegava: devolve (sai quando retomarem).
      if (pausaManual.has(chave)) {
        for (const resto of f.jobs.splice(0)) await avisar(`/impressao/${resto.job.id}/devolver`, { ...daTentativa(resto.job) });
        break;
      }
      const { job, recebidoEm } = f.jobs.shift();
      let r;
      try { r = await imprimirJob(job, recebidoEm); } catch (e) { console.error(`  ${String(job.id).slice(0, 8)} — erro inesperado: ${e?.message ?? e}`); continue; }
      // DP-2: a via que travou no Windows conta como saída (incerta), mas a impressora pausa como a que não respondeu.
      const depois = depoisDoCupom(r);
      if (depois.fecharPausa) pausa.delete(chave);
      if (depois.pausa && chave !== '-') {
        const p = pausa.get(chave) ?? { falhas: 0, ate: 0 };
        if (depois.pausa === 'parada') p.ate = Date.now() + PAUSA_PARADA_MS;
        else { p.falhas++; p.ate = Date.now() + Math.min(5 * 60_000, 30_000 * 2 ** (p.falhas - 1)); }
        pausa.set(chave, p);
        if (depois.devolverResto) for (const resto of f.jobs.splice(0)) await avisar(`/impressao/${resto.job.id}/devolver`, { ...daTentativa(resto.job) });
      }
    }
  } finally {
    f.rodando = false;
    if (!f.jobs.length) filas.delete(chave);
  }
}

// ===== BATIDA (a cada minuto) =====
// Devolve true quando trouxe a lista de impressoras desta estação (IMP-R2-08: o "Reimprimir o último" bate antes e confere).
let impressorasEm = null; // quando a lista veio (relógio monotônico)
// IMP-R2-08 (rodada 4): a batida do "Reimprimir o último" e a de minuto em minuto correm juntas — só a resposta da leitura pedida
// por ÚLTIMO vale (`leituraMaisNova`); a lista antiga que chega depois não substitui a mais nova.
const ordemDaLista = leituraMaisNova();
async function bater() {
  await atualizarImpressorasWindows();
  const lista = [...estados].map(([equipamentoId, e]) => ({ equipamentoId, ...e }));
  try {
    const inicio = Date.now();
    const vez = ordemDaLista.comecar(); // a vez é de quando a leitura SAI para o servidor
    const geracao = geracaoDaConexao; // EDGE-R5-10: a batida que saiu para o endereço anterior não pinta o painel
    const r = await api('POST', '/impressao/estacao/batida', { versao: VERSAO, maquina: MAQUINA, impressoras: impressorasDoWindows, estados: lista }, 15000);
    if (r.status === 401) {
      marcarRecusa(r);
      return false;
    }
    if (r.status < 500) marcarResposta({ ip: r.ip, ms: Date.now() - inicio }, geracao); // o tempo de resposta que o ícone mostra
    // As impressoras ligadas nesta estação (o painel mostra cada uma, mesmo antes do primeiro cupom).
    if (r.status < 300 && Array.isArray(r.json?.impressoras)) {
      // A lista de uma leitura pedida DEPOIS já foi aplicada: ela é a mais nova (true — a lista que vale está em uso).
      if (ordemDaLista.aplicar(vez)) {
        impressorasDaEstacao = r.json.impressoras;
        modeloDaEtiquetaDaEstacao = r.json.modeloEtiqueta ?? null; // IMP-R6-06: o modelo da etiqueta da empresa (o teste da etiquetadora)
        impressorasEm = relogioMonotono();
      }
      return true;
    }
  } catch { /* rede: a próxima batida tenta */ }
  return false;
}

// A fila ANTIGA (mig 326): o servidor guarda; o painel pergunta a cada 30 s e depois de cada decisão.
async function lerRetidos() {
  if (!API) return;
  try {
    const r = await api('GET', '/impressao/estacao/retidos', undefined, 15000);
    if (r.status === 200 && Array.isArray(r.json)) {
      retidos = r.json;
      retidosEm = new Date().toISOString();
    }
  } catch { /* rede: a próxima leitura tenta */ }
}

// O servidor RECUSOU esta estação (401: revogada, ou pareada de novo noutro PC): não é "sem servidor" — procurar não
// adianta. O ícone mostra "o servidor recusou esta estação" e o aviso do Windows leva ao "Parear com codigo..."
// (parear sem reinstalar, 22/10/2026). `recusada` some na primeira resposta boa.
function marcarRecusa(r) {
  const motivo = typeof r?.json?.message === 'string' && r.json.message.trim() ? r.json.message.trim().slice(0, 200) : 'a estação foi recusada (revogada ou não pareada)';
  if (!contato.recusada) console.error(`  o servidor recusou a estação (${motivo}) — gere um código no Regem e pareie de novo`);
  Object.assign(contato, { ok: false, em: new Date().toISOString(), erro: motivo, recusada: true });
}

// ===== CICLO: espera longa na fila =====
let falhasSeguidas = 0;
async function ciclo() {
  try {
    const geracao = geracaoDaConexao; // EDGE-R5-10: a espera longa no endereço anterior não pinta o IP dele no painel
    const r = await api('POST', '/impressao/pendentes', { espera: 25, excluir: foraDaReserva() }, 45_000);
    if (r.status === 401) {
      marcarRecusa(r);
      // Pareou de novo pelo ícone → a fila volta na hora (antes, até 1 min sem imprimir depois do código novo).
      await new Promise((ok) => { acordarPareamento = ok; setTimeout(ok, 60_000); });
      return;
    }
    if (r.status >= 400) throw new Error(`fila HTTP ${r.status}`);
    Object.assign(contato, { ok: true, em: new Date().toISOString(), erro: null, recusada: false });
    const ipNovo = !!r.ip && r.ip !== ultimoIp;
    if (marcarResposta({ ip: r.ip }, geracao) && ipNovo) salvarConexao();
    const recebidoEm = relogioMonotono();
    for (const j of Array.isArray(r.json) ? r.json : []) {
      const chave = j.equipamentoId || '-';
      const f = filas.get(chave) ?? { jobs: [], rodando: false };
      f.jobs.push({ job: j, recebidoEm });
      filas.set(chave, f);
      rodarFila(chave);
    }
    falhasSeguidas = 0;
  } catch (e) {
    falhasSeguidas++;
    console.error(`  sem contato com ${API} (${String(e?.message ?? e).slice(0, 120)})`);
    // O ícone mostra o motivo em português ("ninguém respondeu nesse endereço"); o log guarda o original.
    Object.assign(contato, { ok: false, erro: motivoDaFalha(e) });
    // Duas falhas seguidas: o roteador pode ter dado outro IP ao servidor — procura (no máximo a cada 2 min).
    if (falhasSeguidas >= 2) void procurar('a fila parou de responder');
    await sleep(Math.min(60_000, 2000 * 2 ** Math.min(falhasSeguidas - 1, 5)));
  }
}

// ===== PAINEL LOCAL: o ícone na bandeja fala com o serviço por aqui =====
// Só em 127.0.0.1 e com a chave de `painel.key` (gerada aqui; o ícone a lê da mesma pasta). Sem
// cabeçalho de CORS: uma página aberta no navegador deste PC não consegue chamar (o cabeçalho da
// chave dispara a pré-verificação, que não é respondida).
const PAINEL_PORTA = Number(process.env.ESTACAO_PAINEL_PORTA || 17311);
const CHAVE_ARQ = join(RAIZ, 'painel.key');
function chaveDoPainel() {
  try {
    const k = readFileSync(CHAVE_ARQ, 'utf8').trim();
    if (/^[0-9a-f]{32,}$/.test(k)) return k;
  } catch { /* primeira vez */ }
  const k = randomBytes(24).toString('hex');
  mkdirSync(RAIZ, { recursive: true });
  writeFileSync(CHAVE_ARQ, k);
  return k;
}
const iguais = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
const daEstacao = (id) => impressorasDaEstacao.find((i) => i.id === id);
const alvoDe = (i) => (i.conexao === 'local' ? `USB: ${i.dispositivo || '(sem nome)'}` : `${i.host || '(sem IP)'}:${i.porta || 9100}`);

function estadoDoPainel() {
  const agora = Date.now();
  return {
    nome: process.env.ESTACAO_NOME || null,
    maquina: MAQUINA,
    versao: VERSAO,
    pareada: !!API,
    servidor: API ? new URL(API).host : process.env.ESTACAO_SERVIDOR || null,
    contato: { ...contato },
    // A conexão com o servidor da loja (parte 2): o endereço em uso, o IP, como foi achado, a busca e o hosts.
    conexao: {
      ...conexao,
      busca: conexao.busca ? { ...conexao.busca, passos: conexao.busca.passos.slice(-12) } : null,
      local: modoLocal(),
      nome: NOME_DO_SERVIDOR,
      porta: portaApi,
      ultimoIp,
    },
    impressoras: impressorasDaEstacao.map((i) => ({
      id: i.id,
      nome: i.nome,
      conexao: i.conexao,
      alvo: alvoDe(i),
      estado: estados.get(i.id)?.estado ?? null,
      detalhe: estados.get(i.id)?.detalhe ?? null,
      pausada: pausaManual.has(i.id),
      parada: (pausa.get(i.id)?.ate ?? 0) > agora,
      naFila: filas.get(i.id)?.jobs.length ?? 0,
      temUltimo: ultimoDe.has(i.id),
    })),
    recentes,
    retidos,
    retidosEm,
  };
}

// Uma via só, direto na impressora (teste e reimpressão do ícone — não passam pela fila), NA VEZ da fila dela (IMP-R1-23):
// recusa se ela está imprimindo, a fila não começa no meio, e o que chegou enquanto isso sai logo depois.
function enviarUma(alvo, equipamentoId, conteudo) {
  return naVezDaImpressora(filas, equipamentoId || '-', () => enviarUmaAgora(alvo, equipamentoId, conteudo), rodarFila);
}
// Devolve `{ incerta, detalhe }` (IMP-R3-07, rodada 3): a via entregue sem confirmação (USB que o Windows não confirmou, rede que
// parou de responder) era anotada "sem_resposta" mas a ação respondia sucesso e o ícone dizia "Ultimo cupom reimpresso".
async function enviarUmaAgora(alvo, equipamentoId, conteudo) {
  const buffer = renderEscpos(conteudo, alvo.largura || 80, alvo.linguagem, alvo.codepage);
  if (alvo.conexao === 'local') {
    if (!alvo.dispositivo) throw new Error('A impressora USB está sem o nome do Windows no cadastro.');
    const w = await enviarWindows(alvo.dispositivo, buffer);
    anotar(equipamentoId, w?.incerta ? 'sem_resposta' : 'pronta', w?.incerta ? w.detalhe : null); // IMP-R1-08
    return { incerta: !!w?.incerta, detalhe: w?.incerta ? w.detalhe ?? null : null };
  }
  if (!alvo.host) throw new Error('A impressora de rede está sem IP no cadastro.');
  const r = await imprimirRedeComEstado({ host: alvo.host, porta: alvo.porta || 9100, buffer });
  if (r.informa !== false) anotar(equipamentoId, r.estado, r.detalhe);
  if (!r.saiu) throw new Error(`A impressora não imprimiu: ${r.detalhe || r.estado || 'sem resposta'}.`);
  return { incerta: !!r.incerta, detalhe: r.incerta ? r.detalhe ?? null : null };
}

// IMP-R6-06 (rodada 6): o teste montava sempre um cupom de texto — a etiquetadora ZPL/EPL recebia ESC/POS e o ícone dizia "Página
// de teste enviada". Agora bate ANTES (a configuração ATUAL da impressora e o modelo da etiqueta da empresa, como o "Reimprimir o
// último": a desativada ou desligada desta estação não testa) e o conteúdo sai pela MESMA escolha do painel e do Mister
// (`conteudoDoTesteDaEstacao`): a etiquetadora recebe a etiqueta de teste no modelo da empresa.
async function testarImpressora(id) {
  const batidaOk = await bater();
  const decisao = alvoDaReimpressaoOuRecusa({}, impressorasDaEstacao, id, { batidaOk, listaEm: impressorasEm, agora: relogioMonotono() });
  if (decisao.recusa) throw new Error(decisao.recusa);
  const imp = daEstacao(id);
  const conteudo = conteudoDoTesteDaEstacao(imp, modeloDaEtiquetaDaEstacao, { estacao: process.env.ESTACAO_NOME, maquina: MAQUINA });
  const w = await enviarUma(decisao.alvo, id, conteudo);
  registrar({ id: `teste-${Date.now()}`, impressora: imp.nome, conteudo: `Teste de impressão\n${imp.nome}` }, w?.incerta ? 'incerto' : 'teste');
  return { ok: true, ...(w?.incerta ? { incerta: true, detalhe: w.detalhe } : {}) };
}

async function reimprimirUltimo(id) {
  const u = ultimoDe.get(id);
  if (!u) throw new Error('Nenhum cupom saiu nesta impressora desde que a estação ligou.');
  // IMP-R2-08: o destino é o da configuração ATUAL desta impressora (a batida traz cada uma pelo id) — trocada a fila do
  // Windows de USB-A para USB-B, o "Reimprimir o último" ia para a USB-A guardada junto do cupom. Do histórico só vem o
  // conteúdo; a impressora desativada ou desligada desta estação não reimprime. Conferência da rodada 2: a lista era a da
  // última batida (até 1 min, ou sem limite com a batida falhando) — agora bate ANTES e, sem resposta, só vale a lista de até
  // 2 min (`alvoDaReimpressaoOuRecusa`).
  const batidaOk = await bater();
  const decisao = alvoDaReimpressaoOuRecusa(u, impressorasDaEstacao, id, { batidaOk, listaEm: impressorasEm, agora: relogioMonotono() });
  if (decisao.recusa) throw new Error(decisao.recusa);
  const alvo = decisao.alvo;
  // Marcada como reimpressão (decisão do dono): ninguém faz o pedido duas vezes.
  // A etiqueta sai sem a marca (IMP-R1-17): com ela na frente, a Zebra/Argox recebia um cupom de texto.
  const conteudo = comMarcaDeReimpressao(u.conteudo);
  // IMP-R3-07 (rodada 3): a entrega incerta chega à ação, ao histórico e ao ícone ("envio feito, confira a via") — não mais
  // "reimpresso" sem ressalva.
  const w = await enviarUma(alvo, id, conteudo);
  registrar({ id: `reimpresso-${Date.now()}`, impressora: u.impressora, conteudo: u.conteudo }, w?.incerta ? 'incerto' : 'reimpresso');
  return { ok: true, ...(w?.incerta ? { incerta: true, detalhe: w.detalhe } : {}) };
}

async function pausarImpressora(id, pausar) {
  if (!daEstacao(id)) throw new Error('Esta impressora não está ligada nesta estação.');
  if (pausar) {
    pausaManual.add(id);
    // O que já estava na fila local volta para o servidor (sai quando retomarem).
    const f = filas.get(id);
    if (f && !f.rodando) for (const resto of f.jobs.splice(0)) await avisar(`/impressao/${resto.job.id}/devolver`, { ...daTentativa(resto.job) });
  } else {
    pausaManual.delete(id);
    pausa.delete(id);
  }
  return { ok: true, pausada: pausaManual.has(id) };
}

async function decidirFilaAntiga(corpo) {
  if (!API) throw new Error('A estação ainda não foi pareada.');
  const acao = corpo?.acao;
  if (acao !== 'imprimir' && acao !== 'descartar') throw new Error('Ação inválida: imprimir ou descartar.');
  // IMP-R2-04 (rodada 4): sempre com os ids que o diálogo mostrou — sem eles, recusa sem fazer nada (o servidor decidia pela
  // última lista que esta estação LEU, trocada pela leitura de 30 em 30 s com a confirmação aberta).
  const escolha = idsDaDecisaoDaFilaAntiga(corpo?.ids);
  if (escolha.recusa) throw new Error(escolha.recusa);
  const r = await api('POST', '/impressao/estacao/retidos', { acao, ids: escolha.ids }, 15000);
  if (r.status >= 400) throw new Error(r.json?.message || `o servidor recusou (HTTP ${r.status})`);
  await lerRetidos();
  return { ok: true, feitos: r.json?.feitos ?? 0 };
}

// Parear pelo ícone (o código venceu na instalação, a estação foi revogada ou trocada de servidor) — a
// qualquer momento, mesmo já pareada (parte 2). O endereço: o digitado no ícone, o que responde agora
// (a busca pode ter achado o servidor num IP novo) ou o do instalador.
let acordarPareamento = null;
async function parearPeloPainel(codigo, endereco) {
  if (!/^\d{6}$/.test(String(codigo ?? ''))) throw new Error('O código tem 6 números.');
  let servidor;
  if (String(endereco ?? '').trim()) {
    servidor = enderecoDigitado(endereco);
    if (!servidor) throw new Error('Digite o IP do servidor (ex.: 192.168.0.30) ou o nome dele na rede.');
  } else {
    servidor = (CA && conexao.alvo) || process.env.ESTACAO_SERVIDOR || undefined;
  }
  const apiNuvem = servidor ? undefined : process.env.ESTACAO_API_PAREAR || undefined;
  if (!servidor && !apiNuvem) throw new Error('A estação não sabe o endereço do servidor da loja — digite o endereço dele.');
  const { caRenovada } = await parear(String(codigo), { servidor, api: apiNuvem });
  // A credencial nova ainda não foi recusada: o ícone para de dizer "o servidor recusou esta estação".
  Object.assign(contato, { recusada: false, erro: null });
  // Lê o .env.local novo no lugar do antigo (as variáveis do arquivo anterior saem antes).
  for (const k of ['REGEM_API', 'REGEM_CA', 'ESTACAO_ID', 'ESTACAO_SEGREDO', 'ESTACAO_NOME']) delete process.env[k];
  carregarEnvArquivo(ENV_ARQ);
  conexao.naoSalvo = null; // o pareamento regravou o .env.local com o endereço dele (EDGE-R4-05)
  geracaoDaConexao++; // o endereço do pareamento novo vence a busca que estava em curso (EDGE-R3-05)
  if (aplicarConfig()) {
    iniciarConexao();
    salvarConexao();
    void bater();
    void lerRetidos();
  }
  acordarPareamento?.();
  // `caRenovada`: o ícone diz "feche e abra o Regem neste PC" (o navegador passa a confiar no certificado novo).
  return { ok: true, nome: process.env.ESTACAO_NOME || null, caRenovada };
}

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    const partes = [];
    let tam = 0;
    req.on('data', (c) => {
      tam += c.length;
      if (tam > 16_384) { reject(new Error('corpo grande demais')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => {
      const t = Buffer.concat(partes).toString('utf8');
      try { resolve(t ? JSON.parse(t) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function subirPainel() {
  const chave = chaveDoPainel();
  const srv = http.createServer(async (req, res) => {
    const responder = (status, obj) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };
    if (!iguais(req.headers['x-painel-chave'] || '', chave)) return responder(401, { erro: 'chave do painel inválida' });
    let corpo = {};
    if (req.method === 'POST') {
      try { corpo = await lerCorpo(req); } catch { return responder(400, { erro: 'corpo inválido' }); }
    }
    const rota = `${req.method} ${new URL(req.url || '/', 'http://127.0.0.1').pathname}`;
    try {
      if (rota === 'GET /estado') return responder(200, estadoDoPainel());
      if (rota === 'POST /teste') return responder(200, await testarImpressora(corpo.equipamentoId));
      if (rota === 'POST /reimprimir') return responder(200, await reimprimirUltimo(corpo.equipamentoId));
      if (rota === 'POST /pausar') return responder(200, await pausarImpressora(corpo.equipamentoId, corpo.pausar !== false));
      if (rota === 'POST /retidos') return responder(200, await decidirFilaAntiga(corpo));
      if (rota === 'POST /parear') return responder(200, await parearPeloPainel(corpo.codigo, corpo.endereco));
      // Conexão com o servidor (parte 2): testar, procurar e o endereço de emergência.
      if (rota === 'POST /testar') return responder(200, await testarAgora());
      if (rota === 'POST /procurar') return responder(200, await procurarPeloPainel());
      if (rota === 'POST /servidor') return responder(200, await trocarServidor(corpo.endereco, corpo.usar === true));
      return responder(404, { erro: 'rota desconhecida' });
    } catch (e) {
      return responder(400, { erro: String(e?.message ?? e).slice(0, 300) });
    }
  });
  srv.on('error', (e) => console.error(`  painel local não subiu (${e?.message ?? e}) — o ícone fica sem dados; a impressão segue`));
  srv.listen(PAINEL_PORTA, '127.0.0.1');
}

function aplicarConfig() {
  if (!process.env.REGEM_API || !process.env.ESTACAO_ID || !process.env.ESTACAO_SEGREDO) return false;
  API = process.env.REGEM_API.replace(/\/$/, '');
  CA = process.env.REGEM_CA && existsSync(process.env.REGEM_CA) ? readFileSync(process.env.REGEM_CA, 'utf8') : null;
  CRED = { 'x-estacao-id': process.env.ESTACAO_ID, 'x-estacao-segredo': process.env.ESTACAO_SEGREDO };
  return true;
}

// ===== PARTIDA =====
process.on('unhandledRejection', (e) => console.error(`[estacao][unhandledRejection] ${e?.stack ?? e?.message ?? e}`));
const args = process.argv.slice(2);
const arg = (nome) => {
  const i = args.indexOf(nome);
  const v = i >= 0 ? args[i + 1] : undefined;
  return v && !v.startsWith('--') ? v : undefined;
};

if (args.includes('--parear')) {
  try {
    // O código vem na linha ou em ESTACAO_CODIGO (o instalador não o põe na linha: ficaria no log).
    await parear(arg('--parear') || process.env.ESTACAO_CODIGO, { servidor: arg('--servidor'), api: arg('--api') });
    process.exit(0);
  } catch (e) {
    console.error(`Não pareou: ${e?.message ?? e}`);
    process.exit(1);
  }
}

// O instalador do PC cliente: a CA da loja ANTES de parear. O "Regem neste PC" confere o servidor com
// ela (também sem impressora — D1), e o instalador a confia no Windows para o navegador. O PowerShell
// 5.1 do instalador não tem -SkipCertificateCheck: o download por ele falhava (ERR-249).
//   node edge/estacao-impressao.mjs --baixar-ca --servidor <ip ou nome>   → grava certs/servidor-ca.pem
if (args.includes('--baixar-ca')) {
  try {
    const servidor = enderecoDigitado(arg('--servidor'));
    if (!servidor) throw new Error('informe o servidor: --servidor <IP ou nome>');
    console.log(guardarCa(await lerCaDoServidor(servidor)));
    process.exit(0);
  } catch (e) {
    console.error(`Não baixei o certificado da loja: ${e?.message ?? e}`);
    process.exit(1);
  }
}

process.on('uncaughtException', (e) => {
  console.error(`[estacao][uncaughtException] ${e?.stack ?? e?.message ?? e}`);
  process.exit(1); // o serviço do Windows sobe de novo, limpo
});
carregarEnvArquivo(ENV_ARQ);
lerConexaoSalva();
aplicarConfig();
iniciarConexao(); // pareada ou não: o ícone mostra a conexão e testa o servidor desde já
subirPainel(); // antes do pareamento: é por ele que o ícone pareia quando o código venceu
// Sem pareamento (PC sem impressora — D1 — ou o código venceu): sem a fila para notar que o servidor
// sumiu, o serviço testa o endereço a cada minuto; duas falhas seguidas → procura (e anota o hosts, se
// for o caso: o app deste PC abre por regem.local). Pareou: a fila assume.
let falhasSemPareamento = 0;
async function vigiarSemPareamento() {
  if (API || !CA || !conexao.alvo || buscaEmAndamento) return;
  const geracao = geracaoDaConexao; // EDGE-R5-10
  const t = await testarHost(conexao.alvo);
  if (geracao !== geracaoDaConexao) return; // trocaram o endereço no meio: a medição era do anterior
  if (t.ok) {
    falhasSemPareamento = 0;
    marcarResposta(t, geracao);
  } else if (++falhasSemPareamento >= 2) {
    void procurar('o servidor parou de responder');
  }
}
const vigia = setInterval(() => void vigiarSemPareamento(), Number(process.env.ESTACAO_VIGIA_MS || 60_000));
void vigiarSemPareamento();
// Sem pareamento ainda: espera (o instalador ou o ícone pareiam; o serviço não fica reiniciando em laço).
while (!aplicarConfig()) {
  console.error(`Estação de impressão sem pareamento (${ENV_ARQ}) — aguardando`);
  await new Promise((r) => { acordarPareamento = r; setTimeout(r, 60_000); });
  carregarEnvArquivo(ENV_ARQ);
}
iniciarConexao(); // pareada: o endereço e a porta do REGEM_API
clearInterval(vigia);
carregarMemoria();
console.log(`Estação de impressão Regem ${VERSAO} — ${process.env.ESTACAO_NOME || process.env.ESTACAO_ID} em ${MAQUINA} → ${API}`);
// O servidor responde no endereço configurado? Senão, procura antes de começar (o roteador pode ter
// trocado o IP dele enquanto este PC estava desligado).
if (modoLocal()) {
  const geracao = geracaoDaConexao; // EDGE-R5-10: o painel já está de pé — uma troca no meio vence esta medição
  const t = await testarHost(conexao.alvo);
  if (geracao !== geracaoDaConexao) { /* o endereço confirmado no meio já vale */ }
  else if (t.ok) marcarResposta(t, geracao);
  else await procurar('partida do serviço', { forcar: true });
}
await bater();
setInterval(bater, Number(process.env.ESTACAO_BATIDA_MS || 60_000));
void lerRetidos();
setInterval(lerRetidos, Number(process.env.ESTACAO_RETIDOS_MS || 30_000));
for (;;) await ciclo();
