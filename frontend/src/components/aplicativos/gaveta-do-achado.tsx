'use client';

import Link from 'next/link';
import { passosParaCopiar, type AcaoDaLinha, type LinhaDaTela, type Parte } from '@/lib/lojas-nos-aplicativos';
import { toast } from '@/lib/toast';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { LINK_DE_BOTAO } from '@/components/lucro/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { HojeEDepois } from './dialogos';
import { ID_DA_LISTA } from './lista-do-que-arrumar';

// A GAVETA DE CADA ASSUNTO: o que está errado, por quê, o que o cliente vai ver e o que dá para fazer. O que só existe no Portal vem com o passo
// a passo para copiar: quem entra lá é a pessoa.

const TOM = { crit: 'critico', warn: 'aviso', info: 'info' } as const;
/** Onde se acerta a quantidade do que "ainda tem". */
const O_ESTOQUE = '/operacao?aba=produtos';

function UmaParte({ p }: { p: Parte }) {
  return (
    <Secao titulo={p.titulo}>
      {p.pares && (
        <Pares>
          {p.pares.map(([rotulo, valor]) => (
            <Par key={rotulo} rotulo={rotulo}>
              {valor}
            </Par>
          ))}
        </Pares>
      )}
      {p.texto && <p className="break-words text-sm">{p.texto}</p>}
      {p.pontos && (
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {p.pontos.map((x) => (
            <li key={x} className="break-words">
              {x}
            </li>
          ))}
        </ul>
      )}
      {p.passos && (
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          {p.passos.map((x) => (
            <li key={x} className="break-words">
              {x}
            </li>
          ))}
        </ol>
      )}
      {p.previa && <HojeEDepois {...p.previa} />}
    </Secao>
  );
}

async function copiar(l: LinhaDaTela): Promise<void> {
  try {
    await navigator.clipboard.writeText(passosParaCopiar(l));
    toast.success('Copiado.');
  } catch {
    toast.error('Não deu para copiar daqui. Selecione o texto e copie pelo menu do aparelho.');
  }
}

export function GavetaDoAchado({ linha, ocupada, aoFechar, aoAgir }: { linha: LinhaDaTela; ocupada: boolean; aoFechar: () => void; aoAgir: (acao: AcaoDaLinha) => void }) {
  const { gaveta: g, andamento } = linha;
  // O que resolve fica por último, onde o polegar alcança.
  const botoes = [...g.botoes].sort((a, b) => Number(!!a.principal) - Number(!!b.principal));
  return (
    <Gaveta
      titulo={linha.nome}
      aoFechar={aoFechar}
      voltarPara={ID_DA_LISTA}
      rodape={
        botoes.length > 0 &&
        botoes.map((b) =>
          b.acao === 'ver_estoque' ? (
            <Link key={b.acao} href={O_ESTOQUE} className={LINK_DE_BOTAO}>
              {b.rotulo}
            </Link>
          ) : (
            <Button key={b.acao} type="button" variant={b.principal ? 'default' : 'outline'} className={BOTAO_DO_PE} disabled={ocupada} onClick={() => (b.acao === 'copiar_passos' ? void copiar(linha) : aoAgir(b.acao))}>
              {ocupada && b.principal ? 'Um instante…' : b.rotulo}
            </Button>
          ),
        )
      }
    >
      <div className="space-y-4">
        <p className={`break-words text-sm ${texto2}`}>
          {linha.loja} · {linha.ondeTexto}
        </p>
        <Faixa tom={TOM[g.tom]} titulo={linha.errado}>
          {g.frase}
        </Faixa>
        {andamento && (
          <Faixa tom={andamento.como === 'nao_deu' ? 'critico' : 'neutro'} titulo={andamento.como === 'nao_deu' ? 'Não deu certo' : 'Esperando o aplicativo'} aoVivo>
            {andamento.frase}
          </Faixa>
        )}
        {g.partes.map((p) => (
          <UmaParte key={p.titulo} p={p} />
        ))}
      </div>
    </Gaveta>
  );
}
