// De qual avaliação e de qual pessoa se fala, e o que não se conseguiu ler (RC5). O que cada mensagem mostra está em `mister/mister-reputacao.spec.ts`, e a conversa com o
// banco, em `mister/mister-reputacao-conversa-pg.spec.ts`.
import type { MotivoComAcao } from '../motivos/motivos.service';
import {
  acharAvaliacao, acharMotivo, acharProblema, avaliacoesNaConversa, oDito, problemaNaConversa, problemasNaConversa, prontoDoMotivo, quemEra, refDe, textoLimpo, type GavetaDoProblema, type LinhaDaAvaliacao,
  type LinhaDoProblema, type TelaDasAvaliacoes, type TelaDosProblemas,
} from './na-conversa';

/* eslint-disable @typescript-eslint/no-explicit-any */

const nota = (n: number, a: Partial<LinhaDaAvaliacao> = {}): LinhaDaAvaliacao => ({
  id: `a000000${n}-0000-4000-8000-000000000001`, lugar: 'ifood', lojaId: 'l1', loja: 'Loja Norte', nota: 2, texto: 'Veio sem o molho.', dia: '2027-01-12', hora: '20:41', pedido: null, motivo: 'faltou', motivoNome: 'Faltou algo',
  sit: 'responder', situacao: 'Responder', por: null, prazo: '2027-01-17', vence: 'em 4 dias', respondidaDia: null, naoSaiu: false, pronta: true, ...a,
});
const pessoa = (n: number, p: Partial<LinhaDoProblema> = {}): LinhaDoProblema => ({
  id: `b000000${n}-0000-4000-8000-000000000001`, nome: 'Helena Prado', pedido: '1388', lojaId: 'l1', loja: 'Loja Norte', dia: '2027-01-12', hora: '21:19', motivo: 'atraso', motivoNome: 'Atrasou', oQue: 'O pedido chegou atrasado',
  costume: 'Pede toda semana', junto: 'Só a desculpa', sit: 'mandar', situacao: 'Falta pedir desculpa', conversaAte: 'hoje, às 21:20', voltouDia: null, incerta: false, pedidoDoGerente: false, ...p,
});
const motivo = (m: Partial<MotivoComAcao> = {}): MotivoComAcao => ({
  motivo: 'murcha', nome: 'Batata murcha', lojaId: 'l1', loja: 'Loja Norte', notas: 3, titulo: 'Três clientes reclamaram da batata', texto: 'Loja Norte, nos últimos 7 dias.', podeSer: 'x', ideia: 'Fritar a batata por último.',
  comoSaber: 'Olho as notas da Loja Norte até 21/01 e conto se a reclamação parou.', estado: 'pede', decidido: null, pedidos: [], avisar: 'Paulo', podeDecidir: true, ...m,
});
const erro = (x: unknown): string => (x as { erro?: string }).erro ?? `achou ${JSON.stringify(x).slice(0, 60)}`;

