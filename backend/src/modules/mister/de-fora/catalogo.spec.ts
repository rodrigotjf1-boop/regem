import { conferirCatalogo, NIVEIS_DE_EFEITO } from '../../../dms/integracao-dms';
import { APLICATIVOS_DO_CLIQUE } from '../../integracao-api/autorizacao-clique.regras';
import {
  ACOES_DE_FORA, AVISOS_DE_FORA, CATALOGO_DE_FORA, doTipo, ehEfeitoDeFora, ehSistemaDeFora, ehTipoDeFora, ENDERECO_DO_REGEMCAST, nivelDoEfeito, SISTEMAS_DE_FORA, TIPO_DO_ASSUNTO, tipoDoAviso,
  TIPOS_DE_FORA,
} from './catalogo';

describe('o catálogo fechado das sugestões de fora', () => {
  it('serve ao pacote comum, sem defeito nenhum', () => {
    expect(conferirCatalogo(CATALOGO_DE_FORA)).toEqual([]);
  });

  it('tem só estes tipos, na versão 1, cada um com um sistema e o seu efeito', () => {
    expect(CATALOGO_DE_FORA.tipos).toEqual({
      'cardapio.item_fora_do_ar': { versao: 1, produtos: ['orzuni'], efeitos: ['religar_no_ifood'] },
      'totem.parado': { versao: 1, produtos: ['gogem'], efeitos: ['pedir_manutencao'] },
      'tv.parada': { versao: 1, produtos: ['regemboard'], efeitos: ['pedir_manutencao'] },
      'campanha.espera_aprovacao': { versao: 1, produtos: ['regemcast'], efeitos: ['aprovar_no_regemcast'] },
    });
  });

  // Efeito forte nunca sai por sugestão. Quem puser um efeito aqui decide, nesta lista, que ele não mexe em preço, não gasta, não fala com cliente e não cancela.
  it('a lista de efeitos é esta, e nenhum mexe em preço, em dinheiro, em cliente ou em cancelamento', () => {
    expect(CATALOGO_DE_FORA.efeitos).toEqual({ religar_no_ifood: 'toque', pedir_manutencao: 'toque', aprovar_no_regemcast: 'so_na_tela' });
    for (const e of Object.keys(CATALOGO_DE_FORA.efeitos)) {
      expect(e).not.toMatch(/prec|valor|pag|pix|estorn|devol|cupom|desconto|mensag|client|cancel|apag|exclu|pausar|desligar/);
      expect(NIVEIS_DE_EFEITO.indexOf(nivelDoEfeito(e as never))).toBeGreaterThanOrEqual(NIVEIS_DE_EFEITO.indexOf('toque'));
    }
  });

  it('cada tipo tem o seu aviso, e cada assunto da conversa o seu tipo', () => {
    expect(AVISOS_DE_FORA).toEqual(['item_fora_do_ar', 'totem_parado', 'tv_parada', 'campanha_espera']);
    for (const a of AVISOS_DE_FORA) expect(doTipo(tipoDoAviso(a)).aviso).toBe(a);
    expect(Object.values(TIPO_DO_ASSUNTO).sort()).toEqual([...TIPOS_DE_FORA].sort());
    expect(new Set(TIPOS_DE_FORA.map((t) => doTipo(t).sistema))).toEqual(new Set(SISTEMAS_DE_FORA));
    expect(ACOES_DE_FORA).toEqual(['sugestao_religar', 'sugestao_manutencao', 'sugestao_deixar']);
  });

  it('o nome que não é do catálogo não passa, nem o que todo objeto tem', () => {
    for (const x of ['constructor', 'toString', '__proto__', '', null, 7]) {
      expect([ehSistemaDeFora(x), ehTipoDeFora(x), ehEfeitoDeFora(x)]).toEqual([false, false, false]);
    }
  });

  it('o endereço do RegemCast é o da lista do que espera aprovação, no mesmo site da autorização, e mora no código', () => {
    const { origin, pathname, search } = new URL(ENDERECO_DO_REGEMCAST);
    expect([origin, pathname, search]).toEqual([new URL(APLICATIVOS_DO_CLIQUE.regemcast.inicio).origin, '/campanhas/para-aprovar', '']);
    expect(ENDERECO_DO_REGEMCAST.startsWith(APLICATIVOS_DO_CLIQUE.regemcast.inicio)).toBe(true);
  });
});
