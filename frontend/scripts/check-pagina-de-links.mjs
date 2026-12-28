// Confere a página de links da loja (a da bio do Instagram, `/l/<codigo>`; protótipo `mockups/regem-pagina-de-links.html`):
//   1) a linha do horário (`situacaoDaLoja`) em cada situação que o cardápio público devolve;
//   2) o texto das vagas pelas funções abertas;
//   3) o endereço próprio da loja (`next.config.mjs`): só a raiz abre a página, os arquivos dela passam e o resto do app não
//      existe ali; nos outros endereços nada muda; e a política da página;
//   4) cada endereço tem a sua página, e todo link do cadastro é https.
// Uso: npm run check:pagina-de-links
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const { pathToRegexp } = createRequire(import.meta.url)('next/dist/compiled/path-to-regexp');
const tmp = mkdtempSync(join(tmpdir(), 'check-pagina-de-links-'));
const js = ts.transpileModule(readFileSync(join(raiz, 'src', 'lib', 'pagina-de-links.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
assert.ok(!/^\s*import /m.test(js), 'a função tem de continuar pura (sem import)');
writeFileSync(join(tmp, 'pagina.mjs'), js);
const { situacaoDaLoja, textoDasVagas, paginaDeLinks } = await import(pathToFileURL(join(tmp, 'pagina.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

// 1) O cardápio público, com os campos como `situacaoComPausa` os devolve (cardapio.service.ts).
const FECHADA = { entrega: false, retirada: false, local: false };
const cardapio = (extra = {}) => ({
  abertoPorTipo: FECHADA,
  fechaAs: { entrega: null, retirada: null },
  proximaAbertura: { entrega: '19:00', retirada: '19:00' },
  pausa: null,
  diasEspeciais: { hoje: null },
  tipos: { delivery: true, retirada: true, local: true },
  ...extra,
});
const casos = [
  ['aberta com entrega', { abertoPorTipo: { entrega: true, retirada: true }, fechaAs: { entrega: '00:30', retirada: '02:30' } }, 'Aberto agora, entrega até 00h30', true],
  ['aberta o dia inteiro', { abertoPorTipo: { entrega: true, retirada: true } }, 'Aberto agora', true],
  ['fecha à meia-noite', { abertoPorTipo: { entrega: true }, fechaAs: { entrega: '00:00' } }, 'Aberto agora, entrega até meia-noite', true],
  ['a entrega acabou, a retirada segue', { abertoPorTipo: { entrega: false, retirada: true }, fechaAs: { entrega: null, retirada: '02:30' }, proximaAbertura: { entrega: '19:00', retirada: null } }, 'Retirada na loja até 02h30', true],
  ['fechada, abre hoje', {}, 'Abre hoje às 19h', false],
  ['abre hoje à uma', { proximaAbertura: { entrega: '01:00', retirada: null } }, 'Abre hoje à 1h', false],
  ['abre em outro dia', { proximaAbertura: { entrega: 'ter 18:30', retirada: 'ter 19:00' } }, 'Abre terça às 18h30', false],
  ['sábado, com o acento', { proximaAbertura: { entrega: 'sáb 19:00', retirada: null } }, 'Abre sábado às 19h', false],
  ['dia fechado (31/12)', { proximaAbertura: { entrega: 'sex 19:00', retirada: 'sex 19:00' }, diasEspeciais: { hoje: { nome: 'Ano Novo' } } }, 'Hoje não abrimos, voltamos sexta às 19h', false],
  ['volta daqui a mais de uma semana', { proximaAbertura: { entrega: '15/01 19:00', retirada: '15/01 19:00' }, diasEspeciais: { hoje: { nome: 'Férias' } } }, 'Hoje não abrimos, voltamos em 15/01 às 19h', false],
  ['só a entrega fechada hoje', { proximaAbertura: { entrega: 'sex 19:00', retirada: '19:00' }, diasEspeciais: { hoje: { nome: 'x' } } }, 'Hoje só retirada, abre às 19h', false],
  ['pausada', { pausa: { volta: { hora: '21:40', amanha: false } }, proximaAbertura: { entrega: '21:40', retirada: '21:40' } }, 'Pedidos pausados, voltamos às 21h40', false],
  ['pausada até depois da meia-noite', { pausa: { volta: { hora: '00:30', amanha: true } }, proximaAbertura: { entrega: 'amanhã 00:30', retirada: 'amanhã 00:30' } }, 'Pedidos pausados, voltamos amanhã às 00h30', false],
  ['fechada à mão', { proximaAbertura: { entrega: null, retirada: null } }, 'Loja fechada agora', false],
  ['loja só de retirada', { tipos: { delivery: false, retirada: true }, abertoPorTipo: { entrega: true, retirada: false }, proximaAbertura: { entrega: null, retirada: 'qua 19:00' } }, 'Abre quarta às 19h', false],
];
for (const [nome, extra, texto, aberta] of casos) assert.deepEqual(situacaoDaLoja(cardapio(extra)), { texto, aberta }, nome);
for (const nada of [null, undefined, {}]) assert.equal(situacaoDaLoja(nada), null, 'sem a leitura, a página fica com a frase fixa');

// 2) As vagas.
const vagas = (...nomes) => textoDasVagas({ pagina: { funcoes: nomes.map((nome) => ({ nome })) } });
assert.equal(vagas('Chapeiro(a)', 'Auxiliar de cozinha', 'Atendimento', 'Gerência', 'Motoboy', 'SAC'), 'Chapeiro(a), auxiliar de cozinha, atendimento e mais 3 funções');
assert.equal(vagas('Chapeiro(a)', 'SAC', 'Atendimento', 'Gerência'), 'Chapeiro(a), SAC, atendimento e mais 1 função');
assert.equal(vagas('Chapeiro(a)', 'Atendimento'), 'Chapeiro(a) e atendimento');
assert.equal(vagas('Atendimento'), 'Atendimento');
for (const nada of [vagas(), textoDasVagas(null), textoDasVagas({ pagina: null })]) assert.equal(nada, 'Deixe sua ficha com a gente');

// 3) O endereço da loja, como o Next resolve: primeiro os redirecionamentos, depois a troca do caminho.
const { default: config, DOMINIOS_DE_LINKS } = await import(pathToFileURL(join(raiz, 'next.config.mjs')).href);
const [idas, trocas, cabecalhos] = [await config.redirects(), (await config.rewrites()).beforeFiles, await config.headers()];
const vale = (r, caminho, host) => pathToRegexp(r.source, [], {}).test(caminho) && (r.has ?? []).every((h) => h.type === 'host' && new RegExp(`^${h.value}$`).test(host));
const abrir = (caminho, host) => {
  const ida = idas.find((r) => vale(r, caminho, host));
  if (ida) return `vai a ${ida.destination}`;
  return trocas.find((r) => vale(r, caminho, host))?.destination ?? caminho;
};
assert.ok(DOMINIOS_DE_LINKS.length >= 1);
for (const { dominio, codigo } of DOMINIOS_DE_LINKS) {
  const p = paginaDeLinks(codigo);
  assert.ok(p, `${dominio}: existe a página "${codigo}"`);
  assert.equal(p.endereco, `https://${dominio}`, `${codigo}: o endereço do cadastro é o do domínio`);
  assert.equal(abrir('/', dominio), `/l/${codigo}`, `${dominio}: a raiz abre a página`);
  for (const passa of ['/_next/static/media/pao.123.webp', '/_next/static/chunks/a.js', '/robots.txt']) assert.equal(abrir(passa, dominio), passa, `${dominio}${passa}`);
  for (const fora of ['/entrar', '/painel', '/c/abc', '/v/abc', `/l/${codigo}`, '/kds', '/api/x', '/robots.txt/x']) assert.equal(abrir(fora, dominio), 'vai a /', `${dominio}${fora}: o app não abre no endereço da loja`);
  for (const outro of ['app.dmsregem.com', 'regem.local', 'localhost']) for (const c of ['/', '/entrar', `/l/${codigo}`]) assert.equal(abrir(c, outro), c, `${outro}${c}: nada muda`);

  const h = new Map(cabecalhos.filter((r) => vale(r, '/', dominio)).flatMap((r) => r.headers.map((x) => [x.key, x.value])));
  const politica = h.get('Content-Security-Policy');
  for (const regra of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'none'"]) assert.ok(politica.includes(regra), `${dominio}: ${regra}`);
  assert.equal(h.get('Strict-Transport-Security'), 'max-age=31536000', `${dominio}: HTTPS sempre, sem valer para os outros endereços da loja`);

  // 4) Os links do cadastro.
  for (const campo of ['endereco', 'ifood', 'noventaENove', 'mapa', 'avaliar', 'site']) assert.equal(new URL(p[campo]).protocol, 'https:', `${codigo}.${campo}`);
  assert.match(p.whatsapp, /^55\d{10,11}$/, `${codigo}: o WhatsApp com o 55 e o DDD`);
}
assert.equal(paginaDeLinks('zz'), null, 'código que não existe não abre página');

console.log(`check:pagina-de-links ok — ${casos.length} situações do horário, as vagas e ${DOMINIOS_DE_LINKS.length} endereço(s): ${DOMINIOS_DE_LINKS.map((d) => d.dominio).join(', ')}`);
