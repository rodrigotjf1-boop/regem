'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { acertoDoRelogio, agoraDoServidor, apiCozinha, filaDaCozinha, ligarAFila } from '@/lib/api-cozinha';
import { conferirGrau, corpoDaDecisao, grau, lerGrau, noCampo, type DestinoDaComida, type TipoDeEquipamento } from '@/lib/cozinha';
import { semResposta, type EstadoDaFila, type MedidaGuardada, type PortaDaMedida, type Resultado } from '@/lib/fila-do-aparelho';
import { uuid } from '@/lib/uuid';
import { horaDe, quandoDe } from './hora';

// OS GANCHOS DAS MEDIDAS DA COZINHA, sem nenhuma peça de tela: o app e o KDS têm cada um o seu desenho, e o que acontece quando a pessoa
// anota é o mesmo nos dois. O número do visor e a pergunta do que parece engano, a medida que vai ou fica guardada, o que se fez da comida
// e a fila deste aparelho.

// ───────────────────────────────────────────── as recusas ─────────────────────────────────────────────

/** O que mudou enquanto a pessoa olhava: a tela relê, e o quadro não serve mais. */
const PEDE_RELER: ReadonlySet<string> = new Set([
  'JA_ANOTADA',
  'COZINHA_DESLIGADA',
  'FORA_DE_USO',
  'EQUIPAMENTO_NAO_ENCONTRADO',
  'ESFRIAMENTO_NAO_ENCONTRADO',
  'ESFRIAMENTO_CANCELADO',
  'MEDIDA_NAO_ENCONTRADA',
  'JA_CORRIGIDA',
  'MEDIDA_MUDOU',
  'MEDIDA_NA_FAIXA',
  'AINDA_NO_TEMPO',
  'JA_PASSOU',
  'AMOSTRA_DESLIGADA',
  'AMOSTRA_NAO_ENCONTRADA',
]);
export const pedeReler = (e: unknown): boolean => e instanceof ApiError && !!e.code && PEDE_RELER.has(e.code);

/** Por que não entrou. */
export interface NaoEntrou {
  motivo: string;
  releia: boolean;
}
const naoEntrou = (e: unknown): NaoEntrou => ({ motivo: handleApiError(e, 'Não consegui anotar agora. Tente de novo.'), releia: pedeReler(e) });

/** O quadro ainda está na tela? A resposta que chega depois de a pessoa fechar não fecha, nem abre, o que veio no lugar dele. */
export function useAberto(): { readonly current: boolean } {
  const aberto = useRef(true);
  useEffect(() => {
    aberto.current = true;
    return () => void (aberto.current = false);
  }, []);
  return aberto;
}

// ───────────────────────────────────────────── o número do visor ─────────────────────────────────────────────

type Pergunta = { code: string; message: string };

/**
 * O campo do visor e a pergunta do que parece engano. O freezer que marca 18 °C pode ter parado, ou a pessoa esqueceu o sinal de menos: quem
 * sabe é ela, que está na frente do visor. Enquanto a pergunta não tem resposta, a medida não vai. `tipo` nulo = a comida que está
 * esfriando, que não tem o que perguntar.
 */
export function useGrau(tipo: TipoDeEquipamento | null, inicial = '') {
  const [texto, setTexto] = useState(inicial);
  /** O texto que a pessoa confirmou: se ela escrever outro número, a pergunta volta. */
  const [certo, setCerto] = useState<string | null>(null);
  /** O servidor também pergunta: o cadastro do equipamento pode ter mudado depois que a tela abriu. */
  const [doServidor, setDoServidor] = useState<(Pergunta & { texto: string }) | null>(null);
  const confirmado = certo !== null && certo === texto;
  const lida = conferirGrau(tipo, texto, confirmado);
  const recusa = 'recusa' in lida ? lida.recusa : null;
  const pergunta: Pergunta | null = recusa?.confirmavel ? recusa : !recusa && !confirmado && doServidor?.texto === texto ? doServidor : null;
  return {
    texto,
    setTexto,
    confirmado,
    /** O número que pode ir; nulo = em branco, incompleto ou com a pergunta em aberto. */
    valor: 'valor' in lida && !pergunta ? lida.valor : null,
    pergunta,
    impossivel: recusa?.code === 'GRAU_IMPOSSIVEL' ? recusa.message : null,
    confirmar: () => setCerto(texto),
    /** A recusa que é uma pergunta fica no campo. Falso = a recusa é outra. */
    perguntou(e: unknown): boolean {
      if (!(e instanceof ApiError) || !(e.details as { confirmavel?: unknown } | undefined)?.confirmavel) return false;
      setDoServidor({ texto, code: e.code ?? '', message: e.message });
      return true;
    },
  };
}
export type CampoDoGrau = ReturnType<typeof useGrau>;

