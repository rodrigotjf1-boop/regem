import {
  CANAIS_DE_FORA,
  PIN_TENTATIVAS,
  PROCEDIMENTOS,
  TEXTOS_DA_PROPOSTA,
  TEXTOS_DO_CANCELAMENTO,
  TEXTOS_DO_LINK,
  TEXTOS_DO_REINICIO,
  VERSAO_QUE_REINICIA_A_IMPRESSAO,
  apresentacaoDaProposta,
  apresentacaoDoCancelamento,
  nomeCurtoDoCliente,
  botoesDaProposta,
  caminhoDoLink,
  desfechoDoTeste,
  ehCodigoDoLink,
  ehPinValido,
  estadoDoLink,
  idDoBotao,
  lerBotao,
  perguntaDaProposta,
  propostaDoAviso,
  reinicioServe,
  resultadoDaConsulta,
  servidorDoAviso,
  tentativasQueRestam,
  textoDoDesfecho,
} from './mister-procedimentos';
import { ACOES, ACOES_DO_MISTER, ehAcaoDoMister } from './mister-acoes';
import { ehAcaoDaFiscalizacao } from './mister-acoes-fiscalizacao';
import { ehAcaoDosPrazos } from './mister-acoes-prazos';
import { ehAcaoDoAcidente } from './mister-acoes-saude';
import { ehAcaoDoPacote } from './mister-acoes-pacote';
import { ehAcaoDaRetirada, TEXTOS_DA_RETIRADA } from './mister-acoes-retirada';
import { ACOES_DE_CAMPANHA_E_VAGA, ehDeCampanhaOuVaga, TEXTOS_DE_CAMPANHA_E_VAGA } from './mister-acoes-campanhas-vagas';
import { ehAcaoDosAplicativos } from './mister-acoes-aplicativos';
import { ehAcaoDoSalao } from './mister-acoes-salao';
import { ehAcaoDaReputacao } from './mister-acoes-reputacao';
import { ehAcaoDaPeca } from './pecas/pecas';

// O catálogo das propostas do Mister (F4.1): puro. O banco, o toque e a execução pelos serviços das telas estão em
// `mister-pg.teste-spec.ts` (rodado pela `ia/ia-empresa-pg.spec.ts`).

const NOTA = '0e1b9a54-7f3a-4c2d-9b8e-1a2b3c4d5e6f';
/**
 * Segurança dos alimentos (S5): a medida é de agora, e vale os 10 minutos de sempre. O que o Regem confere de novo na hora de gravar espera mais:
 * o que foi feito com a comida, o lote e o curso, o turno; o prazo da etiqueta e o prato, uma hora.
 */
const DA_COZINHA: Record<string, number> = { anotar_medida: 10, comida_da_medida: 12 * 60, pedir_conferencia_do_lote: 12 * 60, mandar_curso: 12 * 60, mudar_prazo_da_etiqueta: 60, tirar_de_venda: 60 };

