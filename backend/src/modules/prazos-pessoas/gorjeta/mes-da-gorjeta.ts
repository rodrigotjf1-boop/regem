// O MÊS DA GORJETA NUMA LOJA, sem banco: quem entra na divisão, quem fica de fora e por quê, o que falta para fechar, a conta, e o que mudou
// depois de fechado. Ninguém some calado: quem teve turno ou batida no mês está na divisão, ou na lista de quem ficou de fora com o motivo. E
// hora que falta nunca vale zero: enquanto falta a de alguém, a parte de ninguém é calculada, porque a de um muda a de todos.
import { VINCULOS_DE_EMPREGADO } from '../../colaborador/vinculo';
import { EM_PONTO } from '../../pacote-contador/pacote.folha';
import type { OndeFica } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { horasEscritas } from '../../mister/mister-ponto-do-mes';
import { comMaiuscula, emReais, mesEscrito, nomes, ONDE, plural, primeiroNome } from '../textos';
import { contaDaGorjeta, naOrdemDoNome, type ContaDaGorjeta, type FormaDeDividir } from './conta-da-gorjeta';
import type { OrigemDaRegra, Teto } from './regras-da-gorjeta';

// ─── O que chega do banco ────────────────────────────────────────────────────────

export interface RegraDaLoja {
  forma: FormaDeDividir;
  origem: OrigemDaRegra;
  /** O que fica na loja para os encargos, em %. */
  retem: number;
}
export interface FuncaoNaGorjeta {
  entra: boolean;
  /** Nulo: a loja ainda não disse. */
  pontos: number | null;
}
/** O que o ponto e a Escala dizem do mês de uma pessoa. */
export interface NoPonto {
  /** Só a hora trabalhada: o dia abonado não entra. */
  minutos: number;
  /** Bateu o ponto em algum dia, ou a Escala diz que esteve presente. */
  trabalhou: boolean;
  /** Estava na escala e não bateu nenhuma vez no mês. */
  semBatida: boolean;
  /** "sem a saída em 14 e 21/12". */
  incompleto: string | null;
  /** O que a Secullum ainda não mandou: "o ponto de 14/12 ainda não chegou da Secullum". */
  naSecullum: string | null;
  /** Dias de escala sem batida, em quem bate o ponto. */
  faltas: number;
  abonados: number;
}
export interface PessoaDoMes {
  id: string;
  nome: string;
  funcaoId: string | null;
  funcao: string;
  /** A função é da gerência: nasce fora da divisão. */
  gerencia: boolean;
  /** O nível que vale: o do perfil de acesso, senão o da função. */
  nivel: string;
  vinculo: string;
  /** A loja em que a pessoa já teve a parte dela neste mês: mudou de loja no cadastro, e a parte é uma só. */
  jaEntrouEm: string | null;
  ponto: NoPonto;
}

// ─── Como o mês fica ──────────────────────────────────────────────────────────

export interface NaDivisao {
  id: string;
  nome: string;
  funcao: string;
  /** Nulos na divisão por igual, que não os usa. */
  pontos: number | null;
  minutos: number | null;
  /** O que a pessoa precisa saber da linha: "2 faltas no mês", "Na escala, sem batida no mês". */
  nota: string | null;
  /** Falta alguma coisa dela para a conta sair. */
  pendente: boolean;
  /** Nulo: a conta ainda não pode ser feita. */
  centavos: number | null;
}
export interface ForaDaDivisao {
  id: string;
  nome: string;
  funcao: string;
  porque: string;
  /** Alguém escolheu deixar de fora neste mês, porque faltava o ponto. */
  porEscolha: boolean;
  /** Quem tem o acesso de presidente: só ele vê. */
  soPresidente: boolean;
}
export type ChaveDaFalta = 'reter' | 'pontos' | 'funcao' | 'ponto' | 'sem_ponto' | 'ninguem';
export interface FaltaParaFechar {
  chave: ChaveDaFalta;
  titulo: string;
  texto: string;
  /** Onde se resolve, quando não é nesta tela. */
  onde: OndeFica | null;
  /** De quem é. */
  pessoaId: string | null;
  /** Sem o ponto dela, o presidente pode deixar a pessoa de fora só neste mês. */
  podeFicarFora: boolean;
}
export interface DivisaoDoMes {
  dentro: NaDivisao[];
  fora: ForaDaDivisao[];
  faltas: FaltaParaFechar[];
  /** Nula enquanto falta alguma coisa, ou quando não houve taxa no mês. */
  conta: ContaDaGorjeta | null;
}

