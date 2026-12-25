import { CENTRO, COM_VALORES, CONVENCAO, daqui, EQUIPE, HOJE, NORTE, pessoa, SEM_VALORES } from './equipe-do-prototipo.teste-spec';
import {
  frasePedindo, linhaDaConvencao, linhasDaPessoa, NADA_FEITO, naOrdem, oQueFalta, ondeVale, pedeAgora, recortar, situacaoDoPrazo,
  type LinhaDoPrazo, type LojaDosPrazos, type PessoaDosPrazos, type RegrasDaLista,
} from './linhas-dos-prazos';

// A LISTA contra a do protótipo: as mesmas linhas, na mesma ordem, com as mesmas duas datas e a mesma situação. Os casos que o desenho não
// tem vêm depois: a escala que mudou, a resposta que já foi dada, o dado que falta.

const todas = (regras: RegrasDaLista = COM_VALORES): LinhaDoPrazo[] =>
  naOrdem([...EQUIPE.flatMap((x) => linhasDaPessoa(x.p, x.loja, regras)), linhaDaConvencao(CONVENCAO, HOJE, regras)!]);
const resumo = (l: LinhaDoPrazo) => [l.id, l.situacao, l.seguro, l.data];
const doDia = (hoje: string, loja: LojaDosPrazos = CENTRO): LojaDosPrazos => ({ ...loja, hoje });
const de = (p: PessoaDosPrazos, hoje = HOJE, regras: RegrasDaLista = COM_VALORES): LinhaDoPrazo[] => linhasDaPessoa(p, doDia(hoje), regras);
const so = (p: PessoaDosPrazos, tipo: LinhaDoPrazo['tipo'], hoje = HOJE, regras: RegrasDaLista = COM_VALORES) =>
  de(p, hoje, regras).filter((l) => l.tipo === tipo);

