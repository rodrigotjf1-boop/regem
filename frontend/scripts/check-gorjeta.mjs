// Confere a gorjeta do mês (`src/lib/gorjeta.ts`, `api-gorjeta.ts`, as telas de `src/components/gorjeta/` e a "Minha gorjeta" de Meu ponto;
// protótipo `regem-prazos-das-pessoas`, mig 636): as listas da tela contra as da porta (V74), cada resposta gravada do serviço contra o tipo
// que a tela lê (ERR-1919), cada chamada do cliente contra a rota e o DTO dela (V100, V158), os pontos digitados, os códigos de recusa, os
// caminhos de menu dos textos (V65), e o que não pode existir: a soma das partes diferente do total, valor na resposta de quem não vê valores,
// o nome de outra pessoa na "Minha gorjeta" e PIN em campo de senha (V54).
// Uso: npm run check:gorjeta
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsCaminhos, conferirOsTextos, dtosDe, front, ler, listaDe, modulos, ordenada, osModulos,
  respostasGravadas, rotasDe, semNbsp, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'prazos-pessoas');
const daGorjeta = join(porta, 'gorjeta');
const { abrir, fim } = osModulos('gorjeta', 'api-gorjeta', 'api-prazos-pessoas', 'prazos-pessoas');

try {
  const lib = join(front, 'lib', 'gorjeta.ts');
  const g = await abrir('gorjeta');
  const { apiGorjeta } = await abrir('api-gorjeta');
  const R = respostasGravadas('gorjeta-respostas.json');
  const dto = join(porta, 'dto', 'gorjeta.dto.ts');
  const DTOS = dtosDe(dto);
  // A base dos toques (versão e chave) mora na porta dos prazos: a classe que herda dela ganha os dois campos.
  const { DoToque } = dtosDe(join(porta, 'dto', 'prazos-pessoas.dto.ts'));
  assert.deepEqual(DoToque, { versao: true, pedido: true });
  const COM_O_TOQUE = Object.fromEntries(['ConferiDto', 'FecharDto', 'MandarPlanilhaDto', 'ConfirmarRegraDto'].map((classe) => [classe, DoToque]));

  // ── V74: as listas da tela são as da porta ──
  const regras = join(daGorjeta, 'regras-da-gorjeta.ts');
  assert.deepEqual(ordenada(g.FORMAS.map((x) => x.v)), ordenada([...listaDe(join(daGorjeta, 'conta-da-gorjeta.ts'), 'FORMAS_DE_DIVIDIR'), 'nenhuma']), 'as formas de dividir');
  assert.deepEqual(g.ORIGENS.map((x) => x.v), listaDe(regras, 'ORIGENS_DA_REGRA'), 'de onde vem a regra');
  assert.deepEqual(ordenada(uniaoDe(lib, 'OrigemDaRegra')), ordenada(listaDe(regras, 'ORIGENS_DA_REGRA')), 'o tipo de onde vem a regra');
  const [, min, max] = /PONTOS = \{ min: (\d+), max: (\d+) \}/.exec(ler(regras)) ?? [];
  assert.deepEqual(g.PONTOS, { min: Number(min), max: Number(max) }, 'os pontos que cabem');
  assert.deepEqual(ordenada(uniaoDe(lib, 'SituacaoDaLoja')), ordenada(uniaoDe(join(daGorjeta, 'gorjeta-na-tela.ts'), 'SituacaoDaLoja')), 'as situações da loja no mês');
  assert.deepEqual(listaDe(dto, 'ASSUNTOS_DA_GORJETA'), ['regra', 'folha'], 'os assuntos da pergunta à contabilidade (`QualPergunta`)');

  // ── Os pontos digitados: um número inteiro da faixa, em branco, ou o que não serve ──
  for (const [escrito, lido] of [['', null], ['  ', null], ['8', 8], [' 10 ', 10], ['100', 100], ['0', undefined], ['101', undefined], ['8,5', undefined], ['-3', undefined], ['dez', undefined], ['1e2', undefined]])
    assert.equal(g.pontosEscritos(escrito), lido, `pontos "${escrito}"`);
  for (const { funcoes } of [R.regra, R['regra · primeira vez']])
    assert.deepEqual(g.funcoesDoFormulario(funcoes).map((f) => ({ ...f, pontos: g.pontosEscritos(f.pontos) })), funcoes.map(({ id, entra, pontos }) => ({ id, entra, pontos })), 'aberta e gravada sem mudar, vai a mesma');

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^mês( ·|$)/, 'GorjetaNaTela'],
      [/^regra · (confirmada|com 20%)$/, 'RegraGravada'],
      [/^regra( ·|$)/, 'RegraNaTela'],
      [/^recado .* mandado$/, 'PerguntaMandada'],
      [/^recado /, 'RecadoDaGorjeta'],
      [/^(conferiu|reabriu|fechou|folha)( ·|$)/, 'GorjetaGravada'],
      [/^mandou( |$)/, 'PlanilhaMandada'],
      [/^minha( ·|$)/, 'MinhaGorjeta'],
    ],
    comparador(lib),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  /** O 409 traz o estado de agora, no mesmo formato da leitura. */
  for (const [nome, campo, tipo] of [['recusa · mês mudou', 'pagina', 'GorjetaNaTela'], ['recusa · já fechado', 'pagina', 'GorjetaNaTela'], ['recusa · regra mudou', 'regra', 'RegraNaTela']]) {
    assert.deepEqual([R[nome].status, Object.keys(R[nome].corpo.details)], [409, [campo]], `${nome}: o que vem junto`);
    conferir(nome, R[nome].corpo.details[campo], tipo);
  }
  assert.deepEqual([R['recusa · PIN errado'].status, R['recusa · PIN errado'].corpo.details], [403, { restam: 4 }], 'o PIN errado diz quantas tentativas restam');

  // ── A soma das partes é sempre o que se divide, e o que entrou é a soma das formas ──
  const soma = (linhas) => linhas.reduce((s, l) => s + l.centavos, 0);
  /** Todas as páginas: as leituras e as que voltam de uma gravação ou de uma recusa. */
  const paginas = Object.entries(R).flatMap(([nome, r]) => [r, r.pagina, r.corpo?.details?.pagina].filter((x) => x?.lojas).map((p) => [nome, p]));
  let divididas = 0;
  for (const [nome, { loja, comValores }] of paginas) {
    if (loja?.entrou) assert.equal(soma(loja.entrou.formas), loja.entrou.total.centavos, `${nome}: as formas somam o total`);
    const linhas = loja?.divisao?.linhas ?? [];
    if (!linhas.length || linhas.some((l) => l.centavos === null)) continue;
    assert.ok(comValores, `${nome}: com a parte de cada um, só para quem vê valores`);
    if (!loja.entrou) continue;
    assert.equal(soma(linhas), loja.entrou.dividir.centavos, `${nome}: a soma das partes`);
    // O que fica na loja chega com o sinal de menos, como a tela mostra.
    assert.equal(loja.entrou.total.centavos + (loja.entrou.fica?.centavos ?? 0), loja.entrou.dividir.centavos, `${nome}: o que se divide e o que fica`);
    divididas++;
  }
  assert.ok(divididas >= 12, `achei as divisões prontas (${divididas})`);

  // ── Quem não vê valores não recebe nenhum: nem o valor, nem o que depende dele ──
  const semValores = paginas.filter(([, p]) => !p.comValores);
  assert.ok(semValores.length >= 6, 'achei as respostas da gerência');
  for (const [nome, p] of semValores) {
    assert.doesNotMatch(semNbsp(JSON.stringify(p)), /R\$|"centavos":\d/, `${nome}: nenhum valor`);
    assert.deepEqual([p.ehPresidente, p.loja?.entrou ?? null, p.loja?.fechar ?? null, p.loja?.versao ?? null], [false, null, null, null], `${nome}: só do presidente`);
  }
  for (const [nome, p] of paginas.filter(([, x]) => !x.ehPresidente)) {
    assert.deepEqual([p.comRecado, p.semLoja, p.loja?.envio ?? null, p.loja?.fechamento?.folha ?? null, p.lojas.length], [false, null, null, null, 1], `${nome}: a loja dele, e nada do que é do presidente`);
    assert.ok(![...(p.loja?.divisao?.fora ?? [])].some((x) => x.soPresidente) && !(p.loja?.conferir ?? []).some((x) => ['reter', 'folha', 'imposto'].includes(x.chave)), `${nome}: sem o que só o presidente vê`);
  }
  // Na "Minha gorjeta", ninguém mais aparece.
  const daEquipe = R['mês'].loja.divisao.linhas;
  for (const [nome, r] of Object.entries(R).filter(([k]) => /^minha( ·|$)/.test(k)))
    for (const outra of daEquipe) assert.ok(!JSON.stringify(r).includes(outra.nome) && !JSON.stringify(r).includes(outra.id), `${nome}: sem ${outra.nome}`);

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  const rotas = rotasDe(join(daGorjeta, 'gorjeta.controller.ts'));
  const P = '/prazos-pessoas/gorjeta';
  const toque = { versao: '0123456789abcdef01234567', pedido: 'u-1' };
  const [loja, mes, pin] = ['l1', '2026-11', '730951'];
  const regra = { forma: 'horas', origem: 'convencao', retem: 0, funcoes: [{ id: 'f1', entra: true, pontos: 8 }] };
  const casos = [
    [() => apiGorjeta.ver(), `GET ${P}`, null, []],
    [() => apiGorjeta.ver({ mes, loja, fora: [] }), `GET ${P}`, 'GorjetaDoMesDto', ['mes', 'loja']],
    [() => apiGorjeta.ver({ mes, loja, fora: ['p1', 'p2'] }), `GET ${P}`, 'GorjetaDoMesDto', ['mes', 'loja', 'fora']],
    [() => apiGorjeta.conferi({ loja, mes, ...toque }), `POST ${P}/conferi`, 'ConferiDto', []],
    [() => apiGorjeta.fechar({ loja, mes, fora: [], pin, ...toque }), `POST ${P}/fechar`, 'FecharDto', []],
    [() => apiGorjeta.reabrir('f1', { motivo: 'Faltou uma conta', pedido: 'u-1' }), `POST ${P}/:id/reabrir`, 'ReabrirDto', []],
    [() => apiGorjeta.folha('f1', { foi: true, pedido: 'u-1' }), `POST ${P}/:id/folha`, 'FolhaDto', []],
    [() => apiGorjeta.mandar('f1', { pin, ...toque }), `POST ${P}/:id/mandar`, 'MandarPlanilhaDto', []],
    [() => apiGorjeta.planilha({ loja, mes }), `GET ${P}/planilha`, 'PlanilhaDaGorjetaDto', []],
    [() => apiGorjeta.planilha({ loja, mes, fora: ['p1'] }), `GET ${P}/planilha`, 'PlanilhaDaGorjetaDto', ['fora']],
    [() => apiGorjeta.regra(loja), `GET ${P}/regra`, 'LojaDaRegraDto', []],
    [() => apiGorjeta.confirmarRegra({ loja, ...regra, ...toque }), `POST ${P}/regra`, 'ConfirmarRegraDto', []],
    [() => apiGorjeta.recado({ assunto: 'regra', loja }), `GET ${P}/recado`, 'RecadoDaGorjetaDto', []],
    [() => apiGorjeta.recado({ assunto: 'folha', loja, mes }), `GET ${P}/recado`, 'RecadoDaGorjetaDto', ['mes']],
    [() => apiGorjeta.mandarRecado({ assunto: 'regra', loja, texto: 'Olá', pin, ...toque }), `POST ${P}/recado`, 'MandarRecadoDaGorjetaDto', []],
    [() => apiGorjeta.minha(), 'GET /minha-gorjeta', null, []],
  ];
  await conferirAsChamadas({ casos, rotas, dtos: DTOS, cliente: apiGorjeta, nomeDoCliente: 'apiGorjeta', extras: COM_O_TOQUE });
  // A da própria pessoa não tem como pedir a de outra.
  assert.match(ler(join(daGorjeta, 'gorjeta.controller.ts')).split("@Controller('minha-gorjeta')")[1], /@Get\(\)[^@]*@Header\([^)]*\)\s+ver\(@CurrentUser\(\) user: AuthUser\) \{/, 'a rota da pessoa só lê a sessão');

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'gorjeta');
  const telas = [lib, join(front, 'lib', 'api-gorjeta.ts'), join(front, 'components', 'ponto', 'minha-gorjeta.tsx'), join(front, 'app', 'meu-ponto', 'page.tsx'), ...readdirSync(pasta).map((a) => join(pasta, a))];
  const doModulo = arquivosDe(daGorjeta);
  const recusas = conferirAsRecusas(telas, [...doModulo, dto, ...arquivosDe(porta)].map(ler).join('\n'));
  assert.ok(recusas >= 2, 'achei os códigos que a tela trata');
  conferirOsTextos(telas, (texto, nome) => {
    // Quem escolhe como dividir é o presidente: a tela não aconselha, e de saúde não se fala.
    assert.doesNotMatch(texto, /recomend|suger|o melhor é|deveria/i, `${nome}: nenhum conselho`);
    assert.doesNotMatch(texto, /gr[aá]vid|gestante|doen[çc]a|atestado|defici[êe]ncia/i, `${nome}: não se pergunta de saúde`);
  });
  // O sinal de vezes, o centavo e o "R$" saem do servidor ou do formatador, nunca de conta feita na tela.
  for (const t of telas) assert.doesNotMatch(ler(t), /centavos\s*[*/+-]\s*|reduce\(/, `${t.slice(front.length + 1)}: nenhuma conta de dinheiro na tela`);
  assert.match(ler(join(front, 'app', 'meu-ponto', 'page.tsx')), /<PontoCard \/>\s*<MinhaGorjeta \/>/, 'a parte da pessoa fica embaixo do ponto dela');
  assert.match(ler(join(front, 'app', 'prazos-pessoas', 'page.tsx')), /<ParteGorjeta /, 'a parte "Gorjeta" está na tela dos prazos');
  const caminhos = conferirOsCaminhos([...telas, ...doModulo]);
  assert.ok(caminhos >= 5, `achei os caminhos citados (${caminhos})`);

  console.log(`check:gorjeta ok (${casos.length} chamadas contra ${rotas.length} rotas, ${quantas()} respostas do servidor, ${divididas} divisões somadas, ${recusas} recusas, ${caminhos} caminhos de menu)`);
} finally {
  fim();
}
