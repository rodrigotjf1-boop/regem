import type { ManutencaoNaHora } from '../manutencao/manutencao-para-avisar.service';
import { areaDoAviso } from './mister-areas';
import { deveEscrever } from './mister-avisos-escritos';
import { ehAvisoDaManutencao, NOVOS_POR_DIA, situacoesDaManutencao, TEXTOS_DO_AVISO_DA_MANUTENCAO, TIPOS_DA_MANUTENCAO } from './mister-avisos-manutencao';
import { mudouDeMarco, textoDoAviso, textoDoLembrete } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { GRUPOS_DE_AVISO_ESCRITO } from './mister-conversa-config.service';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';
import { parametrosDoAviso } from './mister-modelos';

// O AVISO DA MANUTENÇÃO (fase M1), pelas regras: o que sai, quando e uma vez só. A `volta` daqui faz em memória o que a volta dos avisos faz
// com o que recebe: reabre calado o que fechou há pouco, grava, lembra quando o marco muda e fecha o que não veio.

const EMPRESA = '11111111-1111-4111-8111-111111111111';
const CENTRO = '22222222-2222-4222-8222-222222222222';
const NORTE = '33333333-3333-4333-8333-333333333333';

/** A limpeza da caixa de gordura do Centro, feita em 07/11: vence em 05/02, e a hora chega 15 dias antes. */
const servico = (x: Partial<ManutencaoNaHora> = {}): ManutencaoNaHora => ({
  tenantId: EMPRESA,
  lojaId: CENTRO,
  loja: 'Loja Centro',
  fuso: 'America/Sao_Paulo',
  servicoId: 'gordura',
  nome: 'Caixa de gordura',
  que: 'Limpeza',
  situacao: 'hora',
  proxima: '2027-02-05',
  hoje: '2027-01-21',
  empresa: true,
  quandoEncher: false,
  cada: 'A cada 90 dias',
  origem: 'Referência dos bombeiros do Rio',
  ciclo: '2026-11-07',
  episodio: x.proxima ?? '2027-02-05',
  ...x,
});
const atrasada = (x: Partial<ManutencaoNaHora> = {}): ManutencaoNaHora => servico({ situacao: 'atrasada', hoje: '2027-02-06', ...x });

function volta() {
  const avisos: VistoDaEmpresa[] = [];
  /** `quando` no relógio de Brasília: "2027-01-21 09:00". Devolve as mensagens que sairiam. */
  const passar = (quando: string, naHora: ManutencaoNaHora[], paradas: string[] = []): string[] => {
    const agora = Date.parse(`${quando.replace(' ', 'T')}:00-03:00`);
    const { situacoes } = situacoesDaManutencao({ naHora, vistos: structuredClone(avisos), paradas: new Set(paradas), agora, reabreDias: DIAS_PARA_REABRIR });
    // A mesma chave duas vezes derrubaria a gravação da volta inteira.
    expect(new Set(situacoes.map((s) => s.chave)).size).toBe(situacoes.length);
    const ditas: string[] = [];
    for (const s of situacoes) {
      const desta = avisos.filter((a) => a.chave === s.chave);
      const ultimo = [...desta].sort((a, b) => b.abertoEm.localeCompare(a.abertoEm))[0];
      const a = desta.find((x) => x.aberto) ?? (ultimo && agora - Date.parse(ultimo.abertoEm) < DIAS_PARA_REABRIR * 86_400_000 ? ultimo : undefined);
      const corpo = { titulo: s.titulo, detalhe: s.detalhe ?? null };
      if (a) {
        const dados = { ...(s.dados as object), marcoAnterior: a.dados.marco };
        Object.assign(a, corpo, { aberto: true, dados });
        if (mudouDeMarco(dados)) ditas.push(textoDoLembrete(s));
      } else {
        avisos.push({ tenantId: s.tenantId, unidadeId: s.unidadeId ?? null, tipo: s.tipo, chave: s.chave, aberto: true, abertoEm: new Date(agora).toISOString(), dados: s.dados as any, ...corpo });
        ditas.push(textoDoAviso(s));
      }
    }
    for (const a of avisos) if (a.aberto && !situacoes.some((s) => s.chave === a.chave)) a.aberto = false;
    return ditas;
  };
  return { avisos, passar, abertos: () => avisos.filter((a) => a.aberto) };
}
const titulos = (ditas: readonly string[]): string[] => ditas.map((d) => d.split('\n')[0]);

