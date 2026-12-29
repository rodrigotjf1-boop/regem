import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AparelhoNovoDto, FeitoDto, lerPelaPorta, ServicoMudadoDto } from '../../manutencao/dto/manutencao.dto';
import type { TelaDoAparelho, TelaDosAparelhos, TelaDoServico } from '../../manutencao/manutencao-tela';
import { previaDoPrazo, textoQueNaoDa } from '../../manutencao/manutencao-textos';
import type { TelaDoConserto } from '../consertos/consertos.tela';
import { CasoNovoDto, PassoDto, QuedaRespondidaDto } from '../dto/manutencao-nuvem.dto';
import type { TelaDoCaso } from '../luz/caso.tela';
import { casoCom, comOEstadoEm, O_NUMERO, passo, PEDIDO, PROTOCOLO, relogio } from '../luz/caso.teste-spec';
import type { TelaDaLuz, TelaDoCasoNovo } from '../luz/luz.tela';
import { FORMA_DO_PASSO } from '../luz/passos.regras';
import { type AsFalas, compraDita, type Ditado, garantiaDita, lerDitado, codigoDito, O_QUE_A_FOTO_MOSTRA, TEXTOS_DO_DITADO_DA_MANUTENCAO as T } from './ditado-da-manutencao';
import type { Nomeado } from './na-conversa';
import {
  abrirCaso,
  abrirConserto,
  anotarFeito,
  anotarPasso,
  asFotos,
  cadastrarAparelho,
  type DaEtiqueta,
  type FotoDaConversa,
  fotosGuardadas,
  guardarFotos,
  mudarPrazo,
  responderQueda,
  type VouFazer,
} from './vou-fazer';

// O que o Mister vai fazer, antes do toque. As telas são as respostas que o servidor deu de verdade, as mesmas do roteiro (28/01/2027, na loja de teste).

const GRAVADAS: Record<string, unknown> = JSON.parse(readFileSync(join(__dirname, '../../../../../frontend/roteiros/manutencao-nuvem-respostas.json'), 'utf8'));
const de = <A>(nome: string): A => {
  if (!(nome in GRAVADAS)) throw new Error(`não há a resposta "${nome}"`);
  return structuredClone(GRAVADAS[nome]) as A;
};

const ID = '00000000-0000-4000-8000-00000000f001';
/** O R$ das telas leva o espaço que não quebra: aqui conta o texto. */
const comEspaco = (t: string): string => t.replace(/\u00a0/g, ' ');
const nomeado = (dito: string, id = 'x'): Nomeado => ({ id, dito, nomes: [dito] });
const dito = (campos: Record<string, unknown>): Ditado => lerDitado(campos);
/** Os valores que a pessoa disse, em centavos. */
const falas = (textos: string[], valores: number[] = []): AsFalas => ({ textos, disseOValor: (c) => valores.includes(c) });

function pronto(r: VouFazer | { erro: string }): VouFazer {
  if ('erro' in r) throw new Error(`não preparou: ${r.erro}`);
  return { ...r, linhas: r.linhas.map(comEspaco), depois: r.depois.map(comEspaco) };
}
const grava = <Q extends VouFazer['grava']['que']>(r: VouFazer | { erro: string }, que: Q): Extract<VouFazer['grava'], { que: Q }> => {
  const { grava: g } = pronto(r);
  if (g.que !== que) throw new Error(`grava ${g.que}`);
  return g as Extract<VouFazer['grava'], { que: Q }>;
};

// ───────────────────────────────────────────── o que foi ditado ───────────────────────────

describe('o que a IA repassa', () => {
  it('o vazio, o zero e o que não conhece são "não disse"', () => {
    const vazio = dito({ qual: '', dia: '', hora: '', quantoCustou: 0, prioridade: 'urgentíssima', garantiaMeses: 0, deixaramPapel: null, aLuz: '', passo: 'pagaram', tipo: 'geladeira' });
    expect(vazio).toEqual(dito({}));
    expect(lerDitado(null)).toEqual(vazio);
    expect(lerDitado([1])).toEqual(vazio);
    expect(vazio).toMatchObject({ qual: '', dia: '', hora: null, custou: null, prioridade: null, garantiaMeses: null, deixaramPapel: null, aLuz: null, passo: null, tipo: null, aoPresidente: false });
  });

  it.each([
    ['450', 45_000],
    [450, 45_000],
    ['1.450,00', 145_000],
    ['1450,5', 145_050],
    ['R$ 980', 98_000],
    ['980.00', 98_000],
    ['uns 900', 'invalido'],
    ['2.000.000', 'invalido'],
  ])('lê o valor %s', (v, centavos) => expect(dito({ quantoCustou: v }).custou).toBe(centavos));

  it('lê a hora, o sim e o não, e os meses', () => {
    expect(dito({ hora: '21h32', voltouAs: '9', guardaComida: 'sim', deixaramPapel: 'não', garantiaMeses: '12' })).toMatchObject({ hora: '21:32', voltouAs: '09:00', guardaComida: true, deixaramPapel: false, garantiaMeses: 12 });
    expect(dito({ hora: 'de noite', garantiaMeses: 240 })).toMatchObject({ hora: 'invalida', garantiaMeses: 'invalida' });
  });

  it('o protocolo, a data da compra e a garantia são os que a pessoa disse', () => {
    expect(codigoDito('2027.0127.4418', ['o protocolo e 2027 0127 4418'])).toBe(true);
    expect(codigoDito('2027.0127.4418', ['já liguei pra eles'])).toBe(false);
    expect(compraDita('2024-03-12', ['comprei em 12/03/2024'])).toBe(true);
    expect(compraDita('2024-03-12', ['foi em março de 24'])).toBe(true);
    expect(compraDita('2026-05-10', ['compramos ano passado, em maio'])).toBe(true);
    expect(compraDita('2024-03-12', ['nao tenho a nota'])).toBe(false);
    expect(garantiaDita(12, ['veio com um ano de garantia'])).toBe(true);
    expect(garantiaDita(24, ['24 meses'])).toBe(true);
    expect(garantiaDita(12, ['tem garantia'])).toBe(false);
  });
});

