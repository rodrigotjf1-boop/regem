// AS PORTAS DA CONFERÊNCIA FISCAL (V100, V158): o corpo certo passa, e cada campo errado, faltando ou a mais volta 400 com o motivo.
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { HOJE, uuid } from '../fiscal-conferencia.teste-spec';
import {
  BuscarNcmDto, CorrigirDto, CorrigirVariosDto, lerCodigosNovos, lerCodigosVistos, lerConfirmacao, lerDiaDaResposta, lerRespostas, lerVistos,
  ListarConferenciaDto, MandarDto, MAX_ITENS, NaoSeAplicaDto, PlanilhaDto, RespostaDoContadorDto, VoltarDto,
} from './fiscal-conferencia.dto';

const VERSAO = 'a1b2c3d4e5f60718293a4b5c';
const visto = (n = 1) => ({ id: uuid(n), versao: VERSAO });
/** O que a porta respondeu: "ok", ou o código e a frase da recusa. */
const resposta = (fn: () => unknown): string => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    const { code, message } = (e as { response: { code: string; message: string } }).response;
    return `${code}: ${message}`;
  }
};

describe('o corpo e a consulta de cada rota', () => {
  type Porta = [nome: string, classe: new () => object, certo: Record<string, unknown>, errados: Record<string, unknown>[]];
  const portas: Porta[] = [
    ['a lista', ListarConferenciaDto, { situacao: 'trava', campo: 'ncm', busca: 'cerveja', pagina: '2' }, [
      { situacao: 'travada' }, { campo: 'cest' }, { busca: 'x'.repeat(81) }, { busca: ['a'] }, { pagina: '0' }, { pagina: '1.5' }, { pagina: '10000' },
    ]],
    ['a busca do NCM', BuscarNcmDto, { busca: '2106', produtoId: uuid(1) }, [{ produtoId: '1' }, { busca: 5 }]],
    ['a planilha', PlanilhaDto, { itens: [visto()] }, [{ itens: [] }, { itens: 'todos' }, { itens: undefined }, { itens: Array(MAX_ITENS + 1).fill(visto()) }]],
    ['mandar', MandarDto, { chave: uuid(9), por: 'whatsapp', itens: [visto()] }, [{ chave: '9' }, { chave: undefined }, { por: 'email' }, { itens: [] }]],
    ['a resposta', RespostaDoContadorDto, { respondidoEm: HOJE, contador: 'Rita', respostas: [{}] }, [
      { respondidoEm: '22/12/2026' }, { respondidoEm: undefined }, { contador: 'R' }, { contador: 'x'.repeat(121) }, { respostas: [] },
    ]],
    ['não se aplica', NaoSeAplicaDto, { versao: VERSAO, motivo: 'Tem brinde.' }, [{ versao: 'velha' }, { versao: undefined }, { motivo: 'ok' }, { motivo: 'x'.repeat(501) }]],
    ['voltar', VoltarDto, { versao: VERSAO }, [{ versao: VERSAO.toUpperCase() }]],
    ['corrigir', CorrigirDto, { chave: uuid(9), de: {}, para: {}, pin: '730951' }, [{ chave: 'x' }, { pin: 730951 }, { pin: 'x'.repeat(13) }, { pin: undefined }]],
    ['corrigir vários', CorrigirVariosDto, { chave: uuid(9), confirmacao: 'enviar 1', itens: [visto()], pin: '730951' }, [
      { confirmacao: undefined }, { confirmacao: 1 }, { itens: [] }, { pin: null },
    ]],
  ];

  it.each(portas)('%s', (_nome, Classe, certo, errados) => {
    expect(resposta(() => lerPelaPorta(Classe, certo))).toBe('ok');
    // O campo que a tela não manda volta com o nome dele, nunca é descartado calado.
    expect(resposta(() => lerPelaPorta(Classe, { ...certo, tenantId: uuid(5) }))).toMatch(/^CORPO_INVALIDO: .*tenantId/);
    for (const errado of errados) {
      const [campo] = Object.keys(errado);
      expect([errado, resposta(() => lerPelaPorta(Classe, { ...certo, ...errado }))]).toEqual([errado, expect.stringMatching(new RegExp(`^CORPO_INVALIDO: .*${campo}`))]);
    }
  });

  it('a consulta vazia é a lista inteira', () => expect({ ...lerPelaPorta(ListarConferenciaDto, {}) }).toEqual({}));
});

describe('os produtos que a tela mostrou', () => {
  it('o id e a versão, sem repetir', () => {
    expect(lerVistos([visto(1), { ...visto(2), id: uuid(2).toUpperCase() }])).toEqual([visto(1), visto(2)]);
    expect(resposta(() => lerVistos([visto(1), visto(1)]))).toBe('CORPO_INVALIDO: itens: o mesmo produto veio duas vezes.');
    expect(resposta(() => lerVistos([{ ...visto(1), nome: 'X' }]))).toBe('CORPO_INVALIDO: Campo que a tela não manda: "itens.nome".');
    for (const errado of [null, 'x', [], { id: '1', versao: VERSAO }, { id: uuid(1) }, { id: uuid(1), versao: 'x' }])
      expect(resposta(() => lerVistos([errado]))).toMatch(/^CORPO_INVALIDO: itens/);
  });
});

