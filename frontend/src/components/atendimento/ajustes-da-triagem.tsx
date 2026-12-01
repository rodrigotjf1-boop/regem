import type { GrupoDeAjustes, Valores } from '@/components/ui/ajustes';
import { EMOJI_DO_NIVEL, NIVEIS, NOME_DO_NIVEL, type Nivel } from '@/lib/triagem';

// OS AJUSTES DA TRIAGEM (Q2; protótipo `mockups/regem-triagem-atendimento.html`, a aba "Ajustes" — aprovado em 01/12/2026): os
// quatro grupos novos da tela de ajustes do Atendimento — os tempos-alvo, a subida com a espera, o aviso ao gerente por nível e
// os sinais ajustáveis. Gravam na loja em uso (sem loja, os da empresa) pela mesma rota dos outros ajustes, conferidos antes de
// gravar qualquer grupo. O aviso por nível SUBSTITUI o "Avisar o gerente se ninguém pegar em N min" (decisão tomada pela
// recomendada em 01/12/2026).

/** O que o servidor manda (`AjustesDaTriagem`). */
export type TriagemSalva = {
  alvos: { 2: number; 3: number; 4: number; 5: 'dia' | number };
  subir: boolean;
  teto: 1 | 2;
  avisar: Record<Nivel, 'hora' | 'alvo' | 'nao'>;
  mensagensSeguidas: number;
  janelaMin: number;
  pertoM: number;
  /** Q7: o cliente impaciente também em áudio (nasce desligado; o servidor antigo não manda — fica desligado). */
  impacienteEmAudio?: boolean;
};

const rotulo = (n: Nivel) => `${EMOJI_DO_NIVEL[n]} ${NOME_DO_NIVEL[n]}`;
const AVISOS = [
  { v: 'hora', rotulo: 'Na hora' },
  { v: 'alvo', rotulo: 'Se passar do alvo' },
  { v: 'nao', rotulo: 'Não avisar' },
];

/** As chaves dos ajustes da triagem na tela. */
export const CHAVES_DA_TRIAGEM = [
  'triagemA2',
  'triagemA3',
  'triagemA4',
  'triagemA5',
  'triagemSubir',
  'triagemTeto',
  ...NIVEIS.map((n) => `triagemAvisar${n}`),
  'triagemMsgs',
  'triagemJanela',
  'triagemPerto',
  'triagemImpacienteAudio',
];

export function valoresDaTriagem(t: TriagemSalva | null | undefined): Valores {
  if (!t) return {};
  return {
    triagemA2: t.alvos[2],
    triagemA3: t.alvos[3],
    triagemA4: t.alvos[4],
    triagemA5: String(t.alvos[5]),
    triagemSubir: t.subir,
    triagemTeto: String(t.teto),
    ...Object.fromEntries(NIVEIS.map((n) => [`triagemAvisar${n}`, t.avisar[n]])),
    triagemMsgs: t.mensagensSeguidas,
    triagemJanela: t.janelaMin,
    triagemPerto: t.pertoM,
    triagemImpacienteAudio: t.impacienteEmAudio === true,
  };
}

