// A fonte dos avisos das certidões, das caixas e do Diário (G3): desligada não lê nada, a falha não fecha aviso nenhum, e a caixa do
// Ministério do Trabalho tem um lembrete só — o daqui ou o semanal de antes (`det_semanal`), nunca os dois e nunca nenhum.
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { RetratoDoGoverno } from '../governo/governo.retrato';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterGovernoAvisosService } from './mister-governo-avisos.service';
import { as, caixaDeTeste, certidaoDeTeste, EMPRESA, retratoDeTeste, uuid } from './mister-governo.teste-spec';

const OUTRA = uuid(6005);
const TERCEIRA = uuid(6006);
const HOJE = '2026-12-22';
const AGORA = as(HOJE);
const vencida = (tenantId: string, hoje = HOJE): RetratoDoGoverno => ({
  ...retratoDeTeste({ certidoes: [certidaoDeTeste('federal', { papel: { emitidaEm: '2026-01-10', valeAte: '2026-07-09' } }, hoje)] }, hoje), tenantId,
});
const ABERTO = { unidadeId: null, tipo: 'governo_certidao', chave: 'certidao:x', aberto: true, titulo: 'A certidão federal venceu', detalhe: 'Venceu.', dados: { marco: 'vencida' }, abertoEm: '2026-12-21T12:00:00.000Z' };

type Cena = {
  retratos?: RetratoDoGoverno[];
  naoLidas?: string[];
  /** O que já está em `mister_aviso`. */
  vistos?: Record<string, unknown>[];
  /** As empresas que usam a parte nova. */
  usam?: string[];
  /** As que desligaram os avisos das caixas. */
  desligaram?: string[];
  /** Quem ligou o lembrete semanal antigo. */
  comDet?: string[];
  falha?: 'governo' | 'usam' | 'banco' | 'semTabela';
};

function montar(cena: Cena = {}) {
  const consultas: string[] = [];
  const dialeto = new PgDialect();
  const caiu = (codigo = 'XX000') => Object.assign(new Error('caiu'), { code: codigo });
  const db = {
    execute: async (consulta: SQL) => {
      const { sql: escrito, params } = dialeto.sqlToQuery(consulta);
      consultas.push(escrito);
      if (cena.falha === 'semTabela') throw caiu('42P01');
      if (escrito.includes("r.tipo in ('det_semanal'")) return { rows: (cena.comDet ?? []).map((tenantId) => ({ tenantId, tipo: 'det_semanal' })) };
      if (escrito.includes('from mister_aviso_regra')) {
        if (cena.falha === 'banco') throw caiu();
        return { rows: (cena.desligaram ?? []).filter((t) => params.includes(t)).map((tenantId) => ({ tenantId })) };
      }
      const empresas = params.map(String).find((p) => p.startsWith('{'));
      return { rows: (cena.vistos ?? []).filter((v) => !empresas || empresas.includes(String(v.tenantId))) };
    },
  };
  const governo = {
    paraOMister: jest.fn(async () => { if (cena.falha === 'governo') throw caiu(); return { retratos: cena.retratos ?? [], naoLidas: cena.naoLidas ?? [] }; }),
    queUsam: jest.fn(async (so?: string[]) => { if (cena.falha === 'usam') throw caiu(); return (cena.usam ?? []).filter((t) => !so || so.includes(t)); }),
  };
  const s = new MisterGovernoAvisosService(db as any, { get: () => governo } as any);
  /** `MisterAvisosService.lembretesDoTrabalho`, com a fonte nova ligada nele como na API. */
  const semanais = async (agora: Date): Promise<string[]> =>
    ((await (MisterAvisosService.prototype as any).lembretesDoTrabalho.call({ db, doGoverno: s }, () => sql``, agora)) as any[]).map((x) => x.tenantId);
  return { s, governo, consultas, semanais };
}
const deQuem = (l: { tenantId: string; titulo: string }[]) => l.map((x) => [x.tenantId, x.titulo]);