// ───────────────────────────────────────────── a agenda ───────────────────────────────────

describe('"já foi feito"', () => {
  const gordura = (): TelaDoServico => de('da agenda · servico · gordura');
  const duto = (): TelaDoServico => de('da agenda · servico · duto');
  const S = nomeado('Caixa de gordura: limpeza (Loja Centro)');
  const feito = (d: Record<string, unknown>, f: AsFalas | null = falas(['limparam a caixa de gordura hoje']), t = gordura()): VouFazer | { erro: string } => anotarFeito(S, t, dito(d), f, 'Ana Reis');

  it('sem dizer o dia, é hoje; quem fez é a empresa da última vez, e a próxima data vem da conta da tela', () => {
    const r = pronto(feito({ qual: 'caixa de gordura' }));
    expect(r.titulo).toBe('Anotar a manutenção como feita');
    expect(r.linhas).toEqual(['Caixa de gordura: limpeza (Loja Centro), em quinta, 28/01.', 'Quem fez: Esgoto Fácil.', 'A próxima fica para quarta, 28/04.']);
    expect(r.depois).toEqual(['A próxima fica para quarta, 28/04.']);
    const g = grava(feito({}), 'feito');
    expect(g.corpo).toEqual({ versao: gordura().versao, dia: '2027-01-28' });
    expect(() => lerPelaPorta(FeitoDto, { ...g.corpo, id: ID })).not.toThrow();
  });

  it('com o dia, quem fez e o valor que a pessoa disse', () => {
    const f = falas(['a Limpa Já veio ontem, 480 reais'], [48_000]);
    const r = pronto(feito({ dia: '2027-01-27', quemFez: 'Limpa Já', quantoCustou: '480' }, f));
    expect(r.linhas).toEqual(['Caixa de gordura: limpeza (Loja Centro), em quarta, 27/01.', 'Quem fez: Limpa Já.', 'Custou R$ 480,00.', 'A próxima fica para terça, 27/04.']);
    const { corpo } = grava(feito({ dia: '2027-01-27', quemFez: 'Limpa Já', quantoCustou: '480' }, f), 'feito');
    expect(corpo).toMatchObject({ dia: '2027-01-27', quemFez: 'Limpa Já', valorCentavos: 48_000 });
    expect(() => lerPelaPorta(FeitoDto, { ...corpo, id: ID })).not.toThrow();
  });

  it('o valor e o nome que ninguém disse não entram', () => {
    expect(feito({ quantoCustou: '450' })).toEqual({ erro: T.valorDeFora });
    expect(feito({ quemFez: 'Desentupidora Rio' })).toEqual({ erro: T.quemFezDeFora });
    expect(feito({ quantoCustou: 'uns 900' })).toEqual({ erro: T.valor });
    // O pedido que vai ao presidente já foi conferido quando a pessoa pediu.
    expect(pronto(feito({ quantoCustou: '450' }, null)).linhas).toContain('Custou R$ 450,00.');
  });

  it.each([
    ['eu', { quemFez: 'Ana Reis' }],
    ['a gente mesmo', { quemFez: 'A equipe da loja' }],
    ['nossa equipe', { quemFez: 'A equipe da loja' }],
    ['a esgoto facil', {}],
  ])('"%s" é quem fez', (quem, corpo) => {
    const g = grava(feito({ quemFez: quem }), 'feito').corpo;
    expect(g).toEqual({ versao: gordura().versao, dia: '2027-01-28', ...corpo });
  });

  it('o papel que se guarda em Vencimentos vai junto', () => {
    const r = pronto(feito({}, falas(['limparam o duto']), duto()));
    expect(r.linhas.at(-1)).toBe('O papel se guarda em Vencimentos. Sem ele, a agenda anda, mas o fiscal não tem o que ver.');
  });

  it('o dia que não existe, que não chegou, que já está anotado ou antigo demais é recusado antes de propor', () => {
    expect(feito({ dia: '2027-02-30' })).toEqual({ erro: T.dia });
    expect(feito({ dia: '2027-01-29' })).toEqual({ erro: T.diaQueNaoChegou });
    expect(feito({ dia: '2026-10-24' })).toMatchObject({ erro: expect.stringContaining('nos últimos 60 dias') });
    const t = gordura();
    t.antes = [{ ...t.antes[0], quando: 'Quinta, 28/01' }];
    expect(feito({}, undefined, t)).toEqual({ erro: 'Já está anotado que foi feito em quinta, 28/01. Não proponha de novo.' });
    t.antes = [{ ...t.antes[0], desfeita: 'Desfeita por Ana.' }];
    expect(pronto(feito({}, undefined, t)).grava.que).toBe('feito');
  });

  it('o serviço da equipe não tem valor, e o que saiu da agenda volta antes', () => {
    const t = gordura();
    t.feito = { ...t.feito, custa: false, quem: 'Ana Reis' };
    expect(feito({ quantoCustou: '450' }, falas([], [45_000]), t)).toEqual({ erro: T.valorDaEquipe });
    t.naAgenda = false;
    t.topo = { tom: 'info', titulo: 'Fora da agenda', texto: 'Não aparece na lista e ninguém é avisado. O que foi anotado continua guardado.' };
    expect(feito({}, undefined, t)).toEqual({ erro: 'Fora da agenda. Não aparece na lista e ninguém é avisado. O que foi anotado continua guardado. Primeiro ela volta para a agenda, em Tarefas › Manutenção.' });
  });
});

