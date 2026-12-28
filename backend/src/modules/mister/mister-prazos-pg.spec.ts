import { SO_O_RELOGIO, URL_PG } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
import { provaDosAvisosNaVolta } from './avisos-dos-prazos-pg.teste-spec';
import { BancoDosPrazosNoMister, MisterDosPrazos } from './banco-dos-prazos-no-mister.teste-spec';
import { provaDaConversaDosPrazos } from './conversa-dos-prazos-pg.teste-spec';

// OS PRAZOS DAS PESSOAS E A GORJETA DO MÊS NO MISTER (fase D5), contra o Postgres de verdade. As migrations são só da nuvem e a spec aplica as
// dela, num schema próprio (ERR-451: uma cadeia só, com as provas em arquivos à parte).
//
// O relógio do Regem para no dia do protótipo e o banco corre em UTC, como na nuvem (V46): nada daqui depende do dia em que roda (ERR-2070).
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-prazos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MEIO_DIA = new Date('2026-12-28T15:00:00Z');
const AMBIENTE: Readonly<Record<string, string>> = { PRAZOS_DAS_PESSOAS: '1', MISTER_AVISOS_LIGADOS: '1', MISTER_MIDIA: '1', JWT_SECRET: 'segredo-de-teste-dos-prazos-na-conversa' };
const FORA_DAQUI = ['EDGE_MODE', 'APP_URL', 'SAUDE_E_SEGURANCA', 'PACOTE_DO_CONTADOR'];

descrever('os prazos das pessoas e a gorjeta no Mister (Postgres)', () => {
  const banco = new BancoDosPrazosNoMister();
  const mister = new MisterDosPrazos(banco);
  const antes: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of [...Object.keys(AMBIENTE), ...FORA_DAQUI]) antes[k] = process.env[k];
    for (const k of FORA_DAQUI) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    await banco.montar();
    mister.montar();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: MEIO_DIA });
  });
  afterAll(async () => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await banco.desmontar();
  });
  beforeEach(async () => {
    jest.setSystemTime(MEIO_DIA);
    await banco.limpar();
    mister.denovo();
  });

  provaDosAvisosNaVolta(mister);
  provaDaConversaDosPrazos(mister);
});
