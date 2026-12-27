import {
  casarComAsHoras,
  dura,
  ehExposto,
  esfriamento,
  type EstadoDoEquipamento,
  estadoDoEquipamento,
  grau,
  horaDe,
  type HoraDeMedir,
  horasDeMedir,
  JANELA_DA_HORA_MS,
  type Limite,
  limiteDoDia,
  type Medida,
  minuscula,
  type PlanilhaDoMes,
  pontasDoMes,
  type SituacaoDoEquipamento,
  type SituacaoDoEsfriamento,
  temDeFicar,
  type TipoDeEquipamento,
  vezesForaDaFaixa,
  type VezForaDaFaixa,
  VIRADA_DO_TURNO_MIN,
} from './cozinha-contas';
import type { Amostra, DecisaoGravada, EquipamentoDaLoja, Esfriamento, OleoDaLoja, PessoaDaEquipe, RetratoDaCozinha } from './cozinha-dados';
import {
  ateQuando,
  comPonto,
  DESTINOS_DA_COMIDA,
  diaDito,
  ehTipoDoOleo,
  EXEMPLO_DO_VISOR,
  medidaDita,
  mesDito,
  NINGUEM_MEDIU,
  NOME_DA_SITUACAO,
  notaDaMedida,
  O_EM_BRANCO_FICA,
  O_QUE_CONFERIR,
  ORIGENS_DA_MEDIDA,
  plural,
  QUEM_DECIDE,
  quandoDito,
  quemMediu,
  SINAIS_DO_OLEO,
  textoDaComida,
  textoDaRegra,
  textoDaRegraQueVem,
  textoDaSituacao,
  textoDaVez,
  textoDeGuardar,
  textoDoPedidoAberto,
  textoDoServico,
  type TextoComFonte,
  TIPOS_DO_OLEO,
  vezDita,
  vezesPorDia,
} from './cozinha-textos';
import { nomeCurto } from '../etiqueta-validade/etiqueta-conteudo';
import { numeroDaRegra } from './regras-da-cozinha';

// DO RETRATO DA COZINHA PARA A TELA: a aba, a gaveta, Tarefas, o KDS e a planilha recebem daqui as frases prontas e os números, e só
// desenham. Funções puras: o que cada lugar diz da mesma medida é sempre a mesma coisa.

export type Tom = 'crit' | 'warn' | 'ok' | 'info';
export interface FaixaDaTela {
  tom: Tom;
  titulo: string;
  texto: string | null;
  linhas: { nome: string; texto: string }[];
}

/** A ordem da lista: o que pede alguém primeiro. */
export const ORDEM_DAS_SITUACOES: readonly SituacaoDoEquipamento[] = ['fora', 'faltou', 'agora', 'ok', 'tarde'];
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const MINUTO = 60_000;

export const estadoDe = (e: EquipamentoDaLoja, r: RetratoDaCozinha): EstadoDoEquipamento =>
  estadoDoEquipamento({ tipo: e.tipo, versoes: e.versoes, medidas: e.medidas, agora: r.agora, relogio: r.relogio, dias: r.dias, deNovoMin: r.ajustes.deNovoMinutos });

/** O limite que vale agora: a regra do lugar no dia de hoje e o que a loja apertou. */
export const limiteDeAgora = (e: EquipamentoDaLoja, r: RetratoDaCozinha): Limite => limiteDoDia(e.tipo, r.uf, r.hoje, e.rotina?.limite ?? null);

export interface EquipamentoNaTela {
  id: string;
  nome: string;
  tipo: TipoDeEquipamento;
  /** "2 vezes por dia". */
  vezes: string;
  temDeFicar: string;
  /** O limite em número: o diálogo diz "fora da faixa" enquanto a pessoa digita. Quem decide é o servidor. */
  limite: Limite;
  situacao: SituacaoDoEquipamento;
  rotulo: string;
  /** "Medir de novo às 11:05", "Era às 10:00", "A próxima é às 17:00". */
  detalhe: string;
  /** A última medida, "8,4 °C"; nula = ninguém mediu. */
  grau: string | null;
  /** "Rafael S., às 10:35" ou "Ninguém mediu ainda". */
  quem: string;
  /** O exemplo do campo de anotar. */
  exemplo: string;
}

