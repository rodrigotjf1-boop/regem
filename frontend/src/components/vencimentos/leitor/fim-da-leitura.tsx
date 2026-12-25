'use client';

import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { podePerm } from '@/lib/api';
import type { ContaAConferir, PapelGravado, PapelSuspeito } from '@/lib/api-leitor';
import { dataCheia, reais } from '../partes';
import { Faixa } from '../pecas';
import { ListaDeDatas } from './conferir-o-papel';

// LEITOR DE DOCUMENTOS — onde a leitura termina: o papel estranho, o papel de saúde (que não fica), a conta que o papel traz e o que
// aconteceu ao guardar. Os botões de cada uma são da gaveta.

/** O papel que diz ser de um órgão público e pede Pix para uma pessoa. */
export function Suspeito({ r }: { r: PapelSuspeito }) {
  return (
    <Faixa tom="critico" titulo={r.titulo}>
      {r.linhas.map((l) => (
        <span key={l} className="mt-1 block break-words">
          {l}
        </span>
      ))}
    </Faixa>
  );
}

/** Exame, atestado e laudo param antes de qualquer campo, e o arquivo não fica. */
export function PapelDeSaude({ guardado, aoAnotarExame }: { guardado: boolean; aoAnotarExame: (() => void) | null }) {
  return (
    <div className="space-y-4">
      <Faixa tom="aviso" titulo="Este papel parece ser um exame ou atestado">
        {guardado
          ? 'Papel de saúde não fica no Regem, e este arquivo já estava guardado. Apague este papel e anote só os dias.'
          : 'Papel de saúde não fica no Regem: a leitura parou aí e a foto não foi guardada. Anote só os dias.'}
      </Faixa>
      <div className="flex flex-wrap gap-2">
        {podePerm('ponto_gerencial') && podePerm('ponto', 'editar') && (
          <Link href="/pessoas?afastamento=1" className={buttonVariants({ variant: 'outline' })}>
            Anotar um afastamento
          </Link>
        )}
        {aoAnotarExame && (
          <button type="button" onClick={aoAnotarExame} className={buttonVariants({ variant: 'outline', className: 'h-auto min-h-11 whitespace-normal' })}>
            Anotar o vencimento de um exame
          </button>
        )}
      </div>
    </div>
  );
}

/** Quem paga é a pessoa, no Financeiro: daqui, nada é lançado. */
export function OPagamento({ conta }: { conta: ContaAConferir | null }) {
  return (
    <div className="space-y-2 text-sm">
      {conta && (
        <p className="break-words">
          <b>{conta.descricao}</b>
          {conta.valor === null ? '' : `, ${reais(conta.valor)}`}
          {conta.vencimento ? `, vence em ${dataCheia(conta.vencimento)}` : ''}.{conta.naoPodeAtrasar ? ' Não pode atrasar.' : ''}
        </p>
      )}
      <p>O pagamento fica em Financeiro › Contas a pagar.</p>
      {podePerm('financeiro') && (
        <Link href="/financeiro" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Abrir Contas a pagar
        </Link>
      )}
    </div>
  );
}

export type ComoGuardou = 'novo' | 'renova' | 'aditivo' | 'suspeito';

/** O que foi feito, dito depois da resposta do servidor. */
export function Feito({ g, como, contrato, abertas, hoje }: { g: PapelGravado; como: ComoGuardou; contrato: string | null; abertas: string[]; hoje: string }) {
  const titulo = g.jaGuardado
    ? 'Este arquivo já estava guardado'
    : como === 'suspeito'
      ? 'Guardado como suspeito, sem data e sem conta'
      : como === 'renova'
        ? 'Renovado: vale o papel novo'
        : como === 'aditivo'
          ? `Aditivo guardado dentro de "${contrato}"`
          : `Guardado em Vencimentos${g.nome ? `: ${g.nome}` : ''}`;
  const texto = g.jaGuardado
    ? 'Nada novo foi criado.'
    : como === 'suspeito'
      ? 'Confirme no órgão antes de pagar.'
      : como === 'renova'
        ? 'O de antes ficou no histórico.'
        : g.avisoEm
          ? `Se ninguém resolver, o aviso sai em ${dataCheia(g.avisoEm)}.`
          : g.venceEm || como === 'aditivo'
            ? null
            : 'Sem a data que decide, ele não avisa.';
  return (
    <div className="space-y-5">
      <Faixa tom={g.jaGuardado ? 'info' : 'ok'} titulo={titulo}>
        {texto}
      </Faixa>
      {abertas.length > 0 && <p className="break-words text-sm">Ficou como pergunta em aberto: {abertas.join(', ')}.</p>}
      {g.datas.length > 0 && (
        <section aria-label="As datas" className="space-y-2">
          <h3 className="font-display text-base font-bold">As datas</h3>
          <ListaDeDatas datas={g.datas} seguro={g.diaSeguro} folgaDias={g.folgaDias ?? g.datas.find((d) => d.decide)?.folgaDias ?? 0} hoje={hoje} />
        </section>
      )}
      {g.contaAConferir && (
        <section aria-label="O valor do papel" className="space-y-2">
          <h3 className="font-display text-base font-bold">O valor do papel</h3>
          <OPagamento conta={g.contaAConferir} />
          <p className={`text-sm ${texto2}`}>Aqui nada foi pago nem lançado.</p>
        </section>
      )}
    </div>
  );
}
