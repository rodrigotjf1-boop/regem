import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { cifrar } from '../../common/cifra-segredo';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelosNumeros } from '../compras-prontas/envio/envio.banco';
import { abrirOsContratos, codigo, HOJE, insere, type LojaDosContratos, montarContratos } from './a-loja-dos-contratos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS RECADOS PELAS ROTAS, com o banco e o envio de verdade e a rede de mentira: nenhum e-mail e nenhuma mensagem sai daqui. O que não pode falhar: um
// recado sai uma vez só, para o contato do cadastro, com "enviar" e o número; o gerente não chega ao que é do presidente.

const PIN = '482913';
const DO_AMBIENTE = { COMPRAS_PRONTAS: '1', RESEND_API_KEY: 're_de_mentira', SEGREDOS_CHAVE: Buffer.alloc(32, 7).toString('base64') };
const semNbsp = <T>(v: T): T => JSON.parse(JSON.stringify(v).replace(/\u00a0/g, ' ')) as T;
const as10 = (dia: string): Date => new Date(`${dia}T10:00:00-03:00`);

export function provaDosRecados(url: () => string): void {
  describe('os recados pelas rotas', () => {
    let l: LojaDosContratos;
    const antes: Record<string, string | undefined> = {};
    beforeAll(async () => {
      for (const [k, v] of Object.entries(DO_AMBIENTE)) [antes[k], process.env[k]] = [process.env[k], v];
      l = await abrirOsContratos(url());
      const hash = await bcrypt.hash(PIN, 4);
      for (const u of [l.sergio, l.sonia, l.paulo]) {
        await l.q(`update colaborador set email = $2 where id = $1`, [u.colaboradorId, emailDe(u)]);
        await insere(l.pool, 'mister_aprovacao', { tenant_id: l.T, colaborador_id: u.colaboradorId, pin_hash: hash, frase: cifrar('pão na chapa') });
      }
    });
    beforeEach(() => {
      l.rede.saidas = [];
      l.rede.noEmail = async () => l.rede.aceito();
      jest.spyOn(global, 'fetch').mockImplementation(l.rede.fetch as any);
    });
    afterEach(async () => {
      jest.restoreAllMocks();
      jest.setSystemTime(HOJE);
      await l.limpar();
    });
    afterAll(async () => {
      await l?.fechar();
      for (const [k, v] of Object.entries(antes)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });

    const emailDe = (u: AuthUser): string => `${String(u.nome).split(' ')[0].toLowerCase()}.${u.tenantId.slice(0, 8)}@loja.test`;
    /** Uma empresa do cadastro. `conhecida`: já recebeu mensagem da loja, neste mesmo contato. */
    const empresa = async (nome: string, o: { conhecida?: boolean; email?: string | null } = {}): Promise<string> => {
      const email = o.email === undefined ? `${randomUUID().slice(0, 8)}@empresa.test` : o.email;
      const f = await insere(l.pool, 'fornecedor', { tenant_id: l.T, nome, email });
      if (o.conhecida) await insere(l.pool, 'compra_lista', { tenant_id: l.T, nome: 'Pedido antigo', fornecedor_id: f.id, status: 'recebida' });
      return f.id;
    };
    const recado = (id: string, qual: string, quem: AuthUser = l.sergio, loja: string | null = null): Promise<any> => l.rota('abrirRecado', quem, { id, params: { qual }, loja }).then(semNbsp);
    /** O corpo do "Mandar", como a tela o monta do que a pessoa leu. */
    const corpoDe = (r: any, mais: Record<string, unknown> = {}, texto?: string) => ({
      enviar: r.previa.frase, tentativa: randomUUID(),
      itens: r.previa.mensagens.map((m: any) => ({ id: m.rascunhoId, versao: m.versao, canal: m.canal, para: m.para, texto: texto ?? m.texto })), ...mais,
    });
    const mandar = (body: any, quem: AuthUser = l.sergio): Promise<any> => l.rota('mandarRecado', quem, { body });
    const queda = (id: string, dia: string, quem: AuthUser = l.paulo) => l.rota('anotarQueda', quem, { id, body: { id: randomUUID(), dia, das: '19:10', ate: '20:05' } });
    const pede = async (quem: AuthUser = l.sergio): Promise<any[]> => semNbsp((await l.listar(quem)).pede);
    const rascunhos = (): Promise<number> => l.q(`select count(*)::int as n from compra_rascunho where tenant_id = $1`, [l.T]).then((r) => r[0].n);

    /** O aluguel com o boleto conferido, que veio a mais. */
    const comBoleto = async (fornecedorId?: string): Promise<string> => {
      const { id } = await l.aluguel({ acabaEm: '2031-10-31', ...(fornecedorId ? { fornecedorId } : {}) });
      await l.rota('reajuste', l.sergio, {
        id, body: { versao: 1, id: randomUUID(), mes: '2027-01', baseCentavos: 1_100_000, veioCentavos: 1_240_000, indice: 'IGP-M', indiceCentesimos: 626, indiceMes: '2026-12', fonte: 'Site da FGV', certoCentavos: 1_168_860 },
      });
      return id;
    };

    it('do texto à resposta: o número, o PIN do contato novo, a história e o que ela deixa de pedir', async () => {
      const id = await comBoleto(await empresa('Imobiliária Vila Nova'));
      expect(await pede()).toMatchObject([{ titulo: 'Escrever sobre o boleto do aluguel da Loja Norte', detalhe: 'Veio R$ 711,40 a mais por mês' }]);

      const r = await recado(id, 'boleto');
      expect(r).toMatchObject({ qual: 'boleto', titulo: 'Escrever sobre o boleto', sobre: 'Aluguel da Loja Norte', comQuem: 'Imobiliária Vila Nova', naoManda: null, ultimo: null });
      expect(r.texto).toContain('O aluguel de janeiro da Loja Norte veio em R$ 12.400,00.');
      expect(r.texto).toMatch(/\n\nTeste fiscalização, Loja Norte$/);
      expect(r.previa).toMatchObject({ tipo: 'recado', acao: 'mandar', valorCentavos: null, teto: null, pin: true, avisosDoPin: ['O PIN entra porque Imobiliária Vila Nova é contato novo.'] });
      expect(r.previa.frase).toMatch(/^enviar \d+$/);
      expect(r.previa.mensagens).toMatchObject([{ canal: 'email', impede: [], texto: r.texto }]);
      // Abrir de novo não gasta outro número, e nada saiu ainda.
      expect((await recado(id, 'boleto')).previa.frase).toBe(r.previa.frase);
      expect(l.rede.saidas).toEqual([]);

      await expect(mandar(corpoDe(r, { enviar: 'enviar' }))).rejects.toMatchObject(codigo('FRASE_ERRADA'));
      await expect(mandar(corpoDe(r, { enviar: 'enviar 99999' }))).rejects.toMatchObject(codigo('FRASE_ERRADA'));
      await expect(mandar(corpoDe(r))).rejects.toMatchObject(codigo('FALTA_PIN'));
      await expect(mandar(corpoDe(r, { pin: '111222' }))).rejects.toMatchObject(codigo('PIN_ERRADO', { restam: 4 }));
      expect(await l.q(`select 1 from compra_envio where tenant_id = $1`, [l.T])).toEqual([]);

      const foi = await mandar(corpoDe(r, { pin: PIN }, `${r.texto}\n\nObrigado.`));
      expect(foi).toMatchObject({ repetido: false, avisos: [], depois: 'Se não responderem, eu lembro daqui a 3 dias úteis.', envios: [{ situacao: 'mandado' }] });
      expect(l.rede.saidas).toMatchObject([{ por: 'email', para: r.previa.mensagens[0].para, assunto: 'O boleto do aluguel de janeiro', responderPara: emailDe(l.sergio) }]);
      expect(l.rede.saidas[0].texto).toContain('Obrigado.');

      const d = await l.abrir(id);
      expect(d.recados).toMatchObject([{ qual: 'boleto', nome: 'A pergunta sobre o boleto', lembroEm: '2027-02-03', envio: { id: foi.envios[0].id, situacao: 'mandado', podeMarcar: true } }]);
      expect(d.historia[0]).toMatchObject({ frase: 'Mandou: a pergunta sobre o boleto', quem: 'Sérgio Lima' });
      // O valor não vai à trilha, e só o presidente a lê.
      const trilha = await l.trilha(id);
      expect(trilha.map((t) => t.acao)).toContain('so_presidente_contrato_mandou_recado');
      expect(JSON.stringify(trilha)).not.toMatch(/12\.400|1240000|@empresa/);

      // Mandado, ele se cala por três dias úteis; sem resposta, volta cobrando; respondido, acabou.
      expect(await pede()).toEqual([]);
      jest.setSystemTime(as10('2027-02-02'));
      expect(await pede()).toEqual([]);
      jest.setSystemTime(as10('2027-02-03'));
      expect(await pede()).toMatchObject([{ titulo: 'Escrever sobre o boleto do aluguel da Loja Norte', detalhe: 'Mandado na sexta, 29/01, sem resposta. Cobre' }]);
      const envioId = foi.envios[0].id;
      const respondeu = await l.rota('respostaDoRecado', l.sergio, { params: { envioId }, body: { texto: 'Vamos corrigir. Mudamos de conta: o Pix agora é outro.' } });
      expect(respondeu.envio.respostas).toMatchObject([{ texto: 'Vamos corrigir. Mudamos de conta: o Pix agora é outro.', quem: 'Sérgio Lima' }]);
      expect(await pede()).toEqual([]);
      // O que a empresa escreve é dado: nada do contrato nem do cadastro mudou.
      expect(await l.q(`select nome from fornecedor where tenant_id = $1 and nome = 'Imobiliária Vila Nova' and email = $2`, [l.T, r.previa.mensagens[0].para])).toHaveLength(1);
      expect(await l.linhaDe(id)).toMatchObject({ versao: 2 });
    });

    it('sai uma vez só: o toque repetido, o segundo toque, os dois ao mesmo tempo e quem abre de novo', async () => {
      const id = await comBoleto(await empresa('Imobiliária Vila Nova', { conhecida: true }));
      const r = await recado(id, 'boleto');
      expect(r.previa).toMatchObject({ pin: false, avisosDoPin: [] });
      const corpo = corpoDe(r);
      const primeiro = await mandar(corpo);
      expect(await mandar(corpo)).toMatchObject({ repetido: true, envios: [{ id: primeiro.envios[0].id }] });
      await expect(mandar({ ...corpo, tentativa: randomUUID() }, l.sonia)).rejects.toMatchObject(codigo('JA_MANDADO'));
      await expect(mandar(corpoDe(r, { tentativa: corpo.tentativa }, 'Bom dia. Outro texto, com o mesmo toque.'))).rejects.toMatchObject(codigo('TENTATIVA_DIFERENTE'));
      // Quem abre de novo vê o que foi, sem prévia de outro.
      expect(await recado(id, 'boleto', l.sonia)).toMatchObject({ previa: null, naoManda: null, ultimo: { id: primeiro.envios[0].id, situacao: 'mandado' } });
      expect(l.rede.saidas).toHaveLength(1);
      expect((await l.historiaDe(id)).filter((e) => e.acao === 'mandou_recado')).toHaveLength(1);

      const net = await l.internet({ fornecedorId: await empresa('Provedor Exemplo', { conhecida: true }) });
      await queda(net.id, '2027-01-16');
      const [a, b] = [corpoDe(await recado(net.id, 'quedas')), corpoDe(await recado(net.id, 'quedas', l.paulo))];
      const vez = (...fns: (() => Promise<any>)[]) => l.juntas([`select pg_advisory_xact_lock(hashtext($1), 0)`, [`pedido-pronto:${l.NORTE}`]], ...fns);
      const juntos = await vez(() => mandar(a), () => mandar(b, l.paulo));
      expect(juntos.map((x) => (x.status === 'fulfilled' ? 'foi' : (x.reason as any).response.code)).sort()).toEqual(['JA_MANDADO', 'foi']);
      expect(l.rede.saidas).toHaveLength(2);
    });

    it('duas pessoas abrindo o mesmo recado ficam com o mesmo número', async () => {
      const id = await comBoleto(await empresa('Imobiliária Vila Nova', { conhecida: true }));
      const juntos = await l.juntas([`select pg_advisory_xact_lock(hashtext($1), 0)`, [`pedido-pronto:${l.NORTE}`]], () => recado(id, 'boleto'), () => recado(id, 'boleto', l.sonia));
      const frases = juntos.map((x) => (x as PromiseFulfilledResult<any>).value.previa.frase);
      expect(new Set(frases).size).toBe(1);
      expect(await l.q(`select count(*)::int as n from contrato_loja_recado where contrato_id = $1`, [id])).toEqual([{ n: 1 }]);
    });

    it('o que mudou enquanto a pessoa olhava não sai: outra queda, o contato, a empresa do contrato', async () => {
      const provedor = await empresa('Provedor Exemplo', { conhecida: true });
      const { id } = await l.internet({ fornecedorId: provedor });
      await queda(id, '2027-01-16');
      const antesDaOutra = await recado(id, 'quedas');
      expect(antesDaOutra.texto).toContain('caiu uma vez: dia 16');
      await queda(id, '2027-01-23');
      await expect(mandar(corpoDe(antesDaOutra))).rejects.toMatchObject(codigo('RECADO_MUDOU'));
      const r = await recado(id, 'quedas');
      expect(r.texto).toContain('caiu 2 vezes: dia 16');

      await l.q(`update fornecedor set email = 'outra@empresa.test' where id = $1`, [provedor]);
      await expect(mandar(corpoDe(r))).rejects.toMatchObject(codigo('CONTATO_MUDOU'));
      await l.q(`update fornecedor set email = null where id = $1`, [provedor]);
      const semCanal = await recado(id, 'quedas');
      expect(semCanal.previa.mensagens[0]).toMatchObject({ canal: null, impede: expect.arrayContaining(['Falta o e-mail dele em Cadastros › Fornecedores.']) });
      await expect(mandar(corpoDe(r))).rejects.toMatchObject(codigo('SEM_CANAL'));

      await l.q(`update fornecedor set email = $2 where id = $1`, [provedor, r.previa.mensagens[0].para]);
      for (const [texto, code] of [['Oi', 'TEXTO_INVALIDO'], ['a'.repeat(4001), 'TEXTO_INVALIDO']]) await expect(mandar(corpoDe(r, {}, texto))).rejects.toMatchObject(codigo(code));
      await expect(mandar({ ...corpoDe(r), itens: corpoDe(r).itens.map((i: any) => ({ ...i, marcas: [] })) })).rejects.toMatchObject(codigo('SEM_MARCAS'));
      await l.rota('mudar', l.sergio, { id, body: { versao: (await l.abrir(id)).versao, fornecedorId: await empresa('Outro Provedor', { conhecida: true }) } });
      await expect(mandar(corpoDe(r))).rejects.toMatchObject(codigo('RECADO_MUDOU'));
      expect(l.rede.saidas).toEqual([]);
    });

    it('o contato que mudou desde o último envio pede o PIN, e avisa do golpe', async () => {
      const provedor = await empresa('Provedor Exemplo', { conhecida: true });
      const { id } = await l.internet({ fornecedorId: provedor });
      await queda(id, '2027-01-16');
      await mandar(corpoDe(await recado(id, 'quedas')));
      await queda(id, '2027-01-23');
      await l.q(`update fornecedor set email = 'nova.caixa@empresa.test' where id = $1`, [provedor]);
      const r = await recado(id, 'quedas');
      expect(r.previa).toMatchObject({ pin: true, avisosDoPin: ['O contato de Provedor Exemplo mudou desde o último envio. Se a mudança chegou por mensagem, telefone antes, no número que você já tinha.'] });
      await expect(mandar(corpoDe(r))).rejects.toMatchObject(codigo('FALTA_PIN'));
      expect(l.rede.saidas).toHaveLength(1);
    });

    it('a carta de saída pede o PIN mesmo com o contato conhecido, e não cancela nada aqui', async () => {
      const { id } = await l.internet({ fornecedorId: await empresa('Provedor Exemplo', { conhecida: true }) });
      const r = await recado(id, 'cancelar');
      expect(r.texto).toContain('a partir de 08/03/2027, depois do fim da fidelidade');
      expect(r.previa).toMatchObject({ pin: true, avisosDoPin: ['O PIN entra porque esta carta acaba com um serviço que a loja usa.'] });
      await expect(mandar(corpoDe(r))).rejects.toMatchObject(codigo('FALTA_PIN'));
      expect(await mandar(corpoDe(r, { pin: PIN }))).toMatchObject({ depois: 'Só troque depois de a internet nova estar funcionando.' });
      expect((await l.abrir(id)).encerrado).toBe(false);
      // No outro dia a data da carta é a mesma, e ela não nasce de novo.
      jest.setSystemTime(as10('2027-02-01'));
      expect(await recado(id, 'cancelar')).toMatchObject({ previa: null, ultimo: { situacao: 'sem_resposta' } });
    });

    it('o gerente pede o desconto das quedas e a retirada da loja dele; o resto é do presidente', async () => {
      const provedor = await empresa('Provedor Exemplo', { conhecida: true });
      const { id } = await l.internet({ fornecedorId: provedor });
      await queda(id, '2027-01-16');
      expect(await pede(l.paulo)).toMatchObject([{ titulo: 'Pedir o desconto das quedas da internet' }]);
      const r = await recado(id, 'quedas', l.paulo);
      expect(semSorteio(r)).not.toMatch(/R\$|189,90|18990/);
      for (const qual of ['boleto', 'perguntas', 'certificado', 'cancelar']) await expect(recado(id, qual, l.paulo)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(recado(id, 'qualquer', l.paulo)).rejects.toMatchObject(codigo('RECADO_NAO_ENCONTRADO'));

      // O número de um recado do presidente é, para ele, como o que não existe. E o da outra loja e o da outra empresa também.
      const carta = await recado(id, 'cancelar');
      await expect(mandar(corpoDe(carta, { pin: PIN }), l.paulo)).rejects.toMatchObject(codigo('RECADO_NAO_ENCONTRADO'));
      await expect(recado(id, 'quedas', l.marina)).rejects.toMatchObject(codigo('CONTRATO_NAO_ENCONTRADO'));
      await expect(mandar(corpoDe(r), l.marina)).rejects.toMatchObject(codigo('CONTRATO_NAO_ENCONTRADO'));
      await expect(mandar(corpoDe(r), l.vizinha)).rejects.toMatchObject(codigo('RECADO_NAO_ENCONTRADO'));
      await expect(mandar(corpoDe(r), l.suporte)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
      await expect(l.rota('recadoDaCompra', l.paulo, { body: { chave: 'compra-1' } })).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      expect(l.rede.saidas).toEqual([]);

      const foi = await mandar(corpoDe(r), l.paulo);
      expect(foi).toMatchObject({ depois: 'Confira o desconto na próxima conta.', envios: [{ situacao: 'mandado', quem: 'Paulo Reis' }] });
      expect(await pede(l.paulo)).toEqual([]);
      await mandar(corpoDe(carta, { pin: PIN }));
      expect((await l.abrir(id, l.paulo)).recados.map((x: any) => x.qual)).toEqual(['quedas']);
      expect((await l.abrir(id)).recados.map((x: any) => x.qual).sort()).toEqual(['cancelar', 'quedas']);
      await expect(l.rota('respostaDoRecado', l.vizinha, { params: { envioId: foi.envios[0].id }, body: {} })).rejects.toMatchObject(codigo('ENVIO_NAO_ENCONTRADO'));
      // Outra queda no mês é outro assunto: volta a pedir.
      await queda(id, '2027-01-23');
      expect(await pede(l.paulo)).toMatchObject([{ detalhe: 'Foram 2 em janeiro. Cada uma pode virar desconto' }]);
    });

    it('sem a empresa no cadastro, ou com o envio desligado, o texto vem para copiar e nada é gravado', async () => {
      const id = await comBoleto();
      const n = await rascunhos();
      expect(await recado(id, 'boleto')).toMatchObject({ previa: null, ultimo: null, naoManda: expect.stringContaining('Cadastros › Fornecedores'), texto: expect.stringContaining('O aluguel de janeiro') });
      const emprestado = await l.guardar({ tipo: 'emprestado', nome: 'Freezer emprestado', comQuem: 'Sorvetes Exemplo', onde: 'no salão' });
      expect((await recado(emprestado.id, 'devolver', l.paulo)).naoManda).toBe('Copie o texto e mande você. Para o Regem mandar, o presidente escolhe a empresa nos dados do contrato.');

      const com = await comBoleto(await empresa('Imobiliária Vila Nova', { conhecida: true }));
      delete process.env.COMPRAS_PRONTAS;
      try {
        expect(await recado(com, 'boleto')).toMatchObject({ previa: null, naoManda: 'O envio pelo Regem ainda não está ligado nesta empresa. Copie o texto e mande você.' });
        const corpo = { enviar: 'enviar 1', tentativa: randomUUID(), itens: [{ id: randomUUID(), versao: 1, canal: 'email', para: 'a@b.test', texto: 'Bom dia. Um texto qualquer.' }] };
        await expect(mandar(corpo)).rejects.toMatchObject(codigo('COMPRAS_DESLIGADAS'));
      } finally {
        process.env.COMPRAS_PRONTAS = '1';
      }
      expect(await rascunhos()).toBe(n);
      expect(l.rede.saidas).toEqual([]);
    });

    it('o recado que não cabe: o boleto certo, a internet sem queda, o contrato encerrado', async () => {
      const { id } = await l.aluguel();
      await expect(recado(id, 'boleto')).rejects.toMatchObject(codigo('NAO_CABE'));
      await expect(recado(id, 'perguntas')).rejects.toMatchObject(codigo('NAO_CABE'));
      const net = await l.internet();
      await expect(recado(net.id, 'quedas')).rejects.toMatchObject(codigo('NAO_CABE'));
      await l.rota('encerrar', l.sergio, { id: net.id, body: { versao: 1 } });
      await expect(recado(net.id, 'cancelar')).rejects.toMatchObject(codigo('JA_ENCERRADO'));
    });

    it('sem saber se foi, nada sai de novo sozinho: a pessoa confere com a empresa e diz', async () => {
      const id = await comBoleto(await empresa('Imobiliária Vila Nova', { conhecida: true }));
      l.rede.noEmail = async () => {
        throw Object.assign(new Error('socket hang up'), { name: 'AbortError' });
      };
      const foi = await mandar(corpoDe(await recado(id, 'boleto')));
      const envioId = foi.envios[0].id;
      expect(foi).toMatchObject({ depois: null, envios: [{ situacao: 'nao_sei', podeResolver: true }] });
      // Na dúvida, a história não diz que mandou, e o pedido continua de pé.
      expect((await l.historiaDe(id)).map((e) => e.acao)).not.toContain('mandou_recado');
      expect(await pede()).toMatchObject([{ detalhe: 'Veio R$ 711,40 a mais por mês' }]);
      expect(await recado(id, 'boleto')).toMatchObject({ previa: null, ultimo: { situacao: 'nao_sei' } });
      await expect(l.rota('respostaDoRecado', l.sergio, { params: { envioId }, body: {} })).rejects.toMatchObject(codigo('ENVIO_NAO_FOI'));

      const resolver = (recebeu: boolean) => l.rota('resolverRecado', l.sergio, { params: { envioId }, body: { recebeu } });
      expect(await resolver(false)).toMatchObject({ repetido: false, envios: [{ situacao: 'nao_saiu', frase: 'Sérgio Lima conferiu com o fornecedor: não chegou.' }] });
      expect(await resolver(false)).toMatchObject({ repetido: true });
      await expect(resolver(true)).rejects.toMatchObject(codigo('ENVIO_RESOLVIDO'));
      l.rede.noEmail = async () => l.rede.aceito();
      const denovo = await recado(id, 'boleto');
      expect(denovo).toMatchObject({ ultimo: { situacao: 'nao_saiu' }, previa: { frase: expect.stringMatching(/^enviar \d+$/) } });
      await mandar(corpoDe(denovo));
      expect(l.rede.saidas).toHaveLength(2);
    });

    it('a resposta que chegou pelo WhatsApp da loja pede que alguém a leia', async () => {
      const id = await comBoleto(await empresa('Imobiliária Vila Nova', { conhecida: true }));
      const { envios: [e] } = await mandar(corpoDe(await recado(id, 'boleto')));
      const chegou = [{ id: 'wamid.1', em: as10('2027-01-29').toISOString(), texto: 'Vamos olhar', quem: null }];
      await l.q(`update compra_envio set respondido_em = $2, respostas = $3::jsonb where id = $1`, [e.id, as10('2027-01-29'), JSON.stringify(chegou)]);
      expect(await pede()).toMatchObject([{ detalhe: 'Responderam hoje. Veja o que disseram' }]);
      expect((await l.abrir(id)).recados).toMatchObject([{ lembroEm: null, envio: { respostas: [{ texto: 'Vamos olhar', quem: null }] } }]);
      await l.rota('respostaDoRecado', l.sergio, { params: { envioId: e.id }, body: {} });
      expect(await pede()).toEqual([]);
    });

    it('o recado da compra do caixa: o texto que o caixa escreveu, uma vez por data', async () => {
      const compra = { nome: 'Carnes do Vale', fornecedorId: await empresa('Carnes do Vale', { conhecida: true }), lojaId: l.CENTRO, chave: `costume:${randomUUID()}:2027-02-04`, para: '2027-02-09', texto: 'Bom dia. Dá para entregar na terça, 09/02, em vez da quinta? O pedido é o mesmo.' };
      const abrir = () => l.rota('recadoDaCompra', l.sergio, { body: { chave: 'compra-1' } });
      await expect(abrir()).rejects.toMatchObject(codigo('CAIXA_MUDOU'));
      await expect(l.rota('recadoDaCompra', l.sergio, { body: { chave: 'retirada' } })).rejects.toBeDefined();
      l.caixaDosDias.compra = compra;
      try {
        const r = await abrir();
        expect(r).toMatchObject({ qual: 'compra', titulo: 'Pedir outra data de entrega', sobre: 'Carnes do Vale', previa: { pin: false } });
        expect(r.texto).toBe(`${compra.texto}\n\nTeste fiscalização, Loja Centro`);
        expect(await mandar(corpoDe(r))).toMatchObject({ depois: 'Quando o fornecedor disser que sim, mude a data no caixa.', envios: [{ situacao: 'mandado' }] });
        expect(await abrir()).toMatchObject({ previa: null, ultimo: { situacao: 'mandado' } });
        l.caixaDosDias.compra = { ...compra, fornecedorId: null };
        expect(await abrir()).toMatchObject({ previa: null, texto: compra.texto, naoManda: expect.stringContaining('Cadastros › Fornecedores') });
        expect((await l.q(`select acao from audit_log where tenant_id = $1 and acao like '%caixa_mandou_recado'`, [l.T])).map((t) => t.acao)).toEqual(['so_presidente_caixa_mandou_recado']);
      } finally {
        l.caixaDosDias.compra = null;
      }
    });

    it('as compras não acham o número de um recado daqui', async () => {
      const id = await comBoleto(await empresa('Imobiliária Vila Nova', { conhecida: true }));
      const r = await recado(id, 'boleto');
      const numero = Number(/\d+/.exec(r.previa.frase)![0]);
      expect(await l.q(`select numero from compra_rascunho where tenant_id = $1 and numero = $2`, [l.T, numero])).toHaveLength(1);
      expect(await lerPelosNumeros(l.db, l.T, [l.CENTRO, l.NORTE], [numero])).toEqual([]);
    });

    it('com a separação por empresa ligada no banco, o caminho inteiro anda; e com uma conexão só também', async () => {
      const provedor = await empresa('Provedor Exemplo', { conhecida: true });
      const { id } = await l.internet({ fornecedorId: provedor });
      await queda(id, '2027-01-16');
      const s = montarContratos(l.comBarreira, l.rede);
      await comEmpresaNoBanco(l.T, async () => {
        const r = await s.recados.abrir(l.sergio, null, id, 'quedas');
        expect(await s.recados.mandar(l.sergio, null, corpoDe(r))).toMatchObject({ envios: [{ situacao: 'mandado' }] });
      });
      await expect(comEmpresaNoBanco(l.OUTRA, () => s.recados.abrir(l.sergio, null, id, 'quedas'))).rejects.toBeDefined();

      const uma = new Pool({ connectionString: url(), max: 1, connectionTimeoutMillis: 5000 });
      try {
        const db: any = drizzle(uma);
        const so = montarContratos({ ...l, db, auditoria: new AuditoriaService(db) }, l.rede);
        const r = await so.recados.abrir(l.sergio, null, id, 'cancelar');
        expect(await so.recados.mandar(l.sergio, null, corpoDe(r, { pin: PIN }))).toMatchObject({ envios: [{ situacao: 'mandado' }] });
      } finally {
        await uma.end();
      }
    });
  });
}
