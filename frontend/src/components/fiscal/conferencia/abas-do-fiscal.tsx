'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { lerConferenciaDisponivel } from '@/lib/api-conferencia-fiscal';
import { ROTULO_DA_ABA, abasDe, enderecoDaAba, lerEndereco, type Aba } from '@/lib/conferencia-fiscal';
import { toast } from '@/lib/toast';
import { AjustesDoFiscal } from './ajustes-do-fiscal';
import { ConferenciaSecao } from './conferencia-secao';
import { ContaDentroFora } from './conta-dentro-fora';

/**
 * As partes de Notas fiscais: a tela de sempre ("Notas") e as da conferência. Com a conferência desligada neste ambiente, no servidor da
 * loja (onde a rota nem existe) e para quem não é presidente nem gerente, não há faixa nenhuma: a tela é a de sempre.
 *
 * `categoria` chega depois do primeiro desenho (o token só existe no navegador). `children` é a tela de sempre, com o estado na página.
 */
export function AbasDoFiscal({ categoria, children }: { categoria: string | null; children: React.ReactNode }) {
  const presidente = categoria === 'presidente';
  /** Nula: ainda não se sabe se a conferência existe aqui. Vazia: não existe. */
  const [abas, setAbas] = useState<Aba[] | null>(null);
  const [lugar, setLugar] = useState<{ aba: Aba; produto: string | null }>({ aba: 'notas', produto: null });

  useEffect(() => {
    if (!categoria) return;
    // O atalho do cadastro e do Mister: `/notas?aba=conferencia&produto=<id>`.
    setLugar(lerEndereco(window.location.search));
    if (!presidente && categoria !== 'gerente') {
      setAbas([]);
      return;
    }
    let vale = true;
    void lerConferenciaDisponivel().then((disponivel) => {
      if (vale) setAbas(disponivel ? abasDe(presidente) : []);
    });
    return () => {
      vale = false;
    };
  }, [categoria, presidente]);

  // Sair dos ajustes com alteração por salvar perderia a barra de vista, e o que foi mexido: avisa e fica.
  const pendentes = useRef(0);
  const anotarPendentes = useCallback((n: number) => {
    pendentes.current = n;
  }, []);

  const escolher = (aba: Aba) => {
    if (aba !== lugar.aba && pendentes.current > 0) {
      toast.error('Salve ou descarte as alterações antes de trocar de parte.');
      return;
    }
    setLugar({ aba, produto: null });
    window.history.replaceState(null, '', enderecoDaAba(aba));
  };

  const parte = () => {
    if (lugar.aba === 'notas' || abas?.length === 0) return <Fragment key="notas">{children}</Fragment>;
    if (!abas) return <SkeletonList key="esperando" rows={4} />;
    if (!abas.includes(lugar.aba)) return <SoDoPresidente key="so-do-presidente" aba={lugar.aba} />;
    if (lugar.aba === 'conta') return <ContaDentroFora key="conta" />;
    if (lugar.aba === 'ajustes') return <AjustesDoFiscal key="ajustes" aoMudarPendentes={anotarPendentes} />;
    return (
      <ConferenciaSecao
        key="conferencia"
        presidente={presidente}
        produtoInicial={lugar.produto}
        aoAbrirAjustes={abas.includes('ajustes') ? () => escolher('ajustes') : null}
      />
    );
  };

  return (
    <div className="space-y-4">
      {!!abas?.length && (
        <Partes partes={abas.map((a) => ({ key: a, label: ROTULO_DA_ABA[a] }))} ativa={lugar.aba} aoEscolher={escolher} rotulo="Partes de Notas fiscais" />
      )}
      {parte()}
    </div>
  );
}

/** Quem chega por um endereço que não é dele: diz de quem é, e o que ele vê. */
function SoDoPresidente({ aba }: { aba: Aba }) {
  return (
    <Card className={`p-6 text-center text-sm ${texto2}`}>
      <b className="block text-foreground">{aba === 'conta' ? 'A conta por dentro e por fora é do presidente' : 'Os ajustes do fiscal são do presidente'}</b>
      Você vê a lista dos produtos a conferir na aba &quot;{ROTULO_DA_ABA.conferencia}&quot;.
    </Card>
  );
}
