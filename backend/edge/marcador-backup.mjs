// O RESULTADO DO ÚLTIMO BACKUP, como o sinal de saúde do servidor da loja manda à nuvem.
//
// O backup.ps1 grava backups\ultimo-backup.json (no sucesso e na falha); o sync-daemon lê aqui e manda a idade e o
// resultado — é assim que a nuvem sabe que uma loja parou de fazer backup. Lido do ARQUIVO (não do banco): com o
// Postgres fora, o backup do dia anterior ainda precisa ser reportado.
//
// BOM: o backup.ps1 gravava com [Text.Encoding]::UTF8 (com BOM) e o JSON.parse falhava no primeiro caractere — a nuvem
// via "backup falhou" em toda loja, com o backup em dia. O backup.ps1 novo grava sem BOM; a leitura aceita os dois,
// porque o script antigo segue instalado até a atualização trocá-lo.
//
// EDGE-R1-58 (auditoria do edge, R1 do prompt único, 04/12/2026): a EXECUÇÃO não é a DISPONIBILIDADE da cópia. O marcador
// dizia "ok, 2 MiB, idade 0" com o arquivo vazio ou apagado da pasta — a saúde confirmava uma cópia que não existia. Agora
// a leitura confere o arquivo que a execução gravou (existe? tem conteúdo? o tamanho é o gravado?) e devolve, à parte, a
// ÚLTIMA CÓPIA CONFIRMADA no disco (`copia`: a dessa execução ou, sem ela, a mais nova da pasta que existe e não está vazia)
// com a data dela. `horas` e `mb` passam a ser os DESSA cópia. Cópia ausente, vazia ou que não confere = `ok: false` com
// o motivo (`problema`) — "não medido" não é "ok" (V153). `medidoEm` = quando esta leitura foi feita (o relógio do PC).
//
// Auditoria do Edge, PDF 345cb252 (frente G):
//  • EDGE-R1-86 — um bit trocado na cópia cifrada seguia "cópia confirmada" (decifrar já falhava). O backup.ps1 grava a soma
//    SHA-256 da cópia AO LADO dela (`<cópia>.integridade.json`); aqui a soma é conferida de novo a cada `INTEGRIDADE_VALE_MS`
//    (ou na hora, se o tamanho ou a data do arquivo mudam) e a cópia que não casa não é confirmada (`problema: 'corrompida'`).
//    `copia.verificadaEm` = quando a soma foi conferida (o painel mostra à parte da data da cópia); `copia.integridade` =
//    'conferida' ou 'sem_soma' (cópia de antes desta versão: confirmada só pelo tamanho, como era).
//  • EDGE-R1-85 — a cópia que o pg_restore não conferiu na gravação (sem a ferramenta) é `problema: 'nao_verificada'` e nunca
//    vale como última cópia confirmada.
//  • EDGE-R1-122 — com o marcador ocupado na troca, o resultado da tentativa fica em `ultimo-backup.pendente.json`: o MAIS NOVO
//    dos dois é a última tentativa (antes, a saúde repetia o sucesso anterior até outra tentativa com o arquivo livre).
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

/** Só os dumps diários (o `pre-reinstalacao-*` e o backup da atualização ficam de fora, como na retenção do backup.ps1). */
const DUMP_DIARIO = /^db-.+\.dump\.enc$/;
/** EDGE-R1-86: o registro que o backup.ps1 grava ao lado de cada cópia (a soma e se o pg_restore a conferiu). */
const LADO = '.integridade.json';
/** EDGE-R1-122: o resultado que não entrou no marcador (ocupado) espera aqui pela troca. */
const PENDENTE = 'ultimo-backup.pendente.json';
/** EDGE-R1-86: de quanto em quanto a soma de cada cópia é conferida de novo (a conta lê o arquivo inteiro; o daemon lê a cada ciclo). */
export const INTEGRIDADE_VALE_MS = 6 * 3600e3;

/** A última conferência de cada cópia NESTE processo (o sync-daemon): caminho → { tamanho, data, soma, confere, em }. */
const conferidas = new Map();

const mbDe = (bytes) => Math.round(Number(bytes) / 1048576);