describe('o prazo que não está dando', () => {
  const S = nomeado('Caixa de gordura: limpeza (Loja Centro)');
  const comPrevia = (novo: boolean): TelaDoServico => {
    const t = de<TelaDoServico>('da agenda · servico · gordura');
    const previa = previaDoPrazo({ de: { n: 90, u: 'dia' }, para: { n: 60, u: 'dia' }, ultima: '2026-10-24', ultimoValor: 45_000, vez: ['limpeza', 'limpezas'], hoje: '2027-01-28' });
    t.naoDa = { titulo: 'O prazo não está dando', texto: textoQueNaoDa([74, 81], 'entupiu'), novo: novo ? { prazoN: 60, prazoUnidade: 'dia', botao: 'Mudar para 60 dias', previa } : null };
    return t;
  };

  it('mostra o de hoje, o que fica, a próxima e quanto a mais por ano', () => {
    const r = pronto(mudarPrazo(S, comPrevia(true), { semValores: false }));
    expect(r.linhas).toEqual([
      'Caixa de gordura: limpeza (Loja Centro).',
      'Nas duas últimas vezes, entupiu antes da hora: com 74 e com 81 dias.',
      'Hoje: a cada 90 dias, 4 limpezas por ano.',
      'Fica: a cada 60 dias, 6 limpezas por ano.',
      'A próxima: já passou: seria em quarta, 23/12/2026.',
      'A mais por ano: R$ 900,00 (pelo preço da última, R$ 450,00).',
    ]);
    const g = grava(mudarPrazo(S, comPrevia(true), { semValores: false }), 'prazo');
    expect(g.corpo).toEqual({ versao: comPrevia(true).versao, prazoN: 60, prazoUnidade: 'dia', origem: 'loja' });
    expect(() => lerPelaPorta(ServicoMudadoDto, g.corpo)).not.toThrow();
  });

  it('com o PIN da sessão vencido, o valor não aparece', () => {
    expect(pronto(mudarPrazo(S, comPrevia(true), { semValores: true })).linhas.join(' ')).not.toMatch(/R\$|A mais/);
  });

  it('sem sinal de prazo curto, ou na loja que pede só o aviso, não propõe nada', () => {
    expect(mudarPrazo(S, de('da agenda · servico · gordura'), { semValores: false })).toMatchObject({ erro: expect.stringMatching(/não há mudança a propor\. Outro prazo a pessoa muda em Tarefas › Manutenção/) });
    expect(mudarPrazo(S, comPrevia(false), { semValores: false })).toMatchObject({ erro: expect.stringMatching(/com 74 e com 81 dias\. Nesta loja, o Regem só avisa/) });
  });
});

// ───────────────────────────────────────────── o conserto ─────────────────────────────────

