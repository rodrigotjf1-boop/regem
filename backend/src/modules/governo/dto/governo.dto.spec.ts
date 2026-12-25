// AS PORTAS DAS CERTIDÕES, DAS CAIXAS E DO DIÁRIO (V100, V158): o corpo certo passa, e cada campo errado, faltando ou a mais volta 400 com o nome.
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import {
  AjustesDto, DaEmpresaDto, DependenciaDto, EnviarCertidaoDto, FeitaDto, LerCertidaoDto, lerItensDoRelatorio, LiberarDto, ListarCaixasDto,
  ListarCertidoesDto, ListarDiarioDto, MAX_ITENS_DO_RELATORIO, ModoDto, nadaNoCorpo, NaoEDto, OlhadaDto, PendenciaDto, PrecisaDto, RelatorioDto, SoAVersaoDto, TirandoDto,
} from './governo.dto';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const x = (n: number) => 'x'.repeat(n);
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

type Porta = [nome: string, classe: new () => object, certo: Record<string, unknown>, errados: Record<string, unknown>[]];
const PORTAS: Porta[] = [
  ['a lista das certidões', ListarCertidoesDto, { situacao: 'pendencia', busca: 'fgts', loja: 'empresa' }, [
    { situacao: 'pendente' }, { situacao: ['pendencia'] }, { busca: x(81) }, { busca: ['a'] }, { loja: 'todas' }, { loja: '1' },
  ]],
  ['ler o arquivo', LerCertidaoDto, { certidaoId: uuid(1) }, [{ certidaoId: '1' }, { certidaoId: '' }, { certidaoId: 5 }]],
  ['enviar a certidão', EnviarCertidaoDto, {
    chave: uuid(9), emitidaEm: '2026-07-10', valeAte: '2027-01-06', numero: 'A1', tipo: 'federal', cnpj: '12.345.678/0001-95', resultado: 'efeito_negativa',
  }, [
    { chave: '9' }, { chave: undefined }, { emitidaEm: '10/07/2026' }, { emitidaEm: '2026-02-30' }, { emitidaEm: undefined }, { valeAte: 'janeiro' },
    { numero: '' }, { numero: x(81) }, { tipo: 'estadual' }, { cnpj: '' }, { cnpj: 12345678000195 }, { resultado: 'regular' },
  ]],
  ['só a versão', SoAVersaoDto, { versao: 0 }, [{ versao: '0' }, { versao: -1 }, { versao: 1.5 }, { versao: null }, { versao: undefined }]],
  ['estou tirando', TirandoDto, { versao: 1, ate: '2026-12-28' }, [{ ate: undefined }, { ate: '' }, { ate: '2026-12-32' }, { ate: false }, { versao: undefined }]],
  ['o modo', ModoDto, { versao: 1, modo: 'pedir' }, [{ modo: 'nunca' }, { modo: undefined }, { modo: null }]],
  ['liberar ao gerente', LiberarDto, { versao: 1, liberar: true }, [{ liberar: 'true' }, { liberar: 1 }, { liberar: null }, { liberar: undefined }]],
  ['precisa ter', PrecisaDto, { versao: 1, precisa: false }, [{ precisa: 'false' }, { precisa: undefined }]],
  ['não saiu', PendenciaDto, { chave: uuid(9), dia: '2026-12-21', motivo: 'Falta o FGTS de outubro.', unidadeId: uuid(1) }, [
    { dia: '21/12' }, { dia: undefined }, { motivo: 'ok' }, { motivo: x(501) }, { motivo: undefined }, { unidadeId: '1' },
  ]],
  ['quem depende', DependenciaDto, { chave: uuid(9), nome: 'Pedido de crédito no banco', ate: '2027-01-15', certidoes: [uuid(1), uuid(2)] }, [
    { nome: 'ab' }, { nome: x(81) }, { ate: null }, { certidoes: [] }, { certidoes: uuid(1) }, { certidoes: ['1'] }, { certidoes: [uuid(1), uuid(1)] },
    { certidoes: Array.from({ length: 61 }, (_, n) => uuid(n)) }, { certidoes: undefined },
  ]],
  ['a lista das caixas', ListarCaixasDto, { situacao: 'pede', quem: 'contador', busca: 'receita' }, [{ situacao: 'aberta' }, { quem: 'gerente' }, { busca: x(81) }]],
  ['já olhei', OlhadaDto, { chave: uuid(9), resultado: 'abri', prazo: '2027-01-05', quem: 'advogado' }, [
    { chave: undefined }, { resultado: 'estranho' }, { resultado: undefined }, { prazo: '05/01' }, { quem: 'gerente' },
  ]],
  ['já li o relatório', RelatorioDto, { chave: uuid(9), resultado: 'nada', itens: [] }, [
    { resultado: 'abri' }, { resultado: undefined }, { itens: 'todas' }, { itens: Array(MAX_ITENS_DO_RELATORIO + 1).fill({}) },
  ]],
  ['a lista do Diário', ListarDiarioDto, { situacao: 'a_confirmar', busca: 'lanches', dias: '7', pagina: '2' }, [
    { situacao: 'nova' }, { dias: '90' }, { pagina: '0' }, { pagina: '1.5' }, { pagina: '10000' },
  ]],
  ['é da empresa', DaEmpresaDto, { versao: 0, mandarAoAdvogado: true }, [{ mandarAoAdvogado: 'sim' }, { mandarAoAdvogado: undefined }]],
  ['não é', NaoEDto, { versao: 0, motivo: 'É de outra cidade.' }, [{ motivo: 'ok' }, { motivo: x(301) }, { motivo: undefined }]],
  ['a tarefa', FeitaDto, { versao: 0, feita: true }, [{ feita: 'sim' }, { feita: undefined }]],
  ['os ajustes', AjustesDto, {
    versao: 0, folgaLonga: 45, folgaCurta: 7, modoFgts: 'sempre', modoEstado: 'sempre', modoCidade: 'pedir', quemReceita: 'contador', quemSimples: 'contador',
    quemJustica: 'advogado', quemTrabalho: 'contador', domicilio: 'nao_sei', respostaDoContador: false, diarioLigado: false, razaoSocial: 'Praça Exemplo Ltda.',
    fantasia: 'Burger da Praça', outroNome: 'Burger do Centro', bcMeses: 6, bcProtege: true, escritorio: 'Escritório Exemplo', whatsapp: '(11) 98888-0002',
    email: 'contato@escritorio.example', pin: '730951',
  }, [
    { versao: undefined }, { folgaLonga: 20 }, { folgaLonga: '30' }, { folgaLonga: null }, { folgaCurta: 4 }, { folgaCurta: null }, { modoFgts: 'nunca' },
    { modoFgts: null }, { modoEstado: null }, { modoCidade: '' }, { quemReceita: 'advogado' }, { quemSimples: null }, { quemJustica: 'contador' },
    { quemTrabalho: 'gerente' }, { domicilio: 'sim' }, { domicilio: null }, { respostaDoContador: null }, { diarioLigado: 'true' }, { diarioLigado: null },
    { razaoSocial: 5 }, { fantasia: x(151) }, { outroNome: ['a'] }, { bcMeses: 4 }, { bcMeses: null }, { bcProtege: null }, { escritorio: 'E' },
    { whatsapp: 11988880002 }, { email: x(161) }, { pin: 730951 }, { pin: null }, { pin: x(13) },
  ]],
];

