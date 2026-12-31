import { somarDias } from '../../common/data';
import { diaBr, diaComSemana, emReais, mesEscrito, noDia, plural } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { passarAoBanco } from '../perfil-cliente/calendario-regra';
import { diasEntre } from '../vencimento-regras/vencimento-regras';
import { contaDaExclusividade, type SeguroContraALoja } from './contas-do-contrato';
import type { Reajuste } from './contratos.banco';
import { momentoDoAluguel, proximaData, situacaoDoContrato, SITUACOES, type ProximaData, type SituacaoDoContrato } from './contratos.regras';
import { daLoja, type Contrato } from './data-que-vale';

// AS PALAVRAS dos contratos que dependem de um dia, de um valor ou de uma lista (protótipo `mockups/regem-caixa-e-contratos.html`). A tela, o aviso
// e o Mister mostram o que sai daqui; ninguém monta a frase de novo (V74). Funções puras.

export { comMaiuscula, diaBr, diaComSemana, emReais, mesEscrito, noDia, plural } from '../fiscal-conferencia/fiscal-conferencia.textos';

export type Tom = 'crit' | 'ouro' | 'warn' | 'info' | 'ok';
export interface Faixa {
  tom: Tom;
  frase: string;
  detalhe: string;
}

/** "há 90 dias", "hoje", "amanhã", "em 17 dias". */
export function falta(dia: string, hoje: string): string {
  const n = diasEntre(hoje, dia);
  return n < 0 ? `há ${plural(-n, 'dia', 'dias')}` : n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`;
}
/** "6,26%", dos centésimos. O índice que fechou negativo sai com o sinal. */
export const emPorcento = (centesimos: number): string =>
  `${(centesimos / 100).toLocaleString('pt-BR', { minimumFractionDigits: centesimos % 100 ? 2 : 0, maximumFractionDigits: 2 })}%`;
/** "3 pontos", "2,5 pontos". */
export const emPontos = (centesimos: number): string => `${(centesimos / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${centesimos === 100 ? 'ponto' : 'pontos'}`;
/** "janeiro" neste ano; "janeiro de 2026" nos outros. */
export const mesNaFrase = (mes: string, hoje: string): string => (mes.slice(0, 4) === hoje.slice(0, 4) ? mesEscrito(mes) : `${mesEscrito(mes)} de ${mes.slice(0, 4)}`);

/** O dia que vem depois de uma palavra só ("Acaba na segunda, 15/02"; "Venceu em 31/10/2026"). */
const depoisDaPalavra = (dia: string, hoje: string): string => (dia.slice(0, 4) === hoje.slice(0, 4) ? noDia(dia, hoje) : `em ${diaBr(dia)}`);
/** O dia que vem depois de "até" ("Responder até sexta, 05/02"; "Renovar até 22/06/2028"). */
const depoisDeAte = (dia: string, hoje: string): string => (dia.slice(0, 4) === hoje.slice(0, 4) ? diaComSemana(dia, hoje) : diaBr(dia));

const O_QUE_FALTA: Readonly<Record<NonNullable<ProximaData['falta']>, string>> = {
  data: 'Falta a data',
  conferir: 'Falta conferir a data',
  certificado: 'Falta o certificado',
};
/** A coluna "A próxima data" da lista: "Acaba na segunda, 15/02". */
export function quando(p: ProximaData, hoje: string): string {
  if (p.falta) return O_QUE_FALTA[p.falta];
  if (!p.dia) return 'Sem data para acabar';
  return `${p.oque} ${/(?:até|era)$/.test(p.oque) ? depoisDeAte(p.dia, hoje) : depoisDaPalavra(p.dia, hoje)}`;
}

// ─── "O que pede você" ─────────────────────────────────────────────────────────────────

/** O que a lista precisa saber além do contrato: a conta do seguro, o boleto conferido e as quedas do mês. */
export interface DeFora {
  seguro?: SeguroContraALoja | null;
  reajuste?: Reajuste | null;
  /** O boleto deste mês traz o reajuste, e ninguém conferiu ainda. */
  conferirBoleto?: boolean;
  /** Quantas vezes a internet caiu, e em que mês. */
  quedas?: { quantas: number; mes: string } | null;
  /** A última pasta que foi ao advogado, e se ele já abriu. O pedido não se cala por causa dela. */
  pasta?: { dia: string; abriu: boolean } | null;
  /** O último recado de cada tipo que já foi. */
  mandados?: readonly RecadoQueFoi[];
}
export interface RecadoQueFoi {
  qual: string;
  /** De que mês, de que fim de contrato ou de quantas quedas ele fala. */
  sobre: string;
  /** O dia em que foi e o dia em que responderam, no relógio da loja. */
  dia: string;
  respondeu: string | null;
  /** Responderam pelo WhatsApp da loja, e ninguém disse que viu. */
  porMensagem: boolean;
}
export interface Pedido {
  contratoId: string;
  titulo: string;
  detalhe: string;
}

/** O que veio a mais no boleto conferido. Só fala do que ainda dá para pedir: o boleto deste mês ou do mês passado. */
export function veioAMais(r: Reajuste | null | undefined, hoje: string): number {
  if (!r || diasEntre(r.mes, hoje) > 62) return 0;
  return Math.max(0, r.veioCentavos - r.certoCentavos);
}

/** O terceiro dia útil depois deste: até lá, quem mandou o recado espera a resposta. */
export function lembrarEm(dia: string): string {
  let d = dia;
  for (let i = 0; i < 3; i++) d = passarAoBanco(somarDias(d, 1));
  return d;
}
const noDiaOuHoje = (dia: string, hoje: string): string => (dia === hoje ? 'hoje' : noDia(dia, hoje));
/** ". A pasta foi na segunda, 25/01, e o advogado ainda não abriu". */
const aPasta = (p: DeFora['pasta'], hoje: string): string => (p ? `. A pasta foi ${noDiaOuHoje(p.dia, hoje)}, e o advogado ${p.abriu ? 'já abriu' : 'ainda não abriu'}` : '');
/** O pedido que se resolve com um recado: mandado, ele se cala por três dias úteis; sem resposta, volta como cobrança. */
function comORecado(p: Pedido, m: RecadoQueFoi | undefined, hoje: string, acabaNaResposta: boolean): Pedido | null {
  if (!m) return p;
  if (!m.respondeu) return hoje < lembrarEm(m.dia) ? null : { ...p, detalhe: `Mandado ${noDia(m.dia, hoje)}, sem resposta. Cobre` };
  if (hoje >= lembrarEm(m.respondeu)) return acabaNaResposta ? null : p;
  return m.porMensagem ? { ...p, detalhe: `Responderam ${noDiaOuHoje(m.respondeu, hoje)}. Veja o que disseram` } : null;
}

/** O que este contrato pede de quem está olhando, em uma linha. Nulo: nada. */
export function oQuePede(c: Contrato, presidente: boolean, d: DeFora): Pedido | null {
  const s = situacaoDoContrato(c, c.hoje);
  const p = proximaData(c, c.hoje);
  const pede = (titulo: string, detalhe: string): Pedido => ({ contratoId: c.id, titulo, detalhe });
  /** `sobre` nulo: vale o último recado deste tipo, fale de que mês falar. */
  const foi = (qual: string, sobre: string | null) => d.mandados?.find((m) => m.qual === qual && (sobre === null || m.sobre === sobre));
  if (!presidente) {
    if (c.tipo === 'servico' && c.ramo === 'internet' && d.quedas?.quantas)
      return comORecado(pede('Pedir o desconto das quedas da internet', `${d.quedas.quantas === 1 ? 'Foi 1' : `Foram ${d.quedas.quantas}`} em ${mesNaFrase(d.quedas.mes, c.hoje)}. Cada uma pode virar desconto`), foi('quedas', `${d.quedas.mes.slice(0, 7)}:${d.quedas.quantas}`), c.hoje, true);
    if (c.tipo === 'emprestado') return pede(`Cuidar do que é emprestado: ${c.nome}`, 'Se estragar por descuido, a loja paga');
    return s === 'agora' ? pede(c.nome, `${quando(p, c.hoje)}. Avise o presidente`) : null;
  }
  if (p.falta === 'certificado') return comORecado(pede('Pedir o certificado da segurança', 'Só empresa autorizada pode ficar na porta'), foi('certificado', null), c.hoje, false);
  if (p.falta) return pede(`${p.falta === 'conferir' ? 'Conferir a data' : 'Pôr a data'}: ${c.nome}`, 'Sem ela, eu não aviso antes de vencer');
  if (c.tipo === 'aluguel') {
    const m = momentoDoAluguel(c.acabaEm!, c.hoje);
    if (m === 'vencido') return pede(`Pedir o contrato novo ${c.lojaId ? daLoja(c.loja) : 'do aluguel'}`, `Venceu em ${diaBr(c.acabaEm!)}${aPasta(d.pasta, c.hoje)}`);
    if (veioAMais(d.reajuste, c.hoje))
      return comORecado(
        pede(`Escrever sobre o boleto do ${c.nome.charAt(0).toLowerCase()}${c.nome.slice(1)}`, `Veio ${emReais(veioAMais(d.reajuste, c.hoje))} a mais por mês`),
        foi('boleto', d.reajuste!.mes.slice(0, 7)), c.hoje, true,
      );
    if (d.conferirBoleto) return pede(`Conferir o boleto de ${mesEscrito(c.hoje)}: ${c.nome}`, `É o mês do reajuste${c.indice ? ` pelo ${c.indice}` : ''}`);
    if (s === 'agora') return pede(m === 'fechada' ? `Combinar o contrato novo: ${c.nome}` : `Falar com o advogado sobre a renovação: ${c.nome}`, `${quando(p, c.hoje)}${aPasta(d.pasta, c.hoje)}`);
    return null;
  }
  if (c.tipo === 'proposta') {
    const conta = c.dados.conta;
    const perde = conta ? contaDaExclusividade({ ...conta, menosComissaoCentesimos: c.dados.menosComissaoCentesimos ?? 0 }).diferencaCentavos < 0 : false;
    const prazo = p.dia! < c.hoje ? 'O prazo já passou' : `Até ${diaComSemana(p.dia!, c.hoje)}`;
    return pede(`Responder à proposta: ${c.nome}`, `${prazo}${perde ? '. A conta não fecha a seu favor' : ''}`);
  }
  if (c.dados.lembrarEm && c.dados.lembrarEm <= c.hoje) return pede(`Renovar: ${c.nome}`, `${quando(p, c.hoje)}. Você pediu para lembrar`);
  if (s !== 'agora') return null;
  if (c.tipo === 'seguro')
    return comORecado(
      pede(`Falar com o corretor: ${c.nome}`, `${quando(p, c.hoje)}${(d.seguro?.acimaCentavos ?? 0) > 0 ? '. A loja tem mais do que ele cobre' : ''}`),
      foi('perguntas', c.acabaEm), c.hoje, false,
    );
  if (c.tipo === 'marca') return pede(`Renovar: ${c.nome}`, quando(p, c.hoje));
  return pede(c.nome, quando(p, c.hoje));
}

// ─── A faixa do alto ───────────────────────────────────────────────────────────────────

const TOM_DA_SITUACAO: Record<SituacaoDoContrato, Tom> = { agora: 'crit', ler: 'ouro', papel: 'warn', perto: 'info', dia: 'ok' };
export const tomDe = (s: SituacaoDoContrato): Tom => TOM_DA_SITUACAO[s];

const umDetalhe = (c: Contrato): string => {
  switch (c.tipo) {
    case 'aluguel':
      return 'Você combina o contrato novo; eu monto a pasta.';
    case 'seguro':
      return 'O seguro contra incêndio dos bens da empresa é obrigatório. Quem diz o que está coberto é o corretor.';
    case 'marca':
      return 'Passado o prazo, outra pessoa pode pedir o nome.';
    case 'proposta':
      return 'Leia antes de assinar. Quem responde é você.';
    default:
      return c.ramo === 'internet' ? 'Depois disso, trocar não tem multa.' : 'Veja se vale renovar.';
  }
};
/** A frase do alto da tela: o contrato que mais aperta. `L` já vem na ordem da lista. */
export function faixaDosContratos(L: readonly Contrato[], presidente: boolean): Faixa | null {
  const [c] = L;
  if (!c) return null;
  const s = situacaoDoContrato(c, c.hoje);
  const p = proximaData(c, c.hoje);
  if (presidente && c.tipo === 'aluguel' && p.dia && momentoDoAluguel(c.acabaEm!, c.hoje) === 'vencido')
    return {
      tom: 'crit',
      frase: `${c.lojaId ? `O aluguel ${daLoja(c.loja)}` : c.nome} está sem contrato ${falta(c.acabaEm!, c.hoje)}`,
      detalhe: 'O dono do imóvel pode pedir a saída em 30 dias. Você combina o contrato novo; eu monto a pasta.',
    };
  if (p.falta) {
    const n = L.filter((x) => proximaData(x, x.hoje).falta).length;
    return { tom: 'warn', frase: n === 1 ? `${c.nome}: ${quando(p, c.hoje).toLowerCase()}` : `Falta um papel ou uma data em ${n} contratos`, detalhe: 'Enquanto faltar, eu não consigo avisar antes de vencer.' };
  }
  // A primeira com data que ainda não chegou: "A fidelidade da internet acaba em 36 dias".
  const proxima = L.find((x) => (proximaData(x, x.hoje).dia ?? '') >= x.hoje) ?? c;
  const q = proximaData(proxima, proxima.hoje);
  if (s === 'dia' || !q.dia) return { tom: 'ok', frase: 'Nenhum contrato pede nada agora', detalhe: q.dia ? `A próxima data: ${proxima.nome}, ${falta(q.dia, proxima.hoje)}.` : 'Eu aviso quando uma data chegar perto.' };
  return { tom: tomDe(situacaoDoContrato(proxima, proxima.hoje)), frase: `${proxima.nome}: ${q.oque.charAt(0).toLowerCase()}${q.oque.slice(1)} ${falta(q.dia, proxima.hoje)}`, detalhe: umDetalhe(proxima) };
}

/** Quantos contratos em cada situação, na ordem da tela. */
export const contarSituacoes = (L: readonly Contrato[]): Record<SituacaoDoContrato, number> =>
  Object.fromEntries(SITUACOES.map((s) => [s, L.filter((c) => situacaoDoContrato(c, c.hoje) === s).length])) as Record<SituacaoDoContrato, number>;