describe('o pedido de conserto', () => {
  const contou = falas(['a geladeira dos molhos nao ta gelando direito']);
  const ficha = (qual: 'molhos' | 'batata'): { ficha: TelaDoAparelho; consertos: TelaDoConserto; caso: TelaDoCaso | null } => ({
    ficha: de(`da agenda · aparelho · ${qual}`),
    consertos: de(`conserto · ${qual}`),
    caso: qual === 'batata' ? de('caso · vistoria hoje') : null,
  });
  const molhos = nomeado('Geladeira dos molhos (Loja Centro)');
  const batata = nomeado('Freezer da batata (Loja Centro)');

  it('leva o que a pessoa contou, a prioridade e o que a ficha já traz', () => {
    const r = abrirConserto(molhos, ficha('molhos'), dito({ contou: 'Não está gelando direito', prioridade: 'alta' }), contou);
    expect(pronto(r).linhas).toEqual(['Geladeira dos molhos (Loja Centro): não está gelando direito.', 'Prioridade: alta.']);
    const { pedido, antes } = grava(r, 'conserto');
    const { ficha: f } = ficha('molhos');
    expect(pedido).toEqual({ titulo: 'Geladeira dos molhos: não está gelando direito', descricao: f.conserto.pedido.descricao, equipamentoRef: f.nome, aparelhoId: f.id, prioridade: 'alta' });
    expect(antes).toBeNull();
  });

  it('na garantia, a mensagem diz para pedir a visita antes', () => {
    const x = ficha('molhos');
    x.consertos = de<TelaDoConserto>('conserto · molhos');
    x.consertos.garantia = { titulo: 'Está na garantia até 02/03/2027', texto: 'Peça a visita da assistência antes de pagar um conserto.' };
    expect(pronto(abrirConserto(molhos, x, dito({ contou: 'não está gelando' }), contou)).linhas).toContain('Está na garantia até 02/03/2027. Peça a visita da assistência antes de pagar um conserto.');
  });

  it('com o caso da luz esperando a vistoria, avisa e deixa seguir, e o caso guarda que foi antes', () => {
    const x = ficha('batata');
    const r = abrirConserto(batata, x, dito({ contou: 'não liga mais' }), falas(['o freezer nao liga mais, preciso consertar ja']));
    expect(pronto(r).linhas).toEqual([
      'Freezer da batata (Loja Centro): não liga mais.',
      'Prioridade: alta.',
      'A vistoria ainda não aconteceu. Se consertar antes de quinta, 28/01, guarde dois orçamentos, o laudo, a nota e as peças trocadas. Sem isso, eles podem dizer não.',
    ]);
    const g = grava(r, 'conserto');
    expect(g.antes).toEqual({ casoId: x.caso!.id, versao: x.caso!.versao });
    expect(g.pedido.descricao).toBe(x.caso!.conserto.pedido.descricao);
    expect(pronto(r).depois[0]).toMatch(/^Se consertar antes de quinta, 28\/01/);
  });

  it('um pedido já aberto, o aparelho fora de uso e o que ninguém contou são recusados', () => {
    const x = ficha('molhos');
    expect(abrirConserto(molhos, x, dito({}), contou)).toEqual({ erro: T.contou });
    expect(abrirConserto(molhos, x, dito({ contou: 'O compressor queimou' }), contou)).toEqual({ erro: T.contouDeFora });
    x.ficha.conserto.aberto = 'Já há um pedido aberto desde 27/01';
    expect(abrirConserto(molhos, x, dito({ contou: 'não está gelando' }), contou)).toEqual({ erro: 'Já há um pedido aberto desde 27/01. Está em Tarefas › Manutenção › Pedidos: diga isso, e não abra outro.' });
    x.ficha.emUso = false;
    expect(abrirConserto(molhos, x, dito({ contou: 'não está gelando' }), contou)).toMatchObject({ erro: expect.stringContaining('está fora de uso') });
  });
});

// ───────────────────────────────────────────── a queda de luz ───────────────────────────────

