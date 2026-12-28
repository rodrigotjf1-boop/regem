import { SINAIS, ehCodigoDoSinal } from '../../common/triagem';
import {
  DICA_DO_MENOR_ANTES, DICA_DOS_DADOS, DICA_DOS_DADOS_NA_SEQUENCIA, SINAL_DA_FALA, chamadoDaFala, dicaDaFala, falaDelicada, falaDelicadaNoCaso, menorNaConversa,
} from './fala-delicada';

// A fala que não espera a IA (AG5 do plano dos agentes): o que conta e, tão importante, o que NÃO conta — a fala que entra por
// engano tira o robô da conversa de um cliente que só queria pedir.
describe('reconhecer a fala delicada', () => {
  it.each([
    'comi aí ontem e passei mal',
    'Minha filha passou muito mal depois do lanche',
    'a gente passou mal com o pedido de ontem',
    'tô passando mal desde que comi o x-tudo',
    'o hambúrguer me fez mal',
    'esse lanche fez mal pra minha mãe',
    'acho que é intoxicação alimentar',
    'meu marido ficou intoxicado',
    'vomitei a noite toda',
    'está com vômito e febre',
    'fiquei com diarreia depois do açaí',
    'dor de barriga a noite inteira por causa do molho',
    'ele tá com falta de ar',
    'teve uma reação alérgica ao camarão',
    'a boca dela inchou',
    'minha garganta tá fechando',
    'inchou a minha boca toda',
    'fui parar no hospital por causa do pastel',
    'PASSEI MAL!!!',
    'oi\nboa noite\npassei mal com o lanche',
    'passei mal a noite toda',
    'não gostei, passei mal', // a negação é de outra frase
    'não tô bem passei mal com o lanche',
    'não consegui dormir passei mal a noite',
    'meu filho foi parar na UPA',
  ])('saúde: %s', (fala) => expect(falaDelicada(fala)).toBe('saude'));

  it.each([
    'passei mal o endereço, é rua 12',
    'acho que passei mal meu número',
    'tô passando mal de fome, anda logo',
    'passando mal de tanto rir kkk',
    'passando mal de vontade de um x-bacon',
    'ninguém passou mal, só achei frio',
    'ninguém teve diarreia não',
    'não tô com falta de ar, só tosse',
    'a falta de ar condicionado na loja tá demais',
    'minha entrega foi parar no hospital, endereço errado',
    'o cara fechou o portão e não achou a casa',
    'não passei mal não, tava ótimo',
    'nunca me fez mal',
    'dor de barriga de tanto rir',
    'feijoada faz mal à noite?',
    'meu filho tem alergia a camarão, o molho leva?', // a alergia perguntada é do atendente (regra do dono)
    'tem lactose?',
    'entrega no hospital municipal, por favor',
    'a entrega atrasou e o atendimento foi mal feito',
    'o pneu do carro inchou',
    'foi mal, errei o pedido',
    '',
  ])('não é saúde: %s', (fala) => expect(falaDelicada(fala)).toBeNull());

  it.each([
    'tenho 16 anos, vocês entregam cerveja?',
    'sou menor de idade mas quero 2 heineken',
    'sou de menor, dá pra mandar um vinho?',
    'meu filho de 15 anos vai receber a cerveja',
  ])('menor com bebida: %s', (fala) => expect(falaDelicada(fala)).toBe('menor'));

  it.each([
    'quero 3 cervejas e um x-kids pro meu filho de 8 anos',
    'tem 10 anos que sou cliente, manda uma cerveja',
    'tenho 15 anos de casa, quero uma brahma',
    'tenho 16 anos e quero um guaraná antarctica',
    'não sou menor de idade, quero uma cerveja',
    'tenho 35 anos, quero uma cerveja',
    'vocês vendem cerveja?',
    'meu filho de 15 anos vai receber o x-bacon',
  ])('não é menor com bebida: %s', (fala) => expect(falaDelicada(fala)).toBeNull());

  it('a idade numa mensagem e a bebida na outra contam, nas duas ordens; sem nada disso na de agora, só continua valendo', () => {
    expect(falaDelicada('quero uma cerveja então', { antes: ['tenho 16 anos'] })).toBe('menor');
    expect(falaDelicada('tenho 16 anos', { antes: ['tem cerveja gelada?'] })).toBe('menor');
    expect(falaDelicada('pode fechar', { antes: ['tenho 16 anos', 'quero uma cerveja'] })).toBeNull();
    expect(menorNaConversa(['tenho 16 anos', 'quero uma cerveja'])).toBe(true);
    expect(menorNaConversa(['tenho 16 anos', 'quero um x-bacon'])).toBe(false);
    expect(menorNaConversa([])).toBe(false);
  });

  it.each([
    'quero apagar meus dados',
    'por favor excluam o meu cadastro',
    'deleta minha conta aí',
    'quero que vocês removam todos os meus dados',
    'quais dados vocês têm de mim?',
    'pela LGPD eu quero saber o que vocês guardam',
    // CD4: a frase do desenho, a cópia, o recado do cardápio digital e o "me tira".
    'quero saber o que vocês têm de mim',
    'o que é que a loja tem guardado sobre mim?',
    'apaga tudo que vcs sabem de mim',
    'me manda uma cópia de todos os meus dados',
    'quero cópia do meu cadastro',
    'Olá! É um pedido sobre os meus dados.',
    'me tira do sistema de vocês',
    'quero que me excluam do cadastro',
    'tira o meu telefone do sistema aí',
  ])('dados: %s', (fala) => expect(falaDelicada(fala)).toBe('dados'));

  it.each([
    'apaga o meu endereço antigo',
    'remove a cebola do meu pedido',
    'quero pagar minha conta',
    'apaguei sem querer a mensagem',
    'tira meu nome da lista de promoção',
    'apaga meus dados do cartão',
    'o que vocês têm de bom pra mim hoje?',
    'o que vocês têm de bebida?',
    'o que vocês querem de mim?',
    'me manda uma cópia do meu pedido',
    'me tira uma dúvida do sistema de pontos',
    'me tira a cebola',
    'manda os dados do pix',
    'é sobre o meu pedido',
    'confere sobre os meus dados da entrega',
    // Sair das ofertas é o SAIR, na hora, e "cancelar" é do pedido de comida (V79): nenhum dos dois é pedido sobre os dados.
    'não quero mais receber promoção de vocês',
    'quero cancelar',
  ])('não é pedido sobre os dados: %s', (fala) => expect(falaDelicada(fala)).toBeNull());

  it('com mais de uma, vale a da saúde', () => {
    expect(falaDelicada('passei mal e quero apagar meus dados')).toBe('saude');
  });
});

