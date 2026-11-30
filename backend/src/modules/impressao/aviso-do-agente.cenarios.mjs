// O corpo do aviso de ERRO que o AGENTE das lojas em modo nuvem manda (edge/print-agent.mjs → `corpoDoAvisoDoAgente`, em
// edge/escpos.mjs). O impressao-fila.spec.ts usa este corpo, exatamente como o agente o monta, para passar pelo controller
// (IMP-R1-04, conferência da rodada 2). Node puro (o módulo é ESM; o jest é CommonJS): imprime o JSON na última linha.
//  node aviso-do-agente.cenarios.mjs <maquina> <erro>
import { corpoDoAvisoDoAgente } from '../../../edge/escpos.mjs';

const [maquina, erro] = process.argv.slice(2);
process.stdout.write(JSON.stringify(corpoDoAvisoDoAgente({ ok: false, maquina, erro })) + '\n');
