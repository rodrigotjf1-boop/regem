import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { batidaDePresenca, ultimoSyncDaBatida } from '../licenca/batida-do-servidor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O lado do SERVIDOR DA LOJA da batida (o `heartbeat()` de verdade do `sync-daemon.mjs`, extraído do arquivo) — auditoria do Edge,
// PDF 345cb252, frente K:
//  • EDGE-R1-127 — a batida mandava `ultimoSync = agora` em toda batida, também na do ciclo que falhou: agora manda o fim do último
//    ciclo CONCLUÍDO (`sync_ultimo_ok`) e a hora da batida (`batidaEm`), e a nuvem conta a idade pela diferença;
//  • EDGE-R1-108 — a antecipada e a de antes da restauração vão marcadas como PRESENÇA.
// O lado da nuvem (o estado corrente e a amostra) está no `heartbeat-disco-pg.spec.ts`. A prova no código antigo roda este mesmo
// arquivo contra o daemon de antes.

const FONTE = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');

/** O texto de uma função de topo do daemon (da assinatura ao `}` da coluna 0). */
function trechoDaFuncao(assinatura: string): string {
  const ini = FONTE.indexOf(assinatura);
  const fim = FONTE.indexOf('\n}\n', ini);
  if (ini < 0 || fim < 0) throw new Error(`sync-daemon.mjs mudou: ${assinatura} não encontrada`);
  return FONTE.slice(ini, fim + 2);
}

describe('a batida do daemon (EDGE-R1-127 e EDGE-R1-108)', () => {
  function batidaDoDaemon(dep: { estado: Map<string, string>; enviados: any[]; bancoFora?: boolean }) {
    const fabrica = new Function(
      'getState', 'process', 'fpEdge', 'coletarSaude', 'falhandoDesde', 'impressorasEsperandoAgora', 'fetchT', 'CLOUD', 'TOKEN',
      'anotarContatoNuvem',
      `${trechoDaFuncao('async function heartbeat(')}\nreturn heartbeat;`,
    );
    return fabrica(
      async (k: string, d: string) => {
        if (dep.bancoFora) throw new Error('o banco da loja não respondeu');
        return dep.estado.has(k) ? dep.estado.get(k) : d;
      },
      { env: { APP_VERSION: '1.30.19' } },
      () => 'fp-da-maquina',
      async () => ({ saude: { servicos: { pg: 'Running' } }, discoLivreMb: 9000 }),
      null,
      async () => [],
      async (url: string, opts: any) => {
        dep.enviados.push({ url, corpo: JSON.parse(opts.body) });
        return { ok: true, json: async () => ({}) };
      },
      'https://nuvem.teste/api/v1',
      'token-do-servidor',
      async () => undefined,
    ) as (pullN: number, pushN: number, erro: string | null, comSaude?: boolean, o?: { presenca?: boolean }) => Promise<any>;
  }

  // O último ciclo concluído 8 min antes da batida (18h00 × 18h08), ANCORADO no relógio de verdade: a batida do daemon carimba
  // `batidaEm` com o `Date` real — uma data fixa ficava no futuro conforme a hora em que o teste roda (V46, ERR-155).
  const oitoMinutosAtras = () => new Date(Date.now() - 8 * 60_000).toISOString();

  it('EDGE-R1-127: a do ciclo que falhou leva o último ciclo CONCLUÍDO (18h00), não a hora da batida (18h08)', async () => {
    const ultimoOk = oitoMinutosAtras();
    const estado = new Map([['sync_ultimo_ok', ultimoOk]]);
    const enviados: any[] = [];
    const antes = Date.now();
    await batidaDoDaemon({ estado, enviados })(1, 0, 'push: HTTP 502', true);
    const [{ url, corpo }] = enviados;
    expect(url).toBe('https://nuvem.teste/api/v1/edge/heartbeat');
    expect([corpo.estado, corpo.erro, corpo.comSaude]).toEqual(['erro', 'push: HTTP 502', true]);
    expect(corpo.ultimoSync).toBe(ultimoOk); // antes: a hora desta batida
    // A hora da batida vai à parte, pelo MESMO relógio: a nuvem conta a idade pela diferença.
    expect(Date.parse(corpo.batidaEm)).toBeGreaterThanOrEqual(antes);
    const idadeMs = Date.parse(corpo.batidaEm) - Date.parse(ultimoOk);
    expect(idadeMs).toBeGreaterThanOrEqual(8 * 60_000);
    expect(ultimoSyncDaBatida(corpo)).toEqual({ tipo: 'idade', idadeMs });
    expect(corpo.presenca).toBeUndefined();
    expect(batidaDePresenca(corpo)).toBe(false);
  });

  it('EDGE-R1-127: sem o último ok (nunca concluiu) ou com o banco fora, a batida sai sem ele — a nuvem mantém o que tinha', async () => {
    for (const bancoFora of [false, true]) {
      const enviados: any[] = [];
      await batidaDoDaemon({ estado: new Map(), enviados, bancoFora })(0, 0, null, true);
      expect(enviados).toHaveLength(1); // a batida não se perde
      expect([bancoFora, enviados[0].corpo.ultimoSync]).toEqual([bancoFora, null]);
      expect(ultimoSyncDaBatida(enviados[0].corpo)).toBeNull();
    }
  });

  it('EDGE-R1-108: a antecipada e a de antes da restauração vão marcadas como presença, sem a saúde', async () => {
    const enviados: any[] = [];
    const batida = batidaDoDaemon({ estado: new Map([['sync_ultimo_ok', oitoMinutosAtras()]]), enviados });
    await batida(0, 0, null, false, { presenca: true });
    const { corpo } = enviados[0];
    expect([corpo.presenca, corpo.comSaude, corpo.saude, corpo.fingerprint]).toEqual([true, false, undefined, undefined]);
    expect(batidaDePresenca(corpo)).toBe(true);
    // A do fim do ciclo: completa, com a máquina, a saúde e o disco.
    await batida(3, 2, null, true);
    const completa = enviados[1].corpo;
    expect([completa.presenca, completa.comSaude, completa.fingerprint, completa.discoLivreMb]).toEqual([undefined, true, 'fp-da-maquina', 9000]);
    expect(batidaDePresenca(completa)).toBe(false);
  });

  it('EDGE-R1-108: o ciclo chama a antecipada e a de antes da restauração como presença, e a do fim do ciclo completa', () => {
    const ciclo = trechoDaFuncao('async function ciclo(');
    expect(ciclo).toMatch(/if \(precisaPingCedo\) await heartbeat\(0, 0, null, false, \{ presenca: true \}\);/);
    expect(ciclo).toMatch(/await heartbeat\(p, u, erro, false, \{ presenca: true \}\);/);
    expect(ciclo).toMatch(/const resposta = await heartbeat\(p, u, erro, true\);/);
  });
});
