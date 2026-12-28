'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { TOM } from '@/lib/dados-da-loja';
import { COISAS_POR_VEZ, faltaNasCoisas, LETRAS, maisDias, primeiroDia, type CasoAberto, type PontoNaTela } from '@/lib/fiscalizacao';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { Campo, CampoDoDia, diaCabe, ligado, Linhas } from '@/components/dados-da-loja/pecas';
import { AREA_DE_TEXTO, BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Janela } from '../governo/pecas';
import { CampoDaFoto, useEnvio, useUmaFoto, verAFoto, type DaJanela } from './pecas';

// O QUE A LOJA ARRUMA (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "A sua parte" e "O que a loja arruma"): cada coisa é uma tarefa da loja, com a data e a foto de
// como ficou. O gerente vê só as da loja dele, sem o papel; quem tira uma coisa da lista é o presidente.

type Qual = 'feito' | 'foto' | 'tirar';
const FOTO = { antes: 'Ver como estava', depois: 'Ver como ficou' } as const;

export function Pontos({
  pontos,
  hoje,
  pedeFoto,
  presidente,
  voltarPara,
  aoMudar,
}: {
  pontos: readonly PontoNaTela[];
  hoje: string;
  pedeFoto: boolean;
  presidente: boolean;
  /** Para onde o foco vai quando a linha sai da tela. */
  voltarPara: string;
  aoMudar: () => void;
}) {
  const [aberta, setAberta] = useState<{ qual: Qual; ponto: PontoNaTela } | null>(null);
  const [voltando, setVoltando] = useState(false);
  const voltarAAbrir = async (p: PontoNaTela) => {
    if (voltando) return;
    setVoltando(true);
    try {
      await apiFiscal.desfazerFeito(p.id);
      toast.success('Voltou para a lista, como aberta.');
      aoMudar();
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui mudar agora. Tente de novo.'), 8000);
      if (e instanceof ApiError && [404, 409].includes(e.status)) aoMudar();
    } finally {
      setVoltando(false);
    }
  };
  const janela = aberta && { ponto: aberta.ponto, hoje, pedeFoto, voltarPara, aoFechar: () => setAberta(null), aoMudar };
  return (
    <>
      <Linhas
        itens={pontos.map((p) => ({
          chave: p.id,
          titulo: p.texto,
          texto: p.detalhe,
          lado: (
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <Selo tom={TOM[p.tom]} quebrar>
                {p.rotulo}
              </Selo>
              {/* O mesmo botão, com outro texto: quem estava com o foco nele continua. */}
              <Button
                type="button"
                size="sm"
                variant={p.feito || presidente ? 'outline' : 'default'}
                className={BOTAO_DO_PE}
                disabled={voltando}
                aria-label={`${p.feito ? 'Voltar a abrir' : 'Já fiz'}: ${p.texto}`}
                onClick={() => (p.feito ? void voltarAAbrir(p) : setAberta({ qual: 'feito', ponto: p }))}
              >
                {p.feito ? 'Voltar a abrir' : 'Já fiz'}
              </Button>
              {p.semFoto && (
                <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={`Pôr a foto: ${p.texto}`} onClick={() => setAberta({ qual: 'foto', ponto: p })}>
                  Pôr a foto
                </Button>
              )}
              {p.fotos.map((f) => (
                <Button key={f.id} type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={`${FOTO[f.tipo]}: ${p.texto}`} onClick={() => void verAFoto(f.id, FOTO[f.tipo])}>
                  {FOTO[f.tipo]}
                </Button>
              ))}
              {presidente && !p.feito && (
                <Button type="button" size="sm" variant="ghost" className={BOTAO_DO_PE} aria-label={`Tirar da lista: ${p.texto}`} onClick={() => setAberta({ qual: 'tirar', ponto: p })}>
                  Tirar da lista
                </Button>
              )}
            </span>
          ),
        }))}
      />
      {janela && aberta.qual === 'feito' && <JanelaJaFiz {...janela} />}
      {janela && aberta.qual === 'foto' && <JanelaDaFoto {...janela} />}
      {janela && aberta.qual === 'tirar' && <JanelaTirar {...janela} />}
    </>
  );
}

type DoPonto = DaJanela & { ponto: PontoNaTela; hoje: string; pedeFoto: boolean; voltarPara: string };

