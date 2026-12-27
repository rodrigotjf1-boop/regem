'use client';

import { useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { FOTO_NAO_ABRIU } from '@/lib/foto-para-mandar';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { abrirAFoto, semResposta } from './pecas';

// AS FOTOS DA VISITA (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "Fotografe o que ele olhar"): um toque abre a câmera, e cada foto sobe na hora, que é a hora
// que fica nela. A que não conseguiu subir espera na tela, para mandar de novo: o fiscal já foi para outro canto, e ninguém tira aquela foto outra vez.

/** `parou`: não subiu, e espera a pessoa mandar de novo. */
interface FotoDaVez { n: number; arquivo: File; parou: boolean }

export function useFotosDaVisita(visitaId: string | null, aoMudar: () => void) {
  const [daVez, setDaVez] = useState<FotoDaVez[]>([]);
  const quantas = useRef(0);

  const tirar = (n: number) => setDaVez((l) => l.filter((f) => f.n !== n));
  const mandar = async ({ n, arquivo }: FotoDaVez, id: string) => {
    setDaVez((l) => l.map((f) => (f.n === n ? { ...f, parou: false } : f)));
    try {
      await apiFiscal.fotoDaVisita(id, arquivo);
      tirar(n);
      toast.success('Foto guardada, com a hora.');
      aoMudar();
    } catch (e) {
      if (semResposta(e) || (e instanceof ApiError && e.status === 429)) return setDaVez((l) => l.map((f) => (f.n === n ? { ...f, parou: true } : f)));
      // Recusada: mandar de novo não adianta, e a frase diz por quê.
      tirar(n);
      toast.error(handleApiError(e), 9000);
      aoMudar();
    }
  };
  const receber = async (arquivos: readonly File[]) => {
    if (!visitaId) return;
    for (const a of arquivos) {
      try {
        const { arquivo, url } = await abrirAFoto(a);
        if (url) URL.revokeObjectURL(url);
        const nova = { n: ++quantas.current, arquivo, parou: false };
        setDaVez((l) => [...l, nova]);
        void mandar(nova, visitaId);
      } catch (e) {
        toast.error((e instanceof Error && e.message) || FOTO_NAO_ABRIU, 9000);
      }
    }
  };
  const mandarDeNovo = () => visitaId && daVez.filter((f) => f.parou).forEach((f) => void mandar(f, visitaId));
  return { daVez, paradas: daVez.filter((f) => f.parou).length, receber, mandarDeNovo };
}
export type FotosDaVisita = ReturnType<typeof useFotosDaVisita>;

/** O botão que abre a câmera do celular. */
export function BotaoDeFotografar({ fotos, parado }: { fotos: FotosDaVisita; parado: boolean }) {
  const camera = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button type="button" size="sm" className={BOTAO_DO_PE} disabled={parado} onClick={() => camera.current?.click()}>
        Fotografar
      </Button>
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        tabIndex={-1}
        aria-label="Foto do que ele olhou"
        onChange={(e) => {
          const lista = Array.from(e.target.files ?? []);
          // A mesma foto pode ser escolhida de novo.
          e.target.value = '';
          void fotos.receber(lista);
        }}
      />
    </>
  );
}

/** As que ainda não subiram, em qualquer momento da visita. */
export function FotosPorMandar({ fotos }: { fotos: FotosDaVisita }) {
  const indo = fotos.daVez.length - fotos.paradas;
  if (fotos.paradas)
    return (
      <Faixa tom="critico" titulo={fotos.paradas === 1 ? 'Uma foto não foi' : `${fotos.paradas} fotos não foram`} aoVivo>
        <span className="block">Confira a internet e mande de novo. Se você sair desta tela, {fotos.paradas === 1 ? 'ela se perde' : 'elas se perdem'}.</span>
        <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} onClick={fotos.mandarDeNovo}>
          Mandar de novo
        </Button>
      </Faixa>
    );
  return (
    <p role="status" className={indo ? 'text-sm' : 'sr-only'}>
      {indo ? (indo === 1 ? 'Guardando a foto…' : `Guardando ${indo} fotos…`) : ''}
    </p>
  );
}