const HORA = '🔧 Loja Centro · chegou a hora da manutenção: Caixa de gordura (limpeza).';
const LEMBRETE = '🔔 Lembrete: Loja Centro · manutenção atrasada: Caixa de gordura (limpeza).';

describe('o aviso da manutenção: um por serviço em cada episódio', () => {
  it('avisa quando chega a hora, lembra uma vez quando atrasa, cala quando é feita e volta no prazo seguinte', () => {
    const v = volta();
    expect(v.passar('2027-01-21 09:00', [servico()])).toEqual([
      '🔧 Loja Centro · chegou a hora da manutenção: Caixa de gordura (limpeza).\n\nA data é sexta, 05/02. A empresa leva dias para marcar.\n\nPrazo: a cada 90 dias. Referência dos bombeiros do Rio.\n\nQuando for feito, abra em Tarefas › Manutenção › Agenda e toque em "Já foi feito".',
    ]);
    for (const quando of ['2027-01-21 09:01', '2027-01-25 10:00', '2027-02-05 20:59']) expect(v.passar(quando, [servico()])).toEqual([]);
    expect(titulos(v.passar('2027-02-06 09:00', [atrasada()]))).toEqual([LEMBRETE]);
    for (const quando of ['2027-02-06 09:01', '2027-03-20 12:00']) expect(v.passar(quando, [atrasada()])).toEqual([]);
    expect(v.avisos).toHaveLength(1);

    // "Já foi feito": sai da lista e fecha sem dizer nada.
    expect([v.passar('2027-03-21 10:00', []), v.abertos()]).toEqual([[], []]);
    expect(titulos(v.passar('2027-06-04 09:00', [servico({ proxima: '2027-06-19', hoje: '2027-06-04', ciclo: '2027-03-21' })]))).toEqual([HORA]);
    expect(v.avisos).toHaveLength(2);
  });

  it('mudar o prazo sem fazer não abre outro: o mesmo aviso segue, com a data nova, e a atrasada que ganhou prazo não avisa de novo', () => {
    const v = volta();
    v.passar('2027-01-21 09:00', [servico()]);
    // O prazo encurtou, e a data passou para trás de hoje: é o lembrete do mesmo aviso.
    expect(titulos(v.passar('2027-01-22 10:00', [atrasada({ proxima: '2027-01-20', hoje: '2027-01-22' })]))).toEqual([LEMBRETE]);
    // Voltou a esticar.
    expect(v.passar('2027-01-23 10:00', [servico({ proxima: '2027-02-05', hoje: '2027-01-23' })])).toEqual([]);
    expect(v.avisos.map((a) => [a.aberto, a.chave, a.dados.marco, a.dados.data, a.titulo])).toEqual([
      [true, 'manutencao:gordura:2027-02-05', 'atrasada', '2027-02-05', 'Loja Centro · chegou a hora da manutenção: Caixa de gordura (limpeza)'],
    ]);
  });

  it('feita por engano e desfeita em até 4 dias, o aviso volta calado, também com outra data; depois disso, só fala de novo quando atrasa', () => {
    for (const proxima of ['2027-02-05', '2027-02-10']) {
      const v = volta();
      v.passar('2027-01-21 09:00', [servico()]);
      v.passar('2027-01-22 10:00', []);
      expect([v.passar('2027-01-22 10:30', [servico({ proxima })]), v.abertos().map((a) => a.chave)]).toEqual([[], ['manutencao:gordura:2027-02-05']]);
    }
    const v = volta();
    v.passar('2027-01-21 09:00', [servico()]);
    v.passar('2027-01-22 10:00', []);
    expect([v.passar('2027-01-26 10:00', [servico()]), v.abertos()]).toEqual([[], []]);
    // Um aviso novo, porque o velho já não reabre: a mensagem é a de quem está atrasado.
    expect(titulos(v.passar('2027-02-06 10:00', [atrasada()]))).toEqual(['🔧 Loja Centro · manutenção atrasada: Caixa de gordura (limpeza).']);
  });

  it('o que enche segue pelo que a loja informou: a data que anda com a venda é o mesmo aviso', () => {
    const v = volta();
    const oleo = (proxima: string) => servico({ servicoId: 'oleo', nome: 'Óleo usado', que: 'Coleta', quandoEncher: true, cada: 'Quando encher', origem: 'Pela venda de fritura', proxima, ciclo: '', episodio: '2027-01-10-10-50-venda' });
    expect(titulos(v.passar('2027-01-21 09:00', [oleo('2027-02-02')]))).toEqual(['🔧 Loja Centro · chegou a hora da manutenção: Óleo usado (coleta).']);
    expect(v.passar('2027-01-22 09:00', [oleo('2027-02-01')])).toEqual([]);
    // Alguém disse de novo quanto tem, sem ter havido coleta: continua o mesmo.
    expect(v.passar('2027-01-23 09:00', [{ ...oleo('2027-02-04'), episodio: '2027-01-23-20-50-venda' }])).toEqual([]);
    expect(v.avisos.map((a) => [a.aberto, a.dados.data])).toEqual([[true, '2027-02-04']]);
  });
});

