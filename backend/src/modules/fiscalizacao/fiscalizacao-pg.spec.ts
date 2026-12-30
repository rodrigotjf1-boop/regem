import { BancoDaNuvem, bancoDaNuvem } from '../dados-da-loja/banco-da-nuvem.teste-spec';
import { provaDosAvisos } from './avisos-pg.teste-spec';
import { provaPeloMister } from './pelo-mister-pg.teste-spec';
import { provaDaLista } from './lista-pg.teste-spec';
import { provaComVencimentos } from './com-vencimentos-pg.teste-spec';
import { provaDosPapeis } from './papeis-pg.teste-spec';
import { provaDaLeitura } from './pasta-leitura-pg.teste-spec';
import { provaDasTabelas } from './pasta-tabelas-pg.teste-spec';
import { provaDaTelaDaPasta } from './pasta-tela-pg.teste-spec';
import { provaDoEnvioDaPasta } from './pasta-envio-pg.teste-spec';
import { provaDasRespostas } from './respostas-pg.teste-spec';
import { provaDosPontos } from './pontos-pg.teste-spec';
import { provaDoQueMostrar } from './mostrar-pg.teste-spec';
import { provaDeQuemVe } from './quem-ve-pg.teste-spec';
import { provaDoRoteiro } from './do-roteiro-pg.teste-spec';
import { provaDoRoteiroDaPasta } from './do-roteiro-da-pasta-pg.teste-spec';
import { provaDasVisitas } from './visitas-pg.teste-spec';

// A área inteira com Postgres, num banco só: montar todas as migrations no modo da nuvem é o que leva tempo, e as tabelas daqui são `@cloud-only`.
// Cada prova abre a própria empresa e não vê as das outras. O relógio do Regem para no "agora" do protótipo; o do banco segue.

jest.setTimeout(60_000);
const descrever = process.env.TEST_PG_URL ? describe : describe.skip;
if (!process.env.TEST_PG_URL) console.warn('fiscalizacao-pg.spec: sem TEST_PG_URL, as provas com o banco foram PULADAS');

descrever('quando o fiscal chega (Postgres com todas as migrations)', () => {
  let banco: BancoDaNuvem;
  beforeAll(async () => {
    banco = await bancoDaNuvem('fiscalizacao');
  }, 300_000);
  afterAll(() => banco?.fechar(), 60_000);

  provaDaLista(() => banco.url);
  provaDosPapeis(() => banco.url);
  provaDasRespostas(() => banco.url);
  provaDosPontos(() => banco.url);
  provaDasVisitas(() => banco.url);
  provaDoQueMostrar(() => banco.url);
  provaDeQuemVe(() => banco.url);
  provaComVencimentos(() => banco.url);
  provaDosAvisos(() => banco.url);
  provaDasTabelas(() => banco.url);
  provaDaLeitura(() => banco.url);
  provaDaTelaDaPasta(() => banco.url);
  provaDoEnvioDaPasta(() => banco.url);
  provaPeloMister(() => banco.url);
  provaDoRoteiro(() => banco.url);
  provaDoRoteiroDaPasta(() => banco.url);
});
