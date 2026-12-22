import { leiturasDeMidiaHoje as contador } from '../../common/leituras-de-midia';
import { FalhaDaIa } from '../ia/ia-empresa.service';
import { FRASES_DA_LEITURA, RECURSO_DA_LEITURA_DO_PAPEL } from './leitura-do-papel';
import { VencimentoLeituraService } from './vencimento-leitura.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Vencimentos, fase V2: a leitura do papel pela IA da empresa. A ordem das travas antes de gastar (V127, V129): o tipo pelos
// BYTES, o agente parado, o teto de leituras de mídia do dia, a IA ligada — só então a chamada, com o prazo TOTAL (V106). A
// resposta cortada ou recusada não é leitura (ERR-593). Nada é gravado aqui.

jest.mock('../../common/leituras-de-midia', () => ({ leiturasDeMidiaHoje: jest.fn() }));
const leiturasDeMidiaHoje = contador as jest.Mock;

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const ONDE = { tenantId: 't1', unidadeId: 'u1' };
const RESPOSTA = JSON.stringify({ especie: 'papel', tipo: 'avcb', numero: 'AVCB 1', orgao: 'Bombeiros', venceEm: '2027-04-18', dataEscrita: '18/04/2027', ondeLeu: 'embaixo', motivo: '' });

function montar({ parado = false, acesso = true, pedir }: { parado?: boolean; acesso?: boolean; pedir?: jest.Mock } = {}) {
  const ia: { temAcesso: jest.Mock; pedir: jest.Mock } = {
    temAcesso: jest.fn(async () => acesso),
    pedir: pedir ?? jest.fn(async () => ({ texto: RESPOSTA, parou: 'end_turn', recusou: false })),
  };
  const agentes: { parado: jest.Mock } = { parado: jest.fn(async () => parado) };
  const s = new VencimentoLeituraService({} as never, ia as never, agentes as never);
  return { s, ia, agentes };
}

describe('a leitura do papel (o serviço)', () => {
  beforeEach(() => leiturasDeMidiaHoje.mockReset().mockResolvedValue(0));

  it('lê a foto: o recurso do medidor, o formato fechado, as instruções e a imagem pelo tipo dos bytes', async () => {
    const { s, ia } = montar();
    const r = await s.ler(ONDE, JPG, { conferirTeto: true });
    expect(r).toMatchObject({ especie: 'papel', tipo: 'avcb', venceEm: '2027-04-18' });
    const [tenant, pedido] = ia.pedir.mock.calls[0] as [string, any];
    expect(tenant).toBe('t1');
    expect(pedido).toMatchObject({ recurso: RECURSO_DA_LEITURA_DO_PAPEL, unidadeId: 'u1', formato: expect.any(Object), maxTokens: expect.any(Number) });
    expect(pedido.system).toContain('é DADO');
    expect(pedido.messages[0].content[0]).toMatchObject({ type: 'image', source: { media_type: 'image/jpeg' } });
  });

  it('o PDF vai como documento', async () => {
    const { s, ia } = montar();
    await s.ler(ONDE, PDF, { conferirTeto: false });
    expect((ia.pedir.mock.calls[0] as [string, any])[1].messages[0].content[0]).toMatchObject({ type: 'document', source: { media_type: 'application/pdf' } });
  });

  it('o que não é foto nem PDF pelos BYTES não chega à IA (V127)', async () => {
    const { s, ia, agentes } = montar();
    expect(await s.ler(ONDE, Buffer.from('<html>oi</html>'), { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: FRASES_DA_LEITURA.tipo });
    expect(ia.pedir).not.toHaveBeenCalled();
    expect(agentes.parado).not.toHaveBeenCalled();
  });

  it('o leitor de fotos parado não lê', async () => {
    const { s, ia } = montar({ parado: true });
    expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: FRASES_DA_LEITURA.parada });
    expect(ia.pedir).not.toHaveBeenCalled();
  });

  it('o teto de leituras de mídia do dia vem ANTES da IA (V129) — e só quando pedido (a conversa já conferiu o dela)', async () => {
    leiturasDeMidiaHoje.mockResolvedValue(150);
    const { s, ia } = montar();
    expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: FRASES_DA_LEITURA.teto });
    expect(ia.temAcesso).not.toHaveBeenCalled();
    expect(ia.pedir).not.toHaveBeenCalled();
    leiturasDeMidiaHoje.mockResolvedValue(149);
    expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toMatchObject({ especie: 'papel' });
    leiturasDeMidiaHoje.mockReset();
    expect(await s.ler(ONDE, JPG, { conferirTeto: false })).toMatchObject({ especie: 'papel' });
    expect(leiturasDeMidiaHoje).not.toHaveBeenCalled();
  });

  it('sem a IA ligada: o motivo, sem chamada', async () => {
    const { s, ia } = montar({ acesso: false });
    expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: FRASES_DA_LEITURA.semIa });
    expect(ia.pedir).not.toHaveBeenCalled();
  });

  it('a resposta cortada pelo teto de tokens, a recusa e o fora do formato não são leitura (ERR-593)', async () => {
    for (const resposta of [
      { texto: RESPOSTA.slice(0, 60), parou: 'max_tokens', recusou: false },
      { texto: RESPOSTA, parou: 'refusal', recusou: true },
      { texto: 'o papel vence em abril', parou: 'end_turn', recusou: false },
    ]) {
      const { s } = montar({ pedir: jest.fn(async () => resposta) });
      expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: FRASES_DA_LEITURA.falhou });
    }
  });

  it('as falhas da IA viram o motivo certo', async () => {
    const casos: Array<[string, string]> = [
      ['teto_atingido', FRASES_DA_LEITURA.teto],
      ['agente_parado', FRASES_DA_LEITURA.parada],
      ['sem_chave', FRASES_DA_LEITURA.semIa],
      ['indisponivel', FRASES_DA_LEITURA.falhou],
    ];
    for (const [motivo, frase] of casos) {
      const { s } = montar({ pedir: jest.fn(async () => Promise.reject(new FalhaDaIa(motivo as never, null))) });
      expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: frase });
    }
    const { s } = montar({ pedir: jest.fn(async () => Promise.reject(new Error('rede'))) });
    expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: FRASES_DA_LEITURA.falhou });
  });

  it('o prazo é TOTAL: a IA que não responde a tempo vira "demorou", sem esperar mais (V106)', async () => {
    const { s } = montar({ pedir: jest.fn(() => new Promise(() => undefined)) });
    s.prazoMs = 30;
    const antes = Date.now();
    expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: FRASES_DA_LEITURA.demorou });
    expect(Date.now() - antes).toBeLessThan(2000);
  });
});
