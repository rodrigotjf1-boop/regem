import { perfilPadrao } from '../../auth/permissoes';
import { TIPOS_DE_EQUIPAMENTO } from '../cozinha/cozinha-contas';
import { O_QUE_CONFERIR } from '../cozinha/cozinha-textos';
import { oQueNaoPodeDizer, semAsExcecoes } from '../seguranca-alimentos/textos-proibidos.teste-spec';
import { ACOES, conferirAcao, sigaDaAcao, TEXTOS_DAS_ACOES } from './mister-acoes';
import {
  ACOES_DA_COZINHA, apresentacaoDaCozinha, ATE_CONFERIR, canaisNaMensagem, comecouACozinha, comODestino, conferirCozinha, CORPO_COM_BOTAO_MAX, DEFINICOES_DA_COZINHA, doEquipamento, E_A_COMIDA,
  comOsBotoesDaComida, ehAcaoDaCozinha, fraseDaComida, fraseDaMedida, fraseDaRetirada, motivoDaRecusaDaCozinha, noEquipamento, oEquipamento, ondeConferirNaCozinha, perguntaDaCozinha, prontaAComida,
  prontaAConferencia, prontaAMedida, prontoOCurso, prontoOPrazo, prontoParaTirar, recusadaNaCozinha, sigaDaCozinha, SO_DE_QUEM_MEDIU, tarefaDoLote,
  TEXTOS_DA_COZINHA_NO_MISTER as T, titulosDosBotoes, type AcaoDaCozinha, type PedidoDaCozinha, type PratoParaTirar,
} from './mister-acoes-cozinha';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import { podeAprender } from './mister-aprendizado';
import { areaDoProcedimento } from './mister-areas';
import { lerPassos } from './mister-plano';
import { textoDoDesfecho } from './mister-procedimentos';

const LOJA = { id: 'loja-1', nome: 'Loja Centro' };
const pede = (acao: AcaoDaCozinha, en: Record<string, unknown>) => {
  const r = conferirCozinha(acao, en);
  if ('erro' in r) throw new Error(r.erro);
  return r.parametros;
};
const erro = (acao: AcaoDaCozinha, en: Record<string, unknown>): string => {
  const r = conferirCozinha(acao, en);
  if (!('erro' in r)) throw new Error('passou');
  return r.erro;
};

