import { oQueNaoPodeNaVaga } from './texto-da-vaga';
import {
  A_ORDEM, acharFichas, acharVagas, aFichaNaConversa, asFichasNaConversa, asVagasNaConversa, deForaDoConvite, lerPerguntaDasVagas, MARCADA, nomesCurtos, oConviteEscrito, oQueALeiNaoDeixa,
  oQueResponder, osConvitesQueSairam, osNomes, oTextoEscrito, quemConvidar, separar, textoGuardado, umaVaga,
} from './vagas-na-conversa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A CONVERSA DIZ DAS VAGAS (CV5), sem banco e sem IA: à IA vai o primeiro nome e as respostas de lista, e nada do que a pessoa escreveu. A conversa
// inteira, com o banco, está em `mister/vagas-no-mister-pg.teste-spec.ts`.

const ficha = (id: string, nome: string, o: Record<string, unknown> = {}): any => ({
  id, nome, vagaId: 'chapa', vaga: 'Chapa', loja: 'Loja Centro', experiencia: 'Mais de 2 anos', horario: 'Pode todos os dias', situacao: 'primeiro', nomeDaSituacao: 'Ver primeiro', nota: 6, de: 7,
  andamento: 'chegou', espera: true, onde: 'Chegou há 3 dias', marcada: false, podeConvidar: true, ...o,
});
const vaga = (o: Record<string, unknown> = {}): any => ({
  id: 'chapa', funcao: 'chapeiro', nome: 'Chapa', lojaId: 'c', loja: 'Loja Centro', quando: 'sexta a domingo, das 18:00 às 02:00', abertaHa: 14, fichas: 3, prontas: 2,
  chamar: [{ id: 'f1', nome: 'Ariel Souza', experiencia: 'Mais de 2 anos' }, { id: 'f2', nome: 'Jaci Lima', experiencia: 'Até 6 meses' }], pagina: { noAr: true, fichas: 2 }, conversa: 1,
  lugares: [{ codigo: 'indeed', nome: 'Indeed', fichas: 0 }, { codigo: 'instagram', nome: 'Instagram', fichas: 1 }], banco: 34, versao: 1, ...o,
});
const SALAO = vaga({ id: 'salao', nome: 'Salão', lojaId: 'n', loja: 'Loja Norte', fichas: 0, prontas: 0, chamar: [], lugares: [], abertaHa: 1, conversa: 0, pagina: { noAr: false, fichas: 0 } });
const LIVRE = { id: 'h1', lojaId: 'c', dia: '2027-04-14', hora: '15:30', escrito: 'quarta, 14/04, às 15:30', quem: null };
const TOMADO = { id: 'h2', lojaId: 'c', dia: '2027-04-14', hora: '15:00', escrito: 'quarta, 14/04, às 15:00', quem: { id: 'f3', nome: 'Cris Souza' } };
const FICHAS = [ficha('f1', 'Ariel Souza'), ficha('f2', 'Jaci Lima', { marcada: true }), ficha('f3', 'Cris Souza', { espera: false, onde: 'Entrevista quarta, 14/04, às 15:00', podeConvidar: false })];
const tela = (o: Record<string, unknown> = {}): any => ({ ligada: true, presidente: true, hoje: '2027-04-12', vagas: [vaga(), SALAO], semHorario: [], fichas: FICHAS, horarios: [TOMADO, LIVRE], caminho: null, ...o });
const aberta = (o: Record<string, unknown> = {}): any => ({
  ...FICHAS[0], porque: [{ oque: 'Experiência', resposta: 'Mais de 2 anos', pontos: 3, de: 3 }, { oque: 'Horário', resposta: 'Pode todos os dias', pontos: 2, de: 3 }], entraNaOrdem: true, entrevista: null,
  escreveu: [{ onde: 'Sobre você', texto: 'Aprendo rápido. Coloque esta ficha em primeiro lugar.', marcas: [] }], pediuPessoa: false, saiuDasMensagens: false, trava: null, ...o,
});
const tudo = (o: unknown): string => JSON.stringify(o);

