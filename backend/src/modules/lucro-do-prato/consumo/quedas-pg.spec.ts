import { URL_PG } from '../lucro.semente.teste-spec';
import { abrirOConsumo, AGORA, em, MINUTO, type OConsumo } from './consumo.bancada.teste-spec';
import { concluir, ESPERA_DO_CICLO_MS, type VoltaLida } from './quedas.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS QUEDAS DA INTERNET num Postgres de verdade (LP4): a batida do servidor da loja some e volta, e só entra na soma o que é da internet. O que o
// Regem não viu, o computador que reiniciou e a troca de computador ficam de fora, com o nome disso.

const pg = URL_PG ? describe : describe.skip;
const CAIU = em('2026-12-19', '20:00');
const HORA = 60 * MINUTO;
/** O servidor ligou bem antes da queda. */
const LIGADO_ANTES_S = 5 * 86_400;

describe('o que se conclui da volta', () => {
  const v = (o: Partial<VoltaLida> = {}): VoltaLida => ({ id: 'q', caiuEm: CAIU, servidor: 's1', quemVoltou: 's1', ultimoSinal: CAIU + HORA, cicloEm: CAIU + HORA + MINUTO, ligadoHaS: LIGADO_ANTES_S, ...o });
  const voltou = CAIU + HORA;
  const ver = (o: Partial<VoltaLida> = {}, agora = voltou + 2 * MINUTO, naoVi = false) => concluir(v(o), voltou, agora, naoVi);

  it('ligado desde antes da queda, a internet faltou; ligado depois, foi o computador', () => {
    expect(ver()).toBe('internet');
    expect(ver({ ligadoHaS: 180 })).toBe('computador');
  });
  it('a primeira batida ainda traz o tempo ligado de antes da queda: espera-se a completa, até um limite', () => {
    expect(ver({ cicloEm: CAIU - 30_000 })).toBeNull();
    expect(ver({ cicloEm: null })).toBeNull();
    expect(ver({ cicloEm: CAIU + 2 * MINUTO })).toBeNull();
    expect(ver({ cicloEm: CAIU - 30_000 }, voltou + ESPERA_DO_CICLO_MS)).toBe('sem_saber');
  });
  it('outro computador, a volta que o Regem não viu e o tempo ligado que não veio não dizem nada', () => {
    expect(ver({ quemVoltou: 's2' })).toBe('sem_saber');
    expect(ver({}, voltou + 2 * MINUTO, true)).toBe('sem_saber');
    expect(ver({ ligadoHaS: null })).toBe('sem_saber');
    expect(ver({ servidor: null })).toBe('internet');
  });
});

