import { aberturasDoDia, agoraEmSaoPaulo, aberturaDeAgora, especiaisDoTipo, somarDias, type DiaEspecialDoHorario } from '../../common/horario-da-data';
import type { LeituraDoAplicativo } from '../cardapio/situacao-no-aplicativo';
import { APLICATIVOS, chaveDe, type Achado, type Aplicativo, type Assunto, type Guardado, type Visto } from './achado';
import { compararHorarios, semanaDaLoja, semanaDoIfood } from './horario-no-aplicativo';

// O QUE ESTÁ DIFERENTE DO CADASTRO, pelas leituras que já existem. Cada função diz o que viu e o que CONFERIU: só o que foi conferido fecha um
// achado. "Não consegui ler" não confere nada, e por isso não abre nem fecha (V153). Funções puras: quem lê é o serviço.

export type AppDeEntrega = 'ifood' | '99food';
export const APPS_DE_ENTREGA: readonly AppDeEntrega[] = ['ifood', '99food'];

export type Ajuste = {
  lojaFechada: boolean;
  semEstoque: boolean;
  voltou: boolean;
  /** Em centavos: a partir de que diferença o preço vira achado (0 = qualquer uma). */
  limitePreco: number;
  horario: boolean;
  /** Quantos o produto precisa vender em 30 dias para a falta da foto virar achado. Nulo: não se confere a foto. */
  fotoVende: number | null;
};

/** Quanto tempo se espera antes de dizer que está errado: a pausa e a abertura levam alguns minutos para chegar ao aplicativo. */
export const ESPERA_DA_ABERTURA_MIN = 5;
export const ESPERA_DA_TV_MIN = 10;
/** A loja que fecha daqui a pouco não vira achado: não dá tempo de arrumar. */
const PERTO_DE_FECHAR_MIN = 10;
/** A TV que não lê o Regem há mais que isto está desligada: não se sabe o que ela mostra. */
export const TV_CALADA_HORAS = 12;
/** O uso do acesso da TV se grava no máximo uma vez por minuto: a leitura colada na pausa pode não ter ficado registrada. */
const PASSO_DO_USO_MS = 60_000;
/** O dia especial entra na lista com esta antecedência. */
export const DIAS_ANTES_DO_FERIADO = 14;
/** "Voltou ao estoque às 10:05" só se diz de uma volta recente. */
const VOLTA_RECENTE_DIAS = 7;
/** O aplicativo aceita a foto na hora e leva até um dia para mostrar: a leitura de antes disso não diz que ela falta. */
const ESPERA_DA_FOTO_MS = 24 * 3_600_000;

export type Percebido = {
  achados: Achado[];
  /** Este alvo foi conferido, com leitura que valha? */
  cobre: (a: Pick<Achado, 'aplicativo' | 'assunto' | 'alvo'>) => boolean;
  /** Não é hora de estar errado (loja fechada, pausa do Regem, dia especial): fecha o que pedia alguém, e não mostra que ficou certo. */
  semMostrarOCerto?: true;
};
const NADA: Percebido = { achados: [], cobre: () => false };

const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : Number.NaN);
const minutos = (de: number, ate: number): number => (ate - de) / 60_000;

export type ProdutoNoRegem = {
  id: string;
  nome: string;
  ativo: boolean;
  esgotado: boolean;
  /** Quando a pausa do estoque nesta loja mudou pela última vez: acabou, ou voltou. */
  estoqueMudouEm: string | null;
  /** Tirado de venda por segurança, ele ou uma parte do combo: só o PIN o devolve. */
  foraDeVenda: boolean;
  /** Os canais pausados à mão, e desde quando (nulo = sem registro). */
  canais: Readonly<Partial<Record<Aplicativo, string | null>>>;
  marcado: Readonly<Record<AppDeEntrega, boolean>>;
  /** A última mudança no cadastro ou no estoque: leitura de antes dela não diz nada deste produto. */
  mexidoEm: string;
  temFoto: boolean;
  /** Quantos vendeu em 30 dias, somando os lugares todos. */
  vendeu: number;
};

