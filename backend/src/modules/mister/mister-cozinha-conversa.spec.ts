import type { PessoaDaTarefa } from '../seguranca-alimentos/alimentos-mister.service';
import { CORPO_COM_BOTAO_MAX, DEFINICOES_DA_COZINHA, perguntaDaCozinha, TEXTOS_DA_COZINHA_NO_MISTER as T, type AcaoDaCozinha, type PedidoDaCozinha } from './mister-acoes-cozinha';
import { LOJA_DE_TESTE_DA_COZINHA as X } from './mister-cozinha-avaliacao';
import type { AbaDaCozinha, GavetaDaCozinha, PrazosDaLoja } from './mister-cozinha-consulta';
import {
  aComidaDaConversa, aConferenciaDaConversa, aMedidaDaConversa, botoesDoDestino, botoesDoPedidoDaCozinha, ehDestinoTocado, linhaDoQueEspera,
  oCursoDaConversa, oPratoDito, oPrazoDaConversa, oQueSaiuDaFaixa, oRecolhidoDoPrato, type Erro,
} from './mister-cozinha-conversa';
import { botaoDaCozinha, lerBotaoDaCozinha, TOQUES_DA_COZINHA } from './mister-cozinha-toques';
import { perguntaComFoto } from './mister-midia.regras';

// DO QUE A PESSOA CONTOU AO QUE SE GRAVA. A loja de teste é a da avaliação: a geladeira dos molhos está fora da faixa.

/* eslint-disable @typescript-eslint/no-explicit-any */

const erro = (r: PedidoDaCozinha | Erro): string => ('erro' in r ? r.erro : `PASSOU: ${r.resumo}`);
const pedido = (r: PedidoDaCozinha | Erro): PedidoDaCozinha => {
  if ('erro' in r) throw new Error(r.erro);
  return r;
};
const medir = (equipamento: string, grau: string, deAgora: string[], confirmado = false, aba: AbaDaCozinha = X.aba) =>
  aMedidaDaConversa(aba, { acao: 'anotar_medida', equipamento, grau, confirmado }, deAgora, X.agora);
const foto = (descricao: string, legenda: string | null = null, encaminhada = false) => perguntaComFoto({ resumo: 'O visor de um equipamento', descricao } as any, legenda, 'graph', null, encaminhada);

describe('a medida', () => {
  it('o número que a pessoa disse vira a pergunta, com a hora de agora', () => {
    const p = pedido(medir('freezer da batata', '-18,4', ['o freezer da batata tá em -18,4']));
    expect(p.resumo).toBe('Anotar −18,4 °C no freezer da batata, às 20:15.');
    expect(p.parametros).toMatchObject({ acao: 'anotar_medida', valor: -18.4, em: X.agora, hora: '20:15' });
    expect(p.unidadeId).toBe(X.loja.id);
  });

  it('fora da faixa, a pergunta já diz', () => {
    expect(pedido(medir('câmara fria', '9', ['a câmara fria marcou 9'])).parametros).toMatchObject({ linhas: ['Fica fora da faixa: tem de ficar abaixo de 5 °C.'] });
  });

  it('da foto do visor que ela mandou, diz que leu; a foto encaminhada não serve', () => {
    expect(pedido(medir('freezer', '-18,4', [foto('Visor marcando -18.4 °C', 'freezer da batata')])).resumo).toMatch(/^Li −18,4 °C no freezer da batata/);
    expect(erro(medir('freezer', '-18,4', [foto('Visor marcando -18.4 °C', null, true)]))).toBe(T.numeroDeOutraPessoa);
  });

  it('o número que ninguém disse agora não passa, mesmo com a IA dizendo que a pessoa confirmou', () => {
    expect(erro(medir('freezer da batata', '-18', ['põe o que tava certo no freezer'], true))).toBe(T.numeroSemOrigem('−18 °C'));
    expect(erro(medir('freezer da batata', '-18', []))).toBe(T.numeroSemOrigem('−18 °C'));
  });

  it('o que parece engano vira uma pergunta, e só a confirmação dela passa', () => {
    // No freezer, 18 sem o sinal.
    const dito = ['deu 18 no freezer da batata'];
    const primeira = erro(medir('freezer da batata', '18', dito));
    expect(primeira).toContain('grauConfirmado');
    expect(erro(medir('câmara fria', '400', ['deu 400']))).not.toContain('grauConfirmado');
  });

  it('mais de uma geladeira serve, nenhuma serve, a rotina desligada e a loja sem equipamento: cada uma diz o que perguntar', () => {
    expect(erro(medir('geladeira', '3,8', ['a geladeira tá 3,8']))).toMatch(/^Mais de um equipamento serve: "Geladeira dos molhos" e /);
    expect(erro(medir('forno', '3,8', ['3,8']))).toMatch(/^Não achei "forno" na cozinha\./);
    expect(erro(medir('freezer', '-18', ['-18'], false, { ...X.aba, ligada: false }))).toBe(T.cozinhaDesligada);
    expect(erro(medir('freezer', '-18', ['-18'], false, { ...X.aba, equipamentos: [] }))).toBe(T.semEquipamentos);
  });
});

