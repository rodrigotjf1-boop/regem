'use client';

import { brl, Selo, texto2 } from '@/components/ui/lista';
import { ChipPausa } from '@/components/catalogo/chip-pausa';
import { esgotado, esgotadoNaTv, type EtapaQueTrava, fraseDaEtapaQueTrava, motivoDoEsgotado, pausadoNoTotem, vaiAoTotem } from '@/lib/catalogo-gestao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS COLUNAS DO TOTEM (GoGeM) E DA TV (RegeMBoard) em Gestão do catálogo › Produtos e preços (protótipo aprovado em
// 10/12/2026 — `mockups/regem-catalogo-totem-tv.html`, TT-1 a TT-10). Aparecem só com a ligação viva na loja (a página
// decide). O totem espelha o Regem: o preço é o de venda, sem lápis (TT-2), e a pausa é a do canal `gogem`, publicada na
// hora (TT-3). A TV só recebe "à venda / esgotado" (TT-4). O esgotado do estoque vem antes nos dois (TT-6): o selo e o
// controle desligado até repor — não se cria pausa em cima.

/** O que a publicação no totem fez neste produto nesta visita (`n` = a publicação: só a mais nova pinta, V64). */
export type EnvioAoTotem = { estado: 'publicando' | 'publicado' | 'guardado'; frase: string; hora: string; n: number };

const linha = `block w-full text-xs ${texto2}`;

export function CelulaTotem({
  p,
  envio,
  naoFecha,
  ocupado,
  aoPausar,
  aoTentarDeNovo,
}: {
  p: any;
  envio?: EnvioAoTotem;
  /** Uma etapa que ninguém consegue completar: o totem mostra "Esgotado" mesmo no ar (TT-11). */
  naoFecha?: EtapaQueTrava;
  ocupado: boolean;
  aoPausar: (pausado: boolean) => void;
  aoTentarDeNovo: () => void;
}) {
  if (!vaiAoTotem(p)) return <span className={`text-xs ${texto2}`}>sem código PDV: não vai ao totem</span>;
  const pz = pausadoNoTotem(p);
  const tem = p.precoVenda !== null && p.precoVenda !== undefined && String(p.precoVenda).trim() !== '';
  return (
    <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1.5 xl:justify-start">
      <span className="inline-flex flex-col items-end xl:items-start">
        <span className="font-mono text-sm font-semibold">{tem ? brl(p.precoVenda) : <span className="font-sans text-xs font-normal">sem preço</span>}</span>
        <span className={`text-xs ${texto2}`}>segue o preço de venda</span>
      </span>
      {esgotado(p) ? (
        <>
          <Selo tom={motivoDoEsgotado(p).tom}>{p.foraDeVenda ? motivoDoEsgotado(p).selo : 'Esgotado no estoque'}</Selo>
          <span className={linha}>some do totem {motivoDoEsgotado(p).ateQuando}{pz ? ' · também pausado no totem' : ''}</span>
        </>
      ) : (
        <>
          <ChipPausa pausado={pz} onde="no totem" nome={p.nome} ocupado={ocupado} aoMudar={() => aoPausar(!pz)} />
          {naoFecha && !pz && (
            <>
              <Selo tom="aviso">Aparece esgotado</Selo>
              <span className={`${linha} text-left`}>{fraseDaEtapaQueTrava(naoFecha)}</span>
            </>
          )}
        </>
      )}
      {envio && (
        <span role="status" className="block w-full min-w-0 text-left text-xs">
          {envio.estado === 'publicando' ? (
            <span className={texto2}>Publicando no totem…</span>
          ) : envio.estado === 'publicado' ? (
            <span className="font-semibold text-ok">✓ Publicado no totem às {envio.hora}</span>
          ) : (
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="min-w-0">
                {envio.frase} <span className={texto2}>(às {envio.hora})</span>
              </span>
              <button
                type="button"
                className="inline-flex min-h-8 items-center rounded-md border border-input px-2 text-xs font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={aoTentarDeNovo}
              >
                Tentar de novo<span className="sr-only"> de publicar {p.nome} no totem</span>
              </button>
            </span>
          )}
        </span>
      )}
    </span>
  );
}

export function CelulaTv({
  p,
  hora,
  ocupado,
  aoPausar,
}: {
  p: any;
  /** A hora em que a pausa da TV foi gravada nesta visita (o aviso sai pela nuvem). */
  hora?: string;
  ocupado: boolean;
  aoPausar: (pausado: boolean) => void;
}) {
  const pz = esgotadoNaTv(p);
  return (
    <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1.5 xl:justify-start">
      {esgotado(p) ? (
        <>
          <Selo tom={motivoDoEsgotado(p).tom}>{p.foraDeVenda ? motivoDoEsgotado(p).selo : 'Esgotado no estoque'}</Selo>
          <span className={linha}>some da TV {motivoDoEsgotado(p).ateQuando}{pz ? ' · também esgotado na TV' : ''}</span>
        </>
      ) : (
        <>
          <ChipPausa
            pausado={pz}
            onde="na TV"
            nome={p.nome}
            ocupado={ocupado}
            rotulos={{ noAr: 'À venda na TV', pausado: 'Esgotado na TV', leitor: 'Esgotado na TV' }}
            aoMudar={() => aoPausar(!pz)}
          />
          <span className={linha}>nas TVs em que ele aparece</span>
        </>
      )}
      {hora && (
        <span role="status" className="block w-full min-w-0 text-left text-xs font-semibold text-ok">
          ✓ Gravado às {hora}: a TV recebe o aviso em instantes
        </span>
      )}
    </span>
  );
}
