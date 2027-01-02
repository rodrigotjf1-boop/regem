import type { LidoPeloMister, SemPronto } from '../../common/pelo-mister';
import { emReais, quanto } from '../compras-prontas/quanto-pedir.textos';
import { comPonto, diaCurto, mesDito, plural } from '../cozinha/cozinha-textos';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { acharPeloNome, limpo } from '../manutencao-nuvem/mister/na-conversa';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { diaDaLoja, nome } from '../quanto-preparar/preparo-na-conversa';
import { ONDE_FICA_O_PREPARO } from '../quanto-preparar/preparo.nomes';
import type { SobraDaLoja, TelaDaSobra } from '../sobra-do-dia/sobra-do-dia.service';
import { doPeriodo, type LixoLido, type LixoNaTela, type MudancaNaTela, type Proposta } from './lixo-na-tela';
import { noDia, repeteDito, topoDito, venceDito } from './lixo-textos';
import type { PratosDoItem, VencendoNaLoja } from './lixo-vencendo.service';
import { ASSUNTOS_DO_LIXO, ONDE_FICA_O_LIXO, ROTA_DA_SOBRA, ROTA_DO_LIXO } from './lixo.nomes';
import { JANELA_DE_REPETIR, paraFalar, totalDoLixo, type Anotacao, type LinhaDoLixo } from './o-que-se-repete';

// O LIXO NA CONVERSA COM O MISTER — só texto e leitura do que foi perguntado, sem banco. Os números são os da tela, na unidade do item (V132).
//
//  • Fala do item, do dia e do motivo. Quem anotou nem chega até aqui (QP-10), e o "já sei o motivo" só diz até quando: o texto é da loja.
//  • O que os números mostram e o que o Regem acha vão em campos separados: a conversa não diz opinião como se fosse conta.
//  • Dia sem anotação se diz sempre: não é dia sem lixo.

type Dados = Record<string, unknown>;
type NaTela = { lojas: readonly { id: string; nome: string }[] };

/** O real não se separa do número na quebra de linha. */
export const real = (centavos: number): string => emReais(centavos).replace('R$ ', 'R$\u00a0');
const anotacoes = (n: number): string => plural(n, 'anotação', 'anotações');
const vezes = (n: number): string => plural(n, 'vez', 'vezes');
export const O_VENCIDO = 'Passou da data da etiqueta, vai para o lixo. Cara e cheiro bons não garantem.';
export const ANOTAR_NA_TELA = `"Registrar desperdício", em ${ONDE_FICA_O_LIXO}`;
const NA_TELA = { rota: ROTA_DO_LIXO };
const MAX = { falados: 4, soltos: 12, mudancas: 6, dias: 12, lotes: 12, vencidos: 10, pratos: 8, lojas: 3 } as const;
export const FALADOS = MAX.falados;

// ─── O que a pessoa perguntou ────────────────────────────────────────────────

export type PerguntaDoLixo = { assunto: (typeof ASSUNTOS_DO_LIXO)[number]; item: string };
export const lerPerguntaDoLixo = (en: Dados): PerguntaDoLixo => ({ assunto: umDe(ASSUNTOS_DO_LIXO, en.assuntoDoLixo) ?? 'mes', item: escrito(en.qualItem, 120) });

/** ", Loja Norte" quando há mais de uma; nada quando é uma só. */
const daLoja = (t: NaTela, id: string | null): string => (t.lojas.length < 2 ? '' : id === null ? ', sem loja' : `, ${nome(t.lojas.find((l) => l.id === id)?.nome ?? '')}`);
const cortou = (total: number, max: number): string[] => (total > max ? [`e mais ${total - max}, na tela`] : []);

// ─── O mês ───────────────────────────────────────────────────────────────────

/** O item de que vale a pena falar, com o que eu acho e o que dá para testar. */
export type Falado = { linha: LinhaDoLixo; acho: readonly string[]; proposta: Proposta | null };
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
const peso = (n: number, centavos: number | null): string => (centavos === null ? anotacoes(n) : `${real(centavos)}, em ${anotacoes(n)}`);

