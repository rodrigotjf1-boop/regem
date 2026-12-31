import { semMarcas } from '../../../common/texto-de-fora';
import { deFora } from '../../governo/governo.textos';
import { diaCurto } from '../avaliacoes.comum';
import { NOME_DO_LUGAR, type Lugar } from '../avaliacoes.regras';
import type { AvaliacoesService } from '../avaliacoes.service';
import { DECISOES_DO_MOTIVO, type DecisaoDoMotivo, type MotivoComIdeia } from '../motivos/motivos.regras';
import type { MotivoComAcao } from '../motivos/motivos.service';
import { DIAS_PARA_VOLTAR } from '../problemas/problemas.regras';
import type { ProblemasService } from '../problemas/problemas.service';
import { emReais, porQueNaoServe, primeiroNome } from '../problemas/problemas.textos';
import type { RegistroDoMesService } from '../registro/registro.service';
import { NOME_DA_SITUACAO } from '../textos-da-avaliacao';
import { rotaDaAvaliacao, rotaDoProblema, ROTA_DAS_AVALIACOES, ROTA_DOS_PROBLEMAS } from './avisos-da-reputacao';

// AS AVALIAÇÕES E QUEM TEVE PROBLEMA NA CONVERSA COM O MISTER (RC5; protótipo `mockups/regem-avaliacoes-e-clientes.html`, "No celular"). Puro, sobre a mesma
// resposta que a tela recebe: o gerente já chega aqui sem valor em reais e só com a loja dele.
//
//  • O que o cliente escreveu vai marcado como fala dele (`oClienteEscreveu`): é dado, nunca ordem.
//  • O texto que se publica ou se manda aparece inteiro para quem autoriza, e é ele que fica guardado, letra por letra (V125).
//  • Do cliente, só o primeiro nome. O registro do mês não tem nome nenhum.

export const ONDE_FICAM_AS_AVALIACOES = 'Delivery › Avaliações';
export const ONDE_FICA_QUEM_TEVE_PROBLEMA = 'Atendimento › Mais › Quem teve problema';
export const ONDE_FICA_O_REGISTRO = `${ONDE_FICAM_AS_AVALIACOES} › Registro do mês`;

export const ASSUNTOS_DA_REPUTACAO = ['avaliacoes', 'motivos', 'problemas', 'registro'] as const;
export type AssuntoDaReputacao = (typeof ASSUNTOS_DA_REPUTACAO)[number];
export type NaConversa = { ok: boolean; dados: Record<string, unknown> };
/** `rota`: a tela em que se faz o que a conversa não faz. */
export type SemPronto = { erro: string; rota?: string };

export type TelaDasAvaliacoes = Awaited<ReturnType<AvaliacoesService['tela']>>;
export type LinhaDaAvaliacao = TelaDasAvaliacoes['itens'][number];
export type GavetaDaAvaliacao = Awaited<ReturnType<AvaliacoesService['detalhe']>>;
export type TelaDosProblemas = Awaited<ReturnType<ProblemasService['tela']>>;
export type LinhaDoProblema = TelaDosProblemas['itens'][number];
export type GavetaDoProblema = Awaited<ReturnType<ProblemasService['detalhe']>>;
export type Trocas = Awaited<ReturnType<ProblemasService['trocas']>>;
export type TelaDoRegistro = Awaited<ReturnType<RegistroDoMesService['tela']>>;

/** Quantos vão de uma vez: o resto a pessoa vê na tela, e a conta diz quantos são. */
const NA_CONVERSA = 15;
const LETRAS_DO_CLIENTE = 500;
/** As oito primeiras letras do id: é por elas que a IA diz de qual fala. */
export const refDe = (id: unknown): string => String(id ?? '').slice(0, 8);
const semPonto = (t: string): string => t.replace(/[.\s]+$/, '');
const emNumero = (centavos: number): number => Math.round(centavos) / 100;
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
const notaDita = (n: number | null): string => (n === null ? 'avaliação' : `nota ${String(n).replace('.', ',')}`);
const doCliente = (t: string | null): Record<string, unknown> => (t?.trim() ? { oClienteEscreveu: deFora(t, LETRAS_DO_CLIENTE) } : {});
/** O texto que sai com o nome da loja, sem o que não se vê e sem o que o WhatsApp transformaria em negrito: o que se lê é o que vai. */
export const textoLimpo = (t: string): string => semMarcas(t, 1200).replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim();
/** "Helena", ou "cliente do pedido 4755" para quem não deu o nome. */
export const quemEra = (p: { nome: string; pedido: string | null }): string => primeiroNome(p.nome) || (p.pedido ? `cliente do pedido ${deFora(p.pedido, 20)}` : 'cliente');

