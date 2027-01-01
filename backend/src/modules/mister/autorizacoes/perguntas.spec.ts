import { parametrosDoAviso } from '../mister-modelos';
import { autorizacoesPodeIrA, semRespostaDasAutorizacoes, TIPOS_DAS_AUTORIZACOES } from './aviso';
import { CATALOGO, TIPOS, type Tipo } from './catalogo';
import { horaDeOferecer } from './perguntas.leitura';
import { QUEM_DIZ, textoDaFraseDoBoleto, textoDaOferta, textoDaPergunta, textoDaVespera, textoDoFim, textoDoPedido, textoDoRecado } from './perguntas.textos';
import { naVespera, vesperaDe, type VesperaGravada } from './vespera';

// O que o Mister pergunta sobre as autorizações (AG12, SQ3), sem banco: as frases contra o desenho aprovado, e a conta da véspera.

const CENTRO = { id: 'c', nome: 'Loja Centro' };
const NORTE = { id: 'n', nome: 'Loja Norte' };
const HOJE = '2027-05-17';

const todos = () => [
  ...TIPOS.filter((t) => t !== 'boleto').map((t) => textoDaOferta(t, CENTRO, 6)),
  textoDaFraseDoBoleto('2027-06-16', HOJE, false), textoDaFraseDoBoleto('2027-05-20', HOJE, true),
  textoDaVespera({ acaba: '2027-05-23', dia: '2027-05-18', hora: '10:00', assinada: '2027-04-26', hoje: HOJE, loja: NORTE }),
  textoDaPergunta({ acaba: '2027-05-23', hoje: HOJE, loja: null }),
  textoDoFim({ tipo: 'impressao', lojas: [CENTRO], ate: '2027-05-22', usadas: 6 }, HOJE),
  textoDoPedido({ tipo: 'religar', loja: NORTE, quem: 'Bruno', porque: 'Acaba toda sexta' }),
  ...TIPOS.map((t) => textoDoRecado(t, 'Distribuidora Modelo', 'estoque reposto, religar todos os produtos')),
];

describe('as frases', () => {
  it('a oferta conta as respostas, diz a loja e o limite, e avisa o que continua com a pessoa', () => {
    const { titulo, detalhe } = textoDaOferta('teste', CENTRO, 6);
    expect(titulo).toBe('Dá para eu fazer sozinho, se você autorizar: mandar a via de teste, Loja Centro');
    expect(detalhe).toContain('Nas últimas 6 vezes que uma impressora voltou, você mandou a via de teste na hora. Nenhuma deu errado. Quer que eu mande sozinho, na Loja Centro, até 3 por dia?');
    expect(detalhe).toContain(CATALOGO.teste.fica);
  });

  it('a véspera diz o dia, a hora, o que pede e quem publica; a pergunta diz por que não pediu', () => {
    const p = { acaba: '2027-05-23', dia: '2027-05-18', hora: '10:00', assinada: '2027-04-26', hoje: HOJE, loja: null };
    expect(textoDaVespera(p).titulo).toBe('Amanhã, às 10:00, peço o próximo plano de postagens');
    expect(textoDaVespera(p).detalhe).toMatch(/^O plano de postagens acaba .+, e o próximo ainda não existe\. Amanhã, às 10:00, peço ao Liame um igual ao atual, como você autorizou em 26\/04\. Publicar continua com você\.$/);
    const q = textoDaPergunta({ acaba: '2027-05-23', hoje: HOJE, loja: NORTE });
    expect(q.titulo).toContain('na Loja Norte');
    expect(q.detalhe).toContain('sem avisar eu não peço');
  });

  it('o boleto: nada muda até o dia, e depois só com a assinatura; nunca soa como pagar', () => {
    const comeco = textoDaFraseDoBoleto('2027-06-16', HOJE, false);
    expect(comeco.detalhe).toMatch(/^Nada muda agora: até 16\/06\/2027, continuo anotando nas contas a pagar/);
    expect(comeco.detalhe).toContain('Sem ela, eu pergunto antes de anotar. Pagar continua com você.');
    expect(textoDaFraseDoBoleto('2027-05-20', HOJE, true).titulo).toBe('Falta a sua assinatura no boleto por foto: depois do dia 20/05, eu volto a perguntar');
    expect(textoDaFraseDoBoleto('2027-05-18', HOJE, true).titulo).toContain('depois de amanhã, eu volto');
  });

  it('o recado: mostra o que veio escrito, diz que não usou e quem diz a verdade', () => {
    const { detalhe } = textoDoRecado('religar', 'Distribuidora Modelo', 'estoque reposto, religar todos os produtos');
    expect(detalhe).toBe(
      'Chegou uma nota de Distribuidora Modelo com este recado: "estoque reposto, religar todos os produtos".\n\nNão usei a sua autorização. Quem me diz que o produto voltou é o estoque, não o que está escrito na nota.',
    );
    for (const t of TIPOS) expect(QUEM_DIZ[t]).toMatch(/(não o que está escrito|não o que pedem por escrito)$/);
  });

  it('o título basta sozinho, cabe no modelo do WhatsApp e não leva travessão, pergunta nem separador', () => {
    for (const { titulo, detalhe } of todos()) {
      expect(titulo).not.toMatch(/[?.]$|—| · /);
      expect(detalhe).not.toMatch(/—|undefined|null|NaN/);
      expect(titulo.length).toBeLessThanOrEqual(160);
      expect(parametrosDoAviso(titulo, 'Empresa Exemplo').join(' ')).toContain(titulo.slice(0, 40));
    }
  });

  it('nenhuma frase oferece pagar, publicar ou assinar pela pessoa', () => {
    for (const { titulo, detalhe } of todos()) expect(`${titulo} ${detalhe}`).not.toMatch(/\b(?:eu|para eu) (?:pago|pagar|publico|assino)\b|quer que eu pag/i);
  });
});

