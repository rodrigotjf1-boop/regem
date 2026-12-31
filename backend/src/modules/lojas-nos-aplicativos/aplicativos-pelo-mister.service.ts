import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { podeAcessar } from '../../auth/permissoes';
import type { Resultado } from './andamento';
import { ArrumarService } from './arrumar.service';
import { BebidaPelaInternetService } from './bebida/bebida.service';
import { CancelamentosService } from './cancelamentos/cancelamentos.service';
import { ehPresidente, exigirLigado, proibido } from './comum';
import { EscolhasService } from './escolhas.service';
import type { LinhaDaTela } from './linha-do-achado';
import { MudancasComPinService } from './mudancas-com-pin.service';
import {
  acharLinha, acharPedido, arrumarNaConversa, bebidaNaConversa, cancelamentoNaConversa, cancelamentosNaConversa, prontoDaLinha, prontoParaAnotar,
  type AssuntoNaConversa, type Ditado, type NaConversa, type OQueArrumar, type PedidoDeAnotar, type Pronto, type SemPronto,
} from './na-conversa';
import { QuadroService } from './quadro.service';

// AS LOJAS NOS APLICATIVOS PELA CONVERSA COM O MISTER (AP5): as respostas e os pedidos, pelos mesmos serviços das telas, com as mesmas recusas. As frases
// são de `na-conversa.ts`.
//
//  • A permissão é a da tela de cada assunto, e a loja também: aqui não passa ninguém que a tela recusaria.
//  • Preço e foto chegam com o PIN já conferido na página do Mister. A escolha da bebida é só na tela.

export type PerguntaDosAplicativos = { assunto: AssuntoNaConversa; pedido: string; aplicativo: string | null };
export type PedidoNaConversa =
  | { faz: 'arrumar'; oQue: OQueArrumar; item: string; aplicativo: string | null }
  | { faz: 'acertar'; item: string; aplicativo: string | null }
  | ({ faz: 'anotar'; pedido: string; aplicativo: string | null } & PedidoDeAnotar);
/** `indo`: o aplicativo ainda não respondeu, e quem chamou pergunta de novo em `acompanhar`. */
export type FeitoNoAplicativo = { como: Resultado['como']; texto: string };

/** Quais telas cada assunto abre: são as permissões das rotas delas. */
const TELA = { arrumar: 'loja', bebida: 'loja', cancelamentos: 'pedidos' } as const;

@Injectable()
export class AplicativosPeloMisterService {
  constructor(
    private readonly quadro: QuadroService,
    private readonly arrumar: ArrumarService,
    private readonly escolhas: EscolhasService,
    private readonly mudancas: MudancasComPinService,
    private readonly cancelamentos: CancelamentosService,
    private readonly bebida: BebidaPelaInternetService,
  ) {}

