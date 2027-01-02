// O código de entrega e o rastreio do cliente (pedido do dono, 07/12/2026 — o teste do pedido nº 22: "finalizei o pedido
// mesmo sem o código de finalização"; "a visão de rastreamento do cliente não tem a marcação da loja no mapa"). Confere:
//   1) a regra pura `src/lib/rastreio-do-cliente.ts`: a legenda só com o que está no mapa, e o texto que não promete o
//      entregador que não vai aparecer (saiu sem entregador no app = "saiu para entrega"); a VEZ DO CLIENTE (o dono, 07/12/2026:
//      "o link só fica ativo e mostrando o entregador quando ele for na direção do cliente") — com outra entrega antes, o texto
//      diz só que o pedido está na rua, nunca as paradas; e o entregador que não manda a posição (`aoVivo` false, ERR-1950)
//      nunca é prometido no mapa;
//   2) a página do rastreio usa a regra e desenha a LOJA no mapa;
//   3) o painel do Delivery: o Finalizar do pedido em rota que pede o código abre o diálogo do código; sem o código, o
//      presidente finaliza direto e os outros só com a senha de um gerente (`entregue-sem-codigo`) — nunca mais o
//      "Finalizar sem código" que concluía direto; a senha é o campo que o PC da loja não guarda; o 403 do servidor
//      (`CODIGO_DE_ENTREGA`) abre o diálogo; o "finalizar todos" não leva o pedido com código de quem não é presidente;
//   4) o "Finalizar" com pedidos MARCADOS (`src/lib/finalizar-marcados.ts`, ERR-1886): o pedido com código de quem não é o
//      presidente sai do lote E abre o diálogo do código (o primeiro; os outros continuam marcados) — antes só avisava; o pedido que o
//      prêmio, o cupom ou o cashback cobriu inteiro conclui direto, como o pago (25/12/2026); e o resultado do lote sai do que o
//      servidor respondeu a CADA pedido — antes a tela dizia "N finalizado(s)" também quando um deles era recusado.
// Uso: npm run check:entrega-codigo
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const ler = (...p) => readFileSync(join(src, ...p), 'utf8');

