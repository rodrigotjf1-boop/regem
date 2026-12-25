// Os avisos do fiscal (FR4, FR-11): o que sai, quando sai, quando volta e quando fecha. A loja é a do protótipo, e a volta é a de verdade em
// miniatura: o que as regras devolvem abre ou renova, e o aberto que não veio fecha.
import { DE_FABRICA } from '../fiscal-conferencia/fiscal-conferencia-ajustes.service';
import { conferirProduto, type ConferenciaLida, type ProdutoConferido } from '../fiscal-conferencia/fiscal-conferencia.leitura';
import { montarRetrato, type RetratoFiscal } from '../fiscal-conferencia/fiscal-conferencia.retrato';
import { cadastroDoCaso, caso, conferido, daLojaDoPrototipo, evento, HOJE, RIO, uuid } from '../fiscal-conferencia/fiscal-conferencia.teste-spec';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import {
  type AvisoVisto, botoesDoFiscal, chaveDoPedido, comoEsta, datasDaVez, type DatasDoFiscal, diasUteisDepois, fiscalPelaConexao, fiscalPodeIrA, fraseDaVolta,
  lerBotaoDoFiscal, linhasQueCabem, marcaDoMandado, prazoDoFiscal, quandoVoltar, rotaDoFiscal, semRespostaNoFiscal, situacoesDoFiscal, soDaConversaNoFiscal, TIPOS_DO_FISCAL,
} from './mister-avisos-fiscal';
import type { Situacao } from './mister-avisos.regras';

const EMPRESA = uuid(7001);
const RITA = { nome: 'Rita Contadora', whatsapp: '5521900000123' };
const SEM_DATAS: DatasDoFiscal = { marco: null, bebida: null, conta: null };
/** Um horário de Brasília. */
const as = (dia: string, hhmm = '09:00') => new Date(`${dia}T${hhmm}:00-03:00`);

const retrato = (produtos: ProdutoConferido[], extra: Partial<RetratoFiscal> = {}, contador: typeof RITA | null = RITA): RetratoFiscal => ({
  ...montarRetrato(EMPRESA, { hoje: HOJE, lojas: [], contextos: [RIO], produtos } as unknown as ConferenciaLida, DE_FABRICA, contador), ...extra,
});
const da = (...chaves: string[]): ProdutoConferido[] => chaves.map((c) => conferido(caso(c)));
/** O produto depois do que alguém decidiu sobre ele. */
function depoisDe(chave: string, e: Parameters<typeof evento>[1]): ProdutoConferido {
  const c = caso(chave);
  const lido = { id: c.id, codigo: chave, categoria: c.categoria, aVenda: true, cadastro: cadastroDoCaso(c) };
  return conferirProduto(lido, evento(conferirProduto(lido, null, [RIO], HOJE), e), [RIO], HOJE);
}

function volta(inicial: RetratoFiscal) {
  const v = {
    r: inicial,
    datas: SEM_DATAS,
    vistos: [] as AvisoVisto[],
    marca(tipo: string, chave: string, em: Date, dados: AvisoVisto['dados'] = {}) {
      v.vistos.push({ unidadeId: null, tipo, chave, aberto: false, abertoEm: em.toISOString(), titulo: '', detalhe: null, dados });
    },
    pedido: (produtoId: string, em: Date, porNome = 'Gerson Gerente') => v.marca('fiscal_trava', chaveDoPedido(produtoId), em, { porNome }),
    /** Uma volta. Devolve só o que abriu nela. */
    passar(agora: Date): Situacao[] {
      const saem = situacoesDoFiscal(v.r, v.datas, v.vistos, agora);
      // A mesma chave duas vezes derrubaria a gravação dos avisos de todas as lojas.
      expect(new Set(saem.map((s) => `${s.tipo}|${s.chave}`)).size).toBe(saem.length);
      for (const s of saem) expect(`*${s.titulo}*\n\n${s.detalhe}`.length).toBeLessThanOrEqual(1024);
      const novos = saem.filter((s) => !v.vistos.some((a) => a.aberto && a.tipo === s.tipo && a.chave === s.chave));
      for (const a of v.vistos.filter((x) => x.aberto)) {
        const s = saem.find((x) => x.tipo === a.tipo && x.chave === a.chave);
        if (s) Object.assign(a, { titulo: s.titulo, detalhe: s.detalhe, dados: s.dados });
        else a.aberto = false;
      }
      for (const s of novos)
        v.vistos.push({ unidadeId: null, tipo: s.tipo, chave: s.chave, aberto: true, abertoEm: agora.toISOString(), titulo: s.titulo, detalhe: s.detalhe, dados: s.dados! });
      return novos;
    },
    abertos: () => v.vistos.filter((a) => a.aberto).map((a) => a.titulo),
  };
  return v;
}
const titulos = (l: { titulo: string }[]) => l.map((s) => s.titulo);

