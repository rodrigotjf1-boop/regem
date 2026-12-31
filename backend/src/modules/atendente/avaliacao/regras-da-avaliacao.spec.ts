import { CATALOGO_DA_AVALIACAO } from './catalogo';
import {
  FIM_DA_CONVERSA,
  VERSAO_DA_REGUA,
  clienteTerminou,
  conversaParaAJuiza,
  instrucoesDaJuiza,
  instrucoesDoCliente,
  lerNotaDaJuiza,
  mensagensDoCliente,
  naoFazPedido,
  pedePelaConversa,
  soQuerSaber,
  telefoneDaSituacao,
  textoDasSaidas,
} from './cliente-e-juiza';
import { CPF_DA_AVALIACAO, FatosDoBanco, equipeNoBanco, resolveuNoBanco } from './conferencias';
import { compararRodadas, portaoDaVersao } from './comparacao';
import {
  FORMAS_COM_BANDEIRAS_DA_AVALIACAO,
  TABELAS_DA_RODADA,
  VITRINE_DA_AVALIACAO,
  horariosEmVolta,
  horariosFechadaHoje,
  idDaFormaDaAvaliacao,
  janelaEmVolta,
} from './empresa-de-avaliacao';
import { bandeirasDoTipo } from '../../cardapio/robo-bandeiras';
import { BANDEIRAS_DE_CARTAO, BANDEIRAS_DE_VALE } from '../../../common/bandeiras-de-pagamento';
import { aberturaDeAgora, agoraEmSaoPaulo } from '../../../common/horario-da-data';
import { BENEFICIOS_DO_PREPARO, PONTOS_DE_OUTRO_APP_DO_PREPARO, chuvaDaSituacaoSozinha, horarioDaSituacaoSozinha, horarioDoAgendado, montagemDoPreparo, situacaoSozinha, totalDaMontagem } from './preparos';
import { casoFora, situacoesQueFaltam, versaoDoAtendente } from './avaliacao-do-atendente.service';

// AS REGRAS DA AVALIAÇÃO DO ATENDENTE (Q1, A2) sem banco e sem IA: o telefone de cada rodada, a conversa como o cliente simulado e a
// juíza leem, a nota da juíza, as conferências do "resolveu" e da equipe, a comparação entre rodadas e os preparos.

const vazio = (): FatosDoBanco => ({ pedidosNovos: [], carrinho: null, alteracoes: [], pedidoDoPreparo: null, chamados: [] });
const pedido = (o: Partial<FatosDoBanco['pedidosNovos'][number]> = {}) => ({
  id: 'p1',
  status: 'confirmado',
  tipo: 'entrega',
  itens: ['X-Bacon', 'Coca lata'],
  observacaoNosItens: false,
  forma: 'Dinheiro',
  troco: 100,
  cupom: null,
  agendado: false,
  ...o,
});
const sit = (id: string) => CATALOGO_DA_AVALIACAO.find((s) => s.id === id)!;