describe('o pedido da IA', () => {
  it('as seis são de botão, cada uma com a permissão da tela; a medida vale 10 minutos', () => {
    expect(ACOES_DA_COZINHA.map((a) => [a, DEFINICOES_DA_COZINHA[a].nivel, DEFINICOES_DA_COZINHA[a].permissao])).toEqual([
      ['anotar_medida', 'botao', 'checklist'], ['comida_da_medida', 'botao', 'checklist'], ['mudar_prazo_da_etiqueta', 'botao', 'estoque'],
      ['pedir_conferencia_do_lote', 'botao', 'checklist'], ['tirar_de_venda', 'botao', 'fora_de_venda'], ['mandar_curso', 'botao', 'checklist'],
    ]);
    expect(DEFINICOES_DA_COZINHA.anotar_medida.prazoMin).toBe(10);
    expect(DEFINICOES_DA_COZINHA.mudar_prazo_da_etiqueta.crud).toBe('editar');
    expect(SO_DE_QUEM_MEDIU).toEqual(['anotar_medida', 'comida_da_medida']);
    expect(ehAcaoDaCozinha('voltar_a_vender')).toBe(false);
  });

  it('a medida pede o equipamento e o número, e fica com o que a IA escreveu', () => {
    expect(erro('anotar_medida', {})).toBe(T.digaOEquipamento);
    expect(erro('anotar_medida', { equipamentoDaCozinha: ' ' })).toBe(T.digaOEquipamento);
    expect(erro('anotar_medida', { equipamentoDaCozinha: 'freezer da batata', grauMedido: '' })).toBe(T.pecaONumero);
    expect(erro('anotar_medida', { equipamentoDaCozinha: 'freezer', grauMedido: 'frio' })).toContain('só o número que está no visor');
    expect(erro('anotar_medida', { equipamentoDaCozinha: 'freezer', grauMedido: '900' })).toContain('Confira o número');
    expect(pede('anotar_medida', { equipamentoDaCozinha: ' freezer da  batata ', grauMedido: '-18,4', grauConfirmado: '' })).toEqual({ acao: 'anotar_medida', equipamento: 'freezer da batata', grau: '-18,4', confirmado: false });
    expect(pede('anotar_medida', { equipamentoDaCozinha: 'freezer', grauMedido: -18.4, grauConfirmado: true })).toMatchObject({ grau: '-18.4', confirmado: true });
  });

  it('a comida pede a nota da pessoa ou o destino; o destino de fora da lista é "não disse"', () => {
    expect(erro('comida_da_medida', { equipamentoDaCozinha: 'geladeira' })).toBe(T.pecaANota);
    expect(erro('comida_da_medida', { oQueFoiFeito: '', destinoDaComida: 'jogar fora' })).toBe(T.pecaANota);
    expect(pede('comida_da_medida', { oQueFoiFeito: 'a porta tava aberta, fechei', destinoDaComida: '' })).toEqual({ acao: 'comida_da_medida', equipamento: null, nota: 'a porta tava aberta, fechei', destino: null });
    expect(pede('comida_da_medida', { destinoDaComida: 'separei' })).toMatchObject({ nota: null, destino: 'separei' });
    expect(pede('comida_da_medida', { oQueFoiFeito: 'x'.repeat(500) })).toMatchObject({ nota: 'x'.repeat(200) });
  });

  it('o prazo da etiqueta não aceita número: só o nome', () => {
    expect(erro('mudar_prazo_da_etiqueta', { prazoNovo: 10 })).toBe(T.digaAEtiqueta);
    expect(pede('mudar_prazo_da_etiqueta', { etiquetaDoPrazo: 'arroz cozido', prazoNovo: 10 })).toEqual({ acao: 'mudar_prazo_da_etiqueta', nome: 'arroz cozido' });
  });

  it('o lote aceita sem o produto e sem o nome: o serviço acha, ou pergunta', () => {
    expect(pede('pedir_conferencia_do_lote', {})).toEqual({ acao: 'pedir_conferencia_do_lote', produto: null, quem: null });
    expect(pede('pedir_conferencia_do_lote', { produtoRecolhido: 'pimenta', quemConfere: 'Marina' })).toMatchObject({ produto: 'pimenta', quem: 'Marina' });
  });

  it('tirar de venda pede um prato; o motivo que falta é o do produto recolhido dito, ou nenhum', () => {
    expect(erro('tirar_de_venda', { porCausaDe: 'passou_mal' })).toBe(T.digaOPrato);
    expect(pede('tirar_de_venda', { pratoParaTirar: 'x-bacon', porCausaDe: 'passou_mal' })).toMatchObject({ porCausaDe: 'passou_mal', recolhido: null });
    expect(pede('tirar_de_venda', { pratoParaTirar: 'x-bacon', porCausaDe: '' })).toMatchObject({ porCausaDe: 'a_mao' });
    expect(pede('tirar_de_venda', { pratoParaTirar: 'x-bacon', produtoRecolhido: 'pimenta' })).toMatchObject({ porCausaDe: 'recolhido', recolhido: 'pimenta', todas: false });
    expect(pede('tirar_de_venda', { pratoParaTirar: 'x-bacon', emTodasAsLojas: true })).toMatchObject({ porCausaDe: 'a_mao', todas: true });
    expect(pede('tirar_de_venda', { pratoParaTirar: 'x-bacon', emTodasAsLojas: 'sim' })).toMatchObject({ todas: false });
  });

  it('o curso aceita sem nomes e sem dia; o dia que não existe volta à pessoa', () => {
    expect(pede('mandar_curso', { pessoasDoCurso: ['', ' Bia ', 7], prazoDoCurso: '' })).toEqual({ acao: 'mandar_curso', pessoas: ['Bia'], prazo: null });
    expect(erro('mandar_curso', { prazoDoCurso: '2027-02-30' })).toBe(T.prazoDoCurso);
    expect(pede('mandar_curso', { prazoDoCurso: '2027-01-29' })).toMatchObject({ pessoas: [], prazo: '2027-01-29' });
  });
});

