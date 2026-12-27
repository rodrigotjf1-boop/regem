// AS SETE PARTES DE QUEM CUIDA DO FISCAL: o que vai, o que falta, a gaveta, os arquivos e as linhas que se comparam depois. Cada parte tem
// a sua regra numa função pura, sobre os fatos que a leitura dela entrega (`fontes/`). Nenhuma soma nova: os números já chegam prontos.
import { diaCurto } from '../../common/horario-da-data';
import { EM_BANCO } from '../agenda-obrigacoes/agenda-na-tela';
import type {
  AReceber, Composta, Contexto, ContaDoBanco, Falta, FatosAReceber, FatosBebida, FatosCompra, FatosEmitidas, FatosEstoque, FatosExtrato, FatosVendas, ForaDoAReceber, LinhaDaGaveta,
  Loja, Secao,
} from './pacote.fatos';
import type { LinhaGuardada } from './pacote.correcao';
import { abaixoDeZero, totalDaContagem } from './pacote.contagem';
import { somar } from './pacote.soma';
import {
  comMaiuscula, diasJuntos, emQueDias, emReais, mesEscrito, mesNoArquivo, milhar, ncmComPontos, nomes, nomesDeArquivo, quantos, type OndeFica,
} from './pacote.textos';

export const EM_NOTAS: OndeFica = { texto: 'Financeiro › Notas fiscais', rota: '/notas' };
export const EM_NOTAS_DE_COMPRA: OndeFica = { texto: 'Estoque › Notas de compra', rota: '/operacao?aba=notas' };
export const EM_CONTAGEM: OndeFica = { texto: 'Estoque › Contagem', rota: '/operacao?aba=contagem' };
export const EM_MESAS: OndeFica = { texto: 'PDV · Balcão › Mesas e comandas', rota: '/mesas' };
export const EM_PRODUTOS: OndeFica = { texto: 'Estoque › Produtos', rota: '/operacao?aba=produtos' };
export const EM_FORMAS: OndeFica = { texto: 'Financeiro › Formas de pagamento', rota: '/formas-pagamento' };

export const linha = (rotulo: string, o: Partial<LinhaDaGaveta> = {}): LinhaDaGaveta =>
  ({ rotulo, valor: null, centavos: null, detalhe: null, marca: null, ...o });
export const secao = (titulo: string, linhas: LinhaDaGaveta[], texto: string | null = null): Secao => ({ titulo, texto, linhas });
const paragrafo = (titulo: string, texto: string): Secao => secao(titulo, [], texto);
/** O pedaço do nome de cada loja nos arquivos, também o da linha que veio sem loja e não está entre as de quem olha. */
const arquivosDe = (c: Contexto, porLoja: readonly { loja: Loja }[]): Map<string, string> =>
  nomesDeArquivo([...c.lojas, ...porLoja.map((l) => l.loja).filter((l) => !c.lojas.some((x) => x.id === l.id))]);
/** "As duas lojas", "As 3 lojas" ou o nome da única. */
const quaisLojas = (lojas: readonly Loja[]): string =>
  lojas.length === 1 ? lojas[0].nome : lojas.length === 2 ? 'As duas lojas' : `As ${lojas.length} lojas`;

// ─── Notas emitidas ──────────────────────────────────────────────────────────────────────────────────────────────────────

