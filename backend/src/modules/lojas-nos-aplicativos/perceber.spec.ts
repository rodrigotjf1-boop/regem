import type { DiaEspecialDoHorario } from '../../common/horario-da-data';
import type { LeituraDoAplicativo } from '../cardapio/situacao-no-aplicativo';
import type { Achado, Guardado } from './achado';
import {
  aberturaAgora, chaveDoEnvio, perceberFeriado, perceberHorario, perceberLojaFechada, perceberNaTv, perceberNoCardapio, perceberPausaEsquecida, reconciliar,
  type Ajuste, type Envio, type ItemNoApp, type Percebido, type ProdutoNoRegem, type RelogioDaLoja,
} from './perceber';

// O que abre e o que fecha um achado. O fio de tudo: "não consegui ler" não abre nem fecha.

const HOJE = '2027-01-11'; // segunda-feira
const as = (hhmm: string, dia = HOJE): Date => new Date(`${dia}T${hhmm}:00-03:00`);
const iso = (hhmm: string, dia = HOJE): string => as(hhmm, dia).toISOString();
const AJUSTE: Ajuste = { lojaFechada: true, semEstoque: true, voltou: true, limitePreco: 0, horario: true, fotoVende: 30 };
const AGORA = as('11:10');

const produto = (id: string, p: Partial<ProdutoNoRegem> = {}): ProdutoNoRegem => ({
  id, nome: `Prato ${id}`, ativo: true, esgotado: false, estoqueMudouEm: null, foraDeVenda: false, canais: {}, marcado: { ifood: true, '99food': true }, mexidoEm: iso('08:00', '2027-01-04'), temFoto: false, vendeu: 0, ...p,
});
const item = (produtoId: string, i: Partial<ItemNoApp> = {}): ItemNoApp => ({ produtoId, chave: `c-${produtoId}`, pausado: false, noRegem: 3000, noApp: 3000, ignorado: false, semFoto: false, ...i });
const mapa = (...p: ProdutoNoRegem[]) => new Map(p.map((x) => [x.id, x]));
const noIfood = (p: ProdutoNoRegem, i: Partial<ItemNoApp> = {}, o: { lidoEm?: string; envio?: Envio; oQue?: 'pausa' | 'preco' | 'foto'; ajuste?: Partial<Ajuste> } = {}): Percebido =>
  perceberNoCardapio(
    'ifood', { lidoEm: o.lidoEm ?? iso('11:08'), itens: [item(p.id, i)], duvida: [] }, mapa(p), new Map(o.envio ? [[chaveDoEnvio('ifood', p.id, o.oQue ?? 'pausa'), o.envio]] : []), { ...AJUSTE, ...o.ajuste }, AGORA,
  );
const assuntos = (p: Percebido): string[] => p.achados.map((a) => `${a.assunto}:${a.situacao}`);
const cobre = (p: Percebido, assunto: Achado['assunto'], alvo: string, aplicativo: Achado['aplicativo'] = 'ifood'): boolean => p.cobre({ aplicativo, assunto, alvo });

