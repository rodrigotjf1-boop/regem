import { BadRequestException } from '@nestjs/common';
import { type MarcacaoDeAlergenos, marcacaoGravada } from '../../common/alergenos';
import { type Alcool, lerAlcool, lerCru } from '../../common/avisos-do-prato';

// AS MARCAS DO PRÓPRIO PRATO (mig 628): "contém álcool" e "cru ou mal passado". Aqui ficam a recusa do "não" que não vale e o que vai à
// trilha quando alguém muda um aviso.

/**
 * O "não contém álcool" do prato só vale quando ele responde por si. Com ficha técnica, item de revenda ou combo, quem responde são os
 * insumos: aceitar o "não" aqui seria guardar uma resposta que ninguém usa, e a pessoa sairia achando que respondeu.
 */
export function recusarNaoPelosInsumos(alcool: Alcool | undefined, respondePorOutros: boolean): void {
  if (alcool === 'nao' && respondePorOutros)
    throw new BadRequestException({
      message: 'Este prato responde pelos insumos dele. Marque "não contém álcool" em cada insumo, em Estoque › Produtos.',
      code: 'ALCOOL_PELOS_INSUMOS',
    });
}

export interface MarcasDoProduto {
  alcool: Alcool;
  cru: boolean | null;
  ajuste: MarcacaoDeAlergenos | null;
}
/** As marcas como estão gravadas na linha do produto. */
export const marcasGravadas = (r: { alcool: unknown; cru: unknown; alergenosAjuste: unknown }): MarcasDoProduto => ({
  alcool: lerAlcool(r.alcool),
  cru: lerCru(r.cru),
  ajuste: marcacaoGravada(r.alergenosAjuste),
});

/** O que mudou de verdade, para a trilha; nulo quando nada mudou. */
export function mudancaDasMarcas(de: MarcasDoProduto, para: MarcasDoProduto): Record<string, { de: unknown; para: unknown }> | null {
  const m: Record<string, { de: unknown; para: unknown }> = {};
  if (de.alcool !== para.alcool) m.alcool = { de: de.alcool, para: para.alcool };
  if (de.cru !== para.cru) m.cru = { de: de.cru, para: para.cru };
  if (JSON.stringify(de.ajuste) !== JSON.stringify(para.ajuste)) m.alergenos = { de: de.ajuste, para: para.ajuste };
  return Object.keys(m).length ? m : null;
}
