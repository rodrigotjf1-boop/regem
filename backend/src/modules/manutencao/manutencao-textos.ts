import { minuscula } from '../cozinha/cozinha-contas';
import { comPonto, diaDito, diaInteiro, plural } from '../cozinha/cozinha-textos';
import {
  AVISO_DA_GARANTIA_DIAS,
  type DadoDaFicha,
  type EstadoDoServico,
  type Garantia,
  LIMITE_DO_AR_BTU,
  type MotivoSemData,
  type Prazo,
  type SituacaoDoAparelho,
  type SituacaoDoServico,
  type SomaDoAr,
  somarPrazo,
  vezesPorAno,
} from './manutencao-contas';

// OS TEXTOS DA MANUTENÇÃO PREVENTIVA, num lugar só: a tela, Tarefas e o aviso do Mister dizem a mesma coisa.
//
// O QUE NENHUM TEXTO DAQUI DIZ (`manutencao-textos.spec.ts` varre o servidor e as telas da área): que contrata, aprova ou escolhe
// orçamento; que mexe em regulagem ou desliga aparelho; que o duto está limpo ou que não há vazamento; que é para trocar o aparelho; nem
// que se economiza luz desligando a geladeira. Uma referência é sempre dita como referência, nunca como lei.

export type Tom = 'crit' | 'warn' | 'ok' | 'ouro' | 'info';

export const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** "a, b e c". */
export const juntar = (l: readonly string[]): string => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
/** 36000 → "36.000". */
export const milhar = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
/** 3.2 → "3,2 litros"; 1 → "1 litro". */
export const litros = (n: number): string => `${String(Math.round(n * 100) / 100).replace('.', ',')} ${n === 1 ? 'litro' : 'litros'}`;
export const btuDito = (n: number): string => `${milhar(n)} BTU/h`;
/** 45000 → "R$ 450,00" (o espaço não quebra a linha). */
export const reais = (centavos: number): string => `R$\u00a0${milhar(Math.floor(centavos / 100))},${String(centavos % 100).padStart(2, '0')}`;

// ───────────────────────────────────────────── as situações ─────────────────────────────────────────────

export const DO_SERVICO: Record<SituacaoDoServico, { nome: string; filtro: string; tom: Tom }> = {
  atrasada: { nome: 'Atrasada', filtro: 'Atrasadas', tom: 'crit' },
  hora: { nome: 'Chegou a hora', filtro: 'Chegou a hora', tom: 'warn' },
  dia: { nome: 'Em dia', filtro: 'Em dia', tom: 'ok' },
  sem: { nome: 'Sem data', filtro: 'Sem data', tom: 'info' },
};

export const DO_APARELHO: Record<SituacaoDoAparelho, { nome: string; tom: Tom }> = {
  parado: { nome: 'Parado', tom: 'crit' },
  garantia: { nome: 'Garantia no fim', tom: 'ouro' },
  dados: { nome: 'Faltam dados', tom: 'info' },
  bom: { nome: 'Sem novidade', tom: 'ok' },
};

// ───────────────────────────────────────────── o prazo e a data ─────────────────────────────────────────────

/** "A cada 90 dias", "Todo mês", "Todo ano", "A cada 6 meses". */
export function prazoDito(p: Prazo): string {
  if (p.u === 'dia') return p.n === 1 ? 'Todo dia' : `A cada ${p.n} dias`;
  if (p.n === 1) return 'Todo mês';
  if (p.n === 12) return 'Todo ano';
  return p.n % 12 === 0 ? `A cada ${p.n / 12} anos` : `A cada ${p.n} meses`;
}
/** De quanto em quanto tempo, na lista e na gaveta. */
export const cadaDito = (s: { prazo: Prazo | null; quandoEncher: boolean }): string => (s.quandoEncher ? 'Quando encher' : s.prazo ? prazoDito(s.prazo) : 'Sem prazo');

/** "há 6 dias", "é hoje", "é amanhã", "faltam 5 dias". */
export const faltaDita = (faltam: number): string =>
  faltam < 0 ? `há ${plural(-faltam, 'dia', 'dias')}` : faltam === 0 ? 'é hoje' : faltam === 1 ? 'é amanhã' : `faltam ${faltam} dias`;

/** A origem curta da lista: o que vem antes dos dois pontos. */
export const origemCurta = (texto: string): string => texto.split(':')[0];

/** Por que não há data, e o que resolve. */
export const PORQUE_SEM_DATA: Record<MotivoSemData, string> = {
  sem_prazo: 'Ninguém disse de quanto em quanto tempo. O manual diz?',
  sem_ultima: 'Ninguém informou a última vez. Não invento uma.',
  sem_quanto_cabe: 'Falta dizer quanto cabe no recipiente.',
  sem_quanto_tem: 'Falta dizer quanto tem guardado hoje.',
  sem_quanto_entra: 'Falta dizer quanto entra por dia. Com os produtos fritos marcados em Configurações › Cozinha e alimentos, eu conto pela venda.',
};

