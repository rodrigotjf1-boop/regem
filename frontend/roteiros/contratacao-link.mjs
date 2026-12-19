// Roteiro de tela da PÁGINA DO LINK SEGURO DA ADMISSÃO (`/a/<código>`; contratação, frente 2; protótipo `mockups/regem-
// contratacao-intermitente.html`, aba "Admissão", "o link seguro no celular"). A pessoa contratada abre o link do WhatsApp,
// sem login e sem o menu do Regem. A API simulada devolve os corpos no formato do servidor; os dados são de exemplo (a loja
// "Burger da Praça", o CPF de teste 123.456.789-09, nenhum dado real) e o ViaCEP também é simulado.
//  • Em cada uma das 16 larguras, no intermitente: os 4 passos (seus dados, documento, chave Pix, termo), cada um medido
//    (V45) com e sem os erros da conferência, o "Continuar" vazio com o foco no 1º campo com erro, o CEP que traz a cidade,
//    o dependente, o vale-transporte, a frente e o verso mandados na hora, a chave Pix com a autorização, o termo e o
//    "Mandar tudo para a loja" com o corpo EXATO que o servidor lê; o enviado; depois o "enviado" e o "vencido" abertos de
//    novo (a página relida).
//  • Nada da pessoa fica no aparelho (localStorage e sessionStorage vazios), nenhum pedido leva `Authorization` nem o
//    endereço de onde veio (`Referer`), e a página pede `noindex` e `no-referrer`.
//  • Os blocos: a CLT com 3 passos e sem o Pix no corpo; a leitura que falha com "Tentar de novo"; a recusa do servidor
//    num campo que volta ao passo e põe o foco nele; e a prova de que as medidas pegam o defeito (autoteste).
// Nenhuma resposta 401/429 (V47); nenhum erro de página.
import { focoChega, responder, umaLinha } from './comum.mjs';
import { esmagados as esmagadosDoConducao } from './candidatos-conducao.mjs';
import { chega, esmagados, medir } from './contratacao-admissoes.mjs';

const CODIGO = 'CODIGOEXEMPLO1234';
const FOTOS = [320, 375, 768, 1920];
// Uma imagem PNG de 1×1 (o "documento" de exemplo que a pessoa manda).
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const daquiA = (min) => new Date(Date.now() + min * 60000).toISOString();

/** O corpo que o "Mandar tudo para a loja" tem de levar no intermitente (`corpoDoEnvio`, o formato que o servidor lê). */
const CORPO_ESPERADO = {
  // O PIS (frente 3): ao lado do CPF, vai só com os 11 números (o de teste do `pis.spec` do servidor).
  cpf: '12345678909', pis: '12345678900', nomeCivil: 'Fernanda Exemplo', nomeSocial: null, sexo: 'F', nascimento: '1999-05-10', racaCor: 3, grauInstr: '07', estadoCivil: null,
  paisNascimento: '105', paisNacionalidade: '105',
  endereco: { cep: '20000000', logradouro: 'Rua Exemplo', numero: '10', complemento: null, bairro: 'Centro', cidade: 'Rio de Janeiro', codMunicipio: '3304557', uf: 'RJ' },
  deficiencia: { fisica: true, visual: false, auditiva: false, mental: false, intelectual: false, reabilitado: false },
  dependentes: [{ tipo: '03', nome: 'Pedro Exemplo', nascimento: '2015-03-02', cpf: null, irrf: false, salarioFamilia: false, incapaz: false }],
  pix: { tipo: 'celular', chave: '21999991234', consentimento: true },
  vt: { quer: true, meios: ['ônibus'] },
  termoImagem: true,
};
/** JSON com as chaves em ordem: a comparação não depende da ordem em que a tela montou o objeto. */
const canonico = (v) =>
  JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

