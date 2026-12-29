'use client';

import { useState } from 'react';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { COISAS_POR_VEZ, faltaNasCoisas, LETRAS, maisDias, type Orgao } from '@/lib/fiscalizacao';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { DIAS_PARA_ARRUMAR, oFiscalQueVai, type VisitaNaTela } from '@/lib/visita-do-fiscal';
import { Input } from '@/components/ui/input';
import { Campo, CampoDoDia, ligado } from '@/components/dados-da-loja/pecas';
import { AREA_DE_TEXTO } from '@/components/financeiro/contas/pecas';
import { Janela } from '../governo/pecas';
import { useEnvio, type DaJanela } from './pecas';
import { QuemVeio } from './quem-veio';

// AS JANELAS DA VISITA (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "O fiscal está aqui"): quem é o fiscal, a pergunta dele, a visita que acabou sem papel e o engano.
// Quem escreve está com o fiscal ao lado: se outra pessoa mexeu na visita no meio, a janela continua aberta com o que já foi escrito.

type DaVisita = DaJanela & { v: VisitaNaTela; voltarPara: string };

export function JanelaQuemE({ v, voltarPara, aoFechar, aoMudar }: DaVisita) {
  const envio = useEnvio({ aoFechar, aoMudar, ficaSeMudou: true });
  // Vai só o que a pessoa mudou do que viu ao abrir: o campo em que ela não mexeu não apaga o que outra pessoa anotou no meio.
  const [antes] = useState(v.fiscal);
  const [nome, setNome] = useState(antes?.nome ?? '');
  const [matricula, setMatricula] = useState(antes?.matricula ?? '');
  const enviar = () => {
    const muda = oFiscalQueVai(nome, matricula, antes);
    if (!Object.keys(muda).length) return aoFechar();
    void envio.mandar(
      () => apiFiscal.quemEOFiscal(v.id, { versao: v.versao, ...muda }),
      () => {
        toast.success('Guardado, com a hora.');
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Janela titulo="Quem é o fiscal" botao="Guardar" pronto={!!(nome.trim() || matricula.trim())} envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <Campo id="fiscal-nome" rotulo="Nome">
        <Input id="fiscal-nome" data-foco-inicial value={nome} autoComplete="off" maxLength={LETRAS.fiscal} onChange={(e) => setNome(e.target.value)} />
      </Campo>
      <Campo id="fiscal-matricula" rotulo="Matrícula" dica="Peça para ver o crachá. Não precisa de foto dele.">
        <Input id="fiscal-matricula" className="max-w-52" value={matricula} autoComplete="off" maxLength={LETRAS.matricula} onChange={(e) => setMatricula(e.target.value)} {...ligado('fiscal-matricula', { dica: true })} />
      </Campo>
    </Janela>
  );
}

export function JanelaDaPergunta({ v, voltarPara, aoFechar, aoMudar }: DaVisita) {
  const envio = useEnvio({ aoFechar, aoMudar });
  // Uma chave por janela aberta: o toque repetido não anota a mesma pergunta duas vezes.
  const [chave] = useState(uuid);
  const [texto, setTexto] = useState('');
  const enviar = () =>
    void envio.mandar(
      () => apiFiscal.perguntou(v.id, { chave, texto: texto.trim() }),
      () => {
        toast.success('Anotada, com a hora.');
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Janela titulo="A pergunta dele" botao="Anotar" pronto={!!texto.trim()} envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <Campo id="fiscal-pergunta" rotulo="O que ele perguntou" dica="Diga a ele que você vai confirmar.">
        <textarea
          id="fiscal-pergunta"
          data-foco-inicial
          rows={3}
          className={AREA_DE_TEXTO}
          maxLength={LETRAS.pergunta}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          {...ligado('fiscal-pergunta', { dica: true })}
        />
      </Campo>
    </Janela>
  );
}

/** Ele foi embora sem deixar papel: conta como a visita que só orienta, e o que ele pediu vira tarefa da loja (QF-12). */
export function JanelaNaoDeixou({ v, hoje, voltarPara, aoFechar, aoMudar, aoAcabar }: DaVisita & { hoje: string; aoAcabar: () => void }) {
  const envio = useEnvio({ aoFechar, aoMudar, ficaSeMudou: true });
  const [texto, setTexto] = useState('');
  const [ate, setAte] = useState(hoje ? maisDias(hoje, DIAS_PARA_ARRUMAR) : '');
  const [tentou, setTentou] = useState(false);
  const pediu = !!texto.trim();
  const falta = pediu ? faltaNasCoisas(texto) : '';
  const diaErrado = pediu && !!ate && ate < hoje;
  const erro = tentou ? falta : '';
  const enviar = () => {
    setTentou(true);
    if (falta || diaErrado) return;
    void envio.mandar(
      () => apiFiscal.soOrientou(v.id, { versao: v.versao, ...(pediu ? { texto, ate: ate || undefined } : {}) }),
      () => {
        toast.success(pediu ? 'Guardado. O que ele pediu virou tarefa.' : 'Guardado. A visita ficou anotada.');
        aoAcabar();
      },
    );
  };
  return (
    <Janela titulo="Ele não deixou papel" botao="Guardar" envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <p>Anoto a visita. Ela conta como a que só orienta.</p>
      <Campo id="fiscal-pediu" rotulo="O que ele pediu para arrumar" dica={`Uma coisa por linha, até ${COISAS_POR_VEZ}. Não pediu nada? Deixe em branco.`} erro={erro}>
        <textarea
          id="fiscal-pediu"
          data-foco-inicial
          rows={4}
          className={AREA_DE_TEXTO}
          maxLength={COISAS_POR_VEZ * (LETRAS.ponto + 20)}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          {...ligado('fiscal-pediu', { dica: true, erro })}
        />
      </Campo>
      <CampoDoDia id="fiscal-pediu-ate" rotulo="Até quando" valor={ate} aoMudar={setAte} de={hoje} ate={hoje ? maisDias(hoje, 730) : ''} erro={diaErrado ? 'A data é de hoje em diante.' : undefined} />
    </Janela>
  );
}

export function JanelaFoiEngano({ v, presidente, voltarPara, aoFechar, aoMudar, aoAcabar }: DaVisita & { presidente: boolean; aoAcabar: () => void }) {
  const envio = useEnvio({ aoFechar, aoMudar, ficaSeMudou: true });
  const enviar = () =>
    void envio.mandar(
      () => apiFiscal.foiEngano(v.id, v.versao),
      () => {
        toast.success('A visita saiu da lista.');
        aoAcabar();
      },
    );
  return (
    <Janela titulo="Foi engano?" botao="Foi engano" perigo envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words font-semibold">
        {v.nome}, {v.loja}
      </p>
      <p>Só se nenhum fiscal veio. A visita sai da lista e não conta.</p>
      {!presidente && v.aviso === 'avisado' && <p>O presidente já foi avisado. Diga a ele que foi engano.</p>}
    </Janela>
  );
}

/** O toque no órgão errado. O que já foi anotado continua na visita. */
export function CorrigirQuemVeio({ v, voltarPara, aoFechar, aoMudar }: DaVisita) {
  const envio = useEnvio({ aoFechar, aoMudar, ficaSeMudou: true });
  const corrigir = (orgao: Orgao) => {
    if (orgao === v.orgao) return aoFechar();
    void envio.mandar(
      () => apiFiscal.corrigirQuemVeio(v.id, v.versao, orgao),
      () => {
        toast.success('Corrigido.');
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <QuemVeio
      titulo="Corrigir quem veio"
      aviso="Toque no órgão certo. O que já foi anotado continua na visita."
      lojas={[]}
      agora={v.orgao}
      enviando={envio.enviando}
      erro={envio.erro}
      voltarPara={voltarPara}
      aoEscolher={corrigir}
      aoFechar={aoFechar}
    />
  );
}