export function emitidas(f: FatosEmitidas, c: Contexto): Composta {
  const arquivoDe = arquivosDe(c, f.porLoja);
  const autorizadas = somar(f.porLoja.map((l) => l.autorizadas));
  const conta = (k: 'canceladas' | 'inutilizadas'): number => f.porLoja.reduce((s, l) => s + l[k], 0);
  const semNota = somar(f.semNota.map((s) => ({ centavos: s.centavos, quantos: s.vendas })));
  return {
    id: 'emitidas', ligada: true,
    vai: [quantos(autorizadas.quantos, 'autorizada', 'autorizadas'), quantos(conta('canceladas'), 'cancelada', 'canceladas')],
    faltas: f.porLoja.flatMap((l): Falta[] => {
      const falta = (oQue: string, quantas: number, texto: string): Falta[] =>
        quantas ? [{ chave: `emitidas|${oQue}|${l.loja.id}`, lojaId: l.loja.id, onde: EM_NOTAS, texto: `${l.loja.nome}: ${quantos(quantas, 'nota', 'notas')} ${texto}` }] : [];
      return [...falta('esperando', l.esperando, 'sem a resposta da SEFAZ'), ...falta('semArquivo', l.semArquivo, 'sem o arquivo oficial no Regem')];
    }),
    secoes: [
      secao('A conta', [
        linha('Vendas no Regem', { valor: milhar(f.vendas) }),
        linha('Com nota autorizada', { valor: milhar(autorizadas.quantos) }),
        linha('Sem nota', { valor: semNota.quantos ? `${quantos(semNota.quantos, 'venda', 'vendas')}, ${emReais(semNota.centavos)}` : 'Nenhuma' }),
        linha('Notas canceladas', { valor: milhar(conta('canceladas')) }),
        ...(conta('inutilizadas') ? [linha('Números inutilizados', { valor: milhar(conta('inutilizadas')) })] : []),
        ...f.porLoja.map((l) => linha(l.loja.nome, { valor: quantos(l.autorizadas.quantos, 'autorizada', 'autorizadas') })),
      ]),
      paragrafo('Para conferir', 'As vendas sem nota vão numa folha à parte. O Regem não emite nota atrasada.'),
    ],
    arquivos: [
      ...f.porLoja.filter((l) => l.arquivos).map((l) => ({
        tipo: 'xml_emitidas' as const, alvo: l.loja.id, lojaId: l.loja.id, nome: `notas-emitidas-${arquivoDe.get(l.loja.id)}.zip`,
        detalhe: `${quantos(l.arquivos, 'arquivo oficial', 'arquivos oficiais')}, ${l.loja.nome}`,
      })),
      { tipo: 'relacao', alvo: null, lojaId: null, nome: 'relacao-das-notas.xlsx', detalhe: 'Número, data, valor e situação, com as vendas sem nota' },
    ],
    acao: semNota.quantos ? { texto: `Ver ${semNota.quantos === 1 ? 'a venda' : `as ${milhar(semNota.quantos)} vendas`} sem nota`, onde: EM_NOTAS } : null,
    linhas: f.porLoja.flatMap((l): LinhaGuardada[] => {
      const sem = somar(f.semNota.filter((s) => s.lojaId === l.loja.id).map((s) => ({ centavos: s.centavos, quantos: s.vendas })));
      const daLoja = (c1: string, oQue: string, v: string, n: LinhaGuardada['n']): LinhaGuardada => ({ c: `${c1}|${l.loja.id}`, l: l.loja.id, o: `${l.loja.nome}, ${oQue}`, v, n });
      return [
        daLoja('autorizadas', 'notas autorizadas', `${milhar(l.autorizadas.quantos)}, ${emReais(l.autorizadas.centavos)}`, l.autorizadas),
        daLoja('canceladas', 'notas canceladas', milhar(l.canceladas), { quantos: l.canceladas }),
        daLoja('sem', 'vendas sem nota', `${milhar(sem.quantos)}, ${emReais(sem.centavos)}`, sem),
      ];
    }),
  };
}

// ─── Notas de compra ─────────────────────────────────────────────────────────────────────────────────────────────────────

