// OS AVISOS DA PARTE DA NUVEM DA MANUTENÇÃO de ponta a ponta (fase M4), contra Postgres: o que a área diz, a volta dos avisos, a escolha de quem recebe, o
// toque e a caixa "Para você" são as peças de verdade; de mentira, só o WhatsApp, que guarda o que sairia. Cada regra por si está em
// `mister-avisos-manutencao-nuvem.spec.ts`, e o que a área diz, em `pede-pg.spec.ts`. Pessoas, lojas e telefones são inventados.
import { PROTOCOLO } from '../manutencao-nuvem/luz/caso.teste-spec';
import { ms, semDinheiro } from '../manutencao-nuvem/manutencao-nuvem.teste-spec';
import { type Manha, montarAManha } from '../manutencao-nuvem/mister/manha.teste-spec';
import { TEXTOS_DA_MANUTENCAO_NO_MISTER as T } from './mister-acoes-manutencao';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { TEXTOS_DA_MANUTENCAO_NOS_AVISOS as A } from './mister-avisos-manutencao-nuvem';
import { situacoesDaManutencaoNaNuvem } from './mister-avisos-manutencao-nuvem.leitura';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterManutencaoAvisosService } from './mister-manutencao-avisos.service';
import { abrirOMister, type Mensagem, type MisterDeTeste } from './mister-manutencao.teste-spec';
import { MisterParaVoceService } from './mister-para-voce.service';
import { MisterPreferenciaService } from './mister-preferencia.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const comBanco = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-avisos-manutencao-nuvem-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(240_000);

type Dita = Mensagem & { para: string };
type Pessoa = Manha['ana'];
const CONTINUE = 'Continue em Tarefas › Manutenção.';
const O_CASO = (caso: string) => `O caso da luz: https://app.exemplo/manutencao?parte=luz&abrir=${caso}`;

