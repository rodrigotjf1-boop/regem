// DO QUE A PESSOA CONTOU AO QUE SE GRAVA NA COZINHA (fase S5) — regras puras. A IA leu a conversa e pediu a ação; aqui o pedido dela encontra
// o que a loja tem agora: qual geladeira, qual etiqueta, qual prato, quem confere. Mais de um serve, ou nenhum, a resposta diz o que perguntar.
//
//  • O número, o destino da comida e o que foi feito têm de ter saído da PESSOA, agora (V126, V132): sem isso não vira pergunta com botão.
//  • Aqui também estão os botões que são só da cozinha e a linha do que espera um toque, no contexto da IA.
import { somarDias } from '../../common/data';
import { conferirGrau, foraDaFaixa, grau, lerGrau, relogioDaLoja } from '../cozinha/cozinha-contas';
import type { DestinoDaComida } from '../cozinha/cozinha-textos';
import { daPessoa, deFora } from '../governo/governo.textos';
import type { CursoDaLoja, PessoaDaTarefa } from '../seguranca-alimentos/alimentos-mister.service';
import { nomeEMarca } from '../seguranca-alimentos/recolhidos-contas';
import type { RecolhidosNaTela } from '../seguranca-alimentos/recolhidos.service';
import {
  doEquipamento, ehAcaoDaCozinha, noEquipamento, prontaAComida, prontaAConferencia, prontaAMedida, prontoOCurso, prontoOPrazo, TEXTOS_DA_COZINHA_NO_MISTER as T, titulosDosBotoes,
  type AcaoDaCozinha, type ParametrosDaCozinha, type PedidoDaCozinha, type PrazoAMudar,
} from './mister-acoes-cozinha';
import { motivoDito } from './mister-acoes-notas-compra';
import type { AbaDaCozinha, GavetaDaCozinha, PrazosDaLoja } from './mister-cozinha-consulta';
import { acharPeloNome, deOndeVeioAMedida, disseODestino } from './mister-cozinha-fala';
import { chao } from './mister-cozinha-recusas';
import { botaoDaCozinha, type ToqueDaCozinha } from './mister-cozinha-toques';
import { falaDaPessoa } from './mister-midia.regras';
import { botoesDaProposta } from './mister-procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Pedido<A extends AcaoDaCozinha> = Extract<ParametrosDaCozinha, { acao: A }>;
export type Erro = { erro: string };
type Loja = { id: string; nome: string };
type Equipamento = AbaDaCozinha['equipamentos'][number];

export const nomesDe = (l: readonly { nome: string }[]): string[] => [...new Set(l.map((x) => deFora(x.nome, 80)))];

// ─── A medida ────────────────────────────────────────────────────────────────

function oEquipamentoDito(aba: AbaDaCozinha, dito: string): Equipamento | Erro {
  if (!aba.ligada) return { erro: T.cozinhaDesligada };
  if (!aba.equipamentos.length) return { erro: T.semEquipamentos };
  const achados = acharPeloNome(aba.equipamentos, dito);
  if (achados.length === 1) return achados[0];
  return { erro: achados.length ? T.qualEquipamento(nomesDe(achados)) : T.naoAcheiOEquipamento(dito, nomesDe(aba.equipamentos)) };
}

/** `deAgora`: o que a pessoa mandou nos últimos minutos, como chegou. `em`: agora, que é a única hora que a medida pode ter. */
export function aMedidaDaConversa(aba: AbaDaCozinha, c: Pedido<'anotar_medida'>, deAgora: readonly string[], em: number): PedidoDaCozinha | Erro {
  const q = oEquipamentoDito(aba, c.equipamento);
  if ('erro' in q) return q;
  const dito = lerGrau(c.grau);
  if (dito === null) return { erro: T.pecaONumero };
  // De onde saiu vem antes de o número parecer certo: o inventado não vira "confirma?".
  const veio = deOndeVeioAMedida(dito, deAgora);
  if (!veio) return { erro: T.numeroSemOrigem(grau(dito)) };
  if (veio === 'encaminhada') return { erro: T.numeroDeOutraPessoa };
  const conta = conferirGrau(q.tipo, c.grau, c.confirmado);
  if ('recusa' in conta) return { erro: conta.recusa.confirmavel ? T.confirmeONumero(conta.recusa.message) : conta.recusa.message };
  const { valor } = conta;
  return prontaAMedida(aba.loja, {
    equipamento: { id: q.id, nome: q.nome, tipo: q.tipo }, valor, em, hora: relogioDaLoja(aba.loja.fuso).hora(em), daFoto: veio === 'foto',
    fora: foraDaFaixa(q.tipo, q.limite, valor) ? q.temDeFicar : null,
  });
}

