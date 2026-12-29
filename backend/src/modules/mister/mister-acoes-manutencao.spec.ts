// O que o Mister diz e anota da manutenção (M4): quem pode, os botões, a pergunta, o que a proposta guarda e o desfecho. O que cada ação grava, e com o que ela
// confere, está na `manutencao-nuvem/mister/vou-fazer.spec.ts`.
import { ACOES_DA_MANUTENCAO, type AcaoDaManutencao, lerDitado } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import type { VouFazer } from '../manutencao-nuvem/mister/vou-fazer';
import { ACOES, conferirAcao, sigaDaAcao, TEXTOS_DAS_ACOES } from './mister-acoes';
import {
  apresentacaoDaManutencao,
  asFalasDe,
  BOTOES_DA_MANUTENCAO,
  comecouAManutencao,
  DEFINICOES_DA_MANUTENCAO,
  ehAcaoDaManutencao,
  motivoDaRecusaDaManutencao,
  notaDaFoto,
  oQueFicaDaManutencao,
  perguntaDaManutencao,
  preparada,
  querQueOPresidenteDecida,
  recusadaNaManutencao,
  sigaDaManutencao,
  textoDoToque,
  TEXTOS_DA_MANUTENCAO_NO_MISTER as T,
} from './mister-acoes-manutencao';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import { ferramentasDaConversa } from './mister-agente.regras';
import { podeAprender } from './mister-aprendizado';
import { areaDoProcedimento } from './mister-areas';
import { CAMPOS_DA_MANUTENCAO } from './mister-manutencao-ferramentas';
import { lerPassos } from './mister-plano';
import { TEXTOS_DA_PROPOSTA } from './mister-procedimentos';

const LOJA = '00000000-0000-4000-8000-0000000000a1';
const VOU = (): VouFazer => ({
  lojaId: LOJA,
  alvo: 'feita:x',
  titulo: 'Anotar a manutenção como feita',
  linhas: ['Caixa de gordura: limpeza, em sexta, 13/11.', 'A próxima fica para quinta, 11/02.'],
  grava: { que: 'feito', servicoId: '00000000-0000-4000-8000-0000000000d1', corpo: { versao: '3', dia: '2026-11-13' } },
  depois: ['A próxima fica para quinta, 11/02.'],
});
type Quem = Parameters<typeof recusaPeloPerfil>[0];
const quem = (nivel: string, permissoes: Record<string, boolean> = {}): Quem => ({ nivel, permissoes, verValores: false, presa: null }) as unknown as Quem;

describe('o que o Mister pode propor da manutenção', () => {
  it('sete ações de um toque, do presidente e do gerente que cuida dela; nenhuma contrata, paga, pede orçamento ou fala com a distribuidora', () => {
    expect(ACOES_DA_MANUTENCAO).toEqual(['manutencao_feita', 'mudar_prazo_da_manutencao', 'abrir_conserto', 'queda_de_luz', 'anotar_no_caso_da_luz', 'guardar_fotos_do_caso', 'cadastrar_aparelho']);
    for (const a of ACOES_DA_MANUTENCAO) {
      expect(ACOES[a]).toBe(DEFINICOES_DA_MANUTENCAO[a]);
      expect(ACOES[a]).toMatchObject({ id: a, nivel: 'botao', permissao: 'manutencao', prazoMin: 10 });
      expect(ACOES[a].nome).not.toMatch(/contrat|pag|orçamento|protocolo|distribuidora|troc/i);
      expect([recusaPeloPerfil(quem('presidente'), a), recusaPeloPerfil(quem('gerente', { manutencao: true }), a)]).toEqual([null, null]);
      expect(recusaPeloPerfil(quem('gerente', { checklist: true, estoque: true }), a)).toMatchObject({ erro: TEXTOS_DAS_ACOES.semPermissaoManutencao, motivo: { motivo: 'perfil' } });
      expect([ehAcaoDaManutencao(a), areaDoProcedimento(a), podeAprender(a)]).toEqual([true, 'Manutenção', false]);
    }
    expect(ehAcaoDaManutencao('concluir_tarefa')).toBe(false);
  });

  it('o que a IA mandou só entra na proposta depois de conferido com a tela; num plano, não entra', () => {
    for (const a of ACOES_DA_MANUTENCAO) {
      expect(conferirAcao(a, { naManutencao: { qual: 'coifa', quantoCustou: '900' }, lojaId: LOJA, grava: { que: 'prazo' }, titulo: 'x', linhas: [] })).toEqual({ parametros: { acao: a }, resumo: '' });
      expect(lerPassos([{ acao: 'aceitar_pedido', numero: '12' }, { acao: a }])).toEqual({ erro: `Passo 2: ${T.noPlano}` });
    }
  });

  it('cada campo que a IA pode preencher chega ao ditado', () => {
    const { properties } = CAMPOS_DA_MANUTENCAO.naManutencao;
    const EXEMPLO: Record<string, unknown> = { hora: '21:32', voltouAs: '21:51', quantoCustou: '450', garantiaMeses: '12', fotos: '1 etiqueta' };
    const vazio = lerDitado({});
    for (const [campo, tipo] of Object.entries(properties)) {
      const valor = 'enum' in tipo ? tipo.enum[0] : (EXEMPLO[campo] ?? 'algo que ela disse');
      expect([campo, lerDitado({ [campo]: valor })]).not.toEqual([campo, vazio]);
    }
    expect(Object.keys(properties)).toHaveLength(Object.keys(vazio).length);
    const propor = ferramentasDaConversa().find((f) => f.name === 'propor_acao')!.input_schema.properties as unknown as { acao: { enum: string[] }; naManutencao: unknown };
    expect(propor.acao.enum).toEqual(expect.arrayContaining([...ACOES_DA_MANUTENCAO]));
    expect(propor.naManutencao).toEqual(CAMPOS_DA_MANUTENCAO.naManutencao);
  });
});