describe('a porta das ações', () => {
  const doPerfil = (mais: Record<string, unknown>) => {
    const p = { ...perfilPadrao('gerente').permissoes, checklist: false, pedidos: false, loja: false, estoque: { ver: false, criar: false, editar: false, excluir: false }, ...mais };
    return (acao: AcaoDaCozinha) => recusaPeloPerfil({ nivel: 'gerente', verValores: true, presa: LOJA.id, permissoes: p as any }, acao)?.erro ?? null;
  };
  const soVe = { ver: true, criar: false, editar: false, excluir: false };

  it('as seis entram com a definição daqui, a conferência daqui e o recado à IA; nenhuma entra num plano nem vira exemplo', () => {
    for (const a of ACOES_DA_COZINHA) {
      expect(ACOES[a]).toBe(DEFINICOES_DA_COZINHA[a]);
      expect(sigaDaAcao(a)).toBe(sigaDaCozinha(a));
      expect([a, podeAprender(a), areaDoProcedimento(a)]).toEqual([a, false, 'Segurança dos alimentos']);
      expect(lerPassos([{ acao: 'criar_tarefa' }, { acao: a }])).toEqual({ erro: expect.stringMatching(/^Passo 2: a segurança dos alimentos vai num pedido à parte/) });
    }
    expect(conferirAcao('anotar_medida', {})).toEqual({ erro: T.digaOEquipamento });
    expect(conferirAcao('tirar_de_venda', { pratoParaTirar: 'x-bacon' })).toMatchObject({ parametros: { acao: 'tirar_de_venda', prato: 'x-bacon' } });
    // Voltar a vender e assinar são da tela, com o PIN.
    for (const a of ['voltar_a_vender', 'assinar_procedimento']) expect(conferirAcao(a, {})).toEqual({ erro: expect.stringContaining('Essa ação não existe') });
  });

  it('o perfil é o da tela, e a recusa diz o que falta', () => {
    const semNada = doPerfil({});
    expect(ACOES_DA_COZINHA.map(semNada)).toEqual([
      TEXTOS_DAS_ACOES.semPermissaoChecklist, TEXTOS_DAS_ACOES.semPermissaoChecklist, T.semPermissaoDoPrazo, TEXTOS_DAS_ACOES.semPermissaoChecklist, T.semPermissaoDeTirar, TEXTOS_DAS_ACOES.semPermissaoChecklist,
    ]);
    // Quem só vê o Estoque não muda prazo nem tira de venda.
    expect([doPerfil({ estoque: soVe })('mudar_prazo_da_etiqueta'), doPerfil({ estoque: soVe })('tirar_de_venda')]).toEqual([T.semPermissaoDoPrazo, T.semPermissaoDeTirar]);
    // Qualquer uma das áreas da rota da tela tira de venda.
    for (const area of [{ pedidos: true }, { loja: true }, { checklist: true }, { estoque: { ...soVe, editar: true } }]) expect([area, doPerfil(area)('tirar_de_venda')]).toEqual([area, null]);
    expect(ACOES_DA_COZINHA.map((a) => recusaPeloPerfil({ nivel: 'gerente', verValores: false, permissoes: perfilPadrao('gerente').permissoes }, a))).toEqual(ACOES_DA_COZINHA.map(() => null));
    expect(ACOES_DA_COZINHA.map((a) => recusaPeloPerfil({ nivel: 'presidente', verValores: false, permissoes: null }, a))).toEqual(ACOES_DA_COZINHA.map(() => null));
  });
});

describe('o equipamento no meio da frase', () => {
  it('leva o artigo do nome; o nome inventado vai entre aspas', () => {
    expect([oEquipamento('Geladeira dos molhos'), noEquipamento('Freezer da batata'), doEquipamento('Câmara fria')]).toEqual(['a geladeira dos molhos', 'no freezer da batata', 'da câmara fria']);
    expect([oEquipamento('Fria 2'), noEquipamento('Fria 2'), doEquipamento('Fria 2')]).toEqual(['"Fria 2"', 'em "Fria 2"', 'de "Fria 2"']);
  });
});

const prato = (campos: Partial<PratoParaTirar> = {}): PratoParaTirar => ({
  prato: { id: 'p1', nome: 'X-bacon especial' }, origem: 'caso', origemId: 'c1', todas: false, lojas: [{ id: 'loja-1', nome: 'Loja Centro' }], combos: ['Combo da casa'], pedidos: 2, aviso: null,
  canais: [
    { canal: 'balcao', nome: 'Balcão e mesas', situacao: 'sai', frase: 'Sai agora.' }, { canal: 'cardapio', nome: 'Cardápio digital', situacao: 'sai', frase: 'Sai agora.' },
    { canal: 'ifood', nome: 'iFood', situacao: 'sai', frase: 'O Regem pausa lá sozinho.' }, { canal: '99food', nome: '99', situacao: 'falta', frase: 'O Regem não pausa na 99 nesta loja. Se o prato estiver lá, pause no app da 99.' },
  ],
  ...campos,
});

