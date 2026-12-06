import { DeliveryController } from './delivery.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PORTA do "Tirar e devolver R$ X" da equipe (EP-9, mig 557 — `mockups/regem-estorno-parcial-pix.html`): a tela manda só
// `idAlteracao`, `remover`, `devolverNoPix` e `senha` (V158). Outra mudança junto é recusada com o motivo, nunca ignorada; a
// lista torta é recusada inteira; sem `devolverNoPix`, a rota segue a alteração de sempre. A prévia aceita só a lista.
describe('a rota de alterar com a devolução no Pix (V158)', () => {
  const gestor: any = { tenantId: 't1', colaboradorId: 'g1', categoria: 'gerente' };
  const ID = '11111111-1111-4111-8111-111111111111';

  function montar() {
    const service: any = {
      alterar: jest.fn(async () => ({ ok: true, caminho: 'comum' })),
      alterarComDevolucaoPelaEquipe: jest.fn(async () => ({ ok: true, caminho: 'devolucao' })),
      previaDaDevolucaoPelaEquipe: jest.fn(async () => ({ aplica: false })),
    };
    return { ctl: new DeliveryController(service, { registrar: jest.fn() } as any, {} as any), service };
  }
  const motivo = async (p: Promise<unknown>) => {
    const e: any = await p.then(
      () => null,
      (x) => x,
    );
    return e ? `${e.status} ${e.message}` : null;
  };

  it('o corpo da tela vai ao serviço da devolução com o valor e a senha como vieram', async () => {
    const { ctl, service } = montar();
    await ctl.alterar(gestor, 'p1', { idAlteracao: ID, remover: ['ci1', 'ci2'], devolverNoPix: 28.8, senha: '4321' });
    expect(service.alterarComDevolucaoPelaEquipe).toHaveBeenCalledWith(gestor, 'p1', { idAlteracao: ID, remover: ['ci1', 'ci2'], devolverNoPix: 28.8, senha: '4321' });
    expect(service.alterar).not.toHaveBeenCalled();
  });

  it.each([
    ['adicionar', { adicionar: [{ produtoId: 'x' }] }],
    ['endereco', { endereco: { rua: 'A' } }],
    ['tipo', { tipo: 'entrega' }],
    ['observacao', { observacao: 'portão azul' }],
    ['pagamento', { pagamento: { forma: 'pix' } }],
    ['trocoPara', { trocoPara: null }],
  ])('com %s junto: 400 com o motivo e nada gravado', async (campo, extra) => {
    const { ctl, service } = montar();
    const m = await motivo(Promise.resolve().then(() => ctl.alterar(gestor, 'p1', { remover: ['ci1'], devolverNoPix: 28.8, senha: '4321', ...extra })));
    expect(m).toContain('400');
    expect(m).toContain(campo);
    expect(service.alterarComDevolucaoPelaEquipe).not.toHaveBeenCalled();
    expect(service.alterar).not.toHaveBeenCalled();
  });

  it('a lista vazia de adicionar não é mudança (a tela pode mandá-la)', async () => {
    const { ctl, service } = montar();
    await ctl.alterar(gestor, 'p1', { remover: ['ci1'], adicionar: [], devolverNoPix: 28.8, senha: '4321' });
    expect(service.alterarComDevolucaoPelaEquipe).toHaveBeenCalled();
  });

  it.each([
    ['sem remover', {}],
    ['remover vazio', { remover: [] }],
    ['remover com número', { remover: ['ci1', 7] }],
    ['remover com 51 itens', { remover: Array.from({ length: 51 }, (_, i) => `ci${i}`) }],
  ])('%s: 400 "Marque os itens a tirar." (a lista torta não é cortada calada)', async (_nome, corpo) => {
    const { ctl, service } = montar();
    expect(await motivo(Promise.resolve().then(() => ctl.alterar(gestor, 'p1', { devolverNoPix: 28.8, senha: '4321', ...corpo })))).toBe('400 Marque os itens a tirar.');
    expect(service.alterarComDevolucaoPelaEquipe).not.toHaveBeenCalled();
  });

  it('sem devolverNoPix: a alteração de sempre (o corpo da tela de antes não muda de caminho)', async () => {
    const { ctl, service } = montar();
    await ctl.alterar(gestor, 'p1', { remover: ['ci1'], adicionar: [{ produtoId: 'x' }] });
    expect(service.alterar).toHaveBeenCalledWith(gestor, 'p1', expect.objectContaining({ remover: ['ci1'], adicionar: [{ produtoId: 'x' }], origem: 'equipe' }));
    expect(service.alterarComDevolucaoPelaEquipe).not.toHaveBeenCalled();
  });

  it('a prévia: só a lista de itens (até 50, todos texto)', async () => {
    const { ctl, service } = montar();
    await ctl.previaDaDevolucaoPix(gestor, 'p1', { remover: ['ci1'] });
    expect(service.previaDaDevolucaoPelaEquipe).toHaveBeenCalledWith('t1', 'p1', ['ci1']);
    for (const corpo of [{}, { remover: 'ci1' }, { remover: [1] }, { remover: Array.from({ length: 51 }, () => 'x') }]) {
      expect(await motivo(Promise.resolve().then(() => ctl.previaDaDevolucaoPix(gestor, 'p1', corpo)))).toContain('400');
    }
    expect(service.previaDaDevolucaoPelaEquipe).toHaveBeenCalledTimes(1);
  });
});
