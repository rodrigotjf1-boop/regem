import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { podeAcessar } from '../../../auth/permissoes';
import { conflito, diaCurto, ehPresidente, exigirDisponivel, proibido, UUID } from '../avaliacoes.comum';
import { NOME_DO_LUGAR } from '../avaliacoes.regras';
import { AvaliacoesService, LINHAS_NO_MAXIMO } from '../avaliacoes.service';
import type { DecisaoDoMotivo } from '../motivos/motivos.regras';
import { MotivosService, type MotivoComAcao } from '../motivos/motivos.service';
import { prazoDaLei } from '../problemas/problemas.regras';
import { DesculpaService } from '../problemas/desculpa.service';
import { PROBLEMAS_NO_MAXIMO, ProblemasService } from '../problemas/problemas.service';
import { RegistroDoMesService, type QueMes } from '../registro/registro.service';
import { RespostaDaAvaliacaoService } from '../resposta.service';
import {
  acharAvaliacao, acharMotivo, acharProblema, avaliacaoNaConversa, avaliacoesNaConversa, motivosNaConversa, ONDE_FICA_QUEM_TEVE_PROBLEMA, ONDE_FICAM_AS_AVALIACOES, problemaNaConversa, problemasNaConversa,
  prontoDoMotivo, prontoParaADesculpa, prontoParaPublicar, registroNaConversa,
  type AssuntoDaReputacao, type Ditado, type GavetaDaAvaliacao, type GavetaDoProblema, type NaConversa, type Pronto, type SemPronto,
} from './na-conversa';

// AS AVALIAÇÕES E QUEM TEVE PROBLEMA PELA CONVERSA COM O MISTER (RC5): as respostas e os pedidos, pelos mesmos serviços das telas, com as mesmas recusas. As frases
// são de `na-conversa.ts`.
//
//  • A permissão é a da tela de cada assunto, e a loja também: aqui não passa ninguém que a tela recusaria.
//  • Publicar e mandar com brinde só chegam com o PIN já conferido na página do Regem. O limite, a versão, o brinde e o texto se conferem de novo na hora.

export type PerguntaDaReputacao = { assunto: AssuntoDaReputacao; qual: string; mes: QueMes };
export type PedidoDaReputacao =
  | { faz: 'publicar'; qual: string; texto: string }
  | { faz: 'desculpa'; qual: string; texto: string; comBrinde: boolean; brinde: string }
  | { faz: 'motivo'; motivo: string; loja: string; decisao: DecisaoDoMotivo };
/** "Feita" é o que o lugar confirmou, ou o que saiu daqui e ele ainda vai confirmar: a frase diz qual dos dois. */
export type FeitoNaReputacao = { feita: boolean; texto: string };

/** Quais telas cada assunto abre: são as permissões das rotas delas. */
const TELA = { avaliacoes: 'delivery', motivos: 'delivery', registro: 'delivery', problemas: 'pedidos' } as const;

@Injectable()
export class AvaliacoesPeloMisterService {
  constructor(
    private readonly avaliacoes: AvaliacoesService,
    private readonly resposta: RespostaDaAvaliacaoService,
    private readonly motivos: MotivosService,
    private readonly problemas: ProblemasService,
    private readonly desculpa: DesculpaService,
    private readonly registro: RegistroDoMesService,
  ) {}

