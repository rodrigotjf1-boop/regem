// AS MEDIDAS DA COZINHA contra Postgres de verdade (fase S1 da Segurança dos alimentos; mig 622, que roda na nuvem e no servidor da loja):
// a rotina que nasce desligada, a medida e quem a vê, a correção com a de antes à vista, a faixa que só aperta, a regra de São Paulo que
// entra sozinha em 01/02/2027, a planilha com os brancos, o que esfria, o óleo e a amostra. O relógio de cada teste é parado (`agora`).
import { randomUUID } from 'node:crypto';
import { PedidoManutencaoService } from '../pedido-manutencao/pedido-manutencao.service';
import { SyncService } from '../sync/sync.service';
import { TEXTOS } from './cozinha.comum';
import { abrirACozinha, type CozinhaDeTeste, recusa, TABELAS_DA_COZINHA } from './cozinha.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cozinha-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

/** O instante gravado, em UTC e em texto (o fuso da sessão do banco não entra na conferência). */
const EM_UTC = `to_char(medido_em at time zone 'UTC', 'YYYY-MM-DD HH24:MI')`;

descrever('as medidas da cozinha (Postgres)', () => {
  let c: CozinhaDeTeste;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como a nuvem
    c = await abrirACozinha(URL_PG!);
  });
  afterAll(() => c?.fechar());
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    c.agora('2027-01-19 10:40');
    c.trilha.length = 0;
    c.avisos.length = 0;
  });

  const situacoes = (aba: any): Record<string, number> => Object.fromEntries(aba.situacoes.map((s: any) => [s.id, s.quantos]));
  const linha = (aba: any, nome: string): any => aba.equipamentos.find((e: any) => e.nome === nome);

  describe('a rotina nasce desligada', () => {
    it('desligada, nada muda: nenhuma tela pede medida, nada é gravado e o que escreve volta com o motivo', async () => {
      const { t, marina, rafael } = await c.lojaNoRio();
      const aba = await rafael.aba();
      expect(aba).toMatchObject({ ligada: false, equipamentos: [], faixa: null, naCozinha: null, planilha: null, avisoDaRotina: null, podeMudar: false });
      expect(situacoes(aba)).toEqual({ todos: 0 });
      expect(await rafael.turno()).toEqual({ ligada: false });
      const desligada = { status: 409, code: 'COZINHA_DESLIGADA' };
      expect(await recusa(rafael.esfriar({ nome: 'Molho de tomate' }))).toMatchObject(desligada);
      expect(await recusa(rafael.oleo({ tipo: 'trocou' }))).toMatchObject(desligada);
      expect(await recusa(rafael.amostra({ pratos: ['Arroz'] }))).toMatchObject(desligada);
      expect(await recusa(rafael.foto({ buffer: Buffer.from('foto'), mimetype: 'image/jpeg' }))).toMatchObject(desligada);
      expect(Object.values(await c.quantas(t))).toEqual(TABELAS_DA_COZINHA.map(() => 0));

      // Com o equipamento cadastrado e a rotina ainda desligada, continua assim.
      const geladeira = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      expect(await recusa(rafael.anotar({ equipamentoId: geladeira, valor: '3,8' }))).toMatchObject(desligada);
      expect(await rafael.aba()).toMatchObject({ ligada: false, equipamentos: [], planilha: null });
      expect(await rafael.turno()).toEqual({ ligada: false });
      expect(await c.quantas(t)).toMatchObject({ aparelho: 1, cozinha_medida: 0, cozinha_config: 0 });
    });

    it('ligar pede um equipamento, com as horas; ligada, cada um ganha a versão da rotina dele', async () => {
      const { t, marina, rafael } = await c.lojaNoRio();
      expect(await recusa(c.ligar(marina))).toMatchObject({ status: 409, code: 'SEM_EQUIPAMENTO' });
      const geladeira = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      const balcao = await c.equipar(marina, 'Balcão quente do almoço', 'quente', { servicoDe: '11:30', servicoAte: '15:30' });
      const estado = await c.ligar(marina);
      expect(estado.ajustes).toMatchObject({ ligada: true, horasFrio: ['10:00', '17:00'], expostoMinutos: 120, deNovoMinutos: 30, frioMax: null, guardarDias: 180 });
      expect(estado.mudado).toMatchObject({ por: 'Marina Lopes' });
      const versoes = await c.q(`select aparelho_id as id, horas, limite, por_nome from cozinha_rotina where tenant_id = $1 order by desde, aparelho_id`, [t]);
      const de = (id: string) => versoes.filter((v) => v.id === id).map((v) => v.horas);
      expect(de(geladeira)).toEqual([[], ['10:00', '17:00']]);
      expect(de(balcao)).toEqual([[], ['11:30', '13:30', '15:30']]);
      // Às 10:40 de hoje, a das 10:00 não ficou em branco: a rotina começou agora.
      const aba = await rafael.aba();
      expect(situacoes(aba)).toEqual({ todos: 2, tarde: 2 });
      expect(aba.faixa).toMatchObject({ tom: 'info', titulo: 'Ninguém mediu ainda hoje' });
      expect(c.trilha.map((e) => [e.acao, e.naTransacao])).toEqual([
        ['incluiu_equipamento_da_cozinha', true],
        ['incluiu_equipamento_da_cozinha', true],
        ['mudou_ajustes_da_cozinha', true],
      ]);
      // Os ajustes são do gerente da loja e do presidente.
      expect(await recusa(rafael.ajustes())).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
      expect(await recusa(rafael.mudarAjustes({ versao: '0', ligada: false }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
      expect(await recusa(rafael.incluir({ nome: 'Freezer', tipo: 'gelo' }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    });
  });

  describe('a medida', () => {
    /** Uma loja com a geladeira e o freezer medidos há uma semana, às 10:00 e às 17:00. */
    async function comARotina(uf: string | null = 'RJ', desde = '2027-01-12 08:00') {
      const e = await c.lojaNoRio(uf);
      const depois = Date.now();
      c.agora(desde);
      const geladeira = await c.equipar(e.marina, 'Geladeira dos molhos', 'frio');
      const freezer = await c.equipar(e.marina, 'Freezer da batata', 'gelo');
      await c.ligar(e.marina);
      jest.mocked(Date.now).mockReturnValue(depois);
      c.trilha.length = 0;
      return { ...e, geladeira, freezer };
    }

    it('entra com a hora de agora, o limite do dia e quem mediu; a mesma anotação de novo é uma só', async () => {
      const { t, rafael, marina, geladeira } = await comARotina();
      const [boa, ruim] = [randomUUID(), randomUUID()];
      expect(await rafael.anotar({ id: boa, equipamentoId: geladeira, valor: '3,8' })).toEqual({ id: boa, repetida: false, fora: false, grau: '3,8 °C', texto: 'Anotado, com a hora de agora.' });
      expect(await rafael.anotar({ id: boa, equipamentoId: geladeira, valor: '3,8' })).toMatchObject({ id: boa, repetida: true, fora: false });
      // O mesmo id com outro número: não troca o que ficou gravado.
      expect(await recusa(rafael.anotar({ id: boa, equipamentoId: geladeira, valor: '4,8' }))).toMatchObject({ status: 409, code: 'JA_ANOTADA' });
      c.agora('2027-01-19 10:55');
      expect(await marina.anotar({ id: ruim, equipamentoId: geladeira, valor: '8,4' })).toMatchObject({ fora: true, texto: 'Anotado: 8,4 °C, fora da faixa. Medir de novo às 11:25.' });
      expect(await c.q(`select id, valor::float8 as valor, limite::float8 as limite, limite_exclui as exclui, fora, origem, por_nome, ${EM_UTC} as em, hora_do_aparelho as do_aparelho from cozinha_medida where tenant_id = $1 order by medido_em`, [t])).toEqual([
        { id: boa, valor: 3.8, limite: 5, exclui: true, fora: false, origem: 'tela', por_nome: 'Rafael Souza', em: '2027-01-19 13:40', do_aparelho: false },
        { id: ruim, valor: 8.4, limite: 5, exclui: true, fora: true, origem: 'tela', por_nome: 'Marina Lopes', em: '2027-01-19 13:55', do_aparelho: false },
      ]);
      // Só as que entraram avisam o KDS, uma vez cada.
      expect(c.avisos.map((a) => [a.medidaId, a.fora])).toEqual([[boa, false], [ruim, true]]);

      const aba = await rafael.aba();
      expect(aba.faixa).toMatchObject({ tom: 'crit', titulo: '1 equipamento fora da faixa' });
      expect(linha(aba, 'Geladeira dos molhos')).toMatchObject({ situacao: 'fora', grau: '8,4 °C', quem: 'Marina L., às 10:55', temDeFicar: 'Abaixo de 5 °C', detalhe: 'Medir de novo às 11:25' });
      expect(linha(aba, 'Freezer da batata')).toMatchObject({ situacao: 'faltou', detalhe: 'Era às 10:00' });
      expect((await rafael.turno()).equipamentos.map((e: any) => [e.nome, e.situacao])).toEqual([['Geladeira dos molhos', 'fora'], ['Freezer da batata', 'faltou']]);
      // Na faixa de novo, o episódio acaba.
      c.agora('2027-01-19 11:20');
      await rafael.anotar({ equipamentoId: geladeira, valor: '4,2' });
      expect(linha(await rafael.aba(), 'Geladeira dos molhos')).toMatchObject({ situacao: 'ok', grau: '4,2 °C' });
    });

    it('dois envios ao mesmo tempo da mesma medida gravam uma linha e avisam uma vez', async () => {
      const { t, rafael, geladeira } = await comARotina();
      const id = randomUUID();
      const respostas = await Promise.all([1, 2, 3, 4].map(() => rafael.anotar({ id, equipamentoId: geladeira, valor: '3,8' })));
      expect(respostas.filter((r) => !r.repetida)).toHaveLength(1);
      expect((await c.quantas(t)).cozinha_medida).toBe(1);
      expect(c.avisos).toHaveLength(1);
    });

    it('a fronteira segue a letra da norma: no Rio 5,0 e 60,0 já estão fora; em São Paulo, de 01/02/2027 em diante, 4,0 e 60,0 estão dentro', async () => {
      for (const [uf, dia, frio, quente] of [
        ['RJ', '2027-02-10', { '4,9': false, '5,0': true, '5,1': true }, { '59,9': true, '60,0': true, '60,1': false }],
        ['SP', '2027-02-10', { '3,9': false, '4,0': false, '4,1': true, '4,9': true, '5,0': true, '5,1': true }, { '59,9': true, '60,0': false, '60,1': false }],
        ['SP', '2027-01-20', { '4,9': false, '5,0': true, '5,1': true }, { '59,9': true, '60,0': true, '60,1': false }],
      ] as const) {
        const { marina, geladeira } = await comARotina(uf);
        const estufa = await c.equipar(marina, 'Estufa do balcão', 'quente', { servicoDe: '11:00', servicoAte: '15:00' });
        c.agora(`${dia} 11:10`);
        const medir = async (equipamentoId: string, valores: Record<string, boolean>) => {
          const deu: Record<string, boolean> = {};
          for (const valor of Object.keys(valores)) deu[valor] = (await marina.anotar({ equipamentoId, valor })).fora;
          return deu;
        };
        expect([uf, dia, await medir(geladeira, frio), await medir(estufa, quente)]).toEqual([uf, dia, frio, quente]);
      }
    });

    it('o número é conferido no servidor: o que não é número não entra, e o sinal esquecido volta com a pergunta', async () => {
      const { t, rafael, freezer, geladeira } = await comARotina();
      const nao = (code: string, confirmavel: boolean) => ({ status: 400, code, details: { confirmavel } });
      expect(await recusa(rafael.anotar({ equipamentoId: freezer, valor: 'frio' }))).toMatchObject(nao('GRAU_INVALIDO', false));
      expect(await recusa(rafael.anotar({ equipamentoId: freezer, valor: '-18,55' }))).toMatchObject(nao('GRAU_INVALIDO', false));
      expect(await recusa(rafael.anotar({ equipamentoId: freezer, valor: '-61', confirmado: true }))).toMatchObject(nao('GRAU_IMPOSSIVEL', false));
      expect(await recusa(rafael.anotar({ equipamentoId: geladeira, valor: '301', confirmado: true }))).toMatchObject(nao('GRAU_IMPOSSIVEL', false));
      const semSinal = await recusa(rafael.anotar({ equipamentoId: freezer, valor: '18,5' }));
      expect(semSinal).toMatchObject(nao('GRAU_SEM_SINAL', true));
      expect(semSinal.message).toContain('Faltou o sinal de menos?');
      expect(await recusa(rafael.anotar({ equipamentoId: geladeira, valor: '38' }))).toMatchObject(nao('GRAU_ESTRANHO', true));
      expect((await c.quantas(t)).cozinha_medida).toBe(0);
      // O freezer que parou marca isso de verdade: a pessoa confirma, e entra.
      expect(await rafael.anotar({ equipamentoId: freezer, valor: '18,5', confirmado: true })).toMatchObject({ fora: true, grau: '18,5 °C' });
      expect(await rafael.anotar({ equipamentoId: freezer, valor: '-18,5' })).toMatchObject({ fora: false, grau: '−18,5 °C' });
    });

    it('outra loja e outra empresa não veem, não medem, não corrigem e não decidem — e a recusa não diz que existe', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }, { nome: 'Loja Norte', uf: 'SP' }]);
      const [centro, norte] = e.lojas;
      const [marina, paulo, dona] = [await e.pessoa('Marina Lopes', 'gerente', centro), await e.pessoa('Paulo Reis', 'gerente', norte), await e.pessoa('Dora Lima', 'presidente', null)];
      const deFora = await (await c.empresa([{ nome: 'Outra loja' }])).pessoa('Alguém de fora', 'presidente', null);
      const geladeira = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      await c.ligar(marina);
      const medida = randomUUID();
      await marina.anotar({ id: medida, equipamentoId: geladeira, valor: '8,4' });
      for (const p of [paulo, deFora]) {
        expect(await recusa(p.gaveta(geladeira))).toMatchObject({ status: 404, code: 'EQUIPAMENTO_NAO_ENCONTRADO' });
        expect(await recusa(p.anotar({ equipamentoId: geladeira, valor: '3,8' }))).toMatchObject({ status: 404, code: 'EQUIPAMENTO_NAO_ENCONTRADO' });
        expect(await recusa(p.mudarEquipamento(geladeira, { versao: '1-00000000', nome: 'Outra' }))).toMatchObject({ status: 404, code: 'EQUIPAMENTO_NAO_ENCONTRADO' });
        expect(await recusa(p.corrigir(medida, { valor: '3,8', motivo: 'Li errado' }))).toMatchObject({ status: 404, code: 'MEDIDA_NAO_ENCONTRADA' });
        expect(await recusa(p.decidir({ medidaId: medida, destino: 'separei' }))).toMatchObject({ status: 404, code: 'MEDIDA_NAO_ENCONTRADA' });
        // O mesmo id de uma medida que a pessoa não vê: a resposta é a de qualquer id já usado (na empresa dela) ou a de um equipamento que
        // não existe (em outra), sem o número nem o nome.
        expect(await recusa(p.anotar({ id: medida, equipamentoId: geladeira, valor: '8,4' }))).toEqual(
          p === paulo ? { status: 409, code: 'JA_ANOTADA', message: TEXTOS.outraNoLugar, details: undefined } : { status: 404, code: 'EQUIPAMENTO_NAO_ENCONTRADO', message: expect.any(String), details: undefined },
        );
        expect((await p.aba()).equipamentos).toEqual([]);
      }
      expect(await recusa(paulo.aba({ lojaId: centro }))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
      expect(await recusa(paulo.planilha({ lojaId: centro }))).toMatchObject({ status: 404 });
      expect(await recusa(paulo.ajustes({ lojaId: centro }))).toMatchObject({ status: 404 });
      expect(await recusa(deFora.incluir({ lojaId: centro, nome: 'Freezer', tipo: 'gelo' }))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
      expect((await c.quantas(e.t)).cozinha_medida).toBe(1);
      // O presidente vê as duas, uma por vez; na escrita, diz qual.
      expect(await dona.aba()).toMatchObject({ loja: { nome: 'Loja Centro' }, lojas: [{ nome: 'Loja Centro' }, { nome: 'Loja Norte' }], equipamentos: [{ nome: 'Geladeira dos molhos', situacao: 'fora' }] });
      expect(await dona.aba({ lojaId: norte })).toMatchObject({ loja: { nome: 'Loja Norte' }, ligada: false });
      expect(await recusa(dona.incluir({ nome: 'Freezer', tipo: 'gelo' }))).toMatchObject({ status: 400, code: 'ESCOLHA_A_LOJA' });
      // Em Tarefas, quem olha todas as lojas vê o bloco da única que mede; com duas, escolhe a loja.
      expect(await dona.turno()).toMatchObject({ ligada: true, escolhaALoja: false, loja: { nome: 'Loja Centro', fuso: 'America/Sao_Paulo' }, eu: { id: dona.u.colaboradorId, nome: dona.u.nome } });
      await c.equipar(paulo, 'Freezer', 'gelo');
      await c.ligar(paulo);
      expect(await dona.turno()).toEqual({ ligada: true, escolhaALoja: true, lojas: ['Loja Centro', 'Loja Norte'] });
      expect(await paulo.turno()).toMatchObject({ loja: { nome: 'Loja Norte' } });
    });

    it('as lojas de quem está na tela (a medida guardada no aparelho só aparece e só sobe para elas), seja qual for a do seletor', async () => {
      const e = await c.empresa([{ nome: 'Loja Norte' }, { nome: 'Loja Centro' }]);
      const [norte, centro] = e.lojas;
      await c.empresa([{ nome: 'Outra loja' }]);
      expect(await (await e.pessoa('Marina Lopes', 'gerente', centro)).lojas()).toEqual([centro]);
      expect(await (await e.pessoa('Rafael Souza', 'execucao', centro, norte)).lojas()).toEqual([centro]);
      for (const olhando of [null, norte]) expect((await (await e.pessoa('Dora Lima', 'presidente', null, olhando)).lojas()).sort()).toEqual([...e.lojas].sort());
      // Sem loja no cadastro, e com mais de uma na empresa: nenhuma. Na empresa de uma loja só, ela.
      expect(await (await e.pessoa('Bruna Dias', 'execucao', null)).lojas()).toEqual([]);
      const uma = await c.empresa([{ nome: 'Loja única' }]);
      expect(await (await uma.pessoa('Caio Dias', 'execucao', null)).lojas()).toEqual(uma.lojas);
      expect(await recusa((await uma.pessoa('Ana Costa', 'gerente', null)).lojas({ lojaId: centro }))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
    });

    it('corrigir é uma medida nova com o motivo: a de antes continua à vista, com a foto, e só quem mediu ou o gerente corrige', async () => {
      const { t, loja, marina, rafael, pessoa, geladeira } = await comARotina();
      const bruna = await pessoa('Bruna Dias', 'execucao', loja);
      const [medida, correcao] = [randomUUID(), randomUUID()];
      const foto = c.enderecoDaFoto(t);
      await rafael.anotar({ id: medida, equipamentoId: geladeira, valor: '8,4', lido: 3.4, fotoRef: foto });
      c.agora('2027-01-19 11:00');
      expect(await recusa(bruna.corrigir(medida, { valor: '3,4', motivo: 'Li errado' }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
      expect(await recusa(rafael.corrigir(medida, { valor: '8,4', motivo: 'Li errado' }))).toMatchObject({ status: 400, code: 'VALOR_IGUAL' });
      expect(await recusa(rafael.corrigir(medida, { valor: '3,4' }))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
      expect(await rafael.corrigir(medida, { id: correcao, valor: '3,4', motivo: 'Li errado' })).toMatchObject({ repetida: false, fora: false, texto: 'Corrigida para 3,4 °C. A de antes continua à vista.' });
      expect(await rafael.corrigir(medida, { id: correcao, valor: '3,4', motivo: 'Li errado' })).toMatchObject({ repetida: true });
      expect(await recusa(marina.corrigir(medida, { valor: '3,6', motivo: 'Olhei de novo' }))).toMatchObject({ status: 409, code: 'JA_CORRIGIDA' });
      expect(c.trilha).toMatchObject([{ acao: 'corrigiu_medida_da_cozinha', naTransacao: true, detalhe: { antes: 8.4, depois: 3.4, motivo: 'Li errado' } }]);

      // As duas linhas ficam; a correção vale na hora da primeira, e a foto continua com a de antes (o arquivo é um só).
      const gravadas = await c.q(`select id, valor::float8 as valor, corrige_id, foto_ref, ${EM_UTC} as em from cozinha_medida where tenant_id = $1 order by corrige_id nulls first`, [t]);
      expect(gravadas).toEqual([
        { id: medida, valor: 8.4, corrige_id: null, foto_ref: foto, em: '2027-01-19 13:40' },
        { id: correcao, valor: 3.4, corrige_id: medida, foto_ref: null, em: '2027-01-19 13:40' },
      ]);
      const gaveta = await rafael.gaveta(geladeira);
      expect(gaveta.topo.tom).toBe('ok');
      const dasDez = gaveta.hoje.find((l) => l.id === correcao)!;
      expect(dasDez).toMatchObject({ hora: '10:40', grau: '3,4 °C', foto, podeCorrigir: true });
      expect(dasDez.nota).toContain('8,4 °C');
      expect(dasDez.nota).toContain('Li errado');
      expect((await bruna.gaveta(geladeira)).hoje.find((l) => l.id === correcao)).toMatchObject({ podeCorrigir: false });
      // A gerente corrige a correção; e quem mediu primeiro continua podendo.
      const segunda = randomUUID();
      await marina.corrigir(correcao, { id: segunda, valor: '4,4', motivo: 'Conferi no visor' });
      expect(await rafael.corrigir(segunda, { valor: '4,5', motivo: 'Vi de perto' })).toMatchObject({ repetida: false });
      // Com mais de 35 dias, fica como está.
      c.agora('2027-02-26 11:00');
      const [ultima] = await c.q(`select m.id from cozinha_medida m where m.tenant_id = $1 and not exists (select 1 from cozinha_medida d where d.corrige_id = m.id)`, [t]);
      expect(await recusa(marina.corrigir(ultima.id, { valor: '3,0', motivo: 'Tarde demais' }))).toMatchObject({ status: 409, code: 'CORRECAO_TARDE' });
    });

    it('duas pessoas corrigindo a mesma medida: uma entra, e a outra é avisada', async () => {
      const { t, marina, rafael, geladeira } = await comARotina();
      const medida = randomUUID();
      await rafael.anotar({ id: medida, equipamentoId: geladeira, valor: '8,4' });
      const deu = await Promise.allSettled([rafael.corrigir(medida, { valor: '3,4', motivo: 'Li errado' }), marina.corrigir(medida, { valor: '4,4', motivo: 'Conferi' })]);
      expect(deu.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((deu.find((d) => d.status === 'rejected') as any).reason.getResponse()).toMatchObject({ code: 'JA_CORRIGIDA' });
      expect((await c.quantas(t)).cozinha_medida).toBe(2);
    });

    it('fora da faixa: quem decide da comida é a pessoa, e fica anotado; a medida corrigida ou na faixa não recebe decisão', async () => {
      const { rafael, geladeira } = await comARotina();
      const [boa, ruim, decisao] = [randomUUID(), randomUUID(), randomUUID()];
      await rafael.anotar({ id: boa, equipamentoId: geladeira, valor: '3,8' });
      expect(await recusa(rafael.decidir({ medidaId: boa, destino: 'separei' }))).toMatchObject({ status: 409, code: 'MEDIDA_NA_FAIXA' });
      c.agora('2027-01-19 10:55');
      await rafael.anotar({ id: ruim, equipamentoId: geladeira, valor: '8,4' });
      let gaveta = await rafael.gaveta(geladeira);
      expect(gaveta.comida).toMatchObject({ medidaId: ruim, feito: null, destinos: [{ id: 'segue' }, { id: 'separei' }, { id: 'descartei' }] });
      expect(gaveta.conferir.length).toBeGreaterThan(0);
      expect(await recusa(rafael.decidir({ medidaId: ruim }))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
      expect(await rafael.decidir({ id: decisao, medidaId: ruim, destino: 'separei' })).toMatchObject({ repetida: false });
      expect(await rafael.decidir({ id: decisao, medidaId: ruim, destino: 'separei' })).toMatchObject({ repetida: true });
      expect(await recusa(rafael.decidir({ id: decisao, medidaId: ruim, destino: 'descartei' }))).toMatchObject({ status: 409, code: 'JA_ANOTADA' });
      gaveta = await rafael.gaveta(geladeira);
      expect(gaveta.comida?.feito).toBe('Separei. Rafael S., às 10:55.');
      await rafael.corrigir(ruim, { valor: '3,4', motivo: 'Li errado' });
      expect(await recusa(rafael.decidir({ medidaId: ruim, destino: 'segue' }))).toMatchObject({ status: 409, code: 'MEDIDA_MUDOU' });
      expect((await rafael.gaveta(geladeira)).comida).toBeNull();
    });

    /** Três vezes fora da faixa em janeiro: a gaveta fala de conserto. */
    async function naTerceiraVez() {
      const e = await comARotina();
      const { rafael, geladeira } = e;
      for (const [ruim, boa] of [['2027-01-13 10:05', '2027-01-13 11:00'], ['2027-01-16 10:05', '2027-01-16 11:00']]) {
        c.agora(ruim);
        await rafael.anotar({ equipamentoId: geladeira, valor: '9,1' });
        expect((await rafael.gaveta(geladeira)).conserto).toBeNull();
        c.agora(boa);
        await rafael.anotar({ equipamentoId: geladeira, valor: '4,0' });
      }
      c.agora('2027-01-19 10:35');
      await rafael.anotar({ equipamentoId: geladeira, valor: '8,4' });
      return e;
    }

    it('na terceira vez no mês, a gaveta oferece o pedido de manutenção já escrito', async () => {
      const { rafael, geladeira } = await naTerceiraVez();
      const gaveta = await rafael.gaveta(geladeira);
      expect(gaveta.conserto).toMatchObject({
        titulo: 'A terceira vez',
        texto: 'Conferir não resolveu. Chame quem conserta.',
        aberto: null,
        pedido: { titulo: 'Geladeira dos molhos: fora da faixa', equipamentoRef: 'Geladeira dos molhos', aparelhoId: geladeira },
      });
      expect(gaveta.conserto?.pedido.descricao).toContain('Saiu da faixa 3 vezes neste mês.');
      expect(gaveta.antes.map((a) => a.grau)).toEqual(['9,1 °C', '9,1 °C']);
    });

    const pedidosDeManutencao = () => new PedidoManutencaoService(c.db, { emit: () => true } as any, { registrar: async () => undefined } as any);

    it('com um pedido de conserto aberto para ele, a gaveta diz desde quando em vez de oferecer outro', async () => {
      const { t, loja, rafael, geladeira, freezer } = await naTerceiraVez();
      const manutencao = pedidosDeManutencao();
      const noDia = (id: string, quando: string) => c.q(`update pedido_manutencao set created_at = $2::timestamptz where id = $1`, [id, quando]);
      const conserto = async () => (await rafael.gaveta(geladeira)).conserto;
      const pedido = (await conserto())!.pedido;
      const quem = { tenantId: t, atorId: rafael.u.colaboradorId, atorPerfil: 'gerente', loja: null };
      const passar = (id: string, status: string) => manutencao.mudarStatus(quem, id, status);

      // O pedido nasce do que a gaveta escreveu, ligado ao aparelho. O aberto pela lista, na empresa de uma loja só, nasce sem a loja e só
      // com o nome.
      const { aparelhoId: _deste, ...peloNome } = pedido;
      const deAntes = await manutencao.criar(t, rafael.u.colaboradorId, peloNome, null);
      await noDia(deAntes.id, '2026-12-23T17:00:00Z');
      const deHoje = await manutencao.criar(t, rafael.u.colaboradorId, pedido, loja);
      await noDia(deHoje.id, '2027-01-19T13:20:00Z');
      expect(await conserto()).toMatchObject({ texto: 'Conferir não resolveu.', aberto: 'Já há um pedido aberto desde 23/12/2026', pedido });
      // O que está em andamento, ou pronto só em parte, continua aberto; o cancelado e o concluído, não.
      await passar(deAntes.id, 'concluido_parcial');
      expect((await conserto())?.aberto).toBe('Já há um pedido aberto desde 23/12/2026');
      await passar(deAntes.id, 'cancelado');
      expect((await conserto())?.aberto).toBe('Já há um pedido aberto desde hoje, às 10:20');
      await noDia(deHoje.id, '2027-01-16T02:30:00Z'); // 23:30 do dia 15, na hora da loja
      expect((await conserto())?.aberto).toBe('Já há um pedido aberto desde 15/01');
      // O equipamento que mudou de nome continua com o pedido dele; o que ficou só com o nome de antes, não.
      await passar(deAntes.id, 'aberto');
      const chamar = (nome: string) => c.q(`update aparelho set nome = $2 where id = $1`, [geladeira, nome]);
      await chamar('Geladeira grande');
      expect((await conserto())?.aberto).toBe('Já há um pedido aberto desde 15/01');
      await chamar('Geladeira dos molhos');
      expect((await conserto())?.aberto).toBe('Já há um pedido aberto desde 23/12/2026');
      await passar(deAntes.id, 'cancelado');
      await passar(deHoje.id, 'concluido');
      expect(await conserto()).toMatchObject({ aberto: null, texto: 'Conferir não resolveu. Chame quem conserta.' });

      // O de outro equipamento, o excluído, o de outra loja e o que não diz a loja (já com duas) não são deste.
      await manutencao.criar(t, rafael.u.colaboradorId, { ...peloNome, equipamentoRef: 'Freezer da batata' }, loja);
      await manutencao.criar(t, rafael.u.colaboradorId, { ...pedido, aparelhoId: freezer }, loja);
      const excluido = await manutencao.criar(t, rafael.u.colaboradorId, pedido, loja);
      await manutencao.excluir(quem, excluido.id, 'Aberto em dobro');
      const [norte] = await c.q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Norte') returning id`, [t]);
      await manutencao.criar(t, rafael.u.colaboradorId, peloNome, norte.id);
      await manutencao.criar(t, rafael.u.colaboradorId, peloNome, null);
      expect((await conserto())?.aberto).toBeNull();
    });

    it('sem conseguir ler os pedidos de manutenção, a gaveta abre e continua oferecendo o conserto', async () => {
      const { t, loja, rafael, geladeira } = await naTerceiraVez();
      await pedidosDeManutencao().criar(t, rafael.u.colaboradorId, (await rafael.gaveta(geladeira)).conserto!.pedido, loja);
      expect((await rafael.gaveta(geladeira)).conserto?.aberto).toContain('Já há um pedido aberto');
      const semResposta = await c.semLer('pedido_manutencao', () => rafael.gaveta(geladeira));
      expect(semResposta.conserto).toMatchObject({ titulo: 'A terceira vez', texto: 'Conferir não resolveu. Chame quem conserta.', aberto: null });
    });

    describe('o que ficou guardado no aparelho sem conexão', () => {
      const doAparelho = (quando: string, margemMs = 1500) => ({ medidoEm: new Date(Date.parse(`${quando.replace(' ', 'T')}:00-03:00`)).toISOString(), margemMs });

      it('entra com a hora em que a pessoa mediu e com o nome de quem mediu, uma vez só', async () => {
        const { t, loja, rafael, pessoa, geladeira } = await comARotina();
        const bruna = await pessoa('Bruna Dias', 'execucao', loja);
        const id = randomUUID();
        // Bruna mediu às 10:05 sem rede; quem estava logado quando a rede voltou, às 10:40, era o Rafael.
        const corpo = { id, equipamentoId: geladeira, valor: '3,8', quemId: bruna.u.colaboradorId, ...doAparelho('2027-01-19 10:05') };
        expect(await rafael.anotar(corpo)).toMatchObject({ repetida: false, texto: 'Anotado, com a hora em que foi medida: às 10:05.' });
        expect(await rafael.anotar(corpo)).toMatchObject({ repetida: true });
        expect(await c.q(`select por_nome, registrado_por, ${EM_UTC} as em, hora_do_aparelho as do_aparelho, margem_ms from cozinha_medida where tenant_id = $1`, [t])).toEqual([
          { por_nome: 'Bruna Dias', registrado_por: rafael.u.colaboradorId, em: '2027-01-19 13:05', do_aparelho: true, margem_ms: 1500 },
        ]);
        // A hora das 10:00 não ficou em branco: ela foi medida, só chegou depois.
        expect(linha(await rafael.aba(), 'Geladeira dos molhos')).toMatchObject({ situacao: 'ok', quem: 'Bruna D., às 10:05' });
      });

      it('a hora do futuro, a de mais de 35 dias e a de quando a rotina ainda não existia não entram', async () => {
        const { t, rafael, marina, geladeira } = await comARotina();
        const anotar = (mais: any) => rafael.anotar({ equipamentoId: geladeira, valor: '3,8', ...mais });
        expect(await recusa(anotar(doAparelho('2027-01-19 11:40')))).toMatchObject({ status: 400, code: 'HORA_NO_FUTURO' });
        expect(await recusa(anotar(doAparelho('2026-12-10 10:00')))).toMatchObject({ status: 400, code: 'HORA_ANTIGA' });
        expect(await recusa(anotar({ medidoEm: doAparelho('2027-01-19 10:05').medidoEm }))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
        await c.mudar(marina, { ligada: false });
        expect(await recusa(anotar(doAparelho('2027-01-11 10:00')))).toMatchObject({ status: 409, code: 'COZINHA_DESLIGADA' });
        expect((await c.quantas(t)).cozinha_medida).toBe(0);
        // Foi medida quando a rotina estava ligada, e só subiu depois que a desligaram: entra na planilha do dia dela.
        expect(await anotar(doAparelho('2027-01-18 10:05'))).toMatchObject({ repetida: false, texto: 'Anotado, com a hora em que foi medida: ontem, às 10:05.' });
        expect(await recusa(anotar({}))).toMatchObject({ status: 409, code: 'COZINHA_DESLIGADA' });
      });

      it('na tela, quem mede é quem está nela; de outra loja, ninguém', async () => {
        const { t, rafael, geladeira } = await comARotina();
        const outra = await c.id(`insert into unidade (tenant_id, nome) values ($1, 'Loja Norte') returning id`, [t]);
        const [paulo, excluida] = await Promise.all([
          c.id(`insert into colaborador (tenant_id, unidade_id, nome) values ($1, $2, 'Paulo Reis') returning id`, [t, outra]),
          c.id(`insert into colaborador (tenant_id, unidade_id, nome, deleted_at) values ($1, $2, 'Quem saiu', now()) returning id`, [t, rafael.loja]),
        ]);
        expect(await recusa(rafael.anotar({ equipamentoId: geladeira, valor: '3,8', quemId: rafael.u.colaboradorId }))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
        for (const quemId of [paulo, excluida, randomUUID()])
          expect(await recusa(rafael.anotar({ equipamentoId: geladeira, valor: '3,8', quemId, ...doAparelho('2027-01-19 10:05') }))).toMatchObject({ status: 400, code: 'PESSOA_INVALIDA' });
      });
    });
  });

  describe('os ajustes e os equipamentos', () => {
    it('a faixa só aperta: a mais frouxa é recusada; a mais apertada vale, a da loja e a do equipamento', async () => {
      const { marina, rafael } = await c.lojaNoRio();
      const [molhos, peixe] = [await c.equipar(marina, 'Geladeira dos molhos', 'frio'), await c.equipar(marina, 'Geladeira do peixe', 'frio', { limite: 2 })];
      await c.ligar(marina);
      const frouxa = await recusa(c.mudar(marina, { frioMax: 7 }));
      expect(frouxa).toMatchObject({ status: 400, code: 'FAIXA_RECUSADA' });
      expect(frouxa.message).toContain('Você pode apertar, e não afrouxar.');
      expect(await recusa(marina.incluir({ nome: 'Freezer da batata', tipo: 'gelo', limite: -12 }))).toMatchObject({ code: 'FAIXA_RECUSADA' });
      expect(await recusa(marina.incluir({ nome: 'Estufa', tipo: 'quente', limite: 55, servicoDe: '11:00', servicoAte: '15:00' }))).toMatchObject({ code: 'FAIXA_RECUSADA' });
      expect((await c.mudar(marina, { frioMax: 4 })).ajustes.frioMax).toBe(4);
      c.agora('2027-01-19 10:41');
      const aba = await rafael.aba();
      expect([linha(aba, 'Geladeira dos molhos').temDeFicar, linha(aba, 'Geladeira do peixe').temDeFicar]).toEqual(['Até 4 °C', 'Até 2 °C']);
      expect([(await rafael.anotar({ equipamentoId: molhos, valor: '4,0' })).fora, (await rafael.anotar({ equipamentoId: molhos, valor: '4,5' })).fora, (await rafael.anotar({ equipamentoId: peixe, valor: '3,0' })).fora]).toEqual([false, true, true]);
      // De volta à da regra: o que foi medido antes continua com o limite da hora dele.
      c.agora('2027-01-19 10:45');
      await c.mudar(marina, { frioMax: null });
      expect((await rafael.anotar({ equipamentoId: molhos, valor: '4,5' })).fora).toBe(false);
    });

    it('a tela que ficou aberta não passa por cima de quem salvou depois, nos ajustes nem no equipamento', async () => {
      const { marina, pessoa, loja } = await c.lojaNoRio();
      const dona = await pessoa('Dora Lima', 'presidente', null, loja);
      const geladeira = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      const lida = await marina.ajustes();
      await c.ligar(dona);
      expect(await recusa(marina.mudarAjustes({ versao: lida.ajustes.versao, deNovoMinutos: 15 }))).toMatchObject({ status: 409, code: 'AJUSTES_MUDARAM' });
      expect((await marina.ajustes()).ajustes).toMatchObject({ ligada: true, deNovoMinutos: 30 });
      expect(await recusa(marina.mudarAjustes({ versao: lida.ajustes.versao }))).toMatchObject({ status: 400, code: 'NADA_MUDOU' });

      const versao = lida.equipamentos[0].versao;
      await dona.mudarEquipamento(geladeira, { versao, limite: 3 });
      expect(await recusa(marina.mudarEquipamento(geladeira, { versao, nome: 'Geladeira 1' }))).toMatchObject({ status: 409, code: 'EQUIPAMENTO_MUDOU' });
      // As horas da loja não mudam o que é do equipamento: quem está na gaveta dele continua podendo salvar.
      const agora = (await marina.ajustes()).equipamentos[0].versao;
      await c.mudar(dona, { horasFrio: ['09:00', '16:00'] });
      const depois = await marina.mudarEquipamento(geladeira, { versao: agora, nome: 'Geladeira 1' });
      expect(depois.equipamentos[0]).toMatchObject({ nome: 'Geladeira 1', limite: 3, horas: ['09:00', '16:00'], horasProprias: null });
    });

    it('o cadastro do equipamento: o mesmo pedido é um só, o nome não se repete na loja, e cada tipo pede o seu', async () => {
      const { t, marina } = await c.lojaNoRio();
      const id = randomUUID();
      const corpo = { id, nome: 'Geladeira dos molhos', tipo: 'frio' };
      await marina.incluir(corpo);
      await marina.incluir(corpo);
      expect((await c.quantas(t)).aparelho).toBe(1);
      expect(await recusa(marina.incluir({ ...corpo, nome: 'Freezer' }))).toMatchObject({ status: 409, code: 'EQUIPAMENTO_JA_CADASTRADO' });
      expect(await recusa(marina.incluir({ nome: '  geladeira DOS molhos ', tipo: 'gelo' }))).toMatchObject({ status: 409, code: 'NOME_REPETIDO' });
      expect(await recusa(marina.incluir({ nome: 'Estufa', tipo: 'quente' }))).toMatchObject({ status: 400, code: 'FALTA_O_SERVICO' });
      expect(await recusa(marina.incluir({ nome: 'Estufa', tipo: 'quente', servicoDe: '11:00' }))).toMatchObject({ code: 'FALTA_O_SERVICO' });
      expect(await recusa(marina.incluir({ nome: 'Freezer', tipo: 'gelo', servicoDe: '11:00', servicoAte: '15:00' }))).toMatchObject({ code: 'SERVICO_SEM_LUGAR' });
      expect(await recusa(marina.incluir({ nome: 'Freezer', tipo: 'gelo', horas: ['10:00', '10:30'] }))).toMatchObject({ code: 'HORAS_COLADAS' });
      expect(await recusa(c.mudar(marina, { horasFrio: ['23:40', '00:10'] }))).toMatchObject({ code: 'HORAS_COLADAS' });
      expect((await c.quantas(t)).aparelho).toBe(1);
    });

    it('fora de uso, não pede medida nem aceita; de volta, pede de agora em diante; com medida, o tipo não muda', async () => {
      const { marina, rafael } = await c.lojaNoRio();
      const geladeira = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      const freezer = await c.equipar(marina, 'Freezer', 'gelo');
      await c.ligar(marina);
      await rafael.anotar({ equipamentoId: geladeira, valor: '3,8' });
      const versaoDe = async (id: string) => (await marina.ajustes()).equipamentos.find((e) => e.id === id)!.versao;
      expect(await recusa(marina.mudarEquipamento(geladeira, { versao: await versaoDe(geladeira), tipo: 'gelo' }))).toMatchObject({ status: 409, code: 'TIPO_EM_USO' });
      // Sem medida nenhuma, o tipo escolhido errado se acerta.
      expect((await marina.mudarEquipamento(freezer, { versao: await versaoDe(freezer), tipo: 'frio', nome: 'Geladeira das bebidas' })).equipamentos.find((e) => e.id === freezer)).toMatchObject({ tipo: 'frio' });
      await marina.mudarEquipamento(geladeira, { versao: await versaoDe(geladeira), emUso: false });
      expect(await recusa(rafael.anotar({ equipamentoId: geladeira, valor: '3,8' }))).toMatchObject({ status: 409, code: 'FORA_DE_USO' });
      expect((await rafael.aba()).equipamentos.map((e) => e.nome)).toEqual(['Geladeira das bebidas']);
      c.agora('2027-01-21 12:00');
      await marina.mudarEquipamento(geladeira, { versao: await versaoDe(geladeira), emUso: true });
      expect(linha(await rafael.aba(), 'Geladeira dos molhos')).toMatchObject({ situacao: 'tarde', detalhe: 'A próxima é às 17:00' });
    });

    it('a busca dos ajustes acha o que é da loja e da rede, sem acento e sem curinga', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }, { nome: 'Loja Norte', uf: 'SP' }]);
      const [centro, norte] = e.lojas;
      const marina = await e.pessoa('Marina Lopes', 'gerente', centro);
      const produto = (nome: string, loja: string | null, mais = 'true, null') => c.q(`insert into produto (tenant_id, unidade_id, nome, ativo, deleted_at) values ($1, $2, $3, ${mais})`, [e.t, loja, nome]);
      await produto('Porção de batata', null);
      await produto('Batata da casa', centro);
      await produto('Batata do Norte', norte);
      await produto('Batata antiga', centro, 'false, null');
      await produto('Batata excluída', centro, 'true, now()');
      const achar = async (que: string, busca: string) => (await marina.procurar({ que, busca })).itens.map((i) => i.nome);
      expect(await achar('produto', 'porcao')).toEqual(['Porção de batata']);
      expect(await achar('produto', 'BATATA')).toEqual(['Batata da casa', 'Porção de batata']);
      expect(await achar('produto', '%')).toEqual([]);
      await c.q(`insert into item_estoque (tenant_id, unidade_id, nome, nome_comercial, unidade_medida) values ($1, null, 'Óleo de soja', 'Óleo Exemplo 900 ml', 'L')`, [e.t]);
      expect((await marina.procurar({ que: 'insumo', busca: 'oleo exemplo' })).itens).toMatchObject([{ nome: 'Óleo de soja', nota: 'Óleo Exemplo 900 ml', unidade: 'L' }]);
    });
  });

  describe('a regra de São Paulo entra sozinha em 01/02/2027', () => {
    it('no dia, o limite passa a ser o dela; o que foi medido antes continua com o que valia', async () => {
      const { t, marina, rafael } = await c.lojaNoRio('SP');
      c.agora('2027-01-30 08:00');
      const geladeira = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      await c.ligar(marina, { horasFrio: ['10:00'] });
      c.agora('2027-01-31 10:05');
      expect((await rafael.anotar({ equipamentoId: geladeira, valor: '4,5' })).fora).toBe(false);
      const antes = await rafael.aba();
      expect(linha(antes, 'Geladeira dos molhos')).toMatchObject({ situacao: 'ok', temDeFicar: 'Abaixo de 5 °C' });
      expect(antes.avisoDaRotina).toBeNull();
      expect(antes.aviso).toMatchObject({ norma: 'Portaria CVS 3/2026, de São Paulo', desde: '2027-02-01', faltam: 1 });
      c.agora('2027-02-01 10:05');
      const depois = await rafael.aba();
      expect(linha(depois, 'Geladeira dos molhos')).toMatchObject({ temDeFicar: 'Até 4 °C', situacao: 'agora' });
      // Uma medida por dia era o que a loja escolheu; a regra nova pede duas. O Regem diz, e não muda a escolha.
      expect(depois.avisoDaRotina).toBe('A regra de São Paulo pede pelo menos 2 medidas por dia. Com menos: Geladeira dos molhos.');
      expect(depois.aviso).toBeNull();
      expect((await rafael.anotar({ equipamentoId: geladeira, valor: '4,5' })).fora).toBe(true);
      expect(await c.q(`select fora, limite::float8 as limite, limite_exclui as exclui from cozinha_medida where tenant_id = $1 order by medido_em`, [t])).toEqual([
        { fora: false, limite: 5, exclui: true },
        { fora: true, limite: 4, exclui: false },
      ]);
      // A planilha de janeiro continua sem nada fora da faixa: a regra nova não muda o que passou.
      expect(await rafael.planilha({ mes: '2027-01' })).toMatchObject({ feitas: 1, foraDaFaixa: 0, foras: [] });
      expect(await rafael.planilha({ mes: '2027-02' })).toMatchObject({ foraDaFaixa: 1 });
      // Dali em diante, menos de duas por dia não se salva.
      expect(await recusa(c.mudar(marina, { horasFrio: ['11:00'] }))).toMatchObject({ status: 400, code: 'POUCAS_HORAS' });
      expect((await c.mudar(marina, { deNovoMinutos: 15 })).ajustes.deNovoMinutos).toBe(15);
      await c.mudar(marina, { horasFrio: ['10:00', '17:00'] });
      expect((await rafael.aba()).avisoDaRotina).toBeNull();
    });
  });

  describe('a planilha do mês', () => {
    it('o branco fica em branco: a medida de depois não o completa, e desligar a rotina não o apaga', async () => {
      const { marina, rafael } = await c.lojaNoRio();
      c.agora('2027-01-17 08:00');
      const geladeira = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      await c.ligar(marina);
      c.agora('2027-01-17 10:10');
      await rafael.anotar({ equipamentoId: geladeira, valor: '3,8' });
      c.agora('2027-01-18 13:00');
      await rafael.anotar({ equipamentoId: geladeira, valor: '8,4' });
      c.agora('2027-01-19 10:40');
      let mes = await rafael.planilha();
      // Pedidas até agora: 17 às 10:00 e às 17:00, 18 às 10:00 e às 17:00, 19 às 10:00. Só a primeira foi medida na hora.
      expect(mes).toMatchObject({ pedidas: 5, feitas: 1, emBranco: 4, foraDaFaixa: 1 });
      expect(mes.brancos).toHaveLength(4);
      expect(mes.foras).toMatchObject([{ nome: 'Geladeira dos molhos', grau: '8,4 °C' }]);
      expect(mes.meses).toEqual([{ id: '2027-01', nome: 'janeiro' }]);
      await c.mudar(marina, { ligada: false });
      c.agora('2027-01-25 10:40');
      await c.ligar(marina);
      mes = await rafael.planilha();
      // Entre o dia 19 e o 25 a rotina esteve desligada: nada foi pedido, e nada ficou em branco. O que já era branco continua.
      expect(mes).toMatchObject({ pedidas: 5, feitas: 1, emBranco: 4 });
      expect(await recusa(rafael.planilha({ mes: '2027-02' }))).toMatchObject({ status: 400, code: 'MES_INVALIDO' });
    });

    it('o dia em que a loja não abre não pede medida: a folga da semana e o dia especial', async () => {
      const { t, loja, marina, rafael } = await c.lojaNoRio();
      // Fecha às segundas; o dia 21 (quinta) é um dia especial em que ela não abre.
      const abre = [0, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '11:00', fecha: '23:00', ativo: true }));
      await c.q(`insert into cardapio_config (tenant_id, unidade_id, token, horarios, horario_unico) values ($1, $2, $3, $4::jsonb, true)`, [t, loja, randomUUID(), JSON.stringify(abre)]);
      await c.q(`insert into horario_especial (tenant_id, unidade_id, nome, data, funcionamento, created_at) values ($1, $2, 'Dedetização', '2027-01-21', 'fechada', '2027-01-15T12:00:00Z')`, [t, loja]);
      c.agora('2027-01-17 08:00');
      await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      await c.ligar(marina);
      c.agora('2027-01-23 09:00');
      const mes = await rafael.planilha();
      // Domingo 17, terça 19, quarta 20 e sexta 22: duas por dia. Segunda 18 e quinta 21, nenhuma.
      expect(mes).toMatchObject({ pedidas: 8, emBranco: 8 });
    });

    it('com um horário para a entrega e outro para a retirada, a cozinha só fecha no dia em que nenhuma das duas abre', async () => {
      const { t, loja, marina, rafael } = await c.lojaNoRio();
      const semana = (dias: number[]) => JSON.stringify(dias.map((dia) => ({ dia, abre: '11:00', fecha: '23:00', ativo: true })));
      // A entrega fecha às segundas, e a retirada, aos domingos: nenhum dia da semana fica sem as duas.
      await c.q(
        `insert into cardapio_config (tenant_id, unidade_id, token, horarios, horarios_retirada, horario_unico) values ($1, $2, $3, $4::jsonb, $5::jsonb, false)`,
        [t, loja, randomUUID(), semana([0, 2, 3, 4, 5, 6]), semana([1, 2, 3, 4, 5, 6])],
      );
      const fechou = (data: string, conjunto: string) =>
        c.q(`insert into horario_especial (tenant_id, unidade_id, nome, data, funcionamento, conjunto, created_at) values ($1, $2, 'Feriado', $3, 'fechada', $4, '2027-01-15T12:00:00Z')`, [t, loja, data, conjunto]);
      await fechou('2027-01-20', 'entrega'); // a retirada abre
      await fechou('2027-01-21', 'entrega');
      await fechou('2027-01-21', 'retirada'); // aqui, nenhuma das duas
      c.agora('2027-01-17 08:00');
      await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      await c.ligar(marina);
      c.agora('2027-01-22 09:00');
      // De domingo 17 a quarta 20, duas por dia; quinta 21, nenhuma.
      expect(await rafael.planilha()).toMatchObject({ pedidas: 8, emBranco: 8 });
    });

    it('sai em PDF com os mesmos números, com o nome da loja e do mês no arquivo', async () => {
      const { marina, rafael } = await c.lojaNoRio();
      c.agora('2027-01-17 08:00');
      const geladeira = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      await c.ligar(marina);
      c.agora('2027-01-17 10:10');
      await rafael.anotar({ equipamentoId: geladeira, valor: '3,8' });
      c.agora('2027-01-19 10:40');
      const arquivo = await rafael.pdf({ mes: '2027-01' });
      const bytes: Buffer[] = [];
      for await (const parte of arquivo.getStream()) bytes.push(parte as Buffer);
      const pdf = Buffer.concat(bytes);
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(arquivo.getHeaders()).toMatchObject({ type: 'application/pdf', length: pdf.length });
      expect(String(arquivo.getHeaders().disposition)).toContain('filename="Medidas da cozinha - janeiro de 2027 - Loja Centro.pdf"');
    });

    it('a aba faz o mesmo número de consultas com 2 ou com 12 equipamentos', async () => {
      const { marina, rafael } = await c.lojaNoRio();
      for (let i = 0; i < 2; i++) await c.equipar(marina, `Geladeira ${i}`, 'frio');
      await c.ligar(marina);
      const comDois = await c.contar(() => rafael.aba());
      for (let i = 2; i < 12; i++) await c.equipar(marina, `Geladeira ${i}`, 'frio');
      expect(await c.contar(() => rafael.aba())).toBe(comDois);
    });
  });

  describe('o que está na cozinha agora', () => {
    /** Uma loja com a rotina ligada desde cedo. */
    async function ligada(uf = 'RJ', mais: any = {}) {
      const e = await c.lojaNoRio(uf);
      await c.equipar(e.marina, 'Geladeira dos molhos', 'frio');
      await c.ligar(e.marina, mais);
      c.trilha.length = 0;
      return e;
    }

    it('o que esfria: 2 horas para chegar a 10 °C; passou, espera a decisão de quem está lá', async () => {
      const { rafael, marina, pessoa, loja } = await ligada();
      const [molho, feijao] = [randomUUID(), randomUUID()];
      expect(await rafael.esfriar({ id: molho, nome: 'Molho de tomate', saiuHora: '09:30' })).toMatchObject({ repetida: false });
      expect(await rafael.esfriar({ id: molho, nome: 'Molho de tomate', saiuHora: '09:30' })).toMatchObject({ repetida: true });
      expect(await recusa(rafael.esfriar({ id: molho, nome: 'Feijão', saiuHora: '09:30' }))).toMatchObject({ status: 409, code: 'JA_ANOTADA' });
      expect(await recusa(rafael.esfriar({ nome: 'Feijão', saiuHora: '15:00' }))).toMatchObject({ status: 400, code: 'HORA_DO_FOGO' });
      expect((await rafael.aba()).naCozinha!.esfriando).toMatchObject([{ id: molho, nome: 'Molho de tomate', situacao: 'esfriando', comida: null, podeCancelar: true }]);
      expect(await rafael.anotar({ esfriamentoId: molho, valor: '34' })).toMatchObject({ fora: false });
      expect(await recusa(rafael.decidir({ esfriamentoId: molho, destino: 'separei' }))).toMatchObject({ status: 409, code: 'AINDA_NO_TEMPO' });
      // Outra pessoa da equipe não tira da lista; a gerente, sim.
      await rafael.esfriar({ id: feijao, nome: 'Feijão' });
      const bruna = await pessoa('Bruna Dias', 'execucao', loja);
      expect(await recusa(bruna.cancelarEsfriamento(feijao))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
      await marina.cancelarEsfriamento(feijao);
      expect(c.trilha).toMatchObject([{ acao: 'cancelou_esfriamento_da_cozinha', naTransacao: true, detalhe: { nome: 'Feijão' } }]);
      expect(await recusa(rafael.anotar({ esfriamentoId: feijao, valor: '20' }))).toMatchObject({ status: 409, code: 'ESFRIAMENTO_CANCELADO' });
      // Às 11:30 o tempo acabou, e a última medida era 34 °C.
      c.agora('2027-01-19 11:40');
      const [passou] = (await rafael.aba()).naCozinha!.esfriando;
      expect(passou).toMatchObject({ id: molho, situacao: 'passou', podeCancelar: false, comida: { destinos: [{ id: 'segue' }, { id: 'separei' }, { id: 'descartei' }] } });
      expect(await recusa(marina.cancelarEsfriamento(molho))).toMatchObject({ status: 409, code: 'JA_PASSOU' });
      await rafael.decidir({ esfriamentoId: molho, destino: 'descartei' });
      expect((await rafael.aba()).naCozinha!.esfriando).toEqual([]);
      expect((await rafael.planilha()).registros.esfriaram).toMatchObject([{ nome: 'Molho de tomate' }]);
    });

    it('passou do tempo e ninguém disse o que foi feito: fica à vista por 7 dias, na aba, em Tarefas e na faixa do alto', async () => {
      const e = await c.lojaNoRio();
      const [molho, caldo] = [randomUUID(), randomUUID()];
      c.agora('2027-01-16 08:00');
      const geladeira = await c.equipar(e.marina, 'Geladeira dos molhos', 'frio');
      await c.ligar(e.marina);
      // Domingo à noite: os dois saíram do fogo às 21:00, e o caldo teve a decisão. A loja só abre na terça.
      c.agora('2027-01-17 22:30');
      for (const [id, nome] of [[molho, 'Molho de tomate'], [caldo, 'Caldo de feijão']]) {
        await e.rafael.esfriar({ id, nome, saiuHora: '21:00' });
        await e.rafael.anotar({ esfriamentoId: id, valor: '34' });
      }
      c.agora('2027-01-17 23:10');
      await e.rafael.decidir({ esfriamentoId: caldo, destino: 'separei' });

      // 40 horas depois do prazo (23:00 de domingo), a que ninguém decidiu continua lá; a outra, não.
      c.agora('2027-01-19 15:00');
      await e.rafael.anotar({ equipamentoId: geladeira, valor: '3,8' });
      const aba = await e.rafael.aba();
      expect(aba.naCozinha!.esfriando).toMatchObject([{ id: molho, situacao: 'passou' }]);
      expect(aba.faixa).toMatchObject({ tom: 'crit', titulo: '1 comida fora do tempo de esfriar', linhas: [{ nome: 'Molho de tomate' }] });
      const turno = await e.rafael.turno();
      expect(turno).toMatchObject({ equipamentos: [], faixa: null, esfriando: [{ id: molho, nome: 'Molho de tomate', situacao: 'passou' }] });
      await e.rafael.decidir({ esfriamentoId: molho, destino: 'descartei' });
      expect((await e.rafael.aba()).naCozinha!.esfriando).toEqual([]);
      expect(await e.rafael.turno()).toMatchObject({ esfriando: [], faixa: { tom: 'ok' } });

      // Uma semana sem ninguém dizer nada: sai da tela, e a planilha do mês continua com ela.
      const sopa = randomUUID();
      c.agora('2027-01-20 11:00');
      await e.rafael.esfriar({ id: sopa, nome: 'Sopa', saiuHora: '10:00' });
      c.agora('2027-01-27 09:50');
      expect((await e.rafael.aba()).naCozinha!.esfriando).toMatchObject([{ id: sopa, situacao: 'passou' }]);
      c.agora('2027-01-27 10:10');
      expect((await e.rafael.aba()).naCozinha!.esfriando).toEqual([]);
      expect((await e.rafael.planilha()).registros.esfriaram.map((x) => x.nome).sort()).toEqual(['Caldo de feijão', 'Molho de tomate', 'Sopa']);
    });

    it('chegou a 10 °C a tempo: sai da lista sozinho e fica na planilha', async () => {
      const { rafael } = await ligada();
      const molho = randomUUID();
      await rafael.esfriar({ id: molho, nome: 'Molho de tomate', saiuHora: '09:30' });
      await rafael.anotar({ esfriamentoId: molho, valor: '9,8' });
      c.agora('2027-01-19 12:00');
      expect((await rafael.aba()).naCozinha!.esfriando).toEqual([]);
      expect((await rafael.planilha()).registros.esfriaram).toHaveLength(1);
    });

    it('o óleo: conta as porções fritas das vendas desde a troca, aprende o costume e baixa o estoque uma vez só', async () => {
      const e = await ligada();
      const { t, loja, marina, rafael } = e;
      const produto = (nome: string) => c.id(`insert into produto (tenant_id, unidade_id, nome) values ($1, null, $2) returning id`, [t, nome]);
      const [batata, suco] = [await produto('Batata frita'), await produto('Suco')];
      const oleo = await c.id(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, null, 'Óleo de soja', 'L') returning id`, [t]);
      const vender = async (quando: string, itens: [string, number][], status = 'fechada') => {
        const comanda = await c.id(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, $3, 50, $4) returning id`, [t, loja, status, `${quando.replace(' ', 'T')}:00-03:00`]);
        for (const [produtoId, quantidade] of itens)
          await c.q(`insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1, $2, $3, 'X', $4, 10)`, [t, comanda, produtoId, quantidade]);
      };
      expect((await rafael.aba()).naCozinha!.oleo).toBeNull();
      expect(await recusa(c.mudar(marina, { oleoProdutos: [randomUUID()] }))).toMatchObject({ status: 400, code: 'PRODUTO_INVALIDO' });
      await c.mudar(marina, { oleoProdutos: [batata], oleoInsumoId: oleo });

      c.agora('2027-01-19 10:45');
      await rafael.oleo({ tipo: 'trocou' });
      await vender('2027-01-19 10:40', [[batata, 50]]); // antes da troca
      await vender('2027-01-19 12:00', [[batata, 7], [suco, 3]]);
      await vender('2027-01-19 13:00', [[batata, 4]]);
      await vender('2027-01-19 13:10', [[batata, 9]], 'cancelada');
      c.agora('2027-01-19 14:00');
      let na = (await rafael.aba()).naCozinha!.oleo!;
      expect(na).toMatchObject({ situacao: 'sem_costume', insumo: { nome: 'Óleo de soja', unidade: 'L' } });
      expect(na.texto).toContain('11 porções');

      // A troca com a quantidade baixa o estoque; o mesmo pedido de novo não baixa outra vez.
      const troca = randomUUID();
      const corpo = { id: troca, tipo: 'trocou', quantidade: 5, unidade: 'L' };
      expect(await rafael.oleo(corpo)).toMatchObject({ repetida: false, estoque: { baixou: true, motivo: null } });
      expect(await rafael.oleo(corpo)).toMatchObject({ repetida: true, estoque: { baixou: true } });
      expect(await recusa(rafael.oleo({ ...corpo, quantidade: 6 }))).toMatchObject({ status: 409, code: 'JA_ANOTADA' });
      const saidas = await c.q(`select id, quantidade::float8 as quantidade, motivo from movimento_estoque where tenant_id = $1`, [t]);
      expect(saidas).toMatchObject([{ quantidade: 5, motivo: 'Troca do óleo da fritadeira' }]);
      expect(await c.q(`select movimento_id, porcoes::float8 as porcoes from cozinha_oleo where id = $1`, [troca])).toEqual([{ movimento_id: saidas[0].id, porcoes: 11 }]);
      // Só olhar não recomeça a conta, e não leva quantidade.
      expect(await rafael.oleo({ tipo: 'nada' })).toMatchObject({ estoque: null });
      expect(await recusa(rafael.oleo({ tipo: 'filtrou', quantidade: 2 }))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
      await vender('2027-01-19 15:00', [[batata, 12]]);
      c.agora('2027-01-19 16:00');
      na = (await rafael.aba()).naCozinha!.oleo!;
      expect(na.texto).toContain('12 porções');
      expect((await rafael.planilha()).registros.oleo).toHaveLength(3);
    });

    it('o estoque que recusa não desfaz a troca: ela fica anotada, com o motivo', async () => {
      const { t, loja, marina, rafael } = await ligada();
      const oleo = await c.id(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, $2, 'Óleo de soja', 'L') returning id`, [t, loja]);
      await c.mudar(marina, { oleoInsumoId: oleo });
      const deu = await rafael.oleo({ tipo: 'trocou', quantidade: 5, unidade: 'kg' });
      expect(deu).toMatchObject({ repetida: false, estoque: { baixou: false } });
      expect(deu.estoque!.motivo).toBeTruthy();
      expect((await c.quantas(t)).cozinha_oleo).toBe(1);
      expect(await c.q(`select 1 from movimento_estoque where tenant_id = $1`, [t])).toEqual([]);
    });

    it('a amostra do almoço por quilo: só onde a regra pede, com etiqueta por prato e 96 horas guardada', async () => {
      const rio = await ligada('RJ');
      expect(await recusa(c.mudar(rio.marina, { amostra: true }))).toMatchObject({ status: 400, code: 'AMOSTRA_SEM_REGRA' });
      const { t, loja, marina, rafael } = await ligada('SP');
      await c.mudar(marina, { amostra: true });
      c.agora('2027-02-02 13:30');
      const id = randomUUID();
      expect(await recusa(rafael.amostra({ pratos: ['Arroz'], gramas: 80 }))).toMatchObject({ status: 400, code: 'POUCA_AMOSTRA' });
      expect(await rafael.amostra({ id, pratos: ['Arroz', 'Feijão', ' Arroz '] })).toMatchObject({ repetida: false });
      expect(await rafael.amostra({ id, pratos: ['Arroz', 'Feijão'] })).toMatchObject({ repetida: true });
      expect((await rafael.aba()).naCozinha).toMatchObject({ amostra: { gramas: 100, horas: 96 }, amostras: [{ id, pratos: ['Arroz', 'Feijão'], podeDescartar: false }] });
      const cedo = await recusa(rafael.descartarAmostra(id));
      expect(cedo).toMatchObject({ status: 409, code: 'AINDA_GUARDAR' });
      expect(cedo.message).toContain('06/02');

      expect(await recusa(rafael.etiquetas(id))).toMatchObject({ status: 409, code: 'SEM_IMPRESSORA' });
      await c.q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, faz_etiqueta) values ($1, $2, 'impressora', 'Etiquetas', $3, true)`, [t, loja, randomUUID()]);
      expect(await rafael.etiquetas(id)).toMatchObject({ etiquetas: 2, texto: 'As 2 etiquetas foram para a impressora.' });
      const impressas = await c.q(`select conteudo from impressao_job where tenant_id = $1 order by conteudo`, [t]);
      expect(impressas).toHaveLength(2);
      for (const texto of ['Rede de teste da cozinha', '@BArroz', 'Amostra: 02/02/2027 13:30', 'Resp.: Rafael S.', '@BGuardar até 06/02/2027 13:30']) expect(impressas[0].conteudo).toContain(texto);

      c.agora('2027-02-06 13:31');
      expect((await rafael.aba()).naCozinha!.amostras).toMatchObject([{ id, podeDescartar: true }]);
      await rafael.descartarAmostra(id);
      await rafael.descartarAmostra(id);
      expect((await rafael.aba()).naCozinha!.amostras).toEqual([]);
      expect((await rafael.planilha()).registros.amostras).toHaveLength(1);
      expect(await c.q(`select descartada_por_nome from cozinha_amostra where id = $1`, [id])).toEqual([{ descartada_por_nome: 'Rafael Souza' }]);
    });
  });

  describe('a foto do visor', () => {
    const FOTO = { buffer: Buffer.from('uma foto de visor'), mimetype: 'image/jpeg', originalname: 'visor.jpg', size: 17 };
    const visorDe = async (o: { ligacao?: unknown; responde?: (interpretar: (d: unknown) => any, opcoes: any) => any; parado?: boolean }) => {
      const { CozinhaVisorService } = await import('./cozinha-visor.service');
      const chamadas: any[] = [];
      const graph: any = {
        ligacaoParaFoto: async () => ('ligacao' in o ? o.ligacao : { id: 'ligação de teste' }),
        analisar: async (...a: any[]) => {
          chamadas.push(a);
          return (o.responde ?? ((interpretar) => interpretar({ resultados: [{ transcricao: '3.8 °C' }] })))(a[4], a[5]);
        },
      };
      const agentes: any = { parado: async () => o.parado === true, emNome: async (_agente: string, _onde: unknown, f: () => unknown) => f() };
      return { visor: new CozinhaVisorService(c.db, c.midia, graph, agentes), chamadas };
    };
    async function comARotina() {
      const e = await c.lojaNoRio();
      const geladeira = await c.equipar(e.marina, 'Geladeira dos molhos', 'frio');
      await c.ligar(e.marina);
      return { ...e, geladeira };
    }

    it('a leitura propõe, a pessoa confirma; o lido e o confirmado ficam os dois na linha, com a foto', async () => {
      const { t, loja, rafael, geladeira } = await comARotina();
      const { visor } = await visorDe({});
      const comVisor = c.portasDe(rafael.u, loja, visor);
      const lida = await comVisor.foto(FOTO);
      expect(lida).toMatchObject({ lido: 3.8, motivo: 'lida', texto: 'Li 3,8 °C. É isso?' });
      expect((await c.quantas(t)).cozinha_medida).toBe(0);
      await rafael.anotar({ equipamentoId: geladeira, valor: '8,8', lido: lida.lido, fotoRef: lida.fotoRef });
      expect(await c.q(`select valor::float8 as valor, lido::float8 as lido, origem, foto_ref from cozinha_medida where tenant_id = $1`, [t])).toEqual([{ valor: 8.8, lido: 3.8, origem: 'foto', foto_ref: lida.fotoRef }]);
    });

    it('a foto de outra empresa, o endereço de fora e o número lido sem foto não entram', async () => {
      const { rafael, geladeira } = await comARotina();
      const outra = await c.empresa([{ nome: 'Outra loja' }]);
      const anotar = (mais: any) => rafael.anotar({ equipamentoId: geladeira, valor: '3,8', ...mais });
      for (const fotoRef of [c.enderecoDaFoto(outra.t), 'https://exemplo.com/foto.jpg', `${c.enderecoDaFoto(rafael.u.tenantId)}?x=1`, 'javascript:alert(1)'])
        expect(await recusa(anotar({ fotoRef }))).toMatchObject({ status: 400, code: 'FOTO_INVALIDA' });
      expect(await recusa(anotar({ lido: 3.8 }))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
    });

    it('sem ligação, com o leitor parado, na demora ou sem número no visor, a foto fica e a pessoa escreve', async () => {
      const { loja, rafael } = await comARotina();
      const casos: [string, Parameters<typeof visorDe>[0], string, number][] = [
        ['sem a ligação', { ligacao: null }, 'sem_leitura', 0],
        ['leitor de fotos parado', { parado: true }, 'sem_leitura', 0],
        ['demorou', { responde: (_i, o) => (o.aoFalhar('demora'), null) }, 'demorou', 1],
        ['franquia acabou', { responde: (_i, o) => (o.aoFalhar('franquia-esgotada'), null) }, 'sem_leitura', 1],
        ['foto sem número', { responde: (interpretar) => interpretar({ resultados: [{ titulo: 'Uma geladeira', transcricao: '' }] }) }, 'sem_numero', 1],
      ];
      for (const [caso, o, motivo, vezes] of casos) {
        const { visor, chamadas } = await visorDe(o);
        const deu = await c.portasDe(rafael.u, loja, visor).foto(FOTO);
        expect([caso, deu.motivo, deu.lido, chamadas.length]).toEqual([caso, motivo, null, vezes]);
        expect(deu.fotoRef).toContain(rafael.u.tenantId);
      }
    });

    it('no teto do dia, a foto nem sai: fica guardada, sem gastar', async () => {
      const { loja, rafael } = await comARotina();
      const { LEITURAS_DO_VISOR_POR_DIA } = await import('./cozinha-visor.service');
      const { visor, chamadas } = await visorDe({});
      const p = c.portasDe(rafael.u, loja, visor);
      for (let i = 0; i < LEITURAS_DO_VISOR_POR_DIA; i++) await visor.paraALoja({ tenantId: rafael.u.tenantId, unidadeId: loja }, FOTO as any);
      expect(chamadas).toHaveLength(LEITURAS_DO_VISOR_POR_DIA);
      expect(await p.foto(FOTO)).toMatchObject({ lido: null, motivo: 'sem_leitura' });
      expect(chamadas).toHaveLength(LEITURAS_DO_VISOR_POR_DIA);
    });
  });

  describe('a loja sem internet: o que foi anotado lá entra na nuvem depois', () => {
    /** Uma loja com a rotina ligada desde ontem, e o envio do servidor dela como ele é: a linha inteira, em JSON, pelo `push` da nuvem. */
    async function comOServidorDaLoja() {
      c.agora('2027-01-18 08:00');
      const { t, loja, marina, rafael } = await c.lojaNoRio();
      const geladeira = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
      await c.ligar(marina);
      c.agora('2027-01-19 10:40');
      const servidor = randomUUID();
      await c.q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor', $3)`, [servidor, t, `tok-${servidor}`]);
      const lidas = async (tabela: string, ids: string[]): Promise<any[]> =>
        JSON.parse(JSON.stringify(await c.q(`select * from ${tabela} where id = any($1::uuid[]) order by updated_at, id`, [ids])));
      return {
        t, loja, marina, rafael, geladeira, lidas,
        /** O que a nuvem ainda não recebeu: sai daqui sem contar como exclusão. */
        aindaNaoChegou: (tabela: string, ids: string[]) =>
          c.q(`begin; select set_config('regem.sync', 'on', true); delete from ${tabela} where id in (${ids.map((id) => `'${id}'`).join(', ')}); commit;`),
        subir: async (tabela: string, linhas: any[]) =>
          (await new SyncService(c.db as any).push({ tenantId: t, unidadeId: loja, equipamentoId: servidor, token: `tok-${servidor}` } as any, [{ tabela, linhas }] as any)).resultado,
      };
    }

    it('a medida entra com a hora em que foi feita, também a que esperou num aparelho sem rede, e mandar de novo não a repete', async () => {
      const e = await comOServidorDaLoja();
      c.noServidorDa(e.loja);
      const { id: daTela } = await e.rafael.anotar({ equipamentoId: e.geladeira, valor: '3,8' });
      const { id: doTablet } = await e.rafael.anotar({ equipamentoId: e.geladeira, valor: '7,2', medidoEm: '2027-01-19T13:12:00.000Z', margemMs: 2000 });
      const { id: decisao } = await e.rafael.decidir({ medidaId: doTablet, destino: 'separei' });
      const medidas = await e.lidas('cozinha_medida', [daTela, doTablet]);
      const decisoes = await e.lidas('cozinha_decisao', [decisao]);
      await e.aindaNaoChegou('cozinha_medida', [daTela, doTablet]);
      await e.aindaNaoChegou('cozinha_decisao', [decisao]);

      // Na nuvem, às 15:00: a internet da loja ainda não voltou.
      c.noServidorDa(null);
      c.agora('2027-01-19 15:00');
      expect(linha(await e.marina.aba(), 'Geladeira dos molhos')).toMatchObject({ grau: null, situacao: 'faltou' });

      expect(await e.subir('cozinha_medida', medidas)).toMatchObject({ cozinha_medida: { aplicadas: 2, ignoradas: 0 } });
      expect(await e.subir('cozinha_decisao', decisoes)).toMatchObject({ cozinha_decisao: { aplicadas: 1, ignoradas: 0 } });
      expect(await e.lidas('cozinha_medida', [daTela, doTablet])).toEqual(medidas);
      expect(await c.q(`select ${EM_UTC} as em, valor::text as valor, hora_do_aparelho from cozinha_medida where tenant_id = $1 order by medido_em`, [e.t])).toEqual([
        { em: '2027-01-19 13:12', valor: '7.2', hora_do_aparelho: true },
        { em: '2027-01-19 13:40', valor: '3.8', hora_do_aparelho: false },
      ]);
      expect(linha(await e.marina.aba(), 'Geladeira dos molhos')).toMatchObject({ grau: '3,8 °C', situacao: 'ok', quem: 'Rafael S., às 10:40' });
      const planilha: any = await e.marina.planilha({});

      await e.subir('cozinha_medida', medidas);
      expect(await c.quantas(e.t)).toMatchObject({ cozinha_medida: 2, cozinha_decisao: 1 });
      expect(await e.marina.planilha({})).toEqual(planilha);
    });

    it('os dois lados mudaram o mesmo equipamento: fica a última gravação', async () => {
      const e = await comOServidorDaLoja();
      const [daLoja] = await e.lidas('aparelho', [e.geladeira]);
      await e.marina.mudarEquipamento(e.geladeira, { versao: (await e.marina.ajustes()).equipamentos[0].versao, nome: 'Geladeira do fundo' });
      const nome = async () => (await e.marina.ajustes()).equipamentos[0].nome;
      // A da loja é de antes desta mudança: não passa por cima.
      await e.subir('aparelho', [{ ...daLoja, nome: 'Geladeira velha' }]);
      expect(await nome()).toBe('Geladeira do fundo');
      // Esta a loja gravou depois.
      const depois = new Date(Date.parse((await e.lidas('aparelho', [e.geladeira]))[0].updated_at) + 1000).toISOString();
      await e.subir('aparelho', [{ ...daLoja, nome: 'Geladeira da entrada', updated_at: depois }]);
      expect(await nome()).toBe('Geladeira da entrada');
    });
  });

  it('a porta lê campo a campo: o campo a mais, o nulo e o tipo errado voltam recusados, sem gravar nada', async () => {
    const { t, marina, rafael } = await c.lojaNoRio();
    const geladeira = await c.equipar(marina, 'Geladeira dos molhos', 'frio');
    await c.ligar(marina);
    const antes = await c.quantas(t);
    const recusados: [string, () => Promise<unknown>][] = [
      ['medida com campo a mais', () => rafael.anotar({ equipamentoId: geladeira, valor: '3,8', fora: false })],
      ['medida com número no lugar do texto', () => rafael.anotar({ equipamentoId: geladeira, valor: 3.8 })],
      ['medida sem dizer de quê', () => rafael.anotar({ valor: '3,8' })],
      ['medida dos dois ao mesmo tempo', () => rafael.anotar({ equipamentoId: geladeira, esfriamentoId: randomUUID(), valor: '3,8' })],
      ['medida com id que não é id', () => rafael.anotar({ id: 'x', equipamentoId: geladeira, valor: '3,8' })],
      ['confirmado nulo', () => rafael.anotar({ equipamentoId: geladeira, valor: '3,8', confirmado: null })],
      ['decisão que não existe', () => rafael.decidir({ medidaId: randomUUID(), destino: 'servi' })],
      ['óleo que não existe', () => rafael.oleo({ tipo: 'comprou' })],
      ['ajuste fora da lista', async () => marina.mudarAjustes({ versao: (await marina.ajustes()).ajustes.versao, deNovoMinutos: 45 })],
      ['ajuste com campo a mais', async () => marina.mudarAjustes({ versao: (await marina.ajustes()).ajustes.versao, sensor: true })],
      ['hora que não existe', async () => marina.mudarAjustes({ versao: (await marina.ajustes()).ajustes.versao, horasFrio: ['25:00'] })],
      ['botão com corpo', () => rafael.cancelarEsfriamento(randomUUID(), { forcar: true })],
      ['mês torto', () => rafael.planilha({ mes: '2027-13' })],
      ['consulta com campo a mais', () => rafael.aba({ todas: 'sim' })],
      ['endereço torto', () => rafael.gaveta('1')],
    ];
    for (const [caso, pedido] of recusados) {
      const { status, code } = await recusa(pedido());
      expect([caso, status, code]).toEqual([caso, 400, 'CORPO_INVALIDO']);
    }
    expect(await c.quantas(t)).toEqual(antes);
  });
});