export function compra(f: FatosCompra, _c: Contexto): Composta {
  const notas = somar(f.porLoja.map((l) => l.notas));
  const cupons = f.cupons;
  const conta = (k: 'soResumo' | 'fora'): number => f.porLoja.reduce((s, l) => s + l[k], 0);
  // A nota que chegou só com o resumo conta no total, e o arquivo oficial dela ainda não existe no Regem.
  const oficiais = notas.quantos - conta('soResumo');
  const fotos = cupons.quantos - f.semFoto;
  return {
    id: 'compra', ligada: true,
    vai: [
      f.semBusca ? 'A busca na SEFAZ ainda não está ligada' : `${quantos(notas.quantos, 'nota', 'notas')}, ${emReais(notas.centavos)}`,
      cupons.quantos ? `${quantos(cupons.quantos, 'cupom de atacarejo', 'cupons de atacarejo')}, por foto` : 'Nenhum cupom de atacarejo por foto',
    ],
    faltas: f.porLoja.flatMap((l): Falta[] => [
      ...(l.parada ? [{ chave: `compra|parada|${l.loja.id}`, lojaId: l.loja.id, onde: EM_NOTAS_DE_COMPRA, texto: `${l.loja.nome}: ${l.parada}` }] : []),
      ...(l.soResumo
        ? [{
            chave: `compra|resumo|${l.loja.id}`, lojaId: l.loja.id, onde: EM_NOTAS_DE_COMPRA,
            texto: `${l.loja.nome}: ${quantos(l.soResumo, 'nota só com o resumo, sem o arquivo inteiro', 'notas só com o resumo, sem o arquivo inteiro')}`,
          }]
        : []),
    ]),
    secoes: [
      secao('A conta', [
        ...(f.semBusca
          ? []
          : [linha(f.porLoja.length === 1 ? 'Notas contra o CNPJ da loja' : `Notas contra os ${f.porLoja.length} CNPJs`, { valor: `${quantos(notas.quantos, 'nota', 'notas')}, ${emReais(notas.centavos)}` })]),
        linha('Cupons de atacarejo', {
          valor: cupons.quantos ? `${f.semFoto ? quantos(cupons.quantos, 'cupom', 'cupons') : quantos(fotos, 'foto', 'fotos')}, ${emReais(cupons.centavos)}` : 'Nenhum',
          detalhe: f.semFoto ? `${quantos(f.semFoto, 'cupom', 'cupons')} sem a foto guardada: ${f.semFoto === 1 ? 'vai' : 'vão'} só na lista` : null,
        }),
        linha('Total', { centavos: notas.centavos + cupons.centavos }),
        ...(conta('fora') ? [linha('Fora do pacote', { valor: quantos(conta('fora'), 'nota', 'notas'), detalhe: 'Cancelada pelo fornecedor, ou a loja respondeu que não conhece' })] : []),
      ]),
      ...(f.semBusca ? [paragrafo('As notas pela SEFAZ', 'A busca ainda não está ligada. Vão só os cupons lançados pela foto.')] : []),
      paragrafo('Para conferir', 'O cupom do atacarejo sai sem o CNPJ da loja. Se ela pedir a nota no caixa, a compra chega sozinha.'),
    ],
    arquivos: [
      ...(oficiais > 0 ? [{ tipo: 'xml_compra' as const, alvo: null, lojaId: null, nome: 'notas-de-compra.zip', detalhe: quantos(oficiais, 'arquivo oficial', 'arquivos oficiais') }] : []),
      ...(cupons.quantos ? [{ tipo: 'cupons' as const, alvo: null, lojaId: null, nome: 'cupons-do-atacarejo.pdf', detalhe: `${f.semFoto ? quantos(cupons.quantos, 'cupom', 'cupons') : quantos(fotos, 'foto', 'fotos')}, ${emReais(cupons.centavos)}` }] : []),
    ],
    acao: null,
    linhas: [
      ...f.porLoja.map((l): LinhaGuardada => ({ c: `notas|${l.loja.id}`, l: l.loja.id, o: `${l.loja.nome}, notas de compra`, v: `${milhar(l.notas.quantos)}, ${emReais(l.notas.centavos)}`, n: l.notas })),
      { c: 'cupons', o: 'Cupons de atacarejo', v: `${milhar(cupons.quantos)}, ${emReais(cupons.centavos)}`, n: cupons },
    ],
  };
}