describe('o aviso da manutenção: quando sai', () => {
  it('das 9h às 21h da loja; fora disso o aviso aberto só troca o texto', () => {
    const v = volta();
    expect([v.passar('2027-01-21 08:59', [servico()]), v.avisos]).toEqual([[], []]);
    expect(v.passar('2027-01-21 09:00', [servico()])).toHaveLength(1);
    // Atrasou à meia-noite: o texto já é o de agora, e a mensagem espera a manhã.
    expect(v.passar('2027-02-06 00:01', [atrasada()])).toEqual([]);
    expect(v.avisos.map((a) => [a.titulo, a.dados.marco])).toEqual([['Loja Centro · manutenção atrasada: Caixa de gordura (limpeza)', 'hora']]);
    expect(titulos(v.passar('2027-02-06 09:00', [atrasada()]))).toEqual([LEMBRETE]);

    const tarde = volta();
    expect([tarde.passar('2027-01-21 21:00', [servico()]), tarde.passar('2027-01-21 23:59', [servico()])]).toEqual([[], []]);
    expect(tarde.passar('2027-01-22 20:59', [servico({ hoje: '2027-01-22' })])).toHaveLength(1);
  });

  it('a hora é a da loja: em Manaus, 9h são 10h em Brasília', () => {
    const v = volta();
    const manaus = servico({ fuso: 'America/Manaus' });
    expect(v.passar('2027-01-21 09:30', [manaus])).toEqual([]);
    expect(v.passar('2027-01-21 10:00', [manaus])).toHaveLength(1);
  });

  it('até 3 novos por dia em cada loja, a data mais antiga primeiro; o lembrete não conta', () => {
    const muitas = Array.from({ length: 7 }, (_, i) => atrasada({ servicoId: `s${i}`, nome: `Freezer ${i + 1}`, que: '', proxima: `2027-01-1${7 - i}`, hoje: '2027-01-21' }));
    const daNorte = atrasada({ servicoId: 'n1', nome: 'Forno', que: '', lojaId: NORTE, loja: 'Loja Norte', proxima: '2027-01-19', hoje: '2027-01-21' });
    const nomes = (ditas: readonly string[]): string[] => titulos(ditas).map((t) => /: (.+)\.$/.exec(t)![1]);
    const v = volta();
    expect(NOVOS_POR_DIA).toBe(3);
    expect(nomes(v.passar('2027-01-21 09:00', [...muitas, daNorte]))).toEqual(['Freezer 7', 'Freezer 6', 'Freezer 5', 'Forno']);
    expect(v.passar('2027-01-21 15:00', [...muitas, daNorte])).toEqual([]);
    // Anotar uma como feita não abre vaga no mesmo dia.
    expect(v.passar('2027-01-21 16:00', [...muitas.slice(0, 6), daNorte])).toEqual([]);
    // No dia seguinte, mais três, e a que ainda não estava atrasada lembra por fora do limite.
    const daHora = servico({ servicoId: 'h1', nome: 'Coifa', que: '', proxima: '2027-01-22', hoje: '2027-01-22' });
    expect(nomes(v.passar('2027-01-22 09:00', [...muitas.slice(0, 6), daNorte, daHora]))).toEqual(['Freezer 4', 'Freezer 3', 'Freezer 2']);
    expect(nomes(v.passar('2027-01-23 09:00', [...muitas.slice(0, 6), daNorte, { ...daHora, situacao: 'atrasada', hoje: '2027-01-23' }]))).toEqual(['Freezer 1', 'Coifa']);
    expect(v.abertos()).toHaveLength(8);
  });

  it('com o servidor da loja parado, nada novo e nenhum lembrete, sem fechar o que está aberto; quando ele volta, sai', () => {
    const v = volta();
    const forno = servico({ servicoId: 'forno', nome: 'Forno', que: '' });
    v.passar('2027-01-21 09:00', [servico()]);
    expect(v.passar('2027-02-06 10:00', [atrasada(), forno], [CENTRO])).toEqual([]);
    expect(v.abertos().map((a) => [a.dados.servicoId, a.dados.marco])).toEqual([['gordura', 'hora']]);
    // A outra loja não espera por ela.
    expect(v.passar('2027-02-06 10:01', [atrasada(), servico({ lojaId: NORTE, loja: 'Loja Norte', servicoId: 'n1' })], [CENTRO])).toHaveLength(1);
    expect(titulos(v.passar('2027-02-06 11:00', [atrasada(), forno, servico({ lojaId: NORTE, loja: 'Loja Norte', servicoId: 'n1' })])).sort()).toEqual([
      '🔔 Lembrete: Loja Centro · manutenção atrasada: Caixa de gordura (limpeza).',
      '🔧 Loja Centro · chegou a hora da manutenção: Forno.',
    ]);
  });

  it('só pergunta pelo servidor da loja que tem algo a dizer agora', () => {
    const em = (quando: string, naHora: ManutencaoNaHora[], vistos: VistoDaEmpresa[] = []) =>
      situacoesDaManutencao({ naHora, vistos, paradas: new Set(), agora: Date.parse(`${quando.replace(' ', 'T')}:00-03:00`), reabreDias: DIAS_PARA_REABRIR });
    const daNorte = servico({ lojaId: NORTE, loja: 'Loja Norte', servicoId: 'n1' });
    const { situacoes, comNovidade } = em('2027-01-21 09:00', [servico(), daNorte]);
    expect(comNovidade).toEqual([{ tenantId: EMPRESA, lojaId: CENTRO }, { tenantId: EMPRESA, lojaId: NORTE }]);
    const vistos = situacoes.map((s) => ({ tenantId: s.tenantId, unidadeId: s.unidadeId, tipo: s.tipo, chave: s.chave, titulo: s.titulo, detalhe: s.detalhe ?? null, aberto: true, abertoEm: '2027-01-21T12:00:00.000Z', dados: s.dados }) as VistoDaEmpresa);
    expect(em('2027-01-21 09:01', [servico(), daNorte], vistos).comNovidade).toEqual([]);
    expect(em('2027-02-06 09:00', [atrasada(), daNorte], vistos).comNovidade).toEqual([{ tenantId: EMPRESA, lojaId: CENTRO }]);
    expect(em('2027-01-21 23:00', [servico(), daNorte]).comNovidade).toEqual([]);
  });

  it('o aviso de outra empresa, ou de outra loja, não vale para esta', () => {
    const naHora = [servico()];
    const [s] = situacoesDaManutencao({ naHora, vistos: [], paradas: new Set(), agora: Date.parse('2027-01-21T12:00:00Z'), reabreDias: DIAS_PARA_REABRIR }).situacoes;
    const visto = { tenantId: EMPRESA, unidadeId: CENTRO, tipo: s.tipo, chave: s.chave, titulo: s.titulo, detalhe: null, aberto: true, abertoEm: '2027-01-21T12:00:00.000Z', dados: { ...(s.dados as object), marco: 'atrasada' } } as VistoDaEmpresa;
    const marcoCom = (x: Partial<VistoDaEmpresa>) =>
      (situacoesDaManutencao({ naHora, vistos: [{ ...visto, ...x }], paradas: new Set(), agora: Date.parse('2027-01-21T12:01:00Z'), reabreDias: DIAS_PARA_REABRIR }).situacoes[0].dados as any).marco;
    expect([marcoCom({}), marcoCom({ tenantId: '99999999-9999-4999-8999-999999999999' }), marcoCom({ unidadeId: NORTE })]).toEqual(['atrasada', 'hora', 'hora']);
  });
});

