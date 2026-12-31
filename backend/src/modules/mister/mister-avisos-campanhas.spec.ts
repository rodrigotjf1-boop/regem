import { randomUUID } from 'node:crypto';
import type { PropostaQueEspera, VerbaQueAcaba } from '../campanhas-com-teto/campanhas-para-avisar.service';
import { areaDoAviso } from './mister-areas';
import {
  campanhasPodeIrA, oQueJaDei, podeAbrir, prazoDasCampanhas, semRespostaDasCampanhas, situacaoDaProposta, situacaoDaVerba, situacaoDoTeto, TIPOS_DAS_CAMPANHAS, type TetoQueChegou,
} from './mister-avisos-campanhas';
import { grupoEscritoDoTipo } from './mister-avisos-escritos';
import { conferirRegras, destinosAceitos, TIPOS_DE_AVISO } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { AVISOS_OBRIGATORIOS } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O teto das campanhas chegou: uma vez por teto e por mês, só ao presidente e sem o valor.

const T = randomUUID();
const CHEGOU: TetoQueChegou = { tenantId: T, fuso: null, mes: '2027-04-01', centavos: 30000 };
const DE_DIA = new Date('2027-04-12T13:00:00Z');
const DE_NOITE = new Date('2027-04-12T05:00:00Z');
const visto = (o: Record<string, unknown> = {}): any => ({ tenantId: T, tipo: 'campanhas_teto', aberto: true, chave: 'teto:2027-04:30000', ...o });

describe('o aviso de que o teto das campanhas chegou', () => {
  it('diz até quando nada sai e onde mudar, sem o valor', () => {
    expect(situacaoDoTeto(CHEGOU, [], DE_DIA)).toEqual({
      tenantId: T, unidadeId: null, tipo: 'campanhas_teto', chave: 'teto:2027-04:30000', titulo: 'O teto das campanhas de abril chegou',
      detalhe: 'Nenhuma campanha nem mensagem automática sai até sábado, 01/05. As propostas ficam guardadas.\n\nPara mandar mais este mês, mude o teto em Delivery › Marketing › Propostas, com o PIN.',
      dados: { marco: 'teto:2027-04:30000', soPresidente: true, semResolvido: true },
    });
    expect(JSON.stringify(situacaoDoTeto(CHEGOU, [], DE_DIA))).not.toContain('R$');
  });
  it('de madrugada não abre; o que já estava aberto continua', () => {
    expect(situacaoDoTeto(CHEGOU, [], DE_NOITE)).toBeNull();
    expect(situacaoDoTeto(CHEGOU, [visto()], DE_NOITE)?.chave).toBe('teto:2027-04:30000');
    expect(situacaoDoTeto(CHEGOU, [visto({ aberto: false })], DE_NOITE)).toBeNull();
    expect(situacaoDoTeto(CHEGOU, [visto({ tenantId: randomUUID() })], DE_NOITE)).toBeNull();
  });
  it('mudou o teto, ou virou o mês: é outro aviso', () => {
    expect(situacaoDoTeto({ ...CHEGOU, centavos: 40000 }, [visto()], DE_DIA)!.chave).toBe('teto:2027-04:40000');
    expect(situacaoDoTeto({ ...CHEGOU, mes: '2027-05-01' }, [visto()], DE_DIA)!.chave).toBe('teto:2027-05:30000');
  });
  it('só o presidente recebe, e o resto dos avisos não muda', () => {
    const niveis = ['presidente', 'gerente', 'supervisao', 'execucao', null];
    expect(niveis.map((n) => campanhasPodeIrA({ tipo: 'campanhas_teto' }, n))).toEqual([true, false, false, false, false]);
    expect(campanhasPodeIrA({ tipo: 'caixa_dias' }, 'gerente')).toBe(true);
    expect([semRespostaDasCampanhas({ tipo: 'campanhas_teto' }), semRespostaDasCampanhas({ tipo: 'caixa_dias' })]).toEqual(['nenhuma campanha nem automática sai até o dia 1º', null]);
  });
});

const HORA_MS = 3_600_000;
const daqui = (dias: number, horas = 0): Date => new Date(DE_DIA.getTime() + (dias * 24 + horas) * HORA_MS);

