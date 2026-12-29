import { oQueNaoPodeDizer } from '../seguranca-alimentos/textos-proibidos.teste-spec';
import { TEXTOS_DA_COZINHA_NO_MISTER as T } from './mister-acoes-cozinha';
import {
  asOutrasEtiquetas, ENQUANTO_ISSO, listaQueCabe, NA_MEMORIA_DO_CASO, NAO_E_MAIS_SEU, ondeInformarOPrato, oQueFaltaNaLoja, oQueJuntei, osOutrosPratos, osPratosDoRecolhido, osRascunhos, PRATOS_JA_FORA,
  QUAL_FOI_O_PRATO, QUEM_CONFERIA_SAIU,
} from './mister-cozinha-avisos-respostas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O BOTÃO DE UM AVISO DA COZINHA RESPONDE (fase S5), sem banco. O caminho do toque até a gravação está em
// `mister-cozinha-toques.teste-spec.ts`. Tudo inventado.
const COMPRIDO = 'Hambúrguer artesanal da casa com queijo, bacon, cebola caramelizada e molho especial de ervas finas da horta';
/** A mensagem com botão ou link perde calada o que passa disto. */
const CABE = 1024;
const pimenta = { nome: 'Pimenta-do-reino moída', marca: 'Sabor da Serra' };
const prato = (nome: string, fora = false) => ({ id: nome, nome, fora });
const prazo = (mais: Record<string, unknown> = {}): any => ({ fonte: 'ficha', id: 'f1', nome: 'Feijão pronto', uso: 'fechado', dias: 4, mudarPara: 3, texto: 'Hoje, 4 dias. O máximo será 3, a partir de 01/02.', ...mais });
const linha = (nome: string, situacao: string): any => ({ peca: nome, nome, texto: '', situacao, chip: '' });

describe('a lista que cabe', () => {
  it('sai inteira quando cabe; senão, diz quantas ficaram', () => {
    expect(listaQueCabe(['um', 'dois'], 100)).toBe('• um\n• dois');
    expect(listaQueCabe(['um', 'dois', 'três'], 12)).toBe('• um\n• dois\n• e mais 1, na tela');
    // A primeira sempre entra, do tamanho que for.
    expect(listaQueCabe(['x'.repeat(50), 'dois'], 10)).toBe(`• ${'x'.repeat(50)}\n• e mais 1, na tela`);
    expect(listaQueCabe([], 10)).toBe('');
  });
});

describe('os pratos que levam o produto recolhido', () => {
  it('pelas fichas técnicas, com os que já saíram de venda e os complementos', () => {
    expect(osPratosDoRecolhido({ ...pimenta, onde: { pratos: [prato('X-bacon especial', true), prato('Batata com queijo')], complementos: ['Molho picante'] } }, true).split('\n')).toEqual([
      '*Pimenta-do-reino moída Sabor da Serra*', '', 'Pelas fichas técnicas, vai em:', '• X-bacon especial (já fora de venda)', '• Batata com queijo', '',
      'Também em complementos, que se pausam em Cadastros › Cardápio:', '• Molho picante', '', 'Se eles continuam à venda, quem decide é você. Para tirar um, me diga qual: eu mostro antes o que sai.',
    ]);
  });

  it('só oferece tirar a quem pode, e enquanto há prato à venda', () => {
    const onde = { pratos: [prato('Batata com queijo')], complementos: [] };
    expect(osPratosDoRecolhido({ ...pimenta, onde }, false)).not.toContain('Para tirar');
    expect(osPratosDoRecolhido({ ...pimenta, onde: { pratos: [prato('Batata com queijo', true)], complementos: [] } }, true)).not.toContain('Para tirar');
  });

  it('sem ficha que o use, diz isso e manda conferir com a cozinha; só com complemento, não diz "também"', () => {
    expect(osPratosDoRecolhido({ ...pimenta, onde: { pratos: [], complementos: [] } }, true)).toBe('*Pimenta-do-reino moída Sabor da Serra*\n\nNenhuma ficha técnica usa este insumo. Confira com a cozinha onde ele vai.');
    expect(osPratosDoRecolhido({ ...pimenta, onde: { pratos: [], complementos: ['Molho picante'] } }, true)).toContain('\n\nVai em complementos, que se pausam');
  });
});

