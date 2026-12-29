import { AGORA, BancoDosAlimentos, SO_O_RELOGIO, URL_PG } from './banco-dos-alimentos.teste-spec';
import { provaDosAvisosEDasLimpezas } from './caso-avisos-e-limpezas-pg.teste-spec';
import { provaDoCaso } from './caso-pg.teste-spec';
import { provaDaEquipe } from './equipe-pg.teste-spec';
import { provaDoForaDeVenda } from './fora-de-venda-pg.teste-spec';
import { provaDaListaEDasCompras } from './lista-e-compras-pg.teste-spec';
import { provaDaLojaEDaPasta } from './loja-e-pasta-pg.teste-spec';
import { provaDaMigration } from './migration-pg.teste-spec';
import { provaDoParaAvisar } from './para-avisar-pg.teste-spec';
import { provaDaPorta } from './porta-pg.teste-spec';
import { provaDosProcedimentos } from './procedimentos-pg.teste-spec';
import { provaDosRecolhidos } from './recolhidos-pg.teste-spec';

// SEGURANÇA DOS ALIMENTOS (fases S3 a S5, mig 637), contra o Postgres de verdade: o que se grava, o que não se grava, quem vê e o que
// acontece com dois ao mesmo tempo. As contas têm a prova delas, sem banco, nos `*.spec.ts` desta pasta. Um banco só para a área inteira:
// montar as migrations é o que leva tempo (ERR-451). Cada prova mora num arquivo.
//
// O relógio do Regem para no dia do desenho (19/01/2027, 10:40) e o banco corre em UTC, como na nuvem (V46).
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('seguranca-alimentos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('segurança dos alimentos (Postgres real)', () => {
  const banco = new BancoDosAlimentos();
  const antes: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of ['EDGE_MODE', 'SEGURANCA_DOS_ALIMENTOS', 'SAUDE_E_SEGURANCA', 'PRAZOS_DAS_PESSOAS']) antes[k] = process.env[k];
    delete process.env.EDGE_MODE;
    delete process.env.PRAZOS_DAS_PESSOAS;
    process.env.SAUDE_E_SEGURANCA = '1';
    process.env.SEGURANCA_DOS_ALIMENTOS = '1';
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

  provaDaMigration(banco);
  provaDoForaDeVenda(banco);
  provaDaEquipe(banco);
  provaDosProcedimentos(banco);
  provaDaLojaEDaPasta(banco);
  provaDaListaEDasCompras(banco);
  provaDosRecolhidos(banco);
  provaDoCaso(banco);
  provaDosAvisosEDasLimpezas(banco);
  provaDoParaAvisar(banco);
  provaDaPorta(banco);
});
