import type { ResultadoDaOlhada } from './caixas.regras';
import type { Acontecimento, AlvoDaTrilha, LinhaDaTrilha } from './governo.comum';
import { diaBr, plural } from './governo.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "O QUE ACONTECEU" em frases: uma por ação gravada em `governo_evento`. A tela mostra o dia, a pessoa e a frase, sem montar nada.

const ACHOU: Record<ResultadoDaOlhada, string> = {
  nada: 'nada novo',
  abri: 'tinha mensagem, e foi aberta',
  outro_abre: 'tinha mensagem, e falta abrir',
  estranho: 'tem uma conta ou dívida que não conhece',
};

const comNome = (quem: string, nome: unknown): string => (nome ? `${quem} (${nome})` : quem);

const FRASES: Partial<Record<AlvoDaTrilha, Record<string, (d: any) => string>>> = {
  certidao: {
    guardou: (d) => `Guardada pelo arquivo. Vale até ${diaBr(d.valeAte)}.`,
    abriu: (d) => `Abriu o arquivo da que foi tirada em ${diaBr(d.emitidaEm)}.`,
    apagou: (d) => `Apagou o arquivo da que foi tirada em ${diaBr(d.emitidaEm)}.`,
    tirando: (d) => (d.ate ? `Disse "estou tirando", até ${diaBr(d.ate)}.` : 'Desfez o "estou tirando".'),
    modo: (d) => (d.modo === 'sempre' ? 'Passou a ficar sempre em dia.' : 'Passou a "só quando pedirem".'),
    liberou: () => 'Liberada ao gerente.',
    tirou_do_gerente: () => 'Tirada do gerente.',
    precisa: () => 'Voltou para a lista do que a empresa precisa ter.',
    nao_precisa: () => 'Saiu da lista do que a empresa precisa ter.',
    nao_saiu: (d) => `Não saiu em ${diaBr(d.dia)}. ${d.motivo}`,
    resolvida: (d) => `A pendência de ${diaBr(d.dia)} se resolveu.`,
    contador: (d) => `Abriu a pergunta para ${comNome('o contador', d.nome)}.`,
    depende: (d) => `"${d.nome}" depende dela, até ${diaBr(d.ate)}.`,
    nao_depende: (d) => `"${d.nome}" deixou de depender dela.`,
  },
  caixa: {
    olhou: (d) => {
      const quem = d.quem === 'presidente' ? 'Olhou' : `Resposta ${comNome(d.quem === 'advogado' ? 'do advogado' : 'do contador', d.nome)}`;
      return `${quem}: ${ACHOU[d.resultado as ResultadoDaOlhada]}.${d.prazo ? ` O prazo dela é ${diaBr(d.prazo)}.` : ''}`;
    },
    relatorio: (d) =>
      `Leu o relatório: ${d.resultado === 'estranho' ? ACHOU.estranho : 'nada estranho'}.` +
      `${d.itens ? ` Anotou ${plural(d.itens, 'conta ou dívida', 'contas e dívidas')}.` : ''}`,
    perguntou: (d) => `Abriu a pergunta para ${comNome(d.para === 'advogado' ? 'o advogado' : 'o contador', d.nome)}.`,
  },
  publicacao: {
    da_empresa: () => 'Disse que é da empresa. Virou tarefa.',
    advogado: (d) => `Abriu a mensagem para ${comNome('o advogado', d.escritorio)}.`,
    nao_e: (d) => `Disse que não é: ${d.motivo}`,
    perguntar_de_novo: () => 'Pediu para perguntar de novo.',
  },
};

export const emFrases = (alvo: AlvoDaTrilha, trilha: readonly LinhaDaTrilha[]): Acontecimento[] =>
  trilha.map((l) => ({ em: l.em, quem: l.quem, frase: FRASES[alvo]?.[l.acao]?.(l.detalhe) ?? 'Mudou.' }));
