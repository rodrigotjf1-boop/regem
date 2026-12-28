import { PERFIS_PADRAO, perfilPadrao } from '../../auth/permissoes';
import { compararEventos, proximosDias } from './dados.regras';
import { naLoja } from './dados.frases';
import { noDesenho } from './prototipo.teste-spec';
import {
  Alcance, CasoParaAConta, GRUPOS, OQueOCasoTem, PERGUNTAS, SEM_ALCANCE, alcancaPeloAparelho, alcancaPeloPerfil, avisouTodos, compararCasos, ehDoRegem, eventosDoCaso, juntarEventos,
  marcaDaLoja, minutosAberto, passosDoCaso, pesoDaResposta, pesoDoFato, prazoCorrendo, prazosDoCaso, quantasPessoas, situacaoDoCaso, valeParaOCaso,
} from './vazamento.regras';

// SE VAZAR (CD3) — os prazos, os passos e as perguntas. A prova é o PRÓPRIO script do protótipo: o celular furtado da Loja Norte, no dia e na hora
// do desenho. Depois, os casos que ele não tem: a sexta à noite, o feriado, o Carnaval, a loja em outro fuso.

const HOJE = noDesenho<string>('HOJE');
const FUSO = 'America/Sao_Paulo';
const emLoja = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);
type VazDoDesenho = { foi: [string, string]; soube: [string, string]; fechou: [string, string]; clientes: number; conversas: number; saude: number; avisou: string; perdidos: number };
const VAZ = noDesenho<VazDoDesenho>('VAZ');

const caso = (c: Partial<CasoParaAConta> = {}): CasoParaAConta => ({
  soubeDia: VAZ.soube[0], soubeEm: emLoja(...VAZ.soube), decisao: null, decididoDia: null, avisouPessoasDia: null, avisouAnpdDia: null, declarouDia: null, completouDia: null, ...c,
});
const depois = caso({ decisao: 'avisar', decididoDia: VAZ.avisou, avisouPessoasDia: VAZ.avisou, avisouAnpdDia: VAZ.avisou });

describe('os prazos do celular furtado, iguais aos do protótipo', () => {
  const D = noDesenho<{ ultimo: string; seguro: string; dobro: string; dms: string[]; declarar: string; completar: string; aberto: number; registro: string }>(
    '{ ultimo: anpd(), seguro: anpdSeguro(), dobro: anpdDobro(), dms: avisarDms(), declarar: declarar(), completar: completar(), aberto: aberto(), registro: maisMeses(VAZ.avisou, 60) }',
  );

  it('conta de quando a loja soube: 3 dias úteis, o dia seguro, o dobro e as 24 horas da DMS', () => {
    const p = prazosDoCaso(caso());
    expect({ ultimo: p.ultimo, seguro: p.seguro, dobro: p.dobro }).toEqual({ ultimo: D.ultimo, seguro: D.seguro, dobro: D.dobro });
    expect([D.ultimo, D.seguro, D.dobro]).toEqual(['2027-05-21', '2027-05-20', '2027-05-26']); // o desenho não mudou por baixo da prova
    const dms = naLoja(p.dmsAte, FUSO);
    expect([dms.dia, dms.hora]).toEqual(D.dms);
    expect(p.completarAte).toBeNull(); // a ANPD ainda não foi avisada
  });

  it('depois de avisar: a declaração, os 20 dias úteis para completar e o registro de 5 anos', () => {
    const p = prazosDoCaso(depois);
    expect([p.declararAte, p.completarAte, p.guardarAte]).toEqual([D.declarar, D.completar, D.registro]);
  });

  it('o Regem ficou aberto por 22 minutos, do furto ao corte', () => {
    expect(minutosAberto(emLoja(...VAZ.foi), emLoja(...VAZ.fechou))).toBe(D.aberto);
    expect(D.aberto).toBe(22);
    // Sem uma das pontas, ninguém sabe; e o corte de antes do furto não é deste caso.
    expect(minutosAberto(null, emLoja(...VAZ.fechou))).toBeNull();
    expect(minutosAberto(emLoja(...VAZ.foi), null)).toBeNull();
    expect(minutosAberto(emLoja(...VAZ.foi), emLoja('2027-05-18', '20:00'))).toBeNull();
  });

  it('"Os próximos dias" juntam o caso e os pedidos na ordem do desenho, com o caso na frente no mesmo dia', () => {
    const noProto = noDesenho<string[]>("eventos().map(function (e) { return e[0] + ' ' + e[4] + ' ' + e[3]; })");
    const c = caso();
    const doCaso = eventosDoCaso('vazou', c, prazosDoCaso(c), HOJE);
    const pedidos = proximosDias(
      noDesenho<{ id: string; situacao: 'loja'; ultimo: string; seguro: string; feitoDia: null }[]>(
        "abertos().map(function (p) { return { id: p.id, situacao: sit(p), ultimo: ultimo(p), seguro: seguro(p), feitoDia: null }; })",
      ),
      HOJE,
    );
    const juntos = juntarEventos(doCaso, pedidos);
    expect(juntos.map((e) => `${e.dia} ${e.id} ${e.qual}`)).toEqual(noProto);
    expect([...juntos].sort(compararEventos)).toEqual(juntos);
  });
});

