import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import type { AuthUser } from '../../auth/auth-user';
import { AgendaParaAvisarService } from '../agenda-obrigacoes/agenda-para-avisar.service';
import type { EmpresaDaAgendaDeTeste } from '../agenda-obrigacoes/agenda-pg.teste-spec';
import { CaixaParaAvisarService } from '../caixa-90-dias/caixa-para-avisar.service';
import { montarCaixa } from '../caixa-90-dias/caixa-pg.teste-spec';
import { DEPOIS, HOJE, NA_HORA } from '../caixa-90-dias/desenho.teste-spec';
import { URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { situacoesDaAgenda } from './mister-avisos-agenda.leitura';
import type { QuemFalaDoCaixa } from './mister-avisos-caixa';
import { situacoesDoCaixaNaVolta } from './mister-avisos-caixa.leitura';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { MisterAvisosService } from './mister-avisos.service';
import { provaDoCaixaNaConversa } from './mister-previsao-do-caixa-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AVISO DO CAIXA COM O BANCO DE VERDADE (CX-5), na empresa do desenho: a leitura, a volta dos avisos, a regra de quem recebe e o silêncio da
// agenda de impostos são os serviços de verdade; o WhatsApp só guarda o que sairia. Os textos e as horas, um por um, em `mister-avisos-caixa.spec.ts`.

jest.setTimeout(180_000);
const DO_MISTER = [
  '415_ia_por_empresa.sql', '417_mister_numero_e_entrada.sql', '418_mister_perguntas.sql', '419_mister_avisos.sql', '424_mister_avaliacao.sql', '428_mister_proposta.sql', '433_mister_proposta_link.sql',
  '440_mister_conversa_config.sql', '446_mister_aviso_valores.sql', '447_mister_jeito.sql', '452_mister_vigia.sql',
  '472_mister_regra.sql', '476_mister_sessao_pin.sql', '478_mister_padrao.sql', '484_mister_aparelho.sql', '507_mister_pin_falado.sql', '592_mister_diario.sql', '595_mister_para_voce.sql',
];
const as = (dia: string, hora = '09:05'): Date => new Date(`${dia}T${hora}:00-03:00`);
interface Dita { para: string; texto: string }

(URL_PG ? describe : describe.skip)('o aviso do caixa dos próximos dias no Mister (Postgres)', () => {
  const caixa = montarCaixa('avisos_do_caixa');
  const { db, q } = caixa;
  const ditas: Dita[] = [];
  const numero: any = {
    semJanela: async () => false,
    ler: async () => ({ ligado: true, provedor: 'oficial' }),
    enviar: async (para: string, m: { texto: string }) => void ditas.push({ para, texto: m.texto }),
    enviarModelo: async (para: string, _modelo: unknown, partes: string[]) => void ditas.push({ para, texto: partes.join(' · ') }),
  };
  const entrada: any = { registrarBotao: () => undefined, registrarDocumento: () => undefined, registrarMidia: () => undefined, registrarToque: () => undefined, misterParado: async () => false };
  const config = new MisterAvisosConfigService(db, caixa.auditoria);
  let paraAvisar: CaixaParaAvisarService;
  let daAgenda: AgendaParaAvisarService;
  let quemFala: QuemFalaDoCaixa;

  /** Só o caixa e a agenda na volta, na ordem da volta de verdade: as outras fontes têm as specs delas. */
  class SoOCaixa extends MisterAvisosService {
    override async situacoes(so?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
      const doCaixa = await situacoesDoCaixaNaVolta(db, paraAvisar, (t) => (this as any).comOAvisoLigado(t, 'caixa_dias'), so, agora);
      quemFala = doCaixa.quemFala;
      return [...doCaixa.situacoes, ...(await situacoesDaAgenda(db, daAgenda, so, agora, doCaixa.quemFala))];
    }
  }
  const avisos: MisterAvisosService = new (SoOCaixa as any)(db, config, numero, { ativo: async () => true }, undefined, undefined, entrada);

  beforeAll(async () => {
    process.env.MISTER_AVISOS_LIGADOS = '1';
    await caixa.subir();
    await caixa.juros();
    for (const arquivo of DO_MISTER) await caixa.outraVez(arquivo);
  }, 240_000);
  afterAll(async () => {
    delete process.env.MISTER_AVISOS_LIGADOS;
    await caixa.descer();
  }, 60_000);
  beforeEach(() => {
    process.env.CAIXA_90_DIAS = '1';
    // Outra memória a cada caso: a de um processo novo.
    paraAvisar = new CaixaParaAvisarService(db, caixa.base);
    daAgenda = new AgendaParaAvisarService(db, caixa.agenda.base, caixa.agenda.caixa);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.AGENDA_OBRIGACOES;
  });

  let telefones = 0;
  const ligar = async (t: string, p: AuthUser): Promise<string> => {
    const telefone = `55000${String(++telefones).padStart(8, '0')}`;
    await q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', '2027-12-31')`, [t, p.colaboradorId, telefone]);
    return telefone;
  };
  /** A empresa do desenho, com o caixa já aberto uma vez pelo presidente, que tem o Mister, e o gerente também. */
  const doDesenho = async (): Promise<EmpresaDaAgendaDeTeste & { paulo_: string }> => {
    const e = await caixa.doDesenho();
    // O aviso sai no dia seguinte ao do desenho: a sexta também vendeu, como as outras.
    for (const [forma, porDia] of [['pix', NA_HORA], ['credito', DEPOIS]] as const) await caixa.vendas(e, e.centro, [{ dia: HOJE, forma, centavos: porDia[5] }]);
    await caixa.porta.ler(e.paulo, {});
    const paulo_ = await ligar(e.t, e.paulo);
    await ligar(e.t, e.gerson);
    return { ...e, paulo_ };
  };
  const volta = async (e: { t: string }, agora: Date): Promise<Dita[]> => {
    jest.setSystemTime(agora);
    caixa.agenda.base.relogio = agora;
    const de0 = ditas.length;
    await avisos.volta([e.t], agora);
    return ditas.slice(de0);
  };
  const gravados = (t: string): Promise<any[]> =>
    q(`select tipo, chave, titulo, detalhe, situacao, dados - 'marcoAnterior' as dados from mister_aviso where tenant_id = $1 order by aberto_em, chave`, [t]);

  it('dez dias antes do Carnaval, uma mensagem, só ao presidente; a volta seguinte cala, e a conta resolvida fecha sem falar', async () => {
    const e = await doDesenho();
    // Onze dias antes, ainda não.
    expect(await volta(e, as('2027-01-29', '11:45'))).toEqual([]);
    const saiu = await volta(e, as('2027-01-30'));
    expect(saiu.map((d) => d.para)).toEqual([e.paulo_]);
    expect(saiu[0].texto).toMatch(/Vai faltar dinheiro no caixa na terça, 09\/02/);
    expect(saiu[0].texto).toContain('Na terça, 09/02, vão faltar R$ 5.181,00 no caixa. É a terça de Carnaval. O banco não abre na segunda nem na terça, e o cartão só cai na quarta.');
    expect(saiu[0].texto).toContain('O mais barato é pagar Carne na quinta. Não custa nada, e o caixa não fica mais negativo.');
    expect(saiu[0].texto).toContain('É previsão, pelo extrato de quinta, 28/01 e pela média');
    expect(await volta(e, as('2027-01-30', '09:06'))).toEqual([]);
    expect((await gravados(e.t)).map((a) => [a.tipo, a.chave, a.situacao, a.dados.soPresidente])).toEqual([['caixa_dias', 'aperto:2027-02-09', 'aberto', true]]);

    // A pessoa combina a carne para a quinta, na tela: a leitura vê na volta seguinte, e o aviso fecha calado.
    const r: any = await caixa.porta.ler(e.paulo, {});
    const m = r.conta.opcoes.find((o: any) => o.chave === 'compra-1').mudanca;
    await caixa.porta.mudarData(e.paulo, { id: randomUUID(), opcao: 'compra-1', chave: m.chave, para: m.para, centavos: m.centavos });
    expect(await volta(e, as('2027-01-30', '09:07'))).toEqual([]);
    expect((await gravados(e.t)).map((a) => a.situacao)).toEqual(['resolvido']);
  });

  it('desligado em Avisos e relatórios, ninguém recebe; com a chave da peça desligada, o que estava aberto fecha calado', async () => {
    const e = await doDesenho();
    const naTela = async (): Promise<string[]> => (await config.daTela(e.t)).avisos.map((a) => a.tipo).filter((t) => t === 'caixa_dias');
    expect(await naTela()).toEqual(['caixa_dias']);
    await config.salvar(e.paulo, { regras: [{ tipo: 'caixa_dias', ligado: false, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null }] } as any);
    expect(await volta(e, as('2027-01-30'))).toEqual([]);
    expect([await gravados(e.t), quemFala(e.t)]).toEqual([[], 'agenda']);
    await config.salvar(e.paulo, { regras: [{ tipo: 'caixa_dias', ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null }] } as any);
    expect(await volta(e, as('2027-01-30', '09:06'))).toHaveLength(1);
    delete process.env.CAIXA_90_DIAS;
    expect([await naTela(), await volta(e, as('2027-01-30', '09:07'))]).toEqual([[], []]);
    expect((await gravados(e.t)).map((a) => a.situacao)).toEqual(['resolvido']);
  });

  it('a empresa que nunca abriu o caixa não recebe nada', async () => {
    const e = await caixa.doDesenho();
    await ligar(e.t, e.paulo);
    expect(await volta(e, as('2027-01-30'))).toEqual([]);
    expect(quemFala(e.t)).toBe('agenda');
  });

  it('a leitura que falha não abre nem fecha nada, e o log não leva valor nem nome; lida de novo, segue', async () => {
    const e = await doDesenho();
    await volta(e, as('2027-01-30'));
    const antes = await gravados(e.t);
    const avisou: string[] = [];
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((x: any) => void avisou.push(String(x)));
    jest.spyOn(caixa.base, 'ler').mockRejectedValue(new Error('caiu a conexão'));
    // Passadas seis horas, a leitura de antes não vale mais.
    expect(await volta(e, as('2027-01-30', '16:00'))).toEqual([]);
    expect([await gravados(e.t), quemFala(e.t)]).toEqual([antes, 'nao_sei']);
    expect(avisou.filter((x) => x.includes('caixa'))).toEqual(['Avisos: não deu para ler o caixa de uma empresa: caiu a conexão']);
    jest.restoreAllMocks();
    expect(await volta(e, as('2027-01-30', '16:11'))).toEqual([]);
    expect([quemFala(e.t), (await gravados(e.t)).map((a) => a.situacao)]).toEqual(['caixa', ['aberto']]);
  });

  it('antes de uma mensagem, o caixa é lido de novo: a conta que mudou nesse meio tempo não avisa', async () => {
    const e = await doDesenho();
    // De madrugada ele já sabe do aperto, e espera a manhã.
    expect(await volta(e, as('2027-01-30', '05:00'))).toEqual([]);
    // Em Contas a pagar, os salários de fevereiro saem: a versão do caixa não vê, e a leitura das 5h ainda valeria.
    await q(`delete from titulo_financeiro where tenant_id = $1 and descricao = 'Salários' and vencimento = '2027-02-05'`, [e.t]);
    expect(await volta(e, as('2027-01-30', '09:05'))).toEqual([]);
    expect(await gravados(e.t)).toEqual([]);
  });

  it('uma falta de dinheiro, um aviso: onde o caixa tem a conta inteira, a agenda de impostos não fala da mesma falta', async () => {
    const e = await doDesenho();
    process.env.AGENDA_OBRIGACOES = '1';
    const daFalta = async (): Promise<string[]> => (await situacoesDaAgenda(db, daAgenda, [e.t], as('2027-01-30'), quemFala)).map((s) => s.tipo).filter((t) => t === 'obrigacao_caixa');
    // A agenda desta empresa diz que falta: a resposta dela é a que se cala.
    jest.spyOn(daAgenda, 'ler').mockResolvedValue({
      naoLidas: [],
      empresas: [{
        tenantId: e.t, fuso: 'America/Sao_Paulo', comecouEm: '2027-01-01', avisos: {} as any, diaDaGuia: 15, contador: { contato: 'sem' as any, pelaLoja: false }, obrigacoes: [], decimo: null,
        caixa: { falta: { dia: '2027-02-05', folha: true }, dias: [], faixa: { titulo: 'Faltam R$ 100,00 na sexta', texto: 'Texto da agenda.' } } as any,
      }],
    });
    jest.setSystemTime(as('2027-01-30'));
    for (const [quem, sai] of [['caixa', []], ['agenda', ['obrigacao_caixa']], ['nao_sei', []]] as const) {
      quemFala = () => quem;
      expect([quem, await daFalta()]).toEqual([quem, sai]);
    }
    // O da agenda já aberto não fecha por o caixa não ter sido lido.
    await q(`insert into mister_aviso (tenant_id, tipo, chave, titulo, detalhe, dados, situacao) values ($1, 'obrigacao_caixa', 'caixa', 'O caixa não cobre os salários', '', '{}', 'aberto')`, [e.t]);
    expect(await daFalta()).toEqual(['obrigacao_caixa']);
    // Na volta inteira, com o caixa lido: fala o caixa, e o da agenda se fecha.
    const saiu = await volta(e, as('2027-01-30'));
    expect(quemFala(e.t)).toBe('caixa');
    expect(saiu.filter((d) => d.texto.includes('caixa')).map((d) => /Vai faltar dinheiro no caixa/.test(d.texto))).toEqual([true]);
    expect((await gravados(e.t)).filter((a) => /caixa/.test(a.tipo)).map((a) => [a.tipo, a.situacao]).sort()).toEqual([['caixa_dias', 'aberto'], ['obrigacao_caixa', 'resolvido']]);
  });

  it('o juro do limite e o Registrato, com o que está no banco; o Registrato olhado fecha', async () => {
    const e = await caixa.empresa({ umaLojaSo: true });
    const paulo_ = await ligar(e.t, e.paulo);
    await caixa.extrato(e, e.centro, { linhas: [{ dia: '2027-01-12', centavos: -3_100, descricao: 'JUROS LIMITE' }, { dia: '2027-01-13', centavos: -1_080, descricao: 'ENCARGOS LIMITE' }] });
    await caixa.porta.ler(e.paulo, {});
    const saiu = await volta(e, as('2027-01-30'));
    expect(saiu.map((d) => [d.para, d.texto.includes('R$ 41,80 em janeiro, em 2 dias.')])).toEqual([[paulo_, true]]);
    // Abriu o caixa em 29/01: três meses depois é a hora de olhar.
    await q(`update caixa_dias_ajuste set criado_em = '2027-01-29T11:40:00-03:00' where tenant_id = $1`, [e.t]);
    expect(await volta(e, as('2027-04-28'))).toEqual([]);
    const [registrato] = await volta(e, as('2027-04-29'));
    expect(registrato.texto).toContain('Está na hora de olhar o Registrato');
    await caixa.porta.lembrete(e.paulo, { qual: 'registrato' });
    expect(await volta(e, as('2027-04-29', '09:06'))).toEqual([]);
    expect((await gravados(e.t)).filter((a) => a.situacao === 'aberto')).toEqual([]);
    expect(semSorteio(JSON.stringify(await gravados(e.t)))).not.toMatch(/gerente|Gerson/);
  });

  provaDoCaixaNaConversa(caixa);
});