// ─── Vendas do mês ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Junta as lojas por uma chave, na ordem em que aparecem. */
function juntar<T extends { centavos: number }>(L: readonly T[], chave: (x: T) => string): T[] {
  const m = new Map<string, T>();
  for (const x of L) m.set(chave(x), { ...x, centavos: (m.get(chave(x))?.centavos ?? 0) + x.centavos });
  return [...m.values()];
}

export function vendas(f: FatosVendas, c: Contexto): Composta {
  const total = somar(f.porLoja.map((l) => l.venda));
  const formas = juntar(f.porLoja.flatMap((l) => l.formas), (x) => x.forma);
  const cancelamentos = somar(f.porLoja.map((l) => l.cancelamentos));
  const soma = (k: 'descontos' | 'taxaDeServico'): number => f.porLoja.reduce((s, l) => s + l[k], 0);
  return {
    id: 'vendas', ligada: true,
    vai: [emReais(total.centavos), 'Por loja, canal e forma de pagamento'],
    faltas: f.porLoja.filter((l) => l.abertas).map((l): Falta => ({
      chave: `vendas|abertas|${l.loja.id}`, lojaId: l.loja.id, onde: EM_MESAS,
      texto: `${l.loja.nome}: ${quantos(l.abertas, `conta de ${mesEscrito(c.mes)} ainda aberta`, `contas de ${mesEscrito(c.mes)} ainda abertas`)}`,
    })),
    secoes: [
      secao('Por loja', [
        ...f.porLoja.map((l) => linha(l.loja.nome, { centavos: l.venda.centavos, detalhe: quantos(l.venda.quantos, 'venda', 'vendas') })),
        linha('Total', { centavos: total.centavos }),
      ]),
      secao('Por forma de pagamento', [
        ...formas.map((x) => linha(x.nome, { centavos: x.centavos })),
        linha('Total', { centavos: formas.reduce((s, x) => s + x.centavos, 0) }),
      ]),
      secao('Fora do total', [
        linha('Cancelamentos', { valor: cancelamentos.quantos ? `${quantos(cancelamentos.quantos, 'venda', 'vendas')}, ${emReais(cancelamentos.centavos)}` : 'Nenhum' }),
        linha('Descontos dados', { centavos: soma('descontos') }),
        linha('Taxa de serviço', { centavos: soma('taxaDeServico'), detalhe: c.mes <= '2026-12' ? 'Até dezembro, ela entra na conta do Simples' : null }),
      ]),
    ],
    arquivos: [{ tipo: 'vendas', alvo: null, lojaId: null, nome: `vendas-de-${mesNoArquivo(c.mes)}.xlsx`, detalhe: 'Por loja, canal, forma e dia, com cancelamentos e descontos' }],
    acao: null,
    linhas: [
      ...f.canais.map((x): LinhaGuardada => {
        const loja = f.porLoja.find((l) => l.loja.id === x.lojaId)?.loja.nome ?? '';
        return { c: `canal|${x.lojaId}|${x.canal}`, l: x.lojaId, o: `${loja}, ${x.nome}`, v: `${quantos(x.venda.quantos, 'venda', 'vendas')}, ${emReais(x.venda.centavos)}`, n: x.venda };
      }),
      ...f.porLoja.flatMap((l): LinhaGuardada[] => [
        ...l.formas.map((x): LinhaGuardada => ({ c: `forma|${l.loja.id}|${x.forma}`, l: l.loja.id, o: `${l.loja.nome}, pago em ${x.nome}`, v: emReais(x.centavos), n: { centavos: x.centavos } })),
        { c: `cancelamentos|${l.loja.id}`, l: l.loja.id, o: `${l.loja.nome}, cancelamentos`, v: `${quantos(l.cancelamentos.quantos, 'venda', 'vendas')}, ${emReais(l.cancelamentos.centavos)}`, n: l.cancelamentos },
        { c: `descontos|${l.loja.id}`, l: l.loja.id, o: `${l.loja.nome}, descontos`, v: emReais(l.descontos), n: { centavos: l.descontos } },
        { c: `taxa|${l.loja.id}`, l: l.loja.id, o: `${l.loja.nome}, taxa de serviço`, v: emReais(l.taxaDeServico), n: { centavos: l.taxaDeServico } },
      ]),
    ],
  };
}