describe('dia útil é o do governo: de segunda a sexta, fora do feriado nacional', () => {
  const ultimo = (dia: string) => prazosDoCaso(caso({ soubeDia: dia, soubeEm: emLoja(dia, '22:00') })).ultimo;
  it('soube na sexta à noite: o sábado e o domingo não contam', () => {
    expect(ultimo('2027-05-14')).toBe('2027-05-19');
    expect(ultimo('2027-05-15')).toBe('2027-05-19');
    expect(ultimo('2027-05-16')).toBe('2027-05-19');
  });
  it('feriado nacional no meio empurra um dia', () => {
    expect(ultimo('2027-04-19')).toBe('2027-04-23'); // Tiradentes, quarta 21/04
    expect(ultimo('2027-12-23')).toBe('2027-12-28'); // o Natal cai no sábado: contam sexta 24, segunda 27 e terça 28
    expect(ultimo('2027-12-29')).toBe('2028-01-03'); // 30, 31 e segunda: o dia 1º é sábado
  });
  it('Carnaval, Corpus Christi e o feriado da cidade não esticam o prazo: só puxam o dia seguro', () => {
    const p = prazosDoCaso(caso({ soubeDia: '2027-02-04', soubeEm: emLoja('2027-02-04', '10:00') }));
    expect(p.ultimo).toBe('2027-02-09'); // a terça de Carnaval conta: é ponto facultativo, não feriado nacional
    expect(p.seguro).toBe('2027-02-05');
    const comum = prazosDoCaso(caso());
    const cidade = prazosDoCaso(caso(), ['2027-05-20']);
    expect(cidade.ultimo).toBe(comum.ultimo);
    expect([comum.seguro, cidade.seguro]).toEqual(['2027-05-20', '2027-05-19']);
  });
  it('o dia seguro nunca vem antes do dia em que a loja soube', () => {
    const p = prazosDoCaso(caso({ soubeDia: '2027-02-05', soubeEm: emLoja('2027-02-05', '23:30') }), ['2027-02-09', '2027-02-08']);
    expect(p.ultimo).toBe('2027-02-10');
    expect(p.seguro).toBe('2027-02-05');
  });
  it('a mesma hora é dia diferente em cada loja: a conta é do dia que a loja passa', () => {
    const soube = new Date('2027-05-19T03:30:00Z'); // 00h30 em São Paulo, 23h30 do dia 18 em Manaus
    const em = (fuso: string) => prazosDoCaso(caso({ soubeEm: soube, soubeDia: naLoja(soube, fuso).dia })).ultimo;
    expect([em('America/Sao_Paulo'), em('America/Manaus')]).toEqual(['2027-05-24', '2027-05-21']);
  });
});

