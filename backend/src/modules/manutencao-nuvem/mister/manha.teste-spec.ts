// SÓ PARA SPECS — a manhã do desenho (quinta, 28/01/2027, 10:40), gravada pelos serviços das telas: a rede de duas lojas, os aparelhos, a agenda, os
// consertos, a queda de luz com o caso aberto e os dois orçamentos. Quem prova a área e quem prova o Mister montam a mesma.
import { randomUUID } from 'node:crypto';
import { PROTOCOLO } from '../luz/caso.teste-spec';
import { ms, type NuvemDeTeste } from '../manutencao-nuvem.teste-spec';

export const A_MANHA = '2027-01-28 10:40';

export async function montarAManha(n: NuvemDeTeste) {
  const rede = await n.rede();
  const { t, centro, norte, ana, marina, rafael, paulo } = rede;
  n.agora('2026-05-21 09:00');
  const coifa = await n.novoAparelho(marina, { nome: 'Coifa e duto', tipo: 'coifa', compradoEm: '2019-05-10', garantiaMeses: 12 });
  const molhos = await n.novoAparelho(marina, { nome: 'Geladeira dos molhos', tipo: 'frio', marcaModelo: 'Frigobom GF-400', compradoEm: '2021-03-15', garantiaMeses: 12 });
  const batata = await n.novoAparelho(marina, { nome: 'Freezer da batata', tipo: 'gelo', marcaModelo: 'Frigobom FH-520', compradoEm: '2023-06-02', garantiaMeses: 12 });
  const forno = await n.novoAparelho(marina, { nome: 'Forno', tipo: 'fogao' });
  const doNorte = await n.novoAparelho(paulo, { nome: 'Geladeira da cozinha', tipo: 'frio' });
  const duto = await n.novoServico(marina, { chave: 'duto', aparelhoId: coifa, empresa: true, empresaNome: 'Duto Limpo', folga: 20, origem: 'referencia', prazoN: 6, prazoUnidade: 'mes' });
  const gordura = await n.novoServico(marina, { chave: 'gordura', empresa: true, empresaNome: 'Esgoto Fácil', folga: 10, origem: 'loja', prazoN: 90, prazoUnidade: 'dia', ultimaEm: '2026-05-20' });
  n.agora('2026-08-10 16:20');
  await n.anotar(marina, 'feito', duto, { dia: '2026-08-10', valorCentavos: 105_000 });
  n.agora('2026-10-24 10:15');
  await n.anotar(marina, 'feito', gordura, { dia: '2026-10-24', valorCentavos: 45_000 });
  n.agora('2026-10-20 09:00');
  await ana.nuvem.conserto(molhos, { dia: '2026-03-09', valorCentavos: 129_000, peca: 'Ventilador' });
  n.agora('2027-01-20 11:00');
  await ana.nuvem.precoDeUmNovo(molhos, { dia: '2027-01-20', valorCentavos: 520_000 });
  for (const lojaId of [centro, norte]) await n.mudarOsDaNuvem(ana, { lojaId, perguntaQueda: true });

  // A luz caiu às 21:32 do dia 26, e o freezer não ligou mais.
  const queda = await n.quedaDoServidor(t, centro, ms('2027-01-26 21:32'), ms('2027-01-26 21:51'));
  n.agora('2027-01-27 09:10');
  const { id: caso } = await rafael.nuvem.abrirCaso({ aparelhoId: batata, quedaId: queda, oQueHouve: 'Não liga mais, e o visor ficou apagado', guardaComida: true });
  n.agora('2027-01-27 09:55');
  await rafael.nuvem.passo(caso, { tipo: 'pedido', dia: '2027-01-27', hora: '09:50', numero: PROTOCOLO });

  n.agora('2027-01-27 14:00');
  const frio = await n.fornecedor(t, 'Frio Total', { contato: 'Sandra' });
  const { id: doMolhos } = await ana.nuvem.pedirOrcamento({ aparelhoId: molhos, oQue: 'troca do compressor', empresas: [{ fornecedorId: frio, precoCentavos: 148_000, inclui: 'Compressor e gás' }] });
  const linha = { limpo: randomUUID(), exaustec: randomUUID() };
  const { id: doDuto } = await ana.nuvem.pedirOrcamento({
    servicoId: duto,
    oQue: 'limpeza do duto, com laudo',
    ate: '2027-02-10',
    empresas: [
      { id: linha.limpo, fornecedorId: await n.fornecedor(t, 'Duto Limpo', { contato: 'Caio' }) },
      { id: linha.exaustec, fornecedorId: await n.fornecedor(t, 'Exaustec') },
    ],
  });
  await ana.nuvem.responder(doDuto, { empresaId: linha.exaustec, precoCentavos: 98_000, vemEm: '2027-02-09', inclui: 'Duto, filtros e laudo com foto' });
  n.agora(A_MANHA);
  return { ...rede, coifa, molhos, batata, forno, doNorte, duto, gordura, caso, doMolhos, doDuto, linha };
}
export type Manha = Awaited<ReturnType<typeof montarAManha>>;
