import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DiarioLeituraService } from './diario-leitura.service';
import { codigoDoErro, governoDisponivel } from './governo.comum';

/** Quantas empresas numa volta: o que sobrar sai na volta do minuto seguinte. */
const POR_VOLTA = 200;

// A leitura diária do Diário da Justiça (CG-9; mig 621). DESLIGADA de fábrica: sem `CERTIDOES_E_CAIXAS=1` no serviço da nuvem, ninguém é
// chamado. A hora de cada empresa está GRAVADA (`diario_leitura.proxima_em`): o deploy não recomeça a espera (V104).
@Injectable()
export class DiarioRotina {
  private readonly log = new Logger('DiarioRotina');
  private rodando = false;

  constructor(private readonly leitura: DiarioLeituraService) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 621; a guarda abaixo, a mesma régua `governoDisponivel` das portas, sai cedo no
  // servidor da loja e sem a variável). A cada minuto pelo relógio; cada empresa é lida só quando chega a hora dela, uma de cada vez.
  @Cron('20 * * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!governoDisponivel() || this.rodando) return;
    this.rodando = true;
    try {
      let [lidas, novas] = [0, 0];
      for (let i = 0; i < POR_VOLTA; i++) {
        const r = await this.leitura.lerAProxima();
        if (!r) break;
        novas += r.novas;
        if (r.falha) {
          // A fonte falhou para uma: as outras esperam a volta seguinte, em vez de insistir com ela agora.
          this.log.warn(`O Diário da Justiça não foi lido (${r.falha}): nova tentativa em 1 hora.`);
          break;
        }
        lidas++;
      }
      if (lidas) this.log.log(`Diário da Justiça: ${lidas} empresa(s) lida(s), ${novas} publicação(ões) nova(s).`);
    } catch (e) {
      const codigo = codigoDoErro(e);
      if (codigo.startsWith('42P01') || codigo.startsWith('42703')) return; // o banco sem a 621 ainda
      this.log.error(`A leitura do Diário da Justiça falhou: ${codigo}`);
    } finally {
      this.rodando = false;
    }
  }
}
