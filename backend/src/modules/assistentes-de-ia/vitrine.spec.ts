import { randomUUID } from 'node:crypto';
import { ASSISTENTES, ehAssistente, NOME_DO_ASSISTENTE } from './chegada.regras';
import { enderecoDaPagina, fatosDaLoja, horarioDaSemana, proximoFeriado, telefoneDaPagina, telefoneEscrito } from './fatos-da-vitrine';
import { foraDosAssistentes } from './leem';
import { emOrdem, noRegem, proximaConferencia, situacaoDoFato, type Fato } from './vitrine.contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O cartão "Assistentes de IA": as contas do desenho (`mockups/regem-ia-do-dono.html`), com os 14 casos dele, e o que sai do cardápio público.

const fato = (id: string, loja: string, nome: string, o: Partial<Fato>): Fato => ({ id, item: 'horario', nome, unidadeId: null, loja, muda: 'horarios', regem: null, ...o });
const C = 'Loja Centro', N = 'Loja Norte';
const DO_DESENHO: Fato[] = [
  fato('c-qui', C, 'Horário de quinta', { regem: 'Das 18:00 às 23:30', google: 'Das 18:00 às 22:00' }),
  fato('c-sem', C, 'Horário dos outros dias', { regem: 'Das 18:00 às 23:30', google: 'Das 18:00 às 23:30' }),
  fato('c-fer', C, 'Feriado de 07/09', { regem: 'Fechada', google: null }),
  fato('c-tel', C, 'Telefone', { regem: '(21) 5555-0140', google: '(21) 5555-0140' }),
  fato('c-end', C, 'Endereço', { regem: 'Rua das Palmeiras, 120', google: 'Rua das Palmeiras, 120' }),
  fato('c-link', C, 'Link para pedir', { regem: 'Cardápio do Regem', google: 'Cardápio do Regem' }),
  fato('c-desc', C, 'Descrição dos pratos', { tem: 36, de: 48 }),
  fato('c-ale', C, 'Alérgenos', { tem: 31, de: 48 }),
  fato('n-sem', N, 'Horário da semana', { regem: 'Das 18:00 às 23:00', google: 'Das 18:00 às 23:00' }),
  fato('n-fer', N, 'Feriado de 07/09', { regem: 'Das 12:00 às 22:00', google: 'Das 12:00 às 22:00' }),
  fato('n-tel', N, 'Telefone', { regem: '(21) 5555-0172', google: '(21) 5555-0199', contato: true }),
  fato('n-end', N, 'Endereço', { regem: 'Avenida do Porto, 88', google: 'Avenida do Porto, 88' }),
  fato('n-combo', N, 'Preço do Combo da Praça', { regem: 'R$\u00a042,90', google: 'R$\u00a039,90' }),
  fato('n-desc', N, 'Descrição dos pratos', { tem: 48, de: 48 }),
];

describe('a situação de cada item', () => {
  it('os 14 casos do desenho', () => {
    expect(DO_DESENHO.map((f) => [f.id, situacaoDoFato(f)])).toEqual([
      ['c-qui', 'diferente'], ['c-sem', 'certo'], ['c-fer', 'branco'], ['c-tel', 'certo'], ['c-end', 'certo'], ['c-link', 'certo'], ['c-desc', 'preencher'], ['c-ale', 'preencher'],
      ['n-sem', 'certo'], ['n-fer', 'certo'], ['n-tel', 'diferente'], ['n-end', 'certo'], ['n-combo', 'diferente'], ['n-desc', 'certo'],
    ]);
  });
  it('o telefone que não é da loja vem primeiro, e o que está certo por último', () => {
    expect(emOrdem(DO_DESENHO).slice(0, 7).map((f) => f.id)).toEqual(['n-tel', 'c-qui', 'n-combo', 'c-fer', 'c-ale', 'c-desc', 'c-end']);
  });
  it('sem o Google, só falta o que a loja não preencheu', () => {
    expect([situacaoDoFato({ regem: 'Fechada' }), situacaoDoFato({ regem: null }), situacaoDoFato({ regem: null, tem: 0, de: 3 }), situacaoDoFato({ regem: null, tem: 3, de: 3 })]).toEqual([
      'certo', 'preencher', 'preencher', 'certo',
    ]);
    expect([noRegem({ regem: null, tem: 36, de: 48 }), noRegem({ regem: null, tem: 0, de: 1 }), noRegem({ regem: null })]).toEqual(['36 de 48 pratos', '0 de 1 prato', 'Falta preencher']);
  });
  it('a próxima conferência: o começo do mês, ou uma semana antes do feriado', () => {
    expect(proximaConferencia('2027-08-17', '2027-09-07')).toEqual({ dia: '2027-08-31', porFeriado: true });
    expect(proximaConferencia('2027-08-17', '2027-10-12')).toEqual({ dia: '2027-09-01', porFeriado: false });
    expect(proximaConferencia('2027-08-31', '2027-09-07')).toEqual({ dia: '2027-09-01', porFeriado: false });
    expect(proximaConferencia('2027-12-10', null)).toEqual({ dia: '2028-01-01', porFeriado: false });
    expect(proximaConferencia('2027-12-10', '2027-12-25')).toEqual({ dia: '2027-12-18', porFeriado: true });
  });
});

