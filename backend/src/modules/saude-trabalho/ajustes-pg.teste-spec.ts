import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { servicoDaEquipe } from './acidente-pg.teste-spec';
import { codigos, recusou, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { AJUSTES_DE_FABRICA, DE_FABRICA } from './regras-da-saude';
import { SaudeTrabalhoAjustesService } from './saude-trabalho-ajustes.service';
import { SaudeTrabalhoGruposService } from './saude-trabalho-grupos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O PRESIDENTE DIZ: o grupo de cada função, o que cada grupo pede, os ajustes da empresa e a clínica de cada loja.

export function provaDosAjustes(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const ajustes = (db: any = banco.db, trilha = banco.auditoria) => new SaudeTrabalhoAjustesService(db, trilha);
  const grupos = (db: any = banco.db, trilha = banco.auditoria) => new SaudeTrabalhoGruposService(db, trilha);

  describe('os ajustes', () => {
    it('sem ninguém mexer, os de fábrica; muda só o que veio, e a rede que repete não grava de novo', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const lido = await ajustes().ler(p);
      expect(lido.valores).toEqual(AJUSTES_DE_FABRICA);
      const antes = await banco.naTrilha('ajustes');
      const corpo = { versao: lido.versao, lembrar: true, avisar: '30_7' };
      const r = await ajustes().salvar(p, corpo);
      expect([r.repetido, r.ajustes.valores]).toEqual([false, { ...AJUSTES_DE_FABRICA, lembrar: true, avisar: '30_7' }]);
      expect((await banco.trilha('ajustes'))[0].detalhe).toEqual({ de: { lembrar: false, avisar: '45_15_3' }, para: { lembrar: true, avisar: '30_7' } });
      // A mesma gravação chega de novo, com a versão velha: já está assim.
      expect((await ajustes().salvar(p, corpo)).repetido).toBe(true);
      expect(await banco.naTrilha('ajustes')).toBe(antes + 1);
      expect((await q(`select lembrar, avisar, atualizado_por_nome as quem from sst_ajuste where tenant_id = $1`, [T]))[0]).toEqual({ lembrar: true, avisar: '30_7', quem: 'Paula Presidente' });
    });

    it('os da loja e do acidente: nascem ligados, cada um muda sozinho, e o canal aceita ficar vazio de novo', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      let { versao } = await ajustes().ler(p);
      for (const muda of [{ maquinaSoTreinado: false }, { lembrarPausa: false }, { gerenteVeAcidentes: false }, { segurarPressa: false }, { canalDenuncia: 'canal.example/bar-do-teste' }, { canalDenuncia: null }]) {
        const antes = (await ajustes().ler(p)).valores;
        const r = await ajustes().salvar(p, { versao, ...muda });
        expect([r.repetido, r.ajustes.valores]).toEqual([false, { ...antes, ...muda }]);
        versao = r.ajustes.versao;
      }
      for (const canalDenuncia of ['x', ' com espaço', 'a<b>c', 7]) expect((await recusou(ajustes().salvar(p, { versao, canalDenuncia })))[1]).toBe('CORPO_INVALIDO');
    });

    it('o prazo de comunicar um acidente nasce ligado, e se muda no Mister: aqui só se lê', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const lido = async () => (await ajustes().ler(p)).prazoDoAcidente;
      const onde = { texto: 'Mister › Avisos e relatórios', rota: '/mister?parte=avisos' };
      expect(await lido()).toEqual({ texto: 'Ligado', onde });
      await banco.novo('mister_aviso_regra', { tenant_id: T2, tipo: 'saude_acidente', ligado: false });
      await banco.novo('mister_aviso_regra', { tenant_id: T, tipo: 'saude_lembrete', ligado: false });
      expect(await lido()).toEqual({ texto: 'Ligado', onde });
      await banco.novo('mister_aviso_regra', { tenant_id: T, tipo: 'saude_acidente', ligado: false });
      expect(await lido()).toEqual({ texto: 'Desligado', onde });
    });

    it('dois aparelhos com a mesma tela aberta: vale o primeiro, e o segundo recebe como ficou, sem gravar por cima', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const { versao } = await ajustes().ler(p);
      const r = await banco.juntas(() => ajustes().salvar(p, { versao, maquinas: 'dois_anos' }), () => ajustes().salvar(p, { versao, maquinas: 'quando_mudar' }));
      expect(codigos(r)).toEqual(['AJUSTES_MUDARAM', 'feito']);
      const perdeu = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
      expect(perdeu.reason.getResponse().details.ajustes).toEqual(await ajustes().ler(p));
    });

    it('o que não é ajuste, o valor de fora e quem não é o presidente: nada é gravado', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const g = await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro);
      const { versao } = await ajustes().ler(p);
      const recusas = [
        [{ versao }, 'Diga ao menos um ajuste.'], [{ versao, guardarAnos: 1 }, 'guardarAnos: um destes: 2, 5, 20.'], [{ versao, lembrar: null }, 'lembrar: sim ou não.'],
        [{ versao, guardaOLaudo: true }, 'Campo que a tela não manda: "guardaOLaudo".'],
      ] as const;
      for (const [corpo, frase] of recusas) expect(await recusou(ajustes().salvar(p, corpo))).toEqual([400, 'CORPO_INVALIDO', frase]);
      expect((await recusou(ajustes().ler(g)))[0]).toBe(403);
      expect((await recusou(ajustes().salvar(g, { versao, lembrar: true })))[0]).toBe(403);
      await expect(ajustes(banco.db, banco.semTrilha).salvar(p, { versao, lembrar: true })).rejects.toThrow('falha de propósito');
      expect(await q(`select 1 from sst_ajuste where tenant_id = $1`, [T])).toEqual([]);
    });
  });

  describe('a clínica de cada loja', () => {
    const corpo = (versao: string, x: Record<string, unknown> = {}) => ({ versao, nome: 'Clínica Boa Saúde do Trabalho', telefone: '(21) 3333-4444', email: null, ...x });

    it('uma por loja, com o telefone pronto para o WhatsApp; a de uma não muda a da outra', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const ler = async () => (await ajustes().ler(p)).clinicas;
      const antes = await ler();
      expect(antes.map((c) => [c.nomeDaLoja, c.clinica])).toEqual([['Loja Centro', null], ['Loja Norte', null]]);
      const r = await ajustes().salvarClinica(p, banco.centro.id, corpo(antes[0].versao));
      expect([r.repetido, r.clinica.clinica]).toEqual([false, { nome: 'Clínica Boa Saúde do Trabalho', telefone: '552133334444', email: null }]);
      expect((await ajustes().salvarClinica(p, banco.centro.id, corpo(antes[0].versao))).repetido).toBe(true);
      const depois = await ler();
      expect(depois.map((c) => c.clinica?.nome ?? null)).toEqual(['Clínica Boa Saúde do Trabalho', null]);
      // Quem abriu antes da mudança não grava por cima dela.
      expect((await recusou(ajustes().salvarClinica(p, banco.centro.id, corpo(antes[0].versao, { nome: 'Outra' })))).slice(0, 2)).toEqual([409, 'CLINICA_MUDOU']);
      await ajustes().salvarClinica(p, banco.centro.id, corpo(depois[0].versao, { nome: 'Outra', telefone: null, email: 'agenda@clinica.exemplo.br' }));
      expect((await banco.trilha('clinica')).slice(0, 2)).toEqual([
        {
          detalhe: { loja: 'Loja Centro', clinica: 'Outra', era: 'Clínica Boa Saúde do Trabalho', contato: 'tirou o WhatsApp e pôs o e-mail' }, de: null, loja: banco.centro.id,
        },
        { detalhe: { loja: 'Loja Centro', clinica: 'Clínica Boa Saúde do Trabalho', contato: 'pôs o WhatsApp' }, de: null, loja: banco.centro.id },
      ]);
    });

    it('mudou só o contato: a trilha diz que ele mudou, e nunca o número nem o e-mail', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const mudar = async (x: Record<string, unknown>) => {
        const { versao } = (await ajustes().ler(p)).clinicas[0];
        await ajustes().salvarClinica(p, banco.centro.id, corpo(versao, { email: 'agenda@clinica.exemplo.br', ...x }));
        return (await banco.trilha('clinica'))[0].detalhe.contato;
      };
      expect(await mudar({})).toBe('pôs o WhatsApp e pôs o e-mail');
      expect(await mudar({ telefone: '(21) 97777-6666' })).toBe('mudou o WhatsApp');
      expect(await mudar({ telefone: '(21) 97777-6666', email: 'outra@clinica.exemplo.br' })).toBe('mudou o e-mail');
      expect(await mudar({ telefone: '(21) 97777-6666', email: 'outra@clinica.exemplo.br', nome: 'Outra' })).toBeUndefined();
      const tudo = semSorteio((await q(`select detalhe from audit_log where tenant_id = $1 and acao = 'saude_trabalho_clinica'`, [T])).map((l: any) => l.detalhe));
      expect(tudo).not.toMatch(/7777|3333|@/);
    });

    it('sem um contato que funcione, ou para uma loja que não é da empresa: nada é gravado', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const { versao } = (await ajustes().ler(p)).clinicas[0];
      const deFora = await banco.novo('unidade', { tenant_id: T2, nome: 'Loja de Outra Empresa' });
      const salvar = (x: Record<string, unknown>, loja = banco.centro.id) => recusou(ajustes().salvarClinica(p, loja, corpo(versao, x)));
      expect((await salvar({ telefone: null }))[1]).toBe('CONTATO_FALTA');
      expect((await salvar({ telefone: '3333' }))[1]).toBe('TELEFONE_INVALIDO');
      expect((await salvar({ email: 'sem arroba' }))[1]).toBe('EMAIL_INVALIDO');
      for (const loja of [deFora, randomUUID(), 'x']) expect(await salvar({}, loja)).toEqual([404, 'LOJA_NAO_ENCONTRADA', 'Esta loja não está mais no cadastro.']);
      expect(await q(`select 1 from sst_clinica`)).toEqual([]);
    });
  });

  describe('o grupo de cada função', () => {
    it('as que têm gente e ninguém disse vêm primeiro; dizer várias de uma vez tira da falta, e repetir não grava de novo', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      for (const [nome, funcao] of [['Bia', 'Barman'], ['Rui', 'Barman'], ['Téo', 'Pizzaiolo']]) await banco.pessoa(T, nome, banco.centro, { funcao });
      const [barman, pizzaiolo] = [await banco.funcao(T, 'Barman'), await banco.funcao(T, 'Pizzaiolo')];
      const primeiras = async () => (await grupos().ler(p)).funcoes.slice(0, 2).map((f) => [f.nome, f.grupo, f.pessoas]);
      expect(await primeiras()).toEqual([['Barman', null, 2], ['Pizzaiolo', null, 1]]);
      const lista = async () => (await servicoDaEquipe(banco).lista(p, null, {})).pede.map((x) => `${x.titulo} | ${x.texto}`);
      expect(await lista()).toContain('Falta dizer o grupo de 2 funções | Barman e Pizzaiolo. É ele que diz o exame, os treinos e o equipamento');

      const corpo = { funcoes: [{ id: barman, grupo: 'salao' }, { id: pizzaiolo.toUpperCase(), grupo: 'cozinha' }] };
      const antes = await banco.naTrilha('funcoes');
      const r = await grupos().dizerOGrupo(p, corpo);
      expect([r.gravadas, r.repetido, r.funcoes.find((f) => f.id === barman)!.grupo]).toEqual([2, false, 'salao']);
      expect((await lista()).join()).not.toContain('grupo');
      expect((await grupos().dizerOGrupo(p, corpo)).repetido).toBe(true);
      await grupos().dizerOGrupo(p, { funcoes: [{ id: barman, grupo: 'cozinha' }] });
      expect((await banco.trilha('funcoes')).slice(0, 2).map((x) => x.detalhe)).toEqual([
        { quantas: 1, funcoes: ['Barman: de Caixa e salão para Cozinha e chapa'] }, { quantas: 2, funcoes: ['Barman: Caixa e salão', 'Pizzaiolo: Cozinha e chapa'] },
      ]);
      expect(await banco.naTrilha('funcoes')).toBe(antes + 2);
    });

    it('uma que não serve segura todas: a de outra empresa, a excluída, a repetida e o grupo que não existe', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const boa = await banco.funcao(T, 'Barman');
      const excluida = await banco.novo('funcao', { tenant_id: T, nome: 'Copeiro', categoria: 'execucao', deleted_at: '2026-01-01T12:00:00Z' });
      const daOutra = await banco.funcao(T2, 'Barman');
      const dizer = (...funcoes: object[]) => recusou(grupos().dizerOGrupo(p, { funcoes: [{ id: boa, grupo: 'salao' }, ...funcoes] }));
      for (const id of [daOutra, excluida, randomUUID()]) expect((await dizer({ id, grupo: 'salao' })).slice(0, 2)).toEqual([404, 'FUNCAO_NAO_ENCONTRADA']);
      expect(await dizer({ id: boa, grupo: 'cozinha' })).toEqual([400, 'CORPO_INVALIDO', 'funcoes: cada linha uma vez só.']);
      expect(await dizer({ id: randomUUID(), grupo: 'copa' })).toEqual([400, 'CORPO_INVALIDO', 'grupo: um destes: cozinha, limpeza, moto, salao.']);
      expect(await dizer({ id: randomUUID(), grupo: 'moto', risco: 'alto' })).toEqual([400, 'CORPO_INVALIDO', 'Campo que a tela não manda: "risco".']);
      expect(await q(`select 1 from sst_funcao_grupo where funcao_id = $1`, [boa])).toEqual([]);
    });
  });

  describe('o que cada grupo pede', () => {
    it('muda o prazo, as máquinas e o equipamento, e a lista passa a contar por ele, com a origem nova', async () => {
      const { presidente: p, gente } = await banco.equipeDoDesenho();
      const cozinha = (await grupos().ler(p)).grupos[0];
      expect(cozinha).toMatchObject({ grupo: 'cozinha', nome: 'Cozinha e chapa', meses: 12, origem: 'seguro', mesesSemPrograma: 12, maquinas: [], equipamento: DE_FABRICA.cozinha.equipamento });
      const corpo = { versao: cozinha.versao, meses: 6, origem: 'programa', maquinas: ['serra_fita', 'moedor'], equipamento: ['Luva térmica', 'Avental', 'Touca'] };
      const r = await grupos().mudar(p, 'cozinha', corpo);
      // As máquinas ficam sempre na mesma ordem, venham como vierem.
      expect([r.repetido, r.grupo]).toMatchObject([false, { meses: 6, origem: 'programa', maquinas: ['moedor', 'serra_fita'], equipamento: ['Luva térmica', 'Avental', 'Touca'] }]);
      expect((await grupos().mudar(p, 'cozinha', { ...corpo, maquinas: ['moedor', 'serra_fita'] })).repetido).toBe(true);

      const servico = servicoDaEquipe(banco);
      const naLista = (await servico.lista(p, null, {})).cadaFuncao[0];
      expect(naLista).toMatchObject({ selo: 'Exame a cada 6 meses', deOnde: 'Do programa de riscos', maquinas: ['Moedor de carne', 'Serra fita'], equipamento: ['Luva térmica', 'Avental', 'Touca'] });
      const bia = await servico.gaveta(p, null, gente.bia);
      expect(bia.equipamento.map((l) => l.titulo)).toContain('Touca');
      expect(bia.exame.dados.find((d) => d.rotulo === 'De quanto em quanto tempo')).toMatchObject({ valor: 'A cada 6 meses', sub: 'Pelo programa de riscos, para cozinha e chapa' });
      expect((await banco.trilha('grupo'))[0].detalhe).toEqual({
        grupo: 'Cozinha e chapa', de: { meses: 12, origem: 'seguro', maquinas: '', equipamento: 'Luva térmica, Avental, Bota antiderrapante' },
        para: { meses: 6, origem: 'programa', maquinas: 'moedor, serra_fita', equipamento: 'Luva térmica, Avental, Touca' },
      });
    });

    it('sem o programa de riscos, o prazo não passa do mais seguro; com ele, vai até os 2 anos da norma', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const de = async (g: string) => {
        const x = (await grupos().ler(p)).grupos.find((y) => y.grupo === g)!;
        return { versao: x.versao, meses: x.meses, origem: x.origem, maquinas: x.maquinas, equipamento: x.equipamento };
      };
      expect(await recusou(grupos().mudar(p, 'cozinha', { ...(await de('cozinha')), meses: 24 }))).toEqual([
        400, 'PRAZO_SEM_PROGRAMA', 'Sem o programa de riscos, o exame de Cozinha e chapa é todo ano, ou antes. Mais tempo que isso, só se o programa disser.',
      ]);
      expect((await grupos().mudar(p, 'cozinha', { ...(await de('cozinha')), meses: 24, origem: 'programa' })).grupo.meses).toBe(24);
      expect((await grupos().mudar(p, 'limpeza', { ...(await de('limpeza')), meses: 6 })).grupo).toMatchObject({ meses: 6, origem: 'seguro' });
      expect((await recusou(grupos().mudar(p, 'cozinha', { ...(await de('cozinha')), meses: 25 })))[2]).toContain('A norma não deixa passar de 2 anos.');
      expect(await recusou(grupos().mudar(p, 'salao', { ...(await de('salao')), equipamento: ['Sapato antiderrapante', 'sapato  Antiderrapante'] }))).toEqual([
        400, 'PECA_REPETIDA', '"sapato  Antiderrapante" está duas vezes na lista.',
      ]);
      expect((await recusou(grupos().mudar(p, 'copa', await de('salao'))))[1]).toBe('GRUPO_NAO_ENCONTRADO');
    });

    it('dois aparelhos: vale o primeiro; e a trilha que falha desfaz tudo', async () => {
      const p = await banco.usuario(T, 'Paula Presidente', 'presidente', null);
      const { versao, origem, maquinas, equipamento } = (await grupos().ler(p)).grupos[1];
      const corpo = (meses: number) => ({ versao, meses, origem, maquinas, equipamento });
      await expect(grupos(banco.db, banco.semTrilha).mudar(p, 'limpeza', corpo(6))).rejects.toThrow('falha de propósito');
      expect(await q(`select 1 from sst_grupo where tenant_id = $1`, [T])).toEqual([]);
      expect(codigos(await banco.juntas(() => grupos().mudar(p, 'limpeza', corpo(6)), () => grupos().mudar(p, 'limpeza', corpo(3))))).toEqual(['GRUPO_MUDOU', 'feito']);
    });

    it('o gerente e a peça desligada não chegam ao banco', async () => {
      const g = await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro);
      const nenhum = new Proxy({}, { get: () => { throw new Error('leu o banco'); } });
      const [a, b] = [ajustes(nenhum), grupos(nenhum)];
      const portas = (u: any) => [
        () => a.ler(u), () => a.salvar(u, {}), () => a.salvarClinica(u, banco.centro.id, {}), () => b.ler(u), () => b.dizerOGrupo(u, {}), () => b.mudar(u, 'cozinha', {}),
      ];
      for (const porta of portas(g)) expect((await recusou(porta))[0]).toBe(403);
      delete process.env.SAUDE_E_SEGURANCA;
      try {
        for (const porta of portas({ ...g, categoria: 'presidente' })) expect((await recusou(porta)).slice(0, 2)).toEqual([409, 'SAUDE_INDISPONIVEL']);
      } finally {
        process.env.SAUDE_E_SEGURANCA = '1';
      }
    });
  });
}
