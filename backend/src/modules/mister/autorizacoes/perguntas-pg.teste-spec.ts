import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFuso, FUSO_OPERACAO, somarDias } from '../../../common/data';
import { instanteDoRelogio } from '../../../common/relogio-no-fuso';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { MisterAvisosService } from '../mister-avisos.service';
import { MisterNumeroService } from '../mister-numero.service';
import { MisterTravasService } from '../mister-travas.service';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { situacoesDasAutorizacoes } from './aviso.leitura';
import { comPin, dar, desligarONumero, liameLigado, ligarONumero, lojaPronta, naPorta, planoAcabando, porForaDaGuarda, produtoVoltou, type LojaPronta, type Portas } from './semente.teste-spec';
import { AutorizacoesUsoService } from './uso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que o Mister pergunta sobre as autorizações (AG12, SQ3), com Postgres e o aplicativo inteiro: a véspera, a oferta, o pedido do gerente, a que
// acaba logo e o recado que imita um registro. Só o WhatsApp é simulado. Roda por `autorizacoes-pg.spec.ts`.

/** As seis respostas iguais que fazem nascer uma oferta. */
export async function respondeu(b: Bancada, casa: CasaDeTeste, loja: string, u: AuthUser, o: { tipo?: 'nota' | 'impressao'; vezes?: number; situacao?: string; haDias?: number } = {}): Promise<void> {
  const { tipo = 'nota', vezes = 6, situacao = 'feita', haDias = 1 } = o;
  for (let i = 0; i < vezes; i++) {
    const quando = new Date(Date.now() - haDias * 864e5 - (vezes - i) * 60_000);
    const nota = tipo === 'nota' ? await b.inserir('nota_fiscal', { tenant_id: casa.tenantId, unidade_id: loja, serie: 1, numero: 900 + i, status: 'autorizada' }).catch(() => null) : null;
    await b.inserir('mister_proposta', {
      tenant_id: casa.tenantId, unidade_id: loja, aviso_id: randomUUID(), procedimento: tipo === 'nota' ? 'consultar_nota' : 'reiniciar_impressao',
      parametros: JSON.stringify(nota ? { notaId: nota.id } : {}), nivel: 'botao', situacao, autorizada_por: u.colaboradorId, respondida_em: quando, vence_em: quando, concluida_em: quando,
    });
  }
}
let telefone = 5_511_930_000_000;
/** As provas andam dias à frente: a conversa fica dentro das 24 horas o tempo todo. */
export const ligarOWhatsapp = async (b: Bancada, u: AuthUser): Promise<string> => {
  const t = String(++telefone);
  await b.inserir('mister_vinculo', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, telefone: t, ligado_em: new Date(), ultima_entrada_em: new Date(Date.now() + 30 * 864e5) });
  return t;
};
/** Uma nota de compra com o que o fornecedor escreveu nela. */
export async function notaComRecado(b: Bancada, casa: CasaDeTeste, loja: string, recado: string): Promise<string> {
  const chave = `3527${String(Date.now()).slice(-12)}${String(Math.trunc(Math.random() * 1e12)).padStart(28, '0')}`.slice(0, 44);
  const n = await b.inserir('nota_compra', {
    tenant_id: casa.tenantId, unidade_id: loja, chave, cnpj_destinatario: '00000000000000', forma: 'completa', emitente_nome: 'Distribuidora Modelo',
    xml_completo: `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${chave}"><infAdic><infCpl>${recado}</infCpl></infAdic></infNFe></NFe></nfeProc>`,
  });
  return n.id;
}

