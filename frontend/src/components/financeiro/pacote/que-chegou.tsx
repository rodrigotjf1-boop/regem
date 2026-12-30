'use client';

import { useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { handleApiError } from '@/lib/api';
import { apiPacote } from '@/lib/api-pacote-contador';
import { aConferir, ehOQueChegou, nomeQueCabe, type OQueChegou, type VoltaParaConferir } from '@/lib/pacote-contador';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '../contas/leitura';
import { AteQuando, NaoEIsto, verOArquivo } from './do-escritorio';
import { VOLTAR_AS_PARTES } from './gaveta-da-parte';

// O QUE O ESCRITÓRIO MANDOU DE VOLTA (PC-11), no pacote do mês e só para o presidente: as guias que esperam por ele, as devolvidas que ainda estão guardadas e os
// contracheques. Conferir é em Impostos e obrigações, onde a guia mora; o contracheque só se baixa. Sem nada guardado, o quadro não aparece.

const NAO_LI = 'Não consegui ver agora o que o escritório mandou de volta. Nada se perdeu.';

function UmArquivo({ v, selo, children }: { v: VoltaParaConferir; selo?: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="min-w-0 space-y-2 border-b border-border pb-4 last:border-b-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span title={v.nome} className="min-w-0 [overflow-wrap:anywhere]">
          <b className="font-semibold">{nomeQueCabe(v.nome)}</b> <span className={`text-xs ${texto2}`}>({v.tamanho})</span>
        </span>
        {selo}
      </div>
      <p className={`break-words text-xs ${texto2}`}>{v.frase}</p>
      {v.situacao === 'recusada' && v.motivo && <p className="break-words">Você escreveu: {v.motivo}</p>}
      <AteQuando sai={v.sai} />
      <div className="flex flex-wrap gap-2">{children}</div>
    </li>
  );
}

export function OQueOEscritorioMandou({ vez, aoConferir }: { vez: number; aoConferir: (id: string) => void }) {
  const { l, carregar, trocar } = useLeitura<OQueChegou | null>(() => apiPacote.oQueChegou().then((r) => (ehOQueChegou(r) ? r : null)), vez, NAO_LI);
  const [devolvendo, setDevolvendo] = useState<VoltaParaConferir | null>(null);
  /** O arquivo que está sendo baixado ou reaberto. */
  const [ocupado, setOcupado] = useState<string | null>(null);
  const chegou = l.tipo === 'ok' ? l.v : null;
  const nada = !chegou || (!chegou.guias.length && !chegou.contracheques.length);
  if (l.tipo === 'erro')
    return (
      <Bloco titulo="O que o escritório mandou de volta">
        <Falhou msg={l.msg} tentar={carregar} />
      </Bloco>
    );
  if (l.tipo !== 'ok' || (nada && !l.velha)) return null;

  const fazer = async (id: string, acao: () => Promise<unknown>, falhou: string) => {
    if (ocupado) return;
    setOcupado(id);
    try {
      await acao();
    } catch (e) {
      toast.error(handleApiError(e, falhou), 9000);
      carregar();
    } finally {
      setOcupado(null);
    }
  };
  const baixar = (v: VoltaParaConferir) =>
    void fazer(
      v.id,
      async () => {
        const { blob, nome } = await apiPacote.baixarOQueChegou(v.id);
        baixarAnexo(blob, nome);
      },
      'Não consegui baixar o arquivo agora. Tente de novo.',
    );
  const reabrir = (v: VoltaParaConferir) =>
    void fazer(
      v.id,
      async () => {
        const r = await apiPacote.reabrir(v.id, v.versao);
        toast.success(r.frase, 6000);
        trocar(r.chegou);
      },
      'O Regem não respondeu agora. Tente de novo.',
    );
  const naoEIsto = (v: VoltaParaConferir) => (
    <Button type="button" size="sm" variant="ghost" aria-label={`Não é isto: ${v.nome}`} onClick={() => setDevolvendo(v)}>
      Não é isto
    </Button>
  );
  const abrir = (v: VoltaParaConferir) => (
    <Button type="button" size="sm" variant="outline" aria-label={`Abrir o arquivo ${v.nome}`} onClick={() => void verOArquivo(v)}>
      Abrir o arquivo
    </Button>
  );
  const voltou = (v: VoltaParaConferir) => (
    <UmArquivo key={v.id} v={v} selo={<Selo tom="aviso">Devolvido</Selo>}>
      <Button type="button" size="sm" variant="outline" aria-label={`Voltar para conferir ${v.nome}`} disabled={ocupado === v.id} onClick={() => reabrir(v)}>
        Voltar para conferir
      </Button>
    </UmArquivo>
  );
  const guias = aConferir(chegou?.guias ?? []);
  const contracheques = aConferir(chegou?.contracheques ?? []);
  const devolvidos = [...(chegou?.guias ?? []), ...(chegou?.contracheques ?? [])].filter((v) => v.situacao === 'recusada');
  return (
    <>
      <Bloco titulo="O que o escritório mandou de volta">
        {l.velha && <Falhou msg={`${l.velha} O que aparece é da leitura de antes.`} tentar={carregar} />}
        {guias.length > 0 && (
          <div className="space-y-3 text-sm">
            <h3 className="font-semibold">Guias para conferir</h3>
            <p className={`break-words text-xs ${texto2}`}>
              {chegou?.confere ? 'Nada foi lançado. Você confere a guia com a agenda, e lançar pede o seu PIN.' : 'Nada foi lançado. Impostos e obrigações não está ligado: a guia só se abre daqui.'}
            </p>
            <ul className="space-y-4">
              {guias.map((v) => (
                <UmArquivo key={v.id} v={v}>
                  {chegou?.confere && (
                    <Button type="button" size="sm" aria-label={`Conferir ${v.nome}`} onClick={() => aoConferir(v.id)}>
                      Conferir
                    </Button>
                  )}
                  {abrir(v)}
                  {naoEIsto(v)}
                </UmArquivo>
              ))}
            </ul>
          </div>
        )}
        {contracheques.length > 0 && (
          <div className="space-y-3 text-sm">
            <h3 className="font-semibold">Contracheques da equipe</h3>
            <p className={`break-words text-xs ${texto2}`}>Só você vê. Baixe antes do prazo, se quiser ficar com eles.</p>
            <ul className="space-y-4">
              {contracheques.map((v) => (
                <UmArquivo key={v.id} v={v}>
                  <Button type="button" size="sm" variant="outline" aria-label={`Baixar ${v.nome}`} disabled={ocupado === v.id} onClick={() => baixar(v)}>
                    {ocupado === v.id ? 'Baixando…' : 'Baixar'}
                  </Button>
                  {naoEIsto(v)}
                </UmArquivo>
              ))}
            </ul>
          </div>
        )}
        {devolvidos.length > 0 && (
          <div className="space-y-3 text-sm">
            <h3 className="font-semibold">Devolvidos ao escritório</h3>
            <ul className="space-y-4">{devolvidos.map(voltou)}</ul>
          </div>
        )}
      </Bloco>
      {devolvendo && (
        <NaoEIsto
          key={devolvendo.id}
          v={devolvendo}
          voltarPara={VOLTAR_AS_PARTES}
          aoFechar={() => setDevolvendo(null)}
          aoFeito={(r) => {
            setDevolvendo(null);
            trocar(r.chegou);
          }}
          aoReler={() => {
            setDevolvendo(null);
            carregar();
          }}
        />
      )}
    </>
  );
}
