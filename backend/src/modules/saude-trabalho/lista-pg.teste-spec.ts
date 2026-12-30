import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { servicoDaEquipe } from './acidente-pg.teste-spec';
import { recusou, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { doDesenho } from './equipe-do-desenho.teste-spec';
import type { ListaDaEquipe } from './saude-trabalho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LISTA E A GAVETA: o que cada um vê, o que pede a pessoa e o que a gaveta deixa fazer.

/** O acesso de suporte da DMS com as admissões liberadas pelo presidente: ele lê o que o gerente da loja lê. */
export const suporteDe = (gerente: AuthUser): AuthUser => ({ ...gerente, categoria: 'suporte', colaboradorId: randomUUID(), permissoes: { ...gerente.permissoes, admissoes: true } }) as AuthUser;

export function provaDaLista(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const servico = (db: any = banco.db) => servicoDaEquipe(banco, db);
  const nomes = (l: ListaDaEquipe): string[] => l.linhas.map((x) => x.nome);
  const pede = (l: ListaDaEquipe): string[] => l.pede.map((x) => `${x.titulo} | ${x.texto} [${x.fazer}]`);

  describe('a lista', () => {
    it('para o presidente, as duas lojas: a faixa, o que pede, as contagens e a ordem do desenho', async () => {
      const { presidente } = await banco.equipeDoDesenho();
      const l = await servico().lista(presidente, null, {});
      expect(l).toMatchObject({ hoje: '2027-02-23', presidente: true, podeGravar: true, contagem: { todos: 16, antes: 2, vence: 3, falta: 2, ok: 9 }, datas: { pessoas: 16, semNenhuma: 0 }, foraDaLista: [] });
      expect(l.lojas.map((x) => x.nome)).toEqual(['Loja Centro', 'Loja Norte']);
      expect(l.faixa).toEqual({ tom: 'crit', titulo: '2 pessoas precisam do exame antes', texto: 'Caíque volta em 25/02. Igor muda para chapeiro em 01/03.' });
      expect(pede(l)).toEqual([
        'Caíque volta na quinta, 25/02 | O exame é antes. Sem ele, não ponha na escala [ver]',
        'Igor muda para chapeiro na segunda, 01/03 | O exame é antes. Sem ele, não ponha na escala [ver]',
        'Exame de Dora e Nilo | Vencem na quarta, 10/03 [marcar]',
      ]);
      expect(nomes(l).slice(0, 7)).toEqual(['Caíque', 'Igor', 'Dora', 'Nilo', 'Rafael', 'Ana', 'Luana']);
      expect(l.linhas[2]).toMatchObject({
        nome: 'Dora', funcao: 'Auxiliar de limpeza', loja: 'Loja Centro', situacao: 'vence', selo: { tom: 'warn', texto: 'Vence logo' }, frase: 'Exame: faltam 15 dias',
        exame: { vale: '10/03/2027', data: true, ultimo: 'Último: 10/03/2026' }, treinos: 'Extintor', equipamento: 'Confirmou os 3',
      });
    });

    it('o que cada função pede: o prazo com a origem, as máquinas, o equipamento e as funções da loja', async () => {
      const { presidente } = await banco.equipeDoDesenho();
      await banco.novo('sst_grupo', { tenant_id: T, grupo: 'cozinha', meses: 12, origem: 'programa', maquinas: ['moedor'], equipamento: ['Luva de aço'] });
      const ler = async () => (await servico().lista(presidente, null, {})).cadaFuncao;
      const [cozinha, , , salao] = await ler();
      expect(cozinha).toEqual({
        grupo: 'cozinha', nome: 'Cozinha e chapa', selo: 'Exame todo ano', deOnde: 'Do programa de riscos', equipamento: ['Luva de aço'], maquinas: ['Moedor de carne'],
        funcoes: ['Auxiliar de cozinha', 'Chapeiro', 'Cozinheira', 'Cozinheiro', 'Gerente'],
      });
      expect(salao).toMatchObject({ selo: 'Exame a cada 2 anos', deOnde: 'O caminho mais seguro, sem o programa', maquinas: [] });
      await banco.novo('sst_ajuste', { tenant_id: T, exames: 'anual' });
      expect((await ler())[3]).toMatchObject({ selo: 'Exame todo ano', deOnde: 'Do ajuste da empresa, todo ano para todos' });
    });

    it('o gerente só vê a loja dele, sem o filtro de loja, e o exame de quem é do nível dele fica com o presidente', async () => {
      const { presidente, gerente, gente } = await banco.equipeDoDesenho();
      await q(`update sst_exame set desfeito_em = clock_timestamp(), desfeito_por_nome = 'x' where colaborador_id = $1`, [gente.marina]);
      await banco.exame(gente.marina, { dia: '2026-03-10' });
      const doGerente = await servico().lista(gerente, banco.centro.id, {});
      expect(doGerente).toMatchObject({ presidente: false, podeGravar: true, lojas: [], contagem: { todos: 8 } });
      expect(new Set(doGerente.linhas.map((x) => x.loja))).toEqual(new Set(['Loja Centro']));
      expect(doGerente.faixa).toMatchObject({ titulo: '3 exames vencem em 15 dias', texto: 'Dora, Marina e Nilo, na quarta, 10/03.' });
      expect(pede(doGerente)).toEqual(['Exame de Dora e Nilo | Vencem na quarta, 10/03 [marcar]']);
      expect(pede(await servico().lista(presidente, banco.centro.id, {}))).toEqual(['Exame de Dora, Marina e Nilo | Vencem na quarta, 10/03 [marcar]']);
      // Pedir a outra loja no filtro não abre nada: o recorte dele é o do acesso.
      expect(nomes(await servico().lista(gerente, banco.centro.id, { loja: banco.norte.id }))).toHaveLength(8);
    });

    it('o filtro muda as linhas e as contagens, nunca a faixa nem o que pede a pessoa', async () => {
      const { presidente } = await banco.equipeDoDesenho();
      const ler = (consulta: object) => servico().lista(presidente, null, consulta);
      const todas = await ler({});
      const doNorte = await ler({ loja: banco.norte.id.toUpperCase(), situacao: 'ok' });
      expect(doNorte.contagem).toEqual({ todos: 8, antes: 2, vence: 0, falta: 1, ok: 5 });
      expect(doNorte.linhas).toHaveLength(5);
      expect([doNorte.faixa, doNorte.pede]).toEqual([todas.faixa, todas.pede]);
      // Sem acento e em qualquer parte: o nome, a função ou a loja.
      expect(nomes(await ler({ busca: 'caique' }))).toEqual(['Caíque']);
      expect(nomes(await ler({ busca: ' GARÇOM ' }))).toEqual(['Fábio']);
      expect(nomes(await ler({ busca: 'loja norte' }))).toHaveLength(8);
      expect((await ler({ busca: 'ninguém' })).linhas).toEqual([]);
    });

    it('a consulta com um campo que a tela não manda, ou com um valor de fora, é recusada com o nome dele', async () => {
      const { presidente } = await banco.equipeDoDesenho();
      expect(await recusou(servico().lista(presidente, null, { situacao: 'ok', cid: 'M54' }))).toEqual([400, 'CORPO_INVALIDO', 'Campo que a tela não manda: "cid".']);
      expect(await recusou(servico().lista(presidente, null, { situacao: 'doente' }))).toEqual([400, 'CORPO_INVALIDO', 'situacao: uma destas: antes, vence, falta, ok.']);
      expect((await recusou(servico().lista(presidente, null, { loja: 'centro' })))[1]).toBe('CORPO_INVALIDO');
    });

    it('ninguém disse o grupo: a função aparece com o nome, só para quem pode dizer, e sem prazo inventado', async () => {
      const presidente = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const gerente = await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro);
      await banco.funcao(T, 'Barman, que ninguém tem');
      const id = await banco.pessoa(T, 'Ana', banco.centro, { funcao: 'Cozinheira' });
      await banco.exame(id, { dia: '2026-08-19' });
      const l = await servico().lista(presidente, null, {});
      expect(pede(l)).toEqual(['Falta dizer o grupo de 1 função | Cozinheira. É ele que diz o exame, os treinos e o equipamento [grupos]']);
      expect(l.linhas[0]).toMatchObject({ frase: 'Falta dizer o grupo da função e mais 1', exame: { vale: 'Falta o grupo da função', data: false }, equipamento: 'Nenhum' });
      expect((await servico().lista(gerente, banco.centro.id, {})).pede).toEqual([]);
    });

    it('a primeira vez, sem data nenhuma, e a empresa sem ninguém com vínculo de empregado', async () => {
      const presidente = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const vazia = await servico().lista(presidente, null, {});
      expect(vazia).toMatchObject({ faixa: null, pede: [], linhas: [], contagem: { todos: 0 }, datas: { pessoas: 0, semNenhuma: 0 } });
      await banco.pessoa(T, 'Ana', banco.centro);
      await banco.pessoa(T, 'Bia', banco.norte);
      const semDatas = await servico().lista(presidente, null, {});
      expect(semDatas).toMatchObject({ faixa: null, contagem: { todos: 2, falta: 2 }, datas: { pessoas: 2, semNenhuma: 2 } });
      expect(semDatas.linhas[0].exame).toEqual({ vale: 'Falta a data', data: false, ultimo: '' });
    });

    it('quem está bloqueado sem a saída e quem tem o acesso de presidente ficam fora com o porquê e o caminho; o segundo, só o presidente sabe', async () => {
      const presidente = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const gerente = await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro);
      await q(`update colaborador set status = 'bloqueado' where id = $1`, [await banco.pessoa(T, 'Bento', banco.centro)]);
      await banco.usuario(T, 'Sônia Sócia', 'presidente', banco.centro, 'clt');
      const bento = {
        motivo: 'bloqueado', quantos: 1, quem: 'Bento', texto: '1 pessoa está com o acesso bloqueado e sem a saída registrada: as datas dela não aparecem aqui.',
        onde: { texto: 'Pessoas › Gerenciamento de ponto › Registrar desligamento', rota: '/pessoas' },
      };
      expect((await servico().lista(presidente, null, {})).foraDaLista).toEqual([
        bento,
        {
          motivo: 'presidente', quantos: 1, quem: 'Sônia Sócia', texto: '1 pessoa fica fora por ter o acesso de presidente. Se ela é empregada, mude a função dela.',
          onde: { texto: 'Cadastros › Colaboradores', rota: '/cadastros' },
        },
      ]);
      expect((await servico().lista(gerente, banco.centro.id, {})).foraDaLista).toEqual([bento]);
    });

    it('o exame de saída que falta pede quem pode anotar; com os prazos ligados, só quem tem a tela deles', async () => {
      const presidente = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const gerente = await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro);
      const id = await banco.pessoa(T, 'Otávio', banco.centro);
      await banco.saiu(id, '2027-02-19');
      const doGerente = async () => pede(await servico().lista(gerente, banco.centro.id, {}));
      const frase = 'Exame de saída de Otávio | Até segunda, 01/03 [saida]';
      expect(await doGerente()).toEqual([frase]);
      try {
        process.env.PRAZOS_DAS_PESSOAS = '1';
        expect(await doGerente()).toEqual([frase]);
        await banco.novo('prazo_pessoa_ajuste', { tenant_id: T, gerencia_ve: false });
        expect(await doGerente()).toEqual([]);
        expect(pede(await servico().lista(presidente, null, {}))).toEqual([frase]);
      } finally {
        delete process.env.PRAZOS_DAS_PESSOAS;
      }
      // Outro gerente que saiu é com o presidente.
      const marina = await banco.pessoa(T, 'Marina', banco.centro, { funcao: 'Gerente', nivel: 'gerente' });
      await banco.saiu(marina, '2027-02-20');
      expect(await doGerente()).toEqual([frase]);
      expect(pede(await servico().lista(presidente, null, {}))).toHaveLength(2);
    });

    it('com o pedido na clínica, o exame de rotina para de pedir até o dia passar', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const marcar = (id: string, dia: string, numero: number) =>
        banco.novo('sst_marcacao', {
          tenant_id: T, numero, unidade_id: banco.centro.id, colaborador_id: id, exame: 'rotina', para_o_dia: dia, clinica: 'Clínica Exemplo', por_onde: 'whatsapp', pedido: randomUUID(),
          mandado_por_nome: 'Paula', mandado_em: '2027-02-22T15:00:00Z',
        });
      await marcar(gente.nilo, '2027-03-02', 1);
      const exames = async () => pede(await servico().lista(presidente, null, {})).filter((x) => x.startsWith('Exame'));
      expect(await exames()).toEqual(['Exame de Dora | Vence na quarta, 10/03 [marcar]']);
      await marcar(gente.dora, '2027-02-22', 2);
      expect(await exames()).toEqual(['Exame de Dora | Vence na quarta, 10/03 [marcar]']);
    });
  });

  describe('a gaveta', () => {
    it('de outra loja, de outra empresa, fora da equipe ou inexistente: a mesma resposta, sem nome nenhum', async () => {
      const { gente, gerente, presidente } = await banco.equipeDoDesenho();
      const daVizinha = await banco.pessoa(T2, 'Vera da vizinha', null);
      const excluida = await banco.pessoa(T, 'Sem saída registrada', banco.centro);
      await q(`update colaborador set deleted_at = now() where id = $1`, [excluida]);
      const nada = [404, 'PESSOA_NAO_ENCONTRADA', 'Esta pessoa não está na equipe de hoje.'];
      for (const id of [gente.caique, daVizinha, excluida, randomUUID(), 'x', '']) expect(await recusou(servico().gaveta(gerente, banco.centro.id, id))).toEqual(nada);
      expect(await recusou(servico().gaveta(presidente, null, daVizinha))).toEqual(nada);
      // O presidente abre quem escolheu, esteja qual loja estiver na tela.
      expect((await servico().gaveta(presidente, banco.centro.id, gente.caique)).nome).toBe('Caíque');
    });

    it('quem pode anota: o gerente em quem está abaixo dele; de quem é do mesmo nível e no suporte, só a leitura, com o porquê', async () => {
      const { gente, gerente, presidente } = await banco.equipeDoDesenho();
      const abrir = (u: AuthUser, id: string) => servico().gaveta(u, banco.centro.id, id);
      const nilo = await abrir(gerente, gente.nilo);
      expect([nilo.soLe, nilo.pe.map((b) => b.rotulo)]).toEqual([null, ['Marcar o exame', 'Anotar o exame', 'Entregar equipamento', 'Vai mudar de função']]);
      const marina = await abrir(gerente, gente.marina);
      expect([marina.soLe, marina.pe, marina.dialogos]).toEqual(['Os dados de quem é do seu nível, quem anota é o presidente.', [], null]);
      expect((await abrir(presidente, gente.marina)).soLe).toBeNull();
      const suporte = await abrir(suporteDe(gerente), gente.nilo);
      expect([suporte.soLe, suporte.pe, suporte.dialogos]).toEqual(['Você vê, e quem anota é o presidente ou o gerente da loja.', [], null]);
    });

    it('do dossiê da admissão, o gerente recebe a data e se pode trabalhar; o arquivo, o CPF e o resto não saem do banco', async () => {
      const { gente, gerenteDoNorte } = await banco.equipeDoDesenho();
      await q(`insert into colaborador_dados_pessoais (tenant_id, colaborador_id, cpf, nome_civil, end_logradouro) values ($1, $2, '11122233344', 'Luana de Tal', 'Rua Inventada')`, [T, gente.luana]);
      await q(
        `insert into admissao_documento (tenant_id, admissao_id, tipo, mime, bytes, sha256, conteudo_cifrado, enviado_por)
           select tenant_id, id, 'aso', 'application/pdf', 10, repeat('a', 64), 'v1:papel-do-medico', 'loja' from admissao where colaborador_id = $1`,
        [gente.luana],
      );
      const g = await servico().gaveta(gerenteDoNorte, banco.norte.id, gente.luana);
      expect(g.exame.anotados.map((x) => [x.titulo, x.texto, x.botoes])).toEqual([['Exame de entrada', 'Quinta, 21/01. O papel diz que pode trabalhar na função. Veio da Contratação.', []]]);
      const tudo = JSON.stringify([g, await servico().lista(gerenteDoNorte, banco.norte.id, {})]);
      expect(tudo).not.toMatch(/11122233344|de Tal|Inventada|papel-do-medico|cpf|admissao|apto/i);
    });

    it('a peça do uniforme da loja da pessoa também se entrega por ali, sem pedir o CA', async () => {
      const { gente, presidente } = await banco.equipeDoDesenho();
      await banco.novo('contratacao_ajuste', {
        tenant_id: T, unidade_id: banco.centro.id, uniforme: JSON.stringify({ pecas: [{ nome: 'Camisa da loja', quantidade: 2, valorCentavos: 4500 }], prazoMeses: 6, descartaveis: null, roupaPropria: null }),
      });
      const pecas = async (id: string) => (await servico().gaveta(presidente, null, id)).dialogos!.entrega.pecas;
      expect((await pecas(gente.bia)).find((x) => x.nome === 'Camisa da loja')).toEqual({ nome: 'Camisa da loja', protecao: false, trocar: null, ultima: null });
      expect((await pecas(gente.diego)).some((x) => x.nome === 'Camisa da loja')).toBe(false);
    });

    it('quem saiu há pouco abre só com o exame de saída; com os prazos ligados, a gaveta diz onde anotar', async () => {
      const gerente = await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro);
      const id = await banco.pessoa(T, 'Otávio', banco.centro);
      await banco.saiu(id, '2027-02-19');
      const abrir = () => servico().gaveta(gerente, banco.centro.id, id);
      expect(await abrir()).toMatchObject({ topo: { titulo: 'Exame de saída até segunda, 01/03' }, pe: [{ rotulo: 'Anotar o exame de saída' }], treinos: [], equipamento: [] });
      try {
        process.env.PRAZOS_DAS_PESSOAS = '1';
        expect(await abrir()).toMatchObject({ topo: { texto: 'Saiu na sexta, 19/02. Anote na rescisão, em Pessoas › Prazos e sindicato.' }, pe: [], dialogos: null });
      } finally {
        delete process.env.PRAZOS_DAS_PESSOAS;
      }
    });

    it('a do desenho, inteira, para quem tem a peça a trocar', async () => {
      const { gente, gerente } = await banco.equipeDoDesenho();
      const g = await servico().gaveta(gerente, banco.centro.id, gente.ana);
      expect(g).toMatchObject({ nome: 'Ana', funcao: 'Cozinheira', loja: 'Loja Centro', topo: { tom: 'warn', titulo: '1 coisa falta', texto: 'Trocar: luva de aço.' }, esperando: null });
      expect(g.equipamento.map((x) => x.titulo).sort()).toEqual(doDesenho('ana').pecas.map((x) => x.peca).sort());
      expect(g.versao).toMatch(/^[0-9a-f]{24}$/);
    });
  });

  it('desligada, nada é lido: a lista e a gaveta recusam antes do banco, e o menu não a vê', async () => {
    const { presidente, gente } = await banco.equipeDoDesenho();
    let leituras = 0;
    const db = new Proxy(banco.db, { get: (o, k) => (k === 'execute' || k === 'transaction' ? (...a: any[]) => (leituras++, o[k](...a)) : o[k]) });
    try {
      delete process.env.SAUDE_E_SEGURANCA;
      const nada = [409, 'SAUDE_INDISPONIVEL', 'A saúde e segurança ainda não está disponível.'];
      expect(await recusou(servico(db).lista(presidente, null, {}))).toEqual(nada);
      expect(await recusou(servico(db).gaveta(presidente, null, gente.ana))).toEqual(nada);
      expect(servico(db).disponibilidade()).toEqual({ disponivel: false });
      expect(leituras).toBe(0);
    } finally {
      process.env.SAUDE_E_SEGURANCA = '1';
    }
    expect(servico(db).disponibilidade()).toEqual({ disponivel: true });
  });
}
