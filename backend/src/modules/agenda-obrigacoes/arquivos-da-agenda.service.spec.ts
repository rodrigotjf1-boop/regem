import { RECURSO_DA_LEITURA_DA_GUIA } from '../../common/agenda-obrigacoes';
import { leiturasDeMidiaHoje as contador } from '../../common/leituras-de-midia';
import { agenteDoRecurso, AGENTE_DAS_FOTOS } from '../agentes/agentes.regras';
import { contaDeConsumo } from '../contas-a-pagar/contas-pg.teste-spec';
import { FalhaDaIa } from '../ia/ia-empresa.service';
import { pdfDeTeste } from '../vencimentos/leitor/papeis.teste-spec';
import { ArquivosDaAgendaService } from './arquivos-da-agenda.service';
import { MAX_PAGINAS_DA_GUIA, NAO_E_GUIA, SEM_LEITURA } from './leitura-da-guia';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Ler a guia e guardar o arquivo dela. As travas vêm antes de gastar (V127, V129): o tipo pelos BYTES, o leitor de fotos parado, o teto de
// leituras do dia, a IA ligada. Só então a chamada, com o prazo TOTAL (V106). A resposta cortada ou recusada não é leitura (ERR-593).

jest.mock('../../common/leituras-de-midia', () => ({ ...jest.requireActual('../../common/leituras-de-midia'), leiturasDeMidiaHoje: jest.fn() }));
const leiturasDeMidiaHoje = contador as jest.Mock;

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const ONDE = { tenantId: 't1', unidadeId: 'u1' };
const GUIA = {
  especie: 'guia', tipo: 'das', mes: '2026-11', documento: '12.345.678/0001-95', quemRecebe: 'Receita Federal do Brasil', vencimento: '2026-12-21', valor: '14.862,35',
  linhaDigitavel: contaDeConsumo({ segmento: 5, empresa: '0328', centavos: 1_486_235 }).linhaDigitavel, pixCopiaECola: '',
};
const paulo = { tenantId: 't1', colaboradorId: 'c1', categoria: 'presidente', nome: 'Paulo' } as any;
const greta = { ...paulo, categoria: 'gerente', nome: 'Greta' } as any;
const DO_DAS = { id: 'das.2026-11.empresa', tipo: 'das', competencia: '2026-11', lugar: 'empresa', lojaId: null, escopo: 'Empresa toda', nome: 'DAS de novembro', sub: '', cnpj: '12345678000195', vence: '2026-12-21', daRegra: { vence: '2026-12-21', naRegra: '2026-12-20' }, situacao: 'semguia', fora: false };
const enviado = (buffer: Buffer): any => ({ originalname: 'guia de adesão.pdf', mimetype: 'application/x-qualquer', buffer, size: buffer.length });
const codigo = (code: string) => ({ response: { code } });

function montar({ parado = false, acesso = true, resposta = GUIA as object, pedir }: { parado?: boolean; acesso?: boolean; resposta?: object; pedir?: jest.Mock } = {}) {
  const ia: { temAcesso: jest.Mock; pedir: jest.Mock } = {
    temAcesso: jest.fn(async () => acesso),
    pedir: pedir ?? jest.fn(async () => ({ texto: JSON.stringify(resposta), parou: 'end_turn', recusou: false })),
  };
  const agentes: { parado: jest.Mock } = { parado: jest.fn(async () => parado) };
  const base: { vista: jest.Mock } = { vista: jest.fn(async () => ({ obrigacoes: [DO_DAS] })) };
  const midia: { uploadDocumento: jest.Mock } = { uploadDocumento: jest.fn(async () => ({ url: 'https://fotos.exemplo/m/t1/arquivo.pdf', path: 'p', mime: 'm', tamanho: 1 })) };
  const s = new ArquivosDaAgendaService({} as never, base as never, midia as never, ia as never, agentes as never);
  return { s, ia, agentes, base, midia };
}

