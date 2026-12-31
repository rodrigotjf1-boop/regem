import { comprasProntasLigada } from '../../../common/compras-prontas';
import { ComprasService } from '../../compras/compras.service';
import { DiferencasService } from '../../compras-prontas/entregas/diferencas.service';
import { PedidosProntosService } from '../../compras-prontas/pedidos-prontos.service';
import { completar, diaDe, naData, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/operacao?aba=compras';
const DIAS = '60';
const VAZIO = completar(`Nenhum pedido registrado nos últimos ${DIAS} dias`, 'Fazer um pedido', TELA);

/** Estoque › Pedidos: os que ainda não chegaram e os que passaram da previsão. */
async function dosPedidos(c: ContextoDoQuadro): Promise<Parte> {
  const compras = c.achar(ComprasService);
  const listas: any[] = await compras.listListas(c.tenantId, c.unidade, await compras.periodoDaLista(c.tenantId, c.unidade, { dias: DIAS }), false);
  if (!listas.length) return { falta: VAZIO };
  const abertos = listas.filter((l) => l.status !== 'recebida');
  const previsto = abertos.filter((l) => l.dataRecebimento).map((l) => ({ l, dia: diaDe(l.dataRecebimento) }));
  const atrasados = previsto.filter((x) => x.dia < c.hoje).length;
  return {
    pede: se(atrasados, `${plural(atrasados, 'pedido passou', 'pedidos passaram')} da data prevista`),
    fatos: [abertos.length ? plural(abertos.length, 'pedido aberto', 'pedidos abertos') : 'Nenhum pedido aberto'],
    datas: previsto.map(({ l, dia }) => naData(c, dia, `entrega de ${nomeCurto(l.fornecedorNome || l.nome || 'um pedido', 40)}`)),
  };
}

/** Os pedidos que o Regem deixou prontos: esperam a pessoa mandar. */
async function dosProntos(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(PedidosProntosService).listar(c.user, c.unidade, c.agora);
  const n = r.pedidos.length;
  return {
    pede: se(n, n === 1 ? `Pedido pronto para mandar: ${nomeCurto(r.pedidos[0].fornecedor.nome, 40)}` : `${n} pedidos prontos para mandar`),
    datas: r.pedidos.map((p) => naData(c, p.limite.dia, `último dia do pedido de ${nomeCurto(p.fornecedor.nome, 40)}`)),
  };
}

/** Recebimento › Diferenças: o que veio diferente e ninguém cobrou. */
async function dasDiferencas(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(DiferencasService).listar(c.user, c.unidade, c.agora);
  const n = r.itens.filter((i) => i.situacao === 'cobrar' || i.situacao === 'nao_veio').length;
  return { pede: se(n, `${plural(n, 'diferença', 'diferenças')} a cobrar do fornecedor`) };
}

export const COMPRAS: LeitorDaArea = {
  area: 'Compras', href: TELA, vazio: VAZIO,
  fontes: [
    { chave: 'estoque', ler: dosPedidos },
    { chave: 'estoque', ligada: comprasProntasLigada, ler: dosProntos },
    { chave: 'estoque', ligada: comprasProntasLigada, ler: dasDiferencas },
  ],
};
