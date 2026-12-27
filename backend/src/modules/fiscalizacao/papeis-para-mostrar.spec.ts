import { CATEGORIAS_RESERVADAS, TIPOS_DE_PAPEL, tipoDePapel } from '../vencimentos/vencimentos.regras';
import { ORGAOS, type Orgao } from './fiscalizacao.regras';
import { FONTES, OQueALojaTem, PapelDaLoja, QuemMostra, TIPOS_PARA_MOSTRAR, papeisParaMostrar } from './papeis-para-mostrar';
import { visitaNoDesenho } from './prototipo.teste-spec';

// OS PAPÉIS PARA MOSTRAR (QF2). A loja da prova é a do protótipo: onde o Regem sabe responder, a linha sai igual à do desenho; onde não sabe, ela diz que não sabe.

const HOJE = '2027-04-08';
const papel = (tipo: string, venceEm: string | null = null, mudar: Partial<PapelDaLoja> = {}): PapelDaLoja => ({
  id: `id-${tipo}`, tipo, categoria: tipoDePapel(tipo)!.categoria, nome: tipoDePapel(tipo)!.nome, venceEm, situacao: 'guardado', quemAbre: 'loja', temArquivo: true, emAndamento: false, ...mudar,
});
/** A Loja Norte do desenho. */
const NORTE: OQueALojaTem = {
  hoje: HOJE, lojaId: 'norte',
  papeis: [
    papel('licenca_sanitaria', '2027-09-30'), papel('pragas', '2027-06-01'), papel('caixa_dagua', '2027-07-10'), papel('avcb', '2028-11-12'), papel('extintores', '2027-10-20'), papel('curso_cozinha', '2028-02-01'),
    papel('alvara', '2027-12-10'),
  ],
  planilha: [{ mes: '2027-03', temMedida: true, brancos: 3 }, { mes: '2027-04', temMedida: true, brancos: 0 }],
  cardapio: { saiuEm: '2027-03-02', mudou: false, taxa: true }, cobraTaxa: true, notas: { quantas: 12, desde: '2027-03-01' }, ponto: { pessoas: 8, desde: '2027-03-01', pelaSecullum: false },
};
const PAULO: QuemMostra = { presidente: false, abre: true };
const SERGIO: QuemMostra = { presidente: true, abre: true };
const lista = (orgao: Orgao, mudar: Partial<OQueALojaTem> = {}, q = PAULO) => papeisParaMostrar(orgao, { ...NORTE, ...mudar }, q);
const linha = (orgao: Orgao, id: string, mudar: Partial<OQueALojaTem> = {}, q = PAULO) => lista(orgao, mudar, q).papeis.find((p) => p.id === id);
const dita = (orgao: Orgao, id: string, mudar: Partial<OQueALojaTem> = {}, q = PAULO) => {
  const l = linha(orgao, id, mudar, q);
  return l && [l.tom, l.rotulo, l.sub];
};
const DO_DESENHO = { vigilancia: 'vigi', procon: 'procon', trabalho: 'trab', bombeiros: 'bomb' } as const;