  // ─── A pergunta ────────────────────────────────────────────────────────────

  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDaReputacao): Promise<NaConversa | SemPronto> {
    exigirTela(u, q.assunto, unidade);
    if (q.assunto === 'registro') return registroNaConversa(await this.registro.tela(u, unidade, { mes: q.mes }));
    if (q.assunto === 'motivos') return motivosNaConversa((await this.avaliacoes.tela(u, unidade)).motivos);
    if (q.assunto === 'avaliacoes') {
      if (!q.qual) return avaliacoesNaConversa(await this.avaliacoes.tela(u, unidade));
      const g = await this.aAvaliacao(u, unidade, q.qual);
      return 'erro' in g ? g : avaliacaoNaConversa(g);
    }
    if (!q.qual) return problemasNaConversa(await this.problemas.tela(u, unidade));
    const g = await this.oProblema(u, unidade, q.qual);
    return 'erro' in g ? g : problemaNaConversa(g);
  }

  /** O motivo de que um aviso fala, como a tela o mostra a esta pessoa. */
  async oMotivo(u: AuthUser, unidade: string | null, motivo: string): Promise<MotivoComAcao | null> {
    exigirTela(u, 'motivos', unidade);
    return (await this.avaliacoes.tela(u, unidade)).motivos.find((x) => x.motivo === motivo && x.lojaId === unidade) ?? null;
  }

  /** O id inteiro vem do aviso; a ref, o número do pedido e o nome, da conversa. */
  private async aAvaliacao(u: AuthUser, unidade: string | null, qual: string): Promise<GavetaDaAvaliacao | SemPronto> {
    if (UUID.test(qual)) return this.avaliacoes.detalhe(u, unidade, qual);
    const a = acharAvaliacao((await this.avaliacoes.tela(u, unidade, { limite: LINHAS_NO_MAXIMO })).itens, qual);
    return 'erro' in a ? a : this.avaliacoes.detalhe(u, unidade, a.id);
  }
  private async oProblema(u: AuthUser, unidade: string | null, qual: string): Promise<GavetaDoProblema | SemPronto> {
    if (UUID.test(qual)) return this.problemas.detalhe(u, unidade, qual);
    const p = acharProblema((await this.problemas.tela(u, unidade, { limite: PROBLEMAS_NO_MAXIMO })).itens, qual);
    return 'erro' in p ? p : this.problemas.detalhe(u, unidade, p.id);
  }

  // ─── O que a mensagem mostra antes ─────────────────────────────────────────

  /** Sem publicar, sem mandar e sem gravar nada. */
  async preparar(u: AuthUser, unidade: string | null, p: PedidoDaReputacao): Promise<Pronto | SemPronto> {
    if (p.faz === 'motivo') {
      exigirTela(u, 'motivos', unidade);
      const m = acharMotivo((await this.avaliacoes.tela(u, unidade)).motivos, p.motivo, p.loja);
      return 'erro' in m ? m : prontoDoMotivo(m, p.decisao);
    }
    if (p.faz === 'publicar') {
      exigirTela(u, 'avaliacoes', unidade);
      const g = await this.aAvaliacao(u, unidade, p.qual);
      const pronto = 'erro' in g ? g : prontoParaPublicar(g, p.texto);
      if ('erro' in pronto || 'erro' in g) return pronto as SemPronto;
      const c = await this.resposta.conferir(u, unidade, g.id, pronto.texto!);
      return c.ok ? pronto : { erro: `${c.diz} Pergunte como a pessoa quer, e mande o texto inteiro.` };
    }
    exigirTela(u, 'problemas', unidade);
    const g = await this.oProblema(u, unidade, p.qual);
    if ('erro' in g) return g;
    return prontoParaADesculpa(g, p, p.comBrinde && p.brinde && g.sit === 'mandar' ? await this.problemas.trocas(u, unidade, g.id) : null);
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  /** O que a mensagem mostrou, pelo serviço da tela. `tentativa`: o id do sim, que repetido não manda de novo. A recusa sobe com a frase dela. */
  async fazer(u: AuthUser, d: Ditado, tentativa: string): Promise<FeitoNaReputacao> {
    if (d.faz === 'motivo') return this.decidir(u, d);
    if (d.faz === 'publicar') {
      exigirTela(u, 'avaliacoes', d.lojaId);
      const g = await this.resposta.publicarAutorizada(u, d.lojaId, d.id, { pedido: tentativa, versao: d.versao, texto: d.texto });
      const lugar = NOME_DO_LUGAR[d.lugar];
      if (g.sit === 'respondida') return { feita: true, texto: `Publicada no ${lugar}.` };
      if (g.sit === 'conferindo') return { feita: true, texto: `Mandei ao ${lugar}, e falta ele confirmar. Só conto como respondida depois disso, e você vê em ${ONDE_FICAM_AS_AVALIACOES}.` };
      return { feita: false, texto: g.envio?.diz ?? `${g.topo.titulo}. ${g.topo.texto}` };
    }
    exigirTela(u, 'problemas', d.lojaId);
    const corpo = { pedido: tentativa, versao: d.versao, texto: d.texto, brinde: d.brinde, marca: d.marca, paga: false };
    const g = await (d.brinde ? this.desculpa.mandarAutorizada(u, d.lojaId, d.id, corpo) : this.desculpa.mandar(u, d.lojaId, d.id, corpo));
    if (g.desculpa?.situacao === 'mandada')
      return { feita: true, texto: `Mandada.${g.desculpa.brinde && g.desculpa.valeAte ? ` O brinde vale até ${diaCurto(g.desculpa.valeAte)}.` : ''} Se a pessoa voltar a pedir, aparece em ${ONDE_FICA_QUEM_TEVE_PROBLEMA}.` };
    if (g.desculpa) return { feita: true, texto: `A mensagem saiu, mas o WhatsApp não confirmou. Olhe a conversa e diga em ${ONDE_FICA_QUEM_TEVE_PROBLEMA} se ela chegou, antes de mandar outra.` };
    return { feita: false, texto: g.naoSaiu ? `${g.naoSaiu.motivo} O brinde e o limite voltaram, e nada foi mandado.` : `${g.topo.titulo}. ${g.topo.texto}` };
  }

  private async decidir(u: AuthUser, d: Extract<Ditado, { faz: 'motivo' }>): Promise<FeitoNaReputacao> {
    exigirTela(u, 'motivos', d.lojaId);
    // A mensagem disse quem receberia o recado: se de lá para cá isso mudou, a pessoa lê de novo antes.
    if (d.decisao === 'avisada') {
      const m = await this.oMotivo(u, d.lojaId, d.motivo);
      if (m?.estado === 'pede' && m.avisar !== d.avisar) throw conflito('Quem recebe o recado desta loja mudou. Nada foi feito.', 'MOTIVO_MUDOU');
    }
    return { feita: true, texto: (await this.motivos.decidir(u, d.lojaId, { lojaId: d.lojaId, motivo: d.motivo, decisao: d.decisao })).diz };
  }

  /** "Não mandar", no botão do aviso: vale no toque, e se desfaz na tela enquanto o prazo deixa. */
  async naoMandar(u: AuthUser, unidade: string | null, id: string): Promise<string> {
    exigirTela(u, 'problemas', unidade);
    const { versao, dia } = await this.problemas.detalhe(u, unidade, id);
    await this.problemas.naoMandar(u, unidade, id, { versao, motivo: 'outro' });
    return `Certo, não vai mensagem. Se mudar de ideia, dá para voltar atrás até ${diaCurto(prazoDaLei(dia))}, em ${ONDE_FICA_QUEM_TEVE_PROBLEMA}.`;
  }
}

/** A MESMA régua das rotas de cada tela: o papel, a permissão e a loja de quem está preso a uma, a de agora. */
function exigirTela(u: AuthUser, assunto: AssuntoDaReputacao, unidade: string | null): void {
  exigirDisponivel();
  if (ehPresidente(u)) return;
  if (u.unidadeId && unidade !== u.unidadeId) throw proibido('Esta loja não é a sua.', 'LOJA_NAO_PERMITIDA');
  if (u.categoria === 'gerente' && podeAcessar(u.permissoes, TELA[assunto])) return;
  throw proibido(assunto === 'problemas' ? 'O seu perfil não abre os pedidos do Atendimento.' : 'O seu perfil não abre o Delivery.', 'SEM_PERMISSAO');
}
