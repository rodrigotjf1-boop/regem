import { ULTIMO_DIA_ESCRITO } from '../../common/bebida-pela-internet';
import type { CanalQueContesta } from '../../common/contestar-no-aplicativo';
import { diaCurto } from '../../common/horario-da-data';
import { ehDia } from '../../common/regras-escala';
import { junta, nivelDo, NO, O, type Aplicativo, type Assunto } from './achado';
import { aLoja } from './avisos-dos-aplicativos';
import type { QuadroDaBebida } from './bebida/bebida.service';
import type { GavetaDoCancelamento, LinhaDoCancelamento, QuadroDosCancelamentos } from './cancelamentos/linha-do-cancelamento';
import { emReais, type LinhaDaTela } from './linha-do-achado';
import type { Quadro } from './quadro';

// AS LOJAS NOS APLICATIVOS NA CONVERSA COM O MISTER (AP5): o que cada pergunta recebe, e o que cada pedido mostra antes de ser feito. Funções puras,
// sobre a mesma resposta que a tela recebe: quem não é presidente já chega aqui sem valor em reais e sem o que não é da loja dele.
//
//  • O que a pessoa autoriza aparece inteiro na mensagem, e o que se guarda para fazer são os ids e os valores que ela viu (V125).
//  • Nada daqui contesta um cancelamento nem entra no Portal: "contestei" anota o que a pessoa já fez.

export const ONDE_SE_ARRUMA = 'Delivery › Gestão do catálogo › Arrumar nos aplicativos';
export const ONDE_FICAM_OS_CANCELAMENTOS = 'Atendimento › Mais › Cancelamentos para contestar';
export const ONDE_FICA_A_BEBIDA = 'Cadastros › Cardápio › Bebida alcoólica';

export const ASSUNTOS_NA_CONVERSA = ['arrumar', 'cancelamentos', 'bebida'] as const;
export type AssuntoNaConversa = (typeof ASSUNTOS_NA_CONVERSA)[number];
export type NaConversa = { ok: boolean; dados: Record<string, unknown> };

/** Quantos vão de uma vez: o resto a pessoa vê na tela, e a conta diz quantos são. */
const NA_CONVERSA = 15;
const semPonto = (t: string): string => t.replace(/[.\s]+$/, '');
/** O valor de uma frase da tela, em reais: "R$ 640,00 no almoço" → 640. */
function valorDe(t: string | null | undefined): { valor: number; moeda: 'BRL' } | null {
  const m = /R\$\s?([\d.]+,\d{2})/.exec(t ?? '');
  return m ? { valor: Number(m[1].replace(/\./g, '').replace(',', '.')), moeda: 'BRL' } : null;
}
const emNumero = (centavos: number | undefined): number | null => (centavos === undefined ? null : Math.round(centavos) / 100);

// ═════════════ O que há para arrumar

const COMO: Readonly<Record<LinhaDaTela['nivel'], string>> = {
  toque: 'com um toque: aplicativo_arrumar', pin: 'só o presidente, com o PIN: aplicativo_acertar', portal: 'só no Portal do iFood, e quem entra é a pessoa', quieto: 'já foi dito que é de propósito',
};
const passosDe = (l: LinhaDaTela): string[] | null => l.gaveta.partes.find((p) => p.passos)?.passos ?? null;

function oItem(l: LinhaDaTela): Record<string, unknown> {
  const { noRegem, noApp } = l.visto;
  const passos = l.nivel === 'quieto' ? null : passosDe(l);
  return {
    item: l.nome, loja: l.loja, onde: l.ondeTexto, errado: l.errado, ...(l.peso.escondido || !l.peso.texto ? {} : { quantoPesa: { frase: l.peso.texto, ...valorDe(l.peso.texto) } }),
    ...(noRegem !== undefined && noApp !== undefined ? { precoNoCadastro: emNumero(noRegem), precoNoAplicativo: emNumero(noApp), moeda: 'BRL' } : {}),
    comoSeArruma: COMO[l.nivel], ...(passos ? { passoAPasso: passos } : {}), ...(l.andamento ? { jaPedido: l.andamento.frase } : {}),
  };
}