describe('o catálogo das propostas do Mister', () => {
  it('os de botão valem 10 minutos e nascem de um aviso; o cancelamento é de PIN, vale 15 minutos e nasce da pergunta', () => {
    for (const p of Object.values(PROCEDIMENTOS)) {
      // M6d: a sessão com PIN também é de PIN, vale 15 minutos e nasce da conversa.
      // Versão 10, C5: ligar o PIN falado também (o PIN digitado uma vez, pela página).
      // Prazos das pessoas (D5): o toque vale 10 minutos, o PIN 15, e o comprovante da rescisão espera 72 horas (`mister-acoes-prazos.spec.ts`).
      // Saúde e segurança (SS4): a ficha de quem se machucou espera 1 hora, porque quem socorre alguém não olha o celular na hora.
      // Quando o fiscal chega (QF4): a visita vale os 10 minutos; o que mexe no papel, 1 hora (`mister-acoes-fiscalizacao.spec.ts`).
      // Pacote do contador (P5): mandar e corrigir são de PIN, 15 minutos; o resto, 10 (`mister-pacote.spec.ts`).
      // Caixa dos próximos dias (CX5): a anotação de uma retirada vale 1 hora, para a pessoa olhar o extrato (`mister-acoes-retirada.spec.ts`).
      // As lojas nos aplicativos (AP5): preço e foto, de PIN, 15 minutos; o resto, 10 (`mister-aplicativos.spec.ts`).
      // Campanhas e vagas (CV5): o texto escrito e o convite valem 1 hora, para a pessoa ler com calma (`mister-acoes-campanhas-vagas.spec.ts`).
      // As avaliações e a desculpa (RC5): publicar e mandar com brinde, de PIN, 15 minutos; o resto, 10 (`mister-reputacao.spec.ts`).
      // As conversas da AG13: cada peça diz o prazo dela (`pecas/pecas.spec.ts`).
      // Regras do salão e treino (ST5): o som, que a hora decide, vale 10 minutos; o resto, 1 hora, para a pessoa ler (`mister-salao.spec.ts`).
      if ([ehAcaoDosPrazos, ehAcaoDoAcidente, ehAcaoDaFiscalizacao, ehAcaoDoPacote, ehAcaoDaRetirada, ehAcaoDosAplicativos, ehAcaoDaReputacao, ehAcaoDoSalao, ehDeCampanhaOuVaga, ehAcaoDaPeca].some((ehDela) => ehDela(p.id))) expect(p).toMatchObject({ nivel: ACOES[p.id].nivel, prazoMin: ACOES[p.id].prazoMin });
      else if (p.id === 'cancelar_pedido' || p.id === 'abrir_sessao' || p.id === 'ligar_pin_falado' || p.id === 'mudar_preco' || p.id === 'mudar_horario' || p.id === 'pagar_conta' || p.id === 'criar_cupom' || p.id === 'lancar_conta' || p.id === 'classificar_banco' || p.id === 'fechar_caixa' || p.id === 'sangria' || p.id === 'pagar_entregador' || p.id === 'incluir_marcacao' || p.id === 'desconsiderar_marcacao' || p.id === 'promocao_do_produto' || p.id === 'repetir_campanha' || p.id === 'confirmar_notas' || p.id === 'nao_conheco_nota' || p.id === 'corrigir_fiscal' || p.id === 'corrigir_confirmados' || p.id === 'aceitar_diferenca' || p.id === 'fechar_conciliacao') expect(p).toMatchObject({ nivel: 'pin', prazoMin: 15, tipoDoAviso: null });
      // Vencimentos (V2): o papel lido pela foto vale 72 horas — a pessoa confere a data com o papel na mão. A certidão e o relatório do Banco Central (G3), também.
      // Fiscal do restaurante: a mensagem ao contador espera o dia inteiro — a pessoa lê com calma antes de mandar.
      else expect(p).toMatchObject({ nivel: 'botao', prazoMin: p.id in DA_COZINHA ? DA_COZINHA[p.id] : p.id === 'criar_imagem' ? 30 : ['guardar_papel', 'guardar_certidao', 'certidao_nao_saiu', 'guardar_lista_do_bc'].includes(p.id) ? 72 * 60 : p.id === 'mandar_ao_contador' ? 24 * 60 : 10 });
      // M6j: as ações da porta `propor_acao` são de botão e nascem da conversa (de quem pediu), não de um aviso.
      if (p.nivel === 'botao') expect(p.tipoDoAviso === null).toBe(ehAcaoDoMister(p.id));
      expect(p.conferirMin).toBeGreaterThan(0);
    }
  });

  it('M6j: as ações entram no catálogo das propostas, com a frase do autorizado e a da recusa sem aviso por trás', () => {
    for (const a of ACOES_DO_MISTER) expect(PROCEDIMENTOS[a]).toMatchObject({ id: a, nivel: ACOES[a].nivel, tipoDoAviso: null, prazoMin: ACOES[a].prazoMin });
    expect(TEXTOS_DA_PROPOSTA.autorizada('pausar_canal')).toBe('Autorizado. Fazendo agora…');
    expect(TEXTOS_DA_PROPOSTA.autorizada('criar_imagem')).toBe('Gerando a imagem. Pode levar até um minuto, e ela chega aqui.');
    expect(TEXTOS_DA_PROPOSTA.autorizada('consultar_nota')).toBe('Autorizado. Consultando a SEFAZ…');
    expect(TEXTOS_DA_PROPOSTA.autorizada('mandar_ao_contador')).toBe('Mandando…');
    expect(TEXTOS_DA_PROPOSTA.autorizada('anotar_retirada')).toBe(TEXTOS_DA_RETIRADA.comecou);
    for (const a of ACOES_DE_CAMPANHA_E_VAGA) expect(TEXTOS_DA_PROPOSTA.autorizada(a)).toBe(TEXTOS_DE_CAMPANHA_E_VAGA.comecou[a]);
    expect((['salao_na_porta', 'salao_som', 'salao_som_baixou', 'salao_perguntar', 'aula_mandar'] as const).map((a) => TEXTOS_DA_PROPOSTA.autorizada(a))).toEqual([
      'Anotando agora…', 'Anotando agora…', 'Anotando agora…', 'Mandando a pergunta agora…', 'Mandando a aula agora…',
    ]);
    expect(Object.keys(DA_COZINHA).map((a) => TEXTOS_DA_PROPOSTA.autorizada(a as any))).toEqual([
      'Anotando agora…', 'Anotando agora…', 'Pedindo agora…', 'Mandando agora…', 'Mudando agora…', 'Tirando de venda agora…',
    ]);
    expect(TEXTOS_DA_PROPOSTA.autorizada('corrigir_fiscal')).toBe('Autorizado. Fazendo agora…');
    expect(TEXTOS_DA_PROPOSTA.recusadaAcao).toBe('Certo, não faço nada.');
  });

  it('o aviso da nota sem resposta pede a consulta da nota da chave; outra chave ou outro tipo, nada', () => {
    expect(propostaDoAviso({ tipo: 'nota_sem_resposta', chave: `nota:${NOTA}` })).toEqual({ procedimento: 'consultar_nota', parametros: { notaId: NOTA } });
    expect(propostaDoAviso({ tipo: 'nota_sem_resposta', chave: 'nota:nao-e-uuid' })).toBeNull();
    expect(propostaDoAviso({ tipo: 'caixa_24h', chave: `caixa:${NOTA}` })).toBeNull();
    expect(propostaDoAviso({ tipo: 'certificado', chave: 'qualquer' })).toBeNull();
  });

  it('o aviso da impressora parada pede a via de teste da impressora e do servidor da chave do vigia', () => {
    expect(propostaDoAviso({ tipo: 'impressora', chave: 'vigia:impressora_parada:srv:abc:impressora:9' })).toEqual({
      procedimento: 'imprimir_teste',
      parametros: { servidorId: 'abc', impressoraId: '9' },
    });
    expect(propostaDoAviso({ tipo: 'impressora', chave: 'vigia:servico_parado:srv:abc' })).toBeNull();
  });

  it('F4.4: com o reinício servindo, a impressora parada pede o reinício do serviço do mesmo servidor (e só a impressora)', () => {
    const chave = `vigia:impressora_parada:srv:${NOTA}:impressora:9`;
    expect(propostaDoAviso({ tipo: 'impressora', chave }, { reinicioServe: true })).toEqual({ procedimento: 'reiniciar_impressao', parametros: { servidorId: NOTA, impressoraId: '9' } });
    expect(propostaDoAviso({ tipo: 'impressora', chave }, { reinicioServe: false })?.procedimento).toBe('imprimir_teste');
    expect(propostaDoAviso({ tipo: 'nota_sem_resposta', chave: `nota:${NOTA}` }, { reinicioServe: true })?.procedimento).toBe('consultar_nota');
    // O servidor da chave, só quando é um id de verdade (a chave vem do vigia; o banco não recebe outra coisa).
    expect(servidorDoAviso({ tipo: 'impressora', chave })).toBe(NOTA);
    expect(servidorDoAviso({ tipo: 'impressora', chave: 'vigia:impressora_parada:srv:abc:impressora:9' })).toBeNull();
    expect(servidorDoAviso({ tipo: 'nota_sem_resposta', chave })).toBeNull();
  });

  it('F4.4: o reinício serve à impressora que parou de responder, com o servidor na versão que sabe reiniciar', () => {
    expect(VERSAO_QUE_REINICIA_A_IMPRESSAO).toBe('1.30.14');
    expect(reinicioServe({ motivo: 'sem_responder', versao: '1.30.14' })).toBe(true);
    expect(reinicioServe({ motivo: null, versao: '1.31.0' })).toBe(true);
    expect(reinicioServe({ motivo: 'sem_responder', versao: '1.30.13' })).toBe(false);
    expect(reinicioServe({ motivo: 'sem_responder', versao: '1.4.20' })).toBe(false);
    // Sem papel, tampa aberta: reiniciar não resolve.
    expect(reinicioServe({ motivo: 'aviso', versao: '1.40.0' })).toBe(false);
    // Sem versão conhecida (ou torta): não.
    expect(reinicioServe({ motivo: 'sem_responder', versao: null })).toBe(false);
    expect(reinicioServe({ motivo: 'sem_responder', versao: 'dev' })).toBe(false);
  });

  it('F4.4: a pergunta e a resposta do reinício (a conversa 5 do protótipo)', () => {
    expect(perguntaDaProposta('reiniciar_impressao')).toBe(
      'Posso reiniciar o serviço de impressão do computador do Regem na loja? Leva uns 20 segundos, e as vias da fila saem em seguida. A pergunta vale por 10 minutos.',
    );
    expect(TEXTOS_DA_PROPOSTA.autorizada('reiniciar_impressao')).toBe('Autorizado. Pedi ao computador do Regem na loja para reiniciar o serviço de impressão; confiro em alguns minutos.');
    expect(TEXTOS_DO_REINICIO.naoReiniciou('o Windows recusou o reinício (Acesso negado). ')).toBe(
      'o computador do Regem na loja não conseguiu reiniciar o serviço de impressão — o Windows recusou o reinício (Acesso negado). Reinicie esse computador; se continuar, fale com o suporte.',
    );
  });

  it('o botão leva a proposta e a escolha; o que não é botão de proposta não é lido', () => {
    expect(idDoBotao(NOTA, true)).toBe(`prop:${NOTA}:sim`);
    expect(lerBotao(`prop:${NOTA}:sim`)).toEqual({ propostaId: NOTA, autorizar: true });
    expect(lerBotao(`prop:${NOTA}:nao`)).toEqual({ propostaId: NOTA, autorizar: false });
    expect(lerBotao(`prop:${NOTA}:talvez`)).toBeNull();
    expect(lerBotao('emp:1')).toBeNull();
    expect(lerBotao(null)).toBeNull();
    expect(botoesDaProposta(NOTA).map((b) => b.titulo)).toEqual(['Autorizar', 'Não agora']);
    // O título do botão cabe no limite da Meta (20 caracteres).
    for (const b of botoesDaProposta(NOTA)) expect(b.titulo.length).toBeLessThanOrEqual(20);
  });

  it('a pergunta diz o que vai ser feito e o prazo', () => {
    expect(perguntaDaProposta('consultar_nota')).toBe('Posso consultar esta nota de novo na SEFAZ? Leva alguns segundos. A pergunta vale por 10 minutos.');
    expect(perguntaDaProposta('imprimir_teste')).toContain('via de teste');
  });

  it('a resposta da SEFAZ vira o desfecho: a situação final é "feito"; a pendente é "não deu"', () => {
    expect(resultadoDaConsulta({ status: 'autorizada', numero: 12 })).toEqual({ feita: true, texto: 'A SEFAZ autorizou a nota nº 12.' });
    expect(resultadoDaConsulta({ status: 'rejeitada', numero: 12, motivo: '539 - Duplicidade' })).toEqual({
      feita: true,
      texto: 'A SEFAZ rejeitou a nota nº 12 (539 - Duplicidade). Veja a nota no Regem para corrigir e emitir de novo.',
    });
    expect(resultadoDaConsulta({ status: 'cancelada' }).texto).toBe('A SEFAZ diz que a nota está cancelada.');
    expect(resultadoDaConsulta({ status: 'pendente' }).feita).toBe(false);
    expect(resultadoDaConsulta({}).feita).toBe(false);
    expect(textoDoDesfecho(true, 'A SEFAZ autorizou a nota nº 12.', '21:03')).toBe('✅ Feito às 21:03. A SEFAZ autorizou a nota nº 12.');
    expect(textoDoDesfecho(false, 'a SEFAZ continua sem responder.', '21:03')).toBe('Não deu: a SEFAZ continua sem responder.');
  });

  it('IMP-R4-09: o teste com ERRO do servidor da loja repassa o motivo na hora — nunca "não pegou o pedido"', () => {
    const agora = Date.parse('2026-12-01T12:00:00Z');
    const noPrazo = '2026-12-01T12:05:00Z';
    const vencido = '2026-12-01T11:55:00Z';
    // O servidor da loja devolveu erro com o motivo (a impressora desativada): "não deu" já, mesmo dentro do prazo.
    expect(
      desfechoDoTeste(
        { executado: false, erroDoTeste: 'não impresso: a impressora Cozinha está desativada — ative em Equipamentos e mande o teste de novo', conferirAte: noPrazo },
        agora,
      ),
    ).toEqual({
      feita: false,
      texto: 'o computador do Regem na loja não imprimiu a via de teste: a impressora Cozinha está desativada — ative em Equipamentos e mande o teste de novo.',
    });
    // Executado e o aviso fechou: feito.
    expect(desfechoDoTeste({ executado: true, aviso: 'resolvido', conferirAte: noPrazo }, agora)?.feita).toBe(true);
    // Ainda esperando: nada.
    expect(desfechoDoTeste({ executado: false, conferirAte: noPrazo }, agora)).toBeNull();
    expect(desfechoDoTeste({ executado: true, aviso: 'aberto', conferirAte: noPrazo }, agora)).toBeNull();
    // Vencido sem erro: o servidor não pegou; executado sem o aviso fechar: a impressora não responde.
    expect(desfechoDoTeste({ executado: false, conferirAte: vencido }, agora)?.texto).toBe(TEXTOS_DO_REINICIO.servidorNaoPegou);
    expect(desfechoDoTeste({ executado: true, aviso: 'aberto', conferirAte: vencido }, agora)?.texto).toContain('a impressora ainda não responde');
  });
});

