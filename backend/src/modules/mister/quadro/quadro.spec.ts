import { AREAS } from '../mister-areas';
import { AgendaLeituraService } from '../../agenda-obrigacoes/agenda-leitura.service';
import { DiasEspeciaisService } from '../../cardapio/dias-especiais.service';
import { ComprasService } from '../../compras/compras.service';
import { DiferencasService } from '../../compras-prontas/entregas/diferencas.service';
import { PedidosProntosService } from '../../compras-prontas/pedidos-prontos.service';
import { ConciliacaoService } from '../../conciliacao/conciliacao.service';
import { ConciliacaoTaxasService } from '../../conciliacao/conciliacao-taxas.service';
import { ContasLeituraService } from '../../contas-a-pagar/contas-leitura.service';
import { CozinhaLeituraService } from '../../cozinha/cozinha-leitura.service';
import { PedidosLeituraService } from '../../dados-da-loja/pedidos-leitura.service';
import { PausaDoCanalService } from '../../delivery/pausa-do-canal.service';
import { DeliveryService } from '../../delivery/delivery.service';
import { EscalaRegrasDaLojaService } from '../../escala/escala-regras-da-loja.service';
import { EscalaService } from '../../escala/escala.service';
import { EstoqueService } from '../../estoque/estoque.service';
import { FinanceiroService } from '../../financeiro/financeiro.service';
import { FiscalConferenciaService } from '../../fiscal-conferencia/fiscal-conferencia.service';
import { CasosLeituraService } from '../../fiscalizacao/casos-leitura.service';
import { GovernoMisterService } from '../../governo/governo-mister.service';
import { LicencaService } from '../../licenca/licenca.service';
import { ManutencaoLeituraService } from '../../manutencao/manutencao-leitura.service';
import { NotasCompraService } from '../../notas-compra/notas-compra.service';
import { PedidoManutencaoService } from '../../pedido-manutencao/pedido-manutencao.service';
import { PrazosPessoasService } from '../../prazos-pessoas/prazos-pessoas.service';
import { RelatoriosService } from '../../relatorios/relatorios.service';
import { SaudeTrabalhoService } from '../../saude-trabalho/saude-trabalho.service';
import { CobrancasService } from '../../regras-do-salao/cobrancas.service';
import { PlacasService } from '../../regras-do-salao/placas.service';
import { VencimentosService } from '../../vencimentos/vencimentos.service';
import { leitoresDe, SO_DO_PRESIDENTE } from './leitores';
import { quadroNaConversa } from './quadro-ferramenta';
import {
  aMaisPerto, comPrazo, juntar, lerArea, NADA_A_MOSTRAR, NAO_LI, NAO_LIGADA, PRAZO_DA_AREA_MS, SEM_ACESSO, UMA_PARTE_FALTOU, type ContextoDoQuadro, type Fonte, type LeitorDaArea,
} from './quadro.comum';
import { comOQueEspera, deCadaVez, type AreaDoQuadro } from './quadro.service';

// O QUADRO DAS ÁREAS, sem banco: as regras que não podem falhar (o que não foi lido nunca é "em dia") e a frase de cada área a partir do que
// o serviço da tela dela responde. A prova de que o número é o da tela, com o banco de verdade, está em `quadro-pg.spec.ts`.

const HOJE = '2027-03-10'; // quarta-feira
const LOJA = { id: '11111111-1111-4111-8111-111111111111', nome: 'Loja Centro' };
const OUTRA = { id: '22222222-2222-4222-8222-222222222222', nome: 'Loja Norte' };

type Dubles = [unknown, Record<string, unknown>][];
function contexto(o: { dubles?: Dubles; banco?: unknown[][]; mais?: Partial<ContextoDoQuadro> } = {}): ContextoDoQuadro {
  const dubles = new Map<unknown, unknown>(o.dubles ?? []);
  const respostas = [...(o.banco ?? [])];
  return {
    db: { execute: async () => ({ rows: respostas.shift() ?? [] }) } as never,
    user: { tenantId: 't', colaboradorId: 'c', categoria: 'presidente', unidadeId: null } as never,
    tenantId: 't', presidente: true, unidade: LOJA.id, lojas: [LOJA], agora: new Date(`${HOJE}T15:00:00Z`), hoje: HOJE, verValores: true,
    achar: ((classe: unknown) => {
      const d = dubles.get(classe);
      if (!d) throw new Error(`sem dublê: ${(classe as { name?: string })?.name}`);
      return d;
    }) as never,
    ...o.mais,
  };
}
const leitor = (area: string): LeitorDaArea => leitoresDe('presidente').find((l) => l.area === area)!;
const ler = (area: string, c: ContextoDoQuadro, pode: (chave: string) => boolean = () => true, falhou: (e: unknown) => void = () => undefined) => lerArea(leitor(area), c, pode, falhou);

const CHAVES = [
  'AGENDA_OBRIGACOES', 'CONTAS_CONFERIDAS', 'CONCILIACAO', 'CERTIDOES_E_CAIXAS', 'FISCAL_CONFERENCIA', 'NOTAS_SEFAZ', 'FISCALIZACAO', 'SEGURANCA_DOS_ALIMENTOS',
  'PRAZOS_DAS_PESSOAS', 'SAUDE_E_SEGURANCA', 'COMPRAS_PRONTAS', 'AVALIACOES_COM_RESPOSTA', 'MISTER_MARKETING', 'REGRAS_DO_SALAO', 'EDGE_MODE',
] as const;
const antes: Record<string, string | undefined> = {};
beforeAll(() => CHAVES.forEach((k) => (antes[k] = process.env[k])));
beforeEach(() => CHAVES.forEach((k) => delete process.env[k]));
afterAll(() => CHAVES.forEach((k) => (antes[k] === undefined ? delete process.env[k] : (process.env[k] = antes[k]))));
const ligar = (...k: (typeof CHAVES)[number][]) => k.forEach((x) => (process.env[x] = '1'));

