import { Inject, Injectable, Logger } from '@nestjs/common';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerAjustes as lerAjustesDaCozinha } from '../cozinha/cozinha-dados';
import { PrazosDaEtiquetaService } from '../etiqueta-validade/prazos-da-etiqueta.service';
import { ProdutoService } from '../produto/produto.service';
import { oErro } from './alimentos.comum';
import type { OQueALojaTem } from './equipe-contas';
import { quantasSemResposta, semCurso, semExame } from './equipe-tela';
import type { EquipeDaLoja } from './equipe.leitura';
import type { PiaLida } from './pias.leitura';
import { paraAssinar, type ProcedimentosDaLoja } from './procedimentos.leitura';

/**
 * O QUE A LOJA TEM, para as sete linhas de "O que falta" (SA-7): cada coisa perguntada a quem já a sabe. O aviso dos pratos é a conferência de
 * Cadastros › Cardápio; o prazo é o de Estoque › Etiquetas; a frase do pacote é a da cozinha. Nenhuma conta é refeita aqui, para o número
 * desta lista ser sempre o da tela a que ela leva. A leitura que falha vira a linha que diz isso, e as outras continuam (V37).
 */
@Injectable()
export class OQueFaltaService {
  private readonly log = new Logger('SegurancaDosAlimentos');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly produto: ProdutoService,
    private readonly etiquetas: PrazosDaEtiquetaService,
  ) {}

  async ler(tenantId: string, e: EquipeDaLoja, procedimentos: ProcedimentosDaLoja, pias: readonly PiaLida[]): Promise<OQueALojaTem> {
    const loja = e.loja.id;
    return {
      procedimentos: paraAssinar(procedimentos), semCurso: semCurso(e), semExame: semExame(e), semResposta: quantasSemResposta(e.semResposta),
      pratosSemAviso: await this.ouNulo('os avisos dos pratos', async () => (await this.produto.alergenosDoCardapio(tenantId, loja)).produtos.filter((p) => p.aviso !== 'ok').length),
      etiquetasAcima: await this.ouNulo('o prazo das etiquetas', async () => {
        const acima = (await this.etiquetas.ler(tenantId, loja)).prazos.filter((p) => p.pedeAtencao);
        return { quantas: acima.length, jaValem: acima.some((p) => p.situacao === 'passou') };
      }),
      pacote: { frase: (await lerAjustesDaCozinha(this.db, tenantId, loja)).frasePacote },
      pias: { total: pias.length, semCartaz: pias.filter((p) => !p.fotoRef).length },
    };
  }

  private async ouNulo<T>(que: string, ler: () => Promise<T>): Promise<T | null> {
    try {
      return await ler();
    } catch (erro) {
      this.log.error(`O que falta na loja, ${que}: ${oErro(erro)}`);
      return null;
    }
  }
}
