// Aceitar a diferença e fechar o mês pela conversa (CN5): o que se lê do pedido da IA, por que não dá, o que a pessoa lê antes do PIN e o
// motivo quando não deu. Os recebíveis são os do protótipo, abertos como a gaveta da tela os abre.
import { acoesDe } from '../conciliacao/conciliacao.mes';
import { avaliar, type Recebivel } from '../conciliacao/conciliacao.regras';
import { paraATela } from '../conciliacao/conciliacao.service';
import { CASOS, CONTEXTO, FIM_DO_EXTRATO } from '../conciliacao/conciliacao.teste-spec';
import { faixaDaGaveta } from '../conciliacao/conciliacao.textos';
import { ACOES_DE_PIN, conferirAcao, sigaDaAcao } from './mister-acoes';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import {
  ACOES_DA_CONCILIACAO, apresentacaoDaConciliacao, conferirConciliacao, ehAcaoDaConciliacao, lerReferencia, motivoDaRecusaDaConciliacao, prontoParaAceitar, prontoParaFechar,
  referenciaDoRecebivel, TEXTOS_DA_CONCILIACAO_NO_MISTER as T, type MesParaFechar, type PedidoPronto, type RecebivelLido,
} from './mister-acoes-recebiveis';
import { lerPassos } from './mister-plano';

const ID = 'aaaaaaaa-0000-4000-8000-000000000009';
const MOTIVO = 'a 99 já me avisou que não paga';

function aberto(id: string, x: Partial<Recebivel> = {}, mesAberto = true): RecebivelLido {
  const l = avaliar({ ...CASOS.find((c) => c.id === id)!.r, ...x }, [], CONTEXTO);
  return { mes: '2026-12', mesAberto, linha: paraATela(l), faixa: faixaDaGaveta(l, FIM_DO_EXTRATO), acoes: acoesDe(l, { mesAberto, temPergunta: false }) };
}
const pronto = (r: PedidoPronto | { erro: string }): PedidoPronto => {
  expect(r).not.toHaveProperty('erro');
  return r as PedidoPronto;
};
const DA_99 = { nome: 'Repasse da 99', detalhe: 'semana de 30/11 a 06/12 · 22 pedidos' };

