import { dataNoFuso, horaNoFuso } from '../../common/data';
import { diaCurto, diaDaSemanaDe, somarDias } from '../../common/horario-da-data';
import { formatarReais } from '../../util/dinheiro';
import { ehEla, junta, maiuscula, NA_FRASE, nivelDo, NO, NOME, O, plural, type Aplicativo, type Assunto, type Guardado, type Lugar, type Nivel } from './achado';
import { faixasIguais, nomeDoDia } from './horario-no-aplicativo';
import { ESPERA_DA_ABERTURA_MIN } from './perceber';

// UM ACHADO COMO A TELA O MOSTRA: o que está errado, quanto pesa, a gaveta e o que dá para fazer. Aqui se decide o que cada pessoa vê: valor em
// reais só sai para o presidente (AP-15), e quem não é ele nem recebe o campo. Funções puras.

export type AcaoDaLinha =
  | 'abrir' | 'pausar' | 'religar' | 'tirar_da_tv' | 'acertar_preco' | 'por_foto' | 'de_proposito' | 'hoje_nao_abre' | 'deixar_pausado' | 'ja_mudei' | 'copiar_passos' | 'voltar_a_avisar' | 'ver_estoque' | 'pedir';
export type Botao = { acao: AcaoDaLinha; rotulo: string; principal?: true };
export type Vitrine = { titulo: string; valor: string; sub: string | null };
export type Parte = { titulo: string; pares?: [rotulo: string, valor: string][]; pontos?: string[]; passos?: string[]; texto?: string; previa?: { hoje: Vitrine[]; depois: Vitrine[] } };

/** "A loja não abre hoje?": o que dá para responder. `pin`: pede o PIN de aprovação. */
export type Escolha = { quando: 'hoje' | 'ate_eu_dizer' | 'nunca'; titulo: string; texto: string; pin?: true };
/** O que a pessoa pediu e o aplicativo ainda não respondeu, ou recusou. */
export type Andamento = { como: 'indo' | 'nao_deu'; frase: string };

/** O que só o presidente acerta, e quem está na loja pode pedir a ele. */
export const O_QUE_SE_PEDE: readonly Assunto[] = ['preco', 'foto', 'horario'];
/** Sem resposta depois disto, dá para pedir de novo. */
export const DIAS_DO_PEDIDO = 7;
export type Pediu = { id: string | null; nome: string | null; em: string };
/** O primeiro nome de quem fez; "Você" para quem está olhando. */
export const quemFoi = (p: { id: string | null; nome: string | null } | null, colaboradorId: string | null): string =>
  p?.id && p.id === colaboradorId ? 'Você' : p?.nome?.trim().split(/\s+/)[0] || 'Alguém';

/** Quanto o produto vende em cada aplicativo, em 30 dias: a quantidade e o preço dele lá. */
export type VendaNoApp = { quantidade: number; centavos: number };
export type VendasDoProduto = { total: number; por: Partial<Record<Aplicativo, VendaNoApp>> };

export type LinhaDaTela = {
  /** O primeiro dos achados desta linha: é por ele que a tela a reconhece. */
  id: string;
  ids: string[];
  assunto: Guardado['assunto'];
  nivel: Nivel | 'quieto';
  lojaId: string;
  loja: string;
  produtoId: string | null;
  nome: string;
  onde: Aplicativo[];
  ondeTexto: string;
  errado: string;
  /** `escondido`: o peso é em dinheiro, e quem olha não é o presidente. */
  peso: { texto: string; escondido?: true };
  andamento: Andamento | null;
  gaveta: { tom: 'crit' | 'warn' | 'info'; frase: string; partes: Parte[]; botoes: Botao[] };
  /** Só na loja fechada. */
  escolhas?: Escolha[];
  /** Só no que se muda no Portal: como o Regem confere depois do "Já mudei". */
  comoConfiro?: string;
  /** O que a pessoa está vendo, para a ação recusar se mudou no meio. Preço só para o presidente. */
  visto: { noRegem?: number; noApp?: number; temFoto?: boolean };
};

