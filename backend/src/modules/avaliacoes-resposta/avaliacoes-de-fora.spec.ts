import { lerAvaliacao } from '../integracoes/ifood/ifood-avaliacao';
import { doIfood, ESPERA_DA_CONFIRMACAO_MS, mudanca, type DeFora, type Guardada } from './avaliacoes-de-fora';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE MUDA NUMA AVALIAÇÃO GUARDADA depois de uma leitura nova: só o que o LUGAR diz faz a resposta valer.

const LEU = Date.parse('2027-01-14T13:00:00Z');
const ha = (ms: number) => new Date(LEU - ms).toISOString();
const guardada = (m: Partial<Guardada> = {}): Guardada => ({
  lugar: 'ifood', nota: 2, texto: 'Veio frio.', textoTirado: false, lojaId: 'l1', pedidoId: 'p1', pedidoNumero: '4861', mudouEm: null, noLugar: 'aberta', resposta: null, respondidaEm: null,
  respondidaPor: null, respondidaPorNome: null, envio: null, envioTexto: null, envioMotivo: null, envioEm: null, envioPor: null, envioPorNome: null, ...m,
});
const lida = (m: Partial<DeFora> = {}): DeFora => ({ externoId: 'x', nota: 2, texto: 'Veio frio.', avaliadaEm: null, noLugar: 'aberta', ...m });
const mandada = (ms: number, m: Partial<Guardada> = {}) =>
  guardada({ envio: 'conferindo', envioTexto: 'Desculpe pelo frio.', envioEm: ha(ms), envioPor: 'c1', envioPorNome: 'Paula', ...m });

describe('a leitura que não muda nada', () => {
  it('é nula, também quando só a hora em que o cliente mexeu veio escrita de outro jeito', () => {
    expect(mudanca(guardada(), lida(), LEU)).toBeNull();
    expect(mudanca(guardada({ mudouEm: '2027-01-13T20:00:00.000000Z' }), lida({ mudouEm: '2027-01-13T20:00:00Z' }), LEU)).toBeNull();
  });
  it('a loja e o pedido que já se sabia não se perdem', () => {
    expect(mudanca(guardada(), { ...lida(), lojaId: null, pedidoId: null }, LEU)).toBeNull();
    expect(mudanca(guardada({ lojaId: null }), { ...lida(), lojaId: 'l2' }, LEU)).toMatchObject({ lojaId: 'l2' });
  });
});

