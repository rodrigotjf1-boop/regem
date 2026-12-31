import { dataNoFuso, horaNoFuso } from '../../common/data';
import { diaCurto, diaDaSemanaDe, somarDias } from '../../common/horario-da-data';
import { agrupar, APLICATIVOS, ASSUNTOS, ehEla, junta, maiuscula, NA_FRASE, NO, NOME, O, plural, type Aplicativo, type Guardado, type Lugar } from './achado';
import { nomeDoDia } from './horario-no-aplicativo';
import { abertosEmFrase, daLeitura, emReais, linhaDaTela, NOTA_DO_GERENTE, quando, turnoDe, vendePorDia, type Contexto, type LinhaDaTela } from './linha-do-achado';

// A ABA "ARRUMAR NOS APLICATIVOS" inteira, pronta para a tela: a faixa, o que pede a pessoa, como cada loja está agora, a lista e o que não deu
// para ler. A tela só desenha. Funções puras.

/** Como a loja está em cada lugar em que ela vende. `nao_li`: ainda não foi lido desde que ela abriu; com `falhou`, o aplicativo não respondeu. */
export type NoLugar = { lugar: Lugar; situacao: 'aberto' | 'fechado' | 'pausado' | 'nao_li'; ate?: string | null; falhou?: boolean };
export type LojaNoQuadro = {
  id: string;
  nome: string;
  /** O relógio dela. */
  fuso?: string | null;
  /** Pelo horário da loja: dentro dele agora? Nulo: sem horário cadastrado. */
  naHora: boolean | null;
  /** Desligado nos ajustes: ninguém olha se ela abriu. */
  semConferir?: boolean;
  /** Abriu há menos tempo do que os aplicativos levam para mostrar: a hora em que abriu. */
  abriuAgora?: string | null;
  lugares: NoLugar[];
  /** Em que aplicativos ela está ligada: é por eles que a lista se filtra. */
  ligados: Aplicativo[];
};
/** A pausa da loja inteira, com uma loja só à vista. Quem pausa é o presidente; reabrir é de quem estiver na loja. */
export type PausaNoQuadro = {
  lojaId: string;
  pausaveis: { aplicativo: Aplicativo; nome: string }[];
  /** `situacao`: o aplicativo já confirmou, ainda não respondeu, ou recusou com o motivo. */
  pausados: { aplicativo: Aplicativo; nome: string; ate: string; situacao: 'pedida' | 'feita' | 'recusada'; motivo: string | null }[];
  motivos: { motivo: string; rotulo: string }[];
  motivoTextoMax: number;
  /** A hora em que a loja fecha hoje: sem ela, "até fechar" não aparece. */
  fecha: string | null;
};
/** O que se lê de cada aplicativo, quando deu certo pela última vez e a falha de agora, se houver. */
export type LeituraNoQuadro = { lojaId: string; lugar: Lugar; oQue: 'cardapio' | 'loja' | 'horario'; lidoEm: string | null; falhou: boolean };
export type SemLeitura = { lojaId: string; lugar: Lugar; motivo: string };

export type Entrada = {
  lojas: LojaNoQuadro[];
  /** Os abertos e os "de propósito". O que espera ou já foi mudado no Portal não vem. */
  achados: Guardado[];
  leituras: LeituraNoQuadro[];
  semLeitura: SemLeitura[];
  pausa: PausaNoQuadro | null;
  contexto: Omit<Contexto, 'lojas'>;
};

export type Pedido = { id: string; titulo: string; texto: string; botao: { acao: LinhaDaTela['gaveta']['botoes'][number]['acao'] | 'ver'; rotulo: string; principal?: true } };
export type LojaAgora = { id: string; nome: string; texto: string; chip: { tom: 'ok' | 'warn' | 'crit' | 'neu'; texto: string } };
export type Quadro = {
  presidente: boolean;
  titulo: string;
  olhei: string | null;
  faixa: { titulo: string; texto: string } | null;
  pedem: Pedido[];
  agora: LojaAgora[];
  dica: string;
  avisos: string[];
  /** Nada aberto, e tudo o que se confere foi lido. */
  tudoCerto: boolean;
  /** As lojas à vista não estão ligadas a aplicativo nenhum: não há o que conferir. */
  nenhumAplicativo: boolean;
  /** Os que têm loja ligada, para o filtro da lista. */
  aplicativos: { aplicativo: Aplicativo; nome: string }[];
  /** "Só por 30 dias": o dia em que a pergunta volta. */
  perguntoEm: string;
  pausa: PausaNoQuadro | null;
  linhas: LinhaDaTela[];
};

