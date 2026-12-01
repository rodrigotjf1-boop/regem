/* eslint-disable @typescript-eslint/no-explicit-any */

// TELAS DO SERVIDOR DA LOJA — auditoria dos serviços do edge, rodada 2 (29/11/2026), a parte do backend:
// EDGE-R2-10 — "Instalar agora"/"Reverter" devolvem a hora do pedido (`pedidoEm`, relógio do servidor): a tela só
//              aceita o progresso gravado depois dela (antes, o `ok` da instalação anterior encerrava a nova);
// EDGE-R2-14 — disco sem medição chega à tela como null, nunca 0 MB (o aviso de "acabando o espaço" acendia à toa).
//
// O `schtasks` é trocado por um falso: o teste NUNCA dispara a tarefa de verdade no Windows desta máquina.
jest.mock('child_process', () => {
  const real = jest.requireActual('child_process');
  return { ...real, execFile: jest.fn((_cmd: string, _args: string[], cb: (e: any, out: string, err: string) => void) => cb(null, '', '')) };
});

import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import { EdgeService } from './edge.service';
import { novaReserva } from './reserva-atualizacao';
import { LicencaService } from '../licenca/licenca.service';

function servico(): EdgeService {
  const svc = new EdgeService({} as any);
  const s = svc as any;
  s.getState = async (k: string) => (k === 'update_disponivel' ? '1.30.99' : null);
  s.setState = async () => undefined;
  s.operacaoEmAndamento = async () => ({ caixasAbertos: 0, pedidosEmProducao: 0 });
  s.versaoRevertida = () => null;
  s.atualizacaoEmCurso = () => false;
  s.garanteEdge = () => undefined; // o modo servidor da loja (ehServidorLocal) é conferido noutros testes
  // O pedido da tentativa (EDGE-R2-10, rodada 3) não vai para logs/ da pasta do repositório.
  s.gravarPedidoDaTentativa = () => true;
  // A vez (EDGE-R4-03, rodada 4) é reservada no banco — aqui sempre livre; a reserva de verdade: reserva-atualizacao-r4.spec.ts.
  s.reservarVez = async (tipo: any, origem: any) => ({ ok: true, reserva: novaReserva(randomUUID(), tipo, origem) });
  s.liberarVez = async () => undefined;
  return svc;
}

describe('EDGE-R2-10: o pedido de instalar/reverter devolve a hora do pedido', () => {

  it('instalar agora: pedidoEm é a hora do servidor no pedido, antes de a tarefa rodar', async () => {
    const t0 = Date.now();
    const r: any = await servico().aplicarAtualizacao({ forcar: true });
    expect(r.iniciada).toBe(true);
    expect(typeof r.pedidoEm).toBe('string');
    const t = Date.parse(r.pedidoEm);
    expect(t).toBeGreaterThanOrEqual(t0);
    expect(t).toBeLessThanOrEqual(Date.now());
    expect((execFile as unknown as jest.Mock).mock.calls.some((c) => c[0] === 'schtasks' && c[1].includes('RegemEdgeUpdate'))).toBe(true);
  });

  it('reverter: também devolve pedidoEm', async () => {
    const t0 = Date.now();
    const r: any = await servico().reverterAtualizacao();
    expect(r.iniciada).toBe(true);
    expect(Date.parse(r.pedidoEm)).toBeGreaterThanOrEqual(t0);
  });
});

describe('EDGE-R2-14: disco sem medição fica null na saúde que a loja vê', () => {
  const saude = (s: any, disco: any) => (LicencaService.prototype as any).saudeDoLojista.call({}, s, disco);

  it('null, ausente e vazio = sem medição; o zero de verdade continua zero', () => {
    expect(saude({}, null).discoLivreMb).toBeNull();
    expect(saude({}, undefined).discoLivreMb).toBeNull();
    expect(saude({}, '').discoLivreMb).toBeNull();
    expect(saude({}, 0).discoLivreMb).toBe(0);
    expect(saude({}, '300').discoLivreMb).toBe(300);
    // O mesmo leitor vale para o backup e o tamanho do banco: sem número não vira 0.
    const s = saude({ backup: { em: null, horas: null, mb: null }, bancoMb: null }, 2048);
    expect(s.backup.horas).toBeNull();
    expect(s.backup.mb).toBeNull();
    expect(s.bancoMb).toBeNull();
    expect(s.precisaManutencao).toBe(false);
  });
});
