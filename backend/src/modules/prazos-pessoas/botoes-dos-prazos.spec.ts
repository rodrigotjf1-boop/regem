import { contarAtrasos } from './detalhes-da-gaveta';
import { dialogoDa, eventoDa, lembrarAte, O_QUE_GRAVA, type DialogoDaAcao } from './dialogos-da-gaveta';
import { CENTRO, COM_VALORES, CONVENCAO, daqui, EQUIPE, HOJE, pessoa } from './equipe-do-prototipo.teste-spec';
import { ACOES, corpoDaGaveta, SEM_DETALHES, type ChaveDaAcao, type ContextoDaGaveta } from './gaveta-do-prazo';
import { familiaDoHistorico, passoDoHistorico, podeDesfazer, textoDoEvento, type EventoGravado } from './historico-dos-prazos';
import { linhaDaConvencao, linhasDaPessoa, NADA_FEITO, type ExperienciaDela, type LinhaDoPrazo, type PessoaDosPrazos } from './linhas-dos-prazos';

// OS BOTÕES da gaveta: o diálogo de cada um, o que ele grava, como isso aparece no histórico e até quando se desfaz. E os atrasos, contados
// pelo ponto. Sem banco.

const contexto = (p: PessoaDosPrazos | null, hoje: string): ContextoDaGaveta => ({
  hoje, pessoa: p, loja: { ...CENTRO, hoje }, convencao: null, detalhes: SEM_DETALHES, comValores: true, ehPresidente: true, comRecado: true,
});
const linha = (p: PessoaDosPrazos, tipo: LinhaDoPrazo['tipo'], hoje = HOJE): LinhaDoPrazo => {
  const l = linhasDaPessoa(p, { ...CENTRO, hoje }, COM_VALORES).find((x) => x.tipo === tipo);
  if (!l) throw new Error(`${p.nome} não tem a linha ${tipo}`);
  return l;
};
const abrir = (chave: ChaveDaAcao, p: PessoaDosPrazos, tipo: LinhaDoPrazo['tipo'], hoje = HOJE): DialogoDaAcao => {
  const d = dialogoDa(chave, linha(p, tipo, hoje), contexto(p, hoje));
  if (!d) throw new Error(`${chave} não abre diálogo`);
  return d;
};

/** Os que levam a outra tela, imprimem, ou têm formulário próprio. */
const SEM_DIALOGO: readonly ChaveDaAcao[] = ['completar', 'escolher_data', 'imprimir', 'ver_convencao', 'cobrir', 'desligar', ...ACOES.filter((a) => a.startsWith('recado_'))];