describe('o cardápio do aplicativo', () => {
  const acabou = produto('pudim', { esgotado: true, estoqueMudouEm: iso('10:20'), mexidoEm: iso('10:20') });

  it('acabou e segue à venda: abre, com a hora em que acabou', () => {
    const p = noIfood(acabou);
    expect(p.achados).toEqual([{ aplicativo: 'ifood', assunto: 'sem_estoque', alvo: 'pudim', produtoId: 'pudim', situacao: 'aberto', visto: { nome: 'Prato pudim', porque: 'estoque', desde: iso('10:20') }, leituraEm: iso('11:08') }]);
  });

  it('a leitura de antes de acabar, ou com o envio a caminho, não diz nada: nem abre nem fecha', () => {
    for (const p of [
      noIfood(acabou, {}, { lidoEm: iso('10:15') }), noIfood(acabou, {}, { envio: { indo: true, em: iso('10:21') } }), noIfood(acabou, {}, { envio: { indo: false, em: iso('11:09') } }),
      perceberNoCardapio('ifood', null, mapa(acabou), new Map(), AJUSTE, AGORA),
    ]) {
      expect(p.achados).toEqual([]);
      expect(cobre(p, 'sem_estoque', 'pudim')).toBe(false);
    }
  });

  it('o aplicativo respondeu que pausou, depois da leitura: fecha sem ler de novo; a recusa dele, não', () => {
    const respondeu = noIfood(acabou, {}, { envio: { indo: false, em: iso('11:09'), foi: true } });
    expect(respondeu.achados).toEqual([]);
    expect(cobre(respondeu, 'sem_estoque', 'pudim')).toBe(true);
    // A resposta do preço não diz nada da pausa: a leitura segue valendo, e o achado abre.
    expect(assuntos(noIfood(acabou, {}, { envio: { indo: false, em: iso('11:09'), foi: true }, oQue: 'preco' }))).toEqual(['sem_estoque:aberto']);
    expect(cobre(noIfood(acabou, {}, { envio: { indo: false, em: iso('11:09'), foi: false } }), 'sem_estoque', 'pudim')).toBe(false);
    // O produto mudou depois da resposta: ela é do que valia antes.
    expect(cobre(noIfood({ ...acabou, mexidoEm: iso('11:09') }, {}, { envio: { indo: false, em: iso('11:08'), foi: true } }), 'sem_estoque', 'pudim')).toBe(false);
  });

  it('pausado lá, com o envio já entregue antes da leitura: fecha', () => {
    const p = noIfood(acabou, { pausado: true }, { envio: { indo: false, em: iso('10:22') } });
    expect(assuntos(p)).toEqual([]);
    expect(cobre(p, 'sem_estoque', 'pudim')).toBe(true);
  });

  it('voltou ao estoque e segue pausado; o pausado à mão no canal não é "voltou"', () => {
    const suco = produto('suco', { estoqueMudouEm: iso('10:05'), mexidoEm: iso('10:05') });
    expect(noIfood(suco, { pausado: true }).achados[0]).toMatchObject({ assunto: 'voltou', visto: { porque: 'estoque', desde: iso('10:05') } });
    expect(assuntos(noIfood({ ...suco, canais: { ifood: iso('09:00') } }, { pausado: true }))).toEqual([]);
    // Sem registro de estoque recente, não se inventa a hora em que voltou.
    expect(noIfood(produto('x'), { pausado: true }).achados[0]).toMatchObject({ assunto: 'voltou', visto: { porque: 'canal', desde: null } });
  });

  it('pausado à mão no Regem e à venda lá: pede a pausa de novo', () => {
    expect(noIfood(produto('x', { canais: { ifood: iso('09:00') } })).achados[0]).toMatchObject({ assunto: 'sem_estoque', visto: { porque: 'canal', desde: iso('09:00') } });
  });

  it('o tirado de venda no ar é o mais grave, e nunca vira "voltou"', () => {
    const tirado = produto('salada', { foraDeVenda: true, esgotado: true, estoqueMudouEm: iso('09:00') });
    expect(assuntos(noIfood(tirado))).toEqual(['fora_de_venda:aberto']);
    expect(assuntos(noIfood(tirado, { pausado: true }))).toEqual([]);
    // Ele aparece mesmo com o ajuste do estoque desligado: não é estoque.
    expect(assuntos(noIfood(tirado, {}, { ajuste: { semEstoque: false } }))).toEqual(['fora_de_venda:aberto']);
  });

  it('o preço pelo limite do ajuste, e o "de propósito" já marcado', () => {
    expect(noIfood(produto('file'), { noRegem: 4690, noApp: 4490 }).achados[0]).toMatchObject({ assunto: 'preco', situacao: 'aberto', visto: { noRegem: 4690, noApp: 4490, chave: 'c-file' } });
    expect(assuntos(noIfood(produto('file'), { noApp: 2801 }, { ajuste: { limitePreco: 200 } }))).toEqual([]);
    expect(assuntos(noIfood(produto('file'), { noApp: 2800 }, { ajuste: { limitePreco: 200 } }))).toEqual(['preco:aberto']);
    expect(assuntos(noIfood(produto('file'), { noApp: 2800, ignorado: true }))).toEqual(['preco:proposito']);
    expect(assuntos(noIfood(produto('file'), { noApp: null }))).toEqual([]);
  });

  it('a foto só de quem vende o bastante, e a leitura sem essa informação não conclui', () => {
    expect(assuntos(noIfood(produto('p', { vendeu: 30 }), { semFoto: true }))).toEqual(['foto:aberto']);
    const pouco = noIfood(produto('p', { vendeu: 29 }), { semFoto: true });
    expect([assuntos(pouco), cobre(pouco, 'foto', 'p')]).toEqual([[], false]);
    const semSaber = noIfood(produto('p', { vendeu: 99 }), { semFoto: null });
    expect([assuntos(semSaber), cobre(semSaber, 'foto', 'p')]).toEqual([[], false]);
    expect(cobre(noIfood(produto('p', { vendeu: 99 }), { semFoto: false }), 'foto', 'p')).toBe(true);
    expect(cobre(noIfood(produto('p', { vendeu: 99 }), { semFoto: true }, { ajuste: { fotoVende: null } }), 'foto', 'p')).toBe(true);
  });

  it('a foto que o aplicativo aceitou leva até um dia para aparecer: a leitura de antes disso não abre de novo', () => {
    const [p, foi] = [produto('p', { vendeu: 99 }), { indo: false, em: iso('11:08', '2027-01-10'), foi: true }];
    const cedo = noIfood(p, { semFoto: true }, { envio: { ...foi, em: iso('11:09', '2027-01-10') }, oQue: 'foto' });
    expect([assuntos(cedo), cobre(cedo, 'foto', 'p')]).toEqual([[], false]);
    expect(assuntos(noIfood(p, { semFoto: true }, { envio: foi, oQue: 'foto' }))).toEqual(['foto:aberto']);
    // O que ele recusou já se vê na leitura seguinte.
    expect(assuntos(noIfood(p, { semFoto: true }, { envio: { ...foi, em: iso('11:07'), foi: false }, oQue: 'foto' }))).toEqual(['foto:aberto']);
  });

  it('o item que saiu do aplicativo fecha o que havia dele; o que mudou depois da leitura espera', () => {
    const p = perceberNoCardapio('ifood', { lidoEm: iso('11:08'), itens: [], duvida: ['c'] }, mapa(produto('a'), produto('b', { mexidoEm: iso('11:09') }), produto('c')), new Map(), AJUSTE, AGORA);
    expect([cobre(p, 'preco', 'a'), cobre(p, 'preco', 'b'), cobre(p, 'preco', 'apagado'), cobre(p, 'preco', 'a', '99food'), cobre(p, 'loja_fechada', 'loja')]).toEqual([true, false, true, false, false]);
    // O código dele é de dois itens de lá: não se sabe qual é, e nada se conclui.
    expect(cobre(p, 'preco', 'c')).toBe(false);
  });

  it('desligado no ajuste, fecha o que havia', () => {
    const p = noIfood(acabou, {}, { ajuste: { semEstoque: false } });
    expect([assuntos(p), cobre(p, 'sem_estoque', 'pudim')]).toEqual([[], true]);
  });
});

