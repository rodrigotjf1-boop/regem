import { somarDias } from '../perfil-cliente/calendario-regra';
import { HOJE, JOGO, JOGOS_PASSADOS } from './compras-prontas.teste-spec';
import { diasParaLer } from './consumo-do-insumo.leitura';
import { montarInsumoDaConta } from './conta-da-loja.service';
import { montarEventos } from './eventos-da-loja.leitura';
import type { InsumoDaLoja } from './insumos-da-loja.leitura';
import { juntarPorDocumento, maisNova, NOTAS_OLHADAS, type NotaLida, type SerieDoMercado } from './precos-do-insumo.leitura';
import type { Base } from './quanto-pedir';

// O que as leituras fazem com o que veio do banco. As consultas em si estão em `compras-prontas-pg.spec.ts`.

const BASE: Base = { hoje: HOJE, semanas: 4, comEvento: new Set() };

describe('os dias que a conta lê', () => {
  it('a janela, as oito semanas de trás dela e hoje, sem repetir', () => {
    const dias = diasParaLer({ hoje: HOJE, semanas: 4, eventos: [] });
    expect([dias[0], dias[dias.length - 1], dias.length]).toEqual([somarDias(HOJE, -84), HOJE, 85]);
  });

  it('de cada dia parecido, ele e os mesmos dias da semana antes dele: sem isso, a comparação teria zeros', () => {
    const antigo = '2026-08-02'; // domingo, fora da janela
    const eventos = [{ dia: JOGO, nome: 'Jogo', tipo: 'jogo' as const, parecidos: [antigo, ...JOGOS_PASSADOS] }];
    const dias = new Set(diasParaLer({ hoje: HOJE, semanas: 2, eventos }));
    for (let k = 0; k <= 8; k++) expect(dias.has(somarDias(antigo, -7 * k))).toBe(true);
    expect(dias.has(somarDias(antigo, -1))).toBe(false);
  });
});

describe('o jogo e o feriado', () => {
  const jogo = (dia: string, grupo: 'jogo_da_cidade' | 'jogo_do_pais' = 'jogo_da_cidade', nome = 'Jogo') => ({ dia, nome, tipo: 'jogo' as const, grupo });
  const feriado = (dia: string, nome = 'Feriado') => ({ dia, nome, tipo: 'feriado' as const, grupo: 'feriado' as const });

  it('o parecido é o do mesmo alcance, e todos os passados saem da média do dia comum', () => {
    const { proximos, passados } = montarEventos(
      [jogo(JOGO), feriado('2027-01-20'), ...JOGOS_PASSADOS.map((d) => jogo(d)), jogo('2026-11-15', 'jogo_do_pais'), feriado('2026-12-25'), feriado('2027-01-01')], HOJE,
    );
    expect(proximos).toEqual([
      { dia: JOGO, nome: 'Jogo', tipo: 'jogo', parecidos: JOGOS_PASSADOS },
      { dia: '2027-01-20', nome: 'Feriado', tipo: 'feriado', parecidos: ['2026-12-25', '2027-01-01'] },
    ]);
    expect([...passados].sort()).toEqual(['2026-11-15', '2026-12-25', '2026-12-27', '2027-01-01', '2027-01-10']);
  });

  it('dois jogos da cidade no mesmo dia são um dia de jogo; o de hoje ainda vem', () => {
    const { proximos, passados } = montarEventos([jogo(JOGO, 'jogo_da_cidade', 'A x B'), jogo(JOGO, 'jogo_da_cidade', 'C x D'), jogo(HOJE)], HOJE);
    expect(proximos.map((e) => [e.dia, e.nome])).toEqual([[HOJE, 'Jogo'], [JOGO, 'A x B']]);
    expect(passados.size).toBe(0);
  });
});

