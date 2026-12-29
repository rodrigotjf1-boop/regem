import type { EnvioLido } from '../../compras-prontas/envio/envio.banco';
import type { AparelhoNaConta } from '../consertos/aparelhos-na-conta';
import { casoCom, comOEstadoEm, lojaEm, O_NUMERO, PEDIDO, relogio } from '../luz/caso.teste-spec';
import type { EmpresaLida } from '../orcamentos/orcamentos.leitura';
import type { OrcamentoDePe } from '../orcamentos/orcamentos-de-pe';
import { CONSERTO_DE_AGORA, oQuePedeNaNuvem, oQuePedeOOrcamento, type ParaPedir, type ParaQuem } from './pede.regras';

const HOJE = '2027-01-28';
const loja = lojaEm(HOJE);
const empresa = (nome: string, mais: Partial<EmpresaLida> = {}): EmpresaLida => ({
  id: nome,
  fornecedorId: `f-${nome}`,
  nome,
  rascunhoId: `r-${nome}`,
  precoCentavos: null,
  vemEm: null,
  inclui: null,
  naoFaz: false,
  anotadoEm: mais.precoCentavos !== undefined || mais.naoFaz ? loja.agora - 60_000 : null,
  anotadoPor: null,
  anotadoPorNome: null,
  escolhidaEm: null,
  escolhidaPorNome: null,
  ...mais,
});
const orcamento = (empresas: EmpresaLida[], ate: string | null = '2027-02-10'): OrcamentoDePe =>
  ({ o: { id: 'o', ate, empresas }, de: { que: 'servico', id: 's', nome: 'Coifa e duto', loja }, vale: true }) as unknown as OrcamentoDePe;
/** A última mensagem a cada empresa: mandada, respondida, ou sem resposta depois do prazo. */
const mandada = (nome: string, mais: Partial<Record<keyof EnvioLido, unknown>> = {}): [string, EnvioLido] => [
  `r-${nome}`,
  {
    id: 'e', rascunhoId: `r-${nome}`, numero: 9, versao: 1, lojaId: 'centro', listaId: null, fornecedor: { id: 'f', nome, telefone: null }, situacao: 'mandado', canal: 'whatsapp', para: '', contato: null, texto: '',
    quem: { id: 'ana', nome: 'Ana' }, motivo: null, reservadoEm: new Date(loja.agora - 3_600_000).toISOString(), responderAte: new Date(loja.agora + 3_600_000).toISOString(), respondidoEm: null, respostas: [], ...mais,
  } as unknown as EnvioLido,
];
const respondeu = { respondidoEm: new Date(loja.agora - 60_000).toISOString() };
const calou = { responderAte: new Date(loja.agora - 60_000).toISOString() };
const pede = (empresas: EmpresaLida[], envios: [string, EnvioLido][] = [], q = { ve: true, muda: true }, ate: string | null = '2027-02-10') => {
  const p = oQuePedeOOrcamento(orcamento(empresas, ate), new Map(envios), q);
  return p && [p.que, p.titulo, p.texto];
};

describe('o que um orçamento pede', () => {
  it('na ordem: ler e anotar; comparar; telefonar para quem não respondeu; e, com a escolhida, a véspera', () => {
    const [a, b, c] = ['Exaustec', 'Duto Limpo', 'Coifa & Cia'].map((n) => empresa(n));
    expect(pede([a, b], [mandada('Exaustec'), mandada('Duto Limpo')])).toBeNull();
    expect(pede([a, b], [mandada('Exaustec', calou), mandada('Duto Limpo')])).toEqual(['sem_resposta', 'Coifa e duto: Exaustec não respondeu', 'Telefone, ou peça a outra empresa']);
    const doDesenho = [empresa('Exaustec', { precoCentavos: 98_000, vemEm: '2027-02-09' }), empresa('Duto Limpo', { precoCentavos: 115_000, vemEm: '2027-02-06' }), c];
    expect(pede(doDesenho, [mandada('Coifa & Cia', calou)])).toEqual(['chegaram', 'Coifa e duto: 2 orçamentos chegaram', 'O prazo é quarta, 10/02']);
    expect(pede(doDesenho, [mandada('Coifa & Cia', respondeu)])).toEqual(['falta_anotar', 'Coifa e duto: Coifa & Cia respondeu', 'Leia e anote o preço e o dia']);
    expect(pede([a, b, c], [mandada('Exaustec', respondeu), mandada('Duto Limpo', respondeu)])).toEqual(['falta_anotar', 'Coifa e duto: Exaustec e Duto Limpo responderam', 'Leia e anote o preço e o dia']);
    expect(pede(doDesenho, [], undefined, null)![2]).toBe('Veja lado a lado e escolha');
  });

  it('escolhida: só fala na véspera e no dia; antes e depois, nada', () => {
    const vem = (vemEm: string | null) => pede([empresa('Exaustec', { precoCentavos: 98_000, vemEm, escolhidaEm: 1 }), empresa('Duto Limpo', { precoCentavos: 115_000 })]);
    expect(vem('2027-01-29')).toEqual(['dia_marcado', 'Coifa e duto: Exaustec vem amanhã', 'O dia anotado é sexta, 29/01. Confirme a hora com a empresa']);
    expect(vem('2027-01-28')![1]).toBe('Coifa e duto: Exaustec vem hoje');
    expect([vem('2027-01-30'), vem('2027-01-27'), vem(null)]).toEqual([null, null, null]);
  });

  it('o gerente sem valores sabe que chegaram, sem o preço; quem é da equipe só vê o dia marcado', () => {
    const respostas = [empresa('Exaustec', { precoCentavos: 98_000 })];
    expect(pede(respostas, [], { ve: false, muda: true })).toEqual(['chegaram', 'Coifa e duto: 1 orçamento chegou', 'Os preços ficam com o presidente']);
    expect(pede(respostas, [], { ve: false, muda: false })).toBeNull();
    expect(pede([empresa('Exaustec', { precoCentavos: 98_000, vemEm: '2027-01-29', escolhidaEm: 1 })], [], { ve: false, muda: false })![0]).toBe('dia_marcado');
  });
});