/** "Em junho, até ontem (de 01/06 a 10/06)". */
const periodoDito = (t: LixoNaTela): string => {
  const { de, ate, fechado } = t.periodo;
  return `Em ${mesDito(de.slice(0, 7), t.hoje)}${fechado ? ', o mês que fechou' : ', até ontem'} (de ${diaCurto(de)} a ${diaCurto(ate)})`;
};
function antesDito(t: LixoNaTela): string {
  const mes = mesDito(t.periodo.antes.de.slice(0, 7), t.hoje);
  const quando = t.periodo.fechado ? `Em ${mes}` : `No mesmo período de ${mes}`;
  return t.antes.vezes ? `${quando}: ${peso(t.antes.vezes, t.antes.centavos)}` : `${quando} ninguém anotou nada: não dá para comparar`;
}
const quantoFoi = (l: Pick<LinhaDoLixo, 'quanto' | 'unidade'>): string => (l.quanto === null ? 'em mais de uma unidade' : quanto(l.quanto, l.unidade));
const propostaDita = (p: Proposta | null, valores: boolean): string | null =>
  p && `${p.dita} Deixaria de ir para o lixo${valores && p.evitaCentavos ? ` cerca de ${real(p.evitaCentavos)} por mês` : ' essa quantidade em cada data'}. Só vale depois do toque em "Testar".`;

/** "Brownie, Loja Centro: 4 un a menos na segunda, desde 17/05. Nas 3 datas de antes foram 9 un; nas 3 de agora, 3 un." */
function mudancaNaConversa(m: MudancaNaTela, t: NaTela): string {
  const cabeca = `${nome(m.nome)}${daLoja(t, m.loja)}: ${m.menos === null ? 'menos' : `${quanto(m.menos, m.unidade)} a menos`}${m.diaSemana === null ? '' : ` ${noDia(m.diaSemana)}`}, ${m.datas || m.ficou ? 'desde' : 'a partir de'} ${diaCurto(m.desde)}.`;
  if (m.ficou) return `${cabeca} Ficou valendo.`;
  if (!m.datas) return `${cabeca} A primeira data ainda não passou.`;
  const q = (v: number) => (v ? quanto(v, m.unidade) : 'nada');
  const datas = m.datas === 1 ? ['Na data de antes foi', 'na de agora'] : [`Nas ${m.datas} datas de antes foram`, `nas ${m.datas} de agora`];
  return [
    cabeca, `${datas[0]} para o lixo ${q(m.somaAntes)}; ${datas[1]}, ${q(m.somaDepois)}${m.centavos ? `: ${real(Math.abs(m.centavos))} a ${m.centavos > 0 ? 'menos' : 'mais'}` : ''}.`,
    m.faltou ? `Faltou antes de fechar ${vezes(m.faltou)}.` : 'Não faltou nenhuma vez.', m.semRegistro ? `Em ${m.semRegistro} dessas datas ninguém anotou nada, e não se sabe se sobrou.` : '',
    m.terminou ? 'O teste acabou: falta a pessoa dizer, na tela, se deixa assim ou se volta como era.' : '',
  ].filter(Boolean).join(' ');
}

/** As linhas que se repetem e de que ninguém pediu silêncio: as que a conversa abre uma a uma. */
export const paraAbrir = (linhas: readonly LinhaDoLixo[]): (LinhaDoLixo & { loja: string; item: string })[] =>
  linhas.filter((l): l is LinhaDoLixo & { loja: string; item: string } => paraFalar(l) && l.loja !== null && l.item !== null);

