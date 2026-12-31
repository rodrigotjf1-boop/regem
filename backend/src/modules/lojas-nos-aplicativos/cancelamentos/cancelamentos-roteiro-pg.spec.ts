// O QUE O SERVIDOR RESPONDE EM "CANCELAMENTOS PARA CONTESTAR", para o roteiro de tela (`frontend/roteiros/cancelamentos-para-contestar.mjs`): os dez
// do desenho (`mockups/regem-lojas-nos-aplicativos.html`), um que o aplicativo não disse por quê, e uma rede com nomes compridos e milhões. Cada
// chamada fica em `cancelamentos-para-contestar-respostas.json`; em toda rodada esta spec confere que os campos guardados continuam os de agora (V47,
// ERR-1919). Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL. A recusa e a falha de dentro passam pelo filtro de verdade.
//
// O passo de cada pessoa guarda a resposta dele e a lista como ficou: a tela lê a lista de novo depois de cada um.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import { abrirABancada, pelaPorta, recusaPelaPorta, URL_PG, type Bancada, type Casa } from '../aplicativos.semente.teste-spec';
import { AGORA, cancelado, caso, em, osDezDoDesenho } from './cancelados.semente.teste-spec';
import { CancelamentosService } from './cancelamentos.service';

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cancelamentos-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('as respostas que o roteiro dos cancelamentos usa (Postgres)', () => {
  let b: Bancada;
  let s: CancelamentosService;
  let casa: Casa;
  let id: Record<string, string>;
  let helena: AuthUser;
  const guardar = URL_PG ? respostasDoRoteiro('cancelamentos-para-contestar-respostas.json') : () => undefined;
  beforeAll(async () => {
    b = await abrirABancada('cancelamentos_roteiro');
    s = new CancelamentosService(b.db, b.auditoria);
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);

  const versaoDe = async (n: string): Promise<number> => (await s.abrir(helena, null, id[n], AGORA)).versao;
  type Resposta = Awaited<ReturnType<CancelamentosService['contestei']>>;
  /** Um passo da Helena: a resposta, e a lista depois dela. */
  async function passo(nome: string, fazer: Promise<Resposta>, situacao: string): Promise<Resposta> {
    const resposta = await fazer;
    expect([nome, resposta.gaveta.situacao]).toEqual([nome, situacao]);
    guardar(nome, { resposta, quadro: await s.ler(helena, null, AGORA) });
    return resposta;
  }

  it('os do desenho: a lista, a gaveta de cada um, as recusas e o que a pessoa diz', async () => {
    casa = await b.novaEmpresa({ lojas: ['Loja Norte', 'Loja Centro'] });
    id = await osDezDoDesenho(b, casa);
    id['4861'] = await cancelado(b, casa, { numero: '4861', dia: '10', entrou: '20:02', pronto: '20:31', cancelou: '20:40', total: 62.5 });
    const [norte, centro] = casa.lojas;
    helena = await casa.pessoa('Helena Prado', 'presidente');
    const marina = await casa.pessoa('Marina Lopes', 'gerente', { unidade: centro });

    guardar('disponível · presidente', await s.disponivel(helena, null, AGORA));
    guardar('disponível · gerente', await s.disponivel(marina, centro, AGORA));
    guardar('disponível · quem atende', await s.disponivel(await casa.pessoa('Rafael Nunes', 'supervisao', { unidade: norte }), norte, AGORA));
    const chave = process.env.LOJAS_NOS_APLICATIVOS;
    delete process.env.LOJAS_NOS_APLICATIVOS;
    try {
      guardar('disponível · desligada', await s.disponivel(helena, null, AGORA));
    } finally {
      process.env.LOJAS_NOS_APLICATIVOS = chave;
    }

    const inicio = await s.ler(helena, null, AGORA);
    expect(inicio.linhas).toHaveLength(11);
    guardar('quadro · presidente', inicio);
    guardar('quadro · gerente', await s.ler(marina, centro, AGORA));
    for (const n of Object.keys(id)) guardar(`gaveta · ${n}`, await s.abrir(helena, null, id[n], AGORA));
    for (const n of ['2207', '4801', '4840']) guardar(`gaveta · do gerente · ${n}`, await s.abrir(marina, centro, id[n], AGORA));
    guardar('recusa · não existe', await recusaPelaPorta(s.abrir(helena, null, randomUUID(), AGORA)));

    // Amanhã, a pergunta do que já foi contestado sobe para o alto da lista.
    const amanha = new Date('2027-01-12T09:00:00-03:00');
    guardar('quadro · amanhã', await s.ler(helena, null, amanha));

    // ── o 4755: contestado, visto por outra tela na versão velha, e desfeito ──
    await passo('contestei · o 4755', s.contestei(helena, null, id['4755'], { dia: '2027-01-10', protocolo: '778899', versao: 0 }, AGORA), 'analise');
    guardar('recusa · mudou no meio', await recusaPelaPorta(s.respondeu(helena, null, id['4755'], { resposta: 'aceitou', versao: 0 }, AGORA)));
    await passo('desfazer · o 4755', s.desfazer(helena, null, id['4755'], { versao: 1 }, AGORA), 'da');
    guardar('recusa · o prazo venceu', await recusaPelaPorta(s.contestei(helena, null, id['4755'], { dia: '2027-01-13', versao: 2 }, new Date('2027-01-14T12:00:00-03:00'))));
    const aoLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    guardar('falha · de dentro', pelaPorta(new Error('caiu no meio')));
    aoLog.mockRestore();

    // ── o 4833: da contestação ao dinheiro de volta ──
    await passo('contestei · o 4833', s.contestei(helena, null, id['4833'], { dia: '2027-01-11', versao: 0 }, AGORA), 'analise');
    await passo('respondeu · o 4833, aceitou', s.respondeu(helena, null, id['4833'], { resposta: 'aceitou', versao: 1 }, AGORA), 'analise');
    await passo('voltou · o 4833', s.voltou(helena, null, id['4833'], { dia: '2027-01-11', versao: 2 }, AGORA), 'voltou');

    // ── os outros jeitos de sair da lista ──
    await passo('respondeu · o 4801, não aceitou', s.respondeu(helena, null, id['4801'], { resposta: 'nao_aceitou', motivo: 'Faltou a foto da entrega', versao: await versaoDe('4801') }, AGORA), 'nao');
    await passo('largar · o 4790', s.largar(helena, null, id['4790'], { versao: 0 }, AGORA), 'da');
    await passo('voltar a pedir · o 4790', s.desfazer(helena, null, id['4790'], { versao: 1 }, AGORA), 'da');
    await passo('cinza · o 4821', s.motivo(helena, null, id['4821'], { motivo: 'cinza', versao: await versaoDe('4821') }, AGORA), 'nao');
    await passo('motivo · o 4861', s.motivo(helena, null, id['4861'], { motivo: 'logistica', versao: 0 }, AGORA), 'da');
  });

  it('nomes compridos e milhões, com o que o aplicativo respondeu por extenso; e a loja sem nenhum', async () => {
    casa = await b.novaEmpresa({ lojas: ['Loja da Avenida das Palmeiras, esquina com a praça da estação', 'Loja Centro'] });
    helena = await casa.pessoa('Helena Prado', 'presidente');
    const [grande, centro] = casa.lojas;
    const recusou = async (numero: string, total: number, loja: string) => {
      const p = await cancelado(b, casa, { numero, loja, dia: '09', entrou: '18:32', pronto: '18:58', saiu: '19:06', cancelou: '19:20', total });
      await caso(b, casa, p, '09', '19:12', 'recusado', { resposta: { acao: 'recusar', em: em('09', '19:16') } });
      return p;
    };
    const caro = await recusou('990000012345', 11_234_567.89, grande);
    const outro = await recusou('990000012346', 7_654_321.09, centro);
    await cancelado(b, casa, { numero: '5764607523034234881', canal: '99food', loja: grande, dia: '09', entrou: '12:20', pronto: '12:41', saiu: '12:47', entregue: '12:58', cancelou: '13:10', total: 1_234_567.89 });
    for (let i = 0; i < 9; i++) await cancelado(b, casa, { numero: `9900000200${i}`, loja: i % 2 ? grande : centro, dia: '08', total: 987_654.32 + i });
    const versao = (await s.contestei(helena, null, outro, { dia: '2027-01-10', protocolo: 'Atendimento da loja, protocolo 2027011000000000000000001234', versao: 0 }, AGORA)).gaveta.versao;
    const MOTIVO = 'O pedido foi analisado pela equipe responsável, que considerou insuficientes as provas mandadas pela loja: faltou a foto da entrega na porta do cliente, com a data e a hora, e o registro da ligação feita antes de o entregador ir embora do endereço que estava no pedido.';
    await s.respondeu(helena, null, outro, { resposta: 'nao_aceitou', motivo: MOTIVO, versao }, AGORA);
    const q = await s.ler(helena, null, AGORA);
    expect([q.linhas.length, q.linhas.filter((l) => l.situacao === 'ver').length]).toEqual([12, 9]);
    guardar('compridos · quadro', q);
    guardar('compridos · gaveta', await s.abrir(helena, null, caro, AGORA));
    guardar('compridos · gaveta que não aceitou', await s.abrir(helena, null, outro, AGORA));

    const nova = await b.novaEmpresa();
    guardar('quadro · nenhum', await s.ler(await nova.pessoa('Helena Prado', 'presidente'), null, AGORA));
  });
});
