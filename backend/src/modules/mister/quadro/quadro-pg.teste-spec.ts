import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { podeAcessar } from '../../../auth/permissoes';
import { hojeISO, somarDias } from '../../../common/data';
import { pelaRota } from '../../../common/pela-rota.teste-spec';
import { AgendaObrigacoesController } from '../../agenda-obrigacoes/agenda-obrigacoes.controller';
import { AvaliacoesController } from '../../avaliacoes-resposta/avaliacoes.controller';
import { DiasEspeciaisController } from '../../cardapio/dias-especiais.controller';
import { ComprasController } from '../../compras/compras.controller';
import { ComprasProntasController } from '../../compras-prontas/compras-prontas.controller';
import { EntregasController } from '../../compras-prontas/entregas/entregas.controller';
import { ConciliacaoController } from '../../conciliacao/conciliacao.controller';
import { ContasAPagarController } from '../../contas-a-pagar/contas-a-pagar.controller';
import { CozinhaController } from '../../cozinha/cozinha.controller';
import { DadosDaLojaController } from '../../dados-da-loja/dados-da-loja.controller';
import { DeliveryController } from '../../delivery/delivery.controller';
import { EscalaController } from '../../escala/escala.controller';
import { EscalaService } from '../../escala/escala.service';
import { EstoqueController } from '../../estoque/estoque.controller';
import { EstoqueService } from '../../estoque/estoque.service';
import { FinanceiroController } from '../../financeiro/financeiro.controller';
import { FiscalConferenciaController } from '../../fiscal-conferencia/fiscal-conferencia.controller';
import { FiscalizacaoController } from '../../fiscalizacao/fiscalizacao.controller';
import { GovernoController } from '../../governo/governo.controller';
import { ManutencaoController } from '../../manutencao/manutencao.controller';
import { PedidoManutencaoController } from '../../pedido-manutencao/pedido-manutencao.controller';
import { PrazosPessoasController } from '../../prazos-pessoas/prazos-pessoas.controller';
import { SalaoController } from '../../regras-do-salao/salao.controller';
import { RelatoriosController } from '../../relatorios/relatorios.controller';
import { SaudeTrabalhoController } from '../../saude-trabalho/saude-trabalho.controller';
import { VencimentosController } from '../../vencimentos/vencimentos.controller';
import { AREAS, type Area } from '../mister-areas';
import { MisterFerramentasService } from '../mister-ferramentas.service';
import { MisterParaVoceController } from '../mister-para-voce.controller';
import type { Bancada, CasaDeTeste } from './bancada.teste-spec';
import { leitoresDe, SO_DO_PRESIDENTE } from './leitores';
import { NADA_A_MOSTRAR, NAO_LI, NAO_LIGADA, SEM_ACESSO, UMA_PARTE_FALTOU } from './quadro.comum';
import { MisterQuadroService, type AreaDoQuadro, type QuadroDasAreas } from './quadro.service';
import { semearAEmpresa, semearALoja } from './semente-do-quadro.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUADRO DAS ÁREAS com o aplicativo inteiro e um banco de verdade. O que se prova aqui, e não na spec pura: o número da área é o que a ROTA da
// tela dela responde à mesma pessoa, com a mesma loja no alto; a área que cai ou demora não leva as outras; e quem vê o quê.

type Pedido = { user: AuthUser; headers?: Record<string, string> };
type Tela = (metodo: any, rota: string, query?: any) => Promise<any>;

