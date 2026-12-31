import { BancoDaNuvem, bancoDaNuvem } from '../dados-da-loja/banco-da-nuvem.teste-spec';
import { provaDosAvisosDosContratos } from '../mister/mister-avisos-contratos-pg.teste-spec';
import { provaDaConversaDosContratos } from '../mister/mister-contratos-pg.teste-spec';
import { provaDosContratos } from './contratos-pg.teste-spec';
import { provaDaPasta } from './pasta-pg.teste-spec';
import { provaDosRecados } from './recados-pg.teste-spec';
import { provaDasRespostas } from './respostas-da-tela.teste-spec';
import { provaDasTabelas } from './tabelas-pg.teste-spec';

// Os contratos da loja com Postgres, num banco só: montar todas as migrations no modo da nuvem é o que leva tempo, e as tabelas daqui são
// `@cloud-only`. Cada prova abre a própria empresa e não vê as das outras.

jest.setTimeout(60_000);
const descrever = process.env.TEST_PG_URL ? describe : describe.skip;
if (!process.env.TEST_PG_URL) console.warn('contratos-da-loja-pg.spec: sem TEST_PG_URL, as provas com o banco foram PULADAS');

descrever('os contratos da loja (Postgres com todas as migrations)', () => {
  let banco: BancoDaNuvem;
  beforeAll(async () => {
    banco = await bancoDaNuvem('contratos');
  }, 300_000);
  afterAll(() => banco?.fechar(), 60_000);

  provaDasTabelas(() => banco.url);
  provaDosContratos(() => banco.url);
  provaDosRecados(() => banco.url);
  provaDaPasta(() => banco.url);
  provaDasRespostas(() => banco.url);
  provaDosAvisosDosContratos(() => banco.url);
  provaDaConversaDosContratos(() => banco.url);
});