export function mesNaConversa(lido: LixoLido, t: LixoNaTela, linhas: readonly LinhaDoLixo[], falados: readonly Falado[]): Dados {
  const { valores } = t;
  const noMes = doPeriodo(lido, 'agora');
  const doDia = (quais: readonly Anotacao[]) => totalDoLixo(quais, valores);
  const soltos = linhas.filter((l) => l.situacao === 'solto');
  const abrem = paraAbrir(linhas);
  const daqui = (l: Pick<LinhaDoLixo, 'nome' | 'loja'>) => `${nome(l.nome)}${daLoja(t, l.loja)}`;
  const semLoja = noMes.filter((a) => a.loja === null);
  return limpo({
    periodo: periodoDito(t), total: t.total.vezes ? peso(t.total.vezes, t.total.centavos) : 'Ninguém anotou nada neste período',
    antes: antesDito(t),
    porMotivo: t.total.motivos.map((m) => `${m.motivo}: ${peso(m.vezes, m.centavos)}`),
    porLoja: t.lojas.length > 1 ? [
      ...t.lojas.map((l) => [l.nome, doDia(noMes.filter((a) => a.loja === l.id))] as const), ...(semLoja.length ? [['Sem loja', doDia(semLoja)] as const] : []),
    ].map(([n, x]) => `${nome(n)}: ${x.vezes ? peso(x.vezes, valores ? x.centavos : null) : 'nenhuma anotação'}`) : null,
    semValor: valores && t.total.semValor ? `${anotacoes(t.total.semValor)} sem valor: falta o custo do produto, ou a quantidade. Não estão no total em reais` : null,
    diasSemAnotacao: t.semRegistro.map((s) => s.dito),
    oQueSeRepete: falados.map(({ linha: l, acho, proposta }) => limpo({
      item: daqui(l), oQueOsNumerosMostram: repeteDito(l.repete!), nestePeriodo: l.vezes ? `${quantoFoi(l)}, ${vezes(l.vezes)}${valores ? `, ${real(l.centavos)}` : ''}` : null, oQueEuAcho: acho,
      daParaTestar: propostaDita(proposta, valores),
    })),
    tambemSeRepetem: abrem.slice(falados.length).map(daqui).slice(0, MAX.soltos),
    jaSabemOMotivo: linhas.filter((l) => l.situacao === 'repete' && l.sabeAte).map((l) => `${daqui(l)}: alguém já disse o motivo, e não falo dele até ${diaCurto(l.sabeAte!)}`),
    poucasVezes: [...soltos.slice(0, MAX.soltos).map((l) => `${daqui(l)}: ${quantoFoi(l)}, ${vezes(l.vezes)}, ${l.motivo}${valores ? `, ${real(l.centavos)}` : ''}`), ...cortou(soltos.length, MAX.soltos)],
    mudancasEmTeste: t.emTeste.slice(0, MAX.mudancas).map((m) => mudancaNaConversa(m, t)), mudancasQueFicaram: t.ficaram.slice(0, MAX.mudancas).map((m) => mudancaNaConversa(m, t)),
    onde: `${ONDE_FICA_O_LIXO}, em O que vai para o lixo`,
  });
}

/** O item pelo nome, entre o que foi anotado. Em duas lojas, as duas; dois nomes diferentes, a pessoa diz qual. */
export function acharNoLixo(linhas: readonly LinhaDoLixo[], dito: string, t: Pick<LixoNaTela['periodo'], 'de' | 'ate'>): (LinhaDoLixo & { loja: string; item: string })[] | SemPronto {
  const todas = linhas.filter((l): l is LinhaDoLixo & { loja: string; item: string } => l.item !== null && l.loja !== null);
  const nomes = (l: readonly LinhaDoLixo[]) => [...new Set(l.map((x) => nome(x.nome)))];
  const achadas = acharPeloNome(todas, dito, (l) => [l.nome]);
  if (!achadas.length)
    return {
      erro: `Não vejo "${nome(dito)}" no que foi anotado de ${diaCurto(t.de)} a ${diaCurto(t.ate)}, nem no que se repete. Isso não quer dizer que não foi para o lixo.${todas.length ? ` O que foi anotado: ${nomes(todas).slice(0, 30).join('; ')}. Se for outro nome para um destes, chame de novo com o nome da lista.` : ''}`,
      ...NA_TELA,
    };
  if (nomes(achadas).length > 1) return { erro: `Há mais de um: ${nomes(achadas).slice(0, 10).join('; ')}. Pergunte qual.` };
  return achadas.slice(0, MAX.lojas);
}

