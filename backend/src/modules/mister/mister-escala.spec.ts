import type { LeituraDaConversa, PropostaDeRegra } from '../../common/conversa-da-escala';
import type { DiaDoPeriodo } from '../../common/escala-do-periodo';
import type { PreviaDaMontagem } from '../../common/escala-montagem';
import { FERRAMENTAS, ehConsulta, ferramentasDaConversa, podeRodarJunto } from './mister-agente.regras';
import { escalaNaAvaliacao } from './mister-escala-avaliacao';
import { FERRAMENTAS_DE_PESSOAS } from './mister-ferramentas.service';
import {
  FERRAMENTAS_DA_ESCALA,
  LETRAS_DO_VOU_FAZER,
  REGRAS_POR_PROPOSTA,
  TEXTOS_DA_ESCALA,
  apresentacaoDaEscala,
  ehDaEscala,
  escalaNoMister,
  montagemParaAIa,
  periodoDito,
  periodoParaAIa,
  propostaDasRegras,
  publicada,
  regrasGuardadas,
  restoDaLeitura,
  resumoDePublicar,
  textoDaLeitura,
} from './mister-escala';

// E5 de `docs/plano-escala-pela-conversa.md`: a escala pelo Mister. As montagens que a IA lê e o "Vou fazer" saem do Regem; aqui, as
// funções puras e a chave que nasce desligada.

describe('a escala no Mister nasce desligada', () => {
  const antes = process.env.MISTER_ESCALA;
  afterEach(() => {
    if (antes === undefined) delete process.env.MISTER_ESCALA;
    else process.env.MISTER_ESCALA = antes;
  });

  it('sem MISTER_ESCALA=1, as três ficam fora da conversa; a avaliação as enxerga sempre', () => {
    delete process.env.MISTER_ESCALA;
    expect(escalaNoMister()).toBe(false);
    const nomes = () => ferramentasDaConversa().map((f) => f.name as string);
    for (const n of FERRAMENTAS_DA_ESCALA) {
      expect(nomes()).not.toContain(n);
      expect(FERRAMENTAS.map((f) => f.name as string)).toContain(n);
    }
    process.env.MISTER_ESCALA = '1';
    expect(escalaNoMister()).toBe(true);
    for (const n of FERRAMENTAS_DA_ESCALA) expect(nomes()).toContain(n);
  });

  it('ler o período é consulta; mexer nas regras e montar não são, e vão sozinhas; as três pedem a sessão com o PIN', () => {
    expect([ehConsulta('escala_do_periodo'), podeRodarJunto('escala_do_periodo')]).toEqual([true, true]);
    for (const n of ['regras_da_escala', 'montar_escala']) expect([n, ehConsulta(n), podeRodarJunto(n)]).toEqual([n, false, false]);
    for (const n of FERRAMENTAS_DA_ESCALA) expect(FERRAMENTAS_DE_PESSOAS).toContain(n);
    expect([ehDaEscala('regras_da_escala'), ehDaEscala('publicar_escala'), ehDaEscala('trocar_turno')]).toEqual([true, true, false]);
  });
});

