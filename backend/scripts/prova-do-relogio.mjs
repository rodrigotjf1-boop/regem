#!/usr/bin/env node
// A bateria do GitHub em OUTRO DIA (ERR-2070): acha o teste que vai reprovar sozinho quando uma data chegar, antes de ela chegar.
//
//   node backend/scripts/prova-do-relogio.mjs --dias 2027-01-19T15:00:00Z,2027-12-31T23:30:00Z [--telas 2027-02-02T15:00:00Z]
//                                             [--ramo prova/relogio] [--commit HEAD] [--so-ver <pasta>]
//
// Monta os dois workflows com o relógio da máquina adiantado (o Postgres do serviço usa o mesmo relógio) e os envia num ramo `prova/…`, sem tocar
// na pasta de trabalho. O envio chama a bateria do servidor e as conferências da tela, uma vez para cada dia. Os roteiros de tela são chamados à
// parte, com `gh workflow run roteiros.yml --ref prova/relogio`. No fim, o ramo sai: `git push origin --delete prova/relogio`.
//
// Quando usar: na junção de uma peça que tem prazo, janela ou aviso por data; e antes de cada data em que uma regra muda.
// O que reprova sempre, e não conta: as conferências que leem os próprios workflows (`bateria-do-github`, `politica-das-pecas`, `versao-do-node`).
//
// O relógio adianta DENTRO do passo dos testes e volta no fim dele: com ele adiantado além da validade de um certificado do GitHub, a máquina perde
// contato e o job fica pendurado. Por isso o dia das telas (meia hora de passo) vai no máximo a 30 dias à frente, e o script recusa mais que isso.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const opcao = (nome, padrao) => {
  const i = process.argv.indexOf(`--${nome}`);
  return i < 0 ? padrao : process.argv[i + 1];
};
const recusa = (motivo) => {
  console.error(motivo);
  process.exit(1);
};
const dias = String(opcao('dias', '')).split(',').filter(Boolean);
const diaDasTelas = opcao('telas', null);
const ramo = opcao('ramo', 'prova/relogio');
const commit = opcao('commit', 'HEAD');
const soVer = opcao('so-ver', null);
const ehInstante = (t) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(t) && !Number.isNaN(Date.parse(t));
if (!dias.length || !dias.every(ehInstante) || (diaDasTelas && !ehInstante(diaDasTelas))) recusa('Diga os dias no formato 2027-01-19T15:00:00Z: --dias <um>,<outro> [--telas <um>]');
// As telas levam perto de meia hora com o relógio adiantado: passou da validade do certificado do GitHub, a máquina cai no meio e a parte sai vermelha
// sem defeito nenhum (ERR-2181). Os testes do servidor são curtos e aguentam qualquer dia.
const MAXIMO_DAS_TELAS_EM_DIAS = 30;
if (diaDasTelas && Date.parse(diaDasTelas) - Date.now() > MAXIMO_DAS_TELAS_EM_DIAS * 86_400_000)
  recusa(`As telas só até ${MAXIMO_DAS_TELAS_EM_DIAS} dias à frente: depois disso a máquina do GitHub perde o contato no meio do roteiro. Um dia mais longe vai só em --dias.`);
if (!/^prova\/[a-z0-9-]+$/.test(ramo)) recusa('O ramo da prova começa com prova/, com letras minúsculas, números e traço.');

const git = (args, extra = {}) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...extra }).toString();
const doCommit = (arquivo) => git(['show', `${commit}:.github/workflows/${arquivo}`]).replace(/\r\n/g, '\n');
/** Troca o trecho que aparece uma vez só: se o workflow mudou de forma, para aqui em vez de provar outra coisa. */
const uma = (texto, de, para) => {
  const vezes = texto.split(de).length - 1;
  if (vezes !== 1) recusa(`O workflow mudou: achei ${vezes} vez(es) o trecho "${de.trim().slice(0, 80)}". Acerte este script.`);
  return texto.replace(de, () => para);
};

/** O relógio adianta no começo do passo e volta no fim, aconteça o que acontecer: o tempo de verdade vem do contador da máquina. */
const adianta = (dia) =>
  [
    'REAL=$(date -u +%s); DE=$(cut -d. -f1 /proc/uptime)',
    'volta() { sudo date -u -s "@$((REAL + $(cut -d. -f1 /proc/uptime) - DE))"; }',
    'trap volta EXIT',
    'sudo timedatectl set-ntp false || true',
    'sudo systemctl stop chrony chronyd systemd-timesyncd 2>/dev/null || true',
    `sudo date -u -s "${dia}"`,
  ]
    .map((l) => `          ${l}\n`)
    .join('');