/** Um item do aplicativo que está ligado, pelo código, a um só produto do Regem. Preço em centavos. */
export type ItemNoApp = {
  produtoId: string;
  chave: string;
  pausado: boolean;
  noRegem: number | null;
  noApp: number | null;
  /** A pessoa disse que o preço diferente é de propósito. */
  ignorado: boolean;
  /** Nulo: a leitura é de antes de se guardar a foto. */
  semFoto: boolean | null;
};
/** `duvida`: os produtos que o aplicativo tem, e que não se sabe qual linha é (código repetido). Deles nada se conclui. */
export type CardapioNoApp = { lidoEm: string; itens: ItemNoApp[]; duvida: readonly string[] };
/** O último envio de cada coisa ao aplicativo: na fila, ou quando saiu. `foi`: ele respondeu que está como o Regem mandou. */
export type Envio = { indo: boolean; em: string; foi?: boolean };
export type Envios = ReadonlyMap<string, Envio>;
export const chaveDoEnvio = (app: AppDeEntrega, produtoId: string, oQue: 'pausa' | 'preco' | 'foto'): string => `${app}|${produtoId}|${oQue}`;

/** O produto se vende nesta loja, tirando a pausa por canal? */
const vende = (p: ProdutoNoRegem): boolean => p.ativo && !p.esgotado && !p.foraDeVenda;
const pausadoAMao = (p: ProdutoNoRegem, app: Aplicativo): boolean => app in p.canais;

/**
 * O CARDÁPIO de um aplicativo contra o do Regem: o que está à venda sem dever, o que segue pausado, o preço e a foto. O produto que mudou depois
 * da leitura, ou que tem envio a caminho, fica para a leitura seguinte.
 */
export function perceberNoCardapio(app: AppDeEntrega, cardapio: CardapioNoApp | null, produtos: ReadonlyMap<string, ProdutoNoRegem>, envios: Envios, a: Ajuste, agora: Date): Percebido {
  if (!cardapio) return NADA;
  const lido = ms(cardapio.lidoEm);
  const parado = (p: ProdutoNoRegem, oQue: 'pausa' | 'preco' | 'foto'): boolean => {
    const e = envios.get(chaveDoEnvio(app, p.id, oQue));
    const espera = oQue === 'foto' && e?.foi ? ESPERA_DA_FOTO_MS : 0;
    return ms(p.mexidoEm) <= lido && (!e || (!e.indo && ms(e.em) + espera <= lido));
  };
  const achados: Achado[] = [];
  const conferidos = new Set<string>();
  const vistos = new Set<string>();
  const confere = (assunto: Assunto, p: ProdutoNoRegem) => conferidos.add(chaveDe({ aplicativo: app, assunto, alvo: p.id }));
  const achou = (assunto: Assunto, p: ProdutoNoRegem, visto: Visto, situacao: Achado['situacao'] = 'aberto') =>
    achados.push({ aplicativo: app, assunto, alvo: p.id, produtoId: p.id, situacao, visto: { nome: p.nome, ...visto }, leituraEm: cardapio.lidoEm });

  for (const i of cardapio.itens) {
    const p = produtos.get(i.produtoId);
    if (!p || vistos.has(p.id)) continue;
    vistos.add(p.id);
    if (parado(p, 'pausa') && p.marcado[app]) {
      confere('fora_de_venda', p);
      confere('sem_estoque', p);
      // O canal pausado à mão é outra conta (`perceberPausaEsquecida`): quem pausou sabe por quê.
      if (!pausadoAMao(p, app)) confere('voltou', p);
      if (!i.pausado && p.foraDeVenda) achou('fora_de_venda', p, { porque: 'tirado' });
      else if (!i.pausado && p.ativo && a.semEstoque && p.esgotado) achou('sem_estoque', p, { porque: 'estoque', desde: p.estoqueMudouEm });
      else if (!i.pausado && p.ativo && a.semEstoque && pausadoAMao(p, app)) achou('sem_estoque', p, { porque: 'canal', desde: p.canais[app] ?? null });
      else if (i.pausado && a.voltou && vende(p) && !pausadoAMao(p, app)) {
        const volta = p.estoqueMudouEm && agora.getTime() - ms(p.estoqueMudouEm) <= VOLTA_RECENTE_DIAS * 864e5 ? p.estoqueMudouEm : null;
        achou('voltou', p, { porque: volta ? 'estoque' : 'canal', desde: volta });
      }
    }
    if (parado(p, 'preco') && p.marcado[app]) {
      confere('preco', p);
      const dif = i.noRegem !== null && i.noApp !== null ? Math.abs(i.noRegem - i.noApp) : 0;
      if (p.ativo && dif > 0 && dif >= a.limitePreco) achou('preco', p, { noRegem: i.noRegem!, noApp: i.noApp!, chave: i.chave }, i.ignorado ? 'proposito' : 'aberto');
    }
    if (i.semFoto !== null && parado(p, 'foto')) {
      // Com menos vendas que o limite, a linha que já existe fica: a venda de 30 dias oscila, e a foto continua faltando.
      if (!i.semFoto || !p.ativo || a.fotoVende === null) confere('foto', p);
      else if (p.vendeu >= a.fotoVende) achou('foto', p, {});
    }
  }
  const duvida = new Set(cardapio.duvida);
  // Depois da leitura, o aplicativo respondeu que ficou como o Regem mandou: a resposta dele vale tanto quanto ler de novo.
  const respondeu = (x: Pick<Achado, 'assunto' | 'alvo'>): boolean => {
    const oQue = DO_CARDAPIO[x.assunto];
    const e = oQue && envios.get(chaveDoEnvio(app, x.alvo, oQue));
    const p = produtos.get(x.alvo);
    return !!e && !!e.foi && !e.indo && ms(e.em) > lido && (!p || ms(p.mexidoEm) <= ms(e.em));
  };
  return {
    achados,
    // O item que saiu do aplicativo, ou o produto que saiu do cadastro, não tem mais o que arrumar.
    cobre: (x) =>
      x.aplicativo === app && (conferidos.has(chaveDe(x)) || respondeu(x) || (!!DO_CARDAPIO[x.assunto] && !vistos.has(x.alvo) && !duvida.has(x.alvo) && saiu(produtos.get(x.alvo), lido))),
  };
}
/** Os assuntos que saem do cardápio do aplicativo, e o envio que arruma cada um. */
export const DO_CARDAPIO: Readonly<Partial<Record<Assunto, 'pausa' | 'preco' | 'foto'>>> = { fora_de_venda: 'pausa', sem_estoque: 'pausa', voltou: 'pausa', preco: 'preco', foto: 'foto' };
const saiu = (p: ProdutoNoRegem | undefined, lido: number): boolean => !p || ms(p.mexidoEm) <= lido;