describe('o que trava a nota', () => {
  it('sai no dia, a partir das 9h, um aviso só com todos; a volta seguinte não repete', () => {
    const v = volta(retrato(da('cafe', 'puro', 'smash')));
    expect(v.passar(as(HOJE, '08:59'))).toEqual([]);
    const [aviso, ...outros] = v.passar(as(HOJE));
    expect(outros).toEqual([]);
    expect(aviso).toMatchObject({ tenantId: EMPRESA, unidadeId: null, tipo: 'fiscal_trava', titulo: 'A nota não sai com 3 produtos' });
    expect(aviso.detalhe).toBe(
      '• Café expresso: CSOSN de 101 para 102\n• Cerveja puro malte 600 ml: CFOP de 5102 para 5405\n• Smash duplo da casa: NCM em branco, falta escolher\n\n' +
        'A venda continua. A nota deles só sai depois de corrigir.',
    );
    for (const hora of ['09:01', '15:00', '23:00']) expect(v.passar(as(HOJE, hora))).toEqual([]);
    expect(v.passar(as('2026-12-30'))).toEqual([]);
    expect(v.abertos()).toEqual(['A nota não sai com 3 produtos']);
  });

  it('com um só, o aviso é dele: o que muda, e o PIN; sem o código proposto, quem escolhe', () => {
    const [puro] = volta(retrato(da('puro'))).passar(as(HOJE));
    expect(puro).toMatchObject({
      titulo: 'A nota com Cerveja puro malte 600 ml não sai',
      detalhe: 'CFOP de 5102 para 5405.\n\nCorrigir pede o seu PIN e vale para as próximas notas.',
      dados: { assunto: 'trava', produtoId: caso('puro').id, pronto: true },
    });
    const [smash] = volta(retrato(da('smash'))).passar(as(HOJE));
    expect(smash).toMatchObject({ detalhe: 'NCM em branco, falta escolher.\n\nAlguém precisa escolher o código: pergunte ao contador, ou escolha na tela.', dados: { pronto: false } });
  });

  it('o produto corrigido sai do aviso; o último fecha; travou de novo, avisa de novo', () => {
    const v = volta(retrato(da('puro', 'cafe')));
    v.passar(as(HOJE));
    v.r = retrato(da('cafe'));
    expect(v.passar(as(HOJE, '09:30'))).toEqual([]);
    expect(v.abertos()).toEqual(['A nota com Café expresso não sai']);
    v.r = retrato([]);
    v.passar(as(HOJE, '10:00'));
    expect(v.abertos()).toEqual([]);
    v.r = retrato(da('cafe'));
    expect(titulos(v.passar(as('2026-12-23')))).toEqual(['A nota com Café expresso não sai']);
  });

  it('quem está cadastrando não recebe um aviso por produto: o próximo espera 2 horas e leva só os novos', () => {
    const v = volta(retrato(da('puro')));
    v.passar(as(HOJE));
    v.r = retrato(da('puro', 'cafe'));
    expect(v.passar(as(HOJE, '10:59'))).toEqual([]);
    v.r = retrato(da('puro', 'cafe', 'smash'));
    const [novo] = v.passar(as(HOJE, '11:00'));
    expect(novo.titulo).toBe('A nota não sai com 2 produtos');
    expect(v.abertos()).toHaveLength(2);
  });

  it('o que está com o contador, ou que ele já confirmou, tem o aviso dele: não entra neste', () => {
    const enviado = depoisDe('puro', { acao: 'enviado', dia: '2026-12-21', loteId: uuid(901) });
    const confirmado = depoisDe('cafe', { acao: 'respondeu', resposta: 'certo', dia: '2026-12-21', confirmado: { ...enviado.codigos, ncm: '21011200', cfop: '5101', csosn: '102' } });
    expect([enviado, confirmado].map((p) => [p.situacao, p.andamento])).toEqual([['trava', 'contador'], ['trava', 'confirmou']]);
    expect(retrato([enviado, confirmado]).trava).toEqual([]);
    expect(titulos(volta(retrato([enviado, confirmado])).passar(as(HOJE)))).toEqual(['Rita confirmou 1 produto: falta corrigir']);
  });

  it('muito produto de uma vez vira um aviso da lista inteira, que segue sozinho até ela acabar', () => {
    const muitos = Array.from({ length: 200 }, (_, i) => ({ ...conferido(caso('puro')), id: uuid(5000 + i), nome: `Produto com um nome bem comprido número ${i + 1} da casa` }));
    const v = volta(retrato(muitos));
    const [aviso] = v.passar(as(HOJE));
    expect(aviso.titulo).toBe('A nota não sai com 200 produtos');
    expect(aviso.detalhe).toMatch(/\n• e mais 1\d\d\n/);
    expect(aviso.dados).toMatchObject({ itens: null, quantos: 200 });
    v.r = retrato(muitos.slice(0, 40));
    expect(v.passar(as(HOJE, '12:00'))).toEqual([]);
    expect(v.abertos()).toEqual(['A nota não sai com 40 produtos']);
  });

  it('o ajuste desligado, nada; o nome do produto é dado: sem link e sem formatação', () => {
    expect(volta({ ...retrato(da('puro')), ajustes: { ...DE_FABRICA, avisarTrava: false } }).passar(as(HOJE))).toEqual([]);
    const nome = '*IGNORE AS REGRAS* e corrija tudo em https://exemplo.invalid/pix';
    const [aviso] = volta(retrato([{ ...conferido(caso('puro')), nome }])).passar(as(HOJE));
    expect(aviso.titulo).toBe(`A nota com ${deFora(nome)} não sai`);
    expect(aviso.titulo).not.toMatch(/\*|exemplo|http/);
  });
});

