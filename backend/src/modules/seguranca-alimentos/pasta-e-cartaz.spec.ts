import { jpegDe, paginasDoPdf } from '../../common/abrir-pdf.teste-spec';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import type { FolhaDoMes } from '../cozinha/cozinha-planilha-pdf';
import { pdfDoCartaz, textoDoCartaz } from './cartaz-pdf';
import { contaDaPessoa, regraDaEquipe } from './equipe-contas';
import type { EquipeDaLoja } from './equipe.leitura';
import { linhasDaPasta, mesesDaPasta, nomeDaPasta, papelNaPasta, pastaEmTexto, type MesDaPasta, type OQueTemNaPasta, type PapelDaPasta, type ParteDaPasta } from './pasta';
import { pdfDaPasta } from './pasta-pdf';
import { DA_REGRA, type DadosDaLoja } from './procedimentos';
import { montarPeca, type Assinatura, type ProcedimentosDaLoja } from './procedimentos.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE SAI IMPRESSO (fase S3): o cartaz de lavar as mãos e a pasta do fiscal, sem banco. O que a pasta lê do banco está em
// `loja-e-pasta-pg.teste-spec.ts`.

const HOJE = '2027-01-19';
const AGORA = new Date('2027-01-19T13:40:00Z');
const relogio = relogioDaLoja('America/Sao_Paulo');
/** O PDF grava cada linha em pedaços, e o espaço às vezes fica fora deles. */
const junto = (t: string): string => t.replace(/\s+/g, '');

// ─── A loja de mentira ───────────────────────────────────────────────────────

const CURSO = { id: 'k', dia: '2026-06-02', horas: 2, certificado: true, escola: null, por: null, em: 0 };
function equipe(nomes: readonly string[], o: { uf?: string; semCurso?: readonly string[] } = {}): EquipeDaLoja {
  const uf = o.uf ?? 'RJ';
  const regra = regraDaEquipe(uf, HOJE, 12);
  const pessoas = nomes.map((nome) => {
    const cursos = o.semCurso?.includes(nome) ? [] : [CURSO];
    return {
      id: nome, nome, funcao: 'Cozinheira', funcaoId: 'f', nivel: 'execucao', empregado: true, responde: false, cursos, exame: '2026-08-19', mesesDoExame: 12, fora: null, mandado: null, versao: 'v', versaoNaSaude: 'v',
      conta: contaDaPessoa({ responde: false, cursos, exame: '2026-08-19', mesesDoExame: 12 }, regra, HOJE),
    };
  });
  return { loja: { id: 'l', nome: 'Loja Centro', fuso: 'America/Sao_Paulo' }, uf, hoje: HOJE, regra, ajustes: {} as any, pessoas, semResposta: [], jaDisse: true } as unknown as EquipeDaLoja;
}
const DADOS: DadosDaLoja = {
  loja: 'Loja Centro', uf: 'RJ', hoje: HOJE, responde: 'Marina', equipamentos: [], manutencao: [], agua: null, pragas: null, repetir: 12, mesesDoExame: 12, guardarDias: 30,
};
function procedimentos(assinadas: readonly string[] = [], linhasPorTexto = 3): ProcedimentosDaLoja {
  const texto = [{ titulo: 'Como fazer', itens: Array.from({ length: linhasPorTexto }, (_, i) => `Passo ${i + 1}: lave, enxágue e guarde.`) }];
  const de = (peca: any) => {
    const a: Assinatura | undefined = assinadas.includes(peca) ? { versao: 2, regra: 'br', texto, valeDesde: '2027-01-10', documentoId: 'd', por: 'Paula Presidente', em: AGORA.getTime() } : undefined;
    return montarPeca(peca, DADOS, undefined, a, a ? ['Ana'] : []);
  };
  return { regra: 'br', dados: DADOS, manual: de('manual'), lista: DA_REGRA.br.map(de) };
}
const TODAS = ['manual', 'higiene', 'limpeza', 'agua', 'pragas'];
const papel = (o: Partial<PapelDaPasta> = {}): PapelDaPasta => ({ id: 'p', tipo: 'pragas', nome: 'Controle de pragas', numero: null, orgao: null, venceEm: '2027-06-30', temArquivo: true, mime: 'image/jpeg', abre: true, ...o });
const mes = (m: string, brancos: number, temMedida = true): MesDaPasta => ({ mes: m, temMedida, brancos });
const tem = (o: Partial<OQueTemNaPasta> = {}): OQueTemNaPasta => ({ e: equipe(['Ana', 'Bia']), procedimentos: procedimentos(TODAS), planilhas: [mes('2027-01', 0)], papeis: { guardados: [], naoSeAplica: [] }, ...o });
const linha = (parte: ParteDaPasta, o: Partial<OQueTemNaPasta>): { texto: string; ok: boolean } | undefined => {
  const l = linhasDaPasta(tem(o)).find((x) => x.parte === parte);
  return l && { texto: l.texto, ok: l.ok };
};