/**
 * A PAUSA ESQUECIDA: alguém pausou um lugar à mão enquanto o produto estava em falta, o produto voltou e o lugar seguiu pausado. Sai só do
 * Regem, e é como o totem entra nesta conta. A pausa feita com o produto à venda é escolha de quem fez: não vira achado.
 */
export function perceberPausaEsquecida(produtos: ReadonlyMap<string, ProdutoNoRegem>, guardados: readonly Guardado[], a: Ajuste): Percebido {
  const jaEsperava = new Set(guardados.filter((g) => g.assunto === 'voltou' && g.situacao !== 'mudei').map(chaveDe));
  const achados: Achado[] = [];
  for (const p of produtos.values())
    for (const aplicativo of APLICATIVOS) {
      if (!pausadoAMao(p, aplicativo) || !p.ativo || !a.voltou) continue;
      const desde = p.estoqueMudouEm;
      const achado = { aplicativo, assunto: 'voltou' as const, alvo: p.id, produtoId: p.id, leituraEm: p.mexidoEm, visto: { nome: p.nome, porque: 'estoque' as const, desde } };
      const [pausou, mudou] = [ms(p.canais[aplicativo]), ms(desde)];
      // Tirado de venda, só espera: quem o devolve é o PIN, e nenhum "Religar" o alcança enquanto isso.
      if (p.esgotado || p.foraDeVenda) {
        if (pausou >= mudou || jaEsperava.has(chaveDe(achado))) achados.push({ ...achado, situacao: 'espera' });
      } else if (jaEsperava.has(chaveDe(achado)) && !(pausou > mudou)) achados.push({ ...achado, situacao: 'aberto' });
    }
  return {
    achados,
    // Do iFood e da 99 sem a pausa à mão, quem confere é a leitura do cardápio deles.
    cobre: (x) => {
      const p = produtos.get(x.alvo);
      return x.assunto === 'voltou' && (!p || pausadoAMao(p, x.aplicativo) || x.aplicativo === 'gogem' || x.aplicativo === 'regemboard');
    },
  };
}