/** SHA-256 do arquivo, lido em partes de 1 MiB (a cópia pode ter perto de 2 GB). */
function somaDoArquivo(caminho) {
  const h = createHash('sha256');
  const fd = openSync(caminho, 'r');
  try {
    const buf = Buffer.allocUnsafe(1 << 20);
    let n;
    while ((n = readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return h.digest('hex');
}

const SOMA = /^[0-9a-f]{64}$/i;

// Pendência da auditoria do Edge R5 (PDF cb7ad9c3): "verificada" só vale com `leitura: 'integral'` — a marca que o backup.ps1 grava
// desde a leitura INTEGRAL do pg_restore. O registro "verificada" SEM ela é de uma versão anterior que conferia só o ÍNDICE
// (`pg_restore --list`): a cópia cortada depois do índice passava e virava "cópia confirmada". Esse registro não confirma a cópia — a
// reconferência do backup.ps1 a lê inteira quando o pg_restore está lá (e grava a marca, ou a recusa).
const MARCA_ANTIGA = 'conferida só pelo índice (pg_restore --list) por uma versão anterior — falta a leitura integral';
function verificacao(o, motivo) {
  if (o.verificada === false) return { verificada: false, motivo };
  if (o.leitura === 'integral') return { verificada: true, motivo };
  return { verificada: false, motivo: MARCA_ANTIGA };
}

/** O registro ao lado da cópia: null = não existe (cópia de antes da soma); `{ erro }` = ilegível. */
function lerLado(dirBk, nome) {
  let txt;
  try {
    txt = readFileSync(join(dirBk, nome + LADO), 'utf8');
  } catch (e) {
    return e?.code === 'ENOENT' ? null : { erro: e?.message ?? 'não consegui ler' };
  }
  try {
    const o = JSON.parse(txt.replace(/^﻿/, ''));
    if (!o || typeof o.sha256 !== 'string' || !SOMA.test(o.sha256)) return { erro: 'sem a soma' };
    return { sha256: o.sha256.toLowerCase(), bytes: Number(o.bytes), ...verificacao(o, typeof o.motivo === 'string' ? o.motivo : null) };
  } catch (e) {
    return { erro: e.message };
  }
}

/** A soma que o marcador novo também traz — vale se o registro ao lado sumiu. */
function somaDoMarcador(m) {
  if (typeof m?.sha256 !== 'string' || !SOMA.test(m.sha256)) return null;
  return { sha256: m.sha256.toLowerCase(), bytes: Number(m.bytes), ...verificacao(m, typeof m.aviso === 'string' ? m.aviso : null) };
}

/**
 * A integridade de uma cópia que existe (`st` = o stat dela): conferida pelo pg_restore na gravação (EDGE-R1-85) e a soma que
 * casa, conferida agora ou há menos de `INTEGRIDADE_VALE_MS` com o mesmo tamanho e a mesma data (EDGE-R1-86).
 * Devolve `{ problema: null, integridade, verificadaEm }` ou `{ problema, motivo }`. Nunca lança.
 */
function conferirIntegridade(dirBk, nome, st, agoraMs, reserva = null) {
  const lado = lerLado(dirBk, nome) ?? reserva;
  if (!lado) return { problema: null, integridade: 'sem_soma', verificadaEm: null };
  if (lado.erro) return { problema: 'ilegivel', motivo: `o registro de integridade dela está ilegível (${lado.erro})` };
  if (!lado.verificada) return { problema: 'nao_verificada', motivo: lado.motivo };
  if (Number.isFinite(lado.bytes) && lado.bytes > 0 && lado.bytes !== st.size) {
    return { problema: 'ilegivel', motivo: `tem ${st.size} bytes em vez de ${lado.bytes}` };
  }
  const caminho = join(dirBk, nome);
  const data = Math.trunc(st.mtimeMs);
  const antes = conferidas.get(caminho);
  let r =
    antes && antes.tamanho === st.size && antes.data === data && antes.soma === lado.sha256 && agoraMs >= antes.em && agoraMs - antes.em < INTEGRIDADE_VALE_MS
      ? antes
      : null;
  if (!r) {
    let confere;
    try {
      confere = somaDoArquivo(caminho) === lado.sha256;
    } catch (e) {
      return { problema: 'ilegivel', motivo: e?.message };
    }
    r = { tamanho: st.size, data, soma: lado.sha256, confere, em: agoraMs };
    conferidas.set(caminho, r);
  }
  if (!r.confere) return { problema: 'corrompida', motivo: null };
  return { problema: null, integridade: 'conferida', verificadaEm: new Date(r.em).toISOString() };
}

/** O arquivo que a execução disse ter gravado está lá, com conteúdo e com o tamanho gravado? */
function conferirArquivo(dirBk, nome, bytesGravados) {
  if (typeof nome !== 'string' || !nome || basename(nome) !== nome) return { problema: 'ausente' };
  let st;
  try {
    st = statSync(join(dirBk, nome));
  } catch (e) {
    return { problema: e?.code === 'ENOENT' ? 'ausente' : 'ilegivel', motivo: e?.message };
  }
  if (!st.isFile()) return { problema: 'ilegivel', motivo: 'não é um arquivo' };
  if (st.size === 0) return { problema: 'vazio' };
  const esperado = Number(bytesGravados);
  if (Number.isFinite(esperado) && esperado > 0 && st.size !== esperado) {
    return { problema: 'ilegivel', motivo: `tem ${st.size} bytes em vez de ${esperado}` };
  }
  return { problema: null, st };
}

/**
 * A cópia mais nova da pasta que existe, tem conteúdo e passa na integridade (fora a que não conferiu). A corrompida, a não
 * conferida pelo pg_restore e a de registro ilegível não são cópia confirmada. Nunca lança.
 */
function copiaMaisNova(dirBk, fora, agoraMs) {
  let nomes = [];
  try {
    nomes = readdirSync(dirBk);
  } catch {
    return null;
  }
  const candidatas = [];
  for (const f of nomes) {
    if (!DUMP_DIARIO.test(f) || f === fora) continue;
    let st;
    try {
      st = statSync(join(dirBk, f));
    } catch {
      continue;
    }
    if (!st.isFile() || st.size <= 0) continue;
    candidatas.push({ arquivo: f, st });
  }
  candidatas.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
  for (const c of candidatas) {
    const i = conferirIntegridade(dirBk, c.arquivo, c.st, agoraMs);
    if (i.problema) continue;
    return { em: new Date(c.st.mtimeMs).toISOString(), arquivo: c.arquivo, mb: mbDe(c.st.size), integridade: i.integridade, verificadaEm: i.verificadaEm };
  }
  return null;
}

function textoDoProblema(problema, arquivo, motivo) {
  if (problema === 'ausente') return arquivo ? `a cópia ${arquivo} não está mais na pasta de backups` : 'a execução não disse qual cópia gravou';
  if (problema === 'vazio') return `a cópia ${arquivo} está vazia (0 bytes)`;
  if (problema === 'corrompida') return `a cópia ${arquivo} não confere com a soma de integridade gravada com ela (mudou no disco depois da gravação)`;
  if (problema === 'nao_verificada') return `a cópia ${arquivo} não foi conferida pela leitura integral do pg_restore${motivo ? ` (${motivo})` : ''}`;
  return `não deu para conferir a cópia ${arquivo}${motivo ? `: ${motivo}` : ''}`;
}

/**
 * EDGE-R1-122: o resultado da última tentativa — o marcador ou, mais novo que ele, o pendente. `null` = nenhum dos dois;
 * `{ erro }` = o que vale está ilegível. O pendente é lido PRIMEIRO: se ele entrar no marcador no meio da leitura, o marcador
 * lido depois já é o novo.
 */
function lerResultado(dirBk) {
  const ler = (nome) => {
    let txt;
    try {
      txt = readFileSync(join(dirBk, nome), 'utf8');
    } catch (e) {
      return e?.code === 'ENOENT' ? null : { erro: e?.message ?? 'não consegui ler' };
    }
    try {
      return { m: JSON.parse(txt.replace(/^﻿/, '')) };
    } catch (e) {
      return { erro: e.message };
    }
  };
  const pendente = ler(PENDENTE);
  const marcador = ler('ultimo-backup.json');
  if (!pendente) return marcador;
  if (pendente.erro || !marcador || marcador.erro) return pendente;
  const tP = Date.parse(pendente.m?.em);
  const tM = Date.parse(marcador.m?.em);
  // O pendente nasce da última tentativa; só um marcador MAIS NOVO (o script anterior, depois de uma volta de versão) o vence.
  return Number.isFinite(tP) && Number.isFinite(tM) && tM > tP ? marcador : pendente;
}

/**
 * `dirBk` = a pasta backups (irmã da raiz do backend). Devolve
 * `{ ok, em, horas, mb, erro, problema, copia, medidoEm }`. Nunca lança.
 *  • `ok` — a última execução terminou E a cópia dela está no disco, conferida (tamanho, pg_restore e soma);
 *  • `em` — quando foi a última execução (sucesso ou falha) — a do pendente, se ele é o mais novo;
 *  • `copia` — `{ em, arquivo, mb, integridade, verificadaEm }` da última cópia CONFIRMADA (null = nenhuma); `horas`/`mb` são dela;
 *  • `problema` — null | 'falhou' | 'ausente' | 'vazio' | 'ilegivel' | 'corrompida' | 'nao_verificada' | 'nenhum'.
 */
export function lerStatusDoBackup(dirBk, agoraMs = Date.now()) {
  const medidoEm = new Date(agoraMs).toISOString();
  const horasDesde = (iso) => {
    const t = Date.parse(iso);
    return Number.isFinite(t) ? Math.round((agoraMs - t) / 36e5) : null;
  };
  const resposta = (ok, em, copia, problema, erro) => ({
    ok,
    em: em ?? copia?.em ?? null,
    horas: copia ? horasDesde(copia.em) : null,
    mb: copia ? copia.mb : null,
    erro: erro ? String(erro).slice(0, 200) : null,
    problema,
    copia,
    medidoEm,
  });
  try {
    const r = lerResultado(dirBk);
    if (r) {
      // O resultado estragado não apaga as cópias que estão na pasta: a última confirmada continua valendo como tal.
      if (r.erro) return resposta(false, null, copiaMaisNova(dirBk, null, agoraMs), 'ilegivel', `não consegui ler: ${r.erro}`);
      const m = r.m;
      const em = m?.em ?? null;
      if (!m?.ok) return resposta(false, em, copiaMaisNova(dirBk, null, agoraMs), 'falhou', m?.erro ?? null);
      if (!m.arquivo) {
        // Marcador sem o nome do arquivo: a cópia mais nova da pasta é a confirmação possível.
        const copia = copiaMaisNova(dirBk, null, agoraMs);
        return copia ? resposta(true, em, copia, null, null) : resposta(false, em, null, 'ausente', textoDoProblema('ausente', null));
      }
      const c = conferirArquivo(dirBk, m.arquivo, m.bytes);
      const i = c.problema ? c : conferirIntegridade(dirBk, m.arquivo, c.st, agoraMs, somaDoMarcador(m));
      if (!i.problema) {
        const copia = { em: em ?? new Date(c.st.mtimeMs).toISOString(), arquivo: m.arquivo, mb: mbDe(c.st.size), integridade: i.integridade, verificadaEm: i.verificadaEm };
        return resposta(true, em, copia, null, null);
      }
      return resposta(false, em, copiaMaisNova(dirBk, m.arquivo, agoraMs), i.problema, textoDoProblema(i.problema, m.arquivo, i.motivo));
    }
    if (existsSync(dirBk)) {
      // Instalação anterior ao marcador: o arquivo mais novo da pasta (que existe, tem conteúdo e passa na integridade).
      const copia = copiaMaisNova(dirBk, null, agoraMs);
      return copia ? resposta(true, copia.em, copia, null, null) : resposta(false, null, null, 'nenhum', 'nenhum backup encontrado');
    }
    return resposta(false, null, null, 'nenhum', 'pasta de backups inexistente');
  } catch (e) {
    return resposta(false, null, null, 'ilegivel', `não consegui ler: ${e.message}`);
  }
}
