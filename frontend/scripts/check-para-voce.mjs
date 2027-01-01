// Confere as contas puras de Mister › Para você (`src/lib/para-voce.ts`, protótipo `regem-mister-para-voce`): o prazo escrito no fuso da
// loja (de noite, com o computador em UTC, o dia é o da loja — V46), "no último dia com folga" pela MESMA régua do servidor (V74), o
// negrito do WhatsApp que não aparece na tela, quando a resposta cabe num aviso, o custo do mês e o endereço do cartão na API. E as da
// conversa com o Mister (`src/lib/conversa-do-mister.ts`): a página nova e a antiga, o texto com link e negrito, o dia de cada mensagem.
// E o que a tela escreve com o quadro das áreas (`src/lib/quadro-das-areas.ts`) e com o que ele aprendeu da pessoa (`src/lib/perfil-do-mister.ts`).
// Uso: npm run check:para-voce
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-para-voce-'));
const gravar = (arquivo, nome, trocas = []) => {
  let js = ts.transpileModule(readFileSync(arquivo, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  for (const [de, para] of trocas) js = js.split(de).join(para);
  writeFileSync(join(tmp, nome), js);
};

try {
  gravar(join(front, 'lib', 'hoje-na-loja.ts'), 'hoje-na-loja.mjs');
  gravar(join(front, 'lib', 'para-voce.ts'), 'para-voce.mjs', [["'./hoje-na-loja'", "'./hoje-na-loja.mjs'"]]);
  const p = await import(pathToFileURL(join(tmp, 'para-voce.mjs')).href);

  // 22h30 de sexta, 18/12/2026, em São Paulo: em UTC já é sábado, 19/12.
  const noite = new Date('2026-12-19T01:30:00Z');
  assert.equal(p.diaEscrito('2026-12-18', noite), 'hoje');
  assert.equal(p.diaEscrito('2026-12-19', noite), 'amanhã');
  assert.equal(p.diaEscrito('2026-12-17', noite), 'ontem');
  assert.match(p.diaEscrito('2026-12-24', noite), /^qui\.? 24\/12$/);
  assert.match(p.diaEscrito('2027-01-05', noite), /^ter\.? 05\/01\/2027$/, 'outro ano: com o ano');
  assert.equal(p.instanteEscrito('2026-12-19T02:10:00Z', noite), 'hoje, às 23:10');
  assert.equal(p.instanteEscrito('2026-12-19T03:05:00Z', noite), 'amanhã, às 00:05');
  assert.equal(p.instanteEscrito(null, noite), '—');
  assert.equal(p.instanteEscrito('não é data', noite), '—');

  assert.equal(p.prazoEscrito('2026-12-18', noite), 'hoje');
  assert.equal(p.prazoEscrito('2026-12-17', noite), 'ontem (já passou)');
  assert.equal(p.prazoEscrito('2026-12-19T01:29:00Z', noite), 'hoje, às 22:29 (já passou)');
  assert.equal(p.prazoEscrito('2026-12-19T01:45:00Z', noite), 'hoje, às 22:45');

  // "No último dia com folga": só com um dia, e depois de amanhã — como o serviço aceita.
  assert.equal(p.temUltimoDia('2026-12-20', noite), true);
  assert.equal(p.temUltimoDia('2026-12-19', noite), false, 'amanhã já é o "amanhã de manhã"');
  assert.equal(p.temUltimoDia('2026-12-20T12:00:00Z', noite), false, 'um instante não é um dia');
  assert.equal(p.temUltimoDia(null, noite), false);
  const servico = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'mister', 'mister-para-voce.service.ts'), 'utf8');
  assert.match(servico, /quando === 'ultimo_dia'\s*&&\s*c\.ate\?\.length === 10\s*&&\s*c\.ate > somarDias\(hojeISO\(\), 1\)/, 'a régua do servidor mudou: acerte `temUltimoDia` junto');

  assert.equal(p.semNegrito('*Pedido 2051*\nParado há *24* min'), 'Pedido 2051\nParado há 24 min');
  assert.equal(p.semNegrito('3 * 4 = 12'), '3 * 4 = 12');

  assert.equal(p.cabeNoAviso([{ texto: 'Certo.' }]), true);
  assert.equal(p.cabeNoAviso([{ texto: 'Certo.', botoes: [{ id: 'a', titulo: 'b' }] }]), false, 'com botão, nunca some sozinho');
  assert.equal(p.cabeNoAviso([{ texto: 'Veja', link: { titulo: 'a', url: 'b' } }]), false);
  assert.equal(p.cabeNoAviso([{ texto: 'duas\nlinhas' }]), false);
  assert.equal(p.cabeNoAviso([{ texto: 'x'.repeat(141) }]), false);
  assert.equal(p.cabeNoAviso([{ texto: 'a' }, { texto: 'b' }]), false);
  assert.equal(p.cabeNoAviso([]), false);

  assert.equal(p.linkDaConversa('+55 21 5555-0100'), 'https://wa.me/552155550100');
  assert.equal(p.linkDaConversa(null), null);
  assert.equal(p.linkDaConversa('123'), null);

  assert.match(p.custoDoMes(0), /ainda não gastou/);
  assert.match(p.custoDoMes(Number.NaN), /ainda não gastou/);
  assert.match(p.custoDoMes(0.004), /menos de US\$\s0,01/);
  assert.match(p.custoDoMes(1.234), /cerca de US\$\s1,23 da chave/);
  // Com o dólar do Banco Central, em reais: o que é menos de um centavo de dólar pode ser mais de um centavo de real.
  assert.match(p.custoDoMes(1.234, 7.005), /cerca de R\$\s7,0[01] da chave/);
  assert.match(p.custoDoMes(0.004, 0.0227), /cerca de R\$\s0,02 da chave/);
  assert.match(p.custoDoMes(0.001, 0.0057), /menos de R\$\s0,01/);
  assert.match(p.custoDoMes(1.234, null), /US\$\s1,23/);

  assert.equal(p.esperandoVoce(1), '1 esperando você');
  assert.equal(p.esperandoVoce(120), '99+ esperando você');
  assert.equal(p.rotaDoItem('aviso:abc', 'agora-nao'), '/mister/para-voce/itens/aviso%3Aabc/agora-nao');
  assert.equal(p.rotaDoItem('aviso:abc'), '/mister/para-voce/itens/aviso%3Aabc');

  // As situações da tela são as do servidor, na mesma ordem.
  const doServidor = /SITUACOES = \[([^\]]+)\]/.exec(readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'mister', 'mister-para-voce.ts'), 'utf8'))[1].match(/'([^']+)'/g).map((x) => x.slice(1, -1));
  assert.deepEqual(p.SITUACOES.map((s) => s.v), doServidor);
  // E de onde vem cada cartão, também: a fonte que a tela não conhece passaria calada.
  const fontes = (arquivo, antes) => new RegExp(`${antes}([^;]+);`).exec(readFileSync(arquivo, 'utf8'))[1].match(/'([^']+)'/g).join(' ');
  assert.equal(
    fontes(join(front, 'lib', 'para-voce.ts'), '\\n  fonte:'),
    fontes(join(aqui, '..', '..', 'backend', 'src', 'modules', 'mister', 'mister-para-voce.ts'), 'export type FonteDoCartao ='),
    'as fontes do cartão são as do servidor',
  );
  // ── A conversa com o Mister na tela ──
  gravar(join(front, 'lib', 'conversa-do-mister.ts'), 'conversa.mjs', [["'./hoje-na-loja'", "'./hoje-na-loja.mjs'"], ["'./para-voce'", "'./para-voce.mjs'"]]);
  const c = await import(pathToFileURL(join(tmp, 'conversa.mjs')).href);
  const msg = (n, o = {}) => ({ id: `t:${n}`, de: 'mister', onde: 'tela', em: `2026-12-19T01:00:0${n}.000000Z`, texto: `m${n}`, ...o });
  const pagina = (ns, o = {}) => ({ nome: 'Ana', ligado: true, disponivel: true, mensagens: ns.map((n) => msg(n)), haMais: false, respondendo: false, ...o });
  const ids = (x) => x.mensagens.map((m) => m.id).join(' ');
  assert.equal(ids(c.comAPaginaNova(null, pagina([3, 4]))), 't:3 t:4');
  // A página nova manda do começo dela em diante; as antigas que a pessoa abriu ficam, e o "há mais" é o delas.
  const juntas = c.comAPaginaNova(pagina([1, 2, 3, 4], { haMais: false }), pagina([3, 5], { haMais: true, respondendo: true }));
  assert.equal(ids(juntas), 't:1 t:2 t:3 t:5');
  assert.deepEqual([juntas.haMais, juntas.respondendo], [false, true]);
  assert.equal(c.comAPaginaNova(pagina([3, 4]), pagina([3, 4], { haMais: true })).haMais, true, 'sem antigas abertas, vale o da página nova');
  // Desligou e ligou de novo: a conversa voltou vazia, e nada de antes fica na tela.
  assert.equal(ids(c.comAPaginaNova(pagina([1, 2]), pagina([]))), '');
  const antiga = c.comAPaginaAntiga(pagina([3, 4], { haMais: true, respondendo: true }), pagina([1, 2, 3]));
  assert.equal(ids(antiga), 't:1 t:2 t:3 t:4', 'nada se repete');
  assert.deepEqual([antiga.haMais, antiga.respondendo], [false, true]);

  const pedacos = (t) => c.emPedacos(t).map((x) => `${x.tipo}:${x.v}`);
  assert.deepEqual(pedacos('Vendeu *R$ 10* (veja https://app.exemplo.com/a?b=1).'), ['texto:Vendeu ', 'forte:R$ 10', 'texto: (veja ', 'link:https://app.exemplo.com/a?b=1', 'texto:).']);
  assert.deepEqual(pedacos('📷 _Vi:_ um freezer'), ['texto:📷 ', 'leve:Vi:', 'texto: um freezer']);
  assert.deepEqual(pedacos('o arquivo meu_teste_novo.csv'), ['texto:o arquivo meu_teste_novo.csv'], 'o traço de baixo no meio da palavra não é itálico');
  assert.deepEqual(pedacos('http://sem-cadeado.com e javascript:alert(1)'), ['texto:http://sem-cadeado.com e javascript:alert(1)'], 'só https vira link');
  assert.deepEqual(pedacos('3 * 4 = 12\n*a\nb*'), ['texto:3 * 4 = 12\n*a\nb*']);
  assert.deepEqual(pedacos(''), []);

  // 01:00 UTC de 19/12 ainda é 22h de 18/12 na loja.
  const dias = c.porDia([msg(1, { em: '2026-12-18T02:59:59.999999Z' }), msg(2, { em: '2026-12-18T03:00:00.000001Z' }), msg(3)], noite);
  assert.deepEqual(dias.map((d) => [d.rotulo, d.mensagens.length]), [['ontem', 1], ['hoje', 2]]);
  assert.equal(c.horaDaMensagem('2026-12-19T01:00:03.000000Z'), '22:00');
  const teto = /pergunta: (\d+)/.exec(readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'mister', 'mister-agente.regras.ts'), 'utf8'));
  assert.equal(c.LETRAS_POR_MENSAGEM, Number(teto?.[1]), 'o limite de letras da tela é o do servidor');

  // O quadro das áreas: o que não tem dado e o que não deu para ler nunca se leem como "em dia".
  gravar(join(front, 'lib', 'quadro-das-areas.ts'), 'quadro.mjs', [["'./para-voce'", "'./para-voce.mjs'"]]);
  const q = await import(pathToFileURL(join(tmp, 'quadro.mjs')).href);
  const [pede, emDia, semDado] = q.FILTROS_DAS_AREAS;
  assert.deepEqual(['pede', 'ok', 'sem', 'nao_li'].map((s) => [pede.tem(s), emDia.tem(s), semDado.tem(s)].map(Number).join('')), ['100', '010', '001', '001']);
  const area = (situacao, proxima = null) => ({ situacao, proxima });
  assert.equal(q.linhaDeBaixo(area('nao_li', { dia: null, texto: 'amanhã' })), 'Não quer dizer que está em dia');
  assert.equal(q.linhaDeBaixo(area('sem')), 'Toque para ver o que falta');
  assert.equal(q.linhaDeBaixo(area('ok')), 'Sem data marcada');
  assert.throws(() => q.lerQuadro({ areas: [] }), 'sem a hora da leitura não é um quadro');
  assert.throws(() => q.lerQuadro(null));

  // O que ele aprendeu de mim. A resposta em outro formato é erro de leitura, nunca "nada".
  gravar(join(front, 'lib', 'perfil-do-mister.ts'), 'perfil.mjs', [["'./hoje-na-loja'", "'./hoje-na-loja.mjs'"]]);
  const f = await import(pathToFileURL(join(tmp, 'perfil.mjs')).href);
  assert.throws(() => f.lerPerfil({}));
  assert.throws(() => f.lerPerfil(null));
  assert.equal(f.diaMes('2026-12-19T01:30:00Z', noite), '18/12', 'o dia é o da loja');
  assert.equal(f.diaMes('2025-12-09', noite), '09/12/2025');
  assert.equal(f.quantasVezes({ vezes: 9, de: 11, provaDesde: '2026-11-20' }, noite), '9 de 11 vezes, desde 20/11');
  assert.equal(f.saiLogo('2027-01-02', noite), null);
  assert.equal(f.saiLogo('2027-01-01', noite), 'sai em 01/01/2027 se você não responder');
  const perceber = (o = {}) => ({ ligado: true, podeLigar: true, ultimaEm: null, falhouEm: null, ...o });
  const poucas = (o = {}) => f.emPoucasPalavras({ retrato: null, perceber: perceber(), disse: [], percebi: [], ...o }, noite);
  assert.equal(poucas().texto, 'Ainda é cedo para dizer.');
  assert.equal(poucas({ disse: [1] }).texto, 'Ainda é cedo para um resumo.');
  assert.match(poucas({ perceber: perceber({ ligado: false }) }).notas.join(' '), /Perceber o meu jeito/);
  assert.equal(poucas({ perceber: perceber({ ligado: false, podeLigar: false }) }).notas.join(' '), 'Quem liga é o presidente da empresa.');
  const retrato = { texto: 'Você prefere de manhã.', em: '2026-12-17T06:40:00Z' };
  assert.match(poucas({ retrato }).notas.join(' '), /^Escrito pelo Mister na madrugada de 17\/12/);
  // A madrugada que não terminou é dita, com a data da que vale; desligado, a falha antiga não interessa mais.
  assert.match(poucas({ retrato, perceber: perceber({ ultimaEm: '2026-12-17T06:40:00Z', falhouEm: '2026-12-18T06:40:00Z' }) }).notas.join(' '), /madrugada de 18\/12 não terminou\. O que está aqui é da madrugada de 17\/12/);
  assert.doesNotMatch(poucas({ retrato, perceber: perceber({ ligado: false, falhouEm: '2026-12-18T06:40:00Z' }) }).notas.join(' '), /não terminou/);
  assert.deepEqual([f.emLista([]), f.emLista(['Estoque']), f.emLista(['Estoque', 'Compras', 'Pessoas'])], ['', 'Estoque', 'Estoque, Compras e Pessoas']);
  const vazio = { disse: [], percebi: [], mudou: [], retrato: null, porAssunto: [{ area: 'Estoque', respostas: 0 }], comeco: { pendente: 'hora', feitas: 0 } };
  assert.equal(f.temOQueApagar(vazio), false);
  assert.equal(f.temOQueApagar({ ...vazio, porAssunto: [{ area: 'Estoque', respostas: 1 }] }), true, 'a conta das respostas também recomeça');
  assert.equal(f.temOQueApagar({ ...vazio, porAssunto: null }), true, 'sem saber, o botão fica');
  console.log('check:para-voce OK — o prazo no dia da loja, o último dia com folga, a resposta que cabe no aviso, as situações do servidor, o quadro das áreas e o que ele aprendeu da pessoa.');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
