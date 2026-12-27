'use client';

import { useId, useState } from 'react';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { LinkDoRegem } from '@/components/prazos-pessoas/pecas';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { DeQuem, Dica, type PropsDoDialogo } from './pecas';

// VAI MUDAR DE FUNÇÃO: o dia e a função nova. Se o risco dela for outro, a norma pede o exame antes da mudança, e a pessoa sobe para o alto
// da lista. Isto só marca o dia: a função do cadastro continua a de hoje.

const COLABORADORES = { texto: 'Cadastros › Colaboradores', rota: '/cadastros' };

export function DialogoDaMudanca({ g, d, voltarPara, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const id = useId();
  const envio = useEnvio();
  const { de, ate, funcoes } = d.mudanca;
  const [funcao, setFuncao] = useState(funcoes.some((f) => f.id === d.mudanca.funcaoId) ? (d.mudanca.funcaoId as string) : '');
  const [dia, setDia] = useState(d.mudanca.dia ?? '');
  const campo = { rotulo: 'Dia da mudança', min: de, max: ate };
  const pronto = !!funcao && diaCabe(campo, dia);
  const nova = funcoes.find((f) => f.id === funcao);

  const enviar = () => {
    if (!pronto) return;
    const oQue = { dia, funcao, versao: g.versao };
    void envio.mandar(oQue, (pedido) => apiSaude.mudanca(g.id, { ...oQue, pedido }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Vai mudar de função" confirmar="Guardar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <DeQuem g={g} />
      <div className="space-y-1">
        <Label htmlFor={`${id}-funcao`}>Função nova</Label>
        <Select id={`${id}-funcao`} value={funcao} onChange={(e) => setFuncao(e.target.value)} data-foco-inicial>
          <option value="">Escolha a função</option>
          {funcoes.map((f) => (
            <option key={f.id} value={f.id}>
              {f.nome}
            </option>
          ))}
        </Select>
      </div>
      <CampoDoDia id={`${id}-dia`} campo={campo} valor={dia} aoMudar={setDia} />
      <p role="status" className="break-words">
        {nova && !nova.grupo
          ? `Falta dizer o grupo de ${nova.nome}: sem ele, eu não sei se o risco é outro.`
          : 'Se o risco da função nova for outro, o exame é antes de mudar, e eu ponho no alto da lista.'}
      </p>
      <Dica>
        Isto não muda a função no cadastro. No dia, mude em <LinkDoRegem onde={COLABORADORES} />.
      </Dica>
    </QuadroDoEnvio>
  );
}