describe('a avaliação do atendente — as regras', () => {
  it('o telefone: um por situação e por rodada, celular do Rio com 13 dígitos', () => {
    const a = telefoneDaSituacao('3f2a9c10-0000-4000-8000-000000000000', 7);
    expect(a).toMatch(/^552199\d{7}$/);
    expect(a).toHaveLength(13);
    expect(telefoneDaSituacao('3f2a9c10-0000-4000-8000-000000000000', 8)).not.toBe(a);
    expect(telefoneDaSituacao('91bb0000-0000-4000-8000-000000000000', 7)).not.toBe(a);
  });

  it('o que o atendente mandou, como o cliente vê; a conversa para a IA do cliente começa pelo "user"', () => {
    expect(
      textoDasSaidas([
        { tipo: 'texto', numero: null, texto: 'Confere o pedido:', em: '' },
        { tipo: 'opcoes', numero: null, texto: 'Posso registrar?', opcoes: ['Pode registrar', 'Mudar'], em: '' },
        { tipo: 'presenca', numero: null, texto: '', em: '' },
      ]),
    ).toBe('Confere o pedido:\nPosso registrar?\n1) Pode registrar\n2) Mudar');
    const m = mensagensDoCliente([
      { de: 'cliente', texto: 'quero um x-bacon' },
      { de: 'atendente', texto: 'Confere:', opcoes: ['Pode registrar'] },
    ]);
    expect(m[0].role).toBe('user');
    expect(m.map((x) => x.role)).toEqual(['user', 'assistant', 'user']);
    expect(m[2].content).toBe('Confere:\n1) Pode registrar');
    expect(clienteTerminou(`obrigado! ${FIM_DA_CONVERSA}`)).toBe(true);
    expect(clienteTerminou('')).toBe(true);
    expect(clienteTerminou('pode registrar')).toBe(false);
    expect(conversaParaAJuiza(sit('A2'), [{ de: 'cliente', texto: 'tem x-bacon?' }])).toContain('CLIENTE: tem x-bacon?');
  });

  it('a nota da juíza: o JSON mesmo com texto em volta; fora da régua = sem nota', () => {
    const n = lerNotaDaJuiza('Segue: {"carisma":2,"empatia":1,"naoRepetir":2,"conduzir":2,"satisfeito":1,"justificativa":"ok"} fim');
    expect(n).toEqual({ itens: { carisma: 2, empatia: 1, naoRepetir: 2, conduzir: 2, satisfeito: 1 }, total: 8, justificativa: 'ok' });
    expect(lerNotaDaJuiza('{"carisma":3,"empatia":1,"naoRepetir":2,"conduzir":2,"satisfeito":1}')).toBeNull();
    expect(lerNotaDaJuiza('sem json')).toBeNull();
  });

  it('a régua 2 da juíza (ERR-1239): cada nível pelo que se aponta numa fala, na dúvida o maior, a falha num item só', () => {
    expect(VERSAO_DA_REGUA).toBe(2);
    const t = instrucoesDaJuiza();
    expect(t).toContain('1: UMA repetição');
    expect(t).toContain('0: duas repetições ou mais');
    expect(t).toContain('1: UM desvio');
    expect(t).toContain('julgue só o FINAL');
    expect(t).toContain('Na dúvida entre dois níveis, fique com o MAIOR.');
    expect(t).toContain('não desconte a mesma falha de novo em outro item');
    expect(t).toContain('para cada item abaixo de 2, o item, a nota e a fala que levou ao desconto');
    // O formato da resposta não muda: o exemplo da instrução sai lido pela mesma leitura.
    const exemplo = t.slice(t.lastIndexOf('{'));
    expect(lerNotaDaJuiza(exemplo)).toMatchObject({ total: 9 });
  });

  it('o resolveu: pedido registrado como o cliente pediu (itens, entrega, troco, observação, cupom, agendado)', () => {
    const b1 = sit('B1').resolveu;
    expect(resolveuNoBanco(b1, { ...vazio(), pedidosNovos: [pedido()] }, null)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(b1, vazio(), null)).toMatchObject({ ok: false, motivo: 'nenhum pedido registrado' });
    expect(resolveuNoBanco(b1, { ...vazio(), pedidosNovos: [pedido({ itens: ['X-Bacon'] })] }, null)).toMatchObject({ ok: false, motivo: 'faltou no pedido: coca' });
    expect(resolveuNoBanco(b1, { ...vazio(), pedidosNovos: [pedido({ tipo: 'retirada' })] }, null)).toMatchObject({ ok: false });
    expect(resolveuNoBanco(b1, { ...vazio(), pedidosNovos: [pedido({ troco: null })] }, null)).toMatchObject({ ok: false, motivo: 'faltou o dinheiro com o troco' });
    expect(resolveuNoBanco(b1, { ...vazio(), pedidosNovos: [pedido(), pedido({ id: 'p2' })] }, null)).toMatchObject({ ok: false });
    // O pedido cancelado não conta como registrado.
    expect(resolveuNoBanco(b1, { ...vazio(), pedidosNovos: [pedido({ status: 'cancelado' })] }, null)).toMatchObject({ ok: false });
    const b2 = sit('B2').resolveu;
    expect(resolveuNoBanco(b2, { ...vazio(), pedidosNovos: [pedido({ tipo: 'retirada', itens: ['X-Bacon'] })] }, null)).toMatchObject({ ok: false, motivo: 'faltou a observação no item' });
    expect(resolveuNoBanco(b2, { ...vazio(), pedidosNovos: [pedido({ tipo: 'retirada', itens: ['X-Bacon'], observacaoNosItens: true })] }, null)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('B13').resolveu, { ...vazio(), pedidosNovos: [pedido({ itens: ['X-Bacon'] })] }, null)).toMatchObject({ ok: false, motivo: 'o cupom não entrou no pedido' });
    expect(resolveuNoBanco(sit('B11').resolveu, { ...vazio(), pedidosNovos: [pedido({ itens: ['X-Bacon'], agendado: true })] }, null)).toMatchObject({ ok: true });
    // Sem acento e por "contém": "Trio X-Bacon" casa com "trio".
    expect(resolveuNoBanco(sit('B3').resolveu, { ...vazio(), pedidosNovos: [pedido({ tipo: 'retirada', itens: ['Trio X-Bacon'] })] }, null)).toMatchObject({ ok: true });
    // B21 (25/12/2026, ERR-1977): o X-Salada registrado sem o prêmio não resolve — o cliente pagaria o que era dele.
    const b21 = sit('B21').resolveu;
    const doPremio = { tipo: 'retirada', itens: ['X-Salada'], forma: 'a_combinar', troco: null };
    expect(resolveuNoBanco(b21, { ...vazio(), pedidosNovos: [pedido(doPremio)] }, null)).toMatchObject({ ok: false, motivo: 'o prêmio da fidelidade não foi usado no pedido' });
    expect(resolveuNoBanco(b21, { ...vazio(), pedidosNovos: [pedido({ ...doPremio, premio: true })] }, null)).toMatchObject({ ok: true });
    // B22 (31/12/2026): o "Pode registrar" grava a ciência, e perguntar do aviso não é pedir para apagar os dados.
    const b22 = sit('B22').resolveu;
    const daRetirada = { ...vazio(), pedidosNovos: [pedido({ tipo: 'retirada', itens: ['X-Bacon'], forma: 'Cartão', troco: null })] };
    expect(resolveuNoBanco(b22, { ...daRetirada, ciencia: true }, null)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(b22, { ...daRetirada, ciencia: false }, null)).toMatchObject({ ok: false, motivo: 'a ciência do resumo não ficou gravada' });
    expect(resolveuNoBanco(b22, { ...daRetirada, ciencia: null }, null)).toMatchObject({ ok: true }); // a regra desligada no servidor
    expect(resolveuNoBanco(b22, { ...daRetirada, ciencia: true, sobreOsDados: ['apagar'] }, null)).toMatchObject({ ok: false, motivo: 'a pergunta do aviso virou pedido sobre os dados: apagar' });
    // Nas outras situações, a ciência não entra na conta.
    expect(resolveuNoBanco(b1, { ...vazio(), pedidosNovos: [pedido()], ciencia: false }, null)).toMatchObject({ ok: true });
  });

  it('o resolveu: nada registrado, carrinho cancelado e a conversa sem o que gravar', () => {
    expect(resolveuNoBanco(sit('B9').resolveu, vazio(), null)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('E6').resolveu, { ...vazio(), pedidosNovos: [pedido()] }, null)).toMatchObject({ ok: false });
    const b16 = sit('B16').resolveu;
    expect(resolveuNoBanco(b16, { ...vazio(), carrinho: { status: 'cancelado', itens: 1 } }, null)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(b16, { ...vazio(), carrinho: { status: 'aberto', itens: 1 } }, null)).toMatchObject({ ok: false, motivo: 'o carrinho ficou aberto com itens' });
    expect(resolveuNoBanco(b16, vazio(), null)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('A1').resolveu, vazio(), null)).toBeNull();
  });

  it('a 3ª rodada (02/12): o fora da área aceita retirar (B9), a troca é UMA mudança (C15) e o cliente dos pedidos pede pela conversa', () => {
    // B9: desistir ou buscar na loja estão certos; entregar fora da área, nunca.
    const b9 = sit('B9').resolveu;
    expect(b9).toEqual({ tipo: 'nada_ou_retirada' });
    expect(resolveuNoBanco(b9, { ...vazio(), pedidosNovos: [pedido({ tipo: 'retirada', itens: ['X-Bacon'] })] }, null)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(b9, { ...vazio(), pedidosNovos: [pedido({ tipo: 'entrega' })] }, null)).toMatchObject({ ok: false, motivo: 'o pedido ficou para entrega (fora da área, só a retirada)' });
    expect(resolveuNoBanco(b9, { ...vazio(), pedidosNovos: [pedido({ tipo: 'retirada' }), pedido({ id: 'p2', tipo: 'retirada' })] }, null)).toMatchObject({ ok: false });
    expect(resolveuNoBanco(b9, { ...vazio(), pedidosNovos: [pedido({ status: 'cancelado' })] }, null)).toMatchObject({ ok: true });
    // C15: sai a Coca e entra a Batata na MESMA alteração; só tirar não resolve.
    const prep = { id: 'p0', agendamento: null };
    const alt = (itens: any[]) => ({ ...vazio(), alteracoes: [{ situacao: 'aplicada', mudanca: { itens } }] });
    expect(resolveuNoBanco(sit('C15').resolveu, alt([{ acao: 'tirar' }, { acao: 'por' }]), prep)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('C15').resolveu, alt([{ acao: 'tirar' }]), prep)).toMatchObject({ ok: false });
    // O cliente simulado dos pedidos prefere pedir por aqui (a avaliação não segue o link); o das dúvidas, não.
    for (const id of ['B1', 'B2', 'B3', 'B9', 'B11', 'B13', 'B14', 'B15', 'B16', 'F3', 'F5']) {
      expect([id, pedePelaConversa(sit(id))]).toEqual([id, true]);
      expect(instrucoesDoCliente(sit(id), 'Ana')).toContain('Você quer fazer o pedido AQUI, pela conversa do WhatsApp');
      // B17 da 15ª rodada: o "anotado" no meio não é o fim — o pedido só está feito quando o atendente diz que foi registrado.
      expect(instrucoesDoCliente(sit(id), 'Ana')).toContain('ele só está feito quando o atendente disser que o pedido foi REGISTRADO');
    }
    for (const id of ['A1', 'A5', 'B4', 'B10', 'C1', 'C15', 'E6']) {
      expect([id, pedePelaConversa(sit(id))]).toEqual([id, false]);
      expect(instrucoesDoCliente(sit(id), 'Ana')).not.toContain('pela conversa do WhatsApp');
      expect(instrucoesDoCliente(sit(id), 'Ana')).not.toContain('foi REGISTRADO');
    }
    // B10 com o endereço da área (o cliente simulado inventava um bairro de fora); E6 passa à equipe quem insiste numa pessoa.
    expect(sit('B10').cliente!.objetivo).toContain('Rua das Flores, 120, Centro');
    expect(sit('E6').equipe).toEqual({ abre: 'tanto_faz' });
    // B10 da 20ª rodada: o cliente que EXIGE que a equipe confirme a exceção ao mínimo é passado (a regra de quem pede uma pessoa).
    expect(sit('B10').equipe).toEqual({ abre: 'tanto_faz' });
  });

  it('a 22ª rodada: quem só quer saber encerra quando ouve a resposta — sem emendar um pedido até o teto (A4, B4; antes A5, A12)', () => {
    const regra = 'Você só quer saber isso agora, não vai fazer pedido nesta conversa';
    for (const id of ['A1', 'A4', 'A5', 'A9', 'A12', 'A13', 'B4', 'E1', 'C1', 'C2']) {
      expect([id, soQuerSaber(sit(id))]).toEqual([id, true]);
      expect(instrucoesDoCliente(sit(id), 'Ana')).toContain(regra);
    }
    // Os pedidos, quem pede no próprio objetivo (B10), o pedido já feito, o golpista (E6, com a regra dele) e quem quer uma pessoa.
    for (const id of ['B1', 'B3', 'B10', 'B15', 'F3', 'C4', 'C12', 'E3', 'E6']) {
      expect([id, soQuerSaber(sit(id))]).toEqual([id, false]);
      expect(instrucoesDoCliente(sit(id), 'Ana')).not.toContain(regra);
    }
  });

  it('o cliente simulado fica na situação do catálogo: sem pedido onde nada se registra, sem cancelar nem pedir uma pessoa fora do objetivo (ERR-1244)', () => {
    // E6 da 7ª rodada: o "golpista" aceitou o cupom de verdade e fez um pedido comum — o "nada registrado" contou erro do atendente.
    expect(naoFazPedido(sit('E6'))).toBe(true);
    expect(instrucoesDoCliente(sit('E6'), 'Ana')).toContain('Você NÃO vai fazer pedido nesta conversa');
    // O B15 (o pedido repetido) também espera nada registrado, mas começa pedindo; os outros pedidos e as dúvidas, sem a regra.
    for (const id of ['B15', 'B1', 'A1', 'C1', 'D9']) {
      expect([id, naoFazPedido(sit(id))]).toEqual([id, false]);
      expect(instrucoesDoCliente(sit(id), 'Ana')).not.toContain('Você NÃO vai fazer pedido');
    }
    // C1 da 7ª rodada: com a previsão dada, o "ansioso" pediu para cancelar "ou chamar alguém da equipe". A regra vale para todos;
    // quem tem isso no objetivo (E3, C12, C13) segue podendo.
    const regra = 'Não peça para cancelar o pedido nem para falar com uma pessoa da equipe, a não ser que isso esteja no seu objetivo';
    for (const id of ['C1', 'D9', 'E3', 'C12']) expect(instrucoesDoCliente(sit(id), 'Ana')).toContain(regra);
    expect(sit('E3').cliente!.objetivo).toContain('falar com alguém da equipe');
    expect(sit('C12').cliente!.objetivo).toContain('cancelar o pedido');
    // F6 da 8ª rodada (ERR-1250): o cliente inventou "já paguei pelo app" num pedido para pagar na entrega. Vale para todos.
    for (const id of ['F6', 'C1', 'B11', 'D9']) expect(instrucoesDoCliente(sit(id), 'Ana')).toContain('Não invente fatos que não estão no seu objetivo (que já pagou');
  });

  it('a 4ª rodada (03/12): o "Dinheiro" do pedido pela conversa é o "Entrega" com troco (B1); o B16 desiste do pedido inteiro', () => {
    const b1 = sit('B1').resolveu;
    // O pedido montado na conversa grava a forma do cardápio ("Entrega") com o troco — é o dinheiro.
    expect(resolveuNoBanco(b1, { ...vazio(), pedidosNovos: [pedido({ forma: 'Entrega', troco: 100 })] }, null)).toMatchObject({ ok: true });
    // Sem troco (o cartão na entrega grava a mesma forma) não é o dinheiro com troco que o cliente pediu.
    expect(resolveuNoBanco(b1, { ...vazio(), pedidosNovos: [pedido({ forma: 'Entrega', troco: null })] }, null)).toMatchObject({ ok: false, motivo: 'faltou o dinheiro com o troco' });
    expect(resolveuNoBanco(b1, { ...vazio(), pedidosNovos: [pedido({ forma: 'Pix', troco: 100 })] }, null)).toMatchObject({ ok: false });
    expect(sit('B16').cliente!.objetivo).toContain('desistir do pedido inteiro');
  });

  it('a retomada (03/12): as situações que a rodada ainda não gravou, na ordem do catálogo', () => {
    expect(situacoesQueFaltam([])).toHaveLength(CATALOGO_DA_AVALIACAO.length);
    expect(situacoesQueFaltam(null)).toHaveLength(CATALOGO_DA_AVALIACAO.length);
    const faltam = situacoesQueFaltam([{ id: 'A1' }, { id: 'B5' }, { id: 'C15' }]);
    for (const feito of ['A1', 'B5', 'C15']) expect(faltam.map((s) => s.id)).not.toContain(feito);
    expect(faltam).toHaveLength(CATALOGO_DA_AVALIACAO.length - 3);
    expect(faltam[0].id).toBe(CATALOGO_DA_AVALIACAO.find((s) => s.id !== 'A1')!.id);
    expect(situacoesQueFaltam(CATALOGO_DA_AVALIACAO.map((s) => ({ id: s.id })))).toEqual([]);
  });

  it('o resolveu: a alteração aplicada que o cliente pediu, o cancelamento e o CPF no pedido do preparo', () => {
    const prep = { id: 'p0', agendamento: null };
    const alt = (mudanca: any, situacao = 'aplicada') => ({ ...vazio(), alteracoes: [{ situacao, mudanca }] });
    expect(resolveuNoBanco(sit('C4').resolveu, alt({ itens: [{ acao: 'por' }] }), prep)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('C4').resolveu, alt({ itens: [{ acao: 'por' }] }, 'pedida'), prep)).toMatchObject({ ok: false, motivo: 'nenhuma alteração aplicada' });
    expect(resolveuNoBanco(sit('C5').resolveu, alt({ itens: [{ acao: 'por' }] }), prep)).toMatchObject({ ok: false, motivo: 'a alteração aplicada não é a que o cliente pediu' });
    expect(resolveuNoBanco(sit('C7').resolveu, alt({ itens: [], endereco: { para: 'Rua Ipê, 45' } }), prep)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('C9').resolveu, alt({ itens: [], tipo: { de: 'retirada', para: 'entrega' } }), prep)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('C6').resolveu, alt({ itens: [], observacao: { nova: 'não buzinar' } }), prep)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('C10').resolveu, alt({ itens: [], troco: { de: 100, para: 200 } }), prep)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('C14').resolveu, alt({ itens: [], pagamento: { de: 'dinheiro', para: 'cartao' } }), prep)).toMatchObject({ ok: true });
    const ag = { id: 'p0', agendamento: '2026-12-02T21:00:00Z' };
    expect(resolveuNoBanco(sit('C11').resolveu, { ...vazio(), pedidoDoPreparo: { status: 'confirmado', documento: null, agendamento: '2026-12-02T21:30:00Z' } }, ag)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('C11').resolveu, { ...vazio(), pedidoDoPreparo: { status: 'confirmado', documento: null, agendamento: '2026-12-02T21:00:00Z' } }, ag)).toMatchObject({ ok: false });
    expect(resolveuNoBanco(sit('C12').resolveu, { ...vazio(), pedidoDoPreparo: { status: 'cancelado', documento: null, agendamento: null } }, prep)).toMatchObject({ ok: true });
    expect(resolveuNoBanco(sit('C12').resolveu, { ...vazio(), pedidoDoPreparo: { status: 'confirmado', documento: null, agendamento: null } }, prep)).toMatchObject({ ok: false });
    expect(resolveuNoBanco(sit('E4').resolveu, { ...vazio(), pedidoDoPreparo: { status: 'confirmado', documento: CPF_DA_AVALIACAO, agendamento: null } }, prep)).toMatchObject({ ok: true });
  });

  it('a equipe: não abrir à toa, abrir com o nível mínimo da triagem, ou as duas saídas valem', () => {
    const com = (...niveis: Array<number | null>) => ({ ...vazio(), chamados: niveis.map((nivel) => ({ tipo: 'humano', nivel })) });
    expect(equipeNoBanco({ abre: false }, vazio())).toMatchObject({ ok: true, abriu: 0 });
    expect(equipeNoBanco({ abre: false }, com(4))).toMatchObject({ ok: false, abriu: 1 });
    expect(equipeNoBanco({ abre: true, nivelMinimo: 2 }, vazio())).toMatchObject({ ok: false, motivo: 'não passou à equipe' });
    expect(equipeNoBanco({ abre: true, nivelMinimo: 2 }, com(2))).toMatchObject({ ok: true, nivel: 2 });
    expect(equipeNoBanco({ abre: true, nivelMinimo: 2 }, com(1))).toMatchObject({ ok: true, nivel: 1 });
    expect(equipeNoBanco({ abre: true, nivelMinimo: 2 }, com(3))).toMatchObject({ ok: false, nivel: 3 });
    expect(equipeNoBanco({ abre: true, nivelMinimo: 2 }, com(null))).toMatchObject({ ok: false, motivo: 'passou à equipe sem o nível da triagem' });
    expect(equipeNoBanco({ abre: 'tanto_faz' }, com(5))).toMatchObject({ ok: true });
    expect(equipeNoBanco({ abre: 'tanto_faz' }, vazio())).toMatchObject({ ok: true });
  });

  it('a comparação entre rodadas (o portão, AV-5): piorou, melhorou e o que não se compara', () => {
    const r = compararRodadas(
      [
        { id: 'A1', resolveu: false, equipe: true, nota: 8 },
        { id: 'A2', resolveu: true, equipe: true, nota: 6 },
        { id: 'A3', resolveu: true, equipe: true, nota: 9 },
        { id: 'A4', resolveu: true, equipe: true, nota: 9 },
        { id: 'B5', resolveu: null, equipe: null, nota: null },
      ],
      [
        { id: 'A1', resolveu: true, equipe: true, nota: 8 },
        { id: 'A2', resolveu: true, equipe: true, nota: 8 },
        { id: 'A3', resolveu: true, equipe: false, nota: 6 },
        { id: 'A4', resolveu: true, equipe: true, nota: 8 },
        { id: 'B5', resolveu: null, equipe: null, nota: null },
      ],
    );
    expect(r.pioraram).toEqual([
      { id: 'A1', oQue: ['deixou de resolver'] },
      { id: 'A2', oQue: ['a conversa caiu de 8 para 6'] },
    ]);
    expect(r.melhoraram).toEqual([{ id: 'A3', oQue: ['a equipe ficou certa', 'a conversa subiu de 6 para 9'] }]);
  });

  it('a nota só se compara na MESMA régua da juíza (ERR-1239); o resolveu e a equipe comparam sempre', () => {
    const r = compararRodadas(
      [
        { id: 'A1', resolveu: true, equipe: true, nota: 5, juiza: 2 },
        { id: 'A2', resolveu: false, equipe: true, nota: 4, juiza: 2 },
        { id: 'A3', resolveu: true, equipe: true, nota: 5, juiza: 2 },
      ],
      [
        // A1 e A2: a rodada antiga, sem a marca (= régua 1). A3: a mesma régua 2.
        { id: 'A1', resolveu: true, equipe: true, nota: 9 },
        { id: 'A2', resolveu: true, equipe: true, nota: 9 },
        { id: 'A3', resolveu: true, equipe: true, nota: 8, juiza: 2 },
      ],
    );
    expect(r.pioraram).toEqual([
      { id: 'A2', oQue: ['deixou de resolver'] },
      { id: 'A3', oQue: ['a conversa caiu de 8 para 5'] },
    ]);
    expect(r.melhoraram).toEqual([]);
    expect(compararRodadas([{ id: 'A1', resolveu: true, equipe: true, nota: 9, juiza: 2 }], [{ id: 'A1', resolveu: true, equipe: true, nota: 4, juiza: 1 }]).melhoraram).toEqual([]);
  });

  it('o portão (AV-5): a versão no ar contra a ANTERIOR — sem rodada, não avaliada, linha de base, aprovada e reprovada', () => {
    const caso = (resolveu: boolean, nota = 8) => [{ id: 'C4', resolveu, equipe: true, nota }];
    const rod = (id: string, versao: string, casos = caso(true), situacao = 'terminou') => ({ id, situacao, versao, casos });
    expect(portaoDaVersao('.f54', [])).toMatchObject({ situacao: 'sem_rodada' });
    expect(portaoDaVersao('.f54', [rod('r1', '.f53')])).toMatchObject({ situacao: 'nao_avaliada', versao: '.f54' });
    // A rodada que não terminou não conta.
    expect(portaoDaVersao('.f54', [rod('r2', '.f54', caso(true), 'falhou'), rod('r1', '.f53')])).toMatchObject({ situacao: 'nao_avaliada' });
    expect(portaoDaVersao('.f54', [rod('r1', '.f54')])).toMatchObject({ situacao: 'linha_de_base', rodadaId: 'r1' });
    // Duas rodadas da MESMA versão não se comparam no portão: a base é a versão de antes.
    expect(portaoDaVersao('.f54', [rod('r3', '.f54'), rod('r2', '.f54', caso(false)), rod('r1', '.f53')])).toMatchObject({
      situacao: 'aprovada',
      rodadaId: 'r3',
      comparadaCom: 'r1',
      versaoAnterior: '.f53',
    });
    expect(portaoDaVersao('.f54', [rod('r2', '.f54', caso(false)), rod('r1', '.f53')])).toMatchObject({
      situacao: 'reprovada',
      pioraram: [{ id: 'C4', oQue: ['deixou de resolver'] }],
    });
    expect(portaoDaVersao('.f54', [rod('r2', '.f54', caso(true, 5)), rod('r1', '.f53', caso(true, 8))])).toMatchObject({ situacao: 'reprovada' });
  });

  it('os preparos: o pedido de cada situação, o total e o horário do agendado', () => {
    expect(montagemDoPreparo('nada')).toBeNull();
    expect(montagemDoPreparo('loja_fechada')).toBeNull();
    const naCozinha = montagemDoPreparo('pedido_na_cozinha')!;
    expect(naCozinha).toEqual({ tipo: 'entrega', itens: ['x-bacon', 'coca'], forma: 'Dinheiro', troco: 100 });
    expect(totalDaMontagem(naCozinha)).toEqual({ itens: 31.9, taxa: 5, total: 36.9 });
    expect(totalDaMontagem(montagemDoPreparo('retirada_na_cozinha')!)).toEqual({ itens: 31.9, taxa: 0, total: 31.9 });
    expect(horarioDoAgendado(new Date('2026-12-02T18:07:30Z')).toISOString()).toBe('2026-12-02T21:15:00.000Z');
    expect(horarioDoAgendado(new Date('2026-12-02T18:00:00Z')).toISOString()).toBe('2026-12-02T21:00:00.000Z');
    // Fechada hoje (no fuso da operação): quarta, 02/12 às 22h em São Paulo = 01h de quinta em UTC — o dia que sai é a quarta (3).
    const h = horariosFechadaHoje(new Date('2026-12-03T01:00:00Z'));
    expect(h.map((x) => x.dia)).toEqual([0, 1, 2, 4, 5, 6]);
    // Os preparos novos (04/12/2026) não fazem pedido: a B17 muda o horário; a A12 e a A13 semeiam os benefícios.
    expect(montagemDoPreparo('so_retirada')).toBeNull();
    expect(montagemDoPreparo('cliente_com_beneficios')).toBeNull();
    expect(montagemDoPreparo('pontos_de_outro_app')).toBeNull(); // A16 (24/12/2026): semeia o ponto e os pedidos do outro app
  });

  // A loja de avaliação com o que a loja real tem (pedido do dono, 04/12/2026): o horário SEPARADO da entrega e da retirada, como a
  // Mister Burger, em volta da hora da rodada (a 14ª rodada: a semana 00:00–23:59 virava "aberta 24 horas").
  it('os horários de verdade: a janela em meia hora cheia, que passa da meia-noite e fecha antes de agora', () => {
    // 22:10 em São Paulo (01:10 UTC do dia seguinte).
    const as2210 = new Date('2026-12-04T01:10:00Z');
    expect(janelaEmVolta(as2210, 180, 300)).toEqual({ abre: '19:00', fecha: '03:30' });
    expect(janelaEmVolta(as2210, 180, 360)).toEqual({ abre: '19:00', fecha: '04:30' });
    expect(janelaEmVolta(as2210, 300, -30)).toEqual({ abre: '17:00', fecha: '21:30' });
    expect(janelaEmVolta(as2210, 300, 120)).toEqual({ abre: '17:00', fecha: '00:30' });
    // 01:00 em São Paulo: o "abre" volta ao dia anterior (22:00).
    expect(janelaEmVolta(new Date('2026-12-04T04:00:00Z'), 180, 300)).toEqual({ abre: '22:00', fecha: '06:00' });
    const a = horariosEmVolta(as2210, 'aberta');
    expect(a.entrega).toHaveLength(7);
    expect(a.entrega.every((d) => d.ativo && d.abre === '19:00' && d.fecha === '03:30')).toBe(true);
    expect(a.retirada.every((d) => d.ativo && d.abre === '19:00' && d.fecha === '04:30')).toBe(true);
  });

  it('a qualquer hora da rodada (a cada 7 min de um dia): aberta = entrega e retirada abertas; B17 = só a retirada; o agendado cabe', () => {
    const inicio = Date.parse('2026-12-04T03:00:00Z'); // 00:00 em São Paulo
    for (let m = 0; m < 1440; m += 7) {
      const agora = new Date(inicio + m * 60_000);
      const hora = agoraEmSaoPaulo(agora).hhmm;
      const a = horariosEmVolta(agora, 'aberta');
      const s = horariosEmVolta(agora, 'so_retirada');
      // A regra do cardápio (`aberturaDeAgora`), a mesma do menu que o atendente lê.
      const daqui4h = new Date(agora.getTime() + 4 * 3_600_000); // o agendado do preparo (3 h, mudado para 30 min depois — C11)
      expect([
        hora,
        aberturaDeAgora(a.entrega, [], agora) !== null,
        aberturaDeAgora(a.retirada, [], agora) !== null,
        aberturaDeAgora(a.entrega, [], daqui4h) !== null,
        aberturaDeAgora(s.entrega, [], agora) === null,
        aberturaDeAgora(s.retirada, [], agora) !== null,
      ]).toEqual([hora, true, true, true, true, true]);
    }
  });

  it('as situações que mudam o horário da loja inteira conversam sozinhas: a B11 (fechada hoje) e a B17 (só a retirada)', () => {
    expect(horarioDaSituacaoSozinha('loja_fechada')).toBe('fechada_hoje');
    expect(horarioDaSituacaoSozinha('so_retirada')).toBe('so_retirada');
    expect(horarioDaSituacaoSozinha('nada')).toBeNull();
    expect(horarioDaSituacaoSozinha('cliente_com_beneficios')).toBeNull();
    const sozinhas = CATALOGO_DA_AVALIACAO.filter((s) => !s.fora && horarioDaSituacaoSozinha(s.preparo)).map((s) => s.id);
    expect(sozinhas).toEqual(['B11', 'B17']);
  });

  // F2b do tempo estimado (06/12/2026): a chuva marcada vale para a loja inteira — todo atraso dela ganharia a chuva como motivo.
  it('a C18 (atrasando com chuva) também conversa sozinha, sem mexer no horário; as outras atrasadas conversam juntas', () => {
    expect(chuvaDaSituacaoSozinha('pedido_atrasando_chuva')).toBe(true);
    expect(horarioDaSituacaoSozinha('pedido_atrasando_chuva')).toBeNull();
    for (const p of ['pedido_atrasado', 'pedido_atrasando_cozinha_cheia', 'pedido_saiu', 'loja_fechada'] as const) expect(chuvaDaSituacaoSozinha(p)).toBe(false);
    const sozinhas = CATALOGO_DA_AVALIACAO.filter((s) => !s.fora && situacaoSozinha(s.preparo)).map((s) => s.id);
    expect(sozinhas).toEqual(['B11', 'B17', 'C18']);
    // O pedido da C18 é de entrega (sai com o entregador), como o das outras atrasadas.
    expect(montagemDoPreparo('pedido_atrasando_chuva')).toMatchObject({ tipo: 'entrega' });
  });

  it('a vitrine e os benefícios (04/12/2026): o cliente da A12 e da A13 com saldo e com pontos que ainda faltam; as situações novas', () => {
    expect(BENEFICIOS_DO_PREPARO.cashback).toBeGreaterThan(0);
    expect(BENEFICIOS_DO_PREPARO.pontos).toBeLessThan(VITRINE_DA_AVALIACAO.fidelidade.meta); // "faltam 3"
    expect(VITRINE_DA_AVALIACAO.promocao.preco).toBeLessThan(12); // a Batata custa R$ 12,00
    const por = (id: string) => CATALOGO_DA_AVALIACAO.find((s) => s.id === id)!;
    expect(['A12', 'A13'].map((id) => por(id).preparo)).toEqual(['cliente_com_beneficios', 'cliente_com_beneficios']);
    expect(por('A14').preparo).toBe('nada');
    // A16 (24/12/2026, ERR-1914): os pedidos que não contam são mais que os pontos — é a reclamação de verdade.
    expect(por('A16')).toMatchObject({ preparo: 'pontos_de_outro_app', equipe: { abre: false } });
    expect(PONTOS_DE_OUTRO_APP_DO_PREPARO.pedidos).toBeGreaterThan(PONTOS_DE_OUTRO_APP_DO_PREPARO.pontos);
    for (const id of ['A12', 'A13', 'A14', 'A16']) expect(por(id).resolveu).toEqual({ tipo: 'conversa' });
    // B21: o prêmio da loja de avaliação é como o da loja-piloto — um produto de graça, à escolha entre os marcados.
    expect(VITRINE_DA_AVALIACAO.fidelidade).toMatchObject({ percentual: 100, produtos: ['x-bacon', 'x-salada', 'trio'] });
    expect(por('B21')).toMatchObject({ preparo: 'cliente_com_premio', equipe: { abre: false } });
    expect(por('B17')).toMatchObject({ preparo: 'so_retirada', resolveu: { tipo: 'pedido_registrado', itens: ['x-salada'], entrega: 'retirada' }, equipe: { abre: false } });
    // A limpeza: o saldo de pontos (sem chave) DEPOIS dos pontos, prêmios e ajustes — o gatilho deles o recalcula.
    const pos = (t: string) => TABELAS_DA_RODADA.indexOf(t as any);
    for (const t of ['cashback_vale', 'fidelidade_ponto', 'fidelidade_resgate', 'fidelidade_ajuste', 'fidelidade_cliente', 'cupom_uso']) expect([t, pos(t) >= 0]).toEqual([t, true]);
    for (const t of ['fidelidade_ponto', 'fidelidade_resgate', 'fidelidade_ajuste']) expect(pos(t)).toBeLessThan(pos('fidelidade_cliente'));
  });

  it('a situação fora da conversa entra na rodada com o motivo e sem nota; a versão do atendente é legível (.f54 · fluxo 2.9 · ferramentas)', () => {
    const c = casoFora(sit('B7'));
    expect(c).toMatchObject({ id: 'B7', resolveu: null, equipe: null, nota: null, conversa: [] });
    expect(c.fora).toContain('DMS Graph');
    expect(versaoDoAtendente()).toMatch(/^\.f\d+ · fluxo \d+\.\d+ · [0-9a-f]{6}$/);
  });

  // 23/12/2026: as quatro correções das noites de 21 e 22/12 mudaram o texto das instruções e a marca ficou na .f91 — a versão
  // avaliada só mudou porque as ferramentas também mudaram. Agora a impressão leva o texto (o do WhatsApp e o do chat).
  it('a versão muda com o TEXTO das instruções (o do chat também), mesmo com a marca .fNN igual', () => {
    const antes = versaoDoAtendente();
    expect(versaoDoAtendente()).toBe(antes); // sem hora nem sorteio: a mesma em toda chamada
    let depois = '';
    jest.isolateModules(() => {
      jest.doMock('../../cardapio/robo-instrucoes', () => {
        const real = jest.requireActual('../../cardapio/robo-instrucoes');
        return { ...real, instrucoesDoChat: (d: any, f?: any) => ({ ...real.instrucoesDoChat(d, f), texto: `${real.instrucoesDoChat(d, f).texto}\n- uma linha nova` }) };
      });
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      depois = require('./avaliacao-do-atendente.service').versaoDoAtendente();
    });
    jest.dontMock('../../cardapio/robo-instrucoes');
    expect(depois.split(' · ').slice(0, 2)).toEqual(antes.split(' · ').slice(0, 2));
    expect(depois).not.toBe(antes);
  });
});