export function equipamentoNaTela(e: EquipamentoDaLoja, r: RetratoDaCozinha, estado = estadoDe(e, r)): EquipamentoNaTela {
  const { ultima, situacao } = estado;
  const limite = limiteDeAgora(e, r);
  return {
    id: e.id,
    nome: e.nome,
    tipo: e.tipo,
    vezes: vezesPorDia(e.rotina?.horas ?? []),
    temDeFicar: temDeFicar(e.tipo, limite),
    limite,
    situacao,
    rotulo: NOME_DA_SITUACAO[situacao],
    detalhe: textoDaSituacao(estado, r.agora, r.relogio),
    grau: ultima ? grau(ultima.valor) : null,
    quem: ultima ? medidaDita(ultima, r.agora, r.relogio) : NINGUEM_MEDIU,
    exemplo: EXEMPLO_DO_VISOR[e.tipo],
  };
}

export interface EquipamentoComEstado {
  equipamento: EquipamentoDaLoja;
  estado: EstadoDoEquipamento;
}

/** Os equipamentos em uso, na ordem da lista: o que está fora, o que faltou, o que é agora; depois, pelo nome. */
export function emOrdemDeAtencao(r: RetratoDaCozinha): EquipamentoComEstado[] {
  return r.equipamentos
    .filter((e) => e.emUso)
    .map((equipamento) => ({ equipamento, estado: estadoDe(equipamento, r) }))
    .sort(
      (a, b) =>
        ORDEM_DAS_SITUACOES.indexOf(a.estado.situacao) - ORDEM_DAS_SITUACOES.indexOf(b.estado.situacao) ||
        a.equipamento.nome.localeCompare(b.equipamento.nome, 'pt-BR') ||
        (a.equipamento.id < b.equipamento.id ? -1 : 1),
    );
}

const proximaRodada = (itens: readonly EquipamentoComEstado[], r: RetratoDaCozinha): string | null => {
  const proximas = itens.flatMap((x) => (x.estado.proxima ? [x.estado.proxima.em] : []));
  return proximas.length ? `A próxima rodada é ${quandoDito(Math.min(...proximas), r.agora, r.relogio)}.` : null;
};

/** A faixa do alto da aba: o que pede alguém agora, ou "Tudo na faixa" — só quando alguém mediu hoje. `esfriando` = a lista aberta. */
export function faixaDaCozinha(itens: readonly EquipamentoComEstado[], esfriando: readonly Esfriamento[], r: RetratoDaCozinha): FaixaDaTela {
  const de = (s: SituacaoDoEquipamento) => itens.filter((x) => x.estado.situacao === s);
  const [fora, faltou, agora] = [de('fora'), de('faltou'), de('agora')];
  const passaram = esfriando.filter((x) => esfriamento(x.saiuEm, x.minutos, x.alvo, x.medidas, r.agora).situacao === 'passou');
  const graves = [
    ...(fora.length ? [plural(fora.length, 'equipamento fora da faixa', 'equipamentos fora da faixa')] : []),
    ...(passaram.length ? [plural(passaram.length, 'comida fora do tempo de esfriar', 'comidas fora do tempo de esfriar')] : []),
  ];
  if (graves.length || faltou.length)
    return {
      tom: graves.length ? 'crit' : 'warn',
      titulo: graves.length ? graves.join(' e ') : plural(faltou.length, 'medida em branco', 'medidas em branco'),
      texto: null,
      linhas: [
        ...fora.map((x) => ({ nome: x.equipamento.nome, texto: `${grau(x.estado.ultima!.valor)}. ${textoDaSituacao(x.estado, r.agora, r.relogio)}.` })),
        ...passaram.map((x) => ({ nome: x.nome, texto: `não chegou a ${grau(x.alvo)} ${ateQuando(x.saiuEm + x.minutos * MINUTO, r.agora, r.relogio)}. Falta dizer o que foi feito com a comida.` })),
        ...faltou.map((x) => ({ nome: x.equipamento.nome, texto: `ninguém mediu ${quandoDito(x.estado.hora!.em, r.agora, r.relogio)}.` })),
      ],
    };
  if (!itens.length)
    return { tom: 'info', titulo: 'Nenhum equipamento em uso', texto: 'O cadastro fica em Configurações › Cozinha e alimentos.', linhas: [] };
  if (agora.length)
    return { tom: 'info', titulo: 'É a hora de medir', texto: null, linhas: agora.map((x) => ({ nome: x.equipamento.nome, texto: `${minuscula(temDeFicar(x.equipamento.tipo, limiteDeAgora(x.equipamento, r)))}.` })) };
  if (de('ok').length) return { tom: 'ok', titulo: 'Tudo na faixa', texto: proximaRodada(itens, r), linhas: [] };
  return { tom: 'info', titulo: 'Ninguém mediu ainda hoje', texto: proximaRodada(itens, r), linhas: [] };
}

