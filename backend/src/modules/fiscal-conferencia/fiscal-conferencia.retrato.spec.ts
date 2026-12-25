// O RETRATO DA EMPRESA para os avisos do Mister (FR4): só o que está à venda, pelos mesmos filtros da tela, e nenhum valor em reais.
import { DE_FABRICA } from './fiscal-conferencia-ajustes.service';
import { conferirProduto, type ConferenciaLida, type EventoLido, type ProdutoConferido } from './fiscal-conferencia.leitura';
import { comAsPropostas } from './fiscal-conferencia.regras';
import { diaDaConferencia, montarRetrato } from './fiscal-conferencia.retrato';
import { caso, CASOS, conferido, daLojaDoPrototipo, evento, HOJE, RIO, uuid } from './fiscal-conferencia.teste-spec';

const EMPRESA = uuid(7101);
const chaveDe = new Map(CASOS.map((c) => [c.id, c.chave]));
const chaves = (l: { id: string }[]) => l.map((p) => chaveDe.get(p.id)).sort();
const retrato = (produtos: ProdutoConferido[], contador: Parameters<typeof montarRetrato>[3] = null) =>
  montarRetrato(EMPRESA, { hoje: HOJE, lojas: [], contextos: [RIO], produtos } as unknown as ConferenciaLida, DE_FABRICA, contador);
const com = (chave: string, e: Partial<EventoLido> & Pick<EventoLido, 'acao'>): ProdutoConferido => {
  const p = conferido({ ...caso(chave), decisao: null });
  return conferirProduto(p, evento(p, e), [RIO], HOJE);
};

describe('o dia da conferência', () => {
  it.each([
    ['2026-12-22T09:09:00Z', '2026-12-21'], // 06:09 em Brasília: ainda vale a de ontem
    ['2026-12-22T09:10:00Z', '2026-12-22'],
    ['2026-12-23T02:59:00Z', '2026-12-22'],
    ['2027-01-01T03:30:00Z', '2026-12-31'],
  ])('às %s, a de %s', (agora, dia) => expect(diaDaConferencia(new Date(agora))).toBe(dia));
});

describe('o que o retrato leva', () => {
  it('cada situação da loja do protótipo, no lugar dela', () => {
    const r = retrato(daLojaDoPrototipo(), { nome: 'Rita Contadora', whatsapp: null });
    expect(chaves(r.trava)).toEqual(['cafe', 'molho', 'puro', 'smash']);
    expect(chaves(r.combina)).toEqual(['caipi', 'energ', 'suco', 'vinho']);
    expect(chaves(r.confirmados!.itens)).toEqual(['agua', 'brownie', 'dois', 'lata', 'long', 'picole']);
    expect(r).toMatchObject({ tenantId: EMPRESA, ajustes: DE_FABRICA, contador: { chamado: 'Rita', temWhatsapp: false } });
    expect(JSON.stringify(r)).not.toMatch(/R\$|vendeu|centavos/i);
  });

  it('"pronto" é só o que já tem todos os códigos propostos: o NCM em branco espera alguém escolher', () => {
    const { trava, combina } = retrato(daLojaDoPrototipo());
    expect(chaves([...trava, ...combina].filter((p) => !p.pronto))).toEqual(['molho', 'smash']);
    const energ = combina.find((p) => p.id === caso('energ').id)!;
    expect(energ).toMatchObject({ versao: conferido(caso('energ')).versao, campos: ['csosn', 'cClassTrib'] });
    expect(energ.mudancas.map((m) => `${m.de}→${m.para}`)).toEqual(['102→500', '200047→000001']);
  });

  it('o que trava e está com o contador, ou que ele confirmou, fica só no lugar dele', () => {
    const enviado = com('puro', { acao: 'enviado', dia: '2026-12-18', loteId: uuid(1) });
    const cafe = conferido({ ...caso('cafe'), decisao: null });
    // Ele respondeu no sábado; alguém marcou na segunda: o aviso conta a partir da segunda.
    const confirmado = com('cafe', {
      acao: 'respondeu', resposta: 'certo', dia: '2026-12-21', respondidoEm: '2026-12-19', confirmado: comAsPropostas(cafe.codigos, cafe.achados),
    });
    const r = retrato([enviado, confirmado]);
    expect(r.trava).toEqual([]);
    expect(r.confirmados).toMatchObject({ marcadaEm: '2026-12-21', itens: [{ id: caso('cafe').id }] });
    expect(r.esperando).toEqual([{ id: uuid(1), dia: '2026-12-18', faltam: ['Cerveja puro malte 600 ml'] }]);
  });

  it('o que não está à venda não entra em nada; sem contador e sem confirmado, vazio', () => {
    const r = retrato(daLojaDoPrototipo().map((p) => ({ ...p, aVenda: false })));
    expect(r).toMatchObject({ trava: [], combina: [], confirmados: null, esperando: [], contador: null });
  });
});