describe('o aviso da manutenção: o que ele é', () => {
  it('um tipo só, na área Manutenção, com o texto fixo em todas as fases', () => {
    expect([...TIPOS_DA_MANUTENCAO]).toEqual(['manutencao_na_hora']);
    expect([ehAvisoDaManutencao('manutencao_na_hora'), ehAvisoDaManutencao('consumo_fora_do_normal'), ehAvisoDaManutencao(null)]).toEqual([true, false, false]);
    expect(areaDoAviso('manutencao_na_hora')).toBe('Manutenção');
    for (const fase of ['abriu', 'escalou']) expect(deveEscrever('manutencao_na_hora', fase, GRUPOS_DE_AVISO_ESCRITO)).toBe(false);
  });

  it('fora das 24 horas do WhatsApp, o modelo aprovado leva a loja e o quê, também com o nome mais comprido', () => {
    const { situacoes } = situacoesDaManutencao({
      naHora: [servico(), servico({ servicoId: 'x', loja: 'L'.repeat(60), nome: 'N'.repeat(60), que: `Q${'q'.repeat(79)}` })],
      vistos: [],
      paradas: new Set(),
      agora: Date.parse('2027-01-21T12:00:00Z'),
      reabreDias: DIAS_PARA_REABRIR,
    });
    expect(parametrosDoAviso(situacoes[0].titulo, 'Rede de teste')).toEqual(['Loja Centro', 'chegou a hora da manutenção: Caixa de gordura (limpeza)']);
    for (const s of situacoes) for (const parte of parametrosDoAviso(s.titulo, 'Rede de teste')) expect(parte.length).toBeLessThanOrEqual(120);
    // A mensagem inteira, com folga no limite do WhatsApp.
    for (const s of situacoes) expect(textoDoLembrete(s).length).toBeLessThan(1_000);
  });

  it('não diz "resolvido": a data também muda sem o serviço ter sido feito', () => {
    const [s] = situacoesDaManutencao({ naHora: [servico()], vistos: [], paradas: new Set(), agora: Date.parse('2027-01-21T12:00:00Z'), reabreDias: DIAS_PARA_REABRIR }).situacoes;
    expect(s.dados).toEqual({ marco: 'hora', servicoId: 'gordura', ciclo: '2026-11-07', data: '2027-02-05', semResolvido: true });
    expect(JSON.stringify(TEXTOS_DO_AVISO_DA_MANUTENCAO)).not.toMatch(/resolvid/i);
  });
});