describe('o que a pessoa disse', () => {
  it('o valor vale escrito de qualquer jeito; a porcentagem e a data não são valor', () => {
    const { disseOValor, textos } = asFalasDe(['a Esgoto Fácil veio dia 13/11', 'cobrou 1.450,00 com 10% de desconto']);
    expect(textos).toHaveLength(2);
    expect([145_000, 1_000, 1_300, 1_100].map(disseOValor)).toEqual([true, false, false, false]);
    for (const dito of ['foi 450', 'R$ 450', '450,00 reais']) expect(asFalasDe([dito]).disseOValor(45_000)).toBe(true);
    expect(asFalasDe([]).disseOValor(45_000)).toBe(false);
  });

  it('só o prazo se leva ao presidente, e só quando o gerente quis', () => {
    expect(querQueOPresidenteDecida('mudar_prazo_da_manutencao', { naManutencao: { qual: 'gordura', aoPresidente: 'sim' } })).toBe(true);
    for (const en of [{}, { naManutencao: { aoPresidente: '' } }, { aoPresidente: 'sim' }]) expect(querQueOPresidenteDecida('mudar_prazo_da_manutencao', en)).toBe(false);
    expect(querQueOPresidenteDecida('abrir_conserto', { naManutencao: { aoPresidente: 'sim' } })).toBe(false);
  });
});

describe('a foto que chega com um caso de queda de luz correndo', () => {
  it('a IA fica sabendo o número dela, as que esperam e de que aparelho é o caso', () => {
    expect(notaDaFoto(1, [1], ['Freezer da batata'])).toBe(
      'O Regem numerou esta foto: é a 1. Corre um caso de queda de luz: Freezer da batata. Se as fotos são dele, proponha guardar_fotos_do_caso com todas de uma vez, cada uma com o número e o que mostra. Se não são, esqueça os números.',
    );
    expect(notaDaFoto(3, [1, 2, 3], ['Freezer da batata (Loja Centro)', 'Forno (Loja Centro)'])).toMatch(
      /^O Regem numerou esta foto: é a 3 \(sem guardar: 1, 2 e 3\)\. Correm 2 casos de queda de luz: Freezer da batata \(Loja Centro\); Forno \(Loja Centro\)\. /,
    );
    expect(notaDaFoto(1, [1], ['A', 'B', 'C', 'D', 'E'])).toContain('Correm 5 casos de queda de luz: A; B; C; e mais 2.');
  });
});

