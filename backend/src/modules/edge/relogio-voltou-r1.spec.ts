import * as conexao from './conexao-nuvem';
import * as saudeDoServidor from '../licenca/saude-do-servidor';
import { saudeDoServidorLocal } from './saude-local';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As funções com a assinatura nova (o relógio do processo) por `as any`: a prova no código antigo roda este mesmo arquivo.
const { ENVIO_PARADO_APOS_MS } = conexao;
const criarRelogioDoProcesso: (mono?: () => number) => any = (conexao as any).criarRelogioDoProcesso;
const situacaoDaNuvem: (contato: unknown, agora?: number, relogio?: any) => any = conexao.situacaoDaNuvem as any;
const medicaoDaSaude: (medidoEm: unknown, agoraMs: number, relogio?: any) => any = saudeDoServidor.medicaoDaSaude as any;
const { saudeDoLojista } = saudeDoServidor;

// EDGE-R1-102 (auditoria do Edge, PDF 345cb252 — V144): a batida certa às 16h00, o sync parado e a API de pé. Aos 11 min sem
// batida, a conexão dizia "falhando" e a medição "desatualizada" (a política: avisar com 5 min sem contato, desatualizada com 10).
// Com a hora do Windows recuada 60 min depois da batida, aos MESMOS 11 min reais a anotação ficava no futuro, a diferença negativa
// virava zero e a regra dizia conexão "ok" e medição "atual". A anotação e a medição vêm do sync-daemon (`contato-nuvem.mjs`,
// `saude_do_painel`); aqui só a leitura (o ícone da bandeja, a faixa das telas e a saúde do painel local).
describe('EDGE-R1-102 — o relógio recuado não deixa o sinal verde com o sync parado', () => {
  const T16 = Date.parse('2026-12-07T19:00:00.000Z'); // 16h00 em São Paulo
  const MIN = 60_000;
  const daemonDasDezesseis = () =>
    JSON.stringify({ okEm: new Date(T16).toISOString(), falhandoDesde: null, anotadoEm: new Date(T16).toISOString(), semContatoHaMs: 0, falhandoHaMs: null });
  const medidoAs16 = new Date(T16).toISOString();

  it('cenário do auditor: aos 11 min reais, com o relógio 60 min atrás, NÃO diz "ok" nem "atual"', () => {
    // O controle: o relógio certo, 11 min sem batida.
    expect(situacaoDaNuvem(daemonDasDezesseis(), T16 + 11 * MIN, null)).toMatchObject({ situacao: 'falhando', motivo: 'sem_noticia' });
    expect(medicaoDaSaude(medidoAs16, T16 + 11 * MIN, null).desatualizada).toBe(true);
    // O mesmo instante real com a hora do Windows recuada 60 min (a 1ª leitura deste processo já com o relógio errado).
    const relogioErrado = T16 + 11 * MIN - 60 * MIN;
    const s = situacaoDaNuvem(daemonDasDezesseis(), relogioErrado);
    expect(s.situacao).not.toBe('ok'); // antes: "ok"
    expect(s).toEqual({ situacao: 'sem_informacao', motivo: null, desde: null, semConexaoDesde: null });
    expect(medicaoDaSaude(medidoAs16, relogioErrado).desatualizada).toBe(true); // antes: "atual"
    // Pela rota da saúde do painel do servidor da loja (a mesma regra).
    const saude = saudeDoLojista({ fimDeCicloEm: medidoAs16 }, 40_960, { agoraMs: relogioErrado });
    expect(saude.medicao).toEqual({ em: medidoAs16, desatualizada: true });
  });

  it('a rota local da saúde (`edge/saude`) com a medição gravada no futuro: desatualizada', async () => {
    const medidaGravada = JSON.stringify({ medidoEm: new Date(T16 + 2 * MIN).toISOString(), discoLivreMb: 40_960 });
    // A ordem das leituras da rota: a medição (`saude_do_painel`), depois `rede_info` e `presenca`.
    const exec = { execute: jest.fn().mockResolvedValueOnce({ rows: [{ valor: medidaGravada }] }).mockResolvedValue({ rows: [] }) };
    const r: any = await saudeDoServidorLocal(exec, 'America/Sao_Paulo', T16 + 11 * MIN - 60 * MIN);
    expect(r.medicao.desatualizada).toBe(true); // antes: false ("atual")
  });

  it('a anotação que ESTE processo já viu antes de o relógio voltar conta pelo monotônico: 11 min = sem notícia', () => {
    let mono = 5_000;
    const relogio = criarRelogioDoProcesso(() => mono);
    // A tela (ou o ícone) leu às 16h02, com o relógio certo: ok.
    expect(situacaoDaNuvem(daemonDasDezesseis(), T16 + 2 * MIN, relogio).situacao).toBe('ok');
    expect(medicaoDaSaude(medidoAs16, T16 + 2 * MIN, relogio).desatualizada).toBe(false);
    // 9 min reais depois (o monotônico andou), a hora recuada 60 min: 11 min sem notícia — como o relógio certo diria.
    mono += 9 * MIN;
    const s = situacaoDaNuvem(daemonDasDezesseis(), T16 + 11 * MIN - 60 * MIN, relogio);
    expect(s).toMatchObject({ situacao: 'falhando', motivo: 'sem_noticia' });
    expect(T16 + 11 * MIN - 60 * MIN - s.desde!).toBe(11 * MIN);
    expect(medicaoDaSaude(medidoAs16, T16 + 11 * MIN - 60 * MIN, relogio).desatualizada).toBe(true);
    // 4 min reais depois da leitura das 16h02 (6 min de idade): a medição ainda vale (não desatualiza antes da hora).
    let mono2 = 0;
    const r2 = criarRelogioDoProcesso(() => mono2);
    expect(medicaoDaSaude(medidoAs16, T16 + 2 * MIN, r2).desatualizada).toBe(false);
    mono2 += 4 * MIN;
    expect(medicaoDaSaude(medidoAs16, T16 + 6 * MIN - 60 * MIN, r2).desatualizada).toBe(false);
  });

  // EDGE-R1-102, reincidência parcial (auditoria do Edge R2, PDF cdf7a7e3): 11 min sem batida e o relógio recuado só 8 min — ainda
  // À FRENTE da batida das 16h00. A memória só valia depois de o instante ter aparecido no futuro (`voltou`): a parede dizia 3 min e
  // a conexão e a medição pareciam atuais de novo.
  it('cenário do auditor (R2): o relógio recua 8 min, ainda à frente da batida — os 11 min reais seguem sendo 11 min', () => {
    let mono = 0;
    const relogio = criarRelogioDoProcesso(() => mono);
    // O ícone (ou a tela) leu às 16h02, com o relógio certo: ok e atual.
    expect(situacaoDaNuvem(daemonDasDezesseis(), T16 + 2 * MIN, relogio).situacao).toBe('ok');
    expect(medicaoDaSaude(medidoAs16, T16 + 2 * MIN, relogio).desatualizada).toBe(false);
    // 9 min reais depois (11 min sem batida), o Windows recua 8 min: a parede diz 16h03 — ainda depois da batida das 16h00.
    mono += 9 * MIN;
    const recuado = T16 + 11 * MIN - 8 * MIN;
    const s = situacaoDaNuvem(daemonDasDezesseis(), recuado, relogio);
    expect(s).toMatchObject({ situacao: 'falhando', motivo: 'sem_noticia' }); // antes: "ok" (a parede: 3 min)
    expect(recuado - s.desde!).toBe(11 * MIN);
    expect(medicaoDaSaude(medidoAs16, recuado, relogio).desatualizada).toBe(true); // antes: "atual"
    // Pela saúde do painel do servidor da loja (a mesma régua).
    expect(saudeDoLojista({ fimDeCicloEm: medidoAs16 }, 40_960, { agoraMs: recuado, relogio } as any).medicao.desatualizada).toBe(true);
    // O relógio adiantado para a frente só envelhece (vale a parede, a maior) — nunca rejuvenesce.
    expect(situacaoDaNuvem(daemonDasDezesseis(), T16 + 30 * MIN, relogio)).toMatchObject({ situacao: 'falhando', motivo: 'sem_noticia' });
    // A batida nova (o daemon voltou, gravando com o relógio recuado) é outro instante: ok na hora.
    const nova = JSON.stringify({ okEm: new Date(recuado).toISOString(), falhandoDesde: null, anotadoEm: new Date(recuado).toISOString(), semContatoHaMs: 0, falhandoHaMs: null });
    expect(situacaoDaNuvem(nova, recuado + 10_000, relogio).situacao).toBe('ok');
  });

  it('vista só no futuro: espera a batida nova — 5 min reais sem outra anotação = sem notícia', () => {
    let mono = 0;
    const relogio = criarRelogioDoProcesso(() => mono);
    const errado = (realMs: number) => T16 + realMs - 60 * MIN;
    expect(situacaoDaNuvem(daemonDasDezesseis(), errado(1 * MIN), relogio).situacao).toBe('sem_informacao');
    mono += ENVIO_PARADO_APOS_MS - 1_000;
    expect(situacaoDaNuvem(daemonDasDezesseis(), errado(1 * MIN) + ENVIO_PARADO_APOS_MS - 1_000, relogio).situacao).toBe('sem_informacao');
    mono += 1_000;
    expect(situacaoDaNuvem(daemonDasDezesseis(), errado(1 * MIN) + ENVIO_PARADO_APOS_MS, relogio)).toMatchObject({ situacao: 'falhando', motivo: 'sem_noticia' });
    // Passada a hora em que o relógio errado alcança a gravação, a idade não "rejuvenesce": segue a do monotônico.
    mono += 60 * MIN;
    expect(situacaoDaNuvem(daemonDasDezesseis(), T16 + 3 * MIN, relogio)).toMatchObject({ situacao: 'falhando', motivo: 'sem_noticia' });
    // A batida nova (o daemon voltou, gravando já com o relógio recuado): ok na hora.
    const nova = JSON.stringify({ okEm: new Date(errado(70 * MIN)).toISOString(), falhandoDesde: null, anotadoEm: new Date(errado(70 * MIN)).toISOString(), semContatoHaMs: 0, falhandoHaMs: null });
    expect(situacaoDaNuvem(nova, errado(70 * MIN) + 10_000, relogio).situacao).toBe('ok');
  });

  it('com o relógio coerente nada muda: a regra de antes (5 s de folga; 2 min de falha; 5 min sem contato)', () => {
    const relogio = criarRelogioDoProcesso(() => 0);
    expect(situacaoDaNuvem(daemonDasDezesseis(), T16 - 4_000, relogio).situacao).toBe('ok'); // dentro da folga
    expect(situacaoDaNuvem(daemonDasDezesseis(), T16 + ENVIO_PARADO_APOS_MS - 1, relogio).situacao).toBe('ok');
    expect(situacaoDaNuvem(daemonDasDezesseis(), T16 + 3 * MIN, relogio).situacao).toBe('ok'); // relido mais cedo não muda
    expect(medicaoDaSaude(medidoAs16, T16 + 10 * MIN, relogio).desatualizada).toBe(false);
    expect(medicaoDaSaude(medidoAs16, T16 + 10 * MIN + 1, relogio).desatualizada).toBe(true);
    expect(medicaoDaSaude(null, T16, relogio).desatualizada).toBe(true);
  });

  it('a memória guarda só instantes, no máximo 64', () => {
    const relogio = criarRelogioDoProcesso(() => 0);
    for (let i = 0; i < 200; i++) medicaoDaSaude(new Date(T16 + i * 1000).toISOString(), T16 + 300_000, relogio);
    expect(relogio.vistos.size).toBe(64);
  });

  it('o relógio do processo só no servidor da loja: na nuvem a leitura não guarda nada (seria estado entre as empresas)', () => {
    const relogioPadrao: () => any = (conexao as any).relogioPadrao;
    const doProcesso = (conexao as any).RELOGIO_DO_PROCESSO;
    const antes = process.env.EDGE_MODE;
    try {
      delete process.env.EDGE_MODE; // a nuvem (e o jest, como o CI)
      expect(relogioPadrao()).toBeNull();
      const vistos = doProcesso.vistos.size;
      // A nuvem lendo a medição de várias empresas (a visão da rede, "meu servidor"): nada entra na memória do processo, e a
      // medição no futuro continua desatualizada (idade desconhecida).
      for (let i = 0; i < 10; i++) saudeDoLojista({ fimDeCicloEm: new Date(T16 + i * 1000).toISOString() }, 40_960, { agoraMs: T16 + 60_000 });
      expect(saudeDoLojista({ fimDeCicloEm: medidoAs16 }, 40_960, { agoraMs: T16 - 60 * MIN }).medicao.desatualizada).toBe(true);
      expect(situacaoDaNuvem(daemonDasDezesseis(), T16 - 60 * MIN).situacao).toBe('sem_informacao');
      expect(doProcesso.vistos.size).toBe(vistos);
      process.env.EDGE_MODE = 'true'; // o servidor da loja
      expect(relogioPadrao()).toBe(doProcesso);
    } finally {
      if (antes === undefined) delete process.env.EDGE_MODE;
      else process.env.EDGE_MODE = antes;
    }
  });
});
