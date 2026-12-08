/* eslint-disable @typescript-eslint/no-explicit-any */

// TELAS DO SERVIDOR DA LOJA — auditoria do edge, rodada 3 (29/11/2026), a parte do backend:
// EDGE-R2-10 (parcial) — "Instalar agora"/"Reverter" devolvem o ID DA TENTATIVA, anotado para o script gravar em cada progresso:
//              a tela aceita só o progresso dela (a hora do pedido com folga de 2 s deixava passar o `ok` da anterior).
// EDGE-R3-07 — o agendamento era lido no fuso do NAVEGADOR (loja em Manaus, PC em São Paulo: "04h" virava 07:00Z, uma hora
//              antes); agora o horário de parede é lido no fuso CADASTRADO da loja, aqui no servidor.
//
// O `schtasks` é trocado por um falso: o teste NUNCA dispara a tarefa de verdade no Windows desta máquina.
jest.mock('child_process', () => {
  const real = jest.requireActual('child_process');
  return { ...real, execFile: jest.fn((_cmd: string, _args: string[], cb: (e: any, out: string, err: string) => void) => cb(null, '', '')) };
});

import { randomUUID } from 'crypto';
import { EdgeService } from './edge.service';
import { novaReserva } from './reserva-atualizacao';
import { ehRelogioSemFuso, fusoValido, instanteDoRelogio } from '../../common/relogio-no-fuso';

