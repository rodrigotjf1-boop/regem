'use client';

import { useId, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { apiAcidentes } from '@/lib/api-saude-acidentes';
import { LIMITES_DO_CASO, type AcaoDaCausa } from '@/lib/saude-acidentes';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { QuemCuida, umaLinha } from '../acao-nova';
import { CampoDeTexto, useOQueNaoCabe } from '../campo-de-texto';
import { Dica } from '../pecas';
import type { PropsNoCaso } from './comum';

// POR QUE ACONTECEU: o que falhou, por escrito, sem procurar culpado. O que muda vira ação da loja, com dono e data, no mesmo toque.

/** `n`: o número da linha na tela, que não muda quando outra sai. */
type Linha = AcaoDaCausa & { n: number };
const vazia = (n: number): Linha => ({ n, oQue: '', quem: '', ate: '' });
const emBranco = (l: Linha): boolean => !umaLinha(l.oQue) && !l.quem && !l.ate;

export function PorQueAconteceu({ c, voltarPara, aoFechar, aoGravar, aoErro }: PropsNoCaso) {
  const id = useId();
  const envio = useEnvio();
  const naoCabe = useOQueNaoCabe();
  const ja = c.respostas.oQueFalhou;
  const [falhou, setFalhou] = useState(ja ?? '');
  const proxima = useRef(1);
  // Quem muda o que já escreveu não repete as ações que nasceram com ele.
  const [linhas, setLinhas] = useState<Linha[]>(ja ? [] : [vazia(0)]);
  const { causa } = c.dialogos;
  if (!causa) return null;

  const campo = { rotulo: 'Até quando', min: causa.de, max: causa.ate };
  const texto = falhou.trim();
  const acoes = linhas.filter((l) => !emBranco(l));
  const completa = (l: Linha): boolean => umaLinha(l.oQue).length >= 2 && !!l.quem && diaCabe(campo, l.ate);
  const pronto = texto.length >= 2 && acoes.every(completa) && (texto !== ja || acoes.length > 0);
  const mudar = (n: number, campos: Partial<AcaoDaCausa>) => setLinhas((a) => a.map((l) => (l.n === n ? { ...l, ...campos } : l)));
  const acrescentar = () => {
    const n = proxima.current++;
    setLinhas((a) => [...a, vazia(n)]);
    setTimeout(() => document.getElementById(`${id}-${n}-oque`)?.focus(), 0);
  };
  const enviar = () => {
    if (!pronto) return;
    const oQue = { oQueFalhou: texto, acoes: acoes.map((l) => ({ oQue: umaLinha(l.oQue), quem: l.quem, ate: l.ate })), versao: c.versao };
    // O servidor diz a posição da ação no que foi mandado; a palavra fica com a linha, mesmo que outra saia da tela.
    const naLinha = (campo: string): string => {
      const i = /^acoes\.(\d+)\./.exec(campo)?.[1];
      return i ? `acao-${acoes[Number(i)]?.n}` : campo;
    };
    void envio.mandar(oQue, (pedido) => apiAcidentes.causa(c.id, { ...oQue, pedido }), aoGravar, (e) => naoCabe.daRecusa(e, naLinha) || aoErro(e));
  };
  return (
    <QuadroDoEnvio titulo="Por que aconteceu?" confirmar="Guardar" pronto={pronto} largura="lg" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <CampoDeTexto
        id={`${id}-falhou`}
        rotulo="O que falhou"
        dica="Por exemplo: o cesto novo é mais pesado, e o gancho fica baixo."
        valor={falhou}
        maximo={LIMITES_DO_CASO.oQueFalhou}
        linhas={3}
        naoCabem={naoCabe.em('oQueFalhou')}
        aoMudar={(v) => {
          naoCabe.limpar('oQueFalhou');
          setFalhou(v);
        }}
        foco
      />
      <section aria-labelledby={`${id}-muda`} className="space-y-3">
        <h3 id={`${id}-muda`} className="font-semibold">
          O que muda
        </h3>
        {linhas.map((l, i) => (
          <fieldset key={l.n} className="space-y-3 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-semibold">Ação {i + 1}</legend>
            <CampoDeTexto
              id={`${id}-${l.n}-oque`}
              rotulo="O que fazer"
              dica="Por exemplo: subir o gancho da fritadeira."
              valor={l.oQue}
              maximo={LIMITES_DO_CASO.acao}
              naoCabem={naoCabe.em(`acao-${l.n}`)}
              aoMudar={(v) => {
                naoCabe.limpar(`acao-${l.n}`);
                mudar(l.n, { oQue: v });
              }}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <QuemCuida id={`${id}-${l.n}-quem`} pessoas={causa.pessoas} valor={l.quem} aoMudar={(quem) => mudar(l.n, { quem })} />
              <CampoDoDia id={`${id}-${l.n}-ate`} campo={campo} valor={l.ate} aoMudar={(ate) => mudar(l.n, { ate })} />
            </div>
            <Button type="button" variant="outline" size="sm" className="min-h-10" aria-label={`Tirar a ação ${i + 1}`} onClick={() => setLinhas((a) => a.filter((x) => x.n !== l.n))}>
              <X className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Tirar
            </Button>
          </fieldset>
        ))}
        {linhas.length < LIMITES_DO_CASO.acoes && (
          <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal" onClick={acrescentar}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {linhas.length ? 'Acrescentar outra ação' : 'Acrescentar uma ação'}
          </Button>
        )}
      </section>
      <Dica>Sem procurar culpado, e sem o que o médico disse. O que muda vira ação da loja, com dono e data.</Dica>
    </QuadroDoEnvio>
  );
}