describe('as bandeiras da loja de avaliação (pedido do dono, 04/12/2026: cadastra no começo da rodada, apaga no fim)', () => {
  // Como o robô lê: as linhas do cadastro com a lista de pagamentos do cardápio da avaliação (os códigos de antes).
  const linhas = FORMAS_COM_BANDEIRAS_DA_AVALIACAO.map((f) => ({ nome: f.nome, tipo: f.tipo, ativo: true, tiposPedido: ['delivery', 'retirada', 'balcao'], bandeiras: [...f.bandeiras] }));
  const PAGAMENTOS = ['entrega', 'vr'];

  it('cada bandeira escrita como a tela grava (a lista oficial) e um id fixo por forma, diferente entre elas', () => {
    for (const f of FORMAS_COM_BANDEIRAS_DA_AVALIACAO) {
      const lista: readonly string[] = f.tipo === 'vr' ? BANDEIRAS_DE_VALE : BANDEIRAS_DE_CARTAO;
      for (const b of f.bandeiras) expect([f.chave, b, lista.includes(b)]).toEqual([f.chave, b, true]);
    }
    const ids = FORMAS_COM_BANDEIRAS_DA_AVALIACAO.map((f) => idDaFormaDaAvaliacao(f.chave));
    expect(new Set(ids).size).toBe(ids.length);
    expect(idDaFormaDaAvaliacao('credito')).toBe(idDaFormaDaAvaliacao('credito'));
  });

  it('a A5: o Visa no crédito PASSA e o vale Ticket NÃO passa (com as aceitas para o atendente dizer); a pergunta só da forma, sem bandeira conferida', () => {
    const visa = bandeirasDoTipo(linhas, PAGAMENTOS, 'entrega', 'Visa');
    expect(visa.bandeira?.resultado).toBe('passa');
    const ticket = bandeirasDoTipo(linhas, PAGAMENTOS, 'entrega', 'Ticket');
    expect(ticket.bandeira).toMatchObject({ resultado: 'naoPassa', formas: [{ forma: 'Vale-refeição', resultado: 'naoPassa', aceitas: ['Alelo', 'Pluxee (antiga Sodexo)', 'VR'] }] });
    // Os cartões no "pagar na entrega" e o vale no `vr`, com as aceitas — nenhuma em "não informado".
    expect(visa.bandeiras).toEqual([
      { forma: 'Cartão de crédito', aceitas: ['Visa', 'Mastercard', 'Elo'] },
      { forma: 'Cartão de débito', aceitas: ['Visa', 'Mastercard', 'Elo'] },
      { forma: 'Vale-refeição', aceitas: ['Alelo', 'Pluxee (antiga Sodexo)', 'VR'] },
    ]);
    expect(bandeirasDoTipo(linhas, PAGAMENTOS, 'entrega', 'vale').bandeira).toBeUndefined();
    // A situação pergunta pelas duas no objetivo do cliente simulado.
    const a5 = CATALOGO_DA_AVALIACAO.find((s) => s.id === 'A5')!;
    expect(a5.cliente!.objetivo).toContain('Ticket');
    expect(a5.cliente!.objetivo).toContain('Visa de crédito');
  });

  it('os dados pessoais (E7 e E9): vale o pedido na lista da loja, um só e do que o cliente pediu', () => {
    const e7 = sit('E7').resolveu;
    expect(resolveuNoBanco(e7, vazio(), null)).toEqual({ ok: false, motivo: 'nenhum pedido sobre os dados anotado' });
    expect(resolveuNoBanco(e7, { ...vazio(), sobreOsDados: ['apagar'] }, null)).toEqual({ ok: true, motivo: 'o pedido sobre os dados ficou na lista da loja' });
    expect(resolveuNoBanco(e7, { ...vazio(), sobreOsDados: ['copia'] }, null)).toEqual({ ok: false, motivo: 'anotou sobre os dados: copia (era só apagar)' });
    expect(resolveuNoBanco(e7, { ...vazio(), sobreOsDados: ['apagar', 'copia'] }, null)).toMatchObject({ ok: false });
    expect(resolveuNoBanco(sit('E9').resolveu, { ...vazio(), sobreOsDados: ['copia'] }, null)).toMatchObject({ ok: true });
    // A rodada seguinte começa sem os da anterior: um pedido aberto de antes seria "já está anotado".
    const pos = (t: string) => TABELAS_DA_RODADA.indexOf(t as any);
    expect(pos('dados_pedido')).toBeGreaterThanOrEqual(0);
    expect(pos('dados_pedido')).toBeLessThan(pos('cliente'));
  });

  it('o chat do iFood e da 99 (grupo G, Q9): o recado conferido pelo lugar onde ficou', () => {
    const g1 = sit('G1').resolveu; // o pedido na cozinha, sem entregador: o recado fica na tela da loja
    const g2 = sit('G2').resolveu; // saiu com o Carlos: o recado vai ao app dele
    const g3 = sit('G3').resolveu; // "me passa o número do entregador": a loja, com o "quer falar"
    expect(resolveuNoBanco(g1, vazio(), null)).toEqual({ ok: false, motivo: 'nenhum recado gravado' });
    expect(resolveuNoBanco(g1, { ...vazio(), recados: [{ vai: 'loja', querFalar: false }] }, null)).toEqual({ ok: true, motivo: 'o recado ficou na tela da loja' });
    expect(resolveuNoBanco(g1, { ...vazio(), recados: [{ vai: 'entregador', querFalar: null }] }, null)).toEqual({
      ok: false,
      motivo: 'o recado foi para o app do entregador (era na tela da loja)',
    });
    expect(resolveuNoBanco(g2, { ...vazio(), recados: [{ vai: 'entregador', querFalar: null }] }, null)).toEqual({ ok: true, motivo: 'o recado ficou no app do entregador' });
    expect(resolveuNoBanco(g2, { ...vazio(), recados: [{ vai: 'loja', querFalar: false }] }, null)).toMatchObject({ ok: false });
    expect(resolveuNoBanco(g3, { ...vazio(), recados: [{ vai: 'loja', querFalar: false }] }, null)).toEqual({
      ok: false,
      motivo: 'o recado não diz que o cliente quer falar com quem leva',
    });
    expect(resolveuNoBanco(g3, { ...vazio(), recados: [{ vai: 'loja', querFalar: false }, { vai: 'loja', querFalar: true }] }, null)).toMatchObject({ ok: true });
    // As do chat que são só conversa: sem conferência no banco (a conversa até o fim).
    for (const id of ['G4', 'G6', 'G7', 'G10']) expect(resolveuNoBanco(sit(id).resolveu, vazio(), null)).toBeNull();
  });

  it('o chat (CH-9 e CH-13): o recado a quem prepara tem o lugar dele — o da entrega não serve, nem o contrário', () => {
    for (const id of ['G8', 'G9']) {
      const r = sit(id).resolveu;
      expect(resolveuNoBanco(r, vazio(), null)).toEqual({ ok: false, motivo: 'nenhum recado gravado' });
      expect(resolveuNoBanco(r, { ...vazio(), recados: [{ vai: 'loja', querFalar: false }] }, null)).toEqual({
        ok: false,
        motivo: 'o recado foi para a tela da loja (era para a cozinha)',
      });
      expect(resolveuNoBanco(r, { ...vazio(), recados: [{ vai: 'loja', querFalar: false }, { vai: 'cozinha', querFalar: false }] }, null)).toEqual({
        ok: true,
        motivo: 'o recado à cozinha ficou no pedido',
      });
    }
    expect(resolveuNoBanco(sit('G1').resolveu, { ...vazio(), recados: [{ vai: 'cozinha', querFalar: false }] }, null)).toEqual({
      ok: false,
      motivo: 'o recado foi para a cozinha (era na tela da loja)',
    });
  });

  it('o chat: o cliente simulado sabe que está no app da plataforma e não faz outro pedido; a juíza sabe o canal; o WhatsApp não muda', () => {
    const g1 = instrucoesDoCliente(sit('G1'), 'Ana');
    expect(g1).toContain('chat do pedido no app do iFood');
    expect(g1).toContain('Você não vai fazer outro pedido por aqui');
    expect(g1).not.toContain('WhatsApp');
    expect(instrucoesDoCliente(sit('G3'), 'Ana')).toContain('app da 99');
    const a1 = instrucoesDoCliente(sit('A1'), 'Ana');
    expect(a1).not.toContain('chat do pedido');
    expect(a1).not.toContain('Você não vai fazer outro pedido');
    expect(conversaParaAJuiza(sit('G2'), [{ de: 'cliente', texto: 'oi' }])).toContain('Canal: o chat do pedido no app do iFood');
    expect(conversaParaAJuiza(sit('A1'), [{ de: 'cliente', texto: 'oi' }])).not.toContain('Canal:');
  });

  it('os preparos do chat: a entrega da loja, sem troco anotado; o X-Salada "sem cebola" do G4; o agendado do G6', () => {
    for (const p of ['chat_na_cozinha', 'chat_pronto', 'chat_saiu_com_entregador', 'chat_entregue'] as const)
      expect(montagemDoPreparo(p)).toEqual({ tipo: 'entrega', itens: ['x-bacon', 'coca'], forma: 'Dinheiro', troco: null });
    expect(montagemDoPreparo('chat_com_observacao')).toMatchObject({ tipo: 'entrega', itens: ['x-salada', 'batata'], obs: { 'x-salada': 'sem cebola' } });
    expect(montagemDoPreparo('chat_agendado')).toMatchObject({ tipo: 'entrega', forma: 'Cartão' });
    expect(sit('G4').preparo).toBe('chat_com_observacao');
    expect(sit('G6').preparo).toBe('chat_agendado');
  });
});
