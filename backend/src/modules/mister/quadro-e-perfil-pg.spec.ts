import { type BancoDaNuvem, bancoDaNuvem } from '../dados-da-loja/banco-da-nuvem.teste-spec';
import { provaDaCentral } from './central-pg.teste-spec';
import { provaDaConversaDoPerfil } from './perfil/perfil-conversa-pg.teste-spec';
import { provaDaNoiteDoPerfil } from './perfil/perfil-noite-pg.teste-spec';
import { provaDoPerfil } from './perfil/perfil-pg.teste-spec';
import { abrirABancada, type Bancada } from './quadro/bancada.teste-spec';
import { provaDasRespostas } from './respostas-pg.teste-spec';
import { provaDoQuadro } from './quadro/quadro-pg.teste-spec';

// O quadro das áreas, o que o Mister aprendeu de cada pessoa e a voz única (PV2a a PV2c) com Postgres, num banco só: montar todas as migrations
// no modo da nuvem e subir o aplicativo é o que leva tempo. Cada prova abre a própria empresa e não vê as das outras.

jest.setTimeout(60_000);
const descrever = process.env.TEST_PG_URL ? describe : describe.skip;
if (!process.env.TEST_PG_URL) console.warn('quadro-e-perfil-pg.spec: sem TEST_PG_URL, as provas com o banco foram PULADAS');

descrever('Mister › Para você e Jeito e memória (o aplicativo inteiro, com todas as migrations)', () => {
  let banco: BancoDaNuvem;
  let bancada: Bancada;
  beforeAll(async () => {
    banco = await bancoDaNuvem('quadroperfil');
    bancada = await abrirABancada(banco.url, { conexoes: 2 });
  }, 420_000);
  afterAll(async () => {
    await bancada?.fechar();
    await banco?.fechar();
  }, 60_000);

  provaDoQuadro(() => bancada);
  provaDoPerfil(() => bancada);
  provaDaConversaDoPerfil(() => bancada);
  provaDaNoiteDoPerfil(() => bancada);
  provaDaCentral(() => bancada);
  provaDasRespostas(() => bancada);
});