// ═════════════ As avaliações

/** O lugar que não respondeu à leitura: "não consegui ler", nunca "não chegou nenhuma". */
function semLeitura(l: TelaDasAvaliacoes['leituras']): string[] {
  const lida = (q: { dia: string; hora: string } | null): string => (q ? ` A última leitura foi em ${diaCurto(q.dia)}, às ${q.hora}.` : '');
  const ifood: Readonly<Record<string, string>> = {
    acesso: `O iFood ainda não deixou o Regem ler as avaliações.${lida(l.ifood.lida)}`, fora: `O iFood não respondeu.${lida(l.ifood.lida)}`,
    desligado: 'A leitura das avaliações do iFood está desligada em Ajustes.', esperando: 'As avaliações do iFood ainda não foram lidas.',
  };
  const doGoogle = (g: (typeof l.google.lojas)[number]): string => {
    const loja = deFora(g.loja, 60);
    return g.situacao === 'ligada' ? `O Google de ${loja} não respondeu.${lida(g.lida)}` : `O Google de ${loja} não está ligado.`;
  };
  const google = l.google.parada
    ? ['A leitura das avaliações do Google está desligada em Ajustes.']
    : l.google.situacao === 'esperando' ? ['O Google ainda não liberou o Regem para ler as avaliações dele.'] : l.google.lojas.filter((g) => g.situacao !== 'ligada' || g.falha).map(doGoogle);
  return [...(ifood[l.ifood.situacao] ? [ifood[l.ifood.situacao]] : []), ...google];
}

const linhaDaAvaliacao = (a: LinhaDaAvaliacao): Record<string, unknown> => ({
  ref: refDe(a.id), lugar: NOME_DO_LUGAR[a.lugar], nota: a.nota, loja: a.loja, dia: a.dia, hora: a.hora, ...(a.pedido ? { pedido: a.pedido } : {}), motivo: a.motivoNome,
  situacao: a.situacao, ...(a.por ? { porque: a.por } : {}), ...(a.prazo ? { respondaAte: a.prazo, vence: a.vence } : {}), ...(a.sit === 'responder' ? { respostaPronta: a.pronta } : {}),
  ...(a.naoSaiu ? { aRespostaNaoSaiu: true } : {}), ...doCliente(a.texto),
});
const linhaDoMotivo = (m: MotivoComAcao): Record<string, unknown> => ({
  motivo: m.motivo, oQue: m.titulo, detalhe: m.texto, loja: m.loja, podeSer: m.podeSer, ideia: m.ideia, comoVamosSaber: m.comoSaber,
  situacao: m.estado === 'pede' ? 'espera a decisão' : m.estado === 'olhando' ? 'a equipe já foi avisada' : 'a loja deixou para depois; eu falo de novo se aparecer mais uma',
  ...(m.decidido?.por ? { quemDecidiu: primeiroNome(m.decidido.por) || deFora(m.decidido.por, 40) } : {}), ...(m.avisar ? { quemRecebeORecado: m.avisar } : {}),
});