describe('a comida que estava dentro', () => {
  const comida = (nota: string | null, destino: 'segue' | 'separei' | 'descartei' | null, falas: string[], g: GavetaDaCozinha = X.gaveta(X.aba.equipamentos[0].id)) =>
    aComidaDaConversa(X.loja, g, { acao: 'comida_da_medida', equipamento: null, nota, destino }, falas, falas.slice(0, 1));

  it('o que foi feito é o que a pessoa contou; o destino que ela não disse fica para os botões', () => {
    const p = pedido(comida('a porta tava aberta, fechei', 'segue', ['a porta tava aberta, fechei']));
    expect(p.parametros).toMatchObject({ nota: 'a porta tava aberta, fechei', destino: null });
    expect(botoesDoPedidoDaCozinha({ id: UM, procedimento: 'comida_da_medida', parametros: p.parametros }).map((b) => b.titulo)).toEqual(['Segue em uso', 'Separei', 'Descartei']);
  });

  it('o destino que ela disse vai junto, e a pergunta passa a ser "é isso?"', () => {
    const p = pedido(comida(null, 'separei', ['separei tudo num isopor']));
    expect(p.parametros).toMatchObject({ nota: null, destino: 'separei' });
    expect(botoesDoPedidoDaCozinha({ id: UM, procedimento: 'comida_da_medida', parametros: p.parametros }).map((b) => b.titulo)).toEqual(['É isso', 'Corrigir']);
  });

  it('a nota inventada pela IA, o destino sem a palavra da pessoa e a medida que já voltou à faixa não passam', () => {
    expect(erro(comida('trocaram a borracha e o técnico liberou', null, ['fechei']))).toBe(T.notaSemOrigem);
    expect(erro(comida(null, 'descartei', ['o que eu faço com a comida?']))).toBe(T.pecaANota);
    const naFaixa = { ...X.gaveta(X.aba.equipamentos[0].id), comida: null };
    expect(erro(comida('fechei a porta', null, ['fechei a porta'], naFaixa))).toBe(T.naFaixa('Geladeira dos molhos'));
  });

  it('sem dizer qual, vale a única que está fora; com duas, pergunta', () => {
    expect(oQueSaiuDaFaixa(X.aba, null)).toMatchObject({ nome: 'Geladeira dos molhos' });
    expect(oQueSaiuDaFaixa(X.aba, 'geladeira')).toMatchObject({ nome: 'Geladeira dos molhos' });
    expect(oQueSaiuDaFaixa(X.aba, 'câmara fria')).toEqual({ erro: T.naFaixa('Câmara fria') });
    const duas = { ...X.aba, equipamentos: X.aba.equipamentos.map((e) => (e.nome === 'Câmara fria' ? { ...e, situacao: 'fora' as const } : e)) };
    expect(oQueSaiuDaFaixa(duas, null)).toEqual({ erro: T.qualEstaFora(['Geladeira dos molhos', 'Câmara fria']) });
    const nenhuma = { ...X.aba, equipamentos: X.aba.equipamentos.map((e) => ({ ...e, situacao: 'ok' as const })) };
    expect(oQueSaiuDaFaixa(nenhuma, null)).toEqual({ erro: T.nadaForaDaFaixa });
    expect(oQueSaiuDaFaixa({ ...X.aba, ligada: false }, null)).toEqual({ erro: T.cozinhaDesligada });
  });
});

const oPrazo = (l: PrazosDaLoja, dito: string) => oPrazoDaConversa(l, dito, X.loja.id);