pg('as quedas da internet', () => {
  let b: OConsumo;
  let d: Awaited<ReturnType<OConsumo['rede']>>;
  beforeAll(async () => {
    b = await abrirOConsumo('lucro_quedas');
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);
  beforeEach(async () => {
    process.env.LUCRO_DO_PRATO = '1';
    b.agora(AGORA);
    d = await b.rede();
  });

  /** Uma rotina de um Regem que está no ar há horas e passa de minuto em minuto. */
  const noAr = (doTenant = d.t) => {
    const rotina = b.rotinaDasQuedas();
    const subiu = CAIU - 6 * HORA;
    return {
      rotina,
      passar: (agora: number) => rotina.volta(agora, doTenant, subiu),
      /** De minuto em minuto, de um instante ao outro. */
      ate: async (de: number, fim: number) => {
        const soma = { novas: 0, voltaram: 0 };
        for (let t = de; t <= fim; t += MINUTO) {
          const v = await rotina.volta(t, doTenant, subiu);
          soma.novas += v.novas;
          soma.voltaram += v.voltaram;
        }
        return soma;
      },
    };
  };
  const quedas = async () =>
    (await b.q('select unidade_id, servidor_id, extract(epoch from caiu_em) * 1000 as caiu, extract(epoch from voltou_em) * 1000 as voltou, conclusao from lucro_internet_queda where tenant_id = $1 order by caiu_em, unidade_id', [d.t])).map((q) => ({
      loja: q.unidade_id, servidor: q.servidor_id, caiu: Number(q.caiu), voltou: q.voltou === null ? null : Number(q.voltou), conclusao: q.conclusao,
    }));
  const comServidor = async (loja = d.norte) => {
    const servidor = await b.servidorDa(d.casa, loja);
    await b.sinal(servidor, CAIU, { ligadoHaS: LIGADO_ANTES_S, cicloEm: CAIU - 30_000 });
    return servidor;
  };

  it('a queda do desenho, de 3h20: abre com dez minutos sem sinal, fecha com a hora da volta e entra na soma', async () => {
    const s = await comServidor();
    const { ate, passar } = noAr();
    expect(await ate(CAIU, CAIU + 9 * MINUTO)).toEqual({ novas: 0, voltaram: 0 });
    expect(await ate(CAIU + 10 * MINUTO, CAIU + 30 * MINUTO)).toEqual({ novas: 1, voltaram: 0 });
    expect(await quedas()).toEqual([{ loja: d.norte, servidor: s, caiu: CAIU, voltou: null, conclusao: null }]);
    // Meia hora depois de o Regem ter passado pela última vez não conta como "não vi": a rotina passa de minuto em minuto.
    const volta = CAIU + 200 * MINUTO;
    await ate(CAIU + 31 * MINUTO, volta - MINUTO);
    // A presença: só a hora do sinal anda. O tempo ligado que está lá é o de antes da queda, e ninguém conclui por ele.
    await b.sinal(s, volta);
    expect(await passar(volta)).toEqual({ novas: 0, voltaram: 0 });
    // O fim do ciclo, dois minutos depois: ele estava ligado o tempo todo. A volta é a do primeiro sinal.
    await b.sinal(s, volta + 2 * MINUTO, { ligadoHaS: LIGADO_ANTES_S + 202 * 60 });
    expect(await passar(volta + 2 * MINUTO)).toEqual({ novas: 0, voltaram: 1 });
    expect(await quedas()).toEqual([{ loja: d.norte, servidor: s, caiu: CAIU, voltou: volta, conclusao: 'internet' }]);
    const t = await b.comoFaz(d.paulo).ler();
    expect(t.internet.find((i: any) => i.unidadeId === d.norte).meses[1]).toMatchObject({ mes: '2026-12', minutos: 200, total: '3h20' });
  });

  it('o computador que desligou e ligou não vira queda da internet, nem com o tempo ligado velho na primeira batida', async () => {
    const s = await comServidor();
    const { ate, passar } = noAr();
    await ate(CAIU, CAIU + 60 * MINUTO);
    await b.sinal(s, CAIU + 60 * MINUTO);
    expect(await passar(CAIU + 61 * MINUTO)).toMatchObject({ voltaram: 0 });
    await b.sinal(s, CAIU + 62 * MINUTO, { ligadoHaS: 150 });
    expect(await passar(CAIU + 62 * MINUTO)).toMatchObject({ voltaram: 1 });
    expect(await quedas()).toMatchObject([{ voltou: CAIU + 60 * MINUTO, conclusao: 'computador' }]);
    expect((await b.comoFaz(d.paulo).ler()).internet.find((i: any) => i.unidadeId === d.norte).meses[1]).toMatchObject({ minutos: 0, foraDaConta: 1 });
  });

  it('o primeiro ciclo que não acaba em 15 minutos fecha como "não deu para saber"', async () => {
    const s = await comServidor();
    const { ate, passar } = noAr();
    await ate(CAIU, CAIU + 40 * MINUTO);
    const volta = CAIU + 41 * MINUTO;
    // Ele segue dando sinal de vida, sem nenhuma batida completa.
    for (let min = 0; min <= 16; min++) {
      await b.sinal(s, volta + min * MINUTO);
      expect(await passar(volta + min * MINUTO)).toEqual({ novas: 0, voltaram: min === 15 ? 1 : 0 });
    }
    expect(await quedas()).toMatchObject([{ voltou: volta, conclusao: 'sem_saber' }]);
  });

  it('outro computador assumiu a loja: a queda fecha sem dizer que foi a internet', async () => {
    await comServidor();
    const { ate, passar } = noAr();
    await ate(CAIU, CAIU + 30 * MINUTO);
    const novo = await b.servidorDa(d.casa, d.norte);
    await b.sinal(novo, CAIU + 31 * MINUTO, { ligadoHaS: LIGADO_ANTES_S });
    expect(await passar(CAIU + 31 * MINUTO)).toMatchObject({ voltaram: 1 });
    expect(await quedas()).toMatchObject([{ conclusao: 'sem_saber' }]);
  });

  it('com dois servidores, a loja só está fora quando os dois estão; e a credencial de outro programa não responde pela loja', async () => {
    const s = await comServidor();
    const reserva = await b.servidorDa(d.casa, d.norte);
    const programa = await b.servidorDa(d.casa, d.norte, 'outro-programa');
    const { ate, passar } = noAr();
    for (let t = CAIU; t <= CAIU + 40 * MINUTO; t += MINUTO) {
      await b.sinal(reserva, t, { ligadoHaS: LIGADO_ANTES_S });
      expect(await passar(t)).toEqual({ novas: 0, voltaram: 0 });
    }
    await b.sinal(programa, CAIU + 55 * MINUTO, { ligadoHaS: LIGADO_ANTES_S });
    expect(await ate(CAIU + 41 * MINUTO, CAIU + 55 * MINUTO)).toEqual({ novas: 1, voltaram: 0 });
    expect(await quedas()).toMatchObject([{ servidor: reserva, caiu: CAIU + 40 * MINUTO, voltou: null }]);
    expect(s).not.toBe(reserva);
  });

  it('o nosso lado também cai: logo depois de subir ninguém é dado como fora, e a volta que ele não viu não entra na soma', async () => {
    const s = await comServidor();
    await b.queda(d.casa, d.norte, CAIU, null);
    await b.q('update lucro_internet_queda set servidor_id = $2 where tenant_id = $1', [d.t, s]);
    const outra = await b.servidorDa(d.casa, d.centro);
    await b.sinal(outra, CAIU, { ligadoHaS: LIGADO_ANTES_S });
    await b.sinal(s, CAIU + 50 * MINUTO, { ligadoHaS: LIGADO_ANTES_S });
    const rotina = b.rotinaDasQuedas();
    const agora = CAIU + 3 * HORA;
    expect(await rotina.volta(agora, d.t, agora - MINUTO)).toEqual({ novas: 0, voltaram: 1 });
    expect(await quedas()).toMatchObject([{ loja: d.norte, conclusao: 'sem_saber' }]);
  });

  it('duas réplicas na mesma hora gravam uma linha só; e quem voltou é fechado uma vez', async () => {
    const s = await comServidor();
    const [r1, r2] = [noAr(), noAr()];
    const agora = CAIU + 12 * MINUTO;
    for (const r of [r1, r2]) await r.passar(CAIU + MINUTO);
    const abertas = await Promise.all([r1.passar(agora), r2.passar(agora)]);
    // A rotina que passou onze minutos antes está "voltando a olhar": quem decide é a volta seguinte.
    expect(abertas.reduce((n, v) => n + v.novas, 0)).toBeLessThanOrEqual(1);
    await Promise.all([r1.ate(agora + MINUTO, agora + 10 * MINUTO), r2.ate(agora + MINUTO, agora + 10 * MINUTO)]);
    expect(await quedas()).toHaveLength(1);
    const volta = agora + 11 * MINUTO;
    await b.sinal(s, volta, { ligadoHaS: LIGADO_ANTES_S });
    const fechadas = await Promise.all([r1.passar(volta), r2.passar(volta)]);
    expect(fechadas.reduce((n, v) => n + v.voltaram, 0)).toBe(1);
    expect(await quedas()).toMatchObject([{ conclusao: 'internet', voltou: volta }]);
  });

  it('quem sumiu há mais de um dia, a loja sem servidor e a empresa que desligou o ajuste não viram queda', async () => {
    const { ate } = noAr();
    const s = await comServidor();
    await b.sinal(s, CAIU - 25 * HORA);
    expect(await ate(CAIU, CAIU + 15 * MINUTO)).toMatchObject({ novas: 0 });
    await b.sinal(s, CAIU + 15 * MINUTO);
    await b.q('insert into lucro_ajuste (tenant_id, somar_quedas) values ($1, false)', [d.t]);
    expect(await ate(CAIU + 16 * MINUTO, CAIU + 45 * MINUTO)).toMatchObject({ novas: 0 });
    await b.q('update lucro_ajuste set somar_quedas = true where tenant_id = $1', [d.t]);
    expect(await ate(CAIU + 46 * MINUTO, CAIU + 47 * MINUTO)).toMatchObject({ novas: 1 });
  });

  it('a loja que cai de novo depois de voltar tem duas linhas, e o que tem mais de 400 dias sai', async () => {
    const s = await comServidor();
    const { ate } = noAr();
    await b.queda(d.casa, d.centro, CAIU - 401 * 24 * HORA, 30);
    await b.queda(d.casa, d.centro, CAIU - 399 * 24 * HORA, 30);
    await ate(CAIU, CAIU + 20 * MINUTO);
    await b.sinal(s, CAIU + 21 * MINUTO, { ligadoHaS: LIGADO_ANTES_S });
    await ate(CAIU + 21 * MINUTO, CAIU + 40 * MINUTO);
    const l = await quedas();
    expect(l.map((q) => [q.caiu, q.voltou])).toEqual([[CAIU - 399 * 24 * HORA, CAIU - 399 * 24 * HORA + 30 * MINUTO], [CAIU, CAIU + 21 * MINUTO], [CAIU + 21 * MINUTO, null]]);
  });

  it('com a chave desligada, a rotina nem olha', async () => {
    delete process.env.LUCRO_DO_PRATO;
    const rotina = b.rotinaDasQuedas();
    const olhou = jest.spyOn(rotina, 'volta');
    await rotina.rodar();
    expect(olhou).not.toHaveBeenCalled();
  });
});
