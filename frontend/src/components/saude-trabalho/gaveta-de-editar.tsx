'use client';

import { useState } from 'react';
import { Falhou, type useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import type { Envio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';

// A GAVETA DE EDITAR: as datas de todos, o grupo de cada função, o que um grupo pede e a clínica. Nada é gravado antes do "Salvar", e fechar
// com algo por salvar pergunta antes. O cursor começa no texto do alto: a lista chega depois, e o foco ficaria no X.

export function GavetaDeEditar({
  titulo,
  media,
  voltarPara,
  envio,
  porSalvar,
  pronto,
  confirmar = 'Salvar',
  aoFechar,
  aoSalvar,
  children,
}: {
  titulo: string;
  media?: boolean;
  voltarPara: string;
  envio: Envio;
  /** O que se perde se a pessoa sair agora ("3 datas preenchidas"). Vazio: nada. */
  porSalvar: string;
  pronto: boolean;
  /** O nome do botão, quando ele faz mais do que salvar. */
  confirmar?: string;
  aoFechar: () => void;
  aoSalvar: () => void;
  children: React.ReactNode;
}) {
  const [saindo, setSaindo] = useState(false);
  return (
    <>
      <Gaveta
        titulo={titulo}
        media={media}
        aoFechar={() => (porSalvar ? setSaindo(true) : aoFechar())}
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => (porSalvar ? setSaindo(true) : aoFechar())}>
              Fechar
            </Button>
            <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || envio.enviando} onClick={aoSalvar}>
              {envio.enviando ? 'Salvando…' : confirmar}
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-sm focus:outline-none" tabIndex={-1} data-foco-inicial>
          {children}
          {envio.erro && (
            <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
              {envio.erro}
            </p>
          )}
        </div>
      </Gaveta>
      {saindo && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setSaindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setSaindo(false)}>
                Continuar editando
              </Button>
              <Button type="button" variant="destructive" onClick={aoFechar}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="break-words text-sm">Ainda não salvei: {porSalvar}. Se sair agora, isso se perde.</p>
        </Dialogo>
      )}
    </>
  );
}

/** O que a gaveta lê antes de mostrar: carregando, a falha com "Tentar de novo", e o conteúdo. */
export function Lido<T>({ leitura, children }: { leitura: ReturnType<typeof useLeitura<T>>; children: (v: T) => React.ReactNode }) {
  const { l, carregar } = leitura;
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  return (
    <>
      {l.velha && <Falhou msg={l.velha} tentar={carregar} />}
      {children(l.v)}
    </>
  );
}
