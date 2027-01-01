import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { type BancoDaNuvem, bancoDaNuvem } from '../dados-da-loja/banco-da-nuvem.teste-spec';
import { provaDosAssistentes } from '../assistentes-de-ia/assistentes-pg.teste-spec';
import { provaDoGoogleDaVitrine } from '../assistentes-de-ia/google/google-da-vitrine-pg.teste-spec';
import { abrirABancada, type Bancada } from '../mister/quadro/bancada.teste-spec';
import { abrirAPorta, type PortaDeTeste } from './a-porta.teste-spec';
import { provaDaAutorizacao } from './autorizacao-pg.teste-spec';
import { provaDosAvisos } from './avisos-pg.teste-spec';
import { provaDasConsultas } from './consultas-pg.teste-spec';
import { provaDasLigacoes } from './ligacoes-pg.teste-spec';
import { provaDaPortaFechada } from './porta-fechada-pg.teste-spec';
import { provaDasRespostas } from './respostas-pg.teste-spec';

// A loja nos assistentes de IA e o Regem na IA do dono (fases VI1 e VI3) com Postgres: o aplicativo inteiro, num banco só. Cada prova abre a
// própria empresa e só mexe nela.

jest.setTimeout(60_000);
const descrever = process.env.TEST_PG_URL ? describe : describe.skip;
if (!process.env.TEST_PG_URL) console.warn('ia-do-dono-pg.spec: sem TEST_PG_URL, as provas com o banco foram PULADAS');

descrever('assistentes de IA e a IA do dono (o aplicativo inteiro, com todas as migrations)', () => {
  let banco: BancoDaNuvem;
  let bancada: Bancada;
  let porta: PortaDeTeste;
  beforeAll(async () => {
    banco = await bancoDaNuvem('iadodono');
    bancada = await abrirABancada(banco.url, { conexoes: 2 });
    porta = await abrirAPorta(banco.url);
  }, 420_000);
  afterAll(async () => {
    await porta?.fechar();
    await bancada?.fechar();
    await banco?.fechar();
  }, 60_000);

  it('a migration 655 roda de novo sem mudar nada, e a conferência dela passa inteira', async () => {
    const texto = readFileSync(join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '655_ia_do_dono.sql'), 'utf8');
    // O banco já nasceu com ela: aqui é a segunda vez, inteira, numa transação só.
    await repetirNaCorridaDeCatalogo(() => bancada.q(`begin; ${texto}; commit`), 15, 100);
    const conferencia = await bancada.q(texto.slice(texto.indexOf('with minhas(nome')));
    expect(conferencia).toHaveLength(11);
    expect(conferencia.filter((l) => !l.ok)).toEqual([]);
  });

  it('a migration 669 roda de novo sem mudar nada, e a conferência dela passa inteira', async () => {
    const texto = readFileSync(join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '669_google_e_lalamove.sql'), 'utf8');
    await repetirNaCorridaDeCatalogo(() => bancada.q(`begin; ${texto}; commit`), 15, 100);
    const conferencia = await bancada.q(texto.slice(texto.indexOf('with minhas(nome')));
    expect(conferencia.length).toBeGreaterThan(4);
    expect(conferencia.filter((l) => !l.ok)).toEqual([]);
  });

  provaDosAssistentes(() => bancada, () => porta);
  provaDoGoogleDaVitrine(() => bancada);
  provaDaPortaFechada(() => bancada, () => porta);
  provaDaAutorizacao(() => bancada, () => porta);
  provaDasConsultas(() => bancada, () => porta);
  provaDasLigacoes(() => bancada, () => porta);
  provaDosAvisos(() => bancada, () => porta);
  provaDasRespostas(() => bancada, () => porta);
});
