import {
  aMensagem, apresentacaoDeMandarCampanha, campanhaMostradaAIa, fuiEuQuePediAFrase, NA_AUDITORIA_DA_CAMPANHA, nomeDaCampanhaVencida, PRAZO_DO_PIN_DA_CAMPANHA_MIN, TEXTOS_DA_CAMPANHA, veAsCampanhas,
} from './mister-campanhas';

// "ENVIAR 1" (CV5; CV-5), as regras puras: de quem é a frase digitada, quem manda, e o que cada parte da conversa pode dizer. A conversa inteira, com o
// banco, está em `campanhas-no-mister-pg.teste-spec.ts`.

const CAMPANHA = 'Para mandar, escreva *enviar 1*. Depois vem o seu PIN.\n\n*Campanha nº 1: Terça do X-Bacon*';
const COMPRAS = 'Para mandar o rascunho 1, digite "enviar 1".';
const FISCAL = 'Digite "enviar 6" para corrigir os 6 produtos.';

describe('de quem é o "enviar"', () => {
  it('é o último pedido que vale: outras partes do Mister usam a mesma frase', () => {
    expect(fuiEuQuePediAFrase([CAMPANHA], [1])).toBe(true);
    expect(fuiEuQuePediAFrase([CAMPANHA, COMPRAS], [1])).toBe(true);
    expect(fuiEuQuePediAFrase([COMPRAS, CAMPANHA], [1])).toBe(false);
    expect(fuiEuQuePediAFrase([FISCAL], [6])).toBe(false);
    // Uma fala no meio, sem a frase, não muda de quem ela é.
    expect(fuiEuQuePediAFrase(['Está pronta para você conferir.', CAMPANHA], [1])).toBe(true);
  });
  it('o número que ninguém pediu não é de campanha, e dois de uma vez só quando os dois são', () => {
    expect([fuiEuQuePediAFrase([], [1]), fuiEuQuePediAFrase([CAMPANHA], [2]), fuiEuQuePediAFrase([CAMPANHA], [])]).toEqual([false, false, false]);
    const outra = CAMPANHA.replace('enviar 1', 'enviar 2').replace('nº 1', 'nº 2');
    expect([fuiEuQuePediAFrase([outra, CAMPANHA], [1, 2]), fuiEuQuePediAFrase([outra, COMPRAS], [1, 2]), fuiEuQuePediAFrase([CAMPANHA], [1, 2])]).toEqual([true, false, false]);
  });
});

describe('o que cada um pode', () => {
  it('a mesma régua das rotas: o presidente e o gerente que vê Marketing', () => {
    const permissoes = (delivery: boolean) => ({ delivery }) as never;
    expect(veAsCampanhas({ nivel: 'presidente' })).toBe(true);
    expect([veAsCampanhas({ nivel: 'gerente', permissoes: permissoes(true) }), veAsCampanhas({ nivel: 'gerente', permissoes: permissoes(false) }), veAsCampanhas({ nivel: 'gerente' })]).toEqual([true, false, false]);
    expect([veAsCampanhas({ nivel: 'supervisao', permissoes: permissoes(true) }), veAsCampanhas({ nivel: 'execucao', permissoes: permissoes(true) })]).toEqual([false, false]);
  });
});

describe('o que a conversa diz', () => {
  it('à IA vai só que a campanha está pronta: nem o texto, nem o custo, nem o que digitar', () => {
    const d = campanhaMostradaAIa({ numero: 4, quantos: 212, sai: 'amanhã, terça, 13/04, às 17:30' });
    expect(d).toMatchObject({ mostrada: true, campanha: 'campanha nº 4', pessoas: 212 });
    expect(JSON.stringify(d)).not.toMatch(/R\$|enviar 4/);
    expect(d.siga).toContain('não diga que mandou');
    expect(aMensagem({ propostaId: 'p1', mensagem: { texto: 'x', memoria: 'y' } })).toEqual({ texto: 'x', memoria: 'y', chave: 'campanha:p1' });
  });
  it('as falas que não esperam a frase não a trazem: senão virariam o último pedido', () => {
    for (const t of [TEXTOS_DA_CAMPANHA.umaDeCadaVez, TEXTOS_DA_CAMPANHA.naoAchei(9), TEXTOS_DA_CAMPANHA.emAndamento, TEXTOS_DA_CAMPANHA.falhou, TEXTOS_DA_CAMPANHA.digite, TEXTOS_DA_CAMPANHA.recusada]) expect(t).not.toMatch(/enviar \d/);
    // A do PIN que falta pede a mesma frase, e diz de que campanha é.
    expect(fuiEuQuePediAFrase([TEXTOS_DA_CAMPANHA.semPin(3, 'enviar 3')], [3])).toBe(true);
    expect(nomeDaCampanhaVencida({ numero: 3 })).toBe('para mandar a campanha nº 3');
    expect(nomeDaCampanhaVencida(null)).toBe('para mandar a campanha');
  });
  it('a página do PIN repete a mensagem inteira, para quantas pessoas, quando e quanto', () => {
    const resumo = 'Mandar a campanha nº 4: Terça do X-Bacon.\n• Para 212 pessoas, na Loja Centro\n• Sai amanhã, terça, 13/04, às 17:30\n• Custa R$ 68,20\n• "Terça é dia de X-Bacon."';
    expect(apresentacaoDeMandarCampanha({ procedimento: 'mandar_campanha', parametros: { resumo } })).toEqual({
      titulo: 'Mandar a campanha nº 4: Terça do X-Bacon?', itens: ['Para 212 pessoas, na Loja Centro', 'Sai amanhã, terça, 13/04, às 17:30', 'Custa R$ 68,20', '"Terça é dia de X-Bacon."'], valor: null, botao: 'Mandar',
      detalhe: expect.stringContaining('nunca acima do teto do mês'),
    });
    expect(apresentacaoDeMandarCampanha({ procedimento: 'mandar_recado' })).toBeNull();
    expect(PRAZO_DO_PIN_DA_CAMPANHA_MIN).toBe(30);
    expect(NA_AUDITORIA_DA_CAMPANHA).not.toContain('R$');
  });
});
