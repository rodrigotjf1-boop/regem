import { ULTIMO_DIA_ESCRITO, type EscolhaDaBebida } from '../../common/bebida-pela-internet';
import type { CanalQueContesta } from '../../common/contestar-no-aplicativo';
import { dataNoFuso, horaNoFuso } from '../../common/data';
import { diaCurto, diaDaSemanaDe } from '../../common/horario-da-data';
import type { ResumoDaBebida } from './bebida/bebida.service';
import { diaDe, pedeAlguem, porPrazo, prazoDe, type Fatos } from './cancelamentos/contestar';
import { perguntaDe } from './cancelamentos/linha-do-cancelamento';
import { junta, maiuscula, NO, O, plural, type Aplicativo, type Assunto, type Guardado } from './achado';
import { nomeDoDia } from './horario-no-aplicativo';
import { abertosEmFrase, emReais, falta, linhaDaTela, pedidoDe, quando, quemFoi, turnoDe, VENDA_QUE_BASTA, vendePorDia, type AcaoDaLinha, type Contexto, type LinhaDaTela } from './linha-do-achado';

// O QUE O MISTER AVISA DAQUI (AP5): a loja fechada num aplicativo, o produto que não devia estar à venda, a diferença que é do presidente, o
// cancelamento que dá para contestar e a data da bebida. Funções puras: quem lê o banco é `aplicativos-para-avisar.service.ts`, e quem decide
// quando mandar é o Mister (`mister/mister-avisos-aplicativos.ts`).
//
// Só entra o achado ABERTO: o "é de propósito", o que a pessoa já mudou no Portal e a loja que não usa um aplicativo por enquanto não avisam.
// Valor em reais nunca fica em `titulo` nem em `detalhe`: ele vai só em `comValor`, e quem o recebe é o presidente (AP-15).

export const TIPOS_DOS_AVISOS = ['aplicativo_loja_fechada', 'aplicativo_produto', 'aplicativo_diferenca', 'aplicativo_contestar', 'bebida_pela_internet'] as const;
export type TipoDoAviso = (typeof TIPOS_DOS_AVISOS)[number];

/** O texto de um aviso. `comValor`: o mesmo detalhe com os reais, só para o presidente. */
export type Dito = { titulo: string; detalhe: string; comValor: string | null };

const TIPO: Readonly<Record<Assunto, Extract<TipoDoAviso, 'aplicativo_loja_fechada' | 'aplicativo_produto' | 'aplicativo_diferenca'>>> = {
  loja_fechada: 'aplicativo_loja_fechada', fora_de_venda: 'aplicativo_produto', sem_estoque: 'aplicativo_produto', voltou: 'aplicativo_produto', tv: 'aplicativo_produto',
  preco: 'aplicativo_diferenca', foto: 'aplicativo_diferenca', horario: 'aplicativo_diferenca', feriado: 'aplicativo_diferenca',
};

export type AchadoParaAvisar = Dito & {
  tipo: (typeof TIPO)[Assunto];
  assunto: Assunto;
  ids: string[];
  /** Cada achado com a hora em que abriu: o mesmo erro que acabou e voltou é outra vez. */
  vezes: string[];
  lojaId: string;
  /** "Loja Centro"; nulo quando a empresa tem uma loja só. */
  loja: string | null;
  apps: Aplicativo[];
  /** O produto, ou o dia especial. */
  nome: string;
  /** Alguém já pediu para arrumar, e o aplicativo ainda não respondeu. */
  indo: boolean;
  /** O gerente pediu ao presidente: quem, e quando. */
  pedido: { quem: string; em: string } | null;
  /** Dentro do horário da loja. Nulo: sem horário cadastrado. */
  aberta: boolean | null;
  /** O relógio da loja: é por ele que se sabe se é hora de avisar. */
  fuso: string | null;
  /** 2 na véspera do dia especial: o Mister lembra outra vez. */
  passo: 1 | 2;
  /** O dia até quando responder faz diferença. */
  dia: string | null;
  /** O que a gaveta da tela oferece. A foto que ainda precisa ser tirada fica de fora: é na tela que ela sobe. */
  botoes: { acao: AcaoDaLinha; rotulo: string }[];
};

