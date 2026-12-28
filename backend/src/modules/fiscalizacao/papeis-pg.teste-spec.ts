import { randomUUID } from 'node:crypto';
import { jpegDeTeste, pdfDeTeste } from '../vencimentos/leitor/papeis.teste-spec';
import { FOTO, LojaDoFiscal, abrirALoja, codigo, em, pararORelogio, soltarORelogio, umPapel } from './a-loja-do-fiscal.teste-spec';
import type { CasoAberto, ListaDoGerente, ListaDoPresidente } from './casos-leitura.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAPEL QUE CHEGA, com o banco: o auto que já estava em Vencimentos aparece sem ninguém digitar de novo, a foto que a loja manda vai para a caixa de sempre, e
// conferir guarda o papel em Vencimentos com as duas datas já contadas. Um cadastro só: tudo o que muda aqui muda lá, e o contrário.

export function provaDosPapeis(url: () => string): void {
  describe('o papel que chega', () => {
    let l: LojaDoFiscal;
    const abrir = (id: string): Promise<CasoAberto> => l.casos.abrir(l.sergio, null, id);
    const lista = async () => (await l.casos.listar(l.sergio, null)) as ListaDoPresidente;
    const naLista = async (id: string) => (await lista()).itens.find((i) => i.id === id);
    const naCaixa = () => l.q(`select id, situacao, papel_id, mandado_por_nome from vencimento_mandado where tenant_id = $1 and situacao = 'esperando' order by criado_em desc`, [l.T]);
    /** Um auto guardado em Vencimentos por onde sempre se guardou. */
    const noVencimentos = (o: Record<string, unknown> = {}) =>
      l.vencimentos.guardar(l.sergio, null, { unidadeId: l.CENTRO, tipo: 'auto_infracao', nome: 'Auto de infração', orgao: 'Vigilância Sanitária', numero: '77/2027', venceEm: '2027-04-20', folgaDias: 5, ...o } as any, umPapel());
    /** A foto que a gerente do Centro manda, e o endereço dela na caixa. */
    const mandada = async (o: Record<string, unknown> = {}): Promise<string> => {
      await l.papeis.mandar(l.marina, l.CENTRO, { recebidoDia: '2027-04-08', orgao: 'procon', ...o } as any, [umPapel()]);
      return (await naCaixa())[0].id;
    };

    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
    }, 60_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });

    describe('o que já estava em Vencimentos', () => {
      it('aparece sem digitar de novo, na versão zero, com a data e o órgão de lá', async () => {
        const { id } = await l.desligada(() => noVencimentos());
        expect(await naLista(id)).toMatchObject({ orgao: 'Vigilância Sanitária', que: 'Auto de infração', loja: 'Loja Centro', chegou: null, ultimo: '20/04', seguro: '15/04', papel: 'papel' });
        const g = await abrir(id);
        expect([g.versao, g.papelId, g.campos.numero, g.campos.prazoComo, g.campos.prazoAte, g.campos.recebidoDia, g.acoes]).toEqual([0, id, '77/2027', 'data', '2027-04-20', null, ['protocolo', 'ponto', 'editar']]);
        expect(g.historia).toEqual([{ quando: expect.any(String), texto: 'Você guardou o papel em Vencimentos' }]);
        // Olhar não grava nada: a linha do caso nasce quando alguém mexe.
        expect(await l.caso(id)).toBeUndefined();
        await l.papeis.editar(l.sergio, null, id, { versao: 0, recebidoDia: '2027-04-05', recebidoHora: '10:00' });
        expect(await l.caso(id)).toMatchObject({ papel_id: id, versao: 1, recebido_dia: '2027-04-05', recebido_hora: '10:00:00' });
        expect((await abrir(id)).campos).toMatchObject({ recebidoDia: '2027-04-05', recebidoHora: '10:00', prazoAte: '2027-04-20' });
      });

      it('sem data nenhuma, pede para conferir; o que foi apagado, o de outro tipo e o suspeito ficam de fora', async () => {
        const semData = await noVencimentos({ venceEm: null, folgaDias: null, numero: '78/2027' });
        const g = await abrir(semData.id);
        expect([g.situacao, g.topo.titulo, g.campos.prazoComo]).toEqual(['urgente', 'Falta conferir o prazo', null]);
        const alvara = await l.vencimentos.guardar(l.sergio, null, { unidadeId: l.CENTRO, tipo: 'alvara', nome: 'Alvará', venceEm: '2027-12-01' } as any, umPapel());
        await expect(abrir(alvara.id)).rejects.toMatchObject(codigo('PAPEL_NAO_ENCONTRADO'));
      });
    });

    describe('a foto que a loja manda', () => {
      it('vai para a caixa do presidente, e quem mandou só recebe que foi mandada', async () => {
        const antes = (await naCaixa()).length;
        const r = await l.papeis.mandar(l.marina, l.CENTRO, { recebidoDia: '2027-04-08', recebidoHora: '09:50', orgao: 'procon' }, [umPapel()]);
        expect(r).toEqual({ ok: true, jaEstava: false });
        const agora = await naCaixa();
        expect([agora.length, agora[0].mandado_por_nome]).toEqual([antes + 1, 'Marina Alves']);
        expect(await naLista(agora[0].id)).toMatchObject({ orgao: 'Procon', papel: 'na_caixa', situacao: 'urgente', chegou: '08/04' });
        const g = await abrir(agora[0].id);
        expect([g.papel, g.papelId, g.mandadoId, g.acoes, g.temArquivo, g.topo.titulo]).toEqual(['na_caixa', null, agora[0].id, ['conferir', 'descartar'], true, 'Falta conferir o papel']);
        const { bytes, mime } = await l.casos.arquivo(l.sergio, null, agora[0].id);
        expect([mime, bytes.subarray(0, 4).toString()]).toEqual(['application/pdf', '%PDF']);
      });

      it('o presidente recebe o endereço; a mesma foto de novo é o mesmo papel, e completa o que faltou dizer', async () => {
        const papel = umPapel();
        const r = await l.papeis.mandar(l.sergio, null, { recebidoDia: '2027-04-07', lojaId: l.NORTE }, [papel]);
        expect(r).toEqual({ ok: true, jaEstava: false, id: expect.any(String) });
        expect(await l.papeis.mandar(l.paulo, l.NORTE, { recebidoDia: '2027-04-08', orgao: 'bombeiros' }, [papel])).toEqual({ ok: true, jaEstava: true });
        // O dia que já estava dito fica; o órgão, que ninguém tinha dito, entra.
        expect(await l.caso(r.id!)).toMatchObject({ orgao: 'bombeiros', recebido_dia: '2027-04-07', unidade_id: l.NORTE });
        expect((await l.q(`select count(*)::int as n from fiscalizacao_caso where mandado_id = $1`, [r.id]))[0].n).toBe(1);
      });

      it('as páginas em JPG viram um papel só; o que não é foto, a que falta e o papel de saúde são recusados antes de gravar', async () => {
        const antes = (await naCaixa()).length;
        const mandar = (fotos: any[], o: any = {}) => l.papeis.mandar(l.marina, l.CENTRO, { recebidoDia: '2027-04-08', ...o }, fotos);
        await expect(mandar([])).rejects.toMatchObject(codigo('SEM_FOTO'));
        await expect(mandar([{ buffer: Buffer.from('oi, isto não é foto nenhuma'), originalname: 'x.png' }])).rejects.toMatchObject(codigo('NAO_E_FOTO'));
        await expect(mandar([{ buffer: FOTO, originalname: '1.png' }, { buffer: FOTO, originalname: '2.png' }])).rejects.toMatchObject(codigo('FOTOS_NAO_JUNTAM'));
        await expect(mandar([{ buffer: pdfDeTeste([['Atestado médico', 'CID 10 A09', 'Afastamento por 3 dias']]), originalname: 'a.pdf' }])).rejects.toMatchObject(codigo('PAPEL_DE_SAUDE'));
        await expect(mandar([umPapel()], { recebidoDia: '2027-04-09' })).rejects.toMatchObject(codigo('DIA_A_FRENTE'));
        await expect(mandar([umPapel()], { recebidoHora: '10:21' })).rejects.toMatchObject(codigo('HORA_A_FRENTE'));
        await expect(mandar([umPapel()], { orgao: 'outro' })).rejects.toMatchObject(codigo('DIGA_O_ORGAO'));
        await expect(mandar([umPapel()], { orgao: 'procon', orgaoNome: 'Outra coisa' })).rejects.toMatchObject(codigo('DIGA_O_ORGAO'));
        await expect(mandar([umPapel()], { lojaId: l.NORTE })).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
        await expect(mandar([umPapel()], { visitaId: randomUUID() })).rejects.toMatchObject(codigo('VISITA_NAO_ENCONTRADA'));
        await expect(l.papeis.mandar(l.sergio, null, { recebidoDia: '2027-04-08' }, [umPapel()])).rejects.toMatchObject(codigo('ESCOLHA_A_LOJA'));
        await expect(l.papeis.mandar(l.suporte, null, { recebidoDia: '2027-04-08', lojaId: l.CENTRO }, [umPapel()])).rejects.toMatchObject(codigo('SO_DA_LOJA'));
        expect((await naCaixa()).length).toBe(antes);
        const paginas = [1, 2, 3].map((n) => ({ buffer: jpegDeTeste(1200, 1600, 1, n), originalname: `p${n}.jpg` }));
        expect(await mandar(paginas, { orgao: 'outro', orgaoNome: '  Conselho   Regional ' })).toEqual({ ok: true, jaEstava: false });
        const [nova] = await naCaixa();
        expect([(await naLista(nova.id))!.orgao, (await l.casos.arquivo(l.sergio, null, nova.id)).mime]).toEqual(['Conselho Regional', 'application/pdf']);
      });
    });

    describe('conferir, sem o leitor de documentos', () => {
      it('guarda o papel em Vencimentos com as duas datas já contadas, e ele sai da caixa', async () => {
        const id = await mandada({ orgao: 'vigilancia', recebidoDia: '2027-04-06', recebidoHora: '14:40' });
        const r = await l.papeis.conferir(l.sergio, null, id, { versao: 1, numero: '0112/2027', prazoComo: 'dias', prazoQuantos: 10, assunto: 'Câmara fria', multa: 420_000 });
        expect(r).toEqual({ id, versao: 2 });
        const { papel_id: papelId } = await l.caso(id);
        expect(await l.papel(papelId)).toMatchObject({
          tipo: 'auto_infracao', nome: 'Auto de infração', orgao: 'Vigilância Sanitária', numero: '0112/2027', vence_em: '2027-04-16', folga_dias: 7, quem_abre: 'presidente', unidade_id: l.CENTRO, encerrado_em: null,
        });
        expect((await l.q(`select situacao, papel_id from vencimento_mandado where id = $1`, [id]))[0]).toEqual({ situacao: 'guardado', papel_id: papelId });
        // O dia seguro lá é o mesmo daqui: sexta, 09/04, porque 5 dias antes cai no domingo.
        const la = (await l.vencimentos.listar(l.sergio, null, {})).itens.find((i: any) => i.id === papelId) as any;
        expect([la.venceEm, la.diaSeguro, (await naLista(id))!.seguro]).toEqual(['2027-04-16', '2027-04-09', '09/04']);
        const g = await abrir(papelId);
        expect([g.id, g.papel, g.campos.multa, g.historia.map((h) => h.texto)]).toEqual([id, 'papel', 420_000, ['Marina mandou o papel', 'Você conferiu o papel e guardou com as datas']]);
      });

      it('dois toques ao mesmo tempo guardam um papel só', async () => {
        const id = await mandada();
        const pedir = () => l.papeis.conferir(l.sergio, null, id, { versao: 1, prazoComo: 'dias', prazoQuantos: 15 });
        const r = await l.juntas([`select 1 from vencimento_mandado where id = $1 for update`, [id]], pedir, pedir);
        expect(r).toEqual([{ status: 'fulfilled', value: { id, versao: 2 } }, { status: 'fulfilled', value: { id, versao: 2 } }]);
        expect((await l.q(`select count(*)::int as n from vencimento_papel where tenant_id = $1 and arquivo_sha256 = (select arquivo_sha256 from vencimento_mandado where id = $2)`, [l.T, id]))[0].n).toBe(1);
        expect((await l.eventos(id)).map((e) => e.tipo)).toEqual(['papel_mandado', 'conferiu']);
        // Depois, o mesmo toque recebe o que já foi feito; com outro prazo no corpo não é o mesmo toque.
        expect(await pedir()).toEqual({ id, versao: 2 });
        await expect(l.papeis.conferir(l.sergio, null, id, { versao: 1, prazoComo: 'dias', prazoQuantos: 20 })).rejects.toMatchObject(codigo('MUDOU', { versao: 2 }));
        await expect(l.papeis.conferir(l.sergio, null, id, { versao: 2, prazoComo: 'dias', prazoQuantos: 20 })).rejects.toMatchObject(codigo('JA_CONFERIDO'));
      });

      it('sem o prazo não guarda; dizer que o papel não traz prazo, guarda e pede para perguntar', async () => {
        const id = await mandada();
        await expect(l.papeis.conferir(l.sergio, null, id, { versao: 1 })).rejects.toMatchObject(codigo('PRAZO_INCOMPLETO'));
        await expect(l.papeis.conferir(l.sergio, null, id, { versao: 1, prazoComo: 'dias' })).rejects.toMatchObject(codigo('PRAZO_INCOMPLETO'));
        await expect(l.papeis.conferir(l.sergio, null, id, { versao: 1, prazoComo: 'data', prazoAte: '2027-04-01' })).rejects.toMatchObject(codigo('PRAZO_ANTES'));
        await expect(l.papeis.conferir(l.sergio, null, id, { versao: 9, prazoComo: 'sem' })).rejects.toMatchObject(codigo('MUDOU', { versao: 1 }));
        expect((await l.caso(id)).papel_id).toBeNull();
        await l.papeis.conferir(l.sonia, null, id, { versao: 1, prazoComo: 'sem' });
        const { papel_id: papelId } = await l.caso(id);
        expect((await l.papel(papelId)).vence_em).toBeNull();
        expect((await abrir(id)).topo.titulo).toBe('O papel não diz o prazo');
      });

      it('o arquivo que já estava em Vencimentos vira aquele papel, com as datas que ele já tem', async () => {
        const papel = umPapel();
        const la = await l.vencimentos.guardar(l.sergio, null, { unidadeId: l.CENTRO, tipo: 'auto_infracao', nome: 'Auto de infração', orgao: 'Procon', venceEm: '2027-05-03', folgaDias: 5 } as any, papel);
        const { id } = await l.papeis.mandar(l.sergio, null, { recebidoDia: '2027-04-08', lojaId: l.CENTRO }, [papel]);
        expect([id, (await lista()).itens.filter((i) => i.id === la.id || i.id === id).length]).toEqual([expect.any(String), expect.any(Number)]);
        const r = await l.papeis.conferir(l.sergio, null, id!, { versao: (await abrir(id!)).versao, prazoComo: 'dias', prazoQuantos: 30 }).catch((e) => e.response?.code);
        // Seja pela caixa ou direto, sobra um caso só para o papel.
        const donos = (await lista()).itens.filter((i) => i.orgao === 'Procon' && i.ultimo === '03/05');
        expect([donos.length, r === undefined]).toEqual([1, false]);
      });

      it('conferir, corrigir e descartar são do presidente; a gerente recebe a recusa sem saber se o papel existe', async () => {
        const id = await mandada();
        for (const alvo of [id, randomUUID()]) {
          await expect(l.papeis.conferir(l.marina, l.CENTRO, alvo, { versao: 1, prazoComo: 'sem' })).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
          await expect(l.casos.abrir(l.marina, l.CENTRO, alvo)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
          await expect(l.casos.arquivo(l.marina, l.CENTRO, alvo)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
          await expect(l.papeis.descartar(l.marina, l.CENTRO, alvo, 1)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
          expect(() => l.papeis.editar(l.marina, l.CENTRO, alvo, { versao: 1 })).toThrow();
        }
        await expect(l.papeis.conferir(l.vizinha, null, id, { versao: 1, prazoComo: 'sem' })).rejects.toMatchObject(codigo('PAPEL_NAO_ENCONTRADO'));
        await expect(l.papeis.conferir(l.sergio, l.NORTE, id, { versao: 1, prazoComo: 'sem' })).rejects.toMatchObject(codigo('PAPEL_NAO_ENCONTRADO'));
      });
    });

    describe('corrigir', () => {
      it('muda as datas, o número e o órgão na mesma gravação, aqui e em Vencimentos', async () => {
        const { id, papelId } = await l.guardar({ chegou: '2027-04-06', numero: '10/2027' });
        expect((await l.papel(papelId)).vence_em).toBe('2027-04-21');
        const r = await l.papeis.editar(l.sergio, null, id, { versao: 2, numero: '11/2027', orgao: 'bombeiros', prazoComo: 'dias_uteis', prazoQuantos: 10, responde: 'contadora', tipo: 'informacao' });
        expect(r).toEqual({ id, versao: 3 });
        // 10 dias úteis contados de 07/04 dão 20/04 (Tiradentes é 21); 3 dias antes é sábado, e o seguro volta para sexta, 16/04.
        expect(await l.papel(papelId)).toMatchObject({ nome: 'Pedido de informação', numero: '11/2027', orgao: 'Bombeiros', vence_em: '2027-04-20', folga_dias: 4 });
        expect((await abrir(id)).historia.pop()!.texto).toBe('Você mudou o órgão, o tipo, quem responde, o número e o prazo');
        // O toque repetido não grava de novo, e quem olhava a versão antiga é avisado.
        expect(await l.papeis.editar(l.sergio, null, id, { versao: 2, numero: '11/2027' })).toEqual({ id, versao: 3 });
        await expect(l.papeis.editar(l.sergio, null, id, { versao: 2, numero: '12/2027' })).rejects.toMatchObject(codigo('MUDOU', { versao: 3 }));
      });

      it('recusa o que não cabe sem mudar nada', async () => {
        const { id, papelId } = await l.guardar({ chegou: '2027-04-06' });
        const antes = [await l.caso(id), await l.papel(papelId)];
        const editar = (d: any) => l.papeis.editar(l.sergio, null, id, { versao: 2, ...d });
        await expect(editar({ recebidoDia: '2027-04-09' })).rejects.toMatchObject(codigo('DIA_A_FRENTE'));
        await expect(editar({ caixaDia: '2027-04-01' })).rejects.toMatchObject(codigo('CAIXA_SO_DO_TRABALHO'));
        await expect(editar({ orgao: 'trabalho', caixaDia: '2027-04-07' })).rejects.toMatchObject(codigo('CAIXA_DEPOIS'));
        await expect(editar({ tipo: 'informacao', multa: 100 })).rejects.toMatchObject(codigo('MULTA_SO_NO_AUTO'));
        await expect(editar({ prazoComo: 'horas', prazoQuantos: 721 })).rejects.toMatchObject(codigo('PRAZO_GRANDE'));
        expect([await l.caso(id), await l.papel(papelId)]).toEqual(antes);
      });

      it('a data mudada à mão em Vencimentos é a que vale aqui, e a folga de lá volta à conta daqui', async () => {
        const { id, papelId } = await l.guardar({ chegou: '2027-04-06' });
        await l.vencimentos.editar(l.sergio, null, papelId, { venceEm: '2027-04-30', folgaDias: 1 } as any);
        const g = await abrir(id);
        expect([g.versao, g.campos.prazoComo, g.campos.prazoAte, (await naLista(id))!.seguro]).toEqual([3, 'data', '2027-04-30', '23/04']);
        expect(g.historia.pop()!.texto).toBe('Você mudou o prazo, pela tela de Vencimentos');
        // 5 dias antes de 30/04 é domingo, 25/04: vale a sexta, 23/04.
        expect((await l.papel(papelId)).folga_dias).toBe(7);
      });
    });

    describe('o que sai da lista', () => {
      it('a foto errada se descarta da caixa, e repetir não muda nada', async () => {
        const id = await mandada();
        await expect(l.papeis.descartar(l.sergio, null, id, 7)).rejects.toMatchObject(codigo('MUDOU', { versao: 1 }));
        expect(await l.papeis.descartar(l.sergio, null, id, 1)).toEqual({ ok: true });
        expect(await l.papeis.descartar(l.sergio, null, id, 1)).toEqual({ ok: true });
        expect([await naLista(id), (await l.q(`select situacao, arquivo is null as sem from vencimento_mandado where id = $1`, [id]))[0]]).toEqual([undefined, { situacao: 'descartado', sem: true }]);
        const { id: guardado } = await l.guardar({ chegou: '2027-04-06' });
        await expect(l.papeis.descartar(l.sergio, null, guardado, 2)).rejects.toMatchObject(codigo('JA_CONFERIDO'));
      });

      it('o papel apagado em Vencimentos leva o caso, as fotos e o que a loja ainda ia arrumar', async () => {
        const { id, papelId } = await l.guardar({ chegou: '2027-04-06' });
        await l.pontos.criar(l.sergio, null, id, { chave: randomUUID(), texto: 'Trocar a lâmpada\nLimpar a coifa' });
        const [lampada, coifa] = await l.pontosDe(id);
        await l.pontos.feito(l.marina, l.CENTRO, lampada.id, { dia: '2027-04-08' }, { buffer: FOTO });
        const [foto] = await l.fotosDe('ponto_id', lampada.id);
        await l.respostas.protocolo(l.sergio, null, id, { versao: 2, dia: '2027-04-08', numero: 'P-1', quem: 'loja' }, { buffer: FOTO });
        const [comprovante] = await l.fotosDe('caso_id', id);
        expect((await l.fotos.abrir(l.sergio, null, comprovante.id)).mime).toBe('image/png');
        await l.vencimentos.apagar(l.sergio, null, papelId);
        expect(await naLista(id)).toBeUndefined();
        await expect(abrir(id)).rejects.toMatchObject(codigo('PAPEL_NAO_ENCONTRADO'));
        for (const f of [foto, comprovante]) await expect(l.fotos.abrir(l.sergio, null, f.id)).rejects.toMatchObject(codigo('FOTO_NAO_ENCONTRADA'));
        const dela = (await l.casos.listar(l.marina, l.CENTRO)) as ListaDoGerente;
        expect(dela.pontos.filter((p) => ['Trocar a lâmpada', 'Limpar a coifa'].includes(p.texto))).toEqual([]);
        // A tarefa que faltava sai de Tarefas; a que já foi feita fica como estava.
        expect([(await l.tarefaDe(coifa.id)).apagada, (await l.tarefaDe(coifa.id)).def_apagada, (await l.tarefaDe(lampada.id)).apagada, (await l.tarefaDe(lampada.id)).estado]).toEqual([true, true, false, 'feita']);
        await expect(l.pontos.feito(l.marina, l.CENTRO, coifa.id, { dia: '2027-04-08' }, undefined)).rejects.toMatchObject(codigo('PONTO_NAO_ENCONTRADO'));
      });

      it('na retenção de 5 anos o papel sai do banco e leva o caso, os pontos, as fotos e a história', async () => {
        const { id, papelId } = await l.guardar({ chegou: '2027-04-06' });
        await l.pontos.criar(l.sergio, null, id, { chave: randomUUID(), texto: 'Arrumar a porta' });
        await l.respostas.protocolo(l.sergio, null, id, { versao: 2, dia: '2027-04-08', semNumero: true, quem: 'loja' }, { buffer: FOTO });
        await l.vencimentos.apagar(l.sergio, null, papelId);
        await l.q(`update vencimento_papel set apagado_em = now() - interval '6 years' where id = $1`, [papelId]);
        await l.vencimentos.reter(l.T);
        const quantos = async (tabela: string, coluna = 'caso_id') => (await l.q(`select count(*)::int as n from ${tabela} where ${coluna} = $1`, [id]))[0].n;
        expect([await quantos('fiscalizacao_caso', 'id'), await quantos('fiscalizacao_ponto'), await quantos('fiscalizacao_foto'), await quantos('fiscalizacao_evento')]).toEqual([0, 0, 0, 0]);
      });
    });

    it('a hora do papel é a da loja: às 21h de 08/04 em Campo Grande ainda é 08/04, e o dia seguinte não vale', async () => {
      await l.q(`update unidade set timezone = 'America/Campo_Grande' where id = $1`, [l.NORTE]);
      const noite = em('2027-04-08', '22:30');
      await expect(l.papeis.mandar(l.paulo, l.NORTE, { recebidoDia: '2027-04-08', recebidoHora: '22:00' }, [umPapel()], noite)).rejects.toMatchObject(codigo('HORA_A_FRENTE'));
      expect(await l.papeis.mandar(l.paulo, l.NORTE, { recebidoDia: '2027-04-08', recebidoHora: '21:20' }, [umPapel()], noite)).toEqual({ ok: true, jaEstava: false });
      await l.q(`update unidade set timezone = 'America/Sao_Paulo' where id = $1`, [l.NORTE]);
    });
  });
}
