import { avisoDaGorjeta } from './aviso-da-gorjeta';
import type { EventoDaGorjeta, Fechamento, RegraGravada } from './gorjeta.leitura';
import {
  lojaNaLista, lojaNaTela, mesesDaGorjeta, semLojaNaTela, situacaoDaLoja, versaoDasHoras, versaoDoMes, type LidoDaLoja, type LojaNaTela, type QuemOlha,
} from './gorjeta-na-tela';
import { dividirOMes, type NoPonto, type PessoaDoMes } from './mes-da-gorjeta';
import { tetoDaLoja } from './regras-da-gorjeta';

// As pessoas e os valores são os do protótipo (`mockups/regem-prazos-das-pessoas.html`, aba "Gorjeta").

const HOJE = '2026-12-28';
const TOTAL = 842_640;
const TAXA = {
  loja: { id: 'centro', nome: 'Loja Centro' }, total: TOTAL,
  formas: [{ forma: 'cartao', nome: 'Cartão', centavos: 712_830 }, { forma: 'pix', nome: 'Pix', centavos: 94_210 }, { forma: 'dinheiro', nome: 'Dinheiro', centavos: 35_600 }],
};
const REGRA: RegraGravada = { forma: 'horas', origem: 'convencao', retem: 0, em: '2026-12-28T12:00:00.000Z', por: 'Marina Dias' };
const PRESIDENTE: QuemOlha = { eu: 'marina', ehPresidente: true, comValores: true, podeGravar: true };
const GERENTE: QuemOlha = { eu: 'rita', ehPresidente: false, comValores: false, podeGravar: true };
const PELO_WHATSAPP = { contador: { nome: 'Paula Reis', whatsapp: '5521900000000' }, noPacote: false };

const bateu = (horas: number, mais: Partial<NoPonto> = {}): NoPonto => ({
  minutos: horas * 60, trabalhou: true, semBatida: false, incompleto: null, naSecullum: null, faltas: 0, abonados: 0, ...mais,
});
const gente = (id: string, nome: string, funcao: string, ponto: NoPonto): PessoaDoMes => ({
  id, nome, funcaoId: `f-${funcao}`, funcao, gerencia: funcao === 'Gerente', nivel: 'execucao', vinculo: 'clt', jaEntrouEm: null, ponto,
});
const EQUIPE = [
  gente('ana', 'Ana Souza', 'Cozinheira', bateu(84)), gente('bruno', 'Bruno Nunes', 'Auxiliar', bateu(182)), gente('carla', 'Carla Dias', 'Auxiliar', bateu(176)),
  gente('elisa', 'Elisa Prado', 'Garçom', bateu(171)), gente('helena', 'Helena Costa', 'Cozinheira', bateu(160)), gente('igor', 'Igor Matos', 'Auxiliar', bateu(182)),
  gente('otavio', 'Otávio Lima', 'Garçom', bateu(176)), gente('rita', 'Rita Alves', 'Gerente', bateu(180)),
];
const SEM_A_SAIDA = EQUIPE.map((p) => (p.id === 'helena' ? { ...p, ponto: bateu(150, { incompleto: 'sem a saída em 14 e 21/11' }) } : p));
const PONTOS = [['Cozinheira', 8], ['Auxiliar', 6], ['Garçom', 10]] as const;
const SEM_TETO = tetoDaLoja({ simples: true, clausula: null, conferida: false });
const COM_CLAUSULA = tetoDaLoja({ simples: true, clausula: 20, conferida: true });

