'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { Dica } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCaixa } from '@/lib/api-caixa-conferido';
import { comoFoi, type LinhaComRecorte } from '@/lib/caixa-conferido';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { descricaoDoRecorte, ESPERANDO, O_ROSTO, oRelogioDiz, ondeEstaOTrecho, type RecorteNaTela } from '@/lib/recorte-do-caixa';

// O RECORTE DE UMA LINHA DO CASO (OL-1): abrir é pedir. Enquanto a loja não manda, a tela pergunta de novo; fechar não desfaz o pedido. A imagem vive
// só enquanto o quadro está aberto: nada dela fica no aparelho.

const PERGUNTA_DE_NOVO_MS = 3_000;
type Vista = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'ok'; r: RecorteNaTela };

export function ORecorte({ caso, linha, podePedir, voltarPara, aoFechar, aoErro }: {
  caso: string;
  linha: LinhaComRecorte;
  podePedir: boolean;
  voltarPara: string;
  aoFechar: () => void;
  /** A recusa que fecha o quadro e relê o caso. */
  aoErro: (e: ApiError) => boolean;
}) {
  const [vista, setVista] = useState<Vista>({ tipo: 'lendo' });
  const [vez, setVez] = useState<{ n: number; pede: boolean }>({ n: 0, pede: linha.recorte.situacao === 'nenhum' });
  const recusa = useRef(aoErro);
  recusa.current = aoErro;
  const lendo = useRef(false);
  const vivo = useRef(true);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  /** Uma por vez: a pergunta seguinte não passa na frente da que ainda não voltou. */
  const buscar = useCallback(
    async (pede: boolean) => {
      if (lendo.current) return;
      lendo.current = true;
      try {
        const r = await (pede ? apiCaixa.pedirRecorte(caso, linha.id) : apiCaixa.verRecorte(caso, linha.id));
        if (vivo.current) setVista({ tipo: 'ok', r });
      } catch (e) {
        if (!vivo.current || (e instanceof ApiError && recusa.current(e))) return;
        // A pergunta repetida que falhou de passagem não apaga o que já está na tela: a próxima tenta de novo.
        setVista((v) => (v.tipo === 'ok' && falhaDePassagem(e) ? v : { tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir o recorte agora.') }));
      } finally {
        lendo.current = false;
      }
    },
    [caso, linha.id],
  );
  useEffect(() => void buscar(vez.pede), [buscar, vez]);
  const esperando = vista.tipo === 'ok' && vista.r.situacao === 'pedido';
  useEffect(() => (esperando ? lerComAbaVisivel(() => void buscar(false), PERGUNTA_DE_NOVO_MS) : undefined), [esperando, buscar]);

  const deNovo = (pede: boolean) => {
    setVista({ tipo: 'lendo' });
    setVez((v) => ({ n: v.n + 1, pede }));
  };
  return (
    <Dialogo
      titulo={`Às ${linha.hora}`}
      largura="lg"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" variant="outline" data-foco-inicial onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-4 text-sm" aria-busy={vista.tipo === 'lendo' || esperando} data-recorte>
        <p className="break-words font-semibold">{comoFoi(linha)}</p>
        {vista.tipo === 'lendo' && <LugarDaImagem diz="Abrindo o recorte" />}
        {vista.tipo === 'erro' && <Falhou msg={vista.msg} tentar={() => deNovo(vez.pede)} />}
        {vista.tipo === 'ok' && (
          <>
            {vista.r.situacao === 'pronto' && <AImagem caso={caso} linha={linha.id} r={vista.r} aoErro={aoErro} />}
            {esperando && (
              <>
                <LugarDaImagem diz={null} />
                <p role="status" className="break-words">
                  {ESPERANDO}
                </p>
              </>
            )}
            {vista.r.situacao === 'sem_recorte' && (
              <Faixa tom="aviso" aoVivo titulo="Não veio o recorte">
                <span className="block break-words">{vista.r.frase}</span>
                {vista.r.deNovo && podePedir && (
                  <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => deNovo(true)}>
                    Pedir de novo
                  </Button>
                )}
              </Faixa>
            )}
            <OTrecho r={vista.r} />
            <Dica>{O_ROSTO}</Dica>
            {vista.r.situacao === 'pronto' && vista.r.apagaEm && <Dica>Aqui, o recorte fica no máximo até {vista.r.apagaEm}.</Dica>}
          </>
        )}
      </div>
    </Dialogo>
  );
}

/** Onde procurar o vídeo, na loja. O desconto do relógio já está na hora. */
function OTrecho({ r }: { r: RecorteNaTela }) {
  const onde = ondeEstaOTrecho(r);
  if (!onde) return null;
  return (
    <div className="space-y-1">
      <p className="break-words">{onde}</p>
      {!r.gravador.jaSaiu && <p className="break-words">{oRelogioDiz(r.relogio)}</p>}
    </div>
  );
}

function LugarDaImagem({ diz }: { diz: string | null }) {
  return (
    <>
      {diz && (
        <p className="sr-only" role="status">
          {diz}
        </p>
      )}
      <Skeleton className="aspect-video w-full" />
    </>
  );
}

type Imagem = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'foto'; endereco: string };
/** A imagem sai do servidor com a sessão do presidente. O endereço é deste aparelho e morre com o quadro. */
function AImagem({ caso, linha, r, aoErro }: { caso: string; linha: string; r: RecorteNaTela; aoErro: (e: ApiError) => boolean }) {
  const [vista, setVista] = useState<Imagem>({ tipo: 'lendo' });
  const [vez, setVez] = useState(0);
  const recusa = useRef(aoErro);
  recusa.current = aoErro;
  useEffect(() => {
    let vale = true;
    let endereco: string | null = null;
    setVista({ tipo: 'lendo' });
    apiCaixa.imagemDoRecorte(caso, linha).then(
      (blob) => {
        if (!vale) return;
        endereco = URL.createObjectURL(blob);
        setVista({ tipo: 'foto', endereco });
      },
      (e) => {
        if (!vale || (e instanceof ApiError && recusa.current(e))) return;
        setVista({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir a imagem agora.') });
      },
    );
    return () => {
      vale = false;
      if (endereco) URL.revokeObjectURL(endereco);
    };
  }, [caso, linha, vez]);
  if (vista.tipo === 'lendo') return <LugarDaImagem diz="Abrindo a imagem" />;
  if (vista.tipo === 'erro') return <Falhou msg={vista.msg} tentar={() => setVez((n) => n + 1)} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- endereço local (blob:), que o otimizador do Next não alcança
    <img
      src={vista.endereco}
      alt={descricaoDoRecorte(r)}
      width={r.imagem?.largura}
      height={r.imagem?.altura}
      className="mx-auto h-auto max-h-[60vh] w-auto max-w-full rounded-md border border-border"
    />
  );
}
