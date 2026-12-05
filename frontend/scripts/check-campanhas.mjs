// CAMPANHAS (Marketing) e BANNERS do cardápio — auditoria de Promoções R1 (04/12/2026). Confere:
//   1) a regra pura do "Salvar" dos banners (`components/delivery/banners-salvar.ts`): com a leitura falhando, o salvar do
//      intervalo NÃO manda a lista (PROMO-R1-20); a lista só vai quando mudou e foi lida, com os ids lidos (PROMO-R1-21);
//   2) as regras do cadastro de campanha (`components/marketing/campanha-regras.ts`): os dias da Recuperação (R1-18), a
//      validade do cupom contada do dia da loja (R1-16), o horário com só um dos lados (R1-17, decisão do dono) — e os tetos
//      iguais aos do servidor (`backend/src/modules/campanha/regras-da-campanha.ts`);
//   3) as telas usam essas regras: a prévia que falha não vira público zero (R1-24), o 409 dos banners pede para recarregar.
// Uso: npm run check:campanhas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(raiz, 'src');
const ler = (...p) => readFileSync(join(src, ...p), 'utf8');

// ── transpila as regras (o `@/lib/hoje-na-loja` vira o arquivo transpilado ao lado) ──────────────────────────────────
const tmp = mkdtempSync(join(tmpdir(), 'check-campanhas-'));
const transpilar = (origem, destino, troca = (t) => t) =>
  writeFileSync(
    join(tmp, destino),
    troca(
      ts.transpileModule(readFileSync(origem, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
      }).outputText,
    ),
  );
