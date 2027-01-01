import type { LidoPeloMister, ProntoPeloMister, SemPronto } from '../../common/pelo-mister';
import { emLista, quanto } from '../compras-prontas/quanto-pedir.textos';
import { plural } from '../cozinha/cozinha-textos';
import { acharPeloNome } from '../manutencao-nuvem/mister/na-conversa';
import type { ContaDoItem } from './conta-do-preparo';
import type { LojaDeAgora } from './conta-do-preparo.service';
import { linhaDoPreparo, naoAbreHoje, type LinhaDoPreparo } from './lista-do-preparo';
import {
  ainda, contaNaConversa, diaDaLoja, lerDiaMandado, lerMandado, lerPerguntaDoPreparo, linhaDaOrdem, listaNaConversa, naoEnsina, nome, porqueSoMostra, tituloDaLista, type ItemMandado, type LojaNaLista,
} from './preparo-na-conversa';
import type { Loja } from './preparo.comum';
import { type MOTIVOS_DA_QUANTIDADE, ONDE_FICA_O_PREPARO, ROTA_DO_PREPARO } from './preparo.nomes';
import { itemNaTela } from './preparo.service';
import { porOrdemDeComecar, quantidadeDaPessoa } from './quanto-fazer';

// O QUE FOI DITO SOBRE O PREPARO, CONFERIDO COM A CONTA DE AGORA (QP4) — sem banco: a resposta de uma pergunta, as ordens que se propõe abrir, e o
// que se anota de um dia. Quem lê a conta e quem faz é `preparo-pelo-mister.service.ts`.

const NA_TELA = { rota: ROTA_DO_PREPARO };
const LOJAS_NA_CONTA = 3;

type DaLista = { item: string; nome: string; unidade: string; fazer: number };
/** `vistas`: quantas ordens do dia, já prontas, a mensagem viu. */
type Mudada = { item: string; nome: string; unidade: string; quantidade: number; motivo: (typeof MOTIVOS_DA_QUANTIDADE)[number]; soHoje: boolean; vistas: number };
export type OrdensDitadas = { dia: string; lista: DaLista[]; mudadas: Mudada[] };
type Achado = { de: LojaDeAgora; item: ContaDoItem; linha: LinhaDoPreparo };

export const naLista = (de: LojaDeAgora): LojaNaLista => {
  const fechada = naoAbreHoje(de.conta, de.vivo);
  // Na ordem da tela: o que se começa antes vem antes.
  const linhas = de.conta.itens.map((item) => ({ item, linha: linhaDoPreparo(item, de.vivo) })).sort((a, b) => porOrdemDeComecar({ ...a.linha, id: a.item.id }, { ...b.linha, id: b.item.id }));
  return { id: de.loja.id, nome: de.loja.nome, conta: de.conta, fechada, linhas: fechada ? [] : linhas };
};

/** O item pelo nome, em cada loja lida. Dois nomes diferentes: a pessoa diz qual. */
function achar(lidas: readonly LojaDeAgora[], dito: string): Achado[] | SemPronto {
  const todos = lidas.flatMap((de) => de.conta.itens.map((item): Achado => ({ de, item, linha: linhaDoPreparo(item, de.vivo) })));
  const nomes = (l: readonly Achado[]) => [...new Set(l.map((a) => nome(a.item.nome)))];
  const achados = acharPeloNome(todos, dito, (a) => [a.item.nome]);
  if (!achados.length)
    return { erro: `Não achei "${nome(dito)}" entre o que a loja prepara.${todos.length ? ` Os que existem: ${nomes(todos).slice(0, 30).join('; ')}.` : ''} Se for outro nome para um destes, chame de novo com o nome da lista.` };
  if (nomes(achados).length > 1) return { erro: `Há mais de um: ${nomes(achados).slice(0, 10).join('; ')}. Pergunte qual.` };
  return achados;
}

// ─── A pergunta ──────────────────────────────────────────────────────────────

/** A lista de cada loja, ou a conta aberta de um item. O que ele errou sai da tela de Previsto e real. */
export function respostaDoPreparo(lidas: readonly LojaDeAgora[], falharam: readonly Pick<Loja, 'nome'>[], pedido: Record<string, unknown>): LidoPeloMister | SemPronto {
  if (!lidas.length) return { erro: 'Não consegui fazer a conta agora. Diga isso, e que está tudo na tela.', ...NA_TELA };
  const p = lerPerguntaDoPreparo(pedido);
  const naoLi = falharam.length ? { naoLi: `Não consegui ler agora: ${falharam.map((l) => nome(l.nome)).join(', ')}.` } : {};
  const onde = `${ONDE_FICA_O_PREPARO}, em Preparo de hoje`;
  if (p.assunto !== 'conta' || !p.item) return { dados: { lojas: lidas.map((l) => listaNaConversa(naLista(l), lidas.length > 1, p.amanha)), ...naoLi, onde }, ...NA_TELA };
  const achados = achar(lidas, p.item);
  if ('erro' in achados) return achados;
  return { dados: { contas: achados.slice(0, LOJAS_NA_CONTA).map((a) => contaNaConversa(itemNaTela(a.de, a.item), a.item, achados.length > 1)), ...naoLi, onde }, ...NA_TELA };
}