const conta = (pessoas: PessoaDoMes[], regra = REGRA, teto = COM_CLAUSULA) => dividirOMes({
  mes: '2026-11', regra, teto, pessoas, total: TOTAL, deFora: new Set(), semPonto: null, funcoes: new Map(PONTOS.map(([f, pontos]) => [`f-${f}`, { entra: true, pontos }])),
});
const lido = (mais: Partial<LidoDaLoja> = {}): LidoDaLoja => ({
  loja: { id: 'centro', nome: 'Loja Centro', hoje: HOJE }, mes: '2026-11', lidoEm: '2026-12-28T13:06:00.000Z', regra: REGRA,
  noFisco: { teto: COM_CLAUSULA, aliquota: { efetiva: 8.5 } }, taxa: TAXA,
  agora: conta(EQUIPE), fechado: null, reaberto: null, eventos: [], para: PELO_WHATSAPP, pessoaVe: true, ...mais,
});
const evento = (acao: EventoDaGorjeta['acao'], mais: Partial<EventoDaGorjeta> = {}): EventoDaGorjeta => ({
  id: `e-${acao}`, acao, mes: '2026-11', fechamentoId: null, detalhe: {}, porId: 'marina', nome: 'Marina Dias', perfil: 'presidente', em: '2026-12-28T13:05:00.000Z', ...mais,
});
const fechado = (mais: Partial<NonNullable<LidoDaLoja['fechado']>> = {}): Partial<LidoDaLoja> => {
  const d = conta(EQUIPE);
  const f: Fechamento = {
    id: 'f1', loja: 'centro', mes: '2026-11', regra: REGRA, funcoes: [], entrou: TAXA.formas, total: TOTAL, fica: 0, dividido: TOTAL, pessoas: 7,
    em: '2026-12-28T13:05:00.000Z', porId: 'marina', por: 'Marina Dias',
  };
  return { fechado: { f, dentro: d.dentro, fora: d.fora, mudou: [], ...mais } };
};
const chaves = (t: LojaNaTela) => t.conferir.map((c) => c.chave);

describe('a situação de cada loja', () => {
  const de = (o: Partial<Parameters<typeof situacaoDaLoja>[0]>) => situacaoDaLoja({ mes: '2026-11', hoje: HOJE, temRegra: true, taxa: TOTAL, fechado: false, reaberto: false, ...o });

  it.each([
    ['fechada', { fechado: true }], ['em_curso', { mes: '2026-12' }], ['sem_taxa', { taxa: 0, temRegra: false }], ['sem_regra', { temRegra: false }], ['reaberta', { reaberto: true }],
    ['aberta', {}],
  ] as const)('%s', (situacao, o) => {
    expect(de(o)).toBe(situacao);
    expect(lojaNaLista({ id: 'centro', nome: 'Loja Centro' }, situacao)).toMatchObject({ nome: 'Loja Centro', situacao, rotulo: expect.stringMatching(/\w/) });
  });

  it('dá para ver o mês em curso e os 12 de antes dele', () => {
    const m = mesesDaGorjeta('2026-03-05');
    expect(m).toHaveLength(13);
    expect([m[0], m[1], m[12]]).toEqual([
      { mes: '2026-03', nome: 'Março de 2026' }, { mes: '2026-02', nome: 'Fevereiro de 2026' }, { mes: '2025-03', nome: 'Março de 2025' },
    ]);
  });
});