describe('tudo o que a nuvem pede, na ordem da tela', () => {
  const aparelho = (id: string, nome: string, mais: Partial<AparelhoNaConta> & { terminou?: string } = {}): AparelhoNaConta =>
    ({
      aparelho: { id, nome },
      loja,
      historia: { semAnotar: mais.terminou ? [{ id: 'p', titulo: 'Não gela', dia: mais.terminou, em: relogio.instante(mais.terminou, '15:00') }] : [] },
      agora: null,
      conta: { pct: 53 },
      pergunta: false,
      ...mais,
    }) as unknown as AparelhoNaConta;
  const tudo: ParaPedir = {
    lojas: [loja],
    perguntas: [{ queda: { ...casoCom().queda, id: 'q', resposta: null }, loja }],
    casos: [comOEstadoEm(HOJE, casoCom([PEDIDO, O_NUMERO]))],
    orcamentos: [orcamento([empresa('Exaustec', { precoCentavos: 98_000 })])],
    envios: new Map(),
    aparelhos: [
      aparelho('molhos', 'Geladeira dos molhos', { pergunta: true, agora: {} as never }),
      aparelho('frita', 'Fritadeira', { terminou: '2027-01-25' }),
      aparelho('ar1', 'Ar da frente', { terminou: '2026-12-28' }),
    ],
  };
  const quem = (mais: Partial<ParaQuem> = {}): ParaQuem => ({ ve: () => true, muda: true, ...mais });

  it('a luz primeiro, porque tem prazo de um dia; depois os orçamentos, a conta e o conserto sem o preço', () => {
    expect(oQuePedeNaNuvem(tudo, quem()).map((x) => [x.chave, x.titulo, x.texto, x.abre])).toEqual([
      ['q-q', 'Foi queda de luz? Algum aparelho não ligou de novo?', 'O servidor da loja ficou sem sinal: terça, 26/01, das 21:32 às 21:51.', { que: 'queda', id: 'q' }],
      ['l-caso', 'Freezer da batata: a vistoria é hoje', 'A distribuidora tem até o fim do dia', { que: 'caso', id: 'caso' }],
      ['o-o', 'Coifa e duto: 1 orçamento chegou', 'O prazo é quarta, 10/02', { que: 'orcamento', id: 'o' }],
      ['c-molhos', 'Geladeira dos molhos: consertar ou trocar?', 'Com o conserto de agora, chega a 53% do preço de um novo', { que: 'aparelho', id: 'molhos' }],
      ['p-frita', 'Fritadeira: quanto custou o conserto?', 'Terminou em segunda, 25/01. Entra na conta dos 2 anos', { que: 'aparelho', id: 'frita' }],
    ]);
    // O conserto de mais de um mês atrás não volta a ser perguntado.
    expect(CONSERTO_DE_AGORA).toBe(30);
  });

  it('quem não vê valores não recebe a conta, nem a porcentagem, nem a pergunta do preço', () => {
    const semVer = oQuePedeNaNuvem(tudo, quem({ ve: () => false }));
    expect(semVer.map((x) => x.que)).toEqual(['queda', 'caso', 'chegaram']);
    expect(JSON.stringify(semVer)).not.toMatch(/R\$|%|preço de um novo/);
  });

  it('nunca diz para trocar, e com mais de uma loja diz de qual é', () => {
    const norte = lojaEm(HOJE, { id: 'norte', nome: 'Loja Norte' });
    const duas = oQuePedeNaNuvem({ ...tudo, lojas: [loja, norte] }, quem());
    expect(new Set(duas.map((x) => x.loja))).toEqual(new Set(['Loja Centro']));
    expect(JSON.stringify(duas)).not.toMatch(/\btroque\b|vale a pena trocar|compensa|melhor trocar/i);
  });
});