export function arrumarNaConversa(q: Quadro): NaConversa {
  const [abertas, quietas] = [q.linhas.filter((l) => l.nivel !== 'quieto'), q.linhas.filter((l) => l.nivel === 'quieto')];
  return {
    ok: true,
    dados: {
      resumoDaTela: q.titulo, olheiOsAplicativos: q.olhei, ...(q.avisos.length ? { naoConseguiLer: q.avisos } : {}), ...(q.nenhumAplicativo ? { nenhumAplicativoLigado: true } : {}),
      lojasAgora: q.agora.map((l) => ({ loja: l.nome, situacao: l.chip.texto, ...(l.texto ? { detalhe: l.texto } : {}) })),
      quantos: abertas.length, diferente: abertas.slice(0, NA_CONVERSA).map(oItem), ...(abertas.length > NA_CONVERSA ? { oRestoEstaNaTela: abertas.length - NA_CONVERSA } : {}),
      ...(quietas.length ? { dePropositoQuantos: quietas.length, deProposito: quietas.slice(0, NA_CONVERSA).map((l) => ({ item: l.nome, loja: l.loja, onde: l.ondeTexto, errado: l.errado })) } : {}),
      onde: ONDE_SE_ARRUMA,
    },
  };
}

// ═════════════ Os cancelamentos

const linhaDoPedido = (l: LinhaDoCancelamento): Record<string, unknown> => ({
  pedido: l.numero, aplicativo: l.app, loja: l.loja, cancelado: l.cancelado, motivo: l.motivo, ...(valorDe(l.valor) ?? {}), prazo: [l.prazo.texto, l.prazo.nota].filter(Boolean).join(', '),
  situacao: l.chip.texto, ...(l.largado ? { deixadoParaLa: true } : {}),
});

export function cancelamentosNaConversa(q: QuadroDosCancelamentos): NaConversa {
  const pedem = new Set(q.pedem.map((p) => p.id));
  // "O que pede você" mostra os mais urgentes; aqui vão todos os que ainda dá para contestar.
  const espera = (l: LinhaDoCancelamento): boolean => pedem.has(l.id) || (l.situacao === 'da' && !l.largado);
  const [agora, resto] = [q.linhas.filter(espera), q.linhas.filter((l) => !espera(l))];
  return {
    ok: true,
    dados: {
      resumoDaTela: q.titulo, ...(q.aoTodo ? { aoTodo: { frase: q.aoTodo, ...valorDe(q.aoTodo) } } : {}),
      esperamVoce: q.pedem.slice(0, NA_CONVERSA).map((p) => ({ oQue: p.titulo, detalhe: p.texto })), pedidosQueEsperam: agora.slice(0, NA_CONVERSA).map(linhaDoPedido),
      quantosNaLista: q.linhas.length, osOutros: resto.slice(0, NA_CONVERSA).map(linhaDoPedido), em90Dias: q.soma.map((s) => ({ oQue: s.rotulo, frase: s.valor, ...valorDe(s.valor) })),
      quemContesta: 'A pessoa, no Portal do iFood ou no aplicativo da 99. O Regem só guarda a prova, conta o prazo e escreve o texto.', onde: ONDE_FICAM_OS_CANCELAMENTOS,
    },
  };
}

/** Um pedido: a prova com a hora de cada passo e o texto pronto. Nada do cliente existe aqui. */
export const cancelamentoNaConversa = (g: GavetaDoCancelamento): NaConversa => ({
  ok: true,
  dados: {
    pedido: g.numero, titulo: g.titulo, sobre: g.sub, agora: `${semPonto(g.topo.titulo)}. ${g.topo.texto}`, porque: `${semPonto(g.porque.titulo)}: ${g.porque.texto}`, prova: g.prova,
    ...(g.texto ? { textoProntoParaCopiar: g.texto } : {}), ...(g.passos ? { comoFazer: g.passos.itens, ...(g.passos.dica ? { dica: g.passos.dica } : {}) } : {}),
    ...(g.andamento.length ? { andamento: Object.fromEntries(g.andamento) } : {}), onde: ONDE_FICAM_OS_CANCELAMENTOS,
  },
});

