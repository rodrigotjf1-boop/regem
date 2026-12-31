import type { Lida } from '../avaliacoes.leitura';
import { osMotivos } from './motivos.leitura';
import { chaveDoMotivo, comoVamosSaber, daLoja, DIAS_PARA_OLHAR, estadoDoMotivo, oQueSeFez, type Decidido } from './motivos.regras';

// O MOTIVO QUE SE REPETE (RC5), sem banco: quando ele ainda pede alguém, e o que se diz depois de decidir.

const EM = Date.parse('2027-01-14T13:00:00Z');
const H = 3_600_000;
const decidido = (o: Partial<Decidido> = {}): Decidido => ({ id: 'd1', lojaId: 'norte', motivo: 'murcha', decisao: 'avisada', dia: '2027-01-14', olharAte: '2027-01-21', emMs: EM, por: 'Paula Presidente', recado: true, ...o });

describe('o motivo ainda pede alguém?', () => {
  it('ninguém decidiu: pede', () => expect(estadoDoMotivo(undefined, [EM], '2027-01-14')).toBe('pede'));

  it('a equipe foi avisada: fica olhando até o dia combinado, e no dia seguinte volta a pedir', () => {
    const d = decidido();
    // Uma nota nova no meio não reabre: ela pode ser de um pedido de antes da conversa.
    expect(estadoDoMotivo(d, [EM - H, EM + H], '2027-01-14')).toBe('olhando');
    expect(estadoDoMotivo(d, [EM + H], '2027-01-21')).toBe('olhando');
    expect(estadoDoMotivo(d, [EM + H], '2027-01-22')).toBe('pede');
  });

  it('"Agora não" cala até aparecer mais uma, e não por um prazo', () => {
    const d = decidido({ decisao: 'agora_nao', recado: false });
    expect(estadoDoMotivo(d, [EM - H, EM], '2027-01-14')).toBe('quieto');
    expect(estadoDoMotivo(d, [EM - H], '2027-02-10')).toBe('quieto');
    expect(estadoDoMotivo(d, [EM - H, EM + 1], '2027-01-14')).toBe('pede');
  });
});

describe('o que se diz', () => {
  it('a loja, sem repetir a palavra e sem dizer o nome da que é única', () => {
    expect([daLoja('Loja Norte'), daLoja('Centro'), daLoja('Lojão'), daLoja(null)]).toEqual([' da Loja Norte', ' da loja Centro', ' da loja Lojão', '']);
    expect(comoVamosSaber('Loja Norte', '2027-01-21')).toBe('Olho as notas da Loja Norte até 21/01 e conto se a reclamação parou.');
    expect(comoVamosSaber(null, '2027-01-21')).toBe('Olho as notas até 21/01 e conto se a reclamação parou.');
  });

  it('o recado que vai, o que a própria pessoa deu, e o "Agora não"', () => {
    expect(oQueSeFez(decidido(), 'Paulo')).toBe('O recado vai para Paulo pelo Mister. Em 21/01 eu conto como ficou.');
    expect(oQueSeFez(decidido({ recado: false }), null)).toBe('Anotado. Em 21/01 eu conto como ficou.');
    expect(oQueSeFez(decidido({ decisao: 'agora_nao', recado: false }), 'Paulo')).toBe('Combinado. Se aparecer mais uma, eu falo de novo.');
    // Nunca se diz que alguém já foi avisado: isso só se sabe quando a mensagem chega.
    expect(oQueSeFez(decidido(), 'Paulo')).not.toMatch(/avisei|avisado|avisada/i);
  });
});

describe('o que a tela recebe', () => {
  const nota = (id: string, emMs: number, o: Partial<Lida> = {}) =>
    ({ id, lugar: 'ifood', nota: 2, motivo: 'murcha', lojaId: 'norte', loja: 'Loja Norte', dia: '2027-01-13', hora: '20:00', pedido: id, espera: 24, emMs, ...o }) as Lida;
  const tres = [nota('a', EM - 3 * H), nota('b', EM - 2 * H), nota('c', EM - H)];

  it('as notas da mais nova à mais antiga, e o que já se decidiu só enquanto vale', () => {
    const [m] = osMotivos(tres, new Map(), EM);
    expect(m).toMatchObject({ motivo: 'murcha', notas: 3, estado: 'pede', decidido: null, comoSaber: 'Olho as notas da Loja Norte até 21/01 e conto se a reclamação parou.' });
    expect(m.pedidos.map((p) => p.id)).toEqual(['c', 'b', 'a']);
    const d = decidido();
    const por = new Map([[chaveDoMotivo(d), d]]);
    expect(osMotivos(tres, por, EM)[0]).toMatchObject({ estado: 'olhando', decidido: { id: 'd1', decisao: 'avisada', olharAte: '2027-01-21', recado: true } });
    // A decisão de outra loja não vale para esta.
    expect(osMotivos(tres, new Map([[chaveDoMotivo({ lojaId: 'centro', motivo: 'murcha' }), { ...d, lojaId: 'centro' }]]), EM)[0].estado).toBe('pede');
  });

  it('a nota do Google não entra na conta: a regra dele não deixa somar', () => {
    expect(osMotivos([tres[0], tres[1], nota('g', EM, { lugar: 'google' })], new Map(), EM)).toEqual([]);
  });

  it('o prazo de olhar é o que o texto promete', () => expect(DIAS_PARA_OLHAR).toBe(7));
});