/** Um job do ci.yml, sem os comentários do job seguinte. */
function job(linhas, nome) {
  const inicio = linhas.indexOf('jobs:');
  const donos = linhas.flatMap((l, i) => (i > inicio && /^  [a-z][a-z-]*:$/.test(l) ? [i] : []));
  const i = linhas.indexOf(`  ${nome}:`);
  if (i < 0) recusa(`O workflow mudou: não achei o job ${nome}. Acerte este script.`);
  let fim = donos.find((d) => d > i) ?? linhas.length;
  while (fim > i && (/^\s*#/.test(linhas[fim - 1]) || !linhas[fim - 1].trim())) fim--;
  return `${linhas.slice(i, fim).join('\n')}\n`;
}

const lista = dias.map((d) => `'${d}'`).join(', ');
const ci = doCommit('ci.yml').split('\n');

const COMO_TESTA = 'npm test -- --config jest.rapido.config.js --shard="$PARTE/3"';
let testes = job(ci, 'backend-testes');
testes = uma(testes, 'name: testes do backend (${{ matrix.parte }}/3)', 'name: ${{ matrix.dia }} (${{ matrix.parte }}/3)');
testes = uma(testes, '        parte: [1, 2, 3]\n', `        parte: [1, 2, 3]\n        dia: [${lista}]\n`);
testes = uma(testes, `        run: ${COMO_TESTA}\n        env:\n`, `        run: |\n${adianta('$DIA')}          ${COMO_TESTA}\n        env:\n          DIA: \${{ matrix.dia }}\n`);

let tela = job(ci, 'frontend').replace(/^    name: .*$/m, '    name: tela ${{ matrix.dia }}');
tela = uma(tela, '    steps:\n', `    strategy:\n      fail-fast: false\n      matrix:\n        dia: [${lista}]\n    steps:\n`);
tela = tela.replace(/      - name: Build\n(?:        .*\n|          .*\n)+\n?/, ''); // sem montar o app: aqui só interessam as conferências
tela = uma(tela, '        run: npm test --if-present\n', `        env:\n          DIA: \${{ matrix.dia }}\n        run: |\n${adianta('$DIA')}          npm test --if-present\n`);

const novoCi = `name: CI\n\non:\n  push:\n\npermissions:\n  contents: read\n\njobs:\n${testes}\n${tela}`;

let roteiros = null;
if (diaDasTelas) {
  roteiros = doCommit('roteiros.yml');
  const MONTA = '      - name: Build\n        working-directory: frontend\n        run: npm run build\n';
  roteiros = uma(roteiros, MONTA, MONTA.replace('run: npm run build\n', () => `run: |\n${adianta(diaDasTelas)}          npm run build\n`));
  roteiros = uma(roteiros, '          set -o pipefail\n          read -ra quais <<< "$QUAIS"\n', `          set -o pipefail\n${adianta(diaDasTelas)}          read -ra quais <<< "$QUAIS"\n`);
}
const arquivos = { 'ci.yml': novoCi, ...(roteiros ? { 'roteiros.yml': roteiros } : {}) };

if (soVer) {
  mkdirSync(soVer, { recursive: true });
  for (const [nome, texto] of Object.entries(arquivos)) writeFileSync(join(soVer, nome), texto);
  console.log(`Só para ver: ${Object.keys(arquivos).join(' e ')} em ${soVer}`);
  process.exit(0);
}

const rascunho = mkdtempSync(join(tmpdir(), 'prova-do-relogio-'));
try {
  const env = { ...process.env, GIT_INDEX_FILE: join(rascunho, 'indice') };
  const base = git(['rev-parse', '--verify', `${commit}^{commit}`]).trim();
  git(['read-tree', base], { env });
  for (const [nome, texto] of Object.entries(arquivos)) {
    const blob = git(['hash-object', '-w', '--stdin'], { input: texto }).trim();
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},.github/workflows/${nome}`], { env });
  }
  const arvore = git(['write-tree'], { env }).trim();
  const prova = git(['commit-tree', arvore, '-p', base, '-m', 'test: a bateria com o relógio adiantado (ramo de prova, sai depois)']).trim();
  git(['push', '--quiet', '--force', 'origin', `${prova}:refs/heads/${ramo}`]);
  console.log(`Enviado: ${ramo} (${prova.slice(0, 9)}), a partir de ${base.slice(0, 9)}.`);
  console.log(`Os dias: ${dias.join(', ')}${diaDasTelas ? `. As telas em ${diaDasTelas}: gh workflow run roteiros.yml --ref ${ramo}` : ''}`);
  console.log(`No fim: git push origin --delete ${ramo}`);
} finally {
  rmSync(rascunho, { recursive: true, force: true });
}
