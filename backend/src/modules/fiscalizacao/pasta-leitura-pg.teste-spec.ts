import { Logger } from '@nestjs/common';
import { paginasDoPdf } from '../../common/abrir-pdf.teste-spec';
import { abrirZip } from '../../common/abrir-zip.teste-spec';
import { CozinhaLeituraService } from '../cozinha/cozinha-leitura.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { HOJE, LojaDoFiscal, abrirALoja, em, pararORelogio, soltarORelogio } from './a-loja-do-fiscal.teste-spec';
import { DA_NORTE, DO_CENTRO, OsRegistros, osDias, semearOsRegistros } from './os-registros.teste-spec';
import { OsSeis, Papel, semearOsSeis } from './os-seis-papeis.teste-spec';
import { DOS } from './pasta-do-desenho.teste-spec';
import { contaDaBebida } from './pasta.estoque';
import { type Fatos, type Lido, veio } from './pasta.fatos';
import type { EscolhasDaPasta, PastaMontada } from './pasta.material.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CADA PAPEL DA PASTA, LIDO DA PEÇA QUE O GUARDA (QF3), com o banco: os números do desenho saem dos registros semeados, e são os mesmos da tela de origem (V74). O que
// falta aparece do lado de quem responde e nunca nos arquivos que vão. Nada de outra loja, de outra empresa, de cliente ou de valor.

const SEM_MEXER: EscolhasDaPasta = { dias: null, postos: [], tirados: [], pediuTirar: [], liberado: null };