describe('o diálogo de cada botão', () => {
  it('em qualquer dia, todo botão que grava tem o dele, e o dia sugerido cabe na faixa', () => {
    const marcada = { id: 'de1', comeca: '2027-01-27', termina: '2027-02-25', combinada: { id: 'f1', periodo: 1 } };
    const saida = { ...pessoa('igor'), rescisao: { ...NADA_FEITO, contaEm: '2026-12-23', pagoEm: '2026-12-29', exameEm: '2026-12-29' } };
    const ana = (e: Partial<ExperienciaDela>): PessoaDosPrazos => ({ ...pessoa('ana'), experiencia: { ...pessoa('ana').experiencia!, ...e } });
    const gente = [
      ...EQUIPE.map((x) => x.p), { ...pessoa('bruno'), naEscala: [marcada] }, saida,
      ana({ renovada: true }), ana({ renovaSozinha: true }), ana({ encerraEm: '2026-12-31' }), { ...pessoa('otavio'), licenca: { dia: '2026-12-20', certa: true, anotadaEm: '2026-12-21' } },
    ];
    const vistos = new Set<ChaveDaAcao>();
    for (let n = 1; n <= 400; n += 3) {
      const hoje = daqui(n);
      const linhas: Array<[LinhaDoPrazo, PessoaDosPrazos | null]> = gente.flatMap((p) => linhasDaPessoa(p, { ...CENTRO, hoje }, COM_VALORES).map((l): [LinhaDoPrazo, PessoaDosPrazos] => [l, p]));
      const base = linhaDaConvencao(CONVENCAO, hoje, COM_VALORES);
      if (base) linhas.push([base, null]);
      for (const [l, p] of linhas) {
        const c = contexto(p, hoje);
        for (const { chave, rota } of corpoDaGaveta(l, c).acoes) {
          vistos.add(chave);
          const d = dialogoDa(chave, l, c);
          const onde = `${chave} em ${l.id}, ${hoje}`;
          expect([onde, d === null]).toEqual([onde, SEM_DIALOGO.includes(chave)]);
          if (rota) expect([onde, d]).toEqual([onde, null]);
          if (!d) continue;
          expect([onde, JSON.stringify(d).match(/undefined|null null|NaN|[—–]/)]).toEqual([onde, null]);
          if (d.dia) expect([onde, d.dia.min <= (d.dia.valor ?? d.dia.max) && (d.dia.valor ?? d.dia.min) <= d.dia.max]).toEqual([onde, true]);
          const grava = eventoDa(chave, d.dia?.valor ?? d.dia?.max ?? null, c);
          expect([onde, grava !== null]).toEqual([onde, O_QUE_GRAVA[chave] !== undefined]);
          if (O_QUE_GRAVA[chave]?.[1]) expect([onde, O_QUE_GRAVA[chave]![1]]).toEqual([onde, l.tipo]);
        }
      }
    }
    // Nenhum botão ficou sem ser visto.
    expect(ACOES.filter((a) => !vistos.has(a))).toEqual([]);
  });

  it('renovar e encerrar dizem as datas antes de mudar o contrato', () => {
    const ana = pessoa('ana');
    expect(abrir('renovar', ana, 'exper')).toEqual({
      titulo: 'Renovar a experiência de Ana?', confirmar: 'Renovar', dia: null,
      pares: [
        { nome: 'Vai até', valor: 'domingo, 14/02/2027', nota: null }, { nome: 'Assinar até', valor: 'quinta, 31/12', nota: null },
        { nome: 'Quem informa o governo', valor: 'A contabilidade, com estas datas', nota: null },
      ],
      textos: ['É a única renovação que a lei permite. O papel para assinar fica pronto aqui.'],
    });
    expect(eventoDa('renovar', null, contexto(ana, HOJE))).toEqual({ acao: 'renovou', dia: HOJE, ate: '2027-02-14' });
    expect(abrir('encerrar', ana, 'exper').pares).toEqual([
      { nome: 'Último dia de trabalho', valor: 'quinta, 31/12', nota: null }, { nome: 'Aviso prévio e 40% do FGTS', valor: 'Não tem', nota: null },
      { nome: 'Pagar a rescisão até', valor: 'domingo, 10/01/2027', nota: 'Último dia seguro: sexta, 08/01/2027' },
    ]);
    // O dia do evento é o do fim: é nele que a experiência se encerra, e não no dia em que se tocou.
    expect(eventoDa('encerrar', null, contexto(ana, HOJE))).toEqual({ acao: 'encerra', dia: '2026-12-31', ate: null });
  });

  it('a renovação esquecida só vale com um dia de antes do fim', () => {
    expect(abrir('renovou_a_tempo', pessoa('ana'), 'exper', '2027-01-04').dia).toEqual({ rotulo: 'Assinada em', min: '2026-11-17', max: '2026-12-31', valor: null });
    expect(eventoDa('renovou_a_tempo', '2026-12-30', contexto(pessoa('ana'), '2027-01-04'))).toEqual({ acao: 'renovou', dia: '2026-12-30', ate: '2027-02-14' });
  });

  it('"lembrar depois" vai até o último dia seguro; passado ele, até a data da lei; sem nenhuma, uma semana', () => {
    const l = (seguro: string | null, data: string | null, situacao: LinhaDoPrazo['situacao'] = 'chegando') => lembrarAte({ seguro, data, situacao }, HOJE);
    expect(l('2027-01-04', '2027-01-07')).toBe('2027-01-04');
    expect(l('2026-12-28', '2026-12-31')).toBe('2026-12-31');
    expect(l('2026-12-08', '2026-12-20', 'passou')).toBe('2027-01-04');
    expect(l(null, null, 'falta')).toBe('2027-01-27');
    const d = abrir('adiar', pessoa('elisa'), 'piso').dia!;
    expect(d).toEqual({ rotulo: 'Lembrar em', min: '2026-12-29', max: '2027-01-04', valor: '2026-12-29' });
  });

  it('desfazer as férias diz quais são e o que não volta', () => {
    const p = { ...pessoa('bruno'), naEscala: [{ id: 'de1', comeca: '2027-01-27', termina: '2027-02-25', combinada: { id: 'f1', periodo: 1 } }] };
    expect(abrir('desfazer_ferias', p, 'papel').textos).toEqual(['Elas saem daqui e da Escala: de 27/01/2027 a 25/02/2027. Os turnos que saíram desses dias não voltam sozinhos.']);
  });
});

