import { somarDias } from '../../common/data';
import { diaCurto, diaDaSemanaDe } from '../../common/horario-da-data';
import type { Faixa } from '../agenda-obrigacoes/agenda.textos';
import { diaEscrito } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { comMaiuscula, deFora, emReais, nomes } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { eventosDaRegra, passarAoBanco, semBanco } from '../perfil-cliente/calendario-regra';
import { ehCompra, ROTULO_DE_ONDE, DE_ONDE, type DiaPrevisto, type MenorSaldo, type SaidaPrevista, type SemanaDoCaixa } from './caixa.regras';
import { ehCinzas, type OpcaoDoEse, type OQueResolve, type Previsao } from './e-se';
import type { OQueEntra } from './entradas-do-caixa';

// AS PALAVRAS do caixa dos próximos dias que dependem de um dia, de um valor ou de uma lista — funções puras. A tela, o aviso e o Mister mostram
// o que sai daqui; ninguém monta a frase de novo (V74).

const FIM_DE_SEMANA = [0, 6];
/** "terça". */
export const nomeDoDia = (dia: string): string => diaEscrito(dia).split(',')[0];
const noOuNa = (dia: string): string => (FIM_DE_SEMANA.includes(diaDaSemanaDe(dia)) ? 'no' : 'na');
/** "na terça" · "no sábado". */
export const naSemana = (dia: string): string => `${noOuNa(dia)} ${nomeDoDia(dia)}`;
/** "na terça, 09/02". */
export const no = (dia: string): string => `${noOuNa(dia)} ${diaEscrito(dia)}`;
/** "da terça" · "do sábado". */
const daSemana = (dia: string): string => `d${noOuNa(dia).slice(1)} ${nomeDoDia(dia)}`;
/** "R$ 5.181,00" ou "-R$ 5.181,00". */
export const comSinal = (centavos: number): string => (centavos < 0 ? `-${emReais(-centavos)}` : emReais(centavos));

// ─── O feriado e a semana ─────────────────────────────────────────────────────────────────

/** O nome do feriado que fecha o banco num dia de semana. Nulo: o banco abre, ou é fim de semana. */
export function feriadoDoDia(dia: string): string | null {
  if (!semBanco(dia) || FIM_DE_SEMANA.includes(diaDaSemanaDe(dia))) return null;
  const nome = eventosDaRegra(dia, dia).find((e) => e.grupo === 'feriado')?.nome.replace(/ \(.*\)$/, '');
  if (!nome) return 'Fim do ano';
  return nome === 'Confraternização Universal' ? 'Ano-novo' : nome;
}
export const feriadoDaSemana = (dias: readonly Pick<DiaPrevisto, 'dia'>[]): string | null => dias.map((d) => feriadoDoDia(d.dia)).find(Boolean) ?? null;
export const nomeDaSemana = (s: Pick<SemanaDoCaixa, 'id' | 'ate'>): string => (s.id === s.ate ? comMaiuscula(diaEscrito(s.id)) : `De ${diaCurto(s.id)} a ${diaCurto(s.ate)}`);

/** Os dias de semana sem banco em volta daquele dia, juntando o fim de semana do meio. */
function diasParados(dia: string): string[] {
  let de = dia;
  let ate = dia;
  while (semBanco(somarDias(de, -1))) de = somarDias(de, -1);
  while (semBanco(somarDias(ate, 1))) ate = somarDias(ate, 1);
  const parados: string[] = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) if (!FIM_DE_SEMANA.includes(diaDaSemanaDe(d))) parados.push(d);
  return parados;
}

// ─── A faixa e o porquê ──────────────────────────────────────────────────────────────────

const maiores = (L: readonly SaidaPrevista[]): SaidaPrevista[] => [...L].sort((a, b) => b.centavos - a.centavos);
const osNomes = (L: readonly SaidaPrevista[]): string => nomes([...new Set(maiores(L).map((s) => deFora(s.nome, 40)))], 3);
const soma = (L: readonly SaidaPrevista[]): number => L.reduce((s, x) => s + x.centavos, 0);

