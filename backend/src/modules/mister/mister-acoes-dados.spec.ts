// O que o Mister anota dos dados e das câmeras da loja (CD4): quem pode, o que a mensagem com os botões mostra, o que a proposta guarda e o que se diz no
// fim. Os nomes e os telefones daqui são inventados, e o relógio é um só (ERR-2070).
import { casoPronto, pedidoPronto, type Pronto } from '../dados-da-loja/dados-pelo-mister.service';
import type { CasoConferido, PedidoConferido } from '../dados-da-loja/ditado-na-conversa';
import { ACOES, conferirAcao, sigaDaAcao } from './mister-acoes';
import {
  ACOES_DOS_DADOS, apresentacaoDosDados, BOTOES_DOS_DADOS, comecouOsDados, DEFINICOES_DOS_DADOS, ehAcaoDosDados, motivoDaRecusaDosDados, NA_AUDITORIA_DOS_DADOS, oQueFicaDosDados,
  perguntaDosDados, preparada, recusadaNosDados, respostaDosDados, sigaDosDados, TEXTOS_DOS_DADOS_NO_MISTER as T, type AcaoDosDados,
} from './mister-acoes-dados';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import { lerPassos } from './mister-plano';

const AGORA = new Date('2027-05-19T12:20:00Z');
const NORTE = { id: '00000000-0000-4000-8000-0000000000a1', nome: 'Loja Norte', fuso: 'America/Sao_Paulo' };
const NOMES = /Quitéria|Faro|Evaristo|8888|1234/;
const pronto = <P>(r: P | { erro: string }): P => {
  if ('erro' in (r as object)) throw new Error((r as { erro: string }).erro);
  return r as P;
};
const DA_QUITERIA = (): Pronto<PedidoConferido> =>
  pronto(pedidoPronto(
    { quem: 'cliente', quer: 'apagar', nome: 'Quitéria Faro', porOnde: 'telefone', telefone: '11988881234' }, ['a Quitéria Faro ligou, o número é 11 98888-1234, quer apagar os dados dela'], NORTE, AGORA,
  ));
const DO_CELULAR = (): Pronto<CasoConferido> =>
  pronto(casoPronto(
    { oQueHouve: 'celular', comoSumiu: 'furtado', quemUsava: 'Evaristo', whatsappNele: 'sim' }, ['roubaram o celular da loja, quem usava era o Evaristo, e tinha o WhatsApp'], NORTE,
    [{ id: '00000000-0000-4000-8000-0000000000b1', nome: 'Evaristo Luz', voce: false }], [], AGORA,
  ));
const propostas = (): [AcaoDosDados, ReturnType<typeof preparada>][] => [
  ['abrir_pedido_de_dados', preparada('abrir_pedido_de_dados', DA_QUITERIA(), 'alvo')], ['abrir_caso_de_vazamento', preparada('abrir_caso_de_vazamento', DO_CELULAR(), 'alvo')],
];

describe('o que o Mister pode propor dos dados', () => {
  it('duas ações de um toque, do presidente e do gerente; nenhuma apaga, entrega, marca um passo ou decide', () => {
    expect(ACOES_DOS_DADOS).toEqual(['abrir_pedido_de_dados', 'abrir_caso_de_vazamento']);
    const recusa = (nivel: string, a: AcaoDosDados) => recusaPeloPerfil({ nivel, permissoes: {}, verValores: false, presa: null } as unknown as Parameters<typeof recusaPeloPerfil>[0], a);
    for (const a of ACOES_DOS_DADOS) {
      expect(ACOES[a]).toBe(DEFINICOES_DOS_DADOS[a]);
      expect(ACOES[a]).toMatchObject({ id: a, nivel: 'botao', permissao: 'dados_da_loja', prazoMin: 10 });
      expect(`${a} ${ACOES[a].nome}`).not.toMatch(/apagar|entregar|mandar|marcar|decidir|avisar/i);
      expect([ehAcaoDosDados(a), recusa('presidente', a), recusa('gerente', a)]).toEqual([true, null, null]);
      for (const nivel of ['supervisao', 'execucao', 'suporte']) expect(recusa(nivel, a)).not.toBeNull();
    }
    expect(ehAcaoDosDados('caixa_olhada')).toBe(false);
  });

  it('o que a IA mandou só entra na proposta depois de conferido com a loja; num plano, não entra', () => {
    for (const a of ACOES_DOS_DADOS) {
      expect(conferirAcao(a, { pedidoDeDados: { nome: 'Quitéria Faro' }, casoDeVazamento: { contou: 'o que ela contou' }, pessoal: { ditado: {} }, lojaId: NORTE.id }, AGORA)).toEqual({ parametros: { acao: a }, resumo: '' });
      expect(lerPassos([{ acao: 'aceitar_pedido', numero: '12' }, { acao: a }])).toEqual({ erro: `Passo 2: ${T.noPlano}` });
    }
  });
});