/** A função que a loja ainda não mexeu: entra, menos a da gerência. */
export const deFabrica = (gerencia: boolean): FuncaoNaGorjeta => ({ entra: !gerencia, pontos: null });

const VINCULO: Readonly<Record<string, string>> = { diarista: 'diarista', pj: 'prestador de serviço', autonomo: 'autônomo', mei: 'MEI' };
const mesDe = (mes: string): string => mesEscrito(`${mes}-01`);

type Lugar = { dentro: true; nota: string | null; falta: string | null } | { dentro: false; porque: string; porEscolha?: boolean; soPresidente?: boolean };

/** Onde cada um fica, pela regra da loja e pelo que o mês dele diz. */
function lugarDe(p: PessoaDoMes, f: FuncaoNaGorjeta, forma: FormaDeDividir, deFora: ReadonlySet<string>): Lugar {
  if (p.nivel === 'presidente') return { dentro: false, porque: 'Quem tem o acesso de presidente não entra', soPresidente: true };
  if (!(VINCULOS_DE_EMPREGADO as readonly string[]).includes(p.vinculo)) return { dentro: false, porque: `No cadastro é ${VINCULO[p.vinculo] ?? p.vinculo}, e não empregado` };
  if (p.jaEntrouEm) return { dentro: false, porque: `Já entrou neste mês pela outra loja, ${p.jaEntrouEm}` };
  if (!f.entra) return { dentro: false, porque: `A função ${p.funcao} não entra` };
  const { ponto } = p;
  const semSaber = ponto.naSecullum ?? (ponto.semBatida ? 'sem nenhuma batida no mês' : ponto.incompleto);
  const escolhida = (porque: string): Lugar => ({ dentro: false, porque: `Ficou de fora neste mês: ${porque}`, porEscolha: true });
  const semDia = (): Lugar => ({ dentro: false, porque: ponto.abonados ? 'Só dias abonados no mês' : 'Nenhum dia trabalhado no mês' });

  if (forma === 'horas') {
    if (semSaber) return deFora.has(p.id) ? escolhida(semSaber) : { dentro: true, nota: null, falta: semSaber };
    if (ponto.minutos <= 0) return semDia();
    return { dentro: true, nota: ponto.faltas ? `${plural(ponto.faltas, 'falta', 'faltas')} no mês` : null, falta: null };
  }
  // Por igual, a hora não entra na conta: basta saber que a pessoa trabalhou. Quem está na escala e não bate o ponto entra pela escala.
  if (ponto.trabalhou) return { dentro: true, nota: null, falta: null };
  if (ponto.naSecullum) return deFora.has(p.id) ? escolhida(ponto.naSecullum) : { dentro: true, nota: null, falta: ponto.naSecullum };
  if (ponto.semBatida) return deFora.has(p.id) ? escolhida('sem nenhuma batida no mês') : { dentro: true, nota: 'Na escala, sem batida no mês', falta: null };
  return semDia();
}

