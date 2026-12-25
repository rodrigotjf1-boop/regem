import type { AuthUser } from '../../auth/auth-user';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { hojeISO, somarDias } from '../../common/data';
import { IaEmpresaService } from '../ia/ia-empresa.service';
import { lerAvisosAbertosDaLoja } from '../mister/avisos-na-tela.service';
import { MisterController } from '../mister/mister.controller';
import { MisterAvisosConfigService } from '../mister/mister-avisos-config.service';
import { MisterAvisosHistoricoService } from '../mister/mister-avisos-historico.service';
import { RESPONDA_NA_TELA } from '../mister/mister-avisos-notas-compra';
import { textoDoAviso } from '../mister/mister-avisos.regras';
import { MisterAvisosService } from '../mister/mister-avisos.service';
import type { QuemTocou } from '../mister/mister-entrada.service';
import { MisterFerramentasService } from '../mister/mister-ferramentas.service';
import { MisterGuardadosService } from '../mister/mister-guardados.service';
import { MisterParaVoceService } from '../mister/mister-para-voce.service';
import { MisterPreferenciaService } from '../mister/mister-preferencia.service';
import { MisterPropostasService } from '../mister/mister-propostas.service';
import { MisterRecebiveisAvisosService } from '../mister/mister-recebiveis-avisos.service';
import { MisterRelatoriosConfigService } from '../mister/mister-relatorios-config.service';
import { MisterTravasService } from '../mister/mister-travas.service';
import { ConciliacaoMisterService } from './conciliacao-mister.service';
import { montarConciliacao, URL_PG, type Casa } from './conciliacao-pg.teste-spec';
import { mesAnterior, mesDe, primeiroDiaDoMes } from './conciliacao.regras';
import { mesEscrito } from './conciliacao.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONCILIAÇÃO NA CONVERSA DO MISTER contra o Postgres (fase CN5), com os serviços de verdade dos dois lados; de mentira, só o WhatsApp
// e a IA. O que se prova dos avisos: um por recebível, com o texto do código e só ao presidente, também no toque do modelo, no aviso
// adiado, em "Para você" e no Histórico, com o acesso de AGORA; e, com a conciliação desligada, nada.
// Sem TEST_PG_URL fica pulada. Dados inventados, com as datas contadas a partir de hoje.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('⚠️  TEST_PG_URL ausente — conciliacao-na-conversa-pg.spec PULADO');
jest.setTimeout(180_000);

/** As do Mister que faltam ao arreio da conciliação. */
const DO_MISTER = [
  '418_mister_perguntas.sql', '419_mister_avisos.sql', '424_mister_avaliacao.sql', '440_mister_conversa_config.sql', '446_mister_aviso_valores.sql', '472_mister_regra.sql', '476_mister_sessao_pin.sql',
  '478_mister_padrao.sql', '484_mister_aparelho.sql', '507_mister_pin_falado.sql', '592_mister_diario.sql', '595_mister_para_voce.sql',
];
const DIA = hojeISO();
const em = (dias: number): string => somarDias(DIA, dias);
const as = (hhmm: string, dias = 0): Date => new Date(`${em(dias)}T${hhmm}:00-03:00`);

interface Dita { para: string; texto: string; botoes?: { id: string; titulo: string }[]; link?: { titulo: string; url: string }; modelo?: string }
const titulos = (d: { botoes?: { titulo: string }[] }): string[] => (d.botoes ?? []).map((x) => x.titulo);

/** A volta de verdade só com a fonte da conciliação: as outras leem dezenas de tabelas que este schema não tem. */
class AvisosDaConciliacao extends MisterAvisosService {
  fonte!: MisterRecebiveisAvisosService;
  override situacoes(soEmpresas?: string[], agora: Date = new Date()) {
    return this.fonte.situacoes(soEmpresas, agora);
  }
}

