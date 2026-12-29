import { contaDaPessoa, contaDoCurso, faixaDaEquipe, junta, oQueFalta, regraDaEquipe, regraDoEstado, topoDaPessoa, type Curso, type PessoaDaCozinha } from './equipe-contas';

// A PROVA DAS CONTAS DA EQUIPE: as 12 pessoas do script do protótipo (`GENTE`), no HOJE do desenho (19/01/2027), com a Loja Centro no Rio
// (só a regra nacional) e a Loja Norte em Campinas (a de São Paulo começa em 01/02/2027). Os textos são os que o desenho mostra.

const HOJE = '2027-01-19';
const COM_PAPEL = true;
const curso = (dia: string, horas: number, certificado = !COM_PAPEL): Curso => ({ dia, horas, certificado });
interface Gente extends PessoaDaCozinha {
  nome: string;
}
const pessoa = (nome: string, feito: Curso | null, exame: string | null, responde = false): Gente => ({ nome, responde, cursos: feito ? [feito] : [], exame, mesesDoExame: 12 });

const CENTRO: Gente[] = [
  pessoa('Bia', null, '2026-11-03'),
  pessoa('Téo', curso('2026-01-24', 2), '2026-08-19'),
  pessoa('Marina', curso('2026-04-10', 12, COM_PAPEL), '2026-08-19', true),
  pessoa('Rafael', curso('2026-06-02', 2), '2026-08-19'),
  pessoa('Ana', curso('2026-06-02', 2), '2026-08-19'),
];
const NORTE: Gente[] = [
  pessoa('Diego', null, '2026-09-14'),
  pessoa('Luana', null, null),
  pessoa('Igor', curso('2026-06-18', 4, COM_PAPEL), '2026-07-01'),
  pessoa('Bruna', curso('2026-05-20', 8, COM_PAPEL), '2026-02-03'),
  pessoa('Paulo', curso('2026-03-12', 8, COM_PAPEL), '2026-08-05', true),
  pessoa('Sofia', curso('2026-05-20', 8, COM_PAPEL), '2026-10-02'),
  pessoa('Caíque', curso('2026-05-20', 8, COM_PAPEL), '2026-10-02'),
];
const RIO = regraDaEquipe('RJ', HOJE, 12);
const SP = regraDaEquipe('SP', HOJE, 12);
const lista = (gente: Gente[], r: typeof RIO) =>
  gente.map((g) => {
    const c = contaDaPessoa(g, r, HOJE);
    return [g.nome, c.curso.texto, c.exame.texto, c.situacao];
  });