transpilar(join(src, 'lib', 'hoje-na-loja.ts'), 'hoje-na-loja.mjs');
transpilar(join(src, 'components', 'marketing', 'campanha-regras.ts'), 'campanha-regras.mjs', (t) =>
  t.replace("'@/lib/hoje-na-loja'", "'./hoje-na-loja.mjs'"),
);
transpilar(join(src, 'components', 'delivery', 'banners-salvar.ts'), 'banners-salvar.mjs');
const regras = await import(pathToFileURL(join(tmp, 'campanha-regras.mjs')).href);
const banners = await import(pathToFileURL(join(tmp, 'banners-salvar.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

// ── 1) o "Salvar" dos banners ──────────────────────────────────────────────────────────────────────────────────────
{
  const { planoDoSalvarDosBanners, idsDosBanners, comImagem, RECUSA_SEM_LEITURA } = banners;
  const A = { id: '11111111-1111-4111-8111-111111111111', imagemRef: 'a.png', titulo: 'A' };
  const B = { id: '22222222-2222-4222-8222-222222222222', imagemRef: 'b.png', titulo: 'B' };

  // PROMO-R1-20: a leitura falhou (lista vazia na tela) e o gestor mudou só o intervalo — a lista NÃO vai.
  assert.deepEqual(
    planoDoSalvarDosBanners({ lista: [], lidos: [], listaLida: false, intervalo: 6, intervaloLido: 4 }),
    { lista: false, intervalo: true, recusa: null },
    'R1-20: com a leitura falhando, o salvar do intervalo mandaria a lista vazia (apagando os banners)',
  );
  // O espaço vazio de um "＋ Banner" sem imagem não conta como mudança da lista.
  assert.deepEqual(
    planoDoSalvarDosBanners({ lista: [{ imagemRef: '', titulo: '' }], lidos: [], listaLida: false, intervalo: 4, intervaloLido: 4 }),
    { lista: false, intervalo: false, recusa: null },
  );
  // Lista não lida e mudada: recusa (não grava uma lista que ninguém leu).
  assert.deepEqual(
    planoDoSalvarDosBanners({ lista: [A], lidos: [], listaLida: false, intervalo: 4, intervaloLido: 4 }),
    { lista: true, intervalo: false, recusa: RECUSA_SEM_LEITURA },
  );
  assert.match(RECUSA_SEM_LEITURA, /Tentar de novo/);
  // Lida: só o que mudou.
  assert.deepEqual(
    planoDoSalvarDosBanners({ lista: [A, B], lidos: [A, B], listaLida: true, intervalo: 4, intervaloLido: 4 }),
    { lista: false, intervalo: false, recusa: null },
  );
  assert.deepEqual(
    planoDoSalvarDosBanners({ lista: [A, B], lidos: [A, B], listaLida: true, intervalo: 5, intervaloLido: 4 }),
    { lista: false, intervalo: true, recusa: null },
    'R1-20: só o intervalo mudou — a lista não deve ir junto',
  );
  assert.deepEqual(
    planoDoSalvarDosBanners({ lista: [B, A], lidos: [A, B], listaLida: true, intervalo: 4, intervaloLido: 4 }),
    { lista: true, intervalo: false, recusa: null },
    'a ordem trocada é mudança da lista',
  );
  assert.deepEqual(
    planoDoSalvarDosBanners({ lista: [{ ...A, titulo: 'A editado' }, B], lidos: [A, B], listaLida: true, intervalo: 5, intervaloLido: 4 }),
    { lista: true, intervalo: true, recusa: null },
  );
  // Os ids lidos (a versão que o servidor confere, PROMO-R1-21) e a lista gravada.
  assert.deepEqual(idsDosBanners([A, B, { imagemRef: 'novo.png' }, null, { id: '' }]), [A.id, B.id]);
  assert.deepEqual(idsDosBanners(undefined), []);
  assert.deepEqual(comImagem([A, { imagemRef: '' }, { titulo: 'sem imagem' }, B]), [A, B]);
}

// ── 2) o cadastro de campanha ──────────────────────────────────────────────────────────────────────────────────────
{
  const {
    erroDosDiasDeRecuperacao,
    erroDaValidadeDoCupom,
    validadeDoCupomNaLoja,
    erroDoHorarioDaCampanha,
    faixaPassaDaMeiaNoite,
    RECUPERACAO_MAX_DIAS,
    CUPOM_MAX_DIAS,
  } = regras;

  // PROMO-R1-18: os dias da Recuperação — inteiro de 1 a 3650.
  for (const ok of ['1', '45', ' 7 ', String(RECUPERACAO_MAX_DIAS)]) assert.equal(erroDosDiasDeRecuperacao(ok), null, `dias "${ok}" deveria valer`);
  for (const ruim of ['-1', '0', '', '1.5', '1,5', 'abc', String(RECUPERACAO_MAX_DIAS + 1)])
    assert.match(String(erroDosDiasDeRecuperacao(ruim)), /número inteiro de dias, de 1 a 3650/, `dias "${ruim}" deveria ser recusado (R1-18)`);

  // PROMO-R1-16: a validade do cupom — inteiro de 1 a 365, contada do dia DA LOJA.
  for (const ok of ['1', '7', String(CUPOM_MAX_DIAS)]) assert.equal(erroDaValidadeDoCupom(ok), null);
  for (const ruim of ['0', '-1', '', '1.5', String(CUPOM_MAX_DIAS + 1)])
    assert.match(String(erroDaValidadeDoCupom(ruim)), /de 1 a 365/, `validade "${ruim}" deveria ser recusada`);
  // 04/12 às 22h em São Paulo = 05/12 01h em UTC: o cupom de 1 dia vale até 05/12 (não 06/12).
  const noite = new Date('2026-12-05T01:00:00Z');
  assert.equal(validadeDoCupomNaLoja(1, noite), '05/12/2026', 'R1-16: o cupom criado à noite ganhava um dia (contado do dia UTC)');
  assert.equal(validadeDoCupomNaLoja(7, noite), '11/12/2026');
  assert.equal(validadeDoCupomNaLoja(1, new Date('2026-12-04T13:00:00Z')), '05/12/2026');
  assert.equal(validadeDoCupomNaLoja(1, new Date('2027-01-01T02:30:00Z')), '01/01/2027', 'virada do ano: 31/12 às 23h30 + 1 dia');

  // PROMO-R1-17 (decisão do dono): só um dos horários = recusa apontando o campo; os dois vazios = o dia todo.
  assert.equal(erroDoHorarioDaCampanha('', ''), null);
  assert.equal(erroDoHorarioDaCampanha('22:00', '02:00'), null);
  assert.equal(erroDoHorarioDaCampanha('22:00', '')?.campo, 'fim');
  assert.equal(erroDoHorarioDaCampanha('', '02:00')?.campo, 'inicio');
  assert.match(erroDoHorarioDaCampanha('22:00', '').texto, /dia todo/);
  assert.equal(faixaPassaDaMeiaNoite('22:00', '02:00'), true);
  assert.equal(faixaPassaDaMeiaNoite('10:00', '14:00'), false);
  assert.equal(faixaPassaDaMeiaNoite('22:00', ''), false);

  // Os tetos da tela = os do servidor.
  const servidor = readFileSync(join(raiz, '..', 'backend', 'src', 'modules', 'campanha', 'regras-da-campanha.ts'), 'utf8');
  const teto = (nome) => Number((servidor.match(new RegExp(`export const ${nome} = (\\d+)`)) ?? [])[1]);
  assert.equal(teto('RECUPERACAO_MAX_DIAS'), RECUPERACAO_MAX_DIAS, 'o teto dos dias da Recuperação difere do servidor');
  assert.equal(teto('CUPOM_MAX_DIAS'), CUPOM_MAX_DIAS, 'o teto da validade do cupom difere do servidor');
}

// ── 3) as telas usam ───────────────────────────────────────────────────────────────────────────────────────────────
// (assert.ok, não assert.match: a falha diz o motivo sem despejar o arquivo inteiro)
const tem = (texto, re, msg = String(re)) => assert.ok(re.test(texto), msg);
const naoTem = (texto, re, msg = String(re)) => assert.ok(!re.test(texto), msg);
{
  const marketing = ler('app', 'marketing', 'page.tsx');
  tem(marketing, /from '@\/components\/marketing\/campanha-regras'/, 'Marketing: não usa as regras da campanha');
  naoTem(marketing, /\.catch\(\(\) => vivo && setPrevia\(0\)\)/, 'R1-24: a prévia que falha volta a virar público zero');
  tem(marketing, /setErroPrevia\(/, 'R1-24: a falha da prévia não é guardada');
  tem(marketing, /setTentativaPrevia\(/, 'R1-24: falta o "Tentar de novo" da prévia');
  tem(marketing, /disabled=\{[^}]*!!erroPrevia[^}]*!!erroRecDias[^}]*!!erroHorario[^}]*!!erroCupomDuracao/, '"Criar campanha" não espera a prévia e os campos');
  tem(marketing, /recuperacaoDias: seg === 'recuperacao' \? Number\(recDias\)/, 'a criação não manda os dias como número');
  for (const id of ['erro-rec-dias', 'erro-horario-campanha', 'cupom-validade-ate'])
    tem(marketing, new RegExp(`id="${id}"`), `Marketing: falta o aviso #${id} ligado ao campo`);

  // O diálogo "Nova campanha" de Delivery › Clientes tinha a mesma falha virando zero (V40: o padrão em todos os chamadores).
  const clientes = ler('app', 'clientes', 'page.tsx');
  naoTem(clientes, /if \(minha === campLeitura\.current\) setCampPrevia\(0\)/, 'R1-24 (Clientes): a prévia que falha volta a virar público zero');
  tem(clientes, /setCampErroPrevia\(/, 'R1-24 (Clientes): a falha da prévia não é guardada');
  tem(clientes, /onClick=\{\(\) => void previaDaCampanha\(campHabitual\)\}>\s*Tentar de novo/, 'R1-24 (Clientes): falta o "Tentar de novo"');
  tem(clientes, /disabled=\{campEnviando \|\| !campPrevia \|\| !!campErroPrevia\}/, 'R1-24 (Clientes): "Enviar" não espera a prévia');

  const painel = ler('components', 'delivery', 'config-panel.tsx');
  tem(painel, /from '@\/components\/delivery\/banners-salvar'/, 'Banners: não usa a regra do salvar');
  tem(painel, /api\.setCardapioBanners\(comImagem\(lista\), idsDosBanners\(banners\)\)/, 'R1-21: o salvar não manda os ids lidos');
  tem(painel, /'BANNERS_MUDARAM'/, 'R1-21: o 409 dos banners não pede para recarregar');
  tem(painel, /Recarregar os banners/);
  naoTem(painel, /api\.cardapioBanners\(\)[^;]*\.catch\(\(\) => \{\}\)/, 'R1-20: a falha da leitura dos banners é engolida');

  const api = ler('lib', 'api.ts');
  tem(api, /setCardapioBanners: \(banners: unknown\[\], lidos: string\[\]\) =>\s*req\('\/cardapio\/banners', \{ method: 'PUT', body: JSON\.stringify\(\{ banners, lidos \}\) \}\)/, 'a API não manda os ids lidos');
}

console.log('check:campanhas ok — banners (R1-20, R1-21), campanha (R1-16, R1-17, R1-18) e as telas (R1-24).');