describe('as quatro respostas não se misturam', () => {
  const VAZIO = { texto: 'Nada cadastrado', completar: { rotulo: 'Cadastrar', href: '/x' } };
  const L = (fontes: Fonte[]): LeitorDaArea => ({ area: 'Estoque', href: '/x', fontes, vazio: VAZIO });
  const c = contexto();
  const le = (fontes: Fonte[], falhou: (e: unknown) => void = () => undefined) => lerArea(L(fontes), c, () => true, falhou);

  it('alguma fonte pede: a área pede, e a primeira frase é a da linha', async () => {
    const r = await le([{ ler: async () => ({ pede: ['3 coisas'], fatos: ['10 ao todo'] }) }, { ler: async () => ({ fatos: ['outra'] }) }]);
    expect([r.situacao, r.numero, r.leu, r.incompleta]).toEqual(['pede', '3 coisas', ['3 coisas', '10 ao todo', 'outra'], false]);
  });

  it('todas responderam e nada pede: em dia, com o número', async () => {
    const r = await le([{ ler: async () => ({ fatos: ['10 ao todo'] }) }]);
    expect([r.situacao, r.numero, r.falta]).toEqual(['ok', '10 ao todo', null]);
  });

  it('uma fonte falhou e as outras não acharam nada: não li, nunca em dia', async () => {
    const erros: unknown[] = [];
    const r = await le([{ ler: async () => ({ fatos: ['10 ao todo'] }) }, { ler: async () => Promise.reject(new Error('banco fora')) }], (e) => erros.push(e));
    expect([r.situacao, r.numero, r.incompleta, r.leu]).toEqual(['nao_li', NAO_LI, true, ['10 ao todo', UMA_PARTE_FALTOU]]);
    expect(erros).toHaveLength(1);
  });

  it('uma fonte falhou e outra pede: pede pelo que foi lido, e avisa que faltou uma parte', async () => {
    const r = await le([{ ler: async () => Promise.reject(new Error('banco fora')) }, { ler: async () => ({ pede: ['1 coisa'] }) }]);
    expect([r.situacao, r.numero, r.incompleta, r.leu.at(-1)]).toEqual(['pede', '1 coisa', true, UMA_PARTE_FALTOU]);
  });

  it('falta a loja dizer algo: sem dado, mesmo com outra fonte respondendo', async () => {
    const r = await le([{ ler: async () => ({ fatos: ['10 ao todo'] }) }, { ler: async () => ({ falta: VAZIO }) }]);
    expect([r.situacao, r.numero, r.falta]).toEqual(['sem', 'Nada cadastrado', VAZIO]);
  });

  it('nenhuma fonte disse nada: sem dado, com a frase do leitor', async () => {
    expect(await le([{ ler: async () => ({}) }])).toMatchObject({ situacao: 'sem', falta: VAZIO });
  });

  it('a fonte que não volta fica para trás, e a área responde dentro do prazo dela', async () => {
    jest.useFakeTimers();
    try {
      const p = le([{ ler: () => new Promise<never>(() => undefined) }, { ler: async () => ({ pede: ['1 coisa'] }) }]);
      await jest.advanceTimersByTimeAsync(PRAZO_DA_AREA_MS);
      await expect(p).resolves.toMatchObject({ situacao: 'pede', incompleta: true });
    } finally {
      jest.useRealTimers();
    }
  });

  it('`comPrazo` devolve o que chegou a tempo e não deixa recusa solta depois', async () => {
    await expect(comPrazo(1000, async () => 7)).resolves.toBe(7);
    let recusar!: (e: Error) => void;
    await expect(comPrazo(5, () => new Promise((_, r) => (recusar = r)))).rejects.toThrow('prazo');
    recusar(new Error('tarde demais'));
  });

  it('sem a permissão e com a peça desligada, cada uma diz o motivo e nenhuma mostra botão', async () => {
    const gerente = contexto({ mais: { presidente: false } });
    const sem = await lerArea(L([{ chave: 'estoque', ler: async () => ({ fatos: ['x'] }) }]), gerente, () => false, () => undefined);
    expect([sem.situacao, sem.falta, sem.href]).toEqual(['sem', { texto: SEM_ACESSO, completar: null }, null]);
    const desligada = await le([{ ligada: () => false, ler: async () => ({ fatos: ['x'] }) }]);
    expect([desligada.situacao, desligada.falta, desligada.href]).toEqual(['sem', { texto: NAO_LIGADA, completar: null }, null]);
    // Que a peça está desligada, só o presidente lê.
    const doGerente = await lerArea(L([{ ligada: () => false, ler: async () => ({ fatos: ['x'] }) }]), gerente, () => true, () => undefined);
    expect([doGerente.situacao, doGerente.falta, doGerente.href]).toEqual(['sem', { texto: NADA_A_MOSTRAR, completar: null }, null]);
  });

  it('a fonte só do presidente não é lida para o gerente, com qualquer permissão', async () => {
    const lida = jest.fn(async () => ({ pede: ['segredo'] }));
    const r = await lerArea(L([{ soPresidente: true, ler: lida }, { ler: async () => ({ fatos: ['da loja'] }) }]), contexto({ mais: { presidente: false } }), () => true, () => undefined);
    expect([r.leu, lida.mock.calls.length]).toEqual([['da loja'], 0]);
  });

  it('a data mais perto é a de hoje em diante; a que só vem por extenso fica por último', () => {
    const d = (dia: string | null, texto: string) => ({ dia, texto });
    expect(aMaisPerto([d('2027-03-01', 'passou'), d('2027-03-20', 'depois'), d(HOJE, 'hoje'), d(null, 'por extenso')], HOJE)?.texto).toBe('hoje');
    expect(aMaisPerto([d('2027-03-01', 'passou'), d(null, 'por extenso')], HOJE)?.texto).toBe('por extenso');
    expect(aMaisPerto([d('2027-03-01', 'passou')], HOJE)).toBeNull();
    expect(juntar(L([]), [{ fatos: ['a'], datas: [d('2027-03-11', 'amanhã')] }], 1, HOJE)).toMatchObject({ situacao: 'nao_li', proxima: { texto: 'amanhã' } });
  });
});

