import { ManutencaoLeituraService } from '../../manutencao/manutencao-leitura.service';
import { PedidoManutencaoService } from '../../pedido-manutencao/pedido-manutencao.service';
import { completar, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/manutencao?parte=agenda';
const ABERTOS = ['aberto', 'em_andamento', 'concluido_parcial'];

/** Manutenção › Agenda: o serviço atrasado e o próximo. */
async function daAgenda(c: ContextoDoQuadro): Promise<Parte> {
  const { servicos } = await c.achar(ManutencaoLeituraService).agenda(c.user, c.unidade, c.agora.getTime());
  const atrasadas = servicos.filter((s) => s.situacao === 'atrasada').length;
  const aMarcar = servicos.filter((s) => s.situacao === 'hora').length;
  const proximo = servicos.find((s) => s.situacao !== 'atrasada' && s.proxima);
  return {
    pede: se(atrasadas, plural(atrasadas, 'manutenção atrasada', 'manutenções atrasadas')),
    fatos: se(aMarcar, `${plural(aMarcar, 'manutenção', 'manutenções')} na hora de marcar`),
    // A tela diz a próxima por extenso, sem o dia solto para ordenar.
    datas: proximo ? [{ dia: null, texto: `${proximo.proxima} · ${nomeCurto(proximo.nome, 50)}` }] : [],
  };
}

/** Manutenção › Aparelhos: o que está parado. */
async function dosAparelhos(c: ContextoDoQuadro): Promise<Parte> {
  const { aparelhos, parados } = await c.achar(ManutencaoLeituraService).aparelhos(c.user, c.unidade, c.agora.getTime());
  if (!aparelhos.length) return { falta: completar('Nenhum aparelho cadastrado', 'Cadastrar os aparelhos', '/manutencao?parte=aparelhos') };
  return {
    pede: se(parados.length, parados.length === 1 ? nomeCurto(parados[0].titulo, 80) : `${parados.length} aparelhos parados`),
    fatos: [plural(aparelhos.length, 'aparelho cadastrado', 'aparelhos cadastrados')],
  };
}

/** Manutenção › Pedidos: os que ninguém terminou. */
async function dosPedidos(c: ContextoDoQuadro): Promise<Parte> {
  const pedidos = await c.achar(PedidoManutencaoService).listar(c.tenantId, c.unidade);
  const n = pedidos.filter((p) => ABERTOS.includes(String(p.status))).length;
  return { fatos: [n ? plural(n, 'pedido de conserto aberto', 'pedidos de conserto abertos') : 'Nenhum pedido de conserto aberto'] };
}

export const MANUTENCAO: LeitorDaArea = {
  area: 'Manutenção', href: TELA,
  vazio: completar('Nenhum aparelho cadastrado', 'Cadastrar os aparelhos', '/manutencao?parte=aparelhos'),
  fontes: [
    { chave: 'manutencao', ler: dosPedidos },
    { chave: 'manutencao', ler: daAgenda },
    { chave: 'manutencao', ler: dosAparelhos },
  ],
};