/** Um item aberto: quando foi, o que os números mostram, o que eu acho e o que dá para testar. */
export function itemNaConversa(lido: LixoLido, t: LixoNaTela, { linha: l, acho, proposta }: Falado): Dados {
  const desde = [somarDias(t.hoje, -JANELA_DE_REPETIR), t.periodo.de].sort()[0];
  const dias = lido.anotadas.filter((a) => a.item === l.item && a.loja === l.loja && a.dia >= desde).reverse();
  const teste = [...t.emTeste, ...t.ficaram].find((m) => m.item === l.item && m.loja === l.loja);
  return limpo({
    item: `${nome(l.nome)}${daLoja(t, l.loja)}`, oQueOsNumerosMostram: topoDito(l),
    nestePeriodo: l.vezes ? `${quantoFoi(l)}, ${vezes(l.vezes)}${t.valores ? `, ${real(l.centavos)}` : ''}` : `Nada anotado de ${diaCurto(t.periodo.de)} a ${diaCurto(t.periodo.ate)}`,
    quando: [...dias.slice(0, MAX.dias).map((a) => `${diaDaLoja(a.dia)}: ${a.quanto === null ? 'sem a quantidade' : quanto(a.quanto, a.unidade)}, ${a.motivo}`), ...cortou(dias.length, MAX.dias)],
    oQueEuAcho: teste && !teste.ficou ? [] : acho, daParaTestar: propostaDita(proposta, t.valores), mudanca: teste && mudancaNaConversa(teste, t),
    jaSabemOMotivo: l.sabeAte && `Alguém já disse o motivo, e não falo dele até ${diaCurto(l.sabeAte)}`,
    diasSemAnotacao: t.semRegistro.filter((s) => s.loja === l.loja).map((s) => s.dito),
    onde: `${ONDE_FICA_O_LIXO}, em O que vai para o lixo`,
  });
}

// ─── O que está para vencer ──────────────────────────────────────────────────

export type VenceNaLoja = { nome: string; lido: VencendoNaLoja };
export type AoPerguntarOQueVence = { dias: number; doar: boolean; valores: boolean; item: string; pratos: PratosDoItem | null; naoLidas: readonly string[] };

/** "Vence amanhã, 12/06. Tem 12 kg, e devem sobrar 3,9 kg." Sem o ritmo, não chuta. */
export const comoEstaOLote = (l: { faltam: number; validade: string; resta: number; sobra: number | null; unidade: string }): string =>
  `${venceDito(l.faltam)}, ${diaCurto(l.validade)}. ${l.sobra === null ? `Tem ${quanto(l.resta, l.unidade)}, e ainda não sei em que ritmo sai` : `Tem ${quanto(l.resta, l.unidade)}, e ${l.sobra === 1 ? 'deve' : 'devem'} sobrar ${quanto(l.sobra, l.unidade)}`}.`;
export const doLote = (codigo: string | null): string => (codigo ? `, lote ${nome(codigo)}` : '');

export function venceNaConversa(lojas: readonly VenceNaLoja[], o: AoPerguntarOQueVence): LidoPeloMister | SemPronto {
  if (!lojas.length) return { erro: 'Não consegui ler os lotes agora. Diga isso, e que está tudo na tela.', ...NA_TELA };
  const varias = lojas.length + o.naoLidas.length > 1;
  const doItem = <T extends { nome: string }>(l: readonly T[]): T[] => (o.item ? acharPeloNome(l, o.item, (x) => [x.nome]) : [...l]);
  const dias = o.dias === 1 ? 'até amanhã' : `nos próximos ${o.dias} dias`;
  const [aVencer, vencidos] = [lojas.some((l) => doItem(l.lido.lotes).length > 0), lojas.some((l) => doItem(l.lido.vencidos).length > 0)];
  const achou = aVencer || vencidos;
  return {
    dados: limpo({
      olhei: `Os lotes que vencem ${dias}, e os que já passaram da data`,
      naoAchei: o.item && !achou ? `Não vejo lote de "${nome(o.item)}" vencendo ${dias}, nem vencido. Não sei a data do que não foi lançado com validade: quem diz é a etiqueta.` : null,
      lojas: o.item && !achou ? [] : lojas.map(({ nome: n, lido }) => {
        const [lotes, vencidos] = [doItem(lido.lotes), doItem(lido.vencidos)];
        return limpo({
          ...(varias ? { loja: nome(n) } : {}),
          deveSobrar: [
            ...lotes.slice(0, MAX.lotes).map((l) => `${nome(l.nome)}${doLote(l.codigo)}: ${minuscula(comoEstaOLote(l))}${o.valores && l.centavos ? ` São ${real(l.centavos)}.` : ''}${l.primeiro ? ` A cozinha já usa este primeiro${l.naoPreparar ? ', e a lista do preparo não pede mais' : ''}.` : ''}`),
            ...cortou(lotes.length, MAX.lotes),
          ],
          nada: lotes.length || o.item ? null : `Nenhum lote que vence ${dias} deve sobrar.`,
          jaVenceu: [...vencidos.slice(0, MAX.vencidos).map((l) => `${nome(l.nome)}${doLote(l.codigo)}: ${quanto(l.resta, l.unidade)}, venceu em ${diaCurto(l.validade!)}`), ...cortou(vencidos.length, MAX.vencidos)],
        });
      }),
      doQueJaVenceu: vencidos ? O_VENCIDO : null,
      oQueDaParaFazer: aVencer ? [
        'Usar primeiro: a cozinha recebe o recado, depois do toque (lixo_primeiro)', `Prato do dia: a pessoa decide o prato e o preço em Cadastros; nada muda sozinho${o.item ? '' : '. Chame de novo com qualItem para saber que pratos levam o item'}`,
        ...(o.doar ? [`Doar a um banco de alimentos ou a uma entidade: se registra na tela, em ${ONDE_FICA_O_LIXO}, na parte Doações, porque a pessoa confere a validade e a temperatura`] : []),
      ] : [],
      pratosQueLevam: o.pratos && (o.pratos.pratos.length
        ? [...o.pratos.pratos.slice(0, MAX.pratos).map((p) => `${nome(p.nome)}: ${quanto(p.quanto, o.pratos!.unidade)} por prato`), ...cortou(o.pratos.pratos.length, MAX.pratos)]
        : ['Nenhum prato à venda leva este item pela ficha técnica']),
      naoLi: o.naoLidas.length ? `Não consegui ler agora: ${o.naoLidas.map(nome).join(', ')}.` : null,
      onde: `${ONDE_FICA_O_LIXO}, em O que vai para o lixo`,
    }),
    ...NA_TELA,
  };
}