// ─── A comida que estava dentro ──────────────────────────────────────────────

/** De qual equipamento a pessoa fala: só o que está fora da faixa agora tem comida esperando decisão. */
export function oQueSaiuDaFaixa(aba: AbaDaCozinha, dito: string | null): Equipamento | Erro {
  if (!aba.ligada) return { erro: T.cozinhaDesligada };
  const foras = aba.equipamentos.filter((e) => e.situacao === 'fora');
  if (dito) {
    const q = oEquipamentoDito(aba, dito);
    const dosForas = acharPeloNome(foras, dito);
    if (dosForas.length === 1) return dosForas[0];
    if ('erro' in q) return dosForas.length ? { erro: T.qualEstaFora(nomesDe(dosForas)) } : q;
    return { erro: T.naFaixa(q.nome) };
  }
  if (foras.length === 1) return foras[0];
  return { erro: foras.length ? T.qualEstaFora(nomesDe(foras)) : T.nadaForaDaFaixa };
}

/** `falas`: tudo o que a pessoa disse nesta conversa, a de agora primeiro. */
export function aComidaDaConversa(loja: Loja, g: GavetaDaCozinha, c: Pedido<'comida_da_medida'>, falas: readonly string[], deAgora: readonly string[]): PedidoDaCozinha | Erro {
  if (!g.comida) return { erro: T.naFaixa(g.equipamento.nome) };
  if (c.nota && !motivoDito(c.nota, falas)) return { erro: T.notaSemOrigem };
  // O destino que a IA mandou sem a palavra da pessoa não vale: os três botões perguntam.
  const destino = c.destino && disseODestino(c.destino, deAgora.map(falaDaPessoa)) ? c.destino : null;
  if (!c.nota && !destino) return { erro: T.pecaANota };
  return prontaAComida(loja, { equipamento: { id: g.equipamento.id, nome: g.equipamento.nome }, medidaId: g.comida.medidaId, nota: c.nota, destino });
}

// ─── O prazo da etiqueta ─────────────────────────────────────────────────────

/** O mesmo nome pode ser um produto e uma ficha, fechado e aberto: a pergunta mostra todos os que passam do limite. `lojaId`: a de `l`. */
export function oPrazoDaConversa(l: PrazosDaLoja, dito: string, lojaId: string | null): PedidoDaCozinha | Erro {
  const porNome = new Map<string, { nome: string; prazos: PrazosDaLoja['prazos'] }>();
  for (const p of l.prazos) {
    const chave = chao(p.nome).trim();
    const juntos = porNome.get(chave);
    if (juntos) juntos.prazos.push(p);
    else porNome.set(chave, { nome: p.nome, prazos: [p] });
  }
  const achados = acharPeloNome([...porNome.values()], dito);
  if (achados.length !== 1) return { erro: achados.length ? T.qualEtiqueta(nomesDe(achados)) : T.naoAcheiAEtiqueta(dito) };
  const [{ nome, prazos }] = achados;
  const passam = prazos.filter((p) => p.mudarPara !== null && p.dias !== null);
  if (!passam.length) return { erro: T.etiquetaNoMaximo(deFora(nome, 80)) };
  const itens = passam.map((p): PrazoAMudar => ({ fonte: p.fonte, id: p.id, uso: p.uso, de: p.dias as number, para: p.mudarPara as number }));
  return prontoOPrazo(nome, itens, [...new Set(passam.flatMap((p) => p.maximo ?? []))].join(' ') || null, l.variasLojas, lojaId);
}

// ─── O lote do recolhido ─────────────────────────────────────────────────────

