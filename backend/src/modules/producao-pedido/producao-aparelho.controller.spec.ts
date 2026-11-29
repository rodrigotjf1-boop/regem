import { ProducaoAparelhoController } from './producao-aparelho.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// KDS-R1-11 (auditoria do KDS, rodadas 1 e 2): o KDS físico (TV box pelo token do aparelho) não sabia QUAL KDS era — a
// resposta da fila trazia o nome e o IP do aparelho, mas não o id dele. Sem o id, a tela tratava todo alerta como "para
// esta tela": a Chapa tocava o aviso cadastrado só para a Fritadeira. A fila do aparelho manda o id do KDS (o do
// cadastro, tirado do token — nunca da query).
describe('KDS-R1-11: a fila do aparelho diz qual KDS ele é', () => {
  it('o id do KDS vem do token do aparelho, ao lado do nome e do IP', async () => {
    const chamadas: any[] = [];
    const service = { filaKds: async (t: string, o: any) => (chamadas.push([t, o]), { pedidos: [], cores: null }) } as any;
    const ctrl = new ProducaoAparelhoController(service);
    const kds = { tenantId: 'T', unidadeId: 'U', equipamentoId: 'e1a2b3c4-0000-4000-8000-00000000c4a9', nome: 'Chapa' } as any;
    const r: any = await ctrl.fila(kds, undefined, { ip: '192.168.1.40' });
    expect(r.aparelho).toEqual({ id: 'e1a2b3c4-0000-4000-8000-00000000c4a9', nome: 'Chapa', ip: '192.168.1.40' });
    expect(chamadas[0][1]).toMatchObject({ equipamentoId: 'e1a2b3c4-0000-4000-8000-00000000c4a9' });
  });
});
