'use client';

import type { AchadoDaLei } from '@/lib/campanhas-com-teto';
import { comOTrecho } from '@/lib/campanhas-com-teto';
import { diaInteiro } from '@/lib/conciliacao';
import { texto2 } from '@/components/ui/lista';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import type { PinAberto } from '@/components/financeiro/contas/pin';
import type { EnvioDaCampanha, Recusa } from './envio';

// AS PEÇAS das campanhas com teto: a mensagem como o cliente lê, o que a lei diz do texto, a recusa e o quadro de cada diálogo.

/** A mensagem no balão. `trecho`: o pedaço que a lei não deixa, marcado. */
export function Balao({ texto, trecho = '', children }: { texto: string; trecho?: string; children?: React.ReactNode }) {
  const t = comOTrecho(texto, trecho);
  return (
    <div className="space-y-2 rounded-lg border border-border bg-secondary p-3 text-sm">
      <p className="whitespace-pre-line break-words">
        {t.antes}
        {t.trecho && <mark className="rounded bg-destructive/20 px-0.5 font-semibold text-foreground">{t.trecho}</mark>}
        {t.depois}
      </p>
      {children}
    </div>
  );
}

/** A norma, com o endereço dela e o dia em que foi lida. */
export function ANorma({ lei }: { lei: AchadoDaLei['lei'] }) {
  return (
    <p className={`break-words text-xs ${texto2}`}>
      <a href={lei.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
        {lei.nome}
        <span className="sr-only"> (abre em outra página)</span>
      </a>
      , lida em {diaInteiro(lei.lidaEm)}.
    </p>
  );
}

/** Por que a lei não deixa e o texto que dá para mandar. `aoUsar`: põe o texto no campo. */
export function OQueALeiDiz({ achado, aoUsar }: { achado: AchadoDaLei; aoUsar?: (texto: string) => void }) {
  const segura = achado.nivel === 'segura';
  return (
    <Faixa tom={segura ? 'critico' : 'aviso'} titulo={segura ? 'A lei não deixa assim' : 'Confira antes de mandar'} aoVivo>
      <span className="block">{achado.motivo}</span>
      <span className="mt-1 block">{achado.como}</span>
      {segura && (
        <span className="mt-1 block">
          Dá para mandar: <b>{achado.troca}</b>
        </span>
      )}
      <ANorma lei={achado.lei} />
      {segura && aoUsar && (
        <Button type="button" size="sm" variant="outline" className="mt-2 h-auto min-h-10 whitespace-normal" onClick={() => aoUsar(achado.troca)}>
          Usar este texto
        </Button>
      )}
    </Faixa>
  );
}

export function ARecusa({ recusa, aoUsar }: { recusa: Recusa | null; aoUsar?: (texto: string) => void }) {
  if (!recusa) return null;
  if (recusa.lei) return <OQueALeiDiz achado={recusa.lei} aoUsar={aoUsar} />;
  return (
    <Faixa tom="critico" titulo={recusa.titulo} aoVivo>
      {recusa.texto}
    </Faixa>
  );
}

/** O diálogo de cada decisão: "Voltar" e a ação no pé. Quem ainda não tem o PIN de aprovação cria daqui. */
export function Quadro({ titulo, botao, pronto, envio, p, aoFechar, aoMandar, voltarPara, focoNoCampo = false, leiJaDita = false, aoUsar, children }: {
  titulo: string;
  botao: string;
  pronto: boolean;
  envio: EnvioDaCampanha;
  p?: PinAberto;
  aoFechar: () => void;
  aoMandar: () => void;
  voltarPara?: string;
  /** O cursor começa no campo que o conteúdo marcou, e não em "Voltar". */
  focoNoCampo?: boolean;
  /** O campo da mensagem já mostra o que a lei diz: a recusa não repete. */
  leiJaDita?: boolean;
  aoUsar?: (texto: string) => void;
  children: React.ReactNode;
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
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial={focoNoCampo ? undefined : true} disabled={envio.indo} onClick={aoFechar}>
            Voltar
          </Button>
          {p?.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || envio.indo} onClick={aoMandar}>
              {envio.indo ? 'Um instante…' : botao}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <ARecusa recusa={leiJaDita && envio.recusa?.lei ? null : envio.recusa} aoUsar={aoUsar} />
        {children}
      </div>
    </Dialogo>
  );
}

export const Dica = ({ children }: { children: React.ReactNode }) => <p className={`break-words text-sm ${texto2}`}>{children}</p>;