describe('os outros textos', () => {
  it('os rascunhos prontos, com o manual; nunca quem falta o quê', () => {
    const p = { manual: linha('Manual de boas práticas', 'rascunho'), lista: [linha('Limpeza da cozinha', 'rascunho'), linha('Controle de pragas', 'pergunta'), linha('Caixa-d\'água', 'ok')] };
    expect(osRascunhos(p, 'Loja Norte')).toBe(
      'Prontos para você ler, na Loja Norte:\n• Manual de boas práticas\n• Limpeza da cozinha\n\nEu montei com o que a loja informou, para você conferir. Ler e assinar é na tela, com o seu PIN.',
    );
    expect(osRascunhos({ manual: linha('Manual', 'ok'), lista: [] }, 'Shopping Sul')).toBe('Nenhum rascunho espera por você na loja Shopping Sul agora. O que ainda falta está em Checklist & registros › Equipe e procedimentos.');
  });

  it('as outras etiquetas, com o prazo de cada uma', () => {
    expect(asOutrasEtiquetas([])).toBe('Nenhuma outra etiqueta passa do máximo agora.');
    expect(asOutrasEtiquetas([prazo()])).toBe(
      'Também passa do máximo:\n• Feijão pronto. Hoje, 4 dias. O máximo será 3, a partir de 01/02.\n\nPara mudar uma, me diga qual. Ou mude em Estoque › Etiquetas, em "Conferir os prazos".',
    );
    expect(asOutrasEtiquetas([prazo(), prazo({ uso: 'aberto', nome: 'Molho da casa' })])).toMatch(/^Também passam do máximo:\n• Feijão pronto\. .*\n• Molho da casa, depois de aberto\. /);
  });

  it('os pratos que passaram de três: os nomes deles, até seis', () => {
    expect(osOutrosPratos(['Suco'])).toBe('Falta um prato deste pedido: "Suco". Me diga qual você quer tirar, ou escolha em Atendimento, no caso do cliente.');
    expect(osOutrosPratos(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toMatch(/^Faltam 7 pratos deste pedido: "a", "b", "c", "d", "e" e "f" e outros\. /);
  });

  it('o caso que já fechou começa dizendo isso, e o que fica guardado não leva o nome de ninguém', () => {
    const caso = (aberto: boolean): any => ({
      aberto, faixa: { titulo: 'O robô saiu da conversa', texto: 'Desde as 10:12.' }, juntei: [{ rotulo: 'Quem estava na cozinha', linhas: ['Ana e Téo'], nota: null }], fazer: [], voltar: null,
      vigilancia: { cidade: 'Campinas', telefone: null, fonte: null },
    });
    expect(oQueJuntei(caso(true))).toMatch(/^\*O robô saiu da conversa\*/);
    expect(oQueJuntei(caso(false))).toMatch(/^Este caso já foi fechado em Atendimento\.\n\n\*O robô/);
    expect(oQueJuntei(caso(true))).toContain('Ana e Téo');
    expect(NA_MEMORIA_DO_CASO).toMatch(/cozinha_e_alimentos.*passou_mal/);
  });
});

it('nenhum texto dá a comida por boa nem por ruim; com nomes compridos, todos cabem na mensagem que leva botão ou link', () => {
  const muitos = Array.from({ length: 30 }, (_, i) => `${COMPRIDO} ${i}`);
  const comLink = [
    osPratosDoRecolhido({ nome: COMPRIDO, marca: COMPRIDO, onde: { pratos: muitos.map((n) => prato(n)), complementos: muitos } }, true),
    osRascunhos({ manual: linha(COMPRIDO, 'rascunho'), lista: muitos.map((n) => linha(n, 'rascunho')) }, COMPRIDO),
    asOutrasEtiquetas(muitos.map((nome) => prazo({ nome, uso: 'aberto', texto: `${COMPRIDO}. ${COMPRIDO}.` }))),
    oQueFaltaNaLoja(COMPRIDO), ondeInformarOPrato(COMPRIDO),
  ];
  for (const t of comLink) expect([t.slice(0, 40), t.length <= CABE, t.length]).toEqual([t.slice(0, 40), true, t.length]);
  const soltos = [osOutrosPratos(muitos), PRATOS_JA_FORA, QUAL_FOI_O_PRATO, QUEM_CONFERIA_SAIU, NAO_E_MAIS_SEU, ENQUANTO_ISSO, T.emAndamento, osRascunhos({ manual: linha('m', 'ok'), lista: [] }, 'x'), asOutrasEtiquetas([])];
  for (const t of [...comLink, ...soltos]) expect([t.slice(0, 40), oQueNaoPodeDizer(t)]).toEqual([t.slice(0, 40), []]);
});