/** A TV: o produto saiu de venda no Regem, e ela ainda não leu o Regem depois disso. `leuEm` nulo: não há TV, ou ela nunca leu. */
export function perceberNaTv(produtos: ReadonlyMap<string, ProdutoNoRegem>, leuEm: string | null, agora: Date): Percebido {
  if (!leuEm) return { achados: [], cobre: (x) => x.aplicativo === 'regemboard' && x.assunto !== 'voltou' };
  const calada = agora.getTime() - ms(leuEm) > TV_CALADA_HORAS * 3_600_000;
  const saiuEm = (p: ProdutoNoRegem): string | null =>
    !p.ativo ? null : p.foraDeVenda || p.esgotado ? p.estoqueMudouEm : pausadoAMao(p, 'regemboard') ? p.canais.regemboard ?? null : null;
  const errada = (p: ProdutoNoRegem): boolean => {
    const desde = saiuEm(p);
    return desde !== null && ms(desde) - ms(leuEm) > PASSO_DO_USO_MS && minutos(ms(desde), agora.getTime()) >= ESPERA_DA_TV_MIN;
  };
  return {
    achados: calada
      ? []
      : [...produtos.values()].filter(errada).map((p) => ({
          aplicativo: 'regemboard' as const, assunto: p.foraDeVenda ? ('fora_de_venda' as const) : ('tv' as const), alvo: p.id, produtoId: p.id, situacao: 'aberto' as const,
          visto: { nome: p.nome, desde: saiuEm(p), leuEm, porque: p.foraDeVenda ? ('tirado' as const) : p.esgotado ? ('estoque' as const) : ('canal' as const) }, leituraEm: leuEm,
        })),
    cobre: (x) => {
      if (x.aplicativo !== 'regemboard' || (x.assunto !== 'tv' && x.assunto !== 'fora_de_venda')) return false;
      const p = produtos.get(x.alvo);
      // Voltou a vender no Regem, ou a TV já leu depois da pausa: não há mais o que tirar.
      return !p || !errada(p);
    },
  };
}

export type RelogioDaLoja = {
  /** O horário de entrega da semana, e os dias especiais em volta de hoje. */
  semana: readonly any[];
  especiais: readonly DiaEspecialDoHorario[];
  /** Os aplicativos em que a pausa do Regem está valendo. */
  pausados: ReadonlySet<AppDeEntrega>;
};
const min = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** Em que abertura a loja está, há quantos minutos abriu e quantos faltam para fechar. Nulo: fechada, ou sem horário cadastrado. */
export function aberturaAgora(r: Pick<RelogioDaLoja, 'semana' | 'especiais'>, agora: Date): { abre: string; fecha: string; dia: string; ha: number; falta: number } | null {
  const a = aberturaDeAgora(r.semana, especiaisDoTipo(r.especiais, 'entrega'), agora);
  if (!a || a === 'dia_inteiro') return null;
  const { dia, hhmm } = agoraEmSaoPaulo(agora);
  const [m, abre, fecha] = [min(hhmm), min(a.abre), min(a.fecha)];
  const deOntem = fecha <= abre && m <= fecha;
  return { ...a, dia: deOntem ? somarDias(dia, -1) : dia, ha: deOntem ? m + 1440 - abre : m - abre, falta: fecha <= abre && !deOntem ? fecha + 1440 - m : fecha - m };
}

/**
 * A LOJA FECHADA na hora de abrir. A pausa que o Regem pôs e o dia especial não são erro: com eles a loja não deve estar aberta, e o achado
 * que havia fecha. Aberta há menos de 5 minutos, ou sem leitura do aplicativo, não se conclui nada.
 */
export function perceberLojaFechada(app: AppDeEntrega, leitura: LeituraDoAplicativo | null, r: RelogioDaLoja, a: Ajuste, agora: Date): Percebido {
  const cobre: Percebido['cobre'] = (x) => x.aplicativo === app && x.assunto === 'loja_fechada';
  const aberta = aberturaAgora(r, agora);
  if (!a.lojaFechada || !aberta || r.pausados.has(app)) return { achados: [], cobre, semMostrarOCerto: true };
  if (aberta.ha < ESPERA_DA_ABERTURA_MIN || aberta.falta < PERTO_DE_FECHAR_MIN || !leitura) return NADA;
  // A leitura de antes de a loja abrir diz "fechada" com razão.
  const abriuEm = agora.getTime() - aberta.ha * 60_000;
  if (ms(leitura.em) < abriuEm + ESPERA_DA_ABERTURA_MIN * 60_000 - 59_000) return NADA;
  if (leitura.situacao === 'aberta') return { achados: [], cobre };
  return {
    achados: [{
      aplicativo: app, assunto: 'loja_fechada', alvo: 'loja', produtoId: null, situacao: 'aberto', leituraEm: leitura.em,
      visto: { dia: aberta.dia, deviaAbrir: aberta.abre, fecha: aberta.fecha, la: leitura.situacao, motivoLa: leitura.motivo, ateLa: leitura.ate },
    }],
    cobre,
  };
}

