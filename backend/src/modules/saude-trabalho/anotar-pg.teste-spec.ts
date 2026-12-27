import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { codigos, recusou, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { suporteDe } from './lista-pg.teste-spec';
import type { GavetaDaPessoa } from './pessoa-na-tela';
import { SaudeTrabalhoAnotarService } from './saude-trabalho-anotar.service';
import { SaudeTrabalhoEntregasService } from './saude-trabalho-entregas.service';
import { SaudeTrabalhoService } from './saude-trabalho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE SE ANOTA DE UMA PESSOA: o exame, a mudança de função, o treino que alguém ensinou, o equipamento entregue e o desfazer. Grava uma vez
// só, com quem anotou; quem não pode, o que não cabe e a gaveta velha não gravam nada; e a trilha não leva o que o papel do exame diz, nem o
// que alguém digitou.

/** O que a gaveta aberta manda em toda gravação: a versão que ela mostrou e um toque novo. */
export const toque = (g: Pick<GavetaDaPessoa, 'versao'>) => ({ versao: g.versao, pedido: randomUUID() });
export const NAO_ESTA = [404, 'PESSOA_NAO_ENCONTRADA', 'Esta pessoa não está na equipe de hoje.'];

export function provaDasAnotacoes(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const anotacoes = (db: any = banco.db, trilha = banco.auditoria) => new SaudeTrabalhoAnotarService(db, trilha);
  const entregas = (db: any = banco.db, trilha = banco.auditoria) => new SaudeTrabalhoEntregasService(db, trilha);
  const equipe = () => new SaudeTrabalhoService(banco.db);
  const abrir = (u: AuthUser, id: string, unidade: string | null = null) => equipe().gaveta(u, unidade, id);
  const gravadas = (tabela: string, id: string): Promise<any[]> => q(`select *, to_char(dia, 'YYYY-MM-DD') as dia from ${tabela} where colaborador_id = $1 order by ordem`, [id]);
  const quantas = async (): Promise<number> =>
    (await q(`select (select count(*) from sst_exame) + (select count(*) from sst_mudanca) + (select count(*) from sst_treino) + (select count(*) from sst_entrega) as n`))[0].n;

  describe('anotar o exame', () => {
    const rotina = (x: object = {}) => ({ dia: '2027-02-22', tipo: 'rotina', pode: true, ...x });

    it('o dia, o tipo e o que o papel diz: a pessoa sai do "Exame antes" na hora, e a trilha guarda só que anotaram', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const g = await abrir(presidente, gente.caique);
      const r = await anotacoes().exame(presidente, null, gente.caique, { dia: '2027-02-23', tipo: 'volta', pode: true, ...toque(g) });
      expect(r).toMatchObject({ feito: 'Guardado, com quem anotou.', repetido: false, gaveta: { topo: { tom: 'ok', titulo: 'Em dia' } } });
      const [linha] = r.gaveta!.exame.anotados;
      expect(linha.titulo).toBe('Exame da volta');
      expect(linha.texto).toMatch(/^Terça, 23\/02\. O papel diz que pode trabalhar na função\. Anotado por Paula Presidente em \d\d\/\d\d\/\d{4}\.$/);
      expect(r.anotacao).toBe(linha.botoes[0].alvo);
      expect((await equipe().lista(presidente, null, {})).contagem).toMatchObject({ antes: 1, ok: 10 });
      expect((await banco.trilha('exame'))[0]).toEqual({ detalhe: { pessoa: 'Caíque', exame: 'da volta', dia: '2027-02-23' }, de: gente.caique, loja: banco.norte.id });
      expect((await gravadas('sst_exame', gente.caique)).at(-1)).toMatchObject({ dia: '2027-02-23', tipo: 'volta', pode: true, anotado_por: presidente.colaboradorId, desfeito_em: null });
    });

    it('o papel que diz que não pode põe a pessoa em "Exame antes"; só um exame novo tira, e a trilha não conta', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const nao = await anotacoes().exame(presidente, null, gente.bia, rotina({ pode: false, ...toque(await abrir(presidente, gente.bia)) }));
      expect(nao.gaveta!.topo).toEqual({ tom: 'crit', titulo: 'O papel diz que não pode trabalhar na função', texto: 'Só um exame novo muda isso. Não ponha a pessoa nessa função.' });
      const sim = await anotacoes().exame(presidente, null, gente.bia, rotina({ dia: '2027-02-23', ...toque(nao.gaveta!) }));
      expect(sim.gaveta!.topo.tom).toBe('ok');
      expect(JSON.stringify((await banco.trilha('exame')).slice(0, 2))).not.toMatch(/pode|true|false/);
    });

    it('a rede que repete e o outro aparelho não gravam de novo; a outra resposta para o mesmo dia pede para desfazer antes', async () => {
      const { presidente, gerente, gente } = await banco.equipeDoDesenho();
      const corpo = rotina(toque(await abrir(presidente, gente.nilo)));
      const primeira = await anotacoes().exame(presidente, null, gente.nilo, corpo);
      const [linhas, trilhas] = [await quantas(), await banco.naTrilha('exame')];
      const denovo = await anotacoes().exame(presidente, null, gente.nilo, corpo);
      expect([denovo.feito, denovo.repetido, denovo.anotacao]).toEqual([primeira.feito, true, primeira.anotacao]);
      const outro = await anotacoes().exame(gerente, banco.centro.id, gente.nilo, { ...corpo, pedido: randomUUID() });
      expect([outro.feito, outro.repetido, outro.anotacao]).toEqual(['Já estava anotado.', true, primeira.anotacao]);
      // O mesmo toque com outra resposta, de outra pessoa que anota, ou em outra pessoa.
      const usado = [409, 'PEDIDO_USADO', 'Este toque já foi usado para outra coisa. Atualize a tela e tente de novo.'];
      expect(await recusou(anotacoes().exame(presidente, null, gente.nilo, { ...corpo, pode: false }))).toEqual(usado);
      expect(await recusou(anotacoes().exame(gerente, banco.centro.id, gente.nilo, corpo))).toEqual(usado);
      expect(await recusou(anotacoes().exame(presidente, null, gente.dora, corpo))).toEqual(usado);
      expect(await recusou(anotacoes().exame(presidente, null, gente.nilo, rotina({ pode: false, ...toque(denovo.gaveta!) })))).toEqual([
        409, 'EXAME_JA_ANOTADO', 'O exame de rotina de Nilo, de 22/02/2027, já está anotado com outra resposta. Se ela está errada, desfaça e anote de novo.',
      ]);
      expect([await quantas(), await banco.naTrilha('exame')]).toEqual([linhas, trilhas]);
    });

    it('mudou depois que a gaveta abriu: nada é gravado, e quem pediu recebe como está agora', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const g = await abrir(presidente, gente.nilo);
      await banco.entrega(gente.nilo, { peca: 'Luva térmica', dia: '2027-02-20' });
      const e: any = await anotacoes().exame(presidente, null, gente.nilo, rotina(toque(g))).catch((x) => x);
      expect([e.getStatus(), e.getResponse().code, e.getResponse().message]).toEqual([409, 'PESSOA_MUDOU', 'Os dados de Nilo mudaram depois que você abriu. Nada foi gravado: confira de novo.']);
      expect(e.getResponse().details.gaveta).toEqual(await abrir(presidente, gente.nilo));
      expect(await gravadas('sst_exame', gente.nilo)).toHaveLength(1);
    });

    it('dois aparelhos ao mesmo tempo: a mesma anotação entra uma vez, e duas diferentes não passam uma por cima da outra', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const mandar = async (id: string, dia: string) => {
        const corpo = rotina({ dia, ...toque(await abrir(presidente, id)) });
        return () => anotacoes().exame(presidente, null, id, corpo);
      };
      const iguais = await banco.juntas(await mandar(gente.nilo, '2027-02-22'), await mandar(gente.nilo, '2027-02-22'));
      expect(iguais.map((r) => r.status === 'fulfilled' && r.value.repetido).sort()).toEqual([false, true]);
      expect(codigos(await banco.juntas(await mandar(gente.dora, '2027-02-22'), await mandar(gente.dora, '2027-02-21')))).toEqual(['PESSOA_MUDOU', 'feito']);
      for (const id of [gente.nilo, gente.dora]) expect(await gravadas('sst_exame', id)).toHaveLength(2);
    });

    it('de outra loja, de outra empresa, do mesmo nível ou no suporte: nada é gravado, e o 404 não diz de quem é', async () => {
      const { presidente, gerente, gerenteDoNorte, gente } = await banco.equipeDoDesenho();
      const daVizinha = await banco.pessoa(T2, 'Vera da vizinha', null);
      const antes = await quantas();
      const mandar = (u: AuthUser, unidade: string | null, id: string) => recusou(anotacoes().exame(u, unidade, id, rotina({ versao: 'a'.repeat(24), pedido: randomUUID() })));
      expect(await mandar(gerente, banco.centro.id, gente.caique)).toEqual(NAO_ESTA);
      expect(await mandar(gerenteDoNorte, banco.norte.id, gente.nilo)).toEqual(NAO_ESTA);
      for (const id of [daVizinha, randomUUID(), 'x']) expect(await mandar(presidente, null, id)).toEqual(NAO_ESTA);
      expect(await mandar(gerente, banco.centro.id, gente.marina)).toEqual([403, 'NIVEL', 'Os dados de quem é do seu nível, quem anota é o presidente.']);
      expect((await mandar(suporteDe(gerente), banco.centro.id, gente.nilo)).slice(0, 2)).toEqual([403, 'SO_LEITURA']);
      expect(await quantas()).toBe(antes);
    });

    it('o dia que não vale, o campo de fora e o exame que se anota em outro lugar: cada um com a sua frase', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const recusa = async (id: string, x: object) => recusou(anotacoes().exame(presidente, null, id, rotina({ ...toque(await abrir(presidente, id)), ...x })));
      const antes = await quantas();
      expect(await recusa(gente.nilo, { dia: '2027-02-24' })).toEqual([400, 'DIA_FORA', 'Escolha um dia de 23/02/2017 a 23/02/2027.']);
      expect(await recusa(gente.nilo, { dia: '2027-02-30' })).toEqual([400, 'CORPO_INVALIDO', 'dia: um dia que existe, no formato AAAA-MM-DD.']);
      for (const campo of ['motivo', 'cid', 'resultado', 'observacao', 'arquivo'])
        expect(await recusa(gente.nilo, { [campo]: 'x' })).toEqual([400, 'CORPO_INVALIDO', `Campo que a tela não manda: "${campo}".`]);
      expect(await recusa(gente.nilo, { pode: 'apto' })).toEqual([400, 'CORPO_INVALIDO', 'pode: o papel diz que pode trabalhar na função, sim ou não.']);
      expect(await recusa(gente.luana, { tipo: 'entrada' })).toEqual([
        409, 'VEIO_DA_CONTRATACAO', 'O exame de entrada de Luana veio da Contratação. Se o dia não está certo, acerte em Pessoas › Contratação.',
      ]);
      expect(await recusa(gente.nilo, { tipo: 'saida' })).toEqual([400, 'TIPO_INVALIDO', 'Nilo não tem o último dia marcado. O exame de saída é de quem vai sair.']);
      try {
        process.env.PRAZOS_DAS_PESSOAS = '1';
        expect(await recusa(gente.nilo, { tipo: 'saida' })).toEqual([409, 'ANOTE_NA_RESCISAO', 'O exame de saída é anotado na rescisão, em Pessoas › Prazos e sindicato.']);
      } finally {
        delete process.env.PRAZOS_DAS_PESSOAS;
      }
      expect(await quantas()).toBe(antes);
    });

    it('quem saiu e voltou: o exame de antes da saída não entra', async () => {
      const presidente = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const id = await banco.pessoa(T, 'Eva', banco.centro);
      await banco.saiu(id, '2026-08-10');
      await q(`update colaborador set deleted_at = null, status = 'ativo' where id = $1`, [id]);
      const g = await abrir(presidente, id);
      expect(await recusou(anotacoes().exame(presidente, null, id, rotina({ dia: '2026-08-10', ...toque(g) })))).toEqual([400, 'DIA_FORA', 'Escolha um dia de 11/08/2026 a 23/02/2027.']);
      expect((await anotacoes().exame(presidente, null, id, rotina({ dia: '2026-08-11', tipo: 'entrada', ...toque(g) }))).repetido).toBe(false);
    });

    it('quem já saiu: só o exame de saída, e ele encerra o que pedia', async () => {
      const gerente = await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro);
      const id = await banco.pessoa(T, 'Otávio', banco.centro);
      await banco.saiu(id, '2027-02-19');
      const g = await abrir(gerente, id, banco.centro.id);
      const mandar = (x: object) => anotacoes().exame(gerente, banco.centro.id, id, rotina({ tipo: 'saida', ...toque(g), ...x }));
      const jaSaiu = [409, 'JA_SAIU', 'Otávio já saiu. Aqui só se anota o exame de saída.'];
      expect(await recusou(mandar({ tipo: 'rotina' }))).toEqual(jaSaiu);
      expect(await recusou(entregas().treino(gerente, banco.centro.id, id, { treino: 'moedor', dia: '2027-02-10', ensinou: 'Ana', ...toque(g) }))).toEqual(jaSaiu);
      expect(await recusou(mandar({ dia: '2026-10-07' }))).toEqual([400, 'DIA_FORA', 'Escolha um dia de 08/10/2026 a 23/02/2027.']);
      expect((await mandar({})).gaveta).toMatchObject({ topo: { tom: 'ok', titulo: 'O exame de saída está anotado' }, pe: [] });
      expect((await equipe().lista(gerente, banco.centro.id, {})).pede).toEqual([]);
    });

    it('sem a trilha não há anotação: ou as duas, ou nenhuma', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const g = await abrir(presidente, gente.nilo);
      const antes = await quantas();
      await expect(anotacoes(banco.db, banco.semTrilha).exame(presidente, null, gente.nilo, rotina(toque(g)))).rejects.toThrow('falha de propósito');
      expect(await quantas()).toBe(antes);
    });
  });

  describe('vai mudar de função', () => {
    it('uma por vez: a nova desfaz a que estava marcada, e o exame de mudança é o da função nova', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const cozinheira = await banco.funcao(T, 'Cozinheira');
      const corpo = { dia: '2027-03-05', funcao: cozinheira.toUpperCase(), ...toque(await abrir(presidente, gente.igor)) };
      const r = await anotacoes().mudanca(presidente, null, gente.igor, corpo);
      expect(r.gaveta!.exame.mudanca).toMatchObject({ titulo: 'Vai para cozinheira', texto: 'Na sexta, 05/03. O exame é antes.' });
      expect((await anotacoes().mudanca(presidente, null, gente.igor, corpo)).repetido).toBe(true);
      expect((await anotacoes().mudanca(presidente, null, gente.igor, { ...corpo, pedido: randomUUID() })).feito).toBe('Já estava anotado.');
      expect((await gravadas('sst_mudanca', gente.igor)).map((l) => [l.dia, l.desfeito_por_nome])).toEqual([['2027-03-01', 'Paula Presidente'], ['2027-03-05', null]]);
      expect((await banco.trilha('mudanca'))[0]).toEqual({ detalhe: { pessoa: 'Igor', para: 'Cozinheira', dia: '2027-03-05', era: 'Chapeiro, em 2027-03-01' }, de: gente.igor, loja: banco.norte.id });
      const e = await anotacoes().exame(presidente, null, gente.igor, { dia: '2027-02-23', tipo: 'mudanca', pode: true, ...toque(r.gaveta!) });
      expect(e.gaveta!.topo.tom).toBe('ok');
      expect((await gravadas('sst_exame', gente.igor)).at(-1)).toMatchObject({ tipo: 'mudanca', funcao_id: cozinheira });
      // O cadastro da pessoa não foi tocado por aqui.
      expect((await q(`select funcao_id::text as f from colaborador where id = $1`, [gente.igor]))[0].f).toBe(await banco.funcao(T, 'Atendente'));
    });

    it('a função de hoje, a excluída, a de outra empresa e o dia que já passou: nada é gravado', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const excluida = await banco.novo('funcao', { tenant_id: T, nome: 'Copeiro', categoria: 'execucao', deleted_at: '2026-01-01T12:00:00Z' });
      const [daVizinha, chapeiro] = [await banco.funcao(T2, 'Barman'), await banco.funcao(T, 'Chapeiro')];
      const antes = await quantas();
      const recusa = async (x: object) => recusou(anotacoes().mudanca(presidente, null, gente.nilo, { dia: '2027-03-01', funcao: chapeiro, ...toque(await abrir(presidente, gente.nilo)), ...x }));
      const invalida = [400, 'FUNCAO_INVALIDA', 'Escolha a função nova entre as do cadastro, diferente da de hoje.'];
      for (const funcao of [excluida, daVizinha, randomUUID(), await banco.funcao(T, 'Entregador, de moto')]) expect(await recusa({ funcao })).toEqual(invalida);
      expect(await recusa({ dia: '2027-02-22' })).toEqual([400, 'DIA_FORA', 'Escolha um dia de 23/02/2027 a 23/02/2028.']);
      expect(await recusa({ porque: 'dor nas costas' })).toEqual([400, 'CORPO_INVALIDO', 'Campo que a tela não manda: "porque".']);
      await q(`update colaborador set desligamento_data = '2027-03-10' where id = $1`, [gente.nilo]);
      expect(await recusa({ dia: '2027-03-11' })).toEqual([400, 'DIA_FORA', 'Escolha um dia de 23/02/2027 a 10/03/2027.']);
      expect(await quantas()).toBe(antes);
    });

    it('foi, voltou e vai de novo no mesmo dia: a de antes dá lugar à nova, sem tropeçar nela', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const [chapeiro, garcom, moto] = [await banco.funcao(T, 'Chapeiro'), await banco.funcao(T, 'Garçom'), await banco.funcao(T, 'Entregador, de moto')];
      const mudar = async (dia: string, funcao: string) => anotacoes().mudanca(presidente, null, gente.nilo, { dia, funcao, ...toque(await abrir(presidente, gente.nilo)) });
      const noCadastro = (funcao: string) => q(`update colaborador set funcao_id = $2 where id = $1`, [gente.nilo, funcao]);
      await mudar('2027-03-01', chapeiro);
      await noCadastro(chapeiro);
      await mudar('2027-03-05', garcom);
      await noCadastro(moto);
      const r = await mudar('2027-03-01', chapeiro);
      expect(r.gaveta!.exame.mudanca!.titulo).toBe('Vai para chapeiro');
      expect((await gravadas('sst_mudanca', gente.nilo)).map((l) => [l.dia, l.desfeito_em !== null])).toEqual([['2027-03-01', true], ['2027-03-05', true], ['2027-03-01', false]]);
    });
  });

  describe('o treino que alguém ensinou', () => {
    const moedor = (x: object = {}) => ({ treino: 'moedor', dia: '2027-02-22', ensinou: 'Rafael Souza', ...x });

    it('fica esperando a pessoa, que é quem confirma; o nome de quem ensinou não vai para a trilha', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const corpo = moedor(toque(await abrir(presidente, gente.teo)));
      const r = await entregas().treino(presidente, null, gente.teo, corpo);
      expect(r).toMatchObject({ feito: 'Guardado. Falta Téo confirmar.', repetido: false, gaveta: { topo: { texto: 'Falta confirmar: treino do moedor.' }, esperando: { quantos: 1, texto: '1 coisa espera Téo confirmar no celular.' } } });
      expect(r.gaveta!.treinos[1]).toMatchObject({ titulo: 'Moedor de carne', texto: 'Feito em 22/02/2027, com Rafael Souza. Refazer até 22/02/2028. Falta Téo confirmar.', selo: { texto: 'Falta confirmar' } });
      const [linha] = await gravadas('sst_treino', gente.teo).then((l) => l.filter((x) => x.treino === 'moedor'));
      expect(linha).toMatchObject({ como: 'pratica', ensinou: 'Rafael Souza', confirmado_em: null, confirmado_como: null });
      expect(r.anotacao).toBe(`treino/${linha.id}`);
      expect((await banco.trilha('treino'))[0]).toEqual({ detalhe: { pessoa: 'Téo', treino: 'Moedor de carne', dia: '2027-02-22' }, de: gente.teo, loja: banco.centro.id });
      const [linhas, trilhas] = [await quantas(), await banco.naTrilha('treino')];
      expect(await entregas().treino(presidente, null, gente.teo, corpo)).toMatchObject({ repetido: true, anotacao: r.anotacao });
      expect(await entregas().treino(presidente, null, gente.teo, { ...corpo, pedido: randomUUID() })).toMatchObject({ feito: 'Já estava anotado.', repetido: true });
      expect(await recusou(entregas().treino(presidente, null, gente.teo, moedor({ ensinou: 'Ana', ...toque(r.gaveta!) })))).toEqual([
        409, 'TREINO_JA_ANOTADO', 'O treino do moedor de 22/02/2027 já está anotado, com outro nome de quem ensinou. Se está errado, desfaça e anote de novo.',
      ]);
      expect([await quantas(), await banco.naTrilha('treino')]).toEqual([linhas, trilhas]);
    });

    it('no ajuste "no papel", o que falta é a foto do papel assinado', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      await banco.novo('sst_ajuste', { tenant_id: T, confirma: 'papel' });
      const r = await entregas().treino(presidente, null, gente.teo, moedor(toque(await abrir(presidente, gente.teo))));
      expect(r).toMatchObject({ feito: 'Guardado. Falta a foto do papel assinado.', gaveta: { esperando: null } });
      expect(r.gaveta!.treinos[1].botoes[0]).toEqual({ fazer: 'mandar_papel', rotulo: 'Mandar a foto do papel', alvo: r.anotacao, destaque: true });
    });

    it('o nome de quem ensinou é só um nome: o que fala da saúde de alguém não entra', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const g = await abrir(presidente, gente.teo);
      const antes = await quantas();
      for (const ensinou of ['Ana, que está grávida', 'Rafael com hérnia', 'x', '<b>Ana</b>', 'Ana 21 99999-0000', ' Ana'])
        expect((await recusou(entregas().treino(presidente, null, gente.teo, moedor({ ensinou, ...toque(g) })))).slice(0, 2)).toEqual([400, 'CORPO_INVALIDO']);
      expect(await recusou(entregas().treino(presidente, null, gente.teo, moedor({ dia: '2027-02-24', ...toque(g) })))).toEqual([400, 'DIA_FORA', 'Escolha um dia de 23/02/2017 a 23/02/2027.']);
      expect(await quantas()).toBe(antes);
    });
  });

  describe('o equipamento entregue', () => {
    it('leva o nome da lista e o CA, e o motivo que já estava marcado; a pessoa é quem confirma', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const corpo = { peca: 'luva de ACO', dia: '2027-02-23', ca: '15983', quantidade: 1, ...toque(await abrir(presidente, gente.ana)) };
      const r = await entregas().entrega(presidente, null, gente.ana, corpo);
      expect(r).toMatchObject({ feito: 'Anotado. Falta Ana confirmar.', repetido: false, gaveta: { topo: { titulo: '1 coisa falta', texto: 'Falta confirmar: luva de aço.' } } });
      expect(r.gaveta!.equipamento.find((x) => x.titulo === 'Luva de aço')).toMatchObject({ texto: 'Entregue em 23/02/2027. CA 15983. Falta Ana confirmar.', selo: { texto: 'Falta confirmar' } });
      expect((await gravadas('sst_entrega', gente.ana)).at(-1)).toMatchObject({ peca: 'Luva de aço', protecao: true, ca: '15983', quantidade: 1, troca_motivo: 'furou', confirmado_em: null });
      expect((await banco.trilha('entrega'))[0]).toEqual({
        detalhe: { pessoa: 'Ana', peca: 'Luva de aço', dia: '2027-02-23', quantidade: 1, ca: '15983', troca: 'Furou' }, de: gente.ana, loja: banco.centro.id,
      });
      const [linhas, trilhas] = [await quantas(), await banco.naTrilha('entrega')];
      expect(await entregas().entrega(presidente, null, gente.ana, corpo)).toMatchObject({ repetido: true, anotacao: r.anotacao });
      expect(await entregas().entrega(presidente, null, gente.ana, { ...corpo, pedido: randomUUID() })).toMatchObject({ feito: 'Já estava anotado.', repetido: true });
      expect(await recusou(entregas().entrega(presidente, null, gente.ana, { ...corpo, quantidade: 2, ...toque(r.gaveta!) }))).toEqual([
        409, 'ENTREGA_JA_ANOTADA', 'A entrega de luva de aço de 23/02/2027 já está anotada, com outros dados. Se está errada, desfaça e anote de novo.',
      ]);
      expect([await quantas(), await banco.naTrilha('entrega')]).toEqual([linhas, trilhas]);
    });

    it('a peça que não está na lista, o CA de uma camisa, a troca do que ela não tem e o dia antes da última: nada é gravado', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      await banco.novo('contratacao_ajuste', {
        tenant_id: T, unidade_id: banco.centro.id, uniforme: JSON.stringify({ pecas: [{ nome: 'Camisa da loja', quantidade: 2, valorCentavos: 4500 }], prazoMeses: 6, descartaveis: null, roupaPropria: null }),
      });
      const antes = await quantas();
      const mandar = async (x: object) => entregas().entrega(presidente, null, gente.bia, { peca: 'Avental', dia: '2027-02-23', quantidade: 1, ...toque(await abrir(presidente, gente.bia)), ...x });
      expect(await recusou(mandar({ peca: 'Cinta para a coluna' }))).toEqual([400, 'PECA_INVALIDA', 'Escolha uma peça da lista.']);
      expect(await recusou(mandar({ peca: 'Camisa da loja', ca: '123' }))).toEqual([400, 'CA_SEM_PROTECAO', 'Camisa da loja não é equipamento de proteção, e não tem CA.']);
      expect(await recusou(mandar({ peca: 'Luva de aço', trocaMotivo: 'furou' }))).toEqual([400, 'SEM_O_QUE_TROCAR', 'Bia ainda não tem luva de aço: não há o que trocar.']);
      expect(await recusou(mandar({ dia: '2026-11-03' }))).toEqual([400, 'DIA_FORA', 'A última entrega de avental foi em 04/11/2026. A nova é depois desse dia.']);
      expect(await recusou(mandar({ trocaMotivo: 'machucou' }))).toEqual([400, 'CORPO_INVALIDO', 'trocaMotivo: um destes: furou, rasgou, quebrou, gastou, perdeu, tamanho.']);
      expect(await recusou(mandar({ quantidade: 0 }))).toEqual([400, 'CORPO_INVALIDO', 'quantidade: um número de 1 a 50.']);
      expect(await quantas()).toBe(antes);
      expect((await mandar({ peca: 'Camisa da loja', quantidade: 2 })).gaveta!.equipamento.at(-1)).toMatchObject({ titulo: 'Camisa da loja', texto: 'Entregue em 23/02/2027, 2 unidades. Falta Bia confirmar.' });
    });

    it('"Precisa trocar" põe a pessoa em "Falta algo" e guarda o primeiro dia; "Não precisa mais" tira', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const doAvental = (g: GavetaDaPessoa) => g.equipamento.find((x) => x.titulo === 'Avental')!;
      const g = await abrir(presidente, gente.bia);
      const entrega = doAvental(g).botoes.find((b) => b.fazer === 'trocar')!.alvo!;
      const mandar = (de: GavetaDaPessoa, motivo: string | null) => entregas().trocar(presidente, null, gente.bia, { entrega, motivo, versao: de.versao });
      const r = await mandar(g, 'rasgou');
      expect(r).toMatchObject({ feito: 'Marcado: precisa trocar.', anotacao: null, gaveta: { topo: { titulo: '1 coisa falta', texto: 'Trocar: avental.' } } });
      expect(await mandar(g, 'rasgou')).toMatchObject({ feito: 'Marcado: precisa trocar.', repetido: true });
      expect((await recusou(mandar(g, 'gastou')))[1]).toBe('PESSOA_MUDOU');
      jest.setSystemTime(new Date('2027-02-24T15:00:00Z'));
      const outro = await mandar((await abrir(presidente, gente.bia)), 'gastou');
      expect(doAvental(outro.gaveta!).texto).toContain('Gastou em 23/02');
      const tirou = await mandar(outro.gaveta!, null);
      expect(tirou).toMatchObject({ feito: 'Guardado: não precisa trocar.', gaveta: { topo: { tom: 'ok' } } });
      expect((await banco.trilha('trocar')).slice(0, 3).map((x) => x.detalhe)).toEqual(
        ['Não precisa mais', 'Gastou', 'Rasgou'].map((motivo) => ({ pessoa: 'Bia', peca: 'Avental', motivo })),
      );
      // A entrega de outra pessoa, ou a que já deu lugar à nova.
      expect(await recusou(entregas().trocar(presidente, null, gente.nilo, { entrega, motivo: 'furou', versao: 'a'.repeat(24) }))).toEqual([
        404, 'ENTREGA_NAO_ENCONTRADA', 'Esta entrega não está mais na gaveta. Abra de novo.',
      ]);
    });
  });

  describe('desfazer', () => {
    const naoAchou = [404, 'ANOTACAO_NAO_ENCONTRADA', 'Esta anotação não está mais aqui. Abra de novo.'];

    it('a linha fica, com quem desfez, e a gaveta volta a ser a de antes; a segunda vez não faz nada', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const g = await abrir(presidente, gente.bia);
      const { anotacao } = await anotacoes().exame(presidente, null, gente.bia, { dia: '2027-02-22', tipo: 'rotina', pode: false, ...toque(g) });
      const corpo = { que: 'exame', anotacao: anotacao!.split('/')[1] };
      expect(await anotacoes().desfazer(presidente, null, gente.bia, corpo)).toEqual({ feito: 'Desfeito, com quem desfez.', repetido: false, anotacao: null, gaveta: g });
      expect((await gravadas('sst_exame', gente.bia)).map((l) => [l.dia, l.desfeito_por_nome])).toEqual([['2026-11-03', null], ['2027-02-22', 'Paula Presidente']]);
      expect((await banco.trilha('desfez'))[0]).toEqual({ detalhe: { pessoa: 'Bia', desfez: 'exame de rotina', dia: '2027-02-22' }, de: gente.bia, loja: banco.centro.id });
      const trilhas = await banco.naTrilha('desfez');
      expect(await anotacoes().desfazer(presidente, null, gente.bia, corpo)).toMatchObject({ feito: 'Já estava desfeito.', repetido: true });
      expect(await banco.naTrilha('desfez')).toBe(trilhas);
      // Desfeito o errado, o certo do mesmo dia entra.
      expect((await anotacoes().exame(presidente, null, gente.bia, { dia: '2027-02-22', tipo: 'rotina', pode: true, ...toque(g) })).repetido).toBe(false);
    });

    it('a mudança, o treino e a entrega também: a trilha diz o que era, e a conta volta', async () => {
      const { presidente, gente } = await banco.equipeDoDesenho();
      const tirar = async (id: string, onde: (g: GavetaDaPessoa) => string) => {
        const [que, anotacao] = onde(await abrir(presidente, id)).split('/');
        return anotacoes().desfazer(presidente, null, id, { que, anotacao });
      };
      const alvo = (botoes: GavetaDaPessoa['pe']) => botoes.find((b) => b.fazer === 'desfazer')!.alvo!;
      expect((await tirar(gente.igor, (g) => alvo(g.exame.mudanca!.botoes))).gaveta!.topo.tom).toBe('ok');
      expect((await tirar(gente.ana, (g) => alvo(g.treinos[1].botoes))).gaveta!.treinos).toHaveLength(1);
      expect((await tirar(gente.ana, (g) => alvo(g.equipamento.find((x) => x.titulo === 'Luva de aço')!.botoes))).gaveta!.topo.tom).toBe('ok');
      expect((await banco.trilha('desfez')).slice(0, 3).map((x) => x.detalhe.desfez)).toEqual(['entrega de luva de aço', 'treino do moedor', 'mudança para Chapeiro']);
    });

    it('a anotação de outra pessoa, de outra tabela, de outra loja ou inexistente: a mesma resposta, e nada muda', async () => {
      const { presidente, gerente, gente } = await banco.equipeDoDesenho();
      const [doNilo] = await gravadas('sst_exame', gente.nilo);
      const desfazer = (u: AuthUser, unidade: string | null, id: string, x: object) => recusou(anotacoes().desfazer(u, unidade, id, { que: 'exame', anotacao: doNilo.id, ...x }));
      expect(await desfazer(presidente, null, gente.dora, {})).toEqual(naoAchou);
      expect(await desfazer(presidente, null, gente.nilo, { que: 'treino' })).toEqual(naoAchou);
      expect(await desfazer(presidente, null, gente.nilo, { anotacao: randomUUID() })).toEqual(naoAchou);
      expect(await desfazer(gerente, banco.centro.id, gente.caique, {})).toEqual(NAO_ESTA);
      // O de entrada que veio da Contratação não é daqui: não há linha para desfazer.
      expect((await abrir(presidente, gente.luana)).exame.anotados[0].botoes).toEqual([]);
      expect((await gravadas('sst_exame', gente.nilo))[0].desfeito_em).toBeNull();
    });
  });

  it('desligada, nenhuma gravação lê o pedido nem o banco', async () => {
    const { presidente } = await banco.equipeDoDesenho();
    const nenhum = new Proxy({}, { get: () => { throw new Error('leu o banco'); } });
    const id = randomUUID();
    try {
      delete process.env.SAUDE_E_SEGURANCA;
      const [a, e] = [anotacoes(nenhum), entregas(nenhum)];
      for (const mandar of [
        () => a.exame(presidente, null, id, {}), () => a.mudanca(presidente, null, id, {}), () => a.desfazer(presidente, null, id, {}), () => e.treino(presidente, null, id, {}),
        () => e.entrega(presidente, null, id, {}), () => e.trocar(presidente, null, id, {}),
      ])
        expect(await recusou(mandar)).toEqual([409, 'SAUDE_INDISPONIVEL', 'A saúde e segurança ainda não está disponível.']);
    } finally {
      process.env.SAUDE_E_SEGURANCA = '1';
    }
  });
}
