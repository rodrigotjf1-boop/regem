// Confere a fase P1 do `mockups/regem-assistentes-ia-muse.html` (a página do cardápio legível para os assistentes de IA e a
// prévia do link): o título, a descrição, a imagem e os dados schema.org que saem do cardápio público
// (`src/lib/cardapio-para-assistentes.ts`), o escape do JSON na página, o `layout.tsx` de servidor do `/c/`, o `noindex` e a
// linha da situação do `/r/` e o `robots.txt` do Regem. A loja do teste é inventada (o repositório é público).
// Uso: npm run check:cardapio-assistentes
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-cardapio-assistentes-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const soltos = [...js.matchAll(/from ['"](\.{1,2}\/[^'"]+|@\/[^'"]+)['"]/g)].map((m) => m[1]);
  if (soltos.length) throw new Error(`${nome} importa ${soltos.join(', ')}: a função tem de continuar pura (sem import)`);
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}
const fonte = (...p) => readFileSync(join(src, ...p), 'utf8');

let n = 0;
const falhas = [];
const caso = async (nome, fn) => {
  try {
    await fn();
    n++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(nome);
    console.log('  ✗', nome, '\n     ', e?.message ?? e);
  }
};

// O cardápio público como a API devolve (os mesmos nomes de campo), com o que NUNCA pode sair no cabeçalho marcado.
function cardapio(extra = {}) {
  return {
    loja: {
      nome: 'Burger da Praça',
      subtitulo: 'Hambúrguer artesanal',
      logoRef: 'https://exemplo.supabase.co/storage/v1/object/public/midia/logo.png',
      endereco: { cep: '13010000', rua: 'Rua das Palmeiras', numero: '120', bairro: 'Centro', cidade: 'Cidade Exemplo', estado: 'sp', texto: 'Rua das Palmeiras, 120' },
      whatsapp: '+55 (19) 99999-0000',
      contatoLoja: '+5519999990000',
      instagram: '@burgerdapraca',
      site: 'www.burgerdapraca.com.br',
      lojaLat: -22.9,
      lojaLng: -47.06,
      documento: 'DOC-NUNCA-SAI-12345678000199',
      responsavelNome: 'RESPONSAVEL-NUNCA-SAI',
      pagamentos: ['PAGAMENTO-NUNCA-SAI'],
      pedidoMinimo: 15,
    },
    tipos: { delivery: true, retirada: true, local: false },
    horarios: [
      { dia: 0, abre: '19:00', fecha: '00:30', ativo: true },
      { dia: 1, abre: '19:00', fecha: '00:30', ativo: false },
      { dia: 2, abre: '19:00', fecha: '00:30', ativo: true },
      { dia: 6, abre: '18:00', fecha: '01:00', ativo: true },
      { dia: 9, abre: '18:00', fecha: '01:00', ativo: true },
      { dia: 3, abre: '25:00', fecha: '01:00', ativo: true },
    ],
    diasEspeciais: {
      hoje: null,
      aviso: null,
      proximos: [
        { data: '2026-12-25', dataFim: null, nome: 'Natal', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'todos' },
        { data: '2026-12-24', dataFim: null, nome: 'Véspera', funcionamento: 'horario', abre: '18:00', fecha: '21:00', conjunto: 'entrega' },
        { data: '2026-12-31', dataFim: '2027-01-01', nome: 'Ano-novo', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'retirada' },
      ],
    },
    bairros: [{ id: 'b1', nome: 'BAIRRO-TAXA-NUNCA-SAI', taxa: 7 }],
    categorias: [
      { id: 'c1', nome: 'Hambúrgueres', descricao: null, imagemRef: null },
      { id: 'c-vazia', nome: 'Sobremesas', descricao: null, imagemRef: null },
      { id: 'c2', nome: 'Bebidas', descricao: null, imagemRef: null },
    ],
    produtos: [
      { id: 'p1', nome: 'X-Bacon', descricao: 'Pão brioche, 160 g, bacon e cheddar.', precoVenda: 32.9, categoriaId: 'c1', imagemRef: 'https://exemplo.com/x-bacon.jpg', esgotado: false, alergenos: { contem: ['Trigo'], podeConter: [], gluten: 'sim', lactose: 'sim' } },
      { id: 'p2', nome: 'Burger sem glúten', descricao: null, precoVenda: '29.5', categoriaId: 'c1', imagemRef: 'data:image/png;base64,AAAA', esgotado: true, alergenos: { contem: [], podeConter: [], gluten: 'nao', lactose: 'nao' } },
      { id: 'p3', nome: 'Monte o seu', descricao: 'Escolha as partes', precoVenda: 0, categoriaId: 'c1', imagemRef: null, esgotado: false, alergenos: null },
      { id: 'p4', nome: 'Refrigerante lata', descricao: '', precoVenda: 6, categoriaId: 'c2', imagemRef: null, esgotado: false, alergenos: null },
      { id: 'p5', nome: 'Fora de categoria', descricao: '', precoVenda: 9, categoriaId: 'nao-existe', imagemRef: null, esgotado: false, alergenos: null },
    ],
    ...extra,
  };
}

try {
  const C = await carregar(join(src, 'lib', 'cardapio-para-assistentes.ts'), 'cardapio-para-assistentes.mjs');
  const R = await carregar(join(src, 'app', 'robots.ts'), 'robots.mjs');

  await caso('título com o nome e a cidade; sem nome, nada (fica o título padrão)', () => {
    assert.equal(C.tituloDoCardapio(cardapio()), 'Burger da Praça — cardápio e pedido · Cidade Exemplo');
    const semCidade = cardapio();
    semCidade.loja.endereco = null;
    assert.equal(C.tituloDoCardapio(semCidade), 'Burger da Praça — cardápio e pedido');
    assert.equal(C.tituloDoCardapio({ loja: { nome: '   ' } }), null);
    assert.equal(C.tituloDoCardapio({}), null);
  });

  await caso('descrição: subtítulo, bairro e cidade com a UF, como pedir — e nada de horário de "hoje"', () => {
    const d = C.descricaoDoCardapio(cardapio());
    assert.equal(d, 'Hambúrguer artesanal. Centro, Cidade Exemplo – SP. Entrega e retirada. Peça pelo cardápio digital.');
    assert.doesNotMatch(d, /hoje|aberto|aberta/i);
    const so = C.descricaoDoCardapio({ loja: { nome: 'X' }, tipos: { delivery: false, retirada: true, local: true } });
    assert.equal(so, 'Retirada e consumo no local. Peça pelo cardápio digital.');
  });

  await caso('a imagem da prévia é a logo, só com endereço http(s)', () => {
    assert.equal(C.imagemDoCardapio(cardapio()), 'https://exemplo.supabase.co/storage/v1/object/public/midia/logo.png');
    const semLogo = cardapio();
    semLogo.loja.logoRef = 'javascript:alert(1)';
    assert.equal(C.imagemDoCardapio(semLogo), null);
  });

  await caso('schema.org: Restaurant com o link, o endereço (bairro na rua), o ponto, o telefone e os perfis', () => {
    const d = C.dadosSchemaOrg(cardapio(), 'abc123def456');
    assert.equal(d['@context'], 'https://schema.org');
    assert.equal(d['@type'], 'Restaurant');
    assert.equal(d.name, 'Burger da Praça');
    assert.equal(d.url, 'https://app.dmsregem.com/c/abc123def456');
    assert.deepEqual(d.address, {
      '@type': 'PostalAddress',
      addressCountry: 'BR',
      streetAddress: 'Rua das Palmeiras, 120 – Centro',
      addressLocality: 'Cidade Exemplo',
      addressRegion: 'SP',
      postalCode: '13010-000',
    });
    assert.deepEqual(d.geo, { '@type': 'GeoCoordinates', latitude: -22.9, longitude: -47.06 });
    assert.equal(d.telephone, '+5519999990000');
    assert.deepEqual(d.sameAs, ['https://www.instagram.com/burgerdapraca', 'https://www.burgerdapraca.com.br/']);
    assert.deepEqual(d.potentialAction, { '@type': 'OrderAction', target: 'https://app.dmsregem.com/c/abc123def456' });
  });

  await caso('horário da semana: os dias iguais juntos, o desligado e o inválido de fora, a meia-noite como no cadastro', () => {
    const d = C.dadosSchemaOrg(cardapio(), 'abc123def456');
    assert.deepEqual(d.openingHoursSpecification, [
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Sunday', 'Tuesday'], opens: '19:00', closes: '00:30' },
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Saturday'], opens: '18:00', closes: '01:00' },
    ]);
  });

  await caso('dias especiais: fechada = 00:00–00:00, outro horário com as horas, o só da retirada de fora', () => {
    const d = C.dadosSchemaOrg(cardapio(), 'abc123def456');
    assert.deepEqual(d.specialOpeningHoursSpecification, [
      { '@type': 'OpeningHoursSpecification', opens: '00:00', closes: '00:00', validFrom: '2026-12-25', validThrough: '2026-12-25' },
      { '@type': 'OpeningHoursSpecification', opens: '18:00', closes: '21:00', validFrom: '2026-12-24', validThrough: '2026-12-24' },
    ]);
  });

  await caso('cardápio: as categorias na ordem, a vazia e o produto sem categoria de fora, esgotado, preço zero e dietas', () => {
    const menu = C.dadosSchemaOrg(cardapio(), 'abc123def456').hasMenu;
    assert.equal(menu['@type'], 'Menu');
    assert.deepEqual(menu.hasMenuSection.map((s) => s.name), ['Hambúrgueres', 'Bebidas']);
    const [xbacon, semGluten, monte] = menu.hasMenuSection[0].hasMenuItem;
    assert.deepEqual(xbacon, {
      '@type': 'MenuItem',
      name: 'X-Bacon',
      description: 'Pão brioche, 160 g, bacon e cheddar.',
      image: 'https://exemplo.com/x-bacon.jpg',
      offers: { '@type': 'Offer', price: '32.90', priceCurrency: 'BRL', availability: 'https://schema.org/InStock' },
    });
    assert.equal(semGluten.offers.price, '29.50');
    assert.equal(semGluten.offers.availability, 'https://schema.org/OutOfStock');
    assert.equal(semGluten.image, undefined, 'imagem data: não é endereço que outro site abre');
    assert.deepEqual(semGluten.suitableForDiet, ['https://schema.org/GlutenFreeDiet', 'https://schema.org/LowLactoseDiet']);
    assert.equal(monte.offers, undefined, 'preço zero não vira oferta de R$ 0,00');
    assert.equal(menu.hasMenuSection[1].hasMenuItem[0].name, 'Refrigerante lata');
    assert.doesNotMatch(JSON.stringify(menu), /Fora de categoria/);
  });

  await caso('nada do que não é público sai: documento, responsável, pagamentos, bairros com taxa, pedido mínimo', () => {
    const txt = JSON.stringify(C.dadosSchemaOrg(cardapio(), 'abc123def456')) + C.descricaoDoCardapio(cardapio()) + C.tituloDoCardapio(cardapio());
    for (const proibido of ['DOC-NUNCA-SAI', 'RESPONSAVEL-NUNCA-SAI', 'PAGAMENTO-NUNCA-SAI', 'BAIRRO-TAXA-NUNCA-SAI', 'pedidoMinimo', 'responsavel']) {
      assert.ok(!txt.includes(proibido), `saiu ${proibido}`);
    }
  });

  await caso('o teto de itens (MAXIMO_DE_ITENS) vale para o cardápio inteiro, não por categoria', () => {
    const muitos = cardapio({
      categorias: [{ id: 'a', nome: 'A' }, { id: 'b', nome: 'B' }],
      produtos: Array.from({ length: 400 }, (_, i) => ({ nome: `P${i}`, precoVenda: 10, categoriaId: i < 250 ? 'a' : 'b' })),
    });
    const secoes = C.dadosSchemaOrg(muitos, 'abc123def456').hasMenu.hasMenuSection;
    assert.equal(secoes.reduce((s, x) => s + x.hasMenuItem.length, 0), C.MAXIMO_DE_ITENS);
    assert.equal(secoes[0].hasMenuItem.length, 250);
  });

  await caso('"Também aparece em" (mig 610): o mesmo produto na seção de cada categoria dele', () => {
    const doisLugares = cardapio({
      categorias: [{ id: 'a', nome: 'Bebidas' }, { id: 'b', nome: 'Sobremesas' }],
      produtos: [{ nome: 'Milk-shake', precoVenda: 18, categoriaId: 'a', categoriasExtras: ['b'] }],
    });
    const secoes = C.dadosSchemaOrg(doisLugares, 'abc123def456').hasMenu.hasMenuSection;
    assert.deepEqual(secoes.map((s) => [s.name, s.hasMenuItem.map((i) => i.name)]), [['Bebidas', ['Milk-shake']], ['Sobremesas', ['Milk-shake']]]);
  });

  await caso('os avisos do prato (mig 628): o mesmo texto da página, depois da descrição e nunca cortado; o asterisco no nome', () => {
    const com = cardapio();
    com.loja.fraseDeCautela = 'Em caso de alergia, fale com a equipe.';
    com.loja.asterisco = `Estes itens são crus ou mal cozidos. ${'Consumo de risco. '.repeat(20)}`.trim();
    com.produtos[0].avisos = { texto: 'CONTÉM: TRIGO, LEITE. Contém glúten. Contém lactose.', aConferir: 'A conferir: um ingrediente trocou de marca ou de fornecedor.', cru: false };
    com.produtos[1].avisos = { texto: 'Nenhum alérgeno da lista, segundo os rótulos.', aConferir: null, cru: true };
    com.produtos[2].avisos = { texto: 'Alérgenos: não informado.', aConferir: null, cru: false };
    com.produtos[2].descricao = 'x'.repeat(400);
    com.produtos[3].avisos = { texto: `CONTÉM: ${'CASTANHA-DE-CAJU, '.repeat(40)}SOJA.`, aConferir: null, cru: false };
    const menu = C.dadosSchemaOrg(com, 'abc123def456').hasMenu;
    const [xbacon, semGluten, monte] = menu.hasMenuSection[0].hasMenuItem;
    assert.equal(xbacon.name, 'X-Bacon');
    assert.equal(
      xbacon.description,
      'Pão brioche, 160 g, bacon e cheddar. CONTÉM: TRIGO, LEITE. Contém glúten. Contém lactose. A conferir: um ingrediente trocou de marca ou de fornecedor.',
    );
    assert.equal(semGluten.name, 'Burger sem glúten *');
    assert.equal(semGluten.description, 'Nenhum alérgeno da lista, segundo os rótulos.');
    assert.ok(monte.description.endsWith('… Alérgenos: não informado.'), 'a descrição comprida é cortada, o aviso não');
    const refri = menu.hasMenuSection[1].hasMenuItem[0].description;
    assert.ok(refri.startsWith('CONTÉM: ') && refri.endsWith(' SOJA.'), 'a lista de alérgenos sai inteira');
    assert.equal(menu.description, `Os avisos valem para o produto como vem; os adicionais podem mudar. Em caso de alergia, fale com a equipe. * ${com.loja.asterisco}`);
    // Sem ponto no fim da descrição, ele entra: o aviso é outra frase.
    com.produtos[0].descricao = 'Pão, carne e queijo';
    assert.ok(C.dadosSchemaOrg(com, 'abc123def456').hasMenu.hasMenuSection[0].hasMenuItem[0].description.startsWith('Pão, carne e queijo. CONTÉM: '));
  });

  await caso('a loja que não marcou nenhum aviso: os dados são os de sempre, sem palavra nova', () => {
    const menu = C.dadosSchemaOrg(cardapio(), 'abc123def456').hasMenu;
    assert.deepEqual(Object.keys(menu), ['@type', 'name', 'hasMenuSection']);
    assert.doesNotMatch(JSON.stringify(menu), /não informado|avisos|\*/i);
  });

  await caso('sem o nome da loja, nada de schema.org', () => {
    assert.equal(C.dadosSchemaOrg({ produtos: [] }, 'abc123def456'), null);
  });

  await caso('o JSON na página não fecha a tag: "</script>" no nome do produto sai escapado e o dado é o mesmo', () => {
    const hostil = cardapio();
    const LS = String.fromCharCode(0x2028);
    const PS = String.fromCharCode(0x2029);
    hostil.produtos[0].nome = `X </script><script>alert(1)</script> & <!-- ${LS}${PS}`;
    hostil.produtos[0].descricao = `linha${LS}outra`;
    const dados = C.dadosSchemaOrg(hostil, 'abc123def456');
    const html = C.jsonLdSeguro(dados);
    for (const c of ['<', '>', '&', LS, PS]) assert.ok(!html.includes(c), `saiu o caractere ${c.charCodeAt(0).toString(16)}`);
    // O `texto()` já troca os separadores por espaço; o escape vale para qualquer dado que chegue cru.
    const cru = { a: `x${LS}y${PS}</script>&` };
    const escapado = C.jsonLdSeguro(cru);
    for (const c of ['<', '>', '&', LS, PS]) assert.ok(!escapado.includes(c), `cru: saiu o caractere ${c.charCodeAt(0).toString(16)}`);
    assert.deepEqual(JSON.parse(escapado), cru);
    assert.deepEqual(JSON.parse(html), dados);
  });

  await caso('o código do link: só letras, números, hífen e sublinhado', () => {
    for (const ok of ['525ad7a2c822', 'aval-c1924fdc-e24f-a7aa-9a2a-a342dc2403be', 'abcd']) assert.equal(C.tokenDoCardapioValido(ok), true, ok);
    for (const ruim of ['', 'abc', '../segredo', 'a b c d', 'x'.repeat(81), 'abc?x=1']) assert.equal(C.tokenDoCardapioValido(ruim), false, ruim);
    assert.equal(C.linkDoCardapio('abc123'), 'https://app.dmsregem.com/c/abc123');
  });

  await caso('robots.txt: Meta-WebIndexer só nos cardápios, o meta-externalfetcher nos cardápios e no acompanhamento, /r/ fora de índice', () => {
    const { rules } = R.default();
    assert.deepEqual(rules, [
      { userAgent: 'Meta-WebIndexer', allow: '/c/', disallow: '/' },
      { userAgent: 'meta-externalfetcher', allow: ['/c/', '/r/'], disallow: '/' },
      { userAgent: '*', disallow: '/r/' },
    ]);
    assert.ok(!JSON.stringify(rules).includes('meta-externalagent'), 'o bloqueio do treino é da Cloudflare e continua lá');
  });

  await caso('layout do /c/: de servidor, lê o cardápio público com 60 s e prazo, nada no servidor da loja; a página segue no navegador', () => {
    const layout = fonte('app', 'c', '[token]', 'layout.tsx');
    assert.doesNotMatch(layout, /^\s*['"]use client['"]/m, 'o layout tem de ser de servidor');
    assert.match(layout, /export async function generateMetadata/);
    assert.match(layout, /\/publico\/cardapio\/\$\{encodeURIComponent\(token\)\}/);
    assert.match(layout, /revalidate:\s*60/);
    assert.match(layout, /AbortSignal\.timeout\(PRAZO_MS\)/);
    assert.match(layout, /NEXT_PUBLIC_EDGE === '1'/);
    assert.match(layout, /cache\(async/, 'a leitura é uma só por pedido (generateMetadata e o layout)');
    assert.match(layout, /jsonLdSeguro\(dados\)/, 'o JSON-LD sai sempre pelo escape');
    assert.doesNotMatch(layout, /cookies\(|headers\(|localStorage/, 'nada do visitante no servidor');
    const pagina = fonte('app', 'c', '[token]', 'page.tsx');
    assert.match(pagina, /^'use client';/, 'a página do cardápio continua a mesma (montada no navegador)');
  });

  await caso('/r/: noindex no layout; título da página (h1) e a situação com role="status" no topo', () => {
    const layout = fonte('app', 'r', '[token]', 'layout.tsx');
    assert.match(layout, /robots:\s*\{\s*index:\s*false,\s*follow:\s*false\s*\}/);
    const pagina = fonte('app', 'r', '[token]', 'page.tsx');
    assert.match(pagina, /<h1[^>]*>\s*\{dados\?\.numero != null \? `Pedido #\$\{dados\.numero\}` : 'Rastreio'\}\s*<\/h1>/);
    const status = pagina.indexOf('role="status"');
    assert.ok(status > 0 && pagina.indexOf('{dados.statusLabel}', status) > status, 'a situação está dentro do role="status"');
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (falhas.length) {
  console.error(`\ncheck:cardapio-assistentes — ${falhas.length} caso(s) reprovado(s): ${falhas.join(' | ')}`);
  process.exit(1);
}
console.log(`\ncheck:cardapio-assistentes — ${n} casos ok`);
