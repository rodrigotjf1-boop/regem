import type { DiaEspecialDoHorario } from '../../common/horario-da-data';
import type { LeituraGuardada } from './leituras-guardadas';
import { oQueLer, type EstadoDaLoja } from './o-que-ler';

// O QUE VALE A PENA LER AGORA: a loja na hora de abrir, o cardápio uma vez por dia e depois de uma mudança, e nada com a loja fechada.

const DIA = '2031-03-11';
const as = (hhmm: string, dia = DIA): Date => new Date(`${dia}T${hhmm}:00-03:00`);
const iso = (hhmm: string, dia?: string): string => as(hhmm, dia).toISOString();
const SEMANA = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '11:00', fecha: '23:00', ativo: true }));
const lida = (em: string | null, falhouEm: string | null = null): LeituraGuardada => ({ lidoEm: em, dados: em ? {} : null, tentadoEm: falhouEm ?? em, falhou: !!falhouEm });

type Mude = Partial<Omit<EstadoDaLoja, 'leituras' | 'relogio' | 'ajuste' | 'ligados'>> & { leituras?: Record<string, LeituraGuardada>; relogio?: Partial<EstadoDaLoja['relogio']>; ajuste?: object; ligados?: object };
/** Uma loja em que tudo foi lido há pouco, às 12:00, e está certo. */
const loja = ({ leituras = {}, relogio = {}, ajuste = {}, ligados = {}, ...resto }: Mude = {}): EstadoDaLoja => {
  const l: Record<string, LeituraGuardada> = { 'ifood|loja': lida(iso('11:55')), '99food|loja': lida(iso('11:55')), 'ifood|horario': lida(iso('11:10')), 'regem|vendas': lida(iso('08:00')), ...leituras };
  return {
    ligados: { ifood: true, '99food': true, gogem: false, regemboard: false, da99SemLoja: false, ...ligados } as EstadoDaLoja['ligados'],
    ajuste: { lojaFechada: true, semEstoque: true, voltou: true, limitePreco: 0, horario: true, fotoVende: 30, ...ajuste },
    relogio: { semana: SEMANA, especiais: [], pausados: new Set(), pausaAcabou: {}, pausaAte: {}, ...relogio },
    leituras: { de: (app, fonte) => l[`${app}|${fonte}`] ?? lida(null) },
    cardapio: { ifood: { ligado: true, lidoEm: iso('11:08'), falhouEm: null }, '99food': { ligado: true, lidoEm: iso('11:08'), falhouEm: null } },
    mexeuEm: iso('10:00'),
    pendentes: [],
    ...resto,
  };
};
const NADA = { loja: [], cardapio: [], horario: false, vendas: false };