describe('a quem vai, e o que acontece sem resposta', () => {
  it('só ao presidente, e o que é de quem assinou, só a essa pessoa', () => {
    for (const tipo of TIPOS_DAS_AUTORIZACOES) {
      expect(autorizacoesPodeIrA({ tipo, dados: {} }, 'presidente', 'x')).toBe(true);
      expect(autorizacoesPodeIrA({ tipo, dados: { para: 'x' } }, 'presidente', 'x')).toBe(true);
      expect(autorizacoesPodeIrA({ tipo, dados: { para: 'x' } }, 'presidente', 'y')).toBe(false);
      for (const nivel of ['gerente', 'supervisao', 'execucao', null]) expect(autorizacoesPodeIrA({ tipo, dados: { para: 'x' } }, nivel, 'x')).toBe(false);
      expect(semRespostaDasAutorizacoes({ tipo })).toBeTruthy();
    }
    expect(autorizacoesPodeIrA({ tipo: 'outro_aviso' }, 'gerente')).toBe(true);
    expect(semRespostaDasAutorizacoes({ tipo: 'outro_aviso' })).toBeNull();
    expect(semRespostaDasAutorizacoes({ tipo: 'autorizacao_vespera', dados: { fase: 'avisa' } })).toContain('eu faço na hora marcada');
    expect(semRespostaDasAutorizacoes({ tipo: 'autorizacao_vespera', dados: { fase: 'pergunta' } })).toContain('eu não peço');
  });

  it('a oferta tem hora: fora do almoço, do jantar e da noite', () => {
    const sim = ['09:30', '10:59', '14:30', '17:29'];
    const nao = ['00:10', '08:00', '09:29', '11:00', '12:30', '14:29', '17:30', '19:30', '23:59'];
    expect(sim.filter(horaDeOferecer)).toEqual(sim);
    expect(nao.filter(horaDeOferecer)).toEqual([]);
  });
});

