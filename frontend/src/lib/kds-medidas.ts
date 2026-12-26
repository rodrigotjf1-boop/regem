// AS MEDIDAS DA COZINHA NA TELA DO KDS (fase S1 da "Segurança dos alimentos"): o que cada aviso do rodapé pede, quem está medindo e o teclado
// de números da tela. Sem React e sem o cliente da API: o `npm run check:cozinha` prova estas regras e compara a do `ref` com a do servidor
// (`backend/src/modules/cozinha/cozinha-pedidos.ts`).
import { limparGrau, medirEquipamento, medirOQueEsfria, trocarOSinal, type AlvoDaMedida, type AlvoDeMedir, type PainelDaMedida } from './cozinha';
import { horaDaMedida, type AcertoDoRelogio, type MedidaGuardada } from './fila-do-aparelho';

/** `medir`: falta alguém anotar a medida. `fora` e `passou`: falta dizer o que foi feito com a comida. */
export type EsperaDoAviso = 'medir' | 'fora' | 'passou';
export interface RefDoAviso {
  espera: EsperaDoAviso;
  alvo: AlvoDaMedida;
  id: string;
  /** A partir de quando uma medida responde a ele (ms, no relógio do servidor). */
  desde: number;
}
const FORMA_DO_REF = /^(medir|fora|passou):(aparelho|esfriamento):([0-9a-f-]{36}):(\d{1,15})$/;
/** Nulo = não é aviso de medida, ou veio de um servidor mais novo numa forma que esta tela não conhece. */
export function lerRefDoAviso(ref: unknown): RefDoAviso | null {
  const m = typeof ref === 'string' ? FORMA_DO_REF.exec(ref) : null;
  return m ? { espera: m[1] as EsperaDoAviso, alvo: m[2] as AlvoDaMedida, id: m[3], desde: Number(m[4]) } : null;
}
export const botaoDoAviso = (r: RefDoAviso): string => (r.espera === 'medir' ? 'Anotar' : 'Abrir');
/** O equipamento, ou a comida, do título do aviso: "Medir de novo: Geladeira dos molhos". */
export const nomeDoAviso = (titulo: string): string => titulo.slice(titulo.indexOf(': ') < 0 ? 0 : titulo.indexOf(': ') + 2);
export const chaveDoAlvo = (r: Pick<RefDoAviso, 'alvo' | 'id'>): string => `${r.alvo}:${r.id}`;
/** Este aviso pede uma medida deste mesmo equipamento, ou desta mesma comida? */
export const pedeEstaMedida = (ref: unknown, deste: Pick<RefDoAviso, 'alvo' | 'id'>): boolean => {
  const r = lerRefDoAviso(ref);
  return r?.espera === 'medir' && chaveDoAlvo(r) === chaveDoAlvo(deste);
};

/**
 * Alguém já respondeu a este pedido nesta tela, e a medida espera a conexão? Enquanto ela espera, o pedido não aparece aqui; se o servidor a
 * recusar, ele volta. A folga do relógio conta a favor de quem mediu.
 */
export const respondidoAqui = (r: RefDoAviso, guardadas: readonly MedidaGuardada[], acerto: AcertoDoRelogio | null): boolean =>
  r.espera === 'medir' &&
  guardadas.some((m) => {
    if (m.recusa || m.alvo !== r.alvo || m.alvoId !== r.id) return false;
    const { medidoEm, margemMs } = horaDaMedida(m, acerto);
    return Date.parse(medidoEm) + margemMs >= r.desde;
  });

/** O que o quadro mede. */
export const alvoDoPainel = (p: PainelDaMedida): AlvoDeMedir => (p.alvo === 'aparelho' ? medirEquipamento(p.equipamento) : medirOQueEsfria(p.esfriamento));
/** Por que o quadro não mede agora: mudou alguma coisa depois que o aviso chegou. Nulo = é só medir. */
export function porQueNaoMede(p: PainelDaMedida): string | null {
  if (!p.ligada) return 'As medidas da cozinha estão desligadas nesta loja.';
  if (p.alvo === 'aparelho') return p.emUso ? null : 'Este equipamento saiu de uso.';
  return p.esfriamento.situacao === 'chegou' ? `${p.esfriamento.resta}.` : null;
}

// ───────────────────────────────────────────── quem está medindo ─────────────────────────────────────────────

type Pessoa = PainelDaMedida['equipe'][number];
/** A tela é de todos: a última pessoa que disse quem é vale o tempo de uma volta pelos equipamentos. Depois, a tela pergunta de novo. */
export const LEMBRA_QUEM_MS = 10 * 60_000;
export const pessoaDaVez = (equipe: readonly Pessoa[], ultima: { id: string; em: number } | null, agora: number): string | null =>
  ultima && agora - ultima.em < LEMBRA_QUEM_MS && equipe.some((p) => p.id === ultima.id) ? ultima.id : null;

const MAX_DE_BOTOES = 8;
/** Em botões, quem está no turno e quem entrou nesta tela; sem ninguém na escala, a equipe toda, se couber. O resto fica na lista. */
export function quemMostrar(equipe: readonly Pessoa[], eu: string | null): { botoes: Pessoa[]; lista: Pessoa[] } {
  const perto = equipe.filter((p) => p.noTurno || p.id === eu);
  const botoes = (perto.some((p) => p.noTurno) || equipe.length > MAX_DE_BOTOES ? perto : [...equipe]).slice(0, MAX_DE_BOTOES);
  return { botoes, lista: equipe.filter((p) => !botoes.includes(p)) };
}

// ───────────────────────────────────────────── o teclado de números ─────────────────────────────────────────────

export type Tecla = '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '0' | ',' | 'sinal';
/** Na ordem do teclado do telefone. `dito`: o nome para quem ouve a tela. */
export const TECLAS: readonly { tecla: Tecla; rotulo: string; dito?: string }[] = [
  ...(['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const).map((tecla) => ({ tecla, rotulo: tecla })),
  { tecla: 'sinal', rotulo: '+/−', dito: 'Trocar o sinal: menos ou mais' },
  { tecla: '0', rotulo: '0' },
  { tecla: ',', rotulo: ',', dito: 'Vírgula' },
];
export function apertar(texto: string, tecla: Tecla): string {
  if (tecla === 'sinal') return trocarOSinal(texto);
  // A vírgula antes de qualquer número vale "0,".
  return limparGrau(`${texto}${tecla === ',' && !/\d/.test(texto) ? '0,' : tecla}`);
}
