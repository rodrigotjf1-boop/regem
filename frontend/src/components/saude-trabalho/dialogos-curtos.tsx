'use client';

import { useId, useState } from 'react';
import { apiSaude } from '@/lib/api-saude-trabalho';
import type { MotivoDaTroca, QueSeAnota } from '@/lib/saude-trabalho';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Escolhas } from '@/components/vencimentos/governo/pecas';
import { CampoDaFoto, DeQuem, Dica, type PropsDoDialogo } from './pecas';

// OS DIÁLOGOS DE UMA PERGUNTA SÓ da gaveta da pessoa: por que trocar a peça, desfazer uma anotação, mandar o texto do extintor e guardar a
// foto do papel assinado. A porta de cada um reconhece a repetição: sem resposta, a janela fica aberta, e tocar de novo não grava duas vezes.

/** "Precisa trocar", com o motivo. A peça sobe na lista até alguém entregar a nova. */
export function DialogoDaTroca({ g, d, alvo, linha, voltarPara, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const envio = useEnvio();
  const [motivo, setMotivo] = useState<MotivoDaTroca | ''>('');
  const enviar = () => {
    if (!motivo || !alvo) return;
    const corpo = { versao: g.versao, entrega: alvo, motivo };
    void envio.mandar(corpo, () => apiSaude.trocar(g.id, corpo), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Precisa trocar" confirmar="Guardar" pronto={!!motivo} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <DeQuem g={g}>{linha && `${linha.titulo}.`}</DeQuem>
      <Escolhas legenda="Por quê" opcoes={d.entrega.motivos.map((m) => ({ v: m.motivo, rotulo: m.nome }))} valor={motivo} aoMudar={setMotivo} />
      <Dica>Depois é só tocar em Entregar a nova.</Dica>
    </QuadroDoEnvio>
  );
}

/** A anotação sai da conta e não se apaga: quem desfez e quando ficam na Auditoria. */
export function DialogoDeDesfazer({ g, alvo, linha, voltarPara, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const envio = useEnvio();
  const [que, anotacao] = (alvo ?? '/').split('/') as [QueSeAnota, string];
  const daMudanca = que === 'mudanca';
  const enviar = () => {
    if (!anotacao) return;
    void envio.mandar({ que, anotacao }, () => apiSaude.desfazer(g.id, { que, anotacao }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo={daMudanca ? 'Não vai mais mudar?' : 'Desfazer esta anotação?'} confirmar={daMudanca ? 'Não vai mais mudar' : 'Desfazer'} pronto perigo={!daMudanca} largura="sm" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-3 focus:outline-none" tabIndex={-1} data-foco-inicial>
        <DeQuem g={g} />
        {linha && (
          <p className="break-words rounded-md bg-secondary px-3 py-2">
            <b className="block">{linha.titulo}</b>
            {linha.texto}
          </p>
        )}
        <Dica>Ela sai da conta. Quem desfez e quando ficam na Auditoria.</Dica>
      </div>
    </QuadroDoEnvio>
  );
}

/** O texto do extintor vai para o celular da pessoa, e é ela que toca em "Li e entendi". */
export function DialogoDoExtintor({ g, d, voltarPara, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const envio = useEnvio();
  const enviar = () => void envio.mandar({ extintor: g.id }, (pedido) => apiSaude.extintor(g.id, { pedido }), aoGravar, aoErro);
  return (
    <QuadroDoEnvio titulo="O treino do extintor" confirmar="Mandar" pronto voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-3 focus:outline-none" tabIndex={-1} data-foco-inicial>
        <p className="break-words">
          Vai para o celular de <b>{g.nome}</b>:
        </p>
        <div className="space-y-2 rounded-md bg-secondary px-3 py-2">
          <p>Leia antes do próximo turno:</p>
          <ol className="list-decimal space-y-1 pl-5">
            {d.extintor.linhas.map((l) => (
              <li key={l} className="break-words">
                {l}
              </li>
            ))}
          </ol>
          <p>No fim, toque em &quot;Li e entendi&quot;.</p>
        </div>
        <Dica>Só conta depois que a própria pessoa confirma.</Dica>
      </div>
    </QuadroDoEnvio>
  );
}

/** A foto da lista do treino ou do recibo da entrega. `alvo`: "treino/<id>" ou "entrega/<id>". */
export function DialogoDaFoto({ g, d, alvo, linha, voltarPara, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const id = useId();
  const envio = useEnvio();
  const [foto, setFoto] = useState<File | null>(null);
  const enviar = () => {
    if (!foto || !alvo) return;
    void envio.mandar({ alvo, foto: foto.name, tamanho: foto.size }, () => apiSaude.guardarPapel(g.id, alvo, foto), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="A foto do papel assinado" confirmar="Guardar" pronto={!!foto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <DeQuem g={g}>{linha && `${linha.titulo}.`}</DeQuem>
      <CampoDaFoto id={`${id}-foto`} rotulo={alvo?.startsWith('entrega/') ? 'Recibo assinado' : 'Lista assinada'} foto={foto} aoEscolher={setFoto} desligado={envio.enviando} />
      <Dica>{d.confirma === 'papel' ? 'É esta foto que confirma. ' : ''}Não mande atestado nem papel de exame: não tem onde guardar.</Dica>
    </QuadroDoEnvio>
  );
}