/** A rotina mede menos do que a regra do lugar pede hoje? Nulo quando está certo (ou a regra não dá o número). */
export function avisoDaRotina(r: RetratoDaCozinha): string | null {
  const minimo = numeroDaRegra('medir_vezes_por_dia', r.uf, r.hoje);
  if (!minimo || !r.ajustes.ligada) return null;
  const menos = r.equipamentos.filter((e) => e.emUso && !ehExposto(e.tipo) && (e.rotina?.horas.length ?? 0) < minimo.valor);
  return menos.length ? `A regra de São Paulo pede pelo menos ${minimo.valor} medidas por dia. Com menos: ${menos.map((e) => e.nome).join(', ')}.` : null;
}

// ───────────────────────────────────────────── a gaveta do equipamento ───────────────────────────

/** Uma linha de "Hoje": uma medida, uma hora em branco ou uma que ainda não chegou. */
export interface LinhaDeHoje {
  id: string;
  hora: string;
  situacao: 'fora' | 'ok' | 'branco' | 'agora' | 'espera';
  rotulo: string | null;
  /** Quem mediu, ou "Ninguém mediu". */
  texto: string;
  grau: string | null;
  /** O valor, para o campo de corrigir. */
  valor: number | null;
  nota: string | null;
  origem: string | null;
  foto: string | null;
  podeCorrigir: boolean;
}

export interface GavetaDoEquipamento {
  equipamento: EquipamentoNaTela;
  loja: string;
  topo: { tom: Tom; titulo: string; texto: string | null };
  /** Só fora da faixa: o que olhar no equipamento. */
  conferir: readonly string[];
  /** Só fora da faixa: a comida que estava dentro (SA-6). */
  comida: { medidaId: string; regra: TextoComFonte; quemDecide: string; destinos: { id: string; nome: string }[]; feito: string | null } | null;
  /** Da terceira vez no mês em diante: chamar quem conserta, com o texto do pedido já pronto. `aberto`: o que já foi pedido, e desde quando. */
  conserto: { titulo: string; texto: string; aberto: string | null; pedido: { titulo: string; descricao: string; equipamentoRef: string; aparelhoId: string } } | null;
  hoje: LinhaDeHoje[];
  antes: { id: string; quando: string; grau: string; texto: string }[];
  regra: TextoComFonte & { vem: string | null };
}

export const idsDaVez = (vez: VezForaDaFaixa): string[] => vez.medidas.flatMap((m) => [m.id, ...m.antes.map((a) => a.id)]);
const daVez = (vez: VezForaDaFaixa, decisoes: readonly DecisaoGravada[]): DecisaoGravada[] => {
  const ids = new Set(idsDaVez(vez));
  return decisoes.filter((d) => d.medidaId && ids.has(d.medidaId));
};
/** A última decisão sobre a comida, em uma frase: "Separei. Marina, às 10:40". */
const decisaoDita = (feitas: readonly DecisaoGravada[], r: RetratoDaCozinha): string | null => {
  const d = [...feitas].reverse().find((x) => x.destino);
  return d ? `${DESTINOS_DA_COMIDA[d.destino!]}. ${nomeCurto(d.quem) || 'Alguém da equipe'}, ${quandoDito(d.em, r.agora, r.relogio)}.` : null;
};