export function provaDoQuadro(bancada: () => Bancada): void {
  const hoje = hojeISO();
  let b: Bancada;
  let [casa, vizinha] = [null, null] as unknown as [CasaDeTeste, CasaDeTeste];
  let gerente: AuthUser;

  const quadroDe = (user: AuthUser, query: { loja?: string; area?: string } = {}): Promise<QuadroDasAreas> =>
    pelaRota(b.peca(MisterParaVoceController), 'areas', { user, query });
  const daArea = (q: QuadroDasAreas, area: Area): AreaDoQuadro => q.areas.find((a) => a.area === area)!;
  const telaDe = (p: Pedido): Tela => (controlador, rota, query = {}) => pelaRota(b.peca(controlador), rota, { ...p, query });

  beforeAll(async () => {
    b = bancada();
    casa = await b.novaCasa(2);
    await semearAEmpresa(b, casa, hoje);
    await semearALoja(b, casa, casa.lojas[0].id, 1, hoje);
    await semearALoja(b, casa, casa.lojas[1].id, 2, hoje);
    gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id });
    // Outra empresa, com muito mais de tudo: qualquer número dela no quadro da primeira aparece na comparação.
    vizinha = await b.novaCasa(1);
    await semearAEmpresa(b, vizinha, hoje);
    await semearALoja(b, vizinha, vizinha.lojas[0].id, 7, hoje);
  }, 120_000);

  // O que cada tela mostra à pessoa, contado da resposta da rota dela. A chave é a área; o valor, os pedaços que o quadro tem de dizer.
  const contas: Partial<Record<Area, (tela: Tela, lojas: { id: string }[], user: AuthUser) => Promise<(string | false)[]>>> = {
    Estoque: async (tela) => {
      const itens = await tela(EstoqueController, 'listItens');
      const lotes = await tela(EstoqueController, 'validades');
      const abaixo = itens.filter((i: any) => i.abaixoMinimo).length;
      const vencidos = lotes.filter((l: any) => l.status === 'vencido').length;
      return [`${abaixo} produtos abaixo do mínimo`, vencidos === 1 ? '1 lote vencido' : `${vencidos} lotes vencidos`, `${itens.length} produtos no estoque`];
    },
    Compras: async (tela) => {
      const listas = await tela(ComprasController, 'listListas', { dias: '60' });
      const abertos = listas.filter((l: any) => l.status !== 'recebida');
      const passou = abertos.filter((l: any) => String(l.dataRecebimento) < hoje).length;
      const prontos = (await tela(ComprasProntasController, 'listarPedidos')).pedidos.length;
      const diferencas = (await tela(EntregasController, 'listarDiferencas')).itens.length;
      expect([prontos, diferencas]).toEqual([0, 0]);
      return [passou === 1 ? '1 pedido passou da data prevista' : `${passou} pedidos passaram da data prevista`, `${abertos.length} pedidos abertos`];
    },
    Financeiro: async (tela) => {
      const lista = await tela(ContasAPagarController, 'listar');
      const primeiro = await tela(ContasAPagarController, 'primeiro');
      const vencidas = lista.filtros.find((f: any) => f.situacao === 'vencida').n;
      const soma = primeiro.contas.reduce((s: number, c: any) => s + c.valorCentavos, 0);
      return [
        vencidas === 1 ? '1 conta vencida' : `${vencidas} contas vencidas`,
        `R$ ${(soma / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} a pagar até `,
      ];
    },
    'Vendas e cardápio': async (tela, lojas, user) => {
      const ontem = somarDias(hoje, -1);
      const { resumo } = await tela(RelatoriosController, 'vendas', { inicio: ontem, fim: ontem });
      const feriados = new Set<string>();
      for (const l of lojas)
        for (const f of (await tela(DiasEspeciaisController, 'semResposta', { unidadeId: l.id })).itens) if (f.data <= somarDias(hoje, 10)) feriados.add(f.data);
      // O perfil de fábrica do gerente não abre os relatórios de vendas: a contagem não é lida para ele.
      return [podeAcessar(user.permissoes, 'relatorios_vendas') && `${resumo.vendas} pedidos ontem`, feriados.size > 1 && `Falta dizer como a loja fica em ${feriados.size} feriados`, feriados.size === 1 && 'Falta dizer como a loja fica: '];
    },
    'Delivery e aplicativos': async (tela) => {
      const parados = (await tela(DeliveryController, 'pedidos')).filter((p: any) => p.status === 'novo').length;
      return ['O iFood parou de responder ao Regem', parados === 1 ? '1 pedido parado há mais de ' : `${parados} pedidos parados há mais de `];
    },
    'Reputação e clientes': async (tela) => {
      const { contagem } = await tela(AvaliacoesController, 'lista');
      return [Number(contagem.responder ?? 0) > 0 && `${contagem.responder} avaliaç`, 'nota'];
    },
    Pessoas: async (tela) => {
      const turnos = await tela(EscalaController, 'periodo', { de: hoje, ate: somarDias(hoje, 6) });
      const vagos = turnos.filter((t: any) => !t.colaboradorId).length;
      const prazos = (await tela(PrazosPessoasController, 'lista')).contagem.passou;
      const saude = (await tela(SaudeTrabalhoController, 'lista')).pede.length;
      return [
        vagos === 1 ? '1 turno sem gente nos próximos 7 dias' : `${vagos} turnos sem gente nos próximos 7 dias`,
        prazos > 0 && `${prazos} prazo`, saude > 0 && (saude === 1 ? '1 item pede você' : `${saude} itens pedem você`),
      ];
    },
    Contabilidade: async (tela) => {
      const lista = await tela(AgendaObrigacoesController, 'listar');
      const n = (s: string) => lista.filtros.find((f: any) => f.situacao === s)?.n ?? 0;
      return [n('atrasada') > 0 && `${n('atrasada')} obrigaç`, n('semguia') > 0 && `${n('semguia')} guia`];
    },
    Fiscal: async (tela) => {
      const { situacoes } = await tela(FiscalConferenciaController, 'lista');
      const trava = situacoes.find((s: any) => s.chave === 'trava')?.total ?? 0;
      return [trava > 0 && `${trava} produto`, 'O certificado da nota vence em 10 dias', 'neste mês'];
    },
    Jurídico: async (tela) => {
      const { contagens } = await tela(GovernoController, 'listarCaixas');
      return [contagens.pede > 0 && `${contagens.pede} caixas do governo pedem que você olhe`];
    },
    'Licenças e vistorias': async (tela) => {
      const { contagens } = await tela(VencimentosController, 'listar');
      const fiscal = await tela(FiscalizacaoController, 'listar');
      return [
        contagens.vencido === 1 ? '1 papel vencido' : `${contagens.vencido} papéis vencidos`,
        contagens.em_dia === 1 ? '1 papel em dia' : `${contagens.em_dia} papéis em dia`,
        fiscal.papel !== 'gerente' && fiscal.pede.length > 0 && `${fiscal.pede.length} pap`,
      ];
    },
    'Segurança dos alimentos': async (tela, lojas) => {
      let porFazer = 0;
      for (const l of lojas)
        for (const s of (await tela(CozinhaController, 'aba', { lojaId: l.id })).situacoes) if (['faltou', 'agora'].includes(s.id)) porFazer += s.quantos;
      return [porFazer > 0 && (porFazer === 1 ? '1 medida da cozinha por fazer' : `${porFazer} medidas da cozinha por fazer`)];
    },
    Manutenção: async (tela) => {
      const { aparelhos, parados } = await tela(ManutencaoController, 'aparelhos');
      const pedidos = (await tela(PedidoManutencaoController, 'listar')).length;
      return [
        parados.length === 1 ? parados[0].titulo : `${parados.length} aparelhos parados`,
        aparelhos.length === 1 ? '1 aparelho cadastrado' : `${aparelhos.length} aparelhos cadastrados`,
        pedidos === 1 ? '1 pedido de conserto aberto' : `${pedidos} pedidos de conserto abertos`,
      ];
    },
    'Salão e direitos do cliente': async (tela) => {
      const { placas, noites } = await tela(SalaoController, 'aba');
      const { lojas: comCobranca } = await tela(SalaoController, 'asCobrancas');
      const n = (s: string) => placas.filter((p: any) => p.situacao === s).length;
      const casos = comCobranca.reduce((soma: number, l: any) => soma + l.resumo.casos, 0);
      const shows = noites.filter((x: any) => x.chegando && x.faltam.length);
      // Com a conferência da DMS vencida, as mesmas placas continuam na lista, como "conferindo", e nenhuma conta vira caso.
      expect(placas.length).toBeGreaterThan(0);
      return [
        n('falta') > 1 && `Faltam ${n('falta')} avisos que a lei pede no salão`, n('conferindo') > 0 && `${n('conferindo')} regra`,
        casos > 0 && (casos === 1 ? '1 cobrança que a regra não deixa' : `${casos} cobranças que a regra não deixa`),
        ...shows.map((x: any) => `${x.faltam.length === 1 ? 'Falta 1 coisa' : `Faltam ${x.faltam.length} coisas`} para o show de `),
      ];
    },
    'Custos e taxas': async (tela) => {
      const taxas = await tela(ConciliacaoController, 'taxas');
      const { pedeVoce } = await tela(ConciliacaoController, 'mes');
      const acima = taxas.resumo.contagem.find((x: any) => x.situacao === 'acima')?.n ?? 0;
      return [acima > 0 && `${acima} taxa`, pedeVoce.total > 0 && `${pedeVoce.total} recebimento`];
    },
    'Tecnologia e dados': async (tela) => {
      const dados = await tela(DadosDaLojaController, 'listar');
      const n = dados.papel === 'gerente' ? dados.pedidos.filter((p: any) => p.com === 'voce').length : dados.pede.length + dados.casos.pede.length;
      return ['impressora', n > 0 && `${n} pedido`];
    },
  };

  const conferirComAsTelas = async (q: QuadroDasAreas, p: Pedido): Promise<void> => {
    const vistas: string[] = [];
    const lojas = q.loja ? [q.loja] : casa.lojas;
    for (const a of q.areas) {
      const conta = contas[a.area];
      if (!conta) continue;
      vistas.push(a.area);
      const esperado = (await conta(telaDe(p), lojas, p.user)).filter((x): x is string => !!x);
      const dito = [a.numero, ...a.leu].join(' | ');
      for (const pedaco of esperado) expect(`${a.area}: ${dito}`).toContain(pedaco);
      expect([a.area, a.situacao === 'nao_li', a.incompleta]).toEqual([a.area, false, false]);
    }
    expect(vistas).toHaveLength(q.areas.filter((a) => contas[a.area]).length);
  };

  describe('cada área diz o que a tela dela diz', () => {
    it('o presidente, com todas as lojas e com uma escolhida', async () => {
      const todas = await quadroDe(casa.presidente);
      expect(todas.areas.map((a) => a.area)).toEqual([...AREAS]);
      expect(todas.loja).toBeNull();
      await conferirComAsTelas(todas, { user: casa.presidente });
      // A comparação não é vazia: quase toda área semeada pede a pessoa.
      expect(todas.areas.filter((a) => a.situacao === 'pede').length).toBeGreaterThanOrEqual(10);
      for (const loja of casa.lojas) {
        const uma = await quadroDe(casa.presidente, { loja: loja.id });
        expect(uma.loja).toEqual(loja);
        await conferirComAsTelas(uma, { user: casa.presidente, headers: { 'x-unidade-id': loja.id } });
      }
    });

    it('a loja escolhida não traz o número da outra, e a outra empresa não aparece em lugar nenhum', async () => {
      const [a, c] = [await quadroDe(casa.presidente, { loja: casa.lojas[0].id }), await quadroDe(casa.presidente, { loja: casa.lojas[1].id })];
      expect([daArea(a, 'Financeiro').numero, daArea(c, 'Financeiro').numero]).toEqual(['1 conta vencida', '2 contas vencidas']);
      expect([daArea(a, 'Pessoas').numero, daArea(c, 'Pessoas').numero]).toEqual(['1 turno sem gente nos próximos 7 dias', '2 turnos sem gente nos próximos 7 dias']);
      expect(daArea(a, 'Tecnologia e dados').leu).toContain('1 impressora parada');
      expect(daArea(c, 'Tecnologia e dados').leu).toContain('2 impressoras paradas');
      const todas = await quadroDe(casa.presidente);
      expect(daArea(todas, 'Financeiro').numero).toBe('3 contas vencidas');
      expect(daArea(await quadroDe(vizinha.presidente), 'Financeiro').numero).toBe('7 contas vencidas');
      await expect(quadroDe(casa.presidente, { loja: vizinha.lojas[0].id })).rejects.toMatchObject({ status: 400 });
      await expect(quadroDe(casa.presidente, { loja: randomUUID() })).rejects.toMatchObject({ status: 400 });
    });

    it('as contas a pagar sem a conferência ligada: o mesmo número da lista do Financeiro', async () => {
      delete process.env.CONTAS_CONFERIDAS;
      try {
        const q = await quadroDe(casa.presidente, { area: 'Financeiro' });
        const lista = await telaDe({ user: casa.presidente })(FinanceiroController, 'listar', { tipo: 'pagar', status: 'aberto' });
        const contas: any[] = Array.isArray(lista) ? lista : lista.titulos;
        const vencidas = contas.filter((t) => String(t.vencimento) < hoje).length;
        expect(q.areas).toHaveLength(1);
        expect(q.areas[0]).toMatchObject({ situacao: 'pede', numero: `${vencidas} contas vencidas` });
        expect(vencidas).toBe(3);
      } finally {
        process.env.CONTAS_CONFERIDAS = '1';
      }
    });
  });

  describe('quem vê o quê', () => {
    it('o gerente: 11 áreas, só da loja dele, com os números da loja dele', async () => {
      const q = await quadroDe(gerente);
      expect(q.areas.map((a) => a.area)).toEqual(leitoresDe('gerente').map((l) => l.area));
      expect(q.areas).toHaveLength(11);
      expect(q.areas.filter((a) => SO_DO_PRESIDENTE.includes(a.area))).toEqual([]);
      expect(q.loja).toEqual(casa.lojas[1]);
      await conferirComAsTelas(q, { user: gerente });
      expect(daArea(q, 'Pessoas').numero).toBe('2 turnos sem gente nos próximos 7 dias');
      expect(JSON.stringify(q)).not.toMatch(new RegExp(`${casa.lojas[0].nome}|${casa.lojas[0].id}`));
      // A loja de outro gerente e a área que é só do presidente são recusadas, não devolvidas vazias.
      await expect(quadroDe(gerente, { loja: casa.lojas[0].id })).rejects.toMatchObject({ status: 400 });
      for (const area of SO_DO_PRESIDENTE)
        await expect(quadroDe(gerente, { area })).rejects.toMatchObject({ status: 400, message: 'Área desconhecida.' });
      await expect(quadroDe(casa.presidente, { area: 'Cozinha' })).rejects.toMatchObject({ status: 400 });
    });

    it('sem "Ver valores em R$", nenhum real sai em área nenhuma', async () => {
      const outra = await b.novaCasa(1);
      await semearALoja(b, outra, outra.lojas[0].id, 2, hoje);
      expect(JSON.stringify(await quadroDe(outra.presidente))).toMatch(/R\$ /);
      const semValores = await b.pessoa(outra, 'gerente', { loja: outra.lojas[0].id, permissoes: { ver_financeiro: false } });
      expect(JSON.stringify(await quadroDe(semValores))).not.toMatch(/R\$/);
    });

    it('a tela que o perfil do gerente não abre não é lida para ele', async () => {
      const outra = await b.novaCasa(1);
      await semearALoja(b, outra, outra.lojas[0].id, 2, hoje);
      const semEstoque = await b.pessoa(outra, 'gerente', { loja: outra.lojas[0].id, permissoes: { estoque: undefined, escalas: undefined } });
      const espioes = [jest.spyOn(b.peca(EstoqueService), 'listItens'), jest.spyOn(b.peca(EscalaService), 'periodo')];
      try {
        const q = await quadroDe(semEstoque);
        expect(daArea(q, 'Estoque')).toMatchObject({ situacao: 'sem', falta: { texto: SEM_ACESSO, completar: null }, href: null, leu: [] });
        expect(daArea(q, 'Compras')).toMatchObject({ situacao: 'sem', falta: { texto: SEM_ACESSO }, leu: [] });
        expect(espioes.map((e) => e.mock.calls.length)).toEqual([0, 0]);
        expect(daArea(q, 'Tecnologia e dados').situacao).toBe('pede');
      } finally {
        espioes.forEach((e) => e.mockRestore());
      }
    });

    it('quem não tem loja no cadastro não recebe número de loja nenhuma', async () => {
      const semLoja = await b.pessoa(casa, 'gerente', { loja: null });
      const { valor, consultas } = await b.contar(() => quadroDe(semLoja));
      expect(valor.areas).toHaveLength(11);
      expect(new Set(valor.areas.map((a) => a.situacao))).toEqual(new Set(['sem']));
      expect(consultas).toBeLessThan(15);
    });

    it('a peça desligada: só o presidente lê que está desligada', async () => {
      delete process.env.CERTIDOES_E_CAIXAS;
      delete process.env.AGENDA_OBRIGACOES;
      try {
        const q = await quadroDe(casa.presidente);
        for (const area of ['Jurídico', 'Contabilidade'] as const)
          expect(daArea(q, area)).toMatchObject({ situacao: 'sem', falta: { texto: NAO_LIGADA, completar: null }, href: null });
        const doGerente = JSON.stringify(await quadroDe(gerente));
        expect(doGerente).not.toContain(NAO_LIGADA);
        expect(doGerente.includes(NADA_A_MOSTRAR)).toBe(false); // Nenhuma das 11 dele é só de peça desligada.
      } finally {
        process.env.CERTIDOES_E_CAIXAS = '1';
        process.env.AGENDA_OBRIGACOES = '1';
      }
    });
  });

  describe('uma área que cai ou demora não leva as outras', () => {
    const semA = (q: QuadroDasAreas, areas: Area[]) => q.areas.filter((a) => !areas.includes(a.area)).map(({ area, situacao, numero, leu }) => ({ area, situacao, numero, leu }));

    it('o serviço do Estoque recusa: "Não consegui ler agora", nunca "em dia", e as outras ficam iguais', async () => {
      const antes = await quadroDe(casa.presidente);
      const caiu = [
        jest.spyOn(b.peca(EstoqueService), 'listItens').mockRejectedValue(new Error('o banco caiu no meio')),
        jest.spyOn(b.peca(EstoqueService), 'validades').mockRejectedValue(new Error('o banco caiu no meio')),
      ];
      try {
        const q = await quadroDe(casa.presidente);
        expect(daArea(q, 'Estoque')).toMatchObject({ situacao: 'nao_li', numero: NAO_LI, incompleta: true, leu: [UMA_PARTE_FALTOU] });
        // A validade mais perto é também da Segurança dos alimentos: ela perde a data, não o resto.
        expect(daArea(q, 'Segurança dos alimentos')).toMatchObject({ incompleta: true, proxima: null });
        expect(semA(q, ['Estoque', 'Segurança dos alimentos'])).toEqual(semA(antes, ['Estoque', 'Segurança dos alimentos']));
        // O motivo fica no servidor.
        expect(JSON.stringify(q)).not.toContain('o banco caiu');
      } finally {
        caiu.forEach((s) => s.mockRestore());
      }
      // "Tentar de novo" lê só ela.
      const denovo = await quadroDe(casa.presidente, { area: 'Estoque' });
      expect(denovo.areas.map(({ area, situacao, numero, leu }) => ({ area, situacao, numero, leu }))).toEqual(antes.areas.filter((a) => a.area === 'Estoque').map(({ area, situacao, numero, leu }) => ({ area, situacao, numero, leu })));
    });

    it('a Escala que nunca responde: o quadro termina no prazo dela, com as outras lidas', async () => {
      const antes = await quadroDe(casa.presidente);
      const preso = jest.spyOn(b.peca(EscalaService), 'periodo').mockImplementation((() => new Promise(() => undefined)) as never);
      try {
        const comecou = Date.now();
        const q = await quadroDe(casa.presidente);
        expect(Date.now() - comecou).toBeLessThan(9_000);
        expect(daArea(q, 'Pessoas').incompleta).toBe(true);
        expect(daArea(q, 'Pessoas').situacao).not.toBe('ok');
        expect(semA(q, ['Pessoas'])).toEqual(semA(antes, ['Pessoas']));
      } finally {
        preso.mockRestore();
      }
    });

    it('com 2 conexões no aplicativo, três quadros ao mesmo tempo terminam', async () => {
      const tres = await Promise.all([quadroDe(casa.presidente), quadroDe(gerente), quadroDe(vizinha.presidente)]);
      expect(tres.map((q) => q.areas.length)).toEqual([17, 11, 17]);
      for (const q of tres) expect(q.areas.filter((a) => a.situacao === 'nao_li')).toEqual([]);
    }, 60_000);
  });

  describe('quanto custa abrir', () => {
    it('empresa nova: as 17 respondem, nada vira "em dia" sem ter sido lido, e só a conta dos pedidos prontos grava', async () => {
      const [uma, tres] = [await b.novaCasa(1), await b.novaCasa(3)];
      const medidas: number[] = [];
      for (const c of [uma, tres]) {
        const { valor, consultas, textos } = await b.contar(() => quadroDe(c.presidente));
        medidas.push(consultas);
        expect(valor.areas).toHaveLength(17);
        expect(valor.areas.filter((a) => a.situacao === 'nao_li')).toEqual([]);
        expect(valor.areas.filter((a) => a.situacao === 'ok').map((a) => a.area)).toEqual(['Tecnologia e dados']);
        // A agenda de impostos só começa quando o presidente abre a tela dela.
        expect(daArea(valor, 'Contabilidade').numero).toBe('A agenda de impostos ainda não foi aberta');
        expect(await b.q('select 1 from obrigacao_ajuste where tenant_id = $1', [c.tenantId])).toEqual([]);
        const escritas = textos.filter((t) => /^\s*(insert into|update|delete from)\b/i.test(t)).map((t) => /(?:insert into|update|delete from)\s+"?(\w+)/i.exec(t)![1]);
        // Com uma loja só, a tela dos Pedidos refaz a conta velha ao abrir, e o quadro é uma abertura dela.
        expect([...new Set(escritas)]).toEqual(c === uma ? ['compra_rascunho_loja'] : []);
      }
      // O teto é a folga de hoje: uma leitura nova por loja e por linha estoura aqui, e não na nuvem.
      const [comUma, comTres] = medidas;
      console.log(`quadro das áreas: ${comUma} consultas com 1 loja e ${comTres} com 3`);
      expect(comUma).toBeLessThanOrEqual(300);
      expect(comTres - comUma).toBeLessThanOrEqual(60);
    });
  });

  describe('o que espera por você e a conversa', () => {
    it('a área com cartão esperando nunca diz "em dia", e o cartão de outra loja não conta', async () => {
      const c = await b.novaCasa(2);
      const daSegunda = await b.pessoa(c, 'gerente', { loja: c.lojas[1].id });
      expect(daArea(await quadroDe(c.presidente), 'Tecnologia e dados').situacao).toBe('ok');
      await b.inserir('mister_aviso', { tenant_id: c.tenantId, unidade_id: c.lojas[0].id, tipo: 'chave_ia', chave: randomUUID(), titulo: 'A chave da IA parou', dados: '{}' });
      const minha = daArea(await quadroDe(c.presidente), 'Tecnologia e dados');
      expect(minha).toMatchObject({ situacao: 'pede', numero: '1 resposta sua esperada', esperando: [{ titulo: 'A chave da IA parou' }] });
      expect(daArea(await quadroDe(c.presidente, { loja: c.lojas[1].id }), 'Tecnologia e dados')).toMatchObject({ situacao: 'ok', esperando: [] });
      expect(daArea(await quadroDe(daSegunda), 'Tecnologia e dados')).toMatchObject({ situacao: 'ok', esperando: [] });
    });

    it('a consulta `quadro_das_areas` responde o mesmo quadro, com a régua da pessoa', async () => {
      const ferramentas = b.peca(MisterFerramentasService);
      b.peca(MisterQuadroService).onModuleInit();
      const executar = async (user: AuthUser, entrada: Record<string, unknown>) => {
        const e = await ferramentas.escopoDaTela(user.tenantId, user.colaboradorId);
        return (ferramentas as any).executar(e, 'quadro_das_areas', { loja: '', areaDaLoja: '', ...entrada });
      };
      const r = await executar(casa.presidente, {});
      const dados = JSON.stringify(r.dados);
      expect(r.ok).toBe(true);
      expect(dados).toContain('3 contas vencidas');
      expect(JSON.stringify((await executar(gerente, {})).dados)).not.toMatch(/Financeiro|contas vencidas/);
      expect((await executar(gerente, { areaDaLoja: 'Financeiro' })).ok).toBe(false);
    });
  });
}
