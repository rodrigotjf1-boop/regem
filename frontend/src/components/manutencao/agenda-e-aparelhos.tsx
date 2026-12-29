'use client';

import { useState } from 'react';
import { CasoNovo } from '@/components/manutencao-nuvem/caso-novo';
import { GavetaDoCaso } from '@/components/manutencao-nuvem/gaveta-do-caso';
import { GavetaDoOrcamento } from '@/components/manutencao-nuvem/gaveta-do-orcamento';
import { Luz } from '@/components/manutencao-nuvem/luz';
import { PedirOrcamento } from '@/components/manutencao-nuvem/pedir-orcamento';
import { Agenda, type OQueAbre } from './agenda';
import { Aparelhos } from './aparelhos';
import { AparelhoNovo } from './formulario-do-aparelho';
import { FormularioDoServico } from './formulario-do-servico';
import { GavetaDoAparelho } from './gaveta-do-aparelho';
import { GavetaDoServico } from './gaveta-do-servico';

// AS PARTES "AGENDA", "APARELHOS" E "QUEIMOU COM A LUZ" DE TAREFAS › MANUTENÇÃO: a lista, a gaveta do que se abriu e o formulário do que é novo.
// Toda gravação relê a lista e a gaveta juntas: o que mudou num lugar aparece no outro. Uma gaveta por vez: a que se abre de dentro de outra
// toma o lugar dela.

/** O que abre em gaveta. O resto (pedir orçamento, o caso novo) é um diálogo por cima da gaveta que está aberta, e "Voltar" volta a ela. */
export type NaGaveta = Extract<OQueAbre, { que: 'servico' | 'aparelho' | 'caso' | 'orcamento' }>;
type PorCima = Extract<OQueAbre, { que: 'pedir-orcamento' | 'caso-novo' }>;

/** "Queimou com a luz" só existe na nuvem: no servidor da loja a página nem a oferece. */
export type ParteDaAgenda = 'agenda' | 'aparelhos' | 'luz';

export function AgendaEAparelhos({
  parte,
  inicio,
  aoIrPara,
}: {
  parte: ParteDaAgenda;
  /** O que o endereço da página pediu para abrir. */
  inicio: NaGaveta | null;
  aoIrPara: (parte: ParteDaAgenda) => void;
}) {
  const [vez, setVez] = useState(0);
  const [aberto, setAberto] = useState<NaGaveta | null>(inicio);
  const [porCima, setPorCima] = useState<PorCima | null>(null);
  const [novo, setNovo] = useState<'servico' | 'aparelho' | null>(null);
  const mudou = () => setVez((v) => v + 1);
  const fechar = () => setAberto(null);
  const abrir = (o: OQueAbre) => {
    switch (o.que) {
      case 'queda':
        return aoIrPara('luz');
      case 'aparelho-novo':
        setAberto(null);
        return setNovo('aparelho');
      case 'pedir-orcamento':
      case 'caso-novo':
        return setPorCima(o);
      default:
        return setAberto(o);
    }
  };
  // Se o botão que abriu já não existe (o da primeira vez some com o primeiro cadastro), o foco volta ao título da lista que está na tela.
  const voltarPara = `${parte}-titulo`;
  const daGaveta = aberto && { id: aberto.id, nome: aberto.nome, vez, voltarPara, aoMudar: mudou, aoFechar: fechar, aoAbrir: abrir };
  // Cada peça com a chave dela: o diálogo que abre por cima é do mesmo aparelho, e com duas chaves iguais o React deixa a gaveta velha na tela.
  return (
    <>
      {parte === 'agenda' && <Agenda vez={vez} aoAbrir={abrir} aoIncluir={() => setNovo('servico')} aoFotografar={() => setNovo('aparelho')} />}
      {parte === 'aparelhos' && <Aparelhos vez={vez} aoAbrir={abrir} aoFotografar={() => setNovo('aparelho')} aoMudar={mudou} />}
      {parte === 'luz' && <Luz vez={vez} aoAbrir={abrir} aoMudar={mudou} aoVerAparelhos={() => aoIrPara('aparelhos')} />}
      {daGaveta && aberto.que === 'servico' && <GavetaDoServico key={`servico-${aberto.id}`} {...daGaveta} />}
      {daGaveta && aberto.que === 'aparelho' && <GavetaDoAparelho key={`aparelho-${aberto.id}`} {...daGaveta} />}
      {daGaveta && aberto.que === 'caso' && <GavetaDoCaso key={`caso-${aberto.id}`} {...daGaveta} />}
      {daGaveta && aberto.que === 'orcamento' && <GavetaDoOrcamento key={['orcamento', aberto.id, ...(aberto.mandar ?? [])].join()} {...daGaveta} mandar={aberto.mandar} />}
      {porCima?.que === 'pedir-orcamento' && (
        <PedirOrcamento
          key={`pedir-${porCima.id}`}
          de={{ que: porCima.de, id: porCima.id, nome: porCima.nome }}
          aoMudar={mudou}
          aoFechar={() => setPorCima(null)}
          aoPronto={(o) => setAberto({ que: 'orcamento', ...o })}
        />
      )}
      {porCima?.que === 'caso-novo' && (
        <CasoNovo
          key={`caso-novo-${porCima.id}`}
          de={{ id: porCima.id, nome: porCima.nome }}
          quedaId={porCima.quedaId}
          aoMudar={mudou}
          aoFechar={() => setPorCima(null)}
          aoAbrirOCaso={(id, nome) => setAberto({ que: 'caso', id, nome })}
        />
      )}
      {novo === 'servico' && <FormularioDoServico voltarPara={voltarPara} aoMudar={mudou} aoFechar={() => setNovo(null)} />}
      {/* Cadastrado, abre a ficha dele: é de lá que se inclui a primeira manutenção. */}
      {novo === 'aparelho' && <AparelhoNovo voltarPara={voltarPara} aoMudar={mudou} aoCadastrar={abrir} aoFechar={() => setNovo(null)} />}
    </>
  );
}
