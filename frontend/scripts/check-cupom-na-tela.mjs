// O CUPOM NA TELA DO CARDÁPIO E O SELETOR DO BANNER — auditoria de Promoções R1b, frente C (06/12/2026). Sem navegador:
//   PROMO-R1-41 — o cupom guardado pelo banner (mínimo de R$ 50, sacola vazia) não some: é conferido de novo quando a sacola, o
//                 tipo ou a taxa mudam e antes de enviar; aos R$ 60 o pedido leva o cupom. A regra pura
//                 (`components/loja/cardapio/cupom-na-tela.ts`) roda no cenário do PDF — e a regra ANTIGA do hook reprova nele.
//   PROMO-R1-42 — a validade "2026-12-31" é data civil: 31/12/2026 em UTC e em São Paulo (a expressão antiga dava 30/12 em SP).
//   PROMO-R1-50 — um rótulo só nas três telas: "50% off (até R$ 5,00)" na vitrine, em Benefícios e no fechamento.
//   PROMO-R1-43 — o seletor de cupons do banner separa "não li" de "vazio" (`lib/lista-lida.ts`), com "Tentar de novo".
//   PROMO-R1-49 — a gaveta diz a regra do destino "vagas" (a da loja; a de outra só se for a única ligada da empresa).
// Uso: npm run check:cupom-na-tela
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-cupom-na-tela-'));
const carregar = async (arq, nome) => {
  const js = ts.transpileModule(readFileSync(arq, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
};
const cupom = await carregar(join(src, 'components', 'loja', 'cardapio', 'cupom-na-tela.ts'), 'cupom-na-tela.mjs');
const LL = await carregar(join(src, 'lib', 'lista-lida.ts'), 'lista-lida.mjs');
rmSync(tmp, { recursive: true, force: true });
// O fim de linha vira LF (no Windows a cópia de trabalho pode vir com CRLF).
const ler = (...p) => readFileSync(join(src, ...p), 'utf8').replace(/\r\n/g, '\n');
const hook = ler('components', 'loja', 'cardapio', 'use-cardapio.ts');
const checkout = ler('components', 'loja', 'cardapio', 'checkout.tsx');
const conta = ler('components', 'loja', 'cardapio', 'conta.tsx');
const vitrines = ler('components', 'loja', 'cardapio', 'vitrines.tsx');
const api = ler('lib', 'api.ts');
const gaveta = ler('components', 'delivery', 'gaveta-destino-do-banner.tsx');
// O espaço do "R$ 5,00" do Intl é o inseparável: compara com o comum.
const n = (s) => String(s).replace(/ /g, ' ');

let total = 0;
const falhas = [];
const caso = (nome, fn) => {
  try {
    fn();
    total++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(nome);
    console.log('  ✗', nome, '\n   ', e?.message ?? e);
  }
};

// ───────────────────────── PROMO-R1-50: um rótulo só ─────────────────────────
caso('R1-50: o rótulo do cupom com o teto, o valor fixo e o frete (o mesmo texto do fechamento)', () => {
  assert.equal(n(cupom.rotuloDoCupom({ tipo: 'percentual', valor: 50, tetoDesconto: 5 })), '50% off (até R$ 5,00)');
  assert.equal(n(cupom.rotuloDoCupom({ tipo: 'percentual', valor: 10, tetoDesconto: null })), '10% off');
  assert.equal(n(cupom.rotuloDoCupom({ tipo: 'percentual', valor: 12.5 })), '12,5% off');
  assert.equal(n(cupom.rotuloDoCupom({ tipo: 'valor', valor: 10 })), 'R$ 10,00 off');
  assert.equal(cupom.rotuloDoCupom({ tipo: 'fretegratis', valor: 0 }), 'Frete grátis');
  assert.equal(cupom.rotuloDoCupom({ tipo: 'fretegratis' }, 'frete grátis'), 'frete grátis');
  assert.equal(cupom.rotuloDoCupom(null), '');
});
caso('R1-50: a vitrine, Benefícios e o fechamento usam o mesmo rótulo (nenhum rótulo próprio sobrou)', () => {
  assert.match(checkout, /import \{ esperaDoMinimo, guardadoNoCampo, rotuloDoCupom, textoDaEspera \} from '\.\/cupom-na-tela';/);
  assert.match(conta, /import \{ dataCivil, rotuloDoCupom \} from '\.\/cupom-na-tela';/);
  assert.match(vitrines, /import \{ rotuloDoCupom \} from '\.\/cupom-na-tela';/);
  assert.doesNotMatch(checkout, /const rotuloCupom = /);
  assert.doesNotMatch(conta, /const rotuloCupom = /);
  assert.equal((checkout.match(/rotuloDoCupom\((sug|s)\)/g) ?? []).length, 2);
  assert.match(conta, /\{rotuloDoCupom\(x\)\}/);
  assert.match(vitrines, /const rotCupom = cupom \? rotuloDoCupom\(cupom, 'frete grátis'\) : '';/);
  assert.doesNotMatch(vitrines, /`\$\{cupom\.valor\}% off`/);
});

// ───────────────────────── PROMO-R1-42: a validade é data civil ─────────────────────────
caso('R1-42: "2026-12-31" é 31/12/2026 em UTC e em São Paulo (a expressão antiga dava 30/12 em SP)', () => {
  const antes = process.env.TZ;
  try {
    const vistos = {};
    for (const tz of ['UTC', 'America/Sao_Paulo']) {
      process.env.TZ = tz;
      assert.equal(cupom.dataCivil('2026-12-31'), '31/12/2026', tz);
      assert.equal(cupom.dataCivil('2026-01-01'), '01/01/2026', tz);
      vistos[tz] = new Date('2026-12-31').toLocaleDateString('pt-BR'); // a expressão de antes, em conta.tsx
    }
    // O defeito que o teste guarda: no fuso de São Paulo a expressão antiga antecipava um dia (o servidor vale o 31 inteiro).
    assert.equal(vistos.UTC, '31/12/2026');
    assert.equal(vistos['America/Sao_Paulo'], '30/12/2026');
    assert.equal(cupom.dataCivil(null), '');
    assert.equal(cupom.dataCivil('31/12/2026'), '');
    assert.equal(cupom.dataCivil('2026-12-31T00:00:00.000Z'), '31/12/2026');
  } finally {
    if (antes === undefined) delete process.env.TZ;
    else process.env.TZ = antes;
  }
});
caso('R1-42: nenhuma validade de cupom passa por `new Date(...)` nas telas do cardápio', () => {
  for (const [nome, tela] of [['conta.tsx', conta], ['checkout.tsx', checkout], ['vitrines.tsx', vitrines]])
    assert.doesNotMatch(tela, /new Date\([^)]*validade[^)]*\)/, nome);
  assert.match(conta, /\{dataCivil\(x\.validade\) \? ` · até \$\{dataCivil\(x\.validade\)\}` : ''\}/);
});

