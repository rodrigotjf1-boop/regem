import { acompanharPedido, horaDoPedido, motivoDoAtraso, situacaoComAVolta } from './acompanhar-pedido';
import type { PrazoDoPedido } from '../../common/prazo-do-pedido';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "Cadê meu pedido?" com a previsão real (26/11/2026): o que o atendente recebe de cada pedido em andamento.
const BASE = 'https://app.dmsregem.com';
// 26/11/2026 19:40 em São Paulo (UTC−3).
const as = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00-03:00`);

describe('o acompanhamento do pedido para o atendente', () => {
  it('a entrega da loja que saiu e é a vez do cliente: as horas, a previsão e o link de acompanhar — nunca a parada', () => {
    const a = acompanharPedido(
      {
        status: 'despachado',
        tipo: 'entrega',
        canal: 'cardapio',
        criadoEm: as('19:40'),
        confirmadoEm: as('19:41'),
        prontoEm: as('20:02'),
        despachadoEm: as('20:05'),
        rastreioToken: 'tok123',
        // O que vier a mais na linha (a ordem na saída, de uma versão antiga) não vira parada.
        ordemParada: 2,
      } as any,
      { basePublica: BASE, chegaPorVoltaDe: '20h35', esperaAVez: false },
    );
    expect(a).toEqual({
      quemEntrega: 'loja',
      recebidoAs: '19h40',
      aceitoAs: '19h41',
      prontoAs: '20h02',
      saiuAs: '20h05',
      chegaPorVoltaDe: '20h35',
      esperaAVez: false,
      avisaNaVez: false,
      agendadoPara: null,
      linkAcompanhar: 'https://app.dmsregem.com/r/tok123',
      acompanhaPeloApp: null,
      contatoDoEntregador: null,
      entregadorAvisado: false,
      // Sem o prazo da loja (não veio `prazo`): sem previsão nem atraso — não inventar.
      previstoAte: null,
      atrasadoMin: null,
      aHoraJaPassou: null,
      motivoDoAtraso: null,
      chamarAEquipe: false,
      lojaAvisouOAtraso: false,
      avisaSozinhoSeAtrasar: false,
      // Sem a leitura do aviso "chegando" (não veio): null — o atendente não promete.
      avisoDeChegada: null,
      // O "saiu para entrega" já passou.
      avisaAqui: null,
      // A coluna do código não foi lida: não se afirma nem se nega (ERR-2111).
      codigoNaEntrega: null,
    });
  });

  // ERR-2055 (a noite de 26/12/2026): o atendente prometeu o aviso de pronto a quem pediu pelo Anota AI, que não recebe nada por aqui.
  it('o aviso que o Regem manda sozinho (pronto para retirar, saiu para a entrega): só no pedido do canal do Regem e só enquanto falta', () => {
    const avisa = (p: any) => acompanharPedido(p, { basePublica: BASE })!.avisaAqui;
    for (const tipo of ['retirada', 'entrega']) {
      expect([tipo, avisa({ status: 'confirmado', tipo, canal: 'cardapio' })]).toEqual([tipo, true]);
      expect([tipo, avisa({ status: 'confirmado', tipo, canal: 'anotaai' })]).toEqual([tipo, false]);
      expect([tipo, avisa({ status: 'despachado', tipo, canal: 'cardapio' })]).toEqual([tipo, null]);
    }
    expect(avisa({ status: 'pronto', tipo: 'entrega', canal: 'cardapio' })).toBe(true); // falta o "saiu"
    expect(avisa({ status: 'pronto', tipo: 'retirada', canal: 'cardapio' })).toBeNull();
    expect(avisa({ status: 'confirmado', tipo: 'entrega', canal: 'ifood', raw: { delivery: { deliveredBy: 'IFOOD' } } })).toBeNull();
    expect(avisa({ status: 'confirmado', tipo: 'entrega' })).toBeNull(); // sem o canal, não se sabe
    // Mig 652: a retirada do Anota AI na loja que ligou o aviso de "pronto"; a entrega dele e o que já ficou pronto, não.
    const ligado = (p: any) => acompanharPedido({ canal: 'anotaai', ...p }, { basePublica: BASE, prontoAvisado: true })!.avisaAqui;
    expect([ligado({ status: 'confirmado', tipo: 'retirada' }), ligado({ status: 'confirmado', tipo: 'entrega' }), ligado({ status: 'pronto', tipo: 'retirada' })]).toEqual([true, false, null]);
  });

  // F6 da 10ª rodada (03/12/2026): o aviso "chegando" só na entrega da LOJA e só se bate com a situação de agora.
  it('o aviso "chegando": só na entrega da loja; "vai avisar"/"já avisado" só no que saiu, "quando sair" só no que não saiu', () => {
    const vai = { situacao: 'vaiAvisar' as const, minutosAntes: 3 };
    const quando = { situacao: 'quandoSair' as const, minutosAntes: null };
    const sem = { situacao: 'semAviso' as const, minutosAntes: null };
    const saiu = { status: 'despachado', tipo: 'entrega', canal: 'cardapio' };
    const cozinha = { status: 'confirmado', tipo: 'entrega', canal: 'cardapio' };
    const aviso = (p: any, a: any) => acompanharPedido(p, { basePublica: BASE, avisoDeChegada: a })!.avisoDeChegada;
    expect(aviso(saiu, vai)).toEqual(vai);
    expect(aviso(saiu, { situacao: 'jaAvisado', minutosAntes: null })).toEqual({ situacao: 'jaAvisado', minutosAntes: null });
    expect(aviso(cozinha, quando)).toEqual(quando);
    expect(aviso(saiu, sem)).toEqual(sem);
    expect(aviso(cozinha, sem)).toEqual(sem);
    // não bate com a situação de agora (a leitura é de um instante antes): não promete
    expect(aviso(cozinha, vai)).toBeNull();
    expect(aviso(saiu, quando)).toBeNull();
    // retirada e a entrega da plataforma: nunca, mesmo que venha
    expect(aviso({ status: 'despachado', tipo: 'retirada', canal: 'cardapio' }, vai)).toBeNull();
    expect(aviso({ status: 'despachado', tipo: 'entrega', canal: 'ifood', raw: { delivery: { deliveredBy: 'IFOOD' } } }, vai)).toBeNull();
  });

  // Q3 / C3 (30/11/2026 — "cadê meu pedido?" com o pedido ainda na loja): até quando a loja prometeu, quanto passou e quando
  // chamar a equipe sem perguntar. A conta é a do aviso automático de atraso (mig 347): entrada + prometido (+ tolerância).
  describe('o prazo da loja e o atraso (C3)', () => {
    const prazo: PrazoDoPedido = {
      prometidoMin: 40,
      prometidoAte: as('20:20'),
      fonte: 'loja',
      toleranciaMin: 10,
      lojaAvisouOAtraso: false,
      avisaSozinhoSeAtrasar: false,
      cozinhaCheia: false,
      chovendo: false,
    };
    const naCozinha = { status: 'confirmado', tipo: 'entrega', canal: 'cardapio', criadoEm: as('19:40') };

    it('dentro do prazo: a previsão, sem atraso e sem chamar ninguém', () => {
      const a = acompanharPedido(naCozinha, { basePublica: BASE, prazo, agora: as('20:05') })!;
      expect(a).toMatchObject({ previstoAte: '20h20', atrasadoMin: null, aHoraJaPassou: null, chamarAEquipe: false, lojaAvisouOAtraso: false });
    });

    it('passou do prometido mas não da tolerância: os minutos de atraso, ainda sem chamar a equipe', () => {
      const a = acompanharPedido(naCozinha, { basePublica: BASE, prazo, agora: as('20:27') })!;
      expect(a).toMatchObject({ previstoAte: '20h20', atrasadoMin: 7, chamarAEquipe: false });
      // C17 (ERR-2145): a hora vencida chega ao atendente dizendo que venceu.
      expect(a.aHoraJaPassou).toBe('20h20 JÁ PASSOU: diga "a previsão era até 20h20", nunca "a previsão é até" nem "com previsão até". Não há uma hora nova.');
      // Exatamente no limite (entrada + prometido + tolerância) ainda não passou — a régua do aviso é "<" agora.
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo, agora: as('20:30') })!.chamarAEquipe).toBe(false);
    });

    // C2 da 4ª rodada (02/12/2026): o atendente só promete "eu aviso se atrasar" quando o Regem avisa sozinho — e o aviso
    // sai uma vez: depois de avisado, não há outro a prometer.
    it('o aviso automático que VAI sair, e que não sai de novo depois de avisado', () => {
      const liga = { ...prazo, avisaSozinhoSeAtrasar: true };
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo: liga, agora: as('20:05') })!.avisaSozinhoSeAtrasar).toBe(true);
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo: { ...liga, lojaAvisouOAtraso: true }, agora: as('20:31') })!.avisaSozinhoSeAtrasar).toBe(false);
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo, agora: as('20:05') })!.avisaSozinhoSeAtrasar).toBe(false);
    });

    it('passou da tolerância na cozinha: chama a equipe direto; o aviso automático que já saiu vem junto', () => {
      const a = acompanharPedido(naCozinha, { basePublica: BASE, prazo: { ...prazo, lojaAvisouOAtraso: true }, agora: as('20:31') })!;
      expect(a).toMatchObject({ previstoAte: '20h20', atrasadoMin: 11, chamarAEquipe: true, lojaAvisouOAtraso: true });
    });

    it('saiu com a previsão ao vivo do entregador: o atraso aparece, mas a notícia é a chegada — sem chamar a equipe', () => {
      const saiu = { ...naCozinha, status: 'despachado', despachadoEm: as('20:25') };
      const com = acompanharPedido(saiu, { basePublica: BASE, prazo, chegaPorVoltaDe: '20h40', agora: as('20:35') })!;
      expect(com).toMatchObject({ chegaPorVoltaDe: '20h40', atrasadoMin: 15, chamarAEquipe: false });
      expect(com.aHoraJaPassou).toContain('A hora que vale agora é a do chegaPorVoltaDe (20h40).');
      // Sem o GPS (o entregador sem o app aberto), a equipe é quem descobre onde ele está.
      const sem = acompanharPedido(saiu, { basePublica: BASE, prazo, agora: as('20:35') })!;
      expect(sem).toMatchObject({ chegaPorVoltaDe: null, atrasadoMin: 15, chamarAEquipe: true });
    });

    it('retirada: atrasa enquanto está na cozinha; pronta para buscar não está atrasada', () => {
      const retirada = { status: 'confirmado', tipo: 'retirada', canal: 'cardapio', criadoEm: as('19:40') };
      const p20: PrazoDoPedido = { ...prazo, prometidoMin: 20, prometidoAte: as('20:00') };
      expect(acompanharPedido(retirada, { basePublica: BASE, prazo: p20, agora: as('20:15') })!).toMatchObject({
        previstoAte: '20h00',
        atrasadoMin: 15,
        chamarAEquipe: true,
      });
      expect(acompanharPedido({ ...retirada, status: 'pronto' }, { basePublica: BASE, prazo: p20, agora: as('20:15') })!).toMatchObject({
        previstoAte: null,
        atrasadoMin: null,
        chamarAEquipe: false,
      });
    });

    it('sem prazo: o agendado, a entrega da plataforma e a loja sem o tempo informado', () => {
      const agora = as('21:30');
      const agendado = { ...naCozinha, retiradaTipo: 'agendado', agendamento: as('21:00') };
      expect(acompanharPedido(agendado, { basePublica: BASE, prazo, agora })!).toMatchObject({ previstoAte: null, chamarAEquipe: false });
      const plataforma = { status: 'confirmado', tipo: 'entrega', canal: 'ifood', raw: { delivery: { deliveredBy: 'IFOOD' } }, criadoEm: as('19:40') };
      const daPlataforma = acompanharPedido(plataforma, { basePublica: BASE, prazo, agora })!;
      expect(daPlataforma.quemEntrega).toBe('plataforma');
      expect(daPlataforma).toMatchObject({ previstoAte: null, atrasadoMin: null, chamarAEquipe: false });
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo: { ...prazo, prometidoMin: 0 }, agora })!).toMatchObject({
        previstoAte: null,
        chamarAEquipe: false,
      });
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo: null, agora })!).toMatchObject({ previstoAte: null, chamarAEquipe: false });
    });

    // F2 do tempo estimado (06/12/2026): o iFood, a 99 e o Anota Aí mandam no pedido a hora que prometeram ao cliente.
    it('a promessa do app (iFood com o entregador da loja): a previsão é a hora que o app mandou, e a tolerância vale igual', () => {
      const doIfood = { status: 'confirmado', tipo: 'entrega', canal: 'ifood', raw: { delivery: { deliveredBy: 'MERCHANT' } }, criadoEm: as('19:40') };
      // O app prometeu 20h32 (52 min): a hora ABSOLUTA do app manda, não a entrada + o tempo da loja.
      const doApp: PrazoDoPedido = { ...prazo, prometidoMin: 52, prometidoAte: as('20:32'), fonte: 'ifood' };
      expect(acompanharPedido(doIfood, { basePublica: BASE, prazo: doApp, agora: as('20:25') })!).toMatchObject({
        quemEntrega: 'loja',
        previstoAte: '20h32',
        atrasadoMin: null,
        chamarAEquipe: false,
      });
      expect(acompanharPedido(doIfood, { basePublica: BASE, prazo: doApp, agora: as('20:40') })!).toMatchObject({ atrasadoMin: 8, chamarAEquipe: false });
      expect(acompanharPedido(doIfood, { basePublica: BASE, prazo: doApp, agora: as('20:45') })!).toMatchObject({ atrasadoMin: 13, chamarAEquipe: true });
      // O mesmo pedido com o entregador do iFood: o app dele mostra a previsão ao vivo — a promessa da entrada não vai.
      const comOEntregadorDoIfood = { ...doIfood, raw: { delivery: { deliveredBy: 'IFOOD' } } };
      expect(acompanharPedido(comOEntregadorDoIfood, { basePublica: BASE, prazo: doApp, agora: as('20:45') })!).toMatchObject({
        quemEntrega: 'plataforma',
        previstoAte: null,
        atrasadoMin: null,
        motivoDoAtraso: null,
        chamarAEquipe: false,
      });
    });

    it('o motivo do atraso: "muitos pedidos" só no pedido atrasado e com a cozinha cheia — nunca no prazo, nunca inventado', () => {
      const cheia: PrazoDoPedido = { ...prazo, cozinhaCheia: true };
      // no prazo: nada a explicar
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo: cheia, agora: as('20:05') })!.motivoDoAtraso).toBeNull();
      // atrasou com a cozinha cheia: o motivo
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo: cheia, agora: as('20:27') })!).toMatchObject({
        atrasadoMin: 7,
        motivoDoAtraso: 'cozinhaCheia',
      });
      // atrasou sem a cozinha cheia (ou sem a leitura): só a desculpa
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo, agora: as('20:27') })!.motivoDoAtraso).toBeNull();
      // a retirada pronta não está atrasada: sem motivo
      const pronta = { status: 'pronto', tipo: 'retirada', canal: 'cardapio', criadoEm: as('19:40') };
      expect(acompanharPedido(pronta, { basePublica: BASE, prazo: cheia, agora: as('20:27') })!.motivoDoAtraso).toBeNull();
    });

    // F2b (mig 561): a chuva confirmada (o botão "Está chovendo" ou a estação) — o protótipo, casos b, c e e.
    it('o motivo "chuva": no pedido atrasado que saiu, a chuva vence a cozinha cheia; na cozinha, a cozinha cheia vence', () => {
      const saiuPelaLoja = { ...naCozinha, status: 'despachado' };
      const chuva: PrazoDoPedido = { ...prazo, chovendo: true };
      const chuvaECheia: PrazoDoPedido = { ...prazo, chovendo: true, cozinhaCheia: true };
      // no prazo, nem a chuva vira desculpa
      expect(acompanharPedido(saiuPelaLoja, { basePublica: BASE, prazo: chuva, agora: as('20:05') })!.motivoDoAtraso).toBeNull();
      // saiu e atrasou com chuva: a chuva (a pista molhada segura a entrega), mesmo com a cozinha cheia
      expect(acompanharPedido(saiuPelaLoja, { basePublica: BASE, prazo: chuvaECheia, agora: as('20:27') })!.motivoDoAtraso).toBe('chuva');
      // na cozinha: a cozinha cheia vence; sem ela, a chuva
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo: chuvaECheia, agora: as('20:27') })!.motivoDoAtraso).toBe('cozinhaCheia');
      expect(acompanharPedido(naCozinha, { basePublica: BASE, prazo: chuva, agora: as('20:27') })!.motivoDoAtraso).toBe('chuva');
      // saiu sem chuva, com a cozinha cheia: a cozinha (saiu tarde por isso)
      expect(acompanharPedido(saiuPelaLoja, { basePublica: BASE, prazo: { ...prazo, cozinhaCheia: true }, agora: as('20:27') })!.motivoDoAtraso).toBe('cozinhaCheia');
      // a chuva "não sei" (sem marca) nunca vira motivo
      expect(acompanharPedido(saiuPelaLoja, { basePublica: BASE, prazo, agora: as('20:27') })!.motivoDoAtraso).toBeNull();
    });

    it('a regra do motivo, sozinha: as quatro combinações e o "saiu"', () => {
      expect(motivoDoAtraso({ chovendo: false, cozinhaCheia: false }, true)).toBeNull();
      expect(motivoDoAtraso({ chovendo: true, cozinhaCheia: false }, false)).toBe('chuva');
      expect(motivoDoAtraso({ chovendo: true, cozinhaCheia: true }, false)).toBe('cozinhaCheia');
      expect(motivoDoAtraso({ chovendo: true, cozinhaCheia: true }, true)).toBe('chuva');
      expect(motivoDoAtraso({ chovendo: false, cozinhaCheia: true }, true)).toBe('cozinhaCheia');
    });
  });

  it('o que voltou com o entregador de fora: nada do caminho vale, a equipe é chamada, e a IA recebe o que dizer', () => {
    const despachado = { status: 'despachado', tipo: 'entrega', canal: 'cardapio', codigoEntrega: '4821', rastreioToken: 'abc' };
    const mais = { basePublica: BASE, chegaPorVoltaDe: '20h35', esperaAVez: true, avisoDeChegada: { situacao: 'vaiAvisar', minutosAntes: null } as const };
    const naLoja = acompanharPedido(despachado, { ...mais, volta: { naLoja: true, em: new Date('2026-12-30T23:40:00Z') } })!;
    expect(naLoja).toMatchObject({ chegaPorVoltaDe: null, esperaAVez: false, avisoDeChegada: null, codigoNaEntrega: null, chamarAEquipe: true });
    expect(naLoja.naoFoiEntregue).toMatch(/^O entregador não conseguiu entregar e o pedido voltou para a loja às 20h40\. Peça desculpas, conte isso e chame a equipe/);
    expect(situacaoComAVolta(naLoja, 'saiu para entrega')).toBe('não foi entregue: a equipe combina a nova entrega');
    const voltando = acompanharPedido(despachado, { ...mais, volta: { naLoja: false, em: new Date('2026-12-30T23:40:00Z') } })!;
    expect(voltando.naoFoiEntregue).toContain('está trazendo o pedido de volta para a loja');
    // Sem a volta, e fora da entrega da loja que saiu (mesmo que alguém mande): nem o campo aparece.
    for (const p of [despachado, { ...despachado, status: 'pronto' }, { ...despachado, tipo: 'retirada' }]) {
      const a = acompanharPedido(p, { ...mais, volta: p === despachado ? null : { naLoja: true, em: new Date() } })!;
      expect(a).not.toHaveProperty('naoFoiEntregue');
      expect(situacaoComAVolta(a, 'a de sempre')).toBe('a de sempre');
    }
  });

  // Q6 (30/11/2026 — o dono: "se tiver contato liberado, já encaminhar ao cliente se ele quiser").
  it('o contato do entregador e o "já avisado": só no pedido que saiu com o entregador da loja, mesmo que alguém mande', () => {
    const contato = { nome: 'Bruna', telefone: '(21) 98888-7777' };
    const saiu = acompanharPedido({ status: 'despachado', tipo: 'entrega', canal: 'cardapio' }, { basePublica: BASE, contatoDoEntregador: contato, entregadorAvisado: true })!;
    expect([saiu.contatoDoEntregador, saiu.entregadorAvisado]).toEqual([contato, true]);
    // sem a permissão (null) ou com um telefone vazio: nada
    const semPermissao = acompanharPedido({ status: 'despachado', tipo: 'entrega', canal: 'cardapio' }, { basePublica: BASE, contatoDoEntregador: null })!;
    expect([semPermissao.contatoDoEntregador, semPermissao.entregadorAvisado]).toEqual([null, false]);
    const vazio = acompanharPedido({ status: 'despachado', tipo: 'entrega', canal: 'cardapio' }, { basePublica: BASE, contatoDoEntregador: { nome: 'X', telefone: '' } })!;
    expect(vazio.contatoDoEntregador).toBeNull();
    // ainda na cozinha, retirada, o entregador do iFood: nunca, mesmo que venha
    for (const p of [
      { status: 'confirmado', tipo: 'entrega', canal: 'cardapio' },
      { status: 'despachado', tipo: 'retirada', canal: 'cardapio' },
      { status: 'despachado', tipo: 'entrega', canal: 'ifood', raw: { delivery: { deliveredBy: 'IFOOD' } } },
    ]) {
      const a = acompanharPedido(p, { basePublica: BASE, contatoDoEntregador: contato, entregadorAvisado: true })!;
      expect([p, a.contatoDoEntregador, a.entregadorAvisado]).toEqual([p, null, false]);
    }
  });

  // A VEZ DO CLIENTE (pedido do dono, 07/12/2026): na rua, com outra entrega do entregador antes — sem a previsão, sem o contato,
  // e nada de paradas; o "já avisado" continua (é do app do entregador). Só na entrega da loja que saiu, mesmo que alguém mande.
  it('esperando a vez: sem previsão e sem o contato do entregador, nunca a parada; só na entrega da loja que saiu', () => {
    const contato = { nome: 'Bruna', telefone: '(21) 98888-7777' };
    const naRua = { status: 'despachado', tipo: 'entrega', canal: 'cardapio', despachadoEm: as('20:05'), rastreioToken: 'tok' };
    const a = acompanharPedido(naRua, {
      basePublica: BASE,
      chegaPorVoltaDe: '20h35',
      esperaAVez: true,
      contatoDoEntregador: contato,
      entregadorAvisado: true,
    })!;
    expect(a).toMatchObject({
      quemEntrega: 'loja',
      saiuAs: '20h05',
      esperaAVez: true,
      chegaPorVoltaDe: null,
      contatoDoEntregador: null,
      entregadorAvisado: true,
      linkAcompanhar: 'https://app.dmsregem.com/r/tok',
    });
    expect(Object.keys(a)).not.toContain('parada');
    expect(JSON.stringify(a)).not.toMatch(/parada|suaEntrega/);
    // Na cozinha, retirada, o entregador do iFood: a vez não existe, mesmo que alguém mande.
    for (const p of [
      { status: 'confirmado', tipo: 'entrega', canal: 'cardapio' },
      { status: 'despachado', tipo: 'retirada', canal: 'cardapio' },
      { status: 'despachado', tipo: 'entrega', canal: 'ifood', raw: { delivery: { deliveredBy: 'IFOOD' } } },
    ])
      expect([p, acompanharPedido(p, { basePublica: BASE, esperaAVez: true })!.esperaAVez]).toEqual([p, false]);
    // Sem o campo (o caminho que não lê a vez): como sempre.
    expect(acompanharPedido(naRua, { basePublica: BASE, chegaPorVoltaDe: '20h35' })).toMatchObject({ esperaAVez: false, chegaPorVoltaDe: '20h35' });
  });

  // ERR-1950: quem faz sair o "está indo até você" é o entregador, no app. Com o app dele fechado (ou sem saber), o atendente não promete.
  it('esperando a vez: o aviso da vez só é prometido com o app do entregador ligado; fora da espera, nunca', () => {
    const naRua = { status: 'despachado', tipo: 'entrega', canal: 'cardapio', despachadoEm: as('20:05'), rastreioToken: 'tok' };
    const promete = (p: any, extra: any) => acompanharPedido(p, { basePublica: BASE, ...extra })!.avisaNaVez;
    expect([
      promete(naRua, { esperaAVez: true, appLigado: true }),
      promete(naRua, { esperaAVez: true, appLigado: false }),
      promete(naRua, { esperaAVez: true }),
      promete(naRua, { esperaAVez: false, appLigado: true }),
      promete({ ...naRua, status: 'confirmado' }, { esperaAVez: true, appLigado: true }),
      promete({ ...naRua, tipo: 'retirada' }, { esperaAVez: true, appLigado: true }),
    ]).toEqual([true, false, false, false, false, false]);
  });

  it('em preparo: sem "saiu" e sem previsão (mesmo que alguém mande)', () => {
    const a = acompanharPedido(
      { status: 'confirmado', tipo: 'entrega', canal: 'cardapio', criadoEm: as('19:40'), confirmadoEm: as('19:41'), despachadoEm: as('20:05') },
      { basePublica: BASE, chegaPorVoltaDe: '20h35' },
    )!;
    expect(a.saiuAs).toBeNull();
    expect(a.chegaPorVoltaDe).toBeNull();
    expect(a.esperaAVez).toBe(false);
    expect(a.aceitoAs).toBe('19h41');
  });

  it('o entregador do iFood: acompanha pelo app, sem previsão nossa e sem o nosso link', () => {
    const a = acompanharPedido(
      { status: 'despachado', tipo: 'entrega', canal: 'ifood', raw: { delivery: { deliveredBy: 'IFOOD' } }, despachadoEm: as('20:05'), rastreioToken: 'tok' },
      { basePublica: BASE, chegaPorVoltaDe: '20h35' },
    )!;
    expect(a).toMatchObject({ quemEntrega: 'plataforma', saiuAs: '20h05', chegaPorVoltaDe: null, linkAcompanhar: null, acompanhaPeloApp: 'pelo app do iFood' });
    const n99 = acompanharPedido({ status: 'despachado', tipo: 'entrega', canal: '99food', raw: { delivery_type: 1 } }, { basePublica: BASE })!;
    expect(n99).toMatchObject({ quemEntrega: 'plataforma', acompanhaPeloApp: 'pelo app da 99' });
  });

  it('retirada: sem "saiu"; o agendado com o dia e a hora', () => {
    const r = acompanharPedido({ status: 'pronto', tipo: 'retirada', canal: 'cardapio', prontoEm: as('20:02'), rastreioToken: 't' }, { basePublica: BASE })!;
    expect(r).toMatchObject({ quemEntrega: 'retirada', prontoAs: '20h02', saiuAs: null, linkAcompanhar: 'https://app.dmsregem.com/r/t' });
    const ag = acompanharPedido({ status: 'novo', tipo: 'entrega', canal: 'cardapio', retiradaTipo: 'agendado', agendamento: new Date('2026-11-28T23:00:00Z') }, { basePublica: BASE })!;
    expect(ag.agendadoPara).toBe('28/11 às 20h00');
  });

  // ERR-2111 (a rodada da .f103, 30/12/2026): sem o campo, o atendente disse "não existe código de entrega" num pedido que tinha.
  it('o código na entrega: diz SE tem e onde o cliente o vê, nunca o número', () => {
    const codigo = (p: any) => acompanharPedido({ status: 'despachado', tipo: 'entrega', canal: 'cardapio', rastreioToken: 't', ...p }, { basePublica: BASE })!;
    const com = codigo({ codigoEntrega: '4821' });
    expect(com.codigoNaEntrega).toBe('naPagina');
    expect(JSON.stringify(com)).not.toContain('4821');
    // A loja que desligou o código (mig 348) grava o pedido sem ele; a coluna que não foi lida não é "não tem".
    expect(codigo({ codigoEntrega: null }).codigoNaEntrega).toBe('semCodigo');
    expect(codigo({ codigoEntrega: '  ' }).codigoNaEntrega).toBe('semCodigo');
    expect(codigo({}).codigoNaEntrega).toBeNull();
    // Sem a página para mandar, não há onde ele ver.
    expect(codigo({ codigoEntrega: '4821', rastreioToken: null }).codigoNaEntrega).toBeNull();
    // iFood e 99 com o entregador da loja: o código é do aplicativo, mesmo com um sorteado na linha; com o entregador deles, é com eles.
    expect(codigo({ canal: 'ifood', codigoEntrega: '4821', raw: { delivery: { deliveredBy: 'MERCHANT' } } }).codigoNaEntrega).toBe('noAppDoPedido');
    expect(codigo({ canal: '99food', codigoEntrega: '4821', raw: { delivery_type: 2 } }).codigoNaEntrega).toBe('noAppDoPedido');
    expect(codigo({ canal: '99food', codigoEntrega: '4821', raw: { delivery_type: 1 } }).codigoNaEntrega).toBeNull();
    expect(codigo({ tipo: 'retirada', status: 'pronto', codigoEntrega: '4821' }).codigoNaEntrega).toBeNull();
  });

  it('pedido encerrado ou cancelado: nada (o texto da situação basta); sem base https, sem link', () => {
    for (const status of ['entregue', 'concluido', 'cancelado', '']) expect(acompanharPedido({ status, tipo: 'entrega' }, { basePublica: BASE })).toBeNull();
    expect(acompanharPedido({ status: 'novo', tipo: 'entrega', canal: 'cardapio', rastreioToken: 't' }, { basePublica: 'http://inseguro' })!.linkAcompanhar).toBeNull();
    expect(horaDoPedido(null)).toBeNull();
    expect(horaDoPedido('lixo')).toBeNull();
  });
});