/** "Só por 30 dias". */
export const DE_PROPOSITO_DIAS = 30;
/** Quantas coisas o topo pede de uma vez: o resto está na lista logo abaixo. */
const QUANTAS_PEDEM = 5;
/** O dia especial só pede no topo quando está perto. */
const FERIADO_PERTO_DIAS = 3;
const VERBO: Partial<Record<LinhaDaTela['assunto'], string>> = { fora_de_venda: 'Pausar', loja_fechada: 'Abrir', sem_estoque: 'Pausar', voltou: 'Religar', tv: 'Tirar' };

function pedido(l: LinhaDaTela, g: Guardado, c: Contexto): Pedido | null {
  const lugares = junta(l.onde.map((a) => NO[a]));
  const principal = l.gaveta.botoes.find((b) => b.principal);
  const pronto = VERBO[l.assunto] && principal && !l.andamento ? { acao: principal.acao, rotulo: VERBO[l.assunto]! } : { acao: 'ver' as const, rotulo: 'Ver' };
  // Com mais de uma loja à vista, o mesmo produto pode pedir a pessoa duas vezes: a frase diz de qual loja é cada uma.
  const daLoja = c.lojas.size > 1 && l.assunto !== 'loja_fechada' ? `${l.loja}. ` : '';
  const pede = (titulo: string, texto: string, urgente = false): Pedido => ({ id: l.id, titulo, texto: `${daLoja}${l.andamento?.frase ?? texto}`, botao: urgente ? { ...pronto, principal: true } : pronto });
  switch (l.assunto) {
    case 'fora_de_venda':
      return pede(`Pausar agora: ${l.nome}`, `Foi tirado de venda, e está à venda ${lugares}`, true);
    case 'loja_fechada': {
      const abertos = (c.lojas.get(g.lojaId)?.abertos ?? []).filter((x) => x !== g.aplicativo);
      return pede(`Abrir ${l.loja} ${lugares}`, abertos.length ? abertosEmFrase(abertos) : l.errado, true);
    }
    case 'sem_estoque':
      return pede(`Pausar ${l.nome}`, `${g.visto.porque === 'estoque' ? 'Acabou' : 'Está pausado no Regem'}, e está à venda ${lugares}`);
    case 'voltou': {
      const porDia = c.presidente && g.produtoId ? vendePorDia(c.vendas(g.lojaId, g.produtoId), l.onde) : null;
      return pede(`Religar ${l.nome}`, `${g.visto.porque === 'estoque' ? 'Voltou ao estoque' : 'Está à venda no Regem'}.${porDia ? ` São ${emReais(porDia)} por dia` : ` Segue pausado ${lugares}`}`);
    }
    case 'tv':
      return pede(`Tirar ${l.nome} da TV`, g.visto.porque === 'estoque' ? 'Acabou' : 'Está pausado');
    case 'preco': {
      if (!c.presidente) return null;
      const dif = (g.visto.noApp ?? 0) - (g.visto.noRegem ?? 0);
      return pede(`Acertar o preço de ${l.nome}`, `Está ${emReais(Math.abs(dif))} mais ${dif < 0 ? 'barato' : 'caro'} ${lugares}`);
    }
    case 'feriado': {
      const dias = Math.round((Date.parse(`${g.alvo}T12:00:00Z`) - Date.parse(`${dataNoFuso(c.agora)}T12:00:00Z`)) / 864e5);
      return dias <= FERIADO_PERTO_DIAS ? pede(`Mudar no Portal: ${l.nome}`, l.errado) : null;
    }
    default:
      return null;
  }
}

function faixaDe(l: LinhaDaTela | undefined, g: Guardado | undefined, c: Contexto): Quadro['faixa'] {
  if (!l || !g || l.andamento) return null;
  const lugares = junta(l.onde.map((a) => NO[a]));
  if (l.assunto === 'fora_de_venda') return { titulo: `${l.nome} foi tirado de venda, e está à venda ${lugares}`, texto: `${l.loja}. Pause agora.` };
  if (l.assunto !== 'loja_fechada') return null;
  const { visto: v } = g;
  const dia = diaDaSemanaDe(v.dia ?? dataNoFuso(c.agora));
  const turno = turnoDe(v.deviaAbrir ?? '11:00');
  const vende = c.presidente && v.vendeNoTurno ? ` ${dia === 0 || dia === 6 ? 'Num' : 'Numa'} ${nomeDoDia(dia)}, ${turno.artigo} ${turno.nome} vende ${emReais(v.vendeNoTurno)} por lá.` : '';
  return { titulo: `${l.loja} está ${v.la === 'pausada' ? 'pausada' : 'fechada'} ${lugares}`, texto: `${l.errado}.${vende}` };
}

