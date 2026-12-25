import { oQueVale, semAPaginaDoAditivo, soDoAditivo, type PapelDoConjunto } from './aditivo';
import { datasDoPapel } from './contas';
import { campoPronto, perguntaDe, type CampoLido, type Partes } from './ficha';
import { ALUGUEL, CONVENCAO, HOJE_DO_PROTOTIPO as HOJE, SEGURO, fichaDe, type PapelDeTeste } from './papeis.teste-spec';

// O aditivo dentro do contrato: o que vale é o contrato com o que cada aditivo mudou por cima, e cada papel continua com o que
// está escrito nele. A mesma conta em SQL (a lista e os avisos) é comparada com esta na `leitor-pg.spec.ts`.

const campo = (tipo: string, chave: string, partes: Partes): CampoLido =>
  campoPronto(tipo, chave, partes, { pagina: 1, clausula: null, trecho: null, duasVezes: false, origem: 'papel', noArquivo: true })!;

/** O papel como ele é gravado: as datas saem dos campos DELE. O id é o nome. */
function papel(tipo: string, nome: string, campos: CampoLido[], mais: Partial<PapelDoConjunto> = {}): PapelDoConjunto {
  const datas = datasDoPapel({ tipo, campos, hoje: HOJE });
  const decide = datas.find((d) => d.decide);
  return { id: nome, nome, venceEm: decide?.dia ?? null, folgaDias: decide?.folgaDias ?? 30, campos, perguntas: [], pedePor: [], datas, ...mais };
}
const original = (p: PapelDeTeste, mais: Partial<PapelDoConjunto> = {}): PapelDoConjunto => papel(p.tipo, 'Contrato', fichaDe(p), mais);
const aditivo = (tipo: string, campos: Record<string, Partes>, nome = '1º aditivo', mais: Partial<PapelDoConjunto> = {}): PapelDoConjunto =>
  papel(
    tipo,
    nome,
    Object.entries(campos).map(([chave, partes]) => campo(tipo, chave, partes)),
    mais,
  );
const texto = (v: { campos: readonly CampoLido[] }, chave: string): string | undefined => v.campos.find((c) => c.chave === chave)?.texto;
const dias = (v: { datas: { chave: string; dia: string }[] }): string[] => v.datas.map((d) => `${d.chave} ${d.dia}`);
const FIM_NOVO = { prazo: { meses: 72, inicio: '2023-07-01', fim: '2029-06-30' } };

