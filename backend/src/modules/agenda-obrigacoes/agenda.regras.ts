import { normalizarNome } from '../contas-a-pagar/quem-recebe';
import { diasEntre } from '../../common/regras-escala';
import { diaBr, quandoVence } from '../contas-a-pagar/contas.regras';
import { comMaiuscula } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { diaEscrito, mesEscrito, mesSeguinte } from './datas-das-obrigacoes';
import { OBRIGACOES, TIPOS, type QuemFazAObrigacao, type Tipo } from './obrigacoes';

// AS REGRAS DA LISTA — a situação de cada obrigação, as contagens, os filtros, a ordem e "O que pede você". Funções puras: o serviço lê o
// banco, e a lista, a gaveta, a contagem e o aviso usam a MESMA função para dizer a situação.

// ─── A identidade ───────────────────────────────────────────────────────────────────────────────────────────────────

/** O imposto e a declaração são da empresa (o CNPJ inteiro); o salário, o 13º e a taxa, de cada loja. */
export const EMPRESA = 'empresa';
/** O nome da empresa, quando é a única da conta. */
export const EMPRESA_TODA = 'Empresa toda';
/** O `lugar` da obrigação de uma loja é o id dela; o da empresa, `empresa` ou, na segunda empresa do mesmo dono, a raiz do CNPJ. */
export type Identidade = { tipo: Tipo; competencia: string; lugar: string };

/** "das.2026-11.empresa": diz qual é a obrigação antes de haver qualquer linha gravada dela. */
export const idDaObrigacao = (o: Identidade): string => `${o.tipo}.${o.competencia}.${o.lugar}`;
/** O consignado não é uma linha: vai na guia do FGTS. */
export const TIPOS_DA_LISTA: readonly Tipo[] = TIPOS.filter((t) => t !== 'consignado');

// ─── O regime da empresa ──────────────────────────────────────────────────────────────────────────────────────────

/** A agenda só tem as datas do Simples. Com outro regime, ou sem nenhum, os impostos não aparecem, e a frase diz o porquê. */
export type Regime = { codigo: 'simples' | 'simples_sem_icms' | 'normal' | 'mei' | 'falta' | 'misturado'; cobre: boolean; frase: string; pede: string | null };
const AINDA_NAO = 'A agenda ainda não tem as datas deste regime: aqui aparecem a folha e a taxa da prefeitura, e os impostos você vê com o contador.';
const REGIMES: Record<Regime['codigo'], Omit<Regime, 'codigo'>> = {
  simples: { cobre: true, frase: 'Empresa no Simples Nacional', pede: null },
  simples_sem_icms: {
    cobre: true, frase: 'Empresa no Simples Nacional, com o ICMS fora do DAS',
    pede: 'O ICMS que a empresa paga fora do DAS ainda não está nesta agenda: veja a data com o contador.',
  },
  normal: { cobre: false, frase: 'Empresa fora do Simples Nacional', pede: AINDA_NAO },
  mei: { cobre: false, frase: 'Empresa MEI', pede: AINDA_NAO },
  falta: { cobre: false, frase: 'Falta o regime de imposto da empresa', pede: 'Diga o regime em Financeiro › Configuração, e os impostos aparecem aqui.' },
  misturado: {
    cobre: false, frase: 'As lojas desta empresa estão com regimes de imposto diferentes',
    pede: 'Acerte em Financeiro › Configuração: com dois regimes no mesmo CNPJ, não dá para dizer as datas.',
  },
};
/** Pelo regime (CRT) da configuração fiscal das lojas de um mesmo CNPJ: 1 Simples, 2 Simples acima do sublimite, 3 normal, 4 MEI. */
export function regimeDaEmpresa(crts: readonly (number | null)[]): Regime {
  const ditos = [...new Set(crts.filter((c): c is number => c !== null))];
  const codigo: Regime['codigo'] = !ditos.length ? 'falta'
    : ditos.every((c) => c === 1 || c === 2) ? (ditos.includes(2) ? 'simples_sem_icms' : 'simples')
      : ditos.length > 1 ? 'misturado' : ditos[0] === 4 ? 'mei' : 'normal';
  return { codigo, ...REGIMES[codigo] };
}