describe('a queda de luz', () => {
  const batata = nomeado('Freezer da batata');
  const disse = falas(['foi. o freezer da batata nao liga']);
  const novo = (): TelaDoCasoNovo => de('caso novo · freezer da batata');
  const semQueda = (): TelaDoCasoNovo => de('caso novo · sem queda nenhuma');
  const abre = (d: Record<string, unknown>, t = novo(), f: AsFalas | null = disse): VouFazer | { erro: string } => abrirCaso(batata, t, dito({ aLuz: 'um_parou', contou: 'não liga', ...d }), f);

  it('sem dizer a hora, é a queda que o servidor acabou de mostrar', () => {
    const r = pronto(abre({}));
    expect(r.linhas).toEqual([
      'Freezer da batata: não liga.',
      'A luz caiu terça, 26/01, das 21:32 às 21:51.',
      'Ele guarda comida: a distribuidora tem 1 dia útil para vir olhar, contado do pedido.',
      'Na ficha, ele fica como parado desde terça, 26/01.',
    ]);
    const g = grava(abre({}), 'caso');
    const t = novo();
    expect(g).toEqual({ que: 'caso', corpo: { aparelhoId: t.aparelho.id, quedaId: t.quedas[0].id, oQueHouve: 'não liga', guardaComida: true }, parada: { versao: t.aparelho.versao, dia: '2027-01-26' } });
  });

  it('a hora mais ou menos é a mesma queda; a que veio do vigia, sem linha própria, vai com as horas', () => {
    expect(grava(abre({ hora: '21h' }), 'caso').corpo).toHaveProperty('quedaId');
    expect(grava(abre({ dia: '2027-01-26' }), 'caso').corpo).toHaveProperty('quedaId');
    const t = novo();
    t.quedas = [{ ...t.quedas[0], id: null }];
    const { corpo } = grava(abre({}, t), 'caso');
    expect(corpo).toMatchObject({ caiuDia: '2027-01-26', caiuHora: '21:32', voltouDia: '2027-01-26', voltouHora: '21:51' });
    expect(corpo).not.toHaveProperty('quedaId');
  });

  it('a queda que o servidor não viu só entra com o dia e a hora; a volta de madrugada é do dia seguinte', () => {
    expect(abre({}, semQueda())).toEqual({ erro: T.qualQueda });
    expect(abre({ dia: '2027-01-25' })).toEqual({ erro: T.qualQueda });
    expect(abre({ hora: '15:00' })).toEqual({ erro: T.qualQueda });
    const r = abre({ dia: '2027-01-25', hora: '23h10', voltouAs: '1h', guardaComida: false }, semQueda());
    expect(pronto(r).linhas).toEqual([
      'Freezer da batata: não liga.',
      'A luz caiu segunda, 25/01, das 23:10 às 01:00 de terça, 26/01.',
      'Ele não guarda comida nem remédio: a distribuidora tem 10 dias para vir olhar, contados do pedido.',
      'Na ficha, ele fica como parado desde segunda, 25/01.',
    ]);
    const { corpo } = grava(r, 'caso');
    expect(corpo).toMatchObject({ caiuDia: '2027-01-25', caiuHora: '23:10', voltouDia: '2027-01-26', voltouHora: '01:00', guardaComida: false });
    expect(() => lerPelaPorta(CasoNovoDto, { ...corpo, id: ID, aparelhoId: ID })).not.toThrow();
    expect(grava(abre({ dia: '2027-01-25', hora: '23h10' }, semQueda()), 'caso').corpo).not.toHaveProperty('voltouDia');
  });

  it('duas quedas no mesmo dia pedem a hora', () => {
    const t = novo();
    t.quedas = [t.quedas[0], { ...t.quedas[0], id: 'outra', texto: 'Terça, 26/01, das 14:00 às 14:20', caiuHora: '14:00', voltouHora: '14:20' }];
    expect(abre({ dia: '2027-01-26' }, t)).toEqual({ erro: T.horaDaQueda });
    expect(grava(abre({ dia: '2027-01-26', hora: '14h' }, t), 'caso').corpo).toMatchObject({ quedaId: 'outra' });
  });

  it('o aparelho que já tem caso, o fora de uso, o que ninguém contou e a hora sem sentido são recusados', () => {
    expect(abre({}, de('caso novo · já tem caso'))).toMatchObject({ erro: expect.stringMatching(/^Já há um caso aberto deste aparelho, da queda de terça, 26\/01.*anotar_no_caso_da_luz\.$/) });
    const t = novo();
    t.aparelho.emUso = false;
    expect(abre({}, t)).toMatchObject({ erro: expect.stringContaining('está fora de uso') });
    expect(abre({ contou: 'o motor queimou' })).toEqual({ erro: T.contouDeFora });
    expect(abre({ hora: 'de noite' })).toEqual({ erro: T.hora });
    expect(abre({ dia: '2027-01-31' })).toEqual({ erro: T.diaQueNaoChegou });
  });

  it('"nada parou" e "não foi a luz" respondem à pergunta que está de pé, na loja dela', () => {
    const t = de<TelaDaLuz>('luz · com a pergunta');
    expect(responderQueda(t, 'nada_parou')).toEqual({ erro: T.loja });
    t.perguntas = [t.perguntas[0]];
    const r = pronto(responderQueda(t, 'nada_parou'));
    expect(r.linhas).toEqual(['Loja: Loja Centro.', 'O servidor da loja ficou sem sinal: terça, 26/01, das 21:32 às 21:51.', 'Nenhum aparelho parou.']);
    expect(r.lojaId).toBe(t.perguntas[0].lojaId);
    const g = grava(responderQueda(t, 'nao_foi_luz'), 'queda');
    expect(g).toEqual({ que: 'queda', quedaId: t.perguntas[0].id, corpo: { versao: 1, resposta: 'nao_foi_luz' } });
    expect(() => lerPelaPorta(QuedaRespondidaDto, g.corpo)).not.toThrow();
    expect(responderQueda(de('luz · nada'), 'nada_parou')).toEqual({ erro: T.semPergunta });
  });
});

