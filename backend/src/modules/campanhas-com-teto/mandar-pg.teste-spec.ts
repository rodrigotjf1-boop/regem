import { randomUUID } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PIN_ERRADOS_NO_DIA } from '../mister/mister-pin-falado';
import { situacoesDasCampanhasNaVolta } from '../mister/mister-avisos-campanhas.leitura';
import { AGORA, HOJE, naLoja, recusaDe, type BancoDasCampanhas, type LojaDoTeste, type QuemMexe } from './banco-das-campanhas.teste-spec';
import { TENTATIVAS_DO_PIN } from './campanha-pin.service';
import type { OrdemDeMandar } from './mandar.service';
import { pecas, Semente, type Gente, type Pecas } from './semente-das-campanhas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "ENVIAR N" no banco de verdade: a lista refeita na hora, o PIN, o teto que não passa e a desistência.

const PIN = '482615';
const UMA = 3217;
const agora = AGORA.getTime();
const TEXTO = 'Quinta tem costela no bafo.';
const SAI = naLoja(HOJE, '17:30');

export function provaDeMandar(banco: BancoDasCampanhas): void {
  const { T } = banco;
  let quem: QuemMexe;
  let s: Semente;
  let p: Pecas;

  beforeEach(async () => {
    s = new Semente(banco);
    p = pecas(banco);
  });
  /** O presidente com o PIN, o teto de R$ 300,00 e o modelo aprovado. */
  const pronto = async (centavos = 30000) => {
    quem = await banco.quemMexe();
    await banco.comPin(quem.presidente, PIN);
    await banco.comTeto(centavos);
    await s.modelo();
  };
  const escrita = async (texto = TEXTO, loja: LojaDoTeste | null = null): Promise<string> =>
    (await p.decidir.pedirNova(quem.presidente, null, { pedido: randomUUID(), texto, lojaId: loja?.id ?? null }, agora)).id;
  const ver = (id: string): Promise<any> => p.propostas.uma(quem.presidente, null, id, agora);
  /** Manda como a tela: com a versão e a quantidade que ela mostrou. */
  const mandar = async (id: string, o: Partial<OrdemDeMandar> = {}, quando = agora) => {
    const v = o.versao && o.quantos ? null : await ver(id);
    return p.mandar.mandar(quem.presidente, null, id, { pedido: randomUUID(), versao: v?.versao, quantos: v?.quem.recebem, frase: `enviar ${v?.numero ?? 1}`, pin: PIN, ...o }, quando);
  };
  const envios = async (id: string): Promise<{ telefone: string; status: string }[]> =>
    banco.q(`select e.telefone, e.status from campanha_envio e join campanha_proposta p on p.campanha_id = e.campanha_id where p.id = $1 order by e.telefone`, [id]);
  const quantos = async (id: string) => {
    const lidos = await envios(id);
    const n = (st: string) => lidos.filter((e) => e.status === st).length;
    return { recebem: n('pendente'), controle: n('controle'), total: lidos.length };
  };
  const situacao = async (id: string) => (await banco.q(`select situacao, versao from campanha_proposta where id = $1`, [id]))[0];
  const nadaSaiu = async (id: string) => {
    expect([(await situacao(id)).situacao, await envios(id), (await banco.mes())?.marcado]).toEqual(['esperando', [], 0]);
    expect((await banco.q(`select count(*)::int as n from campanha where tenant_id = $1`, [T]))[0].n).toBe(0);
  };

  describe('mandar a campanha', () => {
    it('os 222 do desenho: 200 recebem, 22 ficam sem receber, e o lugar no teto fica guardado', async () => {
      await pronto();
      await s.gente(222);
      const id = await escrita();
      expect(await mandar(id)).toEqual({ marcada: true, id, quantos: 200, saiEm: Date.parse(SAI), versao: 2 });
      expect(await quantos(id)).toEqual({ recebem: 200, controle: 22, total: 222 });
      expect(await banco.mes()).toMatchObject({ usado: 0, marcado: 200 * UMA });
      const [c] = await banco.q(`select segmento, status, template_nome, template_vars, instancia_tipo, inicia_em, termina_em from campanha where tenant_id = $1`, [T]);
      expect(c).toMatchObject({ segmento: 'proposta', status: 'enviando', template_nome: 'oferta_da_loja', template_vars: { '1': 'nome', '2': TEXTO }, instancia_tipo: 'marketing' });
      expect([c.inicia_em, c.termina_em].map((x) => new Date(x).toISOString())).toEqual([SAI, naLoja(HOJE, '22:00')]);
      // Na tela ela está marcada, com o mesmo custo, e o teto a mostra.
      const t = await p.propostas.tela(quem.presidente, null, agora);
      expect(t.campanhas).toEqual([expect.objectContaining({ sit: 'marcada', quantos: 200, custo: 6434 })]);
      expect(t.teto).toMatchObject({ saiu: 0, marcado: 6434, cabe: 23566, comAsPropostas: null, partes: [{ nome: TEXTO.slice(0, -1), mensagens: 200, centavos: 6434, marcada: true }] });
      expect((await banco.q(`select detalhe from audit_log where tenant_id = $1 and acao = 'campanha_marcada'`, [T]))[0].detalhe).toMatchObject({ pessoas: 200, numero: 1 });
    });

    it('quem pediu SAIR e quem recebeu outra oferta depois de a tela abrir não recebem, e ninguém entra além de quantos ela mostrou', async () => {
      await pronto();
      const gente = await s.gente(40);
      const id = await escrita();
      const aTela = await ver(id);
      expect([aTela.quem.recebem, aTela.quem.controle]).toEqual([36, 4]);
      const [saiu, marcouNoCadastro, recebeuOutra] = gente;
      await s.sair(saiu);
      await banco.q(`update cliente set opt_out_marketing = true where id = $1`, [marcouNoCadastro.id]);
      await s.jaRecebeu([recebeuOutra], '2027-04-11');
      await s.gente(30, { dia: '2027-04-11' });
      expect(await mandar(id, { versao: aTela.versao, quantos: aTela.quem.recebem, frase: 'enviar 1' })).toMatchObject({ quantos: 36 });
      const foram = await envios(id);
      expect(await quantos(id)).toMatchObject({ recebem: 36, controle: 4 });
      for (const fora of [saiu, marcouNoCadastro, recebeuOutra]) expect(foram.map((e) => e.telefone)).not.toContain(fora.telefone);
    });

    it('SAIR depois de marcada, antes da hora: também não recebe', async () => {
      await pronto();
      const gente = await s.gente(6);
      const id = await escrita();
      await mandar(id);
      const vai = (await envios(id)).filter((e) => e.status === 'pendente');
      const [saiu] = vai;
      await s.sair(gente.find((g) => g.telefone === saiu.telefone)!);
      // O banco vive hoje, e o desenho em 2027: para ele, a hora chegou.
      await banco.q(`update campanha set inicia_em = least(now(), $2) - interval '1 minute', termina_em = null where tenant_id = $1`, [T, AGORA]);
      await p.zap.volta(8);
      expect(p.zap.saidas.map((x) => x.para).sort()).toEqual(vai.filter((e) => e !== saiu).map((e) => `55${e.telefone}`).sort());
      expect(p.zap.saidas[0]).toMatchObject({ modelo: 'oferta_da_loja', params: [expect.stringContaining('Cliente'), TEXTO] });
      // O lugar de quem saiu volta para o teto.
      expect(await banco.mes()).toMatchObject({ usado: (vai.length - 1) * UMA, marcado: 0 });
    });

    it('com o teto quase no fim, vai só o que cabe, e a soma nunca passa dele', async () => {
      await pronto(1000);
      await s.gente(100);
      const id = await escrita();
      expect((await ver(id)).quem).toMatchObject({ recebem: 18, naoCabem: 80, controle: 2 });
      await mandar(id);
      expect(await banco.mes()).toMatchObject({ teto: 100000, marcado: 18 * UMA });
    });

    it('duas campanhas disputam os últimos reais ao mesmo tempo: uma é marcada, a outra não, e o teto não passa', async () => {
      await pronto(1000);
      await s.gente(20);
      await s.gente(20, { loja: banco.norte });
      const [a, b] = [await escrita(TEXTO, banco.centro), await escrita('Sexta tem rodízio.', banco.norte)];
      const [va, vb] = [await ver(a), await ver(b)];
      expect([va.quem.recebem, vb.quem.recebem]).toEqual([18, 18]);
      const ordem = (v: any) => () => mandar(v.id, { versao: 1, quantos: 18, frase: `enviar ${v.numero}` });
      const fins = await banco.cruzando(`select 1 as ok from campanha_teto_mes where tenant_id = $1 for update`, [T], [ordem(va), ordem(vb)]);
      expect(fins.map((f) => f.status).sort()).toEqual(['fulfilled', 'rejected']);
      const recusada = fins.find((f) => f.status === 'rejected') as PromiseRejectedResult;
      expect(recusada.reason.getResponse().code).toBe('TETO_DO_MES');
      expect(await banco.mes()).toMatchObject({ marcado: 18 * UMA });
      // A que não coube continua esperando, agora do tamanho que cabe.
      const [sobrou] = (await p.propostas.tela(quem.presidente, null, agora)).campanhas.filter((c) => c.sit === 'pedir');
      expect(sobrou.quantos).toBe(13);
    });

    it('o toque repetido manda uma vez só: um depois do outro, e os dois ao mesmo tempo', async () => {
      await pronto();
      await s.gente(20);
      const id = await escrita();
      const pedido = randomUUID();
      const ordem = { pedido, versao: 1, quantos: 18, frase: 'enviar 1' };
      const fins = await banco.cruzando(`select 1 as ok from campanha_proposta where id = $1 for update`, [id], [() => mandar(id, ordem), () => mandar(id, ordem)]);
      const feito = { marcada: true, id, quantos: 18, saiEm: Date.parse(SAI), versao: 2 };
      expect(fins.map((f) => (f.status === 'fulfilled' ? f.value : String(f.reason)))).toEqual([feito, feito]);
      expect(await mandar(id, ordem)).toEqual(feito);
      expect(await quantos(id)).toEqual({ recebem: 18, controle: 2, total: 20 });
      expect(await banco.mes()).toMatchObject({ marcado: 18 * UMA });
      // Outro toque, com a tela velha: já não é a mesma. E a chave de uma não serve a outra.
      await recusaDe(mandar(id, { ...ordem, pedido: randomUUID() }), 'PROPOSTA_MUDOU');
      const outra = await escrita('Sexta tem rodízio.');
      await recusaDe(mandar(outra, { ...ordem, frase: 'enviar 2' }), 'PEDIDO_USADO');
    });

    it('bebida: só recebe quem disse ter 18 anos ou mais, e quem mudou a resposta vale pela última', async () => {
      await pronto();
      const gente = await s.gente(30);
      const [disseram, mudaram] = [gente.slice(0, 12), gente.slice(12, 15)];
      await s.idade([...disseram, ...mudaram], true);
      await s.idade(mudaram, false, '2027-04-05');
      await s.idade(gente.slice(15, 18), false);
      await recusaDe(escrita('Chope em dobro na sexta.'), 'CAMPANHA_SEGURADA');
      const id = await escrita('Chope em dobro na sexta. Só para maiores de 18 anos.');
      const v = await ver(id);
      expect([v.soMaiores, v.quem, v.idade]).toEqual([true, expect.objectContaining({ combinam: 30, semIdade: 18, controle: 1, recebem: 11 }), { combinam: 30, disseram: 12 }]);
      await mandar(id);
      const maiores = new Set(disseram.map((g: Gente) => g.telefone));
      expect((await envios(id)).every((e) => maiores.has(e.telefone))).toBe(true);
    });

    it('o produto ganhou a marca "contém álcool" depois de a proposta nascer: na hora de mandar, a lei segura', async () => {
      await pronto();
      await s.gente(20);
      const produto = await s.produto('Combo da casa');
      const id = await escrita('Quinta tem combo da casa.');
      expect((await banco.q(`select produto_id from campanha_proposta where id = $1`, [id]))[0].produto_id).toBe(produto);
      await banco.q(`update produto set alcool = 'sim' where id = $1`, [produto]);
      await recusaDe(mandar(id), 'CAMPANHA_SEGURADA');
      await nadaSaiu(id);
    });

    it('pelo QR Code a mensagem leva a saída escrita, não custa e não gasta o teto', async () => {
      await pronto();
      await s.gente(10);
      p = pecas(banco, { provedor: 'evolution' });
      const id = await escrita();
      expect((await ver(id)).conta).toMatchObject({ mensagens: 0 });
      await mandar(id);
      const [c] = await banco.q(`select mensagem, template_nome from campanha where tenant_id = $1`, [T]);
      expect(c).toEqual({ mensagem: `${TEXTO}\n\nPara não receber mais, responda SAIR.`, template_nome: null });
      expect(await banco.mes()).toMatchObject({ usado: 0, marcado: 0 });
    });

    it('não passa de quantas pessoas o WhatsApp deixa chamar num dia', async () => {
      await pronto();
      await s.gente(100);
      p = pecas(banco, { porDia: 50 });
      const id = await escrita();
      expect(await mandar(id)).toMatchObject({ quantos: 50 });
    });

    describe('o que impede, sem gastar o PIN', () => {
      const erros = async () => Number((await banco.q(`select coalesce(sum(erros), 0)::int as n from campanha_pin where tenant_id = $1`, [T]))[0].n);
      const recusada = async (id: string, code: string, o: Partial<OrdemDeMandar> = {}, quando = agora) => {
        // Com o PIN errado de propósito: se a conferência dele viesse antes, a tentativa contaria.
        const e = await recusaDe(mandar(id, { pin: '111111', ...o }, quando), code);
        expect(await erros()).toBe(0);
        await nadaSaiu(id);
        return e;
      };
      it('a frase que não é a dela, a versão velha e a hora que passou', async () => {
        await pronto();
        await s.gente(20);
        const id = await escrita();
        for (const frase of ['enviar 12', 'enviar', '1', 'mandar 1']) expect((await recusada(id, 'FRASE', { frase })).message).toBe('Escreva "enviar 1" para mandar esta campanha.');
        await recusada(id, 'PROPOSTA_MUDOU', { versao: 7, quantos: 18, frase: 'enviar 1' });
        await recusada(id, 'HORA_PASSOU', { versao: 1, quantos: 18, frase: 'enviar 1' }, Date.parse(SAI));
        // Maiúscula e espaço a mais não são outra frase.
        expect(await mandar(id, { frase: '  Enviar   1 ' })).toMatchObject({ marcada: true });
      });
      it.each([['nao_enviado', null], ['em_analise', 'pendente'], ['recusado', 'rejeitado']])('o modelo da Meta %s', async (modelo, status) => {
        await pronto();
        await s.gente(20);
        await banco.q(`delete from whatsapp_template where tenant_id = $1`, [T]);
        if (status) await s.modelo(status);
        const id = await escrita();
        expect((await recusada(id, 'MODELO_NAO_APROVADO')).details).toEqual({ modelo });
      });
      it('sem o número de marketing, sem o teto e sem ninguém para receber', async () => {
        await pronto();
        await s.gente(20);
        const id = await escrita();
        const ordem = { versao: 1, quantos: 18, frase: 'enviar 1' };
        p = pecas(banco, { semNumero: true });
        await recusada(id, 'SEM_NUMERO', ordem);
        p = pecas(banco);
        await banco.q(`update campanha_teto set teto_centavos = null where tenant_id = $1`, [T]);
        await recusada(id, 'SEM_TETO', ordem);
        await banco.q(`update campanha_teto set teto_centavos = 30000 where tenant_id = $1`, [T]);
        await banco.q(`update cliente set opt_out_marketing = true where tenant_id = $1`, [T]);
        await recusada(id, 'SEM_GENTE', ordem);
        await banco.q(`update cliente set opt_out_marketing = false where tenant_id = $1`, [T]);
        await banco.q(`update campanha_teto_mes set usado_dm = teto_dm where tenant_id = $1`, [T]);
        await recusaDe(mandar(id, { ...ordem, pin: '111111' }), 'TETO_DO_MES');
        expect([await erros(), (await situacao(id)).situacao]).toEqual([0, 'esperando']);
      });
    });
  });

  describe('o PIN de mandar', () => {
    const nadaMandado = async () => expect((await banco.q(`select count(*)::int as n from campanha where tenant_id = $1`, [T]))[0].n).toBe(0);
    it('errado conta a tentativa e nada sai; na quinta, trava até o dia seguinte', async () => {
      await pronto();
      await s.gente(20);
      const id = await escrita();
      const e = await recusaDe(mandar(id, { pin: '111111' }), 'PIN_ERRADO');
      expect(e).toMatchObject({ message: 'PIN incorreto. Restam 4 tentativas.', details: { restam: TENTATIVAS_DO_PIN - 1 } });
      for (let i = 2; i < TENTATIVAS_DO_PIN; i++) await recusaDe(mandar(id, { pin: '111111' }), 'PIN_ERRADO');
      await recusaDe(mandar(id, { pin: '111111' }), 'PIN_BLOQUEADO');
      await recusaDe(mandar(id), 'PIN_BLOQUEADO');
      await nadaMandado();
      expect((await situacao(id)).situacao).toBe('esperando');
      expect((await banco.q(`select detalhe from audit_log where tenant_id = $1 and acao = 'campanha_pin_errado' order by created_at, id`, [T])).every((l) => !JSON.stringify(l).includes('111111'))).toBe(true);
      await banco.q(`update campanha_pin set erros_em = now() - interval '25 hours' where tenant_id = $1`, [T]);
      expect(await mandar(id)).toMatchObject({ marcada: true });
    });
    it('sete tentativas ao mesmo tempo não passam de cinco', async () => {
      await pronto();
      await s.gente(20);
      const id = await escrita();
      const ordem = { versao: 1, quantos: 18, frase: 'enviar 1', pin: '111111' };
      const fins = await Promise.allSettled(Array.from({ length: 7 }, () => mandar(id, ordem)));
      const codigos = fins.map((f) => (f as PromiseRejectedResult).reason.getResponse().code);
      expect(codigos.filter((c) => c === 'PIN_ERRADO')).toHaveLength(TENTATIVAS_DO_PIN - 1);
      await nadaMandado();
    });
    it('sem o PIN criado, ou com o formato do PIN do dia a dia, diz o que falta e não conta', async () => {
      await pronto();
      await s.gente(20);
      const id = await escrita();
      await recusaDe(mandar(id, { pin: '4321' }), 'PIN_FORMATO');
      await banco.q(`delete from mister_aprovacao where tenant_id = $1`, [T]);
      await recusaDe(mandar(id), 'SEM_PIN');
      expect((await banco.q(`select erros from campanha_pin where tenant_id = $1`, [T])).map((l) => Number(l.erros))).toEqual([0]);
      await nadaMandado();
    });
    it('os errados daqui somam com os de outros lugares do Regem no dia', async () => {
      await pronto();
      await s.gente(20);
      const id = await escrita();
      // A trava olha as últimas 24 horas do relógio do BANCO, e o do teste está parado no dia do desenho: a trilha daqui sai com a hora de verdade
      // (ERR-2070).
      const registrar = AuditoriaService.prototype.registrar;
      const espia = jest.spyOn(AuditoriaService.prototype, 'registrar').mockImplementation(async function (this: AuditoriaService, e) {
        jest.setSystemTime(jest.getRealSystemTime());
        try {
          return await registrar.call(this, e);
        } finally {
          jest.setSystemTime(AGORA);
        }
      });
      try {
        await recusaDe(mandar(id, { pin: '111111' }), 'PIN_ERRADO');
        for (let i = 1; i < PIN_ERRADOS_NO_DIA; i++)
          await banco.auditoria().registrar({ tenantId: T, atorId: quem.presidente.colaboradorId, atorPerfil: 'presidente', tipo: 'teste', acao: 'mister_proposta_pin_errado', detalhe: {} });
        await recusaDe(mandar(id), 'PIN_TRAVADO');
        await nadaMandado();
      } finally {
        espia.mockRestore();
      }
    });
  });

  describe('desistir', () => {
    const marcada = async () => {
      await pronto();
      await s.gente(20);
      const id = await escrita();
      await mandar(id);
      return id;
    };
    it('até a hora de sair: nada foi mandado, a campanha some e o lugar no teto volta', async () => {
      const id = await marcada();
      expect((await ver(id)).podeDesistir).toBe(true);
      expect(await p.mandar.desistir(quem.presidente, null, id, 2, agora)).toEqual({ desmarcada: true });
      expect([await banco.mes(), (await p.propostas.tela(quem.presidente, null, agora)).campanhas]).toEqual([expect.objectContaining({ usado: 0, marcado: 0 }), []]);
      expect((await banco.q(`select count(*)::int as n from campanha where tenant_id = $1`, [T]))[0].n).toBe(0);
      // O toque repetido não desfaz de novo.
      expect(await p.mandar.desistir(quem.presidente, null, id, 2, agora)).toEqual({ desmarcada: true });
      expect((await situacao(id)).situacao).toBe('desistida');
    });
    it('depois que começou, não dá mais; com a versão velha, também não', async () => {
      const id = await marcada();
      await recusaDe(p.mandar.desistir(quem.presidente, null, id, 1, agora), 'PROPOSTA_MUDOU');
      await recusaDe(p.mandar.desistir(quem.presidente, null, id, 2, Date.parse(SAI)), 'JA_SAIU');
      await banco.q(`update campanha set inicia_em = least(now(), $2) - interval '1 minute', termina_em = null where tenant_id = $1`, [T, AGORA]);
      await p.zap.volta();
      await recusaDe(p.mandar.desistir(quem.presidente, null, id, 2, agora), 'JA_SAIU');
      expect(await banco.mes()).toMatchObject({ usado: UMA, marcado: 17 * UMA });
      expect((await ver(id))).toMatchObject({ sit: 'mandada', podeDesistir: false, custo: 579 });
    });
    it('às 22 horas o que ainda estava na fila não sai mais, e o lugar volta', async () => {
      const id = await marcada();
      await banco.q(`update campanha set inicia_em = least(now(), $2) - interval '1 minute' where tenant_id = $1`, [T, AGORA]);
      await p.zap.volta(3);
      await p.rotina.volta(Date.parse(naLoja(HOJE, '22:01')), T);
      const lidos = await envios(id);
      expect([lidos.filter((e) => e.status === 'enviado').length, lidos.filter((e) => e.status === 'excluido').length, lidos.filter((e) => e.status === 'pendente').length]).toEqual([3, 15, 0]);
      expect(await banco.mes()).toMatchObject({ usado: 3 * UMA, marcado: 0 });
    });
  });

  describe('o teto e os ajustes', () => {
    it('o presidente escolhe o teto com o PIN: nasce a conta do mês, e o toque repetido não gasta o PIN outra vez', async () => {
      quem = await banco.quemMexe();
      await banco.comPin(quem.presidente, PIN);
      const mudar = (o: { versao: number; centavos: number | null; pin?: string }) => p.ajustes.mudarOTeto(quem.presidente, { pin: PIN, ...o }, agora);
      await recusaDe(mudar({ versao: 1, centavos: 30000, pin: '111111' }), 'PIN_ERRADO');
      expect(await banco.mes()).toBeNull();
      expect(await mudar({ versao: 1, centavos: 30000 })).toEqual({ teto: 30000, versao: 2 });
      expect(await mudar({ versao: 1, centavos: 30000, pin: '111111' })).toEqual({ teto: 30000, versao: 2 });
      await recusaDe(mudar({ versao: 1, centavos: 60000 }), 'AJUSTES_MUDARAM');
      expect(await banco.mes()).toMatchObject({ teto: 3000000, chegou: false });
      const t = await p.propostas.tela(quem.presidente, null, agora);
      expect([t.semTeto, t.teto?.centavos, t.ajustes.versao]).toEqual([false, 30000, 2]);
      expect((await banco.q(`select detalhe from audit_log where tenant_id = $1 and acao = 'campanha_mudou_o_teto'`, [T])).map((l) => l.detalhe)).toEqual([{ de: 'sem teto', para: expect.stringMatching(/300,00/) }]);
      // Sem teto de novo: as campanhas voltam a ser as de antes.
      expect(await mudar({ versao: 2, centavos: null })).toEqual({ teto: null, versao: 3 });
      expect((await p.propostas.tela(quem.presidente, null, agora)).semTeto).toBe(true);
    });

    it('os outros ajustes não pedem PIN, e cada um muda só o que veio', async () => {
      quem = await banco.quemMexe();
      expect(await p.ajustes.mudarOsAjustes(quem.presidente, { versao: 1, porSemana: 3 })).toEqual({ versao: 2, porSemana: 3, pctSemReceber: 10 });
      expect(await p.ajustes.mudarOsAjustes(quem.presidente, { versao: 2, pctSemReceber: 20 })).toEqual({ versao: 3, porSemana: 3, pctSemReceber: 20 });
      await recusaDe(p.ajustes.mudarOsAjustes(quem.presidente, { versao: 1, porSemana: 1 }), 'AJUSTES_MUDARAM');
    });

    it('o modelo da mensagem: pede à Meta uma vez, e depois só pergunta', async () => {
      quem = await banco.quemMexe();
      await p.ajustes.pedirOModelo(quem.presidente);
      await s.modelo('pendente');
      expect(await p.ajustes.pedirOModelo(quem.presidente)).toEqual({ whatsapp: { caminho: 'oficial', modelo: 'em_analise' } });
      await banco.q(`update whatsapp_template set status = 'aprovado' where tenant_id = $1`, [T]);
      expect(await p.ajustes.pedirOModelo(quem.presidente)).toEqual({ whatsapp: { caminho: 'oficial', modelo: 'aprovado' } });
      expect([p.cloud.garantirModeloRelacionamento.mock.calls, p.cloud.atualizarModelo.mock.calls]).toEqual([[[T, 'oferta_da_loja']], [[T, 'oferta_da_loja']]]);
    });

    it('o teto chegou: a tela diz até quando, e o presidente é avisado uma vez, sem o valor', async () => {
      await pronto();
      const vazio = await situacoesDasCampanhasNaVolta(banco.db, [T], AGORA);
      expect(vazio).toEqual([]);
      await banco.q(`update campanha_teto_mes set usado_dm = teto_dm, chegou_em = $2 where tenant_id = $1`, [T, AGORA]);
      const t = await p.propostas.tela(quem.presidente, null, agora);
      expect([t.chegou, t.volta]).toEqual([true, '2027-05-01']);
      expect((await p.propostas.tela(quem.gerente, banco.centro.id, agora)).chegou).toBe(true);
      const avisos = await situacoesDasCampanhasNaVolta(banco.db, [T], AGORA);
      expect(avisos).toEqual([expect.objectContaining({ tenantId: T, tipo: 'campanhas_teto', chave: 'teto:2027-04:30000', dados: expect.objectContaining({ soPresidente: true }) })]);
      expect(JSON.stringify(avisos)).not.toContain('R$');
      process.env.CAMPANHAS_COM_TETO = '0';
      try {
        expect(await situacoesDasCampanhasNaVolta(banco.db, [T], AGORA)).toEqual([]);
      } finally {
        process.env.CAMPANHAS_COM_TETO = '1';
      }
    });
  });
}
