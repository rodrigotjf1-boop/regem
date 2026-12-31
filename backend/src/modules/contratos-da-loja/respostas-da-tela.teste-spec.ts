import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import type { AuthUser } from '../../auth/auth-user';
import { cifrar } from '../../common/cifra-segredo';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { umPapel } from '../fiscalizacao/a-loja-do-fiscal.teste-spec';
import type { CorreioDeMentira } from '../pacote-contador/pacote-correio.teste-spec';
import { comOPacoteLigado } from '../saude-trabalho/acidente-pg.teste-spec';
import { abrirOsContratos, ALUGUEL_EM_DUVIDA, DIA, insere, type LojaDosContratos, SEGURO } from './a-loja-dos-contratos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS DE VERDADE DO ROTEIRO DE TELA (`frontend/roteiros/contratos-da-loja.mjs`) e da conferência entre a tela e a porta
// (`frontend/scripts/check-contratos-da-loja.mjs`): cada chamada que a tela faz, com o corpo que ela manda e o que a rota devolve, numa empresa
// inventada, com "hoje" em 29/01/2027. Toda rodada confere que os campos continuam os mesmos (ERR-1919); para gravar de novo, a
// `contratos-da-loja-pg.spec` inteira com GRAVAR_RESPOSTAS=1.

const PIN = '604817';
const DO_AMBIENTE = { COMPRAS_PRONTAS: '1', RESEND_API_KEY: 're_de_mentira', SEGREDOS_CHAVE: Buffer.alloc(32, 7).toString('base64') };

