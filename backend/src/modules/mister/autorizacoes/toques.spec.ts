import { randomUUID } from 'node:crypto';
import { seguraOMister, TIPOS_DAS_AUTORIZACOES } from './aviso';
import { CATALOGO, TIPOS } from './catalogo';
import { PORQUES } from './contas';
import { apresentacaoDaAssinatura, nomeDaAssinaturaVencida, PROCEDIMENTO_DE_ASSINAR, TEXTOS_DE_ASSINAR } from './proposta';
import {
  autorizacoesPelaConexao, botaoDaLista, botaoDePausar, botaoNaoEra, botoesDaAutorizacao, botoesDePedir, botoesDoDia, botoesDosPorques, botoesDosUsos, comoEsta, lerToque, linhaDoUso, oQueEuFiz,
  TEXTOS_DO_TOQUE, toquesDoAviso, type Botao,
} from './toques';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Os botões das autorizações, sem banco (AG12, SQ3): o que cada mensagem oferece, e o que cada botão quer dizer quando volta.

const id = randomUUID();
const empresa = randomUUID();
const avisos = TIPOS_DAS_AUTORIZACOES.flatMap((tipo) => (tipo === 'autorizacao_vespera' ? ['avisa', 'pergunta'] : [null]).map((fase) => ({ id, tipo, dados: { fase } })));
const todos: Botao[] = [
  ...avisos.flatMap(botoesDaAutorizacao), botaoNaoEra(id), botaoDePausar(id), ...botoesDosPorques(id), ...botoesDoDia(empresa, '2027-03-09', [{ usoId: id }]), ...botoesDoDia(empresa, '2027-03-09', [{ usoId: id }, { usoId: id }]),
  ...botoesDosUsos([{ usoId: id }, { usoId: id }]), ...TIPOS.filter((t) => !CATALOGO[t].soPresidente).flatMap((t) => botoesDePedir(t, id)), botaoDaLista(empresa),
];

describe('os botões das autorizações', () => {
  it('todo botão que sai volta com o mesmo sentido, e cabe no WhatsApp', () => {
    for (const b of todos) {
      expect({ b, lido: lerToque(b.id) }).toMatchObject({ lido: { id: expect.stringMatching(/^[0-9a-f-]{36}$/) } });
      expect(b.titulo.length).toBeLessThanOrEqual(20);
      expect(b.id.length).toBeLessThanOrEqual(256);
    }
    expect(lerToque(botoesDosPorques(id)[0].id)).toEqual({ de: 'uso', acao: 'porque', porque: 'estoque_errado', id });
    expect(botoesDosPorques(id)).toHaveLength(PORQUES.length);
    expect(lerToque(botoesDoDia(empresa, '2027-03-09', [])[1].id)).toEqual({ de: 'empresa', acao: 'dia', dia: '2027-03-09', id: empresa });
    expect(lerToque(botoesDePedir('nota', id)[0].id)).toEqual({ de: 'loja', acao: 'pedir', tipo: 'nota', id });
  });

  it('o botão que não é daqui, ou que foi mexido, não quer dizer nada', () => {
    for (const estranho of ['', 'aut:', `aut:frase`, `aut:assinar:${id}`, `aut:usar:${id}`, `aut:renovar:${id}`, `aut:frase:${id}x`, `xaut:frase:${id}`, `aut:porque.qualquer:${id}`, `aut:dia.2027-02-30:${id}`, `aut:pedir.tudo:${id}`, `camp:frase:${id}`, `aut:frase.nota:${id}`])
      expect({ estranho, lido: lerToque(estranho) }).toEqual({ estranho, lido: null });
    // O que é só do presidente não se pede pelo gerente, nem com o botão montado à mão.
    for (const t of TIPOS) expect(lerToque(`aut:pedir.${t}:${id}`) === null).toBe(CATALOGO[t].soPresidente);
  });

  it('cada aviso tem até três botões, e nenhum deles assina', () => {
    const titulos = (tipo: string, fase?: string) => botoesDaAutorizacao({ id, tipo, dados: { fase } }).map((b) => b.titulo);
    expect(titulos('autorizacao_oferta')).toEqual(['Ver a frase', 'Agora não', 'Não ofereça mais']);
    expect(titulos('autorizacao_vespera', 'avisa')).toEqual(['Não desta vez', 'Parar de vez', 'Está certo']);
    expect(titulos('autorizacao_vespera', 'pergunta')).toEqual(['Pode pedir', 'Não desta vez', 'Parar de vez']);
    expect(titulos('autorizacao_acabando')).toEqual(['Renovar', 'Deixar acabar']);
    expect(titulos('autorizacao_parou')).toEqual(['Assinar de novo', 'Depois']);
    expect(titulos('autorizacao_pedido')).toEqual(['Ver a frase', 'Agora não']);
    expect(titulos('autorizacao_recado')).toEqual(['Ver a nota', 'Certo']);
    expect(titulos('venda_do_dia')).toEqual([]);
    for (const a of avisos) {
      expect(toquesDoAviso(a).length).toBeLessThanOrEqual(3);
      expect(new Set(botoesDaAutorizacao(a).map((b) => b.id)).size).toBe(toquesDoAviso(a).length);
    }
  });

  it('com o Mister parado, só valem os que seguram ele', () => {
    const valem = todos.filter((b) => seguraOMister(b.id)).map((b) => b.titulo);
    expect([...new Set(valem)].sort()).toEqual(['Não desta vez', 'Parar de vez']);
  });

  it('pela conexão por QR Code, o aviso vai sem botão e diz onde responder', () => {
    const m = { texto: 'Aviso.', botoes: botoesDaAutorizacao(avisos[0]) };
    expect(autorizacoesPelaConexao(avisos[0], m, false)).toBe(m);
    expect(autorizacoesPelaConexao(avisos[0], m, true)).toEqual({ texto: expect.stringMatching(/^Aviso\.\n\n.+Para você/), botoes: [] });
    expect(autorizacoesPelaConexao({ tipo: 'venda_do_dia' }, m, true)).toBe(m);
  });
});

