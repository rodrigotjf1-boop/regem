import { BadRequestException } from '@nestjs/common';
import { EntregadorService } from './entregador.service';
import { coordenadaDoCadastro } from '../delivery/entregadores-ao-vivo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ERR-1782 (12/12/2026): a loja com o cadastro do cardápio SEM o endereço no mapa (`end_lat`/`end_lng` nulos) travava o
// "Entrar na fila" do app do entregador para todo mundo. `Number(null)` é 0 (LIC-564): a loja virava o ponto 0,0, no meio do
// oceano, e a cerca de 150 m respondia "Você precisa estar na loja para entrar na fila (você está a ~5.000.000m)". A regra
// sempre foi: loja sem endereço no mapa = a fila não confere o lugar. O roteiro de várias paradas partia do mesmo 0,0.

const ENTREGADOR: any = { tenantId: 't1', colaboradorId: 'c1', nome: 'Ana', funcaoNome: 'Entregador' };
const CELULAR = { lat: -22.8413, lng: -43.2795 }; // onde o entregador está (Rio de Janeiro)

function servico(cfg: any) {
  const db: any = { execute: jest.fn(async () => ({ rows: cfg ? [cfg] : [] })) };
  const svc = new EntregadorService(db, {} as any, {} as any);
  (svc as any).unidadeDoEntregador = jest.fn(async () => 'u1');
  (svc as any).estadoFila = jest.fn(async () => ({ botao: 'procurar' }));
  return svc;
}

describe('coordenadaDoCadastro — o leitor comum da coordenada da loja', () => {
  it('o numeric do banco chega em texto e vira número', () => {
    expect(coordenadaDoCadastro('-22.84', '-43.28')).toEqual({ lat: -22.84, lng: -43.28 });
    expect(coordenadaDoCadastro(-22.84, -43.28)).toEqual({ lat: -22.84, lng: -43.28 });
  });

  it('vazio, metade, 0,0, fora do mapa ou texto que não é número = sem coordenada (nunca o 0 do Number(null))', () => {
    for (const [la, ln] of [
      [null, null], [undefined, undefined], ['', ''], ['-22.84', null], [null, '-43.28'],
      ['0', '0'], [0, 0], ['95', '-43.28'], ['-22.84', '200'], ['abc', '-43.28'],
    ]) {
      expect(coordenadaDoCadastro(la, ln)).toBeNull();
    }
  });

  it('uma das duas em zero, com a outra valendo, é coordenada (linha do Equador ou meridiano)', () => {
    expect(coordenadaDoCadastro('0', '-43.28')).toEqual({ lat: 0, lng: -43.28 });
  });
});

describe('Entrar na fila — a cerca da loja (ERR-1782)', () => {
  const entrar = (cfg: any) => servico(cfg).entrarFila(ENTREGADOR, CELULAR.lat, CELULAR.lng);

  it('cadastro do cardápio sem o endereço no mapa (nulo): entra de qualquer lugar', async () => {
    await expect(entrar({ end_lat: null, end_lng: null })).resolves.toEqual({ botao: 'procurar' });
  });

  it('só uma das duas coordenadas: também é "sem endereço"', async () => {
    await expect(entrar({ end_lat: '-22.84', end_lng: null })).resolves.toEqual({ botao: 'procurar' });
  });

  it('o 0,0 gravado também é "sem endereço" (nenhuma loja fica lá)', async () => {
    await expect(entrar({ end_lat: '0', end_lng: '0' })).resolves.toEqual({ botao: 'procurar' });
  });

  it('loja sem cadastro do cardápio: entra', async () => {
    await expect(entrar(null)).resolves.toEqual({ botao: 'procurar' });
  });

  it('loja com endereço, entregador a ~50 m: entra', async () => {
    await expect(entrar({ end_lat: '-22.8417', end_lng: '-43.2795' })).resolves.toEqual({ botao: 'procurar' });
  });

  it('loja com endereço, entregador a ~5 km: recusa com a distância (a cerca continua valendo)', async () => {
    const r = entrar({ end_lat: '-22.8863', end_lng: '-43.2795' });
    await expect(r).rejects.toBeInstanceOf(BadRequestException);
    await expect(r).rejects.toThrow(/precisa estar na loja para entrar na fila \(você está a ~5\d{3}m\)/);
  });
});

describe('Roteiro de várias paradas — a loja sem endereço no mapa (ERR-1782)', () => {
  // P2 fica mais perto do 0,0 que P1: partindo do 0,0, o roteiro antigo punha P2 primeiro.
  const P1 = { id: 'p1', criado_em: '2026-12-12T23:00:00Z' };
  const P2 = { id: 'p2', criado_em: '2026-12-12T23:01:00Z' };
  const COORD: Record<string, { lat: number; lng: number }> = {
    p1: { lat: -22.84, lng: -43.28 },
    p2: { lat: -22.95, lng: -43.18 },
  };

  it('sem o endereço da loja, mantém a ordem dos pedidos e não calcula rota a partir do 0,0', async () => {
    const svc: any = servico({ end_lat: null, end_lng: null, tempo_entrega_min: null });
    svc.coordDoPedido = jest.fn(async (_t: string, p: any) => COORD[p.id]);
    svc.matrizDuracaoOsrm = jest.fn(async () => null);
    const r = await svc.roteirizar('t1', [P1, P2]);
    expect(r.map((p: any) => p.id)).toEqual(['p1', 'p2']);
    expect(svc.matrizDuracaoOsrm).not.toHaveBeenCalled();
  });
});