describe('o corpo e a consulta de cada rota', () => {
  it.each(PORTAS)('%s', (_nome, Classe, certo, errados) => {
    expect(resposta(() => lerPelaPorta(Classe, certo))).toBe('ok');
    // O envio de arquivo e a consulta chegam num objeto sem protótipo.
    expect(resposta(() => lerPelaPorta(Classe, Object.assign(Object.create(null), certo)))).toBe('ok');
    // O campo que a tela não manda volta com o nome dele, nunca é descartado calado.
    expect(resposta(() => lerPelaPorta(Classe, { ...certo, tenantId: uuid(5) }))).toMatch(/^CORPO_INVALIDO: .*tenantId/);
    for (const errado of errados) {
      const [campo] = Object.keys(errado);
      expect([errado, resposta(() => lerPelaPorta(Classe, { ...certo, ...errado }))]).toEqual([errado, expect.stringMatching(new RegExp(`^CORPO_INVALIDO: ${campo}: `))]);
    }
    for (const corpo of [null, 'x', [certo]]) expect(resposta(() => lerPelaPorta(Classe, corpo))).toMatch(/^CORPO_INVALIDO/);
  });

  it('sem filtro é a lista inteira; "não estou mais tirando" é o dia nulo; nos ajustes vem só o que mudou', () => {
    for (const Classe of [ListarCertidoesDto, ListarCaixasDto, ListarDiarioDto]) expect({ ...lerPelaPorta<object>(Classe, {}) }).toEqual({});
    expect(lerPelaPorta(TirandoDto, { versao: 1, ate: null })).toMatchObject({ ate: null });
    expect(resposta(() => lerPelaPorta(AjustesDto, { versao: 3 }))).toBe('ok');
    // O nulo tira o nome da procura e o contato do advogado.
    const tirar = { versao: 3, razaoSocial: null, fantasia: null, outroNome: null, escritorio: null, whatsapp: null, email: null };
    expect({ ...lerPelaPorta(AjustesDto, tirar) }).toEqual(tirar);
  });

  it('as ações de um toque só não levam nada', () => {
    for (const vazio of [undefined, null, {}, Object.create(null)]) expect(resposta(() => nadaNoCorpo(vazio))).toBe('ok');
    expect(resposta(() => nadaNoCorpo({ versao: 1 }))).toBe('CORPO_INVALIDO: Campo que a tela não manda: "versao".');
  });
});