describe('o que aconteceu no caso', () => {
  const C = nomeado('Freezer da batata');
  const anota = (hoje: string, passos: Parameters<typeof casoCom>[0], d: Record<string, unknown>, textos: string[] = []): VouFazer | { erro: string } => anotarPasso(C, comOEstadoEm(hoje, casoCom(passos)), dito(d), falas(textos));
  const corpoDe = (r: VouFazer | { erro: string }): Record<string, unknown> => {
    const { corpo } = grava(r, 'passo');
    expect(() => lerPelaPorta(PassoDto, { ...corpo, id: ID })).not.toThrow();
    return corpo as unknown as Record<string, unknown>;
  };

  it('o pedido, com a hora e o protocolo', () => {
    const r = anota('2027-01-27', [], { passo: 'pedido', hora: '9h50', protocolo: PROTOCOLO }, [`liguei 9:50, protocolo ${PROTOCOLO}`]);
    expect(pronto(r).linhas).toEqual(['Freezer da batata: pedido à distribuidora, em quarta, 27/01, às 09:50.', `Protocolo ${PROTOCOLO}.`]);
    expect(corpoDe(r)).toEqual({ versao: 1, tipo: 'pedido', dia: '2027-01-27', hora: '09:50', numero: PROTOCOLO });
  });

  it('só o protocolo, que veio depois', () => {
    const r = anota('2027-01-28', [PEDIDO], { passo: 'protocolo', protocolo: '2027 0127 4418' }, ['o protocolo e 2027 0127 4418']);
    expect(pronto(r).linhas).toEqual(['Freezer da batata: protocolo 2027 0127 4418, em quinta, 28/01.']);
    expect(corpoDe(r)).toEqual({ versao: 1, tipo: 'protocolo', dia: '2027-01-28', numero: '2027 0127 4418' });
    expect(anota('2027-01-28', [PEDIDO], { passo: 'protocolo' })).toEqual({ erro: T.protocolo });
    expect(anota('2027-01-28', [PEDIDO], { passo: 'protocolo', protocolo: '123' }, ['ja pedi'])).toEqual({ erro: T.protocoloDeFora });
  });

  it('vieram olhar, com ou sem o papel; ninguém veio', () => {
    expect(anota('2027-01-28', [PEDIDO, O_NUMERO], { passo: 'vieram' })).toEqual({ erro: T.papel });
    const com = anota('2027-01-28', [PEDIDO, O_NUMERO], { passo: 'vieram', deixaramPapel: true });
    expect(pronto(com).linhas).toEqual(['Freezer da batata: vieram olhar e deixaram o papel, em quinta, 28/01.']);
    expect(corpoDe(com)).toMatchObject({ tipo: 'vistoria', como: 'com_papel' });
    const ninguem = anota('2027-01-28', [PEDIDO, O_NUMERO], { passo: 'ninguem_veio' });
    expect(pronto(ninguem).linhas).toEqual(['Freezer da batata: ninguém veio, em quinta, 28/01.']);
    expect(corpoDe(ninguem)).toEqual({ versao: 1, tipo: 'ninguem_veio', dia: '2027-01-28' });
  });

  it('o que não cabe no caso agora volta com o motivo da tela, antes de propor', () => {
    expect(anota('2027-01-28', [], { passo: 'vieram', deixaramPapel: false })).toMatchObject({ erro: expect.stringContaining('Anote primeiro o dia do pedido à distribuidora') });
    expect(anota('2027-01-28', [PEDIDO], { passo: 'pedido' })).toMatchObject({ erro: expect.stringContaining('O pedido já está anotado') });
    expect(anota('2027-01-28', [PEDIDO], { passo: 'ninguem_veio', dia: '2027-01-26' })).toMatchObject({ erro: expect.stringContaining('antes do pedido') });
    expect(anota('2027-01-28', [PEDIDO, passo('vistoria', '2027-01-28', { como: 'com_papel' })], { passo: 'ninguem_veio' })).toMatchObject({ erro: expect.stringContaining('Já está anotado que vieram olhar') });
    expect(anota('2027-01-28', [PEDIDO], {})).toEqual({ erro: T.passo });
  });
});

// ───────────────────────────────────────────── as fotos ────────────────────────────────────

