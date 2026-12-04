// Confere as telas do Financeiro da rodada 2 da auditoria (29/11/2026):
// - FIN-R2-31/32 (V64): só a leitura mais nova pinta a tela (`src/lib/leitura-mais-nova.ts`) — a resposta atrasada de
//   "A pagar" não aparece sob "Pagos"; a da rede inteira não aparece (nem vai ao CSV) sob o nome de uma loja;
// - FIN-R2-36: carregando, erro e vazio são estados diferentes — a falha não diz "Nenhuma forma cadastrada.";
// - FIN-R2-35: Turnos e o TEF mostram a data e a hora no fuso da LOJA (`dataHoraNaLoja`), não no do computador, e
//   nenhuma das duas telas volta a formatar hora sem o fuso;
// - FIN-R2-29: a taxa extra é lida do jeito brasileiro ("2,50" = 2,5; "1.200" = 1200), nunca vira zero.
// Uso: npm run check:financeiro-telas (rode também com TZ=UTC: o resultado não muda)
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-fin-telas-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}

let n = 0;
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};
const adiada = () => {
  let soltar;
  const p = new Promise((ok, falha) => (soltar = { ok, falha }));
  return { p, ...soltar };
};

try {
  const L = await carregar(join(src, 'lib', 'leitura-mais-nova.ts'), 'leitura.mjs');
  const H = await carregar(join(src, 'lib', 'hoje-na-loja.ts'), 'hoje.mjs');
  const V = await carregar(join(src, 'lib', 'valor-digitado.ts'), 'valor.mjs');

  await caso('FIN-R2-31: a resposta de "A pagar" que chega DEPOIS da de "Pagos" não pinta a aba "Pagos"', async () => {
    const ler = L.soAMaisNova();
    let tela = null;
    const aPagar = adiada();
    const pagos = adiada();
    const r1 = ler(() => aPagar.p, (v) => (tela = v));
    const r2 = ler(() => pagos.p, (v) => (tela = v));
    pagos.ok(['luz paga']);
    await r2;
    aPagar.ok(['aluguel em aberto']); // a velha chega por último
    assert.equal(await r1, false);
    assert.deepEqual(tela, ['luz paga']);
  });

  await caso('FIN-R2-32: o erro e o "terminou" da leitura velha também não mexem na tela', async () => {
    const ler = L.soAMaisNova();
    let erro = null;
    let carregando = true;
    const rede = adiada();
    const loja = adiada();
    const r1 = ler(() => rede.p, () => {}, (e) => (erro = e), () => (carregando = false));
    const r2 = ler(() => loja.p, () => {}, (e) => (erro = e), () => (carregando = false));
    rede.falha(new Error('velha'));
    await r1;
    assert.equal(erro, null);
    assert.equal(carregando, true); // a nova ainda não voltou
    loja.ok([{ loja: 'A' }]);
    await r2;
    assert.equal(carregando, false);
  });

  await caso('FIN-R2-36: falha não é "nenhuma cadastrada"; vazio só com a leitura certa e sem itens', () => {
    assert.equal(L.vazioDe('erro', 0, 'Nenhuma forma cadastrada.'), null);
    assert.equal(L.vazioDe('carregando', 0, 'Nenhuma forma cadastrada.'), null);
    assert.equal(L.vazioDe('ok', 3, 'Nenhuma forma cadastrada.'), null);
    assert.equal(L.vazioDe('ok', 0, 'Nenhuma forma cadastrada.'), 'Nenhuma forma cadastrada.');
  });

  await caso('Rodada 3 — contas: aba de agora, páginas, chave do cadastro e a baixa já registrada', () => {
    const tela = readFileSync(join(src, 'app', 'financeiro', 'page.tsx'), 'utf8');
    // FIN-R2-31: depois de pagar, estornar, excluir ou salvar, recarrega a aba que está na tela AGORA, não a do clique.
    assert.doesNotMatch(tela, /await carregar\(filtro\)/, 'a recarga depois da ação usa a aba do clique (FIN-R2-31)');
    assert.match(tela, /filtroAtual\.current = filtro/);
    // FIN-R3-13: a lista vem em páginas e o "Carregar mais" continua depois da posição da última.
    assert.match(tela, /apos: ultima\.posicao/, 'sem "Carregar mais" pela posição (FIN-R3-13)');
    assert.match(tela, /Carregar mais/);
    // FIN-R3-06: a conta nova vai com a chave do formulário, trocada a cada cadastro feito.
    assert.match(tela, /chave: chaveDoCadastro\.current/, 'o cadastro sem a chave do formulário (FIN-R3-06)');
    // FIN-R2-05: a baixa já registrada com outro valor/forma fecha o diálogo e relê (o próximo pagamento é outra chave).
    assert.match(tela, /BAIXA_JA_REGISTRADA/);
    // Achado 2 da FIN3-B: ao passar para "Não repete", a tela conta o que houve com a próxima da série (saiu ou ficou e por quê).
    assert.match(tela, /proximaMantida\?\.aviso/, 'a tela não avisa que a próxima com baixa ficou (achado 2)');
    // FIN-R4-05: religar a recorrência avisa que a próxima voltou.
    assert.match(tela, /proximaReaberta/, 'a tela não conta que a próxima voltou ao religar (FIN-R4-05)');
  });

  await caso('FIN-R2-35: 01:30 UTC de 29/11 é 22:30 de 28/11 na loja — data e hora, e só a hora no TEF', () => {
    const instante = '2026-11-29T01:30:00Z';
    assert.equal(H.dataHoraNaLoja(instante), '28/11, 22:30');
    assert.equal(H.dataHoraNaLoja(instante, { hour: '2-digit', minute: '2-digit' }), '22:30');
    assert.equal(H.dataHoraNaLoja(null), '—');
    assert.equal(H.dataHoraNaLoja('torto'), '—');
  });

  await caso('FIN-R2-35: Turnos e o TEF não formatam hora sem o fuso da loja', () => {
    for (const arq of [join(src, 'app', 'caixa', 'fechamentos', 'page.tsx'), join(src, 'app', 'tef', 'page.tsx')]) {
      const texto = readFileSync(arq, 'utf8');
      const ruins = texto
        .split('\n')
        .filter((l) => /toLocale(Date|Time)String\(/.test(l) || (/toLocaleString\(/.test(l) && /hour|minute|day|month/.test(l) && !/timeZone/.test(l)));
      assert.deepEqual(ruins, [], `${arq}: hora formatada no fuso do computador`);
      assert.match(texto, /dataHoraNaLoja/);
    }
  });

  await caso('V64: Financeiro, Turnos e Formas de pagamento leem pela fila da leitura mais nova', () => {
    for (const arq of [
      join(src, 'app', 'financeiro', 'page.tsx'),
      join(src, 'app', 'caixa', 'fechamentos', 'page.tsx'),
      join(src, 'app', 'formas-pagamento', 'page.tsx'),
      join(src, 'components', 'financeiro', 'formas-pagamento-card.tsx'),
    ]) {
      const texto = readFileSync(arq, 'utf8');
      assert.match(texto, /soAMaisNova\(\)/, `${arq}: sem a fila da leitura mais nova`);
      assert.doesNotMatch(texto, /formasPagamento\(\)\.catch\(\(\) => \[\]\)/, `${arq}: a falha vira lista vazia`);
    }
  });

  await caso('FIN-R2-29: a taxa extra lida do jeito brasileiro — "2,50" é 2,5, "1.200" é 1200, "12a" é recusado', () => {
    assert.equal(V.lerValorDigitado('2,50'), 2.5);
    assert.equal(V.lerValorDigitado('3,75'), 3.75);
    assert.equal(V.lerValorDigitado('1.200'), 1200);
    assert.equal(V.lerValorDigitado('2.50'), 2.5);
    assert.ok(Number.isNaN(V.lerValorDigitado('12a')));
    assert.equal(V.lerValorDigitado(''), null);
    const tela = readFileSync(join(src, 'app', 'formas-pagamento', 'page.tsx'), 'utf8');
    assert.match(tela, /lerValorDigitado\(dto\.taxaExtra\)/, 'a tela manda o texto cru da taxa');
  });

  const F = await carregar(join(src, 'lib', 'forma-pagamento.ts'), 'forma.mjs');

  await caso('FIN-R3-11: editar a forma manda só o que mudou — a observação não leva de volta a taxa antiga', () => {
    const lida = { id: 'f1', nome: 'Vale', tipo: 'vr', cardapio: false, tiposPedido: ['delivery', 'balcao'], taxaExtra: '2.50', obs: null, bandeiras: [] };
    assert.deepEqual(F.mudancasDaForma(lida, { ...lida, obs: 'só no balcão', taxaExtra: 2.5 }), { obs: 'só no balcão' });
    assert.deepEqual(F.mudancasDaForma(lida, { ...lida, taxaExtra: 3 }), { taxaExtra: 3 });
    assert.deepEqual(F.mudancasDaForma(lida, { ...lida, tiposPedido: ['balcao', 'delivery'], obs: '' }), {});
    assert.deepEqual(F.mudancasDaForma(lida, { ...lida, taxaExtra: null }), { taxaExtra: null });
    // Forma nova: vai tudo.
    assert.deepEqual(Object.keys(F.mudancasDaForma({}, { nome: 'Ame', tipo: 'outro', taxaExtra: null })).sort(), ['nome', 'taxaExtra', 'tipo']);
    const tela = readFileSync(join(src, 'app', 'formas-pagamento', 'page.tsx'), 'utf8');
    assert.match(tela, /mudancasDaForma\(/, 'a tela manda a forma inteira (FIN-R3-11)');
    assert.match(tela, /versao: edit\?\.versao/, 'a edição sem a versão lida (FIN-R3-11)');
  });

  await caso('FIN-R3-15 e FIN-R3-16: um envio por vez, com chave; o ativar mostra o que o servidor gravou', () => {
    for (const arq of [join(src, 'app', 'formas-pagamento', 'page.tsx'), join(src, 'components', 'financeiro', 'formas-pagamento-card.tsx')]) {
      const texto = readFileSync(arq, 'utf8');
      assert.match(texto, /emCurso\.current\.has\(f\.id\)/, `${arq}: o ativar sem trava enquanto vai (FIN-R3-16)`);
      assert.match(texto, /r\?\.ativo/, `${arq}: a tela não usa o estado devolvido pelo servidor (FIN-R3-16)`);
      assert.doesNotMatch(texto, /ativo: !x\.ativo/, `${arq}: a tela inverte sozinha a cada clique (FIN-R3-16)`);
      assert.match(texto, /chave: (dto\.chave|chaveDoAdicionar\.current)/, `${arq}: a forma nova sem a chave (FIN-R3-15)`);
    }
    const tela = readFileSync(join(src, 'app', 'formas-pagamento', 'page.tsx'), 'utf8');
    assert.match(tela, /if \(salvando\) return;/, 'o "Salvar" manda de novo enquanto o primeiro vai (FIN-R3-15)');
  });

  await caso('FIN-R3-17: a leitura automática que saiu antes do "ligar" não desfaz o TEF ligado', async () => {
    const fila = L.soAMaisNova();
    let cfg = { ativo: false };
    const leitura = adiada();
    const ligar = adiada();
    const r1 = fila(() => leitura.p, (c) => (cfg = c));
    const r2 = fila(() => ligar.p, (c) => (cfg = c));
    ligar.ok({ ativo: true });
    await r2;
    leitura.ok({ ativo: false }); // a leitura velha chega depois
    await r1;
    assert.deepEqual(cfg, { ativo: true });
    const tela = readFileSync(join(src, 'app', 'tef', 'page.tsx'), 'utf8');
    assert.match(tela, /filaDaConfig\(\s*\(\) => api\.tefConfig\(\)/, 'a leitura da configuração fora da fila (FIN-R3-17)');
    assert.match(tela, /filaDaConfig\(\s*\(\) => api\.setTefConfig\(/, 'o ligar/desligar fora da fila (FIN-R3-17)');
    assert.match(tela, /if \(gravando\.current\) return;/, 'a leitura sai enquanto o ligar grava (FIN-R3-17)');
  });

  await caso('Rodada 4 — formas: a leitura da lista no caminho não desfaz a troca gravada; reenvio diferente e tela antiga', async () => {
    // FIN-R3-16 (parcial): a leitura que saiu ANTES do clique volta DEPOIS da gravação — invalidada, não pinta "ativa".
    const ler = L.soAMaisNova();
    let ativa = true;
    const lista = adiada();
    const r1 = ler(() => lista.p, (v) => (ativa = v));
    ler.invalidar(); // o clique
    ativa = false; // a gravação confirmada
    ler.invalidar();
    lista.ok(true); // a lista velha chega por último
    assert.equal(await r1, false);
    assert.equal(ativa, false);
    for (const arq of [join(src, 'app', 'formas-pagamento', 'page.tsx'), join(src, 'components', 'financeiro', 'formas-pagamento-card.tsx')]) {
      const texto = readFileSync(arq, 'utf8');
      assert.ok((texto.match(/ler\.invalidar\(\)/g) ?? []).length >= 2, `${arq}: o ativar não invalida a leitura da lista (FIN-R3-16)`);
      assert.match(texto, /FORMA_JA_CRIADA/, `${arq}: o reenvio com outro conteúdo vira "salvo" (FIN-R3-15)`);
    }
    const tela = readFileSync(join(src, 'app', 'formas-pagamento', 'page.tsx'), 'utf8');
    assert.match(tela, /details\?\.forma/, 'a forma gravada não abre para corrigir (FIN-R3-15)');
    assert.match(tela, /FORMA_RELER/, 'a tela de antes da atualização não relê (FIN-R3-11)');
  });

  await caso('FIN-R4-10: a lista de transações do painel TEF tem a sua fila — a leitura velha não volta "pendente" sobre "aprovado"', async () => {
    // Com sucesso da primeira consulta (lenta): chega depois da segunda e não pinta.
    const fila = L.soAMaisNova();
    let lista = null;
    let erro = '';
    const primeira = adiada();
    const segunda = adiada();
    const r1 = fila(() => primeira.p, (v) => (lista = v), (e) => (erro = String(e)));
    const r2 = fila(() => segunda.p, (v) => (lista = v), (e) => (erro = String(e)));
    segunda.ok([{ id: 't1', status: 'aprovado' }]);
    await r2;
    primeira.ok([{ id: 't1', status: 'pendente' }]);
    await r1;
    assert.deepEqual(lista, [{ id: 't1', status: 'aprovado' }]);
    // Com ERRO da primeira consulta: o erro velho também não aparece por cima da lista boa.
    const fila2 = L.soAMaisNova();
    let lista2 = null;
    let erro2 = '';
    const p1 = adiada();
    const p2 = adiada();
    const s1 = fila2(() => p1.p, (v) => (lista2 = v), (e) => (erro2 = String(e)));
    const s2 = fila2(() => p2.p, (v) => (lista2 = v), (e) => (erro2 = String(e)));
    p2.ok([{ id: 't1', status: 'aprovado' }]);
    await s2;
    p1.falha(new Error('rede'));
    await s1;
    assert.deepEqual(lista2, [{ id: 't1', status: 'aprovado' }]);
    assert.equal(erro2, '');
    assert.equal(erro, '');
    // E a tela lê a lista pela fila DELA (não a da configuração, nem a chamada solta no Promise.allSettled).
    const tela = readFileSync(join(src, 'app', 'tef', 'page.tsx'), 'utf8');
    assert.match(tela, /filaDasTransacoes\(\s*\(\) => api\.tefListar\(\)/, 'a lista de transações fora da fila própria (FIN-R4-10)');
    assert.doesNotMatch(tela, /allSettled\(\[\s*api\.tefListar\(\)/, 'a lista de transações lida solta (FIN-R4-10)');
  });

  await caso('Rodada 5 — formas: o ativar que descarta a releitura relê a lista inteira; remover fecha a janela só se removeu', async () => {
    // FIN-R5-09: criar uma forma (a lista relê) e desativar outra antes da releitura voltar — a releitura é descartada e, sem
    // reler no fim, a forma nova some da tela.
    const ler = L.soAMaisNova();
    let lista = ['Vale da loja'];
    let lendo = 0;
    const carregar = async (resposta) => {
      lendo++;
      try {
        await ler(() => resposta, (v) => (lista = v));
      } finally {
        lendo--;
      }
    };
    const releitura = adiada();
    const r1 = carregar(releitura.p); // depois de salvar "Vale novo"
    let descartou = lendo > 0;
    ler.invalidar(); // o clique em desativar "Vale da loja"
    descartou ||= lendo > 0;
    ler.invalidar();
    lista = lista.map((x) => (x === 'Vale da loja' ? 'Vale da loja (inativa)' : x));
    releitura.ok(['Vale da loja', 'Vale novo']); // a releitura velha chega depois: descartada
    await r1;
    assert.deepEqual(lista, ['Vale da loja (inativa)']);
    assert.equal(descartou, true);
    if (descartou) await carregar(Promise.resolve(['Vale da loja (inativa)', 'Vale novo']));
    assert.deepEqual(lista, ['Vale da loja (inativa)', 'Vale novo']);
    for (const arq of [join(src, 'app', 'formas-pagamento', 'page.tsx'), join(src, 'components', 'financeiro', 'formas-pagamento-card.tsx')]) {
      const texto = readFileSync(arq, 'utf8');
      assert.match(texto, /if \(descartou\) await carregar\(\)/, `${arq}: o ativar não relê a lista depois de descartar uma leitura (FIN-R5-09)`);
      assert.match(texto, /lendo\.current\+\+/, `${arq}: sem a contagem das leituras no caminho (FIN-R5-09)`);
    }
    // FIN-R5-10: a janela fecha DEPOIS de o serviço confirmar a remoção; na falha, continua aberta.
    const tela = readFileSync(join(src, 'app', 'formas-pagamento', 'page.tsx'), 'utf8');
    const remover = tela.slice(tela.indexOf('async function remover'), tela.indexOf('return (', tela.indexOf('async function remover')));
    // FIN-R6-06: fecha só a janela DA forma removida — a resposta que demorou não fecha a janela de outra (ou de uma nova).
    assert.match(
      remover,
      /await api\.removerFormaPagamento\(f\.id\);\s*(\/\/[^\n]*\n\s*)*setEdit\(\(atual: any\) => \(atual && atual\.id === f\.id \? null : atual\)\)/,
      'a janela não fecha depois de remover, ou fecha a de outra forma (FIN-R5-10, FIN-R6-06)',
    );
    assert.doesNotMatch(remover.slice(remover.indexOf('catch')), /setEdit\(/, 'a janela fecha mesmo com a remoção falhando (FIN-R5-10)');
    // FIN-R6-07: a janela é a peça comum (role="dialog", foco no Nome, Tab preso, foco de volta), não um <div> solto por cima.
    const modal = tela.slice(tela.indexOf('function ModalForma'));
    assert.match(modal, /<Dialogo[\s>]/, 'a janela da forma não usa a peça comum de diálogo (FIN-R6-07)');
    assert.match(modal, /data-foco-inicial/, 'o foco não vai para o Nome ao abrir (FIN-R6-07)');
    assert.doesNotMatch(modal, /fixed inset-0/, 'a janela da forma ainda é um <div> solto por cima da lista (FIN-R6-07)');
  });

  await caso('FIN-R6-09: a lista do painel TEF separa carregando, falha (com "Tentar de novo") e sucesso', () => {
    const tela = readFileSync(join(src, 'app', 'tef', 'page.tsx'), 'utf8').split('\r\n').join('\n');
    assert.match(tela, /useState<EstadoDaLeitura>\('carregando'\)/, 'a lista sem estado próprio (FIN-R6-09)');
    assert.match(tela, /setEstadoLista\('erro'\)/);
    assert.match(tela, /setEstadoLista\('ok'\)/);
    // "Carregando…" só enquanto a consulta corre — nunca junto do erro.
    assert.match(tela, /\{!pagamentos && estadoLista === 'carregando' && <p[^>]*>Carregando…<\/p>\}/, 'o "Carregando…" aparece junto da falha');
    // A falha da lista tem o seu "Tentar de novo" (que lê de novo a lista).
    assert.match(tela, /estadoLista === 'erro' && \([\s\S]*?onClick=\{\(\) => lerTransacoes\(\)\}[\s\S]*?Tentar de novo/, 'a falha da lista sem "Tentar de novo"');
    // O vazio só com a leitura certa.
    assert.match(tela, /estadoLista === 'ok' && pagamentos\?\.length === 0/);
  });

  // As bandeiras aceitas (protótipo `regem-bandeiras-pagamento.html`, aprovado em 03/12/2026, BP-1 a BP-7): o Vale ganha a lista
  // (o refeição e o alimentação, os dois do tipo "vr"), o "＋ Outra bandeira" e a coluna diz "— (não informado)".
  const B = await carregar(join(src, 'lib', 'bandeiras.ts'), 'bandeiras.mjs');
  await caso('Bandeiras: a lista por tipo, a outra bandeira (repetida, 30 letras, 30 por forma) e o "não informado"', () => {
    assert.deepEqual([...B.bandeirasDoTipo('credito')], ['Visa', 'Mastercard', 'Elo', 'Amex', 'Hipercard']);
    assert.deepEqual([...B.bandeirasDoTipo('debito')], [...B.bandeirasDoTipo('credito')]);
    assert.ok(B.bandeirasDoTipo('vr').includes('Alelo') && B.bandeirasDoTipo('vr').includes('Pluxee (antiga Sodexo)'));
    for (const t of ['dinheiro', 'pix', 'outro']) assert.equal(B.bandeirasDoTipo(t).length, 0);
    // A coluna: lista vazia no cartão e no vale = "— (não informado)"; nos outros tipos, "—".
    assert.equal(B.textoDasBandeiras({ tipo: 'vr', bandeiras: [] }), '— (não informado)');
    assert.equal(B.textoDasBandeiras({ tipo: 'debito' }), '— (não informado)');
    assert.equal(B.textoDasBandeiras({ tipo: 'pix', bandeiras: [] }), '—');
    assert.equal(B.textoDasBandeiras({ tipo: 'vr', bandeiras: ['Alelo', 'Ticket'] }), 'Alelo, Ticket');
    // A outra bandeira: repetida sem acento nem maiúscula; a da lista do tipo marca a dela; 30 letras; 30 por forma.
    const vale = B.bandeirasDoTipo('vr');
    assert.deepEqual(B.porOutraBandeira(['Alelo'], ' alelo ', vale), { ok: false, erro: 'Essa bandeira já está na lista.' });
    assert.deepEqual(B.porOutraBandeira(['Ticket'], 'TÍCKET', vale), { ok: false, erro: 'Essa bandeira já está na lista.' });
    assert.deepEqual(B.porOutraBandeira(['Alelo'], 'caju', vale), { ok: true, lista: ['Alelo', 'Caju'] });
    assert.deepEqual(B.porOutraBandeira([], '  Up   Brasil ', vale), { ok: true, lista: ['Up Brasil'] });
    assert.equal(B.porOutraBandeira([], 'x'.repeat(31), vale).ok, false);
    assert.equal(B.porOutraBandeira([], 'x'.repeat(30), vale).ok, true);
    assert.equal(B.porOutraBandeira([], '   ', vale).ok, false);
    const trinta = Array.from({ length: 30 }, (_, i) => `Bandeira ${i}`);
    assert.deepEqual(B.porOutraBandeira(trinta, 'Cabal', []), { ok: false, erro: 'Até 30 bandeiras por forma de pagamento.' });
    // As listas e os limites são os do servidor (que confere de novo antes de gravar).
    const servidor = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'common', 'bandeiras-de-pagamento.ts'), 'utf8');
    const lista = (nome) => {
      const m = servidor.match(new RegExp(`export const ${nome} = \\[([^\\]]*)\\]`));
      assert.ok(m, `o servidor sem ${nome}`);
      return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
    };
    assert.deepEqual(lista('BANDEIRAS_DE_CARTAO'), [...B.BANDEIRAS_DE_CARTAO], 'a lista de cartão da tela difere da do servidor');
    assert.deepEqual(lista('BANDEIRAS_DE_VALE'), [...B.BANDEIRAS_DE_VALE], 'a lista do vale da tela difere da do servidor');
    assert.match(servidor, new RegExp(`BANDEIRA_MAX_LETRAS = ${B.BANDEIRA_MAX_LETRAS};`));
    assert.match(servidor, new RegExp(`BANDEIRAS_MAX_POR_FORMA = ${B.BANDEIRAS_MAX_POR_FORMA};`));
    // A tela usa a regra (o Vale com a lista, o "＋ Outra bandeira", o ✕ e as duas dicas) e a coluna pelo `textoDasBandeiras`.
    const tela = readFileSync(join(src, 'app', 'formas-pagamento', 'page.tsx'), 'utf8');
    assert.match(tela, /bandeirasDoTipo\(f\.tipo\)/, 'a janela não pega a lista pelo tipo (o Vale fica sem bandeiras)');
    assert.match(tela, /porOutraBandeira\(/, 'a janela sem o "＋ Outra bandeira" pela regra comum');
    assert.match(tela, /aria-label=\{`Tirar \$\{b\}`\}/, 'a outra bandeira sem o ✕ com rótulo');
    assert.match(tela, /O atendente do WhatsApp usa esta lista para responder se a bandeira passa\./);
    assert.match(tela, /Sem nenhuma bandeira marcada, o atendente responde que não tem essa informação\./);
    assert.equal((tela.match(/textoDasBandeiras\(f\)/g) ?? []).length, 2, 'a coluna "Bandeiras" (cartões e tabela) sem o "não informado"');
    assert.doesNotMatch(tela, /f\.tipo === 'credito' \|\| f\.tipo === 'debito'/, 'as bandeiras ainda só no cartão');
  });

  console.log(`check:financeiro-telas — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