/** Por que o dia mais baixo é aquele, em uma ou duas frases. */
export function motivoDoAperto(dias: readonly DiaPrevisto[], baixo: MenorSaldo, entra: OQueEntra): string {
  const saem = dias.find((d) => d.dia === baixo.dia)?.saem ?? [];
  if (!semBanco(baixo.dia)) return saem.length ? `É o dia em que ${saem.length > 1 ? 'saem' : 'sai'} ${osNomes(saem)}: ${emReais(soma(saem))}.` : 'O que entra até lá não cobre o que sai.';
  const feriado = feriadoDoDia(baixo.dia);
  const eDia = feriado === 'Carnaval' ? `É a ${nomeDoDia(baixo.dia)} de Carnaval.` : feriado ? `É feriado (${feriado}).` : `É ${nomeDoDia(baixo.dia)}.`;
  const parados = diasParados(baixo.dia);
  const volta = passarAoBanco(baixo.dia);
  const presos = (entra.get(volta) ?? []).filter((p) => !p.naHora);
  const cai = presos.length ? `, e o ${presos.some((p) => p.cartao) ? 'cartão' : 'dinheiro dos aplicativos'} só cai ${naSemana(volta)}` : '';
  return `${eDia} O banco não abre${parados.length ? ` ${parados.map(naSemana).join(' nem ')}` : ''}${cai}.`;
}

/** O que empurra o saldo para baixo até aquele dia: o cartão que fica preso, o dia das contas grandes e a compra que não espera. */
export function porQueAcontece(dias: readonly DiaPrevisto[], baixo: MenorSaldo, entra: OQueEntra): string[] {
  const linhas: string[] = [];
  const volta = passarAoBanco(somarDias(baixo.dia, 1));
  const presos = (entra.get(volta) ?? []).filter((p) => p.cartao);
  if (presos.length) {
    const vendas = presos.map((p) => p.venda).sort();
    const [de, ate] = [vendas[0], vendas[vendas.length - 1]];
    const valor = emReais(presos.reduce((s, p) => s + p.centavos, 0));
    linhas.push(de === ate ? `O cartão de ${diaEscrito(de)} só cai ${naSemana(volta)}: ${valor}.` : `O cartão de ${diaEscrito(de)} até ${diaEscrito(ate)} cai de uma vez ${naSemana(volta)}: ${valor}.`);
  }
  const contas = (d: DiaPrevisto): SaidaPrevista[] => d.saem.filter((s) => !ehCompra(s) && s.deOnde !== 'caixa');
  const ateLa = dias.filter((d) => d.dia <= baixo.dia && contas(d).length);
  if (ateLa.length) {
    const pesado = ateLa.reduce((m, d) => (soma(contas(d)) > soma(contas(m)) ? d : m));
    linhas.push(`${comMaiuscula(no(pesado.dia))} ${contas(pesado).length > 1 ? 'saem' : 'sai'} ${osNomes(contas(pesado))}: ${emReais(soma(contas(pesado)))}.`);
  }
  const [compra] = maiores((dias.find((d) => d.dia === baixo.dia)?.saem ?? []).filter((s) => ehCompra(s) && s.entrega === s.dia));
  if (compra && semBanco(baixo.dia)) linhas.push(`${comMaiuscula(naSemana(baixo.dia))}, ${deFora(compra.nome, 40)} se paga na entrega, ${emReais(compra.centavos)}, e não espera a ${nomeDoDia(volta)}.`);
  return linhas;
}