describe('a proposta dos dados', () => {
  it('a mensagem mostra o que a pessoa ditou; fora de `pessoal`, nada leva o nome nem o telefone', () => {
    for (const [acao, r] of propostas()) {
      expect(r.unidadeId).toBe(NORTE.id);
      expect(r.resumo).toMatch(acao === 'abrir_pedido_de_dados' ? /^Anotar um pedido sobre dados \(Loja Norte\)\.\nQuem pediu: Quitéria Faro, cliente\./ : /Quem usava o Regem nele: Evaristo Luz\./);
      expect(r.paraAIa.split('\n')[0]).toBe(r.resumo.split('\n')[0]);
      const { pessoal, ...resto } = r.parametros as { pessoal: { linhas: string[]; ditado: object } };
      expect(JSON.stringify([r.paraAIa, resto])).not.toMatch(NOMES);
      expect(Object.keys(resto).sort()).toEqual(['acao', 'linhas', 'lojaId', 'titulo']);
      expect(JSON.stringify(pessoal)).toMatch(NOMES);
    }
  });

  it('a pergunta no fim diz por quanto tempo vale; a IA avisa dos botões e não diz que já fez', () => {
    const [[pedido, p], [caso, c]] = propostas();
    expect(perguntaDosDados(pedido, p.resumo, 10)).toBe(`${p.resumo}\n\nAnoto assim? A pergunta vale por 10 minutos.`);
    expect(perguntaDosDados(caso, c.resumo, 10)).toMatch(/\n\nAbro o caso assim\? A pergunta vale por 10 minutos\.$/);
    for (const a of ACOES_DOS_DADOS) {
      const { autorizar, naoAgora } = BOTOES_DOS_DADOS[a];
      expect(sigaDaAcao(a)).toBe(sigaDosDados(a));
      expect(sigaDosDados(a)).toContain(`"${autorizar}" e "${naoAgora}"`);
      expect(sigaDosDados(a)).toMatch(/não diga que (anotou|abriu)/);
      // O botão do WhatsApp corta em 20 letras.
      for (const t of [autorizar, naoAgora]) expect(t.length).toBeLessThanOrEqual(20);
    }
    // Quem perdeu o celular ouve os passos antes de qualquer botão, e também quando diz "Agora não".
    expect(sigaDosDados('abrir_caso_de_vazamento')).toMatch(/^Se ainda não disse os passos, diga agora\./);
    expect(recusadaNosDados('abrir_caso_de_vazamento')).toMatch(/^Certo, não abri o caso\. Os passos valem do mesmo jeito/);
    expect(recusadaNosDados('abrir_pedido_de_dados')).toBe('Certo, não anotei nada.');
    expect(ACOES_DOS_DADOS.map(comecouOsDados)).toEqual(['Anotando agora…', 'Abrindo o caso agora…']);
  });

  it('em Mister › Para você: enquanto espera, o que a mensagem mostrou; depois que o ditado sai, o mesmo sem nome', () => {
    for (const [procedimento, { parametros }] of propostas()) {
      const esperando = apresentacaoDosDados({ procedimento, parametros })!;
      expect(esperando).toMatchObject({ titulo: `${parametros.titulo}?`, detalhe: null, valor: null, botao: BOTOES_DOS_DADOS[procedimento].autorizar });
      expect(esperando.itens.join()).toMatch(NOMES);
      const { pessoal: _, ...depois } = parametros;
      expect(apresentacaoDosDados({ procedimento, parametros: depois })!.itens).toEqual(parametros.linhas);
    }
    expect(apresentacaoDosDados({ procedimento: 'caixa_olhada', parametros: { titulo: 'x', linhas: [] } })).toBeNull();
    for (const parametros of [undefined, {}, { titulo: 'x' }, { titulo: 'x', linhas: 'y' }]) expect(apresentacaoDosDados({ procedimento: 'abrir_pedido_de_dados', parametros })).toBeNull();
  });
});