describe('o pedido da IA', () => {
  it('o recebível é o código da consulta, copiado; o mês e a chave voltam como foram', () => {
    for (const chave of [`99:${ID}`, `maq:${ID}:2026-12:credito`, `vale:${ID}:vr:2026-11-30`, `golpe:${ID}`, `inf:${ID}`, `ifood:${ID}:2026-12-07`])
      expect(lerReferencia(` ${referenciaDoRecebivel('2026-12', chave)} `)).toEqual({ mes: '2026-12', chave });
    for (const torto of ['', undefined, 7, `99:${ID}`, '2026-13|99:x', '2026-12|', '2026-12|99 x', '2026-12|99:x|y', `2026-12|${'x'.repeat(161)}`, 'o repasse da 99']) expect(lerReferencia(torto)).toBeNull();
  });

  it('aceitar pede o recebível e o motivo; o campo vazio é "não disse"', () => {
    const aceitar = (recebivelDaConciliacao: unknown, motivoDaDiferenca: unknown) => conferirConciliacao('aceitar_diferenca', { recebivelDaConciliacao, motivoDaDiferenca, mesDaConciliacao: '' });
    const qual = referenciaDoRecebivel('2026-12', `99:${ID}`);
    expect(aceitar(qual, '  a 99 já me avisou\n que não paga ')).toMatchObject({ parametros: { acao: 'aceitar_diferenca', mes: '2026-12', chave: `99:${ID}`, motivo: MOTIVO } });
    for (const sem of ['', undefined, 3, 'ok', 'x'.repeat(301)]) expect(aceitar(qual, sem)).toEqual({ erro: T.pecaOMotivo });
    for (const sem of ['', undefined, 'a diferença da 99']) expect(aceitar(sem, MOTIVO)).toEqual({ erro: T.digaORecebivel });
  });

  it('fechar pede só o mês', () => {
    expect(conferirConciliacao('fechar_conciliacao', { mesDaConciliacao: ' 2026-11 ' })).toEqual({ parametros: { acao: 'fechar_conciliacao', mes: '2026-11' }, resumo: 'Fechar novembro.' });
    for (const mesDaConciliacao of ['', undefined, '11/2026', 'novembro', '2026-13']) expect(conferirConciliacao('fechar_conciliacao', { mesDaConciliacao })).toEqual({ erro: T.digaOMes });
  });

  it('as duas são de PIN, só do presidente e com os valores liberados, e ficam fora do plano de várias tarefas', () => {
    for (const acao of ACOES_DA_CONCILIACAO) {
      expect(ACOES_DE_PIN).toContain(acao);
      expect(sigaDaAcao(acao)).toContain('PIN');
      expect(recusaPeloPerfil({ nivel: 'presidente', verValores: true, permissoes: null }, acao)).toBeNull();
      expect(recusaPeloPerfil({ nivel: 'presidente', verValores: false, permissoes: null }, acao)?.erro).toBe(T.pinDaSessao);
      for (const nivel of ['gerente', 'supervisao', 'execucao'] as const)
        expect(recusaPeloPerfil({ nivel, verValores: true, permissoes: { financeiro: true, ver_financeiro: true, formas_pagamento: true } }, acao)?.erro).toBe(T.soPresidente);
      expect(lerPassos([{ acao }, { acao: 'pausar_canal', canais: ['ifood'] }])).toEqual({ erro: expect.stringContaining('a conciliação vai num pedido à parte') });
    }
    expect(ehAcaoDaConciliacao('classificar_banco')).toBe(false);
    expect(conferirAcao('fechar_conciliacao', { mesDaConciliacao: '2026-11' }, new Date())).toMatchObject({ parametros: { acao: 'fechar_conciliacao', mes: '2026-11' } });
  });
});

