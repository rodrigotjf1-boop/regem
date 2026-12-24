import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { notasSefazDisponivel } from './notas-compra.regras';
import { NotasCompraService } from './notas-compra.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A rotina das notas de compra pela SEFAZ (fase N1; mig 612). DESLIGADA de fábrica: só roda com `NOTAS_SEFAZ=1` no serviço
// da nuvem (o dono liga) e, mesmo assim, só para a loja que o presidente ligou (a fila gravada). A cadência de cada fila é a
// `proxima_busca_em` GRAVADA (o deploy não recomeça a espera de 1 hora que a SEFAZ pede — V104).
@Injectable()
export class NotasCompraRotina {
  private readonly log = new Logger('NotasCompraRotina');
  private rodando = false;

  constructor(private readonly notas: NotasCompraService) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 612, e o certificado é aberto só lá; a guarda abaixo — a régua única
  // `notasSefazDisponivel`, a mesma da tela e das portas — sai cedo no servidor da loja e sem a variável `NOTAS_SEFAZ`). A cada
  // minuto pelo relógio; cada fila busca só quando a hora dela chega.
  @Cron('40 * * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!notasSefazDisponivel() || this.rodando) return;
    this.rodando = true;
    try {
      const r = await this.notas.volta();
      if (r.filas || r.ciencias || r.reenvios)
        this.log.log(`Notas de compra: ${r.filas} fila(s), ${r.paginas} página(s), ${r.notas} nota(s), ${r.ciencias} Ciência(s), ${r.reenvios} reenvio(s).`);
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return; // o banco sem a 612 ainda
      this.log.error(`A busca das notas de compra falhou: ${e?.code ? `[${e.code}] ` : ''}${String(e?.message ?? e).slice(0, 200)}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }
}