// ═════════════ A bebida

export function bebidaNaConversa(q: QuadroDaBebida): NaConversa {
  const da = (s: string): string[] => q.bebidas.filter((b) => b.situacao === s).map((b) => b.nome);
  const [falta, comAlcool] = [da('falta'), q.bebidas.filter((b) => b.situacao === 'net').map((b) => b.nome)];
  const lista = (l: string[]): Record<string, unknown> => ({ quantos: l.length, nomes: l.slice(0, NA_CONVERSA) });
  return {
    ok: true,
    dados: {
      regra: `Até ${ULTIMO_DIA_ESCRITO} nada muda. A partir de ${diaCurto(q.aPartirDe)}/${q.aPartirDe.slice(0, 4)}, vender bebida com álcool pela internet pede conferir a idade de verdade.`,
      diasAteOUltimoDia: q.valendo ? 0 : q.faltam, jaVale: q.valendo,
      escolhaDoPresidente: q.escolha ? { tirar: 'tirar do cardápio digital', retirada: 'só para retirar na loja', seguir: 'continuar vendendo, com o risco aceito' }[q.escolha.qual] : 'ainda não escolheu: sem escolha, nada sai sozinho',
      oClienteLeAgora: q.cliente, vendidasPelaInternetComAlcool: lista(comAlcool), faltaDizerSeTemAlcool: lista(falta),
      oQueNaoMuda: 'o salão, o balcão, a mesa, o totem, o iFood e a 99', viaDoEntregador: q.via.pedeDocumento ? 'pede documento quando o pedido leva bebida com álcool' : 'não pede documento',
      comoSeMuda: `A escolha é do presidente, com o PIN, na tela: ${ONDE_FICA_A_BEBIDA}. Dizer se um produto tem álcool também é lá.`,
    },
  };
}

// ═════════════ O que a pessoa pede

export const O_QUE_ARRUMAR = ['arrumar', 'hoje_nao_abre', 'ate_eu_dizer', 'deixar_pausado', 'de_proposito', 'de_proposito_30_dias', 'ja_mudei', 'voltar_a_avisar'] as const;
export type OQueArrumar = (typeof O_QUE_ARRUMAR)[number];
export const O_QUE_ANOTAR = ['contestei', 'aceitou', 'nao_aceitou', 'voltou', 'deixar_para_la', 'desfazer'] as const;
export type OQueAnotar = (typeof O_QUE_ANOTAR)[number];

/** O que se guarda para fazer depois do sim: os ids e os valores que a mensagem mostrou. */
export type Ditado =
  | { faz: 'arrumar'; oQue: OQueArrumar; ids: string[]; lojaId: string }
  | { faz: 'preco'; id: string; de: number; para: number; lojaId: string }
  | { faz: 'foto'; ids: string[]; lojaId: string }
  | { faz: 'anotar'; oQue: OQueAnotar; id: string; versao: number; dia: string; protocolo: string | null; motivo: string | null };
/** `alvo`: o que faz de dois pedidos o mesmo. */
export type Pronto = { titulo: string; linhas: string[]; ditado: Ditado; alvo: string; lojaId: string | null };
/** `rota`: a tela em que se faz o que a conversa não faz. */
export type SemPronto = { erro: string; rota?: string };

const nos = (apps: readonly Aplicativo[]): string => junta(apps.map((a) => NO[a]));
const oLoja = (nome: string): string => aLoja(nome).replace(/^A/, 'a');
const normal = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const MIUDAS = new Set(['a', 'o', 'as', 'os', 'de', 'do', 'da', 'no', 'na', 'em', 'e', 'loja', 'feriado', 'preco', 'foto']);