/** "A Loja Norte", "A loja Centro"; com uma loja só, "A loja". */
export const aLoja = (nome: string | null): string => (!nome ? 'A loja' : /^loja\b/i.test(nome) ? `A ${nome}` : `A loja ${nome}`);
/** "Na Loja Norte. " no começo do detalhe; nada, quando há uma loja só. */
const naLoja = (nome: string | null): string => (nome ? `${aLoja(nome).replace(/^A/, 'Na')}. ` : '');
const daLoja = (nome: string | null): string => (nome ? ` ${aLoja(nome).replace(/^A/, 'da')}` : '');
const nos = (apps: readonly Aplicativo[]): string => junta(apps.map((a) => NO[a]));

type Grupo = readonly [Guardado, ...Guardado[]];
type DoAchado = { g: Guardado; linha: LinhaDaTela; c: Contexto; loja: string | null; apps: Aplicativo[]; nome: string; hoje: string };

function lojaFechada({ g, c, loja, apps }: DoAchado): Dito {
  const { visto: v, aplicativo: app } = g;
  const as = v.deviaAbrir ? ` às ${v.deviaAbrir}` : '';
  const como = v.la === 'pausada' ? `está pausada${v.ateLa ? ` até ${horaNoFuso(new Date(v.ateLa))}` : ''}` : v.la === 'fora_do_horario' ? 'está fora do horário de lá' : 'está fechada';
  const abertos = (c.lojas.get(g.lojaId)?.abertos ?? []).filter((x) => x !== app);
  const detalhe = [
    abertos.length ? `${abertosEmFrase(abertos)}.` : 'Nenhum pedido entra por lá.',
    v.la === 'pausada' ? 'Essa pausa não foi feita pelo Regem.' : v.la === 'fora_do_horario' ? 'O horário da loja no aplicativo é outro.' : '',
  ].filter(Boolean).join(' ');
  const titulo = v.la === 'indisponivel' ? `A ligação${daLoja(loja) || ' da loja'} com ${O[app]} caiu` : `${aLoja(loja)} devia ter aberto ${nos(apps)}${as} e ${como}`;
  const dia = v.dia ?? dataNoFuso(c.agora);
  const turno = turnoDe(v.deviaAbrir ?? '11:00');
  const costuma = v.vendeNoTurno ? ` ${[0, 6].includes(diaDaSemanaDe(dia)) ? 'Num' : 'Numa'} ${nomeDoDia(diaDaSemanaDe(dia))}, ${turno.artigo} ${turno.nome} dela vende ${emReais(v.vendeNoTurno)} por lá.` : '';
  return { titulo, detalhe, comValor: costuma ? `${detalhe}${costuma}` : null };
}