function linhasDeHoje(e: EquipamentoDaLoja, r: RetratoDaCozinha, podeCorrigir: (m: Medida) => boolean): LinhaDeHoje[] {
  const turno = r.relogio.turno(r.agora);
  const inicio = r.relogio.instante(turno, horaDe(VIRADA_DO_TURNO_MIN));
  const medidas = e.medidas.filter((m) => m.em >= inicio);
  const horas = horasDeMedir(e.versoes, inicio, inicio + 24 * 60 * MINUTO, r.relogio, r.dias);
  const casadas = casarComAsHoras(horas, medidas);
  const semMedida = (h: HoraDeMedir): LinhaDeHoje & { em: number } => {
    const situacao = h.em > r.agora ? 'espera' : h.em + JANELA_DA_HORA_MS > r.agora ? 'agora' : 'branco';
    return {
      em: h.em,
      id: `${e.id}-${h.em}`,
      hora: h.hora,
      situacao,
      rotulo: { espera: null, agora: NOME_DA_SITUACAO.agora, branco: 'Em branco' }[situacao],
      texto: { espera: 'Ainda não chegou a hora', agora: 'É a hora de medir', branco: 'Ninguém mediu' }[situacao],
      grau: null,
      valor: null,
      nota: null,
      origem: null,
      foto: null,
      podeCorrigir: false,
    };
  };
  return [
    ...medidas.map((m) => ({
      em: m.em,
      id: m.id,
      hora: r.relogio.hora(m.em),
      situacao: m.fora ? ('fora' as const) : ('ok' as const),
      rotulo: m.fora ? 'Fora' : 'Na faixa',
      texto: nomeCurto(quemMediu(m)) || 'Alguém da equipe',
      grau: grau(m.valor),
      valor: m.valor,
      nota: notaDaMedida(m),
      origem: ORIGENS_DA_MEDIDA[m.origem as keyof typeof ORIGENS_DA_MEDIDA] ?? null,
      foto: m.foto ?? null,
      podeCorrigir: podeCorrigir(m),
    })),
    ...horas.filter((h) => !casadas.has(h.em)).map(semMedida),
  ]
    .sort((a, b) => a.em - b.em || (a.id < b.id ? -1 : 1))
    .map(({ em: _em, ...linha }) => linha);
}

function topoDaGaveta(e: EquipamentoDaLoja, r: RetratoDaCozinha, estado: EstadoDoEquipamento, vezesNoMes: number): GavetaDoEquipamento['topo'] {
  const { situacao, ultima, vez, hora, proxima } = estado;
  const detalhe = `${textoDaSituacao(estado, r.agora, r.relogio)}.`;
  const limite = minuscula(temDeFicar(e.tipo, limiteDeAgora(e, r)));
  if (situacao === 'fora' && ultima) {
    const primeira = vez && vez.medidas.length > 1 ? vez.medidas[0] : null;
    const antes = primeira ? `${maiuscula(quandoDito(primeira.em, r.agora, r.relogio))}, estava em ${grau(primeira.valor)}. ` : '';
    return { tom: 'crit', titulo: `${grau(ultima.valor)}. Tem de ficar: ${limite}`, texto: `${antes}${detalhe}${vezesNoMes > 1 ? ` É a ${vezDita(vezesNoMes)} vez neste mês.` : ''}` };
  }
  if (situacao === 'faltou' && hora)
    return { tom: 'warn', titulo: `Ninguém mediu ${quandoDito(hora.em, r.agora, r.relogio)}`, texto: `As ${hora.hora} ficam em branco. A medida de agora entra com a hora de agora.` };
  if (situacao === 'agora') return { tom: 'info', titulo: 'É a hora de medir', texto: `Tem de ficar: ${limite}. ${detalhe}` };
  if (situacao === 'ok' && ultima) return { tom: 'ok', titulo: `${grau(ultima.valor)}, na faixa`, texto: detalhe };
  return {
    tom: 'info',
    titulo: proxima ? `A próxima medida é ${quandoDito(proxima.em, r.agora, r.relogio)}` : 'Sem hora marcada',
    texto: ehExposto(e.tipo) && !e.rotina?.horasProprias ? textoDoServico(r.ajustes.expostoMinutos) : null,
  };
}

/** A partir desta vez no mês, conferir a porta não resolveu: é hora de quem conserta. */
export const VEZES_PARA_O_CONSERTO = 3;