// ─── A situação ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Na ordem da lista. */
export const SITUACOES = ['atrasada', 'semguia', 'lancada', 'vencelogo', 'prevista', 'paga', 'confirmada', 'entregue', 'fechada'] as const;
export type Situacao = (typeof SITUACOES)[number];
export const ROTULO_DA_SITUACAO: Record<Situacao, string> = {
  atrasada: 'Atrasada', semguia: 'Guia não chegou', lancada: 'Guia chegou e lançada', vencelogo: 'Vence logo', prevista: 'Prevista',
  paga: 'Paga', confirmada: 'Confirmada no governo', entregue: 'Entregue pelo contador', fechada: 'Janela fechada',
};
/** A janela que fechou não tem filtro: ela só aparece no mês dela, em "Todas". */
export const FILTROS: readonly { situacao: Situacao | 'todas'; nome: string }[] = [
  { situacao: 'todas', nome: 'Todas' },
  { situacao: 'atrasada', nome: 'Atrasadas' },
  { situacao: 'semguia', nome: 'Guia não chegou' },
  { situacao: 'lancada', nome: 'Guia chegou e lançada' },
  { situacao: 'vencelogo', nome: 'Vencem logo' },
  { situacao: 'prevista', nome: 'Previstas' },
  { situacao: 'paga', nome: 'Pagas' },
  { situacao: 'confirmada', nome: 'Confirmadas no governo' },
  { situacao: 'entregue', nome: 'Entregues pelo contador' },
];

export const VENCE_LOGO_DIAS = 7;

export type Fatos = {
  vence: string;
  /** Até quando a guia deveria ter chegado. Nulo: não tem guia. */
  guiaAte: string | null;
  /** Há uma guia dela que pode valer: a de outra empresa ou de outro mês não conta. */
  guiaChegou: boolean;
  /** A guia é uma conta a pagar, e a conta está de pé. */
  lancada: boolean;
  paga: boolean;
  entregue: boolean;
  confirmada: boolean;
};

/** A situação, a mesma em todo lugar: na lista, na contagem, na gaveta e no aviso. */
export function situacaoDaObrigacao(tipo: Tipo, f: Fatos, hoje: string): Situacao {
  const { especie } = OBRIGACOES[tipo];
  if (especie === 'escolher') return f.vence < hoje ? 'fechada' : 'prevista';
  if (especie === 'declarar' && f.entregue) return 'entregue';
  if (especie === 'pagar' && f.confirmada) return 'confirmada';
  if (especie === 'pagar' && f.paga) return 'paga';
  const faltam = diasEntre(hoje, f.vence);
  if (faltam < 0) return 'atrasada';
  if (especie === 'pagar') {
    if (f.lancada) return 'lancada';
    if (f.guiaAte && f.guiaAte <= hoje && !f.guiaChegou) return 'semguia';
  }
  return faltam <= VENCE_LOGO_DIAS ? 'vencelogo' : 'prevista';
}
export const acabou = (s: Situacao): boolean => s === 'paga' || s === 'confirmada' || s === 'entregue' || s === 'fechada';

/**
 * A guia que chegou e ainda não é conta: falta o presidente lançar; ela não confere com a agenda; ou ele a lançou, e a conferência de quem
 * recebe a segurou em Contas a pagar.
 */
export type GuiaParada = 'para_lancar' | 'segurada' | 'nas_contas' | null;

/** O que espera o presidente. A declaração que vence logo é com o contador. */
export const pedeVoce = (tipo: Tipo, s: Situacao, parada: GuiaParada): boolean =>
  !acabou(s) && (parada !== null || s === 'atrasada' || s === 'semguia' || s === 'lancada' || (s === 'vencelogo' && OBRIGACOES[tipo].especie === 'pagar'));

// ─── A lista ────────────────────────────────────────────────────────────────────────────────────────────────────────