export function aConferenciaDaConversa(loja: Loja, lista: RecolhidosNaTela, pessoas: readonly PessoaDaTarefa[], c: Pedido<'pedir_conferencia_do_lote'>): PedidoDaCozinha | Erro {
  const esperam = lista.itens.filter((i) => i.situacao === 'confira').map((i) => ({ ...i, comMarca: nomeEMarca(i) }));
  const quais = nomesDe(esperam.map((i) => ({ nome: i.comMarca })));
  if (!esperam.length) return { erro: c.produto && lista.itens.length ? T.naoAcheiORecolhido(c.produto, quais) : T.nadaRecolhido };
  const achados = c.produto ? acharPeloNome(esperam.map((i) => ({ nome: i.comMarca, i })), c.produto).map((x) => x.i) : esperam;
  if (achados.length !== 1) return { erro: achados.length ? T.qualRecolhido(nomesDe(achados.map((i) => ({ nome: i.comMarca })))) : T.naoAcheiORecolhido(c.produto as string, quais) };
  if (!pessoas.length) return { erro: T.ninguemParaPedir };
  const quem = c.quem ? acharPeloNome(pessoas, c.quem) : pessoas.filter((p) => p.responde);
  if (quem.length !== 1) {
    if (quem.length) return { erro: T.qualPessoa(nomesDe(quem)) };
    return { erro: c.quem ? T.naoAcheiQuemConfere(c.quem, nomesDe(pessoas)) : T.digaQuemConfere(nomesDe(pessoas)) };
  }
  const [{ id, nome, funcaoId, hoje }] = quem;
  if (!funcaoId) return { erro: T.semFuncao(deFora(nome, 60)) };
  const [r] = achados;
  return prontaAConferencia(loja, { recolhido: { id: r.id, nome: r.nome, marca: r.marca, naLoja: r.naLoja }, pessoa: { id, nome, funcaoId, hoje } });
}

/** O recolhido por causa de quem o prato sai: os que ainda estão na loja, conferidos ou não. */
export function oRecolhidoDoPrato(lista: RecolhidosNaTela, dito: string | null): RecolhidosNaTela['itens'][number] | Erro {
  const aqui = lista.itens.filter((i) => i.situacao === 'confira' || i.situacao === 'separado').map((i) => ({ nome: nomeEMarca(i), i }));
  const achados = dito ? acharPeloNome(aqui, dito) : aqui;
  return achados.length === 1 ? achados[0].i : { erro: T.digaPorQualRecolhido(nomesDe(achados.length ? achados : aqui)) };
}

// ─── O prato ─────────────────────────────────────────────────────────────────

/**
 * `null` = nenhum desta lista: quem chama procura na próxima. O mesmo prato em dois casos é um só, e vale o primeiro. `lojas`: as que a
 * pessoa ainda não disse, porque o mesmo nome pode ser um prato em cada uma.
 */
export function oPratoDito<P extends { id: string; nome: string }>(pratos: readonly P[], dito: string, lojas: readonly string[] = []): P | Erro | null {
  const vistos = new Set<string>();
  const achados = acharPeloNome(pratos.filter((p) => !vistos.has(p.id) && vistos.add(p.id)), dito);
  if (achados.length <= 1) return achados[0] ?? null;
  if (new Set(achados.map((p) => chao(p.nome).trim())).size > 1) return { erro: T.qualPrato(nomesDe(achados)) };
  return { erro: lojas.length > 1 ? T.digaALoja(lojas) : T.pratosIguais(deFora(achados[0].nome, 80)) };
}

// ─── O curso ─────────────────────────────────────────────────────────────────

/** O prazo sugerido, o mesmo da tela. */
export const DIAS_DO_CURSO = 10;

