import type { FalaDelicada } from '../atendimento/fala-delicada';
import { diaCurto, horaDe } from './avaliacoes.comum';
import { NOME_DO_LUGAR, type MotivoRepetido, type Situacao } from './avaliacoes.regras';
import { venceEm, type Lida } from './avaliacoes.leitura';
import type { Motivo } from './motivo-da-nota';

// O QUE A TELA DIZ DE CADA AVALIAÇÃO (RC1 e RC2; protótipo `mockups/regem-avaliacoes-e-clientes.html`). Puro: a gaveta, a faixa e, depois, o
// Mister dizem a mesma frase.

export type Tom = 'crit' | 'warn' | 'info' | 'ok';
export interface Topo {
  tom: Tom;
  titulo: string;
  texto: string;
}

const DO_LUGAR = { regem: 'do Regem', ifood: 'do iFood', google: 'do Google' } as const;
export const NOME_DA_SITUACAO: Readonly<Record<Situacao, string>> = {
  responder: 'Responder', conferindo: 'Conferindo', equipe: 'Com a equipe', respondida: 'Respondida', nao: 'Não aceita resposta',
};

/** O alto da gaveta. */
export function topoDe(a: Lida, agora: number): Topo {
  const falta = venceEm(a, agora);
  if (a.sit === 'conferindo') return { tom: 'info', titulo: `Esperando o ${NOME_DO_LUGAR[a.lugar]} confirmar`, texto: 'Só conto como respondida depois que ele confirma.' };
  if (a.sit === 'equipe') return { tom: 'info', titulo: 'A equipe cuida', texto: 'Ninguém mais vê esta nota.' };
  if (a.sit === 'nao') return { tom: 'info', titulo: 'Não aceita resposta', texto: 'A nota conta na média e no motivo que se repete.' };
  if (a.sit === 'respondida')
    return { tom: 'ok', titulo: 'Respondida', texto: a.lugar === 'regem' ? 'O obrigado saiu na hora.' : 'Já aparece para quem procura a loja.' };
  if (a.prazo) return { tom: falta === 'hoje' ? 'crit' : 'warn', titulo: `Responda até ${diaCurto(a.prazo)}`, texto: `Vence ${falta}. No iFood é uma resposta só.` };
  return { tom: 'info', titulo: 'O Google não tem prazo', texto: 'Mas o cliente recebe um aviso quando a loja responde, e pode mudar a nota.' };
}

/** O que aconteceu com a resposta que a loja mandou. */
export function oQueHouveComOEnvio(a: Lida): string | null {
  if (!a.envio) return null;
  const lugar = NOME_DO_LUGAR[a.lugar];
  if (a.envio !== 'recusada') return `Mandei ao ${lugar}${a.envioEm ? ` às ${horaDe(a.envioEm, a.fuso)}` : ''} e espero a confirmação dele. Se não confirmar, eu digo aqui, e o texto fica guardado.`;
  const porque: Record<string, string> = {
    nao_confirmada: `O ${lugar} não confirmou a resposta. O texto está guardado: confira e publique de novo.`,
    politica: `O ${lugar} não aceitou o texto pelas regras dele. Mude o texto e publique de novo.`,
    fechada: `O ${lugar} já tinha fechado esta avaliação. A resposta não saiu.`,
    acesso: `O ${lugar} ainda não deixou a loja responder por aqui. A resposta não saiu, e o texto está guardado.`,
    texto: `O ${lugar} recusou o texto. Mude e publique de novo.`,
  };
  return porque[a.envioMotivo ?? ''] ?? `O ${lugar} não respondeu na hora. O texto está guardado: publique de novo daqui a pouco. Se a resposta tiver entrado, a próxima leitura mostra.`;
}

