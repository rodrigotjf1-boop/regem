// PREFLIGHT DE RELEASE DO EDGE — roda ANTES de compilar o .exe (Inno) ou gerar o .zip.
//
// Existe porque um .exe 1.20 foi distribuído QUEBRADO (RegemEdgeWeb em loop
// "Cannot find module 'next'" + transacional não descia) por dois motivos que
// NINGUÉM checou na hora do build — só descobrimos caçando log às cegas:
//   1) o dist foi gerado de uma árvore 158 commits ATRÁS do origin/main;
//   2) o web foi como pasta `web/` (cópia arquivo-a-arquivo) em vez de `web.tar`,
//      e o Inno truncou os caminhos > 260 do node_modules/next (MAX_PATH).
//
// Este script FALHA ALTO (exit 1) se qualquer pré-condição de um build bom estiver
// errada, imprimindo EXATAMENTE o quê. Verde aqui = pode compilar/zipar com confiança.
//
// Uso:  node backend/edge/preflight-release.mjs [versao-esperada]
//   (rode de qualquer cwd; os caminhos são ancorados neste arquivo)

import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { execSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { conferirPgDoInstalador } from './pg-do-instalador.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url)); // backend/edge
const REPO = join(AQUI, '..', '..'); // raiz do repo (C:\Regen)
const DIST = join(REPO, 'regem-edge-dist');
const ISS = join(AQUI, 'regem-edge.iss');
const versaoEsperada = (process.argv[2] || '').trim();

let falhas = 0;
let avisos = 0;
const ok = (m) => console.log(`  \x1b[32m✓\x1b[0m ${m}`);
const erro = (m) => { console.log(`  \x1b[31m✗ ${m}\x1b[0m`); falhas++; };
const aviso = (m) => { console.log(`  \x1b[33m⚠ ${m}\x1b[0m`); avisos++; };
const secao = (m) => console.log(`\n\x1b[1m${m}\x1b[0m`);

// ── 1) FONTE: a árvore que gerou o dist está no origin/main? ──────────────────
secao('1) Fonte do build (git)');
try {
  execSync('git fetch origin --quiet', { cwd: REPO, stdio: 'ignore' });
  const atras = execSync('git rev-list --count HEAD..origin/main', { cwd: REPO }).toString().trim();
  // ADIANTE também reprova. Medir só o "atrás" deixava passar o build feito de uma branch
  // NÃO MESCLADA: o release sairia com código que não está na main, e o RELEASES.md diria
  // uma coisa enquanto o .exe teria outra. É a mesma classe de falha do 1.20 — a origem
  // do build não confere com a fonte da verdade.
  const adiante = execSync('git rev-list --count origin/main..HEAD', { cwd: REPO }).toString().trim();
  const head = execSync('git log -1 --format=%h', { cwd: REPO }).toString().trim();
  const ramo = execSync('git rev-parse --abbrev-ref HEAD', { cwd: REPO }).toString().trim();
  if (atras !== '0')
    erro(`HEAD está ${atras} commit(s) ATRÁS do origin/main — sincronize (git merge --ff-only origin/main) e regenere o dist. NÃO builde daqui.`);
  else if (adiante !== '0')
    erro(`HEAD (${ramo}) está ${adiante} commit(s) À FRENTE do origin/main — é código NÃO MESCLADO. Mescle o PR antes de cortar o release, ou builde de um worktree em origin/main.`);
  else ok(`HEAD (${head}) == origin/main — nem atrás, nem à frente`);
  const sujo = execSync('git status --porcelain', { cwd: REPO }).toString().trim();
  const relevante = sujo.split('\n').filter((l) => /backend\/(edge|src)|frontend\/src|database/.test(l));
  if (relevante.length) aviso(`árvore tem ${relevante.length} mudança(s) não-commitada(s) em código do build — confirme que o dist reflete o que você quer distribuir.`);
  else ok('sem mudanças de código pendentes que afetem o build');
} catch (e) {
  erro(`não consegui checar o git: ${e.message}`);
}

// ── 2) DIST existe e NÃO tem a pasta web/ (a armadilha MAX_PATH) ──────────────
secao('2) Dist gerado');
if (!existsSync(DIST)) {
  erro(`dist ausente em ${DIST} — rode: cd backend && npm run build && node edge/package.mjs (com EDGE_VERSAO)`);
} else {
  ok('regem-edge-dist/ existe');
  if (existsSync(join(DIST, 'web'))) {
    erro('EXISTE regem-edge-dist/web/ (pasta) — é a cópia arquivo-a-arquivo ANTIGA que trunca o next no Inno. O package.mjs atual deve gerar web.tar, não a pasta. Regenere com o package.mjs do origin/main.');
  } else {
    ok('sem pasta web/ solta (bom — o web vai como tar)');
  }
}

// ── 2b) O dist é MAIS NOVO que o repositório? ────────────────────────────────
// A seção 1 confere o REPOSITÓRIO, não o dist. Com o repo em dia e um
// `regem-edge-dist` antigo na pasta, tudo ficava verde e o Inno compilaria um
// instalador com migrations velhas — a loja nasceria com o banco atrás. Foi assim que
// o 1.20 saiu quebrado. Aqui a conferência é pelo arquivo que mais denuncia atraso: a
// última migration que foi junto no pacote.
secao('2b) Dist na mesma altura do repositório');
try {
  const migs = (d) =>
    readdirSync(d)
      .filter((f) => /^\d+_.*\.sql$/.test(f))
      .sort();
  const noRepo = migs(join(REPO, 'database', 'migrations'));
  const noDist = migs(join(DIST, 'database', 'migrations'));
  const ultimaRepo = noRepo[noRepo.length - 1] ?? '(nenhuma)';
  const ultimaDist = noDist[noDist.length - 1] ?? '(nenhuma)';
  if (ultimaRepo === ultimaDist) ok(`migrations em dia (${noDist.length}, última ${ultimaDist})`);
  else {
    const faltam = noRepo.filter((m) => !noDist.includes(m));
    erro(
      `dist ATRASADO: leva ${noDist.length} migration(s) (última ${ultimaDist}) e o repo tem ${noRepo.length} (última ${ultimaRepo}). ` +
        `Faltam ${faltam.length}: ${faltam.slice(0, 5).join(', ')}${faltam.length > 5 ? '…' : ''}. Regenere com o package.mjs.`,
    );
  }
} catch (e) {
  erro(`não consegui comparar as migrations do dist com as do repo: ${e.message}`);
}

// ── 3) web.tar existe e CONTÉM node_modules/next ─────────────────────────────
secao('3) App (web.tar) com o next dentro');
const webTar = join(DIST, 'web.tar');
if (!existsSync(webTar)) {
  erro('regem-edge-dist/web.tar AUSENTE — o RegemEdgeWeb não sobe sem ele. Regenere o dist.');
} else {
  const mb = (statSync(webTar).size / 1048576).toFixed(1);
  ok(`web.tar presente (${mb} MB)`);
  try {
    // O tar do WINDOWS, com caminho absoluto. Chamando `tar` puro, quem atende é o
    // primeiro do PATH — e no Git Bash/MSYS o `C:` de "C:\...\web.tar" é lido como NOME
    // DE HOST remoto ("Cannot connect to C: resolve failed"), reprovando um release que
    // estava bom. O publicar.ps1 já resolvia assim; aqui tinha ficado para trás.
    const tarWin = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const tarExe = existsSync(tarWin) ? `"${tarWin}"` : 'tar';
    const lista = execSync(`${tarExe} -tf "${webTar}"`, { maxBuffer: 64 * 1024 * 1024 }).toString();
    if (/(^|\/)node_modules\/next\/package\.json/m.test(lista)) ok('web.tar contém node_modules/next (o app vai subir)');
    else erro('web.tar NÃO contém node_modules/next — RegemEdgeWeb cairá em loop "Cannot find module \'next\'". Rebuild do frontend (npm run build) antes do package.mjs.');
    if (/(^|\/)server\.js$/m.test(lista) || /(^|\/)\.\/server\.js$/m.test(lista)) ok('web.tar contém server.js (standalone)');
    else aviso('não encontrei server.js na raiz do web.tar — confira o output standalone do Next.');
  } catch (e) {
    erro(`não consegui inspecionar o web.tar (tar): ${e.message}`);
  }
}

// ── 4) sync-daemon do dist tem os fixes de sync (keyset + don't-abort) ────────
secao('4) sync-daemon do dist (transacional desce)');
const daemon = join(DIST, 'edge', 'sync-daemon.mjs');
if (!existsSync(daemon)) {
  erro('regem-edge-dist/edge/sync-daemon.mjs ausente — dist incompleto.');
} else {
  const src = readFileSync(daemon, 'utf8');
  if (src.includes('pull_cursores')) ok('pull KEYSET por tabela presente (#393 — tabela grande não "pula")');
  else erro('sync-daemon SEM keyset (pull_cursores) — versão ANTIGA. O dist saiu de uma árvore velha. Regenere do origin/main.');
  if (src.includes('IGNORADA')) ok('pull don\'t-abort presente (linha "veneno" não trava o pull inteiro)');
  else erro('sync-daemon SEM don\'t-abort — uma linha ruim aborta o pull e o transacional PARA de descer. Regenere do origin/main.');
}

// ── 4b) atualização segura: chave pública, scripts novos, dependências, nada da distribuição ──
secao('4b) Atualização segura (assinatura, troca do conjunto, ferramentas fora)');
// servicos-do-windows.ps1: o instalar-servicos e o instalar-tudo o carregam sem condição (a política dos serviços, EDGE-R2-18).
for (const rel of ['edge/update-pub.pem', 'edge/verify-update.mjs', 'edge/atualizar.ps1', 'edge/atualizacao-comum.ps1', 'edge/reverter.ps1', 'edge/saude-local.mjs', 'edge/servicos-do-windows.ps1']) {
  if (existsSync(join(DIST, rel))) ok(`${rel} presente`);
  else erro(`${rel} AUSENTE — sem ele a loja não confere a assinatura / não troca o conjunto com segurança.`);
}
if (existsSync(join(DIST, 'node_modules', 'pg', 'package.json'))) ok('node_modules de produção presente (vai no .exe e como node_modules.tar no .zip)');
else erro('regem-edge-dist/node_modules sem pg — o package.mjs não embutiu as dependências.');
for (const rel of ['edge/update-priv.pem', 'edge/sign-update.mjs', 'edge/publicar.ps1', 'edge/gerar-ca-assinatura.mjs', 'scripts/gen-license-keys.mjs', 'scripts/apply-all-prod.mjs']) {
  if (existsSync(join(DIST, rel))) erro(`${rel} entrou no pacote — ferramenta/segredo da DISTRIBUIÇÃO não vai para a loja.`);
}
ok('conferidas as ferramentas da distribuição fora do pacote');
// Os ícones na bandeja (compilados pelo package.mjs): o da estação em todo PC cliente; o do servidor no servidor da
// loja (fase 4 do pedido de 22–23/10/2026). Sem eles o instalador passa calado (`skipifdoesntexist`).
for (const rel of ['edge/bandeja/RegemEstacao.exe', 'edge/bandeja/RegemServidor.exe']) {
  if (existsSync(join(DIST, rel))) ok(`${rel} presente`);
  else erro(`${rel} AUSENTE — o instalador sairia sem esse ícone na bandeja. Monte o pacote no Windows (package.mjs compila os dois).`);
}

// ── 5) versões batem: version.txt == .iss AppVer == esperada ─────────────────
secao('5) Versão consistente');
let vTxt = '';
let vIss = '';
const versaoTxt = join(DIST, 'version.txt');
if (existsSync(versaoTxt)) { vTxt = readFileSync(versaoTxt, 'utf8').trim(); ok(`version.txt = ${vTxt}`); }
else erro('regem-edge-dist/version.txt ausente — o instalador reportaria 0. Rode o package.mjs com EDGE_VERSAO definido.');
if (existsSync(ISS)) {
  const m = readFileSync(ISS, 'utf8').match(/#define\s+AppVer\s+"([^"]+)"/);
  vIss = m ? m[1] : '';
  if (vIss) ok(`.iss AppVer = ${vIss}`);
  else erro('não achei #define AppVer no regem-edge.iss');
  // ERR-113: o texto da tela do instalador. O carimbo antigo lia o .iss como ANSI e regravava "—" como "â€”"; e sem BOM
  // o Inno lê o UTF-8 como ANSI (o mesmo lixo na tela). O build-release.ps1 grava em UTF-8 COM BOM.
  const bytes = readFileSync(ISS);
  const comBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const estragadas = bytes.toString('utf8').split('\n').filter((l) => /â€|Ã[\u0080-¿]/.test(l)).length;
  if (estragadas) erro(`regem-edge.iss com ${estragadas} linha(s) de acento estragado ("â€", "Ã") — restaure do git e carimbe pelo build-release.ps1 (ERR-113).`);
  else if (!comBom && /[^\x00-\x7f]/.test(bytes.toString('utf8'))) erro('regem-edge.iss tem acento/travessão e está SEM BOM: o Inno leria como ANSI e a tela mostraria "â€”" — carimbe pelo build-release.ps1 (grava UTF-8 com BOM; ERR-113).');
  else ok('regem-edge.iss em UTF-8 sem acento estragado' + (comBom ? ' (com BOM)' : ''));
} else erro('regem-edge.iss ausente');
if (vTxt && vIss && vTxt !== vIss) erro(`version.txt (${vTxt}) ≠ .iss AppVer (${vIss}) — o .exe sairia com versão trocada. Alinhe os dois.`);
else if (vTxt && vIss) ok('version.txt == .iss AppVer');
if (versaoEsperada) {
  if (vTxt === versaoEsperada && vIss === versaoEsperada) ok(`bate com a versão pedida (${versaoEsperada})`);
  else erro(`versão pedida ${versaoEsperada} ≠ version.txt ${vTxt} / .iss ${vIss}`);
}

// ── 6) O Node que vai no .exe tem a correção do último boletim do Node (07/12/2026) ─
// O .exe leva o Node da pasta bundle/node (fora do git, baixada à mão de nodejs.org, COMPILAR-INSTALADOR.md) para o
// servidor da loja e para todo PC instalado por ele; o .zip NÃO troca esse Node. Abaixo da versão corrigida da linha,
// a loja ficaria com o Node afetado: o boletim de 07/12/2026 (HTTP/2, TLS e o modelo de permissões) traz também as
// correções dos de 10/11/2026 (HTTP/2, HTTP e TLS) e 21/10/2026 (Brotli; o nome do certificado quando o destino é IP,
// que é o caso da estação → servidor por IP com `regem.local`; as autoridades da eMudhra). A 20 e as anteriores não
// têm correção. Boletim novo → subir esta tabela junto com a do versao-do-node.spec.ts, que confere as duas (ERR-291).
secao('6) Node do instalador (bundle/node/node.exe)');
const MINIMA_DA_LINHA = { 22: [24, 0], 24: [24, 0], 26: [15, 0] };
const nodeDoBundle = join(AQUI, 'bundle', 'node', 'node.exe');
const comoBaixar = 'baixe o Node 24.24.0 (Windows x64, .zip) de nodejs.org, confira o SHASUMS256.txt e extraia em backend/edge/bundle/node';
if (!existsSync(nodeDoBundle)) {
  erro(`backend/edge/bundle/node/node.exe ausente — ${comoBaixar}.`);
} else {
  try {
    const v = execSync(`"${nodeDoBundle}" -v`).toString().trim().replace(/^v/, '');
    const [maior, menor, correcao] = v.split('.').map(Number);
    const minima = MINIMA_DA_LINHA[maior];
    if (minima && (menor > minima[0] || (menor === minima[0] && correcao >= minima[1]))) ok(`node.exe do bundle = v${v} (com a correção de 07/12/2026)`);
    else erro(`node.exe do bundle = v${v}, SEM a correção do boletim do Node de 07/12/2026 (mínimas: 22.24.0, 24.24.0, 26.15.0) — ${comoBaixar}.`);
  } catch (e) {
    erro(`não consegui rodar o node.exe do bundle: ${e.message}`);
  }
}

// ── 7) A ponte do chat que vai no .exe (15/11/2026) ──────────────────────────
// O instalador pergunta, depois de Servidor/PC da loja, se instala a ponte do chat (o programa que traz o chat do iFood e
// da 99 para o Atendimento). Ela sai de regem-ponte-dist (ponte-chat/empacotar.mjs — FORA do regem-edge-dist, que vira
// também o .zip). Confere que o pacote existe, é o executável que o ícone "Regem neste PC" reconhece e tem o MESMO código
// do ponte-chat/ desta árvore (pacote velho = a loja recebe a ponte de outra versão sem ninguém ver).
secao('7) Ponte do chat (regem-ponte-dist)');
const PONTE_DIST = join(REPO, 'regem-ponte-dist');
const PONTE_SRC = join(REPO, 'ponte-chat');
const PONTE_EXE = 'Regem Ponte do chat.exe';
if (!existsSync(join(PONTE_DIST, PONTE_EXE))) {
  erro(`regem-ponte-dist/${PONTE_EXE} ausente — rode "npm ci" em ponte-chat e "node ponte-chat/empacotar.mjs" (o build-release.ps1 faz os dois).`);
} else {
  ok(`${PONTE_EXE} presente`);
  const vPacote = JSON.parse(readFileSync(join(PONTE_SRC, 'package.json'), 'utf8')).version;
  const vDist = existsSync(join(PONTE_DIST, 'versao-da-ponte.txt')) ? readFileSync(join(PONTE_DIST, 'versao-da-ponte.txt'), 'utf8').trim() : '';
  if (vDist === vPacote) ok(`versão da ponte = ${vDist} (a do ponte-chat/package.json)`);
  else erro(`versão da ponte no pacote (${vDist || 'nenhuma'}) ≠ ponte-chat/package.json (${vPacote}) — empacote de novo.`);
  if (existsSync(join(PONTE_DIST, 'resources', 'default_app.asar'))) erro('o pacote da ponte ainda tem o default_app.asar do Electron — empacote de novo.');
  // O código: cada arquivo de ponte-chat/src e de assets igual no pacote, e nada a mais.
  const diferentes = [];
  for (const pasta of ['src', 'assets']) {
    const origem = join(PONTE_SRC, pasta);
    const destino = join(PONTE_DIST, 'resources', 'app', pasta);
    const nomesOrigem = existsSync(origem) ? readdirSync(origem).sort() : [];
    const nomesDestino = existsSync(destino) ? readdirSync(destino).sort() : [];
    for (const n of new Set([...nomesOrigem, ...nomesDestino])) {
      const a = join(origem, n);
      const b = join(destino, n);
      if (!existsSync(a) || !existsSync(b) || !readFileSync(a).equals(readFileSync(b))) diferentes.push(`${pasta}/${n}`);
    }
  }
  if (diferentes.length) erro(`o código da ponte no pacote difere de ponte-chat/ (${diferentes.slice(0, 5).join(', ')}${diferentes.length > 5 ? '…' : ''}) — empacote de novo.`);
  else ok('o código da ponte no pacote é o de ponte-chat/ desta árvore');
}
if (existsSync(ISS) && !/regem-ponte-dist/.test(readFileSync(ISS, 'utf8'))) erro('o regem-edge.iss não leva a regem-ponte-dist — o .exe sairia sem a ponte.');

// ── 8) O Postgres que vai no .exe: a linha da loja e da nuvem, na menor mais nova (10/12/2026) ─
// O .exe copia bundle/pgsql por cima dos executáveis da loja; o .zip não os troca. Outra versão PRINCIPAL não abre o
// banco da loja (o instalador começaria um vazio) e abaixo da mínima a loja fica sem as correções de segurança. A regra
// mora em pg-do-instalador.mjs (o teste dela: backend/src/modules/edge/pg-do-instalador.spec.ts).
secao('8) Postgres do instalador (bundle/pgsql)');
const PG_BIN = join(AQUI, 'bundle', 'pgsql', 'bin');
const versaoDe = (exe) => {
  const caminho = join(PG_BIN, exe);
  if (!existsSync(caminho)) return null;
  try {
    return execSync(`"${caminho}" --version`).toString().trim();
  } catch {
    return null;
  }
};
const pg = conferirPgDoInstalador({
  postgres: versaoDe('postgres.exe'),
  pgDump: versaoDe('pg_dump.exe'),
  pgRestore: versaoDe('pg_restore.exe'),
  temLib: existsSync(join(AQUI, 'bundle', 'pgsql', 'lib')),
  temShare: existsSync(join(AQUI, 'bundle', 'pgsql', 'share')),
});
for (const m of pg.ok) ok(m);
for (const m of pg.erros) erro(m);

// ── Veredito ─────────────────────────────────────────────────────────────────
console.log('');
if (falhas === 0) {
  console.log(`\x1b[42m\x1b[30m PREFLIGHT OK \x1b[0m ${avisos ? `(${avisos} aviso(s))` : ''} — pode compilar o regem-edge.iss no Inno / gerar o .zip.`);
  process.exit(0);
} else {
  console.log(`\x1b[41m\x1b[37m PREFLIGHT FALHOU: ${falhas} problema(s) \x1b[0m — NÃO gere o .exe/.zip até resolver acima.`);
  process.exit(1);
}
