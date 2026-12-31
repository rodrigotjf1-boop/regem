'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { CASO_DO_CHAT, type CasoDaFila, type ConversaAgora } from '@/lib/atendimento';
import { soAMaisNova } from '@/lib/leitura-mais-nova';

type Canal = { ligado: boolean };
const canalDe = (v: any): Canal | null => (v && typeof v.ligado === 'boolean' ? { ligado: v.ligado } : null);

/**
 * "CONVERSAS AGORA": as da última hora sem caso aberto, com o robô. Existe com a ponte do chat ligada OU com o robô do WhatsApp, do
 * Direct ou do Messenger ligado; `null` num canal = ele não entra para quem está na tela.
 */
export function useConversasAgora(casos: CasoDaFila[], comPonte: boolean) {
  const [conversas, setConversas] = useState<ConversaAgora[] | null>(null);
  const [erro, setErro] = useState(false);
  const [roboResponde, setRoboResponde] = useState(false);
  const [whatsapp, setWhatsapp] = useState<{ ligado: boolean; lida: boolean } | null>(null);
  const [instagram, setInstagram] = useState<Canal | null>(null);
  const [messenger, setMessenger] = useState<Canal | null>(null);
  const lerAMaisNova = useRef(soAMaisNova()).current;

  const ler = useCallback(
    () =>
      lerAMaisNova(
        () => api.atendimentoConversasAgora() as Promise<any>,
        (r) => {
          setConversas(Array.isArray(r?.conversas) ? (r.conversas as ConversaAgora[]) : []);
          setRoboResponde(r?.roboResponde === true);
          const w = canalDe(r?.whatsapp);
          setWhatsapp(w && { ...w, lida: r.whatsapp.lida !== false });
          setInstagram(canalDe(r?.instagram));
          setMessenger(canalDe(r?.messenger));
          setErro(false);
        },
        // Falhou: o que já estava fica, marcado como "não li agora" — nunca vira "nenhuma conversa" (V37).
        () => setErro(true),
      ),
    [lerAMaisNova],
  );

  const comWhatsapp = whatsapp?.ligado === true;
  const comInstagram = instagram?.ligado === true;
  const comMessenger = messenger?.ligado === true;
  const existe = comPonte || comWhatsapp || comInstagram || comMessenger;

  // Relê quando um caso de conversa abre ou fecha: ela sai daqui quando vira caso e volta quando ele é resolvido.
  const casosDeConversa = useMemo(
    () => casos.filter((c) => CASO_DO_CHAT.has(c.tipo) || c.canal === 'whatsapp' || c.canal === 'instagram' || c.canal === 'messenger').map((c) => c.id).join(','),
    [casos],
  );
  useEffect(() => {
    void ler();
  }, [comPonte, casosDeConversa, ler]);
  useEffect(() => {
    if (!existe) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void ler();
    }, 15_000);
    return () => clearInterval(t);
  }, [existe, ler]);

  return { conversas, erro, roboResponde, whatsapp, comPonte, comWhatsapp, comInstagram, comMessenger, existe, ler };
}
export type ConversasAgora = ReturnType<typeof useConversasAgora>;