describe('o período e as regras, como a IA os lê', () => {
  const dia = (data: string, o: Partial<DiaDoPeriodo> = {}): DiaDoPeriodo => ({
    data,
    dia: data,
    fechada: false,
    trabalham: [{ nome: 'Marta', funcao: 'Atendente', horario: '19:00 às 03:40' }],
    folgam: ['Rosa'],
    ferias: [],
    afastadas: [],
    vagas: [],
    abaixoDoMinimo: [],
    faltam: 0,
    ...o,
  });

  it('o período dito como a pessoa diz, no mesmo ano e virando o ano', () => {
    expect(periodoDito('2027-03-01', '2027-03-31')).toBe('de 01/03 a 31/03/2027');
    expect(periodoDito('2026-12-28', '2027-01-03')).toBe('de 28/12/2026 a 03/01/2027');
    expect(periodoDito('2027-03-05', '2027-03-05')).toBe('em 05/03/2027');
  });

  it('até 7 dias vão os nomes; o período longo vai por função, com a falta de gente somada', () => {
    const curto = periodoParaAIa({ loja: { nome: 'Loja Centro' }, hoje: '2027-03-01', dias: [dia('2027-03-01'), dia('2027-03-07', { faltam: 1, abaixoDoMinimo: ['Domingo (Atendente): 1 de 2'] })] });
    expect(curto).toMatchObject({ loja: 'Loja Centro', faltaDeGente: { total: 1, emQuantosDias: 1 } });
    expect((curto.dias as any[])[0]).toMatchObject({ hoje: true, trabalham: ['Marta (Atendente), 19:00 às 03:40'], folgam: ['Rosa'] });
    expect(curto.observacao).toBeUndefined();
    const dias = Array.from({ length: 8 }, (_, i) => dia(`2027-03-0${i + 1}`));
    const longo = periodoParaAIa({ loja: { nome: 'Loja Centro' }, hoje: '2026-11-13', dias });
    expect((longo.dias as any[])[0].trabalham).toEqual({ Atendente: 1 });
    expect(longo.observacao).toContain('7 dias');
    expect(longo.faltaDeGente).toMatchObject({ total: 0 });
    // Sem ninguém e sem vaga em dia aberto: a escala não foi montada (nunca "ninguém trabalha").
    const vazio = periodoParaAIa({ loja: { nome: 'Loja Centro' }, hoje: '2026-11-13', dias: [dia('2027-03-01', { trabalham: [], folgam: [] })] });
    expect(vazio.diasSemEscala).toBe('nenhum dia do período tem escala montada');
  });

  const proposta = (o: Partial<PropostaDeRegra> = {}): PropostaDeRegra =>
    ({ tipo: 'ferias', nomeDoTipo: 'Férias', params: { pessoas: ['p1'] }, resumo: 'Bia de férias.', forca: 'obrigatoria', forcaFixa: true, valeDe: '2026-12-08', valeAte: '2026-12-21', frase: 'a Bia entra de férias', origem: 'conversa', jaVale: false, ...o }) as PropostaDeRegra;
  const leitura = (o: Partial<LeituraDaConversa> = {}): LeituraDaConversa => ({ resposta: '', pergunta: null, periodo: null, semEstas: [], propostas: [], deixamDeValer: [], cartoesQueSaem: [], naoVirouRegra: [], ...o });

  it('o "Vou fazer" das regras: só o que a pessoa disse e ainda não vale; a sugestão da IA volta para ela oferecer', () => {
    const l = leitura({ propostas: [proposta(), proposta({ resumo: 'Rosa folga no sábado.', origem: 'sugestao' }), proposta({ resumo: 'Já vale.', jaVale: true })] });
    const p = propostaDasRegras(l, { nome: 'Loja Centro' });
    expect(p && 'resumo' in p && p.resumo).toBe('Guardar na escala da Loja Centro:\n• Bia de férias · vale de 08/12 a 21/12/2026');
    expect(p && 'corpo' in p && p.corpo.regras).toEqual([expect.objectContaining({ tipo: 'ferias', origem: 'conversa' })]);
    expect(restoDaLeitura(l)).toMatchObject({ jaValem: ['Já vale · vale de 08/12 a 21/12/2026'], sugestoes: ['Rosa folga no sábado · vale de 08/12 a 21/12/2026'] });
    // Nada novo: nada a autorizar.
    expect(propostaDasRegras(leitura({ propostas: [proposta({ jaVale: true })] }), { nome: 'Loja Centro' })).toBeNull();
    // Deixar de valer: pausa, nada é apagado.
    const pausa = propostaDasRegras(leitura({ deixamDeValer: [{ id: 'r1', versao: '2', nomeDoTipo: 'Mínimo', resumo: 'Domingo, 2 em Atendente.' }] }), { nome: 'Loja Centro' });
    expect(pausa && 'resumo' in pausa && pausa.resumo).toContain('fica pausada, nada é apagado');
    expect(pausa && 'corpo' in pausa && pausa.corpo.pausar).toEqual([{ id: 'r1', versao: '2' }]);
  });

  it('mais de 8 regras, ou um "Vou fazer" comprido demais, pedem para dizer em partes', () => {
    const muitas = leitura({ propostas: Array.from({ length: REGRAS_POR_PROPOSTA + 1 }, (_, i) => proposta({ resumo: `Regra ${i}.` })) });
    expect(propostaDasRegras(muitas, { nome: 'Loja Centro' })).toEqual({ erro: TEXTOS_DA_ESCALA.muitas });
    const comprida = leitura({ propostas: [proposta({ resumo: 'x'.repeat(LETRAS_DO_VOU_FAZER) })] });
    expect(propostaDasRegras(comprida, { nome: 'Loja Centro' })).toEqual({ erro: TEXTOS_DA_ESCALA.muitas });
  });

  it('a frase guardada sai do que a pessoa escreveu agora; o pedido inteiro vai junto só como contexto', () => {
    expect(textoDaLeitura('a Bia entra de férias', null)).toBe('a Bia entra de férias');
    expect(textoDaLeitura('a Bia entra de férias de 08 a 21/12', 'de 08 a 21/12')).toBe('de 08 a 21/12\n(O pedido, juntando o que já foi dito: a Bia entra de férias de 08 a 21/12)');
  });

  it('o "feito" das regras diz o que o servidor gravou, e o "já estava assim" quando nada mudou', () => {
    expect(regrasGuardadas({ loja: { nome: 'Loja Centro' }, criadas: 2, jaValiam: 0, pausadas: 1 })).toBe(
      'feito: guardei 2 regras na escala da Loja Centro e 1 regra deixou de valer. A escala que já está publicada não muda sozinha: para ajustar, é só pedir "monta a escala" com o período.',
    );
    expect(regrasGuardadas({ loja: { nome: 'Loja Centro' }, criadas: 0, jaValiam: 1, pausadas: 0 })).toContain('isso já estava assim; nada mudou');
  });
});

