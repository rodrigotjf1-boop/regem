#!/usr/bin/env node
'use strict';
// A IMPRESSÃO DO CÓDIGO DA API (decisão do dono de 17/12/2026, "b sim": a saúde da API diz a versão no ar, para cada
// deploy ser conferido pela versão, como o Liame faz). O Dokploy ainda não passa o commit ao build (o PR dele que faz
// isso, Dokploy/dokploy#4007, estava em aberto em 17/12/2026) e o build da API só recebe a pasta `backend/`, sem o
// `.git`. Então o build grava um resumo dos arquivos que entram nele, e a MESMA conta, lida do git, diz qual commit tem
// aquele resumo:
//
//   node scripts/impressao-do-codigo.js                               → a impressão desta pasta (o `backend/`)
//   node scripts/impressao-do-codigo.js --gravar dist/impressao.json  → o build grava (`npm run build`); nunca quebra o build
//   node scripts/impressao-do-codigo.js --git origin/main             → a impressão do commit, lida do git (sem checkout)
//
// Conferir um deploy: a impressão do commit (`--git origin/main`) igual ao `versao.codigo` de /api/v1/health = no ar.
// Os arquivos: tudo em `src/` e os que o build lê na raiz (package.json, package-lock.json, tsconfig*.json,
// nest-cli.json). O fim de linha conta como LF (a pasta do Windows tem CRLF; o build no Linux, o do git). Link simbólico
// não conta (no git é o destino; na pasta, o conteúdo). A impressão = os 12 primeiros dígitos do sha256 da lista
// "caminho \0 sha256(conteúdo) \n", na ordem do caminho (com "/").

const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { execFileSync } = require('node:child_process');

const NA_RAIZ = ['package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json', 'nest-cli.json'];
const DIGITOS = 12;

/** CRLF → LF, byte a byte (vale também para arquivo binário: os dois lados fazem a mesma troca). */
function semCr(buf) {
  if (!buf.includes(13)) return buf;
  const out = Buffer.allocUnsafe(buf.length);
  let j = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 13 && buf[i + 1] === 10) continue;
    out[j++] = buf[i];
  }
  return out.subarray(0, j);
}

/** Conta este caminho (relativo ao `backend/`, com "/")? */
const conta = (caminho) => caminho.startsWith('src/') || NA_RAIZ.includes(caminho);

/** A impressão de uma lista de { caminho, conteudo } (caminho relativo ao `backend/`, com "/"). */
function impressaoDosArquivos(arquivos) {
  const ordenados = arquivos.filter((a) => conta(a.caminho)).sort((a, b) => (a.caminho < b.caminho ? -1 : a.caminho > b.caminho ? 1 : 0));
  const h = createHash('sha256');
  for (const a of ordenados) {
    h.update(a.caminho);
    h.update('\0');
    h.update(createHash('sha256').update(semCr(a.conteudo)).digest('hex'));
    h.update('\n');
  }
  return { codigo: h.digest('hex').slice(0, DIGITOS), arquivos: ordenados.length };
}

/** A impressão da pasta do backend (o que o build recebe). */
function impressaoDaPasta(pasta) {
  const arquivos = [];
  const andar = (dir, prefixo) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const caminho = `${prefixo}${e.name}`;
      if (e.isDirectory()) andar(join(dir, e.name), `${caminho}/`);
      else if (e.isFile()) arquivos.push({ caminho, conteudo: readFileSync(join(dir, e.name)) });
    }
  };
  if (existsSync(join(pasta, 'src'))) andar(join(pasta, 'src'), 'src/');
  for (const r of NA_RAIZ) if (existsSync(join(pasta, r))) arquivos.push({ caminho: r, conteudo: readFileSync(join(pasta, r)) });
  return impressaoDosArquivos(arquivos);
}

