'use client';

import { useEffect, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiDados } from '@/lib/api-dados-da-loja';
import { corpoDoAcerto, DESDE_SEMPRE, guardadoAte, type Acerto } from '@/lib/cameras-da-loja';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { CampoDoArquivo, useArquivo } from './arquivo-para-guardar';
import { CampoDoDia, diaCabe, Quadro, useEnvio, type DoDialogo } from './pecas';

// OS DIÁLOGOS DAS CÂMERAS: dizer que um acerto foi feito ("Já virei", "Já tirei", "Já pus") e ver a foto guardada. A foto é da câmera no teto ou da placa
// na parede, tirada por quem acertou: nunca a imagem da câmera.

/** Um acerto feito: o dia e, quando há o que mostrar, a foto. Vale como conferência da loja inteira. */
export function DialogoDoAcerto({ lojaId, acerto, hoje, aoFechar, aoMudar }: DoDialogo & { lojaId: string; acerto: Acerto; hoje: string }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const [dia, setDia] = useState(hoje);
  const foto = useArquivo({ comPdf: false });
  const cabe = diaCabe(dia, DESDE_SEMPRE, hoje);
  const pronto = cabe && foto.pronto;
  const guardar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.acertarCamera(corpoDoAcerto(acerto, lojaId, dia), acerto.foto ? foto.arquivo : null),
      (r) => {
        toast.success(r.meses ? guardadoAte(r.meses) : 'Guardado.');
        aoMudar();
        aoFechar();
      },
    );
  };
  const id = 'dados-acerto';
  return (
    <Quadro titulo={acerto.titulo} botao="Guardar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      <p>{acerto.ajuda}</p>
      {acerto.foto && <CampoDoArquivo id={`${id}-foto`} rotulo={acerto.foto} dica="Se tiver. Até 5 MB." a={foto} />}
      <CampoDoDia id={`${id}-dia`} rotulo="Feito em" valor={dia} aoMudar={setDia} de={DESDE_SEMPRE} ate={hoje} erro={dia && !cabe ? 'O dia vai até hoje.' : undefined} />
    </Quadro>
  );
}

type Vista = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'foto'; endereco: string };

/** A foto que a loja guardou. Ela sai do servidor só para quem cuida das câmeras desta loja. */
export function DialogoDaFoto({ id, titulo, aoFechar }: { id: string; titulo: string; aoFechar: () => void }) {
  const [vista, setVista] = useState<Vista>({ tipo: 'lendo' });
  const [vez, setVez] = useState(0);
  useEffect(() => {
    let vale = true;
    let endereco: string | null = null;
    setVista({ tipo: 'lendo' });
    apiDados.fotoDaCamera(id).then(
      ({ blob }) => {
        if (!vale) return;
        endereco = URL.createObjectURL(blob);
        setVista({ tipo: 'foto', endereco });
      },
      (e) => vale && setVista({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir a foto agora.') }),
    );
    return () => {
      vale = false;
      if (endereco) URL.revokeObjectURL(endereco);
    };
  }, [id, vez]);
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <Button type="button" variant="outline" data-foco-inicial onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div aria-busy={vista.tipo === 'lendo'}>
        {vista.tipo === 'lendo' && (
          <>
            <p className="sr-only" role="status">
              Abrindo a foto…
            </p>
            <Skeleton className="h-64 w-full" />
          </>
        )}
        {vista.tipo === 'erro' && (
          <div className="space-y-3">
            <Faixa tom="critico" aoVivo>
              {vista.msg}
            </Faixa>
            <Button type="button" variant="outline" size="sm" onClick={() => setVez((n) => n + 1)}>
              Tentar de novo
            </Button>
          </div>
        )}
        {vista.tipo === 'foto' && (
          // eslint-disable-next-line @next/next/no-img-element -- endereço local (blob:), que o otimizador do Next não alcança
          <img src={vista.endereco} alt={titulo} className="mx-auto max-h-[70vh] max-w-full rounded-md border border-border" />
        )}
      </div>
    </Dialogo>
  );
}