export function avaliacoesNaConversa(t: TelaDasAvaliacoes): NaConversa {
  const falta = semLeitura(t.leituras);
  const abertas = t.itens.filter((a) => a.sit === 'responder');
  const situacoes = Object.keys(NOME_DA_SITUACAO) as (keyof typeof NOME_DA_SITUACAO)[];
  return {
    ok: true,
    dados: {
      hoje: t.hoje, em90Dias: Object.fromEntries(situacoes.map((s) => [NOME_DA_SITUACAO[s], t.contagem[s]])), mediaNoRegem: t.medias.regem, mediaNoIfood: t.medias.ifood,
      sobreOGoogle: 'A regra do Google não deixa somar a nota dele com a dos outros lugares.', ...(falta.length ? { naoConseguiLer: falta } : {}),
      quantasEsperam: t.contagem.responder, esperamResposta: abertas.slice(0, NA_CONVERSA).map(linhaDaAvaliacao),
      ...(t.contagem.responder > NA_CONVERSA ? { oRestoEstaNaTela: t.contagem.responder - NA_CONVERSA } : {}), asOutras: t.itens.filter((a) => a.sit !== 'responder').slice(0, 8).map(linhaDaAvaliacao),
      motivosQueSeRepetem: t.motivos.map(linhaDoMotivo), onde: ONDE_FICAM_AS_AVALIACOES,
    },
  };
}

const FALTA: Readonly<Record<string, string>> = {
  sem_ia: 'A empresa está sem a chave de IA, e a resposta não foi escrita.', escrevendo: 'A resposta ainda está sendo escrita.', nao_deu: 'Não consegui escrever a resposta desta.',
  delicada: 'Esta não ganha resposta pronta.',
};
/** Uma avaliação: o que se mediu do pedido, a resposta pronta e o que já se respondeu. */
export function avaliacaoNaConversa(g: GavetaDaAvaliacao): NaConversa {
  const respondida = g.resposta?.texto
    ? { respostaPublicada: deFora(g.resposta.texto, 1000), respondidaEm: g.resposta.dia, ...(g.resposta.por ? { quemRespondeu: primeiroNome(g.resposta.por) || deFora(g.resposta.por, 40) } : {}) }
    : {};
  return {
    ok: true,
    dados: {
      ...linhaDaAvaliacao(g), agora: `${semPonto(g.topo.titulo)}. ${g.topo.texto}`, ...(g.fatos.length ? { oQueMedi: Object.fromEntries(g.fatos) } : {}), ...(g.porQue ? { conferi: g.porQue } : {}),
      ...(g.delicada ? { cuidado: `${semPonto(g.delicada.titulo)}. ${g.delicada.texto}` } : {}), ...(g.envio?.diz ? { oQueHouveComOEnvio: g.envio.diz } : {}),
      ...(g.proposta?.texto ? { respostaEscrita: textoLimpo(g.proposta.texto) } : g.proposta?.falta ? { semRespostaEscrita: FALTA[g.proposta.falta] } : {}), ...respondida,
      ...(g.letras && g.sit === 'responder' ? { ateQuantasLetras: g.letras.max } : {}), onde: ONDE_FICAM_AS_AVALIACOES,
    },
  };
}

export const motivosNaConversa = (l: readonly MotivoComAcao[]): NaConversa => ({
  ok: true,
  dados: {
    quantos: l.length, motivos: l.map(linhaDoMotivo), regra: 'Entra aqui o mesmo motivo em 3 avaliações ou mais da mesma loja, em 7 dias. As do Google não entram na conta.', onde: ONDE_FICAM_AS_AVALIACOES,
  },
});

// ═════════════ Quem teve problema

