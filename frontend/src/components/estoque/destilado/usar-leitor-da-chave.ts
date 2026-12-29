'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { chaveDoQueACameraLeu } from '@/lib/destilado';

// A câmera lendo a chave da nota: o código de barras do DANFE ou o QR Code do cupom, nos aparelhos em que o navegador sabe ler um (o Android, sim; o
// iPhone, ainda não). Só vale a leitura que confere os 44 números; o resto do que passa na frente da câmera é ignorado.

type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue?: string }[]> };
type ComDetector = { BarcodeDetector: new (o: { formats: string[] }) => Detector };
type Sessao = { stream: MediaStream | null; viva: boolean };

/** De quanto em quanto tempo se olha um quadro. */
const ENTRE_QUADROS = 350;

export function useLeitorDaChave(aoLer: (chave: string) => void) {
  const video = useRef<HTMLVideoElement>(null);
  const sessao = useRef<Sessao | null>(null);
  const [ligada, setLigada] = useState(false);
  const [aviso, setAviso] = useState('');
  // A leitura chega bem depois do toque: quem a recebe é a tela de agora.
  const quemRecebe = useRef(aoLer);
  useEffect(() => {
    quemRecebe.current = aoLer;
  });

  const desligar = useCallback(() => {
    const s = sessao.current;
    sessao.current = null;
    if (s) {
      s.viva = false;
      s.stream?.getTracks().forEach((t) => t.stop());
    }
    setLigada(false);
  }, []);
  useEffect(() => desligar, [desligar]);

  const ligar = async () => {
    if (sessao.current) return;
    const esta: Sessao = { stream: null, viva: true };
    sessao.current = esta;
    setAviso('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (!esta.viva) {
        // A tela fechou enquanto o aparelho perguntava se podia: a câmera não fica ligada sem ninguém.
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      esta.stream = stream;
      setLigada(true);
      if (video.current) {
        video.current.srcObject = stream;
        await video.current.play();
      }
      const detector = new (window as unknown as ComDetector).BarcodeDetector({ formats: ['code_128', 'qr_code'] });
      const olhar = async () => {
        if (!esta.viva || !video.current) return;
        const lidos = await detector.detect(video.current).catch(() => []); // quadro ainda sem imagem
        const chave = lidos.map((l) => chaveDoQueACameraLeu(l.rawValue ?? '')).find((c) => c !== null);
        if (!esta.viva) return;
        if (chave) {
          desligar();
          quemRecebe.current(chave);
        } else setTimeout(() => void olhar(), ENTRE_QUADROS);
      };
      void olhar();
    } catch {
      if (!esta.viva) return;
      desligar();
      setAviso('Não consegui abrir a câmera. Libere a câmera para o Regem no navegador, ou digite a chave.');
    }
  };

  const pode = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;
  return { video, pode, ligada, aviso, ligar, desligar };
}
