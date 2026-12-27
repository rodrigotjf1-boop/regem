// A AGENDA DA MANUTENÇÃO contra Postgres de verdade (fase M1; mig 627): de onde veio cada prazo, o "já foi feito", o desfazer, o prazo que não
// está dando, o óleo usado, quem vê quanto custou, os ajustes e o que foi anotado na loja sem internet.
import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { SyncService } from '../sync/sync.service';
import { ManutencaoPrazosService } from './manutencao-prazos.service';
import { abrirAManutencao, type ManutencaoDeTeste, type PessoaDaManutencao, recusa, regra } from './manutencao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('manutencao-agenda-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const GORDURA = { chave: 'gordura', empresa: true, empresaNome: 'Desentupidora Modelo', origem: 'referencia', prazoN: 90, prazoUnidade: 'dia' };

descrever('a agenda da manutenção (Postgres)', () => {
  let m: ManutencaoDeTeste;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como a nuvem
    m = await abrirAManutencao(URL_PG!);
    await m.comOsPapeis();
  });
  afterAll(() => m?.fechar());
  beforeEach(() => {
    m.noServidorDa(null);
    m.agora('2027-01-19 10:40'); // terça
    m.trilha.length = 0;
    m.cidades.regras = [];
    m.cidades.lugares.clear();
  });

  const linha = (tela: any, nome: string): any => tela.servicos.find((s: any) => s.nome === nome);
  /** Na ordem em que o banco as recebeu: o relógio do teste está parado, e duas anotações têm a mesma hora. */
  const registrosDe = (servico: string) => m.q(`select * from manutencao_registro where servico_id = $1 order by created_at, id`, [servico]);

  /** A caixa de gordura que entupiu com 81 e com 74 dias: 12/05 → 01/08 → 14/10, com o prazo de 90. */
  async function gorduraQueEntope(p: PessoaDaManutencao, valor?: number): Promise<string> {
    const id = await m.novoServico(p, { ...GORDURA, ultimaEm: '2026-05-12' });
    for (const dia of ['2026-08-01', '2026-10-14']) {
      await m.anotar(p, 'falha', id, { dia });
      await m.anotar(p, 'feito', id, { dia, ...(valor ? { valorCentavos: valor } : {}) });
    }
    return id;
  }

  describe('de onde veio o prazo', () => {
    it('cada prazo entra com a origem escrita, a referência é dita como referência, e sem origem não há data', async () => {
      const { t, marina } = await m.rede();
      expect(await marina.agenda()).toMatchObject({ primeiraVez: true, faixa: null, pede: [], servicos: [], podeMudar: true });
      const freezer = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo', marcaModelo: 'Marca Um', compradoEm: '2024-01-10', garantiaMeses: 12 });
      const fogao = await m.novoAparelho(marina, { nome: 'Fogão', tipo: 'fogao', marcaModelo: 'Marca Dois', compradoEm: '2024-01-10', garantiaMeses: 12 });
      const gordura = await m.novoServico(marina, { ...GORDURA, ultimaEm: '2026-10-24' });
      await m.novoServico(marina, { chave: 'degelo', aparelhoId: freezer, origem: 'manual', prazoN: 1, prazoUnidade: 'mes', ultimaEm: '2026-12-10' });
      await m.novoServico(marina, { chave: 'revisao', aparelhoId: fogao, empresa: true, origem: 'loja', prazoN: 6, prazoUnidade: 'mes', ultimaEm: '2026-12-01' });
      await m.novoServico(marina, { chave: 'termometro', empresa: true, ultimaEm: '2026-06-01' });
      await m.novoServico(marina, { chave: 'duto', empresa: true, origem: 'referencia', prazoN: 6, prazoUnidade: 'mes' });

      const tela = await marina.agenda();
      expect(tela.faixa).toEqual({ tom: 'crit', titulo: '1 manutenção atrasada, e chegou a hora de mais 1', texto: 'Freezer, há 9 dias.' });
      expect(tela.servicos.map((s: any) => [s.nome, s.que, s.cada, s.origem, s.proxima, s.ultima, s.nomeDaSituacao, s.detalhe])).toEqual([
        ['Freezer', 'Tirar o gelo e limpar', 'Todo mês', 'Manual do fabricante', 'Domingo, 10/01', 'Última: 10/12/2026', 'Atrasada', 'Há 9 dias. A equipe'],
        ['Caixa de gordura', 'Limpeza', 'A cada 90 dias', 'Referência dos bombeiros do Rio', 'Sexta, 22/01', 'Última: 24/10/2026', 'Chegou a hora', 'Faltam 3 dias. Empresa'],
        ['Fogão', 'Revisão do técnico', 'A cada 6 meses', 'A loja escolheu', 'Terça, 01/06', 'Última: 01/12/2026', 'Em dia', 'Faltam 133 dias. Empresa'],
        ['Coifa e duto', 'Limpeza do duto, com laudo', 'A cada 6 meses', 'Referência dos bombeiros do Rio', null, 'Ninguém informou a última vez', 'Sem data', 'Empresa'],
        ['Termômetro espeto', 'Calibração, com certificado', 'Sem prazo', 'Falta dizer o prazo', null, 'Última: 01/06/2026', 'Sem data', 'Empresa'],
      ]);
      expect(tela.pede.map((p: any) => [p.titulo, p.texto])).toEqual([
        ['Freezer: tirar o gelo e limpar', 'Era em domingo, 10/01.'],
        ['Caixa de gordura: limpeza', 'Sexta, 22/01. A empresa leva dias para marcar.'],
        ['Coifa e duto: limpeza do duto, com laudo', 'Ninguém informou a última vez. Não invento uma.'],
        ['Termômetro espeto: calibração, com certificado', 'Ninguém disse de quanto em quanto tempo. O manual diz?'],
      ]);

      const gaveta = await marina.servico(gordura);
      expect(gaveta.prazo).toEqual({
        cada: 'A cada 90 dias',
        origem: 'Referência dos bombeiros do Rio: até 3 meses',
        url: expect.stringMatching(/^https:\/\/intranet\.cbmerj\.rj\.gov\.br\//),
        nota: 'É referência, não lei.',
        aviso: 'Com 10 dias de folga: a empresa leva dias para marcar.',
      });
      expect(gaveta.ultima).toEqual({ quando: 'Sábado, 24/10/2026', quem: 'Dito no cadastro, sem anotação', foto: null });
      // O que está no banco diz a origem por extenso; o que não tem origem não tem número nenhum.
      expect(await m.q(`select chave, origem, origem_texto, prazo_n, prazo_unidade from manutencao_servico where tenant_id = $1 order by chave`, [t])).toEqual([
        { chave: 'degelo', origem: 'manual', origem_texto: 'Manual do fabricante', prazo_n: 1, prazo_unidade: 'mes' },
        { chave: 'duto', origem: 'referencia', origem_texto: 'Referência dos bombeiros do Rio: até 6 meses', prazo_n: 6, prazo_unidade: 'mes' },
        { chave: 'gordura', origem: 'referencia', origem_texto: 'Referência dos bombeiros do Rio: até 3 meses', prazo_n: 90, prazo_unidade: 'dia' },
        { chave: 'revisao', origem: 'loja', origem_texto: 'A loja escolheu', prazo_n: 6, prazo_unidade: 'mes' },
        { chave: 'termometro', origem: null, origem_texto: null, prazo_n: null, prazo_unidade: null },
      ]);
    });

    it('a linha que chegou ao banco com o número e sem a origem aparece sem data', async () => {
      const { marina } = await m.rede();
      const id = await m.novoServico(marina, { ...GORDURA, ultimaEm: '2026-10-24' });
      await m.q(`update manutencao_servico set origem = null, origem_texto = null, updated_at = now() where id = $1`, [id]);
      expect(linha(await marina.agenda(), 'Caixa de gordura')).toMatchObject({ situacao: 'sem', proxima: null, cada: 'Sem prazo', origem: 'Falta dizer o prazo' });
      await m.q(`update manutencao_servico set origem = 'lei', origem_texto = 'Lei tal', updated_at = now() where id = $1`, [id]);
      expect(linha(await marina.agenda(), 'Caixa de gordura')).toMatchObject({ situacao: 'sem', origem: 'Falta dizer o prazo' });
    });

    it('a regra da cidade vem antes da referência, só vale com o número dela, e a regra sem conferência não aparece', async () => {
      const { centro, marina } = await m.rede();
      m.cidades.lugares.set(centro, { uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo' });
      m.cidades.regras = [
        regra({ tipo: 'coifa', abrangencia: 'cidade', uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo', prazoMeses: 4, norma: 'Portaria 1/2020, item 3', normaUrl: 'https://leis.exemplo/portaria-1' }),
        regra({ tipo: 'termometro', abrangencia: 'cidade', uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo', conferidaEm: null }),
        regra({ tipo: 'pmoc', abrangencia: 'brasil', prazoTipo: 'texto', prazoMeses: null, prazoTexto: 'Com registro' }),
        // O que a DMS escreveu como referência não vira regra por estar na tabela das regras.
        regra({ tipo: 'pmoc', abrangencia: 'cidade', uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo', norma: 'Referência de quem faz a limpeza' }),
      ];
      const daLista = (o: any, chave: string) => o.servicos.find((s: any) => s.chave === chave);
      const opcoes = await marina.opcoes();
      expect(daLista(opcoes, 'duto').prazos).toEqual([
        { origem: 'cidade', prazoN: 4, prazoUnidade: 'mes', nome: 'A cada 4 meses', texto: 'Regra da cidade de São Paulo: Portaria 1/2020, item 3', url: 'https://leis.exemplo/portaria-1', nota: null },
        { origem: 'referencia', prazoN: 6, prazoUnidade: 'mes', nome: 'A cada 6 meses', texto: 'Referência dos bombeiros do Rio: até 6 meses', url: expect.any(String), nota: 'É referência, não lei.' },
      ]);
      expect(daLista(opcoes, 'termometro')).toMatchObject({ prazos: [], semRegra: 'Não achei regra da cidade nem do estado que diga o prazo.' });
      expect(daLista(opcoes, 'ar_limpeza')).toMatchObject({ prazos: [], semRegra: 'A regra daqui não diz de quanto em quanto tempo.' });

      const duto = { chave: 'duto', empresa: true, ultimaEm: '2026-11-02' };
      expect(await recusa(marina.incluir({ ...duto, origem: 'cidade', prazoN: 6, prazoUnidade: 'mes' }))).toMatchObject({ status: 400, code: 'ORIGEM_NAO_CONFERE' });
      expect(await recusa(marina.incluir({ chave: 'termometro', empresa: true, origem: 'cidade', prazoN: 12, prazoUnidade: 'mes' }))).toMatchObject({ status: 400, code: 'ORIGEM_NAO_CONFERE' });
      const id = await m.novoServico(marina, { ...duto, origem: 'cidade', prazoN: 4, prazoUnidade: 'mes' });
      expect((await marina.servico(id)).prazo).toMatchObject({ cada: 'A cada 4 meses', origem: 'Regra da cidade de São Paulo: Portaria 1/2020, item 3', url: 'https://leis.exemplo/portaria-1', nota: null });
      // A norma mudou de ideia: o que está gravado vale com o texto que tem, até alguém escolher de novo.
      m.cidades.regras = [];
      expect(linha(await marina.agenda(), 'Coifa e duto')).toMatchObject({ origem: 'Regra da cidade de São Paulo', proxima: 'Terça, 02/03' });
      const versao = await m.versaoDoServico(marina, id);
      expect(await marina.mudar(id, { versao, empresaNome: 'Duto Limpo Modelo' })).toMatchObject({ repetido: false, texto: 'Guardado.' });
      expect((await marina.servico(id)).prazo.origem).toContain('Portaria 1/2020');
    });

    it('sem a tabela das regras, que é da nuvem, a lista da loja diz onde ela aparece', async () => {
      const naLoja = await new ManutencaoPrazosService().daLoja(randomUUID(), randomUUID(), '2027-01-19');
      expect(naLoja('coifa')).toEqual({ prazo: null, porque: 'A regra da cidade aparece com o Regem aberto pela internet.' });
    });
  });

  describe('cadastrar e mudar', () => {
    it('o que não pode entrar volta com o motivo, e nada é gravado', async () => {
      const { t, marina, paulo } = await m.rede();
      const ar = await m.novoAparelho(marina, { nome: 'Ar do salão', tipo: 'ar' });
      const freezer = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
      const deLa = await m.novoAparelho(paulo, { nome: 'Freezer', tipo: 'gelo' });
      const casos: [any, number, string][] = [
        [{ chave: 'voar' }, 400, 'SERVICO_INVALIDO'],
        [{ chave: 'degelo' }, 400, 'SERVICO_SEM_LUGAR'],
        [{ chave: 'degelo', aparelhoId: ar }, 400, 'SERVICO_SEM_LUGAR'],
        [{ chave: 'degelo', aparelhoId: deLa }, 404, 'APARELHO_NAO_ENCONTRADO'],
        [{ chave: 'degelo', aparelhoId: freezer, nome: 'Freezer de trás' }, 400, 'NOME_SEM_LUGAR'],
        [{ chave: 'gordura', que: 'Desentupir' }, 400, 'QUE_SEM_LUGAR'],
        [{ chave: 'outro', que: 'Pintar' }, 400, 'FALTA_O_NOME'],
        [{ chave: 'outro', nome: 'Toldo' }, 400, 'FALTA_O_QUE'],
        [{ chave: 'gordura', prazoN: 90 }, 400, 'PRAZO_SEM_ORIGEM'],
        [{ chave: 'gordura', origem: 'loja' }, 400, 'PRAZO_INCOMPLETO'],
        [{ chave: 'gordura', origem: 'loja', prazoN: 121, prazoUnidade: 'mes' }, 400, 'PRAZO_INVALIDO'],
        [{ chave: 'gordura', origem: 'referencia', prazoN: 60, prazoUnidade: 'dia' }, 400, 'ORIGEM_NAO_CONFERE'],
        [{ chave: 'gordura', origem: 'referencia', prazoN: 3, prazoUnidade: 'mes' }, 400, 'ORIGEM_NAO_CONFERE'],
        [{ chave: 'oleo', origem: 'loja', prazoN: 30, prazoUnidade: 'dia' }, 400, 'PRAZO_SEM_LUGAR'],
        [{ chave: 'gordura', empresaNome: 'Alguém' }, 400, 'FOLGA_SEM_EMPRESA'],
        [{ chave: 'gordura', folga: 5 }, 400, 'FOLGA_SEM_EMPRESA'],
        [{ chave: 'gordura', cabe: 50 }, 400, 'RECIPIENTE_SEM_LUGAR'],
        [{ chave: 'oleo', cabe: 20, tem: 30 }, 400, 'TEM_MAIS_DO_QUE_CABE'],
        [{ chave: 'gordura', ultimaEm: '2027-01-20' }, 400, 'DIA_NO_FUTURO'],
        [{ chave: 'gordura', ultimaEm: '2026-02-30' }, 400, 'DIA_INVALIDO'],
        [{ chave: 'gordura', ultimaEm: '0026-02-20' }, 400, 'DIA_ANTIGO'],
        [{ chave: 'gordura', prazo: 90 }, 400, 'CORPO_INVALIDO'],
        [{ chave: 'gordura', origem: 'lei', prazoN: 90, prazoUnidade: 'dia' }, 400, 'CORPO_INVALIDO'],
        [{ chave: 'gordura', origem: 'loja', prazoN: 1096, prazoUnidade: 'dia' }, 400, 'CORPO_INVALIDO'],
        [{ chave: 'gordura', origem: 'loja', prazoN: 1.5, prazoUnidade: 'mes' }, 400, 'CORPO_INVALIDO'],
        [{ chave: 'gordura', empresa: true, folga: 91 }, 400, 'CORPO_INVALIDO'],
        [{ chave: 'gordura', empresa: 'sim' }, 400, 'CORPO_INVALIDO'],
        [{ chave: 'oleo', cabe: 0 }, 400, 'CORPO_INVALIDO'],
        [{ chave: 'oleo', cabe: 10.555 }, 400, 'CORPO_INVALIDO'],
      ];
      for (const [corpo, status, code] of casos) expect({ corpo, ...(await recusa(marina.incluir({ empresa: false, ...corpo }))) }).toMatchObject({ corpo, status, code });
      expect((await m.quantas(t)).manutencao_servico).toBe(0);
      expect(m.trilha.filter((x) => x.entidade === 'manutencao_servico' || x.entidadeTipo === 'manutencao_servico')).toEqual([]);
    });

    it('incluir de novo com o mesmo id é a mesma; a mesma manutenção duas vezes é recusada; o serviço escrito à mão se repete com outro nome', async () => {
      const { t, centro, marina, paulo, ana } = await m.rede();
      const corpo = { id: randomUUID(), ...GORDURA, folga: 12, ultimaEm: '2026-10-24' };
      expect(await marina.incluir(corpo)).toEqual({ id: corpo.id, repetido: false, texto: 'Está na agenda.' });
      expect(await marina.incluir(corpo)).toEqual({ id: corpo.id, repetido: true, texto: 'Está na agenda.' });
      for (const outro of [{ prazoN: 90, folga: 10 }, { ultimaEm: '2026-10-25' }, { empresaNome: 'Outra' }])
        expect({ outro, ...(await recusa(marina.incluir({ ...corpo, ...outro }))) }).toMatchObject({ outro, status: 409, code: 'SERVICO_JA_GRAVADO' });
      // O id de outra loja: a mesma recusa, sem dizer de quem é.
      expect(await recusa(paulo.incluir(corpo))).toMatchObject({ status: 409, code: 'SERVICO_JA_GRAVADO' });
      expect(await recusa(marina.incluir({ ...GORDURA, nome: ' CAIXA  de gordura' }))).toMatchObject({ status: 409, code: 'SERVICO_REPETIDO' });
      await m.novoServico(marina, { ...GORDURA, nome: 'Caixa de gordura dos fundos' });
      const toldo = { chave: 'outro', nome: 'Toldo', empresa: false };
      await m.novoServico(marina, { ...toldo, que: 'Lavar' });
      await m.novoServico(marina, { ...toldo, que: 'Conferir os parafusos' });
      expect(await recusa(marina.incluir({ ...toldo, que: 'LAVAR' }))).toMatchObject({ status: 409, code: 'SERVICO_REPETIDO' });
      expect(await recusa(ana.incluir({ ...GORDURA }))).toMatchObject({ status: 400, code: 'ESCOLHA_A_LOJA' });
      const naNorte = await m.novoServico(paulo, { ...GORDURA });
      expect((await m.q(`select unidade_id from manutencao_servico where id = $1`, [naNorte]))[0].unidade_id).not.toBe(centro);
      expect((await m.quantas(t)).manutencao_servico).toBe(5);
      expect(m.trilha.find((x) => x.entidadeId === corpo.id)).toMatchObject({
        acao: 'incluiu_manutencao_na_agenda',
        naTransacao: true,
        unidadeId: centro,
        detalhe: { nome: 'Caixa de gordura', prazo: { n: 90, unidade: 'dia', origem: 'referencia' }, folga: 12 },
      });
    });

    it('mudar leva só o que veio: o nome não mexe no prazo, o nulo tira, e a versão velha é recusada', async () => {
      const { marina } = await m.rede();
      const id = await m.novoServico(marina, { ...GORDURA, ultimaEm: '2026-10-24' });
      const versao = await m.versaoDoServico(marina, id);
      expect(await marina.mudar(id, { versao, nome: 'Caixa de gordura da frente' })).toEqual({ id, repetido: false, texto: 'Guardado.' });
      expect(await marina.servico(id)).toMatchObject({ nome: 'Caixa de gordura da frente', prazo: { cada: 'A cada 90 dias', origem: 'Referência dos bombeiros do Rio: até 3 meses' }, topo: { titulo: 'Próxima: sexta, 22/01' } });
      expect(await recusa(marina.mudar(id, { versao, folga: 20 }))).toMatchObject({ status: 409, code: 'SERVICO_MUDOU', message: expect.stringContaining('enquanto você olhava') });
      let agora = await m.versaoDoServico(marina, id);
      expect(await marina.mudar(id, { versao: agora, nome: 'Caixa de gordura da frente', origem: 'referencia', prazoN: 90, prazoUnidade: 'dia' })).toEqual({ id, repetido: true, texto: 'Nada mudou.' });
      expect(await m.versaoDoServico(marina, id)).toBe(agora);
      expect(await marina.mudar(id, { versao: agora, origem: 'manual', prazoN: 2, prazoUnidade: 'mes' })).toMatchObject({ texto: 'Prazo mudado.' });
      expect(linha(await marina.agenda(), 'Caixa de gordura da frente')).toMatchObject({ cada: 'A cada 2 meses', origem: 'Manual do fabricante', proxima: 'Quinta, 24/12/2026' });
      agora = await m.versaoDoServico(marina, id);
      // A equipe passou a fazer: o nome da empresa e a folga dela saem juntos.
      await marina.mudar(id, { versao: agora, empresa: false });
      expect((await marina.servico(id)).edicao).toMatchObject({ empresa: false, empresaNome: null, folga: null });
      agora = await m.versaoDoServico(marina, id);
      expect(await marina.mudar(id, { versao: agora, origem: null, ultimaEm: null })).toMatchObject({ texto: 'Guardado.' });
      expect(linha(await marina.agenda(), 'Caixa de gordura da frente')).toMatchObject({ situacao: 'sem', cada: 'Sem prazo', ultima: 'Ninguém informou a última vez', detalhe: 'A equipe' });
      expect(m.trilha.at(-1)).toMatchObject({
        acao: 'mudou_manutencao_da_agenda',
        detalhe: { manutencao: 'Caixa de gordura da frente: Limpeza', prazo: { antes: { n: 2, unidade: 'mes', origem: 'manual' }, depois: null }, ultima: { antes: '2026-10-24', depois: null } },
      });
    });

    it('fora da agenda nada se anota nem se muda, e volta com o que tinha; o aparelho fora de uso leva as dele', async () => {
      const { marina, rafael } = await m.rede();
      const id = await m.novoServico(marina, { ...GORDURA, ultimaEm: '2026-10-24' });
      await m.anotar(rafael, 'feito', id, { dia: '2027-01-18' });
      expect(await marina.mudar(id, { versao: await m.versaoDoServico(marina, id), emUso: false })).toMatchObject({ texto: 'Fora da agenda. O que foi anotado continua guardado.' });
      // Quem traz de volta acha o que saiu; a equipe, que não traz, nem recebe.
      expect(await marina.agenda()).toMatchObject({ primeiraVez: false, servicos: [], foraDaAgenda: [{ id, nome: 'Caixa de gordura', que: 'Limpeza', loja: null }] });
      expect(await rafael.agenda()).toMatchObject({ servicos: [], foraDaAgenda: [] });
      const fora = await marina.servico(id);
      expect(fora).toMatchObject({ naAgenda: false, topo: { titulo: 'Fora da agenda' }, pode: { mudar: false, voltar: true }, antes: [{ titulo: 'Feito', podeDesfazer: false }] });
      const { versao } = fora;
      expect(await recusa(rafael.feito(id, { versao, dia: '2027-01-19' }))).toMatchObject({ status: 409, code: 'FORA_DA_AGENDA' });
      expect(await recusa(marina.mudar(id, { versao, folga: 5 }))).toMatchObject({ status: 409, code: 'FORA_DA_AGENDA' });
      // Enquanto está fora, outra igual pode entrar: aí a de antes não volta em dobro.
      const nova = await m.novoServico(marina, { ...GORDURA });
      expect(await recusa(marina.mudar(id, { versao, emUso: true }))).toMatchObject({ status: 409, code: 'SERVICO_REPETIDO' });
      await marina.mudar(nova, { versao: await m.versaoDoServico(marina, nova), emUso: false });
      expect(await marina.mudar(id, { versao, emUso: true })).toMatchObject({ texto: 'De volta à agenda.' });
      expect(linha(await marina.agenda(), 'Caixa de gordura')).toMatchObject({ ultima: 'Última: 18/01/2027' });
      expect((await marina.agenda()).foraDaAgenda.map((s) => s.id)).toEqual([nova]);

      const freezer = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
      const degelo = await m.novoServico(marina, { chave: 'degelo', aparelhoId: freezer, origem: 'manual', prazoN: 1, prazoUnidade: 'mes', ultimaEm: '2026-12-10' });
      await marina.ficha(freezer, { versao: await m.versaoDoAparelho(marina, freezer), emUso: false });
      expect(linha(await marina.agenda(), 'Freezer')).toBeUndefined();
      expect((await marina.agenda()).foraDaAgenda.map((s) => s.id)).toEqual([nova]);
      const gaveta = await marina.servico(degelo);
      expect(gaveta).toMatchObject({ naAgenda: false, topo: { titulo: 'O aparelho está fora de uso' }, pode: { mudar: false, voltar: false } });
      expect(await recusa(rafael.feito(degelo, { versao: gaveta.versao, dia: '2027-01-19' }))).toMatchObject({ status: 409, code: 'FORA_DA_AGENDA' });
      expect(await recusa(marina.mudar(degelo, { versao: gaveta.versao, empresa: true }))).toMatchObject({ status: 409, code: 'FORA_DE_USO' });
      await marina.ficha(freezer, { versao: await m.versaoDoAparelho(marina, freezer), emUso: true, nome: 'Freezer dos fundos' });
      // O nome na agenda é o do aparelho de agora.
      expect(linha(await marina.agenda(), 'Freezer dos fundos')).toMatchObject({ situacao: 'atrasada', proxima: 'Domingo, 10/01' });
    });
  });

  describe('já foi feito', () => {
    it('a data anda a partir do dia em que foi feito, com quem fez e quem anotou; o diálogo já dizia essa data', async () => {
      const { marina, rafael } = await m.rede();
      const id = await m.novoServico(marina, { ...GORDURA });
      const antes = await rafael.servico(id);
      expect(antes).toMatchObject({ situacao: 'sem', topo: { titulo: 'Sem data' }, ultima: null, antes: [], edicao: null, pode: { mudar: false, voltar: false } });
      expect(antes.feito).toMatchObject({ principal: true, max: '2027-01-19', foto: 'Foto do recibo', quem: 'Desentupidora Modelo', custa: true });
      expect(antes.feito.frases['2027-01-18']).toBe('A próxima fica para domingo, 18/04.');
      const foto = m.enderecoDaFoto(rafael.u.tenantId);
      const corpo = { id: randomUUID(), versao: antes.versao, dia: '2027-01-18', fotoRef: foto, nota: 'Saiu muita gordura' };
      expect(await rafael.feito(id, corpo)).toEqual({ id: corpo.id, repetido: false, texto: 'Guardado, com a data e quem anotou.' });
      const depois = await rafael.servico(id);
      expect(depois).toMatchObject({ situacao: 'dia', topo: { titulo: 'Próxima: domingo, 18/04' }, ultima: { quando: 'Segunda, 18/01', quem: 'Desentupidora Modelo', foto } });
      expect(depois.feito.principal).toBe(false);
      expect(depois.antes).toEqual([
        { id: corpo.id, titulo: 'Feito', quando: 'Segunda, 18/01', texto: 'Desentupidora Modelo. Saiu muita gordura. Anotado por Rafael S., às 10:40.', foto, desfeita: null, podeDesfazer: true },
      ]);
      // Feito pela equipe, sem dizer quem: é quem anotou.
      const filtros = await m.novoServico(marina, { chave: 'ar_filtro', origem: 'manual', prazoN: 15, prazoUnidade: 'dia' });
      await m.anotar(rafael, 'feito', filtros, { dia: '2027-01-19' });
      expect((await rafael.servico(filtros)).ultima).toMatchObject({ quando: 'Terça, 19/01', quem: 'Rafael Souza' });
      // Um dia mais antigo que o último entra no histórico e não empurra a data para trás.
      expect((await rafael.servico(filtros)).feito.frases['2027-01-10']).toBe('A data da agenda não muda: a última vez anotada é de terça, 19/01.');
      await m.anotar(rafael, 'feito', filtros, { dia: '2027-01-10', quemFez: 'Bruno' });
      expect(await rafael.servico(filtros)).toMatchObject({ topo: { titulo: 'Próxima: quarta, 03/02' }, antes: [{ quando: 'Terça, 19/01' }, { quando: 'Domingo, 10/01' }] });
    });

    it('a mesma anotação repetida vale uma; com outros dados, de outra pessoa ou no mesmo dia, é recusada', async () => {
      const { t, marina, rafael } = await m.rede();
      const id = await m.novoServico(marina, { ...GORDURA });
      const corpo = { id: randomUUID(), versao: await m.versaoDoServico(rafael, id), dia: '2027-01-18', valorCentavos: 28_000 };
      await rafael.feito(id, corpo);
      // A resposta se perdeu no caminho: a versão já é outra, e a repetição vale do mesmo jeito.
      expect(await rafael.feito(id, corpo)).toEqual({ id: corpo.id, repetido: true, texto: 'Guardado, com a data e quem anotou.' });
      for (const outro of [{ dia: '2027-01-17' }, { valorCentavos: 1 }, { nota: 'Outra' }, { fotoRef: m.enderecoDaFoto(t) }])
        expect({ outro, ...(await recusa(rafael.feito(id, { ...corpo, ...outro }))) }).toMatchObject({ outro, status: 409, code: 'ANOTACAO_JA_GRAVADA' });
      expect(await recusa(marina.feito(id, corpo))).toMatchObject({ status: 409, code: 'ANOTACAO_JA_GRAVADA' });
      expect(await recusa(rafael.falha(id, { id: corpo.id, versao: corpo.versao, dia: corpo.dia }))).toMatchObject({ status: 409, code: 'ANOTACAO_JA_GRAVADA' });
      // Outra anotação do mesmo dia, com a versão de agora.
      expect(await recusa(m.anotar(marina, 'feito', id, { dia: '2027-01-18' }))).toMatchObject({ status: 409, code: 'JA_ANOTADO', message: 'Já está anotado em segunda, 18/01. Se foi engano, desfaça a outra antes.' });
      expect((await m.quantas(t)).manutencao_registro).toBe(1);
    });

    it('duas pessoas ao mesmo tempo: vale uma, e a outra fica sabendo de quem foi', async () => {
      const { t, marina, rafael, pessoa, centro } = await m.rede();
      const bruno = await pessoa('Bruno Lima', 'execucao', centro);
      for (let volta = 0; volta < 5; volta++) {
        const id = await m.novoServico(marina, { ...GORDURA, nome: `Caixa ${volta}` });
        const versao = await m.versaoDoServico(marina, id);
        const deu = await Promise.allSettled([rafael, bruno].map((p) => p.feito(id, { versao, dia: '2027-01-19' })));
        expect(deu.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected']);
        const { reason } = deu.find((d) => d.status === 'rejected') as PromiseRejectedResult;
        expect(reason.getResponse()).toMatchObject({
          code: 'SERVICO_MUDOU',
          message: expect.stringMatching(/^(Rafael S\.|Bruno L\.) já anotou como feita, às 10:40\. Nada foi gravado em dobro: confira como está agora\.$/),
        });
        expect(await registrosDe(id)).toHaveLength(1);
      }
      // O mesmo toque duas vezes (o mesmo id): as duas respostas são boas, e a linha é uma.
      const id = await m.novoServico(marina, { ...GORDURA, nome: 'Caixa do toque duplo' });
      const corpo = { id: randomUUID(), versao: await m.versaoDoServico(rafael, id), dia: '2027-01-19' };
      const duas = await Promise.all([rafael.feito(id, corpo), rafael.feito(id, corpo)]);
      expect(duas.map((d) => d.repetido).sort()).toEqual([false, true]);
      expect(await registrosDe(id)).toHaveLength(1);
      expect((await m.quantas(t)).manutencao_registro).toBe(6);
    });

    it('o que não pode ser anotado volta com o motivo, e nada é gravado', async () => {
      const { t, marina, rafael } = await m.rede();
      const outra = await m.rede();
      const gordura = await m.novoServico(marina, { ...GORDURA });
      const filtros = await m.novoServico(marina, { chave: 'ar_filtro' });
      const oleo = await m.novoServico(marina, { chave: 'oleo', empresa: true });
      const dia = '2027-01-19';
      const casos: ['feito' | 'falha' | 'desfazer', string, any, number, string][] = [
        ['feito', gordura, { dia: '2027-01-20' }, 400, 'DIA_NO_FUTURO'],
        ['feito', gordura, { dia: '2027-02-30' }, 400, 'DIA_INVALIDO'],
        ['feito', gordura, { dia, fotoRef: 'https://exemplo.com/foto.jpg' }, 400, 'FOTO_INVALIDA'],
        ['feito', gordura, { dia, fotoRef: m.enderecoDaFoto(outra.t) }, 400, 'FOTO_INVALIDA'],
        ['feito', filtros, { dia, valorCentavos: 5_000 }, 400, 'VALOR_SEM_EMPRESA'],
        ['feito', gordura, { dia, valorCentavos: 280.5 }, 400, 'CORPO_INVALIDO'],
        ['feito', gordura, { dia, valorCentavos: -1 }, 400, 'CORPO_INVALIDO'],
        ['feito', gordura, { dia, valor: '280' }, 400, 'CORPO_INVALIDO'],
        ['feito', gordura, {}, 400, 'CORPO_INVALIDO'],
        ['falha', filtros, { dia }, 400, 'SEM_FALHA'],
        ['falha', oleo, { dia }, 400, 'SEM_FALHA'],
        ['falha', gordura, { dia: '2027-01-20' }, 400, 'DIA_NO_FUTURO'],
        ['falha', gordura, { dia, valorCentavos: 1 }, 400, 'CORPO_INVALIDO'],
        ['desfazer', gordura, { registroId: randomUUID(), motivo: 'Foi engano' }, 404, 'REGISTRO_NAO_ENCONTRADO'],
        ['desfazer', gordura, { registroId: randomUUID() }, 400, 'CORPO_INVALIDO'],
        ['desfazer', gordura, { registroId: randomUUID(), motivo: '  a ' }, 400, 'CORPO_INVALIDO'],
      ];
      for (const [que, servico, corpo, status, code] of casos) expect({ que, corpo, ...(await recusa(m.anotar(rafael, que, servico, corpo))) }).toMatchObject({ que, corpo, status, code });
      expect((await m.quantas(t)).manutencao_registro).toBe(0);
    });

    it('feito ontem e desfeito hoje: a data anterior volta, a linha errada fica com o motivo, e só se desfaz uma vez', async () => {
      const { marina, rafael, pessoa, centro } = await m.rede();
      const bruno = await pessoa('Bruno Lima', 'execucao', centro);
      const id = await m.novoServico(marina, { ...GORDURA, ultimaEm: '2026-10-24' });
      const noAlto = async () => (await marina.servico(id)).topo.titulo;
      m.agora('2027-01-18 17:00');
      const { id: feito } = await m.anotar(rafael, 'feito', id, { dia: '2027-01-18', valorCentavos: 28_000 });
      expect(await noAlto()).toBe('Próxima: domingo, 18/04');
      m.agora('2027-01-19 10:40');
      expect(await recusa(m.anotar(bruno, 'desfazer', id, { registroId: feito, motivo: 'Não foi feito' }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
      expect((await bruno.servico(id)).antes[0].podeDesfazer).toBe(false);
      const corpo = { id: randomUUID(), versao: await m.versaoDoServico(rafael, id), registroId: feito, motivo: 'A empresa não veio' };
      expect(await rafael.desfazer(id, corpo)).toEqual({ id: corpo.id, repetido: false, texto: 'Desfeito. A data voltou ao que era antes desta anotação.' });
      expect(await rafael.desfazer(id, corpo)).toMatchObject({ repetido: true });
      expect(await noAlto()).toBe('Próxima: sexta, 22/01');
      const gaveta = await marina.servico(id);
      expect(gaveta.ultima).toMatchObject({ quando: 'Sábado, 24/10/2026', quem: 'Dito no cadastro, sem anotação' });
      expect(gaveta.antes).toMatchObject([{ id: feito, titulo: 'Feito', desfeita: 'Desfeita por Rafael S., às 10:40: A empresa não veio.', podeDesfazer: false }]);
      expect(await recusa(m.anotar(marina, 'desfazer', id, { registroId: feito, motivo: 'De novo' }))).toMatchObject({ status: 409, code: 'JA_DESFEITA' });
      expect(await recusa(m.anotar(marina, 'desfazer', id, { registroId: corpo.id, motivo: 'Desfazer o desfazer' }))).toMatchObject({ status: 404, code: 'REGISTRO_NAO_ENCONTRADO' });
      // Desfeita, o mesmo dia pode ser anotado de novo; e o gerente desfaz o que é de outra pessoa.
      const { id: certa } = await m.anotar(rafael, 'feito', id, { dia: '2027-01-18' });
      await m.anotar(marina, 'desfazer', id, { registroId: certa, motivo: 'Dia errado' });
      expect(await noAlto()).toBe('Próxima: sexta, 22/01');
      expect((await registrosDe(id)).map((r) => [r.tipo, r.dia, r.desfaz_id])).toEqual([
        ['feito', '2027-01-18', null],
        ['desfez', '2027-01-18', feito],
        ['feito', '2027-01-18', null],
        ['desfez', '2027-01-18', certa],
      ]);
    });

    it('a anotação gravada nunca muda: corrigir é sempre mais uma linha', async () => {
      const { marina, rafael } = await m.rede();
      const id = await gorduraQueEntope(marina, 28_000);
      const freezer = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
      await marina.parada(freezer, { versao: await m.versaoDoAparelho(marina, freezer), tipo: 'parou', dia: '2027-01-18' });
      const fotografia = async () => ({ registros: await registrosDe(id), paradas: await m.q(`select * from aparelho_parada where aparelho_id = $1 order by created_at, id`, [freezer]) });
      const antes = await fotografia();
      expect([antes.registros.length, antes.paradas.length]).toEqual([4, 1]);
      m.agora('2027-01-19 11:00');
      await m.anotar(rafael, 'feito', id, { dia: '2027-01-19' });
      const ultima = (await marina.servico(id)).antes[0].id;
      await m.anotar(marina, 'desfazer', id, { registroId: ultima, motivo: 'Foi engano' });
      await marina.mudar(id, { versao: await m.versaoDoServico(marina, id), origem: 'loja', prazoN: 45, prazoUnidade: 'dia', nome: 'Caixa de gordura da frente' });
      await marina.parada(freezer, { versao: await m.versaoDoAparelho(marina, freezer), tipo: 'voltou', dia: '2027-01-19' });
      await marina.ficha(freezer, { versao: await m.versaoDoAparelho(marina, freezer), emUso: false });
      await marina.mudar(id, { versao: await m.versaoDoServico(marina, id), emUso: false });
      const depois = await fotografia();
      expect([depois.registros.length, depois.paradas.length]).toEqual([6, 2]);
      expect(depois.registros.slice(0, 4)).toEqual(antes.registros);
      expect(depois.paradas.slice(0, 1)).toEqual(antes.paradas);
    });
  });

  describe('o prazo que não está dando', () => {
    it('com duas vezes antes da hora, propõe um prazo menor; só muda quando alguém aceita', async () => {
      const { marina, rafael, ana } = await m.rede();
      const id = await m.novoServico(marina, { ...GORDURA, ultimaEm: '2026-05-12' });
      await m.anotar(rafael, 'falha', id, { dia: '2026-08-01', nota: 'Voltou água pela pia' });
      await m.anotar(rafael, 'feito', id, { dia: '2026-08-01', valorCentavos: 27_000 });
      expect((await marina.servico(id)).naoDa).toBeNull();
      await m.anotar(rafael, 'falha', id, { dia: '2026-10-14' });
      await m.anotar(rafael, 'feito', id, { dia: '2026-10-14', valorCentavos: 28_000 });

      const naoDa = { titulo: 'O prazo não está dando', texto: 'Nas duas últimas vezes, entupiu antes da hora: com 81 e com 74 dias.' };
      const daGerente = await marina.servico(id);
      expect(daGerente.naoDa).toEqual({
        ...naoDa,
        novo: {
          prazoN: 60,
          prazoUnidade: 'dia',
          botao: 'Mudar para 60 dias',
          previa: { titulo: 'Mudar para 60 dias?', hoje: 'A cada 90 dias, 4 limpezas por ano', fica: 'A cada 60 dias, 6 limpezas por ano', proxima: 'Já passou: seria em domingo, 13/12/2026' },
        },
      });
      expect((await ana.servico(id)).naoDa.novo.previa.aMais).toEqual({ valor: 'R$\u00a0560,00', pelo: 'Pelo preço da última, R$\u00a0280,00' });
      // Quem é da equipe sabe que não está dando, e não muda o prazo.
      expect((await rafael.servico(id)).naoDa).toEqual({ ...naoDa, novo: null });
      const atrasada = { titulo: 'Caixa de gordura: limpeza', abre: { que: 'servico', id } };
      expect((await marina.agenda()).pede).toMatchObject([{ ...atrasada, texto: 'Era em terça, 12/01. O prazo de 90 dias não está dando.' }]);
      expect((await rafael.agenda()).pede).toMatchObject([{ ...atrasada, texto: 'Era em terça, 12/01.' }]);

      // "Só avisar": continua dizendo, sem propor.
      await m.mudarOsAjustes(ana, { lojaId: daGerente.loja.id, prazoCurto: 'avisar' });
      expect((await marina.servico(id)).naoDa).toEqual({ ...naoDa, novo: null });
      await m.mudarOsAjustes(ana, { lojaId: daGerente.loja.id, prazoCurto: 'propor' });

      expect(linha(await marina.agenda(), 'Caixa de gordura')).toMatchObject({ cada: 'A cada 90 dias', origem: 'Referência dos bombeiros do Rio' });
      const aceitar = { origem: 'loja', prazoN: 60, prazoUnidade: 'dia' };
      expect(await recusa(rafael.mudar(id, { versao: daGerente.versao, ...aceitar }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
      expect(await marina.mudar(id, { versao: daGerente.versao, ...aceitar })).toMatchObject({ texto: 'Prazo mudado.' });
      const mudado = await marina.servico(id);
      expect(mudado).toMatchObject({ naoDa: null, prazo: { cada: 'A cada 60 dias', origem: 'A loja escolheu: com o de antes, entupiu duas vezes antes da hora', url: null, nota: null } });
      expect(linha(await marina.agenda(), 'Caixa de gordura')).toMatchObject({ origem: 'A loja escolheu', proxima: 'Domingo, 13/12/2026' });
    });

    it('outro número é escolha da loja, sem dizer que veio da proposta; a falha desfeita não conta', async () => {
      const { marina } = await m.rede();
      const id = await gorduraQueEntope(marina);
      const comOutro = await marina.servico(id);
      await marina.mudar(id, { versao: comOutro.versao, origem: 'loja', prazoN: 85, prazoUnidade: 'dia' });
      expect((await marina.servico(id)).prazo.origem).toBe('A loja escolheu');
      expect((await marina.servico(id)).naoDa).not.toBeNull();
      const falha = (await marina.servico(id)).antes.find((a: any) => a.titulo === 'Entupiu');
      await m.anotar(marina, 'desfazer', id, { registroId: falha.id, motivo: 'Era a pia, não a caixa' });
      expect((await marina.servico(id)).naoDa).toBeNull();
    });
  });

  describe('quanto custou', () => {
    // Um valor que não aparece em mais nada: nem em data, nem em prazo, nem em quantidade.
    const VALOR = 28_735;
    const VAZOU = /28\.?735|287,35|R\$|custou|aMais|valorCentavos|valor_centavos/;

    /** Tudo o que esta pessoa recebe do servidor sobre a manutenção: as leituras, as gravações e as recusas. */
    async function tudoQueRecebe(p: PessoaDaManutencao, servico: string, aparelho: string): Promise<string> {
      const recebeu: unknown[] = [];
      const pedir = async (pedido: () => Promise<unknown>) => recebeu.push(await pedido().catch((e: any) => e.getResponse?.() ?? String(e)));
      const versao = await m.versaoDoServico(p, servico);
      const dia = '2026-12-20';
      const corpo = { id: randomUUID(), versao, dia, valorCentavos: 1 };
      for (const pedido of [
        () => p.agenda(),
        () => p.turno(),
        () => p.opcoes(),
        () => p.servico(servico),
        () => p.aparelhos(),
        () => p.aparelho(aparelho),
        () => p.ajustes(),
        () => p.procurar(),
        () => p.feito(servico, corpo),
        () => p.feito(servico, corpo),
        () => p.feito(servico, { ...corpo, valorCentavos: 2 }),
        () => p.feito(servico, { versao, dia }),
        async () => p.feito(servico, { versao: await m.versaoDoServico(p, servico), dia }),
        async () => p.desfazer(servico, { versao: await m.versaoDoServico(p, servico), registroId: corpo.id, motivo: 'Foi teste' }),
        async () => p.mudar(servico, { versao: await m.versaoDoServico(p, servico), folga: 11 }),
        async () => p.mudar(servico, { versao: await m.versaoDoServico(p, servico), folga: 10 }),
        () => p.servico(servico),
      ])
        await pedir(pedido);
      expect(recebeu).toHaveLength(17);
      return semSorteio(recebeu);
    }

    it('ninguém além do presidente recebe o valor, em nenhuma resposta; o gerente, só com o ajuste e o perfil que vê R$', async () => {
      const { t, centro, ana, marina, rafael, pessoa } = await m.rede();
      const semReais = await pessoa('Carla Nunes', 'gerente', centro, { ver_financeiro: false });
      const comReais = await pessoa('Dora Pires', 'gerente', centro, { ver_financeiro: true });
      const sofia = await pessoa('Sofia Dias', 'supervisao', centro, { ver_financeiro: true });
      const equipeComReais = await pessoa('Enzo Alves', 'execucao', centro, { ver_financeiro: true });
      const freezer = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
      await m.novoServico(marina, { chave: 'revisao', aparelhoId: freezer, empresa: true, origem: 'loja', prazoN: 6, prazoUnidade: 'mes', ultimaEm: '2026-08-01' });
      const id = await gorduraQueEntope(marina, VALOR);
      const vao = [marina, rafael, semReais, comReais, sofia, equipeComReais];

      for (const p of vao) expect({ quem: p.u.nome, vazou: (await tudoQueRecebe(p, id, freezer)).match(VAZOU) }).toEqual({ quem: p.u.nome, vazou: null });
      // O serviço tem o valor: a presidente recebe, na última vez, em cada anotação e na prévia do prazo novo.
      const dela = await ana.servico(id);
      expect(dela.ultima.custou).toBe('R$\u00a0287,35');
      expect(dela.antes.filter((a: any) => a.titulo === 'Feito' && !a.desfeita).map((a: any) => a.custou)).toEqual(['R$\u00a0287,35', 'R$\u00a0287,35']);
      expect(dela.naoDa.novo.previa.aMais.pelo).toContain('287,35');
      expect((await marina.servico(id)).ultima).not.toHaveProperty('custou');

      await m.mudarOsAjustes(ana, { lojaId: centro, gerenteVeValor: true });
      for (const p of [rafael, semReais, sofia, equipeComReais]) expect({ quem: p.u.nome, vazou: (await tudoQueRecebe(p, id, freezer)).match(VAZOU) }).toEqual({ quem: p.u.nome, vazou: null });
      expect((await comReais.servico(id)).ultima.custou).toBe('R$\u00a0287,35');
      // A lista não leva valor nem para quem vê, e a trilha também não: quem a lê pode não ver R$.
      expect(semSorteio([await ana.agenda(), await comReais.agenda(), await ana.aparelhos()])).not.toMatch(VAZOU);
      const daManutencao = m.trilha.filter((x) => x.tenantId === t);
      expect(daManutencao.length).toBeGreaterThan(10);
      expect(semSorteio(daManutencao)).not.toMatch(/28\.?735|287,35|R\$|valorCentavos/);
      expect(daManutencao.filter((x) => x.acao === 'fez_manutencao')[0].detalhe).toEqual({ manutencao: 'Caixa de gordura: Limpeza', dia: '2026-08-01', quemFez: 'Desentupidora Modelo', comValor: true, comFoto: false, nota: null });
    });
  });

  describe('o óleo usado: quando encher', () => {
    it('a data sai de quanto cabe, de quanto tem e de quanto entra; a coleta zera; dizer de novo quanto tem recomeça a conta', async () => {
      const { marina, rafael } = await m.rede();
      const id = await m.novoServico(marina, { chave: 'oleo', empresa: true, empresaNome: 'Coleta Modelo' });
      const naLista = async () => linha(await marina.agenda(), 'Óleo usado');
      expect(await naLista()).toMatchObject({ situacao: 'sem', cada: 'Quando encher', origem: 'Falta quanto entra por dia', proxima: null });
      const passo = async (corpo: any) => marina.mudar(id, { versao: await m.versaoDoServico(marina, id), ...corpo });
      const falta = async () => (await marina.servico(id)).topo.texto;
      expect(await falta()).toBe('Falta dizer quanto cabe no recipiente.');
      await passo({ cabe: 50 });
      expect(await falta()).toBe('Falta dizer quanto tem guardado hoje.');
      await passo({ tem: 20 });
      expect(await falta()).toMatch(/^Falta dizer quanto entra por dia\./);
      await passo({ porDia: 3 });
      expect(await naLista()).toMatchObject({ situacao: 'dia', proxima: 'Sexta, 29/01', ultima: 'Quando deve encher', origem: 'Pelo que a loja informou', detalhe: 'Faltam 10 dias. Empresa' });
      expect((await marina.servico(id)).quantoTem).toEqual({
        linhas: [
          { rotulo: 'Guardado', valor: '20 de 50 litros', falta: false, nota: 'Visto em terça, 19/01' },
          { rotulo: 'Entra por dia', valor: '3 litros', falta: false, nota: 'Informado pela loja' },
          { rotulo: 'Deve encher', valor: 'Sexta, 29/01', falta: false, nota: 'Faltam 10 dias' },
        ],
        dica: 'Óleo nunca vai para o ralo. Guarde o recibo da coleta.',
      });

      // Três dias depois, a data é a mesma: a conta parte do dia em que se viu.
      m.agora('2027-01-22 09:00');
      expect(await naLista()).toMatchObject({ situacao: 'hora', proxima: 'Sexta, 29/01', detalhe: 'Faltam 7 dias. Empresa' });
      // Continua com 20 litros: vendeu menos fritura. Dizer isso empurra a data.
      expect(await passo({ tem: 20 })).toMatchObject({ repetido: false, texto: 'Guardado.' });
      expect(await naLista()).toMatchObject({ proxima: 'Segunda, 01/02' });
      expect(await recusa(passo({ tem: 51 }))).toMatchObject({ status: 400, code: 'TEM_MAIS_DO_QUE_CABE' });
      expect(await recusa(passo({ cabe: 19.99 }))).toMatchObject({ status: 400, code: 'TEM_MAIS_DO_QUE_CABE' });

      // A coleta esvazia: 50 ÷ 3 = 16 dias inteiros.
      expect((await rafael.servico(id)).feito.frases['2027-01-22']).toBe('A próxima fica para domingo, 07/02.');
      const { id: coleta } = await m.anotar(rafael, 'feito', id, { dia: '2027-01-22' });
      expect(await naLista()).toMatchObject({ proxima: 'Domingo, 07/02' });
      expect((await rafael.servico(id)).quantoTem.linhas[0]).toMatchObject({ valor: '0 de 50 litros', nota: 'Esvaziado em sexta, 22/01' });
      await m.anotar(rafael, 'desfazer', id, { registroId: coleta, motivo: 'Não vieram' });
      expect(await naLista()).toMatchObject({ proxima: 'Segunda, 01/02' });
      // Quem é da equipe anota a coleta; quanto tem, quem diz é quem muda a agenda.
      expect(await recusa(rafael.mudar(id, { versao: await m.versaoDoServico(rafael, id), tem: 1 }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    });

    it('sem o número informado, conta pela venda de fritura que a cozinha já mede; sem a venda, fica sem data', async () => {
      const { t, centro, marina, rafael } = await m.rede();
      const id = await m.novoServico(marina, { chave: 'oleo', empresa: true, cabe: 50, tem: 10 });
      expect((await marina.opcoes()).porDiaPelaVenda).toBeNull();
      const produto = await m.id(`insert into produto (tenant_id, unidade_id, nome) values ($1, null, 'Batata frita') returning id`, [t]);
      const oleo = await m.id(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, null, 'Óleo de soja', 'L') returning id`, [t]);
      const vender = async (dia: string, quantidade: number, status = 'fechada') => {
        const comanda = await m.id(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, $3, 50, $4) returning id`, [t, centro, status, `${dia}T20:00:00-03:00`]);
        await m.q(`insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1, $2, $3, 'X', $4, 10)`, [t, comanda, produto, quantidade]);
      };
      await m.equipar(marina.naCozinha, 'Geladeira', 'frio');
      await m.ligar(marina.naCozinha);
      await m.mudar(marina.naCozinha, { oleoProdutos: [produto], oleoInsumoId: oleo });
      // A primeira troca começa a conta das porções; a segunda diz quantos litros saíram com 100 delas.
      m.agora('2027-01-02 09:00');
      await rafael.naCozinha.oleo({ tipo: 'trocou' });
      await vender('2027-01-04', 100);
      m.agora('2027-01-05 09:00');
      await rafael.naCozinha.oleo({ tipo: 'trocou', quantidade: 5, unidade: 'L' });
      // 180 porções a mais: com as 100, são 280 em 14 dias, a 0,05 litro cada = 1 litro por dia. A cancelada não conta.
      await vender('2027-01-10', 180);
      await vender('2027-01-11', 900, 'cancelada');
      m.agora('2027-01-18 12:00');
      expect((await marina.opcoes()).porDiaPelaVenda).toBe('1 litro');
      const gaveta = await marina.servico(id);
      expect(gaveta.quantoTem.linhas[1]).toEqual({ rotulo: 'Entra por dia', valor: '1 litro', falta: false, nota: 'Pela venda de fritura dos últimos 14 dias' });
      // Tinha 10 em 19/01 (o cadastro) e cabem 50: 40 dias.
      expect(gaveta.topo.titulo).toBe('Próxima: domingo, 28/02');
      expect(linha(await marina.agenda(), 'Óleo usado')).toMatchObject({ origem: 'Pela venda de fritura' });
      // O que a pessoa informa vale mais que a estimativa.
      await marina.mudar(id, { versao: gaveta.versao, porDia: 4 });
      expect(linha(await marina.agenda(), 'Óleo usado')).toMatchObject({ origem: 'Pelo que a loja informou', proxima: 'Sexta, 29/01' });
    });
  });

  describe('quem pode o quê', () => {
    it('a outra loja e a outra empresa não veem nem mudam; a equipe anota e não muda; sem a permissão, nada', async () => {
      const { t, centro, norte, ana, marina, rafael, paulo, pessoa } = await m.rede();
      const outra = await m.rede();
      const id = await m.novoServico(marina, { ...GORDURA, ultimaEm: '2026-10-24' });
      await m.anotar(rafael, 'feito', id, { dia: '2027-01-10' });
      const { versao, antes } = await marina.servico(id);
      const [servicoDeAntes] = await m.q(`select * from manutencao_servico where id = $1`, [id]);
      const naoAchei = { status: 404, code: 'SERVICO_NAO_ENCONTRADO', message: 'Manutenção não encontrada.' };
      for (const [quem, p, olhando] of [
        ['o gerente da outra loja', paulo, undefined],
        ['o gerente da outra loja, dizendo que olha esta', paulo, centro],
        ['a presidente olhando a outra loja', ana, norte],
        ['a gerente de outra empresa', outra.marina, undefined],
        ['a presidente de outra empresa', outra.ana, undefined],
      ] as const) {
        expect((await p.agenda(olhando)).servicos).toEqual([]);
        for (const pedido of [
          () => p.servico(id, olhando),
          () => p.mudar(id, { versao, folga: 5 }, olhando),
          () => p.feito(id, { versao, dia: '2027-01-19' }, olhando),
          () => p.falha(id, { versao, dia: '2027-01-19' }, olhando),
          () => p.desfazer(id, { versao, registroId: antes[0].id, motivo: 'Não é daqui' }, olhando),
        ])
          expect({ quem, ...(await recusa(pedido())) }).toMatchObject({ quem, ...naoAchei });
      }
      expect(await recusa(paulo.incluir({ ...GORDURA, lojaId: centro }))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
      expect(await recusa(paulo.opcoes({ lojaId: centro }))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
      // A anotação de um serviço não se desfaz pelo endereço de outro.
      const outroServico = await m.novoServico(marina, { chave: 'termometro', empresa: true });
      expect(await recusa(m.anotar(marina, 'desfazer', outroServico, { registroId: antes[0].id, motivo: 'Trocado' }))).toMatchObject({ status: 404, code: 'REGISTRO_NAO_ENCONTRADO' });

      const sofia = await pessoa('Sofia Dias', 'supervisao', centro);
      for (const p of [rafael, sofia]) {
        expect(await p.servico(id)).toMatchObject({ edicao: null, pode: { mudar: false, voltar: false } });
        expect(await p.agenda()).toMatchObject({ podeMudar: false });
        for (const pedido of [() => p.incluir({ ...GORDURA }), () => p.mudar(id, { versao, folga: 5 }), () => p.opcoes(), () => p.ajustes(), () => p.mudarAjustes({ versao: '0', lembrar: true })])
          expect(await recusa(pedido())).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
      }
      expect(await m.q(`select * from manutencao_servico where id = $1`, [id])).toEqual([servicoDeAntes]);
      expect((await m.quantas(t)).manutencao_registro).toBe(1);
      // A presidente, com todas as lojas à vista, vê de qual é cada uma.
      await m.novoServico(paulo, { ...GORDURA });
      expect((await ana.agenda()).servicos.map((s: any) => [s.nome, s.loja])).toEqual([
        ['Caixa de gordura', 'Loja Centro'],
        ['Caixa de gordura', 'Loja Norte'],
        ['Termômetro espeto', 'Loja Centro'],
      ]);
      await m.novoServico(paulo, { chave: 'duto', empresa: true, origem: 'loja', prazoN: 30, prazoUnidade: 'dia', ultimaEm: '2026-12-10' });
      const deTodas = await ana.agenda();
      expect(deTodas.faixa.texto).toBe('Coifa e duto (Loja Norte), há 10 dias.');
      expect(deTodas.pede.map((x: any) => [x.titulo, x.loja])).toEqual([
        ['Coifa e duto: limpeza do duto, com laudo', 'Loja Norte'],
        ['Caixa de gordura: limpeza', 'Loja Norte'],
        ['Termômetro espeto: calibração, com certificado', 'Loja Centro'],
      ]);
      // Quem vê uma loja só não lê o nome dela em cada linha.
      const doPaulo = await paulo.agenda();
      expect(doPaulo.faixa.texto).toBe('Coifa e duto, há 10 dias.');
      expect(doPaulo.pede.map((x: any) => x.loja)).toEqual([null, null]);
    });

    it('a porta lê campo a campo, também na consulta e no endereço', async () => {
      const { marina, ana, centro } = await m.rede();
      const id = await m.novoServico(marina, { ...GORDURA });
      const versao = await m.versaoDoServico(marina, id);
      const recusados: [string, () => Promise<unknown>][] = [
        ['agenda com consulta', () => marina.pedir('agenda', { query: { loja: centro } })],
        ['turno com consulta', () => marina.pedir('turno', { query: { todas: '1' } })],
        ['gaveta com consulta', () => marina.pedir('servico', { params: { id }, query: { valor: '1' } })],
        ['opções com outro campo', () => marina.opcoes({ loja: centro })],
        ['endereço torto', () => marina.servico('1')],
        ['mudar sem a versão', () => marina.mudar(id, { folga: 5 })],
        ['mudar a loja', () => marina.mudar(id, { versao, lojaId: centro })],
        ['mudar a chave', () => marina.mudar(id, { versao, chave: 'duto' })],
        ['mudar o aparelho', () => marina.mudar(id, { versao, aparelhoId: randomUUID() })],
        ['folga nula', () => marina.mudar(id, { versao, folga: null })],
        ['nome nulo', () => marina.mudar(id, { versao, nome: null })],
        ['texto da origem escrito pela tela', () => marina.mudar(id, { versao, origem: 'loja', prazoN: 30, prazoUnidade: 'dia', origemTexto: 'Lei tal' })],
        ['feito sem o id', () => marina.pedir('feito', { params: { id }, body: { versao, dia: '2027-01-19' } })],
        ['feito com quem anotou', () => marina.feito(id, { versao, dia: '2027-01-19', por: 'Outra' })],
        ['ajuste sem a versão', () => ana.mudarAjustes({ lojaId: centro, lembrar: true })],
        ['ajuste com sim no lugar de verdadeiro', () => ana.mudarAjustes({ lojaId: centro, versao: '0', lembrar: 'sim' })],
        ['ajuste com outra folga', () => ana.mudarAjustes({ lojaId: centro, versao: '0', folgaEquipe: 2 })],
        ['ajuste com tarefa repetida', () => ana.mudarAjustes({ lojaId: centro, versao: '0', tarefas: ['Lavar', 'Lavar'] })],
        ['busca comprida', () => ana.procurar({ lojaId: centro, busca: 'a'.repeat(61) })],
      ];
      for (const [caso, pedido] of recusados) {
        const { status, code } = await recusa(pedido());
        expect([caso, status, code]).toEqual([caso, 400, 'CORPO_INVALIDO']);
      }
    });
  });

  describe('os ajustes, o lembrete e o que é de todo dia', () => {
    /** Uma tarefa de todo dia: nasce de novo em cada dia, com o mesmo nome. */
    async function tarefa(t: string, loja: string, titulo: string, dias: [string, string | null][], por: string | null = null) {
      for (const [data, feitaAs] of dias) {
        const def = await m.id(`insert into tarefa_def (tenant_id, unidade_id, titulo) values ($1, $2, $3) returning id`, [t, loja, titulo]);
        await m.q(`insert into tarefa_instancia (tenant_id, unidade_id, tarefa_def_id, data, estado, concluido_em, concluido_por_id) values ($1, $2, $3, $4, $5, $6, $7)`, [
          t,
          loja,
          def,
          data,
          feitaAs ? 'feita' : 'pendente',
          feitaAs ? `${data}T${feitaAs}:00-03:00` : null,
          feitaAs ? por : null,
        ]);
      }
    }

    it('nascem desligados, são só do presidente, valem por loja, e sem nada cadastrado não há do que lembrar', async () => {
      const { t, centro, norte, ana, marina, paulo } = await m.rede();
      const deFabrica = { versao: '0', lembrar: false, folgaEquipe: 3, prazoCurto: 'propor', gerenteVeValor: false, tarefas: [] };
      expect(await ana.ajustes({ lojaId: centro })).toEqual({
        loja: { id: centro, nome: 'Loja Centro' },
        lojas: [
          { id: centro, nome: 'Loja Centro' },
          { id: norte, nome: 'Loja Norte' },
        ],
        ajustes: deFabrica,
        mudado: null,
        opcoes: {
          folgas: [
            { dias: 1, nome: '1 dia antes' },
            { dias: 3, nome: '3 dias antes' },
            { dias: 7, nome: '7 dias antes' },
          ],
          prazoCurto: [
            { id: 'propor', nome: 'Propor um prazo menor' },
            { id: 'avisar', nome: 'Só avisar' },
          ],
          tarefasAte: 12,
        },
        temDoQueLembrar: false,
      });
      for (const pedido of [() => marina.ajustes(), () => marina.procurar(), () => marina.mudarAjustes({ versao: '0', lembrar: true })]) expect(await recusa(pedido())).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
      expect(await recusa(ana.mudarAjustes({ lojaId: centro, versao: '0', lembrar: true }))).toMatchObject({ status: 409, code: 'SEM_APARELHO' });
      expect(await recusa(ana.mudarAjustes({ lojaId: centro, versao: '0' }))).toMatchObject({ status: 400, code: 'NADA_MUDOU' });
      expect(await recusa(ana.mudarAjustes({ versao: '0', folgaEquipe: 7 }))).toMatchObject({ status: 400, code: 'ESCOLHA_A_LOJA' });
      expect((await m.quantas(t)).manutencao_config).toBe(0);

      const freezer = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
      await m.novoServico(marina, { chave: 'degelo', aparelhoId: freezer, origem: 'manual', prazoN: 1, prazoUnidade: 'mes', ultimaEm: '2026-12-25' });
      expect((await marina.agenda()).servicos[0]).toMatchObject({ situacao: 'dia', proxima: 'Segunda, 25/01' });
      const salvo = await ana.mudarAjustes({ lojaId: centro, versao: '0', lembrar: true, folgaEquipe: 7 });
      expect(salvo).toMatchObject({ ajustes: { ...deFabrica, versao: expect.not.stringMatching(/^0$/), lembrar: true, folgaEquipe: 7 }, mudado: { por: 'Ana Prado' }, temDoQueLembrar: true });
      // Com sete dias de folga, a mesma data já é hora.
      expect((await marina.agenda()).servicos[0]).toMatchObject({ situacao: 'hora', proxima: 'Segunda, 25/01' });
      expect((await marina.servico((await marina.agenda()).servicos[0].id)).prazo.aviso).toBe('7 dias antes: a equipe faz.');
      expect((await ana.ajustes({ lojaId: norte })).ajustes).toEqual(deFabrica);
      expect(await recusa(ana.mudarAjustes({ lojaId: centro, versao: '0', lembrar: false }))).toMatchObject({ status: 409, code: 'AJUSTES_MUDARAM' });
      // Só o que veio muda.
      await m.mudarOsAjustes(ana, { lojaId: centro, prazoCurto: 'avisar' });
      expect((await ana.ajustes({ lojaId: centro })).ajustes).toMatchObject({ lembrar: true, folgaEquipe: 7, prazoCurto: 'avisar' });
      expect((await m.quantas(t)).manutencao_config).toBe(1);
      expect(m.trilha.filter((x) => x.acao === 'mudou_ajustes_da_manutencao').map((x) => [x.unidadeId, x.detalhe])).toEqual([
        [centro, { lembrar: { antes: false, depois: true }, folgaEquipe: { antes: 3, depois: 7 } }],
        [centro, { prazoCurto: { antes: 'propor', depois: 'avisar' } }],
      ]);
      expect((await paulo.agenda()).servicos).toEqual([]);
    });

    it('duas gravações ao mesmo tempo na loja que nunca mexeu: vale uma', async () => {
      const { t, centro, ana } = await m.rede();
      const deu = await Promise.allSettled([1, 7].map((folgaEquipe) => ana.mudarAjustes({ lojaId: centro, versao: '0', folgaEquipe })));
      expect(deu.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((deu.find((d) => d.status === 'rejected') as PromiseRejectedResult).reason.getResponse()).toMatchObject({ code: 'AJUSTES_MUDARAM' });
      expect((await m.quantas(t)).manutencao_config).toBe(1);
    });

    it('em Tarefas aparece só o que chegou a hora ou passou, e só na loja que ligou o lembrete', async () => {
      const { centro, ana, marina, rafael, paulo } = await m.rede();
      for (const p of [marina, paulo]) {
        await m.novoServico(p, { ...GORDURA, ultimaEm: '2026-10-24' });
        await m.novoServico(p, { chave: 'termometro', empresa: true, origem: 'loja', prazoN: 12, prazoUnidade: 'mes', ultimaEm: '2026-12-01' });
        await m.novoServico(p, { chave: 'ar_filtro', origem: 'loja', prazoN: 15, prazoUnidade: 'dia', ultimaEm: '2027-01-02' });
        await m.novoServico(p, { chave: 'ar_limpeza', empresa: true });
      }
      expect(await rafael.turno()).toEqual({ itens: [] });
      await m.mudarOsAjustes(ana, { lojaId: centro, lembrar: true });
      expect((await rafael.turno()).itens.map((i: any) => [i.nome, i.que, i.situacao, i.proxima])).toEqual([
        ['Ar-condicionado', 'Lavar os filtros', 'atrasada', 'Domingo, 17/01'],
        ['Caixa de gordura', 'Limpeza', 'hora', 'Sexta, 22/01'],
      ]);
      expect(await paulo.turno()).toEqual({ itens: [] });
      expect((await ana.turno()).itens.map((i: any) => i.loja)).toEqual(['Loja Centro', 'Loja Centro']);
    });

    it('a tarefa de todo dia se escolhe pelo nome, e a agenda diz a última vez que alguém marcou como feita', async () => {
      const { t, centro, norte, ana, marina, rafael } = await m.rede();
      const quem = rafael.u.colaboradorId!;
      await tarefa(t, centro, 'Lavar os filtros da coifa', [['2027-01-16', '22:10'], ['2027-01-17', '23:40'], ['2027-01-18', '23:55'], ['2027-01-19', null]], quem);
      await tarefa(t, centro, 'Óleo da máquina 100% limpo', [['2027-01-10', '21:00'], ['2027-01-19', null]], quem);
      await tarefa(t, centro, 'Lixeira', [['2027-01-18', null]]);
      await tarefa(t, centro, 'Antiga', [['2026-11-01', '20:00']]);
      await tarefa(t, norte, 'Só da outra loja', [['2027-01-18', '20:00']]);
      const nomes = async (busca?: string) => (await ana.procurar({ lojaId: centro, ...(busca === undefined ? {} : { busca }) })).itens.map((i: any) => i.nome);
      expect(await ana.procurar({ lojaId: centro })).toEqual({
        itens: [
          { nome: 'Lavar os filtros da coifa', nota: 'Apareceu em 4 dias, dos últimos 60' },
          { nome: 'Óleo da máquina 100% limpo', nota: 'Apareceu em 2 dias, dos últimos 60' },
          { nome: 'Lixeira', nota: 'Apareceu em 1 dia, dos últimos 60' },
        ],
        temMais: false,
      });
      expect(await nomes('oleo da MAQ')).toEqual(['Óleo da máquina 100% limpo']);
      // O que a pessoa digita é texto: % e _ não viram curinga.
      expect(await nomes('0%')).toEqual(['Óleo da máquina 100% limpo']);
      expect(await nomes('%x')).toEqual([]);
      expect(await nomes('_')).toEqual([]);
      expect(await recusa(ana.mudarAjustes({ lojaId: centro, versao: '0', tarefas: ['Só da outra loja'] }))).toMatchObject({ status: 400, code: 'TAREFA_INVALIDA', message: expect.stringContaining('"Só da outra loja"') });
      expect((await marina.agenda()).todoDia).toEqual([]);

      await ana.mudarAjustes({ lojaId: centro, versao: '0', tarefas: ['Lavar os filtros da coifa', 'Óleo da máquina 100% limpo', 'Lixeira'] });
      const todoDia = async (p: PessoaDaManutencao) => (await p.agenda()).todoDia.map((x: any) => [x.nome, x.loja, x.nomeDaSituacao, x.texto]);
      expect(await todoDia(rafael)).toEqual([
        ['Lavar os filtros da coifa', null, 'Feito', 'Ontem, às 23:55, por Rafael S.'],
        ['Óleo da máquina 100% limpo', null, 'Não foi feito', 'A última vez foi domingo, 10/01, às 21:00, por Rafael S.'],
        ['Lixeira', null, 'Não foi feito', 'Ninguém marcou como feita nos últimos 60 dias.'],
      ]);
      expect((await todoDia(ana)).map((x: any) => x[1])).toEqual(['Loja Centro', 'Loja Centro', 'Loja Centro']);
      // A tarefa que sumiu de Tarefas não trava quem salva outra coisa.
      await m.q(`delete from tarefa_instancia where tenant_id = $1`, [t]);
      await m.mudarOsAjustes(ana, { lojaId: centro, folgaEquipe: 1, tarefas: ['Lavar os filtros da coifa'] });
      expect((await ana.ajustes({ lojaId: centro })).ajustes).toMatchObject({ folgaEquipe: 1, tarefas: ['Lavar os filtros da coifa'] });
    });
  });

  describe('a loja sem internet: o que foi anotado lá entra na nuvem depois', () => {
    /** Uma loja com o servidor dela, e o envio como ele é: a linha inteira, em JSON, pelo `push` da nuvem. */
    async function comOServidorDaLoja() {
      const { t, centro, marina, rafael } = await m.rede();
      const servidor = randomUUID();
      await m.q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor', $3)`, [servidor, t, `tok-${servidor}`]);
      const lidas = async (tabela: string, ids: string[]): Promise<any[]> =>
        JSON.parse(JSON.stringify(await m.q(`select * from ${tabela} where id = any($1::uuid[]) order by updated_at, id`, [ids])));
      return {
        t, centro, marina, rafael, lidas,
        /** O que a nuvem ainda não recebeu: sai daqui sem contar como exclusão. */
        aindaNaoChegou: (tabela: string, ids: string[]) =>
          m.q(`begin; select set_config('regem.sync', 'on', true); delete from ${tabela} where id in (${ids.map((id) => `'${id}'`).join(', ')}); commit;`),
        subir: async (tabela: string, linhas: any[]) =>
          (await new SyncService(m.db as any).push({ tenantId: t, unidadeId: centro, equipamentoId: servidor, token: `tok-${servidor}` } as any, [{ tabela, linhas }] as any)).resultado,
      };
    }

    it('o "já foi feito" e o "parou" sobem com a hora da loja, e mandar de novo não os repete', async () => {
      const e = await comOServidorDaLoja();
      m.noServidorDa(e.centro);
      const freezer = await m.novoAparelho(e.marina, { nome: 'Freezer', tipo: 'gelo' });
      const gordura = await m.novoServico(e.marina, { ...GORDURA, ultimaEm: '2026-10-24' });
      const feito = { id: randomUUID(), versao: await m.versaoDoServico(e.rafael, gordura), dia: '2027-01-18', valorCentavos: 28_000 };
      await e.rafael.feito(gordura, feito);
      // Dois toques na loja sem internet: um só.
      expect(await e.rafael.feito(gordura, feito)).toMatchObject({ repetido: true });
      const { id: parou } = await e.rafael.parada(freezer, { versao: await m.versaoDoAparelho(e.rafael, freezer), tipo: 'parou', dia: '2027-01-19' });
      const lote: [string, any[]][] = [];
      for (const [tabela, ids] of [['aparelho', [freezer]], ['manutencao_servico', [gordura]], ['manutencao_registro', [feito.id]], ['aparelho_parada', [parou]]] as const) {
        lote.push([tabela, await e.lidas(tabela, [...ids])]);
        await e.aindaNaoChegou(tabela, [...ids]);
      }

      // Na nuvem, às 15:00: a internet da loja ainda não voltou.
      m.noServidorDa(null);
      m.agora('2027-01-19 15:00');
      expect(await e.marina.agenda()).toMatchObject({ primeiraVez: true });
      for (const [tabela, linhas] of lote) expect(await e.subir(tabela, linhas)).toMatchObject({ [tabela]: { aplicadas: 1, ignoradas: 0 } });
      for (const [tabela, linhas] of lote) expect(await e.lidas(tabela, linhas.map((l) => l.id))).toEqual(linhas);
      const vista = async () => ({ agenda: await e.marina.agenda(), servico: await e.marina.servico(gordura), aparelho: await e.marina.aparelho(freezer) });
      const depois = await vista();
      expect(depois.agenda.servicos).toMatchObject([{ nome: 'Caixa de gordura', proxima: 'Domingo, 18/04', ultima: 'Última: 18/01/2027' }]);
      expect(depois.servico.antes).toMatchObject([{ id: feito.id, texto: 'Desentupidora Modelo. Anotado por Rafael S., às 10:40.' }]);
      expect(depois.aparelho.paradas).toMatchObject([{ id: parou, titulo: 'Parou', texto: 'Anotado por Rafael S., às 10:40.' }]);

      for (const [tabela, linhas] of lote) await e.subir(tabela, linhas);
      expect(await m.quantas(e.t)).toMatchObject({ manutencao_registro: 1, aparelho_parada: 1, manutencao_servico: 1 });
      expect(await vista()).toEqual(depois);
    });

    it('anotado nos dois lados no mesmo dia: as duas ficam no histórico, e a data é uma só', async () => {
      const e = await comOServidorDaLoja();
      const gordura = await m.novoServico(e.marina, { ...GORDURA, ultimaEm: '2026-10-24' });
      const { id: daLoja } = await m.anotar(e.rafael, 'feito', gordura, { dia: '2027-01-19' });
      const linhas = await e.lidas('manutencao_registro', [daLoja]);
      await e.aindaNaoChegou('manutencao_registro', [daLoja]);
      m.agora('2027-01-19 14:00');
      const { id: daNuvem } = await m.anotar(e.marina, 'feito', gordura, { dia: '2027-01-19' });
      await e.subir('manutencao_registro', linhas);
      const gaveta = await e.marina.servico(gordura);
      expect(gaveta.topo.titulo).toBe('Próxima: segunda, 19/04');
      expect(gaveta.antes.map((a: any) => a.id)).toEqual([daNuvem, daLoja]);
      // Desfazer uma deixa a outra valendo.
      await m.anotar(e.marina, 'desfazer', gordura, { registroId: daNuvem, motivo: 'Em dobro' });
      expect((await e.marina.servico(gordura)).topo.titulo).toBe('Próxima: segunda, 19/04');
    });

    it('os dois lados mudaram o mesmo prazo: fica a última gravação', async () => {
      const e = await comOServidorDaLoja();
      const gordura = await m.novoServico(e.marina, { ...GORDURA, ultimaEm: '2026-10-24' });
      const [daLoja] = await e.lidas('manutencao_servico', [gordura]);
      await e.marina.mudar(gordura, { versao: await m.versaoDoServico(e.marina, gordura), origem: 'loja', prazoN: 60, prazoUnidade: 'dia' });
      const cada = async () => (await e.marina.servico(gordura)).prazo.cada;
      // A da loja é de antes desta mudança: não passa por cima.
      await e.subir('manutencao_servico', [{ ...daLoja, prazo_n: 30 }]);
      expect(await cada()).toBe('A cada 60 dias');
      // Esta a loja gravou depois.
      const depois = new Date(Date.parse((await e.lidas('manutencao_servico', [gordura]))[0].updated_at) + 1000).toISOString();
      await e.subir('manutencao_servico', [{ ...daLoja, prazo_n: 45, origem: 'loja', origem_texto: 'A loja escolheu', origem_url: null, updated_at: depois }]);
      expect(await cada()).toBe('A cada 45 dias');
    });
  });
});