export type Contexto = {
  agora: Date;
  presidente: boolean;
  colaboradorId: string | null;
  lojas: ReadonlyMap<string, { nome: string; abertos: Lugar[] }>;
  vendas: (lojaId: string, produtoId: string) => VendasDoProduto | null;
  andamento: (g: readonly Guardado[]) => Andamento | null;
  /** Quem disse "é de propósito", pelo id do achado. */
  quemDisse: (id: string) => { id: string | null; nome: string | null } | null;
  temFoto: (produtoId: string) => boolean;
  /** O "Pedir ao presidente": em que loja ele chega a alguém, e o pedido que ainda vale. */
  pedido?: { pode: (lojaId: string) => boolean; de: (id: string) => Pediu | null };
  /** A próxima vez que a loja abre, depois deste dia. */
  proximaAbertura: (lojaId: string, depoisDe: string) => { dia: string; abre: string } | null;
};

/** Menos que isto em 30 dias não dá conta de quanto se perde: a tela diz a quantidade, sem inventar valor. */
export const VENDA_QUE_BASTA = 4;
export const NOTA_DO_GERENTE = 'Preço, horário e foto são com o presidente.';

export const emReais = formatarReais;
const nos = (apps: readonly Lugar[]): string => junta(apps.map((a) => NO[a]));
const hojeDe = (c: Contexto): string => dataNoFuso(c.agora);
/** "às 10:20" se foi hoje; "em 09/01", senão. */
export function quando(iso: string, hoje: string): string {
  const d = new Date(iso);
  const dia = dataNoFuso(d);
  return dia === hoje ? `às ${horaNoFuso(d)}` : `em ${diaCurto(dia)}`;
}
/** "na leitura das 11:08", "na leitura de 09/01". */
export const daLeitura = (iso: string, hoje: string): string => quando(iso, hoje).replace(/^às /, 'das ').replace(/^em /, 'de ');
export const diaComNome = (dia: string, hoje: string): string => `${nomeDoDia(diaDaSemanaDe(dia))}, ${diaCurto(dia)}${dia.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${dia.slice(0, 4)}`}`;
export function falta(dia: string, hoje: string): string {
  const n = Math.round((Date.parse(`${dia}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 864e5);
  return n <= 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`;
}
/** O nome do turno em que a loja abre, para dizer quanto ela costuma vender nele. */
export function turnoDe(abre: string): { nome: string; artigo: string; ate: string } {
  if (abre < '10:00') return { nome: 'manhã', artigo: 'a', ate: '11:00' };
  if (abre < '15:00') return { nome: 'almoço', artigo: 'o', ate: '16:00' };
  return { nome: 'noite', artigo: 'a', ate: '23:59' };
}
const numA = (dia: string): string => ([0, 6].includes(diaDaSemanaDe(dia)) ? 'Num' : 'Numa');

const LA: Record<NonNullable<Guardado['visto']['la']>, [ele: string, ela: string]> = {
  fechada: ['Fechada', 'Fechada'], pausada: ['Pausada', 'Pausada'], fora_do_horario: ['Fora do horário', 'Fora do horário'], indisponivel: ['Desligada do aplicativo', 'Desligada do aplicativo'],
};

type Dito = Pick<LinhaDaTela, 'nome' | 'errado'> & { peso: LinhaDaTela['peso']; partes: Parte[]; botoes: Botao[] };
type Grupo = readonly [Guardado, ...Guardado[]];
const peso = (texto: string): LinhaDaTela['peso'] => ({ texto });
const emDinheiro = (c: Contexto, texto: string): LinhaDaTela['peso'] => (c.presidente ? { texto } : { texto: 'Com o presidente', escondido: true });
const botao = (acao: AcaoDaLinha, rotulo: string, principal = false): Botao => (principal ? { acao, rotulo, principal: true } : { acao, rotulo });
const porque = (pares: [string, string][]): Parte => ({ titulo: 'O que está errado', pares });
/** "Pausar nos dois", "Religar nos três": um lugar só leva o nome dele. */
const emTodos = (verbo: string, apps: readonly Aplicativo[]): string => (apps.length === 1 ? `${verbo} ${NO[apps[0]]}` : `${verbo} nos ${['', '', 'dois', 'três', 'quatro'][apps.length]}`);

function lojaFechada([g]: Grupo, c: Contexto, quieto: boolean): Dito {
  const { visto: v } = g;
  const [app, loja, hoje] = [g.aplicativo, c.lojas.get(g.lojaId), hojeDe(c)];
  const la = LA[v.la ?? 'fechada'][ehEla(app) ? 1 : 0];
  const turno = turnoDe(v.deviaAbrir ?? '11:00');
  const vende = v.vendeNoTurno ?? null;
  const abertos = (loja?.abertos ?? []).filter((x) => x !== app);
  const pares: [string, string][] = [
    ['No cadastro', `Abre às ${v.deviaAbrir} ${diaDoSemanal(v.dia ?? hoje)}`],
    [maiuscula(NO[app]), `${la}${v.ateLa ? ` até ${horaNoFuso(new Date(v.ateLa))}` : ''}, na leitura ${daLeitura(g.leituraEm, hoje)}`],
  ];
  if (v.motivoLa) pares.push(['O motivo que aparece lá', maiuscula(v.motivoLa)]);
  if (abertos.length) pares.push(['Nos outros', abertosEmFrase(abertos)]);
  if (c.presidente && vende) pares.push([`${numA(v.dia ?? hoje)} ${nomeDoDia(diaDaSemanaDe(v.dia ?? hoje))}`, `${maiuscula(turno.artigo)} ${turno.nome} vende ${emReais(vende)} ${NO[app]}`]);
  if (quieto) return { nome: 'A loja está fechada', errado: porEscolha(g) ? naoUsa(app) : 'Hoje a loja não abre lá', peso: peso(''), partes: [porque(pares.slice(0, 2))], botoes: [] };
  const pode = v.la === 'indisponivel'
    ? [`A ligação da loja com ${O[app]} caiu.`]
    : app === 'ifood'
      ? ['Alguém pausou no programa do iFood e esqueceu.', 'O programa do iFood está fechado no computador da loja.']
      : v.la === 'fora_do_horario'
        ? ['O horário da loja na 99 é outro.']
        : ['Alguém fechou a loja no aplicativo da 99 e esqueceu.'];
  return {
    nome: 'A loja está fechada',
    errado: v.la === 'pausada' ? `Está pausada${v.ateLa ? ` até ${horaNoFuso(new Date(v.ateLa))}` : ''}, e não foi pelo Regem` : `Devia ter aberto às ${v.deviaAbrir}`,
    peso: vende ? emDinheiro(c, `${emReais(vende)} ${turno.artigo === 'o' ? 'no' : 'na'} ${turno.nome}`) : peso('Nenhum pedido entra por lá'),
    partes: [porque(pares), { titulo: 'O que pode ser', pontos: pode }],
    // Fora do horário de lá, ou com a ligação caída, não há o que abrir por aqui.
    botoes: [...(v.la === 'indisponivel' || v.la === 'fora_do_horario' ? [] : [botao('abrir', `Abrir ${NO[app]}`, true)]), botao('hoje_nao_abre', 'Hoje não abre')],
  };
}
/** "segundas", "sábados": com "às" ou "aos". */
export function nosDias(dia: string): string {
  const d = diaDaSemanaDe(dia);
  return `${d === 0 || d === 6 ? 'aos' : 'às'} ${nomeDoDia(d)}s`;
}
function escolhasDe(g: Guardado, c: Contexto): Escolha[] {
  const [hoje, dia, app] = [hojeDe(c), g.visto.dia ?? hojeDe(c), g.aplicativo];
  const proxima = c.proximaAbertura(g.lojaId, dia);
  const quando = !proxima ? null : proxima.dia === hoje ? 'Hoje' : proxima.dia === somarDias(hoje, 1) ? 'Amanhã' : maiuscula(diaDoSemanal(proxima.dia));
  return [
    { quando: 'hoje', titulo: 'Só hoje', texto: quando ? `${quando} eu confiro de novo às ${proxima!.abre}` : 'Confiro de novo quando ela abrir' },
    { quando: 'ate_eu_dizer', titulo: 'Até eu dizer', texto: `${naoUsa(app)}. Volto a olhar quando ela abrir lá, ou quando você disser` },
    ...(c.presidente ? [{ quando: 'nunca' as const, titulo: `Nunca ${nosDias(dia)}`, texto: 'Mudo o horário da loja, depois do seu PIN', pin: true as const }] : []),
  ];
}

/** "Até eu dizer": a loja fica fechada naquele aplicativo por escolha, sem data para acabar. */
export const porEscolha = (g: Pick<Guardado, 'assunto' | 'situacao' | 'quietoAte'>): boolean => g.assunto === 'loja_fechada' && g.situacao === 'proposito' && g.quietoAte === null;
export const naoUsa = (app: Aplicativo): string => `Por enquanto a loja não usa ${O[app]}`;
const diaDoSemanal = (dia: string): string => `${[0, 6].includes(diaDaSemanaDe(dia)) ? 'no' : 'na'} ${nomeDoDia(diaDaSemanaDe(dia))}`;
/** "A 99 e o cardápio digital estão abertos". */
export const abertosEmFrase = (l: readonly Lugar[]): string =>
  `${maiuscula(junta(l.map((x) => O[x])))} ${l.length > 1 ? 'estão abertos' : ehEla(l[0]) ? 'está aberta' : 'está aberto'}`;

function semVender(g: Grupo, c: Contexto): Dito {
  const [{ visto: v, assunto }, apps, hoje] = [g[0], g.map((x) => x.aplicativo), hojeDe(c)];
  const tirado = assunto === 'fora_de_venda';
  const acabou = v.porque === 'estoque';
  const pares: [string, string][] = [
    tirado ? ['No Regem', 'Foi tirado de venda, e só volta com o PIN'] : acabou ? ['No estoque', v.desde ? `Acabou ${quando(v.desde, hoje)}` : 'Acabou'] : ['No Regem', v.desde ? `Pausado ${quando(v.desde, hoje)}` : 'Pausado'],
    [maiuscula(nos(apps)), 'À venda'],
  ];
  if (tirado || acabou) pares.push(['No salão', 'Já saiu do PDV']);
  return {
    nome: v.nome ?? 'Produto',
    errado: tirado ? 'Foi tirado de venda, e continua à venda' : acabou ? `Acabou${v.desde ? ` ${quando(v.desde, hoje)}` : ''} e continua à venda` : 'Está pausado no Regem, e continua à venda',
    peso: peso(tirado ? 'Foi tirado por segurança' : 'Pode virar cancelamento'),
    partes: [porque(pares)],
    botoes: [
      apps.every((a) => a === 'regemboard') ? botao('tirar_da_tv', 'Tirar da TV', true) : botao('pausar', tirado ? 'Pausar agora' : emTodos('Pausar', apps), true),
      ...(acabou && !tirado ? [botao('ver_estoque', 'Ainda tem')] : []),
    ],
  };
}

/** Quanto o produto venderia por dia nos lugares em que segue pausado, pela venda de 30 dias. */
export function vendePorDia(v: VendasDoProduto | null, apps: readonly Aplicativo[]): number | null {
  const la = apps.map((a) => v?.por[a]).filter((x): x is VendaNoApp => !!x);
  if (la.reduce((n, x) => n + x.quantidade, 0) < VENDA_QUE_BASTA) return null;
  return Math.round(la.reduce((n, x) => n + x.quantidade * x.centavos, 0) / 30);
}

function voltou(g: Grupo, c: Contexto): Dito {
  const [{ visto: v, produtoId, lojaId }, apps, hoje] = [g[0], g.map((x) => x.aplicativo), hojeDe(c)];
  const porDia = vendePorDia(produtoId ? c.vendas(lojaId, produtoId) : null, apps);
  const doEstoque = v.porque === 'estoque';
  const pares: [string, string][] = [
    doEstoque ? ['No estoque', v.desde ? `Voltou ${quando(v.desde, hoje)}` : 'Voltou'] : ['No Regem', 'À venda'],
    ['Pausado', maiuscula(nos(apps))],
  ];
  if (c.presidente && porDia) pares.push([apps.length === 1 ? 'Nesse lugar' : `Nesses ${['', '', 'dois', 'três', 'quatro'][apps.length]} lugares`, `Vende ${emReais(porDia)} por dia`]);
  return {
    nome: v.nome ?? 'Produto',
    errado: doEstoque ? `Voltou ao estoque${v.desde ? ` ${quando(v.desde, hoje)}` : ''} e segue pausado` : 'Está à venda no Regem, e segue pausado',
    peso: porDia ? emDinheiro(c, `${emReais(porDia)} por dia`) : peso('O cliente não acha o produto'),
    partes: [porque(pares)],
    botoes: [botao('religar', emTodos('Religar', apps), true), botao('deixar_pausado', 'Deixar pausado')],
  };
}

/** O preço em um lugar: quanto a diferença tira por mês, só quando o aplicativo cobra menos e a venda basta. */
function preco([g]: Grupo, c: Contexto, quieto: boolean): Dito {
  const { visto: v, aplicativo: app } = g;
  const [regem, la] = [v.noRegem ?? 0, v.noApp ?? 0];
  const vendido = g.produtoId ? c.vendas(g.lojaId, g.produtoId)?.por[app]?.quantidade ?? 0 : 0;
  const porMes = vendido >= VENDA_QUE_BASTA ? (regem - la) * vendido : null;
  const pares: [string, string][] = c.presidente ? [['No cadastro', emReais(regem)], [maiuscula(NO[app]), emReais(la)]] : [['No cadastro e no aplicativo', 'Os preços são diferentes']];
  if (c.presidente && porMes) pares.push(['Por mês', porMes > 0 ? `São ${emReais(porMes)} a menos` : `O cliente paga ${emReais(-porMes)} a mais`]);
  const nome = v.nome ?? 'Produto';
  return {
    nome,
    errado: quieto && c.presidente ? `${emReais(Math.abs(regem - la))} a ${la < regem ? 'menos' : 'mais'} do que no cadastro` : 'O preço está diferente do cadastro',
    peso: porMes && porMes > 0 ? emDinheiro(c, `${emReais(porMes)} por mês`) : porMes ? peso('O cliente paga a mais') : peso(vendido ? `Vendeu ${vendido} em 30 dias` : 'Sem venda em 30 dias'),
    partes: [
      porque(pares),
      ...(c.presidente && !quieto ? [{ titulo: 'O que o cliente vai ver', previa: { hoje: [{ titulo: nome, valor: emReais(la), sub: null }], depois: [{ titulo: nome, valor: emReais(regem), sub: null }] } }] : []),
    ],
    botoes: c.presidente ? [botao('acertar_preco', `Acertar ${NO[app]}`, true), botao('de_proposito', 'É de propósito')] : [],
  };
}

function horario([g]: Grupo, c: Contexto): Dito {
  const { visto: v } = g;
  const loja = c.lojas.get(g.lojaId)?.nome ?? '';
  const dias = v.dias ?? [];
  const [daLoja, doApp] = [faixasIguais(dias, 'loja'), faixasIguais(dias, 'app')];
  const emFaixas = (f: { faixa: string; dias: string }[]): string => f.map((x) => `${x.faixa}, ${x.dias}`).join(' · ');
  const pares: [string, string][] = [['No cadastro', emFaixas(daLoja)], ['No iFood', emFaixas(doApp)]];
  if (v.perdidos) pares.push(['Em 30 dias', `${plural(v.perdidos, 'pedido entrou', 'pedidos entraram')} com a loja fechada e ${v.perdidos === 1 ? 'foi cancelado' : 'foram cancelados'}`]);
  pares.push(['Por que não faço', 'Por fora do Portal, eu só consigo ler o horário do iFood']);
  const naVitrine = (f: { faixa: string; dias: string }[]): Vitrine[] => f.map((x) => ({ titulo: loja, valor: x.faixa, sub: x.dias }));
  const passos = ['Abra Horários.', ...daLoja.map((x) => `Em ${x.dias}, ${x.faixa === 'Fechada' ? 'tire o horário' : `ponha ${x.faixa}`}.`), 'Salve.'];
  return {
    nome: 'Horário da semana',
    errado: v.frase ?? 'O horário é outro',
    peso: peso(v.perdidos ? `${plural(v.perdidos, 'pedido perdido', 'pedidos perdidos')} em 30 dias` : 'O cliente vê a hora errada'),
    partes: [porque(pares), { titulo: 'O que o cliente vai ver', previa: { hoje: naVitrine(doApp), depois: naVitrine(daLoja) } }, { titulo: 'Como fazer, no Portal', passos }],
    botoes: [botao('ja_mudei', 'Já mudei', true), botao('copiar_passos', 'Copiar o passo a passo'), ...(c.presidente ? [botao('de_proposito', 'É de propósito')] : [])],
  };
}

function foto(g: Grupo, c: Contexto): Dito {
  const [{ visto: v, produtoId, lojaId }, apps] = [g[0], g.map((x) => x.aplicativo)];
  const vendeu = produtoId ? c.vendas(lojaId, produtoId)?.total ?? 0 : 0;
  const tem = !!produtoId && c.temFoto(produtoId);
  return {
    nome: v.nome ?? 'Produto',
    errado: 'Vende bem e está sem foto',
    peso: peso(`Vendeu ${vendeu} em 30 dias`),
    partes: [
      porque([['Vendeu', `${vendeu} em 30 dias`], [maiuscula(nos(apps)), 'Sem foto'], ['No Regem', tem ? 'Tem foto' : 'Sem foto']]),
      { titulo: 'A foto', texto: 'Tem de ser do prato da loja, tirada de verdade. Foto inventada engana o cliente e o aplicativo não aceita bem.' },
    ],
    botoes: c.presidente ? [botao('por_foto', 'Pôr a foto', true), botao('de_proposito', 'Deixar sem foto')] : [],
  };
}

function naTv([g]: Grupo, c: Contexto): Dito {
  const { visto: v } = g;
  const hoje = hojeDe(c);
  const oque = v.porque === 'estoque' ? 'Acabou' : 'Pausado';
  const ha = v.leuEm ? Math.max(0, Math.round((c.agora.getTime() - Date.parse(v.leuEm)) / 60_000)) : 0;
  return {
    nome: v.nome ?? 'Produto',
    errado: v.porque === 'estoque' ? 'Acabou, e a TV mostra à venda' : 'Está pausado, e a TV mostra à venda',
    peso: peso('O cliente pede e não tem'),
    partes: [porque([['No Regem', v.desde ? `${oque} ${quando(v.desde, hoje)}` : oque], ['Na TV', 'À venda'], ['A TV leu o Regem', ha < 60 ? `Há ${plural(ha, 'minuto', 'minutos')}` : maiuscula(quando(v.leuEm!, hoje))]])],
    botoes: [botao('tirar_da_tv', 'Tirar da TV', true)],
  };
}

function feriado([g]: Grupo, c: Contexto): Dito {
  const { visto: v } = g;
  const [hoje, dia] = [hojeDe(c), v.dia ?? g.alvo];
  const periodo = v.ate ? `${diaCurto(dia)} a ${diaCurto(v.ate)}` : diaCurto(dia);
  const soFecha = !v.fechaTudo && v.fecha !== v.fechaDeSempre;
  const oque = v.fechaTudo ? 'não abre' : soFecha ? `fecha às ${v.fecha}` : `abre às ${v.abre}`;
  const passos = [
    'Abra Horários.', `Em Horário especial, escolha ${v.ate ? `de ${diaCurto(dia)} a ${diaCurto(v.ate)}` : diaCurto(dia)}.`, v.fechaTudo ? 'Marque a loja como fechada e salve.' : `Ponha das ${v.abre} às ${v.fecha} e salve.`,
  ];
  // O Regem pausa o iFood nas horas em que a loja fecha a mais; a 99, só no dia em que ela não abre (`pausasDoDiaEspecial`).
  const seNinguem = v.pausoSozinho
    ? v.fechaTudo ? 'No dia, eu pauso a loja no iFood e na 99, como está em Dias especiais.' : `${soFecha ? `Às ${v.fecha} eu` : 'Eu'} pauso a loja no iFood enquanto ela estiver fechada, como está em Dias especiais. Na 99, quem fecha é a loja.`
    : 'O iFood segue recebendo pedido no horário de sempre.';
  return {
    nome: `${v.nome || 'Dia especial'}, ${periodo}`,
    errado: v.seguiuAberta ? (v.fechaTudo ? 'A loja não abriu, e o iFood seguiu aberto' : `A loja fechou às ${v.fecha}, e o iFood seguiu aberto`) : `A loja ${oque}, e o iFood não sabe`,
    peso: peso(maiuscula(falta(dia, hoje))),
    partes: [
      porque([
        ['No cadastro', `${v.ate ? `De ${diaCurto(dia)} a ${diaCurto(v.ate)}` : `Em ${diaComNome(dia, hoje)}`}, ${oque}`],
        ['No iFood', `O horário normal ${v.ate ? 'de cada dia' : `de ${nomeDoDia(diaDaSemanaDe(dia))}`}`],
        ['Por que não faço', 'O iFood só deixa mudar feriado no Portal'],
      ]),
      { titulo: 'Como fazer, no Portal', passos },
      { titulo: 'Se ninguém mudar', texto: seNinguem },
    ],
    botoes: [botao('ja_mudei', 'Já mudei', true), botao('copiar_passos', 'Copiar o passo a passo')],
  };
}

/** O feriado não se lê no iFood: o que dá para conferir é se, no dia, a loja fechou lá. */
export function comoConfiroOFeriado(v: Guardado['visto']): string {
  const naoLeio = 'O iFood não deixa eu ler o horário de feriado.';
  if (v.fechaTudo) return `${naoLeio} No dia, confiro se a loja ficou fechada.`;
  if (!v.fecha || v.fecha === v.fechaDeSempre) return naoLeio;
  const m = Number(v.fecha.slice(0, 2)) * 60 + Number(v.fecha.slice(3)) + ESPERA_DA_ABERTURA_MIN;
  return `${naoLeio} No dia, às ${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}, confiro se a loja fechou.`;
}

const DIZER: Record<Guardado['assunto'], (g: Grupo, c: Contexto, quieto: boolean) => Dito> = {
  loja_fechada: lojaFechada, fora_de_venda: semVender, sem_estoque: semVender, voltou, preco, horario, foto, tv: naTv, feriado,
};
const TOPO: Record<Nivel, string> = { toque: 'Arruma com um toque.', pin: 'Arruma com a prévia e o PIN.', portal: 'Só no Portal do iFood. Quem entra é você.' };

/** O pedido que ainda vale; de uma linha com mais de um aplicativo, o último. */
export const pedidoDe = (grupo: readonly Guardado[], c: Contexto): Pediu | null =>
  grupo.map((g) => c.pedido?.de(g.id) ?? null).filter((p): p is Pediu => p !== null).sort((a, b) => b.em.localeCompare(a.em))[0] ?? null;

/** A linha de um grupo do mesmo assunto (`agrupar`). */
export function linhaDaTela(grupo: Grupo, c: Contexto): LinhaDaTela {
  const [g] = grupo;
  const hoje = hojeDe(c);
  const quieto = g.situacao === 'proposito';
  const nivel = nivelDo(g.assunto);
  const d = DIZER[g.assunto](grupo, c, quieto);
  const onde = grupo.map((x) => x.aplicativo);
  const disse = quieto ? c.quemDisse(g.id) : null;
  const quem = quemFoi(disse, c.colaboradorId);
  const ditoEm = g.quietoEm ? diaCurto(dataNoFuso(new Date(g.quietoEm))) : null;
  const semPoder = !c.presidente && nivel === 'pin';
  if (quieto)
    d.partes[0] = {
      titulo: 'A diferença',
      pares: [...(d.partes[0].pares ?? []), [`${quem} disse`, `${porEscolha(g) ? naoUsa(g.aplicativo) : 'É de propósito'}${ditoEm ? `, em ${ditoEm}` : ''}${g.quietoAte === hoje ? '. Vale só hoje' : g.quietoAte ? `. Pergunto de novo em ${diaCurto(somarDias(g.quietoAte, 1))}` : ''}`]],
    };
  const andamento = quieto ? null : c.andamento(grupo);
  const pediu = quieto ? null : pedidoDe(grupo, c);
  if (pediu) d.partes[0] = { ...d.partes[0], pares: [...(d.partes[0].pares ?? []), ['Quem pediu', `${quemFoi(pediu, c.colaboradorId)}, ${quando(pediu.em, hoje)}`]] };
  const daParaPedir = !c.presidente && !quieto && !pediu && andamento?.como !== 'indo' && O_QUE_SE_PEDE.includes(g.assunto) && !!c.pedido?.pode(g.lojaId);
  return {
    id: g.id, ids: grupo.map((x) => x.id), assunto: g.assunto, nivel: quieto ? 'quieto' : nivel, lojaId: g.lojaId, loja: c.lojas.get(g.lojaId)?.nome ?? '', produtoId: g.produtoId,
    nome: d.nome, onde, ondeTexto: onde.length === 1 ? NOME[onde[0]] : junta(onde.map((a) => NA_FRASE[a])), errado: d.errado,
    peso: quieto && ditoEm ? { texto: `${quem} disse em ${ditoEm}` } : d.peso,
    andamento,
    gaveta: {
      tom: quieto || nivel === 'portal' ? 'info' : g.assunto === 'fora_de_venda' || g.assunto === 'loja_fechada' ? 'crit' : 'warn',
      frase: quieto ? 'Não aviso mais deste.' : semPoder ? NOTA_DO_GERENTE : TOPO[nivel],
      partes: d.partes,
      botoes: quieto ? (c.presidente || nivel !== 'pin' ? [botao('voltar_a_avisar', 'Voltar a avisar')] : []) : [...d.botoes, ...(daParaPedir ? [botao('pedir', 'Pedir ao presidente', nivel === 'pin')] : [])],
    },
    ...(g.assunto === 'loja_fechada' && !quieto ? { escolhas: escolhasDe(g, c) } : {}),
    ...(g.assunto === 'feriado' ? { comoConfiro: comoConfiroOFeriado(g.visto) } : g.assunto === 'horario' ? { comoConfiro: 'Eu leio o horário no iFood na hora, e digo se já está certo.' } : {}),
    visto: {
      ...(c.presidente && g.assunto === 'preco' ? { noRegem: g.visto.noRegem, noApp: g.visto.noApp } : {}),
      ...(g.assunto === 'foto' && g.produtoId ? { temFoto: c.temFoto(g.produtoId) } : {}),
    },
  };
}