describe('o desfecho dos dados', () => {
  it('na proposta fica a primeira frase com o caminho; os passos e o link são só da mensagem', () => {
    const inteiro = 'Caso nº 53 aberto: celular furtado, Loja Norte.\n\nFaça agora, nesta ordem:\n1. Tirar o Regem do aparelho.\n\nMarque cada passo em Configurações › Dados e câmeras, em Vazou: https://app.exemplo/x';
    expect(oQueFicaDosDados(inteiro)).toBe('Caso nº 53 aberto: celular furtado, Loja Norte. Está em Configurações › Dados e câmeras.');
    expect(oQueFicaDosDados(T.venceu)).toBe(T.venceu);
    expect(NA_AUDITORIA_DOS_DADOS).toBe('O que foi anotado fica em Configurações › Dados e câmeras.');
  });

  it('a recusa diz o motivo da tela; o número e o lugar, só do que já estava lá', () => {
    const JA = 'Essa pessoa já tem um pedido igual aberto.';
    expect(motivoDaRecusaDosDados({ message: JA, code: 'JA_ABERTO', details: { id: 'x', numero: 48 } })).toBe('essa pessoa já tem um pedido igual aberto. É o nº 48. Está em Configurações › Dados e câmeras.');
    // Ao gerente, o número não vem: a resposta não inventa um.
    for (const details of [undefined, {}, { numero: 0 }, { numero: 'x' }]) expect(motivoDaRecusaDosDados({ message: JA, code: 'JA_ABERTO', details })).toBe('essa pessoa já tem um pedido igual aberto. Está em Configurações › Dados e câmeras.');
    expect(motivoDaRecusaDosDados({ message: 'Essa loja não existe mais', code: 'LOJA_NAO_ENCONTRADA', details: { numero: 5 } })).toBe('essa loja não existe mais.');
  });

  it('o que não é desta pessoa volta à IA com quem pode e um caminho de verdade, como nas outras áreas', () => {
    expect(respostaDosDados({ ok: false, dados: { erro: 'A folha é com o presidente.' }, rota: null, quemPode: 'o presidente' })).toEqual({
      ok: false, dados: { erro: 'A folha é com o presidente.', motivo: 'perfil', porQue: expect.any(String), caminhos: ['perguntar ao presidente'], quemPode: 'o presidente' },
    });
    expect(respostaDosDados({ ok: true, dados: { pedidos: [] }, rota: '/x' })).toEqual({ ok: true, dados: { pedidos: [] } });
    expect(respostaDosDados({ ok: false, dados: { erro: 'Falta saber de qual loja.' }, rota: null })).toEqual({ ok: false, dados: { erro: 'Falta saber de qual loja.' } });
  });

  it('as frases que saem depois de "Não deu:" começam em minúscula e dizem se algo foi anotado', () => {
    for (const t of [T.desligado, T.semAcesso, T.venceu]) expect(t).toMatch(/^[a-záéíóúâêô].*Nada foi anotado/);
    expect(T.falhou).toMatch(/^algo falhou no meio\. Confira em Configurações › Dados e câmeras/);
  });
});