export function gruposDaTriagem(): GrupoDeAjustes[] {
  return [
    {
      titulo: 'Triagem · tempos-alvo',
      nota: `O alvo é o tempo até alguém PEGAR o caso. Conta de quando o caso entrou no nível; se subiu, conta da subida. Cada tempo tem de ser maior que o do nível de cima. ${rotulo(1)}: já (0 min) — não muda.`,
      itens: [
        { id: 'triagemA2', rotulo: rotulo(2), tipo: 'numero', sufixo: 'min', entrada: 'numeric', ajuda: 'Entre 1 e 15 min.', palavras: 'muito urgente alvo tempo' },
        { id: 'triagemA3', rotulo: rotulo(3), tipo: 'numero', sufixo: 'min', entrada: 'numeric', ajuda: 'Entre 5 e 60 min.', palavras: 'urgente alvo tempo' },
        { id: 'triagemA4', rotulo: rotulo(4), tipo: 'numero', sufixo: 'min', entrada: 'numeric', ajuda: 'Entre 10 e 180 min.', palavras: 'pouco urgente alvo tempo' },
        {
          id: 'triagemA5',
          rotulo: rotulo(5),
          tipo: 'selecao',
          opcoes: [
            { v: 'dia', rotulo: 'No dia (até a equipe parar)' },
            { v: '120', rotulo: 'Em até 2 h' },
            { v: '240', rotulo: 'Em até 4 h' },
          ],
          ajuda: '"No dia" = até a equipe parar, no horário da equipe.',
          palavras: 'não urgente alvo dia',
        },
      ],
    },
    {
      titulo: 'Triagem · subir com a espera',
      itens: [
        {
          id: 'triagemSubir',
          rotulo: 'Subir o nível quando passar do tempo-alvo',
          tipo: 'chave',
          ajuda: 'Sem ninguém pegar, sobe um nível de cada vez. Desligado, a cor só muda pelos sinais ou à mão.',
          palavras: 'subir espera nível',
        },
        {
          id: 'triagemTeto',
          rotulo: 'Sobe sozinho até',
          tipo: 'selecao',
          opcoes: [
            { v: '2', rotulo: `${rotulo(2)} (recomendado)` },
            { v: '1', rotulo: rotulo(1) },
          ],
          ajuda: 'O Imediato fica para o que é grave — saúde, dinheiro, alguém na porta. Vale com a subida ligada.',
          palavras: 'teto sobe até',
        },
      ],
    },
    {
      titulo: 'Triagem · avisar o gerente',
      nota: 'Pelo app de atendimento e pelo WhatsApp de quem ligou o "Gerente no WhatsApp". Uma vez por nível: o caso que sobe avisa de novo. Fora do horário da equipe nada toca: vira recado para a abertura. Quem pega o caso: quem foi avisado recebe "pegou o caso — não precisa fazer nada".',
      itens: NIVEIS.map((n) => ({
        id: `triagemAvisar${n}`,
        rotulo: rotulo(n),
        tipo: 'selecao' as const,
        opcoes: AVISOS,
        ajuda: n === 1 ? 'Padrão: na hora.' : n === 2 ? 'Padrão: se passar do alvo.' : 'Padrão: não avisar.',
        palavras: `aviso avisar gerente ${NOME_DO_NIVEL[n]}`,
      })),
    },
    {
      titulo: 'Triagem · sinais',
      nota: 'Sempre vale: a IA nunca baixa o que os sinais pedem · descer abaixo dos sinais só gerente e presidente, com o motivo · cliente da casa e valor do pedido não mudam o nível · o prazo da plataforma (disputa do iFood, cancelamento da 99): 5 min ou menos, Imediato; até 15 min, Muito urgente.',
      itens: [
        {
          id: 'triagemMsgs',
          rotulo: `Mensagens seguidas que sobem para ${rotulo(2)}`,
          tipo: 'numero',
          sufixo: 'mensagens',
          entrada: 'numeric',
          ajuda: 'Sem ninguém responder no meio. Entre 2 e 10.',
          palavras: 'mensagens seguidas sinal',
        },
        { id: 'triagemJanela', rotulo: '… em até', tipo: 'numero', sufixo: 'min', entrada: 'numeric', ajuda: 'Da primeira à última. Entre 1 e 10 min.', palavras: 'mensagens janela tempo' },
        {
          id: 'triagemPerto',
          rotulo: 'Entregador "perto" no item faltando',
          tipo: 'numero',
          sufixo: 'm',
          entrada: 'numeric',
          ajuda: 'Pela posição do app do entregador da loja: perto, dá para voltar com o item. Entre 100 e 2.000 m.',
          palavras: 'entregador perto distância item faltando',
        },
        {
          id: 'triagemImpacienteAudio',
          rotulo: 'Responder em áudio ao cliente impaciente',
          tipo: 'chave',
          ajuda:
            'Quando o atendente virtual atende e o cliente manda as mensagens seguidas acima sem resposta, a resposta já sai curta; ligado, ela vai também em áudio, com a voz do atendimento. A voz usa a franquia de áudios do DMS Graph, por isso nasce desligado. Quem pediu por escrito recebe por escrito. No Direct e no Messenger segue em texto.',
          palavras: 'impaciente audio áudio voz falar mensagens seguidas cliente pressa',
        },
      ],
    },
  ];
}

/** O que vai ao salvar (`triagem` na rota dos ajustes): só o que mudou; o servidor confere a ordem e os limites. */
export function triagemParaSalvar(chaves: string[], valores: Valores): Record<string, unknown> | null {
  const t: Record<string, any> = {};
  const num = (k: string) => Number(valores[k]);
  for (const k of chaves) {
    if (k === 'triagemA2') (t.alvos ??= {})[2] = num(k);
    else if (k === 'triagemA3') (t.alvos ??= {})[3] = num(k);
    else if (k === 'triagemA4') (t.alvos ??= {})[4] = num(k);
    else if (k === 'triagemA5') (t.alvos ??= {})[5] = valores[k] === 'dia' ? 'dia' : num(k);
    else if (k === 'triagemSubir') t.subir = valores[k] === true;
    else if (k === 'triagemTeto') t.teto = num(k);
    else if (k.startsWith('triagemAvisar')) (t.avisar ??= {})[Number(k.slice('triagemAvisar'.length))] = String(valores[k]);
    else if (k === 'triagemMsgs') t.mensagensSeguidas = num(k);
    else if (k === 'triagemJanela') t.janelaMin = num(k);
    else if (k === 'triagemPerto') t.pertoM = num(k);
    else if (k === 'triagemImpacienteAudio') t.impacienteEmAudio = valores[k] === true;
  }
  return Object.keys(t).length ? t : null;
}