// ───────────────────────── PROMO-R1-41: o cupom guardado ─────────────────────────
const k = (subtotal, tipo = 'retirada', taxa = null) => cupom.chaveDaConferencia(subtotal, tipo, taxa);
/** O servidor (`POST .../cupom`): R$ 10 com mínimo de R$ 50 — a mesma régua de `avaliarCupom`. */
const servidor = (subtotal) =>
  subtotal < 50 ? { valido: false, desconto: 0, freteGratis: false, motivo: 'Mínimo de R$ 50.00.', minimo: 50 } : { valido: true, desconto: 10, freteGratis: false };

caso('R1-41: o cenário do PDF — guardado aos R$ 0, conferido de novo aos R$ 60 e enviado com o pedido', () => {
  const guardado = 'BANNER10';
  const campo = 'BANNER10';
  // O banner com a sacola vazia: o servidor recusa pelo mínimo e a tela guarda.
  let mostrado = { ...servidor(0), chave: k(0) };
  assert.deepEqual(cupom.esperaDoMinimo(mostrado, 0), { minimo: 50, falta: 50 });
  // A sacola chega a R$ 60: o efeito do hook confere de novo (a regra do `useEffect`).
  const total = 60;
  const reconfere = total > 0 && cupom.guardadoNoCampo(guardado, campo);
  assert.equal(reconfere, true);
  mostrado = { ...servidor(total), chave: k(total) };
  // No envio: a conferência é a de agora — não confere de novo — e o cupom vai.
  assert.equal(cupom.conferirNoEnvio(mostrado, k(total)), false);
  assert.deepEqual(cupom.cupomNoEnvio(guardado, mostrado, mostrado), { enviar: true, aviso: null });
});
caso('R1-41: a regra ANTIGA do hook reprova no mesmo cenário (o cupom do banner não era relido nem enviado)', () => {
  const chk = { cupom: 'BANNER10' };
  const cupomOk = servidor(0);
  const cupomDoLink = ''; // não veio pelo link
  const releAntigo = !!(chk.cupom && 60 > 0 && (cupomOk?.valido || cupomDoLink === chk.cupom));
  const enviadoAntigo = cupomOk?.valido ? chk.cupom.trim() : undefined;
  assert.equal(releAntigo, false);
  assert.equal(enviadoAntigo, undefined);
});
caso('R1-41: a espera do mínimo diz quanto falta, em centavos; o que não é o mínimo não "espera"', () => {
  const r = { valido: false, minimo: 50 };
  assert.deepEqual(cupom.esperaDoMinimo(r, 49.99), { minimo: 50, falta: 0.01 });
  assert.equal(cupom.esperaDoMinimo(r, 50), null);
  assert.equal(cupom.esperaDoMinimo({ valido: false, motivo: 'Cupom inválido.' }, 0), null);
  assert.equal(cupom.esperaDoMinimo({ valido: true, desconto: 10 }, 0), null);
  assert.equal(
    n(cupom.textoDaEspera(' banner10 ', { minimo: 50, falta: 10 })),
    'Cupom BANNER10 guardado: entra no pedido quando os itens chegarem a R$ 50,00 (faltam R$ 10,00).',
  );
});
caso('R1-41: o guardado é o do campo (digitar outro por cima desiste dele); a chave muda com subtotal, tipo e taxa', () => {
  assert.equal(cupom.guardadoNoCampo('BANNER10', ' banner10 '), true);
  assert.equal(cupom.guardadoNoCampo('BANNER10', 'OUTRO'), false);
  assert.equal(cupom.guardadoNoCampo('', ''), false);
  assert.notEqual(k(60), k(60.01));
  assert.notEqual(k(60, 'entrega', 5), k(60, 'retirada', null));
  assert.notEqual(k(60, 'entrega', 5), k(60, 'entrega', 7));
  assert.notEqual(k(60, 'entrega', null), k(60, 'entrega', 0));
});
caso('R1-41: no envio — a conferência velha (ou em voo) se faz de novo; efeito diferente do que a tela mostrava pede para conferir', () => {
  const velho = { valido: false, minimo: 50, chave: k(0) };
  assert.equal(cupom.conferirNoEnvio(velho, k(60)), true);
  assert.equal(cupom.conferirNoEnvio(null, k(60)), true);
  assert.equal(cupom.conferirNoEnvio({ valido: false, naoConferido: true, chave: k(60) }, k(60)), true);
  // A tela ainda mostrava "falta o mínimo" e a conferência de agora diz que vale: não manda calado — o total muda.
  const entrou = cupom.cupomNoEnvio('BANNER10', velho, { valido: true, desconto: 10, chave: k(60) });
  assert.equal(entrou.enviar, false);
  assert.equal(n(entrou.aviso), 'O cupom BANNER10 entrou no pedido (− R$ 10,00). Confira o total e toque de novo para enviar.');
  // A tela mostrava valendo e agora não vale (esgotou): não manda e diz o motivo.
  const saiu = cupom.cupomNoEnvio('BANNER10', { valido: true, desconto: 10, chave: k(60) }, { valido: false, motivo: 'Este cupom esgotou.' });
  assert.equal(saiu.enviar, false);
  assert.equal(saiu.aviso, 'O cupom BANNER10 não vale para este pedido agora (Este cupom esgotou). Confira o total e toque de novo para enviar.');
  // O desconto mudou (percentual com outro subtotal): também pede para conferir.
  assert.equal(cupom.cupomNoEnvio('X', { valido: true, desconto: 5 }, { valido: true, desconto: 6 }).enviar, false);
  // Sem resposta: vai se a tela o mostrava valendo (o fechamento confere de novo), não vai se não mostrava.
  assert.deepEqual(cupom.cupomNoEnvio('X', { valido: true, desconto: 10 }, undefined), { enviar: true, aviso: null });
  assert.deepEqual(cupom.cupomNoEnvio('X', velho, undefined), { enviar: false, aviso: null });
  // Os dois "não vale" (o mínimo de novo): não vai e não trava o pedido — a caixa do cupom já diz quanto falta.
  assert.deepEqual(cupom.cupomNoEnvio('X', velho, { valido: false, minimo: 50 }), { enviar: false, aviso: null });
});
caso('R1-41: o hook guarda o cupom pedido, relê com a sacola, o tipo e a taxa, e só a conferência mais nova entra', () => {
  assert.match(hook, /const \[cupomGuardado, setCupomGuardado\] = useState\(''\);/);
  // Todo caminho que pede o cupom passa por aqui (o "Aplicar", a sugestão, o banner, o "Usar", o jogo): guarda e confere.
  assert.match(hook, /async function aplicarCupom\(codigo\?: string\) \{\n    const cod = codigoDoCupom\(codigo \?\? chk\.cupom\);\n    if \(!cod\) return;\n    if \(codigo\) setChk\(\(s: any\) => \(\{ \.\.\.s, cupom: cod \}\)\);\n    setCupomGuardado\(cod\);\n    await conferirCupom\(cod\);/);
  assert.match(hook, /\} else if \(tipo === 'coupon'\) \{\n      void aplicarCupom\(valor\);/);
  // A releitura: com o guardado no campo (não mais "só o que já vale ou o do link"), e com o tipo e a taxa (pendência da B).
  assert.match(hook, /if \(total > 0 && guardadoNoCampo\(cupomGuardado, chk\.cupom\)\) void conferirCupom\(cupomGuardado\);/);
  assert.match(hook, /\}, \[total, tipoDoCupom, taxaDoCupom\]\);/);
  assert.doesNotMatch(hook, /cupomOk\?\.valido \|\| cupomDoLinkRef\.current === chk\.cupom/);
  // A taxa que vai é a SEM o cupom (o de frete aplicado zeraria a taxa e a conferência o derrubaria sozinha).
  assert.match(hook, /const taxaDoCupom = !entregaSel \|\| freteSemCupom\.pendente \? null : freteSemCupom\.taxa;/);
  assert.match(hook, /if \(cupomOk\?\.valido && cupomOk\.freteGratis\) return \{ taxa: 0, pendente: false \}; \/\/ cupom de frete grátis\n    return freteSemCupom;/);
  // V64: a vez da conferência; a falha não é "inválido".
  assert.match(hook, /const vez = \+\+conferenciaDoCupom\.current;/);
  assert.equal((hook.match(/if \(vez === conferenciaDoCupom\.current\)/g) ?? []).length, 2);
  assert.match(hook, /naoConferido: true/);
  assert.doesNotMatch(hook, /setCupomOk\(\{ valido: false \}\)/);
});
caso('R1-41: o envio confere o guardado antes e manda o que decidiu; depois do pedido o cupom não volta sozinho', () => {
  assert.match(hook, /const conferido = conferirNoEnvio\(cupomOk, chaveDoCupom\) \? await conferirCupom\(cupomGuardado\) : cupomOk;/);
  assert.match(hook, /const noEnvio = cupomNoEnvio\(cupomGuardado, cupomOk, conferido\);/);
  assert.match(hook, /cupom: cupomEnvio,/);
  assert.doesNotMatch(hook, /cupom: cupomOk\?\.valido \? chk\.cupom\.trim\(\) : undefined/);
  assert.match(hook, /setChk\(\(s: any\) => \(\{ \.\.\.s, observacao: '', cupom: '', troco: '', semTroco: false \}\)\);\n      setCupomGuardado\(''\);\n      setCupomOk\(null\);/);
});
caso('R1-41 (com a R1-45): a conferência do cupom leva o tipo e a taxa, e a API só manda a taxa conhecida', () => {
  assert.match(hook, /cardapioCupomValidar\(token, cod, total, chk\.telefone, getClienteToken\(token\) \|\| undefined, \{\n        tipo: tipoDoCupom,\n        taxa: taxaDoCupom,\n      \}\)/);
  assert.match(api, /tipo: frete\?\.tipo, \.\.\.\(frete\?\.taxa != null \? \{ taxa: frete\.taxa \} : \{\}\)/);
});
caso('R1-41: a caixa do cupom diz que ele espera o mínimo (não é erro) e oferece "Tirar o cupom"', () => {
  assert.match(checkout, /const guardado = !aplicado && guardadoNoCampo\(c\.cupomGuardado, c\.chk\.cupom\);/);
  assert.match(checkout, /const espera = guardado \? esperaDoMinimo\(c\.cupomOk, c\.total\) : null;/);
  assert.match(checkout, /className=\{aplicado \? 'c-msg ok' : espera \? 'c-msg' : 'c-msg err'\}/);
  assert.match(checkout, /\? textoDaEspera\(c\.chk\.cupom, espera\)/);
  assert.equal((checkout.match(/\{tirarGuardado\}/g) ?? []).length, 2);
});