function produto({ g, c, loja, apps, nome, hoje }: DoAchado): Dito {
  const { visto: v, assunto } = g;
  const acabou = v.porque === 'estoque';
  const em = v.desde ? ` ${quando(v.desde, hoje)}` : '';
  if (assunto === 'tv') return { titulo: `A TV mostra ${nome} à venda, e ${acabou ? 'acabou' : 'está pausado'}`, detalhe: `${naLoja(loja)}O cliente pede e não tem.`, comValor: null };
  if (assunto === 'fora_de_venda')
    return { titulo: `${nome} foi tirado de venda e continua à venda ${nos(apps)}`, detalhe: `${naLoja(loja)}Foi tirado por segurança, e só volta com o PIN.`, comValor: null };
  if (assunto === 'voltou') {
    const detalhe = `${naLoja(loja)}${acabou && em ? `Voltou${em}. ` : ''}O cliente não acha o produto por lá.`;
    const porDia = g.produtoId ? vendePorDia(c.vendas(g.lojaId, g.produtoId), apps) : null;
    return { titulo: `${nome} ${acabou ? 'voltou ao estoque' : 'está à venda no Regem'} e segue pausado ${nos(apps)}`, detalhe, comValor: porDia ? `${detalhe} Vende ${emReais(porDia)} por dia ${apps.length === 1 ? 'lá' : 'nesses lugares'}.` : null };
  }
  return {
    titulo: `${nome} ${acabou ? 'acabou no estoque' : 'está pausado no Regem'} e continua à venda ${nos(apps)}`,
    detalhe: `${naLoja(loja)}${acabou && em ? `Acabou${em}. ` : ''}O pedido que entrar por lá pode virar cancelamento.`, comValor: null,
  };
}

function diferenca({ g, linha: l, c, loja, apps, nome }: DoAchado): Dito {
  const { visto: v, aplicativo: app } = g;
  if (g.assunto === 'preco') {
    const [regem, la] = [v.noRegem ?? 0, v.noApp ?? 0];
    const vendido = g.produtoId ? c.vendas(g.lojaId, g.produtoId)?.por[app]?.quantidade ?? 0 : 0;
    const porMes = vendido >= VENDA_QUE_BASTA ? (regem - la) * vendido : 0;
    return {
      titulo: `O preço de ${nome} ${NO[app]} está diferente do cadastro`, detalhe: `${naLoja(loja)}É de propósito?`,
      comValor: `${naLoja(loja)}Está a ${emReais(la)} ${NO[app]}. No cadastro é ${emReais(regem)}.${porMes > 0 ? ` São ${emReais(porMes)} a menos por mês.` : ''} É de propósito?`,
    };
  }
  if (g.assunto === 'foto') {
    const vendeu = g.produtoId ? c.vendas(g.lojaId, g.produtoId)?.total ?? 0 : 0;
    const tem = !!g.produtoId && c.temFoto(g.produtoId);
    return { titulo: `${nome} vende bem e está sem foto ${nos(apps)}`, detalhe: `${naLoja(loja)}Vendeu ${vendeu} em 30 dias. ${tem ? 'A foto que está no Regem pode ir para lá.' : 'Falta uma foto do prato, tirada na loja.'}`, comValor: null };
  }
  if (g.assunto === 'horario') {
    const perdidos = v.perdidos ? ` Em 30 dias, ${plural(v.perdidos, 'pedido entrou', 'pedidos entraram')} com a loja fechada.` : '';
    return { titulo: `O horário da semana${daLoja(loja)} está diferente no iFood`, detalhe: `${v.frase ? `${v.frase}.` : 'O cliente vê a hora errada.'}${perdidos} Só muda no Portal do iFood, e quem entra é você.`, comValor: null };
  }
  // O dia especial, com o que acontece se ninguém mudar: a frase é a da gaveta.
  const seNinguem = l.gaveta.partes.find((p) => p.titulo === 'Se ninguém mudar')?.texto ?? '';
  return {
    titulo: `${l.nome}: ${l.errado.replace(/^A loja/, aLoja(loja).replace(/^A/, 'a'))}`,
    detalhe: `No iFood ainda está o horário normal, e feriado só muda no Portal. ${seNinguem}`.trim(), comValor: null,
  };
}

/** O que o gerente pediu começa pelo nome dele: o presidente vê que alguém está esperando. O resto da mensagem é o mesmo. */
function tituloDoPedido({ g, loja, apps, nome }: DoAchado, quem: string): string {
  if (g.assunto === 'foto') return `${quem} pediu a foto de ${nome} ${nos(apps)}`;
  return `${quem} pediu para acertar o ${g.assunto === 'horario' ? `horário da semana${daLoja(loja)}` : `preço de ${nome}`} ${nos(apps)}`;
}