describe('o que ler em cada volta', () => {
  it('tudo certo e lido há pouco: nenhum aplicativo é chamado', () => expect(oQueLer(loja(), as('12:00'))).toEqual(NADA));

  it('a loja abriu às 11:00: antes das 11:05 não se lê, e às 11:05 os dois são lidos', () => {
    const ontem = { 'ifood|loja': lida(iso('22:50', '2031-03-10')), '99food|loja': lida(iso('22:50', '2031-03-10')) };
    expect(oQueLer(loja({ leituras: ontem }), as('11:04')).loja).toEqual([]);
    expect(oQueLer(loja({ leituras: ontem }), as('11:05')).loja).toEqual(['ifood', '99food']);
  });

  it('com a loja certa, de meia em meia hora; fechada, ou sem resposta, em toda volta', () => {
    expect(oQueLer(loja({ leituras: { 'ifood|loja': lida(iso('11:36')) } }), as('12:00')).loja).toEqual([]);
    expect(oQueLer(loja({ leituras: { 'ifood|loja': lida(iso('11:30')) } }), as('12:00')).loja).toEqual(['ifood']);
    expect(oQueLer(loja({ pendentes: [{ aplicativo: '99food', assunto: 'loja_fechada' }] }), as('12:00')).loja).toEqual(['99food']);
    expect(oQueLer(loja({ leituras: { '99food|loja': lida(iso('11:20'), iso('11:55')) } }), as('12:00')).loja).toEqual(['99food']);
  });

  it('com a pausa do Regem valendo, no fim do expediente, com o assunto desligado e com o aplicativo desligado, a loja não é lida', () => {
    const velha = { 'ifood|loja': lida(null), '99food|loja': lida(null) };
    expect(oQueLer(loja({ leituras: velha, relogio: { pausados: new Set(['ifood', '99food'] as const) } }), as('12:00')).loja).toEqual([]);
    expect(oQueLer(loja({ leituras: velha }), as('22:51')).loja).toEqual([]);
    expect(oQueLer(loja({ leituras: velha, ajuste: { lojaFechada: false } }), as('12:00')).loja).toEqual([]);
    expect(oQueLer(loja({ leituras: velha, ligados: { ifood: null, '99food': false } }), as('12:00')).loja).toEqual([]);
  });

  it('a pausa do Regem acabou: a leitura de antes disso não vale mais', () =>
    expect(oQueLer(loja({ relogio: { pausaAcabou: { ifood: iso('11:58') } } }), as('12:00')).loja).toEqual(['ifood']));

  it('no dia especial em que a loja não abre, o iFood é olhado na hora de sempre; na madrugada, não', () => {
    const especial: DiaEspecialDoHorario = { data: DIA, dataFim: null, nome: 'Aniversário', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'todos' };
    const e = loja({ relogio: { especiais: [especial] }, leituras: { 'ifood|loja': lida(iso('09:00')), '99food|loja': lida(null) } });
    expect(oQueLer(e, as('12:00')).loja).toEqual(['ifood']);
    expect(oQueLer(e, as('03:00')).loja).toEqual([]);
  });

  it('o cardápio: uma vez por dia, na primeira volta depois de abrir, dez minutos depois de mudar um produto e de hora em hora com algo errado', () => {
    const lido = (hhmm: string, dia?: string, falhouEm: string | null = null) => ({ ligado: true, lidoEm: iso(hhmm, dia), falhouEm });
    const so = (ifood: ReturnType<typeof lido>, mais: Mude = {}, agora = '15:00') => oQueLer(loja({ cardapio: { ifood, '99food': { ligado: false, lidoEm: null, falhouEm: null } }, leituras: { 'ifood|loja': lida(iso(agora)), '99food|loja': lida(iso(agora)) }, ...mais }), as(agora)).cardapio;
    expect(so(lido('11:08'))).toEqual([]);
    expect(so(lido('14:59', '2031-03-10'))).toEqual(['ifood']);
    expect(so(lido('10:20'))).toEqual(['ifood']);
    expect(so(lido('13:00'), { mexeuEm: iso('14:52') })).toEqual(['ifood']);
    expect(so(lido('14:20'), { mexeuEm: iso('14:52') })).toEqual([]);
    expect(so(lido('14:20'), { mexeuEm: iso('14:45') })).toEqual(['ifood']);
    expect(so(lido('13:55'), { pendentes: [{ aplicativo: 'ifood', assunto: 'preco' }] })).toEqual(['ifood']);
    expect(so(lido('14:10'), { pendentes: [{ aplicativo: 'ifood', assunto: 'preco' }] })).toEqual([]);
    // Acabou de falhar: espera meia hora, para não insistir com quem não responde.
    expect(so(lido('10:20', DIA, iso('14:40')))).toEqual([]);
    expect(so(lido('10:20', DIA, iso('14:29')))).toEqual(['ifood']);
  });

  it('com a loja fechada, o que está diferente no cardápio espera ela abrir', () => {
    const e = loja({ mexeuEm: iso('02:00'), cardapio: { ifood: { ligado: true, lidoEm: iso('22:00', '2031-03-10'), falhouEm: null }, '99food': { ligado: false, lidoEm: null, falhouEm: null } } });
    expect(oQueLer(e, as('04:00')).cardapio).toEqual([]);
  });

  it('o horário do iFood: uma vez por dia; de hora em hora com ele diferente ou sem resposta; e só com o horário da loja cadastrado', () => {
    const com = (l: LeituraGuardada, mais: Mude = {}) => oQueLer(loja({ leituras: { 'ifood|horario': l }, ...mais }), as('12:00')).horario;
    expect(com(lida(null))).toBe(true);
    expect(com(lida(iso('12:00', '2031-03-10')))).toBe(true);
    expect(com(lida(iso('10:30')), { pendentes: [{ aplicativo: 'ifood', assunto: 'horario' }] })).toBe(true);
    expect(com(lida(iso('10:30', '2031-03-10'), iso('11:30')))).toBe(false);
    expect(com(lida(iso('10:30', '2031-03-10'), iso('10:59')))).toBe(true);
    expect(com(lida(null), { relogio: { semana: [] } })).toBe(false);
    expect(com(lida(null), { ajuste: { horario: false } })).toBe(false);
  });

  it('as vendas se contam uma vez por dia', () => {
    expect(oQueLer(loja({ leituras: { 'regem|vendas': lida(iso('23:50', '2031-03-10')) } }), as('00:10')).vendas).toBe(true);
    expect(oQueLer(loja({ leituras: { 'regem|vendas': lida(iso('00:10')) } }), as('23:50')).vendas).toBe(false);
  });
});
