import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { TIPO_DO_PROGRAMA } from '../vencimentos/vencimentos.regras';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { codigos, recusou, type BancoDaSaude, type LojaDoTeste } from './banco-da-saude.teste-spec';
import { suporteDe } from './lista-pg.teste-spec';
import { botoesDe, item } from './loja-pg.teste-spec';
import { SaudeAcoesService } from './saude-acoes.service';
import { SaudeLojaService } from './saude-loja.service';
import { SaudeProgramaService } from './saude-programa.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE SE GRAVA NA PARTE "LOJA" (fase SS2): o programa de riscos com o papel dele em Vencimentos, e as ações. Tudo ou nada, uma vez só, e só
// na loja de quem pede.

/** Uma foto que o servidor reconhece, com o conteúdo que a prova quiser. */
export const fotoDe = (texto: string): { buffer: Buffer } => ({ buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(texto)]) });
export const pdfDe = (texto: string): { buffer: Buffer } => ({ buffer: Buffer.from(`%PDF-1.4\n${texto}\n%%EOF`) });

export function provaDasGravacoesDaLoja(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const ver = (u: AuthUser, loja: LojaDoTeste, unidade: string | null = null) => new SaudeLojaService(banco.db).ver(u, unidade, { loja: loja.id });
  const vencimentos = (db: any = banco.db) => new VencimentosService(db, banco.auditoria);
  const programas = (db: any = banco.db, trilha = banco.auditoria) => new SaudeProgramaService(db, trilha, vencimentos(db));
  const acoes = (db: any = banco.db, trilha = banco.auditoria) => new SaudeAcoesService(db, trilha);

  describe('o programa de riscos', () => {
    const papeis = () =>
      q(
        `select id::text as id, nome, categoria, to_char(vence_em, 'YYYY-MM-DD') as vence, folga_dias as folga, arquivo_mime as mime, substituido_em is not null as velho, unidade_id::text as loja
           from vencimento_papel where tenant_id = $1 and tipo = $2 order by criado_em, id`, [T, TIPO_DO_PROGRAMA],
      );
    const vivos = () => q(`select papel_id::text as papel, to_char(feito_em, 'YYYY-MM-DD') as dia, saude_mental as mental from sst_programa where tenant_id = $1 and unidade_id = $2 and desfeito_em is null order by feito_em`, [T, banco.centro.id]);
    const corpo = async (u: AuthUser, feitoEm: string, saudeMental = 'sim') => ({ feitoEm, saudeMental, versao: (await ver(u, banco.centro)).versao, pedido: randomUUID() });

    it('"Já foi revisto" guarda a data e o papel juntos: o item fica em dia, e o papel está em Vencimentos com o prazo dele', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      const c = await corpo(presidente, '2027-02-22');
      const r = await programas().revisto(presidente, null, banco.centro.id, c, pdfDe('programa novo'));
      expect(r).toMatchObject({ feito: 'Anotado. Vale até 22/02/2029.', repetido: false });
      expect(item(r.loja, 'programa')).toMatchObject({ selo: 'Em dia', tom: 'ok' });
      expect(r.loja.faixa.titulo).toBe('Moedor de carne: sem treino');
      const [papel] = await papeis();
      expect(papel).toMatchObject({ nome: 'Programa de riscos', categoria: 'outro', vence: '2029-02-22', folga: 60, mime: 'application/pdf', velho: false, loja: banco.centro.id });
      expect((await vivos()).at(-1)).toEqual({ papel: papel.id, dia: '2027-02-22', mental: true });
      expect((await banco.trilha('programa'))[0]).toEqual({ detalhe: { dia: '2027-02-22', saudeMental: true }, de: null, loja: banco.centro.id });
      // A rede que repete recebe a mesma resposta; o mesmo toque com outro dia, não.
      const trilhas = await banco.naTrilha('programa');
      expect(await programas().revisto(presidente, null, banco.centro.id, c, pdfDe('programa novo'))).toMatchObject({ feito: 'Já estava anotado.', repetido: true });
      expect((await recusou(programas().revisto(presidente, null, banco.centro.id, { ...c, feitoEm: '2027-02-21' }, pdfDe('programa novo'))))[1]).toBe('PEDIDO_USADO');
      expect([(await papeis()).length, await banco.naTrilha('programa')]).toEqual([1, trilhas]);
    });

    it('sem a parte da saúde mental, a data entra e o item continua pedindo; o "não sei" fica sem resposta', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      const r = await programas().revisto(presidente, null, banco.centro.id, await corpo(presidente, '2027-02-20', 'nao'));
      expect(r.feito).toBe('Anotado. Ainda há o que rever.');
      expect(item(r.loja, 'programa').sub).toBe('Falta a parte da saúde mental');
      expect((await papeis())[0]).toMatchObject({ vence: '2029-02-20', mime: null });
      await programas().revisto(presidente, null, banco.centro.id, await corpo(presidente, '2027-02-21', 'nao_sei'), fotoDe('outro'));
      expect((await vivos()).at(-1)).toMatchObject({ dia: '2027-02-21', mental: null });
    });

    it('a revisão seguinte troca o papel em Vencimentos e exige o arquivo; a data não anda para trás', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      await programas().revisto(presidente, null, banco.centro.id, await corpo(presidente, '2027-01-10'), pdfDe('um'));
      const c = await corpo(presidente, '2027-02-22');
      expect(await recusou(programas().revisto(presidente, null, banco.centro.id, c))).toEqual([400, 'ARQUIVO_FALTA', 'Mande a foto ou o PDF do programa novo: ele entra em Vencimentos no lugar do anterior.']);
      expect(await recusou(programas().revisto(presidente, null, banco.centro.id, { ...c, feitoEm: '2027-01-10' }, pdfDe('dois')))).toEqual([
        400, 'DIA_FORA', 'O programa anotado é de 10/01/2027. O novo tem de ser de depois. Se aquele dia está errado, desfaça e anote de novo.',
      ]);
      expect((await recusou(programas().revisto(presidente, null, banco.centro.id, { ...c, feitoEm: '2027-02-24' }, pdfDe('dois'))))[1]).toBe('DIA_FORA');
      await programas().revisto(presidente, null, banco.centro.id, c, pdfDe('dois'));
      expect((await papeis()).map((x) => [x.vence, x.velho])).toEqual([['2029-01-10', true], ['2029-02-22', false]]);
      expect((await vivos()).map((x) => x.dia)).toEqual(['2025-04-14', '2027-01-10', '2027-02-22']);
    });

    it('em Vencimentos, a data do programa não muda sozinha: quem diz que foi revisto é a parte da loja', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      await programas().revisto(presidente, null, banco.centro.id, await corpo(presidente, '2027-02-22'), pdfDe('um'));
      const [{ id }] = await papeis();
      const recusa = [409, 'VENCIMENTO_DO_PROGRAMA', 'A data deste papel vem do programa de riscos. Anote a revisão em Pessoas › Saúde e segurança, na parte da loja.'];
      expect(await recusou(vencimentos().editar(presidente, null, id, { venceEm: '2030-01-01' }))).toEqual(recusa);
      expect(await recusou(vencimentos().renovar(presidente, null, id, { venceEm: '2030-01-01' }, pdfDe('dois')))).toEqual(recusa);
      expect(await vencimentos().editar(presidente, null, id, { observacao: 'na pasta azul' })).toMatchObject({ mudou: ['a observação'] });
      expect((await papeis())[0].vence).toBe('2029-02-22');
    });

    it('o papel que já estava em Vencimentos é o mesmo: ganha a data, sem virar dois', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      const { id } = await vencimentos().guardar(presidente, null, { unidadeId: banco.centro.id, tipo: TIPO_DO_PROGRAMA, venceEm: '2027-04-14' }, pdfDe('o de sempre'));
      await programas().revisto(presidente, null, banco.centro.id, await corpo(presidente, '2027-02-22'));
      expect(await papeis()).toEqual([expect.objectContaining({ id, vence: '2029-02-22', mime: 'application/pdf', velho: false })]);
      expect((await vivos()).at(-1)!.papel).toBe(id);
    });

    it('ou o papel e a data, ou nenhum; e dois aparelhos ao mesmo tempo anotam uma vez', async () => {
      const { presidente, gerente } = await banco.lojasDoDesenho();
      const c = await corpo(presidente, '2027-02-22');
      await expect(programas(banco.db, banco.semTrilha).revisto(presidente, null, banco.centro.id, c, pdfDe('um'))).rejects.toThrow('falha de propósito');
      expect([(await papeis()).length, (await vivos()).length]).toEqual([0, 1]);
      const r = await banco.juntas(
        () => programas().revisto(presidente, null, banco.centro.id, c, pdfDe('um')), () => programas().revisto(gerente, banco.centro.id, banco.centro.id, { ...c, pedido: randomUUID() }, pdfDe('um')),
      );
      expect(codigos(r)).toEqual(['LOJA_MUDOU', 'feito']);
      expect([(await papeis()).filter((x) => !x.velho).length, (await vivos()).length]).toEqual([1, 2]);
    });

    it('a versão velha recebe a loja de agora; a outra loja, a outra empresa e quem só lê não gravam', async () => {
      const { presidente, gerente, gerenteDoNorte } = await banco.lojasDoDesenho();
      const c = await corpo(presidente, '2027-02-22');
      // A ação nova não mexe no que o diálogo do programa mostrou; outro programa, sim.
      await acoes().criar(presidente, null, banco.centro.id, { oQue: 'Trocar o tapete', quem: (await ver(presidente, banco.centro)).dialogos!.pessoas[0].id, ate: '2027-03-10', pedido: randomUUID() });
      expect((await ver(presidente, banco.centro)).versao).toBe(c.versao);
      await banco.novo('sst_programa', { tenant_id: T, unidade_id: banco.centro.id, feito_em: '2026-05-01', saude_mental: true, pedido: randomUUID(), anotado_por_nome: 'Gil Gerente' });
      const e: any = await programas().revisto(presidente, null, banco.centro.id, c).catch((x) => x);
      expect(e.getResponse()).toMatchObject({ code: 'LOJA_MUDOU', details: { loja: { loja: { nome: 'Loja Centro' } } } });
      expect((await recusou(programas().revisto(gerenteDoNorte, banco.norte.id, banco.centro.id, c)))[1]).toBe('LOJA_NAO_ENCONTRADA');
      await banco.loja(T2, 'Loja da vizinha');
      const deFora = await banco.usuario(T2, 'Outro Presidente', 'presidente', null);
      expect((await recusou(programas().revisto(deFora, null, banco.centro.id, c)))[1]).toBe('LOJA_NAO_ENCONTRADA');
      expect((await recusou(programas().revisto(suporteDe(gerente), banco.centro.id, banco.centro.id, c)))[0]).toBe(403);
      for (const torto of [{ ...c, feitoEm: '2027-02-30' }, { ...c, saudeMental: 'talvez' }, { ...c, versao: 'x' }, { ...c, motivo: 'x' }, null]) expect((await recusou(programas().revisto(presidente, null, banco.centro.id, torto)))[0]).toBe(400);
      expect(await papeis()).toEqual([]);
    });

    it('"Anotei errado": volta o de antes, e o papel continua em Vencimentos até a próxima revisão o acertar', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      await programas().revisto(presidente, null, banco.centro.id, await corpo(presidente, '2027-02-22'), pdfDe('um'));
      const botao = item(await ver(presidente, banco.centro), 'programa').gaveta.pe.find((b) => b.fazer === 'desfazer_programa')!;
      const r = await programas().desfazer(presidente, null, banco.centro.id, botao.alvo!, {});
      expect(r.feito).toBe('Desfeito. O papel continua em Vencimentos.');
      expect(item(r.loja, 'programa')).toMatchObject({ tom: 'crit' });
      expect(await programas().desfazer(presidente, null, banco.centro.id, botao.alvo!, {})).toMatchObject({ repetido: true });
      expect((await papeis())[0].velho).toBe(false);
      await programas().revisto(presidente, null, banco.centro.id, await corpo(presidente, '2027-02-19'));
      expect((await papeis()).map((x) => [x.vence, x.velho])).toEqual([['2029-02-19', false]]);
      for (const x of [botao.alvo!, 'torto']) expect((await recusou(programas().desfazer(presidente, null, banco.norte.id, x, {})))[1]).toBe('ANOTACAO_NAO_ENCONTRADA');
    });

    it('com a peça desligada, Vencimentos não oferece os dois papéis nem os guarda', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      const tipos = async () => (await vencimentos().opcoes(presidente, null)).tipos.map((t: any) => t.tipo).filter((t: string) => ['programa_riscos', 'laudo_moto'].includes(t));
      expect(await tipos()).toEqual(['programa_riscos', 'laudo_moto']);
      delete process.env.SAUDE_E_SEGURANCA;
      try {
        expect(await tipos()).toEqual([]);
        expect((await recusou(vencimentos().guardar(presidente, null, { unidadeId: banco.centro.id, tipo: 'laudo_moto', venceEm: '2028-01-01' })))[1]).toBe('VENCIMENTO_TIPO_INVALIDO');
        expect((await recusou(programas().revisto(presidente, null, banco.centro.id, {})))[1]).toBe('SAUDE_INDISPONIVEL');
      } finally {
        process.env.SAUDE_E_SEGURANCA = '1';
      }
    });
  });

  describe('as ações', () => {
    const aberta = async (u: AuthUser) => {
      const l = await ver(u, banco.centro);
      return { l, marina: l.dialogos!.pessoas.find((x) => x.nome === 'Marina')!.id };
    };
    const linha = (l: Awaited<ReturnType<typeof ver>>, titulo: string) => l.acoes.linhas.find((x) => x.titulo === titulo);
    const alvo = (l: Awaited<ReturnType<typeof ver>>, titulo: string): string => linha(l, titulo)!.botoes.find((b) => b.fazer === 'desfazer_acao')!.alvo!;

    it('anota com dono e data, uma vez só; o texto não fala da saúde de ninguém, e a pessoa é da loja', async () => {
      const { presidente, gente } = await banco.lojasDoDesenho();
      const { marina } = await aberta(presidente);
      const c = { oQue: 'Trocar o tapete da entrada', quem: marina, ate: '2027-03-10', pedido: randomUUID() };
      const r = await acoes().criar(presidente, null, banco.centro.id, c);
      expect(r).toMatchObject({ feito: 'Anotado. Marina tem até 10/03/2027.', repetido: false });
      expect(linha(r.loja, c.oQue)).toMatchObject({ texto: 'Marina. Até quarta, 10/03' });
      expect(r.loja.acoes.conta).toBe('2 de 6 feitas.');
      expect(await acoes().criar(presidente, null, banco.centro.id, c)).toMatchObject({ repetido: true, anotacao: r.anotacao });
      expect((await recusou(acoes().criar(presidente, null, banco.centro.id, { ...c, ate: '2027-03-11' })))[1]).toBe('PEDIDO_USADO');
      expect((await banco.trilha('acao'))[0]).toEqual({ detalhe: { oQue: c.oQue, ate: c.ate }, de: null, loja: banco.centro.id });
      const nova = () => ({ ...c, pedido: randomUUID() });
      expect(await recusou(acoes().criar(presidente, null, banco.centro.id, { ...nova(), quem: gente.diego }))).toEqual([400, 'PESSOA_FORA_DA_LOJA', 'Esta pessoa não está na equipe de Loja Centro.']);
      for (const ate of ['2027-02-22', '2029-02-24']) expect((await recusou(acoes().criar(presidente, null, banco.centro.id, { ...nova(), ate })))[1]).toBe('DIA_FORA');
      for (const oQue of ['x', ' com espaço', 'duas\nlinhas', 'Marina está grávida, trocar a tarefa', 'a'.repeat(161)]) expect((await recusou(acoes().criar(presidente, null, banco.centro.id, { ...nova(), oQue })))[0]).toBe(400);
      expect((await ver(presidente, banco.centro)).acoes.linhas).toHaveLength(6);
    });

    it('"Já foi feita": o dia e a foto de como ficou, que só abre para quem vê a loja', async () => {
      const { presidente, gerente, gerenteDoNorte } = await banco.lojasDoDesenho();
      const titulo = 'Piso antiderrapante na lavagem';
      const id = alvo(await ver(gerente, banco.centro, banco.centro.id), titulo);
      const foto = fotoDe('o piso novo');
      expect(await recusou(acoes().feita(gerente, banco.centro.id, banco.centro.id, id, { dia: '2027-02-22' }, pdfDe('nota')))).toEqual([400, 'ARQUIVO_INVALIDO', 'Mande uma foto (JPG, PNG ou WebP).']);
      const r = await acoes().feita(gerente, banco.centro.id, banco.centro.id, id, { dia: '2027-02-22' }, foto);
      expect(r).toMatchObject({ feito: 'Feita, com a foto guardada.', repetido: false });
      expect(linha(r.loja, titulo)).toMatchObject({ texto: 'Marina. Feita em 22/02/2027', selo: { texto: 'Feita' } });
      expect(r.loja.acoes.conta).toBe('3 de 5 feitas.');
      expect((await banco.trilha('acao_feita'))[0]).toEqual({ detalhe: { oQue: titulo, dia: '2027-02-22', foto: true }, de: null, loja: banco.centro.id });
      expect(await acoes().feita(gerente, banco.centro.id, banco.centro.id, id, { dia: '2027-02-22' }, foto)).toMatchObject({ repetido: true });
      expect(await recusou(acoes().feita(presidente, null, banco.centro.id, id, { dia: '2027-02-20' }))).toEqual([409, 'JA_FEITA', 'Esta ação já foi feita em 22/02/2027. Se o dia está errado, tire e anote de novo.']);
      expect((await recusou(acoes().feita(presidente, null, banco.centro.id, id, { dia: '2027-02-22' }, fotoDe('outra'))))[1]).toBe('FOTO_JA_GUARDADA');
      const fotoId = linha(r.loja, titulo)!.botoes.find((b) => b.fazer === 'ver_foto')!.alvo!;
      const f = await acoes().verFoto(gerente, banco.centro.id, banco.centro.id, fotoId);
      expect([f.bytes.equals(foto.buffer), f.mime, f.nome]).toEqual([true, 'image/png', 'Piso antiderrapante na lavagem.png']);
      expect((await recusou(acoes().verFoto(gerenteDoNorte, banco.norte.id, banco.centro.id, fotoId)))[1]).toBe('LOJA_NAO_ENCONTRADA');
      expect((await recusou(acoes().verFoto(presidente, null, banco.norte.id, fotoId)))[1]).toBe('FOTO_NAO_ENCONTRADA');
    });

    it('o dia da feita é até hoje; a de outra loja não se toca; e tirar da lista não apaga a trilha', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      const id = alvo(await ver(presidente, banco.centro), 'Grade na quina da chapa');
      for (const dia of ['2027-02-24', '2026-02-22']) expect((await recusou(acoes().feita(presidente, null, banco.centro.id, id, { dia })))[1]).toBe('DIA_FORA');
      expect((await recusou(acoes().feita(presidente, null, banco.norte.id, id, { dia: '2027-02-23' })))[1]).toBe('ACAO_NAO_ENCONTRADA');
      for (const x of [id, 'torto']) expect((await recusou(acoes().desfazer(presidente, null, banco.norte.id, x, {})))[1]).toBe('ACAO_NAO_ENCONTRADA');
      await expect(acoes(banco.db, banco.semTrilha).desfazer(presidente, null, banco.centro.id, id, {})).rejects.toThrow('falha de propósito');
      const r = await acoes().desfazer(presidente, null, banco.centro.id, id, {});
      expect([r.feito, r.loja.acoes.conta, linha(r.loja, 'Grade na quina da chapa')]).toEqual(['A ação saiu da lista.', '2 de 4 feitas.', undefined]);
      expect(await acoes().desfazer(presidente, null, banco.centro.id, id, {})).toMatchObject({ repetido: true });
      expect((await banco.trilha('acao_tirada'))[0].detalhe).toEqual({ oQue: 'Grade na quina da chapa' });
    });

    it('a faca cega e o laudo da coifa cabem numa ação; o que alguém tem, não, e a recusa diz a palavra', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      const { marina } = await aberta(presidente);
      const nova = (oQue: string) => acoes().criar(presidente, null, banco.centro.id, { oQue, quem: marina, ate: '2027-03-10', pedido: randomUUID() });
      const antes = await banco.naTrilha('acao');
      const r = await nova('Trocar a função da Bia, que está grávida').catch((e) => e.getResponse());
      expect(r).toMatchObject({ code: 'NAO_CABE_NA_FICHA', message: 'Escreva só o que falta fazer, sem nada sobre a saúde de alguém.', details: { palavras: { oQue: ['grávida'] } } });
      expect(await nova('Ver o atestado dela, que teve culpa').catch((e) => e.getResponse())).toMatchObject({
        message: 'Escreva só o que falta fazer, sem nada sobre a saúde de alguém e sem dizer de quem foi a culpa.', details: { palavras: { oQue: ['atestado', 'culpa'] } },
      });
      expect(await banco.naTrilha('acao')).toEqual(antes);
      for (const t of ['Trocar as facas cegas', 'Refazer o laudo da coifa', 'Guardar o laudo do entregador de moto', 'Comprar luva cirúrgica']) expect(await nova(t)).toMatchObject({ repetido: false });
    });

    it('dois toques ao mesmo tempo anotam uma vez, e quem só lê não vê os botões', async () => {
      const { presidente, gerente } = await banco.lojasDoDesenho();
      const { marina } = await aberta(presidente);
      const c = { oQue: 'Trocar o tapete da entrada', quem: marina, ate: '2027-03-10', pedido: randomUUID() };
      const r = await banco.juntas(() => acoes().criar(presidente, null, banco.centro.id, c), () => acoes().criar(presidente, null, banco.centro.id, c));
      expect(codigos(r)).toEqual(['feito', 'feito']);
      const l = await ver(suporteDe(gerente), banco.centro, banco.centro.id);
      expect([l.acoes.linhas.length, l.acoes.linhas.flatMap((x) => x.botoes), botoesDe(item(l, 'programa').gaveta)]).toEqual([6, [], ['Ver os aparelhos']]);
      expect((await recusou(acoes().criar(suporteDe(gerente), banco.centro.id, banco.centro.id, { ...c, pedido: randomUUID() })))[0]).toBe(403);
    });
  });
}