// O link com PIN (F4.2a, mig 433; protótipo `mockups/regem-mister-pin.html`): o código, o PIN, o estado da página.
describe('o link com PIN das propostas do Mister', () => {
  it('o código do link tem 32 letras de base64url; o resto nem chega ao banco', () => {
    expect(ehCodigoDoLink('a'.repeat(32))).toBe(true);
    expect(ehCodigoDoLink('Ab-_0123456789Ab-_0123456789Ab-_')).toBe(true);
    expect(ehCodigoDoLink('a'.repeat(31))).toBe(false);
    expect(ehCodigoDoLink('a'.repeat(33))).toBe(false);
    expect(ehCodigoDoLink(`${'a'.repeat(31)}/`)).toBe(false);
    expect(ehCodigoDoLink(`${'a'.repeat(30)}' `)).toBe(false);
    expect(ehCodigoDoLink(undefined)).toBe(false);
    expect(ehCodigoDoLink(12345)).toBe(false);
    expect(caminhoDoLink('x'.repeat(32))).toBe(`/m/${'x'.repeat(32)}`);
  });

  it('o PIN tem de 4 a 6 dígitos, como o do login por PIN', () => {
    for (const p of ['1234', '12345', '123456']) expect(ehPinValido(p)).toBe(true);
    for (const p of ['123', '1234567', '12a4', ' 1234', '', null, 1234]) expect(ehPinValido(p)).toBe(false);
  });

  it('o estado da página sai da situação gravada; o bloqueio vence tudo; a pendente fora do prazo já é "venceu"', () => {
    const agora = Date.parse('2026-11-16T21:10:00Z');
    const depois = '2026-11-16T21:17:00Z';
    const antes = '2026-11-16T21:00:00Z';
    expect(estadoDoLink({ situacao: 'proposta', venceEm: depois }, agora)).toBe('proposta');
    expect(estadoDoLink({ situacao: 'proposta', venceEm: antes }, agora)).toBe('venceu');
    expect(estadoDoLink({ situacao: 'vencida', venceEm: antes }, agora)).toBe('venceu');
    expect(estadoDoLink({ situacao: 'autorizada', venceEm: depois }, agora)).toBe('fazendo');
    expect(estadoDoLink({ situacao: 'executando', venceEm: antes }, agora)).toBe('fazendo');
    expect(estadoDoLink({ situacao: 'feita', venceEm: antes }, agora)).toBe('feito');
    expect(estadoDoLink({ situacao: 'nao_deu', venceEm: antes }, agora)).toBe('naodeu');
    expect(estadoDoLink({ situacao: 'recusada', venceEm: depois }, agora)).toBe('recusou');
    expect(estadoDoLink({ situacao: 'recusada', venceEm: depois, bloqueadaEm: antes }, agora)).toBe('bloqueado');
  });

  it('as tentativas: 5 por link, nunca negativo; a frase do PIN errado diz quantas restam', () => {
    expect(PIN_TENTATIVAS).toBe(5);
    expect([0, 1, 4, 5, 9, null, 'x'].map(tentativasQueRestam)).toEqual([5, 4, 1, 0, 0, 5, 5]);
    expect(TEXTOS_DO_LINK.pinErrado(4)).toBe('O PIN não confere. Restam 4 tentativas.');
    expect(TEXTOS_DO_LINK.pinErrado(1)).toBe('O PIN não confere. Resta 1 tentativa.');
    expect(TEXTOS_DO_LINK.botao.length).toBeLessThanOrEqual(20);
  });

  it('a apresentação: o procedimento sem a sua mostra o nome do catálogo; o desconhecido, a frase geral', () => {
    expect(apresentacaoDaProposta('consultar_nota')).toEqual({ titulo: 'Autorizar: consultar a nota de novo na SEFAZ?', itens: [], detalhe: null, valor: null, botao: 'Autorizar' });
    expect(apresentacaoDaProposta('nao_existe').titulo).toBe('Autorizar o pedido do Mister?');
  });
});