describe('o que a mensagem mostra', () => {
  const mensagem = (p: PedidoDaCozinha): string => perguntaDaCozinha(p.parametros.acao as AcaoDaCozinha, p.resumo, DEFINICOES_DA_COZINHA[p.parametros.acao as AcaoDaCozinha].prazoMin, p.parametros);

  it('a medida da foto e a da fala, dentro e fora da faixa', () => {
    const base = { equipamento: { id: 'e1', nome: 'Freezer da batata', tipo: 'gelo' as const }, valor: -18.4, em: 1, hora: '10:48', fora: null };
    expect(mensagem(prontaAMedida(LOJA, { ...base, daFoto: true }))).toBe('Li −18,4 °C no freezer da batata, às 10:48.\n\nÉ isso? A pergunta vale por 10 minutos.');
    const fora = prontaAMedida(LOJA, { ...base, equipamento: { id: 'e2', nome: 'Geladeira dos molhos', tipo: 'frio' }, valor: 8.2, daFoto: false, fora: 'Até 4 °C' });
    expect(mensagem(fora)).toBe('Anotar 8,2 °C na geladeira dos molhos, às 10:48.\nFica fora da faixa: tem de ficar até 4 °C.\n\nÉ isso? A pergunta vale por 10 minutos.');
    expect(fora).toMatchObject({ unidadeId: 'loja-1', alvo: 'medida:e2', parametros: { equipamentoId: 'e2', valor: 8.2, em: 1, hora: '10:48' } });
  });

  it('o que foi feito com a comida: sem o destino, a pergunta é dela; com ele, "é isso?"', () => {
    const c = { equipamento: { id: 'e2', nome: 'Geladeira dos molhos' }, medidaId: 'm1', nota: 'a porta tava aberta, fechei' };
    expect(mensagem(prontaAComida(LOJA, { ...c, destino: null }))).toBe(`Vou anotar, da geladeira dos molhos: "a porta tava aberta, fechei".\n\n${E_A_COMIDA} A pergunta vale por 12 horas.`);
    expect(mensagem(prontaAComida(LOJA, { ...c, destino: 'separei' }))).toBe(
      'Vou anotar, da geladeira dos molhos: "a porta tava aberta, fechei".\nA comida que estava dentro: separei.\n\nÉ isso? A pergunta vale por 12 horas.',
    );
    expect(prontaAComida(LOJA, { ...c, nota: null, destino: 'segue' }).resumo).toBe('Vou anotar, da geladeira dos molhos.\nA comida que estava dentro: segue em uso.');
  });

  it('o toque num dos três botões deixa a proposta igual à que já nasceu com o destino', () => {
    const c = { equipamento: { id: 'e2', nome: 'Geladeira dos molhos' }, medidaId: 'm1', nota: 'fechei' };
    expect({ ...prontaAComida(LOJA, { ...c, destino: null }).parametros, ...comODestino('separei') }).toEqual(prontaAComida(LOJA, { ...c, destino: 'separei' }).parametros);
  });

  it('o prazo da etiqueta diz de quanto para quanto, o limite e que as coladas não mudam', () => {
    const itens = [{ fonte: 'ficha' as const, id: 'f1', uso: 'fechado' as const, de: 5, para: 3 }];
    const p = prontoOPrazo('Arroz cozido', itens, 'O máximo em São Paulo, a até 4 °C', true, 'loja-1');
    expect(p.resumo).toBe('Mudar a etiqueta de "Arroz cozido" de 5 dias para 3 dias.\nO máximo em São Paulo, a até 4 °C.\nVale para as próximas etiquetas. As que já estão coladas não mudam sozinhas. Muda em todas as lojas.');
    expect(p.unidadeId).toBeNull();
    expect(p.parametros.lojaId).toBe('loja-1');
    expect(prontoOPrazo('Molho', [...itens, { fonte: 'ficha', id: 'f1', uso: 'aberto', de: 4, para: 1 }], null, false, null).resumo).toBe(
      'Mudar a etiqueta de "Molho".\nFechado: de 5 dias para 3 dias.\nDepois de aberto: de 4 dias para 1 dia.\nVale para as próximas etiquetas. As que já estão coladas não mudam sozinhas.',
    );
  });

  it('a conferência do lote diz a quem, o que sobrou e que o destino é do fabricante', () => {
    const p = prontaAConferencia(LOJA, { recolhido: { id: 'r1', nome: 'Pimenta-do-reino moída', marca: 'Sabor da Serra', naLoja: 'Sobram 3 potes' }, pessoa: { id: 'c1', nome: 'Marina', funcaoId: 'f1', hoje: true } });
    expect(p.resumo).toBe(`Pedir para Marina separar e conferir o lote: pimenta-do-reino moída Sabor da Serra.\nSobram 3 potes. Vira uma tarefa de hoje, na Loja Centro.\n${ATE_CONFERIR}`);
    expect(tarefaDoLote('pimenta-do-reino moída Sabor da Serra').titulo).toBe('Separar e conferir o lote: pimenta-do-reino moída Sabor da Serra');
    expect(tarefaDoLote('x'.repeat(300)).titulo.length).toBe(120);
  });

  it('tirar de venda diz onde sai sozinho, onde falta alguém, os combos, os pedidos e como volta', () => {
    expect(prontoParaTirar(prato()).resumo).toBe(
      [
        'Tirar "X-bacon especial" de venda na Loja Centro.', 'Sai de: balcão e mesas; cardápio digital.', 'iFood: O Regem pausa lá sozinho.',
        '99: O Regem não pausa na 99 nesta loja. Se o prato estiver lá, pause no app da 99.', 'Saem junto: Combo da casa.',
        '2 pedidos já feitos levam este prato. Nenhum é cancelado: quem decide sobre cada um é você.', 'Para voltar a vender, só na tela, com o PIN: Cadastros › Cardápio.',
      ].join('\n'),
    );
    const duas = prontoParaTirar(prato({ lojas: [{ id: 'a', nome: 'Centro' }, { id: 'b', nome: 'Norte' }], pedidos: 0, combos: [], aviso: 'O caso não diz de que loja é: o prato sai de venda em todas as lojas.' }));
    expect(duas.resumo).toContain('Tirar "X-bacon especial" de venda em todas as lojas.\nO caso não diz de que loja é');
    expect(duas.resumo).toContain('Nenhum pedido aberto leva este prato.');
    expect(duas.unidadeId).toBeNull();
    // À mão, a loja vai junto: sem ela, a gravação seria na loja em uso.
    expect(prontoParaTirar(prato({ origem: 'a_mao', origemId: null })).parametros).toMatchObject({ origem: 'a_mao', lojaId: 'loja-1' });
    expect(prontoParaTirar(prato()).parametros).toMatchObject({ origem: 'caso', origemId: 'c1', lojaId: null });
    expect(prontoParaTirar(prato({ origem: 'a_mao', origemId: null, todas: true, lojas: [{ id: 'a', nome: 'Centro' }, { id: 'b', nome: 'Norte' }] })).parametros).toMatchObject({ lojaId: null, todas: true });
  });

  it('o curso diz para quem e até quando', () => {
    const p = prontoOCurso(LOJA, { pessoas: [{ id: '1', nome: 'Diego' }, { id: '2', nome: 'Luana' }, { id: '3', nome: 'Igor' }], onde: 'https://curso.exemplo', prazo: '2027-01-29' }, '2027-01-19');
    expect(p.resumo).toBe('Mandar o curso para Diego, Luana e Igor.\nAparece em Tarefas, no turno de cada pessoa, com o endereço do curso. O prazo é até sexta, 29/01.');
    expect(p.parametros).toMatchObject({ pessoas: ['1', '2', '3'], onde: 'https://curso.exemplo', prazo: '2027-01-29' });
  });

  it('cabe no corpo da mensagem com botão, com a pergunta inteira, mesmo com os nomes mais compridos', () => {
    const comprido = 'Nome comprido de verdade '.repeat(8);
    const cheio = prontoParaTirar(
      prato({
        prato: { id: 'p1', nome: comprido }, lojas: [{ id: 'a', nome: comprido }], combos: Array.from({ length: 30 }, () => comprido), pedidos: 99, aviso: comprido,
        canais: Array.from({ length: 7 }, () => ({ canal: 'outro' as const, nome: 'Outro aplicativo', situacao: 'falta' as const, frase: `Pause no aplicativo. ${comprido}` })),
      }),
    );
    const m = mensagem(cheio);
    expect(m.length).toBeLessThanOrEqual(CORPO_COM_BOTAO_MAX);
    expect(m.endsWith('Tiro de venda? A pergunta vale por 60 minutos.')).toBe(true);
    const pessoas = Array.from({ length: 40 }, (_, i) => ({ id: String(i), nome: `${comprido}${i}` }));
    expect(mensagem(prontoOCurso(LOJA, { pessoas, onde: 'x', prazo: '2027-01-29' }, '2027-01-19')).length).toBeLessThanOrEqual(CORPO_COM_BOTAO_MAX);
  });
});

