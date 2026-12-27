import { ServiceUnavailableException } from '@nestjs/common';
import { jpegDe, paginasDoPdf } from '../../common/abrir-pdf.teste-spec';
import { abrirZip, folhasDaPlanilha } from '../../common/abrir-zip.teste-spec';
import { lerOfx } from '../banco-repasses/ofx';
import { URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { aoVivo, congelar, PacoteArquivosService, type Baixa, type Congelado } from './pacote-arquivos.service';
import { as, chaveDa, DEZEMBRO, HOJE, montarPacote, SEGREDOS, type CasaDoPacote, type Dezembro } from './pacote-banco.teste-spec';
import type { MesLido } from './pacote-fontes.service';
import { ehRefeito, gerarArquivo } from './pacote.arquivos';
import { comporMes } from './pacote.composicao';
import type { ArquivoDoPacote, Composta } from './pacote.fatos';
import { PARTE, PARTES } from './pacote.partes';

// Os arquivos do pacote contra o Postgres: todo arquivo que a tela promete existe e abre, e o que nunca pode sair não está em nenhum deles.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(180_000);

type Mes = { casa: CasaDoPacote; dez: Dezembro; lido: MesLido; partes: Composta[]; congelado: Congelado };
type Arquivo = ArquivoDoPacote & { composta: Composta };

comBanco('os arquivos do pacote do mês (Postgres)', () => {
  const p = montarPacote('pacote_arquivos');
  /** O lugar das fotos, de mentira: cada empresa só abre a dela. */
  const fotos = { foraDoAr: false };
  const midia = {
    lerDaEmpresa: async (tenantId: string, endereco: unknown) => {
      if (fotos.foraDoAr) throw new ServiceUnavailableException('Não deu para ler a imagem agora. Tente de novo.');
      return String(endereco).includes(tenantId) ? { buffer: jpegDe(900, 1600), mime: 'image/jpeg' } : null;
    },
  };
  let arquivos: PacoteArquivosService;
  let nosso: Mes;
  let daVizinha: Mes;

  const montar = async (casa: CasaDoPacote, dez: Dezembro): Promise<Mes> => {
    const recorte = (await p.fontes.recorte({ tenantId: casa.t, mes: DEZEMBRO, hoje: HOJE, loja: null }))!;
    const lido = await p.fontes.ler(recorte, PARTES, true);
    return { casa, dez, lido, partes: comporMes(PARTES, lido.fatos, { mes: DEZEMBRO, hoje: HOJE, lojas: recorte.lojas, valores: true }), congelado: congelar(lido) };
  };
  const bytesDe = async (b: Baixa): Promise<Buffer> => {
    if ('bytes' in b) return b.bytes;
    const pedacos: Buffer[] = [];
    for await (const x of b.pedacos) pedacos.push(x);
    return Buffer.concat(pedacos);
  };
  const doMes = (m: Mes): Arquivo[] => m.partes.flatMap((composta) => composta.arquivos.map((a) => ({ ...a, composta })));
  const gerar = async (m: Mes, a: Arquivo): Promise<Buffer> =>
    ehRefeito(a.tipo) ? bytesDe(await arquivos.refazer(m.lido.recorte, { tipo: a.tipo, alvo: a.alvo, nome: a.nome }, m.congelado)) : gerarArquivo(a, m.lido, a.composta);
  const tudo = async (m: Mes, L: Arquivo[] = doMes(m)): Promise<Buffer> =>
    bytesDe(await arquivos.tudo(m.lido.recorte, 'pacote-dezembro.zip', aoVivo(L, (a) => gerar(m, a as Arquivo)), m.congelado));

  /** O que se lê num arquivo, qualquer que seja o tipo dele. Abrir é parte do teste: o que não abre reprova aqui. */
  const oQueDiz = (nome: string, bytes: Buffer): string => {
    if (nome.endsWith('.xlsx')) return JSON.stringify(folhasDaPlanilha(bytes));
    if (nome.endsWith('.pdf')) {
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      return paginasDoPdf(bytes).join('\n');
    }
    if (nome.endsWith('.zip')) return JSON.stringify(abrirZip(bytes));
    if (nome.endsWith('.ofx')) return JSON.stringify(lerOfx(bytes)) + bytes.toString('latin1');
    throw new Error(`arquivo de um tipo que o teste não conhece: ${nome}`);
  };

  beforeAll(async () => {
    await p.subir();
    arquivos = new PacoteArquivosService(p.db, midia);
    const [casa, outra] = [await p.novaEmpresa(), await p.novaEmpresa()];
    const [dez, doLado] = [await p.semearDezembro(casa), await p.semearDezembro(outra, '11444777000161')];
    // A outra empresa assina tudo o que é dela: se algo dela sair num arquivo nosso, a varredura acha.
    for (const [tabela, coluna] of [['colaborador', 'nome'], ['produto', 'nome'], ['item_estoque', 'nome'], ['unidade', 'nome'], ['nota_fiscal', 'xml'], ['nota_compra', 'xml_completo'], ['banco_lancamento', 'descricao']])
      await p.q(`update ${tabela} set ${coluna} = ${coluna} || ' da vizinha' where tenant_id = $1`, [outra.t]);
    nosso = await montar(casa, dez);
    daVizinha = await montar(outra, doLado);
  });
  afterEach(() => {
    fotos.foraDoAr = false;
  });
  afterAll(() => p.descer());

  it('todo arquivo que a tela promete existe, abre e diz alguma coisa', async () => {
    const L = doMes(nosso);
    expect(L.map((a) => a.nome).sort()).toEqual([
      'a-receber-em-31-12.xlsx', 'bebida-de-revenda.xlsx', 'contagem-31-12.xlsx', 'cupons-do-atacarejo.pdf', 'extrato-centro.ofx', 'extrato-norte.ofx', 'horas-e-faltas.xlsx',
      'jornada-nova.xlsx', 'mudancas-da-equipe.xlsx', 'notas-de-compra.zip', 'notas-emitidas-centro.zip', 'ponto-centro.pdf', 'ponto-norte.pdf', 'relacao-das-notas.xlsx',
      'vendas-de-dezembro.xlsx',
    ]);
    for (const a of L) expect([a.nome, oQueDiz(a.nome, await gerar(nosso, a)).length > 20]).toEqual([a.nome, true]);
  });

  it('o zip das notas leva o arquivo oficial de cada uma, o evento e o número inutilizado', async () => {
    const a = doMes(nosso).find((x) => x.tipo === 'xml_emitidas')!;
    const dentro = abrirZip(await gerar(nosso, a));
    expect(Object.keys(dentro)).toEqual([
      ...[101, 103, 104, 105].map((n) => `${chaveDa(DEZEMBRO, n)}-procNFe.xml`), `${chaveDa(DEZEMBRO, 104)}-110111-1-procEventoNFe.xml`, 'inutilizacao-serie-1-de-106-a-107-procInutNFe.xml',
    ]);
    expect(dentro[`${chaveDa(DEZEMBRO, 101)}-procNFe.xml`]).toContain(chaveDa(DEZEMBRO, 101));
    expect(a.detalhe).toContain('6'); // o que a tela conta é o que vai
    const compras = abrirZip(await gerar(nosso, doMes(nosso).find((x) => x.tipo === 'xml_compra')!));
    expect(Object.keys(compras)).toEqual([`centro/${chaveDa(DEZEMBRO, 501, 55)}-procNFe.xml`]);
  });

  it('tudo num zip só: uma pasta por loja, os XML soltos e nenhum nome repetido', async () => {
    const dentro = abrirZip(await tudo(nosso)); // o leitor reprova nome repetido
    const nomes = Object.keys(dentro);
    expect(nomes.filter((n) => n.endsWith('.zip'))).toEqual([]);
    expect([...new Set(nomes.map((n) => n.split('/').slice(0, -1).join('/')))].sort()).toEqual(['', 'centro', 'centro/notas-de-compra', 'centro/notas-emitidas', 'norte']);
    expect(nomes.filter((n) => n.startsWith('centro/notas-emitidas/'))).toHaveLength(6);
    expect(nomes).toEqual(expect.arrayContaining(['vendas-de-dezembro.xlsx', 'cupons-do-atacarejo.pdf', 'centro/ponto-centro.pdf', 'norte/ponto-norte.pdf', 'norte/extrato-norte.ofx']));
    // Dois arquivos com o mesmo nome: o segundo ganha um número, e nenhum apaga o outro.
    const vendas = doMes(nosso).find((a) => a.tipo === 'vendas')!;
    expect(Object.keys(abrirZip(await tudo(nosso, [vendas, vendas, vendas])))).toEqual(['vendas-de-dezembro.xlsx', 'vendas-de-dezembro-2.xlsx', 'vendas-de-dezembro-3.xlsx']);
  });

  it('o que chega depois não entra no zip de um mês já mandado', async () => {
    const a = doMes(nosso).find((x) => x.tipo === 'xml_emitidas')!;
    const antes = await gerar(nosso, a);
    const tarde = await nosso.casa.nota(null, 109, 30, as('2026-12-30')); // o servidor da loja sincronizou depois do envio
    expect((await gerar(nosso, a)).equals(antes)).toBe(true);
    await p.q('delete from nota_fiscal where id = $1', [tarde]);
  });

  it('o PDF dos cupons leva a foto; com o lugar das fotos fora do ar, a recusa vem antes do primeiro byte', async () => {
    const a = doMes(nosso).find((x) => x.tipo === 'cupons')!;
    const paginas = paginasDoPdf(await gerar(nosso, a));
    expect(paginas).toHaveLength(2);
    expect(paginas[0]).toContain('Cupom 1. Atacarejo Sol, CNPJ 11.222.333/0001-81');
    expect(paginas[0]).not.toContain('Sem a foto');
    fotos.foraDoAr = true;
    await expect(gerar(nosso, a)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(arquivos.tudo(nosso.lido.recorte, 'x.zip', aoVivo(doMes(nosso), (x) => gerar(nosso, x as Arquivo)), nosso.congelado)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('a falha no meio derruba o arquivo e não diz o valor de consulta nenhuma', async () => {
    const quebra = Object.assign(new Error("select ... where cpf = '52998224725'"), { code: '57014' });
    const baixa = await arquivos.tudo(nosso.lido.recorte, 'x.zip', aoVivo([doMes(nosso).find((a) => a.tipo === 'vendas')!], () => Promise.reject(quebra)), nosso.congelado);
    const falha = await bytesDe(baixa).then(() => null, (e: Error) => e.message);
    expect(falha).toMatch(/parou no meio: .*57014/);
    expect(falha).not.toContain('52998224725');
  });

  describe('o que nunca pode sair', () => {
    const lerTudo = async (m: Mes): Promise<[lado: string, nome: string, texto: string][]> => {
      const L: [string, string, string][] = [];
      for (const a of doMes(m)) L.push([PARTE[a.composta.id].lado, a.nome, oQueDiz(a.nome, await gerar(m, a))]);
      L.push(['tudo', 'tudo.zip', JSON.stringify(Object.entries(abrirZip(await tudo(m))).map(([nome, dentro]) => [nome, nome.endsWith('.xml') ? dentro : '']))]);
      return L;
    };

    it('nenhum arquivo leva o motivo de ninguém, nem fala de atestado', async () => {
      const L = await lerTudo(nosso);
      expect(L).toHaveLength(16);
      for (const [, nome, texto] of L) {
        for (const segredo of Object.values(SEGREDOS)) expect([nome, texto.includes(segredo)]).toEqual([nome, false]);
        expect([nome, /atestado|hérnia|brigou|cabelo/i.test(texto)]).toEqual([nome, false]);
      }
    });

    it('nenhum arquivo leva nada de outra empresa, e a lista de uma não abre o arquivo da outra', async () => {
      for (const [, nome, texto] of await lerTudo(nosso)) expect([nome, /vizinha/i.test(texto)]).toEqual([nome, false]);
      // A varredura acha: nos arquivos da outra empresa, o nome dela está em quase todos.
      expect((await lerTudo(daVizinha)).filter(([, , texto]) => /vizinha/i.test(texto)).length).toBeGreaterThan(10);
      const trocado = { ...nosso, congelado: daVizinha.congelado };
      expect(abrirZip(await gerar(trocado, doMes(nosso).find((x) => x.tipo === 'xml_emitidas')!))).toEqual({});
      expect(abrirZip(await gerar(trocado, doMes(nosso).find((x) => x.tipo === 'xml_compra')!))).toEqual({});
    });

    it('quem cuida só do fiscal não recebe nome, CPF nem salário de ninguém', async () => {
      const L = await lerTudo(nosso);
      const daEquipe = ['Helena', 'Igor', 'Paula', 'Ana Souza', 'Fábio', 'Carla', 'Bruno', '529.982.247-25', '52998224725', '111.444.777-35', '11144477735', '2100.00'];
      const doFiscal = L.filter(([lado]) => lado === 'fiscal');
      expect(doFiscal).toHaveLength(10);
      for (const [, nome, texto] of doFiscal) for (const dado of daEquipe) expect([nome, dado, texto.includes(dado)]).toEqual([nome, dado, false]);
      // E os da folha levam: o teste sabe procurar.
      const daFolha = L.filter(([lado]) => lado === 'folha').map(([, , texto]) => texto).join('\n');
      for (const dado of ['Helena', 'Igor', '529.982.247-25', '2100.00']) expect(daFolha).toContain(dado);
    });
  });
});
