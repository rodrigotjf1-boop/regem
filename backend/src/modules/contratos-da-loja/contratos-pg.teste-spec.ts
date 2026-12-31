import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { umPapel } from '../fiscalizacao/a-loja-do-fiscal.teste-spec';
import { abrirOsContratos, ALUGUEL, ALUGUEL_EM_DUVIDA, codigo, DIA, insere, type LojaDosContratos, MAIS_CINCO_ANOS, montarContratos, SEGURO } from './a-loja-dos-contratos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CONTRATOS PELAS ROTAS, com o banco de verdade: o que cada um vê, a data que só vale conferida, o boleto do reajuste, as quedas e o papel.

const semNbsp = <T>(v: T): T => JSON.parse(JSON.stringify(v).replace(/\u00a0/g, ' ')) as T;

export function provaDosContratos(url: () => string): void {
  describe('os contratos pelas rotas', () => {
    let l: LojaDosContratos;
    beforeAll(async () => {
      l = await abrirOsContratos(url());
    });
    afterEach(() => l.limpar());
    afterAll(() => l?.fechar());

    describe('ligada e desligada', () => {
      it('desligada, a parte não existe: a lista diz só isso, o resto recusa, e Vencimentos fica igual', async () => {
        const { id } = await l.aluguel();
        await l.peloLeitor(ALUGUEL);
        const comEla = await l.vencimentos.listar(l.sergio, null);
        await l.desligada(async () => {
          expect(await l.listar()).toEqual({ ligada: false });
          for (const metodo of ['opcoes', 'encerrados', 'verAjustes', 'mudarAjustes', 'detalhe', 'guardar', 'mudar', 'papel', 'conferir', 'data', 'lembrete', 'certificado', 'reajuste', 'desfazerReajuste', 'vendas', 'exclusividade', 'anotarQueda', 'tirarQueda', 'encerrar', 'voltar', 'verPin', 'abrirRecado', 'recadoDaCompra', 'mandarRecado', 'resolverRecado', 'respostaDoRecado', 'verPasta', 'mandarPasta', 'lembrarPasta', 'pararPasta'] as const)
            await expect(l.rota(metodo, l.sergio, { id, params: { reajusteId: randomUUID(), quedaId: randomUUID(), envioId: randomUUID(), pastaId: randomUUID(), qual: 'boleto' }, body: {} })).rejects.toMatchObject(codigo('CONTRATOS_DESLIGADOS'));
          expect(await l.vencimentos.listar(l.sergio, null)).toEqual(comEla);
        });
      });

      it('o suporte da DMS não vê nem mexe; sem contrato nenhum, a lista vem vazia', async () => {
        expect(await l.listar(l.suporte)).toEqual({ ligada: false });
        await expect(l.rota('encerrados', l.suporte)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
        expect(await l.listar()).toMatchObject({ ligada: true, presidente: true, loja: 'Todas as lojas', faixa: null, pede: [], proximas: [], contratos: [], encerrados: 0 });
      });
    });

    describe('o que já está em Vencimentos', () => {
      it('o aluguel e o seguro guardados lá aparecem sem ninguém digitar de novo, com o que o papel diz', async () => {
        const a = await l.peloLeitor(ALUGUEL);
        await l.peloLeitor(SEGURO, { loja: l.NORTE });
        const r = semNbsp(await l.listar());
        expect(r.contratos.map((c: any) => [c.nome, c.comQuem, c.quando, c.falta, c.porMes, c.situacaoNome])).toEqual([
          ['Seguro da Loja Norte', 'Seguradora Exemplo S.A.', 'Acaba na segunda, 15/02', 'Em 17 dias', 'R$ 214,00', 'Pede você'],
          ['Aluguel da Loja Centro', 'Monte Azul Imóveis Ltda.', 'O prazo da renovação abre na quarta, 30/06', 'Em 152 dias', 'R$ 8.500,00', 'Chegando'],
        ]);
        expect(await l.q(`select count(*)::int as n from contrato_loja where tenant_id = $1`, [l.T])).toEqual([{ n: 0 }]);
        const d = semNbsp(await l.abrir(a.id));
        expect(d).toMatchObject({ id: a.id, versao: 0, historia: [], preencher: { papel: { id: a.id, temArquivo: true }, conferir: null, indice: 'IGP-M', mesDoReajuste: 7 } });
        const partes = Object.fromEntries(d.gaveta.partes.map((p: any) => [p.titulo, p]));
        expect(partes['O contrato'].linhas).toEqual(expect.arrayContaining([{ rotulo: 'Garantia', valor: 'Fiador e caução' }, { rotulo: 'Acaba em', valor: '30/06/2028' }, { rotulo: 'Vence', valor: 'Todo dia 10' }]));
        expect(partes['O que pede atenção'].itens).toEqual(['O contrato tem duas garantias. A lei só aceita uma. Pergunte ao advogado.', 'O papel diz que a loja abre mão da renovação. Pergunte ao advogado se isso vale.']);
      });

      it('a data em dúvida não vale: "Falta conferir", com o que cada leitura viu, e só um desses dias entra', async () => {
        const a = await l.peloLeitor(ALUGUEL_EM_DUVIDA);
        expect((await l.listar()).contratos).toMatchObject([{ situacao: 'papel', quando: 'Falta conferir a data', falta: null }]);
        const d = await l.abrir(a.id);
        expect(d.preencher.conferir).toEqual({ dia: '2028-06-30', outroDia: '2028-06-20', onde: expect.stringMatching(/página 2/i), trecho: null });
        expect(d.gaveta.partes.find((p: any) => p.titulo === 'De onde saiu').texto).toMatch(/Eu li duas vezes e não bateu: 30\/06\/2028 e 20\/06\/2028, na .*página 2.*A data só vale depois de você conferir com o papel\./);
        expect(d.gaveta.acoes[0]).toMatchObject({ acao: 'conferir', nome: 'Conferir a data', principal: true });
        await expect(l.rota('conferir', l.sergio, { id: a.id, body: { versao: 0, dia: '2028-06-29' } })).rejects.toMatchObject(codigo('DATA_MUDOU'));
        expect(await l.linhaDe(a.id)).toBeUndefined();
        const confere = () => l.rota('conferir', l.sergio, { id: a.id, body: { versao: 0, dia: '2028-06-30' } });
        expect(await confere()).toEqual({ ok: true, id: a.id, versao: 1 });
        expect(await confere()).toEqual({ ok: true, id: a.id, versao: 1, repetido: true });
        expect((await l.listar()).contratos).toMatchObject([{ id: a.id, situacao: 'perto' }]);
        // Nada do papel se copia: a linha guarda só a data que a pessoa conferiu.
        expect(await l.linhaDe(a.id)).toMatchObject({ acaba_em: '2028-06-30', papel_fim: '2028-06-30', conferido_por_nome: 'Sérgio Lima', com_quem: null, valor_centavos: null, papel_id: a.id, versao: 1 });
        expect(await l.historiaDe(a.id)).toEqual([{ acao: 'conferiu', detalhe: { dia: '2028-06-30' }, por_nome: 'Sérgio Lima' }]);
      });

      it('o contrato com aditivo vale pela data do aditivo; apagado o aditivo, volta a que a pessoa tinha conferido', async () => {
        const a = await l.peloLeitor(ALUGUEL_EM_DUVIDA);
        await l.rota('conferir', l.sergio, { id: a.id, body: { versao: 0, dia: '2028-06-30' } });
        const aditivo = await l.peloLeitor(MAIS_CINCO_ANOS, { aditivoDe: a.id });
        const com = (await l.listar()).contratos;
        expect(com).toMatchObject([{ id: a.id, quando: 'O prazo da renovação abre em 30/06/2032', situacao: 'dia' }]);
        await l.vencimentos.apagar(l.sergio, null, aditivo.id);
        expect((await l.listar()).contratos).toMatchObject([{ id: a.id, quando: 'O prazo da renovação abre na quarta, 30/06', situacao: 'perto' }]);
      });

      it('o que a pessoa corrige vale enquanto o papel disser a mesma data', async () => {
        const a = await l.peloLeitor(ALUGUEL);
        await l.rota('data', l.sergio, { id: a.id, body: { versao: 0, qual: 'fim', dia: '2028-07-31' } });
        const d = await l.abrir(a.id);
        expect(d.preencher).toMatchObject({ acabaEm: '2028-07-31', conferir: null });
        expect(d.gaveta.partes.find((p: any) => p.titulo === 'De onde saiu').texto).toContain('Ele diz 30/06/2028');
        await expect(l.rota('data', l.sergio, { id: a.id, body: { versao: 1, qual: 'comeco', dia: '2028-08-01' } })).rejects.toMatchObject(codigo('COMECO_DEPOIS'));
        await expect(l.rota('data', l.sergio, { id: a.id, body: { versao: 0, qual: 'comeco', dia: '2023-07-02' } })).rejects.toMatchObject(codigo('CONTRATO_MUDOU', { versao: 1 }));
        expect(await l.rota('data', l.sergio, { id: a.id, body: { versao: 1, qual: 'mes_reajuste', mes: 8 } })).toMatchObject({ versao: 2 });
        expect((await l.abrir(a.id)).preencher).toMatchObject({ mesDoReajuste: 8, indice: 'IGP-M' });
      });
    });

    describe('guardar um contrato', () => {
      it('a mesma tentativa é um contrato só, e a chave usada para outra coisa recusa', async () => {
        const id = randomUUID();
        expect(await l.internet({ id })).toMatchObject({ ok: true, versao: 1 });
        expect(await l.internet({ id })).toMatchObject({ ok: true, versao: 1, repetido: true });
        await expect(l.internet({ id, valorCentavos: 25_000 })).rejects.toMatchObject(codigo('CHAVE_USADA'));
        await expect(l.aluguel({ id })).rejects.toMatchObject(codigo('CHAVE_USADA'));
        expect(await l.historiaDe(id)).toEqual([{ acao: 'guardou', detalhe: {}, por_nome: 'Sérgio Lima' }]);
        // Depois de uma mudança, a repetição da primeira tentativa continua sendo só uma repetição.
        await l.rota('mudar', l.sergio, { id, body: { versao: 1, valorCentavos: 20_000 } });
        expect(await l.internet({ id })).toMatchObject({ versao: 2, repetido: true });
        expect((await l.linhaDe(id)).valor_centavos).toBe('20000');
      });

      it('confere o corpo inteiro antes de gravar', async () => {
        const casos: [Record<string, unknown>, string][] = [
          [{ garantias: ['fianca'] }, 'CAMPO_DE_OUTRO'], [{ comecaEm: '2027-04-01' }, 'COMECO_DEPOIS'], [{ lojaId: l.DA_OUTRA }, 'LOJA_NAO_ENCONTRADA'], [{ fornecedorId: randomUUID() }, 'FORNECEDOR_NAO_ENCONTRADO'],
          [{ nome: '   ' }, 'CORPO_INVALIDO'], [{ ramo: undefined }, 'CORPO_INVALIDO'], [{ valorCentavos: 10.5 }, 'CORPO_INVALIDO'], [{ acabaEm: '2027-02-30' }, 'CORPO_INVALIDO'], [{ assinar: true }, 'CORPO_INVALIDO'],
        ];
        for (const [mais, code] of casos) {
          const id = randomUUID();
          await expect(l.internet({ id, ...mais })).rejects.toMatchObject({ response: expect.objectContaining({ code }) });
          expect(await l.linhaDe(id)).toBeUndefined();
        }
        await expect(l.internet({ tipo: 'marca' })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
      });

      it('o fornecedor do cadastro dá o nome, e o de outra empresa não entra', async () => {
        const f = await insere(l.pool, 'fornecedor', { tenant_id: l.T, nome: 'Provedor do cadastro' });
        const deFora = await insere(l.pool, 'fornecedor', { tenant_id: l.OUTRA, nome: 'Provedor da outra' });
        await expect(l.internet({ comQuem: undefined, fornecedorId: deFora.id })).rejects.toMatchObject(codigo('FORNECEDOR_NAO_ENCONTRADO'));
        await l.internet({ comQuem: undefined, fornecedorId: f.id });
        expect((await l.listar()).contratos[0].comQuem).toBe('Provedor do cadastro');
        expect((await l.rota('opcoes', l.sergio)).fornecedores.map((x: any) => x.nome)).toContain('Provedor do cadastro');
      });

      it('mudar só o que veio; nulo apaga; o mesmo pedido outra vez não conta de novo', async () => {
        const { id } = await l.internet();
        const mudar = (body: Record<string, unknown>) => l.rota('mudar', l.sergio, { id, body });
        expect(await mudar({ versao: 1, sobre: '700 mega', comQuem: null })).toMatchObject({ versao: 2 });
        expect(await mudar({ versao: 1, sobre: '700 mega', comQuem: null })).toMatchObject({ versao: 2, repetido: true });
        expect(await mudar({ versao: 2, sobre: '700 mega' })).toMatchObject({ versao: 2, repetido: true });
        expect(await l.linhaDe(id)).toMatchObject({ com_quem: null, dados: { sobre: '700 mega' }, valor_centavos: '18990', dia_do_mes: 12 });
        await expect(mudar({ versao: 1, sobre: 'outra coisa' })).rejects.toMatchObject(codigo('CONTRATO_MUDOU', { versao: 2 }));
        expect((await l.historiaDe(id)).map((e) => e.acao)).toEqual(['guardou', 'mudou']);
      });

      it('duas pessoas mudam o mesmo contrato na mesma hora: uma entra, a outra vê que mudou', async () => {
        const { id } = await l.internet();
        const r = await l.naMesmaHora(id, () => l.rota('mudar', l.sergio, { id, body: { versao: 1, sobre: 'Plano A' } }), () => l.rota('mudar', l.sonia, { id, body: { versao: 1, sobre: 'Plano B' } }));
        expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject(codigo('CONTRATO_MUDOU', { versao: 2 }));
        expect(await l.linhaDe(id)).toMatchObject({ versao: 2 });
      });
    });

    describe('quem vê o quê (CX-13)', () => {
      const semear = async () => ({
        aluguel: (await l.aluguel()).id,
        seguro: (await l.guardar({ tipo: 'seguro', nome: 'Seguro da Loja Norte', valorCentavos: 21_400, acabaEm: '2027-02-15', incendioCentavos: 8_000_000 })).id,
        marca: (await l.guardar({ tipo: 'marca', nome: 'Marca Burger da Praça', lojaId: null, acabaEm: '2027-06-22' })).id,
        proposta: (await l.guardar({ tipo: 'proposta', nome: 'Exclusividade', lojaId: null, acabaEm: '2027-02-05', meses: 24, menosComissaoCentesimos: 300 })).id,
        porta: (await l.guardar({ tipo: 'servico', ramo: 'seguranca', nome: 'Segurança da porta', valorCentavos: 52_000 })).id,
        internet: (await l.internet()).id,
        freezer: (await l.guardar({ tipo: 'emprestado', nome: 'Freezer emprestado', onde: 'no salão' })).id,
        centro: (await l.internet({ nome: 'Internet da Loja Centro', lojaId: l.CENTRO })).id,
      });

      it('o gerente recebe só o que é da loja dele, sem valor; o resto responde como o que não existe', async () => {
        const de = await semear();
        const r = await l.listar(l.paulo, l.NORTE);
        expect(r).toMatchObject({ presidente: false, loja: 'Loja Norte', encerrados: 0 });
        expect(r.contratos.map((c: any) => [c.nome, c.porMes])).toEqual([['Internet da Loja Norte', 'Só o presidente vê'], ['Freezer emprestado', 'Só o presidente vê']]);
        const d = await l.abrir(de.internet, l.paulo);
        expect(d).toMatchObject({ preencher: null, gaveta: { acoes: [{ acao: 'queda' }] } });
        expect(semSorteio([r, d])).not.toMatch(/R\$|18990|189,90|1100000|21400|52000/);
        for (const id of [de.aluguel, de.seguro, de.marca, de.proposta, de.porta, de.centro]) await expect(l.abrir(id, l.paulo)).rejects.toMatchObject(codigo('CONTRATO_NAO_ENCONTRADO'));
        // Uma loja que não é a dele, no cabeçalho, não abre nada a mais.
        expect(await l.nomes(l.paulo, l.CENTRO)).not.toContain('Internet da Loja Centro');
      });

      it('o que o gerente não pode fazer, nem pela rota direta', async () => {
        const de = await semear();
        for (const metodo of ['mudar', 'papel', 'conferir', 'data', 'lembrete', 'certificado', 'reajuste', 'desfazerReajuste', 'exclusividade', 'vendas', 'encerrar', 'voltar', 'guardar', 'opcoes', 'verAjustes', 'mudarAjustes'] as const)
          await expect(l.rota(metodo, l.paulo, { id: de.internet, params: { reajusteId: randomUUID() }, body: { versao: 1 } })).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      });

      it('outra empresa não vê nada, e a presidente de lá não abre nem muda', async () => {
        const de = await semear();
        expect(await l.nomes(l.vizinha)).toEqual([]);
        await expect(l.abrir(de.internet, l.vizinha)).rejects.toMatchObject(codigo('CONTRATO_NAO_ENCONTRADO'));
        await expect(l.rota('encerrar', l.vizinha, { id: de.internet, body: { versao: 1 } })).rejects.toMatchObject(codigo('CONTRATO_NAO_ENCONTRADO'));
        await expect(l.internet({ id: de.internet, lojaId: l.DA_OUTRA, ...{} }).then(() => l.rota('guardar', l.vizinha, { body: { id: de.internet, tipo: 'marca', nome: 'X', lojaId: null } }))).rejects.toBeDefined();
        await expect(l.rota('guardar', l.vizinha, { body: { id: de.marca, tipo: 'marca', nome: 'Marca Burger da Praça', lojaId: null, acabaEm: '2027-06-22' } })).rejects.toMatchObject(codigo('CHAVE_USADA'));
      });

      it('com a separação por empresa ligada no banco, a mesma coisa', async () => {
        const de = await semear();
        const s = montarContratos(l.comBarreira);
        await comEmpresaNoBanco(l.T, async () => {
          expect((await s.contratos.listar(l.sergio, null) as any).contratos).toHaveLength(8);
          expect(await s.gravacao.encerrar(l.sergio, null, de.marca, { versao: 1 })).toMatchObject({ versao: 2 });
        });
        await expect(comEmpresaNoBanco(l.OUTRA, () => s.contratos.detalhe(l.sergio, null, de.marca))).rejects.toMatchObject(codigo('CONTRATO_NAO_ENCONTRADO'));
      });

      it('com uma loja escolhida no alto, o presidente vê a loja e o que vale para todas', async () => {
        await semear();
        expect((await l.nomes(l.sergio, l.CENTRO)).sort()).toEqual(['Exclusividade', 'Internet da Loja Centro', 'Marca Burger da Praça']);
      });

      it('na trilha, o que é só do presidente só ele lê, e o valor não vai em nenhuma', async () => {
        const de = await semear();
        await l.rota('mudar', l.sergio, { id: de.internet, body: { versao: 1, valorCentavos: 19_990 } });
        expect((await l.trilha(de.aluguel)).map((t) => t.acao)).toEqual(['so_presidente_contrato_guardou']);
        expect((await l.trilha(de.internet)).map((t) => t.acao)).toEqual(['contrato_guardou', 'contrato_mudou']);
        expect(semSorteio([await l.trilha(de.aluguel), await l.trilha(de.internet), await l.historiaDe(de.internet)])).not.toMatch(/19990|18990|1100000/);
      });
    });

    describe('o boleto do reajuste (CX-12)', () => {
      const BOLETO = { mes: '2027-01', baseCentavos: 1_100_000, veioCentavos: 1_240_000, indice: 'IGP-M', indiceCentesimos: 626, indiceMes: '2026-11', fonte: 'Site da FGV', certoCentavos: 1_168_860 };
      const conferir = (id: string, o: Record<string, unknown> = {}) => l.rota('reajuste', l.sergio, { id, body: { versao: 1, id: randomUUID(), ...BOLETO, ...o } });

      it('faz a conta com o índice que a pessoa disse, mostra o mês e a fonte, e o que se paga passa a ser o que veio', async () => {
        const { id } = await l.aluguel();
        expect((await l.listar()).pede[0].titulo).toBe('Pedir o contrato novo da Loja Norte');
        const rid = randomUUID();
        expect(await conferir(id, { id: rid })).toMatchObject({ versao: 2 });
        expect(await conferir(id, { id: rid })).toMatchObject({ versao: 2, repetido: true });
        await expect(conferir(id, { id: rid, veioCentavos: 1_250_000 })).rejects.toMatchObject(codigo('CHAVE_USADA'));
        const d = semNbsp(await l.abrir(id));
        const parte = d.gaveta.partes.find((p: any) => p.titulo === 'O boleto de janeiro');
        expect(parte.linhas[1]).toEqual({ rotulo: 'Pelo contrato', valor: 'R$ 11.688,60', nota: 'IGP-M de 6,26% em 12 meses, até novembro de 2026. De onde veio: Site da FGV' });
        expect(d.preencher).toMatchObject({ valorCentavos: 1_240_000, reajusteId: rid });
        expect((await l.listar()).contratos[0].porMes.replace(/\u00a0/g, ' ')).toBe('R$ 12.400,00');
        await expect(conferir(id, { versao: 2 })).rejects.toMatchObject(codigo('JA_CONFERIDO'));
        // Tirada a conta, volta o valor de antes.
        const tirar = () => l.rota('desfazerReajuste', l.sergio, { id, params: { reajusteId: rid }, body: { versao: 2 } });
        expect(await tirar()).toMatchObject({ versao: 3 });
        expect(await tirar()).toMatchObject({ versao: 3, repetido: true });
        expect((await l.linhaDe(id)).valor_centavos).toBe('1100000');
        expect((await l.historiaDe(id)).map((e) => e.acao)).toEqual(['guardou', 'anotou_boleto', 'desfez_boleto']);
        expect(JSON.stringify(await l.historiaDe(id))).not.toMatch(/1240000|1168860/);
      });

      it('a conta diferente da que a tela mostrou, o índice do futuro e o boleto do futuro não entram', async () => {
        const { id } = await l.aluguel();
        await expect(conferir(id, { certoCentavos: 1_168_861 })).rejects.toMatchObject(codigo('CONTA_MUDOU'));
        await expect(conferir(id, { indiceMes: '2027-01' })).rejects.toMatchObject(codigo('MES_DO_INDICE'));
        await expect(conferir(id, { mes: '2027-03' })).rejects.toMatchObject(codigo('MES_DO_BOLETO'));
        await expect(conferir(id, { fonte: '  ' })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
        await expect(conferir((await l.internet()).id)).rejects.toMatchObject(codigo('NAO_CABE'));
        expect((await l.q(`select count(*)::int as n from contrato_loja_reajuste where tenant_id = $1`, [l.T]))[0].n).toBe(0);
      });

      it('no contrato que só existe em Vencimentos, a primeira conta cria a linha dele', async () => {
        const a = await l.peloLeitor(ALUGUEL);
        await conferir(a.id, { versao: 0, baseCentavos: 850_000, veioCentavos: 903_210, certoCentavos: 903_210 });
        expect(await l.linhaDe(a.id)).toMatchObject({ papel_id: a.id, versao: 1, acaba_em: null, valor_centavos: '903210' });
        expect((await l.listar()).contratos).toMatchObject([{ id: a.id, situacao: 'perto' }]);
      });

      it('no mês do reajuste, a lista pede para conferir; com o ajuste desligado, não', async () => {
        const { id } = await l.aluguel({ acabaEm: '2029-10-31' });
        expect((await l.listar()).pede).toMatchObject([{ contratoId: id, titulo: 'Conferir o boleto de janeiro: Aluguel da Loja Norte' }]);
        const ajuste = { versao: 0, conferirReajuste: false };
        expect(await l.rota('mudarAjustes', l.sergio, { body: ajuste })).toEqual({ ok: true, primeiroAviso: 90, conferirReajuste: false, versao: 1 });
        expect(await l.rota('mudarAjustes', l.sergio, { body: ajuste })).toMatchObject({ repetido: true, versao: 1 });
        await expect(l.rota('mudarAjustes', l.sergio, { body: { versao: 0, primeiroAviso: 30 } })).rejects.toMatchObject(codigo('AJUSTES_MUDARAM', { primeiroAviso: 90, conferirReajuste: false, versao: 1 }));
        expect(await l.rota('verAjustes', l.sergio)).toEqual({ primeiroAviso: 90, conferirReajuste: false, versao: 1 });
        expect((await l.listar()).pede).toEqual([]);
        expect(await l.rota('verAjustes', l.vizinha)).toEqual({ primeiroAviso: 90, conferirReajuste: true, versao: 0 });
      });
    });

    describe('as quedas, o certificado, o lembrete e a conta', () => {
      it('o gerente anota a queda da internet da loja dele, uma vez só, e nunca no futuro', async () => {
        const { id } = await l.internet();
        const queda = { id: randomUUID(), dia: '2027-01-23', das: '20:30', ate: '22:00' };
        const anotar = (body: Record<string, unknown>, quem = l.paulo) => l.rota('anotarQueda', quem, { id, body: { ...queda, ...body } });
        expect(await anotar({})).toMatchObject({ versao: 2 });
        expect(await anotar({})).toMatchObject({ versao: 2, repetido: true });
        await expect(anotar({ ate: '23:00' })).rejects.toMatchObject(codigo('CHAVE_USADA'));
        await expect(anotar({ id: randomUUID() })).rejects.toMatchObject(codigo('QUEDA_REPETIDA'));
        await expect(anotar({ id: randomUUID(), das: '22:00' })).rejects.toMatchObject(codigo('QUEDA_IGUAL'));
        await expect(anotar({ id: randomUUID(), dia: '2027-01-30' })).rejects.toMatchObject(codigo('QUEDA_A_FRENTE'));
        // Hoje, às 10h: a queda das 9h às 9h30 já acabou; a que diz ter voltado às 11h ainda não.
        await expect(anotar({ id: randomUUID(), dia: DIA, das: '09:00', ate: '11:00' })).rejects.toMatchObject(codigo('QUEDA_A_FRENTE'));
        await anotar({ id: randomUUID(), dia: DIA, das: '09:00', ate: '09:30' });
        await expect(anotar({ id: randomUUID() }, l.marina)).rejects.toMatchObject(codigo('CONTRATO_NAO_ENCONTRADO'));
        const d = await l.abrir(id, l.paulo);
        expect(d.quedas.map((q: any) => [q.dia, q.das, q.ate])).toEqual([['2027-01-23', '20:30', '22:00'], [DIA, '09:00', '09:30']]);
        expect(d.gaveta.acoes.map((a: any) => a.acao)).toEqual(['quedas', 'queda']);
        expect((await l.listar(l.paulo, l.NORTE)).pede).toMatchObject([{ titulo: 'Pedir o desconto das quedas da internet', detalhe: 'Foram 2 em janeiro. Cada uma pode virar desconto' }]);
        const tirar = () => l.rota('tirarQueda', l.paulo, { id, params: { quedaId: queda.id } });
        expect(await tirar()).toMatchObject({ versao: 4 });
        expect(await tirar()).toMatchObject({ versao: 4, repetido: true });
        expect((await l.abrir(id)).quedas).toHaveLength(1);
      });

      it('a queda que o Regem viu já vem com a hora, e só enquanto ninguém a anotou', async () => {
        const { id } = await l.internet({ nome: 'Internet vista pelo Regem' });
        const viu = async (caiu: string, voltou: string | null, mais: Record<string, unknown> = {}) => {
          const q = randomUUID();
          await insere(l.pool, 'lucro_internet_queda', { id: q, tenant_id: l.T, unidade_id: l.NORTE, caiu_em: caiu, voltou_em: voltou, conclusao: voltou ? 'internet' : null, ...mais });
          return q;
        };
        // A hora da loja (UTC-3): das 20h10 às 20h50 do dia 14, e a que passa da meia-noite do dia 20.
        const primeira = await viu('2027-01-14T23:10:40Z', '2027-01-14T23:50:05Z');
        const daMadrugada = await viu('2027-01-21T02:30:00Z', '2027-01-21T03:20:00Z');
        const doMesPassado = await viu('2026-12-10T15:00:00Z', '2026-12-10T15:30:00Z');
        await viu('2026-11-30T15:00:00Z', '2026-11-30T15:30:00Z'); // antes do mês passado
        await viu('2027-01-15T15:00:10Z', '2027-01-15T15:00:50Z'); // menos de um minuto
        await viu('2027-01-16T15:00:00Z', '2027-01-18T15:00:00Z'); // mais de um dia
        await viu('2027-01-17T15:00:00Z', '2027-01-17T16:00:00Z', { conclusao: 'computador' });
        await viu('2027-01-29T12:50:00Z', null); // ainda sem voltar
        await viu('2027-01-22T15:00:00Z', '2027-01-22T16:00:00Z', { unidade_id: l.CENTRO });
        // A que a pessoa já tinha anotado de cabeça, com a hora meio errada, é a mesma queda.
        await viu('2027-01-23T15:04:00Z', '2027-01-23T15:41:00Z');
        await l.rota('anotarQueda', l.paulo, { id, body: { id: randomUUID(), dia: '2027-01-23', das: '12:00', ate: '12:40' } });
        const vistas = async (quem = l.paulo) => (await l.abrir(id, quem)).vistas;
        expect(await vistas()).toEqual([
          { id: doMesPassado, dia: '2026-12-10', das: '12:00', ate: '12:30' }, { id: primeira, dia: '2027-01-14', das: '20:10', ate: '20:50' }, { id: daMadrugada, dia: '2027-01-20', das: '23:30', ate: '00:20' },
        ]);
        const asQuedas = async () => (await l.abrir(id)).gaveta.partes.find((p: any) => p.titulo === 'As quedas de janeiro').texto;
        expect(await asQuedas()).toBe('O Regem viu a loja sem internet mais 3 vezes. Em "Anotar uma queda", elas já vêm com a hora.');
        // Anotar a vista é anotar com o id dela: duas vezes é uma, ela sai da oferta e não volta nem depois de tirada.
        const anotar = async () => l.rota('anotarQueda', l.paulo, { id, body: (await vistas()).find((q: any) => q.id === daMadrugada) ?? { id: daMadrugada, dia: '2027-01-20', das: '23:30', ate: '00:20' } });
        expect((await anotar()).repetido).toBeUndefined();
        expect(await anotar()).toMatchObject({ repetido: true });
        expect((await l.abrir(id)).quedas.map((q: any) => q.id)).toContain(daMadrugada);
        await l.rota('tirarQueda', l.paulo, { id, params: { quedaId: daMadrugada } });
        expect((await vistas()).map((q: any) => q.id)).toEqual([doMesPassado, primeira]);
        expect(await asQuedas()).toBe('O Regem viu a loja sem internet mais 2 vezes. Em "Anotar uma queda", elas já vêm com a hora.');
        // O contrato que acabou não oferece nada, e o de outro ramo também não.
        await l.rota('encerrar', l.sergio, { id, body: { versao: (await l.abrir(id)).versao } });
        expect(await vistas(l.sergio)).toEqual([]);
        await l.pool.query(`delete from lucro_internet_queda where tenant_id = $1`, [l.T]);
      });

      it('o certificado da segurança, o lembrete da marca e a conta da exclusividade', async () => {
        const porta = (await l.guardar({ tipo: 'servico', ramo: 'seguranca', nome: 'Segurança da porta' })).id;
        await expect(l.rota('certificado', l.sergio, { id: porta, body: { versao: 1, ate: '2027-01-28' } })).rejects.toMatchObject(codigo('CERTIFICADO_VENCIDO'));
        await l.rota('certificado', l.sergio, { id: porta, body: { versao: 1, ate: '2027-08-31' } });
        expect((await l.listar()).contratos).toMatchObject([{ situacao: 'dia', quando: 'O certificado vale até terça, 31/08' }]);
        const marca = (await l.guardar({ tipo: 'marca', nome: 'Marca Burger da Praça', lojaId: null, acabaEm: '2027-06-22' })).id;
        await expect(l.rota('lembrete', l.sergio, { id: marca, body: { versao: 1, dia: DIA } })).rejects.toMatchObject(codigo('DIA_PASSADO'));
        expect(await l.rota('lembrete', l.sergio, { id: marca, body: { versao: 1, dia: '2027-03-01' } })).toMatchObject({ versao: 2 });
        expect(await l.rota('lembrete', l.sergio, { id: marca, body: { versao: 1, dia: '2027-03-01' } })).toMatchObject({ versao: 2, repetido: true });
        await l.rota('lembrete', l.sergio, { id: marca, body: { versao: 2, dia: null } });
        expect((await l.linhaDe(marca)).dados).toEqual({});
        const p = (await l.guardar({ tipo: 'proposta', nome: 'Exclusividade', lojaId: null, acabaEm: '2027-02-05' })).id;
        const conta = { ondeFica: 'iFood', vendeOndeFicaCentavos: 6_200_000, ondeSai: '99', vendeOndeSaiCentavos: 1_140_000, sobraCentesimos: 2200, menosComissaoCentesimos: 300 };
        expect(await l.rota('exclusividade', l.sergio, { id: p, body: { versao: 1, ...conta } })).toMatchObject({ versao: 2 });
        expect(await l.rota('exclusividade', l.sergio, { id: p, body: { versao: 1, ...conta } })).toMatchObject({ versao: 2, repetido: true });
        expect((await l.abrir(p)).gaveta.topo.detalhe).toBe('Pela conta de hoje, você perde mais do que ganha.');
        expect((await l.rota('resposta', l.sergio, { id: p, query: { qual: 'nao_aceito' } })).texto).toContain('Agradeço a proposta');
        expect(await l.rota('vendas', l.sergio, { id: p })).toEqual({ mes: '2026-12-01', vendas: [] });
      });
    });

    describe('o papel do contrato', () => {
      it('a foto vai para Vencimentos, só o presidente abre, e a mesma foto não vira outra', async () => {
        const { id } = await l.internet();
        const file = umPapel();
        const mandar = (o: Record<string, unknown> = {}) => l.rota('papel', l.sergio, { id, file, ...o });
        expect(await mandar()).toMatchObject({ versao: 2 });
        expect(await mandar()).toMatchObject({ versao: 2, repetido: true });
        await expect(mandar({ file: umPapel() })).rejects.toMatchObject(codigo('JA_TEM_PAPEL'));
        const { papel_id } = await l.linhaDe(id);
        expect(await l.papel(papel_id)).toMatchObject({ tipo: 'outro', nome: 'Internet da Loja Norte', quem_abre: 'presidente', unidade_id: l.NORTE, vence_em: '2027-03-06' });
        expect((await l.listar()).contratos).toMatchObject([{ quando: 'A fidelidade acaba no sábado, 06/03' }]);
        // O gerente vê o contrato da internet, e nada do papel.
        const d = await l.abrir(id, l.paulo);
        expect(JSON.stringify(d)).not.toContain(papel_id);
        expect(d.gaveta.partes.map((p: any) => p.titulo)).not.toContain('De onde saiu');
        await expect(mandar({ file: undefined })).rejects.toMatchObject(codigo('SEM_ARQUIVO'));
      });

      it('duas fotos ao mesmo tempo: fica um papel só, e o outro não sobra em Vencimentos', async () => {
        const { id } = await l.internet();
        const r = await l.naMesmaHora(id, () => l.rota('papel', l.sergio, { id, file: umPapel() }), () => l.rota('papel', l.sonia, { id, file: umPapel() }));
        expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect((await l.q(`select count(*)::int as n from vencimento_papel where tenant_id = $1`, [l.T]))[0].n).toBe(1);
      });

      it('liga o papel que já estava lá; o que já é de outro contrato não entra em dois', async () => {
        const a = await l.peloLeitor(ALUGUEL, { loja: l.NORTE });
        const { id } = await l.aluguel({ comQuem: undefined, valorCentavos: undefined, diaDoMes: undefined, acabaEm: undefined, comecaEm: undefined, garantias: undefined, indice: undefined, mesDoReajuste: undefined });
        expect(await l.nomes()).toHaveLength(2);
        await l.rota('papel', l.sergio, { id, body: { papelId: a.id } });
        expect((await l.listar()).contratos).toMatchObject([{ id, comQuem: 'Monte Azul Imóveis Ltda.', situacao: 'perto' }]);
        const outro = (await l.aluguel()).id;
        await expect(l.rota('papel', l.sergio, { id: outro, body: { papelId: a.id } })).rejects.toMatchObject(codigo('PAPEL_DE_OUTRO'));
        await expect(l.rota('papel', l.sergio, { id: (await l.internet()).id, body: { papelId: a.id } })).rejects.toMatchObject(codigo('NAO_CABE'));
        await expect(l.rota('papel', l.sergio, { id: (await l.aluguel({ lojaId: l.CENTRO })).id, body: { papelId: a.id } })).rejects.toMatchObject(codigo('PAPEL_NAO_ENCONTRADO'));
      });

      it('o contrato de todas as lojas precisa dizer em que loja o papel fica', async () => {
        const { id } = await l.guardar({ tipo: 'marca', nome: 'Marca Burger da Praça', lojaId: null, acabaEm: '2027-06-22' });
        await expect(l.rota('papel', l.sergio, { id, file: umPapel() })).rejects.toMatchObject(codigo('ESCOLHA_A_LOJA'));
        expect(await l.rota('papel', l.sergio, { id, file: umPapel(), body: { lojaId: l.CENTRO } })).toMatchObject({ versao: 2 });
        expect((await l.linhaDe(id)).unidade_id).toBeNull();
      });
    });

    it('acabou para a loja: sai da lista e não volta sozinho; "voltou a valer" devolve', async () => {
      const a = await l.peloLeitor(ALUGUEL);
      const encerrar = () => l.rota('encerrar', l.sergio, { id: a.id, body: { versao: 0 } });
      expect(await encerrar()).toMatchObject({ versao: 1 });
      expect(await encerrar()).toMatchObject({ versao: 1, repetido: true });
      expect(await l.listar()).toMatchObject({ contratos: [], encerrados: 1 });
      expect((await l.rota('encerrados', l.sergio)).map((c: any) => c.id)).toEqual([a.id]);
      expect((await l.abrir(a.id)).gaveta.acoes).toEqual([{ acao: 'voltar', nome: 'Voltou a valer' }]);
      await expect(l.rota('data', l.sergio, { id: a.id, body: { versao: 1, qual: 'fim', dia: '2029-01-01' } })).rejects.toMatchObject(codigo('JA_ENCERRADO'));
      await l.rota('voltar', l.sergio, { id: a.id, body: { versao: 1 } });
      await expect(l.rota('voltar', l.sergio, { id: a.id, body: { versao: 2 } })).rejects.toMatchObject(codigo('NAO_ENCERRADO'));
      expect(await l.listar()).toMatchObject({ contratos: [{ id: a.id, situacao: 'perto' }], encerrados: 0 });
      // O papel continua em Vencimentos o tempo todo: aqui nada apaga papel.
      expect(await l.papel(a.id)).toMatchObject({ situacao: 'guardado', apagado_em: null });
    });
  });
}