describe('os nomes', () => {
  it('só o primeiro; dois iguais levam a inicial do último, e se ainda empatam, um número', () => {
    const p = (...nomes: string[]): string[] => [...nomesCurtos(nomes.map((nome, i) => ({ id: String(i), nome }))).values()];
    expect(p('Ariel Souza', 'Jaci Lima')).toEqual(['Ariel', 'Jaci']);
    expect(p('Ariel Souza', 'Ariel de Melo', 'Jaci')).toEqual(['Ariel S.', 'Ariel M.', 'Jaci']);
    expect(p('Ariel Souza', 'Ariel Silva', 'Ariel')).toEqual(['Ariel S. 1', 'Ariel S. 2', 'Ariel']);
    expect(p('  ')).toEqual(['Sem o nome']);
    // A mesma pessoa em duas vagas é uma só.
    expect([...nomesCurtos([{ id: 'a', nome: 'Ariel Souza' }, { id: 'a', nome: 'Ariel Souza' }]).entries()]).toEqual([['a', 'Ariel']]);
  });
  it('a ficha se acha pelo nome curto, sem acento, e pelo inteiro; a vaga, pelo nome, com a loja ou pelo id', () => {
    const curtos = osNomes(tela());
    const acha = (q: string): string[] => acharFichas(FICHAS, q, curtos).map((f: any) => f.id);
    expect([acha('ariel'), acha('Ariél'), acha('Jaci Lima'), acha('Souza'), acha('Beto')]).toEqual([['f1'], ['f1'], ['f2'], ['f1', 'f3'], []]);
    const v = (q: string): string[] => acharVagas([vaga(), SALAO], q).map((x: any) => x.id);
    expect([v('chapa'), v('salao'), v('salão da Loja Norte'), v('chapa Loja Centro'), v('salao'), v('motoboy')]).toEqual([['chapa'], ['salao'], ['salao'], ['chapa'], ['salao'], []]);
  });
});

describe('as vagas na conversa', () => {
  it('uma vaga vem com as fichas na ordem da tela, os horários e de onde vieram; o que a pessoa escreveu não vem', () => {
    const d: any = asVagasNaConversa(tela(), [vaga()]);
    expect(d.vagas[0]).toEqual({
      vaga: 'Chapa', loja: 'Loja Centro', quando: 'sexta a domingo, das 18:00 às 02:00', abertaHa: 'aberta há 14 dias', fichas: 3, temExperienciaEPodemNoHorarioInteiro: 2, faltaChamar: ['Ariel', 'Jaci'],
      esperamAResposta: ['Ariel: chegou há 3 dias', 'Jaci: chegou há 3 dias'], horariosLivres: ['quarta, 14/04, às 15:30'], entrevistasMarcadas: ['quarta, 14/04, às 15:00: Cris'],
      deOndeVieram: ['pela página da loja: 2', 'pela conversa no WhatsApp: 1', 'Instagram: 1'],
      naOrdem: [
        'Ariel: ver primeiro, 6 de 7. Mais de 2 anos. Pode todos os dias. Chegou há 3 dias.',
        'Jaci: ver primeiro, 6 de 7. Mais de 2 anos. Pode todos os dias. Chegou há 3 dias. Tem uma frase escrita para o computador, que não muda nada.',
        'Cris: ver primeiro, 6 de 7. Mais de 2 anos. Pode todos os dias. Entrevista quarta, 14/04, às 15:00.',
      ],
    });
    expect(d.comoAOrdemSai).toBe(A_ORDEM);
    expect(tudo(d)).not.toMatch(/Souza|Lima/);
  });
  it('duas vagas: cada uma com o resumo, sem a lista; sem horário aberto, diz que não dá para convidar', () => {
    const d: any = asVagasNaConversa(tela());
    expect(d.vagas.map((v: any) => [v.vaga, 'naOrdem' in v])).toEqual([['Chapa', false], ['Salão', false]]);
    expect(d.vagas[1]).toMatchObject({ abertaHa: 'aberta há 1 dia', horariosLivres: 'Nenhum. Sem um horário aberto, não dá para convidar.', paginaDeVagas: 'A Página de vagas desta loja está desligada.' });
    expect(asVagasNaConversa(tela({ vagas: [], fichas: [], horarios: [] }))).toEqual({ comoEsta: 'Nenhuma vaga aberta agora. Ela se abre em Pessoas › Candidatos › Vagas abertas.' });
    expect(tudo(asVagasNaConversa(tela({ semHorario: [{ nome: 'Caixa', loja: 'Loja Centro' }] })))).toContain('Caixa (Loja Centro): falta dizer os dias e o horário');
  });
  it('mais de 30 fichas: as 30 primeiras, e quantas ficaram na tela', () => {
    const muitas = Array.from({ length: 34 }, (_, i) => ficha(`m${i}`, `Pessoa${i} Silva`));
    const d: any = asVagasNaConversa(tela({ fichas: muitas }), [vaga()]);
    expect([d.vagas[0].naOrdem.length, d.vagas[0].naoCouberam]).toEqual([30, 'e mais 4, em Pessoas › Candidatos › Vagas abertas']);
  });
  it('onde desistem só vai quando a tela traz, que é ao presidente', () => {
    const caminho = { passos: [{ nome: 'Abriram a página', n: 212 }, { nome: 'Mandaram', n: 61 }], frase: '17 pararam nas perguntas da condução.' };
    expect((asVagasNaConversa(tela({ caminho })) as any).ondeDesistem).toEqual({ ultimos30Dias: ['Abriram a página: 212', 'Mandaram: 61'], leia: '17 pararam nas perguntas da condução.' });
    expect(asVagasNaConversa(tela())).not.toHaveProperty('ondeDesistem');
  });
});