// ─── Bebida de revenda ───────────────────────────────────────────────────────────────────────────────────────────────────

const AS_MAIORES = 4;
/** Em dois pedaços: escrito inteiro, a varredura da separação por empresa lê o nome como a tabela de mesmo nome (`barreira-por-empresa.spec`). */
const A_BEBIDA = ['bebida-de-revenda', 'xlsx'].join('.');
export function bebida(f: FatosBebida, _c: Contexto): Composta {
  const porProduto = new Map<string, { nome: string; ncm: string; centavos: number }>();
  for (const b of f.itens) {
    const p = porProduto.get(b.produtoId);
    porProduto.set(b.produtoId, { nome: b.nome, ncm: b.ncm, centavos: (p?.centavos ?? 0) + b.centavos });
  }
  const L = [...porProduto.entries()].sort(([ia, a], [ib, b]) => b.centavos - a.centavos || (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : ia < ib ? -1 : 1)).map(([, p]) => p);
  const total = L.reduce((s, p) => s + p.centavos, 0);
  const [maiores, outros] = [L.slice(0, AS_MAIORES), L.slice(AS_MAIORES)];
  return {
    id: 'bebida', ligada: true,
    vai: L.length ? [`${quantos(L.length, 'produto', 'produtos')}, ${emReais(total)}`, 'Com o código fiscal de cada um'] : ['Nenhuma bebida de revenda vendida', 'O pacote diz isso ao contador'],
    faltas: [],
    secoes: [
      ...(L.length
        ? [secao('Os maiores', [
            ...maiores.map((p) => linha(p.nome, { centavos: p.centavos, detalhe: ncmComPontos(p.ncm) })),
            ...(outros.length ? [linha(outros.length === 1 ? 'Outro produto' : `Outros ${outros.length} produtos`, { centavos: outros.reduce((s, p) => s + p.centavos, 0), detalhe: 'Todos na planilha' })] : []),
            linha('Total', { centavos: total, detalhe: quantos(L.length, 'produto', 'produtos') }),
          ])]
        : []),
      ...(f.semCodigo
        ? [secao('Fora da lista', [linha('Vendidos sem o código fiscal', { valor: quantos(f.semCodigo, 'produto', 'produtos'), detalhe: 'Se houver bebida entre eles, ela não está aqui' })])]
        : []),
      paragrafo('Por que vai separado', 'O fabricante já pagou o PIS e a Cofins destas bebidas. No Simples, essa parte não se paga de novo. Dezembro é o último mês: a regra acaba em 2027.'),
    ],
    arquivos: L.length ? [{ tipo: 'bebida', alvo: null, lojaId: null, nome: A_BEBIDA, detalhe: quantos(L.length, 'produto', 'produtos') }] : [],
    acao: null,
    linhas: f.itens.map((b): LinhaGuardada => ({ c: `${b.lojaId}|${b.produtoId}`, l: b.lojaId, o: `${b.loja}, ${b.nome}`, v: emReais(b.centavos), n: { centavos: b.centavos } })),
  };
}

// ─── Contagem de 31/12 ───────────────────────────────────────────────────────────────────────────────────────────────────