export type LinhaDaAgenda = Identidade & {
  id: string;
  lojaId: string | null;
  nome: string;
  sub: string;
  /** "Empresa toda", ou o nome da loja. */
  escopo: string;
  situacao: Situacao;
  parada: GuiaParada;
  /** A guia é uma conta de pé em Contas a pagar: a baixa se dá lá. */
  naConta: boolean;
  /** Quando vence a guia que está na mão, se for depois da data da agenda e ainda der tempo: a guia atualizada de uma obrigação que venceu. */
  guiaVence: string | null;
  abre: string | null;
  vence: string;
  ultimoDiaSeguro: string | null;
  pagaEm: string | null;
  entregueEm: string | null;
  quemFaz: QuemFazAObrigacao;
  /** Nulo: declaração e janela não têm valor; ou ainda não há de onde tirar; ou quem olha não vê valores. */
  valorCentavos: number | null;
  estimado: boolean;
  podeVirMaior: boolean;
};

export type Chip = { tipo: 'janela' | 'pode_vir_maior' | 'guia_para_lancar' | 'guia_segurada'; nome: string };
export function chipsDaObrigacao(l: LinhaDaAgenda): Chip[] {
  const chips: Chip[] = [];
  if (l.quemFaz === 'janela' && l.situacao !== 'fechada') chips.push({ tipo: 'janela', nome: 'Janela de escolha' });
  if (l.podeVirMaior && !acabou(l.situacao)) chips.push({ tipo: 'pode_vir_maior', nome: 'Pode vir maior' });
  if (l.parada && !acabou(l.situacao))
    chips.push(l.parada === 'para_lancar' ? { tipo: 'guia_para_lancar', nome: 'Guia para lançar' } : { tipo: 'guia_segurada', nome: 'Guia segurada' });
  return chips;
}

/** O que a pessoa pode fazer com ela agora. A gravação confere pela mesma função: o botão que não aparece também não funciona. */
export type Acao = 'enviar_guia' | 'informar_folha' | 'dar_baixa' | 'desfazer_baixa' | 'juntar_recibo' | 'desfazer_recibo' | 'perguntar' | 'ver_em_contas' | 'avisar_presidente';
export function acoesDaObrigacao(l: Pick<LinhaDaAgenda, 'tipo' | 'situacao' | 'parada' | 'naConta'>, presidente: boolean): Acao[] {
  // O gerente não muda nada aqui: do que vence logo ou está previsto na loja dele, ele pede que o presidente olhe.
  if (!presidente) return l.situacao === 'vencelogo' || l.situacao === 'prevista' ? ['avisar_presidente'] : [];
  const { especie, area, guia } = OBRIGACOES[l.tipo];
  const aberta = !acabou(l.situacao);
  const acoes: Acao[] = [];
  if (l.naConta || l.parada === 'nas_contas') acoes.push('ver_em_contas');
  else if (especie === 'pagar' && aberta) {
    if (guia) acoes.push('enviar_guia');
    if (area === 'folha') acoes.push('informar_folha');
    acoes.push('dar_baixa');
  } else if (l.situacao === 'paga') acoes.push('desfazer_baixa');
  if (especie === 'declarar') acoes.push(aberta ? 'juntar_recibo' : 'desfazer_recibo');
  if (aberta || l.situacao === 'fechada') acoes.push('perguntar');
  return acoes;
}

const texto = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** A situação primeiro, o vencimento depois; o id desempata (a ordem é sempre a mesma). */
export const ordenarObrigacoes = <T extends LinhaDaAgenda>(L: readonly T[]): T[] =>
  [...L].sort((a, b) => SITUACOES.indexOf(a.situacao) - SITUACOES.indexOf(b.situacao) || texto(a.vence, b.vence) || texto(a.id, b.id));

