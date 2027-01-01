import { PACOTE_SUPORTE, perfilPadrao } from '../../auth/permissoes';
import { CopiaDaLoja, NotasDaLoja, linhaDaCopia, linhaDasNotas } from './copia-e-notas.frases';
import {
  FatosDaFolha, LINHAS, LinhaDaFolha, O_QUE_NAO_SAI, avisoDaFolha, confereDeNovo, faixaDaFolha, linhaDaTabela, montarFolha, noPapel, oSuporteVe, situacaoDaFolha, tempo,
} from './folha.regras';
import { MAPA } from './mapa-dos-dados';
import { faixaDoDesenho, listaDoDesenho, noDesenho, pecasDoDesenho, semMarcas } from './prototipo.teste-spec';

// O QUE A LOJA GUARDA (CD2) — a folha, a cópia de segurança e as notas, contra o PRÓPRIO script do protótipo; e contra o mapa dos dados: nenhuma
// tabela com dado de pessoa fica sem uma linha.

const HOJE = noDesenho<string>('HOJE');
const pecas = pecasDoDesenho('renderGuarda', { 'k-loja': 'norte' });

const TEM = Object.fromEntries(LINHAS.map((l) => [l, true])) as FatosDaFolha['tem'];
const fatos = (f: Partial<FatosDaFolha> = {}): FatosDaFolha => ({
  tem: TEM,
  conversas: [{ loja: 'Loja Centro', dias: 180 }, { loja: 'Loja Norte', dias: 180 }],
  conversasSemPrazo: [],
  candidatos: [{ loja: 'Loja Centro', meses: 12 }, { loja: 'Loja Norte', meses: 12 }],
  candidatosSemFim: 90,
  fotos: { ponto: 90, vistoria: 90, tarefa: 30 },
  cameras: [
    { loja: 'Loja Centro', dias: 30, situacao: 'acertar', onde: ['Salão', 'Caixa', 'Cozinha', 'Porta dos fundos'] },
    { loja: 'Loja Norte', dias: 90, situacao: 'acertar', onde: ['Salão', 'Caixa', 'Corredor', 'Estoque'] },
  ],
  combinado: 30,
  contador: 'Rita',
  perfis: [],
  suporte: 'gerencia',
  ...f,
});
const linha = (id: LinhaDaFolha['id'], f: Partial<FatosDaFolha> = {}): LinhaDaFolha => montarFolha(fatos(f)).find((l) => l.id === id)!;

