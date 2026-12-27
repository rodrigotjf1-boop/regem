'use client';

import { useId, useState } from 'react';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import type { ConvencaoGravada, ConvencaoNaTela, SindicatoNaTela } from '@/lib/prazos-pessoas';
import { BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { abrirArquivo } from '@/components/vencimentos/pecas';
import { Faixa } from './pecas';
import { doErro, useEnvio } from './use-envio';

// CONFERIR CAMPO A CAMPO (DP-10): cada item com o valor, a cláusula, o trecho do papel e o PDF aberto na página dela. "Conferi tudo" só depois
// de todos marcados, e vale para o que está escrito agora: mudou uma linha, confere de novo.

export function ConferirConvencao({
  convencao,
  voltarPara,
  aoFechar,
  aoMudou,
  aoGravar,
}: {
  convencao: ConvencaoNaTela;
  voltarPara: string;
  aoFechar: () => void;
  aoMudou: (novo: SindicatoNaTela, id: string) => void;
  aoGravar: (r: ConvencaoGravada) => void;
}) {
  const base = useId();
  const [c, setC] = useState(convencao);
  const [certos, setCertos] = useState<string[]>([]);
  const envio = useEnvio();
  const total = c.paraConferir.length;
  const faltam = total - certos.length;

  const enviar = () => {
    if (faltam) return;
    void envio.mandar(
      { id: c.id, versao: c.versao, conferidos: certos },
      (pedido) => apiPrazos.conferirConvencao(c.id, { versao: c.versao, conferidos: certos, pedido }),
      aoGravar,
      (e) => {
        // Alguém mudou um item no meio: a conferência recomeça no que está escrito agora.
        const novo = doErro<{ sindicato: SindicatoNaTela }>(e).sindicato;
        if (e.code !== 'SINDICATO_MUDOU' || !novo) return false;
        aoMudou(novo, c.id);
        const agora = novo.convencoes.find((x) => x.id === c.id);
        if (agora) {
          setC(agora);
          setCertos([]);
        }
        return false;
      },
    );
  };

  return (
    <Gaveta
      titulo="Conferir campo a campo"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      media
      rodape={
        <>
          <p className={`mr-auto self-center text-sm ${texto2}`} role="status">
            {faltam ? `${faltam === 1 ? 'Falta 1' : `Faltam ${faltam}`} de ${total}` : 'Tudo marcado'}
          </p>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!!faltam || envio.enviando} onClick={enviar}>
            {envio.enviando ? 'Um instante…' : 'Conferi tudo'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="space-y-2 focus:outline-none" tabIndex={-1} data-foco-inicial>
          <p className="break-words font-bold">{c.nome}</p>
          <p className="break-words">
            Compare cada linha com a convenção e marque a que está certa. Com tudo conferido, a data-base, a multa e a homologação passam a valer nas contas.
          </p>
        </div>
        {envio.erro && (
          <Faixa tom="crit" aoVivo>
            {envio.erro}
          </Faixa>
        )}
        <ol className="space-y-3">
          {c.paraConferir.map((i) => {
            const doPapel = i.origem === 'papel';
            return (
              <li key={i.chave} className="min-w-0 space-y-2 rounded-md border border-border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="min-w-0 flex-1 basis-40 break-words font-bold">{i.nome}</h3>
                  <Selo tom={doPapel ? 'info' : 'neutro'}>{doPapel ? 'Do papel' : 'Preenchido à mão'}</Selo>
                </div>
                <p className="break-words text-base">{i.valor}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className={`break-words ${texto2}`}>{i.onde ?? 'Sem a cláusula anotada'}</span>
                  {c.papel?.temArquivo && (
                    <button
                      type="button"
                      aria-label={`Ver no papel: ${i.nome}`}
                      onClick={() => void abrirArquivo(c.papel!.id, c.papel!.nome, i.pagina)}
                      className="min-h-11 rounded-sm font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Ver no papel
                    </button>
                  )}
                </div>
                {i.trecho && (
                  <blockquote className="break-words border-l-4 border-primary bg-primary/10 px-3 py-2">
                    <span className={`block text-xs font-bold ${texto2}`}>O que está escrito no papel</span>
                    {i.trecho}
                  </blockquote>
                )}
                <Marca id={`${base}-${i.chave}`} marcada={certos.includes(i.chave)} aoMudar={(sim) => setCertos((x) => (sim ? [...x, i.chave] : x.filter((y) => y !== i.chave)))}>
                  Está certo<span className="sr-only">: {i.nome}</span>
                </Marca>
              </li>
            );
          })}
        </ol>
        <p className={`break-words ${texto2}`}>
          Achou um erro? {c.papel ? 'O que veio do papel se corrige nele, em Vencimentos. O que foi preenchido à mão, em "Mudar".' : 'Volte e toque em "Mudar".'}
        </p>
      </div>
    </Gaveta>
  );
}