export function dividirOMes(o: {
  mes: string;
  regra: RegraDaLoja;
  teto: Teto;
  /** Pelo id da função. A que não está aqui vale como de fábrica. */
  funcoes: ReadonlyMap<string, FuncaoNaGorjeta>;
  pessoas: readonly PessoaDoMes[];
  /** A taxa de serviço do mês, em centavos. */
  total: number;
  /** Quem o presidente deixou de fora, por falta do ponto. */
  deFora: ReadonlySet<string>;
  /** Não há a hora de ninguém da loja: o porquê, dito uma vez só. Nulo: há a de alguém. */
  semPonto: string | null;
}): DivisaoDoMes {
  const { forma, retem } = o.regra;
  const porHoras = forma === 'horas';
  const dentro: NaDivisao[] = [];
  const fora: ForaDaDivisao[] = [];
  const faltas: FaltaParaFechar[] = [];
  const semPontos = new Map<string, string>();
  const falta = (chave: ChaveDaFalta, titulo: string, texto: string, onde: OndeFica | null = null, pessoaId: string | null = null, podeFicarFora = false): void => {
    faltas.push({ chave, titulo, texto, onde, pessoaId, podeFicarFora });
  };
  if (retem > o.teto.ate) falta('reter', 'O que fica na loja', `A sua regra diz ${retem}%. ${o.teto.porque ?? `A convenção deixa até ${o.teto.ate}%.`}`, o.teto.onde);

  for (const p of naOrdemDoNome(o.pessoas)) {
    const f = (p.funcaoId ? o.funcoes.get(p.funcaoId) : undefined) ?? deFabrica(p.gerencia);
    const { id, nome, funcao } = p;
    const lugar = lugarDe(p, f, forma, o.deFora);
    if (!lugar.dentro) {
      fora.push({ id, nome, funcao, porque: lugar.porque, porEscolha: lugar.porEscolha === true, soPresidente: lugar.soPresidente === true });
      continue;
    }
    const semFuncao = porHoras && !p.funcaoId;
    if (semFuncao) falta('funcao', `A função de ${primeiroNome(nome)}`, `${nome} está sem função no cadastro, e os pontos são da função.`, ONDE.colaboradores, id);
    else if (porHoras && f.pontos === null) semPontos.set(p.funcaoId!, funcao);
    if (lugar.falta && !(porHoras && o.semPonto))
      falta('ponto', `As horas de ${primeiroNome(nome)}`, `${comMaiuscula(lugar.falta)}. Corrija antes de fechar, ou deixe ${primeiroNome(nome)} de fora neste mês.`, EM_PONTO, id, true);
    dentro.push({
      id, nome, funcao, pontos: porHoras ? f.pontos : null, minutos: porHoras ? p.ponto.minutos : null, nota: lugar.nota ?? (lugar.falta && comMaiuscula(lugar.falta)),
      pendente: lugar.falta !== null || semFuncao || (porHoras && f.pontos === null), centavos: null,
    });
  }

  if (porHoras && o.semPonto && dentro.length) falta('sem_ponto', 'As horas do mês', `${o.semPonto}. Sem as horas, não dá para dividir por elas.`, EM_PONTO);
  if (semPontos.size) falta('pontos', 'Os pontos de cada função', `Falta dizer os de ${nomes([...semPontos.values()].sort((a, b) => (a < b ? -1 : 1)), 6)}.`);
  if (!dentro.length) falta('ninguem', 'Quem entra na divisão', `Ninguém da loja entra na divisão de ${mesDe(o.mes)}. Confira o ponto, a escala e quais funções entram.`, EM_PONTO);

  const conta = faltas.length || o.total <= 0 ? null : contaDaGorjeta({ total: o.total, porcentoDaLoja: retem, forma, pessoas: dentro });
  conta?.partes.forEach((x, i) => { dentro[i].centavos = x.centavos; });
  return { dentro, fora, faltas, conta };
}

// ─── O que mudou depois de fechar ─────────────────────────────────────────────────────

/** O mês como foi fechado: não muda mais. */
export interface NoRetrato {
  total: number;
  forma: FormaDeDividir;
  dentro: Pick<NaDivisao, 'id' | 'nome' | 'minutos'>[];
  fora: Pick<ForaDaDivisao, 'id' | 'nome'>[];
}
export interface Mudanca {
  texto: string;
  /** Traz um valor em reais: só para quem vê valores. */
  comValor: boolean;
}

/** O mês fechado não se mexe: a venda e o ponto corrigidos depois viram aviso, e quem decide reabrir é o presidente. */
export function oQueMudou(mes: string, r: NoRetrato, agora: { total: number; divisao: Pick<DivisaoDoMes, 'dentro' | 'fora'> }): Mudanca[] {
  const mudou: Mudanca[] = [];
  if (agora.total !== r.total)
    mudou.push({ comValor: true, texto: `A taxa de serviço de ${mesDe(mes)} agora soma ${emReais(agora.total)}. No fechamento, eram ${emReais(r.total)}.` });
  const hoje = new Map(agora.divisao.dentro.map((p) => [p.id, p]));
  const antes = new Map(r.dentro.map((p) => [p.id, p]));
  for (const p of r.dentro) {
    const x = hoje.get(p.id);
    if (!x) mudou.push({ comValor: false, texto: `${p.nome} entrou na divisão, e hoje não entraria.` });
    else if (r.forma === 'horas' && x.minutos !== p.minutos)
      mudou.push({ comValor: false, texto: `${p.nome}: ${horasEscritas(x.minutos ?? 0)} no ponto de hoje. No fechamento, eram ${horasEscritas(p.minutos ?? 0)}.` });
  }
  for (const p of agora.divisao.dentro) if (!antes.has(p.id)) mudou.push({ comValor: false, texto: `${p.nome} não entrou na divisão, e hoje entraria.` });
  return mudou;
}