/** O horário da semana no iFood. O da 99 não se lê. */
export function perceberHorario(lido: { em: string; turnos: unknown } | null, semana: unknown, a: Ajuste): Percebido {
  const cobre: Percebido['cobre'] = (x) => x.aplicativo === 'ifood' && x.assunto === 'horario';
  const daLoja = semanaDaLoja(semana);
  if (!a.horario || !daLoja) return { achados: [], cobre };
  const doApp = lido ? semanaDoIfood(lido.turnos) : null;
  if (!lido || !doApp) return NADA;
  const c = compararHorarios(daLoja, doApp);
  if (c.igual) return { achados: [], cobre };
  return {
    achados: [{ aplicativo: 'ifood', assunto: 'horario', alvo: 'semana', produtoId: null, situacao: 'aberto', visto: { frase: c.frase, dias: c.dias }, leituraEm: lido.em }],
    cobre,
  };
}

/**
 * O DIA ESPECIAL que o iFood não sabe. Ele não deixa ler nem mudar o feriado por fora do Portal: o achado nasce do cadastro da loja. No dia,
 * depois de a loja fechar, a leitura da situação diz se o aviso chegou lá: aberto depois da hora, a linha volta.
 */
export function perceberFeriado(r: RelogioDaLoja, leitura: LeituraDoAplicativo | null, pausoSozinho: boolean, a: Ajuste, agora: Date): Percebido {
  const { dia: hoje } = agoraEmSaoPaulo(agora);
  const limite = somarDias(hoje, DIAS_ANTES_DO_FERIADO);
  const especiais = especiaisDoTipo(r.especiais, 'entrega');
  const achados: Achado[] = [];
  for (const e of especiais) {
    const ate = e.dataFim ?? e.data;
    if (!a.horario || e.funcionamento === 'normal' || e.data > limite || ate < hoje) continue;
    const olhado = e.data > hoje ? e.data : hoje;
    const [nele, deSempre] = [aberturasDoDia(r.semana, [e], olhado), aberturasDoDia(r.semana, [], olhado)];
    if (nele === 'dia_inteiro' || deSempre === 'dia_inteiro' || JSON.stringify(nele) === JSON.stringify(deSempre)) continue;
    const seguiuAberta = e.data <= hoje && !r.pausados.has('ifood') && leitura?.situacao === 'aberta' && !aberturaAgora(r, agora) && fechouAntes(nele, deSempre, leitura.em, hoje);
    achados.push({
      aplicativo: 'ifood', assunto: 'feriado', alvo: e.data, produtoId: null, situacao: 'aberto',
      leituraEm: seguiuAberta ? leitura.em : new Date(`${hoje}T00:00:00-03:00`).toISOString(),
      visto: {
        nome: e.nome, dia: e.data, ate: e.dataFim && e.dataFim !== e.data ? e.dataFim : null, fechaTudo: !nele.length, abre: nele[0]?.abre ?? null, fecha: nele[nele.length - 1]?.fecha ?? null,
        fechaDeSempre: deSempre[deSempre.length - 1]?.fecha ?? null, pausoSozinho: pausoSozinho && e.pausarCanais === true, ...(seguiuAberta ? { seguiuAberta } : {}),
      },
    });
  }
  return { achados, cobre: (x) => x.aplicativo === 'ifood' && x.assunto === 'feriado' };
}
/** A leitura é de depois de a loja fechar no dia especial, e de uma hora em que ela costuma estar aberta? */
function fechouAntes(nele: { abre: string; fecha: string }[], deSempre: { abre: string; fecha: string }[], lidaEm: string, hoje: string): boolean {
  const { dia, hhmm } = agoraEmSaoPaulo(new Date(lidaEm));
  if (dia !== hoje) return false;
  const m = min(hhmm);
  const fim = nele.length ? min(nele[nele.length - 1].fecha) : 0;
  return m >= fim + ESPERA_DA_ABERTURA_MIN && deSempre.some((s) => m >= min(s.abre) + ESPERA_DA_ABERTURA_MIN && (min(s.fecha) <= min(s.abre) || m < min(s.fecha)));
}