describe('a Loja Norte do desenho', () => {
  it('cada órgão pede as mesmas coisas, na mesma ordem', () => {
    for (const [orgao, quem] of Object.entries(DO_DESENHO)) expect(lista(orgao as Orgao).papeis.map((p) => p.nome)).toEqual(visitaNoDesenho(quem).papeis.map((p) => p.nome));
  });

  it('o que o Regem sabe sai como no desenho', () => {
    const SABE = { vigilancia: ['sanitaria', 'temperatura', 'pragas'], procon: ['cardapio', 'taxa'], bombeiros: ['bombeiros', 'extintores'] } as const;
    for (const [orgao, ids] of Object.entries(SABE)) {
      const la = visitaNoDesenho(DO_DESENHO[orgao as keyof typeof SABE]).papeis;
      for (const id of ids) {
        const l = linha(orgao as Orgao, id)!;
        expect({ nome: l.nome, sub: l.sub, tom: l.tom, rotulo: l.rotulo }).toEqual(la.find((p) => p.nome === l.nome));
      }
    }
  });

  it('o que ele não tem, ou que só se vê na loja, é dito assim: nunca "Pronto"', () => {
    expect([dita('vigilancia', 'procedimentos'), dita('trabalho', 'riscos')]).toEqual(Array(2).fill(['info', 'Confira na loja', 'Ainda não está no Regem']));
    // Estes dois têm lugar em outra parte do Regem: a frase não pode dizer que ele não tem.
    expect(dita('trabalho', 'equipamento')).toEqual(['info', 'Confira na loja', 'Mostre o papel assinado de cada pessoa']);
    expect(dita('vigilancia', 'curso')).toEqual(['info', 'Confira na loja', 'O do responsável pela cozinha: vale até 01/02/2028. O da equipe ainda não está no Regem']);
    expect(dita('procon', 'codigo')).toEqual(['info', 'Confira na loja', 'Um exemplar à vista do cliente']);
    expect([dita('trabalho', 'registro'), dita('trabalho', 'exames')]).toEqual(Array(2).fill(['info', 'Com a contabilidade', 'Peça à contabilidade']));
    expect([dita('bombeiros', 'luz'), dita('bombeiros', 'saida'), dita('balanca', 'selo')]).toEqual([
      ['info', 'Confira na loja', 'Teste antes: ela acende sem a energia'], ['info', 'Confira na loja', 'Nada na frente da porta nem do corredor'], ['info', 'Confira na loja', 'O selo deste ano, colado nela'],
    ]);
    expect([dita('procon', 'notas'), dita('trabalho', 'ponto')]).toEqual([['ok', 'Pronto', 'Estão em Recebimento: 12 desde 01/03'], ['ok', 'Pronto', '8 pessoas com ponto desde 01/03']]);
  });

  it('a conta de quantos estão prontos, e a frase de baixo', () => {
    const vigi = lista('vigilancia');
    expect([vigi.prontos, vigi.total, vigi.nota]).toEqual([2, 5, visitaNoDesenho('vigi').nota]);
    // Com tudo pronto, a frase é a outra do desenho.
    expect(lista('outro')).toMatchObject({ prontos: 3, total: 3, nota: visitaNoDesenho('procon').nota });
  });
});

describe('um papel de Vencimentos', () => {
  const sanitaria = (p: PapelDaLoja[], q = PAULO) => dita('vigilancia', 'sanitaria', { papeis: p }, q);

  it('vencido sai vencido, também com a renovação em andamento; o dia da validade ainda vale', () => {
    expect(sanitaria([papel('licenca_sanitaria', '2027-04-07')])).toEqual(['crit', 'Vencido', 'Venceu em 07/04/2027']);
    expect(sanitaria([papel('licenca_sanitaria', '2027-04-07', { emAndamento: true })])).toEqual(['crit', 'Vencido', 'Venceu em 07/04/2027. A renovação está em andamento']);
    expect(sanitaria([papel('licenca_sanitaria', HOJE)])).toEqual(['ok', 'Pronto', 'Vale até 08/04/2027']);
    expect(dita('bombeiros', 'extintores', { papeis: [papel('extintores', '2027-01-20')] })).toEqual(['crit', 'Vencido', 'Venceram em 20/01/2027']);
  });

  it('sem a foto, sem a data e sem o papel: cada falta é dita', () => {
    expect(sanitaria([papel('licenca_sanitaria', '2027-09-30', { temArquivo: false })])).toEqual(['warn', 'Sem a foto', 'Vale até 30/09/2027, mas a foto do papel não está no Regem']);
    expect(sanitaria([papel('licenca_sanitaria')])).toEqual(['ok', 'Pronto', 'Sem data de validade']);
    expect(sanitaria([])).toEqual(['warn', 'Falta', 'Não está guardado no Regem']);
    expect(sanitaria([papel('licenca_sanitaria', null, { situacao: 'faltando' })])).toEqual(['warn', 'Falta', 'Não está guardado no Regem']);
  });

  it('o que a loja disse que não se aplica some da lista', () => {
    expect(linha('prefeitura', 'alvara', { papeis: [papel('alvara', null, { situacao: 'nao_se_aplica' })] })).toBeUndefined();
    // A taxa e a mesa na calçada só aparecem quando a loja as guarda.
    expect(lista('prefeitura').papeis.map((p) => p.id)).toEqual(['alvara']);
    expect(lista('prefeitura', { papeis: [papel('alvara'), papel('taxa_prefeitura', '2027-12-31'), papel('mesa_calcada', '2027-03-31')] }).papeis.map((p) => [p.id, p.rotulo])).toEqual([
      ['alvara', 'Pronto'], ['taxa_prefeitura', 'Pronto'], ['mesa', 'Vencido'],
    ]);
  });

  it('dois papéis do mesmo tipo que não estão iguais: os dois são ditos, e quem está na loja confere', () => {
    const dois = [papel('licenca_sanitaria', '2027-09-30', { id: 'a' }), papel('licenca_sanitaria', '2027-01-15', { id: 'b' })];
    expect(sanitaria(dois)).toEqual(['warn', 'Confira', '2 papéis guardados: vale até 30/09/2027; venceu em 15/01/2027']);
    expect(linha('vigilancia', 'sanitaria', { papeis: dois })!.portas).toEqual([
      { tipo: 'papel', id: 'a', nome: 'Licença sanitária, até 30/09/2027' }, { tipo: 'papel', id: 'b', nome: 'Licença sanitária, até 15/01/2027' },
    ]);
    expect(sanitaria([dois[0], papel('licenca_sanitaria', '2027-10-30', { id: 'c' })])).toEqual(['ok', 'Pronto', 'Vale até 30/09/2027']);
  });

  it('dois comprovantes na mesma linha: o que não está pronto aparece com o nome, o pior primeiro', () => {
    expect(dita('vigilancia', 'pragas', { papeis: [papel('pragas', '2027-06-01')] })).toEqual(['warn', 'Falta', "Limpeza da caixa-d'água: não está guardado no Regem"]);
    expect(dita('vigilancia', 'pragas', { papeis: [papel('caixa_dagua', '2027-04-01')] })).toEqual([
      'crit', 'Vencido', "Limpeza da caixa-d'água: venceu em 01/04/2027. Controle de pragas: não está guardado no Regem",
    ]);
    expect(dita('vigilancia', 'curso', { papeis: [papel('curso_cozinha', '2027-04-01')] })).toEqual(['crit', 'Vencido', 'Venceu em 01/04/2027']);
    expect(dita('vigilancia', 'curso', { papeis: [] })).toEqual(['info', 'Confira na loja', 'Ainda não está no Regem']);
  });
});