// ── 1) a regra ──────────────────────────────────────────────────────────────────────────────────────────────────
const tmp = mkdtempSync(join(tmpdir(), 'check-entrega-codigo-'));
writeFileSync(
  join(tmp, 'rastreio-do-cliente.mjs'),
  ts.transpileModule(ler('lib', 'rastreio-do-cliente.ts'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const { legendaDoMapa, textoDaVolta, textoDoMapa } = await import(pathToFileURL(join(tmp, 'rastreio-do-cliente.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

const ponto = { lat: -22.9, lng: -47.06 };
// O pedido nº 22: a caminho, sem entregador no app — a casa e (agora) a loja; nada de "você o verá se movendo".
const n22 = { status: 'despachado', loja: ponto, destino: ponto, entregador: null };
assert.equal(legendaDoMapa(n22), '🏪 Loja · 🏠 Seu endereço');
assert.equal(textoDoMapa(n22), 'Seu pedido saiu para entrega e está a caminho.');
assert.doesNotMatch(textoDoMapa(n22), /você o verá/, 'o pedido que saiu sem entregador no app não promete o entregador');
// Com o entregador no app, sem o sinal ainda.
assert.equal(
  textoDoMapa({ ...n22, entregador: { pos: null, nome: null } }),
  'O entregador já saiu — a posição dele aparece aqui assim que o celular dele mandar o sinal.',
);
// Com a posição ao vivo: o entregador entra na legenda.
const aoVivo = { ...n22, entregador: { pos: ponto, nome: 'Rogério' } };
assert.equal(legendaDoMapa(aoVivo), '🏪 Loja · 🏠 Seu endereço · 🛵 Entregador');
assert.equal(textoDoMapa(aoVivo), 'Rogério está a caminho — a posição atualiza sozinha.');
assert.equal(textoDoMapa({ ...aoVivo, entregador: { pos: ponto, nome: null } }), 'O entregador está a caminho — a posição atualiza sozinha.');
// Em preparo: sem promessa.
assert.equal(textoDoMapa({ status: 'confirmado', destino: ponto }), 'Quando o pedido sair para entrega, você acompanha por aqui.');
// O que o entregador de fora não conseguiu entregar: nem "a caminho" nem hora; quem combina a nova entrega é a loja.
assert.equal(textoDoMapa({ ...n22, volta: { naLoja: true } }), 'Quando o pedido sair de novo, você acompanha por aqui.');
assert.equal(textoDaVolta({ naLoja: true }), 'O entregador não conseguiu entregar e o seu pedido voltou para a loja. Fale com a loja para combinar a nova entrega.');
assert.match(textoDaVolta({ naLoja: false }), /está levando o seu pedido de volta para a loja/);
// Servidor antigo (sem `loja`): a legenda não inventa a loja.
assert.equal(legendaDoMapa({ status: 'despachado', destino: ponto }), '🏠 Seu endereço');
assert.equal(legendaDoMapa({ status: 'despachado' }), '');
// A vez do cliente: na rua com outra entrega do entregador antes = sem ele no mapa, sem promessa de posição, sem paradas.
const naFila = { status: 'despachado', loja: ponto, destino: ponto, entregador: { pos: null, nome: 'Rogério' }, naVez: false };
assert.equal(
  textoDoMapa(naFila),
  'O entregador já está na rua com o seu pedido. Quando ele estiver vindo até você, o mapa mostra onde ele está.',
);
assert.equal(legendaDoMapa(naFila), '🏪 Loja · 🏠 Seu endereço');
assert.doesNotMatch(textoDoMapa(naFila), /parada|antes da sua|\dª/i, 'esperando a vez: nada de paradas nem de ordem');
// A vez chegou, e o servidor antigo (sem `naVez`): como antes.
assert.equal(textoDoMapa({ ...aoVivo, naVez: true }), 'Rogério está a caminho — a posição atualiza sozinha.');
assert.equal(
  textoDoMapa({ ...naFila, naVez: undefined }),
  'O entregador já saiu — a posição dele aparece aqui assim que o celular dele mandar o sinal.',
);
// Sem o sinal do entregador (ERR-1950: ele não usa o app da loja, ou o celular parou de mandar): nada prometido, na vez ou não.
const semSinal = { pos: null, nome: 'Rogério', aoVivo: false };
assert.equal(textoDoMapa({ ...naFila, entregador: semSinal }), 'O entregador já está na rua com o seu pedido.');
assert.equal(textoDoMapa({ ...n22, naVez: true, entregador: semSinal }), 'Seu pedido saiu para entrega e está a caminho.');
for (const naVez of [true, false, undefined])
  assert.doesNotMatch(textoDoMapa({ ...n22, naVez, entregador: semSinal }), /mapa|aparece aqui|avisamos/, 'sem o sinal, a página não promete o entregador');
// Com o sinal, esperando a vez: a promessa se cumpre (o mapa mostra quando ele vier).
assert.equal(textoDoMapa({ ...naFila, entregador: { ...semSinal, aoVivo: true } }), textoDoMapa(naFila));
// Fora da rua, `naVez` não muda nada.
assert.equal(textoDoMapa({ status: 'confirmado', destino: ponto, naVez: false }), 'Quando o pedido sair para entrega, você acompanha por aqui.');

// ── 2) a página do rastreio ─────────────────────────────────────────────────────────────────────────────────────
const rastreio = ler('app', 'r', '[token]', 'page.tsx');
assert.match(rastreio, /from '@\/lib\/rastreio-do-cliente'/, 'rastreio: não usa lib/rastreio-do-cliente');
assert.match(rastreio, /title="Loja"/, 'rastreio: a loja não é desenhada no mapa');
assert.match(rastreio, /if \(dados\.loja\) \{[\s\S]*?pts\.push\(pos\)/, 'rastreio: a loja não entra no enquadramento do mapa');
assert.doesNotMatch(rastreio, /Assim que o entregador sair para o seu endereço/, 'rastreio: o texto antigo que prometia o entregador voltou');
assert.match(rastreio, /naVez\?: boolean/, 'rastreio: a página não lê a vez do cliente');
assert.match(rastreio, /aoVivo\?: boolean/, 'rastreio: a página não lê se o entregador está mandando a posição');
assert.doesNotMatch(rastreio, /dados\.parada|parada: \{ x: number/, 'rastreio: a "parada X de Y" voltou');

// ── 3) o painel do Delivery ─────────────────────────────────────────────────────────────────────────────────────
const painel = ler('app', 'delivery', 'page.tsx');
const api = ler('lib', 'api.ts');
assert.match(api, /entregueSemCodigoDelivery: \(id: string, senha\?: string\)/, 'api: falta entregueSemCodigoDelivery');
assert.match(api, /\/delivery\/pedidos\/\$\{id\}\/entregue-sem-codigo/, 'api: entregueSemCodigoDelivery não chama a rota entregue-sem-codigo');
// O Finalizar do pedido em rota que pede o código abre o diálogo (o servidor diz; o antigo, pela regra de antes).
assert.match(
  painel,
  /async function finalizarFlow\(p: any\) \{\s*if \(p\.status === 'despachado' && pedeOCodigo\(p\)\) \{\s*setCodigoEntrega\(/,
  'painel: o Finalizar do pedido em rota não abre o diálogo do código',
);
assert.match(painel, /typeof p\?\.pedeCodigoNaEntrega === 'boolean'\) return p\.pedeCodigoNaEntrega/, 'painel: não lê o `pedeCodigoNaEntrega` do servidor');
// O 403 do servidor abre o diálogo (a lista velha).
assert.match(painel, /e instanceof ApiError && e\.code === 'CODIGO_DE_ENTREGA'/, 'painel: o 403 CODIGO_DE_ENTREGA não abre o diálogo');
// O diálogo: sem o código, o presidente direto e os outros com a senha de um gerente — nunca o finalizar direto.
const ini = painel.indexOf('function EntregaComCodigoModal(');
assert.ok(ini > 0, 'painel: falta o EntregaComCodigoModal');
const fim = painel.indexOf('\n}\n', ini);
const modal = painel.slice(ini, fim);
assert.match(modal, /api\.entregueSemCodigoDelivery\(pedido\.id, presidente \? undefined : senha\)/, 'diálogo: a entrega sem o código não passa pela rota com a senha');
assert.match(modal, /api\.confirmarCodigoDelivery\(pedido\.id, codigo\.trim\(\)\)/, 'diálogo: o código não é conferido no servidor');
assert.doesNotMatch(modal, /finalizarDireto|finalizarDelivery/, 'diálogo: concluir direto daqui pula o código');
assert.match(modal, /const campoSenha = useSenhaSemSalvar\(\)/, 'diálogo: a senha não usa o campo que o PC da loja não guarda (V54)');
assert.match(modal, /<label htmlFor=\{senhaId\}[^>]*>\s*Senha de um gerente/, 'diálogo: o rótulo "Senha de um gerente" não está ligado ao campo');
assert.match(modal, /<label htmlFor=\{codigoId\}[^>]*>\s*Código do cliente/, 'diálogo: o rótulo "Código do cliente" não está ligado ao campo');
assert.doesNotMatch(painel, /Finalizar sem código<\/button>|finalizarDireto\(p\); \}\} className/, 'painel: o "Finalizar sem código" antigo (concluía direto) voltou');
// A entrega confirmada segue no Finalizar (pago conclui; a receber abre a conferência).
assert.match(painel, /onEntregue=\{\(p\) => \{\s*setCodigoEntrega\(null\);[\s\S]*?void finalizarDireto\(p\);/, 'painel: a entrega confirmada não segue no Finalizar');
// ── 4) o "Finalizar" com pedidos MARCADOS (ERR-1886, 22/12/2026) ───────────────────────────────────────────────────
// O gerente, no servidor da loja, com o pedido marcado na caixinha ("FINALIZAR (1)"): o lote só avisava "finalize um a um" e
// nenhum diálogo abria. Agora o lote não leva o pedido com código de quem não é presidente E abre o diálogo dele.
const tmp2 = mkdtempSync(join(tmpdir(), 'check-finalizar-marcados-'));
const emJs = (texto) =>
  ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
writeFileSync(join(tmp2, 'valor-na-porta.mjs'), emJs(ler('lib', 'valor-na-porta.ts')));
const finalizarJs = emJs(ler('lib', 'finalizar-marcados.ts')).replace(/from (['"])\.\/valor-na-porta\1/, "from './valor-na-porta.mjs'");
assert.match(finalizarJs, /\.\/valor-na-porta\.mjs/, 'finalizar-marcados: o que abre a conferência não sai da conta do que falta receber');
writeFileSync(join(tmp2, 'finalizar-marcados.mjs'), finalizarJs);
const { planoDoFinalizar, avisoDosQuePedemCodigo, semOsMarcados, resultadoDoFinalizar } = await import(
  pathToFileURL(join(tmp2, 'finalizar-marcados.mjs')).href
);
rmSync(tmp2, { recursive: true, force: true });

const pede = (p) => !!p.codigo;
const emRotaComCodigo = { id: 'a', status: 'despachado', pago: true, codigo: true, displayId: '#22' };
const emRotaComCodigo2 = { id: 'b', status: 'despachado', pago: false, codigo: true, displayId: '#23' };
const emRotaSemCodigoPago = { id: 'c', status: 'despachado', pago: true, codigo: false };
const entregueAReceber = { id: 'd', status: 'entregue', pago: false, codigo: true };
const emProducao = { id: 'e', status: 'confirmado', pago: true, codigo: true };
const ids = (l) => l.map((p) => p.id);

// O caso da foto: o gerente, um pedido marcado, em rota, que pede o código → o diálogo dele abre; nada no lote; nada a avisar.
for (const nivel of ['gerente', 'supervisao', 'execucao', null]) {
  const um = planoDoFinalizar([emRotaComCodigo], nivel, pede);
  assert.equal(um.abrirCodigo?.id, 'a', `${nivel}: o pedido marcado que pede o código não abre o diálogo (ERR-1886)`);
  assert.deepEqual(ids(um.noLote), [], `${nivel}: o pedido com código entrou no lote`);
  assert.deepEqual(ids(um.pedemCodigo), ['a']);
  assert.equal(avisoDosQuePedemCodigo(um), '', `${nivel}: um pedido só abre o diálogo sem aviso`);
}
// O presidente finaliza sem o código: tudo no lote, nenhum diálogo.
const pres = planoDoFinalizar([emRotaComCodigo, emRotaSemCodigoPago], 'presidente', pede);
assert.deepEqual(ids(pres.noLote), ['a', 'c']);
assert.equal(pres.abrirCodigo, null);
assert.deepEqual(ids(pres.pedemCodigo), []);
// Dois que pedem o código: abre o primeiro; o aviso diz que o outro continua marcado.
const dois = planoDoFinalizar([emRotaComCodigo, emRotaComCodigo2, emRotaSemCodigoPago], 'gerente', pede);
assert.equal(dois.abrirCodigo?.id, 'a');
assert.deepEqual(ids(dois.noLote), ['c']);
assert.match(avisoDosQuePedemCodigo(dois), /^Abri o código do pedido #22\. Os outros 1 pedido\(s\) .* continuam marcados/);
// O lote abre a conferência (um a receber) → o diálogo do código espera (dois diálogos juntos, não); o aviso diz o que fazer.
const comConferencia = planoDoFinalizar([emRotaComCodigo, entregueAReceber], 'gerente', pede);
assert.equal(comConferencia.abrirCodigo, null, 'o diálogo do código abriu junto com a conferência');
assert.deepEqual(ids(comConferencia.noLote), ['d'], 'o entregue (o código já conferido) finaliza no lote');
assert.match(avisoDosQuePedemCodigo(comConferencia), /^1 pedido\(s\) em rota pedem o código do cliente e continuam marcados/);
// O pedido que o prêmio do plano cobriu inteiro (o dono, 25/12/2026: "como não tem custo, não tem forma de pagamento"): não abre a
// conferência — e por isso o diálogo do código, que não divide a tela com ela, abre no mesmo toque.
const semCusto = { id: 'f', status: 'entregue', pago: false, total: '0.00', desconto: '42.90', codigo: false };
const comSemCusto = planoDoFinalizar([emRotaComCodigo, semCusto], 'gerente', pede);
assert.deepEqual(ids(comSemCusto.noLote), ['f']);
assert.equal(comSemCusto.abrirCodigo?.id, 'a', 'o pedido sem custo segurou o diálogo do código como se fosse abrir a conferência');
// R$ 0,00 sem desconto nenhum (o canal que não mandou o valor) NÃO é de graça: a conferência continua.
assert.equal(planoDoFinalizar([emRotaComCodigo, { ...semCusto, desconto: '0.00' }], 'gerente', pede).abrirCodigo, null);
// Fora de rota não finaliza.
assert.deepEqual(ids(planoDoFinalizar([emProducao], 'gerente', pede).noLote), []);
assert.equal(planoDoFinalizar([emProducao], 'gerente', pede).abrirCodigo, null);
// A seleção perde só os pedidos que saíram; sem nenhum deles, o mesmo conjunto (o React não redesenha à toa).
const sel = new Set(['a', 'b']);
assert.deepEqual([...semOsMarcados(sel, ['a'])], ['b']);
assert.equal(semOsMarcados(sel, ['z']), sel);

// O resultado do lote pelo que o servidor respondeu a cada um: só conta o que finalizou, a recusa diz o pedido e o motivo, e o que o
// servidor achou que ainda tem o que receber (a lista estava velha) vai para a conferência.
const doLote = [{ ...semCusto, numero: 301 }, { id: 'g', numero: 302, status: 'entregue', pago: true }, { id: 'h', numero: 303, status: 'entregue', pago: true }];
const respondeu = (value) => ({ status: 'fulfilled', value });
const recusou = (reason) => ({ status: 'rejected', reason });
assert.deepEqual(resultadoDoFinalizar(doLote, [respondeu({ status: 'concluido' }), respondeu(null), respondeu(undefined)]), {
  finalizados: 3,
  conferir: [],
  recusas: [],
});
const misto = resultadoDoFinalizar(doLote, [
  respondeu({ precisaConferencia: true }),
  recusou(new Error('Este pedido já foi cancelado.')),
  respondeu({ status: 'concluido' }),
]);
assert.equal(misto.finalizados, 1, 'o recusado e o que foi para a conferência não contam como finalizados');
assert.deepEqual(ids(misto.conferir), ['f']);
assert.deepEqual(misto.recusas, ['O pedido #302 não foi finalizado: Este pedido já foi cancelado.']);
// A recusa sem motivo legível e a resposta que não veio: nunca contam como finalizado.
assert.deepEqual(resultadoDoFinalizar([doLote[1], doLote[2]], [recusou('caiu')]), {
  finalizados: 0,
  conferir: [],
  recusas: ['O pedido #302 não foi finalizado: erro', 'O pedido #303 não foi finalizado: erro'],
});

// A tela usa a regra: o lote abre o diálogo do primeiro e deixa marcados os que pedem o código.
const ini2 = painel.indexOf('async function finalizarEmMassa(');
assert.ok(ini2 > 0, 'painel: falta o finalizarEmMassa');
const lote = painel.slice(ini2, painel.indexOf('\n  }\n', ini2));
assert.match(lote, /planoDoFinalizar\(marcados, cat, pedeOCodigo\)/, 'painel: o "Finalizar" em lote não usa a regra');
assert.match(lote, /setMarcadosAnd\(new Set\(plano\.pedemCodigo\.map\(\(p\) => p\.id\)\)\)/, 'painel: os que pedem o código não continuam marcados');
assert.match(lote, /setCodigoEntrega\(\{ pedido: plano\.abrirCodigo/, 'painel: o lote não abre o diálogo do código (ERR-1886)');
assert.match(lote, /resultadoDoFinalizar\(/, 'painel: o lote diz "finalizado" sem ler o que o servidor respondeu a cada pedido');
assert.doesNotMatch(painel, /finalize um a um, com o código ou a senha de um gerente/, 'painel: o aviso que não abria nada voltou (ERR-1886)');
// A entrega confirmada e a conferência tiram da seleção só o que saiu.
assert.match(painel, /onEntregue=\{\(p\) => \{[\s\S]*?setMarcadosAnd\(\(s\) => semOsMarcados\(s, \[p\.id\]\)\)/, 'painel: a entrega confirmada não sai da seleção');
assert.doesNotMatch(painel, /setFilaConferencia\(\[\]\); setMarcadosAnd\(new Set\(\)\)/, 'painel: fechar a conferência apaga os marcados que pedem o código');

console.log('check:entrega-codigo OK — o rastreio com a loja, o texto certo e a vez do cliente; o painel pede o código ou a senha de um gerente.');
