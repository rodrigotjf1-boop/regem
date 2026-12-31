import { textoParaConferir, textoParaConferirRepetido, type ParaConferir } from '../cardapio/robo-resumo';
import { TEXTO_DO_AVISO, VERSAO_DO_AVISO } from './aviso-do-perfil';
import { CIENCIA_NA_CONVERSA, CIENCIA_NO_CARDAPIO, PROVA_DO_CARDAPIO, cienciaDoCardapio, faltaACiencia, registrarCiencia } from './ciencia-no-pedido';
import { PEDE_PRIVACIDADE } from './privacidade-pelo-whatsapp';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CIÊNCIA NO PEDIDO (31/12/2026): os textos e quando eles aparecem. A gravação pelo pedido de verdade está em
// `cardapio/robo-pedido-pg.spec.ts` ("a ciência no pedido").
describe('a ciência no pedido', () => {
  const antes = process.env.PERFIL_SO_COM_AVISO;
  beforeEach(() => {
    process.env.PERFIL_SO_COM_AVISO = '1';
  });
  afterAll(() => {
    if (antes === undefined) delete process.env.PERFIL_SO_COM_AVISO;
    else process.env.PERFIL_SO_COM_AVISO = antes;
  });
  /** Um banco que não pode ser lido. */
  const semBanco: any = { execute: async () => Promise.reject(new Error('não era para ler')) };

  it('avisa, não pergunta: o que a loja guarda, para quê e como não participar, nos três textos', () => {
    for (const t of [PROVA_DO_CARDAPIO, CIENCIA_NA_CONVERSA.texto, TEXTO_DO_AVISO]) {
      expect(t).not.toContain('?');
      expect(t).toMatch(/guarda os pedidos que você faz e já fez direto com ela/);
      expect(t).toMatch(/horários/);
      expect(t).toMatch(/avaliações e reclamações/);
      expect(t).toMatch(/ofertas do seu gosto/);
      expect(t).toMatch(/[Pp]ara não participar.*PRIVACIDADE/);
    }
    expect(PEDE_PRIVACIDADE.test('privacidade')).toBe(true);
    // A frase curta do rodapé já diz sozinha o que se guarda e para quê; o caminho para não participar está no "Saiba mais".
    expect(CIENCIA_NO_CARDAPIO.texto).toMatch(/fica ciente de que a loja guarda os seus pedidos para .* ofertas/);
    expect(CIENCIA_NO_CARDAPIO.texto.length).toBeLessThan(130);
    expect(CIENCIA_NO_CARDAPIO.detalhe).toMatch(/Para não participar.*Privacidade do seu Perfil.*PRIVACIDADE/);
  });

  it('cada texto tem a sua versão, e as três valem como "já recebeu" (a data na frente)', () => {
    const versoes = [CIENCIA_NO_CARDAPIO.versao, CIENCIA_NA_CONVERSA.versao, VERSAO_DO_AVISO];
    expect(new Set(versoes).size).toBe(3);
    for (const v of versoes) expect(v >= '2026-12-31').toBe(true);
  });

  it('o cardápio só mostra com o módulo e a regra ligados', () => {
    expect(cienciaDoCardapio(true)).toBe(CIENCIA_NO_CARDAPIO);
    expect(cienciaDoCardapio(false)).toBeNull();
    delete process.env.PERFIL_SO_COM_AVISO;
    expect(cienciaDoCardapio(true)).toBeNull();
  });

  it('nada a gravar não lê o banco: sem cliente, versão que não é nossa, regra desligada; e a leitura que falha não segura o pedido', async () => {
    const p = { tenantId: 't', clienteId: 'c' };
    expect(await registrarCiencia(semBanco, { ...p, clienteId: null, versao: CIENCIA_NO_CARDAPIO.versao })).toBe(false);
    for (const versao of ['2026-11-22', '', undefined, true, { versao: 'x' }]) expect(await registrarCiencia(semBanco, { ...p, versao })).toBe(false);
    expect(await faltaACiencia(semBanco, 't', 'c')).toBe(false);
    delete process.env.PERFIL_SO_COM_AVISO;
    expect(await registrarCiencia(semBanco, { ...p, versao: CIENCIA_NO_CARDAPIO.versao })).toBe(false);
  });

  it('no resumo do atendente, a frase vem antes da pergunta final, também no pedido repetido; sem ela, o resumo é o de sempre', () => {
    const base: ParaConferir = {
      itens: [{ quantidade: 1, descricao: 'X-Bacon', observacao: null, totalCent: 2590 }],
      subtotal: 25.9, tipo: 'retirada', taxa: 0, total: 25.9, formaNome: 'Dinheiro', trocoPara: null, semTroco: true, observacao: null,
    };
    const com = textoParaConferir({ ...base, ciencia: CIENCIA_NA_CONVERSA.texto });
    expect(com.split('\n').slice(-3)).toEqual([CIENCIA_NA_CONVERSA.texto, '', 'Está tudo certo? 👇']);
    const sem = textoParaConferir(base);
    expect(com.replace(`${CIENCIA_NA_CONVERSA.texto}\n\n`, '')).toBe(sem);
    expect(textoParaConferir({ ...base, ciencia: null })).toBe(sem);
    const repetido = textoParaConferirRepetido(com, { numero: '12', hora: '20:10', situacao: 'em produção' });
    expect(repetido.split('\n').slice(-3)).toEqual([CIENCIA_NA_CONVERSA.texto, '', 'Quer que a gente produza e envie *os dois* pedidos? 👇']);
  });
});
