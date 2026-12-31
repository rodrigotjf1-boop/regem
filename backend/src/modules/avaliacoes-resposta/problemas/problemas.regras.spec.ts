import { doPrototipo, HOJE_DO_DESENHO as HOJE, type CasoDoDesenho } from '../prototipo.teste-spec';
import {
  contaDe, contasDoMes, costumeDe, DIAS_PARA_VOLTAR, diasEntre, fechaEm, LIMITE_SUGERIDO, mesCivil, naoCabe, OPCOES_DO_LIMITE, ordemDosProblemas, prazoDaLei, relogioDaLei, situacaoDoProblema,
  valeuAPena, type JaSaiu, type Limites, type ParaASituacaoDoProblema,
} from './problemas.regras';
import { assuntoDoRegistro, emReais, fraseDoCupom, mensagemDe, oQueHouve, porQueNaoCabe, primeiroNome, topoDoProblema } from './problemas.textos';

// AS CONTAS DE QUEM TEVE PROBLEMA (RC3 e RC4), comparadas com o script do protótipo no "hoje" dele: a situação, a ordem, o que já saiu do
// limite, quem voltou, o registro de cada mês e o relógio dos 5 dias.

const D = doPrototipo();
const ms = (dia: string, hora: string): number => Date.parse(`${dia}T${hora}:00-03:00`);
const AGORA = ms(HOJE, '10:00');

/** O caso do desenho como o banco o devolveria: a situação NÃO vem escrita, sai da conta. */
const doDesenho = (x: CasoDoDesenho): ParaASituacaoDoProblema => {
  const ate = fechaEm(ms(...x.q));
  return {
    dia: x.q[0], confirmado: x.sit !== 'conferir', desculpa: !!x.em, voltou: !!x.volta, decidido: null, pediuSair: false, temTelefone: true,
    conversa: ate > AGORA ? { como: 'aberta', ate } : { como: 'fechada' },
  };
};
const naLista = (x: CasoDoDesenho) => {
  const p = doDesenho(x);
  return { id: x.id, sit: situacaoDoProblema(p, HOJE).sit, emMs: ms(...x.q), conversaAte: p.conversa.como === 'aberta' ? p.conversa.ate : null };
};
const problema = (m: Partial<ParaASituacaoDoProblema> = {}): ParaASituacaoDoProblema => ({ ...doDesenho(D.CASOS.find((x) => x.id === '1')!), ...m });