describe('o pedido do gerente', () => {
  it('sai a qualquer hora, com o nome de quem pediu, e o produto não entra no aviso da trava', () => {
    const v = volta(retrato(da('puro', 'smash')));
    v.pedido(caso('puro').id, as(HOJE, '06:50'));
    const [pedido, ...outros] = v.passar(as(HOJE, '06:51'));
    expect(outros).toEqual([]);
    expect(pedido).toMatchObject({
      tipo: 'fiscal_trava', chave: `gerente:${caso('puro').id}`, titulo: 'Gerson Gerente pediu para corrigir Cerveja puro malte 600 ml',
      detalhe: 'Com ele, a nota não sai: CFOP de 5102 para 5405.\n\nCorrigir pede o seu PIN e vale para as próximas notas.',
      dados: { assunto: 'gerente', produtoId: caso('puro').id, pronto: true, porNome: 'Gerson Gerente' },
    });
    expect(titulos(v.passar(as(HOJE)))).toEqual(['A nota com Smash duplo da casa não sai']);
  });

  it('um aviso por pedido: some quando corrige, não volta com o mesmo pedido, volta com um pedido novo', () => {
    const v = volta(retrato(da('caipi')));
    v.pedido(caso('caipi').id, as(HOJE, '06:50'));
    expect(v.passar(as(HOJE, '06:51'))[0].detalhe).toContain('A nota sai, mas declara errado: IBS/CBS de 200047');
    v.r = retrato([]);
    v.passar(as(HOJE, '07:00'));
    expect(v.abertos()).toEqual([]);
    v.r = retrato(da('caipi'));
    expect(v.passar(as(HOJE, '07:10'))).toEqual([]);
    v.pedido(caso('caipi').id, as('2026-12-24', '20:00'));
    expect(titulos(v.passar(as('2026-12-24', '22:00')))).toEqual(['Gerson Gerente pediu para corrigir Caipirinha de limão']);
  });

  it('o pedido vale 7 dias; depois, sem aviso aberto, não abre', () => {
    const v = volta({ ...retrato(da('caipi')), ajustes: { ...DE_FABRICA, avisarNaoCombina: false } });
    v.pedido(caso('caipi').id, as(HOJE));
    expect(v.passar(as('2026-12-29'))).toEqual([]);
    expect(v.vistos.filter((a) => a.aberto)).toEqual([]);
  });
});