/** "em 3 dias", "paga em 18/12", "abre em 68 dias", "fechou em 31/03" */
export function quandoDaObrigacao(l: Pick<LinhaDaAgenda, 'situacao' | 'abre' | 'vence' | 'pagaEm' | 'entregueEm'>, hoje: string): string {
  const curto = (dia: string): string => (dia.slice(0, 4) === hoje.slice(0, 4) ? diaBr(dia).slice(0, 5) : diaBr(dia));
  if (l.situacao === 'fechada') return `fechou em ${curto(l.vence)}`;
  if (l.situacao === 'entregue') return `entregue em ${curto(l.entregueEm as string)}`;
  if (acabou(l.situacao)) return l.pagaEm ? `paga em ${curto(l.pagaEm)}` : 'paga';
  if (l.abre && l.abre > hoje) return `abre ${quandoVence(l.abre, hoje)}`;
  return l.abre ? `fecha ${quandoVence(l.vence, hoje)}` : quandoVence(l.vence, hoje);
}

export type FiltroDaAgenda = {
  busca?: string;
  /** Vazio: o mês atual e os próximos (com o que ficou aberto de antes). Um mês (AAAA-MM), ou `depois` do mês que vem. */
  periodo?: string;
  quem?: QuemFazAObrigacao | '';
  /** `empresa` ou o id da loja. */
  loja?: string;
  situacao?: Situacao | 'todas' | '';
};

export function casaComOPeriodo(l: LinhaDaAgenda, periodo: string, hoje: string): boolean {
  const mes = l.vence.slice(0, 7);
  const atual = hoje.slice(0, 7);
  if (!periodo) return l.situacao !== 'fechada' && (mes >= atual || !acabou(l.situacao));
  return periodo === 'depois' ? mes > mesSeguinte(atual) : mes === periodo;
}

/** Por nome, loja, data ou valor. O valor só para quem o vê. */
export function casaComABusca(l: LinhaDaAgenda, busca: string | undefined): boolean {
  const cru = String(busca ?? '').trim();
  if (!cru) return true;
  if (/^[\d/]+$/.test(cru) && diaBr(l.vence).includes(cru)) return true;
  const numero = cru.replace(/^R\$\s*/i, '').replace(/\./g, '');
  if (l.valorCentavos !== null && /^\d+(,\d{0,2})?$/.test(numero) && (l.valorCentavos / 100).toFixed(2).replace('.', ',').includes(numero)) return true;
  const b = normalizarNome(cru);
  return !!b && normalizarNome(`${l.nome} ${l.sub} ${l.escopo} ${mesEscrito(l.vence)}`).includes(b);
}

/** Tudo menos a situação: é sobre este conjunto que as situações se contam. */
export const filtrarObrigacoes = <T extends LinhaDaAgenda>(L: readonly T[], f: FiltroDaAgenda, hoje: string): T[] =>
  L.filter((l) =>
    casaComOPeriodo(l, f.periodo ?? '', hoje)
    && casaComABusca(l, f.busca)
    && (!f.quem || l.quemFaz === f.quem)
    && (!f.loja || (f.loja === EMPRESA ? l.lojaId === null : l.lojaId === f.loja)));

export function contarObrigacoes(L: readonly LinhaDaAgenda[]): Record<Situacao | 'todas', number> {
  const n = Object.fromEntries([['todas', L.length], ...SITUACOES.map((s) => [s, 0])]) as Record<Situacao | 'todas', number>;
  for (const l of L) n[l.situacao]++;
  return n;
}

/** Os meses que a tela oferece: os que já passaram desde o começo do uso, o atual, o que vem e o resto. */
export function periodosDaAgenda(comecouEm: string, hoje: string): { valor: string; nome: string }[] {
  const comAno = (mes: string): string => `${mesEscrito(mes)[0].toUpperCase()}${mesEscrito(mes).slice(1)} de ${mes.slice(0, 4)}`;
  const atual = hoje.slice(0, 7);
  const depois = mesSeguinte(atual);
  const antes: string[] = [];
  for (let m = mesSeguinte(atual, -1); m >= comecouEm.slice(0, 7) && antes.length < 12; m = mesSeguinte(m, -1)) antes.push(m);
  return [
    { valor: '', nome: `${comAno(atual).split(' de ')[0]} e próximos` },
    { valor: atual, nome: comAno(atual) },
    { valor: depois, nome: comAno(depois) },
    { valor: 'depois', nome: `Depois de ${mesEscrito(depois)}` },
    ...antes.map((m) => ({ valor: m, nome: comAno(m) })),
  ];
}

