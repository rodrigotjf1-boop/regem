import { randomUUID } from 'node:crypto';
import { PERGUNTA_VALE_MS } from '../manutencao-nuvem/luz/queda.regras';
import type { ParaAvisar, QueAvisa } from '../manutencao-nuvem/pede/para-avisar';
import {
  ehAvisoDaManutencaoNaNuvem,
  jaSabeDaManutencao,
  manutencaoPodeIrA,
  naHoraDaManutencao,
  semRespostaNaManutencao,
  situacoesDeUmaEmpresa,
  TEXTOS_DA_MANUTENCAO_NOS_AVISOS,
  TIPOS_DA_MANUTENCAO_NA_NUVEM,
} from './mister-avisos-manutencao-nuvem';
import { PREFIXO_DA_PERGUNTA } from './mister-avisos.regras';
import { type AcaoDaManutencao, botoesDaManutencaoNaNuvem, lerToque, manutencaoSemPergunta, oQueOToqueGrava, perguntaDaCopia } from './mister-toques-da-manutencao';

const HOJE = '2027-01-28';
const as = (hora: string, dia = HOJE): number => Date.parse(`${dia}T${hora}:00-03:00`);
const aviso = (que: QueAvisa, mais: Partial<ParaAvisar> = {}): ParaAvisar => ({
  lojaId: 'centro',
  fuso: null,
  que,
  id: `alvo-${que}`,
  episodio: `${que}:1`,
  titulo: `Título de ${que}`,
  texto: 'Sem o valor.',
  comValor: null,
  desde: null,
  ate: null,
  momento: null,
  gerenteVe: false,
  anotou: null,
  lojaAberta: false,
  ...mais,
});
const vistoria = aviso('caso', { momento: 'vistoria', ate: HOJE });
const TODOS: ParaAvisar[] = [
  aviso('queda'),
  vistoria,
  ...(['pedir', 'passou', 'sem_resposta', 'negou', 'sem_pagamento', 'papel'] as const).map((momento) => aviso('caso', { momento })),
  ...(['dia_marcado', 'falta_anotar', 'chegaram', 'sem_resposta', 'conta'] as const).map((q) => aviso(q)),
];
const NADA = { abertas: new Set<string>(), respondidas: new Set<string>() };
/** O aviso como fica gravado. */
const gravado = (a: ParaAvisar) => {
  const [s] = situacoesDeUmaEmpresa({ tenantId: 't', avisos: [a], ...NADA, abertas: new Set([a.episodio]), agora: as('10:00') });
  return { id: randomUUID(), ...s };
};

describe('a hora de cada aviso', () => {
  it('a pergunta da queda sai a qualquer hora com a loja aberta; a da loja que já fechou espera as 8h30', () => {
    const horas = ['00:30', '08:29', '08:30', '20:59', '21:00'];
    expect(horas.map((h) => naHoraDaManutencao(aviso('queda', { lojaAberta: true }), as(h)))).toEqual([true, true, true, true, true]);
    expect(horas.map((h) => naHoraDaManutencao(aviso('queda'), as(h)))).toEqual([false, false, true, true, false]);
  });

  it('a vistoria que vence hoje, das 8h30 às 21h; o resto, das 9h às 21h e só a partir do dia dele', () => {
    expect(['08:29', '08:30', '20:59', '21:00'].map((h) => naHoraDaManutencao(vistoria, as(h)))).toEqual([false, true, true, false]);
    expect(['08:59', '09:00', '20:59', '21:00'].map((h) => naHoraDaManutencao(aviso('chegaram'), as(h)))).toEqual([false, true, true, false]);
    const desde = (dia: string) => naHoraDaManutencao(aviso('caso', { momento: 'passou', desde: dia }), as('10:00'));
    expect([desde('2027-01-27'), desde(HOJE), desde('2027-01-29')]).toEqual([true, true, false]);
  });

  it('é a hora da loja, e não a do servidor', () => {
    const emManaus = aviso('chegaram', { fuso: 'America/Manaus' });
    expect([naHoraDaManutencao(emManaus, as('09:30')), naHoraDaManutencao(emManaus, as('10:00'))]).toEqual([false, true]);
  });
});