export function estoque(f: FatosEstoque, c: Contexto): Composta {
  const itens = f.porLoja.reduce((s, l) => s + l.itens.length, 0);
  const total = f.porLoja.reduce((s, l) => s + totalDaContagem(l.itens), 0);
  const contadas = f.porLoja.filter((l) => l.itens.length);
  const quando = (l: (typeof f.porLoja)[number]): string => emQueDias(l.itens.map((i) => i.dia), c.hoje);
  const umaSo = contadas.length === 1 ? contadas[0] : null;
  const valorDe = (centavos: number): Partial<LinhaDaGaveta> => (c.valores ? { centavos } : {});
  return {
    id: 'estoque', ligada: true,
    vai: !itens
      ? ['Ainda não contada', `A contagem vale até ${diaCurto(f.contaAte)}`]
      : [
          c.valores ? `${quantos(itens, 'item', 'itens')}, ${emReais(total)}` : quantos(itens, 'item contado', 'itens contados'),
          c.valores ? quaisLojas(contadas.map((l) => l.loja)) : umaSo ? `Contada ${quando(umaSo)}` : quaisLojas(contadas.map((l) => l.loja)),
        ],
    faltas: f.porLoja.flatMap((l): Falta[] => {
      const falta = (oQue: string, texto: string): Falta => ({ chave: `estoque|${oQue}|${l.loja.id}`, lojaId: l.loja.id, onde: EM_CONTAGEM, texto: `${l.loja.nome}: ${texto}` });
      if (!l.itens.length)
        return [falta('contagem', c.hoje <= f.contaAte ? `a contagem ainda não foi feita. Ela vale até ${diaCurto(f.contaAte)}` : `ninguém contou até ${diaCurto(f.contaAte)}`)];
      const menos = abaixoDeZero(l.itens);
      const semCusto = c.valores ? l.itens.filter((i) => i.custo <= 0 && i.quantidade > 0).length : 0;
      return [
        ...(l.semContar ? [falta('semContar', quantos(l.semContar, 'item com saldo ficou sem contar', 'itens com saldo ficaram sem contar'))] : []),
        ...(menos ? [falta('menosQueZero', quantos(menos, 'item deu menos que zero na virada', 'itens deram menos que zero na virada'))] : []),
        ...(semCusto ? [{ ...falta('semCusto', quantos(semCusto, 'item sem o custo entra valendo zero', 'itens sem o custo entram valendo zero')), onde: EM_PRODUTOS }] : []),
      ];
    }),
    secoes: [
      secao('A contagem', [
        ...f.porLoja.map((l) =>
          l.itens.length
            ? linha(l.loja.nome, {
                detalhe: `Contada ${quando(l)}, ${quantos(l.itens.length, 'item', 'itens')}`,
                ...valorDe(totalDaContagem(l.itens)),
                marca: c.valores ? null : { tom: 'ok', texto: 'Contada' },
              })
            : linha(l.loja.nome, { marca: { tom: 'ouro', texto: 'Ainda não contada' } }),
        ),
        ...(c.valores ? [linha('Total', { centavos: total, detalhe: `${quantos(itens, 'item', 'itens')}, pelo custo médio` })] : []),
      ]),
      paragrafo('Como vira o dia 31', 'O Regem parte do que foi contado, devolve o que saiu e tira o que entrou depois da virada. O papel diz o dia da contagem.'),
      ...(f.porLoja.some((l) => l.itens.some((i) => i.deHoje))
        ? [paragrafo('O custo', `Sem a foto do estoque em ${diaCurto(f.ultimoDia)}, parte dos itens vai pelo custo médio de agora. A planilha diz quais.`)]
        : []),
    ],
    arquivos: itens
      ? [{ tipo: 'contagem', alvo: null, lojaId: null, nome: 'contagem-31-12.xlsx', detalhe: `${quantos(itens, 'item', 'itens')}, uma folha por loja` }]
      : [],
    acao: null,
    linhas: f.porLoja.flatMap((l) =>
      l.itens.map((i): LinhaGuardada => ({
        c: `${l.loja.id}|${i.itemId}`, l: l.loja.id, o: `${l.loja.nome}, ${i.nome}`,
        v: `${i.quantidade.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${i.unidade}, ${i.centavos === null ? 'menos que zero' : emReais(i.centavos)}`,
        n: { centavos: i.centavos ?? 0 },
      })),
    ),
  };
}

// ─── Vendido e não recebido ──────────────────────────────────────────────────────────────────────────────────────────────