/** "iFood", "99", "totem", "TV": como a pessoa ou a IA escreveu. `undefined`: um que o Regem não conhece. */
export function qualAplicativo(dito: string | null | undefined): Aplicativo | null | undefined {
  const t = normal(dito ?? '').replace(/\b(o|a|no|na|do|da)\b/g, '').replace(/\s/g, '');
  if (!t) return null;
  if (t === 'ifood') return 'ifood';
  if (/^99(food)?$/.test(t)) return '99food';
  if (/^(totem|gogem|autoatendimento)$/.test(t)) return 'gogem';
  return /^(tv|televisao|regemboard|painel)$/.test(t) ? 'regemboard' : undefined;
}

const SERVE: Readonly<Record<OQueArrumar | 'acertar', readonly Assunto[]>> = {
  arrumar: ['fora_de_venda', 'loja_fechada', 'sem_estoque', 'voltou', 'tv'], hoje_nao_abre: ['loja_fechada'], ate_eu_dizer: ['loja_fechada'], deixar_pausado: ['voltou'],
  de_proposito: ['preco', 'foto', 'horario'], de_proposito_30_dias: ['preco', 'foto', 'horario'], ja_mudei: ['horario', 'feriado'],
  voltar_a_avisar: ['fora_de_venda', 'loja_fechada', 'sem_estoque', 'voltou', 'tv', 'preco', 'foto', 'horario', 'feriado'], acertar: ['preco', 'foto'],
};
const comNome = (l: LinhaDaTela): string => `${l.nome} ${nos(l.onde)}${l.loja ? `, ${l.loja}` : ''}`;

/** Por que o que a pessoa pediu não serve para o que está diferente, com o caminho certo. */
function outroCaminho(l: LinhaDaTela, oQue: OQueArrumar | 'acertar'): SemPronto {
  if (l.nivel === 'quieto') return { erro: `${comNome(l)}: já foi dito que é de propósito. Para mexer, proponha antes voltar_a_avisar.` };
  if (l.nivel === 'portal') return { erro: `${comNome(l)}: isto só muda no Portal do iFood, e quem entra é a pessoa. Mostre o passo a passo: ${(passosDe(l) ?? []).join(' ')} Quando ela disser que mudou, proponha ja_mudei.` };
  if (l.nivel === 'pin') return { erro: `${comNome(l)}: preço e foto são do presidente, com o PIN. Proponha aplicativo_acertar, ou de_proposito se for de propósito.` };
  if (l.assunto === 'sem_estoque' && oQue !== 'arrumar') return { erro: `${comNome(l)}: ${semPonto(l.errado)}. Se ainda tem na loja, o que se acerta é o estoque: pergunte quantos tem, e proponha movimentar_estoque com o saldo contado.` };
  return { erro: `${comNome(l)}: ${semPonto(l.errado)}. Isto se arruma com aplicativo_arrumar e oQue "arrumar".` };
}