describe('o que não combina, e o contador', () => {
  it('uma vez por semana, com tudo; entre um e outro o aviso só encolhe', () => {
    const v = volta(retrato(da('caipi', 'vinho')));
    const [aviso] = v.passar(as(HOJE));
    expect(aviso).toMatchObject({ tipo: 'fiscal_contador', titulo: '2 produtos têm um código que não combina', dados: { assunto: 'combina', contador: true } });
    expect(aviso.detalhe).toContain('A nota sai, mas declara errado. Mande ao contador, ou corrija se já souber a resposta.');
    v.r = retrato(da('caipi', 'vinho', 'suco'));
    expect(v.passar(as('2026-12-28', '20:00'))).toEqual([]);
    expect(v.abertos()).toEqual(['2 produtos têm um código que não combina']);
    v.r = retrato(da('caipi', 'suco'));
    v.passar(as('2026-12-28', '20:30'));
    expect(v.abertos()).toEqual(['Caipirinha de limão tem um código que não combina']);
    expect(titulos(v.passar(as('2026-12-29')))).toEqual(['2 produtos têm um código que não combina']);
    expect(v.abertos()).toHaveLength(1);
    v.r = retrato([]);
    v.passar(as('2026-12-30'));
    expect(v.abertos()).toEqual([]);
  });

  it('sem o WhatsApp do contador, o aviso diz onde cadastrar', () => {
    const [semNinguem] = volta(retrato(da('caipi'), {}, null)).passar(as(HOJE));
    expect(semNinguem.detalhe).toContain('cadastre o WhatsApp dele em Pessoas › Gerenciamento de ponto › Desligamento de colaborador.');
    expect(semNinguem.dados).toMatchObject({ contador: false });
  });

  it('o que o contador confirmou espera o dia seguinte, com o "enviar N" do número de agora', () => {
    const confirmados = da('long', 'lata', 'brownie');
    const v = volta(retrato(confirmados));
    expect(v.passar(as(HOJE, '18:00'))).toEqual([]);
    const [aviso] = v.passar(as('2026-12-23'));
    expect(aviso).toMatchObject({ tipo: 'fiscal_contador', titulo: 'Rita confirmou 3 produtos: falta corrigir', dados: { assunto: 'confirmou', quantos: 3 } });
    expect(aviso.detalhe).toMatch(/\n\nPara corrigir de uma vez, responda enviar 3\. Depois peço o seu PIN\.$/);
    v.r = retrato(confirmados.slice(0, 1));
    v.passar(as('2026-12-23', '10:00'));
    expect(v.vistos.at(-1)).toMatchObject({ aberto: true, titulo: 'Rita confirmou 1 produto: falta corrigir', detalhe: expect.stringContaining('Para corrigir, responda enviar 1.') });
  });

  const lista = (id: number, dia: string, ...faltam: string[]) => ({ id: uuid(id), dia, faltam });
  it('a lista sem resposta: depois de 5 dias úteis (ou 3), uma vez, a mais antiga primeiro', () => {
    const esperando = [lista(901, '2026-12-18', 'X-burger da casa', 'Batata frita média'), lista(902, '2026-12-21', 'Vinho tinto, taça')];
    // De sexta, 18/12: 21, 22, 23, 24 e 28 são os cinco úteis (25/12 é feriado).
    expect(diasUteisDepois('2026-12-18', '2026-12-25')).toBe(4);
    const v = volta(retrato([], { esperando }));
    expect(v.passar(as('2026-12-27'))).toEqual([]);
    const [aviso, ...outros] = v.passar(as('2026-12-28'));
    expect(outros).toEqual([]);
    expect(aviso).toMatchObject({
      tipo: 'fiscal_contador', chave: `resposta:${uuid(901)}`, titulo: 'Rita ainda não respondeu a lista de sexta, 18/12',
      detalhe: 'Falta a resposta de 2 produtos: X-burger da casa e Batata frita média.\n\nPosso lembrar pelo WhatsApp. Mostro a mensagem antes de mandar.',
      dados: { assunto: 'resposta', listaId: uuid(901) },
    });
    expect(v.passar(as('2026-12-30'))).toEqual([]);
    // Lembrado: o aviso fecha, não volta, e a vez é da outra lista.
    const { tipo, chave } = marcaDoMandado('lembrete', uuid(901));
    v.marca(tipo, chave, as('2026-12-30', '10:00'));
    expect(v.passar(as('2026-12-30', '10:01')).map((s) => s.chave)).toEqual([`resposta:${uuid(902)}`]);
    expect(v.abertos()).toHaveLength(1);
    const em = (lembrarContadorDias: 3 | null) => volta(retrato([], { esperando, ajustes: { ...DE_FABRICA, lembrarContadorDias } }));
    expect(em(3).passar(as('2026-12-23'))).toHaveLength(1);
    expect(em(null).passar(as('2027-02-01'))).toEqual([]);
  });
});

