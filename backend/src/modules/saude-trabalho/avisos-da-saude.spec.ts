import { somarDias } from '../../common/data';
import { avisosDaSaude, marcaDe, type AvisoDaSaude, type Rescisao } from './avisos-da-saude';
import { doDesenho, EQUIPE_DO_DESENHO, exame, feitoEm, HOJE_DO_DESENHO as HOJE, lida, peca, saiuDaEquipe, treino, V_DO_DESENHO, type PessoaDoDesenho, type Resto } from './equipe-do-desenho.teste-spec';
import { AJUSTES_DE_FABRICA, type AjustesDaSaude } from './regras-da-saude';
import type { MarcacaoLida, PessoaLida, QuemSaiu } from './saude-trabalho.leitura';
import { DIZ_QUEM_ESTA_APTO, falaDeSaude } from './so-datas';

// O AVISO, sem banco: o que sai de cada pessoa do desenho, em cada dia, e o que nunca está escrito nele. Quem manda, quando e a quem é com a
// volta dos avisos do Mister: a prova dela é a `avisos-pg.teste-spec.ts`.

const LIGADO: AjustesDaSaude = { ...AJUSTES_DE_FABRICA, lembrar: true };
interface Mais {
  ajustes?: Partial<AjustesDaSaude>;
  sairam?: QuemSaiu[];
  rescisao?: Rescisao | null;
}
const avisos = (pessoas: PessoaLida[], x: Mais = {}): AvisoDaSaude[] => avisosDaSaude({ ajustes: { ...LIGADO, ...x.ajustes }, pessoas, sairam: x.sairam ?? [] }, x.rescisao ?? null);
/** Uma pessoa do desenho num dia qualquer, com o que muda nela. */
const em = (hoje: string, id: string, muda: Partial<PessoaDoDesenho> = {}, resto: Resto = {}): PessoaLida => lida({ ...doDesenho(id), ...muda }, resto, { ...V_DO_DESENHO, hoje });
const oDe = (hoje: string, id: string, muda: Partial<PessoaDoDesenho> = {}, resto: Resto = {}): AvisoDaSaude => {
  const todos = avisos([em(hoje, id, muda, resto)]);
  expect(todos).toHaveLength(1);
  return todos[0];
};
/** O que se lê: o título sem a loja, e o texto embaixo dele. */
const lido = (a: AvisoDaSaude): [string, ...string[]] => [a.titulo.replace(/^.* · /, ''), ...a.detalhe.split('\n\n')];

const AQUI = 'em Pessoas › Saúde e segurança.';
const MARQUE = `Marque na clínica, ou anote o dia se já foi feito, ${AQUI}`;
const NAO_PONHA = 'Sem o exame, não ponha na escala.';

describe('a marca de cada ajuste', () => {
  it('é a menor que já chegou; antes da primeira não há aviso, e o que passou da data fica na última', () => {
    const marcas = (avisar: AjustesDaSaude['avisar'], dias: number[]): Array<number | null> => dias.map((n) => marcaDe(somarDias(HOJE, n), HOJE, avisar));
    expect(marcas('45_15_3', [46, 45, 16, 15, 4, 3, 0, -200])).toEqual([null, 45, 45, 15, 15, 3, 3, 3]);
    expect(marcas('30_7', [31, 30, 8, 7, -1])).toEqual([null, 30, 30, 7, 7]);
    expect(marcas('15', [16, 15, 1, -1])).toEqual([null, 15, 15, 15]);
  });
});

