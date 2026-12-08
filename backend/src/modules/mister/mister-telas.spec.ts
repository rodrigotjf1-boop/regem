import { MENSAGEM_DA_RECUSA_NO_MAXIMO, TEXTOS_DAS_TELAS, mensagemDaRecusaDaApi, pedidoDaLeitura, procurarTelas, recusaDaTela, resultadoDaLeitura } from './mister-telas.service';
import { MOTIVO_NAO_TEM } from './mister-motivo';
import { funcaoDoMapa } from './mapa/busca-no-mapa';
import { FERRAMENTAS, ferramentasDaConversa, podeRodarJunto } from './mister-agente.regras';
import { tarefaAberta } from './mapa/tarefas-abertas';
import { ConflictException } from '@nestjs/common';
import { lojaFisicaDaEntrada } from '../../common/loja-lancamento';
import { conferirInsumosVivos } from '../../common/insumo-vivo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Ler qualquer tela (versão 10, C3): a conferência do pedido, sem rede. A leitura de verdade (bilhete, guarda, banco) está
// em `auth/bilhete-do-mister-pg.spec.ts`.

describe('C3 · o pedido de leitura', () => {
  it('só as leituras do Mister: fora do mapa, pessoal, escrita e interna recusam', () => {
    expect(pedidoDaLeitura({ rota: 'GET /api/v1/nao-existe' })).toEqual({ erro: TEXTOS_DAS_TELAS.rotaFora });
    expect(pedidoDaLeitura({ rota: 'GET /api/v1/delivery/pedidos' })).toEqual({ erro: TEXTOS_DAS_TELAS.pessoal });
    expect(pedidoDaLeitura({ rota: 'GET /api/v1/atendimento/fila' })).toEqual({ erro: TEXTOS_DAS_TELAS.pessoal });
    expect(pedidoDaLeitura({ rota: 'POST /api/v1/unidades' })).toEqual({ erro: TEXTOS_DAS_TELAS.naoELeitura });
    expect(pedidoDaLeitura({ rota: 'GET /api/v1/catalogo/publicado' })).toEqual({ erro: TEXTOS_DAS_TELAS.rotaFora });
    expect(pedidoDaLeitura({})).toEqual({ erro: TEXTOS_DAS_TELAS.rotaFora });
  });

  it('o parâmetro do caminho: obrigatório, simples e codificado ("..", barra e espaço recusam)', () => {
    expect(pedidoDaLeitura({ rota: 'GET /api/v1/fichas/{id}' })).toEqual({ erro: expect.stringContaining('"id"') });
    for (const ruim of ['..', '.', 'a/b', 'a b', '%2e%2e', '', 'x'.repeat(81)]) expect(pedidoDaLeitura({ rota: 'GET /api/v1/fichas/{id}', parametros: { id: ruim } })).toHaveProperty('erro');
    expect(pedidoDaLeitura({ rota: 'GET /api/v1/fichas/{id}', parametros: { id: '7d1e-aa_01.x' } })).toMatchObject({ caminho: '/api/v1/fichas/7d1e-aa_01.x' });
  });

  it('a consulta: só os nomes que a tela aceita, em ordem de nome; valor simples', () => {
    expect(pedidoDaLeitura({ rota: 'GET /api/v1/desperdicios', consulta: { tudo: '1' } })).toEqual({ erro: expect.stringContaining('não aceita "tudo"') });
    expect(pedidoDaLeitura({ rota: 'GET /api/v1/desperdicios', consulta: { inicio: { $ne: 1 } } })).toEqual({ erro: expect.stringContaining('simples') });
    expect(pedidoDaLeitura({ rota: 'GET /api/v1/desperdicios', consulta: { fim: '2026-11-26', inicio: '2026-11-01', vazio: '' } })).toMatchObject({
      caminho: '/api/v1/desperdicios?fim=2026-11-26&inicio=2026-11-01',
    });
    expect(pedidoDaLeitura({ rota: 'GET /api/v1/cardapio/cupons' })).toMatchObject({ caminho: '/api/v1/cardapio/cupons', pares: [] });
  });

  it('a busca: sem palavras pede o assunto; achou, manda ler; só pessoal, diz que não sai', () => {
    expect(procurarTelas({})).toEqual({ ok: false, dados: { erro: TEXTOS_DAS_TELAS.semBusca } });
    const achou = procurarTelas({ busca: 'cupons do cardápio' });
    expect(achou.ok).toBe(true);
    expect((achou.dados.achadas as any[])[0].rota).toBe('GET /api/v1/cardapio/cupons');
    // C6: sem tela que sirva, o motivo é "o Regem ainda não tem", com os caminhos.
    expect(procurarTelas({ busca: 'xyzw qwerty' }).dados).toEqual({ achadas: [], siga: TEXTOS_DAS_TELAS.nadaAchado, motivo: 'nao_tem', caminhos: MOTIVO_NAO_TEM.caminhos });
  });

  it('C6: as recusas das telas voltam com o motivo e os caminhos (perfil, dado de pessoa, só na tela, PIN)', () => {
    expect(recusaDaTela(TEXTOS_DAS_TELAS.semPermissao).dados).toMatchObject({ motivo: 'perfil', quemPode: expect.stringContaining('presidente'), caminhos: expect.arrayContaining([expect.stringContaining('Configurações › Acessos & perfis')]) });
    expect(recusaDaTela(TEXTOS_DAS_TELAS.pessoal).dados).toMatchObject({ motivo: 'seguranca' });
    expect(recusaDaTela(TEXTOS_DAS_TELAS.naoELeitura).dados).toMatchObject({ motivo: 'so_na_tela' });
    expect(recusaDaTela(TEXTOS_DAS_TELAS.esperaOPin).dados).toMatchObject({ motivo: 'seguranca' });
    // O que não tem motivo volta só com a frase, como antes.
    expect(recusaDaTela(TEXTOS_DAS_TELAS.semServidor)).toEqual({ ok: false, dados: { erro: TEXTOS_DAS_TELAS.semServidor } });
  });

  it('o resultado vai filtrado, com a frase da tela; sem valores, avisa', () => {
    const f = funcaoDoMapa('GET /api/v1/fornecedores/pendencias')!;
    const r = resultadoDaLeitura(f, 'Loja Centro', [], [{ fornecedor: 'Hortifruti', telefone: '21987654321', valor: 120 }], false);
    expect(r).toEqual({
      ok: true,
      dados: { tela: f.frase, loja: 'Loja Centro', resposta: [{ fornecedor: 'Hortifruti' }], valores: 'Os valores em reais ficam de fora para esta pessoa.' },
    });
  });

  it('as ferramentas: nascem desligadas na conversa (MISTER_LER_TELAS=1 liga); procurar roda junto, ler é consulta', () => {
    const antes = process.env.MISTER_LER_TELAS;
    try {
      delete process.env.MISTER_LER_TELAS;
      expect(ferramentasDaConversa().map((t) => t.name)).not.toEqual(expect.arrayContaining(['procurar_no_regem']));
      expect(ferramentasDaConversa().map((t) => t.name)).not.toContain('ler_no_regem');
      process.env.MISTER_LER_TELAS = '1';
      expect(ferramentasDaConversa().map((t) => t.name)).toEqual(expect.arrayContaining(['procurar_no_regem', 'ler_no_regem']));
    } finally {
      if (antes === undefined) delete process.env.MISTER_LER_TELAS;
      else process.env.MISTER_LER_TELAS = antes;
    }
    expect(FERRAMENTAS.map((t) => t.name)).toEqual(expect.arrayContaining(['procurar_no_regem', 'ler_no_regem']));
    expect(podeRodarJunto('procurar_no_regem')).toBe(true);
    expect(podeRodarJunto('ler_no_regem')).toBe(true);
  });
});