export interface Topo {
  tom: Tom;
  titulo: string;
  texto: string;
}

/** O alto da gaveta de um serviço. */
export function topoDoServico(e: EstadoDoServico, empresa: boolean, hoje: string): Topo {
  const tom = DO_SERVICO[e.situacao].tom;
  if (!e.proxima || e.faltam === null) return { tom, titulo: 'Sem data', texto: PORQUE_SEM_DATA[e.motivo ?? 'sem_prazo'] };
  const titulo = `${e.situacao === 'atrasada' ? 'Era em ' : 'Próxima: '}${diaDito(e.proxima, hoje)}`;
  return { tom, titulo, texto: `${maiuscula(faltaDita(e.faltam))}.${e.situacao === 'hora' && empresa ? ' A empresa leva dias para marcar.' : ''}` };
}

/** Quando chega a hora, na gaveta. Num prazo curto a folga encolhe (`folgaQueVale`), e o texto diz por quê. */
export function folgaDita(vale: number, escolhida: number, s: { empresa: boolean; quandoEncher: boolean }): string {
  const porque = vale < escolhida ? `, porque ${s.quandoEncher ? 'enche em poucos dias' : 'o prazo é curto'}` : '';
  if (!vale) return `No dia${porque}.`;
  const dias = plural(vale, 'dia', 'dias');
  return s.empresa ? `Com ${dias} de folga${porque}: a empresa leva dias para marcar.` : `${dias} antes${porque}: a equipe faz.`;
}

/** Embaixo da situação, na lista: "Faltam 5 dias. Empresa". */
export const detalheDoServico = (e: EstadoDoServico, empresa: boolean): string =>
  [e.faltam === null ? '' : `${maiuscula(faltaDita(e.faltam))}.`, empresa ? 'Empresa' : 'A equipe'].filter(Boolean).join(' ');

// ───────────────────────────────────────────── o aviso do Mister ─────────────────────────────────

export interface ManutencaoNoAviso {
  loja: string;
  nome: string;
  que: string;
  situacao: 'hora' | 'atrasada';
  proxima: string;
  hoje: string;
  empresa: boolean;
  quandoEncher: boolean;
  /** Como na lista: "A cada 90 dias". */
  cada: string;
  /** Como na lista: "Manual do fabricante", "Pela venda de fritura". A data nunca sai sem dizer de onde veio (MT-3). */
  origem: string;
}

/** O que sai quando chega a hora e quando atrasa. O título vem sem o ponto final, que é da mensagem. */
export function avisoDaManutencao(a: ManutencaoNoAviso): { titulo: string; detalhe: string } {
  const atrasada = a.situacao === 'atrasada';
  const noDia = a.proxima === a.hoje;
  const dia = diaDito(a.proxima, a.hoje);
  const data = a.quandoEncher
    ? `${a.origem}, ${atrasada ? `encheu em ${dia}` : noDia ? `enche hoje, ${dia}` : `enche em ${dia}`}.`
    : `${atrasada ? `Era em ${dia}` : `A data é ${noDia ? 'hoje, ' : ''}${dia}`}.`;
  return {
    titulo: `${a.loja} · ${atrasada ? 'manutenção atrasada' : 'chegou a hora da manutenção'}: ${a.que ? `${a.nome} (${minuscula(a.que)})` : a.nome}`,
    detalhe: [
      `${data} ${a.empresa ? 'A empresa leva dias para marcar.' : 'A equipe faz.'}`,
      ...(a.quandoEncher ? [] : [`Prazo: ${minuscula(a.cada)}. ${comPonto(a.origem)}`]),
      'Quando for feito, abra em Tarefas › Manutenção › Agenda e toque em "Já foi feito".',
    ].join('\n\n'),
  };
}

// ───────────────────────────────────────────── o prazo que não está dando (MT-4) ─────────────────────────────────────────────

/** `falha` = o que aconteceu ("entupiu", "quebrou"). */
export const textoQueNaoDa = (dias: readonly number[], falha: string): string =>
  `Nas duas últimas vezes, ${falha} antes da hora: ${juntar(dias.map((d) => `com ${d}`))} dias.`;

export interface PreviaDoPrazo {
  /** "Mudar para 60 dias?" */
  titulo: string;
  hoje: string;
  fica: string;
  /** Só para quem vê valores: o que se gasta a mais no ano, pelo preço da última. */
  aMais: { valor: string; pelo: string } | null;
  proxima: string;
}

const porAno = (p: Prazo, vez: readonly [string, string]): string => {
  const n = vezesPorAno(p);
  return n < 1 ? 'menos de uma vez por ano' : `${plural(n, vez[0], vez[1])} por ano`;
};