describe('o que sai da equipe do desenho', () => {
  const equipe = EQUIPE_DO_DESENHO.map((p) => lida(p));

  it('um por pessoa e por data, do mais urgente ao menos, com as peças para trocar no fim', () => {
    expect(avisos(equipe).map((a) => [a.titulo, ...a.detalhe.split('\n\n'), a.marco])).toEqual([
      ['Loja Norte · Caíque: o exame é antes de quinta, 25/02', `Faltam 2 dias. ${NAO_PONHA}`, MARQUE, '3'],
      ['Loja Norte · Igor: o exame é antes de segunda, 01/03', `Faltam 6 dias. ${NAO_PONHA}`, MARQUE, '15'],
      ['Loja Centro · Nilo: o exame vence na quarta, 10/03', 'Faltam 15 dias.', MARQUE, '15'],
      ['Loja Centro · Dora: o exame vence na quarta, 10/03', 'Faltam 15 dias.', MARQUE, '15'],
      ['Loja Centro · Rafael: o treino do moedor vence na quinta, 18/03', 'Faltam 23 dias.', `Quando refizer o treino, anote ${AQUI}`, '45'],
      ['Loja Centro · Ana: falta trocar luva de aço, desde sábado, 20/02', `Quando entregar a peça nova, anote ${AQUI}`, 'trocar'],
    ]);
  });

  it('desligado, nada sai; com menos dias de aviso, saem menos', () => {
    expect(avisos(equipe, { ajustes: { lembrar: false } })).toEqual([]);
    const de = (avisar: AjustesDaSaude['avisar']): string[] => avisos(equipe, { ajustes: { avisar } }).map((a) => `${a.pessoa} ${a.marco}`);
    expect(de('30_7')).toEqual(['caique 7', 'igor 7', 'nilo 30', 'dora 30', 'rafael 30', 'ana trocar']);
    expect(de('15')).toEqual(['caique 15', 'igor 15', 'nilo 15', 'dora 15', 'ana trocar']);
  });
});

describe('as datas, dia a dia', () => {
  it('o exame de rotina: faltam, amanhã, hoje e já venceu', () => {
    const nilo = (hoje: string): string[] => lido(oDe(hoje, 'nilo'));
    expect(nilo('2027-03-08')).toEqual(['Nilo: o exame vence na quarta, 10/03', 'Faltam 2 dias.', MARQUE]);
    expect(nilo('2027-03-09')).toEqual(['Nilo: o exame vence amanhã, quarta, 10/03', MARQUE]);
    expect(nilo('2027-03-10')).toEqual(['Nilo: o exame vence hoje', MARQUE]);
    expect(nilo('2027-03-11')).toEqual(['Nilo: o exame venceu na quarta, 10/03', 'Já faz 1 dia.', MARQUE]);
    expect(nilo('2027-03-13')).toEqual(['Nilo: o exame venceu na quarta, 10/03', 'Já faz 3 dias.', MARQUE]);
  });

  it('o exame que é antes: a escala só enquanto dá tempo', () => {
    const caique = (hoje: string): string[] => lido(oDe(hoje, 'caique'));
    expect(caique('2027-02-24')).toEqual(['Caíque: o exame é antes de amanhã, quinta, 25/02', NAO_PONHA, MARQUE]);
    expect(caique('2027-02-25')).toEqual(['Caíque: o exame é hoje, antes de começar', NAO_PONHA, MARQUE]);
    expect(caique('2027-02-28')).toEqual(['Caíque: falta o exame, que era antes de quinta, 25/02', 'Já faz 3 dias.', MARQUE]);
  });

  it('o que vence no mesmo dia sai junto; em dias diferentes, um aviso para cada', () => {
    const maquinas = (dia: string) => [treino('serra_fita', dia), treino('extintor', '2026-06-10'), treino('moedor', dia)];
    expect(lido(oDe(HOJE, 'nilo', { treinos: maquinas('2026-03-10').slice(1) }))[0]).toBe('Nilo: o exame e o treino do moedor vencem na quarta, 10/03');
    expect(lido(oDe(HOJE, 'nilo', { treinos: maquinas('2026-03-10') }))).toEqual(['Nilo: o exame e os treinos do moedor e da serra fita vencem na quarta, 10/03', 'Faltam 15 dias.', MARQUE]);
    expect(lido(oDe('2027-03-19', 'rafael', { treinos: maquinas('2026-03-18') }))).toEqual([
      'Rafael: os treinos do moedor e da serra fita venceram na quinta, 18/03', 'Já faz 1 dia.', `Quando refizer os treinos, anote ${AQUI}`,
    ]);
    expect(lido(oDe(HOJE, 'caique', { treinos: maquinas('2026-02-25') }))[1]).toBe(`Faltam 2 dias. ${NAO_PONHA} Na mesma data vencem os treinos do moedor e da serra fita.`);
    expect(lido(oDe('2027-02-26', 'caique', { treinos: maquinas('2026-02-25').slice(1) }))[1]).toBe('Já faz 1 dia. Na mesma data venceu o treino do moedor.');
    expect(avisos([em(HOJE, 'nilo', { treinos: maquinas('2026-03-12') })]).map((a) => a.dia)).toEqual(['2027-03-10', '2027-03-12']);
    // Sem prazo para refazer o treino, ele não avisa.
    expect(avisos([em(HOJE, 'rafael')], { ajustes: { maquinas: 'quando_mudar' } })).toEqual([]);
  });

  it('o que não tem data não avisa: quem já mudou de função, o que o papel diz e quem ninguém anotou', () => {
    expect(avisos([em(HOJE, 'nilo', { exames: [exame('2026-03-10', { grupo: 'salao' })] })])).toEqual([]);
    expect(avisos([em(HOJE, 'nilo', { exames: [exame('2026-03-10', { grupo: 'moto', pode: false })] })])).toEqual([]);
    expect(avisos([em(HOJE, 'nilo', { exames: [] }), em(HOJE, 'luana'), em(HOJE, 'nilo', { grupo: null })])).toEqual([]);
  });

  it('depois do último dia de trabalho, nada vence para ela', () => {
    expect(avisos([em(HOJE, 'nilo', {}, { sai: '2027-03-09' })])).toEqual([]);
    expect(oDe(HOJE, 'nilo', {}, { sai: '2027-03-10' }).dia).toBe('2027-03-10');
  });
});

