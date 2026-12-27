import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { toque } from './anotar-pg.teste-spec';
import { codigos, recusou, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { suporteDe } from './lista-pg.teste-spec';
import type { GavetaDaPessoa } from './pessoa-na-tela';
import { SaudeTrabalhoDatasService } from './saude-trabalho-datas.service';
import { SaudeTrabalhoEntregasService } from './saude-trabalho-entregas.service';
import { SaudeTrabalhoPapelService } from './saude-trabalho-papel.service';
import { SaudeTrabalhoService } from './saude-trabalho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PREENCHER AS DATAS numa tela só, e A FOTO DO PAPEL assinado: grava uma vez, todas ou nenhuma, e a foto só confirma no ajuste "no papel".

const foto = (texto: string): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(texto)]);

export function provaDasDatasEDoPapel(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const datas = (db: any = banco.db, trilha = banco.auditoria) => new SaudeTrabalhoDatasService(db, trilha);
  const papeis = (db: any = banco.db, trilha = banco.auditoria) => new SaudeTrabalhoPapelService(db, trilha);
  const entregas = () => new SaudeTrabalhoEntregasService(banco.db, banco.auditoria);
  const abrir = (u: AuthUser, id: string, unidade: string | null = null) => new SaudeTrabalhoService(banco.db).gaveta(u, unidade, id);

  describe('preencher as datas', () => {
    /** Duas do Centro e uma do Norte sem data nenhuma, e a Dora, que já tem. */
    const semDatas = async () => {
      const [presidente, gerente] = [await banco.usuario(T, 'Paula Presidente', 'presidente', null), await banco.usuario(T, 'Gil Gerente', 'gerente', banco.centro)];
      const [ana, bia, caio] = [
        await banco.pessoa(T, 'Ana', banco.centro, { funcao: 'Cozinheira' }), await banco.pessoa(T, 'Bia', banco.centro, { funcao: 'Caixa' }), await banco.pessoa(T, 'Caio', banco.norte),
      ];
      await q(`update colaborador set funcao_id = null where id = $1`, [caio]);
      await banco.exame(await banco.pessoa(T, 'Dora', banco.centro), { dia: '2026-03-10' });
      return { presidente, gerente, ana, bia, caio };
    };
    const lista = (...pessoas: Array<[id: string, dia: string]>) => ({ pessoas: pessoas.map(([id, dia]) => ({ id, dia })), pedido: randomUUID() });
    const gravadas = () => q(`select x.colaborador_id::text as id, to_char(x.dia, 'YYYY-MM-DD') as dia, x.tipo, x.pode, f.nome as funcao from sst_exame x left join funcao f on f.id = x.funcao_id where x.tenant_id = $1 order by x.ordem`, [T]);

    it('só quem não tem data nenhuma; grava as que vieram, diz quantas faltam, e a repetição não duplica', async () => {
      const { presidente, ana, bia, caio } = await semDatas();
      const dias = { de: '2017-02-23', ate: '2027-02-23' };
      expect(await datas().ler(presidente, null)).toEqual({
        pessoas: [
          { id: ana, nome: 'Ana', funcao: 'Cozinheira', loja: 'Loja Centro', ...dias }, { id: bia, nome: 'Bia', funcao: 'Caixa', loja: 'Loja Centro', ...dias },
          { id: caio, nome: 'Caio', funcao: 'Sem função no cadastro', loja: 'Loja Norte', ...dias },
        ],
        prontas: 1, comOPresidente: 0,
      });
      const corpo = lista([ana, '2026-08-19'], [bia.toUpperCase(), '2026-03-10']);
      const r = await datas().gravar(presidente, null, corpo);
      expect(r).toMatchObject({ feito: 'Salvo. Já sei quem vence primeiro. Falta 1 pessoa.', gravadas: 2, repetido: false, prontas: 3 });
      expect(r.pessoas.map((x) => x.nome)).toEqual(['Caio']);
      const doBanco = await gravadas();
      expect(doBanco.slice(1).sort((a: any, b: any) => (a.dia < b.dia ? -1 : 1))).toEqual([
        { id: bia, dia: '2026-03-10', tipo: null, pode: null, funcao: 'Caixa' }, { id: ana, dia: '2026-08-19', tipo: null, pode: null, funcao: 'Cozinheira' },
      ]);
      expect((await banco.trilha('datas'))[0]).toEqual({ detalhe: { quantas: 2, pessoas: ['Ana', 'Bia'] }, de: null, loja: null });
      const trilhas = await banco.naTrilha('datas');
      // A rede que repete, e o outro aparelho com as mesmas datas.
      for (const outra of [corpo, { ...corpo, pedido: randomUUID() }])
        expect(await datas().gravar(presidente, null, outra)).toMatchObject({ feito: 'Já estava salvo. Falta 1 pessoa.', gravadas: 0, repetido: true });
      expect([await gravadas(), await banco.naTrilha('datas')]).toEqual([doBanco, trilhas]);
      // Uma pessoa só: a linha da auditoria é dela.
      expect(await datas().gravar(presidente, null, lista([caio, '2026-10-02']))).toMatchObject({ feito: 'Salvo. Já sei quem vence primeiro.', pessoas: [] });
      expect((await banco.trilha('datas'))[0]).toEqual({ detalhe: { quantas: 1, pessoas: ['Caio'] }, de: caio, loja: banco.norte.id });
    });

    it('outra data para quem já tem, gente de outra loja, de outra empresa ou que saiu: nada entra, e a tela recebe a lista de agora', async () => {
      const { gerente, ana, bia, caio } = await semDatas();
      const daVizinha = await banco.pessoa(T2, 'Vera da vizinha', null);
      await banco.exame(bia, { dia: '2026-05-05' });
      const antes = await gravadas();
      for (const outro of [bia, caio, daVizinha, randomUUID()]) {
        const e: any = await datas().gravar(gerente, banco.centro.id, lista([ana, '2026-08-19'], [outro, '2026-03-10'])).catch((x) => x);
        expect([e.getStatus(), e.getResponse().code, e.getResponse().message]).toEqual([409, 'DATAS_MUDARAM', 'A lista mudou depois que você abriu. Nada foi gravado: confira e salve de novo.']);
        expect(e.getResponse().details.datas.pessoas.map((x: any) => x.nome)).toEqual(['Ana']);
        expect(JSON.stringify(e.getResponse())).not.toMatch(/Caio|Vera/);
      }
      expect(await gravadas()).toEqual(antes);
    });

    it('um dia que não vale segura todas, com o nome de quem é; e a linha só leva a pessoa e o dia', async () => {
      const { presidente, ana, bia } = await semDatas();
      const mandar = (corpo: object) => recusou(datas().gravar(presidente, null, corpo));
      expect(await mandar(lista([ana, '2026-08-19'], [bia, '2027-02-24']))).toEqual([400, 'DIA_FORA', 'Confira o dia do exame de Bia: de 23/02/2017 a 23/02/2027.']);
      expect(await mandar(lista([ana, '2026-02-30']))).toEqual([400, 'CORPO_INVALIDO', 'dia: um dia que existe, no formato AAAA-MM-DD.']);
      expect(await mandar(lista([ana, '2026-08-19'], [ana.toUpperCase(), '2026-08-20']))).toEqual([400, 'CORPO_INVALIDO', 'pessoas: cada linha uma vez só.']);
      expect(await mandar(lista())).toEqual([400, 'CORPO_INVALIDO', 'pessoas: preencha ao menos uma data.']);
      const comMotivo = { ...lista(), pessoas: [{ id: ana, dia: '2026-08-19', motivo: 'x' }] };
      expect(await mandar(comMotivo)).toEqual([400, 'CORPO_INVALIDO', 'Campo que a tela não manda: "motivo".']);
      expect(await gravadas()).toHaveLength(1);
    });

    it('dois aparelhos ao mesmo tempo: as mesmas datas entram uma vez, e as diferentes não passam uma por cima da outra', async () => {
      const { presidente, ana, bia } = await semDatas();
      const mandar = (id: string, dia: string) => () => datas().gravar(presidente, null, lista([id, dia]));
      const iguais = await banco.juntas(mandar(ana, '2026-08-19'), mandar(ana, '2026-08-19'));
      expect(iguais.map((r) => r.status === 'fulfilled' && r.value.gravadas).sort()).toEqual([0, 1]);
      expect(codigos(await banco.juntas(mandar(bia, '2026-08-19'), mandar(bia, '2026-08-20')))).toEqual(['DATAS_MUDARAM', 'feito']);
      expect(await gravadas()).toHaveLength(3);
    });

    it('o mesmo toque com outra data, ou de outra pessoa, é recusado; sem a trilha, nenhuma entra', async () => {
      const { presidente, gerente, ana, bia } = await semDatas();
      const corpo = lista([ana, '2026-08-19']);
      await expect(datas(banco.db, banco.semTrilha).gravar(presidente, null, corpo)).rejects.toThrow('falha de propósito');
      expect(await gravadas()).toHaveLength(1);
      await datas().gravar(presidente, null, corpo);
      const usado = [409, 'PEDIDO_USADO', 'Este toque já foi usado para outra coisa. Atualize a tela e tente de novo.'];
      expect(await recusou(datas().gravar(presidente, null, { ...corpo, pessoas: [{ id: ana, dia: '2026-08-20' }] }))).toEqual(usado);
      expect(await recusou(datas().gravar(presidente, null, { ...corpo, pessoas: [{ id: bia, dia: '2026-08-19' }] }))).toEqual(usado);
      expect(await recusou(datas().gravar(gerente, banco.centro.id, corpo))).toEqual(usado);
    });

    it('o gerente preenche a loja dele; quem é do nível dele ele vê que falta, e quem preenche é o presidente', async () => {
      const { gerente, ana } = await semDatas();
      const marina = await banco.pessoa(T, 'Marina', banco.centro, { funcao: 'Gerente', nivel: 'gerente' });
      const l = await datas().ler(gerente, banco.centro.id);
      expect([l.pessoas.map((x) => x.nome), l.comOPresidente, l.prontas]).toEqual([['Ana', 'Bia'], 1, 1]);
      expect(await recusou(datas().gravar(gerente, banco.centro.id, lista([ana, '2026-08-19'], [marina, '2026-08-19'])))).toEqual([
        403, 'NIVEL', 'Os dados de quem é do seu nível, quem anota é o presidente.',
      ]);
      expect((await recusou(datas().ler(suporteDe(gerente), banco.centro.id)))[1]).toBe('SO_LEITURA');
      expect(await gravadas()).toHaveLength(1);
    });
  });

  describe('a foto do papel assinado', () => {
    const arquivo = (texto = 'uma') => ({ buffer: foto(texto) });
    /** O Téo com o treino do moedor e a Bia com um avental novo, os dois sem confirmar. */
    const esperando = async (confirma: 'celular' | 'papel') => {
      const c = await banco.equipeDoDesenho();
      if (confirma === 'papel') await banco.novo('sst_ajuste', { tenant_id: T, confirma });
      const treino = await entregas().treino(c.presidente, null, c.gente.teo, { treino: 'moedor', dia: '2027-02-22', ensinou: 'Rafael', ...toque(await abrir(c.presidente, c.gente.teo)) });
      const entrega = await entregas().entrega(c.presidente, null, c.gente.bia, { peca: 'Avental', dia: '2027-02-23', quantidade: 1, ...toque(await abrir(c.presidente, c.gente.bia)) });
      return { ...c, treino: treino.anotacao!.split('/')[1], entrega: entrega.anotacao!.split('/')[1] };
    };
    const fotos = () => q(`select treino_id::text as treino, entrega_id::text as entrega, arquivo_mime as mime, enviado_por_nome as quem from sst_papel where tenant_id = $1 order by enviado_em`, [T]);
    const doAvental = (g: GavetaDaPessoa) => g.equipamento.find((x) => x.titulo === 'Avental')!;

    it('no ajuste "no papel", é ela que confirma o treino e a entrega; a mesma foto não entra duas vezes', async () => {
      const { presidente, gerente, gente, treino, entrega } = await esperando('papel');
      const r = await papeis().guardar(gerente, banco.centro.id, gente.teo, 'treino', treino, {}, arquivo());
      expect(r).toMatchObject({ feito: 'Foto guardada. Está confirmado.', repetido: false, anotacao: `treino/${treino}` });
      expect(r.gaveta!.treinos[1]).toMatchObject({ selo: { tom: 'ok', texto: 'Feito' }, texto: expect.stringMatching(/Confirmou no papel, em \d\d\/\d\d\/\d{4}\.$/) });
      const b = await papeis().guardar(gerente, banco.centro.id, gente.bia, 'entrega', entrega, undefined, arquivo());
      expect(doAvental(b.gaveta!)).toMatchObject({ selo: { texto: 'Confirmou' } });
      expect(await q(`select confirmado_como as como from sst_treino where id = $1 union all select confirmado_como from sst_entrega where id = $2`, [treino, entrega])).toEqual([{ como: 'papel' }, { como: 'papel' }]);
      expect(await fotos()).toEqual([
        { treino, entrega: null, mime: 'image/png', quem: 'Gil Gerente' }, { treino: null, entrega, mime: 'image/png', quem: 'Gil Gerente' },
      ]);
      expect((await banco.trilha('papel')).slice(0, 2)).toEqual([
        { detalhe: { pessoa: 'Bia', papel: 'entrega de avental', dia: '2027-02-23' }, de: gente.bia, loja: banco.centro.id },
        { detalhe: { pessoa: 'Téo', papel: 'treino do moedor', dia: '2027-02-22' }, de: gente.teo, loja: banco.centro.id },
      ]);
      const trilhas = await banco.naTrilha('papel');
      expect(await papeis().guardar(presidente, null, gente.teo, 'treino', treino, {}, arquivo())).toMatchObject({ feito: 'A foto já estava guardada.', repetido: true });
      expect(await recusou(papeis().guardar(presidente, null, gente.teo, 'treino', treino, {}, arquivo('outra')))).toEqual([
        409, 'FOTO_JA_GUARDADA', 'Já há uma foto deste papel. Se ela está errada, desfaça e anote de novo.',
      ]);
      expect([(await fotos()).length, await banco.naTrilha('papel')]).toEqual([2, trilhas]);
    });

    it('no ajuste "no celular", quem confirma é a pessoa: a foto da lista só acompanha o treino, e a da entrega não entra', async () => {
      const { presidente, gente, treino, entrega } = await esperando('celular');
      const r = await papeis().guardar(presidente, null, gente.teo, 'treino', treino, {}, arquivo());
      expect(r).toMatchObject({ feito: 'Foto guardada.', gaveta: { esperando: { quantos: 1 } } });
      expect(r.gaveta!.treinos[1]).toMatchObject({ selo: { texto: 'Falta confirmar' } });
      expect(await recusou(papeis().guardar(presidente, null, gente.bia, 'entrega', entrega, {}, arquivo()))).toEqual([409, 'CONFIRMA_NO_CELULAR', 'Quem confirma que recebeu é Bia, no celular.']);
      expect(await fotos()).toHaveLength(1);
    });

    it('duas ao mesmo tempo: uma entra, e a outra acha a dela já guardada', async () => {
      const { presidente, gente, treino } = await esperando('papel');
      const mandar = (texto: string) => () => papeis().guardar(presidente, null, gente.teo, 'treino', treino, {}, arquivo(texto));
      expect((await banco.juntas(mandar('uma'), mandar('uma'))).map((r) => r.status === 'fulfilled' && r.value.repetido).sort()).toEqual([false, true]);
      expect(await fotos()).toHaveLength(1);
    });

    it('o que não é foto nem PDF, o campo a mais, a linha de outra pessoa e a leitura do extintor: nada é guardado', async () => {
      const { presidente, gerente, gente, treino, entrega } = await esperando('papel');
      const guardar = (id: string, que: string, linha: string, corpo: unknown = {}, a: { buffer?: Buffer } | undefined = arquivo()) => recusou(papeis().guardar(presidente, null, id, que, linha, corpo, a));
      expect(await guardar(gente.teo, 'treino', treino, {}, { buffer: Buffer.from('<html>laudo</html>') })).toEqual([400, 'ARQUIVO_INVALIDO', 'Mande uma foto (JPG, PNG ou WebP) ou um PDF.']);
      for (const nenhum of [{ buffer: Buffer.alloc(0) }, {}]) expect((await guardar(gente.teo, 'treino', treino, {}, nenhum))[1]).toBe('ARQUIVO_FALTA');
      expect(await guardar(gente.teo, 'treino', treino, { motivo: 'x' })).toEqual([400, 'CORPO_INVALIDO', 'Campo que a tela não manda: "motivo".']);
      const naoAchou = [404, 'ANOTACAO_NAO_ENCONTRADA', 'Esta anotação não está mais aqui. Abra de novo.'];
      const [exame] = await q(`select id::text as id from sst_exame where colaborador_id = $1`, [gente.teo]);
      // O papel do exame não tem onde entrar, nem com o endereço escrito à mão.
      for (const [id, que, linha] of [[gente.bia, 'treino', treino], [gente.teo, 'entrega', treino], [gente.teo, 'exame', exame.id], [gente.teo, 'treino', randomUUID()], [gente.bia, 'constructor', entrega]])
        expect(await guardar(id, que, linha)).toEqual(naoAchou);
      expect((await recusou(papeis().guardar(gerente, banco.centro.id, gente.caique, 'treino', treino, {}, arquivo())))[1]).toBe('PESSOA_NAO_ENCONTRADA');
      const aLer = await banco.treino(gente.luana, { treino: 'extintor', dia: '2027-02-23', confirmado: false });
      expect(await guardar(gente.luana, 'treino', aLer)).toEqual([409, 'CONFIRMA_NO_CELULAR', 'O texto do extintor quem confirma é Luana, no celular.']);
      await expect(papeis(banco.db, banco.semTrilha).guardar(presidente, null, gente.teo, 'treino', treino, {}, arquivo())).rejects.toThrow('falha de propósito');
      expect(await fotos()).toEqual([]);
      expect((await q(`select confirmado_em from sst_treino where id = $1`, [treino]))[0].confirmado_em).toBeNull();
    });

    it('quem abre a gaveta baixa a foto, com o nome montado pelo Regem; de outra loja, de outra pessoa ou depois de desfeita, não', async () => {
      const { presidente, gerente, gerenteDoNorte, gente, treino } = await esperando('papel');
      const g = (await papeis().guardar(presidente, null, gente.teo, 'treino', treino, {}, arquivo())).gaveta!;
      const id = g.treinos[1].botoes.find((b) => b.fazer === 'ver_papel')!.alvo!;
      const a = await papeis().ver(gerente, banco.centro.id, gente.teo, id.toUpperCase());
      expect([a.mime, a.nome, a.bytes.equals(foto('uma'))]).toEqual(['image/png', 'treino do moedor 2027-02-22.png', true]);
      expect((await papeis().ver(suporteDe(gerente), banco.centro.id, gente.teo, id)).nome).toBe(a.nome);
      const naoAchou = [404, 'FOTO_NAO_ENCONTRADA', 'Esta foto não está mais aqui. Abra de novo.'];
      expect((await recusou(papeis().ver(gerenteDoNorte, banco.norte.id, gente.teo, id)))[1]).toBe('PESSOA_NAO_ENCONTRADA');
      for (const [pessoa, papel] of [[gente.bia, id], [gente.teo, randomUUID()], [gente.teo, 'x']]) expect(await recusou(papeis().ver(presidente, null, pessoa, papel))).toEqual(naoAchou);
      await q(`update sst_treino set desfeito_em = clock_timestamp(), desfeito_por_nome = 'Paula' where id = $1`, [treino]);
      expect(await recusou(papeis().ver(presidente, null, gente.teo, id))).toEqual(naoAchou);
    });
  });

  it('desligada, as datas e a foto não leem o pedido nem o banco', async () => {
    const { presidente } = await banco.equipeDoDesenho();
    const nenhum = new Proxy({}, { get: () => { throw new Error('leu o banco'); } });
    try {
      delete process.env.SAUDE_E_SEGURANCA;
      const [d, p] = [datas(nenhum), papeis(nenhum)];
      for (const mandar of [
        () => d.ler(presidente, null), () => d.gravar(presidente, null, {}), () => p.guardar(presidente, null, randomUUID(), 'treino', randomUUID(), {}, undefined),
        () => p.ver(presidente, null, randomUUID(), randomUUID()),
      ])
        expect(await recusou(mandar)).toEqual([409, 'SAUDE_INDISPONIVEL', 'A saúde e segurança ainda não está disponível.']);
    } finally {
      process.env.SAUDE_E_SEGURANCA = '1';
    }
  });
}