describe('o que está em outras telas', () => {
  const planilha = (p: OQueALojaTem['planilha']) => dita('vigilancia', 'temperatura', { planilha: p });
  const mes = (m: string, brancos: number, temMedida = true) => ({ mes: m, brancos, temMedida });

  it('a planilha de temperatura: cada branco é contado, e o mês sem medida não vira "pronta"', () => {
    expect(planilha([mes('2027-03', 3), mes('2027-04', 1)])).toEqual(['warn', 'Incompleta', '3 espaços em branco em março e 1 em abril']);
    expect(planilha([mes('2027-03', 0), mes('2027-04', 1)])).toEqual(['warn', 'Incompleta', '1 espaço em branco em abril']);
    expect(planilha([mes('2027-03', 0), mes('2027-04', 0)])).toEqual(['ok', 'Pronto', 'Sem espaço em branco em março e abril']);
    expect(planilha([mes('2027-03', 9, false), mes('2027-04', 0)])).toEqual(['ok', 'Pronto', 'Sem espaço em branco em abril']);
    expect(planilha([mes('2027-03', 0, false), mes('2027-04', 0, false)])).toEqual(['info', 'Confira na loja', 'Nenhuma medida anotada ainda no Regem']);
    expect(planilha(null)).toEqual(['info', 'Confira na loja', 'A loja não mede pelo Regem. Mostre a planilha de papel, como ela está']);
    expect(linha('vigilancia', 'temperatura')!.portas).toEqual([
      { tipo: 'planilha', mes: '2027-03', lojaId: 'norte', nome: 'Março' }, { tipo: 'planilha', mes: '2027-04', lojaId: 'norte', nome: 'Abril' },
    ]);
  });

  it('o cardápio com preço antigo é dito; a taxa só aparece na loja que cobra, e só está pronta com ela escrita no papel', () => {
    const procon = (id: string, mudar: Partial<OQueALojaTem>) => dita('procon', id, mudar);
    expect(procon('cardapio', { cardapio: { saiuEm: '2027-03-02', mudou: true, taxa: true } })).toEqual(['warn', 'Preço antigo', 'Impresso em 02/03/2027. Algum preço ou produto mudou depois']);
    expect(procon('cardapio', { cardapio: null })).toEqual(['info', 'Confira na loja', 'À vista do cliente, com os preços de hoje']);
    expect(procon('taxa', { cobraTaxa: false })).toBeUndefined();
    expect(procon('taxa', { cardapio: { saiuEm: '2027-03-02', mudou: false, taxa: false } })).toEqual(['warn', 'Falta no cardápio', 'Na conta ela sai como opcional. No cardápio impresso ela não está escrita']);
    expect(procon('taxa', { cardapio: null })).toEqual(['info', 'Confira na loja', 'Na conta ela sai como opcional. Veja se o cardápio diz o mesmo']);
  });

  it('as notas e o ponto: sem nenhum registro, a loja confere; o ponto da Secullum sai por lá', () => {
    expect(dita('procon', 'notas', { notas: { quantas: 0, desde: '2027-03-01' } })).toEqual(['info', 'Confira na loja', 'Nenhum recebimento no Regem desde 01/03']);
    expect(dita('trabalho', 'ponto', { ponto: { pessoas: 0, desde: '2027-03-01', pelaSecullum: false } })).toEqual(['info', 'Confira na loja', 'Ninguém marcou o ponto pelo Regem desde 01/03']);
    expect(dita('trabalho', 'ponto', { ponto: { pessoas: 0, desde: '2027-03-01', pelaSecullum: true } })).toEqual(['info', 'Confira na loja', 'O ponto desta loja é na Secullum. O espelho sai por lá']);
  });
});

