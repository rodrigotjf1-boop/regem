import { EstoqueService } from '../../estoque/estoque.service';
import { completar, diaDe, naData, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/operacao?aba=produtos';
const VAZIO = completar('Nenhum produto no estoque desta loja', 'Cadastrar os produtos', TELA);

/** Estoque › Produtos: o que está abaixo do mínimo da loja. */
async function dosProdutos(c: ContextoDoQuadro): Promise<Parte> {
  const itens: any[] = await c.achar(EstoqueService).listItens(c.tenantId, false, c.unidade);
  if (!itens.length) return { falta: VAZIO };
  const abaixo = itens.filter((i) => i.abaixoMinimo);
  return {
    pede: se(abaixo.length, abaixo.length === 1 ? `${nomeCurto(abaixo[0].nome)}: abaixo do mínimo` : `${abaixo.length} produtos abaixo do mínimo`),
    fatos: [abaixo.length ? `${plural(itens.length, 'produto', 'produtos')} no estoque` : `Nada abaixo do mínimo, em ${plural(itens.length, 'produto', 'produtos')}`],
  };
}

/** Estoque › Validades: o que venceu, o que vence hoje e a validade mais perto. */
async function dasValidades(c: ContextoDoQuadro): Promise<Parte> {
  const lotes: any[] = await c.achar(EstoqueService).validades(c.tenantId, c.unidade, c.agora);
  const vencidos = lotes.filter((l) => l.status === 'vencido').length;
  const hoje = lotes.filter((l) => l.diasParaVencer === 0).length;
  const perto = lotes.find((l) => l.diasParaVencer >= 0);
  return {
    pede: [...se(vencidos, plural(vencidos, 'lote vencido', 'lotes vencidos')), ...se(hoje, `${plural(hoje, 'lote vence', 'lotes vencem')} hoje`)],
    datas: perto ? [naData(c, diaDe(perto.validade), `validade de ${nomeCurto(perto.itemNome, 40)}`)] : [],
  };
}

export const ESTOQUE: LeitorDaArea = {
  area: 'Estoque', href: TELA, vazio: VAZIO,
  fontes: [{ chave: 'estoque', ler: dosProdutos }, { chave: 'estoque', ler: dasValidades }],
};