describe('a peça para trocar', () => {
  const luva = (desde: string) => peca('Luva de aço', '2026-10-28', true, { motivo: 'furou', desde });

  it('avisa a partir do dia seguinte, e as do mesmo dia saem juntas', () => {
    expect(avisos([em('2027-02-20', 'ana')])).toEqual([]);
    expect(oDe('2027-02-21', 'ana').marco).toBe('trocar');
    const avental = peca('Avental', '2026-03-02', true, { motivo: 'rasgou', desde: '2027-02-20' });
    expect(lido(oDe(HOJE, 'ana', { pecas: [luva('2027-02-20'), avental] }))).toEqual(['Ana: falta trocar luva de aço e avental, desde sábado, 20/02', `Quando entregar as peças novas, anote ${AQUI}`]);
    expect(avisos([em(HOJE, 'ana', { pecas: [luva('2027-02-22'), avental] })]).map((a) => a.chave)).toEqual(['ana:centro:trocar:2027-02-20', 'ana:centro:trocar:2027-02-22']);
  });
});

describe('o horário já pedido à clínica', () => {
  const pedido = (paraODia: string, qual: MarcacaoLida['exame'] = 'rotina'): Resto => ({ marcacao: { numero: 12, exame: qual, paraODia, clinica: 'Clínica do Exemplo', em: new Date('2027-02-22T15:00:00Z') } });
  const espera = (a: AvisoDaSaude): [boolean, string] => [a.esperaAClinica, lido(a).pop()!];

  it('em tempo, não há o que lembrar; o dia passou, pergunta se foi feito', () => {
    expect(espera(oDe(HOJE, 'nilo', {}, pedido('2027-03-01')))).toEqual([true, `O horário foi pedido à clínica para segunda, 01/03. Depois do exame, anote o dia ${AQUI}`]);
    expect(espera(oDe('2027-03-01', 'nilo', {}, pedido('2027-03-01')))[0]).toBe(true);
    expect(espera(oDe('2027-03-02', 'nilo', {}, pedido('2027-03-01')))).toEqual([false, `O horário pedido à clínica era para segunda, 01/03. Se o exame já foi feito, anote o dia ${AQUI}`]);
    expect(espera(oDe(HOJE, 'caique', {}, pedido('2027-02-25', 'volta')))[0]).toBe(true);
  });

  it('pedido para depois da data não acalma, a não ser o de rotina que já venceu', () => {
    expect(espera(oDe(HOJE, 'nilo', {}, pedido('2027-03-15')))).toEqual([false, `O horário foi pedido à clínica para segunda, 15/03. Depois do exame, anote o dia ${AQUI}`]);
    expect(espera(oDe('2027-03-12', 'nilo', {}, pedido('2027-03-15')))[0]).toBe(true);
    expect(espera(oDe('2027-02-26', 'caique', {}, pedido('2027-03-01', 'volta')))[0]).toBe(false);
  });

  it('só o pedido do exame que ela precisa agora; e o treino da mesma data continua a avisar', () => {
    expect(espera(oDe(HOJE, 'caique', {}, pedido('2027-02-24')))).toEqual([false, MARQUE]);
    expect(espera(oDe(HOJE, 'igor', {}, pedido('2027-02-26', 'mudanca')))[0]).toBe(true);
    expect(espera(oDe(HOJE, 'nilo', { treinos: [treino('moedor', '2026-03-10')] }, pedido('2027-03-01')))[0]).toBe(false);
    // O exame feito depois do pedido responde a ele.
    expect(avisos([em('2027-03-02', 'nilo', { exames: [exame('2027-03-01', { grupo: 'moto' })] }, pedido('2027-03-01'))])).toEqual([]);
  });
});

