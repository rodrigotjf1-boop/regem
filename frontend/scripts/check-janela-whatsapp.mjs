// A ENTREGA NO WHATSAPP OFICIAL NA TELA (ERR-1769, 11/12/2026): o dono mandou o cardápio ao próprio número fora das 24 h,
// a Meta recusou depois (131047, gravado no `status` pelo webhook) e a caixa mostrava a bolha verde e "Cardápio enviado".
// Confere:
//   1) as regras de `src/lib/whatsapp-entrega.ts`: o motivo da recusa em português (o código conhecido, o desconhecido
//      com o código, o que não falhou) e o aviso de fora da janela (fechada sem mensagem nova do cliente; aberta, sem a
//      janela ou com o cliente escrevendo depois = sem aviso);
//   2) a MESMA forma nos dois lados (V74): os campos que a tela lê (`janela`, `ultimaEntrada`, `'fechada'`) são os que a
//      lista de conversas do servidor devolve (`whatsapp-cloud.service.ts` + `janela-de-atendimento.ts`);
//   3) as duas telas usam as regras: Delivery › WhatsApp e a conversa do caso no Atendimento.
// Uso: npm run check:janela-whatsapp
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const backend = join(aqui, '..', '..', 'backend', 'src');
const ler = (...p) => readFileSync(join(src, ...p), 'utf8');
const doServidor = (...p) => readFileSync(join(backend, ...p), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'check-janela-whatsapp-'));

const transpilar = (texto) =>
  ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  writeFileSync(join(tmp, 'whatsapp-entrega.mjs'), transpilar(ler('lib', 'whatsapp-entrega.ts')));
  const W = await import(pathToFileURL(join(tmp, 'whatsapp-entrega.mjs')).href);

  caso('o motivo da recusa da Meta sai em português (o 131047 da janela de 24 h)', () => {
    const real =
      'failed: 131047 Re-engagement message Message failed to send because more than 24 hours have passed since the customer last replied to this number.';
    assert.match(W.motivoDaFalha(real), /não escreve há mais de 24 h/);
    assert.match(W.motivoDaFalha('failed: 470 Message failed to send'), /não escreve há mais de 24 h/);
    assert.match(W.motivoDaFalha('failed: 131026 Message Undeliverable'), /não conseguiu entregar/);
    // O desconhecido leva o código e um pedaço do texto da Meta; sem código, a frase geral.
    assert.equal(W.motivoDaFalha('failed: 999999 Algo novo'), 'a Meta recusou (código 999999: Algo novo)');
    assert.equal(W.motivoDaFalha('failed'), 'a Meta não entregou');
  });

  caso('o que não falhou não vira "não saiu"', () => {
    for (const s of ['sent', 'delivered', 'read', 'accepted', null, undefined, '', 42, 'failedx'])
      assert.equal(W.motivoDaFalha(s), null, `"${s}" não falhou`);
  });

  caso('fora da janela só com a conversa fechada e nenhuma mensagem do cliente depois da que o servidor viu', () => {
    const conv = { janela: 'fechada', ultimaEntrada: 1000 };
    const daLoja = { fromMe: true, timestamp: 5000 };
    assert.equal(W.foraDaJanela(conv, [{ fromMe: false, timestamp: 1000 }, daLoja]), true);
    // O cliente acabou de escrever (a conversa relê a cada 4 s, a lista a cada 8 s): a janela reabriu.
    assert.equal(W.foraDaJanela(conv, [{ fromMe: false, timestamp: 1000 }, { fromMe: false, timestamp: 6000 }]), false);
    // Aberta, sem a janela (Evolution, conversa nova) ou "não se sabe": nunca avisa.
    assert.equal(W.foraDaJanela({ janela: 'aberta', ultimaEntrada: 1000 }, [daLoja]), false);
    assert.equal(W.foraDaJanela({ janela: null }, [daLoja]), false);
    assert.equal(W.foraDaJanela(null, [daLoja]), false);
    assert.equal(W.foraDaJanela({ pausada: false }, []), false);
    // Nunca escreveu (fechada, sem a última entrada): avisa; a primeira mensagem dele reabre.
    assert.equal(W.foraDaJanela({ janela: 'fechada', ultimaEntrada: null }, [daLoja]), true);
    assert.equal(W.foraDaJanela({ janela: 'fechada', ultimaEntrada: null }, [{ fromMe: false, timestamp: 7000 }]), false);
  });

  caso('os campos que a tela lê são os que a lista de conversas do servidor devolve (V74)', () => {
    const janela = doServidor('modules', 'whatsapp', 'janela-de-atendimento.ts');
    assert.match(janela, /export const JANELA_DE_ATENDIMENTO_S = 24 \* 60 \* 60;/);
    assert.match(janela, /janela:\s*p\.agora < ate \? 'aberta' : 'fechada'/);
    const nuvem = doServidor('modules', 'whatsapp', 'whatsapp-cloud.service.ts');
    const ini = nuvem.indexOf('async listarConversas(');
    assert.ok(ini > 0, 'não achei listarConversas no serviço da API oficial');
    const corpo = nuvem.slice(ini, nuvem.indexOf('\n  async mensagens(', ini));
    assert.match(corpo, /ultimaEntrada:\s*_ultimaEntrada \|\| null/);
    assert.match(corpo, /\.\.\.janelaDaConversa\(/);
    // O relógio é o do banco (V144), nunca a hora da API.
    assert.match(corpo, /extract\(epoch from now\(\)\)/);
    assert.doesNotMatch(corpo, /agora\s*=\s*Date\.now\(\)/);
    // A mensagem leva o `status` que a bolha lê.
    assert.match(nuvem, /status:\s*l\.status \?\? null,/);
  });

  caso('as duas telas mostram o "não saiu" e o aviso das 24 h', () => {
    for (const arq of [['app', 'whatsapp', 'page.tsx'], ['components', 'atendimento', 'conversa-do-caso.tsx']]) {
      const t = ler(...arq);
      const nome = arq.join('/');
      assert.match(t, /from '@\/lib\/whatsapp-entrega'/, `${nome}: não importa as regras`);
      assert.match(t, /motivoDaFalha\(m\.status\)/, `${nome}: a bolha não lê a recusa`);
      assert.match(t, /✕ não saiu: \{falha\}/, `${nome}: a bolha não diz "não saiu"`);
      assert.match(t, /foraDaJanela\(/, `${nome}: sem o aviso da janela`);
      assert.match(t, /\{AVISO_FORA_DA_JANELA\}/, `${nome}: o aviso não aparece`);
      assert.match(t, /role="status"[^>]*>\s*\{AVISO_FORA_DA_JANELA\}/, `${nome}: o aviso sem role="status"`);
    }
  });

  console.log(`check:janela-whatsapp — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