describe('onde o caso está', () => {
  const sit = (c: CasoParaAConta, hoje = HOJE) => situacaoDoCaso(c, prazosDoCaso(c), hoje);
  it('decidir, avisar, completar e guardado', () => {
    expect(sit(caso())).toBe('decidir');
    expect(sit(caso(), '2027-07-01')).toBe('decidir'); // o prazo passou, e a decisão continua faltando
    expect(sit(caso({ decisao: 'avisar', decididoDia: HOJE }))).toBe('avisar');
    expect(sit(caso({ decisao: 'avisar', avisouPessoasDia: HOJE }))).toBe('avisar'); // falta a ANPD
    expect(sit(depois)).toBe('completar');
    expect(sit({ ...depois, declarouDia: '2027-05-24' })).toBe('completar'); // ainda dá para completar
    expect(sit({ ...depois, declarouDia: '2027-05-24' }, '2027-06-18')).toBe('guardado');
    expect(sit({ ...depois, declarouDia: '2027-05-24', completouDia: '2027-05-28' })).toBe('guardado');
    expect(sit(depois, '2027-12-01')).toBe('completar'); // sem dizer à ANPD que as pessoas receberam, o caso não se fecha sozinho
    expect(sit(caso({ decisao: 'nao_avisar', decididoDia: HOJE }))).toBe('guardado');
  });
  it('avisar é as pessoas E a ANPD', () => {
    expect([caso(), caso({ avisouAnpdDia: HOJE }), caso({ avisouPessoasDia: HOJE }), depois].map(avisouTodos)).toEqual([false, false, false, true]);
    expect((['decidir', 'avisar', 'completar', 'guardado'] as const).map(prazoCorrendo)).toEqual([true, true, false, false]);
  });
  it('os próximos dias: enquanto falta avisar, os dois; depois, a declaração e o completar; guardado, nada', () => {
    const dias = (c: CasoParaAConta, hoje = HOJE) => eventosDoCaso('x', c, prazosDoCaso(c), hoje).map((e) => [e.oQue, e.qual, e.dia]);
    expect(dias(caso())).toEqual([['avisar', 'seguro', '2027-05-20'], ['avisar', 'ultimo', '2027-05-21']]);
    expect(dias(caso(), '2027-05-21')).toEqual([['avisar', 'ultimo', '2027-05-21']]); // o que já passou não é "próximo"
    expect(dias(depois, '2027-05-20')).toEqual([['declarar', 'ultimo', '2027-05-26']]); // completar ainda está a mais de 14 dias
    expect(dias({ ...depois, declarouDia: '2027-05-24' }, '2027-06-04')).toEqual([['completar', 'ultimo', '2027-06-17']]);
    expect(dias(caso({ decisao: 'nao_avisar', decididoDia: HOJE }))).toEqual([]);
  });
  it('a lista: o que vence primeiro em cima, e os guardados do mais novo ao mais antigo', () => {
    const x = (id: string, situacao: 'decidir' | 'avisar' | 'completar' | 'guardado', soubeDia: string, seguro: string) => ({ id, situacao, soubeDia, seguro });
    const l = [x('g1', 'guardado', '2026-01-01', ''), x('d2', 'avisar', '2027-05-10', '2027-05-12'), x('c', 'completar', '2027-05-01', '2027-05-04'), x('g2', 'guardado', '2027-01-01', ''), x('d1', 'decidir', '2027-05-18', '2027-05-20')];
    expect(l.sort(compararCasos).map((c) => c.id)).toEqual(['d2', 'd1', 'c', 'g2', 'g1']);
  });
});

