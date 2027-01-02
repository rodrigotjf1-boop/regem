import { bancoDaNuvem, type BancoDaNuvem } from '../../dados-da-loja/banco-da-nuvem.teste-spec';
import { CHAVES_DAS_PECAS } from './chaves.teste-spec';
import { type BancoDasPecas, ligarAoBanco, SO_O_RELOGIO } from './mister-das-pecas.teste-spec';
import { provaDaCamera } from './camera-no-mister-pg.teste-spec';
import { provaDoDeFora } from './entregador-no-mister-pg.teste-spec';
import { provaDaIa } from './ia-no-mister-pg.teste-spec';
import { provaDoLixo } from './lixo-no-mister-pg.teste-spec';
import { provaDoPreparo } from './preparo-no-mister-pg.teste-spec';
import { provaDasSugestoes } from './sugestoes-no-mister-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PEÇAS DA AG13 NO MISTER contra o Postgres de verdade: a conversa, a proposta com o toque, os avisos com os botões, e o que não pode acontecer.
// Um banco só, com todas as migrations da nuvem; cada peça tem a empresa e o arquivo dela. Tudo inventado.
const URL_PG = process.env.TEST_PG_URL?.trim();
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-pecas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const AMBIENTE: Readonly<Record<string, string>> = { ...Object.fromEntries(CHAVES_DAS_PECAS.map((k) => [k, '1'])), MISTER_MIDIA: '1', JWT_SECRET: 'segredo-de-teste-das-pecas' };
const FORA_DAQUI = ['EDGE_MODE', 'APP_URL', 'MISTER_PERGUNTAS_DESLIGADAS', 'MISTER_AVISOS_LIGADOS'];

descrever('as peças da AG13, no Mister (Postgres)', () => {
  const antes: Record<string, string | undefined> = {};
  let nuvem: BancoDaNuvem;
  let banco: BancoDasPecas;
  beforeAll(async () => {
    for (const k of [...Object.keys(AMBIENTE), ...FORA_DAQUI]) antes[k] = process.env[k];
    for (const k of FORA_DAQUI) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    nuvem = await bancoDaNuvem('misterpecas');
    banco = ligarAoBanco(nuvem, `mister_pecas_${process.pid}`);
  }, 400_000);
  afterAll(async () => {
    await banco?.pool.end();
    await nuvem?.fechar();
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }, 60_000);
  beforeEach(() => jest.useFakeTimers({ doNotFake: SO_O_RELOGIO as any }));
  afterEach(() => jest.useRealTimers());

  provaDoPreparo(() => banco);
  provaDoLixo(() => banco);
  provaDaCamera(() => banco);
  provaDaIa(() => banco);
  provaDoDeFora(() => nuvem);
  provaDasSugestoes(() => banco);
});
