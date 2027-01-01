import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFuso, somarDias } from '../../../common/data';
import { boletoDeTeste, cnpjDeTeste } from '../../contas-a-pagar/contas-pg.teste-spec';
import { IaEmpresaService } from '../../ia/ia-empresa.service';
import { MidiaService } from '../../midia/midia.service';
import { MisterDocumentosService } from '../mister-documentos.service';
import { MisterNumeroService } from '../mister-numero.service';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { AutorizacoesBoletoService } from './boleto.service';
import { comPin, desligarONumero, ligarONumero, lojaPronta, naPorta, PIN, porForaDaGuarda, recusa, type Portas } from './semente.teste-spec';
import { AutorizacoesUsoService } from './uso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O boleto por foto com a frase assinada (AG12, SQ4; SQ-3), com Postgres e o aplicativo inteiro. Só a IA que lê a foto, o WhatsApp e o lugar
// das fotos são simulados. Roda por `autorizacoes-pg.spec.ts`.

export function provaDoBoleto(bancada: () => Bancada): void {
  describe('o boleto por foto', () => {
    let b: Bancada;
    let p: Portas;
    // A bancada liga a conferência das contas: aqui ela só entra no teste dela.
    const comoEstava = '1';
    let documentos: MisterDocumentosService;
    let lido: Record<string, unknown>;
    let saiu: { texto: string; botoes?: { id: string; titulo: string }[] }[];

    beforeAll(async () => {
      b = bancada();
      p = naPorta(b);
      documentos = b.peca(MisterDocumentosService);
      await ligarONumero(b);
    });
    afterAll(() => desligarONumero(b));
    beforeEach(() => {
      process.env.CONTAS_CONFERIDAS = '';
      saiu = [];
      const numero = b.peca(MisterNumeroService);
      jest.spyOn(numero, 'enviar').mockImplementation(async (_t: string, m: any) => {
        saiu.push(m);
        return { wamid: null };
      });
      jest.spyOn(numero, 'baixarMidia').mockImplementation(async () => ({ buffer: Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]), mime: 'image/jpeg' }) as any);
      const ia = b.peca(IaEmpresaService);
      jest.spyOn(ia, 'temAcesso').mockResolvedValue(true as any);
      jest.spyOn(ia, 'pedir').mockImplementation(async () => ({ texto: JSON.stringify(lido), parou: 'end_turn' }) as any);
      jest.spyOn(b.peca(MidiaService), 'uploadBuffer').mockResolvedValue(null as any);
    });
    afterEach(() => {
      jest.restoreAllMocks();
      process.env.CONTAS_CONFERIDAS = comoEstava;
      process.env.MISTER_AUTORIZACOES = '1';
    });

    interface Casa extends CasaDeTeste {
      fornecedor: { id: string; nome: string; cnpj: string };
    }
    let sequencia = 300;
    async function casaPronta(lojas = 1): Promise<Casa> {
      const casa = await b.novaCasa(lojas);
      for (let i = 0; i < lojas; i++) await lojaPronta(b, casa, i);
      await comPin(b, casa.presidente);
      const nome = 'Frigorífico Exemplo';
      const cnpj = cnpjDeTeste(++sequencia);
      const f = await b.inserir('fornecedor', { tenant_id: casa.tenantId, nome, cnpj });
      return { ...casa, fornecedor: { id: f.id, nome, cnpj } };
    }
    /** A foto de um boleto que confere em tudo, mandada pelo WhatsApp. Devolve o que o Mister respondeu. */
    async function manda(c: Casa, o: { centavos: number; quem?: AuthUser; loja?: string | null; encaminhada?: boolean; cnpj?: string } = { centavos: 48_000 }) {
      const quem = o.quem ?? c.presidente;
      const boleto = boletoDeTeste({ centavos: o.centavos, vencimento: somarDias(dataNoFuso(new Date()), 11) });
      lido = {
        tipo: 'boleto', linhaDigitavel: boleto.linhaDigitavel, beneficiario: c.fornecedor.nome, cnpj: o.cnpj ?? c.fornecedor.cnpj, valor: (o.centavos / 100).toFixed(2).replace('.', ','),
        vencimento: boleto.vencimento, legivel: true, pixCopiaECola: null,
      };
      const antes = saiu.length;
      await documentos.receber(
        { telefone: '5511900000001', tenantId: c.tenantId, colaboradorId: quem.colaboradorId, unidadeId: o.loja === undefined ? c.lojas[0].id : o.loja, nivel: 'presidente', nome: 'Ana' } as any,
        { tipo: 'imagem', id: randomUUID(), mime: 'image/jpeg', ...(o.encaminhada ? { encaminhada: true } : {}) },
        `wamid.${randomUUID()}`,
      );
      expect(saiu.length).toBe(antes + 1);
      const [doc] = await b.q('select id, situacao, motivo, titulo_id from mister_documento where tenant_id = $1 order by criado_em desc limit 1', [c.tenantId]);
      const m = saiu[saiu.length - 1];
      return { texto: m.texto, botoes: (m.botoes ?? []).map((x) => x.titulo), entrou: !!doc.titulo_id, doc };
    }
    const assina = async (c: Casa, o: { limite?: number; valor?: number; lojas?: string[]; quem?: AuthUser } = {}) => {
      const pedido = { acao: 'nova', tipo: 'boleto', lojas: o.lojas ?? c.lojas.map((l) => l.id), limite: o.limite ?? 10, valor: o.valor ?? 200_000, dias: 90 } as const;
      const quem = o.quem ?? c.presidente;
      const f = await p.frase(quem, { acao: 'nova', tipo: 'boleto', lojas: pedido.lojas.join(','), limite: String(pedido.limite), valor: String(pedido.valor), dias: '90' });
      const id = randomUUID();
      await p.assinar(quem, { id, ...pedido, marca: f.marca, pin: PIN });
      return { id, frase: f };
    };
    const usos = (c: CasaDeTeste) => b.q('select situacao, o_que, resultado, dados from mister_autorizacao_uso where tenant_id = $1 order by ordem', [c.tenantId]);
    /** Quem já usava: um boleto que entrou sozinho antes de a chave ligar. */
    async function jaUsava(c: Casa): Promise<void> {
      delete process.env.MISTER_AUTORIZACOES;
      expect((await manda(c, { centavos: 31_000 })).entrou).toBe(true);
      process.env.MISTER_AUTORIZACOES = '1';
    }

    it('sem a chave, tudo como hoje: o boleto que confere entra sozinho, e nada das autorizações é tocado', async () => {
      const c = await casaPronta();
      const podeEntrar = jest.spyOn(b.peca(AutorizacoesBoletoService), 'podeEntrar');
      delete process.env.MISTER_AUTORIZACOES;
      const r = await manda(c, { centavos: 48_000 });
      expect(r).toMatchObject({ entrou: true, doc: { situacao: 'lancado', motivo: 'sozinho' } });
      expect(r.texto).toContain('Lancei nas contas a pagar.');
      expect(podeEntrar).not.toHaveBeenCalled();
      expect(await b.q('select 1 from mister_autorizacao_oferta where tenant_id = $1', [c.tenantId])).toEqual([]);
    });

    it('a frase leva o valor de cada um e a quantidade do mês: dentro entra, fora ele pergunta e diz por quê', async () => {
      const c = await casaPronta();
      const { id, frase } = await assina(c, { limite: 5, valor: 100_000 });
      expect(frase).toMatchObject({ valor: 100_000, frase: expect.stringContaining('Até 5 por mês, de até R$\u00a01.000,00 cada.'), fica: 'Pagar continua com você.' });
      expect((await b.q('select valor_centavos::int as v, por, limite from mister_autorizacao where id = $1', [id]))[0]).toEqual({ v: 100_000, por: 'mes', limite: 5 });

      const dentro = await manda(c, { centavos: 100_000 });
      expect(dentro).toMatchObject({ entrou: true, botoes: expect.arrayContaining(['Desfazer']), doc: { motivo: 'sozinho' } });
      expect(await usos(c)).toMatchObject([{ situacao: 'feito', o_que: 'Frigorífico Exemplo', resultado: expect.stringMatching(/^Vence em \d\d\/\d\d\.$/), dados: { centavos: 100_000 } }]);

      const caro = await manda(c, { centavos: 100_001 });
      expect(caro).toMatchObject({ entrou: false, botoes: ['Lançar', 'Mandar outra foto'], doc: { situacao: 'confirmar', motivo: 'acima_do_valor' } });
      expect(caro.texto).toContain('O código de barras conferiu. Passou do que você autorizou: até R$\u00a01.000,00 cada. Lanço nas contas a pagar?');
      for (let i = 0; i < 4; i++) expect((await manda(c, { centavos: 10_000 + i })).entrou).toBe(true);
      const sexto = await manda(c, { centavos: 9_000 });
      expect(sexto).toMatchObject({ entrou: false, doc: { motivo: 'acima_do_limite' } });
      expect(sexto.texto).toContain('Já anotei 5 sem perguntar este mês');

      // A tela conta o que passou, e "O que já sai sozinho" soma o que entrou, só para o presidente.
      const g = await p.gaveta(c.presidente, id);
      expect(JSON.stringify(g)).toContain('Passou do limite');
      expect(JSON.stringify(g)).toContain('R$\u00a090,00');
      expect((await p.sozinho(c.presidente)).boleto).toEqual({ nome: 'Anotar o boleto por foto', vezes: 5, centavos: 100_000 + 40_006 });
      const gerente = await b.pessoa(c, 'gerente', { loja: c.lojas[0].id });
      // O gerente não fica sabendo da que é da empresa inteira, nem pela contagem.
      expect(await p.sozinho(gerente)).toMatchObject({ boleto: null, soma: { assinada: 0 } });
      expect((await p.sozinho(c.presidente)).soma.assinada).toBe(5);
      // Nada foi pago: os títulos entraram em aberto.
      expect(await b.q(`select distinct status from titulo_financeiro where tenant_id = $1`, [c.tenantId])).toEqual([{ status: 'aberto' }]);
    });

    it('a foto encaminhada, a de quem não assinou e a loja fora da frase: ele pergunta', async () => {
      const c = await casaPronta(2);
      await assina(c, { lojas: [c.lojas[0].id] });
      const encaminhada = await manda(c, { centavos: 20_000, encaminhada: true });
      expect(encaminhada).toMatchObject({ entrou: false, doc: { motivo: 'encaminhada' } });
      expect(encaminhada.texto).toContain('Ele veio encaminhado');
      const socia = await comPin(b, await b.pessoa(c, 'presidente'));
      expect(await manda(c, { centavos: 20_000, quem: socia })).toMatchObject({ entrou: false, doc: { motivo: 'outra_assinou' } });
      expect(await manda(c, { centavos: 20_000, loja: c.lojas[1].id })).toMatchObject({ entrou: false, doc: { motivo: 'outra_loja' } });
      expect(await manda(c, { centavos: 20_000, loja: null })).toMatchObject({ entrou: false, doc: { motivo: 'outra_loja' } });
      expect(await usos(c)).toEqual([]);
      // "Lançar" continua sendo o botão de sempre.
      expect((await manda(c, { centavos: 21_000 })).entrou).toBe(true);
    });

    it('quem já usava continua por 30 dias, com a frase esperando; passou o prazo sem assinar, ele volta a perguntar', async () => {
      const c = await casaPronta();
      await jaUsava(c);
      // O primeiro boleto depois de a chave ligar: entra como antes, e a frase passa a esperar.
      expect(await manda(c, { centavos: 20_000 })).toMatchObject({ entrou: true, doc: { motivo: 'sozinho' } });
      expect(await usos(c)).toEqual([]);
      const pede = async () => (await p.tela(c.presidente)).pede.filter((x: any) => x.tipo === 'boleto');
      expect(await pede()).toMatchObject([{ qual: 'oferta', loja: null, texto: expect.stringMatching(/^Continua como está até \d\d\/\d\d\. Depois, só com a sua assinatura\.$/) }]);

      // "Agora não" não encurta os 30 dias.
      const r = await p.agoraNao(c.presidente, { de: 'mister', tipo: 'boleto', quando: 'depois' });
      expect(r.texto).toMatch(/^Guardado\. Até \d\d\/\d\d\/\d{4}, o boleto continua como está\. Depois, ele pergunta antes de anotar\.$/);
      expect(await pede()).toEqual([]);
      expect((await manda(c, { centavos: 20_001 })).entrou).toBe(true);

      // O prazo passou.
      await b.q(`update mister_autorizacao_oferta set criado_em = criado_em - interval '31 days' where tenant_id = $1`, [c.tenantId]);
      const depois = await manda(c, { centavos: 20_002 });
      expect(depois).toMatchObject({ entrou: false, doc: { motivo: 'sem_autorizacao' } });
      expect(depois.texto).toContain('falta a sua assinatura, em Mister › Autorizações.');
      await assina(c);
      expect((await manda(c, { centavos: 20_003 })).entrou).toBe(true);
      expect(await usos(c)).toHaveLength(1);
    });

    it('a rotina deixa a frase esperando de quem já usava, uma vez só; quem nunca usou não ganha o prazo', async () => {
      const c = await casaPronta();
      const nunca = await casaPronta();
      await jaUsava(c);
      const uso = b.peca(AutorizacoesUsoService);
      for (let i = 0; i < 2; i++) await uso.volta([c.tenantId, nunca.tenantId], null);
      expect(await b.q('select unidade_id, de, situacao from mister_autorizacao_oferta where tenant_id = $1', [c.tenantId])).toEqual([{ unidade_id: null, de: 'mister', situacao: 'aberta' }]);
      expect(await b.q('select 1 from mister_autorizacao_oferta where tenant_id = $1', [nunca.tenantId])).toEqual([]);
      expect(await manda(nunca, { centavos: 20_000 })).toMatchObject({ entrou: false, doc: { motivo: 'sem_autorizacao' } });
      // Assinar responde a que esperava; parar depois disso volta a perguntar, sem os 30 dias de antes.
      const { id } = await assina(c);
      expect(await b.q('select situacao from mister_autorizacao_oferta where tenant_id = $1', [c.tenantId])).toEqual([{ situacao: 'assinada' }]);
      await p.parar(c.presidente, id);
      expect(await manda(c, { centavos: 20_000 })).toMatchObject({ entrou: false, doc: { motivo: 'sem_autorizacao' } });
    });

    it('o ajuste da empresa "pergunta antes" vence a frase, e a gaveta diz', async () => {
      const c = await casaPronta();
      const { id } = await assina(c);
      await b.inserir('mister_conversa_config', { tenant_id: c.tenantId, documentos_ligado: true, documentos_modo: 'perguntar' });
      expect(await manda(c, { centavos: 20_000 })).toMatchObject({ entrou: false, doc: { motivo: 'modo' } });
      expect(JSON.stringify(await p.gaveta(c.presidente, id))).toContain('manda perguntar toda vez');
      expect((await recusa(() => p.frase(c.presidente, { acao: 'nova', tipo: 'boleto', lojas: c.lojas[0].id, limite: '10', valor: '200000', dias: '90' }))).status).toBe(409);
    });

    it('com a conferência das contas: entra pela frase, e quem recebe que mudou para a autorização', async () => {
      const c = await casaPronta();
      const { id } = await assina(c);
      process.env.CONTAS_CONFERIDAS = '1';
      // O fornecedor que já teve boleto do mesmo banco: nada a conferir.
      const primeiro = await manda(c, { centavos: 20_000 });
      const [u] = await usos(c);
      expect(u.situacao).toBe(primeiro.entrou ? 'feito' : 'nao_saiu');
      const caro = await manda(c, { centavos: 200_001 });
      expect(caro).toMatchObject({ entrou: false, doc: { motivo: 'acima_do_valor' } });
      expect((await b.q('select fim from mister_autorizacao where id = $1', [id]))[0].fim).toBeNull();
      // A conferência diz que quem recebe não é mais o do cadastro: a frase para, com o motivo dela.
      await b.peca(AutorizacoesBoletoService).terminou(c.tenantId, (await b.q('select id from mister_autorizacao_uso where tenant_id = $1 limit 1', [c.tenantId]))[0].id, 'quem_recebe_mudou', null);
      expect((await b.q('select fim from mister_autorizacao where id = $1', [id]))[0].fim).toBe('ligacao');
    });

    it('vencida ou com a conferência em erro, ele pergunta; o valor fora dos da tela não se assina', async () => {
      const c = await casaPronta();
      const base = { acao: 'nova', tipo: 'boleto', lojas: c.lojas[0].id, limite: '10', dias: '90' };
      for (const valor of ['200001', '0', '', '1e5', '-50000']) expect(await recusa(() => p.frase(c.presidente, { ...base, valor }))).toMatchObject({ status: 400, code: 'VALOR_INVALIDO' });
      expect(await recusa(() => p.frase(c.presidente, { ...base, tipo: 'impressao', limite: '2', valor: '200000' }))).toMatchObject({ status: 400 });
      const { id } = await assina(c);
      const falha = jest.spyOn(b.peca(AutorizacoesBoletoService) as any, 'decidir').mockRejectedValueOnce(new Error('sem banco'));
      expect(await manda(c, { centavos: 20_000 })).toMatchObject({ entrou: false, botoes: ['Lançar', 'Mandar outra foto'] });
      falha.mockRestore();
      await porForaDaGuarda(b, `de = de - 95, ate = ate - 95 where id = '${id}'`);
      expect(await manda(c, { centavos: 20_000 })).toMatchObject({ entrou: false, doc: { motivo: 'sem_autorizacao' } });
    });
  });
}