const chaveDeAntes = process.env.CERTIDOES_E_CAIXAS;
beforeEach(() => {
  process.env.CERTIDOES_E_CAIXAS = '1';
  for (const nivel of ['warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  if (chaveDeAntes === undefined) delete process.env.CERTIDOES_E_CAIXAS;
  else process.env.CERTIDOES_E_CAIXAS = chaveDeAntes;
});

describe('as situações de cada volta', () => {
  it('com a frente desligada, nada é lido e o que estava aberto fecha', async () => {
    delete process.env.CERTIDOES_E_CAIXAS;
    const m = montar({ retratos: [vencida(EMPRESA)], vistos: [{ ...ABERTO, tenantId: EMPRESA }] });
    expect(await m.s.situacoes(undefined, AGORA)).toEqual([]);
    expect([m.consultas, m.governo.paraOMister.mock.calls]).toEqual([[], []]);
  });

  it('cada empresa com o que é dela', async () => {
    const m = montar({ retratos: [vencida(EMPRESA), vencida(OUTRA)] });
    expect(deQuem(await m.s.situacoes(undefined, AGORA))).toEqual([[EMPRESA, 'A certidão federal venceu'], [OUTRA, 'A certidão federal venceu']]);
  });

  it('a empresa que não deu para ler, e a que falhou ao montar, ficam com os avisos como estão; as outras seguem', async () => {
    const quebrada = { ...vencida(TERCEIRA), certidoes: null } as unknown as RetratoDoGoverno;
    const vistos = [OUTRA, TERCEIRA].map((tenantId) => ({ ...ABERTO, tenantId, titulo: `aberto de ${tenantId}` }));
    const m = montar({ retratos: [vencida(EMPRESA), quebrada], naoLidas: [OUTRA], vistos });
    const saem = await m.s.situacoes(undefined, AGORA);
    expect(deQuem(saem).sort()).toEqual([[EMPRESA, 'A certidão federal venceu'], [OUTRA, `aberto de ${OUTRA}`], [TERCEIRA, `aberto de ${TERCEIRA}`]].sort());
    // Como está: o mesmo marco não vira lembrete.
    expect(saem.find((x) => x.tenantId === OUTRA)!.dados).toMatchObject({ marco: 'vencida' });
  });

  it('a leitura inteira que falha não fecha nada; sem a tabela, a API antiga segue sem estes avisos', async () => {
    const vistos = [{ ...ABERTO, tenantId: EMPRESA }];
    expect(deQuem(await montar({ falha: 'governo', vistos }).s.situacoes(undefined, AGORA))).toEqual([[EMPRESA, 'A certidão federal venceu']]);
    expect(await montar({ falha: 'semTabela', retratos: [vencida(EMPRESA)] }).s.situacoes(undefined, AGORA)).toEqual([]);
  });
});

describe('a caixa do Ministério do Trabalho: um lembrete só', () => {
  const SEGUNDA = '2026-12-28';
  const TRES = [EMPRESA, OUTRA, TERCEIRA];
  const comACaixa = (tenantId: string): RetratoDoGoverno => ({ ...retratoDeTeste({ caixas: [caixaDeTeste('trabalho', { dia: '2026-12-21', resultado: 'nada' }, SEGUNDA)] }, SEGUNDA), tenantId });

  it('quem usa a parte nova é lembrado por ela, e o semanal cala; quem não usa, ou desligou os avisos das caixas, continua com o semanal', async () => {
    const m = montar({ comDet: TRES, usam: [EMPRESA, TERCEIRA], desligaram: [TERCEIRA], retratos: [comACaixa(EMPRESA), comACaixa(TERCEIRA)] });
    expect(await m.semanais(as(SEGUNDA))).toEqual([OUTRA, TERCEIRA]);
    expect(deQuem(await m.s.situacoes(undefined, as(SEGUNDA)))).toEqual([EMPRESA, TERCEIRA].map((t) => [t, 'Faz 7 dias que ninguém marca que olhou a caixa do Ministério do Trabalho']));
    expect([...(await m.s.lembramDoTrabalho(TRES))]).toEqual([EMPRESA]);
  });

  it('com a frente desligada, os três continuam com o semanal, e nada novo sai', async () => {
    delete process.env.CERTIDOES_E_CAIXAS;
    const m = montar({ comDet: TRES, usam: TRES, retratos: [comACaixa(EMPRESA)] });
    expect(await m.semanais(as(SEGUNDA))).toEqual(TRES);
    expect(await m.s.situacoes(undefined, as(SEGUNDA))).toEqual([]);
    expect(m.governo.queUsam).not.toHaveBeenCalled();
  });

  it('sem conseguir saber, o semanal continua: ninguém fica sem lembrete', async () => {
    for (const falha of ['usam', 'banco'] as const) expect(await montar({ comDet: TRES, usam: TRES, falha }).semanais(as(SEGUNDA))).toEqual(TRES);
  });
});
