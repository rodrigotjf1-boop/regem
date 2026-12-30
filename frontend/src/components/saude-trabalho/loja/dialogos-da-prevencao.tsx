'use client';

import { useId, useState } from 'react';
import { apiLoja } from '@/lib/api-saude-loja';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Confirmar } from '../confirmar';
import { Dica } from '../pecas';
import type { PropsNaLoja } from './comum';

// A PESSOA DA PREVENÇÃO: a nomeação de todo ano, com o PIN de aprovação de quem nomeia, e o curso de 12 horas dela. O papel vai para
// Documentos, e quem diz que leu é a própria pessoa.

const lerOPin = () => apiLoja.pin();

export function DialogoDaNomeacao({ l, d, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  const id = useId();
  const p = usePin(lerOPin);
  const envio = useEnvio(p);
  // O gerente não nomeia quem é do nível dele: só aparece quem ele pode nomear.
  const pessoas = d.pessoas.filter((x) => x.anota);
  const atual = d.nomear?.atual ?? null;
  const [pessoa, setPessoa] = useState(pessoas.some((x) => x.id === atual) ? atual! : '');
  const pronto = !!d.nomear && !!pessoa && p.completo;
  const enviar = () => {
    if (!pronto || !d.nomear) return;
    const oQue = { pessoa, de: d.nomear.de, versao: l.versao };
    void envio.mandar(oQue, (pedido) => apiLoja.nomear(l.loja.id, { ...oQue, pedido, pin: p.pin }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo={atual ? 'Renovar a nomeação' : 'Nomear a pessoa da prevenção'} confirmar="Nomear" pronto={pronto} voltarPara={voltarPara} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-1">
        <Label htmlFor={`${id}-quem`}>Quem</Label>
        <Select id={`${id}-quem`} value={pessoa} onChange={(e) => setPessoa(e.target.value)} data-foco-inicial>
          <option value="">Escolha a pessoa</option>
          {pessoas.map((x) => (
            <option key={x.id} value={x.id}>
              {x.nome}
            </option>
          ))}
        </Select>
      </div>
      {d.nomear && <p className="break-words rounded-md bg-secondary px-3 py-2">{d.nomear.frase}</p>}
      <Dica>O papel fica em Documentos, e a pessoa confirma que leu.</Dica>
      <BlocoDoPin p={p} id={`${id}-pin`} oQue="Nomear" aoConfirmar={enviar} />
    </QuadroDoEnvio>
  );
}

/** O curso que vale por 2 anos, mesmo quando foi feito antes da nomeação. */
export function DialogoDoTreinoDaPrevencao({ l, d, alvo, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  const id = useId();
  const envio = useEnvio();
  const [dia, setDia] = useState('');
  const campo = { rotulo: 'Dia em que o curso terminou', min: d.treinoPrevencao?.de ?? '', max: d.treinoPrevencao?.ate ?? '' };
  const pronto = !!d.treinoPrevencao && diaCabe(campo, dia);
  const enviar = () => pronto && alvo && void envio.mandar({ alvo, dia }, () => apiLoja.treinoDaPrevencao(l.loja.id, alvo, dia), aoGravar, aoErro);
  return (
    <QuadroDoEnvio titulo="O treino de 12 horas" confirmar="Guardar" pronto={pronto} largura="sm" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <CampoDoDia id={`${id}-dia`} campo={campo} valor={dia} aoMudar={setDia} foco />
      <Dica>O dia está no certificado. O curso feito há menos de 2 anos ainda vale.</Dica>
    </QuadroDoEnvio>
  );
}

export function DesfazerNomeacao({ l, alvo, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  const envio = useEnvio();
  const enviar = () => alvo && void envio.mandar({ nomeacao: alvo }, () => apiLoja.desfazerNomeacao(l.loja.id, alvo), aoGravar, aoErro);
  return (
    <Confirmar
      titulo="Desfazer a nomeação?"
      botao="Desfazer"
      oQue={{ titulo: 'Pessoa da prevenção', texto: l.itens.find((x) => x.chave === 'nomeacao')?.sub }}
      dica="O papel sai de Documentos. Quem desfez e quando ficam na Auditoria."
      envio={envio}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    />
  );
}