/** Por que não há resposta pronta, e para onde a pessoa vai antes. */
export function daFalaDelicada(f: FalaDelicada): { titulo: string; texto: string; leva: 'atendimento' | 'dados' } {
  if (f === 'saude')
    return {
      titulo: 'Fala de alguém que passou mal', leva: 'atendimento',
      texto: 'Não escrevi a resposta. Cuide primeiro do caso, em Atendimento. Em público, não diga que foi nem que não foi a comida.',
    };
  if (f === 'menor') return { titulo: 'Fala de menor de idade com bebida', leva: 'atendimento', texto: 'Não escrevi a resposta. Confira antes o que aconteceu, em Atendimento, com quem estava no turno.' };
  return { titulo: 'Pede os próprios dados', leva: 'dados', texto: 'Não escrevi a resposta. O pedido se cuida em Dados e câmeras, e tem prazo. Em público, não confirme nada sobre a pessoa.' };
}

export const NOME_DA_DISPENSA = { falei: 'Já falei com a pessoa', xingamento: 'É só xingamento', deixar: 'Prefiro deixar' } as const;

// ─── o mesmo motivo, várias vezes ──────────────────────────────────────────────

const NUMERO = ['Nenhum', 'Um', 'Dois', 'Três', 'Quatro', 'Cinco', 'Seis', 'Sete', 'Oito', 'Nove', 'Dez'];
export const porExtenso = (n: number): string => NUMERO[n] ?? String(n);
const ESPERA_QUE_PESA = 10;

const DO_MOTIVO: Readonly<Partial<Record<Motivo, { disseram: string; comEspera: string; semEspera: string; ideia: string }>>> = {
  murcha: {
    disseram: 'reclamaram da batata',
    comEspera: 'A batata fica pronta junto com o lanche e espera o entregador. Em 20 minutos ela amolece.',
    semEspera: 'A batata amolece quando espera para sair ou fecha abafada na embalagem.',
    ideia: 'Fritar a batata por último, quando o entregador estiver para sair.',
  },
  frio: {
    disseram: 'disseram que chegou frio',
    comEspera: 'O pedido fica pronto e espera o entregador. É aí que ele esfria.',
    semEspera: 'O pedido pode ter demorado na rua, ou saído numa rota com muitas paradas.',
    ideia: 'Chamar o entregador um pouco antes de o pedido ficar pronto, e mandar menos pedidos por saída.',
  },
  atraso: {
    disseram: 'reclamaram da demora',
    comEspera: 'O pedido ficou pronto e esperou o entregador.',
    semEspera: 'A demora pode estar na cozinha, na espera do entregador ou na rua.',
    ideia: 'Abrir cada pedido e ver em que passo o tempo passou. Se for na cozinha, aumentar o tempo que a loja promete no horário cheio.',
  },
  faltou: {
    disseram: 'disseram que faltou algo',
    comEspera: 'A sacola saiu sem ninguém conferir item por item.',
    semEspera: 'A sacola saiu sem ninguém conferir item por item.',
    ideia: 'Conferir cada item pela via, na hora de fechar a sacola.',
  },
};

export function textosDoMotivo(m: MotivoRepetido): { titulo: string; texto: string; podeSer: string; ideia: string } {
  const t = DO_MOTIVO[m.motivo]!;
  const pesa = m.menorEspera !== null && m.menorEspera >= ESPERA_QUE_PESA;
  return {
    titulo: `${porExtenso(m.notas)} clientes ${t.disseram}`,
    texto: `${m.loja ? `${m.loja}, nos` : 'Nos'} últimos 7 dias.${pesa ? ` Os pedidos esperaram ${m.menorEspera} minutos ou mais.` : ''}`,
    podeSer: pesa ? t.comEspera : t.semEspera,
    ideia: t.ideia,
  };
}

/** "Responder à nota 1 do iFood". */
export const chamadaDe = (a: Pick<Lida, 'nota' | 'lugar'>): string => `Responder à ${a.nota === null ? 'avaliação' : `nota ${String(a.nota).replace('.', ',')}`} ${DO_LUGAR[a.lugar]}`;