describe('a lista do protótipo', () => {
  it('as 15 linhas, na ordem do desenho, com o último dia seguro e a data da lei', () => {
    expect(todas().map(resumo)).toEqual([
      ['ferias_davi', 'passou', '2026-12-08', '2027-02-09'],
      ['exper_ana', 'chegando', '2026-12-28', '2026-12-31'],
      ['ferias_bruno', 'chegando', '2026-12-30', '2027-03-03'],
      ['rescisao_igor', 'chegando', '2026-12-30', '2027-01-01'],
      ['piso_elisa', 'chegando', '2027-01-04', '2027-01-07'],
      ['pai_otavio', 'chegando', '2027-01-05', '2027-01-20'],
      ['afasta_fabio', 'chegando', null, '2027-01-08'],
      ['exper_gustavo', 'chegando', '2027-01-08', '2027-01-11'],
      ['falta_helena', 'falta', null, null],
      ['falta_joao', 'falta', null, null],
      ['base_rio', 'emdia', '2027-01-30', '2027-03-01'],
      ['ferias_elisa', 'emdia', '2027-03-11', '2027-05-11'],
      ['ferias_carla', 'emdia', '2027-06-01', '2027-07-31'],
      ['ferias_fabio', 'emdia', '2027-07-14', '2027-09-14'],
      ['ferias_otavio', 'emdia', '2027-08-03', '2027-10-05'],
    ]);
  });

  it('as palavras de cada linha', () => {
    const palavras = Object.fromEntries(todas().map((l) => [l.id, [l.quem, l.meta, l.titulo, l.sub, l.marca]]));
    expect(palavras).toEqual({
      ferias_davi: ['Davi Rocha', 'Auxiliar de cozinha · Loja Norte', 'Férias: entregar o papel do aviso', 'Limite para terminar as férias', null],
      exper_ana: ['Ana Souza', 'Atendente · Loja Centro', 'Experiência: renovar ou encerrar', 'Completa 45 dias', null],
      ferias_bruno: ['Bruno Nunes', 'Cozinheiro · Loja Centro', 'Férias: entregar o papel do aviso', 'Limite para terminar as férias', null],
      rescisao_igor: ['Igor Martins', 'Cozinheiro · Loja Centro', 'Pagar a rescisão e entregar os papéis', '10 dias depois da saída', null],
      piso_elisa: ['Elisa Prado', 'Garçonete · Loja Centro', 'Salário abaixo do piso', 'Corrigir no pagamento de dezembro', null],
      pai_otavio: ['Otávio Reis', 'Garçom · Loja Centro', 'Licença do pai: cobrir os turnos', 'Data prevista, 10 dias', null],
      afasta_fabio: ['Fábio Lima', 'Garçom · Loja Norte', '2 afastamentos somam 13 dias', 'Mais 3 dias até aqui chegam ao 16º', '13 de 15 dias'],
      exper_gustavo: ['Gustavo Alves', 'Atendente · Loja Norte', 'Experiência: fica ou encerra', 'Completa 90 dias', null],
      falta_helena: ['Helena Castro', 'Atendente · Loja Centro', 'Falta o dia da admissão', 'Sem isso, nenhum prazo aparece', null],
      falta_joao: ['João Teles', 'Auxiliar de cozinha · Loja Norte', 'Falta o dia da admissão e o salário', 'Sem isso, nenhum prazo aparece', null],
      base_rio: ['Convenção do Rio', 'As duas lojas', 'Reajuste da equipe (data-base)', 'Índice e piso novos', null],
      ferias_elisa: ['Elisa Prado', 'Garçonete · Loja Centro', 'Férias: entregar o papel do aviso', 'Limite para terminar as férias', null],
      ferias_carla: ['Carla Dias', 'Caixa · Loja Centro', 'Férias: entregar o papel do aviso', 'Limite para terminar as férias', null],
      ferias_fabio: ['Fábio Lima', 'Garçom · Loja Norte', 'Férias: entregar o papel do aviso', 'Limite para terminar as férias', null],
      ferias_otavio: ['Otávio Reis', 'Garçom · Loja Centro', 'Férias: entregar o papel do aviso', 'Limite para terminar as férias', null],
    });
  });

  it('quem pede você até quarta, com a frase de cada um', () => {
    const pedem = todas().filter((l) => pedeAgora(l, HOJE));
    expect(pedem.map((l) => `${l.quem}: ${frasePedindo(l, HOJE)}`)).toEqual([
      'Davi Rocha: férias: entregar o papel do aviso. O dia seguro passou há 20 dias.',
      'Ana Souza: experiência: renovar ou encerrar, hoje.',
      'Bruno Nunes: férias: entregar o papel do aviso, em 2 dias.',
      'Igor Martins: pagar a rescisão e entregar os papéis, em 2 dias.',
    ]);
  });

  it('a contagem é a dos outros filtros, e a situação só escolhe o que aparece', () => {
    const sem = { situacao: null, grupo: null, loja: null, busca: '' };
    const l = todas();
    expect(recortar(l, sem).contagem).toEqual({ todos: 15, passou: 1, chegando: 7, falta: 2, emdia: 5 });
    const chegando = recortar(l, { ...sem, situacao: 'chegando' });
    expect([chegando.linhas.length, chegando.contagem.todos]).toEqual([7, 15]);
    expect(recortar(l, { ...sem, grupo: 'base' }).linhas.map((x) => x.id)).toEqual(['piso_elisa', 'base_rio']);
    expect(recortar(l, { ...sem, grupo: 'afasta' }).linhas.map((x) => x.id)).toEqual(['pai_otavio', 'afasta_fabio']);
    // A convenção vale nas duas lojas: aparece em qualquer uma.
    expect(recortar(l, { ...sem, loja: 'norte' }).linhas.map((x) => x.id)).toEqual([
      'ferias_davi', 'afasta_fabio', 'exper_gustavo', 'falta_joao', 'base_rio', 'ferias_fabio',
    ]);
    expect(recortar(l, { ...sem, busca: ' otavio ' }).linhas.map((x) => x.id)).toEqual(['pai_otavio', 'ferias_otavio']);
    expect(recortar(l, { ...sem, busca: 'ninguém assim' }).contagem).toEqual({ todos: 0, passou: 0, chegando: 0, falta: 0, emdia: 0 });
  });
});

describe('quem não vê valores', () => {
  it('a linha do piso não nasce, e a de quem falta o dado não fala do salário', () => {
    const l = todas(SEM_VALORES);
    expect(l.some((x) => x.tipo === 'piso')).toBe(false);
    expect(l.find((x) => x.id === 'falta_joao')!.titulo).toBe('Falta o dia da admissão');
    expect(l.find((x) => x.id === 'falta_helena')!.titulo).toBe('Falta o dia da admissão');
    expect(JSON.stringify(l)).not.toMatch(/sal[aá]rio|piso novos.*R\$|R\$/i);
  });
  it('quem só não tem o salário informado não vira linha para ele', () => {
    const p = { ...pessoa('carla'), salario: null };
    expect(so(p, 'falta').map((l) => [l.titulo, l.sub])).toEqual([['Falta o salário', 'Sem isso, não dá para comparar com o piso']]);
    expect(so(p, 'falta', HOJE, SEM_VALORES)).toEqual([]);
  });
});