const guardado = (g: Partial<Guardado>): Guardado => ({
  id: 'g1', lojaId: 'l1', aplicativo: 'ifood', assunto: 'voltou', alvo: 'suco', produtoId: 'suco', situacao: 'aberto', visto: {}, leituraEm: iso('11:00'), abertoEm: iso('11:00'), quietoAte: null, quietoEm: null, mudeiEm: null, ...g,
});

describe('a pausa esquecida', () => {
  const pausadoNaFalta = produto('suco', { esgotado: true, estoqueMudouEm: iso('08:00'), canais: { gogem: iso('08:30') } });
  it('pausou na falta: espera; voltou e seguiu pausado: abre; foi pausar com o produto à venda: não é erro', () => {
    expect(assuntos(perceberPausaEsquecida(mapa(pausadoNaFalta), [], AJUSTE))).toEqual(['voltou:espera']);
    const esperando = [guardado({ aplicativo: 'gogem', situacao: 'espera' })];
    const voltou = { ...pausadoNaFalta, esgotado: false, estoqueMudouEm: iso('10:05') };
    expect(assuntos(perceberPausaEsquecida(mapa(voltou), esperando, AJUSTE))).toEqual(['voltou:aberto']);
    expect(assuntos(perceberPausaEsquecida(mapa(voltou), [], AJUSTE))).toEqual([]);
    // Pausou de novo depois de o produto voltar: aí é escolha.
    expect(assuntos(perceberPausaEsquecida(mapa({ ...voltou, canais: { gogem: iso('10:30') } }), esperando, AJUSTE))).toEqual([]);
  });
  it('religou: confere e fecha no totem; no iFood quem confere é a leitura dele', () => {
    const p = perceberPausaEsquecida(mapa(produto('suco')), [], AJUSTE);
    expect([cobre(p, 'voltou', 'suco', 'gogem'), cobre(p, 'voltou', 'suco', 'ifood')]).toEqual([true, false]);
  });
  it('o tirado de venda só espera: "Religar" não o alcança; devolvido com o PIN e ainda pausado lá, aí pede alguém', () => {
    const esperando = [guardado({ aplicativo: 'gogem', situacao: 'espera' })];
    const fora = { ...pausadoNaFalta, esgotado: false, foraDeVenda: true };
    expect(assuntos(perceberPausaEsquecida(mapa(fora), esperando, AJUSTE))).toEqual(['voltou:espera']);
    expect(assuntos(perceberPausaEsquecida(mapa({ ...fora, foraDeVenda: false, estoqueMudouEm: null }), esperando, AJUSTE))).toEqual(['voltou:aberto']);
    // Pausado antes de o prato sair de venda: a escolha era de antes, e continua.
    expect(assuntos(perceberPausaEsquecida(mapa({ ...fora, canais: { gogem: iso('07:00') } }), [], AJUSTE))).toEqual([]);
  });
});