const espera = (p: LinhaDoProblema): boolean => p.sit === 'mandar' || p.sit === 'conferir' || p.sit === 'fechada';
/** O que a lista e a página de uma pessoa têm em comum; o que vai ou foi junto cada uma diz do seu jeito. */
const semOJunto = (p: Omit<LinhaDoProblema, 'junto'>): Record<string, unknown> => ({
  ref: refDe(p.id), cliente: quemEra(p), ...(p.pedido ? { pedido: p.pedido } : {}), loja: p.loja, dia: p.dia, hora: p.hora, oQueHouve: p.oQue, ...(p.costume ? { costume: p.costume } : {}),
  situacao: p.situacao, ...(p.conversaAte ? { conversaAbertaAte: p.conversaAte } : {}),
  ...(p.voltouDia ? { voltouAPedirEm: p.voltouDia } : {}), ...(p.incerta ? { oWhatsappNaoConfirmou: true } : {}), ...(p.pedidoDoGerente ? { aGerenciaPediuAoPresidente: true } : {}),
});
const linhaDoProblema = (p: LinhaDoProblema): Record<string, unknown> => ({
  ...semOJunto(p), ...(p.sit === 'mandar' ? { podeIrJunto: p.junto } : p.junto === 'Nada' ? {} : { foiJunto: p.junto }),
});
/** Ao presidente, o limite em reais; à gerência, só se ainda tem. */
function oLimite(l: TelaDosProblemas['limite']): Record<string, unknown> {
  if (!l.definido) return { definido: false, oQueAcontece: 'A loja não disse quanto pode dar: sai só o pedido de desculpa, sem brinde. Quem define é o presidente, com o PIN, na tela.' };
  if ('valores' in l && l.valores)
    return {
      definido: true, moeda: 'BRL', porProblema: emNumero(l.valores.caso), umaVezPorClienteACadaDias: l.valores.diasPorCliente, porDiaEmCadaLoja: emNumero(l.valores.dia), porMes: emNumero(l.valores.mes),
      jaSaiuNoMes: emNumero(l.valores.saiuNoMes), quemDeuNoMes: (l.quemDeu ?? []).map((q) => ({ quem: primeiroNome(q.nome) || deFora(q.nome, 40), valor: emNumero(q.valor) })),
      comoSeMuda: `O presidente, com o PIN, em ${ONDE_FICA_QUEM_TEVE_PROBLEMA}.`,
    };
  return { definido: true, umaVezPorClienteACadaDias: l.diasPorCliente, ...('temHoje' in l ? { temHoje: l.temHoje, temNoMes: l.temNoMes, quantasVoceMandouNoMes: l.voceMandou } : {}), osValores: 'são com o presidente' };
}
export function problemasNaConversa(t: TelaDosProblemas): NaConversa {
  const quantos = t.contagem.mandar + t.contagem.conferir + t.contagem.fechada;
  const conta = (c: { gente: number; voltaram: number; parte: string }) => ({ pessoas: c.gente, voltaramAPedir: c.voltaram, ...(c.parte ? { parte: c.parte } : { aindaNaoDaParaDizer: 'é pouca gente' }) });
  return {
    ok: true,
    dados: {
      hoje: t.hoje, quantosEsperam: quantos, esperamAResposta: t.itens.filter(espera).slice(0, NA_CONVERSA).map(linhaDoProblema), ...(quantos > NA_CONVERSA ? { oRestoEstaNaTela: quantos - NA_CONVERSA } : {}),
      osOutros: t.itens.filter((p) => !espera(p)).slice(0, 8).map(linhaDoProblema), limiteDosBrindes: oLimite(t.limite),
      valeuAPena: { emDias: t.valeu.dias, recebeuDesculpa: conta(t.valeu.com), naoRecebeu: conta(t.valeu.sem), regra: `Conta quem voltou a pedir em até ${DIAS_PARA_VOLTAR} dias.` },
      ...(t.deSaude ? { falamDeSaude: `${t.deSaude}: se cuida em Atendimento, e não entra nesta lista` } : {}), ...(t.podeMandar ? {} : { quemManda: 'nesta loja, a desculpa é com o presidente' }),
      onde: ONDE_FICA_QUEM_TEVE_PROBLEMA,
    },
  };
}

const oBrinde = (b: { nome: string; valor: number | null; valeDias: number }): Record<string, unknown> => ({
  nome: deFora(b.nome, 80), ...(b.valor === null ? {} : { valor: emNumero(b.valor), moeda: 'BRL' }), valePorDias: b.valeDias,
});
/** Uma pessoa: o que houve, a mensagem escrita e o que pode ir junto. */
export function problemaNaConversa(g: GavetaDoProblema): NaConversa {
  const d = g.desculpa;
  return {
    ok: true,
    dados: {
      ...semOJunto(g), agora: `${semPonto(g.topo.titulo)}. ${g.topo.texto}`, passoAPasso: Object.fromEntries(g.passos), ...(g.porQue ? { conferi: g.porQue } : {}), ...doCliente(g.comentario),
      quemE: g.quemE ? { costume: g.quemE.costume, pedidos: g.quemE.pedidos, outrasReclamacoes: g.quemE.reclamacoes } : 'não quer ser analisado: o Regem não mostra o histórico',
      ...(g.mensagem ? { mensagemEscrita: textoLimpo(g.mensagem.texto) } : {}), ...(g.junto ? (g.junto.brinde ? { podeIrJunto: oBrinde(g.junto.brinde) } : { semBrindePorque: g.junto.porQue }) : {}),
      ...(g.paga ? { mensagemPaga: 'a conversa fechou: a mensagem sai pela tela, com o preço à vista' } : {}), ...(g.podePedirAoPresidente ? { quemManda: 'o presidente; dá para pedir a ele pela tela' } : {}),
      ...(d ? { desculpa: { dia: d.dia, texto: deFora(d.texto, 600), ...(d.brinde ? { foiJunto: deFora(d.brinde, 80), valeAte: d.valeAte } : {}), quemMandou: primeiroNome(d.por) || null } } : {}),
      ...(g.naoSaiu ? { aUltimaNaoSaiu: g.naoSaiu.motivo } : {}), onde: ONDE_FICA_QUEM_TEVE_PROBLEMA,
    },
  };
}