describe('o que cada volta traz', () => {
  it('o novo espera a hora; o aberto continua a qualquer hora; o respondido não volta', () => {
    const avisos = [aviso('chegaram'), aviso('conta'), aviso('queda', { lojaAberta: true })];
    const que = (hora: string, abertas: string[] = [], respondidas: string[] = []) =>
      situacoesDeUmaEmpresa({ tenantId: 't', avisos, abertas: new Set(abertas), respondidas: new Set(respondidas), agora: as(hora) }).map((s) => s.chave);
    expect(que('10:00')).toEqual(['chegaram:1', 'conta:1', 'queda:1']);
    expect(que('03:00')).toEqual(['queda:1']);
    expect(que('03:00', ['conta:1'])).toEqual(['conta:1', 'queda:1']);
    expect(que('10:00', ['queda:1'], ['queda:1'])).toEqual(['chegaram:1', 'conta:1']);
  });

  it('três tipos, com o valor à parte, sem lembrete, e o que os botões e a régua precisam', () => {
    expect([...new Set(TODOS.map((a) => gravado(a).tipo))]).toEqual([...TIPOS_DA_MANUTENCAO_NA_NUVEM]);
    expect(TODOS.every((a) => ehAvisoDaManutencaoNaNuvem(gravado(a).tipo))).toBe(true);
    expect([ehAvisoDaManutencaoNaNuvem('manutencao_na_hora'), ehAvisoDaManutencaoNaNuvem(null)]).toEqual([false, false]);
    expect(gravado(aviso('chegaram', { comValor: '• Exaustec: R$ 980,00', ate: '2027-02-10', gerenteVe: true, anotou: 'ana' }))).toMatchObject({
      tenantId: 't',
      unidadeId: 'centro',
      tipo: 'manutencao_orcamento',
      chave: 'chegaram:1',
      titulo: 'Título de chegaram',
      detalhe: 'Sem o valor.',
      dados: { que: 'chegaram', alvo: 'alvo-chegaram', momento: null, data: '2027-02-10', gerenteVe: true, anotou: 'ana', detalheComValor: '• Exaustec: R$ 980,00', semResolvido: true },
    });
    for (const a of TODOS) expect(gravado(a).dados).not.toHaveProperty('marco');
  });
});

describe('quem recebe', () => {
  const ana = { nivel: 'presidente', veValores: true };
  const marina = { nivel: 'gerente', veValores: false };
  const pode = (que: QueAvisa, quem: typeof ana, mais: Partial<ParaAvisar> = {}) => manutencaoPodeIrA(gravado(aviso(que, mais)), quem);

  it('a gerente recebe a luz e o andamento do orçamento; os preços para comparar, só com o ajuste da loja e "Ver valores em R$"', () => {
    expect((['queda', 'caso', 'dia_marcado', 'falta_anotar', 'sem_resposta'] as const).map((q) => pode(q, marina))).toEqual([true, true, true, true, true]);
    const ve = { ...marina, veValores: true };
    expect([pode('chegaram', marina), pode('chegaram', marina, { gerenteVe: true }), pode('chegaram', ve), pode('chegaram', ve, { gerenteVe: true })]).toEqual([false, false, false, true]);
  });

  it('consertar ou trocar vai só ao presidente', () => {
    expect([pode('conta', ana), pode('conta', { ...marina, veValores: true }, { gerenteVe: true })]).toEqual([true, false]);
  });

  it('quem anotou o que gerou o aviso já sabe; e o aviso de outra área não é com esta régua', () => {
    const daAna = gravado(aviso('chegaram', { anotou: 'ana' }));
    expect([jaSabeDaManutencao(daAna, 'ana'), jaSabeDaManutencao(daAna, 'marina'), jaSabeDaManutencao(gravado(aviso('conta')), null)]).toEqual([true, false, false]);
    const deFora = { tipo: 'impressora', dados: { anotou: 'ana', que: 'conta' } };
    expect([jaSabeDaManutencao(deFora, 'ana'), manutencaoPodeIrA(deFora, marina)]).toEqual([false, true]);
  });
});