describe('as contas do desenho', () => {
  it('a situação de cada pessoa sai da conta igual à do protótipo', () => {
    expect(D.CASOS).toHaveLength(9);
    expect(D.CASOS.map((x) => [x.id, situacaoDoProblema(doDesenho(x), HOJE)])).toEqual(D.CASOS.map((x) => [x.id, { sit: x.sit, porQueNao: null }]));
  });
  it('a conversa com a primeira fecha 24 horas depois da mensagem dela', () => {
    const helena = D.CASOS.find((x) => x.id === '1')!;
    expect(new Date(fechaEm(ms(...helena.q))).toISOString()).toBe(new Date(ms(...(D.diz.c1 as [string, string]))).toISOString());
  });
  it('a ordem: quem fecha antes na frente, depois quem falta conferir, e o resto do mais novo para o mais antigo', () => {
    // No desenho, a que se confere e a que se manda são duas situações: a que se manda vem antes, mesmo fechando depois.
    expect(D.CASOS.map(naLista).sort(ordemDosProblemas).map((x) => x.id)).toEqual(['2', '1', '6', '3', '4', '8', '9', '5', '7']);
    expect([...D.CASOS].reverse().map(naLista).sort(ordemDosProblemas).map((x) => x.id)).toEqual(['2', '1', '6', '3', '4', '8', '9', '5', '7']);
  });
  it('o que já saiu no mês, de quem deu e até um dia', () => {
    const usado = (ate: string, por?: string) =>
      D.CASOS.filter((x) => x.em && x.em.slice(0, 7) === HOJE.slice(0, 7) && x.em <= ate && (!por || x.por === por)).reduce((t, x) => t + D.BRINDE[x.brinde][1], 0);
    expect([usado(HOJE), usado(HOJE, 'Marina'), usado(HOJE, 'Paulo'), usado('2027-01-10')]).toEqual(D.diz.usado);
    expect(LIMITE_SUGERIDO).toEqual({ caso: D.TETO.caso, diasPorCliente: D.TETO.dias, dia: D.TETO.dia, mes: D.TETO.mes });
  });
  it('valeu a pena: com e sem a desculpa, nas duas lojas', () => {
    const gente = (k: 'com' | 'sem') =>
      (['c', 'n'] as const).flatMap((l) => Array.from({ length: D.VALEU[k][l][0] }, (_, i) => ({ confirmado: true, desculpa: k === 'com', voltou: i < D.VALEU[k][l][1] })));
    const r = valeuAPena([...gente('com'), ...gente('sem'), { confirmado: false, desculpa: false, voltou: true }]);
    expect([r.com.parte, r.sem.parte]).toEqual(D.diz.valeu);
    expect([r.com.gente, r.com.voltaram, r.sem.gente, r.sem.voltaram]).toEqual([22, 15, 19, 7]);
    // Só com a Loja Norte, é gente de menos para uma porcentagem: ficam os números.
    expect(contaDe(gente('com').slice(13))).toEqual({ gente: 9, voltaram: 6, parte: '' });
  });
  it('o registro de cada mês: quantas, quantas abertas e a demora', () => {
    const doMes = (mes: string) => [
      ...D.CASOS.map((x) => ({ dia: x.q[0], resolvida: x.em ?? null })),
      ...D.NOTAS.filter((n) => n.nota <= 4 && n.txt && !(n as unknown as { caso?: string }).caso && n.m !== 'outro').map((n) => ({ dia: n.q[0], resolvida: n.em ?? null })),
      ...D.OUTRAS.map((x) => ({ dia: x.q[0], resolvida: x.em })),
    ].filter((x) => x.dia >= mesCivil(mes).de && x.dia <= mesCivil(mes).ate);
    expect(['2027-01', '2026-12'].map((m) => contasDoMes(doMes(m))).map((c) => [c.total, c.abertas, c.demora])).toEqual(D.diz.registro);
  });
  it('o relógio dos 5 dias: o último dia de cada uma que ainda espera', () => {
    expect(relogioDaLei(D.CASOS.map((x) => ({ dia: x.q[0], resolvida: x.em ?? null })))).toEqual(D.diz.relogio);
  });
});

describe('a situação', () => {
  const sit = (m: Partial<ParaASituacaoDoProblema>, hoje = HOJE) => situacaoDoProblema(problema(m), hoje);
  it('sem confirmar, a desculpa não sai, nem com a conversa aberta', () => {
    expect(sit({ confirmado: false })).toEqual({ sit: 'conferir', porQueNao: null });
    expect(sit({ confirmado: false, conversa: { como: 'fechada' } }).sit).toBe('conferir');
  });
  it('quem pediu SAIR, quem não tem telefone e a loja sem WhatsApp não recebem, e a linha diz o porquê', () => {
    expect(sit({ pediuSair: true })).toEqual({ sit: 'nao', porQueNao: 'sair' });
    expect(sit({ temTelefone: false })).toEqual({ sit: 'nao', porQueNao: 'sem_telefone' });
    expect(sit({ conversa: { como: 'nenhuma' } })).toEqual({ sit: 'nao', porQueNao: 'sem_whatsapp' });
  });
  it('no 5º dia ainda se manda; no 6º, não', () => {
    expect(prazoDaLei('2027-01-09')).toBe(HOJE);
    expect(sit({ dia: '2027-01-09', conversa: { como: 'fechada' } }).sit).toBe('fechada');
    expect(sit({ dia: '2027-01-08', conversa: { como: 'fechada' } })).toEqual({ sit: 'nao', porQueNao: 'prazo' });
  });
  it('a desculpa mandada continua mandada depois do prazo, e quem voltou aparece como quem voltou', () => {
    expect(sit({ dia: '2026-12-01', desculpa: true }).sit).toBe('mandada');
    expect(sit({ dia: '2026-12-01', desculpa: true, voltou: true, decidido: 'falei' }).sit).toBe('voltou');
    // Voltou sem a desculpa: conta em "Valeu a pena?", e não muda o que falta fazer.
    expect(sit({ voltou: true }).sit).toBe('mandar');
  });
  it('o que a loja decidiu vale mais do que o prazo', () => {
    expect(sit({ dia: '2026-12-01', decidido: 'nao_foi_erro' })).toEqual({ sit: 'nao', porQueNao: 'nao_foi_erro' });
  });
});

