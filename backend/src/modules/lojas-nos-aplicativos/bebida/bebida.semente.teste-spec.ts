// SÓ PARA AS SPECS da bebida alcoólica pela internet (o jest só roda `.spec.ts`): o serviço de verdade na bancada dos aplicativos, com a chave da
// frente DESLIGADA (a regra vale para toda empresa), o relógio do teste e o cardápio do protótipo. Tudo inventado.
import type { AuthUser } from '../../../auth/auth-user';
import { repetirNaCorridaDeCatalogo } from '../../../common/corrida-de-catalogo';
import { inserir } from '../../compras-prontas/compras-prontas.semente.teste-spec';
import { DeliveryService } from '../../delivery/delivery.service';
import { abrirABancada, quemRecebe, servicosDa, type Bancada, type Casa } from '../aplicativos.semente.teste-spec';
import { AplicativosPinService } from '../pin.service';
import { BebidaPelaInternetService } from './bebida.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const HOJE = '2027-01-11T12:00:00-03:00';

export type NovaCasa = { casa: Casa; id: Awaited<ReturnType<typeof cardapio>>; presidente: AuthUser };
export type AsBebidas = {
  b: Bancada;
  s: BebidaPelaInternetService;
  /** Muda o relógio da regra. O PIN e a versão continuam nos do banco. */
  agora(quando: string): void;
  novaCasa(lojas?: string[]): Promise<NovaCasa>;
  fechar(): Promise<void>;
};

/** O cardápio do protótipo, com o combo que leva cerveja e a comida que leva álcool. */
async function cardapio(b: Bancada, casa: Casa) {
  const em = async (nome: string) => inserir(b.q, 'categoria_produto', { tenant_id: casa.t, nome });
  const [drinques, cervejas, vinhos, lanches] = [await em('Drinques'), await em('Cervejas'), await em('Vinhos'), await em('Lanches')];
  const id = {
    caip: await casa.produto({ nome: 'Caipirinha de limão', codigo: 'B1', ifood: 20, na99: 20, mais: { categoria_id: drinques } }),
    long: await casa.produto({ nome: 'Cerveja long neck', codigo: 'B2', ifood: 12, na99: 12, mais: { categoria_id: cervejas, alcool: 'sim' } }),
    garrafa: await casa.produto({ nome: 'Vinho da casa, garrafa', codigo: 'B3', mais: { categoria_id: vinhos, alcool: 'sim' } }),
    chope: await casa.produto({ nome: 'Chope 300 ml', codigo: 'B4', mais: { categoria_id: cervejas, alcool: 'sim', disponivel_cardapio: false } }),
    zero: await casa.produto({ nome: 'Cerveja sem álcool', codigo: 'B5', ifood: 11, mais: { categoria_id: cervejas, alcool: 'nao' } }),
    frango: await casa.produto({ nome: 'Frango na cerveja', codigo: 'P1', mais: { categoria_id: lanches, alcool: 'sim' } }),
    suco: await casa.produto({ nome: 'Suco de uva', codigo: 'P2', mais: { categoria_id: lanches } }),
    combo: await casa.produto({ nome: 'Combo do happy hour', codigo: 'P3', mais: { categoria_id: lanches, tipo: 'combo' } }),
  };
  for (const parte of [id.frango, id.long]) await inserir(b.q, 'produto_combo_item', { tenant_id: casa.t, combo_produto_id: id.combo, componente_produto_id: parte, quantidade: 1 });
  return id;
}

export async function abrirAsBebidas(nome: string): Promise<AsBebidas> {
  const b = await abrirABancada(nome);
  for (const x of ['item_estoque', 'complemento_grupo', 'delivery_config']) await repetirNaCorridaDeCatalogo(() => b.q(`create table ${b.esquema}.${x} (like public.${x} including all)`));
  delete process.env.LOJAS_NOS_APLICATIVOS;
  const nada = null as any;
  const s = new BebidaPelaInternetService(b.db, b.auditoria, servicosDa(b).produto, new DeliveryService(b.db, nada, nada, nada, nada, nada, nada), new AplicativosPinService(b.db, b.auditoria), quemRecebe(b));
  const relogio = jest.spyOn(Date, 'now');
  const agora = (quando: string) => void relogio.mockReturnValue(Date.parse(quando));
  agora(HOJE);
  return {
    b,
    s,
    agora,
    async novaCasa(lojas = ['Loja Centro']) {
      const casa = await b.novaEmpresa({ lojas });
      await b.q('update cardapio_config set ativo = true where tenant_id = $1', [casa.t]);
      return { casa, id: await cardapio(b, casa), presidente: await casa.pessoa('Paulo', 'presidente', { pin: true }) };
    },
    async fechar() {
      relogio.mockRestore();
      await b.fechar();
    },
  };
}