comBanco('os avisos da manutenção na nuvem (Postgres)', () => {
  let b: MisterDeTeste;
  let avisos: MisterAvisosService;
  /** As mesmas peças, com todas as fontes de aviso: prova que estes estão ligados na volta de verdade. */
  let inteiro: MisterAvisosService;
  let paraVoce: MisterParaVoceService;

  beforeAll(async () => {
    b = await abrirOMister(URL_PG!);
    const { n, numero, entrada, ferramentas, propostas } = b;
    const config = new MisterAvisosConfigService(n.db, n.auditoria as any);
    const memoria = new Map();
    /** Só estes avisos: as outras fontes têm as specs delas. */
    class SoDaqui extends MisterAvisosService {
      override situacoes(soEmpresas?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
        return situacoesDaManutencaoNaNuvem(n.db, memoria, soEmpresas, agora);
      }
    }
    // O construtor dos avisos tem 20 peças: aqui, as quatro que esta parte usa.
    const pecas = [n.db, config, numero, b.modulos, ...Array(16).fill(undefined)];
    avisos = new (SoDaqui as any)(...pecas);
    inteiro = new (MisterAvisosService as any)(...pecas);
    paraVoce = new (MisterParaVoceService as any)(n.db, ferramentas, new MisterPreferenciaService(n.db), avisos, config, {}, propostas, entrada, numero, n.auditoria, {});
    new MisterManutencaoAvisosService(n.db, entrada, ferramentas, propostas, numero, b.moduleRef).onModuleInit();
  });
  afterAll(() => b?.fechar());
  beforeEach(() => {
    b.n.agora('2027-01-26 12:00');
    Object.assign(b.conversa, { provedor: 'oficial', comAArea: true });
    b.ditas.length = 0;
    b.n.registros.length = 0;
  });

  /** Ligadas ao Mister. A última mensagem fica no futuro: o caso anda dias, e a janela de 24 horas é provada à parte. */
  const ligar = async (...pessoas: Pessoa[]): Promise<void> => {
    for (const p of pessoas) {
      await b.ligar(p);
      await b.n.q(`update mister_vinculo set ultima_entrada_em = '2099-12-31' where colaborador_id = $1`, [p.u.colaboradorId]);
    }
  };
  /** Uma rede de duas lojas com a pergunta da queda ligada no Centro, que abre das 18:00 às 23:30. */
  const casa = async () => {
    const r = await b.n.rede();
    await ligar(r.ana, r.marina, r.rafael, r.paulo);
    await b.n.abreDas(r.t, r.centro, '18:00', '23:30');
    await b.n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, perguntaQueda: true });
    return r;
  };
  /** A manhã do desenho, com um segundo presidente e uma gerente que vê quanto custou: os preços foram anotados pela Ana. */
  const manha = async () => {
    const r = await montarAManha(b.n);
    const bia = r.com(await r.pessoa('Bia Nunes', 'presidente', null)) as unknown as Pessoa;
    const gil = await b.n.deixarVer(r, r.centro);
    await ligar(r.ana, bia, r.marina, gil, r.rafael, r.paulo);
    await b.comOPerfil(gil, { manutencao: true, checklist: true, ver_financeiro: true });
    return { ...r, bia, gil };
  };

  const avisosDe = (t: string): Promise<any[]> =>
    b.n.q(`select id::text as id, unidade_id::text as loja, tipo, chave, titulo, detalhe, situacao, dados, entregas from mister_aviso where tenant_id = $1 order by aberto_em, tipo, chave`, [t]);
  const abertos = async (t: string): Promise<string[]> => (await avisosDe(t)).filter((a) => a.situacao === 'aberto').map((a) => a.dados.que);
  /** Uma volta dos avisos naquele instante, só desta empresa. O aviso que abriu fica com a hora do caso: a que o banco põe é a de verdade. */
  const volta = async (t: string, quando: string, quem = avisos): Promise<Dita[]> => {
    const agora = new Date(b.n.agora(quando));
    const antes = (await avisosDe(t)).map((a) => a.id);
    const de0 = b.ditas.length;
    await quem.volta([t], agora);
    await b.n.q(`update mister_aviso set aberto_em = $2 where tenant_id = $1 and not (id::text = any($3::text[]))`, [t, agora, antes]);
    return b.ditas.slice(de0);
  };
  const claro = (t: string): string => t.replace(/\u00a0/g, ' ');
  const textos = (ditas: Mensagem[]): string[] => ditas.map((d) => claro(d.texto));
  const a = (p: Pessoa, ditas: Dita[]): Dita[] => ditas.filter((d) => d.para === b.telefoneDe(p));
  /** Quem desta empresa recebeu alguma coisa. */
  const quem = (r: object, ditas: Dita[]): string[] => Object.entries(r).flatMap(([nome, p]) => ((p as Pessoa)?.u?.colaboradorId && a(p, ditas).length ? [nome] : []));
  const titulos = (m: Mensagem): string[] => (m.botoes ?? []).map((x) => x.titulo);
  const passosDe = (caso: string): Promise<any[]> =>
    b.n.q(`select tipo, como, to_char(dia, 'YYYY-MM-DD') as dia from caso_de_luz_passo where caso_id = $1 and tipo in ('vistoria', 'ninguem_veio') order by ordem`, [caso]);

  describe('a queda de luz', () => {
    const PERGUNTA = /^🔌 Loja Centro · o servidor da loja ficou sem sinal: terça, 26\/01, das 21:32 às 21:51\.\n\nFoi queda de luz\? /;

    it('com a loja aberta, a pergunta sai na hora a quem cuida da loja, e uma palavra a responde por todos', async () => {
      const r = await casa();
      const queda = await b.n.quedaDoServidor(r.t, r.centro, ms('2027-01-26 21:32'), ms('2027-01-26 21:51'));
      const saiu = await volta(r.t, '2027-01-26 21:55');
      // Nem o gerente da outra loja, nem quem é da equipe.
      expect(quem(r, saiu)).toEqual(['ana', 'marina']);
      for (const d of saiu) {
        expect(d.texto).toMatch(PERGUNTA);
        expect(titulos(d)).toEqual(['Um não ligou', 'Nada parou', 'Não foi luz']);
      }
      const nadaParou = b.botao(a(r.marina, saiu)[0], 'Nada parou');

      // Quem é da outra loja não responde por esta, e a outra empresa nem acha o aviso.
      const outra = await casa();
      expect(textos(await b.toca(r.paulo, nadaParou))).toEqual([A.naoESeu]);
      await expect(b.toca(outra.ana, nadaParou)).rejects.toThrow('ninguém cuidou do botão');
      expect(await b.n.q(`select resposta from queda_de_luz where id = $1`, [queda])).toEqual([{ resposta: null }]);

      expect(textos(await b.toca(r.marina, nadaParou))).toEqual(['Guardado: nenhum aparelho parou.']);
      expect(await b.n.q(`select resposta, respondida_por::text as por from queda_de_luz where id = $1`, [queda])).toEqual([{ resposta: 'nada_parou', por: r.marina.u.colaboradorId }]);
      expect(await avisosDe(r.t)).toEqual([
        expect.objectContaining({ situacao: 'resolvido', dados: expect.objectContaining({ resposta: 'nada', respondidoPor: r.marina.u.colaboradorId, respondidoEm: expect.any(String) }) }),
      ]);
      // Quem toca depois lê que já foi respondida, e a pergunta não volta: nem com a leitura de um minuto atrás, nem de manhã.
      const [aAna] = textos(await b.toca(r.ana, b.botao(a(r.ana, saiu)[0], 'Não foi luz')));
      expect(aAna).toMatch(/já/);
      for (const quando of ['2027-01-26 21:56', '2027-01-26 22:05', '2027-01-27 08:30']) expect([quando, await volta(r.t, quando)]).toEqual([quando, []]);
      expect(await avisosDe(r.t)).toHaveLength(1);
    });

    it('com a loja já fechada, espera as 8h30; a loja que desligou a pergunta não recebe', async () => {
      const r = await casa();
      await b.n.quedaDoServidor(r.t, r.centro, ms('2027-01-26 21:32'), ms('2027-01-26 21:51'));
      await b.n.quedaDoServidor(r.t, r.norte, ms('2027-01-26 21:32'), ms('2027-01-26 21:51'));
      for (const quando of ['2027-01-26 23:40', '2027-01-27 08:29']) expect([quando, await volta(r.t, quando)]).toEqual([quando, []]);
      expect(quem(r, await volta(r.t, '2027-01-27 08:30'))).toEqual(['ana', 'marina']);
      // Desligou a pergunta: o aviso fecha calado.
      await b.n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, perguntaQueda: false });
      expect([await volta(r.t, '2027-01-27 08:36'), await abertos(r.t)]).toEqual([[], []]);
    });
  });

  describe('o prazo da distribuidora', () => {
    const VISTORIA =
      `🔌 Loja Centro · Freezer da batata: a vistoria é hoje.\n\nHoje é o último dia para a distribuidora olhar o aparelho. O pedido saiu em quarta, 27/01, às 09:50. Protocolo ${PROTOCOLO}.\n\n` +
      'Se ninguém vier até o fim do dia, amanhã a loja já pode consertar, sem pedir autorização.';

    it('no último dia, às 8h30; "Vieram" pergunta da cópia antes de gravar, e o dia é o do aviso', async () => {
      const r = await manha();
      expect(await volta(r.t, '2027-01-28 08:29')).toEqual([]);
      const saiu = await volta(r.t, '2027-01-28 08:30');
      expect(quem(r, saiu)).toEqual(['ana', 'marina', 'bia', 'gil']);
      for (const d of saiu) expect([d.texto, titulos(d)]).toEqual([VISTORIA, ['Vieram', 'Ninguém veio']]);

      const [pergunta] = await b.toca(r.marina, b.botao(a(r.marina, saiu)[0], 'Vieram'));
      expect(pergunta.texto).toBe('Eles deixaram uma cópia do que viram? Vou anotar a visita em quinta, 28/01. Se foi em outro dia, me diga quando eles vieram.');
      expect(await passosDe(r.caso)).toEqual([]);
      expect(await abertos(r.t)).toEqual(['caso']);
      // Quem responder a esta mensagem dizendo outro dia chega à conversa com ela.
      expect(await b.n.q(`select texto from mister_enviada where tenant_id = $1 and colaborador_id = $2`, [r.t, r.marina.u.colaboradorId])).toContainEqual({ texto: pergunta.texto });

      const [guardado] = textos(await b.toca(r.marina, b.botao(pergunta, 'Deixaram o papel')));
      expect(guardado).toBe(`Guardado. Eles têm até sexta, 12/02 para responder.\n\n${O_CASO(r.caso)}`);
      expect(await passosDe(r.caso)).toEqual([{ tipo: 'vistoria', como: 'com_papel', dia: '2027-01-28' }]);
      expect(await abertos(r.t)).toEqual([]);
      // A outra pessoa que toca depois não grava por cima.
      const [daAna] = textos(await b.toca(r.ana, b.botao(a(r.ana, saiu)[0], 'Ninguém veio')));
      expect(daAna).not.toMatch(/Guardado/);
      expect(await passosDe(r.caso)).toHaveLength(1);
      expect(await volta(r.t, '2027-01-28 08:40')).toEqual([]);
    });

    it('quem toca na manhã seguinte ainda responde sobre ontem, com o aviso já fechado; e o "ninguém veio" diz o que a loja já pode fazer', async () => {
      const r = await manha();
      const saiu = await volta(r.t, '2027-01-28 08:30');
      const novo = await volta(r.t, '2027-01-29 09:00');
      const doCaso = a(r.marina, novo).find((d) => d.texto.startsWith('🔌'))!;
      expect(doCaso.texto).toBe(
        '🔌 Loja Centro · Freezer da batata: ninguém veio olhar.\n\nA loja já pode consertar, sem pedir autorização. O pedido continua valendo.\n\nGuarde as fotos, o orçamento e as peças trocadas: eles podem pedir.',
      );
      expect(titulos(doCaso)).toEqual(['Vieram', 'Abrir o conserto', 'Ver o texto']);
      const [dita] = textos(await b.toca(r.marina, b.botao(a(r.marina, saiu)[0], 'Ninguém veio')));
      expect(dita).toBe(`Guardado. O prazo era até quinta, 28/01. A loja já pode consertar.\n\n${O_CASO(r.caso)}`);
      expect(await passosDe(r.caso)).toEqual([{ tipo: 'ninguem_veio', como: null, dia: '2027-01-28' }]);
    });
  });

  describe('os orçamentos e a conta', () => {
    it('o valor vai só a quem vê quanto custou, a conta vai só ao presidente, e quem anotou não recebe', async () => {
      const r = await manha();
      const saiu = (await volta(r.t, '2027-01-28 09:00')).filter((d) => !d.texto.startsWith('🔌'));
      expect(quem(r, saiu)).toEqual(['bia', 'gil']);
      const [daBia, daGil] = [a(r.bia, saiu), a(r.gil, saiu)].map((ditas) => textos(ditas).sort());
      const doDuto =
        '🧾 Loja Centro · Coifa e duto: 1 orçamento chegou.\n\n• Exaustec: R$ 980,00, pode vir em terça, 09/02\n\nDuto Limpo ainda não respondeu. O prazo é quarta, 10/02. Quem escolhe é você.';
      expect(daBia).toContain(doDuto);
      expect(daGil).toContain(doDuto);
      const daConta = daBia.find((x) => x.startsWith('🔧'))!;
      expect(daConta).toBe(
        '🔧 Loja Centro · Geladeira dos molhos: consertar ou trocar.\n\nCom o conserto de agora, os consertos de 2 anos somam R$ 2.770,00. É 53% do preço de um novo igual, R$ 5.200,00.\n\n' +
          'Não sei se o próximo conserto vem em um mês ou em dois anos. A decisão é sua.',
      );
      expect(daGil.some((x) => x.startsWith('🔧'))).toBe(false);

      // O que fica gravado para todos não tem valor: ele está à parte. E o histórico diz por que ninguém da Ana recebeu.
      const gravados = await avisosDe(r.t);
      semDinheiro(gravados.map(({ titulo, detalhe }) => ({ titulo, detalhe })));
      expect(gravados.filter((x) => x.dados.detalheComValor).map((x) => x.tipo).sort()).toEqual(expect.arrayContaining(['manutencao_conta', 'manutencao_orcamento']));
      // A conta não se pergunta de novo no dia seguinte.
      expect((await volta(r.t, '2027-01-29 09:00')).filter((d) => !d.texto.startsWith('🔌'))).toEqual([]);
    });

    it('vale o acesso de agora: sem "Ver valores em R$", ou com o ajuste da loja desligado, o preço não aparece no toque nem em "Para você"', async () => {
      const r = await manha();
      // Fora das 24 horas do WhatsApp vai o modelo, sem valor, e o toque traz o texto inteiro.
      await b.n.q(`update mister_vinculo set ultima_entrada_em = '2026-12-01' where colaborador_id = $1`, [r.gil.u.colaboradorId]);
      const saiu = a(r.gil, await volta(r.t, '2027-01-28 09:00'));
      semDinheiro(saiu);
      expect(textos(saiu)).toContain('modelo: Loja Centro | Coifa e duto: 1 orçamento chegou');
      const doDuto = (await avisosDe(r.t)).find((x) => x.titulo === 'Loja Centro · Coifa e duto: 1 orçamento chegou');
      const toca = async (): Promise<unknown[]> => {
        const de0 = b.ditas.length;
        return [await avisos.mostrarPeloToque(doDuto.id, b.quemFala(r.gil)), ...textos(b.ditas.slice(de0)).map((x) => /R\$ 980,00/.test(x))];
      };
      const naCaixa = async (): Promise<string[]> => (await paraVoce.daTela(r.gil.u, {})).itens.filter((x) => x.area === 'Manutenção' && x.titulo.includes('orçamento')).map((x) => claro(x.porque ?? ''));
      expect(await toca()).toEqual([true, true]);
      expect((await naCaixa()).some((x) => x.includes('R$ 980,00'))).toBe(true);

      await b.comOPerfil(r.gil, { manutencao: true, checklist: true });
      expect([await toca(), await naCaixa()]).toEqual([[false], []]);
      await b.comOPerfil(r.gil, { manutencao: true, checklist: true, ver_financeiro: true });
      expect(await toca()).toEqual([true, true]);
      await b.n.mudarOsAjustes(r.ana, { lojaId: r.centro, gerenteVeValor: false });
      await volta(r.t, '2027-01-28 09:06');
      expect([await toca(), await naCaixa()]).toEqual([[false], []]);
    });
  });

  it('a leitura que cai deixa os avisos como estão e não repete mensagem; com ela de volta, tudo segue', async () => {
    const r = await manha();
    expect(await volta(r.t, '2027-01-28 08:30')).toHaveLength(4);
    const antes = await avisosDe(r.t);
    // Uma empresa que não se lê, e a lista das empresas que não se lê.
    for (const [tabela, quando] of [['aparelho_anotacao', '2027-01-28 08:36'], ['aparelho', '2027-01-29 00:01']] as const) {
      expect([tabela, await b.n.semLer(tabela, () => volta(r.t, quando))]).toEqual([tabela, []]);
      expect((await avisosDe(r.t)).map((x) => [x.situacao, x.titulo, x.detalhe, x.entregas])).toEqual(antes.map((x) => ['aberto', x.titulo, x.detalhe, x.entregas]));
    }
    const log = b.n.registros.join('\n');
    expect(log).toMatch(/manutenção: não/);
    for (const dado of ['batata', 'Ana Prado', PROTOCOLO, r.t]) expect(log).not.toContain(dado);
    expect((await volta(r.t, '2027-01-29 09:00')).some((d) => d.texto.includes('ninguém veio olhar'))).toBe(true);
  });

  it('o toque espera o PIN da sessão, respeita o perfil de agora e diz quando não deu, sem dado no log', async () => {
    const r = await casa();
    const queda = await b.n.quedaDoServidor(r.t, r.centro, ms('2027-01-26 21:32'), ms('2027-01-26 21:51'));
    const [daMarina] = a(r.marina, await volta(r.t, '2027-01-26 21:55'));
    const naoFoi = b.botao(daMarina, 'Não foi luz');
    const semResposta = async () => expect(await b.n.q(`select resposta from queda_de_luz where id = $1`, [queda])).toEqual([{ resposta: null }]);

    await b.n.q(`insert into mister_conversa_config (tenant_id, pin_a_cada_h) values ($1, 12)`, [r.t]);
    expect(textos(await b.toca(r.marina, naoFoi))[0]).toMatch(/PIN/);
    await semResposta();
    await b.n.q(`delete from mister_conversa_config where tenant_id = $1`, [r.t]);

    await b.comOPerfil(r.marina, { checklist: true });
    expect(textos(await b.toca(r.marina, naoFoi))).toEqual([A.naoESeu]);
    await b.comOPerfil(r.marina, { checklist: true, manutencao: true });

    b.conversa.comAArea = false;
    expect(textos(await b.toca(r.marina, naoFoi))).toEqual([T.indisponivel]);
    b.conversa.comAArea = true;
    expect(textos(await b.n.semLer('queda_de_luz', () => b.toca(r.marina, naoFoi)))).toEqual([A.falhou]);
    await semResposta();
    const log = b.n.registros.join('\n');
    expect(log).toMatch(/o botão "naofoi" do aviso [0-9a-f-]{36} não foi tratado/);
    for (const dado of ['Marina', b.telefoneDe(r.marina)]) expect(log).not.toContain(dado);

    expect(textos(await b.toca(r.marina, naoFoi))[0]).toMatch(/^Guardado/);
    // Um botão que não existe, ou o de outro aviso, ninguém trata.
    await expect(b.toca(r.marina, naoFoi.replace('naofoi', 'desligar'))).rejects.toThrow('ninguém cuidou do botão');
  });

  it('em "Para você": o prazo, o que acontece sem resposta e só os botões que gravam; a outra loja não vê, e o toque responde na tela', async () => {
    const r = await manha();
    await b.n.quedaDoServidor(r.t, r.centro, ms('2027-01-27 20:10'), ms('2027-01-27 20:25'));
    await volta(r.t, '2027-01-28 08:30');
    const cartoes = async (p: Pessoa) => (await paraVoce.daTela(p.u, {})).itens;
    const daMarina = await cartoes(r.marina);
    const [daLuz, daQueda] = ['a vistoria é hoje', 'ficou sem sinal'].map((x) => daMarina.find((c) => c.titulo.includes(x))!);
    expect(daLuz).toMatchObject({ situacao: 'espera', area: 'Manutenção', obrigatorio: false, ate: '2027-01-28', semResposta: 'amanhã o caso conta como se ninguém tivesse vindo' });
    expect(daLuz.botoes.map((x) => x.titulo)).toEqual(['Vieram', 'Ninguém veio']);
    expect(daLuz.porque).not.toContain(CONTINUE);
    // "Um não ligou" só pergunta à conversa: na tela, vira o lugar de continuar.
    expect(daQueda.botoes.map((x) => x.titulo)).toEqual(['Nada parou', 'Não foi luz']);
    expect(daQueda.porque).toMatch(new RegExp(`${CONTINUE.replace('.', '\\.')}$`));
    expect(await cartoes(r.paulo)).toEqual([]);

    const { respostas } = await paraVoce.tocar(r.marina.u, daQueda.id, daQueda.botoes[0].id);
    expect(textos(respostas as any)).toEqual(['Guardado: nenhum aparelho parou.']);
    expect((await cartoes(r.ana)).filter((c) => c.situacao === 'espera').map((c) => c.titulo)).toEqual([daLuz.titulo]);
  });

  it('pela conexão por QR Code vai sem botão, com o lugar de continuar; e está ligado na volta de verdade, com as outras fontes', async () => {
    const r = await manha();
    b.conversa.provedor = 'evolution';
    const agora = new Date(b.n.agora('2027-01-28 08:30'));
    const daqui = (await inteiro.situacoes([r.t], agora)).filter((s) => s.tipo.startsWith('manutencao_') && s.tipo !== 'manutencao_na_hora');
    expect(daqui).toEqual([expect.objectContaining({ tenantId: r.t, unidadeId: r.centro, tipo: 'manutencao_luz', chave: `caso:${r.caso}:vistoria:2027-01-28` })]);
    const saiu = (await volta(r.t, '2027-01-28 08:30', inteiro)).filter((d) => d.texto.startsWith('🔌'));
    expect(quem(r, saiu)).toEqual(['ana', 'marina', 'bia', 'gil']);
    for (const d of saiu) {
      expect(d.botoes ?? []).toEqual([]);
      expect(d.texto.endsWith(`\n\n${CONTINUE}`)).toBe(true);
    }
  });
});
