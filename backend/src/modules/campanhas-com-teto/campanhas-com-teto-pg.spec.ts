import { AGORA, BancoDasCampanhas, SO_O_RELOGIO, URL_PG } from './banco-das-campanhas.teste-spec';
import { provaDosEncaixes } from './encaixes-pg.teste-spec';
import { provaDeMandar } from './mandar-pg.teste-spec';
import { provaDaOferta } from './oferta-pg.teste-spec';
import { provaDaProposta } from './proposta-pg.teste-spec';
import { provaDasRespostas } from './respostas-pg.teste-spec';
import { provaDoResultado } from './resultado-pg.teste-spec';
import { provaDaMigration, provaDoTeto } from './teto-pg.teste-spec';

// AS CAMPANHAS COM TETO (fases CV1 a CV3, mig 650), contra o Postgres de verdade: o teto que nunca é passado, a proposta da semana, o que a lei
// segura, "enviar N" com o PIN e o resultado. As contas têm a prova delas, sem banco, nos `*.spec.ts` desta pasta. Um banco só para a área
// inteira: montar as migrations é o que leva tempo (ERR-451). Cada prova mora num arquivo.
//
// O relógio do Regem para no dia do desenho (12/04/2027, 10:00 na loja) e o banco corre em UTC, como na nuvem (V46).
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('campanhas-com-teto-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const CHAVES = ['EDGE_MODE', 'CAMPANHAS_COM_TETO', 'LUCRO_DO_PRATO', 'SEGREDOS_CHAVE', 'APP_URL'];

descrever('campanhas com teto (Postgres real)', () => {
  const banco = new BancoDasCampanhas();
  const antes: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of CHAVES) antes[k] = process.env[k];
    for (const k of ['EDGE_MODE', 'LUCRO_DO_PRATO', 'APP_URL']) delete process.env[k];
    process.env.CAMPANHAS_COM_TETO = '1';
    process.env.SEGREDOS_CHAVE = Buffer.alloc(32, 7).toString('base64');
    await banco.montar();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: AGORA });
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
    jest.setSystemTime(AGORA);
    await banco.limpar();
  });

  provaDaMigration(banco);
  provaDoTeto(banco);
  provaDosEncaixes(banco);
  provaDaProposta(banco);
  provaDeMandar(banco);
  provaDaOferta(banco);
  provaDoResultado(banco);
  provaDasRespostas(banco);
});