describe('os passos', () => {
  const noAparelho: OQueOCasoTem = { oQue: 'aparelho', aparelho: 'celular', temQuemUsava: true, temPin: true, temAparelho: true, whatsappNele: null };
  it('os do desenho estão todos, na mesma ordem e com as mesmas palavras', () => {
    const nossos = passosDoCaso(noAparelho);
    const doProto = noDesenho<{ o: string; sub: string }[]>('PASSOS.map(function (p) { return { o: p.o, sub: p.sub }; })');
    const achados = doProto.map((p) => nossos.findIndex((n) => n.titulo === p.o));
    expect(achados).not.toContain(-1);
    expect([...achados].sort((a, b) => a - b)).toEqual(achados);
    // Uma palavra muda: "O do furtado" vira "O do que sumiu", porque o aparelho pode ter sido perdido.
    expect(doProto.map((p) => p.sub.replace('O do furtado', 'O do que sumiu'))).toEqual(achados.map((i) => nossos[i].detalhe));
  });
  it('só aparece o passo que tem em quem agir', () => {
    const ids = (c: Partial<OQueOCasoTem>) => passosDoCaso({ ...noAparelho, ...c }).map((p) => p.id);
    expect(ids({})).toEqual(['sessoes', 'aparelho', 'whatsapp', 'chip', 'pins', 'senhas', 'boletim']);
    expect(ids({ temQuemUsava: false })).toEqual(['aparelho', 'whatsapp', 'chip', 'senhas', 'boletim']);
    // Quem não tinha PIN não tem o que trocar.
    expect(ids({ temPin: false })).toEqual(['sessoes', 'aparelho', 'whatsapp', 'chip', 'senhas', 'boletim']);
    expect(ids({ temAparelho: false })).not.toContain('aparelho');
    expect(ids({ whatsappNele: false })).not.toContain('whatsapp');
    expect(ids({ whatsappNele: true })).toContain('whatsapp');
    for (const oQue of ['whatsapp', 'pessoa_errada', 'outro'] as const) expect(ids({ oQue }).some((p) => ehDoRegem(p))).toBe(false);
  });
  it('no computador não há chip para bloquear, e o WhatsApp sai pelo celular da loja; no tablet, só se ele tinha chip', () => {
    const nele = (c: Partial<OQueOCasoTem>) => passosDoCaso({ ...noAparelho, ...c });
    const noComputador = nele({ aparelho: 'computador' });
    expect(noComputador.map((p) => p.id)).toEqual(['sessoes', 'aparelho', 'aparelhos_ligados', 'pins', 'senhas', 'boletim']);
    expect(noComputador[2]).toMatchObject({ titulo: 'Tirar o computador do WhatsApp da loja', detalhe: 'No celular da loja: Configurações, Aparelhos conectados' });
    expect(nele({ aparelho: 'computador', whatsappNele: false }).map((p) => p.id)).not.toContain('aparelhos_ligados');
    expect(marcaDaLoja({ ...noAparelho, aparelho: 'computador' }, 'chip')).toBe(false);
    expect(marcaDaLoja({ ...noAparelho, aparelho: 'computador' }, 'aparelhos_ligados')).toBe(true);
    expect((['celular', 'tablet'] as const).map((aparelho) => nele({ aparelho }).find((p) => p.id === 'chip')?.detalhe)).toEqual(['Por telefone', 'Por telefone, se ele tinha chip']);
    // No WhatsApp clonado, os outros aparelhos saem sempre: ali ninguém pergunta se o WhatsApp estava nele.
    expect(nele({ oQue: 'whatsapp', aparelho: null, whatsappNele: false }).map((p) => p.id)).toContain('aparelhos_ligados');
  });
  it('o que o Regem faz não se marca à mão, e passo de outro caso também não', () => {
    expect((['sessoes', 'aparelho', 'pins'] as const).map((p) => marcaDaLoja(noAparelho, p))).toEqual([false, false, false]);
    expect(marcaDaLoja(noAparelho, 'chip')).toBe(true);
    expect(marcaDaLoja(noAparelho, 'duas_etapas')).toBe(false);
    expect(marcaDaLoja({ ...noAparelho, whatsappNele: false }, 'whatsapp')).toBe(false);
    expect(marcaDaLoja(noAparelho, 'inventado')).toBe(false);
  });
  it('o corte de antes do sumiço não vale; sem a hora do sumiço, valem as 24 horas antes de a loja saber', () => {
    const c = { foiEm: emLoja(...VAZ.foi), soubeEm: emLoja(...VAZ.soube) };
    expect(valeParaOCaso(emLoja(...VAZ.fechou), c)).toBe(true);
    expect(valeParaOCaso(emLoja('2027-05-18', '21:49'), c)).toBe(false);
    expect(valeParaOCaso(null, c)).toBe(false);
    expect(valeParaOCaso(emLoja('2027-05-18', '08:00'), { ...c, foiEm: null })).toBe(true);
    expect(valeParaOCaso(emLoja('2027-05-17', '22:04'), { ...c, foiEm: null })).toBe(false);
  });
});