describe('a folha do protótipo', () => {
  /** As linhas do desenho: o nome, o que é, para quê, quem vê e até quando. */
  const doDesenho = [...pecas['g-tab'].matchAll(/<tr>(<td.*?)<\/tr>/g)].map(([, tr]) => {
    const [o, ...resto] = [...tr.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((m) => m[1]);
    const [, titulo, oQue] = /<b>(.*?)<\/b><small>(.*?)<\/small>/.exec(o)!;
    return [titulo, oQue, ...resto].map(semMarcas);
  });

  it('as 7 linhas dele, na mesma ordem, com as mesmas palavras', () => {
    const nossas = montarFolha(fatos());
    expect(doDesenho).toHaveLength(7);
    // O que muda, e por quê: o chat dos aplicativos, as férias e o salário, e os dias de cada foto entraram porque o Regem guarda mesmo; a contabilidade
    // vai pelo nome que a loja cadastrou; e a câmera diz todos os lugares das duas lojas.
    const nosso = Object.fromEntries(nossas.map((l) => [l.titulo, [l.oQue, l.paraQue, l.quemVe, l.ateQuando]]));
    const trocas: Record<string, [number, string][]> = {
      Conversas: [[0, 'WhatsApp da loja e chat dos aplicativos']],
      'Notas fiscais': [[2, 'Você e Rita, da contabilidade']],
      Equipe: [[0, 'Contrato, ponto, recibos, férias e salário'], [2, 'Você e Rita, da contabilidade']],
      Fotos: [[0, 'Do ponto, da vistoria, do desperdício e das tarefas'], [3, 'A do ponto, 90 dias. A da vistoria e a do desperdício, 90. A da tarefa, 30']],
      'Imagens das câmeras': [[0, 'Salão, caixa, cozinha, porta dos fundos, corredor e estoque']],
    };
    for (const [titulo, ...esperado] of doDesenho) {
      for (const [i, por] of trocas[titulo] ?? []) esperado[i] = por;
      expect({ titulo, linha: nosso[titulo] }).toEqual({ titulo, linha: esperado });
    }
    // A oitava é nossa: o mapa tem os contatos de quem trabalha com a loja, e a folha não pode esconder.
    expect(nossas.map((l) => l.titulo)).toEqual([...doDesenho.map((l) => l[0]), 'Fornecedores e quem ajuda a loja']);
  });

  it('a faixa: confira até, e a última vez', () => {
    const FOLHA = noDesenho<string>('FOLHA');
    expect(confereDeNovo(FOLHA)).toBe(noDesenho<string>('maisMeses(FOLHA, 12)'));
    expect(faixaDaFolha(FOLHA, HOJE)).toEqual(faixaDoDesenho(pecas['g-faixa']));
  });

  it('a cópia de segurança: a boa e a parada, com as mesmas palavras', () => {
    const COPIA = noDesenho<Record<string, [string, string]>>('COPIA');
    const c = (k: string, loja: string, p: Partial<CopiaDaLoja>): CopiaDaLoja => ({ lojaId: k, loja, situacao: 'em dia', em: { dia: COPIA[k][0], hora: COPIA[k][1] }, haHoras: noDesenho<number>(`paradaHa(COPIA.${k})`), conferida: true, ...p });
    const nossas = [c('centro', 'Loja Centro', {}), c('norte', 'Loja Norte', { situacao: 'pede atenção' })].map((x) => linhaDaCopia(x, HOJE));
    expect(nossas.map(({ id: _, ...l }) => l)).toEqual(listaDoDesenho(pecas['g-copia']));
  });
});

describe('a folha segue os ajustes e o que a loja tem', () => {
  it('toda tabela do mapa cai numa linha, e nenhuma linha de tabela fica vazia', () => {
    const porLinha = new Map<string, string[]>();
    for (const l of MAPA) porLinha.set(linhaDaTabela(l), [...(porLinha.get(linhaDaTabela(l)) ?? []), l.tabela]);
    expect([...porLinha.keys()].sort()).toEqual(['candidatos', 'clientes', 'conversas', 'equipe', 'negocio', 'notas']);
    // Onde cada uma cai, nas que contam a história: se o mapa mudar de forma, a folha não muda calada.
    const de = (t: string) => [...porLinha].find(([, ts]) => ts.includes(t))?.[0];
    expect(['cliente', 'whatsapp_mensagem', 'nota_fiscal', 'candidato', 'colaborador', 'prazo_pessoa_dados', 'fornecedor', 'contador'].map((t) => [t, de(t)])).toEqual([
      ['cliente', 'clientes'], ['whatsapp_mensagem', 'conversas'], ['nota_fiscal', 'notas'], ['candidato', 'candidatos'], ['colaborador', 'equipe'], ['prazo_pessoa_dados', 'equipe'], ['fornecedor', 'negocio'],
      ['contador', 'negocio'],
    ]);
  });

  it('as conversas: o prazo de cada loja, e o caminho quando ninguém escolheu', () => {
    const ate = (conversas: FatosDaFolha['conversas']) => linha('conversas', { conversas }).ateQuando;
    expect(ate([{ loja: 'Loja Centro', dias: null }])).toBe('Sem prazo. Escolha em Delivery › WhatsApp, no botão Config');
    expect(ate([{ loja: 'Loja Centro', dias: 180 }, { loja: 'Loja Norte', dias: 30 }, { loja: 'Loja Sul', dias: 180 }])).toBe('6 meses. Você escolheu. Na Loja Norte, 30 dias');
    expect(ate([{ loja: 'Loja Centro', dias: 90 }, { loja: 'Loja Norte', dias: null }, { loja: 'Loja Sul', dias: 90 }])).toBe('3 meses. Você escolheu. Na Loja Norte, sem prazo');
    expect(ate([])).toBe('Sem prazo. Escolha em Delivery › WhatsApp, no botão Config');
  });

  it('as conversas que nenhuma limpeza apaga são ditas, só as que a loja tem', () => {
    const nota = (conversasSemPrazo: string[]) => linha('conversas', { conversasSemPrazo }).nota;
    expect(nota([])).toBeNull();
    expect(nota(['o Instagram'])).toBe('O Instagram fica sem prazo: o Regem ainda não apaga sozinho.');
    expect(nota(['o chat do iFood', 'o chat da 99', 'o Messenger'])).toBe('O chat do iFood, o chat da 99 e o Messenger ficam sem prazo: o Regem ainda não apaga sozinho.');
  });

  it('no papel, "você" vira o presidente, e o que é recado para quem está na tela não sai', () => {
    const papel = (id: LinhaDaFolha['id'], f: Partial<FatosDaFolha> = {}) => noPapel(linha(id, f));
    expect(papel('notas')).toEqual({ quemVe: 'O presidente e Rita, da contabilidade', ateQuando: '5 anos', nota: 'O CPF fica com a nota mesmo quando a pessoa pede para apagar os dados.' });
    expect(papel('cameras').quemVe).toBe('Quem cada loja escolheu');
    expect(papel('conversas').ateQuando).toBe('6 meses');
    expect(papel('conversas', { conversas: [{ loja: 'Loja Centro', dias: null }, { loja: 'Loja Norte', dias: 30 }] }).ateQuando).toBe('Sem prazo escolhido. Na Loja Norte, 30 dias');
    expect(papel('equipe').nota).toBe('A data da licença e a da proteção também ficam.');
    for (const l of montarFolha(fatos())) expect(JSON.stringify(noPapel(l))).not.toMatch(/[Vv]ocê|advogado ainda|Config/);
  });

  it('o suporte da DMS: o que a frase diz é o que o pacote dele abre', () => {
    const [gerente, suporte] = [perfilPadrao('gerente').permissoes, PACOTE_SUPORTE] as unknown as Record<string, unknown>[];
    expect(Object.keys({ ...gerente, ...suporte }).filter((k) => JSON.stringify(gerente[k]) !== JSON.stringify(suporte[k])).sort()).toEqual(['admissoes', 'candidatos']);
    expect(oSuporteVe('gerencia').texto).toBe('O suporte da DMS, quando entra para ajudar, vê o que um gerente vê, menos candidatos e contratação. Cada entrada fica anotada.');
    expect([oSuporteVe('total').texto, oSuporteVe('bloqueado').texto]).toEqual([expect.stringContaining('vê quase tudo'), 'O suporte da DMS está bloqueado nesta empresa: não abre nada.']);
  });

  it('o que ainda foge do combinado vai no diálogo de conferir, com as palavras do desenho', () => {
    expect(avisoDaFolha(fatos())).toBe('Na Loja Norte, as imagens ainda ficam 90 dias.');
    expect(avisoDaFolha(fatos({ combinado: 60, cameras: [{ loja: 'Loja Centro', dias: 60, situacao: 'certa', onde: [] }, { loja: 'Loja Norte', dias: null, situacao: 'sem_resposta', onde: [] }] }))).toBeNull();
  });

  it('as imagens das câmeras: o combinado, quem guarda mais e quem ainda não disse', () => {
    const cam = (l: Partial<FatosDaFolha['cameras'][number]>[]) => linha('cameras', { cameras: l.map((x, i) => ({ loja: `Loja ${i + 1}`, dias: 30, situacao: 'certa', onde: ['Salão'], ...x })) });
    expect(cam([{}, { dias: 90 }, { dias: null }, { situacao: 'sem_camera', dias: null, onde: [] }]).ateQuando).toBe('30 dias. Na Loja 2, ainda 90. Na Loja 3, falta dizer');
    expect(cam([{ situacao: 'sem_resposta', dias: null, onde: [] }])).toMatchObject({ ateQuando: '30 dias, no combinado', oQue: 'As lojas ainda não disseram onde' });
    expect(cam([{ dias: 15 }]).ateQuando).toBe('30 dias'); // guardar menos não é erro
  });

  it('com um recorte do balcão guardado, a linha das câmeras diz o que há aqui; sem nenhum, nada muda', () => {
    expect(linha('cameras', {}).nota).toBe('Ficam no gravador da loja. O Regem não vê, não recebe e não guarda.');
    const nota = linha('cameras', { recorteDoCaixa: true }).nota;
    expect(nota).toContain('com os rostos apagados: só ele abre, e sai sozinho em até 90 dias');
    expect(nota).not.toContain('não guarda');
  });

  it('sem contabilidade cadastrada, a folha não inventa nome', () => {
    expect([linha('notas', { contador: null }).quemVe, linha('equipe', { contador: null }).quemVe]).toEqual(['Você e a contabilidade', 'Você e a contabilidade']);
  });

  it('os perfis que abrem cada linha saem das permissões de verdade, pelo nome que a loja deu', () => {
    const perfis = [
      { nome: 'Presidência', nivel: 'presidente', permissoes: null },
      { nome: 'Gerência', nivel: 'gerente', permissoes: perfilPadrao('gerente').permissoes },
      { nome: 'Caixa', nivel: 'execucao', permissoes: { pdv: true } },
      { nome: 'Chapa', nivel: 'execucao', permissoes: {} },
    ];
    const de = (id: LinhaDaFolha['id']) => linha(id, { perfis }).perfis;
    expect(de('clientes')).toEqual(['Presidência', 'Gerência', 'Caixa']);
    expect(de('candidatos')).toEqual(['Presidência', 'Gerência']);
    expect(de('cameras')).toEqual([]); // quem vê a câmera é a lista de cada loja, não o perfil
  });

  it('o que não sai continua dito, com as palavras da loja', () => {
    expect(O_QUE_NAO_SAI.join(' ')).toMatch(/balcão.*nota fiscal.*cópias de segurança/i);
    expect(linha('notas').nota).toContain('fica com a nota mesmo quando a pessoa pede para apagar');
    expect(linha('equipe').nota).toContain('O advogado ainda vai dizer');
  });

  it('o prazo como a pessoa fala', () => {
    expect([1, 30, 60, 90, 45, 180, 365, 730].map(tempo)).toEqual(['1 dia', '30 dias', '2 meses', '3 meses', '45 dias', '6 meses', '1 ano', '2 anos']);
  });
});

describe('conferir a folha uma vez por ano', () => {
  it('nunca, perto, passou e em dia', () => {
    expect(situacaoDaFolha(null, HOJE)).toBe('nunca');
    expect(faixaDaFolha(null, HOJE)).toMatchObject({ tom: 'info', texto: 'Ninguém conferiu esta folha ainda.' });
    expect(situacaoDaFolha('2026-06-03', HOJE)).toBe('conferir'); // 15 dias antes
    expect(situacaoDaFolha('2026-06-04', HOJE)).toBe('em_dia');
    expect(faixaDaFolha('2026-04-02', HOJE)).toEqual({ tom: 'warn', titulo: 'Confira de novo', texto: 'O dia era sexta, 02/04. A última vez foi em 02/04/2026.' });
    expect(faixaDaFolha('2027-05-19', HOJE)).toEqual({ tom: 'ok', titulo: 'Conferida em 19/05/2027', texto: 'Pergunto de novo em sexta, 19/05/2028.' });
  });
});

describe('a cópia e as notas, nos casos que o desenho não tem', () => {
  const c = (p: Partial<CopiaDaLoja>): CopiaDaLoja => ({ lojaId: 'x', loja: 'Loja Centro', situacao: 'em dia', em: { dia: '2027-05-19', hora: '03:10' }, haHoras: 6, conferida: false, ...p });
  const da = (p: Partial<CopiaDaLoja>) => { const l = linhaDaCopia(c(p), HOJE); return [l.texto, l.tom, l.marca]; };
  it('a loja sem computador, a sem notícia, a sem cópia e a que falhou hoje', () => {
    expect(da({})).toEqual(['Hoje, às 03:10', 'ok', 'Boa']); // sem ter sido aberta, não diz "conferida"
    expect(da({ situacao: null, em: null, haHoras: null })).toEqual(['Trabalha só pela internet, sem computador do Regem na loja', 'neu', 'Não tem']);
    expect(da({ situacao: 'sem medição' })).toEqual(['O computador está sem dar notícia. A última que conheço é de quarta, 19/05, às 03:10', 'warn', 'Sem notícia']);
    expect(da({ situacao: 'sem medição', em: null })).toEqual(['O computador está sem dar notícia', 'warn', 'Sem notícia']);
    expect(da({ situacao: 'pede atenção', em: null, haHoras: null })).toEqual(['Nenhuma cópia até agora', 'crit', 'Sem cópia']);
    expect(da({ situacao: 'pede atenção', haHoras: 6 })).toEqual(['De quarta, 19/05, às 03:10', 'crit', 'A última não saiu']);
    expect(da({ situacao: 'pede atenção', haHoras: 48 })[2]).toBe('A última não saiu');
    expect(da({ situacao: 'pede atenção', haHoras: 49 })[2]).toBe('Parada há 49 horas');
  });
  it('as notas: a conta de cada mês, e o arquivo que falta', () => {
    const n = (p: Partial<NotasDaLoja>): NotasDaLoja => ({ lojaId: 'x', loja: 'Loja Centro', passado: { mes: '2027-04', notas: 3060 }, atual: { mes: '2027-05', notas: 1 }, semArquivo: 0, ...p });
    expect(linhaDasNotas(n({}))).toEqual({ id: 'x', titulo: 'Loja Centro', texto: 'Abril: 3.060 notas. Maio, até agora: 1 nota', tom: 'ok', marca: 'Guardadas' });
    expect(linhaDasNotas(n({ semArquivo: 2 }))).toMatchObject({ tom: 'warn', marca: '2 sem o arquivo' });
    expect(linhaDasNotas(n({ passado: { mes: '2027-04', notas: 0 }, atual: { mes: '2027-05', notas: 0 } }))).toMatchObject({ texto: 'Nenhuma nota em abril nem em maio', tom: 'neu', marca: 'Nenhuma' });
  });
});