// ─── O que pede você ────────────────────────────────────────────────────────────────────────────────────────────────

export type OQuePede = { frase: string; itens: { id: string; nome: string; escopo: string; situacao: Situacao; valorCentavos: number | null; estimado: boolean; porque: string }[] };

/** ", e vence segunda, 28/12": o dia da guia da obrigação que venceu, quando ela é a atualizada. */
export const eVenceNoDia = (l: LinhaDaAgenda): string => (l.situacao === 'atrasada' && l.guiaVence ? `, e vence ${diaEscrito(l.guiaVence)}` : '');
/** A obrigação venceu, e a guia que chegou é a daquele dia: ou já foi paga, ou sai outra. Lançar esta não resolve. */
export const guiaPassou = (l: LinhaDaAgenda): boolean => l.situacao === 'atrasada' && l.parada === 'para_lancar' && !l.guiaVence;
/** Quem manda a guia. A da taxa não vem de ninguém: sai no site da prefeitura. */
export const guiaDoContador = (tipo: Tipo): boolean => !!OBRIGACOES[tipo].guia && OBRIGACOES[tipo].area !== 'taxa';

/** O que falta à guia que está parada. Vale também para a atrasada: quem já tem a guia não a pede de novo. */
const daGuiaParada = (l: LinhaDaAgenda, presidente: boolean): string | null =>
  l.parada === 'nas_contas' ? 'a guia ficou segurada em Contas a pagar'
    : l.parada === 'segurada' ? 'a guia chegou e ficou segurada'
      : guiaPassou(l) ? 'a guia chegou, mas o dia dela passou'
        : l.parada === 'para_lancar' ? `a guia chegou${eVenceNoDia(l)}: falta ${presidente ? 'lançar com o PIN' : 'o presidente lançar'}` : null;

/** Quem lança, dá baixa e pergunta ao contador é o presidente: para o gerente, a frase diz isso. */
function porquePede(l: LinhaDaAgenda, presidente: boolean): string {
  const vence = diaEscrito(l.vence);
  const daGuia = daGuiaParada(l, presidente);
  if (l.situacao === 'atrasada') {
    const semGuia = !presidente ? 'fale com o presidente'
      : l.quemFaz === 'contador' ? 'peça o recibo ao contador' : guiaDoContador(l.tipo) ? 'pergunte ao contador' : 'se já pagou, dê baixa';
    return `Venceu ${vence} · ${l.naConta ? `a guia está em Contas a pagar${eVenceNoDia(l)}` : (daGuia ?? semGuia)}`;
  }
  if (daGuia) return `${comMaiuscula(daGuia)} · vence ${vence}`;
  if (l.situacao === 'semguia') return `A guia não chegou · vence ${vence}${l.ultimoDiaSeguro ? ` · último dia seguro ${diaEscrito(l.ultimoDiaSeguro)}` : ''}`;
  return `${l.situacao === 'lancada' ? 'Lançada · vence' : 'Vence'} ${vence}`;
}

/** Sobre TUDO o que a pessoa vê, nunca sobre o que a busca deixou na tela: o que pede não some com um filtro. */
export function oQuePedeVoce(L: readonly LinhaDaAgenda[], presidente = true): OQuePede {
  const pedem = ordenarObrigacoes(L.filter((l) => pedeVoce(l.tipo, l.situacao, l.parada)));
  const doContador = L.filter((l) => l.quemFaz === 'contador' && l.situacao === 'vencelogo').length;
  const resto = !doContador ? '' : doContador === 1 ? ' E 1 do contador vence logo: peça o recibo a ele.' : ` E ${doContador} do contador vencem logo: peça os recibos a ele.`;
  const n = pedem.length;
  return {
    frase: `${n ? `${n} ${n === 1 ? 'coisa pede' : 'coisas pedem'} você.` : 'Nada pede você agora.'}${resto}`,
    itens: pedem.map((l) => ({
      id: l.id, nome: l.nome, escopo: l.escopo, situacao: l.situacao, valorCentavos: l.valorCentavos, estimado: l.estimado, porque: porquePede(l, presidente),
    })),
  };
}
