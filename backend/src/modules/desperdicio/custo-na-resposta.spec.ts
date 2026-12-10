import { DesperdicioController } from './desperdicio.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CUSTO DA PERDA SÓ SAI PARA QUEM VÊ VALORES (EST-R2-04, auditoria do Estoque, 29/11/2026): a lista de perdas tirava o custo de
// quem não tem "ver valores em R$", mas a resposta do REGISTRO devolvia a linha inteira, com o custo calculado. Agora as duas
// passam pela mesma projeção; o custo continua gravado (CMV, relatórios), só a resposta muda.
describe('o custo do registro de perda segue a mesma regra da lista', () => {
  const linha = { id: 'd1', descricao: 'Banana vencida', custoUnitario: '4.5000', quantidade: '3' };
  const servico = {
    create: jest.fn(async () => ({ ...linha })),
    findAll: jest.fn(async () => [{ ...linha }]),
    // EST-R1-97 R2: a rota resolve o período pelo serviço (o dia da loja) antes de listar; aqui, sem período.
    periodoDaLista: jest.fn(async () => ({ inicio: null, fim: null })),
  };
  const ctrl = new DesperdicioController(servico as any);
  const semValores = { tenantId: 't', colaboradorId: 'c', categoria: 'execucao', permissoes: { desperdicio: true } } as any;
  const comValores = { ...semValores, categoria: 'gerente', permissoes: { desperdicio: true, ver_financeiro: true } } as any;

  it('quem não vê valores: o registro volta SEM o custo (antes vinha R$ 4,50)', async () => {
    const r: any = await ctrl.create(semValores, null, { descricao: 'Banana vencida', itemId: 'i', quantidade: 3 } as any);
    expect(r.custoUnitario).toBeNull();
    expect(r.quantidade).toBe('3');
  });

  it('quem vê valores: o registro volta com o custo', async () => {
    const r: any = await ctrl.create(comValores, null, { descricao: 'Banana vencida', itemId: 'i', quantidade: 3 } as any);
    expect(r.custoUnitario).toBe('4.5000');
  });

  it('a lista segue igual: sem o custo para quem não vê, com o custo para quem vê', async () => {
    expect(((await ctrl.findAll(semValores, null)) as any[])[0].custoUnitario).toBeNull();
    expect(((await ctrl.findAll(comValores, null)) as any[])[0].custoUnitario).toBe('4.5000');
  });
});
