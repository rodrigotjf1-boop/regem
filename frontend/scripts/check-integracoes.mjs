// Confere os textos de Configurações › Aplicativos conectados e do DMS Graph (auditoria de Integrações R1, 29/11/2026):
// a coluna "Recebe" diz EXATAMENTE as permissões concedidas, com uma palavra para cada permissão do catálogo do servidor
// (INT-R1-30); o caminho para religar segue a via da ligação — o clique volta pelo clique (INT-R1-29); e o selo da reserva
// de IA diz o mesmo que o texto quando a empresa não tem chave de IA.
// Uso: npm run check:integracoes
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-integracoes-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const T = await carregar(join(aqui, '..', 'src', 'components', 'integracoes', 'textos.ts'), 'textos.mjs');
  const G = await carregar(join(aqui, '..', 'src', 'components', 'integracoes', 'graph-situacao.ts'), 'graph-situacao.mjs');

  caso('"Recebe": só cupons não vira "cupons e usos"; os dois juntos, sim', () => {
    assert.equal(T.resumoDoAcesso(['cupons.ler'], 'liame').recebe, 'Cupons');
    assert.equal(T.resumoDoAcesso(['cupons.uso.ler'], 'liame').recebe, 'Usos de cupom');
    assert.equal(T.resumoDoAcesso(['pedidos.ler', 'cupons.ler', 'cupons.uso.ler'], 'liame').recebe, 'Pedidos, cupons e usos');
  });

  caso('"Recebe": a disponibilidade do RegeMBoard e a leitura isolada dos avisos de cliente esquecido aparecem', () => {
    assert.equal(T.resumoDoAcesso(['catalogo.ler', 'catalogo.disponibilidade.ler'], 'regemboard').recebe, 'Produtos e adicionais, o que está esgotado');
    assert.equal(T.resumoDoAcesso(['clientes.anonimizacao.ler'], 'liame').recebe, 'Avisos de cliente esquecido');
    assert.equal(T.resumoDoAcesso([], 'liame').recebe, '—');
  });

  caso('as notas de ação continuam (criar cupom, lançar a venda do totem)', () => {
    assert.equal(T.resumoDoAcesso(['pedidos.ler', 'cupons.criar'], 'liame').nota, 'Cria cupom de campanha');
    assert.equal(T.resumoDoAcesso(['totem.catalogo.ler', 'totem.vendas.lancar'], 'gogem').nota, 'Lança as vendas do totem');
    assert.equal(T.resumoDoAcesso(['totem.catalogo.ler', 'totem.vendas.lancar'], 'gogem').recebe, 'Cardápio do totem');
  });

  // ── PC11c (P49, D-PC-48): o resumo do marketing é o que o Liame ENVIA, e a loja para de receber sem revogar ──
  caso('"Recebe e envia": o Liame com o resumo do marketing diz que envia; sem ele, não', () => {
    assert.equal(T.resumoDoAcesso(['pedidos.ler', 'marketing.resumo.enviar'], 'liame').nota, 'Sem criar cupom · envia o resumo do marketing');
    assert.equal(T.resumoDoAcesso(['pedidos.ler', 'cupons.criar', 'marketing.resumo.enviar'], 'liame').nota, 'Cria cupom de campanha · envia o resumo do marketing');
    assert.equal(T.resumoDoAcesso(['pedidos.ler', 'marketing.resumo.enviar'], 'liame').recebe, 'Pedidos');
    assert.equal(T.resumoDoAcesso(['pedidos.ler'], 'liame').nota, 'Sem criar cupom');
  });

  // ── P55 (mig 603): os pedidos de plano pelo Mister também são do bloco "Envia ao Regem" e se tiram sem revogar ──
  caso('os pedidos de plano pelo Mister entram na nota, nunca no "Recebe"', () => {
    assert.equal(T.resumoDoAcesso(['pedidos.ler', 'marketing.plano.atender'], 'liame').nota, 'Sem criar cupom · atende os pedidos de plano');
    assert.equal(
      T.resumoDoAcesso(['pedidos.ler', 'marketing.resumo.enviar', 'marketing.plano.atender'], 'liame').nota,
      'Sem criar cupom · envia o resumo do marketing · atende os pedidos de plano',
    );
    assert.equal(T.resumoDoAcesso(['pedidos.ler', 'marketing.plano.atender'], 'liame').recebe, 'Pedidos');
    assert.equal(T.TEXTO_ESCOPO['marketing.plano.atender'].rotulo, 'Buscar os pedidos de plano que você faz ao Mister');
  });

  caso('os avisos ao Mister (mig 671) vão na nota de quem os envia, e não no que recebe', () => {
    const AVISOS = 'mister.propostas.enviar';
    for (const app of ['orzuni', 'regemboard', 'regemcast']) {
      assert.deepEqual(T.resumoDoAcesso(['catalogo.ler', AVISOS], app), { recebe: 'Produtos e adicionais', nota: 'Envia avisos ao Mister' });
      assert.equal(T.resumoDoAcesso(['catalogo.ler'], app).nota, null);
    }
    assert.equal(T.resumoDoAcesso(['totem.catalogo.ler', 'totem.vendas.lancar', AVISOS], 'gogem').nota, 'Lança as vendas do totem · envia avisos ao Mister');
    assert.equal(T.resumoDoAcesso(['totem.catalogo.ler', AVISOS], 'gogem').nota, 'Envia avisos ao Mister');
  });

  caso('a frase dos avisos ao Mister é a mesma que o presidente lê ao autorizar', () => {
    const regras = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'integracao-api', 'autorizacao-clique.regras.ts'), 'utf8').replace(/'\s*\+\s*'/g, '');
    const t = T.TEXTO_ESCOPO['mister.propostas.enviar'];
    assert.ok(regras.includes(t.rotulo), 'rótulo diferente do servidor');
    assert.ok(regras.includes(t.texto), 'frase diferente da do servidor');
  });

  caso('"Parar de receber": a lista da tela é a mesma do servidor e o corpo leva só a permissão', () => {
    const servico = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'integracao-api', 'autorizacao-loja.service.ts'), 'utf8');
    const m = /export const PERMISSOES_QUE_A_LOJA_TIRA = \[([^\]]*)\] as const;/.exec(servico);
    assert.ok(m, 'PERMISSOES_QUE_A_LOJA_TIRA não achada no serviço');
    const doServidor = [...m[1].matchAll(/'([a-z0-9.]+)'/g)].map((x) => x[1]).sort();
    assert.deepEqual(Object.keys(T.PARAR_DE_RECEBER).sort(), doServidor);
    for (const t of Object.values(T.PARAR_DE_RECEBER)) assert.ok(t.botao && t.titulo && t.texto && t.confirmar && t.feito);
    const pagina = readFileSync(join(aqui, '..', 'src', 'app', 'integracoes', 'page.tsx'), 'utf8');
    assert.match(pagina, /api\.post\(`\/aplicativos-conectados\/\$\{acesso\.id\}\/parar-de-receber`, \{ permissao \}\)/);
  });

  caso('toda permissão do catálogo do servidor tem a sua palavra (nenhuma some da coluna)', () => {
    const fonte = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'integracao-api', 'escopos.ts'), 'utf8');
    const bloco = fonte.slice(fonte.indexOf('export const ESCOPOS_INTEGRACAO = ['), fonte.indexOf('] as const;'));
    const escopos = [...bloco.matchAll(/'([a-z0-9.]+)'/g)].map((m) => m[1]);
    assert.ok(escopos.length >= 19, `achei só ${escopos.length} permissões no escopos.ts`);
    const sem = escopos.filter((e) => !(e in T.RESUMO_DA_PERMISSAO));
    assert.deepEqual(sem, [], `permissões sem palavra em RESUMO_DA_PERMISSAO: ${sem.join(', ')}`);
  });

  const clique = { via: 'clique' };
  const token = { via: 'distribuicao' };
  caso('religar: a ligação de empresa feita pelo clique manda ao aplicativo, não ao suporte', () => {
    const app = (acessos) => ({ cliente: 'regemcast', rotulo: 'RegemCast', abrangencia: 'empresa', acessos });
    assert.match(T.comoMudar(app([clique])), /comece pelo RegemCast/);
    assert.match(T.comoMudar(app([token])), /fale com o suporte/);
  });

  caso('revogar o GoGeM: a volta é pelo clique quando a ligação veio dele; pelo token quando veio da distribuição', () => {
    const app = { cliente: 'gogem', acessos: [] };
    assert.match(T.fraseAoRevogar(app, clique), /ligue de novo pelo GoGeM/);
    assert.match(T.fraseAoRevogar(app, token), /token novo/);
    assert.equal(T.fraseAoRevogar({ cliente: 'liame' }, clique), undefined);
  });

  const mes = new Date().toISOString().slice(0, 7);
  const graph = (reservaIa) => ({ ligacao: { franquia: { mes, usados: 500, total: 500, em: '', doMesAtual: true } }, reservaIa });
  caso('franquia do Graph esgotada SEM chave de IA: o selo não diz "IA da empresa"', () => {
    const r = G.quemLeAgora(graph(false));
    assert.match(r.selo, /^Cliente escreve até /);
    assert.match(r.texto, /pede para o cliente escrever/);
  });
  caso('controle: com a chave de IA, o selo e o texto dizem "IA da empresa"', () => {
    const r = G.quemLeAgora(graph(true));
    assert.match(r.selo, /^IA da empresa até /);
    assert.match(r.texto, /IA da empresa/);
  });

  // ── INT-R1-92: a releitura que falha de passagem não apaga a lista nem os cartões (V37, LIC-852) ──
  const L = await carregar(join(aqui, '..', 'src', 'lib', 'leitura-guardada.ts'), 'leitura-guardada.mjs');
  caso('INT-R1-92: a lista de Aplicativos conectados guarda a última leitura na falha de passagem; a recusa invalida', () => {
    for (const st of [null, 0, 408, 429, 500, 502, 503]) assert.equal(L.listaDepoisDaFalha(st, true), 'guarda', `status ${st}`);
    // sem lista boa: a página do erro (com "Tentar de novo"), como antes
    assert.equal(L.listaDepoisDaFalha(503, false), 'erro');
    assert.equal(L.listaDepoisDaFalha(403, true), 'sem_acesso');
    assert.equal(L.listaDepoisDaFalha(404, true), 'so_nuvem');
    assert.equal(L.listaDepoisDaFalha(401, true), 'sessao');
    assert.equal(L.listaDepoisDaFalha(400, true), 'erro');
    assert.equal(L.statusDaFalha({ status: 503 }), 503);
    assert.equal(L.statusDaFalha(new TypeError('Failed to fetch')), null);
    // revogar o A: só o A fica "a conferir"; revogar em todas as lojas: os ativos do aplicativo
    const app = { acessos: [{ id: 'A', ativo: true }, { id: 'B', ativo: true }, { id: 'C', ativo: false }] };
    assert.deepEqual(L.idsAConferir(app, 'A'), ['A']);
    assert.deepEqual(L.idsAConferir(app, null), ['A', 'B']);
    // a página usa a regra e não troca mais a lista pelo erro em qualquer falha
    const pagina = readFileSync(join(aqui, '..', 'src', 'app', 'integracoes', 'page.tsx'), 'utf8');
    assert.match(pagina, /listaDepoisDaFalha\(statusDaFalha\(e\), temListaBoa\.current\)/);
    assert.match(pagina, /await carregar\(idsAConferir\(app, acesso\?\.id \?\? null\)\)/);
    assert.match(pagina, /await carregar\(\[acesso\.id\]\)/);
    assert.match(pagina, /aConferir\.has\(l\.acesso\.id\) \? \(\s*<Selo tom="aviso">a conferir<\/Selo>/);
    assert.doesNotMatch(pagina, /else setEstado\(\{ fase: 'erro', mensagem: e instanceof Error \? e\.message/);
  });

  caso('INT-R1-92: o cartão do DMS Graph e o do Orzuni somem só quando o servidor diz que não estão liberados', () => {
    const rec = { recusada: true };
    const passou = { recusada: false };
    // a releitura que falha de passagem mantém o cartão, com o aviso; depois de uma mudança, "a conferir"
    assert.deepEqual(L.cartaoDoRecurso(true, passou), { mostra: 'cartao', aviso: 'desatualizado' });
    assert.deepEqual(L.cartaoDoRecurso(true, passou, true), { mostra: 'cartao', aviso: 'a_conferir' });
    assert.deepEqual(L.cartaoDoRecurso(true, null, true), { mostra: 'cartao', aviso: null });
    assert.deepEqual(L.cartaoDoRecurso(true, null), { mostra: 'cartao', aviso: null });
    // a primeira leitura que falha: "não deu para ler", com "Tentar de novo" — não some como se não estivesse liberado
    assert.deepEqual(L.cartaoDoRecurso(null, passou), { mostra: 'nao_lido', aviso: null });
    assert.deepEqual(L.cartaoDoRecurso(null, null), { mostra: 'nada', aviso: null });
    // some: o servidor disse "não liberado", ou recusou
    assert.deepEqual(L.cartaoDoRecurso(false, null), { mostra: 'nada', aviso: null });
    assert.deepEqual(L.cartaoDoRecurso(false, passou), { mostra: 'nada', aviso: null });
    assert.deepEqual(L.cartaoDoRecurso(null, rec), { mostra: 'nada', aviso: null });
    assert.match(L.fraseDoAviso('a_conferir', 'Orzuni'), /A mudança foi feita, mas não deu para reler a situação do Orzuni/);
    assert.match(L.fraseDoAviso('desatualizado', 'DMS Graph'), /Não deu para atualizar a situação do DMS Graph agora/);
    // os dois cartões usam a regra e a situação guardada (antes: `.catch(() => setS(null))` apagava o cartão e a janela)
    const graph = readFileSync(join(aqui, '..', 'src', 'components', 'integracoes', 'graph-clique.tsx'), 'utf8');
    const orzuni = readFileSync(join(aqui, '..', 'src', 'components', 'integracoes', 'orzuni-clique.tsx'), 'utf8');
    assert.match(graph, /cartaoDoRecurso\(s \? s\.ligado : null, falha, aConferir\)/);
    assert.match(graph, /onMudou=\{relerDepoisDeMudar\} aviso=\{cartao\.aviso\} aoTentarDeNovo=\{reler\}/);
    assert.doesNotMatch(graph, /graphCliqueSituacao\(\)[\s\S]{0,80}\.catch\(\(\) => setS\(null\)\)/);
    const doCartao = orzuni.slice(orzuni.indexOf('export function OrzuniIntegracao'), orzuni.indexOf('export function AtalhoOrzuni'));
    assert.match(doCartao, /cartaoDoRecurso\(s \? s\.liberado : null, falha, aConferir\)/);
    assert.match(doCartao, /onMudou=\{relerDepoisDeMudar\} aviso=\{cartao\.aviso\} aoTentarDeNovo=\{reler\}/);
    assert.doesNotMatch(doCartao, /setS\(null\)/);
    // a situação guardada: a falha passageira mantém a anterior (valorDepois), a recusa esquece, só a mais nova pinta
    const hook = readFileSync(join(aqui, '..', 'src', 'components', 'integracoes', 'situacao-guardada.ts'), 'utf8');
    assert.match(hook, /setS\(\(antes\) => valorDepois\(antes, l\)\)/);
    assert.match(hook, /useRef\(soAMaisNova\(\)\)\.current/);
  });

  caso('INT-R1-94: a franquia do Graph (uma só: fotos, documentos e áudios) não se chama "fotos"', () => {
    // um áudio ouvido conta 1 na franquia: a ajuda não pode dizer "1 de 500 fotos"
    const umAudio = { ligacao: { franquia: { mes, usados: 1, total: 500, em: '', doMesAtual: true } }, reservaIa: true };
    const r = G.quemLeAgora(umAudio);
    assert.doesNotMatch(r.texto, /\d+ de \d+ fotos/);
    assert.match(r.texto, /1 de 500 da franquia do mês, que soma fotos, documentos e áudios/);
    assert.equal(G.NOME_DA_FRANQUIA, 'Fotos, documentos e áudios');
    assert.match(G.FRANQUIA_SEM_USO, /nenhuma foto, documento ou áudio/);
    // o medidor usa o nome único — no cartão E no Mister (antes: "Fotos lidas" e "Fotos e áudios lidos")
    const cartao = readFileSync(join(aqui, '..', 'src', 'components', 'integracoes', 'graph-clique.tsx'), 'utf8');
    assert.match(cartao, /const nome = NOME_DA_FRANQUIA;/);
    assert.doesNotMatch(cartao, /nome = 'Fotos lidas'|Neste mês, o DMS Graph ainda não leu nenhuma foto/);
    const mister = readFileSync(join(aqui, '..', 'src', 'components', 'mister', 'fotos-e-audios.tsx'), 'utf8');
    assert.match(mister, /<Franquia f=\{f\} \/>/);
    assert.doesNotMatch(mister, /Fotos e áudios lidos/);
  });

  caso('INT-R1-95: o "Pedir mais" recusado diz que a empresa CONTINUA ligada, não "não foi ligada"', () => {
    const mais = G.tituloDaVolta(true);
    assert.equal(mais.titulo, 'A empresa continua ligada ao DMS Graph');
    assert.doesNotMatch(mais.titulo + ' ' + mais.nota, /não foi ligada/);
    assert.match(mais.nota, /já estava liberado segue igual/);
    // a primeira ligação recusada: aí sim, "não foi ligada"
    assert.equal(G.tituloDaVolta(false).titulo, 'A empresa não foi ligada ao DMS Graph');
    // sem a resposta do servidor (a leitura falhou, a sessão terminou, a rede caiu): não afirma nenhum dos dois
    for (const v of [null, undefined]) {
      const t = G.tituloDaVolta(v);
      assert.doesNotMatch(t.titulo, /não foi ligada|continua ligada/);
    }
    // a página usa o que o servidor devolveu, não o título fixo de antes
    const volta = readFileSync(join(aqui, '..', 'src', 'app', 'integracoes', 'graph', 'volta', 'page.tsx'), 'utf8');
    assert.match(volta, /tituloDaVolta\(falha\.continuaLigada\)/);
    assert.match(volta, /continuaLigada: typeof r\?\.continuaLigada === 'boolean' \? r\.continuaLigada : null/);
    assert.doesNotMatch(volta, /<b[^>]*>A empresa não foi ligada ao DMS Graph<\/b>/);
  });

  // ── auditoria de Integrações, rodada 2 (04/12/2026): os cartões de Delivery › Configurações › Integrações ──
  const C = await carregar(join(aqui, '..', 'src', 'lib', 'cartoes-de-integracao.ts'), 'cartoes-de-integracao.mjs');
  const painel = readFileSync(join(aqui, '..', 'src', 'components', 'delivery', 'config-panel.tsx'), 'utf8');

  caso('INT-R1-61/64: o "Salvar" do Cardápio Web na EDIÇÃO não manda o ambiente nem a loja (o servidor mantém os gravados)', () => {
    const ligada = { canal: 'cardapio_web', ativo: true, unidadeId: 'loja-A', merchantId: '59412', temToken: true };
    // a lista de lojas da tela ainda não chegou (ou falhou): nada de loja; e nada de "producao" por conta própria
    assert.deepEqual(C.corpoDoSalvarCw(ligada, { apiKey: '', codigoLoja: '59412' }, null), { apiKey: '', codigoLoja: '59412' });
    // com a lista já lida (a loja do topo é a B): também não vai — só a escolha expressa mudaria a loja
    assert.deepEqual(C.corpoDoSalvarCw(ligada, { apiKey: 'tk', codigoLoja: '59412' }, 'loja-B'), { apiKey: 'tk', codigoLoja: '59412' });
    // a ligação NOVA: produção (a conta real, como antes) e a loja escolhida, se já se sabe
    const nova = { canal: 'cardapio_web', ativo: false, unidadeId: null, merchantId: null, temToken: false };
    assert.deepEqual(C.corpoDoSalvarCw(nova, { apiKey: 'tk', codigoLoja: '1' }, 'loja-B'), { apiKey: 'tk', codigoLoja: '1', ambiente: 'producao', unidadeId: 'loja-B' });
    assert.deepEqual(C.corpoDoSalvarCw(nova, { apiKey: 'tk', codigoLoja: '1' }, null), { apiKey: 'tk', codigoLoja: '1', ambiente: 'producao' });
    // o cartão usa a regra (antes: `ambiente` fixo em 'producao' e `unidadeId: unidadeSel || undefined`)
    assert.match(painel, /cardapioWebSalvarChave\(corpoDoSalvarCw\(it, \{ apiKey: tokenV, codigoLoja: merchantId \}, unidadeSel \|\| null\)\)/);
    assert.doesNotMatch(painel, /useState\('producao'\)/);
  });

  caso('INT-R1-67: depois de "Desativar", o cartão do iFood mostra a remoção pendente e não deixa "Desativar" habilitado', () => {
    const conectado = { canal: 'ifood', ativo: true, pedidoStatus: 'conectado' };
    assert.deepEqual(C.cartaoDoIfood(conectado, null), { mostra: 'conectado', podeDesativar: true });
    // a ação gravou: vale já, antes de a lista relida chegar
    assert.deepEqual(C.cartaoDoIfood(conectado, 'pendente_remocao'), { mostra: 'remocao', podeDesativar: false });
    // a lista relida com a remoção pendente
    assert.deepEqual(C.cartaoDoIfood({ canal: 'ifood', ativo: false, pedidoStatus: 'pendente_remocao' }, null), { mostra: 'remocao', podeDesativar: false });
    // solicitar: pendente (pode desativar), e o "por fora" sem pedido segue como antes
    assert.deepEqual(C.cartaoDoIfood({ canal: 'ifood', ativo: false, pedidoStatus: null }, 'pendente'), { mostra: 'pendente', podeDesativar: true });
    assert.deepEqual(C.cartaoDoIfood({ canal: 'ifood', ativo: false, pedidoStatus: null }, null), { mostra: 'solicitar', podeDesativar: false });
    // o cartão usa a regra e relê a lista depois de desativar (antes: só a mensagem, o cartão seguia "conectado")
    assert.match(painel, /cartaoDoIfood\(it, ifoodLocal\)/);
    assert.match(painel, /setIfoodLocal\('pendente_remocao'\);\s*aoMudar\?\.\(\);/);
    assert.match(painel, /\{cartaoIfood\.podeDesativar \? \(/);
    assert.match(painel, /<IntegracaoCard it=\{itemAberto\} onSalvar=\{onSalvar\} pode=\{pode\} aoMudar=\{aoTentarDeNovo\} \/>/);
  });

  // ── auditoria de Integrações R1 (d8e23ffe, 08/12/2026), frente C: o "Não é minha" do cartão da 99 ──
  const V = await carregar(join(aqui, '..', 'src', 'lib', 'vinculo-da-99.ts'), 'vinculo-da-99.mjs');

  caso('INT-R1-93: a recusa leva o id e a versão da candidata EXIBIDA (antes: corpo vazio, o servidor apagava a que estivesse lá)', () => {
    const norte = { appShopId: 'shop-norte', nome: 'Unidade Norte', addr: 'Rua A', recebidoEm: 1765200000000 };
    assert.deepEqual(V.corpoDaRecusaDa99(norte), { appShopId: 'shop-norte', recebidoEm: 1765200000000 });
    // a candidata de antes da versão (sem recebidoEm): só o id
    assert.deepEqual(V.corpoDaRecusaDa99({ appShopId: 'shop-velha', nome: 'Velha' }), { appShopId: 'shop-velha' });
    assert.deepEqual(V.corpoDaRecusaDa99({ appShopId: 'x', recebidoEm: 'ontem' }), { appShopId: 'x' });
    // o cartão manda o corpo da regra (antes: `food99RecusarBind()` sem nada e `body: '{}'`)
    assert.match(painel, /api\.food99RecusarBind\(corpoDaRecusaDa99\(candidata\)\)/);
    const apiTs = readFileSync(join(aqui, '..', 'src', 'lib', 'api.ts'), 'utf8');
    assert.match(apiTs, /food99RecusarBind: \(corpo: \{ appShopId: string; recebidoEm\?: number \}\) =>\s*req\('\/integracoes\/99food\/recusar-bind', \{ method: 'POST', body: JSON\.stringify\(corpo\) \}\)/);
    // a porta aceita exatamente estes dois campos (o DTO do servidor)
    const controller = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'integracoes', 'food99', 'food99.controller.ts'), 'utf8');
    const dto = controller.slice(controller.indexOf('export class RecusarBind99Dto'), controller.indexOf('}', controller.indexOf('export class RecusarBind99Dto')));
    assert.deepEqual([...dto.matchAll(/^\s+(\w+)[!?]:/gm)].map((m) => m[1]), ['appShopId', 'recebidoEm']);
  });

  caso('INT-R1-93: a candidata que mudou (409) relê o cartão e diz a de agora; a recusa repetida não diz "descartei"', () => {
    const sul = { appShopId: 'shop-sul', nome: 'Unidade Sul' };
    const mudou = V.resultadoDaRecusaDa99({ appShopId: 'shop-norte', nome: 'Unidade Norte' }, {
      erro: { status: 409, code: 'CANDIDATA_MUDOU', message: 'A loja aguardando a sua confirmação mudou: agora é Unidade Sul. Confira antes de responder.' },
    });
    assert.deepEqual(mudou, { tipo: 'mudou', texto: 'A loja aguardando a sua confirmação mudou: agora é Unidade Sul. Confira antes de responder.' });
    assert.deepEqual(V.resultadoDaRecusaDa99(sul, { resposta: { ok: true } }), {
      tipo: 'feito',
      texto: 'Ok, descartei a loja Unidade Sul. Clique em "Conectar com 99Food" de novo se precisar.',
    });
    assert.equal(V.resultadoDaRecusaDa99(sul, { resposta: { ok: true, jaSemCandidata: true } }).tipo, 'ja_sem');
    assert.match(painel, /if \(r\.tipo === 'mudou'\) \{\s*setF99Msg\(r\.texto\);\s*await carregarStatusF99\(\);/);
    // o botão citado no texto existe no cartão (V65)
    assert.match(painel, />Conectar com 99Food<\/Button>/);
  });

  caso('INT-R1-96: a recusa que falha AVISA, mantém a candidata e oferece "Tentar de novo" (antes: `catch {}` calado)', () => {
    const r = V.resultadoDaRecusaDa99({ appShopId: 'shop-norte', nome: 'Filial Norte' }, { erro: { status: 503, message: 'Erro 503' } });
    assert.deepEqual(r, { tipo: 'falhou', texto: 'Não consegui descartar a loja Filial Norte agora (Erro 503). Ela continua aguardando a sua resposta.' });
    assert.equal(V.resultadoDaRecusaDa99({ appShopId: 'shop-norte' }, { erro: {} }).texto, 'Não consegui descartar a loja shop-norte agora (sem resposta do servidor). Ela continua aguardando a sua resposta.');
    assert.doesNotMatch(painel, /catch \{ \/\* ignore \*\/ \}/);
    assert.match(painel, /setF99Recusa\(\{ appShopId: candidata\.appShopId, texto: r\.texto \}\)/);
    assert.match(painel, /f99Recusa && f99Recusa\.appShopId === f99Status\.pendingBind\.appShopId && \(\s*<div role="alert"/);
    assert.match(painel, /onClick=\{\(\) => void recusarF99\(\)\}>Tentar de novo<\/Button>/);
  });

  console.log(`check-integracoes: ${n} casos OK`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