describe('os códigos', () => {
  const de = { ncm: '2106.90.90', cfop: '5102', csosn: '102', cClassTrib: null };

  it('os que a tela mostrou vêm os quatro, na forma de comparar', () => {
    expect(lerCodigosVistos(de)).toEqual({ ...de, ncm: '21069090' });
    const { csosn: _fora, ...semUm } = de;
    expect(resposta(() => lerCodigosVistos(semUm))).toMatch(/^CORPO_INVALIDO: de\.csosn/);
    expect(resposta(() => lerCodigosVistos({ ...de, cfop: 5102 }))).toMatch(/^CORPO_INVALIDO: de\.cfop/);
    expect(resposta(() => lerCodigosVistos({ ...de, cest: '1' }))).toMatch(/"de\.cest"/);
    expect(resposta(() => lerCodigosVistos(null))).toMatch(/^CORPO_INVALIDO: de/);
  });

  it('os novos, só os que mudam, cada um no formato dele', () => {
    expect(lerCodigosNovos({ ncm: ' 2203.00.00 ', cfop: '5405' }, 'para')).toEqual({ ncm: '22030000', cfop: '5405' });
    expect(resposta(() => lerCodigosNovos({ ncm: '2203' }, 'para'))).toBe('CODIGO_INVALIDO: NCM: os 8 números.');
    expect(resposta(() => lerCodigosNovos({ cfop: '6102' }, 'para'))).toBe('CODIGO_INVALIDO: CFOP: 4 números, começando com 5.');
    expect(resposta(() => lerCodigosNovos({ csosn: 500 }, 'para'))).toBe('CODIGO_INVALIDO: CSOSN: 3 números.');
    expect(resposta(() => lerCodigosNovos({ cClassTrib: '200043' }, 'para'))).toBe('CODIGO_INVALIDO: Classificação do IBS e da CBS: 200047 ou 000001.');
    expect(resposta(() => lerCodigosNovos({ csosn: null }, 'para'))).toMatch(/^CODIGO_INVALIDO/);
    expect(resposta(() => lerCodigosNovos({}, 'para'))).toBe('CORPO_INVALIDO: para: diga ao menos um código.');
    expect(resposta(() => lerCodigosNovos({ origem: '0' }, 'para'))).toMatch(/"para\.origem"/);
  });
});

describe('a resposta do contador', () => {
  it('certo, outro (com os códigos dele) ou fica', () => {
    expect(
      lerRespostas([
        { ...visto(1), resposta: 'certo' }, { ...visto(2), resposta: 'outro', codigos: { cfop: '5102' }, observacao: ' Combo com brinde. ' },
        { ...visto(3), resposta: 'fica', codigos: null, observacao: '' },
      ]),
    ).toEqual([
      { ...visto(1), resposta: 'certo', codigos: null, observacao: null },
      { ...visto(2), resposta: 'outro', codigos: { cfop: '5102' }, observacao: 'Combo com brinde.' },
      { ...visto(3), resposta: 'fica', codigos: null, observacao: null },
    ]);
  });

  it.each([
    [{ resposta: 'sim' }, /respostas\.resposta: uma destas/], [{ resposta: 'outro' }, /só com a resposta "outro"/],
    [{ resposta: 'certo', codigos: { cfop: '5102' } }, /só com a resposta "outro"/], [{ resposta: 'certo', observacao: 'x'.repeat(501) }, /até 500 letras/],
    [{ resposta: 'certo', pin: '1' }, /"respostas\.pin"/], [{ resposta: 'outro', codigos: { cfop: '1' } }, /CFOP: 4 números/],
  ])('%j é recusado', (r, motivo) => expect(resposta(() => lerRespostas([{ ...visto(1), ...r }]))).toMatch(motivo));

  it('o dia existe e não é depois de hoje', () => {
    expect(lerDiaDaResposta(HOJE, HOJE)).toBe(HOJE);
    expect(resposta(() => lerDiaDaResposta('2026-02-30', HOJE))).toMatch(/^CORPO_INVALIDO: .*não existe/);
    expect(resposta(() => lerDiaDaResposta('2026-12-23', HOJE))).toMatch(/^DIA_DEPOIS_DE_HOJE/);
  });
});

it('"enviar N": só a palavra e o número', () => {
  expect([lerConfirmacao('enviar 9'), lerConfirmacao('  Enviar  12 ')]).toEqual([9, 12]);
  for (const errada of ['9', 'enviar', 'enviar nove', 'enviar 9 agora', 'enviar -9', 'enviar 99999', '']) expect(resposta(() => lerConfirmacao(errada))).toMatch(/^CONFIRMACAO_INVALIDA/);
});