/** O que a tela diz primeiro. `fim`: até onde vai o aperto que se quer resolver; `simulando`: a conta é a de um "E se…". */
export function faixaDoCaixa(o: { previsao: Previsao; fim: string | null; simulando: boolean; minimoCentavos: number; entra: OQueEntra }): Faixa {
  const { dias } = o.previsao;
  const menorDe = (L: readonly DiaPrevisto[]): DiaPrevisto => L.reduce((m, d) => (d.saldoCentavos < m.saldoCentavos ? d : m));
  const pior = menorDe(dias.filter((d) => !o.fim || d.dia <= o.fim));
  const baixo = { dia: pior.dia, centavos: pior.saldoCentavos };
  if (baixo.centavos < 0) return { tom: 'critico', titulo: `${comMaiuscula(no(baixo.dia))}, vão faltar ${emReais(-baixo.centavos)}`, texto: motivoDoAperto(dias, baixo, o.entra) };
  const depois = menorDe(dias);
  if (depois.saldoCentavos < 0)
    return { tom: 'critico', titulo: 'Esse aperto passa, e falta dinheiro mais adiante', texto: `${comMaiuscula(no(depois.dia))}, vão faltar ${emReais(-depois.saldoCentavos)}.` };
  const abaixo = baixo.centavos < o.minimoCentavos ? ` Fica abaixo dos ${emReais(o.minimoCentavos)} que você quer manter.` : '';
  return {
    tom: 'ok', titulo: o.simulando ? 'Assim, o caixa não fica negativo' : 'O caixa não fica negativo',
    texto: `O dia mais apertado ${o.simulando ? 'passa a ser' : 'é'} ${diaEscrito(baixo.dia)}, com ${emReais(baixo.centavos)}.${abaixo}`,
  };
}

// ─── A semana ─────────────────────────────────────────────────────────────────────────

export function topoDaSemana(s: SemanaDoCaixa, dias: readonly DiaPrevisto[], minimoCentavos: number): Faixa {
  const { dia, centavos } = s.menor;
  if (s.situacao === 'falta') {
    const volta = dias.find((d) => d.dia > dia && d.saldoCentavos >= 0);
    return { tom: 'critico', titulo: `Faltam ${emReais(-centavos)} ${no(dia)}`, texto: volta ? `O saldo volta a ficar positivo ${no(volta.dia)}.` : 'O saldo não volta a ficar positivo até o fim da conta.' };
  }
  if (s.situacao === 'aperta') return { tom: 'atencao', titulo: `Sobra pouco ${no(dia)}`, texto: `${emReais(centavos)}, abaixo dos ${emReais(minimoCentavos)} que você quer manter.` };
  return { tom: 'ok', titulo: 'Com folga', texto: `O dia mais baixo é ${diaEscrito(dia)}, com ${emReais(centavos)}.` };
}
/** De onde saiu o que sai na semana, em valor. O que já foi pago e o banco ainda não mostra vem à parte. */
export function deOndeVem(saem: readonly SaidaPrevista[]): { titulo: string; centavos: number }[] {
  const partes = DE_ONDE.map((d) => ({ titulo: ROTULO_DE_ONDE[d], centavos: soma(saem.filter((s) => s.deOnde === d && !s.paga)) }));
  return [...partes, { titulo: 'Já pagas, depois do dia do extrato', centavos: soma(saem.filter((s) => s.paga)) }].filter((x) => x.centavos > 0);
}

// ─── O que resolve ─────────────────────────────────────────────────────────────────────

export const custoEscrito = (centavos: number | null): string => (centavos === null ? 'Falta a taxa da semana para dizer quanto custa' : centavos ? `Custa ${emReais(centavos)}` : 'Não custa nada');

export type TextosDaOpcao = {
  /** Na lista e no topo da gaveta. */
  nome: string;
  curto: string;
  /** No seletor "E se…". */
  noSeletor: string;
  topo: Faixa;
  oQueMuda: { titulo: string; valor: string; detalhe: string | null }[];
  comoFaz: string[];
  /** O passo a passo de quem faz fora do Regem. */
  passos: { titulo: string; texto: string }[];
  /** O texto pronto para o fornecedor. */
  recado: string | null;
};

