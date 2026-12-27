import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { FOTO, HOJE, LojaDoFiscal, abrirALoja, codigo, em, outraFoto, pararORelogio, soltarORelogio } from './a-loja-do-fiscal.teste-spec';
import type { CasoAberto, ListaDoGerente, ListaDoPresidente } from './casos-leitura.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A LOJA ARRUMA, com o banco (QF-13): cada coisa é também uma tarefa de Tarefas, com quem cuida da loja. O serviço de Tarefas daqui é o de verdade: feito
// num lugar, está feito no outro, e nada do que a loja lê fala do papel.

export function provaDosPontos(url: () => string): void {
  describe('o que a loja arruma', () => {
    let l: LojaDoFiscal;
    let tarefas: TarefaInstanciaService;
    const abrir = (id: string): Promise<CasoAberto> => l.casos.abrir(l.sergio, null, id);
    const daMarina = async () => ((await l.casos.listar(l.marina, l.CENTRO)) as ListaDoGerente).pontos;
    const naLista = async (id: string) => ((await l.casos.listar(l.sergio, null)) as ListaDoPresidente).itens.find((i) => i.id === id)!;
    const por = (id: string, texto: string, o: Record<string, unknown> = {}) => l.pontos.criar(l.sergio, null, id, { chave: randomUUID(), texto, ...o });
    /** Um papel com o que arrumar, e os pontos na ordem em que entraram. */
    const comPontos = async (texto: string, o: Record<string, unknown> = {}, papel: Record<string, unknown> = {}) => {
      const g = await l.guardar({ chegou: '2027-04-06', numero: '0112/2027', multa: 420_000, assunto: 'Câmara fria sem vedação', ...papel } as any);
      await por(g.id, texto, o);
      return { ...g, pontos: await l.pontosDe(g.id) };
    };
    const feito = (pontoId: string, o: { quem?: any; dia?: string; foto?: any } = {}) => {
      const quem = o.quem ?? l.marina;
      return l.pontos.feito(quem, quem.unidadeId ?? null, pontoId, { dia: o.dia ?? '2027-04-08' }, o.foto);
    };

    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
      tarefas = new TarefaInstanciaService(l.db);
    }, 60_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });

    it('uma coisa por linha, cada uma com a tarefa dela, com a gerente da loja; a tarefa não fala do papel', async () => {
      const g = await l.guardar({ chegou: '2027-04-06', numero: '0112/2027', multa: 420_000 });
      expect(await por(g.id, '- Trocar a borracha da porta\n\n2) Etiquetar   as carnes', { ate: '2027-04-09' })).toEqual({ ok: true, novos: 2 });
      const [borracha, carnes] = await l.pontosDe(g.id);
      expect([borracha.texto, carnes.texto, borracha.ate]).toEqual(['Trocar a borracha da porta', 'Etiquetar as carnes', '2027-04-09']);
      expect(await l.tarefaDe(borracha.id)).toMatchObject({ titulo: 'Trocar a borracha da porta', estado: 'pendente', data: '2027-04-09', prioridade: 'alta', colaborador_resolvido_id: l.marina.colaboradorId, apagada: false });
      const noDia = (await tarefas.findAll(l.T, '2027-04-09')).filter((t) => ['Trocar a borracha da porta', 'Etiquetar as carnes'].includes(t.titulo!));
      expect(noDia.map((t) => [t.colaboradorNome, t.estado])).toEqual([['Marina Alves', 'pendente'], ['Marina Alves', 'pendente']]);
      expect(semSorteio([noDia, await l.tarefaDe(borracha.id)])).not.toMatch(/0112|420|Vigil|fiscal|auto|multa|prazo|defesa/i);
      expect((await daMarina()).filter((p) => p.id === borracha.id)).toEqual([{ id: borracha.id, texto: 'Trocar a borracha da porta', detalhe: 'Com Marina', rotulo: 'Até sexta, 09/04', tom: 'warn', feito: false, semFoto: false, fotos: [] }]);
      // Quem põe na lista não mexe no papel: o que o presidente estava escrevendo continua valendo.
      expect((await l.caso(g.id)).versao).toBe(2);
    });

    it('sem o dia, a tarefa é de hoje; o mesmo toque de novo, e dois ao mesmo tempo, não repetem', async () => {
      const g = await l.guardar({ chegou: '2027-04-06' });
      const chave = randomUUID();
      const pedir = () => l.pontos.criar(l.sergio, null, g.id, { chave, texto: 'Limpar a coifa\nTrocar o filtro' });
      const r = await l.juntas([`select 1 from vencimento_papel where id = $1 for update`, [g.papelId]], pedir, pedir);
      expect(r.map((x) => (x as any).value.novos).sort()).toEqual([0, 2]);
      expect(await pedir()).toEqual({ ok: true, novos: 0 });
      const pontos = await l.pontosDe(g.id);
      expect([pontos.length, (await l.tarefaDe(pontos[0].id)).data, (await l.eventos(g.id)).filter((e) => e.tipo === 'ponto_novo').length]).toEqual([2, '2027-04-08', 1]);
      // Outro diálogo é outra coisa, mesmo com o mesmo texto.
      expect(await por(g.id, 'Limpar a coifa')).toEqual({ ok: true, novos: 1 });
    });

    it('"Já fiz" conclui a tarefa, com a foto de como ficou, e o presidente vê na gaveta', async () => {
      const { id, pontos: [p, outro] } = await comPontos('Trocar a borracha\nEtiquetar as carnes');
      expect(await l.noDia(HOJE, () => feito(p.id, { foto: { buffer: FOTO, originalname: 'f.png' } }))).toEqual({ ok: true });
      expect(await l.tarefaDe(p.id)).toMatchObject({ estado: 'feita', concluido_por_id: l.marina.colaboradorId });
      const naTela = (await daMarina()).find((x) => x.id === p.id)!;
      expect([naTela.feito, naTela.rotulo, naTela.detalhe, naTela.fotos]).toEqual([true, 'Com foto', 'Feito em 08/04', [{ id: expect.any(String), tipo: 'depois' }]]);
      expect((await l.fotos.abrir(l.marina, l.CENTRO, naTela.fotos[0].id)).mime).toBe('image/png');
      const g = await abrir(id);
      expect([g.historia.at(-1), g.pontos.map((x) => x.feito)]).toEqual([{ quando: '08/04, 10:20', texto: 'Marina arrumou: Trocar a borracha, com foto' }, [true, false]]);
      // Tudo arrumado, falta responder: é o que a lista do presidente passa a pedir.
      await feito(outro.id, { foto: outraFoto() });
      expect(((await l.casos.listar(l.sergio, null)) as ListaDoPresidente).pede.find((x) => x.id === id)!.texto).toBe('Já está arrumado. Falta responder');
    });

    it('concluída em Tarefas, está feita aqui; e a foto ainda entra depois', async () => {
      const { id, pontos: [p] } = await comPontos('Consertar o termômetro');
      const t = await l.tarefaDe(p.id);
      await l.noDia(HOJE, () => tarefas.concluir(l.T, t.id, { estado: 'feita' } as any, l.marina.colaboradorId));
      expect((await daMarina()).find((x) => x.id === p.id)).toMatchObject({ feito: true, semFoto: true, rotulo: 'Sem foto', detalhe: 'Feito em 08/04' });
      expect((await abrir(id)).historia.at(-1)!.texto).toBe('Marina arrumou: Consertar o termômetro');
      await feito(p.id, { foto: outraFoto() });
      expect((await daMarina()).find((x) => x.id === p.id)).toMatchObject({ feito: true, semFoto: false, rotulo: 'Com foto' });
      // "Não deu para fazer" em Tarefas não é ter arrumado.
      const { pontos: [q] } = await comPontos('Trocar o ralo');
      await tarefas.concluir(l.T, (await l.tarefaDe(q.id)).id, { estado: 'nao_feita', motivo: 'faltou a peça' } as any, l.marina.colaboradorId);
      expect((await daMarina()).find((x) => x.id === q.id)).toMatchObject({ feito: false, rotulo: 'Falta arrumar' });
      await feito(q.id, { foto: outraFoto() });
      expect((await l.tarefaDe(q.id)).estado).toBe('feita');
    });

    it('desfazer volta para a lista nos dois lugares; tirar é do presidente, e só do que não foi feito', async () => {
      const { id, pontos: [p, q] } = await comPontos('Pintar a parede\nFixar o extintor');
      await feito(p.id, { foto: outraFoto() });
      expect(await l.pontos.desfazer(l.marina, l.CENTRO, p.id)).toEqual({ ok: true });
      expect(await l.pontos.desfazer(l.marina, l.CENTRO, p.id)).toEqual({ ok: true });
      expect([(await l.tarefaDe(p.id)).estado, (await daMarina()).find((x) => x.id === p.id)!.feito, (await l.fotosDe('ponto_id', p.id)).length]).toEqual(['pendente', false, 1]);
      expect((await l.eventos(id)).filter((e) => e.tipo === 'ponto_desfeito').length).toBe(1);

      await expect(l.pontos.tirar(l.marina, l.CENTRO, q.id)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      expect(await l.pontos.tirar(l.sergio, null, q.id)).toEqual({ ok: true });
      expect(await l.pontos.tirar(l.sergio, null, q.id)).toEqual({ ok: true });
      expect([(await l.tarefaDe(q.id)).apagada, (await l.tarefaDe(q.id)).def_apagada, (await daMarina()).some((x) => x.id === q.id)]).toEqual([true, true, false]);
      expect((await tarefas.findAll(l.T, '2027-04-08')).some((t) => t.titulo === 'Fixar o extintor')).toBe(false);
      await feito(p.id, { foto: outraFoto() });
      await expect(l.pontos.tirar(l.sergio, null, p.id)).rejects.toMatchObject(codigo('JA_FEITO'));
    });

    it('dois "Já fiz" ao mesmo tempo valem um; quem chega depois sabe que já estava', async () => {
      const { id, pontos: [p] } = await comPontos('Trocar a lâmpada');
      const foto = outraFoto();
      const r = await l.juntas([`select 1 from fiscalizacao_ponto where id = $1 for update`, [p.id]], () => feito(p.id, { foto }), () => feito(p.id, { foto }));
      expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
      expect([(await l.eventos(id)).filter((e) => e.tipo === 'ponto_feito').length, (await l.fotosDe('ponto_id', p.id)).length]).toEqual([1, 1]);
      expect(await feito(p.id)).toEqual({ ok: true });
      await expect(feito(p.id, { quem: l.sergio })).rejects.toMatchObject(codigo('JA_FEITO'));
      await expect(feito(p.id, { dia: '2027-04-07' })).rejects.toMatchObject(codigo('JA_FEITO'));
    });

    it('loja sem gerente fica só com a lista; com dois, a tarefa é da função', async () => {
      const SEM = randomUUID();
      const COM_DOIS = randomUUID();
      await l.q(`insert into unidade (id, tenant_id, nome) values ($1, $3, 'Loja Sem Gerente'), ($2, $3, 'Loja Com Dois')`, [SEM, COM_DOIS, l.T]);
      const [ana, bia] = [await l.entra('Ana Dias', 'gerente', COM_DOIS, 'Gerente'), await l.entra('Bia Melo', 'gerente', COM_DOIS, 'Gerente')];
      const s = await comPontos('Trocar o piso', {}, { loja: SEM });
      expect([s.pontos[0].tarefa_def_id, (await abrir(s.id)).pontos[0].detalhe]).toEqual([null, 'Com quem cuida da loja']);
      const d = await comPontos('Trocar o piso', {}, { loja: COM_DOIS });
      expect(await l.tarefaDe(d.pontos[0].id)).toMatchObject({ colaborador_resolvido_id: null, titulo: 'Trocar o piso' });
      expect((await abrir(d.id)).pontos[0].detalhe).toBe('Com quem cuida da loja');
      // Qualquer das duas dá como feito, e a sem gerente é o presidente quem dá.
      await feito(d.pontos[0].id, { quem: bia, foto: outraFoto() });
      expect((await l.tarefaDe(d.pontos[0].id)).concluido_por_id).toBe(bia.colaboradorId);
      await feito(s.pontos[0].id, { quem: l.sergio });
      expect([(await abrir(s.id)).pontos[0].feito, ana.unidadeId]).toEqual([true, COM_DOIS]);
    });

    it('recusa o que falta ou não cabe, sem gravar', async () => {
      const g = await l.guardar({ chegou: '2027-04-06' });
      const linhas = (n: number) => Array.from({ length: n }, (_, i) => `Coisa ${i + 1}`).join('\n');
      const recusas: [string, Record<string, unknown>, string][] = [
        ['  \n - ', {}, 'SEM_NADA'], ['Pintar', { ate: '2027-04-07' }, 'ATE_ANTES'], [linhas(11), {}, 'MUITAS_COISAS'], ['x'.repeat(201), {}, 'TEXTO_COMPRIDO'],
      ];
      for (const [texto, o, code] of recusas) await expect(por(g.id, texto, o)).rejects.toMatchObject(codigo(code));
      expect(await l.pontosDe(g.id)).toEqual([]);
      for (let i = 0; i < 4; i++) await por(g.id, linhas(10));
      await expect(por(g.id, 'Mais uma')).rejects.toMatchObject(codigo('MUITAS_COISAS'));
      const { id } = (await l.papeis.mandar(l.sergio, null, { recebidoDia: '2027-04-08', lojaId: l.CENTRO }, [{ buffer: outraFoto().buffer, originalname: 'p.png' }])) as { id: string };
      await expect(por(id, 'Pintar')).rejects.toMatchObject(codigo('FALTA_CONFERIR'));

      const { pontos: [p] } = await comPontos('Arrumar a pia');
      await expect(feito(p.id, { dia: '2027-04-09' })).rejects.toMatchObject(codigo('DIA_A_FRENTE'));
      await expect(feito(p.id, { dia: '2027-04-05' })).rejects.toMatchObject(codigo('ANTES_DA_VISITA'));
      await expect(feito(p.id, { foto: { buffer: Buffer.from('isto não é foto'), originalname: 'x.png' } })).rejects.toMatchObject(codigo('NAO_E_FOTO'));
      await tarefas.setPoliticaFoto(l.T, { conclusao: true });
      expect(((await l.casos.listar(l.marina, l.CENTRO)) as ListaDoGerente).pedeFoto).toBe(true);
      await expect(feito(p.id)).rejects.toMatchObject(codigo('PEDE_FOTO'));
      await feito(p.id, { foto: outraFoto() });
      await tarefas.setPoliticaFoto(l.T, { conclusao: false });
      // Quem não é da loja, de outra empresa, ou o suporte da DMS: o ponto não existe, ou não é com ele.
      const { pontos: [r] } = await comPontos('Trocar a torneira');
      for (const quem of [l.paulo, l.vizinha, l.vizinho]) await expect(feito(r.id, { quem })).rejects.toMatchObject(codigo('PONTO_NAO_ENCONTRADO'));
      await expect(feito(r.id, { quem: l.suporte })).rejects.toMatchObject(codigo('SO_DA_LOJA'));
      await expect(feito(randomUUID())).rejects.toMatchObject(codigo('PONTO_NAO_ENCONTRADO'));
      expect((await l.pontosDe((await l.q(`select caso_id from fiscalizacao_ponto where id = $1`, [r.id]))[0].caso_id))[0].feito_dia).toBeNull();
    });

    it('o que passou do dia aparece primeiro, e em vermelho', async () => {
      const { id } = await comPontos('Coisa de ontem', { ate: '2027-04-08' });
      const [p] = await l.pontosDe(id);
      const amanha = ((await l.casos.listar(l.marina, l.CENTRO, {}, em('2027-04-09'))) as ListaDoGerente).pontos;
      const linha = amanha.find((x) => x.id === p.id)!;
      expect([linha.rotulo, linha.tom, amanha.findIndex((x) => x.id === p.id) < amanha.findIndex((x) => x.rotulo === 'Falta arrumar')]).toEqual(['Era até quinta, 08/04', 'crit', true]);
      expect((await naLista(id)).papel).toBe('papel');
    });
  });
}