// ─── As ordens ───────────────────────────────────────────────────────────────

export function asOrdensDitas(de: LojaDeAgora, pedido: unknown): ProntoPeloMister | SemPronto {
  const m = lerMandado(pedido);
  if ('erro' in m) return m;
  const { loja, conta } = de;
  if (naoAbreHoje(conta, de.vivo)) return { erro: 'A loja não abre hoje, e não há o que preparar.' };

  const porItem = new Map<string, Mudada>();
  const comoEsta = new Set<string>();
  for (const x of m.itens) {
    const achados = achar([de], x.item);
    if ('erro' in achados) return achados;
    const [a] = achados;
    const nao = porqueNaoAbre(a, x);
    if (nao) return nao;
    if (x.quanto === null || (x.quanto === a.linha.fazer && a.linha.situacao === 'abrir' && !x.motivo)) comoEsta.add(a.item.id);
    else {
      const quantidade = quantidadeDaPessoa(x.quanto, a.item.unidade);
      if (quantidade === null) return { erro: `${nome(a.item.nome)}: a quantidade é em ${a.item.unidade}. Pergunte de novo quanto fazer.` };
      const vistas = a.linha.ordem?.quantas ?? 0;
      // A segunda ordem do dia é de um dia que já está saindo mais: ele continua ensinando a conta.
      porItem.set(a.item.id, { item: a.item.id, nome: nome(a.item.nome), unidade: a.item.unidade, quantidade, motivo: x.motivo ?? 'Outro motivo', soHoje: !vistas && naoEnsina(x), vistas });
    }
  }
  const mudadas = [...porItem.values()];
  // Quem diz o nome de um item sem mudar a quantidade dele quer só aquele; quem só muda a de um quer os outros como estão.
  const soOsDitos = m.soEstes || m.itens.some((x) => x.quanto === null);
  const deAgora = naLista(de);
  const naLinha = deAgora.linhas.map(({ linha }) => linha).filter((l) => l.situacao === 'abrir' && !porItem.has(l.item) && (!soOsDitos || comoEsta.has(l.item)));
  const lista: DaLista[] = naLinha.map((l) => ({ item: l.item, nome: nome(l.nome), unidade: l.unidade, fazer: l.fazer! }));
  if (!lista.length && !mudadas.length) return { erro: semNadaAAbrir(deAgora), ...NA_TELA };
  const mudada = (l: LinhaDoPreparo, x: Mudada): string =>
    `${linhaDaOrdem(l, x.quantidade)}${l.fazer && l.fazer !== x.quantidade && !x.vistas ? `. A conta pedia ${quanto(l.fazer, x.unidade)}` : ''}${x.soHoje ? '. O dia de hoje não entra na conta deste item' : ''}`;
  // Na ordem da lista: a que começa antes vem antes, tenha ou não mudado.
  const vao = deAgora.linhas.map(({ linha }) => linha).filter((l) => porItem.has(l.item) || naLinha.includes(l));
  return {
    lojaId: loja.id, alvo: 'preparo', titulo: `Abrir ${plural(lista.length + mudadas.length, 'ordem', 'ordens')} do ${tituloDaLista(loja.nome, conta.hoje, !loja.sozinha).replace(/^P/, 'p')}`,
    linhas: vao.map((l) => (porItem.has(l.item) ? mudada(l, porItem.get(l.item)!) : linhaDaOrdem(l, l.fazer!))),
    ditado: { dia: conta.hoje, lista, mudadas } satisfies OrdensDitadas,
  };
}