/** A saída mais barata que resolve, para a mensagem do aviso. Nula: o "E se…" está olhando outro aperto, e o que resolve ele não resolve este. */
export function fraseDaSaida(r: OQueResolve | null, dia: string): string | null {
  if (!r || r.baixo.dia !== dia) return null;
  const o = r.opcoes.find((x) => x.resolve);
  if (!o)
    return r.opcoes.some((x) => x.chave !== 'limite') ? 'Nenhuma saída resolve o aperto inteiro. Na tela estão as que ajudam, e quanto ainda falta em cada uma.' : 'Mudar a data de uma conta não resolve desta vez.';
  const { nome, curto } = textosDaOpcao(o, r);
  const oQue = o.chave === 'juntas' ? `mudar duas datas: ${curto}` : `${nome[0].toLowerCase()}${nome.slice(1)}`;
  if (o.custoCentavos === null) return `O que resolve é ${oQue}. Falta a taxa da semana para dizer quanto custa.`;
  return `O mais barato é ${oQue}. ${custoEscrito(o.custoCentavos)}, e o caixa não fica mais negativo.`;
}

const daEntrega = (s: SaidaPrevista): boolean => s.entrega === s.dia;
/** "o Carnaval" ou "o aperto". */
const oAperto = (r: OQueResolve): string => (feriadoDoDia(r.baixo.dia) === 'Carnaval' ? 'o Carnaval' : 'o aperto');