// O cancelamento com o estorno (F4.2b): o que a página e a conversa dizem — só o que o serviço do painel faz.
describe('cancelar o pedido com o estorno (F4.2b)', () => {
  const ifood = { nome: '#284 · iFood 5120', canal: 'iFood', canalExterno: true, cliente: 'Mariana S.', total: 132.9, pagoNoPix: true, provedor: 'Mercado Pago' };
  const balcao = { nome: '#12 · Cardápio', canal: 'Cardápio', canalExterno: false, cliente: null, total: 40, pagoNoPix: false, provedor: null };

  it('o nome curto do cliente: o primeiro nome e a inicial do último', () => {
    expect(nomeCurtoDoCliente('Mariana Souza Lima')).toBe('Mariana L.');
    expect(nomeCurtoDoCliente('  ana  ')).toBe('ana');
    expect(nomeCurtoDoCliente('')).toBeNull();
    expect(nomeCurtoDoCliente(null)).toBeNull();
  });

  it('as plataformas de fora são uma lista fechada (o canal do próprio Regem não ganha "cancelado no …")', () => {
    expect(CANAIS_DE_FORA).toEqual(expect.arrayContaining(['ifood', '99food']));
    for (const c of ['cardapio', 'totem', 'whatsapp', 'manual']) expect(CANAIS_DE_FORA).not.toContain(c);
  });

  it('a página: o pedido do canal pago no Pix, e o do Regem sem Pix', () => {
    expect(apresentacaoDoCancelamento(ifood)).toEqual({
      titulo: 'Cancelar o pedido #284 · iFood 5120?',
      detalhe: 'iFood · cliente Mariana S. · pago por Pix',
      valor: 132.9,
      itens: ['O pedido é cancelado no Regem e no iFood.', 'O estorno do Pix é pedido ao Mercado Pago.'],
      botao: 'Autorizar o cancelamento',
    });
    expect(apresentacaoDoCancelamento(balcao)).toMatchObject({
      detalhe: 'Cardápio',
      itens: ['O pedido é cancelado no Regem.', 'Não houve Pix pago pelo Regem: nenhum estorno é pedido por aqui.'],
    });
  });

  it('as frases da conversa: o link, o feito, o estorno que falhou ou ficou na fila, a recusa do serviço', () => {
    expect(TEXTOS_DO_CANCELAMENTO.link(ifood, '21:17')).toBe(
      'Para cancelar o pedido #284 · iFood 5120 (R$ 132,90, Pix já pago), a autorização é no Regem, com o seu PIN. O pedido vale até 21:17.',
    );
    expect(TEXTOS_DO_CANCELAMENTO.link(balcao, '21:17')).toContain('(R$ 40,00), a autorização');
    expect(TEXTOS_DO_CANCELAMENTO.feito(ifood)).toBe('O pedido #284 · iFood 5120 foi cancelado no Regem e no iFood, e o estorno do Pix foi pedido ao Mercado Pago. Autorizado por você, com o PIN.');
    expect(TEXTOS_DO_CANCELAMENTO.feito(balcao)).toBe('O pedido #12 · Cardápio foi cancelado no Regem. Autorizado por você, com o PIN.');
    expect(TEXTOS_DO_CANCELAMENTO.estornoFalhou(ifood, 'saldo insuficiente')).toContain('(saldo insuficiente). Um caso urgente entrou em Atendimento');
    expect(TEXTOS_DO_CANCELAMENTO.estornoNaFila(ifood)).toContain('ainda não saiu no Mercado Pago');
    expect(TEXTOS_DO_CANCELAMENTO.naoCancelou(ifood)).toContain('Delivery › Painel');
    expect(TEXTOS_DO_CANCELAMENTO.recusado('Pedido concluído não pode ser cancelado.')).toBe('pedido concluído não pode ser cancelado. Nada foi feito.');
    expect(TEXTOS_DO_LINK.vencida(TEXTOS_DO_CANCELAMENTO.doCancelamento('#284'), '21:17')).toBe(
      'O pedido de autorização do cancelamento do pedido #284 venceu às 21:17 sem resposta. Nada foi feito. Se ainda precisar, é só me pedir de novo.',
    );
  });
});