describe('o exame de quem saiu', () => {
  const deMaio = [feitoEm('2026-05-04')];
  const noDia = (hoje: string, saiuEm: string): QuemSaiu => ({ ...saiuDaEquipe(deMaio, saiuEm), loja: { ...saiuDaEquipe([]).loja, hoje } });
  const oDela = (s: QuemSaiu, x: Mais = {}): AvisoDaSaude => {
    const todos = avisos([], { ...x, sairam: [s] });
    expect(todos).toHaveLength(1);
    return todos[0];
  };

  it('até dez dias depois, sem dizer que a pessoa saiu', () => {
    const anote = `Quando for feito, anote o dia ${AQUI}`;
    expect(lido(oDela(noDia(HOJE, '2027-02-19')))).toEqual(['Otávio: o exame é até segunda, 01/03', 'Faltam 6 dias.', anote]);
    expect(lido(oDela(noDia('2027-02-28', '2027-02-19')))).toEqual(['Otávio: o exame é até amanhã, segunda, 01/03', anote]);
    expect(lido(oDela(noDia('2027-03-01', '2027-02-19')))).toEqual(['Otávio: o exame é até hoje', anote]);
    expect(lido(oDela(noDia('2027-03-04', '2027-02-19')))).toEqual(['Otávio: falta o exame, que era até segunda, 01/03', 'Já faz 3 dias.', anote]);
  });

  it('o exame recente dispensa, e o de saída anotado resolve', () => {
    expect(avisos([], { sairam: [saiuDaEquipe([feitoEm('2027-01-10')]), saiuDaEquipe([...deMaio, feitoEm('2027-02-22', 'saida')])] })).toEqual([]);
  });

  it('com os prazos das pessoas, se anota na rescisão; se a gerência não a vê, vai só ao presidente', () => {
    const s = saiuDaEquipe(deMaio);
    expect(oDela(s).soPresidente).toBe(false);
    const comRescisao = oDela(s, { rescisao: { gerenteVe: true } });
    expect([lido(comRescisao).pop(), comRescisao.soPresidente]).toEqual(['Quando for feito, anote na rescisão, em Pessoas › Prazos e sindicato.', false]);
    expect(oDela(s, { rescisao: { gerenteVe: false } }).soPresidente).toBe(true);
    expect(oDela(saiuDaEquipe(deMaio, '2027-02-19', { nivel: 'gerente' })).soPresidente).toBe(true);
  });
});

