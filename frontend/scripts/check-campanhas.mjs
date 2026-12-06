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
transpilar(join(src, 'lib', 'ajustes-depois-de-salvar.ts'), 'ajustes-depois-de-salvar.mjs');
const regras = await import(pathToFileURL(join(tmp, 'campanha-regras.mjs')).href);
const banners = await import(pathToFileURL(join(tmp, 'banners-salvar.mjs')).href);
const depoisDeSalvar = await import(pathToFileURL(join(tmp, 'ajustes-depois-de-salvar.mjs')).href);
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

// ── 2b) auditoria de Promoções R1b (06/12/2026, frente E) ─────────────────────────────────────────────────────────────
{
  const { codigoAoEscolherModelo, avisoDoCupom, paginaDaResposta, juntarPaginas } = regras;
  // PROMO-R1-32: o código gerado pela tela vira outro ao trocar de modelo; o digitado fica; o vazio ganha um.
  const novo = () => 'PROMO2222';
  assert.deepEqual(codigoAoEscolherModelo('', null, novo), { codigo: 'PROMO2222', gerado: 'PROMO2222' });
  assert.deepEqual(codigoAoEscolherModelo('PROMO1111', 'PROMO1111', novo), { codigo: 'PROMO2222', gerado: 'PROMO2222' }, 'R1-32: o código gerado da campanha anterior ficava');
  assert.deepEqual(codigoAoEscolherModelo('NATAL10', null, novo), { codigo: 'NATAL10', gerado: null }, 'o código digitado pela pessoa não muda');
  assert.match(regras.codigoDeCupomNovo(() => 0), /^PROMO\d{4}$/);

  // PROMO-R1-32/54: o aviso do cupom — a recusa trava o "Criar" e mostra cada diferença; criar e usar não travam.
  assert.equal(avisoDoCupom(null), null);
  assert.equal(avisoDoCupom({ acao: 'nenhum', cupom: null, recusa: null }), null);
  assert.equal(avisoDoCupom({ acao: 'criar', cupom: { codigo: 'X', descricao: '10% de desconto, vale até 09/12/2026' }, recusa: null }).bloqueia, false);
  assert.match(avisoDoCupom({ acao: 'usar', cupom: { codigo: 'X', descricao: 'frete grátis' }, recusa: null }).texto, /já existe/);
  const recusa = avisoDoCupom({
    acao: 'recusar',
    cupom: { codigo: 'BEMVINDO', descricao: 'frete grátis' },
    recusa: { status: 409, code: 'CUPOM_DIFERENTE', message: 'O código BEMVINDO já é de um cupom com outros dados', divergencias: [{ campo: 'tipo', gravado: 'frete grátis', pedido: '10% de desconto' }] },
  });
  assert.equal(recusa.bloqueia, true, 'R1-32: a divergência do cupom não trava o "Criar"');
  assert.deepEqual(recusa.diferencas, ['Tipo: o cupom tem frete grátis; a campanha pede 10% de desconto']);

  // PROMO-R1-55/56/40: a página da resposta — o formato novo, o array antigo e o fora do formato (= falha, não lista vazia).
  assert.deepEqual(paginaDaResposta({ itens: [{ id: 'a' }], total: 52, proxima: 'p', situacoes: { todas: 52, enviando: 1 } }), {
    itens: [{ id: 'a' }],
    total: 52,
    proxima: 'p',
    situacoes: { todas: 52, enviando: 1 },
    naLista: null,
  });
  assert.equal(paginaDaResposta({ itens: [], total: 0, naLista: 501 }).naLista, 501);
  assert.deepEqual(paginaDaResposta([{ id: 'a' }]), { itens: [{ id: 'a' }], total: 1, proxima: null, situacoes: null, naLista: null });
  for (const torta of [null, undefined, {}, { itens: 'x', total: 1 }, { itens: [], total: -1 }, 'erro'])
    assert.equal(paginaDaResposta(torta), null, `fora do formato deveria ser falha: ${JSON.stringify(torta)}`);
  assert.deepEqual(juntarPaginas([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }], (x) => x.id), [{ id: 'a' }, { id: 'b' }, { id: 'c' }]);

  // PROMO-R1-48: o que a pessoa mudou enquanto o salvar estava no caminho fica; o resto vem do servidor.
  const { valoresDepoisDeSalvar } = depoisDeSalvar;
  const enviados = { aniversarioAtivo: true, cashbackAtivo: false, maxPorDia: '50' };
  const agora = { aniversarioAtivo: true, cashbackAtivo: true, maxPorDia: '50' };
  const gravados = { aniversarioAtivo: true, cashbackAtivo: false, maxPorDia: '40' };
  assert.deepEqual(
    valoresDepoisDeSalvar(enviados, agora, gravados),
    { aniversarioAtivo: true, cashbackAtivo: true, maxPorDia: '40' },
    'R1-48: a resposta do salvar desligava o cashback que a pessoa ligou no meio',
  );
  assert.deepEqual(valoresDepoisDeSalvar(enviados, enviados, gravados), gravados);

  // Os tetos das listas = os do servidor.
  const servidor = readFileSync(join(raiz, '..', 'backend', 'src', 'modules', 'campanha', 'regras-da-campanha.ts'), 'utf8');
  const saida = readFileSync(join(src, 'components', 'marketing', 'lista-de-saida.tsx'), 'utf8');
  assert.equal(
    Number((saida.match(/const BUSCA_MAX = (\d+)/) ?? [])[1]),
    Number((servidor.match(/export const BUSCA_MAX_DA_SAIDA = (\d+)/) ?? [])[1]),
    'o teto da busca da lista de SAIR difere do servidor',
  );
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

  // ── R1b (frente E) ──
  // PROMO-R1-31: o modelo Aniversário abre com os aniversariantes; o recorte aparece ao lado do "Criar".
  tem(marketing, /k: 'aniversario', t: 'Aniversário', seg: 'aniversario_semana'/, 'R1-31: o modelo Aniversário não abre com os aniversariantes');
  tem(marketing, /data-recorte/, 'R1-31: falta o recorte ao lado do "Criar campanha"');
  // PROMO-R1-32/54: "Nova campanha" do começo, código novo por modelo, o cupom conferido antes de criar.
  const resetar = (marketing.match(/function resetar\(\) \{([\s\S]*?)\n {2}\}/) ?? [])[1] ?? '';
  for (const passo of ["setCupomCodigo('')", 'setCupomGerado(null)', 'setCriarCupom(true)', "setCupomValor('10')", "setCupomDuracao('7')", "setRecDias('45')", "setClubePremioId('')", "setTemplateNome('')"])
    assert.ok(resetar.includes(passo), `R1-32: o resetar não faz ${passo}`);
  tem(marketing, /onClick=\{\(\) => \(novo \? setNovo\(false\) : abrirNova\(\)\)\}/, 'R1-32: "Nova campanha" não abre do começo');
  naoTem(marketing, /if \(t\.cupom && !cupomCodigo\)/, 'R1-32: o código da campanha anterior volta a ficar');
  tem(marketing, /api\s*\.crmCampanhaCupom\(\{/, 'R1-32/54: a tela não confere o cupom antes de criar');
  tem(marketing, /disabled=\{[^}]*cupomPendente/, 'R1-32/54: "Criar campanha" não espera a conferência do cupom');
  // PROMO-R1-36: a chave da criação, guardada até a resposta.
  tem(marketing, /chaveDaIntencao\(armazem, INTENCAO_DA_CAMPANHA/, 'R1-36: a criação não manda a chave');
  tem(marketing, /api\.crmCampanhaCriar\(\{ \.\.\.corpo, chave \}\)/, 'R1-36: a chave não vai no corpo');
  tem(marketing, /if \(respostaDecidiu\(e\)\) liberarIntencao/, 'R1-36: a intenção é liberada em qualquer erro');
  // PROMO-R1-55/56/40: as listas nos componentes em páginas, com erro próprio.
  tem(marketing, /<HistoricoDeCampanhas /, 'R1-55: a página não usa o histórico em páginas');
  tem(marketing, /<ListaDeSaida \/>/, 'R1-56: a página não usa a lista de SAIR em páginas');
  naoTem(marketing, /setOptoutLista\(\[\]\)/, 'R1-40: a falha da lista de SAIR volta a virar lista vazia');
  const historico = ler('components', 'marketing', 'historico-de-campanhas.tsx');
  tem(historico, /'Em envio'/, 'R1-55: falta o filtro "Em envio"');
  tem(historico, /situacao: sit, limite: PAGINA/, 'R1-55: a situação não vai ao servidor');
  tem(historico, /Tentar de novo/, 'R1-40: o histórico sem "Tentar de novo"');
  tem(historico, /Carregar mais/, 'R1-55: o histórico sem "Carregar mais"');
  naoTem(historico, /catch \{\s*\/\* ignore \*\/\s*\}/, 'R1-40: o histórico engole a falha');
  const saida = ler('components', 'marketing', 'lista-de-saida.tsx');
  tem(saida, /htmlFor="busca-lista-de-saida"/, 'R1-56: a busca da lista de SAIR sem rótulo');
  tem(saida, /api\.crmOptoutLista\(\{ busca: b \|\| null, limite: PAGINA \}\)/, 'R1-56: a busca não vai ao servidor');
  tem(saida, /Tentar de novo/, 'R1-40: a lista de SAIR sem "Tentar de novo"');
  tem(saida, /Carregar mais/, 'R1-56: a lista de SAIR sem "Carregar mais"');
  // PROMO-R1-48: o salvar das Automáticas preserva o que mudou no meio.
  const automaticas = ler('components', 'marketing', 'automaticas.tsx');
  tem(automaticas, /setValores\(\(agora\) => valoresDepoisDeSalvar\(enviados, agora, paraValores\(novo\)\)\)/, 'R1-48: o salvar troca todos os campos pela resposta');
  naoTem(automaticas, /aplicar\(await api\.salvarMarketingAutomaticas/, 'R1-48: o salvar troca todos os campos pela resposta');
  // Os outros chamadores (V40): Clientes cria com a chave e lê o histórico em páginas.
  tem(clientes, /api\.crmCampanhaCriar\(\{ \.\.\.corpo, chave \}\)/, 'R1-36 (Clientes): a criação não manda a chave');
  tem(clientes, /paginaDaResposta<any>\(await api\.crmCampanhas\(/, 'R1-55 (Clientes): o histórico não lê o formato em páginas');
  tem(api, /crmCampanhaCupom: \(/, 'a API não tem a conferência do cupom');
  tem(api, /req\(`\/campanhas\/cupom\?\$\{q\.toString\(\)\}`\)/);
}

console.log('check:campanhas ok — banners (R1-20, R1-21), campanha (R1-16, R1-17, R1-18), as telas (R1-24) e a R1b (R1-31, 32, 36, 40, 48, 54, 55, 56).');