export function gavetaDoEquipamento(e: EquipamentoDaLoja, r: RetratoDaCozinha, decisoes: readonly DecisaoGravada[], podeCorrigir: (m: Medida) => boolean): GavetaDoEquipamento {
  const estado = estadoDe(e, r);
  const fora = estado.situacao === 'fora' && estado.vez !== null && estado.ultima !== null;
  const { de } = pontasDoMes(r.hoje.slice(0, 7), r.relogio);
  const doMes = vezesForaDaFaixa(e.medidas, ehExposto(e.tipo), r.relogio).filter((v) => v.medidas[v.medidas.length - 1].em >= de);
  const aberta = fora ? doMes[doMes.length - 1] : null;
  const passadas = doMes.filter((v) => v !== aberta).reverse();
  const texto = (v: VezForaDaFaixa) => textoDaVez(v, daVez(v, decisoes), r.agora, r.relogio, false);
  return {
    equipamento: equipamentoNaTela(e, r, estado),
    loja: r.loja.nome,
    topo: topoDaGaveta(e, r, estado, doMes.length),
    conferir: fora ? O_QUE_CONFERIR[e.tipo] : [],
    comida: fora
      ? {
          medidaId: estado.ultima!.id,
          regra: textoDaComida(r.uf, r.hoje),
          quemDecide: QUEM_DECIDE,
          destinos: Object.entries(DESTINOS_DA_COMIDA).map(([id, nome]) => ({ id, nome })),
          feito: decisaoDita(daVez(estado.vez!, decisoes), r),
        }
      : null,
    conserto:
      fora && doMes.length >= VEZES_PARA_O_CONSERTO
        ? {
            titulo: `A ${vezDita(doMes.length)} vez`,
            texto: 'Conferir não resolveu. Chame quem conserta.',
            aberto: null,
            pedido: {
              titulo: `${e.nome}: fora da faixa`,
              descricao: [
                `Saiu da faixa ${doMes.length} vezes neste mês. Tem de ficar: ${minuscula(temDeFicar(e.tipo, limiteDeAgora(e, r)))}.`,
                ...doMes.map((v) => `${maiuscula(diaDito(r.relogio.dia(v.medidas[0].em), r.hoje))}, às ${r.relogio.hora(v.medidas[0].em)}: ${grau(v.medidas[0].valor)}.`),
              ].join('\n'),
              equipamentoRef: e.nome,
              aparelhoId: e.id,
            },
          }
        : null,
    hoje: linhasDeHoje(e, r, podeCorrigir),
    antes: passadas.map((v) => ({
      id: v.medidas[0].id,
      quando: `${maiuscula(diaDito(r.relogio.dia(v.medidas[0].em), r.hoje))}, às ${r.relogio.hora(v.medidas[0].em)}`,
      grau: grau(v.medidas[0].valor),
      texto: texto(v),
    })),
    regra: { ...textoDaRegra(e.tipo, r.uf, r.hoje), vem: textoDaRegraQueVem(e.tipo, r.uf, r.hoje) },
  };
}

/** Alguém já pediu o conserto: a gaveta diz desde quando, no lugar do botão. */
export const comPedidoAberto = (conserto: NonNullable<GavetaDoEquipamento['conserto']>, desde: number, r: Pick<RetratoDaCozinha, 'agora' | 'relogio'>): GavetaDoEquipamento['conserto'] => ({
  ...conserto,
  texto: 'Conferir não resolveu.',
  aberto: textoDoPedidoAberto(desde, r.agora, r.relogio),
});

// ───────────────────────────────────────────── o que está na cozinha agora ─────────────────────────

export interface EsfriamentoNaTela {
  id: string;
  nome: string;
  situacao: SituacaoDoEsfriamento;
  /** "Saiu do fogo às 09:20. Às 10:20, 27 °C." */
  texto: string;
  /** "Tem de chegar a 10 °C até as 11:20"; passou, "Tinha de chegar a 10 °C até ontem, às 23:10". */
  alvo: string;
  /** "Faltam 40 min", "Passou do tempo". */
  resta: string;
  /** As linhas do diálogo de anotar. */
  linhas: { nome: string; valor: string }[];
  /** "Se passar das 11:20 sem chegar, aviso. O que fazer é decisão de vocês." */
  dica: string;
  /** Passou do tempo e ninguém decidiu ainda. */
  comida: { regra: TextoComFonte; quemDecide: string; destinos: { id: string; nome: string }[] } | null;
  podeCancelar: boolean;
}