export function oCursoDaConversa(loja: Loja, e: CursoDaLoja, c: Pedido<'mandar_curso'>): PedidoDaCozinha | Erro {
  if (!e.onde) return { erro: T.semEnderecoDoCurso };
  const jaTem = (p: CursoDaLoja['pessoas'][number]): boolean => p.mandadoAte !== null && p.mandadoAte >= e.hoje;
  let vao: CursoDaLoja['pessoas'];
  if (c.pessoas.length) {
    const achados = c.pessoas.map((dito) => ({ dito, quem: acharPeloNome(e.pessoas, dito) }));
    const sem = achados.filter((x) => !x.quem.length).map((x) => x.dito);
    if (sem.length) return { erro: T.naoAcheiNoCurso(sem) };
    const varias = achados.find((x) => x.quem.length > 1);
    if (varias) return { erro: T.qualPessoa(nomesDe(varias.quem)) };
    vao = [...new Map(achados.map((x) => [x.quem[0].id, x.quem[0]])).values()];
    const feitos = vao.filter((p) => p.curso === 'ok');
    if (feitos.length) return { erro: T.jaTemOCurso(nomesDe(feitos)) };
  } else {
    const faltam = e.pessoas.filter((p) => p.curso === 'falta');
    if (!faltam.length) return { erro: T.ninguemFaltaCurso };
    vao = faltam.filter((p) => !jaTem(p));
    if (!vao.length) return { erro: T.cursoJaMandado(nomesDe(faltam)) };
  }
  const prazo = c.prazo ?? somarDias(e.hoje, DIAS_DO_CURSO);
  if (prazo < e.hoje) return { erro: T.prazoDoCursoPassou };
  return prontoOCurso(loja, { pessoas: vao.map(({ id, nome }) => ({ id, nome })), onde: e.onde, prazo }, e.hoje);
}

// ─── Os botões ───────────────────────────────────────────────────────────────

type Botao = { id: string; titulo: string };
const TITULO_DO_DESTINO: Record<DestinoDaComida, string> = { segue: 'Segue em uso', separei: 'Separei', descartei: 'Descartei' };
export const ehDestinoTocado = (t: ToqueDaCozinha): t is DestinoDaComida => t in TITULO_DO_DESTINO;
/** "Segue em uso", "Separei", "Descartei". */
export const botoesDoDestino = (propostaId: string): Botao[] => (Object.keys(TITULO_DO_DESTINO) as DestinoDaComida[]).map((d) => botaoDaCozinha(d, propostaId, TITULO_DO_DESTINO[d]));

/** Os botões de uma proposta da cozinha, na mensagem e em Mister › Para você (os títulos têm até 20 letras). */
export function botoesDoPedidoDaCozinha(p: { id: string; procedimento: string; parametros?: any }): Botao[] {
  const acao = p.procedimento as AcaoDaCozinha;
  return acao === 'comida_da_medida' && !p.parametros?.destino ? botoesDoDestino(p.id) : botoesDaProposta(p.id, titulosDosBotoes(acao, p.parametros));
}

// ─── O que espera a pessoa, no contexto da IA ────────────────────────────────

/** Uma linha por proposta aberta: o que a pessoa ainda não respondeu, e com que campos pedir se ela responder por escrito. */
export function linhaDoQueEspera(p: { procedimento: string; parametros?: any }): string | null {
  const d = p.parametros ?? {};
  const nota = d.nota ? `, oQueFoiFeito "${daPessoa(d.nota, 200)}"` : '';
  if (!ehAcaoDaCozinha(p.procedimento)) return null;
  switch (p.procedimento) {
    case 'anotar_medida':
      return `Você perguntou se é isso: ${grau(Number(d.valor))} ${noEquipamento(d.equipamento)}, às ${d.hora}. Espera o toque em "É isso". Se a pessoa corrigir o número por escrito, use propor_acao com anotar_medida e o número novo.`;
    case 'comida_da_medida':
      return d.destino
        ? `O que foi feito com a comida ${doEquipamento(d.equipamento)} espera o toque em "É isso".`
        : `Você perguntou o que houve com a comida ${doEquipamento(d.equipamento)}. Se a pessoa disser por escrito, use propor_acao com comida_da_medida, equipamentoDaCozinha "${d.equipamento}"${nota} e destinoDaComida.`;
    case 'mudar_prazo_da_etiqueta':
      return `A mudança do prazo da etiqueta de "${deFora(d.nome, 80)}" espera o toque da pessoa.`;
    case 'pedir_conferencia_do_lote':
      return `O pedido a ${deFora(d.pessoa, 60)} para conferir o lote (${deFora(d.produto, 120)}) espera o toque da pessoa. Se ela disser outro nome, use propor_acao com pedir_conferencia_do_lote e quemConfere.`;
    case 'tirar_de_venda':
      return `Tirar "${deFora(d.prato, 80)}" de venda espera o toque da pessoa: ele continua à venda.`;
    default:
      return `Mandar o curso para ${nomesDe((Array.isArray(d.nomes) ? d.nomes : []).map((nome: unknown) => ({ nome: String(nome) }))).slice(0, 8).join(', ')} espera o toque em "Pode mandar".`;
  }
}