describe('aceitar a diferença', () => {
  it('a mensagem diz o que é, quanto, de que loja e o motivo; a proposta guarda o que ela mostrou', () => {
    const r = aberto('n99ln09', DA_99);
    expect(pronto(prontoParaAceitar(r, MOTIVO))).toEqual({
      parametros: {
        acao: 'aceitar_diferenca', mes: '2026-12', chave: 'n99ln09', versao: r.linha.versao, motivo: MOTIVO, titulo: 'Aceitar que R$ 1.206,89 não vem?',
        linhas: ['Repasse da 99, semana de 30/11 a 06/12, 22 pedidos, da Loja Norte', `Motivo: "${MOTIVO}"`], centavos: 120_689,
      },
      resumo:
        'Vou aceitar que R$ 1.206,89 não vem: Repasse da 99, semana de 30/11 a 06/12, 22 pedidos, da Loja Norte.\n' +
        `Motivo: "${MOTIVO}".\nVira um ajuste de conciliação: nenhum dinheiro se move, e dá para desfazer na tela.`,
      alvo: 'recebivel:2026-12:n99ln09',
    });
  });

  it('cada diferença tem a sua frase, também a que veio a mais', () => {
    const titulo = (id: string, x?: Partial<Recebivel>) => {
      const { parametros } = pronto(prontoParaAceitar(aberto(id, x), MOTIVO));
      return [parametros.titulo, parametros.centavos];
    };
    expect(titulo('med1187')).toEqual(['Aceitar a perda de R$ 86,50?', 8_650]);
    expect(titulo('maqcr')).toEqual(['Aceitar R$ 55,20 cobrados a mais?', 5_520]);
    expect(titulo('if16')).toEqual(['Aceitar a diferença de R$ 35,00?', 3_500]);
    const aMais: Partial<Recebivel> = { debitos: [], caiu: [{ lancamentoId: 'c1', dia: '2026-12-16', centavos: 329_700, como: 'sozinho' }] };
    expect(titulo('if16', aMais)).toEqual(['Aceitar a diferença de R$ 35,00, que veio a mais?', 3_500]);
  });

  it('o nome que alguém escreveu entra limpo; o recebível sem loja não inventa uma', () => {
    const { resumo } = pronto(prontoParaAceitar(aberto('n99ln09', { nome: 'Repasse da 99 · veja www.x.invalid', detalhe: '*urgente*', unidadeId: null }), MOTIVO));
    expect(resumo).toContain('Repasse da 99, veja [endereço tirado], urgente.\n');
  });

  it.each([
    ['if09ln', 'O repasse retido não se aceita'],
    ['semvenda', 'use classificar_banco'],
    ['anota', 'Falta o dado para conferir'],
    ['if23', 'ainda está a caminho'],
    ['vale', '"Ciente do prazo"'],
    ['n99ln02', 'já foi aceita'],
    ['n99a', 'Este recebível bateu'],
  ])('%s: sem o que aceitar, o motivo e o caminho que serve', (id, motivo) => {
    expect(prontoParaAceitar(aberto(id), MOTIVO)).toEqual({ erro: expect.stringContaining(motivo) });
  });

  it('o dinheiro que chegou depois de aceito se desfaz na tela; o mês fechado se reabre lá', () => {
    const chegou: Partial<Recebivel> = {
      caiu: [{ lancamentoId: 'c1', dia: '2026-12-20', centavos: 120_689, como: 'sozinho' }],
      debitos: [{ tipo: 'aceito', centavos: 120_689, texto: 'desisti', dia: '2026-12-16', pedido: null, naoCaiu: true }],
    };
    expect(prontoParaAceitar(aberto('n99ln09', chegou), MOTIVO)).toEqual({
      erro: 'O dinheiro caiu depois de aceito. Você tinha aceitado que ele não viria. Desfaça o ajuste para a conta fechar. Desfazer é na tela.',
    });
    expect(prontoParaAceitar(aberto('maqcr', {}, false), MOTIVO)).toEqual({ erro: 'Dezembro está fechado. Para mudar, reabra o mês na tela, em Financeiro › Banco e repasses › Conciliação.' });
  });
});

describe('fechar o mês', () => {
  const mes = (x: Partial<MesParaFechar> = {}): MesParaFechar => ({
    mes: '2026-11', nome: 'Novembro de 2026', versao: 'abc', fechamento: null, lojas: [{ nome: 'Loja Centro' }], conta: { recebiveis: 1, deviaCentavos: 162_646, caiuCentavos: 162_646 },
    lista: { contagem: [{ situacao: 'todas', n: 1 }, { situacao: 'bateu', n: 1 }] }, fechar: { pode: true, motivos: [], resumoPara: null }, ...x,
  });

  it('uma loja, sem nada fora: a conta e mais nada', () => {
    expect(pronto(prontoParaFechar(mes()))).toEqual({
      parametros: { acao: 'fechar_conciliacao', mes: '2026-11', versao: 'abc', titulo: 'Fechar novembro?', linhas: ['1 recebível: R$ 1.626,46 deviam cair e R$ 1.626,46 caíram'] },
      resumo: 'Vou fechar novembro. 1 recebível: R$ 1.626,46 deviam cair e R$ 1.626,46 caíram.\nFechado, nada dele muda sem você reabrir.',
      alvo: 'mes:2026-11',
    });
  });

  it('várias lojas: os ajustes aceitos, o que fica sem o dado e as lojas; o endereço da contabilidade só na página do PIN', () => {
    const { parametros, resumo } = pronto(
      prontoParaFechar(
        mes({
          lojas: [{ nome: 'Loja Centro' }, { nome: 'Loja Norte' }],
          conta: { recebiveis: 41, deviaCentavos: 5_231_840, caiuCentavos: 5_229_970 },
          lista: { contagem: [{ situacao: 'aceito', n: 2 }, { situacao: 'faltadado', n: 1 }] },
          fechar: { pode: true, motivos: [], resumoPara: 'contas@exemplo.com.br' },
        }),
      ),
    );
    expect(resumo).toBe(
      'Vou fechar novembro, nas 2 lojas. 41 recebíveis: R$ 52.318,40 deviam cair e R$ 52.299,70 caíram. 2 ajustes aceitos. Fica 1 fora da conta, sem o dado para conferir. ' +
        'O resumo do mês vai para a contabilidade.\nFechado, nada dele muda sem você reabrir.',
    );
    expect((parametros.linhas as string[]).slice(-2)).toEqual(['Vale para as 2 lojas: Loja Centro e Loja Norte', 'O resumo do mês vai para contas@exemplo.com.br']);
  });

  it('o mês que não fecha diz tudo o que falta; o fechado, quando fechou', () => {
    const falta = { pode: false, motivos: [{ texto: 'Falta o extrato de 13 a 30/11 da Loja Centro.' }, { texto: '3 recebíveis pedem você antes.' }], resumoPara: null };
    expect(prontoParaFechar(mes({ fechar: falta }))).toEqual({ erro: 'Novembro ainda não fecha. Falta o extrato de 13 a 30/11 da Loja Centro. 3 recebíveis pedem você antes.' });
    expect(prontoParaFechar(mes({ fechamento: { texto: 'Fechado por Paula em 03/12, às 09:10.' }, fechar: null }))).toEqual({ erro: 'Novembro de 2026 já está fechado. Fechado por Paula em 03/12, às 09:10.' });
  });
});

