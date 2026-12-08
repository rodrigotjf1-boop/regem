import { BadRequestException } from '@nestjs/common';
import { lerQuemLeva } from './despachante-do-kds';

// O "Quem leva?" no "Entregue ao entregador" do KDS de despacho (AE-8, `mockups/regem-acerto-entregador.html`): a porta só aceita o
// que a tela manda — o id de quem leva OU "Sem entregador (de fora)" — e o KDS de antes, que não manda nenhum dos dois, segue
// entregando só os cartões (V158).
describe('KDS de despacho — quem leva, como a tela manda (V158)', () => {
  const id = '6F1C2A3B-4D5E-4F60-8A7B-9C0D1E2F3A4B';

  it('o KDS de antes (nada): os cartões saem como sempre', () => {
    expect(lerQuemLeva({ comandaId: 'x', acao: 'entregue' })).toBeUndefined();
    expect(lerQuemLeva({ semEntregador: false })).toBeUndefined();
    expect(lerQuemLeva({ entregadorId: null, semEntregador: null })).toBeUndefined();
    expect(lerQuemLeva(undefined)).toBeUndefined();
  });

  it('o entregador escolhido, com o id em minúsculas (como o banco devolve)', () => {
    expect(lerQuemLeva({ entregadorId: id })).toEqual({ entregadorId: id.toLowerCase() });
    expect(lerQuemLeva({ entregadorId: id, semEntregador: false })).toEqual({ entregadorId: id.toLowerCase() });
  });

  it('"Sem entregador (de fora)": o servidor confere depois se o pedido pode sair assim', () => {
    expect(lerQuemLeva({ semEntregador: true })).toEqual({ entregadorId: null });
  });

  it.each([
    ['os dois juntos', { entregadorId: id, semEntregador: true }, 'não os dois'],
    ['o id que não é uuid', { entregadorId: 'carlos' }, 'Entregador inválido'],
    ['o id em número', { entregadorId: 42 }, 'Entregador inválido'],
    ['o "sem entregador" em texto', { semEntregador: 'sim' }, '"Sem entregador" inválido'],
  ])('%s: 400 com o motivo, antes de gravar', (_, dto, motivo) => {
    expect(() => lerQuemLeva(dto)).toThrow(BadRequestException);
    expect(() => lerQuemLeva(dto)).toThrow(motivo);
  });
});