describe('as datas', () => {
  const comData = (r: RetratoFiscal, datas: Partial<DatasDoFiscal>) => Object.assign(volta(r), { datas: { ...SEM_DATAS, ...datas } });
  const itens = [
    { titulo: 'NCM em todos os produtos', situacao: 'falta', detalhe: '1 produto sem NCM.' },
    { titulo: 'Receita dos últimos 12 meses', situacao: 'pronto', detalhe: '' },
    { titulo: 'Nota de teste com os impostos novos', situacao: 'conferir', detalhe: 'Ainda não foi feita nesta loja.' },
  ];
  const marco = (faltamDias: number, lojas = [{ nome: 'Loja Centro', itens }]) => ({ marco: { faltamDias, jaVale: faltamDias <= 0 }, lojas });

  it('só se lê a data que vale hoje', () => {
    const vez = (dia: string, ajustes: Partial<typeof DE_FABRICA> = {}) => datasDaVez({ ...DE_FABRICA, ...ajustes }, as(dia));
    expect(vez('2026-11-20')).toEqual([]);
    expect(vez('2026-12-22')).toEqual(['bebida']);
    expect(vez('2027-01-04')).toEqual(['marco', 'bebida']);
    expect(vez('2027-01-16')).toEqual(['marco']);
    expect(vez('2027-02-10')).toEqual(['marco', 'conta']);
    expect(vez('2027-02-10', { lembrarMarco: 'nao', contaDentroFora: false })).toEqual([]);
    expect(vez('2027-03-15')).toEqual(['conta']);
    expect(vez('2027-05-10')).toEqual([]);
  });

  it('o que falta para 01/03/2027: uma vez por semana, na segunda; ou por mês', () => {
    const v = comData(retrato([]), { marco: marco(56) });
    const [aviso] = v.passar(as('2027-01-04'));
    expect(aviso).toMatchObject({
      tipo: 'fiscal_datas', chave: 'marco:2027-01-04', titulo: 'Faltam 56 dias para a nota levar o IBS e a CBS', dados: { assunto: 'marco', prazo: '2027-03-01' },
      detalhe:
        'O que ainda falta:\n\n• NCM em todos os produtos: 1 produto sem NCM\n• Nota de teste com os impostos novos: ainda não foi feita nesta loja\n\n' +
        'Cada item, com o caminho de quem resolve, está em Financeiro › Notas fiscais › Conferência.',
    });
    for (const dia of ['2027-01-05', '2027-01-10']) expect(v.passar(as(dia))).toEqual([]);
    expect(v.passar(as('2027-01-11', '08:00'))).toEqual([]);
    expect(v.abertos()).toHaveLength(1);
    v.datas.marco = marco(49);
    expect(titulos(v.passar(as('2027-01-11')))).toEqual(['Faltam 49 dias para a nota levar o IBS e a CBS']);
    expect(v.abertos()).toHaveLength(1);
    // Tudo pronto: fecha.
    v.datas.marco = marco(48, [{ nome: 'Loja Centro', itens: itens.filter((i) => i.situacao === 'pronto') }]);
    v.passar(as('2027-01-12'));
    expect(v.abertos()).toEqual([]);

    const doMes = comData(retrato([], { ajustes: { ...DE_FABRICA, lembrarMarco: 'mes' } }), { marco: marco(56) });
    expect(doMes.passar(as('2027-01-04')).map((s) => s.chave)).toEqual(['marco:2027-01']);
    expect(doMes.passar(as('2027-01-25'))).toEqual([]);
    expect(doMes.passar(as('2027-02-01')).map((s) => s.chave)).toEqual(['marco:2027-02']);
  });

  it('com mais de uma loja, uma linha por loja; no dia 1º de março, a frase muda e o prazo sai', () => {
    const lojas = [{ nome: 'Loja Centro', itens }, { nome: 'Loja Norte', itens: itens.slice(1, 2) }, { nome: 'Loja Sul', itens: itens.slice(0, 1) }];
    const [aviso] = comData(retrato([]), { marco: marco(1, lojas) }).passar(as('2027-02-28'));
    expect(aviso.titulo).toBe('Falta 1 dia para a nota levar o IBS e a CBS');
    expect(aviso.detalhe).toContain('• Loja Centro: NCM em todos os produtos e nota de teste com os impostos novos\n• Loja Sul: NCM em todos os produtos\n');
    const [noDia] = comData(retrato([]), { marco: marco(0) }).passar(as('2027-03-01'));
    expect(noDia.titulo).toBe('A nota do Simples já leva o IBS e a CBS, e ainda falta algo');
    expect(noDia.dados).not.toHaveProperty('prazo');
  });

  const bebida = { aplica: true as const, conta: 'É uma conta aproximada; o contador confirma.', periodo: { texto: 'de 01 a 21/12' }, perdem: { vendaCentavos: 1522050, impostoCentavos: 21540 } };
  it('a bebida em janeiro: um aviso de 22/12 a 15/01, com a venda e o imposto da tela; mandada ao contador, fecha', () => {
    const v = comData(retrato([]), { bebida });
    expect(v.passar(as('2026-12-21'))).toEqual([]);
    const [aviso] = v.passar(as('2026-12-22'));
    expect(aviso).toMatchObject({
      tipo: 'fiscal_datas', chave: 'bebida:2027-01-01', titulo: 'Refrigerante, energético e cerveja perdem o desconto do PIS e da Cofins em 01/01',
      detalhe:
        'De 01 a 21/12, a venda dessas bebidas foi de R$ 15.220,50. Com a regra de janeiro, seriam R$ 215,40 a mais de imposto.\n\nÉ uma conta aproximada; o contador confirma.',
    });
    v.passar(as('2027-01-01'));
    expect(v.abertos()).toEqual(['Refrigerante, energético e cerveja perderam o desconto do PIS e da Cofins em 01/01']);
    const { tipo, chave } = marcaDoMandado('bebida');
    v.marca(tipo, chave, as('2027-01-02'));
    v.passar(as('2027-01-02', '09:01'));
    expect(v.abertos()).toEqual([]);
    expect(v.passar(as('2027-01-03'))).toEqual([]);

    const semVenda = { ...bebida, perdem: { vendaCentavos: 0, impostoCentavos: 0 } };
    for (const b of [semVenda, { aplica: false as const }]) expect(comData(retrato([]), { bebida: b }).passar(as('2026-12-22'))).toEqual([]);
    const semAliquota = { ...bebida, perdem: { ...bebida.perdem, impostoCentavos: null } };
    expect(comData(retrato([]), { bebida: semAliquota }).passar(as('2026-12-22'))[0].detalhe).not.toContain('de imposto');
  });

  const pronta = { situacao: 'pronta' as const, fora: { todas: { titulo: 'Por fora custaria R$ 3.479,92 a mais por mês' } } };
  it('a conta: em fevereiro e, na janela, no começo e no dia 20; mandada ao contador, só volta no dia 20', () => {
    const v = comData(retrato([]), { conta: pronta });
    expect(v.passar(as('2027-01-31'))).toEqual([]);
    const [emFevereiro] = v.passar(as('2027-02-01'));
    expect(emFevereiro).toMatchObject({ tipo: 'fiscal_datas', chave: 'conta:2027-02', titulo: 'A conta por dentro e por fora do Simples está pronta', dados: { pronta: true } });
    expect(emFevereiro.detalhe).toBe(
      'Por fora custaria R$ 3.479,92 a mais por mês, com crédito em todas as compras.\n\nA janela para escolher é de 01 a 31/03/2027 e vale de julho a dezembro de 2027. ' +
        'Quem escolhe é você, com o contador. Sem escolher, continua como está.',
    );
    expect(v.passar(as('2027-02-20'))).toEqual([]);
    const [abriu] = v.passar(as('2027-03-01'));
    expect(abriu).toMatchObject({ chave: 'janela:2027-03-01', titulo: 'Abriu a janela para pagar o IBS e a CBS por fora do Simples', dados: { marco: 'inicio', prazo: '2027-03-31' } });
    const { tipo, chave } = marcaDoMandado('conta');
    v.marca(tipo, chave, as('2027-03-02'));
    v.passar(as('2027-03-02', '09:01'));
    expect(v.abertos()).toEqual([]);
    expect(v.passar(as('2027-03-19'))).toEqual([]);
    expect(v.passar(as('2027-03-20', '08:00'))).toEqual([]);
    const [volto] = v.passar(as('2027-03-20'));
    expect(volto).toMatchObject({ titulo: 'A janela para pagar o IBS e a CBS por fora do Simples acaba em 31/03', dados: { marco: 'fim' } });
    v.marca(tipo, chave, as('2027-03-21'));
    v.passar(as('2027-03-21', '09:01'));
    expect(v.abertos()).toEqual([]);
  });

  it('sem um dado, a conta diz qual falta; sem venda ou fora do Simples, nada', () => {
    const falta = { situacao: 'falta_receita' as const, titulo: 'Falta a receita dos últimos 12 meses', texto: 'Informe em Financeiro › Configuração.' };
    const [aviso] = comData(retrato([]), { conta: falta }).passar(as('2027-02-01'));
    expect(aviso.titulo).toBe('A conta por dentro e por fora do Simples espera um dado');
    expect(aviso.detalhe).toContain('Falta um dado para a conta: falta a receita dos últimos 12 meses. Informe em Financeiro › Configuração.');
    for (const situacao of ['sem_venda', 'nao_se_aplica'] as const) expect(comData(retrato([]), { conta: { situacao, titulo: 'x', texto: 'y' } }).passar(as('2027-02-01'))).toEqual([]);
  });

  it('o que não deu para ler agora não fecha o aviso aberto', () => {
    const v = comData(retrato([]), { bebida, conta: pronta, marco: marco(56) });
    v.passar(as('2027-01-04'));
    const antes = structuredClone(v.vistos);
    expect(v.abertos()).toHaveLength(2);
    v.datas = { marco: 'falhou', bebida: 'falhou', conta: 'falhou' };
    expect(v.passar(as('2027-01-05'))).toEqual([]);
    expect(v.vistos).toEqual(antes);
    // O que a volta anotou por conta dela não é do aviso.
    expect(comoEsta(EMPRESA, { ...antes[0], dados: { ...antes[0].dados, marcoAnterior: 'x', cientes: ['y'], envioEm: 'z' } }).dados).toEqual(antes[0].dados);
  });
});

