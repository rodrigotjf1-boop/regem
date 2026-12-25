'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiNotasCompra } from '@/lib/api-notas-compra';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { Selo, brl, texto2 } from '@/components/ui/lista';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { numeroComPontos, resumoDoLote, type LoteDeNotas, type NotaDoLote, type ResultadoDoLote } from '@/lib/notas-compra';
import { BlocoDoPin, usePinDasNotas } from './pin';

// "CONFIRMAR AS QUE BATERAM" (NS-4): só as notas que casaram com o pedido E têm o recebimento conferido batendo item a item — a
// lista é a do SERVIDOR (`lote.prontas`, até 50), cada uma com a versão que a tela mostrou (V141). Um PIN para todas; cada nota
// volta com o próprio resultado, e a que mudou no meio volta com o motivo, sem resposta.

/** As que ficam de fora podem ser muitas (toda nota que casou e ainda espera a mercadoria): o diálogo mostra as primeiras. */
const FORA_NA_TELA = 8;

const linhaDaNota =(n: NotaDoLote) => `${n.fornecedor ?? 'Fornecedor sem nome'} · ${n.numero ? `Nota ${numeroComPontos(n.numero)}` : 'Nota'} · ${n.loja}`;

const SELO_DO_RESULTADO: Record<ResultadoDoLote['situacao'], { tom: 'ok' | 'aviso' | 'critico' | 'neutro'; texto: string }> = {
  registrada: { tom: 'ok', texto: 'Confirmada' },
  ja_confirmada: { tom: 'ok', texto: 'Já estava confirmada' },
  incerta: { tom: 'aviso', texto: 'A SEFAZ não respondeu' },
  nao_tentada: { tom: 'aviso', texto: 'Não deu tempo' },
  mudou: { tom: 'aviso', texto: 'A nota mudou' },
  fora: { tom: 'neutro', texto: 'Ficou de fora' },
  nao_encontrada: { tom: 'neutro', texto: 'Não achei a nota' },
  rejeitada: { tom: 'critico', texto: 'A SEFAZ não aceitou' },
  nao_enviada: { tom: 'critico', texto: 'Não saiu' },
};

