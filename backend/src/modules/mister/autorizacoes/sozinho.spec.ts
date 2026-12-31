import type { Loja } from './comum';
import { emOrdem, linhaSozinha, QUAIS, somaDoMes, type Contagem, type Ligados } from './sozinho';

// As contas puras de "O que já sai sozinho" (SQ-11). Sem banco: o registro de cada coisa se prova em `sozinho-pg.teste-spec.ts`.

const LOJAS: Loja[] = [{ id: 'a', nome: 'Loja Norte', fuso: null }, { id: 'b', nome: 'Loja Centro', fuso: null }] as Loja[];
const TUDO: Ligados = {
  atendente: true, cancela: true, item: true, cpf: true, certo: true, atraso: true, euvi: true, marketing: true, story: true, cupom: true, cancelaPorDia: null, marketingPorDia: 30, tetoDasCampanhas: false,
};
const conta = (o: Partial<Contagem> = {}): Contagem => ({ loja: 'a', mes: 0, hoje: 0, em24: 0, centavos: 0, ...o });
const PRESIDENTE = { presidente: true, lojas: LOJAS, empresaInteira: true };
const GERENTE = { presidente: false, lojas: [LOJAS[0]], empresaInteira: false };

describe('o que já sai sozinho', () => {
  it('o cancelamento nasce sem limite, e com limite diz de quantas só quando a conta é de uma loja', () => {
    const saiu = [conta({ mes: 9, hoje: 2, centavos: 4100 }), conta({ loja: 'b', mes: 4, hoje: 3, centavos: 900 })];
    expect(linhaSozinha('cancela', saiu, TUDO, PRESIDENTE)).toMatchObject({ limite: 'Sem limite por dia', regra: 'Sem limite por dia. Quando você quiser, escolha 3, 5 ou 10.', mes: 13, hoje: 5, de: null, cheio: null, centavos: 5000 });
    const tres = { ...TUDO, cancelaPorDia: 3 as const };
    expect(linhaSozinha('cancela', saiu, tres, PRESIDENTE)).toMatchObject({
      limite: 'Até 3 por dia em cada loja', de: null, cheio: { titulo: 'O limite de hoje chegou na Loja Centro', texto: 'O próximo vai para a equipe, no Atendimento.' },
    });
    expect(linhaSozinha('cancela', [saiu[0]], tres, GERENTE)).toMatchObject({ limite: 'Até 3 por dia', hoje: 2, de: 3, cheio: null, centavos: null });
  });

  it('a troca da nota enche pelas últimas 24 horas, e não pelo dia', () => {
    const cheia = linhaSozinha('cpf', [conta({ mes: 40, hoje: 1, em24: 1000 })], TUDO, { ...PRESIDENTE, lojas: [LOJAS[0]] });
    expect(cheia!.cheio!.titulo).toBe('O limite de 24 horas chegou');
    expect(linhaSozinha('cpf', [conta({ mes: 1, hoje: 1, em24: 1 })], TUDO, PRESIDENTE)!.cheio).toBeNull();
  });

  it('o desligado só aparece se saiu neste mês; o que é da empresa, só ao presidente', () => {
    const desligado = { ...TUDO, atraso: false };
    expect(linhaSozinha('atraso', [conta()], desligado, PRESIDENTE)).toBeNull();
    expect(linhaSozinha('atraso', 'erro', desligado, PRESIDENTE)).toBeNull();
    expect(linhaSozinha('atraso', [conta({ mes: 2 })], desligado, PRESIDENTE)).toMatchObject({ ligado: false, mes: 2, de: null, cheio: null });
    for (const q of ['cupom', 'euvi'] as const) expect(linhaSozinha(q, [conta({ mes: 2 })], TUDO, GERENTE)).toBeNull();
    // Sem o atendente, nada do que ele faz sai sozinho.
    for (const q of ['atende', 'cancela', 'item', 'cpf'] as const) expect(linhaSozinha(q, [conta()], { ...TUDO, atendente: false }, PRESIDENTE)).toBeNull();
  });

  it('sem conta não vira zero: a soma diz o que ficou de fora', () => {
    const em = (q: (typeof QUAIS)[number], c: Contagem[] | 'nao' | 'erro') => linhaSozinha(q, c, TUDO, PRESIDENTE)!;
    const linhas = [em('story', 'nao'), em('atende', [conta({ mes: 7 })]), em('cpf', 'erro'), em('item', [conta({ mes: 1 })]), em('cancela', [conta({ mes: 2 })])];
    expect(linhas[0]).toMatchObject({ conta: 'nao', mes: null, hoje: null });
    expect(somaDoMes(linhas, 5)).toEqual({ cliente: 7, dinheiro: 3, nota: null, assinada: 5, semContar: ['Agradecer quem marca a loja no story', 'Trocar a nota para pôr o CPF'] });
    expect([...linhas].sort(emOrdem).map((l) => l.id)).toEqual(['cancela', 'item', 'cpf', 'atende', 'story']);
    // Nenhuma linha daquele tipo: aí, sim, é zero.
    expect(somaDoMes([], 0)).toEqual({ cliente: 0, dinheiro: 0, nota: 0, assinada: 0, semContar: [] });
  });

  it('cada linha diz o limite inteiro, com ponto no fim, e nenhuma fala de "resumo", "robô" ou travessão', () => {
    for (const q of QUAIS) {
      const l = linhaSozinha(q, [conta({ mes: 1 })], TUDO, PRESIDENTE)!;
      expect(l.regra).toMatch(/\.$/);
      expect(l.faz).toMatch(/\.$/);
      expect(`${l.nome} ${l.limite} ${l.regra} ${l.faz}`).not.toMatch(/—|null|undefined|\brobô\b/i);
    }
  });
});