/** A hora que está escrita no quadro anda enquanto ele está aberto. */
export function useHora(fuso: string): string {
  const [hora, setHora] = useState(() => horaDe(agoraDoServidor(), fuso));
  useEffect(() => {
    const andar = () => setHora(horaDe(agoraDoServidor(), fuso));
    andar();
    const t = setInterval(andar, 5_000);
    return () => clearInterval(t);
  }, [fuso]);
  return hora;
}

// ───────────────────────────────────────────── anotar ─────────────────────────────────────────────

/**
 * Anotar a medida do campo. O id nasce com o quadro: sem resposta, tentar de novo manda o mesmo, e nada entra duas vezes. Nulo = não foi
 * nada: o número não está pronto, ou o servidor fez uma pergunta, que fica no campo.
 */
export function useAnotar(campo: CampoDoGrau) {
  const id = useRef('');
  id.current ||= uuid();
  const [enviando, setEnviando] = useState(false);
  async function anotar(m: Omit<Parameters<typeof filaDaCozinha.anotar>[0], 'id' | 'valor' | 'confirmado'>): Promise<Resultado | NaoEntrou | null> {
    const { valor, confirmado } = campo;
    if (valor === null || enviando) return null;
    setEnviando(true);
    try {
      return await filaDaCozinha.anotar({ ...m, id: id.current, valor: noCampo(valor), confirmado });
    } catch (e) {
      if (campo.perguntou(e)) return null;
      if (!semResposta(e)) return naoEntrou(e);
      return { motivo: 'Sem conexão com o servidor, e este aparelho não conseguiu guardar a medida. Tente de novo: nada entra duas vezes.', releia: false };
    } finally {
      setEnviando(false);
    }
  }
  return { enviando, anotar };
}

/** A medida que ficou fora da faixa, ou a comida que passou do tempo de esfriar. */
export type ComidaDe = { medidaId: string } | { esfriamentoId: string };

/**
 * O que se fez da comida (SA-6). Um id por resposta, até o servidor confirmar: sem conexão, repetir a mesma não a grava duas vezes, e trocar
 * de ideia é outra anotação.
 */
export function useDecisao(porta: PortaDaMedida, de: ComidaDe) {
  const ids = useRef(new Map<string, string>()).current;
  /** A resposta que está indo. */
  const [enviando, setEnviando] = useState<DestinoDaComida | 'nota' | null>(null);
  async function decidir(r: { destino?: DestinoDaComida; nota?: string; quemId?: string }): Promise<{ texto: string } | NaoEntrou | null> {
    if (enviando) return null;
    const chave = JSON.stringify([de, r.destino, r.nota, r.quemId]);
    const id = ids.get(chave) ?? uuid();
    ids.set(chave, id);
    setEnviando(r.destino ?? 'nota');
    try {
      const { texto } = await apiCozinha.decidir(porta, corpoDaDecisao({ id, ...de, ...r }));
      ids.delete(chave);
      return { texto: texto || 'Anotado.' };
    } catch (e) {
      return naoEntrou(e);
    } finally {
      setEnviando(null);
    }
  }
  return { enviando, decidir };
}

// ───────────────────────────────────────────── a fila deste aparelho ─────────────────────────────────────────────

const NADA: EstadoDaFila = { itens: [], subindo: false, subiram: 0 };

/** O que a fila deste aparelho tem agora. Enquanto a tela estiver aberta, ela tenta mandar. */
export function useFilaDaCozinha(): EstadoDaFila {
  useEffect(() => ligarAFila(), []);
  return useSyncExternalStore(filaDaCozinha.ouvir, filaDaCozinha.estado, () => NADA);
}

/** "3,8 °C". */
export function grauGuardado(m: MedidaGuardada): string {
  const v = lerGrau(m.valor);
  return v === null ? m.valor : grau(v);
}
/** "às 10:41", no relógio da loja da medida. */
export const quandoFoi = (m: MedidaGuardada): string => quandoDe(m.em + ((m.acerto ?? acertoDoRelogio())?.desvio ?? 0), m.loja.fuso);

/** O que a faixa das guardadas diz: a que o servidor recusou, com o motivo, e as que esperam a conexão. */
export function ditoDaFila(fila: EstadoDaFila, lojaId?: string) {
  const linha = (m: MedidaGuardada) => `${grauGuardado(m)}, ${quandoFoi(m)}${lojaId && m.loja.id !== lojaId ? `, ${m.loja.nome}` : ''}`;
  const esperam = fila.itens.filter((m) => !m.recusa);
  return {
    recusadas: fila.itens.flatMap((m) => (m.recusa ? [{ id: m.id, nome: m.nome, titulo: `Esta medida não entrou. ${m.nome}: ${linha(m)}`, motivo: m.recusa.message }] : [])),
    esperam: esperam.map((m) => ({ id: m.id, nome: m.nome, texto: linha(m) })),
    titulo: esperam.length === 1 ? '1 medida guardada neste aparelho' : `${esperam.length} medidas guardadas neste aparelho`,
    rodape: fila.subindo ? 'Mandando agora…' : `${esperam.length === 1 ? 'Sobe sozinha' : 'Sobem sozinhas'} quando a conexão voltar.`,
  };
}