/** Qual das linhas da tela a pessoa quis dizer. Com mais de uma, quem escolhe é ela. */
export function acharLinha(linhas: readonly LinhaDaTela[], p: { oQue: OQueArrumar | 'acertar'; item: string; aplicativo: string | null }): LinhaDaTela | SemPronto {
  const app = qualAplicativo(p.aplicativo);
  if (app === undefined) return { erro: 'Este aplicativo o Regem não confere. São o iFood, a 99, o totem e a TV.' };
  const palavras = normal(p.item).split(' ').filter((w) => w && !MIUDAS.has(w));
  const serve = (l: LinhaDaTela): boolean => {
    const dela = normal(`${l.nome} ${l.loja}`).split(' ');
    return (!app || l.onde.includes(app)) && palavras.every((w) => dela.some((x) => x.startsWith(w)));
  };
  const comEsteNome = linhas.filter(serve);
  const quieta = p.oQue === 'voltar_a_avisar';
  const certas = comEsteNome.filter((l) => SERVE[p.oQue].includes(l.assunto) && (l.nivel === 'quieto') === quieta);
  const exatas = certas.filter((l) => normal(l.nome) === normal(p.item));
  // "A loja Norte" é a loja, e não um prato dela.
  const aPropriaLoja = normal(p.item) ? certas.filter((l) => l.assunto === 'loja_fechada' && palavras.every((w) => normal(`${l.loja} fechada`).split(' ').some((x) => x.startsWith(w)))) : [];
  const escolhidas = exatas.length ? exatas : aPropriaLoja.length ? aPropriaLoja : certas;
  if (escolhidas.length === 1) return escolhidas[0];
  if (escolhidas.length > 1) return { erro: `Há mais de um: ${escolhidas.slice(0, 6).map(comNome).join('; ')}. Pergunte qual, e mande o item e o aplicativo.` };
  // "A loja" sem outro nome: a que já foi calada por hoje também tem o que dizer.
  const outras = palavras.length ? comEsteNome : comEsteNome.filter((l) => l.nivel === 'quieto' && SERVE[p.oQue].includes(l.assunto));
  if (outras.length) return outroCaminho(outras[0], p.oQue);
  return { erro: `Não há nada assim ${quieta ? 'entre o que é de propósito' : 'entre o que está diferente nos aplicativos agora'}. Consulte aplicativos_da_loja, com assunto arrumar, e diga o que está lá.`, rota: '/catalogo?aba=aplicativos' };
}

const oQueFaz = (l: LinhaDaTela): string =>
  l.assunto === 'loja_fechada' ? `Abrir ${oLoja(l.loja)} ${nos(l.onde)}` : l.assunto === 'voltou' ? `Religar ${l.nome} ${nos(l.onde)}` : l.onde.every((a) => a === 'regemboard') ? `Tirar ${l.nome} da TV` : `Pausar ${l.nome} ${nos(l.onde)}`;
const daLoja = (l: LinhaDaTela): string[] => (l.loja && l.assunto !== 'loja_fechada' ? [`${aLoja(l.loja).replace(/^A/, 'Na')}.`] : []);
const comoEsta = (l: LinhaDaTela): string => `${semPonto(l.errado)}.`;

/** O pedido de um toque, como a mensagem o mostra. */
export function prontoParaArrumar(l: LinhaDaTela, oQue: OQueArrumar): Pronto | SemPronto {
  const com = (titulo: string, ...linhas: string[]): Pronto => ({
    titulo, linhas: [...daLoja(l), ...linhas], ditado: { faz: 'arrumar', oQue, ids: l.ids, lojaId: l.lojaId }, alvo: `${oQue}:${l.id}`, lojaId: l.lojaId,
  });
  switch (oQue) {
    case 'arrumar':
      if (l.andamento?.como === 'indo') return { erro: `${comNome(l)}: já foi pedido. ${l.andamento.frase}` };
      if (!l.gaveta.botoes.some((b) => ['abrir', 'pausar', 'religar', 'tirar_da_tv'].includes(b.acao)))
        return { erro: `${comNome(l)}: por aqui não dá para abrir. ${l.gaveta.partes.flatMap((p) => p.pontos ?? []).join(' ')}`.trim() };
      return com(oQueFaz(l), comoEsta(l));
    case 'hoje_nao_abre':
      return com(`Não perguntar mais hoje por que ${oLoja(l.loja)} está fechada ${nos(l.onde)}`, 'Quando ela abrir de novo, eu volto a conferir.');
    case 'ate_eu_dizer':
      return com(`Guardar que por enquanto ${oLoja(l.loja)} não usa ${junta(l.onde.map((a) => O[a]))}`, 'Volto a olhar quando ela abrir lá, ou quando você disser.');
    case 'deixar_pausado':
      return com(`Deixar ${l.nome} pausado hoje ${nos(l.onde)}`, comoEsta(l), 'Amanhã, se continuar assim, eu pergunto de novo.');
    case 'de_proposito':
    case 'de_proposito_30_dias':
      return com(`Guardar que é de propósito: ${l.nome} ${nos(l.onde)}`, comoEsta(l), oQue === 'de_proposito' ? 'Vale sempre, até você pedir para eu voltar a avisar.' : 'Vale por 30 dias, e depois eu pergunto de novo.');
    case 'ja_mudei':
      return com(`Anotar que você já mudou no Portal do iFood: ${l.nome}`, ...(l.comoConfiro ? [l.comoConfiro] : []));
    case 'voltar_a_avisar':
      return com(`Voltar a avisar: ${l.nome} ${nos(l.onde)}`, ...(l.errado ? [comoEsta(l)] : []));
  }
}

