import { HttpException, type Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import type { DrizzleDB } from '../../db/drizzle.module';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import type { DestinoDaComida } from '../cozinha/cozinha-textos';
import { codigoDoErro } from '../governo/governo.comum';
import { deFora } from '../governo/governo.textos';
import type { LojaDaCozinha } from '../seguranca-alimentos/alimentos.comum';
import type { AlimentosMisterService } from '../seguranca-alimentos/alimentos-mister.service';
import type { DeOnde } from '../seguranca-alimentos/fora-de-venda.service';
import { enderecoDoApp } from './link-de-conferencia';
import {
  DEFINICOES_DA_COZINHA, perguntaDaCozinha, prontaAConferencia, prontoOPrazo, tarefaDoLote, TEXTOS_DA_COZINHA_NO_MISTER as T, type AcaoDaCozinha, type PedidoDaCozinha,
} from './mister-acoes-cozinha';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import { assuntoDe, cozinhaPodeIrA, diaDeLembrar, ehAvisoDaCozinha, saiuDosAvisosDaCozinha, type AssuntoDaCozinha } from './mister-avisos-cozinha';
import { fraseDaVolta } from './mister-avisos-fiscal';
import { quePassam } from './mister-cozinha-avisos-cadastro';
import {
  asOutrasEtiquetas, ENQUANTO_ISSO, NA_MEMORIA_DO_CASO, NAO_E_MAIS_SEU, ondeInformarOPrato, oQueFaltaNaLoja, oQueJuntei, osOutrosPratos, osPratosDoRecolhido, osRascunhos, PRATOS_JA_FORA,
  QUAL_FOI_O_PRATO, QUEM_CONFERIA_SAIU,
} from './mister-cozinha-avisos-respostas';
import { botoesDoPedidoDaCozinha, oCursoDaConversa } from './mister-cozinha-conversa';
import { doRetrato } from './mister-cozinha-pedidos';
import { prazosMostrados, type BotaoDaCozinha, type ToqueDaCozinha } from './mister-cozinha-toques';
import { codigoDe, gravarPedidoDaCozinha, linhas, mensagemDe, pessoaDaCozinha, unidadeDaPessoa } from './mister-cozinha.comum';
import type { QuemTocou } from './mister-entrada.service';
import type { EscopoDoMister, MisterFerramentasService } from './mister-ferramentas.service';
import type { MisterNumeroService } from './mister-numero.service';
import type { MisterPreferenciaService } from './mister-preferencia.service';
import { idDoBotao } from './mister-procedimentos';
import type { MisterPropostasService } from './mister-propostas.service';
import { estadoDaSessao } from './mister-sessao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DOS AVISOS DA COZINHA (fase S5; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "No celular"), no WhatsApp e em Mister ›
// Para você. O que cada um responde está em `mister-cozinha-avisos-respostas.ts`.
//
//  • Quem toca é conferido AGORA: a ligação, o perfil, a loja do aviso e o PIN da sessão, quando a empresa o usa.
//  • "Pedir para Marina" e "Mudar para 3 dias" fazem o que a mensagem dizia, pelo caminho de toda proposta: o toque é a autorização dela. Se a
//    pessoa saiu da loja ou o prazo mudou depois da mensagem, nada é feito, e a resposta diz onde está.
//  • "Tirar de venda" não tira: mostra antes o que sai de cada lugar, com a pergunta de cada prato.
//  • Os outros mostram o que há agora, também depois de o aviso fechar. Nada aqui responde ao cliente, fala com um órgão, assina ou volta um
//    prato à venda.

type ToqueDoAviso = Exclude<ToqueDaCozinha, DestinoDaComida>;
/** Os botões de cada assunto, como `botoesDoAvisoDaCozinha` os põe na mensagem. */
const CABEM: Readonly<Record<AssuntoDaCozinha, readonly ToqueDoAviso[]>> = {
  fora: [], faltou: [],
  recolhido: ['pedir', 'pratos'],
  caso: ['juntei', 'tirar'], surto: ['juntei', 'tirar'], voltar: ['juntei'],
  regra: ['rascunhos', 'abrir', 'lembrar'],
  etiqueta: ['mudar', 'outros'], prato: ['abrir'],
};
/** Fazem ou adiam o que o aviso dizia: só enquanto ele está aberto. O caso tem a situação dele, e não a do aviso. */
const SO_NO_ABERTO: readonly ToqueDoAviso[] = ['pedir', 'mudar', 'lembrar'];
/** Esperam o PIN da sessão em todo lugar, como toda proposta; conferido antes, não fica um pedido solto ao lado do aviso. */
const AUTORIZAM: readonly ToqueDoAviso[] = ['pedir', 'mudar'];
/** Mostram pessoas, ou o que está à venda: esperam o PIN no WhatsApp. Em "Para você" a pessoa já está dentro do Regem. */
const MOSTRAM: readonly ToqueDoAviso[] = ['juntei', 'tirar'];
/** O que o aviso mostrava não existe mais, ou não é mais desta pessoa. */
const NAO_ACHOU: readonly unknown[] = ['CASO_NAO_ENCONTRADO', 'RECOLHIDO_NAO_ENCONTRADO', 'LOJA_NAO_ENCONTRADA'];
/** Cada prato vira uma mensagem com o que sai: mais que isso enche a conversa. */
const PRATOS_POR_TOQUE = 3;
const HORA_DE_LEMBRAR = '09:00';
const ABRIR = 'Abrir no Regem';

export interface PecasDoToque {
  db: DrizzleDB;
  ferramentas: MisterFerramentasService;
  propostas: MisterPropostasService;
  numero: MisterNumeroService;
  preferencia?: MisterPreferenciaService;
  /** Nulo: a segurança dos alimentos está desligada. */
  servico: AlimentosMisterService | null;
  logger: Logger;
}
interface Aviso {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  tipo: string;
  situacao: string;
  dados: any;
}
type Botao = { id: string; titulo: string };
/** `memoria`: o que fica guardado no lugar da mensagem, para quando a pessoa a citar. */
type Dizer = (texto: string, com?: { link?: { titulo: string; url: string }; botoes?: Botao[]; memoria?: string }) => Promise<true>;
interface Toque {
  p: PecasDoToque;
  s: AlimentosMisterService;
  a: Aviso;
  e: EscopoDoMister;
  u: AuthUser;
  quem: QuemTocou;
  /** O que o botão dizia (`BotaoDaCozinha.mostrou`). */
  mostrou: string | undefined;
  agora: number;
  dizer: Dizer;
}

/** `false`: o botão não é de um aviso daqui. Toda falha que não é uma recusa sobe a quem chamou. */
export async function tocouNoAviso(p: PecasDoToque, b: BotaoDaCozinha, quem: QuemTocou): Promise<boolean> {
  const [a] = linhas(
    await p.db.execute(sql`
      select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, situacao, dados from mister_aviso
       where id = ${b.alvo}::uuid and tenant_id in (${sql.join(quem.vinculos.map((v) => sql`${v.tenantId}::uuid`), sql`, `)})`),
  ) as Aviso[];
  const assunto = a && ehAvisoDaCozinha(a.tipo) ? assuntoDe(a) : null;
  const toque = assunto && CABEM[assunto].find((t) => t === b.toque);
  if (!toque) return false;

  const { colaboradorId } = quem.vinculos.find((v) => v.tenantId === a.tenantId)!;
  const dizer: Dizer = async (texto, { memoria, ...mais } = {}) => {
    try {
      await p.numero.enviar(quem.telefone, { texto, ...mais }, { tenantId: a.tenantId, unidadeId: a.unidadeId, colaboradorId, tipo: 'resposta', texto: memoria ?? texto });
    } catch (err) {
      p.logger.warn(`a resposta do botão ${toque} da cozinha não saiu — ${semOsDados(err)}`);
    }
    return true;
  };
  const e = await p.ferramentas.escopoDaTela(a.tenantId, colaboradorId);
  if (!e || !cozinhaPodeIrA(a, e) || (a.unidadeId && !e.lojas.some((l) => l.id === a.unidadeId))) return dizer(NAO_E_MAIS_SEU);
  if (!p.servico) return dizer(T.indisponivel);
  if (SO_NO_ABERTO.includes(toque) && a.situacao !== 'aberto') return dizer(saiuDosAvisosDaCozinha(a));
  const esperaOPin = AUTORIZAM.includes(toque) || (!!quem.wamid && MOSTRAM.includes(toque));
  if (esperaOPin && (await p.propostas.sessaoPendente(a.tenantId, colaboradorId, quem.telefone))) return true;
  try {
    return await FAZ[toque]({ p, s: p.servico, a, e, u: pessoaDaCozinha(e), quem, mostrou: b.mostrou, agora: Date.now(), dizer });
  } catch (err) {
    if (!(err instanceof HttpException) || err.getStatus() >= 500) throw err;
    return dizer(NAO_ACHOU.includes(codigoDe(err)) ? saiuDosAvisosDaCozinha(a) : mensagemDe(err));
  }
}

const FAZ: Readonly<Record<ToqueDoAviso, (t: Toque) => Promise<boolean>>> = { pedir, pratos, juntei, tirar, rascunhos, lembrar, mudar, outros, abrir };

// ─── O recolhido ─────────────────────────────────────────────────────────────

/** A tarefa de separar e conferir o lote, para a pessoa que o botão dizia. */
async function pedir(t: Toque): Promise<boolean> {
  const { s, a, u, agora, dizer } = t;
  const loja = await aLojaDoAviso(t);
  const r = loja && (await s.recolhidos.lista(u, loja.id, loja.id, agora)).itens.find((i) => i.id === a.dados.recolhido);
  if (!loja || r?.situacao !== 'confira') return dizer(saiuDosAvisosDaCozinha(a));
  const quem = (await s.quemRecebeTarefa(a.tenantId, loja, agora)).find((x) => x.id === t.mostrou);
  if (!quem) return dizer(QUEM_CONFERIA_SAIU);
  if (!quem.funcaoId) return dizer(T.semFuncao(deFora(quem.nome, 60)));
  const pedido = prontaAConferencia(loja, { recolhido: r, pessoa: { id: quem.id, nome: quem.nome, funcaoId: quem.funcaoId, hoje: quem.hoje } });
  const ja = await s.tarefaDeHoje(a.tenantId, loja, tarefaDoLote(String(pedido.parametros.produto)).titulo, agora);
  return ja ? dizer(T.loteJaPedido(ja.quem)) : autorizar(t, 'pedir_conferencia_do_lote', pedido);
}

async function pratos(t: Toque): Promise<boolean> {
  const { s, a, e, u, agora } = t;
  const g = await s.recolhidos.abrir(u, a.unidadeId, a.dados.recolhido, agora);
  return t.dizer(osPratosDoRecolhido(g, !recusaPeloPerfil(e, 'tirar_de_venda')), { link: naTela(t, `/operacao?aba=validades&parte=recolhidos&produto=${g.id}`, true) });
}

// ─── O cliente que passou mal ────────────────────────────────────────────────

const oCaso = ({ s, a, e, u, agora }: Toque) => s.casos.abrir(u, unidadeDaPessoa(e), a.dados.caso, agora);

async function juntei(t: Toque): Promise<boolean> {
  return t.dizer(oQueJuntei(await oCaso(t)), { memoria: NA_MEMORIA_DO_CASO });
}

/** Uma pergunta por prato, com o que sai de cada lugar: nada é tirado neste toque. */
async function tirar(t: Toque): Promise<boolean> {
  const { s, a, e, u, dizer } = t;
  const naoPode = recusaPeloPerfil(e, 'tirar_de_venda');
  if (naoPode) return dizer(naoPode.erro);
  const c = await oCaso(t);
  if (!c.aberto) return dizer(saiuDosAvisosDaCozinha(a));
  const aVenda = c.pratos.filter((x) => !x.fora);
  if (!aVenda.length) return dizer(c.pratos.length ? PRATOS_JA_FORA : QUAL_FOI_O_PRATO);
  const de: DeOnde = { origem: 'caso', origemId: c.id };
  for (const prato of aVenda.slice(0, PRATOS_POR_TOQUE)) {
    const r = await s.foraDeVenda.retrato(u, unidadeDaPessoa(e), prato.id, de);
    const q = r.fora ? { texto: T.jaForaDeVenda(`"${deFora(r.produto.nome, 80)}"`) } : await aPergunta(t, 'tirar_de_venda', doRetrato(r, de));
    await dizer(q?.texto ?? T.emAndamento, q && 'botoes' in q ? { botoes: q.botoes } : {});
  }
  const outros = aVenda.slice(PRATOS_POR_TOQUE);
  return outros.length ? dizer(osOutrosPratos(outros.map((x) => x.nome))) : true;
}

// ─── A regra nova ────────────────────────────────────────────────────────────

async function rascunhos(t: Toque): Promise<boolean> {
  const loja = await aLojaDoAviso(t);
  if (!loja) return t.dizer(saiuDosAvisosDaCozinha(t.a));
  const { procedimentos } = await t.s.equipe.aba(t.u, loja.id, loja.id, new Date(t.agora));
  return t.dizer(osRascunhos(procedimentos, loja.nome), { link: naTela(t, `/docs?aba=equipe&loja=${loja.id}`) });
}

/** O aviso se cala para esta pessoa e volta no dia combinado, se ainda estiver assim. Enquanto isso, o curso de quem não fez. */
async function lembrar(t: Toque): Promise<boolean> {
  const { p, a, e, quem, agora, dizer } = t;
  const loja = await aLojaDoAviso(t);
  if (!loja) return dizer(saiuDosAvisosDaCozinha(a));
  if (!p.preferencia) throw new Error('sem onde guardar o "me lembre"');
  const relogio = relogioDaLoja(loja.fuso);
  const hoje = relogio.dia(agora);
  const dia = diaDeLembrar(a.dados, hoje);
  await p.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(relogio.instante(dia, HORA_DE_LEMBRAR)) });
  await p.preferencia.anotar(e, { sinal: 'adiou', onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
  const volta = fraseDaVolta({ dia, hhmm: HORA_DE_LEMBRAR }, hoje);
  const curso = a.dados.curso ? await oCursoDeQuemFalta(t, loja, `${volta}\n\n${ENQUANTO_ISSO}\n`) : null;
  return curso ? dizer(curso.texto, { botoes: curso.botoes }) : dizer(volta);
}
/** O "me lembre" já está guardado: o que falhar aqui só deixa de oferecer o curso. */
async function oCursoDeQuemFalta(t: Toque, loja: LojaDaCozinha, antes: string): Promise<Pergunta | null> {
  const { p, s, e, u, quem, agora } = t;
  try {
    if (recusaPeloPerfil(e, 'mandar_curso')) return null;
    // Leva o nome de quem falta: com o PIN da sessão vencido, fica para quando a pessoa pedir.
    const sessao = quem.wamid ? await estadoDaSessao(p.db, e.tenantId, e.colaboradorId) : null;
    if (sessao?.exigida && !sessao.valida) return null;
    const curso = oCursoDaConversa(loja, await s.cursoDaLoja(u, loja, new Date(agora)), { acao: 'mandar_curso', pessoas: [], prazo: null });
    return 'erro' in curso ? null : await aPergunta(t, 'mandar_curso', curso, antes);
  } catch (err) {
    p.logger.warn(`o curso não foi oferecido junto do "me lembre" — ${codigoDoErro(err)}`);
    return null;
  }
}

// ─── O cadastro ──────────────────────────────────────────────────────────────

/** Os prazos que passam do limite com a regra da loja do aviso, e o dele à parte. */
async function osPrazos({ s, a }: Toque) {
  const l = await s.prazos.ler(a.tenantId, a.unidadeId);
  const { fonte, id, uso } = a.dados;
  const doAviso = (p: { fonte: string; id: string; uso: string }): boolean => p.fonte === fonte && p.id === id && p.uso === uso;
  const passam = quePassam(l.prazos);
  return { variasLojas: l.variasLojas, dele: passam.find(doAviso), outros: passam.filter((p) => !doAviso(p)) };
}
async function mudar(t: Toque): Promise<boolean> {
  const { variasLojas, dele: p } = await osPrazos(t);
  if (!p || prazosMostrados(p.dias, p.mudarPara) !== t.mostrou) return t.dizer(saiuDosAvisosDaCozinha(t.a));
  return autorizar(t, 'mudar_prazo_da_etiqueta', prontoOPrazo(p.nome, [{ fonte: p.fonte, id: p.id, uso: p.uso, de: p.dias, para: p.mudarPara }], p.maximo, variasLojas, t.a.unidadeId));
}
async function outros(t: Toque): Promise<boolean> {
  return t.dizer(asOutrasEtiquetas((await osPrazos(t)).outros), { link: naTela(t, '/operacao?aba=etiquetas') });
}

/** "Ver o que falta" e "Abrir no Regem": quem informa é a pessoa, na tela. */
async function abrir(t: Toque): Promise<boolean> {
  const { a, e } = t;
  if (assuntoDe(a) === 'prato') return t.dizer(ondeInformarOPrato(a.dados.nome), { link: naTela(t, '/produtos?aba=avisos') });
  const loja = e.lojas.find((l) => l.id === a.unidadeId);
  return loja ? t.dizer(oQueFaltaNaLoja(loja.nome), { link: naTela(t, `/docs?aba=equipe&loja=${loja.id}`) }) : t.dizer(saiuDosAvisosDaCozinha(a));
}

// ─── Miúdos ──────────────────────────────────────────────────────────────────

const aLojaDoAviso = ({ s, a }: Toque): Promise<LojaDaCozinha | null> => (a.unidadeId ? s.loja(a.tenantId, a.unidadeId) : Promise.resolve(null));

/** `comLoja`: a tela lê a loja do endereço, e só faz falta a quem tem mais de uma. */
const naTela = ({ a, e }: Toque, rota: string, comLoja = false): { titulo: string; url: string } => ({
  titulo: ABRIR, url: `${enderecoDoApp()}${rota}${comLoja && a.unidadeId && !e.lojaUnica ? `&loja=${a.unidadeId}` : ''}`,
});

type Pergunta = { texto: string; botoes: Botao[] };
/** A mesma pergunta de `propor_acao`, com os botões dela. Nula: o mesmo pedido já foi confirmado e está sendo feito. */
async function aPergunta({ p, e }: Toque, acao: AcaoDaCozinha, pedido: PedidoDaCozinha, antes = ''): Promise<Pergunta | null> {
  const g = await gravarPedidoDaCozinha(p.propostas, e, acao, pedido);
  if (!g) return null;
  const { resumo, parametros } = pedido;
  return { texto: perguntaDaCozinha(acao, `${antes}${resumo}`, DEFINICOES_DA_COZINHA[acao].prazoMin, parametros), botoes: botoesDoPedidoDaCozinha({ id: g.id, procedimento: acao, parametros }) };
}
/** O toque é a autorização do que a mensagem mostrou. Daqui em diante quem confere, grava e responde é o caminho de toda proposta. */
async function autorizar({ p, e, quem, dizer }: Toque, acao: AcaoDaCozinha, pedido: PedidoDaCozinha): Promise<boolean> {
  const naoPode = recusaPeloPerfil(e, acao);
  if (naoPode) return dizer(naoPode.erro);
  const g = await gravarPedidoDaCozinha(p.propostas, e, acao, pedido);
  return g ? p.propostas.responder(idDoBotao(g.id, true), quem) : dizer(T.emAndamento);
}