export function provaDaLeitura(url: () => string): void {
  describe('a leitura dos papéis da pasta', () => {
    let l: LojaDoFiscal;
    let r: OsRegistros;
    let ids: OsSeis['ids'];
    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
      ({ ids } = await semearOsSeis(l));
      r = await semearOsRegistros(l);
    }, 90_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });

    const comPecas = async <R>(fn: () => Promise<R>): Promise<R> => {
      const antes = [process.env.SEGURANCA_DOS_ALIMENTOS, process.env.SAUDE_E_SEGURANCA];
      Object.assign(process.env, { SEGURANCA_DOS_ALIMENTOS: '1', SAUDE_E_SEGURANCA: '1' });
      try {
        return await fn();
      } finally {
        for (const [i, k] of ['SEGURANCA_DOS_ALIMENTOS', 'SAUDE_E_SEGURANCA'].entries())
          if (antes[i] === undefined) delete process.env[k];
          else process.env[k] = antes[i];
      }
    };
    const montar = async (id: string, e: Partial<EscolhasDaPasta> = {}, u = l.sergio): Promise<PastaMontada> => {
      const v = await l.vez.umCaso(l.db, u, null, id, HOJE);
      return comPecas(() => l.material.montar(u, null, v, { ...SEM_MEXER, ...e }, HOJE));
    };
    const doPapel = (p: Papel, e: Partial<EscolhasDaPasta> = {}) => montar(ids[p], e);
    const fato = <K extends keyof Fatos>(p: PastaMontada, k: K): any => {
      const x = p.m.fatos[k] as Lido<unknown> | undefined;
      if (!veio(x)) throw new Error(`"${k}" não veio: ${JSON.stringify(x)}`);
      return x.v;
    };
    const linhasDe = (p: PastaMontada, bloco: 'vai' | 'so') => p.blocos[bloco].map((i) => [i.nome, i.sub]);
    const arquivo = async (p: PastaMontada, chave: string) => (await comPecas(() => p.arquivos((k) => k === chave || k.startsWith(`${chave}:`)))).filter((a) => a.chave === chave || a.chave.startsWith(`${chave}:`));
    /** Enquanto o pedido corre, a consulta que lê desta tabela cai. */
    const semLer = async <R>(tabela: string, fn: () => Promise<R>): Promise<R> => {
      const query = l.pool.query.bind(l.pool) as any;
      const cai = jest.spyOn(l.pool, 'query').mockImplementation(((q: any, ...resto: any[]) =>
        String(q?.text ?? q).includes(tabela) ? Promise.reject(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })) : query(q, ...resto)) as any);
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      try {
        const r = await fn();
        expect(log.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringMatching(/^a pasta não leu "temperaturas" \(empresa [0-9a-f-]+\): [^\n]+$/)]);
        return r;
      } finally {
        cai.mockRestore();
        log.mockRestore();
      }
    };
    const textoDo = (b: Buffer): string => paginasDoPdf(b).join(' ').replace(/\s+/g, ' ');

    it('Vigilância: as medidas, os brancos e as duas vezes fora são os da planilha da cozinha', async () => {
      const p = await doPapel('vigi');
      const t = fato(p, 'temperaturas');
      expect([t.de, t.ate, t.equipamentos, t.pedidas, t.feitas]).toEqual(['2027-03-01', '2027-04-06', ['Câmara fria'], 111, 108]);
      expect(t.brancos.map((b: any) => [b.dia, b.hora])).toEqual(DOS.temp.brancos.map((d) => [d, '23:00']));
      expect(t.foras.map((f: any) => [f.dia, f.hora, f.valor, f.depois.hora, f.depois.valor, f.nota])).toEqual(DOS.temp.fora);
      expect(t.mediram).toEqual(['Diego Paz', 'Luana Reis', 'Sofia Lopes']);
      // A mesma conta que a tela da cozinha faz para março, com os dois aparelhos; aqui, só o que o papel cita.
      const daTela: any = await new CozinhaLeituraService(l.db).planilha(l.sergio, null, { lojaId: l.NORTE, mes: '2027-03' } as any, HOJE.getTime());
      expect([daTela.feitas, daTela.pedidas]).toEqual([183, 186]);
      expect(daTela.brancos.map((b: any) => b.nome)).toEqual(['Câmara fria', 'Câmara fria', 'Câmara fria']);
    });

    it('a planilha que vai tem os espaços em branco, e o que falta não está escrito em arquivo nenhum da parte do fiscal', async () => {
      const p = await doPapel('vigi');
      const [f] = await arquivo(p, 'temperaturas');
      const texto = textoDo(f.bytes);
      expect(texto).toContain('Câmara fria');
      expect(texto).not.toContain('Freezer da cozinha');
      expect(texto).toMatch(/Era para medir 93 Foi medido 90 Em branco 3 .*Era para medir 18 Foi medido 18/);
      const todos = await comPecas(() => p.arquivos());
      const daqui = todos.filter((a) => a.mime === 'application/pdf').map((a) => textoDo(a.bytes)).join(' ');
      for (const falta of ['Assinar o procedimento da temperatura', 'Manutenção e termômetros', 'Já teve visita', 'Auto parecido']) {
        expect(daqui).not.toContain(falta);
      }
      expect(p.blocos.so.map((i) => i.nome)).toEqual(expect.arrayContaining(['3 medidas em branco', 'Assinar o procedimento da temperatura']));
    });

    it('Vigilância: os procedimentos, o curso, as etiquetas, a nota da carne e o que foi arrumado', async () => {
      const p = await doPapel('vigi', { postos: ['procedimentos'] });
      expect(fato(p, 'procedimentos')).toMatchObject({ total: 9, faltam: expect.arrayContaining(['Manutenção e termômetros']), manual: false });
      expect(fato(p, 'procedimentos').prontos).toHaveLength(8);
      expect(fato(p, 'curso')).toEqual({ total: DA_NORTE.length, emDia: 7, faltam: [] });
      expect(fato(p, 'etiquetas').itens).toEqual([{ nome: 'Picanha', dia: '2027-04-06', hora: '14:55' }, { nome: 'Alcatra', dia: '2027-04-06', hora: '14:56' }]);
      const { notas } = fato(p, 'notas');
      expect(notas.map((n: any) => [n.numero, n.dia, n.itens.map((i: any) => [i.nome, i.quantidade, i.unidade])])).toEqual([['8812', '2027-04-05', [['Alcatra', 5, 'kg'], ['Picanha', 7, 'kg']]]]);
      expect(fato(p, 'arrumado').itens.map((i: any) => [i.texto, i.dia, i.comFoto])).toEqual([['Etiquetar as 2 carnes', '2027-04-06', true], ['Trocar a borracha da porta da câmara', '2027-04-07', true]]);
      const procedimentos = textoDo((await arquivo(p, 'procedimentos'))[0].bytes);
      expect(procedimentos).toContain('O texto de higiene, como a loja assinou.');
      expect(procedimentos).not.toContain('Manutenção e termômetros');
      expect((await arquivo(p, 'arrumado')).map((a) => a.nome)).toEqual([
        'O que a loja arrumou.pdf', '1. Etiquetar as 2 carnes, depois 1, 2027-04-06 14h57.png', '2. Trocar a borracha da porta da câmara, depois 1, 2027-04-07 11h30.png',
      ]);
      expect(textoDo((await arquivo(p, 'notas'))[0].bytes)).toContain('Frigorífico Boa Carne');
    });

    it('Procon: a conta de cada bebida é a do desenho, com a compra sem nota do lado de quem responde', async () => {
      const p = await doPapel('procon');
      const v = fato(p, 'vendas');
      expect([v.de, v.ate, v.semOProduto]).toEqual(['2027-01-01', '2027-03-31', 0]);
      const contas = v.bebidas.map((b: any) => contaDaBebida(b));
      expect(contas.map((c: any) => [c.nome, c.emDoses, c.tinha, c.vendeu, c.contou])).toEqual([...DOS.beb].sort((a, b) => a.n.localeCompare(b.n)).map((b) => [b.n, true, b.ini, b.v.reduce((s, x) => s + x, 0), b.cont]));
      expect(contas.find((c: any) => c.nome === 'Gin')).toMatchObject({ comNota: 210, semNota: 30, deveria: 1, sobra: 29 });
      for (const b of v.bebidas) {
        const i = DOS.beb.findIndex((x) => x.n === b.nome);
        expect(b.meses.map((m: any) => Math.round(m.vendeu / b.dose))).toEqual(DOS.beb[i].v);
      }
      expect(linhasDe(p, 'vai')).toEqual(expect.arrayContaining([['Destilados vendidos', expect.stringContaining('1.266 doses')], ['Notas de compra', '4 notas, 68 garrafas'], ['Fornecedores', 'Bebidas do Porto e Distribuidora Boa Mesa, com CNPJ']]));
      expect(linhasDe(p, 'so')).toEqual(expect.arrayContaining([['A nota de 2 garrafas de gin', expect.stringContaining('por Marina Alves')], ['A conta do estoque', expect.any(String)]]));
    });

    it('a venda da pasta é a de Relatórios: a cancelada, a que o aplicativo cancelou e a da outra loja ficam fora', async () => {
      const relatorio: any = await new RelatoriosService(l.db, {} as any).produtos(l.T, '2027-01-01', '2027-03-31', false, l.CENTRO);
      const v = fato(await doPapel('procon'), 'vendas');
      const daPasta = new Map<string, number>();
      for (const d of v.porDia) daPasta.set(d.produto, (daPasta.get(d.produto) ?? 0) + d.quantidade);
      const daTela = relatorio.itens.filter((i: any) => i.descricao.startsWith('Dose de')).map((i: any) => [i.descricao, i.qtd]);
      expect([...daPasta].sort()).toEqual(daTela.sort());
    });

    it('a planilha dos vendidos não tem cliente nem valor, e a conta e a compra sem nota não vão ao fiscal', async () => {
      const p = await doPapel('procon');
      const [f] = await arquivo(p, 'vendas');
      expect(f.nome).toBe('Destilados vendidos.xlsx');
      const tudo = Object.values(abrirZip(f.bytes)).join(' ');
      expect(tudo).toContain('Dose de gin');
      expect(tudo).not.toMatch(/Cliente Secreto|5511970000001|R\$|15[.,]00|sem nota|contou/i);
      const notas = textoDo((await arquivo(p, 'notas'))[0].bytes);
      for (const n of ['4512', '4703', '1288', '4901']) expect(notas).toContain(`Nota ${n}`);
      expect(notas).not.toMatch(/sem nota/i);
    });

    it('Trabalho: o ponto é o espelho, e a saída que falta aparece; a escala, o equipamento e só a data do exame', async () => {
      const p = await doPapel('trab');
      expect(fato(p, 'ponto')).toEqual({ de: '2027-03-01', ate: '2027-03-31', pessoas: DO_CENTRO.length, incompletos: [{ id: r.pessoas['Nilo Costa'], nome: 'Nilo Costa', dias: ['2027-03-17'] }] });
      expect(fato(p, 'escala')).toEqual({ de: '2027-03-01', ate: '2027-03-31', pessoas: 8, turnos: 160 });
      expect(fato(p, 'equipamento')).toEqual({ pessoas: 8, confirmaram: 8 });
      const exames = fato(p, 'exames');
      expect(exames.pessoas).toBe(8);
      expect(p.blocos.so.map((i) => i.chave)).toContain(`ponto:${r.pessoas['Nilo Costa']}`);
      const espelho = await l.ponto.espelho(l.T, r.pessoas['Nilo Costa'], '2027-03-01', '2027-03-31', l.CENTRO);
      const doPdf = textoDo((await arquivo(p, 'ponto'))[0].bytes);
      expect(espelho.dias.filter((d: any) => d.marcacoes?.length)).toHaveLength(20);
      for (const nome of DO_CENTRO) expect(doPdf).toContain(nome);
      const escala = Object.values(abrirZip((await arquivo(p, 'escala'))[0].bytes)).join(' ');
      expect(escala.match(/Nilo Costa/g)?.length ?? 0).toBeGreaterThan(0);
      const datas = textoDo((await arquivo(p, 'exames'))[0].bytes);
      expect(datas).toContain('05/10/2026');
      expect(datas).not.toMatch(/apto|pode trabalhar|rotina/i);
    });

    it('Bombeiros: a recarga dos extintores, sem o valor', async () => {
      const p = await doPapel('bomb');
      expect(fato(p, 'consertos').itens.map((i: any) => [i.nome, i.dia, i.quem])).toEqual([['Extintores: recarga dos três', '2027-02-15', 'Fogo Zero']]);
      const texto = textoDo((await arquivo(p, 'consertos'))[0].bytes);
      expect(texto).toContain('Selos trocados');
      expect(texto).not.toMatch(/387|38\.?777|R\$/);
    });

    it('as licenças: a que vale vai, a vencida também, dita do lado de cá, e a que não existe falta', async () => {
      const p = await montar(ids.vigi, { postos: ['licencas'] });
      const f = fato(p, 'licencas');
      expect(f.itens.map((i: any) => [i.nome, i.venceEm, i.temArquivo])).toEqual([['Licença sanitária', '2027-09-30', true], ['Dedetização', '2027-03-20', true]]);
      expect(f.faltam.map((x: any) => x.tipo)).toEqual(['caixa_dagua']);
      expect(p.blocos.so.map((i) => i.sub)).toEqual(expect.arrayContaining(['Venceu em 20/03', 'Não está em Vencimentos']));
      expect((await arquivo(p, 'licencas')).map((a) => a.nome)).toEqual(['Licença sanitária.pdf', 'Dedetização.pdf']);
    });

    it('a peça desligada diz que ainda não está ligada, e a que falha diz que não leu: nenhuma some', async () => {
      const v = await l.vez.umCaso(l.db, l.sergio, null, ids.vigi, HOJE);
      const p = await l.material.montar(l.sergio, null, v, SEM_MEXER, HOJE);
      expect(p.m.fatos.curso).toEqual({ nao: 'desligado' });
      expect(p.blocos.so.map((i) => [i.nome, i.sub])).toContainEqual(['Curso de quem mexe com comida', 'Esta parte ainda não está ligada no Regem']);
      const quebrada = await semLer('cozinha_medida', () => montar(ids.vigi));
      expect(quebrada.m.fatos.temperaturas).toEqual({ nao: 'nao_li' });
      expect(quebrada.blocos.so.map((i) => [i.nome, i.sub])).toContainEqual(['Temperaturas', 'Não consegui ler agora. Atualize a tela']);
      expect(quebrada.retrato.temperaturas).toBeUndefined();
    });

    it('o dado de cliente: sem liberar, nem é lido; liberado, só os campos marcados e só aqueles dias', async () => {
      const sem = await doPapel('procon', { postos: ['clientes'] as any });
      expect(sem.m.fatos.clientes).toEqual({ nao: 'nada' });
      const liberado = { campos: ['nome'], de: '2027-01-13', ate: '2027-01-13', pedidos: [] };
      const p = await doPapel('procon', { liberado });
      expect(fato(p, 'clientes')).toEqual({ pedidos: 1, campos: ['nome'] });
      const texto = textoDo((await arquivo(p, 'clientes'))[0].bytes);
      expect(texto).toContain('Cliente Secreto');
      expect(texto).not.toContain('97000');
      expect(JSON.stringify([p.retrato, p.m.fatos])).not.toContain('Cliente Secreto');
      expect(fato(await doPapel('procon', { liberado: { ...liberado, campos: ['nome', 'telefone'], ate: '2027-03-31', pedidos: ['#102'] } }), 'clientes')).toEqual({ pedidos: 1, campos: ['nome', 'telefone'] });
    });

    it('o retrato só muda quando o registro muda: a medida corrigida, a compra que ganhou a nota', async () => {
      const [a, b] = [await doPapel('vigi'), await doPapel('vigi')];
      expect(a.retrato).toEqual(b.retrato);
      expect(Object.keys(a.retrato).sort()).toEqual(a.blocos.vai.filter((i) => i.estado === 'vai').map((i) => i.chave).sort());
      const [m] = await l.q(`select id, valor from cozinha_medida where aparelho_id = $1 and medido_em = $2`, [r.camara, em('2027-03-10', '14:00')]);
      await l.q(`update cozinha_medida set valor = 3.1 where id = $1`, [m.id]);
      const depois = await doPapel('vigi');
      expect(Object.keys(depois.retrato).filter((k) => depois.retrato[k] !== a.retrato[k])).toEqual(['temperaturas']);
      await l.q(`update cozinha_medida set valor = $2 where id = $1`, [m.id, m.valor]);
      expect((await doPapel('vigi')).retrato).toEqual(a.retrato);
    });

    it('os arquivos: um para cada linha do que vai, e só delas; o que a pessoa tirou não gera arquivo', async () => {
      const p = await doPapel('vigi', { tirados: ['curso'] });
      const chaves = new Set((await comPecas(() => p.arquivos())).map((a) => a.chave.split(':')[0]));
      expect([...chaves].sort()).toEqual([...new Set(p.blocos.vai.map((i) => i.chave.split(':')[0]))].sort());
      expect(chaves.has('curso')).toBe(false);
      expect(p.blocos.so.map((i) => i.chave)).toContain('tirado:curso');
    });

    it('a foto da mídia que não abre recusa o conjunto, com o nome do papel', async () => {
      await l.q(`update recebimento set nota_foto_ref = 'privado/nota.jpg' where tenant_id = $1 and nota_ref = '8812'`, [l.T]);
      l.midia.abre = false;
      await expect(arquivo(await doPapel('vigi'), 'notas')).rejects.toMatchObject({ oQue: expect.stringContaining('8812') });
      l.midia.abre = true;
      expect((await arquivo(await doPapel('vigi'), 'notas')).map((a) => a.nome)).toEqual(['Notas de compra.pdf', 'Nota 8812, 2027-04-05.png']);
      await l.q(`update recebimento set nota_foto_ref = null where tenant_id = $1 and nota_ref = '8812'`, [l.T]);
    });

    it('o CNPJ e a chave da nota com letras saem formatados nas duas folhas, e a nota ganha o número da chave', async () => {
      const daNota = `where tenant_id = $1 and id = (select fornecedor_id from recebimento where tenant_id = $1 and nota_ref = $2)`;
      const [{ id, cnpj }] = await l.q(`select id, cnpj from fornecedor ${daNota}`, [l.T, '4512']);
      const chave = `35270112ABC34501DE35550010000088211123456780`;
      await l.q(`update fornecedor set cnpj = '12ABC34501DE35' where id = $1`, [id]);
      await l.q(`update recebimento set nota_ref = $3 where tenant_id = $1 and nota_ref = $2`, [l.T, '4512', chave]);
      const p = await doPapel('procon');
      const [notas, fornecedores] = [textoDo((await arquivo(p, 'notas'))[0].bytes), textoDo((await arquivo(p, 'fornecedores'))[0].bytes)];
      expect(fato(p, 'notas').notas.map((n: any) => n.numero)).toContain('8821');
      expect(notas).toContain('Nota 8821');
      expect(notas).not.toContain(`Nota ${chave}`);
      for (const folha of [notas, fornecedores]) expect(folha).toContain('12.ABC.345/01DE-35');
      await l.q(`update recebimento set nota_ref = $3 where tenant_id = $1 and nota_ref = $2`, [l.T, chave, '4512']);
      await l.q(`update fornecedor set cnpj = $2 where id = $1`, [id, cnpj]);
    });

    it('mês sem medida, quem saiu no meio do mês, produto que mudou de nome e a venda antiga sem o produto', async () => {
      const semMedida = await doPapel('vigi', { dias: { de: '2027-01-01', ate: '2027-01-31' } });
      expect(semMedida.m.fatos.temperaturas).toEqual({ nao: 'nada' });
      expect(linhasDe(semMedida, 'so')).toContainEqual(['Temperaturas', 'Não achei registro de janeiro']);
      await l.q(`update colaborador set status = 'desligado', desligamento_data = '2027-03-20', deleted_at = $2 where id = $1`, [r.pessoas['Edu Braga'], em('2027-03-20', '23:30')]);
      expect(fato(await doPapel('trab'), 'ponto').pessoas).toBe(8);
      await l.q(`update produto set nome = 'Shot de gin' where id = $1`, [r.produtos[2]]);
      const antiga = await r.vender(l.CENTRO, '2027-03-28', [[2, 6]]);
      await l.q(`update comanda_item set consumo_registrado = null where comanda_id = $1`, [antiga]);
      await r.por('movimento_estoque', { unidade_id: l.CENTRO, item_id: r.bebidas[2], tipo: 'saida', quantidade: 0.4, motivo: 'venda', data: '2027-03-28', ref_tipo: 'venda', ref_id: antiga, created_at: em('2027-03-28', '21:00') });
      const v = fato(await doPapel('procon'), 'vendas');
      expect(v.semOProduto).toBe(1);
      expect(new Set(v.porDia.map((d: any) => d.produto))).toEqual(new Set(['Dose de cachaça', 'Dose de vodca', 'Shot de gin', 'Venda antiga, sem o produto anotado']));
      expect(contaDaBebida(v.bebidas.find((b: any) => b.nome === 'Gin')).vendeu).toBe(260);
    });

    it('a loja sem as outras peças e sem registro: tudo o que o papel pede aparece como falta, e nada vai no lugar', async () => {
      const { id } = await l.guardar({ loja: l.NORTE, quemManda: l.paulo, quando: em('2027-04-08', '09:00'), chegou: '2027-04-08', orgao: 'procon', tipo: 'informacao', responde: 'advogado', assunto: 'Destilados vendidos em dezembro de 2026' });
      const p = await montar(id);
      expect(p.blocos.vai.map((i) => i.chave)).toEqual(['papel']);
      expect(p.blocos.so.map((i) => i.chave)).toEqual(expect.arrayContaining(['vendas', 'notas', 'fornecedores']));
      expect(osDias(p.m.periodo.de, p.m.periodo.ate)).toHaveLength(31);
      const [f] = await arquivo(p, 'papel');
      expect(f.nome).toBe('O papel do fiscal.pdf');
    });

    it('outra empresa e outra loja não abrem o caso, e a pasta de uma não lê a outra', async () => {
      await expect(l.vez.umCaso(l.db, l.vizinha, null, ids.procon, HOJE)).rejects.toMatchObject({ status: 404 });
      const naNorte = fato(await doPapel('procon'), 'notas').notas.map((n: any) => n.numero);
      expect(naNorte).not.toContain('8812');
    });
  });
}