describe('a lista do relatório do Banco Central', () => {
  const HOJE = '2026-12-23';
  const conta = { especie: 'conta', banco: 'Banco Exemplo', tipo: 'Conta corrente', desde: '2020-03-10', conhecida: false };
  const ler = (item: unknown) => resposta(() => lerItensDoRelatorio([item], HOJE));

  it('o banco, o tipo e desde quando; sem dizer nada, a pessoa conhece', () => {
    expect(lerItensDoRelatorio([conta, { especie: 'divida', banco: '  Financeira\n Exemplo ', tipo: 'Capital de giro' }], HOJE)).toEqual([
      conta, { especie: 'divida', banco: 'Financeira Exemplo', tipo: 'Capital de giro', desde: null, conhecida: true },
    ]);
    expect(ler({ ...conta, desde: HOJE })).toBe('ok');
  });

  it('o saldo e o valor não têm onde entrar: recusam o pedido inteiro', () => {
    for (const campo of ['saldo', 'valor', 'limite'])
      expect(ler({ ...conta, [campo]: 100 })).toBe(`CORPO_INVALIDO: Campo que a tela não manda: "itens.${campo}". O Regem guarda só o banco, o tipo e desde quando.`);
    for (const errado of [null, 'conta', [], { especie: 'cartao' }, { banco: 'B' }, { banco: 5 }, { tipo: x(81) }, { tipo: undefined }, { desde: '2026-12-24' }, { desde: '10/03/2020' }, { conhecida: 'sim' }])
      expect([errado, ler(errado && !Array.isArray(errado) && typeof errado === 'object' ? { ...conta, ...errado } : errado)]).toEqual([errado, expect.stringMatching(/^CORPO_INVALIDO: itens/)]);
  });
});
