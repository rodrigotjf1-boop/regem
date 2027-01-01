import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { iaDoDonoAberta } from '../../common/ia-do-dono';
import type { AreaPeloMister, FeitoPeloMister, LidoPeloMister, ProntoPeloMister, SemPronto, VistaDoMister } from '../../common/pelo-mister';
import { dataNoFuso } from '../../common/data';
import { AssistentesDeIaService } from '../assistentes-de-ia/assistentes-de-ia.service';
import { oGoogleNaConversa } from '../assistentes-de-ia/google/google-na-conversa';
import { aVitrineNaConversa, oPedidoDaVitrine, pedido as oPedidoFeito, type PedidoDaVitrine } from '../assistentes-de-ia/vitrine-na-conversa';
import { ehPresidente } from './comum';
import { ROTA_DA_VITRINE } from './ia.nomes';
import {
  asDitas, asLeituras, asLigacoesNaConversa, desligada, jaMudou, lerPerguntaDaIa, LIGAR_E_NA_TELA, oQueDesligar, oQueElaLeuNaConversa, oQueRenovar, qualE, renovada, type ParaDesligar, type ParaRenovar,
  type PerguntaDaIa,
} from './ligacoes-na-conversa';
import { LigacoesDaIaService } from './ligacoes.service';
import { TelaDaIaService, type QuadroDoPresidente } from './tela.service';

// OS ASSISTENTES DE IA E A IA DO DONO, PELO MISTER (VI4). Lê e faz pelos serviços das telas, com a loja e o perfil de cada uma.
//
//  • As ligações são só do presidente: para os outros, a consulta e a ação não existem.
//  • Ligar e religar são na tela. Renovar é na página do PIN do Mister: quando `fazer` é chamado, ele já foi conferido ali. Desligar não pede PIN.
//  • Nenhum método daqui lê ou devolve o endereço de uma ligação: o banco só guarda a impressão dele.

const AINDA_NAO: SemPronto = { erro: 'Esta parte ainda não está disponível neste servidor.' };
const PERDEU: FeitoPeloMister = { feito: false, texto: 'o seu perfil não faz mais isso. Nada foi feito.' };
const LEITURAS = 12;

@Injectable()
export class IaPeloMisterService implements AreaPeloMister {
  constructor(
    private readonly vitrine: AssistentesDeIaService,
    private readonly tela: TelaDaIaService,
    private readonly ligacoes: LigacoesDaIaService,
  ) {}

  async consultar(u: AuthUser, unidade: string | null, pedido: Record<string, unknown>, vista: VistaDoMister, agora = new Date()): Promise<LidoPeloMister | SemPronto> {
    if (!iaDoDonoAberta()) return AINDA_NAO;
    const p = lerPerguntaDaIa(pedido, ehPresidente(u));
    if ('erro' in p) return p;
    // O que a última leitura guardou: a pergunta não vai ao Google.
    if (p.assunto === 'google') return oGoogleNaConversa(await this.vitrine.cartao(u, unidade));
    if (p.assunto === 'ligar') return LIGAR_E_NA_TELA[ehPresidente(u) ? 'presidente' : 'gerente'];
    if (p.assunto === 'vitrine') {
      const lida = aVitrineNaConversa(await this.vitrine.cartao(u, unidade));
      return 'erro' in lida ? (lida as unknown as SemPronto) : { dados: lida, rota: ROTA_DA_VITRINE };
    }
    const q = (await this.tela.quadro(u)) as QuadroDoPresidente;
    return p.assunto === 'ligacoes' ? { dados: asLigacoesNaConversa(q) } : this.oQueElaLeu(u, q, p, vista, agora);
  }

  /** De uma IA, ou de todas; sem o dia, o de ontem não se supõe: é o de hoje. */
  private async oQueElaLeu(u: AuthUser, q: QuadroDoPresidente, p: PerguntaDaIa, vista: VistaDoMister, agora: Date): Promise<LidoPeloMister | SemPronto> {
    const hoje = dataNoFuso(agora), dia = p.dia ?? hoje;
    if (dia > hoje) return { erro: 'Esse dia ainda não chegou. Confirme com a pessoa.' };
    const pediuUma = !!p.ia || !!p.dono;
    const quais = pediuUma ? asDitas(q.ligacoes, p) : [];
    if (pediuUma && !quais.length) return { erro: q.ligacoes.length ? `Nenhuma ligação com esse nome. As que há: ${q.ligacoes.map(qualE).join('; ')}.` : 'Nenhuma IA está ligada ao Regem.' };
    const { total, itens } = await this.tela.lidasNoDia(u, dia, pediuUma ? quais.map((l) => l.id) : null, LEITURAS);
    return asLeituras(oQueElaLeuNaConversa({ dia, hoje, itens, total, valores: vista.valores, qual: pediuUma ? quais.map(qualE).join('; ') : null }));
  }

  async preparar(u: AuthUser, unidade: string | null, acao: string, pedido: Record<string, unknown>): Promise<ProntoPeloMister | SemPronto> {
    if (!iaDoDonoAberta()) return AINDA_NAO;
    if (acao === 'vitrine_pedir') return oPedidoDaVitrine(await this.vitrine.cartao(u, unidade), unidade, pedido.daIa);
    if (!ehPresidente(u)) return AINDA_NAO;
    const q = (await this.tela.quadro(u)) as QuadroDoPresidente;
    return acao === 'ia_renovar' ? oQueRenovar(q, pedido.daIa) : oQueDesligar(q, pedido.daIa);
  }

  async fazer(u: AuthUser, acao: string, p: { lojaId: string | null; ditado: Record<string, unknown> }): Promise<FeitoPeloMister> {
    if (acao === 'vitrine_pedir') {
      const d = p.ditado as unknown as PedidoDaVitrine;
      return { feito: true, texto: oPedidoFeito(d, (await this.vitrine.pedir(u, p.lojaId, { item: d.item })).repetido) };
    }
    if (!ehPresidente(u)) return PERDEU;
    if (acao === 'ia_desligar') {
      const d = p.ditado as unknown as ParaDesligar;
      await this.ligacoes.desligar(u, d.ligacaoId);
      return { feito: true, texto: desligada(d) };
    }
    const d = p.ditado as unknown as ParaRenovar;
    const r = await this.ligacoes.renovarAte(u, d.ligacaoId, d);
    return r.mudou ? { feito: false, texto: jaMudou(r.ate) } : { feito: true, texto: renovada(r.ate) };
  }
}
