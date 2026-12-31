import { randomUUID } from 'node:crypto';
import { areasDe } from '../mister-areas';
import { COMECO, linhaDoComeco } from './perfil.comeco';
import {
  botaoDaLinha, botaoDoComeco, chaveDaPergunta, desfeito, falaDoQuePreocupa, lerBotaoDoPerfil, lerChaveDaPergunta, lerDaIa, perguntaDoComeco, perguntaDoQuePercebeu, perguntaSeContinua, semBotoes, type AcaoNaLinha,
} from './perfil.conversa';

const id = randomUUID();
const tenant = randomUUID();
const linha = { id, assunto: 'Compras' as const, ordem: 'Mostrar a "lista" às 8h.', vezes: 9, de: 11, provaDesde: '2026-12-20' };

describe('os botões do perfil', () => {
  it('o que se escreve no botão é o que se lê dele', () => {
    for (const acao of ['sim', 'nao', 'fica', 'mudar', 'desfazer'] as AcaoNaLinha[]) expect(lerBotaoDoPerfil(botaoDaLinha(acao, id))).toEqual({ acao, id });
    for (const area of areasDe('presidente')) expect(lerBotaoDoPerfil(botaoDoComeco(tenant, 'preocupa', area))).toEqual({ acao: 'comeco', tenantId: tenant, pergunta: 'preocupa', resposta: area });
    expect(lerBotaoDoPerfil(botaoDoComeco(tenant, 'hora', 'pular'))).toEqual({ acao: 'comeco', tenantId: tenant, pergunta: 'hora', resposta: 'pular' });
  });

  it('botão torto não é lido', () => {
    for (const torto of [undefined, null, '', 'perfil:', `perfil:sim:${id}x`, `perfil:sim:${id.slice(1)}`, `perfil:tudo:${id}`, `outro:sim:${id}`, `perfil:comeco:${tenant}:nome:pular`, `perfil:comeco:${tenant}:hora:Pular`]) expect(lerBotaoDoPerfil(torto)).toBeNull();
    // Um número de área que não existe vira resposta que o começo recusa.
    expect(linhaDoComeco('preocupa', (lerBotaoDoPerfil(`perfil:comeco:${tenant}:preocupa:99`) as { resposta: string }).resposta, 'presidente')).toBeNull();
  });

  it('a pergunta guardada volta igual, e o que não é dela volta vazio', () => {
    expect(lerChaveDaPergunta(chaveDaPergunta({ linha: id }))).toEqual({ linha: id });
    for (const comeco of COMECO) expect(lerChaveDaPergunta(chaveDaPergunta({ comeco }))).toEqual({ comeco });
    for (const torto of [null, undefined, '', 'linha:', 'comeco:nome', `linha:${id} `]) expect(lerChaveDaPergunta(torto)).toBeNull();
  });
});

describe('as perguntas', () => {
  const todas = [perguntaDoQuePercebeu(linha), perguntaSeContinua(linha), ...(['presidente', 'gerente'] as const).flatMap((n) => COMECO.map((c) => perguntaDoComeco(c, tenant, n)))];

  it('cabem no WhatsApp: até três botões, com até 20 letras, e o identificador curto', () => {
    for (const r of todas) {
      expect(r.botoes!.length).toBeGreaterThan(1);
      expect(r.botoes!.length).toBeLessThanOrEqual(3);
      for (const b of r.botoes!) {
        expect(b.titulo.length).toBeLessThanOrEqual(20);
        expect(b.id.length).toBeLessThanOrEqual(120);
        expect(lerBotaoDoPerfil(b.id)).not.toBeNull();
      }
    }
  });

  it('cada botão do começo é uma resposta que o começo aceita', () => {
    for (const nivel of ['presidente', 'gerente'] as const)
      for (const c of COMECO)
        for (const b of perguntaDoComeco(c, tenant, nivel).botoes!) {
          const lido = lerBotaoDoPerfil(b.id)!;
          expect(lido.acao === 'comeco' && linhaDoComeco(lido.pergunta, lido.resposta, nivel)).toBeTruthy();
        }
  });

  it('a do que ele percebeu mostra a conta, e sem botão a frase diz como responder', () => {
    expect(todas[0].texto).toBe('Uma coisa que eu percebi em Compras: "Mostrar a \'lista\' às 8h". Foi assim 9 de 11 vezes, desde 20/12. Faço sempre assim?');
    expect(semBotoes(todas[0])).toBe(`${todas[0].texto}\nResponda "é isso" ou "não é".`);
    expect(semBotoes(todas[1])).toContain('Continua assim?\nResponda "continua assim" ou "mudou".');
    expect(semBotoes({ texto: 'Oi' })).toBe('Oi');
  });

  it('depois do desfazer, a frase diz o que vale', () => {
    expect(desfeito({ assunto: 'Estoque', ordem: 'Validade junta.', situacao: 'ativa' })).toBe('Desfeito. Voltou a valer: Estoque: Validade junta.');
    expect(desfeito({ assunto: 'Estoque', ordem: 'Validade junta.', situacao: 'proposta' })).toContain('voltou a esperar a sua resposta');
    expect(desfeito({ assunto: 'Estoque', ordem: 'Validade junta.', situacao: 'apagada' })).toBe('Desfeito. Isto não vale mais.');
    expect(desfeito(null)).toBe('Desfeito. Isto não vale mais.');
    expect([falaDoQuePreocupa('É o que mais me preocupa hoje.'), falaDoQuePreocupa('Falar direto.')]).toEqual([true, false]);
  });
});

describe('o que a IA mandou na ferramenta', () => {
  const com = (en: Record<string, unknown>, falas: string[] = [], nivel: 'presidente' | 'gerente' = 'presidente') => lerDaIa({ ...en, __origem: { resultados: [], falas } }, String(en.assunto ?? ''), nivel);

  it('o valor só entra se saiu da pessoa', () => {
    const en = { assunto: 'Financeiro', texto: 'Chamar na hora só acima disso', limite: 1000, oque: 'limite' };
    expect(com(en, ['de dinheiro só me chama na hora se passar de mil'])).toEqual({ assunto: 'Financeiro', sobre: 'limite', ordem: 'Chamar na hora só acima disso (R$ 1.000,00)', limiteCentavos: 100_000 });
    expect(com(en, ['de dinheiro só me chama se for muito'])).toEqual({ erro: 'R$ 1.000,00 não saiu do que a pessoa disse. Pergunte qual é o valor.' });
    expect(com({ assunto: 'Financeiro', texto: 'Chamar só acima de R$ 500,00' }, [])).toMatchObject({ erro: expect.stringContaining('R$ 500,00') });
  });

  it('campo vazio é "não disse"', () => {
    expect(com({ assunto: 'Marketing', texto: 'Só no domingo à noite', oque: '', limite: 0 })).toEqual({ assunto: 'Marketing', sobre: 'hora', ordem: 'Só no domingo à noite', limiteCentavos: null });
  });

  it('a recusa diz ao Mister por onde se faz', () => {
    expect(com({ assunto: 'Jeito de falar', texto: 'Não me mande nada entre 22h e 8h' })).toMatchObject({ erro: expect.stringContaining('meus_avisos com acao horario') });
    expect(com({ assunto: 'Estoque', texto: 'Não me mande mais nada de estoque' })).toMatchObject({ erro: expect.stringContaining('meus_avisos com acao calar') });
    expect(com({ assunto: 'Financeiro', texto: 'Só de manhã' }, [], 'gerente')).toMatchObject({ erro: expect.stringContaining('não é desta pessoa') });
  });
});