describe('as fotos que ela mandou', () => {
  const foto = (numero: number, hora: string, dia = '2027-01-28'): FotoDaConversa => ({ numero, midiaId: `70000${numero}`, sha256: String(numero % 10).repeat(64), em: relogio.instante(dia, hora) });
  const TRES = [foto(4, '10:41'), foto(5, '10:41'), foto(6, '10:42')];
  const C = nomeado('Freezer da batata');
  const guarda = (fotos: unknown, mandadas: FotoDaConversa[] = TRES, passos: Parameters<typeof casoCom>[0] = [], hoje = '2027-01-28'): VouFazer | { erro: string } =>
    guardarFotos(C, comOEstadoEm(hoje, casoCom(passos)), dito({ fotos }), mandadas);

  it('lê o número e o que cada uma mostra; umas com número e outras sem não dizem qual é qual', () => {
    expect(FORMA_DO_PASSO.foto.como).toEqual([...O_QUE_A_FOTO_MOSTRA]);
    expect(dito({ fotos: '1 etiqueta, 2 visor' }).fotos).toEqual([{ numero: 1, como: 'etiqueta' }, { numero: 2, como: 'visor' }]);
    expect(dito({ fotos: 'Foto 3: Comida; foto 4 - papel' }).fotos).toEqual([{ numero: 3, como: 'comida' }, { numero: 4, como: 'papel' }]);
    expect(dito({ fotos: 'etiqueta e visor' }).fotos).toEqual([{ numero: null, como: 'etiqueta' }, { numero: null, como: 'visor' }]);
    expect(dito({ fotos: ['1 etiqueta', '1 visor'] }).fotos).toEqual([{ numero: 1, como: 'etiqueta' }]);
    expect(dito({ fotos: '' }).fotos).toEqual([]);
    for (const v of ['1', 'as fotos', '1 selfie', '1 etiqueta, visor']) expect(dito({ fotos: v }).fotos).toBe('invalidas');
  });

  it('pelo número, ou as últimas, na ordem em que chegaram', () => {
    const numeros = (fotos: unknown, mandadas = TRES) => {
      const r = asFotos(dito({ fotos }).fotos, mandadas);
      return 'erro' in r ? r : r.map((x) => [x.foto.numero, x.como]);
    };
    expect(numeros('6 comida, 4 etiqueta')).toEqual([[6, 'comida'], [4, 'etiqueta']]);
    expect(numeros('etiqueta')).toEqual([[6, 'etiqueta']]);
    expect(numeros('etiqueta, visor')).toEqual([[5, 'etiqueta'], [6, 'visor']]);
    expect(numeros('')).toEqual({ erro: T.fotos });
    expect(numeros('as fotos')).toEqual({ erro: T.fotos });
    expect(numeros('etiqueta', [])).toEqual({ erro: T.semFoto });
    expect(numeros('1 etiqueta, 4 visor')).toEqual({ erro: 'Nem todas essas fotos existem. As desta pessoa, nas últimas 24 horas: 4, 5 e 6.' });
    expect(numeros('etiqueta, visor, comida, papel')).toMatchObject({ erro: expect.stringMatching(/^Nem todas/) });
    const muitas = Array.from({ length: 11 }, (_, i) => foto(i + 1, '10:41'));
    expect(numeros(muitas.map((f) => `${f.numero} outra`), muitas)).toEqual({ erro: T.fotosDemais });
    expect(numeros(muitas.slice(1).map((f) => `${f.numero} outra`), muitas)).toHaveLength(10);
  });

  it('entram no caso do aparelho, cada uma com o dia e a hora em que chegou', () => {
    const r = guarda('4 etiqueta, 5 visor, 6 outra');
    expect(pronto(r)).toMatchObject({
      alvo: 'fotos:caso',
      titulo: 'Guardar no caso da luz',
      linhas: ['Freezer da batata: 3 fotos.', 'A etiqueta: quinta, 28/01, às 10:41.', 'O visor: quinta, 28/01, às 10:41.', 'Outra foto: quinta, 28/01, às 10:42.'],
      depois: ['O pedido à distribuidora já está escrito, no caso.', 'Quem manda é uma pessoa da loja, pelo site ou pelo telefone deles. Eu guardo a cópia.'],
    });
    const { fotos } = grava(r, 'fotos');
    expect(fotos).toEqual(TRES.map((f, i) => ({ midiaId: f.midiaId, sha256: f.sha256, como: ['etiqueta', 'visor', 'outra'][i], dia: '2027-01-28' })));
    for (const { como, dia } of fotos) expect(() => lerPelaPorta(PassoDto, { id: ID, versao: 1, tipo: 'foto', dia, como, fotoRef: 'https://arquivos.exemplo/midia/x/foto.jpg' })).not.toThrow();
  });

  it('com o pedido já feito, não fala dele de novo; a foto de antes da queda não cabe', () => {
    expect(pronto(guarda('etiqueta', TRES, [PEDIDO, O_NUMERO])).depois).toEqual([]);
    // Chegou ontem, e o caso é visto hoje: cada foto fica com o dia dela.
    expect(pronto(guarda('etiqueta', [foto(1, '23:50', '2027-01-27')])).linhas).toEqual(['Freezer da batata: 1 foto.', 'A etiqueta: quarta, 27/01, às 23:50.']);
    expect(guarda('etiqueta', [foto(1, '20:00', '2027-01-25')])).toMatchObject({ erro: expect.stringContaining('antes') });
  });

  it('depois do toque: quantas ficaram, e quais mandar de novo', () => {
    expect([fotosGuardadas(1, []), fotosGuardadas(3, [])]).toEqual(['Foto guardada, com a hora.', '3 fotos guardadas, com a hora.']);
    expect(fotosGuardadas(2, ['visor'])).toBe('2 fotos guardadas, com a hora. Uma não ficou: o visor. Mande de novo.');
    expect(fotosGuardadas(1, ['visor', 'comida'])).toBe('Foto guardada, com a hora. 2 não ficaram: o visor e a comida. Mande de novo.');
  });
});

// ───────────────────────────────────────────── o cadastro ──────────────────────────────────