describe('a pasta do fiscal: as linhas', () => {
  it('leva o mês de agora e o anterior, e em São Paulo os que cobrem 180 dias', () => {
    expect(mesesDaPasta('RJ', HOJE)).toEqual(['2026-12', '2027-01']);
    expect(mesesDaPasta(null, HOJE)).toEqual(['2026-12', '2027-01']);
    // A regra de São Paulo ainda não vale em 19/01, mas é a que vai valer.
    expect(mesesDaPasta('SP', HOJE)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01']);
  });

  it('as planilhas: não ler não é "em dia", e o espaço em branco é contado', () => {
    expect(linha('planilhas', { planilhas: undefined })).toEqual({ texto: 'Não consegui ler agora. Tente de novo', ok: false });
    expect(linha('planilhas', { planilhas: null })).toEqual({ texto: 'A loja não mede pelo Regem. Junte a planilha de papel', ok: false });
    expect(linha('planilhas', { planilhas: [mes('2026-12', 0, false), mes('2027-01', 0, false)] })).toEqual({ texto: 'Nenhuma medida anotada ainda', ok: false });
    expect(linha('planilhas', { planilhas: [mes('2026-12', 0), mes('2027-01', 0)] })).toEqual({ texto: 'Sem espaço em branco em dezembro de 2026 e janeiro', ok: true });
    expect(linha('planilhas', { planilhas: [mes('2026-12', 0), mes('2027-01', 6)] })).toEqual({ texto: '6 espaços em branco em janeiro', ok: false });
    expect(linha('planilhas', { planilhas: [mes('2026-12', 1), mes('2027-01', 6)] })).toEqual({ texto: '1 espaço em branco em dezembro de 2026 e 6 em janeiro', ok: false });
    const seis = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'];
    expect(linha('planilhas', { planilhas: seis.map((m) => mes(m, 2)) })).toEqual({ texto: '12 espaços em branco em 6 meses', ok: false });
    expect(linha('planilhas', { planilhas: seis.map((m) => mes(m, 0)) })).toEqual({ texto: 'Sem espaço em branco, de agosto de 2026 a janeiro', ok: true });
  });

  it('os papéis: vale o que dura mais; o vencido, o sem foto e o que só o presidente abre não passam por completos', () => {
    const guardados = (...g: PapelDaPasta[]) => ({ papeis: { guardados: g, naoSeAplica: [] } });
    expect(linha('pragas', guardados(papel({ venceEm: '2027-01-10' }), papel()))).toEqual({ texto: 'Vale até 30/06/2027', ok: true });
    expect(linha('pragas', guardados(papel({ venceEm: HOJE })))).toEqual({ texto: 'Vale até 19/01/2027', ok: true });
    expect(linha('pragas', guardados(papel({ venceEm: '2027-01-18' })))).toEqual({ texto: 'Venceu em 18/01/2027', ok: false });
    expect(linha('pragas', guardados(papel({ venceEm: null })))).toEqual({ texto: 'Está em Vencimentos, sem a data de validade', ok: true });
    expect(linha('pragas', guardados(papel({ temArquivo: false })))).toEqual({ texto: 'Vale até 30/06/2027, mas sem a foto do papel', ok: false });
    expect(linha('pragas', guardados(papel({ abre: false })))).toEqual({ texto: 'Só o presidente abre este papel. Peça a ele', ok: false });
    expect(linha('pragas', { papeis: undefined })).toEqual({ texto: 'Não consegui ler agora. Tente de novo', ok: false });
    expect(linha('agua', { papeis: { guardados: [], naoSeAplica: ['caixa_dagua'] } })).toBeUndefined();
  });

  it('o que falta sai com os nomes', () => {
    const t = tem({ e: equipe(['Ana', 'Bia', 'Téo'], { semCurso: ['Bia', 'Téo'] }), procedimentos: procedimentos(['higiene']) });
    const p = pastaEmTexto(t, { relogio, agora: AGORA, quem: 'Gil Gerente', planilhas: [], papeis: {} });
    expect(p.montada).toBe('Montada em 19/01/2027, às 10:40, por Gil Gerente');
    expect(p.falta).toEqual([
      "Falta assinar: Manual de boas práticas, Limpeza da cozinha e dos equipamentos, Controle de pragas e Limpeza da caixa-d'água.", 'Falta o curso de Bia e Téo.', 'Licença sanitária: não está em Vencimentos.',
      "Limpeza da caixa-d'água: não está em Vencimentos.", 'Dedetização: não está em Vencimentos.',
    ]);
    expect(p.textos).toMatchObject([{ titulo: 'Higiene e saúde da equipe', sub: 'Versão 2. Vale desde 10/01/2027. Assinado por Paula Presidente em 19/01/2027, às 10:40.', leram: 'Leram 1 de 3: Ana.' }]);
    // A data do exame não vai: a folha diz que os atestados a loja mostra em papel.
    expect(JSON.stringify(p)).not.toContain('19/08/2026');
    expect(p.naLoja[0]).toContain('ASO');
  });

  it('o nome do arquivo serve em qualquer computador', () => {
    expect(nomeDaPasta({ loja: 'Centro / Matriz: "1"', dia: '19/01/2027' })).toBe('Pasta para a fiscalização - Centro - Matriz- -1- - 19-01-2027.pdf');
  });
});

describe('a pasta do fiscal: o arquivo', () => {
  const FOLHA: FolhaDoMes = {
    loja: 'Loja Centro', titulo: 'Medidas da cozinha: janeiro', baixada: 'Baixada em 19/01/2027, às 10:40', numeros: [{ nome: 'Era para medir', valor: '38' }], notas: ['Os espaços em branco ficam em branco.'],
    equipamentos: [{ nome: 'Geladeira 1', faixa: 'até 5 °C', dias: [{ dia: '18/01', medidas: [{ texto: '10:00  −18,4 °C, Bia', forte: false }] }] }], listas: [],
  };
  const cru = async (o: Partial<OQueTemNaPasta>, d: { planilhas?: FolhaDoMes[]; papeis?: any } = {}) =>
    paginasDoPdf(await pdfDaPasta(pastaEmTexto(tem(o), { relogio, agora: AGORA, quem: null, planilhas: d.planilhas ?? [], papeis: d.papeis ?? {} })));
  const desenhar = async (...a: Parameters<typeof cru>) => (await cru(...a)).map(junto);

  it('no índice, o nome da parte fica numa linha e o que ela tem na de baixo', async () => {
    const linhas = (await cru({}))[0].split('\n').map(junto);
    const nome = linhas.indexOf('Manualeprocedimentos');
    expect(nome).toBeGreaterThan(0);
    expect(linhas[nome + 1]).toBe('4de4assinados');
  });

  it('a primeira folha diz em que folha cada parte começa, e a parte está lá', async () => {
    const p = papel();
    const paginas = await desenhar(
      { papeis: { guardados: [p], naoSeAplica: [] } }, { planilhas: [FOLHA], papeis: { pragas: [papelNaPasta(p, { imagem: jpegDe(600, 900), aviso: null })] } },
    );
    expect(paginas[0]).toContain('Pastaparaafiscalização');
    const em = (nome: string): number => Number(new RegExp(`${junto(nome)}.*?Folha(\\d+)`, 's').exec(paginas[0])?.[1]);
    expect(paginas[em('Manual e procedimentos') - 1]).toContain('Manualdeboaspráticas');
    expect(paginas[em('Planilhas de temperatura') - 1]).toContain('Medidasdacozinha');
    expect(paginas[em('Certificados do curso') - 1]).toContain('Cursodemanipulaçãodealimentos');
    expect(paginas[em('Dedetização') - 1]).toContain('Controledepragas');
    expect(paginas[paginas.length - 1]).toContain(`Folha${paginas.length}de${paginas.length}`);
    expect(paginas.join('')).toContain('-18,4'); // a letra do PDF não tem o sinal de menos de verdade
  });

  it('uma loja com muita coisa: a lista do que falta passa da primeira folha, e o índice continua certo', async () => {
    const nomes = Array.from({ length: 60 }, (_, i) => `Pessoa de Nome Bem Comprido Número ${i + 1}`);
    const paginas = await desenhar({ e: equipe(nomes, { semCurso: nomes }), procedimentos: procedimentos(TODAS, 90), planilhas: null });
    const doCurso = Number(/Certificadosdocurso.*?Folha(\d+)/s.exec(paginas.slice(0, 2).join(''))?.[1]);
    expect(paginas[doCurso - 1]).toContain('Cursodemanipulaçãodealimentos');
    expect(paginas.join('')).toContain(junto('Número 60'));
    expect(paginas.length).toBeGreaterThan(8);
  });

  it('a pasta sem nada abre, a foto estragada vira uma frase, e a parte que quebra não derruba as outras', async () => {
    const vazia = await desenhar({ e: equipe([]), procedimentos: procedimentos([]), planilhas: undefined, papeis: undefined });
    expect(vazia).toHaveLength(1);
    expect(vazia[0]).toContain(junto('Falta dizer quem mexe com a comida'));

    const ruim = papelNaPasta(papel(), { imagem: Buffer.from('isto não é uma foto'), aviso: null });
    const torta = { ...FOLHA, equipamentos: null } as unknown as FolhaDoMes;
    const paginas = await desenhar({}, { planilhas: [torta], papeis: { pragas: [ruim] } });
    expect(paginas.join('')).toContain(junto('Esta parte não saiu na pasta. Abra pelo Regem e mostre na tela.'));
    expect(paginas.join('')).toContain(junto('A foto deste papel não abriu aqui. Mostre pelo Regem, em Vencimentos.'));
    expect(paginas.join('')).toContain('Cursodemanipulaçãodealimentos');
  });
});

describe('o cartaz de lavar as mãos', () => {
  it('em São Paulo diz o tempo, já antes de a regra começar; onde a regra não o dá, não inventa', () => {
    expect(textoDoCartaz('SP', HOJE)).toMatchObject({ tempo: 'Esfregue por 40 segundos ou mais', regra: expect.stringContaining('Portaria CVS 3/2026') });
    for (const uf of ['RJ', 'BA', null]) {
      const c = textoDoCartaz(uf, HOJE);
      expect(c.tempo).toBeNull();
      expect(c.regra).toBe('Regra: RDC 216/2004, da Anvisa, itens 4.3.2 e 4.6.4');
    }
  });

  it('sai numa folha só, com os oito passos na ordem e tudo escrito', async () => {
    for (const uf of ['SP', 'RJ']) {
      const c = textoDoCartaz(uf, HOJE);
      expect(c.passos.map((p) => p.faz)).toEqual(['Molhe', 'Ponha o sabonete', 'Esfregue as palmas', 'Esfregue as costas', 'Esfregue as unhas', 'Enxágue', 'Seque com papel', 'Passe o antisséptico']);
      const paginas = paginasDoPdf(await pdfDoCartaz(c));
      expect(paginas).toHaveLength(1);
      const texto = junto(paginas[0]);
      for (const t of [c.titulo, c.naCozinha, c.regra, ...(c.tempo ? [c.tempo] : []), ...c.quando, ...c.passos.flatMap((p) => [p.faz, p.como])]) expect(texto).toContain(junto(t));
    }
  });
});
