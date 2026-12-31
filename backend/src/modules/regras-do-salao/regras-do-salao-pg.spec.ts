import { ROLES_KEY } from '../../auth/roles.decorator';
import { provaDosTreinos } from '../treino-equipe/aulas-pg.teste-spec';
import { AGORA, BancoDoSalao, SO_O_RELOGIO, URL_PG } from './banco-do-salao.teste-spec';
import { provaDoAvisoNaConta } from './aviso-na-conta-pg.teste-spec';
import { provaDasCobrancas } from './cobrancas-pg.teste-spec';
import { provaDoCursoEDosRecados } from './curso-e-recados-pg.teste-spec';
import { provaDaNoite } from './noite-pg.teste-spec';
import { provaDasPlacas } from './placas-pg.teste-spec';
import { provaDoPortao } from './portao-pg.teste-spec';
import { SalaoController } from './salao.controller';

// AS REGRAS DO SALÃO E OS TREINOS (fases ST1 a ST5, migs 649, 658 e 663) contra o Postgres de verdade: o que se grava, o que não se grava, quem vê e o que acontece
// com dois ao mesmo tempo. As contas têm a prova delas, sem banco, em `contas-do-salao.spec.ts`. Um banco só para a área inteira: montar as
// migrations é o que leva tempo (ERR-451).
//
// O relógio do Regem para no dia 19/01/2027, 10:40, e o banco corre em UTC, como na nuvem (V46). O que o banco compara com a hora dele (a
// limpeza das fotos) usa datas contadas dela.
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('regras-do-salao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('regras do salão (Postgres real)', () => {
  const banco = new BancoDoSalao();
  const antes: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of ['EDGE_MODE', 'REGRAS_DO_SALAO']) antes[k] = process.env[k];
    delete process.env.EDGE_MODE;
    process.env.REGRAS_DO_SALAO = '1';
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

  it('as migrations 649, 658 e 663, na segunda vez: a conferência delas dá certo em todas as linhas', () => {
    expect([...banco.conferenciaDaNuvem, ...banco.conferenciaDaConta, ...banco.conferenciaDoTreino].filter((l) => !l.ok)).toEqual([]);
    expect([banco.conferenciaDaNuvem.length, banco.conferenciaDaConta.length, banco.conferenciaDoTreino.length]).toEqual([7, 4, 8]);
  });

  it('a porta é do presidente e do gerente, com a permissão do Checklist', () => {
    expect(Reflect.getMetadata(ROLES_KEY, SalaoController)).toEqual(['presidente', 'gerente']);
  });

  provaDasPlacas(banco);
  provaDaNoite(banco);
  provaDasCobrancas(banco);
  provaDoAvisoNaConta(banco);
  provaDoCursoEDosRecados(banco);
  provaDosTreinos(banco);
  provaDoPortao(banco);
});
