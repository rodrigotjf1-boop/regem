import { Inject, Injectable } from '@nestjs/common';
import { lerCustosMedios } from '../../common/custo-loja';
import { hojeISO, somarDias } from '../../common/data';
import { ifoodPeloOrzuniLigado } from '../../common/ifood-pelo-orzuni';
import { precosNa99Ligado } from '../../common/precos-na-99';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerTaxasCombinadas } from '../conciliacao/conciliacao.fontes';
import { combinadaEm } from '../conciliacao/conciliacao.regras';
import { TaxasService } from '../conferencia/taxas.service';
import { carregarEstruturaDasFichas } from '../fichas/fichas-carga';
import { custoDoPagamento, type Combinada, type Pagamento } from './custo-do-pagamento';
import { custosDaLoja, lerCadastro, lerCombos } from './custos-dos-pratos';
import type { Loja } from './lucro.comum';
import { DIAS_DO_LUCRO, lerRecebidos, lerTrocasDePreco, lerVendas, type Troca } from './lucro.leitura';
import { montarQuadro, type EntradaDoQuadro, type Quadro } from './quadro-do-lucro';

/** As taxas que uma loja usou na conta, para a tela dizer de onde vieram. */
export type TaxasUsadas = {
  lojaId: string;
  /** A loja já salvou as taxas dela em Taxas e margem; se não, a conta usou as de referência. */
  salvas: boolean;
  maquininha: number;
  pagamento: { balcao: Pagamento; cardapio: Pagamento };
};

export type QuadroLido = Quadro & {
  hoje: string;
  /** O período das vendas, com os dois dias dentro. */
  de: string;
  ate: string;
  direitos: EntradaDoQuadro['direitos'];
  trocas: Map<string, Troca>;
  taxas: TaxasUsadas[];
};

/**
 * O lucro de cada prato, lido e montado (LP-2 e LP-3): é daqui que a tela, a prévia do preço novo, o aviso do custo e quem mais precisar da
 * sobra de um prato leem. Nada é gravado, e nada aqui decide quem pode ver: o custo e a sobra só saem do servidor por quem confere o perfil
 * (`lucro-do-prato.service.ts`).
 */
@Injectable()
export class QuadroDoLucroService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly taxas: TaxasService,
  ) {}

  /** `hoje`: o último dia das vendas, que a prova ancora. As lojas são as que a pessoa vê. */
  async ler(tenantId: string, lojas: readonly Loja[], hoje: string = hojeISO()): Promise<QuadroLido> {
    const de = somarDias(hoje, 1 - DIAS_DO_LUCRO);
    const ids = lojas.map((l) => l.id);
    const [cadastro, combos, estrutura, custoMedio, taxas, combinadas, vendas, recebidos, trocas, ifood, na99] = await Promise.all([
      lerCadastro(this.db, tenantId),
      lerCombos(this.db, tenantId),
      carregarEstruturaDasFichas(this.db, tenantId),
      lerCustosMedios(this.db, tenantId),
      this.taxas.paraAConta(tenantId, ids),
      lerTaxasCombinadas(this.db, tenantId),
      lerVendas(this.db, tenantId, de, hoje),
      lerRecebidos(this.db, tenantId, de, hoje),
      lerTrocasDePreco(this.db, tenantId),
      ifoodPeloOrzuniLigado(this.db, tenantId),
      precosNa99Ligado(this.db, tenantId),
    ]);
    // A venda antiga pode vir sem loja: na empresa de uma loja só, ela é de lá.
    const unica = lojas.length === 1 && lojas[0].sozinha ? lojas[0].id : null;
    const comLoja = <T extends { lojaId: string | null }>(xs: T[]): T[] => xs.map((x) => (x.lojaId ? x : { ...x, lojaId: unica }));
    const pagos = comLoja(recebidos);

    const usadas: TaxasUsadas[] = [];
    const daConta = lojas.map((loja) => {
      const t = taxas.get(loja.id)!;
      const combinada: Combinada = (forma) => {
        const c = combinadaEm(combinadas, loja.id, forma, hoje);
        return c && c.centesimos / 100;
      };
      const maquininha = t.taxas.geral.maquininha;
      const de = (lugar: 'balcao' | 'cardapio') => custoDoPagamento(lugar, pagos.filter((p) => p.lojaId === loja.id && p.lugar === lugar), combinada, maquininha);
      const pagamento = { balcao: de('balcao'), cardapio: de('cardapio') };
      usadas.push({ lojaId: loja.id, salvas: t.salvas, maquininha, pagamento });
      return {
        id: loja.id,
        custos: custosDaLoja(estrutura, cadastro, combos, (itemId) => custoMedio(itemId, loja.sozinha ? null : loja.id)),
        taxas: { taxas: t.taxas, vendas: t.vendas, pagamento: { balcao: pagamento.balcao.pct, cardapio: pagamento.cardapio.pct } },
      };
    });
    const direitos = { ifood, '99food': na99 };
    return { ...montarQuadro({ cadastro, lojas: daConta, vendas: comLoja(vendas), direitos }), hoje, de, ate: hoje, direitos, trocas, taxas: usadas };
  }
}
