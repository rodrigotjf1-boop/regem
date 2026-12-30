import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { codigoDoErro } from '../governo/governo.comum';
import { PacoteDiaService, type Volta } from './pacote-dia.service';

const DITO: readonly [keyof Volta, string][] = [
  ['montados', 'mês(es) montado(s)'], ['comparados', 'comparado(s)'], ['cobrancas', 'recibo(s) cobrado(s)'], ['recados', 'recado(s) que tinham ficado'],
  ['apagados', 'mês(es) com o arquivo da equipe apagado'], ['papeis', 'arquivo(s) de papel avulso apagado(s)'], ['voltasApagadas', 'arquivo(s) do escritório que passaram do prazo'], ['resumidos', 'ponto(s) resumido(s)'], ['falhas', 'falha(s)'],
];

// A volta do pacote do contador (mig 631). Quem faz cada passo, e quem diz se já é a hora dele, é `pacote-dia.service.ts`.
@Injectable()
export class PacoteRotina {
  private readonly log = new Logger('PacoteDoContador');
  private rodando = false;

  constructor(private readonly dia: PacoteDiaService) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 631; a guarda abaixo sai cedo no servidor da loja). A cada 5 minutos pelo relógio: a hora de montar, a de
  // cobrar e a de tentar de novo estão gravadas ou saem do que está gravado, e o deploy não recomeça espera nenhuma (V104). Sem `PACOTE_DO_CONTADOR=1`, só o que tem
  // prazo para sair do banco.
  @Cron('35 */5 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const v = await this.dia.umaVolta();
      const fez = DITO.filter(([k]) => v[k]).map(([k, oQue]) => `${v[k]} ${oQue}`);
      if (fez.length) this.log.log(`Pacote do contador: ${fez.join(', ')}.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A volta do pacote do contador falhou: ${codigoDoErro(e)}`); // sem a 631 ainda, sai calada
    } finally {
      this.rodando = false;
    }
  }
}