describe('o que vale no contrato', () => {
  it('sem aditivo, é o que está no papel', () => {
    const c = original(ALUGUEL, { pedePor: ['garant'], perguntas: [perguntaDe('aluguel', 'multa', 'nao_deu')!] });
    const v = oQueVale('aluguel', [c]);
    expect(v).toMatchObject({ manda: null, venceEm: '2027-12-30', folgaDias: 30 });
    expect(v.campos).toEqual(c.campos);
    expect(v.perguntas).toEqual(c.perguntas);
    expect(v.datas).toEqual(c.datas);
    expect([...v.quemPede]).toEqual(['Contrato']);
    expect(v.de.size + v.mudou.size).toBe(0);
  });

  it('o fim novo leva junto as datas que saem dele; o resto continua o do contrato', () => {
    const [c, a] = [original(ALUGUEL), aditivo('aluguel', FIM_NOVO)];
    const v = oQueVale('aluguel', [c, a]);
    expect(v.manda).toBe(a);
    expect(v).toMatchObject({ venceEm: '2028-12-30', folgaDias: 30 });
    expect(dias(v)).toEqual(['abre 2028-06-30', 'fecha 2028-12-30', 'fim 2029-06-30']);
    expect(v.mudou.get('1º aditivo')).toEqual([{ chave: 'prazo', rotulo: 'Prazo', antes: '60 meses, de 01/07/2023 a 30/06/2028', texto: 'De 01/07/2023 a 30/06/2029', onde: 'Página 1' }]);
    expect([...v.de.keys()]).toEqual(['prazo']);
    expect(v.campos.map((x) => x.chave)).toEqual(c.campos.map((x) => x.chave));
    expect(v.campos.filter((x) => x.chave !== 'prazo')).toEqual(c.campos.filter((x) => x.chave !== 'prazo'));
    // Cada papel continua com o que está escrito nele.
    expect(texto(c, 'prazo')).toBe('60 meses, de 01/07/2023 a 30/06/2028');
  });

  it.each([
    ['só o fim, escrito', { meses: null, inicio: null, fim: '2029-06-30' }, 'De 01/07/2023 a 30/06/2029', '2028-12-30'],
    ['mais 36 meses, contados de quando o contrato acabava', { meses: 36, inicio: '2028-07-01', fim: null }, 'De 01/07/2023 a 30/06/2031', '2030-12-30'],
  ])('prazo: %s', (_como, prazo, escrito, janela) => {
    const v = oQueVale('aluguel', [original(ALUGUEL), aditivo('aluguel', { prazo })]);
    expect(texto(v, 'prazo')).toBe(escrito);
    expect(v.venceEm).toBe(janela);
  });

  it('o aditivo que repete o que já valia não muda nada, e a página continua a do contrato', () => {
    const c = original(ALUGUEL);
    const v = oQueVale('aluguel', [c, aditivo('aluguel', { prazo: { meses: 60, inicio: '2023-07-01', fim: '2028-06-30' }, valor: { valor: 8500, diaDoMes: 10 } })]);
    expect(v.mudou.get('1º aditivo')).toEqual([]);
    expect(v.campos).toEqual(c.campos);
    expect(v.de.size).toBe(0);
  });

  it('só o valor: as datas continuam as do contrato, e o dia do mês que ele não cita também', () => {
    const v = oQueVale('aluguel', [original(ALUGUEL), aditivo('aluguel', { valor: { valor: 9200, diaDoMes: null } })]);
    expect(v).toMatchObject({ manda: null, venceEm: '2027-12-30' });
    expect(texto(v, 'valor')).toBe('R$ 9.200,00, todo dia 10');
    expect(v.mudou.get('1º aditivo')).toEqual([{ chave: 'valor', rotulo: 'Aluguel no contrato', antes: 'R$ 8.500,00, todo dia 10', texto: 'R$ 9.200,00, todo dia 10', onde: 'Página 1' }]);
  });

  it('dois aditivos: nas datas manda o último que tem uma; no resto, o último que diz', () => {
    const c = original(ALUGUEL);
    const primeiro = aditivo('aluguel', { ...FIM_NOVO, valor: { valor: 9000, diaDoMes: 5 } });
    const segundo = aditivo('aluguel', { valor: { valor: 9500, diaDoMes: null } }, '2º aditivo');
    const dois = oQueVale('aluguel', [c, primeiro, segundo]);
    expect(dois.manda).toBe(primeiro);
    expect(texto(dois, 'valor')).toBe('R$ 9.500,00, todo dia 5');
    expect(dois.mudou.get('2º aditivo')).toEqual([expect.objectContaining({ antes: 'R$ 9.000,00, todo dia 5', texto: 'R$ 9.500,00, todo dia 5' })]);
    // O terceiro encurta o contrato: é o guardado por último que vale, não a data maior.
    const terceiro = aditivo('aluguel', { prazo: { meses: null, inicio: null, fim: '2027-12-31' } }, '3º aditivo');
    const tres = oQueVale('aluguel', [c, primeiro, segundo, terceiro]);
    expect(tres.manda).toBe(terceiro);
    expect(texto(tres, 'prazo')).toBe('De 01/07/2023 a 31/12/2027');
  });

  it('a garantia e a multa trocam por inteiro', () => {
    const v = oQueVale('aluguel', [
      original(ALUGUEL),
      aditivo('aluguel', { garant: { fianca: null, caucao: null, caucaoAlugueis: null, seguroFianca: true, cessao: null }, multa: { alugueis: 2, proporcional: null, resumo: null } }),
    ]);
    expect(texto(v, 'garant')).toBe('Seguro-fiança');
    expect(texto(v, 'multa')).toBe('2 aluguéis');
  });

  it('convenção: o fim novo, com a data-base que o aditivo não repete', () => {
    const v = oQueVale('convencao', [original(CONVENCAO), aditivo('convencao', { vig: { inicio: null, fim: '2029-02-28', dataBaseDia: null, dataBaseMes: null }, piso_garcom: { funcao: 'garcom', valor: 2050, especial: null } })]);
    expect(texto(v, 'vig')).toBe('01/03/2026 a 28/02/2029; data-base em 1º de março');
    expect(texto(v, 'piso_garcom')).toBe('R$ 2.050,00');
    expect(dias(v)).toEqual(['procurar_valores 2027-01-30', 'data_base 2027-03-01', 'procurar_nova 2028-12-30', 'fim 2029-02-28']);
  });

  it('seguro: a vigência do endosso não muda o começo da apólice; a cobertura muda o que ele diz', () => {
    const v = oQueVale('seguro', [
      original(SEGURO),
      aditivo('seguro', {
        vig: { inicio: '2026-06-01', fim: '2027-02-15' },
        cob_danos_eletricos: { qual: 'danos_eletricos', limite: 50000, franquiaValor: null, franquiaPorcento: null },
        cob_roubo: { qual: 'roubo', limite: 30000, franquiaValor: 900, franquiaPorcento: null },
        cob_vidros: { qual: 'vidros', limite: 5000, franquiaValor: null, franquiaPorcento: null },
      }),
    ]);
    expect(texto(v, 'vig')).toBe('15/02/2026 a 15/02/2027');
    expect(v.mudou.get('1º aditivo')!.map((m) => `${m.rotulo}: ${m.antes} → ${m.texto}`)).toEqual([
      'Danos elétricos: Até R$ 20.000,00, franquia de R$ 1.500,00 → Até R$ 50.000,00, franquia de R$ 1.500,00',
      'Roubo: Até R$ 30.000,00, franquia de 10% → Até R$ 30.000,00, franquia de R$ 900,00',
      'Vidros: null → Até R$ 5.000,00',
    ]);
  });

  it('endosso que só muda as parcelas: a última parcela é a dele, o resto das datas é o da apólice', () => {
    const v = oQueVale('seguro', [original(SEGURO), aditivo('seguro', { par: { quantas: null, valor: null, ultima: '2027-02-10' } })]);
    expect(v).toMatchObject({ manda: null, venceEm: '2027-02-15' });
    expect(dias(v)).toEqual(['cotacao 2026-12-17', 'aviso 2027-01-16', 'parcela 2027-02-10', 'fim 2027-02-15']);
  });
});