export function esfriamentoNaTela(x: Esfriamento, r: RetratoDaCozinha, podeCancelar = false): EsfriamentoNaTela {
  const c = esfriamento(x.saiuEm, x.minutos, x.alvo, x.medidas, r.agora);
  const dito = (ms: number) => quandoDito(ms, r.agora, r.relogio);
  const ultima = x.medidas[x.medidas.length - 1] ?? null;
  const ate = ateQuando(c.ate, r.agora, r.relogio);
  const passou = c.situacao === 'passou';
  const faltam = Math.max(1, Math.round((c.ate - r.agora) / MINUTO));
  const resta =
    c.situacao === 'esfriando'
      ? `${faltam === 1 ? 'Falta' : 'Faltam'} ${dura(faltam)}`
      : c.situacao === 'chegou'
        ? `Chegou ${dito(c.chegouEm!)}`
        : c.chegouEm !== null
          ? `Chegou depois do tempo, ${dito(c.chegouEm)}`
          : 'Passou do tempo';
  return {
    id: x.id,
    nome: x.nome,
    situacao: c.situacao,
    texto: `Saiu do fogo ${dito(x.saiuEm)}.${ultima ? ` ${maiuscula(dito(ultima.em))}, ${grau(ultima.valor)}.` : ''}`,
    alvo: `${passou ? 'Tinha' : 'Tem'} de chegar a ${grau(x.alvo)} ${ate}`,
    resta,
    linhas: [
      { nome: 'Saiu do fogo', valor: maiuscula(dito(x.saiuEm)) },
      { nome: passou ? 'Tinha de chegar' : 'Tem de chegar', valor: `A ${grau(x.alvo)} ${ate}` },
      ...(ultima ? [{ nome: maiuscula(dito(ultima.em)), valor: grau(ultima.valor) }] : []),
    ],
    dica: `${passou ? '' : `Se passar das ${r.relogio.hora(c.ate)} sem chegar, aviso. `}O que fazer com a comida é decisão de vocês.`,
    comida:
      passou
        ? { regra: textoDaComida(r.uf, r.hoje), quemDecide: QUEM_DECIDE, destinos: Object.entries(DESTINOS_DA_COMIDA).map(([id, nome]) => ({ id, nome })) }
        : null,
    // Depois do tempo, o que falta é dizer o que foi feito: a porta também não deixa mais cancelar.
    podeCancelar: podeCancelar && c.situacao === 'esfriando',
  };
}

/** A lista de "quem mediu", no KDS: "Rafael S."; quando dois ficam iguais, o nome inteiro dos dois. */
export function equipeNaTela(equipe: readonly PessoaDaEquipe[]): PessoaDaEquipe[] {
  const curtos = equipe.map((p) => nomeCurto(p.nome));
  return equipe.map((p, i) => ({ ...p, nome: curtos.filter((n) => n === curtos[i]).length > 1 ? p.nome : curtos[i] }));
}

export interface OleoNaTela {
  texto: string;
  situacao: 'passou' | 'dentro' | 'sem_costume';
  rotulo: string | null;
  pergunta: string;
  /** O que muda em cada resposta do diálogo. */
  opcoes: { id: string; nome: string; texto: string }[];
  regra: string;
  insumo: { nome: string; unidade: string } | null;
}

