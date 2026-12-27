'use client';

import Link from 'next/link';
import { emReais } from '@/lib/contas-a-pagar';
import { apiPacote } from '@/lib/api-pacote-contador';
import { TOM_DA_FAIXA, TOM_DA_MARCA, type LinhaDaGaveta, type OndeFica, type ParteId, type ParteNaTela } from '@/lib/pacote-contador';
import { Mudancas } from '@/components/pacote-do-escritorio/mudancas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { cn } from '@/lib/utils';
import { Falhou, useLeitura } from '../contas/leitura';
import { BOTAO_DO_PE, Faixa, Secao } from '../contas/pecas';

// UMA PARTE DO PACOTE, em gaveta: o que falta e onde se resolve, o que mudou depois do envio, as contas e os arquivos que vão. O gerente abre só as quatro da loja dele, sem
// valor nenhum: quem decide o que ele vê é o servidor.

/** Para onde o foco volta quando a linha que abriu a gaveta já não está na lista. */
export const VOLTAR_AS_PARTES = 'pacote-partes';

export function Caminho({ onde, children, className }: { onde: OndeFica; children?: React.ReactNode; className?: string }) {
  return (
    <Link href={onde.rota} className={className ?? 'break-words font-semibold underline underline-offset-2'}>
      {children ?? onde.texto}
    </Link>
  );
}

export function Linhas({ linhas }: { linhas: readonly LinhaDaGaveta[] }) {
  return (
    <ul className="space-y-2">
      {linhas.map((x, i) => (
        <li key={i} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border pb-2 last:border-b-0 last:pb-0">
          <span className="min-w-0 break-words">
            {x.rotulo}
            {x.detalhe && <span className={`block text-xs ${texto2}`}>{x.detalhe}</span>}
          </span>
          {(x.valor || x.centavos !== null || x.marca) && (
            <span className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-1">
              {x.marca && (
                <Selo tom={TOM_DA_MARCA[x.marca.tom]} quebrar>
                  {x.marca.texto}
                </Selo>
              )}
              {x.centavos !== null ? <span className="whitespace-nowrap font-mono font-semibold">{emReais(x.centavos)}</span> : x.valor && <span className="min-w-0 break-words text-right font-semibold">{x.valor}</span>}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** O que falta já está dito: no alto, quando é uma coisa só, ou na lista do ponto, que traz a hora de cada batida. */
const jaDisse = (v: ParteNaTela): boolean => v.secoes.some((s) => s.titulo === 'O que falta') || (v.faltas.length === 1 && v.faltas[0].onde?.rota === v.acao?.onde.rota);

export function GavetaDaParte({ mes, parte, vez, aoFechar, aoMandarCorrecao, aoVerSemNota }: {
  mes: string;
  parte: { id: ParteId; nome: string };
  /** Muda quando o mês é lido de novo por baixo da gaveta. */
  vez: number;
  aoFechar: () => void;
  /** Só do presidente, e só com alguém para receber. */
  aoMandarCorrecao?: () => void;
  aoVerSemNota?: () => void;
}) {
  const { l, carregar } = useLeitura(() => apiPacote.parte(mes, parte.id), vez, 'Não consegui abrir esta parte agora.');
  const v = l.tipo === 'ok' ? l.v : null;
  const acao = v?.acao ?? null;
  const daParte = v?.situacao === 'mudou' && aoMandarCorrecao ? (
    <Button type="button" className={BOTAO_DO_PE} onClick={aoMandarCorrecao}>
      Mandar a correção
    </Button>
  ) : acao && v?.id === 'emitidas' && aoVerSemNota ? (
    <Button type="button" className={BOTAO_DO_PE} onClick={aoVerSemNota}>
      {acao.texto}
    </Button>
  ) : (
    acao && (
      <Caminho onde={acao.onde} className={cn(buttonVariants(), BOTAO_DO_PE)}>
        {acao.texto}
      </Caminho>
    )
  );
  return (
    <Gaveta
      titulo={parte.nome}
      aoFechar={aoFechar}
      voltarPara={VOLTAR_AS_PARTES}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {daParte}
        </>
      }
    >
      {l.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Abrindo a parte…
          </p>
          <SkeletonList rows={4} />
        </div>
      )}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {v && (
        <div className="space-y-4 text-sm">
          <p className={`break-words ${texto2}`}>{v.sub}</p>
          {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} O que aparece é da leitura de antes.`} tentar={carregar} />}
          <Faixa tom={TOM_DA_FAIXA[v.topo.tom]} titulo={v.topo.titulo}>
            {v.topo.texto}
          </Faixa>
          {v.mudou.length > 0 && (
            <Secao titulo="O que mudou">
              <Mudancas linhas={v.mudou} />
            </Secao>
          )}
          {v.faltas.length > 0 && !jaDisse(v) && (
            <Secao titulo="O que falta">
              <ul className="space-y-2">
                {v.faltas.map((x, i) => (
                  <li key={i} className="min-w-0 break-words border-l-2 border-border pl-3">
                    {x.texto}.
                    {x.onde && (
                      <span className="block text-xs">
                        <Caminho onde={x.onde} />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Secao>
          )}
          {v.secoes.map((s) => (
            <Secao key={s.titulo} titulo={s.titulo}>
              {s.linhas.length > 0 && <Linhas linhas={s.linhas} />}
              {s.texto && <p className="break-words">{s.texto}</p>}
            </Secao>
          ))}
          {v.arquivos.length > 0 && (
            <Secao titulo="Arquivos">
              <ul className="space-y-2">
                {v.arquivos.map((a) => (
                  <li key={a.nome} className="min-w-0">
                    <span className="block break-words font-mono">{a.nome}</span>
                    <span className={`block break-words text-xs ${texto2}`}>{a.detalhe}</span>
                  </li>
                ))}
              </ul>
            </Secao>
          )}
          {acao && v.id !== 'emitidas' && <p className={`break-words text-xs ${texto2}`}>{acao.texto}, em {acao.onde.texto}.</p>}
        </div>
      )}
    </Gaveta>
  );
}