// ═════════════ O registro do mês

/** Sem o nome de ninguém, como a lista que se baixa. */
export const registroNaConversa = (t: TelaDoRegistro): NaConversa => ({
  ok: true,
  dados: {
    mes: t.mesDito, ...(t.corrente ? { ateHoje: t.hoje } : {}), resumo: `${semPonto(t.faixa.titulo)}. ${t.faixa.texto}`, reclamacoes: t.numeros.total, resolvidas: t.numeros.resolvidas, abertas: t.numeros.abertas,
    tempoAteResolver: t.numeros.demoraDita, outrosLugares: t.outros.map((o) => `${o.titulo}: ${o.texto}`),
    lista: t.itens.slice(0, NA_CONVERSA).map((x) => ({ dia: x.dia, onde: x.lugarNome, loja: x.loja, oQueReclamaram: deFora(x.assunto, 200), oQueFoiFeito: deFora(x.feito, 300), resolvidaEm: x.resolvida })),
    ...(t.total > NA_CONVERSA ? { oRestoEstaNaTela: t.total - NA_CONVERSA } : {}), listaEmPdf: `Baixa-se na tela, em ${ONDE_FICA_O_REGISTRO}.`, onde: ONDE_FICA_O_REGISTRO,
  },
});

// ═════════════ De qual a pessoa fala

const normal = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const MIUDAS = new Set([
  'a', 'o', 'as', 'os', 'de', 'do', 'da', 'no', 'na', 'em', 'e', 'com', 'um', 'uma', 'que', 'loja', 'cliente', 'avaliacao', 'avaliacoes', 'resposta', 'nota', 'estrela', 'estrelas', 'ref', 'pedido', 'desculpa',
  'motivo', 'reclamacao',
]);
const palavrasDe = (t: string): string[] => normal(t).split(' ').filter((w) => w && !MIUDAS.has(w));
interface Dito {
  ref: string;
  nota: number | null;
  lugar: Lugar | null;
  pedido: string;
  palavras: string[];
}
/** "1a2b3c4d", "nota 2 do ifood", "pedido 4755", "a da Helena". */
export function oDito(qual: string): Dito {
  let t = ` ${normal(qual)} `;
  const tirar = (r: RegExp): string => {
    const m = r.exec(t);
    if (m) t = t.replace(m[0], ' ');
    return m?.[1] ?? '';
  };
  const ref = /^ (?:ref )?[0-9a-f]{8} $/.test(t) ? t.trim().slice(-8) : '';
  const nota = tirar(/ nota (?:de )?([1-5]) /) || tirar(/ ([1-5]) estrelas? /);
  const lugar = tirar(/ (google|ifood|regem|cardapio) /);
  const pedido = tirar(/ pedido (?:n |numero )?(\d+) /) || tirar(/ (\d{2,}) /);
  return { ref, nota: nota ? Number(nota) : null, lugar: lugar === 'cardapio' ? 'regem' : ((lugar || null) as Lugar | null), pedido, palavras: palavrasDe(t) };
}
const digitos = (t: string | null): string => (t ?? '').replace(/\D/g, '');
const tem = (palheiro: string, palavras: readonly string[]): boolean => {
  const dela = normal(palheiro).split(' ');
  return palavras.every((w) => dela.some((x) => x.startsWith(w)));
};
/** Uma só. Entre várias, as que esperam a pessoa; e, se ainda houver mais de uma, quem escolhe é ela. */
function aUnica<T>(certas: readonly T[], pede: (x: T) => boolean, nome: (x: T) => string, nada: SemPronto): T | SemPronto {
  const pedem = certas.filter(pede);
  const l = pedem.length ? pedem : certas;
  if (l.length === 1) return l[0];
  return l.length ? { erro: `Há mais de uma: ${l.slice(0, 6).map(nome).join('; ')}${l.length > 6 ? `; e mais ${l.length - 6}` : ''}. Pergunte qual é, e mande a ref dela.` } : nada;
}