/** Um grupo de achados abertos do mesmo assunto (`agrupar`) como aviso. O contexto é o do presidente: é daqui que sai o `comValor`. */
export function paraAvisar(grupo: Grupo, c: Contexto, aberta: boolean | null, fuso: string | null = null): AchadoParaAvisar {
  const [g] = grupo;
  const hoje = dataNoFuso(c.agora);
  const loja = c.lojas.size > 1 ? c.lojas.get(g.lojaId)?.nome || null : null;
  const linha = linhaDaTela(grupo, c);
  const d: DoAchado = { g, linha, c, loja, apps: grupo.map((x) => x.aplicativo), nome: g.visto.nome || (g.assunto === 'feriado' ? 'Dia especial' : 'Produto'), hoje };
  const tipo = TIPO[g.assunto];
  const dito = tipo === 'aplicativo_loja_fechada' ? lojaFechada(d) : tipo === 'aplicativo_produto' ? produto(d) : diferenca(d);
  const feriado = g.assunto === 'feriado' ? g.visto.dia ?? g.alvo : null;
  const pediu = pedidoDe(grupo, c);
  const pedido = pediu && { quem: quemFoi(pediu, null), em: pediu.em };
  return {
    ...dito, ...(pedido ? { titulo: tituloDoPedido(d, pedido.quem) } : {}), pedido, tipo, assunto: g.assunto, ids: grupo.map((x) => x.id), vezes: grupo.map((x) => `${x.id}@${x.abertoEm}`), lojaId: g.lojaId, loja, apps: d.apps, nome: d.nome,
    indo: c.andamento(grupo)?.como === 'indo', aberta, fuso, passo: feriado && ['hoje', 'amanhã'].includes(falta(feriado, hoje)) ? 2 : 1, dia: feriado,
    botoes: linha.gaveta.botoes.filter((b) => b.acao !== 'por_foto' || linha.visto.temFoto).map(({ acao, rotulo }) => ({ acao, rotulo })),
  };
}

// ═════════════ vários de uma vez

const VARIOS: Readonly<Record<Assunto, (n: number) => string>> = {
  loja_fechada: (n) => `A loja está fechada em ${n} aplicativos`,
  fora_de_venda: (n) => `${n} produtos foram tirados de venda e continuam à venda nos aplicativos`,
  sem_estoque: (n) => `${n} produtos sem ter para vender continuam à venda nos aplicativos`,
  voltou: (n) => `${n} produtos estão à venda no Regem e seguem pausados nos aplicativos`,
  tv: (n) => `A TV mostra à venda ${n} produtos que a loja não tem agora`,
  preco: (n) => `${n} preços estão diferentes do cadastro nos aplicativos`,
  foto: (n) => `${n} produtos que vendem bem estão sem foto nos aplicativos`,
  horario: (n) => `O horário está diferente em ${n} aplicativos`,
  feriado: (n) => `${n} dias especiais ainda não estão no iFood`,
};
const NOMES_A_VISTA = 4;
/** O mesmo assunto da mesma loja, muitos de uma vez, numa mensagem só. */
export function juntos(l: readonly AchadoParaAvisar[]): Dito {
  const [um] = l;
  const nomes = l.map((a) => a.nome).filter((n, i, t) => t.indexOf(n) === i);
  const mais = nomes.length - NOMES_A_VISTA;
  const lista = mais > 1 ? `${nomes.slice(0, NOMES_A_VISTA).join(', ')} e mais ${mais}` : junta(nomes);
  return { titulo: VARIOS[um.assunto](l.length), detalhe: `${naLoja(um.loja)}${lista}.`, comValor: null };
}

// ═════════════ os cancelamentos