describe('o que o presidente vê', () => {
  it('a conta pronta: o que entrou, a parte de cada um e o que acontece ao fechar', () => {
    const t = lojaNaTela(lido(), PRESIDENTE);
    expect(t).toMatchObject({ situacao: 'pronta', topo: { tom: 'info', titulo: 'A conta de novembro está pronta', texto: 'Confira as horas e os pontos e feche com o PIN.' } });
    expect(t.entrou!.formas.map((f) => [f.nome, f.detalhe, f.centavos])).toEqual([
      ['Cartão', 'Vai para a folha', 712_830], ['Pix', 'Vai para a folha', 94_210], ['Dinheiro', 'A taxa paga no caixa também vai', 35_600],
    ]);
    expect(t.entrou).toMatchObject({ total: { centavos: TOTAL }, fica: null, dividir: { detalhe: '7 pessoas', centavos: TOTAL } });
    expect(t.divisao!.linhas.reduce((s, l) => s + l.centavos!, 0)).toBe(TOTAL);
    expect(t.divisao!.linhas[0]).toMatchObject({ nome: 'Ana Souza', funcao: 'Cozinheira', pontos: 8, horas: '84 h', pendente: false });
    expect(t.fechar).toEqual({
      titulo: 'Fechar a gorjeta de novembro?',
      linhas: [{ nome: 'Para a equipe', valor: 'R$ 8.426,40' }, { nome: 'Fica na loja', valor: 'Nada' }, { nome: 'Quantas pessoas', valor: '7' }],
      texto: 'A planilha vai a Paula Reis, pelo WhatsApp da loja. Cada pessoa passa a ver a parte dela. Para reabrir, só com o motivo.',
    });
    expect(t.versao).toMatch(/^[0-9a-f]{24}$/);
  });

  it('a parte que a regra deixa na loja aparece na conta e no diálogo', () => {
    const regra = { ...REGRA, retem: 20 };
    const t = lojaNaTela(lido({ regra, agora: conta(EQUIPE, regra) }), PRESIDENTE);
    expect(t.entrou!.fica).toEqual({ nome: 'Fica na loja', detalhe: '20%, para os encargos', centavos: -168_528 });
    expect(t.entrou!.dividir!.centavos).toBe(TOTAL - 168_528);
    expect(t.fechar!.linhas[1]).toEqual({ nome: 'Fica na loja', valor: 'R$ 1.685,28' });
    expect(t.regra!.detalhe).toContain('Ficam 20% na loja.');
  });

  it('com o pacote do contador ligado, a planilha vai dentro dele; sem ninguém para receber, fica para baixar', () => {
    const de = (para: LidoDaLoja['para']) => lojaNaTela(lido({ para }), PRESIDENTE).envio;
    expect(de({ ...PELO_WHATSAPP, noPacote: true })).toMatchObject({ como: 'pacote', podeMandar: false, onde: { texto: 'Financeiro › Pacote do contador', rota: '/financeiro?pacote=mes' } });
    expect(de({ contador: null, noPacote: false })).toMatchObject({ como: 'ninguem', texto: 'A planilha fica aqui para baixar: falta cadastrar o contador.' });
    expect(de({ contador: { nome: 'Paula Reis', whatsapp: null }, noPacote: false })!.texto).toBe('A planilha fica aqui para baixar: falta o WhatsApp de Paula Reis no cadastro.');
  });

  it('falta a saída de alguém: ninguém tem a parte, e não dá para fechar', () => {
    const t = lojaNaTela(lido({ agora: conta(SEM_A_SAIDA) }), PRESIDENTE);
    expect(t).toMatchObject({ situacao: 'falta', fechar: null, envio: null, topo: { tom: 'warn', titulo: 'Falta acertar 1 coisa para fechar novembro' } });
    expect(t.divisao!.linhas.every((l) => l.centavos === null)).toBe(true);
    expect(t.divisao!.linhas.find((l) => l.id === 'helena')).toMatchObject({ pendente: true, horas: '150 h', nota: 'Sem a saída em 14 e 21/11' });
    expect(t.conferir[0]).toMatchObject({ chave: 'ponto', titulo: 'As horas de Helena', falta: true, podeFicarFora: true, pessoaId: 'helena' });
  });

  it('quem não bateu nenhuma vez aparece sem a hora, e nunca com zero', () => {
    const semBater = EQUIPE.map((p) => (p.id === 'igor' ? { ...p, ponto: { ...bateu(0), trabalhou: false, semBatida: true } } : p));
    expect(lojaNaTela(lido({ agora: conta(semBater) }), PRESIDENTE).divisao!.linhas.find((l) => l.id === 'igor')).toMatchObject({ horas: null, pendente: true });
  });

  it('sem a regra, o Regem só soma: nenhuma parte, nenhuma sugestão', () => {
    const t = lojaNaTela(lido({ regra: null, agora: null }), PRESIDENTE);
    expect(t).toMatchObject({
      situacao: 'sem_regra', regra: null, divisao: null, fechar: null, versao: null, conferir: [], conferencia: null,
      topo: { titulo: 'Falta a regra para dividir', texto: 'Pode estar na convenção, num acordo da loja ou no contrato. Sem ela confirmada, o Regem só soma o que entrou.' },
    });
    expect(t.entrou).toMatchObject({ total: { centavos: TOTAL }, fica: null, dividir: null });
  });

  it('o mês em curso só soma até agora, e diz quando dá para fechar', () => {
    const t = lojaNaTela(lido({ mes: '2026-12', agora: null }), PRESIDENTE);
    expect(t).toMatchObject({ situacao: 'em_curso', divisao: null, fechar: null, topo: { titulo: 'Dezembro ainda não acabou', texto: 'Dá para fechar a partir de 01/01/2027.' } });
    expect(t.entrou!.total.detalhe).toBe('A taxa de serviço das contas de dezembro, até agora');
  });

  it('o mês sem taxa não tem o que dividir', () => {
    const t = lojaNaTela(lido({ taxa: null, agora: null }), PRESIDENTE);
    expect(t).toMatchObject({ situacao: 'sem_taxa', entrou: null, divisao: null, conferir: [], topo: { titulo: 'Nenhuma taxa de serviço em novembro' } });
  });

  it('o recado de 2027 diz a regra e o número da loja, com a fonte e o dia em que foi lida', () => {
    const c = lojaNaTela(lido(), PRESIDENTE).conferir.find((x) => x.chave === 'imposto')!;
    expect(c).toMatchObject({ falta: false, titulo: 'Repassar tudo tira a gorjeta da conta do imposto', fonte: { lidaEm: '2026-12-14' } });
    expect(c.texto).toContain('a partir de 01/01/2027');
    expect(c.texto).toContain('R$ 716,24');
    expect(chaves(lojaNaTela(lido({ noFisco: { teto: SEM_TETO, aliquota: null } }), PRESIDENTE))).toEqual([]);
  });
});