/** A impressão de um commit, lida do git (`raiz` = a raiz do repositório; o backend é a pasta `backend/`). */
function impressaoDoGit(ref, raiz) {
  const lista = execFileSync('git', ['-C', raiz, 'ls-tree', '-r', '-z', '--full-tree', ref, '--', 'backend/src', ...NA_RAIZ.map((r) => `backend/${r}`)], {
    maxBuffer: 64 * 1024 * 1024,
  }).toString('utf8');
  const itens = lista
    .split('\0')
    .filter(Boolean)
    .map((l) => {
      const tab = l.indexOf('\t');
      const [modo, tipo, oid] = l.slice(0, tab).split(' ');
      return { modo, tipo, oid, caminho: l.slice(tab + 1) };
    })
    .filter((x) => x.tipo === 'blob' && x.modo !== '120000');
  if (!itens.length) return impressaoDosArquivos([]);
  const saida = execFileSync('git', ['-C', raiz, 'cat-file', '--batch'], { input: `${itens.map((x) => x.oid).join('\n')}\n`, maxBuffer: 1024 * 1024 * 1024 });
  const arquivos = [];
  let pos = 0;
  for (const x of itens) {
    const fimDoCabecalho = saida.indexOf(10, pos);
    const cabecalho = saida.subarray(pos, fimDoCabecalho).toString('utf8'); // "<oid> blob <tamanho>"
    const [oid, tipo, tamanhoTexto] = cabecalho.split(' ');
    const tamanho = Number(tamanhoTexto);
    if (oid !== x.oid || tipo !== 'blob' || !Number.isInteger(tamanho)) throw new Error(`git cat-file respondeu fora do esperado para ${x.caminho}`);
    arquivos.push({ caminho: x.caminho.replace(/^backend\//, ''), conteudo: saida.subarray(fimDoCabecalho + 1, fimDoCabecalho + 1 + tamanho) });
    pos = fimDoCabecalho + 1 + tamanho + 1; // o conteúdo termina com uma quebra de linha do próprio --batch
  }
  return impressaoDosArquivos(arquivos);
}

function principal(argv) {
  const pasta = resolve(__dirname, '..');
  const g = argv.indexOf('--git');
  if (g >= 0) {
    const ref = argv[g + 1];
    if (!ref || ref.startsWith('--')) {
      console.error('uso: node scripts/impressao-do-codigo.js --git <commit ou ramo>');
      process.exitCode = 2;
      return;
    }
    const raiz = execFileSync('git', ['-C', pasta, 'rev-parse', '--show-toplevel']).toString('utf8').trim();
    console.log(impressaoDoGit(ref, raiz).codigo);
    return;
  }
  const i = argv.indexOf('--gravar');
  if (i >= 0) {
    // No build: a falha da conta nunca quebra o build (a saúde mostra "codigo": null e o motivo fica no log do build).
    const destino = resolve(process.cwd(), argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : 'dist/impressao.json');
    const montadaEm = new Date().toISOString();
    let dado;
    try {
      const r = impressaoDaPasta(pasta);
      dado = { codigo: r.codigo, arquivos: r.arquivos, montadaEm };
    } catch (e) {
      dado = { codigo: null, montadaEm, falha: String((e && e.message) || e).slice(0, 200) };
      console.warn(`impressão do código: não calculei (${dado.falha}); a saúde mostra "codigo": null`);
    }
    try {
      mkdirSync(dirname(destino), { recursive: true });
      writeFileSync(destino, `${JSON.stringify(dado)}\n`);
      console.log(`impressão do código: ${dado.codigo ?? '—'} (${dado.arquivos ?? 0} arquivos) → ${destino}`);
    } catch (e) {
      console.warn(`impressão do código: não gravei ${destino}: ${String((e && e.message) || e).slice(0, 200)}`);
    }
    return;
  }
  console.log(impressaoDaPasta(pasta).codigo);
}

if (require.main === module) principal(process.argv.slice(2));

module.exports = { DIGITOS, NA_RAIZ, impressaoDaPasta, impressaoDoGit, impressaoDosArquivos, semCr };