describe('a situação, a única régua', () => {
  it.each([
    [{ semDado: false, data: '2027-01-27', seguro: '2026-12-27' }, 'passou'],
    [{ semDado: false, data: '2027-01-27', seguro: HOJE }, 'chegando'],
    [{ semDado: false, data: null, seguro: '2027-01-27' }, 'chegando'],
    [{ semDado: false, data: null, seguro: '2027-01-28' }, 'emdia'],
    [{ semDado: false, data: '2027-01-08', seguro: null }, 'chegando'],
    [{ semDado: true, data: '2026-01-01', seguro: null }, 'falta'],
    [{ semDado: false, data: null, seguro: null }, 'falta'],
  ] as const)('%j é %s', (l, situacao) => expect(situacaoDoPrazo(l, HOJE)).toBe(situacao));
});

describe('o que falta saber', () => {
  it('quem está há anos na casa e não tem as últimas férias informadas: falta o dado, e não "em dobro"', () => {
    const p = { ...pessoa('bruno'), ultimasFerias: null };
    expect(oQueFalta(p, true, HOJE)).toEqual(['ultimas_ferias']);
    expect(de(p).map((l) => [l.id, l.titulo, l.situacao])).toEqual([['falta_bruno', 'Falta o dia das últimas férias', 'falta']]);
    // A loja confirmou que ele nunca tirou: aí o prazo aparece, e já passou.
    expect(so({ ...p, nuncaTirou: true }, 'ferias')[0]).toMatchObject({ situacao: 'passou', data: '2026-03-03' });
  });
  it('sem saber o contrato, pergunta; o intermitente não tem férias, experiência nem piso por mês', () => {
    expect(oQueFalta({ ...pessoa('ana'), contrato: null, experiencia: null }, true, HOJE)).toEqual(['contrato']);
    const intermitente = { ...pessoa('davi'), contrato: 'intermitente' as const, salario: null, experiencia: null };
    expect(de(intermitente)).toEqual([]);
  });
  it('sem a folga na escala, a data das férias não é inventada', () => {
    const p = { ...pessoa('elisa'), folgas: null, piso: null };
    expect(so(p, 'ferias')[0]).toMatchObject({ situacao: 'falta', seguro: null, data: '2027-05-11', titulo: 'Férias: falta a folga na Escala' });
    // Se nem sem folga nenhuma dá mais tempo, já passou.
    expect(so({ ...pessoa('davi'), folgas: null }, 'ferias')[0]).toMatchObject({ situacao: 'passou', seguro: '2026-12-12' });
  });
});

describe('férias que já têm data', () => {
  const combinada = (comeca: string, termina: string) => ({ id: 'de1', comeca, termina, combinada: { id: 'c1', periodo: 1 } });

  it('combinadas: sai o prazo do período, entram o do papel e o do pagamento', () => {
    const p = { ...pessoa('bruno'), naEscala: [combinada('2027-01-27', '2027-02-25')] };
    expect(de(p).map((l) => [l.id, l.titulo, l.seguro, l.data])).toEqual([
      ['papel_de1', 'Férias combinadas: entregar o papel', '2026-12-28', '2027-01-27'],
      ['pagar_de1', 'Férias combinadas: pagar', '2027-01-25', '2027-01-25'],
    ]);
    // Papel entregue: some só ele. Depois de começarem, o pagamento que ninguém confirmou continua até o fim delas.
    const entregue = { ...COM_VALORES, resolvidos: new Set(['papel:de1:2027-01-27']) };
    expect(de(p, HOJE, entregue).map((l) => l.id)).toEqual(['pagar_de1']);
    expect(so(p, 'pagar', '2027-02-20')[0].situacao).toBe('passou');
    expect(so(p, 'pagar', '2027-02-26')).toEqual([]);
  });

  it('14 dias agora: os outros 16 continuam com o prazo deles', () => {
    const p = { ...pessoa('bruno'), naEscala: [combinada('2027-01-27', '2027-02-09')] };
    expect(so(p, 'ferias')[0]).toMatchObject({ sub: 'Faltam 16 dias sem data', data: '2027-03-03' });
  });

  it('marcadas direto na Escala contam, e o papel também tem prazo', () => {
    const p = { ...pessoa('elisa'), piso: null, naEscala: [{ id: 'de2', comeca: '2027-02-04', termina: '2027-03-05', combinada: null }] };
    expect(de(p).map((l) => [l.id, l.titulo])).toEqual([['papel_de2', 'Férias na Escala: entregar o papel'], ['pagar_de2', 'Férias na Escala: pagar']]);
    expect(de(p, '2027-02-05').map((l) => l.id)).toEqual([]);
  });

  it('o "já fiz" vale para aquela data: se a Escala muda o dia, o prazo volta', () => {
    const resolvidos = { ...COM_VALORES, resolvidos: new Set(['papel:de1:2027-01-27', 'pagar:de1:2027-01-27']) };
    const p = (comeca: string, termina: string) => ({ ...pessoa('bruno'), naEscala: [combinada(comeca, termina)] });
    expect(de(p('2027-01-27', '2027-02-25'), HOJE, resolvidos)).toEqual([]);
    expect(de(p('2027-01-29', '2027-02-27'), HOJE, resolvidos).map((l) => l.id)).toEqual(['papel_de1', 'pagar_de1']);
  });
});