const comArtigo = (l: readonly Lugar[]): string => maiuscula(junta(l.map((x) => O[x])));
/** A TV não vende: ela entra em "tudo aberto", e nunca na conta do que sobrou aberto. */
const vendem = (l: readonly NoLugar[]): Lugar[] => l.filter((n) => n.situacao === 'aberto' && n.lugar !== 'regemboard').map((n) => n.lugar);
/** "iFood fechado", "99 pausada até 12:30". */
const rotuloDo = (n: NoLugar): string => `${NOME[n.lugar]} ${n.situacao === 'pausado' ? (ehEla(n.lugar) ? 'pausada' : 'pausado') : ehEla(n.lugar) ? 'fechada' : 'fechado'}${n.situacao === 'pausado' && n.ate ? ` até ${horaNoFuso(new Date(n.ate))}` : ''}`;

/** `quietos`: os lugares em que a pessoa disse que a loja fica fechada mesmo, hoje ou até ela dizer. */
export function lojaAgora(l: LojaNoQuadro, quietos: ReadonlySet<Lugar> = new Set()): LojaAgora {
  const escolhida = (n: NoLugar): boolean => n.situacao === 'fechado' && quietos.has(n.lugar);
  const porEscolha = l.lugares.filter(escolhida);
  const de = (s: NoLugar['situacao']): NoLugar[] => l.lugares.filter((n) => n.situacao === s && !escolhida(n));
  const [abertos, fechados, pausados, naoLidos] = [de('aberto'), de('fechado'), de('pausado'), de('nao_li')];
  const ok = (texto: string, tom: LojaAgora['chip']['tom'], frase: string): LojaAgora => ({ id: l.id, nome: l.nome, texto: frase, chip: { tom, texto } });
  if (l.naHora === null) return ok('Sem horário', 'neu', 'Cadastre em Delivery › Configurações › Horários a hora em que a loja abre, para eu saber quando conferir');
  if (l.naHora === false) return ok('Fora do horário', 'neu', 'A loja está fechada agora: a próxima conferida é quando ela abrir');
  if (!l.lugares.length) return ok('Nenhum aplicativo', 'neu', 'Esta loja não está ligada a nenhum aplicativo');
  if (l.semConferir) return ok('Sem conferir', 'neu', 'Os ajustes dizem para eu não olhar se a loja abriu nos aplicativos');
  if (l.abriuAgora && (fechados.length || naoLidos.length)) return ok('Abriu agora', 'neu', `Abriu às ${l.abriuAgora}. Em alguns minutos eu confiro ${junta([...fechados, ...naoLidos].map((n) => O[n.lugar]))}`);
  const vendendo = vendem(l.lugares);
  const frase = abertos.length === l.lugares.length ? maiuscula(junta(l.lugares.map((n) => NA_FRASE[n.lugar]))) : vendendo.length ? abertosEmFrase(vendendo) : 'Nenhum lugar aberto, pelo que eu li';
  if (fechados.length) return ok(fechados.length === 1 ? rotuloDo(fechados[0]) : `${fechados.length} lugares fechados`, 'crit', frase);
  if (pausados.length) return ok(pausados.length === 1 ? rotuloDo(pausados[0]) : `${pausados.length} lugares pausados`, 'warn', `${frase}. A pausa é do Regem`);
  if (naoLidos.length) {
    const calados = naoLidos.filter((n) => n.falhou);
    const antes = vendendo.length ? `${frase}. ` : '';
    return calados.length
      ? ok('Não consegui ler', 'neu', `${antes}${comArtigo(calados.map((n) => n.lugar))} não ${calados.length > 1 ? 'responderam' : 'respondeu'}`)
      : ok('Ainda não li', 'neu', `${antes}Falta conferir ${junta(naoLidos.map((n) => O[n.lugar]))}`);
  }
  if (porEscolha.length) return ok(`${porEscolha.length === 1 ? rotuloDo(porEscolha[0]) : `${porEscolha.length} lugares fechados`} por escolha`, 'neu', frase);
  return ok('Tudo aberto', 'ok', frase);
}

/** As leituras que falharam, com a hora do que está na tela, e o que nem se consegue ler. */
function avisosDe(e: Entrada, hoje: string): string[] {
  const nome = new Map(e.lojas.map((l) => [l.id, l.nome]));
  const daLoja = (id: string): string => (e.lojas.length > 1 ? `${nome.get(id)}: ` : '');
  const falhas = new Map<string, LeituraNoQuadro>();
  for (const l of e.leituras.filter((x) => x.falhou && nome.has(x.lojaId))) {
    const k = `${l.lojaId}|${l.lugar}`;
    const antes = falhas.get(k);
    if (!antes || (l.lidoEm ?? '') < (antes.lidoEm ?? '')) falhas.set(k, l);
  }
  return [
    ...[...falhas.values()].map((l) => `${daLoja(l.lojaId)}${maiuscula(O[l.lugar])} não respondeu agora. ${l.lidoEm ? `O que está na tela é ${daLeitura(l.lidoEm, hoje)}.` : 'Ainda não consegui ler nada de lá.'}`),
    ...e.semLeitura.filter((s) => nome.has(s.lojaId)).map((s) => `${daLoja(s.lojaId)}${s.motivo}`),
  ];
}