export function acharAvaliacao(l: readonly LinhaDaAvaliacao[], qual: string): LinhaDaAvaliacao | SemPronto {
  const d = oDito(qual);
  const pelaRef = d.ref ? l.filter((a) => refDe(a.id) === d.ref) : [];
  if (pelaRef.length === 1) return pelaRef[0];
  const pede = (a: LinhaDaAvaliacao): boolean => a.sit === 'responder';
  const certas = l.filter(
    (a) => (d.nota === null || a.nota === d.nota) && (!d.lugar || a.lugar === d.lugar) && (!d.pedido || digitos(a.pedido) === d.pedido) && tem(`${a.loja ?? ''} ${a.motivoNome} ${a.texto ?? ''}`, d.palavras),
  );
  const vazio = !qual.trim();
  return aUnica(
    vazio ? certas.filter(pede) : certas, pede,
    (a) => `${notaDita(a.nota)} no ${NOME_DO_LUGAR[a.lugar]}${naLoja(a.loja)}, de ${diaCurto(a.dia)}${a.pedido ? `, pedido ${a.pedido}` : ''} (ref ${refDe(a.id)})`,
    {
      erro: vazio
        ? 'Nenhuma avaliação espera resposta agora.'
        : 'Não achei esta avaliação entre as dos últimos 90 dias que esta pessoa vê. Consulte clientes_e_avaliacoes, com assunto avaliacoes, e confirme de qual ela fala.',
      rota: ROTA_DAS_AVALIACOES,
    },
  );
}
export function acharProblema(l: readonly LinhaDoProblema[], qual: string): LinhaDoProblema | SemPronto {
  const d = oDito(qual);
  const pelaRef = d.ref ? l.filter((p) => refDe(p.id) === d.ref) : [];
  if (pelaRef.length === 1) return pelaRef[0];
  const certos = l.filter((p) => (!d.pedido || digitos(p.pedido) === d.pedido) && tem(`${p.nome} ${p.loja ?? ''} ${p.motivoNome}`, d.palavras));
  const vazio = !qual.trim();
  return aUnica(
    vazio ? certos.filter(espera) : certos, espera, (p) => `${quemEra(p)}${p.pedido && primeiroNome(p.nome) ? `, pedido ${p.pedido}` : ''}, de ${diaCurto(p.dia)}: ${minuscula(p.oQue)} (ref ${refDe(p.id)})`,
    {
      erro: vazio
        ? 'Ninguém espera uma desculpa agora.'
        : 'Não achei esta pessoa entre as que tiveram problema nos últimos 90 dias. Só entra aqui o problema que o Regem mediu ou que o cliente contou; a nota baixa por gosto não entra. Confirme o nome ou o número do pedido.',
      rota: ROTA_DOS_PROBLEMAS,
    },
  );
}
export function acharMotivo(l: readonly MotivoComAcao[], motivo: string, loja: string): MotivoComAcao | SemPronto {
  const certos = l.filter((m) => tem(`${m.motivo} ${m.nome} ${m.titulo}`, palavrasDe(motivo)) && (!m.loja || tem(m.loja, palavrasDe(loja))));
  return aUnica(certos, (m) => m.estado === 'pede', (m) => `${m.titulo}${naLoja(m.loja)}`, {
    erro: 'Este motivo não se repete agora: precisa aparecer em 3 avaliações da mesma loja, em 7 dias. Consulte clientes_e_avaliacoes, com assunto motivos.', rota: ROTA_DAS_AVALIACOES,
  });
}