describe('a resposta', () => {
  it('a que saiu daqui vale quando o lugar a mostra, com o nome de quem publicou', () => {
    expect(mudanca(mandada(60_000), lida({ noLugar: 'respondida', resposta: ' Desculpe  pelo frio. ' }), LEU)).toMatchObject({
      noLugar: 'respondida', respondidaPorNome: 'Paula', respondidaEm: ha(60_000), envio: null, envioMotivo: null,
    });
  });
  it('a dada direto no lugar vale, e não leva o nome de ninguém daqui', () => {
    expect(mudanca(mandada(60_000), lida({ noLugar: 'respondida', resposta: 'Escrita no portal.', respondidaEm: '2027-01-14T12:59:00Z' }), LEU)).toMatchObject({
      noLugar: 'respondida', resposta: 'Escrita no portal.', respondidaPor: null, respondidaPorNome: null, respondidaEm: '2027-01-14T12:59:00Z', envio: null,
    });
    expect(mudanca(guardada(), lida({ noLugar: 'respondida' }), LEU)).toMatchObject({ noLugar: 'respondida', resposta: null, respondidaEm: new Date(LEU).toISOString() });
  });
  it('até 10 minutos o lugar ainda pode não mostrar; depois, ela volta para a pessoa, com o texto', () => {
    expect(mudanca(mandada(ESPERA_DA_CONFIRMACAO_MS - 1000), lida(), LEU)).toBeNull();
    expect(mudanca(mandada(ESPERA_DA_CONFIRMACAO_MS + 1000), lida(), LEU)).toMatchObject({ noLugar: 'aberta', envio: 'recusada', envioMotivo: 'nao_confirmada', envioTexto: 'Desculpe pelo frio.' });
  });
  it('a que chegou depois de o Regem ter desistido conta, com quem publicou', () => {
    expect(mudanca(mandada(3_600_000, { envio: 'recusada', envioMotivo: 'fora' }), lida({ noLugar: 'respondida', resposta: 'Desculpe pelo frio.' }), LEU)).toMatchObject({ noLugar: 'respondida', respondidaPorNome: 'Paula', envio: null });
  });
  it('em análise no Google fica conferindo, mesmo depois dos 10 minutos; recusada pela regra dele volta com o motivo', () => {
    const g = (m: Partial<Guardada> = {}) => mandada(3_600_000, { lugar: 'google', ...m });
    expect(mudanca(g(), lida({ daResposta: 'conferindo' }), LEU)).toBeNull();
    expect(mudanca(g(), lida({ daResposta: 'recusada' }), LEU)).toMatchObject({ envio: 'recusada', envioMotivo: 'politica', noLugar: 'aberta' });
  });
  it('no iFood a respondida não volta a esperar; no Google volta, quando a loja apaga a resposta por lá', () => {
    const r = (lugar: string, ms = 3_600_000) => guardada({ lugar, noLugar: 'respondida', resposta: 'Desculpe.', respondidaEm: ha(ms), respondidaPorNome: 'Paula' });
    expect(mudanca(r('ifood'), lida(), LEU)).toBeNull();
    expect(mudanca(r('google'), lida(), LEU)).toMatchObject({ noLugar: 'aberta', resposta: null, respondidaEm: null, respondidaPorNome: null });
    expect(mudanca(r('google', 60_000), lida(), LEU)).toBeNull();
  });
  it('o lugar que fechou a avaliação sem a resposta não a mostra como respondida', () => {
    expect(mudanca(mandada(60_000), lida({ noLugar: 'fechada' }), LEU)).toMatchObject({ noLugar: 'fechada', envio: 'recusada', envioMotivo: 'fechada' });
    expect(mudanca(guardada({ noLugar: 'respondida', resposta: 'Desculpe.' }), lida({ noLugar: 'fechada' }), LEU)).toBeNull();
  });
});

describe('o texto que a pessoa pediu para apagar', () => {
  it('não volta na leitura seguinte', () => {
    expect(mudanca(guardada({ texto: null, textoTirado: true }), lida(), LEU)).toBeNull();
  });
});

describe('a avaliação do iFood', () => {
  const ler = (bruto: any) => doIfood(lerAvaliacao({ id: 'r1', score: 2, comment: 'Veio frio.', createdAt: '2027-01-13T20:00:00Z', customerName: 'Nome de Quem Avaliou', ...bruto })!, { id: 'r1', ...bruto });
  it('a situação dele vira a daqui: publicada sem a resposta da loja é fechada, e não respondida', () => {
    expect(['CREATED', 'NOT_REPLIED', undefined, 'REPLIED', 'PUBLISHED', 'DISCARDED', 'INVALID', 'NOVA_SITUACAO'].map((status) => ler({ status }).noLugar)).toEqual([
      'aberta', 'aberta', 'aberta', 'respondida', 'fechada', 'fechada', 'fechada', 'fechada',
    ]);
    expect(ler({ status: 'PUBLISHED', replies: [{ from: 'CUSTOMER', text: 'Oi' }, { from: 'MERCHANT', text: 'Desculpe pelo frio.', createdAt: '2027-01-14T10:00:00Z' }] })).toMatchObject({
      noLugar: 'respondida', resposta: 'Desculpe pelo frio.', respondidaEm: '2027-01-14T10:00:00Z',
    });
    expect(ler({ status: 'CREATED', replies: [{ from: 'CUSTOMER', text: 'Oi' }] }).noLugar).toBe('aberta');
  });
  it('o nome de quem avaliou não entra', () => {
    expect(JSON.stringify(ler({ status: 'CREATED' }))).not.toContain('Nome de Quem');
  });
});