export function DialogoLote({ lote: doServidor, aoFechar, aoMudar }: { lote: LoteDeNotas; aoFechar: () => void; aoMudar: () => void }) {
  // A lista que a pessoa viu fica parada enquanto o diálogo está aberto: a lista relida depois do envio não a troca.
  const [lote] = useState(doServidor);
  const p = usePinDasNotas();
  const [enviando, setEnviando] = useState(false);
  const [resultados, setResultados] = useState<ResultadoDoLote[] | null>(null);
  const prontas = lote.prontas;
  const q = prontas.length;
  const pronto = q > 0 && p.completo && !p.travado && !enviando;
  const porId = new Map(prontas.map((n) => [n.id, n]));

  const enviar = async () => {
    if (!pronto) return;
    setEnviando(true);
    p.setAviso('');
    try {
      const r = await apiNotasCompra.confirmarLote(prontas, p.pin);
      setResultados(r.resultados);
      const resumo = resumoDoLote(r.resultados);
      if (resumo.problemas.length) toast.info(resumo.frase, 8000);
      else toast.success(resumo.frase);
      aoMudar();
    } catch (e) {
      if (p.tratarErro(e)) return;
      const det = e instanceof ApiError ? (e.details as { resultados?: ResultadoDoLote[] } | undefined) : undefined;
      if (det?.resultados?.length) {
        // Nenhuma saiu (todas mudaram ou ficaram de fora, ou o certificado não serve): cada uma com o motivo, sem PIN gasto.
        setResultados(det.resultados);
        toast.error(handleApiError(e));
        aoMudar();
        return;
      }
      if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) {
        // Sem resposta não se sabe quais saíram (V142): a lista é lida de novo; as que saíram aparecem em "Respondidas".
        toast.info('A conexão caiu no meio. Li a lista de novo: as que saíram aparecem em "Respondidas".', 9000);
        aoMudar();
        aoFechar();
        return;
      }
      p.setAviso(handleApiError(e, 'Não consegui falar com o Regem. Confira a internet e tente de novo.'));
    } finally {
      p.setPin('');
      setEnviando(false);
    }
  };

  if (p.criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => p.setCriando(false)}
        aoSalvar={() => {
          p.setCriando(false);
          p.ler();
        }}
      />
    );

  if (resultados) {
    const resumo = resumoDoLote(resultados);
    return (
      <Dialogo titulo="O que a SEFAZ registrou" aoFechar={aoFechar} rodape={<Button type="button" data-foco-inicial onClick={aoFechar}>Fechar</Button>}>
        <div className="space-y-3 text-sm">
          <p className="font-semibold" role="status">
            {resumo.frase}
          </p>
          <ul className="space-y-2">
            {resultados.map((r) => {
              const n = porId.get(r.id);
              const selo = SELO_DO_RESULTADO[r.situacao] ?? { tom: 'neutro' as const, texto: r.situacao };
              return (
                <li key={r.id} className="rounded-md border border-border px-3 py-2">
                  <span className="block break-words font-semibold">{n ? linhaDaNota(n) : 'Nota'}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-2">
                    <Selo tom={selo.tom} quebrar>
                      {selo.texto}
                    </Selo>
                    {r.situacao !== 'registrada' && r.situacao !== 'ja_confirmada' && <span className={`min-w-0 break-words ${texto2}`}>{r.frase}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </Dialogo>
    );
  }

  return (
    <Dialogo
      titulo={q === 1 ? 'Confirmar a nota que bateu na SEFAZ' : `Confirmar as ${q} notas que bateram na SEFAZ`}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={enviando} onClick={aoFechar}>
            Voltar
          </Button>
          {p.semPin ? (
            <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" disabled={!pronto} onClick={() => void enviar()}>
              {enviando ? 'Mandando à SEFAZ…' : q === 1 ? 'Confirmar a nota' : `Confirmar as ${q}`}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p>Só entram as que batem com o pedido e com o recebimento conferido:</p>
        <ul className="list-disc space-y-1 pl-5">
          {prontas.map((n) => (
            <li key={n.id} className="break-words">
              {linhaDaNota(n)}
              {n.valor != null ? ` · ${brl(n.valor)}` : ''}
            </li>
          ))}
        </ul>
        {lote.alemDoLote > 0 && (
          <p className={texto2}>
            Outras {lote.alemDoLote} também bateram: vão na próxima vez (até 50 de uma vez).
          </p>
        )}
        {lote.fora.length > 0 && (
          <div>
            <p className={`font-semibold ${texto2}`}>Ficam de fora:</p>
            <ul className={`list-disc space-y-0.5 pl-5 ${texto2}`}>
              {lote.fora.slice(0, FORA_NA_TELA).map((n) => (
                <li key={n.id} className="break-words">
                  {n.fornecedor ?? 'Fornecedor sem nome'}
                  {n.numero ? ` (nota ${numeroComPontos(n.numero)})` : ''}: {n.motivo.charAt(0).toLowerCase() + n.motivo.slice(1)}
                </li>
              ))}
            </ul>
            {lote.fora.length > FORA_NA_TELA && <p className={texto2}>E mais {lote.fora.length - FORA_NA_TELA}: cada uma mostra o motivo na gaveta.</p>}
          </div>
        )}
        <p className={texto2}>Você declara à SEFAZ que estas compras aconteceram como estão nas notas. Depois disso, os fornecedores não conseguem mais cancelá-las.</p>
        <BlocoDoPin p={p} id="notas-lote-pin" oQue="Confirmar na SEFAZ" aoConfirmar={() => void enviar()} />
      </div>
    </Dialogo>
  );
}
