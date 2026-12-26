'use client';

import { useId, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { MOTIVO_MAXIMO, PEDE_RELER } from '@/lib/conciliacao';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { AREA_DE_TEXTO, BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import type { PinAberto } from '@/components/financeiro/contas/pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';

// O QUE TODA DECISÃO DA CONCILIAÇÃO TEM EM COMUM: o envio, que trata cada resposta do servidor, e o quadro do diálogo. Nenhuma delas paga
// nem move dinheiro. O servidor confere tudo de novo na hora de gravar: quem decide, a versão que a pessoa viu, o mês aberto e o PIN.

export interface Envio<T extends { feito: string }> {
  enviando: boolean;
  erro: string;
  mandar: (chamar: () => Promise<T>) => Promise<void>;
}

/**
 * Manda a decisão: deu certo (a frase do servidor vira o aviso), era do PIN, mudou no meio, ou a resposta não chegou.
 * `mudou`: sem resposta não se sabe se gravou (V142), e quem abriu o diálogo diz se o que ele mostrava já é outro.
 */
export function useEnvio<T extends { feito: string }>({ p, mudou, aoFeito, aoReler }: {
  p?: PinAberto;
  mudou: () => Promise<boolean>;
  aoFeito: (r: T) => void;
  /** Fecha o diálogo e lê a tela de novo. */
  aoReler: () => void;
}): Envio<T> {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const mandar = async (chamar: () => Promise<T>) => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    p?.setAviso('');
    try {
      const r = await chamar();
      toast.success(r.feito, 6000);
      aoFeito(r);
    } catch (e) {
      if (p?.tratarErro(e)) return;
      const code = e instanceof ApiError ? e.code : undefined;
      if (code && PEDE_RELER.has(code)) {
        toast.error(handleApiError(e, 'A conciliação mudou. Confira de novo.'), 9000);
        aoReler();
        return;
      }
      const semResposta = !(e instanceof ApiError) || e.status === 0 || e.status >= 500;
      if (semResposta && (await mudou().catch(() => false))) {
        toast.info('A resposta não chegou, mas a decisão foi gravada. Veja como ficou.', 9000);
        aoReler();
        return;
      }
      setErro(handleApiError(e, 'Não consegui falar com o Regem. Confira a internet e tente de novo.'));
    } finally {
      p?.setPin('');
      setEnviando(false);
    }
  };
  return { enviando, erro, mandar };
}

/** O diálogo de uma decisão: de que se trata no alto; "Voltar" e a ação no pé. Quem ainda não tem o PIN de aprovação cria daqui. Sem
 *  `botao`, é um texto para copiar: o que se faz com ele está em `extra`. */
export function Quadro({ titulo, resumo, botao, pronto, envio, p, aoFechar, aoEnviar, extra, voltarPara, children }: {
  titulo: string;
  resumo?: string;
  botao?: string;
  pronto: boolean;
  envio: { enviando: boolean; erro: string };
  p?: PinAberto;
  aoFechar: () => void;
  aoEnviar: () => void;
  /** Um botão entre "Voltar" e a ação ("Copiar o texto"). */
  extra?: React.ReactNode;
  /** Para onde o foco vai quando o botão que abriu já não está na tela. */
  voltarPara?: string;
  children?: React.ReactNode;
}) {
  if (p?.criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => p.setCriando(false)}
        aoSalvar={() => {
          p.setCriando(false);
          p.abrir();
        }}
      />
    );
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          {extra}
          {p?.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            botao && (
              <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || envio.enviando} onClick={aoEnviar}>
                {envio.enviando ? 'Um instante…' : botao}
              </Button>
            )
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {resumo && <p className="break-words font-semibold">{resumo}</p>}
        {children}
        {envio.erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {envio.erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}

export function Motivo({ id, rotulo, exemplo, valor, aoMudar }: { id: string; rotulo: string; exemplo: string; valor: string; aoMudar: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <textarea id={id} rows={3} maxLength={MOTIVO_MAXIMO} value={valor} onChange={(e) => aoMudar(e.target.value)} aria-describedby={`${id}-dica`} className={AREA_DE_TEXTO} />
      <p id={`${id}-dica`} className={`break-words text-xs ${texto2}`}>
        {exemplo}
      </p>
    </div>
  );
}

/** O texto que a pessoa copia e manda: só para ler, e inteiro na tela. */
export function TextoPronto({ id, texto }: { id: string; texto: string }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>O texto</Label>
      <textarea id={id} readOnly rows={7} value={texto} className={AREA_DE_TEXTO} />
    </div>
  );
}

export function CopiarTexto({ texto, principal = false }: { texto: string; principal?: boolean }) {
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success('Texto copiado.');
    } catch {
      toast.error('Não deu para copiar daqui. Selecione o texto e copie pelo menu do aparelho.');
    }
  };
  return (
    <Button type="button" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={() => void copiar()}>
      Copiar o texto
    </Button>
  );
}

/** Um quadro do alto da tela, com o título que o leitor de tela usa para achá-lo. */
export function Bloco({ titulo, className, children }: { titulo: string; className?: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <Card className={`min-w-0 p-4 ${className ?? ''}`}>
      <section aria-labelledby={id} className="space-y-3">
        <h2 id={id} className="break-words font-display text-base font-bold">
          {titulo}
        </h2>
        {children}
      </section>
    </Card>
  );
}