describe('o histórico', () => {
  const evento = (e: Partial<EventoGravado>): EventoGravado => ({
    id: 'e1', tipo: 'rescisao', chave: 'rescisao:igor:2026-12-22', acao: 'pago', dia: HOJE, ate: null, assunto: null, campos: [], por: 'u1', nome: 'Paula Presidente', perfil: 'presidente',
    em: `${HOJE}T12:14:00.000Z`, foiDesfeito: false, desfez: null, ...e,
  });

  it('cada passo nas palavras da tela, com o dia quando ele não é o de hoje', () => {
    const t = (e: Partial<EventoGravado>) => textoDoEvento(evento(e));
    expect([t({}), t({ dia: '2026-12-26' }), t({ acao: 'conta', dia: '2026-12-23' }), t({ acao: 'comprovante', dia: null })]).toEqual([
      'Pagou a rescisão', 'Pagou a rescisão, no dia 26/12/2026', 'A conta da rescisão chegou, no dia 23/12/2026', 'Guardou o comprovante do pagamento',
    ]);
    expect(t({ tipo: 'exper', acao: 'renovou', ate: '2027-02-14' })).toBe('Renovou a experiência até 14/02/2027');
    expect(t({ tipo: 'exper', acao: 'encerra', dia: '2026-12-31' })).toBe('Encerra a experiência em 31/12/2026');
    expect(t({ acao: 'adiado', ate: '2026-12-30' })).toBe('Pediu para lembrar em 30/12/2026');
    expect(t({ tipo: 'ferias', acao: 'combinou', dia: '2027-01-27', ate: '2027-02-25' })).toBe('Combinou as férias de 27/01/2027 a 25/02/2027');
    expect(t({ tipo: 'falta', acao: 'dados', campos: ['admissao', 'contrato', 'ferias'] })).toBe('Informou o dia da admissão, o contrato e as últimas férias');
    // Quem não vê o salário recebe a lista sem ele: a frase não diz que há mais alguma coisa.
    expect(t({ tipo: 'falta', acao: 'dados', campos: [] })).toBe('Mudou os dados');
    expect(t({ tipo: 'pai', acao: 'licenca', campos: ['certa'], dia: '2027-01-18' })).toBe('Anotou o dia do nascimento: 18/01/2027');
    expect(t({ tipo: 'pai', acao: 'licenca', campos: ['prevista'], dia: '2027-01-20' })).toBe('Anotou a data prevista da licença do pai: 20/01/2027');
    expect(t({ tipo: 'pai', acao: 'licenca', campos: ['prevista'], dia: null })).toBe('Tirou a data da licença do pai');
    expect([t({ tipo: 'saida', acao: 'protecao', dia: '2027-05-10' }), t({ tipo: 'saida', acao: 'protecao', dia: null })]).toEqual(['Anotou que tem proteção até 10/05/2027', 'Tirou a data da proteção']);
    expect(t({ acao: 'recado', assunto: 'rescisao' })).toBe('Cobrou a conta da rescisão da contabilidade');
    const antes = { tipo: 'rescisao' as const, acao: 'pago' as const, dia: '2026-12-26', ate: null, assunto: null, campos: [], em: `${HOJE}T12:14:00.000Z` };
    expect(t({ acao: 'desfeito', desfez: antes })).toBe('Desfez: pagou a rescisão');
  });

  it('quem fez e quando, para quem está lendo', () => {
    expect(passoDoHistorico(evento({}), 'u1', HOJE, true)).toMatchObject({ quem: 'você', quando: 'hoje às 09:14', podeDesfazer: true });
    expect(passoDoHistorico(evento({}), 'u2', '2026-12-30', false)).toMatchObject({ quem: 'Paula Presidente', podeDesfazer: false });
  });

  it('as férias são três prazos de uma coisa só; a data-base mostra também a convenção', () => {
    expect(familiaDoHistorico('papel')).toEqual(['ferias', 'papel', 'pagar']);
    expect(familiaDoHistorico('base')).toEqual(['base', 'convencao']);
    expect(familiaDoHistorico('exper')).toEqual(['exper']);
  });

  it('desfaz-se o que diz como o prazo está, por quem poderia ter feito, enquanto é recente ou é a vez de agora', () => {
    const agora = new Date(`${HOJE}T15:00:00Z`);
    const presidente = { mexe: true, ehPresidente: true };
    const gerente = { mexe: true, ehPresidente: false };
    const pode = (e: Partial<EventoGravado>, quem = presidente, chave: string | null = null, quando = agora) => podeDesfazer(evento(e), quem, chave, quando);
    expect(pode({})).toBe(true);
    expect([pode({ foiDesfeito: true }), pode({ acao: 'recado', assunto: 'rescisao' }), pode({ acao: 'comprovante' }), pode({ tipo: 'ferias', acao: 'combinou' }), pode({ acao: 'desfeito' })]).toEqual([false, false, false, false, false]);
    expect(pode({}, { mexe: false, ehPresidente: true })).toBe(false);
    // O gerente desfaz o exame, que é dele também; o pagamento, não.
    expect([pode({ acao: 'exame' }, gerente), pode({ acao: 'pago' }, gerente), pode({ acao: 'adiado', ate: '2026-12-30' }, gerente)]).toEqual([true, false, true]);
    const depois = new Date(agora.getTime() + 40 * 86_400_000);
    expect([pode({}, presidente, null, depois), pode({}, presidente, 'rescisao:igor:2026-12-22', depois)]).toEqual([false, true]);
  });
});

