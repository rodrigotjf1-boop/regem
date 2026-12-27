'use client';

import { useState } from 'react';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import type { GavetaDoPrazo, QualRecado, RecadoNaTela } from '@/lib/prazos-pessoas';
import { cn } from '@/lib/utils';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO, BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Button, buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Faixa, LinkDoRegem } from './pecas';
import { QuadroDoEnvio } from './quadro-do-envio';
import { doErro, useEnvio } from './use-envio';

// O RECADO À CONTABILIDADE: a mensagem vem pronta do servidor, com as datas e os números. A pessoa lê, muda se quiser e confirma com o PIN.
// O Regem anota e devolve o endereço da conversa: quem manda é ela, no WhatsApp dela. Sem o contador ou sem o WhatsApp dele no cadastro, a
// mensagem aparece e não sai.

const LIMITE = 1000;

/** Depois do sim: a conversa abre pelo toque da pessoa (aberta sozinha depois da resposta, o navegador barra). */
function Mandado({ whatsapp, aoFechar }: { whatsapp: string; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo="Recado anotado"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          <a href={whatsapp} target="_blank" rel="noopener noreferrer" data-foco-inicial className={cn(buttonVariants(), BOTAO_DO_PE)}>
            Abrir a conversa no WhatsApp
            <span className="sr-only"> (abre em outra aba)</span>
          </a>
        </>
      }
    >
      <div className="space-y-2 text-sm" role="status">
        <p>O recado fica no histórico. A mensagem está pronta na conversa: falta você tocar em enviar, no WhatsApp.</p>
        <p className={texto2}>O texto não fica guardado no Regem, só o assunto e o dia.</p>
      </div>
    </Dialogo>
  );
}

function Quadro({ q, primeiro, voltarPara, aoFechar, aoMandar }: { q: QualRecado; primeiro: RecadoNaTela; voltarPara?: string; aoFechar: () => void; aoMandar: (g: GavetaDoPrazo | null) => void }) {
  const p = usePin(apiPrazos.pin);
  const envio = useEnvio(p);
  const [r, setR] = useState(primeiro);
  const [texto, setTexto] = useState(primeiro.texto);
  const [mandado, setMandado] = useState<string | null>(null);

  if (r.falta)
    return (
      <Dialogo
        titulo={r.titulo}
        aoFechar={aoFechar}
        voltarPara={voltarPara}
        rodape={
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
        }
      >
        <div className="space-y-4 text-sm focus:outline-none" tabIndex={-1} data-foco-inicial>
          <Faixa tom={r.falta.tom} titulo={r.falta.titulo}>
            {r.falta.texto} <LinkDoRegem onde={r.cadastro} />
          </Faixa>
          <div>
            <b className="block">A mensagem</b>
            <p className="whitespace-pre-wrap break-words">{r.texto}</p>
          </div>
        </div>
      </Dialogo>
    );
  if (mandado) return <Mandado whatsapp={mandado} aoFechar={aoFechar} />;

  const limpo = texto.trim();
  const enviar = () => {
    if (!limpo || !p.completo) return;
    void envio.mandar(
      { ...q, texto: limpo, versao: r.versao },
      (pedido) => apiPrazos.mandarRecado({ ...q, texto: limpo, versao: r.versao, pin: p.pin, pedido }),
      (f) => {
        setMandado(f.whatsapp);
        aoMandar(f.gaveta);
      },
      (e) => {
        // A mensagem ou o contato mudou no meio: a nova aparece no lugar, e nada saiu.
        const agora = doErro<{ recado: RecadoNaTela }>(e).recado;
        if (e.code !== 'RECADO_MUDOU' || !agora) return false;
        setR(agora);
        setTexto(agora.texto);
        return false;
      },
    );
  };
  return (
    <QuadroDoEnvio titulo={r.titulo} confirmar={r.confirmar} pronto={!!limpo && p.completo} voltarPara={voltarPara} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words focus:outline-none" tabIndex={-1} data-foco-inicial>
        Para: <b>{r.para}</b>
      </p>
      <div className="space-y-1">
        <Label htmlFor="recado-texto">A mensagem</Label>
        <textarea
          id="recado-texto"
          rows={6}
          maxLength={LIMITE}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          disabled={envio.enviando}
          aria-describedby="recado-dica"
          className={cn(AREA_DE_TEXTO, 'min-h-32')}
        />
        <p id="recado-dica" className={`text-xs ${texto2}`}>
          Você pode mudar o texto. Não escreva motivo de saúde nem de afastamento.
        </p>
      </div>
      <p className="break-words">{r.porQuePin}</p>
      <BlocoDoPin p={p} id="recado-pin" oQue="Mandar este recado" aoConfirmar={enviar} />
    </QuadroDoEnvio>
  );
}

export function DialogoDoRecado({ q, voltarPara, aoFechar, aoMandar }: { q: QualRecado; voltarPara?: string; aoFechar: () => void; aoMandar?: (g: GavetaDoPrazo | null) => void }) {
  const leitura = useLeitura<RecadoNaTela>(() => apiPrazos.recado(q), 0, 'Não consegui preparar o recado agora. Nada foi mandado.');
  if (leitura.l.tipo === 'ok') return <Quadro q={q} primeiro={leitura.l.v} voltarPara={voltarPara} aoFechar={aoFechar} aoMandar={(g) => aoMandar?.(g)} />;
  return (
    <Dialogo
      titulo="Recado à contabilidade"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      {leitura.l.tipo === 'erro' ? (
        <Falhou msg={leitura.l.msg} tentar={leitura.carregar} />
      ) : (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Preparando o recado…
          </p>
          <SkeletonList rows={2} />
        </div>
      )}
    </Dialogo>
  );
}
