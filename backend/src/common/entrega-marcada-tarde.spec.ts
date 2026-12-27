import { ENTREGA_MARCADA_TARDE_MIN, canceladoTardeDepoisDoPronto, entregaMarcadaTarde, sqlEntregaMarcadaNaHora } from './entrega-marcada-tarde';

// O cancelamento do acerto (madrugada de 23/12/2026, ERR-1899): a retirada pronta às 23:00 e cancelada às 05:43 não manda
// "Pedido cancelado" de madrugada. A mesma régua de 2 horas, a partir do pronto.
describe('o cancelamento marcado tarde', () => {
  const pronto = new Date('2026-12-22T23:00:00-03:00');
  const depois = (min: number) => new Date(pronto.getTime() + min * 60_000);

  it('passou de 2 h entre o pronto e o cancelamento: tarde; até 2 h, não', () => {
    expect(canceladoTardeDepoisDoPronto(pronto, depois(30))).toBe(false);
    expect(canceladoTardeDepoisDoPronto(pronto, depois(120))).toBe(false);
    expect(canceladoTardeDepoisDoPronto(pronto, depois(121))).toBe(true);
    expect(canceladoTardeDepoisDoPronto(pronto.toISOString(), depois(403).toISOString())).toBe(true);
  });

  it('sem o pronto (cancelado em produção ou na análise): a mensagem de sempre', () => {
    expect(canceladoTardeDepoisDoPronto(null, depois(400))).toBe(false);
    expect(canceladoTardeDepoisDoPronto('', depois(400))).toBe(false);
    expect(canceladoTardeDepoisDoPronto(pronto, null)).toBe(false);
  });

  // ERR-2037: pronto às 23:00, saiu às 00:50 e cancelado às 01:10 — o cliente está esperando em casa.
  it('o pedido que já saiu conta da SAÍDA: 20 minutos depois de sair avisa, mesmo pronto há mais de 2 h', () => {
    expect(canceladoTardeDepoisDoPronto(pronto, depois(130), depois(110))).toBe(false);
    expect(canceladoTardeDepoisDoPronto(pronto, depois(231), depois(110))).toBe(true);
    expect(canceladoTardeDepoisDoPronto(null, depois(130), depois(5))).toBe(true); // sem o pronto, a saída basta
    expect(canceladoTardeDepoisDoPronto(pronto, depois(130), null)).toBe(true); // a retirada não sai: segue pelo pronto
  });
});

// A entrega marcada no acerto, horas depois da saída (noite de 22/12/2026, ERR-1891): a mensagem ao cliente sobre a chegada não
// sai pelo WhatsApp. A regra é uma só para o aviso de status e as duas rotinas.
describe('a entrega marcada tarde', () => {
  const saiu = new Date('2026-12-22T23:00:00-03:00');
  const depois = (min: number) => new Date(saiu.getTime() + min * 60_000);

  it('passou de 2 h entre a saída e a marca: tarde; até 2 h, não', () => {
    expect(ENTREGA_MARCADA_TARDE_MIN).toBe(120);
    expect(entregaMarcadaTarde(saiu, depois(40))).toBe(false);
    expect(entregaMarcadaTarde(saiu, depois(120))).toBe(false);
    expect(entregaMarcadaTarde(saiu, depois(121))).toBe(true);
    expect(entregaMarcadaTarde(saiu, depois(7 * 60))).toBe(true);
  });

  it('a data em texto (a linha crua do banco) vale igual', () => {
    expect(entregaMarcadaTarde(saiu.toISOString(), depois(180).toISOString())).toBe(true);
  });

  it('sem a hora da saída (retirada, pedido antigo) ou sem a marca, não há como saber: a mensagem de sempre', () => {
    expect(entregaMarcadaTarde(null, depois(300))).toBe(false);
    expect(entregaMarcadaTarde(undefined, depois(300))).toBe(false);
    expect(entregaMarcadaTarde('', depois(300))).toBe(false);
    expect(entregaMarcadaTarde('lixo', depois(300))).toBe(false);
    expect(entregaMarcadaTarde(saiu, null)).toBe(false);
  });

  it('o SQL só aceita um apelido simples (nada de texto solto na consulta)', () => {
    expect(() => sqlEntregaMarcadaNaHora('p')).not.toThrow();
    expect(() => sqlEntregaMarcadaNaHora('p; drop table x')).toThrow('apelido inválido');
    expect(() => sqlEntregaMarcadaNaHora('P')).toThrow('apelido inválido');
  });
});
