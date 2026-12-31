import { OPCOES_DO_PERFIL, TEXTO_DEPOIS_DO_PERFIL, TITULO_DA_PERGUNTA, classificarRespostaDoPerfil, dicaDaPerguntaDoPerfil, textoDaPerguntaDoPerfil } from './pergunta-do-perfil';
import { linkDaPrivacidade } from '../whatsapp/links-do-robo';
import { blocoDoQueAconteceuDepois } from '../atendente/atendente.regras';

// A pergunta do perfil pelo WhatsApp (pedido do dono de 30/12/2026; mig 665): o texto, os botões, a leitura da resposta e a dica da IA.
describe('a pergunta do perfil', () => {
  it('o texto cabe na mensagem com botões, diz o que entra, que recusar não muda nada e como mudar depois', () => {
    const t = textoDaPerguntaDoPerfil('https://app.dmsregem.com/privacidade');
    expect(t.length).toBeLessThanOrEqual(1024);
    for (const parte of [TITULO_DA_PERGUNTA, 'dias e horários', 'quanto gasta', 'como paga', 'iFood e da 99 não entram', 'não muda seu pedido, o preço', 'PRIVACIDADE', 'https://app.dmsregem.com/privacidade'])
      expect(t).toContain(parte);
  });

  it('concordar aqui não promete nem libera oferta', () => {
    const tudo = [textoDaPerguntaDoPerfil('x'), ...Object.values(TEXTO_DEPOIS_DO_PERFIL)].join(' ').toLowerCase();
    expect(tudo).not.toMatch(/oferta|promo|cupom|campanha/);
  });

  it('os botões cabem no limite da Meta (20 letras), e o sim e o não têm o mesmo destaque', () => {
    expect(OPCOES_DO_PERFIL.map((o) => o.titulo)).toEqual(['Concordo', 'Não quero']);
    for (const o of OPCOES_DO_PERFIL) expect(o.titulo.length).toBeLessThanOrEqual(20);
  });

  it('o endereço da política é o do mesmo site do cardápio', () => {
    const antes = { c: process.env.CARDAPIO_PUBLIC_URL, a: process.env.APP_URL };
    delete process.env.CARDAPIO_PUBLIC_URL;
    process.env.APP_URL = 'https://loja.exemplo/';
    expect(linkDaPrivacidade()).toBe('https://loja.exemplo/privacidade');
    delete process.env.APP_URL;
    expect(linkDaPrivacidade()).toBe('https://app.dmsregem.com/privacidade');
    if (antes.c !== undefined) process.env.CARDAPIO_PUBLIC_URL = antes.c;
    if (antes.a !== undefined) process.env.APP_URL = antes.a;
  });
});

describe('a leitura da resposta', () => {
  const lida = (t: unknown, id?: string) => classificarRespostaDoPerfil(t, id)?.resposta ?? null;

  it('o botão manda pelo id, e o botão de outra mensagem não é resposta', () => {
    expect(classificarRespostaDoPerfil('Concordo', 'perfil_concordo')).toEqual({ resposta: 'continuou', peloBotao: true });
    expect(classificarRespostaDoPerfil('Não quero', 'perfil_nao')).toEqual({ resposta: 'recusou', peloBotao: true });
    expect(classificarRespostaDoPerfil('Não vou buscar', 'retirada_nao_vou')).toBeNull();
    expect(classificarRespostaDoPerfil('Sim', 'cancelar_sim')).toBeNull();
  });

  it('a frase curta que diz o mesmo', () => {
    for (const t of ['Concordo', 'concordo sim', 'eu concordo', 'Aceito', 'sim', 'Sim, concordo!', 'pode', 'pode sim', 'pode guardar', 'sim pode guardar', 'claro', 'claro que sim', '1', 'sim, obrigada', 'Autorizo'])
      expect([t, lida(t)]).toEqual([t, 'continuou']);
    for (const t of ['Não quero', 'nao', 'Não, obrigado', 'não concordo', 'não aceito', 'não pode', 'não autorizo', 'prefiro que não', 'melhor não', 'recuso', '2', 'eu não quero', 'não quero não'])
      expect([t, lida(t)]).toEqual([t, 'recusou']);
  });

  it('o que não é um sim nem um não claro vai ao atendente: um "concordo" não se presume', () => {
    for (const t of ['ok', 'beleza', 'blz', 'obrigado', 'tudo bem', '👍', 'por que vocês querem isso?', 'não quero cebola', 'pode mandar mais uma coca', 'sim, e coloca mais um x-bacon', 'cadê meu pedido', '', null, undefined])
      expect([t, lida(t)]).toEqual([t, null]);
  });
});

describe('a dica para a IA quando o cliente escreve em vez de tocar', () => {
  const em = new Date('2026-12-30T23:10:00Z');
  const depois = (...textos: [boolean, string][]) =>
    blocoDoQueAconteceuDepois({ mensagens: textos.map(([daLoja, texto]) => ({ daLoja, texto, tipo: 'text', em })), resolvidoEm: null, casoAberto: null });

  it('a pergunta saiu e não foi respondida: explica e diz que quem grava é o botão', () => {
    const d = dicaDaPerguntaDoPerfil(depois([true, textoDaPerguntaDoPerfil(linkDaPrivacidade())], [false, 'pra que isso?']));
    expect(d).toContain('Você não registra a resposta');
    expect(d).toContain('não toque no assunto do resumo');
  });

  it('já respondida, ou sem pergunta nenhuma: sem dica', () => {
    const pergunta: [boolean, string] = [true, textoDaPerguntaDoPerfil(linkDaPrivacidade())];
    for (const r of Object.values(TEXTO_DEPOIS_DO_PERFIL)) expect(dicaDaPerguntaDoPerfil(depois(pergunta, [false, 'Concordo'], [true, r]))).toBe('');
    expect(dicaDaPerguntaDoPerfil(depois([true, 'Seu pedido saiu para entrega']))).toBe('');
    expect(dicaDaPerguntaDoPerfil('')).toBe('');
  });
});
