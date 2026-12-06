// O COMEÇO DA RESTAURAÇÃO NO SERVIDOR DA LOJA (sync-daemon.mjs › restaurarSnapshot) — auditoria do Edge, rodada 1 do prompt único
// (04/12/2026), achado da frente F junto do EDGE-R1-61: o painel libera "Restaurar agora" só com nada pedido E nada rodando
// (`livre` = !restaurar_solicitado && !restaurando). O daemon gravava `restaurar_solicitado = 0` ANTES de `restaurando = 1`, em
// comandos separados: no intervalo a tela lia os dois em zero e liberava o botão (um segundo pedido no meio do primeiro). Agora
// `restaurando = 1` vem primeiro e o pedido só sai depois — em nenhum passo do começo a restauração parece parada.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const fonte = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8');

/** As gravações de estado do começo de `restaurarSnapshot`, na ordem do arquivo (até o primeiro `try {`). */
function gravacoesDoComeco(): Array<[string, string]> {
  const ini = fonte.indexOf('async function restaurarSnapshot()');
  expect(ini).toBeGreaterThan(-1);
  const corpo = fonte.slice(ini, fonte.indexOf('try {', ini));
  const re = /setState\('([a-z_]+)',\s*'([^']*)'\)/g;
  const lista: Array<[string, string]> = [];
  for (let m = re.exec(corpo); m; m = re.exec(corpo)) lista.push([m[1], m[2]]);
  return lista;
}

describe('restaurarSnapshot — o começo nunca parece "parada" ao painel', () => {
  it('a cada gravação do começo, o pedido OU a marca de rodando continua ligado', () => {
    const passos = gravacoesDoComeco();
    const chaves = passos.map(([k]) => k);
    expect(chaves).toEqual(expect.arrayContaining(['restaurar_solicitado', 'restaurando']));
    // o estado que o painel lê no momento em que o daemon pega o pedido
    const estado: Record<string, string> = { restaurar_solicitado: '1', restaurando: '0' };
    for (const [k, v] of passos) {
      estado[k] = v;
      const livre = estado.restaurar_solicitado !== '1' && estado.restaurando !== '1';
      expect({ depoisDe: `${k}=${v}`, livre }).toEqual({ depoisDe: `${k}=${v}`, livre: false });
    }
    // e no fim do começo: rodando, sem pedido pendurado
    expect(estado).toMatchObject({ restaurar_solicitado: '0', restaurando: '1' });
  });
});