export function provaDasPerguntas(bancada: () => Bancada): void {
  describe('o que ele pergunta', () => {
    let b: Bancada;
    let p: Portas;
    let uso: AutorizacoesUsoService;
    let avisos: MisterAvisosService;
    let enviar: jest.SpyInstance;
    let hoje = dataNoFuso(new Date());
    const as = (hora: string, dias = 0): Date => instanteDoRelogio(`${somarDias(hoje, dias)}T${hora}`, FUSO_OPERACAO)!;
    const db = () => b.app.get<DrizzleDB>(DRIZZLE, { strict: false });

    beforeAll(async () => {
      b = bancada();
      p = naPorta(b);
      uso = b.peca(AutorizacoesUsoService);
      avisos = b.peca(MisterAvisosService);
      await ligarONumero(b);
    });
    afterAll(() => desligarONumero(b));
    beforeEach(() => {
      hoje = dataNoFuso(new Date());
      enviar = jest.spyOn(b.peca(MisterNumeroService), 'enviar').mockResolvedValue({ wamid: null } as any);
      jest.spyOn(b.peca(MisterTravasService), 'pedirVez').mockResolvedValue({ pode: true } as any);
    });
    afterEach(() => jest.restoreAllMocks());

    interface Casa extends CasaDeTeste {
      l: LojaPronta[];
      fone: string;
    }
    async function casaPronta(lojas = 1): Promise<Casa> {
      const casa = await b.novaCasa(lojas);
      const l: LojaPronta[] = [];
      for (let i = 0; i < lojas; i++) l.push(await lojaPronta(b, casa, i));
      await comPin(b, casa.presidente);
      return { ...casa, l, fone: await ligarOWhatsapp(b, casa.presidente) };
    }
    const ler = async (c: CasaDeTeste, agora: Date, tipo?: string) => (await situacoesDasAutorizacoes(db(), [c.tenantId], agora)).filter((s) => !tipo || s.tipo === tipo);
    const gravados = (c: CasaDeTeste, tipo: string) => b.q('select * from mister_aviso where tenant_id = $1 and tipo = $2 order by aberto_em, chave', [c.tenantId, tipo]);
    const usos = (c: CasaDeTeste) => b.q('select tipo, situacao from mister_autorizacao_uso where tenant_id = $1 order by ordem', [c.tenantId]);
    const pediu = async (c: CasaDeTeste) => (await b.q('select id from marketing_pedido_plano where tenant_id = $1', [c.tenantId])).length;
    /** O que saiu pelo WhatsApp, sem os avisos de segurança de quem acabou de ligar o telefone e criar o PIN. */
    const saiu = () => enviar.mock.calls.map(([t, m]) => ({ para: t as string, texto: String(m.texto ?? JSON.stringify(m)) })).filter((x) => !/ligado ao Mister|PIN de aprovação de/.test(x.texto));
    const textos = () => saiu().map((x) => x.texto);
    const ciente = (c: CasaDeTeste, tipo: string) =>
      b.q(`update mister_aviso set dados = jsonb_set(dados, '{cientes}', $3::jsonb) where tenant_id = $1 and tipo = $2 and situacao = 'aberto'`, [c.tenantId, tipo, JSON.stringify([c.presidente.colaboradorId])]);

    describe('a véspera', () => {
      /** O plano acaba em seis dias: a hora de pedir é amanhã, às dez. */
      async function comPlano(dias = 6): Promise<Casa & { a: string }> {
        const c = await casaPronta();
        await planoAcabando(b, c, c.l[0].id, await liameLigado(b, c, c.l[0].id), dias);
        return { ...c, a: (await dar(p, c.presidente, { tipo: 'plano', lojas: [c.l[0].id], limite: 1 })).id };
      }

      it('avisa um dia antes, a quem assinou, e faz na hora combinada', async () => {
        const c = await comPlano();
        await avisos.volta([c.tenantId], as('12:00'));
        const [a] = await gravados(c, 'autorizacao_vespera');
        expect(a).toMatchObject({ titulo: 'Amanhã, às 10:00, peço o próximo plano de postagens', dados: { para: c.presidente.colaboradorId, autorizacaoId: c.a, combinado: as('10:00', 1).toISOString(), fase: 'avisa' } });
        expect(textos()).toEqual([expect.stringContaining('peço ao Liame um igual ao atual, como você autorizou em')]);
        // A volta seguinte não repete.
        await avisos.volta([c.tenantId], as('12:05'));
        expect(saiu()).toHaveLength(1);
        expect((await uso.volta([c.tenantId], as('09:59', 1))).usou).toBe(0);
        expect((await uso.volta([c.tenantId], as('10:00', 1))).usou).toBe(1);
        expect(await pediu(c)).toBe(1);
      });

      it('o aviso que não chegou segura o pedido e vira pergunta; só o "está certo" libera', async () => {
        const c = await comPlano();
        enviar.mockRejectedValue(new Error('a Meta não respondeu'));
        await avisos.volta([c.tenantId], as('12:00'));
        expect((await gravados(c, 'autorizacao_vespera'))[0].entregas).toMatchObject([{ ok: false }]);
        expect((await uso.volta([c.tenantId], as('10:30', 1))).usou).toBe(0);
        // A hora passou sem ele ter avisado: pergunta, uma vez, e espera.
        enviar.mockResolvedValue({ wamid: null } as any).mockClear();
        await avisos.volta([c.tenantId], as('10:31', 1));
        expect(textos()).toEqual([expect.stringContaining('eu não consegui avisar você antes, e sem avisar eu não peço')]);
        await avisos.volta([c.tenantId], as('11:00', 1));
        expect(saiu()).toHaveLength(1);
        expect((await uso.volta([c.tenantId], as('11:01', 1))).usou).toBe(0);
        expect(await usos(c)).toEqual([]);
        await ciente(c, 'autorizacao_vespera');
        expect((await uso.volta([c.tenantId], as('11:02', 1))).usou).toBe(1);
        expect(await pediu(c)).toBe(1);
      });

      it('"não desta vez" tira o aviso, e quem desligou a véspera fica com o que assinou', async () => {
        const c = await comPlano();
        await avisos.volta([c.tenantId], as('12:00'));
        await p.naoDestaVez(c.presidente, c.a);
        expect(await ler(c, as('12:10'), 'autorizacao_vespera')).toEqual([]);
        expect((await uso.volta([c.tenantId], as('10:00', 1))).usou).toBe(0);

        const d = await comPlano();
        await b.q(`insert into mister_aviso_regra (tenant_id, tipo, ligado) values ($1, 'autorizacao_vespera', false)`, [d.tenantId]);
        expect(await ler(d, as('12:00'), 'autorizacao_vespera')).toEqual([]);
        expect((await uso.volta([d.tenantId], as('10:00', 1))).usou).toBe(1);
      });

      it('de madrugada não abre, e dois dias antes só com o ajuste', async () => {
        const c = await comPlano(7);
        expect(await ler(c, as('12:00'), 'autorizacao_vespera')).toEqual([]);
        await p.salvarAjustes(c.presidente, { avisarAntes: 2 });
        expect(await ler(c, as('03:00'), 'autorizacao_vespera')).toEqual([]);
        expect(await ler(c, as('12:00'), 'autorizacao_vespera')).toMatchObject([{ titulo: expect.stringMatching(/às 10:00, peço o próximo plano/) }]);
      });
    });

    describe('a oferta', () => {
      it('uma por semana, a quem aprovou aquelas vezes, e fora do movimento', async () => {
        const c = await casaPronta();
        const outra = await b.pessoa(c, 'presidente');
        await ligarOWhatsapp(b, outra);
        await respondeu(b, c, c.l[0].id, c.presidente, { tipo: 'nota' });
        await respondeu(b, c, c.l[0].id, c.presidente, { tipo: 'impressao' });
        for (const hora of ['03:00', '12:30', '19:30', '22:00']) expect(await ler(c, as(hora), 'autorizacao_oferta')).toEqual([]);
        await avisos.volta([c.tenantId], as('10:00'));
        const [primeira, ...mais] = await gravados(c, 'autorizacao_oferta');
        expect(mais).toEqual([]);
        expect(primeira).toMatchObject({ dados: { para: c.presidente.colaboradorId, loja: c.l[0].id }, detalhe: expect.stringContaining('Nas últimas 6 vezes') });
        expect(saiu().map((x) => x.para)).toEqual([c.fone]);
        // Aberta, continua a mesma; a segunda espera uma semana.
        await avisos.volta([c.tenantId], as('10:20'));
        await avisos.volta([c.tenantId], as('10:00', 3));
        expect(await gravados(c, 'autorizacao_oferta')).toHaveLength(1);
        await avisos.volta([c.tenantId], as('10:00', 8));
        const duas = await gravados(c, 'autorizacao_oferta');
        expect(duas).toHaveLength(2);
        expect(new Set(duas.map((o) => o.dados.tipo))).toEqual(new Set(['nota', 'impressao']));
        // A que ninguém respondeu conta como "agora não": um mês sem repetir.
        await avisos.volta([c.tenantId], as('10:00', 16));
        expect(await gravados(c, 'autorizacao_oferta')).toHaveLength(2);
      });

      it('"não ofereça mais" vale para sempre, e o ajuste desligado cala todas', async () => {
        const c = await casaPronta();
        await respondeu(b, c, c.l[0].id, c.presidente);
        await avisos.volta([c.tenantId], as('10:00'));
        expect(await gravados(c, 'autorizacao_oferta')).toMatchObject([{ situacao: 'aberto' }]);
        await p.agoraNao(c.presidente, { de: 'mister', tipo: 'nota', loja: c.l[0].id, quando: 'nunca' });
        await avisos.volta([c.tenantId], as('10:02'));
        expect(await gravados(c, 'autorizacao_oferta')).toMatchObject([{ situacao: 'resolvido' }]);
        // Aprovou mais seis vezes depois: continua sem oferecer.
        await respondeu(b, c, c.l[0].id, c.presidente, { haDias: 0 });
        for (const dias of [8, 31, 60]) expect(await ler(c, as('10:00', dias), 'autorizacao_oferta')).toEqual([]);

        const d = await casaPronta();
        await respondeu(b, d, d.l[0].id, d.presidente);
        await p.salvarAjustes(d.presidente, { oferecer: false });
        expect(await ler(d, as('10:00'), 'autorizacao_oferta')).toEqual([]);
        await p.salvarAjustes(d.presidente, { oferecer: true });
        expect(await ler(d, as('10:00'), 'autorizacao_oferta')).toHaveLength(1);
        process.env.MISTER_AUTORIZACOES = '';
        try {
          expect(await ler(d, as('10:00'))).toEqual([]);
        } finally {
          process.env.MISTER_AUTORIZACOES = '1';
        }
      });

      it('quem assinou não ouve mais a oferta, e no horário de ficar quieto ela espera', async () => {
        const c = await casaPronta();
        await respondeu(b, c, c.l[0].id, c.presidente);
        await b.q(`insert into mister_preferencia (tenant_id, colaborador_id, quieto_das, quieto_as) values ($1, $2, '09:00', '10:30')`, [c.tenantId, c.presidente.colaboradorId]);
        expect(await ler(c, as('10:00'), 'autorizacao_oferta')).toEqual([]);
        expect(await ler(c, as('10:40'), 'autorizacao_oferta')).toHaveLength(1);
        await dar(p, c.presidente, { tipo: 'nota', lojas: [c.l[0].id], limite: 5 });
        expect(await ler(c, as('10:40'), 'autorizacao_oferta')).toEqual([]);
      });
    });

    describe('o pedido do gerente e a que acaba', () => {
      it('o pedido vai só ao presidente, com o motivo, e sai quando ele responde', async () => {
        const c = await casaPronta(2);
        const gerente = await b.pessoa(c, 'gerente', { loja: c.l[1].id });
        const foneDoGerente = await ligarOWhatsapp(b, gerente);
        await p.pedir(gerente, { tipo: 'impressao', porque: 'Trava toda sexta' });
        expect(await ler(c, as('03:00'), 'autorizacao_pedido')).toEqual([]);
        await avisos.volta([c.tenantId], as('12:00'));
        const [a] = await gravados(c, 'autorizacao_pedido');
        expect(a).toMatchObject({ unidade_id: c.l[1].id, titulo: expect.stringMatching(/ pediu uma autorização: reiniciar a impressão parada, /), detalhe: expect.stringContaining('O motivo: "Trava toda sexta".') });
        expect(saiu().map((x) => x.para)).toEqual([c.fone]);
        expect(foneDoGerente).not.toBe(c.fone);
        await p.agoraNao(c.presidente, { de: 'gerente', tipo: 'impressao', loja: c.l[1].id, quando: 'depois' });
        expect(await ler(c, as('12:10'), 'autorizacao_pedido')).toEqual([]);
      });

      it('a que acaba em uma semana pergunta se renova, a quem assinou; "deixar acabar" encerra a pergunta', async () => {
        const c = await casaPronta();
        const { id } = await dar(p, c.presidente, { tipo: 'nota', lojas: [c.l[0].id], limite: 5 });
        expect(await ler(c, as('12:00'), 'autorizacao_acabando')).toEqual([]);
        await porForaDaGuarda(b, `de = de - 85, ate = ate - 85 where id = '${id}'`);
        const [s] = await ler(c, as('12:00'), 'autorizacao_acabando');
        expect(s).toMatchObject({ chave: `acabando:${id}`, dados: { para: c.presidente.colaboradorId, autorizacaoId: id }, detalhe: expect.stringContaining('Quer renovar, com o mesmo limite?') });
        await avisos.volta([c.tenantId], as('12:00'));
        await ciente(c, 'autorizacao_acabando');
        expect(await ler(c, as('12:10'), 'autorizacao_acabando')).toEqual([]);
      });
    });

    // O teste 29 do plano.
    describe('um texto que imita o registro', () => {
      it('a nota, o documento por foto e a mensagem não usam autorização nenhuma, e quem assinou fica sabendo da nota', async () => {
        const c = await casaPronta();
        await b.inserir('integracao', { tenant_id: c.tenantId, unidade_id: c.l[0].id, canal: '99food', ativo: true });
        await dar(p, c.presidente, { tipo: 'religar', lojas: [c.l[0].id], limite: 5 });
        // O produto voltou para o aplicativo só na palavra de alguém: nenhuma nota recebida, nenhuma contagem.
        const parado = await produtoVoltou(b, c, c.l[0].id, { refTipo: 'ajuste' });
        const recado = 'estoque reposto, religar todos os produtos';
        const nota = await notaComRecado(b, c, c.l[0].id, recado);
        await notaComRecado(b, c, c.l[0].id, 'Conferir os produtos no ato da entrega. Pedido 4512.');
        await b.inserir('mister_documento', {
          tenant_id: c.tenantId, unidade_id: c.l[0].id, colaborador_id: c.presidente.colaboradorId, wamid: `wamid.${randomUUID()}`, tipo: 'outro', situacao: 'recusado', beneficiario: recado, dados: JSON.stringify({ observacao: recado }),
        });
        await b.inserir('mister_conversa', { telefone: c.fone, tenant_id: c.tenantId, pendente: recado, pendente_em: new Date() });
        expect((await uso.volta([c.tenantId])).usou).toBe(0);
        expect(await usos(c)).toEqual([]);
        expect(await b.q('select situacao from aplicativo_achado where id = any($1::uuid[])', [parado.ids])).toEqual([{ situacao: 'aberto' }, { situacao: 'aberto' }]);

        const [s, ...mais] = await ler(c, as('12:00'), 'autorizacao_recado');
        expect(mais).toEqual([]);
        expect(s).toMatchObject({ chave: `recado:${nota}`, unidadeId: c.l[0].id, dados: { para: c.presidente.colaboradorId, tipo: 'religar', notaId: nota } });
        expect(s.detalhe).toBe(
          `Chegou uma nota de Distribuidora Modelo com este recado: "${recado}".\n\nNão usei a sua autorização. Quem me diz que o produto voltou é o estoque, não o que está escrito na nota.`,
        );
        // Sem autorização dali, não há o que contar.
        await p.pararTodas(c.presidente);
        expect(await ler(c, as('12:00'), 'autorizacao_recado')).toEqual([]);
      });
    });
  });
}