describe('as áreas de cada um', () => {
  it('o presidente tem as 17, na ordem da lista; o gerente, as 11 que não são só do presidente', () => {
    expect(leitoresDe('presidente').map((l) => l.area)).toEqual([...AREAS]);
    const doGerente = leitoresDe('gerente').map((l) => l.area);
    expect(doGerente).toHaveLength(11);
    expect(doGerente.filter((a) => SO_DO_PRESIDENTE.includes(a))).toEqual([]);
  });

  it('nas áreas do gerente, tudo o que ele lê pede a permissão da tela ou é aberto ao gerente pelo próprio serviço', () => {
    const semChave = leitoresDe('gerente').flatMap((l) => l.fontes.filter((f) => !f.chave && !f.soPresidente).map(() => l.area));
    // Vencimentos, Fiscalização e Dados e câmeras são do nível, sem permissão à parte: o serviço corta o que não é dele.
    expect(semChave).toEqual(['Licenças e vistorias', 'Licenças e vistorias', 'Tecnologia e dados']);
  });

  it('o cartão que espera a pessoa faz a área pedir, também quando ela estava em dia, sem dado ou não foi lida', () => {
    const cartao = { id: 'aviso:1', titulo: 'Responder', ate: null };
    const base = { area: 'Estoque' as const, numero: 'x', proxima: null, falta: null, href: null, leu: [], incompleta: false };
    for (const situacao of ['ok', 'sem', 'nao_li'] as const)
      expect(comOQueEspera({ ...base, situacao }, [cartao])).toMatchObject({ situacao: 'pede', numero: '1 resposta sua esperada', esperando: [cartao] });
    expect(comOQueEspera({ ...base, situacao: 'pede', numero: '3 vencidas' }, [cartao]).numero).toBe('3 vencidas');
    expect(comOQueEspera({ ...base, situacao: 'ok' }, [])).toMatchObject({ situacao: 'ok', esperando: [] });
  });

  it('no máximo três áreas ao mesmo tempo, e a resposta na ordem do pedido', async () => {
    let juntas = 0;
    let maior = 0;
    const r = await deCadaVez(3, [1, 2, 3, 4, 5, 6, 7], async (n) => {
      maior = Math.max(maior, ++juntas);
      await new Promise((ok) => setImmediate(ok));
      juntas--;
      return n * 10;
    });
    expect([r, maior]).toEqual([[10, 20, 30, 40, 50, 60, 70], 3]);
  });
});

