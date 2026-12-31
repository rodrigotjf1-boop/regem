import { HttpException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import { aFraseDaRecusa, type LinkDaTela } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { CampanhaPinService } from './campanha-pin.service';
import { ehPresidente } from './campanhas.comum';
import {
  aCampanhaMarcada, aCampanhaNaConversa, aEscrita, campanhaMostrada, oAnuncioNaConversa, ONDE_FICAM_AS_CAMPANHAS, ONDE_FICAM_OS_RESULTADOS, oQueResponder, osResultadosDaPergunta, porQueNaoVai, qualMandar, quando,
  type CampanhaMostrada, type EscritaPreparada, type PerguntaDasCampanhas,
} from './campanhas-na-conversa';
import { DecidirPropostaService } from './decidir.service';
import { MandarPropostaService } from './mandar.service';
import { PropostasService } from './propostas.service';
import { ResultadosService } from './resultados.service';

/** `ok` falso: `dados.erro` diz por quê. */
export interface RespostaDasCampanhas {
  ok: boolean;
  dados: Record<string, unknown>;
  links: LinkDaTela[];
}

export type CampanhaPreparada = { que: 'mostrar'; mostrada: CampanhaMostrada; links: LinkDaTela[] } | { que: 'erro'; dados: Record<string, unknown>; links: LinkDaTela[] };

export const AS_CAMPANHAS: LinkDaTela = { rotulo: ONDE_FICAM_AS_CAMPANHAS, rota: '/marketing' };
const OS_RESULTADOS: LinkDaTela = { rotulo: ONDE_FICAM_OS_RESULTADOS, rota: '/marketing' };
const DESLIGADA = 'As campanhas com teto ainda não estão disponíveis nesta empresa.';
const nao = (erro: string, links: LinkDaTela[] = []): RespostaDasCampanhas => ({ ok: false, dados: { erro }, links });
const erro = (porque: string, links: LinkDaTela[] = [AS_CAMPANHAS]): Extract<CampanhaPreparada, { que: 'erro' }> => ({ que: 'erro', dados: { erro: porque }, links });

/**
 * AS CAMPANHAS NA CONVERSA COM O MISTER (CV5). É a única porta dele para esta área: lê e prepara pelos serviços das telas, com a pessoa que está falando,
 * a loja dela e as mesmas recusas. Escrever deixa uma proposta esperando o presidente, e nada sai; mandar pede "enviar", o número e o PIN. O teto não se
 * muda por aqui.
 */
@Injectable()
export class CampanhasPeloMisterService {
  constructor(
    private readonly propostas: PropostasService,
    private readonly resultados: ResultadosService,
    private readonly decidir: DecidirPropostaService,
    private readonly mandar: MandarPropostaService,
    private readonly pin: CampanhaPinService,
  ) {}

  // ─── a consulta ────────────────────────────────────────────────────────

  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDasCampanhas, agora = Date.now()): Promise<RespostaDasCampanhas> {
    if (!campanhasComTeto()) return nao(DESLIGADA);
    if (q.assunto !== 'propostas') return this.dosResultados(u, unidade, q, agora);
    const t = await this.propostas.tela(u, unidade, agora);
    const r = oQueResponder(t, q.qual);
    const dados = 'dados' in r ? r.dados : aCampanhaNaConversa(await this.propostas.uma(u, unidade, r.abrir, agora), t.hoje, ehPresidente(u));
    return { ok: true, dados, links: [AS_CAMPANHAS] };
  }

  private async dosResultados(u: AuthUser, unidade: string | null, q: PerguntaDasCampanhas, agora: number): Promise<RespostaDasCampanhas> {
    if (q.assunto === 'anuncio' && !ehPresidente(u)) return nao('O anúncio pago é só do presidente.');
    const r = await this.resultados.tela(u, unidade, agora);
    return { ok: true, dados: q.assunto === 'anuncio' ? oAnuncioNaConversa(r) : osResultadosDaPergunta(r, q.qual), links: [OS_RESULTADOS] };
  }

  // ─── mostrar a que espera ──────────────────────────────────────────────

  /** A campanha inteira, para o presidente conferir antes do "enviar". Nada sai. Sem dizer qual: a única que espera. */
  async preparar(u: AuthUser, unidade: string | null, qual: string, agora = Date.now()): Promise<CampanhaPreparada> {
    if (!campanhasComTeto()) return erro(DESLIGADA, []);
    if (!ehPresidente(u)) return erro('Quem manda uma campanha é o presidente. O gerente pode escrever uma, e ela fica esperando por ele.');
    const r = qualMandar(await this.propostas.tela(u, unidade, agora), qual);
    return 'erro' in r ? erro(r.erro) : this.mostrar(u, unidade, r.abrir, agora);
  }

  /** Esta, como está agora, ou por que ela não vai. */
  async mostrar(u: AuthUser, unidade: string | null, id: string, agora = Date.now()): Promise<CampanhaPreparada> {
    try {
      const [t, a] = [await this.propostas.tela(u, unidade, agora), await this.propostas.uma(u, unidade, id, agora)];
      const porque = porQueNaoVai(a, t);
      const mostrada = porque ? null : campanhaMostrada(a, t.hoje);
      return mostrada ? { que: 'mostrar', mostrada, links: [AS_CAMPANHAS] } : erro(porque ?? 'Esta campanha não pode sair agora. Veja na tela.');
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() < 500) return erro(aFraseDaRecusa(e));
      throw e;
    }
  }

  /** A campanha deste número, se ela ainda espera e esta pessoa manda. Nulo: o número é de outra parte do Regem. */
  async deQuemE(u: AuthUser, numero: number, agora = Date.now()): Promise<string | null> {
    if (!campanhasComTeto() || !ehPresidente(u)) return null;
    return (await this.propostas.tela(u, null, agora)).campanhas.find((c) => c.de === 'proposta' && c.numero === numero)?.id ?? null;
  }

  // ─── o que se decide sem mandar ────────────────────────────────────────

  /** O texto de uma campanha nova, conferido, antes de virar proposta. Nada fica gravado. */
  async prepararEscrita(u: AuthUser, unidade: string | null, dito: string, agora = Date.now()): Promise<EscritaPreparada> {
    if (!campanhasComTeto()) return { que: 'erro', dados: { erro: DESLIGADA } };
    return aEscrita(dito, (texto) => this.decidir.conferir(texto), await this.propostas.tela(u, unidade, agora));
  }

  /** Vira uma proposta com o número dela. Nada sai. O pedido repetido devolve a mesma. */
  escrever(u: AuthUser, unidade: string | null, o: { pedido: string; texto: string }, agora = Date.now()): Promise<{ id: string; numero: number }> {
    return this.decidir.pedirNova(u, unidade, { ...o, lojaId: unidade }, agora);
  }

  /** "Agora não", do botão do aviso: a mesma escolha da tela, com o motivo "não gostei da ideia". */
  async agoraNao(u: AuthUser, id: string, agora = Date.now()): Promise<{ volta: string; hoje: string; doRegem: boolean } | null> {
    const p = await this.propostas.achar(u, null, id, agora);
    if (p.situacao !== 'esperando' && p.situacao !== 'nao_saiu') return null;
    const { volta } = await this.decidir.agoraNao(u, null, id, { versao: p.versao, motivo: 'nao_gostei' }, agora);
    return { volta, hoje: (await this.propostas.tela(u, null, agora)).hoje, doRegem: p.motivo !== 'escrita' && p.motivo !== 'pedida' };
  }

  // ─── mandar ────────────────────────────────────────────────────────────

  /** Esta pessoa ainda não criou o PIN de aprovação. */
  async semPin(u: AuthUser): Promise<boolean> {
    return (await this.pin.pagina(u)).tipo === 'criar';
  }

  /** Só com a proposta autorizada por esta pessoa, com o PIN. A recusa da porta sobe como veio. */
  async mandarPelaProposta(u: AuthUser, propostaDoMister: string, agora = Date.now()): Promise<{ feita: boolean; texto: string }> {
    const m = await this.mandar.mandarPelaProposta(u, propostaDoMister, agora);
    const [t, a] = [await this.propostas.tela(u, null, agora), await this.propostas.uma(u, null, m.id, agora)];
    return { feita: true, texto: aCampanhaMarcada(m, `${quando(a.quando.dia, t.hoje)}, às ${a.quando.hora}`) };
  }
}
