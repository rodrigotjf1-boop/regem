// O PEDIDO QUE JÁ ESTÁ COM O SERVIDOR DA LOJA (ERR-1921, 24/12/2026): o sinal da loja caiu depois do aceite dela, a nuvem aceitou de
// novo e o mesmo pedido virou duas vendas. O servidor passou a recusar esse aceite com 409 `PEDIDO_NA_LOJA`. Confere:
//   1) a regra pura `src/lib/pedido-na-loja.ts`: a recusa reconhecida pelo código e o que a tela faz com as recusas do "Avançar" de
//      vários — uma só com a loja abre o diálogo; mais de uma vira aviso; o outro motivo segue no aviso de sempre;
//   2) as frases da linha do tempo (`src/lib/envios-pedido.ts`) para as duas marcas do servidor da loja, e as de antes intactas;
//      e para a entrega que o aplicativo deu por terminada antes de a loja conferir o pagamento (ERR-2110);
//   3) os nomes gravados são os do servidor (`backend/src/modules/delivery/pedido-na-loja.ts` e `entrega-fechada-pelo-canal.ts`);
//   4) as duas telas que aceitam pedido (Painel do Delivery e Retirada) abrem o diálogo, e só ele manda o `mesmoNaLoja`.
// Uso: npm run check:pedido-na-loja
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const ler = (...partes) => readFileSync(join(src, ...partes), 'utf8');

const tmp = mkdtempSync(join(tmpdir(), 'check-pedido-na-loja-'));
const carregar = async (nome) => {
  const saida = ts.transpileModule(ler('lib', `${nome}.ts`), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
  writeFileSync(join(tmp, `${nome}.mjs`), saida.outputText);
  return import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
};
const { CODIGO_PEDIDO_NA_LOJA, recusouPorEstarNaLoja, recusasDoAvancar } = await carregar('pedido-na-loja');
const { fraseEnvio, ehCliente } = await carregar('envios-pedido');
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

// O erro como o `ApiError` da tela: um Error com o `code` do servidor.
const erroDaApi = (code, message) => Object.assign(new Error(message), { code, status: 409 });
const daLoja = (texto = 'Este pedido já está no servidor da loja (desde 00:03).') => erroDaApi('PEDIDO_NA_LOJA', texto);

caso('a recusa é reconhecida só pelo código do servidor', () => {
  assert.equal(recusouPorEstarNaLoja(daLoja()), true);
  for (const e of [erroDaApi('PEDIDO_EM_ALTERACAO', 'x'), new Error('Pedido já foi aceito.'), 'PEDIDO_NA_LOJA', null, undefined, 409, {}])
    assert.equal(recusouPorEstarNaLoja(e), false);
});

caso('o "Avançar" de vários: um pedido com a loja abre o diálogo dele, com a mensagem do servidor', () => {
  const p = { id: 'a', numero: 227 };
  assert.deepEqual(recusasDoAvancar([{ pedido: p, erro: daLoja() }]), {
    dialogo: { pedido: p, mensagem: 'Este pedido já está no servidor da loja (desde 00:03).' },
    avisos: [],
  });
});

caso('dois ou mais com a loja viram um aviso, sem diálogo por cima de diálogo', () => {
  const r = recusasDoAvancar([
    { pedido: { id: 'a' }, erro: daLoja() },
    { pedido: { id: 'b' }, erro: daLoja() },
  ]);
  assert.equal(r.dialogo, null);
  assert.equal(r.avisos.length, 1);
  assert.match(r.avisos[0], /^2 pedidos já estão com o servidor da loja, e quem aceita é ele\./);
  assert.match(r.avisos[0], /avance um de cada vez/);
});

caso('a recusa por outro motivo segue no aviso de sempre, junto com o diálogo do que está com a loja', () => {
  const p = { id: 'a' };
  const r = recusasDoAvancar([
    { pedido: { id: 'b' }, erro: new Error('Pedido já foi aceito.') },
    { pedido: p, erro: daLoja() },
    { pedido: { id: 'c' }, erro: 'sem motivo' },
  ]);
  assert.equal(r.dialogo?.pedido, p);
  assert.deepEqual(r.avisos, ['2 pedido(s) não avançaram: Pedido já foi aceito.']);
  assert.deepEqual(recusasDoAvancar([{ pedido: p, erro: 'sem motivo' }]).avisos, ['1 pedido(s) não avançaram: erro']);
  assert.deepEqual(recusasDoAvancar([]), { dialogo: null, avisos: [] });
});

caso('a linha do tempo diz com quem o pedido está e o aviso em nome da loja — nunca "Enviado ao servidor_da_loja"', () => {
  assert.equal(fraseEnvio({ destino: 'servidor_da_loja', acao: 'na_loja', resultado: 'enviado' }), 'Pedido no servidor da loja');
  assert.equal(fraseEnvio({ destino: 'servidor_da_loja', acao: 'avisado_pela_loja', resultado: 'enviado' }), 'Aviso em nome da loja');
  assert.equal(fraseEnvio({ destino: 'servidor_da_loja', acao: 'avisado_pela_loja', resultado: 'nao_enviado' }), 'Aviso em nome da loja');
  assert.equal(fraseEnvio({ destino: 'servidor_da_loja', acao: 'outra_marca', resultado: 'enviado' }), 'Servidor da loja');
  assert.equal(ehCliente('servidor_da_loja'), false);
  // As de antes.
  assert.equal(fraseEnvio({ destino: 'ifood', acao: 'confirm', resultado: 'enviado' }), 'Enviado ao iFood: pedido aceito');
  assert.equal(fraseEnvio({ destino: 'cliente_whatsapp', acao: 'confirmado', resultado: 'enviado' }), 'Enviado ao cliente, pelo WhatsApp: pedido em produção');
  assert.equal(fraseEnvio({ destino: '99food', acao: 'ready', resultado: 'falhou' }), 'Falhou ao enviar ao 99Food: pedido pronto');
});

caso('a entrega que o aplicativo deu por terminada diz quem terminou — nunca "Não enviado ao iFood: fim pelo canal"', () => {
  const doServidor = readFileSync(join(src, '..', '..', 'backend', 'src', 'modules', 'delivery', 'entrega-fechada-pelo-canal.ts'), 'utf8');
  const acao = /export const ACAO_FIM_PELO_CANAL\s*=\s*'([^']+)'/.exec(doServidor)?.[1];
  assert.ok(acao, 'a marca do servidor');
  assert.equal(fraseEnvio({ destino: 'ifood', acao, resultado: 'nao_enviado' }), 'iFood deu a entrega por terminada');
  assert.equal(fraseEnvio({ destino: 'anotaai', acao, resultado: 'nao_enviado' }), 'Anota AI deu a entrega por terminada');
});