describe('cadastrar um aparelho', () => {
  const tela = (): TelaDosAparelhos => de('da agenda · aparelhos · hoje');
  const centro = (): { id: string; nome: string } => tela().lojas.find((l) => l.nome === 'Loja Centro')!;
  const ETIQUETA: DaEtiqueta = { foto: { midiaId: '700001', sha256: 'a'.repeat(64) }, marcaModelo: 'Calorato FC-90', serie: '7734012', btu: null };
  const cadastra = (d: Record<string, unknown>, textos: string[], etiqueta: DaEtiqueta | null = null, t = tela()): VouFazer | { erro: string } =>
    cadastrarAparelho(t, { loja: centro(), hoje: '2027-01-28', etiqueta }, dito({ qual: 'Estufa de pães', tipo: 'fogao', ...d }), falas(['etiqueta da estufa de paes', ...textos]));

  it('com a foto da etiqueta e sem a nota, a garantia fica "sem data"', () => {
    const r = cadastra({}, ['ta certo, nao tenho a nota'], ETIQUETA);
    expect(pronto(r).linhas).toEqual([
      'Estufa de pães (Loja Centro).',
      'Tipo: fogão, chapa ou forno.',
      'Marca e modelo: Calorato FC-90.',
      'Número de série: 7734012.',
      'Sem a data da compra: a garantia fica "sem data" até alguém achar a nota.',
    ]);
    const { corpo, etiqueta } = grava(r, 'aparelho');
    expect(corpo).toEqual({ lojaId: centro().id, nome: 'Estufa de pães', tipo: 'fogao', marcaModelo: 'Calorato FC-90', serie: '7734012' });
    expect(() => lerPelaPorta(AparelhoNovoDto, { ...corpo, id: ID, lojaId: ID })).not.toThrow();
    // A foto entra na ficha no toque: aqui vai só qual é.
    expect(etiqueta).toEqual(ETIQUETA.foto);
  });

  it('a foto que não deu para ler fica na ficha do mesmo jeito, e a mensagem diz', () => {
    const r = cadastra({}, [], { ...ETIQUETA, marcaModelo: null, serie: null });
    expect(pronto(r).linhas).toContain('Não deu para ler a marca e o modelo na foto. Ela fica na ficha, que se completa depois.');
    expect(grava(r, 'aparelho')).toEqual({ que: 'aparelho', corpo: { lojaId: centro().id, nome: 'Estufa de pães', tipo: 'fogao' }, etiqueta: ETIQUETA.foto });
    expect(grava(cadastra({}, []), 'aparelho').etiqueta).toBeNull();
  });

  it('sem a foto, só entra o que a pessoa escreveu; o que ela corrige vence o que a foto mostrou', () => {
    expect(pronto(cadastra({}, [])).linhas).toContain('Sem a marca e o modelo: a foto da etiqueta completa a ficha depois.');
    expect(cadastra({ marcaModelo: 'Brastemp X1' }, [])).toEqual({ erro: T.marcaDeFora });
    expect(cadastra({ serie: '999' }, [], ETIQUETA)).toEqual({ erro: T.marcaDeFora });
    expect(grava(cadastra({ marcaModelo: 'Calorato FC-90A' }, ['é calorato FC-90A'], ETIQUETA), 'aparelho').corpo).toMatchObject({ marcaModelo: 'Calorato FC-90A', serie: '7734012' });
    expect(grava(cadastra({ marcaModelo: 'CALORATO FC 90' }, [], ETIQUETA), 'aparelho').corpo).toMatchObject({ marcaModelo: 'Calorato FC-90' });
  });

  it('a compra e a garantia, só as ditas', () => {
    const r = cadastra({ compradoEm: '2026-03-12', garantiaMeses: 12 }, ['comprei em 12/03/2026 com 1 ano de garantia']);
    expect(pronto(r).linhas).toContain('Comprado em 12/03/2026, com 12 meses de garantia.');
    expect(grava(r, 'aparelho').corpo).toMatchObject({ compradoEm: '2026-03-12', garantiaMeses: 12 });
    expect(pronto(cadastra({ compradoEm: '2026-03-12' }, ['comprei em 12/03/2026'])).linhas).toContain('Comprado em 12/03/2026. Faltam os meses de garantia, que estão na nota ou no manual.');
    expect(cadastra({ compradoEm: '2026-03-12' }, ['nao tenho a nota'])).toEqual({ erro: T.compraDeFora });
    expect(cadastra({ garantiaMeses: 12 }, ['nao tenho a nota'])).toEqual({ erro: T.garantiaDeFora });
    expect(cadastra({ compradoEm: '2027-03-12' }, ['2027'])).toEqual({ erro: T.diaQueNaoChegou });
    expect(cadastra({ garantiaMeses: 300 }, ['300'])).toEqual({ erro: T.garantia });
  });

  it('a potência da etiqueta só entra no ar-condicionado, e a loja que mede a temperatura sabe antes', () => {
    const ar = { ...ETIQUETA, marcaModelo: 'Ventura 36', serie: null, btu: 36_000 };
    expect(pronto(cadastra({ tipo: 'ar' }, [], ar)).linhas).toContain('Potência: 36.000 BTU/h.');
    expect(grava(cadastra({ tipo: 'ar' }, [], ar), 'aparelho').corpo).toMatchObject({ btu: 36_000 });
    expect(grava(cadastra({ tipo: 'outro' }, [], ar), 'aparelho').corpo).not.toHaveProperty('btu');
    const t = tela();
    t.entraNasMedidas = [{ lojaId: centro().id, texto: 'A cozinha desta loja mede a temperatura: este aparelho entra nas medidas.' }];
    expect(pronto(cadastra({ tipo: 'frio' }, [], null, t)).linhas.at(-1)).toMatch(/^A cozinha desta loja mede a temperatura/);
    expect(pronto(cadastra({ tipo: 'fogao' }, [], null, t)).linhas.join(' ')).not.toMatch(/mede a temperatura/);
  });

  it('o nome que ninguém disse, o que já existe e o tipo que falta são perguntados', () => {
    expect(cadastra({ qual: '' }, [])).toEqual({ erro: T.nome });
    expect(cadastra({ qual: 'Câmara fria' }, [])).toEqual({ erro: T.nomeDeFora });
    expect(cadastra({ tipo: '' }, [])).toEqual({ erro: T.tipo });
    expect(cadastra({ qual: 'geladeira dos molhos', tipo: 'frio' }, ['geladeira dos molhos'])).toMatchObject({ erro: expect.stringMatching(/^Já existe "Geladeira dos molhos" nesta loja\./) });
  });
});