describe('os botões e o cartão da tela', () => {
  it('os títulos cabem em 20 letras, com o nome e o número quando cabem', () => {
    expect(titulosDosBotoes('anotar_medida', {})).toEqual({ autorizar: 'É isso', naoAgora: 'Corrigir' });
    expect(titulosDosBotoes('mudar_prazo_da_etiqueta', { itens: [{ para: 3 }, { para: 3 }] }).autorizar).toBe('Mudar para 3 dias');
    expect(titulosDosBotoes('mudar_prazo_da_etiqueta', { itens: [{ para: 3 }, { para: 1 }] }).autorizar).toBe('Mudar os prazos');
    expect(titulosDosBotoes('pedir_conferencia_do_lote', { pessoa: 'Marina Souza' }).autorizar).toBe('Pedir para Marina');
    expect(titulosDosBotoes('pedir_conferencia_do_lote', { pessoa: 'Maximiliano' }).autorizar).toBe('Pedir a conferência');
    expect(titulosDosBotoes('pedir_conferencia_do_lote', undefined).autorizar).toBe('Pedir a conferência');
    for (const a of ACOES_DA_COZINHA)
      for (const t of Object.values(titulosDosBotoes(a, { itens: [{ para: 3650 }], pessoa: 'Maximiliano da Silva' }))) expect([a, t, t.length <= 20]).toEqual([a, t, true]);
  });

  it('o cartão mostra o que a proposta guardou; sem o destino, guarda só a nota', () => {
    const medida = prontaAMedida(LOJA, { equipamento: { id: 'e1', nome: 'Freezer da batata', tipo: 'gelo' }, valor: -18.4, em: 1, hora: '10:48', daFoto: true, fora: null });
    expect(apresentacaoDaCozinha({ procedimento: 'anotar_medida', parametros: medida.parametros })).toEqual({
      titulo: 'Anotar −18,4 °C no freezer da batata, às 10:48?', itens: [], detalhe: null,
    });
    const daComida = (nota: string | null, destino: 'separei' | null) =>
      apresentacaoDaCozinha({ procedimento: 'comida_da_medida', parametros: prontaAComida(LOJA, { equipamento: { id: 'e2', nome: 'Geladeira dos molhos' }, medidaId: 'm1', nota, destino }).parametros });
    // Sem o destino, os três botões perguntam; sem a nota também, não há o que anotar ainda.
    expect(daComida('fechei', null)).toEqual({ titulo: 'Anotar, da geladeira dos molhos: "fechei"?', itens: [], detalhe: E_A_COMIDA });
    expect(daComida(null, null)).toEqual({ titulo: 'A geladeira dos molhos saiu da faixa.', itens: [], detalhe: E_A_COMIDA });
    expect(daComida('fechei', 'separei')).toEqual({ titulo: 'Anotar, da geladeira dos molhos: "fechei"?', itens: ['A comida que estava dentro: separei.'], detalhe: null });
    expect(apresentacaoDaCozinha({ procedimento: 'tirar_de_venda', parametros: prontoParaTirar(prato()).parametros })).toMatchObject({ titulo: 'Tirar "X-bacon especial" de venda na Loja Centro?' });
    expect(apresentacaoDaCozinha({ procedimento: 'criar_tarefa', parametros: { titulo: 'x', linhas: [] } })).toBeNull();
    expect(apresentacaoDaCozinha({ procedimento: 'mandar_curso', parametros: {} })).toBeNull();
  });
});

