import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import { LEIS_DO_DESCONTO, LEIS_DO_PRAZO, conferirComALei, leiDoDesconto, leiDoPrazo } from './fiscalizacao.leis';
import {
  Agora, CasoContado, PapelParaAConta, SEM_PONTOS, acoesDoCaso, compararCasos, contaDesde, contarCaso, contarSituacoes, diaDoPrazo, FOLGA_DE_FABRICA, momentoSeguro, orgaoPeloNome, passou, proximosDias, restam,
  ultimoComExpediente, ultimoMomento, vezesDePerguntar,
} from './fiscalizacao.regras';
import { AGORA, IDS, doDesenho, noDesenho } from './prototipo.teste-spec';

// AS CONTAS DO PAPEL DE FISCAL (QF1) — a prova é o PRÓPRIO script do protótipo (`mockups/regem-quando-o-fiscal-chega.html`), no "hoje" do desenho: a
// spec roda o trecho dele que faz as contas, sem copiar número nenhum. O que o desenho não mostra (o feriado da cidade, o prazo que acaba no domingo,
// o pedido de 24 horas recebido às 23h30, a virada do ano) está depois.

interface Contas {
  datas: Record<string, { ultimo: string[] | null; seguro: string[] | null; sit: string }>;
  ordem: string[];
  eventos: [string, string, string, string][];
  restam: string;
  diaN: number;
  espera: number;
}
const D = noDesenho<Contas>(`{
  datas: CASOS.reduce(function (o, c) { o[c.id] = { ultimo: c.prazo ? ultimo(c) : null, seguro: c.prazo ? seguro(c) : null, sit: sit(c) }; return o; }, {}),
  ordem: CASOS.slice().sort(ordem).map(function (c) { return c.id; }),
  eventos: eventos().map(function (e) { return [e[1].id, e[2], e[0][0], e[0][1]]; }),
  restam: restam(casoD('procon')), diaN: diaN(casoD('vigi')), espera: dia(HOJE) - dia(casoD('dez').entregue)
}`);
const momento = (m: { dia: string; hora: string | null } | null) => (m ? [m.dia, m.hora ?? ''] : null);

describe('as contas são as do protótipo', () => {
  const casos = IDS.map((id) => doDesenho(id));

  it.each(IDS)('%s: o último dia, o dia seguro e a situação', (id) => {
    const c = casos.find((x) => x.id === id)!;
    expect({ ultimo: momento(c.ultimo), seguro: momento(c.seguro), sit: c.situacao }).toEqual(D.datas[id]);
  });

  it('o desenho tem o que se quer provar: horas, dias corridos, dias úteis, entregue e a visita sem papel', () => {
    expect(D.datas.procon).toEqual({ ultimo: ['2027-04-09', '15:00'], seguro: ['2027-04-08', '15:00'], sit: 'urgente' });
    expect(D.datas.vigi).toEqual({ ultimo: ['2027-04-16', ''], seguro: ['2027-04-09', ''], sit: 'urgente' });
    expect(D.datas.trab).toEqual({ ultimo: ['2027-04-15', ''], seguro: ['2027-04-12', ''], sit: 'corre' });
    expect(D.datas.bomb).toEqual({ ultimo: ['2027-04-23', ''], seguro: ['2027-04-16', ''], sit: 'corre' });
    expect([D.datas.dez.sit, D.datas.bal.sit]).toEqual(['espera', 'fim']);
  });

  it('a ordem da lista, venha como vier, e as contagens', () => {
    expect([...casos].sort(compararCasos).map((c) => c.id)).toEqual(D.ordem);
    expect([...casos].reverse().sort(compararCasos).map((c) => c.id)).toEqual(D.ordem);
    expect(contarSituacoes(casos)).toEqual({ todos: 6, urgente: 2, corre: 2, espera: 1, fim: 1 });
  });

  it('os próximos dias, na mesma ordem', () => {
    expect(proximosDias(casos, AGORA).map((e) => [e.id, e.qual, e.quando.dia, e.quando.hora ?? ''])).toEqual(D.eventos);
  });

  it('quanto falta: em horas no pedido com hora marcada, em dias nos outros', () => {
    expect(restam(doDesenho('procon').ultimo, AGORA)).toBe(D.restam);
    expect(restam(doDesenho('vigi').ultimo, AGORA)).toBeNull();
    expect(diaDoPrazo(doDesenho('vigi').recebidoDia!, AGORA.dia)).toBe(D.diaN);
    expect(diaDoPrazo(doDesenho('dez').entregueDia!, AGORA.dia)).toBe(D.espera);
  });
});