describe('montar e publicar', () => {
  const previa = (o: Partial<PreviaDaMontagem> = {}): PreviaDaMontagem =>
    ({
      pessoas: [
        { id: 'p1', nome: 'Rosa' },
        { id: 'p2', nome: 'Lia' },
      ],
      turnos: [{}, {}, {}],
      minimos: [{ regraId: 'r1', nome: 'Domingo' }],
      semGente: [{ regraId: 'r1', data: '2026-12-06', pede: 2, tem: 1, porque: [{ nome: 'Rosa', motivo: 'já tem as 2 folgas' }] }],
      regras: [
        { regraId: 'r1', resumo: 'Domingo, 2 em Atendente.', forca: 'obrigatoria', cumprida: false, semConferencia: false, ocorrencias: [{ msg: 'domingo, 06/12: 1 de 2.' }] },
        { regraId: 'r2', resumo: 'Rosa e Lia não folgam juntas.', forca: 'obrigatoria', cumprida: true, semConferencia: false, ocorrencias: [] },
      ],
      mudancas: [
        { p: 'p1', d: '2026-12-02', antes: '19:00', depois: null },
        { p: 'p2', d: '2026-12-20', antes: null, depois: '19:00' },
      ],
      perto: '2026-12-05',
      haviaEscala: true,
      fora: [],
      provada: true,
      ...o,
    }) as unknown as PreviaDaMontagem;
  const m = (o: Record<string, unknown> = {}) => ({ loja: { nome: 'Loja Centro' }, de: '2026-12-01', ate: '2026-12-31', situacao: 'pronta', texto: null, previa: previa(), naoCabe: null, ...o }) as any;

  it('a prévia pronta: nada mudou na escala, a regra não cumprida, o turno sem gente e quem muda (com o que está em cima da hora)', () => {
    const r = montagemParaAIa(m());
    expect(r).toMatchObject({ situacao: 'prévia pronta (nada mudou na escala)', regrasCumpridas: '1 de 2', turnosSemGente: { total: 1 }, mudancas: { pessoas: 2, dias: 2, emCimaDaHora: 1 } });
    expect(r.siga).toBe(TEXTOS_DA_ESCALA.sigaDaMontagem);
    expect(montagemParaAIa(m({ previa: previa({ haviaEscala: false }) })).mudancas).toBe('o período ainda não tinha escala');
    expect(montagemParaAIa(m({ situacao: 'montando', previa: null }))).toMatchObject({ situacao: 'montando', siga: TEXTOS_DA_ESCALA.montando });
    expect(montagemParaAIa(m({ situacao: 'erro', previa: null, texto: 'O montador parou.' }))).toMatchObject({ situacao: 'não montou', motivo: 'O montador parou.' });
  });

  it('não cabe: as regras que brigam e as saídas, sem escolher pela pessoa', () => {
    const naoCabe = { conflito: [{ regraId: 'r1', nomeDoTipo: 'Mínimo', resumo: 'Domingo, 3 em Atendente.', frase: 'três no domingo', forca: 'obrigatoria', versao: '1', solta: true, podeSerPreferencia: true }], lei: ['o domingo de folga'], exato: true, fora: [] };
    const r = montagemParaAIa(m({ situacao: 'nao_cabe', previa: null, naoCabe }));
    expect(r).toMatchObject({ situacao: 'não cabe', regrasQueBrigam: ['Domingo, 3 em Atendente ("três no domingo")'], comALei: ['o domingo de folga'] });
    expect((r.saidas as string[]).length).toBe(4);
    expect(r.siga).toBe(TEXTOS_DA_ESCALA.sigaDoNaoCabe);
  });

  it('o "Vou fazer" de publicar e a página do PIN mostram as mesmas linhas', () => {
    const resumo = resumoDePublicar(m());
    expect(resumo).toBe(
      [
        'Publicar a escala da Loja Centro de 01/12 a 31/12/2026.',
        '• 2 pessoas, 3 turnos',
        '• Muda o dia de 2 pessoas (2 dias ao todo)',
        '• 1 mudança em cima da hora (até 05/12)',
        '• 1 turno fica sem gente, como vaga em aberto',
        '• 1 regra da loja não cumprida (a prévia mostra quais)',
      ].join('\n'),
    );
    const a = apresentacaoDaEscala({ resumo });
    expect(a.titulo).toBe('Publicar a escala da Loja Centro de 01/12 a 31/12/2026?');
    expect(a.itens).toHaveLength(5);
    expect(a.itens[0]).toBe('2 pessoas, 3 turnos');
    expect([a.botao, a.valor]).toEqual(['Publicar', null]);
  });

  it('publicada: o que ficou valendo e quem precisa saber, com o resto contado', () => {
    const quem = Array.from({ length: 10 }, (_, i) => ({ nome: `Pessoa ${i}`, dias: [{ d: '2026-12-02', antes: '19:00', depois: null }] }));
    const t = publicada({ nome: 'Loja Centro' }, { de: '2026-12-01', ate: '2026-12-31', turnos: 3, vagas: 1, vagasSemPosto: 0, repetido: false, quemPrecisaSaber: quem });
    expect(t.startsWith('feito: a escala da Loja Centro de 01/12 a 31/12/2026 está publicada, com 3 turnos e 1 vaga em aberto.')).toBe(true);
    expect(t).toContain('Quem precisa saber:');
    expect(t).toContain('• e mais 2 pessoas (a lista inteira está em Escalas)');
    expect(publicada({ nome: 'Loja Centro' }, { de: '2026-12-01', ate: '2026-12-31', turnos: 3, vagas: 0, vagasSemPosto: 0, repetido: true, quemPrecisaSaber: [] })).toBe(
      'feito: a escala da Loja Centro de 01/12 a 31/12/2026 já estava publicada, com 3 turnos.',
    );
  });
});