describe('Rodada 7, bloco C (ERR-650) · as leituras de pessoa e de dinheiro', () => {
  it('MIS-C-10: as leituras que listam pessoas da equipe não vão à IA (V10-4)', () => {
    for (const r of [
      'GET /api/v1/documentos/{id}/ciencias',
      'GET /api/v1/escala/faltas',
      'GET /api/v1/ocorrencias/ranking',
      'GET /api/v1/relatorios/atendentes',
      'GET /api/v1/relatorios/operacoes-caixa',
      'GET /api/v1/escala',
      'GET /api/v1/escala/periodo',
      'GET /api/v1/escala/semana',
      'GET /api/v1/tarefas-instancias/responsaveis',
    ]) {
      expect([r, pedidoDaLeitura({ rota: r, parametros: { id: '11111111-1111-4111-8111-111111111111' } })]).toEqual([r, { erro: TEXTOS_DAS_TELAS.pessoal }]);
    }
  });

  it('MIS-C-11: a tela que é dinheiro quase inteira não vai a quem não vê valores; o saldo do fluxo não passa pelo nome do campo', () => {
    const fluxo = funcaoDoMapa('GET /api/v1/financeiro/fluxo')!;
    expect(fluxo.valores).toBe(true);
    const bruto = { saldoAtual: 1500.5, horizonteDias: 7, saldoFinal: -200, projecao: [{ data: '2026-11-28', saldoProjetado: 900, negativo: false }] };
    const sem = resultadoDaLeitura(fluxo, 'Loja Centro', [], bruto, false);
    expect(sem).toMatchObject({ ok: false, dados: { erro: TEXTOS_DAS_TELAS.soComValores } });
    expect(JSON.stringify(sem)).not.toContain('1500');
    expect(resultadoDaLeitura(fluxo, 'Loja Centro', [], bruto, true)).toMatchObject({ ok: true, dados: { resposta: { saldoAtual: 1500.5 } } });
    // A leitura que não é dinheiro segue para quem não vê valores, sem os campos de dinheiro.
    const estoque = funcaoDoMapa('GET /api/v1/estoque/itens')!;
    expect(estoque.valores).toBeUndefined();
    expect(resultadoDaLeitura(estoque, 'Loja Centro', [], [{ nome: 'Bacon', saldo: 4, custoMedio: 39.9 }], false)).toMatchObject({ ok: true, dados: { resposta: [{ nome: 'Bacon', saldo: 4 }] } });
    for (const r of ['GET /api/v1/financeiro/resumo', 'GET /api/v1/financeiro/dre', 'GET /api/v1/financeiro/caixa/fechamentos', 'GET /api/v1/relatorios/turnos', 'GET /api/v1/relatorios/conferencia-valores']) {
      expect([r, funcaoDoMapa(r)?.valores]).toEqual([r, true]);
    }
  });
});

