import { AGORA, BancoDasVagas, SO_O_RELOGIO, URL_PG } from './banco-das-vagas.teste-spec';
import { provaDoAvisoAoBanco } from './avisar-o-banco-pg.teste-spec';
import { provaDosConvites } from './convites-pg.teste-spec';
import { provaDaMigrationDasVagas } from './migration-das-vagas-pg.teste-spec';
import { provaDasRespostasDasVagas } from './respostas-das-vagas-pg.teste-spec';
import { provaDaTelaDasVagas } from './tela-das-vagas-pg.teste-spec';
import { provaDaVagaAberta } from './vaga-aberta-pg.teste-spec';

// AS VAGAS EM ORDEM (fase CV4, mig 664), contra o Postgres de verdade. As contas têm a prova delas, sem banco, nos `*.spec.ts` desta pasta. Um
// banco só para a área inteira: montar as migrations é o que leva tempo (ERR-451). Cada prova mora num arquivo.
//
// O relógio do Regem para no dia do desenho (12/04/2027, 10:00 na loja) e o banco corre em UTC, como na nuvem (V46).
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vagas-em-ordem-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const CHAVES = ['EDGE_MODE', 'VAGAS_EM_ORDEM', 'CAMPANHAS_COM_TETO', 'LUCRO_DO_PRATO', 'SEGREDOS_CHAVE', 'APP_URL'];

descrever('vagas em ordem (Postgres real)', () => {
  const banco = new BancoDasVagas();
  const antes: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of CHAVES) antes[k] = process.env[k];
    for (const k of ['EDGE_MODE', 'LUCRO_DO_PRATO', 'APP_URL']) delete process.env[k];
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
    process.env.VAGAS_EM_ORDEM = '1';
    process.env.CAMPANHAS_COM_TETO = '1';
    await banco.limpar();
  });

  provaDaMigrationDasVagas(banco);
  provaDaTelaDasVagas(banco);
  provaDosConvites(banco);
  provaDaVagaAberta(banco);
  provaDoAvisoAoBanco(banco);
  provaDasRespostasDasVagas(banco);
});