describe('a quem e de que loja', () => {
  it('a do próprio gerente vai só ao presidente', () => {
    expect([oDe(HOJE, 'nilo').soPresidente, oDe(HOJE, 'nilo', {}, { nivel: 'supervisao' }).soPresidente, oDe(HOJE, 'nilo', {}, { nivel: 'gerente' }).soPresidente]).toEqual([false, false, true]);
  });

  it('a chave é da pessoa, da loja do cadastro e da data: mudou uma delas, é outro aviso', () => {
    const nilo = oDe(HOJE, 'nilo');
    expect([nilo.chave, nilo.unidadeId]).toEqual(['nilo:centro:2027-03-10', 'centro']);
    expect(oDe('2027-03-08', 'nilo').chave).toBe(nilo.chave);
    expect(oDe(HOJE, 'nilo', {}, { lojaDoCadastro: 'norte' })).toMatchObject({ chave: 'nilo:norte:2027-03-10', unidadeId: 'norte' });
    // Sem loja no cadastro, todos os gerentes veem a pessoa, e o título não inventa uma.
    const semLoja = oDe(HOJE, 'nilo', {}, { lojaDoCadastro: null, loja: { ...em(HOJE, 'nilo').loja, id: null, nome: '' } });
    expect([semLoja.chave, semLoja.unidadeId, semLoja.titulo]).toEqual(['nilo:rede:2027-03-10', null, 'Nilo: o exame vence na quarta, 10/03']);
  });

  it('o título parte no primeiro " · ": o nome da loja e o da pessoa não trazem outro', () => {
    const { loja } = em(HOJE, 'nilo');
    expect(oDe(HOJE, 'nilo', { nome: 'Nilo · Silva' }, { loja: { ...loja, nome: 'Bar · Loja 2' } }).titulo).toBe('Bar - Loja 2 · Nilo - Silva: o exame vence na quarta, 10/03');
  });
});

describe('o que o aviso nunca diz', () => {
  it('nem o porquê do exame, nem a saúde de alguém, nem que alguém está apto, em dia nenhum', () => {
    const extras: Partial<PessoaDoDesenho> = { treinos: [treino('moedor', '2026-03-10'), treino('serra_fita', '2026-02-25'), treino('amaciador', '2026-02-25')] };
    const frases = new Set<string>();
    for (let n = -40; n <= 40; n++) {
      const hoje = somarDias(HOJE, n);
      const pessoas = EQUIPE_DO_DESENHO.flatMap((p) => [em(hoje, p.id), em(hoje, p.id, extras)]);
      const sairam = ['2027-02-01', '2027-02-19'].map((d) => ({ ...saiuDaEquipe([feitoEm('2026-05-04')], d), loja: { ...saiuDaEquipe([]).loja, hoje } }));
      for (const rescisao of [null, { gerenteVe: true }]) for (const a of avisos(pessoas, { sairam, rescisao })) frases.add(a.titulo).add(a.detalhe);
    }
    expect(frases.size).toBeGreaterThan(300);
    const lidas = [...frases];
    expect(lidas.filter((f) => /\b(?:volt|mud|sai|saiu|saíd|fora\b|afast|ausen|féria|licen|deslig|demiss|contrat|entrada|admiss)/iu.test(f))).toEqual([]);
    expect(lidas.filter((f) => falaDeSaude(f) || DIZ_QUEM_ESTA_APTO.test(f) || /[—–]/.test(f) || /undefined|null|NaN/.test(f))).toEqual([]);
    // O título vai no modelo do WhatsApp, em duas partes de até 120 letras, e quem manda põe o ponto.
    const titulos = lidas.filter((f) => f.includes(' · '));
    expect(titulos.filter((t) => /\.$/.test(t) || t.split(' · ').length !== 2 || t.split(' · ')[1].length > 120)).toEqual([]);
  });
});
