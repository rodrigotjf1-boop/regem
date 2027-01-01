'use client';

import { useState } from 'react';
import { AREA_DE_TEXTO, Marca } from '@/components/financeiro/contas/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Dica } from '@/components/seguranca-alimentos/pecas';
import type { ApiError } from '@/lib/api';
import { apiCaixa } from '@/lib/api-caixa-conferido';
import { comoFoi, COMO_FICOU, depoisDeExplicar, LIMITES_DO_CAIXA, motivosDe, type MotivoDito, type ResultadoDaConversa, type UmCaso } from '@/lib/caixa-conferido';
import { Campo, Escolhas } from './pecas';

// AS DUAS ANOTAÇÕES DE UM CASO: "O que aconteceu?" explica registro por registro; "Falei com a equipe" fecha o caso ou o deixa em acompanhamento.
// Uma por toque: a tela manda a versão que mostrou, e o servidor recusa a que ficou velha.

type DoQuadro = { c: UmCaso; voltarPara: string; aoFechar: () => void; aoGravar: (c: UmCaso, feito: string) => void; aoErro: (e: ApiError) => boolean };

/** A anotação não leva nome: o caso não diz quem estava no turno, e o texto também não deve dizer. */
function Texto({ id, rotulo, ajuda, valor, aoMudar }: { id: string; rotulo: string; ajuda: string; valor: string; aoMudar: (v: string) => void }) {
  return (
    <Campo id={id} rotulo={rotulo} ajuda={ajuda}>
      <textarea id={id} rows={2} maxLength={LIMITES_DO_CAIXA.texto} value={valor} onChange={(e) => aoMudar(e.target.value)} aria-describedby={`${id}-ajuda`} className={AREA_DE_TEXTO} />
    </Campo>
  );
}
const comTexto = (texto: string): { texto?: string } => (texto.trim() ? { texto: texto.trim() } : {});

export function OQueAconteceu({ c, voltarPara, aoFechar, aoGravar, aoErro }: DoQuadro) {
  const envio = useEnvio();
  const uma = c.faltam.length === 1;
  const [quais, setQuais] = useState<string[]>(uma ? [c.faltam[0].id] : []);
  const [motivo, setMotivo] = useState<MotivoDito | ''>('');
  const [texto, setTexto] = useState('');
  const todas = quais.length === c.faltam.length;
  const enviar = () => {
    if (!motivo || !quais.length) return;
    const corpo = { versao: c.versao, linhas: quais, motivo, ...comTexto(texto) };
    void envio.mandar({ ...corpo, caso: c.id }, (pedido) => apiCaixa.explicar(c.id, { ...corpo, id: pedido }), (novo) => aoGravar(novo, depoisDeExplicar(novo)), aoErro);
  };
  return (
    <QuadroDoEnvio titulo="O que aconteceu?" confirmar="Anotar" pronto={!!motivo && quais.length > 0} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      {uma ? (
        <p className="break-words font-semibold">
          Às {c.faltam[0].hora}: {comoFoi(c.faltam[0])}
        </p>
      ) : (
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-sm font-bold">De quais você sabe</legend>
          <Marca id="caixa-todas" marcada={todas} aoMudar={(sim) => setQuais(sim ? c.faltam.map((l) => l.id) : [])}>
            Todos os {c.faltam.length}
          </Marca>
          {c.faltam.map((l) => (
            <Marca key={l.id} id={`caixa-linha-${l.id}`} marcada={quais.includes(l.id)} aoMudar={(sim) => setQuais((q) => (sim ? [...q, l.id] : q.filter((x) => x !== l.id)))}>
              Às {l.hora}: {comoFoi(l)}
            </Marca>
          ))}
        </fieldset>
      )}
      <Escolhas rotulo="O que aconteceu" foco={uma} opcoes={motivosDe(c.tipo)} valor={motivo} aoMudar={setMotivo} />
      <Texto id="caixa-texto" rotulo="Mais alguma coisa (opcional)" ajuda="Não escreva o nome de ninguém." valor={texto} aoMudar={setTexto} />
    </QuadroDoEnvio>
  );
}

export function FaleiComAEquipe({ c, voltarPara, aoFechar, aoGravar, aoErro }: DoQuadro) {
  const envio = useEnvio();
  const [resultado, setResultado] = useState<ResultadoDaConversa | ''>('');
  const [texto, setTexto] = useState('');
  const enviar = () => {
    if (!resultado) return;
    const corpo = { versao: c.versao, resultado, ...comTexto(texto) };
    void envio.mandar({ ...corpo, caso: c.id }, (pedido) => apiCaixa.conversar(c.id, { ...corpo, id: pedido }), (novo) => aoGravar(novo, 'Anotado.'), aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Falei com a equipe" confirmar="Anotar" pronto={!!resultado} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <Escolhas rotulo="Como ficou" foco opcoes={COMO_FICOU} valor={resultado} aoMudar={setResultado} />
      <Texto id="caixa-conversa" rotulo="O que você quer lembrar (opcional)" ajuda="Não escreva o nome de ninguém." valor={texto} aoMudar={setTexto} />
      <Dica>Só você lê esta anotação.</Dica>
    </QuadroDoEnvio>
  );
}