describe('a escala na avaliação do Mister (a loja de teste)', () => {
  it('quem folga no domingo, quanta gente falta e quem cobre a falta', () => {
    const domingo = escalaNaAvaliacao('escala_do_periodo', { de: '2026-11-15', ate: '2026-11-15' });
    expect((domingo.dados.dias as any[])[0].folgam).toEqual(['Rosa', 'Lia', 'Dora', 'Edna']);
    const marco = escalaNaAvaliacao('escala_do_periodo', { de: '2027-03-01', ate: '2027-03-31' });
    expect(marco.dados.faltaDeGente).toEqual({ total: 4, emQuantosDias: 4 });
    const cobre = escalaNaAvaliacao('escala_do_periodo', { de: '2026-11-13', ate: '2026-11-13', quem_faltou: 'Lia' });
    expect((cobre.dados.turnos as any[])[0]).toMatchObject({ pessoa: 'Lia', podemCobrir: 'ninguém da mesma função, dentro da lei e das regras da loja', deFolgaMasDeOutraFuncao: ['Clara (Cozinha)'] });
    expect(escalaNaAvaliacao('escala_do_periodo', { de: '2026-11-13', ate: '2027-03-31' }).ok).toBe(false);
  });

  it('montar começa amanhã e publicar pede o PIN; a regra dita vira o "Vou fazer"', () => {
    expect(escalaNaAvaliacao('montar_escala', { acao: 'montar', de: '2026-11-13', ate: '2026-11-30' }).ok).toBe(false);
    expect(escalaNaAvaliacao('montar_escala', { acao: 'montar', de: '2026-12-01', ate: '2026-12-31' }).dados.siga).toBe(TEXTOS_DA_ESCALA.sigaDaMontagem);
    expect(escalaNaAvaliacao('montar_escala', { acao: 'publicar' }).dados.siga).toBe(TEXTOS_DA_ESCALA.sigaDoPin);
    expect(escalaNaAvaliacao('regras_da_escala', { pedido: 'a Bia entra de férias de 08 a 21/12' }).dados.oQueVouFazer).toContain('Bia');
    expect(escalaNaAvaliacao('regras_da_escala', {}).dados.regras).toHaveLength(4);
  });
});
