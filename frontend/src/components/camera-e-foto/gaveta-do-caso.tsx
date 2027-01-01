'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { LINK_DE_BOTAO } from '@/components/lucro/pecas';
import { CorpoDaGaveta, Dica, Linha, LINHAS, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import type { ApiError } from '@/lib/api';
import { apiCaixa } from '@/lib/api-caixa-conferido';
import { comoFoi, guardado, naLista, O_QUE_FALTA, ondeVer, oQueDaParaAnotar, tituloDoQueFalta, topoDoCaso, type CasoNaLista, type LinhaDoCaso, type UmCaso } from '@/lib/caixa-conferido';
import { toast } from '@/lib/toast';
import { FaleiComAEquipe, OQueAconteceu } from './anotar-no-caso';
import { mudouNoCaixa } from './pecas';

// A GAVETA DE UM CASO: o que falta explicar, o que você explicou e o que o próprio caixa explica. Quem estava no turno não está aqui: para ouvir a
// equipe, o caminho é Turnos.

const CORPO = 'caixa-um';

export function GavetaDoCaso({ caso, voltarPara, aoFechar, aoMudar }: { caso: CasoNaLista; voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const { estado, g, carregar, trocar } = useGaveta(() => apiCaixa.um(caso.id), 'Não consegui abrir este caso agora. Ele continua guardado.');
  const [aberto, setAberto] = useState<'explicar' | 'conversar' | null>(null);
  const fechar = () => setAberto(null);
  const reler = () => {
    carregar();
    aoMudar();
  };
  const gravou = (c: UmCaso, feito: string) => {
    fechar();
    toast.success(feito);
    trocar(c);
    aoMudar();
  };
  const faz = g ? oQueDaParaAnotar(g) : null;
  const doQuadro = { voltarPara: CORPO, aoFechar: fechar, aoGravar: gravou, aoErro: (e: ApiError) => mudouNoCaixa(e, { aoFechar: fechar, reler }) };

  return (
    <>
      <Gaveta
        titulo={naLista(g ?? caso).titulo}
        aoFechar={aoFechar}
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {faz?.conversar && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto('conversar')}>
                Falei com a equipe
              </Button>
            )}
            {faz?.explicar && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => setAberto('explicar')}>
                Tem explicação
              </Button>
            )}
          </>
        }
      >
        <CorpoDaGaveta estado={estado} lendo="Abrindo o caso" tentar={carregar}>
          {(c) => (
            <div id={CORPO} tabIndex={-1} className="space-y-4 focus:outline-none" data-caso>
              <p className="break-words text-sm">
                {naLista(c).onde}, {c.quando.charAt(0).toLowerCase() + c.quando.slice(1)}
              </p>
              <OAlto c={c} />
              <AsLinhas titulo={tituloDoQueFalta(c)} linhas={c.faltam} porque={(l) => (c.situacao === 'explicado' ? null : O_QUE_FALTA[l.oque])} />
              <AsLinhas titulo="Você explicou" linhas={c.voce} />
              <AsLinhas titulo="O caixa explica" linhas={c.doCaixa} />
              {c.podeSer.length > 0 && (
                <Secao titulo="O que pode ser">
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    {c.podeSer.map((p) => (
                      <li key={p} className="break-words">
                        {p}
                      </li>
                    ))}
                  </ul>
                </Secao>
              )}
              {c.situacao !== 'explicado' && (
                <Secao titulo="Antes de concluir">
                  <div className="space-y-2 text-sm">
                    <p className="break-words">Ouça quem estava no turno. Este caso não prova nada sozinho.</p>
                    <Link href="/caixa/fechamentos" className={LINK_DE_BOTAO}>
                      Ver o turno
                    </Link>
                    <Dica>{ondeVer(c)}</Dica>
                  </div>
                </Secao>
              )}
              <Dica>{guardado(c)}</Dica>
            </div>
          )}
        </CorpoDaGaveta>
      </Gaveta>
      {g && aberto === 'explicar' && <OQueAconteceu c={g} {...doQuadro} />}
      {g && aberto === 'conversar' && <FaleiComAEquipe c={g} {...doQuadro} />}
    </>
  );
}

function OAlto({ c }: { c: UmCaso }) {
  const topo = topoDoCaso(c);
  return (
    <Faixa tom={topo.tom} titulo={topo.titulo}>
      {topo.texto}
    </Faixa>
  );
}

function AsLinhas({ titulo, linhas, porque = (l) => l.porque }: { titulo: string; linhas: readonly LinhaDoCaso[]; porque?: (l: LinhaDoCaso) => string | null }) {
  if (!linhas.length) return null;
  return (
    <Secao titulo={titulo}>
      <ul className={LINHAS}>
        {linhas.map((l) => (
          <Linha key={l.id} titulo={`Às ${l.hora}`} detalhe={[comoFoi(l), porque(l)].filter(Boolean).join('. ')} />
        ))}
      </ul>
    </Secao>
  );
}
