import { AGORA, SO_O_RELOGIO, URL_PG } from '../vagas-em-ordem/banco-das-vagas.teste-spec';
import { provaDosAvisosDasCampanhas } from './avisos-das-campanhas-no-mister-pg.teste-spec';
import { provaDasCampanhasNaConversa } from './campanhas-no-mister-pg.teste-spec';
import { BancoDasCampanhasEVagasNoMister, MisterDasCampanhasEVagas } from './mister-das-campanhas-e-vagas.teste-spec';
import { provaDasVagasNaConversa } from './vagas-no-mister-pg.teste-spec';

// AS CAMPANHAS COM TETO E AS VAGAS EM ORDEM NO MISTER (fase CV5), contra o Postgres de verdade: a conversa inteira, da mensagem que chega à que sai, com o portão
// da fase. As migrations são só da nuvem e a spec aplica as dela, num schema próprio (ERR-451: uma cadeia só, com as provas em arquivos à parte).
//
// O relógio do Regem para no dia do desenho (12/04/2027, 10:00 na loja) e o do banco corre: nada daqui depende do dia em que roda (ERR-2070).
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-campanhas-vagas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const AMBIENTE: Readonly<Record<string, string>> = {
  CAMPANHAS_COM_TETO: '1', VAGAS_EM_ORDEM: '1', LUCRO_DO_PRATO: '1', MISTER_AVISOS_LIGADOS: '1', APP_URL: 'https://app.exemplo', JWT_SECRET: 'segredo-de-teste-das-campanhas-na-conversa',
  SEGREDOS_CHAVE: Buffer.alloc(32, 7).toString('base64'),
};
const FORA_DAQUI = ['EDGE_MODE', 'MISTER_PERGUNTAS_DESLIGADAS', 'MISTER_PIN_FALADO', 'MISTER_MIDIA'];

descrever('as campanhas e as vagas no Mister (Postgres)', () => {
  const banco = new BancoDasCampanhasEVagasNoMister();
  const mister = new MisterDasCampanhasEVagas(banco);
  const antes: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of [...Object.keys(AMBIENTE), ...FORA_DAQUI]) antes[k] = process.env[k];
    for (const k of FORA_DAQUI) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    await banco.montar();
    await mister.montar();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: AGORA });
  });
  afterAll(async () => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await mister.desmontar();
    await banco.desmontar();
  });
  beforeEach(async () => {
    jest.setSystemTime(AGORA);
    await banco.limpar();
    mister.denovo();
  });

  provaDasCampanhasNaConversa(mister);
  provaDosAvisosDasCampanhas(mister);
  provaDasVagasNaConversa(mister);
});