export default async function roteiroContratacaoLink({ nav, base, ok, foto, larguras, escrever }) {
  /** Abre a página do link com a API simulada; `S` guarda o que a página pediu e decide o que cada rota devolve agora. */
  async function abrir(w, { situacao = 'aberto', vinculo = 'intermitente', leituraFalha = false } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    const page = await ctx.newPage();
    const erros = [];
    const S = { situacao, vinculo, leituraFalha, documentos: [], corpos: [], tiposMandados: [], pedidos: [], comAutorizacao: [], comReferer: [], recusas: 0, recusaNoEnvio: null };
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    page.on('response', (r) => {
      if ([401, 429].includes(r.status())) S.recusas++;
    });
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route(
      (u) => u.hostname === 'viacep.com.br',
      (route) => {
        if (route.request().headers().referer) S.comReferer.push(route.request().url());
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cep: '20000-000', logradouro: 'Rua Exemplo', bairro: 'Centro', localidade: 'Rio de Janeiro', uf: 'RJ', ibge: '3304557' }) });
      },
    );
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      S.pedidos.push(`${metodo} ${p}`);
      const h = req.headers();
      if (h.authorization) S.comAutorizacao.push(p);
      if (h.referer) S.comReferer.push(p);
      if (p === `/publico/admissao/${CODIGO}` && metodo === 'GET') {
        if (S.leituraFalha) return responder(route, { message: 'Falha de exemplo' }, 500);
        return responder(route, {
          situacao: S.situacao, loja: 'Burger da Praça', primeiroNome: 'Fernanda', venceEm: daquiA(7 * 24 * 60), vinculo: S.vinculo, pedePix: S.vinculo === 'intermitente',
          documentosEnviados: [...S.documentos], frenteEmPdf: false,
        });
      }
      if (p === `/publico/admissao/${CODIGO}/documento` && metodo === 'POST') {
        const corpo = req.postDataBuffer()?.toString('latin1') ?? '';
        const lido = /name="tipo"\r\n\r\n(doc_frente|doc_verso)/.exec(corpo)?.[1] ?? null;
        // Sem o corpo legível (o navegador pode não entregar o multipart com arquivo), segue pela ordem e a conferência acusa.
        S.tiposMandados.push(lido ?? (corpo ? 'tipo-invalido' : 'corpo-ilegivel'));
        if (corpo && !lido) return responder(route, { message: 'Tipo de exemplo inválido', code: 'ADMISSAO_TIPO' }, 400);
        const tipo = lido ?? (S.documentos.includes('doc_frente') ? 'doc_verso' : 'doc_frente');
        if (!S.documentos.includes(tipo)) S.documentos.push(tipo);
        return responder(route, { ok: true, tipo });
      }
      if (p === `/publico/admissao/${CODIGO}` && metodo === 'POST') {
        S.corpos.push(JSON.parse(req.postData() || '{}'));
        if (S.recusaNoEnvio) {
          const r = S.recusaNoEnvio;
          S.recusaNoEnvio = null;
          return responder(route, r, 400);
        }
        S.situacao = 'enviado';
        return responder(route, { ok: true, situacao: 'enviado', primeiroNome: 'Fernanda' });
      }
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(`${base}/a/${CODIGO}`);
    await page.waitForSelector('main[data-link-da-admissao]', { timeout: 20000 });
    return { ctx, page, erros, S };
  }

  const main = (page) => page.locator('main[data-link-da-admissao]');
  const passoAtual = (page) => page.locator('[data-passo]').getAttribute('data-passo', { timeout: 3000 }).catch(() => null);

  async function medirTudo(page, w, rotulo, nomeDaFoto) {
    const m = await medir(page);
    ok(m.length === 0, `${w}: ${rotulo} — nenhuma barra lateral, nada fora da janela, nenhum texto vazando ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagados(page, 'main');
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (nomeDaFoto && FOTOS.includes(w)) await page.screenshot({ path: foto(`${nomeDaFoto}-${w}.png`), fullPage: true });
  }

  async function continuar(page) {
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  }
  async function esperarPasso(page, passo, prazo = 5000) {
    const fim = Date.now() + prazo;
    while (Date.now() < fim) {
      if ((await passoAtual(page)) === passo) return true;
      await page.waitForTimeout(100);
    }
    return false;
  }

  /** O passo 1 preenchido como a pessoa faz: o CEP traz a cidade; a deficiência, o dependente e o vale marcados. */
  async function preencherDados(page, w) {
    await page.fill('#ad-cpf', '12345678909');
    ok((await page.inputValue('#ad-cpf')) === '123.456.789-09', `${w}: o CPF ganha a máscara enquanto se digita`);
    await page.fill('#ad-pis', '12345678900');
    ok((await page.inputValue('#ad-pis')) === '123.45678.90-0', `${w}: o PIS, ao lado do CPF, ganha a máscara da carteira (${await page.inputValue('#ad-pis')})`);
    await page.fill('#ad-nome', 'Fernanda Exemplo');
    await page.check('input[name="ad-sexo"][value="F"]');
    await page.fill('#ad-nascimento', '1999-05-10');
    await page.selectOption('#ad-raca', '3');
    await page.selectOption('#ad-escolaridade', '07');
    await page.fill('#ad-cep', '20000000');
    const fim = Date.now() + 6000;
    while (Date.now() < fim && (await page.inputValue('#ad-cidade')) !== 'Rio de Janeiro') await page.waitForTimeout(100);
    ok((await page.inputValue('#ad-cidade')) === 'Rio de Janeiro' && (await page.inputValue('#ad-uf')) === 'RJ', `${w}: o CEP traz a cidade e o estado`);
    ok((await page.inputValue('#ad-rua')) === 'Rua Exemplo' && (await page.inputValue('#ad-bairro')) === 'Centro', `${w}: o CEP traz a rua e o bairro`);
    await page.fill('#ad-numero', '10');
    await page.check('input[name="ad-tem-deficiencia"][value="sim"]');
    await page.check('#ad-def-fisica');
    await page.check('input[name="ad-tem-dependentes"][value="sim"]');
    await page.selectOption('#ad-dep-1-tipo', '03');
    await page.fill('#ad-dep-1-nome', 'Pedro Exemplo');
    await page.fill('#ad-dep-1-nascimento', '2015-03-02');
    await page.check('input[name="ad-vt"][value="quer"]');
    await page.check('#ad-vt-0');
  }

  async function mandarLado(page, w, tipo) {
    await page.setInputFiles(`#ad-${tipo}-arquivo`, { name: `${tipo}.png`, mimeType: 'image/png', buffer: PNG_1X1 });
    const li = page.locator('li', { has: page.locator(`#ad-${tipo}-titulo`) });
    const r = await chega(li, ['Foto enviada', 'Trocar o arquivo']);
    ok(r.ok, `${w}: ${tipo === 'doc_frente' ? 'a frente' : 'o verso'} vai na hora e aparece "Foto enviada" (${umaLinha(r.t)})`);
  }

  // ══ 1. O caminho inteiro no intermitente, nas 16 larguras ════════════════════════════════════════════════════════
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w);
    let r = await chega(page.locator('body'), [
      'Burger da Praça', 'Admissão · link seguro', 'Olá, Fernanda! Para a admissão, mande seus dados, um documento com foto e a sua chave Pix por este link seguro.',
      'Passo 1 de 4 · seus dados', 'Seus dados para o registro', 'Este link é só seu.',
    ], 8000);
    ok(r.ok, `${w}: a página abre com a loja, o "Olá" e o passo 1 de 4 (falta: ${r.faltam.join(' | ')})`);
    await medirTudo(page, w, 'passo 1 vazio', 'link-passo1');

    // o "Continuar" vazio: os erros aparecem e o foco vai ao CPF
    await continuar(page);
    ok(await focoChega(page, () => document.activeElement?.id === 'ad-cpf'), `${w}: o "Continuar" vazio leva o foco ao CPF`);
    r = await chega(main(page), ['O CPF não confere: confira os 11 números.', 'Preencha o nome completo, como está no documento.', 'Escolha o sexo como está no documento.', 'O CEP tem 8 números.', 'Responda se quer o vale-transporte.']);
    ok(r.ok, `${w}: o "Continuar" vazio mostra o erro de cada campo (falta: ${r.faltam.join(' | ')})`);
    ok((await passoAtual(page)) === 'dados', `${w}: com erro, o passo não anda`);
    await medirTudo(page, w, 'passo 1 com os erros', 'link-passo1-erros');

    await preencherDados(page, w);
    await medirTudo(page, w, 'passo 1 preenchido (dependente e vale abertos)', 'link-passo1-cheio');
    await continuar(page);
    ok(await esperarPasso(page, 'documento'), `${w}: o passo 1 preenchido leva ao documento`);
    r = await chega(main(page), ['Passo 2 de 4 · documento', 'Documento com foto', 'Frente', 'Verso', 'Falta mandar', 'Tirar foto', 'Escolher arquivo']);
    ok(r.ok, `${w}: o passo 2 com a frente e o verso (falta: ${r.faltam.join(' | ')})`);
    await continuar(page);
    r = await chega(main(page), ['Mande a foto da frente do documento.']);
    ok(r.ok && (await passoAtual(page)) === 'documento', `${w}: sem a frente, o passo 2 não anda`);
    await medirTudo(page, w, 'passo 2 com o erro', 'link-passo2');
    await mandarLado(page, w, 'doc_frente');
    await mandarLado(page, w, 'doc_verso');
    ok(canonico(S.tiposMandados) === canonico(['doc_frente', 'doc_verso']), `${w}: a frente e o verso foram com o tipo certo (${S.tiposMandados.join(', ')})`);
    await medirTudo(page, w, 'passo 2 com os dois lados', null);
    await continuar(page);
    ok(await esperarPasso(page, 'pix'), `${w}: com os dois lados, o passo 2 leva à chave Pix`);

    r = await chega(main(page), ['Passo 3 de 4 · chave Pix', 'Sua chave Pix']);
    ok(r.ok, `${w}: o passo 3 (falta: ${r.faltam.join(' | ')})`);
    await continuar(page);
    r = await chega(main(page), ['Escolha o tipo da chave.', 'Marque a autorização para a loja pagar por Pix nesta chave.']);
    ok(r.ok, `${w}: o passo 3 vazio pede o tipo e a autorização (falta: ${r.faltam.join(' | ')})`);
    await page.check('input[name="ad-pix-tipo"][value="celular"]');
    await page.fill('#ad-pix-chave', '21999991234');
    await page.check('#ad-pix-consentimento');
    await medirTudo(page, w, 'passo 3 preenchido', 'link-passo3');
    await continuar(page);
    ok(await esperarPasso(page, 'termo'), `${w}: o passo 3 leva ao termo`);

    r = await chega(main(page), ['Passo 4 de 4 · opcional', 'Termo de uso de imagem e voz', 'Mandar tudo para a loja', 'Voltar']);
    ok(r.ok, `${w}: o passo 4 com o "Mandar tudo para a loja" (falta: ${r.faltam.join(' | ')})`);
    await page.getByRole('button', { name: 'Mandar tudo para a loja', exact: true }).click();
    r = await chega(main(page), ['Escolha uma das duas respostas.']);
    ok(r.ok && S.corpos.length === 0, `${w}: sem a resposta do termo, nada vai à loja`);
    await page.check('input[name="ad-termo"][value="quero"]');
    await medirTudo(page, w, 'passo 4', 'link-passo4');
    await page.getByRole('button', { name: 'Mandar tudo para a loja', exact: true }).click();
    r = await chega(main(page), ['✓ Pronto, Fernanda! A loja recebeu seus dados.', 'O que vem agora', 'O contrato chega no seu WhatsApp para assinar.'], 8000);
    ok(r.ok, `${w}: o enviado com "O que vem agora" (falta: ${r.faltam.join(' | ')})`);
    ok(S.corpos.length === 1 && canonico(S.corpos[0]) === canonico(CORPO_ESPERADO), `${w}: o corpo do "Mandar tudo" é o que o servidor lê (${umaLinha(JSON.stringify(S.corpos[0]), 400)})`);
    await medirTudo(page, w, 'enviado', 'link-enviado');

    // nada da pessoa no aparelho; nenhum pedido com credencial nem com o endereço de onde veio; a página fora dos buscadores
    const guardado = await page.evaluate(() => ({ local: localStorage.length, sessao: sessionStorage.length }));
    ok(guardado.local === 0 && guardado.sessao === 0, `${w}: nada guardado no aparelho (localStorage ${guardado.local}, sessionStorage ${guardado.sessao})`);
    ok(S.comAutorizacao.length === 0, `${w}: nenhum pedido com Authorization (${S.comAutorizacao.join(', ')})`);
    ok(S.comReferer.length === 0, `${w}: nenhum pedido com Referer (${S.comReferer.join(', ')})`);
    const metas = await page.evaluate(() => ({
      robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '',
      referrer: document.querySelector('meta[name="referrer"]')?.getAttribute('content') ?? '',
    }));
    ok(/noindex/.test(metas.robots) && /nofollow/.test(metas.robots) && metas.referrer === 'no-referrer', `${w}: a página pede noindex, nofollow e no-referrer (${metas.robots} · ${metas.referrer})`);

    // relida: o "enviado" que o servidor decide, e o "vencido"
    await page.reload();
    r = await chega(main(page), ['✓ Pronto, Fernanda! A loja recebeu seus dados.'], 8000);
    ok(r.ok && (await main(page).getAttribute('data-estado')) === 'enviado', `${w}: relida, a página diz que os dados chegaram (${umaLinha(r.t)})`);
    S.situacao = 'vencido';
    await page.reload();
    r = await chega(main(page), ['Este link venceu', 'A loja manda um link novo pelo WhatsApp: é só pedir.'], 8000);
    ok(r.ok && (await page.locator('#ad-cpf').count()) === 0, `${w}: o link vencido não mostra o formulário (${umaLinha(r.t)})`);
    await medirTudo(page, w, 'vencido', 'link-vencido');
    ok(S.recusas === 0, `${w}: nenhuma resposta 401/429 (${S.recusas})`);
    ok(erros.length === 0, `${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 2. A CLT: 3 passos, sem a chave Pix no corpo ═════════════════════════════════════════════════════════════════
  for (const w of [320, 1280]) {
    const { ctx, page, erros, S } = await abrir(w, { vinculo: 'clt_5x2' });
    let r = await chega(main(page), ['Passo 1 de 3 · seus dados', 'Olá, Fernanda! Para a admissão, mande seus dados, um documento com foto por este link seguro.'], 8000);
    ok(r.ok, `CLT ${w}: 3 passos e o "Olá" sem a chave Pix (${umaLinha(r.t)})`);
    await preencherDados(page, w);
    await continuar(page);
    await esperarPasso(page, 'documento');
    await mandarLado(page, w, 'doc_frente');
    await mandarLado(page, w, 'doc_verso');
    await continuar(page);
    ok(await esperarPasso(page, 'termo'), `CLT ${w}: do documento direto ao termo`);
    r = await chega(main(page), ['Passo 3 de 3 · opcional']);
    ok(r.ok, `CLT ${w}: o termo é o passo 3 de 3`);
    await page.check('input[name="ad-termo"][value="nao"]');
    await page.getByRole('button', { name: 'Mandar tudo para a loja', exact: true }).click();
    r = await chega(main(page), ['✓ Pronto, Fernanda!'], 8000);
    const { pix: _pix, ...semPix } = CORPO_ESPERADO;
    ok(r.ok && S.corpos.length === 1 && canonico(S.corpos[0]) === canonico({ ...semPix, termoImagem: false }), `CLT ${w}: o corpo vai sem o Pix e com o termo recusado (${umaLinha(JSON.stringify(S.corpos[0]), 300)})`);
    ok(erros.length === 0, `CLT ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 3. A leitura que falha: "Não consegui abrir o link" e "Tentar de novo" ════════════════════════════════════════
  for (const w of [320, 1280]) {
    const { ctx, page, erros, S } = await abrir(w, { leituraFalha: true });
    let r = await chega(main(page), ['Não consegui abrir o link', 'Falha de exemplo', 'Tentar de novo'], 8000);
    ok(r.ok && (await main(page).getAttribute('data-estado')) === 'erro', `leitura falha ${w}: a página diz que não abriu, nunca "venceu" (${umaLinha(r.t)})`);
    await medirTudo(page, w, 'leitura que falhou', 'link-erro');
    S.leituraFalha = false;
    await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(main(page), ['Passo 1 de 4 · seus dados'], 8000);
    ok(r.ok, `leitura falha ${w}: "Tentar de novo" abre o formulário`);
    ok(erros.length === 0, `leitura falha ${w}: sem erro de página (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 4. A recusa do servidor num campo: a página volta ao passo do campo e põe o foco nele ══════════════════════════
  {
    const w = 375;
    const { ctx, page, erros, S } = await abrir(w);
    await preencherDados(page, w);
    await continuar(page);
    await esperarPasso(page, 'documento');
    await mandarLado(page, w, 'doc_frente');
    await mandarLado(page, w, 'doc_verso');
    await continuar(page);
    await esperarPasso(page, 'pix');
    await page.check('input[name="ad-pix-tipo"][value="celular"]');
    await page.fill('#ad-pix-chave', '21999991234');
    await page.check('#ad-pix-consentimento');
    await continuar(page);
    await esperarPasso(page, 'termo');
    await page.check('input[name="ad-termo"][value="quero"]');
    S.recusaNoEnvio = { message: 'O CPF não confere com a Receita.', campo: 'cpf', code: 'ADMISSAO_CPF' };
    await page.getByRole('button', { name: 'Mandar tudo para a loja', exact: true }).click();
    ok(await esperarPasso(page, 'dados'), 'recusa no campo: a página volta ao passo dos dados');
    ok(await focoChega(page, () => document.activeElement?.id === 'ad-cpf'), 'recusa no campo: o foco vai ao CPF');
    const r = await chega(main(page), ['O CPF não confere com a Receita.']);
    ok(r.ok, `recusa no campo: o motivo do servidor aparece no campo (${umaLinha(r.t)})`);
    await medirTudo(page, w, 'recusa no campo', 'link-recusa');
    ok(erros.length === 0, `recusa no campo: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 5. Autoteste: as medidas pegam o defeito que procuram (README, "Acrescentar um roteiro", passo 4) ═════════════
  {
    const { ctx, page } = await abrir(375);
    await chega(main(page), ['Passo 1 de 4']);
    await page.evaluate(() => {
      const m = document.querySelector('main');
      const largo = document.createElement('div');
      largo.id = 'autoteste-largo';
      largo.style.width = '900px';
      largo.textContent = 'largo';
      const vaza = document.createElement('p');
      vaza.id = 'autoteste-vaza';
      vaza.style.width = '60px';
      vaza.textContent = 'Inconstitucionalissimamente';
      const esmagado = document.createElement('p');
      esmagado.id = 'autoteste-esmagado';
      esmagado.style.width = '40px';
      esmagado.textContent = 'um dois três quatro cinco seis';
      // O falso alarme do detector antigo: um `span` com três nós de texto numa linha só (como "{a} · {b}" no JSX).
      const linha = document.createElement('p');
      linha.style.width = '300px';
      const tres = document.createElement('span');
      tres.id = 'autoteste-tres-nos';
      tres.append('R$ 12,50', ' · ', 'R$ 15,00');
      linha.append(tres);
      m.append(largo, vaza, esmagado, linha);
    });
    const m = await medir(page);
    const e = await esmagados(page, 'main');
    ok(m.some((x) => /página|passa/.test(x)), `autoteste: a medida pega o que passa da janela (${m.slice(0, 2).join(' | ')})`);
    ok(m.some((x) => x.startsWith('vaza "Inconstitucional')), `autoteste: a medida pega o texto que vaza da caixa (${m.filter((x) => x.startsWith('vaza')).join(' | ')})`);
    ok(e.some((x) => x.includes('um dois')), `autoteste: o detector pega o texto esmagado (${e.join(' | ')})`);
    ok(!e.some((x) => x.includes('R$ 12,50')), `autoteste: o "R$ 12,50 · R$ 15,00" numa linha só não conta como esmagado (${e.join(' | ')})`);
    const antigo = await esmagadosDoConducao(page, 'main');
    // O detector que os outros roteiros importam (candidatos-conducao.mjs) conta as linhas do mesmo jeito (ERR-1816).
    ok(antigo.some((x) => x.includes('um dois')), `autoteste: o detector do candidatos-conducao pega o texto esmagado (${antigo.join(' | ')})`);
    ok(!antigo.some((x) => x.includes('R$ 12,50')), `autoteste: o detector do candidatos-conducao não acusa o "R$ 12,50 · R$ 15,00" numa linha só (${antigo.join(' | ')})`);
    await ctx.close();
  }
}