describe('de qual a pessoa fala', () => {
  it('a ref, a nota, o lugar, o pedido e o que sobra em palavras', () => {
    expect(oDito('a0000001')).toMatchObject({ ref: 'a0000001', nota: null, pedido: '' });
    expect(oDito('ref a0000001')).toMatchObject({ ref: 'a0000001' });
    expect(oDito('nota 2 do iFood')).toEqual({ ref: '', nota: 2, lugar: 'ifood', pedido: '', palavras: [] });
    expect(oDito('a de 1 estrela do Google')).toMatchObject({ nota: 1, lugar: 'google', palavras: [] });
    expect(oDito('pedido nº 4755')).toMatchObject({ pedido: '4755', nota: null, palavras: [] });
    expect(oDito('a do cardápio, do molho')).toMatchObject({ lugar: 'regem', palavras: ['molho'] });
    expect(oDito('a da Helena')).toMatchObject({ palavras: ['helena'] });
  });

  it('uma só é ela; entre várias, a que espera; e, se sobrar mais de uma, quem escolhe é a pessoa', () => {
    const l = [nota(1, { pedido: '4755' }), nota(2, { pedido: '4761', texto: 'Batata mole.', motivoNome: 'Batata murcha' }), nota(3, { nota: 1, lugar: 'google', prazo: '', texto: 'Demorou.' }), nota(4, { nota: 1, lugar: 'google', sit: 'respondida' })];
    expect((acharAvaliacao(l, 'pedido 4755') as LinhaDaAvaliacao).id).toBe(l[0].id);
    expect((acharAvaliacao(l, 'a da batata') as LinhaDaAvaliacao).id).toBe(l[1].id);
    expect((acharAvaliacao(l, refDe(l[1].id)) as LinhaDaAvaliacao).id).toBe(l[1].id);
    expect((acharAvaliacao(l, 'nota 1 do Google') as LinhaDaAvaliacao).id).toBe(l[2].id);
    const varias = erro(acharAvaliacao(l, 'nota 2 do iFood'));
    expect([varias.startsWith('Há mais de uma:'), varias.includes('pedido 4755'), varias.includes('pedido 4761'), varias.includes(refDe(l[0].id))]).toEqual([true, true, true, true]);
    expect(erro(acharAvaliacao(l, 'nota 5 do iFood'))).toContain('Não achei esta avaliação');
    // Sem dizer qual: a única que espera, ou a verdade de que não há nenhuma.
    expect((acharAvaliacao([l[0], l[3]], '') as LinhaDaAvaliacao).id).toBe(l[0].id);
    expect(erro(acharAvaliacao([l[3]], ''))).toBe('Nenhuma avaliação espera resposta agora.');
  });

  it('o número do pedido é o inteiro: o 47 não acha o 4755', () => {
    expect(erro(acharAvaliacao([nota(1, { pedido: '4755' })], 'pedido 47'))).toContain('Não achei');
    expect(erro(acharProblema([pessoa(1)], 'pedido 138'))).toContain('Não achei');
  });

  it('a pessoa, pelo primeiro nome ou pelo pedido; duas com o mesmo nome viram pergunta', () => {
    const l = [pessoa(1), pessoa(2, { nome: 'Helena Dias', pedido: '1402' }), pessoa(3, { nome: 'Caio', pedido: '1379', sit: 'nao' })];
    expect((acharProblema(l, '1402') as LinhaDoProblema).id).toBe(l[1].id);
    expect((acharProblema(l, 'caio') as LinhaDoProblema).id).toBe(l[2].id);
    expect(erro(acharProblema(l, 'a Helena'))).toMatch(/^Há mais de uma: Helena, pedido 1388.*Helena, pedido 1402/);
    expect(erro(acharProblema(l, 'Marcos'))).toContain('a nota baixa por gosto não entra');
    expect(erro(acharProblema([l[2]], ''))).toBe('Ninguém espera uma desculpa agora.');
  });

  it('o motivo, pela loja quando há mais de uma', () => {
    const l = [motivo(), motivo({ lojaId: 'l2', loja: 'Loja Sul' }), motivo({ motivo: 'atraso', nome: 'Demora', titulo: 'Três clientes reclamaram da demora' })];
    expect((acharMotivo(l, 'batata', 'sul') as MotivoComAcao).lojaId).toBe('l2');
    expect((acharMotivo(l, 'atraso', '') as MotivoComAcao).motivo).toBe('atraso');
    expect(erro(acharMotivo(l, 'murcha', ''))).toContain('Há mais de uma');
    expect(erro(acharMotivo(l, 'frio', ''))).toContain('não se repete agora');
  });

  it('o motivo já decidido diz o que se fez, e não pede de novo', () => {
    expect(erro(prontoDoMotivo(motivo({ estado: 'olhando' }), 'avisada'))).toContain('a equipe já foi avisada. Olho as notas da Loja Norte até 21/01');
    expect(erro(prontoDoMotivo(motivo({ estado: 'quieto' }), 'agora_nao'))).toContain('a loja deixou para depois');
  });
});