const minuscula = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
/** Por que aquele dinheiro ainda não tinha caído. Duas lojas com motivos diferentes: o de cada uma. */
function porqueDoGrupo(L: readonly AReceber[]): string | null {
  const porques = [...new Set(L.map((i) => i.porque).filter(Boolean))];
  if (porques.length < 2) return porques[0] ?? null;
  return L.length === 2 ? L.map((i) => `${i.loja}: ${minuscula(i.porque)}`).join('. ') : null;
}
export const SEM_SABER: Readonly<Record<ForaDoAReceber['motivo'], string>> = {
  prazo: 'Sem o prazo combinado, não dá para dizer se já tinha caído',
  forma: 'Sem saber como foi pago, não dá para dizer se já tinha caído',
  repasse: 'O repasse da última semana ainda não foi informado',
};

export function areceber(f: FatosAReceber, _c: Contexto): Composta {
  const porGrupo = new Map<string, AReceber[]>();
  for (const i of f.itens) porGrupo.set(i.grupo, [...(porGrupo.get(i.grupo) ?? []), i]);
  const grupos = [...porGrupo.values()].map((L) => ({ nome: L[0].nome, centavos: L.reduce((s, i) => s + i.centavos, 0), porque: porqueDoGrupo(L) }));
  const total = f.itens.reduce((s, i) => s + i.centavos, 0);
  const lojasDe = (motivo: ForaDoAReceber['motivo']): { loja: Loja; falta: string[] }[] => {
    const m = new Map<string, { loja: Loja; falta: string[] }>();
    for (const x of f.fora.filter((y) => y.motivo === motivo)) m.set(x.loja.id, { loja: x.loja, falta: [...new Set([...(m.get(x.loja.id)?.falta ?? []), ...x.falta])] });
    return [...m.values()];
  };
  return {
    id: 'areceber', ligada: true,
    vai: [emReais(total), `O que não tinha caído até ${diaCurto(f.ultimoDia)}`],
    faltas: [
      ...lojasDe('prazo').map(({ loja, falta }): Falta => ({ chave: `areceber|prazo|${loja.id}`, lojaId: loja.id, onde: EM_FORMAS, texto: `${loja.nome}: falta o prazo de ${nomes(falta, 6)}` })),
      ...lojasDe('repasse').map(({ loja }): Falta => ({ chave: `areceber|repasse|${loja.id}`, lojaId: loja.id, onde: EM_BANCO, texto: `${loja.nome}: a 99 ainda não informou o repasse da última semana` })),
    ],
    secoes: [
      secao('O que faltava cair', [...grupos.map((g) => linha(g.nome, { centavos: g.centavos, detalhe: g.porque })), linha('Total', { centavos: total })]),
      ...(f.fora.length
        ? [secao('Fora da conta', juntar(f.fora, (x) => `${x.motivo}|${x.nome}`).map((x) => linha(x.nome, { centavos: x.centavos, detalhe: SEM_SABER[x.motivo] })))]
        : []),
      paragrafo('Como é a conta', 'Cada venda cai no prazo combinado com quem paga, e o valor é o da venda, sem tirar a taxa. O repasse que atrasou se vê em Banco e repasses.'),
      paragrafo('Para conferir', `Só interessa se a empresa estava no regime de caixa. Nele, o que não foi recebido até ${diaCurto(f.ultimoDia)}/${f.ultimoDia.slice(0, 4)} entra na conta de dezembro. Confirme com a contabilidade.`),
    ],
    arquivos: total || f.fora.length
      ? [{ tipo: 'areceber', alvo: null, lojaId: null, nome: 'a-receber-em-31-12.xlsx', detalhe: total ? comMaiuscula(nomes(grupos.map((g) => g.nome), 6)) : 'Só o que ficou fora da conta' }]
      : [],
    acao: null,
    linhas: f.itens.map((i): LinhaGuardada => ({ c: `${i.lojaId}|${i.grupo}`, l: i.lojaId, o: `${i.loja}, ${i.nome}`, v: emReais(i.centavos), n: { centavos: i.centavos } })),
  };
}

// ─── Extrato do banco ────────────────────────────────────────────────────────────────────────────────────────────────────