describe('os botões', () => {
  const titulos = (a: ParaAvisar) => botoesDaManutencaoNaNuvem(gravado(a)).map((b) => b.titulo);

  it('cada aviso com os dele: o que se responde numa palavra grava, e o resto só pergunta', () => {
    expect(TODOS.map((a) => [a.momento ?? a.que, titulos(a)])).toEqual([
      ['queda', ['Um não ligou', 'Nada parou', 'Não foi luz']],
      ['vistoria', ['Vieram', 'Ninguém veio']],
      ['pedir', ['Ver o texto']],
      ['passou', ['Vieram', 'Abrir o conserto', 'Ver o texto']],
      ['sem_resposta', ['Ver o texto']],
      ['negou', ['Ver o texto']],
      ['sem_pagamento', ['Ver o texto']],
      ['papel', []],
      ['dia_marcado', []],
      ['falta_anotar', []],
      ['chegaram', ['Ver os orçamentos']],
      ['sem_resposta', ['Pedir a outra']],
      ['conta', ['Ver a conta', 'Pedir orçamentos']],
    ]);
    expect(botoesDaManutencaoNaNuvem({ id: randomUUID(), tipo: 'impressora', dados: { que: 'queda' } })).toEqual([]);
  });

  it('cabem no WhatsApp, e nenhum contrata, manda, promete ou decide', () => {
    for (const a of TODOS) {
      const lista = botoesDaManutencaoNaNuvem(gravado(a));
      expect(lista.length).toBeLessThanOrEqual(3);
      expect(new Set(lista.map((b) => b.id)).size).toBe(lista.length);
      for (const b of lista) {
        expect(b.titulo.length).toBeLessThanOrEqual(20);
        expect(b.titulo).not.toMatch(/contrat|protocolo|mandar|trocar|consertar|escolher|pagar/i);
        expect(!!lerToque(b.id)).toBe(!b.id.startsWith(PREFIXO_DA_PERGUNTA));
      }
    }
  });

  it('o botão de outro lugar, torto ou de um aviso que não é um id não é lido', () => {
    const id = randomUUID();
    expect(lerToque(`mnv:nada:${id}`)).toEqual({ acao: 'nada', avisoId: id });
    for (const torto of [`mnv:pagar:${id}`, `mnv:constructor:${id}`, 'mnv:nada:1', 'mnv:nada', `mnv:nada:${id}:x`, `prop:nada:${id}`, '']) expect([torto, lerToque(torto)]).toEqual([torto, null]);
  });

  it('o toque só grava o que é daquele aviso, com o dia do prazo; "Vieram" não grava', () => {
    const queda = gravado(aviso('queda'));
    const hoje = gravado(vistoria);
    const passou = gravado(aviso('caso', { momento: 'passou' }));
    const ACOES: AcaoDaManutencao[] = ['nada', 'naofoi', 'vieram', 'ninguem', 'papel', 'sempapel'];
    expect(ACOES.map((x) => oQueOToqueGrava(x, queda))).toEqual([
      { id: 'alvo-queda', que: 'queda', resposta: 'nada_parou' }, { id: 'alvo-queda', que: 'queda', resposta: 'nao_foi_luz' }, null, null, null, null,
    ]);
    const visita = (veio: string) => ({ id: 'alvo-caso', que: 'vistoria', veio, dia: HOJE });
    expect(ACOES.map((x) => oQueOToqueGrava(x, hoje))).toEqual([null, null, null, visita('ninguem'), visita('com_papel'), visita('sem_papel')]);
    expect(ACOES.map((x) => oQueOToqueGrava(x, passou))).toEqual([null, null, null, null, null, null]);
    expect(oQueOToqueGrava('nada', { dados: null })).toBeNull();
  });

  it('"Vieram" pergunta da cópia, com o dia que vai ser anotado à vista', () => {
    const a = gravado(vistoria);
    const p = perguntaDaCopia(a, HOJE)!;
    expect(p.texto).toBe('Eles deixaram uma cópia do que viram? Vou anotar a visita em quinta, 28/01. Se foi em outro dia, me diga quando eles vieram.');
    expect(p.botoes).toEqual([{ id: `mnv:papel:${a.id}`, titulo: 'Deixaram o papel' }, { id: `mnv:sempapel:${a.id}`, titulo: 'Não deixaram' }]);
    expect(perguntaDaCopia(gravado(aviso('queda')), HOJE)).toBeNull();
  });

  it('sem onde perguntar, o texto diz onde continuar: pelo QR não vai botão nenhum, e na tela ficam os que gravam', () => {
    const m = (a: ParaAvisar) => ({ texto: 'Texto.', botoes: botoesDaManutencaoNaNuvem(gravado(a)) });
    const em = (a: ParaAvisar, onde: { semJanela?: boolean; naTela?: boolean }) => {
      const r = manutencaoSemPergunta(gravado(a), m(a), onde);
      return [r.texto, r.botoes.map((b) => b.titulo)];
    };
    const CONTINUE = 'Texto.\n\nContinue em Tarefas › Manutenção.';
    expect([em(aviso('queda'), {}), em(aviso('queda'), { semJanela: true }), em(aviso('queda'), { naTela: true })]).toEqual([
      ['Texto.', ['Um não ligou', 'Nada parou', 'Não foi luz']],
      [CONTINUE, []],
      [CONTINUE, ['Nada parou', 'Não foi luz']],
    ]);
    expect([em(vistoria, { semJanela: true }), em(vistoria, { naTela: true })]).toEqual([[CONTINUE, []], ['Texto.', ['Vieram', 'Ninguém veio']]]);
    // Sem botão nenhum, o texto já disse o lugar.
    expect([em(aviso('falta_anotar'), { semJanela: true }), em(aviso('falta_anotar'), { naTela: true })]).toEqual([['Texto.', []], ['Texto.', []]]);
    const deFora = { texto: 'Texto.', botoes: [{ id: 'perg:x', titulo: 'X' }] };
    expect(manutencaoSemPergunta({ tipo: 'ponto_oficial_parou' }, deFora, { semJanela: true })).toBe(deFora);
  });
});

describe('os textos', () => {
  it('o que acontece sem resposta, em cada um: nada é feito sozinho', () => {
    const ditos = TODOS.map((a) => semRespostaNaManutencao(gravado(a))!);
    for (const t of ditos) expect(t).toMatch(/^[a-zà-ú]/);
    expect(new Set(ditos).size).toBe(8);
    expect(semRespostaNaManutencao(gravado(vistoria))).toBe('amanhã o caso conta como se ninguém tivesse vindo');
    expect(semRespostaNaManutencao({ tipo: 'manutencao_na_hora', dados: { que: 'queda' } })).toBeNull();
    // A pergunta vale o que a regra da queda diz.
    expect(ditos[0]).toContain(`${PERGUNTA_VALE_MS / 86_400_000} dias`);
  });

  it('o aviso que já fechou não diz que foi resolvido', () => {
    expect(TEXTOS_DA_MANUTENCAO_NOS_AVISOS.saiu).not.toMatch(/resolvid/i);
  });
});
