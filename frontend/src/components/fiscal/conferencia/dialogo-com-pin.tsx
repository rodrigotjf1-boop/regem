'use client';

import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { seguemNaLista, type Corrigidos } from '@/lib/conferencia-fiscal';
import { toast } from '@/lib/toast';
import { Faixa } from './faixa';
import { BlocoDoPin, usePinDaConferencia } from './pin';
import { useEnvio } from './use-envio';

/**
 * O diálogo que corrige com o PIN de aprovação (FR-4), para um produto e para os que o contador confirmou. O que a pessoa escolheu ou
 * digitou mora em quem usa: criar o PIN no meio do caminho troca este diálogo pela gaveta do PIN e volta com tudo como estava.
 */
export function DialogoComPin({ titulo, botao, id, pronto, focarNoPin, children, enviar, aoMudar, aoFechar, voltarPara }: {
  titulo: string;
  botao: string;
  id: string;
  /** O que o diálogo pede antes do PIN já está completo. */
  pronto: boolean;
  focarNoPin: boolean;
  children: React.ReactNode;
  enviar: (pin: string) => Promise<Corrigidos>;
  aoMudar: () => void;
  aoFechar: () => void;
  voltarPara: string;
}) {
  const p = usePinDaConferencia(focarNoPin);
  const envio = useEnvio(aoMudar, aoFechar);
  const podeEnviar = pronto && p.completo && !p.travado && !envio.enviando;

  const confirmar = () => {
    if (!podeEnviar) return;
    p.setAviso('');
    void envio.enviar(() => enviar(p.pin), {
      avisar: (r) => {
        toast.success(r.mensagem, 6000);
        const seguem = seguemNaLista(r);
        if (seguem) toast.info(seguem, 9000);
      },
      aoDarCerto: aoFechar,
      tratar: p.tratarErro,
      // Deu certo ou não: o PIN sai do campo a cada envio.
      aoFim: () => p.setPin(''),
    });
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

  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={envio.enviando}>
            Voltar
          </Button>
          {p.semPin ? (
            <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={confirmar} disabled={!podeEnviar}>
              {envio.enviando ? 'Corrigindo…' : botao}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {children}
        <BlocoDoPin p={p} id={`${id}-pin`} aoConfirmar={confirmar} />
        {envio.erro && <Faixa tom="critico" texto={envio.erro} alerta />}
      </div>
    </Dialogo>
  );
}