describe('o que o acesso alcançava', () => {
  it('o presidente alcança tudo; os outros, o que o perfil deles abre', () => {
    expect(alcancaPeloPerfil('presidente', null)).toEqual([...GRUPOS]);
    expect(alcancaPeloPerfil('gerente', perfilPadrao('gerente').permissoes)).toEqual(expect.arrayContaining(['clientes', 'conversas', 'equipe', 'candidatos']));
    expect(alcancaPeloPerfil('execucao', {})).toEqual([]);
    expect(alcancaPeloPerfil('execucao', { bot: true })).toEqual(['conversas']);
    expect(alcancaPeloPerfil('execucao', { pdv: true })).toEqual(['clientes']);
    expect(alcancaPeloPerfil('supervisao', { candidatos: false, admissoes: true })).toEqual(['equipe']);
    // Todo perfil de fábrica cabe na conta.
    for (const p of PERFIS_PADRAO) expect(alcancaPeloPerfil(p.nivel, p.permissoes).every((g) => GRUPOS.includes(g))).toBe(true);
  });
  it('o aparelho pareado, pelo que ele mostra sem ninguém entrar', () => {
    expect(alcancaPeloAparelho('pdv')).toEqual(['clientes']);
    expect(alcancaPeloAparelho('servidor_local')).toEqual(['clientes', 'equipe', 'notas']);
    expect([alcancaPeloAparelho('kds'), alcancaPeloAparelho(null), alcancaPeloAparelho('nao-existe')]).toEqual([[], [], []]);
  });
  it('quantas pessoas: a conversa e a nota são de cliente, e não somam de novo; o que alguém contou vale por cima', () => {
    const a = (p: Partial<Alcance>): Alcance => ({ ...SEM_ALCANCE, ...p });
    expect(quantasPessoas(SEM_ALCANCE)).toBeNull();
    expect(quantasPessoas(a({ clientes: 1204, conversas: 318, notas: 90 }))).toBe(1204);
    expect(quantasPessoas(a({ clientes: 1204, equipe: 9, candidatos: 14 }))).toBe(1227);
    expect(quantasPessoas(a({ conversas: 318 }))).toBe(318);
    expect(quantasPessoas(a({ notas: 90 }))).toBe(90);
    expect(quantasPessoas(a({ clientes: null, dito: 40 }))).toBe(40);
  });
});

describe('as perguntas da lei', () => {
  const doDesenho: Alcance = { ...SEM_ALCANCE, grupos: ['clientes', 'conversas'], clientes: VAZ.clientes, conversas: VAZ.conversas, saude: VAZ.saude };
  it('o peso de cada uma, com o que o Regem sabe do celular furtado', () => {
    const peso = (a: Alcance, oQue: 'aparelho' | 'pessoa_errada' = 'aparelho') => Object.fromEntries(PERGUNTAS.map((p) => [p, pesoDoFato(p, { oQue, alcance: a })]));
    // Igual ao desenho, menos a última: o Regem anota o que se muda, não o que se olha, e nunca diz sozinho que ninguém abriu.
    expect(peso(doDesenho)).toEqual({ prejudicar: 'pesa', saude: 'pesa', senha: 'pesa', muita_gente: 'pesa', idade: 'falta', cartao: 'ajuda', abriu: 'falta' });
    expect(peso(SEM_ALCANCE, 'pessoa_errada')).toEqual({ prejudicar: 'falta', saude: 'falta', senha: 'falta', muita_gente: 'falta', idade: 'falta', cartao: 'falta', abriu: 'falta' });
  });
  it('sem o dado, "falta saber": nunca "não"', () => {
    expect(pesoDoFato('saude', { oQue: 'aparelho', alcance: { ...doDesenho, saude: 0 } })).toBe('falta');
    expect(pesoDoFato('idade', { oQue: 'aparelho', alcance: { ...doDesenho, idade: 1 } })).toBe('pesa');
  });
  it('a resposta do presidente vale: "sim" pesa, "não" ajuda', () => {
    expect([pesoDaResposta('sim'), pesoDaResposta('nao')]).toEqual(['pesa', 'ajuda']);
  });
});
