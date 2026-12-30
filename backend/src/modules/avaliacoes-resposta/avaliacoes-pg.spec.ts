import { AGORA, BancoDasAvaliacoes, SO_O_RELOGIO, URL_PG } from './banco-das-avaliacoes.teste-spec';
import { provaDoGoogle } from './google/google-pg.teste-spec';
import { provaDaLeitura } from './leitura-pg.teste-spec';
import { provaDaLista } from './lista-pg.teste-spec';
import { provaDaMigration } from './migration-pg.teste-spec';
import { provaDaPorta } from './porta-pg.teste-spec';
import { provaDaProposta } from './proposta-pg.teste-spec';
import { provaDaResposta } from './resposta-pg.teste-spec';
import { provaDoRoteiro } from './respostas.teste-spec';

// AS AVALIAÇÕES COM RESPOSTA (fases RC1 e RC2, mig 647), contra o Postgres de verdade: as três fontes numa lista, quem vê, o que se publica e
// o que acontece quando o lugar não confirma. As contas têm a prova delas, sem banco, nos `*.spec.ts` desta pasta. Um banco só para a área
// inteira: montar as migrations é o que leva tempo (ERR-451). Cada prova mora num arquivo.
//
// O relógio do Regem para no dia do desenho (14/01/2027, 10:00 na loja) e o banco corre em UTC, como na nuvem (V46).
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('avaliacoes-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const CHAVES = ['EDGE_MODE', 'AVALIACOES_COM_RESPOSTA', 'GOOGLE_AVALIACOES', 'GOOGLE_AVALIACOES_CLIENT_ID', 'GOOGLE_AVALIACOES_CLIENT_SECRET', 'SEGREDOS_CHAVE', 'APP_URL'];

descrever('avaliações com resposta (Postgres real)', () => {
  const banco = new BancoDasAvaliacoes();
  const antes: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of CHAVES) antes[k] = process.env[k];
    for (const k of ['EDGE_MODE', 'GOOGLE_AVALIACOES', 'APP_URL']) delete process.env[k];
    process.env.AVALIACOES_COM_RESPOSTA = '1';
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
  provaDaLista(banco);
  provaDaLeitura(banco);
  provaDoGoogle(banco);
  provaDaProposta(banco);
  provaDaResposta(banco);
  provaDaPorta(banco);
  provaDoRoteiro(banco);
});