describe('o que sai do cardápio público', () => {
  const todoDia = (abre: string, fecha: string, dias = [0, 1, 2, 3, 4, 5, 6]) => dias.map((dia) => ({ dia, abre, fecha, ativo: true }));

  it('o horário da semana, com os dias iguais juntos', () => {
    expect(horarioDaSemana(todoDia('18:00', '23:30'))).toBe('Das 18:00 às 23:30');
    expect(horarioDaSemana([...todoDia('18:00', '23:30', [1, 2, 3, 4, 5]), ...todoDia('12:00', '22:00', [0, 6])])).toBe('De segunda a sexta das 18:00 às 23:30; sábado e domingo das 12:00 às 22:00');
    expect(horarioDaSemana([...todoDia('18:00', '23:00', [1, 3]), ...todoDia('18:00', '22:00', [4])])).toBe('Segunda e quarta das 18:00 às 23:00; quinta das 18:00 às 22:00');
    expect(horarioDaSemana([{ dia: 1, abre: '18:00', fecha: '23:00', ativo: false }, { dia: 9, abre: '18:00', fecha: '23:00' }, { dia: 2, abre: '25:00', fecha: '23:00' }, null])).toBe('');
    expect(horarioDaSemana(undefined)).toBe('');
  });

  it('o telefone e o endereço, como a página entrega', () => {
    expect(telefoneDaPagina({ whatsapp: '(21) 5555-0140', contatoLoja: '(21) 5555-0199' })).toBe('2155550140');
    expect(telefoneDaPagina({ whatsapp: 'chame no balcão', contatoLoja: '21 5555.0199' })).toBe('2155550199');
    expect(telefoneDaPagina({ whatsapp: '190' })).toBe('');
    expect([telefoneEscrito('+5521955550140'), telefoneEscrito('2155550140'), telefoneEscrito('5555014099')]).toEqual(['(21) 95555-0140', '(21) 5555-0140', '(55) 5501-4099']);
    expect(enderecoDaPagina({ rua: 'Rua das Palmeiras', numero: '120', bairro: 'Centro', cidade: 'Rio de Janeiro' })).toBe('Rua das Palmeiras, 120, Centro, Rio de Janeiro');
    expect(enderecoDaPagina({ rua: 'Rua das Palmeiras', numero: '120' })).toBe('');
  });

  it('o feriado: o que a página já diz, ou o que a loja não respondeu, o que vier primeiro', () => {
    const menu = { diasEspeciais: { proximos: [{ data: '2027-09-07', dataFim: null, funcionamento: 'fechada', conjunto: 'todos' }] } };
    expect(proximoFeriado(menu, [])).toEqual({ data: '2027-09-07', regem: 'Fechada' });
    expect(proximoFeriado(menu, [{ data: '2027-09-20', nome: 'Feriado da cidade', normal: null }])).toEqual({ data: '2027-09-07', regem: 'Fechada' });
    expect(proximoFeriado({}, [{ data: '2027-09-07', nome: 'Independência', normal: '18:00 às 23:30' }])).toEqual({
      data: '2027-09-07', regem: null, nota: 'Falta dizer como a loja fica. Sem resposta, o assistente diz o horário de sempre (18:00 às 23:30).',
    });
    // O dia só da retirada não está nos dados da página.
    expect(proximoFeriado({ diasEspeciais: { proximos: [{ data: '2027-09-07', funcionamento: 'fechada', conjunto: 'retirada' }] } }, [])).toBeNull();
  });

  it('a loja inteira: conta cada prato uma vez, e "ninguém respondeu" não é "não contém"', () => {
    const p = (o: any = {}) => ({ id: randomUUID(), nome: 'Prato', descricao: 'Com queijo', alergenos: { gluten: 'nao' }, ...o });
    const repetido = p();
    const menu = {
      loja: { nome: 'Loja Centro', whatsapp: '21 5555-0140', endereco: { rua: 'Rua das Palmeiras', numero: '120', cidade: 'Rio de Janeiro' } },
      horarios: todoDia('18:00', '23:30'), horariosRetirada: todoDia('18:00', '01:00'),
      produtos: [repetido, repetido, p({ descricao: '  ' }), p({ alergenos: null }), p({ descricao: null, alergenos: null })],
    };
    const { fatos, feriado } = fatosDaLoja({ unidadeId: null, nome: 'Loja Centro', cardapioId: 'k1' }, menu, []);
    expect(feriado).toBeNull();
    expect(fatos.map((f) => [f.id, situacaoDoFato(f), noRegem(f)])).toEqual([
      ['k1:horario', 'certo', 'Das 18:00 às 23:30'], ['k1:telefone', 'certo', '(21) 5555-0140'], ['k1:endereco', 'certo', 'Rua das Palmeiras, 120, Rio de Janeiro'],
      ['k1:link', 'certo', 'Cardápio do Regem'], ['k1:descricao', 'preencher', '2 de 4 pratos'], ['k1:alergenos', 'preencher', '2 de 4 pratos'],
    ]);
    expect(fatos[0].nota).toBe('A página diz o horário da entrega. O da retirada é outro.');
  });

  it('a loja sem nada preenchido diz o que falta, sem inventar', () => {
    const { fatos } = fatosDaLoja({ unidadeId: null, nome: 'Loja Centro', cardapioId: 'k1' }, { loja: {}, produtos: [] }, []);
    expect(fatos.map((f) => [f.item, situacaoDoFato(f)])).toEqual([['horario', 'preencher'], ['telefone', 'preencher'], ['endereco', 'preencher'], ['link', 'certo']]);
    expect(fatos.filter((f) => f.regem === null).every((f) => !!f.nota)).toBe(true);
  });
});