describe('quem mostra', () => {
  it('sem o ajuste, a gerente vê como cada papel está e pede ao presidente para abrir; o presidente abre sempre', () => {
    const semAbrir = lista('vigilancia', {}, { presidente: false, abre: false });
    expect(semAbrir.papeis.flatMap((p) => p.portas)).toEqual([]);
    expect(semAbrir.papeis.map((p) => p.sub)).toEqual(lista('vigilancia').papeis.map((p) => p.sub));
    expect(semAbrir.nota).toBe('O que está incompleto aparece incompleto. Mostre como está. Para abrir um papel por aqui, peça ao presidente.');
    expect(lista('vigilancia', {}, SERGIO).papeis.map((p) => p.portas.length)).toEqual([1, 2, 0, 1, 2]);
  });

  it('o papel que o presidente guardou só para ele: a gerente não recebe nem a data, e ele abre', () => {
    const so = { papeis: [papel('avcb', '2028-11-12', { quemAbre: 'presidente' })] };
    expect([dita('bombeiros', 'bombeiros', so), linha('bombeiros', 'bombeiros', so)!.portas]).toEqual([['info', 'Com o presidente', 'Só o presidente abre este papel. Peça a ele'], []]);
    expect([dita('bombeiros', 'bombeiros', so, SERGIO), linha('bombeiros', 'bombeiros', so, SERGIO)!.portas.length]).toEqual([['ok', 'Pronto', 'Vale até 12/11/2028'], 1]);
  });

  it('contrato, seguro, papel de sócio, auto e papel de saúde não estão em lista nenhuma, nem para o presidente', () => {
    const reservados = TIPOS_DE_PAPEL.filter((t) => CATEGORIAS_RESERVADAS.includes(t.categoria) || t.tipo === 'saude').map((t) => t.tipo);
    expect(reservados).toEqual(['seguro', 'aluguel', 'auto_infracao', 'socio', 'saude']);
    expect(TIPOS_PARA_MOSTRAR.filter((t) => reservados.includes(t))).toEqual([]);
    const papeis = TIPOS_DE_PAPEL.map((t) => papel(t.tipo, '2027-12-01'));
    for (const orgao of ORGAOS) {
      const portas = lista(orgao, { papeis }, SERGIO).papeis.flatMap((p) => p.portas);
      expect(portas.filter((p) => p.tipo === 'papel' && !TIPOS_PARA_MOSTRAR.some((t) => p.id === `id-${t}`))).toEqual([]);
    }
  });
});

describe('a leitura que falhou', () => {
  it('cada órgão, com o que ele lê, não tem linha sem leitura; e com nada lido, a linha diz isso e a tela continua', () => {
    for (const orgao of ORGAOS) {
      const lidas = Object.fromEntries(FONTES[orgao].map((f) => [f, NORTE[f]]));
      const so = papeisParaMostrar(orgao, { hoje: HOJE, lojaId: 'norte', ...lidas }, PAULO);
      expect(JSON.stringify(so)).not.toContain('Não consegui ler');
      const nada = papeisParaMostrar(orgao, { hoje: HOJE, lojaId: 'norte' }, PAULO);
      expect([orgao, nada.prontos, nada.papeis.length > 0, nada.papeis.some((p) => p.sub.startsWith('Não consegui ler isto agora'))]).toEqual([orgao, 0, true, FONTES[orgao].length > 0]);
    }
  });
});
