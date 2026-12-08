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
//  • EDGE-R1-122 — com o marcador ocupado na troca, o resultado da tentativa fica em `ultimo-backup.pendente.json`: o MAIS NOVO
//    dos dois é a última tentativa (antes, a saúde repetia o sucesso anterior até outra tentativa com o arquivo livre).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

/** Só os dumps diários (o `pre-reinstalacao-*` e o backup da atualização ficam de fora, como na retenção do backup.ps1). */
const DUMP_DIARIO = /^db-.+\.dump\.enc$/;
/** EDGE-R1-122: o resultado que não entrou no marcador (ocupado) espera aqui pela troca. */
const PENDENTE = 'ultimo-backup.pendente.json';

const mbDe = (bytes) => Math.round(Number(bytes) / 1048576);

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
  return { problema: null, bytes: st.size, mtimeMs: st.mtimeMs };
}

/** A cópia mais nova da pasta que existe e tem conteúdo (fora a que não conferiu). Nunca lança. */
function copiaMaisNova(dirBk, fora) {
  let melhor = null;
  let nomes = [];
  try {
    nomes = readdirSync(dirBk);
  } catch {
    return null;
  }
  for (const f of nomes) {
    if (!DUMP_DIARIO.test(f) || f === fora) continue;
    let st;
    try {
      st = statSync(join(dirBk, f));
    } catch {
      continue;
    }
    if (!st.isFile() || st.size <= 0) continue;
    if (!melhor || st.mtimeMs > melhor.mtimeMs) melhor = { arquivo: f, mtimeMs: st.mtimeMs, bytes: st.size };
  }
  return melhor ? { em: new Date(melhor.mtimeMs).toISOString(), arquivo: melhor.arquivo, mb: mbDe(melhor.bytes) } : null;
}

function textoDoProblema(problema, arquivo, motivo) {
  if (problema === 'ausente') return arquivo ? `a cópia ${arquivo} não está mais na pasta de backups` : 'a execução não disse qual cópia gravou';
  if (problema === 'vazio') return `a cópia ${arquivo} está vazia (0 bytes)`;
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
 *  • `ok` — a última execução terminou E a cópia dela está no disco, conferida;
 *  • `em` — quando foi a última execução (sucesso ou falha) — a do pendente, se ele é o mais novo;
 *  • `copia` — `{ em, arquivo, mb }` da última cópia CONFIRMADA (null = nenhuma); `horas`/`mb` são dela;
 *  • `problema` — null | 'falhou' | 'ausente' | 'vazio' | 'ilegivel' | 'nenhum'.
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
      if (r.erro) return resposta(false, null, copiaMaisNova(dirBk, null), 'ilegivel', `não consegui ler: ${r.erro}`);
      const m = r.m;
      const em = m?.em ?? null;
      if (!m?.ok) return resposta(false, em, copiaMaisNova(dirBk, null), 'falhou', m?.erro ?? null);
      if (!m.arquivo) {
        // Marcador sem o nome do arquivo: a cópia mais nova da pasta é a confirmação possível.
        const copia = copiaMaisNova(dirBk, null);
        return copia ? resposta(true, em, copia, null, null) : resposta(false, em, null, 'ausente', textoDoProblema('ausente', null));
      }
      const c = conferirArquivo(dirBk, m.arquivo, m.bytes);
      if (!c.problema) {
        const copia = { em: em ?? new Date(c.mtimeMs).toISOString(), arquivo: m.arquivo, mb: mbDe(c.bytes) };
        return resposta(true, em, copia, null, null);
      }
      return resposta(false, em, copiaMaisNova(dirBk, m.arquivo), c.problema, textoDoProblema(c.problema, m.arquivo, c.motivo));
    }
    if (existsSync(dirBk)) {
      // Instalação anterior ao marcador: o arquivo mais novo da pasta (que existe e tem conteúdo).
      const copia = copiaMaisNova(dirBk, null);
      return copia ? resposta(true, copia.em, copia, null, null) : resposta(false, null, null, 'nenhum', 'nenhum backup encontrado');
    }
    return resposta(false, null, null, 'nenhum', 'pasta de backups inexistente');
  } catch (e) {
    return resposta(false, null, null, 'ilegivel', `não consegui ler: ${e.message}`);
  }
}