describe('a TV', () => {
  const batata = produto('batata', { canais: { regemboard: iso('10:40') } });
  it('não leu depois da pausa: abre 10 minutos depois', () => {
    expect(perceberNaTv(mapa(batata), iso('10:30'), AGORA).achados[0]).toMatchObject({ assunto: 'tv', aplicativo: 'regemboard', visto: { porque: 'canal', leuEm: iso('10:30') } });
    expect(perceberNaTv(mapa(batata), iso('10:30'), as('10:49')).achados).toEqual([]);
  });
  it('já leu, ou nunca leu, ou está desligada desde ontem: não abre', () => {
    const leu = perceberNaTv(mapa(batata), iso('10:41'), AGORA);
    expect([leu.achados, cobre(leu, 'tv', 'batata', 'regemboard')]).toEqual([[], true]);
    expect(perceberNaTv(mapa(batata), null, AGORA).achados).toEqual([]);
    const calada = perceberNaTv(mapa(batata), iso('20:00', '2027-01-10'), AGORA);
    expect([calada.achados, cobre(calada, 'tv', 'batata', 'regemboard')]).toEqual([[], false]);
  });
  it('a leitura colada na pausa pode não ter ficado registrada: não se acusa a TV', () => {
    expect(perceberNaTv(mapa(batata), iso('10:39'), AGORA).achados).toEqual([]);
  });
  it('o tirado de venda na TV é o assunto mais grave', () => {
    expect(perceberNaTv(mapa(produto('x', { foraDeVenda: true, estoqueMudouEm: iso('10:40') })), iso('10:30'), AGORA).achados[0]).toMatchObject({ assunto: 'fora_de_venda', visto: { porque: 'tirado' } });
  });
});

const semana = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '11:00', fecha: '23:00', ativo: true }));
const especial = (e: Partial<DiaEspecialDoHorario>): DiaEspecialDoHorario => ({ data: HOJE, dataFim: null, nome: 'Aniversário da cidade', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'todos', ...e });
const relogio = (r: Partial<RelogioDaLoja> = {}): RelogioDaLoja => ({ semana, especiais: [], pausados: new Set(), ...r });
const leitura = (l: Partial<LeituraDoAplicativo> = {}): LeituraDoAplicativo => ({ situacao: 'fechada', motivo: null, ate: null, agora: true, em: iso('11:08'), ...l });
const fechada = (l: LeituraDoAplicativo | null, r = relogio(), agora = AGORA, a: Partial<Ajuste> = {}) => perceberLojaFechada('ifood', l, r, { ...AJUSTE, ...a }, agora);