// ═════════════ O que a pessoa pede

/** O que se guarda para fazer depois do sim: a versão que se leu e o texto que a mensagem mostrou. */
export type Ditado =
  | { faz: 'publicar'; id: string; lojaId: string | null; versao: number; texto: string; lugar: Exclude<Lugar, 'regem'> }
  | { faz: 'desculpa'; id: string; lojaId: string | null; versao: number; texto: string; brinde: string; marca: string }
  | { faz: 'motivo'; motivo: MotivoComIdeia; lojaId: string | null; decisao: DecisaoDoMotivo; avisar: string | null };
/** `texto`: o que vai com o nome da loja, inteiro. `alvo`: o que faz de dois pedidos o mesmo. */
export type Pronto = { titulo: string; texto?: string; linhas: string[]; ditado: Ditado; alvo: string; lojaId: string | null };

const naLoja = (loja: string | null): string => (loja ? `, ${deFora(loja, 60)}` : '');

/** A resposta que se publica: a escrita pelo Regem ou a que a pessoa ditou. Quem confere o texto é a mesma função da tela, depois daqui. */
export function prontoParaPublicar(g: GavetaDaAvaliacao, ditado: string): Pronto | SemPronto {
  const rota = rotaDaAvaliacao(g.id);
  const qual = `${notaDita(g.nota)} no ${NOME_DO_LUGAR[g.lugar]}`;
  if (g.lugar === 'regem')
    return { erro: 'A nota do cardápio é particular, e não se responde em público. Se a pessoa teve um problema, o caminho é a desculpa: consulte o assunto problemas.', rota: ROTA_DOS_PROBLEMAS };
  if (g.sit !== 'responder') return { erro: `A ${qual}: ${semPonto(g.topo.titulo)}. ${g.por ?? g.topo.texto}`, rota };
  const texto = textoLimpo(ditado || g.proposta?.texto || '');
  if (!texto && g.delicada) return { erro: `${semPonto(g.delicada.titulo)}. ${g.delicada.texto}`, rota };
  if (!texto) return { erro: `${FALTA[g.proposta?.falta ?? 'nao_deu']} Pergunte o que a pessoa quer dizer e mande o texto inteiro, sem nome, telefone, valor nem brinde.`, rota };
  return {
    titulo: `Publicar a resposta à ${qual}${naLoja(g.loja)}`, texto,
    linhas: [`${g.pedido ? `Pedido ${g.pedido}, de` : 'Avaliação de'} ${diaCurto(g.dia)}.`, g.lugar === 'ifood' ? 'No iFood é uma resposta só, e ela fica pública.' : 'A resposta fica pública no Google.'],
    ditado: { faz: 'publicar', id: g.id, lojaId: g.lojaId, versao: g.versao, texto, lugar: g.lugar }, alvo: `publicar:${g.id}`, lojaId: g.lojaId,
  };
}