descrever('A conciliação na conversa do Mister (Postgres)', () => {
  const b = montarConciliacao('conc_conversa', { mais: DO_MISTER });
  const mister = { qr: false };
  const ditas: Dita[] = [];
  const pediramAIA = jest.fn();
  let porta: ConciliacaoMisterService;
  let avisos: AvisosDaConciliacao;
  let paraVoce: MisterParaVoceService;
  let guardados: MisterGuardadosService;
  let preferencia: MisterPreferenciaService;
  const telefones = new Map<string, string>();
  const tel = (u: AuthUser): string => telefones.get(u.colaboradorId)!;

  beforeAll(async () => {
    await b.subir();
    const { db, auditoria } = b;
    const modulos = { ativo: async () => true } as any;
    const numero = {
      semJanela: async () => mister.qr,
      ler: async () => ({ ligado: true, provedor: mister.qr ? 'evolution' : 'oficial' }),
      enviar: async (para: string, m: Omit<Dita, 'para'>) => void ditas.push({ para, ...m }),
      enviarModelo: async (para: string, modelo: { nome: string }, partes: string[]) => void ditas.push({ para, texto: partes.join(' · '), modelo: modelo.nome }),
      // Como o de verdade: o que iria para o celular de quem está na tela volta para a tela.
      comEco: async (para: string, fazer: () => Promise<unknown>) => {
        const de = ditas.length;
        const valor = await fazer();
        const novas = ditas.splice(de);
        ditas.push(...novas.filter((d) => d.para !== para));
        return { valor, respostas: novas.filter((d) => d.para === para) };
      },
    } as any;
    const donos = new Map<string, (id: string, quem: QuemTocou) => Promise<boolean>>();
    const donoDe = (id: string) => [...donos.entries()].find(([prefixo]) => id.startsWith(prefixo))?.[1];
    const entrada = {
      registrarBotao: (prefixo: string, f: (id: string, quem: QuemTocou) => Promise<boolean>) => void donos.set(prefixo, f),
      registrarToque: () => undefined, misterParado: async () => false, ehBotaoDaTela: (id: string) => !!donoDe(id),
      tocarPelaTela: async (id: string, quem: QuemTocou) => (await donoDe(id)?.(id, quem)) ?? false,
    } as any;
    // A IA que escreve os avisos, ligada em todos os grupos: os da conciliação não passam por ela.
    const ia = { pedir: pediramAIA } as any;
    const conversa = { daEmpresa: async () => ({ avisosEscritos: ['loja', 'servidor', 'fiscal', 'mister'], perfil: 'direto', jeito: null }) } as any;

    porta = new ConciliacaoMisterService(db, b.leituras, b.taxas, b.decisoes);
    const ferramentas: MisterFerramentasService = new (MisterFerramentasService as any)(db, modulos, ...Array(9).fill({}));
    const config = new MisterAvisosConfigService(db, auditoria);
    preferencia = new MisterPreferenciaService(db);
    const travas = new MisterTravasService(db, numero, entrada, preferencia);
    const propostas = new MisterPropostasService(db, numero, entrada, undefined, auditoria, modulos);
    avisos = new AvisosDaConciliacao(db, config, numero, modulos, undefined, undefined, entrada, propostas, undefined, ia, conversa, undefined, travas);
    avisos.fonte = new MisterRecebiveisAvisosService(db, { get: () => porta } as any);
    paraVoce = new MisterParaVoceService(db, ferramentas, preferencia, avisos, config, new MisterRelatoriosConfigService(db, auditoria), propostas, entrada, numero, auditoria, new IaEmpresaService(db));
    guardados = new MisterGuardadosService(db, ferramentas, paraVoce, avisos, numero, travas, preferencia, propostas, entrada);
    for (const s of [propostas, travas, guardados]) s.onModuleInit();
  });
  afterAll(() => b.descer());
  beforeEach(() => {
    process.env.CONCILIACAO = '1';
    mister.qr = false;
    ditas.length = 0;
  });
  afterEach(() => jest.restoreAllMocks());

  // ── quem é quem ──

  /** Uma empresa de duas lojas, com o extrato até ontem. O presidente é das duas; o gerente vê o Financeiro e os valores. */
  async function empresa(de = em(-40)): Promise<{ c: Casa; gerson: AuthUser }> {
    const c = await b.novaEmpresa({ extrato: false });
    await c.extrato(c.centro, '4821', de, em(-1));
    await c.extrato(c.norte, '7730', de, em(-1));
    const gerson = await c.pessoa('Gerson', 'gerente', true);
    await b.q(`update colaborador set unidade_id = null where id = $1`, [c.paulo.colaboradorId]);
    await b.q(
      `with p as (insert into perfil_acesso (tenant_id, nome, nivel, login_web, permissoes) values ($1, 'Gerente', 'gerente', true, '{"financeiro": true, "ver_financeiro": true}') returning id)
       update colaborador set perfil_acesso_id = (select id from p) where id = $2`,
      [c.t, gerson.colaboradorId],
    );
    for (const u of [c.paulo, gerson]) telefones.set(u.colaboradorId, await b.ligarAoMister(u));
    await escreveuHaPouco(c);
    return { c, gerson };
  }
  /** A última mensagem que cada um mandou ao Mister: dentro das 24 horas, o aviso vai inteiro. */
  const escreveuHaPouco = (c: Casa, agora = as('09:55')) => b.q(`update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1`, [c.t, agora]);

  /** O repasse que não caiu, a taxa acima do combinado, o Pix devolvido por golpe e o repasse retido. Devolve a chave de cada um. */
  async function comOsQuatro(c: Casa): Promise<{ naoCaiu: string; taxa: string; golpe: string; retido: string }> {
    const semana = await c.semana99(c.norte, { saque: em(-10), de: em(-19), ate: em(-13), valor: 120_689, linhas: [{ refeicao: 144_000, comissao: -15_696, taxa: -4_608, promo: -3_007 }] });
    await c.combinado(c.centro, 'credito', 249, 30, em(-90));
    await c.informado(c.centro, {
      canal: 'maq', modalidade: 'credito', de: em(-38), ate: em(-38), previsto: em(-8), pedidos: 10, bruto: 1_840_000, valor: 1_788_664, taxa: 279, partes: [['taxa', 'Taxa da maquininha', 51_336]],
    });
    await c.lancamento(c.centro, em(-8), 1_788_664, 'CRED MAQUININHA', { fonte: 'maquininha' });
    const pedido = await c.pedido(c.centro, 'cardapio', em(-21), 86.5, { numero: '1187', pix: true, entregue: em(-21) });
    const { chave: golpe } = await b.decisoes.marcarGolpe(c.paulo, { pedidoId: pedido, devolvidoEm: em(-3) });
    // Marcado à mão ontem: no dia em que marca, a pessoa está com ele na tela.
    await b.q(`update conciliacao_marca set criado_em = criado_em - interval '1 day' where tenant_id = $1`, [c.t]);
    const retido = await c.informado(c.norte, {
      canal: 'ifood', de: em(-9), ate: em(-3), previsto: em(-2), pedidos: 41, bruto: 268_000, valor: 235_696, retido: 235_696, motivo: 'um contrato de crédito ligado ao CNPJ',
      partes: [['comissao', 'Comissão do iFood', 32_304]],
    });
    return { naoCaiu: `99:${semana}`, taxa: `maq:${c.centro}:${mesDe(em(-8))}:credito`, golpe: golpe!, retido: `inf:${retido}` };
  }
  const dosAvisos = (c: Casa) =>
    b.q(`select id::text as id, tipo, chave, unidade_id::text as "unidadeId", situacao, titulo, detalhe, dados, entregas from mister_aviso where tenant_id = $1 order by aberto_em, id`, [c.t]);
  const volta = (c: Casa, agora = as('10:00')) => avisos.volta([c.t], agora);
  const quem = (c: Casa, u: AuthUser, nivel = u.categoria): QuemTocou =>
    ({ telefone: tel(u), wamid: 'wamid.teste', vinculos: [{ tenantId: c.t, colaboradorId: u.colaboradorId, unidadeId: null, nivel, empresa: 'Teste' }] }) as any;
  const cartoes = async (u: AuthUser): Promise<any[]> => (await paraVoce.daTela(u, {})).itens;
  /** O presidente passa a gerente da Loja Centro. */
  const virouGerente = (c: Casa, gerson: AuthUser) =>
    b.q(
      `update colaborador c set funcao_id = g.funcao_id, unidade_id = g.unidade_id, perfil_acesso_id = g.perfil_acesso_id from colaborador g where g.id = $2 and c.id = $1`,
      [c.paulo.colaboradorId, gerson.colaboradorId],
    );

  // ── os avisos ──

  describe('os avisos', () => {
    it('um por recebível, só ao presidente e com o texto do código; a volta seguinte não repete', async () => {
      const { c, gerson } = await empresa();
      const chaves = await comOsQuatro(c);
      expect(await volta(c)).toMatchObject({ situacoes: 4, abertos: 4, entregas: 4, resolvidos: 0 });
      const abertos = await dosAvisos(c);
      expect(new Map(abertos.map((a) => [a.tipo, a.chave]))).toEqual(
        new Map([
          ['conciliacao_nao_caiu', `nao_caiu:${chaves.naoCaiu}`],
          ['conciliacao_taxa', `taxa:${chaves.taxa}`],
          ['conciliacao_golpe', `golpe:${chaves.golpe}`],
          ['conciliacao_retido', `retido:${chaves.retido}`],
        ]),
      );
      expect(ditas.map((d) => d.para)).toEqual(Array(4).fill(tel(c.paulo)));
      expect(ditas.map((d) => d.texto).sort()).toEqual(abertos.map((a) => textoDoAviso(a)).sort());
      expect(pediramAIA).not.toHaveBeenCalled();
      const dito = (parte: string) => ditas.filter((d) => d.texto.includes(parte));
      for (const [valor, botoes] of [
        ['R$ 1.206,89', ['Texto para a 99', 'Ver na tela', 'Agora não']],
        ['R$ 55,20 a mais', ['Montar o texto', 'Ver na tela', 'Agora não']],
        ['R$ 86,50', ['Texto para contestar', 'Ver na tela', 'Agora não']],
        ['R$ 2.356,96', ['Reconheço', 'Não reconheço', 'Ver na tela']],
      ] as [string, string[]][]) {
        expect(dito(valor)).toHaveLength(1);
        expect(titulos(dito(valor)[0])).toEqual(botoes);
      }
      expect(dito('R$ 1.206,89')[0].texto).toContain('O repasse da 99 da Loja Norte não caiu');

      ditas.length = 0;
      expect(await volta(c, as('10:01'))).toMatchObject({ situacoes: 4, abertos: 0, lembrados: 0, escalados: 0, resolvidos: 0, entregas: 0 });
      expect(ditas).toEqual([]);

      // Em "Para você", só para ele, na área Financeiro; "Agora não" já é da tela.
      const [doPaulo, doGerson] = [await cartoes(c.paulo), await cartoes(gerson)];
      expect(doPaulo.map((x) => [x.tipo, x.area, x.obrigatorio])).toEqual(expect.arrayContaining(abertos.map((a) => [a.tipo, 'Financeiro', a.tipo === 'conciliacao_retido'])));
      expect(doPaulo).toHaveLength(4);
      expect(doPaulo.flatMap(titulos)).not.toContain('Agora não');
      expect(doPaulo.find((x) => x.tipo === 'conciliacao_golpe')).toMatchObject({ semResposta: 'passado o prazo, não dá mais para contestar' });
      expect(doGerson).toEqual([]);

      // O Histórico tem os quatro, e a rota dele é só do presidente.
      const lidos = await new MisterAvisosHistoricoService(b.db).historico(c.t, { dias: 1, grupo: 'Documentos e dinheiro' });
      expect(lidos.avisos.map((x) => x.titulo).sort()).toEqual(abertos.map((a) => a.titulo).sort());
      expect(Reflect.getMetadata(ROLES_KEY, MisterController.prototype.historicoDosAvisos)).toEqual(['presidente']);
    });

    it('fora das 24 horas vai o modelo, sem valor nenhum; o toque traz o aviso, e só a quem ainda é presidente', async () => {
      const { c, gerson } = await empresa();
      await comOsQuatro(c);
      await escreveuHaPouco(c, as('09:00', -2));
      await volta(c);
      expect(ditas.map((d) => [d.para, d.modelo])).toEqual(expect.arrayContaining([[tel(c.paulo), 'mister_aviso']]));
      expect(ditas).toHaveLength(4);
      expect(ditas.map((d) => d.texto).join(' ')).not.toContain('R$');
      const [doRepasse] = (await dosAvisos(c)).filter((a) => a.tipo === 'conciliacao_nao_caiu');

      ditas.length = 0;
      expect(await avisos.mostrarPeloToque(doRepasse.id, quem(c, c.paulo))).toBe(true);
      expect(ditas).toEqual([expect.objectContaining({ para: tel(c.paulo), texto: textoDoAviso(doRepasse) })]);
      expect(titulos(ditas[0])).toEqual(['Texto para a 99', 'Ver na tela', 'Agora não']);

      ditas.length = 0;
      await virouGerente(c, gerson);
      expect(await avisos.mostrarPeloToque(doRepasse.id, quem(c, c.paulo, 'gerente'))).toBe(false);
      expect(ditas).toEqual([]);
    });

    it('o "agora não" volta no dia combinado, se ainda for do presidente; quem virou gerente não vê nem recebe', async () => {
      const { c, gerson } = await empresa();
      await comOsQuatro(c);
      await volta(c);
      const abertos = await dosAvisos(c);
      const adiar = (tipo: string, dias: number) => preferencia.calar(c.paulo, { escopo: 'caso', alvo: abertos.find((a) => a.tipo === tipo)!.id, motivo: 'agora_nao', ate: as('08:30', dias) });
      await adiar('conciliacao_nao_caiu', 3);
      await adiar('conciliacao_taxa', 4);
      await escreveuHaPouco(c, as('08:00', 3));
      ditas.length = 0;
      expect((await guardados.volta(as('08:29', 3), c.t)).voltaram).toBe(0);
      expect((await guardados.volta(as('08:31', 3), c.t)).voltaram).toBe(1);
      expect(ditas).toHaveLength(1);
      expect(ditas[0].texto).toMatch(/^Você pediu para eu voltar a falar disto:[\s\S]*O repasse da 99 da Loja Norte não caiu/);
      expect(titulos(ditas[0])).toEqual(['Texto para a 99', 'Ver na tela', 'Agora não']);

      ditas.length = 0;
      await virouGerente(c, gerson);
      await escreveuHaPouco(c, as('08:00', 4));
      expect((await guardados.volta(as('08:31', 4), c.t)).voltaram).toBe(0);
      expect(ditas).toEqual([]);
      expect(await cartoes(c.paulo)).toEqual([]);
      expect(await paraVoce.contagem(c.paulo)).toEqual({ espera: 0 });
    });

    it('a pessoa respondeu na tela: fecha calado; desfez a resposta: é o mesmo aviso, sem outra mensagem', async () => {
      const { c } = await empresa();
      const { naoCaiu } = await comOsQuatro(c);
      await volta(c);
      const doRepasse = async () => (await dosAvisos(c)).filter((a) => a.tipo === 'conciliacao_nao_caiu');
      const [antes] = await doRepasse();
      ditas.length = 0;
      await b.decisoes.anotar(c.paulo, { mes: antes.dados.mes, chave: naoCaiu, tipo: 'perguntei' });
      expect(await volta(c, as('10:05'))).toMatchObject({ situacoes: 3, resolvidos: 1, entregas: 0 });
      expect((await doRepasse()).map((a) => a.situacao)).toEqual(['resolvido']);
      await b.decisoes.anotar(c.paulo, { mes: antes.dados.mes, chave: naoCaiu, tipo: 'perguntei', tirar: true });
      expect(await volta(c, as('10:10'))).toMatchObject({ situacoes: 4, abertos: 0, lembrados: 0, entregas: 0 });
      expect((await doRepasse()).map((a) => [a.id, a.situacao])).toEqual([[antes.id, 'aberto']]);
      expect(ditas).toEqual([]);
    });

    it('o que não deu para ler fica como estava; com a conciliação desligada, os abertos fecham calados e nada sai', async () => {
      const { c } = await empresa();
      await comOsQuatro(c);
      await volta(c);
      const antes = (await dosAvisos(c)).map((a) => [a.id, a.situacao, a.titulo]);
      ditas.length = 0;
      jest.spyOn(porta, 'paraOMister').mockResolvedValueOnce({ retratos: [], naoLidas: [c.t] }).mockRejectedValueOnce(new Error('sem conexão'));
      for (const hora of ['10:01', '10:02']) expect(await volta(c, as(hora))).toMatchObject({ situacoes: 4, abertos: 0, resolvidos: 0, entregas: 0 });
      expect((await dosAvisos(c)).map((a) => [a.id, a.situacao, a.titulo])).toEqual(antes);

      delete process.env.CONCILIACAO;
      expect(await volta(c, as('10:03'))).toMatchObject({ situacoes: 0, resolvidos: 4, entregas: 0 });
      expect(await cartoes(c.paulo)).toEqual([]);
      expect(ditas).toEqual([]);
    });

    it('o mês que bateu convida a fechar, com os números dele; fechado, o convite some', async () => {
      const mes = mesAnterior(mesDe(DIA));
      const { c } = await empresa(primeiroDiaDoMes(mes));
      await c.semana99(c.centro, { saque: `${mes}-15`, de: `${mes}-05`, ate: `${mes}-11`, valor: 162_646, linhas: [{ refeicao: 194_000, comissao: -21_146, taxa: -6_208, promo: -4_000 }] });
      await c.lancamento(c.centro, `${mes}-15`, 162_646, 'PIX RECEBIDO 99FOOD', { fonte: '99' });
      expect(await volta(c)).toMatchObject({ situacoes: 1, abertos: 1, entregas: 1 });
      expect(ditas[0].texto).toContain('1 recebível: R$ 1.626,46 deviam cair e caíram.');
      expect(ditas[0].texto).toContain(`Quer fechar ${mesEscrito(mes)}, nas 2 lojas?`);
      expect(titulos(ditas[0])).toEqual([`Fechar ${mesEscrito(mes)}`, 'Ver na tela', 'Agora não']);

      const { versao } = await b.leituras.mes(c.paulo, null, { mes });
      await b.decisoes.fechar(c.paulo, mes, { versao, pin: '730951' });
      ditas.length = 0;
      expect(await volta(c, as('10:05'))).toMatchObject({ situacoes: 0, resolvidos: 1, entregas: 0 });
      expect(ditas).toEqual([]);
    });

    it('pela conexão por QR Code vai sem botão, com o lugar de responder', async () => {
      const { c } = await empresa();
      await comOsQuatro(c);
      mister.qr = true;
      await volta(c);
      expect(ditas).toHaveLength(4);
      for (const d of ditas) {
        expect(d.botoes).toBeUndefined();
        expect(d.texto.endsWith(RESPONDA_NA_TELA)).toBe(true);
      }
    });

    it('a quem parou os avisos, só o retido: na tela dele e no suporte da DMS, com o título e mais nada', async () => {
      const { c } = await empresa();
      await comOsQuatro(c);
      await b.q(`update mister_vinculo set pausado_em = now() where tenant_id = $1`, [c.t]);
      await volta(c);
      expect(ditas).toEqual([]);
      const naTela = (nivel: string | null) => Promise.all([c.centro, c.norte].map((l) => lerAvisosAbertosDaLoja(b.db, c.t, l, nivel))).then((l) => l.flat().map((a) => a.tipo));
      expect(await naTela('presidente')).toEqual(['conciliacao_retido']);
      for (const nivel of ['gerente', 'supervisao', 'execucao', null]) expect(await naTela(nivel)).toEqual([]);
      const [{ id }] = (await dosAvisos(c)).filter((a) => a.tipo === 'conciliacao_retido');
      const noSuporte = (await new MisterAvisosHistoricoService(b.db).paraOSuporte({})).avisos.filter((x) => x.id === id);
      expect(noSuporte).toEqual([expect.objectContaining({ empresa: 'Rede de Teste', loja: 'Loja Norte', aviso: 'O iFood reteve um repasse da Loja Norte' })]);
      expect(JSON.stringify(noSuporte)).not.toContain('R$');
    });
  });
});
