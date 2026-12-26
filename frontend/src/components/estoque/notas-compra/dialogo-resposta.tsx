'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiNotasCompra } from '@/lib/api-notas-compra';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { brl, texto2 } from '@/components/ui/lista';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { TEXTOS_DA_RESPOSTA, nomeDoFornecedor, rotuloDaNota, textoDaResposta, tomDoResultado, type NotaDetalhe, type RespostaDaTela } from '@/lib/notas-compra';
import { BlocoDoPin, usePinDasNotas } from './pin';

// A RESPOSTA À SEFAZ de uma nota (NS-3): Confirmar, Não conheço, Não aconteceu — e a Ciência desta nota, quando a sozinha não está
// autorizada. Sempre do presidente, com o PIN de aprovação, na hora (o servidor confere de novo: o papel, a nota ainda aberta, a
// resposta a caminho, o certificado — tudo ANTES do PIN). O texto da resposta segue a regra da porta (`textoDaResposta`).

/** A nota mudou ou não aceita mais esta resposta: o diálogo fecha e a gaveta lê de novo. */
const RELER = ['JA_RESPONDIDA', 'NOTA_CANCELADA', 'RESPOSTA_EM_ANDAMENTO', 'JA_COM_CIENCIA', 'JA_COMPLETA', 'CIENCIA_FORA_DO_PRAZO', 'NAO_DESTINATARIA', 'NOTA_NAO_ENCONTRADA'];

export function DialogoResposta({ nota, tipo, aoFechar, aoMudar }: { nota: NotaDetalhe; tipo: RespostaDaTela; aoFechar: () => void; aoMudar: () => void }) {
  const t = TEXTOS_DA_RESPOSTA[tipo];
  const p = usePinDasNotas(!t.texto);
  const [bruto, setBruto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const texto = textoDaResposta(tipo, bruto);
  const idTexto = `nota-resposta-${tipo}`;
  const pronto = p.completo && !texto.falta && !p.travado && !enviando;

  const enviar = async () => {
    if (!pronto) return;
    setEnviando(true);
    p.setAviso('');
    try {
      const r = await apiNotasCompra.responder(nota.id, {
        resposta: tipo,
        pin: p.pin,
        ...(t.texto?.campo === 'motivo' ? { motivo: texto.valor ?? '' } : {}),
        ...(t.texto?.campo === 'justificativa' ? { justificativa: texto.valor ?? '' } : {}),
      });
      const tom = tomDoResultado(r.situacao);
      if (tom === 'ok') toast.success(t.feito);
      else if (tom === 'aviso') toast.info(r.frase, 8000);
      else toast.error(r.frase, 10000);
      aoMudar();
      aoFechar();
      return;
    } catch (e) {
      if (p.tratarErro(e)) return;
      const code = e instanceof ApiError ? e.code : undefined;
      if (code && RELER.includes(code)) {
        toast.error(handleApiError(e, 'A nota mudou. Confira de novo.'));
        aoMudar();
        aoFechar();
        return;
      }
      // Sem resposta não se sabe se saiu (V142): a nota é lida de novo antes de dizer que não deu.
      if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) {
        const agora = await apiNotasCompra.detalhe(nota.id).catch(() => null);
        if (agora && (agora.emAndamento || agora.resposta?.tipo === tipo || (tipo === 'ciencia' && agora.cienciaEm))) {
          toast.info('A resposta saiu. O Regem confere o que a SEFAZ disse e mostra na nota.', 8000);
          aoMudar();
          aoFechar();
          return;
        }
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
  const diferenca = tipo === 'confirmacao' && nota.casamento?.situacao === 'diferenca';
  const desconhecido = tipo === 'confirmacao' && nota.casamento?.situacao === 'desconhecido';
  return (
    <Dialogo
      titulo={t.titulo}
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
              {enviando ? 'Mandando à SEFAZ…' : t.botao}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words">
          <b>
            {rotuloDaNota(nota)} · {nomeDoFornecedor(nota)}
          </b>
          {nota.valor != null ? ` · ${brl(nota.valor)}` : ''}
        </p>
        {diferenca && (
          <div className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2" role="note">
            <p className="font-semibold">Esta nota tem diferença</p>
            <p className="mt-0.5 break-words">{nota.casamento?.diferenca ?? 'A nota não bate com o pedido ou com o que chegou.'}</p>
          </div>
        )}
        {desconhecido && (
          <div className="rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2" role="note">
            <p className="font-semibold">Ninguém conhece este fornecedor</p>
            <p className="mt-0.5">Confirme só se a loja fez mesmo esta compra.</p>
          </div>
        )}
        <ul className="list-disc space-y-1 pl-5">
          {t.pontos.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        {t.texto && (
          <div className="space-y-1">
            <Label htmlFor={idTexto}>{t.texto.rotulo}</Label>
            <textarea
              id={idTexto}
              data-foco-inicial
              value={bruto}
              maxLength={255}
              rows={3}
              onChange={(e) => setBruto(t.texto?.campo === 'justificativa' ? e.target.value.replace(/[\r\n\t]+/g, ' ') : e.target.value)}
              aria-describedby={`${idTexto}-dica`}
              aria-invalid={bruto && texto.falta ? true : undefined}
              className="flex w-full rounded-md border border-input bg-card px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
            <p id={`${idTexto}-dica`} className={`text-xs ${texto2}`}>
              {bruto && texto.falta ? texto.falta : t.texto.dica} ({(texto.valor ?? '').length} de 255)
            </p>
          </div>
        )}
        <BlocoDoPin p={p} id={`nota-pin-${tipo}`} oQue="Responder à SEFAZ" aoConfirmar={() => void enviar()} />
      </div>
    </Dialogo>
  );
}