describe('o mês fechado', () => {
  it('mostra o retrato, para quem foi e o que mudou depois, sem mexer em nada', () => {
    const mudou = [{ texto: 'Igor Matos: 180 h no ponto de hoje. No fechamento, eram 182 h.', comValor: false }];
    const eventos = [
      evento('mandou', { fechamentoId: 'f1', detalhe: { para: 'Paula Reis', fase: 'foi' } }), evento('mandou', { fechamentoId: 'f1', detalhe: { para: 'Paula Reis', fase: 'comecou' } }),
      evento('fechou', { fechamentoId: 'f1', detalhe: { dividido: TOTAL, pessoas: 7 } }),
    ];
    const t = lojaNaTela(lido({ ...fechado({ mudou }), agora: conta(SEM_A_SAIDA), eventos }), PRESIDENTE);
    expect(t).toMatchObject({
      situacao: 'fechada', versao: null, fechar: null, conferencia: null,
      topo: { tom: 'ok', titulo: 'Novembro fechado', texto: 'Por você, hoje às 10:05. A planilha foi a Paula Reis hoje às 10:05.' },
      fechamento: { id: 'f1', podeReabrir: true, mudou: [mudou[0].texto], folha: null }, envio: { situacao: 'foi', podeMandar: true },
    });
    // A parte de cada um é a do fechamento, e não a de agora, que está sem a hora de uma pessoa.
    expect(t.divisao!.linhas.reduce((s, l) => s + l.centavos!, 0)).toBe(TOTAL);
    expect(t.historico.map((h) => h.texto)).toEqual(['Mandou a planilha a Paula Reis', 'Fechou novembro: R$ 8.426,40 para 7 pessoas']);
  });

  it('pergunta se foi para a folha, até alguém dizer que sim', () => {
    const com = (...eventos: EventoDaGorjeta[]) => lojaNaTela(lido({ ...fechado(), eventos }), PRESIDENTE);
    expect(chaves(com())).toEqual(['folha', 'imposto']);
    const ainda = com(evento('folha', { fechamentoId: 'f1', detalhe: { foi: false } }));
    expect(ainda.conferir[0].texto).toBe('Ela conta para férias, 13º, FGTS e INSS. Ainda não tinha ido. Anotado hoje às 10:05.');
    const foi = com(evento('folha', { fechamentoId: 'f1', detalhe: { foi: true } }), evento('folha', { fechamentoId: 'f1', detalhe: { foi: false } }));
    expect(chaves(foi)).toEqual(['imposto']);
    expect(foi.fechamento!.folha).toEqual({ foi: true, texto: 'Anotado hoje às 10:05.' });
  });

  it('a planilha e a resposta da folha de um fechamento antigo não valem para o novo', () => {
    const eventos = [evento('mandou', { fechamentoId: 'f0', detalhe: { fase: 'foi' } }), evento('folha', { fechamentoId: 'f0', detalhe: { foi: true } })];
    const t = lojaNaTela(lido({ ...fechado(), eventos }), PRESIDENTE);
    expect(t).toMatchObject({ envio: { situacao: 'nao_mandada', podeMandar: true, texto: 'A planilha ainda não foi à contabilidade.' }, fechamento: { folha: null } });
  });

  it('a planilha só "foi" com a resposta do WhatsApp gravada: a caminho, não foi e não dá para saber têm cada um a sua frase', () => {
    const de = (fase: string, em: string, motivo?: string) =>
      lojaNaTela(lido({ ...fechado(), eventos: [evento('mandou', { fechamentoId: 'f1', em, detalhe: { para: 'Paula Reis', fase, motivo } })] }), PRESIDENTE);
    expect(de('comecou', '2026-12-28T13:05:00.000Z').envio).toMatchObject({ situacao: 'mandando', podeMandar: false, texto: 'A planilha está indo para Paula Reis.' });
    const parou = de('comecou', '2026-12-28T13:00:00.000Z');
    expect(parou.envio).toMatchObject({ situacao: 'incerto', podeMandar: true });
    expect(parou.envio!.texto).toContain('Confira na conversa com Paula Reis antes de mandar de novo.');
    expect(parou.historico).toEqual([]);
    const naoFoi = de('nao_foi', '2026-12-28T13:05:00.000Z', 'O WhatsApp da loja não está ligado ao Regem.');
    expect(naoFoi.envio).toMatchObject({ situacao: 'nao_foi', podeMandar: true, texto: 'A planilha não foi. O WhatsApp da loja não está ligado ao Regem.' });
    expect(naoFoi.historico[0].texto).toBe('Tentou mandar a planilha a Paula Reis, e ela não foi');
  });

  it('reaberto: diz isso, com a conta pronta ou com o que falta', () => {
    const reaberto = { em: '2026-12-27T18:00:00.000Z', por: 'Marina Dias', motivo: 'A saída do Igor foi corrigida' };
    expect(lojaNaTela(lido({ reaberto }), PRESIDENTE).topo.titulo).toBe('Novembro foi reaberto, e a conta está pronta');
    expect(lojaNaTela(lido({ reaberto, agora: conta(SEM_A_SAIDA) }), PRESIDENTE).topo.texto).toMatch(/^Novembro foi reaberto ontem às 15:00\./);
  });
});