/** Preço e foto: a página do PIN mostra isto antes de a pessoa autorizar. */
export function prontoParaAcertar(l: LinhaDaTela): Pronto | SemPronto {
  if (l.andamento?.como === 'indo') return { erro: `${comNome(l)}: já foi pedido. ${l.andamento.frase}` };
  const { noRegem: para, noApp: de, temFoto } = l.visto;
  const alvo = { alvo: `acertar:${l.id}`, lojaId: l.lojaId };
  if (l.assunto === 'preco') {
    if (de === undefined || para === undefined) return { erro: 'O preço no aplicativo é com o presidente.' };
    return {
      titulo: `Acertar o preço de ${l.nome} ${nos(l.onde)}`, linhas: [...daLoja(l), `Hoje o cliente vê ${emReais(de)}.`, `Vai ver ${emReais(para)}, o preço do cadastro.`],
      ditado: { faz: 'preco', id: l.id, de, para, lojaId: l.lojaId }, ...alvo,
    };
  }
  if (!temFoto) return { erro: `${l.nome} está sem foto no Regem também. A foto tem de ser do prato da loja, tirada de verdade, e entra pela tela, em ${ONDE_SE_ARRUMA}.`, rota: '/catalogo?aba=aplicativos' };
  return { titulo: `Pôr a foto de ${l.nome} ${nos(l.onde)}`, linhas: [...daLoja(l), 'Vai a foto que já está no Regem.'], ditado: { faz: 'foto', ids: l.ids, lojaId: l.lojaId }, ...alvo };
}

/** O "Pedir ao presidente" é um botão da tela, e só aparece quando ele recebe este aviso. */
function comoFalarComEle({ gaveta }: LinhaDaTela): string {
  if (gaveta.botoes.some((b) => b.acao === 'pedir')) return `Dá para pedir a ele pela tela, em ${ONDE_SE_ARRUMA}.`;
  return gaveta.partes[0]?.pares?.some(([rotulo]) => rotulo === 'Quem pediu') ? 'O pedido já está com ele.' : 'Fale com ele.';
}

/** Uma linha da tela, com o que cada um pode: preço, foto e horário são do presidente. */
export function prontoDaLinha(l: LinhaDaTela, oQue: OQueArrumar | 'acertar', presidente: boolean): Pronto | SemPronto {
  const doDono = oQue === 'acertar' || (['de_proposito', 'de_proposito_30_dias', 'voltar_a_avisar'].includes(oQue) && (l.assunto === 'horario' || nivelDo(l.assunto) === 'pin'));
  if (doDono && !presidente) return { erro: `${l.nome}: preço, foto e horário são com o presidente. ${comoFalarComEle(l)}`, rota: '/catalogo?aba=aplicativos' };
  return oQue === 'acertar' ? prontoParaAcertar(l) : prontoParaArrumar(l, oQue);
}

