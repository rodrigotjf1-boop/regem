// O que a etiquetadora DEVERIA receber no "Testar" do ícone da estação (IMP-R6-06, rodada 6): o texto da etiqueta de teste — a
// cópia da API (`etiquetaDeTeste`, comparada texto a texto com `fila-impressao-regras.ts` no `comando-imprimir-r5.spec.ts`) — pelo
// renderizador do servidor da loja (`escpos.mjs`). Roda em Node puro (os módulos do edge são ESM; o jest é CommonJS): recebe em
// argv[2] o JSON { template, imp, linguagem } e imprime os bytes em base64 na última linha do stdout.
import { renderEscpos } from '../../../edge/escpos.mjs';
import { etiquetaDeTeste, hojeNaOperacao } from '../../../edge/comando-imprimir.mjs';

const a = JSON.parse(process.argv[2] || '{}');
console.log(renderEscpos(etiquetaDeTeste(a.template ?? null, a.imp ?? {}, hojeNaOperacao()), 80, a.linguagem, null).toString('base64'));