describe('as notas de um insumo', () => {
  const linha = (documento: string, dia: string, preco: number, quantidade: number, marca: string | null = null): NotaLida & { documento: string } => ({
    documento, dia, preco, quantidade, marca, fornecedorId: 'f', fornecedor: 'Fornecedor', origem: 'entrada',
  });

  it('duas linhas do mesmo produto na mesma nota são uma compra, com o preço médio', () => {
    const notas = juntarPorDocumento([linha('a', '2027-01-01', 10, 1), linha('b', '2027-01-08', 10, 3), linha('b', '2027-01-08', 14, 1, 'Marca')]);
    expect(notas.map((n) => [n.dia, n.preco, n.quantidade, n.marca])).toEqual([['2027-01-01', 10, 1, null], ['2027-01-08', 11, 4, 'Marca']]);
    expect(notas[0]).not.toHaveProperty('documento');
  });

  it('ficam as seis últimas', () => {
    const notas = juntarPorDocumento(Array.from({ length: 9 }, (_, i) => linha(`n${i}`, somarDias('2026-12-01', i), i + 1, 1)));
    expect(notas.map((n) => n.preco)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(notas).toHaveLength(NOTAS_OLHADAS);
  });
});

describe('o nível do preço público', () => {
  const serie = (nivel: 'atacado' | 'varejo', ...datas: string[]): SerieDoMercado => ({ nivel, nome: 'Queijo', unidade: 'kg', serie: datas.map((data) => ({ data, preco: 1 })) });

  it('vale o que tem publicação mais nova; no empate, o atacado, que é onde o fornecedor compra', () => {
    expect(maisNova(serie('atacado', '2027-01-08'), serie('varejo', '2027-01-08'))?.nivel).toBe('atacado');
    expect(maisNova(serie('atacado', '2026-01-09'), serie('varejo', '2027-01-08'))?.nivel).toBe('varejo');
    expect(maisNova(undefined, serie('varejo', '2027-01-08'))?.nivel).toBe('varejo');
    expect(maisNova(undefined, undefined)).toBeUndefined();
  });
});

describe('o insumo como a conta o recebe', () => {
  const insumo = (o: Partial<InsumoDaLoja> = {}): InsumoDaLoja => ({
    id: 'i', nome: 'Refrigerante', unidade: 'lata', saldo: 10, minimo: 5, marcas: [], conversoes: [], principal: null, ligados: [], ...o,
  });
  const nota = (o: Partial<NotaLida>): NotaLida => ({ dia: '2027-01-01', preco: 3, quantidade: 120, fornecedorId: 'a', fornecedor: 'A', marca: null, origem: 'entrada', ...o });

  it('o fornecedor de costume, a embalagem das últimas compras e o preço da última nota', () => {
    const conversoes = [{ unidadeDe: 'fardo', fator: 12, unidadePara: 'lata' }, { unidadeDe: 'palete', fator: 10, unidadePara: 'fardo' }];
    const notas = [nota({ fornecedorId: 'b' }), nota({ fornecedorId: 'a' }), nota({ fornecedorId: 'a', preco: 3.2 })];
    expect(montarInsumoDaConta(insumo({ conversoes }), undefined, notas, [], BASE)).toMatchObject({
      fornecedorId: 'a', preco: 3.2, embalagem: { unidade: 'palete', fator: 120, origem: 'cadastro' }, uso: null, saidas: { venda: 0, producao: 0, perda: 0 },
    });
    // Sem nenhuma nota: o único fornecedor ligado, a menor embalagem e nenhum preço.
    expect(montarInsumoDaConta(insumo({ conversoes, ligados: ['c'] }), undefined, [], [], BASE)).toMatchObject({
      fornecedorId: 'c', preco: null, embalagem: { unidade: 'fardo', fator: 12 },
    });
  });

  it('a marca: a única do cadastro, ou a da última compra se ela ainda está lá; senão, a pessoa escolhe ao abrir', () => {
    const marca = (marcas: string[], ...compradas: (string | null)[]) => montarInsumoDaConta(insumo({ marcas }), undefined, compradas.map((m) => nota({ marca: m })), [], BASE).marca;
    expect(marca(['Única'])).toBe('Única');
    expect(marca(['Azul', 'Verde'], 'Azul', 'Verde', null)).toBe('Verde');
    expect(marca(['Azul', 'Verde'], 'Saiu do cadastro')).toBeNull();
    expect(marca([], 'Qualquer')).toBeNull();
  });
});