// Frente I da auditoria do Estoque R2 (I4, V131): as recusas da entrada de mercadoria que chegam ao Mister pela tarefa
// (`POST /api/v1/compras/listas/{id}/receber` é tarefa aberta) voltam INTEIRAS — antes o corte era em 240 letras.
describe('Frente I do Estoque R2 (I4) · a recusa da tela chega inteira à tarefa', () => {
  const recusada = async (p: Promise<unknown>): Promise<any> => {
    try {
      await p;
    } catch (e) {
      return e;
    }
    throw new Error('não recusou');
  };
  const banco = (rows: unknown[]) => ({ execute: async () => ({ rows }) });

  it('400 ESCOLHA_A_LOJA, 409 PRODUTO_EXCLUIDO (três produtos) e 409 UNIDADE_COM_DOCUMENTO_ABERTO: a mensagem inteira, sem corte', async () => {
    const loja = await recusada(lojaFisicaDaEntrada(banco([{ id: 'a' }, { id: 'b' }]), 't', null, 'receber o pedido'));
    expect(loja.getResponse()).toMatchObject({ code: 'ESCOLHA_A_LOJA' });
    const ids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003'];
    const nomes = ['Queijo mussarela fatiado peça 4 kg', 'Presunto cozido sem capa 3,5 kg', 'Peito de peru defumado fatiado 1 kg'];
    const excluido = await recusada(conferirInsumosVivos(banco(ids.map((id, i) => ({ id, nome: nomes[i], vivo: false }))), 't', ids, 'receber o pedido'));
    expect(excluido.getResponse()).toMatchObject({ code: 'PRODUTO_EXCLUIDO' });
    // O texto do `updateItem` (estoque.service.ts), que só a tela de Estoque › Produtos alcança (a rota não é tarefa do Mister).
    const unidade = new ConflictException({
      statusCode: 409,
      code: 'UNIDADE_COM_DOCUMENTO_ABERTO',
      message:
        'A unidade principal não muda enquanto houver pedido ou nota em aberto com este produto (Pedido da semana, nota 4471): a quantidade e o custo ' +
        'deles estão em "kg" e entrariam no estoque como "g". Receba ou exclua esses documentos antes, ou crie uma conversão (ex.: 1 kg = 1000 grama).',
    });
    const inteiras = [loja, excluido, unidade].map((e) => String((e.getResponse() as any).message));
    for (const [k, e] of [loja, excluido, unidade].entries()) {
      expect(inteiras[k].length).toBeLessThanOrEqual(MENSAGEM_DA_RECUSA_NO_MAXIMO);
      expect(mensagemDaRecusaDaApi(e.getResponse())).toBe(inteiras[k]);
    }
    // O corte antigo (240) perdia o fim das duas de 409: "…antes de tentar de novo." e "…(ex.: 1 kg = 1000 grama)."
    expect([inteiras[1].length > 240, inteiras[2].length > 240]).toEqual([true, true]);
    // A lista de mensagens (o `ValidationPipe`) vai junta; o dado pessoal sai.
    expect(mensagemDaRecusaDaApi({ message: ['quantidade deve ser positiva', 'telefone 11 98765-4321 inválido'] })).toBe('quantidade deve ser positiva; telefone (número omitido) inválido');
  });

  it('o que alcança a tarefa: o "receber" do pedido é tarefa aberta; a troca da unidade do produto, não (só a tela)', () => {
    expect(tarefaAberta('POST /api/v1/compras/listas/{id}/receber')).toBeDefined();
    expect(tarefaAberta('PATCH /api/v1/estoque/itens/{id}')).toBeUndefined();
  });
});