function JanelaJaFiz({ ponto, hoje, pedeFoto, voltarPara, aoFechar, aoMudar }: DoPonto) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const foto = useUmaFoto();
  const [dia, setDia] = useState(hoje);
  const de = primeiroDia(hoje);
  const cabe = diaCabe(dia, de, hoje);
  const enviar = () =>
    void envio.mandar(
      () => apiFiscal.feito(ponto.id, dia, foto.arquivo),
      () => {
        toast.success(foto.arquivo ? 'Guardado, com a foto.' : 'Guardado.');
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Janela titulo="Já fez?" botao="Já fiz" pronto={cabe && foto.pronta && (!pedeFoto || !!foto.arquivo)} envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <div tabIndex={-1} data-foco-inicial className="space-y-4 outline-none">
        <p className="break-words font-semibold">{ponto.texto}</p>
        <CampoDaFoto id="fiscal-feito-foto" rotulo="Foto de como ficou" dica={pedeFoto ? 'A sua empresa pede a foto. Foto ou PDF, até 5 MB.' : 'Se tiver. Foto ou PDF, até 5 MB.'} foto={foto} />
        <CampoDoDia id="fiscal-feito-dia" rotulo="Quando" valor={dia} aoMudar={setDia} de={de} ate={hoje} erro={cabe ? undefined : 'Diga o dia, até hoje.'} />
      </div>
    </Janela>
  );
}

/** A coisa já está feita, e a foto não foi junto. */
function JanelaDaFoto({ ponto, hoje, voltarPara, aoFechar, aoMudar }: DoPonto) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const foto = useUmaFoto();
  const enviar = () =>
    void envio.mandar(
      () => apiFiscal.feito(ponto.id, hoje, foto.arquivo),
      () => {
        toast.success('Foto guardada.');
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Janela titulo="Pôr a foto de como ficou" botao="Guardar a foto" pronto={foto.pronta && !!foto.arquivo} envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <div tabIndex={-1} data-foco-inicial className="space-y-4 outline-none">
        <p className="break-words font-semibold">{ponto.texto}</p>
        <CampoDaFoto id="fiscal-depois" rotulo="Foto de como ficou" foto={foto} />
      </div>
    </Janela>
  );
}

function JanelaTirar({ ponto, voltarPara, aoFechar, aoMudar }: DoPonto) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const enviar = () =>
    void envio.mandar(
      () => apiFiscal.tirarDaLista(ponto.id),
      () => {
        toast.success('Saiu da lista da loja.');
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Janela titulo="Tirar da lista da loja?" botao="Tirar da lista" perigo envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words font-semibold">{ponto.texto}</p>
      <p>A loja deixa de ver isto como uma coisa para arrumar. O papel do fiscal não muda.</p>
    </Janela>
  );
}

/** Pôr na lista da loja o que o fiscal apontou, uma coisa por linha. */
export function JanelaDaLista({ g, voltarPara, aoFechar, aoMudar }: DaJanela & { g: CasoAberto; voltarPara: string }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  // Uma chave por janela aberta: o toque repetido não põe a mesma coisa duas vezes.
  const [chave] = useState(uuid);
  const [texto, setTexto] = useState('');
  const [ate, setAte] = useState('');
  const [tentou, setTentou] = useState(false);
  const hoje = g.agora.dia;
  const falta = faltaNasCoisas(texto);
  const diaErrado = !!ate && ate < hoje;
  const erro = tentou ? falta : '';
  const dica = `Uma coisa por linha, até ${COISAS_POR_VEZ} por vez. Vira tarefa da loja, sem o papel do fiscal.`;
  const enviar = () => {
    setTentou(true);
    if (falta || diaErrado) return;
    void envio.mandar(
      () => apiFiscal.porNaLista(g.id, { chave, texto, ate: ate || undefined }),
      () => {
        toast.success('Está na lista da loja.');
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Janela titulo="Pôr na lista da loja" botao="Pôr na lista" envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <Campo id="fiscal-coisas" rotulo="O que é para arrumar" dica={dica} erro={erro}>
        <textarea
          id="fiscal-coisas"
          data-foco-inicial
          rows={4}
          className={AREA_DE_TEXTO}
          maxLength={COISAS_POR_VEZ * (LETRAS.ponto + 20)}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          {...ligado('fiscal-coisas', { dica: true, erro })}
        />
      </Campo>
      <CampoDoDia
        id="fiscal-coisas-ate"
        rotulo="Até quando"
        valor={ate}
        aoMudar={setAte}
        de={hoje}
        ate={maisDias(hoje, 730)}
        dica="Sem data, a tarefa entra no dia de hoje."
        erro={diaErrado ? 'A data é de hoje em diante.' : undefined}
      />
    </Janela>
  );
}