/** O que as frases precisam saber além do achado: as lojas à vista, com o que está aberto em cada uma. */
export const contextoDe = (e: Pick<Entrada, 'lojas' | 'contexto'>): Contexto => ({
  ...e.contexto,
  lojas: new Map(e.lojas.map((l) => [l.id, { nome: l.nome, abertos: vendem(l.lugares) }])),
});

export function montarQuadro(e: Entrada): Quadro {
  const c = contextoDe(e);
  const hoje = dataNoFuso(c.agora);
  const comLoja = e.achados.filter((a) => c.lojas.has(a.lojaId));
  const grupos = new Map(agrupar(comLoja).map((g) => [g[0].id, g]));
  const pesoDe = (l: LinhaDaTela): number => {
    const [g] = grupos.get(l.id)!;
    const v = g.produtoId ? c.vendas(g.lojaId, g.produtoId) : null;
    return g.assunto === 'loja_fechada' ? g.visto.vendeNoTurno ?? 0 : v ? l.onde.reduce((n, a) => n + (v.por[a]?.quantidade ?? 0), 0) || v.total : 0;
  };
  // Do mais grave ao que pode esperar; no mesmo assunto, primeiro o que vende mais. O dia especial, pela data; o "de propósito", no fim.
  const linhas = [...grupos.values()]
    .map((g) => linhaDaTela(g as [Guardado, ...Guardado[]], c))
    .sort((a, b) =>
      Number(a.nivel === 'quieto') - Number(b.nivel === 'quieto') || ASSUNTOS.indexOf(a.assunto) - ASSUNTOS.indexOf(b.assunto)
      || (a.assunto === 'feriado' ? grupos.get(a.id)![0].alvo.localeCompare(grupos.get(b.id)![0].alvo) : pesoDe(b) - pesoDe(a))
      || a.nome.localeCompare(b.nome, 'pt-BR') || a.loja.localeCompare(b.loja, 'pt-BR') || APLICATIVOS.indexOf(a.onde[0]) - APLICATIVOS.indexOf(b.onde[0]) || a.id.localeCompare(b.id));

  const abertas = linhas.filter((l) => l.nivel !== 'quieto');
  const lidas = e.leituras.map((l) => l.lidoEm).filter((x): x is string => !!x).sort();
  const olhei = lidas.length ? lidas[lidas.length - 1] : null;
  const avisos = avisosDe(e, hoje);
  const [primeira] = abertas;
  return {
    presidente: c.presidente,
    titulo: e.lojas.length > 1 ? 'Todas as lojas' : e.lojas[0]?.nome ?? '',
    olhei: olhei ? quando(olhei, hoje) : null,
    faixa: faixaDe(primeira, primeira && grupos.get(primeira.id)![0], c),
    pedem: abertas.map((l) => pedido(l, grupos.get(l.id)![0], c)).filter((x): x is Pedido => !!x).slice(0, QUANTAS_PEDEM),
    agora: e.lojas.map((l) => lojaAgora(l, new Set(comLoja.filter((a) => a.lojaId === l.id && a.assunto === 'loja_fechada' && a.situacao === 'proposito').map((a) => a.aplicativo)))),
    dica: `${abertas.length ? plural(abertas.length, 'coisa para arrumar', 'coisas para arrumar') : 'Nada para arrumar'}. ${c.presidente ? 'Se o iFood ou a 99 não responderem, eu digo, e nada muda sozinho.' : NOTA_DO_GERENTE}`,
    avisos,
    tudoCerto: !abertas.length && !avisos.length && e.leituras.length > 0 && e.leituras.every((l) => l.lidoEm),
    nenhumAplicativo: !abertas.length && !e.semLeitura.length && e.lojas.every((l) => !l.ligados.length),
    aplicativos: APLICATIVOS.filter((a) => e.lojas.some((l) => l.ligados.includes(a)) || linhas.some((l) => l.onde.includes(a))).map((a) => ({ aplicativo: a, nome: NOME[a] })),
    perguntoEm: diaCurto(somarDias(hoje, DE_PROPOSITO_DIAS)),
    pausa: e.pausa,
    linhas,
  };
}