describe('a proposta da manutenção', () => {
  it('guarda o que a mensagem mostrou e o que o toque grava, na loja da linha', () => {
    const v = VOU();
    const p = preparada('manutencao_feita', v);
    expect(p).toEqual({
      parametros: { acao: 'manutencao_feita', titulo: v.titulo, linhas: v.linhas, lojaId: LOJA, grava: v.grava, depois: v.depois },
      resumo: 'Anotar a manutenção como feita.\nCaixa de gordura: limpeza, em sexta, 13/11.\nA próxima fica para quinta, 11/02.',
      alvo: 'feita:x',
      unidadeId: LOJA,
    });
    expect(perguntaDaManutencao('manutencao_feita', p.resumo, 10)).toBe(`${p.resumo}\n\nAnoto assim? A pergunta vale por 10 minutos.`);
  });

  it('cada ação com os botões que cabem no WhatsApp, a pergunta dela e a IA avisada de que nada foi feito', () => {
    const PERGUNTA: Record<AcaoDaManutencao, string> = {
      manutencao_feita: 'Anoto assim?',
      mudar_prazo_da_manutencao: 'Mudo o prazo?',
      abrir_conserto: 'Abro o pedido?',
      queda_de_luz: 'Anoto assim?',
      anotar_no_caso_da_luz: 'Anoto assim?',
      guardar_fotos_do_caso: 'Guardo assim?',
      cadastrar_aparelho: 'Está certo?',
    };
    for (const a of ACOES_DA_MANUTENCAO) {
      const { autorizar, naoAgora } = BOTOES_DA_MANUTENCAO[a];
      for (const t of [autorizar, naoAgora]) expect(t.length).toBeLessThanOrEqual(20);
      expect(perguntaDaManutencao(a, 'R.', 10)).toBe(`R.\n\n${PERGUNTA[a]} A pergunta vale por 10 minutos.`);
      expect(sigaDaAcao(a)).toBe(sigaDaManutencao(a));
      expect(sigaDaManutencao(a)).toContain(`com os botões "${autorizar}" e "${naoAgora}", e não o repita.`);
      expect(sigaDaManutencao(a)).toMatch(/toque: não diga que /);
      expect(TEXTOS_DA_PROPOSTA.autorizada(a)).toBe(comecouAManutencao(a));
      expect(comecouAManutencao(a)).toMatch(/agora…$/);
    }
    // Quem está com um freezer parado ouve o que fazer com a comida antes de qualquer botão.
    expect(sigaDaManutencao('queda_de_luz')).toMatch(/^Se um aparelho não ligou de novo e você ainda não disse, diga agora: tirar a comida de lá/);
    expect(sigaDaManutencao('anotar_no_caso_da_luz')).toMatch(/nem que você falou com a distribuidora/);
    expect(sigaDaManutencao('abrir_conserto')).toMatch(/nem que chamou alguém/);
  });

  it('o segundo botão deixa tudo como estava, e diz isso', () => {
    expect(ACOES_DA_MANUTENCAO.map(recusadaNaManutencao)).toEqual([
      'Certo, não anotei nada.',
      'Combinado, o prazo fica como está.',
      'Certo, não abri o pedido.',
      'Certo, não anotei nada.',
      'Certo, não anotei nada.',
      'Certo, não guardei nenhuma foto.',
      'Me diga o que corrigir, e eu mostro de novo.',
    ]);
  });

  it('em Mister › Para você: o que a mensagem mostrou, com o mesmo botão', () => {
    const { parametros } = preparada('manutencao_feita', VOU());
    expect(apresentacaoDaManutencao({ procedimento: 'manutencao_feita', parametros })).toEqual({ titulo: 'Anotar a manutenção como feita?', itens: VOU().linhas, detalhe: null, valor: null, botao: 'Anotar' });
    expect(apresentacaoDaManutencao({ procedimento: 'concluir_tarefa', parametros })).toBeNull();
    for (const outros of [undefined, {}, { titulo: 'x' }, { titulo: 'x', linhas: 'y' }]) expect(apresentacaoDaManutencao({ procedimento: 'manutencao_feita', parametros: outros })).toBeNull();
  });
});

describe('o desfecho da manutenção', () => {
  it('a mensagem leva o endereço de onde continuar; na proposta e na auditoria fica só o que foi feito', () => {
    const inteiro = textoDoToque({ texto: 'Guardado, com a data e quem anotou.\nA próxima fica para quinta, 11/02.', links: [{ rotulo: 'A manutenção', rota: '/manutencao?parte=agenda&abrir=x' }] });
    expect(inteiro).toMatch(/^Guardado, com a data e quem anotou\.\nA próxima fica para quinta, 11\/02\.\n\nA manutenção: https:\/\/\S+\/manutencao\?parte=agenda&abrir=x$/);
    expect(oQueFicaDaManutencao(inteiro)).toBe('Guardado, com a data e quem anotou.\nA próxima fica para quinta, 11/02.');
    expect(textoDoToque({ texto: 'Guardado: nenhum aparelho parou.', links: [] })).toBe('Guardado: nenhum aparelho parou.');
  });

  it('depois de "Não deu:", o motivo da tela, em minúscula, e que nada foi feito', () => {
    expect(motivoDaRecusaDaManutencao('Esta manutenção mudou. Confira de novo.')).toBe('esta manutenção mudou. Confira de novo. Nada foi feito.');
    expect(motivoDaRecusaDaManutencao('Já existe um pedido aberto')).toBe('já existe um pedido aberto. Nada foi feito.');
    for (const t of [T.desligado, T.semAcesso]) expect(t).toMatch(/^[a-záéíóúâêô].*Nada foi feito\.$/);
    expect(T.falhou).toMatch(/^algo falhou no meio\. Confira em Tarefas › Manutenção/);
  });
});