describe('o que ele diz', () => {
  const uso = (tipo: any, oQue: string, texto: string): any => ({ tipo, oQue, texto });

  it('conta o que fez na primeira pessoa, até oito, e diz quantos ficaram de fora', () => {
    expect(linhaDoUso(uso('religar', 'X-Burger', 'Religou às 09:12. À venda nos dois aplicativos.'))).toBe('X-Burger: religuei às 09:12. À venda nos dois aplicativos.');
    for (const t of TIPOS) expect(linhaDoUso(uso(t, 'Isto', `${CATALOGO[t].fez} às 09:12.`))).toMatch(/^Isto: [a-z]+ei às 09:12\.$|^Isto: pedi às 09:12\.$/);
    const muitos = Array.from({ length: 11 }, (_, i) => uso('nota', `Nota ${i + 1}`, `${CATALOGO.nota.fez} às 09:12.`));
    const linhas = oQueEuFiz(muitos, '2027-03-09', '2027-03-09').split('\n');
    expect(linhas).toHaveLength(10);
    expect(linhas[0]).toBe('O que eu fiz sem perguntar hoje:');
    expect(linhas[9]).toBe('E mais 3, em Mister › Autorizações.');
  });

  it('diz como a autorização está, para quem chega depois', () => {
    const a: any = { tipo: 'boleto', situacao: 'valendo', ate: '2027-05-30', limite: 10, valorCentavos: 50000, lojas: [{ id, nome: 'Centro' }], fora: [] };
    expect(comoEsta(a)).toMatch(/^"Anotar o boleto por foto" vale até 30\/05\/2027, .+\. Até 10 por mês, .*R\$\u00a0500.*\.$/);
    expect(comoEsta({ ...a, situacao: 'parada' })).toBe('Ela está parada, e eu pergunto toda vez.');
    expect(comoEsta({ ...a, situacao: 'sozinha' })).toBe('Ela está parada, e eu pergunto toda vez.');
    expect(comoEsta({ ...a, situacao: 'venceu' })).toBe('Ela já acabou, e eu pergunto toda vez.');
    expect(comoEsta(null)).toBe('Não há nenhuma valendo. Eu pergunto toda vez.');
  });

  it('a página mostra a frase inteira e o que continua com a pessoa', () => {
    expect(apresentacaoDaAssinatura({ procedimento: 'cancelar_pedido' })).toBeNull();
    expect(apresentacaoDaAssinatura({ procedimento: PROCEDIMENTO_DE_ASSINAR, parametros: { frase: 'A frase.', fica: 'O que fica.' } })).toMatchObject({ itens: ['A frase.', 'O que fica.'], valor: null, botao: 'Assinar' });
    expect(nomeDaAssinaturaVencida({ tipo: 'nota' })).toBe('para assinar "Consultar a nota de novo"');
    expect(nomeDaAssinaturaVencida(null)).toBe('para assinar "uma autorização"');
  });

  it('nenhum texto promete pagar, e nenhum usa travessão', () => {
    const ditos = [...Object.values(TEXTOS_DO_TOQUE), ...Object.values(TEXTOS_DE_ASSINAR)].map((t) => (typeof t === 'function' ? String((t as any)('2027-03-09', true)) : t));
    for (const t of ditos) {
      expect(t).not.toMatch(/[—–]/);
      expect(t).not.toMatch(/\b(pago|pagar|paguei|pagamento)\b/i);
    }
  });
});
