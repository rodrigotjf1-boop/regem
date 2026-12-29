import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { lerPelaPorta } from '../cozinha/dto/cozinha.dto';
import { travaDaEmpresa } from './alimentos.comum';
import { AGORA, codigos, HOJE, recusaDe, type BancoDosAlimentos } from './banco-dos-alimentos.teste-spec';
import { ComPedidoDto, CursoDto } from './dto/equipe.dto';
import { AlimentosLimpezaRotina } from './limpeza.rotina';
import { lerDaCozinha } from './o-que-e-dela';
import { comoQuem, gravarAEquipe, recusa, servicosDaEquipe, turnoDe, type CenarioDaCozinha, type ServicosDaEquipe } from './equipe-da-cozinha.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A EQUIPE DA COZINHA no banco de verdade: as 12 pessoas do desenho, quem vê e quem anota, o curso, o curso mandado, o dia fora da comida e
// o que falta para a regra nova. As contas estão em `equipe-contas.spec.ts`.

const CURSO_ONDE = 'https://curso.exemplo.org.br/boas-praticas';

export function provaDaEquipe(banco: BancoDosAlimentos): void {
  const { q, T, T2 } = banco;

  describe('a equipe da cozinha', () => {
    let c: CenarioDaCozinha;
    let s: ServicosDaEquipe;

    const suporte = (): AuthUser => ({ ...c.gerente, categoria: 'suporte', colaboradorId: null }) as unknown as AuthUser;
    const gaveta = (u: AuthUser, nome: string, loja = banco.centro) => s.equipe.pessoa(u, u.unidadeId ?? null, c.gente[nome], loja.id);
    const oCurso = async (u: AuthUser, nome: string, o: Partial<CursoDto> = {}, loja = banco.centro) => {
      const dto = { lojaId: loja.id, dia: '2027-01-15', horas: 2, certificado: 'sim', versao: (await gaveta(u, nome, loja)).versao, pedido: randomUUID(), ...o } as CursoDto;
      return { dto, anotar: () => s.equipe.anotarCurso(u, u.unidadeId ?? null, c.gente[nome], dto) };
    };
    const vale = async (nome: string): Promise<any[]> =>
      q(`select to_char(dia, 'YYYY-MM-DD') as dia, horas::float8 as horas, certificado, escola, anotado_por_nome as por from sst_curso where colaborador_id = $1 and desfeito_em is null order by dia, ordem`, [c.gente[nome]]);
    const linha = async (u: AuthUser, nome: string, loja = banco.centro) => (await s.equipe.aba(u, u.unidadeId ?? null, loja.id)).pessoas.find((p) => p.nome === nome);
    const juntas = <V>(...tarefas: Array<() => Promise<V>>) => banco.aoMesmoTempo((x) => x.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(T)]), tarefas);

    beforeEach(async () => {
      c = await gravarAEquipe(banco);
      s = servicosDaEquipe(banco);
    });

    // ─── A aba ────────────────────────────────────────────────────────────

    it('a Loja Centro, na regra nacional: as cinco pessoas do desenho, sem a lista do que falta', async () => {
      const a = await s.equipe.aba(c.gerente, banco.centro.id);
      expect(a.pessoas.map((p) => [p.nome, p.funcao, p.curso, p.exame, p.situacao])).toEqual([
        ['Ana', 'Cozinheira', '02/06/2026, 2 horas', '19/08/2026', 'ok'],
        ['Bia', 'Auxiliar', 'Sem o treino', '03/11/2026', 'falta'],
        ['Marina', 'Gerente, responde pela cozinha', '10/04/2026, 12 horas', '19/08/2026', 'ok'],
        ['Rafael', 'Cozinheiro', '02/06/2026, 2 horas', '19/08/2026', 'ok'],
        ['Téo', 'Chapeiro', 'Refazer até 24/01', '19/08/2026', 'vence'],
      ]);
      expect(a).toMatchObject({
        loja: { id: banco.centro.id, nome: 'Loja Centro' }, lojas: [{ id: banco.centro.id }], podeGravar: true, podeEscolher: false, falta: null, semResposta: [], jaDisse: true, responde: 'Marina',
        faixa: { tom: 'info', texto: 'A regra nacional pede 4 e o manual.' }, pias: { situacao: 'falta', chip: 'Falta dizer', lista: [] },
      });
      expect(a.procedimentos.lista.map((x) => x.nome)).toEqual(['Limpeza da cozinha e dos equipamentos', 'Higiene e saúde da equipe', 'Controle de pragas', "Limpeza da caixa-d'água"]);
    });

    it('a Loja Norte, treze dias antes da regra de São Paulo: as sete pessoas e o que falta para 01/02', async () => {
      await banco.produto('X-bacon especial');
      const a = await s.equipe.aba(c.gerenteDoNorte, banco.norte.id);
      expect(a.pessoas.map((p) => [p.nome, p.curso, p.exame, p.situacao])).toEqual([
        ['Bruna', '20/05/2026, 8 horas', 'Até 03/02/2027', 'vence'],
        ['Caíque', '20/05/2026, 8 horas', '02/10/2026', 'ok'],
        ['Diego', 'Sem o curso', '14/09/2026', 'falta'],
        ['Igor', 'Só 4 das 8 horas', '01/07/2026', 'falta'],
        ['Luana', 'Sem o curso', 'Sem a data', 'falta'],
        ['Paulo', '12/03/2026, 8 horas', '05/08/2026', 'ok'],
        ['Sofia', '20/05/2026, 8 horas', '02/10/2026', 'ok'],
      ]);
      expect(a.falta?.titulo).toBe('O que falta para 01/02');
      const falta = Object.fromEntries(a.falta!.linhas.map((l) => [l.chave, [l.titulo, l.detalhe]]));
      expect(falta).toMatchObject({
        curso: ['O curso de 3 pessoas', 'Diego, Igor e Luana'], exame: ['A data do exame de 2 pessoas', 'Bruna e Luana'], pratos: ['1 prato sem o aviso completo', 'Em Cadastros › Cardápio'],
      });
      expect(a.faixa).toMatchObject({ tom: 'warn', titulo: 'A regra nova começa em 13 dias' });
      expect(a.procedimentos.lista).toHaveLength(9);
    });

    it('o presidente escolhe a loja; o gerente só abre a dele; a outra empresa não aparece em lugar nenhum', async () => {
      const deTodas = await s.equipe.aba(c.presidente, null);
      expect(deTodas.lojas.map((l) => l.nome)).toEqual(['Loja Centro', 'Loja Norte']);
      expect((await s.equipe.aba(c.presidente, null, banco.norte.id)).pessoas).toHaveLength(7);
      expect((await recusa(s.equipe.aba(c.gerente, banco.centro.id, banco.norte.id)))[0]).toBe(404);
      expect(await recusa(s.equipe.pessoa(c.gerente, banco.centro.id, c.gente.Diego, banco.centro.id))).toEqual([404, 'PESSOA_NAO_ENCONTRADA']);

      const outra = await banco.usuario(T2, 'Presidente da outra', 'presidente', null);
      expect((await recusa(s.equipe.aba(outra, null, banco.centro.id)))[0]).toBeGreaterThanOrEqual(403);
      expect((await recusa(s.equipe.pessoa(outra, null, c.gente.Bia, banco.centro.id)))[0]).toBeGreaterThanOrEqual(403);
    });

    it('a leitura que falha vira frase, e as outras continuam', async () => {
      const cai = async () => {
        throw new Error('falha de propósito');
      };
      s = servicosDaEquipe(banco, { produto: { alergenosDoCardapio: cai }, etiquetas: { ler: cai } });
      const a = await s.equipe.aba(c.gerenteDoNorte, banco.norte.id);
      expect(a.falta!.linhas.map((l) => l.detalhe)).toEqual(expect.arrayContaining(['Não consegui ler o cardápio agora', 'Não consegui ler as etiquetas agora']));
      expect(a.pessoas).toHaveLength(7);
    });

    // ─── Quem mexe com a comida ───────────────────────────────────────────

    it('sem ninguém dizer que função mexe com a comida, a tela pergunta, e não chuta', async () => {
      await banco.limpar();
      c = await gravarAEquipe(banco, { funcoes: false });
      const a = await s.equipe.aba(c.presidente, null, banco.norte.id);
      expect(a.jaDisse).toBe(false);
      expect(a.pessoas.map((p) => p.nome)).toEqual(['Paulo']); // quem responde pela cozinha
      expect(a.semResposta.map((f) => [f.nome, f.pessoas])).toEqual([['Atendente', ['Igor']], ['Auxiliar', ['Caíque', 'Luana']], ['Chapeiro', ['Diego']], ['Cozinheira', ['Bruna', 'Sofia']], ['Quem é gerente', ['Nara Gerente']]]);
      expect(a.falta!.linhas.find((l) => l.chave === 'curso')).toEqual({ chave: 'curso', titulo: 'Quem mexe com a comida', detalhe: 'Falta dizer a função de 7 pessoas' });

      expect(await recusa(s.ajustes.funcoes(c.gerente))).toEqual([403, 'SO_PRESIDENTE']);
      const { funcoes } = await s.ajustes.funcoes(c.presidente);
      expect(funcoes.filter((f) => f.pessoas > 0).every((f) => f.mexe === null)).toBe(true);
      const id = (nome: string) => funcoes.find((f) => f.nome === nome)!.id;
      const r = await s.ajustes.responderFuncoes(c.presidente, { funcoes: [{ id: id('Cozinheira'), mexe: 'sim' }, { id: id('Atendente'), mexe: 'nao' }] });
      expect(r).toMatchObject({ feito: 'Guardado. Vale para todas as lojas.', repetido: false });
      const depois = await s.equipe.aba(c.presidente, null, banco.norte.id);
      expect(depois.pessoas.map((p) => p.nome)).toEqual(['Bruna', 'Paulo', 'Sofia']);
      expect(depois.semResposta.map((f) => f.nome)).toEqual(['Auxiliar', 'Chapeiro', 'Quem é gerente']); // as que não vieram ficam como estavam
      expect((await s.ajustes.responderFuncoes(c.presidente, { funcoes: [{ id: id('Cozinheira'), mexe: 'sim' }] })).repetido).toBe(true);
      expect(await recusa(s.ajustes.responderFuncoes(c.presidente, { funcoes: [{ id: randomUUID(), mexe: 'sim' }] }))).toEqual([404, 'FUNCAO_NAO_ENCONTRADA']);
      expect((await banco.trilhaDaqui('funcoes'))[0].detalhe).toEqual({ quantas: 2, funcoes: ['Cozinheira: mexe com a comida', 'Atendente: não mexe com a comida'] });
    });

    it('quem não é empregado entra pela função, sem data de exame; o dono, só quando responde pela cozinha', async () => {
      const extra = await banco.pessoa(T, 'Zeca', banco.centro, { funcao: 'Cozinheiro', vinculo: 'pj' });
      expect(await linha(c.gerente, 'Zeca')).toMatchObject({ curso: 'Sem o treino', exame: 'Não é empregado', situacao: 'falta' });
      c.gente.Zeca = extra;
      expect((await gaveta(c.gerente, 'Zeca')).pode).toMatchObject({ anotar: true, exameNao: 'De quem não é empregado, a data do exame não é guardada aqui.' });

      expect(await linha(c.presidente, 'Paula Presidente')).toBeUndefined();
      const a = await s.ajustes.ler(c.presidente, null, banco.centro.id);
      expect(a.candidatos.map((x) => x.nome)).toContain('Paula Presidente');
      await s.ajustes.mudar(c.presidente, null, { lojaId: banco.centro.id, versao: a.versao, responsavelId: c.presidente.colaboradorId! });
      expect(await linha(c.presidente, 'Paula Presidente')).toMatchObject({ funcao: 'Quem é presidente, responde pela cozinha' });
      expect(await linha(c.presidente, 'Marina')).toBeUndefined(); // gerente que não responde mais, e "Gerente" não mexe com a comida
    });

    it('quem saiu da loja sai da lista', async () => {
      await banco.saiu(c.gente.Bia, '2027-01-10');
      expect(await linha(c.gerente, 'Bia')).toBeUndefined();
      expect(await recusa(gaveta(c.gerente, 'Bia'))).toEqual([404, 'PESSOA_NAO_ENCONTRADA']);
    });

    // ─── O curso ──────────────────────────────────────────────────────────

    it('anotar o curso: a gaveta volta como ficou, a trilha diz quem e quando, e o mesmo toque não grava duas vezes', async () => {
      const { anotar, dto } = await oCurso(c.gerente, 'Bia', { horas: 2.5, escola: 'Senac' });
      const r = await anotar();
      expect(r).toMatchObject({ feito: 'Anotado: 2,5 horas, em 15/01/2027.', repetido: false, gaveta: { nome: 'Bia', topo: { tom: 'ok' }, curso: { feitoEm: '15/01/2027', papel: 'Com o certificado' } } });
      expect(r.gaveta!.curso.todos).toEqual([{ id: expect.any(String), dia: '15/01/2027', horas: '2,5 horas', papel: 'Com o certificado, Senac', quem: 'Gil Gerente' }]);
      expect((await banco.trilhaDaqui('curso'))[0]).toMatchObject({ detalhe: { pessoa: 'Bia', dia: '2027-01-15', horas: 2.5, certificado: true }, de: c.gente.Bia, loja: banco.centro.id });
      expect(await anotar()).toMatchObject({ repetido: true });
      expect(await vale('Bia')).toHaveLength(1);
      // O mesmo código em outra coisa é engano, e não grava.
      await recusaDe(s.equipe.anotarCurso(c.gerente, banco.centro.id, c.gente.Bia, { ...dto, horas: 8 }), 'PEDIDO_USADO');
      expect(await linha(c.gerente, 'Bia')).toMatchObject({ situacao: 'ok', curso: '15/01/2027, 2,5 horas' });
    });

    it('o certificado que chega depois troca a linha, e a de antes fica guardada', async () => {
      await (await oCurso(c.gerente, 'Bia', { certificado: 'nao' })).anotar();
      expect(await vale('Bia')).toMatchObject([{ certificado: false }]);
      await (await oCurso(c.gerente, 'Bia', { certificado: 'sim' })).anotar();
      expect(await vale('Bia')).toMatchObject([{ certificado: true }]);
      expect(await q(`select count(*)::int as n from sst_curso where colaborador_id = $1`, [c.gente.Bia])).toEqual([{ n: 2 }]);
      // Quem anota de novo o que já está, com outro toque, não cria outra linha nem tira o certificado.
      expect(await (await oCurso(c.gerente, 'Bia', { certificado: 'nao' })).anotar()).toMatchObject({ feito: 'Já estava anotado.', repetido: true });
      expect(await vale('Bia')).toMatchObject([{ certificado: true }]);
    });

    it('a versão velha, o dia que não chegou e a pessoa de cima: nada é gravado', async () => {
      const velha = await oCurso(c.gerente, 'Bia', { dia: '2027-01-10' });
      await (await oCurso(c.gerente, 'Bia')).anotar();
      const corpo = await recusaDe(velha.anotar(), 'PESSOA_MUDOU');
      expect(corpo.details.gaveta).toMatchObject({ nome: 'Bia', curso: { feitoEm: '15/01/2027' } });
      await recusaDe((await oCurso(c.gerente, 'Bia', { dia: '2027-01-20' })).anotar(), 'DIA_FORA');

      expect((await gaveta(c.gerente, 'Marina')).pode).toEqual({
        anotar: false, porque: 'O curso e o exame de quem é do seu nível, quem anota é o presidente.', exameNao: expect.any(String), mandar: true,
      });
      expect(await recusa((await oCurso(c.gerente, 'Marina')).anotar())).toEqual([403, 'NIVEL']);
      expect(await recusa((await oCurso(suporte(), 'Bia')).anotar())).toEqual([403, 'SO_LEITURA']);
      expect(await (await oCurso(c.presidente, 'Marina')).anotar()).toMatchObject({ repetido: false });
      expect(await vale('Bia')).toHaveLength(1);
    });

    it('desfazer: carimba a linha, a pessoa volta a faltar, e desfazer de novo não faz nada', async () => {
      await (await oCurso(c.gerente, 'Bia')).anotar();
      const g = await gaveta(c.gerente, 'Bia');
      const desfazer = () => s.equipe.desfazerCurso(c.gerente, banco.centro.id, g.curso.todos[0].id, { lojaId: banco.centro.id, versao: g.versao });
      expect(await desfazer()).toMatchObject({ feito: 'Desfeito.', repetido: false, gaveta: { topo: { tom: 'crit' } } });
      expect(await desfazer()).toMatchObject({ feito: 'Já estava desfeito.', repetido: true });
      expect(await vale('Bia')).toEqual([]);
      expect(await recusa(s.equipe.desfazerCurso(c.gerente, banco.centro.id, randomUUID(), { lojaId: banco.centro.id, versao: g.versao }))).toEqual([404, 'CURSO_NAO_ENCONTRADO']);
    });

    it('dois ao mesmo tempo: um grava, o outro é avisado; e sem a trilha nada fica', async () => {
      const a = await oCurso(c.gerente, 'Bia');
      const b = await oCurso(c.presidente, 'Bia', { dia: '2027-01-12' });
      expect(codigos(await juntas(a.anotar, b.anotar))).toEqual(['PESSOA_MUDOU', 'feito']);
      expect(await vale('Bia')).toHaveLength(1);

      const semTrilha = servicosDaEquipe(banco, { auditoria: banco.semTrilha });
      const { dto } = await oCurso(c.gerente, 'Rafael');
      await expect(semTrilha.equipe.anotarCurso(c.gerente, banco.centro.id, c.gente.Rafael, dto)).rejects.toThrow('falha de propósito');
      expect(await vale('Rafael')).toHaveLength(1); // o do desenho
    });

    // ─── Fora da comida ───────────────────────────────────────────────────

    it('tirar da comida hoje: só o dia, para qualquer um da lista, e no dia seguinte não vale mais', async () => {
      const tirar = (nome: string, pedido = randomUUID()) => s.equipe.tirarDaComida(c.gerente, banco.centro.id, c.gente[nome], { lojaId: banco.centro.id, pedido });
      const pedido = randomUUID();
      const r = await tirar('Téo', pedido);
      expect(r).toMatchObject({ feito: 'Anotado, sem o motivo. Vale só para hoje: amanhã, quem precisar anota de novo.', repetido: false });
      expect(r.gaveta!.hoje.fora!.frase).toBe('Fora da comida hoje, desde as 10:40. Quem anotou: Gil Gerente.');
      expect(await tirar('Téo', pedido)).toMatchObject({ repetido: true });
      expect(await tirar('Téo')).toMatchObject({ feito: 'Já estava anotado.', repetido: true });
      expect(await linha(c.gerente, 'Téo')).toMatchObject({ fora: true });
      // Vale também para quem é do mesmo nível: só protege.
      expect(await tirar('Marina')).toMatchObject({ repetido: false });

      const fora = r.gaveta!.hoje.fora!.id;
      const voltar = () => s.equipe.voltou(c.gerente, banco.centro.id, c.gente.Téo, { lojaId: banco.centro.id, fora });
      expect(await voltar()).toMatchObject({ feito: 'Téo voltou para a comida.', repetido: false, gaveta: { hoje: { fora: null } } });
      expect(await voltar()).toMatchObject({ feito: 'Téo já estava de volta.', repetido: true });

      jest.setSystemTime(new Date(AGORA.getTime() + 24 * 60 * 60_000));
      expect(await linha(c.gerente, 'Marina')).toMatchObject({ fora: false });
    });

    it('o motivo não tem onde ser escrito: nem no corpo, nem na tabela, nem na trilha', async () => {
      await s.equipe.tirarDaComida(c.gerente, banco.centro.id, c.gente.Bia, { lojaId: banco.centro.id, pedido: randomUUID() });
      expect(() => lerPelaPorta(ComPedidoDto, { lojaId: banco.centro.id, pedido: randomUUID(), motivo: 'gripe' })).toThrow();
      const curso = { lojaId: banco.centro.id, dia: HOJE, horas: 2, certificado: 'sim', versao: 'a'.repeat(24), pedido: randomUUID() };
      expect(lerPelaPorta(CursoDto, { ...curso, escola: 'Escola de Teste (EAD)' })).toMatchObject({ escola: 'Escola de Teste (EAD)' });
      for (const escola of ['Está com gripe', 'ferida na mão', 'Voltou da cirurgia', 'https://escola.exemplo.org.br']) expect(() => lerPelaPorta(CursoDto, { ...curso, escola })).toThrow();
      const textos = await q(
        `select column_name as c from information_schema.columns where table_schema = current_schema() and table_name = 'alimentos_fora_da_comida' and data_type in ('text', 'character varying', 'jsonb') order by 1`,
      );
      expect(textos.map((x) => x.c)).toEqual(['tirado_por_nome', 'voltou_por_nome']);
      expect((await banco.trilhaDaqui('fora_da_comida'))[0].detalhe).toEqual({ pessoa: 'Bia', dia: HOJE });
    });

    // ─── Mandar o curso ───────────────────────────────────────────────────

    it('mandar o curso: cada um recebe em Tarefas no próximo turno dele, e some quando o certificado é anotado', async () => {
      await turnoDe(banco, c.gente.Diego, banco.norte, '2027-01-21');
      await turnoDe(banco, c.gente.Luana, banco.norte, HOJE);
      const pedido = randomUUID();
      const mandar = (o: any = {}) =>
        s.equipe.mandarCurso(c.gerenteDoNorte, banco.norte.id, { lojaId: banco.norte.id, pessoas: [c.gente.Diego, c.gente.Luana], onde: CURSO_ONDE, prazo: '2027-01-30', pedido, ...o });
      expect(await mandar()).toEqual({ feito: 'Mandado para 2 pessoas: Diego e Luana. Aparece em Tarefas, no próximo turno de cada uma.', repetido: false });
      expect(await mandar()).toMatchObject({ repetido: true });
      await recusaDe(mandar({ prazo: '2027-01-29' }), 'PEDIDO_USADO');
      expect(await q(`select to_char(para_o_dia, 'YYYY-MM-DD') as dia from alimentos_mandado where colaborador_id = $1`, [c.gente.Diego])).toEqual([{ dia: '2027-01-21' }]);
      // A loja que não tinha o endereço passa a ter este.
      expect((await s.ajustes.ler(c.gerenteDoNorte, banco.norte.id)).cursoOnde).toBe(CURSO_ONDE);
      expect((await gaveta(c.gerenteDoNorte, 'Diego', banco.norte)).curso.mandado).toBe('Mandado em 19/01, para terminar até 30/01.');

      const [diego, luana] = [comoQuem(banco, c.gente.Diego, 'Diego', banco.norte), comoQuem(banco, c.gente.Luana, 'Luana', banco.norte)];
      expect((await s.paraMim.ler(luana)).curso).toEqual({ onde: CURSO_ONDE, texto: expect.stringMatching(/^Termine até 30\/01\. .*É hora de trabalho/) });
      expect((await s.paraMim.ler(diego)).curso).toBeNull(); // o turno dele é depois de amanhã
      jest.setSystemTime(new Date('2027-01-21T12:00:00Z'));
      expect((await s.paraMim.ler(diego)).curso).not.toBeNull();
      // Mandar de novo, para um turno que vem, não esconde o que já estava lá.
      await turnoDe(banco, c.gente.Diego, banco.norte, '2027-01-25');
      await q(`update escala_alocacao set data = '2027-01-24' where colaborador_id = $1 and data = '2027-01-21'`, [c.gente.Diego]);
      await mandar({ pessoas: [c.gente.Diego], pedido: randomUUID(), prazo: '2027-02-10' });
      expect((await s.paraMim.ler(diego)).curso!.texto).toMatch(/^Termine até 30\/01/);

      await (await oCurso(c.presidente, 'Diego', { dia: '2027-01-20', horas: 8 }, banco.norte)).anotar();
      expect((await s.paraMim.ler(diego)).curso).toBeNull();
      expect((await gaveta(c.gerenteDoNorte, 'Diego', banco.norte)).curso.mandado).toBeNull();
    });

    it('mandar o curso: endereço que não é endereço, prazo que passou e gente de outra loja são recusados antes de gravar', async () => {
      const mandar = (o: any) => s.equipe.mandarCurso(c.gerente, banco.centro.id, { lojaId: banco.centro.id, pessoas: [c.gente.Bia], onde: CURSO_ONDE, prazo: '2027-01-30', pedido: randomUUID(), ...o });
      for (const onde of ['curso', 'javascript:alert(1)', 'ftp://exemplo.org.br/x', 'https://quem:senha@exemplo.org.br/x', 'https://localhost/x']) await recusaDe(mandar({ onde }), 'ENDERECO_INVALIDO');
      await recusaDe(mandar({ prazo: '2027-01-18' }), 'DIA_FORA');
      await recusaDe(mandar({ prazo: '2028-03-01' }), 'DIA_FORA');
      await recusaDe(mandar({ pessoas: [c.gente.Bia, c.gente.Diego] }), 'PESSOA_NAO_ENCONTRADA');
      expect(await recusa(s.equipe.mandarCurso(suporte(), banco.centro.id, { lojaId: banco.centro.id, pessoas: [c.gente.Bia], onde: CURSO_ONDE, prazo: '2027-01-30', pedido: randomUUID() }))).toEqual([403, 'SO_LEITURA']);
      expect(await q(`select 1 from alimentos_mandado where tenant_id = $1`, [T])).toEqual([]);
    });

    // ─── De quem é, e até quando fica ─────────────────────────────────────

    it('a cópia que a pessoa pede traz o que a cozinha tem dela, e só dela', async () => {
      await (await oCurso(c.gerente, 'Bia', { certificado: 'nao', escola: 'Escola de Teste' })).anotar();
      await (await oCurso(c.gerente, 'Bia', { dia: '2027-01-12' })).anotar();
      const g = await gaveta(c.gerente, 'Bia');
      await s.equipe.desfazerCurso(c.gerente, banco.centro.id, g.curso.todos.find((x) => x.dia === '12/01/2027')!.id, { lojaId: banco.centro.id, versao: g.versao });
      const tirar = (nome: string) => s.equipe.tirarDaComida(c.gerente, banco.centro.id, c.gente[nome], { lojaId: banco.centro.id, pedido: randomUUID() });
      const r = await tirar('Bia');
      jest.setSystemTime(new Date(AGORA.getTime() + 2 * 60 * 60_000));
      await s.equipe.voltou(c.gerente, banco.centro.id, c.gente.Bia, { lojaId: banco.centro.id, fora: r.gaveta!.hoje.fora!.id });
      await tirar('Téo');
      await s.equipe.mandarCurso(c.gerente, banco.centro.id, { lojaId: banco.centro.id, pessoas: [c.gente.Bia, c.gente.Téo], onde: CURSO_ONDE, prazo: '2027-01-30', pedido: randomUUID() });
      expect(await lerDaCozinha(banco.db, T, c.gente.Bia, null)).toEqual({
        cursos: [{ forte: '15/01/2027', texto: 'Curso de manipulação de alimentos, 2 horas. Sem o certificado, Escola de Teste.' }],
        fora: [{ forte: '19/01/2027', texto: 'Fora da comida neste dia, até as 12:40. O Regem não guarda o motivo.' }],
        mandados: [{ forte: '19/01/2027', texto: 'O curso, para terminar até 30/01/2027.' }],
      });
      expect((await lerDaCozinha(banco.db, T, c.gente.Téo, null)).fora).toEqual([{ forte: '19/01/2027', texto: 'Fora da comida neste dia. O Regem não guarda o motivo.' }]);
      expect(await lerDaCozinha(banco.db, T2, c.gente.Bia, null)).toEqual({ cursos: [], fora: [], mandados: [] });
    });

    it('de quem saiu, sai sozinho cinco anos depois; de quem trabalha, nada sai', async () => {
      await s.equipe.mandarCurso(c.gerente, banco.centro.id, { lojaId: banco.centro.id, pessoas: [c.gente.Bia, c.gente.Téo], onde: CURSO_ONDE, prazo: '2027-01-30', pedido: randomUUID() });
      await s.equipe.tirarDaComida(c.gerente, banco.centro.id, c.gente.Téo, { lojaId: banco.centro.id, pedido: randomUUID() });
      await banco.saiu(c.gente.Téo, '2027-01-19');
      const doTeo = async () =>
        (await Promise.all(['sst_curso', 'alimentos_mandado', 'alimentos_fora_da_comida'].map((t) => q(`select count(*)::int as n from ${t} where colaborador_id = $1`, [c.gente.Téo])))).map(([l]) => l.n);
      const volta = (dia: string, auditoria: any = banco.auditoria) => new AlimentosLimpezaRotina(banco.db, auditoria).tirarOsAntigos(new Date(`${dia}T07:25:00Z`), T);
      expect(await volta('2032-01-19')).toEqual({ pessoas: 0, falharam: 0 });
      expect(await doTeo()).toEqual([1, 1, 1]);
      // Sem a linha na trilha, nada sai; e a volta seguinte tenta de novo.
      const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      expect(await volta('2032-01-20', banco.semTrilha)).toEqual({ pessoas: 0, falharam: 1 });
      expect(aviso.mock.calls[0][0]).toContain('falha de propósito');
      aviso.mockRestore();
      expect(await volta('2032-01-20')).toEqual({ pessoas: 1, falharam: 0 });
      expect(await doTeo()).toEqual([0, 0, 0]);
      expect((await banco.trilhaDaqui('expurgo'))[0].detalhe).toEqual({ pessoas: 1 });
      expect(await vale('Rafael')).toHaveLength(1);
      expect(await q(`select 1 from alimentos_mandado where colaborador_id = $1`, [c.gente.Bia])).toHaveLength(1);
      expect(await volta('2032-01-20')).toEqual({ pessoas: 0, falharam: 0 });
    });

    // ─── Desligada ────────────────────────────────────────────────────────

    it('desligada, nenhuma porta abre, e em Tarefas não aparece nada', async () => {
      await turnoDe(banco, c.gente.Luana, banco.norte, HOJE);
      await s.equipe.mandarCurso(c.gerenteDoNorte, banco.norte.id, { lojaId: banco.norte.id, pessoas: [c.gente.Luana], onde: CURSO_ONDE, prazo: '2027-01-30', pedido: randomUUID() });
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      try {
        const loja = { lojaId: banco.centro.id };
        const nada = banco.centro.id;
        for (const porta of [
          () => s.equipe.aba(c.presidente, null), () => s.equipe.pessoa(c.presidente, null, c.gente.Bia), () => s.equipe.cartaz(c.presidente, null), () => s.pasta.montar(c.presidente, null),
          () => s.equipe.tirarDaComida(c.gerente, nada, c.gente.Bia, { ...loja, pedido: randomUUID() }), () => s.equipe.mandarCurso(c.gerente, nada, { ...loja, pessoas: [c.gente.Bia], onde: CURSO_ONDE, prazo: HOJE, pedido: randomUUID() }),
          () => s.procedimentos.abrir(c.gerente, nada, 'higiene'), () => s.procedimentos.mandar(c.gerente, nada, 'higiene', { ...loja, pedido: randomUUID() }), () => s.pias.incluir(c.gerente, nada, { ...loja, nome: 'Pia' }),
          () => s.ajustes.ler(c.presidente, null), () => s.ajustes.funcoes(c.presidente), () => s.paraMim.li(comoQuem(banco, c.gente.Luana, 'Luana', banco.norte), { documento: randomUUID(), versao: 1 }),
        ])
          await recusaDe((async () => porta())(), 'ALIMENTOS_INDISPONIVEL');
        expect(await s.paraMim.ler(comoQuem(banco, c.gente.Luana, 'Luana', banco.norte))).toEqual({ curso: null, leituras: [] });
      } finally {
        process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      }
    });
  });
}
