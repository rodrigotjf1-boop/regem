// O QUE O SERVIDOR RESPONDE NOS TREINOS, para o roteiro de tela (`frontend/roteiros/treino-da-equipe.mjs`): as aulas do desenho
// (`mockups/regem-salao-e-treino.html`) em cada situação, a IA que escreve e a que não consegue, a aula no celular de quem trabalha e uma loja com
// nomes compridos. Cada chamada fica em `treino-equipe-respostas.json`; em toda rodada esta spec confere que os campos guardados continuam os
// de agora (V47, ERR-1919). Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL.
//
// O relógio do Regem para em 19/01/2027, 10:40, e o roteiro para o do navegador no mesmo instante.
import type { AuthUser } from '../../auth/auth-user';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { AGORA, BancoDoSalao, HOJE, onde, recusaPelaPorta as recusa, SO_O_RELOGIO, URL_PG, type QuemMexe } from '../regras-do-salao/banco-do-salao.teste-spec';
import { AULA, CONTA, MONTAGEM, OsTreinos, SACOLA } from './os-treinos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('treino-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const AMANHA = '2027-01-20';
/** A aula do desenho sobre a taxa, que sai inteira do Fechamento da conta. */
const DA_TAXA = {
  nome: 'Os 10% e o balcão', passos: ['Avise antes de fechar que os 10% são opcionais', 'No balcão a taxa fica desmarcada: quem pega e leva não paga', 'Se o cliente não quiser pagar, tire da conta e não pergunte o motivo'],
  pergunta: 'O cliente pega no balcão e leva. E a taxa?', certa: 'Fica desmarcada', erradas: ['Cobra os 10%', 'Cobra a metade'], passoCerto: 1,
};
const CHAVES = ['EDGE_MODE', 'REGRAS_DO_SALAO', 'TREINO_DA_EQUIPE'];