describe('a loja fechada na hora de abrir', () => {
  it('fechada 5 minutos depois da hora: abre, com a hora em que devia ter aberto', () => {
    expect(fechada(leitura()).achados[0]).toMatchObject({ alvo: 'loja', visto: { dia: HOJE, deviaAbrir: '11:00', la: 'fechada' }, leituraEm: iso('11:08') });
  });
  it('sem resposta do aplicativo, ou com a leitura de antes de abrir: nem abre nem fecha', () => {
    for (const p of [fechada(null), fechada(leitura({ em: iso('10:59') })), fechada(leitura({ em: iso('11:03') })), fechada(leitura({ em: iso('11:03') }), relogio(), as('11:04'))])
      expect([p.achados, cobre(p, 'loja_fechada', 'loja')]).toEqual([[], false]);
  });
  it('a pausa que o Regem pôs, o dia especial e a loja fora do horário não são erro, e fecham o que havia', () => {
    for (const r of [relogio({ pausados: new Set(['ifood']) }), relogio({ especiais: [especial({})] }), relogio({ especiais: [especial({ funcionamento: 'horario', abre: '15:00', fecha: '22:00' })] }), relogio({ semana: [] })]) {
      const p = fechada(leitura(), r);
      expect([p.achados, cobre(p, 'loja_fechada', 'loja')]).toEqual([[], true]);
    }
  });
  it('aberta lá: fecha; e quase na hora de fechar não vale mais a pena abrir', () => {
    expect(cobre(fechada(leitura({ situacao: 'aberta' })), 'loja_fechada', 'loja')).toBe(true);
    expect(fechada(leitura({ em: iso('22:54') }), relogio(), as('22:55')).achados).toEqual([]);
  });
  it('o turno que vira a noite é do dia em que abriu', () => {
    const noite = relogio({ semana: [{ dia: 0, abre: '19:00', fecha: '02:00', ativo: true }] });
    expect(aberturaAgora(noite, as('00:30'))).toEqual({ abre: '19:00', fecha: '02:00', dia: '2027-01-10', ha: 330, falta: 90 });
    expect(aberturaAgora(noite, as('19:10', '2027-01-10'))).toMatchObject({ dia: '2027-01-10', ha: 10, falta: 410 });
  });
});

