'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { LINK_DE_BOTAO } from '@/components/lucro/pecas';
import { BotaoDaLinha, CorpoDaGaveta, Dica, Linha, LINHAS, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import type { ApiError } from '@/lib/api';
import { apiCaixa } from '@/lib/api-caixa-conferido';
import {
  comoFoi, guardado, naLista, O_QUE_FALTA, ondeVer, oQueDaParaAnotar, podePedirRecorte, tituloDoQueFalta, topoDoCaso, type CasoNaLista, type LinhaComRecorte, type LinhaDoCaso, type UmCaso,
} from '@/lib/caixa-conferido';
import { COMO_RESOLVER, doRecorte, ESTAVA_SEM_IMAGEM, noGravadorAte, oQueNasceuSozinho, quantoFica, quemAbriu } from '@/lib/recorte-do-caixa';
import { toast } from '@/lib/toast';
import { FaleiComAEquipe, OQueAconteceu } from './anotar-no-caso';
import { ORecorte } from './o-recorte';
import { mudouNoCaixa } from './pecas';

// A GAVETA DE UM CASO: o que falta explicar, o que você explicou e o que o próprio caixa explica. Em cada linha que o caixa não explica, o recorte do
// balcão naquela hora. Quem estava no turno não está aqui: para ouvir a equipe, o caminho é Turnos.

const CORPO = 'caixa-um';
type Aberto = { o: 'explicar' | 'conversar' } | { o: 'recorte'; linha: LinhaComRecorte } | null;

export function GavetaDoCaso({ caso, voltarPara, aoFechar, aoMudar }: { caso: CasoNaLista; voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const { estado, g, carregar, trocar } = useGaveta(() => apiCaixa.um(caso.id), 'Não consegui abrir este caso agora. Ele continua guardado.');
  const [aberto, setAberto] = useState<Aberto>(null);
  const fechar = () => setAberto(null);
  /** O pedido do recorte muda a linha e "As imagens": a gaveta relê, e a lista de trás não muda. */
  const fecharORecorte = () => {
    fechar();
    carregar();
  };
  const verRecorte = (linha: LinhaComRecorte) => setAberto({ o: 'recorte', linha });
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
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto({ o: 'conversar' })}>
                Falei com a equipe
              </Button>
            )}
            {faz?.explicar && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => setAberto({ o: 'explicar' })}>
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
              <AsLinhas titulo={tituloDoQueFalta(c)} linhas={c.faltam} porque={(l) => (c.situacao === 'explicado' ? null : O_QUE_FALTA[l.oque])} podePedir={podePedirRecorte(c)} aoVer={verRecorte} />
              <AsLinhas titulo="Você explicou" linhas={c.voce} podePedir={false} aoVer={verRecorte} />
              <AsImagens c={c} />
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
      {g && aberto?.o === 'explicar' && <OQueAconteceu c={g} {...doQuadro} />}
      {g && aberto?.o === 'conversar' && <FaleiComAEquipe c={g} {...doQuadro} />}
      {g && aberto?.o === 'recorte' && <ORecorte caso={g.id} linha={aberto.linha} podePedir={podePedirRecorte(g)} voltarPara={CORPO} aoFechar={fecharORecorte} aoErro={doQuadro.aoErro} />}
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

function AsLinhas<L extends LinhaDoCaso & Partial<LinhaComRecorte>>({
  titulo,
  linhas,
  porque = (l) => l.porque,
  podePedir = false,
  aoVer,
}: {
  titulo: string;
  linhas: readonly L[];
  porque?: (l: L) => string | null;
  podePedir?: boolean;
  /** Sem ele, a linha não tem recorte: o próprio caixa explica. */
  aoVer?: (l: L) => void;
}) {
  if (!linhas.length) return null;
  return (
    <Secao titulo={titulo}>
      <ul className={LINHAS}>
        {linhas.map((l) => {
          const oferece = l.recorte && aoVer ? doRecorte(l.recorte, podePedir) : null;
          return (
            <Linha key={l.id} titulo={`Às ${l.hora}`} detalhe={[comoFoi(l), porque(l), oferece === 'parada' ? ESTAVA_SEM_IMAGEM : null].filter(Boolean).join('. ')}>
              {oferece === 'ver' && <BotaoDaLinha rotulo="Ver o recorte" de={`às ${l.hora}`} aoClicar={() => aoVer?.(l)} />}
            </Linha>
          );
        })}
      </ul>
    </Secao>
  );
}

/** O prazo do recorte, até quando o vídeo está na loja e quem abriu. Sem tudo pronto, o que falta para ter imagem. */
function AsImagens({ c }: { c: UmCaso }) {
  const { imagens: i } = c;
  const fechado = c.situacao === 'explicado';
  if (fechado && !i.prontos) return null;
  const falta = fechado ? [] : i.falta;
  const gravador = noGravadorAte(i.noGravador);
  const sozinhos = oQueNasceuSozinho(i);
  return (
    <Secao titulo="As imagens">
      {falta.length > 0 && (
        <>
          <ul className={LINHAS}>
            {falta.map((f) => (
              <Linha key={f.o} titulo={f.diz} detalhe={COMO_RESOLVER[f.o]} />
            ))}
          </ul>
          <Dica>Até lá, o caso continua só com a hora.</Dica>
        </>
      )}
      {(!falta.length || i.prontos > 0) && (
        <Pares>
          <Par rotulo="O recorte">{quantoFica(i)}</Par>
          {sozinhos && <Par rotulo="Pedido sozinho">{sozinhos}</Par>}
          {gravador && <Par rotulo="No gravador da loja">{gravador}</Par>}
          {i.prontos > 0 && <Par rotulo="Quem abriu">{quemAbriu(i.abriu)}</Par>}
        </Pares>
      )}
    </Secao>
  );
}
