import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { DE_FABRICA as AJUSTES_DOS_PRAZOS } from '../prazos-pessoas/ajustes';
import { lerEquipe, lerLojas } from '../prazos-pessoas/prazos-pessoas.leitura';
import { SCHEMA, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { contaDaPessoa, contarSituacoes, ordemDaLista } from './contas-da-saude';
import { EQUIPE_DO_DESENHO, HOJE_DO_DESENHO, V_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { AJUSTES_DE_FABRICA, DE_FABRICA } from './regras-da-saude';
import { lerAjustes, lerEquipeDaSaude, lerOQuePede, type EquipeDaSaude } from './saude-trabalho.leitura';
import { oQueVe, oQueVeDaPessoa, type Visao } from './saude-trabalho.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LEITURA DA EQUIPE: quem aparece para quem, e de onde vem cada data.

const nomesDe = (e: Pick<EquipeDaSaude, 'pessoas'>): string[] => e.pessoas.map((x) => x.p.nome);

export function provaDaLeitura(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const doPresidente: Visao = { tenantId: T, unidade: null, presidente: true };
  const ler = (v: Visao = doPresidente, pessoas?: string[]): Promise<EquipeDaSaude> => lerEquipeDaSaude(banco.db, v, new Date(), pessoas);
  const doGerente = (): Visao => ({ tenantId: T, unidade: banco.centro.id, presidente: false });
  const uma = async (id: string) => (await ler(doPresidente, [id])).pessoas[0];

  describe('a migration 632', () => {
    it('roda duas vezes, e a conferência dela dá certo em todas as linhas', () => {
      expect(banco.conferenciaDaSaude).toHaveLength(13);
      expect(banco.conferenciaDaSaude.filter((l) => l.ok !== true)).toEqual([]);
    });

    it('sem a linha da empresa, os ajustes são os de fábrica: os mesmos do código', async () => {
      const [l] = await q(`insert into sst_ajuste (tenant_id) values ($1) returning *`, [T]);
      expect({
        lembrar: l.lembrar, avisar: l.avisar, exames: l.exames, maquinas: l.maquinas, confirma: l.confirma, guardarAnos: l.guardar_anos, maquinaSoTreinado: l.maquina_so_treinado,
        lembrarPausa: l.lembrar_pausa, gerenteVeAcidentes: l.gerente_ve_acidentes, segurarPressa: l.segurar_pressa, canalDenuncia: l.canal_denuncia,
      }).toEqual(AJUSTES_DE_FABRICA);
      await q(`delete from sst_ajuste where tenant_id = $1`, [T]);
      expect(await lerAjustes(banco.db, T)).toEqual(AJUSTES_DE_FABRICA);
    });
  });

  describe('a equipe do desenho, lida do banco', () => {
    it('dá as mesmas contas do desenho: a situação e a ordem de cada pessoa', async () => {
      await banco.equipeDoDesenho();
      const lida = await ler();
      // "Usou o moedor sem o treino" vem da tarefa que ele deu como feita, na prova da loja: aqui ninguém fez nenhuma.
      const doDesenho = EQUIPE_DO_DESENHO.map((p) => ({ nome: p.nome, id: p.id, conta: contaDaPessoa({ ...p, usou: null }, V_DO_DESENHO) }));
      const emOrdem = <X extends { nome: string; id: string; conta: any }>(lista: X[]) => [...lista].sort(ordemDaLista).map((x) => [x.nome, x.conta.situacao, x.conta.proxima]);
      expect(emOrdem(lida.pessoas.map((x) => ({ nome: x.p.nome, id: x.p.id, conta: x.conta })))).toEqual(emOrdem(doDesenho));
      expect(contarSituacoes(lida.pessoas)).toEqual({ todos: 16, antes: 2, vence: 3, falta: 2, ok: 9 });
      expect(lida.pessoas.every((x) => x.loja.hoje === HOJE_DO_DESENHO)).toBe(true);
    });

    it('o exame de entrada é lido da admissão, e nada mais do dossiê vem junto', async () => {
      const { gente } = await banco.equipeDoDesenho();
      const luana = await uma(gente.luana);
      expect(luana.exames).toEqual([{ id: null, deOnde: 'contratacao', dia: '2027-01-21', tipo: 'entrada', pode: true, grupo: 'cozinha', ordem: 0, por: null, em: null }]);
      expect((await q(`select count(*)::int as n from sst_exame where colaborador_id = $1`, [gente.luana]))[0].n).toBe(0);
    });
  });

  describe('quem aparece para quem', () => {
    it('o gerente vê a loja dele e quem ainda não tem loja; o presidente, a escolhida ou todas', async () => {
      await banco.pessoa(T, 'Ana do Centro', banco.centro);
      await banco.pessoa(T, 'Nilo do Norte', banco.norte);
      await banco.pessoa(T, 'Sol sem loja', null);
      await banco.pessoa(T2, 'Vera da vizinha', null);
      expect(nomesDe(await ler())).toEqual(['Ana do Centro', 'Nilo do Norte', 'Sol sem loja']);
      expect(nomesDe(await ler({ ...doPresidente, unidade: banco.norte.id }))).toEqual(['Nilo do Norte', 'Sol sem loja']);
      expect(nomesDe(await ler(doGerente()))).toEqual(['Ana do Centro', 'Sol sem loja']);
    });

    it('pedir pelo id quem é de outra loja ou de outra empresa não traz ninguém, nem o que é dela', async () => {
      const doNorte = await banco.pessoa(T, 'Nilo do Norte', banco.norte);
      const daVizinha = await banco.pessoa(T2, 'Vera da vizinha', null);
      await banco.exame(doNorte, { dia: '2027-01-10' });
      expect((await ler(doGerente(), [doNorte, daVizinha])).pessoas).toEqual([]);
      expect((await ler(doPresidente, [daVizinha])).pessoas).toEqual([]);
    });

    it('o recorte sai do acesso: sem loja, de execução ou do suporte sem a liberação, a porta não abre', async () => {
      const presidente = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const gerente = await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro);
      expect(oQueVe(presidente, null)).toEqual({ tenantId: T, unidade: null, presidente: true });
      expect(oQueVe(gerente, banco.centro.id)).toEqual({ tenantId: T, unidade: banco.centro.id, presidente: false });
      expect(oQueVeDaPessoa(presidente, banco.centro.id).unidade).toBeNull();
      expect(oQueVeDaPessoa(gerente, banco.centro.id).unidade).toBe(banco.centro.id);
      const recusado = (u: any, unidade: string | null): string => {
        try {
          oQueVe(u, unidade);
          return 'abriu';
        } catch (e: any) {
          return e.getResponse().code;
        }
      };
      expect(recusado(gerente, NIL_UUID)).toBe('SEM_LOJA');
      expect(recusado(gerente, 'loja')).toBe('SEM_LOJA');
      const semLiberacao = { ...gerente, categoria: 'suporte', permissoes: { ...gerente.permissoes, admissoes: false } };
      expect(recusado(semLiberacao, banco.centro.id)).toBe('SEM_ACESSO');
      expect(recusado({ ...semLiberacao, permissoes: { ...semLiberacao.permissoes, admissoes: true } }, banco.centro.id)).toBe('abriu');
    });

    it('só quem tem vínculo de empregado; o sócio no cadastro como empregado é dito só ao presidente', async () => {
      await banco.pessoa(T, 'Ivo intermitente', banco.centro, { vinculo: 'intermitente' });
      await banco.pessoa(T, 'Zé prestador', banco.centro, { vinculo: 'pj' });
      await banco.pessoa(T, 'Dona Sócia', banco.centro, { nivel: 'presidente', funcao: 'Sócia' });
      const todos = await ler();
      expect([nomesDe(todos), todos.presidentes]).toEqual([['Ivo intermitente'], ['Dona Sócia']]);
      const doCentro = await ler(doGerente());
      expect([nomesDe(doCentro), doCentro.presidentes]).toEqual([['Ivo intermitente'], []]);
    });

    it('com o acesso bloqueado, a pessoa sai da lista e o nome dela é dito', async () => {
      const id = await banco.pessoa(T, 'Bento', banco.centro);
      await q(`update colaborador set status = 'inativo' where id = $1`, [id]);
      const lida = await ler();
      expect([nomesDe(lida), lida.bloqueados]).toEqual([[], ['Bento']]);
    });

    it('é a mesma equipe dos prazos das pessoas: quem entra numa entra na outra', async () => {
      const novo = (nome: string) => banco.pessoa(T, nome, banco.centro);
      await novo('Ada, que trabalha');
      await q(`update colaborador set status = 'inativo' where id = $1`, [await novo('Bia, bloqueada')]);
      await q(`update colaborador set deleted_at = '2027-02-01T12:00:00Z' where id = $1`, [await novo('Caio, excluído')]);
      await banco.saiu(await novo('Davi, que saiu'), '2027-02-10');
      const voltou = await novo('Eva, que saiu e voltou');
      await banco.saiu(voltou, '2026-08-10');
      await q(`update colaborador set deleted_at = null, status = 'ativo' where id = $1`, [voltou]);
      await banco.contratada(T, await novo('Fred, que ainda não começou'), { inicio: '2027-03-08', situacao: 'em_andamento' });
      await banco.contratada(T, await novo('Gil, com a admissão no meio'), { inicio: '2027-02-01', situacao: 'em_andamento' });
      const sair = await novo('Hugo, com a saída marcada');
      await q(`update colaborador set desligamento_data = '2027-03-10' where id = $1`, [sair]);
      const daqui = nomesDe(await ler());
      expect(daqui).toEqual(['Ada, que trabalha', 'Eva, que saiu e voltou', 'Gil, com a admissão no meio', 'Hugo, com a saída marcada']);
      // Nos prazos, quem tem a saída marcada já virou rescisão. Aqui ele ainda trabalha, e os exames dele contam até o último dia.
      const agora = new Date();
      const visao = { tenantId: T, unidade: null, comValores: false, ajustes: AJUSTES_DOS_PRAZOS };
      const dosPrazos = await lerEquipe(banco.db, visao, await lerLojas(banco.db, T, agora), agora);
      expect(dosPrazos.pessoas.filter((x) => !x.p.saiuEm).map((x) => x.p.nome)).toEqual(daqui.filter((n) => !n.startsWith('Hugo')));
      expect(dosPrazos.bloqueados).toEqual((await ler()).bloqueados);
    });
  });

  describe('de onde vem cada data', () => {
    it('quem saiu e voltou começa do zero: o exame, o treino e a peça de antes da saída não contam', async () => {
      const id = await banco.pessoa(T, 'Eva', banco.centro);
      await banco.exame(id, { dia: '2026-05-04' });
      await banco.treino(id, { treino: 'extintor', dia: '2026-05-04' });
      await banco.entrega(id, { peca: 'Avental', dia: '2026-05-04' });
      await banco.saiu(id, '2026-08-10');
      await banco.exame(id, { dia: '2026-08-12', tipo: 'saida' });
      await q(`update colaborador set deleted_at = null, status = 'ativo' where id = $1`, [id]);
      const eva = await uma(id);
      expect([eva.voltouDe, eva.exames, eva.treinos, eva.entregas]).toEqual(['2026-08-10', [], [], []]);
      await banco.exame(id, { dia: '2027-02-01', tipo: 'entrada' });
      expect((await uma(id)).exames.map((x) => x.dia)).toEqual(['2027-02-01']);
    });

    it('o que foi desfeito não conta, e o exame com o tipo vence a linha sem tipo do mesmo dia', async () => {
      const id = await banco.pessoa(T, 'Ana', banco.centro);
      const errado = await banco.exame(id, { dia: '2027-02-20' });
      await q(`update sst_exame set desfeito_em = clock_timestamp(), desfeito_por_nome = 'Paula' where id = $1`, [errado]);
      await banco.exame(id, { dia: '2026-08-19', tipo: null });
      expect((await uma(id)).exames.map((x) => [x.dia, x.tipo, x.pode])).toEqual([['2026-08-19', null, null]]);
      await banco.exame(id, { dia: '2026-08-19', tipo: 'rotina', pode: false });
      expect((await uma(id)).exames.map((x) => [x.dia, x.tipo, x.pode])).toEqual([['2026-08-19', 'rotina', false]]);
    });

    it('de cada peça, a última entrega; o nome com ou sem acento é a mesma peça', async () => {
      const id = await banco.pessoa(T, 'Ana', banco.centro);
      await banco.entrega(id, { peca: 'Luva térmica', dia: '2026-03-02', trocar: { desde: '2026-10-01', motivo: 'furou' } });
      await banco.entrega(id, { peca: 'luva TERMICA', dia: '2026-10-05', confirmada: false });
      const { entregas, p } = await uma(id);
      expect(entregas.map((x) => [x.peca, x.dia, x.trocar, x.confirmadoEm])).toEqual([['luva TERMICA', '2026-10-05', null, null]]);
      expect(p.pecas).toHaveLength(1);
    });

    it('a mudança marcada é a última; já na função nova, ela acabou e o exame é que conta', async () => {
      const [caixa, chapa] = [await banco.funcao(T, 'Caixa'), await banco.funcao(T, 'Chapeiro')];
      await banco.grupoDa(T, caixa, 'salao');
      await banco.grupoDa(T, chapa, 'cozinha');
      const id = await banco.pessoa(T, 'Igor', banco.centro, { funcao: 'Caixa' });
      await banco.exame(id, { dia: '2026-07-01' }, caixa);
      await banco.mudanca(id, '2027-03-01', chapa);
      const antes = await uma(id);
      expect([antes.p.mudanca, antes.conta.antes]).toEqual([{ dia: '2027-03-01', para: 'chapeiro', grupo: 'cozinha' }, { porque: 'mudar', dia: '2027-03-01', fora: null, para: 'chapeiro' }]);
      await q(`update colaborador set funcao_id = $2 where id = $1`, [id, chapa]);
      const depois = await uma(id);
      expect([depois.p.mudanca, depois.conta.antes?.porque]).toEqual([null, 'mudou']);
    });

    it('quem ficou fora vem do ponto, e só o dia e quantos dias saem de lá', async () => {
      const id = await banco.pessoa(T, 'Caíque', banco.centro);
      await banco.exame(id, { dia: '2026-10-02' });
      await banco.fora(T, id, '2027-01-21', 35);
      const lido = await uma(id);
      expect(lido.p.afastamentos).toEqual([{ primeiroDia: '2027-01-21', dias: 35 }]);
      expect(lido.conta.antes).toEqual({ porque: 'voltar', dia: '2027-02-25', fora: 35, para: null });
    });

    it('quem saiu há pouco aparece à parte, só por causa do exame de saída: o anotado aqui e o da rescisão', async () => {
      const [a, b, c] = [await banco.pessoa(T, 'Alda', banco.centro), await banco.pessoa(T, 'Beto', banco.centro), await banco.pessoa(T, 'Cida', banco.centro)];
      await banco.saiu(a, '2027-02-15');
      await banco.saiu(b, '2027-02-16');
      await banco.saiu(c, '2026-12-20');
      await banco.exame(a, { dia: '2027-02-18', tipo: 'saida' });
      const feito = await banco.novo('prazo_pessoa_evento', { tenant_id: T, colaborador_id: b, tipo: 'rescisao', chave: `rescisao:${b}:2027-02-16`, acao: 'exame', dia: '2027-02-19', quem_nome: 'Gil' });
      const { pessoas, sairam } = await ler();
      expect(pessoas).toEqual([]);
      expect(sairam.map((x) => [x.nome, x.saiuEm, x.exames.map((e) => [e.deOnde, e.dia, e.tipo])])).toEqual([
        ['Alda', '2027-02-15', [['aqui', '2027-02-18', 'saida']]], ['Beto', '2027-02-16', [['rescisao', '2027-02-19', 'saida']]],
      ]);
      await banco.novo('prazo_pessoa_evento', { tenant_id: T, colaborador_id: b, tipo: 'rescisao', chave: `rescisao:${b}:2027-02-16`, acao: 'desfeito', desfaz: feito });
      expect((await ler()).sairam.find((x) => x.nome === 'Beto')!.exames).toEqual([]);
    });

    it('o que cada grupo pede é o que o presidente mudou; o extintor é de todos, e o resto fica como nasceu', async () => {
      await banco.novo('sst_grupo', { tenant_id: T, grupo: 'cozinha', meses: 6, origem: 'programa', maquinas: ['moedor'], equipamento: ['Luva de aço', 'Avental'] });
      const pede = await lerOQuePede(banco.db, T);
      expect(pede.cozinha).toEqual({ nome: 'Cozinha e chapa', meses: 6, origem: 'programa', treinos: ['extintor', 'moedor'], equipamento: ['Luva de aço', 'Avental'] });
      expect(pede.salao).toEqual(DE_FABRICA.salao);
      expect(await lerOQuePede(banco.db, T2)).toEqual(DE_FABRICA);
    });

    it('mudou qualquer coisa da pessoa, muda a versão do que a tela mostrou', async () => {
      const id = await banco.pessoa(T, 'Ana', banco.centro);
      const vistas = [(await uma(id)).versao];
      const mais = async (fazer: () => Promise<unknown>): Promise<void> => {
        await fazer();
        vistas.push((await uma(id)).versao);
      };
      await mais(() => banco.exame(id, { dia: '2026-08-19' }));
      await mais(() => banco.treino(id, { treino: 'extintor', dia: '2026-08-20', confirmado: false }));
      await mais(() => banco.entrega(id, { peca: 'Avental', dia: '2026-08-20', confirmada: false }));
      await mais(() => q(`update sst_entrega set confirmado_em = clock_timestamp(), confirmado_como = 'celular' where colaborador_id = $1`, [id]));
      await mais(async () => banco.mudanca(id, '2027-03-01', await banco.funcao(T, 'Chapeiro')));
      expect(new Set(vistas).size).toBe(vistas.length);
      expect((await uma(id)).versao).toBe(vistas[vistas.length - 1]);
    });

    it('uma consulta por assunto, com uma pessoa ou com dezesseis', async () => {
      const contar = async (pessoas?: string[]): Promise<number> => {
        let n = 0;
        const db = new Proxy(banco.db, { get: (o, k) => (k === 'execute' ? (c: any) => (n++, o.execute(c)) : o[k]) });
        await lerEquipeDaSaude(db, doPresidente, new Date(), pessoas);
        return n;
      };
      const { gente } = await banco.equipeDoDesenho();
      expect(await contar()).toBe(await contar([gente.ana]));
    });

    it('nenhuma coluna da área é lugar de escrever sobre a pessoa: cada uma de texto diz o que guarda', async () => {
      const textos = await q(
        `select table_name as tabela, string_agg(column_name, ' ' order by column_name) as colunas from information_schema.columns
          where table_schema = $1 and table_name like 'sst\\_%' and data_type in ('text', 'character varying', 'jsonb', 'ARRAY')
          group by 1 order by 1`,
        [SCHEMA],
      );
      // Coluna nova de texto entra aqui com o que guarda. As de lista fechada têm a lista na própria migration.
      expect(textos).toEqual([
        // `o_que`: o que a loja vai fazer. `quem`: o nome de quem faz.
        { tabela: 'sst_acao', colunas: 'anotado_por_nome desfeito_por_nome feita_por_nome o_que quem' },
        // Onde foi, o que fazia, quem viu e o que falhou são curtos, com a recusa de `falaDeSaude`; a parte do corpo e o equipamento são listas.
        { tabela: 'sst_acidente', colunas: 'anotado_por_nome atendida_onde desfeito_por_nome entendido_por_nome equipamento fazia numero numero_por_nome o_que_falhou onde parte viu' },
        { tabela: 'sst_ajuste', colunas: 'atualizado_por_nome avisar canal_denuncia confirma exames maquinas' },
        // `quem`: os ids de quem entrou.
        { tabela: 'sst_camara', colunas: 'anotado_por_nome quem' },
        { tabela: 'sst_clinica', colunas: 'atualizado_por_nome email nome telefone' },
        { tabela: 'sst_entrega', colunas: 'anotado_por_nome ca confirmado_como desfeito_por_nome peca peca_chave troca_motivo trocar_motivo' },
        { tabela: 'sst_exame', colunas: 'anotado_por_nome desfeito_por_nome tipo' },
        { tabela: 'sst_foto', colunas: 'arquivo_mime arquivo_sha256 enviado_por_nome' },
        { tabela: 'sst_funcao_grupo', colunas: 'atualizado_por_nome grupo' },
        { tabela: 'sst_grupo', colunas: 'atualizado_por_nome equipamento grupo maquinas origem' },
        { tabela: 'sst_marcacao', colunas: 'clinica exame mandado_por_nome por_onde' },
        { tabela: 'sst_mudanca', colunas: 'anotado_por_nome desfeito_por_nome' },
        { tabela: 'sst_mural', colunas: 'anotado_por_nome' },
        { tabela: 'sst_nomeacao', colunas: 'anotado_por_nome confirmado_como desfeito_por_nome' },
        { tabela: 'sst_papel', colunas: 'arquivo_mime arquivo_sha256 enviado_por_nome' },
        { tabela: 'sst_pin', colunas: 'alvo' },
        { tabela: 'sst_programa', colunas: 'anotado_por_nome desfeito_por_nome' },
        // O texto de uma promoção, como foi escrito.
        { tabela: 'sst_texto', colunas: 'anotado_por_nome decidido_por_nome decisao nome onde que texto trecho' },
        { tabela: 'sst_treino', colunas: 'anotado_por_nome como confirmado_como desfeito_por_nome ensinou treino' },
      ]);
    });
  });
}