describe('o horário e o dia especial', () => {
  const turnos = { shifts: ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'].map((dia) => ({ id: dia, dia, inicio: '11:00:00', duracao: 750 })) };
  it('horário diferente abre; sem leitura, ou com a resposta fora do contrato, não conclui', () => {
    expect(perceberHorario({ em: iso('09:00'), turnos }, semana, AJUSTE).achados[0]).toMatchObject({ assunto: 'horario', alvo: 'semana', visto: { frase: 'Fecha 30 minutos depois da loja' } });
    for (const lido of [null, { em: iso('09:00'), turnos: {} }]) {
      const p = perceberHorario(lido, semana, AJUSTE);
      expect([p.achados, cobre(p, 'horario', 'semana')]).toEqual([[], false]);
    }
  });

  const aniversario = especial({ data: '2027-01-25', funcionamento: 'horario', abre: '11:00', fecha: '16:00', pausarCanais: true });
  const feriado = (e: DiaEspecialDoHorario, agora = AGORA, l: LeituraDoAplicativo | null = null, sozinho = false) => perceberFeriado(relogio({ especiais: [e] }), l, sozinho, AJUSTE, agora).achados;
  it('entra 14 dias antes, e sai quando passa ou quando o dia volta ao normal', () => {
    expect(feriado(aniversario)[0]).toMatchObject({ alvo: '2027-01-25', visto: { fechaTudo: false, abre: '11:00', fecha: '16:00', fechaDeSempre: '23:00', pausoSozinho: false } });
    expect(feriado(aniversario, as('11:10', '2027-01-10'))).toEqual([]);
    expect(feriado(aniversario, as('11:10', '2027-01-26'))).toEqual([]);
    expect(feriado({ ...aniversario, funcionamento: 'normal' })).toEqual([]);
    expect(feriado({ ...aniversario, fecha: '23:00' })).toEqual([]);
    expect(feriado(aniversario, AGORA, null, true)[0].visto.pausoSozinho).toBe(true);
  });
  it('no dia, depois de fechar, o iFood aberto diz que o aviso não chegou lá', () => {
    const no = (hhmm: string) => feriado(aniversario, as(hhmm, '2027-01-25'), leitura({ situacao: 'aberta', em: iso(hhmm, '2027-01-25') }))[0].visto.seguiuAberta;
    expect([no('15:50'), no('16:02'), no('16:05')]).toEqual([undefined, undefined, true]);
  });
});

describe('o que gravar', () => {
  const suco = (o: Partial<Achado> = {}): Achado => ({ aplicativo: 'ifood', assunto: 'voltou', alvo: 'suco', produtoId: 'suco', situacao: 'aberto', visto: { nome: 'Suco' }, leituraEm: iso('11:08'), ...o });
  const viu = (achados: Achado[], conferiu = true): Percebido[] => [{ achados, cobre: () => conferiu }];
  const nada = { novos: [], mudar: [], fechar: [] };

  it('novo abre; igual não grava de novo, mesmo com as chaves noutra ordem', () => {
    expect(reconciliar([], viu([suco()]), HOJE).novos).toHaveLength(1);
    const visto = { nome: 'Suco', porque: 'estoque' as const, desde: null };
    expect(reconciliar([guardado({ visto: { desde: null, nome: 'Suco', porque: 'estoque' }, leituraEm: iso('11:08') })], viu([suco({ visto })]), HOJE)).toEqual(nada);
  });
  it('só fecha o que foi conferido', () => {
    expect(reconciliar([guardado({})], viu([], false), HOJE)).toEqual(nada);
    expect(reconciliar([guardado({})], viu([], true), HOJE).fechar).toEqual(['g1']);
  });
  it('de propósito por 30 dias: quieto até o dia, e volta a pedir no seguinte', () => {
    const g = guardado({ situacao: 'proposito', quietoEm: iso('09:00'), quietoAte: '2027-02-10', visto: { nome: 'Suco' }, leituraEm: iso('11:08') });
    expect(reconciliar([g], viu([suco()]), '2027-02-10')).toEqual(nada);
    expect(reconciliar([g], viu([suco()]), '2027-02-11').mudar[0]).toMatchObject({ situacao: 'aberto', reabre: true });
    expect(reconciliar([{ ...g, quietoAte: null }], viu([suco()]), '2029-01-01')).toEqual(nada);
  });
  it('"hoje não" segura a linha até o fim do dia, mesmo com a loja fechando no intervalo', () => {
    const g = guardado({ assunto: 'loja_fechada', alvo: 'loja', situacao: 'proposito', quietoEm: iso('11:12'), quietoAte: HOJE });
    expect(reconciliar([g], viu([]), HOJE)).toEqual(nada);
    expect(reconciliar([g], viu([]), '2027-01-12').fechar).toEqual(['g1']);
  });
  it('"hoje não", dito depois da meia-noite, vale para a noite que está acabando, e não para a que vem', () => {
    const [ontem, daNoite] = ['2027-01-10', { deviaAbrir: '18:00', la: 'fechada' as const }];
    const g = guardado({ assunto: 'loja_fechada', alvo: 'loja', situacao: 'proposito', quietoEm: iso('00:30'), quietoAte: HOJE, visto: { ...daNoite, dia: ontem } });
    const fechada = (dia: string) => viu([suco({ assunto: 'loja_fechada', alvo: 'loja', visto: { ...daNoite, dia }, leituraEm: iso('11:30') })]);
    expect(reconciliar([g], fechada(ontem), HOJE).mudar[0]).toMatchObject({ situacao: 'proposito' });
    expect(reconciliar([g], viu([]), HOJE)).toEqual(nada);
    expect(reconciliar([g], fechada(HOJE), HOJE).mudar[0]).toMatchObject({ situacao: 'aberto', reabre: true });
  });
  it('"até eu dizer": a loja fica dias fechada na 99, com a noite, a pausa e o feriado no meio, e nada de novo pede; aberta lá, a escolha acaba', () => {
    const dias = ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'];
    const lida = (dia: string, situacao: LeituraDoAplicativo['situacao']): LeituraDoAplicativo => ({ situacao, motivo: null, ate: null, agora: true, em: iso('11:20', dia) });
    const olhar = (dia: string, hhmm: string, situacao: LeituraDoAplicativo['situacao'], o: Partial<RelogioDaLoja> = {}) =>
      perceberLojaFechada('99food', lida(dia, situacao), relogio(o), AJUSTE, as(hhmm, dia));
    let g = guardado({ aplicativo: '99food', assunto: 'loja_fechada', alvo: 'loja', situacao: 'proposito', quietoEm: iso('11:30'), quietoAte: null });
    const feriado = (dia: string) => especial({ data: dia, dataFim: null });
    for (const dia of dias.slice(0, 3))
      for (const p of [olhar(dia, '11:25', 'fechada'), olhar(dia, '15:00', 'fechada', { pausados: new Set(['99food']) }), olhar(dia, '23:40', 'fechada'), olhar(dia, '12:00', 'fechada', { especiais: [feriado(dia)] })]) {
        const m = reconciliar([g], [p], dia);
        expect([m.novos, m.fechar, m.mudar.filter((x) => x.situacao !== 'proposito' || x.reabre)]).toEqual([[], [], []]);
        for (const x of m.mudar) g = { ...g, visto: x.visto, leituraEm: x.leituraEm };
      }
    // No quarto dia a loja abriu na 99: a escolha acabou. No quinto, fechada de novo, volta a pedir alguém.
    expect(reconciliar([g], [olhar(dias[3], '11:25', 'aberta')], dias[3]).fechar).toEqual(['g1']);
    expect(reconciliar([], [olhar(dias[4], '11:25', 'fechada')], dias[4]).novos).toEqual([expect.objectContaining({ aplicativo: '99food', assunto: 'loja_fechada', situacao: 'aberto' })]);
    // O que pedia alguém, sem escolha nenhuma, fecha quando a loja fecha.
    expect(reconciliar([{ ...g, situacao: 'aberto', quietoEm: null }], [olhar(dias[0], '23:40', 'fechada')], dias[0]).fechar).toEqual(['g1']);
  });
  it('"já mudei" espera uma leitura de depois, e a que desmente reabre', () => {
    const g = guardado({ assunto: 'horario', alvo: 'semana', situacao: 'mudei', mudeiEm: iso('11:20'), visto: { nome: 'Suco' } });
    const horario = suco({ assunto: 'horario', alvo: 'semana' });
    expect(reconciliar([g], viu([horario]), HOJE).mudar[0]).toMatchObject({ situacao: 'mudei', reabre: false });
    expect(reconciliar([g], viu([{ ...horario, leituraEm: iso('11:30') }]), HOJE).mudar[0]).toMatchObject({ situacao: 'aberto', reabre: true });
    // A foto que a pessoa mandou ao iFood tem um dia para aparecer lá.
    const foto = guardado({ assunto: 'foto', situacao: 'mudei', mudeiEm: iso('11:20', '2027-01-10') });
    const semFoto = (leituraEm: string) => reconciliar([foto], viu([{ ...suco({ assunto: 'foto' }), leituraEm }]), HOJE).mudar[0].situacao;
    expect([semFoto(iso('11:20')), semFoto(iso('11:21'))]).toEqual(['mudei', 'aberto']);
  });
  it('a venda do turno, calculada quando nasceu, fica', () => {
    const visto = { dia: HOJE, deviaAbrir: '11:00', la: 'fechada' as const };
    const g = guardado({ assunto: 'loja_fechada', alvo: 'loja', visto: { ...visto, vendeNoTurno: 64000 } });
    expect(reconciliar([g], viu([suco({ assunto: 'loja_fechada', alvo: 'loja', visto })]), HOJE).mudar[0].visto.vendeNoTurno).toBe(64000);
  });
});