describe('o que o gerente vê', () => {
  const semValor = (t: LojaNaTela) => expect(JSON.stringify(t)).not.toMatch(/R\$|%|842640|centavos":-?\d/);
  const REABRIU = evento('reabriu', { detalhe: { motivo: 'Faltou o Igor' } });
  const MUDOU_A_REGRA = evento('regra', {
    mes: null, detalhe: { de: null, para: { forma: 'horas', origem: 'convencao', retem: 20 }, funcoes: [{ nome: 'Garçom', entra: true, pontos: 10 }, { nome: 'Gerente', entra: false, pontos: null }] },
  });

  it('as horas e os pontos, sem um valor em lugar nenhum da resposta', () => {
    const t = lojaNaTela(lido({ eventos: [REABRIU, MUDOU_A_REGRA] }), GERENTE);
    semValor(t);
    expect(t).toMatchObject({ entrou: null, versao: null, envio: null, fechar: null, conferencia: { pode: true, feita: null }, topo: { texto: 'Confira as horas e os pontos. Quem fecha é o presidente.' } });
    expect(t.divisao!.linhas[1]).toEqual({ id: 'bruno', nome: 'Bruno Nunes', funcao: 'Auxiliar', pontos: 6, horas: '182 h', nota: null, pendente: false, centavos: null });
    expect(t.conferir).toEqual([]);
    expect(t.historico.map((h) => h.texto)).toEqual(['Reabriu novembro', 'Confirmou a regra: horas × pontos da função, da convenção. Garçom: 10 pontos e Gerente não entra']);
  });

  it('o presidente lê o motivo da reabertura e quanto fica na loja', () => {
    const t = lojaNaTela(lido({ eventos: [REABRIU, MUDOU_A_REGRA] }), PRESIDENTE);
    expect(t.historico.map((h) => [h.texto, h.quem])).toEqual([
      ['Reabriu novembro: Faltou o Igor', 'você'],
      ['Confirmou a regra: horas × pontos da função, da convenção. Ficam 20% na loja. Garçom: 10 pontos e Gerente não entra', 'você'],
    ]);
  });

  it('a retenção acima do teto vira um recado sem número, e quem é sócio não aparece', () => {
    const regra = { ...REGRA, retem: 20 };
    const socio: PessoaDoMes = { ...gente('dono', 'Dono da Loja', 'Garçom', bateu(10)), nivel: 'presidente' };
    const agora = conta([...EQUIPE, socio], regra, SEM_TETO);
    const t = lojaNaTela(lido({ regra, agora }), GERENTE);
    semValor(t);
    expect(t.conferir).toEqual([expect.objectContaining({ chave: 'reter', titulo: 'A regra da loja', onde: null })]);
    expect(t.divisao!.fora.map((p) => p.nome)).toEqual(['Rita Alves']);
    expect(lojaNaTela(lido({ regra, agora }), PRESIDENTE).divisao!.fora.map((p) => p.nome)).toEqual(['Dono da Loja', 'Rita Alves']);
    // O que ele confere continua de pé: as horas e os pontos estão completos.
    expect(t.conferencia!.pode).toBe(true);
  });

  it('com hora faltando, ele não diz que conferiu; o que ele conferiu deixa de valer quando uma hora muda', () => {
    expect(lojaNaTela(lido({ agora: conta(SEM_A_SAIDA) }), GERENTE).conferencia!.pode).toBe(false);
    const viu = versaoDasHoras('2026-11', conta(EQUIPE));
    const eventos = [evento('conferiu', { porId: 'rita', nome: 'Rita Alves', perfil: 'gerente', detalhe: { versao: viu } })];
    expect(lojaNaTela(lido({ eventos }), GERENTE).conferencia!.feita).toEqual({ texto: 'Conferido por você, hoje às 10:05', mudou: false });
    const mudou = EQUIPE.map((p) => (p.id === 'igor' ? { ...p, ponto: bateu(180) } : p));
    expect(lojaNaTela(lido({ eventos, agora: conta(mudou) }), PRESIDENTE).conferencia!.feita).toEqual({ texto: 'Conferido por Rita Alves, gerente, hoje às 10:05', mudou: true });
  });

  it('do mês fechado, só o que mudou nas horas', () => {
    const mudou = [{ texto: 'A taxa de serviço de novembro agora soma R$ 9,00.', comValor: true }, { texto: 'Igor Matos: 180 h no ponto de hoje.', comValor: false }];
    const t = lojaNaTela(lido(fechado({ mudou })), GERENTE);
    semValor(t);
    expect(t.fechamento).toEqual({ id: 'f1', podeReabrir: false, mudou: ['Igor Matos: 180 h no ponto de hoje.'], folha: null });
    expect(t.conferir).toEqual([]);
  });

  it('com o ajuste ligado, vê a parte de cada um, e o que é só do presidente continua dele', () => {
    const t = lojaNaTela(lido({ eventos: [REABRIU] }), { ...GERENTE, comValores: true });
    expect(t.entrou!.total.centavos).toBe(TOTAL);
    expect(t.divisao!.linhas.every((l) => l.centavos! > 0)).toBe(true);
    expect(t).toMatchObject({ versao: null, envio: null, fechar: null, conferir: [], fechamento: null });
    expect(t.historico[0].texto).toBe('Reabriu novembro');
  });
});

describe('o aviso ao presidente', () => {
  const NA_TELA = 'Está em Pessoas › Prazos e sindicato › Gorjeta.';
  const avisar = (mais: Partial<LidoDaLoja> = {}) => avisoDaGorjeta(lojaNaTela(lido(mais), PRESIDENTE), { mes: '2026-11', fuso: null });
  const daEquipe = EQUIPE.map((p) => p.nome.split(' ')[0]);

  it('a conta pronta: o total, como se divide, como entrou e o que acontece ao fechar', () => {
    expect(avisar()).toEqual({
      chave: 'gorjeta:centro:2026-11', loja: 'centro', mes: '2026-11', momento: 'pronta', fuso: null, titulo: 'Loja Centro: a gorjeta de novembro está pronta para fechar',
      detalhe: [
        'São R$ 8.426,40, por horas e pontos, para 7 pessoas.', 'Entrou assim: cartão R$ 7.128,30, Pix R$ 942,10 e dinheiro R$ 356,00. Tudo vai para a folha.',
        'A planilha vai a Paula Reis, pelo WhatsApp da loja. Cada pessoa passa a ver a parte dela. Para reabrir, só com o motivo.', NA_TELA,
      ].join('\n\n'),
    });
  });

  it('com uma parte para a loja, diz quanto fica e quanto se divide', () => {
    const regra = { ...REGRA, retem: 20 };
    expect(avisar({ regra, agora: conta(EQUIPE, regra) })!.detalhe).toMatch(
      /^Entraram R\$ 8\.426,40\. Ficam na loja R\$ 1\.685,28, como a regra diz, e R\$ 6\.741,12 se dividem por horas e pontos, para 7 pessoas\.\n/,
    );
  });

  it('falta acertar: diz o quê, sem a conta de ninguém', () => {
    const a = avisar({ agora: conta(SEM_A_SAIDA) })!;
    expect(a).toMatchObject({ chave: 'gorjeta:centro:2026-11', momento: 'falta', titulo: 'Loja Centro: falta acertar a gorjeta de novembro' });
    expect(a.detalhe).toBe(
      `Entraram R$ 8.426,40 de taxa de serviço. A parte de cada um só sai com as horas e os pontos de todos.\n\nFalta acertar: as horas de Helena.\n\n${NA_TELA}`,
    );
  });

  it('sem a regra, um aviso só para a loja, que não diz quanto cabe a ninguém', () => {
    const a = avisar({ regra: null, agora: null })!;
    expect(a).toMatchObject({ chave: 'gorjeta:centro:regra', momento: 'regra', titulo: 'Loja Centro: falta a regra para dividir a gorjeta' });
    expect(a.detalhe).toContain('Sem a regra confirmada, eu só somo: não digo quanto cabe a ninguém.');
    expect(a.detalhe).not.toMatch(/pessoas\./);
  });

  it('o título nunca leva valor, e o texto nunca leva a parte de alguém', () => {
    const partes = conta(EQUIPE).dentro.map((p) => (p.centavos! / 100).toFixed(2).replace('.', ',').replace(/(\d)(\d{3},)/, '$1.$2'));
    expect(partes).toHaveLength(7);
    for (const a of [avisar()!, avisar({ agora: conta(SEM_A_SAIDA) })!, avisar({ regra: null, agora: null })!]) {
      expect(a.titulo).not.toMatch(/R\$|\.$/);
      expect(partes.filter((x) => a.detalhe.includes(x))).toEqual([]);
    }
    expect(daEquipe.filter((nome) => avisar()!.detalhe.includes(nome))).toEqual([]);
  });

  it.each([
    ['fechado', fechado()], ['em curso', { mes: '2026-12', agora: null }], ['sem taxa', { taxa: null, agora: null }],
  ])('o mês %s não pede nada', (_nome, mais) => {
    expect(avisar(mais)).toBeNull();
  });
});

describe('a versão do que a pessoa viu', () => {
  const l = lido();
  const deAgora = versaoDoMes(l, l.agora!);

  it.each([
    ['uma hora', { agora: conta(EQUIPE.map((p) => (p.id === 'ana' ? { ...p, ponto: bateu(85) } : p))) }],
    ['a taxa do mês', { taxa: { ...TAXA, total: TOTAL + 1 } }],
    ['a regra', { regra: { ...REGRA, retem: 10 } }],
    ['para quem a planilha vai', { para: { ...PELO_WHATSAPP, contador: { nome: 'Paula Reis', whatsapp: '5521911111111' } } }],
  ])('muda quando muda %s', (_nome, mais) => {
    const x = lido(mais);
    expect(versaoDoMes(x, x.agora!)).not.toBe(deAgora);
  });

  it('é a mesma na mesma conta', () => {
    expect(versaoDoMes(lido(), conta([...EQUIPE].reverse()))).toBe(deAgora);
  });
});

it('a venda e a pessoa sem loja são ditas, com o que cada uma é', () => {
  expect(semLojaNaTela(0, [])).toBeNull();
  expect(semLojaNaTela(1_250, ['Zeca Ramos'])).toBe('Fora da divisão de todas as lojas: R$ 12,50 de taxa em contas sem loja gravada e Zeca Ramos sem loja no cadastro.');
});