describe('ler a guia', () => {
  const antes = process.env.AGENDA_OBRIGACOES;
  beforeEach(() => {
    process.env.AGENDA_OBRIGACOES = '1';
    leiturasDeMidiaHoje.mockReset().mockResolvedValue(0);
  });
  afterAll(() => {
    if (antes === undefined) delete process.env.AGENDA_OBRIGACOES;
    else process.env.AGENDA_OBRIGACOES = antes;
  });

  it('uma chamada à IA da empresa, com o formato fechado e o arquivo pelo tipo dos bytes; conta como leitura de mídia, do leitor de fotos', async () => {
    const { s, ia, agentes } = montar();
    expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toMatchObject({ especie: 'guia', tipo: 'das', campos: { valorCentavos: 1_486_235 } });
    const [tenant, pedido] = ia.pedir.mock.calls[0] as [string, any];
    expect([tenant, pedido.recurso, pedido.unidadeId, pedido.prazoMs, typeof pedido.formato]).toEqual(['t1', RECURSO_DA_LEITURA_DA_GUIA, 'u1', s.prazoMs, 'object']);
    expect(pedido.messages[0].content[0]).toMatchObject({ type: 'image', source: { media_type: 'image/jpeg' } });
    await s.ler(ONDE, PDF, { conferirTeto: false });
    expect((ia.pedir.mock.calls[1] as [string, any])[1].messages[0].content[0]).toMatchObject({ type: 'document', source: { media_type: 'application/pdf' } });
    expect(agentes.parado).toHaveBeenCalledWith(AGENTE_DAS_FOTOS, ONDE);
    expect(agenteDoRecurso(RECURSO_DA_LEITURA_DA_GUIA)).toBe(AGENTE_DAS_FOTOS);
    const { RECURSOS_DE_MIDIA } = jest.requireActual('../../common/leituras-de-midia');
    expect(RECURSOS_DE_MIDIA).toContain(RECURSO_DA_LEITURA_DA_GUIA);
  });

  it('cada trava vem antes de gastar, e diz o que fazer', async () => {
    const casos: [Parameters<typeof montar>[0], Buffer, string][] = [
      [{}, Buffer.from('<html>oi</html>'), SEM_LEITURA.tipo], [{ parado: true }, JPG, SEM_LEITURA.parada], [{ acesso: false }, JPG, SEM_LEITURA.semIa],
    ];
    for (const [como, bytes, motivo] of casos) {
      const { s, ia } = montar(como);
      expect([await s.ler(ONDE, bytes, { conferirTeto: true }), ia.pedir.mock.calls.length]).toEqual([{ especie: 'sem_leitura', motivo }, 0]);
    }
    // O teto do dia: a tela confere aqui; a conversa já conferiu o dela, que conta esta leitura também.
    leiturasDeMidiaHoje.mockResolvedValue(150);
    const { s, ia } = montar();
    expect([await s.ler(ONDE, JPG, { conferirTeto: true }), ia.temAcesso.mock.calls.length]).toEqual([{ especie: 'sem_leitura', motivo: SEM_LEITURA.teto }, 0]);
    expect(await s.ler(ONDE, JPG, { conferirTeto: false })).toMatchObject({ especie: 'guia' });
    leiturasDeMidiaHoje.mockResolvedValue(149);
    expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toMatchObject({ especie: 'guia' });
  });

  it('o exame pelo título do PDF e o PDF comprido param antes do teto e da IA; o PDF que não abre aqui segue para a leitura', async () => {
    const paginas = (n: number) => pdfDeTeste(Array.from({ length: n }, (_, i) => [`Contrato de prestação de serviços, página ${i + 1}`]));
    const parados: [Buffer, object][] = [
      [pdfDeTeste([['RESULTADO DE EXAMES', 'Hemograma completo']]), { especie: 'saude' }],
      [paginas(MAX_PAGINAS_DA_GUIA + 1), { especie: 'sem_leitura', motivo: 'Este PDF tem 11 páginas, e uma guia tem uma ou duas. Mande só a página da guia, ou preencha os campos.' }],
    ];
    for (const [bytes, resultado] of parados) {
      for (const conferirTeto of [true, false]) {
        const { s, ia, agentes } = montar();
        expect(await s.ler(ONDE, bytes, { conferirTeto })).toEqual(resultado);
        expect([ia.pedir.mock.calls.length, ia.temAcesso.mock.calls.length, agentes.parado.mock.calls.length, leiturasDeMidiaHoje.mock.calls.length]).toEqual([0, 0, 0, 0]);
      }
    }
    // Mesmo sem a IA ligada, o exame é reconhecido: a tela não oferece mandar o arquivo junto.
    expect(await new ArquivosDaAgendaService({} as never, {} as never, {} as never).ler(ONDE, parados[0][0], { conferirTeto: true })).toEqual({ especie: 'saude' });
    // No limite, lê; e o que não abre aqui a IA pode conseguir.
    for (const bytes of [paginas(MAX_PAGINAS_DA_GUIA), Buffer.from('%PDF-1.7\nquebrado de propósito\n%%EOF\n')]) {
      const { s, ia } = montar();
      expect(await s.ler(ONDE, bytes, { conferirTeto: true })).toMatchObject({ especie: 'guia', tipo: 'das' });
      expect(ia.pedir).toHaveBeenCalledTimes(1);
    }
  });

  it('a resposta cortada, a recusa, o fora do formato e a falha da IA não são leitura, cada um com o motivo', async () => {
    const respostas = [
      { texto: JSON.stringify(GUIA), parou: 'max_tokens', recusou: false }, { texto: JSON.stringify(GUIA), parou: 'refusal', recusou: true }, { texto: 'vence dia 21', parou: 'end_turn', recusou: false },
    ];
    for (const r of respostas) expect(await montar({ pedir: jest.fn(async () => r) }).s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: SEM_LEITURA.falhou });
    const falhas: [string, string][] = [
      ['teto_atingido', SEM_LEITURA.teto], ['agente_parado', SEM_LEITURA.parada], ['sem_chave', SEM_LEITURA.semIa], ['indisponivel', SEM_LEITURA.falhou], ['limite_por_minuto', SEM_LEITURA.falhou],
    ];
    for (const [motivo, frase] of falhas)
      expect(await montar({ pedir: jest.fn(async () => Promise.reject(new FalhaDaIa(motivo as never, null))) }).s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: frase });
    expect(await montar({ pedir: jest.fn(async () => Promise.reject(new Error('rede'))) }).s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: SEM_LEITURA.falhou });
  });

  it('a IA que não responde a tempo vira "demorou", sem esperar mais', async () => {
    const { s } = montar({ pedir: jest.fn(() => new Promise(() => undefined)) });
    s.prazoMs = 30;
    const comecou = Date.now();
    expect(await s.ler(ONDE, JPG, { conferirTeto: true })).toEqual({ especie: 'sem_leitura', motivo: SEM_LEITURA.demorou });
    expect(Date.now() - comecou).toBeLessThan(2000);
  });

  it('na tela: os campos, os avisos e de qual obrigação ela é; nada fica guardado', async () => {
    const { s, midia, base } = montar();
    const r = await s.paraATela(paulo, null, { obrigacaoId: DO_DAS.id }, enviado(PDF));
    expect(r).toEqual({
      ok: true, especie: 'guia', titulo: 'DAS, a guia do Simples Nacional', texto: expect.stringContaining('Confira cada campo'), avisos: [],
      campos: expect.objectContaining({ mes: '2026-11', valorCentavos: 1_486_235 }), obrigacao: { id: DO_DAS.id, nome: 'DAS de novembro de 2026', escopo: 'Empresa toda' },
    });
    expect(base.vista).toHaveBeenCalledWith(paulo, null);
    expect(midia.uploadDocumento).not.toHaveBeenCalled();
    // O FormData chega sem protótipo, como o multer entrega.
    expect(await s.paraATela(paulo, null, Object.assign(Object.create(null), { obrigacaoId: DO_DAS.id }), enviado(JPG))).toEqual(r);
  });

  it('sem leitura, ou com outro papel, a tela recebe o título e o que fazer, sem campos; o exame não deixa rastro', async () => {
    const vazia = { ok: true, campos: null, avisos: [], obrigacao: null };
    expect(await montar({ acesso: false }).s.paraATela(paulo, null, {}, enviado(JPG))).toEqual({ ...vazia, especie: 'sem_leitura', titulo: 'Preencha os campos da guia', texto: SEM_LEITURA.semIa });
    for (const especie of ['recibo', 'comprovante', 'saude', 'outro'] as const) {
      const { s, midia, base } = montar({ resposta: { ...GUIA, especie } });
      expect(await s.paraATela(paulo, null, undefined, enviado(JPG))).toEqual({ ...vazia, especie, ...NAO_E_GUIA[especie] });
      expect([midia.uploadDocumento.mock.calls.length, base.vista.mock.calls.length]).toEqual([0, 0]);
    }
  });

  it('só o presidente, só com a agenda ligada, só com um arquivo que se lê, e nenhum campo a mais: a recusa vem antes de gastar', async () => {
    const { s, ia, midia } = montar();
    await expect(s.paraATela(greta, null, {}, enviado(JPG))).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    await expect(s.guardar(greta, enviado(JPG))).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    await expect(s.paraATela(paulo, null, { obrigacaoId: DO_DAS.id, lancar: 'sim' }, enviado(JPG))).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
    for (const arquivo of [undefined, enviado(Buffer.alloc(0))]) {
      await expect(s.paraATela(paulo, null, {}, arquivo)).rejects.toMatchObject(codigo('SEM_ARQUIVO'));
      await expect(s.guardar(paulo, arquivo)).rejects.toMatchObject(codigo('SEM_ARQUIVO'));
    }
    await expect(s.guardar(paulo, enviado(Buffer.from('GIF89a, e mais nada aqui')))).rejects.toMatchObject(codigo('ARQUIVO_INVALIDO'));
    delete process.env.AGENDA_OBRIGACOES;
    await expect(s.paraATela(paulo, null, {}, enviado(JPG))).rejects.toMatchObject(codigo('AGENDA_DESLIGADA'));
    await expect(s.guardar(paulo, enviado(JPG))).rejects.toMatchObject(codigo('AGENDA_DESLIGADA'));
    expect([ia.pedir.mock.calls.length, midia.uploadDocumento.mock.calls.length]).toEqual([0, 0]);
  });

  it('guardar manda só os bytes para a mídia da empresa de quem está logado, e devolve a referência', async () => {
    const { s, midia, ia } = montar();
    expect(await s.guardar(paulo, enviado(PDF))).toEqual({ ok: true, ref: 'https://fotos.exemplo/m/t1/arquivo.pdf' });
    expect([midia.uploadDocumento.mock.calls, ia.pedir.mock.calls.length]).toEqual([[['t1', PDF]], 0]);
  });
});
