import { Injectable } from '@nestjs/common';
import type { Servico } from './comum';
import type { Destino } from './corpo-do-ifood';
import { PortaDaLalamoveService } from './porta-da-lalamove.service';
import { PortaDoIfoodService, type Chamou, type NaoDeu, type Recusou } from './porta.service';

/** O preço de um serviço. `entregaMaxS`: em quantos segundos ele diz que chega à porta; nulo, ele não diz e a conta é do Regem. */
export type PrecoDoServico = { cotacaoId: string; centavos: number; valeAte: Date; entregaMaxS: number | null; /** O número que ele deu a cada ponto, da loja à última porta. */ paradas: string[] };

/**
 * AS DUAS PORTAS, COM AS MESMAS PERGUNTAS: quem pede preço, chama e cancela não sabe qual é qual. O que só um tem (os avisos do iFood, a leitura da
 * corrida na Lalamove) fica na porta dele.
 */
@Injectable()
export class PortasDeEntregaService {
  constructor(
    private readonly ifood: PortaDoIfoodService,
    private readonly lalamove: PortaDaLalamoveService,
  ) {}

  async preco(servico: Servico, tenantId: string, lojaId: string, destinos: readonly Destino[]): Promise<{ ok: true; cotacao: PrecoDoServico } | Recusou | NaoDeu> {
    if (servico === 'lalamove') return this.lalamove.preco(tenantId, lojaId, destinos);
    const r = await this.ifood.preco(tenantId, lojaId, { lat: destinos[0].lat!, lng: destinos[0].lng! });
    return r.ok ? { ok: true, cotacao: { ...r.cotacao, paradas: [] } } : r;
  }

  /** O serviço atende esta loja? O preço de uma entrega na porta dela (o iFood) ou ao lado (a Lalamove): não chama ninguém e não custa nada. */
  async conferir(servico: Servico, tenantId: string, lojaId: string, ponto: { lat: number; lng: number }): Promise<{ ok: true } | Recusou | NaoDeu> {
    return servico === 'lalamove' ? this.lalamove.conferir(tenantId, lojaId) : this.ifood.preco(tenantId, lojaId, { lat: ponto.lat, lng: ponto.lng });
  }

  chamar(servico: Servico, tenantId: string, lojaId: string, destinos: readonly Destino[], x: { cotacaoId: string; paradas: readonly string[]; corridaId: string }): Promise<Chamou> {
    return servico === 'lalamove' ? this.lalamove.chamar(tenantId, lojaId, destinos, x) : this.ifood.chamar(tenantId, lojaId, destinos[0], x);
  }

  /** O iFood pede um motivo da lista dele para cancelar; a Lalamove não pede nada. */
  pedeMotivo = (servico: Servico): boolean => servico === 'ifood';

  motivos(tenantId: string, lojaId: string, externoId: string) {
    return this.ifood.motivos(tenantId, lojaId, externoId);
  }

  cancelar(servico: Servico, tenantId: string, lojaId: string, externoId: string, motivo: { id: number; descricao: string } | null): Promise<{ foi: 'pediu' | 'duvida' } | { foi: 'nao'; frase: string }> {
    return servico === 'lalamove' ? this.lalamove.cancelar(tenantId, lojaId, externoId) : this.ifood.cancelar(tenantId, lojaId, externoId, motivo!);
  }
}