describe('experiência', () => {
  const ana = (e: Partial<NonNullable<PessoaDosPrazos['experiencia']>>): PessoaDosPrazos => ({ ...pessoa('ana'), experiencia: { ...pessoa('ana').experiencia!, ...e } });

  it('renovada: o prazo passa ao 90º dia; "fica" tira o prazo', () => {
    expect(so(ana({ renovada: true }), 'exper')[0]).toMatchObject({ titulo: 'Experiência: fica ou encerra', data: '2027-02-14', seguro: '2027-02-11' });
    expect(so(ana({ renovada: true, ficaDepoisDe: '2027-02-14' }), 'exper')).toEqual([]);
  });
  it('o contrato que já traz as duas datas segue sozinho até o 90º dia', () => {
    expect(so(ana({ renovaSozinha: true }), 'exper', '2026-12-31')[0].data).toBe('2026-12-31');
    expect(so(ana({ renovaSozinha: true }), 'exper', '2027-01-01')[0]).toMatchObject({ data: '2027-02-14', sub: 'Completa 90 dias' });
  });
  it('sem resposta depois do 45º dia: pergunta se renovou a tempo, e para no 90º', () => {
    expect(so(ana({}), 'exper', '2027-01-02')[0]).toMatchObject({ titulo: 'Experiência: os 45 dias passaram', situacao: 'passou' });
    expect(so(ana({}), 'exper', '2027-02-15')).toEqual([]);
  });
  it('encerrar: a linha espera a saída ser registrada, e não some no dia', () => {
    const p = ana({ encerraEm: '2026-12-31' });
    expect(so(p, 'exper')[0]).toMatchObject({ titulo: 'Experiência: encerrar no dia', sub: 'Falta registrar o desligamento', seguro: '2026-12-31' });
    expect(so(p, 'exper', '2027-01-03')[0]).toMatchObject({ situacao: 'passou', sub: 'Sem a saída registrada, virou contrato normal' });
    // Registrada a saída, só existe a rescisão.
    expect(de({ ...p, saiuEm: '2026-12-31' }).map((l) => l.tipo)).toEqual(['rescisao']);
  });
});

describe('rescisão', () => {
  const igor = (feito: Partial<PessoaDosPrazos['rescisao']>): PessoaDosPrazos => ({ ...pessoa('igor'), rescisao: { ...NADA_FEITO, ...feito } });

  it('sem o comprovante, o prazo continua aberto; feito tudo, sai', () => {
    expect(so(igor({ pagoEm: HOJE }), 'rescisao')[0].titulo).toBe('Rescisão: falta o comprovante, o exame de saída e entregar os papéis');
    expect(so(igor({ pagoEm: HOJE, comComprovante: true, exameEm: HOJE }), 'rescisao')[0].titulo).toBe('Rescisão: falta entregar os papéis');
    expect(so(igor({ pagoEm: HOJE, comComprovante: true, exameEm: HOJE, papeisEm: HOJE }), 'rescisao')).toEqual([]);
  });
  it('a saída antiga em que ninguém mexeu não é cobrada; a que começou, só sai pronta', () => {
    expect(so(igor({}), 'rescisao', '2027-01-31')).toHaveLength(1);
    expect(so(igor({}), 'rescisao', '2027-02-01')).toEqual([]);
    expect(so(igor({ exameEm: '2026-12-29' }), 'rescisao', '2027-06-01')[0].situacao).toBe('passou');
  });
  it('quem saiu não tem mais nenhum outro prazo', () => {
    expect(de({ ...pessoa('otavio'), saiuEm: '2026-12-26' }).map((l) => l.tipo)).toEqual(['rescisao']);
  });
});

