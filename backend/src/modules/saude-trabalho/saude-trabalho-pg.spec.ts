import { provaDosAjustes } from './ajustes-pg.teste-spec';
import { provaDasAnotacoes } from './anotar-pg.teste-spec';
import { provaDosAvisos } from './avisos-pg.teste-spec';
import { BancoDaSaude, SO_O_RELOGIO, URL_PG } from './banco-da-saude.teste-spec';
import { provaDoCelular } from './celular-pg.teste-spec';
import { provaDaClinica } from './clinica-pg.teste-spec';
import { provaDasDatasEDoPapel } from './datas-e-papel-pg.teste-spec';
import { HOJE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { provaDoExpurgo } from './expurgo-pg.teste-spec';
import { provaDaLeitura } from './leitura-pg.teste-spec';
import { provaDaLista } from './lista-pg.teste-spec';
import { provaDaPorta } from './porta-pg.teste-spec';

// SAÚDE E SEGURANÇA DO TRABALHO (fase SS1, mig 632), contra o Postgres de verdade: o que se grava, o que não se grava, quem vê e o que
// acontece com dois ao mesmo tempo. As contas têm a prova delas, sem banco, em `contas-da-saude.spec.ts`. Um banco só para a área inteira:
// montar as migrations é o que leva tempo (ERR-451). Cada prova mora num arquivo.
//
// O relógio do Regem para no dia do desenho (23/02/2027, meio-dia no Rio) e o banco corre em UTC, como na nuvem (V46).
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('saude-trabalho-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

export const MEIO_DIA = new Date(`${HOJE_DO_DESENHO}T15:00:00Z`);

descrever('saúde e segurança do trabalho (Postgres real)', () => {
  const banco = new BancoDaSaude();
  const antes: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of ['EDGE_MODE', 'SAUDE_E_SEGURANCA', 'PRAZOS_DAS_PESSOAS']) antes[k] = process.env[k];
    delete process.env.EDGE_MODE;
    delete process.env.PRAZOS_DAS_PESSOAS;
    process.env.SAUDE_E_SEGURANCA = '1';
    await banco.montar();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: MEIO_DIA });
  });

  afterAll(async () => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await banco.desmontar();
  });

  beforeEach(async () => {
    jest.setSystemTime(MEIO_DIA);
    await banco.limpar();
  });

  provaDaLeitura(banco);
  provaDaLista(banco);
  provaDosAjustes(banco);
  provaDasAnotacoes(banco);
  provaDasDatasEDoPapel(banco);
  provaDoCelular(banco);
  provaDaClinica(banco);
  provaDoExpurgo(banco);
  provaDosAvisos(banco);
  provaDaPorta(banco);
});