describe('as duas datas, no que o desenho não mostra', () => {
  const papel = (p: Partial<PapelParaAConta>): PapelParaAConta => ({ responde: 'advogado', recebidoDia: '2027-04-08', recebidoHora: null, prazo: { quantos: 10, unidade: 'dias' }, ...p });
  const contas = (p: Partial<PapelParaAConta>, feriados: string[] = []) => {
    const c = papel(p);
    const ultimo = ultimoMomento(c, feriados);
    return { ultimo: momento(ultimo), seguro: momento(momentoSeguro(c, ultimo, FOLGA_DE_FABRICA, feriados)), conte: ultimoComExpediente(ultimo, feriados) };
  };

  it('30 dias úteis com um feriado da cidade no meio: acaba um dia útil depois', () => {
    const bombeiros = { recebidoDia: '2027-03-10', prazo: { quantos: 30, unidade: 'dias_uteis' as const } };
    expect(contas(bombeiros).ultimo).toEqual(['2027-04-23', '']);
    // 24 e 25/04 são fim de semana; o dia seguro (21/04) é Tiradentes e volta para o dia 20.
    expect(contas(bombeiros, ['2027-03-19'])).toEqual({ ultimo: ['2027-04-26', ''], seguro: ['2027-04-20', ''], conte: null });
  });

  it('o prazo que acaba no domingo não anda para a frente: a tela diz com que dia contar', () => {
    expect(contas({})).toEqual({ ultimo: ['2027-04-18', ''], seguro: ['2027-04-13', ''], conte: '2027-04-16' });
  });

  it('o pedido de 24 horas recebido às 23h30: vence às 23h30 do dia seguinte, e o horário seguro é agora', () => {
    const c = { recebidoHora: '23:30', prazo: { quantos: 24, unidade: 'horas' as const } };
    expect(contas(c)).toEqual({ ultimo: ['2027-04-09', '23:30'], seguro: ['2027-04-08', '23:30'], conte: null });
    const contado = contarCaso({ ...papel(c), id: 'a', tipo: 'informacao', temPapel: true, entregueDia: null, encerradoDia: null, pontos: SEM_PONTOS }, FOLGA_DE_FABRICA, { dia: '2027-04-08', hora: '23:40' });
    expect(contado.situacao).toBe('urgente');
    expect(restam(contado.ultimo, { dia: '2027-04-08', hora: '23:40' })).toBe('23h50');
    expect(passou(contado.seguro!, { dia: '2027-04-08', hora: '23:40' })).toBe(true);
    expect(passou(contado.ultimo!, { dia: '2027-04-08', hora: '23:40' })).toBe(false);
  });

  it('o prazo atravessa a virada do ano, em dias corridos e em dias úteis', () => {
    expect(contas({ recebidoDia: '2026-12-21', prazo: { quantos: 15, unidade: 'dias' } })).toEqual({ ultimo: ['2027-01-05', ''], seguro: ['2026-12-31', ''], conte: null });
    // Natal e Ano-Novo não contam.
    expect(contas({ recebidoDia: '2026-12-21', prazo: { quantos: 10, unidade: 'dias_uteis' } }).ultimo).toEqual(['2027-01-06', '']);
    expect(contas({ recebidoDia: '2026-12-31', recebidoHora: '18:00', prazo: { quantos: 48, unidade: 'horas' } }).ultimo).toEqual(['2027-01-02', '18:00']);
  });

  it('com hora marcada, o horário seguro cai num dia com expediente, e nunca antes de o papel chegar', () => {
    // Sexta, 09/04, às 15:00, com 48 horas: 24 horas antes seria sábado.
    expect(contas({ recebidoDia: '2027-04-09', recebidoHora: '15:00', prazo: { quantos: 48, unidade: 'horas' } })).toEqual({ ultimo: ['2027-04-11', '15:00'], seguro: ['2027-04-09', '15:00'], conte: '2027-04-09' });
    // Chegou às 23:00: 11:00 da sexta já tinha passado.
    expect(contas({ recebidoDia: '2027-04-09', recebidoHora: '23:00', prazo: { quantos: 36, unidade: 'horas' } }).seguro).toEqual(['2027-04-09', '23:00']);
    // Quatro horas: não sobra dia nenhum antes.
    expect(contas({ recebidoHora: '09:00', prazo: { quantos: 4, unidade: 'horas' } })).toMatchObject({ ultimo: ['2027-04-08', '13:00'], seguro: ['2027-04-08', '09:00'] });
  });

  it('o prazo curto: o dia seguro é o dia em que o papel chegou', () => {
    expect(contas({ prazo: { quantos: 3, unidade: 'dias' } })).toMatchObject({ ultimo: ['2027-04-11', ''], seguro: ['2027-04-08', ''] });
  });

  it('a data escrita no papel vale como está, mesmo sem o dia em que ele chegou', () => {
    expect(contas({ recebidoDia: null, prazo: { ate: '2027-04-20' } })).toEqual({ ultimo: ['2027-04-20', ''], seguro: ['2027-04-15', ''], conte: null });
  });

  it('sem o prazo, ou sem o dia em que chegou, não se inventa data', () => {
    expect(contas({ prazo: null }).ultimo).toBeNull();
    expect(contas({ prazo: 'sem' }).ultimo).toBeNull();
    expect(contas({ recebidoDia: null }).ultimo).toBeNull();
  });

  it('a contabilidade e a própria loja precisam de 3 dias; o advogado, de 5, ou do que os ajustes disserem', () => {
    const dia = (responde: 'advogado' | 'contadora' | 'loja', folga = FOLGA_DE_FABRICA) => {
      const c = papel({ responde, prazo: { ate: '2027-04-16' } });
      return momentoSeguro(c, ultimoMomento(c), folga)?.dia;
    };
    expect([dia('advogado'), dia('contadora'), dia('loja')]).toEqual(['2027-04-09', '2027-04-13', '2027-04-13']);
    expect([dia('advogado', { advogado: 7, contadora: 5 }), dia('contadora', { advogado: 7, contadora: 5 })]).toEqual(['2027-04-09', '2027-04-09']);
  });

  it('a caixa do Ministério do Trabalho aberta tarde: o prazo conta do dia em que o aviso valeu como lido', () => {
    const noDesenhoAbriuAntes = doDesenho('trab');
    expect(contaDesde(noDesenhoAbriuAntes)).toBe('2027-04-05');
    const tarde = { recebidoDia: '2027-04-12', caixaDia: '2027-03-22' };
    expect(contaDesde(tarde)).toBe('2027-04-06');
    expect(contas(tarde).ultimo).toEqual(['2027-04-16', '']);
    // Ninguém abriu ainda: o dia em que vai valer como lido.
    expect(contaDesde({ recebidoDia: null, caixaDia: '2027-03-22' })).toBe('2027-04-06');
  });
});