export function oleoNaTela(o: OleoDaLoja, r: RetratoDaCozinha): OleoNaTela {
  const quando = o.trocadoEm === null ? null : diaDito(r.relogio.dia(o.trocadoEm), r.hoje);
  const contou = quando !== null && o.porcoes !== null;
  const passou = contou && o.costume !== null && o.porcoes! > o.costume;
  const conta = !contou
    ? ''
    : ` De lá para cá, ${plural(o.porcoes!, 'porção', 'porções')}.${o.costume !== null ? ` O costume é trocar a cada ${o.costume}.` : ' Com a próxima troca, eu aprendo o costume da loja.'}`;
  const filtrar = numeroDaRegra('oleo_filtrar', r.uf, r.hoje) ? 'Para usar de novo, a regra de São Paulo manda filtrar' : 'Continua contando as porções';
  return {
    texto: quando === null ? 'Ninguém anotou a troca ainda. Anote a próxima, e eu começo a contar as porções.' : `Trocado em ${quando}.${conta}`,
    situacao: passou ? 'passou' : contou && o.costume !== null ? 'dentro' : 'sem_costume',
    rotulo: passou ? 'Passou do costume' : contou && o.costume !== null ? 'Dentro do costume' : null,
    pergunta: `${contou ? `${plural(o.porcoes!, 'porção', 'porções')} desde ${quando}. ` : ''}${SINAIS_DO_OLEO}`,
    opcoes: [
      { id: 'trocou', nome: 'Troquei', texto: o.insumo ? 'O consumo de óleo entra no estoque' : 'Recomeço a contar as porções' },
      { id: 'filtrou', nome: 'Filtrei', texto: filtrar },
      { id: 'nada', nome: 'Não mudou nada', texto: 'Fica anotado que alguém olhou' },
    ],
    regra: 'Mudou alguma coisa? A regra manda trocar na hora. Por foto, não digo se está bom.',
    insumo: o.insumo ? { nome: o.insumo.nome, unidade: o.insumo.unidade } : null,
  };
}

export interface AmostraNaTela {
  id: string;
  titulo: string;
  texto: string;
  pratos: string[];
  /** As horas de guardar terminaram: a pessoa anota que descartou. */
  podeDescartar: boolean;
}

export function amostraNaTela(a: Amostra, r: RetratoDaCozinha): AmostraNaTela {
  const dia = r.relogio.dia(a.colhidaEm);
  const terminou = r.agora >= a.guardarAte;
  const ate = quandoDito(a.guardarAte, r.agora, r.relogio);
  return {
    id: a.id,
    titulo: dia === r.hoje ? 'Amostra do almoço' : `Amostras de ${diaDito(dia, r.hoje)}`,
    texto: terminou
      ? `${plural(a.pratos.length, 'prato', 'pratos')}. O tempo de guardar terminou ${ate}. As amostras já podem ser descartadas.`
      : `${plural(a.pratos.length, 'prato', 'pratos')}, ${plural(a.gramas, 'grama', 'gramas')} de cada, ${quandoDito(a.colhidaEm, r.agora, r.relogio)}. Guardar até ${ate.replace(/^às /, 'as ')}.`,
    pratos: a.pratos,
    podeDescartar: terminou,
  };
}

// ───────────────────────────────────────────── a planilha do mês ───────────────────────────────

/** Os números do mês. */
export interface ResumoDaPlanilha {
  mes: string;
  titulo: string;
  loja: string;
  pedidas: number;
  feitas: number;
  emBranco: number;
  foraDaFaixa: number;
  /** "202 de 208 medidas feitas". */
  resumo: string;
  fica: string;
  guardar: { tempo: string; regra: string };
}
export interface PlanilhaNaTela extends ResumoDaPlanilha {
  brancos: { nome: string; quando: string }[];
  foras: { nome: string; quando: string; grau: string; texto: string }[];
}
/** O que mais se anotou no mês: o que esfriou, o óleo e as amostras. */
export interface RegistroNaPlanilha {
  id: string;
  nome: string;
  quando: string;
  texto: string;
}

const noMes = (em: number, r: RetratoDaCozinha): string => `${diaDito(r.relogio.dia(em), r.hoje)}, às ${r.relogio.hora(em)}`;
const porQuem = (nome: string | null): string => (nome ? ` ${comPonto(nomeCurto(nome))}` : '');