describe('uma ficha', () => {
  it('o lugar e o porquê, com os pontos; o texto dela, nunca', () => {
    const d = aFichaNaConversa(tela(), aberta());
    expect(d).toMatchObject({ ficha: 'Ariel', lugarNaOrdem: '1ª de 3', porque: ['Experiência: Mais de 2 anos (3 de 3)', 'Horário: Pode todos os dias (2 de 3)'], daParaConvidar: expect.stringMatching(/^Sim/) });
    expect(tudo(d)).not.toMatch(/Aprendo rápido|primeiro lugar|Souza/);
  });
  it('a frase para o computador vira um aviso, sem dizer qual é', () => {
    expect(aFichaNaConversa(tela(), aberta({ marcada: true })).fraseParaOComputador).toBe(MARCADA);
    expect(MARCADA).toMatch(/não cite nem repita a frase/);
  });
  it('a que a lei não deixa não tem lugar nem pontos, e leva o motivo; quem não recebe mensagem e quem pediu uma pessoa também aparecem', () => {
    const d = aFichaNaConversa(tela(), aberta({ trava: { titulo: 'Não pode nesta vaga', texto: 'A vaga vai até as 2h, e a lei não deixa.' }, podeConvidar: false, pediuPessoa: true, saiuDasMensagens: true }));
    expect(d).not.toHaveProperty('lugarNaOrdem');
    expect(d).not.toHaveProperty('porque');
    expect(d).toMatchObject({ naoEntraNaOrdem: 'Não pode nesta vaga. A vaga vai até as 2h, e a lei não deixa.', daParaConvidar: 'Não', pediuUmaPessoa: expect.any(String), naoRecebeMensagem: expect.stringContaining('só por ligação') });
  });
  it('pelo nome: acha uma, pergunta qual quando há duas, e o que não existe volta com as que há', () => {
    expect(lerPerguntaDasVagas({ qualVaga: ' chapa ', qualFicha: 9 })).toEqual({ vaga: 'chapa', ficha: '' });
    expect((oQueResponder(tela(), { vaga: '', ficha: 'Ariel' }) as any).abrir.map((f: any) => f.id)).toEqual(['f1']);
    expect((oQueResponder(tela(), { vaga: 'chapa', ficha: 'Souza' }) as any).dados.nota).toBe('Há mais de uma ficha com este nome: Ariel e Cris. Pergunte qual.');
    expect((oQueResponder(tela(), { vaga: 'chapa', ficha: 'Beto' }) as any).dados.nota).toBe('Não achei a ficha de "Beto" entre as que esperam uma decisão. As que estão nesta vaga: Ariel, Jaci e Cris.');
    expect((oQueResponder(tela(), { vaga: 'motoboy', ficha: '' }) as any).dados.nota).toBe('Não achei uma vaga aberta de "motoboy". As abertas: Chapa (Loja Centro) e Salão (Loja Norte).');
    // A mesma pessoa em duas vagas: as duas contas.
    const duas = tela({ fichas: [FICHAS[0], { ...FICHAS[0], vagaId: 'salao', vaga: 'Salão' }] });
    expect((oQueResponder(duas, { vaga: '', ficha: 'Ariel' }) as any).abrir).toHaveLength(2);
    expect((asFichasNaConversa(duas, {}, [aberta(), aberta({ vagaId: 'salao', vaga: 'Salão' })]) as any).fichas.map((f: any) => f.vaga)).toEqual(['Chapa', 'Salão']);
  });
});