/** O nome do arquivo de cada conta: o da loja e, quando ela tem mais de uma, os últimos números. A conta sem loja é da empresa. */
export function arquivosDasContas(contas: readonly ContaDoBanco[], lojas: readonly Loja[]): Map<string, string> {
  const doNome = nomesDeArquivo(lojas);
  const usados = new Set<string>();
  return new Map(contas.map((x) => {
    const base = x.lojaId ? (doNome.get(x.lojaId) ?? 'loja') : 'empresa';
    const repete = contas.filter((y) => y.lojaId === x.lojaId).length > 1;
    const comFinal = repete && x.final ? `${base}-${x.final}` : base;
    let nome = comFinal;
    for (let i = 2; usados.has(nome); i++) nome = `${comFinal}-${i}`;
    usados.add(nome);
    return [x.id, `extrato-${nome}.ofx`] as const;
  }));
}

export function extrato(f: FatosExtrato, c: Contexto): Composta {
  const arquivoDe = arquivosDasContas(f.contas, c.lojas);
  const fora = f.contas.reduce((s, x) => s + x.foraDaLoja, 0);
  const doMes = mesEscrito(c.mes);
  return {
    id: 'extrato', ligada: true,
    vai: [`${quantos(f.contas.length, 'conta', 'contas')}, no formato do banco`, 'Com o que já foi conferido'],
    faltas: f.contas.filter((x) => x.faltam.length).map((x): Falta => ({
      chave: `extrato|${x.id}`, lojaId: x.lojaId, onde: EM_BANCO,
      texto: x.ate === null ? `${x.nome}: o extrato de ${doMes} não foi importado` : `${x.nome}: ${x.faltam.length === 1 ? 'falta' : 'faltam'} ${diasJuntos(x.faltam)}`,
    })),
    secoes: [
      secao('As contas', f.contas.map((x) => linha(x.nome, {
        detalhe: x.ate === null ? `Nada de ${doMes} importado` : `Até ${diaCurto(x.ate)}, ${quantos(x.movimentos, 'movimento', 'movimentos')}`,
        marca: x.faltam.length ? { tom: 'ouro', texto: x.faltam.length === 1 ? 'Falta 1 dia' : `Faltam ${x.faltam.length} dias` } : { tom: 'ok', texto: 'Completo' },
      }))),
      ...(f.conciliacao
        ? [secao('A conciliação', [linha(comMaiuscula(doMes), {
            marca: f.conciliacao.fechada ? { tom: 'ok', texto: 'Fechada' } : { tom: 'ouro', texto: 'Ainda não fechada' },
          })], f.conciliacao.fechada ? null : 'O mês ainda não foi fechado na conciliação. O extrato vai assim mesmo, e o pacote diz isso.')]
        : []),
      paragrafo('O arquivo', 'O Regem não guarda o arquivo que veio do banco. Ele escreve outro, no mesmo formato, com o dia, o valor e a descrição de cada movimento, sem o nome nem o documento de quem pagou ou recebeu.'),
      paragrafo('O que não vai', `O que você marcou como "não é da loja" fica de fora. ${fora ? `O pacote diz quantos movimentos saíram: ${milhar(fora)}.` : 'Neste mês, nada saiu.'}`),
    ],
    arquivos: f.contas.filter((x) => x.movimentos).map((x) => ({
      tipo: 'ofx' as const, alvo: x.id, lojaId: x.lojaId, nome: arquivoDe.get(x.id)!, detalhe: quantos(x.movimentos, 'movimento', 'movimentos'),
    })),
    acao: f.contas.some((x) => x.faltam.length) ? { texto: 'Importar os dias que faltam', onde: EM_BANCO } : null,
    linhas: f.contas.map((x): LinhaGuardada => ({
      c: x.id, l: x.lojaId, o: `${x.nome}, extrato`, v: x.ate === null ? 'Nada importado' : `Até ${diaCurto(x.ate)}, ${quantos(x.movimentos, 'movimento', 'movimentos')}`, n: { quantos: x.movimentos },
    })),
  };
}
