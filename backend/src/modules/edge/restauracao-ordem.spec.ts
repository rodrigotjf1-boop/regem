// O COMEÇO DA RESTAURAÇÃO NO SERVIDOR DA LOJA (sync-daemon.mjs › restaurarSnapshot) — auditoria do Edge, rodada 1 do prompt único
// (04/12/2026), achado da frente F junto do EDGE-R1-61: o painel libera "Restaurar agora" só com nada pedido E nada rodando
// (`livre` = !restaurar_solicitado && !restaurando). O daemon gravava `restaurar_solicitado = 0` ANTES de `restaurando = 1`, em
// comandos separados: no intervalo a tela lia os dois em zero e liberava o botão (um segundo pedido no meio do primeiro).
// Auditoria do Edge, PDF 345cb252 (EDGE-R1-95/96): as gravações soltas do começo deram lugar a UMA transação na vez do pedido
// (`edge/restauracao-estado.mjs › pegarOPedido`) — o pedido consumido e a marca de execução numa instrução só. O comportamento
// (Postgres, a resposta perdida, a vez da API) está em `restauracao-pedido.spec.ts`; aqui, a forma no texto do daemon e do módulo.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const EDGE = join(__dirname, '..', '..', '..', 'edge');
const fonte = readFileSync(join(EDGE, 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');
const modulo = readFileSync(join(EDGE, 'restauracao-estado.mjs'), 'utf8').replace(/\r\n/g, '\n');

describe('restaurarSnapshot — o começo nunca parece "parada" ao painel', () => {
  it('o começo é a transação do módulo: nenhuma gravação solta do pedido ou da marca antes do primeiro `try {`', () => {
    const ini = fonte.indexOf('async function restaurarSnapshot()');
    expect(ini).toBeGreaterThan(-1);
    const comeco = fonte.slice(ini, fonte.indexOf('try {', ini));
    expect(comeco).toMatch(/const pego = await pegarOPedido\(pool, tentativa\);/);
    expect(comeco).not.toMatch(/setState\('(restaurar_solicitado|restaurando|restore_erro|restore_progresso)'/);
  });

  it('na transação do módulo, o pedido consumido e a marca de execução saem na MESMA gravação (uma instrução)', () => {
    const ini = modulo.indexOf('export async function pegarOPedido(');
    const corpo = modulo.slice(ini, modulo.indexOf('\n}\n', ini));
    const gravar = corpo.slice(corpo.indexOf('gravar: ['), corpo.indexOf('],\n        resposta'));
    expect(gravar).toContain("['restaurando', '1']");
    expect(gravar).toContain("['restaurar_solicitado', '0']");
    // `gravarNoEstado` grava a lista inteira numa instrução (unnest) — nunca uma chave por vez.
    expect(modulo).toMatch(/const SQL_GRAVAR =\s*'insert into sync_state \(chave, valor\) select \* from unnest\(\$1::text\[\], \$2::text\[\]\)/);
    expect(modulo).toMatch(/await exec\.query\(SQL_GRAVAR, \[pares\.map\(\(p\) => p\[0\]\), pares\.map\(\(p\) => String\(p\[1\]\)\)\]\);/);
  });
});