describe('o que se lê', () => {
  const tela = (t: Partial<TelaDasAvaliacoes> = {}): TelaDasAvaliacoes => ({
    hoje: '2027-01-14', lojas: [], todasAsLojas: false, podePublicar: true, podeLigarGoogle: true, faixa: null, pedem: [], motivos: [], medias: { regem: { avaliacoes: 0, media: '' }, ifood: { avaliacoes: 0, media: '' } },
    leituras: { ifood: { situacao: 'ok', lida: { dia: '2027-01-14', hora: '10:00' } }, google: { situacao: 'liberado', lojas: [], parada: false } },
    contagem: { todas: 0, responder: 0, conferindo: 0, equipe: 0, respondida: 0, nao: 0 }, total: 0, itens: [], mais: false, ...t,
  });
  const naoLi = (leituras: TelaDasAvaliacoes['leituras']): unknown => avaliacoesNaConversa(tela({ leituras })).dados.naoConseguiLer;

  it('o lugar que não respondeu é "não consegui ler", com a hora da última vez; tudo lido, a chave nem aparece', () => {
    const google = (situacao: any, falha: string | null = null) => ({ situacao: 'liberado' as const, parada: false, lojas: [{ lojaId: 'l1', loja: 'Loja Norte', situacao, perfil: null, falha, lida: { dia: '2027-01-13', hora: '18:30' } }] });
    const ok = { situacao: 'ok' as const, lida: null };
    expect(naoLi({ ifood: ok, google: google('ligada') })).toBeUndefined();
    expect(naoLi({ ifood: { situacao: 'fora', lida: { dia: '2027-01-14', hora: '08:10' } }, google: google('ligada', 'fora') })).toEqual([
      'O iFood não respondeu. A última leitura foi em 14/01, às 08:10.', 'O Google de Loja Norte não respondeu. A última leitura foi em 13/01, às 18:30.',
    ]);
    expect(naoLi({ ifood: { situacao: 'acesso', lida: null }, google: google('desligado') })).toEqual(['O iFood ainda não deixou o Regem ler as avaliações.', 'O Google de Loja Norte não está ligado.']);
    expect(naoLi({ ifood: { situacao: 'desligado', lida: null }, google: { ...google('ligada'), parada: true } })).toEqual(['A leitura das avaliações do iFood está desligada em Ajustes.', 'A leitura das avaliações do Google está desligada em Ajustes.']);
    expect(naoLi({ ifood: ok, google: { situacao: 'esperando', lojas: [], parada: false } })).toEqual(['O Google ainda não liberou o Regem para ler as avaliações dele.']);
    // Sem o iFood ligado na empresa, não há o que ler nem o que avisar.
    expect(naoLi({ ifood: { situacao: 'sem_ifood', lida: null }, google: google('ligada') })).toBeUndefined();
  });

  it('a fala do cliente vai numa chave só dela, e o que passa de 15 a tela mostra', () => {
    const muitas = Array.from({ length: 9 }, (_, i) => nota(i + 1)).concat(Array.from({ length: 9 }, (_, i) => nota(i + 1, { id: `c000000${i}-0000-4000-8000-000000000001` })));
    const { dados } = avaliacoesNaConversa(tela({ itens: muitas, contagem: { todas: 18, responder: 18, conferindo: 0, equipe: 0, respondida: 0, nao: 0 } })) as { dados: any };
    expect([dados.quantasEsperam, dados.esperamResposta.length, dados.oRestoEstaNaTela, dados.esperamResposta[0].oClienteEscreveu]).toEqual([18, 15, 3, 'Veio sem o molho.']);
    expect(avaliacoesNaConversa(tela({ itens: [nota(1, { texto: '  ' })] })).dados.esperamResposta).toEqual([expect.not.objectContaining({ oClienteEscreveu: expect.anything() })]);
  });

  it('sem limite definido, sai só a desculpa; ao gerente, se ainda tem, nunca quanto', () => {
    const t = (limite: TelaDosProblemas['limite']): any =>
      problemasNaConversa({
        hoje: '2027-01-14', lojas: [], todasAsLojas: false, ehPresidente: false, podeMandar: false, whatsapp: 'cloud', faixa: null, pedem: [], outrosPedem: 0, limite, deSaude: 2,
        valeu: { dias: 90, com: { gente: 4, voltaram: 2, parte: '' }, sem: { gente: 0, voltaram: 0, parte: '' } }, contagem: { todos: 0, mandar: 0, conferir: 0, fechada: 0, mandada: 0, voltou: 0, nao: 0 }, total: 0, itens: [], mais: false,
      }).dados;
    const sem = t({ definido: false, diasPorCliente: null, mes: '2027-01' });
    expect(sem.limiteDosBrindes).toMatchObject({ definido: false, oQueAcontece: expect.stringContaining('sai só o pedido de desculpa') });
    // Com pouca gente, não se tira porcentagem.
    expect(sem.valeuAPena.recebeuDesculpa).toEqual({ pessoas: 4, voltaramAPedir: 2, aindaNaoDaParaDizer: 'é pouca gente' });
    expect([sem.falamDeSaude, sem.quemManda]).toEqual(['2: se cuida em Atendimento, e não entra nesta lista', 'nesta loja, a desculpa é com o presidente']);
    const doGerente = t({ definido: true, diasPorCliente: 30, mes: '2027-01', temHoje: false, temNoMes: true, voceMandou: 2 });
    expect(doGerente.limiteDosBrindes).toEqual({ definido: true, umaVezPorClienteACadaDias: 30, temHoje: false, temNoMes: true, quantasVoceMandouNoMes: 2, osValores: 'são com o presidente' });
  });

  it('quem não quer ser analisado aparece sem o histórico', () => {
    const g = {
      ...pessoa(1, { costume: null }), topo: { tom: 'warn', titulo: 'Falta pedir desculpa', texto: 'x' }, passos: [], porQue: '', comentario: null, quemE: null, naoAnalisar: true, mensagem: null, junto: null, paga: null,
      podePedirAoPresidente: false, desculpa: null, naoSaiu: null,
    } as unknown as GavetaDoProblema;
    const { dados } = problemaNaConversa(g);
    expect(dados.quemE).toBe('não quer ser analisado: o Regem não mostra o histórico');
    expect(JSON.stringify(dados)).not.toMatch(/costume|reclamacoes/);
  });

  it('do cliente, só o primeiro nome; sem nome, o número do pedido', () => {
    expect([quemEra({ nome: 'HELENA PRADO', pedido: '1388' }), quemEra({ nome: 'Cliente do pedido 1388', pedido: '1388' }), quemEra({ nome: '', pedido: null })]).toEqual(['Helena', 'cliente do pedido 1388', 'cliente']);
  });

  it('o texto que se guarda é o que se lê: sem o que não aparece e sem o que o WhatsApp mudaria', () => {
    expect(textoLimpo('  Sentimos   *muito*\npelo `molho`.\u200b ')).toBe('Sentimos muito pelo molho.');
  });
});
