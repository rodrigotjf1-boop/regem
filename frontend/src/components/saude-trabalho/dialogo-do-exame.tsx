'use client';

import { useId, useState } from 'react';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { diaBr } from '@/lib/prazos-pessoas';
import { somarMeses, type TipoDeExame } from '@/lib/saude-trabalho';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Escolhas } from '@/components/vencimentos/governo/pecas';
import { DeQuem, Dica, type PropsDoDialogo } from './pecas';

// ANOTAR O EXAME: o dia, qual exame foi e o que o papel do médico diz da função. Nada mais: não há onde escrever o resultado nem o motivo, e
// não há campo de foto. O que o papel diz nasce sem escolha: ninguém responde por ele.

export function DialogoDoExame({ g, d, voltarPara, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const id = useId();
  const envio = useEnvio();
  const { de, ate, tipos } = d.exame;
  const [dia, setDia] = useState(ate);
  const [tipo, setTipo] = useState<TipoDeExame>(tipos[0].tipo);
  const [papel, setPapel] = useState<'' | 'pode' | 'nao'>('');
  const campo = { rotulo: 'Dia do exame', min: de, max: ate };
  const cabe = diaCabe(campo, dia);
  const { meses } = tipos.find((t) => t.tipo === tipo) ?? tipos[0];
  const deSaida = tipo === 'saida';

  const enviar = () => {
    if (!cabe || !papel) return;
    const oQue = { dia, tipo, pode: papel === 'pode', versao: g.versao };
    void envio.mandar(oQue, (pedido) => apiSaude.exame(g.id, { ...oQue, pedido }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo={deSaida ? 'Anotar o exame de saída' : 'Anotar o exame'} confirmar="Guardar" pronto={cabe && papel !== ''} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <DeQuem g={g} />
      <CampoDoDia id={`${id}-dia`} campo={campo} valor={dia} aoMudar={setDia} foco />
      {tipos.length > 1 && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-tipo`}>Que exame foi</Label>
          <Select id={`${id}-tipo`} value={tipo} onChange={(e) => setTipo(e.target.value as TipoDeExame)}>
            {tipos.map((t) => (
              <option key={t.tipo} value={t.tipo}>
                {t.nome}
              </option>
            ))}
          </Select>
        </div>
      )}
      {!deSaida && (
        <p role="status" className="break-words">
          {!cabe ? (
            'Escolha o dia para ver quando é o próximo.'
          ) : meses ? (
            <>
              O próximo fica para <b className="whitespace-nowrap">{diaBr(somarMeses(dia, meses))}</b>.
            </>
          ) : (
            'Falta dizer o grupo da função: sem ele, eu não sei quando é o próximo.'
          )}
        </p>
      )}
      <Escolhas
        legenda="O que o papel diz"
        opcoes={[
          { v: 'pode', rotulo: 'Pode trabalhar na função' },
          { v: 'nao', rotulo: 'Não pode trabalhar na função' },
        ]}
        valor={papel}
        aoMudar={setPapel}
      />
      <Dica>Não escreva o motivo nem mande a foto. Não tem onde guardar.</Dica>
    </QuadroDoEnvio>
  );
}
