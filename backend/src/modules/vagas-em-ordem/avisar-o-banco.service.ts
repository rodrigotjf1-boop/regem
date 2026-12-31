import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CampanhaPinService } from '../campanhas-com-teto/campanha-pin.service';
import { custoEmCentavos, emCentavos } from '../campanhas-com-teto/campanhas.contas';
import { numaLinha } from '../campanhas-com-teto/proposta.montagem';
import { mesDe, reais, TetoService } from '../campanhas-com-teto/teto.service';
import type { PinDaPagina } from '../mister/mister-aprovacao';
import { pinDaPagina } from '../mister/mister-aprovacao.service';
import { AVISOS_POR_PEDIDO, viaManda } from '../vagas/vagas';
import { VagasAvisoService } from '../vagas/vagas-aviso.service';
import { VagasService } from '../vagas/vagas.service';
import { TelaDasVagasService } from './tela-das-vagas.service';
import { conflito, exigirDisponivel, exigirPresidente, naTrilha, recusar } from './vagas-em-ordem.comum';
import type { VagaViva } from './vagas-em-ordem.leitura';

export interface AvisoAoBanco {
  /** Quantas pessoas recebem agora. */
  pessoas: number;
  /** Já estão na fila desta vaga. */
  naFila: number;
  custoCentavos: number;
  /** Quanto ainda cabe no mês. Nulo: a empresa não escolheu o teto. */
  livreCentavos: number | null;
  /** Por que não sai agora pelo número de marketing. Nulo: sai. */
  motivo: string | null;
  /** O que se escreve para mandar. */
  frase: string;
  pin: PinDaPagina;
}

/**
 * AVISAR O BANCO DE TALENTOS (CV4). A Meta cobra a mensagem de vaga como marketing: por isso quem manda é o presidente, com "enviar", o número de
 * pessoas e o PIN, e cada mensagem pede licença ao teto do mês quando sai. Quem recebe é a régua de sempre: autorizou mensagens, não pediu para sair
 * e não foi avisado há menos de 30 dias; tudo é conferido de novo na hora de cada envio.
 */
@Injectable()
export class AvisarOBancoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly telas: TelaDasVagasService,
    private readonly paginas: VagasService,
    private readonly avisos: VagasAvisoService,
    private readonly teto: TetoService,
    private readonly pin: CampanhaPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async preparar(u: AuthUser, unidade: string | null, vagaId: string, agora = new Date()): Promise<AvisoAoBanco> {
    exigirDisponivel();
    exigirPresidente(u, 'Só o presidente avisa o banco de talentos.');
    const { aviso } = await this.deAgora(u, await this.telas.vaga(u, unidade, vagaId), agora);
    return { ...aviso, pin: await pinDaPagina(this.db, u.tenantId, u.colaboradorId, 'tela') };
  }

  async mandar(u: AuthUser, unidade: string | null, vagaId: string, d: { pessoas: number; frase: string; pin: string }, agora = new Date()): Promise<{ entraram: number }> {
    exigirDisponivel();
    exigirPresidente(u, 'Só o presidente avisa o banco de talentos.');
    const vaga = await this.telas.vaga(u, unidade, vagaId);
    const { aviso, ids } = await this.deAgora(u, vaga, agora);
    // O toque repetido da rede: todos já estão na fila, e o PIN não é gasto outra vez.
    if (!ids.length && aviso.naFila && aviso.naFila === d.pessoas) return { entraram: d.pessoas };
    if (aviso.pessoas !== d.pessoas) throw conflito('Mudou quem pode receber este aviso. Confira o número e mande de novo.', 'BANCO_MUDOU', { pessoas: aviso.pessoas });
    if (!aviso.pessoas) throw conflito('Ninguém do banco de talentos falta avisar desta vaga.', 'NINGUEM_PARA_AVISAR');
    if (aviso.motivo) throw conflito(aviso.motivo, 'SEM_NUMERO');
    if (numaLinha(d.frase).toLowerCase() !== aviso.frase) recusar(`Escreva "${aviso.frase}" para mandar.`, 'FRASE');
    if (aviso.livreCentavos !== null && aviso.custoCentavos > aviso.livreCentavos)
      throw conflito(`Este aviso custa ${reais(aviso.custoCentavos)}, e no teto do mês ainda ${aviso.livreCentavos ? `cabem ${reais(aviso.livreCentavos)}` : 'não cabe nada'}.`, 'TETO_DO_MES');
    await this.pin.conferir(u, 'mandar', d.pin);
    const { entraram } = await this.avisos.enfileirar(u, vaga.loja.id, { funcao: vaga.funcao, candidatoIds: ids });
    await naTrilha(this.auditoria, u, 'avisou_o_banco', { funcao: vaga.funcao, pessoas: entraram, custo: reais(aviso.custoCentavos) }, { unidadeId: vaga.loja.id, tipo: 'vaga_aberta', id: vaga.id });
    return { entraram };
  }

  /** Quem recebe, quanto custa e quanto cabe, agora. */
  private async deAgora(u: AuthUser, vaga: VagaViva, agora: Date): Promise<{ aviso: Omit<AvisoAoBanco, 'pin'>; ids: string[] }> {
    const { via, dentro, funcao } = await this.avisos.comAFila(u.tenantId, vaga.loja.id, await this.paginas.avisoDoBanco(u.tenantId, vaga.loja.id, vaga.funcao));
    const recebem = (funcao === vaga.funcao ? dentro : []) as Array<{ id: string; naFila?: boolean }>;
    const ids = recebem.filter((p) => !p.naFila).map((p) => p.id).slice(0, AVISOS_POR_PEDIDO);
    const livre = (await this.teto.emUso(u.tenantId)) ? await this.teto.livreNoMes(this.db, u.tenantId, mesDe(agora)) : null;
    // Pela conexão por QR Code não há cobrança da Meta.
    const custoCentavos = via.via === 'evolution' ? 0 : custoEmCentavos(ids.length);
    return {
      ids,
      aviso: {
        pessoas: ids.length, naFila: recebem.length - ids.length, custoCentavos, livreCentavos: livre && emCentavos(livre.livre), motivo: viaManda(via.via) ? null : via.motivo,
        frase: `enviar ${ids.length}`,
      },
    };
  }
}