/** Qual pedido, pelo número que a pessoa disse. */
export function acharPedido(linhas: readonly LinhaDoCancelamento[], p: { numero: string; aplicativo: string | null }): LinhaDoCancelamento | SemPronto {
  const app = qualAplicativo(p.aplicativo);
  const digitos = p.numero.replace(/\D/g, '');
  if (!digitos) return { erro: 'Falta o número do pedido. Pergunte, ou consulte aplicativos_da_loja, com assunto cancelamentos.' };
  const certas = linhas.filter((l) => l.numero.replace(/\D/g, '') === digitos && (!app || (l.canal as Aplicativo) === app));
  if (certas.length === 1) return certas[0];
  if (certas.length > 1) return { erro: `Há mais de um pedido ${digitos}: ${certas.slice(0, 5).map((l) => `${l.app}, cancelado em ${l.cancelado}`).join('; ')}. Pergunte de qual aplicativo é.` };
  return { erro: `Não achei o pedido ${digitos} entre os cancelados dos últimos 90 dias que esta pessoa vê. Confirme o número.`, rota: '/atendimento/cancelamentos' };
}

export type PedidoDeAnotar = { oQue: OQueAnotar; dia: string | null; protocolo: string | null; motivo: string | null };
const oApp = (c: CanalQueContesta): string => O[c];
/** O que a pessoa disse de um cancelamento, como a mensagem o mostra. Quem contesta é ela: aqui só se anota. */
export function prontoParaAnotar(g: GavetaDoCancelamento, p: PedidoDeAnotar, loja: { id: string | null }): Pronto | SemPronto {
  const tem = (acao: string): boolean => g.botoes.some((b) => b.acao === acao);
  const naoCabe: SemPronto = { erro: `Pedido ${g.numero}: ${semPonto(g.topo.titulo)}. ${g.topo.texto} Por isso não dá para anotar assim.` };
  const dia = p.dia ?? g.hoje;
  if (!ehDia(dia)) return { erro: 'O dia vai como AAAA-MM-DD. Confirme com a pessoa.' };
  if (dia > g.hoje) return { erro: 'O dia tem de ser hoje ou antes. Confirme com a pessoa.' };
  const com = (titulo: string, ...linhas: string[]): Pronto => ({
    titulo, linhas, alvo: `${p.oQue}:${g.id}`, lojaId: loja.id, ditado: { faz: 'anotar', oQue: p.oQue, id: g.id, versao: g.versao, dia, protocolo: p.protocolo, motivo: p.motivo },
  });
  const quando = dia === g.hoje ? 'hoje' : `em ${diaCurto(dia)}`;
  switch (p.oQue) {
    case 'contestei':
      if (!tem('contestei')) return naoCabe;
      if (dia < g.contestarDe || dia > g.contestarAte) return { erro: `Este pedido se contesta de ${diaCurto(g.contestarDe)} a ${diaCurto(g.contestarAte)}. Confirme o dia com a pessoa.` };
      return com(`Anotar que você contestou o pedido ${g.numero} ${quando}`, ...(p.protocolo ? [`Protocolo: ${p.protocolo}.`] : []), ...(dia === g.hoje ? [g.aoContestar] : []));
    case 'aceitou':
      return tem('respondeu') ? com(`Anotar que ${oApp(g.canal)} aceitou a contestação do pedido ${g.numero}`, g.aoAceitar) : naoCabe;
    case 'nao_aceitou':
      return tem('respondeu') ? com(`Anotar que ${oApp(g.canal)} não aceitou a contestação do pedido ${g.numero}`, ...(p.motivo ? [`Motivo: ${semPonto(p.motivo)}.`] : [])) : naoCabe;
    case 'voltou':
      return tem('respondeu') || tem('voltou') ? com(`Anotar que o dinheiro do pedido ${g.numero} voltou ${quando}`, 'O Regem não vê o repasse: vale o que você conferiu.') : naoCabe;
    case 'deixar_para_la':
      return tem('largar') ? com(`Deixar para lá o pedido ${g.numero}`, g.aoLargar) : naoCabe;
    case 'desfazer': {
      const b = g.botoes.find((x) => x.acao === 'desfazer');
      return b ? com(`Desfazer o que está anotado no pedido ${g.numero}`, `${b.rotulo}.`) : naoCabe;
    }
  }
}
