import { randomInt, randomUUID } from 'node:crypto';
import { perfilPadrao } from '../../auth/permissoes';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { HOJE, LojaDeTeste, abrirALoja, codigo, em, insere, umServidor, umaNota } from './a-loja-de-teste.teste-spec';
import type { MudarCamerasDto } from './dto/cameras.dto';
import * as lida from './folha-lida';
import { IdDaLinha, LINHAS } from './folha.regras';
import type { FolhaNaTela } from './folha.service';
import { listaDoDesenho, noDesenho, pecasDoDesenho } from './prototipo.teste-spec';
import { semEspacos, textoDoPdf } from './texto-do-pdf.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A LOJA GUARDA com o banco (CD2): cada prazo lido de quem manda nele, a cópia de segurança e as notas por loja, o "conferi" pelo toque repetido,
// pelo cruzado e pelo que mudou no meio, e a folha que só o presidente vê.

export function provaDaFolha(url: () => string): void {
  describe('o que a loja guarda', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());
    beforeEach(async () => {
      await l.q(`update colaborador set perfil_acesso_id = null where tenant_id = $1`, [l.T]);
      await l.q(`update empresa set suporte_bloqueado = false, suporte_acesso_total = false where id = $1`, [l.T]);
      for (const t of ['instagram_mensagem', 'cardapio_config', 'vaga_pagina', 'contador', 'nota_fiscal', 'edge_status', 'ativacao', 'equipamento', 'dados_camera', 'dados_camera_loja', 'dados_ajuste', 'perfil_acesso'])
        await l.q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[l.T, l.OUTRA]]);
      // O registro da conferência não se apaga: só por fora, para o teste seguinte começar sem ele.
      await l.semTravas(async (c) => void (await c.query(`delete from dados_folha_conferida where tenant_id = $1`, [l.T])));
    });

    const ver = (u = l.paulo, agora = HOJE) => l.folha.ver(u, agora);
    const linha = (f: FolhaNaTela, id: IdDaLinha) => f.linhas.find((x) => x.id === id)!;
    const conferidas = () => l.q(`select id, dia::text as dia, por_id, por_nome, prazos from dados_folha_conferida where tenant_id = $1 order by ordem`, [l.T]);

    it('a empresa nova: as oito linhas, o que não existe dito como não existe, e a leitura não grava nada', async () => {
      const f = await ver();
      expect(f.linhas.map((x) => x.id)).toEqual(LINHAS);
      expect(f.linhas.filter((x) => x.tem).map((x) => x.id)).toEqual(['equipe']);
      expect(f).toMatchObject({
        hoje: '2027-05-19', situacao: 'nunca', faixa: { titulo: 'Leia e diga se está certa' }, conferida: null, aviso: null, deNovo: 'sexta, 19/05/2028',
        copias: ['Loja Centro', 'Loja Norte'].map((titulo) => ({ titulo, marca: 'Não tem', tom: 'neu' })),
        notas: ['Loja Centro', 'Loja Norte'].map((titulo) => ({ titulo, texto: 'Nenhuma nota em abril nem em maio', marca: 'Nenhuma' })),
      });
      expect([linha(f, 'conversas').ateQuando, linha(f, 'conversas').nota, linha(f, 'candidatos').ateQuando, linha(f, 'cameras').ateQuando, linha(f, 'notas').quemVe]).toEqual([
        'Sem prazo. Escolha em Delivery › WhatsApp, no botão Config', null, '12 meses', '30 dias, no combinado', 'Você e a contabilidade',
      ]);
      expect(f.visto).toMatch(/^[0-9a-f]{32}$/);
      expect(await conferidas()).toEqual([]);
    });

    it('cada prazo sai do ajuste que já vale: as conversas, os candidatos, o gravador, e o que nenhuma limpeza apaga', async () => {
      await insere(l.pool, 'cardapio_config', { tenant_id: l.T, unidade_id: l.CENTRO, token: randomUUID() });
      await insere(l.pool, 'cardapio_config', { tenant_id: l.T, unidade_id: l.NORTE, token: randomUUID(), wa_retencao_dias: 180 });
      await insere(l.pool, 'vaga_pagina', { tenant_id: l.T, unidade_id: l.NORTE, codigo: `norte-${randomInt(1e9)}`, guarda_meses: 6 });
      await insere(l.pool, 'instagram_mensagem', { tenant_id: l.T, ig_user_id: '1', igsid: '2', direcao: 'entrada', autor: 'cliente', texto: 'oi' });
      await insere(l.pool, 'contador', { tenant_id: l.T, nome: 'Rita Lopes', whatsapp: '5511900000001' });
      await l.cameras.mudar(
        l.paulo, null,
        { lojaId: l.NORTE, versao: 0, tem: true, cameras: [{ lugar: 'salao', pegaPorta: false }], quem: [], placas: [], guardaDias: 90, som: false, avisoDocumentoId: null } as MudarCamerasDto, HOJE,
      );
      const f = await ver();
      expect(linha(f, 'conversas')).toMatchObject({ tem: true, ateQuando: '6 meses. Você escolheu', nota: 'O Instagram fica sem prazo: o Regem ainda não apaga sozinho.' });
      expect(linha(f, 'candidatos').ateQuando).toBe('12 meses. Na Loja Norte, 6 meses');
      expect(linha(f, 'cameras')).toMatchObject({ tem: true, oQue: 'Salão', ateQuando: '30 dias. Na Loja Norte, ainda 90' });
      expect([linha(f, 'notas').quemVe, linha(f, 'negocio').tem, f.aviso]).toEqual(['Você e Rita, da contabilidade', true, 'Na Loja Norte, as imagens ainda ficam 90 dias.']);
      // A loja aumenta o combinado: a folha muda junto, sem ninguém digitar nada nela.
      await insere(l.pool, 'dados_ajuste', { tenant_id: l.T, guarda_imagem_dias: 60 });
      expect(linha(await ver(), 'cameras').ateQuando).toBe('60 dias. Na Loja Norte, ainda 90');
      // É uma folha para mostrar: nenhum telefone, e da contabilidade só o primeiro nome.
      expect(JSON.stringify(f)).not.toMatch(/Lopes|5511900000001/);
    });

    it('quem vê: os perfis que alguém usa, pelo nome que a loja deu; e o suporte da DMS, do jeito que o presidente deixou', async () => {
      const daNoite = await insere(l.pool, 'perfil_acesso', { tenant_id: l.T, nome: 'Caixa da noite', nivel: 'execucao', permissoes: { pdv: true } });
      const deQuemSaiu = await insere(l.pool, 'perfil_acesso', { tenant_id: l.T, nome: 'Só de quem saiu', nivel: 'supervisao', permissoes: { cadastros: true, pdv: true } });
      await l.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [await l.equipe('Ivo Luz', l.CENTRO), daNoite.id]);
      await l.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [await l.equipe('Téo Lins', l.CENTRO, { saiu: true }), deQuemSaiu.id]);
      const [presidente, gerente] = [perfilPadrao('presidente').nome, perfilPadrao('gerente').nome];
      const f = await ver();
      expect(linha(f, 'clientes').perfis).toEqual([presidente, gerente, 'Caixa da noite']);
      expect([linha(f, 'equipe').perfis, linha(f, 'cameras').perfis]).toEqual([[presidente, gerente], []]);
      expect(f.suporte.texto).toContain('vê o que um gerente vê, menos candidatos e contratação');
      await l.q(`update empresa set suporte_acesso_total = true where id = $1`, [l.T]);
      expect((await ver()).suporte.texto).toContain('acesso total está liberado');
      await l.q(`update empresa set suporte_bloqueado = true where id = $1`, [l.T]);
      expect((await ver()).suporte.texto).toBe('O suporte da DMS está bloqueado nesta empresa: não abre nada.');
    });

    describe('a cópia de segurança e as notas, uma linha por loja', () => {
      const servidor = (tenantId: string, unidadeId: string | null, copia: Date) => umServidor(l, tenantId, unidadeId, copia);

      it('a boa e a parada saem com as palavras do protótipo; o computador sem loja marcada ganha a linha dele', async () => {
        const COPIA = noDesenho<Record<'centro' | 'norte', [string, string]>>('COPIA');
        await servidor(l.T, l.CENTRO, em(...COPIA.centro));
        await servidor(l.T, l.NORTE, em(...COPIA.norte));
        const doDesenho = listaDoDesenho(pecasDoDesenho('renderGuarda', { 'k-loja': 'norte' })['g-copia']);
        expect((await ver()).copias!.map(({ id: _, ...x }) => x)).toEqual(doDesenho);
        await servidor(l.T, null, em('2027-05-19', '02:10'));
        expect((await ver()).copias!.slice(2)).toMatchObject([{ titulo: 'Computador sem loja marcada', texto: 'Hoje, às 02:10. Conferida', marca: 'Boa' }]);
        // Sem notícia há um dia: a cópia de ontem não vira "boa" só porque a data é recente.
        await l.q(`delete from edge_status where tenant_id = $1 and unidade_id is null`, [l.T]);
        await l.q(`update edge_status set recebido_em = $2, saude = jsonb_set(saude, '{fimDeCicloEm}', to_jsonb($3::text)) where unidade_id = $1`, [l.CENTRO, em('2027-05-18', '23:50'), em('2027-05-18', '23:50').toISOString()]);
        expect((await ver()).copias![0]).toMatchObject({ titulo: 'Loja Centro', tom: expect.not.stringMatching('ok') });
      });

      it('as notas do mês passado e deste, no relógio de cada loja; a recusada e a de teste não contam, e a sem loja aparece', async () => {
        let numero = randomInt(1, 1e8);
        const nota = (unidadeId: string | null, emitida: Date, d: Record<string, unknown> = {}, tenantId = l.T) => umaNota(l, ++numero, unidadeId, emitida, d, tenantId);
        const textos = async (u = l.paulo) => (await ver(u)).notas!.map((x) => [x.titulo, x.texto, x.marca]);
        await l.q(`update unidade set timezone = 'America/Rio_Branco' where id = $1`, [l.NORTE]);
        try {
          await nota(l.CENTRO, em('2027-04-30', '23:30'));
          await nota(l.CENTRO, em('2027-04-10', '12:00'), { status: 'cancelada' });
          await nota(l.CENTRO, em('2027-05-01', '00:30'));
          // Meia-noite e meia em São Paulo ainda é 30 de abril no Acre.
          await nota(l.NORTE, em('2027-05-01', '00:30'));
          for (const d of [{ status: 'rejeitada' }, { status: 'pendente' }, { simulada: true }]) await nota(l.CENTRO, em('2027-05-10', '12:00'), d);
          await nota(l.CENTRO, em('2027-03-31', '23:00'));
          expect(await textos()).toEqual([
            ['Loja Centro', 'Abril: 2 notas. Maio, até agora: 1 nota', 'Guardadas'], ['Loja Norte', 'Abril: 1 nota. Maio, até agora: 0 notas', 'Guardadas'],
          ]);
          await nota(null, em('2027-05-02', '12:00'), { xml: null });
          expect((await textos()).slice(2)).toEqual([['Notas sem loja marcada', 'Abril: 0 notas. Maio, até agora: 1 nota', '1 sem o arquivo']]);
          // Na empresa de uma loja só, a nota e o computador sem loja são dela.
          await nota(null, em('2027-05-02', '12:00'), {}, l.OUTRA);
          await servidor(l.OUTRA, null, em('2027-05-18', '23:40'));
          expect(await textos(l.vizinho)).toEqual([['Loja da outra', 'Abril: 0 notas. Maio, até agora: 1 nota', 'Guardadas']]);
          expect((await ver(l.vizinho)).copias).toMatchObject([{ titulo: 'Loja da outra', texto: 'Ontem, às 23:40. Conferida', marca: 'Boa' }]);
        } finally {
          await l.q(`update unidade set timezone = 'America/Sao_Paulo' where id = $1`, [l.NORTE]);
        }
      });

      it('uma delas que não respondeu não derruba a folha, e não vira "não tem"', async () => {
        const [copias, notas] = [jest.spyOn(lida, 'lerCopias'), jest.spyOn(lida, 'lerNotas')];
        try {
          copias.mockRejectedValueOnce(Object.assign(new Error('demorou'), { code: '57014' }));
          const semACopia = await ver();
          expect([semACopia.copias, semACopia.notas!.length, semACopia.linhas.length]).toEqual([null, 2, 8]);
          notas.mockRejectedValueOnce(Object.assign(new Error('demorou'), { code: '57014' }));
          const semAsNotas = await ver();
          expect([semAsNotas.copias!.length, semAsNotas.notas]).toEqual([2, null]);
        } finally {
          copias.mockRestore();
          notas.mockRestore();
        }
      });
    });

    it('à conversa com o Mister, a folha vai sem nome nenhum, e a cópia, só da loja perguntada', async () => {
      await insere(l.pool, 'contador', { tenant_id: l.T, nome: 'Rita Lopes', whatsapp: '5511900000001' });
      await umServidor(l, l.T, l.CENTRO, em('2027-05-19', '02:10'));
      await l.folha.conferir(l.paulo, { visto: (await ver()).visto }, HOJE);
      const [tela, conversa] = [await ver(), await l.folha.semNomes(l.paulo, HOJE)];
      expect(JSON.stringify(tela)).toMatch(/Rita/);
      expect(JSON.stringify(conversa)).not.toMatch(/Rita|Lopes|Paulo|Reis/);
      expect(conversa).toMatchObject({ hoje: '2027-05-19', situacao: 'em_dia', faixa: tela.faixa, suporte: tela.suporte, aviso: tela.aviso });
      // Fora o nome da contabilidade, é a mesma folha.
      const semQuemVe = (f: Pick<FolhaNaTela, 'linhas'>) => f.linhas.map(({ quemVe: _, ...x }) => x);
      expect(semQuemVe(conversa)).toEqual(semQuemVe(tela));
      expect(conversa.linhas.find((x) => x.id === 'notas')!.quemVe).toBe('Você e a contabilidade');

      expect(await l.folha.copias(l.paulo, null, HOJE)).toEqual(tela.copias);
      expect(await l.folha.copias(l.paulo, l.CENTRO, HOJE)).toEqual(tela.copias!.filter((c) => c.titulo === 'Loja Centro'));
      for (const u of [l.marina, l.suporte]) {
        for (const chamada of [() => l.folha.semNomes(u, HOJE), () => l.folha.copias(u, l.CENTRO, HOJE)]) await expect(chamada()).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      }
    });

    describe('"Conferi, está certo"', () => {
      it('guarda quem, o dia e só os prazos daquele dia; o toque repetido encontra o que já ficou; outra pessoa confere a dela', async () => {
        const { visto } = await ver();
        await expect(l.folha.conferir(l.paulo, { visto }, HOJE)).resolves.toEqual({ dia: '19/05/2027', deNovo: 'sexta, 19/05/2028' });
        await expect(l.folha.conferir(l.paulo, { visto }, new Date(HOJE.getTime() + 60_000))).resolves.toEqual({ dia: '19/05/2027', deNovo: 'sexta, 19/05/2028' });
        const [so, ...outras] = await conferidas();
        expect(outras).toEqual([]);
        expect(so).toMatchObject({ dia: '2027-05-19', por_id: l.paulo.colaboradorId, por_nome: 'Paulo Reis' });
        expect(Object.keys(so.prazos).sort()).toEqual([...LINHAS].sort());
        expect(so.prazos.cameras).toBe('30 dias, no combinado');
        expect(await l.trilha(so.id)).toEqual([{ acao: 'dados.folha', tipo: 'lgpd', actor_id: l.paulo.colaboradorId, actor_perfil: 'presidente', unidade_id: null, detalhe: { dia: '2027-05-19' } }]);
        expect(await ver()).toMatchObject({ situacao: 'em_dia', faixa: { titulo: 'Conferida em 19/05/2027' }, conferida: { dia: '19/05/2027', quem: 'Você' } });
        expect((await ver(l.sonia)).conferida).toEqual({ dia: '19/05/2027', quem: 'Paulo' });
        await l.folha.conferir(l.sonia, { visto }, HOJE);
        expect((await conferidas()).map((x) => x.por_nome)).toEqual(['Paulo Reis', 'Sônia Prado']);
        // Um ano depois ela pede de novo.
        expect(await ver(l.paulo, em('2028-05-10', '09:00'))).toMatchObject({ situacao: 'conferir', faixa: { titulo: 'Confira até sexta, 19/05' } });
      });

      it('um prazo que mudou enquanto a pessoa lia: nada é gravado, e ela lê a de agora', async () => {
        const { visto } = await ver();
        await insere(l.pool, 'dados_ajuste', { tenant_id: l.T, guarda_imagem_dias: 60 });
        await expect(l.folha.conferir(l.paulo, { visto }, HOJE)).rejects.toMatchObject(codigo('MUDOU'));
        expect(await conferidas()).toEqual([]);
        await l.folha.conferir(l.paulo, { visto: (await ver()).visto }, HOJE);
        expect((await conferidas())[0].prazos.cameras).toBe('60 dias, no combinado');
      });

      it('dois toques juntos gravam uma vez só', async () => {
        const { visto } = await ver();
        const toque = () => l.folha.conferir(l.paulo, { visto }, HOJE);
        const r = await l.juntas(['select 1 from empresa where id = $1 for no key update', [l.T]], toque, toque);
        expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
        const todas = await conferidas();
        expect([todas.length, (await l.trilha(todas[0].id)).length]).toEqual([1, 1]);
      });
    });

    it('só o presidente e o C&O: a gerência e o suporte não leem, não conferem e não baixam', async () => {
      const { visto } = await ver();
      for (const u of [l.marina, l.suporte]) {
        for (const chamada of [() => ver(u), () => l.folha.conferir(u, { visto }, HOJE), () => l.folha.pdf(u, HOJE)]) await expect(chamada()).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      }
      expect(await conferidas()).toEqual([]);
      expect((await ver(l.sonia)).linhas).toHaveLength(8);
    });

    it('a folha em PDF diz tudo, para quem não está na tela: sem "você", com quem conferiu e com o que não sai', async () => {
      await insere(l.pool, 'contador', { tenant_id: l.T, nome: 'Rita Lopes', whatsapp: '5511900000001' });
      const antes = textoDoPdf((await l.folha.pdf(l.paulo, HOJE)).bytes);
      expect(antes).toContain(semEspacos('Ainda não foi conferida.'));
      await l.folha.conferir(l.paulo, { visto: (await ver()).visto }, HOJE);
      const papel = await l.folha.pdf(l.sonia, HOJE);
      expect([papel.nome, papel.mime]).toEqual(['o-que-a-loja-guarda.pdf', 'application/pdf']);
      const texto = textoDoPdf(papel.bytes);
      for (const t of [
        'Teste dados', 'Tirada em 19/05/2027. Conferida em 19/05/2027 por Paulo.', 'Fornecedores e quem ajuda a loja', 'O presidente e Rita, da contabilidade', 'Sem prazo escolhido', 'Quem cada loja escolheu', 'Quem mais vê',
        'O suporte da DMS', 'O CPF na nota fiscal. A lei manda guardar.', 'Não há nada guardado',
      ]) expect(texto).toContain(semEspacos(t));
      expect(texto).not.toMatch(/[Vv]ocê|Lopes|undefined|null/);
    });

    it('com a separação por empresa ligada no banco, a folha lê e grava só o que é dela', async () => {
      await comEmpresaNoBanco(l.T, async () => {
        const f = await l.comBarreira.folha.ver(l.paulo, HOJE);
        expect([f.linhas.filter((x) => x.tem).map((x) => x.id), f.copias!.length, f.notas!.length]).toEqual([['equipe'], 2, 2]);
        await expect(l.comBarreira.folha.conferir(l.paulo, { visto: f.visto }, HOJE)).resolves.toMatchObject({ dia: '19/05/2027' });
      });
      await comEmpresaNoBanco(l.OUTRA, async () => {
        const f = await l.comBarreira.folha.ver(l.paulo, HOJE);
        expect([f.linhas.some((x) => x.tem), f.copias, f.notas, f.conferida]).toEqual([false, [], [], null]);
      });
    });
  });
}