describe('o prazo da etiqueta', () => {
  it('só diminui, até o limite da regra, e o que já está dentro não muda', () => {
    const p = pedido(oPrazo(X.prazos, 'arroz'));
    // A loja do limite vai junto: a gravação confere com o mesmo estado.
    expect(p.parametros).toMatchObject({ itens: [{ fonte: 'ficha', uso: 'fechado', de: 5, para: 3 }], lojaId: X.loja.id });
    expect(p.unidadeId).toBeNull();
    expect(erro(oPrazo(X.prazos, 'feijão'))).toBe(T.etiquetaNoMaximo('Feijão pronto'));
    expect(erro(oPrazo(X.prazos, 'lasanha'))).toBe(T.naoAcheiAEtiqueta('lasanha'));
  });

  it('o produto e a ficha com o mesmo nome mudam juntos; dois nomes, pergunta qual', () => {
    const arroz = X.prazos.prazos.find((p) => p.nome === 'Arroz cozido')!;
    const dois: PrazosDaLoja = { ...X.prazos, prazos: [arroz, { ...arroz, fonte: 'produto', id: 'p1', nome: 'arroz cozido ' }, { ...arroz, id: 'f2', nome: 'Arroz à grega' }] };
    expect(erro(oPrazo(dois, 'arroz'))).toBe(T.qualEtiqueta(['Arroz cozido', 'Arroz à grega']));
    expect((pedido(oPrazo(dois, 'arroz cozido')).parametros.itens as any[]).map((i) => i.fonte)).toEqual(['ficha', 'produto']);
  });
});

describe('o lote do recolhido', () => {
  const pedir = (produto: string | null, quem: string | null, pessoas: readonly PessoaDaTarefa[] = X.quemConfere, lista = X.recolhidos) =>
    aConferenciaDaConversa(X.loja, lista, pessoas, { acao: 'pedir_conferencia_do_lote', produto, quem });

  it('sem nome, pede a quem responde pela cozinha; com nome, a quem a pessoa disse', () => {
    expect(pedido(pedir(null, null)).parametros).toMatchObject({ pessoa: 'Marina', produto: 'pimenta-do-reino moída Sabor da Serra' });
    expect(pedido(pedir('pimenta', 'téo')).parametros).toMatchObject({ pessoa: 'Téo' });
  });

  it('quem não está na escala de hoje: a pergunta diz antes; sem escala, não diz nada', () => {
    const comHoje = (hoje: boolean | null) => pedido(pedir(null, null, X.quemConfere.map((p) => ({ ...p, hoje })))).resumo;
    expect(comHoje(false)).toContain('Marina não está na escala de hoje.');
    for (const r of [comHoje(true), comHoje(null)]) expect(r).not.toContain('na escala');
  });

  it('ninguém responde pela cozinha, o nome não é da loja, a pessoa sem função e a loja sem ninguém: cada um diz o que fazer', () => {
    const semResponsavel = X.quemConfere.map((p) => ({ ...p, responde: false }));
    expect(erro(pedir(null, null, semResponsavel))).toBe(T.digaQuemConfere(['Marina', 'Téo', 'Bia', 'Ana']));
    expect(erro(pedir(null, 'Joana'))).toBe(T.naoAcheiQuemConfere('Joana', ['Marina', 'Téo', 'Bia', 'Ana']));
    expect(erro(pedir(null, 'Marina', X.quemConfere.map((p) => ({ ...p, funcaoId: null }))))).toBe(T.semFuncao('Marina'));
    expect(erro(pedir(null, null, []))).toBe(T.ninguemParaPedir);
  });

  it('o que já acabou não se confere', () => {
    expect(erro(pedir('leite de coco', null))).toBe(T.naoAcheiORecolhido('leite de coco', ['pimenta-do-reino moída Sabor da Serra']));
    expect(erro(pedir(null, null, X.quemConfere, { ...X.recolhidos, itens: [] }))).toBe(T.nadaRecolhido);
  });

  it('o prato sai por causa do que ainda está na loja', () => {
    expect(oRecolhidoDoPrato(X.recolhidos, null)).toMatchObject({ marca: 'Sabor da Serra' });
    expect(oRecolhidoDoPrato(X.recolhidos, 'leite de coco')).toEqual({ erro: T.digaPorQualRecolhido(['pimenta-do-reino moída Sabor da Serra']) });
    expect(oRecolhidoDoPrato({ ...X.recolhidos, itens: [] }, null)).toEqual({ erro: T.digaPorQualRecolhido([]) });
  });
});