export function esfriamentoNaPlanilha(x: Esfriamento, r: RetratoDaCozinha): RegistroNaPlanilha {
  const c = esfriamento(x.saiuEm, x.minutos, x.alvo, x.medidas, r.agora);
  const ultima = x.medidas[x.medidas.length - 1] ?? null;
  const destino = [...x.decisoes].reverse().find((d) => d.destino)?.destino ?? null;
  const chegou = (quando: string) => `Chegou a ${grau(x.alvo)} ${quandoDito(c.chegouEm!, x.saiuEm, r.relogio)}, ${quando}.`;
  const partes = [
    c.chegouEm !== null ? chegou(c.situacao === 'chegou' ? 'dentro do tempo' : 'depois do tempo') : c.situacao === 'passou' ? 'Passou do tempo.' : 'Ainda está esfriando.',
    ...(c.chegouEm === null ? [ultima ? `A última medida, ${quandoDito(ultima.em, x.saiuEm, r.relogio)}: ${grau(ultima.valor)}.` : 'Ninguém mediu.'] : []),
    ...(destino ? [`Comida: ${DESTINOS_DA_COMIDA[destino].toLowerCase()}.`] : []),
    ...x.decisoes.flatMap((d) => (d.nota ? [comPonto(d.nota)] : [])),
  ];
  return { id: x.id, nome: x.nome, quando: noMes(x.saiuEm, r), texto: partes.join(' ') };
}

export const oleoNaPlanilha = (o: { id: string; tipo: string; em: number; porcoes: number | null; por: string | null }, r: RetratoDaCozinha): RegistroNaPlanilha => ({
  id: o.id,
  nome: 'Óleo da fritadeira',
  quando: noMes(o.em, r),
  texto: `${ehTipoDoOleo(o.tipo) ? TIPOS_DO_OLEO[o.tipo] : 'Anotado'}${o.tipo === 'trocou' && o.porcoes !== null ? `, com ${plural(o.porcoes, 'porção', 'porções')}` : ''}.${porQuem(o.por)}`,
});

export const amostraNaPlanilha = (a: Amostra, r: RetratoDaCozinha): RegistroNaPlanilha => ({
  id: a.id,
  nome: 'Amostra do almoço',
  quando: noMes(a.colhidaEm, r),
  texto: `${plural(a.pratos.length, 'prato', 'pratos')}, ${plural(a.gramas, 'grama', 'gramas')} de cada.${porQuem(a.por)} ${
    a.descartadaEm !== null
      ? `Descarte da amostra anotado: ${noMes(a.descartadaEm, r)}.${porQuem(a.descartadaPor)}`
      : `Guardar até ${noMes(a.guardarAte, r)}. O descarte da amostra não foi anotado.`
  }`,
});

export function resumoDaPlanilha(p: PlanilhaDoMes, r: RetratoDaCozinha): ResumoDaPlanilha {
  return {
    mes: p.mes,
    titulo: `A planilha de ${mesDito(p.mes, r.hoje)}`,
    loja: r.loja.nome,
    pedidas: p.pedidas,
    feitas: p.feitas,
    emBranco: p.brancos.length,
    foraDaFaixa: p.foras.length,
    resumo: `${p.feitas} de ${plural(p.pedidas, 'medida feita', 'medidas feitas')}`,
    fica: O_EM_BRANCO_FICA,
    guardar: textoDeGuardar(r.ajustes.guardarDias, r.uf, r.hoje),
  };
}

/** A vez ainda está aberta: ninguém mediu de volta na faixa, e o turno dela (na comida exposta) não acabou. */
const vezAberta = (e: EquipamentoDaLoja | undefined, vez: VezForaDaFaixa, r: RetratoDaCozinha): boolean =>
  !vez.depois && !!e?.emUso && (!ehExposto(e.tipo) || r.relogio.turno(vez.medidas[vez.medidas.length - 1].em) === r.relogio.turno(r.agora));

export function planilhaNaTela(p: PlanilhaDoMes, r: RetratoDaCozinha, decisoes: readonly DecisaoGravada[]): PlanilhaNaTela {
  const porId = new Map(r.equipamentos.map((e) => [e.id, e]));
  return {
    ...resumoDaPlanilha(p, r),
    brancos: p.brancos.map((b) => ({ nome: b.nome, quando: noMes(b.em, r) })),
    foras: p.foras.map((f) => ({
      nome: f.nome,
      quando: noMes(f.vez.medidas[0].em, r),
      grau: grau(f.vez.medidas[0].valor),
      texto: textoDaVez(f.vez, daVez(f.vez, decisoes), r.agora, r.relogio, vezAberta(porId.get(f.equipamentoId), f.vez, r)),
    })),
  };
}
