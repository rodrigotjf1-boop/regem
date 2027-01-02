// A RETIRADA QUE NINGUÉM BUSCA (pedido do dono, 26/12/2026; mig 629; protótipo `mockups/regem-retirada-nao-buscada.html`). Confere:
//   1) `src/lib/retirada-espera.ts`: em que ponto da espera o pedido está (no prazo, atenção, não buscou), com o tempo a mais e a
//      resposta do cliente; a linha dos avisos; a marca do cliente; o motivo do cancelamento e a frase da contagem;
//   2) `src/lib/retiradas-nao-buscadas.ts`: o motivo e o "bloqueado onde" da lista de Clientes;
//   3) `src/components/loja/cardapio/retirada-recusada.ts`: a recusa do servidor vale só para aquele telefone, na retirada;
//   4) as telas mandam ao servidor o que ele espera: os 8 ajustes, com os campos do servidor, e o `naoRetirou` em toda tela que
//      cancela a retirada pronta.
// Uso: npm run check:retirada-espera
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const ler = (...p) => readFileSync(join(src, ...p), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'check-retirada-espera-'));
const carregar = async (nome, ...p) => {
  const js = ts.transpileModule(ler(...p), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
};
const E = await carregar('espera.mjs', 'lib', 'retirada-espera.ts');
const L = await carregar('lista.mjs', 'lib', 'retiradas-nao-buscadas.ts');
const R = await carregar('recusada.mjs', 'components', 'loja', 'cardapio', 'retirada-recusada.ts');
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const liso = (s) => String(s ?? '').replace(/\s/g, ' '); // o "R$" do navegador vem com espaço que não quebra

// ── 1) a espera ─────────────────────────────────────────────────────────────────────────────────────────────────
const AGORA = Date.parse('2026-12-26T23:00:00.000Z'); // 20:00 na loja
const ha = (min) => new Date(AGORA - min * 60_000).toISOString();
const daqui = (min) => ha(-min);
const espera = (min, extra = {}) => ({
  desde: ha(min), prazo1Min: 10, prazo2Min: 20, avisadoEm: null, avisoSaiu: null, guardadoAte: null, adiadoPor: null, respondeu: null, respondeuEm: null, ...extra,
});
const nivel = (e) => E.situacaoDaEspera(e, AGORA)?.nivel ?? null;

caso('os dois prazos, na fronteira do minuto', () => {
  assert.equal(nivel(espera(9)), 'no_prazo');
  assert.equal(nivel(espera(10)), 'atencao');
  assert.equal(nivel(espera(19)), 'atencao');
  assert.equal(nivel(espera(20)), 'nao_buscou');
  assert.equal(nivel(espera(7, { prazo1Min: 5, prazo2Min: 15 })), 'atencao');
});
caso('sem espera, sem relógio (V35) ou com data inválida, não há contador', () => {
  assert.equal(E.situacaoDaEspera(null, AGORA), null);
  assert.equal(E.situacaoDaEspera(espera(30), 0), null);
  assert.equal(E.situacaoDaEspera(espera(30, { desde: 'x' }), AGORA), null);
});
caso('o pedido pronto antes da hora combinada ainda não conta', () => {
  const s = E.situacaoDaEspera(espera(0, { desde: daqui(15) }), AGORA);
  assert.equal(s.nivel, 'no_prazo');
  assert.equal(s.texto, 'Pronto · combinado para 20:15');
});
caso('os textos do contador', () => {
  assert.equal(E.situacaoDaEspera(espera(0), AGORA).texto, 'Pronto agora');
  assert.equal(E.situacaoDaEspera(espera(4), AGORA).texto, 'Pronto há 4 min');
  assert.equal(E.situacaoDaEspera(espera(12), AGORA).texto, 'Atenção · há 12 min');
  assert.equal(E.situacaoDaEspera(espera(65), AGORA).texto, 'Não buscou · há 1 h 05');
});
caso('"Estou a caminho" e "Esperar mais 10 min" seguram o "não buscou" até a hora guardada', () => {
  const cliente = E.situacaoDaEspera(espera(22, { guardadoAte: daqui(3), adiadoPor: 'cliente', respondeu: 'a_caminho' }), AGORA);
  assert.equal(cliente.nivel, 'atencao');
  assert.equal(cliente.apoio, '🚶 A caminho · espera até 20:03');
  const loja = E.situacaoDaEspera(espera(25, { guardadoAte: daqui(5), adiadoPor: 'loja' }), AGORA);
  assert.equal(loja.nivel, 'atencao');
  assert.equal(loja.apoio, 'Esperando até 20:05');
  const venceu = E.situacaoDaEspera(espera(35, { guardadoAte: ha(1), adiadoPor: 'loja' }), AGORA);
  assert.equal(venceu.nivel, 'nao_buscou');
  assert.equal(venceu.apoio, null);
});
caso('"Não vou buscar" pede a equipe na hora', () => {
  const s = E.situacaoDaEspera(espera(11, { respondeu: 'nao_vou' }), AGORA);
  assert.equal(s.nivel, 'nao_buscou');
  assert.equal(s.apoio, 'Disse que não vem buscar');
});
caso('a linha dos avisos diz o que saiu, e o que não saiu', () => {
  assert.equal(E.linhaDosAvisos(null, espera(5)), null);
  assert.equal(E.linhaDosAvisos(ha(12), espera(12, { avisadoEm: ha(2), avisoSaiu: true })), '🔔 Avisado às 19:48 e lembrado às 19:58');
  assert.equal(E.linhaDosAvisos(null, espera(12, { avisadoEm: ha(2), avisoSaiu: false })), '🔔 O lembrete não saiu');
  assert.match(E.linhaDosAvisos(ha(12), espera(12, { avisadoEm: ha(2), avisoSaiu: true, respondeu: 'a_caminho', respondeuEm: ha(1) })), /respondeu "estou a caminho" às 19:59$/);
});
// O "Pronto" da cozinha avisa o cliente sozinho (31/12/2026): a linha sai do registro do envio, e não do toque no botão — sem ela a
// equipe não via que o aviso tinha saído e mandava outro.
const saiu = (min) => ({ em: ha(min), saiu: true, motivo: null });
caso('o aviso que saiu sozinho no "Pronto" aparece com a hora, sem ninguém tocar no botão', () => {
  assert.equal(E.linhaDosAvisos(null, espera(5), saiu(5)), '🔔 Cliente avisado às 19:55');
  assert.equal(E.linhaDosAvisos(null, espera(12, { avisadoEm: ha(2), avisoSaiu: true }), saiu(12)), '🔔 Avisado às 19:48 e lembrado às 19:58');
  assert.equal(E.linhaDosAvisos(ha(3), espera(5), saiu(5)), '🔔 Cliente avisado às 19:55'); // o registro vale mais que o toque
  assert.equal(E.linhaDosAvisos(ha(3), espera(5), null), '🔔 Cliente avisado às 19:57'); // sem o registro, a do botão
});
caso('o aviso que não saiu diz por quê — e o toque no botão não vira "avisado"', () => {
  const nao = { em: ha(5), saiu: false, motivo: 'o telefone do cliente não é um celular do Brasil' };
  assert.equal(E.linhaDosAvisos(ha(5), espera(5), nao), '⚠ O aviso não saiu: o telefone do cliente não é um celular do Brasil');
  assert.equal(E.linhaDosAvisos(null, espera(5), { ...nao, motivo: null }), '⚠ O aviso não saiu');
});
caso('"Avisar de novo" só depois de um aviso que saiu', () => {
  assert.equal(E.jaAvisado({ avisoDoPronto: saiu(5) }), true);
  assert.equal(E.jaAvisado({ avisadoProntoEm: ha(5), avisoDoPronto: { em: ha(5), saiu: false, motivo: null } }), false);
  assert.equal(E.jaAvisado({ avisadoProntoEm: ha(5) }), true);
  assert.equal(E.jaAvisado({ avisadoProntoEm: null, avisoDoPronto: null }), false);
});
caso('a marca do cliente', () => {
  assert.equal(E.marcaDoCliente(null), null);
  assert.equal(E.marcaDoCliente({ pedidos: 0, classe: null, comMaisUm: 'atencao' }), null);
  assert.equal(E.marcaDoCliente({ pedidos: 1, classe: 'atencao', comMaisUm: 'alerta' }), '⚠ Já deixou 1 pedido sem buscar');
  assert.equal(E.marcaDoCliente({ pedidos: 3, classe: 'bloqueado', comMaisUm: 'bloqueado' }), '⛔ Bloqueado para retirada · já deixou 3 pedidos sem buscar');
  assert.equal(E.marcaDoCliente({ pedidos: 0, classe: 'bloqueado', comMaisUm: 'bloqueado' }), '⛔ Bloqueado para retirada');
});

// ── o cancelamento ──
caso('"O cliente não veio buscar" só cabe na retirada pronta, fora do totem', () => {
  assert.equal(E.cabeNaoBuscou({ tipo: 'retirada', status: 'pronto', canal: 'cardapio' }), true);
  assert.equal(E.cabeNaoBuscou({ tipo: 'retirada', status: 'producao', canal: 'cardapio' }), false);
  assert.equal(E.cabeNaoBuscou({ tipo: 'delivery', status: 'pronto', canal: 'cardapio' }), false);
  for (const canal of ['totem', 'gogem']) assert.equal(E.cabeNaoBuscou({ tipo: 'retirada', status: 'pronto', canal }), false);
});
caso('o motivo gravado: a opção e o que a pessoa escreveu', () => {
  assert.equal(E.textoDoMotivo('nao_buscou', '  liguei   2 vezes '), 'O cliente não veio buscar: liguei 2 vezes');
  assert.equal(E.textoDoMotivo('desistiu', ''), 'O cliente desistiu');
  assert.equal(E.textoDoMotivo('outro', 'caiu no chão'), 'caiu no chão');
  assert.equal(E.textoDoMotivo(null, ''), '');
});
caso('a frase da contagem segue a conta do servidor', () => {
  const p = { clienteNome: 'Ana Exemplo', clienteTelefone: '21900000000', canal: 'cardapio' };
  assert.equal(E.fraseDaContagem(p, { pedidos: 0, classe: null, comMaisUm: 'atencao' }), 'Conta para Ana: é a 1ª vez (atenção).');
  assert.equal(E.fraseDaContagem(p, { pedidos: 2, classe: 'alerta', comMaisUm: 'bloqueado' }), 'Conta para Ana: é a 3ª vez, e o cadastro fica bloqueado para retirada.');
  assert.match(E.fraseDaContagem(p, { pedidos: 3, classe: 'bloqueado', comMaisUm: 'bloqueado' }), /já está bloqueado/);
});
caso('sem o telefone do cliente, ou no iFood e na 99 (o número é da central), a contagem de ninguém muda', () => {
  for (const p of [{ clienteTelefone: null, canal: 'cardapio' }, { clienteTelefone: '08000000000', canal: 'ifood' }, { clienteTelefone: '21900000000', canal: '99food' }])
    assert.match(E.fraseDaContagem(p, null), /a contagem de ninguém muda/);
  assert.match(E.fraseDaContagem({ clienteTelefone: null }, null, true), /Não consegui ler/);
});

// ── 2) a lista de Clientes ──────────────────────────────────────────────────────────────────────────────────────
const linha = (extra = {}) => ({
  chave: '21900000000', telefone: '21900000000', nome: 'Ana Exemplo', clienteId: null, unidadeId: 'u1', unidadeNome: 'Loja Centro', situacao: 'bloqueado', aMao: false,
  motivo: null, decididoPor: null, decididoEm: null, pedidos: 3, pagaAntes: true,
  historico: [{ id: '1', numero: '10', total: 54.9, em: '2026-12-26T23:00:00.000Z', porNome: 'Bia', conta: true }], ...extra,
});
caso('o motivo: a conta dos pedidos, ou a decisão de uma pessoa', () => {
  const m = L.motivoDaLinha(linha(), 180, '2026-12-26');
  assert.equal(m.titulo, '3 pedidos não buscados em 6 meses');
  assert.equal(liso(m.apoio), 'o último em 26/12, R$ 54,90');
  assert.equal(L.motivoDaLinha(linha({ pedidos: 1, situacao: 'atencao' }), 180, '2026-12-26').titulo, '1 pedido não buscado em 6 meses');
  const aMao = L.motivoDaLinha(linha({ aMao: true, motivo: 'número errado', decididoPor: 'Ana', decididoEm: '2026-12-20T15:00:00.000Z' }), 180, '2027-01-02');
  assert.deepEqual(aMao, { titulo: 'Bloqueado por Ana', apoio: '“número errado” · 20/12/2026' });
});
caso('o dia do pedido é o da loja (23h30 aqui já é o dia seguinte em Londres)', () => {
  assert.equal(L.diaDaRetirada('2026-12-27T02:30:00.000Z', '2026-12-27'), '26/12');
  assert.equal(L.diaDaRetirada(null, '2026-12-27'), '');
});
caso('onde está bloqueado, e o que ele ainda pode', () => {
  assert.deepEqual(L.ondeEstaBloqueado(linha()), { titulo: 'Retirada a pagar na loja', apoio: 'Loja Centro · cardápio online e WhatsApp' });
  assert.equal(L.ondeEstaBloqueado(linha({ pagaAntes: false })).titulo, 'Toda retirada');
  assert.equal(L.ondeEstaBloqueado(linha({ unidadeNome: null })).apoio, 'Todas as lojas · cardápio online e WhatsApp');
  assert.equal(L.ondeEstaBloqueado(linha({ situacao: 'alerta' })).titulo, 'Não está bloqueado');
  assert.match(L.oQueAindaPode(linha()), /retirar pagando antes no Pix/);
  assert.doesNotMatch(L.oQueAindaPode(linha({ pagaAntes: false })), /Pix/);
});
caso('o telefone com DDD, com e sem o 55', () => {
  assert.equal(L.telefoneComDdd('5521987654321'), '(21) 98765-4321');
  assert.equal(L.telefoneComDdd('2133334444'), '(21) 3333-4444');
  assert.equal(L.quemE({ nome: ' ', telefone: '21987654321' }), '(21) 98765-4321');
});

// ── 3) a recusa no cardápio ─────────────────────────────────────────────────────────────────────────────────────
caso('a recusa vale só para aquele telefone, na retirada', () => {
  const r = R.recusaDaRetirada({ code: 'RETIRADA_PAGAR_ANTES' }, '(21) 90000-0000');
  assert.deepEqual(r, { tipo: 'pagar_antes', telefone: '21900000000' });
  assert.equal(R.recusaDaRetirada({ code: 'PEDIDO_REPETIDO' }, '21900000000'), null);
  assert.equal(R.recusaDaRetirada(null, '21900000000'), null);
  assert.equal(R.recusaQueVale(r, { tipo: 'retirada', telefone: '21 90000-0000' }), 'pagar_antes');
  assert.equal(R.recusaQueVale(r, { tipo: 'entrega', telefone: '21900000000' }), null);
  assert.equal(R.recusaQueVale(r, { tipo: 'retirada', telefone: '21911111111' }), null);
});
caso('"pagar antes" deixa só o Pix; o texto não conta o motivo (V79)', () => {
  assert.deepEqual(R.formasComARecusa(['pix', 'dinheiro'], 'pagar_antes'), ['pix']);
  assert.deepEqual(R.formasComARecusa(['dinheiro'], 'pagar_antes'), ['dinheiro']);
  assert.deepEqual(R.formasComARecusa(['pix', 'dinheiro'], null), ['pix', 'dinheiro']);
  for (const t of ['pagar_antes', 'indisponivel']) assert.doesNotMatch(`${R.TITULO_DA_RECUSA[t]} ${R.textoDaRecusa(t, true)}`, /busc|bloque|deixou/i);
  assert.doesNotMatch(R.textoDaRecusa('indisponivel', false), /entregar/);
});

// ── 4) as telas ─────────────────────────────────────────────────────────────────────────────────────────────────
caso('os 8 ajustes da tela levam os campos que o servidor lê', () => {
  const tela = ler('components', 'atendimento', 'ajustes-do-atendimento.tsx');
  const mapa = /const DA_RETIRADA[^{]*\{([^}]*)\}/.exec(tela)?.[1] ?? '';
  const campos = [...mapa.matchAll(/(\w+): '(\w+)'/g)];
  assert.equal(campos.length, 8);
  for (const [, chave] of campos) assert.ok(tela.includes(`id: '${chave}'`), `${chave} sem o ajuste na tela`);
  let servidor = null;
  try {
    servidor = readFileSync(join(src, '..', '..', 'backend', 'src', 'modules', 'retirada-nao-buscada', 'retirada-nao-buscada.ts'), 'utf8');
  } catch (e) {
    // A imagem só do frontend não traz o servidor; no CI o repositório vem inteiro.
    if (e?.code !== 'ENOENT' || process.env.CI) throw e;
    return console.log('  · servidor fora desta pasta: não compara os campos');
  }
  const colunas = /COLUNAS_DO_AJUSTE[^{]*\{([^}]*)\}/.exec(servidor)?.[1] ?? '';
  assert.deepEqual(campos.map((c) => c[2]).sort(), [...colunas.matchAll(/(\w+): '/g)].map((c) => c[1]).sort());
});
caso('toda tela que cancela a retirada pronta manda o motivo e o `naoRetirou`', () => {
  for (const p of [['app', 'pdv', 'retirada', 'page.tsx'], ['components', 'delivery', 'cancelar-pedido.tsx'], ['components', 'atendimento', 'retirada-do-caso.tsx']]) {
    const t = ler(...p);
    assert.ok(t.includes('useMotivoDoCancelamento('), p.join('/'));
    assert.match(t, /cancelarDelivery\([\s\S]{0,260}naoRetirou/, p.join('/'));
  }
  // O Painel e Delivery › Cupons cancelam pela peça comum (02/01/2027), nunca por um formulário próprio.
  for (const nome of ['pedido-detalhe.tsx', 'relatorio-pedido-gaveta.tsx']) {
    const t = ler('components', 'delivery', nome);
    assert.ok(t.includes("from './cancelar-pedido'") || t.includes("from '@/components/delivery/cancelar-pedido'"), nome);
    assert.ok(!t.includes('cancelarDelivery('), `${nome}: cancela fora da peça comum`);
  }
});

console.log(`check:retirada-espera — ${n} conferências`);