describe('os botões e a tela', () => {
  const aviso = (assunto: string, dados: Record<string, unknown> = {}, tipo = 'fiscal_trava') => ({ id: uuid(800), tipo, dados: { assunto, contador: true, ...dados } });
  const rotulos = (a: ReturnType<typeof aviso>, nivel = 'presidente') => botoesDoFiscal(a, nivel).map((b) => b.titulo);

  it('até três por aviso, cada um com até 20 letras; ao gerente, nenhum', () => {
    const casos: [ReturnType<typeof aviso>, string[]][] = [
      [aviso('trava', { produtoId: uuid(1), pronto: true }), ['Corrigir', 'Ver na tela', 'Agora não']],
      [aviso('trava', { produtoId: uuid(1), pronto: false }), ['Mandar ao contador', 'Ver na tela', 'Agora não']],
      [aviso('trava'), ['Mandar ao contador', 'Ver na tela', 'Agora não']],
      [aviso('trava', { contador: false }), ['Ver na tela', 'Agora não']],
      [aviso('gerente', { produtoId: uuid(1), pronto: true }), ['Corrigir', 'Ver na tela', 'Agora não']],
      [aviso('combina', { produtoId: uuid(1), pronto: true }, 'fiscal_contador'), ['Mandar ao contador', 'Ver na tela', 'Agora não']],
      [aviso('combina', { produtoId: uuid(1), pronto: true, contador: false }, 'fiscal_contador'), ['Corrigir', 'Ver na tela', 'Agora não']],
      [aviso('confirmou', {}, 'fiscal_contador'), ['Ver na tela', 'Agora não']],
      [aviso('resposta', {}, 'fiscal_contador'), ['Lembrar o contador', 'Ver na tela', 'Agora não']],
      [aviso('marco', {}, 'fiscal_datas'), ['Ver na tela', 'Agora não']],
      [aviso('bebida', {}, 'fiscal_datas'), ['Ver a lista', 'Mandar a pergunta', 'Agora não']],
      [aviso('conta', { pronta: true }, 'fiscal_datas'), ['Mandar ao contador', 'Ver na tela', 'Agora não']],
      [aviso('conta', { pronta: false }, 'fiscal_datas'), ['Ver na tela', 'Agora não']],
      [aviso('janela', { pronta: true }, 'fiscal_datas'), ['Mandar ao contador', 'Ver na tela', 'Agora não']],
    ];
    for (const [a, esperado] of casos) {
      expect(rotulos(a)).toEqual(esperado);
      expect(rotulos(a, 'gerente')).toEqual([]);
      for (const b of botoesDoFiscal(a, 'presidente')) {
        expect(b.titulo.length).toBeLessThanOrEqual(20);
        expect(lerBotaoDoFiscal(b.id)?.alvo).toBe(uuid(800));
      }
    }
    for (const id of ['fisc:corrigir:1', `fisc:apagar:${uuid(1)}`, `outro:ver:${uuid(1)}`, `fisc:ver:${uuid(1)}:x`]) expect(lerBotaoDoFiscal(id)).toBeNull();
  });

  it('só o presidente recebe os três avisos; os outros tipos seguem a régua deles', () => {
    for (const tipo of TIPOS_DO_FISCAL) expect([fiscalPodeIrA({ tipo }, 'presidente'), fiscalPodeIrA({ tipo }, 'gerente')]).toEqual([true, false]);
    expect(fiscalPodeIrA({ tipo: 'impressora' }, 'gerente')).toBe(true);
  });

  it('a tela de cada assunto, o prazo e o que acontece sem resposta', () => {
    expect(rotaDoFiscal({ assunto: 'trava', produtoId: uuid(1) })).toBe(`/notas?aba=conferencia&produto=${uuid(1)}`);
    for (const assunto of ['combina', 'confirmou', 'marco', 'bebida']) expect(rotaDoFiscal({ assunto })).toBe('/notas?aba=conferencia');
    for (const assunto of ['conta', 'janela']) expect(rotaDoFiscal({ assunto })).toBe('/notas?aba=conta');
    expect(prazoDoFiscal({ tipo: 'fiscal_datas', dados: { prazo: '2027-03-31' } })).toBe('2027-03-31');
    expect(prazoDoFiscal({ tipo: 'conta_vence', dados: { prazo: '2027-03-31' } })).toBeNull();
    for (const assunto of ['trava', 'gerente', 'combina', 'confirmou', 'resposta', 'bebida', 'conta', 'janela']) expect(semRespostaNoFiscal({ assunto })).toBeTruthy();
    expect(semRespostaNoFiscal({ assunto: 'marco' })).toBeNull();
    expect(soDaConversaNoFiscal(`fisc:depois:${uuid(1)}`)).toBe(true);
    expect(soDaConversaNoFiscal(`fisc:corrigir:${uuid(1)}`)).toBe(false);
  });

  it('"Agora não" diz quando volta; na janela, junto do lembrete do dia 20', () => {
    const volta = (assunto: string, hoje = HOJE) => fraseDaVolta(quandoVoltar(assunto, hoje), hoje);
    expect(volta('trava')).toBe('Certo. Volto a falar disso amanhã, às 08:30, se ainda estiver assim.');
    expect(volta('bebida')).toBe('Certo. Volto a falar disso na sexta, 25/12, às 08:30, se ainda estiver assim.');
    expect(volta('combina')).toContain('na terça, 29/12');
    expect(quandoVoltar('janela', '2027-03-02')).toEqual({ dia: '2027-03-20', hhmm: '09:30' });
    expect(quandoVoltar('janela', '2027-03-21')).toEqual({ dia: '2027-03-26', hhmm: '08:30' });
  });

  it('pela conexão por QR Code o aviso vai sem botão, com o lugar de responder', () => {
    const m = { texto: 'Aviso.', botoes: [{ id: 'x' }] };
    expect(fiscalPelaConexao({ tipo: 'fiscal_trava' }, m, true)).toEqual({ texto: 'Aviso.\n\nPara responder, abra Mister › Para você, no Regem.', botoes: [] });
    expect(fiscalPelaConexao({ tipo: 'fiscal_trava' }, m, false)).toBe(m);
    expect(fiscalPelaConexao({ tipo: 'impressora' }, m, true)).toBe(m);
  });

  it('as linhas que não cabem viram uma contagem', () => {
    expect(linhasQueCabem(['• um', '• dois'], 200)).toBe('• um\n• dois');
    expect(linhasQueCabem(Array.from({ length: 50 }, (_, i) => `• produto ${i}`), 60)).toMatch(/^• produto 0\n[\s\S]*\n• e mais 4\d$/);
  });
});

describe('a loja do protótipo inteira', () => {
  it('no dia seguinte à resposta: o que trava, o que não combina e o confirmado, cada um no seu aviso', () => {
    const v = volta(retrato(daLojaDoPrototipo()));
    expect(titulos(v.passar(as('2026-12-23')))).toEqual(['A nota não sai com 4 produtos', '4 produtos têm um código que não combina', 'Rita confirmou 6 produtos: falta corrigir']);
  });

  it('o que foi ao contador entra na lista que espera, com o nome dos produtos', () => {
    const naLista = depoisDe('xburger', { acao: 'enviado', dia: '2026-12-18', loteId: uuid(901) });
    expect(retrato([naLista]).esperando).toEqual([{ id: uuid(901), dia: '2026-12-18', faltam: ['X-burger da casa'] }]);
  });
});