// ─── O que sobrou hoje ───────────────────────────────────────────────────────

/** O palpite com três casas, como a porta aceita. */
export const palpiteDe = (i: { palpite: number }): number => Math.round(i.palpite * 1000) / 1000;
const FIM = { lixo: 'foi para o lixo', guardado: 'guardado com etiqueta', nada: 'não sobrou' } as const;
const respostaDita = (i: SobraDaLoja['itens'][number]): string => (i.resposta ? `já anotado: ${i.resposta.quanto === null ? '' : `${quanto(i.resposta.quanto, i.unidade)}, `}${FIM[i.resposta.fim]}` : '');

export function sobraNaConversa(t: Pick<TelaDaSobra, 'perguntar' | 'lojas'>): LidoPeloMister {
  if (!t.perguntar) return { dados: { desligada: `A pergunta "O que sobrou hoje?" está desligada. Quem liga é o presidente, em ${ONDE_FICA_O_PREPARO} › Preparo de hoje › Ajustes. O que foi para o lixo se anota em ${ANOTAR_NA_TELA}.` }, ...NA_TELA };
  return {
    dados: {
      lojas: t.lojas.map((l) => limpo({
        ...(t.lojas.length > 1 ? { loja: nome(l.nome) } : {}), dia: diaDaLoja(l.dia),
        itens: l.itens.map((i) => `${nome(i.nome)}: a loja fez ${quanto(i.preparado, i.unidade)}; pela conta, ${palpiteDe(i) ? `${i.unidade === 'un' && palpiteDe(i) > 1 ? 'sobraram' : 'sobrou'} ${quanto(palpiteDe(i), i.unidade)}` : 'não sobrou'}${i.resposta ? `; ${respostaDita(i)}` : l.nada ? '; já disseram que não sobrou' : '; falta dizer'}`),
        semItens: l.itens.length ? null : `Nenhuma ordem de produção ficou pronta hoje. O que foi para o lixo se anota em ${ANOTAR_NA_TELA}.`,
        aTelaPergunta: l.respondida ? 'Hoje já foi respondido.' : l.agora ? 'A tela já está perguntando.' : `A tela pergunta a partir das ${l.desde}. Pela conversa, dá para dizer agora.`,
      })),
      aviso: 'A conta é o que foi feito, menos o que saiu e o que já foi anotado. Quem sabe o que sobrou é quem está na cozinha.', onde: ONDE_FICA_O_LIXO,
    },
    rota: ROTA_DA_SOBRA,
  };
}

// ─── A semana ────────────────────────────────────────────────────────────────

/** O que se repete, para o resumo da segunda. Sem reais: quem abre a conversa pergunta. */
export const repeteNaSemana = (t: NaTela, linhas: readonly LinhaDoLixo[], max = 3): string[] => paraAbrir(linhas).slice(0, max).map((l) => comPonto(`${nome(l.nome)}${daLoja(t, l.loja)}: ${minuscula(repeteDito(l.repete!))}`));