export type Mudancas = {
  novos: Achado[];
  /** O que já estava guardado e mudou de situação ou do que se viu. `reabre`: voltou a pedir alguém, e o "desde" recomeça. */
  mudar: { id: string; situacao: Guardado['situacao']; visto: Visto; leituraEm: string; reabre: boolean }[];
  fechar: string[];
};

/** O dia da loja em que a pessoa disse "é de propósito" ainda vale? */
export const quietoVale = (g: Pick<Guardado, 'quietoAte' | 'quietoEm'>, hoje: string): boolean => g.quietoEm !== null && (g.quietoAte === null || g.quietoAte >= hoje);

/** O que gravar, comparando o que está guardado com o que se percebeu agora. Nada que não foi conferido fecha. */
export function reconciliar(guardados: readonly Guardado[], percebidos: readonly Percebido[], hoje: string): Mudancas {
  const agora = new Map(percebidos.flatMap((p) => p.achados).map((a) => [chaveDe(a), a]));
  const m: Mudancas = { novos: [], mudar: [], fechar: [] };
  const existe = new Set<string>();
  for (const g of guardados) {
    const k = chaveDe(g);
    existe.add(k);
    const a = agora.get(k);
    // "Hoje não abre" é desta abertura: dito depois da meia-noite, não cala a da noite que vem.
    const outraAbertura = g.assunto === 'loja_fechada' && g.quietoAte !== null && !!a && a.visto.dia !== g.visto.dia;
    const quieto = quietoVale(g, hoje) && !outraAbertura;
    if (!a) {
      // "Hoje não" vale até o fim do dia, mesmo que a loja feche no intervalo ou o produto acabe e volte.
      if (quieto && g.quietoAte === hoje) continue;
      // "Até eu dizer": a loja não usa este aplicativo por enquanto. A noite, a pausa e o dia especial não desfazem a escolha; só ela aberta lá.
      const porEscolha = quieto && g.assunto === 'loja_fechada';
      if (percebidos.some((p) => p.cobre(g) && !(porEscolha && p.semMostrarOCerto))) m.fechar.push(g.id);
      continue;
    }
    let situacao: Guardado['situacao'] = a.situacao;
    // O "de propósito" do preço mora em "Conferir com os apps": quem o leu já disse se ele vale.
    if (a.assunto !== 'preco' && a.situacao === 'aberto') {
      if (quieto) situacao = 'proposito';
      else if (g.situacao === 'mudei' && !desmentido(g, a)) situacao = 'mudei';
    }
    const visto = { ...a.visto, ...guardaDoAntigo(g, a) };
    if (situacao !== g.situacao || !mesmoVisto(visto, g.visto) || a.leituraEm !== g.leituraEm)
      m.mudar.push({ id: g.id, situacao, visto, leituraEm: a.leituraEm, reabre: situacao === 'aberto' && g.situacao !== 'aberto' });
  }
  for (const [k, a] of agora) if (!existe.has(k)) m.novos.push(a);
  return m;
}
/** O `jsonb` devolve as chaves noutra ordem, e o que é `undefined` não vai para o banco. */
const semOrdem = (_: string, v: unknown): unknown =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v;
const mesmoVisto = (a: Visto, b: Visto): boolean => JSON.stringify(a, semOrdem) === JSON.stringify(b, semOrdem);
/** A pessoa disse que mudou, e uma leitura de depois disso mostra que não. */
const desmentido = (g: Guardado, a: Achado): boolean =>
  a.assunto === 'feriado' ? a.visto.seguiuAberta === true : ms(a.leituraEm) > ms(g.mudeiEm) + (a.assunto === 'foto' ? ESPERA_DA_FOTO_MS : 0);
/** O que se calculou uma vez, quando o achado nasceu, e a leitura seguinte não traz. */
function guardaDoAntigo(g: Guardado, a: Achado): Visto {
  if (a.assunto === 'loja_fechada' && g.visto.dia === a.visto.dia && g.visto.deviaAbrir === a.visto.deviaAbrir) return { vendeNoTurno: g.visto.vendeNoTurno };
  if (a.assunto === 'horario' && a.visto.perdidos === undefined) return { perdidos: g.visto.perdidos };
  return {};
}