  // ─── A pergunta ────────────────────────────────────────────────────────────

  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDosAplicativos, agora = new Date()): Promise<NaConversa | SemPronto> {
    exigirTela(u, q.assunto, unidade);
    if (q.assunto === 'arrumar') return arrumarNaConversa(await this.quadro.ler(u, unidade, agora));
    if (q.assunto === 'bebida') return bebidaNaConversa(await this.bebida.ler(u, unidade));
    const lista = await this.cancelamentos.ler(u, unidade, agora);
    if (!q.pedido) return cancelamentosNaConversa(lista);
    const l = acharPedido(lista.linhas, { numero: q.pedido, aplicativo: q.aplicativo });
    return 'erro' in l ? l : cancelamentoNaConversa(await this.cancelamentos.abrir(u, unidade, l.id, agora));
  }

  // ─── O que a mensagem mostra antes ─────────────────────────────────────────

  /** Sem mandar nada a aplicativo nenhum e sem gravar. */
  async preparar(u: AuthUser, unidade: string | null, p: PedidoNaConversa, agora = new Date()): Promise<Pronto | SemPronto> {
    if (p.faz === 'anotar') {
      exigirTela(u, 'cancelamentos', unidade);
      const l = acharPedido((await this.cancelamentos.ler(u, unidade, agora)).linhas, { numero: p.pedido, aplicativo: p.aplicativo });
      return 'erro' in l ? l : prontoParaAnotar(await this.cancelamentos.abrir(u, unidade, l.id, agora), p, { id: unidade });
    }
    exigirTela(u, 'arrumar', unidade);
    const oQue = p.faz === 'arrumar' ? p.oQue : 'acertar';
    const l = acharLinha((await this.quadro.ler(u, unidade, agora)).linhas, { oQue, item: p.item, aplicativo: p.aplicativo });
    return 'erro' in l ? l : prontoDaLinha(l, oQue, ehPresidente(u));
  }

  /** O mesmo, a partir do botão de um aviso: os achados são os dele. */
  async pelosAchados(u: AuthUser, unidade: string | null, ids: readonly string[], oQue: OQueArrumar | 'acertar', agora = new Date()): Promise<Pronto | SemPronto> {
    const l = await this.linhaDos(u, unidade, ids, agora);
    if (!l || (l.nivel === 'quieto') !== (oQue === 'voltar_a_avisar')) return { erro: 'Isto não está mais diferente no aplicativo.' };
    return prontoDaLinha(l, oQue, ehPresidente(u));
  }
  /** "Já contestei", "Aceitou" e "Voltou" no botão de um aviso: o pedido é o dele, e o dia é hoje. */
  async peloPedido(u: AuthUser, unidade: string | null, id: string, oQue: PedidoDeAnotar['oQue'], agora = new Date()): Promise<Pronto | SemPronto> {
    exigirTela(u, 'cancelamentos', unidade);
    return prontoParaAnotar(await this.cancelamentos.abrir(u, unidade, id, agora), { oQue, dia: null, protocolo: null, motivo: null }, { id: unidade });
  }

  /** O passo a passo do que só se faz no Portal, com o que acontece se ninguém mudar. */
  async passos(u: AuthUser, unidade: string | null, ids: readonly string[], agora = new Date()): Promise<{ nome: string; passos: string[] } | null> {
    const l = await this.linhaDos(u, unidade, ids, agora);
    const passos = l?.gaveta.partes.find((p) => p.passos)?.passos;
    return l && passos ? { nome: l.nome, passos } : null;
  }
  private async linhaDos(u: AuthUser, unidade: string | null, ids: readonly string[], agora: Date): Promise<LinhaDaTela | null> {
    exigirTela(u, 'arrumar', unidade);
    return (await this.quadro.montar(u, unidade, agora)).linhas.find((l) => l.ids.some((id) => ids.includes(id))) ?? null;
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  /** O que a mensagem mostrou, pelo serviço da tela. A recusa sobe com a frase dela. */
  async fazer(u: AuthUser, d: Ditado, agora = new Date()): Promise<FeitoNoAplicativo> {
    if (d.faz === 'anotar') return { como: 'feito', texto: await this.anotar(u, d, agora) };
    exigirTela(u, 'arrumar', d.lojaId);
    if (d.faz === 'preco') return dito(await this.mudancas.acertarAutorizado(u, d.lojaId, { id: d.id, de: d.de, para: d.para }, agora));
    if (d.faz === 'foto') return dito(await this.mudancas.fotoAutorizada(u, d.lojaId, d.ids, agora));
    const { oQue, ids, lojaId } = d;
    switch (oQue) {
      case 'arrumar':
        return dito(await this.arrumar.arrumar(u, lojaId, { ids }, agora));
      case 'hoje_nao_abre':
        return dito(await this.escolhas.hojeNaoAbre(u, lojaId, { id: ids[0], quando: 'hoje' }, agora));
      case 'ate_eu_dizer':
        return dito(await this.escolhas.hojeNaoAbre(u, lojaId, { id: ids[0], quando: 'ate_eu_dizer' }, agora));
      case 'deixar_pausado':
        return dito(await this.escolhas.deProposito(u, lojaId, { ids, prazo: 'hoje' }, agora));
      case 'de_proposito':
        return dito(await this.escolhas.deProposito(u, lojaId, { ids, prazo: 'sempre' }, agora));
      case 'de_proposito_30_dias':
        return dito(await this.escolhas.deProposito(u, lojaId, { ids, prazo: '30dias' }, agora));
      case 'ja_mudei':
        return dito(await this.escolhas.jaMudei(u, lojaId, { id: ids[0], em: dataNoFuso(agora) }, agora));
      case 'voltar_a_avisar':
        return dito(await this.escolhas.voltarAAvisar(u, lojaId, { ids }, agora));
    }
  }

  /** Onde chegou o que foi pedido. Aqui nada se pede de novo. */
  async acompanhar(u: AuthUser, d: Ditado, agora = new Date()): Promise<FeitoNoAplicativo> {
    if (d.faz === 'anotar') return { como: 'feito', texto: 'Está anotado.' };
    exigirTela(u, 'arrumar', d.lojaId);
    return dito(await this.arrumar.acompanhar(u, d.lojaId, { ids: d.faz === 'preco' ? [d.id] : d.ids }, agora));
  }

  private async anotar(u: AuthUser, d: Extract<Ditado, { faz: 'anotar' }>, agora: Date): Promise<string> {
    const [c, unidade, { id, versao, dia }] = [this.cancelamentos, u.unidadeId ?? null, d];
    exigirTela(u, 'cancelamentos', unidade);
    switch (d.oQue) {
      case 'contestei':
        return (await c.contestei(u, unidade, id, { versao, dia, ...(d.protocolo ? { protocolo: d.protocolo } : {}) }, agora)).frase;
      case 'aceitou':
      case 'nao_aceitou':
        return (await c.respondeu(u, unidade, id, { versao, resposta: d.oQue, ...(d.motivo && d.oQue === 'nao_aceitou' ? { motivo: d.motivo } : {}) }, agora)).frase;
      case 'voltou':
        return (await c.voltou(u, unidade, id, { versao, dia }, agora)).frase;
      case 'deixar_para_la':
        return (await c.largar(u, unidade, id, { versao }, agora)).frase;
      case 'desfazer':
        return (await c.desfazer(u, unidade, id, { versao }, agora)).frase;
    }
  }
}

const dito = ({ resultado }: { resultado: Resultado }): FeitoNoAplicativo => ({ como: resultado.como, texto: resultado.frase });

/** A MESMA régua das rotas de cada tela: o papel, a permissão e a loja de quem está preso a uma, a de agora. */
function exigirTela(u: AuthUser, assunto: AssuntoNaConversa, unidade: string | null): void {
  exigirLigado();
  if (ehPresidente(u)) return;
  if (u.unidadeId && unidade !== u.unidadeId) throw proibido('Esta loja não é a sua.', 'LOJA_NAO_PERMITIDA');
  if (u.categoria === 'gerente' && podeAcessar(u.permissoes, TELA[assunto])) return;
  throw proibido(assunto === 'cancelamentos' ? 'O seu perfil não abre os pedidos do Atendimento.' : 'O seu perfil não abre a Gestão do catálogo.', 'SEM_PERMISSAO');
}