describe('o prato', () => {
  it('um só, mais de um, ou nenhum desta lista', () => {
    expect(oPratoDito(X.cardapio, 'x bacon')).toMatchObject({ nome: 'X-bacon especial' });
    expect(oPratoDito(X.cardapio, 'lasanha')).toBeNull();
    // O mesmo prato em dois casos não é dúvida, e vale o do caso mais novo, que vem primeiro.
    const [x] = X.cardapio;
    expect(oPratoDito([{ ...x, caso: 'novo' }, { ...x, caso: 'antigo' }], 'x-bacon')).toMatchObject({ id: x.id, caso: 'novo' });
    expect(oPratoDito([...X.cardapio, { id: 'outro', nome: 'X-bacon duplo' }], 'x-bacon')).toEqual({ erro: T.qualPrato(['X-bacon especial', 'X-bacon duplo']) });
  });

  it('o mesmo nome em dois cadastros: com várias lojas, falta a loja; numa só, ninguém escolhe pela pessoa', () => {
    const iguais = [...X.cardapio, { id: 'copia', nome: 'x-bacon ESPECIAL ' }];
    expect(oPratoDito(iguais, 'x-bacon', ['Centro', 'Norte'])).toEqual({ erro: T.digaALoja(['Centro', 'Norte']) });
    expect(oPratoDito(iguais, 'x-bacon', ['Centro'])).toEqual({ erro: T.pratosIguais('X-bacon especial') });
    expect(oPratoDito(iguais, 'x-bacon')).toEqual({ erro: T.pratosIguais('X-bacon especial') });
  });
});

describe('o curso', () => {
  const mandar = (pessoas: string[] = [], prazo: string | null = null, curso = X.curso) => oCursoDaConversa(X.loja, curso, { acao: 'mandar_curso', pessoas, prazo });

  it('sem nomes, vai a quem falta, com 10 dias; com nomes, a quem a pessoa disse', () => {
    expect(pedido(mandar()).parametros).toMatchObject({ nomes: ['Téo', 'Bia'], prazo: '2026-11-23' });
    expect(pedido(mandar(['bia'], '2026-11-20')).parametros).toMatchObject({ nomes: ['Bia'], prazo: '2026-11-20' });
  });

  it('quem já recebeu e ainda tem prazo não recebe de novo, a não ser pelo nome', () => {
    const mandado = { ...X.curso, pessoas: X.curso.pessoas.map((p) => (p.nome === 'Téo' ? { ...p, mandadoAte: '2026-11-20' } : p)) };
    expect(pedido(mandar([], null, mandado)).parametros).toMatchObject({ nomes: ['Bia'] });
    expect(pedido(mandar(['Téo'], null, mandado)).parametros).toMatchObject({ nomes: ['Téo'] });
    const todos = { ...X.curso, pessoas: X.curso.pessoas.map((p) => ({ ...p, mandadoAte: '2026-11-13' })) };
    expect(erro(mandar([], null, todos))).toBe(T.cursoJaMandado(['Téo', 'Bia']));
    // O prazo de ontem já acabou.
    expect(pedido(mandar([], null, { ...todos, pessoas: todos.pessoas.map((p) => ({ ...p, mandadoAte: '2026-11-12' })) })).parametros).toMatchObject({ nomes: ['Téo', 'Bia'] });
  });

  it('sem o endereço do curso, quem já fez, quem não é da cozinha, ninguém faltando e o dia que passou', () => {
    expect(erro(mandar([], null, { ...X.curso, onde: null }))).toBe(T.semEnderecoDoCurso);
    expect(erro(mandar(['Marina']))).toBe(T.jaTemOCurso(['Marina']));
    expect(erro(mandar(['Joana', 'Bia']))).toBe(T.naoAcheiNoCurso(['Joana']));
    expect(erro(mandar([], null, { ...X.curso, pessoas: X.curso.pessoas.filter((p) => p.curso === 'ok') }))).toBe(T.ninguemFaltaCurso);
    expect(erro(mandar([], '2026-11-12'))).toBe(T.prazoDoCursoPassou);
  });
});