describe('a página do PIN e a resposta', () => {
  it('mostra o que a proposta guardou, com o nome do botão; o que não é daqui, não', () => {
    const aceitar = pronto(prontoParaAceitar(aberto('n99ln09', DA_99), MOTIVO));
    expect(apresentacaoDaConciliacao({ procedimento: 'aceitar_diferenca', parametros: aceitar.parametros })).toEqual({
      titulo: 'Aceitar que R$ 1.206,89 não vem?', itens: aceitar.parametros.linhas, detalhe: expect.stringContaining('Nenhum dinheiro se move'), valor: 1206.89, botao: 'Aceitar',
    });
    expect(apresentacaoDaConciliacao({ procedimento: 'fechar_conciliacao', parametros: { titulo: 'Fechar novembro?', linhas: ['41 recebíveis'] } })).toEqual({
      titulo: 'Fechar novembro?', itens: ['41 recebíveis'], detalhe: 'Fechado, nada dele muda sem você reabrir.', valor: null, botao: 'Fechar o mês',
    });
    expect(apresentacaoDaConciliacao({ procedimento: 'confirmar_notas', parametros: aceitar.parametros })).toBeNull();
    expect(apresentacaoDaConciliacao({ procedimento: 'aceitar_diferenca', parametros: {} })).toBeNull();
  });

  it('não deu: o motivo exato, pronto para depois de "Não deu:"', () => {
    const motivo = (code: string | undefined, message: string, procedimento = 'aceitar_diferenca') => motivoDaRecusaDaConciliacao({ code, message }, { procedimento, mes: '2026-11' });
    expect(motivo('MUDOU', 'Atualize a tela.')).toBe('este recebível mudou depois da mensagem. Nada foi aceito: me peça de novo e eu mostro como está agora');
    expect(motivo('MUDOU', 'Atualize a tela.', 'fechar_conciliacao')).toBe('novembro mudou depois da mensagem. Nada foi fechado: me peça de novo e eu mostro como está agora');
    expect(motivo('AINDA_NAO_FECHA', '3 recebíveis pedem você antes.', 'fechar_conciliacao')).toBe('novembro ainda não fecha. 3 recebíveis pedem você antes');
    expect(motivo('NADA_A_ACEITAR', 'Atualize a tela.')).toBe('não há mais o que aceitar neste recebível. Nada foi feito');
    expect(motivo('MES_FECHADO', 'Novembro está fechado. Reabra antes.')).toBe('novembro está fechado. Reabra antes');
    expect(motivo(undefined, 'PIN errado.')).toBe('PIN errado');
  });
});
