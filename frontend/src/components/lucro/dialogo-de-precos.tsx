'use client';

import { escreveu, type MudancaVista, type Textos } from '@/lib/lucro-do-prato';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, type PinAberto } from '@/components/financeiro/contas/pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import type { EnvioDePrecos } from './envio';
import { ComoFoi } from './resultado';

// O DIÁLOGO DE TODO PREÇO NOVO: a prévia, a frase quando são vários, o PIN e, depois, o que cada lugar fez com o preço. O cursor começa no
// campo que cada um pede primeiro, ou em "Voltar", nunca no PIN: a leitura dele chega depois e não puxa o cursor de quem está escrevendo.

export function DialogoDePrecos({ titulo, botao, oQue, p, envio, feito, textos, hoje, voltarPara, pronto, aoMandar, aoFechar, children }: {
  titulo: string;
  botao: string;
  /** "Mudar o preço": quem pede o PIN, para quem ainda não criou o seu. */
  oQue: string;
  p: PinAberto;
  envio: EnvioDePrecos;
  /** Deu certo: o diálogo passa a mostrar o resultado. */
  feito: MudancaVista | null;
  textos: Textos;
  hoje: string;
  /** O id de quem recebe o cursor no fim, se o botão que abriu o diálogo já saiu da tela. */
  voltarPara: string;
  /** A prévia é a do que está na tela, e a frase está escrita. */
  pronto: boolean;
  aoMandar: () => void;
  aoFechar: () => void;
  children: React.ReactNode;
}) {
  const podeIr = pronto && p.completo && !p.travado && !envio.indo;
  const mandar = () => {
    if (podeIr) aoMandar();
  };
  if (p.criando)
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
        feito ? (
          <Button type="button" className={BOTAO_DO_PE} onClick={aoFechar}>
            Fechar
          </Button>
        ) : (
          <>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial disabled={envio.indo} onClick={aoFechar}>
              Voltar
            </Button>
            {p.semPin ? (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
                Criar o PIN de aprovação
              </Button>
            ) : (
              <Button type="button" className={BOTAO_DO_PE} disabled={!podeIr} onClick={mandar}>
                {envio.indo ? 'Um instante…' : botao}
              </Button>
            )}
          </>
        )
      }
    >
      {feito ? (
        <ComoFoi mudanca={feito} textos={textos} hoje={hoje} />
      ) : (
        <div className="space-y-4 text-sm">
          {envio.recusa && (
            <Faixa tom="critico" titulo={envio.recusa.titulo} aoVivo>
              {envio.recusa.linhas.map((x) => (
                <span key={x} className="block break-words">
                  {x}
                </span>
              ))}
            </Faixa>
          )}
          {children}
          <BlocoDoPin p={p} id="lucro-pin" oQue={oQue} aoConfirmar={mandar} />
        </div>
      )}
    </Dialogo>
  );
}

/** A frase que se escreve quando são vários: "mudar 6". O número acompanha os marcados. */
export function EscrevaAFrase({ id, para, frase, dita, aoMudar }: { id: string; /** "mudar" */ para: string; frase: string; dita: string; aoMudar: (v: string) => void }) {
  const errada = dita.trim() !== '' && !frase.startsWith(dita.trim().toLowerCase()) && !escreveu(dita, frase);
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>
        Para {para}, escreva: <b>{frase}</b>
      </Label>
      <Input id={id} value={dita} onChange={(e) => aoMudar(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={errada ? `${id}-erro` : undefined} aria-invalid={errada || undefined} />
      {errada && (
        <p id={`${id}-erro`} className="break-words text-xs">
          Escreva a palavra e o número, como está acima: {frase}.
        </p>
      )}
    </div>
  );
}
