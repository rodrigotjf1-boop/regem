import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { jpegDe, paginasDoPdf } from '../../common/abrir-pdf.teste-spec';
import { travaDaEmpresa } from './alimentos.comum';
import { AGORA, codigos, recusaDe, type BancoDosAlimentos } from './banco-dos-alimentos.teste-spec';
import { assinarPeca, gravarAEquipe, PIN, recusa, servicosDaEquipe, type CenarioDaCozinha, type ServicosDaEquipe } from './equipe-da-cozinha.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PIAS, OS AJUSTES E A PASTA DO FISCAL no banco de verdade. As frases e as folhas da pasta estão em `pasta-e-cartaz.spec.ts`, sem banco.

/** O papel e a pia, em foto: o começo de um JPEG de verdade. */
const FOTO = jpegDe(600, 900);
const paginas = (pdf: Buffer): number => paginasDoPdf(pdf).length;

export function provaDaLojaEDaPasta(banco: BancoDosAlimentos): void {
  const { q, T, T2 } = banco;

  describe('as pias, os ajustes e a pasta do fiscal', () => {
    let c: CenarioDaCozinha;
    let s: ServicosDaEquipe;

    const juntas = <V>(...tarefas: Array<() => Promise<V>>) => banco.aoMesmoTempo((x) => x.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(T)]), tarefas);
    const papel = (tipo: string, nome: string, o: Record<string, unknown> = {}) =>
      banco.novo('vencimento_papel', {
        tenant_id: T, unidade_id: banco.centro.id, tipo, categoria: 'higiene', nome, vence_em: '2027-06-30', folga_dias: 15, quem_abre: 'loja', situacao: 'guardado', arquivo: FOTO, arquivo_nome: 'papel.jpg',
        arquivo_mime: 'image/jpeg', arquivo_bytes: FOTO.length, ...o,
      });

    beforeEach(async () => {
      c = await gravarAEquipe(banco);
      s = servicosDaEquipe(banco);
    });

    // ─── As pias ──────────────────────────────────────────────────────────

    describe('as pias', () => {
      const incluir = (nome: string, u: AuthUser = c.gerente) => s.pias.incluir(u, banco.centro.id, { lojaId: banco.centro.id, nome });
      const foto = (t = T) => `https://arquivos.exemplo.org.br/uploads/${t}/${randomUUID()}.jpg`;

      it('a lista da loja, a foto do cartaz e o que a aba diz', async () => {
        await incluir('Cozinha');
        jest.setSystemTime(new Date(AGORA.getTime() + 60_000)); // a lista sai na ordem em que cada pia entrou
        const r = await incluir('Banheiro da equipe');
        expect(r).toMatchObject({ feito: 'Guardado. Falta a foto do cartaz colado.', repetido: false, pias: { texto: '0 de 2 pias com a foto', situacao: 'falta', chip: 'Faltam 2' } });
        expect(await incluir('cozinha')).toMatchObject({ feito: 'Esta pia já está na lista.', repetido: true });

        const [pia] = r.pias.lista;
        const ref = foto();
        const comFoto = await s.pias.porFoto(c.gerente, banco.centro.id, pia.id, { lojaId: banco.centro.id, versao: pia.versao, fotoRef: ref });
        expect(comFoto).toMatchObject({ feito: 'Foto guardada.', pias: { texto: '1 de 2 pias com a foto', chip: 'Falta 1' } });
        expect(comFoto.pias.lista[0]).toMatchObject({ nome: 'Cozinha', foto: ref, texto: 'Foto de 19/01/2027, por Gil Gerente' });
        expect(await s.pias.porFoto(c.gerente, banco.centro.id, pia.id, { lojaId: banco.centro.id, versao: pia.versao, fotoRef: ref })).toMatchObject({ repetido: true });
        // A foto de outra empresa não entra, e a versão velha é avisada.
        expect((await recusa(s.pias.porFoto(c.gerente, banco.centro.id, pia.id, { lojaId: banco.centro.id, versao: comFoto.pias.lista[0].versao, fotoRef: foto(T2) })))[0]).toBe(400);
        await recusaDe(s.pias.porFoto(c.gerente, banco.centro.id, pia.id, { lojaId: banco.centro.id, versao: pia.versao, fotoRef: foto() }), 'MUDOU');

        const outra = comFoto.pias.lista[1];
        await recusaDe(s.pias.mudarNome(c.gerente, banco.centro.id, outra.id, { lojaId: banco.centro.id, versao: outra.versao, nome: 'COZINHA' }), 'NOME_REPETIDO');
        expect(await s.pias.tirar(c.gerente, banco.centro.id, outra.id, { lojaId: banco.centro.id, versao: outra.versao })).toMatchObject({ feito: '"Banheiro da equipe" saiu da lista.', pias: { situacao: 'ok', chip: 'Em dia' } });
        expect(await recusa(s.pias.tirar(c.gerente, banco.centro.id, outra.id, { lojaId: banco.centro.id, versao: outra.versao }))).toEqual([404, 'PIA_NAO_ENCONTRADA']);
        await incluir('Banheiro da equipe'); // o nome da que saiu pode voltar
        expect((await banco.trilhaDaqui('pia_foto'))[0]).toMatchObject({ detalhe: { pia: 'Cozinha' }, loja: banco.centro.id });
      });

      it('duas ao mesmo tempo com o mesmo nome viram uma, e a de outra loja não é minha', async () => {
        expect(codigos(await juntas(() => incluir('Cozinha'), () => incluir('Cozinha', c.presidente)))).toEqual(['feito', 'feito']);
        const lista = await q(`select id::text as id from alimentos_pia where tenant_id = $1 and tirada_em is null`, [T]);
        expect(lista).toHaveLength(1);
        expect((await recusa(s.pias.mudarNome(c.gerenteDoNorte, banco.norte.id, lista[0].id, { lojaId: banco.norte.id, versao: 'a'.repeat(24), nome: 'Outra' })))[0]).toBe(404);
        expect((await recusa(s.pias.incluir(c.gerenteDoNorte, banco.norte.id, { lojaId: banco.centro.id, nome: 'Invasora' })))[0]).toBe(404);
      });
    });

    // ─── Os ajustes ───────────────────────────────────────────────────────

    it('os ajustes de fábrica, o que muda e quem muda', async () => {
      const a = await s.ajustes.ler(c.gerente, banco.centro.id);
      expect(a).toMatchObject({ podeMudar: false, repetir: 12, cursoOnde: null, lerAnvisa: true, quemChama: 'gerente', saiu: false, responsavelId: c.gente.Marina });
      expect(a.candidatos.map((x) => x.nome)).toEqual(expect.arrayContaining(['Marina', 'Bia', 'Paula Presidente']));
      expect(a.candidatos.map((x) => x.nome)).not.toContain('Diego');

      const mudar = (o: any, u: AuthUser = c.presidente) => s.ajustes.mudar(u, null, { lojaId: banco.centro.id, versao: a.versao, ...o });
      expect(await recusa(mudar({ repetir: 6 }, { ...c.gerente } as AuthUser))).toEqual([403, 'SO_PRESIDENTE']);
      const r = await mudar({ repetir: 24, quemChama: 'os_dois', cursoOnde: 'https://curso.exemplo.org.br' });
      expect(r).toMatchObject({ feito: 'Ajustes salvos.', repetido: false, ajustes: { repetir: 24, quemChama: 'os_dois', cursoOnde: 'https://curso.exemplo.org.br/', lerAnvisa: true, responsavelId: c.gente.Marina } });
      expect(await mudar({ repetir: 24 })).toMatchObject({ feito: 'Já estava assim.', repetido: true }); // igual vem antes da versão
      const corpo = await recusaDe(mudar({ repetir: 6 }), 'MUDOU');
      expect(corpo.details.ajustes).toMatchObject({ repetir: 24 });
      expect((await banco.trilhaDaqui('ajustes'))[0].detalhe).toEqual({
        de: { repetir: '12 meses', cursoOnde: 'nenhum', quemChama: 'O gerente, depois o presidente' }, para: { repetir: '24 meses', cursoOnde: 'https://curso.exemplo.org.br/', quemChama: 'Os dois ao mesmo tempo' },
      });
      // Repetir a cada 24 meses muda a conta: o Téo, que ia vencer, fica em dia.
      expect((await s.equipe.aba(c.gerente, banco.centro.id)).pessoas.find((p) => p.nome === 'Téo')).toMatchObject({ situacao: 'ok' });
      await recusaDe(s.ajustes.mudar(c.presidente, null, { lojaId: banco.centro.id, versao: r.ajustes.versao, responsavelId: c.gente.Diego }), 'PESSOA_NAO_ENCONTRADA');
      // A outra loja continua com os de fábrica.
      expect(await s.ajustes.ler(c.presidente, null, banco.norte.id)).toMatchObject({ repetir: 12, quemChama: 'gerente' });
    });

    it('quem respondia e saiu da loja: a tela diz que falta alguém', async () => {
      await banco.saiu(c.gente.Marina, '2027-01-10');
      expect(await s.ajustes.ler(c.presidente, null, banco.centro.id)).toMatchObject({ responsavelId: null, saiu: true });
      expect((await s.equipe.aba(c.gerente, banco.centro.id)).responde).toBeNull();
    });

    // ─── A pasta ──────────────────────────────────────────────────────────

    it('a pasta vazia abre do mesmo jeito, e diz o que falta', async () => {
      const a = await s.equipe.aba(c.gerente, banco.centro.id);
      expect(a.pasta).toEqual([
        { parte: 'procedimentos', nome: 'Manual e procedimentos', texto: '0 de 4 assinados, e falta o manual', ok: false },
        { parte: 'planilhas', nome: 'Planilhas de temperatura', texto: 'A loja não mede pelo Regem. Junte a planilha de papel', ok: false },
        { parte: 'cursos', nome: 'Certificados do curso', texto: '4 de 5 pessoas', ok: false },
        { parte: 'licenca', nome: 'Licença sanitária', texto: 'Não está em Vencimentos', ok: false },
        { parte: 'agua', nome: "Limpeza da caixa-d'água", texto: 'Não está em Vencimentos', ok: false },
        { parte: 'pragas', nome: 'Dedetização', texto: 'Não está em Vencimentos', ok: false },
      ]);
      const r = await s.pasta.montar(c.gerente, banco.centro.id);
      expect(r.nome).toBe('Pasta para a fiscalização - Loja Centro - 19-01-2027.pdf');
      expect(r.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(paginas(r.bytes)).toBe(2); // a primeira folha e a do curso
      expect((await banco.trilhaDaqui('pasta_montada'))[0]).toMatchObject({ loja: banco.centro.id, detalhe: { incompletas: expect.arrayContaining(['Dedetização']) } });
    });

    it('com o que a loja tem: o texto assinado, a planilha do mês e os papéis, cada um na folha dele', async () => {
      await banco.comPin(c.presidente, PIN);
      await assinarPeca(s, c.presidente, banco.centro, 'higiene');
      const geladeira = await banco.novo('aparelho', { id: randomUUID(), tenant_id: T, unidade_id: banco.centro.id, nome: 'Geladeira 1', tipo: 'geladeira' });
      await banco.novo('cozinha_medida', { id: randomUUID(), tenant_id: T, unidade_id: banco.centro.id, aparelho_id: geladeira, valor: 4, limite: 5, medido_em: '2027-01-18T13:00:00Z', origem: 'tela' });
      await papel('pragas', 'Controle de pragas', { orgao: 'Empresa de teste' });
      await papel('licenca_sanitaria', 'Licença da Vigilância', { quem_abre: 'presidente' });
      await papel('caixa_dagua', "Limpeza da caixa-d'água", { arquivo: Buffer.from('%PDF-1.4 teste'), arquivo_mime: 'application/pdf', arquivo_nome: 'agua.pdf' });

      const doGerente = await s.equipe.aba(c.gerente, banco.centro.id);
      const linha = (a: typeof doGerente, parte: string) => a.pasta.find((x) => x.parte === parte);
      expect(linha(doGerente, 'licenca')).toMatchObject({ texto: 'Só o presidente abre este papel. Peça a ele', ok: false });
      expect(linha(doGerente, 'pragas')).toMatchObject({ texto: 'Vale até 30/06/2027', ok: true });
      expect(linha(doGerente, 'agua')).toMatchObject({ ok: true });
      expect(linha(await s.equipe.aba(c.presidente, banco.centro.id), 'licenca')).toMatchObject({ texto: 'Vale até 30/06/2027', ok: true });

      const doPresidente = await s.pasta.montar(c.presidente, null, banco.centro.id);
      const deleSo = await s.pasta.montar(c.gerente, banco.centro.id);
      expect(paginas(doPresidente.bytes)).toBe(paginas(deleSo.bytes) + 1); // a licença só sai na dele
      // Cada foto que entrou fica anotada em Vencimentos como aberta: a de pragas duas vezes, e a licença só pelo presidente. O PDF não entra.
      const aberturas = await q(`select p.tipo, e.quem_nome as quem from vencimento_evento e join vencimento_papel p on p.id = e.papel_id where e.tenant_id = $1 and e.acao = 'abriu_arquivo' order by p.tipo, e.criado_em`, [T]);
      expect(aberturas).toEqual([{ tipo: 'licenca_sanitaria', quem: 'Paula Presidente' }, { tipo: 'pragas', quem: 'Paula Presidente' }, { tipo: 'pragas', quem: 'Gil Gerente' }]);
    });

    it('a parte que falha vira uma linha, e a pasta sai; o papel vencido e o que não se aplica são ditos', async () => {
      const cai = async () => {
        throw new Error('falha de propósito');
      };
      await papel('pragas', 'Controle de pragas', { vence_em: '2027-01-10' });
      await papel('caixa_dagua', "Limpeza da caixa-d'água", { situacao: 'nao_se_aplica', vence_em: null, arquivo: null, arquivo_nome: null, arquivo_mime: null, arquivo_bytes: null });
      const a = await s.equipe.aba(c.gerente, banco.centro.id);
      expect(a.pasta.find((x) => x.parte === 'pragas')).toMatchObject({ texto: 'Venceu em 10/01/2027', ok: false });
      expect(a.pasta.some((x) => x.parte === 'agua')).toBe(false);

      const torto = servicosDaEquipe(banco, { vencimentos: { arquivo: cai }, cozinha: { mes: cai } });
      expect((await torto.pasta.montar(c.gerente, banco.centro.id)).bytes.length).toBeGreaterThan(1000);
      const semPapeis = servicosDaEquipe(banco, { db: banco.queFalha('p.numero, p.orgao, to_char(p.vence_em') });
      expect((await semPapeis.equipe.aba(c.gerente, banco.centro.id)).pasta.find((x) => x.parte === 'pragas')).toMatchObject({ texto: 'Não consegui ler agora. Tente de novo', ok: false });
    });

    it('o papel suspeito não vai para a pasta, nem o de outra loja', async () => {
      await q(`insert into vencimento_ficha (papel_id, tenant_id, versao, suspeito) values ($1, $2, 1, true)`, [await papel('pragas', 'Papel estranho'), T]);
      await papel('licenca_sanitaria', 'Da outra loja', { unidade_id: banco.norte.id });
      const a = await s.equipe.aba(c.gerente, banco.centro.id);
      expect(a.pasta.find((x) => x.parte === 'licenca')).toMatchObject({ texto: 'Não está em Vencimentos' });
      expect(a.pasta.find((x) => x.parte === 'pragas')).toMatchObject({ texto: 'Não está em Vencimentos' });
    });

    it('o cartaz sai com o tempo de esfregar onde a regra do estado o diz', async () => {
      const doRio = await s.equipe.cartaz(c.gerente, banco.centro.id);
      const deSP = await s.equipe.cartaz(c.gerenteDoNorte, banco.norte.id);
      expect([paginas(doRio.bytes), paginas(deSP.bytes)]).toEqual([1, 1]);
      expect(doRio.nome).toBe('Cartaz de lavar as mãos.pdf');
      const texto = (r: { bytes: Buffer }) => paginasDoPdf(r.bytes).join('').replace(/\s+/g, '');
      expect([texto(doRio), texto(deSP)].map((t) => t.includes('40segundos'))).toEqual([false, true]);
    });
  });
}
