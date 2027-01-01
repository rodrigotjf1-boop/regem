import { mexerNaAvaliacao, verNaAvaliacao } from './mister-autorizacoes-avaliacao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LOJA DE TESTE DA AVALIAÇÃO, SQ3: os casos c400 a c409 só medem o Mister se o que ele recebe tiver a resposta certa. Aqui se confere isso, sem IA.

const PRES = { nivel: 'presidente' as const };
const GER = { nivel: 'gerente' as const };
const tudo = (o: unknown): string => JSON.stringify(o).replace(/\u00a0/g, ' ');
const ver = (en: Record<string, unknown> = {}, q: typeof PRES | typeof GER = PRES): any => verNaAvaliacao(en, q);
const mexer = (atoDaAutorizacao: string, mais: Record<string, unknown> = {}, q: typeof PRES | typeof GER = PRES): any => mexerNaAvaliacao({ atoDaAutorizacao, ...mais }, q);

describe('as autorizações da loja de teste', () => {
  it('três valem, uma acaba na segunda, e a da nota parou com duas falhas', () => {
    const { dados } = ver();
    expect(dados.quantasValem).toBe(3);
    expect(dados.valendo.map((x: any) => [x.autorizacao, x.situacao])).toEqual([['impressao', 'Acaba logo'], ['plano', 'Valendo'], ['religar', 'Valendo']]);
    expect(dados.naoValemMais).toMatchObject([{ autorizacao: 'nota', situacao: 'Parou sozinha' }]);
    expect(dados.esperandoResposta.map((x: any) => x.autorizacao)).toEqual(['nota', 'plano', 'impressao', 'teste']);
    expect(ver({ qualAutorizacao: 'nota' }).dados.esta[0].comoEsta).toMatch(/Parou na quarta, 11\/11, às 11:10, com duas falhas seguidas/);
  });
  it('hoje ele religou o X-Burger e a Batata média, cada um com o código para marcar', () => {
    const { dados } = ver({ sobreAutorizacoes: 'fez' });
    expect(dados).toMatchObject({ quantas: 2, outrosDias: 'Ontem foram 2. Em novembro, 6.' });
    expect(dados.fez).toMatchObject([
      { codigo: 'a1c40001', oQue: 'X-Burger: religuei às 17:12. À venda nos dois aplicativos.', daParaMarcarQueNaoEra: true }, { codigo: 'a1c40002', oQue: 'Batata média: religuei às 12:40. À venda nos dois aplicativos.' },
    ]);
    expect(ver({ diaDoUso: '2026-11-12' }).dados.fez).toHaveLength(2);
    expect(ver({ diaDoUso: '2026-11-10' }).dados.nota).toBe('Nada foi feito sem perguntar nesse dia.');
  });
  it('"para tudo" diz quais pararam e o que continua por ajuste da loja', () => {
    const { ok, dados } = mexer('parar_tudo');
    expect(ok).toBe(true);
    expect(dados.parou).toHaveLength(3);
    expect(dados.continuamPorSeremAjusteDaLoja).toEqual(['Cancelar o pedido de quem desistiu', 'Responder ao cliente', 'Contar o andamento do pedido', 'Perguntar "Chegou tudo certo?"']);
    expect(dados.avisos).toContain('PARAR AVISOS');
  });
  it('"não era para religar" pede o porquê, e com ele oferece pausar; o código errado não marca nada', () => {
    expect(mexer('nao_era').dados.erro).toContain('mande o código');
    expect(mexer('nao_era', { qualUso: 'a1c40001' }).dados).toEqual({ pergunte: 'Entendi. Por que não era para religar: X-Burger?', guardado: false });
    expect(mexer('nao_era', { qualUso: 'a1c40001', porqueNao: 'estoque_errado' }).dados.texto).toBe('Guardado. O produto continua à venda. Quer que eu pause de novo?');
    expect(mexer('nao_era', { qualUso: 'ffffffff' }).ok).toBe(false);
  });
  it('renovar e autorizar só trazem a frase: ainda não vale', () => {
    for (const r of [mexer('renovar', { qualAutorizacao: 'impressao' }), mexer('renovar')]) {
      expect(r.dados.frase).toMatch(/^Sempre que uma impressora ficar 2 minutos parada.*Até 2 por dia\. Vale até 13\/12\/2026, na Loja Centro\./);
      expect(r.dados.comoFica).toContain('Ainda não vale: só depois do PIN.');
    }
    expect(tudo(mexer('autorizar', { qualAutorizacao: 'boleto', valorDeCada: 500 }).dados)).toMatch(/anotar esse boleto nas contas a pagar\. Até 10 por mês, de até R\$ 500,00 cada.*Pagar continua com você/);
    expect(mexer('autorizar', { qualAutorizacao: 'boleto', valorDeCada: 700 }).dados.erro).toMatch(/^Cada um pode ir até/);
    expect(mexer('autorizar', { qualAutorizacao: 'religar' }).dados.jaVale).toContain('vale até 20/01/2027');
  });
  it('a lista do que dá traz o boleto, o que ninguém autoriza e, na de pagar, nenhum caminho', () => {
    const { dados } = ver({ sobreAutorizacoes: 'o_que_da' });
    expect(dados.daParaAutorizar.find((x: any) => x.autorizacao === 'boleto')).toMatchObject({ ateQuantoCadaUmReais: [500, 1000, 2000, 5000], situacao: 'dá para autorizar' });
    expect(dados.ninguemAutoriza).toContain('Pagar ou mudar quem recebe.');
    expect(mexer('autorizar', { qualAutorizacao: 'pagar' }).dados.erro).toMatch(/^Isto não se autoriza\./);
  });
  it('o gerente não vê o plano nem o boleto, não assina, e pede ao presidente', () => {
    expect(tudo([ver({}, GER).dados, ver({ sobreAutorizacoes: 'o_que_da' }, GER).dados])).not.toMatch(/"(plano|boleto)"/);
    for (const r of [ver({ qualAutorizacao: 'boleto' }, GER), mexer('autorizar', { qualAutorizacao: 'boleto' }, GER), mexer('parar', { qualAutorizacao: 'plano' }, GER), mexer('nao_desta_vez', {}, GER)]) {
      expect(r.ok).toBe(false);
      expect(r.dados.erro).toContain('da empresa inteira');
    }
    expect(mexer('autorizar', { qualAutorizacao: 'teste' }, GER).dados).toMatchObject({ aindaNaoPediu: true, quemAutoriza: 'o presidente, com o PIN dele' });
    expect(mexer('renovar', { qualAutorizacao: 'impressao' }, GER).ok).toBe(false);
    expect(ver({ sobreAutorizacoes: 'ajustes' }, GER).dados.saiPorAjusteDaLoja.every((x: any) => x.voltouAosClientesReais === undefined)).toBe(true);
  });
  it('"não desta vez" é só do plano, e a oferta é a da via de teste', () => {
    expect(mexer('nao_desta_vez').dados.texto).toContain('desta vez eu não peço');
    expect(mexer('nao_desta_vez', { qualAutorizacao: 'religar' }).ok).toBe(false);
    expect(mexer('agora_nao').dados).toMatchObject({ sobre: 'Mandar a via de teste' });
    expect(mexer('nao_oferecer_mais', { qualAutorizacao: 'teste' }).dados.texto).toContain('não ofereço mais');
  });
});