// ───────────────────────── PROMO-R1-43: o seletor de cupons do banner ─────────────────────────
caso('R1-43: a leitura que falha (503) não vira lista vazia; a que volta depois mostra os cupons; a recusa não é "nenhum"', () => {
  let l = LL.listaNaoLida();
  assert.equal(LL.semLinhasDaLista(l), 'carregando');
  l = LL.proximaLista(l, { status: 'rejected', reason: { status: 503, message: 'Serviço indisponível' } });
  assert.equal(LL.semLinhasDaLista(l), 'erro'); // antes: `.catch(() => setCupons([]))` = "Escolha o cupom…" sem nada
  assert.equal(l.lida, false);
  l = LL.proximaLista(l, { status: 'fulfilled', value: ['BANNER10'] });
  assert.deepEqual([LL.semLinhasDaLista(l), l.linhas], [null, ['BANNER10']]);
  // Uma nova falha guarda a última lista boa.
  l = LL.proximaLista(l, { status: 'rejected', reason: { status: 503, message: 'x' } });
  assert.deepEqual([l.estado, l.lida, l.linhas], ['erro', true, ['BANNER10']]);
  assert.equal(LL.semLinhasDaLista(LL.proximaLista(LL.listaNaoLida(), { status: 'fulfilled', value: [] })), 'vazio');
  assert.equal(LL.semLinhasDaLista(LL.proximaLista(LL.listaNaoLida(), { status: 'fulfilled', value: { erro: 1 } })), 'erro');
  assert.equal(LL.semLinhasDaLista(LL.proximaLista(LL.listaNaoLida(), { status: 'rejected', reason: { status: 403 } })), 'recusada');
});
caso('R1-43: a gaveta usa a lista lida, oferece "Tentar de novo" sem perder a edição e só a leitura mais nova entra', () => {
  assert.match(gaveta, /import \{ listaNaoLida, proximaLista, semLinhasDaLista, type ListaLida \} from '@\/lib\/lista-lida';/);
  assert.doesNotMatch(gaveta, /\.catch\(\(\) => setCupons\(\[\]\)\)/);
  assert.match(gaveta, /if \(vale\) setCupons\(\(anterior\) => proximaLista<string>\(anterior, res\)\);/);
  assert.match(gaveta, /\}, \[leituraCupons\]\);/);
  assert.match(gaveta, /onClick=\{\(\) => setLeituraCupons\(\(n\) => n \+ 1\)\}>\n\s+Tentar de novo/);
  assert.match(gaveta, /disabled=\{!cupons\.lida\}/);
  // O cupom já escolhido no banner segue no campo mesmo sem a lista (a edição não se perde).
  assert.match(gaveta, /\{valor && !cupons\.linhas\.includes\(valor\) && <option value=\{valor\}>\{valor\}<\/option>\}/);
  assert.match(gaveta, /Não consegui ler os cupons \(\$\{cupons\.motivo\}\)\./);
  assert.match(gaveta, /'Nenhum cupom ativo'/);
});

// ───────────────────────── PROMO-R1-49: a regra do destino "vagas" na gaveta ─────────────────────────
caso('R1-49: a gaveta diz a regra do servidor (a da loja; a de outra só se for a única ligada; com duas ou mais, nada)', () => {
  assert.match(gaveta, /Abre a página de vagas da loja do cardápio/);
  assert.match(gaveta, /abre a de outra loja só quando ela for a única página ligada da empresa/);
  assert.match(gaveta, /Com duas ou\s+mais páginas de outras lojas, ou nenhuma, o banner não abre nada\./);
});

if (falhas.length) {
  console.error(`check:cupom-na-tela — ${falhas.length} reprovada(s): ${falhas.join(' · ')}`);
  process.exit(1);
}
console.log(`check:cupom-na-tela — ${total} verificações ok`);
