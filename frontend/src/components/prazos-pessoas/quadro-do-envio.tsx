'use client';

import { useState } from 'react';
import { diaBr, type CampoDeDia, type DialogoDaAcao } from '@/lib/prazos-pessoas';
import { cn } from '@/lib/utils';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import type { PinAberto } from '@/components/financeiro/contas/pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { ListaDePares } from './pecas';
import type { Envio } from './use-envio';

// O DIÁLOGO DE TODA GRAVAÇÃO: o que vai acontecer no alto, o que a pessoa diz no meio, "Voltar" e a ação no pé. Quem ainda não tem o PIN de
// aprovação cria aqui mesmo, sem perder o que digitou.

export function QuadroDoEnvio({
  titulo,
  confirmar,
  pronto,
  perigo = false,
  largura,
  voltarPara,
  envio,
  p,
  aoFechar,
  aoEnviar,
  children,
}: {
  titulo: string;
  confirmar: string;
  /** Já dá para mandar? (o dia, o arquivo, o PIN) */
  pronto: boolean;
  perigo?: boolean;
  largura?: 'sm' | 'md' | 'lg';
  /** Para onde o cursor volta se o botão que abriu sumir com a gravação. */
  voltarPara?: string;
  envio: Envio;
  p?: PinAberto;
  aoFechar: () => void;
  aoEnviar: () => void;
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
      largura={largura}
      voltarPara={voltarPara}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          {p?.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" variant={perigo ? 'destructive' : 'default'} className={BOTAO_DO_PE} disabled={!pronto || envio.enviando || !!p?.travado} onClick={aoEnviar}>
              {envio.enviando ? 'Um instante…' : confirmar}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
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

/** O que o servidor escreveu do botão. `foco`: o cursor começa no texto, e não num campo que ainda vai chegar (o PIN). */
export function OQueAcontece({ d, foco }: { d: Pick<DialogoDaAcao, 'pares' | 'textos'>; foco: boolean }) {
  return (
    <div className="space-y-3 focus:outline-none" {...(foco ? { tabIndex: -1, 'data-foco-inicial': true } : {})}>
      {d.pares.length > 0 && <ListaDePares pares={d.pares} />}
      {d.textos.map((t) => (
        <p key={t} className="break-words">
          {t}
        </p>
      ))}
    </div>
  );
}

/** Os dias em texto têm a mesma ordem das datas: comparar o texto é comparar o dia. */
export const diaCabe = (campo: Pick<CampoDeDia, 'min' | 'max'>, dia: string): boolean => !!dia && dia >= campo.min && dia <= campo.max;

/** O dia pelo seletor do navegador, com os limites que o servidor vai conferir de novo. */
export function CampoDoDia({ id, campo, valor, aoMudar, foco = false }: { id: string; campo: Omit<CampoDeDia, 'valor'>; valor: string; aoMudar: (v: string) => void; foco?: boolean }) {
  const fora = !!valor && !diaCabe(campo, valor);
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{campo.rotulo}</Label>
      <Input
        id={id}
        type="date"
        min={campo.min}
        max={campo.max}
        value={valor}
        onChange={(e) => aoMudar(e.target.value)}
        aria-describedby={`${id}-dica`}
        aria-invalid={fora || undefined}
        className="min-w-0 max-w-56"
        {...(foco ? { 'data-foco-inicial': true } : {})}
      />
      <p id={`${id}-dica`} className={cn('text-xs', fora ? 'font-semibold text-destructive' : texto2)}>
        {campo.min === campo.max ? `Só ${diaBr(campo.min)}.` : `De ${diaBr(campo.min)} a ${diaBr(campo.max)}.`}
      </p>
    </div>
  );
}

const MB = 1024 * 1024;
const FOTO_OU_PDF = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
/** O comprovante: foto ou PDF, até 10 MB. O servidor confere de novo, pelos bytes. */
export const recusaDoComprovante = (f: File): string =>
  !FOTO_OU_PDF.includes(f.type) ? 'Este arquivo não é uma foto nem um PDF. Mande JPG, PNG, WebP ou PDF.' : f.size > 10 * MB ? 'O arquivo passa de 10 MB. Tire a foto de novo ou mande um PDF menor.' : '';
/** A planilha da contabilidade: Excel ou CSV, até 2 MB. */
export const recusaDaPlanilha = (f: File): string =>
  !/\.(xlsx|csv)$/i.test(f.name) ? 'Mande a planilha em Excel (.xlsx) ou CSV.' : f.size > 2 * MB ? 'A planilha passa de 2 MB. Mande só as colunas de nome, CPF, admissão, contrato, salário e férias.' : '';

/** Um arquivo, conferido antes de mandar. O nome do que foi escolhido fica escrito embaixo. */
export function CampoDoArquivo({
  id,
  rotulo,
  dica,
  aceita,
  arquivo,
  recusa,
  aoEscolher,
  desligado = false,
}: {
  id: string;
  rotulo: string;
  dica: string;
  aceita: string;
  arquivo: File | null;
  recusa: (f: File) => string;
  aoEscolher: (f: File | null) => void;
  desligado?: boolean;
}) {
  const [erro, setErro] = useState('');
  const escolher = (f: File | undefined) => {
    const motivo = f ? recusa(f) : '';
    setErro(motivo);
    aoEscolher(f && !motivo ? f : null);
  };
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input
        id={id}
        type="file"
        accept={aceita}
        disabled={desligado}
        aria-invalid={!!erro || undefined}
        aria-describedby={`${id}-dica`}
        onChange={(e) => escolher(e.target.files?.[0])}
        className="h-auto min-h-11 min-w-0 max-w-full py-2 text-sm"
      />
      <p id={`${id}-dica`} className={cn('break-words text-xs', erro ? 'font-semibold text-destructive' : texto2)} role={erro ? 'alert' : undefined}>
        {erro || (arquivo ? `Escolhido: ${arquivo.name}` : dica)}
      </p>
    </div>
  );
}
export const ACEITA_COMPROVANTE = FOTO_OU_PDF.join(',');
export const ACEITA_PLANILHA = '.xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
