// O PACOTE DA ENTREGA NA TELA (fase S2 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`): o cartão
// de Cadastros › Cardápio › Avisos ao cliente. A regra do estado, o exemplo e as linhas do papel vêm prontos do servidor
// (`modules/delivery/bloco-do-pacote.ts`); quem liga a frase é Configurações › Cozinha e alimentos. Sem importar nada.

export interface RegraDoPacote {
  /** O estado da loja já pede o lacre e a frase hoje. A data marcada para depois vem só no texto. */
  obrigatoria: boolean;
  texto: string;
  ajuda: string;
  fontes: string[];
}
export interface LojaDoPacote {
  id: string;
  nome: string;
  ligada: boolean;
  /** Nula = a frase sai na própria via do pacote. */
  impressora: string | null;
  /** A impressora escolhida saiu de uso: a frase voltou para a via. */
  foraDeUso: boolean;
}
export interface PacoteDaEntrega {
  regra: RegraDoPacote;
  lojas: LojaDoPacote[];
  /** Como sai no papel, com dois pratos da própria loja. */
  exemplo: { titulo: string; loja: string; pratos: string[]; linhas: string[] };
  /** Quem abre a tela pode mudar os ajustes da cozinha (gerente e presidente). */
  podeMudar: boolean;
}
export interface TesteDoPacote {
  impressoras: string[];
  aviso: string | null;
}

/** Resposta sem a regra ou sem as lojas é leitura que falhou, e nunca "desligada". */
export function conferirPacote(v: unknown): PacoteDaEntrega {
  const r = v as PacoteDaEntrega | null;
  if (typeof r?.regra?.texto !== 'string' || !Array.isArray(r.lojas) || !Array.isArray(r.exemplo?.linhas) || !Array.isArray(r.exemplo.pratos)) throw new Error('');
  return r;
}
export function conferirTeste(v: unknown): TesteDoPacote {
  const r = v as TesteDoPacote | null;
  if (!Array.isArray(r?.impressoras)) throw new Error('');
  return r;
}

/** Como está em uma loja, em uma frase. */
export function comoEsta(l: LojaDoPacote): string {
  if (!l.ligada) return 'Desligada.';
  if (l.foraDeUso) return 'Ligada. A impressora escolhida saiu de uso, e a frase sai na via do pacote.';
  return l.impressora ? `Ligada. Sai numa etiqueta, em ${l.impressora}.` : 'Ligada. Sai na via do pacote.';
}
export const testeMandado = (t: TesteDoPacote): string => (t.impressoras.length ? `Teste mandado para ${t.impressoras.join(' e ')}.` : 'Teste mandado.');