/** A recusa de um item, com o que a pessoa pode fazer no lugar. Nulo: pode ir. */
function porqueNaoAbre({ item, linha }: Achado, m: ItemMandado): SemPronto | null {
  const n = nome(item.nome);
  if (item.passo === null) return { erro: `${n}: ${porqueSoMostra(item)}`, porque: 'so_na_tela', ...NA_TELA };
  const o = linha.ordem;
  if (o && !o.pronta) return { erro: `A ordem de ${n} já está aberta, com ${quanto(o.quantidade, o.unidade)}, desde as ${o.abertaAs}. A quantidade se muda na ordem, em ${ONDE_FICA_O_PREPARO}.`, porque: 'so_na_tela', ...NA_TELA };
  if (m.quanto !== null) return null;
  if (o) return { erro: `A ordem de ${n} já ficou pronta hoje, com ${quanto(o.quantidade, o.unidade)}. Se a pessoa quer mais, pergunte quanto.` };
  if (linha.situacao === 'tem') return { erro: `${n}: já tem o que deve sair hoje. Se a pessoa quer fazer mesmo assim, pergunte quanto.` };
  if (linha.situacao === 'cedo') return { erro: `${n}: ${ainda(item)} Se a pessoa decidir a quantidade, eu abro a ordem com a dela.`, porque: 'falta_dado' };
  if (linha.situacao === 'mostra')
    return { erro: `${n}: ${porqueSoMostra(item)}${linha.fazer ? ` A conta diz ${quanto(linha.fazer, item.unidade)}.` : ''} Não ofereça a ordem: se a pessoa disser quanto quer fazer, aí sim proponha com a quantidade dela.`, porque: 'falta_dado' };
  return null;
}
function semNadaAAbrir(l: LojaNaLista): string {
  const abertas = l.linhas.filter((x) => x.linha.situacao === 'aberta').length;
  const mostra = l.linhas.filter((x) => x.linha.situacao === 'mostra').map((x) => nome(x.linha.nome));
  if (abertas) return `As ordens de hoje já estão abertas.${mostra.length ? ` Em ${emLista(mostra)} eu só mostro a conta: quem decide quanto fazer é a pessoa.` : ''}`;
  return mostra.length ? `Não há ordem para eu oferecer. Em ${emLista(mostra)} eu só mostro a conta: se a pessoa disser quanto quer fazer, proponha com a quantidade dela.` : 'Não há nada para abrir hoje: já tem o que deve sair, ou ainda não dá para dizer.';
}

// ─── Um dia ──────────────────────────────────────────────────────────────────

/** O que houve num dia, ou a data que passa a contar. `de` nulo: a conta não pôde ser lida agora; tirar um dia não depende dela. */
export function oDiaDito(loja: Pick<Loja, 'id'>, hoje: string, pedido: unknown, de: LojaDeAgora | null): ProntoPeloMister | SemPronto {
  const d = lerDiaMandado(pedido, hoje);
  if ('erro' in d) return d;
  const pronto = (titulo: string, linhas: string[], ditado: Record<string, unknown>, alvo: string): ProntoPeloMister => ({ lojaId: loja.id, titulo, linhas, ditado: { ...ditado, dia: d.dia, tipo: d.tipo }, alvo });
  if (d.tipo === 'fora') {
    if (d.dia >= hoje) return { erro: `O dia ${diaDaLoja(d.dia)} ainda não terminou. Ele só sai da conta depois. Se hoje vai sair mais ou menos, mude a quantidade do item, com o motivo.` };
    return pronto(`Tirar ${diaDaLoja(d.dia)} da conta`, [`Motivo: ${d.motivo}`, 'Os próximos dias parecidos deixam de contar com ele. A venda daquele dia não muda.'], { motivo: d.motivo }, `dia:${d.dia}`);
  }
  if (!de) return { erro: 'Não consegui ler a conta agora. Peça de novo em instantes.' };
  if (d.tipo === 'acabou') {
    const a = achar([de], d.item);
    if ('erro' in a) return a;
    const [{ item }] = a;
    return pronto(`Anotar que ${nome(item.nome)} acabou às ${d.hora}`, [diaDaLoja(d.dia), 'A conta passa a saber que faltou, e quanto teria saído.'], { item: item.id, nome: nome(item.nome), hora: d.hora }, `acabou:${item.id}:${d.dia}`);
  }
  const data = d.dia === hoje ? de.conta.dataDeHoje : de.conta.dataDeAmanha;
  if (!data) return { erro: `Não há nenhuma data marcada para ${diaDaLoja(d.dia)}. Só se manda contar a data de hoje ou a de amanhã que o Regem conhece.` };
  if (!data.podeContar) return { erro: data.vale ? `${nome(data.nome)} já está na conta.` : `${nome(data.nome)} não tem o que contar: a loja nunca viveu esta data.` };
  return pronto(`Contar com ${nome(data.nome)} em ${diaDaLoja(d.dia)}`, [`A loja viveu esta data ${plural(data.vezes, 'vez', 'vezes')}, e a conta pede 3: com tão poucas, pode errar mais.`], { nome: nome(data.nome) }, `contar:${d.dia}`);
}
