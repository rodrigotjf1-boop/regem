import { SO_O_RELOGIO, URL_PG } from '../saude-trabalho/banco-da-saude.teste-spec';
import { BancoDaSaudeNoMister } from './banco-da-saude-no-mister.teste-spec';
import { MisterDaSaude } from './mister-da-saude.teste-spec';
import { provaDosAvisosPelaConversa } from './saude-avisos-no-mister-pg.teste-spec';
import { provaDaFichaPelaConversa } from './saude-ficha-no-mister-pg.teste-spec';
import { provaDaFotoEDo192 } from './saude-foto-no-mister-pg.teste-spec';
import { provaDoQueNaoFica } from './saude-nao-fica-no-mister-pg.teste-spec';

// A SAÚDE E SEGURANÇA NO MISTER (fase SS4), contra o Postgres de verdade: a conversa inteira, da mensagem que chega à que sai. As migrations são só da nuvem e a
// spec aplica as dela, num schema próprio (ERR-451: uma cadeia só, com as provas em arquivos à parte, um por assunto).
//
// O relógio do Regem para no dia do protótipo e o do banco corre: o que vence pelo banco (a pergunta com os botões, a espera da foto) é medido por ele, e nada
// daqui depende do dia em que roda (ERR-2070).
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-saude-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MEIO_DIA = new Date('2027-02-23T15:00:00Z');
const AMBIENTE: Readonly<Record<string, string>> = { SAUDE_E_SEGURANCA: '1', MISTER_AVISOS_LIGADOS: '1', MISTER_MIDIA: '1', JWT_SECRET: 'segredo-de-teste-da-saude-na-conversa' };
const FORA_DAQUI = ['EDGE_MODE', 'APP_URL', 'PRAZOS_DAS_PESSOAS', 'PACOTE_DO_CONTADOR', 'MISTER_PERGUNTAS_DESLIGADAS'];

descrever('a saúde e segurança no Mister (Postgres)', () => {
  const banco = new BancoDaSaudeNoMister();
  const mister = new MisterDaSaude(banco);
  const antes: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of [...Object.keys(AMBIENTE), ...FORA_DAQUI]) antes[k] = process.env[k];
    for (const k of FORA_DAQUI) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    await banco.montar();
    await mister.montar();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: MEIO_DIA });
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
    jest.setSystemTime(MEIO_DIA);
    await banco.limpar();
    mister.denovo();
  });

  provaDaFichaPelaConversa(mister);
  provaDosAvisosPelaConversa(mister);
  provaDaFotoEDo192(mister);
  provaDoQueNaoFica(mister);
});
