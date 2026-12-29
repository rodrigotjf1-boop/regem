// O QUE O MISTER PEDE E GRAVA NA COZINHA (fase S5): os dois lados de cada ação. `prepararNaCozinha` confere o que a IA pediu com o que a loja
// tem agora, sem gravar nada; `fazerNaCozinha` grava o que a proposta autorizada mostrou, pelo serviço da tela, que confere tudo de novo. As
// recusas dele sobem como vieram: quem as escreve à pessoa é `mister-cozinha.service.ts`.
//
// NADA AQUI volta um prato à venda, aumenta um prazo, preenche medida que ninguém fez, assina procedimento ou fala com um órgão.
import { HttpException } from '@nestjs/common';
import { uuidDeChave } from '../../common/id-deterministico';
import type { AuthUser } from '../../auth/auth-user';
import { minuscula, relogioDaLoja } from '../cozinha/cozinha-contas';
import { ehDestino } from '../cozinha/cozinha-textos';
import { plural } from '../seguranca-alimentos/equipe-contas';
import type { LojaDaCozinha } from '../seguranca-alimentos/alimentos.comum';
import type { AlimentosMisterService } from '../seguranca-alimentos/alimentos-mister.service';
import type { DeOnde, RetratoDoPrato } from '../seguranca-alimentos/fora-de-venda.service';
import type { TarefaDefService } from '../tarefa/tarefa-def.service';
import type { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import {
  conferenciaPedida, comOsBotoesDaComida, fraseDaComida, fraseDaMedida, fraseDaRetirada, motivoDaRecusaDaCozinha, ONDE_FICAM_OS_PRAZOS, PRAZO_MUDADO, prontaAComida, prontoParaTirar,
  tarefaDoLote, TEXTOS_DA_COZINHA_NO_MISTER as T, type AcaoDaCozinha, type ParametrosDaCozinha, type PedidoDaCozinha, type PrazoAMudar,
} from './mister-acoes-cozinha';
import {
  aComidaDaConversa, aConferenciaDaConversa, aMedidaDaConversa, botoesDoDestino, nomesDe, oCursoDaConversa, oPratoDito, oPrazoDaConversa, oQueSaiuDaFaixa, oRecolhidoDoPrato, type Erro,
} from './mister-cozinha-conversa';
import { casosParaMostrar } from './mister-cozinha-leitura';
import { aLojaDaConversa, codigoDe, gravarPedidoDaCozinha, nomesDasLojas, pessoaDaCozinha, umaLoja, unidadeDaPessoa, type Aqui } from './mister-cozinha.comum';
import type { EscopoDoMister } from './mister-ferramentas.service';
import type { OrigemDosNumeros } from './mister-imagem-numeros';
import type { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ─── Antes do toque ──────────────────────────────────────────────────────────

export async function prepararNaCozinha(s: AlimentosMisterService, e: EscopoDoMister, c: ParametrosDaCozinha, aqui: Aqui, origem: OrigemDosNumeros, agora: number): Promise<PedidoDaCozinha | Erro> {
  const u = pessoaDaCozinha(e);
  if (c.acao === 'tirar_de_venda') return aRetirada(s, e, c, aqui, agora);
  if (c.acao === 'mudar_prazo_da_etiqueta') {
    const lojaId = aLojaDaConversa(e, aqui);
    return oPrazoDaConversa(await s.prazos.ler(e.tenantId, lojaId), c.nome, lojaId);
  }
  const loja = await umaLoja(s, e, aqui);
  if ('erro' in loja) return loja;
  const deAgora = origem.deAgora ?? origem.falas.slice(0, 1);
  switch (c.acao) {
    case 'anotar_medida':
      return aMedidaDaConversa(await s.cozinha.aba(u, loja.id, { lojaId: loja.id }, agora), c, deAgora, agora);
    case 'comida_da_medida': {
      const q = oQueSaiuDaFaixa(await s.cozinha.aba(u, loja.id, { lojaId: loja.id }, agora), c.equipamento);
      return 'erro' in q ? q : aComidaDaConversa(loja, await s.cozinha.equipamento(u, loja.id, q.id, agora), c, origem.falas, deAgora);
    }
    case 'pedir_conferencia_do_lote': {
      const pedido = aConferenciaDaConversa(loja, await s.recolhidos.lista(u, loja.id, loja.id, agora), await s.quemRecebeTarefa(e.tenantId, loja, agora), c);
      if ('erro' in pedido) return pedido;
      const ja = await s.tarefaDeHoje(e.tenantId, loja, tarefaDoLote(String(pedido.parametros.produto)).titulo, agora);
      return ja ? { erro: T.loteJaPedido(ja.quem) } : pedido;
    }
    default:
      return oCursoDaConversa(loja, await s.cursoDaLoja(u, loja, new Date(agora)), c);
  }
}

type Retirada = Extract<ParametrosDaCozinha, { acao: 'tirar_de_venda' }>;
type Achado = { prato: { id: string; nome: string }; de: DeOnde };

/** O mesmo retrato que o "Tirar de venda" da tela mostra antes. */
async function aRetirada(s: AlimentosMisterService, e: EscopoDoMister, c: Retirada, aqui: Aqui, agora: number): Promise<PedidoDaCozinha | Erro> {
  const achado = await oPratoEPorQue(s, e, c, aqui, agora);
  if ('erro' in achado) return achado;
  const { prato, de } = achado;
  const r = await s.foraDeVenda.retrato(pessoaDaCozinha(e), unidadeDaPessoa(e), prato.id, de);
  return r.fora ? { erro: T.jaForaDeVenda(nomesDe([r.produto])[0]) } : doRetrato(r, de);
}
export const doRetrato = (r: RetratoDoPrato, de: DeOnde): PedidoDaCozinha =>
  prontoParaTirar({
    prato: r.produto, origem: de.origem, origemId: de.origemId ?? null, todas: de.todas === true, lojas: r.lojas, combos: r.combos, canais: r.canais, pedidos: r.pedidos.length, aviso: r.aviso,
  });

async function oPratoEPorQue(s: AlimentosMisterService, e: EscopoDoMister, c: Retirada, aqui: Aqui, agora: number): Promise<Achado | Erro> {
  const u = pessoaDaCozinha(e);
  const lojaId = aLojaDaConversa(e, aqui);
  const doCardapio = async (loja: string | null, de: DeOnde): Promise<Achado | Erro> => {
    const p = oPratoDito(await s.pratos(e.tenantId, loja), c.prato, loja ? [] : nomesDasLojas(e));
    if (!p) return { erro: T.naoAcheiOPrato(c.prato) };
    return 'erro' in p ? p : { prato: p, de };
  };

  if (c.porCausaDe === 'passou_mal') {
    const casos = await casosParaMostrar(s, e, lojaId, agora);
    if (!casos.length) return { erro: T.semCasoAberto };
    const deles = casos.flatMap((x) => x.pratos.map((p) => ({ ...p, caso: x.id })));
    const achado = oPratoDito(deles, c.prato, lojaId ? [] : nomesDasLojas(e));
    if (achado) return 'erro' in achado ? achado : { prato: achado, de: { origem: 'caso', origemId: achado.caso } };
    // Com um caso só, o prato que o pedido não trazia também sai por causa dele. Com vários, não dá para saber de qual a pessoa fala.
    if (casos.length > 1) return { erro: T.pratoForaDosCasos(c.prato, nomesDe(deles)) };
    return doCardapio(casos[0].loja?.id ?? lojaId, { origem: 'caso', origemId: casos[0].id });
  }

  if (c.porCausaDe === 'recolhido') {
    const loja = await umaLoja(s, e, aqui);
    if ('erro' in loja) return loja;
    const r = oRecolhidoDoPrato(await s.recolhidos.lista(u, loja.id, loja.id, agora), c.recolhido);
    if ('erro' in r) return r;
    const de: DeOnde = { origem: 'recolhido', origemId: r.id };
    const achado = oPratoDito((await s.recolhidos.abrir(u, loja.id, r.id, agora)).onde.pratos, c.prato);
    if (achado) return 'erro' in achado ? achado : { prato: achado, de };
    // A ficha técnica pode não dizer que o prato leva: quem sabe é a pessoa.
    return doCardapio(loja.id, de);
  }

  const todas = c.todas && !aqui.atual && e.lojas.length > 1;
  if (!lojaId && !todas && e.lojas.length) return { erro: T.digaOndeTirar(nomesDasLojas(e)) };
  return doCardapio(todas ? null : lojaId, { origem: 'a_mao', lojaId: todas ? null : lojaId, todas });
}

// ─── Depois do toque ─────────────────────────────────────────────────────────

/** A proposta como `MisterPropostasService` a entrega a quem executa. */
export interface PropostaAutorizada {
  id: string;
  procedimento: string;
  unidadeId?: string | null;
  parametros: any;
  /** Quando a pessoa tocou. */
  respondidaEm?: unknown;
}
export interface FeitoNaCozinha {
  feita: boolean;
  texto: string;
  /** A pergunta que o que foi feito abriu, na mesma mensagem. */
  mais?: { botoes: { id: string; titulo: string }[] };
}
export interface PecasDaCozinha {
  propostas: MisterPropostasService;
  defs?: TarefaDefService;
  tarefas?: TarefaInstanciaService;
}
const sim = (texto: string, botoes: { id: string; titulo: string }[] = []): FeitoNaCozinha => ({ feita: true, texto, ...(botoes.length ? { mais: { botoes } } : {}) });
/** "Não deu: …": quem lê vê esta frase depois dos dois-pontos. */
const nao = (texto: string): FeitoNaCozinha => ({ feita: false, texto });

export async function fazerNaCozinha(s: AlimentosMisterService, p: PropostaAutorizada, e: EscopoDoMister, com: PecasDaCozinha, agora: number): Promise<FeitoNaCozinha> {
  const d = p.parametros ?? {};
  const u = pessoaDaCozinha(e);
  // A mesma autorização feita duas vezes grava uma só. O pedido igual renova a proposta: autorizado de novo, é outro, e a hora do toque diz.
  const chave = uuidDeChave('mister:cozinha', p.id, String(p.respondidaEm ?? ''));
  const acao = p.procedimento as AcaoDaCozinha;
  if (acao === 'mudar_prazo_da_etiqueta') return osPrazos(s, u, d);
  if (acao === 'tirar_de_venda') {
    const r = await s.foraDeVenda.tirar(u, unidadeDaPessoa(e), {
      origem: d.origem, origemId: d.origemId ?? null, lojaId: d.lojaId ?? null, todas: d.todas === true, produtoId: String(d.produtoId), pedido: chave,
    });
    return r.fora ? sim(fraseDaRetirada(r.produto.nome, { frase: r.frase, canais: r.canais, pedidos: r.pedidos.length })) : nao(r.frase);
  }

  const loja = p.unidadeId && e.lojas.some((l) => l.id === p.unidadeId) ? await s.loja(e.tenantId, p.unidadeId) : null;
  if (!loja) return nao('a loja deste pedido não está mais ao seu alcance. Nada foi feito.');
  switch (acao) {
    case 'anotar_medida':
      return aMedida(s, u, e, loja, d, chave, com.propostas, agora);
    case 'comida_da_medida': {
      const nota = typeof d.nota === 'string' && d.nota ? d.nota : null;
      const destino = ehDestino(d.destino) ? d.destino : null;
      if (!nota && !destino) return nao('falta dizer o que foi feito. Nada foi anotado.');
      await s.medidas.decidir(u, loja.id, { id: chave, medidaId: d.medidaId, ...(destino ? { destino } : {}), ...(nota ? { nota } : {}) }, 'mister', agora);
      return sim(fraseDaComida(String(d.equipamento), nota, destino));
    }
    case 'pedir_conferencia_do_lote':
      return aConferencia(s, u, e, loja, d, com, agora);
    default:
      return sim((await s.equipe.mandarCurso(u, loja.id, { lojaId: loja.id, pessoas: d.pessoas, onde: d.onde, prazo: d.prazo, pedido: chave }, new Date(agora))).feito);
  }
}

/** A medida, com a hora em que a pessoa a contou: a que a mensagem mostrou. Fora da faixa, a comida que estava dentro vira a pergunta seguinte. */
async function aMedida(
  s: AlimentosMisterService, u: AuthUser, e: EscopoDoMister, loja: LojaDaCozinha, d: any, chave: string, propostas: MisterPropostasService, agora: number,
): Promise<FeitoNaCozinha> {
  const r = await s.medidas.anotar(u, loja.id, { id: chave, equipamentoId: String(d.equipamentoId), valor: String(d.valor), confirmado: true }, 'mister', Number(d.em));
  const medida = { equipamento: String(d.equipamento), valor: Number(d.valor), hora: String(d.hora) };
  if (!r.fora) return sim(fraseDaMedida({ ...medida, fora: null }));
  // Já está anotada: o que falhar daqui para a frente não vira "não deu".
  const g = await s.cozinha.equipamento(u, loja.id, String(d.equipamentoId), agora).catch(() => null);
  if (g?.comida?.medidaId !== chave) return sim(r.texto);
  const frase = comOsBotoesDaComida(fraseDaMedida({ ...medida, fora: { detalhe: g.topo.texto ?? g.topo.titulo, conferir: g.conferir, regra: g.comida.regra.texto } }));
  const pergunta = prontaAComida(loja, { equipamento: { id: g.equipamento.id, nome: g.equipamento.nome }, medidaId: chave, nota: null, destino: null });
  const q = await gravarPedidoDaCozinha(propostas, e, 'comida_da_medida', pergunta).catch(() => null);
  return sim(frase, q ? botoesDoDestino(q.id) : []);
}

/** Um prazo por vez, como a tela. O que já está no número da mensagem conta como mudado: é a mesma autorização, refeita. */
async function osPrazos(s: AlimentosMisterService, u: AuthUser, d: any): Promise<FeitoNaCozinha> {
  const itens: PrazoAMudar[] = Array.isArray(d.itens) ? d.itens : [];
  if (!itens.length) return nao(`falta dizer qual etiqueta. Nada mudou. Os prazos ficam em ${ONDE_FICAM_OS_PRAZOS}.`);
  let mudados = 0;
  for (const i of itens) {
    try {
      await s.prazos.mudar(u, d.lojaId ?? null, i.fonte, i.id, { uso: i.uso, de: i.de, para: i.para });
    } catch (err) {
      const r: any = err instanceof HttpException ? err.getResponse() : null;
      if (codigoDe(err) !== 'PRAZO_MUDOU' || r?.details?.dias !== i.para) {
        if (!r || !mudados) throw err;
        return nao(`só parte mudou (${mudados} de ${plural(itens.length, 'prazo', 'prazos')}): ${motivoDaRecusaDaCozinha(r)}. Confira em ${ONDE_FICAM_OS_PRAZOS}.`);
      }
    }
    mudados++;
  }
  return sim(PRAZO_MUDADO);
}

/** A tarefa de hoje para quem vai conferir. Tudo se confere antes: a definição que ficasse sem a tarefa não se desfaz. */
async function aConferencia(s: AlimentosMisterService, u: AuthUser, e: EscopoDoMister, loja: LojaDaCozinha, d: any, com: PecasDaCozinha, agora: number): Promise<FeitoNaCozinha> {
  const [produto, pessoa] = [String(d.produto), String(d.pessoa)];
  if (!com.defs || !com.tarefas) return nao('as tarefas não estão disponíveis agora. Nada foi pedido.');
  const r = (await s.recolhidos.lista(u, loja.id, loja.id, agora)).itens.find((i) => i.id === d.recolhidoId);
  if (r?.situacao !== 'confira') return nao(`o lote de ${produto} não espera mais a conferência. Nada foi pedido.`);
  const quem = (await s.quemRecebeTarefa(e.tenantId, loja, agora)).find((x) => x.id === d.pessoaId);
  if (!quem?.funcaoId) return nao(`${pessoa} saiu da equipe desta loja, ou está sem função no cadastro. Nada foi pedido.`);
  const { titulo, descricao } = tarefaDoLote(produto);
  const ja = await s.tarefaDeHoje(e.tenantId, loja, titulo, agora);
  // A mesma pessoa com a mesma tarefa: é esta autorização, refeita, e o que a mensagem prometeu já está de pé.
  if (ja) return ja.quemId === quem.id ? sim(conferenciaPedida(pessoa)) : nao(minuscula(T.loteJaPedido(ja.quem)));
  const def = await com.defs.create(
    e.tenantId, { unidadeId: loja.id, titulo, descricao, funcaoId: quem.funcaoId, prioridade: 'alta', origem: 'avulsa' }, { id: e.colaboradorId, nivel: e.nivel },
  );
  await com.tarefas.instanciar(e.tenantId, { tarefaDefId: def.id, data: relogioDaLoja(loja.fuso).dia(agora), colaboradorResolvidoId: quem.id });
  return sim(conferenciaPedida(pessoa));
}