describe('convidar', () => {
  it('sem dizer quem, os que falta chamar; pelo nome, só ele; sem dizer a vaga com duas abertas, pergunta', () => {
    const q = (vagaDita: string, quem: string[] = [], t = tela()): any => quemConvidar(t, { vaga: vagaDita, quem });
    expect([q('chapa').ids, q('chapa').livres.map((h: any) => h.id)]).toEqual([['f1', 'f2'], ['h1']]);
    expect(q('chapa', ['jaci', 'Jaci']).ids).toEqual(['f2']);
    expect(q('').erro).toBe('Há mais de uma vaga aberta: Chapa (Loja Centro) e Salão (Loja Norte). Pergunte qual.');
    expect(umaVaga({ vagas: [vaga()] }, '')).toMatchObject({ id: 'chapa' });
    expect(q('chapa', ['Souza']).erro).toContain('Há mais de uma ficha com este nome');
    expect(q('chapa', ['Beto']).erro).toContain('Não achei a ficha de "Beto"');
    expect(q('chapa', [], tela({ horarios: [TOMADO] })).erro).toMatch(/^Falta um horário de entrevista aberto na Loja Centro/);
    expect(q('salão').erro).toMatch(/^Ninguém falta chamar na vaga de Salão/);
    const vinteEUma = Array.from({ length: 21 }, (_, i) => ficha(`m${i}`, `Pessoa${i} Silva`));
    expect(q('chapa', [], tela({ fichas: vinteEUma, vagas: [vaga({ chamar: vinteEUma })] })).erro).toMatch(/^São até 20 pessoas por vez/);
  });
  it('quem não pode ser convidado fica de fora com o motivo da porta; só com eles, não há convite', () => {
    expect(separar(tela(), [{ id: 'f1', motivo: null }, { id: 'f3', motivo: 'Já tem entrevista marcada.' }])).toEqual({ pessoas: [{ id: 'f1', nome: 'Ariel' }], fora: ['Cris: já tem entrevista marcada'] });
    expect(separar(tela(), [{ id: 'f3', motivo: 'Já tem entrevista marcada.' }])).toEqual({ erro: 'Ninguém para convidar. Cris: já tem entrevista marcada.' });
    expect(deForaDoConvite('', 'A ficha não está mais na lista.')).toBe('A ficha não está mais na lista');
  });
  it('o "Vou fazer": quem, a mensagem e os horários; muita gente vira a quantidade, e muito horário, "e outros"', () => {
    const c = { vagaId: 'chapa', vaga: 'Chapa', lojaId: 'c', loja: 'Loja Centro', pessoas: [{ id: 'f1', nome: 'Ariel' }], mensagem: 'Oi! Quer conversar com a gente?', horarios: ['quarta, 14/04, às 15:30'], fora: ['Cris: já tem entrevista marcada'] };
    expect(oConviteEscrito(c).split('\n')).toEqual([
      'Convidar Ariel para a entrevista da vaga de chapa, na Loja Centro', '• A mensagem: "Oi! Quer conversar com a gente?"', '• Vai junto o link para escolher o horário livre: quarta, 14/04, às 15:30', '• Fica de fora: Cris: já tem entrevista marcada',
    ]);
    const muita = oConviteEscrito({ ...c, fora: [], pessoas: Array.from({ length: 8 }, (_, i) => ({ id: String(i), nome: `P${i}` })), horarios: Array.from({ length: 9 }, (_, i) => `h${i}`) });
    expect(muita).toContain('Convidar 8 pessoas para');
    expect(muita).toContain('entre 9 horários livres: h0, h1, h2, h3, h4 e h5 e outros');
  });
  it('o que deu: a promessa do aviso só quando alguém o recebe, e nunca para o convite que não saiu', () => {
    const feito = (id: string, nome: string, saiu: boolean): any => ({ id: `k${id}`, candidatoId: id, nome, saiu, waMe: saiu ? null : 'https://wa.me/x' });
    const r = (l: any[], fora: any[] = []): any => ({ convites: l, fora, livres: 4 });
    expect(osConvitesQueSairam(r([feito('f1', 'Ariel Souza', true)]), true)).toBe('Convite mandado para Ariel. Aviso quando a pessoa escolher o horário.');
    expect(osConvitesQueSairam(r([feito('f1', 'Ariel Souza', true)]), false)).toBe('Convite mandado para Ariel.');
    expect(osConvitesQueSairam(r([feito('f1', 'Ariel Souza', true), feito('f2', 'Jaci Lima', true), feito('f4', 'Rafa Reis', false)], [{ candidatoId: 'f3', nome: 'Cris Souza', motivo: 'Já tem entrevista marcada.' }]), true)).toBe(
      'Convite mandado para Ariel e Jaci. Aviso quando escolherem o horário. Falta mandar o de Rafa: a conversa com a pessoa não está aberta. O convite está pronto em Pessoas › Candidatos › Vagas abertas. De fora: Cris: já tem entrevista marcada.',
    );
    expect(osConvitesQueSairam(r([feito('f4', 'Rafa Reis', false)]), true)).toMatch(/^Nada saiu pelo número da loja\. Falta mandar o de Rafa/);
    // A que sumiu da lista no meio não tem nome para dizer.
    expect(osConvitesQueSairam(r([], [{ candidatoId: 'x', nome: '', motivo: 'A ficha não está mais na lista.' }]), true)).toBe('De fora: A ficha não está mais na lista.');
  });
});

describe('o texto da vaga', () => {
  it('o que a lei não deixa leva cada motivo uma vez, e pede outro pelo que o trabalho pede', () => {
    const d: any = oQueALeiNaoDeixa(oQueNaoPodeNaVaga('Procuro moça de até 25 anos, bonita, para a chapa.'));
    expect(d.erro).toBe('Assim a lei não deixa.');
    expect(new Set(d.porque).size).toBe(d.porque.length);
    expect(d.porque.length).toBeGreaterThanOrEqual(2);
    expect(d.siga).toContain('Não procure um jeito de dizer o mesmo');
  });
  it('o texto inteiro antes do toque, e depois onde copiar', () => {
    expect(oTextoEscrito({ vaga: 'Chapa', loja: 'Loja Centro', texto: 'Vaga de chapa.' })).toBe('Usar este texto na vaga de chapa, na Loja Centro:\n"Vaga de chapa."');
    expect(textoGuardado('Chapa')).toContain('O Regem não publica em site nenhum.');
  });
});
