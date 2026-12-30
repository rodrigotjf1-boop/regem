import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { horaNoFuso } from '../../common/data';
import { ateDoCardapio, lerMotivo } from '../../common/pausa-do-canal';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { PausaDoCanalService } from '../delivery/pausa-do-canal.service';
import { ehEla, junta, maiuscula, NO, O } from './achado';
import { AchadosService } from './achados.service';
import { feito } from './andamento';
import { conflito, exigirLigado, exigirPresidente, lojaEmUso, recusa } from './comum';
import { PausarLojaDto, ReabrirLojaDto } from './dto/aplicativos.dto';
import { lerRelogio } from './fatos-da-loja';
import { LeituraDosAplicativosService } from './leitura-dos-aplicativos.service';
import { aberturaAgora, APPS_DE_ENTREGA } from './perceber';
import { AplicativosPinService } from './pin.service';
import { CANAL_DA_PAUSA } from './quadro.service';
import { RespostaDasAcoesService, type Resposta } from './resposta-das-acoes.service';

/**
 * PAUSAR A LOJA INTEIRA por esta aba (AP-5): pede o PIN do presidente, e reabrir é um toque. A pausa é a mesma do "⏸ Pausar" do Painel do
 * Delivery (`PausaDoCanalService`), que continua como sempre foi, sem PIN: quem leva ao aplicativo e quem conta o tempo é ela.
 */
@Injectable()
export class PausaDaLojaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pausa: PausaDoCanalService,
    private readonly leitura: LeituraDosAplicativosService,
    private readonly achados: AchadosService,
    private readonly pin: AplicativosPinService,
    private readonly respostas: RespostaDasAcoesService,
  ) {}

  async pausar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    exigirPresidente(u);
    const p = lerPelaPorta(PausarLojaDto, corpo);
    const loja = await lojaEmUso(this.db, u, unidade);
    const apps = APPS_DE_ENTREGA.filter((app) => p.aplicativos.includes(app));

    // Tudo o que impede vem antes do PIN: a pessoa não o digita à toa.
    const motivo = lerMotivo(p.motivo, p.motivoTexto);
    if (!motivo.ok) throw recusa(motivo.erro, 'FALTA_O_MOTIVO');
    const aberta = aberturaAgora(await lerRelogio(this.db, u.tenantId, loja.id, agora), agora);
    if (!aberta) throw conflito('Pelo horário cadastrado, a loja está fechada agora: não há o que pausar.', 'FORA_DO_HORARIO');
    const tempo = p.tempo === '30min' ? { minutos: 30 } : { ate: aberta.fecha };
    const ate = ateDoCardapio(tempo, agora);
    if (!ate.ok) throw conflito(ate.erro, 'TEMPO_LONGO');
    const ligados = await this.leitura.ligados(u.tenantId, loja.id);
    const estado = await this.pausa.estado(u.tenantId, loja.id, agora);
    for (const app of apps) {
      const canal = estado.canais.find((c) => c.canal === CANAL_DA_PAUSA[app])!;
      if (ligados[app] === null || canal.naoLido) throw conflito(`Não deu para conferir ${O[app]} agora. Tente de novo em instantes.`, 'NAO_LI');
      if (!ligados[app] || !canal.disponivel) throw conflito(canal.motivo ?? `${maiuscula(O[app])} não está ${ehEla(app) ? 'ligada' : 'ligado'} nesta loja.`, 'NAO_ESTA_LIGADO');
    }
    await this.pin.conferir(u, 'pausa', p.pin);

    await this.pausa.pausar(
      u, loja.id,
      { canais: apps.map((app) => CANAL_DA_PAUSA[app]), motivo: motivo.motivo, motivoTexto: motivo.motivoTexto, tempo, tempo99: p.tempo === '30min' ? { minutos: 30 } : { fimDoDia: true } },
      agora,
    );
    await this.achados.rever(u.tenantId, loja.id, agora);
    const frase = `Pausa pedida ${junta(apps.map((app) => NO[app]))}, até ${horaNoFuso(ate.ate)}. Aqui aparece quando ${apps.length > 1 ? 'cada um confirmar' : `${O[apps[0]]} confirmar`}.`;
    return this.respostas.com(u, unidade, feito(frase), agora);
  }

  async reabrir(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    const { aplicativo: app } = lerPelaPorta(ReabrirLojaDto, corpo);
    const loja = await lojaEmUso(this.db, u, unidade);
    const { pausaAte } = await lerRelogio(this.db, u.tenantId, loja.id, agora);
    if (!pausaAte[app]) return this.respostas.com(u, unidade, feito(`Não há mais pausa do Regem ${NO[app]}.`), agora);
    await this.pausa.reabrir(u, loja.id, CANAL_DA_PAUSA[app], agora);
    await this.achados.rever(u.tenantId, loja.id, agora);
    return this.respostas.com(u, unidade, feito(`Pedi para reabrir ${NO[app]}. Leva alguns minutos para aparecer lá.`), agora);
  }
}
