import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENVIO_PARADO_APOS_MS, SEM_NUVEM_APOS_MS, situacaoDaNuvem } from './conexao-nuvem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-34 (auditoria do Edge, 02/12/2026): a faixa "sem conexão com a nuvem" e o ícone da bandeja erravam depois de um acerto
// de relógio (o "ok" gravado antes ficava no futuro e a regra dizia "ok" com a rede fora) e numa falha isolada de ENVIO (a batida
// em 200 e o recebimento andando, mas a regra dizia "falhando"). A anotação vem de `edge/contato-nuvem.mjs` — o MESMO código que
// o sync-daemon usa —, avaliado aqui como texto (ESM puro, sem import; o jest roda em CommonJS).
function carregar(arquivo: string): Record<string, any> {
  const fonte = readFileSync(join(__dirname, '..', '..', '..', 'edge', arquivo), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((x) => x[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}
const m = carregar('contato-nuvem.mjs');
const daemon = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8');

/** O daemon de mentira: o relógio de parede (que a hora do Windows mexe) e o monotônico (que só anda) são separados. */
function processo(inicioParede: number) {
  const memoria = m.criarMemoriaDoContato();
  let parede = inicioParede;
  let mono = 1_000;
  let anotacao: any = null;
  return {
    passar(ms: number) {
      parede += ms;
      mono += ms;
    },
    acertarRelogio(ms: number) {
      parede += ms; // só o relógio de parede muda
    },
    bater(ok: boolean) {
      anotacao = m.proximaAnotacao({ ok, atual: anotacao, agora: parede, mono, memoria });
      return anotacao;
    },
    get parede() {
      return parede;
    },
    get anotacao() {
      return anotacao;
    },
    /** O processo reinicia: a memória some, a anotação gravada fica. */
    reiniciar() {
      Object.assign(memoria, m.criarMemoriaDoContato());
      mono = 50;
    },
  };
}

describe('EDGE-R1-34 — o contato com a nuvem pelo relógio que não volta', () => {
  const T = Date.parse('2026-12-02T22:00:00Z');

  it('o relógio volta 1 h depois de uma batida boa e a rede cai 3 min: FALHANDO (antes: "ok" por mais de uma hora)', () => {
    const p = processo(T);
    p.bater(true);
    p.passar(10_000);
    p.acertarRelogio(-60 * 60_000);
    for (let i = 0; i < 4; i++) {
      p.bater(false);
      p.passar(60_000);
    }
    // 3 min e pouco sem a nuvem, contados pelo monotônico.
    const s = situacaoDaNuvem(JSON.stringify(p.anotacao), p.parede);
    expect(s).toMatchObject({ situacao: 'falhando', motivo: 'falha' });
    expect(p.parede - s.desde!).toBeGreaterThanOrEqual(SEM_NUVEM_APOS_MS);
    // A regra antiga, só com os campos de antes, dizia "ok": o "ok" gravado ficou no futuro e a falha nova parecia mais velha.
    const legado = { okEm: p.anotacao.okEm, falhandoDesde: p.anotacao.falhandoDesde };
    expect(Date.parse(legado.okEm)).toBeGreaterThan(p.parede);
    // E a anotação ANTIGA (o daemon de antes, que a loja ainda tem até o .exe) também não diz mais "ok" com o "ok" no futuro.
    expect(situacaoDaNuvem(JSON.stringify(legado), p.parede).situacao).toBe('falhando');
  });

  it('o relógio volta NO MEIO da falha: segue contando, e a faixa aparece aos 2 min reais', () => {
    const p = processo(T);
    p.bater(true);
    p.passar(5_000);
    p.bater(false);
    p.passar(60_000);
    p.acertarRelogio(-30 * 60_000);
    p.bater(false);
    expect(situacaoDaNuvem(p.anotacao, p.parede).situacao).toBe('ok'); // 1 min: ainda um piscar
    p.passar(61_000);
    p.bater(false);
    expect(situacaoDaNuvem(p.anotacao, p.parede)).toMatchObject({ situacao: 'falhando', motivo: 'falha' });
  });

  it('o relógio ADIANTA durante a falha: não antecipa a faixa além do tempo real', () => {
    const p = processo(T);
    p.bater(true);
    p.passar(5_000);
    p.bater(false);
    p.acertarRelogio(+60 * 60_000);
    p.passar(30_000);
    p.bater(false);
    expect(situacaoDaNuvem(p.anotacao, p.parede).situacao).toBe('ok');
  });

  it('a batida volta a responder: ok na hora, e a falha antiga não conta', () => {
    const p = processo(T);
    p.bater(false);
    p.passar(5 * 60_000);
    p.bater(false);
    expect(situacaoDaNuvem(p.anotacao, p.parede).situacao).toBe('falhando');
    p.passar(1_000);
    p.bater(true);
    expect(situacaoDaNuvem(p.anotacao, p.parede)).toEqual({ situacao: 'ok', motivo: null, desde: p.parede, semConexaoDesde: null });
  });

  it('o daemon parou (nenhuma anotação nova há 5 min): sem notícia; e nunca conta tempo negativo se o relógio voltou', () => {
    const p = processo(T);
    p.bater(true);
    expect(situacaoDaNuvem(p.anotacao, p.parede + ENVIO_PARADO_APOS_MS)).toMatchObject({ situacao: 'falhando', motivo: 'sem_noticia' });
    expect(situacaoDaNuvem(p.anotacao, p.parede + ENVIO_PARADO_APOS_MS - 1_000).situacao).toBe('ok');
    expect(situacaoDaNuvem(p.anotacao, p.parede - 60 * 60_000)).toMatchObject({ situacao: 'ok', desde: p.parede - 60 * 60_000 });
  });

  it('o processo reinicia no meio da falha: parte do que a anotação gravada diz (coerente com agora)', () => {
    const p = processo(T);
    p.bater(true);
    p.passar(10_000);
    p.bater(false);
    p.passar(90_000);
    p.bater(false);
    p.reiniciar();
    p.passar(31_000);
    p.bater(false);
    expect(situacaoDaNuvem(p.anotacao, p.parede)).toMatchObject({ situacao: 'falhando', motivo: 'falha' });
    // A anotação gravada no FUTURO (antes de o relógio voltar) não serve de ponto de partida: conta do zero.
    const q = processo(T);
    q.bater(false);
    q.acertarRelogio(-60 * 60_000);
    q.reiniciar();
    q.bater(false);
    expect(q.anotacao.falhandoHaMs).toBe(0);
  });

  it('o daemon anota o CONTATO pela batida (HTTP 2xx), não pelo erro do ciclo de envio, e com o relógio monotônico', () => {
    expect(daemon).toMatch(/await anotarContatoNuvem\(res\.ok\);/);
    expect(daemon).not.toMatch(/anotarContatoNuvem\(res\.ok && !erro\)/);
    expect(daemon).toMatch(/proximaAnotacao\(\{ ok, atual, agora: Date\.now\(\), mono: performance\.now\(\), memoria: memoriaDoContato \}\)/);
    expect(daemon).toMatch(/from '\.\/contato-nuvem\.mjs'/);
  });

  it('a anotação ANTIGA segue valendo como antes (a loja tem o daemon de antes até o próximo .exe)', () => {
    const ha = (ms: number) => new Date(T - ms).toISOString();
    expect(situacaoDaNuvem(JSON.stringify({ okEm: ha(9 * 60_000), falhandoDesde: ha(SEM_NUVEM_APOS_MS) }), T)).toMatchObject({ situacao: 'falhando', motivo: 'falha' });
    expect(situacaoDaNuvem(JSON.stringify({ okEm: ha(30_000), falhandoDesde: null }), T).situacao).toBe('ok');
    // A falha gravada no futuro (o relógio voltou no meio dela): falhando já, de duração desconhecida.
    expect(situacaoDaNuvem(JSON.stringify({ okEm: ha(60 * 60_000), falhandoDesde: new Date(T + 30 * 60_000).toISOString() }), T)).toMatchObject({ situacao: 'falhando', motivo: 'falha' });
  });
});
