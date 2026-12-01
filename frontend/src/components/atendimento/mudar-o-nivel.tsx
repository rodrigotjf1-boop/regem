'use client';

import { useEffect, useState } from 'react';
import { api, ApiError, getCategoria } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { tituloDoCaso, type CasoDaFila } from '@/lib/atendimento';
import { NIVEIS, NOME_DO_NIVEL, alvoTexto, minimoDosSinais, nivelDoCaso, type Nivel, type TriagemDaLoja } from '@/lib/triagem';
import { SeloDoNivel } from './selo-do-nivel';

const MAX_MOTIVO = 300;

/**
 * "MUDAR O NÍVEL" (TR-5 da triagem): o nível novo e o motivo, sempre obrigatório (fica na auditoria). Qualquer pessoa sobe;
 * descer abaixo do que os sinais pedem só gerente e presidente — quem decide é o SERVIDOR (a tela só avisa antes). Vai junto o
 * nível que o diálogo mostrou (`visto`): se o caso mudou no meio, o servidor recusa (409 `NIVEL_MUDOU`) e a tela relê.
 */
export function MudarONivel({
  caso,
  triagemDaLoja,
  aoFechar,
  aoMudar,
}: {
  caso: CasoDaFila;
  triagemDaLoja: TriagemDaLoja;
  aoFechar: () => void;
  aoMudar: () => Promise<void>;
}) {
  const agora = nivelDoCaso(caso);
  const minimo = minimoDosSinais(caso.triagem);
  const [para, setPara] = useState<Nivel | null>(null);
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const [semMotivo, setSemMotivo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  // O perfil só depois de montar (V35) — a nota "só gerente e presidente" muda de texto; o servidor confere de novo.
  const [gestao, setGestao] = useState(false);
  useEffect(() => setGestao(['presidente', 'gerente'].includes(getCategoria() ?? '')), []);
  const abaixo = para != null && minimo != null && para > minimo;

  async function mudar() {
    if (enviando) return;
    const m = motivo.replace(/\s+/g, ' ').trim();
    setSemMotivo(!m);
    if (!para) {
      setErro('Escolha o nível novo.');
      return;
    }
    if (!m) return;
    setEnviando(true);
    setErro('');
    try {
      await api.atendimentoMudarNivel(caso.id, para, m, agora);
      toast.success(`Nível mudado para ${NOME_DO_NIVEL[para]}. Ficou na auditoria com o motivo.`);
      aoFechar();
      await aoMudar();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'NIVEL_MUDOU') {
        // O caso mudou de nível enquanto o diálogo estava aberto: relê e pede para conferir (o servidor não gravou).
        toast.error(e.message);
        aoFechar();
        await aoMudar();
        return;
      }
      setErro(e instanceof Error ? e.message : 'Não foi possível mudar o nível.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      titulo={`Mudar o nível · ${tituloDoCaso(caso)}`}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" disabled={enviando} onClick={() => void mudar()}>
            Mudar o nível
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm">
          Agora: <SeloDoNivel nivel={agora} />.
          {minimo != null && (
            <>
              {' '}
              Os sinais pedem no mínimo <SeloDoNivel nivel={minimo} />.
            </>
          )}
        </p>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-sm font-semibold">O nível novo</legend>
          {NIVEIS.map((n) => (
            <label
              key={`nivel-${n}`}
              className={`flex min-h-11 items-center gap-2 rounded-md border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10 ${
                n === agora ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
              }`}
            >
              <input type="radio" name="nivel-novo" value={n} disabled={n === agora} checked={para === n} onChange={() => setPara(n)} />
              <SeloDoNivel nivel={n} />
              <span className="text-xs text-secondary-foreground">alvo: {alvoTexto(n, triagemDaLoja)}</span>
              {n === agora && <span className="text-xs text-secondary-foreground">(o de agora)</span>}
            </label>
          ))}
        </fieldset>
        {abaixo && (
          <p className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm" role="status">
            Abaixo do que os sinais pedem ({NOME_DO_NIVEL[minimo!]}): só gerente e presidente podem descer — o servidor confere.
            {gestao ? ' Depois disso, o Regem só sobe de novo por um sinal novo ou pela espera.' : ' Peça a um gerente.'}
          </p>
        )}
        <div className="space-y-1">
          <label htmlFor="nivel-motivo" className="text-sm font-semibold">
            Motivo (obrigatório)
          </label>
          <textarea
            id="nivel-motivo"
            maxLength={MAX_MOTIVO}
            rows={3}
            value={motivo}
            onChange={(e) => {
              setMotivo(e.target.value);
              if (semMotivo && e.target.value.trim()) setSemMotivo(false);
            }}
            aria-invalid={semMotivo}
            aria-describedby="nivel-motivo-ajuda"
            placeholder="Ex.: falei com a cliente, ela pode esperar o próximo entregador"
            className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <p id="nivel-motivo-ajuda" className="text-xs text-secondary-foreground">
            Fica na auditoria com o seu nome e a hora.
          </p>
          {semMotivo && (
            <p className="text-sm text-destructive" role="alert">
              Escreva o motivo: ele fica na auditoria.
            </p>
          )}
        </div>
        {erro && (
          <p className="text-sm text-destructive" role="alert">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