export type ParaContestar = { id: string; numero: string; canal: CanalQueContesta; centavos: number; /** O dia do prazo, no relógio da loja. */ vence: string; quando: string };
export type PerguntaDoContestado = { id: string; numero: string; canal: CanalQueContesta; qual: 'resposta' | 'dinheiro'; /** O dia de que a pergunta fala. */ em: string };
export type ContestarDaLoja = {
  lojaId: string;
  loja: string | null;
  fuso: string | null;
  hoje: string;
  /** O que ainda dá e pesa: os de menor valor que o do ajuste ficam só na lista. Na ordem do prazo. */
  pedidos: ParaContestar[];
  perguntas: PerguntaDoContestado[];
};

export function contestarDa(loja: { id: string; nome: string; fuso: string | null }, fatos: readonly Fatos[], deCentavos: number, variasLojas: boolean, agora: Date): ContestarDaLoja {
  const dela = fatos.filter((f) => f.lojaId === loja.id).sort(porPrazo);
  const hoje = diaDe(agora, loja.fuso);
  const perguntas = dela.flatMap((f): PerguntaDoContestado[] => {
    const qual = perguntaDe(f, hoje);
    return qual ? [{ id: f.pedidoId, numero: f.numero || 'sem número', canal: f.canal, qual, em: qual === 'resposta' ? f.marca!.contestadoEm! : diaDe(f.marca!.respondidoEm!, f.fuso) }] : [];
  });
  return {
    lojaId: loja.id, loja: variasLojas ? loja.nome : null, fuso: loja.fuso, hoje,
    pedidos: dela.filter((f) => pedeAlguem(f, agora) && f.centavos >= deCentavos).map((f) => {
      const vence = diaDe(prazoDe(f), f.fuso);
      return { id: f.pedidoId, numero: f.numero || 'sem número', canal: f.canal, centavos: f.centavos, vence, quando: falta(vence, hoje) };
    }),
    perguntas: perguntas.sort((a, b) => a.em.localeCompare(b.em) || a.id.localeCompare(b.id)),
  };
}

const QUEM_CONTESTA: Readonly<Record<CanalQueContesta, string>> = { ifood: 'Quem contesta é você, no Portal do iFood.', '99food': 'Quem contesta é você, no aplicativo da 99.' };
/** "Dá para contestar 5 cancelamentos: R$ 375,40 no total. O primeiro vence amanhã, o pedido 4755." */
export function textoDoContestar(c: Pick<ContestarDaLoja, 'loja' | 'pedidos'>): Dito {
  const [p] = c.pedidos;
  const n = c.pedidos.length;
  const pronto = `A prova e o texto estão prontos. ${QUEM_CONTESTA[p.canal]}`;
  const quem = (valor: string): string => (n > 1 ? `O primeiro vence ${p.quando}: o pedido ${p.numero}${valor}` : `Vence ${p.quando}${valor}`);
  return {
    titulo: n > 1 ? `Dá para contestar ${n} cancelamentos` : `Dá para contestar o cancelamento do pedido ${p.numero}, ${NO[p.canal]}`,
    detalhe: `${naLoja(c.loja)}${quem('')}. ${pronto}`,
    comValor: `${naLoja(c.loja)}${n > 1 ? `São ${emReais(c.pedidos.reduce((t, x) => t + x.centavos, 0))} no total. ` : ''}${quem(n > 1 ? `, de ${emReais(p.centavos)}` : `. São ${emReais(p.centavos)}`)}. ${pronto}`,
  };
}

/** A resposta que não veio, ou o dinheiro que ainda não voltou: o Regem não vê nenhum dos dois, e pergunta. */
export function textoDaPergunta(p: PerguntaDoContestado, loja: string | null): Dito {
  const O_APP = maiuscula(O[p.canal]);
  return p.qual === 'resposta'
    ? { titulo: `Falta dizer se ${O[p.canal]} respondeu a contestação do pedido ${p.numero}`, detalhe: `${naLoja(loja)}Foi contestado em ${diaCurto(p.em)}. O Regem não vê a resposta: ela está ${p.canal === '99food' ? 'no aplicativo da 99' : 'no Portal do iFood'}.`, comValor: null }
    : { titulo: `Falta dizer se o dinheiro do pedido ${p.numero} voltou`, detalhe: `${naLoja(loja)}${O_APP} aceitou em ${diaCurto(p.em)}. O Regem não vê o repasse: confira ${p.canal === '99food' ? 'no aplicativo da 99' : 'no Portal do iFood'}.`, comValor: null };
}