describe('os atrasos, pelo ponto', () => {
  const turno = (dia: string) => ({ inicio: new Date(`${dia}T21:00:00Z`), fim: new Date(`${dia}T23:59:00Z`) });
  const as = (dia: string, hora: string) => new Date(`${dia}T${hora}:00Z`);
  it('conta o turno que começou depois da tolerância; o sem marca não é atraso', () => {
    const turnos = [turno('2026-12-01'), turno('2026-12-02'), turno('2026-12-03'), turno('2026-12-04')];
    // Chegou antes; cinco minutos depois, na tolerância; vinte depois; e um dia sem bater.
    expect(contarAtrasos(turnos, [as('2026-12-01', '20:40'), as('2026-12-02', '21:05'), as('2026-12-03', '21:20')])).toBe(1);
    // Voltou do intervalo tarde: a entrada do dia é a primeira.
    expect(contarAtrasos([turno('2026-12-01')], [as('2026-12-01', '20:58'), as('2026-12-01', '22:30')])).toBe(0);
  });
  it('sem marca nenhuma, não dá para dizer: não é "nenhum atraso"', () => {
    expect(contarAtrasos([turno('2026-12-01')], [])).toBeNull();
    expect(contarAtrasos([], [])).toBeNull();
    // Bateu muito antes do turno: não é a entrada dele.
    expect(contarAtrasos([turno('2026-12-01')], [as('2026-12-01', '12:00')])).toBeNull();
  });
});