describe('o que ainda pede conferência', () => {
  const DUAS = { fianca: false, caucao: true, caucaoAlugueis: 3, seguroFianca: false, cessao: false };

  it('sai o que um aditivo mais novo trouxe; o que nenhum trouxe continua', () => {
    const c = original(ALUGUEL, { pedePor: ['garant', 'renova'] });
    const uma = aditivo('aluguel', { garant: DUAS });
    expect([...oQueVale('aluguel', [c, uma]).quemPede]).toEqual(['Contrato']);
    expect(oQueVale('aluguel', [c, uma, aditivo('aluguel', { renova: { abreMao: false, resumo: 'valem as regras da lei' } }, '2º aditivo')]).quemPede.size).toBe(0);
  });

  it('a falta da data sai com o aditivo que tem uma; o papel suspeito não sai', () => {
    const semData = papel(
      'aluguel',
      'Contrato',
      fichaDe(ALUGUEL).filter((x) => x.chave !== 'prazo'),
      { pedePor: ['prazo', 'data'] },
    );
    expect(oQueVale('aluguel', [semData, aditivo('aluguel', FIM_NOVO)]).quemPede.size).toBe(0);
    expect([...oQueVale('aluguel', [semData, aditivo('aluguel', { valor: { valor: 9000, diaDoMes: null } })]).quemPede]).toEqual(['Contrato']);
    expect([...oQueVale('aluguel', [original(ALUGUEL), aditivo('aluguel', FIM_NOVO, 'x', { pedePor: ['suspeito'] }), aditivo('aluguel', FIM_NOVO, 'y')]).quemPede]).toEqual(['x']);
  });

  it('a pergunta do aditivo aparece ao lado do que o contrato diz, e some quando outro responde', () => {
    const pergunta = perguntaDe('aluguel', 'valor', 'nao_deu')!;
    const a = aditivo('aluguel', FIM_NOVO, '1º aditivo', { perguntas: [pergunta], pedePor: ['valor'] });
    const v = oQueVale('aluguel', [original(ALUGUEL), a]);
    expect(v.perguntas).toEqual([pergunta]);
    expect(texto(v, 'valor')).toBe('R$ 8.500,00, todo dia 10');
    expect([...v.quemPede]).toEqual(['1º aditivo']);
    const respondido = oQueVale('aluguel', [original(ALUGUEL), a, aditivo('aluguel', { valor: { valor: 9000, diaDoMes: null } }, '2º aditivo')]);
    expect(respondido.perguntas).toEqual([]);
    expect(respondido.quemPede.size).toBe(0);
  });
});

describe('como cada um aparece', () => {
  it('no contrato, o que veio do aditivo fica sem a página, que é a do outro papel', () => {
    const v = oQueVale('aluguel', [original(ALUGUEL), aditivo('aluguel', FIM_NOVO)]);
    const semPagina = semAPaginaDoAditivo(v);
    expect(semPagina.find((c) => c.chave === 'prazo')).toMatchObject({ texto: 'De 01/07/2023 a 30/06/2029', pagina: null, onde: null });
    expect(semPagina.find((c) => c.chave === 'valor')).toMatchObject({ pagina: 3, onde: 'Página 3' });
  });

  it('no aditivo, "Para conferir" mostra só o que sai dos campos dele', () => {
    const linha = (chave: string) => ({ chave, titulo: chave, texto: '', advogado: false, marca: '' });
    const todas = ['ordem', 'paginas', 'garantias', 'renovacao', 'tres_anos', 'valor', 'cinco_anos', 'mudou'].map(linha);
    expect(soDoAditivo(todas, ['valor']).map((l) => l.chave)).toEqual(['ordem', 'paginas', 'valor']);
    expect(soDoAditivo(todas, ['garant', 'prazo']).map((l) => l.chave)).toEqual(['ordem', 'paginas', 'garantias', 'cinco_anos']);
    expect(soDoAditivo(todas, []).map((l) => l.chave)).toEqual(['ordem', 'paginas']);
  });
});
