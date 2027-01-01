import { type BancoDaNuvem, bancoDaNuvem } from '../../dados-da-loja/banco-da-nuvem.teste-spec';
import { abrirABancada, type Bancada } from '../quadro/bancada.teste-spec';
import { MisterAcoesService } from '../mister-acoes.service';
import { AutorizacoesBoletoService } from './boleto.service';
import { provaDoBoleto } from './boleto-pg.teste-spec';
import { AutorizacoesConversaService } from './conversa.service';
import { provaDaConversa } from './conversa-pg.teste-spec';
import { AutorizacoesPeloMisterService } from './pelo-mister.service';
import { provaDasPerguntas } from './perguntas-pg.teste-spec';
import { provaDeAssinar } from './assinar-pg.teste-spec';
import { provaDasRespostas } from './respostas-pg.teste-spec';
import { ligarAsChaves } from './semente.teste-spec';
import { provaDoQueJaSai } from './sozinho-pg.teste-spec';
import { provaDosToques } from './toques-pg.teste-spec';
import { AutorizacoesToquesService } from './toques.service';
import { provaDoUso } from './uso-pg.teste-spec';
import { AutorizacoesUsoService } from './uso.service';

// O que o Mister pode fazer sem perguntar (AG12) com Postgres: o aplicativo inteiro, num banco só. Cada prova abre a própria empresa e só mexe nela;
// o número do Mister é o único dado do banco inteiro, e fica ligado do começo ao fim.

jest.setTimeout(60_000);
const descrever = process.env.TEST_PG_URL ? describe : describe.skip;
if (!process.env.TEST_PG_URL) console.warn('autorizacoes-pg.spec: sem TEST_PG_URL, as provas com o banco foram PULADAS');

descrever('Mister › Autorizações (o aplicativo inteiro, com todas as migrations)', () => {
  let banco: BancoDaNuvem;
  let bancada: Bancada;
  let desligar: () => void;
  beforeAll(async () => {
    desligar = ligarAsChaves();
    banco = await bancoDaNuvem('autorizacoes');
    bancada = await abrirABancada(banco.url, { conexoes: 2 });
    // A bancada não liga as rotinas: só o que cada peça registra na outra ao nascer.
    bancada.peca(AutorizacoesUsoService).onModuleInit();
    bancada.peca(MisterAcoesService).onModuleInit();
    bancada.peca(AutorizacoesBoletoService).onModuleInit();
    bancada.peca(AutorizacoesPeloMisterService).onModuleInit();
    bancada.peca(AutorizacoesToquesService).onModuleInit();
    bancada.peca(AutorizacoesConversaService).onModuleInit();
  }, 420_000);
  afterAll(async () => {
    await bancada?.fechar();
    await banco?.fechar();
    desligar?.();
  }, 60_000);

  provaDeAssinar(() => bancada);
  provaDoUso(() => bancada);
  provaDoQueJaSai(() => bancada);
  provaDoBoleto(() => bancada);
  provaDasPerguntas(() => bancada);
  provaDosToques(() => bancada);
  provaDaConversa(() => bancada);
  provaDasRespostas(() => bancada);
});