export function textosDaOpcao(o: OpcaoDoEse, r: OQueResolve): TextosDaOpcao {
  const feriado = feriadoDoDia(r.baixo.dia);
  const maisCara = o.custoCentavos !== null && r.opcoes.every((x) => x === o || (x.custoCentavos !== null && x.custoCentavos < o.custoCentavos!));
  const topo = ((): Faixa => {
    if (o.chave === 'limite') return { tom: 'atencao', titulo: maisCara ? 'É a saída mais cara' : 'Só para comparar', texto: 'Fica aqui para comparar.' };
    if (o.resolve) return { tom: 'ok', titulo: 'Resolve', texto: `O caixa não fica mais negativo ${feriado === 'Carnaval' ? 'no Carnaval' : 'nesse aperto'}.` };
    if (o.pior.centavos >= 0) return { tom: 'atencao', titulo: 'Não basta', texto: 'Esse aperto passa, e abre outro mais adiante.' };
    return { tom: 'atencao', titulo: o.chave === 'juntas' ? 'Não basta' : 'Sozinho não basta', texto: `Ainda faltam ${emReais(-o.pior.centavos)} ${no(o.pior.dia)}.` };
  })();
  const comum = {
    topo,
    oQueMuda: [
      { titulo: 'O pior dia hoje', valor: `${comMaiuscula(diaEscrito(r.baixo.dia))}, com ${comSinal(r.baixo.centavos)}`, detalhe: null },
      { titulo: 'O pior dia assim', valor: o.chave === 'limite' ? 'O mesmo, coberto pelo banco' : `${comMaiuscula(diaEscrito(o.pior.dia))}, com ${comSinal(o.pior.centavos)}`, detalhe: null },
      { titulo: 'Custa', valor: o.custoCentavos === null ? 'Falta a taxa da semana' : o.custoCentavos ? emReais(o.custoCentavos) : 'Nada', detalhe: o.custoCentavos ? 'Pela taxa do meio, sem contar tarifa e imposto' : null },
    ],
    passos: [], recado: null,
  };
  const [m] = o.mudancas;
  switch (o.chave) {
    case 'compra-1':
    case 'compra-2': {
      const nome = deFora(m.alvo.nome, 40);
      const naEntrega = daEntrega(m.alvo);
      const volta = passarAoBanco(m.alvo.dia);
      const cinzas = Array.from({ length: 7 }, (_, i) => somarDias(m.alvo.dia, i + 1)).find((d) => d < m.para && ehCinzas(d));
      return {
        ...comum, nome: `Pagar ${nome} ${naSemana(m.para)}`, noSeletor: `${nome} ${naSemana(m.para)}`, curto: `Peça ${naEntrega ? 'a entrega' : 'o vencimento'} para ${diaEscrito(m.para)}`,
        comoFaz: [
          naEntrega
            ? `O fornecedor entrega ${naSemana(m.para)} em vez ${daSemana(m.alvo.dia)}.${volta > m.alvo.dia && volta < m.para ? ` O cartão já caiu ${naSemana(volta)}, e o pagamento sai com sobra.` : ''}`
            : `O fornecedor passa o vencimento de ${diaEscrito(m.alvo.dia)} para ${diaEscrito(m.para)}. A entrega fica como está.`,
          ...(naEntrega ? ['Confira antes se o que tem na loja dá até lá, e peça a entrega para antes de abrir.'] : []),
          ...(cinzas ? [`Por que não ${naSemana(cinzas)}: o banco só abre ao meio-dia, e o cartão pode cair à tarde.`] : []),
        ],
        recado: naEntrega
          ? `Bom dia. ${feriado === 'Carnaval' ? 'Na semana do Carnaval, dá' : 'Dá'} para entregar ${no(m.para)}, em vez ${daSemana(m.alvo.dia)}? O pedido é o mesmo, e o pagamento sai na entrega.`
          : `Bom dia. Dá para passar o vencimento de ${diaEscrito(m.alvo.dia)} para ${diaEscrito(m.para)}? O pedido é o mesmo.`,
      };
    }
    case 'retirada':
      return {
        ...comum, nome: 'Tirar metade da retirada depois', noSeletor: 'Metade da retirada depois', curto: `${emReais(m.centavos)} ficam para ${diaEscrito(m.para)}`,
        comoFaz: [`Os sócios tiram metade ${no(m.alvo.dia)} e o resto ${no(m.para)}.`],
      };
    case 'juntas':
      return { ...comum, nome: 'As duas coisas', noSeletor: 'As duas coisas', curto: comMaiuscula(nomes(o.mudancas.map((x) => `${deFora(x.alvo.nome, 40)} ${no(x.para)}`))), comoFaz: ['As duas mudanças de dia, uma com a outra.'] };
    case 'cartao': {
      const a = o.antecipa!;
      const voltas = [...a.volta.keys()].sort();
      const cairiam = voltas.length > 1 ? `entre ${diaEscrito(voltas[0])} e ${diaEscrito(voltas[voltas.length - 1])}` : no(voltas[0]);
      return {
        ...comum, nome: `Antecipar ${emReais(a.centavos)} do cartão`, noSeletor: 'Antecipar o cartão', curto: `${comMaiuscula(no(a.dia))}, só para passar ${oAperto(r)}`,
        comoFaz: [`Você pede no aplicativo da maquininha, ${no(a.dia)}. São vendas no cartão já feitas, que cairiam ${cairiam}. O Regem não antecipa nada.`],
        passos: [
          { titulo: 'Abra o aplicativo da maquininha', texto: `${comMaiuscula(no(a.dia))}, antes das 16:00` },
          { titulo: 'Escolha antecipar um valor', texto: `Ponha ${emReais(a.centavos)}, e não "tudo"` },
          { titulo: 'Confira o que cobram', texto: o.custoCentavos === null ? 'Falta a taxa da semana para dizer quanto seria pela média' : `Pela média, seriam ${emReais(o.custoCentavos)}` },
          { titulo: 'Não aceite deixar ligado', texto: 'Ligado, ele antecipa todo dia, sem perguntar' },
        ],
      };
    }
    case 'limite':
      return {
        ...comum, nome: 'Usar o cheque especial', noSeletor: 'Usar o cheque especial', curto: 'O que falta sai do limite do banco',
        comoFaz: [`O juro conta por dia no vermelho${maisCara ? ', e é o mais caro da lista' : ''}. Se o limite não bastar, o pagamento não sai, e a compra não chega.`],
      };
  }
}