describe('as contas da equipe: as pessoas do protótipo', () => {
  it('Loja Centro, na regra nacional', () => {
    expect(lista(CENTRO, RIO)).toEqual([
      ['Bia', 'Sem o treino', '03/11/2026', 'falta'],
      ['Téo', 'Refazer até 24/01', '19/08/2026', 'vence'],
      ['Marina', '10/04/2026, 12 horas', '19/08/2026', 'ok'],
      ['Rafael', '02/06/2026, 2 horas', '19/08/2026', 'ok'],
      ['Ana', '02/06/2026, 2 horas', '19/08/2026', 'ok'],
    ]);
  });

  it('Loja Norte, com a regra de São Paulo que ainda vai começar', () => {
    expect(SP.curso?.comeca).toEqual({ dia: '2027-02-01', faltam: 13 });
    expect(lista(NORTE, SP)).toEqual([
      ['Diego', 'Sem o curso', '14/09/2026', 'falta'],
      ['Luana', 'Sem o curso', 'Sem a data', 'falta'],
      ['Igor', 'Só 4 das 8 horas', '01/07/2026', 'falta'],
      ['Bruna', '20/05/2026, 8 horas', 'Até 03/02/2027', 'vence'],
      ['Paulo', '12/03/2026, 8 horas', '05/08/2026', 'ok'],
      ['Sofia', '20/05/2026, 8 horas', '02/10/2026', 'ok'],
      ['Caíque', '20/05/2026, 8 horas', '02/10/2026', 'ok'],
    ]);
  });

  it('as sete linhas do que falta para 01/02, na ordem do desenho', () => {
    const contas = NORTE.map((g) => ({ g, c: contaDaPessoa(g, SP, HOJE) }));
    const linhas = oQueFalta({
      procedimentos: { paraAssinar: 5, comRascunho: 4 },
      semCurso: contas.filter((x) => x.c.curso.situacao === 'falta').map((x) => x.g.nome),
      semExame: contas.filter((x) => x.c.exame.situacao !== 'ok').map((x) => x.g.nome),
      semResposta: 0,
      pratosSemAviso: 5,
      etiquetasAcima: { quantas: 5, jaValem: true },
      pacote: { frase: false },
      pias: { total: 3, semCartaz: 1 },
    });
    expect(linhas.map((l) => [l.titulo, l.detalhe])).toEqual([
      ['5 procedimentos para assinar', '4 com o rascunho pronto'],
      ['O curso de 3 pessoas', 'Diego, Luana e Igor'],
      ['A data do exame de 2 pessoas', 'Luana e Bruna'],
      ['5 pratos sem o aviso completo', 'Em Cadastros › Cardápio'],
      ['5 etiquetas com prazo a mais', 'Isso já vale hoje'],
      ['O lacre e a frase no pacote', 'Um ajuste e o lacre comprado'],
      ['O cartaz das mãos em 1 pia', 'Com o passo a passo desenhado'],
    ]);
    const regra = regraDoEstado('SP', HOJE);
    expect(faixaDaEquipe({ loja: 'Loja Norte', regra, faltam: linhas.length, procedimentos: { paraAssinar: 5, comRascunho: 4 }, pede: 9 })).toEqual({
      tom: 'warn',
      titulo: 'A regra nova começa em 13 dias',
      texto: 'Faltam 7 coisas na Loja Norte. Os rascunhos já estão prontos.',
    });
  });

  it('a faixa da Loja Centro fala dos dois procedimentos para assinar', () => {
    expect(regraDoEstado('RJ', HOJE)).toBeNull();
    expect(faixaDaEquipe({ loja: 'Loja Centro', regra: null, faltam: 0, procedimentos: { paraAssinar: 2, comRascunho: 2 }, pede: 4 })).toEqual({
      tom: 'info',
      titulo: '2 procedimentos para você ler e assinar',
      texto: 'A regra nacional pede 4 e o manual.',
    });
  });

  it('o alto da gaveta diz o que falta e por quê', () => {
    const topo = (g: Gente, r: typeof RIO) => topoDaPessoa(contaDaPessoa(g, r, HOJE), r, g.responde);
    expect(topo(CENTRO[0], RIO)).toEqual({ tom: 'crit', titulo: 'Sem o treino', texto: 'A loja escolheu refazer o treino a cada 12 meses.' });
    expect(topo(NORTE[2], SP)).toEqual({ tom: 'crit', titulo: 'Só 4 das 8 horas', texto: 'A regra nova pede o comprovante a partir de 01/02/2027.' });
    expect(topo(NORTE[3], SP)).toMatchObject({ tom: 'warn', titulo: 'O exame vence em 03/02/2027' });
    expect(topo(CENTRO[1], RIO)).toMatchObject({ tom: 'warn', titulo: 'Refazer até 24/01' });
    expect(topo(NORTE[4], SP)).toEqual({ tom: 'ok', titulo: 'Em dia', texto: '' });
  });
});