describe('o limite da loja', () => {
  const L: Limites = LIMITE_SUGERIDO;
  const nada: JaSaiu = { dia: 0, mes: 0, ultimaDoCliente: null };
  it('sem limite definido, nenhum brinde: não há número inventado', () => {
    expect(naoCabe(null, nada, 1, HOJE)).toBe('sem_limite');
    expect(porQueNaoCabe('sem_limite', { l: null, valores: true })).toBe('A loja ainda não disse quanto pode dar.');
  });
  it('por problema: o valor exato cabe, um centavo a mais não', () => {
    expect(naoCabe(L, nada, 1500, HOJE)).toBeNull();
    expect(naoCabe(L, nada, 1501, HOJE)).toBe('caso');
    expect(naoCabe(L, nada, 0, HOJE)).toBe('caso');
    expect(naoCabe(L, nada, Number.NaN, HOJE)).toBe('caso');
    // No desenho, a batata grande passa do limite, e os outros três cabem.
    expect(Object.values(D.BRINDE).map(([nome, v]) => [nome, naoCabe(L, nada, v, HOJE)])).toEqual([['Pudim da casa', null], ['Refrigerante lata', null], ['Suco de laranja', null], ['Batata frita grande', 'caso']]);
  });
  it('por dia e por mês: o último centavo cabe, o seguinte não', () => {
    expect(naoCabe(L, { ...nada, dia: 4500, mes: 4500 }, 1500, HOJE)).toBeNull();
    expect(naoCabe(L, { ...nada, dia: 4501, mes: 4501 }, 1500, HOJE)).toBe('dia');
    expect(naoCabe(L, { ...nada, mes: 38500 }, 1500, HOJE)).toBeNull();
    expect(naoCabe(L, { ...nada, mes: 38501 }, 1500, HOJE)).toBe('mes');
  });
  it('por cliente: um a cada 30 dias, contados do dia do último', () => {
    const com = (ultimaDoCliente: string) => naoCabe(L, { ...nada, ultimaDoCliente }, 1000, HOJE);
    expect(com('2026-12-15')).toBeNull();
    expect(com('2026-12-16')).toBe('cliente');
  });
  it('as opções da tela sempre cabem umas nas outras: o maior por problema não passa do menor por dia', () => {
    const { caso, dia, mes, diasPorCliente } = OPCOES_DO_LIMITE;
    expect(Math.max(...caso)).toBeLessThanOrEqual(Math.min(...dia));
    expect(Math.max(...dia)).toBeLessThanOrEqual(Math.min(...mes));
    for (const k of ['caso', 'dia', 'mes', 'diasPorCliente'] as const) expect(OPCOES_DO_LIMITE[k]).toContain(LIMITE_SUGERIDO[k]);
    expect(diasPorCliente).toEqual([30, 60, 90]);
  });
  it('o gerente lê o porquê sem nenhum valor', () => {
    for (const n of ['sem_limite', 'caso', 'cliente', 'dia', 'mes'] as const) expect(porQueNaoCabe(n, { l: L, valores: false, liberaEm: '2027-02-01' })).not.toMatch(/R\$|\d+,\d\d/);
    expect(porQueNaoCabe('caso', { l: L, valores: true })).toBe(`Passa do limite por problema, de ${emReais(1500)}.`);
  });
});

