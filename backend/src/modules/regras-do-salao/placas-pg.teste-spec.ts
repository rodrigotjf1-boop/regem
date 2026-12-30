import { randomUUID } from 'node:crypto';
import { paginasDoPdf } from '../../common/abrir-pdf.teste-spec';
import { AGORA, codigos, HOJE, onde, recusou, TUDO, type BancoDoSalao, type QuemMexe } from './banco-do-salao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PLACAS contra o Postgres de verdade: o que cada cidade pede, a foto que vale, quando ela fica velha, a arte em PDF e quem vê o quê.

const noDia = (dia: string) => jest.setSystemTime(new Date(`${dia}T13:40:00Z`));

export function provaDasPlacas(banco: BancoDoSalao): void {
  const { q, T, T2 } = banco;

  describe('as placas', () => {
    let quem: QuemMexe;
    const aba = async (u = quem.presidente): Promise<any> => banco.porta.aba(u, onde(u), {});
    const placa = async (qual: string, loja = banco.centro, u = quem.presidente): Promise<any> => (await aba(u)).placas.find((p: any) => p.placa === qual && p.lojaId === loja.id);
    const gaveta = (qual: string, u = quem.gerente, loja = banco.centro): Promise<any> => banco.porta.placa(u, onde(u), qual, { lojaId: loja.id });
    const situacao = async (qual: string, loja = banco.centro): Promise<string> => (await placa(qual, loja))?.situacao;

    beforeEach(async () => {
      quem = await banco.quemMexe();
    });

    it('antes de a loja contar o que faz, não há placa nenhuma; depois, só as que a cidade dela pede e que têm a ver com o que ela faz', async () => {
      const antes = await aba();
      expect(antes).toMatchObject({ presidente: true, podeGravar: true, semCidade: null, placas: [], naoVale: [], noites: [] });
      expect(antes.lojas.map((l: any) => [l.nome, l.onde, l.contou])).toEqual([['Loja Centro', 'São Paulo, SP', false], ['Loja Norte', 'Rio de Janeiro, RJ', false]]);

      await banco.contar(quem.gerente, banco.centro);
      await banco.contar(quem.presidente, banco.norte, { bebida: false, varanda: false });
      const { placas, naoVale } = await aba();
      const da = (loja: string) => placas.filter((p: any) => p.loja === loja).map((p: any) => p.placa).sort();
      expect(da('Loja Centro')).toEqual(['alcool', 'braile', 'codigo', 'couvert', 'crianca', 'fumar', 'lotacao', 'menor', 'mulher', 'preco']);
      // No Rio, o que é do estado e da cidade de São Paulo não aparece; sem bebida, nem o aviso do álcool.
      expect(da('Loja Norte')).toEqual(['codigo', 'couvert', 'crianca', 'lotacao', 'preco']);
      // A regra que a DMS ainda não conferiu aparece como "conferindo", nunca como falta.
      expect(placas.filter((p: any) => p.situacao !== 'falta').map((p: any) => [p.placa, p.situacao, p.linhas])).toEqual([['fumar', 'conferindo', ['A DMS está conferindo a regra', '']]]);
      expect(naoVale.map((x: any) => [x.placa, x.porque])).toEqual([['peso', 'Só para quem vende comida a quilo'], ['meia', 'Só para quem vende ingresso']]);
      // O gerente vê só a loja dele.
      expect([...new Set((await aba(quem.gerenteDoNorte)).placas.map((p: any) => p.loja))]).toEqual(['Loja Norte']);
    });

    it('sem saber onde a loja fica, nenhuma regra aparece, e a tela diz onde preencher', async () => {
      await q(`delete from fiscal_config where unidade_id = $1`, [banco.norte.id]);
      await banco.contar(quem.presidente, banco.norte);
      const a = await aba();
      expect(a.semCidade).toEqual(expect.any(String));
      expect(a.lojas.find((l: any) => l.id === banco.norte.id)).toMatchObject({ onde: null, contou: true });
      expect(a.placas).toEqual([]);
    });

    it('a foto entra em dia, pede outra depois de 3 meses (ou de 6, se a loja quiser) e nunca é apagada do histórico', async () => {
      await banco.contar(quem.gerente, banco.centro);
      await banco.foto(quem.gerente, banco.centro, 'codigo');
      expect(await placa('codigo')).toMatchObject({ situacao: 'ok', linhas: ['Foto de 19/01', 'A próxima é em 19/04'], foto: { dia: HOJE, proxima: '2027-04-19' } });
      noDia('2027-04-19');
      expect(await situacao('codigo')).toBe('ok');
      noDia('2027-04-20');
      expect(await placa('codigo')).toMatchObject({ situacao: 'foto', linhas: ['Foto de 19/01/2027', 'Passou de 3 meses'] });
      await banco.porta.mudarAjustes(quem.presidente, null, { lojaId: banco.centro.id, versao: 1, fotoMeses: 6 });
      expect(await situacao('codigo')).toBe('ok');
      await banco.foto(quem.gerente, banco.centro, 'codigo');
      expect((await gaveta('codigo')).fotos.map((f: any) => [f.dia, f.vale, f.porNome])).toEqual([['2027-04-20', true, 'Gil Gerente'], [HOJE, false, 'Gil Gerente']]);
    });

    it('depois de uma reforma, a foto de antes não vale mais', async () => {
      await banco.contar(quem.gerente, banco.centro);
      await banco.foto(quem.gerente, banco.centro, 'codigo', '2027-01-10');
      await banco.contar(quem.gerente, banco.centro, { reformaEm: '2027-01-15', versao: 1 });
      expect(await placa('codigo')).toMatchObject({ situacao: 'trocar', linhas: ['A loja passou por reforma em 15/01', 'Foto de 10/01'] });
      expect(await recusou(() => banco.contar(quem.gerente, banco.centro, { reformaEm: '2027-01-20', versao: 2 }))).toEqual([400, 'DIA_NO_FUTURO', expect.any(String)]);
    });

    it('a mesma tentativa é uma foto só; a foto de outra empresa não entra', async () => {
      await banco.contar(quem.gerente, banco.centro);
      const corpo = { lojaId: banco.centro.id, id: randomUUID(), fotoRef: banco.fotoRef() };
      const mandar = (o = {}) => banco.porta.porFoto(quem.gerente, onde(quem.gerente), 'codigo', { ...corpo, ...o });
      await mandar();
      expect(await mandar()).toMatchObject({ situacao: 'ok' });
      expect(await q(`select count(*)::int as n from salao_placa_foto where tenant_id = $1`, [T])).toEqual([{ n: 1 }]);
      expect((await banco.trilhaDaqui('foto')).length).toBe(1);
      expect((await recusou(mandar({ fotoRef: banco.fotoRef() })))[1]).toBe('PEDIDO_USADO');
      expect((await recusou(mandar({ id: randomUUID(), fotoRef: banco.fotoRef(T2) })))[1]).toBe('FOTO_INVALIDA');
      // A placa que não existe, a que a cidade não pede e a loja que ainda não contou.
      const na = (qual: string, loja = banco.centro) => recusou(() => banco.porta.porFoto(quem.presidente, null, qual, { lojaId: loja.id, id: randomUUID(), fotoRef: banco.fotoRef() }));
      expect((await na('inventada'))[1]).toBe('PLACA_NAO_ENCONTRADA');
      expect((await na('codigo', banco.norte))[1]).toBe('CONTE_PRIMEIRO');
      await banco.contar(quem.presidente, banco.norte);
      expect((await na('braile', banco.norte))[1]).toBe('PLACA_DE_FORA');
    });

    it('o preço que muda depois da foto deixa a lista da porta velha; a folha baixada depois dela não conta', async () => {
      await banco.contar(quem.gerente, banco.centro);
      const produto = await banco.novo('produto', { tenant_id: T, nome: 'Costela', tipo: 'produzido', preco_venda: 89 });
      const folha = (centavos: number) =>
        banco.novo('cardapio_papel', { tenant_id: T, tipo: 'porta', chave: 'porta', opcoes: '{}', precos: JSON.stringify([{ c: `p:${produto}`, n: 'Costela', p: [centavos] }]) });
      const preco = (reais: number) => q(`update produto set preco_venda = $2 where id = $1`, [produto, reais]);
      // Sem folha do Regem, nada se afirma sobre o preço.
      await banco.foto(quem.gerente, banco.centro, 'preco');
      expect(await situacao('preco')).toBe('ok');
      await folha(8900);
      await banco.foto(quem.gerente, banco.centro, 'preco');
      expect(await situacao('preco')).toBe('ok');
      await preco(94);
      expect(await placa('preco')).toMatchObject({ situacao: 'trocar', linhas: ['O papel está com um preço antigo', 'Foto de 19/01'] });
      await folha(9400);
      expect(await situacao('preco')).toBe('trocar');
      // Com a folha nova na parede, a foto nova está em dia.
      await banco.foto(quem.gerente, banco.centro, 'preco');
      expect(await situacao('preco')).toBe('ok');
      await preco(97);
      await banco.porta.mudarAjustes(quem.presidente, null, { lojaId: banco.centro.id, versao: 1, avisarPreco: false });
      expect(await situacao('preco')).toBe('ok');
    });

    it('"ficou velha" pede outra, com o motivo; tirar a foto devolve a vez à de antes e apaga o arquivo', async () => {
      await banco.contar(quem.gerente, banco.centro);
      const primeira = await banco.foto(quem.gerente, banco.centro, 'codigo', '2027-01-04');
      const segunda = await banco.foto(quem.gerente, banco.centro, 'codigo');
      const velha = (id: string, motivo: string) => banco.porta.ficouVelha(quem.gerente, onde(quem.gerente), id, { lojaId: banco.centro.id, motivo });
      expect(await velha(segunda, '  O papel   rasgou ')).toMatchObject({ situacao: 'trocar', linhas: ['O papel rasgou', 'Foto de 19/01'] });
      // De novo, com outro motivo: fica o primeiro.
      expect(await velha(segunda, 'Caiu')).toMatchObject({ linhas: ['O papel rasgou', 'Foto de 19/01'] });
      const [{ ref }] = await q(`select foto_ref as ref from salao_placa_foto where id = $1`, [segunda]);
      const tirar = (id: string) => banco.porta.tirarFoto(quem.gerente, onde(quem.gerente), id, { lojaId: banco.centro.id });
      expect(await tirar(segunda)).toMatchObject({ situacao: 'ok', foto: { id: primeira } });
      expect(banco.midia.removidas).toEqual([ref]);
      expect(await q(`select foto_ref as ref, tirada_por_nome as por from salao_placa_foto where id = $1`, [segunda])).toEqual([{ ref: null, por: 'Gil Gerente' }]);
      expect((await recusou(velha(segunda, 'Tarde demais')))[1]).toBe('MUDOU_NO_MEIO'); // já tirada
    });

    it('a arte sai com o texto da lei e os números da loja; sem eles, a recusa diz o que falta', async () => {
      await banco.contar(quem.gerente, banco.centro, { lotacao: null });
      const arte = async (qual: string) => {
        const f: any = await banco.porta.arte(quem.gerente, onde(quem.gerente), qual, { lojaId: banco.centro.id });
        return paginasDoPdf(f.getStream().read());
      };
      const semArte = async (qual: string) => (await recusou(() => banco.porta.arte(quem.gerente, onde(quem.gerente), qual, { lojaId: banco.centro.id }))).slice(1);
      expect(await semArte('lotacao')).toEqual(['SEM_ARTE', 'Diga primeiro quantas pessoas a licença permite, em "O que a loja faz".']);
      expect(await semArte('couvert')).toEqual(['SEM_ARTE', 'Marque primeiro o show, com o valor do couvert.']);
      expect((await gaveta('lotacao')).arte).toEqual({ linhas: null, falta: 'lotacao', dica: null });
      await banco.contar(quem.gerente, banco.centro, { lotacao: 120, versao: 1 });
      await banco.show(quem.gerente, banco.centro);
      const daLotacao = await arte('lotacao');
      expect(daLotacao).toHaveLength(1);
      expect(daLotacao[0].replace(/\s+/g, ' ')).toContain('Lotação máxima: 120 pessoas');
      expect((await arte('couvert'))[0].replace(/\s+/g, ' ')).toContain('Couvert artístico: R$ 12,00 por pessoa');
      expect((await gaveta('couvert')).arte.linhas).toEqual(['Couvert artístico: R$ 12,00 por pessoa', 'Só com música ao vivo, das 20:00 às 23:00']);
      // A lista de preços e o braile saem do Cardápio de papel; a placa sem texto na regra diz a dica.
      expect(await gaveta('preco')).toMatchObject({ arte: null, folha: 'porta' });
      expect(await gaveta('menor')).toMatchObject({ arte: { linhas: null, falta: null, dica: expect.stringContaining('anexo do decreto') } });
      expect((await semArte('menor'))[0]).toBe('SEM_ARTE');
      // A regra em conferência não diz a lei nem tem arte.
      expect(await gaveta('fumar')).toMatchObject({ regra: null, arte: null, situacao: 'conferindo' });
      expect((await gaveta('mulher')).regra).toMatchObject({ lei: expect.stringContaining('mulher em risco'), norma: expect.stringContaining('17.621/2023'), conferidaEm: '2026-12-30' });
    });

    it('passados 180 dias da conferência, a regra vira "a DMS está conferindo"; conferida de novo, volta a valer', async () => {
      await banco.contar(quem.gerente, banco.centro);
      noDia('2027-06-28');
      expect(await situacao('codigo')).toBe('falta');
      noDia('2027-06-29');
      expect([...new Set((await aba()).placas.map((p: any) => p.situacao))]).toEqual(['conferindo']);
      await q(`update vencimento_regra set conferida_em = '2027-06-20' where tipo = 'placa_codigo'`);
      expect(await situacao('codigo')).toBe('falta');
    });

    it('quem não pode: a outra loja, a outra empresa, quem só lê, e a tela velha', async () => {
      await banco.contar(quem.gerente, banco.centro);
      const id = await banco.foto(quem.gerente, banco.centro, 'codigo');
      const daOutra = await banco.usuario(T2, 'Vera Vizinha', 'presidente', null);
      await banco.loja(T2, 'Loja da Vizinha');
      expect((await recusou(() => banco.porta.placa(quem.gerenteDoNorte, onde(quem.gerenteDoNorte), 'codigo', { lojaId: banco.centro.id })))[0]).toBe(404);
      expect((await recusou(() => banco.porta.placa(daOutra, null, 'codigo', { lojaId: banco.centro.id })))[0]).toBe(404);
      expect((await recusou(() => banco.porta.tirarFoto(quem.gerenteDoNorte, onde(quem.gerenteDoNorte), id, { lojaId: banco.norte.id })))[1]).toBe('FOTO_NAO_ENCONTRADA');
      expect((await aba(daOutra)).placas).toEqual([]);
      const suporte = { ...quem.presidente, categoria: 'suporte' as any };
      expect((await recusou(() => banco.porta.responder(suporte, null, { lojaId: banco.centro.id, ...TUDO, lotacao: 1, reformaEm: null, versao: 1 })))[1]).toBe('SO_LEITURA');
      // Outra pessoa mudou as respostas no meio: nada é gravado. As mesmas respostas, de novo, não são mudança.
      expect((await recusou(() => banco.contar(quem.presidente, banco.centro, { lotacao: 80, versao: 0 })))[1]).toBe('MUDOU_NO_MEIO');
      await banco.contar(quem.presidente, banco.centro, { versao: 0 });
      expect((await aba()).lojas[0]).toMatchObject({ lotacao: 120, versao: 1 });
    });

    it('duas pessoas respondendo ao mesmo tempo: uma grava, a outra é avisada; e sem a trilha nada fica', async () => {
      const r = await banco.juntasNoSalao(() => banco.contar(quem.gerente, banco.centro, { lotacao: 100 }), () => banco.contar(quem.presidente, banco.centro, { lotacao: 150 }));
      expect(codigos(r)).toEqual(['MUDOU_NO_MEIO', 'feito']);
      const semTrilha = banco.semATrilha();
      await expect(semTrilha.responder(quem.presidente, null, { lojaId: banco.norte.id, ...TUDO, lotacao: 10, reformaEm: null, versao: 0 })).rejects.toThrow('falha de propósito');
      await expect(semTrilha.porFoto(quem.gerente, onde(quem.gerente), 'codigo', { lojaId: banco.centro.id, id: randomUUID(), fotoRef: banco.fotoRef() })).rejects.toThrow('falha de propósito');
      expect(await q(`select (select count(*) from salao_config where tenant_id = $1)::int as lojas, (select count(*) from salao_placa_foto where tenant_id = $1)::int as fotos`, [T])).toEqual([{ lojas: 1, fotos: 0 }]);
      expect(await banco.desceu(banco.norte)).toBeNull();
    });

    it('a limpeza: a foto trocada há um ano e a tirada perdem o arquivo; a que vale nunca', async () => {
      await banco.contar(quem.gerente, banco.centro);
      const [velha, nova, outra] = [await banco.foto(quem.gerente, banco.centro, 'codigo'), await banco.foto(quem.gerente, banco.centro, 'codigo'), await banco.foto(quem.gerente, banco.centro, 'mulher')];
      const temArquivo = async (id: string) => (await q(`select foto_ref is not null as tem from salao_placa_foto where id = $1`, [id]))[0].tem;
      // Estas datas são contadas da hora do banco: é por ela que a limpeza decide.
      await q(`update salao_placa_foto set criado_em = now() - interval '13 months' where id = any($1::uuid[])`, [[velha, outra]]);
      expect(await banco.rotina.apagarFotos(T)).toBe(0); // a que entrou no lugar é de hoje
      await q(`update salao_placa_foto set criado_em = now() - interval '12 months 1 day' where id = $1`, [nova]);
      expect(await banco.rotina.apagarFotos(T)).toBe(1);
      expect(await Promise.all([velha, nova, outra].map(temArquivo))).toEqual([false, true, true]);
      // O armazenamento fora do ar: a foto tirada sai da tela na hora, e o arquivo, na volta seguinte.
      banco.midia.foraDoAr = true;
      await banco.porta.tirarFoto(quem.gerente, onde(quem.gerente), outra, { lojaId: banco.centro.id });
      expect(await temArquivo(outra)).toBe(true);
      expect((await gaveta('mulher')).fotos).toMatchObject([{ id: outra, ref: null, tirada: true }]);
      expect(await banco.rotina.apagarFotos(T)).toBe(0);
      banco.midia.foraDoAr = false;
      expect(await banco.rotina.apagarFotos(T)).toBe(1);
      expect(await temArquivo(outra)).toBe(false);
    });

    it('com a chave desligada, toda porta recusa antes de ler o pedido', async () => {
      await banco.contar(quem.gerente, banco.centro);
      delete process.env.REGRAS_DO_SALAO;
      try {
        const portas: Array<() => unknown> = [
          () => banco.porta.aba(quem.presidente, null, {}), () => banco.porta.responder(quem.presidente, null, { campo: 'de fora' }), () => banco.porta.placa(quem.presidente, null, 'codigo', {}),
          () => banco.porta.arte(quem.presidente, null, 'codigo', {}), () => banco.porta.porFoto(quem.presidente, null, 'codigo', {}), () => banco.porta.marcar(quem.presidente, null, {}),
          () => banco.porta.noite(quem.presidente, null, 'x', {}), () => banco.porta.anotarCurso(quem.presidente, null, 'x', {}), () => banco.porta.lerAjustes(quem.presidente, null, {}),
          () => banco.porta.mudarAjustes(quem.presidente, null, {}),
        ];
        for (const p of portas) expect((await recusou(async () => p())).slice(0, 2)).toEqual([409, 'SALAO_INDISPONIVEL']);
      } finally {
        process.env.REGRAS_DO_SALAO = '1';
      }
    });

    it('o campo que a tela não manda volta com o nome dele, e nada é gravado', async () => {
      const [status, , frase] = await recusou(() => banco.contar(quem.gerente, banco.centro, { nivel: 'presidente' }));
      expect([status, frase]).toEqual([400, expect.stringContaining('nivel')]);
      expect((await recusou(() => banco.contar(quem.gerente, banco.centro, { bebida: 'sim' })))[0]).toBe(400);
      expect((await recusou(() => banco.contar(quem.gerente, banco.centro, { lotacao: 0 })))[0]).toBe(400);
      expect((await recusou(() => banco.contar(quem.gerente, banco.centro, { reformaEm: '2027-02-30' })))[0]).toBe(400);
      expect(await q(`select count(*)::int as n from salao_config where tenant_id = $1`, [T])).toEqual([{ n: 0 }]);
      expect(AGORA.toISOString().slice(0, 10)).toBe(HOJE);
    });
  });
}
