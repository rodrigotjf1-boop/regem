import { ProducaoAparelhoController } from './producao-aparelho.controller';
import { ProducaoPedidoController } from './producao-pedido.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// KDS-R1-11 (auditoria do KDS, rodadas 1 e 2): o KDS físico (TV box pelo token do aparelho) não sabia QUAL KDS era — a
// resposta da fila trazia o nome e o IP do aparelho, mas não o id dele. Sem o id, a tela tratava todo alerta como "para
// esta tela": a Chapa tocava o aviso cadastrado só para a Fritadeira. A fila do aparelho manda o id do KDS (o do
// cadastro, tirado do token — nunca da query).
describe('KDS-R1-11: a fila do aparelho diz qual KDS ele é', () => {
  it('o id do KDS vem do token do aparelho, ao lado do nome e do IP', async () => {
    const chamadas: any[] = [];
    const service = {
      filaKds: async (t: string, o: any) => (chamadas.push([t, o]), { pedidos: [], cores: null }),
      aberturaDoAparelho: async () => null,
      avisosDoAparelho: async () => null,
    } as any;
    const ctrl = new ProducaoAparelhoController(service, {} as any); // os avisos guardados não entram na fila
    const kds = { tenantId: 'T', unidadeId: 'U', equipamentoId: 'e1a2b3c4-0000-4000-8000-00000000c4a9', nome: 'Chapa' } as any;
    const r: any = await ctrl.fila(kds, undefined, { ip: '192.168.1.40' });
    expect(r.aparelho).toEqual({ id: 'e1a2b3c4-0000-4000-8000-00000000c4a9', nome: 'Chapa', ip: '192.168.1.40', abertura: null, avisos: null });
    expect(chamadas[0][1]).toMatchObject({ equipamentoId: 'e1a2b3c4-0000-4000-8000-00000000c4a9' });
  });
});

// KDS-R1-49 (auditoria do KDS, rodada 1 de 03/12/2026): o KDS físico não lê a lista das telas — pedia os avisos pendentes e
// filtrava o ao vivo pelos tipos do PADRÃO. Numa estação de preparo com "Gestão" ligado e "Farol" desligado, mostrava e tocava
// o do Farol e descartava o de Gestão. A fila do aparelho manda os tipos efetivos do KDS do token, ao lado do nome e do IP.
describe('KDS-R1-49: a fila do aparelho leva os tipos de aviso do KDS dele', () => {
  it('os tipos vêm do KDS do token (nunca da query), dentro de `aparelho`, sem mudar o nome e o IP de antes', async () => {
    const pedidas: any[] = [];
    const avisos = { loja: true, farol: false, pausa: true, estoque: true, chegou: false, gestao: true };
    const service = {
      filaKds: async () => ({ pedidos: [], cores: null }),
      aberturaDoAparelho: async () => null,
      avisosDoAparelho: async (t: string, id: string) => (pedidas.push([t, id]), avisos),
    } as any;
    const kds = { tenantId: 'T', unidadeId: 'U', equipamentoId: 'e1a2b3c4-0000-4000-8000-00000000c4a9', nome: 'Chapa' } as any;
    const r: any = await new ProducaoAparelhoController(service, {} as any).fila(kds, 'todos', { ip: '192.168.1.40' });
    expect(r.aparelho).toEqual({ id: kds.equipamentoId, nome: 'Chapa', ip: '192.168.1.40', abertura: null, avisos });
    expect(pedidas).toEqual([['T', 'e1a2b3c4-0000-4000-8000-00000000c4a9']]);
    expect(Array.isArray(r.pedidos)).toBe(true); // a fila de sempre continua ao lado
  });
});

// KDS-R1-20 (auditoria do KDS, rodada 2): a TV com o relógio 30 min adiantado marcava o agendado como atrasado. As três
// filas do KDS (a da pessoa, a do despacho e a do aparelho) devolvem a hora do servidor, e a tela corrige o relógio por ela.
describe('KDS-R1-20: as filas do KDS devolvem a hora do servidor', () => {
  it('fila do aparelho, fila da tela e despacho trazem `agora` (instante ISO de agora)', async () => {
    const service = {
      filaKds: async () => ({ pedidos: [], cores: null }),
      aberturaDoAparelho: async () => null,
      avisosDoAparelho: async () => null,
      filaDespacho: async () => ({ pedidos: [] }),
    } as any;
    const antes = Date.now();
    const kds = { tenantId: 'T', unidadeId: 'U', equipamentoId: 'e1a2b3c4-0000-4000-8000-00000000c4a9', nome: 'Chapa' } as any;
    const doAparelho: any = await new ProducaoAparelhoController(service, {} as any).fila(kds, undefined, { ip: '10.0.0.2' });
    const ctrl = new ProducaoPedidoController(service);
    const user = { tenantId: 'T', categoria: 'gerente' } as any;
    const daTela: any = await ctrl.fila(user, 'U');
    const doDespacho: any = await ctrl.filaDespacho(user, 'U', 'e1a2b3c4-0000-4000-8000-00000000c4a9');
    for (const r of [doAparelho, daTela, doDespacho]) {
      expect(typeof r.agora).toBe('string');
      const t = Date.parse(r.agora);
      expect(t).toBeGreaterThanOrEqual(antes);
      expect(t).toBeLessThanOrEqual(Date.now());
    }
    expect(daTela.pedidos).toEqual([]);
  });
});