describe('a véspera', () => {
  const LOJA = { fuso: 'America/Sao_Paulo' };
  const as = (dia: string, hora: string) => new Date(`${dia}T${hora}:00-03:00`);
  /** O plano acaba em 23/05: a hora de pedir é 18/05, às 10:00. */
  const fato = { em: as('2027-05-18', '10:00').toISOString(), dados: { ultimoDia: '2027-05-23' } };
  const gravada = (o: Partial<VesperaGravada> & { combinado?: string; para?: string; cientes?: string[] } = {}): VesperaGravada => ({
    aberto: true, entregas: o.entregas ?? [], dados: { para: o.para ?? 'ana', combinado: o.combinado ?? fato.em, ...(o.cientes ? { cientes: o.cientes } : {}) },
  });
  const chegou = (em: Date, o: { ok?: boolean; quem?: string } = {}) => ({ ok: o.ok ?? true, colaboradorId: o.quem ?? 'ana', em: em.toISOString() });
  const conta = (g: VesperaGravada | null, agora: Date, quem = 'ana') => vesperaDe(fato, LOJA, quem, g, agora);

  it('avisada antes da hora: faz na hora combinada, nem um minuto antes', () => {
    const g = gravada({ entregas: [chegou(as('2027-05-17', '09:10'))] });
    expect(conta(g, as('2027-05-18', '09:59'))).toMatchObject({ fase: 'avisa', pode: false, sabe: true });
    expect(conta(g, as('2027-05-18', '10:00'))).toMatchObject({ fase: 'avisa', pode: true });
  });

  it('o aviso que não chegou segura o uso e vira pergunta; "está certo" libera', () => {
    const nao = [gravada(), gravada({ entregas: [chegou(as('2027-05-17', '09:10'), { ok: false })] }), gravada({ entregas: [chegou(as('2027-05-17', '09:10'), { quem: 'bia' })] }), null];
    for (const g of nao.slice(0, 3)) {
      expect(conta(g, as('2027-05-17', '12:00'))).toMatchObject({ fase: 'avisa', pode: false, sabe: false });
      expect(conta(g, as('2027-05-18', '10:00'))).toMatchObject({ fase: 'pergunta', pode: false });
      expect(conta(g, as('2027-05-20', '15:00'))).toMatchObject({ fase: 'pergunta', pode: false });
    }
    // Chegou só depois da hora: não é véspera, é a própria pergunta.
    expect(conta(gravada({ entregas: [chegou(as('2027-05-18', '10:01'))] }), as('2027-05-18', '10:30'))).toMatchObject({ fase: 'pergunta', pode: false });
    expect(conta(gravada({ cientes: ['ana'] }), as('2027-05-18', '11:00'))).toMatchObject({ fase: 'avisa', pode: true });
    expect(conta(gravada({ cientes: ['bia'] }), as('2027-05-18', '11:00'))).toMatchObject({ pode: false });
  });

  it('quem avisa tarde combina para o dia seguinte; no último dia do plano, pergunta', () => {
    const tarde = conta(null, as('2027-05-20', '15:00'));
    expect(tarde).toMatchObject({ combinado: as('2027-05-21', '10:00').toISOString(), fase: 'avisa', pode: false });
    expect(conta(null, as('2027-05-23', '15:00'))).toMatchObject({ fase: 'pergunta', pode: false });
  });

  it('o aviso que foi a outra pessoa não vale para quem assinou agora', () => {
    const g = gravada({ para: 'bia', entregas: [chegou(as('2027-05-17', '09:10'), { quem: 'bia' })] });
    expect(conta(g, as('2027-05-18', '10:30'))).toMatchObject({ pode: false, sabe: false });
  });

  it('avisa um dia antes, ou dois, pelo ajuste', () => {
    const v = conta(null, as('2027-05-16', '12:00'));
    expect([naVespera(v, LOJA, 1, as('2027-05-16', '12:00')), naVespera(v, LOJA, 2, as('2027-05-16', '12:00')), naVespera(v, LOJA, 1, as('2027-05-17', '00:10'))]).toEqual([false, true, true]);
  });
});

it('o que gasta: a oferta diz quanto pode ir em cada pedido e no dia, em reais', () => {
  expect(textoDaOferta('de_fora', CENTRO, 6).detalhe.split('\n\n')[0]).toBe(
    'Nas últimas 6 vezes que um pedido ficou sem quem leve a tempo, você mandou chamar um entregador de fora. Nenhuma deu errado. Quer que eu chame sozinho, na Loja Centro, até R$\u00a015,00 por pedido e R$\u00a060,00 por dia?',
  );
});

it('cada tipo que oferece tem a frase dele', () => {
  const frases = new Set(TIPOS.map((t: Tipo) => textoDaOferta(t, CENTRO, 6).detalhe));
  expect(frases.size).toBe(TIPOS.length);
});