caso('o código, o destino e as marcas são os mesmos do servidor', () => {
  const servidor = readFileSync(join(src, '..', '..', 'backend', 'src', 'modules', 'delivery', 'pedido-na-loja.ts'), 'utf8');
  const constante = (nome) => new RegExp(`export const ${nome}\\s*=\\s*'([^']+)'`).exec(servidor)?.[1];
  assert.equal(constante('CODIGO_PEDIDO_NA_LOJA'), CODIGO_PEDIDO_NA_LOJA);
  const frase = (acao) => fraseEnvio({ destino: constante('DESTINO_DA_LOJA'), acao, resultado: 'enviado' });
  assert.equal(frase(constante('ACAO_NA_LOJA')), 'Pedido no servidor da loja');
  assert.equal(frase(constante('ACAO_AVISADO_PELA_LOJA')), 'Aviso em nome da loja');
});

caso('as telas que aceitam pedido abrem o diálogo, e só ele aceita "assim mesmo"', () => {
  const telas = [];
  const varrer = (pasta) => {
    for (const nome of readdirSync(pasta)) {
      const caminho = join(pasta, nome);
      if (statSync(caminho).isDirectory()) varrer(caminho);
      else if (/\.tsx?$/.test(nome) && /api\s*\.\s*aceitarDelivery\s*\(/.test(readFileSync(caminho, 'utf8'))) telas.push(caminho);
    }
  };
  varrer(src);
  assert.ok(telas.length >= 3, `esperava o Painel, a Retirada e o diálogo (${telas.length})`);
  for (const caminho of telas) {
    const texto = readFileSync(caminho, 'utf8');
    const ehODialogo = caminho.endsWith('pedido-na-loja-dialogo.tsx');
    assert.equal(/mesmoNaLoja\s*:\s*true/.test(texto), ehODialogo, `${caminho}: o "mesmoNaLoja" é só do diálogo`);
    if (!ehODialogo) {
      assert.match(texto, /recusouPorEstarNaLoja\s*\(/, `${caminho}: aceita pedido e não trata o que já está com a loja`);
      assert.match(texto, /<PedidoNaLojaDialogo\b/, `${caminho}: aceita pedido e não abre o diálogo`);
    }
  }
  // O "Avançar" do pedido escolhido leva o pedido: sem ele o diálogo não abre.
  assert.match(ler('app', 'delivery', 'page.tsx'), /acao\(\s*api\.aceitarDelivery\(\s*sel\.id\s*\)\s*,\s*'[^']+'\s*,\s*sel\s*\)/);
});

console.log(`check:pedido-na-loja — ${n} casos, tudo certo.`);