// ═════════════ a bebida pela internet

/**
 * O desenho (AP-13) quer obrigatório o aviso do último dia. ESPERA O SIM DO DONO: até lá é um aviso comum, ligado de fábrica, que a empresa desliga e a
 * pessoa cala. Com o sim, isto vira `true` e `bebida_pela_internet` entra em `AVISOS_OBRIGATORIOS` (`mister/mister-travas.ts`); a spec do Mister
 * cobra os dois juntos.
 */
export const O_ULTIMO_DIA_NAO_SE_DESLIGA: boolean = false;

/** Quantos dias antes do último dia o presidente é avisado, do primeiro ao último passo. */
export const DIAS_DA_BEBIDA = [60, 30, 7, 0] as const;
export type BebidaParaAvisar = Dito & { passo: number; dia: string };

const COMO_FICA: Readonly<Record<EscolhaDaBebida, string>> = {
  tirar: 'as bebidas saem do cardápio digital', retirada: 'no cardápio digital as bebidas ficam só para retirar na loja', seguir: 'as bebidas continuam no cardápio digital, com o risco que você aceitou',
};
/**
 * A data da bebida: enquanto falta escolher ou marcar, 60, 30 e 7 dias antes e no último dia. Com tudo respondido, só na última semana: foi o que a
 * tela prometeu. Depois da data, ou sem bebida no cardápio digital, nada.
 */
export function bebidaParaAvisar(r: Pick<ResumoDaBebida, 'ultimoDia' | 'aPartirDe' | 'faltam' | 'valendo' | 'escolha' | 'bebidas'>): BebidaParaAvisar | null {
  const passo = DIAS_DA_BEBIDA.filter((d) => r.faltam <= d).length;
  if (r.valendo || r.faltam < 0 || !passo) return null;
  const doDigital = r.bebidas.filter((b) => b.noDigital);
  const [bebidas, semDizer] = [doDigital.filter((b) => b.situacao === 'net').length, doDigital.filter((b) => b.situacao === 'falta').length];
  const [escolha, ultimaSemana] = [r.escolha?.qual ?? null, r.faltam <= 7];
  if (!bebidas && !semDizer) return null;
  if (escolha && !semDizer && !ultimaSemana) return null;
  const partes = [
    `A partir de ${r.aPartirDe.split('-').reverse().join('/')}, vender bebida com álcool pela internet pede conferir a idade de verdade.`,
    escolha ? `Você escolheu: ${COMO_FICA[escolha]}.` : 'Você ainda não escolheu o que o cardápio digital faz. Sem escolha, nada sai sozinho.',
    bebidas ? `${bebidas === 1 ? 'É 1 bebida' : `São ${bebidas} bebidas`} no cardápio digital.` : '',
    semDizer ? `Falta dizer se ${semDizer === 1 ? '1 produto tem' : `${semDizer} produtos têm`} álcool.` : '',
    'O salão, o iFood e a 99 não mudam.',
  ];
  return {
    titulo: r.faltam <= 0 ? `Hoje, ${ULTIMO_DIA_ESCRITO}, é o último dia antes da regra da bebida pela internet` : `${r.faltam === 1 ? 'Falta 1 dia' : `Faltam ${r.faltam} dias`} para a regra da bebida pela internet`,
    detalhe: partes.filter(Boolean).join(' '), comValor: null, passo, dia: r.ultimoDia,
  };
}