describe('as contas da equipe: o que o desenho não mostra', () => {
  it('depois de 01/02 a regra de São Paulo vale, e as contas não mudam sozinhas', () => {
    const depois = regraDaEquipe('SP', '2027-02-01', 12);
    expect(depois.curso).toMatchObject({ valor: 8, comeca: null });
    expect(contaDaPessoa(NORTE[2], depois, '2027-02-01').curso.texto).toBe('Só 4 das 8 horas');
    expect(regraDoEstado('SP', '2027-02-01')).toMatchObject({ situacao: 'vale', faltam: 0 });
    // Sem saber o estado, vale só a nacional.
    expect(regraDoEstado(null, '2027-02-01')).toBeNull();
    expect(regraDaEquipe(null, '2027-02-01', 12).curso).toBeNull();
  });

  it('em São Paulo, 8 horas sem o certificado ainda faltam, e dois cursos pequenos não viram um de 8', () => {
    expect(contaDoCurso({ responde: false, cursos: [curso('2026-05-20', 8)] }, SP, HOJE).texto).toBe('Sem o certificado');
    expect(contaDoCurso({ responde: false, cursos: [curso('2026-05-20', 4, COM_PAPEL), curso('2026-07-20', 6, COM_PAPEL)] }, SP, HOJE).texto).toBe('Só 6 das 8 horas');
    // Um curso curto depois do de 8 horas não tira o de 8 horas dela.
    expect(contaDoCurso({ responde: false, cursos: [curso('2026-05-20', 8, COM_PAPEL), curso('2026-12-01', 1)] }, SP, HOJE)).toMatchObject({ situacao: 'ok', texto: '20/05/2026, 8 horas' });
  });

  it('na regra nacional, quem responde pela cozinha precisa do curso com certificado, e o treino curto não conta por ele', () => {
    expect(contaDoCurso({ responde: true, cursos: [curso('2026-12-01', 2)] }, RIO, HOJE).texto).toBe('Sem o curso com certificado');
    expect(contaDoCurso({ responde: true, cursos: [curso('2024-03-01', 12, COM_PAPEL), curso('2026-12-01', 2)] }, RIO, HOJE)).toMatchObject({ situacao: 'ok', texto: '01/12/2026, 2 horas' });
  });

  it('o último dia ainda vale, e no dia seguinte venceu', () => {
    const p = { responde: false, cursos: [curso('2026-01-19', 2)] };
    expect(contaDoCurso(p, RIO, '2027-01-19')).toMatchObject({ situacao: 'vence', texto: 'Refazer até 19/01' });
    expect(contaDoCurso(p, RIO, '2027-01-20')).toMatchObject({ situacao: 'falta', texto: 'Venceu em 19/01/2027' });
    // 30 dias antes já avisa; 31, ainda não.
    expect(contaDoCurso(p, RIO, '2026-12-20').situacao).toBe('vence');
    expect(contaDoCurso(p, RIO, '2026-12-19').situacao).toBe('ok');
  });

  it('o exame de São Paulo nunca passa de 12 meses, mesmo quando a função pede 24', () => {
    const p = { ...NORTE[4], mesesDoExame: 24, exame: '2026-02-10' };
    expect(contaDaPessoa(p, SP, HOJE).exame).toMatchObject({ situacao: 'vence', ate: '2027-02-10' });
    expect(contaDaPessoa(p, RIO, HOJE).exame).toMatchObject({ situacao: 'ok', ate: '2028-02-10' });
  });

  it('quem não é empregado faz o curso como os outros, e a data do exame não é cobrada aqui', () => {
    const p = { ...NORTE[1], empregado: false };
    expect(contaDaPessoa(p, SP, HOJE)).toEqual({
      situacao: 'falta', curso: { situacao: 'falta', texto: 'Sem o curso', ate: null }, exame: { situacao: 'ok', texto: 'Não é empregado', ate: null },
    });
    expect(contaDaPessoa({ ...p, cursos: [curso('2026-05-20', 8, COM_PAPEL)] }, SP, HOJE).situacao).toBe('ok');
    // Mesmo com uma data antiga guardada, de quando era da casa: hoje a pessoa traz o papel dela.
    expect(contaDaPessoa({ ...p, exame: '2020-01-01' }, SP, HOJE).exame.texto).toBe('Não é empregado');
  });

  it('o que não deu para ler vira frase, e nunca "está em dia"', () => {
    const nada = { procedimentos: { paraAssinar: 0, comRascunho: 0 }, semCurso: [], semExame: [], semResposta: 0, pacote: { frase: true }, pias: { total: 2, semCartaz: 0 } };
    expect(oQueFalta({ ...nada, pratosSemAviso: 0, etiquetasAcima: { quantas: 0, jaValem: false } })).toEqual([]);
    expect(oQueFalta({ ...nada, pratosSemAviso: null, etiquetasAcima: null }).map((l) => l.detalhe)).toEqual(['Não consegui ler o cardápio agora', 'Não consegui ler as etiquetas agora']);
    // Sem ninguém dizer quem mexe com a comida, a linha do curso pergunta, em vez de dizer que ninguém falta.
    expect(oQueFalta({ ...nada, semResposta: 3, pratosSemAviso: 0, etiquetasAcima: { quantas: 0, jaValem: false } })).toEqual([
      { chave: 'curso', titulo: 'Quem mexe com a comida', detalhe: 'Falta dizer a função de 3 pessoas' },
    ]);
  });

  it('a junta das palavras', () => {
    expect([junta([]), junta(['A']), junta(['A', 'B']), junta(['A', 'B', 'C'])]).toEqual(['', 'A', 'A e B', 'A, B e C']);
  });
});