describe('o que foi feito', () => {
  it('a medida na faixa e fora dela', () => {
    const m = { equipamento: 'Geladeira dos molhos', valor: 8.2, hora: '10:48' };
    expect(fraseDaMedida({ ...m, valor: 3.8, fora: null })).toBe('Anotado: 3,8 °C na geladeira dos molhos, às 10:48. Está na faixa.');
    expect(fraseDaMedida({ ...m, fora: { detalhe: 'Medir de novo às 11:18', conferir: ['A porta fecha até o fim?', 'A borracha está inteira?'], regra: 'A regra nacional não diz o que fazer.' } })).toBe(
      'Anotado: 8,2 °C na geladeira dos molhos, às 10:48, fora da faixa. Medir de novo às 11:18.\nConfira: a porta fecha até o fim? a borracha está inteira?\nA regra nacional não diz o que fazer.',
    );
  });

  it('com a pergunta da comida e o "Feito às", cabe no corpo da mensagem com botão em todo tipo de equipamento', () => {
    for (const tipo of TIPOS_DE_EQUIPAMENTO) {
      const fora = { detalhe: `Medir de novo às 11:18. É a 14ª vez neste mês. ${'x'.repeat(120)}`, conferir: O_QUE_CONFERIR[tipo], regra: 'y'.repeat(240) };
      const m = textoDoDesfecho(true, comOsBotoesDaComida(fraseDaMedida({ equipamento: 'Geladeira '.repeat(12), valor: -118.5, hora: '10:48', fora })), '10:48');
      expect([tipo, m.length <= CORPO_COM_BOTAO_MAX, m.endsWith(E_A_COMIDA)]).toEqual([tipo, true, true]);
    }
  });

  it('a comida, a retirada e o motivo exato da recusa', () => {
    expect(fraseDaComida('Geladeira dos molhos', 'fechei', 'separei')).toBe('Anotado, da geladeira dos molhos: "fechei". A comida que estava dentro: separei.');
    expect(fraseDaComida('Fria 2', null, 'segue')).toBe('Anotado, de "Fria 2". A comida que estava dentro: segue em uso.');
    const canais = [{ canal: 'balcao' as const, nome: 'Balcão', situacao: 'sai' as const, frase: 'Saiu.' }, { canal: 'ifood' as const, nome: 'iFood', situacao: 'caminho' as const, frase: 'Mandei pausar.' }];
    // A frase da tela já traz quantos pedidos levam o prato: aqui o número não se repete.
    const frase = 'Fora de venda no que o Regem controla na hora. Falta confirmar: iFood. 1 pedido em aberto leva este prato.';
    expect(fraseDaRetirada('X-bacon especial', { frase, canais, pedidos: 1 })).toBe(
      '"X-bacon especial": fora de venda no que o Regem controla na hora. Falta confirmar: iFood. 1 pedido em aberto leva este prato.\nSaiu de: balcão.\niFood: Mandei pausar.\n' +
        'Nenhum pedido foi cancelado: quem decide sobre cada um é você.\nPara voltar a vender, só na tela, com o PIN: Cadastros › Cardápio.',
    );
    expect(fraseDaRetirada('X-bacon especial', { frase, canais, pedidos: 0 })).not.toContain('Nenhum pedido');
    expect(canaisNaMensagem([])).toEqual([]);
    expect(motivoDaRecusaDaCozinha({ message: 'Este equipamento saiu de uso.', code: 'FORA_DE_USO' })).toBe('este equipamento saiu de uso');
    expect(motivoDaRecusaDaCozinha({ message: 'x', code: 'MUDOU' })).toContain('mudou depois da mensagem');
  });
});

it('nenhum texto daqui diz o que ninguém pode dizer, e cada ação tem o lugar da tela, o começo, o "não" e o recado à IA', () => {
  const textos = ACOES_DA_COZINHA.flatMap((a) => [ondeConferirNaCozinha(a), comecouACozinha(a), recusadaNaCozinha(a), sigaDaCozinha(a), T.semBotao(a), DEFINICOES_DA_COZINHA[a].nome]);
  expect(textos.every((t) => t.length > 5)).toBe(true);
  const fixos = Object.values(T).map((v) => (typeof v === 'string' ? v : (v as (...a: any[]) => string)(['Bia', 'Téo'] as any, ['Bia'] as any)));
  for (const t of [...textos, ...fixos, ATE_CONFERIR, E_A_COMIDA]) expect([t, oQueNaoPodeDizer(semAsExcecoes(t))]).toEqual([t, []]);
});
