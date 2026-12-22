import { canalDaOrigem, kdsRecebeAOrigem } from '../../common/canal-do-kds';
import { COMUM, PAPEL, planejarTrocaDeCanal, semelhancaDasMarcas, type CartaoNaTroca } from './troca-de-canal';

// A régua do canal e a conta da troca de KDS (puras). O caminho inteiro, com o banco, está em `kds-canal-na-rota-pg.spec.ts`.

describe('o canal da venda e do KDS', () => {
  it('entrega é delivery; balcão, mesa, comanda, garçom, totem e a retirada são balcão', () => {
    expect(canalDaOrigem('delivery')).toBe('delivery');
    for (const o of ['balcao', 'mesa', 'comanda', 'garcom', 'totem', null, undefined]) expect(canalDaOrigem(o)).toBe('balcao');
  });
  it('o KDS de um canal só recebe o dele; sem canal, "todos" ou valor desconhecido, os dois', () => {
    expect(kdsRecebeAOrigem('balcao', 'delivery')).toBe(false);
    expect(kdsRecebeAOrigem('balcao', 'mesa')).toBe(true);
    expect(kdsRecebeAOrigem('delivery', 'delivery')).toBe(true);
    expect(kdsRecebeAOrigem('delivery', 'totem')).toBe(false);
    for (const c of ['todos', null, undefined, '', 'drive']) for (const o of ['balcao', 'delivery']) expect(kdsRecebeAOrigem(c, o)).toBe(true);
  });
});

describe('planejarTrocaDeCanal', () => {
  const cartao = (id: string, linhas: string[], o: Partial<CartaoNaTroca> = {}): CartaoNaTroca => ({
    id, linhas, sai: true, etapa: 'recebido', estacao: id.toUpperCase(), cobre: [], ...o,
  });
  const plano = (cartoes: CartaoNaTroca[], destinos: Record<string, string[]>, iguais: Record<string, string> = {}) => {
    const r = planejarTrocaDeCanal({ cartoes, destinos: new Map(Object.entries(destinos)), semelhanca: (a, n) => (a && iguais[a] === n ? 1 : 0) });
    return { ...r, passos: r.passos.map((p) => `${p.copia ? 'cópia de ' : ''}${p.cartao} → ${p.destino} (${p.etapa}): ${p.linhas.map((l) => `${l.linha}<${l.de}`).join(' ')}`) };
  };

  it('cada cartão vai para o equivalente, com a etapa dele — mesmo com só uma linha em comum nos dois', () => {
    const r = plano([cartao('mb', ['batata'], { etapa: 'preparo' }), cartao('fb', ['batata'], { etapa: 'pronto' })], { batata: ['FD', 'MD'] }, { MB: 'MD', FB: 'FD' });
    expect(r.passos).toEqual(['fb → FD (pronto): batata<fb', 'mb → MD (preparo): batata<mb']);
    expect(r.absorvidos).toEqual([]);
  });
  it('dois cartões num destino só: o que tem mais linhas leva, o outro é absorvido, e vale a etapa menos adiantada', () => {
    const r = plano([cartao('mb', ['burger', 'batata'], { etapa: 'pronto' }), cartao('fb', ['batata'], { etapa: 'preparo' })], { burger: [COMUM], batata: [COMUM] });
    expect(r).toEqual({ passos: ['mb → comum (preparo): burger<mb batata<mb'], absorvidos: ['fb'] });
  });
  it('um cartão em dois destinos: ele vai ao de mais linhas e o outro nasce de uma cópia', () => {
    const r = plano([cartao('c', ['burger', 'batata'], { estacao: null, etapa: 'preparo' })], { burger: ['MD'], batata: ['MD', 'FD'] });
    expect(r.passos).toEqual(['c → MD (preparo): burger<c batata<c', 'cópia de c → FD (preparo): batata<c']);
  });
  it('a linha que só o outro cartão tinha entra no destino, vinda dele', () => {
    const r = plano([cartao('a', ['burger']), cartao('b', ['suco'])], { burger: ['MD'], suco: ['MD'] }, { A: 'MD' });
    expect(r).toEqual({ passos: ['a → MD (recebido): burger<a suco<b'], absorvidos: ['b'] });
  });
  it('o cartão que fica não se mexe, e o que ele cobre não se repete; o KDS a mais do canal novo começa do zero', () => {
    const chapa = cartao('chapa', ['burger'], { sai: false, cobre: ['CHAPA'], etapa: 'pronto' });
    expect(plano([chapa, cartao('mb', ['burger'])], { burger: ['CHAPA'] })).toEqual({ passos: [], absorvidos: ['mb'] });
    expect(plano([chapa], { burger: ['CHAPA', 'MD'] }).passos).toEqual(['cópia de chapa → MD (recebido): burger<chapa']);
    expect(plano([chapa], { burger: [PAPEL] })).toEqual({ passos: [], absorvidos: [] }); // a reserva é só do que sai de um KDS
  });
  it('o item sem KDS no canal novo vai ao papel, por último na escolha do cartão', () => {
    const r = plano([cartao('mb', ['suco', 'burger'])], { suco: [PAPEL], burger: ['MD'] });
    expect(r.passos).toEqual(['cópia de mb → papel (recebido): suco<mb', 'mb → MD (recebido): burger<mb']);
  });
  it('a semelhança de dois KDS é o que as listas marcadas têm em comum', () => {
    expect(semelhancaDasMarcas(new Set(['a', 'b']), new Set(['a', 'b']))).toBe(1);
    expect(semelhancaDasMarcas(new Set(['a', 'b']), new Set(['b']))).toBe(0.5);
    expect(semelhancaDasMarcas(undefined, new Set(['b']))).toBe(0);
  });
});