function servico(o: { fuso?: string; anota?: boolean } = {}) {
  const svc = new EdgeService({} as any);
  const s = svc as any;
  const estado: Record<string, string> = {};
  const pedidos: any[] = [];
  s.getState = async (k: string) => (k === 'update_disponivel' ? '1.30.99' : (estado[k] ?? null));
  s.setState = async (k: string, v: string) => void (estado[k] = v);
  s.operacaoEmAndamento = async () => ({ caixasAbertos: 0, pedidosEmProducao: 0 });
  s.versaoRevertida = () => null;
  s.atualizacaoEmCurso = () => false;
  s.garanteEdge = () => undefined;
  s.fusoDaLoja = async () => o.fuso ?? 'America/Sao_Paulo';
  // O arquivo do pedido (logs/update-pedido.json) não é gravado no teste: anotado aqui.
  s.gravarPedidoDaTentativa = (tentativa: string, pedidoEm: string, tipo: string) => {
    pedidos.push({ tentativa, pedidoEm, tipo });
    return o.anota !== false;
  };
  // A vez (EDGE-R4-03, rodada 4) é reservada no banco — aqui sempre livre; a reserva de verdade: reserva-atualizacao-r4.spec.ts.
  s.reservarVez = async (tipo: any, origem: any) => ({ ok: true, reserva: novaReserva(randomUUID(), tipo, origem) });
  s.liberarVez = async () => undefined;
  // A agenda muda sob a trava, numa transação (EDGE-R5-04) — aqui na memória; a trava de verdade: atualizacao-r5.spec.ts.
  s.mudarAgenda = async (v: Record<string, string>) => void Object.assign(estado, v);
  return { svc, estado, pedidos };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('EDGE-R2-10 (rodada 3): o pedido leva o id da tentativa', () => {
  it('instalar agora: devolve a tentativa anotada (a mesma que o script vai gravar no progresso)', async () => {
    const { svc, pedidos } = servico();
    const r: any = await svc.aplicarAtualizacao({ forcar: true });
    expect(r.tentativa).toMatch(UUID);
    expect(pedidos).toEqual([{ tentativa: r.tentativa, pedidoEm: r.pedidoEm, tipo: 'instalar' }]);
  });

  it('reverter: também; duas tentativas têm ids diferentes', async () => {
    const { svc, pedidos } = servico();
    const a: any = await svc.reverterAtualizacao();
    const b: any = await svc.reverterAtualizacao();
    expect(a.tentativa).toMatch(UUID);
    expect(b.tentativa).not.toBe(a.tentativa);
    expect(pedidos.map((p) => p.tipo)).toEqual(['reverter', 'reverter']);
  });

  it('sem conseguir anotar o pedido: reverter segue com tentativa null (a tela usa a regra sem o id)', async () => {
    const { svc } = servico({ anota: false });
    const r: any = await svc.reverterAtualizacao();
    expect(r.tentativa).toBeNull();
    expect(typeof r.pedidoEm).toBe('string');
  });

  it('EDGE-R6-02 (rodada 6): sem conseguir anotar o pedido, INSTALAR não dispara — a versão autorizada viaja nele', async () => {
    // Antes (rodada 3) disparava com a tentativa null; sem o pedido, o atualizar.ps1 instalaria a versão que o canal oferecesse
    // na hora — o mesmo que o agendamento do sync-daemon já recusa ('sem_pedido'). Ver atualizacao-r6.spec.ts.
    const { svc } = servico({ anota: false });
    await expect(svc.aplicarAtualizacao({ forcar: true })).rejects.toThrow(/não consegui anotar o pedido com a versão 1\.30\.99/);
  });
});

describe('EDGE-R3-07: o horário do agendamento no fuso da loja', () => {
  // Amanhã (no calendário de Manaus) às 04h — dentro dos 7 dias que a rota aceita.
  const amanhaNaLoja = (() => {
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
    return new Date(Date.parse(`${hoje}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  })();

  it('loja em Manaus: "04:00" é 08:00Z (antes: o fuso do computador — 07:00Z num PC de São Paulo)', async () => {
    const { svc, estado } = servico({ fuso: 'America/Manaus' });
    const r: any = await svc.aplicarAtualizacao({ agendarPara: `${amanhaNaLoja}T04:00` });
    expect(r.agendadaPara).toBe(`${amanhaNaLoja}T08:00:00.000Z`);
    expect(r.fuso).toBe('America/Manaus');
    expect(estado.update_agendado_para).toBe(`${amanhaNaLoja}T08:00:00.000Z`);
  });

  it('loja em São Paulo: "04:00" é 07:00Z; o instante com fuso (tela antiga) vale como veio', async () => {
    const { svc } = servico({ fuso: 'America/Sao_Paulo' });
    const r: any = await svc.aplicarAtualizacao({ agendarPara: `${amanhaNaLoja}T04:00` });
    expect(r.agendadaPara).toBe(`${amanhaNaLoja}T07:00:00.000Z`);
    const comFuso: any = await svc.aplicarAtualizacao({ agendarPara: `${amanhaNaLoja}T05:15:00.000Z` });
    expect(comFuso.agendadaPara).toBe(`${amanhaNaLoja}T05:15:00.000Z`);
  });

  it('o status manda o fuso da loja para a tela', async () => {
    const { svc } = servico({ fuso: 'America/Manaus' });
    (svc as any).lerProgresso = () => null;
    // O status lê o `sync_state` numa consulta (EDGE-R1-105): aqui, a oferta de sempre.
    (svc as any).lerEstados = async () => new Map([['update_disponivel', '1.30.99']]);
    const s: any = await svc.statusAtualizacao();
    expect(s.fuso).toBe('America/Manaus');
  });
});

describe('relogio-no-fuso (EDGE-R3-07)', () => {
  it('o horário de parede vira o instante do fuso; texto ou fuso inválido = null', () => {
    expect(instanteDoRelogio('2026-11-30T04:00', 'America/Manaus')?.toISOString()).toBe('2026-11-30T08:00:00.000Z');
    expect(instanteDoRelogio('2026-11-30T04:00', 'America/Sao_Paulo')?.toISOString()).toBe('2026-11-30T07:00:00.000Z');
    expect(instanteDoRelogio('2026-11-30T23:30:15', 'America/Rio_Branco')?.toISOString()).toBe('2026-12-01T04:30:15.000Z');
    // Horário de verão (Nova York, 08/03/2026 às 02h vira 03h): 03h30 já é EDT (−4).
    expect(instanteDoRelogio('2026-03-08T03:30', 'America/New_York')?.toISOString()).toBe('2026-03-08T07:30:00.000Z');
    expect(instanteDoRelogio('2026-11-30T04:00', 'Fuso/Inexistente')).toBeNull();
    expect(instanteDoRelogio('2026-11-30 04:00', 'America/Manaus')).toBeNull();
    expect(instanteDoRelogio('2026-13-30T04:00', 'America/Manaus')).toBeNull();
    expect(ehRelogioSemFuso('2026-11-30T04:00')).toBe(true);
    expect(ehRelogioSemFuso('2026-11-30T04:00:00Z')).toBe(false);
    expect(fusoValido('America/Manaus')).toBe(true);
    expect(fusoValido('Fuso/Inexistente')).toBe(false);
    expect(fusoValido('')).toBe(false);
  });
});
