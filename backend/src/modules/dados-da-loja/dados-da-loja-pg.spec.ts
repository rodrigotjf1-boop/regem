import { provaDaCameraEFoto } from '../camera-e-foto/com-a-separacao-pg.teste-spec';
import { provaDosDadosNoMister } from '../mister/mister-dados-pg.teste-spec';
import { provaDoApagarPelaTela } from './apagar-pela-tela.teste-spec';
import { provaDoApagarPeloMapa } from './apagar-pelo-mapa.teste-spec';
import { provaDosAvisos } from './avisos-pg.teste-spec';
import { BancoDaNuvem, bancoDaNuvem } from './banco-da-nuvem.teste-spec';
import { provaDasCameras } from './cameras-pg.teste-spec';
import { provaDaDecisao } from './casos-decisao-pg.teste-spec';
import { provaDosCasos } from './casos-pg.teste-spec';
import { provaDaCopia } from './copia-pg.teste-spec';
import { provaDaFolha } from './folha-pg.teste-spec';
import { provaDaGravacao } from './gravacao-pg.teste-spec';
import { provaDosPedidos } from './pedidos-pg.teste-spec';
import { provaDoPedidoPelaConversa } from './pela-conversa-pg.teste-spec';
import { provaDoQueOMisterLe } from './pelo-mister-pg.teste-spec';
import { provaDeQuemE } from './quem-e-pg.teste-spec';
import { provaDasRespostasDasCameras } from './respostas-das-cameras-pg.teste-spec';
import { provaDasRespostas } from './respostas-pg.teste-spec';
import { provaDasTabelas } from './tabelas-pg.teste-spec';

// A área inteira com Postgres, num banco só: montar todas as migrations no modo da nuvem é o que leva tempo, e as tabelas daqui são `@cloud-only`.
// Cada prova abre a própria empresa e não vê as das outras.

jest.setTimeout(60_000);
const descrever = process.env.TEST_PG_URL ? describe : describe.skip;
if (!process.env.TEST_PG_URL) console.warn('dados-da-loja-pg.spec: sem TEST_PG_URL, as provas com o banco foram PULADAS');

descrever('dados da loja (Postgres com todas as migrations)', () => {
  let banco: BancoDaNuvem;
  beforeAll(async () => {
    banco = await bancoDaNuvem('dados_loja');
  }, 300_000);
  afterAll(() => banco?.fechar(), 60_000);

  provaDasTabelas(() => banco.url);
  provaDoApagarPeloMapa(() => banco.url);
  provaDosPedidos(() => banco.url);
  provaDeQuemE(() => banco.url);
  provaDoApagarPelaTela(() => banco.url);
  provaDaCopia(() => banco.url);
  provaDaGravacao(() => banco.url);
  provaDosAvisos(() => banco.url);
  provaDoPedidoPelaConversa(() => banco.url);
  provaDasCameras(() => banco.url);
  provaDaFolha(() => banco.url);
  provaDosCasos(() => banco.url);
  provaDaDecisao(() => banco.url);
  provaDoQueOMisterLe(() => banco.url);
  provaDosDadosNoMister(() => banco.url);
  provaDasRespostas(() => banco.url);
  provaDasRespostasDasCameras(() => banco.url);
  // De outra área: ela precisa do mesmo banco, e montar todas as migrations de novo só para ela custaria minutos (ERR-451).
  provaDaCameraEFoto(() => banco.url);
});