describe('a situação', () => {
  const em = (id: string, agora: Agora, mudar = {}) => doDesenho(id, mudar, agora).situacao;

  it('corre até a antevéspera do dia seguro, e daí em diante é urgente', () => {
    expect(em('trab', { dia: '2027-04-10', hora: '10:00' })).toBe('corre');
    expect(em('trab', { dia: '2027-04-11', hora: '10:00' })).toBe('urgente');
    expect(em('trab', { dia: '2027-04-20', hora: '10:00' })).toBe('urgente');
  });

  it('o papel sem data conferida é urgente: o prazo dele já corre', () => {
    expect(em('vigi', AGORA, { prazo: null })).toBe('urgente');
    expect(em('vigi', AGORA, { prazo: 'sem' })).toBe('urgente');
  });

  it('entregue é entregue, e a decisão encerra', () => {
    expect(em('vigi', AGORA, { entregueDia: '2027-04-08' })).toBe('espera');
    expect(em('vigi', AGORA, { entregueDia: '2027-04-07', encerradoDia: '2027-04-08' })).toBe('fim');
  });

  it('a visita sem papel acaba quando tudo está arrumado; a orientação escrita com prazo pede resposta', () => {
    const falta = { pontos: { total: 2, feitos: 1, ate: '2027-05-08', arrumadoDia: null } };
    expect(em('bal', AGORA, falta)).toBe('corre');
    expect(em('bal', AGORA, { pontos: { ...falta.pontos, ate: '2027-04-09' } })).toBe('urgente');
    expect(em('bal', AGORA, { pontos: SEM_PONTOS })).toBe('fim');
    expect(em('bomb', AGORA, { tipo: 'orientacao' })).toBe('corre');
    // Um papel que só orienta e não dá prazo: quem encerra é o que foi arrumado, e aqui a luz já foi trocada.
    expect(em('bomb', AGORA, { tipo: 'orientacao', prazo: 'sem' })).toBe('fim');
  });

  it('a ordem não depende de quem veio primeiro do banco: o id desempata', () => {
    const iguais = ['c', 'a', 'b'].map((id) => ({ ...doDesenho('vigi'), id })) as CasoContado[];
    expect(iguais.sort(compararCasos).map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });

  it('no mesmo dia seguro, manda o último dia; depois, o que chegou antes e o que entrou antes no Regem', () => {
    const de = (id: string, mais: Partial<CasoContado> = {}) => ({ ...doDesenho('bomb'), id, ...mais }) as CasoContado;
    const l = [
      de('a', { recebidoDia: '2027-04-08', recebidoHora: '09:50', entrouEm: new Date('2027-04-08T13:20:00Z') }),
      de('b', { recebidoDia: '2027-04-08', recebidoHora: '09:50', entrouEm: new Date('2027-04-08T12:55:00Z') }),
      de('c', { recebidoDia: '2027-04-08', recebidoHora: null }),
      de('d'),
      de('e', { recebidoDia: '2027-04-09', ultimo: { dia: '2027-04-22', hora: null } }),
    ];
    const naLista = (mais: Partial<CasoContado> = {}) =>
      [l, [...l].reverse()].map((x) => x.map((c) => ({ ...c, ...mais })).sort(compararCasos).map((c) => c.id).join(' '));
    expect(new Set(l.map((c) => `${c.situacao} ${c.seguro?.dia}`))).toEqual(new Set(['corre 2027-04-16']));
    expect(naLista()).toEqual(['e d c b a', 'e d c b a']);
    // Entregues no mesmo dia: o que chegou antes. Encerrados no mesmo dia: o mais novo em cima.
    expect(naLista({ situacao: 'espera', entregueDia: '2027-04-08' })).toEqual(['d c b a e', 'd c b a e']);
    expect(naLista({ situacao: 'fim', encerradoDia: '2027-04-08' })).toEqual(['e a b c d', 'e a b c d']);
  });

  it('o que já passou não volta em "Os próximos dias"', () => {
    const l = [doDesenho('procon', {}, { dia: '2027-04-08', hora: '15:01' })];
    expect(proximosDias(l, { dia: '2027-04-08', hora: '15:01' }).map((e) => e.qual)).toEqual(['ultimo']);
    expect(proximosDias(l, { dia: '2027-04-08', hora: '15:00' }).map((e) => e.qual)).toEqual(['seguro', 'ultimo']);
  });

  it('a pergunta da decisão: uma a cada 30 dias depois da entrega', () => {
    expect(['2027-01-28', '2027-01-29', '2027-02-27', '2027-02-28', '2027-04-08'].map((d) => vezesDePerguntar('2026-12-30', d))).toEqual([0, 1, 1, 2, 3]);
  });
});

describe('o que cabe em cada caso', () => {
  const cabe = (papel: 'na_caixa' | 'papel' | 'sem_papel', entregueDia: string | null = null, encerradoDia: string | null = null, passos = 0) => acoesDoCaso({ papel, entregueDia, encerradoDia, passos });
  it('a conta só para com o protocolo; a decisão vem depois; e o último passo se desfaz', () => {
    expect(cabe('na_caixa')).toEqual(['conferir', 'descartar']);
    expect(cabe('papel')).toEqual(['protocolo', 'ponto', 'editar']);
    expect(cabe('papel', '2027-04-08')).toEqual(['decisao', 'ponto', 'desfazer']);
    expect(cabe('papel', '2027-04-08', '2027-05-10')).toEqual(['desfazer']);
    expect(cabe('sem_papel')).toEqual(['ponto', 'editar', 'descartar']);
  });
  it('com o prazo aberto de novo, "pediram mais papéis" tocado por engano ainda volta', () => {
    expect(cabe('papel', null, null, 2)).toEqual(['protocolo', 'ponto', 'editar', 'desfazer']);
  });
});

describe('o órgão pelo nome que o papel traz', () => {
  it.each([
    ['PROCON-SP', 'procon'], ['Fundação de Proteção e Defesa do Consumidor', 'procon'], ['Coordenadoria de Vigilância em Saúde (COVISA)', 'vigilancia'], ['Prefeitura de Exemplo - Vigilância Sanitária', 'vigilancia'],
    ['Ministério do Trabalho e Emprego', 'trabalho'], ['Corpo de Bombeiros Militar', 'bombeiros'], ['IPEM', 'balanca'], ['Subprefeitura da Sé', 'prefeitura'], ['Conselho Regional', 'outro'],
  ])('%s', (nome, orgao) => expect(orgaoPeloNome(nome)).toBe(orgao));
  it('sem nome, não se sabe', () => expect([orgaoPeloNome(null), orgaoPeloNome('  ')]).toEqual([null, null]));
});

describe('a tabela das leis só confere (QF-3)', () => {
  const [SP, CAPITAL, RIO] = [{ uf: 'SP', codigoMunicipio: 3509502 }, { uf: 'SP', codigoMunicipio: 3550308 }, { uf: 'RJ', codigoMunicipio: 3304557 }];
  const dias = (quantos: number) => ({ quantos, unidade: 'dias' as const });

  it('a regra da cidade vence a do estado, que vence a nacional', () => {
    expect([leiDoPrazo('vigilancia', 'auto', CAPITAL)!.lei, leiDoPrazo('vigilancia', 'auto', SP)!.lei, leiDoPrazo('vigilancia', 'auto', RIO)!.lei, leiDoPrazo('vigilancia', 'auto', null)!.lei]).toEqual([
      expect.stringContaining('13.725/2004'), expect.stringContaining('10.083/1998'), expect.stringContaining('6.437/1977'), expect.stringContaining('6.437/1977'),
    ]);
    expect([leiDoPrazo('procon', 'informacao', SP)!.quantos, leiDoPrazo('procon', 'informacao', RIO), leiDoPrazo('prefeitura', 'auto', SP)]).toEqual([7, null, null]);
  });

  it('o prazo que bate não vira aviso; o diferente diz os dois, a lei e o dia em que ela foi lida, e que vale o do papel', () => {
    expect(conferirComALei({ orgao: 'vigilancia', tipo: 'auto', prazo: dias(10) }, SP)).toBeNull();
    const c = conferirComALei({ orgao: 'vigilancia', tipo: 'auto', prazo: dias(15) }, SP)!;
    expect(c.frase).toBe('O papel dá 15 dias, e a lei dá 10 dias. Vale o do papel. Confirme com quem responde.');
    expect(c.lei).toMatch(/^Código Sanitário do estado de São Paulo .*, lida em 14\/12\/2026$/);
  });

  it('fora do lugar da regra local, diz que a daqui pode ser outra', () => {
    expect(conferirComALei({ orgao: 'vigilancia', tipo: 'auto', prazo: dias(10) }, RIO)!.frase).toBe(
      'O papel dá 10 dias, e a lei dá 15 dias. Vale o do papel. A regra do estado ou da cidade pode ser outra. Confirme com quem responde.',
    );
  });

  it('sem prazo escrito, diz o da lei; com a data pronta ou sem regra lida, não há o que comparar', () => {
    expect(conferirComALei({ orgao: 'bombeiros', tipo: 'auto', prazo: 'sem' }, SP)!.frase).toBe('O papel não diz o prazo. A lei dá 30 dias úteis. Confirme com quem responde.');
    expect(conferirComALei({ orgao: 'vigilancia', tipo: 'auto', prazo: { ate: '2027-04-16' } }, SP)).toBeNull();
    expect(conferirComALei({ orgao: 'prefeitura', tipo: 'auto', prazo: dias(10) }, SP)).toBeNull();
    expect(conferirComALei({ orgao: 'vigilancia', tipo: 'auto', prazo: null }, SP)).toBeNull();
  });

  it('os prazos dos papéis do desenho batem com a lei de São Paulo', () => {
    for (const id of ['vigi', 'bomb', 'trab']) expect([id, conferirComALei(doDesenho(id), CAPITAL)]).toEqual([id, null]);
  });

  it('o desconto diz sempre o que a loja perde, e toda regra tem a lei e o endereço dela', () => {
    expect([leiDoDesconto('vigilancia', RIO)!.porcento, leiDoDesconto('procon', SP)!.porcento, leiDoDesconto('procon', RIO)]).toEqual([20, 30, null]);
    for (const l of LEIS_DO_DESCONTO) expect(l.perde).toMatch(/desistir da defesa/);
    for (const l of [...LEIS_DO_PRAZO, ...LEIS_DO_DESCONTO]) {
      expect(l.link).toMatch(/^https:\/\//);
      expect(l.lei).toMatch(/\d{2,}/);
    }
  });
});

describe('o liga e desliga', () => {
  const antes = { f: process.env.FISCALIZACAO, e: process.env.EDGE_MODE };
  const volta = (nome: 'FISCALIZACAO' | 'EDGE_MODE', v: string | undefined) => (v === undefined ? delete process.env[nome] : (process.env[nome] = v));
  afterEach(() => [volta('FISCALIZACAO', antes.f), volta('EDGE_MODE', antes.e)]);

  it('nasce desligada, liga com 1, e no servidor da loja nunca', () => {
    delete process.env.EDGE_MODE;
    delete process.env.FISCALIZACAO;
    expect(fiscalizacaoLigada()).toBe(false);
    for (const [valor, ligada] of [['0', false], ['', false], ['sim', false], ['1', true], [' 1 ', true]] as const) {
      process.env.FISCALIZACAO = valor;
      expect([valor, fiscalizacaoLigada()]).toEqual([valor, ligada]);
    }
    process.env.EDGE_MODE = 'true';
    expect(fiscalizacaoLigada()).toBe(false);
  });
});
