import { Inject, Injectable, Logger } from '@nestjs/common';
import { dataNoFuso, somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { type RelogioDaLoja, relogioDaLoja } from '../cozinha/cozinha-contas';
import { baseDoRecipiente, estadoDoServico } from './manutencao-contas';
import { lerParaAvisar, oleoPorDia, type ServicoParaAvisar } from './manutencao-dados';
import { origemNaLista, paraAConta } from './manutencao-tela';
import { cadaDito, type ManutencaoNoAviso } from './manutencao-textos';

/** Uma manutenção que chegou à hora, ou passou dela: o que o aviso diz e o que o identifica. */
export interface ManutencaoNaHora extends ManutencaoNoAviso {
  tenantId: string;
  lojaId: string;
  fuso: string | null;
  servicoId: string;
  /** A última vez que foi feita; vazio = ninguém informou. Feita de novo, é outro episódio. */
  ciclo: string;
  /** O que faz deste aviso o mesmo: a data; no que enche, o que a loja informou, porque a média da venda muda com os dias. */
  episodio: string;
}

export interface ManutencaoParaAvisar {
  naHora: ManutencaoNaHora[];
  /** Não deu para saber agora: quem avisa deixa estes como estão. */
  naoLidos: { tenantId: string; lojaId: string; servicoId: string }[];
}

/** Por quanto tempo vale a média da venda de fritura já lida. */
const VALE_A_MEDIA_MS = 3_600_000;

/**
 * O QUE CHEGOU À HORA, para a rotina de avisos do Mister: as manutenções das lojas que ligaram o lembrete, de todas as empresas. Só lê, e a
 * conta é a da tela (`paraAConta` e `estadoDoServico`). Este serviço não conhece o Mister: a hora, o limite e a mensagem são de lá.
 */
@Injectable()
export class ManutencaoParaAvisarService {
  private readonly log = new Logger(ManutencaoParaAvisarService.name);
  /** A média de cada loja, guardada: quem pergunta volta de minuto em minuto, e ela só muda com o dia ou com os ajustes da cozinha. */
  private readonly medias = new Map<string, { dia: string; em: number; porDia: number | null }>();

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** `empresas` nulo = todas. */
  async ler(empresas: readonly string[] | null, agora: number): Promise<ManutencaoParaAvisar> {
    // A loja mais a leste pode já estar no dia seguinte: a consulta olha um dia a mais, e cada uma decide pelo relógio dela.
    const lidos = await lerParaAvisar(this.db, empresas, somarDias(dataNoFuso(new Date(agora)), 1));
    const relogios = new Map<string | null, RelogioDaLoja>();
    const fora: ManutencaoParaAvisar = { naHora: [], naoLidos: [] };
    for (const s of lidos) {
      const relogio = relogios.get(s.fuso) ?? relogioDaLoja(s.fuso);
      relogios.set(s.fuso, relogio);
      let pelaVenda: number | null = null;
      try {
        if (s.quandoEncher && s.porDia === null && s.cabe !== null) pelaVenda = await this.pelaVenda(s, relogio, agora);
      } catch (e) {
        const causa: any = (e as any)?.cause ?? e;
        this.log.warn(`o óleo usado da loja ${s.lojaId}: não li a venda de fritura (${causa?.code ?? causa?.name})`);
        fora.naoLidos.push({ tenantId: s.tenantId, lojaId: s.lojaId, servicoId: s.id });
        continue;
      }
      const chegou = naHora(s, relogio.dia(agora), pelaVenda);
      if (chegou) fora.naHora.push(chegou);
    }
    return fora;
  }

  private async pelaVenda(s: ServicoParaAvisar, relogio: RelogioDaLoja, agora: number): Promise<number | null> {
    const dia = relogio.dia(agora);
    const guardada = this.medias.get(s.lojaId);
    if (guardada && guardada.dia === dia && agora >= guardada.em && agora - guardada.em < VALE_A_MEDIA_MS) return guardada.porDia;
    const porDia = await oleoPorDia(this.db, s.tenantId, s.lojaId, relogio, agora);
    this.medias.set(s.lojaId, { dia, em: agora, porDia });
    return porDia;
  }
}

/** Nulo = ainda não chegou à hora, ou não tem data. */
function naHora(s: ServicoParaAvisar, hoje: string, pelaVenda: number | null): ManutencaoNaHora | null {
  const conta = paraAConta(s, { folgaEquipe: s.folgaEquipe }, pelaVenda);
  const { situacao, proxima, ultima } = estadoDoServico(conta, s.feito ? [{ ...s.feito, tipo: 'feito' as const, desfazId: null }] : [], hoje);
  if (!proxima || (situacao !== 'hora' && situacao !== 'atrasada')) return null;
  const base = conta.recipiente && baseDoRecipiente(conta.recipiente, ultima && { dia: ultima.dia, em: ultima.registro?.em ?? 0 });
  return {
    tenantId: s.tenantId,
    lojaId: s.lojaId,
    loja: s.loja,
    fuso: s.fuso,
    servicoId: s.id,
    nome: s.nome,
    que: s.que,
    situacao,
    proxima,
    hoje,
    empresa: s.empresa,
    quandoEncher: s.quandoEncher,
    cada: cadaDito(s),
    origem: origemNaLista(s, pelaVenda),
    ciclo: ultima?.dia ?? '',
    episodio: base ? [base.dia, base.tem, s.cabe, s.porDia ?? 'venda'].join('-') : proxima,
  };
}
