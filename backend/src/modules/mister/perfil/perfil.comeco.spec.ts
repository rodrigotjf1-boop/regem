import { COMECO, faltaNoComeco, fimDoComeco, lerComeco, linhaDoComeco, MOSTRA, PREOCUPA } from './perfil.comeco';
import { conferirLinha, JEITO_DE_FALAR } from './perfil.regras';
import { comoMudou, textoDaMudanca } from './perfil.tela.service';

describe('as três perguntas do primeiro dia', () => {
  it('lê só o que o banco pode ter guardado, e diz qual vem depois', () => {
    expect(lerComeco({ hora: 'respondeu', preocupa: 'talvez', outra: 'pulou' })).toEqual({ hora: 'respondeu' });
    for (const torto of [null, undefined, 'hora', ['hora'], 3]) expect(lerComeco(torto)).toEqual({});
    expect([faltaNoComeco({}), faltaNoComeco({ hora: 'pulou' }), faltaNoComeco({ hora: 'pulou', preocupa: 'pulou', mostra: 'respondeu' })]).toEqual(['hora', 'preocupa', null]);
  });

  it('cada resposta grava a linha certa, a pulada não grava nada e a que não existe é recusada', () => {
    expect(linhaDoComeco('preocupa', 'Estoque', 'gerente')).toEqual({ como: 'respondeu', linha: { assunto: 'Estoque', sobre: 'jeito', ordem: PREOCUPA, limiteCentavos: null } });
    expect(linhaDoComeco('preocupa', 'Financeiro', 'gerente')).toBeNull();
    expect(linhaDoComeco('mostra', 'decisao', 'gerente')?.linha).toMatchObject({ assunto: JEITO_DE_FALAR, ordem: MOSTRA.decisao });
    expect(linhaDoComeco('hora', 'respondi', 'presidente')).toEqual({ como: 'respondeu', linha: null });
    for (const p of COMECO) expect(linhaDoComeco(p, 'pular', 'presidente')).toEqual({ como: 'pulou', linha: null });
    for (const p of COMECO) expect(linhaDoComeco(p, 'qualquer coisa', 'presidente')).toBeNull();
  });

  it('as frases que o começo grava passam pela mesma conferência das que ela digita', () => {
    expect(conferirLinha({ assunto: 'Estoque', sobre: 'jeito', ordem: PREOCUPA }, 'gerente')).toMatchObject({ ordem: PREOCUPA });
    for (const ordem of Object.values(MOSTRA)) expect(conferirLinha({ sobre: 'quantidade', ordem }, 'gerente')).toMatchObject({ ordem });
  });

  it('só diz que respondeu ao que respondeu', () => {
    expect(fimDoComeco({ hora: 'respondeu', preocupa: 'respondeu' })).toBeNull();
    expect(fimDoComeco({ hora: 'respondeu', preocupa: 'respondeu', mostra: 'respondeu' })).toBe('Você respondeu às três perguntas do primeiro dia.');
    expect(fimDoComeco({ hora: 'pulou', preocupa: 'respondeu', mostra: 'pulou' })).toBe('Você respondeu a uma das três perguntas do primeiro dia.');
    expect(fimDoComeco({ hora: 'pulou', preocupa: 'pulou', mostra: 'pulou' })).toBeNull();
  });
});

describe('o que mudou, em uma linha', () => {
  it.each([
    ['disse', null, 'Falar direto.', 'Falar direto.', 'você disse na conversa'],
    ['mudou', 'Falar direto.', 'Resposta curta.', 'Resposta curta. Antes era: Falar direto.', 'você mudou na conversa'],
    ['apagou', 'Falar direto.', null, 'Apagado: Falar direto.', 'você apagou na conversa'],
    ['confirmou', null, 'Lista às 8h.', 'Lista às 8h.', 'você confirmou na conversa'],
    ['recusou', 'Lista às 8h.', null, 'Não é: Lista às 8h.', 'você respondeu na conversa'],
    ['desfez', 'Resposta curta.', 'Falar direto.', 'Voltou: Falar direto.', 'você desfez na conversa'],
    ['desfez', 'Falar direto.', null, 'Desfeito: Falar direto.', 'você desfez na conversa'],
    ['venceu', 'Lista às 8h.', null, 'Saiu sem a sua resposta: Lista às 8h.', 'o Mister tirou sozinho, depois de 90 dias'],
  ] as const)('%s', (acao, antes, depois, texto, como) => {
    expect([textoDaMudanca({ acao, antes, depois }), comoMudou({ acao, onde: 'conversa' })]).toEqual([texto, como]);
  });
});
