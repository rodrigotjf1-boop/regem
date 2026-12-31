import { AGORA, SO_O_RELOGIO, URL_PG } from '../regras-do-salao/banco-do-salao.teste-spec';
import { BancoDoSalaoNoMister, MisterDoSalao } from './mister-do-salao.teste-spec';
import { provaDosAvisosDoSalao } from './salao-avisos-no-mister-pg.teste-spec';
import { provaDoSalaoPelaConversa } from './salao-conversa-no-mister-pg.teste-spec';
import { provaDasAulasPelaConversa } from './treinos-conversa-no-mister-pg.teste-spec';

// AS REGRAS DO SALÃO E O TREINO DA EQUIPE NO MISTER (fase ST5), contra o Postgres de verdade: a conversa inteira, da mensagem que chega à que sai. Uma cadeia de migrations
// só, com as provas em arquivos à parte, um por assunto (ERR-451).
//
// O relógio do Regem para no dia das provas do salão e o do banco corre: o que vence pelo banco (a pergunta com os botões, as 24 horas da conversa) é medido por ele, e
// nada daqui depende do dia em que roda (ERR-2070).
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-salao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const AMBIENTE: Readonly<Record<string, string>> = { REGRAS_DO_SALAO: '1', TREINO_DA_EQUIPE: '1', MISTER_AVISOS_LIGADOS: '1', JWT_SECRET: 'segredo-de-teste-do-salao-na-conversa' };
const FORA_DAQUI = ['EDGE_MODE', 'APP_URL', 'MISTER_PERGUNTAS_DESLIGADAS'];

descrever('as regras do salão e os treinos no Mister (Postgres)', () => {
  const banco = new BancoDoSalaoNoMister();
  const mister = new MisterDoSalao(banco);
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

  provaDoSalaoPelaConversa(mister);
  provaDasAulasPelaConversa(mister);
  provaDosAvisosDoSalao(mister);
});