/** O que muda se a pessoa aceitar o prazo proposto. `ultimoValor`: em centavos, ou nulo para quem não vê valores. */
export function previaDoPrazo(p: { de: Prazo; para: Prazo; ultima: string | null; ultimoValor: number | null; vez: readonly [string, string]; hoje: string }): PreviaDoPrazo {
  const mais = vezesPorAno(p.para) - vezesPorAno(p.de);
  const proxima = p.ultima ? somarPrazo(p.ultima, p.para) : null;
  return {
    titulo: `Mudar para ${minuscula(prazoDito(p.para)).replace(/^a cada /, '')}?`,
    hoje: `${prazoDito(p.de)}, ${porAno(p.de, p.vez)}`,
    fica: `${prazoDito(p.para)}, ${porAno(p.para, p.vez)}`,
    aMais: p.ultimoValor && mais > 0 ? { valor: reais(mais * p.ultimoValor), pelo: `Pelo preço da última, ${reais(p.ultimoValor)}` } : null,
    proxima: !proxima ? 'Sem data: ninguém informou a última vez' : proxima < p.hoje ? `Já passou: seria em ${diaDito(proxima, p.hoje)}` : maiuscula(diaDito(proxima, p.hoje)),
  };
}

// ───────────────────────────────────────────── a ficha ─────────────────────────────────────────────

/** A coluna "Garantia". */
export function garantiaDita(g: Garantia): string {
  if (g.situacao === 'nao_tem') return 'Sem garantia';
  if (g.situacao === 'sem_meses') return 'Sem os meses de garantia';
  if (!g.ate) return 'Sem data';
  return g.situacao === 'acabou' ? `Acabou em ${diaInteiro(g.ate)}` : `Até ${diaInteiro(g.ate)}`;
}

/** O que falta, na linha da lista: uma coisa só, a primeira que resolve. */
export const FALTA_NA_FICHA: Record<DadoDaFicha, string> = {
  marca: 'Sem a foto da etiqueta',
  compra: 'Sem a data da compra',
  meses: 'Sem os meses de garantia',
  potencia: 'Sem a potência em BTU/h',
};

export interface AparelhoDito {
  situacao: SituacaoDoAparelho;
  garantia: Garantia;
  falta: readonly DadoDaFicha[];
  paradoDesde: string | null;
}

/** Embaixo da situação do aparelho; vazio quando não há o que dizer. */
export function detalheDoAparelho(a: AparelhoDito, hoje: string): string {
  if (a.situacao === 'parado' && a.paradoDesde) return `Desde ${diaDito(a.paradoDesde, hoje)}`;
  if (a.situacao === 'dados') return FALTA_NA_FICHA[a.falta[0]] ?? '';
  return a.situacao === 'garantia' && a.garantia.faltam !== null ? maiuscula(faltaDita(a.garantia.faltam)) : '';
}

/** O alto da gaveta do aparelho. */
export function topoDoAparelho(a: AparelhoDito, hoje: string): Topo {
  const tom = DO_APARELHO[a.situacao].tom;
  if (a.situacao === 'parado' && a.paradoDesde) return { tom, titulo: `Parado desde ${diaDito(a.paradoDesde, hoje)}`, texto: 'Quando voltar a funcionar, anote: o dia fica guardado.' };
  if (a.situacao === 'garantia' && a.garantia.ate)
    return { tom, titulo: `A garantia acaba em ${diaDito(a.garantia.ate, hoje)}`, texto: 'Se algo está estranho, peça a visita antes. Depois, o conserto é seu.' };
  if (a.situacao === 'dados')
    return {
      tom,
      titulo: 'Faltam dados',
      texto: a.falta[0] === 'marca' ? 'Uma foto da etiqueta resolve quase tudo.' : `${comPonto(FALTA_NA_FICHA[a.falta[0]])} Está na nota ou no manual.`,
    };
  return { tom, titulo: 'Sem novidade', texto: '' };
}

// ───────────────────────────────────────────── a soma do ar-condicionado (MT-12) ─────────────────────────────────────────────

const LIMITE_DITO = milhar(LIMITE_DO_AR_BTU);
export function somaDita(s: SomaDoAr): { tom: Tom; texto: string } {
  if (s.situacao === 'passa') return { tom: 'warn', texto: `Passa de ${LIMITE_DITO}` };
  if (s.situacao === 'falta') return { tom: 'info', texto: `Falta a potência de ${s.semPotencia.length === 1 ? 'um' : s.semPotencia.length}` };
  return { tom: 'ok', texto: s.situacao === 'no_limite' ? `Não passa de ${LIMITE_DITO}` : `Abaixo de ${LIMITE_DITO}` };
}
export const A_REGRA_DA_SOMA = `Acima de ${LIMITE_DITO} BTU/h, a portaria do Ministério da Saúde pede técnico responsável pelo plano. Não achei se vale somar aparelhos separados: confirme com o técnico.`;

export { AVISO_DA_GARANTIA_DIAS };
