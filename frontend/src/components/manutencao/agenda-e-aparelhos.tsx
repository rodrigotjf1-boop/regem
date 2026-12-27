'use client';

import { useState } from 'react';
import { Agenda, type OQueAbre } from './agenda';
import { Aparelhos } from './aparelhos';
import { AparelhoNovo } from './formulario-do-aparelho';
import { FormularioDoServico } from './formulario-do-servico';
import { GavetaDoAparelho } from './gaveta-do-aparelho';
import { GavetaDoServico } from './gaveta-do-servico';

// AS PARTES "AGENDA" E "APARELHOS" DE TAREFAS › MANUTENÇÃO: a lista, a gaveta do que se abriu e o formulário do que é novo. Toda gravação relê
// a lista e a gaveta juntas: o que mudou num lugar aparece no outro.

export function AgendaEAparelhos({ parte, inicio }: { parte: 'agenda' | 'aparelhos'; /** O que o endereço da página pediu para abrir. */ inicio: OQueAbre | null }) {
  const [vez, setVez] = useState(0);
  const [aberto, setAberto] = useState<OQueAbre | null>(inicio);
  const [novo, setNovo] = useState<'servico' | 'aparelho' | null>(null);
  const mudou = () => setVez((v) => v + 1);
  const fechar = () => setAberto(null);
  // Se o botão que abriu já não existe (o da primeira vez some com o primeiro cadastro), o foco volta ao título da lista que está na tela.
  const voltarPara = `${parte}-titulo`;
  const daGaveta = aberto && { id: aberto.id, nome: aberto.nome, vez, voltarPara, aoMudar: mudou, aoFechar: fechar };
  return (
    <>
      {parte === 'agenda' ? (
        <Agenda vez={vez} aoAbrir={setAberto} aoIncluir={() => setNovo('servico')} aoFotografar={() => setNovo('aparelho')} />
      ) : (
        <Aparelhos vez={vez} aoAbrir={setAberto} aoFotografar={() => setNovo('aparelho')} aoMudar={mudou} />
      )}
      {daGaveta && aberto.que === 'servico' && <GavetaDoServico key={aberto.id} {...daGaveta} />}
      {daGaveta && aberto.que === 'aparelho' && <GavetaDoAparelho key={aberto.id} {...daGaveta} />}
      {novo === 'servico' && <FormularioDoServico voltarPara={voltarPara} aoMudar={mudou} aoFechar={() => setNovo(null)} />}
      {/* Cadastrado, abre a ficha dele: é de lá que se inclui a primeira manutenção. */}
      {novo === 'aparelho' && <AparelhoNovo voltarPara={voltarPara} aoMudar={mudou} aoCadastrar={setAberto} aoFechar={() => setNovo(null)} />}
    </>
  );
}