// ─── Os botões e o que espera ────────────────────────────────────────────────

const UM = '00000000-0000-4000-8000-0000000000aa';
/** Uma proposta de cada ação, como a conversa a montou. */
const PROPOSTAS: [AcaoDaCozinha, Record<string, unknown>][] = [
  ['anotar_medida', pedido(medir('freezer da batata', '-18,4', ['-18,4'])).parametros],
  ['comida_da_medida', { equipamento: 'Geladeira dos molhos', nota: 'fechei a porta', destino: null }],
  ['comida_da_medida', { equipamento: 'Geladeira dos molhos', nota: null, destino: 'separei' }],
  ['mudar_prazo_da_etiqueta', pedido(oPrazo(X.prazos, 'arroz')).parametros],
  ['pedir_conferencia_do_lote', pedido(aConferenciaDaConversa(X.loja, X.recolhidos, X.quemConfere, { acao: 'pedir_conferencia_do_lote', produto: null, quem: null })).parametros],
  ['tirar_de_venda', { prato: 'X-bacon especial' }],
  ['mandar_curso', { nomes: ['Téo', 'Bia'] }],
];

describe('os botões', () => {
  it('cada botão volta como foi, e o de outra peça não é lido aqui', () => {
    for (const t of TOQUES_DA_COZINHA) expect(lerBotaoDaCozinha(botaoDaCozinha(t, UM, 'x').id)).toEqual({ toque: t, alvo: UM });
    for (const t of TOQUES_DA_COZINHA) expect(lerBotaoDaCozinha(botaoDaCozinha(t, UM, 'x', '5-3').id)).toEqual({ toque: t, alvo: UM, mostrou: '5-3' });
    for (const id of ['coz:apagar:' + UM, 'coz:segue:123', 'gov:segue:' + UM, `coz:segue:${UM}x`, `coz:mudar:${UM}:`, `coz:mudar:${UM}:NaN-3`, '']) expect(lerBotaoDaCozinha(id)).toBeNull();
    expect(TOQUES_DA_COZINHA.filter(ehDestinoTocado)).toEqual(['segue', 'separei', 'descartei']);
  });

  it('todo título cabe nas 20 letras do WhatsApp, e são até três', () => {
    for (const [acao, parametros] of PROPOSTAS) {
      const botoes = botoesDoPedidoDaCozinha({ id: UM, procedimento: acao, parametros });
      expect(botoes.length).toBeLessThanOrEqual(3);
      for (const b of botoes) expect([acao, b.titulo, b.titulo.length <= 20]).toEqual([acao, b.titulo, true]);
    }
    expect(botoesDoDestino(UM).map((b) => lerBotaoDaCozinha(b.id)?.toque)).toEqual(['segue', 'separei', 'descartei']);
  });

  it('a pergunta inteira cabe na mensagem com botão', () => {
    const comprido = pedido(oCursoDaConversa(X.loja, { ...X.curso, pessoas: Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, nome: `Pessoa de nome comprido ${i}`, curso: 'falta' as const, mandadoAte: null })) }, { acao: 'mandar_curso', pessoas: [], prazo: null }));
    const texto = perguntaDaCozinha('mandar_curso', comprido.resumo, DEFINICOES_DA_COZINHA.mandar_curso.prazoMin, comprido.parametros);
    expect(texto.length).toBeLessThanOrEqual(CORPO_COM_BOTAO_MAX);
    expect(texto).toMatch(/Mando\? A pergunta vale por 12 horas\.$/);
  });
});

describe('o que espera a pessoa', () => {
  it('cada proposta aberta vira uma linha, com o que fazer se ela responder por escrito; a de outra peça, não', () => {
    for (const [acao, parametros] of PROPOSTAS) expect(linhaDoQueEspera({ procedimento: acao, parametros })).toMatch(/espera|Você perguntou/);
    expect(linhaDoQueEspera({ procedimento: 'comida_da_medida', parametros: PROPOSTAS[1][1] })).toContain('oQueFoiFeito "fechei a porta"');
    expect(linhaDoQueEspera({ procedimento: 'comida_da_medida', parametros: PROPOSTAS[2][1] })).toContain('espera o toque em "É isso"');
    expect(linhaDoQueEspera({ procedimento: 'caixa_olhada', parametros: {} })).toBeNull();
  });
});