describe('afastamento e licença do pai', () => {
  it('só entra a partir do ajuste; passou de 15, o dia seguro é o 15º', () => {
    const p = pessoa('fabio');
    expect(so({ ...p, afastamentos: p.afastamentos.slice(0, 1) }, 'afasta')).toEqual([]);
    expect(so({ ...p, afastamentos: [{ primeiroDia: '2026-12-15', dias: 10 }] }, 'afasta', HOJE, { ...COM_VALORES, afastamentoCom: 10 })[0]).toMatchObject({
      titulo: 'Afastamento de 10 dias', sub: 'Mais 6 dias até aqui chegam ao 16º',
    });
    const passou = so({ ...p, afastamentos: [{ primeiroDia: '2026-11-09', dias: 9 }, { primeiroDia: '2026-12-15', dias: 8 }] }, 'afasta')[0];
    expect(passou).toMatchObject({ situacao: 'passou', seguro: '2026-12-20', marca: '17 de 15 dias', sub: 'Do 16º dia em diante, é com a Previdência' });
  });

  it('a data certa muda a conta; a prevista que passou pede o dia do nascimento', () => {
    const p = pessoa('otavio');
    const com = (licenca: PessoaDosPrazos['licenca']) => ({ ...p, licenca });
    expect(so(com({ dia: '2027-01-15', certa: true, anotadaEm: '2027-01-15' }), 'pai', '2027-01-15')[0]).toMatchObject({ sub: 'Data certa, 10 dias', seguro: '2027-01-15' });
    expect(so(p, 'pai', '2027-01-21')[0]).toMatchObject({ titulo: 'Licença do pai: anotar o dia do nascimento', situacao: 'passou' });
    expect(so(com({ dia: '2027-01-15', certa: true, anotadaEm: '2027-01-15' }), 'pai', '2027-01-25')).toEqual([]);
    // Quem soube em cima da hora não perdeu o dia seguro.
    expect(so(com({ dia: '2027-01-05', certa: false, anotadaEm: HOJE }), 'pai')[0]).toMatchObject({ seguro: HOJE, situacao: 'chegando' });
  });
});

describe('o reajuste e as respostas', () => {
  it('"já fiz" passa ao ano seguinte; na data, a linha pede para conferir a folha', () => {
    expect(linhaDaConvencao(CONVENCAO, '2027-03-01', COM_VALORES)).toMatchObject({ titulo: 'Reajuste da equipe: conferir a folha', seguro: '2027-03-01' });
    const feito = { ...COM_VALORES, resolvidos: new Set(['base:rio:2027-03-01']) };
    expect(linhaDaConvencao(CONVENCAO, '2027-03-05', feito)).toMatchObject({ data: '2028-03-01', situacao: 'emdia' });
    expect(linhaDaConvencao({ ...CONVENCAO, lojas: [] }, HOJE, COM_VALORES)).toBeNull();
    expect(linhaDaConvencao({ ...CONVENCAO, dataBase: null }, HOJE, COM_VALORES)).toBeNull();
  });
  it('em quais lojas ela vale', () => {
    expect(ondeVale({ lojas: ['A'], lojasDaEmpresa: 1 })).toBe('A');
    expect(ondeVale({ lojas: ['A'], lojasDaEmpresa: 2 })).toBe('A');
    expect(ondeVale({ lojas: ['A', 'B', 'C'], lojasDaEmpresa: 3 })).toBe('Todas as lojas');
  });
  it('adiado: continua na lista, sai de quem pede você e volta no dia', () => {
    const adiado = { ...COM_VALORES, adiados: new Map([[so(pessoa('bruno'), 'ferias')[0].chave, daqui(1)]]) };
    const hoje = so(pessoa('bruno'), 'ferias', HOJE, adiado)[0];
    expect([hoje.adiadoAte, hoje.situacao, pedeAgora(hoje, HOJE)]).toEqual([daqui(1), 'chegando', false]);
    const amanha = so(pessoa('bruno'), 'ferias', daqui(1), adiado)[0];
    expect([amanha.adiadoAte, pedeAgora(amanha, daqui(1))]).toEqual([null, true]);
  });
  it('o piso respondido não volta até a convenção mudar o piso', () => {
    const certo = { ...COM_VALORES, resolvidos: new Set(['piso:elisa:2026-03-01']) };
    expect(so(pessoa('elisa'), 'piso', HOJE, certo)).toEqual([]);
    const novo = { ...pessoa('elisa'), piso: { centavos: 199000, desde: '2027-03-01' } };
    expect(so(novo, 'piso', '2027-03-02', certo)).toHaveLength(1);
  });
  it('a loja de cada um é a da pessoa', () => {
    expect(linhasDaPessoa(pessoa('davi'), NORTE, COM_VALORES)[0]).toMatchObject({ unidadeId: 'norte', meta: 'Auxiliar de cozinha · Loja Norte' });
  });
});