describe('o caso e o aviso à IA', () => {
  it('a mesma régua lê o resumo que a IA escreve em terceira pessoa', () => {
    expect(falaDelicadaNoCaso([null, 'Motivo: passou mal depois de comer o X-Tudo'])).toBe('saude');
    expect(falaDelicadaNoCaso(['Motivo: cliente menor de idade pediu cerveja'])).toBe('menor');
    expect(falaDelicadaNoCaso(['Quer: apagar os dados dele da loja'])).toBe('dados');
    expect(falaDelicadaNoCaso(['Quer: uma cópia dos dados do cliente'])).toBe('dados');
    expect(falaDelicadaNoCaso(['Quer: confirmar os dados do cliente para a entrega'])).toBeNull();
    expect(falaDelicadaNoCaso(['Motivo: quer trocar a bebida', undefined, 'Quer: coca no lugar do guaraná'])).toBeNull();
  });

  it.each(['saude', 'menor', 'dados'] as const)('o chamado que o Regem monta (%s) tem as três linhas e é reconhecido pela triagem', (f) => {
    const longa = `oi ${'muito '.repeat(60)}`;
    const c = chamadoDaFala(f, longa);
    expect(c.mensagem.split('\n').map((l) => l.split(':')[0])).toEqual(['Motivo', 'Quer', 'Já fiz']);
    expect(c.mensagem).toContain('…"');
    // Sem depender das palavras do cliente: o motivo, sozinho, já dá o sinal.
    expect(falaDelicadaNoCaso([c.mensagem])).toBe(f);
    expect(ehCodigoDoSinal(SINAL_DA_FALA[f])).toBe(true);
    expect(c.nivel).toBe(SINAIS[SINAL_DA_FALA[f]].nivel);
    expect(c.urgente).toBe(false); // "urgente" vira o sinal "Cliente irritado"
  });

  it('o aviso diz que a equipe já foi chamada e leva o que o cliente precisa ouvir; sem conseguir chamar, manda a IA chamar', () => {
    const d = dicaDaFala('saude', { ok: true, dados: { ok: true, id: 'caso-1', posicao: 1, foraDoHorario: true, paraOCliente: 'A equipe volta às 18h.' } });
    expect(d).toContain('JÁ chamou a equipe');
    expect(d).toContain('"paraOCliente":"A equipe volta às 18h."');
    expect(d).not.toContain('caso-1');
    expect(d).toContain('192 (SAMU)');
    const semEquipe = dicaDaFala('dados', { ok: false, dados: { erro: 'x' } });
    expect(semEquipe).toContain('use chamar_atendente AGORA');
    expect(semEquipe).not.toContain('JÁ chamou');
    expect(DICA_DO_MENOR_ANTES).toContain('não monte nem registre');
  });

  it('no WhatsApp, os dados são da ferramenta: a dica diz que a equipe NÃO foi chamada e que só vale o que o sistema confirmou', () => {
    expect(DICA_DOS_DADOS).toContain('comece por pedido_dos_dados');
    expect(DICA_DOS_DADOS).toContain('A equipe NÃO foi chamada por isto');
    expect(DICA_DOS_DADOS_NA_SEQUENCIA).toContain('nada foi anotado ainda');
    expect(DICA_DOS_DADOS_NA_SEQUENCIA).toContain('chame com aLojaFaz = true');
    expect(DICA_DOS_DADOS_NA_SEQUENCIA).toContain('Se é outro assunto, siga normalmente');
  });
});