descrever('as respostas que o roteiro dos treinos usa (Postgres)', () => {
  const banco = new BancoDoSalao();
  const t = new OsTreinos(banco);
  const antes: Record<string, string | undefined> = {};
  const guardar = URL_PG ? respostasDoRoteiro('treino-equipe-respostas.json') : () => undefined;
  const { T } = banco;
  let quem: QuemMexe;
  let chapa: string;
  /** Duda está no turno agora; Nina entra às 16:00; Beto começa amanhã; Ana e Caio são do salão. */
  const gente: Record<string, string> = {};

  const daLoja = (o: object = {}) => ({ lojaId: banco.centro.id, ...o });
  const escrever = (a: any): Promise<any> => t.porta.escrever(quem.gerente, onde(quem.gerente), a.id, daLoja({ versao: a.versao })) as any;
  const procedimentos = (u: AuthUser = quem.gerente): Promise<any> => t.porta.procedimentos(u, onde(u), daLoja()) as any;
  const ajustes = (u: AuthUser): Promise<any> => t.porta.lerAjustes(u, onde(u), daLoja()) as any;
  const taxaNoBalcao = async (quantas: number) => {
    const lanche = await banco.novo('produto', { tenant_id: T, nome: 'Lanche', tipo: 'produzido', preco_venda: 30 });
    for (let i = 0; i < quantas; i++) await banco.conta({ taxa: 10, linhas: [[lanche, 1, 30]] });
  };
  const faltouItem = async (quantas: number) => {
    for (let i = 0; i < quantas; i++) await banco.novo('atendimento_chamado', { tenant_id: T, unidade_id: banco.centro.id, tipo: 'erro', detalhe: JSON.stringify({ classificacao: { motivo: 'faltou' } }), criado_em: '2027-01-15T22:00:00Z' });
  };

  beforeAll(async () => {
    for (const k of CHAVES) antes[k] = process.env[k];
    delete process.env.EDGE_MODE;
    process.env.REGRAS_DO_SALAO = '1';
    process.env.TREINO_DA_EQUIPE = '1';
    await banco.montar();
    t.ligar();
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
    t.limpar();
    quem = await banco.quemMexe();
    chapa = await banco.funcao(T, 'Chapa');
    for (const [nome, funcao] of [['Duda', 'Chapa'], ['Nina', 'Chapa'], ['Beto', 'Chapa'], ['Ana', 'Garçom'], ['Caio', 'Garçom']]) {
      gente[nome] = await banco.pessoa(T, nome, banco.centro, { funcao });
      // Todos já trabalhavam antes, menos o Beto.
      if (nome !== 'Beto') await banco.naEscala(gente[nome], banco.centro, '2026-10-05', '10:00', '18:00');
    }
    await banco.naEscala(gente.Duda, banco.centro, HOJE, '10:00', '18:00');
    await banco.naEscala(gente.Nina, banco.centro, HOJE, '16:00', '23:00');
    await banco.naEscala(gente.Beto, banco.centro, AMANHA, '16:00', '23:00');
    await banco.naEscala(gente.Ana, banco.centro, HOJE, '10:00', '18:00');
  });

  it('a primeira vez, os procedimentos da casa e a aula escolhida por alguém: escrever, mudar, mandar, lembrar e tirar', async () => {
    guardar('aba · primeira vez', await t.aba(quem.presidente));
    guardar('procedimentos · nenhum', await procedimentos());
    const guia = await t.guia({ ...MONTAGEM, funcao: chapa });
    await t.documento(CONTA, { tipo: 'treinamento' });
    guardar('procedimentos · da casa', await procedimentos());
    const nova = await t.nova(quem.gerente, 'guia', guia);
    guardar('aula · nova', nova);
    guardar('recusa · já tem aula', await recusa(() => t.nova(quem.gerente, 'guia', guia)));
    guardar('procedimentos · um com aula', await procedimentos());
    t.ia.respostas = [new Error('fora do ar')];
    guardar('recusa · a IA não escreveu', await recusa(() => escrever(nova)));
    t.ia.acesso = false;
    guardar('recusa · a empresa sem IA', await recusa(() => escrever(nova)));
    t.ia.acesso = true;
    t.ia.respostas = [AULA];
    guardar('aula · escrita', await escrever(nova));
    const agora = await t.gaveta(quem.gerente, nova.id);
    guardar('recusa · a aula mudou no meio', await recusa(() => t.texto(quem.gerente, nova, { nome: 'Outro nome para a montagem' })));
    const comMais = await t.texto(quem.gerente, agora, { passos: ['Pão na chapa, corte para baixo, por 50 segundos', ...AULA.passos.slice(1)] });
    guardar('aula · com o que o procedimento não diz', comMais);
    guardar('recusa · fora do procedimento', await recusa(() => t.mandar(quem.gerente, comMais, [gente.Duda])));
    const certa = await t.texto(quem.gerente, comMais);
    guardar('aula · com o texto mudado', certa);
    const noAr = await t.mandar(quem.gerente, certa, [gente.Duda, gente.Nina]);
    guardar('aula · mandada', noAr);
    guardar('aula · lembrada', await t.porta.lembrar(quem.gerente, onde(quem.gerente), noAr.id, daLoja()));
    guardar('aula · tirada', await t.porta.tirar(quem.gerente, onde(quem.gerente), noAr.id, daLoja({ versao: (await t.gaveta(quem.gerente, noAr.id)).versao })));
  });

  it('a loja do desenho: uma aula em cada situação, a do erro que se repete e a de quem entrou', async () => {
    // Fez todo mundo, falta alguém, e a que o procedimento mudou por baixo.
    const daBebida = await t.guia({ titulo: 'Bebida na mesa', passos: ['Leve a água só quando alguém pedir.', 'Repita o pedido antes de sair da mesa.'], funcao: null });
    const feita = await t.noAr(quem.gerente, 'guia', daBebida, [gente.Ana], {
      texto: { nome: 'A água só vai quando pedem', passos: ['Leve a água só quando alguém pedir', 'Repita o pedido antes de sair da mesa'], pergunta: 'Quando a água vai à mesa?', certa: 'Quando alguém pede', erradas: ['Sempre', 'No fim'], passoCerto: 0 }, novos: false,
    });
    await t.responder(gente.Ana, feita.id, 'Quando alguém pede');
    const doSimples = await t.noAr(quem.gerente, 'guia', await t.guia({ titulo: 'Montagem do simples', passos: MONTAGEM.passos, funcao: null }), [gente.Duda, gente.Nina, gente.Beto], { texto: { nome: 'Montar o lanche simples' } });
    await t.responder(gente.Duda, doSimples.id, AULA.certa);
    const guia = await t.guia({ ...MONTAGEM, funcao: chapa });
    const mudou = await t.noAr(quem.gerente, 'guia', guia, [gente.Duda, gente.Nina]);
    await t.responder(gente.Duda, mudou.id, AULA.certa);
    await t.passos(guia, [MONTAGEM.passos[0].replace('40', '30'), ...MONTAGEM.passos.slice(1)]);
    // A taxa que saiu no balcão tem procedimento; o item que faltou, não.
    await banco.contar(quem.gerente, banco.centro);
    await t.documento(CONTA, { tipo: 'treinamento' });
    await taxaNoBalcao(5);
    await faltouItem(6);
    t.ia.respostas = [DA_TAXA];
    await t.rotina.proporTodas(T);

    const aba = await t.aba(quem.presidente);
    guardar('aba · presidente', aba);
    guardar('aba · gerente', await t.aba(quem.gerente));
    guardar('aba · do Norte', await t.aba(quem.gerenteDoNorte));
    expect(aba.aulas.map((a: any) => [a.nome, a.situacao])).toEqual(
      expect.arrayContaining([['Os 10% e o balcão', 'pedir'], [AULA.nome, 'refazer'], ['Montar o lanche simples', 'noar'], ['A água só vai quando pedem', 'feita']]),
    );
    expect(aba.semProcedimento.map((x: any) => x.erro)).toEqual(['faltou_item']);
    for (const a of aba.aulas) guardar(`aula · ${a.situacao}`, await t.gaveta(quem.presidente, a.id));
    const daTaxa = await t.gaveta(quem.presidente, aba.aulas.find((a: any) => a.situacao === 'pedir').id);
    guardar('aula · a da taxa mandada', await t.mandar(quem.presidente, daTaxa, [gente.Ana, gente.Caio]));
    guardar('aba · depois de mandar', await t.aba(quem.presidente));
    await banco.q(`update guia set estado = 'rascunho' where id = $1`, [guia]);
    guardar('aula · saiu do ar', await t.gaveta(quem.presidente, mudou.id));
  });

  it('a aula no celular de quem trabalha: a resposta que ainda não é, a certa e a que saiu do turno', async () => {
    const a = await t.noAr(quem.gerente, 'guia', await t.guia({ ...MONTAGEM, funcao: chapa }), [gente.Duda, gente.Nina]);
    const outra = await t.noAr(quem.gerente, 'documento', await t.documento(CONTA, { tipo: 'treinamento' }), [gente.Duda], { texto: DA_TAXA });
    const dela = await t.portaDela.ver(t.sessao(gente.Duda), {});
    guardar('para mim · duas aulas', dela);
    expect(dela.aulas.map((x: any) => x.id)).toEqual([a.id, outra.id]);
    guardar('para mim · nada', await t.portaDela.ver(t.sessao(gente.Nina), {}));
    guardar('resposta · ainda não', await t.responder(gente.Duda, a.id, AULA.erradas[0]));
    guardar('resposta · certa, e falta uma', await t.responder(gente.Duda, a.id, AULA.certa));
    guardar('resposta · certa, a última', await t.responder(gente.Duda, outra.id, DA_TAXA.certa));
    guardar('recusa · fora do turno', await recusa(() => t.responder(gente.Nina, a.id, AULA.certa)));
  });

  it('os ajustes: quem muda, o que se grava e o outro presidente', async () => {
    guardar('ajustes · centro', await ajustes(quem.presidente));
    guardar('ajustes · norte', await t.porta.lerAjustes(quem.presidente, null, { lojaId: banco.norte.id }));
    guardar('ajustes · gerente', await ajustes(quem.gerente));
    const mudar = (o: object): Promise<any> => t.porta.mudarAjustes(quem.presidente, null, daLoja({ versao: 0, ...o })) as any;
    const salvos = await mudar({ porSemana: 3 });
    guardar('ajustes · salvos', salvos);
    expect(salvos).toMatchObject({ porSemana: 3, porErro: 5 });
    guardar('recusa · os ajustes mudaram', await recusa(() => mudar({ porErro: 8 })));
  });

  it('nomes compridos: o que mais aperta a tela', async () => {
    await banco.q(`update unidade set nome = $2 where id = $1`, [banco.centro.id, 'Loja da Avenida das Palmeiras, esquina com a praça da estação']);
    const nomes = ['Maria Aparecida dos Santos Albuquerque Cavalcanti', 'João Guilherme Figueiredo de Vasconcellos Neto', 'Francisca das Chagas Rodrigues do Nascimento'];
    const pessoas: string[] = [];
    for (const nome of nomes) {
      pessoas.push(await banco.pessoa(T, nome, banco.centro, { funcao: 'Atendimento de salão, varanda e recepção' }));
      await banco.naEscala(pessoas[pessoas.length - 1], banco.centro, HOJE, '10:00', '18:00');
    }
    const titulo = 'Conferência da sacola da entrega, do molho, do talher e do lacre antes de chamar o entregador';
    const texto = {
      nome: 'Conferir a sacola inteira, do molho ao lacre, sem pressa', passos: ['Leia a via em voz baixa, item por item, e só depois feche e cole o lacre da sacola', 'O molho e o talher entram por último'],
      pergunta: 'O que entra por último na sacola, antes de fechar e colar o lacre?', certa: 'O molho e o talher, depois de ler a via item por item', erradas: ['O lacre, a via e o molho, tudo junto e de uma vez só', 'A via, dobrada e por baixo de todos os itens'], passoCerto: 1,
    };
    // O que ela diz a mais que o procedimento também aparece, comprido: a pessoa leu e mandou assim mesmo.
    const nova = await t.nova(quem.presidente, 'documento', await t.documento({ ...SACOLA, titulo }, { tipo: 'treinamento' }));
    guardar('aula · nomes compridos', await t.mandar(quem.presidente, await t.texto(quem.presidente, nova, texto), pessoas, { mesmoAssim: true }));
    guardar('aba · nomes compridos', await t.aba(quem.presidente));
    guardar('procedimentos · nomes compridos', await procedimentos(quem.presidente));
    guardar('ajustes · nomes compridos', await ajustes(quem.presidente));
    guardar('para mim · nomes compridos', await t.portaDela.ver(t.sessao(pessoas[0]), {}));
  });
});