describe('a frase de cada área', () => {
  it('Estoque', async () => {
    const c = (itens: unknown[], lotes: unknown[]) => contexto({ dubles: [[EstoqueService, { listItens: async () => itens, validades: async () => lotes }]] });
    expect(await ler('Estoque', c([{ nome: 'Pão', abaixoMinimo: true }, { nome: 'Queijo' }], [{ status: 'ok', diasParaVencer: 2, validade: '2027-03-12', itemNome: 'Molho' }]))).toMatchObject({
      situacao: 'pede', numero: 'Pão: abaixo do mínimo', proxima: { texto: 'sex, 12/03 · validade de Molho' },
    });
    expect(await ler('Estoque', c([{ nome: 'Pão' }], []))).toMatchObject({ situacao: 'ok', numero: 'Nada abaixo do mínimo, em 1 produto', proxima: null });
    expect(await ler('Estoque', c([], []))).toMatchObject({ situacao: 'sem', falta: { completar: { href: '/operacao?aba=produtos' } } });
  });

  it('Compras', async () => {
    ligar('COMPRAS_PRONTAS');
    const c = (listas: unknown[], prontos: unknown[] = [], diferencas: unknown[] = []) =>
      contexto({
        dubles: [
          [ComprasService, { periodoDaLista: async () => ({}), listListas: async () => listas }],
          [PedidosProntosService, { listar: async () => ({ pedidos: prontos }) }],
          [DiferencasService, { listar: async () => ({ itens: diferencas }) }],
        ],
      });
    const pedido = (dataRecebimento: string | null, status = 'enviada') => ({ status, dataRecebimento, fornecedorNome: 'Bebidas Sul' });
    expect(await ler('Compras', c([pedido('2027-03-09'), pedido('2027-03-12'), pedido(null, 'recebida')], [], [{ situacao: 'cobrar' }]))).toMatchObject({
      situacao: 'pede', numero: '1 pedido passou da data prevista', leu: ['1 pedido passou da data prevista', '1 diferença a cobrar do fornecedor', '2 pedidos abertos'],
      proxima: { dia: '2027-03-12', texto: 'sex, 12/03 · entrega de Bebidas Sul' },
    });
    expect(await ler('Compras', c([pedido('2027-03-12')], [{ fornecedor: { nome: 'Hortifruti' }, limite: { dia: '2027-03-11' } }]))).toMatchObject({
      numero: 'Pedido pronto para mandar: Hortifruti', proxima: { texto: 'qui, 11/03 · último dia do pedido de Hortifruti' },
    });
    expect((await ler('Compras', c([]))).situacao).toBe('sem');
  });

  it('Financeiro, com e sem a conferência: as mesmas palavras, e o valor só de quem vê valores', async () => {
    const abertas = [
      { vencimento: '2027-03-08', descricao: 'Luz', valor: '100.00' }, { vencimento: '2027-03-11', descricao: 'Água', saldo: '80.10' }, { vencimento: '2027-03-15', descricao: 'Aluguel', valor: '3000.00' },
    ];
    const dubles: Dubles = [[FinanceiroService, { listar: async () => abertas }]];
    expect(await ler('Financeiro', contexto({ dubles }))).toMatchObject({ situacao: 'pede', leu: ['1 conta vencida', '1 conta vence até amanhã', 'R$ 3.180,10 a pagar até qua, 17/03'] });
    const semValor = await ler('Financeiro', contexto({ dubles, mais: { verValores: false } }));
    expect(semValor.leu).toEqual(['1 conta vencida', '1 conta vence até amanhã', '3 contas a pagar até qua, 17/03']);
    expect(JSON.stringify(semValor)).not.toContain('R$');

    ligar('CONTAS_CONFERIDAS');
    const contas = (n: Record<string, number>, primeiro: unknown[]) =>
      contexto({
        dubles: [[ContasLeituraService, {
          listar: async () => ({ ligada: true, filtros: Object.entries(n).map(([situacao, q]) => ({ situacao, n: q })) }), primeiro: async () => ({ contas: primeiro, total: primeiro.length }),
        }]],
      });
    expect(await ler('Financeiro', contas({ segurada: 1, vencida: 2 }, [{ nome: 'Boleto', vencimento: '2027-03-14', valorCentavos: 5000 }]))).toMatchObject({
      numero: '1 conta segurada por suspeita', leu: ['1 conta segurada por suspeita', '2 contas vencidas', 'R$ 50,00 a pagar até qua, 17/03'], proxima: { texto: 'dom, 14/03 · Boleto' },
    });
    expect((await ler('Financeiro', contas({ todas: 0 }, []))).situacao).toBe('sem');
  });

  it('Vendas e cardápio', async () => {
    const c = (ontem: number, mes: number, caixas: number, feriados: unknown[] = []) =>
      contexto({
        banco: [[{ n: caixas }]],
        dubles: [
          [RelatoriosService, { vendasOficiais: async (_t: string, de: string, ate: string) => ({ resumo: { vendas: de === ate ? ontem : mes } }) }],
          [DiasEspeciaisService, { semResposta: async () => ({ itens: feriados }), listar: async (_t: string, loja: string | null) => ({ itens: loja ? [{ data: '2027-04-02', nome: 'Sexta-feira Santa' }] : [] }) }],
        ],
      });
    expect(await ler('Vendas e cardápio', c(84, 900, 0))).toMatchObject({ situacao: 'ok', numero: '84 pedidos ontem', proxima: { texto: 'sex, 02/04 · Sexta-feira Santa' } });
    expect(await ler('Vendas e cardápio', c(0, 900, 1, [{ data: '2027-03-12', nome: 'Aniversário da cidade' }]))).toMatchObject({
      situacao: 'pede', numero: '1 caixa aberto há mais de 24 horas', leu: ['1 caixa aberto há mais de 24 horas', 'Falta dizer como a loja fica: Aniversário da cidade', 'Nenhum pedido ontem'],
    });
    expect(await ler('Vendas e cardápio', c(0, 0, 0))).toMatchObject({ situacao: 'sem', falta: { completar: { href: '/pdv' } } });
  });

  it('Delivery e aplicativos: o canal que não respondeu não vira "sem pausa"', async () => {
    const canal = (nome: string, mais: Record<string, unknown> = {}) => ({ nome, disponivel: true, pausa: null, naoLido: false, ...mais });
    const c = (canais: unknown[], pedidos: unknown[] = []) =>
      contexto({ banco: [[], [{ parametro: 30 }]], dubles: [[PausaDoCanalService, { estado: async () => ({ canais }) }], [DeliveryService, { listar: async () => pedidos }]] });
    expect(await ler('Delivery e aplicativos', c([canal('iFood', { pausa: { ate: `${HOJE}T18:30:00Z` } }), canal('99')]))).toMatchObject({
      situacao: 'ok', leu: ['99: sem pausa', 'iFood: pausado até 15:30'], proxima: { texto: '15:30 · fim da pausa do iFood' },
    });
    const parado = { status: 'confirmado', tipo: 'entrega', criadoEm: `${HOJE}T14:00:00Z`, confirmadoEm: `${HOJE}T14:01:00Z` };
    expect(await ler('Delivery e aplicativos', c([canal('99')], [parado, { ...parado, confirmadoEm: `${HOJE}T14:50:00Z` }]))).toMatchObject({ situacao: 'pede', numero: '1 pedido parado há mais de 30 minutos' });
    expect((await ler('Delivery e aplicativos', c([canal('iFood', { naoLido: true })]))).situacao).toBe('nao_li');
    expect((await ler('Delivery e aplicativos', c([canal('iFood', { disponivel: false })]))).situacao).toBe('sem');
  });

  it('Pessoas: só contagens, sem o nome de ninguém', async () => {
    ligar('PRAZOS_DAS_PESSOAS', 'SAUDE_E_SEGURANCA');
    const turnos = [{ data: HOJE, colaboradorId: 'p1' }, { data: HOJE, colaboradorId: 'p2' }, { data: '2027-03-12', colaboradorId: null }, { data: '2027-03-20', colaboradorId: null }];
    const c = contexto({
      dubles: [
        [EscalaService, { periodo: async () => turnos }],
        [EscalaRegrasDaLojaService, { conferir: async () => ({ lei: [{ colaboradorId: 'p1', nome: 'Fulana', violacoes: [{ regra: 'horas_semana' }, { regra: 'intervalo' }] }, { colaboradorId: 'p2', violacoes: [{ regra: 'intervalo' }] }] }) }],
        [PrazosPessoasService, { lista: async () => ({ contagem: { passou: 1 }, linhas: [{ nome: 'Fulana', seguro: { dia: '2027-03-11' }, data: { dia: '2027-03-30' } }] }) }],
        [SaudeTrabalhoService, { lista: async () => ({ pede: [{ texto: 'O exame de Fulana venceu' }] }) }],
      ],
    });
    const r = await ler('Pessoas', c);
    expect(r).toMatchObject({
      situacao: 'pede', numero: '1 turno sem gente nos próximos 7 dias', proxima: { texto: 'qui, 11/03 · próximo prazo da equipe' },
      leu: ['1 turno sem gente nos próximos 7 dias', '1 pessoa acima do limite de horas da semana', '1 prazo da equipe passou do dia seguro', '1 item pede você em Saúde e segurança', '2 pessoas na escala de hoje'],
    });
    expect(JSON.stringify(r)).not.toMatch(/Fulana|exame/);
  });

  it('Contabilidade', async () => {
    expect(await ler('Contabilidade', contexto())).toMatchObject({ situacao: 'sem', falta: { texto: NAO_LIGADA, completar: null } });
    ligar('AGENDA_OBRIGACOES');
    // Ninguém abriu a agenda ainda: o quadro não a começa, só aponta a tela (o serviço dela nem é chamado).
    expect(await ler('Contabilidade', contexto({ banco: [[]] }))).toMatchObject({
      situacao: 'sem', numero: 'A agenda de impostos ainda não foi aberta', falta: { completar: { rotulo: 'Abrir a agenda' } },
    });
    const c = (n: Record<string, number>, itens: unknown[], faltam: unknown[] = [], doMes = itens.length) =>
      contexto({
        banco: [[{ sim: 1 }]],
        dubles: [[AgendaLeituraService, {
          listar: async (_u: unknown, _l: unknown, q: { periodo?: string }) => ({
            ligada: true, hoje: HOJE, faltam, filtros: Object.entries(n).map(([situacao, q2]) => ({ situacao, n: q2 })), itens, total: q.periodo === '2027-03' ? doMes : itens.length,
          }),
        }]],
      });
    const das = { nome: 'DAS de fevereiro', situacao: 'vencelogo', vence: '2027-03-22' };
    expect(await ler('Contabilidade', c({ todas: 3, semguia: 1 }, [das], [], 2))).toMatchObject({
      situacao: 'pede', numero: '1 guia do contador que não chegou', leu: ['1 guia do contador que não chegou', '2 obrigações neste mês'], proxima: { texto: 'seg, 22/03 · DAS de fevereiro' },
    });
    expect(await ler('Contabilidade', c({ todas: 3 }, [das]))).toMatchObject({ situacao: 'ok', numero: '1 obrigação neste mês' });
    expect(await ler('Contabilidade', c({ todas: 0 }, [], [{ oQue: 'regime', texto: 'x' }]))).toMatchObject({ situacao: 'sem', falta: { completar: { href: '/fiscal-config' } } });
  });

  it('Fiscal: a loja que não emite, o certificado e o que trava', async () => {
    expect(await ler('Fiscal', contexto({ banco: [[]] }))).toMatchObject({ situacao: 'sem', falta: { texto: 'A loja não emite nota fiscal pelo Regem' } });
    expect(await ler('Fiscal', contexto({ banco: [[{ ativo: true, certAte: null }]] }))).toMatchObject({ situacao: 'sem', falta: { completar: { rotulo: 'Mandar o certificado' } } });
    const certAte = '2027-03-30T18:00:00Z';
    expect(await ler('Fiscal', contexto({ banco: [[{ ativo: true, certAte }], [{ mes: 41, paradas: 0 }]] }))).toMatchObject({
      situacao: 'pede', numero: 'O certificado da nota vence em 20 dias', proxima: { texto: 'ter, 30/03 · vence o certificado da nota' },
    });
    expect(await ler('Fiscal', contexto({ banco: [[{ ativo: true, certAte: '2028-01-10T12:00:00Z' }], [{ mes: 41, paradas: 0 }]] }))).toMatchObject({
      situacao: 'ok', numero: '41 notas autorizadas neste mês', proxima: { texto: 'seg, 10/01/2028 · vence o certificado da nota' },
    });
    ligar('FISCAL_CONFERENCIA', 'NOTAS_SEFAZ');
    const tudo = contexto({
      banco: [[{ ativo: true, certAte: '2028-01-10T12:00:00Z' }], [{ mes: 41, paradas: 1 }]],
      dubles: [
        [FiscalConferenciaService, { lista: async () => ({ situacoes: [{ chave: 'trava', total: 6 }] }) }],
        [NotasCompraService, { listar: async () => ({ contagens: { prazo_chegando: 1 }, itens: [{ ultimoDiaSeguro: '2027-03-18', emitenteNome: 'Atacado Sul' }] }) }],
      ],
    });
    expect(await ler('Fiscal', tudo)).toMatchObject({
      numero: '1 nota sem resposta da SEFAZ', proxima: { texto: 'qui, 18/03 · responder à nota de Atacado Sul' },
      leu: ['1 nota sem resposta da SEFAZ', '6 produtos travam a nota', '1 nota de compra espera a sua resposta, com o prazo chegando', '41 notas autorizadas neste mês'],
    });
  });

  it('Jurídico: "nada achado" no Diário só vale com a leitura completa', async () => {
    ligar('CERTIDOES_E_CAIXAS');
    const c = (contagens: Record<string, number>, leitura: string, diario: Record<string, number> = {}) =>
      contexto({
        dubles: [
          [GovernoMisterService, {
            caixas: { listar: async () => ({ contagens: { todos: 4, chegou: 0, pede: 0, falta_procuracao: 0, em_dia: 0, ...contagens }, itens: [{ nome: 'Caixa da Justiça', diaSeguro: '2027-03-19' }] }) },
            diario: { listar: async () => ({ contagens: { a_confirmar: 0, da_empresa: 0, ...diario }, leitura: { situacao: leitura } }) },
          }],
        ],
      });
    expect(await ler('Jurídico', c({ em_dia: 4 }, 'completa'))).toMatchObject({
      situacao: 'ok', leu: ['4 caixas olhadas no prazo', 'Nenhuma publicação da empresa nos últimos 30 dias'], proxima: { texto: 'sex, 19/03 · olhar de novo: Caixa da Justiça' },
    });
    expect(await ler('Jurídico', c({ em_dia: 3, pede: 1 }, 'completa'))).toMatchObject({ situacao: 'pede', numero: '1 caixa do governo pede que você olhe' });
    expect((await ler('Jurídico', c({ em_dia: 4 }, 'nao_li'))).situacao).toBe('nao_li');
    expect((await ler('Jurídico', c({ em_dia: 4 }, 'nunca_li'))).situacao).toBe('nao_li');
    expect(await ler('Jurídico', c({ em_dia: 4 }, 'sem_nomes'))).toMatchObject({ situacao: 'sem', falta: { completar: { href: '/vencimentos?parte=diario' } } });
    expect(await ler('Jurídico', c({ em_dia: 4 }, 'nao_li', { a_confirmar: 2 }))).toMatchObject({ situacao: 'pede', numero: '2 publicações esperam você dizer se é da empresa' });
  });

  it('Licenças e vistorias: o papel de exemplo que ainda falta não conta como papel', async () => {
    ligar('FISCALIZACAO');
    const papeis = (contagens: Record<string, number>, itens: unknown[] = []): Dubles => [
      [VencimentosService, { listar: async () => ({ contagens: { todos: 0, vencido: 0, passou: 0, faltando: 0, em_dia: 0, ...contagens }, itens }) }],
      [CasosLeituraService, { listar: async (u: { categoria: string }) => (u.categoria === 'presidente' ? { papel: 'presidente', pede: [{ titulo: 'Vigilância' }], proximos: [{ quando: '16/03', texto: 'Vigilância Sanitária' }] } : { papel: 'gerente', pontos: [{ feito: false }, { feito: true }] }) }],
    ];
    expect(await ler('Licenças e vistorias', contexto({ dubles: papeis({ todos: 5, vencido: 1, em_dia: 2, faltando: 2 }, [{ nome: 'Alvará', venceEm: '2027-05-01' }, { nome: 'Extintor', venceEm: '2027-04-01', encerrado: {} }]) }))).toMatchObject({
      situacao: 'pede', leu: ['1 papel vencido', '1 papel do fiscal está com o prazo correndo', '2 papéis em dia', '2 papéis ainda faltam guardar'], proxima: { texto: 'sáb, 01/05 · Alvará' },
    });
    const gerente = contexto({ dubles: papeis({ todos: 1, em_dia: 1 }), mais: { presidente: false, user: { categoria: 'gerente' } as never } });
    expect((await ler('Licenças e vistorias', gerente)).numero).toBe('1 ponto que o fiscal pediu por arrumar');
    delete process.env.FISCALIZACAO;
    expect((await ler('Licenças e vistorias', contexto({ dubles: papeis({ todos: 3, faltando: 3 }) }))).situacao).toBe('sem');
  });

  it('Segurança dos alimentos: soma as lojas, e o caso do cliente é só contagem', async () => {
    const aba = (n: Record<string, number>) => ({ ligada: true, situacoes: [{ id: 'todos', quantos: Object.values(n).reduce((a, b) => a + b, 0) }, ...Object.entries(n).map(([id, quantos]) => ({ id, quantos }))] });
    const c = (porLoja: unknown[], casos = 0) => {
      const fila = [...porLoja];
      return contexto({
        banco: [[{ n: casos }]], mais: { unidade: null, lojas: [LOJA, OUTRA] },
        dubles: [[CozinhaLeituraService, { aba: async () => fila.shift() }], [EstoqueService, { validades: async () => [{ diasParaVencer: -1, validade: '2027-03-09', itemNome: 'Velho' }, { diasParaVencer: 1, validade: '2027-03-11', itemNome: 'Frango' }] }]],
      });
    };
    expect(await ler('Segurança dos alimentos', c([aba({ ok: 3, fora: 1 }), aba({ ok: 2, faltou: 1, agora: 1 })], 1))).toMatchObject({
      situacao: 'pede', proxima: { texto: 'qui, 11/03 · vence Frango' },
      leu: ['1 equipamento fora da faixa de temperatura', '2 medidas da cozinha por fazer', '1 caso aberto de cliente que passou mal', '5 equipamentos medidos e na faixa'],
    });
    expect((await ler('Segurança dos alimentos', c([{ ligada: false, situacoes: [{ id: 'todos', quantos: 0 }] }, { ligada: false, situacoes: [] }]))).situacao).toBe('sem');
  });

  it('Manutenção', async () => {
    const c = (servicos: unknown[], aparelhos: unknown[], parados: unknown[] = []) =>
      contexto({
        dubles: [
          [PedidoManutencaoService, { listar: async () => [{ status: 'aberto' }, { status: 'concluido' }] }],
          [ManutencaoLeituraService, { agenda: async () => ({ servicos }), aparelhos: async () => ({ aparelhos, parados }) }],
        ],
      });
    expect(await ler('Manutenção', c([{ situacao: 'atrasada', nome: 'Coifa', proxima: 'Dia 1º' }, { situacao: 'dia', nome: 'Gás', proxima: 'Dia 2 de abril' }], [{}], [{ titulo: 'Fritadeira está sem funcionar' }]))).toMatchObject({
      situacao: 'pede', numero: '1 manutenção atrasada', leu: ['1 manutenção atrasada', 'Fritadeira está sem funcionar', '1 pedido de conserto aberto', '1 aparelho cadastrado'], proxima: { texto: 'Dia 2 de abril · Gás' },
    });
    expect(await ler('Manutenção', c([], []))).toMatchObject({ situacao: 'sem', falta: { completar: { href: '/manutencao?parte=aparelhos' } } });
  });

  it('Custos e taxas: sem nenhuma taxa combinada, falta a loja dizer', async () => {
    ligar('CONCILIACAO');
    const mes = (n: Record<string, number>, itens: unknown[] = []) => ({ nome: 'fevereiro', itens, resumo: { contagem: Object.entries(n).map(([situacao, q]) => ({ situacao, n: q })) } });
    const c = (agora: unknown, passado: unknown, pedem: number) =>
      contexto({
        dubles: [
          [ConciliacaoTaxasService, { doMes: async (_u: unknown, _l: unknown, q: { mes?: string }) => (q.mes === '2027-02' ? passado : agora) }],
          [ConciliacaoService, { mes: async () => ({ pedeVoce: { total: pedem } }) }],
        ],
      });
    const itens = [{ chave: 'a', nome: 'Débito', baseCentavos: 10, cobrado: { taxa: '1,10%' } }, { chave: 'b', nome: 'Crédito', baseCentavos: 90, cobrado: { taxa: '3,19%' } }, { chave: 'c', nome: 'Pix', baseCentavos: 900, cobrado: null }];
    expect(await ler('Custos e taxas', c(mes({ acima: 1, igual: 2 }), mes({}, itens), 2))).toMatchObject({
      situacao: 'pede', leu: ['1 taxa cobrada acima do combinado', '2 recebimentos com diferença a explicar', 'Crédito: 3,19% em fevereiro', '2 taxas iguais ao combinado neste mês'],
    });
    expect(await ler('Custos e taxas', c(mes({ igual: 2 }), mes({}, itens), 0))).toMatchObject({ situacao: 'ok', numero: 'Crédito: 3,19% em fevereiro' });
    expect(await ler('Custos e taxas', c(mes({ semcomb: 3 }), mes({}), 0))).toMatchObject({ situacao: 'sem', falta: { texto: 'Falta a taxa combinada de cada forma de pagamento' } });
  });

  it('Tecnologia e dados: nunca sem dado para quem abre as telas', async () => {
    const c = (servidor: unknown, paradas: number, lojas = [LOJA]) =>
      contexto({
        banco: [[{ n: paradas }]], mais: { lojas },
        dubles: [[LicencaService, { minhaLojaServidor: async () => servidor }], [PedidosLeituraService, { listar: async () => ({ papel: 'presidente', pede: [], casos: { pede: [] }, dias: [] }) }]],
      });
    expect(await ler('Tecnologia e dados', c({ instalado: true, online: true }, 0))).toMatchObject({ situacao: 'ok', numero: 'O computador da loja está com sinal' });
    expect(await ler('Tecnologia e dados', c({ instalado: false }, 0))).toMatchObject({ situacao: 'ok', numero: 'A loja usa o Regem pela internet, sem computador instalado' });
    expect(await ler('Tecnologia e dados', c({ instalado: true, online: false }, 2))).toMatchObject({ situacao: 'pede', leu: ['O computador da loja está sem sinal', '2 impressoras paradas'] });
    expect((await ler('Tecnologia e dados', c({ instalado: true, online: false }, 0, [LOJA, OUTRA]))).leu).toEqual(['O computador da Loja Centro está sem sinal', 'O computador da Loja Norte está sem sinal']);
  });

  it('Salão: a regra que a DMS confere não conta como falta, e das cobranças vai só quantas', async () => {
    const lojaDo = (mais: Record<string, unknown> = {}) => ({ id: LOJA.id, nome: LOJA.nome, contou: true, onde: 'Rio de Janeiro, RJ', ...mais });
    const placa = (situacao: string, proxima = '2027-04-01') => ({ situacao, nome: 'Couvert na porta', foto: situacao === 'falta' ? null : { proxima } });
    const c = (o: { lojas?: unknown[]; placas?: unknown[]; noites?: unknown[]; casos?: number; cobrancas?: unknown[]; mais?: Partial<ContextoDoQuadro> }) =>
      contexto({
        mais: o.mais,
        dubles: [
          [PlacasService, { aba: async () => ({ lojas: o.lojas ?? [lojaDo()], placas: o.placas ?? [], noites: o.noites ?? [] }) }],
          [CobrancasService, { aba: async () => ({ lojas: [{ resumo: { casos: o.casos ?? 0, contas: 9, aMais: 123456 } }], cobrancas: o.cobrancas ?? [] }) }],
        ],
      });
    const salao = (x: ContextoDoQuadro) => ler('Salão e direitos do cliente', x);

    // Desligada: só o presidente lê que está desligada.
    expect(await salao(c({}))).toMatchObject({ situacao: 'sem', falta: { texto: NAO_LIGADA, completar: null }, href: null });
    ligar('REGRAS_DO_SALAO');
    const show = { dia: '2027-03-12', loja: LOJA.nome, chegando: true, faltam: [{}, {}] };
    const cheia = await salao(
      c({
        placas: [placa('falta'), placa('falta'), placa('trocar'), placa('foto'), placa('conferindo'), placa('ok')], casos: 2,
        noites: [show, { ...show, dia: '2027-03-20', chegando: false }], cobrancas: [{ situacao: 'conferir' }, { situacao: 'conferir' }, { situacao: 'perguntar' }],
      }),
    );
    expect(cheia).toMatchObject({
      situacao: 'pede', proxima: { texto: 'sex, 12/03 · show marcado' }, href: '/docs?aba=salao',
      leu: [
        'Faltam 2 coisas para o show de sex, 12/03', 'Faltam 2 avisos que a lei pede no salão', '1 papel do salão está velho', '1 foto de placa para refazer',
        '2 cobranças que a regra não deixa, para conferir', '1 placa em dia', '1 regra que a DMS está conferindo', '1 cobrança para perguntar à equipe',
      ],
    });
    expect(JSON.stringify(cheia)).not.toMatch(/R\$|1234/);

    expect(await salao(c({ placas: [placa('conferindo'), placa('conferindo')] }))).toMatchObject({ situacao: 'sem', falta: { texto: 'A DMS está conferindo as regras do salão da sua cidade', completar: null } });
    expect(await salao(c({ placas: [placa('ok')] }))).toMatchObject({ situacao: 'ok', numero: '1 placa em dia', proxima: { dia: '2027-04-01', texto: 'qui, 01/04 · foto nova: Couvert na porta' } });
    expect(await salao(c({ lojas: [lojaDo({ contou: false })] }))).toMatchObject({ situacao: 'sem', falta: { texto: 'Falta contar o que a loja faz no salão', completar: { href: '/docs?aba=salao' } } });
    const semCidade = { lojas: [lojaDo({ onde: null })] };
    expect(await salao(c(semCidade))).toMatchObject({ situacao: 'sem', falta: { completar: { href: '/loja' } } });
    // O gerente não abre o cadastro da loja: ele lê o que falta, sem o botão que não abre.
    expect(await salao(c({ ...semCidade, mais: { presidente: false } }))).toMatchObject({ situacao: 'sem', falta: { completar: null } });
    expect(await salao(c({ lojas: [lojaDo(), lojaDo({ id: OUTRA.id, nome: OUTRA.nome, contou: false })], placas: [placa('ok')] }))).toMatchObject({
      situacao: 'ok', leu: ['1 placa em dia', '1 loja ainda não contou o que faz no salão'],
    });
  });
});