describe('a proposta que espera o presidente', () => {
  const P: PropostaQueEspera = { tenantId: T, id: randomUUID(), numero: 4, versao: 2, lojaId: null, fuso: null, dia: '2027-04-13' };
  it('uma por proposta, com o que ela diz; mudou o texto, é o mesmo aviso', () => {
    const s = situacaoDaProposta(P, { titulo: 'Campanha nº 4: Terça', detalhe: 'Para 212 pessoas.' });
    expect(s).toEqual({
      tenantId: T, unidadeId: null, tipo: 'campanha_proposta', chave: `proposta:${P.id}`, titulo: 'Campanha nº 4: Terça', detalhe: 'Para 212 pessoas.',
      dados: { marco: `proposta:${P.id}`, propostaId: P.id, numero: 4, versao: 2, dia: '2027-04-13', soPresidente: true, semResolvido: true },
    });
    expect((situacaoDaProposta({ ...P, versao: 3 }, { titulo: 'x', detalhe: 'y' }).dados as any).marco).toBe((s.dados as any).marco);
  });
  it('uma nova só de dia; a que fechou há pouco volta calada, e a que fechou há dias não se conta de novo', () => {
    const fechada = (horas: number): any => visto({ aberto: false, abertoEm: new Date(DE_DIA.getTime() - horas * HORA_MS).toISOString() });
    expect([podeAbrir(undefined, null, DE_DIA, DIAS_PARA_REABRIR), podeAbrir(undefined, null, DE_NOITE, DIAS_PARA_REABRIR)]).toEqual([true, false]);
    expect([podeAbrir(fechada(3), null, DE_DIA, DIAS_PARA_REABRIR), podeAbrir(fechada(DIAS_PARA_REABRIR * 24), null, DE_DIA, DIAS_PARA_REABRIR)]).toEqual([true, false]);
  });
  it('o que já dei: o aberto primeiro, senão o fechado mais novo; o de outra empresa e o de outro tipo não contam', () => {
    const v = (o: Record<string, unknown>): any => visto({ tipo: 'campanha_proposta', chave: 'proposta:x', ...o });
    const [velho, novo, aberto] = [v({ aberto: false, abertoEm: '2027-04-01T12:00:00.000Z' }), v({ aberto: false, abertoEm: '2027-04-05T12:00:00.000Z' }), v({ abertoEm: '2027-04-02T12:00:00.000Z' })];
    const de = (l: any[]): unknown => oQueJaDei(l, T, 'campanha_proposta', 'proposta:x');
    expect([de([velho, novo, aberto]), de([velho, novo]), de([v({ tenantId: randomUUID() }), v({ tipo: 'anuncio_verba' })])]).toEqual([aberto, novo, undefined]);
  });
});

describe('a verba do anúncio que acaba antes', () => {
  const V: VerbaQueAcaba = { tenantId: T, lojaId: randomUUID(), fuso: null, chave: 'c:x-bacon:2027-04-01', link: 'https://liame.exemplo/a/1', dia: '2027-04-24', titulo: 'A verba acaba no sábado, 24/04', detalhe: 'Era para durar até o dia 30.' };
  const s = (o: Partial<VerbaQueAcaba>, vistos: any[], agora: Date): any => situacaoDaVerba({ ...V, ...o }, vistos, agora, DIAS_PARA_REABRIR);
  it('uma vez por anúncio: a conta muda todo dia, e a mensagem não se repete', () => {
    const primeira = s({}, [], DE_DIA);
    expect(primeira).toMatchObject({ unidadeId: V.lojaId, tipo: 'anuncio_verba', chave: `verba:${V.chave}`, dados: { marco: `verba:${V.chave}`, dia: '2027-04-24', link: V.link, soPresidente: true, semResolvido: true } });
    const aberto = visto({ tipo: 'anuncio_verba', chave: primeira.chave, abertoEm: DE_DIA.toISOString() });
    const amanha = s({ dia: '2027-04-22', titulo: 'A verba acaba na quinta, 22/04' }, [aberto], daqui(1, 12));
    expect([amanha.titulo, amanha.dados.marco]).toEqual(['A verba acaba na quinta, 22/04', primeira.dados.marco]);
  });
  it('de madrugada não abre; a que fechou há dias não volta; sem o endereço do anúncio, sai sem ele', () => {
    expect(s({}, [], DE_NOITE)).toBeNull();
    const fechado = (dias: number): any => visto({ tipo: 'anuncio_verba', chave: `verba:${V.chave}`, aberto: false, abertoEm: daqui(-dias).toISOString() });
    expect([s({}, [fechado(1)], DE_DIA)?.chave, s({}, [fechado(DIAS_PARA_REABRIR + 1)], DE_DIA)]).toEqual([`verba:${V.chave}`, null]);
    expect(s({ link: null }, [], DE_DIA).dados).not.toHaveProperty('link');
  });
});

describe('em Mister › Avisos e relatórios e em "Para você"', () => {
  it('os três são comuns, ligados de fábrica, na área Marketing, só ao presidente e com texto fixo', () => {
    expect([...TIPOS_DAS_CAMPANHAS]).toEqual(['campanhas_teto', 'campanha_proposta', 'anuncio_verba']);
    for (const tipo of TIPOS_DAS_CAMPANHAS) {
      expect(TIPOS_DE_AVISO.find((t) => t.tipo === tipo)).toMatchObject({ grupo: 'Documentos e dinheiro', padrao: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true });
      expect([areaDoAviso(tipo), destinosAceitos(tipo), grupoEscritoDoTipo(tipo)]).toEqual(['Marketing', ['presidente'], null]);
      // Aviso obrigatório novo só com o sim escrito do dono.
      expect((AVISOS_OBRIGATORIOS as readonly string[]).includes(tipo)).toBe(false);
      const salva = (x: object = {}): any => conferirRegras({ regras: [{ tipo, ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null, ...x }] });
      expect(salva({ ligado: false, destinos: [] })).not.toHaveProperty('erro');
      expect(salva({ destinos: ['presidente', 'gerente'] })).toHaveProperty('erro');
      expect(salva({ destinos: ['tela'] })).toHaveProperty('erro');
      expect(campanhasPodeIrA({ tipo }, 'gerente')).toBe(false);
    }
  });
  it('diz o que acontece se ninguém responder, e até quando', () => {
    expect([semRespostaDasCampanhas({ tipo: 'campanha_proposta' }), semRespostaDasCampanhas({ tipo: 'anuncio_verba' })]).toEqual(['ela não sai, e deixa a lista quando a hora passar', 'o anúncio para quando a verba acabar']);
    expect([prazoDasCampanhas({ tipo: 'campanha_proposta', dados: { dia: '2027-04-13' } }), prazoDasCampanhas({ tipo: 'caixa_dias', dados: { dia: '2027-04-13' } })]).toEqual(['2027-04-13', null]);
  });
});