describe('a chave que tira o cardápio dos assistentes, lida a cada página aberta', () => {
  const guardado = process.env.EDGE_MODE;
  afterEach(() => (guardado === undefined ? delete process.env.EDGE_MODE : (process.env.EDGE_MODE = guardado)));
  const banco = (resposta: () => any) => ({ execute: jest.fn(async () => resposta()) }) as any;
  const falha = (code: string) => () => { throw Object.assign(new Error('falhou'), { cause: { code } }); };

  it('no servidor da loja nenhuma consulta sai: a tabela não existe lá', async () => {
    for (const modo of ['true', '1', ' TRUE ']) {
      process.env.EDGE_MODE = modo;
      const db = banco(falha('42P01'));
      await expect(foraDosAssistentes(db, 'um-token')).resolves.toBe(false);
      expect(db.execute).not.toHaveBeenCalled();
    }
  });

  it('na nuvem ela pergunta: com a linha, fora; sem a linha ou sem a tabela, eles leem; outra falha não se esconde', async () => {
    delete process.env.EDGE_MODE;
    const com = banco(() => ({ rows: [{ fora: 1 }] }));
    await expect(foraDosAssistentes(com, 'um-token')).resolves.toBe(true);
    expect(com.execute).toHaveBeenCalledTimes(1);
    await expect(foraDosAssistentes(banco(() => ({ rows: [] })), 'um-token')).resolves.toBe(false);
    await expect(foraDosAssistentes(banco(falha('42P01')), 'um-token')).resolves.toBe(false);
    await expect(foraDosAssistentes(banco(falha('57P01')), 'um-token')).rejects.toThrow('falhou');
  });
});

it('quem chega é contado só por um nome da lista fechada', () => {
  expect(ASSISTENTES.every((a) => ehAssistente(a) && !!NOME_DO_ASSISTENTE[a])).toBe(true);
  expect(['google', 'ChatGPT', '', null, 1, ['chatgpt'], 'constructor'].some(ehAssistente)).toBe(false);
});