export function provaDasRespostas(url: () => string): void {
  describe('as respostas do roteiro de tela', () => {
    const gravar = respostasDoRoteiro('contratos-da-loja-respostas.json');
    let l: LojaDosContratos;
    const de = {} as Record<'aluguel' | 'duvida' | 'seguro' | 'internet' | 'porta' | 'marca' | 'proposta' | 'freezer' | 'velho', string>;

    /** Só a resposta chamada de recusa pode ser uma. */
    const recusa = (nome: string) => (err: any): unknown => {
      if (!err?.getStatus || !nome.startsWith('recusa · ')) throw err;
      return { status: err.getStatus(), ...err.getResponse() };
    };
    type Pedido = Parameters<LojaDosContratos['rota']>[2] & { quem?: AuthUser };
    /** Uma leitura, ou um envio sem corpo. */
    const ler = async (nome: string, metodo: Parameters<LojaDosContratos['rota']>[0], { quem, ...o }: Pedido = {}): Promise<any> => {
      const resposta: any = await Promise.resolve(l.rota(metodo, quem ?? l.sergio, o)).catch(recusa(nome));
      gravar(nome, resposta);
      return resposta;
    };
    /** Um envio: o corpo que a tela tem de mandar, e o que voltou. */
    const enviar = async (nome: string, metodo: Parameters<LojaDosContratos['rota']>[0], body: object, { quem, ...o }: Pedido = {}): Promise<any> => {
      const resposta: any = await Promise.resolve(l.rota(metodo, quem ?? l.sergio, { ...o, body })).catch(recusa(nome));
      gravar(nome, { corpo: body, resposta });
      return resposta;
    };
    const contrato = (nome: string, id: string, quem?: AuthUser) => ler(`contrato · ${nome}`, 'detalhe', { id, quem });
    const recado = (id: string, qual: string, quem?: AuthUser) => ler(`recado · ${qual}`, 'abrirRecado', { id, params: { qual }, quem });
    const doRecado = (r: any, mais: object = {}) => ({
      enviar: r.previa.frase, itens: r.previa.mensagens.map((m: any) => ({ id: m.rascunhoId, versao: m.versao, canal: m.canal, para: m.para, texto: m.texto })), tentativa: randomUUID(), ...mais,
    });
    const empresa = (nome: string, email: string) => insere(l.pool, 'fornecedor', { tenant_id: l.T, nome, email }).then((f) => f.id as string);

    const antes: Record<string, string | undefined> = {};
    beforeAll(async () => {
      for (const [k, v] of Object.entries(DO_AMBIENTE)) [antes[k], process.env[k]] = [process.env[k], v];
      l = await abrirOsContratos(url());
      const hash = await bcrypt.hash(PIN, 4);
      for (const u of [l.sergio, l.paulo]) {
        await l.q(`update colaborador set email = $2 where id = $1`, [u.colaboradorId, `${u.colaboradorId.slice(0, 8)}@loja.test`]);
        await insere(l.pool, 'mister_aprovacao', { tenant_id: l.T, colaborador_id: u.colaboradorId, pin_hash: hash, frase: cifrar('pão na chapa') });
      }
      await l.q(`update advogado set email = 'reis@advocacia.exemplo', whatsapp = '5511960000001' where tenant_id = $1`, [l.T]);
      await insere(l.pool, 'cardapio_config', { tenant_id: l.T, token: `contratos-${randomUUID()}`, provedor: 'evolution', evolution_instancia: `loja-${l.T}` });
    });
    afterAll(async () => {
      await l?.fechar();
      for (const [k, v] of Object.entries(antes)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });

    it('a lista desligada, a vazia, e a da loja com um contrato de cada tipo', async () => {
      gravar('hoje', DIA);
      gravar('lojas', [{ id: l.CENTRO, nome: 'Loja Centro', ativo: true }, { id: l.NORTE, nome: 'Loja Norte', ativo: true }]);
      await l.desligada(() => ler('lista · desligada', 'listar'));
      await l.desligada(() => ler('recusa · desligada', 'opcoes'));
      await ler('lista · vazia', 'listar');

      const imobiliaria = await empresa('Imobiliária Vila Nova', 'locacao@vilanova.exemplo');
      const provedor = await empresa('Provedor Exemplo', 'atende@provedor.exemplo');
      await ler('opcoes', 'opcoes');
      await ler('pin', 'verPin');
      // O que a tela manda ao guardar, com tudo preenchido.
      const cheio = {
        id: randomUUID(), tipo: 'aluguel', lojaId: l.NORTE, nome: 'Aluguel da Loja Norte', comQuem: 'Imobiliária Vila Nova', fornecedorId: imobiliaria, valorCentavos: 1_100_000, diaDoMes: 5, comecaEm: '2021-11-01', acabaEm: '2026-10-31',
        indice: 'IGP-M', mesDoReajuste: 1, garantias: ['fianca'],
      };
      await enviar('guardar · o aluguel', 'guardar', cheio);
      await enviar('recusa · chave usada', 'guardar', { ...cheio, nome: 'Outro nome' });
      de.aluguel = cheio.id;
      de.internet = (await l.internet({ fornecedorId: provedor })).id;
      de.porta = (await l.guardar({ tipo: 'servico', ramo: 'seguranca', nome: 'Segurança da porta', comQuem: 'Vigia Exemplo' })).id;
      de.marca = (await l.guardar({ tipo: 'marca', nome: 'Marca Burger da Praça', lojaId: null, acabaEm: '2027-06-22' })).id;
      de.proposta = (await l.guardar({ tipo: 'proposta', nome: 'Exclusividade com um aplicativo', lojaId: null, acabaEm: '2027-02-05' })).id;
      de.freezer = (await l.guardar({ tipo: 'emprestado', nome: 'Freezer emprestado', comQuem: 'Sorvetes Exemplo', onde: 'no salão' })).id;
      de.velho = (await l.guardar({ tipo: 'servico', ramo: 'outro', nome: 'Sistema antigo' })).id;
      await l.rota('encerrar', l.sergio, { id: de.velho, body: { versao: 1 } });
      de.duvida = (await l.peloLeitor(ALUGUEL_EM_DUVIDA)).id;
      de.seguro = (await l.peloLeitor(SEGURO)).id;
      for (const [dia, das, ate] of [['2027-01-12', '19:10', '20:05'], ['2027-01-23', '20:30', '22:00']]) await l.rota('anotarQueda', l.paulo, { id: de.internet, body: { id: randomUUID(), dia, das, ate } });

      await ler('lista', 'listar');
      await ler('lista · gerente', 'listar', { quem: l.paulo });
      await ler('encerrados', 'encerrados');
      for (const nome of Object.keys(de) as (keyof typeof de)[]) await contrato(nome, de[nome]);
      await contrato('internet, do gerente', de.internet, l.paulo);
      await ler('recusa · não encontrado', 'detalhe', { id: de.marca, quem: l.paulo });
    });

    it('mudar, conferir a data, corrigir, lembrar, o certificado, a queda e acabou para a loja', async () => {
      await enviar('mudar', 'mudar', { versao: 1, valorCentavos: 4_500, onde: null }, { id: de.freezer });
      await enviar('recusa · o contrato mudou', 'mudar', { versao: 1, nome: 'Freezer' }, { id: de.freezer });
      await enviar('data · conferir', 'conferir', { versao: 0, dia: '2028-06-30' }, { id: de.duvida });
      await contrato('duvida conferida', de.duvida);
      await enviar('data · corrigir', 'data', { versao: 1, qual: 'fim', dia: '2028-07-31' }, { id: de.duvida });
      await enviar('data · o mês do reajuste', 'data', { versao: 2, qual: 'mes_reajuste', mes: 8 }, { id: de.duvida });
      await enviar('lembrete', 'lembrete', { versao: 1, dia: '2027-03-01' }, { id: de.marca });
      await contrato('marca com lembrete', de.marca);
      await enviar('certificado', 'certificado', { versao: 1, ate: '2027-08-31' }, { id: de.porta });
      await enviar('queda', 'anotarQueda', { id: randomUUID(), dia: '2027-01-25', das: '18:00', ate: '18:40' }, { id: de.internet, quem: l.paulo });
      const { quedas } = await contrato('internet com mais uma queda', de.internet);
      await ler('queda · tirar', 'tirarQueda', { id: de.internet, params: { quedaId: quedas[quedas.length - 1].id } });
      // A queda que o servidor da loja mediu: a janela já a traz. Anotada e tirada, ela não volta, e o resto do roteiro segue como estava.
      await insere(l.pool, 'lucro_internet_queda', {
        id: randomUUID(), tenant_id: l.T, unidade_id: l.NORTE, caiu_em: '2027-01-18T22:10:20Z', voltou_em: '2027-01-18T23:02:00Z', conclusao: 'internet',
      });
      const { vistas } = await contrato('internet com queda vista', de.internet);
      await enviar('queda · a vista', 'anotarQueda', vistas[0], { id: de.internet, quem: l.paulo });
      await contrato('internet com a vista anotada', de.internet);
      await l.rota('tirarQueda', l.paulo, { id: de.internet, params: { quedaId: vistas[0].id } });
      await ler('papel · guardar', 'papel', { id: de.freezer, file: umPapel() });
      await enviar('encerrar', 'encerrar', { versao: 3 }, { id: de.freezer });
      await contrato('freezer encerrado', de.freezer);
      await enviar('voltar', 'voltar', { versao: 4 }, { id: de.freezer });
    });

    it('o boleto do reajuste e a conta da exclusividade', async () => {
      const boleto = {
        versao: 1, id: randomUUID(), mes: '2027-01', baseCentavos: 1_100_000, veioCentavos: 1_240_000, indice: 'IGP-M', indiceCentesimos: 626, indiceMes: '2026-12', fonte: 'Site da FGV', certoCentavos: 1_168_860,
      };
      await enviar('recusa · a conta mudou', 'reajuste', { ...boleto, certoCentavos: 1_168_861 }, { id: de.aluguel });
      await enviar('boleto · conferir', 'reajuste', boleto, { id: de.aluguel });
      await contrato('aluguel com o boleto', de.aluguel);
      await ler('exclusividade · vendas', 'vendas', { id: de.proposta });
      const conta = { ondeFica: 'iFood', vendeOndeFicaCentavos: 6_200_000, ondeSai: '99', vendeOndeSaiCentavos: 1_140_000, sobraCentesimos: 2200, menosComissaoCentesimos: 300 };
      await enviar('exclusividade · conta', 'exclusividade', { versao: 1, ...conta }, { id: de.proposta });
      await contrato('proposta com a conta', de.proposta);
      await ler('resposta · não aceito', 'resposta', { id: de.proposta, query: { qual: 'nao_aceito' } });
    });

    it('os recados: o do boleto com o PIN, o das quedas pelo gerente, o que só se copia, a carta de saída e o da compra do caixa', async () => {
      jest.spyOn(global, 'fetch').mockImplementation(l.rede.fetch as any);
      try {
        const r = await recado(de.aluguel, 'boleto');
        await enviar('recusa · frase errada', 'mandarRecado', { ...doRecado(r), enviar: 'enviar 99999', pin: PIN });
        const errado = await enviar('recusa · PIN errado', 'mandarRecado', doRecado(r, { pin: '111222' }));
        expect(errado).toMatchObject({ code: 'PIN_ERRADO' });
        const foi = await enviar('recado · mandar', 'mandarRecado', doRecado(r, { pin: PIN }));
        expect(foi).toMatchObject({ envios: [{ situacao: 'mandado' }] });
        await contrato('aluguel com o recado', de.aluguel);
        await enviar('recado · responderam', 'respostaDoRecado', { texto: 'Vamos corrigir.' }, { params: { envioId: foi.envios[0].id } });
        await recado(de.internet, 'quedas', l.paulo);
        await recado(de.internet, 'cancelar');
        await recado(de.seguro, 'perguntas');
        await recado(de.porta, 'certificado');
        await recado(de.freezer, 'devolver');
        // Sem saber se foi: a pessoa confere com a empresa e diz.
        const duvidoso = await l.rota('abrirRecado', l.sergio, { id: de.internet, params: { qual: 'quedas' } }) as any;
        l.rede.noEmail = async () => {
          throw new Error('a rede caiu no meio');
        };
        const naoSei: any = await enviar('recado · não sei se foi', 'mandarRecado', doRecado(duvidoso, { pin: PIN }));
        await contrato('internet com o recado em dúvida', de.internet);
        await enviar('recado · chegou', 'resolverRecado', { recebeu: true }, { params: { envioId: naoSei.envios[0].id } });
        l.rede.noEmail = async () => l.rede.aceito();
        l.caixaDosDias.compra = {
          nome: 'Carnes do Vale', fornecedorId: await empresa('Carnes do Vale', 'pedidos@carnesdovale.exemplo'), lojaId: l.CENTRO, chave: `costume:${randomUUID()}:2027-02-04`, para: '2027-02-09',
          texto: 'Bom dia. Dá para entregar na terça, 09/02, em vez de quinta, 04/02? O pedido é o mesmo de sempre.',
        };
        await enviar('recado · compra', 'recadoDaCompra', { chave: 'compra-1' });
      } finally {
        jest.restoreAllMocks();
        l.caixaDosDias.compra = null;
      }
    });

    it('os ajustes', async () => {
      await ler('ajustes', 'verAjustes');
      await enviar('ajustes · salvar', 'mudarAjustes', { versao: 0, primeiroAviso: 60 });
      await enviar('recusa · os ajustes mudaram', 'mudarAjustes', { versao: 0, conferirReajuste: false });
    });

    it('a pasta sem o envio ligado: dá para baixar, e a tela diz por que não manda', async () => {
      const papel: any = await l.vencimentos.guardar(l.sergio, null, { unidadeId: l.NORTE, tipo: 'aluguel', nome: 'Contrato de aluguel', venceEm: '2026-10-31' } as any, umPapel(`O contrato ${randomUUID()}`) as any);
      await enviar('papel · ligar', 'papel', { papelId: papel.id }, { id: de.aluguel });
      const t = await ler('pasta · sem o envio', 'verPasta', { id: de.aluguel });
      expect(t.naoManda).toBeTruthy();
    });

    describe('a pasta', () => {
      comOPacoteLigado({ ligar: () => l.correio.ligar(), desligar: () => l?.correio.desligar(), limpar: () => l?.correio.limpar() } as unknown as CorreioDeMentira);
      it('com o envio ligado: mandar, lembrar e parar', async () => {
        const t = await ler('pasta', 'verPasta', { id: de.aluguel });
        const itens = t.itens.filter((i: any) => !i.porque).map((i: any) => i.chave);
        const r = await enviar('pasta · mandar', 'mandarPasta', { itens, para: t.para.id, visto: t.visto, escrito: `enviar ${itens.length}`, pin: PIN, chave: randomUUID() }, { id: de.aluguel });
        expect(r).toMatchObject({ pendente: false, pasta: { vale: true } });
        await contrato('aluguel com a pasta', de.aluguel);
        const params = { pastaId: r.pasta.id };
        await ler('pasta · lembrar', 'lembrarPasta', { id: de.aluguel, params });
        await ler('pasta · parar', 'pararPasta', { id: de.aluguel, params });
        await contrato('aluguel com a pasta parada', de.aluguel);
      });
    });
  });
}