describe('quem é, a mensagem e o registro', () => {
  const DIA = 86_400_000;
  it('o costume sai de quantos pedidos e de quanto em quanto tempo', () => {
    const c = (n: number, dias: number) => costumeDe(n, 0, dias * DIA);
    expect([c(0, 0), c(1, 0), c(2, 300), c(31, 210), c(12, 165), c(6, 150), c(5, 400)]).toEqual([
      'Primeiro pedido', 'Primeiro pedido', 'Segundo pedido', 'Pede toda semana', 'Pede a cada 15 dias', 'Pede uma vez por mês', 'Pede de vez em quando',
    ]);
    expect(costumeDe(9, null, null)).toBe('Já pediu outras vezes');
  });
  it('a mensagem leva só o primeiro nome, e nunca o que não é nome', () => {
    expect(['Helena Prado', 'RAFAEL', 'Cliente', '', null, '5511', 'ana-clara', 'J'].map(primeiroNome)).toEqual(['Helena', 'Rafael', '', '', '', '', 'Ana-clara', '']);
  });
  it('a mensagem do atraso diz os minutos medidos, e a de quem foi conferido e saiu certo não pede desculpa por erro nenhum', () => {
    const atraso = { motivo: 'atraso' as const, confirmado: true, atraso: 40, produtos: [] };
    expect(mensagemDe({ ...atraso, nome: 'Helena', saiuCerto: false })).toBe('Oi, Helena. O seu pedido chegou 40 minutos depois do combinado, e a culpa foi nossa. Desculpe.');
    expect(oQueHouve(atraso)).toBe('O pedido chegou 40 minutos atrasado');
    const certo = mensagemDe({ ...atraso, motivo: 'faltou', nome: 'Otávio', saiuCerto: true });
    expect(certo).toMatch(/^Oi, Otávio\. Conferi o seu pedido/);
    expect(certo).not.toMatch(/erro foi nosso|culpa/);
  });
  it('sem confirmar, quem diz é o cliente; o registro usa frase fixa', () => {
    const f = { motivo: 'faltou' as const, confirmado: false, atraso: null, produtos: ['Refrigerante lata'] };
    expect(oQueHouve(f)).toBe('O cliente diz que faltou algo');
    expect(assuntoDoRegistro(f)).toBe('Faltou refrigerante lata');
    expect(assuntoDoRegistro({ ...f, motivo: null })).toBe('Reclamação do pedido');
  });
  it('a frase do brinde diz o cupom, o valor e até quando vale', () => {
    expect(fraseDoCupom({ nome: 'Pudim da casa', valor: 1400, codigo: 'DESC-AB12', ate: '2027-02-13' })).toBe(
      `No próximo pedido, tem pudim da casa por nossa conta: use o cupom DESC-AB12 no cardápio e saem ${emReais(1400)} do total. Vale até 13/02.`,
    );
  });
  it('o alto da gaveta de cada situação', () => {
    const base = { porQueNao: null, dia: '2027-01-13', conversaAte: '', saiuCerto: false, mandadaDia: null, voltouDia: null, valeAte: null, situacao: null, esperando: false };
    expect(topoDoProblema({ ...base, sit: 'mandar', conversaAte: 'hoje, às 21:20' })).toEqual({ tom: 'warn', titulo: 'Conversa aberta até hoje, às 21:20', texto: 'Até lá, a mensagem é de graça.' });
    expect(topoDoProblema({ ...base, sit: 'fechada', dia: '2027-01-12' })).toEqual({ tom: 'warn', titulo: 'A conversa fechou', texto: 'Mas a resposta tem prazo: 17/01.' });
    expect(topoDoProblema({ ...base, sit: 'voltou', mandadaDia: '2027-01-06', voltouDia: '2027-01-13' })).toEqual({ tom: 'ok', titulo: 'Voltou a pedir', texto: '7 dias depois da desculpa.' });
    expect(topoDoProblema({ ...base, sit: 'mandada', valeAte: '2027-02-11' }).texto).toBe('O brinde vale até 11/02.');
    expect(topoDoProblema({ ...base, sit: 'mandada', situacao: 'incerta', valeAte: '2027-02-11' }).titulo).toBe('O WhatsApp não confirmou');
  });
  it('a demora sem nenhuma resolvida fica vazia, e o mês vai do primeiro ao último dia', () => {
    expect(contasDoMes([{ dia: HOJE, resolvida: null }]).demora).toBe('');
    expect(contasDoMes([{ dia: HOJE, resolvida: HOJE }]).demora).toBe('0,0');
    expect([mesCivil('2027-02'), mesCivil('2028-02'), mesCivil('2026-12')].map((m) => m.ate)).toEqual(['2027-02-28', '2028-02-29', '2026-12-31']);
    expect(diasEntre('2026-12-31', '2027-01-02')).toBe(2);
    expect(DIAS_PARA_VOLTAR).toBe(30);
  });
});