describe('o quadro na conversa', () => {
  const area = (a: string, situacao: AreaDoQuadro['situacao'], mais: Partial<AreaDoQuadro> = {}): AreaDoQuadro =>
    ({ area: a as never, situacao, numero: 'x', proxima: null, falta: null, href: '/x', leu: [], incompleta: false, esperando: [], ...mais });

  it('as quatro situações vão separadas: a que não foi lida nunca vai com as em dia', () => {
    const q = quadroNaConversa(
      {
        lidoEm: 'x', nivel: 'presidente', loja: null,
        areas: [
          area('Estoque', 'pede', { leu: ['2 lotes vencidos'], esperando: [{ id: '1', titulo: 'Responder', ate: null }] }),
          area('Compras', 'ok', { leu: ['1 pedido aberto'], proxima: { dia: HOJE, texto: 'qua, 10/03 · entrega' } }),
          area('Fiscal', 'sem', { falta: { texto: 'A loja não emite nota', completar: { rotulo: 'Configurar', href: '/fiscal-config' } } }),
          area('Jurídico', 'nao_li', { incompleta: true }),
        ],
      },
      '12:00',
    );
    expect(q).toMatchObject({
      lido: 'hoje, às 12:00', loja: 'todas as lojas',
      pedemAPessoa: [{ area: 'Estoque', oQueFoiLido: ['2 lotes vencidos'], esperandoEstaPessoa: ['Responder'] }],
      emDia: [{ area: 'Compras', proximaData: 'qua, 10/03 · entrega' }],
      semDado: [{ area: 'Fiscal', oQueFalta: 'A loja não emite nota', ondeCompletar: 'Configurar' }],
      naoLidasAgora: ['Jurídico'],
    });
  });
});