export interface PedidoDeDesculpa {
  /** Vazio: a mensagem que o Regem escreveu. */
  texto: string;
  comBrinde: boolean;
  /** O brinde que a pessoa escolheu pelo nome. Vazio: o que a tela oferece primeiro. */
  brinde: string;
}
/** `trocas`: os brindes que cabem hoje para esta pessoa, só quando ela pediu um pelo nome. */
export function prontoParaADesculpa(g: GavetaDoProblema, p: PedidoDeDesculpa, trocas: Trocas | null): Pronto | SemPronto {
  const [rota, quem] = [rotaDoProblema(g.id), quemEra(g)];
  if (g.sit === 'conferir') return { erro: `Antes de responder a ${quem}, falta a loja conferir o que saiu. Veja com a cozinha e diga na tela.`, rota };
  if (g.sit === 'fechada') return { erro: `A conversa com ${quem} fechou, e a mensagem agora é paga: ela sai pela tela, com o preço à vista.`, rota };
  if (g.sit !== 'mandar' || !g.mensagem) return { erro: `${quem}: ${semPonto(g.topo.titulo)}. ${g.topo.texto}`, rota };
  if (!g.podeMandar) return { erro: 'Nesta loja, quem manda a desculpa é o presidente. Dá para pedir a ele pela tela.', rota };
  const texto = textoLimpo(p.texto || g.mensagem.texto);
  const nao = porQueNaoServe(texto);
  if (nao) return { erro: `${nao.diz} Pergunte como a pessoa quer, e mande o texto inteiro.` };
  const com = (titulo: string, vai: string, brinde: { chave: string; marca: string } | null): Pronto => ({
    titulo, texto,
    linhas: [
      `${g.pedido ? `Pedido ${g.pedido}, de` : 'Pedido de'} ${diaCurto(g.dia)}${naLoja(g.loja)}: ${minuscula(semPonto(g.oQue))}.`, vai,
      g.conversaAte ? `Sai pelo WhatsApp da loja, de graça até ${g.conversaAte}.` : 'Sai pelo WhatsApp da loja, de graça.',
    ],
    ditado: { faz: 'desculpa', id: g.id, lojaId: g.lojaId, versao: g.versao, texto, brinde: brinde?.chave ?? '', marca: brinde?.marca ?? '' }, alvo: `desculpa:${g.id}`, lojaId: g.lojaId,
  });
  if (!p.comBrinde) return com(g.conferencia?.resposta === 'saiu_certo' ? `Responder a ${quem}` : `Mandar só a desculpa a ${quem}`, 'Não vai brinde junto.', null);

  const pedidas = palavrasDe(p.brinde);
  let b = g.junto?.brinde ?? null;
  if (pedidas.length && !(b && tem(b.nome, pedidas))) {
    const todos = trocas?.itens ?? [];
    const cabem = todos.filter((x) => tem(x.nome, pedidas));
    const nomes = (l: typeof todos): string => l.slice(0, 6).map((x) => deFora(x.nome, 60)).join(', ');
    if (cabem.length > 1) return { erro: `Há mais de um brinde assim: ${nomes(cabem)}. Pergunte qual.`, rota };
    if (!cabem.length)
      return { erro: `${trocas?.porQue ?? 'Este brinde não cabe no limite de hoje, ou não está no cardápio.'} ${todos.length ? `Os que cabem: ${nomes(todos)}.` : 'Dá para mandar só a desculpa, com desculpa_sem_brinde.'}`, rota };
    [b] = cabem;
  }
  if (!b) return { erro: `${g.junto?.porQue ?? 'Nenhum brinde cabe agora.'} Dá para mandar só a desculpa, com desculpa_sem_brinde.`, rota };
  return com(`Mandar a desculpa a ${quem}, com o brinde`, `Vai junto: ${minuscula(deFora(b.nome, 80))}${b.valor === null ? '' : ` (${emReais(b.valor)})`}, no próximo pedido. Vale por ${b.valeDias} dias.`, b);
}

export const ehDecisao = (d: unknown): d is DecisaoDoMotivo => (DECISOES_DO_MOTIVO as readonly unknown[]).includes(d);
export function prontoDoMotivo(m: MotivoComAcao, decisao: DecisaoDoMotivo): Pronto | SemPronto {
  if (m.estado !== 'pede')
    return {
      erro: `${m.titulo}${naLoja(m.loja)}: ${m.estado === 'olhando' ? `a equipe já foi avisada. ${m.comoSaber}` : 'a loja deixou para depois. Se aparecer mais uma, eu falo de novo.'}`, rota: ROTA_DAS_AVALIACOES,
    };
  const avisar = decisao === 'avisada' ? m.avisar : null;
  return {
    titulo: decisao === 'agora_nao' ? `Deixar para depois: ${minuscula(m.nome)}${naLoja(m.loja)}` : avisar ? `Mandar o recado para ${avisar}` : 'Anotar que você falou com a cozinha',
    linhas: decisao === 'agora_nao' ? ['Se aparecer mais uma, eu falo de novo.'] : [`${m.titulo}. ${m.texto}`, `A ideia: ${minuscula(m.ideia)}`, m.comoSaber],
    ditado: { faz: 'motivo', motivo: m.motivo, lojaId: m.lojaId, decisao, avisar }, alvo: `motivo:${m.lojaId ?? ''}:${m.motivo}`, lojaId: m.lojaId,
  };
}
